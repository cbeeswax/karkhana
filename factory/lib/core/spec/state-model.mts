// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// A state model for designs with shared state (#724, #656 slice 6). When intake names the `shared-state` surface
// (several actors change the same state and a mistake is costly: payments, locks, retries, sync, queues, leases), the
// design stage runs (designTriggers.surfaces) and design.md carries a `## State model` section: the actors, the shared
// state, the rules as numbered lines (R1, R2, ...), the path of the model test the builder writes (a small model of the
// actors' steps explored in every order by a plain exhaustive search, no new dependency), for at least one rule the
// change that breaks it on purpose, which the search must catch, and where each rule goes into the real code. This
// module reads that section at design-done and, at the gate, decides from facts the command gathers whether the model
// test the design named is in the job's worktree and part of the job. It reads text and file presence only: it cannot
// tell that the search explores every order, that the broken variant ran and was caught, or that the model matches the
// code. No file system here. Not in the kernel: design-done is advisory to the merge, and at the gate the command hands
// the verdict to the gate draft as it does the data change check's.
import { fenced, sectionLines } from '../markdown.mts';
import { isCount, isOneOf, isPlain } from '../values.mts';
import { LINE_BREAKERS } from '../base.mts';
import type { CheckMode } from '../config-types.mts';
import type { DetectedSloppy } from '../spend/index.mts';

/** The modes of `stateModel.mode`: `flag` prints and records what is missing, `block` refuses it, `off` reads nothing. */
export const STATE_MODEL_MODES = Object.freeze(['off', 'flag', 'block'] as const);

/** The intake surface that asks for a state model. */
export const STATE_MODEL_SURFACE = 'shared-state';

/** The parts of a `## State model` section, in the order the template writes them: each label is written `Label:` at the start of a line. */
export const STATE_MODEL_PARTS = Object.freeze(['Actors', 'Shared state', 'Rules', 'Model test', 'Broken on purpose', 'In the code'] as const);

/** One part's label. */
export type StateModelPart = (typeof STATE_MODEL_PARTS)[number];

/** The heading of the gate file's section, which is also the design's. */
export const STATE_MODEL_HEAD = '## State model';

/** The most the gate reads of the model test (it only needs to know the file is there), and the rule ids a message names. */
export const STATE_MODEL_LIMITS = Object.freeze({ bytes: 4096, shown: 5, pathChars: 200 });

/** What readStateModel found in a design: whether the section is there, each part's text, the rule ids, the model test line and the ids Broken on purpose names. */
export interface StateModelRead {
  readonly found: boolean;
  /** Each part's text, trimmed lines joined by a line break; '' for a part that is absent or empty. */
  readonly parts: Readonly<Record<StateModelPart, string>>;
  /** The ids of the numbered rules (`R1`), in order, once each. */
  readonly rules: readonly string[];
  /** The ids the Broken on purpose part names anywhere, in order, once each. */
  readonly broken: readonly string[];
}

/** The kinds of problem a State model section can have. */
export type StateModelRule = 'section' | 'part' | 'rule-ids' | 'model-test-path' | 'broken-rule' | 'broken-unknown';

/** One problem: its kind and a sentence that names only part labels and rule ids, never the design's text. */
export interface StateModelProblem {
  readonly rule: StateModelRule;
  readonly message: string;
}

/** What design-done records on the job for the gate: the model test's path and how many rules there are. */
export interface StateModelRecord {
  readonly test: string;
  readonly rules: number;
}

/** design-done's decision: nothing to check, an accepted design with the line to print, the sloppy work and the record, or a refusal. */
export type DesignStateModel =
  | { readonly kind: 'skip' }
  | { readonly kind: 'accept'; readonly line: string; readonly sloppy: readonly DetectedSloppy[]; readonly record: StateModelRecord | null; readonly problems: readonly StateModelProblem[] }
  | { readonly kind: 'refuse'; readonly message: string; readonly problems: readonly StateModelProblem[] };

