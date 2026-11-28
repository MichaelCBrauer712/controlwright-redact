import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';
import { Roster } from '../src/core/roster.js';
import { Vault } from '../src/core/vault.js';

const ROSTER = `Robert J. Smith | Bob
Mary Smith
Linda Hargrove-Cole
The Smith Family Revocable Trust
ACCOUNT: 1234-5678
SSN: 123-45-6789
EMAIL: bob.smith@gmail.com
ALLOW: Mike Torres`;

function session() {
  const s = new Session();
  s.setRoster(ROSTER);
  return s;
}

describe('roster parsing', () => {
  it('reads people, orgs, ids and allow lines', () => {
    const r = Roster.parse(ROSTER);
    expect(r.stats()).toMatchObject({ people: 3, orgs: 1, ids: 3, allow: 1 });
  });
  it('splits couples', () => {
    const r = Roster.parse('Robert and Mary Jones');
    expect(r.entities.length).toBe(2);
  });
});

describe('roster matching', () => {
  it('masks exact names, aliases, nicknames and possessives', async () => {
    const s = session();
    const r = await s.scrubText('Robert Smith met Bob today. Bob\'s plan is fine. Linda Hargrove-Cole agreed.');
    expect(r.text).not.toMatch(/Smith|Bob|Robert|Linda|Hargrove/);
  });
  it('masks a misspelled surname', async () => {
    const s = session();
    const r = await s.scrubText('Mr. Smyth called.');
    expect(r.text).not.toContain('Smyth');
  });
  it('masks reversed names', async () => {
    const s = session();
    const r = await s.scrubText('Client: Smith, Robert J.');
    expect(r.text).not.toMatch(/Smith|Robert/);
  });
  it('keeps allowlisted names', async () => {
    const s = session();
    const r = await s.scrubText('Mike Torres will call. Schwab holds the account.');
    expect(r.text).toContain('Mike Torres');
    expect(r.text).toContain('Schwab');
  });
  it('does not mask the common word "smith" inside other words', async () => {
    const s = session();
    const r = await s.scrubText('The blacksmithing class met.');
    expect(r.text).toContain('blacksmithing');
  });
  it('masks IDs from the roster even without a label', async () => {
    const s = session();
    const r = await s.scrubText('Number 123456789 and 123-45-6789 and 1234-5678.');
    expect(r.text).not.toMatch(/123-45-6789|1234-5678/);
  });
});

describe('name guessing', () => {
  it('finds names after titles, salutations and in signatures', async () => {
    const s = new Session();
    const r = await s.scrubText('Dear Margaret Whitfield,\n\nDr. Patel agreed.\n\nBest,\nDana Reyes');
    expect(r.text).not.toMatch(/Margaret|Whitfield|Patel|Dana|Reyes/);
  });
  it('does not mask custodians or ordinary capitalised words', async () => {
    const s = new Session();
    const r = await s.scrubText('Charles Schwab and Morgan Stanley hold assets. On Monday we reviewed January statements.');
    expect(r.text).toBe('Charles Schwab and Morgan Stanley hold assets. On Monday we reviewed January statements.');
  });
  it('can turn name guessing off', async () => {
    const s = new Session();
    s.settings.guessNames = false;
    const r = await s.scrubText('Dear Margaret Whitfield,');
    expect(r.text).toContain('Margaret');
  });
});

describe('vault and restore', () => {
  it('uses the same token for the same value and restores it', async () => {
    const s = session();
    const text = 'SSN 123-45-6789 repeated: 123-45-6789. Email bob.smith@gmail.com.';
    const r = await s.scrubText(text);
    expect(r.text.match(/\[SSN_1\]/g)?.length).toBe(2);
    expect(s.restore(r.text).text).toBe(text);
  });
  it('restores tokens an AI typed back with odd brackets', async () => {
    const s = session();
    const r = await s.scrubText('Call Bob Smith at (239) 555-0147.');
    const ai = r.text.replace(/\[(\w+)\]/g, '$1').replace('NAME_1', '\\[NAME_1\\]');
    const out = s.restore(ai).text;
    expect(out).toContain('555-0147');
  });
  it('reports unknown tokens', async () => {
    const s = session();
    const out = s.restore('Hello [NAME_99]');
    expect(out.unknown).toContain('[NAME_99]');
  });
  it('round trips through an encrypted vault file', async () => {
    const s = session();
    const r = await s.scrubText('Bob Smith SSN 123-45-6789');
    const file = await s.vault.encrypt('correct horse battery staple');
    const v2 = await Vault.decrypt(file, 'correct horse battery staple');
    expect(v2.restore(r.text).text).toBe('Bob Smith SSN 123-45-6789');
    await expect(Vault.decrypt(file, 'wrong')).rejects.toThrow();
  });
});

describe('residual check', () => {
  it('flags a name that slipped through and respects the allow list', async () => {
    const s = new Session();
    s.setRoster('ALLOW: Mike Torres');
    const r = await s.scrubText('Mike Torres asked about Quillfeather yesterday.');
    const words = r.leftovers.map((l) => l.text);
    expect(words).toContain('Quillfeather');
    expect(words).not.toContain('Mike');
    expect(words).not.toContain('Torres');
  });
});
