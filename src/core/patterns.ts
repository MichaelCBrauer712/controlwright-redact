import { digitsOnly, isWordChar } from './normalize.js';
import { COMMON_WORDS, US_STATES, US_STATE_NAMES } from './lexicon.js';
import { detectExtra } from './secrets.js';
import type { CustomPattern, EntityType, Span } from './types.js';

function before(text: string, idx: number, n = 45): string {
  return text.slice(Math.max(0, idx - n), idx);
}

const SSN_CTX = /(?:ssn|social\s*security|social\s*sec|ss\s*#|ss\s*no|tax\s*id|tin|taxpayer)[^\n\d]{0,20}$/i;
const EIN_CTX = /(?:ein|fein|employer\s*id|tax\s*id|federal\s*id)[^\n\d]{0,20}$/i;
const ROUTING_CTX = /(?:routing|aba|rtn|transit)[^\n\d]{0,20}$/i;
const TOLL_FREE = new Set(['800', '833', '844', '855', '866', '877', '888']);
const SECURITY_ID_CTX = /\b(?:cusips?|isin|sedol|tickers?|symbols?)\b/i;
const PHONE_CTX = /(?:phone|cell|mobile|tel|telephone|fax|call|text|ph)[^\n\d]{0,15}$/i;
const ACCT_CTX = /(?:acct|account|a\/c|acc|ira|roth|brokerage|portfolio|custodian)\b[^\n\d]{0,25}$/i;
const BIRTH_WORD = /(?:\bdob\b|d\.o\.b|dates?\s+of\s+birth|birth\s*dates?|birthday|\bborn\b|b-day)/i;
const NUMBER_WORDS = 'zero|oh|one|two|three|four|five|six|seven|eight|nine';
const DATE_WORDS = 'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|january|february|march|april|may|june|july|august|september|october|november|december';
const DOB_CTX = /(?:dob|d\.o\.b\.?|dates?\s+of\s+birth|birth\s*dates?|birthday|born(?:\s+on)?|b-day)[^\n\d]{0,15}$/i;
// A date of death is as identifying as a birth date: "died on September 14, 2026", "date of death: 9/14/2026".
const DOD_CTX = /\b(?:died|dies|passed\s+away|deceased|date\s+of\s+death|dod|d\.o\.d\.?)\b(?:\s+(?:on|in|is|was))?[^\n.;\d]{0,12}$/i;

const EIN_PREFIXES = new Set(
  [
    '01', '02', '03', '04', '05', '06', '10', '11', '12', '13', '14', '15', '16', '20', '21', '22', '23', '24', '25', '26', '27',
    '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47', '48', '50', '51',
    '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63', '64', '65', '66', '67', '68', '71', '72', '73', '74',
    '75', '76', '77', '80', '81', '82', '83', '84', '85', '86', '87', '88', '90', '91', '92', '93', '94', '95', '98', '99',
  ],
);

export function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function abaChecksum(d: string): boolean {
  if (d.length !== 9) return false;
  const n = d.split('').map(Number);
  return (3 * (n[0] + n[3] + n[6]) + 7 * (n[1] + n[4] + n[7]) + (n[2] + n[5] + n[8])) % 10 === 0;
}

function validSsn(area: string, group: string, serial: string): boolean {
  if (area === '000' || area === '666') return false;
  if (group === '00' || serial === '0000') return false;
  return true;
}

function cardPrefixOk(d: string): boolean {
  if (/^4/.test(d)) return d.length === 13 || d.length === 16 || d.length === 19;
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(d)) return d.length === 16;
  if (/^3[47]/.test(d)) return d.length === 15;
  if (/^(6011|65|64[4-9])/.test(d)) return d.length >= 16 && d.length <= 19;
  if (/^35/.test(d)) return d.length >= 16 && d.length <= 19;
  if (/^3(0[0-5]|[68])/.test(d)) return d.length >= 14 && d.length <= 19;
  return false;
}

const MONTHS =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

const STRONG_SUFFIX =
  'Street|St|Avenue|Ave|Boulevard|Blvd|Road|Rd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl|Parkway|Pkwy|Circle|Cir|Terrace|Ter|Highway|Hwy|Trail|Trl|Square|Sq|Loop|Run|Path|Pike|Mews|Close|Crescent|Gardens|Grove|Parade|Walk|Rise|Row|Crossing|Passage';
// Words that end a street name ("9 Sandpiper Cove") but also sit in the middle of one ("2815 Palm Ridge Blvd"): they count only when no ordinary suffix follows.
const WEAK_SUFFIX = 'Cove|Hollow|Ridge|Bend|Landing|Alley|Plaza';
const STREET_SUFFIX = `(?:${STRONG_SUFFIX}|(?:${WEAK_SUFFIX})(?![ \\t]+(?:${STRONG_SUFFIX})\\b))`;

const VIN_MAP: Record<string, number> = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
/** The North American check digit in position nine. */
export function vinOk(v: string): boolean {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const c = v[i];
    const val = c >= '0' && c <= '9' ? c.charCodeAt(0) - 48 : VIN_MAP[c];
    if (val === undefined) return false;
    sum += val * VIN_WEIGHTS[i];
  }
  const r = sum % 11;
  return v[8] === (r === 10 ? 'X' : String(r));
}

function wordOk(w: string): boolean {
  return /^[\p{Lu}\d]/u.test(w) || /^(?:of|the|and|de|la|del)$/i.test(w);
}

export interface PatternOptions {
  strict?: boolean;
  maskAllDates?: boolean;
}

