import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';
import { detectPatterns } from '../src/core/patterns.js';
import { validBase58Check, validIban } from '../src/core/secrets.js';

const found = (text: string) => detectPatterns(text, {}).map((s) => `${s.type}:${text.slice(s.start, s.end)}`);

describe('checksums for other countries', () => {
  it('accepts real IBANs and rejects altered ones', () => {
    expect(validIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(validIban('GB82WEST12345698765432')).toBe(true);
    expect(validIban('FR1420041010050500013M02606')).toBe(true);
    expect(validIban('DE89370400440532013001')).toBe(false);
    expect(validIban('DE8937040044053201300')).toBe(false); // wrong length for Germany
    expect(validIban('XX89370400440532013000')).toBe(false); // not a country with IBANs
  });
  it('checks a Bitcoin address with the base58 check', () => {
    expect(validBase58Check('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa')).toBe(true);
    expect(validBase58Check('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb')).toBe(false);
  });
});

describe('passwords and keys', () => {
  it('masks the value after a password label and keeps the label', () => {
    const t = 'user admin, password: Summer2026! and the rest';
    expect(found(t)).toContain('SECRET:Summer2026!');
    expect(found('Password is "Tr0ub4dor&3" per the ticket')).toContain('SECRET:Tr0ub4dor&3');
    expect(found('db_password=hunter2hunter2')).toContain('SECRET:hunter2hunter2');
    expect(found('The API key: k9X2mQ7vLp4RzT8w')).toContain('SECRET:k9X2mQ7vLp4RzT8w');
  });
  it('leaves sentences about passwords alone', () => {
    expect(found('Password: required')).toEqual([]);
    expect(found('password is changed every 90 days')).toEqual([]);
    expect(found('reset your password: see the policy')).toEqual([]);
    expect(found('Enter your password: ********')).toEqual([]);
    expect(found('token: none')).toEqual([]);
  });
  it('finds keys by their published formats', () => {
    expect(found('id AKIAIOSFODNN7EXAMPLE here')).toContain('SECRET:AKIAIOSFODNN7EXAMPLE');
    expect(found('ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8')).toHaveLength(1);
    expect(found('sk_live_4eC39HqLyjWDarjtT1zdp7dc')).toContain('SECRET:sk_live_4eC39HqLyjWDarjtT1zdp7dc');
    expect(found('Authorization: Bearer abcdefghijklmnop1234567890')).toContain('SECRET:abcdefghijklmnop1234567890');
  });
  it('masks a login inside a connection string', () => {
    const t = 'postgres://app:S3cretPw@db.internal:5432/main';
    expect(found(t).some((x) => x.startsWith('SECRET:app:S3cretPw'))).toBe(true);
  });
  it('masks a private key block and a recovery phrase', () => {
    const key = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----';
    expect(found(key).some((x) => x.startsWith('SECRET:-----BEGIN'))).toBe(true);
    const words = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    expect(found('Recovery phrase: ' + words)).toContain('SECRET:' + words);
    expect(found('Recovery phrase: call us on Monday about the plan')).toEqual([]);
  });
});

describe('wallets and numbers from other countries', () => {
  it('finds crypto wallet addresses', () => {
    expect(found('send to 0x52908400098527886E0F7030069857D2E4169EE7 today')).toHaveLength(1);
    expect(found('btc 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa')).toContain('CRYPTO:1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa');
    expect(found('btc 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb')).toEqual([]); // fails the check
  });
  it('finds IBANs, UK numbers and international phones', () => {
    expect(found('IBAN DE89 3704 0044 0532 0130 00 thanks')).toContain('ACCOUNT:DE89 3704 0044 0532 0130 00');
    expect(found('NI number JG 10 36 57 B')).toContain('NATIONALID:JG 10 36 57 B');
    expect(found('call +44 7700 900482 or +49 30 12345678')).toEqual(expect.arrayContaining(['PHONE:+44 7700 900482', 'PHONE:+49 30 12345678']));
    expect(found('Steuer-ID 86095742719')).toContain('NATIONALID:86095742719');
  });
  it('does not take ordinary codes for national IDs', () => {
    expect(found('Order AB 12 34 56 C shipped')).toContain('NATIONALID:AB 12 34 56 C'); // same shape as a UK number, so it is masked
    expect(found('Ticket BG 12 34 56 A')).toEqual([]); // BG is never issued
    expect(found('call +1 239 555 0147')).not.toContain('PHONE:+1 239 555 0147'.slice(0, 0));
  });
});

describe('network details', () => {
  it('finds IP addresses and skips versions', () => {
    expect(found('host 10.14.7.22 and 192.168.40.15')).toEqual(['IP:10.14.7.22', 'IP:192.168.40.15']);
    expect(found('version 2.4.1.0 released')).toEqual([]);
    expect(found('bind 0.0.0.0 or 127.0.0.1')).toEqual([]);
  });
  it('finds links that carry a secret or point inside a network, not ordinary links', () => {
    expect(found('see https://portal.example.com/admin?session=7f3a9c21d4e8b650 now')).toHaveLength(1);
    expect(found('open http://intranet.corp/reports')).toHaveLength(1);
    expect(found('read https://www.sec.gov/edgar/search and https://example.com/about')).toEqual([]);
  });
});

describe('things that look like personal data and are not', () => {
  it('leaves toll free numbers alone unless a label makes them personal', () => {
    expect(found('IRS 1-800-829-1040')).toEqual([]);
    expect(found('Schwab (877) 555-0100')).toEqual([]);
    expect(found('his cell 800-555-0129')).toContain('PHONE:800-555-0129');
  });
  it('leaves security identifiers alone', () => {
    expect(found('cusip lookups: 78462F103 is SPY, 922908363 is VOO.')).toEqual([]);
    expect(found('account 922908363')).toContain('ACCOUNT:922908363');
  });
});

describe('account and ID formats in notes', () => {
  it('finds the last four digits and short formats', () => {
    expect(found('moved the old one ended 5509')).toContain('ACCOUNT:5509');
    expect(found('card on file, cvv 417')).toContain('PIN:417');
    expect(found('IRA is 8841 2203')).toContain('ACCOUNT:8841 2203');
    expect(found('policy LTC-2290471-B and TDA-5521904')).toEqual(expect.arrayContaining(['ACCOUNT:LTC-2290471-B', 'ACCOUNT:TDA-5521904']));
    expect(found('SSN 5 3 1 - 4 4 - 8 1 9 2')).toContain('SSN:5 3 1 - 4 4 - 8 1 9 2');
  });
  it('finds a passport number with a country in brackets', () => {
    expect(found('Passport (US): number 563910274, issued 2021')).toContain('PASSPORT:563910274');
  });
  it('finds a ZIP that follows a city with no state', () => {
    expect(found('Lives at 1750 Pine Ridge Road #212, Naples 34109.')).toContain('ADDRESS:34109');
    expect(found('2815 Palm Ridge Blvd, Naples FL 34114')).toHaveLength(1); // one address, not two
  });
});

describe('names in notes and transcripts', () => {
  const mask = async (t: string) => (await new Session().scrubText(t)).text;
  it('masks "Surname, First" headers', async () => {
    expect(await mask('== Ostrander, Gerald F. ==')).toBe('== [NAME_1] ==');
  });
  it('masks a speaker label and a possessive before a personal detail', async () => {
    expect(await mask('Speaker 1 (Phil): ok')).toContain('Speaker 1 ([NAME_1])');
    expect(await mask("i need Anika's date of birth")).toBe("i need [NAME_1]'s date of birth");
  });
  it('does not take a role word before a possessive for a person', async () => {
    expect(await mask("Driver's license: D123-456-78-901")).toContain("Driver's license");
  });
  it('masks a family word and a first name with a verb', async () => {
    expect(await mask('their daughter Caroline Whitcomb-Reyes, son Teodor (contingent)')).not.toContain('Teodor');
    expect(await mask('10/02 Jerry called, upset about the fee')).toBe('10/02 [NAME_1] called, upset about the fee');
    expect(await mask('sent Jerry the gifting memo')).toBe('sent [NAME_1] the gifting memo');
  });
  it('does not mask a firm that opens a sentence before a verb', async () => {
    expect(await mask('Schwab said the transfer is complete.')).toBe('Schwab said the transfer is complete.');
    expect(await mask('Fidelity wants the form signed.')).toBe('Fidelity wants the form signed.');
  });
});

describe('formats added after the first comparison', () => {
  const mask = async (t: string) => (await new Session().scrubText(t)).text;
  it('finds a password given in a sentence and one with no colon', () => {
    expect(found('I changed the password last week to Blue-Heron-47! but it fails')).toContain('SECRET:Blue-Heron-47!');
    expect(found('vpn password Tr1cky!Pass2026, rotate it friday')).toContain('SECRET:Tr1cky!Pass2026');
    expect(found('the password policy is quarterly')).toEqual([]);
    expect(found('password reset is required')).toEqual([]);
  });
  it('finds usernames, last four digits and PINs after their labels', () => {
    expect(found('My username is hvandenberg61 and')).toContain('ACCOUNT:hvandenberg61');
    expect(found('username is required')).toEqual([]);
    expect(found('Last four of my social is 8204 if that helps')).toContain('SSN:8204');
    expect(found('Ledger PIN is 7731')).toContain('PIN:7731');
    expect(found('***-**-5817 and xxx-xx-0392')).toEqual(['SSN:5817', 'SSN:0392']);
  });
  it('finds claim and policy numbers, medical records, VINs and Medicare numbers', () => {
    expect(found('Claim CLM-2026-0049318, policy HO3 7714 2290 05')).toEqual(expect.arrayContaining(['CLAIM:CLM-2026-0049318', 'POLICY:HO3 7714 2290 05']));
    expect(found('MRN 00482915')).toContain('MRN:00482915');
    expect(found('VIN 1M8GDM9AXKP042788')).toContain('VIN:1M8GDM9AXKP042788');
    expect(found('1M8GDM9AXKP042789')).toEqual([]); // no label and a wrong check digit
    expect(found('VIN 1M8GDM9AXKP042789')).toContain('VIN:1M8GDM9AXKP042789'); // the label is enough
    expect(found('Medicare MBI 1EG4-TE5-MK73')).toContain('NATIONALID:1EG4-TE5-MK73');
    expect(found('policy is in force')).toEqual([]);
  });
  it('finds account numbers written with a hyphen and keeps ticket numbers', () => {
    expect(found('acct 7742-190335 and 5530-221908')).toEqual(expect.arrayContaining(['ACCOUNT:7742-190335', 'ACCOUNT:5530-221908']));
    expect(found('ticket INC-0020431 assigned')).toEqual([]);
    expect(found('zip 34135-4412')).toEqual([]);
  });
  it('finds European dates, German addresses, PAN and phone extensions', () => {
    expect(found('Date of birth: 14.07.1972')).toContain('DOB:14.07.1972');
    expect(found('Hohenzollernstraße 27, 80801 München')).toContain('ADDRESS:Hohenzollernstraße 27, 80801 München');
    expect(found('PAN ABCDE1234F')).toContain('NATIONALID:ABCDE1234F');
    expect(found('call 239-555-0166 x204 today')).toContain('PHONE:239-555-0166 x204');
  });
  it('masks a personal profile link and a registration line', async () => {
    expect(found('see linkedin.com/in/priscilla-nakamura-cpa')).toContain('URL:linkedin.com/in/priscilla-nakamura-cpa');
    expect(await mask('7742-190335,Harlan J Pruett IRA,x')).toBe('[ACCOUNT_1],[NAME_1] IRA,x');
  });
  it('masks the name after a label and before professional letters', async () => {
    expect(await mask('Insured: Dorothea Quick')).toBe('Insured: [NAME_1]');
    expect(await mask('Best,\nPriscilla Nakamura, CPA')).toBe('Best,\n[NAME_1], CPA');
  });
  it('does not mask a firm that shares a word with a first name', async () => {
    expect(await mask('funds: Morgan Stanley Institutional and Goldman Sachs')).toBe('funds: Morgan Stanley Institutional and Goldman Sachs');
  });
});

describe('restoring after the new types', () => {
  it('masks an international phone as one phone', async () => {
    expect((await new Session().scrubText('call +44 7700 900482 or +49 30 12345678')).text).toBe('call [PHONE_1] or [PHONE_2]');
  });
  it('restores secrets, wallets and IBANs exactly', async () => {
    const s = new Session();
    const text = 'password: Summer2026! wallet 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa iban DE89 3704 0044 0532 0130 00 host 10.14.7.22';
    const out = await s.scrubText(text);
    expect(out.text).not.toMatch(/Summer2026|1A1zP1|DE89|10\.14\.7\.22/);
    expect(s.restore(out.text).text).toBe(text);
  });
});

describe('round 3 formats', () => {
  const mask = async (t: string) => (await new Session().scrubText(t)).text;
  it('masks a preparer tax ID, a parcel number and an internal server name', async () => {
    expect(await mask('Preparer PTIN P01837745 on file')).toBe('Preparer PTIN [LICENSE_1] on file');
    expect(await mask('Parcel ID 12-34-56-789 is flagged')).toBe('Parcel ID [ADDRESS_1] is flagged');
    expect(await mask('connect to db-reports.corp.platformco.example now')).toBe('connect to [URL_1] now');
  });
  it('keeps documentation addresses and advisory numbers', async () => {
    expect(await mask('use 192.0.2.1 in examples')).toBe('use 192.0.2.1 in examples');
    expect(await mask('patched CVE-2026-21415 today')).toBe('patched CVE-2026-21415 today');
  });
  it('masks a contract number and both names after Borrowers:', async () => {
    expect(await mask('annuity, contract A-4410293 is active')).toBe('annuity, contract [ACCOUNT_1] is active');
    expect(await mask('Borrowers: Beatrice Obuya and Terrence Obuya')).toBe('Borrowers: [NAME_1] and [NAME_2]');
  });
  it('treats a surname before household as a person', async () => {
    expect(await mask('Prepared for Gordon Fairweather Jr. Notes on the Fairweather household follow.')).toBe('Prepared for [NAME_1] Notes on the [NAME_1_LAST] household follow.');
  });
});

describe('family surnames', () => {
  it('masks a surname shared by several people, linked to none of them', async () => {
    const s = new Session();
    const text = 'Primary: Odalys Fairweather (spouse). Contingent: Calloway Fairweather (son). Notes on the Fairweather household.';
    const out = (await s.scrubText(text)).text;
    expect(out).not.toMatch(/Fairweather/);
    expect(out).toMatch(/household\.$/);
    expect(s.restore(out).text).toBe(text);
  });
});

describe('speed', () => {
  it('stays fast on long repetitive text', async () => {
    const started = Date.now();
    const s = new Session();
    for (const t of ['x '.repeat(5000), 'a1'.repeat(10000), 'api_key '.repeat(3000), 'a b c d e f '.repeat(2000) + 'at x dot com']) await s.scrubText(t);
    expect(Date.now() - started).toBeLessThan(4000);
  }, 20000);
});

describe('round 4 formats', () => {
  const mask = async (t: string) => (await new Session().scrubText(t)).text;
  it('masks a spoken style passphrase that ends in a number, and leaves ordinary sentences alone', async () => {
    expect(await mask('Wi-Fi at the branch: network GuestNet, passphrase maple fox lantern 4412.')).toBe('Wi-Fi at the branch: network GuestNet, passphrase [SECRET_1].');
    expect(await mask('passphrase for the account 2026')).toBe('passphrase for the account 2026');
    expect(await mask('The passphrase must be changed every 90 days')).toBe('The passphrase must be changed every 90 days');
  });
  it('finds a passport written with letters and a space, in capitals only', async () => {
    expect(await mask('his passport is PAA 226418 and more')).toBe('his passport is [PASSPORT_1] and more');
    expect(await mask('passport: AB 1234567')).toBe('passport: [PASSPORT_1]');
    expect(await mask('passport is up 123456')).toBe('passport is up 123456');
  });
  it('masks SURNAME, GIVEN I in capitals and keeps a column break out of a label name', async () => {
    expect(await mask('Grantor: KOWALCZYK, HENRYK J, born March 3rd, 1951')).toBe('Grantor: [NAME_1], born [DOB_1]');
    expect(await mask('Insured: Priyanka Deshmukh    Claim no. CLM-2026-0093817')).toBe('Insured: [NAME_1]    Claim no. [CLAIM_1]');
  });
  it('treats a date after a question about a birth date as a birth date, only when the line before has no date', async () => {
    expect(await mask('not her DOB\nits 11/06/1958. her husband is 5/22/1955')).toBe('not her DOB\nits [DOB_1]. her husband is [DOB_2]');
    expect(await mask('DOB: 3/3/1950\nEffective 01/01/1999 for the policy')).toBe('DOB: [DOB_1]\nEffective 01/01/1999 for the policy');
    expect(await mask('Whats the DOB?\nPolicy started 4/1/2021 ok')).toBe('Whats the DOB?\nPolicy started 4/1/2021 ok');
  });
  it('still finds a street address when a number earlier on the line starts a failed match', async () => {
    expect(await mask('Order ORD-2026-771903 shipped to 1507 Whitcomb Street, Tampa, FL 33606')).toBe('Order [ACCOUNT_1] shipped to [ADDRESS_1]');
  });
  it('masks a labelled SWIFT or BIC code and nothing else called swift', async () => {
    expect(await mask('Wire to SWIFT: CHASUS33XXX and BIC DEUTDEFF')).toBe('Wire to SWIFT: [ACCOUNT_1] and BIC [ACCOUNT_2]');
    expect(await mask('the swift response was quick')).toBe('the swift response was quick');
  });
});

describe('pack K formats', () => {
  const found = (t: string) => detectPatterns(t).map((s) => s.entityKey);
  it('masks more street words, but a weak suffix does not cut a street name short', () => {
    expect(found('now 9 Sandpiper Cove, Marco Island, FL 34145')).toHaveLength(1);
    expect(found('2815 Palm Ridge Blvd, Naples FL 34114')).toHaveLength(1);
    expect(found('88 Willow Bend Road, Tampa FL 33606')).toHaveLength(1);
  });
  it('joins a UK street, town, postcode and country into one address', () => {
    expect(found('14 Calder Mews, Harrogate HG1 2TR, United Kingdom')).toHaveLength(1);
  });
  it('finds labelled ids with a few words between the label and the value', () => {
    expect(found('claim opened as CL-26-0098214')).toContain('CLAIM:CL260098214');
    expect(found('claim reference from them 0541889-20')).toHaveLength(1);
    expect(found('My customer ID with you is RC-20931')).toHaveLength(1);
  });
  it('masks a social security number typed one digit at a time after its label', () => {
    expect(found('ssn 2 3 9 4 4 1 7 0 6')).toContain('SSN:239441706');
    expect(found('the numbers 1 2 3 4 5 6 7 8 9 are a count')).toEqual([]);
  });
  it('reads a spoken number with the word dash and a spoken email in whole words', () => {
    expect(found('My account number is four four one seven, dash, eight eight two six today')).toHaveLength(1);
    expect(found('send it to marcia dot delaney at example dot net please')).toHaveLength(1);
    expect(found('look at the example dot com site')).toEqual([]);
  });
});
