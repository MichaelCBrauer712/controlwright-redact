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

export type ProfileId = 'advisor' | 'cpa' | 'insurance' | 'legal' | 'healthcare' | 'brokerdealer' | 'devops' | 'mortgage' | 'hr' | 'crm';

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
  // "policy number is 123", "employee ID as E-204471" and "policy: 123" count. "the file is 2024" does not, because "is" alone is not a separator.
  const full = String.raw`(?:${NUMW}${GAP}(?:[:#=]|is|was|as)?|[:#=])`;
  // A label that is unmistakable may sit right before the value, or after a comma: "PIN, 771206".
  const tail = bare ? String.raw`(?:${NUMW}${GAP}(?:[:#=,]|is|was|as)?|[:#=,])?` : full;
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
  // "Driver's license for Hollis is D6125-44718-90210": a person's name sits between the label and the number.
  { name: "Driver's license number after a name", regex: String.raw`(?<=\bdriver['’]?s?[ \t]+licen[sc]e[ \t]+for[ \t]+[\p{L}.'’ -]{1,40}?[ \t]+(?:is|was)[ \t]+)${VALUE}`, flags: 'giu', type: 'LICENSE', confidence: 0.88 },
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

// A broker dealer sees customers through order tickets, transfers, wires and complaints more than through policies and plans.
const BROKERDEALER: Profile = {
  id: 'brokerdealer',
  name: 'Broker dealers',
  summary: 'Broker dealers, registered representatives, clearing and compliance staff.',
  covers: ['Customer, account holder and CIP numbers', 'Order, trade and confirmation numbers', 'ACAT, wire and ACH reference numbers', 'Complaint, arbitration and AML case numbers', 'CRD, NFA and representative numbers', "Driver's license and passport numbers from account opening", 'Clearing firms, exchanges, regulators and platforms that must stay readable'],
  patterns: [
    rule('Customer or CIP number', 'customer|cust|cif|cip|account[ \\t]+holder', 'CLIENTID', 0.85),
    rule('Order, trade or confirmation number', 'order|trade|confirmation|confirm|execution|exec|ticket', 'CLIENTID', 0.82),
    rule('ACAT number', 'acat|acat[ \\t]+transfer|acat[ \\t]+id', 'ACCOUNT', 0.88, VALUE, true),
    rule('Wire, ACH or transfer reference', 'transfer|wire|ach|trace', 'ACCOUNT', 0.85),
    rule('Wire or ACH reference label', 'wire[ \\t]+ref(?:erence)?|fed[ \\t]+ref(?:erence)?|ach[ \\t]+trace|trace[ \\t]+(?:no|number|id)|imad|omad', 'ACCOUNT', 0.88, VALUE, true),
    rule('Complaint, arbitration or AML case number', 'complaint|arbitration|arb|adr|finra[ \\t]+case|aml[ \\t]+(?:case|alert)|sar|alert', 'CASE', 0.85, CASE_VALUE),
    // "AML flagged alert AML-2026-1187": an alert or complaint id that mixes letters and digits needs no "no." or colon.
    { name: 'Alert or complaint id with letters and digits', regex: after('alert|complaint', true) + String.raw`(?=[A-Z0-9-]*[A-Z])(?=[A-Z0-9-]*\d)[A-Z][A-Z0-9-]{3,23}(?<=[A-Z0-9])(?![A-Za-z0-9-])`, flags: 'gi', type: 'CASE', confidence: 0.84 },
    rule('CRD or NFA number', 'crd|individual[ \\t]+crd|nfa|nfa[ \\t]+id', 'LICENSE', 0.85, VALUE, true),
    rule('Representative code', 'rep[ \\t]+code|rep[ \\t]+id|rr[ \\t]+code|rr[ \\t]+id|registered[ \\t]+rep(?:resentative)?[ \\t]+(?:code|id)', 'LICENSE', 0.85, VALUE, true),
    rule('Representative number', 'rep|rr', 'LICENSE', 0.8),
    ...IDENTITY,
  ],
  allow: [
    'finra', 'sec', 'sipc', 'msrb', 'nfa', 'cftc', 'occ', 'cboe', 'nyse', 'nasdaq', 'dtcc', 'nscc', 'ice', 'cme group', 'brokercheck', 'reg bi', 'regulation best interest', 'form crs', 'form u4', 'form u5',
    'pershing', 'bny mellon pershing', 'apex clearing', 'fidelity clearing', 'national financial services', 'schwab', 'interactive brokers', 'lpl financial', 'raymond james', 'edward jones',
    'morgan stanley', 'merrill lynch', 'merrill', 'wells fargo advisors', 'stifel', 'ameriprise', 'rbc capital markets', 'jefferies', 'oppenheimer', 'baird', 'janney', 'cetera', 'commonwealth financial',
    'osaic', 'kestra', 'ameritas', 'northwestern mutual', 'tradeweb', 'marketaxess', 'broadridge', 'bloomberg', 'refinitiv', 'factset', 'charles river', 'orion', 'smarsh', 'global relay', 'docusign',
    'american funds', 'vanguard', 'blackrock', 'fidelity', 'franklin templeton', 'pimco', 'invesco', 'jpmorgan', 'goldman sachs', 'citigroup',
  ],
  columns: [
    { re: String.raw`\b(?:customer|cust|cif|cip)\s*(?:(?:id|no|number|num|code)\b|#)`, type: 'CLIENTID', why: 'Customer number column' },
    { re: String.raw`\b(?:order|trade|confirmation|confirm|execution|ticket)\s*(?:(?:id|no|number|num)\b|#)`, type: 'CLIENTID', why: 'Order or trade number column' },
    { re: String.raw`\b(?:acat|wire|ach|transfer)\s*(?:(?:id|no|number|num|ref|reference)\b|#)|\bimad\b|\bomad\b`, type: 'ACCOUNT', why: 'Transfer reference column' },
    { re: String.raw`\b(?:complaint|arbitration|sar|aml)\s*(?:(?:id|no|number|num|case)\b|#)`, type: 'CASE', why: 'Complaint or AML case column' },
    { re: String.raw`\bcrd\b|\bnfa\s*(?:id|no|number)\b|\b(?:rep|rr)\s*(?:(?:id|no|number|num|code)\b|#)`, type: 'LICENSE', why: 'Registration or rep number column' },
    { re: String.raw`\b(?:customer|account holder|joint tenant|beneficial owner|trusted contact|authorized (?:signer|trader))\s*name\b|\bregistered rep(?:resentative)?\b`, type: 'NAME', why: 'Customer or rep name column' },
    { re: String.raw`\bpassport\b`, type: 'PASSPORT', why: 'Passport column' },
  ],
  nameLabels: ['customer', 'customers', 'account holder', 'joint tenant', 'joint account holder', 'beneficial owner', 'trusted contact', 'authorized signer', 'authorized trader', 'registered rep', 'registered representative', 'rep', 'rr', 'complainant', 'principal', 'control person', 'beneficiary', 'tod beneficiary', 'power of attorney', 'poa', 'guardian', 'spouse', 'client'],
};

