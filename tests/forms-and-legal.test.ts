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

describe('numbers on forms, in court papers and on school letters', () => {
  it('masks every student number in a list', async () => {
    const text = 'Student IDs: S-220418 and S-231907, and later student no. S-300455.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/S-2204|S-2319|S-3004/);
    expect(out).toContain('Student IDs:');
    expect(s.restore(out).text).toBe(text);
  });

  it('masks court file numbers, bar numbers and CRD numbers beside their labels', async () => {
    const text = 'File No. 2026-CP-001847. Florida Bar No. 0098213. Registered representative, CRD 2874401.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/001847|0098213|2874401/);
    expect(s.restore(out).text).toBe(text);
  });

  it('leaves a bare "file" or "reference" alone when no number label is beside it', async () => {
    const text = 'Please file 2026 reports by Friday. The reference section lists Chapter 83 of the statutes.';
    const { out } = await mask(text);
    expect(out).toBe(text);
  });

  it('masks a labeled reference number with letters and digits', async () => {
    const { out } = await mask('Reference: BH-26-1187');
    expect(out).not.toContain('BH-26-1187');
  });

  it('masks an account number written "Account number assigned"', async () => {
    const text = 'Account number assigned: HS-4471-9082';
    const { s, out } = await mask(text);
    expect(out).not.toContain('4471');
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a date of death and leaves other dates alone', async () => {
    const text = 'The decedent died on September 14, 2026. The will is dated March 3, 2019. Date of death: 9/14/2026.';
    const { s, out } = await mask(text);
    expect(out).not.toContain('September 14, 2026');
    expect(out).not.toContain('9/14/2026');
    expect(out).toContain('March 3, 2019');
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a driver license number written "driver license number is ..." when the advisor profile is on', async () => {
    const text = "Dmitri's Florida driver license number is S253-410-77-310-0.";
    const { out } = await mask(text, { profiles: ['advisor'] });
    expect(out).not.toContain('S253');
  });
});

describe('codes and tokens', () => {
  it('masks a code that follows "access code" or "door lock code" with no colon', async () => {
    const text = 'Pay online with access code WK4M-77Q2-ZP9T. The door lock code is 739-4851-26 until you set your own.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/WK4M|739-4851/);
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a token written "the token we use for the API is ..."', async () => {
    const text = 'The reporting tool token we use for the API is RpT7Hq2z91ZdLw5Ym0KxQe4n and it is stored in the config.';
    const { out } = await mask(text);
    expect(out).not.toContain('RpT7Hq2');
  });

  it('does not treat ordinary talk about codes as a secret', async () => {
    const text = 'The access code requirement is strict. The building code is strict too, and the dress code is casual.';
    const { out } = await mask(text);
    expect(out).toBe(text);
  });
});

describe('addresses', () => {
  it('masks a street that ends in Row and one with a direction and a suite', async () => {
    const text = 'Heir at 77 Cathedral Row, Charleston, SC 29401. Counsel at 2200 Tamiami Trail North, Suite 410, Naples, FL 34103.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/Cathedral|Tamiami|Suite 410|Charleston/);
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a city such as Isles of Capri in full and keeps the street line separate', async () => {
    const text = 'Mr. and Mrs. Calloway\n1605 Banyan Lake Road\nIsles of Capri, FL 34113\n';
    const { out } = await mask(text);
    expect(out).not.toMatch(/Banyan|Isles|Capri|34113/);
  });

  it('does not run a street direction into the next sentence', async () => {
    const text = 'Meet at 12 Harbor Road North of the bridge, then call.';
    const { out } = await mask(text);
    expect(out).toContain('of the bridge, then call.');
  });
});

describe('names in forms and letters', () => {
  it('ends a name at a column gap so a field label after it stays readable', async () => {
    const text = 'Name: Delphine Okonkwo-Reyes   Relationship: sister in law';
    const { s, out } = await mask(text, { model: fakeModel('Delphine Okonkwo-Reyes   Relationship') });
    expect(out).toContain('Relationship: sister in law');
    expect(out).not.toContain('Delphine');
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a first name that appears again after a first name found beside a known surname', async () => {
    const text = 'Dear Mr. and Mrs. Calloway-Nwosu,\n\nTuition for Zuri Calloway-Nwosu and Kofi Calloway-Nwosu is due. After the award for Zuri, the balance is lower. Please update the contact for Kofi.';
    const { s, out } = await mask(text);
    expect(out).not.toMatch(/Zuri|Kofi|Calloway/);
    expect(s.restore(out).text).toBe(text);
  });

  it('masks a first name after a staff role such as assistant', async () => {
    const text = 'Send it to the CPA. His assistant Prudence said to use the fax.';
    const { out } = await mask(text);
    expect(out).not.toContain('Prudence');
    expect(out).toContain('said to use the fax');
  });
});
