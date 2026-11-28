import { randomBytes } from 'node:crypto';
import { PROFILE_IDS, Session, applyRules, isProfileId, type TeamRules } from '../core/index.js';
import { NameModel } from '../model/index.js';
import { openState, type LicenseState } from '../license/license.js';
import type { OcrProvider } from '../core/types.js';
import { InferencePool } from './pool.js';

export interface ServiceConfig {
  /** The name model container. Without it the service uses the rules and the client list only. */
  modelBytes?: Uint8Array | null;
  /** Compiled worker script (or worker.ts under tsx). Needed for threads above 0. */
  workerFile?: string | URL;
  /** Worker threads for the name model. 0 runs it on the main thread. Default: all cores, up to 8. */
  threads?: number;
  /** Minutes a session lives after its last use. Default 60. */
  sessionMinutes?: number;
  /** Largest number of open sessions. Default 200. */
  maxSessions?: number;
  /** What the license allows. Open when left out. */
  license?: LicenseState;
  /** Team rules every new session starts from. A request can still add to or replace parts of them. */
  rules?: TeamRules;
  /** Reads scanned pages and images. Without it a scanned page is reported as empty. */
  ocr?: OcrProvider & { close?(): Promise<void> };
}

export interface SessionOptions {
  roster?: string;
  strict?: boolean;
  /** Use the name model when the service has one. Default true. */
  model?: boolean;
  allowlist?: string[];
  maskAllDates?: boolean;
  firstNamesAlone?: boolean;
  /** Industry profiles to switch on, for example ["advisor", "insurance"]. Replaces the ones from the team rules. */
  profiles?: string[];
}

interface Slot {
  session: Session;
  touched: number;
}

/**
 * The part of the product that is the same everywhere it runs: the local server, the container and the command line.
 * Sessions live in memory only. Nothing is written to disk and no text is kept after a request finishes, except in the
 * session's token vault, which is what restore needs and which disappears with the session.
 */
export class RedactService {
  readonly model: NameModel | null;
  private readonly pool: InferencePool | null;
  private readonly sessions = new Map<string, Slot>();
  private readonly ttl: number;
  private readonly max: number;
  readonly license: LicenseState;
  private readonly rules: TeamRules | null;
  private readonly ocr: (OcrProvider & { close?(): Promise<void> }) | null;

  constructor(cfg: ServiceConfig = {}) {
    this.license = cfg.license ?? openState();
    this.rules = cfg.rules ?? null;
    this.ocr = cfg.ocr ?? null;
    this.ttl = (cfg.sessionMinutes ?? 60) * 60_000;
    this.max = cfg.maxSessions ?? 200;
    const threads = cfg.threads ?? 99;
    if (cfg.modelBytes) {
      this.pool = threads > 0 && cfg.workerFile ? new InferencePool(cfg.modelBytes, cfg.workerFile, threads >= 99 ? undefined : threads) : null;
      // cacheSize 0: the model never keeps the text it read.
      this.model = new NameModel(cfg.modelBytes, { cacheSize: 0, ...(this.pool ? { runner: this.pool.run } : {}) });
    } else {
      this.pool = null;
      this.model = null;
    }
  }

  /** True when scanned pages and images can be read. */
  get canReadScans(): boolean {
    return this.ocr !== null;
  }

  get threads(): number {
    return this.pool?.size ?? 0;
  }

  newSession(o: SessionOptions = {}): { id: string; session: Session; roster?: ReturnType<Session['setRoster']> } {
    this.sweep();
    if (this.sessions.size >= this.max) throw new Error('Too many open sessions. Close some or try again later.');
    const session = new Session();
    session.license = this.license;
    session.ocr = this.ocr;
    let roster: ReturnType<Session['setRoster']> | undefined;
    if (this.rules) roster = applyRules(session, this.rules);
    if (o.profiles) {
      const bad = o.profiles.filter((id) => !isProfileId(id));
      if (bad.length) throw new Error(`Unknown industry profile: ${bad.join(', ')}. Choose from ${PROFILE_IDS.join(', ')}.`);
      session.settings.profiles = [...new Set(o.profiles)];
    }
    if (o.roster) roster = session.setRoster(o.roster);
    if (o.strict !== undefined || !this.rules) session.settings.strict = !!o.strict;
    if (o.maskAllDates !== undefined) session.settings.maskAllDates = o.maskAllDates;
    if (o.firstNamesAlone !== undefined) session.settings.firstNamesAlone = o.firstNamesAlone;
    if (o.allowlist) session.settings.allowlist = o.allowlist;
    if (this.model && o.model !== false) session.detectors = [this.model];
    const id = randomBytes(16).toString('hex');
    this.sessions.set(id, { session, touched: Date.now() });
    return { id, session, roster };
  }

  get(id: string): Session | null {
    const slot = this.sessions.get(id);
    if (!slot) return null;
    slot.touched = Date.now();
    return slot.session;
  }

  close(id: string): boolean {
    return this.sessions.delete(id);
  }

  sweep(): void {
    const now = Date.now();
    for (const [id, slot] of this.sessions) if (now - slot.touched > this.ttl) this.sessions.delete(id);
  }

  get openSessions(): number {
    return this.sessions.size;
  }

  async shutdown(): Promise<void> {
    this.sessions.clear();
    await this.pool?.close();
    await this.ocr?.close?.();
  }
}
