import { classifyHeader, maskNameCell, normalizeKey, type ColumnRule, type EntityType, type Session } from '../core/index.js';
import { TOKEN_PATTERN, type Vault } from '../core/index.js';
import type { FieldMode, FieldRule, OperationConfig, SystemConfig } from './config.js';

/**
 * Types whose exact value is added to the session as a word to hide everywhere. The ones that the pattern detectors
 * already find by shape (SSN, email, phone and so on) are left out so one value never gets two token numbers.
 */
const REMEMBER_TYPES = new Set<EntityType>(['ACCOUNT', 'CLIENTID', 'POLICY', 'CLAIM', 'CASE', 'MRN', 'MEMBER', 'LICENSE', 'PASSPORT', 'PIN', 'ADDRESS']);

const MAX_TERMS = 3000;
const MAX_NAMES = 5000;

export interface MaskLimits {
  /** Most text and number values one response may hold. */
  maxLeaves: number;
  /** Deepest nesting walked. */
  maxDepth: number;
}

export const DEFAULT_LIMITS: MaskLimits = { maxLeaves: 40_000, maxDepth: 40 };

export interface MaskOutcome {
  data: unknown;
  counts: Partial<Record<EntityType, number>>;
  /** Values replaced because a rule or a field name said so. */
  fieldsMasked: number;
  /** Text values run through the full detection. */
  scanned: number;
  kept: number;
  dropped: number;
  warnings: string[];
}

/**
 * Words that describe an account, not a person. A registration line such as "Robert J. Whitfield IRA" or
 * "Robert J. Whitfield and Margaret A. Whitfield JTWROS" holds a name plus these, and only the name should be learned.
 */
const ACCOUNT_WORDS = new Set([
  'ira', 'roth', 'rollover', 'sep', 'simple', 'traditional', 'inherited', 'beneficiary', 'bene', 'jtwros', 'jttic', 'tod', 'tic', 'cp', 'joint',
  'individual', 'taxable', 'nontaxable', 'account', 'acct', 'fbo', 'utma', 'ugma', 'custodian', 'cust', 'hsa', 'esa', '401k', '403b', '457', '529',
  'pension', 'profit', 'sharing', 'plan', 'brokerage', 'margin', 'cash', 'trustee', 'ttee', 'tten', 'tenants', 'survivorship', 'wros', 'rmd', 'ltd',
]);

/** Reduce a name field to the person or people in it. Returns '' when nothing name like is left. */
export function nameForLearning(text: string): string {
  const words = text.trim().split(/\s+/);
  while (words.length && ACCOUNT_WORDS.has(words[words.length - 1].replace(/[.,;:()]/g, '').toLowerCase())) words.pop();
  while (words.length && ACCOUNT_WORDS.has(words[0].replace(/[.,;:()]/g, '').toLowerCase())) words.shift();
  // An account word in the middle ("Robert Whitfield IRA and Margaret Whitfield") cuts the line there.
  const kept: string[] = [];
  for (const w of words) {
    if (ACCOUNT_WORDS.has(w.replace(/[.,;:()]/g, '').toLowerCase())) break;
    kept.push(w);
  }
  const out = kept.join(' ').replace(/\s+(?:and|&)$/i, '').trim();
  return out;
}

/** What the gateway has learned in this session, so a name found in a field is also found in the notes next to it. */
export class Learned {
  private names = new Set<string>();
  private terms = new Set<string>();
  constructor(
    private readonly session: Session,
    private readonly baseRoster: string,
  ) {}

  addNames(list: string[], clean = true): boolean {
    let changed = false;
    for (const n of list) {
      const t = clean ? nameForLearning(n) : n.trim();
      if (!t || this.names.has(t) || this.names.size >= MAX_NAMES) continue;
      this.names.add(t);
      changed = true;
    }
    return changed;
  }

  applyNames(): void {
    this.session.setRoster([this.baseRoster, ...this.names].filter(Boolean).join('\n'));
  }

  addTerm(text: string, type: EntityType): void {
    const t = text.trim();
    if (t.length < 4 || this.terms.has(t) || this.terms.size >= MAX_TERMS) return;
    this.terms.add(t);
    this.session.manualTerms.push({ text: t, type });
  }

