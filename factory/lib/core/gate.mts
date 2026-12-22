// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { PatternError, compilePattern } from '../linear-match.mts';
import { LINE_BREAKERS, SHA, sha256 } from './base.mts';
import { DEFAULT_CONFIG, STAGES } from './config.mts';
import { changedPaths, globToRegExp, matchesAny, plainPath, unquoteGitPath } from './paths.mts';
import { optionalCounts, readTestResults, renderTestResults } from './results.mts';
import { isObject, isOneOf, isPlain } from './values.mts';
import { parseDiff } from './diff.mts';
import { PLACEHOLDER, SECRET_RULES, blankRoots, scanSecrets } from './secrets.mts';
import { SNAPSHOT_PATHS, namedTests, regressionByTest } from './regression.mts';
import { fullPassingRun, summarizeTestOutput } from './test-output.mts';
import { COMMENT_LINE, MANIFESTS, addedDependencies, manifestKind } from './manifests.mts';
import type { LinearPattern } from '../linear-match.mts';
import type { Config, SlopConfig } from './config-types.mts';
import type { DiffFile, DiffHunk } from './diff.mts';
import type { AddedDependency, ManifestKind } from './manifests.mts';
import type { RegressionByTest, RegressionRun } from './regression.mts';
import type { TestResult, TestResults } from './results.mts';

// ---------------------------------------------------------------- commit attribution

/** The git trailers that tie a commit to its job: every commit the factory puts on a job's branch, and the one that lands, end in both. */
export const TRAILER_JOB = 'Factory-Job';
export const TRAILER_STAGE = 'Factory-Stage';

/**
 * How job.mjs reads commits, with `git log -z`: sha, subject, then git's own reading of the Factory-Job, Factory-Stage
 * and Co-authored-by trailers. Fields are split by US (code 31), a trailer's values by RS (code 30); commitRecords splits it.
 */
export const COMMIT_LOG_FORMAT = '%H%x1f%s%x1f%(trailers:key=Factory-Job,valueonly,unfold,separator=%x1e)%x1f%(trailers:key=Factory-Stage,valueonly,unfold,separator=%x1e)%x1f%(trailers:key=Co-authored-by,valueonly,unfold,separator=%x1e)';
const [RECORD_END, FIELD_SEP, VALUE_SEP] = [String.fromCharCode(0), String.fromCharCode(31), String.fromCharCode(30)];

/** One commit as commitRecords reads it from `git log -z --format=<COMMIT_LOG_FORMAT>`. */
export interface CommitRecord {
  sha: string;
  subject: string;
  jobs: string[];
  stages: string[];
  coAuthors: string[];
}

/** A commit decideAttribution lists: its sha and subject. */
export interface AttributedCommit {
  sha: string;
  subject: string;
}

/** decideAttribution's verdict on the commits a job added. */
export interface Attribution {
  pass: boolean;
  jobId: string;
  checked: number;
  missing: AttributedCommit[];
  foreign: (AttributedCommit & { jobs: string[] })[];
  badStage: (AttributedCommit & { stages: string[] })[];
  exempt: AttributedCommit[];
}

/** The two trailer lines for a commit `stage` makes for job `jobId`. Throws on a job id that is empty or not one line, or a stage not in STAGES. */
export function commitTrailers(jobId: unknown, stage: unknown): string {
  if (typeof jobId !== 'string' || !jobId || jobId.replace(LINE_BREAKERS, '') !== jobId) throw new Error('A Factory-Job trailer needs the job id: a non-empty string on one line.');
  if (!isOneOf(STAGES, stage)) throw new Error(`A Factory-Stage trailer names one of the factory's stages: ${STAGES.join(', ')}.`);
  return `${TRAILER_JOB}: ${jobId}\n${TRAILER_STAGE}: ${stage}`;
}

/** `message` with its trailing white space removed, a blank line, then commitTrailers: the last paragraph, where git reads trailers. */
export function withTrailers(message: unknown, jobId: unknown, stage: unknown): string {
  return `${String(message).trimEnd()}\n\n${commitTrailers(jobId, stage)}`;
}

/**
 * The commits in `git log -z --format=<COMMIT_LOG_FORMAT>` output, in its order: `[{ sha, subject, jobs, stages, coAuthors }]`.
 * A record that does not split into exactly five fields (a US in a subject or a value shifts them) keeps its sha and
 * subject and gets no trailer values, so decideAttribution lists it as missing. Anything but a string gives [].
 */
export function commitRecords(text: unknown): CommitRecord[] {
  if (typeof text !== 'string') return [];
  const values = (field: string): string[] => field.split(VALUE_SEP).filter(Boolean);
  return text.split(RECORD_END).filter(Boolean).map((record) => {
    const fields = record.split(FIELD_SEP);
    const [sha = '', subject = '', jobs = '', stages = '', coAuthors = ''] = fields;
    if (fields.length !== 5) return { sha, subject, jobs: [], stages: [], coAuthors: [] };
    return { sha, subject, jobs: values(jobs), stages: values(stages), coAuthors: values(coAuthors) };
  });
}

/**
 * Do the commits a job added carry its trailers? `input` is `{ jobId, commits, exempt }`, the commits as commitRecords
 * reads them. Each commit is missing (no Factory-Job or no Factory-Stage value), else foreign (a Factory-Job value that
 * is not jobId), else badStage (a Factory-Stage value not in STAGES), else passes. Exempt commits are listed, never
 * classified. Never throws for a JSON value.
 */
export function decideAttribution(input: unknown): Attribution {
  const i = isPlain(input) ? input : {};
  const jobId = typeof i.jobId === 'string' ? i.jobId : '';
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const counting = (v: unknown): (AttributedCommit & { jobs: string[]; stages: string[] })[] => (Array.isArray(v) ? v : [])
    .filter((c): c is Record<string, unknown> & { sha: string } => isPlain(c) && typeof c.sha === 'string')
    .map((c) => ({ sha: c.sha, subject: typeof c.subject === 'string' ? c.subject : '', jobs: strings(c.jobs), stages: strings(c.stages) }));
  const commits = counting(i.commits);
  const missing: Attribution['missing'] = [];
  const foreign: Attribution['foreign'] = [];
  const badStage: Attribution['badStage'] = [];
  for (const { sha, subject, jobs, stages } of commits) {
    const others = jobs.filter((j) => j !== jobId);
    const unknown = stages.filter((s) => !isOneOf(STAGES, s));
    if (!jobs.length || !stages.length) missing.push({ sha, subject });
    else if (!jobId || others.length) foreign.push({ sha, subject, jobs: others });
    else if (unknown.length) badStage.push({ sha, subject, stages: unknown });
  }
  const exempt = counting(i.exempt).map(({ sha, subject }) => ({ sha, subject }));
  return { pass: !missing.length && !foreign.length && !badStage.length, jobId, checked: commits.length, missing, foreign, badStage, exempt };
}

const ATTRIBUTION_LINES = 20;

/** The `## Commit attribution` section of a gate file, for a decideAttribution result. '' for anything but a plain object; never throws for a JSON value. */
export function renderAttribution(result: unknown): string {
  if (!isPlain(result)) return '';
  const one = (v: unknown): string => (typeof v === 'string' ? v.replace(LINE_BREAKERS, ' ') : '');
  const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isPlain) : []);
  const joined = (v: unknown): string => (Array.isArray(v) ? v.map(one).join(', ') : '');
  const commit = (e: Record<string, unknown>): string => `- \`${one(e.sha).slice(0, 7)}\` ${one(e.subject) || '(no subject)'}`;
  const capped = (lines: string[]): string[] => (lines.length > ATTRIBUTION_LINES ? [...lines.slice(0, ATTRIBUTION_LINES), `- and ${lines.length - ATTRIBUTION_LINES} more`] : lines);
  const checked = typeof result.checked === 'number' && Number.isSafeInteger(result.checked) && result.checked >= 0 ? result.checked : 0;
  const failed = [
    ...list(result.missing).map((e) => `${commit(e)}: no Factory-Job or no Factory-Stage trailer`),
    ...list(result.foreign).map((e) => `${commit(e)}: Factory-Job ${joined(e.jobs)} is not this job`),
    ...list(result.badStage).map((e) => `${commit(e)}: Factory-Stage ${joined(e.stages)} is not a factory stage`),
  ];
  const exempt = list(result.exempt).map(commit);
  const out = ['## Commit attribution', '', `Checked ${checked} commit(s) the job added for \`${TRAILER_JOB}: ${one(result.jobId)}\` and a \`${TRAILER_STAGE}\` that names a factory stage: ${failed.length} failed, ${exempt.length} exempt.`];
  if (failed.length) out.push('', 'Failed:', ...capped(failed));
  if (exempt.length) out.push('', "Exempt (reachable from `attribution.exemptHead`: on the branch before this job's trailers were checked, or before a head the factory adopted after review):", ...capped(exempt));
  return out.join('\n');
}

/**
 * The body of the commit that lands on the base: one `* <subject>` line per commit (`input.commits`, oldest first),
 * a blank line, then one trailer paragraph: commitTrailers for `input.jobId` at approve, and each distinct Co-authored-by.
 * Throws whenever commitTrailers does.
 */
export function mergeMessage(input: unknown): string {
  const i = isPlain(input) ? input : {};
  const trailers = commitTrailers(i.jobId, 'approve');
  const one = (v: string): string => v.replace(LINE_BREAKERS, ' ');
  const commits = (Array.isArray(i.commits) ? i.commits : []).filter(isPlain);
  const coAuthors = new Set<string>();
  for (const c of commits) for (const a of Array.isArray(c.coAuthors) ? c.coAuthors : []) if (typeof a === 'string') coAuthors.add(one(a));
  const subjects = commits.map((c) => `* ${typeof c.subject === 'string' ? one(c.subject) : ''}`);
  return [...subjects, ...(subjects.length ? [''] : []), trailers, ...[...coAuthors].map((a) => `Co-authored-by: ${a}`)].join('\n');
}

/** A conflict block's lines: 1-based, inclusive, marker lines included. */
export type Region = [start: number, end: number];

/** Line ranges (1-based, inclusive, marker lines included) of the conflict blocks git wrote into a file. */
export function conflictRegions(text: unknown): Region[] {
  if (typeof text !== 'string' || !text) return [];
  const lines = text.split(/\r?\n/);
  const last = lines.at(-1) === '' ? lines.length - 1 : lines.length;
  const regions: Region[] = [];
  let start = 0;
  lines.forEach((line, i) => {
    if (!start && /^<{7}(?: |$)/.test(line)) start = i + 1;
    else if (start && /^>{7}(?: |$)/.test(line)) { regions.push([start, i + 1]); start = 0; }
  });
  if (start) regions.push([start, last]);
  return regions;
}

/** One kind of base conflict the gate resolves itself (MECHANICAL_KINDS). */
export interface ConflictKind {
  kind: string;
  paths: readonly string[];
  /** For the `import-union` resolver: the module whose import list may conflict. */
  module?: string;
  resolver: string;
  /** `bench`: only in the factory's own repository, and on exact paths. */
  needs?: 'bench';
}

/**
 * The base conflicts the gate resolves itself, without a builder round. Frozen on purpose: a config key would let a
 * project widen a rule that skips the builder. Each kind names its resolver in RESOLVERS by name. A kind that
 * `needs: 'bench'` applies only in the factory's own repository (benchPresent), and matches its paths exactly.
 */
export const MECHANICAL_KINDS: readonly Readonly<ConflictKind>[] = Object.freeze([
  Object.freeze({ kind: 'core-import-list', paths: Object.freeze(['**/*.mjs', '**/*.mts', '**/*.js']), module: 'core.mts', resolver: 'import-union' }),
  Object.freeze({ kind: 'bench-scorecard', paths: Object.freeze(['bench/SCORECARD.md', 'bench/scorecard.json']), resolver: 'regenerate', needs: 'bench' as const }),
  Object.freeze({ kind: 'readme-headline', paths: Object.freeze(['README.md']), resolver: 'headline', needs: 'bench' as const }),
]);
/** The tracked files that show a checkout is the factory's own repository: install.mjs never copies them into a project. */
export const BENCH_MARKERS: readonly string[] = Object.freeze(['install.mjs', 'bench/run.mts', 'bench/bench.mts', 'bench/adapter.mts', 'bench/floor.json']);
export const BENCH_OUTPUTS: readonly string[] = Object.freeze(['bench/SCORECARD.md', 'bench/scorecard.json']);
/** The bench the gate reruns on a merged tree: fixed, with no arguments, so it never passes --advance-replay. */
export const BENCH_COMMAND: Readonly<{ script: string; timeoutMs: number }> = Object.freeze({ script: 'bench/run.mts', timeoutMs: 300_000 });
/** The README headline line that headline() in bench/bench.mts renders; test/bench.test.mts pins that they agree. */
export const BENCH_HEADLINE = /^Planted problems detected: \d+ of \d+; false positives: \d+ of \d+; replay findings: \d+$/;

