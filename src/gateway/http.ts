import type { OperationConfig, SystemConfig } from './config.js';

/** A problem reaching or reading a system. The message never holds anything the system sent back. */
export class SystemError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface HttpResult {
  status: number;
  json: unknown;
  bytes: number;
  ms: number;
}

export interface HttpOptions {
  timeoutMs?: number;
  maxBytes?: number;
  userAgent?: string;
  /** For tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

/**
 * The only way the gateway talks to a system. It sends GET and nothing else, stays on the host named in the
 * configuration, does not follow redirects, and reads at most maxBytes. Path values are encoded and may not be
 * "." or "..", so a value can never change which path is read.
 */
export async function readOnlyGet(
  system: SystemConfig,
  op: OperationConfig,
  values: Record<string, string | number | boolean>,
  credential: string | undefined,
  o: HttpOptions = {},
): Promise<HttpResult> {
  const base = new URL(system.baseUrl);
  let path = op.path;
  for (const p of op.params.filter((x) => x.in === 'path')) {
    const v = values[p.name];
    if (v === undefined || String(v) === '') throw new SystemError(`The value for ${p.name} is missing.`);
    const s = String(v);
    if (s === '.' || s === '..') throw new SystemError(`The value for ${p.name} is not allowed.`);
    path = path.split(`{${p.name}}`).join(encodeURIComponent(s));
  }
  const url = new URL(`${base.origin}${base.pathname.replace(/\/+$/, '')}${path}`);
  for (const p of op.params.filter((x) => x.in === 'query')) {
    const v = values[p.name];
    if (v !== undefined && String(v) !== '') url.searchParams.set(p.name, String(v));
  }
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname.replace(/\/+$/, '') + '/')) throw new SystemError('The request would leave the configured system, so it was not sent.');

  const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': o.userAgent ?? 'ControlwrightGateway' };
  if (system.auth.type !== 'none') {
    if (!credential) throw new SystemError(`${system.title} needs a credential and none is set in the extension settings.`);
    if (system.auth.type === 'bearer') headers.Authorization = `Bearer ${credential}`;
    else headers[system.auth.header] = credential;
  }

  const started = Date.now();
  let res: Response;
  try {
    res = await (o.fetchImpl ?? fetch)(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(o.timeoutMs ?? 20_000) });
  } catch (e) {
    const code = (e as { cause?: { code?: string } }).cause?.code;
    if ((e as Error).name === 'TimeoutError') throw new SystemError(`${system.title} did not answer in time.`);
    throw new SystemError(`Could not reach ${system.title}${code ? ` (${code})` : ''}.`);
  }
  if (res.status >= 300 && res.status < 400) throw new SystemError(`${system.title} tried to redirect the request. Redirects are not followed.`, res.status);
  if (res.status < 200 || res.status >= 300) {
    await res.body?.cancel().catch(() => undefined);
    throw new SystemError(`${system.title} answered with HTTP ${res.status}.`, res.status);
  }
  const max = o.maxBytes ?? 2_000_000;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > max) {
        await reader.cancel().catch(() => undefined);
        throw new SystemError(`The answer from ${system.title} is larger than ${Math.round(max / 1_000_000)} MB. Ask for a narrower result.`);
      }
      chunks.push(value);
    }
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  if (!text.trim()) return { status: res.status, json: null, bytes, ms: Date.now() - started };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SystemError(`${system.title} did not return JSON.`);
  }
  return { status: res.status, json, bytes, ms: Date.now() - started };
}
