import { COMMON_WORDS, FIRST_NAMES, isFirmWord, isOrgWord, isSuffixWord, isTitleWord } from './lexicon.js';
import { fold, tokenize, type Token } from './normalize.js';
import type { Span } from './types.js';

const STRONG_PREFIX = new Set(['dear', 'attn', 'attention', 'client', 'name']);
const WEAK_PREFIX = new Set(['hi', 'hello', 'hey', 'cc', 'bcc', 'thanks', 'thx']);
const NOT_A_PERSON = new Set(['driver', 'insured', 'owner', 'member', 'patient', 'client', 'customer', 'user', 'employee', 'applicant', 'borrower', 'tenant', 'beneficiary', 'account', 'holder', 'trustee', 'executor', 'agent', 'advisor', 'adviser', 'plan', 'policy', 'person', 'spouse', 'minor', 'child', 'parent', 'guardian', 'payee', 'payer', 'claimant', 'passenger', 'resident', 'citizen', 'taxpayer', 'employer', 'company', 'firm', 'business', 'individual', 'participant', 'subscriber', 'dependent', 'prospect', 'household', 'family']);
const LOWER_TITLES = new Set(['mr', 'mrs', 'ms', 'dr']);
/** Words before the colon of a chat line that name a role and not a person. */
const SPEAKER_ROLE = new Set(['agent', 'customer', 'client', 'caller', 'advisor', 'adviser', 'rep', 'representative', 'support', 'system', 'bot', 'assistant', 'user', 'admin', 'operator', 'me', 'you', 'host', 'guest', 'speaker', 'interviewer', 'interviewee', 'moderator', 'ai', 'claude', 'chatgpt', 'human', 'patient', 'nurse', 'doctor', 'teller', 'banker', 'analyst', 'manager', 'supervisor', 'tech', 'technician', 'dispatcher', 'sender', 'recipient', 'note', 'notes', 're', 'from', 'to', 'subject', 'date', 'cc', 'bcc', 'sent', 'q', 'a', 'owner', 'tenant', 'landlord', 'buyer', 'seller', 'service', 'team', 'staff', 'office', 'reminder', 'warning', 'error', 'info', 'log', 'status']);
/** Words that follow a profile label without being a person: "Patient ID", "Client No.". */
const LABEL_STOP = new Set(['id', 'no', 'num', 'number', 'ssn', 'dob', 'acct', 'account', 'phone', 'email', 'address', 'age', 'name', 'info', 'information', 'portal', 'education', 'services', 'care', 'file', 'matter', 'record', 'chart', 'copy', 'list', 'claim', 'policy']);
/** A plural family word, then maybe "are" or a colon: "the two minor children, " or "kids: ". */
const KIN_PLURAL = /\b(?:children|kids|sons|daughters|grandchildren|grandkids|nephews|nieces|siblings|brothers|sisters|stepchildren|twins|triplets)(?:[ \t]+(?:are|were|named|called|include|including|being))?[ \t]*[,:]?[ \t]+$/i;
const CORP_END = new Set(['llc', 'inc', 'corp', 'corporation', 'co', 'company', 'ltd', 'lp', 'llp', 'pllc', 'pc', 'pa', 'na', 'trust']);

/** The cells of one delimited line as character ranges. A quoted cell may hold the delimiter, and its quotes are left out of the range. */
function cellRanges(line: string, delim: string): Array<{ a: number; b: number }> {
  const out: Array<{ a: number; b: number }> = [];
  let i = 0;
  for (;;) {
    while (i < line.length && line[i] === ' ') i++;
    let a: number;
    let b: number;
    if (line[i] === '"') {
      let k = i + 1;
      while (k < line.length && !(line[k] === '"' && line[k + 1] !== '"')) k += line[k] === '"' ? 2 : 1;
      a = i + 1;
      b = Math.min(k, line.length);
      k++;
      while (k < line.length && line[k] !== delim) k++;
      i = k;
    } else {
      let k = i;
      while (k < line.length && line[k] !== delim) k++;
      a = i;
      b = k;
      i = k;
    }
    while (a < b && /\s/.test(line[a])) a++;
    while (b > a && /\s/.test(line[b - 1])) b--;
    out.push({ a, b });
    if (i >= line.length) break;
    i++;
  }
  return out;
}

const NAME_HEADER = /^(?:(?:full|client|contact|customer|account|insured|patient|member|owner|primary|joint|household|beneficiary)[ _-]?)?(?:names?|holder)$|^(?:first|last|given|family|middle)[ _-]?names?$|^surname$|^(?:insured|beneficiary|policyholder)$/i;
const SOLO_NAME_HEADER = /^(?:first|last|given|family|middle)[ _-]?names?$|^surname$/i;
const NAME_PARTICLE = new Set(['de', 'del', 'della', 'la', 'le', 'van', 'von', 'der', 'da', 'di', 'du', 'bin', 'al', 'el', 'dos', 'das']);

