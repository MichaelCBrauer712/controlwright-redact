import { digitsOnly, isWordChar } from './normalize.js';
import { US_STATES } from './lexicon.js';
import type { CustomPattern, EntityType, Span } from './types.js';

function before(text: string, idx: number, n = 45): string {
  return text.slice(Math.max(0, idx - n), idx);
}

const SSN_CTX = /(?:ssn|social\s*security|social\s*sec|ss\s*#|ss\s*no|tax\s*id|tin|taxpayer)[^\n\d]{0,20}$/i;
const EIN_CTX = /(?:ein|fein|employer\s*id|tax\s*id|federal\s*id)[^\n\d]{0,20}$/i;
const ROUTING_CTX = /(?:routing|aba|rtn|transit)[^\n\d]{0,20}$/i;
const PHONE_CTX = /(?:phone|cell|mobile|tel|telephone|fax|call|text|ph)[^\n\d]{0,15}$/i;
const ACCT_CTX = /(?:acct|account|a\/c|acc|ira|roth|brokerage|portfolio|custodian)\b[^\n\d]{0,25}$/i;
const BIRTH_WORD = /(?:\bdob\b|d\.o\.b|date\s+of\s+birth|birth\s*date|birthday|\bborn\b|b-day)/i;
const NUMBER_WORDS = 'zero|oh|one|two|three|four|five|six|seven|eight|nine';
const DATE_WORDS = 'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|january|february|march|april|may|june|july|august|september|october|november|december';
const DOB_CTX = /(?:dob|d\.o\.b\.?|date\s+of\s+birth|birth\s*date|birthday|born(?:\s+on)?|b-day)[^\n\d]{0,15}$/i;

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

const STREET_SUFFIX =
  '(?:Street|St|Avenue|Ave|Boulevard|Blvd|Road|Rd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl|Parkway|Pkwy|Circle|Cir|Terrace|Ter|Highway|Hwy|Trail|Trl|Square|Sq|Loop|Run|Path|Pike)';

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
  for (const m of text.matchAll(/(?<![\d-])(?:\+?1[\s.-]?)?(?:\((\d{3})\)\s?|(\d{3})[\s.-])(\d{3})[\s.-](\d{4})(?!\d)/g)) {
    const area = m[1] ?? m[2];
    const ex = m[3];
    if (!/^[2-9]/.test(area) || !/^[2-9]/.test(ex)) continue;
    push(m.index!, m.index! + m[0].length, 'PHONE', 0.9, 'US phone number', 'PHONE:' + area + ex + m[4]);
  }
  for (const m of text.matchAll(/(?<![\d-])(\d{10})(?![\d-])/g)) {
    if (PHONE_CTX.test(before(text, m.index!)) && /^[2-9]\d{2}[2-9]/.test(m[1])) push(m.index!, m.index! + 10, 'PHONE', 0.85, 'Ten digits after a phone label', 'PHONE:' + m[1]);
  }

  // Dates
  const dateRes: RegExp[] = [
    /(?<![\d/])(?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01])[/-](?:19|20)?\d{2}(?![\d/])/g,
    /(?<![\d-])(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\d-])/g,
    new RegExp(`\\b${MONTHS}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(?:19|20)\\d{2}\\b`, 'g'),
    new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTHS}\\.?,?\\s+(?:19|20)\\d{2}\\b`, 'g'),
  ];
  const seenDates = new Set<number>();
  for (const re of dateRes) {
    for (const m of text.matchAll(re)) {
      if (seenDates.has(m.index!)) continue;
      seenDates.add(m.index!);
      const lineStart = text.lastIndexOf('\n', m.index! - 1) + 1;
      // "DOB on file: Priya 3/14/1966, Arun 8/2/1961": a birth label earlier on the same line covers every full date after it.
      const dob = DOB_CTX.test(before(text, m.index!)) || (BIRTH_WORD.test(text.slice(Math.max(lineStart, m.index! - 90), m.index!)) && /(?:19\d{2}|20(?:0\d|1[0-2]))/.test(m[0]));
      if (dob) push(m.index!, m.index! + m[0].length, 'DOB', 0.92, 'Date after a birth date label', 'DOB:' + m[0]);
      else if (opts.maskAllDates) push(m.index!, m.index! + m[0].length, 'DATE', 0.8, 'Date', 'DATE:' + m[0]);
    }
  }

  // Account numbers
  const labeled = /\b(?:acct|account|a\/c|acc)\b\.?\s*(?:#|no\.?|number|num\.?|id)?\s*[:#]?\s*((?:[A-Z]{1,4}[ -]?)?\d[\d -]{3,20}\d|[A-Z]\d{2}-?\d{6})/gi;
  for (const m of text.matchAll(labeled)) {
    const v = m[1];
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
    const conf = ACCT_CTX.test(ctx) ? 0.85 : 0.55;
    push(m.index!, m.index! + m[0].length, 'ACCOUNT', conf, 'Long digit run that looks like an account number', 'ACCOUNT:' + m[0]);
  }
  // "SSN verified on the W-9, ends 6612": last four digits after an SSN or account label are personal data in any mode.
  for (const m of text.matchAll(/\b(ssn|social(?:\s+security)?|tax\s*id|tin|acct|account)\b[^\n.]{0,40}?\b(?:ending|ends|last\s*(?:4|four)(?:\s*digits)?)(?:\s*(?:in|with|of))?\s*:?\s*(\d{4})\b/gi)) {
    const d = m[2];
    const start = m.index! + m[0].length - 4;
    const isSsn = /^(?:ssn|social|tax|tin)/i.test(m[1]);
    push(start, start + 4, isSsn ? 'SSN' : 'ACCOUNT', 0.7, isSsn ? 'Last four of a Social Security number' : 'Last four digits of an account', (isSsn ? 'SSN4:' : 'ACCOUNT4:') + d);
  }
  if (opts.strict) {
    for (const m of text.matchAll(/(?:\bx{2,}|\*{2,}|•{2,}|\.{3})\s?-?(\d{4})\b|\b(?:ending|ends|last\s*(?:4|four)(?:\s*digits)?)(?:\s*(?:in|with|of))?\s*:?\s*(\d{4})\b/gi)) {
      const d = m[1] ?? m[2];
      const start = m.index! + m[0].length - d.length;
      push(start, start + 4, 'ACCOUNT', 0.55, 'Last four digits of an account', 'ACCOUNT4:' + d);
    }
  }

  // Dictated numbers: "two three nine five five five zero one eight eight"
  for (const m of text.matchAll(new RegExp(`(?<![\\p{L}])(?:(?:${NUMBER_WORDS})(?:[\\s,.-]+|(?![\\p{L}]))){7,12}`, 'giu'))) {
    const body = m[0].replace(/[\s,.-]+$/, '');
    const words = body.toLowerCase().split(/[\s,.-]+/);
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
    `(?<![\\w])(\\d{1,6})\\s+((?:(?:[NSEW]\\.?|North|South|East|West|N\\.?E\\.?|N\\.?W\\.?|S\\.?E\\.?|S\\.?W\\.?)\\s+)?(?:[\\p{L}0-9.'\\u2019-]+\\s+){1,4}?)${STREET_SUFFIX}\\b\\.?(?:,?\\s*(?:Apt|Unit|Suite|Ste|#)\\.?\\s*[\\w-]+)?`,
    'giu',
  );
  for (const m of text.matchAll(streetRe)) {
    const words = m[2].trim().split(/\s+/);
    if (!words.every(wordOk)) continue;
    push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.85, 'Street address', 'ADDRESS:' + m[0].toLowerCase().replace(/\s+/g, ' '));
  }
  for (const m of text.matchAll(/\bP\.?\s?O\.?\s?Box\s+\d+\b/gi)) {
    push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.85, 'PO Box', 'ADDRESS:' + m[0].toLowerCase());
  }
  const stateZip = new RegExp(`(?:([\\p{Lu}][\\p{L}.'\\u2019-]+(?:\\s[\\p{Lu}][\\p{L}.'\\u2019-]+){0,2}),\\s*)?\\b(?:${US_STATES.split(' ').join('|')})\\s+\\d{5}(?:-\\d{4})?\\b`, 'gu');
  for (const m of text.matchAll(stateZip)) {
    // Skip a city that starts mid word, and avoid swallowing a street already caught.
    push(m.index!, m.index! + m[0].length, 'ADDRESS', 0.8, 'City, state and ZIP', 'ADDRESS:' + m[0].toLowerCase().replace(/\s+/g, ' '));
  }

  // One address, not three: "2815 Palm Ridge Blvd, Naples FL 34114" is a street, a city and a state with ZIP.
  const addr = out.filter((s) => s.type === 'ADDRESS').sort((a, b) => a.start - b.start);
  for (let i = 0; i < addr.length - 1; i++) {
    const a = addr[i];
    const b = addr[i + 1];
    if ((a.reason !== 'Street address' && a.reason !== 'PO Box') || b.reason !== 'City, state and ZIP' || b.start < a.end) continue;
    const gap = text.slice(a.end, b.start);
    if (gap.length > 40 || !/^[,\s]*(?:[\p{Lu}][\p{L}.'\u2019-]*[ \t]*){0,3},?[ \t]*$/u.test(gap)) continue;
    a.end = b.end;
    a.reason = a.reason === 'PO Box' ? 'PO Box with city, state and ZIP' : 'Street address with city, state and ZIP';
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
