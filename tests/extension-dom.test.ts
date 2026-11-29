// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { describeCounts, domText, findPrompt, focusedEditable, readSelection, writeSelection, fileKind, findSendButton, isSendButton, isTextFile, lastReply, maskedName, readText, sameText, sendButtonsNear, writeText } from '../src/extension/dom.js';

afterEach(() => {
  document.body.innerHTML = '';
});

const html = (s: string): HTMLElement => {
  const d = document.createElement('div');
  d.innerHTML = s;
  document.body.append(d);
  return d;
};

describe('domText', () => {
  it('puts one newline between paragraphs', () => {
    expect(domText(html('<p>First line</p><p>Second line</p>'))).toBe('First line\nSecond line');
  });
  it('handles nested divs the way chat editors build them', () => {
    expect(domText(html('<div><div>One</div><div>Two</div></div>'))).toBe('One\nTwo');
  });
  it('treats a line break inside a paragraph as a new line', () => {
    expect(domText(html('<p>One<br>Two</p>'))).toBe('One\nTwo');
  });
  it('ignores the break an empty editor paragraph keeps open', () => {
    expect(domText(html('<p><br class="ProseMirror-trailingBreak"></p>'))).toBe('');
    expect(domText(html('<p><br></p>'))).toBe('');
  });
  it('keeps an empty paragraph between two others as a blank line', () => {
    expect(domText(html('<p>A</p><p><br></p><p>B</p>'))).toBe('A\n\nB');
  });
  it('reads list items on their own lines', () => {
    expect(domText(html('<ul><li>One</li><li>Two</li></ul>'))).toBe('One\nTwo');
  });
  it('keeps inline markup inside a line', () => {
    expect(domText(html('<p>Call <b>Bob</b> today</p>'))).toBe('Call Bob today');
  });
});

describe('sameText', () => {
  it('ignores whitespace differences only', () => {
    expect(sameText('A  B\nC', 'A B C')).toBe(true);
    expect(sameText('A B', 'A C')).toBe(false);
  });
});

describe('textarea box', () => {
  it('is read by value', () => {
    const t = document.createElement('textarea');
    t.value = 'hello there';
    document.body.append(t);
    expect(readText(t)).toBe('hello there');
  });

  it('is written through the native setter so a framework sees the change', async () => {
    const t = document.createElement('textarea');
    document.body.append(t);
    // A React style controlled input remembers the last value it saw and ignores a plain assignment.
    let seen = '';
    t.addEventListener('input', (e) => {
      seen = (e.target as HTMLTextAreaElement).value;
    });
    let changed = 0;
    t.addEventListener('change', () => changed++);
    expect(await writeText(t, 'masked [NAME_1]')).toBe(true);
    expect(t.value).toBe('masked [NAME_1]');
    expect(seen).toBe('masked [NAME_1]');
    expect(changed).toBe(1);
  });

  it('replaces what was there', async () => {
    const t = document.createElement('textarea');
    t.value = 'old text';
    document.body.append(t);
    await writeText(t, 'new');
    expect(t.value).toBe('new');
  });
});

