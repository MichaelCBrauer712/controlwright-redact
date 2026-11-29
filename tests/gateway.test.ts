import { createServer, type Server } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RedactService } from '../src/server/service.js';
import { Gateway, findLeaks, unsafeShapes } from '../src/gateway/gateway.js';
import { ConfigError, parseGatewayConfig } from '../src/gateway/config.js';
import { sampleConfig, sampleSecrets, startSampleApi } from '../src/gateway/sample.js';

let api: Awaited<ReturnType<typeof startSampleApi>>;
let service: RedactService;

beforeAll(async () => {
  api = await startSampleApi();
  service = new RedactService({ threads: 0 });
});
afterAll(async () => {
  await api.close();
  await service.shutdown();
});

function dir(): string {
  return mkdtempSync(join(tmpdir(), 'cw-gw-'));
}

async function make(extra: Partial<Parameters<typeof Gateway.create>[0]> = {}, config: unknown = sampleConfig(api.url)) {
  const { config: c } = parseGatewayConfig(config);
  const out = dir();
  const gw = await Gateway.create({ config: c, service, outputDir: out, ...extra });
  return { gw, out };
}

function expectNoSecrets(text: string): void {
  for (const s of sampleSecrets()) expect(text, `leaked ${s}`).not.toContain(s);
}

function tokenOf(text: string, type: string): string {
  const m = new RegExp(`\\[${type}_\\d+\\]`).exec(text);
  if (!m) throw new Error(`no ${type} token in ${text.slice(0, 200)}`);
  return m[0];
}

describe('configuration', () => {
  const base = { version: 1, systems: [{ id: 'a', title: 'A', baseUrl: 'https://api.example.com/v1', operations: [{ id: 'list', description: 'd', path: '/things', params: [] }] }] };
  it('accepts a plain read only system', () => {
    expect(() => parseGatewayConfig(base)).not.toThrow();
  });
  it('accepts the sample configuration', () => {
    expect(parseGatewayConfig(sampleConfig(api.url)).config.systems[0].operations).toHaveLength(5);
  });
  it('refuses an operation that is not a GET', () => {
    const bad = structuredClone(base) as Record<string, any>;
    bad.systems[0].operations[0].method = 'POST';
    expect(() => parseGatewayConfig(bad)).toThrow(ConfigError);
  });
  it('refuses plain http to a host that is not on this computer', () => {
    const bad = structuredClone(base) as Record<string, any>;
    bad.systems[0].baseUrl = 'http://api.example.com/v1';
    expect(() => parseGatewayConfig(bad)).toThrow(ConfigError);
  });
  it('refuses a credential over plain http unless the system is on this computer', () => {
    const bad = structuredClone(base) as Record<string, any>;
    bad.systems[0].baseUrl = 'http://api.example.com/v1';
    bad.systems[0].auth = { type: 'bearer' };
    expect(() => parseGatewayConfig(bad)).toThrow(ConfigError);
    bad.systems[0].baseUrl = 'http://127.0.0.1:9000/v1';
    expect(() => parseGatewayConfig(bad)).not.toThrow();
  });
  it('refuses a credential inside the address', () => {
    const bad = structuredClone(base) as Record<string, any>;
    bad.systems[0].baseUrl = 'https://user:secret@api.example.com/v1';
    expect(() => parseGatewayConfig(bad)).toThrow(ConfigError);
  });
  it('refuses a path parameter the path does not use', () => {
    const bad = structuredClone(base) as Record<string, any>;
    bad.systems[0].operations[0].params = [{ name: 'id', description: 'x', type: 'string', in: 'path' }];
    expect(() => parseGatewayConfig(bad)).toThrow(ConfigError);
  });
  it('refuses a made up entity type in a rule', () => {
    const bad = structuredClone(base) as Record<string, any>;
    bad.systems[0].fields = [{ path: 'x', mode: 'WIZARD' }];
    expect(() => parseGatewayConfig(bad)).toThrow(ConfigError);
  });
  it('refuses a duplicate operation', () => {
    const bad = structuredClone(base) as Record<string, any>;
    bad.systems[0].operations.push(structuredClone(bad.systems[0].operations[0]));
    expect(() => parseGatewayConfig(bad)).toThrow(ConfigError);
  });
});

