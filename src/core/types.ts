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
  | 'CUSTOM';

export const ENTITY_TYPES: EntityType[] = [
  'NAME', 'TRUST', 'SSN', 'EIN', 'ACCOUNT', 'ROUTING', 'CARD', 'EMAIL', 'PHONE', 'DOB', 'DATE', 'ADDRESS', 'CUSTOM',
];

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
}

export interface MaskResult {
  text: string;
  spans: Array<Span & { token: string; original: string }>;
  counts: Partial<Record<EntityType, number>>;
}