/** What the gate found of the model test: there and part of the job, not there, or there and neither changed nor cited. */
export type StateModelGateVerdict = 'present' | 'missing' | 'untouched';

/** The gate record's `stateModel` entry. */
export interface StateModelGateRecord {
  readonly mode: CheckMode;
  readonly test: string;
  readonly verdict: StateModelGateVerdict;
}

/** The gate's verdict, shaped as the gate draft takes a check's: whether it passes, the reason when not, the section, the record and the sloppy work. */
export interface StateModelGate {
  readonly pass: boolean;
  readonly reason: string | null;
  readonly section: string | null;
  readonly record: StateModelGateRecord | null;
  /** `gate-state-model-missing` once under flag when the test is missing or untouched; else []. */
  readonly sloppy: readonly DetectedSloppy[];
}

const RULE_ID = /^R(\d{1,3})(?![A-Za-z0-9])/;
const RULE_TOKEN = /(?<![A-Za-z0-9])R\d{1,3}(?![A-Za-z0-9])/g;
const PATH_CHARS = /^[A-Za-z0-9._@+/-]+$/;
const EXTENSION = /\.[A-Za-z0-9]{1,10}$/;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A line with a list marker and bold markers taken off, trimmed. */
function bare(line: string): string {
  let s = line.trim();
  if (s.startsWith('- ') || s.startsWith('* ')) s = s.slice(2).trim();
  return s.split('**').join('').trim();
}

/** The part a line opens, and the text after its label's colon; null for a line that opens none. */
function opens(line: string): { part: StateModelPart; rest: string } | null {
  const s = bare(line);
  const lower = s.toLowerCase();
  for (const part of STATE_MODEL_PARTS) {
    const label = `${part.toLowerCase()}:`;
    if (lower.startsWith(label)) return { part, rest: s.slice(label.length).trim() };
  }
  return null;
}

const once = (list: readonly string[]): string[] => [...new Set(list)];

/** A record with one entry per part, each made by `of`. */
const byPart = <T,>(of: (part: StateModelPart) => T): Record<StateModelPart, T> => ({
  Actors: of('Actors'), 'Shared state': of('Shared state'), Rules: of('Rules'), 'Model test': of('Model test'), 'Broken on purpose': of('Broken on purpose'), 'In the code': of('In the code'),
});

/**
 * Reads the `## State model` section of a design.
 * Requires: nothing; any value is read (a non-string reads as no section).
 * Ensures: found false and every part '' when there is no `## State model` heading outside a fenced block. Otherwise each
 * part is the text after its `Label:` (a list marker and bold markers ignored, any letter case) and the lines after it
 * up to the next label line or the section's end, lines inside fenced blocks skipped; the rules are the ids a line of
 * the Rules part starts with (`R1`, list marker ignored); broken is every rule id named in Broken on purpose. Pure; never throws.
 */
export function readStateModel(design: unknown): StateModelRead {
  const none: StateModelRead = { found: false, parts: byPart(() => ''), rules: [], broken: [] };
  if (typeof design !== 'string') return none;
  const lines = sectionLines(fenced(design), 'State model');
  if (lines === null) return none;
  const collected = byPart((): string[] => []);
  let current: StateModelPart | null = null;
  for (const l of lines) {
    if (l.inFence) continue;
    const open = opens(l.line);
    if (open) {
      current = open.part;
      if (open.rest) collected[current].push(open.rest);
    } else if (current && l.line.trim()) collected[current].push(l.line.trim());
  }
  const parts = byPart((p) => collected[p].join('\n'));
  const rules = once(collected.Rules.flatMap((line) => {
    const m = RULE_ID.exec(bare(line));
    return m ? [`R${Number(m[1])}`] : [];
  }));
  const broken = once(collected['Broken on purpose'].flatMap((line) => [...line.matchAll(RULE_TOKEN)].map((m) => `R${Number(m[0].slice(1))}`)));
  return { found: true, parts, rules, broken };
}

