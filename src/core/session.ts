import { maskTable, planTable, type TablePlan, type TableReport } from './columns.js';
import { parseCsv, stringifyCsv } from './csv.js';
import { detect } from './detect.js';
import { maskText, type Overrides } from './mask.js';
import { residualCheck, type Leftover } from './residual.js';
import { Roster } from './roster.js';
import type { ColumnRule, CustomPattern, DetectOptions, Detector, EntityType, MaskResult, OcrProvider } from './types.js';
import { Vault, type VaultJson } from './vault.js';
import { maskDocx } from './docx.js';
import { resolveProfiles } from './profiles.js';
import { extractPdf, PdfError } from '../pdf/extract.js';
import { describeLimit, LimitError, UNLIMITED, openState, type LicenseState } from '../license/license.js';
import { maskXlsx, planXlsx, type SheetPlan, type SheetResult } from './xlsx.js';
import { buildReceipt, type AuditReceipt, type ReceiptKind } from './receipt.js';

export interface SessionSettings {
  strict: boolean;
  maskAllDates: boolean;
  firstNamesAlone: boolean;
  guessNames: boolean;
  allowlist: string[];
  customPatterns: CustomPattern[];
  /** Header rules of your own, tried before the industry profiles and the built in ones. */
  columnRules: ColumnRule[];
  /** Industry profiles that are switched on (see profiles.ts). */
  profiles: string[];
}

/** One working session: a roster, a token vault and the settings. Everything stays in memory. */
export class Session {
  vault = new Vault();
  roster = new Roster();
  /** The client list as it was given, kept so a team rules file can carry it. */
  rosterText = '';
  detectors: Detector[] = [];
  /** Reads scanned pages and images, when this build has a reader. */
  ocr: OcrProvider | null = null;
  /** Reports progress while a table is masked. */
  progress?: (done: number, total: number) => void;
  /** Exact words the person asked to hide while reviewing a file. */
  manualTerms: Array<{ text: string; type: EntityType }> = [];
  settings: SessionSettings = { strict: false, maskAllDates: false, firstNamesAlone: true, guessNames: true, allowlist: [], customPatterns: [], columnRules: [], profiles: [] };

  /** What the current license allows. Open until an app or server sets it. */
  license: LicenseState = openState();

  private snapshot: VaultJson | null = null;

  private deny(limit: keyof typeof UNLIMITED): never {
    throw new LimitError(describeLimit(limit, this.license), limit);
  }

  /** Remember the vault as it is now, so a document can be re-scrubbed with different choices without wasting token numbers. */
  checkpoint(): void {
    this.snapshot = this.vault.toJSON();
  }

  rollback(): void {
    if (this.snapshot) this.vault = Vault.fromJSON(this.snapshot);
  }

  setRoster(text: string): ReturnType<Roster['stats']> {
    if (Number.isFinite(this.license.limits.maxRoster) && text.split(/\r?\n/).filter((l) => l.trim()).length > this.license.limits.maxRoster) this.deny('maxRoster');
    this.roster = Roster.parse(text);
    this.rosterText = text;
    return this.roster.stats();
  }

  private allAllow(): string[] {
    return [...this.settings.allowlist, ...this.roster.allow, ...resolveProfiles(this.settings.profiles).allow];
  }

  options(): DetectOptions {
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const manual: CustomPattern[] = this.manualTerms.map((m) => ({
      name: 'Added by you',
      regex: `(?<![\\p{L}\\p{N}])${esc(m.text.trim()).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`,
      flags: 'giu',
      type: m.type,
      confidence: 1,
    }));
    const prof = resolveProfiles(this.settings.profiles);
    const { profiles: _profiles, ...rest } = this.settings;
    return {
      roster: this.roster,
      detectors: [...this.detectors, ...prof.detectors],
      onProgress: this.progress,
      ...rest,
      maskAllDates: rest.maskAllDates || prof.maskAllDates,
      allowlist: [...rest.allowlist, ...prof.allow],
      customPatterns: [...prof.patterns, ...rest.customPatterns, ...manual],
      nameLabels: prof.nameLabels,
      columnRules: [...rest.columnRules, ...prof.columns],
    };
  }

  /**
   * Finds what would be masked without masking it. The vault is not touched, so no token number is used up and
   * nothing changes in the session. This is what the browser extension uses to warn before a prompt is sent.
   */
  async check(text: string): Promise<{ items: number; counts: Partial<Record<EntityType, number>> }> {
    if (text.length > this.license.limits.maxChars) this.deny('maxChars');
    const spans = await detect(text, this.options());
    const counts: Partial<Record<EntityType, number>> = {};
    for (const sp of spans) counts[sp.type] = (counts[sp.type] ?? 0) + 1;
    return { items: spans.length, counts };
  }

  async scrubText(text: string, overrides: Overrides = {}): Promise<MaskResult & { leftovers: Leftover[] }> {
    if (text.length > this.license.limits.maxChars) this.deny('maxChars');
    const res = await maskText(text, this.vault, this.options(), overrides);
    return { ...res, leftovers: residualCheck(res.text, this.allAllow()) };
  }

