import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { classifyHeader, detectHeaderRow } from '../src/core/columns.js';
import { parseCsv, stringifyCsv } from '../src/core/csv.js';
import { Session } from '../src/core/index.js';

const CSV = `Custodian Export,,,,
Generated 11/12/2026,,,,
,,,,
Account Name,Account Number,Symbol,Quantity,Market Value
"Smith, Robert J. & Mary",1234-5678,AAPL,100,"$18,250.00"
Linda Hargrove-Cole IRA,9988-7766,MSFT,50,"$21,500.00"
The Smith Family Revocable Trust,5555-1212,VTI,200,"$52,400.00"
Unknown Person Rollover,4444-3333,BND,75,"$5,400.00"
`;

describe('csv', () => {
  it('round trips quotes, delimiters and newlines', () => {
    const t = parseCsv(CSV);
    expect(t.rows[4][0]).toBe('Smith, Robert J. & Mary');
    const back = stringifyCsv(t.rows, t);
    expect(parseCsv(back).rows).toEqual(t.rows);
  });
  it('detects semicolon and tab delimiters', () => {
    expect(parseCsv('a;b;c\n1;2;3\n').delimiter).toBe(';');
    expect(parseCsv('a\tb\tc\n1\t2\t3\n').delimiter).toBe('\t');
  });
});

describe('column classification', () => {
  it('classifies common headers', () => {
    expect(classifyHeader('Account Number').action).toBe('mask');
    expect(classifyHeader('SSN/TIN').type).toBe('SSN');
    expect(classifyHeader('Email Address').type).toBe('EMAIL');
    expect(classifyHeader('Market Value').action).toBe('keep');
    expect(classifyHeader('Symbol').action).toBe('keep');
    expect(classifyHeader('Notes').action).toBe('scan');
    expect(classifyHeader('Client Name').type).toBe('NAME');
  });
  it('finds the header row below a preamble', () => {
    const t = parseCsv(CSV);
    expect(detectHeaderRow(t.rows)).toBe(3);
  });
});

describe('csv masking', () => {
  it('masks the name and account columns, keeps securities data, scans the preamble', async () => {
    const s = new Session();
    s.setRoster('Robert J. Smith\nMary Smith\nLinda Hargrove-Cole\nThe Smith Family Revocable Trust');
    const r = await s.scrubCsv(CSV);
    expect(r.text).not.toMatch(/Smith|Hargrove|Linda|Robert|Unknown Person|1234-5678|9988-7766|5555-1212|4444-3333/);
    expect(r.text).toContain('AAPL');
    expect(r.text).toContain('$18,250.00');
    expect(r.text).toContain('Custodian Export');
    const rows = parseCsv(r.text).rows;
    expect(rows.length).toBe(parseCsv(CSV).rows.length);
    // the same account always gets the same token
    const again = await s.scrubCsv(CSV);
    expect(again.text).toBe(r.text);
  });
  it('restores a masked table exactly for non name columns', async () => {
    const s = new Session();
    const r = await s.scrubCsv(CSV);
    const back = s.restore(r.text).text;
    expect(back).toContain('1234-5678');
    expect(back).toContain('9988-7766');
  });
});

describe('xlsx masking', () => {
  it('masks cells, sheet names and document properties and keeps numbers', async () => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Dana Reyes';
    wb.company = 'Reyes Wealth';
    const ws = wb.addWorksheet('Robert Smith Holdings');
    ws.addRow(['Account Name', 'Account Number', 'Symbol', 'Quantity', 'Market Value']);
    ws.addRow(['Robert J. Smith', '1234-5678', 'AAPL', 100, 18250.5]);
    ws.addRow(['Mary Smith', '9988-7766', 'MSFT', 50, 21500]);
    const buf = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);

    const s = new Session();
    s.setRoster('Robert J. Smith\nMary Smith');
    const out = await s.scrubXlsx(buf);

    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(out.buffer as unknown as ArrayBuffer);
    const ws2 = wb2.worksheets[0];
    const all = JSON.stringify(ws2.getSheetValues());
    expect(all).not.toMatch(/Smith|Robert|Mary|1234-5678|9988-7766/);
    expect(all).toContain('AAPL');
    expect(ws2.getCell('D2').value).toBe(100);
    expect(ws2.getCell('E2').value).toBe(18250.5);
    expect(ws2.name).not.toMatch(/Smith|Robert/);
    expect(wb2.creator).not.toMatch(/Reyes|Dana/);
    expect(wb2.company ?? '').not.toMatch(/Reyes/);

    // The zip is compressed, so open every part and search the real XML for the originals.
    const zip = await JSZip.loadAsync(out.buffer);
    let xml = '';
    for (const name of Object.keys(zip.files)) if (!zip.files[name].dir) xml += await zip.files[name].async('string');
    expect(xml.length).toBeGreaterThan(500);
    for (const needle of ['Smith', 'Robert', 'Reyes', '1234-5678', '9988-7766']) expect(xml.includes(needle), needle).toBe(false);
  });
});
