import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { PROFILE_IDS, formatRosterWarnings, isProfileId } from '../core/index.js';
import { LimitError } from '../license/license.js';
import { PdfError } from '../pdf/extract.js';
import type { RedactService } from './service.js';

export interface HttpConfig {
  host: string;
  port: number;
  /** Accepted bearer keys. Required when the host is not loopback. */
  apiKeys: string[];
  /** The one file web app, served at `/` when given. */
  uiFile?: string;
  version: string;
  /** Largest request body in bytes. Default 25 MB. */
  maxBody?: number;
  /** Called once per request with the method, path, status and milliseconds. Never gets a body. */
  log?: (line: string) => void;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function json(res: ServerResponse, status: number, body: unknown) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

function profilesOf(b: Record<string, unknown>): string[] | undefined {
  if (b.profiles === undefined) return undefined;
  const bad = (m: string) => Object.assign(new Error(m), { status: 400 });
  if (!Array.isArray(b.profiles) || b.profiles.some((p) => typeof p !== 'string')) throw bad('"profiles" must be a list of industry names.');
  const unknown = (b.profiles as string[]).filter((p) => !isProfileId(p));
  if (unknown.length) throw bad(`Unknown industry profile: ${unknown.join(', ')}. Choose from ${PROFILE_IDS.join(', ')}.`);
  return b.profiles as string[];
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function readJson(req: IncomingMessage, max: number): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw Object.assign(new Error('The request is too large.'), { status: 413 });
    chunks.push(c as Buffer);
  }
  if (size === 0) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw Object.assign(new Error('The body must be a JSON object.'), { status: 400 });
}

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string') throw Object.assign(new Error(`"${name}" must be a string.`), { status: 400 });
  return v;
};

