import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Reading scans must never reach the network. This runs the real command line in a separate process with a preload that
 * records and refuses every connection, DNS lookup and fetch, including the ones made by the reader's worker threads.
 */
describe('reading scans stays on this computer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cwr-off-'));
  const guard = resolve('tests/helpers/net-guard.cjs');
  const runner = resolve('tests/helpers/offline-run.ts');
  it.each([['scan.png'], ['scan-1bit.pdf'], ['mixed.pdf']])('%s is read with no network call', (name) => {
    const log = join(dir, `${name}.net.log`);
    const out = join(dir, `${name}.txt`);
    const r = spawnSync(process.execPath, ['--import', 'tsx', runner, 'scrub', resolve('tests/fixtures/ocr', name), '--no-model', '--out', out, '--vault', join(dir, `${name}.cwvault`)], {
      env: { ...process.env, NODE_OPTIONS: `--require ${guard}`, CW_NET_LOG: log, CW_PASSPHRASE: 'key file passphrase here' },
      encoding: 'utf8',
      timeout: 120000,
    });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('[SSN_1]');
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('');
  }, 150000);
});
