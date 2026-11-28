import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { PROFILE_IDS, Session } from '../src/core/index.js';
import type { NameModel } from '../src/model/index.js';
import { loadBenchModel } from './modelCache.js';

/**
 * Scores the industry sample documents in bench/profiles/<profile>/ with and without that profile switched on.
 * [[text]] must be masked, {{text}} must stay readable, anything else the tool masks is a stray to judge by eye.
 * The documents are hand written with invented people. They are a sanity check, not a measure of real world accuracy.
 */

interface Gold {
  start: number;
  end: number;
  keep: boolean;
}
interface Doc {
  name: string;
  text: string;
  gold: Gold[];
}

function parse(name: string, raw: string): Doc {
  let text = '';
  const gold: Gold[] = [];
  let last = 0;
  for (const m of raw.matchAll(/\[\[(.+?)\]\]|\{\{(.+?)\}\}/gs)) {
    text += raw.slice(last, m.index);
    const keep = m[2] !== undefined;
    const body = keep ? m[2] : m[1];
    gold.push({ start: text.length, end: text.length + body.length, keep });
    text += body;
    last = m.index + m[0].length;
  }
  text += raw.slice(last);
  return { name, text, gold };
}

function coverage(g: { start: number; end: number }, spans: { start: number; end: number }[]): number {
  let covered = 0;
  for (let i = g.start; i < g.end; i++) if (spans.some((s) => s.start <= i && i < s.end)) covered++;
  return g.end > g.start ? covered / (g.end - g.start) : 1;
}

const ctx = (text: string, a: number, b: number) => text.slice(Math.max(0, a - 30), a).replace(/\n/g, ' ') + '«' + text.slice(a, b).replace(/\n/g, ' ') + '»' + text.slice(b, b + 30).replace(/\n/g, ' ');

async function run(profile: string | null, docs: Doc[], model: NameModel | null, verbose: boolean) {
  let must = 0;
  let full = 0;
  let decoys = 0;
  let decoyHits = 0;
  let strays = 0;
  const lines: string[] = [];
  for (const doc of docs) {
    const s = new Session();
    if (profile) s.settings.profiles = [profile];
    if (model) s.detectors = [model];
    const out = await s.scrubText(doc.text);
    const spans = out.spans.map((x) => ({ start: x.start, end: x.end }));
    for (const g of doc.gold) {
      const cov = coverage(g, spans);
      if (g.keep) {
        decoys++;
        if (cov > 0) {
          decoyHits++;
          lines.push(`  FALSE MASK  ${doc.name}: ${ctx(doc.text, g.start, g.end)}`);
        }
      } else {
        must++;
        if (cov >= 0.95) full++;
        else lines.push(`  ${cov >= 0.3 ? 'PARTIAL' : 'MISSED '}     ${doc.name}: ${ctx(doc.text, g.start, g.end)}`);
      }
    }
    for (const sp of out.spans) {
      if (doc.gold.some((g) => sp.start < g.end && g.start < sp.end)) continue;
      strays++;
      lines.push(`  STRAY       ${doc.name}: ${ctx(doc.text, sp.start, sp.end)}  (${sp.reason ?? sp.source})`);
    }
  }
  if (verbose) for (const l of lines) console.log(l);
  return { must, full, decoys, decoyHits, strays };
}

const only = process.argv[2];
const { model, save } = loadBenchModel();
let totals = { must: 0, fullOff: 0, fullOn: 0, decoys: 0, hitsOff: 0, hitsOn: 0 };
for (const id of PROFILE_IDS) {
  if (only && id !== only) continue;
  const dir = `bench/profiles/${id}`;
  const docs = readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().map((f) => parse(f, readFileSync(`${dir}/${f}`, 'utf8')));
  const off = await run(null, docs, model, false);
  console.log(`\n== ${id}: ${docs.length} documents, ${off.must} must mask, ${off.decoys} must keep`);
  const on = await run(id, docs, model, true);
  console.log(`   general rules only : ${off.full}/${off.must} fully masked (${((100 * off.full) / off.must).toFixed(1)}%), ${off.decoyHits} wrongly masked, ${off.strays} strays`);
  console.log(`   with the profile   : ${on.full}/${on.must} fully masked (${((100 * on.full) / on.must).toFixed(1)}%), ${on.decoyHits} wrongly masked, ${on.strays} strays`);
  totals = { must: totals.must + on.must, fullOff: totals.fullOff + off.full, fullOn: totals.fullOn + on.full, decoys: totals.decoys + on.decoys, hitsOff: totals.hitsOff + off.decoyHits, hitsOn: totals.hitsOn + on.decoyHits };
}
console.log(`\nAll profiles: general rules ${totals.fullOff}/${totals.must} (${((100 * totals.fullOff) / totals.must).toFixed(1)}%), with profiles ${totals.fullOn}/${totals.must} (${((100 * totals.fullOn) / totals.must).toFixed(1)}%). Wrongly masked of ${totals.decoys} must keep: ${totals.hitsOff} without, ${totals.hitsOn} with.`);
save();
