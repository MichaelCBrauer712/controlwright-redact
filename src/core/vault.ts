import { fold } from './normalize.js';
import type { EntityType, Span } from './types.js';

export interface VaultEntry {
  token: string;
  type: EntityType;
  original: string;
  key: string;
}

export interface VaultJson {
  version: 1;
  counters: Partial<Record<EntityType, number>>;
  entityNumbers: Array<[string, number]>;
  entries: VaultEntry[];
}

const SUFFIX: Record<string, string> = { first: '_FIRST', last: '_LAST' };

/** Matches a token as written: [NAME_3], [NAME_3_FIRST], [NAME_3_FIRST_V2]. */
export const TOKEN_PATTERN = String.raw`\[[A-Z]+_\d+(?:_[A-Z]+)?(?:_V\d+)?\]`;
const MAX_VARIANTS = 9;

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function b64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * The token map. It lives in memory in the browser and is only ever written out encrypted.
 * The same person or value always gets the same token across every file and paste in a session.
 */
export class Vault {
  private counters: Partial<Record<EntityType, number>> = {};
  private entityNumbers = new Map<string, number>();
  entries = new Map<string, VaultEntry>();

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.counters = {};
    this.entityNumbers.clear();
    this.entries.clear();
  }

  tokenFor(span: Pick<Span, 'type' | 'entityKey' | 'form'>, original: string): string {
    const key = span.entityKey ?? `text:${fold(original).replace(/\s+/g, ' ')}`;
    const ek = `${span.type}|${key}`;
    let n = this.entityNumbers.get(ek);
    if (n === undefined) {
      n = (this.counters[span.type] ?? 0) + 1;
      this.counters[span.type] = n;
      this.entityNumbers.set(ek, n);
    }
    const suffix = span.type === 'NAME' && span.form ? (SUFFIX[span.form] ?? '') : '';
    const base = `[${span.type}_${n}${suffix}]`;
    // The same person written two ways ("Bea" and "Beatriz", "janet moreau" and "Janet Moreau") keeps one number but
    // gets a second token, so that Restore gives back each one exactly as it was written.
    let token = base;
    if (span.type === 'NAME') {
      for (let v = 1; v <= MAX_VARIANTS; v++) {
        token = v === 1 ? base : `${base.slice(0, -1)}_V${v}]`;
        const e = this.entries.get(token);
        if (!e || e.original === original) break;
      }
    }
    if (!this.entries.has(token)) this.entries.set(token, { token, type: span.type, original, key });
    return token;
  }

  /** Put the original values back into text that contains tokens. Tolerates a missing or escaped bracket. */
  restore(text: string): { text: string; replaced: number; unknown: string[] } {
    if (this.entries.size === 0) {
      const none = new Set<string>();
      for (const m of text.matchAll(new RegExp(TOKEN_PATTERN, 'g'))) none.add(m[0]);
      return { text, replaced: 0, unknown: [...none] };
    }
    const names = [...this.entries.keys()].map((t) => t.slice(1, -1)).sort((a, b) => b.length - a.length);
    const alt = names.map(esc).join('|');
    const re = new RegExp(`\\\\?\\[(${alt})\\\\?\\]|(?<![A-Za-z0-9_\\[])(${alt})(?![A-Za-z0-9_\\]])`, 'g');
    let replaced = 0;
    const out = text.replace(re, (_m, a: string | undefined, b: string | undefined) => {
      const e = this.entries.get(`[${a ?? b}]`);
      if (!e) return _m;
      replaced++;
      return e.original;
    });
    const unknown = new Set<string>();
    for (const m of out.matchAll(new RegExp(TOKEN_PATTERN, 'g'))) unknown.add(m[0]);
    return { text: out, replaced, unknown: [...unknown] };
  }

  toJSON(): VaultJson {
    return { version: 1, counters: { ...this.counters }, entityNumbers: [...this.entityNumbers.entries()], entries: [...this.entries.values()] };
  }

  static fromJSON(j: VaultJson): Vault {
    const v = new Vault();
    v.counters = { ...j.counters };
    v.entityNumbers = new Map(j.entityNumbers);
    for (const e of j.entries) v.entries.set(e.token, e);
    return v;
  }

  /** Merge another vault's mappings into this one, keeping existing tokens. */
  mergeFrom(other: Vault): void {
    for (const [ek, n] of other.entityNumbers) if (!this.entityNumbers.has(ek)) this.entityNumbers.set(ek, n);
    for (const [t, c] of Object.entries(other.counters)) this.counters[t as EntityType] = Math.max(this.counters[t as EntityType] ?? 0, c ?? 0);
    for (const [t, e] of other.entries) if (!this.entries.has(t)) this.entries.set(t, e);
  }

  async encrypt(passphrase: string, iterations = 250_000): Promise<string> {
    const enc = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, salt, iterations);
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(this.toJSON())));
    return JSON.stringify({ format: 'controlwright-redact-vault', v: 1, kdf: 'PBKDF2-SHA256', iterations, salt: b64(salt), iv: b64(iv), data: b64(data) });
  }

  static async decrypt(file: string, passphrase: string): Promise<Vault> {
    const j = JSON.parse(file);
    if (j.format !== 'controlwright-redact-vault') throw new Error('This is not a Controlwright Redact vault file.');
    const key = await deriveKey(passphrase, unb64(j.salt), j.iterations);
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) }, key, unb64(j.data));
    } catch {
      throw new Error('Wrong passphrase, or the file is damaged.');
    }
    return Vault.fromJSON(JSON.parse(new TextDecoder().decode(plain)));
  }
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
