import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keepSurvives, parseDoc, scoreMust, summarize, type DocResult } from '../score.js';

/**
 * Scores the masked files a tool returned, using the answer key in this folder. It reads only the output files, so it
 * can score any tool, ours or PrivacyScrubber or anything else, the same way.
 *
 *   tsx bench/compare/kitJN/score-outputs.ts <outputs folder> [--verbose]
 *
 * An output file belongs to the key document with the same number at the start of its name (01_, 02_, 03_, 04_).
 * Text, CSV and text PDFs are scored automatically. An image only result (a picture, or a PDF with no text) cannot be
 * read by this script: it prints the checklist for scoring by eye. A document with no output file counts as missed.
 */
const here = dirname(fileURLToPath(import.meta.url));
const dir = process.argv.slice(2).find((a) => !a.startsWith('--'));
const verbose = process.argv.includes('--verbose');
if (!dir || !existsSync(dir)) {
  console.error('Usage: score-outputs.ts <outputs folder> [--verbose]');
  process.exit(1);
}

const keyFiles = [
  ...readdirSync(here).filter((f) => /^\d+_.*\.txt$/.test(f)).map((f) => `${here}/${f}`),
  ...readdirSync(`${here}/manual`).filter((f) => /^\d+_.*\.txt$/.test(f)).map((f) => `${here}/manual/${f}`),
].sort((a, b) => a.split('/').pop()!.localeCompare(b.split('/').pop()!));

const pct = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) + '%' : 'n/a');
const results: DocResult[] = [];
const byEye: { file: string; items: string[]; keeps: string[] }[] = [];
const noOutput: string[] = [];

for (const keyPath of keyFiles) {
  const keyName = keyPath.split('/').pop()!;
  const num = keyName.match(/^(\d+)_/)![1];
  const doc = parseDoc(keyName, readFileSync(keyPath, 'utf8'));
  const musts = doc.items.filter((i) => i.kind === 'must') as never as DocResult['scores'][number]['item'][];
  const keeps = doc.items.filter((i) => i.kind === 'keep') as never as DocResult['keeps'][number]['item'][];
  const outs = readdirSync(dir).filter((f) => f.startsWith(num + '_') && !f.startsWith('.'));
  if (!outs.length) {
    noOutput.push(keyName);
    results.push({ doc: keyName + ' (no output)', masked: '', restoreExact: true, restoreLoose: true, scores: musts.map((item) => ({ item, score: 0 })), keeps: [] });
    continue;
  }
  for (const f of outs) {
    const ext = extname(f).toLowerCase();
    let text = '';
    if (['.txt', '.csv', '.md', '.json', '.html'].includes(ext)) text = readFileSync(`${dir}/${f}`, 'utf8');
    else if (ext === '.pdf') {
      try {
        text = execFileSync('pdftotext', [`${dir}/${f}`, '-'], { encoding: 'utf8' });
      } catch {
        text = '';
      }
    }
    if (ext !== '.pdf' && ['.txt', '.csv', '.md', '.json', '.html'].includes(ext) && !text.trim()) {
      noOutput.push(f + ' (empty file)');
      results.push({ doc: f + ' (empty)', masked: '', restoreExact: true, restoreLoose: true, scores: musts.map((item) => ({ item, score: 0 })), keeps: [] });
      continue;
    }
    if (text.replace(/\s/g, '').length < 20) {
      byEye.push({ file: f, items: musts.map((m) => `${m.tag}  ${m.text.replace(/\s+/g, ' ')}`), keeps: keeps.map((k) => k.text) });
      continue;
    }
    results.push({
      doc: f,
      masked: text,
      restoreExact: true,
      restoreLoose: true,
      scores: musts.map((item) => ({ item, score: scoreMust(item, text) })),
      keeps: keeps.map((item) => ({ item, ok: keepSurvives(item, text) })),
    });
  }
}

const s = summarize(results);
console.log(`Outputs scored from ${dir}`);
console.log(`  must mask: ${s.full}/${s.must} fully (${pct(s.full, s.must)}), ${s.partial} partly, ${s.missed} missed. Token recall ${(100 * s.recall).toFixed(1)}%`);
console.log(`  must stay readable: ${s.falseMasks} of ${s.keep} wrongly masked`);
console.log('  by kind: ' + Object.entries(s.byTag).map(([t, v]) => `${t} ${v.full}/${v.n}`).join('  '));
for (const r of results) {
  const full = r.scores.filter((x) => x.score >= 0.999).length;
  console.log(`  ${r.doc}: ${full}/${r.scores.length} masked, ${r.keeps.filter((k) => !k.ok).length} wrongly masked`);
}
if (noOutput.length) console.log('  no output file for: ' + noOutput.join(', ') + ' (counted as missed)');
if (verbose) {
  for (const r of results) {
    for (const { item, score } of r.scores) if (score < 0.999) console.log(`  ${score === 0 ? 'MISSED ' : 'PARTIAL'} ${r.doc} [${item.tag}] ${item.text.replace(/\s+/g, ' ')}`);
    for (const k of r.keeps) if (!k.ok) console.log(`  FALSE MASK ${r.doc} ${k.item.text}`);
  }
}
for (const e of byEye) {
  console.log(`\nScore by eye: ${e.file} (a picture or an image only PDF, so the script cannot read it)`);
  console.log('  Open it. Each of these must NOT be readable anywhere in the result:');
  for (const i of e.items) console.log('   [ ] ' + i);
  console.log('  These should still be readable (an over redaction check):');
  for (const k of e.keeps) console.log('   [ ] ' + k);
}
