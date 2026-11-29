import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';

async function mask(text: string): Promise<{ s: Session; out: string }> {
  const s = new Session();
  return { s, out: (await s.scrubText(text)).text };
}

describe('name memory links a lone surname to the person found earlier', () => {
  it('gives "Mr. Hendricks" the same person as "Robert J. Hendricks"', async () => {
    const { s, out } = await mask('Robert J. Hendricks called today. Dear Mr. Hendricks, thanks for the update.');
    expect(out).toBe('[NAME_1] called today. Dear Mr. [NAME_1_LAST], thanks for the update.');
    expect(s.restore(out).text).toBe('Robert J. Hendricks called today. Dear Mr. Hendricks, thanks for the update.');
  });

  it('works when the surname comes first and when it is a woman with a title', async () => {
    const a = await mask('Dear Mr. Hendricks, thanks. Robert J. Hendricks will call.');
    expect(a.out).toBe('Dear Mr. [NAME_1_LAST], thanks. [NAME_1] will call.');
    const b = await mask('Spoke with Janet Moreau about her IRA. Ms. Moreau signed.');
    expect(b.out).toBe('Spoke with [NAME_1] about her IRA. Ms. [NAME_1_LAST] signed.');
  });

  it('keeps a first name and a surname on the same person', async () => {
    const { out } = await mask('Met with Robert J. Hendricks on Monday. Later Hendricks asked about his IRA and Robert wants to move it.');
    expect(out).toBe('Met with [NAME_1] on Monday. Later [NAME_1_LAST] asked about his IRA and [NAME_1_FIRST] wants to move it.');
  });

  it('does not link when two different people share the surname', async () => {
    const { out } = await mask('Robert Hendricks and Mary Hendricks signed. Dear Mr. Hendricks, thanks.');
    expect(out).not.toContain('[NAME_1_LAST]');
    expect(out).not.toContain('[NAME_2_LAST]');
    // Both full names and the lone surname are still masked.
    expect(out).not.toMatch(/Hendricks|Robert|Mary/);
  });

  it('keeps a different person separate', async () => {
    const { out } = await mask('Robert J. Hendricks met Dr. Okafor. Dear Mr. Hendricks, Dr. Okafor will call.');
    expect(out).toContain('[NAME_1]');
    expect(out).toContain('[NAME_1_LAST]');
    expect(out).toContain('[NAME_2]');
    expect(out).not.toContain('Okafor');
  });

  it('masks nothing more than before, it only changes the numbers', async () => {
    const { out } = await mask('Robert J. Hendricks called today. Dear Mr. Hendricks, thanks for the update.');
    expect(out.replace(/\[[A-Z_0-9]+\]/g, 'X')).toBe('X called today. Dear Mr. X, thanks for the update.');
  });

  it('keeps the number from an earlier paste for the full name, and links the surname in the later text', async () => {
    const s = new Session();
    const a = (await s.scrubText('Robert J. Hendricks called.')).text;
    const b = (await s.scrubText('Robert J. Hendricks called again. Dear Mr. Hendricks, thanks.')).text;
    expect(a).toBe('[NAME_1] called.');
    expect(b).toBe('[NAME_1] called again. Dear Mr. [NAME_1_LAST], thanks.');
  });
});
