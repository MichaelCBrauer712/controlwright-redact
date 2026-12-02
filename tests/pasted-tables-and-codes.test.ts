import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';

async function mask(text: string, opts: { profiles?: string[] } = {}): Promise<{ s: Session; out: string }> {
  const s = new Session();
  s.detectors = [];
  if (opts.profiles) s.settings.profiles = opts.profiles as any;
  return { s, out: (await s.scrubText(text)).text };
}

describe('pasted tables, access codes, tax PINs and labeled numbers', () => {
  it('masks the Name column of a pasted CSV even when no list knows the first name', async () => {
    const text = [
      '"Contact ID","Name","Phone","Stage"',
      '"C-1","Dovrak, Ignatius","239-555-0121","Prospect"',
      '"C-2","Tsosie, Maribel","480-555-0117","Client"',
      '"C-3","Marchetti, Giuseppe and Antonella","941-555-0166","Client"',
    ].join('\n');
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/Dovrak|Ignatius|Tsosie|Maribel|Marchetti|Giuseppe|Antonella/);
    expect(out).toContain('"Prospect"');
    expect(out).toContain('"Contact ID"');
    expect(s.restore(out).text).toBe(text);
  });

  it('masks split first name and last name columns, and a tab separated paste', async () => {
    const csv = 'First Name,Last Name,Phone\nIgnatius,Dovrak,239-555-0121\nMaribel,Tsosie,239-555-0122';
    const a = await mask(csv);
    expect(a.out).not.toMatch(/Ignatius|Dovrak|Maribel|Tsosie/);
    expect(a.s.restore(a.out).text).toBe(csv);
    const tsv = 'Full Name\tCity\nOduya Folasade\tNaples\nAchterberg Wilhelmina\tClearwater';
    const b = await mask(tsv);
    expect(b.out).not.toMatch(/Oduya|Folasade|Achterberg|Wilhelmina/);
    expect(b.out).toContain('Naples');
  });

  it('leaves a bare Name column of products and companies readable', async () => {
    const text = 'Name\tPrice\tQty\nBlue Widget\t5\t2\nRed Gadget\t7\t1\nGreen Gizmo\t9\t4';
    const { out } = await mask(text);
    expect(out).toBe(text);
  });

  it('masks a lockbox, safe or locker code and a three number combination', async () => {
    const text = 'The lockbox code is 8841 and the gate is open. The safe code is 4417. Safe: combination 34-12-56, kept in the study. Locker combo 12 - 30 - 08.';
    const { s, out } = await mask(text);
    for (const secret of ['8841', '4417', '34-12-56', '12 - 30 - 08']) expect(out).not.toContain(secret);
    expect(out).toContain('The lockbox code is');
    expect(s.restore(out).text).toBe(text);
  });

  it('keeps an asset mix called a combination readable', async () => {
    const text = 'A combination of 60/40 stocks and bonds, or a combination is 60-30-10 stocks, bonds and cash.';
    const { out } = await mask(text);
    expect(out).toBe(text);
  });

  it('masks an Identity Protection PIN that names its tax year', async () => {
    const text = 'Identity Protection PIN for 2025: 774103\nE-file self-select PIN: 48215';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/774103|48215/);
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a policy number that has a few words between its label and the number', async () => {
    const text = 'The policy number on the card was PX-90-441872. The officer on scene was there.';
    const { s, out } = await mask(text);
    expect(out).not.toContain('PX-90-441872');
    expect(out).toContain('The officer on scene was there.');
    expect(s.restore(out).text).toBe(text);
  });

  it('masks an IRS notice reference number but not the name of a notice', async () => {
    const text = 'IRS notice reference 0426-77139-2025 was answered. Notice CP2000 is a mismatch letter.';
    const { out } = await mask(text);
    expect(out).not.toContain('0426-77139-2025');
    expect(out).toContain('CP2000');
  });

  it('knows Nacho for Ignacio and Sig for Sigrid once the full name is in the document', async () => {
    const model = {
      name: 'fake model',
      guessesNames: true,
      async detect(text: string) {
        const out = [] as any[];
        for (const piece of ['Ignacio Villanueva', 'Sigrid Okafor-Lindqvist']) {
          const at = text.indexOf(piece);
          if (at >= 0) out.push({ start: at, end: at + piece.length, type: 'NAME', source: 'model', confidence: 0.9, entityKey: 'text:' + piece.toLowerCase(), form: 'full', reason: 'Name model' });
        }
        return out;
      },
    } as any;
    const s = new Session();
    s.detectors = [model];
    const text = 'Ignacio Villanueva and Sigrid Okafor-Lindqvist met us. We told Dana that we think Nacho agrees but Sig wants the dock checked.';
    const out = (await s.scrubText(text)).text;
    expect(out).not.toMatch(/Nacho|Sig\b|Ignacio|Sigrid/);
    expect(s.restore(out).text).toBe(text);
  });
});
