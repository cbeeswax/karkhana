// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { LINE_BREAKERS, sampled, sha256 } from './base.mts';
import {
  DEFAULT_CONFIG,
  RISKS,
  SURFACES,
  TYPES,
  mergeConfig,
} from './config.mts';
import {
  charterGlobs,
  matchesAny,
  slopValue,
} from './paths.mts';
import { autoAnswerHeld } from './grill.mts';
import { optionalCounts, resultsSetting } from './results.mts';
import { filled, isObject, isOneOf, isPlain, lookup, own } from './values.mts';
import { CRITERION_ITEM, INDENTED, RUN_HEADING, SPEC_HEADING, cleanText, fenced, headingText, spanRanges, specSections } from './markdown.mts';
import { fullPassingRun, summarizeTestOutput } from './test-output.mts';
import { decideLoopStall, renderLoopStall } from './review-loop.mts';
import { planReviewAhead } from './plan-review.mts';
import type { Config, JobType, Playbook, Risk, Surface } from './config-types.mts';
import type { ParsedGrill } from './grill-file.mts';
import type { StallRule } from './review-loop.mts';
import type { Probe } from './spec-checks.mts';
import type { Job } from './types.mts';

/** Where a risk stands in RISKS, -1 for anything that is not one: RISKS.indexOf for a value from outside. */
const riskIndex = (risk: unknown): number => RISKS.findIndex((r) => r === risk);

// The keys a check may have: name and cmd always, baselineMs and results when set.
const CHECK_KEYS = Object.freeze(['name', 'cmd', 'baselineMs', 'results']);

/** One check a job's own branch config adds, and main's check it replaces when it is a replacement (markReplacements). */
export interface BranchCheck {
  name: string;
  cmd: string;
  baselineMs?: number;
  results?: unknown;
  replaces?: { name: string; cmd: unknown };
}

/** What a job's own branch config adds at the gate: its checks, its slop settings when they differ from main's, or why it cannot be read. */
export interface JobRules {
  checks: BranchCheck[];
  slop: Record<string, unknown> | null;
  error: string | null;
}

/** What a job's own branch config adds at the gate: `checks` and `slop` only, on top of main's, so a job cannot lower its own bar. raw: the parsed file, or null. mainChecks: main's resolved checks. Any other shape is an `error`; never throws. */
export function jobRules(mainCfg: Pick<Config, 'slop'>, raw: unknown, mainChecks: unknown): JobRules {
  const none: JobRules = { checks: [], slop: null, error: null };
  const invalid = (error: string): JobRules => ({ ...none, error });
  if (raw === null || raw === undefined) return none;
  if (!isPlain(raw)) return invalid('the file is not a JSON object');
  const checks: BranchCheck[] = [];
  if (Object.hasOwn(raw, 'checks')) {
    if (!Array.isArray(raw.checks)) return invalid('checks must be an array');
    const given: readonly unknown[] = raw.checks;
    const mains: readonly unknown[] = Array.isArray(mainChecks) ? mainChecks : [];
    const seen = new Set(mains.map((c) => (isObject(c) ? c.cmd : undefined)));
    // An entry equal to one of main's is main's own, which a branch carries in its copy of the file: main's value
    // governs it, so a baselineMs that main shows as ignored does not fail every job's own rules.
    const same = (a: Record<string, unknown>, b: Record<string, unknown>): boolean => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
    const mainsOwn = (c: unknown): boolean => isPlain(c) && mains.some((m) => isPlain(m) && same(m, c));
    for (const [i, c] of given.entries()) {
      if (mainsOwn(c)) continue;
      if (!isPlain(c) || !['name', 'cmd'].every((k) => Object.hasOwn(c, k)) || Object.keys(c).some((k) => !CHECK_KEYS.includes(k))) return invalid(`checks[${i}] must have the keys name and cmd, and may have baselineMs and results`);
      const { name, cmd } = c;
      if (typeof name !== 'string' || !name.trim()) return invalid(`checks[${i}].name must be a non-blank string`);
      if (typeof cmd !== 'string' || !cmd.trim()) return invalid(`checks[${i}].cmd must be a non-blank string`);
      const timed = Object.hasOwn(c, 'baselineMs');
      const baselineMs = c.baselineMs;
      if (timed && !(typeof baselineMs === 'number' && Number.isSafeInteger(baselineMs) && baselineMs > 0)) return invalid(`checks[${i}].baselineMs must be a whole number of milliseconds above 0`);
      const reports = Object.hasOwn(c, 'results') ? resultsSetting(c.results) : null;
      if (reports && 'error' in reports) return invalid(`checks[${i}].results: ${reports.error}`);
      if (!seen.has(cmd)) checks.push({ name, cmd, ...(timed && typeof baselineMs === 'number' && { baselineMs }), ...(reports && { results: c.results }) });
      seen.add(cmd);
    }
    // Every entry left is a plain object: anything else returned invalid above.
    markReplacements(checks, given.filter(isPlain), mainChecks);
  }
  let slop: Record<string, unknown> | null = null;
  if (Object.hasOwn(raw, 'slop')) {
    if (!isPlain(raw.slop)) return invalid('slop must be an object');
    for (const [key, v] of Object.entries(raw.slop)) {
      if (!Object.hasOwn(DEFAULT_CONFIG.slop, key)) return invalid(`slop.${key} is not a slop setting`);
      if (!slopValue(key, v)) return invalid(`slop.${key} has a value it cannot take`);
    }
    // Two plain objects merge into a plain object.
    const merged = mergeConfig(mainCfg.slop, raw.slop);
    if (isPlain(merged) && JSON.stringify(merged) !== JSON.stringify(mainCfg.slop)) slop = merged;
  }
  return { checks, slop, error: null };
}

/**
 * Marks each branch check that is a replacement with `replaces: { name, cmd }` (main's check): the only branch check
 * with that name, exactly one of main's checks has it, and no branch check keeps that main check's cmd. Names are
 * keyed in a Map, so `constructor` or `__proto__` count like any other name.
 */
function markReplacements(checks: BranchCheck[], branchChecks: readonly Record<string, unknown>[], mainChecks: unknown): void {
  // name -> the one entry with it, or null when two or more have it.
  const byName = (list: readonly Record<string, unknown>[]): Map<unknown, Record<string, unknown> | null> => {
    const m = new Map<unknown, Record<string, unknown> | null>();
    for (const c of list) m.set(c.name, m.has(c.name) ? null : c);
    return m;
  };
  const mains: readonly unknown[] = Array.isArray(mainChecks) ? mainChecks : [];
  const main = byName(mains.filter(isPlain));
  const branch = byName(branchChecks);
  const branchCmds = new Set(branchChecks.map((c) => c.cmd));
  for (const c of checks) {
    const m = main.get(c.name);
    // m.name is c.name: main's entry was found by it.
    if (m && branch.get(c.name) && !branchCmds.has(m.cmd)) c.replaces = { name: c.name, cmd: m.cmd };
  }
}

/** Why main's check was skipped or ran too, as decideReplacement names it. */
export type ReplacementRule = 'replaced-failed' | 'replaced-proven' | 'replacement-unproven';

/** Whether main's check is skipped because its replacement ran instead, why, and the gate file's line for it. */
export interface ReplacementDecision {
  skip: boolean;
  rule: ReplacementRule;
  reason: string;
  line: string;
}

/**
 * Whether main's check is skipped because its replacement ran instead: `replaced-failed` (the replacement failed,
 * so the gate fails anyway), `replaced-proven` (it passed with a full passing node --test summary), else
 * `replacement-unproven` and main's check runs too. input: `{ main, job, result }`. Never throws.
 */
