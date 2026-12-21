// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { LINE_BREAKERS } from './base.mts';
import {
  DEFAULT_CONFIG,
  RISKS,
  SURFACES,
  TYPES,
  mergeConfig,
} from './config.mts';
import {
  charterGlobs,
  isPlain,
  matchesAny,
  slopValue,
} from './paths.mts';
import {
  readable,
  sampled,
} from './review.mjs';
import {
  OPTIONAL_COUNTS,
  decideLoopStall,
  filled,
  fullPassingRun,
  renderLoopStall,
  sha256,
  summarizeTestOutput,
} from './gate.mjs';
import { own } from './spend.mjs';
import {
  CRITERION_ITEM,
  INDENTED,
  fenced,
} from './text.mjs';
import {
  RUN_HEADING,
  SPEC_HEADING,
  headingText,
  spanRanges,
  specSections,
  tokens,
} from './spec-checks.mjs';
import { at } from './context.mjs';
import { autoAnswerHeld } from './grill.mjs';
import { resultsSetting } from './results.mjs';

// The keys a check may have: name and cmd always, baselineMs and results when set.
const CHECK_KEYS = Object.freeze(['name', 'cmd', 'baselineMs', 'results']);

/** What a job's own branch config adds at the gate: `checks` and `slop` only, on top of main's, so a job cannot lower its own bar. raw: the parsed file, or null. mainChecks: main's resolved checks. Any other shape is an `error`; never throws. */
export function jobRules(mainCfg, raw, mainChecks) {
  const none = { checks: [], slop: null, error: null };
  const invalid = (error) => ({ ...none, error });
  if (raw === null || raw === undefined) return none;
  if (!isPlain(raw)) return invalid('the file is not a JSON object');
  const checks = [];
  if (Object.hasOwn(raw, 'checks')) {
    if (!Array.isArray(raw.checks)) return invalid('checks must be an array');
    const mains = Array.isArray(mainChecks) ? mainChecks : [];
    const seen = new Set(mains.map((c) => c?.cmd));
    // An entry equal to one of main's is main's own, which a branch carries in its copy of the file: main's value
    // governs it, so a baselineMs that main shows as ignored does not fail every job's own rules.
    const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
    const mainsOwn = (c) => isPlain(c) && mains.some((m) => isPlain(m) && same(m, c));
    for (const [i, c] of raw.checks.entries()) {
      if (mainsOwn(c)) continue;
      if (!isPlain(c) || !['name', 'cmd'].every((k) => Object.hasOwn(c, k)) || Object.keys(c).some((k) => !CHECK_KEYS.includes(k))) return invalid(`checks[${i}] must have the keys name and cmd, and may have baselineMs and results`);
      for (const key of ['name', 'cmd']) if (typeof c[key] !== 'string' || !c[key].trim()) return invalid(`checks[${i}].${key} must be a non-blank string`);
      const timed = Object.hasOwn(c, 'baselineMs');
      if (timed && !(Number.isSafeInteger(c.baselineMs) && c.baselineMs > 0)) return invalid(`checks[${i}].baselineMs must be a whole number of milliseconds above 0`);
      const reports = Object.hasOwn(c, 'results') ? resultsSetting(c.results) : null;
      if (reports?.error) return invalid(`checks[${i}].results: ${reports.error}`);
      if (!seen.has(c.cmd)) checks.push({ name: c.name, cmd: c.cmd, ...(timed && { baselineMs: c.baselineMs }), ...(reports && { results: c.results }) });
      seen.add(c.cmd);
    }
    markReplacements(checks, raw.checks, mainChecks);
  }
  let slop = null;
  if (Object.hasOwn(raw, 'slop')) {
    if (!isPlain(raw.slop)) return invalid('slop must be an object');
    for (const [key, v] of Object.entries(raw.slop)) {
      if (!Object.hasOwn(DEFAULT_CONFIG.slop, key)) return invalid(`slop.${key} is not a slop setting`);
      if (!slopValue(key, v)) return invalid(`slop.${key} has a value it cannot take`);
    }
    const merged = mergeConfig(mainCfg.slop, raw.slop);
    if (JSON.stringify(merged) !== JSON.stringify(mainCfg.slop)) slop = merged;
  }
  return { checks, slop, error: null };
}

/**
 * Marks each branch check that is a replacement with `replaces: { name, cmd }` (main's check): the only branch check
 * with that name, exactly one of main's checks has it, and no branch check keeps that main check's cmd. Names are
 * keyed in a Map, so `constructor` or `__proto__` count like any other name.
 */
function markReplacements(checks, branchChecks, mainChecks) {
  // name -> the one entry with it, or null when two or more have it.
  const byName = (list) => {
    const m = new Map();
    for (const c of list) m.set(c.name, m.has(c.name) ? null : c);
    return m;
  };
  const main = byName(Array.isArray(mainChecks) ? mainChecks.filter(isPlain) : []);
  const branch = byName(branchChecks);
  const branchCmds = new Set(branchChecks.map((c) => c.cmd));
  for (const c of checks) {
    const m = main.get(c.name);
    if (m && branch.get(c.name) && !branchCmds.has(m.cmd)) c.replaces = { name: m.name, cmd: m.cmd };
  }
}

