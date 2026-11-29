import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { homedir } from 'node:os';
import { PROFILE_IDS, PROFILES, Session, Vault, receiptText, type EntityType, type ReceiptKind, checkRules, emptyRules, formatRosterWarnings, isProfileId, openRules, sealRules, type TeamRules } from '../core/index.js';
import { describeLimit, LimitError, type LicenseState } from '../license/license.js';
import { ENFORCED, stateFor } from '../license/config.js';
import { startHttp } from './http.js';
import { loadModelBytes, ocrFiles, uiPath, version, workerPath } from './files.js';
import { TesseractOcr } from '../ocr/tesseract.js';
import { RedactService } from './service.js';

const HELP = `Controlwright Redact ${version()}

Masks client names, IDs and other personal data in text, CSV and Excel files before they go to an AI tool.
Everything runs on this computer. Nothing is sent anywhere.

Usage
  controlwright-redact scrub <file> [options]     mask a .txt, .md, .csv, .xlsx, .docx, .pdf or image file
  controlwright-redact restore <file> --vault <file> [options]
                                                   put the original values back in text an AI returned
  controlwright-redact serve [options]            start the local server and container API
  controlwright-redact rules build|show ...       make or inspect an encrypted team rules file
  controlwright-redact license [--license <file>]  show what the installed license allows
  controlwright-redact version

Options for scrub
  --roster <file>        client list, one person or ID per line
  --profile <list>       industry rules to switch on, comma separated: ${PROFILE_IDS.join(', ')}
  --rules <file>         encrypted team rules file (client list, never hide list, industries, patterns)
  --out <file>           where to write the result (default: <name>.scrubbed.<ext>)
  --vault <file>         write the encrypted key file needed to restore (default: <name>.cwvault)
  --receipt              also write an audit receipt (<out>.receipt.json): counts, settings and fingerprints, no client values
  --label <text>         a note to put on the receipt (do not put a client's name in it)
  --strict               catch more, at the cost of more false masks
  --no-model             rules and client list only, no name model
  --no-ocr               do not read scanned pages or images (they are read by default when the license allows)
  --threads <n>          worker threads for the name model (default: all cores)

Options for restore
  --vault <file>         the key file written by scrub
  --out <file>           where to write the result (default: <name>.restored.<ext>)

License: put the key in a file and pass --license <file>, set CW_LICENSE_FILE, or save it as ~/.controlwright/license.key.
Without a license the demo limits apply (short text, small tables, no Excel, no server).

Team rules: make the file once with
  controlwright-redact rules build --out team.cwrules [--name <text>] [--roster <file>] [--profile <list>]
                                   [--allow <file>] [--patterns <json file>] [--strict] [--all-dates]
and share it. The passphrase comes from the environment variable named by --rules-passphrase-env
(default CW_RULES_PASSPHRASE), at least 12 characters, and should travel by a different route than the file.
rules show <file> prints what a file holds, counts only, no client names.

Passphrase for the key file: set it in the environment variable named by --passphrase-env
(default CW_PASSPHRASE). It is never taken from the command line, so it stays out of shell history.

Options for serve
  --host <addr>          default 127.0.0.1. Anything else needs an API key.
  --port <n>             default 8787
  --api-key-env <name>   environment variable holding the API key (default CW_API_KEY)
  --roster <file>        default client list for new sessions
  --rules <file>         team rules every new session starts from (passphrase as above)
  --threads <n>          worker threads for the name model
`;

function parse(argv: string[]) {
  const flags: Record<string, string | true> = {};
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (['strict', 'no-model', 'no-ocr', 'help', 'all-dates', 'receipt'].includes(k)) flags[k] = true;
      else if (next === undefined || next.startsWith('--')) throw new Error(`--${k} needs a value.`);
      else {
        flags[k] = next;
        i++;
      }
    } else pos.push(a);
  }
  return { flags, pos };
}

/** Industry names from --profile, checked so a typo is an error and not a silently weaker mask. */
function profilesFrom(flags: Record<string, string | true>): string[] | undefined {
  if (typeof flags.profile !== 'string') return undefined;
  const ids = flags.profile.split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
  const bad = ids.filter((p) => !isProfileId(p));
  if (bad.length) throw new Error(`Unknown industry profile: ${bad.join(', ')}. Choose from ${PROFILE_IDS.join(', ')}.`);
  return ids;
}

function rulesPassphrase(flags: Record<string, string | true>): string {
  const name = typeof flags['rules-passphrase-env'] === 'string' ? flags['rules-passphrase-env'] : 'CW_RULES_PASSPHRASE';
  const v = process.env[name];
  if (!v) throw new Error(`Set the team rules passphrase in the environment variable ${name} first.`);
  return v;
}

