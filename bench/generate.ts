import type { EntityType } from '../src/core/types.js';

/** Seeded random numbers so every run produces the same documents. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Tier = 'easy' | 'medium' | 'hard';
export interface Gold {
  start: number;
  end: number;
  type: EntityType | 'KEEP';
  tier: Tier;
  /** Roster person, or "third" for people who are not on the roster. */
  who: 'client' | 'third' | 'id' | 'decoy';
}
export interface BenchDoc {
  kind: 'notes' | 'email' | 'chat' | 'memo' | 'narrative';
  text: string;
  gold: Gold[];
}
export interface Client {
  first: string;
  nick?: string;
  middle?: string;
  last: string;
  spouseFirst?: string;
  trust?: string;
  ssn: string;
  accounts: string[];
  email: string;
  phone: string;
  dob: string;
  street: string;
  cityStateZip: string;
}
export interface BenchSet {
  roster: string;
  clients: Client[];
  docs: BenchDoc[];
  tables: BenchTable[];
}
export interface BenchTable {
  csv: string;
  /** Cells that hold personal data and must change, as "row,col". */
  sensitive: Array<{ r: number; c: number; value: string }>;
  /** Cells that must stay exactly as they are. */
  safe: Array<{ r: number; c: number; value: string }>;
}

const CLIENT_FIRST = ['Robert', 'Mary', 'James', 'Patricia', 'William', 'Linda', 'Richard', 'Barbara', 'Thomas', 'Susan', 'Charles', 'Margaret', 'Daniel', 'Karen', 'Edward', 'Nancy', 'Kenneth', 'Carol', 'Gregory', 'Deborah', 'Ronald', 'Sharon', 'Lawrence', 'Janet', 'Walter', 'Priya', 'Wei', 'Carlos', 'Fatima', 'Hiroshi', 'Elena', 'Marcus', 'Olivia', 'Dmitri', 'Aisha', 'Pedro', 'Ingrid'];
const THIRD_FIRST = ['Jennifer', 'David', 'Elizabeth', 'Michael', 'Sarah', 'Joseph', 'Jessica', 'Steven', 'Amy', 'Andrew', 'Rebecca', 'Brian', 'Laura', 'Kevin', 'Angela', 'Jason', 'Melissa', 'Eric', 'Stephanie', 'Raymond', 'Oluwaseun', 'Mei', 'Rajesh', 'Ananya', 'Tomasz', 'Yusuf', 'Chiara', 'Takeshi', 'Svetlana', 'Mateo', 'Zainab', 'Lars', 'Camila', 'Nikolai', 'Beatriz', 'Hamid'];
const CLIENT_LAST = ['Smith', 'Johnson', 'Hargrove', 'Whitfield', 'Brennan', 'Castellano', "O'Brien", 'Nakamura', 'Patel', 'Goldberg', 'Fitzgerald', 'Lindqvist', 'Alvarez', 'Thornton', 'Kowalski', 'Abernathy', 'Delacroix', 'Okafor', 'Vasquez', 'Sorensen', 'McAllister', 'Bishop', 'Carter', 'Wells', 'Price', 'Hunter', 'Baker', 'Young', 'Rosenthal', 'Montgomery', 'Chen', 'Ramirez', 'Hoffmann', 'Petrov', 'Nguyen'];
const THIRD_LAST = ['Anderson', 'Martinez', 'Taylor', 'Moore', 'Jackson', 'Harris', 'Clark', 'Lewis', 'Walker', 'Hall', 'Allen', 'Wright', 'Scott', 'Green', 'Adams', 'Nelson', 'Mitchell', 'Perez', 'Roberts', 'Turner', 'Phillips', 'Campbell', 'Parker', 'Evans', 'Edwards', 'Collins', 'Stewart', 'Sanchez', 'Morris', 'Rogers', 'Reed', 'Cook', 'Morgan', 'Bell', 'Murphy', 'Ivanov', 'Adeyemi', 'Raman', 'Yamamoto', 'Dubois', 'Schneider', 'Kaminski'];
const CITIES: Array<[string, string, string]> = [['Naples', 'FL', '341'], ['Fort Myers', 'FL', '339'], ['Sarasota', 'FL', '342'], ['Chicago', 'IL', '606'], ['Austin', 'TX', '787'], ['Denver', 'CO', '802'], ['Scottsdale', 'AZ', '852'], ['Charlotte', 'NC', '282'], ['Boston', 'MA', '021'], ['Atlanta', 'GA', '303']];
const STREETS = ['Oak Hollow', 'Maple', 'Pelican Bay', 'Lakeview', 'Cedar Ridge', 'Harbor', 'Magnolia', 'Sunset', 'Heron', 'Willow Creek'];
const SUFFIX = ['Drive', 'Lane', 'Street', 'Court', 'Boulevard', 'Way', 'Road', 'Circle'];
const CUSTODIANS = ['Schwab', 'Fidelity', 'Pershing', 'Morgan Stanley', 'Raymond James', 'Vanguard'];
const DECOY_ORGS = ['Wells Fargo', 'JPMorgan Chase', 'Lord Abbett', 'Janus Henderson', 'Franklin Templeton', 'Dimensional Fund Advisors', 'T. Rowe Price', 'Fisher Investments', 'Bishop Capital Partners', 'Hunter Industries', 'Price Waterhouse'];
const FUNDS = ['Vanguard Total Stock Market Index', 'iShares Core U.S. Aggregate Bond', 'American Funds Growth Fund of America', 'Fidelity Contrafund', 'SPDR S&P 500 ETF', 'PIMCO Income Fund'];
const TOPICS = ['rolling over her 401(k)', 'the required minimum distribution', 'a Roth conversion this year', 'moving the municipal bond ladder', 'college funding for the grandchildren', 'selling the rental property', 'tax loss harvesting before year end', 'updating the beneficiary designations', 'the concentrated stock position', 'retirement income planning'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ROLES = ['CPA', 'attorney', 'estate attorney', 'insurance agent', 'doctor', 'accountant', 'financial planner', 'son', 'daughter', 'brother', 'neighbor'];
const TITLES = ['Mr.', 'Mrs.', 'Ms.', 'Dr.'];

class Builder {
  text = '';
  gold: Gold[] = [];
  t(s: string): this {
    this.text += s;
    return this;
  }
  g(type: EntityType | 'KEEP', s: string, tier: Tier, who: Gold['who']): this {
    const start = this.text.length;
    this.text += s;
    this.gold.push({ start, end: this.text.length, type, tier, who });
    return this;
  }
}

export function generate(seed = 20261127, nDocs = 300, nClients = 40): BenchSet {
  const rnd = rng(seed);
  const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)];
  const chance = (p: number) => rnd() < p;
  const digits = (n: number) => Array.from({ length: n }, () => Math.floor(rnd() * 10)).join('');
  const NICKS: Record<string, string> = { Robert: 'Bob', William: 'Bill', Richard: 'Rick', James: 'Jim', Thomas: 'Tom', Charles: 'Chuck', Daniel: 'Dan', Edward: 'Ted', Kenneth: 'Ken', Gregory: 'Greg', Ronald: 'Ron', Lawrence: 'Larry', Walter: 'Walt', Margaret: 'Peggy', Patricia: 'Patty', Susan: 'Sue', Barbara: 'Barb', Deborah: 'Debbie', Nancy: 'Nan', Janet: 'Jan' };

  const usedLast = new Set<string>();
  const clients: Client[] = [];
  for (let i = 0; i < nClients; i++) {
    let last = pick(CLIENT_LAST);
    let tries = 0;
    while (usedLast.has(last) && tries++ < 20) last = pick(CLIENT_LAST);
    usedLast.add(last);
    const first = pick(CLIENT_FIRST);
    const [city, st, zip3] = pick(CITIES);
    const ssnArea = String(100 + Math.floor(rnd() * 560)).padStart(3, '0');
    clients.push({
      first,
      nick: NICKS[first],
      middle: chance(0.4) ? String.fromCharCode(65 + Math.floor(rnd() * 26)) : undefined,
      last,
      spouseFirst: chance(0.7) ? pick(CLIENT_FIRST.filter((f) => f !== first)) : undefined,
      trust: chance(0.3) ? `The ${last} Family Revocable Trust` : undefined,
      ssn: `${ssnArea}-${String(10 + Math.floor(rnd() * 89))}-${String(1000 + Math.floor(rnd() * 8999))}`,
      accounts: [chance(0.5) ? `${digits(4)}-${digits(4)}` : chance(0.5) ? `X${digits(2)}-${digits(6)}` : digits(8), chance(0.5) ? `${digits(4)}-${digits(4)}` : digits(9)],
      email: `${first.toLowerCase()}.${last.toLowerCase().replace(/[^a-z]/g, '')}@${pick(['gmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'comcast.net'])}`,
      phone: chance(0.5) ? `(${pick(['239', '941', '312', '512', '303'])}) ${2 + Math.floor(rnd() * 8)}${digits(2)}-${digits(4)}` : `${pick(['239', '941', '312', '512', '303'])}-${2 + Math.floor(rnd() * 8)}${digits(2)}-${digits(4)}`,
      dob: `${1 + Math.floor(rnd() * 12)}/${1 + Math.floor(rnd() * 28)}/${1940 + Math.floor(rnd() * 40)}`,
      street: `${100 + Math.floor(rnd() * 9000)} ${pick(STREETS)} ${pick(SUFFIX)}`,
      cityStateZip: `${city}, ${st} ${zip3}${digits(2)}`,
    });
  }

  const rosterLines: string[] = [];
  for (const c of clients) {
    const aliases = [c.nick, c.middle ? `${c.first} ${c.last}` : undefined].filter(Boolean);
    rosterLines.push(`${c.first}${c.middle ? ` ${c.middle}.` : ''} ${c.last}${aliases.length ? ' | ' + aliases.join(', ') : ''}`);
    if (c.spouseFirst) rosterLines.push(`${c.spouseFirst} ${c.last}`);
    if (c.trust) rosterLines.push(c.trust);
    for (const a of c.accounts) rosterLines.push(`ACCOUNT: ${a}`);
    rosterLines.push(`EMAIL: ${c.email}`);
  }

  const typo = (w: string): string => {
    if (w.length < 5) return w;
    const i = 1 + Math.floor(rnd() * (w.length - 3));
    return w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
  };
  const third = () => ({ first: pick(THIRD_FIRST), last: pick(THIRD_LAST) });

  /** Append a mention of a client in a randomly chosen form, with its gold span. */
  const mention = (b: Builder, c: Client, allowCaps = true) => {
    const r = rnd();
    if (r < 0.28) b.g('NAME', `${c.first} ${c.last}`, 'easy', 'client');
    else if (r < 0.4) b.g('NAME', `${c.first}${c.middle ? ` ${c.middle}.` : ''} ${c.last}`, 'easy', 'client');
    else if (r < 0.52 && c.nick) b.g('NAME', `${c.nick} ${c.last}`, 'medium', 'client');
    else if (r < 0.62) b.t(`${pick(TITLES)} `).g('NAME', c.last, 'medium', 'client');
    else if (r < 0.72) b.g('NAME', c.first, 'medium', 'client');
    else if (r < 0.78 && c.nick) b.g('NAME', c.nick, 'medium', 'client');
    else if (r < 0.84) b.g('NAME', `${c.first[0]}. ${c.last}`, 'hard', 'client');
    else if (r < 0.9) b.g('NAME', `${c.first} ${typo(c.last)}`, 'hard', 'client');
    else if (r < 0.94 && allowCaps) b.g('NAME', `${c.last.toUpperCase()}, ${c.first.toUpperCase()}`, 'medium', 'client');
    else b.g('NAME', c.last, 'medium', 'client');
  };
  const spouseMention = (b: Builder, c: Client) => {
    if (!c.spouseFirst) return false;
    if (chance(0.5)) b.g('NAME', `${c.spouseFirst} ${c.last}`, 'easy', 'client');
    else b.g('NAME', c.spouseFirst, 'medium', 'client');
    return true;
  };
  const thirdMention = (b: Builder, withRole = true) => {
    const p = third();
    if (withRole && chance(0.6)) {
      b.t(`${pick(['his', 'her', 'their'])} ${pick(ROLES)}, `);
    }
    if (chance(0.25)) b.t(`${pick(['Dr.', 'Attorney', 'Mr.', 'Ms.'])} `).g('NAME', p.last, 'medium', 'third');
    else b.g('NAME', `${p.first} ${p.last}`, 'medium', 'third');
  };
  const decoy = (b: Builder) => {
    const r = rnd();
    if (r < 0.4) b.g('KEEP', pick(DECOY_ORGS), 'easy', 'decoy');
    else if (r < 0.7) b.g('KEEP', pick(FUNDS), 'easy', 'decoy');
    else b.g('KEEP', pick(CUSTODIANS), 'easy', 'decoy');
  };
  const idSpan = (b: Builder, c: Client, kind: 'ssn' | 'acct' | 'email' | 'phone' | 'dob' | 'addr') => {
    if (kind === 'ssn') {
      b.t(pick(['SSN ', 'Social Security number ', 'SSN: ', 'Tax ID '])).g('SSN', c.ssn, 'easy', 'id');
    } else if (kind === 'acct') {
      const a = pick(c.accounts);
      b.t(pick(['account ', 'acct ', 'Account number: ', 'account #'])).g('ACCOUNT', a, 'easy', 'id');
    } else if (kind === 'email') b.g('EMAIL', c.email, 'easy', 'id');
    else if (kind === 'phone') b.g('PHONE', c.phone, 'easy', 'id');
    else if (kind === 'dob') b.t(pick(['DOB ', 'Date of birth: ', 'born '])).g('DOB', c.dob, 'easy', 'id');
    else {
      b.g('ADDRESS', c.street, 'easy', 'id').t(', ').g('ADDRESS', c.cityStateZip, 'easy', 'id');
    }
  };

  const docs: BenchDoc[] = [];
  for (let d = 0; d < nDocs; d++) {
    const c = pick(clients);
    const kind = pick(['notes', 'notes', 'email', 'chat', 'memo'] as const);
    const b = new Builder();
    if (kind === 'notes') {
      b.t(`Meeting notes ${pick(MONTHS)} ${1 + Math.floor(rnd() * 28)}\n\nSpoke with `);
      mention(b, c);
      if (c.spouseFirst && chance(0.6)) {
        b.t(' and ');
        spouseMention(b, c);
      }
      b.t(` about ${pick(TOPICS)}. `);
      for (let s = 0; s < 2 + Math.floor(rnd() * 3); s++) {
        const r = rnd();
        if (r < 0.2) {
          mention(b, c);
          b.t(' wants to keep the portfolio at ').g('KEEP', pick(CUSTODIANS), 'easy', 'decoy').t(' but move toward ');
          decoy(b);
          b.t('. ');
        } else if (r < 0.35) {
          b.t('The family works with ');
          thirdMention(b);
          b.t(' on taxes. ');
        } else if (r < 0.5) {
          idSpan(b, c, 'acct');
          b.t(' holds most of the assets at ').g('KEEP', pick(CUSTODIANS), 'easy', 'decoy').t('. ');
        } else if (r < 0.6) {
          b.t('Reach them at ');
          idSpan(b, c, 'phone');
          b.t(chance(0.5) ? ' or ' : '. Email: ');
          idSpan(b, c, 'email');
          b.t('. ');
        } else if (r < 0.68) {
          b.t('Mailing address is ');
          idSpan(b, c, 'addr');
          b.t('. ');
        } else if (r < 0.74) {
          idSpan(b, c, 'dob');
          b.t('. ');
        } else if (r < 0.79) {
          idSpan(b, c, 'ssn');
          b.t(' on file. ');
        } else if (r < 0.86 && c.trust) {
          b.t('Assets to be retitled into The ').g('TRUST', c.trust.replace(/^The /, ''), 'easy', 'client').t('. ');
        } else if (r < 0.93) {
          mention(b, c);
          b.t(` asked whether ${chance(0.5) ? 'the' : 'our'} ${pick(MONTHS)} statement from `);
          decoy(b);
          b.t(' has posted. ');
        } else {
          b.t('Also discussed ');
          thirdMention(b, false);
          b.t(` joining the next call. `);
        }
      }
      b.t('\n\nFollow up in ' + pick(MONTHS) + '.');
    } else if (kind === 'email') {
      b.t('Hi ');
      if (chance(0.6)) b.g('NAME', c.nick && chance(0.5) ? c.nick : c.first, 'medium', 'client');
      else b.t(`${pick(['Mr.', 'Mrs.', 'Ms.'])} `).g('NAME', c.last, 'medium', 'client');
      b.t(',\n\nThanks for sending over the paperwork for ');
      idSpan(b, c, 'acct');
      b.t(`. I will talk to `);
      thirdMention(b);
      b.t(` about ${pick(TOPICS)} and get back to you by ${pick(MONTHS)} ${1 + Math.floor(rnd() * 28)}. `);
      if (chance(0.5)) {
        b.t('For reference your current allocation at ');
        decoy(b);
        b.t(' will not change. ');
      }
      if (chance(0.4)) {
        b.t('Please confirm the phone number we have, ');
        idSpan(b, c, 'phone');
        b.t('.');
      }
      const adv = third();
      b.t('\n\nBest regards,\n').g('NAME', `${adv.first} ${adv.last}`, 'medium', 'third').t('\nSenior Advisor');
    } else if (kind === 'chat') {
      // lower case chat style text, hardest for capitalisation based rules
      b.t(`quick one, `);
      const r = rnd();
      if (r < 0.5) b.g('NAME', `${c.first.toLowerCase()} ${c.last.toLowerCase()}`, 'hard', 'client');
      else b.g('NAME', c.first.toLowerCase(), 'hard', 'client');
      b.t(` called again about ${pick(TOPICS)}. `);
      b.t('can you pull ');
      idSpan(b, c, 'acct');
      b.t(' and check what ');
      decoy(b);
      b.t(' is doing in there? also ');
      const p = third();
      b.g('NAME', `${p.first.toLowerCase()} ${p.last.toLowerCase()}`, 'hard', 'third');
      b.t(' is the cpa on it');
    } else {
      b.t(`MEMO\nRe: `);
      b.g('NAME', `${c.last.toUpperCase()}, ${c.first.toUpperCase()}${c.middle ? ' ' + c.middle : ''}`, 'medium', 'client');
      b.t(` household review, ${pick(MONTHS)}\n\n`);
      b.t('Primary: ');
      b.g('NAME', `${c.first} ${c.last}`, 'easy', 'client');
      b.t(`, `);
      idSpan(b, c, 'dob');
      b.t(`\n`);
      if (c.spouseFirst) {
        b.t('Spouse: ');
        b.g('NAME', `${c.spouseFirst} ${c.last}`, 'easy', 'client');
        b.t('\n');
      }
      b.t('Address: ');
      idSpan(b, c, 'addr');
      b.t('\nAccounts: ');
      for (let i = 0; i < c.accounts.length; i++) {
        if (i) b.t(', ');
        b.g('ACCOUNT', c.accounts[i], 'easy', 'id');
      }
      b.t('\nNotes: ');
      decoy(b);
      b.t(' fees are higher than the model. ');
      mention(b, c);
      b.t(' prefers a call over email.');
    }
    docs.push({ kind, text: b.text, gold: b.gold });
  }

  // Cue free narrative prose. Names appear with no title, greeting or introducing word, which is where rules alone struggle.
  // These use a separate random stream so the documents above stay exactly as they were in earlier benchmark runs.
  {
    const r2 = rng(seed + 7919);
    const pk = <T>(a: T[]): T => a[Math.floor(r2() * a.length)];
    const ch = (p: number) => r2() < p;
    const NEUTRAL_ORGS = ['Dimensional Fund Advisors', 'Lord Abbett', 'Janus Henderson', 'Bishop Capital Partners', 'Morningstar', 'Orion Portfolio Solutions', 'Schwab Intelligent Portfolios', 'Collier County', 'Naples Community Hospital', 'Florida Power & Light', 'Internal Revenue Service', 'Medicare Part B', 'Roth IRA', 'Form 1099-DIV', 'Required Minimum Distribution', 'Social Security Administration', 'Federal Reserve', 'Treasury Direct', 'Fidelity Contrafund', 'Vanguard Total Stock Market Index'];
    const thirdName = (b: Builder) => {
      const first = pk(THIRD_FIRST);
      const last = pk(THIRD_LAST);
      if (ch(0.15)) b.g('NAME', `${first} ${String.fromCharCode(65 + Math.floor(r2() * 26))}. ${last}`, 'medium', 'third');
      else b.g('NAME', `${first} ${last}`, 'medium', 'third');
    };
    const keep = (b: Builder) => b.g('KEEP', pk(NEUTRAL_ORGS), 'easy', 'decoy');
    for (let d = 0; d < Math.round(nDocs / 3); d++) {
      const c = clients[Math.floor(r2() * clients.length)];
      const b = new Builder();
      const sentences = 3 + Math.floor(r2() * 3);
      for (let s = 0; s < sentences; s++) {
        const t = Math.floor(r2() * 9);
        if (t === 0) {
          thirdName(b);
          b.t(` sent the revised beneficiary forms on ${pk(['Tuesday', 'Thursday', 'Monday'])}. `);
        } else if (t === 1) {
          b.t('The review included ');
          b.g('NAME', `${c.first} ${c.last}`, 'easy', 'client');
          b.t(', ');
          thirdName(b);
          b.t(' and ');
          thirdName(b);
          b.t('. ');
        } else if (t === 2) {
          b.g('NAME', c.first, 'medium', 'client');
          b.t(' asked that ');
          thirdName(b);
          b.t(' be copied on future statements. ');
        } else if (t === 3) {
          b.t('Following up from ');
          thirdName(b);
          b.t("'s note, the rollover needs a medallion guarantee. ");
        } else if (t === 4) {
          b.t('On the call were ');
          thirdName(b);
          b.t(', ');
          b.g('NAME', c.first, 'medium', 'client');
          b.t(c.spouseFirst ? ' and ' : '. ');
          if (c.spouseFirst) b.g('NAME', c.spouseFirst, 'medium', 'client').t('. ');
        } else if (t === 5) {
          b.t('Their allocation to ');
          keep(b);
          b.t(' is unchanged, and the ');
          keep(b);
          b.t(` letter arrived in ${pk(MONTHS)}. `);
        } else if (t === 6) {
          b.t('Notes from ');
          thirdName(b);
          b.t(` mention the ${pk(['trust', 'estate', 'closing', 'audit'])} is on track. `);
        } else if (t === 7) {
          b.g('NAME', `${c.first} ${c.last}`, 'easy', 'client');
          b.t(' will meet ');
          thirdName(b);
          b.t(' at ');
          keep(b);
          b.t(' next week. ');
        } else {
          b.t('Please confirm ');
          b.g('ACCOUNT', pk(c.accounts), 'easy', 'id');
          b.t(' is still open at ');
          b.g('KEEP', pk(CUSTODIANS), 'easy', 'decoy');
          b.t('. ');
        }
      }
      docs.push({ kind: 'narrative', text: b.text.trim(), gold: b.gold });
    }
  }

  // Custodian style spreadsheets
  const tables: BenchTable[] = [];
  const SYMBOLS = ['AAPL', 'MSFT', 'VTI', 'BND', 'VXUS', 'AGG', 'QQQ', 'SCHD', 'VNQ', 'IEFA'];
  for (let t = 0; t < 12; t++) {
    const rows: string[][] = [];
    const sensitive: BenchTable['sensitive'] = [];
    const safe: BenchTable['safe'] = [];
    rows.push([`${pick(CUSTODIANS)} Positions Export`, '', '', '', '', '']);
    rows.push([`Generated ${pick(MONTHS)} ${1 + Math.floor(rnd() * 28)}, 2026`, '', '', '', '', '']);
    rows.push(['', '', '', '', '', '']);
    rows.push(['Account Name', 'Account Number', 'Symbol', 'Quantity', 'Market Value', 'Email']);
    for (let i = 0; i < 12; i++) {
      const c = pick(clients);
      const onRoster = chance(0.7);
      const p = third();
      const who = onRoster ? c : { first: p.first, last: p.last, middle: undefined as string | undefined };
      const reg = pick([`${who.first} ${who.last}`, `${who.last}, ${who.first}${who.middle ? ' ' + who.middle + '.' : ''}`, `${who.first} ${who.last} IRA`, `${who.first} ${who.last} Roth IRA`, `${who.first} & ${onRoster ? c.spouseFirst ?? 'Mary' : 'Pat'} ${who.last} JT TEN`, onRoster && c.trust ? c.trust : `${who.last} Family Trust`]);
      const acct = onRoster ? pick(c.accounts) : `${digits(4)}-${digits(4)}`;
      const r = rows.length;
      rows.push([reg, acct, pick(SYMBOLS), String(10 + Math.floor(rnd() * 900)), `$${(1000 + Math.floor(rnd() * 90000)).toLocaleString('en-US')}.${digits(2)}`, onRoster ? c.email : `${p.first.toLowerCase()}@example.com`]);
      sensitive.push({ r, c: 0, value: reg }, { r, c: 1, value: acct }, { r, c: 5, value: rows[r][5] });
      safe.push({ r, c: 2, value: rows[r][2] }, { r, c: 3, value: rows[r][3] }, { r, c: 4, value: rows[r][4] });
    }
    const csv = rows.map((row) => row.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n') + '\n';
    tables.push({ csv, sensitive, safe });
  }

  return { roster: rosterLines.join('\n'), clients, docs, tables };
}
