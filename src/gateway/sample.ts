import { createServer, type Server } from 'node:http';

/**
 * A made up portfolio system with made up clients, so the gateway can be tried and tested with no account anywhere.
 * Every name, number and address here is invented. It is not the shape of any real vendor's API.
 */

interface Member {
  memberId: string;
  fullName?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  role: string;
  dateOfBirth: string;
  ssn: string;
  email: string;
  phone: string;
}

interface Account {
  accountNumber: string;
  registration: string;
  type: string;
  custodian: string;
  marketValue: number;
}

interface Household {
  householdId: string;
  householdName: string;
  primaryContact: string;
  advisor: string;
  address: { line1: string; city: string; state: string; zip: string };
  members: Member[];
  accounts: Account[];
  notes: Array<{ date: string; author: string; text: string }>;
}

const HOUSEHOLDS: Household[] = [
  {
    householdId: 'H-1001',
    householdName: 'Robert J. and Margaret A. Whitfield',
    primaryContact: 'Robert J. Whitfield',
    advisor: 'Dana Whitaker',
    address: { line1: '412 Magnolia Court', city: 'Naples', state: 'FL', zip: '34102' },
    members: [
      { memberId: 'M-1', fullName: 'Robert J. Whitfield', role: 'Primary', dateOfBirth: '1958-03-14', ssn: '412-55-7890', email: 'rwhitfield@example.com', phone: '239-555-0142' },
      { memberId: 'M-2', firstName: 'Margaret', middleName: 'A.', lastName: 'Whitfield', role: 'Spouse', dateOfBirth: '1960-09-02', ssn: '413-66-1234', email: 'mwhitfield@example.com', phone: '239-555-0177' },
    ],
    accounts: [
      { accountNumber: '48201937', registration: 'Robert J. Whitfield and Margaret A. Whitfield JTWROS', type: 'Joint Taxable', custodian: 'Fidelity', marketValue: 1842310.55 },
      { accountNumber: '48201955', registration: 'Robert J. Whitfield IRA', type: 'Traditional IRA', custodian: 'Fidelity', marketValue: 912774.2 },
      { accountNumber: '48202011', registration: 'Margaret A. Whitfield Roth IRA', type: 'Roth IRA', custodian: 'Schwab', marketValue: 405118.02 },
    ],
    notes: [
      { date: '2026-10-14', author: 'Dana Whitaker', text: 'Rob called about moving the IRA at Fidelity into the model portfolio. He wants to wait until after the move to Tampa. Mr. Whitfield asked that statements also go to his daughter Claire Whitfield-Burns at cburns@example.com. Call him back at 239-555-0142 after 3pm.' },
      { date: '2026-11-02', author: 'Dana Whitaker', text: 'Margaret mentioned a possible gift of $18,000 to each grandchild. She was referred by Priya Raman. Account 48201937 funds the gift. Confirm the RMD for Robert, DOB 03/14/1958.' },
    ],
  },
  {
    householdId: 'H-1002',
    householdName: 'Priya Raman Revocable Trust',
    primaryContact: 'Priya Raman',
    advisor: 'Dana Whitaker',
    address: { line1: '88 Seagrape Lane', city: 'Bonita Springs', state: 'FL', zip: '34134' },
    members: [{ memberId: 'M-3', fullName: 'Priya Raman', role: 'Primary', dateOfBirth: '1971-06-23', ssn: '521-48-3306', email: 'priya.raman@example.com', phone: '941-555-0123' }],
    accounts: [
      { accountNumber: '77310482', registration: 'Priya Raman Revocable Trust', type: 'Trust Taxable', custodian: 'Schwab', marketValue: 2210045.9 },
      { accountNumber: '77310499', registration: 'Priya Raman SEP IRA', type: 'SEP IRA', custodian: 'Schwab', marketValue: 388200.15 },
    ],
    notes: [{ date: '2026-09-30', author: 'Dana Whitaker', text: 'Priya prefers email at priya.raman@example.com. Her brother Anand Raman is the successor trustee. Wire instructions on file end in 4410.' }],
  },
  {
    householdId: 'H-1003',
    householdName: 'Samuel Okafor',
    primaryContact: 'Dr. Samuel Okafor',
    advisor: 'Dana Whitaker',
    address: { line1: '1750 Pelican Bay Blvd', city: 'Naples', state: 'FL', zip: '34108' },
    members: [{ memberId: 'M-4', fullName: 'Samuel Okafor', role: 'Primary', dateOfBirth: '1963-12-01', ssn: '287-90-4521', email: 'sokafor@example.com', phone: '239-555-0199' }],
    accounts: [
      { accountNumber: '90155203', registration: 'Samuel Okafor Individual', type: 'Individual Taxable', custodian: 'Fidelity', marketValue: 733019.4 },
      { accountNumber: '90155210', registration: 'Samuel Okafor Rollover IRA', type: 'Rollover IRA', custodian: 'Fidelity', marketValue: 1204450.75 },
    ],
    notes: [{ date: '2026-11-18', author: 'Dana Whitaker', text: 'Dr. Okafor plans to retire from Collier Health in June. His late wife Elena Okafor still has an open estate account. Sam wants a second look at his bond ladder before year end.' }],
  },
];

