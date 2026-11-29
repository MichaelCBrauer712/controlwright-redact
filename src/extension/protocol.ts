import type { ColumnRule, CustomPattern, EntityType } from '../core/types.js';
import type { VaultJson } from '../core/vault.js';

/** What the popup lets a person change. Stored in chrome.storage.local. */
export interface ExtSettings {
  strict: boolean;
  maskAllDates: boolean;
  firstNamesAlone: boolean;
  /** Show the small Mask and Restore buttons on the page. */
  showButtons: boolean;
  /** Stop Enter and the Send button while the prompt still holds personal data, and offer to mask it. */
  sendGuard: boolean;
  /** Check files before they are attached to a chat, and stop them while they still hold personal data or cannot be checked. */
  fileGuard: boolean;
}

export const DEFAULT_SETTINGS: ExtSettings = { strict: false, maskAllDates: false, firstNamesAlone: true, showButtons: true, sendGuard: true, fileGuard: true };

/** What a loaded team rules file adds besides the client list, which is stored sealed on its own. */
export interface TeamExtras {
  name: string;
  updated: string;
  allowlist: string[];
  customPatterns: CustomPattern[];
  columnRules: ColumnRule[];
  guessNames: boolean;
}

export const STORE = {
  profiles: 'profiles',
  team: 'team',
  settings: 'settings',
  license: 'licenseKey',
  rosterBlob: 'rosterBlob',
  rosterPass: 'rosterPass',
  vault: 'vault',
} as const;

/** Requests from the content script and popup to the engine page. */
export type EngineRequest =
  | { op: 'scrub'; text: string; rerun?: boolean; addTerm?: { text: string; type: EntityType } }
  | { op: 'restore'; text: string }
  /** Look for personal data without masking anything or using up token numbers. */
  | { op: 'check'; text: string }
  | { op: 'clear' }
  | { op: 'reload' }
  | { op: 'status' };

export interface Leftover {
  text: string;
  reason: string;
  severity: 'high' | 'low';
}

export interface EngineStatus {
  model: 'ready' | 'missing' | 'error';
  modelMessage: string;
  roster: 'none' | 'locked' | 'ready' | 'error';
  rosterLines: number;
  rosterMessage: string;
  /** Short notes about lines or columns of the client list that were left out or changed. */
  rosterWarnings: string[];
  tokens: number;
  license: { status: string; plan: string; message: string };
  version: string;
}

export type EngineReply =
  | { ok: true; text?: string; counts?: Partial<Record<EntityType, number>>; items?: number; leftovers?: Leftover[]; replaced?: number; unknown?: string[]; status?: EngineStatus; vault?: VaultJson }
  | { ok: false; error: string; limit?: string; needBoot?: boolean };

/** Messages between the extension's own pages carry a marker so each listener ignores the others. */
export interface Wire<T> {
  /** engine: to the service worker. relay: from the service worker to the engine page. command: to a page's content script. */
  cw: 'engine' | 'relay' | 'command';
  req?: T;
  command?: string;
  /** Sent with a relay when the engine page has to be started or reconfigured. The engine page cannot read browser storage, so the service worker reads it and passes it along. */
  boot?: Boot;
}

export interface Boot {
  modelUrl: string;
  vault?: VaultJson;
  cfg: Omit<WorkerConfig, 'op'>;
}

/** What the engine worker is sent and answers. */
export interface WorkerInit {
  op: 'init';
  modelUrl: string;
  vault?: VaultJson;
  settings: ExtSettings;
  /** Industry profiles that are switched on. */
  profiles: string[];
  team: TeamExtras | null;
  roster: string | null;
  rosterState: EngineStatus['roster'];
  rosterMessage: string;
  licenseKey: string;
}
export interface WorkerConfig {
  op: 'config';
  settings: ExtSettings;
  /** Industry profiles that are switched on. */
  profiles: string[];
  team: TeamExtras | null;
  roster: string | null;
  rosterState: EngineStatus['roster'];
  rosterMessage: string;
  licenseKey: string;
}
type Body = WorkerInit | WorkerConfig | EngineRequest;
export type WorkerRequest = Body & { id: number };
export type WorkerBody = Body;
export type WorkerReply = { id: number; reply: EngineReply };
