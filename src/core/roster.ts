import { parseCsv } from './csv.js';
import { digitsOnly, fold, tokenize } from './normalize.js';
import { FIRST_NAMES, givenNameForms, isOrgWord, isSuffixWord, isTitleWord } from './lexicon.js';
import type { EntityType } from './types.js';

export interface NameEntity {
  id: string;
  kind: 'person' | 'org';
  display: string;
  /** Folded first and middle names, with nickname forms. */
  givenForms: Set<string>;
  /** Folded first name forms only (not middle names). */
  firstForms: Set<string>;
  /** Folded family name tokens, for example ['van', 'berg']. Empty for orgs. */
  familyTokens: string[];
  /** Other family names this person is known by. */
  altFamilies: string[][];
  /** For orgs: folded tokens in order. */
  orgTokens: string[];
  type: 'NAME' | 'TRUST';
}

export interface IdEntry {
  id: string;
  type: EntityType;
  value: string;
  variants: string[];
}

/** Something that looked wrong in the client list. `line` is the line number in what the user typed, or null for the whole list. */
export interface RosterWarning {
  line: number | null;
  message: string;
}

/** Words that head a column or a section of a client list. A line made only of these is not a person. */
const HEADING_WORDS = new Set(
  `name names client clients customer customers household households owner owners account accounts acct number num no id ids ssn tin ein itin dob birth birthday date dates
   social security tax email emails phone phones cell mobile address addresses street city state zip notes note comment comments list total totals type types value values
   first last middle full given family alias aliases nickname nicknames trust trusts status description amount balance advisor of and or`.split(/\s+/),
);

/** ID label words. Next to a name they are a label, never part of the name. */
const ID_LABELS = new Set(['ssn', 'dob', 'ein', 'tin', 'itin', 'aba', 'acct', 'pin', 'cvv']);

const MAX_NAME_WORDS = 8;

/** Small words that stay lower case inside a long trust or company name. */
const TITLE_CONNECTORS = new Set(['of', 'and', 'the', 'for', 'dated', 'under', 'u', 'a', 'd', 'f', 'b', 'o', 'dtd', 'in', 'on']);

const PARTICLES = new Set(['van', 'von', 'de', 'del', 'della', 'di', 'da', 'la', 'le', 'du', 'der', 'den', 'st', 'san', 'bin', 'al', 'el', 'mc', 'mac']);

const ID_PREFIX = /^(NAME|TRUST|SSN|EIN|ACCOUNT|ACCT|EMAIL|PHONE|ADDRESS|POLICY|CLAIM|CASE|MRN|MEMBER|LICENSE|PASSPORT|VIN|CLIENTID|ALLOW|IGNORE)\s*:\s*(.+)$/i;

function looksLikeOrg(s: string): boolean {
  return tokenize(s).some((t) => isOrgWord(t.fold));
}

function cleanDisplay(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

interface ParsedName {
  given: string[];
  family: string[];
  nicknames: string[];
}

function parsePersonName(raw: string): ParsedName | null {
  let s = cleanDisplay(raw);
  const nicknames: string[] = [];
  s = s.replace(/["“(]([^"”)]+)["”)]/g, (_m, n: string) => {
    nicknames.push(n.trim());
    return ' ';
  });
  s = cleanDisplay(s);
  if (!s) return null;
  let given: string[] = [];
  let family: string[] = [];
  const stripAll = (parts: string[]) => parts.filter((p) => !isTitleWord(fold(p.replace(/\.$/, ''))) && !isSuffixWord(fold(p.replace(/\.$/, ''))));
  if (s.includes(',')) {
    const [fam, ...rest] = s.split(',');
    family = stripAll(fam.trim().split(' ').filter(Boolean));
    given = stripAll(rest.join(' ').trim().split(' ').filter(Boolean));
  } else {
    const parts = stripAll(s.split(' ').filter(Boolean));
    if (parts.length === 0) return null;
    if (parts.length === 1) {
      family = parts;
    } else if (/^\p{L}\.?$/u.test(parts[parts.length - 1])) {
      // "Robert J." is a first name and a middle initial. The surname is not in the line.
      given = parts;
    } else {
      let famStart = parts.length - 1;
      while (famStart > 1 && PARTICLES.has(fold(parts[famStart - 1].replace(/\.$/, '')))) famStart--;
      family = parts.slice(famStart);
      given = parts.slice(0, famStart);
    }
  }
  if (family.length === 0 && given.length === 0) return null;
  return { given, family, nicknames };
}

