import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getStripe, userFrom } from './_lib/clients.js';
import { need, PRICE_ENV } from './_lib/env.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).end();
    return;
  }
  const user = await userFrom(req);
  if (!user) {
    res.status(401).json({ error: 'Sign in first.' });
    return;
  }
  const body = (typeof req.body === 'object' && req.body ? req.body : {}) as { plan?: string; holder?: string; seats?: number };
  const plan = body.plan as keyof typeof PRICE_ENV;
  if (!(plan in PRICE_ENV)) {
    res.status(400).json({ error: 'Choose a plan.' });
    return;
  }
  const holder = String(body.holder ?? '').trim().slice(0, 120);
  if (!holder) {
    res.status(400).json({ error: 'Enter the name the license is for.' });
    return;
  }
  const seats = plan === 'firm' ? Math.min(500, Math.max(1, Math.floor(Number(body.seats) || 1))) : 1;
  const site = need('SITE_URL').replace(/\/$/, '');
  try {
    const session = await getStripe().checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: need(PRICE_ENV[plan]), quantity: plan === 'firm' ? seats : 1 }],
      client_reference_id: user.id,
      customer_email: user.email ?? undefined,
      subscription_data: { metadata: { plan, holder, seats: String(seats), user_id: user.id } },
      success_url: `${site}/account.html?paid=1`,
      cancel_url: `${site}/account.html`,
    });
    res.status(200).json({ url: session.url });
  } catch (e) {
    console.error('checkout failed', (e as Error).message);
    res.status(500).json({ error: 'Could not start checkout.' });
  }
}
