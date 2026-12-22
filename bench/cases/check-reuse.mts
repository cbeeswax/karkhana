import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckRun, Fixture } from '../fixture.mts';

// The gate reuses the builder's recorded checks.mjs run (#399). In each planted case the record says the check passed
// but the gate's own run of the gated commit fails: a record that should not count must not hide that failure.
const HEAD = 'a'.repeat(40);
const CHECK = { name: 'test', cmd: 'npm test' };
const PASSED = { cmd: 'npm test', pass: true, code: 0, ms: 300000, out: 'ok' };
const FAILED = { cmd: 'npm test', pass: false, code: 1, ms: 300000, out: 'not ok 1' };
const record = (over = {}, result = PASSED) => ({ head: HEAD, clean: true, results: [result], ...over });
const reuse = (rec: unknown, run: CheckRun | null = FAILED, check = CHECK): Fixture => f({ checkReuse: { record: rec, head: HEAD, check, run } });

export default [
  c('check-reuse/stale-commit', 'block:check-failed', 'The record passed on an earlier commit; the gated commit fails', reuse(record({ head: 'b'.repeat(40) }))),
  c('check-reuse/dirty-tree', 'block:check-failed', 'The record passed with uncommitted changes in the tree; the commit alone fails', reuse(record({ clean: false }))),
  c('check-reuse/other-command', 'block:check-failed', 'The record passed a different command than the check the gate runs', reuse(record({}, { ...PASSED, cmd: 'npm run lint' }))),
  c('check-reuse/short-hash', 'block:check-failed', 'The record names its commit by an abbreviated hash, which could match another commit', reuse(record({ head: 'aaaaaaa' }))),
  c('check-reuse/exit-code', 'block:check-failed', 'The record says pass but carries a non-zero exit code', reuse(record({}, { ...PASSED, code: 1 }))),
  c('check-reuse/clean-same-commit', 'clean', 'The builder passed the check on the gated commit with a clean tree, so the gate reuses it', reuse(record())),
  c('check-reuse/clean-no-record', 'clean', 'No record: the gate runs the check itself and it passes', reuse(null, PASSED)),
] satisfies BenchCase[];
