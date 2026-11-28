import { beforeAll, describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';
import { checkLicense, generateKeyPair, issueLicense, LimitError, PLAN_LIMITS, type LicensePayload } from '../src/license/license.js';

let kp: { publicKey: string; privateKey: string };
let other: { publicKey: string; privateKey: string };
const base: LicensePayload = { v: 1, id: 'abc123', plan: 'firm', holder: 'Test Advisors LLC', seats: 5, issued: '2026-01-01', expires: '2026-12-31' };
const mid = new Date('2026-06-15T12:00:00Z');

beforeAll(async () => {
  kp = await generateKeyPair();
  other = await generateKeyPair();
});

describe('license keys', () => {
  it('accepts a good key and reports the plan, holder and days left', async () => {
    const key = await issueLicense(base, kp.privateKey);
    const s = await checkLicense(key, kp.publicKey, mid);
    expect(s.status).toBe('licensed');
    expect(s.plan).toBe('firm');
    expect(s.limits.server).toBe(true);
    expect(s.message).toContain('Test Advisors LLC');
    expect(s.daysLeft).toBe(200);
  });

  it('is still valid on the whole expiry day and expired the day after', async () => {
    const key = await issueLicense(base, kp.privateKey);
    expect((await checkLicense(key, kp.publicKey, new Date('2026-12-31T23:30:00Z'))).status).toBe('licensed');
    const late = await checkLicense(key, kp.publicKey, new Date('2027-01-01T00:00:01Z'));
    expect(late.status).toBe('expired');
    expect(late.plan).toBe('demo');
    expect(late.message).toContain('expired on 2026-12-31');
  });

  it('refuses a key signed by someone else', async () => {
    const key = await issueLicense(base, other.privateKey);
    const s = await checkLicense(key, kp.publicKey, mid);
    expect(s.status).toBe('invalid');
    expect(s.plan).toBe('demo');
  });

  it('refuses a key whose payload was edited to a bigger plan', async () => {
    const key = await issueLicense({ ...base, plan: 'solo' }, kp.privateKey);
    const [p, body, sig] = key.split('.');
    const edited = btoa(JSON.stringify({ ...base, plan: 'container' })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect((await checkLicense([p, edited, sig].join('.'), kp.publicKey, mid)).status).toBe('invalid');
    expect(body).not.toBe(edited);
  });

  it('refuses a key that is not yet valid, and tolerates a day of clock difference', async () => {
    const key = await issueLicense(base, kp.privateKey);
    expect((await checkLicense(key, kp.publicKey, new Date('2025-11-01T00:00:00Z'))).status).toBe('invalid');
    expect((await checkLicense(key, kp.publicKey, new Date('2025-12-31T18:00:00Z'))).status).toBe('licensed');
  });

  it('handles empty, junk and pasted keys with line breaks', async () => {
    expect((await checkLicense('', kp.publicKey)).status).toBe('demo');
    expect((await checkLicense(undefined, kp.publicKey)).status).toBe('demo');
    expect((await checkLicense('not a key', kp.publicKey)).status).toBe('invalid');
    expect((await checkLicense('CWR1.@@@.@@@', kp.publicKey)).status).toBe('invalid');
    const key = await issueLicense(base, kp.privateKey);
    const wrapped = key.replace(/(.{40})/g, '$1\n  ');
    expect((await checkLicense(wrapped, kp.publicKey, mid)).status).toBe('licensed');
  });

  it('never grants demo as a signed plan', async () => {
    const key = await issueLicense({ ...base, plan: 'demo' as never }, kp.privateKey);
    expect((await checkLicense(key, kp.publicKey, mid)).status).toBe('invalid');
  });
});

describe('limits in a session', () => {
  async function demoSession() {
    const s = new Session();
    s.license = await checkLicense(null, kp.publicKey);
    return s;
  }

  it('lets the demo scrub short text but not long text', async () => {
    const s = await demoSession();
    await expect(s.scrubText('SSN 412-67-9034')).resolves.toBeTruthy();
    await expect(s.scrubText('x'.repeat(PLAN_LIMITS.demo.maxChars + 1))).rejects.toBeInstanceOf(LimitError);
  });

  it('limits rows, roster size and Excel in the demo', async () => {
    const s = await demoSession();
    const csv = 'Name,SSN\n' + Array.from({ length: 80 }, (_, i) => `P${i},412-67-90${String(i).padStart(2, '0')}`).join('\n');
    await expect(s.scrubCsv(csv)).rejects.toMatchObject({ limit: 'maxRows' });
    expect(() => s.setRoster(Array.from({ length: 40 }, (_, i) => `Person Number${i}`).join('\n'))).toThrow(/Client lists longer/);
    await expect(s.scrubXlsx(new Uint8Array(4))).rejects.toMatchObject({ limit: 'xlsx' });
  });

  it('removes the limits for a licensed plan', async () => {
    const s = new Session();
    s.license = await checkLicense(await issueLicense({ ...base, plan: 'solo' }, kp.privateKey), kp.publicKey, mid);
    const long = 'Call 239-555-0148. '.repeat(500);
    expect((await s.scrubText(long)).text).not.toContain('239-555-0148');
  });

  it('is open by default so tests and development builds are unaffected', async () => {
    const s = new Session();
    expect((await s.scrubText('x '.repeat(5000))).text.length).toBeGreaterThan(4000);
  });
});
