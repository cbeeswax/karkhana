// Shared fixtures for the core tests: the gate: base checks and conflicts, the review panel, diffs, slop and size findings, failure signatures and dependency manifests (split from core-shared.mts, #580).
import assert from 'node:assert/strict';
import {
  addedDependencies,
  decideGateBase,
  decidePanel,
  failureSignature,
  mergeConfig,
  parseDiff,
  scanDiff,
} from '../../factory/lib/core.mts';
import type { Config, SlopRule } from '../../factory/lib/core/config-types.mts';
import type { ConflictKind, Finding, PanelDecision, PanelFacts, PanelJob, PanelResolution, ScanResult } from '../../factory/lib/core/gate/index.mts';
import type { GateBaseDecision } from '../../factory/lib/core/host.mts';
import type { AddedDependency } from '../../factory/lib/core/manifests.mts';
import { cfg, wholeConfig } from './base.mts';

export const G = 'a'.repeat(40);
export const H = 'b'.repeat(40);
export const facts = (over: BaseCheckFactsOver = {}): BaseCheckFactsOver => ({ gatedHead: G, head: G, baseInHead: false, worktree: true, merge: null, checks: null, ...over });
/** The facts decideBaseCheck reads, as facts() fills them in; a test may give any of them any value, a hostile one included. */
export type BaseCheckFactsOver = Partial<Record<'gatedHead' | 'head' | 'keepsPinned' | 'baseInHead' | 'worktree' | 'merge' | 'checks' | 'skipped', unknown>>;
export const swapped = (cmd: string, name: string = 'test'): { checks: { name: string; cmd: string }[] } => ({ checks: [{ name, cmd }] });

// Conflict markers are assembled at runtime, so this file never looks like an unresolved merge.
// (Written out as a list of four, not mapped, so each name is a string and not possibly undefined.)
const conflictMarker = (c: string): string => c.repeat(7);
export const [OPEN, MID, BASE, CLOSE] = [conflictMarker('<'), conflictMarker('='), conflictMarker('|'), conflictMarker('>')];
export const block = (ours: string, theirs: string): string[] => [`${OPEN} ours`, ours, MID, theirs, `${CLOSE} theirs`];

// Base conflicts the gate resolves itself (job 191). Fixture F is the spec's import-list conflict, G its one-line twin.
export const CORE_CLOSE = "} from './lib/core.mts';";
export const diff3 = (ours: readonly string[], base: readonly string[], theirs: readonly string[]): string[] => [`${OPEN} HEAD`, ...ours, `${BASE} 1111111`, ...base, MID, ...theirs, `${CLOSE} 2222222`];
/** The pieces fixture F is made of: the lines before the conflict block, each side of it, and the lines after. */
export interface FParts {
  head: string[];
  ours: string[];
  base: string[];
  theirs: string[];
  tail: string[];
}
export const F_PARTS: FParts = { head: ['import {', '  alpha,'], ours: ['  beta,'], base: [], theirs: ['  charlie,'], tail: ['  delta,', CORE_CLOSE, '', 'export const x = alpha;'] };
export const F = (over: Partial<FParts> = {}): string => {
  const p = { ...F_PARTS, ...over };
  return `${[...p.head, ...diff3(p.ours, p.base, p.theirs), ...p.tail].join('\n')}\n`;
};
export const G_LINE = (names: string, from: string = './core.mts'): string => `import { ${names} } from '${from}';`;
export const G_TEXT = (ours: string | string[] = G_LINE('one, two'), base: string | string[] = G_LINE('one'), theirs: string | string[] = G_LINE('one, three'), tail: string[] = ['', 'run(one);']): string =>
  `${[...diff3([ours].flat(), [base].flat(), [theirs].flat()), ...tail].join('\n')}\n`;
