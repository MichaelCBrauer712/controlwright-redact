-- Controlwright Redact account and license tables.
-- Nothing here ever holds client text. The app page never talks to this database.

create table public.customers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text unique,
  email text,
  created_at timestamptz not null default now()
);

create table public.licenses (
  id text primary key,
  user_id uuid references auth.users (id) on delete set null,
  stripe_subscription_id text,
  stripe_customer_id text,
  plan text not null check (plan in ('solo', 'firm', 'container')),
  holder text not null,
  seats integer not null default 1 check (seats >= 1),
  issued date not null,
  expires date not null,
  key text not null,
  status text not null default 'active' check (status in ('active', 'canceled')),
  created_at timestamptz not null default now()
);
create index licenses_subscription_idx on public.licenses (stripe_subscription_id);
create index licenses_user_idx on public.licenses (user_id, created_at desc);

-- Stripe sends the same event more than once at times. This table makes handling safe to repeat.
create table public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

alter table public.customers enable row level security;
alter table public.licenses enable row level security;
alter table public.stripe_events enable row level security;

-- A signed in person can read their own rows. Only the server, using the service role, can write.
create policy "read own customer row" on public.customers for select to authenticated using (user_id = (select auth.uid()));
create policy "read own licenses" on public.licenses for select to authenticated using (user_id = (select auth.uid()));
-- stripe_events has no policy on purpose: no client can read or write it.
