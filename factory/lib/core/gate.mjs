// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { createHash } from 'node:crypto';
import { PatternError, compilePattern } from '../linear-match.mjs';
import { LINE_BREAKERS } from './base.mjs';
import {
  DEFAULT_CONFIG,
  STAGES,
} from './config.mjs';
import { oneLine } from './presets.mjs';
import {
  globMatcher,
  globToRegExp,
  isPlain,
  matchesAny,
} from './paths.mjs';
import {
  changedPaths,
  optionalCounts,
  unquoteGitPath,
} from './routing.mjs';
import { namedTests, regressionByTest } from './evidence.mjs';
import { readTestResults, renderTestResults, resultsSetting } from './results.mjs';
import { readable } from './review.mjs';
import { SHA } from './host.mjs';
import { own } from './spend.mjs';
import {
  letters,
  normalise,
} from './text.mjs';
import { at } from './context.mjs';

// ---------------------------------------------------------------- commit attribution

/** The git trailers that tie a commit to its job: every commit the factory puts on a job's branch, and the one that lands, end in both. */
export const TRAILER_JOB = 'Factory-Job';
export const TRAILER_STAGE = 'Factory-Stage';

/**
 * How job.mjs reads commits, with `git log -z`: sha, subject, then git's own reading of the Factory-Job, Factory-Stage
 * and Co-authored-by trailers. Fields are split by US (code 31), a trailer's values by RS (code 30); commitRecords splits it.
 */
export const COMMIT_LOG_FORMAT = '%H%x1f%s%x1f%(trailers:key=Factory-Job,valueonly,unfold,separator=%x1e)%x1f%(trailers:key=Factory-Stage,valueonly,unfold,separator=%x1e)%x1f%(trailers:key=Co-authored-by,valueonly,unfold,separator=%x1e)';
const [RECORD_END, FIELD_SEP, VALUE_SEP] = [0, 31, 30].map((code) => String.fromCharCode(code));

/** The two trailer lines for a commit `stage` makes for job `jobId`. Throws on a job id that is empty or not one line, or a stage not in STAGES. */
export function commitTrailers(jobId, stage) {
  if (typeof jobId !== 'string' || !jobId || jobId.replace(LINE_BREAKERS, '') !== jobId) throw new Error('A Factory-Job trailer needs the job id: a non-empty string on one line.');
  if (!STAGES.includes(stage)) throw new Error(`A Factory-Stage trailer names one of the factory's stages: ${STAGES.join(', ')}.`);
  return `${TRAILER_JOB}: ${jobId}\n${TRAILER_STAGE}: ${stage}`;
}

/** `message` with its trailing white space removed, a blank line, then commitTrailers: the last paragraph, where git reads trailers. */
export function withTrailers(message, jobId, stage) {
  return `${String(message).trimEnd()}\n\n${commitTrailers(jobId, stage)}`;
}

/**
 * The commits in `git log -z --format=<COMMIT_LOG_FORMAT>` output, in its order: `[{ sha, subject, jobs, stages, coAuthors }]`.
 * A record that does not split into exactly five fields (a US in a subject or a value shifts them) keeps its sha and
 * subject and gets no trailer values, so decideAttribution lists it as missing. Anything but a string gives [].
 */
export function commitRecords(text) {
  if (typeof text !== 'string') return [];
  const values = (field) => field.split(VALUE_SEP).filter(Boolean);
  return text.split(RECORD_END).filter(Boolean).map((record) => {
    const fields = record.split(FIELD_SEP);
    const [sha, subject = ''] = fields;
    if (fields.length !== 5) return { sha, subject, jobs: [], stages: [], coAuthors: [] };
    return { sha, subject, jobs: values(fields[2]), stages: values(fields[3]), coAuthors: values(fields[4]) };
  });
}

/**
 * Do the commits a job added carry its trailers? `input` is `{ jobId, commits, exempt }`, the commits as commitRecords
 * reads them. Each commit is missing (no Factory-Job or no Factory-Stage value), else foreign (a Factory-Job value that
 * is not jobId), else badStage (a Factory-Stage value not in STAGES), else passes. Exempt commits are listed, never
 * classified. Never throws for a JSON value.
 */
export function decideAttribution(input) {
  const i = isPlain(input) ? input : {};
  const jobId = typeof i.jobId === 'string' ? i.jobId : '';
  const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  const counting = (v) => (Array.isArray(v) ? v : []).filter((c) => isPlain(c) && typeof c.sha === 'string')
    .map((c) => ({ sha: c.sha, subject: typeof c.subject === 'string' ? c.subject : '', jobs: strings(c.jobs), stages: strings(c.stages) }));
  const commits = counting(i.commits);
  const [missing, foreign, badStage] = [[], [], []];
  for (const { sha, subject, jobs, stages } of commits) {
    const others = jobs.filter((j) => j !== jobId);
    const unknown = stages.filter((s) => !STAGES.includes(s));
    if (!jobs.length || !stages.length) missing.push({ sha, subject });
    else if (!jobId || others.length) foreign.push({ sha, subject, jobs: others });
    else if (unknown.length) badStage.push({ sha, subject, stages: unknown });
  }
  const exempt = counting(i.exempt).map(({ sha, subject }) => ({ sha, subject }));
  return { pass: !missing.length && !foreign.length && !badStage.length, jobId, checked: commits.length, missing, foreign, badStage, exempt };
}

const ATTRIBUTION_LINES = 20;