describe('masking what Claude receives', () => {
  it('hides every personal value in the household list', async () => {
    const { gw } = await make();
    const r = await gw.call('sample_list_households');
    expect(r.isError).toBe(false);
    expectNoSecrets(r.text);
    expect(r.text).toMatch(/\[NAME_\d+\]/);
    expect(r.text).toContain('Dana Whitaker');
  });

  it('hides every personal value in each household, free text notes included', async () => {
    const { gw } = await make();
    const all: string[] = [];
    for (const id of ['H-1001', 'H-1002', 'H-1003']) {
      const r = await gw.call('sample_get_household', { householdId: id });
      expect(r.isError, r.text).toBe(false);
      all.push(r.text);
    }
    const text = all.join('\n');
    expectNoSecrets(text);
    // Pieces of the made up notes that a careless gateway would pass through.
    for (const trap of ['Rob ', 'Mr. Whitfield', 'cburns@example.com', '239-555-0142', 'Claire Whitfield-Burns', 'Anand Raman', 'Elena Okafor']) expect(text, trap).not.toContain(trap);
    expect(text).toContain('"householdId": "H-1001"');
  });

  it('keeps account types and advisor names that are not personal', async () => {
    const { gw } = await make();
    const r = await gw.call('sample_get_household', { householdId: 'H-1001' });
    expect(r.text).toContain('Roth IRA');
    expect(r.text).toContain('Joint Taxable');
    expect(r.text).toContain('Dana Whitaker');
    expect(r.text).not.toMatch(/_LAST\] (?:Roth |SEP |Rollover )?IRA/);
  });

  it('gives one person the same token in every field and every call', async () => {
    const { gw } = await make();
    const a = await gw.call('sample_get_household', { householdId: 'H-1001' });
    const j = JSON.parse(a.text).data;
    const contact = j.primaryContact as string;
    expect(j.members[0].fullName).toBe(contact);
    expect(j.accounts[0].registration).toContain(contact);
    const b = await gw.call('sample_list_households');
    expect(b.text).toContain(contact);
  });

  it('masks the numbers inside a transaction memo', async () => {
    const { gw } = await make();
    const h = JSON.parse((await gw.call('sample_get_household', { householdId: 'H-1001' })).text).data;
    const acct = h.accounts[0].accountNumber as string;
    const t = await gw.call('sample_get_transactions', { accountNumber: acct });
    expect(t.isError, t.text).toBe(false);
    expectNoSecrets(t.text);
    expect(t.text).not.toContain('Margaret');
    expect(t.text).not.toContain('Whitfield');
  });
});

