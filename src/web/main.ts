import { PROFILES, PROFILE_IDS, RulesError, Session, formatRosterWarnings, Vault, emptyRules, openRules, parseCsv, sealRules, type ColumnAction, type EntityType, type Overrides, type SheetPlan, type TablePlan, type TeamRules } from '../core/index.js';
import { TYPE_WORDS } from '../core/types.js';
import { NameModel } from '../model/index.js';
import modelBytes from '../../models/name-model/name-model.cwnm';
import { ENFORCED, stateFor } from '../license/config.js';
import { describeLimit, PLAN_LIMITS } from '../license/license.js';

declare const __VERSION__: string;

const $ = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing element #${id}`);
  return e as T;
};

type Child = Node | string | null | undefined;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined) node.append(c);
  return node;
}

const session = new Session();
$('ver').textContent = __VERSION__;

/* ---------- license ---------- */
const LICENSE_SLOT = 'controlwright-redact-license';
function savedLicense(): string {
  try {
    return localStorage.getItem(LICENSE_SLOT) ?? '';
  } catch {
    return '';
  }
}
async function applyLicense(key: string, save: boolean): Promise<void> {
  const state = await stateFor(key);
  session.license = state;
  $('licenseInfo').textContent = state.message;
  $('licenseInfo').style.color = state.status === 'licensed' ? '' : 'var(--warn)';
  if (save) {
    try {
      if (state.status === 'licensed') localStorage.setItem(LICENSE_SLOT, key.trim());
      else if (!key.trim()) localStorage.removeItem(LICENSE_SLOT);
    } catch {
      /* private browsing: the key just is not remembered */
    }
    setStatus('licenseStatus', state.status === 'licensed' ? 'Applied.' : state.message, state.status === 'licensed' ? 'ok' : 'bad');
  }
}
if (ENFORCED) {
  // Start as the demo until the saved key has been checked, so nothing runs unlicensed in that moment.
  session.license = { status: 'demo', plan: 'demo', limits: PLAN_LIMITS.demo, message: 'Checking the license…' };
  $('licenseBox').classList.remove('hidden');
  const saved = savedLicense();
  ($('licenseKey') as HTMLTextAreaElement).value = saved;
  void applyLicense(saved, false);
  $('licenseApply').addEventListener('click', () => void applyLicense(($('licenseKey') as HTMLTextAreaElement).value, true));
}

/* ---------- name model ---------- */
let nameModel: NameModel | null = null;
let nameModelError = '';
function getModel(): NameModel | null {
  if (nameModel || nameModelError) return nameModel;
  try {
    nameModel = new NameModel(modelBytes);
    nameModel.onProgress = (done, total) => {
      if (total > 150) setStatus('status', `Reading with the name model… ${Math.min(100, Math.round((100 * done) / total))}%`);
    };
    const i = nameModel.info;
    $('modelInfo').textContent = `Name model: Rampart Edge by National Design Studio (${i.license}), ${(modelBytes.byteLength / 1048576).toFixed(1)} MB, running inside this page. It finds full names only; client first names and surnames on their own come from your client list.`;
  } catch (err) {
    nameModelError = (err as Error).message;
    $('modelInfo').textContent = `The name model could not be loaded (${nameModelError}). Names are found by rules and your client list only.`;
  }
  return nameModel;
}
function applyModel(): void {
  const on = ($('optModel') as HTMLInputElement).checked;
  const m = on ? getModel() : null;
  session.detectors = m ? [m] : [];
}
session.progress = (done, total) => setStatus('status', `Masking… row ${done} of ${total}`);
applyModel();

/* ---------- tabs ---------- */
const TABS = ['scrub', 'roster', 'restore', 'settings'];
function showTab(name: string): void {
  for (const t of TABS) {
    $(`panel-${t}`).classList.toggle('hidden', t !== name);
    $(`tab-${t}`).setAttribute('aria-selected', String(t === name));
  }
}
for (const t of TABS) $(`tab-${t}`).addEventListener('click', () => showTab(t));

/* ---------- helpers ---------- */
function setStatus(id: string, msg: string, tone: 'ok' | 'warn' | 'bad' | '' = ''): void {
  const e = $(id);
  e.textContent = msg;
  e.style.color = tone ? `var(--${tone})` : '';
}

async function copy(text: string, statusId: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    setStatus(statusId, 'Copied.', 'ok');
  } catch {
    const ta = el('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    setStatus(statusId, ok ? 'Copied.' : 'Copy was blocked. Select the text and copy it by hand.', ok ? 'ok' : 'warn');
  }
}