export function decideReplacement(input: unknown): ReplacementDecision {
  const main = isPlain(input) ? input.main : undefined;
  const job = isPlain(input) ? input.job : undefined;
  const result = isPlain(input) ? input.result : undefined;
  const readable = isPlain(main) && isPlain(job) && typeof main.cmd === 'string' && typeof job.cmd === 'string';
  const r = readable && isPlain(result) ? result : {};
  const s = r.pass === true ? summarizeTestOutput(r.out) : null;
  const by = `this job's config replaced it with \`${cleanText(isPlain(job) ? job.cmd : undefined)}\`, which`;
  let d: Omit<ReplacementDecision, 'line'>;
  if (r.pass === false) {
    d = { skip: true, rule: 'replaced-failed', reason: `${by} failed with exit code ${Number.isSafeInteger(r.code) ? r.code : '?'}; the gate fails on that, so main's check did not run.` };
  } else if (s && fullPassingRun(s)) {
    d = { skip: true, rule: 'replaced-proven', reason: `${by} passed a full node --test run (${s.tests} run, ${s.pass} passed${optionalCounts(s)}), so main's check did not run.` };
  } else {
    d = { skip: false, rule: 'replacement-unproven', reason: `${by} did not show a full passing node --test run, so main's check ran too.` };
  }
  const named = isPlain(main) ? main : {};
  return { ...d, line: `- ${d.skip ? 'SKIPPED' : 'RAN BOTH'} \`${cleanText(named.cmd)}\` (main's check "${cleanText(named.name)}"): ${d.reason}` };
}

/** The pull request table's rows for the checks the gate skipped; none when `skipped` is not a list. */
export function skippedCheckRows(skipped: unknown): string[] {
  if (!Array.isArray(skipped)) return [];
  const list: readonly unknown[] = skipped;
  return list.map((e) => {
    const s = isPlain(e) ? e : {};
    return `| \`${cleanText(s.cmd)}\` | skipped: replaced by \`${cleanText(s.replacedBy)}\` | - |`;
  });
}

/** One set of gate rules as combineRuleSets reads it. */
export interface RuleSet {
  scanBlocking?: unknown;
  checksPass?: unknown;
  error?: unknown;
}

/** Whether the gate passes on both sets of rules, and which failed. */
export interface CombinedRules {
  pass: boolean;
  failed: ('main' | 'job')[];
}

/** Main's rules and the job's, each `{ scanBlocking, checksPass, error }`: the gate passes only when neither set fails. */
export function combineRuleSets({ main, job }: { main?: RuleSet | null; job?: RuleSet | null }): CombinedRules {
  const fails = (set: RuleSet | null | undefined): boolean => Boolean(set) && (Boolean(set?.scanBlocking) || set?.checksPass === false || Boolean(set?.error));
  const failed = ([['main', main], ['job', job]] as const).filter(([, set]) => fails(set)).map(([name]) => name);
  return { pass: failed.length === 0, failed };
}

/** The job's own findings that main's scan did not already report: whole-finding equality, `own`'s order kept. */
export function jobOnlyFindings<T>(main: readonly unknown[], own: readonly T[]): T[] {
  const reported = new Set(main.map((f) => JSON.stringify(f)));
  return own.filter((f) => !reported.has(JSON.stringify(f)));
}

/** Why a job is in the fast lane or out of it, as decideFastLane names it. */
export type FastLaneRule = 'off' | 'invalid' | 'type' | 'risk' | 'pain' | 'surface' | 'path' | 'fast-lane';

/** Whether a job is in the fast lane, by which rule, and the changed paths that are not trivial when that keeps it out. */
export type FastLane =
  | { lane: true; rule: 'fast-lane' }
  | { lane: false; rule: 'path'; paths: string[] }
  | { lane: false; rule: Exclude<FastLaneRule, 'fast-lane' | 'path'> };

/**
 * Is this job in the fast lane: no design stage unless a design trigger adds one (planJob), one reviewer (code), and no
 * spec check unless planJob's front-page rule adds one? A bug that recurred (decideRecurrence) also gets the design stage.
 * Decided from type, risk, pain and surfaces, and at the gate also from the changed paths (`files`): each must be
 * trivial, that is under fastLane.paths, outside fastLane.exclude, approval.escalatePaths and the charter, and of no
 * surface but docs. Never throws; anything it cannot read keeps the job out of the lane.
 */
export function decideFastLane(input: unknown, cfg: unknown = DEFAULT_CONFIG): FastLane {
  try {
    if (!isPlain(cfg)) return { lane: false, rule: 'off' };
    const lane = cfg.fastLane;
    const escalate = isPlain(cfg.approval) ? cfg.approval.escalatePaths : undefined;
    if (!isPlain(lane)) return { lane: false, rule: 'off' };
    const { types, paths: prose, exclude } = lane;
    if (!Array.isArray(types) || !Array.isArray(prose) || !Array.isArray(exclude) || !Array.isArray(escalate) || !types.length) return { lane: false, rule: 'off' };
    if (!isPlain(input)) return { lane: false, rule: 'invalid' };
    const { type = 'feature', risk, pain = 'low', surfaces = [], files } = input;
    const badSurfaces = !Array.isArray(surfaces) || surfaces.some((x) => typeof x !== 'string');
    if (badSurfaces || (files !== undefined && !Array.isArray(files))) return { lane: false, rule: 'invalid' };
    const strings = (list: readonly unknown[]): string[] => list.filter((g): g is string => typeof g === 'string');
    if (!strings(types).some((t) => t === type)) return { lane: false, rule: 'type' };
    if (risk !== 'low') return { lane: false, rule: 'risk' };
    if (pain !== 'low') return { lane: false, rule: 'pain' };
    const named: readonly unknown[] = surfaces;
    if (named.some((x) => x !== 'docs')) return { lane: false, rule: 'surface' };
    if (files === undefined) return { lane: true, rule: 'fast-lane' };
    const trivialPaths = strings(prose);
    const excluded = [...strings(exclude), ...strings(escalate), ...charterGlobs(cfg)];
    const trivial = (p: string): boolean => matchesAny(p, trivialPaths, { ignoreCase: true }) && !matchesAny(p, excluded, { ignoreCase: true })
      && surfacesFromPaths([p], cfg).every((d) => d.surface === 'docs');
    const seen = new Set<string>();
    const paths: string[] = [];
    const changed: readonly unknown[] = files;
    for (const p of changed) {
      if (typeof p !== 'string' || !p || seen.has(p)) continue;
      seen.add(p);
      if (!trivial(p)) paths.push(p);
    }
    return paths.length ? { lane: false, rule: 'path', paths } : { lane: true, rule: 'fast-lane' };
  } catch {
    return { lane: false, rule: 'invalid' };
  }
}

// ---------------------------------------------------------------- custom reviewers (#483)

/** The reviewers the factory ships, each with its own agent, factory-reviewer-<name>. */
export const BUILTIN_REVIEWERS: readonly string[] = Object.freeze(['code', 'qa', 'security', 'privacy', 'ux', 'ui', 'doubt', 'architecture', 'performance', 'simplification']);
// The one agent every custom reviewer runs as; it reads the reviewer's rules from customReviewerPath(name).
export const CUSTOM_REVIEWER_AGENT = 'factory-reviewer-custom';
const CUSTOM_NAME_MAX = 40;
const CUSTOM_KEYS = ['always', 'minRisk', 'surfaces', 'types'];

/** A custom reviewer's trigger, as customReviewerProblems accepts it. */
export interface CustomTrigger {
  always?: boolean;
  minRisk?: Risk;
  surfaces?: Surface[];
  types?: JobType[];
}

