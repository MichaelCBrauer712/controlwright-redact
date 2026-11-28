import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';
import { extractPdf, PdfError } from '../src/pdf/extract.js';
import { LimitError } from '../src/license/license.js';
import { makePdf } from './helpers/make-files.js';

describe('pdf files', () => {
  it('reads text from every page in order', async () => {
    const pdf = makePdf([['First page line one.', 'First page line two.'], ['Second page starts here.']]);
    const r = await extractPdf(pdf);
    expect(r.pages).toBe(2);
    expect(r.text.indexOf('First page line one')).toBeLessThan(r.text.indexOf('Second page starts'));
    expect(r.text).toContain('First page line two.');
    expect(r.emptyPages).toEqual([]);
  });

  it('reports pages with no text instead of hiding them', async () => {
    const pdf = makePdf([['Has text for Robert Hendricks.'], ['x'], ['Also has text.']], { blankPages: [2] });
    const r = await extractPdf(pdf);
    expect(r.emptyPages).toEqual([2]);
  });

  it('masks what it reads', async () => {
    const pdf = makePdf([['Meeting notes: Robert J. Hendricks (SSN 412-67-9034).', 'Email robert@hendricks-family.com or call 239-555-0148.']]);
    const s = new Session();
    const r = await s.scrubPdf(pdf);
    expect(r.text).not.toMatch(/412-67-9034|hendricks-family|239-555-0148/);
    expect(r.text).toMatch(/\[SSN_\d+\]/);
    expect(r.pages).toBe(1);
    expect(s.restore(r.text).text).toContain('412-67-9034');
  });

  it('says so when the file is damaged', async () => {
    await expect(extractPdf(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toMatchObject({ code: 'damaged' });
    await expect(extractPdf(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toBeInstanceOf(PdfError);
  });

  it('stops at the page limit of a plan and says which limit', async () => {
    const pdf = makePdf([['a'], ['b'], ['c'], ['d']]);
    const s = new Session();
    s.license = { ...s.license, limits: { ...s.license.limits, pdfPages: 3 } };
    await expect(s.scrubPdf(pdf)).rejects.toBeInstanceOf(LimitError);
    s.license = { ...s.license, limits: { ...s.license.limits, pdfPages: 4 } };
    await expect(s.scrubPdf(pdf)).resolves.toMatchObject({ pages: 4 });
  });

  it('blocks Word files on a plan that does not include them', async () => {
    const s = new Session();
    s.license = { ...s.license, limits: { ...s.license.limits, docx: false } };
    await expect(s.scrubDocx(new Uint8Array([1]))).rejects.toBeInstanceOf(LimitError);
  });
});
