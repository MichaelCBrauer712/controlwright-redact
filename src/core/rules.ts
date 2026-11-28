import { isProfileId, PROFILE_IDS } from './profiles.js';
import type { Session } from './session.js';
import { ENTITY_TYPES, type ColumnRule, type CustomPattern, type EntityType } from './types.js';

/**
 * A team rules file: the client list, the never hide list, chosen industry profiles and a firm's own patterns,
 * sealed with a passphrase so one person can set it up and everyone else loads the same rules.
 *
 * The file is untrusted input when someone else made it, so every field is checked and bounded before use.
 * The client list is personal data, so a file is always encrypted: there is no plain version.
 */

export const RULES_FORMAT = 'controlwright-redact-rules';
export const MIN_PASSPHRASE = 12;

export class RulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RulesError';
  }
}

export interface TeamRules {
  /** What the firm calls this set, shown when it is loaded. */
  name: string;
  /** A line for the team, such as who maintains it. */
  note: string;
  /** Date the file was made, YYYY-MM-DD. */
  updated: string;
  /** Client list in the same plain text the client list box takes. */
  roster: string;
  profiles: string[];
  allowlist: string[];
  customPatterns: CustomPattern[];
  columnRules: ColumnRule[];
  strict: boolean;
  maskAllDates: boolean;
  firstNamesAlone: boolean;
  guessNames: boolean;
}

export const LIMITS = { roster: 2_000_000, allow: 5000, patterns: 200, columns: 100, regex: 500, text: 300 } as const;

export function emptyRules(): TeamRules {
  return { name: 'Team rules', note: '', updated: new Date().toISOString().slice(0, 10), roster: '', profiles: [], allowlist: [], customPatterns: [], columnRules: [], strict: false, maskAllDates: false, firstNamesAlone: true, guessNames: true };
}

/** A group that repeats inside a repeat, the usual way a pattern gets slow on long text. */
const NESTED = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,\d*\})/;

function checkRegex(src: string, flags: string, where: string): void {
  if (src.length === 0 || src.length > LIMITS.regex) throw new RulesError(`${where}: a pattern must be between 1 and ${LIMITS.regex} characters.`);
  if (NESTED.test(src)) throw new RulesError(`${where}: that pattern repeats a repeat, which can freeze the program on long text. Rewrite it more simply.`);
  try {
    new RegExp(src, flags);
  } catch {
    throw new RulesError(`${where}: that pattern is not a valid regular expression.`);
  }
}

const str = (v: unknown, where: string, max: number = LIMITS.text): string => {
  if (typeof v !== 'string') throw new RulesError(`${where} must be text.`);
  if (v.length > max) throw new RulesError(`${where} is too long.`);
  return v;
};
const bool = (v: unknown, dflt: boolean): boolean => (typeof v === 'boolean' ? v : dflt);
const list = (v: unknown, where: string, max: number): unknown[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new RulesError(`${where} must be a list.`);
  if (v.length > max) throw new RulesError(`${where} has more than ${max} entries.`);
  return v;
};

/** Check anything that claims to be rules and return a clean copy. Throws RulesError with a plain sentence. */
export function checkRules(input: unknown): { rules: TeamRules; warnings: string[] } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RulesError('That file does not hold team rules.');
  const o = input as Record<string, unknown>;
  const warnings: string[] = [];
  const base = emptyRules();
  const rules: TeamRules = {
    ...base,
    name: o.name === undefined ? base.name : str(o.name, 'The name'),
    note: o.note === undefined ? '' : str(o.note, 'The note', 1000),
    updated: typeof o.updated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.updated) ? o.updated : base.updated,
    roster: o.roster === undefined ? '' : str(o.roster, 'The client list', LIMITS.roster),
    strict: bool(o.strict, false),
    maskAllDates: bool(o.maskAllDates, false),
    firstNamesAlone: bool(o.firstNamesAlone, true),
    guessNames: bool(o.guessNames, true),
  };
  const seen = new Set<string>();
  for (const p of list(o.profiles, 'The industry list', 20)) {
    const id = str(p, 'An industry', 40);
    if (!isProfileId(id)) warnings.push(`This version does not know the "${id}" industry profile, so it was skipped. Known: ${PROFILE_IDS.join(', ')}.`);
    else if (!seen.has(id)) {
      seen.add(id);
      rules.profiles.push(id);
    }
  }
  rules.allowlist = list(o.allowlist, 'The never hide list', LIMITS.allow).map((w, i) => str(w, `Never hide entry ${i + 1}`, 200)).filter((w) => w.trim());
  list(o.customPatterns, 'The pattern list', LIMITS.patterns).forEach((raw, i) => {
    const where = `Pattern ${i + 1}`;
    if (!raw || typeof raw !== 'object') throw new RulesError(`${where} is not a pattern.`);
    const r = raw as Record<string, unknown>;
    const flags = r.flags === undefined ? 'giu' : str(r.flags, `${where} flags`, 8);
    if (!/^[gimsu]*$/.test(flags)) throw new RulesError(`${where}: only the flags g, i, m, s and u are allowed.`);
    const regex = str(r.regex, `${where} text`, LIMITS.regex + 1);
    checkRegex(regex, flags, where);
    const type = r.type === undefined ? 'CUSTOM' : str(r.type, `${where} type`, 20);
    if (!(ENTITY_TYPES as string[]).includes(type)) throw new RulesError(`${where}: "${type}" is not a type this program knows.`);
    const conf = r.confidence === undefined ? 0.9 : Number(r.confidence);
    if (!(conf > 0 && conf <= 1)) throw new RulesError(`${where}: confidence must be above 0 and at most 1.`);
    rules.customPatterns.push({ name: str(r.name ?? `Pattern ${i + 1}`, `${where} name`, 80), regex, flags, type: type as EntityType, confidence: conf });
  });
  list(o.columnRules, 'The column rule list', LIMITS.columns).forEach((raw, i) => {
    const where = `Column rule ${i + 1}`;
    if (!raw || typeof raw !== 'object') throw new RulesError(`${where} is not a rule.`);
    const r = raw as Record<string, unknown>;
    const re = str(r.re, `${where} text`, LIMITS.regex + 1);
    checkRegex(re, 'i', where);
    const type = str(r.type, `${where} type`, 20);
    if (!(ENTITY_TYPES as string[]).includes(type)) throw new RulesError(`${where}: "${type}" is not a type this program knows.`);
    rules.columnRules.push({ re, type: type as EntityType, why: str(r.why ?? `Column rule ${i + 1}`, `${where} reason`, 120) });
  });
  return { rules, warnings };
}