function idVariants(type: EntityType, value: string): string[] {
  const v = value.trim();
  const out = new Set<string>([v]);
  const d = digitsOnly(v);
  if (type === 'EMAIL') return [v.toLowerCase()];
  if (d.length >= 5) {
    out.add(d);
    out.add(v.replace(/-/g, ' '));
    out.add(v.replace(/[\s-]/g, ''));
    out.add(v.replace(/\s/g, '-'));
  }
  if (type === 'SSN' && d.length === 9) {
    out.add(`${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`);
    out.add(`${d.slice(0, 3)} ${d.slice(3, 5)} ${d.slice(5)}`);
  }
  if (type === 'EIN' && d.length === 9) out.add(`${d.slice(0, 2)}-${d.slice(2)}`);
  if (type === 'PHONE') {
    const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d.length === 10 ? d : '';
    if (ten) {
      const a = ten.slice(0, 3);
      const b = ten.slice(3, 6);
      const c = ten.slice(6);
      for (const f of [`${a}-${b}-${c}`, `(${a}) ${b}-${c}`, `(${a})${b}-${c}`, `${a}.${b}.${c}`, `${a} ${b} ${c}`, ten]) {
        out.add(f);
        out.add(`1-${f}`);
        out.add(`+1 ${f}`);
        out.add(`1 ${f}`);
      }
    }
  }
  return [...out].filter((x) => x.length >= 5);
}

export class Roster {
  entities: NameEntity[] = [];
  ids: IdEntry[] = [];
  /** Phrases the user never wants masked, from ALLOW lines. */
  allow: string[] = [];
  familyIndex = new Map<string, NameEntity[]>();
  givenIndex = new Map<string, NameEntity[]>();
  orgIndex = new Map<string, NameEntity[]>();
  /** Lines and columns that were left out or changed because they did not look like part of a client list. */
  warnings: RosterWarning[] = [];
  private nextId = 1;

  get people(): NameEntity[] {
    return this.entities.filter((e) => e.kind === 'person');
  }
  get orgs(): NameEntity[] {
    return this.entities.filter((e) => e.kind === 'org');
  }

  stats(): { people: number; orgs: number; ids: number; allow: number } {
    return { people: this.people.length, orgs: this.orgs.length, ids: this.ids.length, allow: this.allow.length };
  }

  private index(e: NameEntity): void {
    if (e.kind === 'org') {
      const first = e.orgTokens.find((t) => t !== 'the');
      if (first) {
        const arr = this.orgIndex.get(first) ?? [];
        arr.push(e);
        this.orgIndex.set(first, arr);
      }
      return;
    }
    const famLists = [e.familyTokens, ...e.altFamilies].filter((f) => f.length > 0);
    for (const fam of famLists) {
      const key = fam[fam.length - 1];
      const arr = this.familyIndex.get(key) ?? [];
      if (!arr.includes(e)) arr.push(e);
      this.familyIndex.set(key, arr);
    }
    for (const g of e.givenForms) {
      const arr = this.givenIndex.get(g) ?? [];
      if (!arr.includes(e)) arr.push(e);
      this.givenIndex.set(g, arr);
    }
  }

  addOrg(display: string, type: 'TRUST' = 'TRUST'): NameEntity {
    const tokens = tokenize(display).map((t) => t.fold);
    const e: NameEntity = {
      id: `org${this.nextId++}`,
      kind: 'org',
      display: cleanDisplay(display),
      givenForms: new Set(),
      firstForms: new Set(),
      familyTokens: [],
      altFamilies: [],
      orgTokens: tokens,
      type,
    };
    this.entities.push(e);
    this.index(e);
    return e;
  }