// F with its 1-based line `n` replaced (null removes it, an array inserts several).
export const lineOf = (text: string, n: number, line: string | string[] | null): string => { const l = text.split('\n'); l.splice(n - 1, 1, ...(line === null ? [] : [line].flat())); return l.join('\n'); };
export const RESOLVED_F = `import {\n  alpha,\n  beta,\n  charlie,\n  delta,\n${CORE_CLOSE}\n\nexport const x = alpha;\n`;
/** The modes git recorded for a conflicted file's three stages (base, ours, theirs), as a conflict fact holds them. */
export type StageModes = Record<1 | 2 | 3, string>;
export const REGULAR: StageModes = { 1: '100644', 2: '100644', 3: '100644' };
/** One conflicted file as job.mjs gathers it for classifyBaseConflict; a test may override any field with any value. */
export interface ConflictFact {
  path: unknown;
  stages: unknown;
  text: unknown;
  [field: string]: unknown;
}
export const fact = (text: unknown = F(), over: Record<string, unknown> = {}): ConflictFact => ({ path: 'app.mjs', stages: REGULAR, text, ...over });
export const modes = (m: string): StageModes => ({ 1: m, 2: m, 3: m });
/** The code of each reason the gate gives for a file it will not resolve: F and I for a base conflict, H for a headline conflict, C for a regeneration. */
export type ReasonCode = 'F0' | 'F1' | 'F2' | 'F3' | 'F4' | 'I1' | 'I2' | 'I3' | 'I4' | 'I5' | 'I6' | 'I7' | 'I8' | 'H1' | 'H2' | 'H3' | 'H4' | 'C1' | 'C2' | 'C3' | 'C5' | 'C7' | 'C8';
const FILE_REASONS = {
  F0: 'the conflict facts for this file cannot be read', F1: 'git did not record all three stages of this file',
  F2: "a side is not a regular file, or the two sides' modes differ", F3: 'the file cannot be read as UTF-8 text',
  F4: 'no conflict kind the gate resolves applies to this path', I1: 'the file mixes line endings', I2: 'the file has no conflict markers',
  I3: 'a conflict block is not in diff3 form', I4: 'the conflict blocks do not lie in one import statement',
  I5: 'a conflict block is not inside a plain named import from core.mts on every side', I6: 'a side removed or changed an imported name',
  I7: 'the import would bind a name twice', I8: 'the resolved import does not re-parse',
};
// The H and C reasons (headline conflicts and regenerations) come after them, in the order the tests first gave them.
export const REASON: Record<ReasonCode, string> = {
  ...FILE_REASONS,
  H1: FILE_REASONS.I1, H2: FILE_REASONS.I2, H3: FILE_REASONS.I3, H4: 'a conflict block holds a line other than the benchmark headline', C1: 'the resolution cannot be read',
  C2: 'the regenerated bench/SCORECARD.md cannot be read', C3: 'the regenerated bench/SCORECARD.md does not hold exactly one benchmark headline line',
  C5: 'what the bench changed cannot be read', C7: 'README.md cannot be read', C8: 'README.md changed while the bench ran',
};
export const gateAt = (conflicted: unknown, kinds?: unknown): GateBaseDecision => decideGateBase({ baseInHead: false, dirty: false, ahead: 1, merge: 'conflict', conflicted }, kinds);
export const crlf = (s: string): string => s.replace(/\n/g, '\r\n');
export const BOM = String.fromCharCode(0xfeff);
/** A one-kind list for classifyBaseConflict, with `over` laid on it: any field, given any value, so a test can damage it. */
export const kind = (over?: Record<string, unknown>): Record<string, unknown>[] => [{ kind: 'x', paths: ['**/*.mjs'], module: 'core.mts', resolver: 'import-union', ...over }];
export const noModule: ConflictKind[] = [{ kind: 'x', paths: ['**/*.mjs'], resolver: 'import-union' }];
export const N: string[] = Array.from({ length: 30 }, (_, i) => `n${String(i + 1).padStart(2, '0')}`);
export const NL: string[] = N.map((n) => `  ${n},`);
export const BC: string[] = ['beta', 'charlie'];

// A reopened round 2 of a job whose code and qa reviewers both passed round 1.
export const panelJob: PanelJob = { round: 2, reviewers: [{ name: 'code' }, { name: 'qa' }] };
export const reopened = { round: 2, rule: 'base-conflict', reviewedHead: G, base: H };
export const passed = { code: { verdict: 'pass' }, qa: { verdict: 'pass' } };
export const conflictText = ['one', ...block('job', 'main'), 'seven', 'eight', ''].join('\n');
 // block on lines 2-6
export const udiff = (path: string, ...hunks: string[]): string => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunks.flatMap((h) => [h, '-x', '+y'])].join('\n');
export const resolved = (over: PanelResolution = {}): PanelResolution => ({ conflicted: ['a.txt'], files: ['a.txt'], diff: udiff('a.txt', '@@ -2,5 +2 @@'), texts: { 'a.txt': conflictText }, ...over });
export const panel = (over: PanelFacts = {}, job: PanelJob = panelJob, c: Config = cfg): PanelDecision => decidePanel({ reopened, previous: passed, resolution: resolved(), ...over }, job, c);

// (Written out, not mapped from ['a', 'b', 'c'], so each name is a string and not possibly undefined.)
export const [A, B, C] = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
export const MAX = Number.MAX_SAFE_INTEGER;
export const ok = { ancestor: true, merges: 0 };

// Fake credentials are assembled at runtime so that no scanner flags this file.
export const fakeAws = `AKIA${'ABCDEFGHIJKLMNOP'}`;

