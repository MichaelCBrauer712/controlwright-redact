import { COMMON_WORDS, DEFAULT_ALLOWLIST, FIRST_NAMES } from './lexicon.js';
import { fold, tokenize } from './normalize.js';
import { TOKEN_PATTERN } from './vault.js';

export interface Leftover {
  start: number;
  end: number;
  text: string;
  reason: string;
  severity: 'high' | 'low';
}

const TOKEN_RE = new RegExp(TOKEN_PATTERN, 'g');

/**
 * A second look at the scrubbed text for things the detectors may have missed.
 * It is deliberately noisy: it flags words for a human to check, it never changes the text.
 */
export function residualCheck(scrubbed: string, extraAllow: string[] = []): Leftover[] {
  const blank = scrubbed.replace(TOKEN_RE, (m) => ' '.repeat(m.length));
  const out: Leftover[] = [];
  const allow = new Set([...DEFAULT_ALLOWLIST, ...extraAllow].map((a) => fold(a)));
  const allowWords = new Set<string>();
  for (const a of allow) for (const w of a.split(/\s+/)) allowWords.add(w);

  for (const m of blank.matchAll(/(?<![\w.-])\d{6,}(?![\w-])/g)) {
    out.push({ start: m.index!, end: m.index! + m[0].length, text: m[0], reason: 'Long run of digits left in the text', severity: 'high' });
  }
  for (const m of blank.matchAll(/(?<![\w.-])\d{3}-\d{2}-\d{4}(?![\w-])/g)) {
    out.push({ start: m.index!, end: m.index! + m[0].length, text: m[0], reason: 'Looks like a Social Security number', severity: 'high' });
  }
  for (const m of blank.matchAll(/[\w.+-]+@[\w-]+\.[\w.-]+/g)) {
    out.push({ start: m.index!, end: m.index! + m[0].length, text: m[0], reason: 'Email address', severity: 'high' });
  }

  const tokens = tokenize(blank);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.initial || t.shape === 'lower' || t.shape === 'mixed') continue;
    if (COMMON_WORDS.has(t.fold) || allowWords.has(t.fold)) continue;
    if (t.shape === 'upper') {
      // Tickers and acronyms are noise; two upper case words in a row may be a name.
      const next = tokens[i + 1];
      const adjacent = next && /^[ \t]+$/.test(blank.slice(t.end, next.start)) && next.shape === 'upper' && !COMMON_WORDS.has(next.fold);
      if (adjacent && t.text.length > 2 && next.text.length > 2) {
        out.push({ start: t.start, end: next.end, text: blank.slice(t.start, next.end), reason: 'Two upper case words in a row', severity: 'low' });
        i++;
      }
      continue;
    }
    const prevNonSpace = blank.slice(0, t.start).trimEnd().slice(-1);
    const sentenceStart = prevNonSpace === '' || /[.!?:\n]/.test(prevNonSpace) || /\n\s*$/.test(blank.slice(0, t.start));
    const first = FIRST_NAMES.has(t.fold);
    if (sentenceStart && !first) continue;
    out.push({
      start: t.start,
      end: t.end,
      text: t.text,
      reason: first ? 'A common first name is still visible' : 'Capitalised word that may be a name or an organisation',
      severity: first ? 'high' : 'low',
    });
  }
  return out.sort((a, b) => a.start - b.start);
}
