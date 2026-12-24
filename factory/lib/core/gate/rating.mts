// Part of factory/lib/core.mts, split by area: the gate area, whose index.mts lists its public names. Callers import from core.mts, not from here.
//
// Check rating (#658): an agent can use a check only when it is fast enough to run many times and its failure says
// what went wrong. rateCheck reads one check's run and says both; the gate keeps the rating in its record, shows it
// only where it is a problem, and stats sums it per check command. A rating never blocks and never decides a merge,
// so no kernel module imports this one: the gate command passes rateCheck in as a function.
import { LINE_BREAKERS } from '../base.mts';
import { summarizeTestOutput } from '../test-output.mts';
import { medianOf } from '../spend/shared.mts';
import { isPlain } from '../values.mts';
import { checkPace, formatDuration } from './checks.mts';
import type { CheckRating } from '../types.mts';

/** A run that took at most this long is fast enough for an agent to run many times in one job: one minute. */
export const FAST_CHECK_MS = 60_000;
/** A run that took more than this is too slow to run more than once in a job: ten minutes. Between the two it is slow. */
export const TOO_SLOW_CHECK_MS = 600_000;
/** How much of a check's output the failure reading scans: its first and last this many characters. */
const SCAN_EDGE = 100_000;
/** How much of one output line the failure reading scans. */
const SCAN_LINE = 1_000;