/** The agent a reviewer runs as: its own for a built-in reviewer, CUSTOM_REVIEWER_AGENT for any other name. */
export const reviewerAgent = (name: unknown): string => (isOneOf(BUILTIN_REVIEWERS, name) ? `factory-reviewer-${name}` : CUSTOM_REVIEWER_AGENT);

/** Where a custom reviewer's rules live, relative to the repository root. The installer never writes factory/custom/. */
export const customReviewerPath = (name: unknown): string => `factory/custom/reviewers/${name}.md`;

/** Is a name one a custom reviewer may have: lower-case words joined by single hyphens, at most CUSTOM_NAME_MAX characters, and no built-in reviewer's name? */
export function customReviewerName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= CUSTOM_NAME_MAX && /^[a-z]/.test(name) && name.split('-').every((part) => /^[a-z0-9]+$/.test(part)) && !BUILTIN_REVIEWERS.includes(name) && name !== 'custom';
}

/** What is wrong with one custom reviewer's trigger, as sentences; [] when it is well formed. */
function customTriggerProblems(name: string, t: unknown): string[] {
  const at = `routing.custom.${name}`;
  if (!isPlain(t)) return [`${at} must be an object with always, minRisk, surfaces or types.`];
  const problems = Object.keys(t).filter((k) => !CUSTOM_KEYS.includes(k)).map((k) => `${at}.${k} is not a trigger: use always, minRisk, surfaces or types.`);
  if (t.always !== undefined && typeof t.always !== 'boolean') problems.push(`${at}.always must be true or false.`);
  if (t.minRisk !== undefined && !isOneOf(RISKS, t.minRisk)) problems.push(`${at}.minRisk must be one of: ${RISKS.join(', ')}.`);
  for (const [key, known] of [['surfaces', SURFACES], ['types', TYPES]] as const) {
    const list = t[key];
    if (list === undefined) continue;
    if (!Array.isArray(list) || !list.every((v) => isOneOf(known, v))) problems.push(`${at}.${key} must be a list of: ${known.join(', ')}.`);
  }
  const some = (list: unknown): boolean => Array.isArray(list) && list.length > 0;
  if (!problems.length && t.always !== true && t.minRisk === undefined && !some(t.surfaces) && !some(t.types)) problems.push(`${at} has no trigger, so it would never run: set always, minRisk, surfaces or types.`);
  return problems;
}

/** Is `t` a trigger customReviewerProblems accepts for `name`? */
const goodTrigger = (name: string, t: unknown): t is CustomTrigger => !customTriggerProblems(name, t).length;

/**
 * What is wrong with routing.custom (#483), as sentences; [] when it is absent or well formed. Each key is a custom
 * reviewer's name (customReviewerName) and each value its trigger: always (true), minRisk (a risk), surfaces and types
 * (lists). Pure; never throws.
 */
export function customReviewerProblems(cfg: unknown): string[] {
  try {
    const custom = isPlain(cfg) && isPlain(cfg.routing) ? cfg.routing.custom : undefined;
    if (custom === undefined) return [];
    if (!isPlain(custom)) return ['routing.custom must be an object from reviewer name to trigger.'];
    return Object.entries(custom).flatMap(([name, t]) => (customReviewerName(name)
      ? customTriggerProblems(name, t)
      : [`routing.custom: "${name}" is not a custom reviewer name: use lower-case words joined by hyphens, at most ${CUSTOM_NAME_MAX} characters, and none of ${[...BUILTIN_REVIEWERS, 'custom'].join(', ')}.`]));
  } catch {
    return ['routing.custom could not be read.'];
  }
}

/** The custom reviewers routing.custom names, in its order, each with its trigger; those customReviewerProblems faults are left out. */
export function customReviewers(cfg: unknown): [string, CustomTrigger][] {
  const custom = isPlain(cfg) && isPlain(cfg.routing) && isPlain(cfg.routing.custom) ? cfg.routing.custom : {};
  return Object.entries(custom).flatMap(([name, t]): [string, CustomTrigger][] => (customReviewerName(name) && goodTrigger(name, t) ? [[name, t]] : []));
}

/** Does a custom reviewer's trigger fire for a job: always, a risk at least minRisk, one of its surfaces, or its type? */
function customTriggered(t: CustomTrigger, { risk, surfaces, type }: { risk: unknown; surfaces: readonly unknown[]; type: unknown }): boolean {
  return t.always === true
    || (t.minRisk !== undefined && riskIndex(risk) >= riskIndex(t.minRisk))
    || (t.surfaces ?? []).some((s) => surfaces.includes(s))
    || (t.types ?? []).some((x) => x === type);
}

// ---------------------------------------------------------------- reviewer yield (#485)

const YIELD_KEYS = ['minRuns', 'maxFailRate', 'maxRisk', 'auditRate', 'keep'];

/** One reviewer's record on this project: how many verdicts it gave and how many were fail. */
export interface YieldRecord {
  runs: number;
  fails: number;
}

/**
 * Each reviewer's record on this project (#485): how many verdicts it gave (runs) and how many were fail, over every
 * round of every job, from job.verdicts. Under the review contract a fail means a blocker or major finding, so fails
 * are what the reviewer caught. { name: { runs, fails } }, names in first-seen order. Never throws; junk is skipped.
 */
export function reviewerYield(jobs: unknown): Record<string, YieldRecord> {
  const out: Record<string, YieldRecord> = {};
  const list: readonly unknown[] = Array.isArray(jobs) ? jobs : [];
  for (const job of list) {
    const rounds = isPlain(job) && isPlain(job.verdicts) ? Object.values(job.verdicts) : [];
    for (const round of rounds) {
      if (!isPlain(round)) continue;
      for (const [name, v] of Object.entries(round)) {
        if (!isPlain(v) || typeof v.verdict !== 'string') continue;
        const seen = own(out, name, () => ({ runs: 0, fails: 0 }));
        seen.runs++;
        if (v.verdict === 'fail') seen.fails++;
      }
    }
  }
  return out;
}

/** What is wrong with routing.yield, as sentences; [] when it is null (off) or well formed. Pure; never throws. */
export function yieldConfigProblems(cfg: unknown): string[] {
  try {
    const y = isPlain(cfg) && isPlain(cfg.routing) ? cfg.routing.yield : undefined;
    if (y === undefined || y === null) return [];
    if (!isPlain(y)) return ['routing.yield must be null (off) or an object with minRuns, maxFailRate, maxRisk, auditRate and keep.'];
    const problems = Object.keys(y).filter((k) => !YIELD_KEYS.includes(k)).map((k) => `routing.yield.${k} is not a setting: use ${YIELD_KEYS.join(', ')}.`);
    if (typeof y.minRuns !== 'number' || !Number.isInteger(y.minRuns) || y.minRuns < 1) problems.push('routing.yield.minRuns must be a whole number of at least 1.');
    for (const key of ['maxFailRate', 'auditRate']) {
      const v = y[key];
      if (typeof v !== 'number' || !(v >= 0 && v <= 1)) problems.push(`routing.yield.${key} must be a number from 0 to 1.`);
    }
    if (!isOneOf(RISKS, y.maxRisk)) problems.push(`routing.yield.maxRisk must be one of: ${RISKS.join(', ')}.`);
    if (!Array.isArray(y.keep) || !y.keep.every((n) => typeof n === 'string')) problems.push('routing.yield.keep must be a list of reviewer names.');
    return problems;
  } catch {
    return ['routing.yield could not be read.'];
  }
}

/** A reviewer decideYieldSkips leaves out, with its record. */
export interface YieldSkip extends YieldRecord {
  name: string;
}