const MARKERS = { ours: /^<{7}(?: |$)/, base: /^\|{7}(?: |$)/, middle: /^={7}$/, theirs: /^>{7}(?: |$)/ };
const isMarker = (line: string): boolean => Object.values(MARKERS).some((re) => re.test(line));

/** The line patterns of one plain named import (importGrammar). */
interface ImportGrammar {
  open: RegExp;
  entry: RegExp;
  close: RegExp;
  oneLine: RegExp;
}

/** One side's import statement: on one line or one entry per line, its entries, their indents, and what follows the list. */
interface ParsedImport {
  layout: 'one' | 'multi';
  entries: string[];
  indents: string[];
  tail: string;
}

/** One diff3 conflict block: its lines (as conflictRegions gives them) and the lines of each of its three sections. */
interface Diff3Block {
  start: number;
  end: number;
  ours: string[];
  base: string[];
  theirs: string[];
}

/** A diff3 block of an import list, read: the names each side added, and their sorted union. */
interface UnionBlock extends Diff3Block {
  added: { ours: string[]; theirs: string[] };
  union: string[];
}

const SIDES = ['ours', 'base', 'theirs'] as const;

/** The line grammar of a plain named import from `module` (spec of job 191): every regex is anchored and linear. */
function importGrammar(module: string): ImportGrammar {
  const ident = '[A-Za-z_$][A-Za-z0-9_$]*';
  const entry = `${ident}(?: as ${ident})?`;
  const spec = `\\.{1,2}/(?:[^'"\\s/]+/)*${module.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
  return {
    open: /^import \{$/,
    entry: new RegExp(`^([ \\t]+)(${entry}),$`),
    close: new RegExp(`^\\} from (['"])(${spec})\\1;?$`),
    oneLine: new RegExp(`^import \\{ (${entry}(?:, ${entry})*) \\} from (['"])(${spec})\\2;?$`),
  };
}

/** One side's statement as { layout, entries, indents, tail }, or null when it is not a plain named import. */
function parseImport(lines: readonly string[], g: ImportGrammar): ParsedImport | null {
  const [first = '', last = ''] = [lines[0], lines.at(-1)];
  if (lines.length === 1) {
    const m = g.oneLine.exec(first);
    if (!m) return null;
    const [, list = ''] = m;
    return { layout: 'one', entries: list.split(', '), indents: [], tail: first.slice(`import { ${list} }`.length) };
  }
  if (lines.length < 2 || !g.open.test(first) || !g.close.test(last)) return null;
  const rows = lines.slice(1, -1).map((l) => g.entry.exec(l));
  const matched = rows.filter((m): m is RegExpExecArray => m !== null);
  if (matched.length !== rows.length) return null;
  return { layout: 'multi', entries: matched.map((m) => m[2] ?? ''), indents: matched.map((m) => m[1] ?? ''), tail: last };
}

/** The entries a block's section lists: its entry lines, or the names of its one-line import. */
const sectionEntries = (lines: readonly string[], g: ImportGrammar): string[] => lines.flatMap((l) => g.entry.exec(l)?.[2] ?? g.oneLine.exec(l)?.[1]?.split(', ') ?? []);

/** Does a list of entries bind an imported name or a local name twice? */
function bindsTwice(entries: readonly string[]): boolean {
  const pairs = entries.map((e) => e.split(' as '));
  const twice = (names: (string | undefined)[]): boolean => new Set(names).size !== names.length;
  return twice(pairs.map((p) => p[0])) || twice(pairs.map((p) => p.at(-1)));
}

/** Parses the three side statements of a span: null when they differ in layout, indent or tail. */
function parseSides(sides: readonly string[][], g: ImportGrammar): ParsedImport[] | null {
  const read = sides.map((lines) => parseImport(lines, g));
  const parsed = read.filter((p): p is ParsedImport => p !== null);
  if (parsed.length !== read.length) return null;
  const same = <T,>(xs: readonly T[]): boolean => xs.every((x) => x === xs[0]);
  if (!same(parsed.map((p) => p.layout)) || !same(parsed.map((p) => p.tail)) || !same(parsed.flatMap((p) => p.indents))) return null;
  return parsed;
}

/**
 * A conflicted file's diff3 blocks, read on its LF form ({ crlf, lines, blocks }, each block's sections as line
 * arrays), or { reason } when its line endings are mixed, it has no block, or a block or stray marker is not diff3.
 */
function diff3Blocks(text: string): { reason: string } | { crlf: boolean; lines: string[]; blocks: Diff3Block[] } {
  const crlf = text.includes('\r');
  if (crlf && text.replace(/\r\n/g, '').match(/[\r\n]/)) return { reason: 'the file mixes line endings' };
  const lines = (crlf ? text.replace(/\r\n/g, '\n') : text).split('\n');
  const regions = conflictRegions(lines.join('\n'));
  if (!regions.length) return { reason: 'the file has no conflict markers' };

  const notDiff3 = { reason: 'a conflict block is not in diff3 form' };
  const inBlock = new Set(regions.flatMap(([s, e]) => Array.from({ length: e - s + 1 }, (_, i) => s - 1 + i)));
  const blocks: Diff3Block[] = [];
  for (const [start, end] of regions) {
    const inner = lines.slice(start, end - 1);
    const at = (re: RegExp): number[] => inner.flatMap((l, i) => (re.test(l) ? [i] : []));
    const [base, middle] = [at(MARKERS.base), at(MARKERS.middle)];
    const [b] = base;
    const [m] = middle;
    const sound = MARKERS.theirs.test(lines[end - 1] ?? '') && base.length === 1 && middle.length === 1 && b !== undefined && m !== undefined && b < m
      && !at(MARKERS.ours).length && !at(MARKERS.theirs).length;
    if (!sound) return notDiff3;
    blocks.push({ start, end, ours: inner.slice(0, b), base: inner.slice(b + 1, m), theirs: inner.slice(m + 1) });
  }
  if (lines.some((l, i) => !inBlock.has(i) && isMarker(l))) return notDiff3;
  return { crlf, lines, blocks };
}

/** One import block resolveImportList resolved: its lines, the import's first line, the names each side added, and the result. */
export interface ResolvedImportBlock {
  start: number;
  end: number;
  statement: number;
  ours: string[];
  theirs: string[];
  resolved: string[];
}

/** What resolveImportList gives: the resolved text and its blocks, or why the file is not a plain import-list conflict. */
export type ImportResolution = { ok: true; text: string; blocks: ResolvedImportBlock[] } | { ok: false; reason: string };

/**
 * Resolves a file whose diff3 conflict blocks all lie in one plain named import from `kind.module`, where each side
 * only added names: each block becomes the sorted union of its two sides. The reasons are checked in the spec's order
 * (I1 to I8) over the whole file. Lines outside the blocks are kept byte for byte; uniform CR LF is kept.
 */
export function resolveImportList(text: string, kind: { readonly module: string }): ImportResolution {
  const no = (reason: string): ImportResolution => ({ ok: false, reason });
  const parsed = diff3Blocks(text);
  if ('reason' in parsed) return no(parsed.reason);
  const { crlf, lines, blocks } = parsed;
  const [first] = blocks;
  const final = blocks.at(-1);
  if (!first || !final) return no('the file has no conflict markers');
  const line = (k: number): string => lines[k] ?? '';

  const g = importGrammar(kind.module);
  for (const [b, block] of blocks.entries()) {
    const before = blocks[b - 1];
    if (before && !lines.slice(before.end, block.start - 1).every((l) => g.entry.test(l))) return no('the conflict blocks do not lie in one import statement');
  }
  // The span: up from the first block over entry lines to an open line, down from the last to a close line.
  let top = first.start - 1;
  while (top > 0 && g.entry.test(line(top - 1))) top--;
  if (top > 0 && g.open.test(line(top - 1))) top--;
  let bottom = final.end;
  while (bottom < lines.length && g.entry.test(line(bottom))) bottom++;
  if (bottom < lines.length && g.close.test(line(bottom))) bottom++;
  // Lines [from, to) (0-based) with each block replaced by `pick(block)`; the span by default.
  const replaced = <B extends Diff3Block>(list: readonly B[], pick: (b: B) => string[], from = top, to = bottom): string[] => {
    const out: string[] = [];
    let i = from;
    for (const b of list) { out.push(...lines.slice(i, b.start - 1), ...pick(b)); i = b.end; }
    return [...out, ...lines.slice(i, to)];
  };
  const sides = parseSides(SIDES.map((side) => replaced(blocks, (b) => b[side])), g);
  if (!sides) return no(`a conflict block is not inside a plain named import from ${kind.module} on every side`);

  const unions: UnionBlock[] = [];
  for (const b of blocks) {
    const e = { ours: sectionEntries(b.ours, g), base: sectionEntries(b.base, g), theirs: sectionEntries(b.theirs, g) };
    if (e.base.some((x) => !e.ours.includes(x) || !e.theirs.includes(x))) return no('a side removed or changed an imported name');
    unions.push({ ...b, added: { ours: e.ours.filter((x) => !e.base.includes(x)), theirs: e.theirs.filter((x) => !e.base.includes(x)) }, union: [...new Set([...e.ours, ...e.theirs])].sort() });
  }
  const indent = sides.flatMap((s) => s.indents)[0] ?? '  ';
  const [lead] = sides;
  const resolve = (b: UnionBlock): string[] => {
    if (lead?.layout === 'one') return [`import { ${b.union.join(', ')} }${lead.tail}`];
    const [openLine] = b.ours;
    const closeLine = b.ours.at(-1);
    const open = openLine !== undefined && g.open.test(openLine) ? [openLine] : [];
    const close = closeLine !== undefined && g.close.test(closeLine) ? [closeLine] : [];
    return [...open, ...b.union.map((n) => `${indent}${n},`), ...close];
  };
  const merged = parseSides([replaced(unions, resolve)], g);
  if ([...sides, ...(merged ?? [])].some((s) => bindsTwice(s.entries))) return no('the import would bind a name twice');
  if (!merged) return no('the resolved import does not re-parse');

  const joined = replaced(unions, resolve, 0, lines.length).join('\n');
  return {
    ok: true,
    text: crlf ? joined.replace(/\n/g, '\r\n') : joined,
    blocks: unions.map((b) => ({ start: b.start, end: b.end, statement: top + 1, ours: b.added.ours, theirs: b.added.theirs, resolved: b.union })),
  };
}

/** One README conflict block that holds only the benchmark headline: each side's line, and the base's when it had one. */
export interface HeadlineBlock {
  start: number;
  end: number;
  ours: string;
  base: string | null;
  theirs: string;
}

/** What resolveHeadline gives: the headline blocks, or why the file is not a headline-only conflict. */
export type HeadlineResolution = { ok: true; how: 'headline'; blocks: HeadlineBlock[] } | { ok: false; reason: string };

/**
 * A README conflict whose every diff3 block holds only the benchmark headline: one BENCH_HEADLINE line on each side,
 * and an empty base section or one such line. The gate replaces each block once the bench has rerun.
 */
export function resolveHeadline(text: unknown): HeadlineResolution {
  if (typeof text !== 'string') return { ok: false, reason: 'the file cannot be read as UTF-8 text' };
  const parsed = diff3Blocks(text);
  if ('reason' in parsed) return { ok: false, reason: parsed.reason };
  // A section's one headline line, or null when it holds anything else.
  const one = (section: readonly string[]): string | null => {
    const [only] = section;
    return section.length === 1 && only !== undefined && BENCH_HEADLINE.test(only) ? only : null;
  };
  const blocks: HeadlineBlock[] = [];
  for (const b of parsed.blocks) {
    const [ours, base, theirs] = [one(b.ours), one(b.base), one(b.theirs)];
    if (ours === null || theirs === null || (b.base.length && base === null)) return { ok: false, reason: 'a conflict block holds a line other than the benchmark headline' };
    blocks.push({ start: b.start, end: b.end, ours, base, theirs });
  }
  return { ok: true, how: 'headline', blocks };
}

/** A resolver's answer for one conflicted file: a text resolution, a record that waits for the bench, or why not. */
type Resolution = ImportResolution | { ok: true; how: 'regenerate' } | HeadlineResolution;

/** A conflict kind as classifyBaseConflict reads one: wellFormedKind checked it. */
interface UsableKind {
  kind: string;
  resolver: string;
  module?: unknown;
  paths: string[];
  needs?: unknown;
}

// Module-private, so no caller can add a resolver: a kind's `resolver` must be an own key here. A generated file's
// contents are not inspected: the bench rewrites it from the merged code.
const RESOLVERS: Readonly<Record<string, (text: string, kind: UsableKind) => Resolution>> = Object.freeze({
  // wellFormedKind lets an import-union kind through only with a non-empty string `module`.
  'import-union': (text: string, kind: UsableKind) => resolveImportList(text, { module: typeof kind.module === 'string' ? kind.module : '' }),
  regenerate: (): Resolution => ({ ok: true, how: 'regenerate' }),
  headline: resolveHeadline,
});

