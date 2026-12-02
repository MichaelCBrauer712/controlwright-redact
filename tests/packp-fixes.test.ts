import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';
import { detectPatterns } from '../src/core/patterns.js';

const found = (text: string) => detectPatterns(text, {}).map((s) => `${s.type}:${text.slice(s.start, s.end)}`);

describe('pack P: numbers with their label', () => {
  it('masks an alien registration number after its label', () => {
    expect(found('Alien registration number: A208771345')).toContain('NATIONALID:A208771345');
    expect(found('A-Number A-208-771-345 on the notice')).toContain('NATIONALID:A-208-771-345');
  });
  it('masks participant, Medicare, report, receipt and accession numbers', () => {
    expect(found('Participant ID PN-7714-2208    Plan number 003')).toContain('CLIENTID:PN-7714-2208');
    expect(found('his Medicare beneficiary number is 2AB7-XY9-RT42.')).toContain('MEMBER:2AB7-XY9-RT42');
    expect(found('the police report number is SPD-26-044871.')).toContain('CASE:SPD-26-044871');
    expect(found('Receipt number for the earlier filing: MSC2690155123.')).toContain('CASE:MSC2690155123');
    expect(found('Accession number: 26-0384-117')).toContain('CASE:26-0384-117');
  });
  it('leaves a shop receipt number of digits only, and a plan number, readable', () => {
    expect(found('Receipt number 884217 for the coffee maker')).toEqual([]);
    expect(found('Plan number 003 and report number 12')).toEqual([]);
  });
});

describe('pack P: PIN and passcode with no connector', () => {
  it('masks digits right after PIN or passcode', () => {
    expect(found('To register, use temporary PIN 5530719 with your participant ID.')).toContain('PIN:5530719');
    expect(found('Join with the meeting passcode 771204.')).toContain('PIN:771204');
  });
  it('leaves pin and passcode followed by words or a short number alone', () => {
    expect(found('Use pin 2 of the connector and a passcode with your card')).toEqual([]);
    expect(found('PIN 12 of 40 on the board')).toEqual([]);
  });
});

describe('pack P: account numbers', () => {
  it('does not swallow the word "to" before a twelve digit account', async () => {
    const s = new Session();
    const r = await s.scrubText('She moved the account to 4408 2271 9936 last week.');
    expect(r.text).toBe('She moved the account to [ACCOUNT_1] last week.');
  });
  it('masks twelve digits in three hyphenated groups of four', () => {
    expect(found('Experian confirmation 4471-8820-3392 for the freeze')).toContain('ACCOUNT:4471-8820-3392');
  });
  it('leaves a run of three years readable', () => {
    expect(found('Plans 2024-2025-2026 were revised')).toEqual([]);
  });
});

describe('pack P: Date of birth column', () => {
  const table = 'Name | Relationship | Date of birth | SSN\nMarisela Vasconcelos-Pike | spouse | 05/23/1981 | 537-66-1904\nDario Vasconcelos-Pike | son | 10/04/2009 | 544-18-2260\nElisabetta Vasconcelos-Pike | daughter | 04/17/2013 | 544-90-3175';
  it('masks every date under the heading, not only the first row', () => {
    const f = found(table);
    expect(f).toContain('DOB:05/23/1981');
    expect(f).toContain('DOB:10/04/2009');
    expect(f).toContain('DOB:04/17/2013');
  });
  it('leaves a date in a column with another heading readable', () => {
    const t = 'Name | Enrolled | Plan year starts\nA B | 03/02/2025 | 01/01/2026';
    expect(found(t).filter((x) => x.startsWith('DOB'))).toEqual([]);
  });
});

describe('pack P: names around firms and roles', () => {
  it('keeps a law firm named after its partners readable', async () => {
    const s = new Session();
    const r = await s.scrubText('Rosalind Pruitt signed the letter. Please make the check payable to Pruitt & Sandoval, P.A. Trust Account.');
    expect(r.text).toContain('Pruitt & Sandoval, P.A.');
  });
  it('still masks a person who shares a surname with the firm', async () => {
    const s = new Session();
    const r = await s.scrubText('Dear Ms. Pruitt, thank you. Pruitt & Sandoval, P.A. will send the letter.');
    expect(r.text).not.toContain('Ms. Pruitt');
    expect(r.text).toContain('Pruitt & Sandoval, P.A.');
  });
  it('masks a name after a job word with no "the" or "her" in front, and the first name later', async () => {
    const s = new Session();
    const r = await s.scrubText('Interview held with paralegal Ingrid Valtonen. Later Ingrid called back.');
    expect(r.text).not.toContain('Ingrid');
    expect(r.text).not.toContain('Valtonen');
  });
  it('still masks the people in a family company named after them', async () => {
    const s = new Session();
    s.setRoster('Smith, Tom and Mary');
    const r = await s.scrubText('Signed for Tom & Mary Smith LLC by Tom Smith.');
    expect(r.text).not.toContain('Tom');
    expect(r.text).not.toContain('Mary');
  });
  it('does not treat a job word before a product as a name', async () => {
    const s = new Session();
    const r = await s.scrubText('Talk to the manager about the Salesforce renewal, then ask the agent to call back.');
    expect(r.text).toContain('Salesforce');
  });
});

describe('pack P: client names in file names', () => {
  const roster = 'Haldorsen, Leif and Aslaug';
  it('masks a client name in a hyphenated file name when a client list is loaded', async () => {
    const s = new Session();
    s.setRoster(roster);
    const r = await s.scrubText('Files: Aslaug-Haldorsen-K1.xlsx and Haldorsen-Trust-2026.pdf');
    expect(r.text).not.toContain('Aslaug');
    expect(r.text).not.toContain('Haldorsen');
    expect(r.text).toContain('.xlsx');
  });
  it('leaves a hyphenated phrase that is not a file name alone', async () => {
    const s = new Session();
    s.setRoster(roster);
    const r = await s.scrubText('The year-end tax-planning review for the Haldorsen family is done.');
    expect(r.text).toContain('year-end tax-planning review');
  });
});
