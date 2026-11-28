/**
 * BERT WordPiece tokenizer with character offsets, matching the Hugging Face BertNormalizer and BertPreTokenizer
 * that the name model was trained with: clean text, pad CJK, lowercase, strip accents, split on punctuation.
 * Offsets are UTF-16 indices into the original text.
 */

export interface Encoded {
  ids: Int32Array;
  starts: Int32Array;
  ends: Int32Array;
  /** True when the piece continues the previous piece of the same word (a "##" piece). */
  cont: Uint8Array;
}

interface NChar {
  ch: string;
  start: number;
  end: number;
}

const CJK = (cp: number): boolean =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2b73f) ||
  (cp >= 0x2b740 && cp <= 0x2b81f) ||
  (cp >= 0x2b820 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f800 && cp <= 0x2fa1f);

const IS_OTHER = /^\p{C}$/u;
const IS_WS = /^\s$/u;
const IS_MARK = /^\p{Mn}$/u;
const IS_PUNCT = /^\p{P}$/u;

function isBertPunct(ch: string): boolean {
  const cp = ch.codePointAt(0)!;
  if ((cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126)) return true;
  return IS_PUNCT.test(ch);
}

export class WordPiece {
  private readonly map = new Map<string, number>();
  readonly unk: number;
  readonly cls: number;
  readonly sep: number;
  readonly pad: number;

  constructor(vocab: string[]) {
    vocab.forEach((t, i) => this.map.set(t, i));
    this.unk = this.map.get('[UNK]') ?? 1;
    this.cls = this.map.get('[CLS]') ?? 2;
    this.sep = this.map.get('[SEP]') ?? 3;
    this.pad = this.map.get('[PAD]') ?? 0;
  }

  private normalize(text: string): NChar[] {
    const out: NChar[] = [];
    let i = 0;
    while (i < text.length) {
      const cp = text.codePointAt(i)!;
      const raw = String.fromCodePoint(cp);
      const start = i;
      i += raw.length;
      const isWs = raw === '\t' || raw === '\n' || raw === '\r' || IS_WS.test(raw);
      if (cp === 0 || cp === 0xfffd) continue;
      if (!isWs && IS_OTHER.test(raw)) continue;
      if (isWs) {
        out.push({ ch: ' ', start, end: i });
        continue;
      }
      if (CJK(cp)) {
        out.push({ ch: ' ', start, end: start });
        out.push({ ch: raw, start, end: i });
        out.push({ ch: ' ', start: i, end: i });
        continue;
      }
      const folded = raw.toLowerCase().normalize('NFD');
      for (const c of folded) {
        if (IS_MARK.test(c)) continue;
        out.push({ ch: c, start, end: i });
      }
    }
    return out;
  }

  encode(text: string): Encoded {
    const chars = this.normalize(text);
    const ids: number[] = [];
    const starts: number[] = [];
    const ends: number[] = [];
    const cont: number[] = [];
    const flush = (word: NChar[]) => {
      if (!word.length) return;
      const wordStart = word[0].start;
      const wordEnd = word[word.length - 1].end;
      if (word.length > 100) {
        ids.push(this.unk);
        starts.push(wordStart);
        ends.push(wordEnd);
        cont.push(0);
        return;
      }
      const pieces: Array<{ id: number; a: number; b: number }> = [];
      let s = 0;
      let bad = false;
      while (s < word.length) {
        let e = word.length;
        let found = -1;
        while (e > s) {
          let sub = '';
          for (let k = s; k < e; k++) sub += word[k].ch;
          const id = this.map.get(s > 0 ? '##' + sub : sub);
          if (id !== undefined) {
            found = id;
            break;
          }
          e--;
        }
        if (found < 0) {
          bad = true;
          break;
        }
        pieces.push({ id: found, a: s, b: e - 1 });
        s = e;
      }
      if (bad) {
        ids.push(this.unk);
        starts.push(wordStart);
        ends.push(wordEnd);
        cont.push(0);
        return;
      }
      pieces.forEach((p, idx) => {
        ids.push(p.id);
        starts.push(word[p.a].start);
        ends.push(word[p.b].end);
        cont.push(idx === 0 ? 0 : 1);
      });
    };
    let cur: NChar[] = [];
    for (const c of chars) {
      if (c.ch === ' ') {
        flush(cur);
        cur = [];
      } else if (isBertPunct(c.ch)) {
        flush(cur);
        cur = [];
        flush([c]);
      } else cur.push(c);
    }
    flush(cur);
    return { ids: Int32Array.from(ids), starts: Int32Array.from(starts), ends: Int32Array.from(ends), cont: Uint8Array.from(cont) };
  }
}