/**
 * Is `path` a plausible repository path to a test file?
 * Requires: nothing; any value is read.
 * Ensures: true only for a string of 1 to 200 characters drawn from letters, digits and `._@+/-`, that does not start or
 * end with `/`, holds no empty, `.` or `..` segment, and whose last segment ends in an extension of 1 to 10 letters or
 * digits. So an absolute path, a Windows path, a path with a space or a line break, and a folder are refused. Pure.
 */
export function isModelTestPath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length < 1 || path.length > STATE_MODEL_LIMITS.pathChars || !PATH_CHARS.test(path)) return false;
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return false;
  return EXTENSION.test(segments.at(-1) ?? '');
}

/** The Model test part's path: its one line with surrounding backticks taken off; null when the part is not one line. */
function modelTestOf(read: StateModelRead): string | null {
  const text = read.parts['Model test'];
  if (!text || text.includes('\n')) return null;
  const t = text.trim();
  return t.length > 1 && t.startsWith('`') && t.endsWith('`') ? t.slice(1, -1).trim() : t;
}

const ids = (list: readonly string[]): string => list.slice(0, STATE_MODEL_LIMITS.shown).join(', ') + (list.length > STATE_MODEL_LIMITS.shown ? `, and ${list.length - STATE_MODEL_LIMITS.shown} more` : '');

/**
 * What a State model section is missing.
 * Requires: read is what readStateModel gave.
 * Ensures: one `section` problem alone when the section is absent. Otherwise, in this order: a `part` problem for each
 * empty part, in STATE_MODEL_PARTS order; `rule-ids` when Rules has text but no numbered rule; `model-test-path` when
 * Model test has text that is not one plausible path (isModelTestPath); and, when there are rules and Broken on purpose
 * has text, `broken-rule` when it names none of them and `broken-unknown` when it names an id the Rules do not list.
 * Messages name part labels and rule ids only. Pure; never throws.
 */
export function stateModelProblems(read: StateModelRead): StateModelProblem[] {
  if (!read.found) return [{ rule: 'section', message: 'design.md has no `## State model` section.' }];
  const problems: StateModelProblem[] = STATE_MODEL_PARTS.filter((p) => !read.parts[p]).map((p) => ({ rule: 'part', message: `${p} is missing or empty.` }));
  if (read.parts.Rules && !read.rules.length) problems.push({ rule: 'rule-ids', message: 'Rules has no numbered rule: start each rule with its id (R1, R2, ...).' });
  if (read.parts['Model test'] && !isModelTestPath(modelTestOf(read))) problems.push({ rule: 'model-test-path', message: 'Model test is not one relative repository path to a test file (one line, no spaces, no `..`).' });
  if (read.rules.length && read.parts['Broken on purpose']) {
    if (!read.broken.some((id) => read.rules.includes(id))) problems.push({ rule: 'broken-rule', message: 'Broken on purpose names no rule the Rules list: name the rule each change breaks (R1: ...).' });
    const unknown = read.broken.filter((id) => !read.rules.includes(id));
    if (unknown.length) problems.push({ rule: 'broken-unknown', message: `Broken on purpose names ${ids(unknown)}, which the Rules do not list.` });
  }
  return problems;
}

/**
 * The state model check's mode.
 * Requires: nothing; any value is read.
 * Ensures: cfg.stateModel.mode when it is one of STATE_MODEL_MODES, else `flag`; never throws.
 */
export function stateModelMode(cfg: unknown): CheckMode {
  const block = isPlain(cfg) ? cfg.stateModel : undefined;
  const mode = isPlain(block) ? block.mode : undefined;
  return isOneOf(STATE_MODEL_MODES, mode) ? mode : 'flag';
}

/**
 * What is wrong with the `stateModel` key, as sentences, for job.mjs's start-up check.
 * Requires: nothing; any value is read.
 * Ensures: [] for a missing key or an object holding at most `mode`, which is off, flag or block; else one problem per
 * fault; never throws.
 */
