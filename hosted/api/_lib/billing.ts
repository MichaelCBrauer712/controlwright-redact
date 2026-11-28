import { issueLicense, type LicensePayload } from '../../../src/license/license.js';

export type PaidPlan = LicensePayload['plan'];

export interface SubscriptionInfo {
  id: string;
  customerId: string;
  status: string;
  /** End of the paid period. */
  periodEnd: Date;
  plan: PaidPlan;
  holder: string;
  seats: number;
  userId: string | null;
  email: string | null;
}

export interface LicenseRow {
  id: string;
  user_id: string | null;
  stripe_subscription_id: string;
  stripe_customer_id: string;
  plan: PaidPlan;
  holder: string;
  seats: number;
  issued: string;
  expires: string;
  key: string;
  status: 'active' | 'canceled';
}

/** What the webhook needs from storage. The Supabase version is in store.ts, tests use a memory version. */
export interface Store {
  /** True the first time an event id is seen, false for a repeat. */
  claimEvent(id: string, type: string): Promise<boolean>;
  upsertCustomer(c: { userId: string; stripeCustomerId: string; email: string | null }): Promise<void>;
  saveLicense(row: LicenseRow): Promise<void>;
  markCanceled(subscriptionId: string): Promise<void>;
}

export interface BillingDeps {
  store: Store;
  getSubscription(id: string): Promise<SubscriptionInfo>;
  privateKey: string;
  /** Days a key stays valid after the paid period ends, so a late card or a slow update does not stop work. */
  graceDays: number;
  now?: () => Date;
  newId?: () => string;
}

export interface StripeEventLike {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

const DAY = 86_400_000;
const day = (d: Date) => d.toISOString().slice(0, 10);

function randomId(): string {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Sign a license that runs through the end of the paid period plus the grace days. */
export async function licenseFor(sub: SubscriptionInfo, deps: BillingDeps): Promise<LicenseRow> {
  const now = (deps.now ?? (() => new Date()))();
  const payload: LicensePayload = {
    v: 1,
    id: (deps.newId ?? randomId)(),
    plan: sub.plan,
    holder: sub.holder,
    seats: sub.seats,
    issued: day(now),
    expires: day(new Date(sub.periodEnd.getTime() + deps.graceDays * DAY)),
  };
  const key = await issueLicense(payload, deps.privateKey);
  return {
    id: payload.id,
    user_id: sub.userId,
    stripe_subscription_id: sub.id,
    stripe_customer_id: sub.customerId,
    plan: sub.plan,
    holder: sub.holder,
    seats: sub.seats,
    issued: payload.issued,
    expires: payload.expires,
    key,
    status: 'active',
  };
}

export type Outcome = 'issued' | 'renewed' | 'canceled' | 'ignored' | 'duplicate';

/** Turn one Stripe event into the right change. Safe to call twice with the same event. */
export async function handleEvent(event: StripeEventLike, deps: BillingDeps): Promise<Outcome> {
  const wanted = ['checkout.session.completed', 'invoice.paid', 'customer.subscription.deleted'];
  if (!wanted.includes(event.type)) return 'ignored';
  if (!(await deps.store.claimEvent(event.id, event.type))) return 'duplicate';
  const obj = event.data.object;

  if (event.type === 'customer.subscription.deleted') {
    await deps.store.markCanceled(String(obj.id));
    return 'canceled';
  }

  const subId = event.type === 'checkout.session.completed' ? obj.subscription : (obj.subscription ?? (obj.parent as { subscription_details?: { subscription?: string } } | undefined)?.subscription_details?.subscription);
  if (typeof subId !== 'string' || !subId) return 'ignored'; // a one time payment, not ours

  // A renewal invoice for the first payment arrives together with the checkout event. Only the checkout makes the first key.
  if (event.type === 'invoice.paid' && obj.billing_reason === 'subscription_create') return 'ignored';

  const sub = await deps.getSubscription(subId);
  if (!['active', 'trialing'].includes(sub.status)) return 'ignored';
  const row = await licenseFor(sub, deps);
  if (sub.userId) {
    await deps.store.upsertCustomer({ userId: sub.userId, stripeCustomerId: sub.customerId, email: sub.email });
  }
  await deps.store.saveLicense(row);
  return event.type === 'checkout.session.completed' ? 'issued' : 'renewed';
}