  /** After a restart the vault is loaded from disk. Names and identifiers it holds are taught to the session again. */
  learnFromVault(vault: Vault): void {
    const names: string[] = [];
    for (const e of vault.entries.values()) {
      if ((e.type === 'NAME' || e.type === 'TRUST') && /^\[[A-Z]+_\d+\]$/.test(e.token) && /\s/.test(e.original.trim())) names.push(e.original);
      else if (REMEMBER_TYPES.has(e.type)) this.addTerm(e.original, e.type);
    }
    if (this.addNames(names)) this.applyNames();
  }

  get nameCount(): number {
    return this.names.size;
  }

  get termCount(): number {
    return this.terms.size;
  }
}

interface CompiledRule {
  re: RegExp;
  mode: FieldMode;
}

function esc(s: string): string {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

export function compileRules(rules: FieldRule[]): CompiledRule[] {
  return rules.map((r) => {
    const path = r.path.toLowerCase().replace(/\[[^\]]*\]/g, '');
    const bare = !path.includes('.') && !path.includes('*');
    const body = esc(path).replace(/\*\*/g, '\u0000').replace(/\*/g, '[^.]*').replace(/\u0000/g, '.*');
    return { re: new RegExp(bare ? `(?:^|\\.)${body}$` : `^${body}$`), mode: r.mode };
  });
}

/** "taxId" and "account_number" both become words a header rule can read. */
export function keyWords(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .toLowerCase()
    .trim();
}

const FIRST_KEYS = new Set(['firstname', 'first_name', 'givenname', 'given_name', 'first']);
const LAST_KEYS = new Set(['lastname', 'last_name', 'surname', 'familyname', 'family_name', 'last']);
const MIDDLE_KEYS = new Set(['middlename', 'middle_name', 'middleinitial', 'middle_initial', 'middle']);

type Container = Record<string, unknown> | unknown[];

interface Leaf {
  parent: Container;
  key: string | number;
  /** Replace the whole parent object (an address held as several fields becomes one token). */
  value: string | number;
  path: string;
  keyName: string;
  mode: FieldMode;
  joined?: { owner: Container; ownerKey: string | number };
}

interface Plan {
  leaves: Leaf[];
  nameSeeds: string[];
  drops: Array<{ parent: Container; key: string | number }>;
  warnings: string[];
}

function clone<T>(v: T): T {
  return structuredClone(v);
}

function looksIdKey(k: string): EntityType | null {
  if (/^\d{6,}$/.test(k)) return 'ACCOUNT';
  if (k.includes('@')) return 'EMAIL';
  return null;
}

export interface FieldMasker {
  mask(value: unknown, op: OperationConfig): Promise<MaskOutcome>;
}

