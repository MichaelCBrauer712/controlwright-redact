import { PROFILE_IDS, PROFILES } from '../core/profiles.js';
import { RulesError, openRules } from '../core/rules.js';
import { seal, unseal } from './seal.js';
import { DEFAULT_SETTINGS, STORE, type EngineReply, type EngineRequest, type EngineStatus, type ExtSettings, type TeamExtras, type Wire } from './protocol.js';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function engine(req: EngineRequest): Promise<EngineReply> {
  try {
    return ((await chrome.runtime.sendMessage({ cw: 'engine', req } satisfies Wire<EngineRequest>)) as EngineReply | undefined) ?? { ok: false, error: 'The engine did not answer.' };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

function say(id: string, text: string, kind: '' | 'good' | 'bad' = ''): void {
  const p = $(id);
  p.textContent = text;
  p.className = `muted ${kind}`.trim();
}

function line(kind: 'ok' | 'warn' | 'bad', text: string): HTMLLIElement {
  const li = document.createElement('li');
  const dot = document.createElement('span');
  dot.className = `dot ${kind}`;
  const t = document.createElement('span');
  t.textContent = text;
  li.append(dot, t);
  return li;
}

let status: EngineStatus | null = null;

async function refresh(): Promise<void> {
  const r = await engine({ op: 'status' });
  if (!r.ok || !r.status) {
    $('status').replaceChildren(line('bad', r.ok ? 'The engine did not report.' : r.error));
    return;
  }
  status = r.status;
  $('version').textContent = `v${status.version}`;
  const items: HTMLLIElement[] = [
    line(status.model === 'ready' ? 'ok' : 'warn', status.model === 'ready' ? 'Name model running in this browser.' : status.modelMessage),
  ];
  const rosterText: Record<EngineStatus['roster'], [Parameters<typeof line>[0], string]> = {
    none: ['warn', 'No client list. Names are found by the name model and rules only.'],
    locked: ['warn', status.rosterMessage || 'Client list is locked. Enter the passphrase to unlock it.'],
    ready: ['ok', `Client list loaded (${status.rosterLines} ${status.rosterLines === 1 ? 'person' : 'people'}).`],
    error: ['bad', status.rosterMessage || 'The client list could not be used.'],
  };
  items.push(line(...rosterText[status.roster]));
  for (const w of status.rosterWarnings ?? []) items.push(line('warn', w));
  items.push(line('ok', `${status.tokens} token${status.tokens === 1 ? '' : 's'} remembered this browser session.`));
  $('status').replaceChildren(...items);
  $('licenseInfo').textContent = status.license.message;
}

/**
 * After the engine is told to reload, it answers a status request a moment before its new client list state is in place.
 * Ask again until the state has moved on from the old one, so the status line never keeps showing the list as it was.
 */
async function refreshUntil(changed: (s: EngineStatus) => boolean): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await refresh();
    if (!status || changed(status)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function loadRosterBox(): Promise<void> {
  const local = await chrome.storage.local.get(STORE.rosterBlob);
  const session = await chrome.storage.session.get(STORE.rosterPass);
  const blob = local[STORE.rosterBlob] as string | undefined;
  const pass = session[STORE.rosterPass] as string | undefined;
  const box = $<HTMLTextAreaElement>('roster');
  if (!blob) {
    box.value = '';
    box.disabled = false;
    say('rosterMsg', 'No client list saved yet.');
    return;
  }
  if (!pass) {
    box.value = '';
    box.disabled = true;
    say('rosterMsg', 'A client list is saved and locked. Enter the passphrase and press Unlock.');
    return;
  }
  try {
    box.value = await unseal(blob, pass);
    box.disabled = false;
    say('rosterMsg', 'Unlocked for this browser session.', 'good');
  } catch {
    box.value = '';
    box.disabled = true;
    say('rosterMsg', 'The saved passphrase no longer opens the list. Enter it again.', 'bad');
  }
}

async function loadSettings(): Promise<void> {
  const s: ExtSettings = { ...DEFAULT_SETTINGS, ...((await chrome.storage.local.get(STORE.settings))[STORE.settings] as Partial<ExtSettings> | undefined) };
  for (const k of Object.keys(DEFAULT_SETTINGS) as Array<keyof ExtSettings>) {
    const box = $<HTMLInputElement>(k);
    box.checked = s[k];
    box.addEventListener('change', async () => {
      const cur: ExtSettings = { ...DEFAULT_SETTINGS, ...((await chrome.storage.local.get(STORE.settings))[STORE.settings] as Partial<ExtSettings> | undefined) };
      cur[k] = box.checked;
      await chrome.storage.local.set({ [STORE.settings]: cur });
      await engine({ op: 'reload' });
    });
  }
}

async function loadProfiles(): Promise<void> {
  const on = new Set(((await chrome.storage.local.get(STORE.profiles))[STORE.profiles] as string[] | undefined) ?? []);
  const box = $('profileList');
  box.replaceChildren();
  for (const id of PROFILE_IDS) {
    const label = document.createElement('label');
    label.className = 'check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = `prof-${id}`;
    cb.checked = on.has(id);
    cb.addEventListener('change', async () => {
      const cur = new Set(((await chrome.storage.local.get(STORE.profiles))[STORE.profiles] as string[] | undefined) ?? []);
      if (cb.checked) cur.add(id);
      else cur.delete(id);
      await chrome.storage.local.set({ [STORE.profiles]: PROFILE_IDS.filter((p) => cur.has(p)) });
      await engine({ op: 'reload' });
    });
    label.append(cb, ` ${PROFILES[id].name}`);
    label.title = PROFILES[id].summary;
    box.append(label);
  }
}

async function showTeam(): Promise<void> {
  const team = (await chrome.storage.local.get(STORE.team))[STORE.team] as TeamExtras | undefined;
  if (team) say('rulesMsg', `Using "${team.name}" from ${team.updated}.`, 'good');
}

async function main(): Promise<void> {
  await loadSettings();
  await loadProfiles();
  await showTeam();
  await refresh();
  await loadRosterBox();
  try {
    const cmds = await chrome.commands.getAll();
    for (const c of cmds) {
      if (c.name === 'mask-prompt' && c.shortcut) $('keyMask').textContent = c.shortcut;
      if (c.name === 'mask-field' && c.shortcut) $('keyField').textContent = c.shortcut;
      if (c.name === 'restore-reply' && c.shortcut) $('keyRestore').textContent = c.shortcut;
    }
  } catch {
    /* keep the suggested keys */
  }

  $('saveRoster').addEventListener('click', async () => {
    const text = $<HTMLTextAreaElement>('roster').value;
    const typed = $<HTMLInputElement>('pass').value;
    const pass = typed || ((await chrome.storage.session.get(STORE.rosterPass))[STORE.rosterPass] as string | undefined) || '';
    if (!text.trim()) return say('rosterMsg', 'The list is empty. Use Remove to delete a saved list.', 'bad');
    if (pass.length < 8) return say('rosterMsg', 'Choose a passphrase of at least 8 characters. It is not stored; you will enter it once per browser session.', 'bad');
    await chrome.storage.local.set({ [STORE.rosterBlob]: await seal(text, pass) });
    await chrome.storage.session.set({ [STORE.rosterPass]: pass });
    $<HTMLInputElement>('pass').value = '';
    const r = await engine({ op: 'reload' });
    await refresh();
    const notes = status?.rosterWarnings?.length ?? 0;
    say('rosterMsg', r.ok ? `Saved encrypted and loaded.${notes ? ' Notes about the list are in the status above.' : ''}` : r.error, r.ok ? 'good' : 'bad');
    if (status?.roster === 'error') say('rosterMsg', status.rosterMessage, 'bad');
  });

  $('unlock').addEventListener('click', async () => {
    const pass = $<HTMLInputElement>('pass').value;
    const blob = (await chrome.storage.local.get(STORE.rosterBlob))[STORE.rosterBlob] as string | undefined;
    if (!blob) return say('rosterMsg', 'There is no saved client list.', 'bad');
    try {
      await unseal(blob, pass);
    } catch (e) {
      return say('rosterMsg', (e as Error).message, 'bad');
    }
    await chrome.storage.session.set({ [STORE.rosterPass]: pass });
    $<HTMLInputElement>('pass').value = '';
    await engine({ op: 'reload' });
    await refreshUntil((s) => s.roster !== 'locked');
    await loadRosterBox();
  });

  $('lock').addEventListener('click', async () => {
    await chrome.storage.session.remove(STORE.rosterPass);
    await engine({ op: 'reload' });
    await refreshUntil((s) => s.roster !== 'ready');
    await loadRosterBox();
  });

  $('removeRoster').addEventListener('click', async () => {
    await chrome.storage.local.remove(STORE.rosterBlob);
    await chrome.storage.session.remove(STORE.rosterPass);
    await engine({ op: 'reload' });
    await refresh();
    await loadRosterBox();
  });

  $('openRules').addEventListener('click', () => {
    if (!$<HTMLInputElement>('rulesPass').value) return say('rulesMsg', 'Type the passphrase first, then choose the file.', 'bad');
    $<HTMLInputElement>('rulesFile').click();
  });
  $('rulesFile').addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const pass = $<HTMLInputElement>('rulesPass').value;
    try {
      const { rules, warnings } = await openRules(await f.text(), pass);
      const team: TeamExtras = { name: rules.name, updated: rules.updated, allowlist: rules.allowlist, customPatterns: rules.customPatterns, columnRules: rules.columnRules, guessNames: rules.guessNames };
      const cur: ExtSettings = { ...DEFAULT_SETTINGS, ...((await chrome.storage.local.get(STORE.settings))[STORE.settings] as Partial<ExtSettings> | undefined) };
      await chrome.storage.local.set({
        [STORE.team]: team,
        [STORE.profiles]: rules.profiles,
        [STORE.settings]: { ...cur, strict: rules.strict, maskAllDates: rules.maskAllDates, firstNamesAlone: rules.firstNamesAlone },
        ...(rules.roster.trim() ? { [STORE.rosterBlob]: await seal(rules.roster, pass) } : {}),
      });
      if (rules.roster.trim()) await chrome.storage.session.set({ [STORE.rosterPass]: pass });
      $<HTMLInputElement>('rulesPass').value = '';
      await engine({ op: 'reload' });
      for (const k of Object.keys(DEFAULT_SETTINGS) as Array<keyof ExtSettings>) $<HTMLInputElement>(k).checked = k === 'strict' ? rules.strict : k === 'maskAllDates' ? rules.maskAllDates : k === 'firstNamesAlone' ? rules.firstNamesAlone : cur[k];
      await Promise.all([loadProfiles(), refresh(), loadRosterBox()]);
      say('rulesMsg', `Loaded "${rules.name}" from ${rules.updated}.${warnings.length ? ' ' + warnings.join(' ') : ''}`, warnings.length ? 'bad' : 'good');
    } catch (err) {
      say('rulesMsg', err instanceof RulesError ? err.message : `Could not open the file: ${(err as Error).message}`, 'bad');
    }
  });
  $('dropRules').addEventListener('click', async () => {
    await chrome.storage.local.remove(STORE.team);
    await engine({ op: 'reload' });
    say('rulesMsg', 'Stopped using the team rules. Industries and the client list stay as they are.', 'good');
  });

  $('clear').addEventListener('click', async () => {
    const r = await engine({ op: 'clear' });
    await refresh();
    say('clearMsg', r.ok ? 'All tokens forgotten. Replies from earlier prompts can no longer be restored.' : r.error, r.ok ? 'good' : 'bad');
  });

  $('applyLicense').addEventListener('click', async () => {
    const key = $<HTMLInputElement>('licenseKey').value.trim();
    await chrome.storage.local.set({ [STORE.license]: key });
    await engine({ op: 'reload' });
    await refresh();
    say('licenseMsg', key ? 'Applied.' : 'Key removed.', 'good');
  });
  const saved = ((await chrome.storage.local.get(STORE.license))[STORE.license] as string | undefined) ?? '';
  $<HTMLInputElement>('licenseKey').value = saved;

  $('shortcuts').addEventListener('click', () => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

  $('inject').addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return say('injectMsg', 'No page is open in this window.', 'bad');
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      say('injectMsg', 'Ready on this page. The Redact bar is at the bottom right.', 'good');
    } catch {
      say('injectMsg', 'The browser does not allow extensions on this page.', 'bad');
    }
  });
}

void main();