/** Which reviewers decideYieldSkips leaves out, and which it keeps only because they were sampled for an audit. */
export interface YieldSkips {
  skipped: YieldSkip[];
  audited: string[];
}

/** What decideYieldSkips reads of a job: its id, its risk and its planned reviewers. */
export interface YieldSubject {
  id?: unknown;
  risk?: unknown;
  reviewers?: unknown;
}

/**
 * Which of a job's reviewers to skip because they have caught almost nothing on this project (#485): a built-in reviewer
 * not in yield.keep, on a job at or below yield.maxRisk, with at least yield.minRuns runs here (reviewerYield of `jobs`)
 * and a fail rate at or below yield.maxFailRate. A sampled share of jobs (yield.auditRate, by job id and reviewer) keeps
 * it anyway, so its record stays current and it comes back once it fails more. Custom reviewers are never skipped, and
 * at least one reviewer always stays. { skipped: [{ name, runs, fails }], audited: [names] }, in the reviewers' order;
 * nothing skipped when routing.yield is null or faulty. Pure; never throws.
 */
export function decideYieldSkips({ id, risk, reviewers }: YieldSubject, jobs: unknown, cfg: unknown = DEFAULT_CONFIG): YieldSkips {
  const none: YieldSkips = { skipped: [], audited: [] };
  try {
    const routing = isObject(cfg) ? cfg.routing : undefined;
    const y = isPlain(routing) ? routing.yield : null;
    if (!isPlain(y) || yieldConfigProblems(cfg).length || !Array.isArray(reviewers)) return none;
    // yieldConfigProblems found nothing wrong, so these hold; the test only says so to the type checker.
    const { minRuns, maxFailRate, maxRisk, auditRate, keep } = y;
    if (typeof minRuns !== 'number' || typeof maxFailRate !== 'number' || typeof auditRate !== 'number' || !Array.isArray(keep)) return none;
    if (riskIndex(risk) < 0 || riskIndex(risk) > riskIndex(maxRisk)) return none;
    const record = reviewerYield(jobs);
    const skipped: YieldSkip[] = [];
    const audited: string[] = [];
    const planned: readonly unknown[] = reviewers;
    for (const r of planned) {
      const name = isObject(r) ? r.name : undefined;
      const seen = typeof name === 'string' && Object.hasOwn(record, name) ? record[name] ?? null : null;
      if (!seen || typeof name !== 'string' || !BUILTIN_REVIEWERS.includes(name) || keep.includes(name)) continue;
      if (seen.runs < minRuns || seen.fails / seen.runs > maxFailRate) continue;
      if (sampled(`${id}:${name}`, auditRate)) { audited.push(name); continue; }
      skipped.push({ name, runs: seen.runs, fails: seen.fails });
    }
    // Never every reviewer: the first one stays.
    if (skipped.length && skipped.length === planned.length) skipped.shift();
    return { skipped, audited };
  } catch {
    return none;
  }
}

/** One reviewer of a job: its name and the model it runs on. */
export interface Reviewer {
  name: string;
  model: string;
}

/** What route reads of a job's classification. */
export interface RouteInput {
  risk?: unknown;
  surfaces?: readonly unknown[];
  type?: unknown;
  pain?: unknown;
}

/**
 * Which reviewers a job gets, and on which model. Decided once, at intake (or when a pre-scoped ticket's child is
 * created), from type, risk, pain and surfaces; a fast-lane job (decideFastLane) gets only code. The custom reviewers of
 * routing.custom (customReviewers) whose trigger fires follow the built-in ones, in the config's order (#483).
 */
export function route({ risk, surfaces = [], type = 'feature', pain = 'low' }: RouteInput, cfg: Config = DEFAULT_CONFIG): Reviewer[] {
  // Read as a property lookup, as it always was: a risk or type that names no entry finds the medium model or no playbook.
  const byRisk: Readonly<Record<string, string | undefined>> = cfg.models.reviewer;
  // An own entry only: a risk named `constructor` is an unknown risk, not the Object function (#557).
  const model = lookup(byRisk, risk) || cfg.models.reviewer.medium;
  if (decideFastLane({ type, risk, pain, surfaces }, cfg).lane) return [{ name: 'code', model }];
  const r = cfg.routing;
  const playbooks: Readonly<Record<string, Playbook | undefined>> = cfg.playbooks;
  const playbook: Partial<Playbook> = (playbooks ? lookup(playbooks, type) : undefined) || {};
  const names = [...(playbook.always || r.always)];
  const among = (list: readonly string[] | undefined): boolean => {
    const listed: readonly string[] = list ?? [];
    return surfaces.some((s) => typeof s === 'string' && listed.includes(s));
  };
  const riskAtLeast = riskIndex(risk) >= riskIndex(r.security.minRisk);
  if (riskAtLeast || among(r.security.surfaces)) names.push('security');
  if (among(r.privacy.surfaces)) names.push('privacy');
  if (among(r.ui.surfaces)) names.push(...(r.ui.reviewers ?? []));
  if (riskIndex(risk) >= riskIndex(r.doubt.minRisk)) names.push('doubt');
  const a = r.architecture;
  const archTypes: readonly string[] = a.types ?? [];
  if (riskIndex(risk) >= riskIndex(a.minRisk) || pain === a.pain || (typeof type === 'string' && archTypes.includes(type))) names.push('architecture');
  if (among(r.performance.surfaces)) names.push('performance');
  for (const [name, t] of customReviewers(cfg)) if (customTriggered(t, { risk, surfaces, type })) names.push(name);
  return [...new Set(names)].map((name) => ({ name, model }));
}

/** A surface the changed paths touch, with the paths that matched it. */
export interface SurfaceHit {
  surface: Surface;
  paths: string[];
}

/** The surfaces the changed paths touch (cfg.surfacePaths, case ignored), in SURFACES order, each with the paths that matched it. */
export function surfacesFromPaths(files: unknown, cfg: unknown = DEFAULT_CONFIG): SurfaceHit[] {
  const sp = isObject(cfg) ? cfg.surfacePaths : undefined;
  if (!Array.isArray(files) || !isPlain(sp)) return [];
  const given: readonly unknown[] = files;
  const paths = [...new Set(given.filter((f): f is string => typeof f === 'string' && f !== ''))];
  return SURFACES.flatMap((surface) => {
    const listed = Object.hasOwn(sp, surface) ? sp[surface] : undefined;
    const globs = Array.isArray(listed) ? listed.filter((g): g is string => typeof g === 'string') : [];
    const hit = paths.filter((p) => matchesAny(p, globs, { ignoreCase: true }));
    return hit.length ? [{ surface, paths: hit }] : [];
  });
}

/** A surface decideReroute adds, with the changed paths that brought it. */
export interface AddedSurface {
  name: Surface;
  paths: string[];
}

/** A reviewer decideReroute adds, and the surfaces (or 'size') that brought it. */
export interface AddedReviewer extends Reviewer {
  because: string[];
}

/** The size reason of decideReroute: the gate's changed-line count and the threshold it reached. */
export interface SizeReason {
  lines: number;
  minLines: number;
}

/** What decideReroute added, and why. */
export interface RerouteAdded {
  surfaces: AddedSurface[];
  reviewers: AddedReviewer[];
  leftLane: boolean;
  size?: SizeReason;
  redesign?: { rule: 'surprise-surface'; surfaces: AddedSurface[] };
}

/** A job's routing after a gate pass: its surfaces and reviewers (its own first, as stored), its plan's stages when they changed, and what was added. */
export interface Reroute {
  surfaces: unknown[];
  reviewers: unknown[];
  stages: unknown[] | null;
  added: RerouteAdded;
}

