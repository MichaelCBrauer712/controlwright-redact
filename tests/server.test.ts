import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHttp } from '../src/server/http.js';
import { RedactService } from '../src/server/service.js';

const bytes = new Uint8Array(readFileSync('models/name-model/name-model.cwnm'));
const service = new RedactService({ modelBytes: bytes, threads: 0 });
let base = '';
let close: () => void = () => {};

async function call(method: string, path: string, body?: unknown, key = 'secret-key') {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

beforeAll(async () => {
  const server = await startHttp(service, { host: '127.0.0.1', port: 0, apiKeys: ['secret-key'], version: 'test' });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(async () => {
  close();
  await service.shutdown();
});

describe('local server', () => {
  it('answers the health check without a key and never lists text', async () => {
    const r = await call('GET', '/healthz', undefined, '');
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(r.json.model).toBe(true);
  });

  it('refuses requests without the right key', async () => {
    expect((await call('POST', '/v1/scrub', { text: 'x' }, '')).status).toBe(401);
    expect((await call('POST', '/v1/scrub', { text: 'x' }, 'wrong')).status).toBe(401);
  });

  it('masks and restores through a session', async () => {
    const s = await call('POST', '/v1/sessions', { roster: 'Robert J. Hendricks | Bob' });
    expect(s.status).toBe(201);
    const id = s.json.sessionId as string;
    const text = 'Bob Hendricks called from 239-555-0148 about his IRA.';
    const a = await call('POST', `/v1/sessions/${id}/scrub`, { text });
    expect(a.status).toBe(200);
    expect(a.json.text).not.toMatch(/Hendricks|239-555-0148/);
    expect(a.json.text).toMatch(/\[PHONE_1\]/);
    const back = await call('POST', `/v1/sessions/${id}/restore`, { text: a.json.text });
    expect(back.json.text).toBe(text);
    // Same value, same token, in a second call on the same session
    const b = await call('POST', `/v1/sessions/${id}/scrub`, { text: 'Call 239-555-0148 again.' });
    expect(b.json.text).toBe('Call [PHONE_1] again.');
    expect((await call('DELETE', `/v1/sessions/${id}`)).json.closed).toBe(true);
    expect((await call('POST', `/v1/sessions/${id}/scrub`, { text })).status).toBe(404);
  });

  it('does a one shot scrub and keeps nothing', async () => {
    const before = service.openSessions;
    const r = await call('POST', '/v1/scrub', { text: 'SSN 412-67-9034.' });
    expect(r.json.text).toBe('SSN [SSN_1].');
    expect(service.openSessions).toBe(before);
  });

  it('scrubs a CSV', async () => {
    const s = await call('POST', '/v1/sessions', {});
    const r = await call('POST', `/v1/sessions/${s.json.sessionId}/scrub-csv`, { csv: 'Name,SSN,Balance\nAnn Lee,412-67-9034,1200\n' });
    expect(r.status).toBe(200);
    expect(r.json.csv).not.toMatch(/412-67-9034/);
    expect(r.json.csv).toMatch(/1200/);
  });

  it('rejects bad input without echoing it', async () => {
    const r = await call('POST', '/v1/scrub', { text: 42 });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.json)).not.toContain('42');
  });

  it('will not listen beyond this computer without a key', async () => {
    await expect(startHttp(service, { host: '0.0.0.0', port: 0, apiKeys: [], version: 'test' })).rejects.toThrow(/API key/);
  });
});