// Every pattern below is a fixed run of literals and bounded classes, tried on one line of at most SCAN_LINE
// characters, so a scan is linear in the output's length whatever the output holds.
/** Words that show an expected value, and words that show what came instead, as test runners print them. */
const EXPECTED = /\b(?:expected|want)\b/i;
const ACTUAL = /\b(?:actual|received|got|instead|but was)\b/i;
/** An assertion that says what it expected and what it got on one line (chai, jest, Python, Rust). */
const COMPARES = /\bto (?:equal|be|deep|have|include|contain|match|throw)\b/i;
const PY_ASSERT = /AssertionError/;
const PY_COMPARE = /\s(?:!=|==)\s/;
const RUST_LEFT = /^\s*left\s*[:=]/i;
const RUST_RIGHT = /^\s*right\s*[:=]/i;
/** A file name with an extension followed by a line number: `a.js:12`, `a.py", line 12`, `a.cs(12,5)`. */
const LOCATIONS = [/\.[a-z][a-z0-9]{0,5}:\d/i, /\.[a-z][a-z0-9]{0,5}", line \d/i, /\.[a-z][a-z0-9]{0,5}\(\d{1,9},\d/i];

/** The lines of `out` the failure reading scans: at most SCAN_EDGE characters from each end, each line cut to SCAN_LINE. */
function scannedLines(out: unknown): string[] {
  if (typeof out !== 'string') return [];
  const text = out.length > 2 * SCAN_EDGE ? `${out.slice(0, SCAN_EDGE)}\n${out.slice(out.length - SCAN_EDGE)}` : out;
  return text.replace(/\x1b\[[0-9;]{0,20}m/g, '').split(/\r?\n/).map((l) => l.slice(0, SCAN_LINE));
}

/** Does any per-test result in `perTest` (readTestResults' shape) say a test failed? */
function perTestFailed(perTest: unknown): boolean {
  if (!isPlain(perTest) || !Array.isArray(perTest.tests)) return false;
  const tests: readonly unknown[] = perTest.tests;
  return tests.some((t) => isPlain(t) && t.status === 'fail' && typeof t.name === 'string');
}

/** What a failed run's output shows: its failing tests, an expected and an actual value, a file and line, or none of them. */
function failureReading(out: unknown, perTest: unknown): NonNullable<CheckRating['failure']> {
  if (perTestFailed(perTest) || (summarizeTestOutput(out)?.failing?.length ?? 0) > 0) return 'tests';
  const lines = scannedLines(out);
  let expected = false;
  let actual = false;
  let left = false;
  let right = false;
  for (const line of lines) {
    const e = EXPECTED.test(line);
    if ((e && COMPARES.test(line)) || (PY_ASSERT.test(line) && PY_COMPARE.test(line))) return 'values';
    expected ||= e;
    actual ||= ACTUAL.test(line);
    left ||= RUST_LEFT.test(line);
    right ||= RUST_RIGHT.test(line);
  }
  if ((expected && actual) || (left && right)) return 'values';
  return lines.some((line) => LOCATIONS.some((p) => p.test(line))) ? 'location' : 'unreadable';
}

/** The speed band of a run's time `ms`: null when it is not a finite number of milliseconds at or above 0. */
function speedBand(ms: unknown): CheckRating['speed'] {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  return ms <= FAST_CHECK_MS ? 'fast' : ms <= TOO_SLOW_CHECK_MS ? 'slow' : 'too-slow';
}

/**
 * Rates one check's run (`{ cmd, pass, code, ms, out, perTest? }`, as the gate keeps it) for an agent.
 * `speed`: `fast` for `ms` up to FAST_CHECK_MS (one minute), `slow` up to TOO_SLOW_CHECK_MS (ten minutes), `too-slow`
 * above, null when `ms` cannot be read. `failure`: null unless `pass` is false; then `tests` when it names failing tests
 * (a node --test summary with their names, or per-test results with a failed test), else `values` when its output shows
 * an expected and an actual value (expected/actual, received, got/want, `expected ... to equal`, Python's
 * `AssertionError: a != b`, Rust's left/right), else `location` when it names a file and line (`a.js:12`,
 * `a.py", line 12`, `a.cs(12,5)`), else `unreadable`. Only the first and last 100,000 characters of the output are
 * read, each line cut to 1,000, and every pattern is linear-time. Whether a check runs in one step is not rated: a run
 * cannot show it. Never throws: an input that is not an object rates as `{ speed: null, failure: null }`.
 */
export function rateCheck(run: unknown): CheckRating {
  if (!isPlain(run)) return { speed: null, failure: null };
  return { speed: speedBand(run.ms), failure: run.pass === false ? failureReading(run.out, run.perTest) : null };
}

/** A rating as a record holds it, or null when there is none or it cannot be read (a record from before #658). */
export function readRating(v: unknown): CheckRating | null {
  if (!isPlain(v)) return null;
  const speed = v.speed === 'fast' || v.speed === 'slow' || v.speed === 'too-slow' ? v.speed : null;
  const failure = v.failure === 'tests' || v.failure === 'values' || v.failure === 'location' || v.failure === 'unreadable' ? v.failure : null;
  return { speed, failure };
}

/** What is wrong with one rated check for an agent, as short phrases: a slow band unless `paced`, an unreadable failure. */
function problems(rating: CheckRating, ms: unknown, paced: boolean): string[] {
  const took = formatDuration(ms);
  const out: string[] = [];
  if (!paced && rating.speed === 'slow') out.push(`took ${took}, over ${formatDuration(FAST_CHECK_MS)}: slow, an agent cannot run it many times`);
  if (!paced && rating.speed === 'too-slow') out.push(`took ${took}, over ${formatDuration(TOO_SLOW_CHECK_MS)}: too slow to run more than once`);
  if (rating.failure === 'unreadable') out.push('failed without naming a failing test, an expected and an actual value, or a file and line: its failure is unreadable');
  return out;
}

const nameOf = (r: Record<string, unknown>, cmd: string): string => `\`${cmd.replace(LINE_BREAKERS, ' ')}\`${r.set === 'job' ? " (this job's config)" : ''}`;

/**
 * The `## Check rating` section of a gate file: one line per problem of each check run in `results` (rateCheck of each;
 * a check with a usable `baselineMs` gets no speed line, as `## Check timing` already judges its time), in input order.
 * Information only. '' when there is no problem or `results` is not an array; never throws.
 */
export function renderCheckRating(results: unknown): string {
  if (!Array.isArray(results)) return '';
  const list: readonly unknown[] = results;
  const lines: string[] = [];
  for (const r of list) {
    if (!isPlain(r) || typeof r.cmd !== 'string') continue;
    const { state } = checkPace(r);
    for (const p of problems(rateCheck(r), r.ms, state === 'slow' || state === 'within')) lines.push(`- ${nameOf(r, r.cmd)} ${p}.`);
  }
  if (!lines.length) return '';
  return ['## Check rating', '', 'Not blocking. An agent can use a check only when it is fast enough to run many times and its failure says what went wrong.', '', ...lines].join('\n');
}

/** The gate's draft with the `## Check rating` section of `results` added last (renderCheckRating), or unchanged when it has none. */
export function withCheckRating<D extends { readonly sections: readonly string[] }>(draft: D, results: unknown): D {
  const section = renderCheckRating(results);
  return section ? { ...draft, sections: [...draft.sections, section] } : draft;
}

/**
 * The `checks:` line of status for a job: each check of its last gate record (`checks`) whose rating is a problem (a
 * slow band without a baseline, an unreadable failure), or null when none is. A check without a rating (a record from
 * before #658) reads as no rating. Never throws.
 */
export function ratingLine(checks: unknown): string | null {
  if (!Array.isArray(checks)) return null;
  const list: readonly unknown[] = checks;
  const parts: string[] = [];
  for (const c of list) {
    if (!isPlain(c) || typeof c.cmd !== 'string') continue;
    const rating = readRating(c.rating);
    if (!rating) continue;
    const found = problems(rating, c.ms, typeof c.baselineMs === 'number');
    if (found.length) parts.push(`${nameOf(c, c.cmd)} ${found.join('; ')}`);
  }
  return parts.length ? `checks: ${parts.join('. ')}` : null;
}

/** One check command's figures across jobs (checkStats). */
export interface CheckStat {
  cmd: string;
  runs: number;
  medianMs: number | null;
  failures: number;
  unreadable: number;
  flaky: number;
  unrated: number;
}

/**
 * Per check command, over each job's last gate record (`lastGate.checks` and `lastGate.flaky`): how many runs it
 * holds, their median time, how many failed, how many failures were rated unreadable, how many times it was flaky, and
 * how many runs carry no rating (records from before #658, which count in runs and failures but never as unreadable).
 * Sorted by command. Never throws: a job or record that cannot be read adds nothing.
 */
export function checkStats(jobs: unknown): CheckStat[] {
  const by = new Map<string, CheckStat & { times: number[] }>();
  const stat = (cmd: string) => {
    const s = by.get(cmd) ?? { cmd, runs: 0, medianMs: null, failures: 0, unreadable: 0, flaky: 0, unrated: 0, times: [] };
    by.set(cmd, s);
    return s;
  };
  const list: readonly unknown[] = Array.isArray(jobs) ? jobs : [];
  for (const job of list) {
    const gate = isPlain(job) ? job.lastGate : null;
    if (!isPlain(gate)) continue;
    const checks: readonly unknown[] = Array.isArray(gate.checks) ? gate.checks : [];
    for (const c of checks) {
      if (!isPlain(c) || typeof c.cmd !== 'string') continue;
      const s = stat(c.cmd);
      s.runs += 1;
      if (typeof c.ms === 'number' && Number.isFinite(c.ms) && c.ms >= 0) s.times.push(c.ms);
      if (c.pass === false) s.failures += 1;
      const rating = readRating(c.rating);
      if (!rating) s.unrated += 1;
      else if (rating.failure === 'unreadable') s.unreadable += 1;
    }
    const flaky: readonly unknown[] = Array.isArray(gate.flaky) ? gate.flaky : [];
    for (const f of flaky) if (isPlain(f) && typeof f.cmd === 'string') stat(f.cmd).flaky += 1;
  }
  return [...by.values()].sort((a, b) => (a.cmd < b.cmd ? -1 : a.cmd > b.cmd ? 1 : 0)).map(({ times, ...s }) => ({ ...s, medianMs: medianOf(times) }));
}
