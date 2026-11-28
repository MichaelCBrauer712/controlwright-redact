import type { SupabaseClient } from '@supabase/supabase-js';
import type { LicenseRow, Store } from './billing.js';

function check(error: { message: string } | null, what: string): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function supabaseStore(db: SupabaseClient): Store {
  return {
    async claimEvent(id, type) {
      const { error } = await db.from('stripe_events').insert({ id, type });
      if (!error) return true;
      if ((error as { code?: string }).code === '23505') return false; // already handled
      throw new Error(`stripe_events: ${error.message}`);
    },
    async upsertCustomer(c) {
      const { error } = await db.from('customers').upsert({ user_id: c.userId, stripe_customer_id: c.stripeCustomerId, email: c.email }, { onConflict: 'user_id' });
      check(error, 'customers');
    },
    async saveLicense(row: LicenseRow) {
      const { error } = await db.from('licenses').insert(row);
      check(error, 'licenses');
    },
    async markCanceled(subscriptionId) {
      const { error } = await db.from('licenses').update({ status: 'canceled' }).eq('stripe_subscription_id', subscriptionId);
      check(error, 'licenses');
    },
  };
}
