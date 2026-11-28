import JSZip from 'jszip';
import { maskText, type Overrides } from './mask.js';
import { residualCheck, type Leftover } from './residual.js';
import type { DetectOptions, EntityType } from './types.js';
import type { Vault } from './vault.js';

export interface DocxReport {
  /** Parts of the file that were read (body, headers, footers, notes, comments and so on). */
  parts: number;
  paragraphs: number;
  items: number;
  counts: Partial<Record<EntityType, number>>;
  /** Things that could not be checked, in plain words. */
  warnings: string[];
}

export interface DocxResult {
  buffer: Uint8Array<ArrayBuffer>;
  report: DocxReport;
  /** The text of the whole document after masking, for a preview and the leftover check. */
  preview: string;
  leftovers: Leftover[];
}

interface TextNode {
  part: string;
  /** Range of the node's content inside the part's XML. */
  start: number;
  end: number;
  /** Where the opening tag starts and ends, to add xml:space when needed. Absent for attributes. */
  tagStart?: number;
  tagEnd?: number;
  text: string;
  /** True for an attribute value, which also needs quotes escaped. */
  attr?: boolean;
  /** Offset of the node's first character in the joined document text. */
  base: number;
}

interface Para {
  pieces: Array<{ node?: TextNode; sep?: string }>;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

function encode(s: string, attr = false): string {
  const t = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return attr ? t.replace(/"/g, '&quot;') : t;
}

const TEXT_TAGS = new Set(['w:t', 'w:delText', 'a:t']);
const PARA_TAGS = new Set(['w:p', 'a:p']);

/** Read the text pieces of one WordprocessingML or DrawingML part. Paragraphs can nest (text boxes), so a stack is used. */
function scanPart(part: string, xml: string, paras: Para[]): void {
  const stack: Para[] = [];
  const loose: Para = { pieces: [] };
  const re = /<(\/?)([A-Za-z0-9]+:[A-Za-z0-9]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const [whole, close, name, , selfClose] = m;
    if (PARA_TAGS.has(name)) {
      if (close) {
        const p = stack.pop();
        if (p) paras.push(p);
      } else if (!selfClose) stack.push({ pieces: [] });
    } else if (!close && TEXT_TAGS.has(name) && !selfClose) {
      const start = m.index + whole.length;
      const end = xml.indexOf('</', start);
      if (end < 0) continue;
      const raw = xml.slice(start, end);
      const node: TextNode = { part, start, end, tagStart: m.index, tagEnd: start, text: decode(raw), base: 0 };
      // Tracked deletions are read on their own lines so they do not run into the sentence around them.
      if (name === 'w:delText') paras.push({ pieces: [{ node }] });
      else (stack[stack.length - 1] ?? loose).pieces.push({ node });
      re.lastIndex = end;
    } else if (!close && (name === 'w:tab' || name === 'w:ptab')) (stack[stack.length - 1] ?? loose).pieces.push({ sep: '\t' });
    else if (!close && (name === 'w:br' || name === 'w:cr')) (stack[stack.length - 1] ?? loose).pieces.push({ sep: '\n' });
    else if (!close && name === 'w:noBreakHyphen') (stack[stack.length - 1] ?? loose).pieces.push({ sep: '-' });
  }
  while (stack.length) paras.push(stack.pop()!);
  if (loose.pieces.length) paras.push(loose);
}

/** Field codes such as HYPERLINK "mailto:..." are read on their own lines so they do not pollute sentences. */
function scanFields(part: string, xml: string, paras: Para[]): void {
  const re = /<w:instrText(?:\s[^>]*)?>([^<]*)<\/w:instrText>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const start = m.index + m[0].indexOf('>') + 1;
    const end = start + m[1].length;
    paras.push({ pieces: [{ node: { part, start, end, text: decode(m[1]), base: 0 } }] });
  }
}

/** Text between tags in a custom data part. Each piece is its own line. */
function scanPlain(part: string, xml: string, paras: Para[]): void {
  const re = />([^<>]+)</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (!m[1].trim()) continue;
    const start = m.index + 1;
    paras.push({ pieces: [{ node: { part, start, end: start + m[1].length, text: decode(m[1]), base: 0 } }] });
    re.lastIndex = start + m[1].length;
  }
}

