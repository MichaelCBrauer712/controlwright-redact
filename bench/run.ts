import { mkdirSync, writeFileSync } from 'node:fs';
import { Session } from '../src/core/index.js';
import { parseCsv } from '../src/core/csv.js';
import { generate, type BenchSet, type Gold } from './generate.js';
import { loadBenchModel } from './modelCache.js';
import type { NameModel } from '../src/model/index.js';

interface Counter {
  total: number;
  full: number;
  partial: number;
  miss: number;
}
const newCounter = (): Counter => ({ total: 0, full: 0, partial: 0, miss: 0 });
const pct = (a: number, b: number) => (b === 0 ? 'n/a' : `${((100 * a) / b).toFixed(1)}%`);

interface ModeResult {
  name: string;
  description: string;
  byType: Record<string, Counter>;
  byTier: Record<string, Counter>;
  byWho: Record<string, Counter>;
  byKind: Record<string, Counter>;
  all: Counter;
  detected: number;
  truePositive: number;
  decoyHits: number;
  stray: number;
  decoyTotal: number;
  decoyHitChars: number;
  tables: { sensitive: number; sensitiveMasked: number; safe: number; safeKept: number };
  worstMisses: string[];
}

function coverage(g: Gold, spans: Array<{ start: number; end: number }>): number {
  let covered = 0;
  for (let i = g.start; i < g.end; i++) if (spans.some((s) => s.start <= i && i < s.end)) covered++;
  return covered / (g.end - g.start);
}
const bump = (map: Record<string, Counter>, key: string, outcome: 'full' | 'partial' | 'miss') => {
  const c = (map[key] ??= newCounter());
  c.total++;
  c[outcome]++;
};

async function runMode(set: BenchSet, name: string, description: string, opts: { roster: boolean; strict: boolean; model?: NameModel }): Promise<ModeResult> {
  const res: ModeResult = {
    name,
    description,
    byType: {},
    byTier: {},
    byWho: {},
    byKind: {},
    all: newCounter(),
    detected: 0,
    truePositive: 0,
    decoyHits: 0,
    stray: 0,
    decoyTotal: 0,
    decoyHitChars: 0,
    tables: { sensitive: 0, sensitiveMasked: 0, safe: 0, safeKept: 0 },
    worstMisses: [],
  };
  for (const doc of set.docs) {
    const s = new Session();
    if (opts.roster) s.setRoster(set.roster);
    s.settings.strict = opts.strict;
    if (opts.model) s.detectors = [opts.model];
    const out = await s.scrubText(doc.text);
    const spans = out.spans.map((x) => ({ start: x.start, end: x.end }));
    const sensitive = doc.gold.filter((g) => g.type !== 'KEEP');
    const keeps = doc.gold.filter((g) => g.type === 'KEEP');
    for (const g of sensitive) {
      const cov = coverage(g, spans);
      const outcome = cov >= 0.95 ? 'full' : cov >= 0.3 ? 'partial' : 'miss';
      res.all.total++;
      res.all[outcome]++;
      bump(res.byType, g.type, outcome);
      bump(res.byTier, g.tier, outcome);
      bump(res.byWho, g.who, outcome);
      bump(res.byKind, doc.kind, outcome);
      if (outcome !== 'full' && res.worstMisses.length < 400) res.worstMisses.push(`${outcome.toUpperCase()} ${g.type}/${g.tier}/${g.who} in ${doc.kind}: "${doc.text.slice(g.start, g.end)}"`);
    }
    for (const k of keeps) {
      res.decoyTotal++;
      const cov = coverage(k, spans);
      if (cov > 0) {
        res.decoyHits++;
        res.decoyHitChars += cov * (k.end - k.start);
        if (res.worstMisses.length < 400) res.worstMisses.push(`FALSE MASK on decoy: "${doc.text.slice(k.start, k.end)}"`);
      }
    }
    for (const sp of out.spans) {
      res.detected++;
      const overlapsSensitive = sensitive.some((g) => sp.start < g.end && g.start < sp.end);
      const overlapsKeep = keeps.some((g) => sp.start < g.end && g.start < sp.end);
      if (overlapsSensitive) res.truePositive++;
      else if (!overlapsKeep) {
        res.stray++;
        if (res.worstMisses.length < 400) res.worstMisses.push(`STRAY mask: "${doc.text.slice(sp.start, sp.end)}"`);
      }
    }
  }
  for (const t of set.tables) {
    const s = new Session();
    if (opts.roster) s.setRoster(set.roster);
    s.settings.strict = opts.strict;
    if (opts.model) s.detectors = [opts.model];
    const out = await s.scrubCsv(t.csv);
    const rows = parseCsv(out.text).rows;
    for (const c of t.sensitive) {
      res.tables.sensitive++;
      const after = rows[c.r]?.[c.c] ?? '';
      const words = c.value.split(/[^A-Za-z0-9@.-]+/).filter((w) => w.length >= 4 && !/^(IRA|Roth|Family|Trust|JT|TEN)$/i.test(w));
      const leaked = after === c.value || words.some((w) => after.toLowerCase().includes(w.toLowerCase()));
      if (!leaked) res.tables.sensitiveMasked++;
      else if (res.worstMisses.length < 400) res.worstMisses.push(`TABLE LEAK col ${c.c}: "${c.value}" -> "${after}"`);
    }
    for (const c of t.safe) {
      res.tables.safe++;
      if ((rows[c.r]?.[c.c] ?? '') === c.value) res.tables.safeKept++;
      else if (res.worstMisses.length < 400) res.worstMisses.push(`TABLE OVERMASK col ${c.c}: "${c.value}" -> "${rows[c.r]?.[c.c]}"`);
    }
  }
  return res;
}

