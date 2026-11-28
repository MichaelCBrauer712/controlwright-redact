import { COMMON_WORDS, FIRST_NAMES, isFirmWord } from '../core/lexicon.js';
import type { DetectContext, Detector, Span } from '../core/types.js';
import { NameEngine, type NameEngineInfo } from './engine.js';
import type { Encoded } from './wordpiece.js';

/** Per token result of running the model over a text. Kept separate from span decoding so thresholds can be tuned cheaply. */
export interface Analysis {
  enc: Encoded;
  /** Index of the most likely label for each token. */
  label: Uint8Array;
  /** Probability of that label. */
  prob: Float32Array;
  /** Probability that the token belongs to a name (B-NAME plus I-NAME). */
  pName: Float32Array;
}

export interface NameModelOptions {
  /** Content tokens per window, special tokens not counted. Default 254. */
  window?: number;
  /** Tokens shared by neighbouring windows. Default 48. */
  overlap?: number;
  /** Called after each window with the tokens done so far and the total. */
  onProgress?: (done: number, total: number) => void;
  /** Remembers analyses by text, so the same cell or paragraph is never run twice. */
  cache?: Map<string, Analysis>;
  /** Largest number of texts kept in the cache. Default 400. */
  cacheSize?: number;
  /**
   * Runs one window through the network somewhere else, such as a pool of worker threads. When set, all windows of a
   * text are submitted at once and the pool decides how many run in parallel. Results are identical to the built in engine.
   */
  runner?: (ids: Int32Array) => Promise<Float32Array>;
}

const HONORIFICS = new Set('cco cfo ceo coo cio cto cmo vp svp evp avp mr mrs ms mx dr esq cpa cfp cfa chfc'.split(' '));

/** Job titles that can follow a signature and look like a name to the model. */
const ROLE_WORDS = new Set(
  'senior junior associate assistant executive managing vice president director manager advisor adviser planner analyst partner principal officer consultant specialist coordinator representative administrator supervisor chief founder owner chairman chair secretary treasurer controller counsel attorney paralegal accountant agent broker banker trader strategist wealth financial investment portfolio relationship client service services operations compliance'.split(' '),
);

/**
 * The model was not trained on middle initials, and "Takeshi V. Dubois" comes back as no name at all. Replacing the
 * initial with spaces of the same length lets it see "Takeshi Dubois" while every offset stays valid for the original text.
 */
