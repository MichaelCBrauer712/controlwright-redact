import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { openRules, type TeamRules } from '../core/index.js';
import { loadModelBytes, version, workerPath } from '../server/files.js';
import { RedactService } from '../server/service.js';
import { parseGatewayConfig, type GatewayConfig } from './config.js';
import { Gateway } from './gateway.js';
import { createMcpServer } from './mcp.js';
import { sampleConfig, startSampleApi } from './sample.js';

/**
 * Standard output belongs to the protocol. Everything meant for a person goes to standard error, which Claude desktop
 * keeps in its log for the extension.
 */
function say(msg: string): void {
  process.stderr.write(`${msg}\n`);
}

/** A setting from the environment. An empty value, or a placeholder the host never filled in, counts as not set. */
export function setting(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const v = env[name];
  if (v === undefined) return undefined;
  const t = v.trim();
  if (!t || /^\$\{[^}]*\}$/.test(t)) return undefined;
  return t;
}

function readText(file: string, what: string): string {
  if (!existsSync(file)) throw new Error(`Cannot find the ${what} at ${file}.`);
  return readFileSync(file, 'utf8');
}

export async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const configFile = setting(env, 'CW_GATEWAY_CONFIG');
  const outputDir = setting(env, 'CW_GATEWAY_OUTPUT') ?? join(homedir(), 'Documents', 'Controlwright Gateway');
  const token = setting(env, 'CW_GATEWAY_TOKEN');
  const passphrase = setting(env, 'CW_GATEWAY_PASSPHRASE');
  const clientFile = setting(env, 'CW_GATEWAY_CLIENTS');
  const rulesFile = setting(env, 'CW_RULES_FILE');
  const rulesPassphrase = setting(env, 'CW_RULES_PASSPHRASE');

  let rules: TeamRules | undefined;
  if (rulesFile) {
    if (!rulesPassphrase) throw new Error('A team rules file needs its passphrase.');
    const opened = await openRules(readText(rulesFile, 'team rules file'), rulesPassphrase);
    for (const w of opened.warnings) say(`Note: ${w}`);
    rules = opened.rules;
  }

  const modelBytes = loadModelBytes();
  if (!modelBytes) say('Note: the name model file was not found, so only rules and the client list find names.');
  const service = new RedactService({ modelBytes, workerFile: modelBytes ? workerPath() : undefined, threads: 1, rules });

  let sample: { close: () => Promise<void> } | null = null;
  let config: GatewayConfig;
  let extra = '';
  if (configFile) {
    let raw: unknown;
    try {
      raw = JSON.parse(readText(configFile, 'configuration file'));
    } catch (e) {
      throw new Error(e instanceof SyntaxError ? `The configuration file is not valid JSON: ${e.message}` : (e as Error).message);
    }
    const parsed = parseGatewayConfig(raw);
    for (const w of parsed.warnings) say(`Configuration note: ${w}`);
    config = parsed.config;
  } else {
    const api = await startSampleApi();
    sample = api;
    config = parseGatewayConfig(sampleConfig(api.url)).config;
    extra = 'This is the built in sample system. Every client in it is made up. It exists to show how masking works.';
    say('No configuration file was chosen, so the built in sample system with made up clients is running.');
  }

  const gateway = await Gateway.create({
    config,
    service,
    outputDir,
    credentials: undefined,
    defaultCredential: token,
    clientList: clientFile ? readText(clientFile, 'client list') : undefined,
    vaultPassphrase: passphrase,
    version: version(),
  });
  for (const n of gateway.notes) say(n);

  const server = createMcpServer(gateway, version(), extra);
  const transport = new StdioServerTransport();
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      await server.close();
    } catch {
      /* already closed */
    }
    if (sample) await sample.close().catch(() => undefined);
    await service.shutdown().catch(() => undefined);
    process.exit(0);
  };
  process.stdin.on('close', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  await server.connect(transport);
  say(`Controlwright masking gateway ${version()} is ready. ${gateway.tools.length} tools. Finished documents are saved in ${outputDir}.`);
}

const entry = process.argv[1] ?? '';
if (/gateway[\\/]main\.(ts|mjs|js)$|gateway\.mjs$/.test(entry)) {
  main().catch((e) => {
    say(`The masking gateway could not start: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
