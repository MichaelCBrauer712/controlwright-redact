import ExcelJS from 'exceljs';
import { maskTable, planTable, type TablePlan, type TableReport } from './columns.js';
import { maskText } from './mask.js';
import type { DetectOptions } from './types.js';
import type { Vault } from './vault.js';

export interface SheetPlan {
  name: string;
  plan: TablePlan;
}

export interface SheetResult extends SheetPlan {
  report: TableReport;
}

function cellText(v: ExcelJS.CellValue): { text: string; numeric: boolean } {
  if (v === null || v === undefined) return { text: '', numeric: false };
  if (typeof v === 'string') return { text: v, numeric: false };
  if (typeof v === 'number') return { text: String(v), numeric: true };
  if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', numeric: true };
  if (v instanceof Date) return { text: v.toISOString().slice(0, 10), numeric: true };
  const o = v as unknown as Record<string, unknown>;
  if ('richText' in o && Array.isArray(o.richText)) return { text: (o.richText as Array<{ text: string }>).map((r) => r.text).join(''), numeric: false };
  if ('formula' in o || 'sharedFormula' in o) {
    const res = o.result as ExcelJS.CellValue | undefined;
    if (res === undefined || res === null) return { text: '', numeric: false };
    return cellText(res);
  }
  if ('text' in o && typeof o.text === 'string') return { text: o.text, numeric: false };
  if ('error' in o) return { text: String(o.error), numeric: false };
  return { text: '', numeric: false };
}

interface Grid {
  rows: string[][];
  numeric: boolean[][];
}

function readSheet(ws: ExcelJS.Worksheet): Grid {
  const rows: string[][] = [];
  const numeric: boolean[][] = [];
  const cols = ws.columnCount;
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const out: string[] = [];
    const num: boolean[] = [];
    for (let c = 1; c <= cols; c++) {
      const { text, numeric: n } = cellText(row.getCell(c).value);
      out.push(text);
      num.push(n);
    }
    rows.push(out);
    numeric.push(num);
  }
  return { rows, numeric };
}

export async function planXlsx(data: ArrayBuffer | Uint8Array, opts: DetectOptions = {}): Promise<SheetPlan[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data as ArrayBuffer);
  const out: SheetPlan[] = [];
  for (const ws of wb.worksheets) {
    const grid = readSheet(ws);
    out.push({ name: ws.name, plan: await planTable(grid.rows, opts) });
  }
  return out;
}

function safeSheetName(s: string): string {
  return s.replace(/[[\]:*?/\\]/g, '').slice(0, 31) || 'Sheet';
}

/**
 * Mask every sheet in an .xlsx file and return the new file.
 * Cells that change are written back as plain text. Document properties, notes,
 * sheet names and headers and footers are scrubbed too.
 */
export async function maskXlsx(
  data: ArrayBuffer | Uint8Array,
  vault: Vault,
  opts: DetectOptions = {},
  plans?: SheetPlan[],
): Promise<{ buffer: Uint8Array<ArrayBuffer>; sheets: SheetResult[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data as ArrayBuffer);
  const results: SheetResult[] = [];
  const usedNames = new Set<string>();
  for (const ws of wb.worksheets) {
    const grid = readSheet(ws);
    const plan = plans?.find((p) => p.name === ws.name)?.plan ?? (await planTable(grid.rows, opts));
    const { rows, report } = await maskTable(grid.rows, plan, vault, opts, grid.numeric);
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        if (rows[r][c] !== grid.rows[r][c]) ws.getRow(r + 1).getCell(c + 1).value = rows[r][c];
      }
    }
    // Hyperlinks, notes, headers and footers can hold names and addresses too.
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      for (let c = 1; c <= ws.columnCount; c++) {
        const cell = row.getCell(c);
        const v = cell.value as unknown as Record<string, unknown> | null;
        if (v && typeof v === 'object' && typeof v.hyperlink === 'string') {
          const link = (await maskText(String(v.hyperlink).replace(/^mailto:/i, ''), vault, { ...opts, guessNames: false })).text;
          if (link !== String(v.hyperlink).replace(/^mailto:/i, '')) cell.value = typeof v.text === 'string' ? v.text : '';
        }
        const note = cell.note as unknown;
        if (note) {
          const noteText = typeof note === 'string' ? note : Array.isArray((note as { texts?: unknown }).texts) ? ((note as { texts: Array<{ text: string }> }).texts.map((t) => t.text).join('')) : '';
          if (noteText) cell.note = (await maskText(noteText, vault, opts)).text;
        }
      }
    }
    const hf = ws.headerFooter as unknown as Record<string, string | undefined>;
    for (const k of ['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter']) {
      if (hf && typeof hf[k] === 'string' && hf[k]) hf[k] = (await maskText(hf[k]!, vault, opts)).text;
    }
    const newName = safeSheetName((await maskText(ws.name, vault, opts)).text);
    if (newName !== ws.name) {
      let candidate = newName;
      let i = 2;
      while (usedNames.has(candidate.toLowerCase())) candidate = `${newName.slice(0, 28)}_${i++}`;
      ws.name = candidate;
    }
    usedNames.add(ws.name.toLowerCase());
    results.push({ name: ws.name, plan, report });
  }
  const props = wb as unknown as Record<string, unknown>;
  for (const k of ['creator', 'lastModifiedBy', 'company', 'manager', 'title', 'subject', 'keywords', 'description', 'category']) props[k] = '';
  const buf = await wb.xlsx.writeBuffer();
  return { buffer: new Uint8Array(buf as ArrayBuffer), sheets: results };
}
