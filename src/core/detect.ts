import { DEFAULT_ALLOWLIST } from './lexicon.js';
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
function allowRanges(text: string, ctx: DetectContext): Array<{ a: number; b: number; len: number }> {
  const lower = text.toLowerCase();
  const out: Array<{ a: number; b: number; len: number }> = [];
  for (const phrase of ctx.allowlist) {
    if (!phrase || phrase.length < 3) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(phrase).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'gu');
    for (const m of lower.matchAll(re)) out.push({ a: m.index!, b: m.index! + m[0].length, len: phrase.length });
  }
  return out;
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

export async function detect(text: string, opts: DetectOptions = {}): Promise<Span[]> {
  const threshold = opts.threshold ?? (opts.strict ? 0.3 : 0.5);
  const ctx: DetectContext = { allowlist: new Set([...DEFAULT_ALLOWLIST, ...(opts.allowlist ?? [])].map((p) => fold(p).replace(/\s+/g, ' ').trim())) };
  const spans: Span[] = [];
  if (opts.roster) spans.push(...detectRoster(text, opts.roster, { firstNamesAlone: opts.firstNamesAlone ?? true, idsOnly: opts.idsOnly }));
  spans.push(...detectPatterns(text, { strict: opts.strict, maskAllDates: opts.maskAllDates }));
  if (!opts.idsOnly && opts.guessNames !== false) spans.push(...detectNames(text, { strict: opts.strict }));
  if (opts.customPatterns?.length) spans.push(...detectCustom(text, opts.customPatterns));
  const modelSpans: Span[] = [];
  let nameModelRan = false;
  for (const d of opts.detectors ?? []) {
    if (d.guessesNames && (opts.idsOnly || opts.guessNames === false)) continue;
    const found = await d.detect(text, ctx);
    if (d.guessesNames) nameModelRan = true;
    modelSpans.push(...found.filter((s) => s.source === 'model'));
    spans.push(...found);
  }
  if (nameModelRan && opts.roster) adoptRosterIdentity(text, spans, opts.roster, opts.firstNamesAlone ?? true);
  if (nameModelRan) {
    // A shape rule guess ("Two capitalised words after a word that introduces a person") is only trusted without the
    // model's agreement in strict mode. Standard mode asks the model, which keeps "to Internal Revenue Service" unmasked.
    for (const s of spans) {
      if (s.weak && !modelSpans.some((m) => s.start < m.end && m.start < s.end)) s.confidence = Math.max(0, s.confidence - 0.2);
    }
  }
  const kept = spans.filter((s) => s.confidence >= threshold);
  const allowed = applyAllowlist(text, kept, ctx, opts.roster?.allow ?? []);
  return resolveOverlaps(allowed);
}
