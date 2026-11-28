import { DEFAULT_ALLOWLIST } from './lexicon.js';
import { detectNames } from './names.js';
import { fold } from './normalize.js';
import { detectCustom, detectPatterns } from './patterns.js';
import { detectRoster } from './rosterMatch.js';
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

export async function detect(text: string, opts: DetectOptions = {}): Promise<Span[]> {
  const threshold = opts.threshold ?? (opts.strict ? 0.3 : 0.5);
  const ctx: DetectContext = { allowlist: new Set([...DEFAULT_ALLOWLIST, ...(opts.allowlist ?? [])].map((p) => fold(p).replace(/\s+/g, ' ').trim())) };
  const spans: Span[] = [];
  if (opts.roster) spans.push(...detectRoster(text, opts.roster, { firstNamesAlone: opts.firstNamesAlone ?? true, idsOnly: opts.idsOnly }));
  spans.push(...detectPatterns(text, { strict: opts.strict, maskAllDates: opts.maskAllDates }));
  if (!opts.idsOnly && opts.guessNames !== false) spans.push(...detectNames(text, { strict: opts.strict }));
  if (opts.customPatterns?.length) spans.push(...detectCustom(text, opts.customPatterns));
  for (const d of opts.detectors ?? []) spans.push(...(await d.detect(text, ctx)));
  const kept = spans.filter((s) => s.confidence >= threshold);
  const allowed = applyAllowlist(text, kept, ctx, opts.roster?.allow ?? []);
  return resolveOverlaps(allowed);
}
