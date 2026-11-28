import { copyFileSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const out = 'dist/cli';
mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  platform: 'node' as const,
  format: 'esm' as const,
  target: 'node22',
  minify: true,
  legalComments: 'none' as const,
  logLevel: 'warning' as const,
  define: { __VERSION__: JSON.stringify(pkg.version), __LICENSE_PUBKEY__: JSON.stringify(process.env.CW_LICENSE_PUBKEY ?? ''), __ENFORCE_LICENSE__: process.env.CW_ENFORCE_LICENSE === '1' ? 'true' : 'false' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
};

await build({ ...common, entryPoints: { cli: 'src/server/cli.ts', worker: 'src/server/worker.ts' }, outdir: out, outExtension: { '.js': '.mjs' } });
copyFileSync('models/name-model/name-model.cwnm', `${out}/name-model.cwnm`);
try {
  copyFileSync('docs/THIRD_PARTY_LICENSES.txt', `${out}/THIRD_PARTY_LICENSES.txt`);
} catch {
  console.warn('Note: docs/THIRD_PARTY_LICENSES.txt not found. Run npm run licenses first.');
}
try {
  copyFileSync('dist/controlwright-redact.html', `${out}/controlwright-redact.html`);
} catch {
  console.warn('Note: dist/controlwright-redact.html not found. Run npm run build first to include the web app.');
}
writeFileSync(`${out}/controlwright-redact`, '#!/usr/bin/env node\nimport("./cli.mjs");\n');
chmodSync(`${out}/controlwright-redact`, 0o755);
console.log(`CLI ${pkg.version} written to ${out}`);