  addPerson(display: string, aliases: string[] = [], shared?: { family?: string[] }): NameEntity | null {
    const parsed = parsePersonName(display);
    if (!parsed) return null;
    const family = parsed.family.length ? parsed.family : shared?.family ?? [];
    const givenForms = new Set<string>();
    const firstForms = new Set<string>();
    parsed.given.forEach((g, i) => {
      const f = fold(g.replace(/\.$/, ''));
      if (f.length < 2) return;
      for (const form of givenNameForms(f)) {
        givenForms.add(form);
        if (i === 0) firstForms.add(form);
      }
    });
    const altFamilies: string[][] = [];
    for (const nick of parsed.nicknames) {
      for (const form of givenNameForms(nick)) {
        givenForms.add(form);
        firstForms.add(form);
      }
    }
    for (const a of aliases) {
      const trimmed = a.trim();
      if (!trimmed) continue;
      const toks = trimmed.split(/\s+/);
      if (toks.length === 1) {
        const f = fold(trimmed);
        if (givenNameForms(f).size > 1 || FIRST_NAMES.has(f)) {
          for (const form of givenNameForms(f)) {
            givenForms.add(form);
            firstForms.add(form);
          }
        } else {
          altFamilies.push([f]);
        }
      } else {
        const p = parsePersonName(trimmed);
        if (p) {
          p.given.forEach((g) => {
            const f = fold(g.replace(/\.$/, ''));
            if (f.length >= 2) for (const form of givenNameForms(f)) {
              givenForms.add(form);
              firstForms.add(form);
            }
          });
          if (p.family.length) altFamilies.push(p.family.map((x) => fold(x)));
        }
      }
    }
    // The same person can be on the list twice, once alone and once in a household line. They stay one entity so they get one token.
    const famFolded = family.map((x) => fold(x));
    if (famFolded.length && firstForms.size) {
      const same = this.entities.find((x) => x.kind === 'person' && x.familyTokens.length === famFolded.length && x.familyTokens.every((t, i) => t === famFolded[i]) && [...firstForms].some((f) => x.firstForms.has(f)));
      if (same) {
        for (const g of givenForms) same.givenForms.add(g);
        for (const f of firstForms) same.firstForms.add(f);
        for (const a of altFamilies) if (!same.altFamilies.some((b) => b.join(' ') === a.join(' '))) same.altFamilies.push(a);
        this.index(same);
        return same;
      }
    }
    const e: NameEntity = {
      id: `p${this.nextId++}`,
      kind: 'person',
      display: cleanDisplay(display),
      givenForms,
      firstForms,
      familyTokens: famFolded,
      altFamilies,
      orgTokens: [],
      type: 'NAME',
    };
    this.entities.push(e);
    this.index(e);
    return e;
  }

  addId(type: EntityType, value: string): void {
    const v = value.trim();
    if (!v) return;
    this.ids.push({ id: `i${this.nextId++}`, type, value: v, variants: idVariants(type, v) });
  }

