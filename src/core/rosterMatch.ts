import { COMMON_WORDS, FIRST_NAMES, isFirmWord, isOrgWord, isSuffixWord, isTitleWord } from './lexicon.js';
import { editDistanceLE, fold, isWordChar, tokenize, type Token } from './normalize.js';
import type { NameEntity, Roster } from './roster.js';
import type { Span } from './types.js';

interface Hit {
  key: string;
  fuzzy: boolean;
  ents: NameEntity[];
}

function maxDistance(len: number): number {
  return len <= 8 ? 1 : 2;
}

/** Find every roster ID, email, phone, address and name in the text. */
export function detectRoster(text: string, roster: Roster, opts: { firstNamesAlone: boolean; idsOnly?: boolean }): Span[] {
  const spans: Span[] = [];
  scanIds(text, roster, spans);
  if (opts.idsOnly) return spans;
  scanNames(text, roster, opts, spans);
  return spans;
}

function scanIds(text: string, roster: Roster, out: Span[]): void {
  const lower = text.toLowerCase();
  const lowerOk = lower.length === text.length;
  for (const entry of roster.ids) {
    if (entry.type === 'ADDRESS') {
      const toks = entry.value.split(/[\s,]+/).filter(Boolean).map((t) => t.replace(/[.#]/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (toks.length < 2) continue;
      const re = new RegExp(toks.join('[\\s,.]+'), 'giu');
      for (const m of text.matchAll(re)) {
        out.push({ start: m.index!, end: m.index! + m[0].length, type: 'ADDRESS', source: 'roster', confidence: 0.97, entityKey: `ADDRESS:${fold(entry.value)}`, reason: 'Roster address' });
      }
      continue;
    }
    const caseless = entry.type === 'EMAIL';
    const hay = caseless && lowerOk ? lower : text;
    const rawDigits = entry.value.replace(/\D/g, '');
    const key = entry.type === 'EMAIL' ? entry.value.toLowerCase() : entry.type === 'PHONE' && rawDigits.length >= 10 ? rawDigits.slice(-10) : rawDigits || entry.value.toLowerCase();
    for (const variant of entry.variants) {
      const needle = caseless ? variant.toLowerCase() : variant;
      let from = 0;
      for (;;) {
        const idx = hay.indexOf(needle, from);
        if (idx === -1) break;
        from = idx + needle.length;
        const before = text[idx - 1];
        const after = text[idx + needle.length];
        const startsAlnum = /[\p{L}\p{N}]/u.test(needle[0]);
        const endsAlnum = /[\p{L}\p{N}]/u.test(needle[needle.length - 1]);
        if (startsAlnum && isWordChar(before)) continue;
        if (endsAlnum && isWordChar(after)) continue;
        out.push({ start: idx, end: idx + needle.length, type: entry.type, source: 'roster', confidence: 0.99, entityKey: `${entry.type}:${key}`, reason: `Roster ${entry.type.toLowerCase()}` });
      }
    }
  }
}

/** A word chain that ends in a file extension ("Aslaug-Haldorsen-K1.xlsx") is a file name, so each part is looked up on its own, the way "Leif_Haldorsen_ID.pdf" already is. */
const FILE_EXT_AFTER = /^\d*[\p{L}\p{N}_-]*\.(?:pdf|docx?|xlsx?|csv|txt|pptx?|png|jpe?g|zip|msg|eml|rtf|tiff?)(?![\p{L}\p{N}])/iu;
function splitFileNameTokens(text: string, tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    if (!t.text.includes('-') || !FILE_EXT_AFTER.test(text.slice(t.end, t.end + 48))) {
      out.push(t);
      continue;
    }
    let pos = t.start;
    for (const part of t.text.split('-')) {
      if (part) for (const p of tokenize(part)) out.push({ ...p, start: p.start + pos, end: p.end + pos });
      pos += part.length + 1;
    }
  }
  return out;
}

function scanNames(text: string, roster: Roster, opts: { firstNamesAlone: boolean }, out: Span[]): void {
  if (roster.entities.length === 0) return;
  const tokens = splitFileNameTokens(text, tokenize(text));
  const used = new Array<boolean>(tokens.length).fill(false);
  const famCache = new Map<string, Hit | null>();
  const givCache = new Map<string, Hit | null>();
  const famKeys = [...roster.familyIndex.keys()];
  const givKeys = [...roster.givenIndex.keys()];

  const famLookup = (t: Token): Hit | null => {
    const cacheKey = t.fold + '|' + t.shape;
    if (famCache.has(cacheKey)) return famCache.get(cacheKey)!;
    let hit: Hit | null = null;
    const exact = roster.familyIndex.get(t.fold);
    if (exact) hit = { key: t.fold, fuzzy: false, ents: exact };
    else if (t.fold.length > 3 && t.fold.endsWith('s') && roster.familyIndex.has(t.fold.slice(0, -1)) && t.shape !== 'lower') {
      hit = { key: t.fold.slice(0, -1), fuzzy: false, ents: roster.familyIndex.get(t.fold.slice(0, -1))! };
    } else if (t.fold.length >= 5 && (t.shape === 'title' || t.shape === 'upper') && !COMMON_WORDS.has(t.fold) && !FIRST_NAMES.has(t.fold)) {
      const max = maxDistance(t.fold.length);
      let best: { key: string; d: number } | null = null;
      for (const k of famKeys) {
        if (Math.abs(k.length - t.fold.length) > max || k.length < 5) continue;
        const d = editDistanceLE(t.fold, k, max);
        if (d <= max && (!best || d < best.d)) best = { key: k, d };
      }
      if (best) hit = { key: best.key, fuzzy: true, ents: roster.familyIndex.get(best.key)! };
    }
    famCache.set(cacheKey, hit);
    return hit;
  };

  const givLookup = (t: Token): Hit | null => {
    const cacheKey = t.fold + '|' + t.shape;
    if (givCache.has(cacheKey)) return givCache.get(cacheKey)!;
    let hit: Hit | null = null;
    const exact = roster.givenIndex.get(t.fold);
    if (exact) hit = { key: t.fold, fuzzy: false, ents: exact };
    else if (t.fold.length >= 6 && (t.shape === 'title' || t.shape === 'upper') && !COMMON_WORDS.has(t.fold)) {
      const max = 1;
      for (const k of givKeys) {
        if (Math.abs(k.length - t.fold.length) > max || k.length < 6) continue;
        if (editDistanceLE(t.fold, k, max) <= max) {
          hit = { key: k, fuzzy: true, ents: roster.givenIndex.get(k)! };
          break;
        }
      }
    }
    givCache.set(cacheKey, hit);
    return hit;
  };

  const gapIsSpace = (a: Token, b: Token) => /^[ \t]+$/.test(text.slice(a.end, b.start));

  // Start index of the family name for an entity when its last token is at index i, or -1.
  const familyStart = (e: NameEntity, key: string, i: number): number => {
    for (const fam of [e.familyTokens, ...e.altFamilies]) {
      if (fam.length === 0 || fam[fam.length - 1] !== key) continue;
      let ok = true;
      for (let k = 1; k < fam.length; k++) {
        const ti = i - k;
        if (ti < 0 || tokens[ti].fold !== fam[fam.length - 1 - k]) {
          ok = false;
          break;
        }
      }
      if (ok) return i - (fam.length - 1);
    }
    return -1;
  };

  // Pass 1: family names, extended left and right into full names.
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    const t = tokens[i];
    const hit = famLookup(t);
    if (!hit) continue;
    const starts = new Map<NameEntity, number>();
    for (const e of hit.ents) {
      const s = familyStart(e, hit.key, i);
      if (s >= 0) starts.set(e, s);
    }
    if (starts.size === 0) continue;
    let ents = [...starts.keys()];
    let startIdx = Math.min(...starts.values());
    const familyLower = t.shape === 'lower';
    let hasGiven = false;
    let j = startIdx - 1;
    while (j >= 0 && gapIsSpace(tokens[j], tokens[j + 1]) && startIdx - j <= 4 && !used[j]) {
      const p = tokens[j];
      if (p.initial) {
        startIdx = j;
        j--;
        continue;
      }
      if (familyLower ? false : p.shape === 'lower') break;
      const matching = ents.filter((e) => e.givenForms.has(p.fold));
      if (matching.length > 0) {
        ents = matching;
        hasGiven = true;
        startIdx = j;
        j--;
        continue;
      }
      break;
    }
    // A client surname on its own in lowercase chat text ("did the hendricks transfer go out") still counts when it is a distinctive word.
    const lowerAlone = familyLower && !hasGiven;
    if (lowerAlone && !(t.fold.length >= 5 && !hit.fuzzy && !COMMON_WORDS.has(t.fold) && !FIRST_NAMES.has(t.fold))) continue;
    // "Bishop Capital Partners" or "Hunter Industries" is a firm, not the client with that surname.
    if (!hasGiven && tokens[i + 1] && gapIsSpace(t, tokens[i + 1]) && isFirmWord(tokens[i + 1].fold) && !roster.orgIndex.has(t.fold)) continue;
    let endIdx = i;
    // Reversed form: Smith, Robert J.
    if (!hasGiven && i + 1 < tokens.length && /^,[ \t]+$/.test(text.slice(t.end, tokens[i + 1].start))) {
      const nx = tokens[i + 1];
      const matching = ents.filter((e) => e.givenForms.has(nx.fold));
      if (matching.length > 0 && nx.shape !== 'lower') {
        ents = matching;
        hasGiven = true;
        endIdx = i + 1;
        if (i + 2 < tokens.length && tokens[i + 2].initial && gapIsSpace(nx, tokens[i + 2])) endIdx = i + 2;
      }
    }
    // Suffix: Jr., III
    if (endIdx + 1 < tokens.length) {
      const nx = tokens[endIdx + 1];
      if (isSuffixWord(nx.fold) && /^,?[ \t]*$/.test(text.slice(tokens[endIdx].end, nx.start))) {
        endIdx += 1;
        if (text[tokens[endIdx].end] === '.') {
          // include the period
        }
      }
    }
    const start = tokens[startIdx].start;
    let end = tokens[endIdx].end;
    if (isSuffixWord(tokens[endIdx].fold) && text[end] === '.') end += 1;
    for (let k = startIdx; k <= endIdx; k++) used[k] = true;
    const key = ents.length === 1 ? ents[0].id : hasGiven ? ents[0].id : `fam:${hit.key}`;
    const exactName = !hit.fuzzy;
    out.push({
      start,
      end,
      type: 'NAME',
      source: 'roster',
      confidence: hasGiven ? (exactName ? 0.97 : 0.82) : exactName ? (lowerAlone ? 0.7 : 0.86) : 0.62,
      entityKey: key,
      form: hasGiven ? 'full' : 'last',
      reason: hasGiven ? `Roster name: ${ents[0].display}` : `Surname matches roster${hit.fuzzy ? ' (spelling differs)' : ''}: ${ents[0].display}`,
    });

    // "Robert and Mary Smith": the first given name before "and".
    if (hasGiven) {
      const before = text.slice(Math.max(0, start - 40), start);
      const m = /([\p{L}][\p{L}'’-]*)\s+(?:and|&)\s+$/u.exec(before);
      if (m) {
        const word = m[1];
        const wStart = start - 40 > 0 ? start - 40 + m.index : m.index;
        const f = fold(word);
        const cands = (roster.givenIndex.get(f) ?? []).filter((e) => starts.has(e) || e.familyTokens[e.familyTokens.length - 1] === hit.key);
        if (cands.length > 0 && !/^[a-z]/.test(word)) {
          const idx = tokens.findIndex((tk) => tk.start === wStart);
          if (idx >= 0 && used[idx]) continue;
          if (idx >= 0) used[idx] = true;
          out.push({ start: wStart, end: wStart + word.length, type: 'NAME', source: 'roster', confidence: 0.9, entityKey: cands[0].id, form: 'full', reason: `Roster name: ${cands[0].display}` });
        }
      }
    }
  }

  // Pass 2: first names on their own.
  if (opts.firstNamesAlone) {
    for (let i = 0; i < tokens.length; i++) {
      if (used[i]) continue;
      const t = tokens[i];
      const lowerOk = t.shape === 'lower' && t.fold.length >= 4 && !COMMON_WORDS.has(t.fold);
      if (t.shape !== 'title' && t.shape !== 'upper' && !lowerOk) continue;
      if (t.initial) continue;
      const hit = givLookup(t);
      if (!hit) continue;
      const prev = tokens[i - 1];
      const salutation = !!prev && ['dear', 'hi', 'hello', 'hey', 'mr', 'mrs', 'ms', 'dr'].includes(prev.fold) && gapIsSpace(prev, t);
      if (COMMON_WORDS.has(t.fold) && !salutation && !t.possessive) continue;
      const nx = tokens[i + 1];
      // A first name followed by an unknown surname is a different person: mask the whole name.
      if (
        nx &&
        gapIsSpace(t, nx) &&
        (nx.shape === 'title' || nx.shape === 'upper') &&
        !nx.initial &&
        !COMMON_WORDS.has(nx.fold) &&
        !isOrgWord(nx.fold) &&
        !isTitleWord(nx.fold) &&
        !roster.familyIndex.has(nx.fold) &&
        !used[i + 1]
      ) {
        used[i] = used[i + 1] = true;
        out.push({
          start: t.start,
          end: nx.end,
          type: 'NAME',
          source: 'roster',
          confidence: 0.7,
          entityKey: `text:${t.fold} ${nx.fold}`,
          form: 'full',
          reason: 'First name matches roster, surname does not',
        });
        continue;
      }
      used[i] = true;
      out.push({
        start: t.start,
        end: t.end,
        type: 'NAME',
        source: 'roster',
        confidence: hit.fuzzy ? 0.6 : 0.78,
        entityKey: hit.ents.length === 1 ? hit.ents[0].id : `given:${hit.key}`,
        form: 'first',
        reason: `First name matches roster: ${hit.ents[0].display}${hit.ents.length > 1 ? ' (and others)' : ''}`,
      });
    }
  }

  // Pass 3: organisations and trusts, matched token by token.
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    const ents = roster.orgIndex.get(tokens[i].fold);
    if (!ents) continue;
    for (const e of ents) {
      const seq = e.orgTokens[0] === 'the' ? e.orgTokens.slice(1) : e.orgTokens;
      if (i + seq.length > tokens.length) continue;
      let ok = true;
      for (let k = 0; k < seq.length; k++) {
        const tk = tokens[i + k];
        if (k > 0 && !gapIsSpace(tokens[i + k - 1], tk)) {
          ok = false;
          break;
        }
        if (tk.fold === seq[k]) continue;
        if (seq[k].length >= 5 && editDistanceLE(tk.fold, seq[k], 1) <= 1) continue;
        ok = false;
        break;
      }
      if (!ok) continue;
      for (let k = 0; k < seq.length; k++) used[i + k] = true;
      out.push({
        start: tokens[i].start,
        end: tokens[i + seq.length - 1].end,
        type: e.type,
        source: 'roster',
        confidence: 0.95,
        entityKey: e.id,
        reason: `Roster entity: ${e.display}`,
      });
      break;
    }
  }
}