export function makeFieldMasker(session: Session, system: SystemConfig, learned: Learned, limits: MaskLimits = DEFAULT_LIMITS): FieldMasker {
  const systemRules = compileRules(system.fields);
  const opCache = new Map<string, CompiledRule[]>();
  const columnRules: ColumnRule[] = [];
  const refreshColumnRules = () => {
    columnRules.length = 0;
    columnRules.push(...(session.options().columnRules ?? []));
  };

  const rulesFor = (op: OperationConfig) => {
    let r = opCache.get(op.id);
    if (!r) {
      r = [...compileRules(op.fields), ...systemRules];
      opCache.set(op.id, r);
    }
    return r;
  };

  function decide(rules: CompiledRule[], path: string, keyName: string, parentKey: string, value: string | number): FieldMode {
    for (const r of rules) if (r.re.test(path)) return r.mode;
    const first = classifyHeader(keyWords(keyName), columnRules);
    let c = first;
    if (c.action === 'scan' && parentKey) c = classifyHeader(`${keyWords(parentKey)} ${keyWords(keyName)}`, columnRules);
    if (c.action === 'mask' && c.type) {
      // "household id" and "client number" name a record, not a person. They are masked as references.
      if ((c.type === 'NAME' || c.type === 'TRUST') && /\b(?:id|ids|no|number|ref|reference|key|code)$/.test(keyWords(keyName))) return 'CLIENTID';
      return c.type;
    }
    if (c.action === 'keep') {
      if (typeof value === 'number') return 'keep';
      // A field that is usually a label or a code can still hold a stray identifier or a sentence, so those are scanned.
      if (/\d{6,}|@|\d{3}-\d{2}-\d{4}/.test(value) || value.length > 60) return 'scan';
      return 'keep';
    }
    if (c.action === 'ambiguous') return 'scan';
    return system.defaultMode;
  }

  function plan(root: unknown, rules: CompiledRule[]): Plan {
    const out: Plan = { leaves: [], nameSeeds: [], drops: [], warnings: [] };
    let count = 0;
    const visit = (node: unknown, parent: Container | null, key: string | number, pathParts: string[], keyName: string, parentKey: string, depth: number): void => {
      if (depth > limits.maxDepth) throw new Error('The response is nested more deeply than the gateway allows.');
      if (node === null || node === undefined || typeof node === 'boolean') return;
      if (typeof node === 'string' || typeof node === 'number') {
        if (!parent) return;
        if (++count > limits.maxLeaves) throw new Error('The response holds more values than the gateway will mask in one call. Ask for a narrower result.');
        const path = pathParts.join('.').toLowerCase();
        const mode = decide(rules, path, keyName, parentKey, node);
        if (mode === 'drop') out.drops.push({ parent, key });
        else if (typeof node === 'string' && node === '') return;
        else out.leaves.push({ parent, key, value: node, path, keyName, mode });
        return;
      }
      if (Array.isArray(node)) {
        node.forEach((item, i) => visit(item, node, i, pathParts, keyName, parentKey, depth + 1));
        return;
      }
      if (typeof node === 'object') {
        const o = node as Record<string, unknown>;
        // Names given in pieces are put together so the person has one entry in the client list.
        const lower = new Map(Object.keys(o).map((k) => [k.toLowerCase(), k]));
        const pick = (set: Set<string>) => {
          for (const k of set) {
            const real = lower.get(k);
            if (real && typeof o[real] === 'string' && (o[real] as string).trim()) return (o[real] as string).trim();
          }
          return '';
        };
        const f = pick(FIRST_KEYS);
        const l = pick(LAST_KEYS);
        if (f && l) out.nameSeeds.push([f, pick(MIDDLE_KEYS), l].filter(Boolean).join(' '));
        // An address kept as street, city, state and zip fields becomes one token.
        if (parent && /address|addr/i.test(keyName) && Object.values(o).every((v) => typeof v === 'string' || typeof v === 'number') && Object.keys(o).length) {
          const path = pathParts.join('.').toLowerCase();
          const explicit = rules.find((r) => r.re.test(path));
          const mode: FieldMode = explicit ? explicit.mode : 'ADDRESS';
          if (mode === 'drop') out.drops.push({ parent, key });
          else if (mode === 'ADDRESS') {
            const joined = Object.values(o).map(String).filter((s) => s.trim()).join(', ');
            out.leaves.push({ parent, key, value: joined, path, keyName, mode: 'ADDRESS', joined: { owner: parent, ownerKey: key } });
            return;
          }
        }
        for (const [k, v] of Object.entries(o)) {
          const idType = looksIdKey(k);
          if (idType) {
            // A key that is itself an account number or an email is a value in disguise. It is renamed to its token below.
            out.leaves.push({ parent: o, key: `\u0001${k}`, value: k, path: [...pathParts, '*'].join('.'), keyName: k, mode: idType });
          }
          visit(v, o, k, [...pathParts, k], k, keyName, depth + 1);
        }
      }
    };
    visit(root, null, '', [], '', '', 0);
    return out;
  }

  return {
    async mask(value, op) {
      refreshColumnRules();
      const rules = rulesFor(op);
      const data = clone(value);
      const p = plan(data, rules);
      const counts: MaskOutcome['counts'] = {};
      const bump = (t: EntityType, n = 1) => {
        counts[t] = (counts[t] ?? 0) + n;
      };
      const outcome: MaskOutcome = { data, counts, fieldsMasked: 0, scanned: 0, kept: 0, dropped: 0, warnings: p.warnings };

      // Step 1: tell the session about every name and identifier in a typed field, so the notes beside them are recognised.
      const nameTexts = new Set<string>(p.nameSeeds);
      const trustTexts = new Set<string>();
      for (const leaf of p.leaves) {
        if ((leaf.mode !== 'NAME' && leaf.mode !== 'TRUST') || typeof leaf.value !== 'string' || !/\s/.test(leaf.value.trim())) continue;
        if (leaf.mode === 'TRUST') trustTexts.add(leaf.value);
        else nameTexts.add(leaf.value);
      }
      const a = learned.addNames([...nameTexts]);
      const b = learned.addNames([...trustTexts], false);
      if (a || b) learned.applyNames();
      for (const leaf of p.leaves) {
        if (typeof leaf.mode === 'string' && REMEMBER_TYPES.has(leaf.mode as EntityType)) learned.addTerm(String(leaf.value), leaf.mode as EntityType);
      }

      const opts = session.options();
      const vault = session.vault;
      const done = new Map<string, string>();
      const set = (leaf: Leaf, v: string) => {
        if (leaf.joined) (leaf.joined.owner as Record<string, unknown>)[leaf.joined.ownerKey as string] = v;
        else (leaf.parent as Record<string, unknown>)[leaf.key as string] = v;
      };
      const renames: Array<{ parent: Record<string, unknown>; from: string; to: string }> = [];

      // Step 2: typed fields.
      for (const leaf of p.leaves) {
        if (leaf.mode === 'keep' || leaf.mode === 'scan' || leaf.mode === 'drop') continue;
        const type = leaf.mode;
        const raw = String(leaf.value);
        const ck = `${type}|${raw}`;
        let token = done.get(ck);
        if (token === undefined) {
          if (type === 'NAME' || type === 'TRUST') {
            // Full detection first, so a registration line such as "Margaret A. Whitfield Roth IRA" keeps its account type and shares tokens with the notes.
            // If nothing was recognised, the whole cell is treated as a name.
            const full = await session.scrubText(raw);
            if (full.text !== raw && new RegExp(TOKEN_PATTERN).test(full.text)) {
              token = full.text;
              for (const [t, n] of Object.entries(full.counts)) bump(t as EntityType, n as number);
            } else {
              const m = await maskNameCell(raw, vault, { ...opts, guessNames: true });
              token = m.text;
              bump('NAME', Math.max(1, m.spans.length));
            }
          } else {
            token = vault.tokenFor({ type, entityKey: normalizeKey(type, raw) }, raw);
            bump(type);
          }
          done.set(ck, token);
        }
        outcome.fieldsMasked++;
        if (typeof leaf.key === 'string' && leaf.key.startsWith('\u0001')) renames.push({ parent: leaf.parent as Record<string, unknown>, from: leaf.key.slice(1), to: token });
        else set(leaf, token);
      }

      // Step 3: text no rule covers goes through the full detection. The same text is only read once.
      for (const leaf of p.leaves) {
        if (leaf.mode === 'keep') {
          outcome.kept++;
          continue;
        }
        if (leaf.mode !== 'scan') continue;
        if (typeof leaf.value !== 'string') continue;
        let res = done.get(`scan|${leaf.value}`);
        if (res === undefined) {
          const m = await session.scrubText(leaf.value);
          res = m.text;
          for (const [t, n] of Object.entries(m.counts)) bump(t as EntityType, n as number);
          done.set(`scan|${leaf.value}`, res);
        }
        outcome.scanned++;
        set(leaf, res);
      }

      // Step 4: keys that were values in disguise, then the dropped fields.
      for (const r of renames) {
        if (!(r.from in r.parent)) continue;
        const v = r.parent[r.from];
        delete r.parent[r.from];
        r.parent[r.to] = v;
      }
      for (const d of p.drops.reverse()) {
        outcome.dropped++;
        if (Array.isArray(d.parent)) d.parent.splice(d.key as number, 1);
        else delete (d.parent as Record<string, unknown>)[d.key as string];
      }
      return outcome;
    },
  };
}