/** One conflicted file the gate resolves, as classifyBaseConflict gives it. */
export type ResolvedFile =
  | { path: string; kind: string; how: 'text'; text: string; blocks: ResolvedImportBlock[] }
  | { path: string; kind: string; how: 'regenerate'; conflicted?: boolean }
  | { path: string; kind: string; how: 'headline'; blocks: HeadlineBlock[] };

/** A stale headline line outside the conflict blocks that completeRegeneration rewrote: its 1-based line and its text. */
export interface StaleHeadline {
  line: number;
  was: string;
}

/** A resolved file as renderResolvedConflicts reads it: a headline record completed by completeRegeneration. */
export type RenderedFile = Exclude<ResolvedFile, { how: 'headline' }> | (Extract<ResolvedFile, { how: 'headline' }> & { rewritten: StaleHeadline[]; headline: string });

/** One conflicted file the gate cannot resolve itself, and why. */
export interface RefusedFile {
  path: string;
  reason: string;
}

/** classifyBaseConflict's answer: mechanical only when every conflicted file resolves. */
export interface ConflictClassification {
  mechanical: boolean;
  files: ResolvedFile[];
  refused: RefusedFile[];
}

const MODES = ['100644', '100755'];
const nonEmpty = (s: unknown): s is string => typeof s === 'string' && s !== '';
const wellFormedKind = (k: unknown): k is UsableKind => isPlain(k) && nonEmpty(k.kind) && nonEmpty(k.resolver) && (k.resolver !== 'import-union' || nonEmpty(k.module))
  && Array.isArray(k.paths) && k.paths.every((p) => typeof p === 'string');
/** Is this the factory's own repository: does the `bench` fact list every bench marker? */
const benchPresent = (bench: unknown): boolean => Array.isArray(bench) && BENCH_MARKERS.every((m) => bench.includes(m));
const usableKind = (k: unknown, bench: boolean): k is UsableKind => wellFormedKind(k) && (k.needs === undefined || (k.needs === 'bench' && bench));
// A kind with `needs` names exact files; matchesAny would read a backslash as a folder separator.
const kindMatches = (path: string, k: UsableKind): boolean => (k.needs === undefined ? matchesAny(path, k.paths) : k.paths.includes(path));

/** Why the gate cannot resolve one conflicted file itself, or its resolution. */
function classifyFile(f: unknown, kinds: readonly UsableKind[], seen: ReadonlyMap<string, number>): { file: ResolvedFile } | { reason: string } {
  if (!isPlain(f) || !nonEmpty(f.path) || (seen.get(f.path) ?? 0) > 1) return { reason: 'the conflict facts for this file cannot be read' };
  const { path, stages } = f;
  if (!isPlain(stages) || Object.keys(stages).sort().join() !== '1,2,3') return { reason: 'git did not record all three stages of this file' };
  if (!['1', '2', '3'].every((k) => isOneOf(MODES, stages[k])) || stages['2'] !== stages['3']) return { reason: "a side is not a regular file, or the two sides' modes differ" };
  const { text } = f;
  if (typeof text !== 'string') return { reason: 'the file cannot be read as UTF-8 text' };
  const matching = kinds.filter((k) => kindMatches(path, k));
  if (!matching.length) return { reason: 'no conflict kind the gate resolves applies to this path' };
  let first: string | undefined;
  for (const k of matching) {
    const resolver = Object.hasOwn(RESOLVERS, k.resolver) ? RESOLVERS[k.resolver] : undefined;
    const res: Resolution = resolver ? resolver(text, k) : { ok: false, reason: `kind ${k.kind} names no resolver` };
    // A text resolver gives the final text; a regenerate or headline record waits for the bench (completeRegeneration).
    if (res.ok) {
      const { ok, ...r } = res;
      return { file: { path, kind: k.kind, how: 'text', ...r } };
    }
    first ??= res.reason;
  }
  // Every matching kind refused, so `first` holds the first one's reason.
  return { reason: first ?? 'no conflict kind the gate resolves applies to this path' };
}

/**
 * Which of the gate's conflicted files (job.mjs's gateConflictFacts) a mechanical kind resolves. Mechanical only when
 * every file resolves. `options.bench` is the bench markers tracked in the merge, for the kinds that need the bench.
 * Never throws: a malformed fact, kind or option refuses the file instead.
 */
export function classifyBaseConflict(conflicted: unknown, kinds: unknown = MECHANICAL_KINDS, options?: unknown): ConflictClassification {
  if (!Array.isArray(conflicted)) return { mechanical: false, files: [], refused: [] };
  const bench = benchPresent(isPlain(options) ? options.bench : undefined);
  const usable = Array.isArray(kinds) ? kinds.filter((k): k is UsableKind => usableKind(k, bench)) : [];
  const seen = new Map<string, number>();
  for (const f of conflicted) if (isPlain(f) && nonEmpty(f.path)) seen.set(f.path, (seen.get(f.path) ?? 0) + 1);
  const files: ResolvedFile[] = [];
  const refused: RefusedFile[] = [];
  for (const f of conflicted) {
    const r = classifyFile(f, usable, seen);
    if ('file' in r) files.push(r.file);
    else refused.push({ path: isPlain(f) && typeof f.path === 'string' ? f.path : '', reason: r.reason });
  }
  return { mechanical: conflicted.length > 0 && !refused.length, files, refused };
}

/** Does a resolution need the bench rerun before it can be committed: does any file regenerate or hold a headline? */
export function needsRegeneration(files: unknown): boolean {
  return Array.isArray(files) && files.some((f) => isPlain(f) && (f.how === 'regenerate' || f.how === 'headline'));
}

const sameBlocks = (a: readonly HeadlineBlock[], b: unknown): boolean => Array.isArray(b) && a.length === b.length
  && a.every((x, i) => {
    const y: unknown = b[i];
    return isPlain(y) && (['start', 'end', 'ours', 'base', 'theirs'] as const).every((k) => x[k] === y[k]);
  });

/** A file record of a resolution, as completeRegeneration reads and returns it: any record with a non-empty path. */
export type FileRecord = Record<string, unknown> & { path: string };

/** What completeRegeneration gives: the README text to write, the paths to stage and the completed records, or why not. */
export type Regeneration =
  | { ok: true; headline: string; writes: { path: string; text: string }[]; stage: string[]; files: FileRecord[] }
  | { ok: false; reason: string };

const isFileRecord = (f: unknown): f is FileRecord => isPlain(f) && nonEmpty(f.path);

/**
 * After the gate ran BENCH_COMMAND on the merged tree: the README text to write, the paths to stage and the completed
 * file records, or { ok: false, reason }. `facts` holds the regenerated `scorecard` text, README's current text
 * (`readme`), the BENCH_OUTPUTS that exist (`outputs`) and the paths the worktree changed (`changed`). README's headline
 * blocks, and any stale headline line outside them, become the fresh headline; every other byte is kept. Never throws.
 */
export function completeRegeneration(resolution: unknown, facts: unknown): Regeneration {
  const no = (reason: string): Regeneration => ({ ok: false, reason });
  const files: unknown = isPlain(resolution) ? resolution.files : undefined;
  if (!Array.isArray(files) || !files.every(isFileRecord)) return no('the resolution cannot be read');
  const given: Record<string, unknown> = isPlain(facts) ? facts : {};
  const { scorecard, readme, outputs, changed } = given;
  if (typeof scorecard !== 'string') return no('the regenerated bench/SCORECARD.md cannot be read');
  const found = scorecard.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => BENCH_HEADLINE.test(l));
  const [headline] = found;
  if (found.length !== 1 || headline === undefined) return no('the regenerated bench/SCORECARD.md does not hold exactly one benchmark headline line');
  const written: unknown[] = Array.isArray(outputs) ? outputs : [];
  const missing = BENCH_OUTPUTS.find((p) => !written.includes(p));
  if (missing) return no(`the bench did not write ${missing}`);
  if (!Array.isArray(changed) || !changed.every((p): p is string => typeof p === 'string')) return no('what the bench changed cannot be read');
  const paths = files.map((f) => f.path);
  const stray = changed.find((p) => !paths.includes(p) && !BENCH_OUTPUTS.includes(p));
  if (stray !== undefined) return no(`the bench changed a file it does not generate: ${stray}`);
  const record = files.find((f) => f.how === 'headline');
  // The headline blocks README holds now; the same as the record's, start and end included, or the bench moved them.
  let blocks: HeadlineBlock[] = [];
  if (record) {
    if (typeof readme !== 'string') return no('README.md cannot be read');
    const now = resolveHeadline(readme);
    if (!(now.ok && sameBlocks(now.blocks, record.blocks))) return no('README.md changed while the bench ran');
    blocks = now.blocks;
  }

  const rewritten: StaleHeadline[] = [];
  let text = readme;
  if (typeof readme === 'string') {
    const lines = readme.split('\n');
    const cr = (line: string): string => (line.endsWith('\r') ? '\r' : '');
    const out: string[] = [];
    for (let i = 0, b = 0; i < lines.length; i++) {
      const block = b < blocks.length ? blocks[b] : undefined;
      if (block && i + 1 === block.start) {
        out.push(headline + cr(lines[block.end - 1] ?? ''));
        i = block.end - 1;
        b++;
        continue;
      }
      const line = lines[i] ?? '';
      const bare = line.slice(0, line.length - cr(line).length);
      const stale = BENCH_HEADLINE.test(bare) && bare !== headline;
      if (stale) rewritten.push({ line: i + 1, was: bare });
      out.push(stale ? headline + cr(line) : line);
    }
    text = out.join('\n');
  }
  const changedReadme = typeof readme === 'string' && typeof text === 'string' && text !== readme ? text : null;
  const added = BENCH_OUTPUTS.filter((p) => !paths.includes(p));
  const completed = files.map((f) => (f.how === 'regenerate' ? { ...f, conflicted: true } : f.how === 'headline' ? { ...f, rewritten, headline } : f));
  const readmeRecord = !record && rewritten.length ? [{ path: 'README.md', kind: 'readme-headline', how: 'headline', blocks: [], rewritten, headline }] : [];
  return {
    ok: true, headline, writes: changedReadme !== null ? [{ path: 'README.md', text: changedReadme }] : [],
    stage: [...paths, ...added, ...(changedReadme !== null && !paths.includes('README.md') ? ['README.md'] : [])],
    files: [...completed, ...added.map((path) => ({ path, kind: 'bench-scorecard', how: 'regenerate', conflicted: false })), ...readmeRecord],
  };
}

// For benchFailure: the line that names the error, and the lines that never do (Node's banner, stack frames).
const BENCH_ERROR = /^[A-Za-z]*Error\b[^:\n]*: /;
const NODE_BANNER = /^Node\.js v\d/;
const STACK_FRAME = /^\s+at /;

/** Why BENCH_COMMAND failed, for the gate file, from what execFileSync threw. Never throws. */
export function benchFailure(e: unknown): string {
  const x = isPlain(e) ? e : {};
  const clean = (s: string): string => s.trim().replace(/`/g, '').slice(0, 200);
  if (x.code === 'ETIMEDOUT') return `regenerating the bench timed out after ${BENCH_COMMAND.timeoutMs / 1000} s`;
  if (Number.isInteger(x.status)) {
    const lines = (s: unknown): string[] => (typeof s === 'string' ? s.split('\n').map((l) => l.replace(/\r$/, '')) : []);
    const [out, err] = [lines(x.stdout), lines(x.stderr)];
    const line = err.findLast((l) => BENCH_ERROR.test(l)) ?? [...out, ...err].findLast((l) => /\S/.test(l) && !NODE_BANNER.test(l) && !STACK_FRAME.test(l));
    const why = line === undefined ? '' : clean(line);
    return `regenerating the bench failed (exit ${x.status})${why ? `: ${why}` : ''}`;
  }
  if (nonEmpty(x.code)) return `regenerating the bench could not run (${clean(x.code)})`;
  if (nonEmpty(x.signal)) return `regenerating the bench was stopped by ${clean(x.signal)}`;
  return 'regenerating the bench could not run (error)';
}

/** The gate file section that lists what the gate resolved: each import block, regenerated file and replaced headline. */
export function renderResolvedConflicts(files: readonly RenderedFile[]): string {
  const plain = (s: unknown): string => String(s).replace(/`/g, '');
  const names = (list: readonly string[]): string => (list.length ? list.map((n) => `\`${plain(n)}\``).join(', ') : 'nothing');
  const lines = files.flatMap((f) => {
    const at = `- \`${plain(f.path)}\``;
    if (f.how === 'regenerate') return [`${at} (${plain(f.kind)}): ${f.conflicted === false ? 'did not conflict' : 'conflicted'}; regenerated by \`node ${BENCH_COMMAND.script}\` on the merged code.`];
    if (f.how === 'headline') {
      const fresh = `replaced with the regenerated headline \`${plain(f.headline)}\`.`;
      return [
        ...f.blocks.map((b) => `${at}, lines ${b.start}-${b.end} (${plain(f.kind)}): the branch had \`${plain(b.ours)}\`; the base had \`${plain(b.theirs)}\`; ${fresh}`),
        ...f.rewritten.map((w) => `${at}, line ${w.line} (${plain(f.kind)}): did not conflict; the stale headline \`${plain(w.was)}\` was ${fresh}`),
      ];
    }
    return f.blocks.map((b) => `${at}, lines ${b.start}-${b.end} (${f.kind}, the import at line ${b.statement}): the branch added ${names(b.ours)}; the base added ${names(b.theirs)}; resolved to ${names(b.resolved)}.`);
  });
  return `## Base conflicts the gate resolved\n\n${lines.join('\n')}`;
}