/** What decideReroute reads: the job, the changed paths and the gate's changed-line count. */
export interface RerouteInput {
  job?: unknown;
  files?: unknown;
  lines?: unknown;
}

/**
 * What the diff adds to a job's routing, decided at each gate pass. Add-only: never removes, reorders or re-models a
 * surface or reviewer. A reviewer is added for one of two reasons. A surface reason: the added surfaces bring it,
 * route() of the job's own surfaces does not name it and the job does not have it, so a config change since the job
 * was planned never adds one. A size reason: `lines`, the gate's changed-line count, is at least
 * routing.simplification.minLines, the job is not in the fast lane after this pass, and it has no simplification
 * reviewer; that reviewer comes last with because ['size'], and added.size records { lines, minLines } (absent when the
 * size rule added nothing).
 * A fast-lane job whose diff has a path that is not trivial gains the logic surface for those paths and leaves the lane
 * (added.leftLane), so route() brings back the reviewers the lane dropped.
 * A diff that adds a surface listed in routing.redesign.surfaces (redesignSurfaces) also sets added.redesign, { rule: 'surprise-surface', surfaces }, and, when job.plan.stages is a list, adds the design, spec check (when cfg.specReview is on) and human plan review stages that list lacks; the gate then sends the job back to design (absent when nothing listed was added).
 */
export function decideReroute({ job, files, lines }: RerouteInput = {}, cfg: Config = DEFAULT_CONFIG): Reroute {
  const j = isObject(job) ? job : {};
  const surfaces: unknown[] = Array.isArray(j.surfaces) ? [...j.surfaces] : [];
  const reviewers: unknown[] = Array.isArray(j.reviewers) ? [...j.reviewers] : [];
  const cls = { type: j.type, risk: j.risk, pain: j.pain };
  const inLane = decideFastLane({ ...cls, surfaces }, cfg).lane;
  const found = surfacesFromPaths(files, cfg);
  const atGate = inLane && Array.isArray(files) ? decideFastLane({ ...cls, surfaces, files }, cfg) : null;
  const touched = atGate?.rule === 'path' ? [...found.filter((d) => d.surface !== 'logic'), { surface: 'logic' as const, paths: atGate.paths }] : found;
  const addedSurfaces: AddedSurface[] = touched.filter((d) => !surfaces.includes(d.surface)).map(({ surface, paths }) => ({ name: surface, paths }));
  const routeWith = (extra: readonly unknown[]): Reviewer[] => route({ ...cls, surfaces: [...surfaces, ...extra] }, cfg);
  const nameOf = (r: unknown): unknown => (isObject(r) ? r.name : undefined);
  const has = new Set([...routeWith([]), ...reviewers].map(nameOf).filter((n): n is string => typeof n === 'string'));
  const bySurface: AddedReviewer[] = !addedSurfaces.length ? [] : routeWith(addedSurfaces.map((s) => s.name)).filter((r) => !has.has(r.name)).map(({ name, model }) => {
    const because = addedSurfaces.filter((s) => routeWith([s.name]).some((r) => r.name === name)).map((s) => s.name);
    return { name, model, because: because.length ? because : addedSurfaces.map((s) => s.name) };
  });
  const after = [...surfaces, ...addedSurfaces.map((s) => s.name)];
  const leftLane = inLane && !decideFastLane({ ...cls, surfaces: after }, cfg).lane;
  const size = sizeReason(lines, cfg, (!inLane || leftLane) && !has.has('simplification'));
  const models: Readonly<Record<string, string | undefined>> = cfg.models.reviewer;
  const ownModel = typeof cls.risk === 'string' && Object.hasOwn(models, cls.risk) ? models[cls.risk] : undefined;
  const model = typeof ownModel === 'string' ? ownModel : cfg.models.reviewer.medium;
  const addedReviewers: AddedReviewer[] = size ? [...bySurface, { name: 'simplification', model, because: ['size'] }] : bySurface;
  const all: unknown[] = [...reviewers, ...addedReviewers.map((r) => ({ name: r.name, model: r.model }))];
  const listed = redesignSurfaces(cfg);
  const redesign = addedSurfaces.filter((s) => listed.has(s.name)).map(({ name, paths }) => ({ name, paths: [...paths] }));
  const plan = j.plan;
  const stored: unknown = isObject(plan) ? plan.stages : undefined;
  const storedList: readonly unknown[] | null = Array.isArray(stored) ? stored : null;
  const at = addedReviewers.length && storedList ? storedList.findIndex((s) => typeof s === 'string' && s.startsWith('review (')) : -1;
  const names = all.map(nameOf).filter((n): n is string => typeof n === 'string');
  const reviewed = at < 0 || !storedList ? null : storedList.map((s, i) => (i === at ? `review (${names.join(', ')})` : s));
  const stages = redesign.length && storedList ? returnStages(reviewed || storedList, cfg) : reviewed;
  const added: RerouteAdded = {
    surfaces: addedSurfaces, reviewers: addedReviewers, leftLane, ...(size && { size }),
    ...(redesign.length ? { redesign: { rule: 'surprise-surface', surfaces: redesign } } : {}),
  };
  return { surfaces: after, reviewers: all, stages, added };
}

/** The surfaces in routing.redesign.surfaces that are SURFACES names, compared exactly; empty for any other shape. */
function redesignSurfaces(cfg: Config): Set<Surface> {
  const section = isPlain(cfg.routing) && isPlain(cfg.routing.redesign) ? cfg.routing.redesign.surfaces : undefined;
  const listed: readonly unknown[] = Array.isArray(section) ? section : [];
  return new Set(listed.filter((s): s is Surface => isOneOf(SURFACES, s)));
}

/** A copy of a plan's stages with the ones a return to design runs before the rebuild, each added only when absent and its anchor is there. */
function returnStages(stages: readonly unknown[], cfg: Config): unknown[] {
  const out = [...stages];
  const insert = (stage: string, anchor: string, offset: number): void => {
    const i = out.indexOf(anchor);
    if (!out.includes(stage) && i >= 0) out.splice(i + offset, 0, stage);
  };
  insert('design', 'spec', 0);
  if (cfg.specReview) insert('spec check', 'spec', 1);
  insert('human plan review', 'build', 0);
  return out;
}

/** The size reason of decideReroute: { lines, minLines } when `eligible` and the count reaches routing.simplification.minLines, else null. */
function sizeReason(lines: unknown, cfg: Config, eligible: boolean): SizeReason | null {
  const section: unknown = cfg.routing.simplification;
  const minLines = isPlain(section) ? section.minLines : undefined;
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  return eligible && count(lines) && count(minLines) && lines >= minLines ? { lines, minLines } : null;
}

/** What renderReroute reads: decideReroute's `added`. */
export interface RerouteAddedInput {
  surfaces?: readonly { name: string; paths: readonly unknown[] }[];
  reviewers?: readonly { name: string; because: readonly string[] }[];
  leftLane?: unknown;
  size?: unknown;
  redesign?: unknown;
}

/**
 * The body of a gate file's "## Re-route" section: what decideReroute added and why (a surface, or the diff's size), whether the job left the fast lane, and whether it was sent back to design. Paths have LINE_BREAKERS replaced with a space.
 */
