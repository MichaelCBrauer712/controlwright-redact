/**
 * Offline license keys. A key is `CWR1.<payload>.<signature>`: a small JSON payload and an Ed25519 signature over the
 * exact payload text. The program carries only the public key, so it can check a key without any network and cannot
 * make one. Uses WebCrypto only, so the same code runs in the browser page, the command line and the server.
 */

export type Plan = 'demo' | 'solo' | 'firm' | 'container';

export interface LicensePayload {
  v: 1;
  /** Unique key id, shown in support requests and used to revoke by listing in a future release. */
  id: string;
  plan: Exclude<Plan, 'demo'>;
  holder: string;
  /** People the license is sold for. Not enforced offline, shown for the customer's records. */
  seats: number;
  /** Dates as YYYY-MM-DD, UTC. */
  issued: string;
  expires: string;
}

export interface Limits {
  /** Largest text, in characters, for one scrub. */
  maxChars: number;
  /** Largest table, in rows, for one CSV. */
  maxRows: number;
  /** Largest client list, in lines. */
  maxRoster: number;
  xlsx: boolean;
  docx: boolean;
  /** May read scanned pages and images with the built in text reader (command line and server only). */
  ocr: boolean;
  /** Largest PDF, in pages. */
  pdfPages: number;
  /** May run the local server and the REST API. */
  server: boolean;
  /** May run the container build for a firm's own cloud account. */
  container: boolean;
}

const OPEN = Number.POSITIVE_INFINITY;

/**
 * What each plan may do. These numbers are placeholders until the pricing is decided. Change them here and nowhere else.
 */
export const PLAN_LIMITS: Record<Plan, Limits> = {
  demo: { maxChars: 4000, maxRows: 50, maxRoster: 25, xlsx: false, docx: false, ocr: false, pdfPages: 3, server: false, container: false },
  solo: { maxChars: OPEN, maxRows: OPEN, maxRoster: OPEN, xlsx: true, docx: true, ocr: true, pdfPages: OPEN, server: false, container: false },
  firm: { maxChars: OPEN, maxRows: OPEN, maxRoster: OPEN, xlsx: true, docx: true, ocr: true, pdfPages: OPEN, server: true, container: false },
  container: { maxChars: OPEN, maxRows: OPEN, maxRoster: OPEN, xlsx: true, docx: true, ocr: true, pdfPages: OPEN, server: true, container: true },
};

export const UNLIMITED: Limits = PLAN_LIMITS.container;

export type LicenseStatus = 'licensed' | 'demo' | 'expired' | 'invalid';

export interface LicenseState {
  status: LicenseStatus;
  plan: Plan;
  limits: Limits;
  license?: LicensePayload;
  /** A sentence for the person, never technical. */
  message: string;
  /** Whole days left when licensed. */
  daysLeft?: number;
}

export class LimitError extends Error {
  constructor(
    message: string,
    readonly limit: keyof Limits,
  ) {
    super(message);
    this.name = 'LimitError';
  }
}

const PREFIX = 'CWR1';
const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes: Uint8Array | ArrayBuffer): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const subtle = (): SubtleCrypto => {
  if (typeof crypto === 'undefined' || !crypto.subtle) throw new Error('This browser or runtime cannot check license keys.');
  return crypto.subtle;
};

/** A new signing key pair. The private key never ships; the public key goes into the build. */
export async function generateKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  const kp = (await subtle().generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pub = new Uint8Array(await subtle().exportKey('raw', kp.publicKey));
  const priv = new Uint8Array(await subtle().exportKey('pkcs8', kp.privateKey));
  return { publicKey: b64url(pub), privateKey: b64url(priv) };
}

export async function issueLicense(payload: LicensePayload, privateKey: string): Promise<string> {
  const key = await subtle().importKey('pkcs8', unb64url(privateKey), { name: 'Ed25519' }, false, ['sign']);
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await subtle().sign({ name: 'Ed25519' }, key, enc.encode(body)));
  return `${PREFIX}.${body}.${b64url(sig)}`;
}

const DAY = 86_400_000;
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

function demo(message: string, status: LicenseStatus = 'demo'): LicenseState {
  return { status, plan: 'demo', limits: PLAN_LIMITS.demo, message };
}

/** Check a key against the public key. Never throws for a bad key: the answer is a state the app can show. */
export async function checkLicense(key: string | null | undefined, publicKey: string, now: Date = new Date()): Promise<LicenseState> {
  const text = (key ?? '').trim().replace(/\s+/g, '');
  if (!text) return demo('No license key. Demo limits apply.');
  const parts = text.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return demo('That does not look like a Controlwright Redact license key.', 'invalid');
  let ok = false;
  let payload: LicensePayload;
  try {
    const pub = await subtle().importKey('raw', unb64url(publicKey), { name: 'Ed25519' }, false, ['verify']);
    ok = await subtle().verify({ name: 'Ed25519' }, pub, unb64url(parts[2]), enc.encode(parts[1]));
    payload = JSON.parse(dec.decode(unb64url(parts[1]))) as LicensePayload;
  } catch {
    return demo('That license key could not be read. Check that it was copied completely.', 'invalid');
  }
  if (!ok) return demo('That license key is not valid for this program.', 'invalid');
  if (payload.v !== 1 || !(payload.plan in PLAN_LIMITS) || (payload.plan as string) === 'demo' || !isDate(payload.issued) || !isDate(payload.expires) || typeof payload.id !== 'string') {
    return demo('That license key is damaged.', 'invalid');
  }
  const issued = Date.parse(`${payload.issued}T00:00:00Z`);
  const expires = Date.parse(`${payload.expires}T00:00:00Z`) + DAY; // valid through the whole expiry day
  if (now.getTime() < issued - DAY) return demo('That license key is not valid yet. Check this computer\'s date.', 'invalid');
  if (now.getTime() >= expires) return { ...demo(`The license for ${payload.holder} expired on ${payload.expires}. Demo limits apply.`, 'expired'), license: payload };
  const daysLeft = Math.ceil((expires - now.getTime()) / DAY);
  return { status: 'licensed', plan: payload.plan, limits: PLAN_LIMITS[payload.plan], license: payload, daysLeft, message: `Licensed to ${payload.holder}, ${payload.plan} plan, through ${payload.expires}.` };
}

/** What every user sees when enforcement is off (development builds). */
export function openState(): LicenseState {
  return { status: 'licensed', plan: 'container', limits: UNLIMITED, message: 'Development build. No license needed.' };
}

export function describeLimit(limit: keyof Limits, s: LicenseState): string {
  const why = s.status === 'expired' ? 'The license has expired.' : 'This is the demo version.';
  switch (limit) {
    case 'maxChars':
      return `${why} Text longer than ${s.limits.maxChars.toLocaleString('en-US')} characters needs a license.`;
    case 'maxRows':
      return `${why} Tables longer than ${s.limits.maxRows.toLocaleString('en-US')} rows need a license.`;
    case 'maxRoster':
      return `${why} Client lists longer than ${s.limits.maxRoster.toLocaleString('en-US')} lines need a license.`;
    case 'xlsx':
      return `${why} Excel files need a license.`;
    case 'docx':
      return `${why} Word files need a license.`;
    case 'ocr':
      return `${why} Reading scanned pages and images needs a license.`;
    case 'pdfPages':
      return `${why} PDFs longer than ${s.limits.pdfPages} pages need a license.`;
    case 'server':
      return 'The local server and API need a Firm or Container license.';
    case 'container':
      return 'The container build needs a Container license.';
  }
}