/** The `## Commit attribution` section of a gate file, for a decideAttribution result. '' for anything but a plain object; never throws for a JSON value. */
export function renderAttribution(result) {
  if (!isPlain(result)) return '';
  const one = (v) => (typeof v === 'string' ? v.replace(LINE_BREAKERS, ' ') : '');
  const list = (v) => (Array.isArray(v) ? v.filter(isPlain) : []);
  const joined = (v) => (Array.isArray(v) ? v.map(one).join(', ') : '');
  const commit = (e) => `- \`${one(e.sha).slice(0, 7)}\` ${one(e.subject) || '(no subject)'}`;
  const capped = (lines) => (lines.length > ATTRIBUTION_LINES ? [...lines.slice(0, ATTRIBUTION_LINES), `- and ${lines.length - ATTRIBUTION_LINES} more`] : lines);
  const checked = Number.isSafeInteger(result.checked) && result.checked >= 0 ? result.checked : 0;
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
export function mergeMessage(input) {
  const i = isPlain(input) ? input : {};
  const trailers = commitTrailers(i.jobId, 'approve');
  const one = (v) => v.replace(LINE_BREAKERS, ' ');
  const commits = (Array.isArray(i.commits) ? i.commits : []).filter(isPlain);
  const coAuthors = new Set();
  for (const c of commits) for (const a of Array.isArray(c.coAuthors) ? c.coAuthors : []) if (typeof a === 'string') coAuthors.add(one(a));
  const subjects = commits.map((c) => `* ${typeof c.subject === 'string' ? one(c.subject) : ''}`);
  return [...subjects, ...(subjects.length ? [''] : []), trailers, ...[...coAuthors].map((a) => `Co-authored-by: ${a}`)].join('\n');
}

/** Line ranges (1-based, inclusive, marker lines included) of the conflict blocks git wrote into a file. */
export function conflictRegions(text) {
  if (typeof text !== 'string' || !text) return [];
  const lines = text.split(/\r?\n/);
  const last = lines.at(-1) === '' ? lines.length - 1 : lines.length;
  const regions = [];
  let start = 0;
  lines.forEach((line, i) => {
    if (!start && /^<{7}(?: |$)/.test(line)) start = i + 1;
    else if (start && /^>{7}(?: |$)/.test(line)) { regions.push([start, i + 1]); start = 0; }
  });
  if (start) regions.push([start, last]);
  return regions;
}

/**
 * The base conflicts the gate resolves itself, without a builder round. Frozen on purpose: a config key would let a
 * project widen a rule that skips the builder. Each kind names its resolver in RESOLVERS by name. A kind that
 * `needs: 'bench'` applies only in the factory's own repository (benchPresent), and matches its paths exactly.
 */
export const MECHANICAL_KINDS = Object.freeze([
  Object.freeze({ kind: 'core-import-list', paths: Object.freeze(['**/*.mjs', '**/*.js']), module: 'core.mjs', resolver: 'import-union' }),
  Object.freeze({ kind: 'bench-scorecard', paths: Object.freeze(['bench/SCORECARD.md', 'bench/scorecard.json']), resolver: 'regenerate', needs: 'bench' }),
  Object.freeze({ kind: 'readme-headline', paths: Object.freeze(['README.md']), resolver: 'headline', needs: 'bench' }),
]);
/** The tracked files that show a checkout is the factory's own repository: install.mjs never copies them into a project. */
export const BENCH_MARKERS = Object.freeze(['install.mjs', 'bench/run.mjs', 'bench/bench.mjs', 'bench/adapter.mjs', 'bench/floor.json']);
export const BENCH_OUTPUTS = Object.freeze(['bench/SCORECARD.md', 'bench/scorecard.json']);
/** The bench the gate reruns on a merged tree: fixed, with no arguments, so it never passes --advance-replay. */
export const BENCH_COMMAND = Object.freeze({ script: 'bench/run.mjs', timeoutMs: 300_000 });
/** The README headline line that headline() in bench/bench.mjs renders; test/bench.test.mjs pins that they agree. */
export const BENCH_HEADLINE = /^Planted problems detected: \d+ of \d+; false positives: \d+ of \d+; replay findings: \d+$/;

const MARKERS = { ours: /^<{7}(?: |$)/, base: /^\|{7}(?: |$)/, middle: /^={7}$/, theirs: /^>{7}(?: |$)/ };
const isMarker = (line) => Object.values(MARKERS).some((re) => re.test(line));

/** The line grammar of a plain named import from `module` (spec of job 191): every regex is anchored and linear. */
function importGrammar(module) {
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
function parseImport(lines, g) {
  if (lines.length === 1) {
    const m = g.oneLine.exec(lines[0]);
    return m && { layout: 'one', entries: m[1].split(', '), indents: [], tail: lines[0].slice(`import { ${m[1]} }`.length) };
  }
  if (lines.length < 2 || !g.open.test(lines[0]) || !g.close.test(lines.at(-1))) return null;
  const rows = lines.slice(1, -1).map((l) => g.entry.exec(l));
  if (rows.some((m) => !m)) return null;
  return { layout: 'multi', entries: rows.map((m) => m[2]), indents: rows.map((m) => m[1]), tail: lines.at(-1) };
}

/** The entries a block's section lists: its entry lines, or the names of its one-line import. */
const sectionEntries = (lines, g) => lines.flatMap((l) => g.entry.exec(l)?.[2] ?? g.oneLine.exec(l)?.[1].split(', ') ?? []);

/** Does a list of entries bind an imported name or a local name twice? */
function bindsTwice(entries) {
  const pairs = entries.map((e) => e.split(' as '));
  const twice = (names) => new Set(names).size !== names.length;
  return twice(pairs.map((p) => p[0])) || twice(pairs.map((p) => p.at(-1)));
}

/** Parses the three side statements of a span: null when they differ in layout, indent or tail. */
function parseSides(sides, g) {
  const parsed = sides.map((lines) => parseImport(lines, g));
  if (parsed.some((p) => !p)) return null;
  const same = (xs) => xs.every((x) => x === xs[0]);
  if (!same(parsed.map((p) => p.layout)) || !same(parsed.map((p) => p.tail)) || !same(parsed.flatMap((p) => p.indents))) return null;
  return parsed;
}

/**
 * A conflicted file's diff3 blocks, read on its LF form ({ crlf, lines, blocks }, each block's sections as line
 * arrays), or { reason } when its line endings are mixed, it has no block, or a block or stray marker is not diff3.
 */
function diff3Blocks(text) {
  const crlf = text.includes('\r');
  if (crlf && text.replace(/\r\n/g, '').match(/[\r\n]/)) return { reason: 'the file mixes line endings' };
  const lines = (crlf ? text.replace(/\r\n/g, '\n') : text).split('\n');
  const regions = conflictRegions(lines.join('\n'));
  if (!regions.length) return { reason: 'the file has no conflict markers' };

  const notDiff3 = { reason: 'a conflict block is not in diff3 form' };
  const inBlock = new Set(regions.flatMap(([s, e]) => Array.from({ length: e - s + 1 }, (_, i) => s - 1 + i)));
  const blocks = [];
  for (const [start, end] of regions) {
    const inner = lines.slice(start, end - 1);
    const at = (re) => inner.flatMap((l, i) => (re.test(l) ? [i] : []));
    const [base, middle] = [at(MARKERS.base), at(MARKERS.middle)];
    const sound = MARKERS.theirs.test(lines[end - 1]) && base.length === 1 && middle.length === 1 && base[0] < middle[0]
      && !at(MARKERS.ours).length && !at(MARKERS.theirs).length;
    if (!sound) return notDiff3;
    blocks.push({ start, end, ours: inner.slice(0, base[0]), base: inner.slice(base[0] + 1, middle[0]), theirs: inner.slice(middle[0] + 1) });
  }
  if (lines.some((l, i) => !inBlock.has(i) && isMarker(l))) return notDiff3;
  return { crlf, lines, blocks };
}

/**
 * Resolves a file whose diff3 conflict blocks all lie in one plain named import from `kind.module`, where each side
 * only added names: each block becomes the sorted union of its two sides. The reasons are checked in the spec's order
 * (I1 to I8) over the whole file. Lines outside the blocks are kept byte for byte; uniform CR LF is kept.
 */
export function resolveImportList(text, kind) {
  const no = (reason) => ({ ok: false, reason });
  const parsed = diff3Blocks(text);
  if (parsed.reason) return no(parsed.reason);
  const { crlf, lines, blocks } = parsed;

  const g = importGrammar(kind.module);
  for (let b = 1; b < blocks.length; b++) {
    if (!lines.slice(blocks[b - 1].end, blocks[b].start - 1).every((l) => g.entry.test(l))) return no('the conflict blocks do not lie in one import statement');
  }
  // The span: up from the first block over entry lines to an open line, down from the last to a close line.
  let top = blocks[0].start - 1;
  while (top > 0 && g.entry.test(lines[top - 1])) top--;
  if (top > 0 && g.open.test(lines[top - 1])) top--;
  let bottom = blocks.at(-1).end;
  while (bottom < lines.length && g.entry.test(lines[bottom])) bottom++;
  if (bottom < lines.length && g.close.test(lines[bottom])) bottom++;
  // Lines [from, to) (0-based) with each block replaced by `pick(block)`; the span by default.
  const replaced = (pick, from = top, to = bottom) => {
    const out = [];
    let i = from;
    for (const b of blocks) { out.push(...lines.slice(i, b.start - 1), ...pick(b)); i = b.end; }
    return [...out, ...lines.slice(i, to)];
  };
  const sides = parseSides(['ours', 'base', 'theirs'].map((side) => replaced((b) => b[side])), g);
  if (!sides) return no(`a conflict block is not inside a plain named import from ${kind.module} on every side`);

  for (const b of blocks) {
    const e = Object.fromEntries(['ours', 'base', 'theirs'].map((side) => [side, sectionEntries(b[side], g)]));
    if (e.base.some((x) => !e.ours.includes(x) || !e.theirs.includes(x))) return no('a side removed or changed an imported name');
    Object.assign(b, { added: { ours: e.ours.filter((x) => !e.base.includes(x)), theirs: e.theirs.filter((x) => !e.base.includes(x)) }, union: [...new Set([...e.ours, ...e.theirs])].sort() });
  }
  const indent = sides.flatMap((s) => s.indents)[0] ?? '  ';
  const resolve = (b) => {
    if (sides[0].layout === 'one') return [`import { ${b.union.join(', ')} }${sides[0].tail}`];
    const open = g.open.test(b.ours[0] ?? '') ? [b.ours[0]] : [];
    const close = g.close.test(b.ours.at(-1) ?? '') ? [b.ours.at(-1)] : [];
    return [...open, ...b.union.map((n) => `${indent}${n},`), ...close];
  };
  const merged = parseSides([replaced(resolve)], g);
  if ([...sides, ...(merged ?? [])].some((s) => bindsTwice(s.entries))) return no('the import would bind a name twice');
  if (!merged) return no('the resolved import does not re-parse');

  const joined = replaced(resolve, 0, lines.length).join('\n');
  return {
    ok: true,
    text: crlf ? joined.replace(/\n/g, '\r\n') : joined,
    blocks: blocks.map((b) => ({ start: b.start, end: b.end, statement: top + 1, ours: b.added.ours, theirs: b.added.theirs, resolved: b.union })),
  };
}

/**
 * A README conflict whose every diff3 block holds only the benchmark headline: one BENCH_HEADLINE line on each side,
 * and an empty base section or one such line. The gate replaces each block once the bench has rerun.
 */
export function resolveHeadline(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'the file cannot be read as UTF-8 text' };
  const parsed = diff3Blocks(text);
  if (parsed.reason) return { ok: false, reason: parsed.reason };
  const one = (section) => section.length === 1 && BENCH_HEADLINE.test(section[0]);
  if (!parsed.blocks.every((b) => one(b.ours) && one(b.theirs) && (!b.base.length || one(b.base)))) {
    return { ok: false, reason: 'a conflict block holds a line other than the benchmark headline' };
  }
  return { ok: true, how: 'headline', blocks: parsed.blocks.map((b) => ({ start: b.start, end: b.end, ours: b.ours[0], base: b.base[0] ?? null, theirs: b.theirs[0] })) };
}

// Module-private, so no caller can add a resolver: a kind's `resolver` must be an own key here. A generated file's
// contents are not inspected: the bench rewrites it from the merged code.
const RESOLVERS = Object.freeze({ 'import-union': resolveImportList, regenerate: () => ({ ok: true, how: 'regenerate' }), headline: resolveHeadline });

const MODES = ['100644', '100755'];
const nonEmpty = (s) => typeof s === 'string' && s !== '';
const wellFormedKind = (k) => isPlain(k) && nonEmpty(k.kind) && nonEmpty(k.resolver) && (k.resolver !== 'import-union' || nonEmpty(k.module))
  && Array.isArray(k.paths) && k.paths.every((p) => typeof p === 'string');
/** Is this the factory's own repository: does the `bench` fact list every bench marker? */
const benchPresent = (bench) => Array.isArray(bench) && BENCH_MARKERS.every((m) => bench.includes(m));
const usableKind = (k, bench) => wellFormedKind(k) && (k.needs === undefined || (k.needs === 'bench' && bench));
// A kind with `needs` names exact files; matchesAny would read a backslash as a folder separator.
const kindMatches = (path, k) => (k.needs === undefined ? matchesAny(path, k.paths) : k.paths.includes(path));

/** Why the gate cannot resolve one conflicted file itself, or its resolution. */
function classifyFile(f, kinds, seen) {
  if (!isPlain(f) || !nonEmpty(f.path) || seen.get(f.path) > 1) return { reason: 'the conflict facts for this file cannot be read' };
  const { stages } = f;
  if (!isPlain(stages) || Object.keys(stages).sort().join() !== '1,2,3') return { reason: 'git did not record all three stages of this file' };
  if (!['1', '2', '3'].every((k) => MODES.includes(stages[k])) || stages['2'] !== stages['3']) return { reason: "a side is not a regular file, or the two sides' modes differ" };
  if (typeof f.text !== 'string') return { reason: 'the file cannot be read as UTF-8 text' };
  const matching = kinds.filter((k) => kindMatches(f.path, k));
  if (!matching.length) return { reason: 'no conflict kind the gate resolves applies to this path' };
  let first;
  for (const k of matching) {
    const { ok, ...r } = Object.hasOwn(RESOLVERS, k.resolver) ? RESOLVERS[k.resolver](f.text, k) : { ok: false, reason: `kind ${k.kind} names no resolver` };
    // A text resolver gives the final text; a regenerate or headline record waits for the bench (completeRegeneration).
    if (ok) return { file: { path: f.path, kind: k.kind, how: 'text', ...r } };
    first ??= r.reason;
  }
  return { reason: first };
}

/**
 * Which of the gate's conflicted files (job.mjs's gateConflictFacts) a mechanical kind resolves. Mechanical only when
 * every file resolves. `options.bench` is the bench markers tracked in the merge, for the kinds that need the bench.
 * Never throws: a malformed fact, kind or option refuses the file instead.
 */
export function classifyBaseConflict(conflicted, kinds = MECHANICAL_KINDS, options) {
  if (!Array.isArray(conflicted)) return { mechanical: false, files: [], refused: [] };
  const bench = benchPresent(isPlain(options) ? options.bench : undefined);
  const usable = Array.isArray(kinds) ? kinds.filter((k) => usableKind(k, bench)) : [];
  const seen = new Map();
  for (const f of conflicted) if (isPlain(f) && nonEmpty(f.path)) seen.set(f.path, (seen.get(f.path) ?? 0) + 1);
  const files = [];
  const refused = [];
  for (const f of conflicted) {
    const r = classifyFile(f, usable, seen);
    if (r.file) files.push(r.file);
    else refused.push({ path: isPlain(f) && typeof f.path === 'string' ? f.path : '', reason: r.reason });
  }
  return { mechanical: conflicted.length > 0 && !refused.length, files, refused };
}

/** Does a resolution need the bench rerun before it can be committed: does any file regenerate or hold a headline? */
export function needsRegeneration(files) {
  return Array.isArray(files) && files.some((f) => isPlain(f) && (f.how === 'regenerate' || f.how === 'headline'));
}

const sameBlocks = (a, b) => Array.isArray(b) && a.length === b.length
  && a.every((x, i) => isPlain(b[i]) && ['start', 'end', 'ours', 'base', 'theirs'].every((k) => x[k] === b[i][k]));

/**
 * After the gate ran BENCH_COMMAND on the merged tree: the README text to write, the paths to stage and the completed
 * file records, or { ok: false, reason }. `facts` holds the regenerated `scorecard` text, README's current text
 * (`readme`), the BENCH_OUTPUTS that exist (`outputs`) and the paths the worktree changed (`changed`). README's headline
 * blocks, and any stale headline line outside them, become the fresh headline; every other byte is kept. Never throws.
 */
export function completeRegeneration(resolution, facts) {
  const no = (reason) => ({ ok: false, reason });
  const files = isPlain(resolution) ? resolution.files : undefined;
  if (!Array.isArray(files) || !files.every((f) => isPlain(f) && nonEmpty(f.path))) return no('the resolution cannot be read');
  const { scorecard, readme, outputs, changed } = isPlain(facts) ? facts : {};
  if (typeof scorecard !== 'string') return no('the regenerated bench/SCORECARD.md cannot be read');
  const found = scorecard.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => BENCH_HEADLINE.test(l));
  if (found.length !== 1) return no('the regenerated bench/SCORECARD.md does not hold exactly one benchmark headline line');
  const [headline] = found;
  const missing = BENCH_OUTPUTS.find((p) => !(Array.isArray(outputs) ? outputs : []).includes(p));
  if (missing) return no(`the bench did not write ${missing}`);
  if (!Array.isArray(changed) || !changed.every((p) => typeof p === 'string')) return no('what the bench changed cannot be read');
  const paths = files.map((f) => f.path);
  const stray = changed.find((p) => !paths.includes(p) && !BENCH_OUTPUTS.includes(p));
  if (stray !== undefined) return no(`the bench changed a file it does not generate: ${stray}`);
  const record = files.find((f) => f.how === 'headline');
  if (record && typeof readme !== 'string') return no('README.md cannot be read');
  const now = record && resolveHeadline(readme);
  if (record && !(now.ok && sameBlocks(now.blocks, record.blocks))) return no('README.md changed while the bench ran');

  const rewritten = [];
  let text = readme;
  if (typeof readme === 'string') {
    const lines = readme.split('\n');
    const blocks = record ? record.blocks : [];
    const cr = (line) => (line.endsWith('\r') ? '\r' : '');
    const out = [];
    for (let i = 0, b = 0; i < lines.length; i++) {
      if (b < blocks.length && i + 1 === blocks[b].start) {
        out.push(headline + cr(lines[blocks[b].end - 1]));
        i = blocks[b++].end - 1;
        continue;
      }
      const bare = lines[i].slice(0, lines[i].length - cr(lines[i]).length);
      const stale = BENCH_HEADLINE.test(bare) && bare !== headline;
      if (stale) rewritten.push({ line: i + 1, was: bare });
      out.push(stale ? headline + cr(lines[i]) : lines[i]);
    }
    text = out.join('\n');
  }
  const written = typeof readme === 'string' && text !== readme;
  const added = BENCH_OUTPUTS.filter((p) => !paths.includes(p));
  const completed = files.map((f) => (f.how === 'regenerate' ? { ...f, conflicted: true } : f.how === 'headline' ? { ...f, rewritten, headline } : f));
  const readmeRecord = !record && rewritten.length ? [{ path: 'README.md', kind: 'readme-headline', how: 'headline', blocks: [], rewritten, headline }] : [];
  return {
    ok: true, headline, writes: written ? [{ path: 'README.md', text }] : [],
    stage: [...paths, ...added, ...(written && !paths.includes('README.md') ? ['README.md'] : [])],
    files: [...completed, ...added.map((path) => ({ path, kind: 'bench-scorecard', how: 'regenerate', conflicted: false })), ...readmeRecord],
  };
}