const HOLDINGS: Record<string, Array<{ symbol: string; securityName: string; assetClass: string; quantity: number; price: number; marketValue: number; costBasis: number }>> = {
  default: [
    { symbol: 'VTI', securityName: 'Vanguard Total Stock Market ETF', assetClass: 'US Equity', quantity: 2400, price: 282.14, marketValue: 677136, costBasis: 401200 },
    { symbol: 'VXUS', securityName: 'Vanguard Total International Stock ETF', assetClass: 'International Equity', quantity: 3100, price: 66.02, marketValue: 204662, costBasis: 168900 },
    { symbol: 'BND', securityName: 'Vanguard Total Bond Market ETF', assetClass: 'Fixed Income', quantity: 5200, price: 72.8, marketValue: 378560, costBasis: 401950 },
    { symbol: 'SCHD', securityName: 'Schwab US Dividend Equity ETF', assetClass: 'US Equity', quantity: 4100, price: 29.9, marketValue: 122590, costBasis: 98430 },
  ],
};

const TRANSACTIONS: Record<string, Array<{ date: string; type: string; symbol: string; amount: number; memo: string }>> = {
  '48201937': [
    { date: '2026-10-03', type: 'Dividend', symbol: 'VTI', amount: 2210.4, memo: 'Quarterly dividend' },
    { date: '2026-10-21', type: 'Withdrawal', symbol: '', amount: -18000, memo: 'Wire to Margaret Whitfield checking ending 7731 for the grandchildren gift' },
    { date: '2026-11-05', type: 'Buy', symbol: 'BND', amount: -15000, memo: 'Rebalance per Rob' },
  ],
  '48201955': [{ date: '2026-11-12', type: 'Withdrawal', symbol: '', amount: -41250, memo: 'RMD to Robert J. Whitfield' }],
};

/** Every personal value in the fixtures, for tests that check nothing leaks. */
export function sampleSecrets(): string[] {
  const out = new Set<string>();
  for (const h of HOUSEHOLDS) {
    out.add(h.householdName);
    out.add(h.primaryContact);
    out.add(h.address.line1);
    out.add(h.address.zip);
    for (const m of h.members) {
      for (const v of [m.fullName, m.firstName, m.lastName, m.ssn, m.email, m.phone, m.dateOfBirth]) if (v) out.add(v);
    }
    for (const a of h.accounts) out.add(a.accountNumber);
  }
  return [...out];
}