const GUID = String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-z-])`;
// A user name after its label. Plain system names are not people.
const USER_VALUE = String.raw`(?!(?:admin|administrator|root|guest|user|users|test|system|service|default|anonymous|none|null|unknown|nobody|daemon|sa|postgres|ubuntu|ec2-user|azureuser|localhost|n/a)(?![\p{L}\p{N}._-]))[a-z][a-z0-9._-]{2,31}(?<=[a-z0-9])(?![\p{L}\p{N}_-])`;

// DevOps and security teams paste logs, configs and tickets. What identifies a person or a tenant there is not a name but an account, a user, a machine or a key fingerprint.
const DEVOPS: Profile = {
  id: 'devops',
  name: 'DevOps and security teams',
  summary: 'Engineers, SOC analysts and IT staff who paste logs, configs and tickets into AI.',
  covers: ['Cloud account IDs and ARNs', 'Tenant, subscription and directory IDs', 'User names after "user", "login" or "account name"', 'MAC addresses', 'SSH and certificate fingerprints', 'Tools, vendors and standards that must stay readable'],
  patterns: [
    rule('Cloud account ID', 'aws[ \\t]+account|aws[ \\t]+acct|account[ \\t]+id|owner[ \\t]+id|payer[ \\t]+account|member[ \\t]+account', 'ACCOUNT', 0.9, String.raw`\d{12}(?![\d-])`, true),
    { name: 'Account ID inside an ARN', regex: String.raw`(?<=\barn:aws[a-z-]*:[a-z0-9-]+:[a-z0-9-]*:)\d{12}(?!\d)`, flags: 'g', type: 'ACCOUNT', confidence: 0.92 },
    rule('Tenant, subscription or directory ID', 'tenant|subscription|directory|client|object|principal|app(?:lication)?', 'ACCOUNT', 0.88, GUID),
    { name: 'User name after a label', regex: after(String.raw`user(?:[ \t]*name)?|login|logon|account[ \t]+name|sam(?:account)?name|upn|actor|principal`, true) + USER_VALUE, flags: 'giu', type: 'CUSTOM', confidence: 0.8 },
    { name: 'MAC address', regex: String.raw`(?<![0-9A-Fa-f:-])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![0-9A-Fa-f:-])`, type: 'IP', confidence: 0.85 },
    { name: 'SSH or certificate fingerprint', regex: String.raw`(?<![A-Za-z0-9+/])SHA256:[A-Za-z0-9+/]{43}(?![A-Za-z0-9+/=])|(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{2}:){15,31}[0-9A-Fa-f]{2}(?![0-9A-Fa-f:])`, type: 'SECRET', confidence: 0.86 },
  ],
  allow: [
    'amazon web services', 'aws', 'microsoft azure', 'azure', 'google cloud', 'gcp', 'cloudflare', 'akamai', 'fastly', 'okta', 'auth0', 'ping identity', 'crowdstrike', 'sentinelone', 'palo alto', 'palo alto networks',
    'cisco', 'fortinet', 'fortigate', 'juniper', 'zscaler', 'splunk', 'datadog', 'elastic', 'new relic', 'grafana', 'prometheus', 'pagerduty', 'opsgenie', 'servicenow', 'jira', 'confluence', 'github', 'gitlab', 'bitbucket',
    'jenkins', 'terraform', 'hashicorp', 'ansible', 'kubernetes', 'docker', 'nginx', 'apache', 'redis', 'postgres', 'mysql', 'mongodb', 'qualys', 'tenable', 'nessus', 'rapid7', 'wiz', 'snyk', 'sentinel', 'defender',
    'mitre att&ck', 'mitre', 'nist', 'cis benchmarks', 'owasp', 'soc 2', 'iso 27001', 'pci dss', 'fedramp', 'cisa', 'us-cert', 'microsoft', 'google', 'apple', 'red hat', 'ubuntu', 'debian', 'windows server', 'active directory',
  ],
  columns: [
    { re: String.raw`\b(?:aws\s*)?account\s*(?:id|number)\b|\bowner\s*id\b|\btenant\s*id\b|\bsubscription\s*id\b|\bdirectory\s*id\b|\barn\b`, type: 'ACCOUNT', why: 'Cloud account or tenant column' },
    { re: String.raw`\b(?:user|username|user\s*name|login|actor|principal|sam\s*account\s*name|upn)\b`, type: 'CUSTOM', why: 'User name column' },
    { re: String.raw`\b(?:src|source|dst|dest|destination|client|server|remote|local)?\s*(?:ip|ip\s*address)\b|\bmac(?:\s*address)?\b`, type: 'IP', why: 'IP or MAC address column' },
    { re: String.raw`\b(?:hostname|host\s*name|fqdn|computer\s*name|device\s*name)\b`, type: 'URL', why: 'Host name column' },
  ],
  nameLabels: ['user', 'owner', 'requester', 'requestor', 'assignee', 'reporter', 'analyst', 'on-call', 'oncall', 'responder', 'approver', 'engineer', 'admin', 'author', 'committer', 'contact', 'employee', 'manager'],
};

const DATE_VALUE = String.raw`(?:\d{1,2}[/-]\d{1,2}[/-](?:19|20)?\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?[ \t]+\d{1,2}(?:st|nd|rd|th)?,?[ \t]+(?:19|20)\d{2})(?![\d/])`;

const MORTGAGE: Profile = {
  id: 'mortgage',
  name: 'Mortgage and lending',
  summary: 'Loan officers, processors, underwriters, servicers and title and escrow staff.',
  covers: ['Loan, application, escrow and title order numbers', 'MERS MIN numbers', 'NMLS and license numbers', 'Borrower, co-borrower, guarantor, buyer and seller names', "Driver's license and passport numbers from the application", 'Agencies, investors, bureaus and lenders that must stay readable'],
  patterns: [
    rule('Loan or application number', 'loan|application|app|file|case|fha[ \\t]+case|va[ \\t]+loan|usda', 'CLIENTID', 0.88),
    { name: 'MERS MIN', regex: String.raw`(?<![\d-])\d{7}-\d{10}-\d(?![\d-])`, type: 'CLIENTID', confidence: 0.9 },
    rule('Escrow, title or order number', 'escrow|title|closing|order', 'CLIENTID', 0.85),
    rule('NMLS or license number', 'nmls|nmls[ \\t]+id|mlo|license', 'LICENSE', 0.85, VALUE, true),
    ...IDENTITY,
  ],
  allow: [
    'fannie mae', 'freddie mac', 'ginnie mae', 'fha', 'va', 'usda', 'hud', 'cfpb', 'mers', 'nmls', 'fico', 'experian', 'equifax', 'transunion', 'corelogic', 'black knight', 'encompass', 'ellie mae', 'blend', 'calyx',
    'mortgage cadence', 'docusign', 'zillow', 'rocket mortgage', 'quicken loans', 'loandepot', 'pennymac', 'mr. cooper', 'lendingtree', 'wells fargo home mortgage', 'bank of america', 'chase', 'us bank', 'truist',
    'uniform residential loan application', 'closing disclosure', 'loan estimate', 'truth in lending', 'respa', 'trid', 'hmda', 'first american title', 'fidelity national title', 'stewart title', 'old republic title',
  ],
  columns: [
    { re: String.raw`\b(?:loan|application|escrow|title|file)\s*(?:(?:id|no|number|num)\b|#)|\bmin\b`, type: 'CLIENTID', why: 'Loan or file number column' },
    { re: String.raw`\bnmls\b`, type: 'LICENSE', why: 'NMLS column' },
    { re: String.raw`\b(?:borrower|co-?borrower|applicant|co-?applicant|guarantor|buyer|seller|mortgagor)(?:\s*name)?\b`, type: 'NAME', why: 'Borrower or party name column' },
    { re: String.raw`\bpassport\b`, type: 'PASSPORT', why: 'Passport column' },
  ],
  nameLabels: ['borrower', 'borrowers', 'co-borrower', 'coborrower', 'applicant', 'co-applicant', 'guarantor', 'cosigner', 'co-signer', 'buyer', 'seller', 'mortgagor', 'grantor', 'trustor', 'spouse', 'non-borrowing spouse', 'power of attorney', 'poa', 'loan officer', 'processor', 'underwriter', 'closer', 'notary', 'escrow officer'],
};