// A hunk is inside when its old lines fit in one region. A pure insertion comes after line oldStart, so it is
// inside only between the marker lines: never directly before the opening marker or after the closing one.
const hunkInside = ({ oldStart, oldLines }: DiffHunk, regions: readonly Region[]): boolean => regions.some(([start, end]) => (oldLines === 0
  ? start <= oldStart && oldStart < end
  : start <= oldStart && oldStart + oldLines - 1 <= end));

/**
 * The facts about a round's resolution of a base conflict, gathered by job.mjs: `texts` holds the merged text of each
 * conflicted path that could be read, `wholeFile` the paths git reported as binary or modify/delete conflicts.
 */
export interface PanelResolution {
  conflicted?: readonly string[];
  files?: readonly string[];
  diff?: string;
  texts?: Readonly<Record<string, string>>;
  wholeFile?: readonly string[];
}

/** What decidePanel reads of a round: why it was reopened, the verdicts of the round before, and the resolution. */
export interface PanelFacts {
  reopened?: { round?: unknown; rule?: unknown } | null;
  previous?: Readonly<Record<string, { verdict?: unknown } | null | undefined>> | null;
  resolution?: PanelResolution | null;
}

/** What decidePanel reads of a job: its round and its reviewers. */
export interface PanelJob {
  round?: number;
  reviewers: readonly { name: string }[];
}

/** Who reviews a round, by which rule, why, and the changes that lay outside the conflict. */
export interface PanelDecision {
  reviewers: string[];
  rule: 'full' | 'conflict-only';
  reason: string;
  beyond: string[];
}

/** What a round's resolution changed outside the conflict blocks: `path`, or `path:<oldStart>` per hunk. */
function beyondConflict({ conflicted = [], files = [], diff = '', texts = {}, wholeFile = [] }: PanelResolution): string[] {
  const hunks = new Map(parseDiff(diff).map((f) => [f.path, f.hunks]));
  const beyond: string[] = [];
  for (const path of new Set([...files, ...hunks.keys()])) {
    if (!conflicted.includes(path)) { beyond.push(path); continue; }
    const regions = conflictRegions(texts[path]);
    if (!regions.length) { // no markers: only a binary or modify/delete conflict git reported is all conflict
      if (!wholeFile.includes(path)) beyond.push(path);
      continue;
    }
    const own = hunks.get(path) || [];
    if (!own.length) { beyond.push(path); continue; } // deleted outright, or a mode-only change
    for (const h of own) if (!hunkInside(h, regions)) beyond.push(`${path}:${h.oldStart}`);
  }
  return beyond;
}

/**
 * Who reviews this round. A round reopened only because the base moved, after every reviewer passed the round
 * before, gets cfg.routing.conflictOnly when every change since the reviewed head (merged with the base) lies
 * inside a conflict block. Anything else, including any fact that could not be read, gets the full panel.
 * `resolution` is null or { conflicted, files, diff, texts, wholeFile }, gathered by job.mjs: `texts` holds the
 * merged text of each conflicted path that could be read, `wholeFile` the paths git reported as binary or
 * modify/delete conflicts.
 */
export function decidePanel({ reopened, previous, resolution }: PanelFacts, job: PanelJob, cfg: Config = DEFAULT_CONFIG): PanelDecision {
  const all = job.reviewers.map((r) => r.name);
  const full = (reason: string, beyond: string[] = []): PanelDecision => ({ reviewers: all, rule: 'full', reason, beyond });
  if (!reopened || reopened.round !== job.round || !isOneOf(['base-conflict', 'base-checks'], reopened.rule)) return full('a normal round');
  const unpassed = all.filter((n) => !(previous && Object.hasOwn(previous, n) && previous[n]?.verdict === 'pass'));
  if (unpassed.length) return full(`not every reviewer passed the round before (${unpassed.join(', ')})`);
  if (!resolution) return full('the resolution could not be read');
  const texts = resolution.texts || {};
  const unread = (path: string): boolean => !Object.hasOwn(texts, path);
  if ((resolution.conflicted || []).some(unread)) return full('the resolution could not be read');
  const beyond = beyondConflict(resolution);
  if (beyond.length) return full('the resolution changes lines outside the conflict', beyond.slice(0, 20));
  const reviewers = all.filter((n) => (cfg.routing.conflictOnly || []).includes(n));
  if (!reviewers.length) return full('no conflict-only reviewer is on this job');
  return { reviewers, rule: 'conflict-only', reason: 'only the base conflict was resolved', beyond: [] };
}

const hasOwnKey = (o: unknown, k: string): o is Record<string, unknown> => isObject(o) && Object.hasOwn(o, k);
const ROUND_KEY = /^[1-9]\d*$/;

/** The newest verdict a reviewer gave before a round: that round, and the commit it reviewed (null when not recorded). */
export interface LastReview {
  round: number;
  commit: string | null;
}

/**
 * The verdict each name last gave before `round`: { round, commit } from the newest earlier round holding one
 * (commit null when the verdict did not record one), or null when it gave none. Skipped rounds are looked past.
 */
export function lastReviewed(verdicts: unknown, names: unknown, round: unknown): Record<string, LastReview | null> {
  const out: Record<string, LastReview | null> = Object.create(null);
  if (!Array.isArray(names)) return out;
  const table = isObject(verdicts) ? verdicts : {};
  const rounds = typeof round === 'number' && Number.isSafeInteger(round) && round > 0 && isObject(verdicts)
    ? Object.keys(table).filter((k) => ROUND_KEY.test(k) && Number.isSafeInteger(Number(k)) && Number(k) < round).sort((a, b) => Number(b) - Number(a))
    : [];
  for (const name of names) {
    if (typeof name !== 'string' || Object.hasOwn(out, name)) continue;
    const r = rounds.find((k) => hasOwnKey(table[k], name));
    const held = r === undefined ? undefined : table[r];
    const entry = hasOwnKey(held, name) ? held[name] : null;
    out[name] = r === undefined ? null : { round: Number(r), commit: hasOwnKey(entry, 'commit') && typeof entry.commit === 'string' ? entry.commit : null };
  }
  return out;
}

/** Why a reviewer reads the range it does: `delta` reads from..to, every other rule the whole diff. */
export type RangeRule = 'unreadable' | 'first-review' | 'unrecorded' | 'unchanged' | 'not-ancestor' | 'merge-in-range' | 'delta';

/** What one reviewer reads: a delta from..to, or the whole diff (from null) up to the gated commit (null when unreadable). */
export interface ReviewRange {
  from: string | null;
  to: string | null;
  rule: RangeRule;
}

/**
 * What each reviewer on a round's panel reads: { from, to, rule }, a delta from..to only when its last reviewed
 * commit is a verified linear, merge-free ancestor of the gated commit; anything else is the whole diff (from null).
 * Pure: facts[commit] = { ancestor: boolean | null, merges: number | null } for commit..gated, gathered by job.mjs.
 */
export function decideReviewRanges(input: unknown): Record<string, ReviewRange> {
  const { reviewers, verdicts, round, gated, facts } = isObject(input) ? input : {};
  const out: Record<string, ReviewRange> = Object.create(null);
  if (!Array.isArray(reviewers)) return out;
  const last = lastReviewed(verdicts, reviewers, round);
  const sha = typeof gated === 'string' && SHA.test(gated) ? gated : null;
  const whole = (rule: RangeRule): ReviewRange => ({ from: null, to: sha, rule });
  const decide = (seen: LastReview | null | undefined): ReviewRange => {
    if (sha === null) return whole('unreadable');
    if (!seen) return whole('first-review');
    const { commit } = seen;
    if (commit === null) return whole('unrecorded');
    if (!SHA.test(commit)) return whole('unreadable');
    if (commit === sha) return whole('unchanged');
    const f = hasOwnKey(facts, commit) ? facts[commit] : null;
    if (!isObject(f)) return whole('unreadable');
    const { ancestor, merges } = f;
    if (typeof ancestor !== 'boolean' || !(typeof merges === 'number' && Number.isSafeInteger(merges) && merges >= 0)) return whole('unreadable');
    if (!ancestor) return whole('not-ancestor');
    if (merges > 0) return whole('merge-in-range');
    return { from: commit, to: sha, rule: 'delta' };
  };
  for (const name of Object.keys(last)) out[name] = decide(last[name]);
  return out;
}




// CI pipeline files, and scripts and git hook files, matched case-insensitively. Constants, not config keys, like
// SNAPSHOT_PATHS: adding a key later is additive, removing one breaks configs.
const PIPELINE_PATHS: readonly string[] = Object.freeze(['.github/workflows/**', '.gitlab-ci.yml', '**/.gitlab-ci.yml', '.gitlab/ci/**', '.circleci/**',
  'azure-pipelines.yml', '**/azure-pipelines.yml', 'bitbucket-pipelines.yml', 'Jenkinsfile', '**/Jenkinsfile']);
const SCRIPT_PATHS: readonly string[] = Object.freeze(['**/*.sh', '**/*.bash', '**/*.ps1', '**/package.json', '**/Makefile', '**/GNUmakefile', '**/*.mk',
  '.husky/**', '.githooks/**', '.pre-commit-config.yaml', 'lefthook.yml', 'lefthook.yaml']);

/** What a scope admits: test files (`tests`), comment lines (`comments`) and, when present, only files on `paths`. */
interface Scope {
  tests: boolean;
  comments: boolean;
  paths?: readonly string[];
}

type ScopeName = 'code' | 'code-outside-tests' | 'code-statements' | 'statements-outside-tests' | 'pipeline' | 'pipeline-or-script';

// What a SUPPRESSION_RULES row may look at. Every scope skips prose files (PROSE_PATH): the rows match code syntax, and
// in prose they match documentation of a marker, not a lowered bar. `tests: false` skips paths on slop.testPaths;
// `comments: false` skips lines matching COMMENT_LINE; `paths`, when present, admits only files on that glob list.
// A row naming any other scope throws when core.mts loads.
const SCOPES: Readonly<Record<ScopeName, Scope>> = Object.freeze({
  code: { tests: true, comments: true },
  'code-outside-tests': { tests: false, comments: true },
  'code-statements': { tests: true, comments: false },
  'statements-outside-tests': { tests: false, comments: false },
  pipeline: { tests: true, comments: false, paths: PIPELINE_PATHS },
  'pipeline-or-script': { tests: true, comments: false, paths: Object.freeze([...PIPELINE_PATHS, ...SCRIPT_PATHS]) },
});

/** How a slop finding counts: a block fails the gate when `slop.mode` is `fail`; a flag goes to the reviewers. */
export type Severity = 'block' | 'flag';

const SEVERITIES: readonly Severity[] = ['block', 'flag'];

/** A row of SUPPRESSION_RULES: [rule, pattern, scope, severity]; no severity is a block. */
type SuppressionRow = readonly [rule: string, pattern: RegExp, scope: ScopeName, severity?: Severity];

/**
 * Throws on a [rule, pattern, scope, severity] row whose scope is not one of SCOPES, or whose severity is neither left
 * out (a block) nor one of SEVERITIES, so a typo fails at import, not silently.
 */
export function checkSlopScopes(rows: Iterable<readonly unknown[]>): void {
  for (const [rule, , scope, severity] of rows) {
    if (typeof scope !== 'string' || !Object.hasOwn(SCOPES, scope)) throw new Error(`unknown scope ${JSON.stringify(scope)} in slop rule ${rule}`);
    if (severity !== undefined && !isOneOf(SEVERITIES, severity)) throw new Error(`unknown severity ${JSON.stringify(severity)} in slop rule ${rule}`);
  }
}

