import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import './extract.js'; // registers the in-process PDF worker

/** A decoded picture from a PDF, as the PDF reader hands it over. */
export interface RawImage {
  width: number;
  height: number;
  /** 1: one bit per pixel, rows padded to whole bytes, 1 is white. 2: RGB, 3 bytes per pixel. 3: RGBA, 4 bytes per pixel. */
  kind: 1 | 2 | 3;
  data: Uint8Array | Uint8ClampedArray;
}

interface PdfImageObject {
  width?: number;
  height?: number;
  kind?: number;
  data?: Uint8Array | Uint8ClampedArray;
}

/** Pictures smaller than this are logos, rules and stamps, not a scanned page. */
const MIN_SIDE = 24;
const MIN_AREA = 20_000;
/** Largest picture accepted, in pixels. Keeps a hostile PDF from using all the memory. */
export const MAX_PIXELS = 60_000_000;
const MAX_IMAGES_PER_PAGE = 12;

const expectedBytes = (w: number, h: number, kind: number): number => (kind === 1 ? Math.ceil(w / 8) * h : kind === 2 ? w * h * 3 : w * h * 4);

/** Stencil masks come without a kind: they are always one bit per pixel. */
function usable(img: PdfImageObject | null | undefined): img is Required<PdfImageObject> & { kind: 1 | 2 | 3 } {
  if (!img || !img.data) return false;
  const { width: w, height: h } = img;
  const kind = img.kind ?? 1;
  img.kind = kind;
  if (!Number.isInteger(w) || !Number.isInteger(h) || !w || !h || (kind !== 1 && kind !== 2 && kind !== 3)) return false;
  if (w * h > MAX_PIXELS || Math.min(w, h) < MIN_SIDE || w * h < MIN_AREA) return false;
  return img.data.length >= expectedBytes(w, h, kind);
}

/** Ask the PDF reader for a decoded picture and wait for it, but not forever. */
function fetchObject(objs: { get(id: string, cb: (v: unknown) => void): unknown }, id: string): Promise<PdfImageObject | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 8000);
    try {
      objs.get(id, (v) => {
        clearTimeout(timer);
        resolve((v ?? null) as PdfImageObject | null);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/**
 * The pictures drawn on the given pages (1 based), in the order they are painted. A scanned PDF holds one page sized
 * picture per page, so for those pages this is the page itself.
 */
export async function pageImages(data: Uint8Array, pages: number[], opts: { password?: string; wasmUrl?: string } = {}): Promise<Map<number, RawImage[]>> {
  const task = pdfjs.getDocument({ data: new Uint8Array(data), useWorkerFetch: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, password: opts.password, maxImageSize: MAX_PIXELS, ...(opts.wasmUrl ? { wasmUrl: opts.wasmUrl } : {}) });
  const doc = await task.promise;
  const out = new Map<number, RawImage[]>();
  try {
    const OPS = pdfjs.OPS;
    for (const n of pages) {
      if (n < 1 || n > doc.numPages) continue;
      const page = await doc.getPage(n);
      const list = await page.getOperatorList();
      const found: RawImage[] = [];
      for (let i = 0; i < list.fnArray.length && found.length < MAX_IMAGES_PER_PAGE; i++) {
        const fn = list.fnArray[i];
        if (fn !== OPS.paintImageXObject && fn !== OPS.paintInlineImageXObject && fn !== OPS.paintImageMaskXObject) continue;
        const arg = list.argsArray[i] as unknown[];
        let img: PdfImageObject | null = null;
        const first = arg?.[0];
        if (typeof first === 'string') img = await fetchObject(first.startsWith('g_') ? page.commonObjs : page.objs, first);
        else if (first && typeof first === 'object') {
          const g = first as PdfImageObject & { data?: unknown };
          // A stencil mask names its pixels by id instead of carrying them.
          img = typeof g.data === 'string' ? await fetchObject(page.objs, g.data) : g;
        }
        if (usable(img)) found.push({ width: img.width, height: img.height, kind: img.kind, data: img.data });
      }
      if (found.length) out.set(n, found);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out;
}
