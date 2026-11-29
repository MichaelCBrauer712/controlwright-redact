import type { ColumnRule, CustomPattern, DetectContext, Detector, EntityType, Span } from './types.js';

/**
 * Industry profiles. Each one adds what a kind of firm handles that the general rules do not know about:
 * the identifiers on its forms (policy, claim, case, medical record and member numbers), the words that
 * introduce a person in its documents ("patient", "plaintiff", "insured"), the firm and agency names that
 * must stay readable, and the spreadsheet headers that mean personal data.
 *
 * A profile is only data and a few validated detectors. Nothing here reaches the network. Profiles add to the
 * general rules, never replace them, and several can be on at once.
 */

export type ProfileId = 'advisor' | 'cpa' | 'insurance' | 'legal' | 'healthcare';

export interface Profile {
  id: ProfileId;
  name: string;
  summary: string;
  /** What it adds, in plain words, for the picker. */
  covers: string[];
  patterns: CustomPattern[];
  /** Phrases that are never masked as names: firms, carriers, agencies, software. */
  allow: string[];
  columns: ColumnRule[];
  nameLabels: string[];
  /** Turn on masking of every date. */
  maskAllDates?: boolean;
  detectors?: Detector[];
}

// ---------------------------------------------------------------------------------------------------------------
// Building blocks

const NUMW = String.raw`(?:#|no\.?|num(?:ber)?\.?|id)`;
const GAP = String.raw`[ \t]*`;

/**
 * A look behind that needs one of the labels right before the value: "policy number:", "claim #", "MRN".
 * A bare label with nothing after it ("policy 2024") is not enough unless `bare` is set.
 */
function after(labels: string, bare = false): string {
  // "policy number is 123" and "policy: 123" count. "the file is 2024" does not, because "is" alone is not a separator.
  const full = String.raw`(?:${NUMW}${GAP}(?:[:#=]|is|was)?|[:#=])`;
  // A label that is unmistakable may sit right before the value, or after a comma: "PIN, 771206".
  const tail = bare ? String.raw`(?:${NUMW}${GAP}(?:[:#=,]|is|was)?|[:#=,])?` : full;
  return String.raw`(?<=\b(?:${labels})\b${GAP}(?:\([^)\n]{1,15}\)${GAP})?${tail}${GAP})`;
}

/** An identifier of four to twenty four letters, digits and hyphens that holds at least one digit. */
const VALUE = String.raw`(?!(?:19|20)\d{2}-\d{2}-\d{2}(?![\d-]))(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{3,23}(?<=[A-Z0-9])(?![A-Za-z0-9-])`;
/** The same, for court file numbers, which carry colons and slashes ("2:21-cv-01234"). */
const CASE_VALUE = String.raw`(?=[A-Z0-9:/-]*\d)[A-Z0-9][A-Z0-9:/.-]{3,29}(?<=[A-Z0-9])(?![A-Za-z0-9-])`;

function rule(name: string, labels: string, type: EntityType, confidence = 0.88, value = VALUE, bare = false): CustomPattern {
  return { name, regex: after(labels, bare) + value, flags: 'gi', type, confidence };
}

/** Identity documents appear on forms in every one of these fields. */
const IDENTITY: CustomPattern[] = [
  rule("Driver's license number", String.raw`driver['’]?s?[ \t]+licen[sc]e|operator['’]?s?[ \t]+licen[sc]e|dl|d\.l\.`, 'LICENSE', 0.9, VALUE, true),
  rule('License or ID card number', String.raw`licen[sc]e|id[ \t]+card`, 'LICENSE', 0.88),
  rule('Passport number', 'passport', 'PASSPORT', 0.9, VALUE, true),
];

const NAME_WORD = String.raw`\p{Lu}[\p{L}'’-]+`;

// ---------------------------------------------------------------------------------------------------------------
// Detectors with a checksum

const VIN_MAP: Record<string, number> = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