export function blankInitials(text: string): string {
  return text.replace(/(?<=\p{L}{2,}[ \t]+)\p{Lu}\.(?=[ \t]+\p{Lu}\p{Ll})/gu, (m) => ' '.repeat(m.length));
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

function softmaxAt(logits: Float32Array, base: number, nl: number, nameIdx: number[]): { arg: number; pArg: number; pName: number } {
  let max = -Infinity;
  for (let j = 0; j < nl; j++) if (logits[base + j] > max) max = logits[base + j];
  let sum = 0;
  let best = 0;
  let bestE = -1;
  let nameSum = 0;
  for (let j = 0; j < nl; j++) {
    const e = Math.exp(logits[base + j] - max);
    sum += e;
    if (e > bestE) {
      bestE = e;
      best = j;
    }
  }
  for (const j of nameIdx) nameSum += Math.exp(logits[base + j] - max);
  return { arg: best, pArg: bestE / sum, pName: nameSum / sum };
}

export interface ModelNameSpan {
  start: number;
  end: number;
  /** Mean probability of the name tokens in the span. */
  prob: number;
  tokens: number;
}

/**
 * Detector backed by the compact name model. It finds full person names in any text, including lowercase and
 * unlisted names, and plugs into `detect()` through the Detector interface.
 */
export class NameModel implements Detector {
  readonly name = 'name-model';
  readonly guessesNames = true;
  readonly engine: NameEngine;
  private readonly nameIdx: number[];
  private readonly bIdx: number;
  private readonly iIdx: number;
  private readonly opts: Required<Pick<NameModelOptions, 'window' | 'overlap' | 'cacheSize'>> & NameModelOptions;
  private readonly cache: Map<string, Analysis>;
  onProgress?: (done: number, total: number) => void;
  /** Spans the model must reach this probability to be kept. */
  minProb = 0;

  constructor(bytes: Uint8Array, opts: NameModelOptions = {}) {
    this.engine = new NameEngine(bytes);
    const labels = this.engine.labels;
    this.bIdx = labels.indexOf('B-NAME');
    this.iIdx = labels.indexOf('I-NAME');
    if (this.bIdx < 0 || this.iIdx < 0) throw new Error('The model file has no NAME labels.');
    this.nameIdx = [this.bIdx, this.iIdx];
    this.opts = { window: 254, overlap: 48, cacheSize: 400, ...opts };
    this.cache = opts.cache ?? new Map();
    this.onProgress = opts.onProgress;
  }

  get info(): NameEngineInfo {
    return this.engine.info;
  }

  /** Tokens the model sees for a text. Offsets always refer to the original text. */
  tokenize(text: string): Encoded {
    return this.engine.wp.encode(blankInitials(text));
  }

  async analyze(text: string): Promise<Analysis> {
    const hit = this.cache.get(text);
    if (hit) {
      this.cache.delete(text);
      this.cache.set(text, hit);
      return hit;
    }
    const eng = this.engine;
    const enc = this.tokenize(text);
    const n = enc.ids.length;
    const nl = eng.labels.length;
    const label = new Uint8Array(n);
    const prob = new Float32Array(n);
    const pName = new Float32Array(n);
    const centrality = new Float32Array(n).fill(-1);
    const W = Math.min(this.opts.window, eng.header.arch.maxPositions - 2);
    const step = Math.max(1, W - this.opts.overlap);
    const windows: Array<{ start: number; end: number; ids: Int32Array }> = [];
    for (let start = 0; start < n; start += step) {
      const end = Math.min(start + W, n);
      const ids = new Int32Array(end - start + 2);
      ids[0] = eng.wp.cls;
      ids.set(enc.ids.subarray(start, end), 1);
      ids[ids.length - 1] = eng.wp.sep;
      windows.push({ start, end, ids });
      if (end >= n) break;
    }
    const apply = (w: { start: number; end: number }, logits: Float32Array) => {
      const { start, end } = w;
      for (let i = start; i < end; i++) {
        const c = Math.min(i - start, end - 1 - i);
        // A token takes its answer from the window where it sits furthest from an edge, because it has the most context there.
        const central = start === 0 && i === 0 ? 1e9 : end === n && i === n - 1 ? 1e9 : c;
        if (central <= centrality[i]) continue;
        centrality[i] = central;
        const r = softmaxAt(logits, (i - start + 1) * nl, nl, this.nameIdx);
        label[i] = r.arg;
        prob[i] = r.pArg;
        pName[i] = r.pName;
      }
    };
    const runner = this.opts.runner;
    if (runner) {
      let done = 0;
      const all = await Promise.all(
        windows.map(async (w) => {
          const logits = await runner(w.ids);
          done += w.end - w.start;
          this.onProgress?.(Math.min(done, n), n);
          return logits;
        }),
      );
      windows.forEach((w, k) => apply(w, all[k]));
    } else {
      for (let k = 0; k < windows.length; k++) {
        const w = windows[k];
        apply(w, await eng.runAsync(w.ids, tick));
        this.onProgress?.(w.end, n);
        if (k + 1 < windows.length) await tick();
      }
    }
    const out: Analysis = { enc, label, prob, pName };
    this.cache.set(text, out);
    while (this.cache.size > this.opts.cacheSize) this.cache.delete(this.cache.keys().next().value as string);
    return out;
  }

  /** Turns per token labels into character spans. */
  decode(text: string, a: Analysis): ModelNameSpan[] {
    const { enc, label, pName } = a;
    const n = enc.ids.length;
    const isName = (i: number) => label[i] === this.bIdx || label[i] === this.iIdx;
    const out: ModelNameSpan[] = [];
    let i = 0;
    while (i < n) {
      if (!isName(i)) {
        i++;
        continue;
      }
      let first = i;
      let last = i;
      i++;
      while (i < n && label[i] === this.iIdx) {
        last = i;
        i++;
      }
      // Never cut a word in half: pull in the rest of any word the span touches.
      while (first > 0 && enc.cont[first]) first--;
      while (last + 1 < n && enc.cont[last + 1]) last++;
      let s = enc.starts[first];
      let e = enc.ends[last];
      // Trim punctuation the tokenizer split off, keeping the period of an initial such as "J." and of Jr. or Sr.
      while (e > s && /[,;:'"’)\]]/.test(text[e - 1])) e--;
      if (e > s && text[e - 1] === '.' && !/(?:^|[\s.])(?:[A-Za-z]|jr|sr)\.$/i.test(text.slice(s, e))) e--;
      while (s < e && /[("'’\[]/.test(text[s])) s++;
      if (e <= s) continue;
      let sum = 0;
      for (let k = first; k <= last; k++) sum += pName[k];
      const prob = sum / (last - first + 1);
      if (prob < this.minProb) continue;
      out.push({ start: s, end: e, prob, tokens: last - first + 1 });
    }
    return this.clean(text, this.joinInitials(text, this.refine(text, out)));
  }

  /**
   * Tidies the model's edges: a name never runs across a line break, a job title or honorific in front ("CCO Raymond
   * Tuttle", "Dr. Jane Doe") is not part of the name, and a plain trailing word ("denise okafor now") is dropped.
   */
  private refine(text: string, spans: ModelNameSpan[]): ModelNameSpan[] {
    const out: ModelNameSpan[] = [];
    for (const sp of spans) {
      for (const line of text.slice(sp.start, sp.end).matchAll(/[^\r\n]+/g)) {
        const s = sp.start + line.index!;
        const e = s + line[0].length;
        const ws = [...text.slice(s, e).matchAll(/[\p{L}][\p{L}'\u2019.-]*/gu)].map((m) => ({
          w: m[0].toLowerCase().replace(/[^\p{L}'-]/gu, ''),
          a: s + m.index!,
          b: s + m.index! + m[0].length,
        }));
        if (ws.length === 0) continue;
        let lo = 0;
        let hi = ws.length - 1;
        while (lo < hi && (ROLE_WORDS.has(ws[lo].w) || HONORIFICS.has(ws[lo].w)) && !FIRST_NAMES.has(ws[lo].w)) lo++;
        while (lo < hi && HONORIFICS.has(ws[hi].w)) hi--;
        while (hi - lo >= 2 && COMMON_WORDS.has(ws[hi].w) && !FIRST_NAMES.has(ws[hi].w)) hi--;
        if (lo === hi && (ROLE_WORDS.has(ws[lo].w) || HONORIFICS.has(ws[lo].w)) && !FIRST_NAMES.has(ws[lo].w)) continue;
        const start = lo === 0 ? s : ws[lo].a;
        let end = hi === ws.length - 1 ? e : ws[hi].b;
        if (hi !== ws.length - 1 && text[end - 1] === '.' && !/(?:^|[\s.])(?:[A-Za-z]|jr|sr)\.$/i.test(text.slice(start, end))) end--;
        if (end > start) out.push({ ...sp, start, end });
      }
    }
    return out;
  }

  /** Joins "Takeshi" and "Dubois" into one name when only a middle initial sits between them. */
  private joinInitials(text: string, spans: ModelNameSpan[]): ModelNameSpan[] {
    const out: ModelNameSpan[] = [];
    for (const sp of spans) {
      const prev = out[out.length - 1];
      if (prev && /^[ \t]+[A-Za-z]\.?[ \t]+$/.test(text.slice(prev.end, sp.start))) {
        out[out.length - 1] = { start: prev.start, end: sp.end, prob: (prev.prob * prev.tokens + sp.prob * sp.tokens) / (prev.tokens + sp.tokens), tokens: prev.tokens + sp.tokens };
      } else out.push(sp);
    }
    return out;
  }

  /** Drops spans that cannot be a person: no real word, only common or role words, or a company style ending. */
  private clean(text: string, spans: ModelNameSpan[]): ModelNameSpan[] {
    return spans.filter((sp) => {
      const words = text.slice(sp.start, sp.end).split(/[\s,]+/).map((w) => w.replace(/[^\p{L}'\-]/gu, '').toLowerCase()).filter(Boolean);
      if (!words.some((w) => w.replace(/[^\p{L}]/gu, '').length >= 2)) return false;
      if (isFirmWord(words[words.length - 1])) return false;
      if (words.every((w) => COMMON_WORDS.has(w) || ROLE_WORDS.has(w)) && !words.some((w) => FIRST_NAMES.has(w))) return false;
      return true;
    });
  }

  async predict(text: string): Promise<ModelNameSpan[]> {
    if (!text.trim()) return [];
    return this.decode(text, await this.analyze(text));
  }

  async detect(text: string, _ctx: DetectContext): Promise<Span[]> {
    const found = await this.predict(text);
    const out: Span[] = [];
    const key = (slice: string) => 'text:' + slice.toLowerCase().replace(/\s+/g, ' ').replace(/\./g, '');
    for (const m of found) {
      const slice = text.slice(m.start, m.end);
      out.push({
        start: m.start,
        end: m.end,
        type: 'NAME' as const,
        source: 'model' as const,
        confidence: Math.min(0.95, 0.45 + 0.5 * m.prob),
        entityKey: key(slice),
        form: 'full' as const,
        reason: 'Name model',
      });
      // Couples: "Jim & Carol Hendricks" carries a bare first name the model does not read on its own.
      const firstWord = /^[\p{L}'’-]+/u.exec(slice)?.[0].toLowerCase() ?? '';
      if (!FIRST_NAMES.has(firstWord)) continue;
      const before = text.slice(Math.max(0, m.start - 40), m.start);
      const partner = /([\p{L}][\p{L}'’-]*)[ \t]+(?:&|and|\+)[ \t]+$/u.exec(before);
      if (!partner || !FIRST_NAMES.has(partner[1].toLowerCase())) continue;
      const start = m.start - before.length + partner.index;
      const end = start + partner[1].length;
      if (found.some((o) => o.start < end && o.end > start)) continue;
      out.push({
        start,
        end,
        type: 'NAME' as const,
        source: 'model' as const,
        confidence: Math.min(0.9, 0.45 + 0.5 * m.prob),
        entityKey: key(text.slice(start, end)),
        form: 'full' as const,
        reason: 'First name of a couple before a full name',
      });
    }
    return out;
  }
}
