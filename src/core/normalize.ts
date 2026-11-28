export type Shape = 'title' | 'upper' | 'lower' | 'mixed';

export interface Token {
  text: string;
  start: number;
  end: number;
  fold: string;
  shape: Shape;
  /** Single letter such as the J in Robert J. Smith. */
  initial: boolean;
  /** Token was followed by 's and the possessive was trimmed off. */
  possessive: boolean;
}

/** Lowercase, strip accents, straighten quotes. Used for every comparison. */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’ʼ]/g, "'")
    .toLowerCase();
}

export function shapeOf(s: string): Shape {
  const letters = s.replace(/[^\p{L}]/gu, '');
  if (!letters) return 'mixed';
  if (letters === letters.toLowerCase()) return 'lower';
  if (letters === letters.toUpperCase()) return letters.length > 1 ? 'upper' : 'title';
  if (/^\p{Lu}/u.test(letters)) return 'title';
  return 'mixed';
}

const WORD = /\p{L}[\p{L}\p{M}]*(?:['’\-]\p{L}[\p{L}\p{M}]*)*/gu;

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(WORD)) {
    let raw = m[0];
    let start = m.index!;
    let end = start + raw.length;
    let possessive = false;
    const p = /['’]s$/i.exec(raw);
    if (p && raw.length > 3) {
      raw = raw.slice(0, -2);
      end -= 2;
      possessive = true;
    }
    const letterCount = raw.replace(/[^\p{L}]/gu, '').length;
    let initial = false;
    if (letterCount === 1 && raw.length === 1 && /\p{Lu}/u.test(raw)) {
      initial = true;
      if (text[end] === '.') end += 1;
    }
    out.push({ text: text.slice(start, end), start, end, fold: fold(raw), shape: shapeOf(raw), initial, possessive });
  }
  return out;
}

/** Optimal string alignment distance, bounded. Returns max + 1 when the distance exceeds max. */
export function editDistanceLE(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const al = a.length;
  const bl = b.length;
  let prev2: number[] = new Array(bl + 1).fill(0);
  let prev: number[] = Array.from({ length: bl + 1 }, (_, j) => j);
  let cur: number[] = new Array(bl + 1).fill(0);
  for (let i = 1; i <= al; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= bl; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  return prev[bl];
}

export function digitsOnly(s: string): string {
  return s.replace(/\D/g, '');
}

export function isWordChar(ch: string | undefined): boolean {
  return !!ch && /[\p{L}\p{N}_]/u.test(ch);
}