const HR: Profile = {
  id: 'hr',
  name: 'Human resources and payroll',
  summary: 'HR teams, recruiters, payroll and benefits staff.',
  covers: ['Employee, badge and payroll numbers', 'Hire, termination, start and leave dates', 'Benefit plan, member and group IDs', 'Grievance, investigation and charge numbers', 'Employee, candidate, supervisor, witness and dependent names', 'Payroll, benefits and recruiting systems that must stay readable'],
  patterns: [
    rule('Employee, badge or payroll number', 'employee|emp|staff|badge|worker|personnel|payroll|associate|associate[ \\t]+id', 'CLIENTID', 0.86),
    rule('Employee ID (spoken label)', 'employee[ \\t]+id|emp[ \\t]+id|badge|payroll[ \\t]+id|worker[ \\t]+id', 'CLIENTID', 0.88, VALUE, true),
    rule('Benefit plan, member or group ID', 'member|enrollee|plan|group|participant|401k|insurance', 'MEMBER', 0.85),
    // "group GRP-44120": a benefit id that starts with letters and holds a digit needs no "no." or colon.
    { name: 'Benefit id with letters and digits', regex: after('group|member|enrollee|plan', true) + String.raw`(?=[A-Z0-9-]*\d)[A-Z]{1,5}-?\d[A-Z0-9-]{2,22}(?<=[A-Z0-9])(?![A-Za-z0-9-])`, flags: 'gi', type: 'MEMBER', confidence: 0.84 },
    rule('Grievance, investigation or charge number', 'grievance|investigation|complaint|eeoc[ \\t]+charge|charge|workers[ \\t]+comp|wc[ \\t]+claim|claim', 'CASE', 0.85, CASE_VALUE),
    { name: 'Employment date after its label', regex: after(String.raw`hire[ \t]+date|date[ \t]+of[ \t]+hire|hired|start[ \t]+date|started|termination[ \t]+date|terminated|separation[ \t]+date|separated|last[ \t]+day|leave[ \t]+(?:start|end)|return[ \t]+date|anniversary|promoted|rehired`, true) + DATE_VALUE, flags: 'gi', type: 'DATE', confidence: 0.86 },
    ...IDENTITY,
  ],
  allow: [
    'adp', 'paychex', 'gusto', 'workday', 'bamboohr', 'rippling', 'trinet', 'justworks', 'zenefits', 'paycom', 'paylocity', 'ukg', 'kronos', 'namely', 'greenhouse', 'lever', 'indeed', 'linkedin', 'glassdoor',
    'eeoc', 'department of labor', 'dol', 'osha', 'nlrb', 'flsa', 'fmla', 'ada', 'cobra', 'erisa', 'shrm', 'human resources', 'blue cross', 'aetna', 'cigna', 'unitedhealthcare', 'fidelity', 'vanguard', 'empower',
  ],
  columns: [
    { re: String.raw`\b(?:employee|emp|staff|badge|worker|payroll|personnel)\s*(?:(?:id|no|number|num|code)\b|#)`, type: 'CLIENTID', why: 'Employee number column' },
    { re: String.raw`\b(?:member|enrollee|plan|group)\s*(?:(?:id|no|number|num)\b|#)`, type: 'MEMBER', why: 'Benefit ID column' },
    { re: String.raw`\b(?:hire|hired|start|termination|term|separation|leave|return|rehire)\s*date\b|\bdate\s*of\s*(?:hire|termination|separation)\b`, type: 'DATE', why: 'Employment date column' },
    { re: String.raw`\b(?:employee|candidate|applicant|supervisor|manager|dependent|spouse|beneficiary|emergency contact)\s*name\b`, type: 'NAME', why: 'Employee or candidate name column' },
    { re: String.raw`\bpassport\b`, type: 'PASSPORT', why: 'Passport column' },
  ],
  nameLabels: ['employee', 'employees', 'candidate', 'applicant', 'new hire', 'supervisor', 'manager', 'reports to', 'reporting to', 'complainant', 'respondent', 'witness', 'dependent', 'spouse', 'beneficiary', 'emergency contact', 'reference', 'recruiter', 'hiring manager', 'terminated'],
};

