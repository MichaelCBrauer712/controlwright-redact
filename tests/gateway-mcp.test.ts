import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RedactService } from '../src/server/service.js';
import { Gateway } from '../src/gateway/gateway.js';
import { parseGatewayConfig } from '../src/gateway/config.js';
import { createMcpServer } from '../src/gateway/mcp.js';
import { setting } from '../src/gateway/main.js';
import { sampleConfig, sampleSecrets, startSampleApi } from '../src/gateway/sample.js';

let api: Awaited<ReturnType<typeof startSampleApi>>;
let service: RedactService;
let client: Client;
let out: string;

beforeAll(async () => {
  api = await startSampleApi();
  service = new RedactService({ threads: 0 });
  out = mkdtempSync(join(tmpdir(), 'cw-mcp-'));
  const { config } = parseGatewayConfig(sampleConfig(api.url));
  const gw = await Gateway.create({ config, service, outputDir: out });
  const server = createMcpServer(gw, 'test', 'Sample note.');
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterAll(async () => {
  await client.close();
  await api.close();
  await service.shutdown();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Array<{ type: string; text: string }>).map((c) => c.text).join('\n');
  return { text, isError: r.isError === true };
}

describe('the MCP server', () => {
  it('lists the read tools, the save tool and the summary', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(['masking_summary', 'sample_get_holdings', 'sample_get_household', 'sample_get_transactions', 'sample_list_households', 'sample_search_clients', 'save_restored_file']);
  });

  it('marks every read tool as read only and the save tool as not read only', async () => {
    const { tools } = await client.listTools();
    for (const t of tools) {
      if (t.name === 'save_restored_file') expect(t.annotations?.readOnlyHint).toBe(false);
      else expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
    }
  });

  it('describes tokens in the server instructions', () => {
    const text = client.getInstructions() ?? '';
    expect(text).toMatch(/tokens/);
    expect(text).toMatch(/save_restored_file/);
    expect(text).toContain('Sample note.');
  });

  it('gives Claude no personal value through any tool', async () => {
    const seen: string[] = [];
    seen.push((await call('sample_list_households')).text);
    const h = await call('sample_get_household', { householdId: 'H-1001' });
    seen.push(h.text);
    const acct = JSON.parse(h.text).data.accounts[0].accountNumber as string;
    seen.push((await call('sample_get_holdings', { accountNumber: acct })).text);
    seen.push((await call('sample_get_transactions', { accountNumber: acct, since: '2026-01-01' })).text);
    seen.push((await call('sample_search_clients', { q: 'Okafor' })).text);
    seen.push((await call('masking_summary')).text);
    const all = seen.join('\n');
    for (const s of sampleSecrets()) expect(all, `leaked ${s}`).not.toContain(s);
  });

  it('puts the real values in a saved file and not in the reply', async () => {
    const h = await call('sample_get_household', { householdId: 'H-1003' });
    const name = JSON.parse(h.text).data.primaryContact as string;
    const r = await call('save_restored_file', { filename: 'Client review.md', content: `Prepared for ${name}.` });
    expect(r.isError).toBe(false);
    expect(r.text).not.toContain('Okafor');
    expect(readFileSync(join(out, 'Client review.md'), 'utf8')).toContain('Samuel Okafor');
  });

  it('rejects a wrong type of argument before the gateway runs', async () => {
    const r = await client.callTool({ name: 'sample_get_household', arguments: { householdId: 42 } }).catch((e) => ({ isError: true, content: [{ type: 'text', text: String(e) }] }));
    expect(r.isError).toBe(true);
  });

  it('turns an unknown account token into a plain error', async () => {
    const r = await call('sample_get_holdings', { accountNumber: '[ACCOUNT_404]' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not a token/);
  });
});

describe('settings from the host', () => {
  it('treats an empty value or an unfilled placeholder as not set', () => {
    const env = { A: '', B: '   ', C: '${user_config.api_token}', D: 'real value ', E: '${HOME}/x' } as NodeJS.ProcessEnv;
    expect(setting(env, 'A')).toBeUndefined();
    expect(setting(env, 'B')).toBeUndefined();
    expect(setting(env, 'C')).toBeUndefined();
    expect(setting(env, 'D')).toBe('real value');
    expect(setting(env, 'E')).toBe('${HOME}/x');
    expect(setting(env, 'MISSING')).toBeUndefined();
  });
});