function json(res: import('node:http').ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function summary(h: Household) {
  return { householdId: h.householdId, householdName: h.householdName, primaryContact: h.primaryContact, advisor: h.advisor, accountCount: h.accounts.length, totalValue: Math.round(h.accounts.reduce((s, a) => s + a.marketValue, 0) * 100) / 100 };
}

export async function startSampleApi(port = 0): Promise<{ url: string; close(): Promise<void>; server: Server }> {
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method !== 'GET') return json(res, 405, { error: 'read only' });
    const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts[0] !== 'api') return json(res, 404, { error: 'not found' });
    if (parts[1] === 'households' && parts.length === 2) return json(res, 200, { households: HOUSEHOLDS.map(summary) });
    if (parts[1] === 'households' && parts.length === 3) {
      const h = HOUSEHOLDS.find((x) => x.householdId === parts[2]);
      return h ? json(res, 200, h) : json(res, 404, { error: 'household not found' });
    }
    if (parts[1] === 'clients' && parts[2] === 'search') {
      const q = (u.searchParams.get('q') ?? '').toLowerCase();
      const hits = q
        ? HOUSEHOLDS.filter((h) => [h.householdName, h.primaryContact, ...h.members.map((m) => m.fullName ?? `${m.firstName} ${m.lastName}`), ...h.accounts.map((a) => a.accountNumber)].some((s) => s.toLowerCase().includes(q)))
        : [];
      return json(res, 200, { results: hits.map(summary) });
    }
    if (parts[1] === 'accounts' && parts.length === 4) {
      const acct = HOUSEHOLDS.flatMap((h) => h.accounts).find((a) => a.accountNumber === parts[2]);
      if (!acct) return json(res, 404, { error: 'account not found' });
      if (parts[3] === 'holdings') return json(res, 200, { accountNumber: acct.accountNumber, registration: acct.registration, asOf: '2026-11-27', holdings: HOLDINGS.default });
      if (parts[3] === 'transactions') {
        const since = u.searchParams.get('since') ?? '0000-00-00';
        return json(res, 200, { accountNumber: acct.accountNumber, transactions: (TRANSACTIONS[acct.accountNumber] ?? []).filter((t) => t.date >= since) });
      }
    }
    return json(res, 404, { error: 'not found' });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const addr = server.address();
  const actual = typeof addr === 'object' && addr ? addr.port : port;
  return {
    url: `http://127.0.0.1:${actual}`,
    server,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** The configuration for the sample system, as a firm would write it. */
export function sampleConfig(baseUrl: string): unknown {
  return {
    version: 1,
    allowlist: ['Dana Whitaker', 'Whitaker Wealth Partners'],
    systems: [
      {
        id: 'sample',
        title: 'Sample portfolio system',
        baseUrl: `${baseUrl}/api`,
        fields: [{ path: 'advisor', mode: 'keep' }, { path: 'householdId', mode: 'keep' }, { path: 'memberId', mode: 'keep' }],
        operations: [
          { id: 'list_households', description: 'Lists every household with its advisor and total value.', path: '/households', params: [], resultPath: 'households' },
          { id: 'search_clients', description: 'Finds households by a name or an account number. Results are masked, so a match shows only tokens.', path: '/clients/search', params: [{ name: 'q', description: 'Part of a name or account number.', type: 'string', in: 'query', required: true }], resultPath: 'results' },
          { id: 'get_household', description: 'One household with its members, accounts and advisor notes.', path: '/households/{householdId}', params: [{ name: 'householdId', description: 'The household ID, such as H-1001.', type: 'string', in: 'path' }] },
          { id: 'get_holdings', description: 'The holdings in one account with quantities, prices and values.', path: '/accounts/{accountNumber}/holdings', params: [{ name: 'accountNumber', description: 'The account.', type: 'string', in: 'path', handle: 'ACCOUNT' }] },
          { id: 'get_transactions', description: 'Recent transactions in one account.', path: '/accounts/{accountNumber}/transactions', params: [{ name: 'accountNumber', description: 'The account.', type: 'string', in: 'path', handle: 'ACCOUNT' }, { name: 'since', description: 'Earliest date, as YYYY-MM-DD.', type: 'string', in: 'query' }] },
        ],
      },
    ],
  };
}
