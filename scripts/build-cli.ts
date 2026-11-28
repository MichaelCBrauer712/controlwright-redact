import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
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
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; import { dirname as __dn } from 'node:path'; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);" },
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

// The text reader (scans and pictures). It runs in its own threads, so its worker script is bundled to a single file
// that sits next to the engine builds and the language data. Nothing here is fetched at run time.
const ocr = `${out}/ocr`;
rmSync(ocr, { recursive: true, force: true }); // start clean so a file from an older build can never ship
mkdirSync(`${ocr}/pdfjs-wasm`, { recursive: true });
await build({
  entryPoints: ['node_modules/tesseract.js/src/worker-script/node/index.js'],
  outfile: `${ocr}/ocr-worker.cjs`,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  plugins: [
    {
      name: 'lstm-core-only',
      setup(b) {
        // tesseract.js asks for the full engine builds even in LSTM only mode (it passes a flag where it checks for a mode number).
        // Only the LSTM builds are used here, so every request is pointed at the matching LSTM build, which stays a file beside the
        // worker because each build reads its own .wasm file from its folder.
        b.onResolve({ filter: /^tesseract\.js-core\/tesseract-core(-simd|-relaxedsimd)?(-lstm)?$/ }, (a) => {
          const name = a.path.split('/')[1];
          return { path: `./${name.endsWith('-lstm') ? name : `${name}-lstm`}.cjs`, external: true };
        });
        // The built in fetch is always present on Node 22, so the fallback package is never needed.
        b.onResolve({ filter: /^node-fetch$/ }, (a) => ({ path: a.path, namespace: 'unused' }));
        b.onLoad({ filter: /.*/, namespace: 'unused' }, () => ({ contents: 'module.exports = null;', loader: 'js' }));
      },
    },
  ],
});
copyFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', `${ocr}/eng.traineddata.gz`);
// Decoders the PDF reader needs for fax style and JPEG 2000 scans, with their licenses.
for (const f of readdirSync('node_modules/pdfjs-dist/wasm')) copyFileSync(`node_modules/pdfjs-dist/wasm/${f}`, `${ocr}/pdfjs-wasm/${f}`);
// The engine loaders are renamed .cjs so they load as plain scripts wherever the folder is unpacked. Each still finds its .wasm by its own name.
for (const v of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
  copyFileSync(`node_modules/tesseract.js-core/tesseract-core-${v}.js`, `${ocr}/tesseract-core-${v}.cjs`);
  copyFileSync(`node_modules/tesseract.js-core/tesseract-core-${v}.wasm`, `${ocr}/tesseract-core-${v}.wasm`);
}
copyFileSync('node_modules/tesseract.js/LICENSE.md', `${ocr}/LICENSE_tesseract.js`);
copyFileSync('node_modules/tesseract.js-core/LICENSE', `${ocr}/LICENSE_tesseract.js-core`);
writeFileSync(`${out}/controlwright-redact`, '#!/usr/bin/env node\nimport("./cli.mjs");\n');
chmodSync(`${out}/controlwright-redact`, 0o755);
console.log(`CLI ${pkg.version} written to ${out}`);
