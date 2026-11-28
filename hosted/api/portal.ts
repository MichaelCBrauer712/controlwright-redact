import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getAdmin, getStripe, userFrom } from './_lib/clients.js';
import { need } from './_lib/env.js';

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
  const { data } = await getAdmin().from('customers').select('stripe_customer_id').eq('user_id', user.id).maybeSingle();
  if (!data?.stripe_customer_id) {
    res.status(404).json({ error: 'No subscription found for this account.' });
    return;
  }
  try {
    const s = await getStripe().billingPortal.sessions.create({ customer: data.stripe_customer_id, return_url: `${need('SITE_URL').replace(/\/$/, '')}/account.html` });
    res.status(200).json({ url: s.url });
  } catch (e) {
    console.error('portal failed', (e as Error).message);
    res.status(500).json({ error: 'Could not open billing.' });
  }
}
