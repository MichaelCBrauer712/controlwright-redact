/** Read a required setting. The error names the setting and never prints its value. */
export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing setting ${name}`);
  return v;
}

export const PRICE_ENV = { solo: 'STRIPE_PRICE_SOLO', firm: 'STRIPE_PRICE_FIRM', container: 'STRIPE_PRICE_CONTAINER' } as const;
