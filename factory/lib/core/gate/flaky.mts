// Part of factory/lib/core.mts, split by area: the gate area, whose index.mts lists its public names. Callers import from core.mts, not from here.
//
// Flaky checks (#649): a check that both failed and passed on the same commit hides a flaky test. The gate names it
// under `## Flaky checks` and keeps the list in its record; approval then sends the job to a human. The gate's own
// pass or fail does not change.
import { LINE_BREAKERS } from '../base.mts';
import { summarizeTestOutput } from '../test-output.mts';
import { isPlain } from '../values.mts';

/** How many failing test names a record or the gate file keeps, and how long each may be: as renderCheck shows them. */
const MAX_NAMES = 20;
const MAX_NAME_LENGTH = 200;

const FULL_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** A check that both failed and passed on the gated commit: its command, its set, and the failed run's failing tests (null when they could not be read). */
export interface FlakyCheck {
  cmd: string;
  set: string;
  failing: string[] | null;
}

/** What flakyChecks reads: the gated commit, this run's results, the job's earlier gate records and the builder's checks.mjs record. */
export interface FlakyInput {
  head?: unknown;
  results?: unknown;
  gates?: unknown;
  builderRun?: unknown;
}

/** A list of failing test names as the record keeps them: at most MAX_NAMES strings, each cut to MAX_NAME_LENGTH with an ellipsis, line breaks made spaces. */
function capped(list: readonly unknown[]): string[] {
  return list.filter((n): n is string => typeof n === 'string').slice(0, MAX_NAMES).map((n) => {
    const name = n.replace(LINE_BREAKERS, ' ');
    return name.length > MAX_NAME_LENGTH ? `${name.slice(0, MAX_NAME_LENGTH - 1)}…` : name;
  });
}

/**
 * The failing test names in a failed check's output, as the gate record keeps them (capped like renderCheck), or null
 * when the output holds no node --test summary whose failing names can be read, or names none. Never throws.
 */
export function failingNames(out: unknown): string[] | null {
  const s = summarizeTestOutput(out);
  return s?.failing?.length ? capped(s.failing) : null;
}

/** What is known of one check on the gated commit. */
interface Seen {
  cmd: string;
  set: string;
  failed: boolean;
  passed: boolean;
  failing: string[] | null;
}

const listOf = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
const setOf = (v: unknown): string => (typeof v === 'string' && v !== '' ? v : 'main');
const namesOf = (v: unknown): string[] | null => (Array.isArray(v) && v.length ? capped(v) : null);

/**
 * Each check (by `cmd` and `set`) that has both a failing and a passing run on the commit `head` (a full hash), in the
 * order the checks were first seen: this run's `results` first, then the earlier runs. The earlier runs are `gates`,
 * the job's earlier gate records (each `{ head, checks: [{ cmd, set, pass, failing? }], flaky? }`; only one naming
 * `head` counts, and its `flaky` entries count as both a fail and a pass), and `builderRun`, the builder's
 * `node factory/bin/checks.mjs` record (`{ head, clean, results: [{ cmd, pass, code, out }] }`), counted only when it
 * names `head` and says `clean: true`; it names no set, so its runs count for this command in every set seen, or in
 * `main`. A result of this run marked `reused: true` is the builder's run itself, so the builder's record of that
 * command is not counted again. `failing` comes from the failed run's output, or from the record's `failing` list.
 * Never throws: an unreadable input counts as no run.
 */
export function flakyChecks({ head, results, gates, builderRun }: FlakyInput = {}): FlakyCheck[] {
  if (typeof head !== 'string' || !FULL_SHA.test(head)) return [];
  const seen = new Map<string, Seen>();
  const note = (cmd: string, set: string, outcome: 'fail' | 'pass' | 'both', failing: string[] | null): void => {
    const key = `${set}\u0000${cmd}`;
    const s = seen.get(key) ?? { cmd, set, failed: false, passed: false, failing: null };
    if (outcome !== 'pass') {
      s.failed = true;
      s.failing ??= failing;
    }
    if (outcome !== 'fail') s.passed = true;
    seen.set(key, s);
  };
  const reused = new Set<string>();
  for (const r of listOf(results)) {
    if (!isPlain(r) || typeof r.cmd !== 'string') continue;
    if (r.reused === true) reused.add(r.cmd);
    if (r.pass === true) note(r.cmd, setOf(r.set), 'pass', null);
    else if (r.pass === false) note(r.cmd, setOf(r.set), 'fail', failingNames(r.out));
  }
  for (const g of listOf(gates)) {
    if (!isPlain(g) || g.head !== head) continue;
    for (const c of listOf(g.checks)) {
      if (!isPlain(c) || typeof c.cmd !== 'string') continue;
      if (c.pass === true) note(c.cmd, setOf(c.set), 'pass', null);
      else if (c.pass === false) note(c.cmd, setOf(c.set), 'fail', namesOf(c.failing));
    }
    for (const f of listOf(g.flaky)) {
      if (isPlain(f) && typeof f.cmd === 'string') note(f.cmd, setOf(f.set), 'both', namesOf(f.failing));
    }
  }
  if (isPlain(builderRun) && builderRun.head === head && builderRun.clean === true) {
    for (const r of listOf(builderRun.results)) {
      if (!isPlain(r) || typeof r.cmd !== 'string' || reused.has(r.cmd)) continue;
      const outcome = r.pass === true && r.code === 0 ? 'pass' : r.pass === false ? 'fail' : null;
      if (outcome === null) continue;
      const { cmd } = r;
      const sets = [...new Set([...seen.values()].filter((s) => s.cmd === cmd).map((s) => s.set))];
      for (const set of sets.length ? sets : ['main']) note(cmd, set, outcome, outcome === 'fail' ? failingNames(r.out) : null);
    }
  }
  return [...seen.values()].filter((s) => s.failed && s.passed).map(({ cmd, set, failing }) => ({ cmd, set, failing }));
}

/**
 * The `## Flaky checks` section of a gate file: each check of `flaky` (the gate record's list) with its failing tests,
 * and, when `trackerOff` is true, one line saying no ticket is filed for them (#658); '' when the list is empty or not
 * a list. Never throws.
 */
export function renderFlaky(flaky: unknown, trackerOff: unknown = false): string {
  const lines: string[] = [];
  for (const f of listOf(flaky)) {
    if (!isPlain(f) || typeof f.cmd !== 'string') continue;
    const name = `\`${f.cmd.replace(LINE_BREAKERS, ' ')}\`${f.set === 'job' ? " (this job's config)" : ''}`;
    const names = namesOf(f.failing);
    if (!names) lines.push(`- ${name}: the failing tests of its failed run could not be read.`);
    else lines.push(`- ${name}. Failing tests in its failed run:`, ...names.map((n) => `  - ${n}`));
  }
  if (!lines.length) return '';
  return [
    '## Flaky checks',
    '',
    'Each check below both failed and passed on the gated commit, so a test in it is flaky. This does not change the gate\'s result; a person approves the merge.',
    '',
    ...lines,
    ...(trackerOff === true ? ['', 'No tracker is configured, so no ticket is filed for a flaky check.'] : []),
  ].join('\n');
}
