import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import JSZip from 'jszip';
import { gatewayManifest } from './gateway-manifest.js';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const stage = 'dist/gateway';
const server = `${stage}/server`;
rmSync(stage, { recursive: true, force: true }); // start clean so a file from an older build can never ship
mkdirSync(server, { recursive: true });

await build({
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  define: { __VERSION__: JSON.stringify(pkg.version), __LICENSE_PUBKEY__: JSON.stringify(process.env.CW_LICENSE_PUBKEY ?? ''), __ENFORCE_LICENSE__: process.env.CW_ENFORCE_LICENSE === '1' ? 'true' : 'false' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; import { dirname as __dn } from 'node:path'; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);" },
  // The gateway reads JSON from a system. It never opens PDFs or pictures, so the PDF reader is replaced by a stub that
  // stops with a clear message. This keeps the package smaller and its start up quiet.
  plugins: [
    {
      name: 'no-pdf-reader',
      setup(b) {
        b.onResolve({ filter: /^pdfjs-dist(\/|$)/ }, (a) => ({ path: a.path, namespace: 'no-pdf' }));
        b.onLoad({ filter: /.*/, namespace: 'no-pdf' }, () => ({
          contents: "const stop = () => { throw new Error('PDF reading is not part of the masking gateway.'); }; export const getDocument = stop; export const GlobalWorkerOptions = {}; export const OPS = {}; export const Util = {}; export default {};",
          loader: 'js',
        }));
      },
    },
  ],
  entryPoints: { gateway: 'src/gateway/main.ts', worker: 'src/server/worker.ts' },
  outdir: server,
  outExtension: { '.js': '.mjs' },
});
copyFileSync('models/name-model/name-model.cwnm', `${server}/name-model.cwnm`);
if (existsSync('docs/THIRD_PARTY_LICENSES.txt')) copyFileSync('docs/THIRD_PARTY_LICENSES.txt', `${stage}/THIRD_PARTY_LICENSES.txt`);
else console.warn('Note: docs/THIRD_PARTY_LICENSES.txt not found. Run npm run licenses first.');

const manifest = gatewayManifest(pkg.version);
writeFileSync(`${stage}/manifest.json`, JSON.stringify(manifest, null, 2));
writeFileSync(
  `${stage}/README.txt`,
  `Controlwright Masking Gateway ${pkg.version}\n\nInstall: in Claude desktop open Settings, then Extensions, then Install Extension, and choose this .mcpb file.\nFinished documents and the audit log are written to the folder you pick during setup.\nWith no configuration file, a built in sample system with made up clients runs.\n\nThe gateway only reads from the system you connect. It never writes to it.\n`,
);

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p, base) : [p.slice(base.length + 1)];
  });
}
const zip = new JSZip();
for (const rel of walk(stage).sort()) zip.file(rel, readFileSync(join(stage, rel)), { date: new Date('2026-01-01T00:00:00Z') });
const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
const outFile = `dist/controlwright-gateway-${pkg.version}.mcpb`;
writeFileSync(outFile, buf);
console.log(`Gateway ${pkg.version} written to ${outFile} (${(buf.length / 1e6).toFixed(1)} MB)`);
