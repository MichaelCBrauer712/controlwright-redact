import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import type { VercelRequest } from '@vercel/node';
import { need } from './env.js';

let stripe: Stripe | null = null;
export function getStripe(): Stripe {
  stripe ??= new Stripe(need('STRIPE_SECRET_KEY'));
  return stripe;
}

let admin: SupabaseClient | null = null;
/** Full access client. Server only, never sent to a browser. */
export function getAdmin(): SupabaseClient {
  admin ??= createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

/** The signed in person behind a request, or null. */
export async function userFrom(req: VercelRequest): Promise<{ id: string; email: string | null } | null> {
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''));
  if (!m) return null;
  const { data, error } = await getAdmin().auth.getUser(m[1].trim());
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}
