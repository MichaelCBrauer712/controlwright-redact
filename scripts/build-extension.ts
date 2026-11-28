import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build, type Plugin } from 'esbuild';
import JSZip from 'jszip';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const test = process.env.CW_EXT_TEST === '1';
const out = process.env.CW_EXT_OUT ?? (test ? 'dist/extension-test' : 'dist/extension');
const minify = process.env.CW_EXT_DEBUG !== '1';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

/**
 * The extension only masks text. Word, Excel and PDF reading are large and not needed there,
 * so those modules are replaced by stubs that fail loudly if anything ever calls them.
 */
const stubHeavy: Plugin = {
  name: 'stub-file-formats',
  setup(b) {
    b.onResolve({ filter: /(^|\/)(xlsx|docx)\.js$|pdf\/extract\.js$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      loader: 'js',
      contents: `
        const no = () => { throw new Error('Files are not handled by the browser extension.'); };
        export const maskDocx = no, extractPdf = no, planXlsx = no, maskXlsx = no;
        export class PdfError extends Error {}
      `,
    }));
  },
};

const define = {
  __VERSION__: JSON.stringify(pkg.version),
  __LICENSE_PUBKEY__: JSON.stringify(process.env.CW_LICENSE_PUBKEY ?? ''),
  __ENFORCE_LICENSE__: process.env.CW_ENFORCE_LICENSE === '1' ? 'true' : 'false',
  // Only the test build opens the on page panel to automation. A release build keeps it closed so page scripts cannot read it.
  __EXT_TEST__: test ? 'true' : 'false',
  'process.env.NODE_ENV': '"production"',
  global: 'globalThis',
};

const entries: Array<[string, string]> = [
  ['sw', 'src/extension/sw.ts'],
  ['offscreen', 'src/extension/offscreen.ts'],
  ['engine-worker', 'src/extension/engine-worker.ts'],
  ['content', 'src/extension/content.ts'],
  ['popup', 'src/extension/popup.ts'],
];

for (const [name, file] of entries) {
  await build({
    entryPoints: [file],
    outfile: `${out}/${name}.js`,
    bundle: true,
    minify,
    format: 'iife',
    platform: 'browser',
    target: 'chrome116',
    define,
    plugins: [stubHeavy],
    legalComments: 'none',
    logLevel: 'warning',
    mainFields: ['browser', 'module', 'main'],
    loader: { '.cwnm': 'binary' },
  });
}

writeFileSync(`${out}/manifest.json`, readFileSync('src/extension/manifest.json', 'utf8').replace('__VERSION__', pkg.version));
for (const f of ['offscreen.html', 'popup.html', 'popup.css']) copyFileSync(`src/extension/${f}`, `${out}/${f}`);
copyFileSync('models/name-model/name-model.cwnm', `${out}/name-model.cwnm`);
mkdirSync(`${out}/icons`);
for (const f of readdirSync('src/extension/icons')) copyFileSync(`src/extension/icons/${f}`, `${out}/icons/${f}`);
if (existsSync('docs/THIRD_PARTY_LICENSES.txt')) copyFileSync('docs/THIRD_PARTY_LICENSES.txt', `${out}/THIRD_PARTY_LICENSES.txt`);
copyFileSync('LICENSE', `${out}/LICENSE`);

if (test) {
  console.log(`Test extension written to ${out}`);
  process.exit(0);
}

// A zip of the folder, the form the Chrome Web Store and "Load unpacked" both start from.
const zip = new JSZip();
const walk = (dir: string, base = ''): void => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, `${base}${name}/`);
    else zip.file(`${base}${name}`, readFileSync(p));
  }
};
walk(out);
const zipPath = `dist/controlwright-redact-extension-${pkg.version}.zip`;
writeFileSync(zipPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } }));

const sizes = readdirSync(out).filter((f) => f.endsWith('.js')).map((f) => `${f} ${Math.round(statSync(join(out, f)).size / 1024)} KB`);
console.log(`Extension ${pkg.version} written to ${out}`);
console.log(sizes.join(', '));
console.log(`Zip: ${zipPath} (${Math.round(statSync(zipPath).size / 1024)} KB)`);