function download(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const baseName = (n: string) => n.replace(/\.[^.]+$/, '');
const MAX_BYTES = 40 * 1024 * 1024;

/* ---------- roster ---------- */
function applyRoster(): void {
  let stats: ReturnType<typeof session.setRoster>;
  try {
    stats = session.setRoster(($('rosterText') as HTMLTextAreaElement).value);
  } catch (err) {
    setStatus('rosterStatus', (err as Error).message, 'bad');
    return;
  }
  const bits = [`${stats.people} ${stats.people === 1 ? 'person' : 'people'}`];
  if (stats.orgs) bits.push(`${stats.orgs} ${stats.orgs === 1 ? 'trust or company' : 'trusts or companies'}`);
  if (stats.ids) bits.push(`${stats.ids} account or ID values`);
  if (stats.allow) bits.push(`${stats.allow} never hide`);
  const total = stats.people + stats.orgs + stats.ids;
  const notes = formatRosterWarnings(session.roster.warnings);
  const base = total ? `Loaded: ${bits.join(', ')}.` : 'The list is empty. Names will be found by patterns and context only.';
  setStatus('rosterStatus', notes.length ? `${base} ${notes.join(' ')}` : base, total && !notes.length ? 'ok' : 'warn');
  const chip = $('rosterChip');
  chip.textContent = total ? `${stats.people + stats.orgs} loaded` : 'none';
  chip.classList.toggle('ok', total > 0);
  void rerun();
}
$('rosterApply').addEventListener('click', applyRoster);
$('rosterFile').addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  ($('rosterText') as HTMLTextAreaElement).value = await f.text();
  (e.target as HTMLInputElement).value = '';
  applyRoster();
});
$('rosterSample').addEventListener('click', () => {
  ($('rosterText') as HTMLTextAreaElement).value = ['Robert J. Smith | Bob', 'Mary Smith', 'Linda Hargrove-Cole', 'The Smith Family Revocable Trust', 'ACCOUNT: 1234-5678', 'EMAIL: bob.smith@example.com', 'ALLOW: Mike Torres'].join('\n');
});

/* ---------- settings ---------- */
/** Rules loaded from a team file. Its patterns and column rules sit beside the ones typed here. */
let teamRules: TeamRules | null = null;

for (const id of PROFILE_IDS) {
  const p = PROFILES[id];
  $('profileList').append(
    el('label', {}, el('input', { type: 'checkbox', id: `prof-${id}`, 'data-profile': id }), ` ${p.name}: ${p.summary}`),
  );
}
const checkedProfiles = (): string[] => PROFILE_IDS.filter((id) => ($(`prof-${id}`) as HTMLInputElement).checked);

function parseCustomLines(): { custom: TeamRules['customPatterns']; bad: string[] } {
  const custom: TeamRules['customPatterns'] = [];
  const bad: string[] = [];
  for (const line of ($('optCustom') as HTMLTextAreaElement).value.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const bar = t.indexOf('|');
    if (bar < 0) {
      bad.push(t);
      continue;
    }
    const name = t.slice(0, bar).trim();
    const regex = t.slice(bar + 1).trim();
    try {
      new RegExp(regex, 'g');
      custom.push({ name, regex, type: 'CUSTOM' });
    } catch {
      bad.push(t);
    }
  }
  return { custom, bad };
}

function applySettings(): void {
  const s = session.settings;
  s.guessNames = ($('optGuess') as HTMLInputElement).checked;
  applyModel();
  s.firstNamesAlone = ($('optFirst') as HTMLInputElement).checked;
  s.maskAllDates = ($('optDates') as HTMLInputElement).checked;
  s.strict = ($('optStrict') as HTMLInputElement).checked;
  s.profiles = checkedProfiles();
  s.allowlist = ($('optAllow') as HTMLTextAreaElement).value.split('\n').map((l) => l.trim()).filter(Boolean);
  const { custom, bad } = parseCustomLines();
  s.customPatterns = [...(teamRules?.customPatterns ?? []), ...custom];
  s.columnRules = teamRules?.columnRules ?? [];
  setStatus('settingsStatus', bad.length ? `Saved, but ${bad.length} pattern line(s) were skipped because they are not valid: ${bad.join('; ')}` : 'Saved.', bad.length ? 'warn' : 'ok');
  void rerun();
}
$('settingsApply').addEventListener('click', applySettings);

