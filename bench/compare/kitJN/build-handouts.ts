import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDoc } from '../score.js';

/**
 * Builds the files a firm is handed. Everything here is invented. The answer key (the marked source files in this
 * folder) never goes into the handout folder.
 *
 *   tsx bench/compare/kitJN/build-handouts.ts [output folder]
 *
 * Output: 01_tax_lots.csv, 02_trust_agreement.txt and .pdf, 03_review_notes_and_email.txt, 04_scanned_will.pdf
 * (an image only PDF with no text layer), plus FIRM_STEPS.txt.
 */
const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] ?? 'bench/out/kitJN/handouts';
mkdirSync(out, { recursive: true });

const plain = (file: string) => parseDoc(file, readFileSync(file, 'utf8')).text;
const marked = (name: string) => `${here}/${name}`;

writeFileSync(`${out}/01_tax_lots.csv`, plain(marked('01_tax_lots_csv.txt')));
writeFileSync(`${out}/02_trust_agreement.txt`, plain(marked('02_trust_agreement.txt')));
writeFileSync(`${out}/03_review_notes_and_email.txt`, plain(marked('03_review_notes_and_email.txt')));
writeFileSync(`${out}/_will.txt`, plain(marked('manual/04_scanned_will.txt')));
execFileSync('python3', ['-I', `${here}/make_pdfs.py`, `${out}/02_trust_agreement.txt`, `${out}/02_trust_agreement.pdf`, '-']);
execFileSync('python3', ['-I', `${here}/make_pdfs.py`, `${out}/_will.txt`, '-', `${out}/04_scanned_will.pdf`]);
execFileSync('rm', ['-f', `${out}/_will.txt`]);
writeFileSync(`${out}/FIRM_STEPS.txt`, readFileSync(`${here}/FIRM_STEPS.txt`, 'utf8'));
console.log('Handouts written to ' + out + ':\n  ' + readdirSync(out).join('\n  '));
