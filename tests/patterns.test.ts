import { describe, expect, it } from 'vitest';
import { abaChecksum, detectPatterns, luhn } from '../src/core/patterns.js';

const types = (text: string, opts = {}) => detectPatterns(text, opts).map((s) => `${s.type}:${text.slice(s.start, s.end)}`);

describe('checksums', () => {
  it('validates ABA routing numbers', () => {
    expect(abaChecksum('021000021')).toBe(true);
    expect(abaChecksum('021000022')).toBe(false);
  });
  it('validates Luhn', () => {
    expect(luhn('4111111111111111')).toBe(true);
    expect(luhn('4111111111111112')).toBe(false);
  });
});

describe('patterns', () => {
  it('finds SSNs, rejects impossible ones', () => {
    expect(types('SSN 123-45-6789 here')).toContain('SSN:123-45-6789');
    expect(types('Ref 000-12-3456')).not.toContain('SSN:000-12-3456');
    expect(types('Ref 666-12-3456')).not.toContain('SSN:666-12-3456');
    // 9xx numbers are ITIN style tax IDs, still personal data, so they stay masked.
    expect(types('Ref 912-93-3456')).toContain('SSN:912-93-3456');
  });
  it('finds emails and phones', () => {
    const t = types('Write jane.doe+x@example.co.uk or call (239) 555-0147 or 239.555.0188');
    expect(t).toContain('EMAIL:jane.doe+x@example.co.uk');
    expect(t).toContain('PHONE:(239) 555-0147');
    expect(t).toContain('PHONE:239.555.0188');
  });
  it('finds labeled account numbers and masks dashed ones', () => {
    const t = types('Account number: 12345678 and acct 9876-5432 and X12-345678');
    expect(t.some((x) => x.startsWith('ACCOUNT:') && x.includes('12345678'))).toBe(true);
    expect(t.some((x) => x.startsWith('ACCOUNT:') && x.includes('X12-345678'))).toBe(true);
  });
  it('treats a date as DOB only after a birth label', () => {
    expect(types('DOB 3/14/1957')).toContain('DOB:3/14/1957');
    expect(types('Meeting on 3/14/2026')).toEqual([]);
    expect(types('Meeting on 3/14/2026', { maskAllDates: true })).toContain('DATE:3/14/2026');
  });
  it('finds street addresses and city state ZIP', () => {
    const t = types('Lives at 4521 Oak Hollow Drive, Naples, FL 34114.');
    expect(t).toEqual(['ADDRESS:4521 Oak Hollow Drive, Naples, FL 34114']);
    expect(types('Send it to Naples, FL 34114 please.')).toContain('ADDRESS:Naples, FL 34114');
  });
  it('does not flag plain money amounts or percentages', () => {
    expect(types('Balance $1,250,000.00, up 12.5% to 1,234,567 shares')).toEqual([]);
  });
});