/* ---------- team rules file ---------- */
function showRulesChip(): void {
  $('rulesClear').classList.toggle('hidden', !teamRules);
}

$('rulesSave').addEventListener('click', async () => {
  const pass = ($('rulesPass') as HTMLInputElement).value;
  try {
    const rules: TeamRules = {
      ...emptyRules(),
      name: teamRules?.name ?? 'Team rules',
      note: teamRules?.note ?? '',
      roster: ($('rosterText') as HTMLTextAreaElement).value,
      profiles: checkedProfiles(),
      allowlist: ($('optAllow') as HTMLTextAreaElement).value.split('\n').map((l) => l.trim()).filter(Boolean),
      customPatterns: [...(teamRules?.customPatterns ?? []), ...parseCustomLines().custom],
      columnRules: teamRules?.columnRules ?? [],
      strict: ($('optStrict') as HTMLInputElement).checked,
      maskAllDates: ($('optDates') as HTMLInputElement).checked,
      firstNamesAlone: ($('optFirst') as HTMLInputElement).checked,
      guessNames: ($('optGuess') as HTMLInputElement).checked,
    };
    const file = await sealRules(rules, pass);
    download(`controlwright-redact-rules-${rules.updated}.cwrules`, file, 'application/json');
    setStatus('rulesStatus', 'Saved. Send the passphrase to your team by a different route than the file.', 'ok');
  } catch (err) {
    setStatus('rulesStatus', err instanceof RulesError ? err.message : `Could not save: ${(err as Error).message}`, err instanceof RulesError ? 'warn' : 'bad');
  }
});

$('rulesFile').addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  const pass = ($('rulesPass') as HTMLInputElement).value;
  if (!pass) return setStatus('rulesStatus', 'Type the passphrase first, then open the file again.', 'warn');
  try {
    const { rules, warnings } = await openRules(await f.text(), pass);
    teamRules = { ...rules, customPatterns: rules.customPatterns, columnRules: rules.columnRules };
    ($('rosterText') as HTMLTextAreaElement).value = rules.roster;
    ($('optAllow') as HTMLTextAreaElement).value = rules.allowlist.join('\n');
    ($('optCustom') as HTMLTextAreaElement).value = '';
    ($('optGuess') as HTMLInputElement).checked = rules.guessNames;
    ($('optFirst') as HTMLInputElement).checked = rules.firstNamesAlone;
    ($('optDates') as HTMLInputElement).checked = rules.maskAllDates;
    ($('optStrict') as HTMLInputElement).checked = rules.strict;
    for (const id of PROFILE_IDS) ($(`prof-${id}`) as HTMLInputElement).checked = rules.profiles.includes(id);
    applyRoster();
    applySettings();
    showRulesChip();
    const bits = [`${rules.profiles.length} industry ${rules.profiles.length === 1 ? 'profile' : 'profiles'}`, `${rules.customPatterns.length} patterns`, `${rules.allowlist.length} never hide`];
    setStatus('rulesStatus', `Loaded "${rules.name}" from ${rules.updated}: ${bits.join(', ')}.${warnings.length ? ' ' + warnings.join(' ') : ''}`, warnings.length ? 'warn' : 'ok');
  } catch (err) {
    setStatus('rulesStatus', err instanceof RulesError ? err.message : `Could not open: ${(err as Error).message}`, 'bad');
  }
});

$('rulesClear').addEventListener('click', () => {
  teamRules = null;
  showRulesChip();
  applySettings();
  setStatus('rulesStatus', 'Stopped using the loaded rules. The client list and the other boxes are as you left them.', 'ok');
});

/* ---------- scrub: text ---------- */
type FileDoc =
  | { kind: 'csv'; name: string; text: string; plan: TablePlan; rows: string[][] }
  | { kind: 'xlsx'; name: string; data: Uint8Array; plans: SheetPlan[] }
  | { kind: 'docx'; name: string; data: Uint8Array };

let fileDoc: FileDoc | null = null;
let lastText: string | null = null;
let overrides: Overrides = { keep: [], mask: [] };
let runToken = 0;
const input = $('input') as HTMLTextAreaElement;
const TYPE_LABEL: Record<string, string> = Object.fromEntries(
  Object.entries(TYPE_WORDS).map(([t, w]) => [t, w[1].charAt(0).toUpperCase() + w[1].slice(1)]),
);

input.addEventListener('input', () => {
  if (fileDoc) {
    fileDoc = null;
    $('tableResult').classList.add('hidden');
    input.readOnly = false;
  }
});