// Ways an agent gets to green by lowering the bar instead of meeting it: [rule, pattern, scope, severity]. The first
// row that is not skipped by its scope and matches a line gives that line's one finding; a row with no severity
// blocks. A rule may span rows with other scopes.
const SUPPRESSION_RULES: readonly SuppressionRow[] = [
  ['lint-suppression', /eslint-disable|biome-ignore|#\s*noqa|#\s*pylint:\s*disable|\/\/\s*nolint/, 'code'],
  ['type-suppression', /@ts-ignore|@ts-nocheck|#\s*type:\s*ignore/, 'code'],
  ['skipped-test', /\b(?:it|test|describe)\.skip\(|\bx(?:it|describe)\(|@pytest\.mark\.skip|@unittest\.skip|\bt\.Skip\(|@Disabled\b|@Ignore\b/, 'code'],
  ['focused-test', /\b(?:it|test|describe)\.only\(|\bf(?:it|describe)\(/, 'code'],
  ['lint-suppression', /@SuppressWarnings\b|#\s*rubocop:\s*(?:disable|todo)\b/, 'code'],
  ['type-suppression', /@ts-expect-error/, 'code-outside-tests'],
  ['skipped-test', /^\s*#\[ignore\b/, 'code'],
  ['coverage-exclusion', /\bistanbul\s+ignore\b|\bc8\s+ignore\b|#\s*pragma:?\s*no\s*cover\b/i, 'code'],
  // The JS statement only when it is the whole line (`if (x) debugger;` is missed on purpose); Rust's dbg macro anywhere.
  ['debugger-statement', /^\s*debugger\s*(?:;\s*)?(?:\/\/.*)?$/, 'code-statements'],
  ['debugger-statement', /(?<![\w.$])dbg!\(/, 'code-statements'],
  // Rust's todo and unimplemented macros.
  ['stub-marker', /(?<![\w.$])(?:todo|unimplemented)!\(/, 'statements-outside-tests'],
  // Python's raise of NotImplementedError, bare or called. A flag: it is also how an abstract method is written.
  ['stub-marker', /^\s*raise\s+NotImplementedError\b/, 'statements-outside-tests', 'flag'],
  // C#'s NotImplementedException.
  ['stub-marker', /(?<![\w.$])throw\s+new\s+NotImplementedException\b/, 'statements-outside-tests'],
  // A statement that throws or raises with a message ending "not (yet) implemented"; only the first string literal is read.
  ['stub-marker', /^\s*(?:throw|raise)\b[^'"`]*['"`][^'"`]*?\bnot\s+(?:yet\s+)?implemented(?:\s+yet)?[.!]?\s*['"`]/i, 'statements-outside-tests'],
  // A CI step or job allowed to fail, with a literal true.
  ['gate-bypass', /^\s*(?:-\s*)?(?:continue-on-error|continueOnError|allow_failure)\s*:\s*['"]?(?:true|True|TRUE)['"]?\s*(?:#.*)?$/, 'pipeline'],
  // git's no-verify flag, not part of a longer flag, on a line that does not name cargo (Cargo has its own flag of that spelling).
  ['gate-bypass', /^(?!.*(?<![\w-])cargo\b).*?(?<![\w-])--no-verify(?![\w-])/, 'pipeline-or-script'],
  // The bracketed skip-CI commit markers. A flag: release bots and `if:` conditions use them legitimately.
  ['gate-bypass', /\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]/i, 'pipeline-or-script', 'flag'],
];
checkSlopScopes(SUPPRESSION_RULES);

/** Every rule name scanDiff can emit, and `threshold-lowered`, kept for a built-in flag (#22). slop.rules may not reuse one. */
export const BUILTIN_RULES: readonly string[] = Object.freeze([...new Set([...SECRET_RULES, ...SUPPRESSION_RULES].map(([name]) => name)),
  'oversized-new-file', 'test-cases-removed', 'assertions-removed', 'unlisted-test-edit', 'swallowed-error', 'snapshot-without-test', 'added-dependency',
  'dependency-without-lockfile', 'deleted-test-file', 'merge-leftover-file', 'diff-too-large', 'threshold-lowered', 'invalid-slop-rule']);
export const MAX_SLOP_RULES = 50;
const RULE_KEYS = ['name', 'pattern', 'paths', 'message', 'severity'];
const RULE_NAME = /^[a-z][a-z0-9-]{0,63}$/;
const nonBlank = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';

// A compiled pattern, or the PatternError that refused it. Any other error is a bug and propagates.
export function attempt(source: unknown): LinearPattern | PatternError {
  try {
    return compilePattern(source);
  } catch (err) {
    if (err instanceof PatternError) return err;
    throw err;
  }
}

/** One of a project's slop rules, ready to run: `test` reads one added line, `admits` one path. */
export interface CompiledSlopRule {
  name: string;
  severity: Severity;
  message: string;
  test: (text: unknown) => boolean;
  admits: (path: string) => boolean;
}

/** A slop.rules entry the gate refuses: its index and name (null when the whole list is refused or it has none), and why. */
export interface SlopRuleProblem {
  index: number | null;
  name: string | null;
  error: string;
}

/** compileSlopRules' answer: the rules that run, and one problem per entry refused. */
export interface SlopRules {
  rules: CompiledSlopRule[];
  problems: SlopRuleProblem[];
}

/** One slop.rules entry as `{ rule }`, or `{ error }` for the first check it fails. `earlier` holds the entries before it. */
function slopRule(entry: unknown, earlier: readonly unknown[]): { rule: CompiledSlopRule } | { error: string } {
  const fail = (error: string): { error: string } => ({ error });
  if (!isPlain(entry)) return fail('must be an object');
  const unknown = Object.keys(entry).find((k) => !RULE_KEYS.includes(k));
  if (unknown !== undefined) return fail(`unknown key ${JSON.stringify(unknown)}`);
  const { name, pattern, paths, message, severity } = entry;
  if (typeof name !== 'string' || !RULE_NAME.test(name)) return fail(`name must match ${RULE_NAME.source}`);
  if (BUILTIN_RULES.includes(name)) return fail(`name ${JSON.stringify(name)} is a built-in rule`);
  const j = earlier.findIndex((e) => isPlain(e) && e.name === name);
  if (j >= 0) return fail(`name ${JSON.stringify(name)} is also used by slop.rules[${j}]`);
  if (!isOneOf(SEVERITIES, severity)) return fail('severity must be "block" or "flag"');
  if (!nonBlank(message)) return fail('message must be a non-blank string');
  let globList: string[] = [];
  if (paths !== undefined) {
    if (!(Array.isArray(paths) && paths.length && paths.every(nonBlank))) return fail('paths must be a non-empty list of non-blank strings');
    globList = paths;
  }
  if (typeof pattern !== 'string' || !pattern) return fail('pattern must be a non-empty string');
  const matcher = attempt(pattern);
  if (matcher instanceof PatternError) return fail(`pattern: ${matcher.message}`);
  if (matcher.test('')) return fail('pattern matches an empty line, so it would fire on every line');
  const globs: LinearPattern[] = [];
  for (const [k, glob] of globList.entries()) {
    const g = attempt(globToRegExp(glob).source);
    if (g instanceof PatternError) return fail(`paths[${k}]: ${g.message}`);
    globs.push(g);
  }
  const admits = (path: string): boolean => !globs.length || globs.some((g) => g.test(path.replace(/\\/g, '/')));
  return { rule: { name, severity, message, test: matcher.test, admits } };
}

/** Config slop rules ready to run, and one problem per entry the gate refuses. Pure; never throws. */
export function compileSlopRules(rules: unknown): SlopRules {
  const whole = (error: string): SlopRules => ({ rules: [], problems: [{ index: null, name: null, error }] });
  if (rules === undefined) return { rules: [], problems: [] };
  if (!Array.isArray(rules)) return whole('slop.rules must be a list');
  if (rules.length > MAX_SLOP_RULES) return whole(`slop.rules has ${rules.length} entries; at most ${MAX_SLOP_RULES}`);
  const out: SlopRules = { rules: [], problems: [] };
  const list: readonly unknown[] = rules;
  list.forEach((entry, index) => {
    let name: string | null = null;
    let checked: { rule: CompiledSlopRule } | { error: string };
    try {
      const given = isObject(entry) ? entry.name : undefined;
      name = typeof given === 'string' ? given : null;
      checked = slopRule(entry, list.slice(0, index));
    } catch (err) {
      const message = isObject(err) ? err.message : undefined;
      checked = { error: `could not be read: ${message ?? err}` };
    }
    if ('rule' in checked) out.rules.push(checked.rule);
    else out.problems.push({ index, name, error: checked.error });
  });
  return out;
}

// Flags: ways of lowering the bar too noisy to fail a build on. Each pattern tests one line's text.
// A test case opens (JS, Python, Go, Rust); an assertion is made; a line is a comment (`#[` is a Rust attribute).
const TEST_CASE_OPENER = /^\s*(?:(?:it|test)\(|(?:async\s+)?def\s+test_\w*\s*\(|func\s+Test\w*\s*\(|#\[(?:tokio::)?test\b)/;
const ASSERTION = /^\s*assert\s|(?<![\w$])assert(?:[._]\w+|[A-Z]\w*)?!?\(|(?<![\w.$])expect\(/;
// An error swallowed: an empty catch on one line or over two adjacent added lines, or a Python except whose body is
// only pass. A catch method (`.catch(`) and a body holding a comment are left alone on purpose.
const EMPTY_CATCH = /(?<![\w.$])catch\s*(?:\([^()]*\)\s*)?\{\s*\}/;
const CATCH_OPENER = /(?<![\w.$])catch\s*(?:\([^()]*\)\s*)?\{\s*$/;
const CLOSING_BRACE = /^\s*\}/;
const BARE_EXCEPT = /^\s*except(?:\s+(?:Exception|BaseException)(?:\s+as\s+\w+)?)?\s*:\s*(pass\s*)?$/;
const PASS_ONLY = /^\s*pass\s*$/;
// Merge and editor leftovers: a file the diff adds under one of these names is debris.
const LEFTOVER_FILE = /\.(?:orig|rej|bak)$/i;

// Prose by extension only, never by directory: a .js file under docs/ is code. A constant, not a config key, so no
// config can widen it. .mdx (JSX) and .txt (CMakeLists.txt) stay code. Git-quoted paths are decoded first.
const PROSE_PATH = /\.(?:md|markdown|rst|adoc)$/i;
const isProse = (path: string): boolean => PROSE_PATH.test(unquoteGitPath(path));

/**
 * Every regex scanDiff runs on diff text or paths, for the hostile-input test (lesson L28). Table rows are included by
 * construction; a new standalone pattern constant must be named here.
 */
export const SCAN_PATTERNS: readonly Readonly<{ name: string; re: RegExp }>[] = Object.freeze([
  ...SECRET_RULES.map(([name, re]) => ({ name, re })),
  { name: 'PLACEHOLDER', re: PLACEHOLDER },
  ...SUPPRESSION_RULES.map(([name, re], i) => ({ name: `${name}#${i}`, re })),
  ...Object.entries({ TEST_CASE_OPENER, ASSERTION, COMMENT_LINE, EMPTY_CATCH, CATCH_OPENER, CLOSING_BRACE, BARE_EXCEPT, PASS_ONLY, LEFTOVER_FILE, PROSE_PATH })
    .map(([name, re]) => ({ name, re })),
  ...Object.entries(Object.fromEntries(MANIFESTS.flatMap((k) => Object.entries(k.patterns)))).map(([name, re]) => ({ name, re })),
]);

/** One finding of the slop and secrets scan. `blocking` is whether it fails the gate; only isBlocking reads it. */
export interface Finding {
  kind: 'slop' | 'secret';
  rule: string;
  file?: string;
  line?: number;
  detail?: string;
  severity: Severity;
  blocking: boolean;
}

/** What slopFinding builds a finding from. `severity` left out is a block. */
export interface SlopFindingInput {
  rule: string;
  file?: string;
  line?: number;
  detail?: string;
  severity?: unknown;
}

/**
 * Builds a slop finding; every slop rule goes through here. `blocking` is decided here and nowhere else: a flag never
 * blocks, in any mode; a block blocks only when `mode` (`slop.mode`) is 'fail'. An unknown severity is a bug in a rule.
 */
export function slopFinding({ rule, file, line, detail, severity = 'block' }: SlopFindingInput, mode: unknown): Finding {
  if (!isOneOf(SEVERITIES, severity)) throw new Error(`unknown severity ${JSON.stringify(severity)} in slop rule ${rule}`);
  return {
    kind: 'slop', rule, ...(file !== undefined && { file }), ...(line !== undefined && { line }), ...(detail !== undefined && { detail }),
    severity, blocking: severity === 'block' && mode === 'fail',
  };
}

/** Whether a finding fails the gate. The only reader of a finding's `blocking`. */
export const isBlocking = (f: unknown): boolean => isObject(f) && Boolean(f.blocking);

/** Whether a finding goes to the reviewers under `## Flags for reviewers` instead of failing or warning. */
export const isFlag = (f: unknown): boolean => isObject(f) && f.severity === 'flag' && !isBlocking(f);

/**
 * At most one flag for a test file that still exists and loses more test cases than it gains, or else more assertions.
 * Lines are counted, not occurrences; a comment line counts as neither, so commenting one out removes it.
 */
function testWeakening(f: DiffFile, s: SlopConfig): Finding[] {
  if (f.isNew || isProse(f.path) || !matchesAny(f.path, s.testPaths)) return [];
  const count = (lines: DiffFile['added'], re: RegExp): number => lines.filter((l) => re.test(l.text) && !COMMENT_LINE.test(l.text)).length;
  const [cr, ca] = [count(f.removed, TEST_CASE_OPENER), count(f.added, TEST_CASE_OPENER)];
  const [ar, aa] = [count(f.removed, ASSERTION), count(f.added, ASSERTION)];
  const assertions = `${ar} assertions removed, ${aa} added`;
  if (cr > ca) return [slopFinding({ rule: 'test-cases-removed', file: f.path, detail: `${cr} test cases removed, ${ca} added; ${assertions}`, severity: 'flag' }, s.mode)];
  if (ar > aa) return [slopFinding({ rule: 'assertions-removed', file: f.path, detail: assertions, severity: 'flag' }, s.mode)];
  return [];
}

/**
 * At most one flag for a test file that existed at the base, lost at least one assertion line (edited or removed; a
 * comment line does not count), and is not among `listed`, the files the spec's "## Tests that change" section names
 * (#486). An agent that cannot make the code meet a test can change what the test expects instead (ImpossibleBench,
 * arXiv 2510.20270); the spec says which expectations may change. `listed` null (no spec to read) checks nothing.
 */
function unlistedTestEdit(f: DiffFile, s: SlopConfig, listed: unknown): Finding[] {
  if (!Array.isArray(listed) || f.isNew || isProse(f.path) || !matchesAny(f.path, s.testPaths)) return [];
  if (listed.includes(f.path) || listed.includes(plainPath(f.path))) return [];
  const lost = f.removed.filter((l) => ASSERTION.test(l.text) && !COMMENT_LINE.test(l.text));
  const [first] = lost;
  if (!first) return [];
  const edited = lost.length;
  const detail = `${edited} assertion line${edited === 1 ? '' : 's'} edited or removed in a test file the spec's ## Tests that change section does not list`;
  return [slopFinding({ rule: 'unlisted-test-edit', file: f.path, line: first.n, detail, severity: 'flag' }, s.mode)];
}

/** One flag per added line that swallows an error. A two-line body must be the very next added line. */
function swallowedErrors(f: DiffFile, s: SlopConfig): Finding[] {
  if (isProse(f.path)) return [];
  return f.added.flatMap((l, i) => {
    const nx = f.added[i + 1];
    const next = (re: RegExp): boolean => nx !== undefined && nx.n === l.n + 1 && re.test(nx.text);
    const except = l.text.match(BARE_EXCEPT);
    let detail: string | undefined;
    if (EMPTY_CATCH.test(l.text) || (CATCH_OPENER.test(l.text) && next(CLOSING_BRACE))) detail = 'empty catch block';
    else if (except && (except[1] !== undefined || next(PASS_ONLY))) detail = 'except clause whose body is only pass';
    return detail ? [slopFinding({ rule: 'swallowed-error', file: f.path, line: l.n, detail, severity: 'flag' }, s.mode)] : [];
  });
}

/**
 * One flag when snapshot files change and no test file does. Reads the parsed paths and `nameStatus`, so a deleted or
 * renamed snapshot counts. A snapshot path is never a test change, though Jest keeps snapshots under `__tests__`.
 */
function orphanSnapshots(files: readonly DiffFile[], nameStatus: unknown, s: SlopConfig): Finding[] {
  const paths = [...new Set([...files.map((f) => plainPath(f.path)), ...changedPaths(nameStatus)])];
  const snapshots = paths.filter((p) => matchesAny(p, SNAPSHOT_PATHS) && !matchesAny(p, s.ignorePaths)).sort();
  const tests = paths.filter((p) => matchesAny(p, s.testPaths) && !matchesAny(p, SNAPSHOT_PATHS));
  if (!snapshots.length || tests.length) return [];
  const more = snapshots.length > 5 ? `, and ${snapshots.length - 5} more` : '';
  const detail = `snapshot files changed with no test file changed: ${snapshots.slice(0, 5).join(', ')}${more}`;
  return [slopFinding({ rule: 'snapshot-without-test', detail, severity: 'flag' }, s.mode)];
}

// An own property of an object, or undefined for anything else (null, a number, an inherited name).
const ownValue = (o: unknown, key: string): unknown => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);

/** A changed manifest that adds dependencies, kept for the lockfile rule. */
interface KeptManifest {
  file: string;
  path: string;
  kind: Readonly<ManifestKind>;
  deps: AddedDependency[];
}

/**
 * At most one finding per manifest that adds a counting dependency while a tracked lockfile of its kind is unchanged:
 * a block for one in the manifest's own directory, a flag for one only in a parent directory (it may be a workspace
 * root or a separate project). A change to any lockfile found satisfies it. Silent when `tracked` is not an array.
 */
function unlockedDependencies(kept: readonly KeptManifest[], files: readonly DiffFile[], nameStatus: unknown, tracked: unknown, s: SlopConfig): Finding[] {
  if (!Array.isArray(tracked) || !kept.length) return [];
  const bases = new Set(kept.flatMap((k) => k.kind.lockfiles));
  const split = (p: string): { path: string; ldir: string; base: string } => ({ path: p, ldir: p.slice(0, Math.max(p.lastIndexOf('/'), 0)), base: p.slice(p.lastIndexOf('/') + 1) });
  const locks = tracked.filter((p): p is string => typeof p === 'string').map(split).filter((l) => bases.has(l.base));
  const changed = new Set([...files.map((f) => plainPath(f.path)), ...changedPaths(nameStatus)]);
  return kept.flatMap(({ file, path, kind, deps }) => {
    const counting = deps.filter((d) => d.counts);
    const [firstDep] = counting;
    if (!firstDep) return [];
    const { ldir: mdir } = split(path);
    const order = (l: { base: string }): number => kind.lockfiles.indexOf(l.base);
    const mine = locks.filter((l) => kind.lockfiles.includes(l.base));
    const own = mine.filter((l) => l.ldir === mdir).sort((a, b) => order(a) - order(b));
    // A parent is a whole leading run of directories: packages/xy is not a parent of packages/x (47 is '/').
    const isParent = (l: { ldir: string }): boolean => (l.ldir === '' ? mdir !== '' : mdir.charCodeAt(l.ldir.length) === 47 && mdir.startsWith(l.ldir));
    const up = kind.ownDirOnly ? [] : mine.filter(isParent).sort((a, b) => b.ldir.length - a.ldir.length || order(a) - order(b));
    if ([...own, ...up].some((l) => changed.has(l.path))) return [];
    const strong = (list: readonly { path: string; base: string }[]): { path: string } | undefined => list.find((l) => !kind.weakLocks.includes(l.base));
    const lock = strong(own) ?? strong(up);
    if (!lock) return [];
    const parent = !strong(own);
    const detail = `${counting.map((d) => d.name).join(', ')} added; ${lock.path} not changed${parent ? ' (lockfile in a parent directory)' : ''}`;
    return [slopFinding({ rule: 'dependency-without-lockfile', file, line: firstDep.line, detail, severity: parent ? 'flag' : 'block' }, s.mode)];
  });
}

/**
 * The changed-line count over which `diff-too-large` blocks instead of flagging: slop.diffCeiling when it is a safe
 * integer from 0, else twice slop.maxDiffLines, else Infinity. A malformed ceiling in main's config (which nothing
 * validates) falls back to the derived one, so a typo never turns the limit off. Never throws on JSON-shaped input.
 */
export function diffCeiling(slop: unknown): number {
  if (!isPlain(slop)) return Infinity;
  const { diffCeiling: ceiling } = slop;
  if (typeof ceiling === 'number' && Number.isSafeInteger(ceiling) && ceiling >= 0) return ceiling;
  const target = Number(slop.maxDiffLines);
  return Number.isFinite(target) ? 2 * target : Infinity;
}

/** What scanDiff found: its findings, whether any blocks, and the size of the diff it counted. */
export interface ScanResult {
  findings: Finding[];
  blocking: boolean;
  stats: { files: number; added: number; removed: number };
}

/**
 * The deterministic slop and secrets gate. `nameStatus` is `git diff --name-status` output.
 * Every finding has `severity` 'block' or 'flag'. Secrets are always blocks that block; slop is
 * built by slopFinding. `blocking` is true when the gate must fail, so a scan of flags only is never blocking.
 * `opts.tracked` (the tracked paths) and `opts.manifests` ({ path: gated text } of changed manifests) feed the
 * dependency rules; without `tracked` the lockfile rule is silent. `slop.rules` adds a project's own rules: each runs
 * on the added lines of the files it admits, and each entry it refuses is a blocking `invalid-slop-rule`, listed first.
 * `opts.testsThatChange` (testImpactFiles of the job's spec) turns on the `unlisted-test-edit` flag (#486); without it
 * that rule is silent.
 */
export function scanDiff(diff: unknown, nameStatus: unknown = '', cfg: Config = DEFAULT_CONFIG, opts: unknown = {}): ScanResult {
  const s = cfg.slop;
  const project = compileSlopRules(s.rules);
  // A refused entry blocks in every mode: a rule that silently does nothing is worse than a red gate.
  const findings = project.problems.map(({ index, name, error }) => {
    const where = index === null ? 'slop.rules' : `slop.rules[${index}]${name === null ? '' : ` (${JSON.stringify(name).slice(0, 66)})`}`;
    return slopFinding({ rule: 'invalid-slop-rule', detail: `${where}: ${error}` }, 'fail');
  });
  const files = parseDiff(diff);
  const manifests = ownValue(opts, 'manifests');
  const kept: KeptManifest[] = [];
  let added = 0;
  let removed = 0;
  for (const f of files) {
    const generated = matchesAny(f.path, s.generated);
    if (!generated) { added += f.added.length; removed += f.removed.length; }
    for (const hit of scanSecrets(f.added.map((l) => l.text).join('\n'))) {
      findings.push({ kind: 'secret', rule: hit.rule, file: f.path, line: f.added[(hit.line ?? 0) - 1]?.n, severity: 'block', blocking: true });
    }
    if (generated || matchesAny(f.path, s.ignorePaths)) continue;
    const test = matchesAny(f.path, s.testPaths);
    const path = plainPath(f.path);
    // Which scopes admit this file, decided once per file: matchesAny compiles a regex per glob per call.
    const admits: Readonly<Record<string, boolean>> = Object.fromEntries(Object.entries(SCOPES).map(([name, sc]) =>
      [name, (!test || sc.tests) && (!sc.paths || matchesAny(path, sc.paths, { ignoreCase: true }))]));
    for (const l of isProse(f.path) ? [] : f.added) {
      const comment = COMMENT_LINE.test(l.text);
      for (const [rule, re, scope, severity] of SUPPRESSION_RULES) {
        if (!admits[scope] || (comment && !SCOPES[scope].comments)) continue;
        if (re.test(l.text)) { findings.push(slopFinding({ rule, file: f.path, line: l.n, severity }, s.mode)); break; }
      }
    }
    // A project's rules read every added line of the files they admit: comments, tests and prose included.
    const mine = project.rules.filter((r) => r.admits(path));
    for (const l of mine.length ? f.added : []) {
      for (const r of mine) if (r.test(l.text)) findings.push(slopFinding({ rule: r.name, file: f.path, line: l.n, detail: r.message, severity: r.severity }, s.mode));
    }
    if (f.isNew && f.added.length > s.maxNewFileLines && !matchesAny(f.path, s.testPaths)) {
      findings.push(slopFinding({ rule: 'oversized-new-file', file: f.path, detail: `${f.added.length} lines (limit ${s.maxNewFileLines})` }, s.mode));
    }
    // A file testWeakening already flags gets no second flag for the same lost assertions.
    const weakened = testWeakening(f, s);
    findings.push(...weakened, ...(weakened.length ? [] : unlistedTestEdit(f, s, ownValue(opts, 'testsThatChange') ?? null)), ...swallowedErrors(f, s));
    const kind = !test && manifestKind(path);
    if (!kind) continue;
    const deps = addedDependencies(f, ownValue(manifests, path));
    for (const d of deps) findings.push(slopFinding({ rule: 'added-dependency', file: f.path, line: d.line, detail: d.name, severity: 'flag' }, s.mode));
    if (deps.length && kind.lockfiles.length) kept.push({ file: f.path, path, kind, deps });
  }
  for (const row of String(nameStatus || '').split(/\r?\n/)) {
    const [status = '', path, to] = row.split('\t');
    if (status === 'D' && path && matchesAny(path, s.testPaths) && !matchesAny(path, s.ignorePaths)) {
      findings.push(slopFinding({ rule: 'deleted-test-file', file: path }, s.mode));
    }
    // The path a row adds: an A row's, or the destination of a rename or copy. Empty and binary files count too.
    const addedPath = status === 'A' ? path : /^[RC]\d{0,3}$/.test(status) ? to : undefined;
    const file = addedPath && unquoteGitPath(addedPath);
    if (file && LEFTOVER_FILE.test(file) && !matchesAny(file, s.ignorePaths)) {
      findings.push(slopFinding({ rule: 'merge-leftover-file', file }, s.mode));
    }
  }
  findings.push(...orphanSnapshots(files, nameStatus, s), ...unlockedDependencies(kept, files, nameStatus, ownValue(opts, 'tracked'), s));
  // slop.maxDiffLines is a target: over it the diff is a flag for the reviewers; over the ceiling it blocks.
  const n = added + removed;
  const target = Number(s.maxDiffLines);
  const ceiling = diffCeiling(s);
  if (n > ceiling) {
    findings.push(slopFinding({ rule: 'diff-too-large', detail: `${n} changed lines, over the ceiling of ${ceiling} (target ${target}). Split the work or cut scope.` }, s.mode));
  } else if (n > target) {
    findings.push(slopFinding({ rule: 'diff-too-large', detail: `${n} changed lines, over the target of ${target} (blocks over ${ceiling}). Check that the diff holds only what the spec asks for.`, severity: 'flag' }, s.mode));
  }
  return { findings, blocking: findings.some(isBlocking), stats: { files: files.length, added, removed } };
}

export function formatDuration(ms: unknown): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// ---------------------------------------------------------------- the gate's record of a check
const MAX_NAMES = 20;
const MAX_NAME_LENGTH = 200;

/**
 * The gate file's scan sections, each present only when it has rows: the main scan, the job's own scan (`job`), then
 * one `## Flags for reviewers` section for both. A finding goes there only when the gate does not count it as
 * blocking; any other finding is a `BLOCKING` or `warning` row under its set's heading. Every row is one line.
 */
export function renderFindings({ main = [], job = [] }: { main?: readonly Finding[]; job?: readonly Finding[] } = {}): string[] {
  const row = (f: Finding, label: string, suffix = ''): string => `- ${label}\`${f.rule}\`${f.file ? ` in ${f.file}${f.line ? `:${f.line}` : ''}` : ''}${f.detail ? `: ${f.detail}` : ''}${suffix}`.replace(LINE_BREAKERS, ' ');
  const scan = (heading: string, findings: readonly Finding[]): string[] => {
    const rows = findings.filter((f) => !isFlag(f)).map((f) => row(f, isBlocking(f) ? 'BLOCKING ' : 'warning '));
    return rows.length ? [`${heading}\n\n${rows.join('\n')}`] : [];
  };
  const flags = [...main.filter(isFlag).map((f) => row(f, '')), ...job.filter(isFlag).map((f) => row(f, '', " (this job's config)"))];
  const intro = 'Not blocking. Confirm each one as a finding in your review, or explain why it is harmless.';
  return [
    ...scan('## Slop and secrets scan', main),
    ...scan("## Slop and secrets scan (this job's config)", job),
    ...(flags.length ? [`## Flags for reviewers\n\n${intro}\n\n${flags.join('\n')}`] : []),
  ];
}

const FULL_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** A check's run as the gate takes it from the builder's record: always a pass, and marked reused. */
export interface ReusedCheckRun {
  cmd: string;
  pass: true;
  code: 0;
  ms: number;
  out: string;
  reused: true;
}

/**
 * The result the gate may take from the builder's own `node factory/bin/checks.mjs` run instead of running `check`
 * again, or null when it must run it. `record` is what checks.mjs wrote: `{ head, clean, results: [{ cmd, pass, code,
 * ms, out }] }`. Reused only when the record names `head` (the commit the gate checks, a full hash), says the tree was
 * clean before and after the run, and holds a passing run (pass true, exit code 0) of exactly `check.cmd`. A failed
 * run is never reused: the gate runs that check itself, so its own output is what the builder sees. Never throws.
 */
export function reusableCheckRun({ record, head, check }: { record?: unknown; head?: unknown; check?: unknown } = {}): ReusedCheckRun | null {
  if (!isPlain(record) || !isPlain(check) || typeof check.cmd !== 'string') return null;
  if (typeof head !== 'string' || !FULL_SHA.test(head) || record.head !== head || record.clean !== true) return null;
  if (!Array.isArray(record.results)) return null;
  const results: unknown[] = record.results;
  const r = results.find((x): x is Record<string, unknown> => isPlain(x) && x.cmd === check.cmd);
  if (!r || r.pass !== true || r.code !== 0 || typeof r.ms !== 'number' || !Number.isFinite(r.ms) || r.ms < 0 || typeof r.out !== 'string') return null;
  // A check with a `results` setting writes report files the record does not keep: the gate runs it, so they are fresh.
  if (check.results !== undefined && check.results !== null) return null;
  return { cmd: check.cmd, pass: true, code: 0, ms: r.ms, out: r.out, reused: true };
}

/** One check's result as the gate file shows it. Every field is read as it comes: a command's result is outside data. */
export interface CheckView {
  cmd?: unknown;
  pass?: unknown;
  code?: unknown;
  ms?: unknown;
  out?: unknown;
  reused?: unknown;
  perTest?: unknown;
  resultsConfigured?: unknown;
}

/** One check's lines in the gate file. The first starts with `- `, every other with two spaces. */
export function renderCheck({ cmd, pass, code, ms, out, reused, perTest, resultsConfigured }: CheckView): string {
  const lines = checkLines({ cmd, pass, code, ms, out, reused });
  const results = renderTestResults(perTest, resultsConfigured === true);
  return results ? `${lines}\n${results}` : lines;
}

function checkLines({ cmd, pass, code, ms, out, reused }: CheckView): string {
  const clean = (s: unknown): string => String(s).replace(LINE_BREAKERS, ' ');
  const from = reused === true ? " Reused the builder's `node factory/bin/checks.mjs` run on this commit." : '';
  const head = `- ${pass ? 'PASS' : 'FAIL'} \`${clean(cmd)}\` (${formatDuration(ms)}). Exit code ${code}.${from}`;
  const s = summarizeTestOutput(out);
  if (!s) return `${head} Test counts unavailable: the output has no node --test summary.`;
  const line = `${head} Tests: ${s.tests} run, ${s.pass} passed, ${s.fail} failed${optionalCounts(s)}.`;
  if (s.failing === null) return `${line} The failing test names could not be read${pass ? '.' : '; see the output below.'}`;
  if (!s.failing.length) return fullPassingRun(s) ? line : `${line} The counts do not describe a full passing run.`;
  const shown = s.failing.slice(0, MAX_NAMES).map((n) => {
    const name = clean(n);
    return `  - ${name.length > MAX_NAME_LENGTH ? `${name.slice(0, MAX_NAME_LENGTH - 1)}…` : name}`;
  });
  if (s.failing.length > MAX_NAMES) shown.push(`  - … and ${s.failing.length - MAX_NAMES} more`);
  return [line, '  Failing tests:', ...shown].join('\n');
}

/** A check is slow when its run took strictly more than this many times its `baselineMs`. */
export const SLOW_FACTOR = 2;

/** checkPace's reading of one check's time against its baseline; `baselineMs` is null unless the baseline is valid. */
export type CheckPace = { state: 'none' | 'invalid'; baselineMs: null } | { state: 'slow' | 'within'; baselineMs: number };

/**
 * How a check result's time `ms` compares with its `baselineMs`: `none` (no baseline: not a plain object, or the key is
 * missing, undefined or null), `invalid` (not a safe integer above 0), `slow` (a finite `ms` over SLOW_FACTOR times it)
 * or `within` (otherwise, including an `ms` that is missing or not finite). Never throws.
 */
export function checkPace(input: unknown): CheckPace {
  if (!isPlain(input) || input.baselineMs === undefined || input.baselineMs === null) return { state: 'none', baselineMs: null };
  const { baselineMs, ms } = input;
  if (typeof baselineMs !== 'number' || !Number.isSafeInteger(baselineMs) || baselineMs <= 0) return { state: 'invalid', baselineMs: null };
  return { state: typeof ms === 'number' && Number.isFinite(ms) && ms > SLOW_FACTOR * baselineMs ? 'slow' : 'within', baselineMs };
}

/**
 * The `## Check timing` section of a gate file: one line per check result that checkPace finds slow or whose baseline
 * it ignores, in input order. '' when there is no such line or `results` is not an array; never throws.
 */
export function renderCheckPace(results: unknown): string {
  if (!Array.isArray(results)) return '';
  const lines: string[] = [];
  for (const r of results) {
    if (!isPlain(r) || typeof r.cmd !== 'string') continue;
    const { state, baselineMs } = checkPace(r);
    const name = `\`${r.cmd.replace(LINE_BREAKERS, ' ')}\`${r.set === 'job' ? " (this job's config)" : ''}`;
    if (state === 'slow') lines.push(`- ${name} took ${formatDuration(r.ms)}, more than twice its baseline of ${formatDuration(baselineMs)}. Not blocking.`);
    if (state === 'invalid') lines.push(`- ${name}: baseline ignored, \`baselineMs\` must be a whole number of milliseconds above 0.`);
  }
  return lines.length ? ['## Check timing', '', ...lines].join('\n') : '';
}

/** How much of a failed check's output the gate file shows: the first failures and the runner's summary. */
export const CHECK_OUTPUT_LINES = { head: 40, tail: 80 };

const outputLines = (text: unknown): string[] => {
  const trimmed = String(text ?? '').trimEnd();
  return trimmed === '' ? [] : trimmed.split(/\r?\n/);
};

/** The text unchanged when it fits in `head` + `tail` lines; otherwise those lines around one line that counts the rest. */
export function headAndTail(text: unknown, { head = CHECK_OUTPUT_LINES.head, tail = CHECK_OUTPUT_LINES.tail }: { head?: unknown; tail?: unknown } = {}): string {
  const size = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0);
  const [h, t] = [size(head), size(tail)];
  const lines = outputLines(text);
  const left = lines.length - h - t;
  if (left <= 0) return lines.join('\n');
  return [...lines.slice(0, h), `… ${left} ${left === 1 ? 'line' : 'lines'} left out …`, ...lines.slice(lines.length - t)].join('\n');
}

/** One log file name per failed check, `<stem>-<set>-<name>.log`: unique in the list, and always one safe path segment. */
export function checkLogNames(stem: unknown, results: unknown): string[] {
  if (!Array.isArray(results)) return [];
  const slug = (s: unknown, fallback: string): string => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || fallback;
  const field = (r: unknown, key: string): string => {
    const v = isObject(r) ? r[key] : undefined;
    return typeof v === 'string' ? v : '';
  };
  const used = new Set<string>();
  const list: readonly unknown[] = results;
  return list.map((r) => {
    const base = `${slug(stem, 'gate')}-${slug(field(r, 'set'), 'set')}-${slug(field(r, 'name'), 'check')}`;
    let name = `${base}.log`;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}.log`;
    used.add(name);
    return name;
  });
}

/** The gate file's section for one failed check: its trimmed output, then where the full output is. */
export function renderCheckOutput({ cmd, out }: { cmd?: unknown; out?: unknown }, log: unknown): string {
  const count = outputLines(out).length;
  return `### Output of \`${cmd}\`\n\n\`\`\`\n${headAndTail(out)}\n\`\`\`\n\nFull output, ${count} ${count === 1 ? 'line' : 'lines'}: \`${log}\`. It is in the job folder, which is not committed: read it, but never copy its path into anything that leaves this machine (build note, pr.md, comments, lessons).`;
}



/** 12 hex of a check's output with the noise that differs between identical runs removed: paths, positions, timings, ids, order. */
function outputFingerprint(out: string, roots: unknown): string {
  let t = out.replace(/\r\n/g, '\n').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  t = blankRoots(t, roots);
  t = t.replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<t>');
  t = t.replace(/(\.[A-Za-z0-9]+):\d+(?::\d+)?/g, '$1').replace(/^(\s*)\d+:\d+(?=\s|$)/gm, '$1').replace(/\(\d+,\s?\d+\)/g, '').replace(/\bline \d+/gi, 'line');
  t = t.replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\b/g, '<t>').replace(/\bduration_ms\s+\d+(?:\.\d+)?/g, 'duration_ms <t>')
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|seconds?|sec|min|s|m)\b/g, '<t>');
  t = t.replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b/gi, '<hex>');
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean).sort();
  return sha256(lines.join('\n')).slice(0, 12);
}

const testName = (name: unknown): string => String(name).replace(/\s*\(\d+(?:\.\d+)?\s?(?:ms|s)\)$/, '').replace(/\s+/g, ' ').trim();

function checkPart(c: Record<string, unknown>, roots: unknown): string {
  const head = `check ${c.set} \`${c.cmd}\` exit ${Number.isInteger(c.code) ? c.code : '?'}`;
  const out = typeof c.out === 'string' ? c.out : '';
  const failing = summarizeTestOutput(out)?.failing;
  if (Array.isArray(failing) && failing.length) return `${head}: tests ${failing.map(testName).sort().join(' | ')}`;
  return `${head}: output ${outputFingerprint(out, roots)}`;
}

/** What made a gate fail: its readable parts, sorted, and a 16-hex signature of them ('' when there are none). */
export interface FailureSignature {
  signature: string;
  parts: string[];
}

/**
 * What made a gate fail, as readable `parts` (sorted, duplicates kept) and a 16-hex `signature` of them ('' when there
 * are none). Run-to-run noise (timings, positions, roots, ids, order) is left out, so two identical failures match.
 * Never throws: a missing or malformed fact contributes no part.
 */
export function failureSignature(facts: unknown): FailureSignature {
  try {
    const f = isObject(facts) ? facts : {};
    const objects = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObject) : []);
    const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    const raw: string[] = [];
    for (const line of strings(f.dirty)) if (line.trim()) raw.push(`dirty: ${line}`);
    if (f.noCommits === true) raw.push('no-commits');
    if (isObject(f.conflict)) {
      const files = strings(f.conflict.files);
      if (files.length) for (const file of files) raw.push(`conflict ${f.conflict.base}: ${file}`);
      else raw.push(`conflict ${f.conflict.base}`);
    }
    for (const p of strings(f.prProblems)) raw.push(`pr: ${p}`);
    for (const e of objects(f.evidence)) raw.push(`evidence ${e.rule}: ${e.message}`);
    for (const x of objects(f.findings)) if (isBlocking(x)) raw.push(`scan ${x.set} ${x.rule}${x.file ? ` ${x.file}` : ''}`);
    if (typeof f.jobConfigError === 'string' && f.jobConfigError) raw.push(`job-config: ${f.jobConfigError}`);
    for (const c of objects(f.checks)) if (c.pass !== true && typeof c.cmd === 'string') raw.push(checkPart(c, f.roots));
    for (const sha of strings(f.attribution)) raw.push(`attribution ${sha}`);
    if (isPlain(f.regression) && isOneOf(REGRESSION_FAILURES, f.regression.rule)) {
      const files = strings(f.regression.files);
      raw.push(`regression ${f.regression.rule}${files.length ? `: ${files.join(' ')}` : ''}`);
    }
    const parts = raw.map((p) => blankRoots(p, f.roots)).sort();
    return { signature: parts.length ? sha256(parts.join('\n')).slice(0, 16) : '', parts };
  } catch {
    return { signature: '', parts: [] };
  }
}

/** After a failed gate: who goes next, and by which rule. */
export type GateFailureDecision = { next: 'human'; rule: 'stall' | 'cap' } | { next: 'build'; rule: 'retry' };

/**
 * After a failed gate: a human when it failed the same way as the one before (`stall`, checked first) or when the
 * `maxGateFailures` brake is passed (`cap`); otherwise back to the builder. `failures` counts this failure.
 */
export function decideGateFailure({ failures, previous, signature }: { failures: number; previous?: unknown; signature?: unknown }, cfg: Config = DEFAULT_CONFIG): GateFailureDecision {
  const last: unknown = Array.isArray(previous) ? previous.at(-1) : undefined;
  if (typeof signature === 'string' && signature && last === signature) return { next: 'human', rule: 'stall' };
  if (failures > cfg.maxGateFailures) return { next: 'human', rule: 'cap' };
  return { next: 'build', rule: 'retry' };
}

/** The regression check's rules that fail the gate. */
type RegressionFailure = 'no-test' | 'unsafe-path' | 'fails-on-branch' | 'passes-on-base';

// The regression check's rules that fail the gate.
const REGRESSION_FAILURES: readonly RegressionFailure[] = ['no-test', 'unsafe-path', 'fails-on-branch', 'passes-on-base'];

/** The plan rules decideRegressionTest judges; any other plan gives `not-bug`. */
const JUDGED_PLANS = ['not-configured', 'config-invalid', 'no-test', 'unsafe-path', 'run'] as const;

/** The regression check's verdict on a bug job, as decideRegressionTest names it. */
export type RegressionRule = 'not-bug' | 'not-configured' | 'config-invalid' | 'base-setup-failed' | 'reproduced' | 'not-reproduced-by-test' | RegressionFailure;

/** decideRegressionTest's answer: whether the gate passes it, the rule, the "Must fix" reason, and the gate file section. */
export interface RegressionVerdict {
  pass: boolean;
  rule: RegressionRule;
  reason: string | null;
  section: string | null;
  byTest?: RegressionByTest;
}

const TEST_STATUSES = ['pass', 'fail', 'skip'] as const;
/** Is `t` one test as readTestResults gives it: a name, the suites around it and how it ended? */
const isTestResult = (t: unknown): t is TestResult => isPlain(t) && typeof t.name === 'string' && Array.isArray(t.path)
  && t.path.every((p) => typeof p === 'string') && isOneOf(TEST_STATUSES, t.status);

/** One run's per-test results for regressionByTest: its tests when every one is a test result, else none. */
const regressionRun = (results: Record<string, unknown> | TestResults | null): RegressionRun | null => {
  if (results === null) return null;
  const { tests } = results;
  return { tests: Array.isArray(tests) && tests.every(isTestResult) ? tests : null };
};

/**
 * The regression check's verdict on `regressionPlan`'s `plan` and the two runs: `branch` is `{ code, out }` or null,
 * `base` is `{ code, out }`, `{ setupFailed: { cmd, code } }` or null. Returns `{ pass, rule, reason, section }`: the
 * reason for the gate file's "Must fix" list when it fails, and its `## Regression test` section (null for `not-bug`).
 * Never throws: anything but a plan regressionPlan can return gives the `not-bug` result.
 */
export function decideRegressionTest(input: unknown): RegressionVerdict {
  const notBug: RegressionVerdict = { pass: true, rule: 'not-bug', reason: null, section: null };
  try {
    if (!isPlain(input) || !isPlain(input.plan)) return notBug;
    const { plan, branch, base, baseRef, baseSha, roots } = input;
    if (!isOneOf(JUDGED_PLANS, plan.rule)) return notBug;
    const line = (v: unknown): string => String(v).replace(LINE_BREAKERS, ' ');
    const code = (run: unknown): number | null => (isPlain(run) && typeof run.code === 'number' && Number.isInteger(run.code) ? run.code : null);
    const files = Array.isArray(plan.files) ? plan.files.filter((f): f is string => typeof f === 'string') : [];
    const list = files.map((f) => `\`${line(f)}\``).join(', ');
    const cmd = typeof plan.cmd === 'string' ? line(plan.cmd) : '?';
    const at = `${typeof baseRef === 'string' && baseRef ? line(baseRef) : 'the base'} at ${typeof baseSha === 'string' && baseSha ? line(baseSha.slice(0, 7)) : 'an unknown commit'}`;
    const setup = isPlain(base) && isPlain(base.setupFailed) ? base.setupFailed : null;
    let rule: Exclude<RegressionRule, 'not-bug'>;
    if (plan.rule === 'run') {
      if (code(branch) !== 0) rule = 'fails-on-branch';
      else if (setup) rule = 'base-setup-failed';
      else rule = code(base) !== null && code(base) !== 0 ? 'reproduced' : 'passes-on-base';
    } else rule = plan.rule;
    // A base run that fails proves the bug only through a test that ran there and failed: a test file that does not
    // load on the base code (it imports what the fix adds) fails the run without testing anything.
    const perTest = (run: unknown): Record<string, unknown> | TestResults | null => (isPlain(run) ? (isPlain(run.perTest) ? run.perTest : readTestResults({ out: run.out })) : null);
    const byTest: RegressionByTest = rule === 'reproduced' ? regressionByTest({ branch: regressionRun(perTest(branch)), base: regressionRun(perTest(base)), roots: Array.isArray(roots) ? roots : undefined }) : { judged: false };
    if (byTest.judged && !byTest.reproduced.length) rule = 'not-reproduced-by-test';
    // The whole suite failing on the base with no per-test results there, while the branch run gave them, is a build
    // that broke: a compiled test file that calls what the fix adds does not compile against the base code.
    const baseUnread = rule === 'reproduced' && plan.mode === 'suite' && !byTest.judged && Array.isArray(perTest(branch)?.tests) && !Array.isArray(perTest(base)?.tests);
    if (baseUnread) rule = 'not-reproduced-by-test';
    const reasons: Readonly<Record<RegressionFailure, string>> = {
      'no-test': 'Regression check (no-test): this is a bug job, but the branch adds or changes no test file. Add a test that fails without the fix and passes with it.',
      'unsafe-path': `Regression check (unsafe-path): the gate cannot pass ${list} to a shell command on every system. Rename each so that every part of its path is non-empty, holds only ASCII letters, digits, ".", "_" and "-", does not start with "-", and is not "." or "..".`,
      'fails-on-branch': `Regression check (fails-on-branch): the regression test files (${list}) fail on the branch: \`${cmd}\` exited with code ${code(branch) ?? '?'}. Make them pass with the fix. If the command cannot run these files, a human must fix \`regression\` in factory/factory.config.json on the base branch.`,
      'passes-on-base': `Regression check (passes-on-base): the regression test files (${list}) pass on ${at} with the fix left out, so they do not reproduce the bug. Change them so that at least one test fails without the fix and passes with it.`,
    };
    const notRun = 'WARNING: this is a bug job, but the regression check did not run: ';
    const verdicts: Readonly<Record<Exclude<RegressionRule, 'not-bug' | RegressionFailure>, string>> = {
      reproduced: 'PASS: the regression test files fail on the base code and pass on the branch.',
      'not-configured': `${notRun}\`regression.cmd\` is not set in factory/factory.config.json on the base branch. Set it to a command that runs only the test files put in place of \`{files}\`, such as \`node --test {files}\`, or to the project's whole test command (\`dotnet test\`, \`mvn test\`, \`go test -json ./...\`), which then runs on the base code with the branch's test files laid over it.`,
      'config-invalid': `${notRun}\`regression\` in factory/factory.config.json on the base branch is not valid. \`regression.cmd\` must be null or a non-blank string holding \`{files}\` at most once, \`regression.paths\` null or a non-empty list of non-empty strings, and \`regression.results\` null or a relative path inside the checkout, or a list of 1 to 20 of them.`,
      'base-setup-failed': 'WARNING: this is a bug job, but the regression check did not finish: a setup command failed on the base code, so the test files were not run there.',
      'not-reproduced-by-test': `WARNING: the regression test files fail on the base code, but no test in them fails there by its own assertion: ${baseUnread ? 'the base run gave no per-test results while the branch run did, so the build most likely broke there (a test file that calls what the fix adds does not compile against the base code)' : byTest.judged && byTest.missing.length ? `${namedTests(byTest.missing)} did not run on the base code at all (a test file that does not load there, for example because it imports what the fix adds, fails without testing anything)` : 'the base run failed outside the tests'}. Write the regression test against code the base already has, so that it fails there and passes with the fix. Not blocking.`,
    };
    const failed = isOneOf(REGRESSION_FAILURES, rule);
    const pass = !failed;
    const reason = isOneOf(REGRESSION_FAILURES, rule) ? reasons[rule] : null;
    const details: string[] = [];
    if (files.length) details.push(`- Files: ${list}`);
    if (typeof plan.cmd === 'string') details.push(`- Command: \`${cmd}\``);
    if (plan.mode === 'suite') details.push('- Runs the whole suite: on the base code, with the files above laid over it, the tests are compared one by one.');
    if (plan.rule === 'run') details.push(`- On the branch: exit code ${code(branch) ?? '?'}`);
    if ((rule === 'reproduced' || rule === 'passes-on-base' || rule === 'not-reproduced-by-test') && code(base) !== null) details.push(`- On ${at}: exit code ${code(base)}`);
    if (rule === 'reproduced' && byTest.judged) details.push(`- Reproduced by: ${namedTests(byTest.reproduced)}`);
    if (rule === 'reproduced' && !byTest.judged) details.push('- Judged by exit code: the per-test results of the two runs could not both be read.');
    if (rule === 'base-setup-failed' && setup) details.push(`- On ${at}: setup \`${typeof setup.cmd === 'string' ? line(setup.cmd) : '?'}\` exit code ${Number.isInteger(setup.code) ? setup.code : '?'}`);
    const verdict = isOneOf(REGRESSION_FAILURES, rule) ? `FAIL: ${reason}` : verdicts[rule];
    const section = ['## Regression test', '', verdict, ...(details.length ? ['', details.join('\n')] : [])].join('\n');
    return { pass, rule, reason, section, byTest };
  } catch {
    return notBug;
  }
}

/** The block reason for a stall: the first three parts of the failure, each shaped to one short line. */
export function renderStall(parts: unknown, file: unknown): string {
  const list: readonly unknown[] = Array.isArray(parts) ? parts : [];
  const shape = (p: unknown): string => {
    const s = String(p).replace(/^(check \S+ `.*` exit \S+): output [0-9a-f]{12}$/, '$1, same output').replace(/\s+/g, ' ');
    return s.length > 200 ? `${s.slice(0, 199)}…` : s;
  };
  const more = list.length > 3 ? `; and ${list.length - 3} more` : '';
  return `The gate failed the same way twice in a row, so the build is not converging: ${list.slice(0, 3).map(shape).join('; ')}${more}. See ${file}.`;
}

