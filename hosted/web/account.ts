import { createClient, type Session } from '@supabase/supabase-js';

declare const __SUPABASE_URL__: string;
declare const __SUPABASE_ANON_KEY__: string;
declare const __SITE_URL__: string;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const say = (id: string, text: string, tone: '' | 'ok' | 'bad' = ''): void => {
  const e = $(id);
  e.textContent = text;
  e.className = tone ? tone : 'muted';
};

const PLANS: Array<{ id: 'solo' | 'firm' | 'container'; name: string; text: string }> = [
  { id: 'solo', name: 'Solo', text: 'The web app and command line on your own computer. No limits on size, includes Excel.' },
  { id: 'firm', name: 'Firm', text: 'Everything in Solo, plus the local server and API so your tools can call it. Priced for several people.' },
  { id: 'container', name: 'Container', text: 'Everything in Firm, plus the container image to run inside your own cloud account.' },
];

const db = createClient(__SUPABASE_URL__, __SUPABASE_ANON_KEY__, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } });
let session: Session | null = null;
let chosen: (typeof PLANS)[number]['id'] = 'solo';

function renderPlans(): void {
  const box = $('plans');
  box.replaceChildren();
  for (const p of PLANS) {
    const label = document.createElement('label');
    label.className = 'plan';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'plan';
    input.checked = p.id === chosen;
    input.addEventListener('change', () => {
      chosen = p.id;
      $('seatsRow').classList.toggle('hidden', chosen !== 'firm');
    });
    const name = document.createElement('b');
    name.textContent = p.name;
    label.append(input, name, document.createElement('br'), document.createTextNode(p.text));
    box.append(label);
  }
  $('seatsRow').classList.toggle('hidden', chosen !== 'firm');
}

async function post(path: string, body: unknown): Promise<{ url?: string; error?: string }> {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${session?.access_token ?? ''}` }, body: JSON.stringify(body) });
  return (await res.json().catch(() => ({ error: 'Unexpected answer.' }))) as { url?: string; error?: string };
}

async function loadLicenses(): Promise<void> {
  const { data, error } = await db.from('licenses').select('plan,holder,seats,expires,key,status').order('created_at', { ascending: false }).limit(1);
  const cur = data?.[0];
  $('licenseNone').classList.toggle('hidden', !!cur || !!error);
  $('licenseCurrent').classList.toggle('hidden', !cur);
  $('billing').classList.toggle('hidden', !cur);
  if (cur) {
    const canceled = cur.status === 'canceled';
    $('licenseLine').textContent = `${cur.holder}: ${cur.plan} plan, ${cur.seats} ${cur.seats === 1 ? 'person' : 'people'}, valid through ${cur.expires}.${canceled ? ' The subscription is canceled and this key will not renew.' : ''}`;
    ($('licenseKey') as HTMLTextAreaElement).value = cur.key;
  }
  if (error) say('buyStatus', 'Could not load your license. Reload the page.', 'bad');
}

function show(s: Session | null): void {
  session = s;
  $('signedOut').classList.toggle('hidden', !!s);
  $('signedIn').classList.toggle('hidden', !s);
  if (s) {
    $('who').textContent = `Signed in as ${s.user.email ?? 'your account'}.`;
    void loadLicenses();
  }
}

$('sendLink').addEventListener('click', async () => {
  const email = ($('email') as HTMLInputElement).value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return say('signInStatus', 'Enter a valid email address.', 'bad');
  say('signInStatus', 'Sending…');
  const { error } = await db.auth.signInWithOtp({ email, options: { emailRedirectTo: `${__SITE_URL__}/account.html` } });
  say('signInStatus', error ? 'Could not send the link. Try again in a minute.' : 'Check your email for the sign in link.', error ? 'bad' : 'ok');
});

$('signOut').addEventListener('click', async () => {
  await db.auth.signOut();
  show(null);
});

$('copyKey').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(($('licenseKey') as HTMLTextAreaElement).value);
    say('copyStatus', 'Copied.', 'ok');
  } catch {
    ($('licenseKey') as HTMLTextAreaElement).select();
    say('copyStatus', 'Press Ctrl+C to copy the selected key.');
  }
});

$('buy').addEventListener('click', async () => {
  const holder = ($('holder') as HTMLInputElement).value.trim();
  if (!holder) return say('buyStatus', 'Enter the name the license is for.', 'bad');
  say('buyStatus', 'Opening payment…');
  const r = await post('/api/checkout', { plan: chosen, holder, seats: Number(($('seats') as HTMLInputElement).value) || 1 });
  if (r.url) location.assign(r.url);
  else say('buyStatus', r.error ?? 'Could not start payment.', 'bad');
});

$('billing').addEventListener('click', async () => {
  const r = await post('/api/portal', {});
  if (r.url) location.assign(r.url);
  else say('buyStatus', r.error ?? 'Could not open billing.', 'bad');
});

renderPlans();
db.auth.onAuthStateChange((_event, s) => show(s));
void db.auth.getSession().then(({ data }) => show(data.session));
if (new URLSearchParams(location.search).get('paid')) say('buyStatus', 'Thank you. Your license will appear above in a minute. Reload if it does not.', 'ok');