export function stateModelConfigProblems(cfg: unknown): string[] {
  const block = isPlain(cfg) ? cfg.stateModel : undefined;
  if (block === undefined) return [];
  if (!isPlain(block)) return ['stateModel must be an object with mode.'];
  const problems = Object.keys(block).filter((k) => k !== 'mode').map((k) => `stateModel.${k.replace(LINE_BREAKERS, ' ').slice(0, 40)} is not a setting: use mode.`);
  if (block.mode !== undefined && !isOneOf(STATE_MODEL_MODES, block.mode)) problems.push(`stateModel.mode must be one of: ${STATE_MODEL_MODES.join(', ')}.`);
  return problems;
}

/**
 * Does the job's classification name the shared-state surface?
 * Requires: nothing; any value is read.
 * Ensures: true only when surfaces is a list holding the exact string `shared-state`. Pure.
 */
export function namesSharedState(surfaces: unknown): boolean {
  return Array.isArray(surfaces) && surfaces.some((s: unknown) => s === STATE_MODEL_SURFACE);
}

/**
 * design-done's state model check.
 * Requires: input is `{ surfaces, design }`: the job's classification surfaces and design.md's text (any value is read); cfg is the config.
 * Ensures: `skip` when the surfaces do not name `shared-state` or the mode is off, whatever the design holds. Otherwise
 * the problems of stateModelProblems: under block, with any, a refusal whose message lists each one; else an accept
 * whose line is '' when there are none and otherwise a count and one line per problem, one `design-state-model-missing`
 * sloppy item with the count as its detail, and a record of the model test's path and the rule count whenever the path
 * is plausible (null otherwise). Pure; never throws.
 */
export function decideDesignStateModel(input: unknown, cfg: unknown): DesignStateModel {
  const mode = stateModelMode(cfg);
  if (mode === 'off' || !isPlain(input) || !namesSharedState(input.surfaces)) return { kind: 'skip' };
  const read = readStateModel(input.design);
  const problems = stateModelProblems(read);
  const listed = problems.map((p) => `- ${p.message}`).join('\n');
  if (mode === 'block' && problems.length) {
    return { kind: 'refuse', problems, message: `design.md does not pass the State model check (stateModel.mode block). Intake named the shared-state surface, so the design needs a complete \`## State model\` section: ${STATE_MODEL_PARTS.join(', ')}. Missing:\n${listed}` };
  }
  const test = modelTestOf(read);
  const record = isModelTestPath(test) ? { test, rules: read.rules.length } : null;
  if (!problems.length) return { kind: 'accept', line: '', sloppy: [], record, problems };
  const count = plural(problems.length, 'problem', 'problems');
  return {
    kind: 'accept',
    problems,
    record,
    line: `State model: ${count} (stateModel.mode flag), recorded as sloppy work. Intake named the shared-state surface, so the design needs a complete \`## State model\` section:\n${listed}`,
    sloppy: [{ kind: 'design-state-model-missing', detail: count }],
  };
}

/**
 * The state model record design-done left on a job, read back.
 * Requires: nothing; any value is read.
 * Ensures: `{ test, rules }` when value is an object whose test is a plausible path (isModelTestPath) and whose rules is
 * a whole number of 0 or more; else null. Pure.
 */
export function stateModelRecordOf(value: unknown): StateModelRecord | null {
  if (!isPlain(value) || !isModelTestPath(value.test) || !isCount(value.rules)) return null;
  return { test: value.test, rules: value.rules };
}

/**
 * The paths the gate reads for the state model check: the model test, when the check runs.
 * Requires: record is job.stateModel (any value is read); cfg is main's config; merging true for the base check at merge time.
 * Ensures: [] under off, at merge time, or without a readable record; else the record's test path alone. Pure.
 */
export function stateModelGateFiles(record: unknown, cfg: unknown, merging = false): string[] {
  const r = stateModelRecordOf(record);
  return r && !merging && stateModelMode(cfg) !== 'off' ? [r.test] : [];
}

