import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadBenchModel } from '../modelCache.js';
import { controlwright, privacyScrubber, readPack, type Adapter } from './adapters.js';
import { keepSurvives, parseDoc, scoreMust, summarize, type DocResult } from './score.js';

/**
 * Side by side comparison on one pack of documents.
 *
 *   tsx bench/compare/run.ts [pack folder] [--verbose] [--only <adapter prefix>]
 *
 * Ours always runs. PrivacyScrubber runs only when CW_COMPARE_PS is set to the folder of its installed npm package
 * (after reading its license). Results go to bench/out/compare/<pack>/.
 */

const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const packDir = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--only') ?? 'bench/compare/pack';
const verbose = flag('--verbose');
const only = args[args.indexOf('--only') + 1] && flag('--only') ? args[args.indexOf('--only') + 1] : '';
const packName = packDir.split('/').filter(Boolean).slice(-2).join('_');

const files = readPack(packDir);
const docs = files.map((f) => parseDoc(f.name, f.raw));
const roster = readFileSync(`${packDir}/roster.txt`, 'utf8');
const { model, save } = loadBenchModel();

const adapters: Adapter[] = [
  controlwright('Controlwright (no client list)', { model }),
  controlwright('Controlwright (client list)', { model, roster }),
  controlwright('Controlwright (advisor profile)', { model, profiles: ['advisor'] }),
  controlwright('Controlwright (advisor profile, client list)', { model, roster, profiles: ['advisor'] }),
];
if (process.env.CW_COMPARE_PS) adapters.push(await privacyScrubber(process.env.CW_COMPARE_PS, process.env.CW_COMPARE_PS_PROFILE ?? 'General'));

const pct = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) + '%' : 'n/a');
const summaries: { name: string; s: ReturnType<typeof summarize> }[] = [];
const outDir = `bench/out/compare/${packName}`;
mkdirSync(outDir, { recursive: true });

for (const adapter of adapters) {
  if (only && !adapter.name.toLowerCase().startsWith(only.toLowerCase())) continue;
  const results: DocResult[] = [];
  for (const doc of docs) {
    let masked = '';
    let restored = '';
    try {
      ({ masked, restored } = await adapter.run({ name: doc.name, text: doc.text }));
    } catch (e) {
      console.log(`  ${adapter.name} failed on ${doc.name}: ${(e as Error).message}`);
      masked = doc.text;
      restored = '';
    }
    const slug = adapter.name.replace(/\W+/g, '_');
    mkdirSync(`${outDir}/${slug}`, { recursive: true });
    writeFileSync(`${outDir}/${slug}/${doc.name}`, masked);
    const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
    results.push({
      doc: doc.name,
      masked,
      restoreExact: restored === doc.text,
      restoreLoose: norm(restored) === norm(doc.text),
      scores: doc.items.filter((i) => i.kind === 'must').map((item) => ({ item: item as never, score: scoreMust(item as never, masked) })),
      keeps: doc.items.filter((i) => i.kind === 'keep').map((item) => ({ item: item as never, ok: keepSurvives(item as never, masked) })),
    });
  }
  const s = summarize(results);
  summaries.push({ name: adapter.name, s });
  console.log(`\n== ${adapter.name}`);
  console.log(`   must mask: ${s.full}/${s.must} fully (${pct(s.full, s.must)}), ${s.partial} partly, ${s.missed} missed. Token recall ${(100 * s.recall).toFixed(1)}%`);
  console.log(`   must keep: ${s.falseMasks} of ${s.keep} wrongly masked`);
  console.log(`   restore round trip: ${s.roundTripExact}/${s.docs} exact, ${s.roundTripLoose}/${s.docs} apart from spacing`);
  console.log('   by kind: ' + Object.entries(s.byTag).map(([t, v]) => `${t} ${v.full}/${v.n}`).join('  '));
  if (verbose) {
    for (const r of results) {
      for (const { item, score } of r.scores) if (score < 0.999) console.log(`   ${score === 0 ? 'MISSED ' : 'PARTIAL'} ${r.doc} [${item.tag}] ${item.text}`);
      for (const k of r.keeps) if (!k.ok) console.log(`   FALSE MASK ${r.doc} ${k.item.text}`);
      if (!r.restoreLoose) console.log(`   NO ROUND TRIP ${r.doc}`);
    }
  }
  await adapter.close?.();
}
save();

writeFileSync(`${outDir}/summary.json`, JSON.stringify(summaries, null, 2));
console.log(`\nPack ${packDir}: ${docs.length} documents, ${summaries[0]?.s.must} must mask items, ${summaries[0]?.s.keep} must keep items.`);