const CRM: Profile = {
  id: 'crm',
  name: 'Sales and CRM',
  summary: 'Sales teams, account managers and customer success staff.',
  covers: ['Salesforce and HubSpot record IDs', 'Lead, contact, deal, opportunity and account IDs', 'Quote, proposal, purchase order and invoice numbers', 'Personal LinkedIn profile links', 'Contact, prospect, buyer and champion names', 'CRM, sales and meeting tools that must stay readable'],
  patterns: [
    { name: 'Salesforce record ID', regex: String.raw`(?<![A-Za-z0-9])(?:001|003|006|00Q|005|500|0HO|a0[0-9A-Za-z])(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?(?![A-Za-z0-9])`, type: 'CLIENTID', confidence: 0.86 },
    rule('CRM record ID', 'contact|lead|deal|opportunity|opp|company|account|record|prospect|customer|crm', 'CLIENTID', 0.82),
    rule('Quote, order or invoice number', 'quote|proposal|order|po|purchase[ \\t]+order|invoice|contract|sow', 'CLIENTID', 0.8),
    { name: 'Personal LinkedIn profile link', regex: String.raw`\b(?:https?://)?(?:[a-z]{2,3}\.)?linkedin\.com/in/[A-Za-z0-9_%-]{3,100}/?`, flags: 'gi', type: 'URL', confidence: 0.9 },
    ...IDENTITY,
  ],
  allow: [
    'salesforce', 'hubspot', 'outreach', 'salesloft', 'gong', 'zoominfo', 'apollo', 'linkedin', 'sales navigator', 'docusign', 'pandadoc', 'zoom', 'slack', 'microsoft teams', 'calendly', 'dynamics 365',
    'pipedrive', 'zendesk', 'intercom', 'stripe', 'quickbooks', 'closed won', 'closed lost', 'google meet', 'chorus', 'clari', 'drift', 'marketo', 'pardot', 'mailchimp',
  ],
  columns: [
    { re: String.raw`\b(?:lead|contact|deal|opportunity|opp|account|company|record|prospect)\s*(?:(?:id|no|number|num)\b|#)`, type: 'CLIENTID', why: 'CRM record ID column' },
    { re: String.raw`\b(?:quote|proposal|order|po|invoice|contract)\s*(?:(?:id|no|number|num)\b|#)`, type: 'CLIENTID', why: 'Quote or order number column' },
    { re: String.raw`\b(?:contact|lead|prospect|buyer|champion|decision maker|primary contact)(?:\s*name)?\b|\bfull\s*name\b`, type: 'NAME', why: 'Contact name column' },
    { re: String.raw`\blinkedin\b`, type: 'URL', why: 'LinkedIn link column' },
  ],
  nameLabels: ['contact', 'primary contact', 'lead', 'prospect', 'decision maker', 'champion', 'buyer', 'economic buyer', 'signer', 'customer', 'account owner', 'owner', 'rep', 'ae', 'sdr', 'bdr', 'referred by', 'attendees'],
};

export const PROFILES: Record<ProfileId, Profile> = { advisor: ADVISOR, cpa: CPA, insurance: INSURANCE, legal: LEGAL, healthcare: HEALTHCARE, brokerdealer: BROKERDEALER, devops: DEVOPS, mortgage: MORTGAGE, hr: HR, crm: CRM };
export const PROFILE_IDS: ProfileId[] = ['advisor', 'cpa', 'insurance', 'legal', 'healthcare', 'brokerdealer', 'devops', 'mortgage', 'hr', 'crm'];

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