// For benchFailure: the line that names the error, and the lines that never do (Node's banner, stack frames).
const BENCH_ERROR = /^[A-Za-z]*Error\b[^:\n]*: /;
const NODE_BANNER = /^Node\.js v\d/;
const STACK_FRAME = /^\s+at /;

/** Why BENCH_COMMAND failed, for the gate file, from what execFileSync threw. Never throws. */
export function benchFailure(e) {
  const x = isPlain(e) ? e : {};
  const clean = (s) => s.trim().replace(/`/g, '').slice(0, 200);
  if (x.code === 'ETIMEDOUT') return `regenerating the bench timed out after ${BENCH_COMMAND.timeoutMs / 1000} s`;
  if (Number.isInteger(x.status)) {
    const lines = (s) => (typeof s === 'string' ? s.split('\n').map((l) => l.replace(/\r$/, '')) : []);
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
export function renderResolvedConflicts(files) {
  const plain = (s) => String(s).replace(/`/g, '');
  const names = (list) => (list.length ? list.map((n) => `\`${plain(n)}\``).join(', ') : 'nothing');
  const lines = files.flatMap((f) => {
    const at = `- \`${plain(f.path)}\``;
    const fresh = `replaced with the regenerated headline \`${plain(f.headline)}\`.`;
    if (f.how === 'regenerate') return [`${at} (${plain(f.kind)}): ${f.conflicted === false ? 'did not conflict' : 'conflicted'}; regenerated by \`node ${BENCH_COMMAND.script}\` on the merged code.`];
    if (f.how === 'headline') return [
      ...f.blocks.map((b) => `${at}, lines ${b.start}-${b.end} (${plain(f.kind)}): the branch had \`${plain(b.ours)}\`; the base had \`${plain(b.theirs)}\`; ${fresh}`),
      ...f.rewritten.map((w) => `${at}, line ${w.line} (${plain(f.kind)}): did not conflict; the stale headline \`${plain(w.was)}\` was ${fresh}`),
    ];
    return f.blocks.map((b) => `${at}, lines ${b.start}-${b.end} (${f.kind}, the import at line ${b.statement}): the branch added ${names(b.ours)}; the base added ${names(b.theirs)}; resolved to ${names(b.resolved)}.`);
  });
  return `## Base conflicts the gate resolved\n\n${lines.join('\n')}`;
}

/** The reviewers for one round: the round's recorded panel, or the job's full planned panel when none was recorded. */
export function roundReviewers(job, round = job.round) {
  const panel = job.panels?.[round];
  if (!panel) return job.reviewers;
  const kept = job.reviewers.filter((r) => (panel.reviewers || []).includes(r.name));
  return kept.length ? kept : job.reviewers;
}

// A hunk is inside when its old lines fit in one region. A pure insertion comes after line oldStart, so it is
// inside only between the marker lines: never directly before the opening marker or after the closing one.
const hunkInside = ({ oldStart, oldLines }, regions) => regions.some(([start, end]) => (oldLines === 0
  ? start <= oldStart && oldStart < end
  : start <= oldStart && oldStart + oldLines - 1 <= end));

