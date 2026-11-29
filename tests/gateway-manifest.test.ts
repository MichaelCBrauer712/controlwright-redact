import { describe, expect, it } from 'vitest';
import { gatewayManifest } from '../scripts/gateway-manifest.js';

const m = gatewayManifest('1.2.3');

describe('the extension manifest', () => {
  it('has the fields Claude desktop requires', () => {
    expect(m.manifest_version).toBe('0.3');
    expect(m.name).toMatch(/^[a-z0-9-]+$/);
    expect(m.version).toBe('1.2.3');
    expect(m.description.length).toBeGreaterThan(20);
    expect(m.author.name).toBeTruthy();
    expect(m.server.type).toBe('node');
    expect(m.server.entry_point).toBe('server/gateway.mjs');
    expect(m.server.mcp_config.command).toBe('node');
    expect(m.server.mcp_config.args).toEqual(['${__dirname}/server/gateway.mjs']);
  });

  it('passes every setting to the program under the names it reads', () => {
    const env = m.server.mcp_config.env;
    expect(Object.keys(env).sort()).toEqual(['CW_GATEWAY_CLIENTS', 'CW_GATEWAY_CONFIG', 'CW_GATEWAY_OUTPUT', 'CW_GATEWAY_PASSPHRASE', 'CW_GATEWAY_TOKEN', 'CW_RULES_FILE', 'CW_RULES_PASSPHRASE']);
    for (const v of Object.values(env)) {
      const key = /^\$\{user_config\.([a-z_]+)\}$/.exec(v)?.[1];
      expect(key, v).toBeTruthy();
      expect(Object.keys(m.user_config)).toContain(key);
    }
  });

  it('marks every secret setting sensitive and asks for nothing that is required', () => {
    const cfg = m.user_config as Record<string, { type: string; sensitive?: boolean; required?: boolean; title: string; description: string }>;
    for (const k of ['api_token', 'vault_passphrase', 'rules_passphrase']) expect(cfg[k].sensitive, k).toBe(true);
    for (const [k, v] of Object.entries(cfg)) {
      expect(v.required, k).toBe(false);
      expect(['string', 'number', 'boolean', 'directory', 'file']).toContain(v.type);
      expect(v.title.length).toBeGreaterThan(3);
      expect(v.description.length).toBeGreaterThan(10);
    }
  });

  it('runs on the three desktop systems with a Node that Claude desktop ships', () => {
    expect(m.compatibility.platforms.sort()).toEqual(['darwin', 'linux', 'win32']);
    expect(m.compatibility.runtimes.node).toBe('>=20.0.0');
  });

  it('writes no dashes in the text people read', () => {
    const text = [m.display_name, m.description, m.long_description, ...Object.values(m.user_config).flatMap((u) => [u.title, u.description]), ...m.tools.map((t) => t.description)].join(' ');
    expect(text).not.toMatch(/[–—]| - /);
  });
});
