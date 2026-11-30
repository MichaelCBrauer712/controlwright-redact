import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Session, type ProfileId } from '../../../src/core/index.js';
import { TesseractOcr } from '../../../src/ocr/tesseract.js';
import { ocrFiles } from '../../../src/server/files.js';
import { loadBenchModel } from '../../modelCache.js';

/**
 * Runs Controlwright over the handout files the way a person would send them: CSV through the table path (column
 * headers count), text as text, PDF through the PDF reader. One run per file, no retries.
 *
 *   tsx bench/compare/kitJN/run-controlwright.ts [handouts folder] [outputs folder] [--list] [--profiles=advisor,legal] [--ocr]
 *
 * --list loads the firm client list (roster.txt in this folder). --profiles=advisor,legal turns on industry profiles, as a firm
 * would pick one. --ocr reads scanned pages with the same offline text reader the command line program and the local
 * server use (the browser page and extension do not have it). The result is masked text, not a redacted picture. Then score the outputs folder with score-outputs.ts.
 */
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const useList = process.argv.includes('--list');
const profArg = process.argv.find((a) => a.startsWith('--profiles='))?.slice(11) ?? '';
const profiles = profArg ? (profArg.split(',') as ProfileId[]) : [];
const handouts = args[0] ?? 'bench/out/kitJN/handouts';
const outDir = args[1] ?? `bench/out/kitJN/controlwright${useList ? '_list' : '_nolist'}`;
mkdirSync(outDir, { recursive: true });
const { model, save } = loadBenchModel();
const ocrPaths = process.argv.includes('--ocr') ? ocrFiles() : null;
const ocr = ocrPaths ? new TesseractOcr(ocrPaths) : null;
if (process.argv.includes('--ocr') && !ocr) console.log('The offline text reader files were not found, so scans will not be read.');

for (const f of readdirSync(handouts).sort()) {
  if (!/^\d+_/.test(f)) continue;
  const s = new Session();
  s.detectors = [model];
  if (ocr) s.ocr = ocr;
  if (profiles.length) s.settings.profiles = profiles;
  if (useList) s.setRoster(readFileSync(`${here}/roster.txt`, 'utf8'));
  const path = `${handouts}/${f}`;
  try {
    if (f.endsWith('.csv')) {
      const r = await s.scrubCsv(readFileSync(path, 'utf8'));
      writeFileSync(`${outDir}/${f}`, r.text);
    } else if (f.endsWith('.pdf')) {
      const r = await s.scrubPdf(new Uint8Array(readFileSync(path)));
      const note = `pages ${r.pages}, empty pages ${r.emptyPages.length}, ocr pages ${r.ocrPages.length}, ocr blocked ${r.ocrBlocked}`;
      console.log(`${f}: ${note}`);
      writeFileSync(`${outDir}/${f.replace(/\.pdf$/, '.txt')}`, r.text);
    } else {
      const r = await s.scrubText(readFileSync(path, 'utf8'));
      writeFileSync(`${outDir}/${f}`, r.text);
    }
  } catch (e) {
    console.log(`${f}: failed, ${(e as Error).message}`);
  }
}
save();
await ocr?.close?.();
console.log('Outputs written to ' + outDir);