$('scrubBtn').addEventListener('click', async () => {
  if (fileDoc) {
    await runFile();
    return;
  }
  const text = input.value;
  if (!text.trim()) {
    setStatus('status', 'Paste some text or open a file first.', 'warn');
    return;
  }
  if (text !== lastText) {
    session.checkpoint();
    overrides = { keep: [], mask: [] };
    lastText = text;
  }
  await runText();
});

/** What the last text run did, kept so an audit receipt can be made from it. Holds no values beyond this tab's memory. */
let textRun: { input: string; output: string; counts: Partial<Record<EntityType, number>>; leftovers: number; maskedByHand: number } | null = null;
type ReceiptSource = { kind: 'text' | 'csv' | 'xlsx' | 'docx'; input: string | Uint8Array | ArrayBuffer; output: string | Uint8Array | ArrayBuffer; counts: Partial<Record<EntityType, number>>; leftovers: number; maskedByHand: number };
async function downloadReceipt(src: ReceiptSource): Promise<void> {
  const bytes = (d: string | Uint8Array | ArrayBuffer): string | Uint8Array => (d instanceof ArrayBuffer ? new Uint8Array(d) : d);
  const receipt = await session.receipt({ kind: src.kind, input: bytes(src.input), output: bytes(src.output), counts: src.counts, leftovers: src.leftovers, maskedByHand: src.maskedByHand, teamRulesFile: teamRules !== null, appVersion: __VERSION__ });
  download(`controlwright-receipt-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`, JSON.stringify(receipt, null, 2) + '\n', 'application/json');
}

async function runText(): Promise<void> {
  const my = ++runToken;
  const text = input.value;
  setStatus('status', 'Working…');
  session.rollback();
  let res: Awaited<ReturnType<typeof session.scrubText>>;
  try {
    res = await session.scrubText(text, overrides);
  } catch (err) {
    setStatus('status', (err as Error).message, 'bad');
    return;
  }
  if (my !== runToken) return;
  $('tableResult').classList.add('hidden');
  $('textResult').classList.remove('hidden');
  ($('output') as HTMLTextAreaElement).value = res.text;
  textRun = { input: text, output: res.text, counts: res.counts, leftovers: res.leftovers.length, maskedByHand: (overrides.mask ?? []).length };

  const review = $('review');
  review.replaceChildren();
  let pos = 0;
  for (const sp of res.spans) {
    if (sp.start > pos) review.append(text.slice(pos, sp.start));
    const m = el('mark', { class: `m t-${sp.type}${sp.confidence < 0.7 ? ' lo' : ''}`, title: `${sp.reason ?? sp.type} (${sp.token}). Click to leave this visible.`, tabindex: 0, role: 'button' }, sp.original);
    const keep = () => {
      overrides.keep = [...(overrides.keep ?? []), sp.original];
      void runText();
    };
    m.addEventListener('click', keep);
    m.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter' || (e as KeyboardEvent).key === ' ') {
        e.preventDefault();
        keep();
      }
    });
    review.append(m);
    pos = sp.end;
  }
  if (pos < text.length) review.append(text.slice(pos));

  const counts = $('counts');
  counts.replaceChildren();
  const total = res.spans.length;
  counts.append(el('span', { class: 'chip ok', text: `${total} masked` }));
  for (const [t, n] of Object.entries(res.counts)) counts.append(el('span', { class: 'chip', text: `${TYPE_LABEL[t] ?? t}: ${n}` }));

  const kept = $('kept');
  kept.replaceChildren();
  const chips: Node[] = [];
  (overrides.keep ?? []).forEach((k, i) => chips.push(el('button', { type: 'button', title: 'Hide this again', onclick: () => { overrides.keep!.splice(i, 1); void runText(); } }, `Visible: ${k} ✕`)));
  (overrides.mask ?? []).forEach((m, i) => chips.push(el('button', { type: 'button', title: 'Stop hiding this', onclick: () => { overrides.mask!.splice(i, 1); void runText(); } }, `Hidden by you: ${m.text} ✕`)));
  kept.classList.toggle('hidden', chips.length === 0);
  for (const c of chips) kept.append(c);

  renderLeftovers($('leftovers'), res.leftovers, (t, type) => {
    overrides.mask = [...(overrides.mask ?? []), { text: t, type }];
    void runText();
  });
  setStatus('status', total ? 'Review the highlights, then copy the scrubbed text.' : 'Nothing was found to mask. Check the text and your client list.', total ? 'ok' : 'warn');
}

