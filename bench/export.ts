import { mkdirSync, writeFileSync } from 'node:fs';
import { generate } from './generate.js';

const set = generate(Number(process.argv[2] ?? 20261127), 300, 40);
mkdirSync('bench/out', { recursive: true });
writeFileSync('bench/out/docs.json', JSON.stringify({ roster: set.roster, docs: set.docs }));
console.log(`Exported ${set.docs.length} documents`);
