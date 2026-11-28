import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openRules } from '../src/core/index.js';
import { main } from '../src/server/cli.js';
import { startHttp } from '../src/server/http.js';
import { RedactService } from '../src/server/service.js';

const dir = mkdtempSync(join(tmpdir(), 'cwr-cli-'));
const f = (n: string) => join(dir, n);
const PASS = 'a long shared passphrase';

async function run(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const l = vi.spyOn(console, 'log').mockImplementation((...a) => void out.push(a.join(' ')));
  const e = vi.spyOn(console, 'error').mockImplementation((...a) => void err.push(a.join(' ')));
  try {
    return { code: await main(args), out: out.join('\n'), err: err.join('\n') };
  } finally {
    l.mockRestore();
    e.mockRestore();
  }
}

beforeAll(() => {
  process.env.CW_RULES_PASSPHRASE = PASS;
  process.env.CW_PASSPHRASE = 'key file passphrase here';
  writeFileSync(f('clients.txt'), 'Robert J. Hendricks | Bob\nTRUST: Hendricks Family Trust\n');
  writeFileSync(f('allow.txt'), 'Schwab\nAcme Advisory\n');
  writeFileSync(f('patterns.json'), JSON.stringify([{ name: 'Household', regex: 'HH-\\d{5}', type: 'CLIENTID' }]));
});

describe('rules build and show', () => {
  it('builds an encrypted file that opens with the passphrase and holds what was given', async () => {
    const r = await run(['rules', 'build', '--out', f('team.cwrules'), '--name', 'Naples office', '--roster', f('clients.txt'), '--profile', 'advisor,insurance', '--allow', f('allow.txt'), '--patterns', f('patterns.json'), '--all-dates']);
    expect(r.code).toBe(0);
    const blob = readFileSync(f('team.cwrules'), 'utf8');
    expect(blob).not.toContain('Hendricks');
    const { rules } = await openRules(blob, PASS);
    expect(rules.name).toBe('Naples office');
    expect(rules.profiles).toEqual(['advisor', 'insurance']);
    expect(rules.allowlist).toEqual(['Schwab', 'Acme Advisory']);
    expect(rules.customPatterns[0].type).toBe('CLIENTID');
    expect(rules.maskAllDates).toBe(true);
  });
  it('shows counts and never prints client names', async () => {
    const r = await run(['rules', 'show', f('team.cwrules')]);
    expect(r.out).toContain('Naples office');
    expect(r.out).toContain('Financial advisors');
    expect(r.out).toMatch(/1 people, 1 trusts or companies/);
    expect(r.out).not.toContain('Hendricks');
  });
  it('explains a missing passphrase, a wrong one and a bad industry in plain words', async () => {
    delete process.env.CW_RULES_PASSPHRASE;
    await expect(run(['rules', 'show', f('team.cwrules')])).rejects.toThrow(/CW_RULES_PASSPHRASE/);
    process.env.CW_RULES_PASSPHRASE = 'not the right one at all';
    await expect(run(['rules', 'show', f('team.cwrules')])).rejects.toThrow(/Wrong passphrase/);
    process.env.CW_RULES_PASSPHRASE = PASS;
    await expect(run(['rules', 'build', '--out', f('x.cwrules'), '--profile', 'advisor,mining'])).rejects.toThrow(/Unknown industry profile: mining/);
    await expect(run(['rules', 'build', '--out', f('x.cwrules'), '--patterns', f('allow.txt')])).rejects.toThrow(/JSON list/);
  });
});

describe('scrub with rules and profiles', () => {
  it('applies the team file, and --profile replaces its industries', async () => {
    writeFileSync(f('note.txt'), 'Bob Hendricks, household HH-20871, policy number: HO3-4481920-01, opened 3/14/2024.');
    const a = await run(['scrub', f('note.txt'), '--no-model', '--rules', f('team.cwrules'), '--out', f('a.txt'), '--vault', f('a.cwvault')]);
    expect(a.code).toBe(0);
    const outA = readFileSync(f('a.txt'), 'utf8');
    expect(outA.startsWith('[NAME_1], household')).toBe(true);
    expect(outA).toContain('[CLIENTID_1]');
    expect(outA).toContain('[POLICY_1]');
    expect(outA).toContain('[DATE_1]');
    const b = await run(['scrub', f('note.txt'), '--no-model', '--rules', f('team.cwrules'), '--profile', 'legal', '--out', f('b.txt'), '--vault', f('b.cwvault')]);
    expect(b.code).toBe(0);
    expect(readFileSync(f('b.txt'), 'utf8')).toContain('HO3-4481920-01');
  });
  it('refuses a typo in --profile instead of silently masking less', async () => {
    await expect(run(['scrub', f('note.txt'), '--no-model', '--profile', 'helthcare'])).rejects.toThrow(/Unknown industry profile: helthcare/);
  });
});

describe('server with rules', () => {
  let base = '';
  let close: () => void = () => {};
  const service = new RedactService({ threads: 0 });
  const ruled = new RedactService({ threads: 0 });
  beforeAll(async () => {
    const { rules } = await openRules(readFileSync(f('team.cwrules'), 'utf8'), PASS);
    const withRules = new RedactService({ threads: 0, rules });
    const server = await startHttp(withRules, { host: '127.0.0.1', port: 0, apiKeys: [], version: 'test' });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(async () => {
    close();
    await service.shutdown();
    await ruled.shutdown();
  });
  const call = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  it('starts every session from the server rules', async () => {
    const r = await call('/v1/scrub', { text: 'Bob Hendricks, household HH-20871, policy number: HO3-4481920-01.' });
    expect(r.status).toBe(200);
    expect(r.json.text).toBe('[NAME_1], household [CLIENTID_1], policy number: [POLICY_1].');
  });
  it('lets a request choose its own industries and rejects unknown ones with a 400', async () => {
    const a = await call('/v1/scrub', { text: 'Policy number: HO3-4481920-01.', profiles: ['legal'] });
    expect(a.json.text).toBe('Policy number: HO3-4481920-01.');
    const b = await call('/v1/scrub', { text: 'x', profiles: ['mining'] });
    expect(b.status).toBe(400);
    expect(b.json.error).toMatch(/Unknown industry profile: mining/);
    const c = await call('/v1/sessions', { profiles: 'legal' });
    expect(c.status).toBe(400);
  });
});
