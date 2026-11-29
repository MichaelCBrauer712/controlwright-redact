import { detect } from './detect.js';
import { COMMON_WORDS, isOrgWord } from './lexicon.js';
import { maskText } from './mask.js';
import { digitsOnly, fold, tokenize } from './normalize.js';
import type { ColumnRule, DetectOptions, EntityType, Span } from './types.js';
import { TOKEN_PATTERN, type Vault } from './vault.js';

export type ColumnAction = 'mask' | 'keep' | 'scan';

export interface ColumnPlan {
  index: number;
  header: string;
  action: ColumnAction;
  type?: EntityType;
  reason: string;
  sample: string[];
}

export interface TablePlan {
  /** Zero based row index of the header row, or -1 when none was found. */
  headerRow: number;
  columns: ColumnPlan[];
}

export interface TableReport {
  cellsMasked: number;
  cellsScanned: number;
  cellsChanged: number;
  counts: Partial<Record<EntityType, number>>;
  /** Columns marked keep or scan where something was still found, worth a human look. */
  notes: string[];
}

const MASK_RULES: Array<{ re: RegExp; type: EntityType; why: string }> = [
  { re: /\b(?:account|acct|a c)\s*(?:number|num|no|id|#)\b|\baccount\s*#|\bacct\s*#/, type: 'ACCOUNT', why: 'Account number column' },
  { re: /\b(?:ssn|social security|social sec|taxpayer id|tax id|tin)\b/, type: 'SSN', why: 'Social Security or tax ID column' },
  { re: /\b(?:ein|employer id)\b/, type: 'EIN', why: 'Employer ID column' },
  { re: /\be ?mail\b/, type: 'EMAIL', why: 'Email column' },
  { re: /\b(?:phone|cell|mobile|telephone|fax)\b/, type: 'PHONE', why: 'Phone column' },
  { re: /\b(?:dob|birth|born)\b/, type: 'DOB', why: 'Date of birth column' },
  { re: /\b(?:routing|aba)\b/, type: 'ROUTING', why: 'Routing number column' },
  { re: /\b(?:address|addr|street|city|zip|postal)\b/, type: 'ADDRESS', why: 'Address column' },
  {
    re: /\b(?:client|household|owner|holder|registration|registered|beneficiary|trustee|grantor|joint|primary|co owner|account name|account title|full name|first name|last name|given name|surname|taxpayer name|investor)\b/,
    type: 'NAME',
    why: 'Client name column',
  },
];

const KEEP_RE =
  /\b(?:symbol|ticker|cusip|isin|sedol|security|description|asset|sector|industry|quantity|qty|shares|units|price|value|amount|cost|basis|gain|loss|yield|percent|pct|weight|allocation|balance|market|acquired|trade|settle|currency|fee|rate|return|dividend|income|interest|term|maturity|coupon|rating|exchange|type|class|strategy|model|status|custodian|source|category|benchmark|fund|product|ytd|mtd|quote|lot|term|holding|position)\b|%/;

const AMOUNT_RE = /^[\s$€£(+-]*[\d,]*\.?\d+[)%\s]*$/;

export function classifyHeader(header: string, extra: ColumnRule[] = []): { action: ColumnAction | 'ambiguous'; type?: EntityType; reason: string } {
  const h = fold(header).replace(/[^a-z0-9#%]+/g, ' ').trim();
  if (!h) return { action: 'scan', reason: 'No header' };
  for (const r of extra) {
    try {
      if (new RegExp(r.re).test(h)) return { action: 'mask', type: r.type, reason: r.why };
    } catch {
      /* a bad rule in a rules file is skipped */
    }
  }
  for (const r of MASK_RULES) if (r.re.test(h)) return { action: 'mask', type: r.type, reason: r.why };
  if (h === 'account' || h === 'acct' || h === 'a c') return { action: 'ambiguous', type: 'ACCOUNT', reason: 'Account column, checking the values' };
  if (h === 'name' || h === 'names') return { action: 'ambiguous', type: 'NAME', reason: 'Name column, checking the values' };
  if (KEEP_RE.test(h)) return { action: 'keep', reason: 'Looks like securities or numeric data' };
  return { action: 'scan', reason: 'Unknown column, scanning each cell' };
}

function nonEmpty(row: string[]): number {
  return row.filter((c) => c.trim() !== '').length;
}

export function detectHeaderRow(rows: string[][]): number {
  const limit = Math.min(rows.length - 1, 25);
  let maxCols = 0;
  for (let i = 0; i <= Math.min(rows.length - 1, 40); i++) maxCols = Math.max(maxCols, nonEmpty(rows[i]));
  for (let i = 0; i < limit; i++) {
    const row = rows[i];
    const n = nonEmpty(row);
    if (n < 2 || n < 0.6 * maxCols) continue;
    const textual = row.filter((c) => c.trim() && !AMOUNT_RE.test(c.trim())).length;
    if (textual / n < 0.8) continue;
    if (nonEmpty(rows[i + 1] ?? []) < 2) continue;
    return i;
  }
  return -1;
}

function withoutNameGuessers(opts: DetectOptions) {
  return (opts.detectors ?? []).filter((d) => !d.guessesNames);
}

export async function planTable(rows: string[][], opts: DetectOptions = {}): Promise<TablePlan> {
  const headerRow = detectHeaderRow(rows);
  if (headerRow < 0) return { headerRow, columns: [] };
  const header = rows[headerRow];
  const data = rows.slice(headerRow + 1);
  const columns: ColumnPlan[] = [];
  for (let c = 0; c < header.length; c++) {
    const sample = data.slice(0, 40).map((r) => (r[c] ?? '').trim()).filter(Boolean);
    const cls = classifyHeader(header[c] ?? '', opts.columnRules);
    let action: ColumnAction;
    let type = cls.type;
    let reason = cls.reason;
    if (cls.action === 'ambiguous') {
      if (cls.type === 'ACCOUNT') {
        const idLike = sample.filter((v) => /\d/.test(v) && v.replace(/[^A-Za-z0-9]/g, '').length >= 5).length;
        if (sample.length && idLike / sample.length >= 0.6) {
          action = 'mask';
          reason = 'Account column, values look like account numbers';
        } else {
          action = 'scan';
          type = undefined;
          reason = 'Account column, values do not look like numbers, scanning';
        }
      } else {
        let hits = 0;
        for (const v of sample.slice(0, 25)) {
          const spans = await detect(v, { ...opts, guessNames: true, detectors: withoutNameGuessers(opts) });
          const covered = spans.filter((s) => s.type === 'NAME' || s.type === 'TRUST').reduce((a, s) => a + (s.end - s.start), 0);
          if (covered >= 0.7 * v.length) hits++;
        }
        const tested = Math.min(sample.length, 25);
        if (tested && hits / tested >= 0.3) {
          action = 'mask';
          reason = 'Name column, values look like people or trusts';
        } else {
          action = 'scan';
          type = undefined;
          reason = 'Name column, values look like something else, scanning';
        }
      }
    } else {
      action = cls.action;
    }
    columns.push({ index: c, header: header[c] ?? '', action, type, reason, sample: sample.slice(0, 3) });
  }
  return { headerRow, columns };
}

export function normalizeKey(type: EntityType, value: string): string {
  switch (type) {
    case 'ACCOUNT':
    case 'SSN':
    case 'EIN':
    case 'ROUTING':
    case 'CARD':
      return `${type}:${digitsOnly(value) || fold(value)}`;
    case 'PHONE': {
      const d = digitsOnly(value);
      return `PHONE:${d.length >= 10 ? d.slice(-10) : d || fold(value)}`;
    }
    case 'EMAIL':
      return `EMAIL:${value.trim().toLowerCase()}`;
    default:
      return `${type}:${fold(value).replace(/\s+/g, ' ').trim()}`;
  }
}

const NAME_FILLER = new Set(['and', 'jt', 'ten', 'tod', 'ira', 'roth', 'rollover', 'trust', 'trustee', 'ttee', 'fbo', 'for', 'the', 'of', 'dtd', 'u', 'a', 'sep', 'inherited', 'beneficiary', 'bene', 'custodian', 'cust', 'ucma', 'utma', 'estate', 'c', 'o']);

export async function maskNameCell(cell: string, vault: Vault, opts: DetectOptions): Promise<{ text: string; spans: Span[] }> {
  // A name column is masked whole, so the slower name model adds nothing here.
  const res = await maskText(cell, vault, { ...opts, guessNames: true, detectors: withoutNameGuessers(opts) });
  // Mask any remaining capitalised words: in a name column they are almost certainly part of a name.
  let text = res.text;
  const placeholder = new RegExp(TOKEN_PATTERN, 'g');
  const blank = text.replace(placeholder, (m) => '\u0000'.repeat(m.length));
  const toks = tokenize(blank).filter((t) => !NAME_FILLER.has(t.fold) && !COMMON_WORDS.has(t.fold) && !isOrgWord(t.fold));
  if (toks.length) {
    let i = toks.length - 1;
    while (i >= 0) {
      let j = i;
      while (j - 1 >= 0 && /^[ \t.,&-]*$/.test(blank.slice(toks[j - 1].end, toks[j].start))) j--;
      const start = toks[j].start;
      const end = toks[i].end;
      const surface = text.slice(start, end);
      const token = vault.tokenFor({ type: 'NAME', entityKey: `text:${fold(surface).replace(/\s+/g, ' ')}`, form: 'full' }, surface);
      text = text.slice(0, start) + token + text.slice(end);
      i = j - 1;
    }
  }
  return { text, spans: res.spans };
}

export async function maskTable(
  rows: string[][],
  plan: TablePlan,
  vault: Vault,
  opts: DetectOptions = {},
  isNumber?: boolean[][],
): Promise<{ rows: string[][]; report: TableReport }> {
  const report: TableReport = { cellsMasked: 0, cellsScanned: 0, cellsChanged: 0, counts: {}, notes: [] };
  const cache = new Map<string, string>();
  const noteCount = new Map<number, number>();
  const bump = (type: EntityType, n = 1) => {
    report.counts[type] = (report.counts[type] ?? 0) + n;
  };
  const colByIndex = new Map(plan.columns.map((c) => [c.index, c]));
  const out: string[][] = [];

  let lastPause = Date.now();
  for (let r = 0; r < rows.length; r++) {
    // Long tables with a name model take a while, so let the page breathe and report how far along it is.
    if (Date.now() - lastPause > 50) {
      opts.onProgress?.(r, rows.length);
      await new Promise<void>((res) => setTimeout(res, 0));
      lastPause = Date.now();
    }
    const row = rows[r];
    const newRow: string[] = [];
    for (let c = 0; c < row.length; c++) {
      const cell = row[c] ?? '';
      if (!cell.trim()) {
        newRow.push(cell);
        continue;
      }
      const typedNumber = isNumber?.[r]?.[c] === true;
      const isHeader = r === plan.headerRow;
      const col = r > plan.headerRow && plan.headerRow >= 0 ? colByIndex.get(c) : undefined;
      let action: ColumnAction = col?.action ?? 'scan';
      if (isHeader) {
        newRow.push(cell);
        continue;
      }
      if (typedNumber && action !== 'mask' && !(Number.isInteger(Number(cell)) && /^\d{8,12}$/.test(cell.trim()))) {
        newRow.push(cell);
        continue;
      }
      const cacheKey = `${action}|${col?.type ?? ''}|${cell}`;
      let result = cache.get(cacheKey);
      if (result === undefined) {
        if (action === 'mask' && col) {
          if (col.type === 'NAME' || col.type === 'TRUST') {
            const m = await maskNameCell(cell, vault, opts);
            result = m.text;
            bump('NAME', Math.max(1, m.spans.length));
          } else {
            const type = col.type ?? 'CUSTOM';
            result = vault.tokenFor({ type, entityKey: normalizeKey(type, cell) }, cell);
            bump(type);
          }
        } else {
          const guess = action === 'scan';
          const m = await maskText(cell, vault, { ...opts, guessNames: guess && opts.guessNames !== false });
          result = m.text;
          for (const [t, n] of Object.entries(m.counts)) bump(t as EntityType, n as number);
          if (m.spans.length && col) noteCount.set(col.index, (noteCount.get(col.index) ?? 0) + m.spans.length);
        }
        cache.set(cacheKey, result);
      }
      if (action === 'mask') report.cellsMasked++;
      else report.cellsScanned++;
      if (result !== cell) report.cellsChanged++;
      newRow.push(result);
    }
    out.push(newRow);
  }
  for (const [idx, n] of noteCount) {
    const col = colByIndex.get(idx)!;
    if (col.action === 'keep') report.notes.push(`Column "${col.header}" is marked keep but ${n} value(s) in it were still masked. Check that nothing important was changed.`);
    else if (col.action === 'scan') report.notes.push(`Column "${col.header}" was scanned and ${n} value(s) were masked. If this column should always be masked, set it to mask.`);
  }
  return { rows: out, report };
}
