import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Session, buildReceipt, receiptText, sha256Hex, verifyReceipt } from '../src/core/index.js';
import { main } from '../src/server/cli.js';

const text = 'Call Robert Hendricks about SSN 214-33-8870 and email robert@example.org.';

describe('sha256Hex', () => {
  it('matches the published test values', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});

describe('audit receipt', () => {
  it('holds counts, settings and fingerprints and none of the values', async () => {
    const s = new Session();
    s.setRoster('Robert Hendricks');
    s.settings.profiles = ['advisor'];
    const res = await s.scrubText(text);
    const rec = await s.receipt({ kind: 'text', input: text, output: res.text, counts: res.counts, appVersion: '9.9.9', leftovers: res.leftovers.length });
    const json = JSON.stringify(rec);
    expect(json).not.toMatch(/Hendricks|214-33-8870|robert@example/);
    expect(rec.masked.total).toBeGreaterThanOrEqual(3);
    expect(rec.masked.byType.SSN).toBe(1);
    expect(rec.settings.profiles).toEqual(['advisor']);
    expect(rec.settings.clientListEntries).toBe(1);
    expect(rec.settings.clientListSha256).toBe(await sha256Hex('Robert Hendricks'));
    expect(rec.input.sha256).toBe(await sha256Hex(text));
    expect(rec.output.sha256).toBe(await sha256Hex(res.text));
    expect(rec.app.version).toBe('9.9.9');
    expect(receiptText(rec)).toContain(rec.digest);
  });
  it('shows a change, and keeps a typed label but never a file name', async () => {
    const rec = await buildReceipt({ kind: 'csv', input: 'a', output: 'b', counts: { SSN: 2 }, appVersion: '1', profiles: [], strict: false, maskAllDates: false, nameModel: true, clientListEntries: 0, label: '  Q4 review  ', now: new Date('2026-11-28T12:00:00Z') });
    expect(rec.label).toBe('Q4 review');
    expect(rec.createdAt).toBe('2026-11-28T12:00:00.000Z');
    expect(await verifyReceipt(rec)).toBe(true);
    expect(await verifyReceipt({ ...rec, masked: { ...rec.masked, total: 1 } })).toBe(false);
    expect(await verifyReceipt(JSON.parse(JSON.stringify(rec)))).toBe(true);
    expect(await verifyReceipt({})).toBe(false);
    expect(rec.settings.clientListSha256).toBeNull();
  });
  it('is written next to the result by the command line with --receipt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cwr-receipt-'));
    const f = (n: string) => join(dir, n);
    process.env.CW_PASSPHRASE = 'key file passphrase here';
    writeFileSync(f('notes.txt'), text);
    const l = vi.spyOn(console, 'log').mockImplementation(() => {});
    const e = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await main(['scrub', f('notes.txt'), '--out', f('notes.out.txt'), '--no-model', '--receipt', '--label', 'test run']);
      expect(code).toBe(0);
    } finally {
      l.mockRestore();
      e.mockRestore();
    }
    expect(existsSync(f('notes.out.txt.receipt.json'))).toBe(true);
    const rec = JSON.parse(readFileSync(f('notes.out.txt.receipt.json'), 'utf8'));
    expect(await verifyReceipt(rec)).toBe(true);
    expect(rec.kind).toBe('text');
    expect(rec.label).toBe('test run');
    expect(rec.masked.byType.SSN).toBe(1);
    expect(JSON.stringify(rec)).not.toMatch(/214-33-8870|notes\.txt|notes\.out/);
  });
});
