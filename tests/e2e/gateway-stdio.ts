/**
 * Runs the packaged .mcpb the way Claude desktop does: unpacked into a folder, started as a program that speaks MCP over
 * standard input and output. A real MCP client talks to it. Nothing here uses the source code of the gateway.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import JSZip from 'jszip';
import { sampleSecrets } from '../../src/gateway/sample.js';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const file = `dist/controlwright-gateway-${pkg.version}.mcpb`;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
  if (!ok) failed++;
}

const root = mkdtempSync(join(tmpdir(), 'cw-mcpb-'));
const zip = await JSZip.loadAsync(readFileSync(file));
for (const [name, entry] of Object.entries(zip.files)) {
  if (entry.dir) continue;
  const target = join(root, name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, await entry.async('nodebuffer'));
}
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as { version: string; server: { entry_point: string; mcp_config: { args: string[]; env: Record<string, string> } } };
check('manifest version matches the package', manifest.version === pkg.version);
check('entry point is in the package', existsSync(join(root, manifest.server.entry_point)));
check('name model is in the package', existsSync(join(root, 'server', 'name-model.cwnm')));
check('license notices are in the package', existsSync(join(root, 'THIRD_PARTY_LICENSES.txt')));

const out = mkdtempSync(join(tmpdir(), 'cw-mcpb-out-'));
const secrets = sampleSecrets();
const PASS = 'a long enough passphrase 123';

async function session<T>(fn: (c: Client) => Promise<T>, env: Record<string, string> = {}): Promise<{ result: T; stderr: string }> {
  let stderr = '';
  // Host style settings: the placeholders Claude desktop would fill in, some left empty on purpose.
  const settings: Record<string, string> = { CW_GATEWAY_CONFIG: '', CW_GATEWAY_TOKEN: '${user_config.api_token}', CW_GATEWAY_OUTPUT: out, CW_GATEWAY_PASSPHRASE: PASS, CW_GATEWAY_CLIENTS: '', CW_RULES_FILE: '', CW_RULES_PASSPHRASE: '', ...env };
  const transport = new StdioClientTransport({ command: 'node', args: [join(root, manifest.server.entry_point)], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...settings }, stderr: 'pipe' });
  transport.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
  const client = new Client({ name: 'e2e', version: '1' });
  await client.connect(transport);
  try {
    return { result: await fn(client), stderr };
  } finally {
    await client.close();
  }
}

const text = (r: object) => ((r as { content?: Array<{ text: string }> }).content ?? []).map((c) => c.text).join('\n');

const first = await session(async (c) => {
  const tools = (await c.listTools()).tools.map((t) => t.name);
  const seen: string[] = [];
  const list = await c.callTool({ name: 'sample_list_households', arguments: {} });
  seen.push(text(list));
  const hh = await c.callTool({ name: 'sample_get_household', arguments: { householdId: 'H-1001' } });
  seen.push(text(hh));
  const data = JSON.parse(text(hh)).data;
  const token = data.accounts[0].accountNumber as string;
  const holdings = await c.callTool({ name: 'sample_get_holdings', arguments: { accountNumber: token } });
  seen.push(text(holdings));
  const bad = await c.callTool({ name: 'sample_get_holdings', arguments: { accountNumber: '48201937' } });
  const save = await c.callTool({ name: 'save_restored_file', arguments: { filename: 'Review.md', content: `Review for ${data.primaryContact}, account ${token}.` } });
  seen.push(text(save));
  seen.push(text(await c.callTool({ name: 'masking_summary', arguments: {} })));
  return { tools, seen: seen.join('\n'), token, listError: list.isError, holdingsError: holdings.isError, badError: bad.isError, saveError: save.isError, instructions: c.getInstructions() ?? '' };
});
check('the program starts from the unpacked package', first.result.tools.length === 7, JSON.stringify(first.result.tools));
check('it says it is ready on standard error', /ready/.test(first.stderr), first.stderr.slice(0, 300));
check('it used the sample system and said so', /sample system/.test(first.stderr));
check('the name model was found', !/name model file was not found/.test(first.stderr));
check('an empty setting and an unfilled placeholder count as not set', !/Cannot find/.test(first.stderr), first.stderr);
check('reading works', first.result.listError !== true && first.result.holdingsError !== true);
check('a real account number is refused', first.result.badError === true);
check('no personal value reached the client', !secrets.some((s) => first.result.seen.includes(s)), secrets.filter((s) => first.result.seen.includes(s)).join(', '));
check('the save tool worked', first.result.saveError !== true);
check('the instructions mention the sample system', /sample system/.test(first.result.instructions));
const saved = readFileSync(join(out, 'Review.md'), 'utf8');
check('the saved file holds the real values', saved.includes('Robert J. Whitfield') && saved.includes('48201937'), saved);

const audit = readdirSync(join(out, 'audit'));
const log = readFileSync(join(out, 'audit', audit[0]), 'utf8');
check('the audit log has entries and no personal value', log.includes('get_household') && !secrets.some((s) => log.includes(s)));
check('the token file on disk is encrypted', existsSync(join(out, '.controlwright', 'vault.json')) && !secrets.some((s) => readFileSync(join(out, '.controlwright', 'vault.json'), 'utf8').includes(s)));

// A second start with the same passphrase knows the tokens from the first.
const second = await session(async (c) => {
  const r = await c.callTool({ name: 'sample_get_holdings', arguments: { accountNumber: first.result.token } });
  return { error: r.isError === true, text: text(r) };
});
check('tokens still work after a restart', !second.result.error, second.result.text.slice(0, 200));
check('it said it loaded the tokens', /Loaded \d+ tokens/.test(second.stderr), second.stderr);

// A configuration file that does not exist stops the program with a plain message.
let startFailed = false;
let msg = '';
try {
  await session(async () => 1, { CW_GATEWAY_CONFIG: join(root, 'missing.json') });
} catch (e) {
  startFailed = true;
  msg = String(e);
}
check('a missing configuration file stops it cleanly', startFailed, msg);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll gateway checks passed');
process.exit(failed ? 1 : 0);
