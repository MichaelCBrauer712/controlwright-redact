/**
 * Scoring for the side by side comparison. It works on the text a tool returns and nothing else, so any tool that
 * turns text into masked text can be scored the same way, with no access to how it works inside.
 *
 * Markers in a pack file:
 *   [[text|TAG]]            must be masked. TAG groups the result (NAME, ID, ACCT, CONTACT, ADDR, DATE, SECRET, CRYPTO, NET, SPOKEN, SPACED).
 *   [[text|TAG|tok1,tok2]]  the same, scored on exactly those words instead of the ones worked out from the text.
 *   {{text}}                must stay readable.
 * Nothing is scored for text outside a marker.
 */

export interface MustItem {
  kind: 'must';
  doc: string;
  text: string;
  tag: string;
  /** Words that must be gone from the output for the item to count as masked. */
  tokens: string[];
  /** For SPOKEN and SPACED items: sequences that must be gone. */
  windows?: string[];
}
export interface KeepItem {
  kind: 'keep';
  doc: string;
  text: string;
}
export type Item = MustItem | KeepItem;

export interface Doc {
  name: string;
  text: string;
  items: Item[];
}

const STOP = new Set(['the', 'and', 'for', 'mrs', 'jr', 'sr', 'dr', 'mr', 'ms']);
const GENERIC = new Set([
  'street', 'court', 'drive', 'road', 'avenue', 'lane', 'place', 'apartment', 'united', 'kingdom', 'suite', 'mews',
  'admin', 'com', 'net', 'org', 'edu', 'gov', 'example', 'gmail', 'yahoo', 'outlook', 'https', 'http', 'www',
]);

export function words(s: string): string[] {
  return (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) as string[];
}

function hasDigit(w: string): boolean {
  return /\d/.test(w);
}

function tokensFor(tag: string, text: string): string[] {
  const ws = words(text);
  let toks: string[];
  switch (tag) {
    case 'NAME':
      toks = ws.filter((w) => w.length >= 3 && !STOP.has(w));
      break;
    case 'SECRET':
    case 'CRYPTO':
      toks = ws.filter((w) => w.length >= 8);
      break;
    case 'NET':
      toks = /^\d+(?:\.\d+){3}$/.test(text) ? [text.toLowerCase()] : ws.filter((w) => w.length >= 8 && !GENERIC.has(w));
      break;
    case 'ADDR':
      toks = ws.filter((w) => !GENERIC.has(w) && ((hasDigit(w) && w.length >= 3) || (!hasDigit(w) && w.length >= 5)));
      break;
    default:
      toks = ws.filter((w) => !GENERIC.has(w) && !STOP.has(w) && ((hasDigit(w) && w.length >= 3) || (!hasDigit(w) && w.length >= 5)));
  }
  if (!toks.length) toks = [text.toLowerCase()];
  return [...new Set(toks)];
}

export function parseDoc(name: string, raw: string): Doc {
  let text = '';
  const items: Item[] = [];
  let last = 0;
  for (const m of raw.matchAll(/\[\[(.+?)\]\]|\{\{(.+?)\}\}/gs)) {
    text += raw.slice(last, m.index);
    last = m.index! + m[0].length;
    if (m[2] !== undefined) {
      items.push({ kind: 'keep', doc: name, text: m[2] });
      text += m[2];
      continue;
    }
    const [body, tag = 'OTHER', explicit] = m[1].split('|');
    text += body;
    const item: MustItem = { kind: 'must', doc: name, text: body, tag, tokens: [] };
    if (tag === 'SPOKEN') {
      const ws = words(body);
      item.windows = [...new Set([ws.slice(0, 3).join(' '), ws.slice(-3).join(' ')])];
    } else if (tag === 'SPACED') {
      const d = body.replace(/\D/g, '');
      item.windows = [...new Set([d.slice(0, 4), d.slice(-4)])];
    } else item.tokens = explicit ? explicit.split(',').map((x) => x.trim().toLowerCase()) : tokensFor(tag, body);
    items.push(item);
  }
  text += raw.slice(last);
  return { name, text, items };
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** 1 when the item is fully gone from the output, 0 when it is all still there. */
export function scoreMust(item: MustItem, output: string): number {
  if (item.windows) {
    const spoken = item.tag === 'SPOKEN';
    const hay = spoken ? words(output).join(' ') : output.replace(/[^A-Za-z0-9]/g, '');
    const gone = item.windows.filter((w) => !hay.includes(spoken ? w : w.replace(/\D/g, '')));
    return gone.length / item.windows.length;
  }
  const have = new Set(words(output));
  const lowered = output.toLowerCase();
  const gone = item.tokens.filter((t) => (/^[\p{L}\p{N}]+$/u.test(t) ? !have.has(t) : !lowered.includes(t)));
  return gone.length / item.tokens.length;
}

/** True when the text that must stay readable is still there after masking. */
export function keepSurvives(item: KeepItem, output: string): boolean {
  return squash(output).includes(squash(item.text));
}

export interface DocResult {
  doc: string;
  masked: string;
  restoreExact: boolean;
  restoreLoose: boolean;
  scores: { item: MustItem; score: number }[];
  keeps: { item: KeepItem; ok: boolean }[];
}

export interface Summary {
  must: number;
  full: number;
  partial: number;
  missed: number;
  recall: number;
  keep: number;
  falseMasks: number;
  docs: number;
  roundTripExact: number;
  roundTripLoose: number;
  byTag: Record<string, { n: number; full: number; avg: number }>;
}

export function summarize(results: DocResult[]): Summary {
  const byTag: Summary['byTag'] = {};
  let must = 0;
  let full = 0;
  let partial = 0;
  let sum = 0;
  let keep = 0;
  let falseMasks = 0;
  for (const r of results) {
    for (const { item, score } of r.scores) {
      must++;
      sum += score;
      const t = (byTag[item.tag] ??= { n: 0, full: 0, avg: 0 });
      t.n++;
      t.avg += score;
      if (score >= 0.999) {
        full++;
        t.full++;
      } else if (score > 0) partial++;
    }
    for (const k of r.keeps) {
      keep++;
      if (!k.ok) falseMasks++;
    }
  }
  for (const t of Object.values(byTag)) t.avg = t.n ? t.avg / t.n : 1;
  return {
    must,
    full,
    partial,
    missed: must - full - partial,
    recall: must ? sum / must : 1,
    keep,
    falseMasks,
    docs: results.length,
    roundTripExact: results.filter((r) => r.restoreExact).length,
    roundTripLoose: results.filter((r) => r.restoreLoose).length,
    byTag,
  };
}
