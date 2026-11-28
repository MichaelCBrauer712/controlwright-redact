import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { NameModel } from '../src/model/index.js';
import { InferencePool } from '../src/server/pool.js';

const bytes = new Uint8Array(readFileSync('models/name-model/name-model.cwnm'));
const pool = new InferencePool(bytes, new URL('../src/server/worker.ts', import.meta.url), 2);
afterAll(() => pool.close());

describe('inference pool', () => {
  it('gives the same names as the built in engine, including across windows', async () => {
    const para = 'Spoke with Marcus Delgado about the rollover. Priya Ramanathan will email her CPA, Tom Nguyen, before Friday. ';
    const text = para.repeat(14);
    const plain = new NameModel(bytes);
    const pooled = new NameModel(bytes, { runner: pool.run });
    const a = await plain.predict(text);
    const b = await pooled.predict(text);
    expect(b.map((m) => [m.start, m.end])).toEqual(a.map((m) => [m.start, m.end]));
    expect(a.length).toBeGreaterThan(30);
  }, 240000);
});
