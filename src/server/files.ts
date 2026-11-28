import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

declare const __VERSION__: string | undefined;

/** First path that exists, from a list of places relative to this file. */
function find(...rels: string[]): string | null {
  for (const rel of rels) {
    if (!rel) continue;
    const p = rel.startsWith('/') ? rel : fileURLToPath(new URL(rel, import.meta.url));
    if (existsSync(p)) return p;
  }
  return null;
}

export function modelPath(): string | null {
  return find(process.env.CW_MODEL ?? '', './name-model.cwnm', '../../models/name-model/name-model.cwnm');
}

export function loadModelBytes(): Uint8Array | null {
  const p = modelPath();
  return p ? new Uint8Array(readFileSync(p)) : null;
}

export function workerPath(): string {
  const p = find('./worker.mjs', './worker.ts');
  if (!p) throw new Error('The worker script is missing next to the program.');
  return p;
}

export function uiPath(): string | undefined {
  return find('./controlwright-redact.html', '../../dist/controlwright-redact.html') ?? undefined;
}

export function version(): string {
  if (typeof __VERSION__ === 'string') return __VERSION__;
  try {
    return (JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { version: string }).version;
  } catch {
    return 'dev';
  }
}

/** Where the text reader's files are: the data file, and the bundled worker script in the packaged program. */
export function ocrFiles(): { langPath: string; workerPath?: string; pdfWasmUrl?: string } | null {
  const dir = process.env.CW_OCR_DIR;
  const lang = find(dir ? `${dir}/eng.traineddata.gz` : '', './ocr/eng.traineddata.gz', '../../node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
  if (!lang) return null;
  const worker = find(dir ? `${dir}/ocr-worker.cjs` : '', './ocr/ocr-worker.cjs');
  const fromSource = import.meta.url.endsWith('.ts');
  if (!worker && !fromSource) return null;
  const wasm = find(dir ? `${dir}/pdfjs-wasm/jbig2.wasm` : '', './ocr/pdfjs-wasm/jbig2.wasm', '../../node_modules/pdfjs-dist/wasm/jbig2.wasm');
  return { langPath: dirname(lang), ...(worker ? { workerPath: worker } : {}), ...(wasm ? { pdfWasmUrl: pathToFileURL(dirname(wasm)).href + '/' } : {}) };
}
