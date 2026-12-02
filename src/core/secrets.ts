import { COMMON_WORDS } from './lexicon.js';
import type { EntityType, Span } from './types.js';

/**
 * Detectors for what is not a person or a US account: passwords and keys, crypto wallets, bank and tax numbers from
 * other countries, IP addresses and links that carry a secret. Every rule here is either a published format with a
 * checksum, or needs a label next to the value, so ordinary text does not trip it.
 */

type Push = (start: number, end: number, type: EntityType, confidence: number, reason: string, key: string) => void;

// ---------------------------------------------------------------------------------------------------------------
// Checksums

function sha256(bytes: number[]): number[] {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const msg = bytes.slice();
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  const bits = bytes.length * 8;
  for (let i = 7; i >= 0; i--) msg.push(i >= 4 ? 0 : (bits >>> (i * 8)) & 0xff);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = (msg[off + i * 4] << 24) | (msg[off + i * 4 + 1] << 16) | (msg[off + i * 4 + 2] << 8) | msg[off + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += hh;
  }
  const out: number[] = [];
  for (const x of h) out.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255);
  return out;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** A Bitcoin style address with a valid base58 check. */
export function validBase58Check(s: string): boolean {
  let n = [0];
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) return false;
    let carry = v;
    for (let i = 0; i < n.length; i++) {
      carry += n[i] * 58;
      n[i] = carry & 255;
      carry >>= 8;
    }
    while (carry) {
      n.push(carry & 255);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch === '1') n.push(0);
    else break;
  }
  n = n.reverse();
  if (n.length !== 25) return false;
  const check = sha256(sha256(n.slice(0, 21)));
  return n.slice(21).every((b, i) => b === check[i]);
}

const IBAN_LEN: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, EG: 29,
  ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20,
  LB: 28, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24,
  RS: 22, SA: 24, SE: 24, SI: 19, SK: 24, SM: 27, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

/** An IBAN with the right length for its country and a passing mod 97 check. */
export function validIban(raw: string): boolean {
  const s = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const want = IBAN_LEN[s.slice(0, 2)];
  if (!want || s.length !== want) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

function luhnOk(d: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = d.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Passwords and keys

const KNOWN_KEYS: Array<[RegExp, string]> = [
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, 'Amazon access key ID'],
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,255}(?![A-Za-z0-9])/g, 'GitHub token'],
  [/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{22,255}/g, 'GitHub token'],
  [/(?<![A-Za-z0-9])(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, 'Stripe key'],
  [/(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/g, 'Slack token'],
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/g, 'Google API key'],
  [/(?<![A-Za-z0-9_-])sk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}/g, 'AI service key'],
  [/(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, 'SendGrid key'],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/g, 'npm token'],
  [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, 'Signed login token (JWT)'],
];

/** Words that mean a value is not a secret even right after a label ("password: required"). */
const NOT_A_VALUE = new Set([
  'none', 'null', 'nil', 'true', 'false', 'yes', 'no', 'required', 'optional', 'changed', 'reset', 'set', 'hidden', 'redacted', 'masked', 'unknown', 'empty', 'blank', 'tbd', 'todo', 'expired',
  'invalid', 'incorrect', 'wrong', 'missing', 'pending', 'sent', 'saved', 'stored', 'protected', 'managed', 'policy', 'manager', 'reminder', 'verified', 'enabled', 'disabled', 'needed', 'unchanged',
]);

const LABEL_WORDS = String.raw`pass(?:word|wd|code|phrase)|pwd|passw|secret|api[ _-]?key|apikey|access[ _-]?key(?:[ _-]?id)?|secret[ _-]?(?:access[ _-]?)?key|private[ _-]?key|client[ _-]?secret|(?:auth|access|refresh|bearer|session|api|bot|oauth)[ _-]?token|token|credentials?|security[ _-]?(?:answer|code)|pin[ _-]?code|(?:door[ _-]?lock|lock[ _-]?box|key[ _-]?box|lock|door|gate|garage|entry|keypad|alarm|portal|access|safe|vault|locker|padlock)[ _-]?codes?|login|(?:backup|recovery|mfa|2fa|verification|one[ -]time|reset)[ _-]?codes?|otp`;

