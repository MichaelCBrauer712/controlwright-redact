import { WordPiece } from './wordpiece.js';

/**
 * Pure TypeScript inference for the name model: a 4 layer BERT style encoder (hidden 256, 8 heads) that shares one
 * layer's weights across all four layers, plus a token classification head. No WebAssembly, no network, no workers,
 * so the page keeps its strict content security policy.
 */

interface Header {
  format: string;
  version: number;
  source: { package: string; license: string; onnxSha256: string; vocabSha256: string };
  arch: { layers: number; hidden: number; heads: number; headSize: number; ffn: number; maxPositions: number; eps: number; vocab: number };
  labels: string[];
  vocab: { off: number; len: number; count: number };
  tensors: Record<string, any>;
}

export interface NameEngineInfo {
  license: string;
  source: string;
  labels: string[];
  maxPositions: number;
  vocabSize: number;
}

interface Linear {
  n: number;
  k: number;
  /** Row major [n][k], already multiplied by the block scales. */
  w: Float32Array;
}

function erf(x: number): number {
  // Abramowitz and Stegun 7.1.26, max error 1.5e-7.
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

export class NameEngine {
  readonly header: Header;
  readonly wp: WordPiece;
  readonly labels: string[];
  private readonly buf: ArrayBuffer;
  private readonly t: Record<string, any>;
  private readonly lin: Record<string, Linear> = {};
  private readonly f32: Record<string, Float32Array> = {};
  private readonly word: { q: Uint8Array; s: Float32Array; cols: number };
  private readonly tokType: Float32Array;
  private readonly pos: Float32Array;
  private readonly posRows: number;

  constructor(bytes: Uint8Array) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const dv = new DataView(copy.buffer);
    const magic = String.fromCharCode(copy[0], copy[1], copy[2], copy[3]);
    if (magic !== 'CWNM') throw new Error('Not a name model file.');
    const version = dv.getUint32(4, true);
    if (version !== 1) throw new Error(`Unsupported name model version ${version}.`);
    const hlen = dv.getUint32(8, true);
    this.header = JSON.parse(new TextDecoder().decode(copy.subarray(12, 12 + hlen))) as Header;
    const base = 12 + hlen;
    // Copy the data section so typed array offsets are 4 byte aligned relative to a fresh buffer.
    this.buf = copy.buffer.slice(base) as ArrayBuffer;
    this.t = this.header.tensors;
    this.labels = this.header.labels;
    const vocabBytes = new Uint8Array(this.buf, this.header.vocab.off, this.header.vocab.len);
    this.wp = new WordPiece(new TextDecoder().decode(vocabBytes).split('\n'));

    for (const [name, d] of Object.entries(this.t)) {
      if (d.kind === 'q4') this.lin[name] = this.unpackQ4(d);
      else if (d.kind === 'f32') this.f32[name] = new Float32Array(this.buf, d.off, d.shape.reduce((a: number, b: number) => a * b, 1));
    }
    const w = this.t.word;
    this.word = { q: new Uint8Array(this.buf, w.qOff, (w.rows * w.cols) / 2), s: new Float32Array(this.buf, w.sOff, w.rows), cols: w.cols };
    this.tokType = this.dequantU8(this.t.tokType);
    this.pos = this.dequantU8(this.t.pos);
    this.posRows = this.t.pos.shape[0];
  }

  get info(): NameEngineInfo {
    return {
      license: this.header.source.license,
      source: this.header.source.package,
      labels: this.labels,
      maxPositions: this.header.arch.maxPositions,
      vocabSize: this.header.arch.vocab,
    };
  }

  private unpackQ4(d: { n: number; k: number; qOff: number; sOff: number }): Linear {
    const kb = Math.ceil(d.k / 32);
    const q = new Uint8Array(this.buf, d.qOff, d.n * kb * 16);
    const s = new Float32Array(this.buf, d.sOff, d.n * kb);
    const w = new Float32Array(d.n * d.k);
    for (let n = 0; n < d.n; n++) {
      for (let k = 0; k < d.k; k++) {
        const b = k >> 5;
        const j = k & 31;
        const byte = q[(n * kb + b) * 16 + (j >> 1)];
        const nib = j & 1 ? byte >> 4 : byte & 15;
        w[n * d.k + k] = (nib - 8) * s[n * kb + b];
      }
    }
    return { n: d.n, k: d.k, w };
  }

  private dequantU8(d: { shape: number[]; off: number; scale: number; zp: number }): Float32Array {
    const size = d.shape.reduce((a, b) => a * b, 1);
    const q = new Uint8Array(this.buf, d.off, size);
    const out = new Float32Array(size);
    for (let i = 0; i < size; i++) out[i] = (q[i] - d.zp) * d.scale;
    return out;
  }

  /** out[r][n] = bias[n] + sum_k x[r][k] * w[n][k]. Blocked 4 rows by 2 outputs so each loaded weight serves four tokens. */
  private static linear(x: Float32Array, rows: number, m: Linear, bias: Float32Array | null, out: Float32Array): void {
    const { n, k, w } = m;
    let r = 0;
    for (; r + 3 < rows; r += 4) {
      const x0 = r * k;
      const x1 = x0 + k;
      const x2 = x1 + k;
      const x3 = x2 + k;
      const o0 = r * n;
      const o1 = o0 + n;
      const o2 = o1 + n;
      const o3 = o2 + n;
      let nn = 0;
      for (; nn + 1 < n; nn += 2) {
        const w0 = nn * k;
        const w1 = w0 + k;
        let a00 = 0, a01 = 0, a10 = 0, a11 = 0, a20 = 0, a21 = 0, a30 = 0, a31 = 0;
        for (let i = 0; i < k; i++) {
          const u = w[w0 + i];
          const v = w[w1 + i];
          const p0 = x[x0 + i];
          const p1 = x[x1 + i];
          const p2 = x[x2 + i];
          const p3 = x[x3 + i];
          a00 += p0 * u; a01 += p0 * v;
          a10 += p1 * u; a11 += p1 * v;
          a20 += p2 * u; a21 += p2 * v;
          a30 += p3 * u; a31 += p3 * v;
        }
        const b0 = bias ? bias[nn] : 0;
        const b1 = bias ? bias[nn + 1] : 0;
        out[o0 + nn] = a00 + b0; out[o0 + nn + 1] = a01 + b1;
        out[o1 + nn] = a10 + b0; out[o1 + nn + 1] = a11 + b1;
        out[o2 + nn] = a20 + b0; out[o2 + nn + 1] = a21 + b1;
        out[o3 + nn] = a30 + b0; out[o3 + nn + 1] = a31 + b1;
      }
      for (; nn < n; nn++) {
        const w0 = nn * k;
        let a0 = 0, a1 = 0, a2 = 0, a3 = 0;
        for (let i = 0; i < k; i++) {
          const u = w[w0 + i];
          a0 += x[x0 + i] * u; a1 += x[x1 + i] * u; a2 += x[x2 + i] * u; a3 += x[x3 + i] * u;
        }
        const b = bias ? bias[nn] : 0;
        out[o0 + nn] = a0 + b; out[o1 + nn] = a1 + b; out[o2 + nn] = a2 + b; out[o3 + nn] = a3 + b;
      }
    }
    for (; r < rows; r++) {
      const xo = r * k;
      for (let nn = 0; nn < n; nn++) {
        const wo = nn * k;
        let s = 0;
        for (let i = 0; i < k; i++) s += x[xo + i] * w[wo + i];
        out[r * n + nn] = s + (bias ? bias[nn] : 0);
      }
    }
  }

  private layerNorm(x: Float32Array, rows: number, gamma: Float32Array, beta: Float32Array): void {
    const h = this.header.arch.hidden;
    const eps = this.header.arch.eps;
    for (let r = 0; r < rows; r++) {
      const o = r * h;
      let mean = 0;
      for (let i = 0; i < h; i++) mean += x[o + i];
      mean /= h;
      let v = 0;
      for (let i = 0; i < h; i++) {
        const d = x[o + i] - mean;
        v += d * d;
      }
      const inv = 1 / Math.sqrt(v / h + eps);
      for (let i = 0; i < h; i++) x[o + i] = (x[o + i] - mean) * inv * gamma[i] + beta[i];
    }
  }

  /** Runs the encoder on one sequence (special tokens included) and returns the label logits, [length][labels]. */
  run(ids: ArrayLike<number>): Float32Array {
    const g = this.steps(ids);
    let r = g.next();
    while (!r.done) r = g.next();
    return r.value;
  }

  /** Same as run, but gives the event loop a turn after the embeddings and after each layer so a page stays responsive. */
  async runAsync(ids: ArrayLike<number>, pause: () => Promise<void>): Promise<Float32Array> {
    const g = this.steps(ids);
    let r = g.next();
    while (!r.done) {
      await pause();
      r = g.next();
    }
    return r.value;
  }

  private *steps(ids: ArrayLike<number>): Generator<void, Float32Array, void> {
    const L = ids.length;
    const a = this.header.arch;
    const H = a.hidden;
    if (L > a.maxPositions) throw new Error(`Sequence of ${L} tokens is longer than the model limit of ${a.maxPositions}.`);
    const nl = this.labels.length;

    // Embeddings: low rank word vectors projected up, plus token type 0 and position, then layer norm.
    const x = new Float32Array(L * H);
    const small = new Float32Array(L * this.word.cols);
    for (let l = 0; l < L; l++) {
      const row = ids[l];
      const sc = this.word.s[row];
      const base = row * (this.word.cols / 2);
      for (let c = 0; c < this.word.cols; c += 2) {
        const byte = this.word.q[base + (c >> 1)];
        const lo = byte & 15;
        const hi = byte >> 4;
        small[l * this.word.cols + c] = (lo >= 8 ? lo - 16 : lo) * sc;
        small[l * this.word.cols + c + 1] = (hi >= 8 ? hi - 16 : hi) * sc;
      }
    }
    NameEngine.linear(small, L, this.lin.wordProj, null, x);
    for (let l = 0; l < L; l++) {
      if (l >= this.posRows) break;
      for (let i = 0; i < H; i++) x[l * H + i] += this.tokType[i] + this.pos[l * H + i];
    }
    this.layerNorm(x, L, this.f32.embLnW, this.f32.embLnB);
    yield;

    const q = new Float32Array(L * H);
    const k = new Float32Array(L * H);
    const v = new Float32Array(L * H);
    const ctx = new Float32Array(L * H);
    const tmp = new Float32Array(L * H);
    const ff = new Float32Array(L * a.ffn);
    const scores = new Float32Array(L);
    const heads = a.heads;
    const hs = a.headSize;
    const scale = 1 / Math.sqrt(hs);

    for (let layer = 0; layer < a.layers; layer++) {
      NameEngine.linear(x, L, this.lin.q, this.f32.qB, q);
      NameEngine.linear(x, L, this.lin.k, this.f32.kB, k);
      NameEngine.linear(x, L, this.lin.v, this.f32.vB, v);
      for (let h = 0; h < heads; h++) {
        const ho = h * hs;
        for (let i = 0; i < L; i++) {
          let max = -Infinity;
          const qo = i * H + ho;
          for (let j = 0; j < L; j++) {
            const ko = j * H + ho;
            let s = 0;
            for (let d = 0; d < hs; d++) s += q[qo + d] * k[ko + d];
            s *= scale;
            scores[j] = s;
            if (s > max) max = s;
          }
          let sum = 0;
          for (let j = 0; j < L; j++) {
            const e = Math.exp(scores[j] - max);
            scores[j] = e;
            sum += e;
          }
          const inv = 1 / sum;
          const co = i * H + ho;
          for (let d = 0; d < hs; d++) ctx[co + d] = 0;
          for (let j = 0; j < L; j++) {
            const p = scores[j] * inv;
            const vo = j * H + ho;
            for (let d = 0; d < hs; d++) ctx[co + d] += p * v[vo + d];
          }
        }
      }
      NameEngine.linear(ctx, L, this.lin.ao, this.f32.aoB, tmp);
      for (let i = 0; i < L * H; i++) tmp[i] += x[i];
      this.layerNorm(tmp, L, this.f32.aoLnW, this.f32.aoLnB);
      x.set(tmp);

      NameEngine.linear(x, L, this.lin.ff1, this.f32.ff1B, ff);
      for (let i = 0; i < ff.length; i++) {
        const t = ff[i];
        ff[i] = 0.5 * t * (1 + erf(t * Math.SQRT1_2));
      }
      NameEngine.linear(ff, L, this.lin.ff2, this.f32.ff2B, tmp);
      for (let i = 0; i < L * H; i++) tmp[i] += x[i];
      this.layerNorm(tmp, L, this.f32.outLnW, this.f32.outLnB);
      x.set(tmp);
      yield;
    }

    const out = new Float32Array(L * nl);
    NameEngine.linear(x, L, this.lin.span, this.f32.spanB, out);
    return out;
  }
}
