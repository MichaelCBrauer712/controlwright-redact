import type { EntityType } from './types.js';

/**
 * An audit receipt: a short record that a masking run happened, what kind of thing it found and how many, and
 * fingerprints of the text that went in and came out. It holds no client values, no file names and no names of
 * people, only counts, times, settings and SHA 256 fingerprints.
 *
 * It is not signed. The digest on the receipt shows the receipt was not changed by accident, but anyone can
 * recompute it, so it is a record to file with the work, not proof against a person who means to forge one.
 */

export const RECEIPT_FORMAT = 'controlwright-redact-receipt';

export type ReceiptKind = 'text' | 'csv' | 'xlsx' | 'docx' | 'pdf' | 'image';

export interface AuditReceipt {
  format: typeof RECEIPT_FORMAT;
  version: 1;
  createdAt: string;
  app: { name: string; version: string };
  kind: ReceiptKind;
  /** A label the person typed, if any. Never a file name, because file names often hold a client's name. */
  label?: string;
  input: { sha256: string; bytes: number };
  output: { sha256: string; bytes: number };
  masked: { total: number; byType: Record<string, number> };
  settings: {
    profiles: string[];
    strict: boolean;
    maskAllDates: boolean;
    nameModel: boolean;
    teamRulesFile: boolean;
    clientListEntries: number;
    /** Fingerprint of the client list text, so two runs can be shown to have used the same list. Not the list. */
    clientListSha256: string | null;
  };
  review: { leftoversShown: number; maskedByHand: number };
  notes: string[];
  digest: string;
}

export interface ReceiptInput {
  kind: ReceiptKind;
  input: string | Uint8Array;
  output: string | Uint8Array;
  counts: Partial<Record<EntityType, number>>;
  appVersion: string;
  profiles: string[];
  strict: boolean;
  maskAllDates: boolean;
  nameModel: boolean;
  teamRulesFile?: boolean;
  clientListEntries: number;
  clientListText?: string;
  leftovers?: number;
  maskedByHand?: number;
  label?: string;
  now?: Date;
}

function bytesOf(data: string | Uint8Array): Uint8Array {
  return typeof data === 'string' ? new TextEncoder().encode(data) : data;
}

/** SHA 256 as lower case hex. Uses the browser or Node crypto, so nothing here is hand written. */
export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = bytesOf(data);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function body(r: AuditReceipt): Omit<AuditReceipt, 'digest'> {
  const { digest: _digest, ...rest } = r;
  return rest;
}

export async function buildReceipt(a: ReceiptInput): Promise<AuditReceipt> {
  const inBytes = bytesOf(a.input);
  const outBytes = bytesOf(a.output);
  const byType: Record<string, number> = {};
  let total = 0;
  for (const [t, n] of Object.entries(a.counts)) {
    if (!n) continue;
    byType[t] = n;
    total += n;
  }
  const label = a.label?.trim();
  const notes = [
    'Counts and fingerprints only. This receipt holds no client values, no file names and no names of people.',
    'The digest is not a signature. Anyone can recompute it, so keep this receipt with the work it describes.',
  ];
  if (a.kind === 'image' || a.kind === 'pdf') notes.push('Text read from pages or pictures by software can contain mistakes. The count above is of items found in that text.');
  const receipt: AuditReceipt = {
    format: RECEIPT_FORMAT,
    version: 1,
    createdAt: (a.now ?? new Date()).toISOString(),
    app: { name: 'Controlwright Redact', version: a.appVersion },
    kind: a.kind,
    ...(label ? { label } : {}),
    input: { sha256: await sha256Hex(inBytes), bytes: inBytes.byteLength },
    output: { sha256: await sha256Hex(outBytes), bytes: outBytes.byteLength },
    masked: { total, byType },
    settings: {
      profiles: [...a.profiles],
      strict: a.strict,
      maskAllDates: a.maskAllDates,
      nameModel: a.nameModel,
      teamRulesFile: a.teamRulesFile === true,
      clientListEntries: a.clientListEntries,
      clientListSha256: a.clientListText && a.clientListText.trim() ? await sha256Hex(a.clientListText) : null,
    },
    review: { leftoversShown: a.leftovers ?? 0, maskedByHand: a.maskedByHand ?? 0 },
    notes,
    digest: '',
  };
  receipt.digest = await sha256Hex(JSON.stringify(body(receipt)));
  return receipt;
}

/** True when the receipt has not been changed since it was made. */
export async function verifyReceipt(r: unknown): Promise<boolean> {
  if (!r || typeof r !== 'object') return false;
  const rec = r as AuditReceipt;
  if (rec.format !== RECEIPT_FORMAT || rec.version !== 1 || typeof rec.digest !== 'string') return false;
  return (await sha256Hex(JSON.stringify(body(rec)))) === rec.digest;
}

/** A plain reading of a receipt for a screen or a log. */
export function receiptText(r: AuditReceipt): string {
  const types = Object.entries(r.masked.byType)
    .map(([t, n]) => `${t} ${n}`)
    .join(', ');
  const lines = [
    `Controlwright Redact audit receipt, ${r.createdAt}`,
    `Program: ${r.app.name} ${r.app.version}. Kind: ${r.kind}.${r.label ? ` Label: ${r.label}.` : ''}`,
    `Masked: ${r.masked.total}${types ? ` (${types})` : ''}. Left for review: ${r.review.leftoversShown}. Masked by hand: ${r.review.maskedByHand}.`,
    `Settings: profiles ${r.settings.profiles.length ? r.settings.profiles.join(', ') : 'none'}; strict ${r.settings.strict ? 'on' : 'off'}; all dates ${r.settings.maskAllDates ? 'on' : 'off'}; name model ${r.settings.nameModel ? 'on' : 'off'}; client list entries ${r.settings.clientListEntries}.`,
    `Input SHA 256 ${r.input.sha256} (${r.input.bytes} bytes)`,
    `Output SHA 256 ${r.output.sha256} (${r.output.bytes} bytes)`,
    `Receipt digest ${r.digest}`,
  ];
  return lines.join('\n');
}
