// The node --test summary in a check's output (factory/lib/core/test-output.mts): the reader that moved there out of
// the gate (#551), each helper read on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fullPassingRun, summarizeTestOutput } from '../factory/lib/core/test-output.mts';

test('summarizeTestOutput: one complete summary, its counts in order, and the failing names when exact', () => {
  const spec = '✖ adds (1.2ms)\nℹ tests 3\nℹ suites 0\nℹ pass 2\nℹ fail 1\nℹ skipped 0\nℹ duration_ms 5.5\n\n✖ failing tests:\n\n✖ adds (1.2ms)\n';
  const s = summarizeTestOutput(spec);
  assert.deepEqual(s, { format: 'node-spec', tests: 3, pass: 2, fail: 1, skipped: 0, failing: ['adds'] });
  assert.deepEqual(Object.keys(s), ['format', 'tests', 'pass', 'fail', 'skipped', 'failing']);
  const tap = 'not ok 1 - a \\# b # TODO later\nnot ok 2 - c\n# tests 2\n# pass 0\n# fail 1\n# todo 1\n';
  assert.deepEqual(summarizeTestOutput(tap), { format: 'node-tap', tests: 2, pass: 0, fail: 1, todo: 1, failing: ['c'] });
  assert.deepEqual(summarizeTestOutput('# tests 1\n# pass 0\n# fail 0\n# cancelled 1\n')?.failing, null);
  for (const out of [null, '', 'ℹ tests 1\nℹ pass 1', 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n\nℹ tests 1\nℹ pass 1\nℹ fail 0', 'ℹ tests 1.5\nℹ pass 1\nℹ fail 0']) {
    assert.equal(summarizeTestOutput(out), null, String(out));
  }
});

test('fullPassingRun: every test accounted for as passed, skipped or todo, at least one passed', () => {
  assert.equal(fullPassingRun({ tests: 3, pass: 1, fail: 0, skipped: 1, todo: 1 }), true);
  assert.equal(fullPassingRun({ tests: 1, pass: 1, fail: 0 }), true);
  assert.equal(fullPassingRun({ tests: 0, pass: 0, fail: 0 }), false);
  assert.equal(fullPassingRun({ tests: 2, pass: 1, fail: 0 }), false);
  assert.equal(fullPassingRun({ tests: 2, pass: 1, fail: 1 }), false);
  assert.equal(fullPassingRun({ tests: 1, pass: 1, fail: 0, cancelled: 1 }), false);
  assert.equal(fullPassingRun({ tests: 1.5, pass: 1.5, fail: 0 }), false);
});
