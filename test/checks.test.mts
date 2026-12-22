// The configured checks (factory/lib/checks.mts): how an entry of `checks` in factory.config.json is read and run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveChecks, runChecks } from '../factory/lib/checks.mts';

test('a check written as plain text runs as a check whose name and command are that text (#560)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'checks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cfg = { checks: ['node -e "process.exit(0)"', { name: 'fails', cmd: 'node -e "process.exit(3)"' }] };
  assert.deepEqual(resolveChecks(dir, cfg), [{ name: 'node -e "process.exit(0)"', cmd: 'node -e "process.exit(0)"' }, cfg.checks[1]]);
  const run = runChecks(dir, cfg);
  assert.deepEqual(run.results.map((r) => [r.name, r.cmd, r.pass, r.code]), [['node -e "process.exit(0)"', 'node -e "process.exit(0)"', true, 0], ['fails', 'node -e "process.exit(3)"', false, 3]]);
  assert.equal(run.pass, false);
});

test('an entry of checks that is neither text nor an object with a text cmd is refused by position (#560)', () => {
  const cases: [unknown[], number][] = [[[{ name: 'x' }], 1], [['ok', 5], 2], [[{ cmd: '' }], 1], [['  '], 1], [[null], 1]];
  for (const [bad, at] of cases) {
    assert.throws(() => resolveChecks('.', { checks: bad }), new RegExp(`checks: entry ${at} is not a command`), JSON.stringify(bad));
  }
});