export function detectPatterns(text: string, opts: PatternOptions = {}): Span[] {
  const out: Span[] = [];
  const push = (start: number, end: number, type: EntityType, confidence: number, reason: string, key?: string) => {
    out.push({ start, end, type, source: 'pattern', confidence, entityKey: key, reason });
  };
  const standalone = (start: number, end: number) => !isWordChar(text[start - 1]) && !isWordChar(text[end]);

  // Email
  for (const m of text.matchAll(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}/g)) {
    push(m.index!, m.index! + m[0].length, 'EMAIL', 0.98, 'Email address', 'EMAIL:' + m[0].toLowerCase());
  }

  // SSN with separators
  for (const m of text.matchAll(/(?<![\d-])(\d{3})([- ])(\d{2})\2(\d{4})(?![\d-])/g)) {
    const [, a, , g, s] = m;
    if (!validSsn(a, g, s)) continue;
    const conf = m[2] === '-' ? 0.95 : 0.7;
    push(m.index!, m.index! + m[0].length, 'SSN', conf, 'Social Security number format', 'SSN:' + a + g + s);
  }
  // Nine digits with a Social Security or tax id label
  for (const m of text.matchAll(/(?<![\d-])\d{9}(?![\d-])/g)) {
    const ctx = before(text, m.index!);
    const d = m[0];
    if (SSN_CTX.test(ctx) && validSsn(d.slice(0, 3), d.slice(3, 5), d.slice(5))) {
      push(m.index!, m.index! + 9, 'SSN', 0.9, 'Nine digits after a Social Security label', 'SSN:' + d);
    } else if (EIN_CTX.test(ctx)) {
      push(m.index!, m.index! + 9, 'EIN', 0.85, 'Nine digits after an EIN label', 'EIN:' + d);
    } else if (ROUTING_CTX.test(ctx)) {
      push(m.index!, m.index! + 9, 'ROUTING', abaChecksum(d) ? 0.92 : 0.7, 'Nine digits after a routing label', 'ROUTING:' + d);
    }
  }

  // EIN
  for (const m of text.matchAll(/(?<![\d-])(\d{2})-(\d{7})(?![\d-])/g)) {
    const ctx = before(text, m.index!);
    const labeled = EIN_CTX.test(ctx);
    if (EIN_PREFIXES.has(m[1])) push(m.index!, m.index! + m[0].length, 'EIN', labeled ? 0.97 : 0.8, 'Employer ID format', 'EIN:' + m[1] + m[2]);
    else if (labeled) push(m.index!, m.index! + m[0].length, 'EIN', 0.6, 'Employer ID with label', 'EIN:' + m[1] + m[2]);
  }

  // Routing numbers with a label (hyphenless handled above); also labeled with spaces
  for (const m of text.matchAll(/(?:routing|aba|rtn)[^\n\d]{0,20}(\d{9})(?!\d)/gi)) {
    const d = m[1];
    const start = m.index! + m[0].length - 9;
    if (!out.some((s) => s.start === start && s.type === 'ROUTING')) push(start, start + 9, 'ROUTING', abaChecksum(d) ? 0.92 : 0.7, 'Routing number', 'ROUTING:' + d);
  }

  // Cards
  for (const m of text.matchAll(/(?<![\d])(?:\d[ -]?){12,18}\d(?![\d])/g)) {
    const d = digitsOnly(m[0]);
    if (d.length < 13 || d.length > 19) continue;
    if (!luhn(d) || !cardPrefixOk(d)) continue;
    push(m.index!, m.index! + m[0].length, 'CARD', 0.95, 'Card number that passes the Luhn check', 'CARD:' + d);
  }

  // Phones
  for (const m of text.matchAll(/(?<![\d-])(?:\+?1[\s.-]?)?(?:\((\d{3})\)\s?|(\d{3})[\s.-])(\d{3})[\s.-](\d{4})(?:[ \t]*(?:x|ext\.?|extension)[ \t]*\d{1,5})?(?!\d)/gi)) {
    const area = m[1] ?? m[2];
    const ex = m[3];
    if (!/^[2-9]/.test(area) || !/^[2-9]/.test(ex)) continue;
    // 800 style numbers belong to businesses and agencies, so they stay unless a label says the number is a person's.
    if (TOLL_FREE.has(area) && !/(?:cell|mobile|home|direct|personal|his|her|my)[^\n\d]{0,15}$/i.test(before(text, m.index!, 25))) continue;
    push(m.index!, m.index! + m[0].length, 'PHONE', 0.9, 'US phone number', 'PHONE:' + area + ex + m[4]);
  }
  for (const m of text.matchAll(/(?<![\d-])(\d{10})(?![\d-])/g)) {
    if (PHONE_CTX.test(before(text, m.index!)) && /^[2-9]\d{2}[2-9]/.test(m[1])) push(m.index!, m.index! + 10, 'PHONE', 0.85, 'Ten digits after a phone label', 'PHONE:' + m[1]);
  }

  // Dates
  const dateRes: RegExp[] = [
    /(?<![\d/])(?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01])[/-](?:19|20)?\d{2}(?![\d/])/g,
    /(?<![\d-])(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\d-])/g,
    /(?<![\d.])(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:19|20)\d{2}(?![\d.])/g,
    new RegExp(`\\b${MONTHS}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(?:19|20)\\d{2}\\b`, 'g'),
    new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTHS}\\.?,?\\s+(?:19|20)\\d{2}\\b`, 'g'),
  ];
  // A pasted table with a "Date of birth" column: every date under that heading is a birth date, not only the first row's.
  const birthCells = new Map<number, Array<{ a: number; b: number }>>();
  {
    const BIRTH_HEAD = /(?:^|[ _-])(?:dob|d\.o\.b\.?|date[ _-]of[ _-]birth|birth[ _-]?date|birthday)$/i;
    const cellsOf = (line: string, delim: string) => {
      const out: Array<{ a: number; b: number }> = [];
      let a = 0;
      for (let i = 0; i <= line.length; i++) {
        if (i === line.length || line[i] === delim) {
          out.push({ a, b: i });
          a = i + 1;
        }
      }
      return out;
    };
    const rawLines = text.split('\n');
    const starts: number[] = [];
    let pos = 0;
    for (const l of rawLines) {
      starts.push(pos);
      pos += l.length + 1;
    }
    for (let h = 0; h < rawLines.length - 1; h++) {
      const head = rawLines[h].replace(/\r$/, '');
      if (!/birth|dob|d\.o\.b/i.test(head)) continue;
      for (const delim of ['|', '\t', ';', ',']) {
        const hc = cellsOf(head, delim);
        if (hc.length < 2) continue;
        const col = hc.findIndex((c) => BIRTH_HEAD.test(head.slice(c.a, c.b).trim()));
        if (col < 0) continue;
        for (let r = h + 1; r < rawLines.length && r <= h + 5000; r++) {
          const row = rawLines[r].replace(/\r$/, '');
          if (!row.trim()) break;
          const rc = cellsOf(row, delim);
          if (rc.length !== hc.length) break;
          birthCells.set(starts[r], [{ a: starts[r] + rc[col].a, b: starts[r] + rc[col].b }]);
        }
        break;
      }
    }
  }
  const seenDates = new Set<number>();
  for (const re of dateRes) {
    for (const m of text.matchAll(re)) {
      if (seenDates.has(m.index!)) continue;
      seenDates.add(m.index!);
      const lineStart = text.lastIndexOf('\n', m.index! - 1) + 1;
      // "DOB on file: Priya 3/14/1966, Arun 8/2/1961": a birth label earlier on the same line covers every full date after it.
      const birthYear = /(?:19\d{2}|20(?:0\d|1[0-2]))/.test(m[0]);
      // Chat: "...but not her DOB" on one line, then "its 11/06/1958" on the next. The line before asks for a birth date and holds no date of its own.
      const prevStart = lineStart > 1 ? text.lastIndexOf('\n', lineStart - 2) + 1 : 0;
      const prevLine = lineStart > 0 ? text.slice(prevStart, lineStart) : '';
      const answersBirthQuestion = birthYear && m[0].length >= 8 && /\b(?:dob|d\.o\.b|date\s+of\s+birth|birth\s*date|birthday|b-day)\b/i.test(prevLine) && !/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?:19|20)\d{2}-\d{2}-\d{2}/.test(prevLine) && !new RegExp(MONTHS + '\\.?\\s+\\d{1,2}', 'i').test(prevLine);
      // "dates of birth are 07/22/1951 and" at the end of a line, "02/09/1954" at the start of the next: the list carries over the line break.
      const startsLine = /^[ \t]*$/.test(text.slice(lineStart, m.index!));
      const continuesBirthList = birthYear && startsLine && BIRTH_WORD.test(prevLine) && /(?:\d|\band|[,;&])\s*$/i.test(prevLine);
      const inBirthCell = (birthCells.get(lineStart) ?? []).some((c) => m.index! >= c.a && m.index! + m[0].length <= c.b);
      const dob = inBirthCell || DOB_CTX.test(before(text, m.index!)) || (BIRTH_WORD.test(text.slice(Math.max(lineStart, m.index! - 90), m.index!)) && birthYear) || answersBirthQuestion || continuesBirthList;
      if (dob) push(m.index!, m.index! + m[0].length, 'DOB', 0.92, 'Date after a birth date label', 'DOB:' + m[0]);
      else if (DOD_CTX.test(before(text, m.index!))) push(m.index!, m.index! + m[0].length, 'DATE', 0.8, 'Date of death', 'DATE:' + m[0]);
      else if (opts.maskAllDates) push(m.index!, m.index! + m[0].length, 'DATE', 0.8, 'Date', 'DATE:' + m[0]);
    }
  }

  // Account numbers
  const labeled = /\b(?:acct|account|a\/c|acc)\b\.?\s*(?:#|no\.?|number|num\.?|id)?(?:[ \t]+(?:assigned|issued|opened|on[ \t]+file))?\s*[:#]?\s*((?:[A-Z]{1,4}[ -]?)?\d[\d -]{3,20}\d|[A-Z]\d{2}-?\d{6})/gi;
  for (const m of text.matchAll(labeled)) {
    let v = m[1];
    // "moved the account to 4408 2271 9936": a lowercase word is not a letter prefix of the number.
    const lowerPrefix = /^[a-z]{1,4}[ -]?(?=\d)/.exec(v);
    if (lowerPrefix) v = v.slice(lowerPrefix[0].length);
    const d = digitsOnly(v);
    if (d.length < 6) continue;
    const start = m.index! + m[0].length - v.length;
    push(start, start + v.length, 'ACCOUNT', 0.9, 'Number after an account label', 'ACCOUNT:' + d);
  }
  for (const m of text.matchAll(/(?<![\w-])[A-Z]\d{2}-\d{6}(?![\w-])/g)) {
    push(m.index!, m.index! + m[0].length, 'ACCOUNT', 0.8, 'Account number format (letter, two digits, six digits)', 'ACCOUNT:' + digitsOnly(m[0]));
  }
  for (const m of text.matchAll(/(?<![\w-])(\d{4})-(\d{4})(?![\w-])/g)) {
    if (/^(?:19|20)\d{2}$/.test(m[1]) && /^(?:19|20)\d{2}$/.test(m[2])) continue;
    push(m.index!, m.index! + m[0].length, 'ACCOUNT', 0.7, 'Account number format (four digits, hyphen, four digits)', 'ACCOUNT:' + m[1] + m[2]);
  }
  for (const m of text.matchAll(/(?<![\w$.,-])\d{8,12}(?![\w.,-]|\.\d)/g)) {
    const ctx = before(text, m.index!, 25);
    const labeledAcct = ACCT_CTX.test(ctx);
    if (!labeledAcct && SECURITY_ID_CTX.test(before(text, m.index!, 90))) continue;
    push(m.index!, m.index! + m[0].length, 'ACCOUNT', labeledAcct ? 0.85 : 0.55, 'Long digit run that looks like an account number', 'ACCOUNT:' + m[0]);
  }
  // "SSN verified on the W-9, ends 6612": last four digits after an SSN or account label are personal data in any mode.
  for (const m of text.matchAll(/\b(ssn|social(?:\s+security)?|tax\s*id|tin|acct|account|checking|savings|ira|roth|brokerage|debit|credit\s+card|card|visa|mastercard|amex|loan|mortgage|bank)\b[^\n.]{0,40}?\b(?:ending|ends|ended|last\s*(?:4|four)(?:\s*digits)?)(?:\s*(?:in|with|of|is))?\s*:?\s*(\d{4})\b/gi)) {
    const d = m[2];
    const start = m.index! + m[0].length - 4;
    const isSsn = /^(?:ssn|social|tax|tin)/i.test(m[1]);
    push(start, start + 4, isSsn ? 'SSN' : 'ACCOUNT', 0.7, isSsn ? 'Last four of a Social Security number' : 'Last four digits of an account', (isSsn ? 'SSN4:' : 'ACCOUNT4:') + d);
  }
  // Chat: one line asks for the last four digits and the next line answers with just those four: "...the last four of your SSN." then "[09:43] Customer: 5518".
  for (const m of text.matchAll(/^([^\n]*\blast[ \t]*(?:4|four)\b[^\n]*)\r?\n((?:\[[^\]\n]{1,12}\][ \t]*)?(?:\p{L}[\p{L} .'’-]{0,24}:[ \t]*)?)(\d{4})(?![\d\w-])/gimu)) {
    const social = /\b(?:ssn|social|tax[ \t]*id|itin)\b/i.test(m[1]);
    if (!social && !/\b(?:acct|account|card|checking|savings|ira|loan|routing)\b/i.test(m[1])) continue;
    const start = m.index! + m[0].length - 4;
    push(start, start + 4, social ? 'SSN' : 'ACCOUNT', 0.8, 'Four digits that answer a question about the last four', (social ? 'SSN4:' : 'ACCOUNT4:') + m[3]);
  }
  if (opts.strict) {
    for (const m of text.matchAll(/(?:\bx{2,}|\*{2,}|•{2,}|\.{3})\s?-?(\d{4})\b|\b(?:ending|ends|last\s*(?:4|four)(?:\s*digits)?)(?:\s*(?:in|with|of))?\s*:?\s*(\d{4})\b/gi)) {
      const d = m[1] ?? m[2];
      const start = m.index! + m[0].length - d.length;
      push(start, start + 4, 'ACCOUNT', 0.55, 'Last four digits of an account', 'ACCOUNT4:' + d);
    }
  }

  // A social security number typed one digit at a time after its label: "ssn 2 3 9 4 4 1 7 0 6".
  for (const m of text.matchAll(/\b(?:ssn|social(?:[ \t]+security)?(?:[ \t]+(?:number|no\.?|#))?|tax[ \t]*id|itin)\b[^\n\d]{0,25}((?:\d[ .-]){8}\d)(?!\d)/gi)) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'SSN', 0.88, 'Nine single digits after a social security label', 'SSN:' + m[1].replace(/\D/g, ''));
  }
  // Dictated numbers: "two three nine five five five zero one eight eight"
  for (const m of text.matchAll(new RegExp(`(?<![\\p{L}])(?:(?:${NUMBER_WORDS})(?:[\\s,.-]+(?:(?:dash|hyphen)[\\s,.-]+)?|(?![\\p{L}]))){7,12}`, 'giu'))) {
    const body = m[0].replace(/[\s,.-]+$/, '');
    const words = body.toLowerCase().split(/[\s,.-]+/).filter((w) => w !== 'dash' && w !== 'hyphen');
    if (words.length < 7) continue;
    const type: EntityType = words.length === 10 || words.length === 11 ? 'PHONE' : words.length === 9 ? 'SSN' : 'ACCOUNT';
    push(m.index!, m.index! + body.length, type, 0.75, 'Digits spoken as words', type + ':spoken:' + words.join(' '));
  }
  // Dictated birth dates: "date of birth is one one nineteen fifty one"
  for (const m of text.matchAll(new RegExp(`\\b(?:date\\s+of\\s+birth|dob|birth\\s*date|birthday|born)(?:\\s+(?:is|was|on|in))?\\s+((?:(?:${NUMBER_WORDS}|${DATE_WORDS})(?:[\\s,-]+|(?![\\p{L}]))){3,10})`, 'giu'))) {
    const body = m[1].replace(/[\s,-]+$/, '');
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + body.length, 'DOB', 0.8, 'Birth date spoken as words', 'DOB:spoken:' + body.toLowerCase().replace(/\s+/g, ' '));
  }

  // Addresses
  const streetRe = new RegExp(
    `(?<![\\w])(\\d{1,6})\\s+((?:(?:[NSEW]\\.?|North|South|East|West|N\\.?E\\.?|N\\.?W\\.?|S\\.?E\\.?|S\\.?W\\.?)\\s+)?(?:[\\p{L}0-9.'\\u2019-]+\\s+){1,4}?)${STREET_SUFFIX}\\b\\.?(?:[ \\t]+(?:North|South|East|West|Northeast|Northwest|Southeast|Southwest|NE|NW|SE|SW|N|S|E|W)\\b\\.?(?=[ \\t]*(?:[,;)\\n]|$|(?:Apt|Unit|Suite|Ste|#))))?(?:,?\\s*(?:Apt|Unit|Suite|Ste|#)\\.?\\s*[\\w-]+)?`,
    'giu',
  );
  // A number earlier on the line can open a match that fails the word check ("ORD-2026-771903 shipped to 1507 Whitcomb Street"), so a failed match
  // moves on by one character instead of swallowing the real address that starts further along.
  for (let m = streetRe.exec(text); m; m = streetRe.exec(text)) {
    const words = m[2].trim().split(/\s+/);
    if (!words.every(wordOk) || /^(?:of|the|and|de|la|del)$/i.test(words[0])) {
      streetRe.lastIndex = m.index + 1;
      continue;
    }
    push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.85, 'Street address', 'ADDRESS:' + m[0].toLowerCase().replace(/\s+/g, ' '));
  }
  for (const m of text.matchAll(/\bP\.?\s?O\.?\s?Box\s+\d+\b/gi)) {
    push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.85, 'PO Box', 'ADDRESS:' + m[0].toLowerCase());
  }
  const stateZip = new RegExp(`(?:([\\p{Lu}][\\p{L}.'\\u2019-]+(?:[ \\t](?:(?:of|de|la|del|du|the)[ \\t])?[\\p{Lu}][\\p{L}.'\\u2019-]+){0,2}),\\s*)?\\b(?:${US_STATES.split(' ').join('|')}|${US_STATE_NAMES})\\s+\\d{5}(?:-\\d{4})?\\b`, 'gu');
  for (const m of text.matchAll(stateZip)) {
    // Skip a city that starts mid word, and avoid swallowing a street already caught.
    push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.8, 'City, state and ZIP', 'ADDRESS:' + m[0].toLowerCase().replace(/\s+/g, ' '));
  }

  // "old one ended 5509", "the card ending 4417": the last four digits of an account when the sentence says so.
  for (const m of text.matchAll(/\b(?:one|account|acct|card|ira|roth|it)\s+(?:ended|ending|ends)\s+(?:in\s+)?(\d{4})\b/gi)) {
    const start = m.index! + m[0].length - 4;
    push(start, start + 4, 'ACCOUNT', 0.7, 'Last four digits of an account', 'ACCOUNT4:' + m[1]);
  }
  // Card security code: "cvv 417".
  for (const m of text.matchAll(/\b(?:cvv2?|cvc2?|cid|security\s+code|card\s+code)\b[^\n\d]{0,12}(\d{3,4})(?!\d)/gi)) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'PIN', 0.9, 'Card security code', 'PIN:' + m[1]);
  }
  // A Social Security number read out digit by digit: "5 3 1 - 4 4 - 8 1 9 2".
  for (const m of text.matchAll(/(?<![\d])(\d)[ ](\d)[ ](\d)[ ]?[-–][ ]?(\d)[ ](\d)[ ]?[-–][ ]?(\d)[ ](\d)[ ](\d)[ ](\d)(?!\d)/g)) {
    const d = m.slice(1).join('');
    if (validSsn(d.slice(0, 3), d.slice(3, 5), d.slice(5))) push(m.index!, m.index! + m[0].length, 'SSN', 0.88, 'Social Security number with spaces between the digits', 'SSN:' + d);
  }
  // "0031 8820 4417": twelve digits in three groups of four. Not a card (those are sixteen), so it is an account or a routing and account pair.
  for (const m of text.matchAll(/(?<![\w$.,-])(?<!\d[ -])(\d{4})([ -])(\d{4})\2(\d{4})(?![\w,-]|\.\d|[ ]\d)/g)) {
    if (/^(?:19|20)\d{2}$/.test(m[1]) && /^(?:19|20)\d{2}$/.test(m[3]) && /^(?:19|20)\d{2}$/.test(m[4])) continue;
    const near = before(text, m.index!, 60);
    const labeledAcct = ACCT_CTX.test(before(text, m.index!, 30)) || /(?:\baccount\b|\bacct\b|direct[ \t]+debit|checking|savings|wire|deposit)[^\n]{0,40}$/i.test(near);
    if (!labeledAcct && SECURITY_ID_CTX.test(before(text, m.index!, 90))) continue;
    push(m.index!, m.index! + m[0].length, 'ACCOUNT', labeledAcct ? 0.82 : 0.6, 'Account number in three groups of four digits', 'ACCOUNT:' + m[1] + m[3] + m[4]);
  }
  // "IRA is 8841 2203": eight digits in two groups after an account word.
  for (const m of text.matchAll(/(?<![\w$.,-])(\d{4})[ ](\d{4})(?![\w.,-])/g)) {
    if (/^(?:19|20)\d{2}$/.test(m[1]) && /^(?:19|20)\d{2}$/.test(m[2])) continue;
    if (!ACCT_CTX.test(before(text, m.index!, 30))) continue;
    push(m.index!, m.index! + m[0].length, 'ACCOUNT', 0.8, 'Account number in two groups of four digits', 'ACCOUNT:' + m[1] + m[2]);
  }
  // Letters, a hyphen and a long number: "TDA-5521904", "LTC-2290471-B".
  for (const m of text.matchAll(/(?<![\w-])(?!(?:INC|CHG|REQ|RITM|TASK|PRB|TKT|SR|CVE|CWE|RFC|ISO|IEEE|NIST)-)[A-Z]{2,5}-(?:\d{6,12}(?:-[A-Z0-9]{1,3})?|\d{4}-\d{5,10})(?![\w-])/g)) {
    push(m.index!, m.index! + m[0].length, 'ACCOUNT', 0.7, 'Account or policy number format (letters, hyphen, long number)', 'ACCOUNT:' + m[0].toLowerCase());
  }
  // Statements show a masked number with the last four digits left: "***-**-5817", "xxx-xx-5817", "****1234", "x1234".
  for (const m of text.matchAll(/(?<![\w*])(?:\*{3}|[xX]{3})[- ]?(?:\*{2}|[xX]{2})[- ]?(\d{4})(?!\d)/g)) {
    const start = m.index! + m[0].length - 4;
    push(start, start + 4, 'SSN', 0.8, 'Last four digits of a masked Social Security number', 'SSN4:' + m[1]);
  }
  for (const m of text.matchAll(/(?<![\w*])(?:\*{2,}|[xX]{2,}|[xX•]{1,}[ ]?)[ -]?(\d{4})(?!\d)/g)) {
    if (out.some((x) => x.start < m.index! + m[0].length && m.index! < x.end)) continue;
    const start = m.index! + m[0].length - 4;
    push(start, start + 4, 'ACCOUNT', 0.7, 'Last four digits of a masked account number', 'ACCOUNT4:' + m[1]);
  }
  // Short group, hyphen, longer group: "7742-190335".
  for (const m of text.matchAll(/(?<![\w-])\d{3,5}-\d{5,8}(?![\w-])/g)) {
    push(m.index!, m.index! + m[0].length, 'ACCOUNT', 0.7, 'Account number format (digits, hyphen, longer digits)', 'ACCOUNT:' + digitsOnly(m[0]));
  }
  // Claim, policy, member and loan numbers after their label, in capital letters and digits: "claim CLM-2026-0049318", "policy HO3 7714 2290 05".
  const ID_VALUE = String.raw`(?:[A-Z]{2,5}|[A-Z0-9]{0,6}\d[A-Z0-9]{0,6})(?:[ -](?=[A-Z0-9]*\d)[A-Z0-9]{2,8}){1,5}|(?=[A-Z0-9-]*\d)[A-Z0-9-]{6,20}`;
  const LABELED_ID = new RegExp(String.raw`\b(claim|policy|member|certificate|loan|case|contract|annuity|customer|client|employee|student|notice(?=[ \t]+(?:nos?\.?|numbers?|num\.?|reference|ref)\b)|participant(?=[ \t]+(?:nos?\.?|numbers?|num\.?|ids?)\b)|medicare(?:[ \t]+beneficiary)?(?=[ \t]+(?:nos?\.?|numbers?|num\.?|ids?|identifier)\b)|mbi(?=[ \t]*[:#]|[ \t]+(?:nos?\.?|numbers?|ids?|is|was)\b)|(?:(?:police|incident|accident|offense|crime)[ \t]+)?report(?=[ \t]+(?:nos?\.?|numbers?|num\.?|#))|accession(?=[ \t]+(?:nos?\.?|numbers?|num\.?|ids?|#)))(?:[ \t]+(?:nos?\.?|numbers?|num\.?|ids?|opened|filed|assigned|logged|created|reference|ref|issued|is|was|as|from|them|with|you|on|file|under|the|card|her|his|my|their|our|declarations|page|letter|form|statement|shows|reads|says|listed|printed)){0,6}[ \t]*[:#]?[ \t]*(${ID_VALUE})(?![A-Za-z0-9])`, 'gi');
  /** "Student IDs: S-220418 and S-231907": the numbers that follow in the same list are the same kind of number. */
  const NEXT_ID = new RegExp(String.raw`^[ \t]*(?:,|and|&|or)[ \t]+((?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{4,23}(?<=[A-Z0-9]))(?![A-Za-z0-9-])`);
  for (const m of text.matchAll(LABELED_ID)) {
    const v = m[2];
    if (v !== v.toUpperCase() || digitsOnly(v).length < 5) continue;
    const kind = m[1].toLowerCase();
    const type: EntityType = kind === 'claim' ? 'CLAIM' : kind === 'policy' ? 'POLICY' : kind === 'member' || kind === 'certificate' || kind === 'mbi' || kind.startsWith('medicare') ? 'MEMBER' : kind === 'case' || kind === 'notice' || kind === 'accession' || kind.endsWith('report') ? 'CASE' : kind === 'customer' || kind === 'client' || kind === 'employee' || kind === 'student' || kind === 'participant' ? 'CLIENTID' : 'ACCOUNT';
    const start = m.index! + m[0].length - v.length;
    push(start, start + v.length, type, 0.78, `Number after the word ${kind}`, `${type}:` + v.replace(/[ -]/g, ''));
    let pos = m.index! + m[0].length;
    for (let k = 0; k < 4; k++) {
      const n = NEXT_ID.exec(text.slice(pos));
      if (!n || n[1] !== n[1].toUpperCase() || digitsOnly(n[1]).length < 5) break;
      const s2 = pos + n[0].length - n[1].length;
      push(s2, s2 + n[1].length, type, 0.76, `Number in a list after the word ${kind}`, `${type}:` + n[1].replace(/[ -]/g, ''));
      pos += n[0].length;
    }
  }
  // A five digit employee, student or member number is too short for the general rule above, so it needs its "number", "no." or "ID" beside it: "employee number 88213".
  for (const m of text.matchAll(/\b(employee|student|member)[ \t]+(?:nos?\.?|numbers?|num\.?|ids?|#)[ \t]*[:#]?[ \t]*(\d{5})(?!\d)/gi)) {
    const kind = m[1].toLowerCase();
    const start = m.index! + m[0].length - 5;
    push(start, start + 5, kind === 'member' ? 'MEMBER' : 'CLIENTID', 0.76, `Number after "${kind} number"`, `${kind === 'member' ? 'MEMBER' : 'CLIENTID'}:` + m[2]);
  }
  // Payroll shorthand: "EE 40771" is employee 40771.
  for (const m of text.matchAll(/(?<![\w-])EE[ \t]*#?[ \t]*(\d{5,8})(?![\w-])/g)) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'CLIENTID', 0.74, 'Number after EE (employee)', 'CLIENTID:' + m[1]);
  }
  // "His SSN are 6620. Daphne's last four are 0917": the last four digits of an SSN, when a Social Security number came up earlier in the same paragraph.
  for (const m of text.matchAll(/\blast[ \t]+(?:four|4)(?:[ \t]+digits)?[ \t]+(?:are|is|=|:)[ \t]*(\d{4})(?!\d)/gi)) {
    const before = text.slice(Math.max(0, m.index! - 240), m.index!);
    const para = before.slice(before.lastIndexOf('\n\n') + 1);
    if (!/\b(?:ssn|social[ \t]+security|social)\b/i.test(para)) continue;
    const start = m.index! + m[0].length - 4;
    push(start, start + 4, 'SSN', 0.72, 'Last four digits of an SSN named earlier in the paragraph', 'SSN4:' + m[1]);
  }
  // File, docket, reference, bar, CRD and similar numbers need a "no." or "number" (or a colon for "Reference:") beside them: a bare "file 2026" is not one.
  const ID_VALUE_NOSPACE = String.raw`(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{4,23}(?<=[A-Z0-9])`;
  for (const m of text.matchAll(new RegExp(String.raw`\b(file|docket|bar|crd|npi|nmls|commission)(?:[ \t]+(?:nos?\.?|numbers?|num\.?|ids?|#))[ \t]*[:#]?[ \t]*(${ID_VALUE_NOSPACE})(?![A-Za-z0-9-])`, 'gi'))) {
    const v = m[2];
    if (v !== v.toUpperCase() || digitsOnly(v).length < 5) continue;
    const kind = m[1].toLowerCase();
    const type: EntityType = kind === 'file' || kind === 'docket' ? 'CASE' : 'LICENSE';
    const start = m.index! + m[0].length - v.length;
    push(start, start + v.length, type, 0.76, `Number after "${m[1]}"`, `${type}:` + v.replace(/-/g, ''));
  }
  // A notary commission number is often letters, a space and digits: "commission number HH 223871".
  for (const m of text.matchAll(/\bcommission[ \t]+(?:nos?\.?|numbers?|#)[ \t]*[:#]?[ \t]*([A-Z]{1,3}[ -]?\d{5,8})(?![\w-])/gi)) {
    if (m[1] !== m[1].toUpperCase()) continue;
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'LICENSE', 0.74, 'Number after "commission number"', 'LICENSE:' + m[1].replace(/[ -]/g, ''));
  }
  for (const m of text.matchAll(new RegExp(String.raw`\bCRD[ \t]*[:#]?[ \t]*(\d{5,9})(?!\d)`, 'g'))) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'LICENSE', 0.74, 'Number after CRD', 'LICENSE:' + m[1]);
  }
  for (const m of text.matchAll(new RegExp(String.raw`\b(?:reference|ref\.?)[ \t]*(?:no\.?|number|num\.?|#)?[ \t]*:[ \t]*(${ID_VALUE_NOSPACE})(?![A-Za-z0-9-])`, 'gi'))) {
    const v = m[1];
    if (v !== v.toUpperCase() || !/[A-Z]/.test(v) || digitsOnly(v).length < 4) continue;
    const start = m.index! + m[0].length - v.length;
    push(start, start + v.length, 'CASE', 0.7, 'Reference number after its label', 'CASE:' + v.replace(/-/g, ''));
  }
  // Preparer tax ID and parcel numbers after their labels.
  for (const m of text.matchAll(/\bptin\b[^\n\d]{0,10}(P\d{8})(?!\d)/gi)) {
    const start = m.index! + m[0].length - 9;
    push(start, start + 9, 'LICENSE', 0.85, 'Preparer tax ID after the word PTIN', 'LICENSE:' + m[1].toUpperCase());
  }
  for (const m of text.matchAll(/\bparcel(?:[ \t]+(?:id|no\.?|number|#))?[ \t]*[:#]?[ \t]*((?=[0-9A-Z-]*\d)[0-9A-Z][0-9A-Z-]{5,22})(?![0-9A-Za-z-])/gi)) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'ADDRESS', 0.78, 'Parcel number after its label', 'ADDRESS:parcel:' + m[1].toLowerCase());
  }
  // MRN and medical record numbers.
  for (const m of text.matchAll(/\b(?:mrn|medical[ \t]+record(?:[ \t]+(?:no\.?|number))?)[ \t]*[:#]?[ \t]*(\d{5,12})(?!\d)/gi)) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'MRN', 0.85, 'Number after a medical record label', 'MRN:' + m[1]);
  }
  // Usernames after their label.
  for (const m of text.matchAll(/\b(?:user[ _-]?name|user[ _-]?id|userid|login[ _-]?(?:id|name)|screen[ _-]?name|login[ \t]+for[ \t]+[^\n:]{0,40}?[ \t]+is)[ \t]*(?:is|was|=|:)?[ \t]*([A-Za-z0-9][A-Za-z0-9._-]{4,40})(?![A-Za-z0-9._@-])/gi)) {
    const v = m[1];
    if (!/[\d._-]/.test(v) && (v.length < 6 || COMMON_WORDS.has(v.toLowerCase()))) continue;
    if (/^(?:is|was|required|optional|none|null|blank|empty|unknown)$/i.test(v)) continue;
    const start = m.index! + m[0].length - v.length;
    push(start, start + v.length, 'ACCOUNT', 0.78, 'Username after its label', 'ACCOUNT:user:' + v.toLowerCase());
  }
  // "Last four of my social is 8204".
  for (const m of text.matchAll(/\b(?:last|final)[ \t]+(?:4|four)(?:[ \t]+digits)?[ \t]+of[ \t]+(?:my|his|her|their|the|our)?[ \t]*(ssn|social(?:[ \t]+security)?|tax[ \t]*id|account|acct|card|number)\b[^\n\d]{0,12}(\d{4})(?!\d)/gi)) {
    const social = /^(?:ssn|social|tax)/i.test(m[1]);
    const start = m.index! + m[0].length - 4;
    push(start, start + 4, social ? 'SSN' : 'ACCOUNT', 0.85, 'Last four digits after a label', (social ? 'SSN4:' : 'ACCOUNT4:') + m[2]);
  }
  // An agency receipt number: "Receipt number for the earlier filing: MSC2690155123". It has letters in it; a shop receipt of digits only is left readable.
  for (const m of text.matchAll(/\breceipt[ \t]+(?:nos?\.?|numbers?|num\.?|#)(?:[ \t]+(?:for|of)[^:\n]{0,50})?[ \t]*(?:is|was|:|#)?[ \t]*((?=[A-Z0-9-]*[A-Z])(?=[A-Z0-9-]*\d{5})[A-Z0-9-]{8,20})(?![A-Za-z0-9])/gi)) {
    const v = m[1];
    if (v !== v.toUpperCase()) continue;
    const start = m.index! + m[0].length - v.length;
    push(start, start + v.length, 'CASE', 0.78, 'Number after the word receipt', 'CASE:' + v.replace(/-/g, ''));
  }
  // An alien registration number after its label: "Alien registration number: A208771345", "A-Number A-208-771-345".
  for (const m of text.matchAll(/\b(?:alien[ \t]+(?:registration[ \t]+)?(?:nos?\.?|numbers?|num\.?|#)|a[- ]?(?:numbers?|nos?\.?|#))[ \t]*(?:is|was|:|#)?[ \t]*(A[- ]?\d{3}[- ]?\d{3}[- ]?\d{2,3}|\d{3}[- ]?\d{3}[- ]?\d{3})(?!\d)/gi)) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'NATIONALID', 0.88, 'Alien registration number', 'NATIONALID:' + digitsOnly(m[1]));
  }
  // A PIN written out: "PIN is 7731".
  for (const m of text.matchAll(/\b(?:pin|passcode)(?:[ \t]+code)?(?:[ \t]+for[ \t]+(?:the[ \t]+)?(?:tax[ \t]+year[ \t]+)?\d{4}(?:[ \t]+(?:tax[ \t]+)?return)?)?[ \t]*(?:is|was|=|:|#)[ \t]*(\d{4,8})(?!\d)/gi)) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'PIN', 0.85, 'Digits after the word PIN', 'PIN:' + m[1]);
  }
  // "temporary PIN 5530719", "meeting passcode 771204": the digits follow the word directly. Four to eight digits, not part of a longer number.
  for (const m of text.matchAll(/\b(?:pin|passcode)(?:[ \t]+code)?[ \t]+(\d{4,8})(?![\d-])/gi)) {
    const start = m.index! + m[0].length - m[1].length;
    if (out.some((x) => x.start <= start && start < x.end)) continue;
    push(start, start + m[1].length, 'PIN', 0.8, 'Digits right after the word PIN or passcode', 'PIN:' + m[1]);
  }
  // A VIN after its own label is masked whatever its check digit says; a person may have mistyped it.
  for (const m of text.matchAll(/\bVIN\b[ \t]*(?:#|no\.?|number)?[ \t]*[:#]?[ \t]*([A-HJ-NPR-Z0-9]{17})(?![A-Za-z0-9])/gi)) {
    if (!/\d/.test(m[1]) || !/[A-Za-z]/.test(m[1])) continue;
    const start = m.index! + m[0].length - 17;
    push(start, start + 17, 'VIN', 0.88, 'Vehicle identification number after the word VIN', 'VIN:' + m[1].toUpperCase());
  }
  // Vehicle identification numbers: seventeen characters with a passing check digit.
  for (const m of text.matchAll(/(?<![A-Za-z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])/g)) {
    if (/\d/.test(m[0]) && /[A-Z]/.test(m[0]) && vinOk(m[0])) push(m.index!, m.index! + 17, 'VIN', 0.9, 'Vehicle identification number with a valid check digit', 'VIN:' + m[0]);
  }

  // Passport numbers need the word "passport" beside them, so they are found with no industry profile switched on.
  for (const m of text.matchAll(/\bpassport(?:[ \t]+(?:no\.?|number|num\.?|#|id))?(?:[ \t]*\([^)\n]{1,15}\))?(?:[ \t]+(?:is|was))?[ \t]*[:#=]?[ \t]*(?:no\.?|number|num\.?|#)?[ \t]*[:#=]?[ \t]*((?=[A-Z0-9]*\d)[A-Z0-9]{6,10}|[A-Z]{1,3}[ \t-]\d{5,9})(?![A-Za-z0-9])/gi)) {
    // Letters, a space and digits ("PAA 226418") must be written in capitals, so "passport is up 123456" is left alone.
    if (/[ \t-]/.test(m[1]) && !/^[A-Z]{1,3}[ \t-]\d{5,9}$/.test(m[1])) continue;
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'PASSPORT', 0.88, 'Number after the word passport', 'PASSPORT:' + m[1].toLowerCase().replace(/[ \t-]/g, ''));
  }
  // "1750 Pine Ridge Road #212, Naples 34109": a ZIP after a city with no state, on a line that already has a street.
  for (const m of text.matchAll(new RegExp(`\\b${STREET_SUFFIX}\\b[^\\n]{0,40}?(?:,[ \\t]*(?:\\p{Lu}[\\p{L}.'-]+[ \\t]+){1,3}|[ \\t]+(?:in|at|near)[ \\t]+(?:\\p{Lu}[\\p{L}.'-]+[ \\t]+){0,2}\\p{Lu}[\\p{L}.'-]+,[ \\t]*)(\\d{5})(?![\\d-])`, 'gu'))) {
    const start = m.index! + m[0].length - 5;
    if (/(?:^|[ \t])[A-Z]{2}[ \t]+$/.test(text.slice(Math.max(0, start - 6), start))) continue; // a state sits there, the full address rule has it
    push(start, start + 5, 'ADDRESS', 0.75, 'ZIP code after a city and a street address', 'ADDRESS:zip:' + m[1]);
  }
  // Spoken ZIP code, street address and email, as a transcript writes them.
  for (const m of text.matchAll(new RegExp(`\\bzip(?:\\s*code)?[\\s:,]+((?:(?:${NUMBER_WORDS})\\s+){4}(?:${NUMBER_WORDS}))(?![\\p{L}])`, 'giu'))) {
    const start = m.index! + m[0].length - m[1].length;
    push(start, start + m[1].length, 'ADDRESS', 0.8, 'ZIP code spoken as words', 'ADDRESS:zip:' + m[1].toLowerCase());
  }
  const SAY_NUM = `${NUMBER_WORDS}|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred`;
  for (const m of text.matchAll(new RegExp(`(?<![\\p{L}])((?:(?:${SAY_NUM})\\s+){1,5})((?:\\p{Lu}[\\p{L}'\\u2019-]+\\s+){1,3})${STREET_SUFFIX}\\b`, 'gu'))) {
    push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.82, 'Street address with the number spoken as words', 'ADDRESS:' + m[0].toLowerCase().replace(/\s+/g, ' '));
  }
  for (const m of text.matchAll(/(?<![\p{L}\d])(?:(?:[a-z0-9]|dot|underscore|dash)[ \t]+){3,40}at[ \t]+[a-z][a-z0-9 \t]{2,40}?[ \t]+dot[ \t]+(?:com|net|org|edu|gov|io|us|co|example)(?![\p{L}])/giu)) {
    push(m.index!, m.index! + m[0].length, 'EMAIL', 0.8, 'Email address spelled out', 'EMAIL:spoken:' + m[0].toLowerCase().replace(/\s+/g, ' '));
  }

  // An email read aloud in whole words: "marcia dot delaney at example dot net".
  for (const m of text.matchAll(/(?<![\p{L}\d])[a-z0-9]+(?:[ \t]+(?:dot|underscore|dash)[ \t]+[a-z0-9]+)+[ \t]+at[ \t]+[a-z0-9]+(?:[ \t]+dot[ \t]+[a-z0-9]+)*[ \t]+dot[ \t]+(?:com|net|org|edu|gov|io|us|co|biz|info)(?![\p{L}])/giu)) {
    push(m.index!, m.index! + m[0].length, 'EMAIL', 0.9, 'Email address read aloud', 'EMAIL:spoken:' + m[0].toLowerCase().replace(/\s+/g, ' '));
  }

  // Passwords and keys, wallets, other countries' numbers, IP addresses and links with secrets.
  out.push(...detectExtra(text));

  // One address, not three: "2815 Palm Ridge Blvd, Naples FL 34114" is a street, a city and a state with ZIP.
  const addr = out.filter((s) => s.type === 'ADDRESS').sort((a, b) => a.start - b.start);
  for (let i = 0; i < addr.length - 1; i++) {
    const a = addr[i];
    const b = addr[i + 1];
    if ((a.reason !== 'Street address' && a.reason !== 'PO Box') || (b.reason !== 'City, state and ZIP' && b.reason !== 'UK postcode') || b.start < a.end) continue;
    const gap = text.slice(a.end, b.start);
    if (gap.length > 40 || !/^[,\s]*(?:[\p{Lu}][\p{L}.'\u2019-]*[ \t]*){0,3},?[ \t]*$/u.test(gap)) continue;
    a.end = b.end;
    a.reason = b.reason === 'UK postcode' ? 'Street address with town and postcode' : a.reason === 'PO Box' ? 'PO Box with city, state and ZIP' : 'Street address with city, state and ZIP';
    if (b.reason === 'UK postcode') { const tail = /^,?[ \t]*(?:United Kingdom|U\.K\.|UK|England|Scotland|Wales|Northern Ireland)\b/.exec(text.slice(a.end)); if (tail) a.end += tail[0].length; }
    a.entityKey = 'ADDRESS:' + text.slice(a.start, a.end).toLowerCase().replace(/\s+/g, ' ');
    out.splice(out.indexOf(b), 1);
  }

  return out;
}

export function detectCustom(text: string, patterns: CustomPattern[]): Span[] {
  const out: Span[] = [];
  for (const p of patterns) {
    let re: RegExp;
    try {
      re = new RegExp(p.regex, (p.flags ?? '').includes('g') ? p.flags : (p.flags ?? '') + 'g');
    } catch {
      continue;
    }
    for (const m of text.matchAll(re)) {
      if (m[0].length === 0) continue;
      out.push({
        start: m.index!,
        end: m.index! + m[0].length,
        type: p.type ?? 'CUSTOM',
        source: 'custom',
        confidence: p.confidence ?? 0.9,
        // A person found by a custom rule must share a token with the same person found by the name rules and the model.
        entityKey: p.type === 'NAME' || p.type === 'TRUST' ? 'text:' + m[0].toLowerCase().replace(/\s+/g, ' ').replace(/\./g, '') : `${p.type ?? 'CUSTOM'}:${m[0].toLowerCase()}`,
        ...(p.type === 'NAME' ? { form: 'full' as const } : {}),
        reason: `Custom pattern: ${p.name}`,
      });
    }
  }
  return out;
}
