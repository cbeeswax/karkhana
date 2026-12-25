// Part of factory/lib/core.mts, split by area: the gate area, whose index.mts lists its public names. Callers import from core.mts, not from here.
//
// Test strength (#674): an agent can be given only as much work as the project's checks can verify. rateTestStrength
// reads what the factory already records (the recent gate records' per-check figures, checkStats) and the config, and
// rates the checks strong, fair or weak with the reasons. Advisory only: the rating goes into the spec, builder and
// approver briefs and status, and no approval rule, route or stop reads it, so no kernel module imports this one.
import { journeyGlobs } from '../paths.mts';
import { isPlain } from '../values.mts';
import { TOO_SLOW_CHECK_MS } from './rating.mts';
import type { TestStrength } from '../types.mts';

/** How many jobs' gate records the rating reads: the most recently updated this many jobs that have one. */
export const RECENT_GATE_JOBS = 20;

/** The reasons a rating gives, each a fixed sentence. The first three make it weak, the rest fair. */
export const STRENGTH_REASONS = {
  none: 'No check is configured and no gate has recorded one, so nothing verifies a change.',
  flaky: 'A check failed and passed on the same commit in a recent gate, so its result cannot be trusted.',
  unreadable: 'A check failed in a recent gate without naming a test, a value or a file and line.',
  unrecorded: 'No gate has recorded a check yet, so how the checks behave is unknown.',
  unrated: 'No recent check run carries a rating, so the checks\' speed and failures are unknown.',
  tooSlow: 'A check takes over ten minutes, too slow to run each round.',
  noJourneys: 'No journey tests are listed, so no end-to-end test holds the behaviour fixed.',
  mutationOff: 'The mutation check is off, so nothing shows the tests catch a wrong change.',
} as const;

/** `v` when it is a finite number, else 0: a figure that cannot be read counts as nothing. */
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** `job.updatedAt` when it is a string, else '' (sorts as oldest). */
const updatedAt = (job: Record<string, unknown>): string => (typeof job.updatedAt === 'string' ? job.updatedAt : '');

/**
 * The jobs whose gate records the rating reads: those with a `lastGate` object, the most recently updated first (by
 * `updatedAt`, ISO time; a job without one sorts last, in input order), at most `limit`.
 * Requires: `jobs` is anything (a list of job.json values to be useful); `limit` a whole number at or above 0.
 * Ensures: every job returned is an object with a `lastGate` object; the list is a new array no longer than `limit`;
 * anything but an array gives [].
 * Throws: never.
 */
export function recentGateJobs(jobs: unknown, limit: number = RECENT_GATE_JOBS): Record<string, unknown>[] {
  const list: readonly unknown[] = Array.isArray(jobs) ? jobs : [];
  const gated = list.filter((j): j is Record<string, unknown> => isPlain(j) && isPlain(j.lastGate));
  const sorted = gated.map((job, i) => ({ job, i })).sort((a, b) => {
    const x = updatedAt(a.job);
    const y = updatedAt(b.job);
    return x === y ? a.i - b.i : x > y ? -1 : 1;
  });
  return sorted.slice(0, Math.max(0, Math.floor(count(limit)))).map((e) => e.job);
}

/**
 * Rates how far the project's checks can verify a job, from `stats` (checkStats over recentGateJobs) and `cfg` (the
 * project's config). Weak reasons, each of which makes it `weak`: no check configured (`checks` empty) and none
 * recorded; a recorded check was flaky; a recorded failure was rated unreadable. Fair reasons, each of which makes it
 * at most `fair`: checks configured but none recorded yet; no recorded run carries a rating; a check's median time is
 * over TOO_SLOW_CHECK_MS (ten minutes), too slow to run each round; `journeyTests` lists no pattern; `mutation.mode` is
 * not `flag` or `block`. `strong` when no reason holds. Each reason is a STRENGTH_REASONS sentence, given once, weak
 * ones first, in that order.
 * Requires: `stats` is anything (checkStats' list to be useful); `cfg` is anything (a Config to be useful).
 * Ensures: `level` is `weak` when a weak reason holds, else `fair` when any reason holds, else `strong` with no
 * reasons. A stats entry without a string `cmd` is skipped, a figure that is not a finite number counts as 0, and a
 * config key that cannot be read counts as not set: missing data becomes a reason, never an error.
 * Throws: never.
 */
export function rateTestStrength(stats: unknown, cfg: unknown): TestStrength {
  const list: readonly unknown[] = Array.isArray(stats) ? stats : [];
  const recorded = list.filter((s): s is Record<string, unknown> => isPlain(s) && typeof s.cmd === 'string');
  const config = isPlain(cfg) ? cfg : {};
  const configured = Array.isArray(config.checks) && config.checks.length > 0;
  const mutation = isPlain(config.mutation) ? config.mutation.mode : null;
  const weak: string[] = [];
  const fair: string[] = [];
  if (!recorded.length) (configured ? fair : weak).push(configured ? STRENGTH_REASONS.unrecorded : STRENGTH_REASONS.none);
  if (recorded.some((s) => count(s.flaky) > 0)) weak.push(STRENGTH_REASONS.flaky);
  if (recorded.some((s) => count(s.unreadable) > 0)) weak.push(STRENGTH_REASONS.unreadable);
  if (recorded.length && recorded.every((s) => count(s.unrated) >= count(s.runs))) fair.push(STRENGTH_REASONS.unrated);
  if (recorded.some((s) => count(s.medianMs) > TOO_SLOW_CHECK_MS)) fair.push(STRENGTH_REASONS.tooSlow);
  if (!journeyGlobs(config).length) fair.push(STRENGTH_REASONS.noJourneys);
  if (mutation !== 'flag' && mutation !== 'block') fair.push(STRENGTH_REASONS.mutationOff);
  const level = weak.length ? 'weak' : fair.length ? 'fair' : 'strong';
  return { level, reasons: [...weak, ...fair] };
}
