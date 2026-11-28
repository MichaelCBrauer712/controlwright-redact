import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';
import { LimitError, PLAN_LIMITS, type LicenseState } from '../src/license/license.js';

const demo: LicenseState = { status: 'demo', plan: 'demo', limits: PLAN_LIMITS.demo, message: 'Demo.' };

describe('Session.check', () => {
  it('counts what would be masked and changes nothing', async () => {
    const s = new Session();
    const before = s.vault.entries.size;
    const r = await s.check('Robert J. Hendricks, SSN 412-67-9034, email rhendricks@example.com.');
    expect(r.items).toBeGreaterThanOrEqual(2);
    expect(r.counts.SSN).toBe(1);
    expect(r.counts.EMAIL).toBe(1);
    expect(s.vault.entries.size).toBe(before);
    // No token number was used up: the first real mask is still number 1.
    const real = await s.scrubText('SSN 412-67-9034');
    expect(real.text).toContain('[SSN_1]');
  });

  it('finds nothing in plain text and in text that is already masked', async () => {
    const s = new Session();
    expect((await s.check('What is the capital of France?')).items).toBe(0);
    expect((await s.check('Call [NAME_1] about [ACCOUNT_1] and [SSN_1].')).items).toBe(0);
  });

  it('sees the client list and the industry profiles', async () => {
    const s = new Session();
    s.setRoster('Dana Whitfield | Dana');
    s.settings.profiles = ['insurance'];
    const r = await s.check('Dana asked about policy number HO3-4481920-01.');
    expect(r.counts.POLICY).toBe(1);
    expect(r.items).toBeGreaterThanOrEqual(2);
  });

  it('respects the plan limit on text size like a real mask would', async () => {
    const s = new Session();
    s.license = demo;
    await expect(s.check('x'.repeat(PLAN_LIMITS.demo.maxChars + 1))).rejects.toBeInstanceOf(LimitError);
  });
});
