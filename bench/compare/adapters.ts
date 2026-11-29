import { existsSync, readFileSync } from 'node:fs';
import { Session, type ProfileId } from '../../src/core/index.js';
import type { NameModel } from '../../src/model/index.js';

/**
 * A tool under test. It gets the text of one document and gives back masked text, then gets the masked text back
 * (standing in for the AI's reply) and must give back the original. Each document runs in a fresh session.
 */
export interface Adapter {
  name: string;
  run(doc: { name: string; text: string }): Promise<{ masked: string; restored: string }>;
  close?(): Promise<void>;
}

export function controlwright(label: string, opts: { model: NameModel | null; roster?: string; profiles?: ProfileId[] }): Adapter {
  return {
    name: label,
    async run(doc) {
      const s = new Session();
      if (opts.roster) s.setRoster(opts.roster);
      if (opts.model) s.detectors = [opts.model];
      if (opts.profiles?.length) s.settings.profiles = opts.profiles;
      const out = await s.scrubText(doc.text);
      return { masked: out.text, restored: s.restore(out.text).text };
    },
  };
}

/**
 * PrivacyScrubber, through its published MCP tools (sanitize_text, reveal_text) and nothing else. This reads no
 * code and no pattern data from the package, it only uses the tools the way its documentation says.
 *
 * It is off unless CW_COMPARE_PS points at the installed package folder. Read the license in that folder first:
 * it limits use inside commercial organizations and bars reverse engineering.
 */
export async function privacyScrubber(dir: string, profile = 'General'): Promise<Adapter> {
  const entry = `${dir}/index.js`;
  if (!existsSync(entry)) throw new Error(`No PrivacyScrubber package at ${dir}`);
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const text = (r: unknown): string => {
    const c = (r as { content?: { type: string; text?: string }[] }).content ?? [];
    return c.map((x) => x.text ?? '').join('');
  };
  let client: InstanceType<typeof Client> | null = null;
  let transport: InstanceType<typeof StdioClientTransport> | null = null;
  const start = async () => {
    transport = new StdioClientTransport({ command: process.execPath, args: [entry], env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' } });
    client = new Client({ name: 'compare-harness', version: '1.0.0' });
    await client.connect(transport);
  };
  return {
    name: `PrivacyScrubber ${profile} (MCP free tier)`,
    async run(doc) {
      // A new server process per document gives each one its own token map, like a fresh browser session.
      await start();
      try {
        const masked = text(await client!.callTool({ name: 'sanitize_text', arguments: { text: doc.text, profile } }));
        const restored = text(await client!.callTool({ name: 'reveal_text', arguments: { text: masked } }));
        return { masked, restored };
      } finally {
        await client?.close();
        client = null;
        transport = null;
      }
    },
    async close() {
      await client?.close();
    },
  };
}

export function readPack(dir: string): { name: string; raw: string }[] {
  return readdirSyncSorted(dir).map((f) => ({ name: f, raw: readFileSync(`${dir}/${f}`, 'utf8') }));
}

import { readdirSync } from 'node:fs';
function readdirSyncSorted(dir: string): string[] {
  return readdirSync(dir)
    .filter((f) => /^\d+_.*\.txt$/.test(f))
    .sort();
}