function renderLeftovers(box: HTMLElement, leftovers: Array<{ text: string; reason: string; severity: 'high' | 'low' }>, onMask: (text: string, type: EntityType) => void): void {
  box.replaceChildren();
  if (!leftovers.length) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.append(el('h3', { text: `Check these ${leftovers.length} before you send` }), el('p', { class: 'muted small', text: 'These words are still visible and might be names or numbers that were missed.' }));
  const seen = new Set<string>();
  const ul = el('ul');
  for (const l of leftovers) {
    const key = l.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ul.append(
      el(
        'li',
        {},
        el('strong', { text: l.text }),
        ` ${l.reason} `,
        el('button', { type: 'button', onclick: () => onMask(l.text, /@/.test(l.text) ? 'EMAIL' : /\d/.test(l.text) ? 'ACCOUNT' : 'NAME') }, 'Mask it'),
      ),
    );
  }
  box.append(ul);
}

$('maskSelBtn').addEventListener('click', () => {
  const sel = window.getSelection();
  const review = $('review');
  const text = sel?.toString().trim() ?? '';
  if (!sel || !text || !sel.anchorNode || !review.contains(sel.anchorNode)) {
    setStatus('status', 'Select some text in the review box first.', 'warn');
    return;
  }
  const type = ($('maskType') as HTMLSelectElement).value as EntityType;
  overrides.mask = [...(overrides.mask ?? []), { text, type }];
  overrides.keep = (overrides.keep ?? []).filter((k) => k.toLowerCase() !== text.toLowerCase());
  sel.removeAllRanges();
  void runText();
});

$('copyBtn').addEventListener('click', () => void copy(($('output') as HTMLTextAreaElement).value, 'status'));
$('receiptBtn').addEventListener('click', () => {
  if (textRun) void downloadReceipt({ kind: 'text', ...textRun });
});
$('saveTxtBtn').addEventListener('click', () => download('scrubbed.txt', ($('output') as HTMLTextAreaElement).value, 'text/plain'));
$('clearBtn').addEventListener('click', () => {
  input.value = '';
  input.readOnly = false;
  fileDoc = null;
  lastText = null;
  overrides = { keep: [], mask: [] };
  $('textResult').classList.add('hidden');
  $('tableResult').classList.add('hidden');
  setStatus('status', '');
});

async function rerun(): Promise<void> {
  if (fileDoc) return; // The person presses Mask again after changing a table.
  if (lastText !== null && input.value === lastText && !$('textResult').classList.contains('hidden')) await runText();
}

/* ---------- scrub: files ---------- */
$('fileInput').addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  if (f.size > MAX_BYTES) {
    setStatus('status', 'That file is larger than 40 MB. Split it first.', 'bad');
    return;
  }
  setStatus('status', 'Reading the file…');
  try {
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.xlsx')) {
      session.checkpoint();
      session.manualTerms = [];
      const data = new Uint8Array(await f.arrayBuffer());
      const plans = await session.planXlsx(data);
      fileDoc = { kind: 'xlsx', name: f.name, data, plans };
      input.value = `[${f.name} is loaded. Check the column choices below, then press Scrub.]`;
      input.readOnly = true;
    } else if (lower.endsWith('.docx')) {
      session.checkpoint();
      session.manualTerms = [];
      if (!session.license.limits.docx) throw new Error(describeLimit('docx', session.license));
      fileDoc = { kind: 'docx', name: f.name, data: new Uint8Array(await f.arrayBuffer()) };
      input.value = `[${f.name} is loaded. Press Scrub. Text in the body, headers, footers, notes and comments is masked and the formatting is kept.]`;
      input.readOnly = true;
      $('textResult').classList.add('hidden');
      lastText = null;
      renderPlans();
      setStatus('status', 'Loaded. Press Scrub.', 'ok');
      return;
    } else if (lower.endsWith('.pdf')) {
      const pdf = await session.readPdf(new Uint8Array(await f.arrayBuffer()));
      fileDoc = null;
      input.readOnly = false;
      $('tableResult').classList.add('hidden');
      $('textResult').classList.add('hidden');
      lastText = null;
      if (!pdf.text.trim()) {
        input.value = '';
        setStatus('status', 'No text was found in this PDF. It is probably a scan. This page cannot read scans. The command line program and the local server can, and they keep everything on your computer.', 'bad');
        return;
      }
      input.value = pdf.text;
      const skipped = pdf.emptyPages.length ? ` Page${pdf.emptyPages.length === 1 ? '' : 's'} ${pdf.emptyPages.join(', ')} had no text and ${pdf.emptyPages.length === 1 ? 'was' : 'were'} skipped. Scanned pages are not read in this page.` : '';
      setStatus('status', `Read ${pdf.pages} page${pdf.pages === 1 ? '' : 's'}. The text is below. Press Scrub.${skipped}`, pdf.emptyPages.length ? 'warn' : 'ok');
      return;
    } else if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
      session.checkpoint();
      session.manualTerms = [];
      const text = await f.text();
      const { plan, rows } = await session.planCsv(text);
      fileDoc = { kind: 'csv', name: f.name, text, plan, rows };
      input.value = rows.length > 400 ? text.split('\n').slice(0, 400).join('\n') + '\n…' : text;
      input.readOnly = true;
    } else {
      input.value = await f.text();
      input.readOnly = false;
      fileDoc = null;
      $('tableResult').classList.add('hidden');
      setStatus('status', 'Loaded. Press Scrub.');
      return;
    }
    $('textResult').classList.add('hidden');
    lastText = null;
    renderPlans();
    setStatus('status', 'Check what each column will do, then press Scrub.', 'ok');
  } catch (err) {
    fileDoc = null;
    setStatus('status', `Could not read that file: ${(err as Error).message}`, 'bad');
  }
});

