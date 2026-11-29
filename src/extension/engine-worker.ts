/// <reference lib="webworker" />
import { isProfileId } from '../core/profiles.js';
import { Roster, formatRosterWarnings } from '../core/roster.js';
import { Session } from '../core/session.js';
import { Vault } from '../core/vault.js';
import { NameModel } from '../model/index.js';
import { LimitError } from '../license/license.js';
import { stateFor } from '../license/config.js';
import type { EngineReply, EngineStatus, WorkerConfig, WorkerInit, WorkerReply, WorkerRequest } from './protocol.js';

declare const __VERSION__: string;

const session = new Session();
let model: NameModel | null = null;
let modelState: Pick<EngineStatus, 'model' | 'modelMessage'> = { model: 'missing', modelMessage: 'Not loaded yet.' };
let rosterState: Pick<EngineStatus, 'roster' | 'rosterLines' | 'rosterMessage' | 'rosterWarnings'> = { roster: 'none', rosterLines: 0, rosterMessage: '', rosterWarnings: [] };
let hadCheckpoint = false;

async function configure(c: WorkerInit | WorkerConfig): Promise<void> {
  session.settings = {
    ...session.settings,
    strict: c.settings.strict,
    maskAllDates: c.settings.maskAllDates,
    firstNamesAlone: c.settings.firstNamesAlone,
    profiles: (c.profiles ?? []).filter(isProfileId),
    allowlist: c.team?.allowlist ?? [],
    customPatterns: c.team?.customPatterns ?? [],
    columnRules: c.team?.columnRules ?? [],
    guessNames: c.team?.guessNames ?? true,
  };
  session.license = await stateFor(c.licenseKey);
  rosterState = { roster: c.rosterState, rosterLines: 0, rosterMessage: c.rosterMessage, rosterWarnings: [] };
  session.roster = new Roster();
  if (c.roster) {
    try {
      const stats = session.setRoster(c.roster);
      rosterState = { roster: 'ready', rosterLines: stats.people ?? 0, rosterMessage: '', rosterWarnings: formatRosterWarnings(session.roster.warnings) };
    } catch (e) {
      rosterState = { roster: 'error', rosterLines: 0, rosterMessage: (e as Error).message, rosterWarnings: [] };
    }
  }
}

async function init(c: WorkerInit): Promise<void> {
  if (c.vault) {
    session.vault = Vault.fromJSON(c.vault);
  }
  await configure(c);
  try {
    const res = await fetch(c.modelUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    model = new NameModel(new Uint8Array(await res.arrayBuffer()));
    session.detectors = [model];
    modelState = { model: 'ready', modelMessage: 'Rampart Edge name model is running in this browser.' };
  } catch (e) {
    modelState = { model: 'error', modelMessage: `The name model could not be loaded (${(e as Error).message}). Names are found by rules and the client list only.` };
  }
}

function status(): EngineStatus {
  return { ...modelState, ...rosterState, tokens: session.vault.entries.size, license: { status: session.license.status, plan: session.license.plan, message: session.license.message }, version: __VERSION__ };
}

async function handle(req: WorkerRequest): Promise<EngineReply> {
  try {
    switch (req.op) {
      case 'init':
        await init(req);
        return { ok: true, status: status() };
      case 'config':
        await configure(req);
        return { ok: true, status: status() };
      case 'status':
        return { ok: true, status: status() };
      case 'clear':
        session.vault = new Vault();
        session.manualTerms = [];
        hadCheckpoint = false;
        return { ok: true, vault: session.vault.toJSON(), status: status() };
      case 'scrub': {
        if (req.addTerm) session.manualTerms.push(req.addTerm);
        if (req.rerun && hadCheckpoint) session.rollback();
        else session.checkpoint();
        hadCheckpoint = true;
        const r = await session.scrubText(req.text);
        const items = r.spans.length;
        return { ok: true, text: r.text, counts: r.counts, items, leftovers: r.leftovers.map((l) => ({ text: l.text, reason: l.reason, severity: l.severity })), vault: session.vault.toJSON() };
      }
      case 'check': {
        const r = await session.check(req.text);
        return { ok: true, items: r.items, counts: r.counts };
      }
      case 'restore': {
        const r = session.restore(req.text);
        return { ok: true, text: r.text, replaced: r.replaced, unknown: r.unknown };
      }
      default:
        return { ok: false, error: 'Unknown request.' };
    }
  } catch (e) {
    if (e instanceof LimitError) return { ok: false, error: e.message, limit: e.limit };
    return { ok: false, error: (e as Error).message };
  }
}

// One request at a time, so the vault never sees two scrubs interleaved.
let chain: Promise<unknown> = Promise.resolve();
self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  chain = chain.then(async () => {
    const reply = await handle(req);
    (self as unknown as Worker).postMessage({ id: req.id, reply } satisfies WorkerReply);
  });
};
