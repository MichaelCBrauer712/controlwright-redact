import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { homedir } from 'node:os';
import { Vault } from '../core/index.js';
import { describeLimit, LimitError, type LicenseState } from '../license/license.js';
import { ENFORCED, stateFor } from '../license/config.js';
import { startHttp } from './http.js';
import { loadModelBytes, uiPath, version, workerPath } from './files.js';
import { RedactService } from './service.js';

const HELP = `Controlwright Redact ${version()}

Masks client names, IDs and other personal data in text, CSV and Excel files before they go to an AI tool.
Everything runs on this computer. Nothing is sent anywhere.

Usage
  controlwright-redact scrub <file> [options]     mask a .txt, .md, .csv, .xlsx, .docx or .pdf file
  controlwright-redact restore <file> --vault <file> [options]
                                                   put the original values back in text an AI returned
  controlwright-redact serve [options]            start the local server and container API
  controlwright-redact license [--license <file>]  show what the installed license allows
  controlwright-redact version

Options for scrub
  --roster <file>        client list, one person or ID per line
  --out <file>           where to write the result (default: <name>.scrubbed.<ext>)
  --vault <file>         write the encrypted key file needed to restore (default: <name>.cwvault)
  --strict               catch more, at the cost of more false masks
  --no-model             rules and client list only, no name model
  --threads <n>          worker threads for the name model (default: all cores)

Options for restore
  --vault <file>         the key file written by scrub
  --out <file>           where to write the result (default: <name>.restored.<ext>)

License: put the key in a file and pass --license <file>, set CW_LICENSE_FILE, or save it as ~/.controlwright/license.key.
Without a license the demo limits apply (short text, small tables, no Excel, no server).

Passphrase for the key file: set it in the environment variable named by --passphrase-env
(default CW_PASSPHRASE). It is never taken from the command line, so it stays out of shell history.

Options for serve
  --host <addr>          default 127.0.0.1. Anything else needs an API key.
  --port <n>             default 8787
  --api-key-env <name>   environment variable holding the API key (default CW_API_KEY)
  --roster <file>        default client list for new sessions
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
      if (['strict', 'no-model', 'help'].includes(k)) flags[k] = true;
      else if (next === undefined || next.startsWith('--')) throw new Error(`--${k} needs a value.`);
      else {
        flags[k] = next;
        i++;
      }
    } else pos.push(a);
  }
  return { flags, pos };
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
    const service = new RedactService({ modelBytes, workerFile: modelBytes ? workerPath() : undefined, threads, license });
    try {
      const { session } = service.newSession({ roster: typeof flags.roster === 'string' ? readFileSync(flags.roster, 'utf8') : undefined, strict: flags.strict === true });
      const ext = extname(file).toLowerCase();
      const out = typeof flags.out === 'string' ? flags.out : sibling(file, 'scrubbed', ext === '.pdf' ? '.txt' : undefined);
      let summary = '';
      if (ext === '.xlsx') {
        const res = await session.scrubXlsx(readFileSync(file));
        writeFileSync(out, res.buffer);
        summary = `${res.sheets.length} sheet(s) processed`;
      } else if (ext === '.docx') {
        const res = await session.scrubDocx(readFileSync(file));
        writeFileSync(out, res.buffer);
        summary = `${res.report.items} item(s) masked in the Word file`;
        for (const w of res.report.warnings) console.error(`Check: ${w}`);
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s). Read the result before sharing it.`);
      } else if (ext === '.pdf') {
        const res = await session.scrubPdf(readFileSync(file), typeof flags['pdf-password'] === 'string' ? flags['pdf-password'] : undefined);
        writeFileSync(out, res.text);
        summary = `${res.spans.length} item(s) masked in ${res.pages} page(s) of text`;
        if (res.emptyPages.length) console.error(`Check: page(s) ${res.emptyPages.join(', ')} had no text (scanned pages are not read yet).`);
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s). Read the result before sharing it.`);
      } else if (ext === '.csv') {
        const res = await session.scrubCsv(readFileSync(file, 'utf8'));
        writeFileSync(out, res.text);
        summary = `${res.report.cellsChanged} of ${res.report.cellsScanned + res.report.cellsMasked} cells changed`;
        for (const n of res.report.notes) console.error(`Check: ${n}`);
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s). Read the result before sharing it.`);
      } else {
        const res = await session.scrubText(readFileSync(file, 'utf8'));
        writeFileSync(out, res.text);
        summary = `${res.spans.length} item(s) masked`;
        if (res.leftovers.length) console.error(`${res.leftovers.length} possible leftover(s) found. Read the result before sharing it.`);
      }
      const vaultFile = typeof flags.vault === 'string' ? flags.vault : join(dirname(file), `${basename(file, extname(file))}.cwvault`);
      writeFileSync(vaultFile, await session.vault.encrypt(pass));
      console.log(`${summary}. Result: ${out}. Key file: ${vaultFile}`);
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
    const service = new RedactService({ modelBytes, workerFile: modelBytes ? workerPath() : undefined, threads, license });
    const server = await startHttp(service, { host, port, apiKeys, uiFile: uiPath(), version: version(), log: (l) => console.log(l) });
    console.log(`Controlwright Redact ${version()} listening on http://${host}:${port}  (name model ${modelBytes ? `on, ${service.threads} thread(s)` : 'off'}, API key ${apiKeys.length ? 'required' : 'not set'}, ${license.message})`);
    const stop = async () => {
      server.close();
      await service.shutdown();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    await new Promise(() => {});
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
