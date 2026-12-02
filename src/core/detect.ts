import { COMMON_WORDS, DEFAULT_ALLOWLIST, FIRST_NAMES, TITLING_ABBREV, givenNameForms, isCompanyTail, isFirmWord, isOrgWord, isSuffixWord, isTitleWord } from './lexicon.js';
import { detectNames } from './names.js';
import { fold } from './normalize.js';
import { detectCustom, detectPatterns } from './patterns.js';
import { detectRoster } from './rosterMatch.js';
import type { Roster } from './roster.js';
import type { DetectContext, DetectOptions, Source, Span } from './types.js';

const SOURCE_RANK: Record<Source, number> = { manual: 6, roster: 5, column: 5, custom: 4, pattern: 3, model: 2.5, context: 2, gazetteer: 1 };

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Find every place an allowlisted phrase appears, as character ranges in the original text. */
const FIRM_OF_PARTNERS = /(?<![\p{L}\p{N}'\u2019-])\p{Lu}[\p{L}'\u2019-]+(?:[ \t]+\p{Lu}[\p{L}'\u2019-]+)?[ \t]+(?:&|and)[ \t]+\p{Lu}[\p{L}'\u2019-]+(?:[ \t]+\p{Lu}[\p{L}'\u2019-]+)?,?[ \t]+(?:P\.?A\.?|P\.?C\.?|PLLC|LLP|L\.L\.P\.|Chartered)(?![\p{L}\p{N}])/gu;

function allowRanges(text: string, ctx: DetectContext): Array<{ a: number; b: number; len: number }> {
  const lower = text.toLowerCase();
  const out: Array<{ a: number; b: number; len: number }> = [];
  for (const phrase of ctx.allowlist) {
    if (!phrase || phrase.length < 3) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(phrase).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'gu');
    for (const m of lower.matchAll(re)) out.push({ a: m.index!, b: m.index! + m[0].length, len: phrase.length });
  }
  // "Pruitt & Sandoval, P.A.": a law or accounting firm named after its partners is a firm, so its surnames are not people. Only professional firm endings count; a family company ("Tom and Mary Smith LLC") still has people in it.
  for (const m of text.matchAll(FIRM_OF_PARTNERS)) out.push({ a: m.index!, b: m.index! + m[0].length, len: m[0].length });
  return out;
}

const ROAD_WORDS = 'Highway|Hwy|Road|Rd|Street|Avenue|Ave|Boulevard|Blvd|Parkway|Pkwy|Expressway|Turnpike|Causeway|Freeway|Bridge|Trail|Pike';
/** A road suffix right after a word, or after one more capitalised word ("Dale Mabry Highway" seen from "Dale"). */
const ROAD_AFTER = new RegExp(`^(?:[ \\t]+\\p{Lu}[\\p{L}'\u2019-]*)?[ \\t]+(?:${ROAD_WORDS})\\b`, 'u');
/** Words that put a road name next: "northbound on", "eastbound along", "turned onto". */
const ROAD_BEFORE = /\b(?:(?:north|south|east|west)bound[ \t]+(?:on|along)|(?:turned|merged|veered)?[ \t]*onto)[ \t]+(?:the[ \t]+)?$/i;

/** A guessed name that ends in a company word, or is followed by one ("Gulfcoast Title and Escrow"), is a company and not a person. */
function dropCompanyGuesses(text: string, spans: Span[]): Span[] {
  return spans.filter((s) => {
    if (s.type !== 'NAME' || s.source === 'roster' || s.source === 'manual' || s.source === 'column' || s.source === 'custom') return true;
    const words = text.slice(s.start, s.end).toLowerCase().split(/[\s]+/);
    const lastWord = words[words.length - 1].replace(/[^\p{L}]/gu, '');
    if (words.length > 1 && isCompanyTail(lastWord)) return false;
    const next = /^[ \t]+(\p{Lu}\p{L}*)/u.exec(text.slice(s.end, s.end + 24));
    if (next && isCompanyTail(next[1].toLowerCase())) return false;
    // A road named after a person ("Dale Mabry Highway") is a road. A street with a house number is caught as an address on its own.
    if (ROAD_AFTER.test(text.slice(s.end, s.end + 24))) return false;
    // "northbound on Dale Mabry" and "turned onto Dale Mabry" name a road even when the suffix is left off.
    return !ROAD_BEFORE.test(text.slice(Math.max(0, s.start - 30), s.start));
  });
}

function applyAllowlist(text: string, spans: Span[], ctx: DetectContext, explicit: string[]): Span[] {
  const explicitSet = explicit.map(fold).filter(Boolean);
  const ranges = allowRanges(text, ctx);
  return spans.filter((s) => {
    if (s.source === 'manual') return true;
    const f = fold(text.slice(s.start, s.end)).replace(/\s+/g, ' ').trim();
    for (const phrase of explicitSet) {
      if (f === phrase || (f.length >= 3 && phrase.includes(f) && phrase.split(' ').includes(f.split(' ')[0]))) return false;
    }
    if (s.type === 'NAME' || s.type === 'TRUST') {
      for (const r of ranges) {
        const inside = s.start >= r.a && s.end <= r.b;
        const whole = s.start === r.a && s.end === r.b;
        // A piece of a firm name, such as "James" in "Raymond James", is never a person.
        if (inside && (!whole || s.source !== 'roster')) return false;
        // A guess that starts inside a firm name and runs past it ("Stanley Institutional" in "Morgan Stanley Institutional") is a firm too.
        if (s.start > r.a && s.start < r.b && s.end > r.b && r.len >= 6 && s.source !== 'roster' && s.confidence < 0.8) return false;
        // A guess that swallowed a firm name, such as "Vanguard Total", is dropped too.
        if (!inside && s.start <= r.a && s.end >= r.b && r.len >= 6 && (s.source === 'gazetteer' || s.source === 'context') && s.confidence < 0.8) return false;
      }
    }
    return true;
  });
}

/** Keep the longest spans; on ties keep the more trusted source. */
export function resolveOverlaps(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => {
    const rank = SOURCE_RANK[b.source] - SOURCE_RANK[a.source];
    const len = b.end - b.start - (a.end - a.start);
    // A clearly longer span wins; otherwise the more trusted source, then confidence.
    if (Math.abs(len) > 2) return len;
    return rank || b.confidence - a.confidence || len;
  });
  const kept: Span[] = [];
  for (const s of sorted) {
    if (s.end <= s.start) continue;
    if (kept.some((k) => s.start < k.end && s.end > k.start)) continue;
    kept.push(s);
  }
  return kept.sort((a, b) => a.start - b.start);
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s\-'’(])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
}

/**
 * A name the model found in lowercase or odd casing can still be someone on the client list. Run the roster over the
 * name in title case, and if it matches a listed person, give the span that person's identity so the token is shared.
 */
function adoptRosterIdentity(text: string, spans: Span[], roster: Roster, firstNamesAlone: boolean): void {
  for (let i = 0; i < spans.length; i++) {
    const m = spans[i];
    if (m.source !== 'model') continue;
    const raw = text.slice(m.start, m.end);
    const tc = titleCase(raw);
    const hits = detectRoster(tc, roster, { firstNamesAlone, idsOnly: false }).filter((h) => h.type === 'NAME' && h.entityKey && !h.entityKey.startsWith('text:') && !h.entityKey.startsWith('given:'));
    const best = hits.find((h) => h.end - h.start >= tc.length * 0.9);
    if (best) spans[i] = { ...m, source: 'roster', confidence: Math.max(m.confidence, 0.9), entityKey: best.entityKey, form: best.form ?? 'full', reason: best.reason ? `${best.reason} (found by the name model)` : 'Roster name (found by the name model)' };
  }
}

/**
 * Name memory. Once "Tom Nguyen" is found, a later "Tom" or "Nguyen" in the same text is the same person.
 * Only names found by the model or the context rules seed this (the client list already handles its own people),
 * only distinctive words are matched, and a hit followed by a firm word ("Cook Wealth Partners") is left alone.
 */
function nameMemory(text: string, spans: Span[], ctx: DetectContext): Span[] {
  type Seed = { key: string; form: 'first' | 'last' | 'full' } | null;
  /** Surnames held by more than one person found (a family). The bare word is still a name, but it is not linked to any one of them. */
  const sharedSurnames = new Set<string>();
  const lastWordOf = (s: Span): string => {
    const ws = (text.slice(s.start, s.end).match(/[\p{L}][\p{L}'’-]*/gu) ?? []).filter((w) => w.length >= 2 && !isTitleWord(fold(w)));
    while (ws.length > 2 && isSuffixWord(fold(ws[ws.length - 1]))) ws.pop();
    return ws.length ? fold(ws[ws.length - 1]) : '';
  };
  const strongLasts = new Set<string>(spans.filter((s) => s.type === 'NAME' && s.confidence >= 0.7).map(lastWordOf).filter((w) => w.length >= 4));
  /** Words that name a person already found. `minConfidence` decides which found names count as the source. */
  const buildSeeds = (minConfidence: number): Map<string, Seed> => {
    const seeds = new Map<string, Seed>();
    const add = (word: string, key: string, form: 'first' | 'last' | 'full') => {
      const f = fold(word);
      const prev = seeds.get(f);
      if (prev === undefined) seeds.set(f, { key, form });
      else if (prev && prev.key !== key) {
        // "Mr. Hendricks" and "Robert Hendricks" are one person: the word keeps the longer name's identity.
        const a = prev.key.startsWith('text:') ? prev.key.slice(5) : null;
        const b = key.startsWith('text:') ? key.slice(5) : null;
        if (a && b && (a.endsWith(' ' + b) || b.endsWith(' ' + a) || a.startsWith(b + ' ') || b.startsWith(a + ' '))) {
          const longer = a.length >= b.length ? prev.key : key;
          const words = longer.slice(5).split(' ');
          seeds.set(f, { key: longer, form: fold(words[words.length - 1]) === f ? 'last' : fold(words[0]) === f ? 'first' : 'full' });
        } else {
          if (minConfidence > 0 && prev.form === 'last' && form === 'last') sharedSurnames.add(f);
          seeds.set(f, null); // two different people share the word
        }
      }
    };
    for (const s of spans) {
      if (s.type !== 'NAME' || s.source === 'roster' || s.source === 'manual' || !s.entityKey) continue;
      // A guess ("Kofi Calloway-Nwosu", 0.55) whose surname a firm cue found elsewhere ("Mrs. Calloway-Nwosu") is as good as that cue for its given name.
      if (s.confidence < minConfidence && !(minConfidence > 0 && s.confidence >= 0.5 && strongLasts.has(lastWordOf(s)))) continue;
      const words = (text.slice(s.start, s.end).match(/[\p{L}][\p{L}'\u2019-]*/gu) ?? []).filter((w) => w.length >= 2 && !isTitleWord(fold(w)));
      if (words.length === 1) {
        // A single name found because of a strong cue ("Dear Mr. Okafor", "her mother Thuy") is the same person when it comes up again.
        const f1 = fold(words[0]);
        if (f1.length >= 3 && !COMMON_WORDS.has(f1) && !isOrgWord(f1) && !isFirmWord(f1)) add(words[0], s.entityKey, 'full');
        continue;
      }
      // A suffix such as Jr or III is not the surname: "Gordon Fairweather Jr" is remembered as Gordon and Fairweather.
      while (words.length > 2 && isSuffixWord(fold(words[words.length - 1]))) words.pop();
      const first = words[0];
      const last = words[words.length - 1];
      const ff = fold(first);
      const lf = fold(last);
      if (ff === lf) continue;
      if (ff.length >= 3 && !COMMON_WORDS.has(ff) && !isOrgWord(ff) && !isFirmWord(ff)) {
        add(first, s.entityKey, 'first');
        // "Deborah Kowalski-Reyes" found: a later "deb" is the same person.
        for (const nick of givenNameForms(first)) if (nick !== ff && nick.length >= 3 && !COMMON_WORDS.has(nick) && !isOrgWord(nick) && !isFirmWord(nick)) add(nick, s.entityKey, 'first');
      }
      if (lf.length >= 4 && !COMMON_WORDS.has(lf) && !isOrgWord(lf) && !isFirmWord(lf)) add(last, s.entityKey, 'last');
      // "Castellane-Rhee" found: "Rhee" on its own later (a grandson's surname) belongs to the same family name.
      if (last.includes('-')) {
        for (const part of last.split('-')) {
          const pf = fold(part);
          if (pf.length >= 4 && !COMMON_WORDS.has(pf) && !isOrgWord(pf) && !isFirmWord(pf)) add(part, s.entityKey, 'last');
        }
      }
    }
    return seeds;
  };
  // Finding new words to mask needs a firm source (0.7). Giving an already masked word the same number as the person it
  // belongs to changes nothing about what is masked, so any kept name can be the source for that.
  const seeds = buildSeeds(0.7);
  const linkSeeds = buildSeeds(0);
  const out: Span[] = [];
  if (seeds.size === 0 && linkSeeds.size === 0) return out;
  const ranges = allowRanges(text, ctx);
  for (const m of text.matchAll(/(?<![\p{L}\p{N}'\u2019-])[\p{L}][\p{L}-]*/gu)) {
    const f = fold(m[0]);
    const seed = seeds.get(f);
    const link = linkSeeds.get(f);
    if (!seed && !link && !sharedSurnames.has(f)) continue;
    const start = m.index!;
    const end = start + m[0].length;
    if (ranges.some((r) => start >= r.a && end <= r.b)) continue;
    // "Soon-Ok Baek" when Baek is a surname found earlier: the capitalised word in front is the given name.
    if (seed?.form === 'last' || link?.form === 'last' || sharedSurnames.has(f)) {
      const g = /(?<![\p{L}\d'\u2019-])(\p{Lu}[\p{L}'\u2019-]{1,24})[ \t]+$/u.exec(text.slice(Math.max(0, start - 40), start));
      if (g) {
        const gs = start - (g[0].length);
        const gf = fold(g[1]);
        const before = text.slice(0, gs).replace(/[ \t]+$/, '');
        const midSentence = before !== '' && !/[.!?:;\n]$/.test(before);
        const hyphenated = /\p{L}-\p{L}/u.test(g[1]);
        if ((midSentence || hyphenated) && gf.length >= 3 && !COMMON_WORDS.has(gf) && !isTitleWord(gf) && !isOrgWord(gf) && !isFirmWord(gf) && !isSuffixWord(gf) && !spans.some((s) => s.start < gs + g[1].length && gs < s.end) && !out.some((s) => s.start < gs + g[1].length && gs < s.end)) {
          out.push({ start: gs, end: gs + g[1].length, type: 'NAME', source: 'context', confidence: 0.7, entityKey: 'text:' + g[1].toLowerCase(), form: 'full', reason: 'Given name in front of a surname found earlier in this text' });
        }
      }
    }
    const next = /^[ \t]+([\p{L}][\p{L}-]*)/u.exec(text.slice(end, end + 40));
    // "Price Waterhouse" is a firm; "the Fairweather household" and "the Smith family" are people.
    if (next && (isFirmWord(fold(next[1])) || isOrgWord(fold(next[1]))) && !/^(?:household|households|family|families)$/.test(fold(next[1]))) continue;
    // "Dale Mabry Highway": a word of a road name is not a person, even when the same two words were taken for a name elsewhere.
    if (ROAD_AFTER.test(text.slice(end, end + 40))) continue;
    const clash = spans.find((s) => s.start < end && start < s.end);
    if (clash) {
      // The word already has its own span, such as "Mr. Hendricks" found by a title cue or the model. When that span is just this
      // word, it is the person found earlier, so it takes that person's token and not a new number.
      if (link && clash.type === 'NAME' && clash.start === start && clash.end === end && clash.source !== 'roster' && clash.source !== 'manual' && clash.entityKey !== link.key) {
        clash.entityKey = link.key;
        clash.form = link.form;
        clash.reason = `${clash.reason ?? 'Name'} (same person as earlier in this text)`;
      }
      continue;
    }
    if (!seed) {
      // "Fairweather household" when Odalys, Calloway and Gordon Fairweather were all found: masked on its own, linked to no one.
      if (sharedSurnames.has(f)) out.push({ start, end, type: 'NAME', source: 'context', confidence: 0.72, entityKey: 'text:' + f, form: 'full', reason: 'Surname shared by several people found earlier in this text' });
      continue;
    }
    // "janet" next to a found "moreau" is one name: join them so they share one token.
    const before = spans.find((s) => s.type === 'NAME' && s.source !== 'roster' && s.end <= start && /^[ \t]+$/.test(text.slice(s.end, start)));
    const after = spans.find((s) => s.type === 'NAME' && s.source !== 'roster' && s.start >= end && /^[ \t]+$/.test(text.slice(end, s.start)));
    if (before || after) {
      const a = before ? before.start : start;
      const b = after ? after.end : end;
      out.push({ start: a, end: b, type: 'NAME', source: 'context', confidence: 0.75, entityKey: 'text:' + text.slice(a, b).toLowerCase().replace(/\s+/g, ' ').replace(/\./g, ''), form: 'full', reason: 'Same name as earlier in this text' });
      continue;
    }
    // "Kevin I." when "Kevin I. Ostrowski" was found earlier: the initial belongs to the name, so it is hidden with it.
    if (seed.form === 'first') {
      const words = seed.key.replace(/^text:/, '').split(' ');
      const init = /^[ \t]+(\p{Lu})\.(?![\p{L}\d])/u.exec(text.slice(end, end + 6));
      if (words.length >= 3 && words[1].length === 1 && init && init[1].toLowerCase() === words[1] && !spans.some((x) => x.start < end + init[0].length && end < x.end)) {
        out.push({ start, end: end + init[0].length, type: 'NAME', source: 'context', confidence: 0.72, entityKey: seed.key, form: 'full', reason: 'First name and middle initial of a person found earlier in this text' });
        continue;
      }
    }
    out.push({ start, end, type: 'NAME', source: 'context', confidence: 0.72, entityKey: seed.key, form: seed.form, reason: 'Same name as earlier in this text' });
  }
  return out;
}

const MEMORY_TYPES = new Set<string>(['SSN', 'EIN', 'ACCOUNT', 'CARD', 'ROUTING']);

/** An identifier masked once is masked every time it appears again in the same text, even with no label beside it, such as in a table cell. */
function valueMemory(text: string, spans: Span[]): Span[] {
  const known = new Map<string, Span>();
  for (const s of spans) {
    if (!MEMORY_TYPES.has(s.type) || (s.source !== 'pattern' && s.source !== 'roster')) continue;
    const v = text.slice(s.start, s.end);
    if (v.replace(/\D/g, '').length >= 7 && !known.has(v)) known.set(v, s);
  }
  const out: Span[] = [];
  for (const [v, s] of known) {
    for (let at = text.indexOf(v); at >= 0; at = text.indexOf(v, at + v.length)) {
      const end = at + v.length;
      if (/[A-Za-z0-9]/.test(text[at - 1] ?? '') || /[A-Za-z0-9]/.test(text[end] ?? '')) continue;
      if (spans.some((x) => x.start < end && at < x.end)) continue;
      out.push({ start: at, end, type: s.type, source: 'pattern', confidence: 0.9, entityKey: s.entityKey, reason: 'Same value as one masked earlier in this text' });
    }
  }
  return out;
}

/** A model span that starts or ends inside a hyphenated word ("Jun-ho", "Soon-Ok") is widened to the whole word. */
function snapHyphens(text: string, s: Span): void {
  let a = s.start;
  let b = s.end;
  while (a >= 2 && text[a - 1] === '-' && /\p{L}/u.test(text[a - 2])) { a -= 1; while (a > 0 && /\p{L}/u.test(text[a - 1])) a -= 1; }
  while (b < text.length - 1 && text[b] === '-' && /\p{L}/u.test(text[b + 1])) { b += 1; while (b < text.length && /\p{L}/u.test(text[b])) b += 1; }
  if (a === s.start && b === s.end) return;
  s.start = a;
  s.end = b;
  s.entityKey = 'text:' + text.slice(a, b).toLowerCase().replace(/\s+/g, ' ').replace(/\./g, '');
}


/** The name model sometimes runs a span across a full stop into the next sentence ("Rosalie Quigley-Thorpe. Anselm"). Cut it at the full stop. */
function cutAcrossSentences(text: string, found: Span[]): Span[] {
  const NOT_A_STOP = new Set(['jr', 'sr', 'st', 'mt', 'ft', 'dr', 'mr', 'mrs', 'ms', 'prof', 'rev', 'hon', 'atty', 'sen', 'rep', 'gen', 'col', 'capt', 'lt', 'sgt', 'esq', 'inc', 'ltd', 'co', 'corp', 'no', 'vs']);
  const out: Span[] = [];
  for (const s of found) {
    if (s.type !== 'NAME' || s.source !== 'model') { out.push(s); continue; }
    // A form lays fields out in columns: "Name: Delphine Okonkwo-Reyes   Relationship: sister". A run of three spaces or a tab ends the name.
    const gap = /[ \t]{3,}|\t/.exec(text.slice(s.start, s.end));
    if (gap && gap.index > 0) {
      s.end = s.start + gap.index;
      s.entityKey = 'text:' + text.slice(s.start, s.end).toLowerCase().replace(/\s+/g, ' ').replace(/\./g, '');
    }
    const slice = text.slice(s.start, s.end);
    for (const m of slice.matchAll(/(\p{L}{3,})\.[ \t]+(?=\p{Lu})/gu)) {
      if (NOT_A_STOP.has(m[1].toLowerCase()) || TITLING_ABBREV.has(m[1].toLowerCase())) continue;
      s.end = s.start + m.index! + m[1].length;
      s.entityKey = 'text:' + text.slice(s.start, s.end).toLowerCase().replace(/\s+/g, ' ').replace(/\./g, '');
      break;
    }
    out.push(s);
  }
  return out;
}

/** A name followed by Jr., Sr., II, III or IV takes the suffix with it, so no stray "Sr." is left in the text. */
function extendSuffixes(text: string, spans: Span[]): Span[] {
  return spans.map((s, i) => {
    if (s.type !== 'NAME' || s.source === 'roster' || s.source === 'manual') return s;
    const m = /^(?:,[ \t]*|[ \t]+)(?:(?:Jr|Sr)\b\.?|(?:II|III|IV)(?![\p{L}\d]))/u.exec(text.slice(s.end, s.end + 8));
    if (!m) return s;
    const end = s.end + m[0].length;
    if (spans.some((x, j) => j !== i && x.start < end && s.end < x.end)) return s;
    return { ...s, end };
  });
}

/** The name model sometimes takes an account titling word ("FBO", "UTMA") for a name, alone or in front of a real one. */
function dropTitlingWords(text: string, found: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of found) {
    if (s.type !== 'NAME' || s.source !== 'model') { out.push(s); continue; }
    let a = s.start;
    for (;;) {
      const m = /^[\p{L}]+/u.exec(text.slice(a, s.end));
      if (!m || !TITLING_ABBREV.has(m[0].toLowerCase())) break;
      a += m[0].length;
      while (a < s.end && /[\s./]/.test(text[a])) a += 1;
    }
    if (a >= s.end) continue;
    if (a !== s.start) {
      s.start = a;
      s.entityKey = 'text:' + text.slice(a, s.end).toLowerCase().replace(/\s+/g, ' ').replace(/\./g, '');
    }
    out.push(s);
  }
  return out;
}

/**
 * A name broken by a line end ("Margaret A." then "Thornberry" on the next line, as in a typed or scanned trust) is one person.
 * Two name spans on neighbouring lines are joined when the first ends in an initial, or when together they spell a full name
 * already found in this text. Without this the two halves get their own numbers and no longer match the same person elsewhere.
 */
function mergeWrappedNames(text: string, spans: Span[]): Span[] {
  const names = spans.filter((s) => s.type === 'NAME').sort((x, y) => x.start - y.start);
  const known = new Set(names.map((s) => s.entityKey).filter(Boolean));
  const drop = new Set<Span>();
  const grown = new Map<Span, Span>();
  for (let i = 0; i + 1 < names.length; i++) {
    const a = names[i];
    const b = names[i + 1];
    if (drop.has(a) || drop.has(b)) continue;
    if (['roster', 'manual', 'column', 'custom'].includes(a.source) || ['roster', 'manual', 'column', 'custom'].includes(b.source)) continue;
    if (!/^[ \t]*\r?\n[ \t]*$/.test(text.slice(a.end, b.start))) continue;
    const at = text.slice(a.start, a.end);
    const bt = text.slice(b.start, b.end);
    if (!/^\p{Lu}[\p{L}'\u2019-]+$/u.test(bt)) continue;
    if (at.split(/\s+/).length > 3) continue;
    const key = 'text:' + (at + ' ' + bt).toLowerCase().replace(/\s+/g, ' ').replace(/\./g, '');
    // "Margaret" at the end of a line and "Thornberry" on the next, when Thornberry is already tied to "Margaret A. Thornberry".
    const sameFirst = b.form === 'last' && !!b.entityKey && !/\s/.test(at) && at.toLowerCase() === b.entityKey.replace(/^text:/, '').split(' ')[0];
    if (!(/\p{Lu}\.$/u.test(at) || known.has(key) || sameFirst)) continue;
    drop.add(b);
    grown.set(a, { ...a, end: b.end, entityKey: sameFirst ? b.entityKey : key, form: 'full', confidence: Math.max(a.confidence, b.confidence), reason: 'Name wrapped across a line end' });
  }
  if (drop.size === 0) return spans;
  return spans.filter((s) => !drop.has(s)).map((s) => grown.get(s) ?? s);
}

/** "Anselm and Rosalie Quigley-Thorpe": the first name before "and" belongs to the couple when a full name follows it. */
function coupleFirstNames(text: string, spans: Span[], ctx: DetectContext, explicit: string[]): Span[] {
  const found: Span[] = [];
  for (const s of spans) {
    if (s.type !== 'NAME' || (s.form && s.form !== 'full') || !/\s/.test(text.slice(s.start, s.end).trim())) continue;
    const m = /(\p{Lu}[\p{L}'’-]{2,})[ \t]+(?:and|&)[ \t]+$/u.exec(text.slice(Math.max(0, s.start - 40), s.start));
    if (!m) continue;
    const start = s.start - m[0].length;
    const end = start + m[1].length;
    const f = fold(m[1]);
    if (COMMON_WORDS.has(f) || isOrgWord(f) || isFirmWord(f) || isTitleWord(f) || isSuffixWord(f)) continue;
    // "Bank of America and Jane Doe": the word is the end of a longer capitalised run or a phrase, not a first name.
    if (/(?:\p{Lu}[\p{L}'’.-]*|of|for|the|de|van|von|der|la|le)[ \t]+$/u.test(text.slice(Math.max(0, start - 14), start))) continue;
    if (spans.some((x) => x.start < end && start < x.end)) continue;
    found.push({ start, end, type: 'NAME', source: 'context', confidence: 0.7, entityKey: 'text:' + m[1].toLowerCase(), form: 'full', reason: 'First name before "and" and a full name' });
  }
  return found.length ? applyAllowlist(text, found, ctx, explicit) : found;
}

export async function detect(text: string, opts: DetectOptions = {}): Promise<Span[]> {
  const threshold = opts.threshold ?? (opts.strict ? 0.3 : 0.5);
  const ctx: DetectContext = { allowlist: new Set([...DEFAULT_ALLOWLIST, ...(opts.allowlist ?? [])].map((p) => fold(p).replace(/\s+/g, ' ').trim())) };
  const spans: Span[] = [];
  if (opts.roster) spans.push(...detectRoster(text, opts.roster, { firstNamesAlone: opts.firstNamesAlone ?? true, idsOnly: opts.idsOnly }));
  spans.push(...detectPatterns(text, { strict: opts.strict, maskAllDates: opts.maskAllDates }));
  if (!opts.idsOnly && opts.guessNames !== false) spans.push(...detectNames(text, { strict: opts.strict, labels: opts.nameLabels }));
  if (opts.customPatterns?.length) spans.push(...detectCustom(text, opts.customPatterns));
  const modelSpans: Span[] = [];
  let nameModelRan = false;
  for (const d of opts.detectors ?? []) {
    if (d.guessesNames && (opts.idsOnly || opts.guessNames === false)) continue;
    const found = cutAcrossSentences(text, dropTitlingWords(text, await d.detect(text, ctx)));
    if (d.guessesNames) nameModelRan = true;
    for (const s of found) if (s.type === 'NAME') snapHyphens(text, s);
    modelSpans.push(...found.filter((s) => s.source === 'model'));
    spans.push(...found);
  }
  if (nameModelRan && opts.roster) adoptRosterIdentity(text, spans, opts.roster, opts.firstNamesAlone ?? true);
  if (nameModelRan) {
    // A shape rule guess ("Two capitalised words after a word that introduces a person") is only trusted without the
    // model's agreement in strict mode. Standard mode asks the model, which keeps "to Internal Revenue Service" unmasked.
    for (const s of spans) {
      if (s.weak && s.source !== 'gazetteer' && !modelSpans.some((m) => s.start < m.end && m.start < s.end)) {
        // A known first name leading the guess: the gazetteer would have trusted "Gordon Fairweather" at 0.55 had this rule not claimed the words first.
        const first = fold(text.slice(s.start, s.end).split(/\s+/)[0]);
        if (s.type === 'NAME' && FIRST_NAMES.has(first) && !COMMON_WORDS.has(first) && first.length >= 3) continue;
        s.confidence = Math.max(0, s.confidence - 0.2);
      }
    }
  }
  const kept = spans.filter((s) => s.confidence >= threshold);
  const allowed = applyAllowlist(text, dropCompanyGuesses(text, kept), ctx, opts.roster?.allow ?? []);
  const resolved = resolveOverlaps(allowed);
  let result = mergeWrappedNames(text, extendSuffixes(text, resolved));
  if (!(opts.idsOnly || opts.guessNames === false)) {
    const couples = coupleFirstNames(text, result, ctx, opts.roster?.allow ?? []);
    if (couples.length) result = resolveOverlaps([...result, ...couples]);
    // A name found by memory ("Zuri" in front of a surname seen earlier) is itself a source for the next pass, so the same first name
    // is found again further down. Two extra passes are enough; each can only add words that have no span yet.
    for (let pass = 0; pass < 3; pass++) {
      const again = nameMemory(text, result, ctx);
      if (!again.length) break;
      result = mergeWrappedNames(text, resolveOverlaps([...result, ...again]));
    }
  }
  const repeats = valueMemory(text, result);
  return repeats.length ? resolveOverlaps([...result, ...repeats]) : result;
}