export function startHttp(service: RedactService, cfg: HttpConfig): Promise<Server> {
  if (!LOOPBACK.has(cfg.host) && cfg.apiKeys.length === 0) {
    return Promise.reject(new Error('Listening beyond this computer needs an API key. Set one, or listen on 127.0.0.1.'));
  }
  const max = cfg.maxBody ?? 25 * 1024 * 1024;
  const server = createServer(async (req, res) => {
    const t0 = Date.now();
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    try {
      if (req.method === 'GET' && path === '/healthz') {
        return json(res, 200, { ok: true, version: cfg.version, model: !!service.model, ocr: service.canReadScans, threads: service.threads, plan: service.license.plan, license: service.license.status, sessions: service.openSessions });
      }
      if (req.method === 'GET' && path === '/' && cfg.uiFile) {
        const html = readFileSync(cfg.uiFile);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-length': html.length });
        return void res.end(html);
      }
      if (!path.startsWith('/v1/')) return json(res, 404, { error: 'Not found.' });
      if (cfg.apiKeys.length) {
        const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
        if (!m || !cfg.apiKeys.some((k) => same(k, m[1].trim()))) return json(res, 401, { error: 'A valid API key is required.' });
      }
      const parts = path.split('/').filter(Boolean); // v1, sessions, id, action
      if (req.method === 'POST' && path === '/v1/sessions') {
        const b = await readJson(req, max);
        const { id, roster, session: created } = service.newSession({
          roster: b.roster === undefined ? undefined : str(b.roster, 'roster'),
          strict: typeof b.strict === 'boolean' ? b.strict : undefined,
          model: b.model === false ? false : true,
          allowlist: Array.isArray(b.allowlist) ? b.allowlist.map(String) : undefined,
          maskAllDates: typeof b.maskAllDates === 'boolean' ? b.maskAllDates : undefined,
          firstNamesAlone: typeof b.firstNamesAlone === 'boolean' ? b.firstNamesAlone : undefined,
          profiles: profilesOf(b),
        });
        return json(res, 201, { sessionId: id, roster, rosterWarnings: formatRosterWarnings(created.roster.warnings) });
      }
      // One shot: scrub or restore without keeping anything afterwards
      if (req.method === 'POST' && path === '/v1/scrub') {
        const b = await readJson(req, max);
        const { id, session } = service.newSession({ roster: typeof b.roster === 'string' ? b.roster : undefined, strict: typeof b.strict === 'boolean' ? b.strict : undefined, model: b.model === false ? false : true, profiles: profilesOf(b) });
        try {
          const out = await session.scrubText(str(b.text, 'text'));
          return json(res, 200, { text: out.text, counts: out.counts, spans: out.spans.map(({ start, end, type, token, confidence, reason }) => ({ start, end, type, token, confidence, reason })), leftovers: out.leftovers });
        } finally {
          service.close(id);
        }
      }
      if (parts[0] === 'v1' && parts[1] === 'sessions' && parts[2]) {
        const session = service.get(parts[2]);
        if (!session) return json(res, 404, { error: 'No such session. It may have expired.' });
        if (req.method === 'DELETE' && parts.length === 3) {
          service.close(parts[2]);
          return json(res, 200, { closed: true });
        }
        if (req.method === 'POST' && parts[3] === 'scrub') {
          const b = await readJson(req, max);
          const out = await session.scrubText(str(b.text, 'text'), { keep: Array.isArray(b.keep) ? b.keep.map(String) : undefined, mask: Array.isArray(b.mask) ? (b.mask as never) : undefined });
          return json(res, 200, { text: out.text, counts: out.counts, spans: out.spans.map(({ start, end, type, token, confidence, reason }) => ({ start, end, type, token, confidence, reason })), leftovers: out.leftovers });
        }
        if (req.method === 'POST' && parts[3] === 'scrub-csv') {
          const b = await readJson(req, max);
          const out = await session.scrubCsv(str(b.csv, 'csv'));
          return json(res, 200, { csv: out.text, report: out.report, leftovers: out.leftovers });
        }
        if (req.method === 'POST' && parts[3] === 'scrub-docx') {
          const b = await readJson(req, max);
          const out = await session.scrubDocx(Buffer.from(str(b.docx, 'docx'), 'base64'));
          return json(res, 200, { docx: Buffer.from(out.buffer).toString('base64'), report: out.report, preview: out.preview, leftovers: out.leftovers });
        }
        if (req.method === 'POST' && parts[3] === 'scrub-pdf') {
          const b = await readJson(req, max);
          const out = await session.scrubPdf(Buffer.from(str(b.pdf, 'pdf'), 'base64'), typeof b.password === 'string' ? b.password : undefined);
          return json(res, 200, { text: out.text, pages: out.pages, emptyPages: out.emptyPages, ocrPages: out.ocrPages, ocrBlocked: out.ocrBlocked, counts: out.counts, leftovers: out.leftovers });
        }
        if (req.method === 'POST' && parts[3] === 'scrub-image') {
          const b = await readJson(req, max);
          const out = await session.scrubImage(Buffer.from(str(b.image, 'image'), 'base64'));
          return json(res, 200, { text: out.text, read: out.read, counts: out.counts, leftovers: out.leftovers });
        }
        if (req.method === 'POST' && parts[3] === 'restore') {
          const b = await readJson(req, max);
          return json(res, 200, session.restore(str(b.text, 'text')));
        }
      }
      return json(res, 404, { error: 'Not found.' });
    } catch (e) {
      if (e instanceof LimitError) return json(res, 402, { error: e.message, limit: e.limit });
      if (e instanceof PdfError) return json(res, 422, { error: e.code === 'password' ? 'This PDF needs a password.' : 'This PDF could not be read.', code: e.code });
      const status = (e as { status?: number }).status ?? 500;
      json(res, status, { error: status === 500 ? 'Something went wrong on the server.' : (e as Error).message });
      if (status === 500) cfg.log?.(`error ${(e as Error).message}`);
    } finally {
      cfg.log?.(`${req.method} ${path} ${res.statusCode} ${Date.now() - t0}ms`);
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => resolve(server));
  });
}