  /** Add a line that may hold one person, a couple ("Robert and Mary Smith"), a household or an org. */
  addNameLine(line: string, aliases: string[] = []): void {
    const l = cleanDisplay(line);
    if (!l) return;
    if (looksLikeOrg(l)) {
      this.addOrg(l);
      return;
    }
    // "Whitcomb, Marcus and Dana" and "Ostrander, Gerald F. (Jerry) and Lynn": one surname first, then two given names.
    const rev = /^([^,()]+),\s*(.+?)\s+(?:and|&)\s+([^,]+)$/i.exec(l);
    if (rev) {
      const family = rev[1].trim();
      const famFold = fold(family);
      const given2 = rev[3].trim().replace(new RegExp(`\\s+${family.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '');
      const left = parsePersonName(`${rev[2].trim()} ${family}`);
      const right = parsePersonName(`${given2} ${family}`);
      if (left && right && left.given.length > 0 && right.given.length > 0 && famFold && !looksLikeOrg(family)) {
        this.addPerson(`${rev[2].trim()} ${family}`, aliases);
        this.addPerson(`${given2} ${family}`);
        return;
      }
    }
    const couple = /^(.+?)\s+(?:and|&)\s+(.+)$/i.exec(l);
    if (couple && !couple[1].includes(',')) {
      const right = parsePersonName(couple[2]);
      const left = parsePersonName(couple[1]);
      if (right && left) {
        const sharedFamily = right.family;
        if (left.family.length === 0 || left.given.length === 0) {
          this.addPerson(couple[1], aliases, { family: sharedFamily });
          this.addPerson(couple[2]);
          return;
        }
        // Two full names joined by "and" ("Robert J. Whitfield and Margaret A. Whitfield") are two people.
        if (right.given.length > 0 && right.family.length > 0 && left.given.length > 0 && left.family.length > 0) {
          this.addPerson(couple[1], aliases);
          this.addPerson(couple[2]);
          return;
        }
      }
    }
    this.addPerson(l, aliases);
  }

  static parse(text: string): Roster {
    const r = new Roster();
    const numbered = text
      .split(/\r?\n/)
      .map((l, i) => ({ line: l.trim(), n: i + 1 }))
      .filter((x) => x.line && !x.line.startsWith('#'));
    if (numbered.length === 0) return r;
    if (r.tryCsv(text, numbered.map((x) => x.line))) return r;
    for (const { line, n } of numbered) r.parseLine(line, n);
    return r;
  }

  private parseLine(line: string, n: number | null = null): void {
    const pm = ID_PREFIX.exec(line);
    if (pm) {
      const kind = pm[1].toUpperCase();
      const value = pm[2].trim();
      if (kind === 'ALLOW' || kind === 'IGNORE') this.allow.push(fold(value));
      else if (kind === 'NAME') this.parseNameWithAliases(value, n);
      else if (kind === 'TRUST') this.addOrg(value);
      else this.addId(kind === 'ACCT' ? 'ACCOUNT' : (kind as EntityType), value);
      return;
    }
    if (/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(line)) return this.addId('EMAIL', line);
    if (/^\d{3}-\d{2}-\d{4}$/.test(line)) return this.addId('SSN', line);
    if (/^[A-Za-z]?\d[\d\s-]{4,}\d$/.test(line) || /^[A-Z]\d{2}-\d{6}$/.test(line)) return this.addId('ACCOUNT', line);
    this.parseNameWithAliases(line, n);
  }

  /** Decide whether a name line is really a name. Returns the text to use, or null to leave the line out. */
  private vet(namePart: string, n: number | null): string | null {
    const text = cleanDisplay(namePart);
    if (!text) return null;
    const shown = text.length > 40 ? `${text.slice(0, 40)}...` : text;
    const raw = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const words = raw.map((w) => fold(w));
    if (/:$/.test(text) && words.length <= 4) {
      this.warnings.push({ line: n, message: `"${shown}" looks like a section heading, so it was left out.` });
      return null;
    }
    if (words.length > 0 && words.every((w) => HEADING_WORDS.has(w))) {
      this.warnings.push({ line: n, message: `"${shown}" looks like a column heading, not a person, so it was left out.` });
      return null;
    }
    const parts = text.split(' ');
    if (parts.length > 1) {
      const key = (p: string) => fold(p.replace(/[^\p{L}\p{N}]/gu, ''));
      const first = ID_LABELS.has(key(parts[0]));
      const last = !first && ID_LABELS.has(key(parts[parts.length - 1]));
      if (first || last) {
        const label = first ? parts[0] : parts[parts.length - 1];
        const rest = (first ? parts.slice(1) : parts.slice(0, -1)).join(' ');
        this.warnings.push({ line: n, message: `"${label}" is a label, not part of a name. Using "${rest}" from "${shown}".` });
        return rest;
      }
    }
    const lower = raw.filter((w) => /^\p{Ll}/u.test(w) && !TITLE_CONNECTORS.has(fold(w))).length;
    if (words.length > MAX_NAME_WORDS && (!looksLikeOrg(text) || lower >= 3)) {
      this.warnings.push({ line: n, message: `"${shown}" has ${words.length} words and does not look like a name, so it was left out.` });
      return null;
    }
    return text;
  }

  private parseNameWithAliases(value: string, n: number | null = null): void {
    const [namePart, aliasPart] = value.split('|');
    const aliases = aliasPart ? aliasPart.split(/[,;]/).map((a) => a.trim()).filter(Boolean) : [];
    const name = this.vet(namePart, n);
    if (name) this.addNameLine(name, aliases);
  }

  private tryCsv(text: string, lines: string[]): boolean {
    const headerLine = lines[0];
    if (!headerLine.includes(',') && !headerLine.includes('\t')) return false;
    const table = parseCsv(text);
    const header = table.rows[0]?.map((h) => fold(h).replace(/[^a-z0-9 ]/g, ' ').trim());
    if (!header || header.length < 2) return false;
    const known = /^(name|client|client name|household|owner|account name|full name|first name|last name|given name|family name|alias|aliases|nickname|nicknames|account|account number|account no|acct|acct no|ssn|social security|tax id|ein|email|e mail|phone|cell|mobile|address|street address|type|value|trust|allow)$/;
    const matched = header.filter((h) => known.test(h)).length;
    if (matched === 0) return false;
    const skipped = (table.rows[0] ?? []).map((h, i) => ({ h: h.trim(), ok: known.test(header[i] ?? '') })).filter((c) => c.h && !c.ok).map((c) => c.h);
    if (skipped.length) {
      const shown = skipped.slice(0, 6).map((h) => `"${h}"`).join(', ');
      this.warnings.push({ line: 1, message: `${skipped.length === 1 ? 'This column is' : 'These columns are'} not read, so ${skipped.length === 1 ? 'it was' : 'they were'} skipped: ${shown}${skipped.length > 6 ? ' and more' : ''}.` });
    }
    const idx = (re: RegExp) => header.map((h, i) => (re.test(h) ? i : -1)).filter((i) => i >= 0);
    const nameCols = idx(/^(name|client|client name|household|owner|account name|full name|trust)$/);
    const firstCols = idx(/^(first name|given name)$/);
    const lastCols = idx(/^(last name|family name)$/);
    const aliasCols = idx(/^(alias|aliases|nickname|nicknames)$/);
    const acctCols = idx(/^(account|account number|account no|acct|acct no)$/);
    const ssnCols = idx(/^(ssn|social security|tax id)$/);
    const einCols = idx(/^ein$/);
    const emailCols = idx(/^(email|e mail)$/);
    const phoneCols = idx(/^(phone|cell|mobile)$/);
    const addrCols = idx(/^(address|street address)$/);
    const typeCol = header.indexOf('type');
    const valueCol = header.indexOf('value');
    for (const row of table.rows.slice(1)) {
      const cell = (i: number) => (row[i] ?? '').trim();
      if (typeCol >= 0 && valueCol >= 0) {
        const t = cell(typeCol).toUpperCase();
        const v = cell(valueCol);
        if (!v) continue;
        this.parseLine(`${t === 'ACCT' ? 'ACCOUNT' : t}: ${v}`);
        continue;
      }
      const aliases = aliasCols.flatMap((i) => cell(i).split(/[,;|]/)).map((a) => a.trim()).filter(Boolean);
      let nameDone = false;
      for (const i of nameCols) {
        if (cell(i)) {
          this.addNameLine(cell(i), aliases);
          nameDone = true;
        }
      }
      if (!nameDone && firstCols.length && lastCols.length) {
        const full = `${cell(firstCols[0])} ${cell(lastCols[0])}`.trim();
        if (full) this.addPerson(full, aliases);
      }
      for (const i of acctCols) cell(i) && this.addId('ACCOUNT', cell(i));
      for (const i of ssnCols) cell(i) && this.addId('SSN', cell(i));
      for (const i of einCols) cell(i) && this.addId('EIN', cell(i));
      for (const i of emailCols) cell(i) && this.addId('EMAIL', cell(i));
      for (const i of phoneCols) cell(i) && this.addId('PHONE', cell(i));
      for (const i of addrCols) cell(i) && this.addId('ADDRESS', cell(i));
    }
    return true;
  }
}

/** Turn warnings into short sentences for a status line. Shows the first few and counts the rest. */
export function formatRosterWarnings(warnings: RosterWarning[], max = 4): string[] {
  const out = warnings.slice(0, max).map((w) => (w.line ? `Line ${w.line}: ${w.message}` : w.message));
  if (warnings.length > max) out.push(`And ${warnings.length - max} more.`);
  return out;
}
