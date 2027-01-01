// Part of factory/lib/core.mts, split by area: the gate area, whose index.mts lists its public names. Callers import from core.mts, not from here.
//
// Fast checks (#718): a project may mark some of its `checks` with `"fast": true`. The builder runs that set after each
// task (`node factory/bin/checks.mjs --fast`); the gate still runs every check. A check marked fast whose run took more
// than `fastCheckMs` is named, by checks.mjs and in the gate file, with its measured time, so the project takes the mark
// off or makes the check quicker. That is a flag only: it never changes whether a check or the gate passed, so no kernel
// module imports this one.
import { LINE_BREAKERS } from '../base.mts';
import { isPlain } from '../values.mts';
import { FAST_CHECK_MS } from './rating.mts';

/** The largest `fastCheckMs` a config may set: one hour. */
export const MAX_FAST_CHECK_MS = 3_600_000;

/** One check marked fast whose run took more than the limit: its name (null when it has none), command, time, the limit and the line that says so. */
export interface SlowFastCheck {
  name: string | null;
  cmd: string;
  ms: number;
  limitMs: number;
  line: string;
}

/** What decideSlowFastChecks gives: the limit it used, and each run of a check marked fast that went over it, in input order. */
export interface SlowFastChecks {
  limitMs: number;
  slow: SlowFastCheck[];
}

/** Is `v` a `fastCheckMs` a config may set: a whole number of milliseconds from 1 to MAX_FAST_CHECK_MS? */
const isLimit = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= MAX_FAST_CHECK_MS;

/** Is `entry` a `checks` entry marked fast: an object with a text `cmd` and `fast` exactly true? */
const isFast = (entry: unknown): boolean => isPlain(entry) && entry.fast === true && typeof entry.cmd === 'string' && entry.cmd.trim() !== '';

/**
 * The checks marked fast, in their order.
 * Requires: checks is a list of `checks` entries (text or objects, as a config or resolveChecks holds them).
 * Ensures: exactly the entries that are objects with a non-blank text `cmd` and `fast: true`, the same objects, in order;
 * text entries and entries with any other `fast` are left out; never throws.
 */
export function fastChecks<T>(checks: readonly T[]): T[] {
  return checks.filter(isFast);
}

/**
 * The time a check marked fast may take, in milliseconds.
 * Requires: cfg is any value (a config, or anything else).
 * Ensures: cfg.fastCheckMs when it is a whole number from 1 to MAX_FAST_CHECK_MS, else FAST_CHECK_MS (60,000); never throws.
 */
export function fastCheckLimit(cfg: unknown): number {
  const v = isPlain(cfg) ? cfg.fastCheckMs : undefined;
  return isLimit(v) ? v : FAST_CHECK_MS;
}

/**
 * What is wrong with a config's fast checks settings, one sentence each.
 * Requires: cfg is any value (the merged config).
 * Ensures: a problem for a `fastCheckMs` that is set and is not a whole number from 1 to MAX_FAST_CHECK_MS, and one for
 * each object entry of `checks` whose `fast` is set and is not true or false; [] otherwise, and when cfg or `checks`
 * cannot be read as such; never throws.
 */
export function fastChecksConfigProblems(cfg: unknown): string[] {
  if (!isPlain(cfg)) return [];
  const problems: string[] = [];
  const limit = cfg.fastCheckMs;
  if (limit !== undefined && !isLimit(limit)) problems.push(`fastCheckMs must be a whole number of milliseconds from 1 to ${MAX_FAST_CHECK_MS} (it is ${shown(limit)}).`);
  const checks: readonly unknown[] = Array.isArray(cfg.checks) ? cfg.checks : [];
  checks.forEach((c, i) => {
    if (isPlain(c) && c.fast !== undefined && typeof c.fast !== 'boolean') problems.push(`checks[${i}].fast must be true or false (it is ${shown(c.fast)}).`);
  });
  return problems;
}