export const cleanText = (v) => (typeof v === 'string' ? v.replace(LINE_BREAKERS, ' ') : '?');
// `, <n> skipped` and `, <n> todo` (and cancelled) for each optional count above 0, as a check line prints them.
export const optionalCounts = (s) => OPTIONAL_COUNTS.filter((k) => s[k] > 0).map((k) => `, ${s[k]} ${k}`).join('');

/**
 * Whether main's check is skipped because its replacement ran instead: `replaced-failed` (the replacement failed,
 * so the gate fails anyway), `replaced-proven` (it passed with a full passing node --test summary), else
 * `replacement-unproven` and main's check runs too. input: `{ main, job, result }`. Never throws.
 */
export function decideReplacement(input) {
  const { main, job, result } = isPlain(input) ? input : {};
  const readable = isPlain(main) && isPlain(job) && typeof main.cmd === 'string' && typeof job.cmd === 'string';
  const r = readable && isPlain(result) ? result : {};
  const s = r.pass === true ? summarizeTestOutput(r.out) : null;
  const by = `this job's config replaced it with \`${cleanText(isPlain(job) ? job.cmd : undefined)}\`, which`;
  let d;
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
export function skippedCheckRows(skipped) {
  if (!Array.isArray(skipped)) return [];
  return skipped.map((e) => {
    const s = isPlain(e) ? e : {};
    return `| \`${cleanText(s.cmd)}\` | skipped: replaced by \`${cleanText(s.replacedBy)}\` | - |`;
  });
}

/** Main's rules and the job's, each `{ scanBlocking, checksPass, error }`: the gate passes only when neither set fails. */
export function combineRuleSets({ main, job }) {
  const fails = (set) => Boolean(set) && (Boolean(set.scanBlocking) || set.checksPass === false || Boolean(set.error));
  const failed = [['main', main], ['job', job]].filter(([, set]) => fails(set)).map(([name]) => name);
  return { pass: failed.length === 0, failed };
}

/** The job's own findings that main's scan did not already report: whole-finding equality, `own`'s order kept. */
export function jobOnlyFindings(main, own) {
  const reported = new Set(main.map((f) => JSON.stringify(f)));
  return own.filter((f) => !reported.has(JSON.stringify(f)));
}

/**
 * Is this job in the fast lane: no design stage unless a design trigger adds one (planJob), one reviewer (code), and no
 * spec check unless planJob's front-page rule adds one? A bug that recurred (decideRecurrence) also gets the design stage.
 * Decided from type, risk, pain and surfaces, and at the gate also from the changed paths (`files`): each must be
 * trivial, that is under fastLane.paths, outside fastLane.exclude, approval.escalatePaths and the charter, and of no
 * surface but docs. Never throws; anything it cannot read keeps the job out of the lane.
 */
export function decideFastLane(input, cfg = DEFAULT_CONFIG) {
  try {
    const lane = isPlain(cfg) ? cfg.fastLane : undefined;
    const escalate = isPlain(cfg) && isPlain(cfg.approval) ? cfg.approval.escalatePaths : undefined;
    const lists = isPlain(lane) && [lane.types, lane.paths, lane.exclude, escalate].every(Array.isArray);
    if (!lists || !lane.types.length) return { lane: false, rule: 'off' };
    if (!isPlain(input)) return { lane: false, rule: 'invalid' };
    const { type = 'feature', risk, pain = 'low', surfaces = [], files } = input;
    const badSurfaces = !Array.isArray(surfaces) || surfaces.some((x) => typeof x !== 'string');
    if (badSurfaces || (files !== undefined && !Array.isArray(files))) return { lane: false, rule: 'invalid' };
    const strings = (list) => list.filter((g) => typeof g === 'string');
    if (!strings(lane.types).includes(type)) return { lane: false, rule: 'type' };
    if (risk !== 'low') return { lane: false, rule: 'risk' };
    if (pain !== 'low') return { lane: false, rule: 'pain' };
    if (surfaces.some((x) => x !== 'docs')) return { lane: false, rule: 'surface' };
    if (files === undefined) return { lane: true, rule: 'fast-lane' };
    const prose = strings(lane.paths);
    const excluded = [...strings(lane.exclude), ...strings(escalate), ...charterGlobs(cfg)];
    const trivial = (p) => matchesAny(p, prose, { ignoreCase: true }) && !matchesAny(p, excluded, { ignoreCase: true })
      && surfacesFromPaths([p], cfg).every((d) => d.surface === 'docs');
    const seen = new Set();
    const paths = [];
    for (const p of files) {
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
export const BUILTIN_REVIEWERS = Object.freeze(['code', 'qa', 'security', 'privacy', 'ux', 'ui', 'doubt', 'architecture', 'performance', 'simplification']);
// The one agent every custom reviewer runs as; it reads the reviewer's rules from customReviewerPath(name).
export const CUSTOM_REVIEWER_AGENT = 'factory-reviewer-custom';
const CUSTOM_NAME_MAX = 40;
const CUSTOM_KEYS = ['always', 'minRisk', 'surfaces', 'types'];

/** The agent a reviewer runs as: its own for a built-in reviewer, CUSTOM_REVIEWER_AGENT for any other name. */
export const reviewerAgent = (name) => (BUILTIN_REVIEWERS.includes(name) ? `factory-reviewer-${name}` : CUSTOM_REVIEWER_AGENT);

/** Where a custom reviewer's rules live, relative to the repository root. The installer never writes factory/custom/. */
export const customReviewerPath = (name) => `factory/custom/reviewers/${name}.md`;

/** Is a name one a custom reviewer may have: lower-case words joined by single hyphens, at most CUSTOM_NAME_MAX characters, and no built-in reviewer's name? */
export function customReviewerName(name) {
  return typeof name === 'string' && name.length <= CUSTOM_NAME_MAX && /^[a-z]/.test(name) && name.split('-').every((part) => /^[a-z0-9]+$/.test(part)) && !BUILTIN_REVIEWERS.includes(name) && name !== 'custom';
}

/** What is wrong with one custom reviewer's trigger, as sentences; [] when it is well formed. */
function customTriggerProblems(name, t) {
  const at = `routing.custom.${name}`;
  if (!isPlain(t)) return [`${at} must be an object with always, minRisk, surfaces or types.`];
  const problems = Object.keys(t).filter((k) => !CUSTOM_KEYS.includes(k)).map((k) => `${at}.${k} is not a trigger: use always, minRisk, surfaces or types.`);
  if (t.always !== undefined && typeof t.always !== 'boolean') problems.push(`${at}.always must be true or false.`);
  if (t.minRisk !== undefined && !RISKS.includes(t.minRisk)) problems.push(`${at}.minRisk must be one of: ${RISKS.join(', ')}.`);
  for (const [key, known] of [['surfaces', SURFACES], ['types', TYPES]]) {
    if (t[key] === undefined) continue;
    if (!Array.isArray(t[key]) || !t[key].every((v) => known.includes(v))) problems.push(`${at}.${key} must be a list of: ${known.join(', ')}.`);
  }
  if (!problems.length && t.always !== true && t.minRisk === undefined && !t.surfaces?.length && !t.types?.length) problems.push(`${at} has no trigger, so it would never run: set always, minRisk, surfaces or types.`);
  return problems;
}

/**
 * What is wrong with routing.custom (#483), as sentences; [] when it is absent or well formed. Each key is a custom
 * reviewer's name (customReviewerName) and each value its trigger: always (true), minRisk (a risk), surfaces and types
 * (lists). Pure; never throws.
 */
export function customReviewerProblems(cfg) {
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
export function customReviewers(cfg) {
  const custom = isPlain(cfg) && isPlain(cfg.routing) && isPlain(cfg.routing.custom) ? cfg.routing.custom : {};
  return Object.entries(custom).filter(([name, t]) => customReviewerName(name) && !customTriggerProblems(name, t).length);
}

/** Does a custom reviewer's trigger fire for a job: always, a risk at least minRisk, one of its surfaces, or its type? */
function customTriggered(t, { risk, surfaces, type }) {
  return t.always === true
    || (t.minRisk !== undefined && RISKS.indexOf(risk) >= RISKS.indexOf(t.minRisk))
    || (t.surfaces ?? []).some((s) => surfaces.includes(s))
    || (t.types ?? []).includes(type);
}

// ---------------------------------------------------------------- reviewer yield (#485)

const YIELD_KEYS = ['minRuns', 'maxFailRate', 'maxRisk', 'auditRate', 'keep'];

/**
 * Each reviewer's record on this project (#485): how many verdicts it gave (runs) and how many were fail, over every
 * round of every job, from job.verdicts. Under the review contract a fail means a blocker or major finding, so fails
 * are what the reviewer caught. { name: { runs, fails } }, names in first-seen order. Never throws; junk is skipped.
 */
export function reviewerYield(jobs) {
  const out = {};
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const rounds = isPlain(job) && isPlain(job.verdicts) ? Object.values(job.verdicts) : [];
    for (const round of rounds) {
      if (!isPlain(round)) continue;
      for (const [name, v] of Object.entries(round)) {
        if (!isPlain(v) || typeof v.verdict !== 'string') continue;
        out[name] ??= { runs: 0, fails: 0 };
        out[name].runs++;
        if (v.verdict === 'fail') out[name].fails++;
      }
    }
  }
  return out;
}

/** What is wrong with routing.yield, as sentences; [] when it is null (off) or well formed. Pure; never throws. */
export function yieldConfigProblems(cfg) {
  try {
    const y = isPlain(cfg) && isPlain(cfg.routing) ? cfg.routing.yield : undefined;
    if (y === undefined || y === null) return [];
    if (!isPlain(y)) return ['routing.yield must be null (off) or an object with minRuns, maxFailRate, maxRisk, auditRate and keep.'];
    const problems = Object.keys(y).filter((k) => !YIELD_KEYS.includes(k)).map((k) => `routing.yield.${k} is not a setting: use ${YIELD_KEYS.join(', ')}.`);
    if (!Number.isInteger(y.minRuns) || y.minRuns < 1) problems.push('routing.yield.minRuns must be a whole number of at least 1.');
    for (const key of ['maxFailRate', 'auditRate']) if (typeof y[key] !== 'number' || !(y[key] >= 0 && y[key] <= 1)) problems.push(`routing.yield.${key} must be a number from 0 to 1.`);
    if (!RISKS.includes(y.maxRisk)) problems.push(`routing.yield.maxRisk must be one of: ${RISKS.join(', ')}.`);
    if (!Array.isArray(y.keep) || !y.keep.every((n) => typeof n === 'string')) problems.push('routing.yield.keep must be a list of reviewer names.');
    return problems;
  } catch {
    return ['routing.yield could not be read.'];
  }
}

/**
 * Which of a job's reviewers to skip because they have caught almost nothing on this project (#485): a built-in reviewer
 * not in yield.keep, on a job at or below yield.maxRisk, with at least yield.minRuns runs here (reviewerYield of `jobs`)
 * and a fail rate at or below yield.maxFailRate. A sampled share of jobs (yield.auditRate, by job id and reviewer) keeps
 * it anyway, so its record stays current and it comes back once it fails more. Custom reviewers are never skipped, and
 * at least one reviewer always stays. { skipped: [{ name, runs, fails }], audited: [names] }, in the reviewers' order;
 * nothing skipped when routing.yield is null or faulty. Pure; never throws.
 */
export function decideYieldSkips({ id, risk, reviewers }, jobs, cfg = DEFAULT_CONFIG) {
  const none = { skipped: [], audited: [] };
  try {
    const y = isPlain(cfg?.routing) ? cfg.routing.yield : null;
    if (!isPlain(y) || yieldConfigProblems(cfg).length || !Array.isArray(reviewers)) return none;
    if (RISKS.indexOf(risk) < 0 || RISKS.indexOf(risk) > RISKS.indexOf(y.maxRisk)) return none;
    const record = reviewerYield(jobs);
    const skipped = [];
    const audited = [];
    for (const r of reviewers) {
      const name = r?.name;
      const seen = typeof name === 'string' && Object.hasOwn(record, name) ? record[name] : null;
      if (!seen || !BUILTIN_REVIEWERS.includes(name) || y.keep.includes(name)) continue;
      if (seen.runs < y.minRuns || seen.fails / seen.runs > y.maxFailRate) continue;
      if (sampled(`${id}:${name}`, y.auditRate)) { audited.push(name); continue; }
      skipped.push({ name, runs: seen.runs, fails: seen.fails });
    }
    // Never every reviewer: the first one stays.
    if (skipped.length && skipped.length === reviewers.length) skipped.shift();
    return { skipped, audited };
  } catch {
    return none;
  }
}

/**
 * Which reviewers a job gets, and on which model. Decided once, at intake (or when a pre-scoped ticket's child is
 * created), from type, risk, pain and surfaces; a fast-lane job (decideFastLane) gets only code. The custom reviewers of
 * routing.custom (customReviewers) whose trigger fires follow the built-in ones, in the config's order (#483).
 */
export function route({ risk, surfaces = [], type = 'feature', pain = 'low' }, cfg = DEFAULT_CONFIG) {
  const model = cfg.models.reviewer[risk] || cfg.models.reviewer.medium;
  if (decideFastLane({ type, risk, pain, surfaces }, cfg).lane) return [{ name: 'code', model }];
  const r = cfg.routing;
  const playbook = (cfg.playbooks && cfg.playbooks[type]) || {};
  const names = [...(playbook.always || r.always)];
  const riskAtLeast = RISKS.indexOf(risk) >= RISKS.indexOf(r.security.minRisk);
  if (riskAtLeast || surfaces.some((s) => r.security.surfaces.includes(s))) names.push('security');
  if (surfaces.some((s) => r.privacy.surfaces.includes(s))) names.push('privacy');
  if (surfaces.some((s) => r.ui.surfaces.includes(s))) names.push(...r.ui.reviewers);
  if (RISKS.indexOf(risk) >= RISKS.indexOf(r.doubt.minRisk)) names.push('doubt');
  const a = r.architecture;
  if (RISKS.indexOf(risk) >= RISKS.indexOf(a.minRisk) || pain === a.pain || a.types.includes(type)) names.push('architecture');
  if (surfaces.some((s) => r.performance.surfaces.includes(s))) names.push('performance');
  for (const [name, t] of customReviewers(cfg)) if (customTriggered(t, { risk, surfaces, type })) names.push(name);
  return [...new Set(names)].map((name) => ({ name, model }));
}

/** Undo git's quoting of a path column ("src/\303\251.css" under core.quotePath): escapes and octal UTF-8 bytes. */
export function unquoteGitPath(col) {
  if (col.length < 2 || !col.startsWith('"') || !col.endsWith('"')) return col;
  const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
  const encoder = new TextEncoder();
  const bytes = [];
  for (const [, esc, ch] of col.slice(1, -1).matchAll(/\\([0-7]{1,3}|.)|(.)/gsu)) {
    if (ch !== undefined) bytes.push(...encoder.encode(ch));
    else if (/^[0-7]/.test(esc)) bytes.push(parseInt(esc, 8) & 0xff);
    else bytes.push(...(Object.hasOwn(ESCAPES, esc) ? [ESCAPES[esc]] : encoder.encode(`\\${esc}`)));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Every path in `git diff --name-status` output (a rename gives the old path and the new), first-seen order, once each. */
export function changedPaths(nameStatus) {
  if (typeof nameStatus !== 'string') return [];
  const paths = nameStatus.split('\n').flatMap((row) => row.replace(/\r$/, '').split('\t').slice(1)).map(unquoteGitPath);
  return [...new Set(paths.filter(Boolean))];
}

/** The surfaces the changed paths touch (cfg.surfacePaths, case ignored), in SURFACES order, each with the paths that matched it. */
export function surfacesFromPaths(files, cfg = DEFAULT_CONFIG) {
  const sp = cfg?.surfacePaths;
  if (!Array.isArray(files) || !isPlain(sp)) return [];
  const paths = [...new Set(files.filter((f) => typeof f === 'string' && f))];
  return SURFACES.flatMap((surface) => {
    const globs = Object.hasOwn(sp, surface) && Array.isArray(sp[surface]) ? sp[surface].filter((g) => typeof g === 'string') : [];
    const hit = paths.filter((p) => matchesAny(p, globs, { ignoreCase: true }));
    return hit.length ? [{ surface, paths: hit }] : [];
  });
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
export function decideReroute({ job, files, lines } = {}, cfg = DEFAULT_CONFIG) {
  const surfaces = Array.isArray(job?.surfaces) ? [...job.surfaces] : [];
  const reviewers = Array.isArray(job?.reviewers) ? [...job.reviewers] : [];
  const cls = { type: job?.type, risk: job?.risk, pain: job?.pain };
  const inLane = decideFastLane({ ...cls, surfaces }, cfg).lane;
  const found = surfacesFromPaths(files, cfg);
  const atGate = inLane && Array.isArray(files) ? decideFastLane({ ...cls, surfaces, files }, cfg) : null;
  const touched = atGate?.rule === 'path' ? [...found.filter((d) => d.surface !== 'logic'), { surface: 'logic', paths: atGate.paths }] : found;
  const addedSurfaces = touched.filter((d) => !surfaces.includes(d.surface)).map(({ surface, paths }) => ({ name: surface, paths }));
  const routeWith = (extra) => route({ ...cls, surfaces: [...surfaces, ...extra] }, cfg);
  const has = new Set([...routeWith([]), ...reviewers].map((r) => r?.name).filter((n) => typeof n === 'string'));
  const bySurface = !addedSurfaces.length ? [] : routeWith(addedSurfaces.map((s) => s.name)).filter((r) => !has.has(r.name)).map(({ name, model }) => {
    const because = addedSurfaces.filter((s) => routeWith([s.name]).some((r) => r.name === name)).map((s) => s.name);
    return { name, model, because: because.length ? because : addedSurfaces.map((s) => s.name) };
  });
  const after = [...surfaces, ...addedSurfaces.map((s) => s.name)];
  const leftLane = inLane && !decideFastLane({ ...cls, surfaces: after }, cfg).lane;
  const size = sizeReason(lines, cfg, (!inLane || leftLane) && !has.has('simplification'));
  const models = cfg.models.reviewer;
  const model = Object.hasOwn(models, cls.risk) && typeof models[cls.risk] === 'string' ? models[cls.risk] : models.medium;
  const addedReviewers = size ? [...bySurface, { name: 'simplification', model, because: ['size'] }] : bySurface;
  const all = [...reviewers, ...addedReviewers.map((r) => ({ name: r.name, model: r.model }))];
  const listed = redesignSurfaces(cfg);
  const redesign = addedSurfaces.filter((s) => listed.has(s.name)).map(({ name, paths }) => ({ name, paths: [...paths] }));
  const stored = job?.plan?.stages;
  const at = addedReviewers.length && Array.isArray(stored) ? stored.findIndex((s) => typeof s === 'string' && s.startsWith('review (')) : -1;
  const names = all.map((r) => r?.name).filter((n) => typeof n === 'string');
  const reviewed = at < 0 ? null : stored.map((s, i) => (i === at ? `review (${names.join(', ')})` : s));
  const stages = redesign.length && Array.isArray(stored) ? returnStages(reviewed || stored, cfg) : reviewed;
  const added = {
    surfaces: addedSurfaces, reviewers: addedReviewers, leftLane, ...(size && { size }),
    ...(redesign.length && { redesign: { rule: 'surprise-surface', surfaces: redesign } }),
  };
  return { surfaces: after, reviewers: all, stages, added };
}

/** The surfaces in routing.redesign.surfaces that are SURFACES names, compared exactly; empty for any other shape. */
function redesignSurfaces(cfg) {
  const section = isPlain(cfg.routing) && isPlain(cfg.routing.redesign) ? cfg.routing.redesign.surfaces : undefined;
  return new Set(Array.isArray(section) ? section.filter((s) => typeof s === 'string' && SURFACES.includes(s)) : []);
}

/** A copy of a plan's stages with the ones a return to design runs before the rebuild, each added only when absent and its anchor is there. */
function returnStages(stages, cfg) {
  const out = [...stages];
  const insert = (stage, anchor, offset) => {
    const i = out.indexOf(anchor);
    if (!out.includes(stage) && i >= 0) out.splice(i + offset, 0, stage);
  };
  insert('design', 'spec', 0);
  if (cfg.specReview) insert('spec check', 'spec', 1);
  insert('human plan review', 'build', 0);
  return out;
}

/** The size reason of decideReroute: { lines, minLines } when `eligible` and the count reaches routing.simplification.minLines, else null. */
function sizeReason(lines, cfg, eligible) {
  const section = cfg.routing.simplification;
  const minLines = isPlain(section) ? section.minLines : undefined;
  const count = (n) => Number.isSafeInteger(n) && n >= 0;
  return eligible && count(lines) && count(minLines) && lines >= minLines ? { lines, minLines } : null;
}

/**
 * The body of a gate file's "## Re-route" section: what decideReroute added and why (a surface, or the diff's size), whether the job left the fast lane, and whether it was sent back to design. Paths have LINE_BREAKERS replaced with a space.
 */
export function renderReroute(added) {
  const surfaces = added?.surfaces || [];
  const size = isPlain(added?.size) ? added.size : null;
  if (!surfaces.length && !size) return 'Nothing added: the diff touches no surface this job lacks.';
  const paths = (p) => {
    const clean = p.map((x) => String(x).replace(LINE_BREAKERS, ' '));
    return clean.length > 5 ? `${clean.slice(0, 5).join(', ')}, and ${clean.length - 5} more` : clean.join(', ');
  };
  const logic = added.leftLane === true ? surfaces.find((s) => s.name === 'logic') : undefined;
  const lane = logic ? [`The job leaves the fast lane: ${paths(logic.paths)} are not trivial docs.`] : [];
  const reviewers = (added.reviewers || []).filter((r) => !size || r.name !== 'simplification');
  const from = surfaces.map((s) => s.name).join(', ');
  const why = !surfaces.length ? []
    : reviewers.length ? reviewers.map((r) => `Reviewer added: ${r.name}, because of ${r.because.join(', ')}.`)
      : [size ? `No reviewer is routed from ${from}.` : `No reviewer added: no reviewer is routed from ${from}.`];
  const bySize = size ? [`Reviewer added: simplification, because the diff has ${size.lines} changed lines (at least routing.simplification.minLines, ${size.minLines}).`] : [];
  const returned = isPlain(added.redesign) && Array.isArray(added.redesign.surfaces)
    ? added.redesign.surfaces.filter((s) => isPlain(s) && typeof s.name === 'string' && Array.isArray(s.paths)) : [];
  const back = returned.length ? [`Sent back to design: the plan did not cover ${returned.map((s) => `${s.name} (${paths(s.paths.filter((p) => typeof p === 'string'))})`).join(', ')}.`
    + ' The design, the spec and a human plan review come before the job builds again; the code built so far stays on the branch.'] : [];
  return [...surfaces.map((s) => `Surface added: ${s.name} (${paths(s.paths)}).`), ...lane, ...why, ...bySize, ...back].join('\n');
}

/**
 * Do the config and the job's rating ask for a human to approve the plan before any code is written? planJob also asks
 * for one when a design trigger fires, unless planReview is 'never'. It also adds one for an escalated recurrence
 * (decideRecurrence), whatever planReview says.
 */
export function needsPlanReview({ risk, pain }, cfg = DEFAULT_CONFIG) {
  if (cfg.planReview === 'always') return true;
  if (cfg.planReview === 'never') return false;
  return pain === 'high' || risk === 'high';
}

/**
 * Is a human plan review still ahead of this job: its plan (from intake or a pre-scoped ticket) has one, or the gate's return to design set one (job.planReview), or the config now asks for one, and nobody has approved the plan yet? A later config change can add a plan review but never cancel a planned one.
 */
export function planReviewAhead(job, cfg = DEFAULT_CONFIG) {
  return (job.planReview || needsPlanReview(job, cfg)) && !job.planApproved;
}

const BEFORE_CODE = 'because a human reviews the plan before the job builds';
/**
 * What the factory says about the protected-path reasons it did not hold for (afterGrill's `waived`): `comment` (public
 * issue) gives only their count, since a reason quotes grill text that can hold a local path; `report` (console) and
 * `feedback` (the local feedback file the spec writer folds into the spec) list them. All empty when nothing was waived.
 */
export function waivedNote(waived, grillFile, feedbackFile) {
  if (!waived?.length) return { comment: '', report: '', feedback: '' };
  const list = waived.map((h) => `- ${h}`).join('\n');
  return {
    comment: `\n${waived.length} protected-path reason(s) were not held, ${BEFORE_CODE}. They are listed in ${grillFile} and ${feedbackFile}.`,
    report: `\nNot held for these, ${BEFORE_CODE}:\n${list}`,
    feedback: `\n\nThese recommendations name protected paths. The factory did not hold for them, ${BEFORE_CODE}:\n${list}`
      + '\n\nName each change to these paths in the spec\'s "Decisions that are hard to reverse" table.',
  };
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
export function afterGrill(job, result, cfg = DEFAULT_CONFIG, grill = null, probes = [], files = null, spec = null, open = []) {
  const probed = result === 'clear' && probes?.length > 0;
  if (result === 'clear' && !probed) return planReviewAhead(job, cfg) ? { stage: 'needs-human', waitingFor: 'plan' } : { stage: 'build' };
  const round = job.specRound || 1;
  const repeated = result !== 'clear' && Array.isArray(open) ? open.filter(filled) : [];
  const record = { round, checked: specHash(spec), substance: specSubstance(spec), failure: probeHash(probes), repeated };
  // The stall brake comes before every other stop, so a round that repeats the last one is never auto-answered.
  const { stall, rules } = decideLoopStall(job.specSignatures, record);
  if (stall) return { stage: 'needs-human', waitingFor: 'answers', stall: { rules, reason: renderLoopStall('spec', record, job.specSignatures.at(-1), rules, [`grill-${round}.md`]) }, record };
  // Gaps the builder can close while building cost no spec round (#399): the job goes on as a clear spec would, and
  // job.mjs hands the gaps to the builder in builder-gaps.md.
  if (result === 'revise' && builderClosable(job, cfg, grill, files)) {
    return { ...(planReviewAhead(job, cfg) ? { stage: 'needs-human', waitingFor: 'plan' } : { stage: 'build' }), builderGaps: true, record };
  }
  const exhausted = result !== 'ask';
  if (exhausted && round < cfg.maxSpecRounds) return { stage: 'spec', specRound: round + 1, record };
  if (probed) return { stage: 'needs-human', waitingFor: 'answers', exhausted: true, held: probes.map((p) => p.message), record };
  const stop = { stage: 'needs-human', waitingFor: 'answers', ...(exhausted ? { exhausted: true } : {}), record };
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
export function builderClosable(job, cfg = DEFAULT_CONFIG, grill = null, files = null) {
  try {
    const items = Array.isArray(grill?.items) ? grill.items : [];
    if (!items.length || !items.every((it) => it?.section === 'gap' && it.builderCanClose === true && it.needsHuman === false)) return false;
    // autoAnswerHeld with an unspent budget of one: only the reasons that are about the items and the job remain.
    const { held } = autoAnswerHeld({ ...job, history: [] }, { ...cfg, maxAutoAnswers: 1 }, grill, files);
    return held.length === 0;
  } catch {
    return false;
  }
}

/** 16 hex of spec.md with what an editor may change unseen removed: a leading BOM, CR line ends, trailing spaces and blank lines. null without a spec. */
function specHash(spec) {
  if (typeof spec !== 'string') return null;
  const lines = spec.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd());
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
export function specSubstance(spec) {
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
function sortedBy(list, jsonOf) {
  return list.map((item) => [jsonOf(item), item]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, item]) => item);
}

const ORDER_FREE_KEYS = ['acceptance criteria', 'boundary probes', 'decisions that are hard to reverse']
  .map((title) => JSON.stringify(['##', title.split(' ').map((w) => ['w', w])]));
const SUBSTANCE_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]*)?/;
const TABLE_ROW = /^[ \t]*\|/;
const SUBSTANCE_SEPARATOR = /^[ \t]*\|[-|: \t]*$/;
const TITLE_MARKUP = /^ {0,3}#{1,6}/;
const indentOf = (line) => /^[ \t]*/.exec(line)[0].length;

/**
 * The spec's sections, each `{ key, json, content }`, read by rows L1 to L8 of the contract: content is the section's
 * blocks in order, or its sorted groups in the three order-free sections. null when two section keys are equal.
 */
function substanceSections(text) {
  const sections = [];
  let section = null;
  let parentTokens = [];
  let open = null; // the paragraph or item block a plain line appends to
  let fence = null;
  let last = null; // the section's last block, which an indented line after blank lines may continue
  let blank = false;
  let before = ''; // what the line before was read as, for table separators and table groups
  let beforeThat = '';
  const add = (block) => {
    if (!section) sections.push(section = { key: ['#0'], json: '["#0"]', blocks: [] });
    section.blocks.push(block);
    return (last = block);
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
      const key = heading[1] === '##' ? ['##', tokens] : ['###', parentTokens, tokens];
      if (heading[1] === '##') parentTokens = tokens;
      sections.push(section = { key, json: JSON.stringify(key), blocks: [] });
      open = null;
      last = null;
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
    } else if (blank && INDENTED.test(line) && (last?.type === 'item' || last?.type === 'criterion')) {
      last.lines.push(line);
      open = last;
    } else {
      open = add({ type: 'paragraph', lines: [line], indent: indentOf(line) });
    }
    if (!inFence) fence = null;
    blank = !inFence && line === '';
    [beforeThat, before] = [before, kind];
  }
  if (new Set(sections.map((s) => s.json)).size < sections.length) return null;
  return sections.map((s) => ({ key: s.key, json: s.json, content: ORDER_FREE_KEYS.includes(s.json) ? substanceGroups(s.blocks) : s.blocks.map(substanceBlock) }));
}

/**
 * The groups of an order-free section, sorted: an indented block joins the last group, and a column-0 row directly after
 * a row or separator of a table group joins it; anything else starts a group. A table keeps its first row first.
 */
function substanceGroups(blocks) {
  const groups = [];
  for (const block of blocks) {
    const group = groups.at(-1);
    if (group && (block.indent > 0 || (block.type === 'row' && group.table && block.afterRow))) group.blocks.push(block);
    else groups.push({ table: block.type === 'row', blocks: [block] });
  }
  const json = (v) => JSON.stringify(v);
  return sortedBy(groups.map(({ table, blocks: list }) => {
    const read = list.map(substanceBlock);
    return ['g', ...(table ? [read[0], ...sortedBy(read.slice(1), json)] : read)];
  }), json);
}

/** A block as the hash reads it: `['f', ...lines]` for a fence, else `['t', ...tokens]` of its text without its markup. */
function substanceBlock(block) {
  if (block.type === 'fence') return ['f', ...block.lines];
  const [first, ...rest] = block.lines;
  return ['t', ...substanceTokens([withoutMarkup(block.type, first), ...rest].join('\n'), block.type === 'row')];
}

const DASHES = String.fromCharCode(0x2013, 0x2014);

/** A block's first line without the markup its kind has: a list marker and checkbox, a criterion's id, a `#` run, a row's outer pipes. */
function withoutMarkup(type, line) {
  if (type === 'item') return line.replace(SUBSTANCE_ITEM, '');
  if (type === 'title') return line.replace(TITLE_MARKUP, '');
  if (type === 'row') {
    const inner = line.trim().slice(1);
    return inner.endsWith('|') && inner.at(-2) !== '\\' ? inner.slice(0, -1) : inner;
  }
  if (type !== 'criterion') return line;
  // The id's own markup, by an index walk: its closing bold, one separator before a space, the bold after that, the gaps.
  const rest = line.slice(CRITERION_ITEM.exec(line)[0].length);
  const gap = (at) => { while (rest[at] === ' ' || rest[at] === '\t') at++; return at; };
  const ends = (at) => at >= rest.length || rest[at] === ' ' || rest[at] === '\t';
  let i = gap(rest.startsWith('**') ? 2 : 0);
  if (i < rest.length && `:.-${DASHES}`.includes(rest[i]) && (ends(i + 1) || rest[i + 1] === '*')) {
    i++;
    if (rest.startsWith('**', i) && ends(i + 2)) i += 2;
  }
  return rest.slice(gap(i));
}

/** A code span's or quoted string's body: each line break and the indent after it read as one space. */
const flatBody = (body) => body.replace(/\n[ \t]*/g, ' ');

/** The tokens of a block's text: code spans, cell boundaries (`row` only), quoted strings, then words. */
function substanceTokens(text, row) {
  const tokens = [];
  const plain = (from, to) => {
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
function quotedTokens(piece, tokens) {
  const quotes = [];
  for (let i = 0; i < piece.length; i++) if (piece[i] === '"') quotes.push(i);
  let from = 0;
  for (let k = 0; k + 1 < quotes.length; k += 2) {
    wordTokens(piece.slice(from, quotes[k]), tokens);
    tokens.push(['q', flatBody(piece.slice(quotes[k] + 1, quotes[k + 1]))]);
    from = quotes[k + 1] + 1;
  }
  wordTokens(piece.slice(from), tokens);
}

const OPENERS = '([';
const CLOSERS = '.,;:!?)]';
const SENTENCE_ONLY = /^[.,;:!?]+$/;
const PLAIN_WORD = /^[\p{L}'-]+$/u;

function wordTokens(piece, tokens) {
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
function wordToken(word) {
  let a = 0;
  let b = word.length;
  const edges = () => {
    while (a < b && OPENERS.includes(word[a])) a++;
    while (b > a && CLOSERS.includes(word[b - 1])) b--;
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
function probeHash(probes) {
  const messages = (Array.isArray(probes) ? probes : []).filter((p) => isPlain(p) && typeof p.message === 'string').map((p) => p.message);
  return messages.length ? sha256(messages.sort().join('\n')).slice(0, 16) : '';
}

/** Which configured skills are not installed, grouped by the source that provides them. */
export function missingSkills(sources, present) {
  const have = new Set(present);
  return sources
    .map((s) => ({ source: s.source, skills: s.skills.filter((n) => !have.has(n)) }))
    .filter((s) => s.skills.length);
}

const SAFE_SOURCE = /^[A-Za-z0-9._@:/-]+$/;
const SAFE_SKILL = /^[A-Za-z0-9._-]+$/;

/** The shell command that installs skills into the project, where every harness and teammate finds them. */
export function installCommand(installer, source, skills) {
  if (!SAFE_SOURCE.test(source)) throw new Error(`Unsafe skill source: ${source}`);
  for (const s of skills) if (!SAFE_SKILL.test(s)) throw new Error(`Unsafe skill name: ${s}`);
  return `${installer} ${source} --skill ${skills.join(' ')} -a claude-code --copy -y`;
}

