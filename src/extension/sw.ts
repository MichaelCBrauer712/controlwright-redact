import { unseal } from './seal.js';
import { DEFAULT_SETTINGS, STORE, type Boot, type EngineReply, type EngineRequest, type EngineStatus, type ExtSettings, type TeamExtras, type Wire } from './protocol.js';
import type { VaultJson } from '../core/vault.js';

/**
 * The service worker only routes. It makes sure the engine page exists, forwards requests to it,
 * and turns the keyboard shortcuts into messages for the page's content script.
 */

let creating: Promise<void> | null = null;

async function ensureEngine(): Promise<void> {
  const have = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType] });
  if (have.length) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: ['WORKERS' as chrome.offscreen.Reason],
        justification: 'Runs the masking engine and the name model in a worker so web pages stay responsive. Nothing leaves the browser.',
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

/** Reads what the engine needs from browser storage. The engine page cannot do this itself. */
async function bootPayload(): Promise<Boot> {
  const local = await chrome.storage.local.get([STORE.settings, STORE.license, STORE.rosterBlob, STORE.profiles, STORE.team]);
  const session = await chrome.storage.session.get([STORE.rosterPass, STORE.vault]);
  const settings: ExtSettings = { ...DEFAULT_SETTINGS, ...(local[STORE.settings] as Partial<ExtSettings> | undefined) };
  const blob = local[STORE.rosterBlob] as string | undefined;
  const pass = session[STORE.rosterPass] as string | undefined;
  let roster: string | null = null;
  let rosterState: EngineStatus['roster'] = 'none';
  let rosterMessage = '';
  if (blob) {
    if (!pass) {
      rosterState = 'locked';
      rosterMessage = 'The client list is saved and locked. Open the toolbar popup and enter the passphrase.';
    } else {
      try {
        roster = await unseal(blob, pass);
        rosterState = 'ready';
      } catch (e) {
        rosterState = 'locked';
        rosterMessage = (e as Error).message;
      }
    }
  }
  return {
    modelUrl: chrome.runtime.getURL('name-model.cwnm'),
    vault: session[STORE.vault] as VaultJson | undefined,
    cfg: {
      settings,
      profiles: Array.isArray(local[STORE.profiles]) ? (local[STORE.profiles] as string[]) : [],
      team: (local[STORE.team] as TeamExtras | undefined) ?? null,
      roster,
      rosterState,
      rosterMessage,
      licenseKey: (local[STORE.license] as string | undefined) ?? '',
    },
  };
}

/** The token map holds real values. It goes to the memory only store, and not back to the page. */
async function persist(reply: EngineReply): Promise<EngineReply> {
  if (reply.ok && reply.vault) {
    await chrome.storage.session.set({ [STORE.vault]: reply.vault });
    const { vault: _drop, ...rest } = reply;
    return rest;
  }
  return reply;
}

async function relay(req: EngineRequest, boot?: Boot): Promise<EngineReply> {
  const reply = (await chrome.runtime.sendMessage({ cw: 'relay', req, boot } satisfies Wire<EngineRequest>)) as EngineReply | undefined;
  return reply ?? { ok: false, error: 'The engine did not answer. Try again in a moment.' };
}

async function toEngine(req: EngineRequest): Promise<EngineReply> {
  await ensureEngine();
  let reply = await relay(req, req.op === 'reload' ? await bootPayload() : undefined);
  if (!reply.ok && reply.needBoot) reply = await relay(req, await bootPayload());
  return persist(reply);
}

chrome.runtime.onMessage.addListener((msg: Wire<EngineRequest>, _sender, sendResponse) => {
  if (msg?.cw !== 'engine' || !msg.req) return false;
  toEngine(msg.req).then(sendResponse, (e: Error) => sendResponse({ ok: false, error: e.message }));
  return true;
});

chrome.runtime.onInstalled.addListener(async () => {
  const have = await chrome.storage.local.get(STORE.settings);
  if (!have[STORE.settings]) await chrome.storage.local.set({ [STORE.settings]: DEFAULT_SETTINGS });
  void ensureEngine();
});
chrome.runtime.onStartup.addListener(() => void ensureEngine());

async function deliver(tabId: number, command: string): Promise<void> {
  const msg: Wire<never> = { cw: 'command', command };
  try {
    await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // The page has no content script yet (a site that is not on the list). The shortcut grants access to this tab.
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      await chrome.tabs.sendMessage(tabId, msg);
    } catch {
      /* A page the browser does not allow extensions on. Nothing to do. */
    }
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (tab?.id !== undefined) void deliver(tab.id, command);
});

export {};