/** A vehicle identification number whose ninth character is the right check digit. */
export function validVin(vin: string): boolean {
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const c = vin[i];
    const v = /\d/.test(c) ? Number(c) : VIN_MAP[c];
    sum += v * VIN_WEIGHTS[i];
  }
  const check = sum % 11 === 10 ? 'X' : String(sum % 11);
  return vin[8] === check;
}

const vinDetector: Detector = {
  name: 'Vehicle ID numbers',
  detect(text: string, _ctx: DetectContext): Span[] {
    const out: Span[] = [];
    for (const m of text.matchAll(/(?<![A-Za-z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])/g)) {
      if (!validVin(m[0]) || !/\d/.test(m[0]) || !/[A-Z]/.test(m[0])) continue;
      out.push({ start: m.index!, end: m.index! + 17, type: 'VIN', source: 'pattern', confidence: 0.95, entityKey: 'VIN:' + m[0].toLowerCase(), reason: 'Vehicle ID number with a valid check digit' });
    }
    return out;
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Profiles

const ADVISOR: Profile = {
  id: 'advisor',
  name: 'Financial advisors',
  summary: 'Wealth managers, RIAs and broker dealers.',
  covers: ['Client, household, relationship and portfolio IDs', 'Annuity and insurance contract numbers', "Driver's license and passport numbers from onboarding", 'Custodians, platforms and product firms that must stay readable'],
  patterns: [
    rule('Client or household ID', 'client|household|relationship|portfolio|investor|participant|crm', 'CLIENTID', 0.85),
    rule('Policy or contract number', 'policy|contract|annuity|certificate', 'POLICY', 0.88),
    ...IDENTITY,
  ],
  allow: [
    'apex clearing', 'osaic', 'kestra', 'ameritas', 'securian', 'allianz', 'athene', 'brighthouse', 'equitable', 'symetra', 'voya', 'corebridge',
    'riskalyze', 'nitrogen', 'emoney', 'moneyguidepro', 'rightcapital', 'addepar', 'albridge', 'docusign', 'advyzon', 'orion advisor',
    'schwab advisor services', 'fidelity institutional', 'sec', 'finra', 'sipc', 'cfp board', 'nasaa', 'raymond james financial', 'ameriprise financial',
    'northwestern mutual', 'guardian life', 'mutual of omaha', 'lincoln financial group', 'principal financial group', 'corient', 'mariner wealth', 'hightower',
  ],
  columns: [
    { re: String.raw`\b(?:client|household|relationship|portfolio|investor|participant)\s*(?:(?:id|no|number|num|code)\b|#)`, type: 'CLIENTID', why: 'Client or household ID column' },
    { re: String.raw`\b(?:policy|contract|certificate)\s*(?:(?:id|no|number|num)\b|#)`, type: 'POLICY', why: 'Policy or contract number column' },
    { re: String.raw`\bpassport\b`, type: 'PASSPORT', why: 'Passport column' },
    { re: String.raw`\b(?:driver|drivers|dl)\s*(?:licen[sc]e|(?:no|number|#))`, type: 'LICENSE', why: "Driver's license column" },
  ],
  nameLabels: ['client', 'clients', 'spouse', 'partner', 'beneficiary', 'contingent beneficiary', 'trustee', 'co-trustee', 'successor trustee', 'executor', 'guardian', 'grantor', 'power of attorney', 'poa', 'joint owner', 'account holder', 'primary', 'dependent', 'prospect'],
};

const CPA: Profile = {
  id: 'cpa',
  name: 'CPAs and tax preparers',
  summary: 'Accounting firms, bookkeepers and tax preparers.',
  covers: ['IP PINs and e-file PINs', 'Preparer tax IDs (PTIN) and IRS representative numbers (CAF)', 'Client, engagement and file numbers, state tax and permit IDs', 'Tax court docket numbers', 'Tax software and accounting firms that must stay readable'],
  patterns: [
    { name: 'Tax PIN', regex: after(String.raw`ip[ \t]+pin|identity[ \t]+protection[ \t]+pin|e-?file[ \t]+pin|self-?select[ \t]+pin|pin|pin[ \t]+number`, true) + String.raw`\d{4,6}(?!\d)`, flags: 'gi', type: 'PIN', confidence: 0.9 },
    { name: 'Preparer tax ID (PTIN)', regex: String.raw`(?<![A-Za-z0-9])P\d{8}(?!\d)`, type: 'LICENSE', confidence: 0.85 },
    { name: 'IRS representative number (CAF)', regex: String.raw`(?<![\w-])\d{4}-\d{5}[A-Z](?![\w-])`, type: 'LICENSE', confidence: 0.85 },
    rule('Client, engagement or file number', 'client|engagement|file|job|entity|taxpayer|sales[ \\t]+tax|resale|state[ \\t]+tax|permit', 'CLIENTID', 0.82),
    rule('Tax court docket number', 'docket|case|petition', 'CASE', 0.88, CASE_VALUE),
    ...IDENTITY,
  ],
  allow: [
    'internal revenue service', 'irs', 'franchise tax board', 'department of revenue', 'social security administration', 'aicpa', 'quickbooks', 'intuit', 'turbotax',
    'lacerte', 'proseries', 'ultratax', 'drake software', 'cch axcess', 'gusto', 'paychex', 'adp', 'deloitte', 'kpmg', 'ernst & young', 'ernst and young',
    'pricewaterhousecoopers', 'bdo', 'rsm us', 'crowe', 'cbiz', 'marcum', 'moss adams', 'cherry bekaert', 'plante moran', 'eide bailly', 'forvis mazars',
    'wipfli', 'cliftonlarsonallen', 'withum', 'cohnreznick', 'citrin cooperman', 'armanino', 'dixon hughes goodman', 'frazier & deeter', 'carr riggs & ingram',
    'warren averett', 'mauldin & jenkins', 'tax court', 'treasury department', 'department of the treasury',
  ],
  columns: [
    { re: String.raw`\b(?:client|engagement|file|job|entity)\s*(?:(?:id|no|number|num|code)\b|#)`, type: 'CLIENTID', why: 'Client or file number column' },
    { re: String.raw`\b(?:ip\s*pin|pin)\b`, type: 'PIN', why: 'PIN column' },
    { re: String.raw`\b(?:ptin|caf)\b`, type: 'LICENSE', why: 'Preparer ID column' },
    { re: String.raw`\b(?:docket|case)\s*(?:(?:id|no|number|num)\b|#)`, type: 'CASE', why: 'Docket number column' },
    { re: String.raw`\bpassport\b`, type: 'PASSPORT', why: 'Passport column' },
  ],
  nameLabels: ['taxpayer', 'spouse', 'dependent', 'client', 'officer', 'shareholder', 'member', 'partner', 'owner', 'payee', 'employee', 'contact', 'preparer', 'responsible party', 'trustee', 'beneficiary'],
};

const INSURANCE: Profile = {
  id: 'insurance',
  name: 'Insurance agencies and carriers',
  summary: 'Agents, brokers, adjusters and carriers.',
  covers: ['Policy, certificate and claim numbers', 'Member, subscriber and group IDs', 'Vehicle identification numbers (checked for a valid check digit) and license plates', "Driver's license numbers", 'Insured, claimant, policyholder and beneficiary names', 'Carriers that must stay readable'],
  patterns: [
    rule('Policy number', 'policy|pol|certificate|cert|binder|contract', 'POLICY', 0.9),
    rule('Claim number', 'claim|claim[ \\t]+file|loss|incident|occurrence', 'CLAIM', 0.9),
    rule('Member, subscriber or group ID', 'member|subscriber|insured|group|insurance|enrollee|beneficiary', 'MEMBER', 0.88),
    rule('License plate', String.raw`licen[sc]e[ \t]+plate|plate`, 'LICENSE', 0.85, VALUE, true),
    { name: 'Vehicle ID number', regex: after('vin|vehicle[ \\t]+identification|vehicle[ \\t]+id', true) + String.raw`[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])`, flags: 'gi', type: 'VIN', confidence: 0.92 },
    ...IDENTITY,
  ],
  allow: [
    'state farm', 'allstate', 'geico', 'progressive', 'liberty mutual', 'farmers insurance', 'travelers', 'usaa', 'american family', 'erie insurance', 'chubb', 'aig',
    'the hartford', 'zurich', 'markel', 'berkley', 'cna', "lloyd's", 'lloyds', 'swiss re', 'munich re', 'guardian life', 'mutual of omaha', 'aflac', 'unum',
    'protective life', 'penn mutual', 'sammons', 'globe life', 'citizens insurance', 'universal property', 'heritage insurance', 'tower hill', 'american integrity',
    'florida peninsula', 'lemonade', 'root insurance', 'am best', 'a.m. best', 'acord', 'naic', 'sentry insurance', 'auto owners', 'auto-owners', 'cincinnati insurance',
    'hanover', 'selective insurance', 'kemper', 'mercury insurance', 'amica', 'country financial', 'shelter insurance', 'westfield', 'safeco', 'nationwide',
  ],
  columns: [
    { re: String.raw`\b(?:policy|certificate|binder)\s*(?:(?:id|no|number|num)\b|#)`, type: 'POLICY', why: 'Policy number column' },
    { re: String.raw`\b(?:claim|loss)\s*(?:(?:id|no|number|num)\b|#)`, type: 'CLAIM', why: 'Claim number column' },
    { re: String.raw`\b(?:member|subscriber|insured|enrollee)\s*(?:(?:id|no|number|num)\b|#)|\bgroup\s*(?:(?:id|no|number|num)\b|#)`, type: 'MEMBER', why: 'Member or subscriber ID column' },
    { re: String.raw`\bvin\b|\bvehicle\s*(?:id|identification)`, type: 'VIN', why: 'Vehicle ID column' },
    { re: String.raw`\b(?:driver|drivers|dl)\s*(?:licen[sc]e|(?:no|number|#))|\blicen[sc]e\s*plate|\bplate\b`, type: 'LICENSE', why: 'License or plate column' },
    { re: String.raw`\b(?:insured|claimant|policyholder|policy holder|beneficiary|applicant|annuitant|driver name|owner name)\b`, type: 'NAME', why: 'Insured or claimant name column' },
  ],
  nameLabels: ['insured', 'named insured', 'additional insured', 'claimant', 'policyholder', 'policy holder', 'beneficiary', 'applicant', 'proposed insured', 'annuitant', 'owner', 'driver', 'witness', 'adjuster', 'agent', 'producer', 'payor', 'spouse', 'dependent'],
  detectors: [vinDetector],
};

// A case caption names the parties: "Smith v. Jones". A reporter citation later on the line means a published case, whose name is public.
const REPORTER = String.raw`\b\d{1,4}[ \t]+(?:U\.S\.|S\.[ \t]?Ct\.|L\.[ \t]?Ed\.(?:[ \t]?2d)?|F\.[ \t]?(?:2d|3d|4th)|F\.[ \t]?Supp\.(?:[ \t]?[23]d)?|So\.(?:[ \t]?[23]d)?|N\.[EW]\.(?:[ \t]?[23]d)?|P\.(?:[ \t]?[23]d)?|A\.(?:[ \t]?[23]d)?|S\.[EW]\.(?:[ \t]?[23]d)?|Cal\.(?:[ \t]?App\.)?(?:[ \t]?[2-5]th)?)[ \t]+\d{1,4}\b`;
const PARTY = String.raw`${NAME_WORD}(?:[ \t]+(?:${NAME_WORD}|\p{Lu}\.)){0,2}`;

const LEGAL: Profile = {
  id: 'legal',
  name: 'Law firms',
  summary: 'Attorneys, paralegals and legal departments.',
  covers: ['Federal and state case numbers, docket numbers', 'Matter, file and client numbers', 'Bar numbers', 'Parties named in a case caption ("Smith v. Jones"), except published cases with a reporter citation', 'Plaintiff, defendant, petitioner, respondent, witness and client names', 'Courts, agencies and large firms that must stay readable'],
  patterns: [
    { name: 'Federal case number', regex: String.raw`(?<![\w-])\d{1,2}:\d{2}-(?:cv|cr|mc|md|bk|ap|mj|po|sw|misc)-\d{3,6}(?:-[A-Z]{2,5})*(?![\w-])`, flags: 'gi', type: 'CASE', confidence: 0.93 },
    { name: 'State case number', regex: String.raw`(?<![\w-])(?:(?:19|20)\d{2}-(?:CA|CF|CV|CR|DR|FM|CC|SC|MM|CP|GA|TR|MH|DP|JV)-\d{3,8}(?:-[A-Z0-9]{1,8})?|\d{2}-(?:cv|cr|cf|ca|dr|fm|cc|cp)-\d{3,8})(?![\w-])`, flags: 'gi', type: 'CASE', confidence: 0.9 },
    rule('Case or docket number', 'case|docket|civil[ \\t]+action|cause|index|adversary[ \\t]+proceeding|appeal|petition', 'CASE', 0.88, CASE_VALUE),
    rule('Matter, file or client number', 'matter|file|client|billing|engagement', 'CLIENTID', 0.85),
    rule('Bar number', 'bar|attorney[ \\t]+id|attorney[ \\t]+registration', 'LICENSE', 0.85),
    ...IDENTITY,
    { name: 'Party named first in a caption', regex: `${PARTY}(?=[ \\t]+vs?\\.?[ \\t]+\\p{Lu})(?![^\\n]{0,160}${REPORTER})`, flags: 'gu', type: 'NAME', confidence: 0.78 },
    { name: 'Party named second in a caption', regex: `(?<=\\b${PARTY}[ \\t]+vs?\\.?[ \\t]+)${PARTY}(?![^\\n]{0,160}${REPORTER})`, flags: 'gu', type: 'NAME', confidence: 0.78 },
  ],
  allow: [
    'supreme court', 'court of appeals', 'district court', 'circuit court', 'superior court', 'bankruptcy court', 'tax court', 'court of federal claims',
    'department of justice', 'securities and exchange commission', 'sec', 'finra', 'cfpb', 'federal reserve', 'federal trade commission', 'ftc', 'eeoc', 'nlrb', 'osha',
    'american bar association', 'westlaw', 'lexisnexis', 'clio', 'relativity', 'docusign', 'sullivan & cromwell', 'cravath swaine', 'davis polk', 'latham & watkins',
    'latham and watkins', 'kirkland & ellis', 'kirkland and ellis', 'paul weiss', 'simpson thacher', 'sidley austin', 'jones day', 'cleary gottlieb', 'gibson dunn',
    'weil gotshal', 'covington & burling', 'covington and burling', 'hogan lovells', 'perkins coie', 'orrick herrington', 'fenwick & west', 'wilson sonsini',
    'mayer brown', 'winston & strawn', 'holland & knight', 'holland and knight', 'greenberg traurig', 'shutts & bowen', 'quarles & brady', 'foley & lardner',
    'baker botts', 'baker hostetler', 'squire patton boggs', 'norton rose fulbright', 'reed smith', 'troutman pepper', 'bryan cave', 'king & spalding',
    'alston & bird', 'mcguirewoods', 'hunton andrews kurth', 'womble bond dickinson', 'nelson mullins', 'skadden arps', 'wachtell lipton', 'morrison & foerster',
    'guardian ad litem', 'ad litem', 'pro se', 'pro bono', 'in re', 'amicus curiae', 'dechert', 'ropes & gray', 'goodwin procter', 'cooley', 'akerman', 'carlton fields', 'gunster', 'bilzin sumberg', 'berger singerman', 'pillsbury winthrop',
  ],
  columns: [
    { re: String.raw`\b(?:case|docket|cause|civil action)\s*(?:(?:id|no|number|num)\b|#)`, type: 'CASE', why: 'Case or docket number column' },
    { re: String.raw`\b(?:matter|client|file|billing)\s*(?:(?:id|no|number|num|code)\b|#)`, type: 'CLIENTID', why: 'Matter or client number column' },
    { re: String.raw`\bbar\s*(?:(?:id|no|number|num)\b|#)`, type: 'LICENSE', why: 'Bar number column' },
    { re: String.raw`\b(?:plaintiff|defendant|petitioner|respondent|appellant|appellee|witness|deponent|claimant|client name|opposing party)\b`, type: 'NAME', why: 'Party or witness name column' },
    { re: String.raw`\bpassport\b`, type: 'PASSPORT', why: 'Passport column' },
  ],
  nameLabels: ['plaintiff', 'plaintiffs', 'defendant', 'defendants', 'petitioner', 'respondent', 'appellant', 'appellee', 'client', 'witness', 'deponent', 'decedent', 'ward', 'minor', 'guardian', 'claimant', 'debtor', 'creditor', 'grantor', 'testator', 'settlor', 'affiant', 'declarant', 'opposing party', 'opposing counsel', 'spouse'],
  detectors: [vinDetector],
};

// The Medicare beneficiary identifier has a fixed shape: number, letter, letter or number, number, letter, letter or number, number, letter, letter, number, number.
const L = 'AC-HJKMNP-RT-Y';
const MBI = String.raw`(?<![A-Za-z0-9])[1-9][${L}][${L}0-9][0-9]-?[${L}][${L}0-9][0-9]-?[${L}]{2}[0-9]{2}(?![A-Za-z0-9])`;
const IPV4 = String.raw`(?<!\d|\d\.)(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\d|\.\d)`;

const HEALTHCARE: Profile = {
  id: 'healthcare',
  name: 'Healthcare practices',
  summary: 'Clinics, hospitals, billing offices and anyone who handles patient information.',
  covers: ['Medical record, chart, encounter and accession numbers', 'Member, subscriber and Medicare beneficiary IDs', 'Patient, guarantor and next of kin names', 'Every date, and ZIP codes, as in the HIPAA identifier list', 'Web addresses and IP addresses', 'Payers, labs, systems and hospitals that must stay readable'],
  patterns: [
    rule('Medical record number', 'mrn|medical[ \\t]+record|med[ \\t]+rec|chart|patient|pt|encounter|visit|csn|fin|accession|specimen', 'MRN', 0.9, VALUE, false),
    { name: 'Medical record number (MRN label)', regex: after('mrn', true) + VALUE, flags: 'gi', type: 'MRN', confidence: 0.92 },
    rule('Member, subscriber or plan ID', 'member|subscriber|insured|group|insurance|medicare|medicaid|beneficiary|policy|payer|payor|health[ \\t]+plan', 'MEMBER', 0.88),
    { name: 'Medicare beneficiary ID', regex: MBI, type: 'MEMBER', confidence: 0.9 },
    { name: 'ZIP code', regex: after(String.raw`zip|zip[ \t]+code|postal[ \t]+code`, true) + String.raw`\d{5}(?:-\d{4})?(?!\d)`, flags: 'gi', type: 'ADDRESS', confidence: 0.85 },
    { name: 'IP address', regex: IPV4, type: 'IP', confidence: 0.8 },
    { name: 'Web address', regex: String.raw`\b(?:https?://|www\.)[^\s<>"')\]]+`, flags: 'gi', type: 'URL', confidence: 0.85 },
    ...IDENTITY,
  ],
  allow: [
    'medicare', 'medicaid', 'tricare', 'blue cross', 'blue shield', 'blue cross blue shield', 'aetna', 'cigna', 'humana', 'unitedhealthcare', 'united healthcare', 'anthem',
    'kaiser permanente', 'centene', 'molina', 'wellcare', 'quest diagnostics', 'labcorp', 'cvs health', 'walgreens', 'epic systems', 'cerner', 'athenahealth', 'mayo clinic',
    'cleveland clinic', 'johns hopkins', 'mass general', 'massachusetts general', 'cedars-sinai', 'mount sinai', 'memorial sloan kettering', 'md anderson', 'baptist health',
    'adventhealth', 'hca healthcare', 'tenet', 'cms', 'hhs', 'fda', 'cdc', 'nih', 'hipaa', 'joint commission', 'american medical association', 'american hospital association',
    'nchmc', 'nationwide children\'s', 'st. jude', 'childrens hospital',
  ],
  columns: [
    { re: String.raw`\b(?:mrn|medical record|med rec|chart|encounter|visit|csn|accession)\b|\bpatient\s*(?:(?:id|no|number|num)\b|#)`, type: 'MRN', why: 'Medical record or encounter number column' },
    { re: String.raw`\b(?:member|subscriber|insurance|medicare|medicaid|policy|payer|payor)\s*(?:(?:id|no|number|num)\b|#)|\bmbi\b`, type: 'MEMBER', why: 'Member or insurance ID column' },
    { re: String.raw`\b(?:admit|admission|discharge|service|visit|procedure|surgery|death|encounter)\s*date\b|\bdate\s*of\s*(?:service|admission|discharge|death|surgery)\b|\bdos\b`, type: 'DATE', why: 'Date of service column' },
    { re: String.raw`\bpatient(?:\s*name)?$|\b(?:patient name|guarantor|subscriber name|next of kin|emergency contact|nok)\b`, type: 'NAME', why: 'Patient or guarantor name column' },
    { re: String.raw`\bpassport\b`, type: 'PASSPORT', why: 'Passport column' },
  ],
  nameLabels: ['patient', 'pt', 'patient name', 'pt name', 'guarantor', 'subscriber', 'policyholder', 'resident', 'client', 'decedent', 'mother', 'father', 'parent', 'guardian', 'spouse', 'emergency contact', 'next of kin', 'nok', 'caregiver', 'responsible party'],
  maskAllDates: true,
  detectors: [vinDetector],
};

export const PROFILES: Record<ProfileId, Profile> = { advisor: ADVISOR, cpa: CPA, insurance: INSURANCE, legal: LEGAL, healthcare: HEALTHCARE };
export const PROFILE_IDS: ProfileId[] = ['advisor', 'cpa', 'insurance', 'legal', 'healthcare'];

export function isProfileId(x: string): x is ProfileId {
  return Object.prototype.hasOwnProperty.call(PROFILES, x);
}

export interface ResolvedProfiles {
  patterns: CustomPattern[];
  allow: string[];
  columns: ColumnRule[];
  nameLabels: string[];
  maskAllDates: boolean;
  detectors: Detector[];
}

/** What a set of switched on profiles adds to the engine. Unknown ids are ignored, repeats are counted once. */
export function resolveProfiles(ids: readonly string[]): ResolvedProfiles {
  const out: ResolvedProfiles = { patterns: [], allow: [], columns: [], nameLabels: [], maskAllDates: false, detectors: [] };
  const seen = new Set<string>();
  for (const id of ids) {
    if (!isProfileId(id) || seen.has(id)) continue;
    seen.add(id);
    const p = PROFILES[id];
    out.patterns.push(...p.patterns);
    out.allow.push(...p.allow);
    out.columns.push(...p.columns);
    out.nameLabels.push(...p.nameLabels);
    if (p.maskAllDates) out.maskAllDates = true;
    for (const d of p.detectors ?? []) if (!out.detectors.includes(d)) out.detectors.push(d);
  }
  return out;
}
