import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
// @ts-expect-error the worker module has no type declarations. It runs on the main thread, so no Worker and no network are needed.
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfWorker;

export interface PdfText {
  text: string;
  /** The text of each page in order, so a page read another way can be put back in its place. */
  pageTexts: string[];
  /** Pages read. */
  pages: number;
  /** 1 based numbers of pages that gave almost no text. Usually scans or pictures. */
  emptyPages: number[];
}

export class PdfError extends Error {
  constructor(
    message: string,
    readonly code: 'password' | 'damaged' | 'pages',
    readonly total?: number,
  ) {
    super(message);
    this.name = 'PdfError';
  }
}

interface Item {
  str: string;
  width: number;
  height: number;
  transform: number[];
  hasEOL?: boolean;
}

/** Rebuild reading order text for one page. Lines break on end of line marks or a change in height. */
function pageText(items: Item[]): string {
  let out = '';
  let prev: Item | null = null;
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    if (prev) {
      const dy = Math.abs(it.transform[5] - prev.transform[5]);
      const size = Math.max(prev.height, it.height, 1);
      if (!prev.hasEOL && dy > size * 0.6 && !out.endsWith('\n')) out += '\n';
      else if (!out.endsWith('\n') && !out.endsWith(' ') && !it.str.startsWith(' ')) {
        const gap = it.transform[4] - (prev.transform[4] + prev.width);
        if (gap > size * 1.5) out += '  ';
        else if (gap > size * 0.15) out += ' ';
      }
    }
    out += it.str;
    if (it.hasEOL && !out.endsWith('\n')) out += '\n';
    prev = it;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Read the text layer of a PDF. This does not read pictures, so a scanned page comes back empty and is reported.
 * Runs without a Worker, without eval and without any network request.
 */
export async function extractPdf(data: ArrayBuffer | Uint8Array, opts: { pageLimit?: number; password?: string } = {}): Promise<PdfText> {
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data.slice(0));
  let doc;
  const task = pdfjs.getDocument({
      data: bytes,
      useWorkerFetch: false,
      useSystemFonts: false,
      disableFontFace: true,
      verbosity: 0,
      password: opts.password,
  });
  try {
    doc = await task.promise;
  } catch (e) {
    const name = (e as { name?: string }).name;
    if (name === 'PasswordException') throw new PdfError('This PDF is password protected. Remove the password and try again.', 'password');
    throw new PdfError('This file could not be read as a PDF. It may be damaged.', 'damaged');
  }
  try {
    const total = doc.numPages;
    if (opts.pageLimit !== undefined && total > opts.pageLimit) throw new PdfError(`This PDF has ${total} pages.`, 'pages', total);
    const limit = total;
    const parts: string[] = [];
    const emptyPages: number[] = [];
    for (let i = 1; i <= limit; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = pageText(content.items as unknown as Item[]);
      if (text.replace(/\s+/g, '').length < 5) emptyPages.push(i);
      parts.push(text);
      page.cleanup();
    }
    return { text: parts.join('\n\n'), pageTexts: parts, pages: limit, emptyPages };
  } finally {
    await task.destroy();
  }
}
