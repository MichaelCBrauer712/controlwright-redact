import { describe, expect, it } from 'vitest';
import { seal, unseal } from '../src/extension/seal.js';

const LIST = 'Robert J. Hendricks | Bob\nHendricks Family Trust\nACCOUNT: 8841-2290';

describe('sealed client list', () => {
  it('opens with the same passphrase', async () => {
    const blob = await seal(LIST, 'a-long-passphrase', 1000);
    expect(await unseal(blob, 'a-long-passphrase')).toBe(LIST);
  });

  it('does not contain the text it protects', async () => {
    const blob = await seal(LIST, 'a-long-passphrase', 1000);
    expect(blob).not.toContain('Hendricks');
    expect(blob).not.toContain('8841');
    expect(JSON.parse(blob).format).toBe('controlwright-redact-sealed');
  });

  it('refuses a wrong passphrase', async () => {
    const blob = await seal(LIST, 'a-long-passphrase', 1000);
    await expect(unseal(blob, 'another-passphrase')).rejects.toThrow('Wrong passphrase.');
  });

  it('refuses a blob that was changed', async () => {
    const j = JSON.parse(await seal(LIST, 'a-long-passphrase', 1000));
    const bytes = Buffer.from(j.data, 'base64');
    bytes[0] ^= 1;
    j.data = bytes.toString('base64');
    await expect(unseal(JSON.stringify(j), 'a-long-passphrase')).rejects.toThrow('Wrong passphrase.');
  });

  it('uses a fresh salt and nonce every time', async () => {
    const a = JSON.parse(await seal(LIST, 'a-long-passphrase', 1000));
    const b = JSON.parse(await seal(LIST, 'a-long-passphrase', 1000));
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.data).not.toBe(b.data);
  });

  it('refuses something that is not a sealed list', async () => {
    await expect(unseal(JSON.stringify({ format: 'other' }), 'a-long-passphrase')).rejects.toThrow('not in a format');
  });

  it('keeps accented and long text intact', async () => {
    const text = `José Müller | José\n${'x'.repeat(5000)}`;
    expect(await unseal(await seal(text, 'a-long-passphrase', 1000), 'a-long-passphrase')).toBe(text);
  });
});
