import { beforeAll, describe, expect, it } from 'vitest';
import { handleEvent, licenseFor, type BillingDeps, type LicenseRow, type Store, type SubscriptionInfo } from '../hosted/api/_lib/billing.js';
import { checkLicense, generateKeyPair } from '../src/license/license.js';

let kp: { publicKey: string; privateKey: string };
beforeAll(async () => {
  kp = await generateKeyPair();
});

function memory() {
  const events = new Set<string>();
  const licenses: LicenseRow[] = [];
  const customers: Array<{ userId: string; stripeCustomerId: string; email: string | null }> = [];
  const canceled: string[] = [];
  const store: Store = {
    async claimEvent(id) {
      if (events.has(id)) return false;
      events.add(id);
      return true;
    },
    async upsertCustomer(c) {
      customers.push(c);
    },
    async saveLicense(r) {
      licenses.push(r);
    },
    async markCanceled(id) {
      canceled.push(id);
    },
  };
  return { store, licenses, customers, canceled };
}

const NOW = new Date('2026-12-01T10:00:00Z');
const sub = (over: Partial<SubscriptionInfo> = {}): SubscriptionInfo => ({
  id: 'sub_1', customerId: 'cus_1', status: 'active', periodEnd: new Date('2027-12-01T00:00:00Z'), plan: 'firm', holder: 'Acme Advisors', seats: 4, userId: 'user-1', email: 'a@acme.test', ...over,
});

function deps(m: ReturnType<typeof memory>, s = sub()): BillingDeps {
  return { store: m.store, getSubscription: async () => s, privateKey: kp.privateKey, graceDays: 14, now: () => NOW, newId: () => 'id0001' };
}

const checkout = (id = 'evt_1', subscription: unknown = 'sub_1') => ({ id, type: 'checkout.session.completed', data: { object: { subscription } } });

describe('billing webhook logic', () => {
  it('issues a valid license through the period end plus grace when checkout completes', async () => {
    const m = memory();
    expect(await handleEvent(checkout(), deps(m))).toBe('issued');
    expect(m.licenses).toHaveLength(1);
    const row = m.licenses[0];
    expect(row.expires).toBe('2027-12-15');
    expect(row.plan).toBe('firm');
    const state = await checkLicense(row.key, kp.publicKey, new Date('2027-12-10T00:00:00Z'));
    expect(state.status).toBe('licensed');
    expect(state.license?.holder).toBe('Acme Advisors');
    expect(m.customers).toEqual([{ userId: 'user-1', stripeCustomerId: 'cus_1', email: 'a@acme.test' }]);
  });

  it('handles a repeated event once', async () => {
    const m = memory();
    expect(await handleEvent(checkout(), deps(m))).toBe('issued');
    expect(await handleEvent(checkout(), deps(m))).toBe('duplicate');
    expect(m.licenses).toHaveLength(1);
  });

  it('issues a fresh key on a renewal invoice but not on the first invoice', async () => {
    const m = memory();
    const renewal = { id: 'evt_2', type: 'invoice.paid', data: { object: { subscription: 'sub_1', billing_reason: 'subscription_cycle' } } };
    const first = { id: 'evt_3', type: 'invoice.paid', data: { object: { subscription: 'sub_1', billing_reason: 'subscription_create' } } };
    expect(await handleEvent(first, deps(m))).toBe('ignored');
    expect(await handleEvent(renewal, deps(m, sub({ periodEnd: new Date('2028-12-01T00:00:00Z') })))).toBe('renewed');
    expect(m.licenses).toHaveLength(1);
    expect(m.licenses[0].expires).toBe('2028-12-15');
  });

  it('reads the subscription from the newer invoice layout too', async () => {
    const m = memory();
    const ev = { id: 'evt_4', type: 'invoice.paid', data: { object: { billing_reason: 'subscription_cycle', parent: { subscription_details: { subscription: 'sub_1' } } } } };
    expect(await handleEvent(ev, deps(m))).toBe('renewed');
  });

  it('records a cancellation without touching issued keys', async () => {
    const m = memory();
    expect(await handleEvent({ id: 'evt_5', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } }, deps(m))).toBe('canceled');
    expect(m.canceled).toEqual(['sub_1']);
  });

  it('ignores one time payments, unrelated events and unpaid subscriptions', async () => {
    const m = memory();
    expect(await handleEvent(checkout('evt_6', null), deps(m))).toBe('ignored');
    expect(await handleEvent({ id: 'evt_7', type: 'charge.refunded', data: { object: {} } }, deps(m))).toBe('ignored');
    expect(await handleEvent(checkout('evt_8'), deps(m, sub({ status: 'past_due' })))).toBe('ignored');
    expect(m.licenses).toHaveLength(0);
  });

  it('licenseFor writes a key the program accepts for the plan it was sold as', async () => {
    const m = memory();
    for (const plan of ['solo', 'firm', 'container'] as const) {
      const row = await licenseFor(sub({ plan }), deps(m));
      const s = await checkLicense(row.key, kp.publicKey, NOW);
      expect(s.plan).toBe(plan);
    }
  });
});