/** Put a set of rules into a session, replacing what the session had for those parts. */
export function applyRules(session: Session, rules: TeamRules): { people: number; orgs: number; ids: number; allow: number; profiles: number; patterns: number; columns: number } {
  const stats = session.setRoster(rules.roster);
  Object.assign(session.settings, {
    profiles: [...rules.profiles],
    allowlist: [...rules.allowlist],
    customPatterns: rules.customPatterns.map((p) => ({ ...p })),
    columnRules: rules.columnRules.map((c) => ({ ...c })),
    strict: rules.strict,
    maskAllDates: rules.maskAllDates,
    firstNamesAlone: rules.firstNamesAlone,
    guessNames: rules.guessNames,
  });
  return { ...stats, profiles: rules.profiles.length, patterns: rules.customPatterns.length, columns: rules.columnRules.length };
}

/** Read the rules a session is using now, so they can be saved and shared. */
export function captureRules(session: Session, name = 'Team rules', note = ''): TeamRules {
  const s = session.settings;
  return {
    ...emptyRules(),
    name,
    note,
    roster: session.rosterText,
    profiles: [...s.profiles],
    allowlist: [...s.allowlist],
    customPatterns: s.customPatterns.filter((p) => p.name !== 'Added by you').map((p) => ({ ...p })),
    columnRules: s.columnRules.map((c) => ({ ...c })),
    strict: s.strict,
    maskAllDates: s.maskAllDates,
    firstNamesAlone: s.firstNamesAlone,
    guessNames: s.guessNames,
  };
}

const b64 = (u: Uint8Array): string => {
  let s = '';
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** The header is authenticated with the data, so changing the iteration count or version breaks the file. */
const aad = (iterations: number): BufferSource => new TextEncoder().encode(`${RULES_FORMAT}|1|PBKDF2-SHA256|${iterations}`) as unknown as BufferSource;

export async function sealRules(rules: TeamRules, passphrase: string, iterations = 250_000): Promise<string> {
  if (passphrase.length < MIN_PASSPHRASE) throw new RulesError(`Use a passphrase of at least ${MIN_PASSPHRASE} characters. The file holds your client list and may be shared by email or chat.`);
  const clean = checkRules(rules).rules;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(iterations) }, key, new TextEncoder().encode(JSON.stringify(clean))));
  return JSON.stringify({ format: RULES_FORMAT, v: 1, kdf: 'PBKDF2-SHA256', iterations, salt: b64(salt), iv: b64(iv), data: b64(data) });
}

export async function openRules(blob: string, passphrase: string): Promise<{ rules: TeamRules; warnings: string[] }> {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(blob) as Record<string, unknown>;
  } catch {
    throw new RulesError('That file is not a team rules file.');
  }
  if (!j || j.format !== RULES_FORMAT) throw new RulesError('That file is not a team rules file.');
  if (j.v !== 1 || j.kdf !== 'PBKDF2-SHA256') throw new RulesError('That rules file was made by a newer version. Update Controlwright Redact and try again.');
  const iterations = Number(j.iterations);
  if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 2_000_000) throw new RulesError('That rules file has settings this program will not accept.');
  if (typeof j.salt !== 'string' || typeof j.iv !== 'string' || typeof j.data !== 'string') throw new RulesError('That rules file is damaged.');
  let plain: string;
  try {
    const key = await deriveKey(passphrase, unb64(j.salt), iterations);
    plain = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) as unknown as BufferSource, additionalData: aad(iterations) }, key, unb64(j.data) as unknown as BufferSource));
  } catch {
    throw new RulesError('Wrong passphrase, or the file was changed after it was saved.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(plain);
  } catch {
    throw new RulesError('That rules file is damaged.');
  }
  return checkRules(parsed);
}
