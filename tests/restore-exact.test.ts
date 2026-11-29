import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';

/** Restore must give back exactly what was written, and never the wrong person. */
describe('restore after a client list match', () => {
  it('treats "Surname, First and First" as two people with their own tokens', async () => {
    const s = new Session();
    s.setRoster('Whitcomb, Marcus and Dana\nRaghunathan, Priya and Arun');
    const text = 'Client: Marcus Whitcomb and Dana Whitcomb. Dana called, then Marcus. Priya and Arun Raghunathan are next.';
    const out = await s.scrubText(text);
    expect(out.text).not.toMatch(/Marcus|Dana|Whitcomb|Priya|Arun|Raghunathan/);
    const tokens = [...out.text.matchAll(/\[NAME_(\d+)/g)].map((m) => m[1]);
    expect(new Set(tokens).size).toBeGreaterThanOrEqual(4);
    expect(s.restore(out.text).text).toBe(text);
  });

  it('keeps a nickname and a given name apart so each comes back as written', async () => {
    const s = new Session();
    s.setRoster('Almeida, Beatriz (Bea)');
    const text = 'Beatriz Almeida phoned. Bea wants the form. Send Beatriz a copy, and tell Bea thanks.';
    const out = await s.scrubText(text);
    expect(out.text).not.toMatch(/Bea|Almeida/);
    expect(s.restore(out.text).text).toBe(text);
    // Same person, so the number is the same, only the variant differs.
    const nums = new Set([...out.text.matchAll(/\[NAME_(\d+)/g)].map((m) => m[1]));
    expect(nums.size).toBe(1);
  });

  it('restores a lowercase mention in lowercase and a capitalized one in capitals', async () => {
    const s = new Session();
    s.setRoster('Janet Moreau');
    const text = 'janet moreau called. Janet Moreau left a note.';
    const out = await s.scrubText(text);
    expect(s.restore(out.text).text).toBe(text);
  });

  it('keeps variant tokens through the vault file', async () => {
    const s = new Session();
    s.setRoster('Almeida, Beatriz (Bea)');
    const out = await s.scrubText('Bea and Beatriz');
    const blob = await s.vault.encrypt('correct horse battery staple', 1000);
    const { Vault } = await import('../src/core/index.js');
    const back = await Vault.decrypt(blob, 'correct horse battery staple');
    expect(back.restore(out.text).text).toBe('Bea and Beatriz');
  });
});