const ACTIONS: Array<[ColumnAction, string]> = [['mask', 'Mask every value'], ['keep', 'Keep (numbers and securities)'], ['scan', 'Scan for personal data']];
const COL_TYPES: Array<[EntityType, string]> = [['NAME', 'Name'], ['ACCOUNT', 'Account'], ['SSN', 'SSN or tax ID'], ['EIN', 'EIN'], ['EMAIL', 'Email'], ['PHONE', 'Phone'], ['ADDRESS', 'Address'], ['DOB', 'Birth date'], ['ROUTING', 'Routing'], ['CUSTOM', 'Other']];

function planEditor(title: string, plan: TablePlan): HTMLElement {
  const box = el('div', { class: 'plan' });
  if (title) box.append(el('h3', { text: title }));
  if (plan.headerRow < 0) {
    box.append(el('p', { class: 'note', text: 'No header row was found, so every cell will be scanned for personal data.' }));
    return box;
  }
  box.append(el('p', { class: 'muted small', text: `Header row found on line ${plan.headerRow + 1}. Lines above it are scanned like free text.` }));
  const table = el('table');
  table.append(el('thead', {}, el('tr', {}, el('th', { text: 'Column' }), el('th', { text: 'Example' }), el('th', { text: 'What to do' }), el('th', { text: 'Type' }))));
  const body = el('tbody');
  for (const col of plan.columns) {
    const act = el('select', { 'aria-label': `Action for ${col.header || 'column ' + (col.index + 1)}` }) as HTMLSelectElement;
    for (const [v, label] of ACTIONS) act.append(el('option', { value: v, text: label }));
    act.value = col.action;
    const typ = el('select', { 'aria-label': `Type for ${col.header || 'column ' + (col.index + 1)}` }) as HTMLSelectElement;
    for (const [v, label] of COL_TYPES) typ.append(el('option', { value: v, text: label }));
    typ.value = col.type ?? 'NAME';
    const syncType = () => typ.classList.toggle('hidden', act.value !== 'mask');
    act.addEventListener('change', () => {
      col.action = act.value as ColumnAction;
      if (col.action === 'mask' && !col.type) col.type = 'NAME';
      syncType();
    });
    typ.addEventListener('change', () => {
      col.type = typ.value as EntityType;
    });
    syncType();
    body.append(el('tr', {}, el('td', { text: col.header || `(column ${col.index + 1})`, title: col.reason }), el('td', { class: 'muted', text: col.sample[0] ?? '' }), el('td', {}, act), el('td', {}, typ)));
  }
  table.append(body);
  box.append(el('div', { class: 'tbl' }, table));
  return box;
}

function renderPlans(): void {
  const host = $('tableResult');
  host.replaceChildren();
  host.classList.remove('hidden');
  if (!fileDoc) return;
  host.append(el('h3', { text: fileDoc.name }));
  if (fileDoc.kind === 'csv') host.append(planEditor('', fileDoc.plan));
  else if (fileDoc.kind === 'xlsx') for (const sp of fileDoc.plans) host.append(planEditor(`Sheet: ${sp.name}`, sp.plan));
  host.append(el('div', { id: 'tableOut' }));
}