/** A value as a problem line shows it: its JSON on one line, or its type when it has none. */
function shown(v: unknown): string {
  let text: string | undefined;
  try { text = JSON.stringify(v); } catch { text = undefined; }
  return (text ?? typeof v).replace(LINE_BREAKERS, ' ').slice(0, 80);
}

/** A time as a slow-fast-check line shows it: milliseconds under a second, else whole seconds. */
const seconds = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${Math.round(ms / 1000)} s`);

/** A check's name or command as a line shows it, in backticks, on one line. */
const label = (text: string): string => `\`${text.replace(LINE_BREAKERS, ' ').replace(/`/g, "'")}\``;

/**
 * Each run of a check marked fast that took more than the limit.
 * Requires: results is a list of check runs (`{ name?, cmd, set?, ms, pass }`, as runChecks gives them or the gate keeps
 * them); cfg is the config whose `checks` marks which are fast and whose `fastCheckMs` is the limit (main's at the gate).
 * Ensures: `limitMs` is fastCheckLimit(cfg); `slow` holds, in input order, each run whose `cmd` is the `cmd` of an entry
 * of cfg.checks marked fast, whose set is not `job` (a branch's own check), and whose `ms` is a finite number above the
 * limit (exactly at the limit is not over it). A run's pass or failure does not matter, and nothing here changes it. Each
 * line reads "`<name>` is marked fast and took 95 s (limit 60 s). Take `fast` off it or make it quicker."; never throws.
 */
export function decideSlowFastChecks(results: unknown, cfg: unknown): SlowFastChecks {
  const limitMs = fastCheckLimit(cfg);
  const checks: readonly unknown[] = isPlain(cfg) && Array.isArray(cfg.checks) ? cfg.checks : [];
  const fast = new Set(fastChecks(checks).map((c) => (isPlain(c) ? c.cmd : undefined)));
  const runs: readonly unknown[] = Array.isArray(results) ? results : [];
  const slow: SlowFastCheck[] = [];
  for (const r of runs) {
    if (!isPlain(r) || typeof r.cmd !== 'string' || r.set === 'job' || !fast.has(r.cmd)) continue;
    const { ms } = r;
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= limitMs) continue;
    const name = typeof r.name === 'string' && r.name.trim() !== '' ? r.name : null;
    let took = seconds(ms);
    let limit = seconds(limitMs);
    if (took === limit) [took, limit] = [`${Math.round(ms)} ms`, `${limitMs} ms`];
    const line = `${label(name ?? r.cmd)} is marked fast and took ${took} (limit ${limit}). Take \`fast\` off it or make it quicker.`;
    slow.push({ name, cmd: r.cmd, ms, limitMs, line });
  }
  return { limitMs, slow };
}

/**
 * The `## Fast checks` section of a gate file.
 * Requires: decision is what decideSlowFastChecks gave.
 * Ensures: '' when no check marked fast went over the limit; otherwise the heading, a line saying it does not block, and
 * one `- ` line per slow run, in order; never throws.
 */
export function renderSlowFastChecks(decision: SlowFastChecks): string {
  if (!decision.slow.length) return '';
  return ['## Fast checks', '', 'Not blocking. The builder runs the checks marked fast after each task, so each should stay under `fastCheckMs`.', '', ...decision.slow.map((s) => `- ${s.line}`)].join('\n');
}

/**
 * The gate's draft with the `## Fast checks` section of `decision` added last.
 * Requires: draft has its sections as a list; decision is what decideSlowFastChecks gave.
 * Ensures: the draft unchanged when renderSlowFastChecks gives ''; otherwise a copy with that section appended; never
 * changes whether the gate passes.
 */
export function withSlowFastChecks<D extends { readonly sections: readonly string[] }>(draft: D, decision: SlowFastChecks): D {
  const section = renderSlowFastChecks(decision);
  return section ? { ...draft, sections: [...draft.sections, section] } : draft;
}