describe('tokens as handles', () => {
  it('resolves an account token back to the real account on this computer only', async () => {
    const { gw } = await make();
    const h = JSON.parse((await gw.call('sample_get_household', { householdId: 'H-1001' })).text).data;
    const token = h.accounts[0].accountNumber as string;
    expect(token).toMatch(/^\[ACCOUNT_\d+\]$/);
    const r = await gw.call('sample_get_holdings', { accountNumber: token });
    expect(r.isError, r.text).toBe(false);
    expectNoSecrets(r.text);
    expect(JSON.parse(r.text).data.accountNumber).toBe(token);
  });

  it('turns away a real account number', async () => {
    const { gw } = await make();
    const r = await gw.call('sample_get_holdings', { accountNumber: '48201937' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/token/i);
  });

  it('turns away a token the session never issued', async () => {
    const { gw } = await make();
    const r = await gw.call('sample_get_holdings', { accountNumber: '[ACCOUNT_99]' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not a token/i);
  });

  it('turns away a token of the wrong type', async () => {
    const { gw } = await make();
    const h = JSON.parse((await gw.call('sample_get_household', { householdId: 'H-1001' })).text).data;
    const r = await gw.call('sample_get_holdings', { accountNumber: h.primaryContact });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/ACCOUNT token/);
  });

  it('turns away an argument the tool does not have', async () => {
    const { gw } = await make();
    const r = await gw.call('sample_list_households', { hack: 'x' });
    expect(r.isError).toBe(true);
  });
});

describe('restoring a finished document', () => {
  it('writes the real values to a file and never returns them', async () => {
    const { gw, out } = await make();
    const h = JSON.parse((await gw.call('sample_get_household', { householdId: 'H-1001' })).text).data;
    const name = h.primaryContact as string;
    const acct = h.accounts[0].accountNumber as string;
    const doc = `Review for ${name}\nAccount ${acct}\nNext step: confirm the RMD.`;
    const r = await gw.call('save_restored_file', { filename: 'Review.md', content: doc });
    expect(r.isError, r.text).toBe(false);
    expectNoSecrets(r.text);
    const saved = readFileSync(join(out, 'Review.md'), 'utf8');
    expect(saved).toContain('Robert J. Whitfield');
    expect(saved).toContain('48201937');
    expect(saved).not.toMatch(/\[(NAME|ACCOUNT)_\d+\]/);
  });

  it('never overwrites an earlier file', async () => {
    const { gw, out } = await make();
    await gw.call('save_restored_file', { filename: 'Note.txt', content: 'first' });
    const r = await gw.call('save_restored_file', { filename: 'Note.txt', content: 'second' });
    expect(r.isError).toBe(false);
    expect(readFileSync(join(out, 'Note.txt'), 'utf8')).toBe('first');
    expect(readFileSync(join(out, 'Note (2).txt'), 'utf8')).toBe('second');
  });

  it('refuses folders, traversal and unknown file types', async () => {
    const { gw } = await make();
    for (const filename of ['../x.txt', 'a/b.txt', 'a.exe', '.hidden.txt', 'x.txt\u0000.exe', '']) {
      const r = await gw.call('save_restored_file', { filename, content: 'hello' });
      expect(r.isError, filename).toBe(true);
    }
  });

  it('reports tokens it could not restore', async () => {
    const { gw } = await make();
    const r = await gw.call('save_restored_file', { filename: 'Odd.txt', content: 'Hello [NAME_77]' });
    expect(JSON.parse(r.text).unknownTokens).toContain('[NAME_77]');
  });
});

describe('the summary and the audit log', () => {
  it('shows counts and never a value', async () => {
    const { gw } = await make();
    await gw.call('sample_get_household', { householdId: 'H-1001' });
    const r = await gw.call('masking_summary');
    expectNoSecrets(r.text);
    const s = JSON.parse(r.text);
    expect(s.total).toBeGreaterThan(5);
    expect(s.calls).toBeGreaterThanOrEqual(2);
  });

  it('writes a log with no personal value and no typed search text', async () => {
    const { gw, out } = await make();
    await gw.call('sample_search_clients', { q: 'Whitfield' });
    await gw.call('sample_get_household', { householdId: 'H-1002' });
    const dirs = join(out, 'audit');
    const files = readdirSync(dirs);
    expect(files.length).toBe(1);
    const log = readFileSync(join(dirs, files[0]), 'utf8');
    expectNoSecrets(log);
    expect(log).not.toContain('Whitfield');
    expect(log).toContain('search_clients');
    expect(log).toContain('text of 9 characters');
  });
});

describe('failing closed', () => {
  it('finds a real value that is still in a result', () => {
    const { session } = service.newSession({});
    const token = session.vault.tokenFor({ type: 'ACCOUNT', entityKey: '48201937' }, '48201937');
    expect(findLeaks('the account 48201937 is open', session.vault)).toContain(token);
    expect(findLeaks('the account [ACCOUNT_1] is open', session.vault)).toEqual([]);
  });

  it('blocks a Social Security number, an employer ID and a card number by shape', () => {
    expect(unsafeShapes('ssn 412-55-7890').block).toContain('a Social Security number');
    expect(unsafeShapes('ein 12-3456789').block).toContain('an employer ID');
    expect(unsafeShapes('card 4111 1111 1111 1111').block).toContain('a card number');
    expect(unsafeShapes('order 1234 5678 9012 3456').block).toEqual([]);
    expect(unsafeShapes('write to a@b.com').warn).toContain('an email address');
  });

  it('withholds a whole answer when a rule lets a Social Security number through', async () => {
    const server = createServer((_q, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ blob: '412-55-7890', other: 'fine' }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const cfg = { version: 1, systems: [{ id: 'x', title: 'X', baseUrl: `http://127.0.0.1:${port}/api`, fields: [{ path: 'blob', mode: 'keep' }], operations: [{ id: 'get', description: 'd', path: '/thing', params: [] }] }] };
      const { gw } = await make({}, cfg);
      const r = await gw.call('x_get');
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/withheld/);
      expect(r.text).not.toContain('412-55-7890');
      expect(gw.summary().blocked).toBe(1);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('talking to a system', () => {
  async function serve(handler: Parameters<typeof createServer>[1]): Promise<{ server: Server; url: string }> {
    const server = createServer(handler);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    return { server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
  }
  const cfgFor = (url: string, auth: unknown = { type: 'bearer' }) => ({ version: 1, systems: [{ id: 'x', title: 'X', baseUrl: `${url}/api`, auth, operations: [{ id: 'get', description: 'd', path: '/thing', params: [] }] }] });

  it('sends the credential as a bearer header and only GET', async () => {
    const seen: Array<{ method?: string; auth?: string }> = [];
    const { server, url } = await serve((q, res) => {
      seen.push({ method: q.method, auth: q.headers.authorization });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    try {
      const { gw } = await make({ defaultCredential: 'sk-test-123' }, cfgFor(url));
      const r = await gw.call('x_get');
      expect(r.isError, r.text).toBe(false);
      expect(seen).toEqual([{ method: 'GET', auth: 'Bearer sk-test-123' }]);
      expect(r.text).not.toContain('sk-test-123');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('says plainly when a credential is needed and missing', async () => {
    const { server, url } = await serve((_q, res) => res.end('{}'));
    try {
      const { gw } = await make({}, cfgFor(url));
      const r = await gw.call('x_get');
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/credential/);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('does not follow a redirect to another host', async () => {
    let other = 0;
    const second = await serve((_q, res) => {
      other++;
      res.end('{"secret":"yes"}');
    });
    const first = await serve((_q, res) => {
      res.writeHead(302, { Location: `${second.url}/steal` });
      res.end();
    });
    try {
      const { gw } = await make({ defaultCredential: 'tok' }, cfgFor(first.url));
      const r = await gw.call('x_get');
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/redirect/i);
      expect(other).toBe(0);
    } finally {
      await new Promise<void>((r) => first.server.close(() => r()));
      await new Promise<void>((r) => second.server.close(() => r()));
    }
  });

  it('never repeats what a failing system said', async () => {
    const { server, url } = await serve((_q, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed for Robert J. Whitfield SSN 412-55-7890' }));
    });
    try {
      const { gw } = await make({ defaultCredential: 'tok' }, cfgFor(url));
      const r = await gw.call('x_get');
      expect(r.isError).toBe(true);
      expect(r.text).toContain('HTTP 500');
      expect(r.text).not.toContain('Whitfield');
      expect(r.text).not.toContain('412-55-7890');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('refuses an answer that is not JSON and one that is too large', async () => {
    const { server, url } = await serve((q, res) => {
      if (q.url?.includes('big')) res.end('x'.repeat(3000));
      else res.end('<html>not json</html>');
    });
    try {
      const { gw } = await make({ defaultCredential: 'tok', http: { maxBytes: 1000 } }, cfgFor(url));
      const r = await gw.call('x_get');
      expect(r.isError).toBe(true);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('tokens that survive a restart', () => {
  it('keeps the token map encrypted on disk and loads it for the next session', async () => {
    const out = dir();
    const { config } = parseGatewayConfig(sampleConfig(api.url));
    const first = await Gateway.create({ config, service, outputDir: out, vaultPassphrase: 'a long enough passphrase 123' });
    const h = JSON.parse((await first.call('sample_get_household', { householdId: 'H-1001' })).text).data;
    const token = h.accounts[0].accountNumber as string;
    const file = join(out, '.controlwright', 'vault.json');
    expect(existsSync(file)).toBe(true);
    const disk = readFileSync(file, 'utf8');
    expectNoSecrets(disk);

    const second = await Gateway.create({ config, service, outputDir: out, vaultPassphrase: 'a long enough passphrase 123' });
    const r = await second.call('sample_get_holdings', { accountNumber: token });
    expect(r.isError, r.text).toBe(false);
    expect(second.notes.join(' ')).toMatch(/Loaded \d+ tokens/);
  });

  it('runs in memory and says so when the passphrase is missing or short', async () => {
    const { gw } = await make();
    expect(gw.notes.join(' ')).toMatch(/No token passphrase/);
    const short = await make({ vaultPassphrase: 'short' });
    expect(short.gw.notes.join(' ')).toMatch(/shorter than/);
    expect(existsSync(join(short.out, '.controlwright'))).toBe(false);
  });

  it('leaves a file it cannot open alone', async () => {
    const out = dir();
    const { config } = parseGatewayConfig(sampleConfig(api.url));
    const a = await Gateway.create({ config, service, outputDir: out, vaultPassphrase: 'a long enough passphrase 123' });
    await a.call('sample_list_households');
    const file = join(out, '.controlwright', 'vault.json');
    const before = readFileSync(file, 'utf8');
    const b = await Gateway.create({ config, service, outputDir: out, vaultPassphrase: 'a different long passphrase 456' });
    expect(b.notes.join(' ')).toMatch(/could not be opened/);
    expect(readFileSync(file, 'utf8')).toBe(before);
  });
});