export function renderReroute(added: RerouteAddedInput | null | undefined): string {
  const surfaces = added?.surfaces || [];
  const size = isPlain(added?.size) ? added.size : null;
  if (!surfaces.length && !size) return 'Nothing added: the diff touches no surface this job lacks.';
  const paths = (p: readonly unknown[]): string => {
    const clean = p.map((x) => String(x).replace(LINE_BREAKERS, ' '));
    return clean.length > 5 ? `${clean.slice(0, 5).join(', ')}, and ${clean.length - 5} more` : clean.join(', ');
  };
  const logic = added?.leftLane === true ? surfaces.find((s) => s.name === 'logic') : undefined;
  const lane = logic ? [`The job leaves the fast lane: ${paths(logic.paths)} are not trivial docs.`] : [];
  const reviewers = (added?.reviewers || []).filter((r) => !size || r.name !== 'simplification');
  const from = surfaces.map((s) => s.name).join(', ');
  const why = !surfaces.length ? []
    : reviewers.length ? reviewers.map((r) => `Reviewer added: ${r.name}, because of ${r.because.join(', ')}.`)
      : [size ? `No reviewer is routed from ${from}.` : `No reviewer added: no reviewer is routed from ${from}.`];
  const bySize = size ? [`Reviewer added: simplification, because the diff has ${size.lines} changed lines (at least routing.simplification.minLines, ${size.minLines}).`] : [];
  const redesign = added?.redesign;
  const listed: readonly unknown[] = isPlain(redesign) && Array.isArray(redesign.surfaces) ? redesign.surfaces : [];
  const returned = listed.filter((s): s is { name: string; paths: unknown[] } => isPlain(s) && typeof s.name === 'string' && Array.isArray(s.paths));
  const back = returned.length ? [`Sent back to design: the plan did not cover ${returned.map((s) => `${s.name} (${paths(s.paths.filter((p) => typeof p === 'string'))})`).join(', ')}.`
    + ' The design, the spec and a human plan review come before the job builds again; the code built so far stays on the branch.'] : [];
  return [...surfaces.map((s) => `Surface added: ${s.name} (${paths(s.paths)}).`), ...lane, ...why, ...bySize, ...back].join('\n');
}

const BEFORE_CODE = 'because a human reviews the plan before the job builds';

/** What the factory says about the protected-path reasons it waived: on the public issue, on the console, and in the feedback file. */
export interface WaivedNote {
  comment: string;
  report: string;
  feedback: string;
}

/**
 * What the factory says about the protected-path reasons it did not hold for (afterGrill's `waived`): `comment` (public
 * issue) gives only their count, since a reason quotes grill text that can hold a local path; `report` (console) and
 * `feedback` (the local feedback file the spec writer folds into the spec) list them. All empty when nothing was waived.
 */
export function waivedNote(waived: readonly string[] | null | undefined, grillFile: unknown, feedbackFile: unknown): WaivedNote {
  if (!waived?.length) return { comment: '', report: '', feedback: '' };
  const list = waived.map((h) => `- ${h}`).join('\n');
  return {
    comment: `\n${waived.length} protected-path reason(s) were not held, ${BEFORE_CODE}. They are listed in ${grillFile} and ${feedbackFile}.`,
    report: `\nNot held for these, ${BEFORE_CODE}:\n${list}`,
    feedback: `\n\nThese recommendations name protected paths. The factory did not hold for them, ${BEFORE_CODE}:\n${list}`
      + '\n\nName each change to these paths in the spec\'s "Decisions that are hard to reverse" table.',
  };
}

/** One failed spec round as the stall brake records it (review-loop.mts): no prose in it. */
export interface SpecRecord {
  round: number;
  checked: string | null;
  substance: string | null;
  failure: string;
  repeated: string[];
}

/** Where a spec check sends the job, and what the factory records and says about it. */
export interface GrillOutcome {
  stage: 'build' | 'spec' | 'needs-human';
  waitingFor?: 'plan' | 'answers';
  specRound?: number;
  stall?: { rules: StallRule[]; reason: string };
  builderGaps?: true;
  exhausted?: true;
  held?: string[];
  autoAnswered?: true;
  waived?: string[];
  record?: SpecRecord;
}

/**
 * The spec critic has reported. `clear` moves on, `revise` sends the gaps back to the spec
 * writer (a limited number of times), `ask` stops for answers only a human can give.
 * With `grill` (parseGrill's result), the factory accepts the recommended answers itself
 * instead of stopping, when no item needs a human; otherwise `held` says why it did not. While a plan review is
 * ahead, an auto-answer lists in `waived` (only when non-empty) the protected-path reasons it did not hold for.
 * `probes` (missingBoundaryProbes' problems) turns a `clear` into a gap: the spec's Boundary probes do not pass.
 * `open` (earlierGapAnswers' open) is the earlier items still not closed: the record's `repeated`.
 * The record's substance is specSubstance(spec).
 */
export function afterGrill(job: Job, result: unknown, cfg: Config = DEFAULT_CONFIG, grill: Partial<ParsedGrill> | null = null, probes: readonly Probe[] | null = [], files: readonly string[] | null = null, spec: unknown = null, open: unknown = []): GrillOutcome {
  const failed = result === 'clear' && probes && probes.length > 0 ? probes : null;
  if (result === 'clear' && !failed) return planReviewAhead(job, cfg) ? { stage: 'needs-human', waitingFor: 'plan' } : { stage: 'build' };
  const round = job.specRound || 1;
  const listed: readonly unknown[] = result !== 'clear' && Array.isArray(open) ? open : [];
  const repeated = listed.filter(filled);
  const record: SpecRecord = { round, checked: specHash(spec), substance: specSubstance(spec), failure: probeHash(probes), repeated };
  // The stall brake comes before every other stop, so a round that repeats the last one is never auto-answered.
  const signatures = job.specSignatures;
  const { stall, rules } = decideLoopStall(signatures, record);
  if (stall) return { stage: 'needs-human', waitingFor: 'answers', stall: { rules, reason: renderLoopStall('spec', record, Array.isArray(signatures) ? signatures.at(-1) : undefined, rules, [`grill-${round}.md`]) }, record };
  // Gaps the builder can close while building cost no spec round (#399): the job goes on as a clear spec would, and
  // job.mjs hands the gaps to the builder in builder-gaps.md.
  if (result === 'revise' && builderClosable(job, cfg, grill, files)) {
    return { ...(planReviewAhead(job, cfg) ? { stage: 'needs-human', waitingFor: 'plan' } as const : { stage: 'build' } as const), builderGaps: true, record };
  }
  const exhausted = result !== 'ask';
  if (exhausted && round < cfg.maxSpecRounds) return { stage: 'spec', specRound: round + 1, record };
  if (failed) return { stage: 'needs-human', waitingFor: 'answers', exhausted: true, held: failed.map((p) => p.message), record };
  const stop: GrillOutcome = { stage: 'needs-human', waitingFor: 'answers', ...(exhausted ? { exhausted: true } : {}), record };
  if (!grill) return stop;
  const { held, waived } = autoAnswerHeld(job, cfg, grill, files);
  if (held.length) return { ...stop, held };
  return { stage: 'spec', specRound: round + 1, autoAnswered: true, ...(waived.length ? { waived } : {}), record };
}

/**
 * Can the builder close every gap of this spec check while building, so the spec writer need not take another round?
 * True only when the file reads cleanly and holds at least one item; every item is a gap (a question waits for a person);
 * each gap is marked "Builder can close: yes" and "Needs a human: no"; and nothing else would hold an automatic answer
 * (a protected or absolute path, a front-page docs job, a missing recommendation). The automatic-answer budget is not
 * spent by this route, so it is left out of that last test. Pure; never throws.
 */