async function loadRules(flags: Record<string, string | true>): Promise<TeamRules | undefined> {
  if (typeof flags.rules !== 'string') return undefined;
  if (!existsSync(flags.rules)) throw new Error(`Cannot find the rules file ${flags.rules}.`);
  const { rules, warnings } = await openRules(readFileSync(flags.rules, 'utf8'), rulesPassphrase(flags));
  for (const w of warnings) console.error(`Note: ${w}`);
  return rules;
}

function passphrase(flags: Record<string, string | true>): string {
  const name = typeof flags['passphrase-env'] === 'string' ? flags['passphrase-env'] : 'CW_PASSPHRASE';
  const v = process.env[name];
  if (!v) throw new Error(`Set a passphrase in the environment variable ${name} first. It protects the key file.`);
  return v;
}

async function licenseState(flags: Record<string, string | true>): Promise<LicenseState> {
  const file = typeof flags.license === 'string' ? flags.license : process.env.CW_LICENSE_FILE || join(homedir(), '.controlwright', 'license.key');
  let key: string | null = null;
  if (existsSync(file)) key = readFileSync(file, 'utf8');
  else if (typeof flags.license === 'string') throw new Error(`Cannot find the license file ${file}.`);
  return stateFor(key);
}

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tif', '.tiff', '.webp']);

/** The scanned page reader, or undefined when it was switched off or its files are not next to the program. */
function makeOcr(flags: Record<string, string | true>): TesseractOcr | undefined {
  if (flags['no-ocr']) return undefined;
  const files = ocrFiles();
  return files ? new TesseractOcr(files) : undefined;
}

