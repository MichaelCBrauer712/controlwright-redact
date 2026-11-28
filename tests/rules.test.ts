import { describe, expect, it } from 'vitest';
import { RulesError, Session, applyRules, captureRules, checkRules, emptyRules, openRules, sealRules, type TeamRules } from '../src/core/index.js';

const PASS = 'correct horse battery';

function sample(): TeamRules {
  return {
    ...emptyRules(),
    name: 'Naples office',
    note: 'Kept by operations',
    roster: 'Robert J. Hendricks | Bob\nTRUST: Hendricks Family Trust\nACCOUNT: 4417-8832',
    profiles: ['advisor', 'insurance'],
    allowlist: ['Schwab'],
    customPatterns: [{ name: 'Household number', regex: 'HH-\\d{5}', flags: 'g', type: 'CLIENTID', confidence: 0.95 }],
    columnRules: [{ re: '^hh no$', type: 'CLIENTID', why: 'Household number column' }],
  };
}

describe('sealing and opening', () => {
  it('round trips and carries every field', async () => {
    const blob = await sealRules(sample(), PASS, 100_000);
    const { rules, warnings } = await openRules(blob, PASS);
    expect(warnings).toEqual([]);
    expect(rules).toEqual(sample());
  });
  it('is encrypted: nothing readable sits in the file', async () => {
    const blob = await sealRules(sample(), PASS, 100_000);
    expect(blob).not.toContain('Hendricks');
    expect(blob).not.toContain('4417');
    expect(blob).not.toContain('Naples');
  });
  it('rejects a wrong passphrase with a plain sentence', async () => {
    const blob = await sealRules(sample(), PASS, 100_000);
    await expect(openRules(blob, 'not the passphrase')).rejects.toThrow(/Wrong passphrase/);
  });
  it('refuses a short passphrase when sealing', async () => {
    await expect(sealRules(sample(), 'short')).rejects.toThrow(RulesError);
  });
  it('notices a changed header or changed data', async () => {
    const blob = await sealRules(sample(), PASS, 100_000);
    const j = JSON.parse(blob);
    await expect(openRules(JSON.stringify({ ...j, iterations: 100_001 }), PASS)).rejects.toThrow(/Wrong passphrase|changed/);
    const flipped = Uint8Array.from(atob(j.data), (c) => c.charCodeAt(0));
    flipped[5] ^= 1;
    const bad = { ...j, data: btoa(String.fromCharCode(...flipped)) };
    await expect(openRules(JSON.stringify(bad), PASS)).rejects.toThrow(/Wrong passphrase|changed/);
  });
  it('will not run an absurd number of key derivation rounds', async () => {
    const blob = await sealRules(sample(), PASS, 100_000);
    const j = JSON.parse(blob);
    await expect(openRules(JSON.stringify({ ...j, iterations: 900_000_000 }), PASS)).rejects.toThrow(/will not accept/);
  });
  it('says so when the file is something else', async () => {
    await expect(openRules('not json', PASS)).rejects.toThrow(/not a team rules file/);
    await expect(openRules('{"format":"other"}', PASS)).rejects.toThrow(/not a team rules file/);
    await expect(openRules(JSON.stringify({ format: 'controlwright-redact-rules', v: 2, kdf: 'PBKDF2-SHA256' }), PASS)).rejects.toThrow(/newer version/);
  });
});

describe('checking contents from someone else', () => {
  it('skips an unknown industry with a warning instead of failing', () => {
    const { rules, warnings } = checkRules({ ...sample(), profiles: ['legal', 'mining', 'legal'] });
    expect(rules.profiles).toEqual(['legal']);
    expect(warnings[0]).toMatch(/mining/);
  });
  it('rejects patterns that can freeze the program', () => {
    for (const regex of ['(a+)+$', '(\\d*)*x', '([a-z]+)*end', '(.+){2,}']) {
      expect(() => checkRules({ customPatterns: [{ name: 'bad', regex }] })).toThrow(/repeats a repeat/);
    }
  });
  it('rejects broken or oversized patterns, unknown flags and unknown types', () => {
    expect(() => checkRules({ customPatterns: [{ name: 'x', regex: '(' }] })).toThrow(/not a valid regular expression/);
    expect(() => checkRules({ customPatterns: [{ name: 'x', regex: 'a'.repeat(501) }] })).toThrow(/between 1 and/);
    expect(() => checkRules({ customPatterns: [{ name: 'x', regex: 'a', flags: 'y' }] })).toThrow(/flags/);
    expect(() => checkRules({ customPatterns: [{ name: 'x', regex: 'a', type: 'BOGUS' }] })).toThrow(/not a type/);
    expect(() => checkRules({ columnRules: [{ re: '(', type: 'NAME' }] })).toThrow(/not a valid/);
  });
  it('rejects wrong shapes and too many entries', () => {
    expect(() => checkRules(null)).toThrow(/does not hold team rules/);
    expect(() => checkRules([])).toThrow(/does not hold team rules/);
    expect(() => checkRules({ allowlist: 'Schwab' })).toThrow(/must be a list/);
    expect(() => checkRules({ allowlist: Array(5001).fill('x') })).toThrow(/more than/);
    expect(() => checkRules({ roster: 5 })).toThrow(/must be text/);
  });
  it('ignores unknown extra fields rather than passing them along', () => {
    const { rules } = checkRules({ ...sample(), evil: 'x', __proto__: { polluted: true } });
    expect('evil' in rules).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('using rules in a session', () => {
  it('a loaded file changes what is masked, and capture reproduces it', async () => {
    const blob = await sealRules(sample(), PASS, 100_000);
    const { rules } = await openRules(blob, PASS);
    const s = new Session();
    const stats = applyRules(s, rules);
    expect(stats).toMatchObject({ people: 1, orgs: 1, profiles: 2, patterns: 1, columns: 1 });
    const r = await s.scrubText('Bob called about household HH-20871 and his Schwab account 4417-8832. Policy number: HO3-4481920-01.');
    expect(r.text).toContain('[NAME_1_FIRST]');
    expect(r.text).toContain('[CLIENTID_1]');
    expect(r.text).toContain('Schwab');
    expect(r.text).toContain('[ACCOUNT_1]');
    expect(r.text).toContain('[POLICY_1]');
    const again = captureRules(s, rules.name, rules.note);
    expect(again.roster).toBe(rules.roster);
    expect(again.profiles).toEqual(rules.profiles);
    expect(again.customPatterns).toEqual(rules.customPatterns);
    expect(again.columnRules).toEqual(rules.columnRules);
  });
  it('a firm column rule masks its own header in a spreadsheet', async () => {
    const s = new Session();
    applyRules(s, sample());
    const r = await s.scrubCsv('HH No,Notes\n20871,hello\n20872,world');
    expect(r.text.split('\n')[1]).toBe('[CLIENTID_1],hello');
  });
  it('a loaded file replaces the earlier rules, it does not pile on top', async () => {
    const s = new Session();
    applyRules(s, sample());
    applyRules(s, { ...emptyRules(), allowlist: [] });
    expect(s.settings.profiles).toEqual([]);
    expect(s.settings.customPatterns).toEqual([]);
    const r = await s.scrubText('Household HH-20871.');
    expect(r.text).toBe('Household HH-20871.');
  });
});
