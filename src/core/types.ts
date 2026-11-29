export type EntityType =
  | 'NAME'
  | 'TRUST'
  | 'SSN'
  | 'EIN'
  | 'ACCOUNT'
  | 'ROUTING'
  | 'CARD'
  | 'EMAIL'
  | 'PHONE'
  | 'DOB'
  | 'DATE'
  | 'ADDRESS'
  // Added by the industry profiles.
  | 'POLICY'
  | 'CLAIM'
  | 'CASE'
  | 'MRN'
  | 'MEMBER'
  | 'LICENSE'
  | 'PASSPORT'
  | 'VIN'
  | 'CLIENTID'
  | 'PIN'
  | 'IP'
  | 'URL'
  | 'SECRET'
  | 'CRYPTO'
  | 'NATIONALID'
  | 'CUSTOM';

export const ENTITY_TYPES: EntityType[] = [
  'NAME', 'TRUST', 'SSN', 'EIN', 'ACCOUNT', 'ROUTING', 'CARD', 'EMAIL', 'PHONE', 'DOB', 'DATE', 'ADDRESS',
  'POLICY', 'CLAIM', 'CASE', 'MRN', 'MEMBER', 'LICENSE', 'PASSPORT', 'VIN', 'CLIENTID', 'PIN', 'IP', 'URL', 'SECRET', 'CRYPTO', 'NATIONALID', 'CUSTOM',
];

/** How each type is described to a person, singular then plural. Shared by the page, the extension and the reports. */
export const TYPE_WORDS: Record<EntityType, [string, string]> = {
  NAME: ['name', 'names'],
  TRUST: ['trust', 'trusts'],
  SSN: ['SSN', 'SSNs'],
  EIN: ['EIN', 'EINs'],
  ACCOUNT: ['account number', 'account numbers'],
  ROUTING: ['routing number', 'routing numbers'],
  CARD: ['card number', 'card numbers'],
  EMAIL: ['email', 'emails'],
  PHONE: ['phone number', 'phone numbers'],
  DOB: ['birth date', 'birth dates'],
  DATE: ['date', 'dates'],
  ADDRESS: ['address', 'addresses'],
  POLICY: ['policy number', 'policy numbers'],
  CLAIM: ['claim number', 'claim numbers'],
  CASE: ['case number', 'case numbers'],
  MRN: ['medical record number', 'medical record numbers'],
  MEMBER: ['member ID', 'member IDs'],
  LICENSE: ['license or plate number', 'license or plate numbers'],
  PASSPORT: ['passport number', 'passport numbers'],
  VIN: ['vehicle ID number', 'vehicle ID numbers'],
  CLIENTID: ['client or file number', 'client or file numbers'],
  PIN: ['PIN', 'PINs'],
  IP: ['IP address', 'IP addresses'],
  URL: ['web address', 'web addresses'],
  SECRET: ['password or key', 'passwords and keys'],
  CRYPTO: ['crypto wallet address', 'crypto wallet addresses'],
  NATIONALID: ['national ID number', 'national ID numbers'],
  CUSTOM: ['other item', 'other items'],
};

export type Source = 'roster' | 'pattern' | 'context' | 'gazetteer' | 'column' | 'manual' | 'custom' | 'model';

/** Which part of a name a span covers. Drives the token suffix so restore puts back the right words. */
export type NameForm = 'full' | 'first' | 'last';

export interface Span {
  start: number;
  end: number;
  type: EntityType;
  source: Source;
  /** 0 to 1. Spans under the threshold are dropped. */
  confidence: number;
  /** Stable identity so the same person or value always gets the same token. */
  entityKey?: string;
  form?: NameForm;
  /** Why this span fired, shown in the review screen. */
  reason?: string;
  /** A guess from a shape rule alone. When a name model runs, it needs the model's agreement to survive standard mode. */
  weak?: boolean;
}

export interface DetectContext {
  allowlist: Set<string>;
}

export interface Detector {
  name: string;
  /** True for detectors that guess names. They are skipped for columns known to hold only IDs and when name guessing is off. */
  guessesNames?: boolean;
  detect(text: string, ctx: DetectContext): Span[] | Promise<Span[]>;
}

export interface CustomPattern {
  name: string;
  regex: string;
  flags?: string;
  type?: EntityType;
  confidence?: number;
}

export interface DetectOptions {
  roster?: import('./roster.js').Roster;
  /** Also mask last four digit references and lower confidence candidates. */
  strict?: boolean;
  /** Mask every date, not only dates of birth. */
  maskAllDates?: boolean;
  /** Mask a first name on its own when it belongs to someone in the roster. Default true. */
  firstNamesAlone?: boolean;
  /** Phrases that are never masked by the guessing layers (firm names, custodians). */
  allowlist?: string[];
  customPatterns?: CustomPattern[];
  /** Extra detectors, for example a name model. */
  detectors?: Detector[];
  /** Minimum confidence to keep a span. Default 0.5, or 0.3 in strict mode. */
  threshold?: number;
  /** Run only the layers that cannot guess names: roster lookup and ID patterns. Used for columns that are known to hold securities data. */
  idsOnly?: boolean;
  /** Called while a table is masked, with the rows done and the total. */
  onProgress?: (done: number, total: number) => void;
  /** Set false to skip the name guessing layers (salutations, titles, first name plus surname). Roster and ID layers still run. */
  guessNames?: boolean;
  /** Words that introduce a person in the documents a profile covers, such as "patient" or "plaintiff". A capitalised name right after one is a name. */
  nameLabels?: string[];
  /** Header rules from a profile, checked before the built in column rules. */
  columnRules?: ColumnRule[];
}

/** A spreadsheet header rule: a column whose header matches is masked as this type. */
export interface ColumnRule {
  /** Regular expression source, matched against the header in lower case with punctuation turned to spaces. */
  re: string;
  type: EntityType;
  why: string;
}

export interface MaskResult {
  text: string;
  spans: Array<Span & { token: string; original: string }>;
  counts: Partial<Record<EntityType, number>>;
}

/**
 * Reads text out of pictures. The scanned page reader lives outside the core because it needs files and worker
 * threads that the single page app and the browser extension do not have. Anything that offers this can be plugged
 * into a session.
 */
export interface OcrProvider {
  /** Text read from the pictures on the given pages (1 based) of a PDF. A page with no readable picture is left out. */
  pdfPages(data: Uint8Array, pages: number[], password?: string): Promise<Map<number, string>>;
  /** Text read from one image file (PNG, JPEG, BMP, GIF, TIFF or WebP). */
  image(data: Uint8Array): Promise<string>;
}
