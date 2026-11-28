import type { VercelRequest, VercelResponse } from '@vercel/node';
import type Stripe from 'stripe';
import { handleEvent, type PaidPlan, type SubscriptionInfo } from './_lib/billing.js';
import { getAdmin, getStripe } from './_lib/clients.js';
import { need } from './_lib/env.js';
import { supabaseStore } from './_lib/store.js';

// Stripe signs the exact bytes it sends, so the body must not be parsed first.
export const config = { api: { bodyParser: false } };

async function raw(req: VercelRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks);
}

async function getSubscription(id: string): Promise<SubscriptionInfo> {
  const stripe = getStripe();
  const s = await stripe.subscriptions.retrieve(id, { expand: ['customer'] });
  const item = s.items.data[0];
  const end = item?.current_period_end ?? (s as unknown as { current_period_end?: number }).current_period_end;
  if (!end) throw new Error('Subscription has no period end');
  const plan = s.metadata.plan as PaidPlan;
  if (!['solo', 'firm', 'container'].includes(plan)) throw new Error('Subscription has no known plan');
  const customer = s.customer as Stripe.Customer | string;
  return {
    id: s.id,
    customerId: typeof customer === 'string' ? customer : customer.id,
    status: s.status,
    periodEnd: new Date(end * 1000),
    plan,
    holder: s.metadata.holder || (typeof customer === 'string' ? 'Customer' : (customer.name ?? 'Customer')),
    seats: Math.max(1, parseInt(s.metadata.seats ?? '1', 10) || 1),
    userId: s.metadata.user_id || null,
    email: typeof customer === 'string' ? null : (customer.email ?? null),
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(await raw(req), String(req.headers['stripe-signature'] ?? ''), need('STRIPE_WEBHOOK_SECRET'));
  } catch {
    res.status(400).json({ error: 'Bad signature' });
    return;
  }
  try {
    const outcome = await handleEvent(event as never, {
      store: supabaseStore(getAdmin()),
      getSubscription,
      privateKey: need('LICENSE_PRIVATE_KEY'),
      graceDays: parseInt(process.env.LICENSE_GRACE_DAYS ?? '14', 10),
    });
    res.status(200).json({ ok: true, outcome });
  } catch (e) {
    // A 500 makes Stripe retry later, which is what we want for a temporary failure.
    console.error('webhook failed', event.id, (e as Error).message);
    res.status(500).json({ error: 'Could not handle the event' });
  }
}