async function runFile(): Promise<void> {
  if (!fileDoc) return;
  const my = ++runToken;
  const out = document.getElementById('tableOut') ?? $('tableResult');
  out.replaceChildren(el('p', { class: 'muted', text: 'Masking…' }));
  session.rollback();
  try {
    if (fileDoc.kind === 'csv') {
      const r = await session.scrubCsv(fileDoc.text, fileDoc.plan);
      if (my !== runToken) return;
      out.replaceChildren(summaryChips(r.report.cellsChanged, r.report.counts), ...notes(r.report.notes), previewTable(r.text), downloadRow(`${baseName(fileDoc.name)}.masked.csv`, r.text, 'text/csv', { kind: 'csv', input: fileDoc.text, output: r.text, counts: r.report.counts, leftovers: r.leftovers.length, maskedByHand: session.manualTerms.length }), el('div', { id: 'fileLeft', class: 'leftovers hidden' }));
      renderLeftovers($('fileLeft'), r.leftovers, (t, type) => {
        session.manualTerms.push({ text: t, type });
        void runFile();
      });
    } else if (fileDoc.kind === 'docx') {
      const r = await session.scrubDocx(fileDoc.data);
      if (my !== runToken) return;
      const pre = el('pre', { class: 'docpreview', text: r.preview.length > 6000 ? r.preview.slice(0, 6000) + '\n…' : r.preview });
      out.replaceChildren(
        summaryChips(r.report.items, r.report.counts, 'items masked'),
        ...notes(r.report.warnings),
        el('p', { class: 'muted small', text: 'Author names, document properties and the thumbnail were removed as well. Formatting is kept. Open the file and read it before you share it.' }),
        el('h3', { text: 'Preview of the masked text' }),
        pre,
        downloadRow(`${baseName(fileDoc.name)}.masked.docx`, r.buffer, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', { kind: 'docx', input: fileDoc.data, output: r.buffer, counts: r.report.counts, leftovers: r.leftovers.length, maskedByHand: session.manualTerms.length }),
        el('div', { id: 'fileLeft', class: 'leftovers hidden' }),
      );
      renderLeftovers($('fileLeft'), r.leftovers, (t, type) => {
        session.manualTerms.push({ text: t, type });
        void runFile();
      });
    } else {
      const r = await session.scrubXlsx(fileDoc.data, fileDoc.plans);
      if (my !== runToken) return;
      const kids: Node[] = [];
      for (const sh of r.sheets) {
        kids.push(el('h3', { text: `Sheet: ${sh.name}` }), summaryChips(sh.report.cellsChanged, sh.report.counts), ...notes(sh.report.notes));
      }
      kids.unshift(el('p', { class: 'muted small', text: 'Sheet names, cell notes, headers, footers and document properties were scrubbed as well. Formulas keep their last calculated value.' }));
      const xlsxCounts: Partial<Record<EntityType, number>> = {};
      for (const sh of r.sheets) for (const [t, n] of Object.entries(sh.report.counts)) xlsxCounts[t as EntityType] = (xlsxCounts[t as EntityType] ?? 0) + (n ?? 0);
      kids.push(downloadRow(`${baseName(fileDoc.name)}.masked.xlsx`, r.buffer, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', { kind: 'xlsx', input: fileDoc.data, output: r.buffer, counts: xlsxCounts, leftovers: 0, maskedByHand: 0 }));
      out.replaceChildren(...kids);
    }
    setStatus('status', 'Done. Download the masked file below.', 'ok');
  } catch (err) {
    out.replaceChildren(el('p', { class: 'note', text: `Could not mask this file: ${(err as Error).message}` }));
    setStatus('status', 'The file could not be masked.', 'bad');
  }
}

function summaryChips(changed: number, counts: Partial<Record<EntityType, number>>, what = 'cells changed'): HTMLElement {
  const d = el('div', { class: 'counts' }, el('span', { class: 'chip ok', text: `${changed} ${what}` }));
  for (const [t, n] of Object.entries(counts)) d.append(el('span', { class: 'chip', text: `${TYPE_LABEL[t] ?? t}: ${n}` }));
  return d;
}
const notes = (list: string[]): Node[] => list.map((n) => el('p', { class: 'note', text: n }));
function downloadRow(name: string, data: BlobPart, type: string, receipt?: ReceiptSource): HTMLElement {
  const row = el('div', { class: 'row gap wrap tools' }, el('button', { class: 'btn primary', type: 'button', onclick: () => download(name, data, type) }, `Download ${name}`));
  if (receipt) row.append(el('button', { class: 'btn secondary', type: 'button', title: 'Counts, settings and fingerprints of this run. It holds no client values.', onclick: () => void downloadReceipt(receipt) }, 'Download audit receipt'));
  return row;
}
function previewTable(csvText: string): HTMLElement {
  const rows = parseCsv(csvText).rows.slice(0, 25);
  const table = el('table');
  const body = el('tbody');
  for (const r of rows) body.append(el('tr', {}, ...r.map((c) => el('td', { class: /\[[A-Z]+_\d+/.test(c) ? 'mask' : '', text: c, title: c }))));
  table.append(body);
  return el('div', {}, el('h3', { text: 'Preview of the masked file' }), el('div', { class: 'tbl' }, table));
}

/* ---------- restore and key file ---------- */
$('restoreBtn').addEventListener('click', () => {
  const text = ($('restoreIn') as HTMLTextAreaElement).value;
  if (!text.trim()) {
    setStatus('restoreStatus', 'Paste the AI response first.', 'warn');
    return;
  }
  if (session.vault.size === 0) setStatus('restoreStatus', 'This tab has no saved values yet. Scrub something first, or open your key file.', 'warn');
  const r = session.restore(text);
  ($('restoreOut') as HTMLTextAreaElement).value = r.text;
  if (session.vault.size === 0) return;
  setStatus('restoreStatus', r.unknown.length ? `Restored ${r.replaced}. These tokens are not in the key and were left as they are: ${r.unknown.join(', ')}` : `Restored ${r.replaced} value${r.replaced === 1 ? '' : 's'}.`, r.unknown.length ? 'warn' : 'ok');
});
$('restoreCopy').addEventListener('click', () => void copy(($('restoreOut') as HTMLTextAreaElement).value, 'restoreStatus'));

$('vaultExport').addEventListener('click', async () => {
  const pass = ($('vaultPass') as HTMLInputElement).value;
  if (session.vault.size === 0) return setStatus('vaultStatus', 'There is nothing to save yet.', 'warn');
  if (pass.length < 12) return setStatus('vaultStatus', 'Use a passphrase of at least 12 characters. Nobody can recover it for you.', 'warn');
  try {
    const file = await session.vault.encrypt(pass);
    const stamp = new Date().toISOString().slice(0, 10);
    download(`controlwright-redact-key-${stamp}.crkey`, file, 'application/json');
    setStatus('vaultStatus', 'Saved. Keep the file and the passphrase apart.', 'ok');
  } catch (err) {
    setStatus('vaultStatus', `Could not save: ${(err as Error).message}`, 'bad');
  }
});
$('vaultFile').addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  const pass = ($('vaultPass') as HTMLInputElement).value;
  if (!pass) return setStatus('vaultStatus', 'Type the passphrase first, then open the file again.', 'warn');
  try {
    const v = await Vault.decrypt(await f.text(), pass);
    session.vault.mergeFrom(v);
    session.checkpoint();
    setStatus('vaultStatus', `Opened. ${v.size} values are ready to restore.`, 'ok');
  } catch (err) {
    setStatus('vaultStatus', (err as Error).message, 'bad');
  }
});
let confirmClear = false;
$('vaultClear').addEventListener('click', () => {
  const b = $('vaultClear');
  if (!confirmClear) {
    confirmClear = true;
    b.textContent = 'Click again to erase';
    setTimeout(() => {
      confirmClear = false;
      b.textContent = 'Forget everything in this tab';
    }, 4000);
    return;
  }
  confirmClear = false;
  b.textContent = 'Forget everything in this tab';
  session.vault.clear();
  session.manualTerms = [];
  session.checkpoint();
  for (const id of ['input', 'output', 'restoreIn', 'restoreOut', 'rosterText']) (document.getElementById(id) as HTMLTextAreaElement).value = '';
  session.setRoster('');
  lastText = null;
  fileDoc = null;
  input.readOnly = false;
  $('textResult').classList.add('hidden');
  $('tableResult').classList.add('hidden');
  $('rosterChip').textContent = 'none';
  $('rosterChip').classList.remove('ok');
  setStatus('vaultStatus', 'Everything in this tab was erased.', 'ok');
});

session.checkpoint();