/** External link targets in a relationships file, such as mailto addresses and web addresses with personal data. */
function scanLinks(part: string, xml: string, paras: Para[]): void {
  const re = /<Relationship\b[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const tag = m[0];
    if (!/Type="[^"]*\/hyperlink"/.test(tag) || !/TargetMode="External"/.test(tag)) continue;
    const t = /Target="([^"]*)"/.exec(tag);
    if (!t) continue;
    const start = m.index + (t.index ?? 0) + 'Target="'.length;
    paras.push({ pieces: [{ node: { part, start, end: start + t[1].length, text: decode(t[1]), base: 0, attr: true } }] });
  }
}

const AUTHOR_ATTR = /(\s(?:w|w15|w16cid|w16du|w16cex):(?:author|initials|userId|userName|providerId)=)(["'])[^"']*\2/g;

function nodeText(p: Para): string {
  return p.pieces.map((x) => (x.node ? x.node.text : x.sep!)).join('');
}

const bodyOrder = (n: string): number => (n === 'word/document.xml' ? 0 : /header/.test(n) ? 1 : /footer/.test(n) ? 2 : /footnotes|endnotes/.test(n) ? 3 : /comments/.test(n) ? 4 : 5);

/**
 * Mask a Word file. Text is read from every part, joined into one document so names found early are remembered
 * later, masked once, and then written back into the original runs so formatting stays as it was.
 * Also removes author names, document properties and the thumbnail, and says what it could not read.
 */
export async function maskDocx(data: ArrayBuffer | Uint8Array, vault: Vault, opts: DetectOptions = {}, overrides: Overrides = {}, allow: string[] = []): Promise<DocxResult> {
  const zip = await JSZip.loadAsync(data);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  if (!names.includes('word/document.xml')) throw new Error('This does not look like a Word .docx file.');

  const xmlParts = names.filter((n) => /^word\/.+\.xml$/.test(n) && !/^word\/(?:theme|fontTable|webSettings|settings|styles|numbering|stylesWithEffects)/.test(n)).sort((a, b) => bodyOrder(a) - bodyOrder(b) || a.localeCompare(b));
  const xml = new Map<string, string>();
  const paras: Para[] = [];
  let partCount = 0;
  for (const n of xmlParts) {
    const s = await zip.files[n].async('string');
    xml.set(n, s);
    const before = paras.length;
    scanPart(n, s, paras);
    scanFields(n, s, paras);
    if (paras.length > before) partCount++;
  }
  for (const n of names.filter((x) => /^customXml\/item\d*\.xml$/.test(x))) {
    const s = await zip.files[n].async('string');
    xml.set(n, s);
    const before = paras.length;
    scanPlain(n, s, paras);
    if (paras.length > before) partCount++;
  }
  const relNames = names.filter((n) => /^word\/_rels\/.+\.rels$/.test(n));
  for (const n of relNames) {
    const s = await zip.files[n].async('string');
    const before = paras.length;
    scanLinks(n, s, paras);
    if (paras.length > before) {
      xml.set(n, s);
      partCount++;
    }
  }

  // One joined text for the whole document. Empty paragraphs are skipped.
  const live = paras.filter((p) => nodeText(p).trim());
  let joined = '';
  for (const p of live) {
    let pos = joined.length;
    for (const piece of p.pieces) {
      if (piece.node) {
        piece.node.base = pos;
        pos += piece.node.text.length;
      } else pos += piece.sep!.length;
    }
    joined += nodeText(p) + '\n';
  }

  const res = await maskText(joined, vault, opts, overrides);

  // Work out the new content of every text node. Each node's spans are collected first, then applied to its original text.
  const edits = new Map<TextNode, string>();
  const pending = new Map<TextNode, Array<{ lo: number; hi: number; token: string }>>();
  const nodes = live.flatMap((p) => p.pieces.flatMap((x) => (x.node ? [x.node] : [])));
  let ni = 0;
  for (const sp of res.spans) {
    while (ni > 0 && nodes[ni - 1].base + nodes[ni - 1].text.length > sp.start) ni--;
    while (ni < nodes.length && nodes[ni].base + nodes[ni].text.length <= sp.start) ni++;
    let first = true;
    for (let k = ni; k < nodes.length && nodes[k].base < sp.end; k++) {
      const node = nodes[k];
      const lo = Math.max(sp.start, node.base) - node.base;
      const hi = Math.min(sp.end, node.base + node.text.length) - node.base;
      (pending.get(node) ?? pending.set(node, []).get(node)!).push({ lo, hi: Math.max(hi, lo), token: first ? sp.token : '' });
      first = false;
    }
  }
  for (const [node, list] of pending) {
    list.sort((a, b) => a.lo - b.lo);
    let out = '';
    let pos = 0;
    for (const e of list) {
      out += node.text.slice(pos, e.lo) + e.token;
      pos = Math.max(pos, e.hi);
    }
    edits.set(node, out + node.text.slice(pos));
  }

  // Write the changes back, last position first so earlier offsets stay right.
  const byPart = new Map<string, Array<{ node: TextNode; text: string }>>();
  for (const [node, text] of edits) (byPart.get(node.part) ?? byPart.set(node.part, []).get(node.part)!).push({ node, text });
  for (const [part, list] of byPart) {
    let s = xml.get(part)!;
    list.sort((a, b) => b.node.start - a.node.start);
    for (const { node, text } of list) {
      s = s.slice(0, node.start) + encode(text, node.attr) + s.slice(node.end);
      if (node.tagStart !== undefined && node.tagEnd !== undefined && text !== text.trim()) {
        const tag = s.slice(node.tagStart, node.tagEnd);
        if (!/xml:space=/.test(tag)) s = s.slice(0, node.tagStart) + tag.replace(/^<([A-Za-z0-9:]+)/, '<$1 xml:space="preserve"') + s.slice(node.tagEnd);
      }
    }
    xml.set(part, s);
    zip.file(part, s);
  }

  // Author names on comments and tracked changes, and the people list.
  let authors = 0;
  for (const n of [...xmlParts, ...names.filter((x) => /^word\/people\.xml$/.test(x))]) {
    const cur = xml.get(n) ?? (await zip.files[n].async('string'));
    const next = cur.replace(AUTHOR_ATTR, (_m, pre: string, q: string) => {
      authors++;
      return `${pre}${q}Author${q}`;
    });
    if (next !== cur) zip.file(n, next);
  }

  // Document properties: the same fields the Excel version blanks.
  for (const n of ['docProps/core.xml', 'docProps/app.xml']) {
    if (!zip.files[n]) continue;
    const cur = await zip.files[n].async('string');
    const next = cur.replace(/<((?:dc:(?:creator|title|subject|description)|cp:(?:lastModifiedBy|keywords|category)|Company|Manager|HyperlinkBase))(\s[^>]*)?>[^<]*<\/\1>/g, '<$1$2></$1>');
    if (next !== cur) zip.file(n, next);
  }
  if (zip.files['docProps/custom.xml']) {
    const cur = await zip.files['docProps/custom.xml'].async('string');
    zip.file('docProps/custom.xml', cur.replace(/<(vt:lpwstr|vt:lpstr)>[^<]*<\/\1>/g, '<$1></$1>'));
  }

  // The thumbnail is a picture of the first page.
  const thumbs = names.filter((n) => /^docProps\/thumbnail\./i.test(n));
  if (thumbs.length && zip.files['_rels/.rels']) {
    let rels = await zip.files['_rels/.rels'].async('string');
    rels = rels.replace(/<Relationship\b[^>]*\/thumbnail"[^>]*\/>/g, '');
    zip.file('_rels/.rels', rels);
    for (const t of thumbs) zip.remove(t);
  }

  const warnings: string[] = [];
  const pics = names.filter((n) => /^word\/media\//.test(n)).length;
  if (pics) warnings.push(`${pics} picture${pics === 1 ? '' : 's'} in the file ${pics === 1 ? 'was' : 'were'} not read and kept as is. A picture can show names or numbers. Check them or remove them first.`);
  const embeds = names.filter((n) => /^word\/embeddings\//.test(n)).length;
  if (embeds) warnings.push(`${embeds} embedded object${embeds === 1 ? '' : 's'} (such as a spreadsheet) ${embeds === 1 ? 'was' : 'were'} not read and kept as is.`);
  const charts = names.filter((n) => /^word\/charts\/chart/.test(n)).length;
  if (charts) warnings.push(`${charts} chart${charts === 1 ? '' : 's'} ${charts === 1 ? 'was' : 'were'} not read. Chart labels and values are kept as is.`);

  const buffer = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return {
    buffer: buffer as Uint8Array<ArrayBuffer>,
    report: { parts: partCount, paragraphs: live.length, items: res.spans.length, counts: res.counts, warnings: authors ? [...warnings, `${authors} author name${authors === 1 ? '' : 's'} on comments and tracked changes ${authors === 1 ? 'was' : 'were'} replaced with "Author".`] : warnings },
    preview: res.text,
    leftovers: residualCheck(res.text, allow),
  };
}
