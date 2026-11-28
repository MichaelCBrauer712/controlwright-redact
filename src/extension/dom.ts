/** Finding, reading and writing the prompt box of a chat site. Kept free of extension APIs so it can be tested on its own. */

const PROMPT_SELECTORS = [
  '#prompt-textarea',
  'div.ProseMirror[contenteditable="true"]',
  'rich-textarea .ql-editor',
  '.ql-editor[contenteditable="true"]',
  'textarea',
  '[role="textbox"][contenteditable="true"]',
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
];

const REPLY_SELECTORS = [
  '[data-message-author-role="assistant"]',
  '.font-claude-response',
  '.font-claude-message',
  'model-response',
  'message-content',
  '[data-testid="assistant-message"]',
  '.prose',
  '.markdown',
];

export type Editable = HTMLTextAreaElement | HTMLInputElement | HTMLElement;

export const isField = (el: Element): el is HTMLTextAreaElement | HTMLInputElement => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && /^(text|search|)$/i.test(el.type));

function visible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 20 || r.height < 12) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.display !== 'none';
}

function editable(el: Element | null): el is Editable {
  if (!el) return false;
  if (isField(el)) return !(el as HTMLInputElement).readOnly && !(el as HTMLInputElement).disabled;
  return el instanceof HTMLElement && el.isContentEditable;
}

/** The box the person is typing in: the focused one if there is one, otherwise the lowest visible editable box on the page. */
export function findPrompt(doc: Document = document, skip?: Element): Editable | null {
  const active = doc.activeElement;
  if (active && active !== skip && editable(active) && visible(active)) return rootOfEditable(active);
  const seen = new Set<Element>();
  const found: Editable[] = [];
  for (const sel of PROMPT_SELECTORS) {
    for (const el of Array.from(doc.querySelectorAll(sel))) {
      if (seen.has(el) || el === skip || (skip && skip.contains(el))) continue;
      seen.add(el);
      if (editable(el) && visible(el)) found.push(rootOfEditable(el));
    }
  }
  if (!found.length) return null;
  const unique = [...new Set(found)];
  // Chat boxes sit at the bottom of the page. Prefer the lowest one, then the larger one.
  unique.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom || b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height);
  return unique[0] ?? null;
}

/** A click or focus lands on a child inside a rich editor. Walk up to the element that is the editor itself. */
function rootOfEditable(el: Editable): Editable {
  if (isField(el)) return el;
  let cur: HTMLElement = el;
  while (cur.parentElement && cur.parentElement.isContentEditable) cur = cur.parentElement;
  return cur;
}

const BLOCK = /^(P|DIV|LI|H[1-6]|PRE|BLOCKQUOTE|UL|OL|TABLE|TR|SECTION|ARTICLE)$/;

/** The text of a rich editor with one newline between blocks, however the editor nests them. */
export function domText(root: Node): string {
  const lines: string[] = [];
  let cur = '';
  const walk = (n: Node): void => {
    if (n.nodeType === 3) {
      cur += (n.nodeValue ?? '').replace(/ /g, ' ');
      return;
    }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    if (e.tagName === 'BR') {
      // A line break that only holds an empty block open adds nothing. Any other one ends the line.
      const alone = e.parentElement && e.parentElement.childNodes.length === 1;
      if (!alone && !e.classList.contains('ProseMirror-trailingBreak')) {
        lines.push(cur);
        cur = '';
      }
      return;
    }
    const block = BLOCK.test(e.tagName) && e !== root;
    if (block && cur !== '') {
      lines.push(cur);
      cur = '';
    }
    let blockChild = false;
    for (const c of Array.from(e.childNodes)) {
      if (c.nodeType === 1 && BLOCK.test((c as Element).tagName)) blockChild = true;
      walk(c);
    }
    if (block) {
      if (cur !== '' || !blockChild) lines.push(cur);
      cur = '';
    }
  };
  walk(root);
  if (cur !== '') lines.push(cur);
  return lines.join('\n');
}

export function readText(el: Editable): string {
  return isField(el) ? el.value : domText(el);
}

export const sameText = (a: string, b: string): boolean => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function selectAll(el: HTMLElement): void {
  const sel = el.ownerDocument.defaultView!.getSelection()!;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Replace the whole content of the box in a way the page's own editor notices. Returns false when it could not be confirmed. */
export async function writeText(el: Editable, text: string): Promise<boolean> {
  const win = el.ownerDocument.defaultView!;
  el.focus();
  if (isField(el)) {
    const proto = el instanceof HTMLTextAreaElement ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, text);
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
    return el.value === text;
  }
  // A rich editor keeps its own copy of the document. Paste is the one input every such editor handles.
  selectAll(el);
  await pause(40); // lets the editor read the new selection
  const dt = new win.DataTransfer();
  dt.setData('text/plain', text);
  el.dispatchEvent(new win.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  await pause(60);
  if (sameText(readText(el), text)) return true;
  el.focus();
  selectAll(el);
  await pause(40);
  el.ownerDocument.execCommand('insertText', false, text);
  await pause(60);
  return sameText(readText(el), text);
}

/** The last reply on the page, for the restore action when nothing is selected. */
export function lastReply(doc: Document = document): string {
  for (const sel of REPLY_SELECTORS) {
    const all = Array.from(doc.querySelectorAll(sel)).filter((e) => (e.textContent ?? '').trim());
    const last = all[all.length - 1] as HTMLElement | undefined;
    if (last) return (last.innerText || last.textContent || '').trim();
  }
  return '';
}

const LABELS: Record<string, [string, string]> = {
  NAME: ['name', 'names'],
  TRUST: ['trust', 'trusts'],
  SSN: ['SSN', 'SSNs'],
  EIN: ['EIN', 'EINs'],
  ACCOUNT: ['account number', 'account numbers'],
  ROUTING: ['routing number', 'routing numbers'],
  CARD: ['card number', 'card numbers'],
  PHONE: ['phone number', 'phone numbers'],
  EMAIL: ['email', 'emails'],
  DOB: ['birth date', 'birth dates'],
  DATE: ['date', 'dates'],
  ADDRESS: ['address', 'addresses'],
};

export function describeCounts(counts: Record<string, number | undefined>): string {
  const parts = Object.entries(counts)
    .filter(([, n]) => (n ?? 0) > 0)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([t, n]) => {
      const l = LABELS[t];
      return `${n} ${l ? (n === 1 ? l[0] : l[1]) : t.toLowerCase()}`;
    });
  return parts.join(', ');
}