function table(map: Record<string, Counter>): string {
  const rows = Object.entries(map).sort((a, b) => a[0].localeCompare(b[0]));
  return ['| Group | Items | Fully masked | Partly masked | Missed |', '|---|---:|---:|---:|---:|', ...rows.map(([k, c]) => `| ${k} | ${c.total} | ${pct(c.full, c.total)} | ${pct(c.partial, c.total)} | ${pct(c.miss, c.total)} |`)].join('\n');
}

async function main() {
  const seed = Number(process.argv[2] ?? 20261127);
  const set = generate(seed, 300, 40);
  const { model, save } = loadBenchModel();
  const modes = [
    await runMode(set, 'A. Roster loaded, standard', 'The advisor pastes the client list. Names of third parties (CPAs, attorneys, advisors) are not on the roster.', { roster: true, strict: false }),
    await runMode(set, 'B. No roster, standard', 'Nothing loaded. Every name has to be found by patterns and context rules alone.', { roster: false, strict: false }),
    await runMode(set, 'C. Roster loaded, strict', 'Same as A with lower thresholds and last four digit account matching.', { roster: true, strict: true }),
    await runMode(set, 'D. Roster loaded, standard, name model on', 'Same as A with the name model added.', { roster: true, strict: false, model }),
    await runMode(set, 'E. No roster, standard, name model on', 'Same as B with the name model added.', { roster: false, strict: false, model }),
    await runMode(set, 'F. Roster loaded, strict, name model on', 'Same as C with the name model added.', { roster: true, strict: true, model }),
  ];
  save();
  const sensitiveSample = set.docs.reduce((n, d) => n + d.gold.filter((g) => g.type !== 'KEEP').length, 0);
  const lines: string[] = [];
  lines.push('# Controlwright Redact benchmark', '');
  lines.push(`Generated by \`npm run bench\`. Seed ${seed}. ${set.docs.length} synthetic documents, ${sensitiveSample} labeled personal data items, ${set.tables.length} synthetic custodian spreadsheets.`, '');
  lines.push('**Read this first.** The documents are synthetic and written by the same team that wrote the detector, so these numbers are optimistic. They are a regression guard and a way to compare changes, not a promise about real client files. The real figure comes from running the tool on a firm\'s own redacted samples. A "fully masked" item has at least 95 percent of its characters covered. A "partly masked" item left some of its characters visible, which still counts as a leak.', '');
  lines.push('**Held out names.** The third party first names used in the documents (Oluwaseun, Mei, Rajesh, Ananya, Tomasz, Yusuf, Chiara, Takeshi, Svetlana, Mateo, Zainab, Lars, Camila, Nikolai, Beatriz, Hamid) were kept out of the detector\'s name list on purpose, so results for third parties measure the context rules and not memorized names. One of them (Yusuf) was already in the list before the benchmark existed.', '');
  lines.push('**What the name model changes.** Modes A to C use the rules and the client list only. Modes D to F add the name model. It is a separate network trained by someone else, so these documents are not tuned to it. It finds full names in any casing, which is where the rules are weakest, and in standard mode it lets the tool drop weak guesses that the model does not agree with (an institution that follows a word like "to"). Strict mode keeps those guesses on purpose, which is why F masks more decoys than D. About a third of the documents are narrative text with no titles, greetings or signatures, added to test exactly this.', '');
  lines.push('**Known limits shown by this run.** The model only recognizes full names. A client first name or surname that stands alone, in lowercase or with no list loaded, is still found only by the client list, which is why mode E trails mode D. A surname shared with a firm (a client named Price and the firm Price Waterhouse) is ambiguous by nature; add the firm to the never hide list.', '');
  for (const m of modes) {
    lines.push(`## ${m.name}`, '', m.description, '');
    lines.push(`Overall: **${pct(m.all.full, m.all.total)} fully masked**, ${pct(m.all.partial, m.all.total)} partly masked, ${pct(m.all.miss, m.all.total)} missed (${m.all.total} items).`, '');
    lines.push(`Precision: ${pct(m.truePositive, m.detected)} of ${m.detected} masks landed on real personal data. ${m.decoyHits} of ${m.decoyTotal} decoys (custodians, fund names, firms) were wrongly masked. ${m.stray} masks hit ordinary text.`, '');
    lines.push(`Spreadsheets: ${pct(m.tables.sensitiveMasked, m.tables.sensitive)} of personal data cells masked, ${pct(m.tables.safeKept, m.tables.safe)} of securities data cells left untouched.`, '');
    lines.push('### By type', '', table(m.byType), '', '### By difficulty', '', table(m.byTier), '', '### By who', '', table(m.byWho), '', '### By document kind', '', table(m.byKind), '');
  }
  mkdirSync('bench/out', { recursive: true });
  mkdirSync('docs', { recursive: true });
  writeFileSync('docs/BENCHMARK.md', lines.join('\n') + '\n');
  writeFileSync('bench/out/results.json', JSON.stringify(modes, null, 2));
  writeFileSync('bench/out/misses.txt', modes.map((m) => `=== ${m.name}\n${m.worstMisses.join('\n')}`).join('\n\n'));
  console.log(lines.join('\n'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