function looksLikeValue(v: string, strongLabel: boolean): boolean {
  if (v.length < (strongLabel ? 4 : 8)) return false;
  if (/^[*xX•.\-_#<\[{(%$]+$/.test(v) || /^[<\[{(%$]/.test(v)) return false;
  const low = v.toLowerCase();
  if (NOT_A_VALUE.has(low)) return false;
  if (/^[a-z]+$/.test(low) && (COMMON_WORDS.has(low) || low.length < 6)) return false;
  if (!strongLabel && !/\d/.test(v) && !/[^A-Za-z]/.test(v)) return false;
  return true;
}

function detectSecrets(text: string, push: Push): void {
  for (const [re, why] of KNOWN_KEYS) {
    for (const m of text.matchAll(re)) push(m.index!, m.index! + m[0].length, 'SECRET', 0.97, why, 'SECRET:' + m[0]);
  }
  for (const m of text.matchAll(/-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]{0,6000}?-----END [A-Z ]*PRIVATE KEY-----|[\s\S]{0,4000})/g)) {
    push(m.index!, m.index! + m[0].length, 'SECRET', 0.99, 'Private key block', 'SECRET:' + m[0].slice(0, 80));
  }
  for (const m of text.matchAll(/\bBearer\s+([A-Za-z0-9._~+/=-]{16,})/g)) {
    const s = m.index! + m[0].length - m[1].length;
    push(s, s + m[1].length, 'SECRET', 0.9, 'Bearer token', 'SECRET:' + m[1]);
  }
  // user:password@host inside a link or connection string
  for (const m of text.matchAll(/\b[a-z][a-z0-9+.-]{1,20}:\/\/([^\s:/@]{1,64}:[^\s@/]{3,128})@/gi)) {
    const s = m.index! + m[0].indexOf(m[1]);
    push(s, s + m[1].length, 'SECRET', 0.95, 'Login inside a link', 'SECRET:' + m[1]);
  }
  // name = value, name: value or "name is value" where the name says it is a password or a key.
  const assign = new RegExp(
    String.raw`(?<![\p{L}\p{N}])((?:[A-Za-z0-9_.-]{0,40}?)(?:${LABEL_WORDS})(?:[A-Za-z0-9_.-]{0,40}?))(?:[ \t]+(?:for|of|to|on|we|you|they|our|use|used|that|which|stored|kept)\b[^\n:="'.]{1,40}?)?[ \t]*(?:[:=]|,?[ \t]+(?:which[ \t]+(?:is|was)|that[ \t]+is|is|was|=|will be|changed to|now)[ \t]+)[ \t]*(?:"([^"\n]{4,128})"|'([^'\n]{4,128})'|“([^”\n]{4,128})”|([^\s"'“”,;]{4,200}))`,
    'giu',
  );
  for (const m of text.matchAll(assign)) {
    const label = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4] ?? m[5];
    if (!value) continue;
    const strong = /pass(?:word|wd|code|phrase)|pwd|passw|secret|private|credential|security|(?:door|lock|lock[ _-]?box|key[ _-]?box|gate|garage|entry|keypad|alarm|portal|access|safe|vault|locker|padlock)[ _-]?code/.test(label);
    let v = value;
    if (m[5] !== undefined) v = v.replace(/[.)\]]+$/, '');
    if (!looksLikeValue(v, strong)) continue;
    const at = m.index! + m[0].lastIndexOf(value);
    push(at, at + v.length, 'SECRET', strong ? 0.92 : 0.88, 'Value after a password or key label', 'SECRET:' + v);
  }
  // "pay online with access code WK4M-77Q2-ZP9T", "door code 739-4851-26": the code follows its label with no colon or "is".
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:access|door[ _-]?lock|lock[ _-]?box|key[ _-]?box|lock|door|gate|garage|entry|keypad|alarm|portal|safe|vault|locker|padlock)[ _-]?codes?[ \t]+(?:is[ \t]+|was[ \t]+)?([A-Za-z0-9][A-Za-z0-9-]{5,40})(?![A-Za-z0-9-])/giu)) {
    const v = m[1];
    if (!/\d/.test(v) || NOT_A_VALUE.has(v.toLowerCase())) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) continue;
    const at = m.index! + m[0].length - v.length;
    push(at, at + v.length, 'SECRET', 0.82, 'Code right after an access or door code label', 'SECRET:' + v);
  }
  // "combination 34-12-56", "safe combination 4417": a dial or keypad combination. A bare "combination" needs three numbers joined by hyphens, so "a combination of 60/40" stays readable.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:(?:safe|vault|locker|padlock|lock)[ _-]?)?(?:combination|combo)[ \t]*(?:[:=]|is\b|was\b)?[ \t]*(\d{1,2}(?:[ \t]?[-–][ \t]?\d{1,2}){2,3}|\d{4,8})(?![\d-])/giu)) {
    const v = m[1];
    const labeled = /^(?:safe|vault|locker|padlock|lock)/i.test(m[0]);
    if (!labeled && !/[-–]/.test(v)) continue;
    if (!labeled && /^[ \t]*(?:%|percent|split|allocation|stocks?|bonds?|equit|cash|mix|portfolio)/i.test(text.slice(m.index! + m[0].length, m.index! + m[0].length + 14))) continue;
    const at = m.index! + m[0].length - v.length;
    push(at, at + v.length, 'SECRET', 0.84, 'Numbers after the word combination', 'SECRET:' + v);
  }
  // "changed the password last week to Blue-Heron-47!": a few plain words, then to or is, then a value with a digit or a symbol in it.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:pass(?:word|wd|code|phrase)|pwd)(?:[ \t]+[a-z']+){0,5}?[ \t]+(?:to|is|was|=)[ \t]+(?:"([^"\n]{4,128})"|'([^'\n]{4,128})'|([^\s"'“”,;]{6,128}))/giu)) {
    const raw = m[1] ?? m[2] ?? m[3];
    const v = m[3] !== undefined ? raw.replace(/[.)\]]+$/, '') : raw;
    if (!/[\d]/.test(v) && !/[^A-Za-z]/.test(v)) continue;
    if (!looksLikeValue(v, true)) continue;
    const at = m.index! + m[0].lastIndexOf(raw);
    push(at, at + v.length, 'SECRET', 0.86, 'Value after a password label and a few words', 'SECRET:' + v);
  }
  // "password Tr1cky!Pass2026": the label, a space and a value that has a digit and a letter in it.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:pass(?:word|wd|code)|pwd),?[ \t]+([^\s"'“”,;:]{8,64})/giu)) {
    const v = m[1].replace(/[.)\]]+$/, '');
    if (!/\d/.test(v) || !/[A-Za-z]/.test(v) || !looksLikeValue(v, true)) continue;
    const at = m.index! + m[0].length - m[1].length;
    push(at, at + v.length, 'SECRET', 0.84, 'Password-like value after the word password', 'SECRET:' + v);
  }
  // "passphrase maple fox lantern 4412": a spoken style passphrase, plain words that end in a number, right after the label.
  const NOT_PHRASE_LEAD = new Set(['is', 'was', 'for', 'to', 'of', 'on', 'in', 'the', 'a', 'an', 'your', 'my', 'our', 'their', 'and', 'with', 'not', 'has', 'had', 'will', 'can', 'must', 'should', 'if', 'when', 'at', 'by', 'from', 'as', 'it', 'its', 'this', 'that', 'you', 'we', 'they', 'be', 'are', 'reset', 'change', 'changed', 'policy', 'manager', 'rules', 'required']);
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:pass(?:phrase|code)|pass[ -]phrase)[ \t]+((?:[a-z]{2,12}[ \t]+){2,5}[a-z]{0,8}\d[a-z\d]{0,8})(?![\p{L}\p{N}])/gu)) {
    const lead = m[1].split(/[ \t]+/)[0];
    if (NOT_PHRASE_LEAD.has(lead)) continue;
    const at = m.index! + m[0].length - m[1].length;
    push(at, at + m[1].length, 'SECRET', 0.86, 'Plain words and a number after a passphrase label', 'SECRET:' + m[1]);
  }
  // password "value" with no colon, as people type it in notes.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(?:pass(?:word|wd|code|phrase)|pwd)[ \t]+(?:"([^"\n]{4,128})"|“([^”\n]{4,128})”)/giu)) {
    const v = m[1] ?? m[2];
    if (!looksLikeValue(v, true)) continue;
    const at = m.index! + m[0].lastIndexOf(v);
    push(at, at + v.length, 'SECRET', 0.9, 'Quoted value after a password label', 'SECRET:' + v);
  }
  // A security question and its answer: "what is your mother's maiden name?" then "Truscott" on the next line, or "first pet: Biscuit".
  const QUESTION = String.raw`(?:mother['’]?s[ \t]+maiden[ \t]+name|maiden[ \t]+name|first[ \t]+pet(?:['’]s[ \t]+name)?|name[ \t]+of[ \t]+your[ \t]+(?:first[ \t]+)?pet|pet['’]s[ \t]+name|first[ \t]+car|first[ \t]+(?:school|employer|boss|teacher)|street[ \t]+(?:you[ \t]+)?grew[ \t]+up[ \t]+on|city[ \t]+(?:you[ \t]+were[ \t]+)?born[ \t]+in|favou?rite[ \t]+(?:teacher|book|movie|food|color|colour)|childhood[ \t]+(?:nickname|best[ \t]+friend|street)|security[ \t]+question)`;
  const NOT_AN_ANSWER = new Set(['i', 'my', 'it', 'the', 'we', 'no', 'yes', 'sorry', 'ok', 'okay', 'hold', 'one', 'let', 'sure', 'thanks', 'thank', 'hi', 'hello', 'please', 'what', 'why', 'how', 'can', 'could', 'do', 'did', 'is', 'are', 'was', 'sir', 'that', 'this', 'there', 'not', 'and', 'but', 'a', 'an', 'of', 'for', 'to', 'in', 'on', 'at']);
  for (const m of text.matchAll(new RegExp(String.raw`^[^\n]*${QUESTION}[^\n]*\?[ \t]*\r?\n((?:\[[^\]\n]{1,12}\][ \t]*)?(?:[\p{L}][\p{L} .'’-]{0,24}:[ \t]*)?)([\p{L}\d][\p{L}\d'’ -]{1,38}[\p{L}\d])\.?[ \t]*(?=\r?\n|$)`, 'gimu'))) {
    const answer = m[2];
    const words = answer.split(/[ \t]+/);
    if (words.length > 3 || NOT_AN_ANSWER.has(words[0].toLowerCase())) continue;
    if (words.length === 1 && (COMMON_WORDS.has(answer.toLowerCase()) || NOT_A_VALUE.has(answer.toLowerCase()))) continue;
    const at = m.index! + m[0].lastIndexOf(answer);
    push(at, at + answer.length, 'SECRET', 0.82, 'Answer to a security question', 'SECRET:' + answer);
  }
  // "mother's maiden name is Truscott", "first pet: Biscuit": the question and the answer on one line.
  const INLINE_QUESTION = QUESTION.replace('|maiden[ \\t]+name|', '|');
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\p{L}\p{N}])${INLINE_QUESTION}[ \t]*(?:[:=]|,?[ \t]+(?:is|was|=)[ \t]+)[ \t]*(\p{L}[\p{L}\d'’-]{2,24})(?![\p{L}\d])`, 'giu'))) {
    const v = m[1];
    if (NOT_A_VALUE.has(v.toLowerCase()) || NOT_AN_ANSWER.has(v.toLowerCase()) || COMMON_WORDS.has(v.toLowerCase())) continue;
    const at = m.index! + m[0].length - v.length;
    push(at, at + v.length, 'SECRET', 0.84, 'Answer to a security question', 'SECRET:' + v);
  }
  // A recovery phrase: 12, 15, 18, 21 or 24 plain words after a label that says so.
  const phrase = /\b(?:recovery|seed|backup|mnemonic|secret)[ \t]+(?:phrase|words|seed)\b|\bmnemonic\b/gi;
  for (const m of text.matchAll(phrase)) {
    const rest = text.slice(m.index! + m[0].length, m.index! + m[0].length + 400);
    const wordRun = /^[^\n.]{0,80}?[:\-–—][ \t]*((?:[a-z]{3,8}[ \t]){11,23}[a-z]{3,8})(?![a-z])/.exec(rest) ?? /^[ \t]*((?:[a-z]{3,8}[ \t]){11,23}[a-z]{3,8})(?![a-z])/.exec(rest);
    if (!wordRun) continue;
    const count = wordRun[1].split(/[ \t]+/).length;
    if (![12, 15, 18, 21, 24].includes(count)) continue;
    const at = m.index! + m[0].length + rest.indexOf(wordRun[1]);
    push(at, at + wordRun[1].length, 'SECRET', 0.97, 'Recovery phrase', 'SECRET:' + wordRun[1]);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Crypto, international numbers, network

function detectCrypto(text: string, push: Push): void {
  for (const m of text.matchAll(/(?<![A-Za-z0-9])0x[a-fA-F0-9]{40}(?![A-Za-z0-9])/g)) push(m.index!, m.index! + 42, 'CRYPTO', 0.95, 'Ethereum style wallet address', 'CRYPTO:' + m[0].toLowerCase());
  for (const m of text.matchAll(/(?<![A-Za-z0-9])bc1[ac-hj-np-z02-9]{11,87}(?![A-Za-z0-9])/g)) push(m.index!, m.index! + m[0].length, 'CRYPTO', 0.95, 'Bitcoin wallet address', 'CRYPTO:' + m[0]);
  for (const m of text.matchAll(/(?<![A-Za-z0-9])[13][1-9A-HJ-NP-Za-km-z]{25,34}(?![A-Za-z0-9])/g)) {
    if (validBase58Check(m[0])) push(m.index!, m.index! + m[0].length, 'CRYPTO', 0.95, 'Bitcoin wallet address', 'CRYPTO:' + m[0]);
  }
}

const UK_NI = /(?<![A-Za-z0-9])(?!BG|GB|KN|NK|NT|TN|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z][ ]?\d{2}[ ]?\d{2}[ ]?\d{2}[ ]?[A-D](?![A-Za-z0-9])/g;

function detectIntl(text: string, push: Push): void {
  for (const m of text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?(?![A-Za-z0-9])/g)) {
    // Spaces may split the groups differently from the standard four, so test the text with the spaces taken out.
    if (validIban(m[0])) push(m.index!, m.index! + m[0].length, 'ACCOUNT', 0.96, 'IBAN bank account number', 'ACCOUNT:' + m[0].replace(/\s+/g, ''));
  }
  // A SWIFT or BIC code needs the label beside it: eight or eleven capitals and digits, bank, country, place and an optional branch.
  for (const m of text.matchAll(/\b(?:swift|bic)(?:[ \t/-]+(?:code|bic|swift|address))?[ \t]*(?:is|:|=|#)?[ \t]*([A-Za-z]{6}[A-Za-z0-9]{2}(?:[A-Za-z0-9]{3})?)(?![A-Za-z0-9])/gi)) {
    if (m[1] !== m[1].toUpperCase() || !/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(m[1])) continue;
    const at = m.index! + m[0].length - m[1].length;
    push(at, at + m[1].length, 'ACCOUNT', 0.9, 'SWIFT or BIC bank code after its label', 'ACCOUNT:swift:' + m[1]);
  }
  for (const m of text.matchAll(UK_NI)) push(m.index!, m.index! + m[0].length, 'NATIONALID', 0.9, 'UK National Insurance number', 'NATIONALID:' + m[0].replace(/\s+/g, ''));
  for (const m of text.matchAll(/(?<![\d-])([1-79]\d{2})([ -])(\d{3})\2(\d{3})(?![\d-])/g)) {
    const d = m[1] + m[3] + m[4];
    if (luhnOk(d)) {
      const ctx = text.slice(Math.max(0, m.index! - 30), m.index!);
      push(m.index!, m.index! + m[0].length, 'NATIONALID', /\b(?:SIN|social\s+insurance)\b/i.test(ctx) ? 0.92 : 0.75, 'Canadian Social Insurance number', 'NATIONALID:' + d);
    }
  }
  // A number after the name of a foreign tax or identity number.
  const label =
    String.raw`national[ \t]+(?:insurance|id|identification|identity)(?:[ \t]+(?:number|no\.?))?|\bNINO\b|\bNI[ \t]*(?:number|no\.?)|social[ \t]+insurance(?:[ \t]+number)?|\bSIN\b|steuer[ \t-]*(?:id(?:entifikationsnummer)?|nummer)|(?:steuerliche[ \t]+)?identifikationsnummer|tax[ \t]+(?:identification(?:[ \t]+number)?|id\b)|\bNIF\b|\bCPF\b|\bAadhaar\b|\bBSN\b|personnummer|codice[ \t]+fiscale|\bDNI\b|\bNIE\b|(?:resident|citizen)[ \t]+(?:id|registration)[ \t]+(?:number|no\.?)`;
  const labeled = new RegExp(String.raw`(?:${label})[ \t]*(?:\([^)\n]{1,40}\))?[ \t]*(?:no\.?|number|num\.?|#)?[ \t]*[:#=]?[ \t]*([A-Z0-9][A-Z0-9 .-]{5,20}[A-Z0-9])(?![A-Za-z0-9])`, 'gi');
  for (const m of text.matchAll(labeled)) {
    const v = m[1].replace(/[ .-]+$/, '');
    if (!/\d{4}/.test(v.replace(/[ .-]/g, ''))) continue;
    const at = m.index! + m[0].lastIndexOf(m[1]);
    push(at, at + v.length, 'NATIONALID', 0.88, 'Number after a national ID label', 'NATIONALID:' + v.replace(/[ .-]/g, ''));
  }
  // Indian PAN (five letters, four digits, a letter), Medicare Beneficiary Identifier and unlabeled Aadhaar style numbers.
  for (const m of text.matchAll(/(?<![A-Za-z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Za-z0-9])/g)) push(m.index!, m.index! + 10, 'NATIONALID', 0.8, 'Indian PAN format', 'NATIONALID:' + m[0]);
  for (const m of text.matchAll(/(?<![A-Za-z0-9])[1-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d-?[AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d-?[AC-HJKMNP-RT-Y]{2}\d{2}(?![A-Za-z0-9])/g)) {
    push(m.index!, m.index! + m[0].length, 'NATIONALID', 0.85, 'Medicare Beneficiary Identifier format', 'NATIONALID:' + m[0].replace(/-/g, ''));
  }
  for (const m of text.matchAll(/(?<![\d-])[2-9]\d{3} \d{4} \d{4}(?![\d-])/g)) push(m.index!, m.index! + m[0].length, 'NATIONALID', 0.7, 'Twelve digits in three groups of four (Aadhaar style)', 'NATIONALID:' + m[0].replace(/ /g, ''));
  // German street and postcode: "Hohenzollernstraße 27, 80801 München".
  for (const m of text.matchAll(/(?<![\p{L}])\p{Lu}[\p{L}-]{2,30}(?:(?:straße|strasse)[ \t]+\d{1,4}[a-z]?(?:,?[ \t]+\d{5}[ \t]+\p{Lu}[\p{L}-]+)?|(?:gasse|allee|weg|platz|ring|ufer|damm)[ \t]+\d{1,4}[a-z]?,?[ \t]+\d{5}[ \t]+\p{Lu}[\p{L}-]+)/gu)) {
    push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.82, 'German street address', 'ADDRESS:' + m[0].toLowerCase().replace(/\s+/g, ' '));
  }
  // International phone numbers: a plus, the country code and groups of digits.
  for (const m of text.matchAll(/(?<![\w+])\+(?!1[\s.-]?\(?\d{3})([2-9]\d{0,2})((?:[ .-]?\(?\d{1,5}\)?){2,5})(?![\d])/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) continue;
    push(m.index!, m.index! + m[0].trimEnd().length, 'PHONE', 0.9, 'International phone number', 'PHONE:' + digits);
  }
  // A UK style number after a phone label: 07700 900482, 01423 555019.
  for (const m of text.matchAll(/(?<![\d+])0[1-9]\d{2,4}[ ]\d{5,6}(?!\d)/g)) {
    const ctx = text.slice(Math.max(0, m.index! - 24), m.index!);
    if (/(?:phone|mobile|mob|tel|cell|call|fax)\b[^\n\d]{0,12}$/i.test(ctx)) push(m.index!, m.index! + m[0].length, 'PHONE', 0.85, 'UK phone number after a label', 'PHONE:' + m[0].replace(/\D/g, ''));
  }
  // UK postcodes: after a street address line or a town, "HG1 4PT".
  for (const m of text.matchAll(/(?<![A-Za-z0-9])([A-Z]{1,2}\d[A-Z\d]?)[ ]?(\d[A-Z]{2})(?![A-Za-z0-9])/g)) {
    const around = text.slice(Math.max(0, m.index! - 60), m.index!);
    if (/(?:,|\n)[ \t]*[\p{L} .'-]{2,30},?[ \t]*$/u.test(around) || /\b(?:UK|United Kingdom|England|Scotland|Wales|postcode|post code)\b/i.test(text.slice(m.index!, m.index! + 40) + around)) {
      push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.8, 'UK postcode', 'ADDRESS:' + (m[1] + m[2]).toLowerCase());
    }
  }
}

const SENSITIVE_PARAM = /^(?:token|access_token|auth|authorization|key|api_?key|apikey|secret|sig|signature|session|sessionid|sid|jwt|password|pwd|code|otp|ticket|credential|bearer)$/i;

function detectNetwork(text: string, push: Push): void {
  for (const m of text.matchAll(/(?<![\w.])((?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))(?![\d]|\.\d)/g)) {
    const ctx = text.slice(Math.max(0, m.index! - 14), m.index!);
    if (/\b(?:v|ver|version|release|build|rev)\.?\s*$/i.test(ctx)) continue;
    if (/^(?:0\.0\.0\.0|127\.0\.0\.1|255\.255\.255\.\d+)$/.test(m[1])) continue;
    if (/^(?:[1-9]\.){3}[1-9]$/.test(m[1])) continue; // 1.2.3.4 style versions
    if (/^(?:192\.0\.2|198\.51\.100|203\.0\.113)\./.test(m[1])) continue; // addresses set aside for documentation
    push(m.index!, m.index! + m[1].length, 'IP', 0.85, 'IP address', 'IP:' + m[1]);
  }
  for (const m of text.matchAll(/(?<![\w:])(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}(?![\w:])|(?<![\w:])(?:[0-9a-fA-F]{1,4}:){1,6}:(?:[0-9a-fA-F]{1,4}:?){1,6}(?![\w:])/g)) {
    if (/^[\d:]+$/.test(m[0]) && !m[0].includes('::') && m[0].split(':').length < 8) continue;
    push(m.index!, m.index! + m[0].length, 'IP', 0.8, 'IPv6 address', 'IP:' + m[0].toLowerCase());
  }
  // A server name inside a private network: "db-reports.corp.example", "files.internal".
  for (const m of text.matchAll(/(?<![\w.@/-])(?:[a-z0-9][a-z0-9-]*\.)+(?:corp|internal|intranet|lan|local|home)(?:\.[a-z0-9][a-z0-9-]*)*(?![\w-])/gi)) {
    if (m[0].length < 9) continue;
    push(m.index!, m.index! + m[0].length, 'URL', 0.8, 'Server name inside a private network', 'URL:host:' + m[0].toLowerCase());
  }
  // A personal profile link names one person.
  for (const m of text.matchAll(/(?<![\w.@-])(?:(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9%_-]{3,100}\/?)/gi)) {
    push(m.index!, m.index! + m[0].replace(/\/$/, '').length, 'URL', 0.85, 'Personal profile link', 'URL:' + m[0].toLowerCase());
  }
  // Links that hold a secret or point inside a private network. An ordinary public link is left alone.
  for (const m of text.matchAll(/\b(?:https?|ftp|sftp|ssh|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp)s?:\/\/[^\s<>"'`]+/gi)) {
    let url = m[0].replace(/[.,;:!?)\]}]+$/, '');
    if (url.length < 12) continue;
    let reason = '';
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase();
      for (const [k, v] of u.searchParams) if (SENSITIVE_PARAM.test(k) && v.length >= 6) reason = `Link with a ${k.toLowerCase()} in it`;
      if (u.password) reason = 'Link with a login in it';
      else if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || host === 'localhost' || /\.(?:local|internal|corp|lan|intranet|home)$/.test(host)) reason = 'Link to a private or internal address';
      else if (u.pathname.split('/').some((seg) => seg.length >= 24 && /\d/.test(seg) && /^[A-Za-z0-9_-]+$/.test(seg))) reason = 'Link with a long private code in it';
    } catch {
      continue;
    }
    if (reason) push(m.index!, m.index! + url.length, 'URL', 0.9, reason, 'URL:' + url);
  }
}

export function detectExtra(text: string): Span[] {
  const out: Span[] = [];
  const push: Push = (start, end, type, confidence, reason, key) => {
    if (end > start) out.push({ start, end, type, source: 'pattern', confidence, entityKey: key, reason });
  };
  detectSecrets(text, push);
  detectCrypto(text, push);
  detectIntl(text, push);
  detectNetwork(text, push);
  return out;
}
