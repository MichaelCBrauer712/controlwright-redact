import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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
