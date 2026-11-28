import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { NameModel, type Analysis } from '../src/model/index.js';

export const MODEL_PATH = 'models/name-model/name-model.cwnm';

/** Loads the name model with an on disk cache of per token results, so reruns of the benchmark skip inference. */
export function loadBenchModel(): { model: NameModel; save: () => void } {
  const bytes = new Uint8Array(readFileSync(MODEL_PATH));
  const key = createHash("sha256").update(bytes).update("window254-overlap48-v2-blank-initials").digest('hex').slice(0, 16);
  const file = `bench/out/model-cache-${key}.json`;
  const cache = new Map<string, Analysis>();
  const model = new NameModel(bytes, { cache, cacheSize: 1_000_000 });
  if (existsSync(file)) {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { l: number[]; p: number[]; n: number[] }>;
    for (const [text, v] of Object.entries(raw)) {
      cache.set(text, { enc: model.tokenize(text), label: Uint8Array.from(v.l), prob: Float32Array.from(v.p), pName: Float32Array.from(v.n) });
    }
  }
  const before = cache.size;
  const save = () => {
    if (cache.size === before && existsSync(file)) return;
    mkdirSync('bench/out', { recursive: true });
    const raw: Record<string, { l: number[]; p: number[]; n: number[] }> = {};
    const r = (x: number) => Math.round(x * 10000) / 10000;
    for (const [text, a] of cache) raw[text] = { l: Array.from(a.label), p: Array.from(a.prob, r), n: Array.from(a.pName, r) };
    writeFileSync(file, JSON.stringify(raw));
  };
  return { model, save };
}