  async planCsv(text: string): Promise<{ plan: TablePlan; rows: string[][] }> {
    const table = parseCsv(text);
    if (table.rows.length > this.license.limits.maxRows) this.deny('maxRows');
    return { plan: await planTable(table.rows, this.options()), rows: table.rows };
  }

  async scrubCsv(text: string, plan?: TablePlan): Promise<{ text: string; plan: TablePlan; report: TableReport; leftovers: Leftover[] }> {
    const table = parseCsv(text);
    if (table.rows.length > this.license.limits.maxRows) this.deny('maxRows');
    const usePlan = plan ?? (await planTable(table.rows, this.options()));
    const { rows, report } = await maskTable(table.rows, usePlan, this.vault, this.options());
    const out = stringifyCsv(rows, { delimiter: table.delimiter, newline: table.newline, bom: table.bom, trailingNewline: table.trailingNewline });
    return { text: out, plan: usePlan, report, leftovers: residualCheck(out, this.allAllow()) };
  }

  async planXlsx(data: ArrayBuffer | Uint8Array): Promise<SheetPlan[]> {
    if (!this.license.limits.xlsx) this.deny('xlsx');
    return planXlsx(data, this.options());
  }

  async scrubXlsx(data: ArrayBuffer | Uint8Array, plans?: SheetPlan[]): Promise<{ buffer: Uint8Array<ArrayBuffer>; sheets: SheetResult[] }> {
    if (!this.license.limits.xlsx) this.deny('xlsx');
    return maskXlsx(data, this.vault, this.options(), plans);
  }

  async scrubDocx(data: ArrayBuffer | Uint8Array): Promise<Awaited<ReturnType<typeof maskDocx>>> {
    if (!this.license.limits.docx) this.deny('docx');
    return maskDocx(data, this.vault, this.options(), {}, this.allAllow());
  }

  /** Read the text of a PDF. Throws a limit error when the plan does not allow that many pages. */
  async readPdf(data: ArrayBuffer | Uint8Array, password?: string): Promise<Awaited<ReturnType<typeof extractPdf>>> {
    const limit = this.license.limits.pdfPages;
    try {
      return await extractPdf(data, { password, pageLimit: Number.isFinite(limit) ? limit : undefined });
    } catch (e) {
      if (e instanceof PdfError && e.code === 'pages') this.deny('pdfPages');
      throw e;
    }
  }

  /**
   * Mask a PDF. Pages with no text layer are read with the OCR reader when there is one and the license allows it.
   * `ocrPages` lists the pages read that way, `emptyPages` the pages that still gave nothing, and `ocrBlocked` is true
   * when scanned pages were found but the plan does not include reading them.
   */
  async scrubPdf(data: ArrayBuffer | Uint8Array, password?: string): Promise<Awaited<ReturnType<Session['scrubText']>> & { pages: number; emptyPages: number[]; ocrPages: number[]; ocrBlocked: boolean }> {
    const pdf = await this.readPdf(data, password);
    let text = pdf.text;
    let emptyPages = pdf.emptyPages;
    const ocrPages: number[] = [];
    let ocrBlocked = false;
    if (pdf.emptyPages.length && this.ocr) {
      if (!this.license.limits.ocr) ocrBlocked = true;
      else {
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        const read = await this.ocr.pdfPages(bytes, pdf.emptyPages, password);
        const parts = [...pdf.pageTexts];
        for (const [page, t] of read) {
          if (page < 1 || page > parts.length || t.replace(/\s+/g, '').length < 5) continue;
          parts[page - 1] = t.trim();
          ocrPages.push(page);
        }
        text = parts.join('\n\n');
        emptyPages = pdf.emptyPages.filter((p) => !ocrPages.includes(p));
      }
    }
    const res = await this.scrubText(text);
    return { ...res, pages: pdf.pages, emptyPages, ocrPages, ocrBlocked };
  }

  /** Read the text in a picture and mask it. The result is text: the picture itself is not changed or returned. */
  async scrubImage(data: Uint8Array): Promise<Awaited<ReturnType<Session['scrubText']>> & { read: number }> {
    if (!this.license.limits.ocr) this.deny('ocr');
    if (!this.ocr) throw new Error('Reading pictures needs the text reader that ships with the command line program and the local server. It is not part of this build.');
    const text = (await this.ocr.image(data)).trim();
    const res = await this.scrubText(text);
    return { ...res, read: text.length };
  }

  /** An audit receipt for one run: counts, settings and fingerprints, with no client values in it. See receipt.ts. */
  async receipt(a: { kind: ReceiptKind; input: string | Uint8Array; output: string | Uint8Array; counts: Partial<Record<EntityType, number>>; appVersion: string; leftovers?: number; maskedByHand?: number; teamRulesFile?: boolean; label?: string; now?: Date }): Promise<AuditReceipt> {
    const r = this.roster.stats();
    return buildReceipt({
      ...a,
      profiles: this.settings.profiles,
      strict: this.settings.strict,
      maskAllDates: this.settings.maskAllDates,
      nameModel: this.detectors.length > 0,
      clientListEntries: r.people + r.orgs + r.ids,
      clientListText: this.rosterText,
    });
  }

  restore(text: string): ReturnType<Vault['restore']> {
    return this.vault.restore(text);
  }
}
