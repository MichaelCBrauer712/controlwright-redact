import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { checkLicense, generateKeyPair, issueLicense, PLAN_LIMITS, type LicensePayload } from '../src/license/license.js';

const HELP = `License tool for Controlwright Redact. Run it on your own computer. The private key never goes in the repository.

  npm run license -- keygen [--out license-private.key]
      Makes a signing key pair. Writes the private key to a file (mode 600) and prints the public key.
      Put the private key in your password manager and delete the file. Build releases with CW_LICENSE_PUBKEY set to the public key.

  npm run license -- issue --private <file> --plan solo|firm|container --holder "Name" [--seats 1] [--days 365] [--from YYYY-MM-DD]
      Prints a license key to send to the customer.

  npm run license -- verify <key> --public <public key> [--at YYYY-MM-DD]
      Shows what a key allows, the way the program will read it.
`;

function parse(argv: string[]) {
  const flags: Record<string, string> = {};
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const v = argv[i + 1];
      if (v === undefined) throw new Error(`${argv[i]} needs a value.`);
      flags[argv[i].slice(2)] = v;
      i++;
    } else pos.push(argv[i]);
  }
  return { flags, pos };
}

const day = (d: Date) => d.toISOString().slice(0, 10);

const [cmd, ...rest] = process.argv.slice(2);
const { flags, pos } = parse(rest);

if (cmd === 'keygen') {
  const out = flags.out ?? 'license-private.key';
  if (existsSync(out)) throw new Error(`${out} already exists. Choose another name so a key is never overwritten.`);
  const kp = await generateKeyPair();
  writeFileSync(out, kp.privateKey + '\n', { mode: 0o600 });
  chmodSync(out, 0o600);
  console.log(`Private key written to ${out}. Store it in your password manager, then delete the file.`);
  console.log(`Public key (goes into the build as CW_LICENSE_PUBKEY):\n${kp.publicKey}`);
} else if (cmd === 'issue') {
  if (!flags.private || !flags.plan || !flags.holder) throw new Error('Needs --private, --plan and --holder.');
  if (!['solo', 'firm', 'container'].includes(flags.plan)) throw new Error('Plan must be solo, firm or container.');
  const from = flags.from ? new Date(`${flags.from}T00:00:00Z`) : new Date();
  const days = flags.days ? parseInt(flags.days, 10) : 365;
  if (!(days > 0 && days <= 3660)) throw new Error('--days must be between 1 and 3660.');
  const payload: LicensePayload = {
    v: 1,
    id: randomBytes(6).toString('hex'),
    plan: flags.plan as LicensePayload['plan'],
    holder: flags.holder,
    seats: flags.seats ? Math.max(1, parseInt(flags.seats, 10)) : 1,
    issued: day(from),
    expires: day(new Date(from.getTime() + days * 86_400_000)),
  };
  const key = await issueLicense(payload, readFileSync(flags.private, 'utf8').trim());
  console.error(`Issued ${payload.plan} license ${payload.id} for ${payload.holder}, ${payload.issued} to ${payload.expires}.`);
  console.log(key);
} else if (cmd === 'verify') {
  if (!pos[0] || !flags.public) throw new Error('Needs a key and --public.');
  const s = await checkLicense(pos[0], flags.public, flags.at ? new Date(`${flags.at}T12:00:00Z`) : new Date());
  console.log(`${s.status}: ${s.message}`);
  console.log(JSON.stringify({ plan: s.plan, daysLeft: s.daysLeft, limits: s.limits, license: s.license }, (_k, v) => (v === Infinity ? 'unlimited' : v), 2));
} else if (cmd === 'plans') {
  console.log(JSON.stringify(PLAN_LIMITS, (_k, v) => (v === Infinity ? 'unlimited' : v), 2));
} else {
  console.log(HELP);
}
