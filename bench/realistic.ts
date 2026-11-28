import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Session } from '../src/core/index.js';
import type { NameModel } from '../src/model/index.js';
import { loadBenchModel } from './modelCache.js';

/**
 * Scores the hand written realistic pack in bench/realistic.
 * [[text]] must be masked, {{text}} must stay readable, anything else the tool masks is a stray.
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

const DIR = 'bench/realistic';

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

async function run(docs: Doc[], roster: string | null, model: NameModel | null, label: string, verbose: boolean) {
  let must = 0;
  let full = 0;
  let partial = 0;
  let decoys = 0;
  let decoyHits = 0;
  let strays = 0;
  const lines: string[] = [];
  const outDir = `bench/out/realistic/${label.replace(/\W+/g, '_')}`;
  mkdirSync(outDir, { recursive: true });
  for (const doc of docs) {
    const s = new Session();
    if (roster) s.setRoster(roster);
    if (model) s.detectors = [model];
    const out = await s.scrubText(doc.text);
    writeFileSync(`${outDir}/${doc.name}`, out.text);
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
        else if (cov >= 0.3) {
          partial++;
          lines.push(`  PARTIAL     ${doc.name}: ${ctx(doc.text, g.start, g.end)}`);
        } else lines.push(`  MISSED      ${doc.name}: ${ctx(doc.text, g.start, g.end)}`);
      }
    }
    for (const sp of out.spans) {
      if (doc.gold.some((g) => sp.start < g.end && g.start < sp.end)) continue;
      strays++;
      lines.push(`  STRAY       ${doc.name}: ${ctx(doc.text, sp.start, sp.end)}  (${sp.reason ?? sp.source})`);
    }
  }
  console.log(`\n== ${label}`);
  console.log(`   must mask: ${full}/${must} fully (${((100 * full) / must).toFixed(1)}%), ${partial} partly, ${must - full - partial} missed`);
  console.log(`   must keep: ${decoyHits} of ${decoys} wrongly masked, ${strays} unmarked masks to judge by eye`);
  if (verbose) for (const l of lines) console.log(l);
  return { must, full, partial, decoys, decoyHits, strays };
}

const files = readdirSync(DIR).filter((f) => /^\d+_.*\.txt$/.test(f)).sort();
const docs = files.map((f) => parse(f, readFileSync(`${DIR}/${f}`, 'utf8')));
const roster = readFileSync(`${DIR}/roster.txt`, 'utf8');
const only = process.argv[2];
const { model, save } = loadBenchModel();

console.log(`Realistic pack: ${docs.length} documents, ${docs.reduce((n, d) => n + d.gold.filter((g) => !g.keep).length, 0)} must mask items, ${docs.reduce((n, d) => n + d.gold.filter((g) => g.keep).length, 0)} must keep items`);
const modes: [string, string | null, NameModel | null][] = [
  ['A. Rules, client list', roster, null],
  ['B. Rules, no client list', null, null],
  ['D. Rules and name model, client list', roster, model],
  ['E. Rules and name model, no client list', null, model],
];
for (const [label, r, m] of modes) {
  if (only && !label.startsWith(only)) continue;
  await run(docs, r, m, label, !!only || label.startsWith('D') || label.startsWith('E'));
}
save();
