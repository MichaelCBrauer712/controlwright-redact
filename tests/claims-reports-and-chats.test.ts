import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';

/** A stand in for the name model that returns the given pieces of text as person names. */
function fakeModel(...pieces: string[]) {
  return {
    name: 'fake model',
    guessesNames: true,
    async detect(text: string) {
      const out = [] as any[];
      for (const piece of pieces) {
        let at = text.indexOf(piece);
        while (at >= 0) {
          out.push({ start: at, end: at + piece.length, type: 'NAME', source: 'model', confidence: 0.9, entityKey: 'text:' + piece.toLowerCase(), form: 'full', reason: 'Name model' });
          at = text.indexOf(piece, at + piece.length);
        }
      }
      return out;
    },
  } as any;
}

async function mask(text: string, opts: { model?: any; profiles?: string[] } = {}): Promise<{ s: Session; out: string }> {
  const s = new Session();
  if (opts.model) s.detectors = [opts.model];
  if (opts.profiles) s.settings.profiles = opts.profiles as any;
  return { s, out: (await s.scrubText(text)).text };
}

describe('claims files, crash reports, payroll notes and chat exports', () => {
  it('masks the speakers of a timestamped chat export and keeps role labels', async () => {
    const text = [
      '[9:14 AM] Marisol: ok so Aunt Rosalind says the house is a go',
      '[9:16 AM] Haruto: great, did she text you',
      '[9:17 AM] Agent: please hold',
      '[9:20 AM] Daphne: I can do it tonight',
    ].join('\n');
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/Marisol|Haruto|Daphne|Rosalind/);
    expect(out).toContain('Agent:');
    expect(s.restore(out).text).toBe(text);
  });

  it('does not take the labels of an ordinary list of notes for speakers', async () => {
    const text = 'Note: bring the form\nWarning: closes at noon\nStatus: open\nReminder: call back';
    const { out } = await mask(text);
    expect(out).toBe(text);
  });

  it('masks a name after Deputy, Officer or Sergeant', async () => {
    const text = 'Reporting officer: Deputy Cullen Maddox, badge 4471. Sergeant Odalys Brandt reviewed it.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/Cullen|Maddox|Odalys|Brandt/);
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a name after Grandma, Grandpa and Auntie', async () => {
    const text = 'Grandma Yoshiko will call. Then Grandpa Tadashi, and Auntie Mireille too.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/Yoshiko|Tadashi|Mireille/);
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a street that ends in Passage, and not a highway number with "and" after it', async () => {
    const a = await mask('Mailing address: 1209 Windward Passage, Sarasota, FL 34236');
    expect(a.out).not.toMatch(/Windward|1209/);
    const text = 'She was stopped at the light at US 41 and Fruitville Road when it happened.';
    const b = await mask(text);
    expect(b.out).toBe(text);
  });

  it('keeps a road named after a person readable', async () => {
    const text = 'Crash on Dale Mabry Highway at Kennedy Boulevard.';
    const { out } = await mask(text, { model: fakeModel('Dale Mabry') });
    expect(out).toBe(text);
  });

  it('keeps a road readable when the name model tags it on a mention without the suffix', async () => {
    const text = 'Location: Dale Mabry Highway at Kennedy Boulevard, Tampa\nUnit 2 was northbound on Dale Mabry. Unit 1 turned onto Dale Mabry later.';
    const { out } = await mask(text, { model: fakeModel('Dale Mabry') });
    expect(out).toBe(text);
  });

  it('still masks a person who shares a name with a road when no road word is near', async () => {
    const text = 'Dale Mabry signed the form. Later Dale Mabry called back.';
    const { s, out } = await mask(text, { model: fakeModel('Dale Mabry') });
    expect(out).not.toMatch(/Dale|Mabry/);
    expect(s.restore(out).text).toBe(text);
  });

  it('does not take a word ending in "ring" and a number for a German street', async () => {
    const text = 'Plan: Pinnacle Manufacturing 401(k) Plan, and the Spring 2026 offering.';
    const { out } = await mask(text);
    expect(out).toBe(text);
    const real = await mask('Hohenzollernring 5, 50672 Köln and Hohenzollernstraße 27');
    expect(real.out).not.toMatch(/Hohenzollern/);
  });

  it('masks five digit employee numbers beside their label and the EE shorthand', async () => {
    const text = 'Employee number 88213 and EE 40771 need fixing. Student ID 55120 is next.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/88213|40771|55120/);
    expect(s.restore(out).text).toBe(text);
  });

  it('masks last four digits that follow an SSN in the same paragraph, and only then', async () => {
    const text = 'The last four of his SSN are 6620. Daphne\'s last four are 0917.';
    const a = await mask(text);
    expect(a.out).not.toMatch(/6620|0917/);
    const plain = 'Her card is the one whose last four are 0917.';
    const b = await mask(plain);
    expect(b.out).toBe(plain);
  });

  it('masks a password that sits between commas, and a notary commission number', async () => {
    const text = 'I sent a temporary password, Zq7-plum-4491, to the new email. Notary commission number HH 223871.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/Zq7|223871/);
    expect(s.restore(out).text).toBe(text);
  });
});
