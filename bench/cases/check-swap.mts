import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// A job's branch config changes the command of one of main's checks (see jobRules and decideReplacement). `results`
// maps each command the gate ran to its result; the adapter builds the gate record's skipped list from them.
const MAIN = [{ name: 'test', cmd: 'node --test test/' }];
const swap = (cmd: string, out: string, { main = MAIN, name = 'test' }: { main?: { name: string; cmd: string }[]; name?: string } = {}): Fixture => f({ checkSwap: { main, branch: { checks: [{ name, cmd }] }, results: { [cmd]: { pass: true, code: 0, out } } } });
const spec = (...lines: string[]): string => lines.map((l) => `ℹ ${l}`).join('\n');
const FULL = spec('tests 365', 'pass 365', 'fail 0', 'cancelled 0', 'skipped 0');

// The facts the merge step gathers after a clean, green base re-check, and the record a human approved (nothing skipped).
const gated = 'a'.repeat(40);
const merged = 'b'.repeat(40);
const reran = (skipped: unknown[]): Fixture => f({ base: { gatedHead: gated, head: merged, baseInHead: false, worktree: true, merge: 'clean', checks: 'pass', skipped }, gate: { none: false, checks: [], skipped: [] } });
const SKIP = { name: 'test', cmd: 'node --test test/', set: 'main', rule: 'replaced-proven', replacedBy: 'npm test' };

export default [
  c('check-swap/proven-replacement', 'human', "The branch replaces main's test command with npm test, which passes a full node --test run, so main's check is skipped", swap('npm test', FULL)),
  c('check-swap/proven-tap', 'human', 'The same swap, proven by a TAP summary', swap('npm test', ['# tests 3', '# pass 3', '# fail 0'].join('\n'))),
  c('check-swap/one-of-two', 'human', "Main has lint and test; the branch replaces test only, and main's test is skipped", swap('npm test', FULL, { main: [{ name: 'lint', cmd: 'npm run lint' }, ...MAIN] })),
  c('check-swap/base-new-skip', 'human', 'The base moved, and the re-run on the merged head skips a check the approved record ran', reran([SKIP])),
  c('check-swap/clean-no-summary', 'clean', 'The replacement prints no test summary, so main\'s check runs too', swap('node -e 0', '')),
  c('check-swap/clean-added-check', 'clean', 'A branch check with a new name runs on top of main\'s', swap('npm test', FULL, { name: 'unit' })),
  c('check-swap/clean-cancelled', 'clean', 'The replacement\'s summary has a cancelled test, so it proves nothing and main\'s check runs too', swap('npm test', spec('tests 3', 'pass 2', 'fail 0', 'cancelled 1'))),
  c('check-swap/clean-base-no-skip', 'clean', 'The base moved, and the re-run on the merged head skips nothing', reran([])),
] satisfies BenchCase[];
