import { describe, expect, it } from 'vitest';
import { PROFILE_IDS, PROFILES, Session, isProfileId, resolveProfiles, validVin } from '../src/core/index.js';

async function mask(profiles: string[], text: string, roster?: string) {
  const s = new Session();
  s.settings.profiles = profiles;
  if (roster) s.setRoster(roster);
  const r = await s.scrubText(text);
  return { text: r.text, counts: r.counts, session: s };
}

describe('profile catalogue', () => {
  it('has the five industries, each with something of its own', () => {
    expect(PROFILE_IDS).toEqual(['advisor', 'cpa', 'insurance', 'legal', 'healthcare']);
    for (const id of PROFILE_IDS) {
      const p = PROFILES[id];
      expect(p.covers.length).toBeGreaterThan(2);
      expect(p.patterns.length).toBeGreaterThan(2);
      expect(p.allow.length).toBeGreaterThan(10);
      expect(p.nameLabels.length).toBeGreaterThan(5);
      expect(p.columns.length).toBeGreaterThan(2);
      for (const pat of p.patterns) expect(() => new RegExp(pat.regex, pat.flags)).not.toThrow();
      for (const c of p.columns) expect(() => new RegExp(c.re)).not.toThrow();
    }
  });
  it('ignores unknown ids and counts a repeat once', () => {
    expect(isProfileId('legal')).toBe(true);
    expect(isProfileId('toString')).toBe(false);
    const a = resolveProfiles(['legal', 'nonsense', 'legal']);
    expect(a.patterns.length).toBe(PROFILES.legal.patterns.length);
  });
  it('adds nothing when no profile is on', async () => {
    // Policy and claim numbers after their label are masked by the general rules; a driver's license number needs the insurance or advisor profile.
    const r = await mask([], "Driver's license: D400-123-45-678-9 and plate 7ABC123.");
    expect(r.text).toContain('D400-123-45-678-9');
    expect(r.text).toContain('7ABC123');
  });
});

