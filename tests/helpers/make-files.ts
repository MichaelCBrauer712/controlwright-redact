import JSZip from 'jszip';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

export interface DocxParts {
  body: string;
  header?: string;
  comments?: string;
  core?: string;
  extra?: Record<string, string | Uint8Array>;
  rels?: string;
}

/** A small but real Word package built from parts, so tests can aim at one feature at a time. */
export async function makeDocx(p: DocxParts): Promise<Uint8Array> {
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${p.body}</w:body></w:document>`);
  if (p.rels) z.file('word/_rels/document.xml.rels', p.rels);
  if (p.header) z.file('word/header1.xml', `<?xml version="1.0" encoding="UTF-8"?><w:hdr ${NS}>${p.header}</w:hdr>`);
  if (p.comments) z.file('word/comments.xml', `<?xml version="1.0" encoding="UTF-8"?><w:comments ${NS}>${p.comments}</w:comments>`);
  if (p.core) z.file('docProps/core.xml', p.core);
  for (const [name, data] of Object.entries(p.extra ?? {})) z.file(name, data);
  return z.generateAsync({ type: 'uint8array' });
}

export async function readParts(data: Uint8Array): Promise<Record<string, string>> {
  const z = await JSZip.loadAsync(data);
  const out: Record<string, string> = {};
  for (const name of Object.keys(z.files)) if (!z.files[name]!.dir) out[name] = await z.file(name)!.async('string');
  return out;
}

export const para = (...runs: string[]): string => `<w:p>${runs.join('')}</w:p>`;
export const run = (text: string, props = ''): string => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;

/** A one font text PDF written by hand: no compression, so the text can be checked directly. */
export function makePdf(pages: string[][], opts: { blankPages?: number[] } = {}): Uint8Array {
  const objs: string[] = [];
  const add = (s: string): number => objs.push(s);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  const kids: number[] = [];
  const pageObjStart = 4;
  add(''); // pages, filled below
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((lines, i) => {
    const pageNo = pageObjStart + i * 2;
    kids.push(pageNo);
    const blank = opts.blankPages?.includes(i + 1);
    const stream = blank ? '' : `BT /F1 12 Tf 72 740 Td 14 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageNo + 1} 0 R >>`);
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
