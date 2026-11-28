# Hosted account site

This folder is code only. Nothing in it has been deployed, and nothing has been created in any Supabase, Stripe or Vercel account. Every step in "To go live" needs Michael's approval first.

## What it does

A separate site for accounts, billing and license keys. It never receives client text. The Redact app is served as a plain static file at `/app.html` with its own security policy that blocks every network connection, so the app cannot reach this site even if it wanted to. People move a license key from the account page to the app by copy and paste.

Pages
* `/` a plain landing page with two links
* `/app.html` the Redact app, built by the main project with license enforcement on
* `/account.html` email sign in (one time link, no passwords), shows the current license key, buy a plan, manage billing

Functions (`api/`)
* `checkout.ts` creates a Stripe Checkout session for a plan, for the signed in person
* `portal.ts` opens the Stripe billing portal
* `stripe-webhook.ts` verifies Stripe's signature, then issues or renews a license key (`_lib/billing.ts`, tested in `tests/hosted.test.ts`)

Database (`supabase/migrations/0001_init.sql`): `customers`, `licenses`, `stripe_events`, all with row level security. A signed in person can read only their own rows. Only the webhook, using the service role, can write.

## How licenses are issued

When checkout completes, the webhook signs a key that runs through the end of the paid period plus a grace period (14 days by default). Each renewal payment signs a new key with the new end date and it appears on the account page. Keys cannot be revoked offline, so a canceled subscription simply stops getting new keys and the old one expires. Because the app checks keys without a network, someone on monthly billing would have to paste a new key every month. Annual plans avoid that, and are the recommendation.

## Settings

Public, used at build time: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SITE_URL`, `CW_LICENSE_PUBKEY`, `CW_ENFORCE_LICENSE=1`.
Secret, used by the functions only: `SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_SOLO`, `STRIPE_PRICE_FIRM`, `STRIPE_PRICE_CONTAINER`, `LICENSE_PRIVATE_KEY`, optional `LICENSE_GRACE_DAYS`.

`LICENSE_PRIVATE_KEY` is the signing key from `npm run license -- keygen`. Putting it in the webhook lets keys be issued automatically, and it means anyone who can read that Vercel secret can mint licenses. The alternative is to keep it offline and issue keys by hand with `npm run license -- issue`, which does not scale past a handful of customers.

## To go live (each step needs approval)

1. Decide plans and prices. Edit `PLAN_LIMITS` in `src/license/license.ts` to match.
2. Create a Supabase project (monthly cost), apply `supabase/migrations/0001_init.sql`, turn on email sign in, set the site URL and redirect URL.
3. In Stripe, create three recurring prices (annual recommended) and a webhook endpoint at `https://<site>/api/stripe-webhook` for `checkout.session.completed`, `invoice.paid` and `customer.subscription.deleted`. Turn on the billing portal.
4. Generate the signing key pair on his own computer. Keep the private key in his password manager.
5. Create the Vercel project with root directory `hosted` (keep "include source files outside the root directory" on), add the settings above, and deploy. Point a domain at it.
6. Test with Stripe test mode and a test card end to end before switching to live mode.
7. Before selling: terms of service, privacy policy and a data processing addendum reviewed by his attorney, and E&O insurance.

## Local checks

```bash
npm install                      # in this folder
npm run typecheck
SUPABASE_URL=https://x.supabase.co SUPABASE_ANON_KEY=x SITE_URL=https://x.example npm run build
python3 ../tests/e2e/test_hosted.py   # from the project root, builds with dummy values and loads the page in Chrome
```