/** A cell under a Name heading that reads like a person: capitalised words, no digits, no company word. */
function personCell(cell: string, solo: boolean): { comma: boolean; known: boolean } | null {
  const s = cell.trim();
  if (!s || s.length > 70 || /[\d@:/\\()]/.test(s)) return null;
  const words = s.match(/[\p{L}][\p{L}'’.-]*|&/gu) ?? [];
  const names: string[] = [];
  for (const w of words) {
    const f = fold(w);
    if (w === '&' || f === 'and') continue;
    if (/^\p{Ll}/u.test(w)) {
      if (NAME_PARTICLE.has(f)) continue;
      return null;
    }
    if (isOrgWord(f) || isFirmWord(f) || CORP_END.has(f)) return null;
    names.push(f);
  }
  if (!names.length || names.length > (solo ? 2 : 6)) return null;
  const known = names.some((w) => FIRST_NAMES.has(w));
  if (!known && names.every((w) => COMMON_WORDS.has(w))) return null;
  return { comma: (s.match(/,/g) ?? []).length === 1, known };
}

function nameLike(t: Token): boolean {
  return (t.shape === 'title' || t.shape === 'upper') && !COMMON_WORDS.has(t.fold) && !isOrgWord(t.fold);
}

function sameLine(text: string, a: Token, b: Token): boolean {
  const gap = text.slice(a.end, b.start);
  // Three spaces or a tab is a form column or a table cell, not the space inside a name: "Delphine Okonkwo-Reyes   Relationship: sister".
  return /^[ \t]+$/.test(gap) && !/[ \t]{3,}|\t/.test(gap);
}

function readName(text: string, tokens: Token[], from: number, max = 3): number {
  // Returns the index of the last token in a run of name like tokens starting at `from`, or -1.
  let last = -1;
  for (let k = from; k < tokens.length && k < from + max; k++) {
    const t = tokens[k];
    if (k > from && !sameLine(text, tokens[k - 1], t)) break;
    if (k > from && isSuffixWord(t.fold)) {
      last = k;
      break;
    }
    if (t.initial) {
      if (k === from) break;
      last = k;
      continue;
    }
    if (!nameLike(t)) break;
    last = k;
  }
  return last;
}

/** Names the roster cannot know: salutations, titles, signatures, trusts, and first name plus surname pairs. */
export function detectNames(text: string, opts: { strict?: boolean; labels?: string[] } = {}): Span[] {
  const tokens = tokenize(text);
  const out: Span[] = [];
  const taken = new Array<boolean>(tokens.length).fill(false);
  const push = (a: number, b: number, confidence: number, source: Span['source'], reason: string, weak = false) => {
    for (let k = a; k <= b; k++) taken[k] = true;
    const start = tokens[a].start;
    let end = tokens[b].end;
    // "Gordon Fairweather Jr." keeps its abbreviation period with the name, so no stray dot is left behind.
    if (/^(?:jr|sr)$/.test(tokens[b].fold) && text[end] === '.') end += 1;
    const slice = text.slice(start, end);
    out.push({ start, end, type: 'NAME', source, confidence, entityKey: 'text:' + slice.toLowerCase().replace(/\s+/g, ' ').replace(/\./g, ''), form: 'full', reason, ...(weak ? { weak: true } : {}) });
  };

  // A pasted table with a Name column: a header line, then the rows. The cell under "Name" is a person even when no list knows the first name.
  {
    const lines: Array<{ at: number; s: string }> = [];
    let at = 0;
    for (const raw of text.split('\n')) {
      lines.push({ at, s: raw.replace(/\r$/, '') });
      at += raw.length + 1;
    }
    const firstTokenFrom = (pos: number) => {
      let lo = 0;
      let hi = tokens.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (tokens[mid].start < pos) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    for (let h = 0; h < lines.length - 1; h++) {
      const head = lines[h].s;
      if (!/name|holder|surname|insured|beneficiary/i.test(head)) continue;
      let delim = '';
      let width = 1;
      for (const d of [',', '\t', '|', ';']) {
        const n = cellRanges(head, d).length;
        if (n > width) {
          width = n;
          delim = d;
        }
      }
      if (!delim) continue;
      const cols: Array<{ i: number; solo: boolean; bare: boolean }> = [];
      cellRanges(head, delim).forEach((r, i) => {
        const t = head.slice(r.a, r.b).trim();
        if (NAME_HEADER.test(t)) cols.push({ i, solo: SOLO_NAME_HEADER.test(t), bare: /^names?$/i.test(t) });
      });
      if (!cols.length) continue;
      const rows: Array<{ at: number; cells: Array<{ a: number; b: number }> }> = [];
      for (let r = h + 1; r < lines.length && rows.length < 5000; r++) {
        if (!lines[r].s.trim()) break;
        const cells = cellRanges(lines[r].s, delim);
        if (cells.length < 2) break;
        rows.push({ at: lines[r].at, cells });
      }
      for (const col of cols) {
        const items: Array<{ a: number; b: number; ok: boolean }> = [];
        for (const row of rows) {
          const c = row.cells[col.i];
          if (!c || c.b <= c.a) continue;
          const info = personCell(text.slice(row.at + c.a, row.at + c.b), col.solo);
          if (info) items.push({ a: row.at + c.a, b: row.at + c.b, ok: info.comma || info.known });
        }
        // A bare "Name" heading may hold products or companies, so most of its cells must look like people before any is masked.
        if (col.bare && items.filter((x) => x.ok).length < 0.5 * items.length) continue;
        for (const it of items) {
          const i = firstTokenFrom(it.a);
          const j = firstTokenFrom(it.b) - 1;
          if (i >= tokens.length || j < i || tokens[i].start < it.a || tokens[j].end > it.b) continue;
          if (taken.slice(i, j + 1).some(Boolean)) continue;
          push(i, j, 0.82, 'context', 'Name column of a pasted table');
        }
      }
      h += rows.length;
    }
  }

  // Chat exports: "[9:14 AM] Marisol: ok so ..." or "9:14 AM - Marisol: ...". With three or more timestamped lines like this, the word before
  // the colon is a speaker, and a speaker is a person unless it is a role ("Agent", "Customer", "System").
  {
    const SPEAKER = /^[ \t]*(?:\[[^\]\n]{1,40}\][ \t]*|\d{1,2}:\d{2}(?::\d{2})?(?:[ \t]*[AaPp][Mm])?[ \t]*[-–][ \t]*)(\p{Lu}[\p{L}'’-]{1,20}(?:[ \t]\p{Lu}[\p{L}'’-]{1,20})?)[ \t]*:[ \t]+\S/gmud;
    const hits = [...text.matchAll(SPEAKER)];
    if (hits.length >= 3) {
      for (const m of hits) {
        const [s, e] = (m as RegExpMatchArray & { indices: [number, number][] }).indices[1];
        const label = text.slice(s, e).toLowerCase().split(/[ \t]+/);
        if (label.some((w) => SPEAKER_ROLE.has(w))) continue;
        if (label.every((w) => COMMON_WORDS.has(w) && !FIRST_NAMES.has(w))) continue;
        const idx = tokens.map((t, i) => (t.start >= s && t.end <= e ? i : -1)).filter((i) => i >= 0);
        if (!idx.length || idx.some((i) => taken[i])) continue;
        push(idx[0], idx[idx.length - 1], 0.8, 'context', 'Speaker label in a chat export');
      }
    }
  }

  // Lowercase titles in chat style notes: "mrs. patel", "dr. okafor". Only the plain honorifics, and one word after.
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    if (t.shape !== 'lower' || !LOWER_TITLES.has(t.fold)) continue;
    const next = tokens[i + 1];
    const gap = text.slice(t.end, next.start);
    const dotted = /^\.[ \t]+$/.test(gap);
    if (!dotted && !(t.fold === 'mr' || t.fold === 'mrs') ) continue;
    if (!dotted && !/^[ \t]+$/.test(gap)) continue;
    if (next.shape !== 'lower' || next.fold.length < 3 || COMMON_WORDS.has(next.fold) || isOrgWord(next.fold) || isTitleWord(next.fold)) continue;
    if (taken[i + 1]) continue;
    push(i + 1, i + 1, 0.8, 'context', `Name after the title ${t.text}`);
  }

  // Titles: Mr. Smith, Dr. Jane Doe
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    if (!isTitleWord(t.fold) || (t.shape !== 'title' && t.shape !== 'upper')) continue;
    let nameStart = i + 1;
    // Skip the period after the title
    if (!sameLine(text, t, tokens[nameStart]) && !/^\.[ \t]+$/.test(text.slice(t.end, tokens[nameStart].start))) continue;
    const last = readName(text, tokens, nameStart);
    if (last >= 0 && !taken[nameStart]) push(nameStart, last, 0.85, 'context', `Name after the title ${t.text}`);
  }

  // Salutations and introductions
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    const between = text.slice(t.end, next.start);
    const strong = STRONG_PREFIX.has(t.fold) && /^[ \t]*:?[ \t]*$/.test(between);
    const weak = WEAK_PREFIX.has(t.fold) && /^[ \t]*:?[ \t]+$/.test(between);
    if (!strong && !weak) continue;
    if (taken[i + 1] || LABEL_STOP.has(next.fold)) continue;
    const prevChar = text[t.start - 1];
    if (t.shape === 'lower' && prevChar && !/\s/.test(prevChar)) continue;
    const last = readName(text, tokens, i + 1);
    if (last < 0) continue;
    const firstTok = tokens[i + 1];
    if (weak && !FIRST_NAMES.has(firstTok.fold) && last === i + 1) {
      // A single unknown word after "Hi" is only a name if it is followed by punctuation.
      if (!/^[ \t]*[,!:]/.test(text.slice(firstTok.end, firstTok.end + 3))) continue;
    }
    push(i + 1, last, strong ? 0.8 : 0.65, 'context', `Name after "${t.text}"`);
  }

  // Phrases that introduce a person: "Spoke with", "Met with", "Call with", "Prepared for"
  const phrase = /\b(?:spoke\s+(?:with|to)|met\s+with|meeting\s+with|call\s+with|talked\s+(?:to|with)|prepared\s+for|c\/o|per|emailed|called|texted|(?:message|email|e-mail|letter|voicemail|text|note|request|reply|response|call)s?\s+from)\s+$/i;
  for (let i = 0; i < tokens.length; i++) {
    if (taken[i]) continue;
    const t = tokens[i];
    if (!nameLike(t) && !t.initial) continue;
    const lead = text.slice(Math.max(0, t.start - 24), t.start);
    const m = phrase.exec(lead);
    if (!m) continue;
    const last = readName(text, tokens, i);
    if (last >= 0) push(i, last, FIRST_NAMES.has(t.fold) || last > i ? 0.7 : 0.55, 'context', `Name after "${m[0].trim()}"`);
  }

  // "Ostrander, Gerald F." as a header or list entry: a surname, a comma, a known first name and maybe an initial.
  for (let i = 0; i < tokens.length - 1; i++) {
    if (taken[i] || taken[i + 1]) continue;
    const a = tokens[i];
    const b = tokens[i + 1];
    if (!nameLike(a) || a.initial || a.fold.length < 3 || !nameLike(b) || b.initial) continue;
    // "KOWALCZYK, HENRYK J": a first name the list does not know still counts when a middle initial follows and both words are written alike.
    const ini = tokens[i + 2];
    const withInitial = !!ini && ini.initial && !taken[i + 2] && /^[ \t]+$/.test(text.slice(b.end, ini.start)) && a.shape === b.shape && b.fold.length >= 3;
    if (!FIRST_NAMES.has(b.fold) && !withInitial) continue;
    if (!/^,[ \t]+$/.test(text.slice(a.end, b.start))) continue;
    // "the kids: Ava, Ben and Chloe" is a list of first names, not a surname and a first name.
    if (KIN_PLURAL.test(text.slice(Math.max(0, a.start - 40), a.start))) continue;
    // "Sharon Kowalski, Amy Perez and Andrew Campbell" is a list of full names, not "Kowalski, Amy".
    const p = tokens[i - 1];
    if (p && (p.shape === 'title' || p.shape === 'upper') && !isTitleWord(p.fold) && /^[ \t]+$/.test(text.slice(p.end, a.start))) continue;
    const q = tokens[i + 2];
    if (q && (q.shape === 'title' || q.shape === 'upper') && !q.initial && /^[ \t]+$/.test(text.slice(b.end, q.start)) && nameLike(q)) continue;
    let last = i + 1;
    const c = tokens[i + 2];
    if (c && c.initial && !taken[i + 2] && /^[ \t]+$/.test(text.slice(b.end, c.start))) last = i + 2;
    push(i, last, 0.78, 'context', 'Surname, first name');
  }

  // Transcript speaker labels: "Speaker 1 (Phil):"
  for (const m of text.matchAll(/\bspeaker[ \t]*\d*[ \t]*\(([\p{L}'’-]{2,24})\)/giu)) {
    const at = m.index! + m[0].indexOf('(') + 1;
    const ti = tokens.findIndex((t) => t.start === at);
    if (ti < 0 || taken[ti] || !nameLike(tokens[ti])) continue;
    push(ti, ti, 0.85, 'context', 'Name beside a speaker label');
  }

  // "Anika's date of birth", "Wendy's IRA": a name followed by a possessive and a personal detail.
  for (const m of text.matchAll(/(?<![\p{L}])([\p{L}'’-]{3,})['’]s[ \t]+(?:date[ \t]+of[ \t]+birth|dob|birth[ \t]*day|ssn|social(?:[ \t]+security)?|address|phone|cell|e-?mail|account|ira|roth|401\(?k\)?|statement|portfolio|beneficiar\w*|passport|licen[sc]e)\b/giu)) {
    const ti = tokens.findIndex((t) => t.start === m.index);
    if (ti < 0 || taken[ti] || !nameLike(tokens[ti]) || NOT_A_PERSON.has(tokens[ti].fold)) continue;
    push(ti, ti, 0.72, 'context', 'Name before a possessive and a personal detail');
  }

  // A word that opens a line or a bullet and is followed by "wants", "said", "asked": "- Bea wants the RMD sent".
  const OPENER = new Set(['wants', 'wanted', 'said', 'says', 'asked', 'asks', 'mentioned', 'called', 'emailed', 'texted', 'replied', 'confirmed', 'prefers', 'needs']);
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    if (taken[i] || taken[i + 1] || t.shape !== 'title' || t.initial || t.fold.length < 3 || !nameLike(t) || isFirmWord(t.fold)) continue;
    const next = tokens[i + 1];
    if (!OPENER.has(next.fold) || !/^[ \t]+$/.test(text.slice(t.end, next.start))) continue;
    const lineStart = text.lastIndexOf('\n', t.start - 1) + 1;
    if (!/^[ \t]*(?:[-*•]|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?)?[ \t]*$/.test(text.slice(lineStart, t.start))) continue;
    push(i, i, 0.55, 'context', 'Name at the start of a note before a verb');
  }

  // A name followed by the letters a professional puts after it: "Priscilla Nakamura, CPA".
  const CREDENTIAL = /^,?[ \t]*(?:CPA|CFP|CFA|ChFC|CLU|CPWA|AIF|PFS|Esq|MD|DO|DDS|PhD|JD|MBA|RN|NP|PE|EA|LCSW)\b/;
  for (let i = 0; i < tokens.length; i++) {
    if (taken[i] || !nameLike(tokens[i]) || tokens[i].initial) continue;
    const last = readName(text, tokens, i);
    if (last < 0 || last === i && !FIRST_NAMES.has(tokens[i].fold)) continue;
    if (!CREDENTIAL.test(text.slice(tokens[last].end, tokens[last].end + 14))) continue;
    push(i, last, 0.82, 'context', 'Name followed by professional letters');
    i = last;
  }

  // Registrations on a statement or export: "Harlan J Pruett IRA", "Winifred Aldous TOD", "John A Smith Roth IRA".
  const ACCOUNT_TITLE = new Set(['ira', 'roth', 'tod', 'jtwros', 'jtten', 'utma', 'ugma', 'rollover', 'sep', 'simple', 'fbo', 'joint', 'inherited', 'beneficiary', 'custodial', 'individual', 'rmd']);
  for (let i = 0; i < tokens.length; i++) {
    if (taken[i] || !nameLike(tokens[i]) || tokens[i].initial || tokens[i].shape !== 'title') continue;
    const last = readName(text, tokens, i);
    if (last < 0) continue;
    const after = tokens[last + 1];
    if (!after || !ACCOUNT_TITLE.has(after.fold) || !/^[ \t]+$/.test(text.slice(tokens[last].end, after.start))) continue;
    if (last === i && !FIRST_NAMES.has(tokens[i].fold)) continue;
    if (last > i && !FIRST_NAMES.has(tokens[i].fold) && !tokens.slice(i, last + 1).some((x) => x.initial) && last - i < 1) continue;
    push(i, last, 0.78, 'context', 'Name in an account registration');
    i = last;
  }

  // Words that label a person and a colon: "Insured: Dorothea Quick". The surname may be an ordinary word such as Quick or Young.
  const personLabel = /\b(?:insured|patient|policy[ \t]*holder|claimant|borrower|applicant|account[ \t]+holder|customer|member|owner|adjuster|beneficiary|client|spouse|co-?owner|payee|payer|employee|contact|resident|tenant|guarantor|signer|witness|deceased|decedent|primary|contingent|secondary|borrowers?|co-?borrowers?|joint[ \t]+owner|account[ \t]+owner|insureds?|patients?)[ \t]*:[ \t]+$/i;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (taken[i] || t.shape !== 'title' || t.initial || !nameLike(t)) continue;
    if (!personLabel.test(text.slice(Math.max(0, t.start - 30), t.start))) continue;
    let last = i;
    for (let k = i + 1; k < tokens.length && k <= i + 2; k++) {
      const u = tokens[k];
      // One or two spaces join a name. Wider gaps or a tab are form columns: "Insured: Priyanka Deshmukh    Claim no.".
      if (!sameLine(text, tokens[k - 1], u) || !/^ {1,2}$/.test(text.slice(tokens[k - 1].end, u.start))) break;
      if (u.initial) { last = k; continue; }
      if (u.shape !== 'title' || isOrgWord(u.fold) || isTitleWord(u.fold) || LABEL_STOP.has(u.fold) || /^[ \t]*:/.test(text.slice(u.end, u.end + 3))) break;
      last = k;
    }
    if (last === i && !FIRST_NAMES.has(t.fold)) continue;
    push(i, last, 0.8, 'context', 'Name after a label such as Insured or Patient');
    // "Borrowers: Beatrice Obuya and Terrence Obuya": a second person after and or an ampersand.
    const joiner = tokens[last + 1];
    const j = joiner && joiner.fold === 'and' && /^[ \t]+$/.test(text.slice(tokens[last].end, joiner.start)) ? last + 2 : /^[ \t]+&[ \t]+$/.test(text.slice(tokens[last].end, (tokens[last + 1] ?? tokens[last]).start)) ? last + 1 : -1;
    if (j > 0 && j < tokens.length && !taken[j] && nameLike(tokens[j]) && tokens[j].shape === 'title') {
      const k2 = readName(text, tokens, j);
      if (k2 >= 0 && (k2 > j || FIRST_NAMES.has(tokens[j].fold))) push(j, k2, 0.75, 'context', 'Second name after a label and the word and');
    }
    i = last;
  }

  // A known first name next to a verb or a handing over word: "Jerry called", "sent Jerry the memo", "goes by Wendy".
  const NAME_VERBS = new Set(['called', 'calls', 'says', 'said', 'wants', 'wanted', 'mentioned', 'asked', 'asks', 'emailed', 'texted', 'confirmed', 'agreed', 'replied', 'thinks', 'prefers', 'needs', 'needed', 'wrote', 'told', 'is', 'was', 'will', 'would', 'has', 'had', 'feels', 'plans', 'retired', 'lives', 'works']);
  const handover = /\b(?:sent|send|told|tell|asked|ask|thanked|reminded|notified|forwarded\s+to|cc'?d|saw|visited|goes\s+by|known\s+as|nicknamed)[ \t]+$/i;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (taken[i] || t.shape !== 'title' || t.initial || !FIRST_NAMES.has(t.fold) || COMMON_WORDS.has(t.fold) || isOrgWord(t.fold) || isFirmWord(t.fold)) continue;
    // "JPMorgan Chase said" and "Jerry Ostrander called" end in a word that belongs to a longer capitalised name.
    const prev = tokens[i - 1];
    if (prev && (prev.shape === 'title' || prev.shape === 'upper') && !isTitleWord(prev.fold) && /^[ \t]+$/.test(text.slice(prev.end, t.start))) continue;
    const next = tokens[i + 1];
    const after = next && /^[ \t]+$/.test(text.slice(t.end, next.start)) ? next : null;
    if (after && NAME_VERBS.has(after.fold) && !taken[i + 1]) push(i, i, 0.66, 'context', 'First name before a verb');
    else if (handover.test(text.slice(Math.max(0, t.start - 14), t.start))) push(i, i, 0.66, 'context', 'First name after a handing over word');
  }

  // Notes typed in lower case: "deb says ramon already took the lump sum". A known first name, a plain verb and a clause start before it.
  const LOWER_VERBS = new Set(['says', 'said', 'wants', 'wanted', 'asked', 'asks', 'mentioned', 'emailed', 'texted', 'replied', 'confirmed', 'prefers', 'thinks', 'agreed', 'wrote', 'told']);
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    if (taken[i] || taken[i + 1] || t.shape !== 'lower' || t.fold.length < 3 || !FIRST_NAMES.has(t.fold) || COMMON_WORDS.has(t.fold) || isOrgWord(t.fold) || isFirmWord(t.fold)) continue;
    const next = tokens[i + 1];
    if (!LOWER_VERBS.has(next.fold) || !/^[ \t]+$/.test(text.slice(t.end, next.start))) continue;
    const before = text.slice(Math.max(0, t.start - 6), t.start);
    if (!(t.start === 0 || /(?:^|[\n.!?;,]|[-*•])[ \t]*$/.test(before) || /\b(?:and|but|so|then)[ \t]+$/i.test(before))) continue;
    push(i, i, 0.62, 'context', 'First name typed in lower case before a verb');
  }

  // Role phrases: "his CPA, Jennifer Anderson", "their daughter Maria"
  const role = /\b(?:his|her|their|our|my|client'?s|the)\s+(?:(?:estate|tax|family|financial|insurance|current|former|late)\s+)?(?:cpa|attorney|lawyer|accountant|advisor|adviser|planner|agent|broker|banker|doctor|physician|son|daughter|brother|sister|nephew|niece|grandson|granddaughter|grandmother|grandfather|grandma|grandpa|neighbor|neighbour|friend|wife|husband|partner|trustee|executor|beneficiary|spouse|mother|father|mom|dad|aunt|auntie|uncle|cousin|fiance|fiancee|stepson|stepdaughter|assistant|secretary|receptionist|paralegal|nurse|colleague|coworker|co-worker|manager|supervisor|boss|bookkeeper|teacher|tutor|nanny|caregiver|realtor|landlord|tenant|representative|underwriter|adjuster)(?:\s+(?:is|named|called))?\s*[,:]?\s+$/i;
  // Form style labels: "Spouse Hoa", "Emergency contact: Margaret"
  const label = /\b(?:spouse|partner|emergency\s+contact|beneficiary|trustee|executor|guardian|co-?owner)(?:\s+name)?\s*[:\-]?\s+$/i;
  // "with paralegal Ingrid Valtonen", "completed with counselor Prudence Okwuosa", "by loan officer Jerome Castellanos-Webb": a job word right after a preposition, with no "the" or "her" in front.
  const bareRole = /\b(?:with|by|from|to|and|cc|ask|call|see|via|thanks)\s+(?:(?:loan|claims|senior|financial|benefits|case|aid|admissions|nurse)\s+)?(?:paralegal|counselor|counsellor|attorney|adjuster|nurse|assistant|officer|underwriter|specialist|coordinator|banker|planner|advisor|adviser|manager|agent|representative|physician|caseworker)\s*[,:]?\s+$/i;
  const lowerFirst = (t: Token) => t.shape === 'lower' && t.fold.length >= 3 && FIRST_NAMES.has(t.fold) && !COMMON_WORDS.has(t.fold);
  for (let i = 0; i < tokens.length; i++) {
    if (taken[i]) continue;
    const t = tokens[i];
    const lead = text.slice(Math.max(0, t.start - 56), t.start);
    const roleLead = role.test(lead) || label.test(lead) || bareRole.test(lead);
    if (!nameLike(t)) {
      // Chat and dictation style: "her late husband howard", "their son dev"
      if (roleLead && lowerFirst(t)) push(i, i, 0.7, 'context', 'Name after a role such as CPA, attorney or family member');
      continue;
    }
    if (!roleLead) continue;
    const last = readName(text, tokens, i);
    if (last >= 0) push(i, last, 0.72, 'context', 'Name after a role such as CPA, attorney or family member');
  }

  // A family word with no "his" or "their" in front: "son Teodor", "grandson Tyler", "wife Susan".
  const kin = /\b(?:son|daughter|grandson|granddaughter|grandmother|grandfather|grandma|grandpa|granny|nana|brother|sister|nephew|niece|wife|husband|spouse|mother|father|mom|dad|aunt|auntie|uncle|cousin|fiance|fiancee|stepson|stepdaughter|ex[- ]wife|ex[- ]husband)[ \t]+$/i;
  for (let i = 0; i < tokens.length; i++) {
    if (taken[i] || !nameLike(tokens[i]) || tokens[i].initial) continue;
    if (!kin.test(text.slice(Math.max(0, tokens[i].start - 18), tokens[i].start))) continue;
    const last = readName(text, tokens, i);
    if (last >= 0) push(i, last, 0.7, 'context', 'Name after a family word');
  }

  // Words a profile says introduce a person in its documents: "Patient: Maria Lopez", "plaintiff John Reyes", "insured Dana Cole".
  if (opts.labels?.length) {
    const alt = opts.labels.map((l) => l.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')).filter(Boolean).join('|');
    const lead = new RegExp(`(?:^|[^\\p{L}])(?:${alt})(?:\\s+name)?(?:(\\s*[:\\-]\\s*)|\\s+)$`, 'iu');
    for (let i = 0; i < tokens.length; i++) {
      if (taken[i]) continue;
      const t = tokens[i];
      if (!nameLike(t) || t.initial || t.shape === 'lower' || LABEL_STOP.has(t.fold) || (t.shape === 'upper' && t.text.length <= 3 && !FIRST_NAMES.has(t.fold))) continue;
      const m = lead.exec(text.slice(Math.max(0, t.start - 40), t.start));
      if (!m) continue;
      let last = readName(text, tokens, i);
      if (last < 0) continue;
      // A single capitalised word after a bare label ("Patient Education") is too weak. With a colon or a second name word it is a name.
      if (last === i && !m[1] && !FIRST_NAMES.has(t.fold)) continue;
      const reason = `Name after "${m[0].replace(/^[^\p{L}]/u, '').trim()}"`;
      // "Defendant: Acme Realty LLC" is one party: take the company ending too and call it a company.
      const next = tokens[last + 1];
      if (next && sameLine(text, tokens[last], next) && CORP_END.has(next.fold)) {
        for (let k = i; k <= last + 1; k++) taken[k] = true;
        const slice = text.slice(t.start, next.end);
        out.push({ start: t.start, end: next.end, type: 'TRUST', source: 'context', confidence: m[1] ? 0.8 : 0.7, entityKey: 'text:' + slice.toLowerCase().replace(/\s+/g, ' '), reason });
        continue;
      }
      push(i, last, m[1] ? 0.8 : 0.7, 'context', reason);
    }
  }

  // "cc peter": a lowercase first name after cc or bcc
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (taken[i] || !lowerFirst(t)) continue;
    if (/(?:^|[\s,;])(?:cc|bcc)[ \t:]+$/i.test(text.slice(Math.max(0, t.start - 8), t.start))) push(i, i, 0.65, 'context', 'First name after cc');
  }

  // "my name is Priyanka", "call me Dana": the person says who they are. A known first name is enough after the weaker "I'm" and "this is".
  const selfStrong = /\b(?:(?:my|his|her|their|our|your)[ \t]+(?:(?:first|last|full)[ \t]+)?name(?:['’]s|[ \t]+(?:is|was))|call[ \t]+me|i[ \t]+am[ \t]+called)[ \t]+$/i;
  const selfWeak = /(?:^|[\s,.;:!?-])(?:i['’]m|i[ \t]+am|this[ \t]+is|it['’]s|speaking|name['’]s)[ \t]+$/i;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (taken[i] || t.initial || t.fold.length < 3) continue;
    const lead = text.slice(Math.max(0, t.start - 22), t.start);
    const strong = selfStrong.test(lead);
    if (nameLike(t) && t.shape === 'title') {
      if (!strong && !(selfWeak.test(lead) && FIRST_NAMES.has(t.fold))) continue;
      const last = readName(text, tokens, i);
      if (last < 0) continue;
      push(i, last, strong ? 0.8 : 0.66, 'context', 'Name after a self introduction');
    } else if (strong && lowerFirst(t)) {
      push(i, i, 0.7, 'context', 'Name after a self introduction');
    }
  }

  // A plural family word and a list of names: "the two minor children, Mateo and Sienna", "kids: Ava, Ben and Chloe".
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (taken[i] || t.shape !== 'title' || t.initial || t.fold.length < 3 || !nameLike(t) || isTitleWord(t.fold)) continue;
    if (!KIN_PLURAL.test(text.slice(Math.max(0, t.start - 40), t.start))) continue;
    let k = i;
    for (let n = 0; n < 6 && k < tokens.length; n++) {
      const cur = tokens[k];
      if (taken[k] || cur.shape !== 'title' || cur.initial || !nameLike(cur) || isTitleWord(cur.fold)) break;
      const end = readName(text, tokens, k, 2);
      if (end < 0) break;
      push(k, end, 0.68, 'context', 'Name in a list after a family word such as children');
      // A joiner before the next name: ", " or " & " or " and " (with or without a comma).
      const next = tokens[end + 1];
      if (!next) break;
      const gap = text.slice(tokens[end].end, next.start);
      if (/^,[ \t]+$/.test(gap) || /^[ \t]+&[ \t]+$/.test(gap)) { k = end + 1; continue; }
      if (next.fold === 'and' && /^,?[ \t]+$/.test(gap) && tokens[end + 2] && /^[ \t]+$/.test(text.slice(next.end, tokens[end + 2].start))) { k = end + 2; continue; }
      break;
    }
  }

  // "her maiden name was Brandt", "née Brandt": a maiden name is a family name.
  for (const m of text.matchAll(/(?:\bmaiden[ \t]+name(?:[ \t]+(?:is|was)|[ \t]*[:=])[ \t]+|\bn[ée]e[ \t]+)(\p{Lu}[\p{L}'’-]{2,24})(?![\p{L}\d])/gu)) {
    const at = m.index! + m[0].length - m[1].length;
    const ti = tokens.findIndex((x) => x.start === at);
    if (ti < 0 || taken[ti] || !nameLike(tokens[ti])) continue;
    push(ti, ti, 0.72, 'context', 'Maiden name');
  }

  // A first name alone on a salutation line: "Mike,"
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (taken[i] || !FIRST_NAMES.has(t.fold) || COMMON_WORDS.has(t.fold) || t.fold.length < 3) continue;
    if (t.shape !== 'title' && t.shape !== 'lower') continue;
    const lineStart = text.lastIndexOf('\n', t.start - 1) + 1;
    if (text.slice(lineStart, t.start).trim() !== '') continue;
    if (/^[ \t]*,[ \t]*(?:\r?\n|$)/.test(text.slice(t.end, t.end + 6))) push(i, i, 0.7, 'context', 'First name alone on a salutation line');
  }

  // Two capitalised words after a word that usually introduces a person: "talk to Brian Foster", "cc Dana Reyes"
  const prep = /(?:\bwith|\bto|\bcc|\bbcc|\bask|\basked|\btell|\btold|\bemail|\bcall|\btext|\bvia|\bper|\bfrom|\band|\bor|\bjoining|\bdiscussed|\bincluding|\binvited?|\badded?|\bthanks\s+to)[ \t]+$/i;
  for (let i = 0; i < tokens.length - 1; i++) {
    if (taken[i] || taken[i + 1]) continue;
    const t = tokens[i];
    if (!nameLike(t) || t.initial || t.shape !== 'title' || t.fold.length < 2 || !sameLine(text, t, tokens[i + 1])) continue;
    if (!prep.test(text.slice(Math.max(0, t.start - 14), t.start))) continue;
    const last = readName(text, tokens, i);
    if (last <= i || tokens.slice(i, last + 1).some((x) => x.shape !== 'title' && !x.initial)) continue;
    push(i, last, FIRST_NAMES.has(t.fold) ? 0.6 : 0.5, 'context', 'Two capitalised words after a word that introduces a person', true);
  }

  if (opts.strict) {
    // Strict mode: any two capitalised words in the middle of a sentence may be a name.
    for (let i = 1; i < tokens.length - 1; i++) {
      if (taken[i] || taken[i + 1]) continue;
      const t = tokens[i];
      if (!nameLike(t) || t.initial || !sameLine(text, t, tokens[i + 1])) continue;
      const before = text.slice(0, t.start).replace(/[ \t]+$/, '');
      if (before === '' || /[.!?:\n]$/.test(before)) continue;
      const last = readName(text, tokens, i);
      if (last <= i) continue;
      push(i, last, 0.4, 'context', 'Two capitalised words in a sentence (strict mode)', true);
    }
  }

  // Signatures: a closing word, then a short line of capitalised words
  const closing = /(?:thanks|thank you|regards|best regards|kind regards|warm regards|best|sincerely|cheers|respectfully|thanks again)[,!.]?[ \t]*\r?\n+[ \t]*$/i;
  for (let i = 0; i < tokens.length; i++) {
    if (taken[i]) continue;
    const t = tokens[i];
    if (!nameLike(t)) continue;
    const lead = text.slice(Math.max(0, t.start - 40), t.start);
    if (!closing.test(lead)) continue;
    const last = readName(text, tokens, i);
    if (last < 0) continue;
    const lineEnd = text.indexOf('\n', tokens[last].end);
    const rest = text.slice(tokens[last].end, lineEnd === -1 ? undefined : lineEnd);
    if (/\S/.test(rest) && !/^[ \t]*[,|<(-]/.test(rest)) continue;
    push(i, last, 0.7, 'context', 'Name in an email signature');
  }

  // Trusts and households: "The Smith Family Revocable Trust", "Jones Household", "Estate of Mary Smith"
  const trustWords = new Set(['family', 'revocable', 'irrevocable', 'living', 'joint', 'charitable', 'testamentary', 'grantor', 'insurance', 'dynasty', 'marital', 'bypass', 'qtip', 'gst', 'education', 'special', 'needs', 'credit', 'shelter']);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!isOrgWord(t.fold) || !['trust', 'household', 'foundation'].includes(t.fold)) continue;
    if (t.shape === 'lower') continue;
    let s = i;
    let sawName = false;
    while (s - 1 >= 0 && sameLine(text, tokens[s - 1], tokens[s])) {
      const p = tokens[s - 1];
      if (trustWords.has(p.fold) && p.shape !== 'lower') {
        s--;
        continue;
      }
      if (nameLike(p) || (p.initial && sawName)) {
        sawName = true;
        s--;
        if (i - s > 6) break;
        continue;
      }
      break;
    }
    if (!sawName) continue;
    // Drop leading generic words that came before the distinctive name
    let first = s;
    while (first < i && (trustWords.has(tokens[first].fold) || tokens[first].fold === 'the')) first++;
    if (first >= i) continue;
    if (tokens[first].fold === 'the') first++;
    if (taken[first]) continue;
    for (let k = first; k <= i; k++) taken[k] = true;
    const slice = text.slice(tokens[first].start, tokens[i].end);
    out.push({ start: tokens[first].start, end: tokens[i].end, type: 'TRUST', source: 'context', confidence: 0.75, entityKey: 'text:' + slice.toLowerCase().replace(/\s+/g, ' '), reason: 'Trust or household name' });
  }
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i].fold === 'estate' && tokens[i + 1].fold === 'of' && tokens[i].shape !== 'lower' && i + 2 < tokens.length) {
      const last = readName(text, tokens, i + 2);
      if (last >= 0) push(i + 2, last, 0.8, 'context', 'Name after "Estate of"');
    }
  }

  // Gazetteer: a known first name followed by a surname like word
  for (let i = 0; i < tokens.length - 1; i++) {
    if (taken[i]) continue;
    const t = tokens[i];
    if (!(t.shape === 'title' || t.shape === 'upper') || !FIRST_NAMES.has(t.fold)) continue;
    if (COMMON_WORDS.has(t.fold) && !opts.strict) continue;
    // Skip the start of a sentence unless the pair is clearly a name
    let j = i + 1;
    if (!sameLine(text, t, tokens[j])) continue;
    // Optional middle initial
    if (tokens[j].initial && j + 1 < tokens.length && sameLine(text, tokens[j], tokens[j + 1])) j++;
    const s = tokens[j];
    if (!nameLike(s) || s.initial || taken[j]) continue;
    if (isTitleWord(s.fold) || s.fold.length < 2) continue;
    let end = j;
    // Allow a double barrelled or three part name, e.g. Mary Ann Smith
    const n = tokens[j + 1];
    if (n && sameLine(text, s, n) && nameLike(n) && !n.initial && FIRST_NAMES.has(s.fold) && !taken[j + 1]) end = j + 1;
    push(i, end, 0.55, 'gazetteer', 'Common first name followed by a capitalised word', true);
    i = end;
  }

  return out;
}
