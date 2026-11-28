export interface CsvTable {
  rows: string[][];
  delimiter: string;
  newline: string;
  bom: boolean;
  trailingNewline: boolean;
}

function detectDelimiter(text: string): string {
  const candidates = [',', '\t', ';', '|'];
  const sample = text.split(/\r?\n/).slice(0, 8);
  let best = ',';
  let bestScore = -1;
  for (const d of candidates) {
    let total = 0;
    let consistent = 0;
    let first = -1;
    for (const line of sample) {
      if (!line.trim()) continue;
      let inQ = false;
      let n = 0;
      for (const ch of line) {
        if (ch === '"') inQ = !inQ;
        else if (ch === d && !inQ) n++;
      }
      total += n;
      if (first < 0) first = n;
      if (n === first && n > 0) consistent++;
    }
    const score = consistent * 100 + total;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

export function parseCsv(input: string, delimiter?: string): CsvTable {
  let text = input;
  const bom = text.charCodeAt(0) === 0xfeff;
  if (bom) text = text.slice(1);
  const newline = /\r\n/.test(text) ? '\r\n' : /\r(?!\n)/.test(text) && !/\n/.test(text) ? '\r' : '\n';
  const d = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  let i = 0;
  const n = text.length;
  let sawAny = false;
  while (i < n) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQ = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === '') {
      inQ = true;
      sawAny = true;
      i++;
      continue;
    }
    if (ch === d) {
      row.push(field);
      field = '';
      sawAny = true;
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      sawAny = false;
      i++;
      continue;
    }
    field += ch;
    sawAny = true;
    i++;
  }
  const trailingNewline = !sawAny && field === '' && row.length === 0 && n > 0;
  if (sawAny || field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { rows, delimiter: d, newline, bom, trailingNewline };
}

function quote(field: string, d: string): string {
  if (field.includes('"') || field.includes(d) || /[\r\n]/.test(field) || /^\s|\s$/.test(field)) {
    return '"' + field.replace(/"/g, '""') + '"';
  }
  return field;
}

export function stringifyCsv(
  rows: string[][],
  opts: { delimiter?: string; newline?: string; bom?: boolean; trailingNewline?: boolean } = {},
): string {
  const d = opts.delimiter ?? ',';
  const nl = opts.newline ?? '\n';
  const body = rows.map((r) => r.map((f) => quote(f, d)).join(d)).join(nl);
  return (opts.bom ? '﻿' : '') + body + (opts.trailingNewline ? nl : '');
}