export function builderClosable(job: Job, cfg: Config = DEFAULT_CONFIG, grill: Partial<ParsedGrill> | null = null, files: readonly string[] | null = null): boolean {
  try {
    if (!grill || !Array.isArray(grill.items)) return false;
    const items = grill.items;
    if (!items.length || !items.every((it) => it?.section === 'gap' && it.builderCanClose === true && it.needsHuman === false)) return false;
    // autoAnswerHeld with an unspent budget of one: only the reasons that are about the items and the job remain.
    const { held } = autoAnswerHeld({ ...job, history: [] }, { ...cfg, maxAutoAnswers: 1 }, grill, files);
    return held.length === 0;
  } catch {
    return false;
  }
}

/** 16 hex of spec.md with what an editor may change unseen removed: a leading BOM, CR line ends, trailing spaces and blank lines. null without a spec. */
function specHash(spec: unknown): string | null {
  if (typeof spec !== 'string') return null;
  const lines = spec.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd());
  while (lines.length && lines.at(-1) === '') lines.pop();
  return sha256(lines.join('\n')).slice(0, 16);
}

/**
 * 16 hex of what a spec says, with what only rewords it removed: the case of plain words, sentence punctuation and
 * paired emphasis at a word's edges, whitespace and line wrapping, list markers, a criterion's own id, the order of
 * sections, and the order of criteria (each with its indented content), Boundary probe rows within a table and decision
 * rows. Code spans, quoted strings, fences and every other word stay verbatim. null when the spec cannot be read (not a
 * string, an unclosed fence, two headings that read alike, nothing in it). Job 246's spec, "The normalisation
 * contract", is the rule; the version tag in the hash changes with it. Linear but for the sorts. Pure; never throws.
 */
export function specSubstance(spec: unknown): string | null {
  try {
    if (typeof spec !== 'string') return null;
    const text = spec.replace(/\r\n?/g, '\n');
    if (specSections(text).problems.length) return null;
    const sections = substanceSections(text);
    if (!sections) return null;
    const entries = sortedBy(sections, (s) => s.json).map((s) => [s.key, s.content]);
    return sha256(JSON.stringify(['substance-v1', entries])).slice(0, 16);
  } catch {
    return null;
  }
}

/** `list` sorted by the string `jsonOf` gives each item, compared with `<`. */
function sortedBy<T>(list: readonly T[], jsonOf: (item: T) => string): T[] {
  return list.map((item): [string, T] => [jsonOf(item), item]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, item]) => item);
}

// What the substance hash reads, as it goes into JSON: a word ('w'), code span ('c'), quoted string ('q') or table
// cell boundary ('p'); a block's tokens ('t') or a fence's lines ('f'); an order-free group ('g'); a section's key.
type SubstanceToken = readonly ['w' | 'c' | 'q', string] | readonly ['p'];
type BlockRead = readonly ['f', ...string[]] | readonly ['t', ...SubstanceToken[]];
type GroupRead = readonly ['g', ...BlockRead[]];
type SectionKey = readonly ['#0'] | readonly ['##', SubstanceToken[]] | readonly ['###', SubstanceToken[], SubstanceToken[]];

/** One block of a section as substanceSections reads it. */
interface SubstanceBlock {
  type: 'fence' | 'row' | 'title' | 'criterion' | 'item' | 'paragraph';
  lines: string[];
  indent: number;
  afterRow?: boolean;
}

/** One section as substanceSections reads it, before its blocks are read. */
interface SubstanceSection {
  key: SectionKey;
  json: string;
  blocks: SubstanceBlock[];
}

const ORDER_FREE_KEYS = ['acceptance criteria', 'boundary probes', 'decisions that are hard to reverse']
  .map((title) => JSON.stringify(['##', title.split(' ').map((w) => ['w', w])]));
const SUBSTANCE_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]*)?/;
const TABLE_ROW = /^[ \t]*\|/;
const SUBSTANCE_SEPARATOR = /^[ \t]*\|[-|: \t]*$/;
const TITLE_MARKUP = /^ {0,3}#{1,6}/;
const indentOf = (line: string): number => /^[ \t]*/.exec(line)?.[0].length ?? 0;

/**
 * The spec's sections, each `{ key, json, content }`, read by rows L1 to L8 of the contract: content is the section's
 * blocks in order, or its sorted groups in the three order-free sections. null when two section keys are equal.
 */
function substanceSections(text: string): { key: SectionKey; json: string; content: BlockRead[] | GroupRead[] }[] | null {
  const sections: SubstanceSection[] = [];
  let section: SubstanceSection | null = null;
  let parentTokens: SubstanceToken[] = [];
  let open: SubstanceBlock | null = null; // the paragraph or item block a plain line appends to
  let fence: SubstanceBlock | null = null;
  // The section's last block, which an indented line after blank lines may continue. A field, not a variable, because
  // `add` sets it and the type checker does not follow a closure's assignments.
  const tail: { last: SubstanceBlock | null } = { last: null };
  let blank = false;
  let before = ''; // what the line before was read as, for table separators and table groups
  let beforeThat = '';
  const add = (block: SubstanceBlock): SubstanceBlock => {
    if (!section) sections.push(section = { key: ['#0'], json: '["#0"]', blocks: [] });
    section.blocks.push(block);
    return (tail.last = block);
  };
  for (const { line: raw, inFence, opens } of fenced(text)) {
    const line = raw.trimEnd();
    let kind = '';
    const heading = inFence ? null : SPEC_HEADING.exec(line);
    if (inFence) {
      if (opens || !fence) fence = add({ type: 'fence', lines: [line], indent: indentOf(line) });
      else fence.lines.push(line);
      open = null;
    } else if (heading) {
      const tokens = substanceTokens(headingText(heading[2] ?? ''), false);
      const key: SectionKey = heading[1] === '##' ? ['##', tokens] : ['###', parentTokens, tokens];
      if (heading[1] === '##') parentTokens = tokens;
      sections.push(section = { key, json: JSON.stringify(key), blocks: [] });
      open = null;
      tail.last = null;
    } else if (line === '') {
      open = null;
    } else if (SUBSTANCE_SEPARATOR.test(line) && line.includes('-') && before === 'row' && beforeThat !== 'row' && beforeThat !== 'separator') {
      kind = 'separator';
      open = null;
    } else if (TABLE_ROW.test(line)) {
      add({ type: 'row', lines: [line], indent: indentOf(line), afterRow: before === 'row' || before === 'separator' });
      kind = 'row';
      open = null;
    } else if (RUN_HEADING.test(line)) {
      add({ type: 'title', lines: [line], indent: indentOf(line) });
      open = null;
    } else if (section?.json === ORDER_FREE_KEYS[0] && CRITERION_ITEM.test(line)) {
      open = add({ type: 'criterion', lines: [line], indent: 0 });
    } else if (SUBSTANCE_ITEM.test(line)) {
      open = add({ type: 'item', lines: [line], indent: indentOf(line) });
    } else if (open) {
      open.lines.push(line);
    } else if (blank && INDENTED.test(line) && (tail.last?.type === 'item' || tail.last?.type === 'criterion')) {
      tail.last.lines.push(line);
      open = tail.last;
    } else {
      open = add({ type: 'paragraph', lines: [line], indent: indentOf(line) });
    }
    if (!inFence) fence = null;
    blank = !inFence && line === '';
    [beforeThat, before] = [before, kind];
  }
  if (new Set(sections.map((s) => s.json)).size < sections.length) return null;
  return sections.map((s) => ({ key: s.key, json: s.json, content: ORDER_FREE_KEYS.includes(s.json) ? substanceGroups(s.blocks) : s.blocks.map((b) => substanceBlock(b)) }));
}

/**
 * The groups of an order-free section, sorted: an indented block joins the last group, and a column-0 row directly after
 * a row or separator of a table group joins it; anything else starts a group. A table keeps its first row first.
 */