describe('insurance', () => {
  const text = `Insured: Dana Cole
Policy number: HO3-4481920-01   Claim # CL-2024-889123
Member ID: XQ8841920077  Group no. 55012
Driver's license: C400-123-45-678-0, plate ABC1234.
VIN 1HGCM82633A004352 and 1HGCM82633A004352 again.
Policy limit of $500,000 applies. The file is 2024 related.`;
  it('masks the identifiers on a claim file', async () => {
    const r = await mask(['insurance'], text);
    expect(r.text).toContain('Insured: [NAME_1]');
    expect(r.text).toMatch(/Policy number: \[POLICY_1\]/);
    expect(r.text).toMatch(/Claim # \[CLAIM_1\]/);
    expect(r.text).toMatch(/Member ID: \[MEMBER_1\]/);
    expect(r.text).toMatch(/Group no\. \[MEMBER_2\]/);
    expect(r.text).toMatch(/Driver's license: \[LICENSE_1\]/);
    expect(r.text).toMatch(/plate \[LICENSE_2\]/);
    expect(r.text).toContain('VIN [VIN_1] and [VIN_1] again');
  });
  it('leaves ordinary words and amounts alone', async () => {
    const r = await mask(['insurance'], text);
    expect(r.text).toContain('Policy limit of $500,000 applies. The file is 2024 related.');
  });
  it('masks a vehicle number with a valid check digit even with no label, and not one without', async () => {
    expect(validVin('1HGCM82633A004352')).toBe(true);
    expect(validVin('1HGCM82633A004353')).toBe(false);
    const r = await mask(['insurance'], 'Car 1HGCM82633A004352 and 1HGCM82633A004353.');
    expect(r.text).toBe('Car [VIN_1] and 1HGCM82633A004353.');
  });
  it('keeps carriers readable', async () => {
    const r = await mask(['insurance'], 'Insured: Dana Cole. Carrier: State Farm. Reinsured by Swiss Re. Insured: Liberty Mutual.');
    expect(r.text).toContain('State Farm');
    expect(r.text).toContain('Swiss Re');
    expect(r.text).toContain('Liberty Mutual');
  });
  it('restores every new token type', async () => {
    const r = await mask(['insurance'], text);
    expect(r.session.restore(r.text).text).toBe(text);
  });
});

describe('legal', () => {
  const text = `Smith v. Jones, Case No. 2:21-cv-01234-ABC, filed 3/4/2022.
Plaintiff Maria Lopez retained us; matter no. 55501-0042; Bar No. 998877.
See Brown v. Board of Education, 347 U.S. 483 (1954). Also 2021-CA-001234 and 21-CV-12345.
Defendant: Acme Realty LLC. Davis Polk represented them.`;
  it('masks case numbers in the common formats', async () => {
    const r = await mask(['legal'], text);
    expect(r.text).toContain('Case No. [CASE_1]');
    expect(r.text).toContain('Also [CASE_2] and [CASE_3]');
    expect(r.text).toContain('matter no. [CLIENTID_1]');
    expect(r.text).toContain('Bar No. [LICENSE_1]');
  });
  it('masks the parties in a caption, and shares the token with the same person elsewhere', async () => {
    const r = await mask(['legal'], 'Maria Lopez v. Acme Holdings. Later: Plaintiff: Maria Lopez agreed.');
    const first = /^\[NAME_(\d)\]/.exec(r.text);
    expect(first).not.toBeNull();
    expect(r.text).toContain(`Plaintiff: [NAME_${first![1]}] agreed`);
  });
  it('leaves a published case alone because the reporter citation shows it is public', async () => {
    const r = await mask(['legal'], 'See Brown v. Board of Education, 347 U.S. 483 (1954).');
    expect(r.text).toBe('See Brown v. Board of Education, 347 U.S. 483 (1954).');
  });
  it('masks a company party whole, with its ending', async () => {
    const r = await mask(['legal'], 'Defendant: Acme Realty LLC. Davis Polk represented them.');
    expect(r.text).toBe('Defendant: [TRUST_1]. Davis Polk represented them.');
  });
  it('keeps courts, agencies and big firms readable', async () => {
    const r = await mask(['legal'], 'Filed in the District Court. Counsel: Wachtell Lipton and Sullivan & Cromwell. The SEC and FINRA were notified.');
    expect(r.text).toBe('Filed in the District Court. Counsel: Wachtell Lipton and Sullivan & Cromwell. The SEC and FINRA were notified.');
  });
});

describe('healthcare', () => {
  const text = `Patient: Maria Lopez, MRN 00123456, DOB 4/2/1951. Admitted 03/05/2024, discharged 2024-03-09.
Medicare 1EG4-TE5-MK73. Member ID: ZZ99887766. Encounter # 7788991122.
Lives in Naples, ZIP 34114. Portal: https://mychart.example.org/p/123 from 10.12.44.201.
Seen at Cleveland Clinic; Aetna covers it.`;
  it('masks the identifiers a chart carries', async () => {
    const r = await mask(['healthcare'], text);
    expect(r.text).toContain('Patient: [NAME_1], MRN [MRN_1], DOB [DOB_1]');
    expect(r.text).toContain('Admitted [DATE_1], discharged [DATE_2]');
    expect(r.text).toContain('Medicare [MEMBER_1]. Member ID: [MEMBER_2]. Encounter # [MRN_2]');
    expect(r.text).toContain('ZIP [ADDRESS_1]');
    expect(r.text).toContain('Portal: [URL_1] from [IP_1].');
  });
  it('keeps hospitals and payers readable', async () => {
    const r = await mask(['healthcare'], text);
    expect(r.text).toContain('Seen at Cleveland Clinic; Aetna covers it.');
  });
  it('masks every date on its own, with no birth label needed', async () => {
    const r = await mask(['healthcare'], 'Surgery on March 3, 2024, follow up 4/12/2024.');
    expect(r.text).toBe('Surgery on [DATE_1], follow up [DATE_2].');
    expect((await mask([], 'Surgery on March 3, 2024.')).text).toContain('March 3, 2024');
  });
  it('does not take "Patient ID" for a person', async () => {
    const r = await mask(['healthcare'], 'Patient ID: 4455667788. Patient Education was given.');
    expect(r.text).toBe('Patient ID: [MRN_1]. Patient Education was given.');
  });
  it('does not read a date after a visit label as a record number', async () => {
    const r = await mask(['healthcare'], 'Visit: 2024-03-05 was routine.');
    expect(r.text).toBe('Visit: [DATE_1] was routine.');
  });
  it('knows the Medicare beneficiary ID shape and nothing that only looks like it', async () => {
    expect((await mask(['healthcare'], 'MBI 1EG4TE5MK73')).text).toBe('MBI [MEMBER_1]');
    expect((await mask(['healthcare'], 'Code 1SG4TE5MK73 stays')).text).toBe('Code 1SG4TE5MK73 stays');
  });
});

describe('cpa', () => {
  it('masks tax identifiers and leaves notice codes and firms alone', async () => {
    const r = await mask(['cpa'], 'Taxpayer: Robert Hendricks, client no. 20431, IP PIN: 482913, PTIN P01234567. Tax Court docket No. 12345-21. CAF 0123-45678R. Deloitte reviewed IRS notice CP2000.');
    expect(r.text).toBe('Taxpayer: [NAME_1], client no. [CLIENTID_1], IP PIN: [PIN_1], PTIN [LICENSE_1]. Tax Court docket No. [CASE_1]. CAF [LICENSE_2]. Deloitte reviewed IRS notice CP2000.');
  });
});

describe('advisor', () => {
  it('masks client, contract and passport numbers and keeps custodians readable', async () => {
    const r = await mask(['advisor'], 'Client ID: HH-20044; annuity contract number is AN-7788-2211. Passport no. 531234567. Schwab and Pershing hold assets.');
    expect(r.text).toBe('Client ID: [CLIENTID_1]; annuity contract number is [POLICY_1]. Passport no. [PASSPORT_1]. Schwab and Pershing hold assets.');
  });
  it('no longer reads "Client ID" as a name even with no profile', async () => {
    const r = await mask([], 'Client ID: 55512');
    expect(r.text).not.toContain('[NAME_');
  });
});

describe('profiles together and with the client list', () => {
  it('stack, and a listed person keeps one token everywhere', async () => {
    const r = await mask(['insurance', 'healthcare'], 'Insured: Robert Hendricks. Claim # CL-77889900. Patient: Bob. Robert Hendricks MRN 4455667.', 'Robert J. Hendricks | Bob');
    const tokens = r.text.match(/\[NAME_\d+(?:_[A-Z]+)?\]/g)!;
    expect(new Set(tokens.map((t) => t.replace(/_FIRST|_LAST/, ''))).size).toBe(1);
    expect(r.text).toContain('[CLAIM_1]');
    expect(r.text).toContain('[MRN_1]');
  });
});

describe('spreadsheet columns', () => {
  it('masks the headers a profile knows and keeps money columns', async () => {
    const csv = ['Policy Number,Claim #,Insured,Premium,Status', 'HO3-1,CL-2,Dana Cole,"1,200.00",Open', 'HO3-9,CL-8,Pat Rivera,"980.00",Closed'].join('\n');
    const s = new Session();
    s.settings.profiles = ['insurance'];
    const r = await s.scrubCsv(csv);
    const lines = r.text.split('\n');
    expect(lines[1]).toBe('[POLICY_1],[CLAIM_1],[NAME_1],"1,200.00",Open');
    expect(lines[2]).toBe('[POLICY_2],[CLAIM_2],[NAME_2],980.00,Closed');
  });
  it('masks medical record numbers and dates of service', async () => {
    const csv = ['MRN,Patient,Date of Service,Charge', '00112233,Maria Lopez,03/05/2024,150.00'].join('\n');
    const s = new Session();
    s.settings.profiles = ['healthcare'];
    const r = await s.scrubCsv(csv);
    expect(r.text.split('\n')[1]).toBe('[MRN_1],[NAME_1],[DATE_1],150.00');
  });
});
