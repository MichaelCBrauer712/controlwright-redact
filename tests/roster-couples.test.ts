import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';

function session(roster: string): Session {
  const s = new Session();
  s.settings.guessNames = false;
  s.setRoster(roster);
  return s;
}

describe('couples and middle initials in the client list', () => {
  it('keeps spouses apart when the first name carries a middle initial', async () => {
    const s = session('Robert J. and Margaret A. Whitfield\nRobert J. Whitfield\nMargaret A. Whitfield');
    const a = await s.scrubText('Robert J. Whitfield');
    const b = await s.scrubText('Margaret A. Whitfield');
    expect(a.text).toMatch(/^\[NAME_\d+\]$/);
    expect(b.text).toMatch(/^\[NAME_\d+\]$/);
    expect(a.text).not.toBe(b.text);
    expect(s.restore(a.text).text).toBe('Robert J. Whitfield');
    expect(s.restore(b.text).text).toBe('Margaret A. Whitfield');
  });

  it('reads two full names joined by and as two people', async () => {
    const s = session('Robert J. Whitfield and Margaret A. Whitfield');
    const r = await s.scrubText('Registration: Robert J. Whitfield and Margaret A. Whitfield JTWROS');
    const tokens = r.text.match(/\[NAME_\d+\]/g) ?? [];
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).not.toBe(tokens[1]);
    expect(s.restore(r.text).text).toBe('Registration: Robert J. Whitfield and Margaret A. Whitfield JTWROS');
  });

  it('gives one token to a person listed alone and again in a household line', async () => {
    const s = session('Robert J. and Margaret A. Whitfield\nRobert J. Whitfield');
    const house = await s.scrubText('Robert J. and Margaret A. Whitfield');
    const alone = await s.scrubText('Robert J. Whitfield');
    const robertInHouse = /^\[(NAME_\d+)(?:_FIRST)?\]/.exec(house.text)?.[1];
    expect(robertInHouse).toBeTruthy();
    expect(alone.text).toBe(`[${robertInHouse}]`);
    expect(s.restore(house.text).text).toBe('Robert J. and Margaret A. Whitfield');
  });

  it('does not merge two different people who share a surname', async () => {
    const s = session('Robert Whitfield\nMargaret Whitfield');
    const a = await s.scrubText('Robert Whitfield');
    const b = await s.scrubText('Margaret Whitfield');
    expect(a.text).not.toBe(b.text);
  });
});
