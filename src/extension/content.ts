import type { EntityType } from '../core/types.js';
import { describeCounts, findPrompt, lastReply, readText, writeText, type Editable } from './dom.js';
import { DEFAULT_SETTINGS, STORE, type EngineReply, type EngineRequest, type ExtSettings, type Wire } from './protocol.js';

declare const __EXT_TEST__: boolean | undefined;

/**
 * Runs on the chat sites. It reads the prompt box, asks the engine page to mask it, and writes the
 * masked text back. The reply side shows the real values in a panel and never edits the page's own replies.
 * All text goes to the engine page inside this browser. Nothing is sent anywhere else.
 */

const g = globalThis as unknown as { __cwRedact?: boolean };
if (!g.__cwRedact) {
  g.__cwRedact = true;
  main();
}

function main(): void {
  const host = document.createElement('div');
  host.setAttribute('data-controlwright-redact', '');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;right:0;bottom:0;';
  const root = host.attachShadow({ mode: typeof __EXT_TEST__ !== 'undefined' && __EXT_TEST__ ? 'open' : 'closed' });
  const css = `
    :host{all:initial}
    *{box-sizing:border-box;font:13px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
    .bar{position:fixed;right:16px;bottom:16px;display:flex;gap:6px;align-items:center;background:#14213d;color:#fff;border-radius:999px;padding:5px 6px 5px 12px;box-shadow:0 2px 10px rgba(0,0,0,.3);opacity:.92}
    .bar:hover{opacity:1}
    .bar b{font-weight:600;letter-spacing:.2px;margin-right:2px}
    button{cursor:pointer;border:0;border-radius:999px;padding:5px 11px;background:#fca311;color:#14213d;font-weight:600}
    button.ghost{background:transparent;color:#fff;padding:5px 7px}
    button.sec{background:#e5e5e5;color:#14213d}
    button:focus-visible{outline:2px solid #fff;outline-offset:1px}
    .card{position:fixed;right:16px;bottom:64px;width:min(400px,calc(100vw - 32px));max-height:70vh;overflow:auto;background:#fff;color:#1a1a1a;border-radius:10px;padding:12px 14px;box-shadow:0 6px 24px rgba(0,0,0,.35);border:1px solid #d0d0d0}
    .card h4{margin:0 0 6px;font-size:14px}
    .card p{margin:4px 0}
    .row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
    .chip{display:inline-flex;gap:6px;align-items:center;background:#fff3cd;border:1px solid #f0d78a;border-radius:6px;padding:2px 4px 2px 8px;margin:2px 4px 2px 0}
    .chip button{padding:1px 8px;font-size:12px}
    .bad{color:#9b1c1c}
    .muted{color:#555;font-size:12px}
    pre{white-space:pre-wrap;word-break:break-word;background:#f5f5f5;border-radius:6px;padding:8px;margin:6px 0;max-height:34vh;overflow:auto;font:12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
    textarea{width:100%;height:80px;font:12.5px ui-monospace,Menlo,monospace}
  `;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const st = document.createElement('style');
    st.textContent = css;
    root.append(st);
  }

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, unknown>> = {}, ...kids: Array<Node | string>): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = String(v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
      else if (k === 'text') e.textContent = String(v);
      else e.setAttribute(k, String(v));
    }
    e.append(...kids);
    return e;
  };
  // Keep the page's selection when a button is pressed, so Restore can read it.
  const btn = (label: string, onclick: () => void, cls = ''): HTMLButtonElement =>
    el('button', { type: 'button', class: cls, onmousedown: (e: Event) => e.preventDefault(), onclick }, label);

  const bar = el('div', { class: 'bar', role: 'toolbar', 'aria-label': 'Controlwright Redact' }, el('b', { text: 'Redact' }), btn('Mask', () => void maskPrompt()), btn('Restore', () => void restoreReply(), 'sec'), btn('×', () => (bar.style.display = 'none'), 'ghost'));
  bar.querySelector('button.ghost')!.setAttribute('aria-label', 'Hide until this page is reloaded');
  let card: HTMLElement | null = null;
  const closeCard = (): void => {
    card?.remove();
    card = null;
  };
  const showCard = (...kids: Array<Node | string>): HTMLElement => {
    closeCard();
    card = el('div', { class: 'card', role: 'status' }, ...kids);
    root.append(card);
    return card;
  };
  const closeBtn = (): HTMLButtonElement => btn('Close', closeCard, 'sec');

  root.append(bar);
  document.documentElement.append(host);

  const applySettings = (s: Partial<ExtSettings> | undefined): void => {
    bar.style.display = (s?.showButtons ?? DEFAULT_SETTINGS.showButtons) ? '' : 'none';
  };
  void chrome.storage.local.get(STORE.settings).then((r) => applySettings(r[STORE.settings] as Partial<ExtSettings> | undefined));
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch[STORE.settings]) applySettings(ch[STORE.settings].newValue as Partial<ExtSettings>);
  });

  async function engine(req: EngineRequest): Promise<EngineReply> {
    try {
      const r = (await chrome.runtime.sendMessage({ cw: 'engine', req } satisfies Wire<EngineRequest>)) as EngineReply | undefined;
      return r ?? { ok: false, error: 'The engine did not answer. Try again in a moment.' };
    } catch {
      return { ok: false, error: 'The extension was updated or restarted. Reload this page and try again.' };
    }
  }

  let original: { box: Editable; text: string } | null = null;
  let busy = false;

  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = el('textarea');
      t.value = text;
      root.append(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
  }

  function showError(message: string): void {
    showCard(el('h4', { class: 'bad', text: 'Nothing was changed' }), el('p', { text: message }), el('div', { class: 'row' }, closeBtn()));
  }

  function leftoverChips(box: Editable, text: string, leftovers: NonNullable<Extract<EngineReply, { ok: true }>['leftovers']>): HTMLElement | null {
    if (!leftovers.length) return null;
    const wrap = el('div', {}, el('p', { class: 'muted', text: 'These look like personal data but were not masked:' }));
    for (const l of leftovers.slice(0, 8)) {
      const type: EntityType = /@/.test(l.text) ? 'EMAIL' : /\d/.test(l.text) ? 'ACCOUNT' : 'NAME';
      wrap.append(
        el('span', { class: 'chip', title: l.reason }, l.text, btn('Mask it', () => void maskPrompt({ box, text, addTerm: { text: l.text, type } }))),
      );
    }
    if (leftovers.length > 8) wrap.append(el('p', { class: 'muted', text: `and ${leftovers.length - 8} more.` }));
    return wrap;
  }

  async function maskPrompt(again?: { box: Editable; text: string; addTerm: { text: string; type: EntityType } }): Promise<void> {
    if (busy) return;
    const box = again?.box ?? findPrompt(document, host);
    if (!box) return showError('No prompt box was found on this page. Click into the box where you type, then try again.');
    const text = again?.text ?? readText(box);
    if (!text.trim()) return showError('The prompt box is empty.');
    busy = true;
    showCard(el('h4', { text: 'Masking…' }), el('p', { class: 'muted', text: text.length > 1500 ? 'Longer text takes a few seconds with the name model.' : 'This stays in your browser.' }));
    const r = await engine({ op: 'scrub', text, rerun: !!again, addTerm: again?.addTerm });
    busy = false;
    if (!r.ok) return showError(r.error);
    const masked = r.text ?? text;
    if (!again) original = { box, text };
    const wrote = await writeText(box, masked);
    if (!wrote) {
      await copy(masked);
      return void showCard(
        el('h4', { class: 'bad', text: 'Masked, but this box could not be edited' }),
        el('p', { text: 'The masked text is on your clipboard. Select everything in the box and paste it over your text before you send.' }),
        el('div', { class: 'row' }, closeBtn()),
      );
    }
    const summary = describeCounts(r.counts ?? {});
    const kids: Array<Node | string> = [
      el('h4', { text: r.items ? `Masked ${r.items} item${r.items === 1 ? '' : 's'}` : 'Nothing found to mask' }),
      el('p', { text: summary || 'No names, numbers or addresses were recognized. Read your text before you send it.' }),
    ];
    const left = leftoverChips(box, text, r.leftovers ?? []);
    if (left) kids.push(left);
    kids.push(
      el('div', { class: 'row' },
        btn('Undo', () => void undo(), 'sec'),
        closeBtn(),
      ),
    );
    showCard(...kids);
  }

  async function undo(): Promise<void> {
    if (!original) return closeCard();
    await writeText(original.box, original.text);
    original = null;
    closeCard();
  }

  function selectedText(): string {
    return (window.getSelection()?.toString() ?? '').trim();
  }

  async function restoreReply(): Promise<void> {
    let text = selectedText();
    let from = 'the selected text';
    if (!text) {
      text = lastReply();
      from = 'the last reply on the page';
    }
    if (!text) {
      const box = el('textarea', { placeholder: 'Paste the reply here' });
      const out = el('div');
      showCard(
        el('h4', { text: 'Restore real values' }),
        el('p', { class: 'muted', text: 'Select text in a reply, or paste it here.' }),
        box,
        el('div', { class: 'row' }, btn('Restore', async () => void renderRestored((box as HTMLTextAreaElement).value, 'pasted text', out)), closeBtn()),
        out,
      );
      return;
    }
    const out = el('div');
    showCard(el('h4', { text: 'Restoring…' }));
    await renderRestored(text, from, out);
  }

  async function renderRestored(text: string, from: string, out: HTMLElement): Promise<void> {
    if (!text.trim()) return;
    const r = await engine({ op: 'restore', text });
    if (!r.ok) return showError(r.error);
    const restored = r.text ?? text;
    const note = r.unknown?.length ? `${r.unknown.length} placeholder${r.unknown.length === 1 ? '' : 's'} not known to this session: ${r.unknown.slice(0, 5).join(' ')}` : '';
    const view = el('div', {}, el('h4', { text: r.replaced ? `Restored ${r.replaced} value${r.replaced === 1 ? '' : 's'}` : 'No placeholders to restore' }), el('p', { class: 'muted', text: `From ${from}. This panel is only on your screen. The page itself is not changed.` }), el('pre', { text: restored }), note ? el('p', { class: 'bad', text: note }) : '', el('div', { class: 'row' }, btn('Copy', async () => copy(restored)), closeBtn()));
    if (card && out.parentElement === card) out.replaceChildren(view);
    else showCard(view);
  }

  chrome.runtime.onMessage.addListener((msg: Wire<never>) => {
    if (msg?.cw !== 'command') return;
    if (msg.command === 'mask-prompt') void maskPrompt();
    if (msg.command === 'restore-reply') void restoreReply();
  });

}