export const diffOf = (path: string, lines: readonly string[], { isNew = false }: { isNew?: boolean } = {}): string => [
  `diff --git a/${path} b/${path}`,
  ...(isNew ? ['new file mode 100644'] : []),
  `--- ${isNew ? '/dev/null' : `a/${path}`}`,
  `+++ b/${path}`,
  `@@ -${isNew ? '0,0' : '1,1'} +1,${lines.length} @@`,
  ...lines.map((l) => `+${l}`),
].join('\n');
export const slopRules = (diff: string, c: Config = cfg): string[] => scanDiff(diff, '', c).findings.filter((f) => f.kind === 'slop').map((f) => f.rule);

// Markers for the newer rows, each built from pieces so the gate's scan of this file stays clean.
export const j = (...pieces: string[]): string => pieces.join('');
// Each [path, line] gives exactly one finding of `rule`, or none.
/** A changed file's path and one line added to it, as fires and passes take them. */
export type PathLine = readonly [path: string, line: string];
export const fires = (rule: string, cases: readonly PathLine[]): void => { for (const [path, line] of cases) assert.deepEqual(slopRules(diffOf(path, [line])), [rule], `${path}: ${line}`); };
export const passes = (cases: readonly PathLine[]): void => { for (const [path, line] of cases) assert.deepEqual(slopRules(diffOf(path, [line])), [], `${path}: ${line}`); };
export const on = (paths: readonly string[], lines: readonly string[]): PathLine[] => paths.flatMap((path) => lines.map((line): PathLine => [path, line]));

// The literal runs of a pattern's source, plus ''. A letter escape (\s, \b) becomes a gap; any other escaped character
// stands for itself, so `#\[` gives `#[`. Every hostile input below starts with one of these.
export const keywordsOf = (re: RegExp): string[] => {
  const source = re.source.replace(/\\(.)/gs, (_, c: string) => (/[A-Za-z]/.test(c) ? ' ' : c));
  return ['', ...new Set(source.match(/[A-Za-z0-9@#!_.:\[\]-]+/g) ?? [])];
};

export const COE = j('continue-on', '-error');
export const NV = j('--no', '-verify');

// A diff that changes an existing file: `removed` lines out, `added` lines in, one hunk.
export const changeOf = (path: string, removed: readonly string[], added: readonly string[] = []): string => [
  `diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,${removed.length} +1,${added.length} @@`,
  ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`),
].join('\n');

// diff-too-large (#232): slop.maxDiffLines is a target that flags, slop.diffCeiling (or twice the target) the limit that blocks.
export const sizeLines = (n: number): string[] => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`);
export const sized = (n: number, path: string = 'src/huge.js'): string => diffOf(path, sizeLines(n));
export const sizeFindings = (diff: string, c: Config = cfg, nameStatus: string = ''): { r: ScanResult; size: Finding[] } => {
  const r = scanDiff(diff, nameStatus, c);
  return { r, size: r.findings.filter((f) => f.rule === 'diff-too-large') };
};
export const flagDetail = (n: number, target: number = 800, ceiling: number = 1600): string => `${n} changed lines, over the target of ${target} (blocks over ${ceiling}). Check that the diff holds only what the spec asks for.`;

export const check = (out: unknown, over: Record<string, unknown> = {}): Record<string, unknown> => ({ set: 'main', cmd: 'npm test', code: 1, pass: false, out, ...over });
export const sig = (facts: unknown): string => failureSignature(facts).signature;

// Dependency manifests. hunkOf builds one file's diff from lines prefixed ' ', '+' or '-', starting at `start`.
export const hunkOf = (path: string, lines: readonly string[], start: number = 1): string => {
  const count = (skip: string): number => lines.filter((l) => !l.startsWith(skip)).length;
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -${start},${count('+')} +${start},${count('-')} @@`, ...lines].join('\n');
};
export const depsOf = (path: string, lines: readonly string[], text?: unknown): AddedDependency[] => {
  const [file] = parseDiff(hunkOf(path, lines));
  assert.ok(file, `the diff of ${path} parses to a file`);
  return addedDependencies(file, text);
};
export const depNames = (path: string, lines: readonly string[]): string[] => depsOf(path, lines).map((d) => d.name);
export const ruleFindings = (rule: string, ...args: Parameters<typeof scanDiff>): Finding[] => scanDiff(...args).findings.filter((f) => f.rule === rule);
export const lockRule = (diff: string, tracked: unknown, nameStatus: string = '', c: Config = cfg): Finding[] => ruleFindings('dependency-without-lockfile', diff, nameStatus, c, { tracked });

// Config slop rules (job 22). HEX is the example rule in docs/configuration.md; RED a line it fires on.
export const HEX: SlopRule = { name: 'no-hex-colour', pattern: '#[0-9a-fA-F]{3,8}\\b', paths: ['src/**/*.css'], message: 'Use a design token', severity: 'block' };
export const RED = '  color: #ff0000;';
// `rules` is unknown: the tests give damaged lists too, which scanDiff reports as invalid-slop-rule.
export const withRules = (rules: unknown, c: Config = cfg): Config => wholeConfig(mergeConfig(c, { slop: { rules } }));
