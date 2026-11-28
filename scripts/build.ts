import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

const result = await build({
  entryPoints: ['src/web/main.ts'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  define: { __VERSION__: JSON.stringify(pkg.version), __LICENSE_PUBKEY__: JSON.stringify(process.env.CW_LICENSE_PUBKEY ?? ''), __ENFORCE_LICENSE__: process.env.CW_ENFORCE_LICENSE === '1' ? 'true' : 'false', 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  legalComments: 'none',
  logLevel: 'warning',
  mainFields: ['browser', 'module', 'main'],
  loader: { '.cwnm': 'binary' },
});

const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('src/web/app.css', 'utf8');
const template = readFileSync('src/web/index.html', 'utf8');

const hash = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const csp = [
  "default-src 'none'",
  `script-src ${hash(js)}`,
  `style-src ${hash(css)}`,
  'img-src data:',
  "connect-src 'none'",
  "font-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
].join('; ');

let html = template.split('<!--CSP-->').join(`<meta http-equiv="Content-Security-Policy" content="${csp}">`);
html = html.split('/*STYLE*/').join(css);
html = html.split('/*SCRIPT*/').join(js);

mkdirSync('dist', { recursive: true });
writeFileSync('dist/controlwright-redact.html', html);
const kb = Math.round(Buffer.byteLength(html) / 1024);
console.log(`Wrote dist/controlwright-redact.html (${kb} KB)`);
console.log(`Script tags: ${(html.match(/<script/g) ?? []).length}, closing: ${(html.match(/<\/script>/g) ?? []).length}`);