describe('findPrompt', () => {
  const place = (el: HTMLElement, top: number): void => {
    el.getBoundingClientRect = () => ({ top, bottom: top + 60, left: 0, right: 400, width: 400, height: 60, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  };

  it('prefers the focused box', () => {
    const a = document.createElement('textarea');
    const b = document.createElement('textarea');
    document.body.append(a, b);
    place(a, 10);
    place(b, 500);
    a.focus();
    expect(findPrompt(document)).toBe(a);
  });

  it('otherwise takes the lowest visible box on the page', () => {
    const a = document.createElement('textarea');
    const b = document.createElement('textarea');
    document.body.append(a, b);
    place(a, 10);
    place(b, 500);
    expect(findPrompt(document)).toBe(b);
  });

  it('skips boxes that are read only, disabled or hidden', () => {
    const a = document.createElement('textarea');
    a.readOnly = true;
    const b = document.createElement('textarea');
    b.disabled = true;
    const c = document.createElement('textarea');
    document.body.append(a, b, c);
    place(a, 500);
    place(b, 600);
    place(c, 100);
    expect(findPrompt(document)).toBe(c);
    c.style.display = 'none';
    expect(findPrompt(document)).toBeNull();
  });

  it('never returns the extension\'s own element', () => {
    const own = document.createElement('div');
    const inner = document.createElement('textarea');
    own.append(inner);
    document.body.append(own);
    place(inner, 500);
    expect(findPrompt(document, own)).toBeNull();
  });

  it('returns null on a page with no box', () => {
    html('<p>Nothing to type in</p>');
    expect(findPrompt(document)).toBeNull();
  });
});

describe('lastReply', () => {
  it('finds the last assistant message', () => {
    html('<div data-message-author-role="assistant">First</div><div data-message-author-role="user">Mine</div><div data-message-author-role="assistant">Second</div>');
    expect(lastReply()).toBe('Second');
  });
  it('knows the Claude and Gemini markers', () => {
    html('<div class="font-claude-response">A Claude reply</div>');
    expect(lastReply()).toBe('A Claude reply');
    document.body.innerHTML = '';
    html('<model-response><message-content>A Gemini reply</message-content></model-response>');
    expect(lastReply()).toContain('A Gemini reply');
  });
  it('skips empty containers and returns nothing when there is no reply', () => {
    html('<div data-message-author-role="assistant">   </div>');
    expect(lastReply()).toBe('');
  });
});

describe('describeCounts', () => {
  it('says what was masked in plain words, largest first', () => {
    expect(describeCounts({ NAME: 3, SSN: 1, PHONE: 2 })).toBe('3 names, 2 phone numbers, 1 SSN');
  });
  it('skips zeros and handles an empty result', () => {
    expect(describeCounts({ NAME: 0 })).toBe('');
    expect(describeCounts({})).toBe('');
  });
});

describe('send buttons', () => {
  const btn = (attrs: string, text = ''): HTMLElement => {
    const d = html(`<button ${attrs}>${text}</button>`);
    return d.firstElementChild as HTMLElement;
  };
  const place = (el: HTMLElement): void => {
    el.getBoundingClientRect = () => ({ top: 0, bottom: 32, left: 0, right: 32, width: 32, height: 32, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  };

  it('recognizes the labels the chat sites use', () => {
    expect(isSendButton(btn('aria-label="Send message"'))).toBe(true);
    expect(isSendButton(btn('aria-label="Send prompt" data-testid="send-button"'))).toBe(true);
    expect(isSendButton(btn('aria-label="Submit"'))).toBe(true);
    expect(isSendButton(btn('data-testid="composer-submit-button"'))).toBe(true);
    expect(isSendButton(btn('', 'Send'))).toBe(true);
  });

  it('leaves other buttons alone', () => {
    expect(isSendButton(btn('aria-label="Stop generating"'))).toBe(false);
    expect(isSendButton(btn('aria-label="Attach file"'))).toBe(false);
    expect(isSendButton(btn('aria-label="Start voice mode"'))).toBe(false);
    expect(isSendButton(btn('aria-label="Send voice message"'))).toBe(false);
    expect(isSendButton(btn('aria-label="Copy"'))).toBe(false);
    expect(isSendButton(btn('', 'Resend this long message to everyone on the list'))).toBe(false);
    expect(isSendButton(document.createElement('div'))).toBe(false);
  });

  it('finds the buttons that belong to this box and not one elsewhere', () => {
    const d = html('<form id="composer"><textarea></textarea><button id="mine" aria-label="Send message"></button></form><div><button id="other" aria-label="Send feedback"></button></div>');
    const box = d.querySelector('textarea')!;
    expect(sendButtonsNear(box).map((b) => b.id)).toEqual(['mine']);
  });

  it('finds nothing when no button is near', () => {
    const d = html('<textarea></textarea>');
    expect(sendButtonsNear(d.querySelector('textarea')!)).toEqual([]);
  });

  it('only offers a button that can be pressed now', () => {
    const d = html('<div><textarea></textarea><button id="b" aria-label="Send message" disabled></button></div>');
    const box = d.querySelector('textarea')!;
    const b = d.querySelector('button') as HTMLButtonElement;
    place(b);
    expect(findSendButton(box)).toBeNull();
    b.disabled = false;
    expect(findSendButton(box)).toBe(b);
    b.setAttribute('aria-disabled', 'true');
    expect(findSendButton(box)).toBeNull();
  });
});

describe('file helpers', () => {
  const f = (name: string, type = '') => ({ name, type });

  it('reads text style files itself and nothing else', () => {
    for (const n of ['notes.txt', 'Client List.CSV', 'export.tsv', 'data.json', 'page.html', 'mail.eml', 'settings.yaml']) expect(isTextFile(f(n))).toBe(true);
    expect(isTextFile(f('blob', 'text/plain'))).toBe(true);
    expect(isTextFile(f('blob', 'application/json'))).toBe(true);
    for (const n of ['statement.pdf', 'letter.docx', 'book.xlsx', 'scan.png', 'archive.zip', 'noextension']) expect(isTextFile(f(n))).toBe(false);
  });

  it('names the kinds it cannot read in plain words', () => {
    expect(fileKind(f('a.pdf'))).toBe('PDF');
    expect(fileKind(f('x', 'application/pdf'))).toBe('PDF');
    expect(fileKind(f('a.docx'))).toBe('Word or document');
    expect(fileKind(f('a.xlsx'))).toBe('spreadsheet');
    expect(fileKind(f('a.JPG'))).toBe('picture');
    expect(fileKind(f('x', 'image/png'))).toBe('picture');
    expect(fileKind(f('a.zip'))).toBe('this kind of file');
  });

  it('names a masked copy next to the original', () => {
    expect(maskedName('notes.txt')).toBe('notes masked.txt');
    expect(maskedName('my.client.list.csv')).toBe('my.client.list masked.csv');
    expect(maskedName('README')).toBe('README masked');
    expect(maskedName('.env')).toBe('.env masked');
  });
});

describe('any field hotkey helpers', () => {
  it('finds only the field the cursor is in, and never guesses another one', () => {
    html('<input id="a" type="text"><textarea id="b"></textarea><input id="c" type="email"><input id="p" type="password">');
    expect(focusedEditable(document)).toBeNull();
    const c = document.getElementById('c') as HTMLInputElement;
    c.focus();
    expect(focusedEditable(document)).toBe(c);
    (document.getElementById('p') as HTMLInputElement).focus();
    expect(focusedEditable(document)).toBeNull();
  });
  it('skips the extension\'s own element and read only fields', () => {
    html('<div id="own"><textarea id="t"></textarea></div><input id="r" readonly>');
    (document.getElementById('t') as HTMLTextAreaElement).focus();
    expect(focusedEditable(document, document.getElementById('own')!)).toBeNull();
    (document.getElementById('r') as HTMLInputElement).focus();
    expect(focusedEditable(document)).toBeNull();
  });
  it('reads the selected part of a text field and nothing when nothing is selected', () => {
    const t = document.createElement('textarea');
    t.value = 'Call Robert on 555-0100 today';
    document.body.append(t);
    expect(readSelection(t)).toBeNull();
    t.setSelectionRange(5, 11);
    expect(readSelection(t)).toEqual({ kind: 'field', text: 'Robert', start: 5, end: 11 });
    t.setSelectionRange(0, 0);
    expect(readSelection(t)).toBeNull();
  });
  it('replaces only the selected part of a text field and tells the page', async () => {
    const t = document.createElement('textarea');
    t.value = 'Call Robert on 555-0100 today';
    document.body.append(t);
    let inputs = 0;
    t.addEventListener('input', () => inputs++);
    t.setSelectionRange(5, 11);
    const part = readSelection(t)!;
    expect(await writeSelection(t, '[NAME_1]', part)).toBe(true);
    expect(t.value).toBe('Call [NAME_1] on 555-0100 today');
    expect(inputs).toBe(1);
    // a second pass replaces the masked text, which has a new length
    expect(await writeSelection(t, '[NAME_1] [PHONE_1]', { kind: 'field', text: '[NAME_1]', start: 5, end: 13 })).toBe(true);
    expect(t.value).toBe('Call [NAME_1] [PHONE_1] on 555-0100 today');
  });
});