function sibling(file: string, mid: string, newExt?: string): string {
  const ext = extname(file);
  return join(dirname(file), `${basename(file, ext)}.${mid}${newExt ?? ext}`);
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(HELP);
    return 0;
  }
  if (cmd === 'version') {
    console.log(version());
    return 0;
  }
  const { flags, pos } = parse(rest);
  const threads = typeof flags.threads === 'string' ? Math.max(0, parseInt(flags.threads, 10) || 0) : undefined;

  if (cmd === 'license') {
    const s = await licenseState(flags);
    console.log(s.message);
    if (ENFORCED) console.log(`Plan: ${s.plan}${s.daysLeft !== undefined ? `, ${s.daysLeft} day(s) left` : ''}. Local server: ${s.limits.server ? 'yes' : 'no'}. Excel: ${s.limits.xlsx ? 'yes' : 'no'}. Word: ${s.limits.docx ? 'yes' : 'no'}. PDF pages: ${Number.isFinite(s.limits.pdfPages) ? s.limits.pdfPages : 'any'}.`);
    return s.status === 'licensed' ? 0 : 1;
  }

  if (cmd === 'scrub') {
    const file = pos[0];
    if (!file) throw new Error('Give the file to scrub. Example: controlwright-redact scrub notes.txt --roster clients.txt');
    if (!existsSync(file)) throw new Error(`Cannot find ${file}.`);
    const pass = passphrase(flags);
    const modelBytes = flags['no-model'] ? null : loadModelBytes();
    if (!flags['no-model'] && !modelBytes) console.error('Note: the name model file was not found, so only rules and the client list are used.');
    const license = await licenseState(flags);
    const rules = await loadRules(flags);
    const profiles = profilesFrom(flags);
    const ocr = makeOcr(flags);
    const service = new RedactService({ modelBytes, workerFile: modelBytes ? workerPath() : undefined, threads, license, rules, ocr });
    try {
      const { session } = service.newSession({ roster: typeof flags.roster === 'string' ? readFileSync(flags.roster, 'utf8') : undefined, strict: flags.strict === true ? true : undefined, profiles });
      for (const w of formatRosterWarnings(session.roster.warnings, 8)) console.error(`Client list note: ${w}`);
      const ext = extname(file).toLowerCase();
      const out = typeof flags.out === 'string' ? flags.out : sibling(file, 'scrubbed', ext === '.pdf' ? '.txt' : undefined);
      let summary = '';
      let rec: { kind: ReceiptKind; input: string | Uint8Array; output: string | Uint8Array; counts: Partial<Record<EntityType, number>>; leftovers: number } | null = null;
      const addCounts = (into: Partial<Record<EntityType, number>>, from: Partial<Record<EntityType, number>>) => {
        for (const [t, n] of Object.entries(from)) into[t as EntityType] = (into[t as EntityType] ?? 0) + (n ?? 0);
      };
      if (ext === '.xlsx') {
        const input = readFileSync(file);
        const res = await session.scrubXlsx(input);
        writeFileSync(out, res.buffer);
        const counts: Partial<Record<EntityType, number>> = {};
        for (const sh of res.sheets) addCounts(counts, sh.report.counts);
        rec = { kind: 'xlsx', input, output: res.buffer, counts, leftovers: 0 };
        summary = `${res.sheets.length} sheet(s) processed`;
      } else if (ext === '.docx') {
        const input = readFileSync(file);
        const res = await session.scrubDocx(input);
        writeFileSync(out, res.buffer);
        rec = { kind: 'docx', input, output: res.buffer, counts: res.report.counts, leftovers: res.leftovers.length };
        summary = `${res.report.items} item(s) masked in the Word file`;
        for (const w of res.report.warnings) console.error(`Check: ${w}`);
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s). Read the result before sharing it.`);
      } else if (IMAGE_EXT.has(ext)) {
        if (!ocr) throw new Error(flags['no-ocr'] ? 'Reading a picture needs the text reader, which --no-ocr switched off.' : 'The text reader files were not found next to the program, so pictures cannot be read here.');
        const input = readFileSync(file);
        const res = await session.scrubImage(input);
        writeFileSync(out, res.text);
        rec = { kind: 'image', input, output: res.text, counts: res.counts, leftovers: res.leftovers.length };
        summary = res.read ? `${res.spans.length} item(s) masked in the text read from the picture` : 'No text was found in the picture';
        console.error('Check: the text was read by software and may contain mistakes. Compare it with the picture before you rely on it. The result is text; the picture itself is not changed.');
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s). Read the result before sharing it.`);
      } else if (ext === '.pdf') {
        const input = readFileSync(file);
        const res = await session.scrubPdf(input, typeof flags['pdf-password'] === 'string' ? flags['pdf-password'] : undefined);
        writeFileSync(out, res.text);
        rec = { kind: 'pdf', input, output: res.text, counts: res.counts, leftovers: res.leftovers.length };
        summary = `${res.spans.length} item(s) masked in ${res.pages} page(s)`;
        if (res.ocrPages.length) console.error(`Check: page(s) ${res.ocrPages.join(', ')} were scans and were read by software, which may contain mistakes. Compare them with the pages before you rely on the result.`);
        if (res.ocrBlocked) console.error('Check: this PDF has scanned pages, and reading scans needs a license. They were left out.');
        if (res.emptyPages.length && !res.ocrBlocked) console.error(`Check: page(s) ${res.emptyPages.join(', ')} gave no text${ocr ? ' even after reading them as pictures' : flags['no-ocr'] ? ' (reading scans is switched off)' : ' (the text reader files were not found next to the program)'}.`);
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s). Read the result before sharing it.`);
      } else if (ext === '.csv') {
        const input = readFileSync(file, 'utf8');
        const res = await session.scrubCsv(input);
        writeFileSync(out, res.text);
        rec = { kind: 'csv', input, output: res.text, counts: res.report.counts, leftovers: res.leftovers.length };
        summary = `${res.report.cellsChanged} of ${res.report.cellsScanned + res.report.cellsMasked} cells changed`;
        for (const n of res.report.notes) console.error(`Check: ${n}`);
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s). Read the result before sharing it.`);
      } else {
        const input = readFileSync(file, 'utf8');
        const res = await session.scrubText(input);
        writeFileSync(out, res.text);
        rec = { kind: 'text', input, output: res.text, counts: res.counts, leftovers: res.leftovers.length };
        summary = `${res.spans.length} item(s) masked`;
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s) found. Read the result before sharing it.`);
      }
      const vaultFile = typeof flags.vault === 'string' ? flags.vault : join(dirname(file), `${basename(file, extname(file))}.cwvault`);
      writeFileSync(vaultFile, await session.vault.encrypt(pass));
      console.log(`${summary}. Result: ${out}. Key file: ${vaultFile}`);
      if (flags.receipt === true && rec) {
        const receipt = await session.receipt({ ...rec, appVersion: version(), label: typeof flags.label === 'string' ? flags.label : undefined, teamRulesFile: typeof flags.rules === 'string' });
        const receiptFile = `${out}.receipt.json`;
        writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + '\n');
        console.log(`Audit receipt: ${receiptFile}`);
        console.error(receiptText(receipt));
      }
    } finally {
      await service.shutdown();
    }
    return 0;
  }

  if (cmd === 'restore') {
    const file = pos[0];
    if (!file) throw new Error('Give the file to restore.');
    if (typeof flags.vault !== 'string') throw new Error('Give the key file with --vault <file>.');
    if (['.xlsx', '.docx', '.pdf'].includes(extname(file).toLowerCase())) throw new Error('Restore works on text and CSV. Paste the AI answer into a text file first.');
    const vault = await Vault.decrypt(readFileSync(flags.vault, 'utf8'), passphrase(flags));
    const res = vault.restore(readFileSync(file, 'utf8'));
    const out = typeof flags.out === 'string' ? flags.out : sibling(file, 'restored');
    writeFileSync(out, res.text);
    console.log(`${res.replaced} value(s) restored. Result: ${out}`);
    if (res.unknown.length) console.error(`Tokens not in the key file, left as they were: ${res.unknown.join(', ')}`);
    return 0;
  }

  if (cmd === 'serve') {
    const host = typeof flags.host === 'string' ? flags.host : '127.0.0.1';
    const port = typeof flags.port === 'string' ? parseInt(flags.port, 10) : 8787;
    const keyVar = typeof flags['api-key-env'] === 'string' ? flags['api-key-env'] : 'CW_API_KEY';
    const apiKeys = (process.env[keyVar] ?? '').split(',').map((k) => k.trim()).filter(Boolean);
    const license = await licenseState(flags);
    if (!license.limits.server) throw new LimitError(describeLimit('server', license), 'server');
    const modelBytes = flags['no-model'] ? null : loadModelBytes();
    const rules = await loadRules(flags);
    const service = new RedactService({ modelBytes, workerFile: modelBytes ? workerPath() : undefined, threads, license, rules, ocr: makeOcr(flags) });
    const server = await startHttp(service, { host, port, apiKeys, uiFile: uiPath(), version: version(), log: (l) => console.log(l) });
    console.log(`Controlwright Redact ${version()} listening on http://${host}:${port}  (name model ${modelBytes ? `on, ${service.threads} thread(s)` : 'off'}, scan reader ${service.canReadScans ? 'on' : 'off'}, API key ${apiKeys.length ? 'required' : 'not set'}, ${license.message})`);
    const stop = async () => {
      server.close();
      await service.shutdown();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    await new Promise(() => {});
  }

  if (cmd === 'rules') {
    const [sub, ...more] = pos;
    if (sub === 'show') {
      const file = more[0];
      if (!file || !existsSync(file)) throw new Error('Give the rules file to show.');
      const { rules, warnings } = await openRules(readFileSync(file, 'utf8'), rulesPassphrase(flags));
      const lines = rules.roster.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).length;
      const checked = new Session();
      const stats = checked.setRoster(rules.roster);
      console.log(`${rules.name} (${rules.updated})${rules.note ? `: ${rules.note}` : ''}`);
      console.log(`Industries: ${rules.profiles.length ? rules.profiles.map((id) => PROFILES[id as keyof typeof PROFILES].name).join(', ') : 'none'}`);
      console.log(`Client list: ${lines} line(s), ${stats.people} people, ${stats.orgs} trusts or companies, ${stats.ids} ID values`);
      console.log(`Never hide: ${rules.allowlist.length}. Patterns: ${rules.customPatterns.length}. Column rules: ${rules.columnRules.length}.`);
      console.log(`Strict: ${rules.strict ? 'yes' : 'no'}. Hide every date: ${rules.maskAllDates ? 'yes' : 'no'}.`);
      for (const w of warnings) console.log(`Note: ${w}`);
      for (const w of formatRosterWarnings(checked.roster.warnings, 8)) console.log(`Client list note: ${w}`);
      return 0;
    }
    if (sub === 'build') {
      if (typeof flags.out !== 'string') throw new Error('Give the output file with --out <file>.');
      const read = (f: unknown) => (typeof f === 'string' ? readFileSync(f, 'utf8') : '');
      let patterns: unknown[] = [];
      if (typeof flags.patterns === 'string') {
        try {
          patterns = JSON.parse(readFileSync(flags.patterns, 'utf8')) as unknown[];
        } catch {
          throw new Error('The patterns file must be a JSON list of {"name", "regex", "type"} objects.');
        }
      }
      const rules = checkRules({
        ...emptyRules(),
        name: typeof flags.name === 'string' ? flags.name : 'Team rules',
        note: typeof flags.note === 'string' ? flags.note : '',
        roster: read(flags.roster),
        profiles: profilesFrom(flags) ?? [],
        allowlist: read(flags.allow).split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
        customPatterns: patterns,
        strict: flags.strict === true,
        maskAllDates: flags['all-dates'] === true,
      }).rules;
      const listCheck = new Session();
      listCheck.setRoster(rules.roster);
      for (const w of formatRosterWarnings(listCheck.roster.warnings, 8)) console.error(`Client list note: ${w}`);
      writeFileSync(flags.out, await sealRules(rules, rulesPassphrase(flags)));
      console.log(`Wrote ${flags.out}. Share the passphrase by a different route than the file.`);
      return 0;
    }
    throw new Error('Use: rules build --out <file> ... or rules show <file>');
  }

  console.error(`Unknown command "${cmd}". Run controlwright-redact help.`);
  return 2;
}

// Run only when started directly, not when imported by tests.
if (process.argv[1] && /(?:^|[\\/])(?:cli\.(?:ts|mjs)|controlwright-redact(?:\.mjs)?)$/.test(process.argv[1])) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: Error) => {
      console.error(`Error: ${e.message}`);
      process.exit(1);
    },
  );
}
