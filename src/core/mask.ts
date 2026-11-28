import { detect } from './detect.js';
import { fold } from './normalize.js';
import type { DetectOptions, EntityType, MaskResult, Span } from './types.js';
import type { Vault } from './vault.js';

export interface Overrides {
  /** Surface text the user chose to leave visible. Matched case insensitively. */
  keep?: string[];
  /** Text the user chose to mask, with the type to use. Every occurrence is masked. */
  mask?: Array<{ text: string; type: EntityType }>;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function manualSpans(text: string, mask: NonNullable<Overrides['mask']>): Span[] {
  const out: Span[] = [];
  for (const m of mask) {
    const needle = m.text.trim();
    if (!needle) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(needle).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
    for (const hit of text.matchAll(re)) {
      out.push({
        start: hit.index!,
        end: hit.index! + hit[0].length,
        type: m.type,
        source: 'manual',
        confidence: 1,
        entityKey: `${m.type}:manual:${fold(needle)}`,
        reason: 'Added by you',
      });
    }
  }
  return out;
}

/** Detect, apply the user's overrides, and swap spans for tokens from the vault. */
export async function maskText(text: string, vault: Vault, opts: DetectOptions = {}, overrides: Overrides = {}): Promise<MaskResult> {
  let spans = await detect(text, opts);
  if (overrides.keep?.length) {
    const keep = new Set(overrides.keep.map((k) => fold(k).replace(/\s+/g, ' ').trim()));
    spans = spans.filter((s) => !keep.has(fold(text.slice(s.start, s.end)).replace(/\s+/g, ' ').trim()));
  }
  if (overrides.mask?.length) {
    const manual = manualSpans(text, overrides.mask);
    spans = spans.filter((s) => !manual.some((m) => s.start < m.end && s.end > m.start));
    spans = [...spans, ...manual].sort((a, b) => a.start - b.start);
  }
  return applySpans(text, spans, vault);
}

export function applySpans(text: string, spans: Span[], vault: Vault): MaskResult {
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let out = '';
  let pos = 0;
  const counts: Partial<Record<EntityType, number>> = {};
  const used: MaskResult['spans'] = [];
  for (const s of sorted) {
    if (s.start < pos) continue;
    const original = text.slice(s.start, s.end);
    const token = vault.tokenFor(s, original);
    out += text.slice(pos, s.start) + token;
    pos = s.end;
    counts[s.type] = (counts[s.type] ?? 0) + 1;
    used.push({ ...s, token, original });
  }
  out += text.slice(pos);
  return { text: out, spans: used, counts };
}