/**
 * The gate's state model check: is the model test the design named in the job's worktree at the gated commit, and part of the job?
 * Requires: input is `{ record, texts, changed, note, merging }`: job.stateModel, the map the gate read of
 * stateModelGateFiles (each path to its text, or null when missing), the paths the branch diff changes, the build note's
 * text (or null) and merging true at merge time; cfg is main's config.
 * Ensures: a pass with no section, record or sloppy work under off, at merge time and without a readable record.
 * Otherwise `missing` when the test's text is not a string, `present` when it is and the diff changes the path or the
 * note names it, else `untouched`; a section under STATE_MODEL_HEAD saying which; a record of the mode, path and verdict.
 * A missing or untouched test, under flag, passes with one `gate-state-model-missing` sloppy item; under block it fails
 * with a reason. Pure; never throws.
 */
export function decideStateModelGate(input: unknown, cfg: unknown): StateModelGate {
  const none: StateModelGate = { pass: true, reason: null, section: null, record: null, sloppy: [] };
  const mode = stateModelMode(cfg);
  if (mode === 'off' || !isPlain(input) || input.merging === true) return none;
  const record = stateModelRecordOf(input.record);
  if (!record) return none;
  const { test } = record;
  const texts = isPlain(input.texts) ? input.texts : {};
  const exists = Object.hasOwn(texts, test) && typeof texts[test] === 'string';
  const changed = Array.isArray(input.changed) && input.changed.some((p: unknown) => p === test);
  const cited = typeof input.note === 'string' && input.note.includes(test);
  const verdict: StateModelGateVerdict = !exists ? 'missing' : changed || cited ? 'present' : 'untouched';
  const limits = 'The gate checks that the file is there and part of this job, not that its search explores every order, that each broken variant is caught, or that the model matches the code. Reviewers: judge that.';
  if (verdict === 'present') {
    const how = changed ? 'the diff changes it' : 'the build note cites it';
    return { ...none, record: { mode, test, verdict }, section: [STATE_MODEL_HEAD, '', `PASS: the model test \`${test}\` the design's State model names is in the worktree, and ${how}.`, '', limits].join('\n') };
  }
  const what = verdict === 'missing'
    ? `The model test \`${test}\` the design's State model names is not in the job's worktree at the gated commit. Write it: a small model of the actors' steps, explored in every order by a plain exhaustive search, that catches each broken-on-purpose variant.`
    : `The model test \`${test}\` is in the worktree, but the diff does not change it and the build note does not cite it, so nothing shows this job wrote it or ran it. Cite it in the build note for the rules it proves.`;
  const blocking = mode === 'block';
  return {
    pass: !blocking,
    reason: blocking ? 'The state model test the design names is missing or not part of this job (see "State model" in the gate file). Write it and cite it in the build note.' : null,
    section: [STATE_MODEL_HEAD, '', what, '', blocking ? 'Blocking (stateModel.mode: block).' : 'Warning, not blocking (stateModel.mode: flag).', '', limits].join('\n'),
    record: { mode, test, verdict },
    sloppy: blocking ? [] : [{ kind: 'gate-state-model-missing', detail: verdict === 'missing' ? 'model test missing' : 'model test not in the diff' }],
  };
}

/**
 * One job's `state model:` line for status: the model test design-done recorded, its rule count, and the last gate's verdict.
 * Requires: job is a job record (any value is read).
 * Ensures: null without a readable job.stateModel; else `state model: <path>, <n> rule(s)`, then `, gate: <verdict>` when
 * job.lastGate.stateModel holds one of present, missing or untouched. Pure; never throws.
 */
export function stateModelLine(job: unknown): string | null {
  const record = isPlain(job) ? stateModelRecordOf(job.stateModel) : null;
  if (!record) return null;
  const gate = isPlain(job) && isPlain(job.lastGate) && isPlain(job.lastGate.stateModel) ? job.lastGate.stateModel.verdict : undefined;
  const verdict = isOneOf(['present', 'missing', 'untouched'] as const, gate) ? `, gate: ${gate}` : '';
  return `state model: ${record.test}, ${plural(record.rules, 'rule', 'rules')}${verdict}`;
}
