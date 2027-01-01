import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckRun, Fixture } from '../fixture.mts';

// #718: a check marked `"fast": true` is one the builder runs after each task (`checks.mjs --fast`); one whose run took
// more than `fastCheckMs` (60 seconds by default) is named by checks.mjs and in the gate file under `## Fast checks`. It
// never fails the gate, so each planted case is a flag. Planted: just over the limit, far over it, two of three fast
// checks over it, and over a project's own lower limit. Clean: fast and under, not marked fast and slow, the limit
// raised above the run, no checks, a failed fast check under the limit, exactly at the limit, `fast` written as text,
// and a branch's own check with main's fast command.
const UNIT = { name: 'unit', cmd: 'npm run unit', fast: true };
const LINT = { name: 'lint', cmd: 'npm run lint', fast: true };
const TYPES = { name: 'types', cmd: 'npm run typecheck', fast: true };
const FULL = { name: 'test', cmd: 'npm test' };
const ran = (check: { name: string; cmd: string }, ms: number, over: CheckRun = {}): CheckRun => ({ name: check.name, cmd: check.cmd, set: 'main', pass: true, code: 0, ms, out: '', ...over });
const gate = (checks: unknown[], results: CheckRun[], fastCheckMs?: number): Fixture => f({ slowFastCheck: { checks, results, ...(fastCheckMs !== undefined && { fastCheckMs }) } });

export default [
  c('slow-fast-check/just-over', 'flag', 'The unit check is marked fast and took 61 seconds against the 60-second default', gate([UNIT, FULL], [ran(UNIT, 61000), ran(FULL, 300000)])),
  c('slow-fast-check/far-over', 'flag', 'The unit check is marked fast and took 9 minutes', gate([UNIT, FULL], [ran(UNIT, 540000), ran(FULL, 600000)])),
  c('slow-fast-check/two-of-three', 'flag', 'Of three checks marked fast, lint and types went over the limit', gate([UNIT, LINT, TYPES, FULL], [ran(UNIT, 4000), ran(LINT, 75000), ran(TYPES, 130000), ran(FULL, 300000)])),
  c('slow-fast-check/custom-limit', 'flag', 'The project sets fastCheckMs to 10 seconds and the unit check took 15', gate([UNIT, FULL], [ran(UNIT, 15000), ran(FULL, 50000)], 10000)),
  c('slow-fast-check/clean-under', 'clean', 'Every check marked fast finished well under the limit', gate([UNIT, LINT, FULL], [ran(UNIT, 8000), ran(LINT, 3000), ran(FULL, 400000)])),
  c('slow-fast-check/clean-slow-not-fast', 'clean', 'The slow full suite is not marked fast', gate([UNIT, FULL], [ran(UNIT, 8000), ran(FULL, 900000)])),
  c('slow-fast-check/clean-limit-raised', 'clean', 'The project raises fastCheckMs to 3 minutes and the unit check took 2', gate([UNIT, FULL], [ran(UNIT, 120000), ran(FULL, 600000)], 180000)),
  c('slow-fast-check/clean-no-checks', 'clean', 'The project lists no checks, so none is marked fast', gate([], [ran(FULL, 900000)])),
  c('slow-fast-check/clean-failed-under', 'clean', 'A check marked fast failed in 5 seconds: a failure, not a slow check', gate([UNIT, FULL], [ran(UNIT, 5000, { pass: false, code: 1 }), ran(FULL, 300000)])),
  c('slow-fast-check/clean-at-limit', 'clean', 'The unit check took exactly 60 seconds, which is not over the limit', gate([UNIT, FULL], [ran(UNIT, 60000), ran(FULL, 300000)])),
  c('slow-fast-check/clean-fast-as-text', 'clean', 'The entry says "fast": "true", text and not true, so it is not marked fast', gate([{ ...UNIT, fast: 'true' }, FULL], [ran(UNIT, 95000), ran(FULL, 300000)])),
  c('slow-fast-check/clean-branch-check', 'clean', "A branch's own check with main's fast command took 2 minutes; the gate reads only main's checks", gate([UNIT, FULL], [ran(UNIT, 4000), ran(UNIT, 120000, { set: 'job' }), ran(FULL, 300000)])),
] satisfies BenchCase[];