function substanceGroups(blocks: readonly SubstanceBlock[]): GroupRead[] {
  const groups: { table: boolean; blocks: SubstanceBlock[] }[] = [];
  for (const block of blocks) {
    const group = groups.at(-1);
    if (group && (block.indent > 0 || (block.type === 'row' && group.table && block.afterRow))) group.blocks.push(block);
    else groups.push({ table: block.type === 'row', blocks: [block] });
  }
  const json = (v: unknown): string => JSON.stringify(v);
  return sortedBy(groups.map(({ table, blocks: list }): GroupRead => {
    const read = list.map((b) => substanceBlock(b));
    return ['g', ...(table ? [...read.slice(0, 1), ...sortedBy(read.slice(1), json)] : read)];
  }), json);
}

/** A block as the hash reads it: `['f', ...lines]` for a fence, else `['t', ...tokens]` of its text without its markup. */
function substanceBlock(block: SubstanceBlock): BlockRead {
  if (block.type === 'fence') return ['f', ...block.lines];
  // Every block is made with its first line.
  const [first = '', ...rest] = block.lines;
  return ['t', ...substanceTokens([withoutMarkup(block.type, first), ...rest].join('\n'), block.type === 'row')];
}

const DASHES = String.fromCharCode(0x2013, 0x2014);

/** A block's first line without the markup its kind has: a list marker and checkbox, a criterion's id, a `#` run, a row's outer pipes. */
function withoutMarkup(type: SubstanceBlock['type'], line: string): string {
  if (type === 'item') return line.replace(SUBSTANCE_ITEM, '');
  if (type === 'title') return line.replace(TITLE_MARKUP, '');
  if (type === 'row') {
    const inner = line.trim().slice(1);
    return inner.endsWith('|') && inner.at(-2) !== '\\' ? inner.slice(0, -1) : inner;
  }
  if (type !== 'criterion') return line;
  // The id's own markup, by an index walk: its closing bold, one separator before a space, the bold after that, the gaps.
  // A criterion block is made only from a line CRITERION_ITEM matches.
  const rest = line.slice(CRITERION_ITEM.exec(line)?.[0].length ?? 0);
  const gap = (at: number): number => { while (rest[at] === ' ' || rest[at] === '\t') at++; return at; };
  const ends = (at: number): boolean => at >= rest.length || rest[at] === ' ' || rest[at] === '\t';
  let i = gap(rest.startsWith('**') ? 2 : 0);
  if (i < rest.length && `:.-${DASHES}`.includes(rest.charAt(i)) && (ends(i + 1) || rest[i + 1] === '*')) {
    i++;
    if (rest.startsWith('**', i) && ends(i + 2)) i += 2;
  }
  return rest.slice(gap(i));
}

/** A code span's or quoted string's body: each line break and the indent after it read as one space. */
const flatBody = (body: string): string => body.replace(/\n[ \t]*/g, ' ');

/** The tokens of a block's text: code spans, cell boundaries (`row` only), quoted strings, then words. */
function substanceTokens(text: string, row: boolean): SubstanceToken[] {
  const tokens: SubstanceToken[] = [];
  const plain = (from: number, to: number): void => {
    let start = from;
    if (row) {
      for (let i = from; i < to; i++) {
        if (text[i] !== '|' || text[i - 1] === '\\') continue;
        quotedTokens(text.slice(start, i), tokens);
        tokens.push(['p']);
        start = i + 1;
      }
    }
    quotedTokens(text.slice(start, to), tokens);
  };
  let from = 0;
  for (const span of spanRanges(text)) {
    plain(from, span.at);
    tokens.push(['c', flatBody(span.body)]);
    from = span.end;
  }
  plain(from, text.length);
  return tokens;
}

/** Straight double quotes paired left to right; an unpaired last one is ordinary text. */
function quotedTokens(piece: string, tokens: SubstanceToken[]): void {
  const quotes: number[] = [];
  for (let i = 0; i < piece.length; i++) if (piece[i] === '"') quotes.push(i);
  let from = 0;
  for (let k = 0; k + 1 < quotes.length; k += 2) {
    const [opening, closing] = [quotes[k], quotes[k + 1]];
    if (opening === undefined || closing === undefined) break;
    wordTokens(piece.slice(from, opening), tokens);
    tokens.push(['q', flatBody(piece.slice(opening + 1, closing))]);
    from = closing + 1;
  }
  wordTokens(piece.slice(from), tokens);
}

const OPENERS = '([';
const CLOSERS = '.,;:!?)]';
const SENTENCE_ONLY = /^[.,;:!?]+$/;
const PLAIN_WORD = /^[\p{L}'-]+$/u;

function wordTokens(piece: string, tokens: SubstanceToken[]): void {
  for (const word of piece.split(/\s+/)) {
    if (!word) continue;
    const token = wordToken(word);
    if (token) tokens.push(token);
  }
}

/**
 * One word: brackets and sentence punctuation trimmed from its edges, then paired emphasis, then the edges again. A
 * plain word (letters, inner apostrophes and hyphens) is lower-cased; any other keeps its case. A word the passes empty
 * is dropped only when it was sentence punctuation, so `[]` stays.
 */
function wordToken(word: string): SubstanceToken | null {
  let a = 0;
  let b = word.length;
  const edges = (): void => {
    while (a < b && OPENERS.includes(word.charAt(a))) a++;
    while (b > a && CLOSERS.includes(word.charAt(b - 1))) b--;
  };
  edges();
  for (const mark of '*_') {
    let head = 0;
    while (a + head < b && word[a + head] === mark) head++;
    let tail = 0;
    while (b - tail > a && word[b - 1 - tail] === mark) tail++;
    const k = Math.min(head, tail);
    if (k > 0 && b - a > 2 * k) { a += k; b -= k; }
  }
  edges();
  const rest = word.slice(a, b);
  if (!rest) return SENTENCE_ONLY.test(word) ? null : ['w', word];
  const plainWord = PLAIN_WORD.test(rest) && /^\p{L}/u.test(rest) && /\p{L}$/u.test(rest);
  return ['w', plainWord ? rest.toLowerCase() : rest];
}

/** 16 hex of the sorted string messages of the plain-object probe problems; '' when there are none. */
function probeHash(probes: unknown): string {
  const list: readonly unknown[] = Array.isArray(probes) ? probes : [];
  const messages = list.flatMap((p) => (isPlain(p) && typeof p.message === 'string' ? [p.message] : []));
  return messages.length ? sha256(messages.sort().join('\n')).slice(0, 16) : '';
}

/** One source of skills and the skills it provides. */
export interface SkillSource {
  source: string;
  skills: string[];
}

/** Which configured skills are not installed, grouped by the source that provides them. */
export function missingSkills(sources: readonly { source: string; skills: readonly string[] }[], present: Iterable<string>): SkillSource[] {
  const have = new Set(present);
  return sources
    .map((s) => ({ source: s.source, skills: s.skills.filter((n) => !have.has(n)) }))
    .filter((s) => s.skills.length);
}

const SAFE_SOURCE = /^[A-Za-z0-9._@:/-]+$/;
const SAFE_SKILL = /^[A-Za-z0-9._-]+$/;

/** The shell command that installs skills into the project, where every harness and teammate finds them. */
export function installCommand(installer: string, source: string, skills: readonly string[]): string {
  if (!SAFE_SOURCE.test(source)) throw new Error(`Unsafe skill source: ${source}`);
  for (const s of skills) if (!SAFE_SKILL.test(s)) throw new Error(`Unsafe skill name: ${s}`);
  return `${installer} ${source} --skill ${skills.join(' ')} -a claude-code --copy -y`;
}
