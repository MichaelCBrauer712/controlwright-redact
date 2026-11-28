import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const need = (n: string): string => {
  const v = process.env[n];
  if (!v) throw new Error(`Set ${n} before building the account site. It is a public value, not a secret.`);
  return v;
};
const supabaseUrl = need('SUPABASE_URL').replace(/\/$/, '');
const siteUrl = need('SITE_URL').replace(/\/$/, '');

mkdirSync('public', { recursive: true });
const result = await build({
  entryPoints: ['web/account.ts'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  legalComments: 'none',
  logLevel: 'warning',
  define: { __SUPABASE_URL__: JSON.stringify(supabaseUrl), __SUPABASE_ANON_KEY__: JSON.stringify(need('SUPABASE_ANON_KEY')), __SITE_URL__: JSON.stringify(siteUrl), 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync('web/account.css', 'utf8');
const hash = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const csp = [
  "default-src 'none'",
  `script-src ${hash(js)}`,
  `style-src ${hash(css)}`,
  `connect-src 'self' ${supabaseUrl}`,
  'img-src data:',
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
].join('; ');
const html = readFileSync('web/account.html', 'utf8').replace('/*CSP*/', () => csp).replace('/*STYLE*/', () => css).replace('/*SCRIPT*/', () => js);
writeFileSync('public/account.html', html);

// The app itself, built by the main project. It keeps its own policy that blocks all network access.
const app = '../dist/controlwright-redact.html';
if (!existsSync(app)) throw new Error('Build the app first: in the project root run CW_LICENSE_PUBKEY=... CW_ENFORCE_LICENSE=1 npm run build');
copyFileSync(app, 'public/app.html');
writeFileSync(
  'public/index.html',
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Controlwright Redact</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem}a{color:#0b5cad}</style></head><body><h1>Controlwright Redact</h1><p>Hide client names and account numbers before you use an AI tool. Everything runs on your own computer.</p><p><a href="/app.html">Open the app</a> &middot; <a href="/account.html">Account and license</a></p></body></html>`,
);
console.log('Wrote hosted/public: index.html, app.html, account.html');