/** What a round's resolution changed outside the conflict blocks: `path`, or `path:<oldStart>` per hunk. */
function beyondConflict({ conflicted = [], files = [], diff = '', texts = {}, wholeFile = [] }) {
  const hunks = new Map(parseDiff(diff).map((f) => [f.path, f.hunks]));
  const beyond = [];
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
export function decidePanel({ reopened, previous, resolution }, job, cfg = DEFAULT_CONFIG) {
  const all = job.reviewers.map((r) => r.name);
  const full = (reason, beyond = []) => ({ reviewers: all, rule: 'full', reason, beyond });
  if (!reopened || reopened.round !== job.round || !['base-conflict', 'base-checks'].includes(reopened.rule)) return full('a normal round');
  const unpassed = all.filter((n) => !(previous && Object.hasOwn(previous, n) && previous[n].verdict === 'pass'));
  if (unpassed.length) return full(`not every reviewer passed the round before (${unpassed.join(', ')})`);
  const unread = (path) => !Object.hasOwn(resolution.texts || {}, path);
  if (!resolution || (resolution.conflicted || []).some(unread)) return full('the resolution could not be read');
  const beyond = beyondConflict(resolution);
  if (beyond.length) return full('the resolution changes lines outside the conflict', beyond.slice(0, 20));
  const reviewers = all.filter((n) => (cfg.routing.conflictOnly || []).includes(n));
  if (!reviewers.length) return full('no conflict-only reviewer is on this job');
  return { reviewers, rule: 'conflict-only', reason: 'only the base conflict was resolved', beyond: [] };
}

const hasOwnKey = (o, k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k);
const ROUND_KEY = /^[1-9]\d*$/;

/**
 * The verdict each name last gave before `round`: { round, commit } from the newest earlier round holding one
 * (commit null when the verdict did not record one), or null when it gave none. Skipped rounds are looked past.
 */
export function lastReviewed(verdicts, names, round) {
  const out = Object.create(null);
  if (!Array.isArray(names)) return out;
  const rounds = Number.isSafeInteger(round) && round > 0 && verdicts !== null && typeof verdicts === 'object'
    ? Object.keys(verdicts).filter((k) => ROUND_KEY.test(k) && Number.isSafeInteger(Number(k)) && Number(k) < round).sort((a, b) => b - a)
    : [];
  for (const name of names) {
    if (typeof name !== 'string' || Object.hasOwn(out, name)) continue;
    const r = rounds.find((k) => hasOwnKey(verdicts[k], name));
    const entry = r === undefined ? null : verdicts[r][name];
    out[name] = r === undefined ? null : { round: Number(r), commit: hasOwnKey(entry, 'commit') && typeof entry.commit === 'string' ? entry.commit : null };
  }
  return out;
}

/**
 * What each reviewer on a round's panel reads: { from, to, rule }, a delta from..to only when its last reviewed
 * commit is a verified linear, merge-free ancestor of the gated commit; anything else is the whole diff (from null).
 * Pure: facts[commit] = { ancestor: boolean | null, merges: number | null } for commit..gated, gathered by job.mjs.
 */
export function decideReviewRanges(input) {
  const { reviewers, verdicts, round, gated, facts } = input ?? {};
  const out = Object.create(null);
  if (!Array.isArray(reviewers)) return out;
  const last = lastReviewed(verdicts, reviewers, round);
  const readable = typeof gated === 'string' && SHA.test(gated);
  const whole = (rule) => ({ from: null, to: readable ? gated : null, rule });
  const decide = (seen) => {
    if (!readable) return whole('unreadable');
    if (!seen) return whole('first-review');
    const { commit } = seen;
    if (commit === null) return whole('unrecorded');
    if (!SHA.test(commit)) return whole('unreadable');
    if (commit === gated) return whole('unchanged');
    const f = hasOwnKey(facts, commit) ? facts[commit] : null;
    if (f === null || typeof f !== 'object' || typeof f.ancestor !== 'boolean' || !(Number.isSafeInteger(f.merges) && f.merges >= 0)) return whole('unreadable');
    if (!f.ancestor) return whole('not-ancestor');
    if (f.merges > 0) return whole('merge-in-range');
    return { from: commit, to: gated, rule: 'delta' };
  };
  for (const name of Object.keys(last)) out[name] = decide(last[name]);
  return out;
}

/** The commit range `from..to` a reviewer reads from a recorded ranges map, or null for the whole diff. */
export function reviewRange(ranges, name) {
  if (typeof name !== 'string' || !hasOwnKey(ranges, name)) return null;
  const r = ranges[name];
  const sha = (x) => typeof x === 'string' && SHA.test(x);
  return r !== null && typeof r === 'object' && r.rule === 'delta' && sha(r.from) && sha(r.to) && r.from !== r.to ? `${r.from}..${r.to}` : null;
}

const PLACEHOLDER = /example|changeme|change_me|placeholder|your[-_ ]?|xxxx|\*\*\*\*|<[^>]+>|\$\{|process\.env|os\.environ|dummy|redacted|test[-_]?(key|secret|token|password)/i;

const SECRET_RULES = [
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['private-key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY/],
  ['github-token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['stripe-live-key', /\b[sr]k_live_[A-Za-z0-9]{16,}/],
  ['generic-credential', /(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i],
];

/** Finds likely secrets. Never returns the secret itself, only the rule and line number. */
export function scanSecrets(text) {
  const hits = [];
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    for (const [rule, re] of SECRET_RULES) {
      const m = line.match(re);
      if (!m) continue;
      if (rule === 'generic-credential' && PLACEHOLDER.test(m[0])) continue;
      hits.push({ rule, line: i + 1 });
      break;
    }
  });
  return hits;
}

// CI pipeline files, and scripts and git hook files, matched case-insensitively. Constants, not config keys, like
// SNAPSHOT_PATHS: adding a key later is additive, removing one breaks configs.
const PIPELINE_PATHS = Object.freeze(['.github/workflows/**', '.gitlab-ci.yml', '**/.gitlab-ci.yml', '.gitlab/ci/**', '.circleci/**',
  'azure-pipelines.yml', '**/azure-pipelines.yml', 'bitbucket-pipelines.yml', 'Jenkinsfile', '**/Jenkinsfile']);
const SCRIPT_PATHS = Object.freeze(['**/*.sh', '**/*.bash', '**/*.ps1', '**/package.json', '**/Makefile', '**/GNUmakefile', '**/*.mk',
  '.husky/**', '.githooks/**', '.pre-commit-config.yaml', 'lefthook.yml', 'lefthook.yaml']);

// What a SUPPRESSION_RULES row may look at. Every scope skips prose files (PROSE_PATH): the rows match code syntax, and
// in prose they match documentation of a marker, not a lowered bar. `tests: false` skips paths on slop.testPaths;
// `comments: false` skips lines matching COMMENT_LINE; `paths`, when present, admits only files on that glob list.
// A row naming any other scope throws when core.mjs loads.
const SCOPES = Object.freeze({
  code: { tests: true, comments: true },
  'code-outside-tests': { tests: false, comments: true },
  'code-statements': { tests: true, comments: false },
  'statements-outside-tests': { tests: false, comments: false },
  pipeline: { tests: true, comments: false, paths: PIPELINE_PATHS },
  'pipeline-or-script': { tests: true, comments: false, paths: Object.freeze([...PIPELINE_PATHS, ...SCRIPT_PATHS]) },
});

const SEVERITIES = ['block', 'flag'];

/**
 * Throws on a [rule, pattern, scope, severity] row whose scope is not one of SCOPES, or whose severity is neither left
 * out (a block) nor one of SEVERITIES, so a typo fails at import, not silently.
 */
export function checkSlopScopes(rows) {
  for (const [rule, , scope, severity] of rows) {
    if (!Object.hasOwn(SCOPES, scope)) throw new Error(`unknown scope ${JSON.stringify(scope)} in slop rule ${rule}`);
    if (severity !== undefined && !SEVERITIES.includes(severity)) throw new Error(`unknown severity ${JSON.stringify(severity)} in slop rule ${rule}`);
  }
}

// Ways an agent gets to green by lowering the bar instead of meeting it: [rule, pattern, scope, severity]. The first
// row that is not skipped by its scope and matches a line gives that line's one finding; a row with no severity
// blocks. A rule may span rows with other scopes.
const SUPPRESSION_RULES = [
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
export const BUILTIN_RULES = Object.freeze([...new Set([...SECRET_RULES, ...SUPPRESSION_RULES].map(([name]) => name)),
  'oversized-new-file', 'test-cases-removed', 'assertions-removed', 'unlisted-test-edit', 'swallowed-error', 'snapshot-without-test', 'added-dependency',
  'dependency-without-lockfile', 'deleted-test-file', 'merge-leftover-file', 'diff-too-large', 'threshold-lowered', 'invalid-slop-rule']);
export const MAX_SLOP_RULES = 50;
const RULE_KEYS = ['name', 'pattern', 'paths', 'message', 'severity'];
const RULE_NAME = /^[a-z][a-z0-9-]{0,63}$/;
const nonBlank = (x) => typeof x === 'string' && x.trim() !== '';

// A compiled pattern, or the PatternError that refused it. Any other error is a bug and propagates.
export function attempt(source) {
  try {
    return compilePattern(source);
  } catch (err) {
    if (err instanceof PatternError) return err;
    throw err;
  }
}

/** One slop.rules entry as `{ rule }`, or `{ error }` for the first check it fails. `earlier` holds the entries before it. */
function slopRule(entry, earlier) {
  const fail = (error) => ({ error });
  if (!isPlain(entry)) return fail('must be an object');
  const unknown = Object.keys(entry).find((k) => !RULE_KEYS.includes(k));
  if (unknown !== undefined) return fail(`unknown key ${JSON.stringify(unknown)}`);
  const { name, pattern, paths, message, severity } = entry;
  if (typeof name !== 'string' || !RULE_NAME.test(name)) return fail(`name must match ${RULE_NAME.source}`);
  if (BUILTIN_RULES.includes(name)) return fail(`name ${JSON.stringify(name)} is a built-in rule`);
  const j = earlier.findIndex((e) => isPlain(e) && e.name === name);
  if (j >= 0) return fail(`name ${JSON.stringify(name)} is also used by slop.rules[${j}]`);
  if (!SEVERITIES.includes(severity)) return fail('severity must be "block" or "flag"');
  if (!nonBlank(message)) return fail('message must be a non-blank string');
  if (paths !== undefined && !(Array.isArray(paths) && paths.length && paths.every(nonBlank))) return fail('paths must be a non-empty list of non-blank strings');
  if (typeof pattern !== 'string' || !pattern) return fail('pattern must be a non-empty string');
  const matcher = attempt(pattern);
  if (matcher instanceof PatternError) return fail(`pattern: ${matcher.message}`);
  if (matcher.test('')) return fail('pattern matches an empty line, so it would fire on every line');
  const globs = [];
  for (const [k, glob] of (paths ?? []).entries()) {
    const g = attempt(globToRegExp(glob).source);
    if (g instanceof PatternError) return fail(`paths[${k}]: ${g.message}`);
    globs.push(g);
  }
  const admits = (path) => !globs.length || globs.some((g) => g.test(path.replace(/\\/g, '/')));
  return { rule: { name, severity, message, test: matcher.test, admits } };
}

/** Config slop rules ready to run, and one problem per entry the gate refuses. Pure; never throws. */
export function compileSlopRules(rules) {
  const whole = (error) => ({ rules: [], problems: [{ index: null, name: null, error }] });
  if (rules === undefined) return { rules: [], problems: [] };
  if (!Array.isArray(rules)) return whole('slop.rules must be a list');
  if (rules.length > MAX_SLOP_RULES) return whole(`slop.rules has ${rules.length} entries; at most ${MAX_SLOP_RULES}`);
  const out = { rules: [], problems: [] };
  rules.forEach((entry, index) => {
    let [name, checked] = [null, null];
    try {
      name = typeof entry?.name === 'string' ? entry.name : null;
      checked = slopRule(entry, rules.slice(0, index));
    } catch (err) {
      checked = { error: `could not be read: ${err?.message ?? err}` };
    }
    if (checked.rule) out.rules.push(checked.rule);
    else out.problems.push({ index, name, error: checked.error });
  });
  return out;
}

// Flags: ways of lowering the bar too noisy to fail a build on. Each pattern tests one line's text.
// A test case opens (JS, Python, Go, Rust); an assertion is made; a line is a comment (`#[` is a Rust attribute).
const TEST_CASE_OPENER = /^\s*(?:(?:it|test)\(|(?:async\s+)?def\s+test_\w*\s*\(|func\s+Test\w*\s*\(|#\[(?:tokio::)?test\b)/;
const ASSERTION = /^\s*assert\s|(?<![\w$])assert(?:[._]\w+|[A-Z]\w*)?!?\(|(?<![\w.$])expect\(/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#(?!\[))/;
// An error swallowed: an empty catch on one line or over two adjacent added lines, or a Python except whose body is
// only pass. A catch method (`.catch(`) and a body holding a comment are left alone on purpose.
const EMPTY_CATCH = /(?<![\w.$])catch\s*(?:\([^()]*\)\s*)?\{\s*\}/;
const CATCH_OPENER = /(?<![\w.$])catch\s*(?:\([^()]*\)\s*)?\{\s*$/;
const CLOSING_BRACE = /^\s*\}/;
const BARE_EXCEPT = /^\s*except(?:\s+(?:Exception|BaseException)(?:\s+as\s+\w+)?)?\s*:\s*(pass\s*)?$/;
const PASS_ONLY = /^\s*pass\s*$/;
// Merge and editor leftovers: a file the diff adds under one of these names is debris.
const LEFTOVER_FILE = /\.(?:orig|rej|bak)$/i;
// Snapshot files. A constant, not a config key: adding a key later is additive, removing one breaks configs.
const SNAPSHOT_PATHS = ['**/*.snap', '**/__snapshots__/**'];

// Prose by extension only, never by directory: a .js file under docs/ is code. A constant, not a config key, so no
// config can widen it. .mdx (JSX) and .txt (CMakeLists.txt) stay code. Git-quoted paths are decoded first.
const PROSE_PATH = /\.(?:md|markdown|rst|adoc)$/i;
const isProse = (path) => PROSE_PATH.test(unquoteGitPath(path));
// A parsed diff path as the file system names it: parseDiff keeps a git-quoted path quoted, with its b/ prefix inside.
const plainPath = (p) => (p.startsWith('"') ? unquoteGitPath(p).replace(/^b\//, '') : p);

// Dependency manifests, one row per kind. `file` matches the basename. `lockfiles` in the order a finding names them;
// `weakLocks` satisfy the lockfile rule when changed but never fire it; `ownDirOnly` never looks in a parent directory.
// `step(state, line)` gives [next state, name, counts]; a null state reports nothing. `entries` give a name in group 1
// (read on removed lines to cancel a bump or a move); `local` lines are collected, never walked. Every regex is anchored
// at line start, and each joins SCAN_PATTERNS through `patterns`.
const NPM_SECTION = /^\s*"(dependencies|devDependencies|peerDependencies|optionalDependencies)"\s*:\s*\{\s*$/;
const NPM_ENTRY = /^\s*"([^"\\\s]+)"\s*:\s*"[^"\\]*"\s*(?:,\s*)?$/;
const NPM_BRACE = /[{}]/;
export const TOML_TABLE = /^\s*\[/;
export const TOML_KEY = /^\s*(\w[\w-]*)(?:\.\w+)?\s*=/;
const CARGO_TABLE = /^\s*\[\s*(?:target\.(?:"[^"]*"|'[^']*'|[\w-]+)\.)?(?:dev-|build-)?dependencies(?:\.([\w-]+))?\s*\]/;
const GO_REQUIRE = /^\s*require\s+([^\s()]+)\s+v\d\S*/;
const GO_REQUIRE_BLOCK = /^\s*require\s*\(\s*(?:\/\/.*)?$/;
const GO_CLOSE = /^\s*\)/;
const GO_ENTRY = /^\s*([^\s()]+)\s+v\d\S*/;
const GO_LOCAL_REPLACE = /^\s*(?:replace\s+)?([^\s()]+)\s+(?:v\S*\s+)?=>\s*\.{0,2}[\\/]/;
const REQUIREMENTS_FILE = /^requirements[^/]*\.txt$/;
const REQUIREMENT = /^\s*([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\]\s*)?(?:[<>=!~;@#]|$)/;
const PY_PROJECT = /^\s*\[\s*project\s*\]/;
const PY_EXTRAS = /^\s*\[\s*project\.optional-dependencies\s*\]/;
const POETRY_TABLE = /^\s*\[\s*tool\.poetry\.(?:dependencies|dev-dependencies|group\.[\w-]+\.dependencies)\s*\]/;
const PY_DEPS_ARRAY = /^\s*dependencies\s*=\s*\[\s*(?:#.*)?$/;
const PY_EXTRA_ARRAY = /^\s*[\w-]+\s*=\s*\[\s*(?:#.*)?$/;
const PY_ARRAY_ENTRY = /^\s*["']([A-Za-z0-9][\w.-]*)/;
const PY_ARRAY_CLOSE = /^\s*\]/;
export const lower = (name) => name.toLowerCase();
export const pep503 = (name) => name.toLowerCase().replace(/[-_.]+/g, '-');
const MANIFESTS = Object.freeze([
  {
    file: 'package.json', lockfiles: ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'],
    weakLocks: ['yarn.lock'], compare: lower, entries: [NPM_ENTRY], patterns: { NPM_SECTION, NPM_ENTRY, NPM_BRACE },
    step(st, t) {
      const h = t.match(NPM_SECTION);
      if (h) return [{ peer: h[1] === 'peerDependencies' }];
      const e = st && t.match(NPM_ENTRY);
      if (e) return [st, e[1], !st.peer];
      return [st && NPM_BRACE.test(t) ? null : st];
    },
  },
  {
    file: 'Cargo.toml', lockfiles: ['Cargo.lock'], compare: lower, entries: [CARGO_TABLE, TOML_KEY], patterns: { TOML_TABLE, CARGO_TABLE, TOML_KEY },
    step(st, t) {
      if (!TOML_TABLE.test(t)) return [st, st && t.match(TOML_KEY)?.[1], true];
      const h = t.match(CARGO_TABLE);
      return h?.[1] ? [null, h[1], true] : [h ? 'table' : null];
    },
  },
  {
    file: 'go.mod', lockfiles: ['go.sum'], ownDirOnly: true, compare: lower, entries: [GO_REQUIRE, GO_ENTRY], local: GO_LOCAL_REPLACE,
    patterns: { GO_REQUIRE, GO_REQUIRE_BLOCK, GO_CLOSE, GO_ENTRY, GO_LOCAL_REPLACE },
    step(st, t) {
      const r = t.match(GO_REQUIRE);
      if (r) return [st, r[1], true];
      if (GO_REQUIRE_BLOCK.test(t)) return ['block'];
      if (GO_CLOSE.test(t)) return [null];
      return [st, st && t.match(GO_ENTRY)?.[1], true];
    },
  },
  {
    file: REQUIREMENTS_FILE, lockfiles: [], start: 'entries', compare: pep503, entries: [REQUIREMENT], patterns: { REQUIREMENTS_FILE, REQUIREMENT },
    step: (st, t) => [st, t.match(REQUIREMENT)?.[1], true],
  },
  {
    file: 'pyproject.toml', lockfiles: ['poetry.lock', 'uv.lock', 'pdm.lock'], compare: pep503, entries: [PY_ARRAY_ENTRY, TOML_KEY],
    patterns: { TOML_TABLE, PY_PROJECT, PY_EXTRAS, POETRY_TABLE, PY_DEPS_ARRAY, PY_EXTRA_ARRAY, PY_ARRAY_ENTRY, PY_ARRAY_CLOSE, TOML_KEY },
    step(st, t) {
      if (TOML_TABLE.test(t)) return [PY_PROJECT.test(t) ? 'project' : PY_EXTRAS.test(t) ? 'extras' : POETRY_TABLE.test(t) ? 'poetry' : null];
      if (st === 'project' ? PY_DEPS_ARRAY.test(t) : st === 'extras' && PY_EXTRA_ARRAY.test(t)) return [{ parent: st }];
      if (st?.parent) return PY_ARRAY_CLOSE.test(t) ? [st.parent] : [st, t.match(PY_ARRAY_ENTRY)?.[1], true];
      const k = st === 'poetry' && t.match(TOML_KEY);
      return [st, k && k[1] !== 'python' ? k[1] : undefined, true];
    },
  },
].map((k) => Object.freeze({ weakLocks: [], ownDirOnly: false, start: null, local: null, ...k })));

const manifestKind = (path) => {
  const base = plainPath(String(path)).split('/').pop();
  return MANIFESTS.find((k) => (typeof k.file === 'string' ? k.file === base : k.file.test(base)));
};

/** Whether a path is a dependency manifest the gate reads, by basename. */
export const isDependencyManifest = (path) => Boolean(manifestKind(path));

/**
 * The dependencies one parsed diff file adds, [{ name, line, counts }] in line order, each name once. `text`, the file's
 * full new text, lets a section header far above a hunk be seen; when it is missing or disagrees with the diff, each
 * run of adjacent context and added lines is walked from an unknown state instead. A name also on a removed line is a
 * bump or a move, never reported. `counts` is false for a name that cannot need a lockfile change (npm
 * peerDependencies only, a go module replaced by a local path).
 */
export function addedDependencies(file, text) {
  const kind = manifestKind(file.path);
  if (!kind) return [];
  const added = new Set(file.added.map((l) => l.n));
  const lines = typeof text === 'string' ? text.split(/\r?\n/) : null;
  const segments = [];
  if (lines && file.added.every((a) => lines[a.n - 1] === a.text)) segments.push(lines.map((t, i) => ({ n: i + 1, text: t })));
  else {
    let prev = NaN;
    for (const l of [...file.context, ...file.added].sort((a, b) => a.n - b.n)) {
      if (l.n !== prev + 1) segments.push([]);
      segments.at(-1).push(l);
      prev = l.n;
    }
  }
  const removed = new Set(file.removed.flatMap((l) => kind.entries.map((re) => l.text.match(re)?.[1]).filter(Boolean).map(kind.compare)));
  const local = new Set();
  const found = new Map();
  for (const segment of segments) {
    let st = kind.start;
    for (const { n, text: t } of segment) {
      if (COMMENT_LINE.test(t)) continue;
      const r = kind.local && t.match(kind.local);
      if (r) { local.add(kind.compare(r[1])); continue; }
      const [next, name, counts] = kind.step(st, t);
      st = next;
      const key = name && added.has(n) && kind.compare(name);
      if (!key || removed.has(key)) continue;
      if (found.has(key)) found.get(key).counts ||= counts;
      else found.set(key, { name, line: n, counts });
    }
  }
  return [...found.values()].map((d) => ({ ...d, counts: d.counts && !local.has(kind.compare(d.name)) }));
}

/**
 * Every regex scanDiff runs on diff text or paths, for the hostile-input test (lesson L28). Table rows are included by
 * construction; a new standalone pattern constant must be named here.
 */
export const SCAN_PATTERNS = Object.freeze([
  ...SECRET_RULES.map(([name, re]) => ({ name, re })),
  { name: 'PLACEHOLDER', re: PLACEHOLDER },
  ...SUPPRESSION_RULES.map(([name, re], i) => ({ name: `${name}#${i}`, re })),
  ...Object.entries({ TEST_CASE_OPENER, ASSERTION, COMMENT_LINE, EMPTY_CATCH, CATCH_OPENER, CLOSING_BRACE, BARE_EXCEPT, PASS_ONLY, LEFTOVER_FILE, PROSE_PATH })
    .map(([name, re]) => ({ name, re })),
  ...Object.entries(Object.assign({}, ...MANIFESTS.map((k) => k.patterns))).map(([name, re]) => ({ name, re })),
]);

/**
 * Splits a unified diff into per-file added, removed and context lines and hunk positions (a count left out of a hunk
 * header means 1). An added or context line's `n` is its new-file line, a removed line's `n` its old-file line; an `@@` line that does
 * not match the header pattern starts both at 1. A file deleted outright (`+++ /dev/null`) is left out.
 */
export function parseDiff(diff) {
  const files = [];
  let cur = null;
  let newLine = 0;
  let oldLine = 0;
  let inHeader = false;
  for (const line of String(diff || '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) { cur = null; inHeader = true; continue; }
    if (inHeader && line.startsWith('+++ ')) {
      const p = line.slice(4).trim();
      cur = p === '/dev/null' ? null : { path: p.replace(/^b\//, ''), added: [], removed: [], context: [], isNew: false, hunks: [] };
      if (cur) files.push(cur);
      continue;
    }
    if (inHeader && !line.startsWith('@@')) continue;
    if (!cur) continue;
    if (line.startsWith('@@')) {
      inHeader = false;
      const h = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (h) cur.hunks.push({ oldStart: Number(h[1]), oldLines: Number(h[2] ?? 1), newStart: Number(h[3]), newLines: Number(h[4] ?? 1) });
      const m = line.match(/\+(\d+)/);
      newLine = m ? Number(m[1]) : 1;
      oldLine = h ? Number(h[1]) : 1;
      if (/^@@ -0,0 /.test(line)) cur.isNew = true;
      continue;
    }
    if (line.startsWith('+')) { cur.added.push({ n: newLine, text: line.slice(1) }); newLine++; }
    else if (line.startsWith('-')) { cur.removed.push({ n: oldLine, text: line.slice(1) }); oldLine++; }
    else if (!line.startsWith('\\')) {
      if (line.startsWith(' ')) cur.context.push({ n: newLine, text: line.slice(1) });
      newLine++; oldLine++;
    }
  }
  return files;
}

/**
 * Builds a slop finding; every slop rule goes through here. `blocking` is decided here and nowhere else: a flag never
 * blocks, in any mode; a block blocks only when `mode` (`slop.mode`) is 'fail'. An unknown severity is a bug in a rule.
 */
export function slopFinding({ rule, file, line, detail, severity = 'block' }, mode) {
  if (!SEVERITIES.includes(severity)) throw new Error(`unknown severity ${JSON.stringify(severity)} in slop rule ${rule}`);
  const optional = Object.entries({ file, line, detail }).filter(([, v]) => v !== undefined);
  return { kind: 'slop', rule, ...Object.fromEntries(optional), severity, blocking: severity === 'block' && mode === 'fail' };
}

/** Whether a finding fails the gate. The only reader of a finding's `blocking`. */
export const isBlocking = (f) => Boolean(f?.blocking);

/** Whether a finding goes to the reviewers under `## Flags for reviewers` instead of failing or warning. */
export const isFlag = (f) => f?.severity === 'flag' && !isBlocking(f);

/**
 * At most one flag for a test file that still exists and loses more test cases than it gains, or else more assertions.
 * Lines are counted, not occurrences; a comment line counts as neither, so commenting one out removes it.
 */
function testWeakening(f, s) {
  if (f.isNew || isProse(f.path) || !matchesAny(f.path, s.testPaths)) return [];
  const count = (lines, re) => lines.filter((l) => re.test(l.text) && !COMMENT_LINE.test(l.text)).length;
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
function unlistedTestEdit(f, s, listed) {
  if (!Array.isArray(listed) || f.isNew || isProse(f.path) || !matchesAny(f.path, s.testPaths)) return [];
  if (listed.includes(f.path) || listed.includes(plainPath(f.path))) return [];
  const edited = f.removed.filter((l) => ASSERTION.test(l.text) && !COMMENT_LINE.test(l.text)).length;
  if (!edited) return [];
  const detail = `${edited} assertion line${edited === 1 ? '' : 's'} edited or removed in a test file the spec's ## Tests that change section does not list`;
  return [slopFinding({ rule: 'unlisted-test-edit', file: f.path, line: f.removed.find((l) => ASSERTION.test(l.text) && !COMMENT_LINE.test(l.text)).n, detail, severity: 'flag' }, s.mode)];
}

/** One flag per added line that swallows an error. A two-line body must be the very next added line. */
function swallowedErrors(f, s) {
  if (isProse(f.path)) return [];
  return f.added.flatMap((l, i) => {
    const nx = f.added[i + 1];
    const next = (re) => nx !== undefined && nx.n === l.n + 1 && re.test(nx.text);
    const except = l.text.match(BARE_EXCEPT);
    let detail;
    if (EMPTY_CATCH.test(l.text) || (CATCH_OPENER.test(l.text) && next(CLOSING_BRACE))) detail = 'empty catch block';
    else if (except && (except[1] !== undefined || next(PASS_ONLY))) detail = 'except clause whose body is only pass';
    return detail ? [slopFinding({ rule: 'swallowed-error', file: f.path, line: l.n, detail, severity: 'flag' }, s.mode)] : [];
  });
}

/**
 * One flag when snapshot files change and no test file does. Reads the parsed paths and `nameStatus`, so a deleted or
 * renamed snapshot counts. A snapshot path is never a test change, though Jest keeps snapshots under `__tests__`.
 */
function orphanSnapshots(files, nameStatus, s) {
  const paths = [...new Set([...files.map((f) => plainPath(f.path)), ...changedPaths(nameStatus)])];
  const snapshots = paths.filter((p) => matchesAny(p, SNAPSHOT_PATHS) && !matchesAny(p, s.ignorePaths)).sort();
  const tests = paths.filter((p) => matchesAny(p, s.testPaths) && !matchesAny(p, SNAPSHOT_PATHS));
  if (!snapshots.length || tests.length) return [];
  const more = snapshots.length > 5 ? `, and ${snapshots.length - 5} more` : '';
  const detail = `snapshot files changed with no test file changed: ${snapshots.slice(0, 5).join(', ')}${more}`;
  return [slopFinding({ rule: 'snapshot-without-test', detail, severity: 'flag' }, s.mode)];
}

// An own property of an object, or undefined for anything else (null, a number, an inherited name).
const ownValue = (o, key) => (o !== null && typeof o === 'object' && Object.hasOwn(o, key) ? o[key] : undefined);

/**
 * At most one finding per manifest that adds a counting dependency while a tracked lockfile of its kind is unchanged:
 * a block for one in the manifest's own directory, a flag for one only in a parent directory (it may be a workspace
 * root or a separate project). A change to any lockfile found satisfies it. Silent when `tracked` is not an array.
 */
function unlockedDependencies(kept, files, nameStatus, tracked, s) {
  if (!Array.isArray(tracked) || !kept.length) return [];
  const bases = new Set(kept.flatMap((k) => k.kind.lockfiles));
  const split = (p) => ({ path: p, ldir: p.slice(0, Math.max(p.lastIndexOf('/'), 0)), base: p.slice(p.lastIndexOf('/') + 1) });
  const locks = tracked.filter((p) => typeof p === 'string').map(split).filter((l) => bases.has(l.base));
  const changed = new Set([...files.map((f) => plainPath(f.path)), ...changedPaths(nameStatus)]);
  return kept.flatMap(({ file, path, kind, deps }) => {
    const counting = deps.filter((d) => d.counts);
    if (!counting.length) return [];
    const { ldir: mdir } = split(path);
    const order = (l) => kind.lockfiles.indexOf(l.base);
    const mine = locks.filter((l) => kind.lockfiles.includes(l.base));
    const own = mine.filter((l) => l.ldir === mdir).sort((a, b) => order(a) - order(b));
    // A parent is a whole leading run of directories: packages/xy is not a parent of packages/x (47 is '/').
    const isParent = (l) => (l.ldir === '' ? mdir !== '' : mdir.charCodeAt(l.ldir.length) === 47 && mdir.startsWith(l.ldir));
    const up = kind.ownDirOnly ? [] : mine.filter(isParent).sort((a, b) => b.ldir.length - a.ldir.length || order(a) - order(b));
    if ([...own, ...up].some((l) => changed.has(l.path))) return [];
    const strong = (list) => list.find((l) => !kind.weakLocks.includes(l.base));
    const lock = strong(own) ?? strong(up);
    if (!lock) return [];
    const parent = !strong(own);
    const detail = `${counting.map((d) => d.name).join(', ')} added; ${lock.path} not changed${parent ? ' (lockfile in a parent directory)' : ''}`;
    return [slopFinding({ rule: 'dependency-without-lockfile', file, line: counting[0].line, detail, severity: parent ? 'flag' : 'block' }, s.mode)];
  });
}

/**
 * The changed-line count over which `diff-too-large` blocks instead of flagging: slop.diffCeiling when it is a safe
 * integer from 0, else twice slop.maxDiffLines, else Infinity. A malformed ceiling in main's config (which nothing
 * validates) falls back to the derived one, so a typo never turns the limit off. Never throws on JSON-shaped input.
 */
export function diffCeiling(slop) {
  if (!isPlain(slop)) return Infinity;
  if (Number.isSafeInteger(slop.diffCeiling) && slop.diffCeiling >= 0) return slop.diffCeiling;
  const target = Number(slop.maxDiffLines);
  return Number.isFinite(target) ? 2 * target : Infinity;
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
export function scanDiff(diff, nameStatus = '', cfg = DEFAULT_CONFIG, opts = {}) {
  const s = cfg.slop;
  const project = compileSlopRules(s.rules);
  // A refused entry blocks in every mode: a rule that silently does nothing is worse than a red gate.
  const findings = project.problems.map(({ index, name, error }) => {
    const where = index === null ? 'slop.rules' : `slop.rules[${index}]${name === null ? '' : ` (${JSON.stringify(name).slice(0, 66)})`}`;
    return slopFinding({ rule: 'invalid-slop-rule', detail: `${where}: ${error}` }, 'fail');
  });
  const files = parseDiff(diff);
  const manifests = ownValue(opts, 'manifests');
  const kept = [];
  let added = 0;
  let removed = 0;
  for (const f of files) {
    const generated = matchesAny(f.path, s.generated);
    if (!generated) { added += f.added.length; removed += f.removed.length; }
    for (const hit of scanSecrets(f.added.map((l) => l.text).join('\n'))) {
      findings.push({ kind: 'secret', rule: hit.rule, file: f.path, line: f.added[hit.line - 1].n, severity: 'block', blocking: true });
    }
    if (generated || matchesAny(f.path, s.ignorePaths)) continue;
    const test = matchesAny(f.path, s.testPaths);
    const path = plainPath(f.path);
    // Which scopes admit this file, decided once per file: matchesAny compiles a regex per glob per call.
    const admits = Object.fromEntries(Object.entries(SCOPES).map(([name, sc]) =>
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
    const [status, path, to] = row.split('\t');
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

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// ---------------------------------------------------------------- the gate's record of a check
// A reviewer may trust this record instead of re-running the suite, so the parser is an allowlist:
// anything it does not recognise exactly gives null (no counts) or `failing: null` (no names).

const SUMMARY_LINE = /^(# |ℹ )(tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\d+(?:\.\d+)?)$/;
const SPEC_FAILURE = /^✖ (.+) \(\d+(?:\.\d+)?ms\)$/;
const TAP_FAILURE = /^( *)not ok \d+ - (.*)$/;
export const OPTIONAL_COUNTS = ['cancelled', 'skipped', 'todo'];

// The one summary block holding tests, pass and fail, as a Map; null when there is not exactly one.
function summaryBlock(lines) {
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const m = SUMMARY_LINE.exec(line);
    if (!m || (m[2] !== 'duration_ms' && m[3].includes('.'))) { current = null; continue; }
    if (!current || current.prefix !== m[1]) blocks.push(current = { prefix: m[1], entries: [] });
    current.entries.push([m[2], Number(m[3])]);
  }
  const complete = blocks.filter((b) => ['tests', 'pass', 'fail'].every((k) => b.entries.some(([key]) => key === k)));
  if (complete.length !== 1) return null;
  const counts = new Map(complete[0].entries);
  return counts.size === complete[0].entries.length ? { prefix: complete[0].prefix, counts } : null;
}

// A TAP test name: `\#` and `\\` unescaped; an unescaped `#` starts a directive. Returns { name, directive } or null.
function tapName(raw) {
  let name = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && (raw[i + 1] === '#' || raw[i + 1] === '\\')) name += raw[++i];
    else if (raw[i] === '#') return { name: name.trimEnd(), directive: raw.slice(i + 1).trim() };
    else name += raw[i];
  }
  return { name, directive: null };
}

function tapFailures(lines) {
  const names = [];
  for (let i = 0; i < lines.length; i++) {
    const m = TAP_FAILURE.exec(lines[i]);
    if (!m) continue;
    const { name, directive } = tapName(m[2]);
    if (directive !== null) {
      if (/^(TODO|SKIP)\b/i.test(directive)) continue;
      return null; // a directive this parser does not know: the names cannot be trusted
    }
    let excluded = false;
    for (let j = i + 1; j < lines.length && /^ */.exec(lines[j])[0].length > m[1].length; j++) {
      if (/^ *failureType: '(subtestsFailed|cancelledByParent)'$/.test(lines[j])) excluded = true;
    }
    if (!excluded) names.push(name);
  }
  return names;
}

function specFailures(lines) {
  const start = lines.indexOf('✖ failing tests:');
  if (start === -1 || lines.indexOf('✖ failing tests:', start + 1) !== -1) return null;
  const names = [];
  for (const line of lines.slice(start + 1)) {
    const m = SPEC_FAILURE.exec(line);
    if (m) names.push(m[1]);
  }
  return names;
}

/**
 * The node --test summary in a check's output (spec or TAP reporter):
 * `{ format, tests, pass, fail, cancelled?, skipped?, todo?, failing }`, or null when the output holds no single,
 * complete summary. `failing` lists the failing tests' names only when they can be read exactly, else null.
 */
export function summarizeTestOutput(text) {
  try {
    if (typeof text !== 'string') return null;
    const lines = normalise(text).replace(/\x1b\[[0-9;]*m/g, '').split('\n');
    const block = summaryBlock(lines);
    if (!block) return null;
    const { counts } = block;
    const format = block.prefix === '# ' ? 'node-tap' : 'node-spec';
    const result = { format, tests: counts.get('tests'), pass: counts.get('pass'), fail: counts.get('fail') };
    for (const k of OPTIONAL_COUNTS) if (counts.has(k)) result[k] = counts.get(k);
    if (result.cancelled > 0) result.failing = null;
    else if (result.fail === 0) result.failing = [];
    else {
      const names = format === 'node-tap' ? tapFailures(lines) : specFailures(lines);
      result.failing = names && names.length === result.fail ? names : null;
    }
    return result;
  } catch {
    return null;
  }
}

const MAX_NAMES = 20;
const MAX_NAME_LENGTH = 200;

// A reviewer may rely on these counts only when at least one test passed and every test that ran is accounted
// for as passed, skipped or todo (node counts them separately), with nothing failed or cancelled.
export function fullPassingRun(s) {
  const counts = [s.tests, s.pass, s.fail, ...OPTIONAL_COUNTS.map((k) => s[k] || 0)];
  return counts.every(Number.isSafeInteger) && s.fail === 0 && !s.cancelled && s.pass >= 1
    && s.pass + (s.skipped || 0) + (s.todo || 0) === s.tests;
}

/**
 * The gate file's scan sections, each present only when it has rows: the main scan, the job's own scan (`job`), then
 * one `## Flags for reviewers` section for both. A finding goes there only when the gate does not count it as
 * blocking; any other finding is a `BLOCKING` or `warning` row under its set's heading. Every row is one line.
 */
export function renderFindings({ main = [], job = [] } = {}) {
  const row = (f, label, suffix = '') => `- ${label}\`${f.rule}\`${f.file ? ` in ${f.file}${f.line ? `:${f.line}` : ''}` : ''}${f.detail ? `: ${f.detail}` : ''}${suffix}`.replace(LINE_BREAKERS, ' ');
  const scan = (heading, findings) => {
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

/**
 * The result the gate may take from the builder's own `node factory/bin/checks.mjs` run instead of running `check`
 * again, or null when it must run it. `record` is what checks.mjs wrote: `{ head, clean, results: [{ cmd, pass, code,
 * ms, out }] }`. Reused only when the record names `head` (the commit the gate checks, a full hash), says the tree was
 * clean before and after the run, and holds a passing run (pass true, exit code 0) of exactly `check.cmd`. A failed
 * run is never reused: the gate runs that check itself, so its own output is what the builder sees. Never throws.
 */
export function reusableCheckRun({ record, head, check } = {}) {
  if (!isPlain(record) || !isPlain(check) || typeof check.cmd !== 'string') return null;
  if (typeof head !== 'string' || !FULL_SHA.test(head) || record.head !== head || record.clean !== true) return null;
  if (!Array.isArray(record.results)) return null;
  const r = record.results.find((x) => isPlain(x) && x.cmd === check.cmd);
  if (!r || r.pass !== true || r.code !== 0 || !Number.isFinite(r.ms) || r.ms < 0 || typeof r.out !== 'string') return null;
  // A check with a `results` setting writes report files the record does not keep: the gate runs it, so they are fresh.
  if (check.results !== undefined && check.results !== null) return null;
  return { cmd: r.cmd, pass: true, code: 0, ms: r.ms, out: r.out, reused: true };
}

/** One check's lines in the gate file. The first starts with `- `, every other with two spaces. */
export function renderCheck({ cmd, pass, code, ms, out, reused, perTest, resultsConfigured }) {
  const lines = checkLines({ cmd, pass, code, ms, out, reused });
  const results = renderTestResults(perTest, resultsConfigured === true);
  return results ? `${lines}\n${results}` : lines;
}

function checkLines({ cmd, pass, code, ms, out, reused }) {
  const clean = (s) => String(s).replace(LINE_BREAKERS, ' ');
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

/**
 * How a check result's time `ms` compares with its `baselineMs`: `none` (no baseline: not a plain object, or the key is
 * missing, undefined or null), `invalid` (not a safe integer above 0), `slow` (a finite `ms` over SLOW_FACTOR times it)
 * or `within` (otherwise, including an `ms` that is missing or not finite). Never throws.
 */
export function checkPace(input) {
  if (!isPlain(input) || input.baselineMs === undefined || input.baselineMs === null) return { state: 'none', baselineMs: null };
  const { baselineMs, ms } = input;
  if (!Number.isSafeInteger(baselineMs) || baselineMs <= 0) return { state: 'invalid', baselineMs: null };
  return { state: Number.isFinite(ms) && ms > SLOW_FACTOR * baselineMs ? 'slow' : 'within', baselineMs };
}

/**
 * The `## Check timing` section of a gate file: one line per check result that checkPace finds slow or whose baseline
 * it ignores, in input order. '' when there is no such line or `results` is not an array; never throws.
 */
export function renderCheckPace(results) {
  if (!Array.isArray(results)) return '';
  const lines = [];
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

const outputLines = (text) => {
  const trimmed = String(text ?? '').trimEnd();
  return trimmed === '' ? [] : trimmed.split(/\r?\n/);
};

/** The text unchanged when it fits in `head` + `tail` lines; otherwise those lines around one line that counts the rest. */
export function headAndTail(text, { head = CHECK_OUTPUT_LINES.head, tail = CHECK_OUTPUT_LINES.tail } = {}) {
  const size = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
  const [h, t] = [size(head), size(tail)];
  const lines = outputLines(text);
  const left = lines.length - h - t;
  if (left <= 0) return lines.join('\n');
  return [...lines.slice(0, h), `… ${left} ${left === 1 ? 'line' : 'lines'} left out …`, ...lines.slice(lines.length - t)].join('\n');
}

/** One log file name per failed check, `<stem>-<set>-<name>.log`: unique in the list, and always one safe path segment. */
export function checkLogNames(stem, results) {
  if (!Array.isArray(results)) return [];
  const slug = (s, fallback) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || fallback;
  const field = (r, key) => (r && typeof r === 'object' && typeof r[key] === 'string' ? r[key] : '');
  const used = new Set();
  return results.map((r) => {
    const base = `${slug(stem, 'gate')}-${slug(field(r, 'set'), 'set')}-${slug(field(r, 'name'), 'check')}`;
    let name = `${base}.log`;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}.log`;
    used.add(name);
    return name;
  });
}

/** The gate file's section for one failed check: its trimmed output, then where the full output is. */
export function renderCheckOutput({ cmd, out }, log) {
  const count = outputLines(out).length;
  return `### Output of \`${cmd}\`\n\n\`\`\`\n${headAndTail(out)}\n\`\`\`\n\nFull output, ${count} ${count === 1 ? 'line' : 'lines'}: \`${log}\`. It is in the job folder, which is not committed: read it, but never copy its path into anything that leaves this machine (build note, pr.md, comments, lessons).`;
}

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `text` with each root (longest first; as given, all-`/` and all-`\`; any case) replaced by `<root>`. */
export function blankRoots(text, roots) {
  const list = (Array.isArray(roots) ? roots : []).filter((r) => typeof r === 'string' && r.length >= 2).sort((a, b) => b.length - a.length);
  let out = text;
  for (const r of list) {
    for (const form of new Set([r, r.replaceAll('\\', '/'), r.replaceAll('/', '\\')])) out = out.replace(new RegExp(escapeRegExp(form), 'gi'), '<root>');
  }
  return out;
}

/** 12 hex of a check's output with the noise that differs between identical runs removed: paths, positions, timings, ids, order. */
function outputFingerprint(out, roots) {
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

const testName = (name) => String(name).replace(/\s*\(\d+(?:\.\d+)?\s?(?:ms|s)\)$/, '').replace(/\s+/g, ' ').trim();

function checkPart(c, roots) {
  const head = `check ${c.set} \`${c.cmd}\` exit ${Number.isInteger(c.code) ? c.code : '?'}`;
  const out = typeof c.out === 'string' ? c.out : '';
  const failing = summarizeTestOutput(out)?.failing;
  if (Array.isArray(failing) && failing.length) return `${head}: tests ${failing.map(testName).sort().join(' | ')}`;
  return `${head}: output ${outputFingerprint(out, roots)}`;
}

/**
 * What made a gate fail, as readable `parts` (sorted, duplicates kept) and a 16-hex `signature` of them ('' when there
 * are none). Run-to-run noise (timings, positions, roots, ids, order) is left out, so two identical failures match.
 * Never throws: a missing or malformed fact contributes no part.
 */
export function failureSignature(facts) {
  try {
    const f = facts && typeof facts === 'object' ? facts : {};
    const objects = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
    const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
    const raw = [];
    for (const line of strings(f.dirty)) if (line.trim()) raw.push(`dirty: ${line}`);
    if (f.noCommits === true) raw.push('no-commits');
    if (f.conflict && typeof f.conflict === 'object') {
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
    if (isPlain(f.regression) && REGRESSION_FAILURES.includes(f.regression.rule)) {
      const files = strings(f.regression.files);
      raw.push(`regression ${f.regression.rule}${files.length ? `: ${files.join(' ')}` : ''}`);
    }
    const parts = raw.map((p) => blankRoots(p, f.roots)).sort();
    return { signature: parts.length ? sha256(parts.join('\n')).slice(0, 16) : '', parts };
  } catch {
    return { signature: '', parts: [] };
  }
}

/**
 * After a failed gate: a human when it failed the same way as the one before (`stall`, checked first) or when the
 * `maxGateFailures` brake is passed (`cap`); otherwise back to the builder. `failures` counts this failure.
 */
export function decideGateFailure({ failures, previous, signature }, cfg = DEFAULT_CONFIG) {
  const last = Array.isArray(previous) ? previous.at(-1) : undefined;
  if (typeof signature === 'string' && signature && last === signature) return { next: 'human', rule: 'stall' };
  if (failures > cfg.maxGateFailures) return { next: 'human', rule: 'cap' };
  return { next: 'build', rule: 'retry' };
}

// The regression check's rules that fail the gate, and one `/`-separated part of a path it may pass to a shell.
const REGRESSION_FAILURES = ['no-test', 'unsafe-path', 'fails-on-branch', 'passes-on-base'];
const SAFE_PART = /^(?!-)(?!\.\.?$)[A-Za-z0-9._-]+$/;

/**
 * The regression check's plan for a job: `{ rule, files, cmd }`. `input` is `{ type, nameStatus }` (the branch's
 * `git diff --name-status`); `cfg` is main's config. For a bug job with a valid `regression` entry it picks the test
 * files the branch adds, modifies, or renames or copies to (`regression.paths`, else `slop.testPaths`, minus
 * `slop.generated` and snapshots), sorted once each, and gives `run` with `regression.cmd` holding them in place of
 * `{files}`; otherwise `not-bug`, `not-configured`, `config-invalid`, `no-test` or `unsafe-path`. Never throws.
 */
export function regressionPlan(input, cfg = DEFAULT_CONFIG) {
  const plan = (rule, files = [], cmd = null, mode = null) => ({ rule, files, cmd, ...(mode && { mode }) });
  try {
    if (!isPlain(input) || input.type !== 'bug') return plan('not-bug');
    const r = cfg?.regression;
    if (r === undefined || r === null || (isPlain(r) && (r.cmd === undefined || r.cmd === null))) return plan('not-configured');
    // A command with {files} runs only the regression test files; one without runs the whole suite (dotnet test, mvn
    // test, go test ./...), which cannot be given files, on the base code with the branch's test files laid over it.
    if (!isPlain(r) || typeof r.cmd !== 'string' || !r.cmd.trim() || r.cmd.split('{files}').length > 2) return plan('config-invalid');
    const suite = !r.cmd.includes('{files}');
    const pathsSet = r.paths !== undefined && r.paths !== null;
    if (pathsSet && !(Array.isArray(r.paths) && r.paths.length && r.paths.every((g) => typeof g === 'string' && g))) return plan('config-invalid');
    if (resultsSetting(r.results).error) return plan('config-invalid');
    const slop = isPlain(cfg.slop) ? cfg.slop : {};
    const globs = (v) => (Array.isArray(v) ? v.filter((g) => typeof g === 'string') : []);
    const isTest = globMatcher(pathsSet ? r.paths : globs(slop.testPaths));
    const isSkipped = globMatcher([...globs(slop.generated), ...SNAPSHOT_PATHS]);
    const picked = new Set();
    const text = typeof input.nameStatus === 'string' ? input.nameStatus : '';
    for (const line of text.split('\n')) {
      const fields = (line.endsWith('\r') ? line.slice(0, -1) : line).split('\t');
      const status = fields[0].charAt(0);
      const field = status === 'A' || status === 'M' ? fields[1] : status === 'R' || status === 'C' ? fields[2] : undefined;
      const path = field === undefined ? '' : unquoteGitPath(field);
      if (path && isTest(path) && !isSkipped(path)) picked.add(path);
    }
    const files = [...picked].sort();
    if (!files.length) return plan('no-test');
    const unsafe = files.filter((p) => !p.split('/').every((part) => SAFE_PART.test(part)));
    if (unsafe.length) return plan('unsafe-path', unsafe);
    return suite ? plan('run', files, r.cmd, 'suite') : plan('run', files, r.cmd.split('{files}').join(files.join(' ')), 'files');
  } catch {
    return plan('config-invalid');
  }
}

/**
 * The regression check's verdict on `regressionPlan`'s `plan` and the two runs: `branch` is `{ code, out }` or null,
 * `base` is `{ code, out }`, `{ setupFailed: { cmd, code } }` or null. Returns `{ pass, rule, reason, section }`: the
 * reason for the gate file's "Must fix" list when it fails, and its `## Regression test` section (null for `not-bug`).
 * Never throws: anything but a plan regressionPlan can return gives the `not-bug` result.
 */
export function decideRegressionTest(input) {
  const notBug = { pass: true, rule: 'not-bug', reason: null, section: null };
  try {
    if (!isPlain(input) || !isPlain(input.plan)) return notBug;
    const { plan, branch, base, baseRef, baseSha, roots } = input;
    if (!['not-configured', 'config-invalid', 'no-test', 'unsafe-path', 'run'].includes(plan.rule)) return notBug;
    const line = (v) => String(v).replace(LINE_BREAKERS, ' ');
    const code = (run) => (isPlain(run) && Number.isInteger(run.code) ? run.code : null);
    const files = Array.isArray(plan.files) ? plan.files.filter((f) => typeof f === 'string') : [];
    const list = files.map((f) => `\`${line(f)}\``).join(', ');
    const cmd = typeof plan.cmd === 'string' ? line(plan.cmd) : '?';
    const at = `${typeof baseRef === 'string' && baseRef ? line(baseRef) : 'the base'} at ${typeof baseSha === 'string' && baseSha ? line(baseSha.slice(0, 7)) : 'an unknown commit'}`;
    const setup = isPlain(base) && isPlain(base.setupFailed) ? base.setupFailed : null;
    let rule = plan.rule;
    if (rule === 'run') {
      if (code(branch) !== 0) rule = 'fails-on-branch';
      else if (setup) rule = 'base-setup-failed';
      else rule = code(base) !== null && code(base) !== 0 ? 'reproduced' : 'passes-on-base';
    }
    // A base run that fails proves the bug only through a test that ran there and failed: a test file that does not
    // load on the base code (it imports what the fix adds) fails the run without testing anything.
    const perTest = (run) => (isPlain(run) ? (isPlain(run.perTest) ? run.perTest : readTestResults({ out: run.out })) : null);
    const byTest = rule === 'reproduced' ? regressionByTest({ branch: perTest(branch), base: perTest(base), roots }) : { judged: false };
    if (byTest.judged && !byTest.reproduced.length) rule = 'not-reproduced-by-test';
    // The whole suite failing on the base with no per-test results there, while the branch run gave them, is a build
    // that broke: a compiled test file that calls what the fix adds does not compile against the base code.
    const baseUnread = rule === 'reproduced' && plan.mode === 'suite' && !byTest.judged && Array.isArray(perTest(branch)?.tests) && !Array.isArray(perTest(base)?.tests);
    if (baseUnread) rule = 'not-reproduced-by-test';
    const reasons = {
      'no-test': 'Regression check (no-test): this is a bug job, but the branch adds or changes no test file. Add a test that fails without the fix and passes with it.',
      'unsafe-path': `Regression check (unsafe-path): the gate cannot pass ${list} to a shell command on every system. Rename each so that every part of its path is non-empty, holds only ASCII letters, digits, ".", "_" and "-", does not start with "-", and is not "." or "..".`,
      'fails-on-branch': `Regression check (fails-on-branch): the regression test files (${list}) fail on the branch: \`${cmd}\` exited with code ${code(branch) ?? '?'}. Make them pass with the fix. If the command cannot run these files, a human must fix \`regression\` in factory/factory.config.json on the base branch.`,
      'passes-on-base': `Regression check (passes-on-base): the regression test files (${list}) pass on ${at} with the fix left out, so they do not reproduce the bug. Change them so that at least one test fails without the fix and passes with it.`,
    };
    const notRun = 'WARNING: this is a bug job, but the regression check did not run: ';
    const verdicts = {
      reproduced: 'PASS: the regression test files fail on the base code and pass on the branch.',
      'not-configured': `${notRun}\`regression.cmd\` is not set in factory/factory.config.json on the base branch. Set it to a command that runs only the test files put in place of \`{files}\`, such as \`node --test {files}\`, or to the project's whole test command (\`dotnet test\`, \`mvn test\`, \`go test -json ./...\`), which then runs on the base code with the branch's test files laid over it.`,
      'config-invalid': `${notRun}\`regression\` in factory/factory.config.json on the base branch is not valid. \`regression.cmd\` must be null or a non-blank string holding \`{files}\` at most once, \`regression.paths\` null or a non-empty list of non-empty strings, and \`regression.results\` null or a relative path inside the checkout, or a list of 1 to 20 of them.`,
      'base-setup-failed': 'WARNING: this is a bug job, but the regression check did not finish: a setup command failed on the base code, so the test files were not run there.',
      'not-reproduced-by-test': `WARNING: the regression test files fail on the base code, but no test in them fails there by its own assertion: ${baseUnread ? 'the base run gave no per-test results while the branch run did, so the build most likely broke there (a test file that calls what the fix adds does not compile against the base code)' : byTest.judged && byTest.missing.length ? `${namedTests(byTest.missing)} did not run on the base code at all (a test file that does not load there, for example because it imports what the fix adds, fails without testing anything)` : 'the base run failed outside the tests'}. Write the regression test against code the base already has, so that it fails there and passes with the fix. Not blocking.`,
    };
    const pass = !REGRESSION_FAILURES.includes(rule);
    const reason = pass ? null : reasons[rule];
    const details = [];
    if (files.length) details.push(`- Files: ${list}`);
    if (typeof plan.cmd === 'string') details.push(`- Command: \`${cmd}\``);
    if (plan.mode === 'suite') details.push('- Runs the whole suite: on the base code, with the files above laid over it, the tests are compared one by one.');
    if (plan.rule === 'run') details.push(`- On the branch: exit code ${code(branch) ?? '?'}`);
    if ((rule === 'reproduced' || rule === 'passes-on-base' || rule === 'not-reproduced-by-test') && code(base) !== null) details.push(`- On ${at}: exit code ${code(base)}`);
    if (rule === 'reproduced' && byTest.judged) details.push(`- Reproduced by: ${namedTests(byTest.reproduced)}`);
    if (rule === 'reproduced' && !byTest.judged) details.push('- Judged by exit code: the per-test results of the two runs could not both be read.');
    if (rule === 'base-setup-failed') details.push(`- On ${at}: setup \`${typeof setup.cmd === 'string' ? line(setup.cmd) : '?'}\` exit code ${Number.isInteger(setup.code) ? setup.code : '?'}`);
    const verdict = pass ? verdicts[rule] : `FAIL: ${reason}`;
    const section = ['## Regression test', '', verdict, ...(details.length ? ['', details.join('\n')] : [])].join('\n');
    return { pass, rule, reason, section, byTest };
  } catch {
    return notBug;
  }
}

/** The block reason for a stall: the first three parts of the failure, each shaped to one short line. */
export function renderStall(parts, file) {
  const list = Array.isArray(parts) ? parts : [];
  const shape = (p) => {
    const s = String(p).replace(/^(check \S+ `.*` exit \S+): output [0-9a-f]{12}$/, '$1, same output').replace(/\s+/g, ' ');
    return s.length > 200 ? `${s.slice(0, 199)}…` : s;
  };
  const more = list.length > 3 ? `; and ${list.length - 3} more` : '';
  return `The gate failed the same way twice in a row, so the build is not converging: ${list.slice(0, 3).map(shape).join('; ')}${more}. See ${file}.`;
}

/*
 * The stall brake for the spec-check and review loops. A LoopRecord is one failed round, with no prose in it:
 * { round, checked (16-hex spec hash or reviewed commit; null = unknown),
 *   substance? (spec loop only: 16-hex specSubstance of the spec checked; null when it cannot be read; absent on review
 *   records and on records written before #246), failure (16-hex probe hash; '' = none),
 *   repeated (code-made labels: the ids of earlier spec check items marked not closed in the `## Earlier gaps` table,
 *   or the review findings a reviewer marked `Repeats: yes`), failed? (review loop: reviewers) }.
 */
export const filled = (v) => typeof v === 'string' && v !== '';

/**
 * Does `current` repeat the last record in `previous`? `repeated`: an earlier spec check item is not closed, or a
 * reviewer marked a finding as not fixed;
 * `unchanged`: the same spec or commit was checked again;
 * `reworded`: a different spec with the same substance (specSubstance) and the same Boundary-probe result (failure), so
 * only its wording changed; `same-failure`: the same exact probe failure.
 * No last record never stalls. Pure; never throws.
 */
export function decideLoopStall(previous, current) {
  const last = Array.isArray(previous) ? previous.at(-1) : undefined;
  if (!isPlain(last) || !isPlain(current)) return { stall: false, rules: [] };
  const rules = [];
  if (Array.isArray(current.repeated) && current.repeated.some(filled)) rules.push('repeated');
  if (filled(current.checked) && current.checked === last.checked) rules.push('unchanged');
  const reworded = filled(current.substance) && current.substance === last.substance
    && filled(current.checked) && filled(last.checked) && current.checked !== last.checked
    && typeof current.failure === 'string' && current.failure === last.failure;
  if (reworded) rules.push('reworded');
  if (filled(current.failure) && current.failure === last.failure) rules.push('same-failure');
  return { stall: rules.length > 0, rules };
}

/** `a`, `a and b`, `a, b and c`; past five, the first five and `and <k> more`. */
function labelList(labels) {
  if (labels.length > 5) return `${labels.slice(0, 5).join(', ')} and ${labels.length - 5} more`;
  return labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}` : labels.join('');
}

/**
 * The block reason for a spec (`loop` 'spec') or review stall. It is posted on the public issue, so it holds only round
 * numbers, rule clauses, code-made labels, a short commit and plain file names; never agent text or a path. Never throws.
 */
export function renderLoopStall(loop, current, last, rules, files) {
  const review = loop === 'review';
  const round = (r) => (Number.isSafeInteger(r?.round) ? r.round : '?');
  const [c, l] = [round(current), round(last)];
  const labels = (Array.isArray(current?.repeated) ? current.repeated : []).filter(filled).map((s) => s.replace(LINE_BREAKERS, ' '));
  const commit = typeof current?.checked === 'string' && /^[0-9a-f]{7,64}$/i.test(current.checked) ? current.checked.slice(0, 7) : 'unknown';
  const clauses = {
    repeated: labels.length ? `${labelList(labels)} ${labels.length > 1 ? 'are' : 'is'} ${review ? 'marked as not fixed' : 'not closed'}` : '',
    unchanged: review ? `the reviewers saw the same commit (${commit}) as in round ${l}` : `spec.md did not change since round ${l}`,
    reworded: review ? '' : `spec.md changed only in wording since round ${l}`,
    'same-failure': `the Boundary probes fail the same way as in round ${l}`,
  };
  const said = (Array.isArray(rules) ? rules : []).filter((r) => Object.hasOwn(clauses, r)).map((r) => clauses[r]).filter(Boolean);
  const names = (Array.isArray(files) ? files : []).filter((f) => typeof f === 'string' && /^[A-Za-z0-9._-]+$/.test(f));
  const lead = review
    ? `Review round ${c} failed the same way as round ${l}, so the rework is not converging: `
    : `The spec check in round ${c} found the same problems as round ${l}, so the spec is not converging: `;
  return `${lead}${said.join('; ')}.${names.length ? ` See ${names.join(', ')}.` : ''}`;
}

