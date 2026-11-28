import type { EntityType } from '../core/types.js';
import { describeCounts, findPrompt, findSendButton, isSendButton, lastReply, readText, sendButtonsNear, writeText, type Editable } from './dom.js';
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
    .warn{display:none;background:#e63946;color:#fff;border-radius:999px;padding:1px 8px;font-size:12px;font-weight:600}
    .warn.on{display:inline}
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

  const warn = el('span', { class: 'warn', role: 'status' });
  const bar = el('div', { class: 'bar', role: 'toolbar', 'aria-label': 'Controlwright Redact' }, el('b', { text: 'Redact' }), warn, btn('Mask', () => void maskPrompt()), btn('Restore', () => void restoreReply(), 'sec'), btn('×', () => (bar.style.display = 'none'), 'ghost'));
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

  // Send guard state. Verdicts are kept by the text with whitespace removed, so a re-wrapped box still matches.
  type Verdict = { key: string; state: 'clean' | 'found' | 'error' | 'waived'; items: number; counts: Partial<Record<EntityType, number>>; message?: string };
  let guardOn = DEFAULT_SETTINGS.sendGuard;
  const verdicts = new Map<string, Verdict>();
  const pending = new Map<string, Promise<Verdict>>();

  const applySettings = (s: Partial<ExtSettings> | undefined): void => {
    bar.style.display = (s?.showButtons ?? DEFAULT_SETTINGS.showButtons) ? '' : 'none';
    guardOn = s?.sendGuard ?? DEFAULT_SETTINGS.sendGuard;
    // Any change of settings can change what counts as personal data, so earlier answers are dropped.
    verdicts.clear();
    warn.classList.remove('on');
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
  /** Set when Mask now was pressed on the send guard's card, so the result card says what to do next. */
  let afterGuard = false;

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
    if (!r.ok) {
      afterGuard = false;
      return showError(r.error);
    }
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
    if (afterGuard) kids.push(el('p', { class: 'muted', text: 'Read it, then press Enter or Send.' }));
    afterGuard = false;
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

  // ---- Send guard: stop Enter and the Send button while the prompt still holds personal data.
  const MAX_PASSIVE = 2000;
  let passiveTimer: number | undefined;
  let gating = false;
  let letClick = false;
  const keyOf = (t: string): string => t.replace(/\s+/g, '');
  const remember = (v: Verdict): void => {
    verdicts.delete(v.key);
    verdicts.set(v.key, v);
    if (verdicts.size > 8) verdicts.delete(verdicts.keys().next().value as string);
  };

  /** The prompt box, but only a multi line one: a single line field (a search box, a rename field) is never guarded. */
  function guardedBox(target?: EventTarget | null): Editable | null {
    const box = findPrompt(document, host);
    if (!box || box instanceof HTMLInputElement) return null;
    if (target && !(box === target || (target instanceof Node && box.contains(target)))) return null;
    return box;
  }

  function verdictFor(text: string): Promise<Verdict> {
    const key = keyOf(text);
    const known = verdicts.get(key);
    if (known) return Promise.resolve(known);
    let p = pending.get(key);
    if (!p) {
      p = engine({ op: 'check', text }).then((r) => {
        const v: Verdict = r.ok
          ? { key, state: (r.items ?? 0) > 0 ? 'found' : 'clean', items: r.items ?? 0, counts: r.counts ?? {} }
          : { key, state: 'error', items: 0, counts: {}, message: r.error };
        pending.delete(key);
        remember(v);
        return v;
      });
      pending.set(key, p);
    }
    return p;
  }

  function updateBadge(): void {
    const box = guardOn ? guardedBox() : null;
    const text = box ? readText(box) : '';
    const v = text.trim() ? verdicts.get(keyOf(text)) : undefined;
    if (v?.state === 'found') {
      warn.textContent = `${v.items} unmasked`;
      warn.title = `Still visible in this prompt: ${describeCounts(v.counts)}`;
      warn.classList.add('on');
    } else warn.classList.remove('on');
  }

  /** Looks at the box a moment after typing stops, so that Enter usually finds an answer waiting. Long text is only checked when Enter is pressed. */
  function schedulePassive(): void {
    window.clearTimeout(passiveTimer);
    passiveTimer = window.setTimeout(() => {
      const box = guardedBox();
      const text = box ? readText(box) : '';
      if (!box || !text.trim() || text.length > MAX_PASSIVE) return updateBadge();
      void verdictFor(text).then(updateBadge);
    }, 500);
  }

  /** Presses the send button for the person, after they chose to send. Never used for a plain Enter, because on some sites Enter only starts a new line. */
  function release(box: Editable, button?: HTMLElement): boolean {
    const b = button && button.isConnected ? button : findSendButton(box);
    if (!b) return false;
    letClick = true;
    try {
      b.click();
    } finally {
      letClick = false;
    }
    return true;
  }

  /** "Send anyway" covers this one send only. The same text typed again later is checked again. */
  function spend(key: string): void {
    if (verdicts.get(key)?.state === 'waived') verdicts.delete(key);
  }

  function sendAnyway(box: Editable, key: string, button?: HTMLElement): void {
    remember({ key, state: 'waived', items: 0, counts: {} });
    updateBadge();
    if (release(box, button)) {
      spend(key);
      return closeCard();
    }
    showCard(el('h4', { text: 'This message will go as it is' }), el('p', { text: 'Press Enter or Send.' }), el('div', { class: 'row' }, closeBtn()));
  }

  function maskNow(): void {
    afterGuard = true;
    void maskPrompt();
  }

  async function gate(box: Editable, via: 'key' | 'click', button?: HTMLElement): Promise<void> {
    if (gating) return;
    gating = true;
    try {
      const text = readText(box);
      const key = keyOf(text);
      let v = verdicts.get(key);
      if (!v) {
        showCard(el('h4', { text: 'Checking before it is sent…' }), el('p', { class: 'muted', text: text.length > 1500 ? 'Longer text takes a few seconds with the name model. This stays in your browser.' : 'This stays in your browser.' }));
        v = await verdictFor(text);
        if (keyOf(readText(box)) !== key) return closeCard(); // the text changed while it was being checked
        updateBadge();
      }
      if (v.state === 'clean' || v.state === 'waived') {
        if (via === 'click' && release(box, button)) {
          spend(key);
          return closeCard();
        }
        const c = showCard(el('h4', { text: 'Nothing to mask' }), el('p', { text: 'No personal data was found. Press Enter or Send.' }), el('div', { class: 'row' }, closeBtn()));
        window.setTimeout(() => {
          if (card === c) closeCard();
        }, 4000);
        return;
      }
      if (v.state === 'error') {
        // Never trap the person: say it could not be checked, then let the next try through.
        remember({ key, state: 'waived', items: 0, counts: {} });
        return void showCard(
          el('h4', { class: 'bad', text: 'This prompt could not be checked' }),
          el('p', { text: v.message ?? 'The engine did not answer.' }),
          el('p', { class: 'muted', text: 'It will go out as it is the next time you press Enter or Send. Press Mask first if you want it masked.' }),
          el('div', { class: 'row' }, btn('Mask now', maskNow), closeBtn()),
        );
      }
      showCard(
        el('h4', { class: 'bad', text: 'Stopped before sending' }),
        el('p', { text: `This prompt still has ${v.items} item${v.items === 1 ? '' : 's'} of personal data: ${describeCounts(v.counts)}.` }),
        el('div', { class: 'row' }, btn('Mask now', maskNow), btn('Send anyway', () => sendAnyway(box, key, button), 'sec'), btn('Cancel', closeCard, 'sec')),
      );
    } finally {
      gating = false;
    }
  }

  document.addEventListener(
    'input',
    (e) => {
      const t = e.target;
      if (!guardOn || !(t instanceof HTMLElement) || t === host) return;
      if (t instanceof HTMLTextAreaElement || t.isContentEditable) schedulePassive();
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (!guardOn || e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing || !e.isTrusted) return;
      const box = guardedBox(e.target);
      if (!box) return;
      const text = readText(box);
      if (!text.trim()) return;
      const key = keyOf(text);
      const v = verdicts.get(key);
      if (v && (v.state === 'clean' || v.state === 'waived')) return spend(key);
      e.preventDefault();
      e.stopImmediatePropagation();
      void gate(box, 'key');
    },
    true,
  );

  document.addEventListener(
    'click',
    (e) => {
      if (!guardOn || letClick || !e.isTrusted || !(e.target instanceof Element) || e.target === host) return;
      const b = e.target.closest('button,[role="button"],input[type="submit"]');
      if (!b || !isSendButton(b)) return;
      const box = guardedBox();
      if (!box || !sendButtonsNear(box).includes(b as HTMLElement)) return;
      const text = readText(box);
      if (!text.trim()) return;
      const key = keyOf(text);
      const v = verdicts.get(key);
      if (v && (v.state === 'clean' || v.state === 'waived')) return spend(key);
      e.preventDefault();
      e.stopImmediatePropagation();
      void gate(box, 'click', b as HTMLElement);
    },
    true,
  );

  chrome.runtime.onMessage.addListener((msg: Wire<never>) => {
    if (msg?.cw !== 'command') return;
    if (msg.command === 'mask-prompt') void maskPrompt();
    if (msg.command === 'restore-reply') void restoreReply();
  });

}
