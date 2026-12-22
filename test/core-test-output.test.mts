// Tests of factory/lib/core/test-output.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  failureSignature,
  summarizeTestOutput,
} from '../factory/lib/core.mts';
import {
  RUN1,
  RUN3,
  RUN5,
  check,
  sig,
} from './core-shared.mts';


const RUN2 = String.raw`TAP version 13
# Subtest: passes
ok 1 - passes
  ---
  duration_ms: 0.3697
  type: 'test'
  ...
# Subtest: fails plainly
not ok 2 - fails plainly
  ---
  duration_ms: 0.5481
  failureType: 'testCodeFailure'
  error: 'boom'
  ...
# Subtest: name with - dash \# hash
not ok 3 - name with - dash \# hash
  ---
  duration_ms: 0.0562
  failureType: 'testCodeFailure'
  ...
# Subtest: suite
    # Subtest: inner bad
    not ok 1 - inner bad
      ---
      duration_ms: 0.0793
      failureType: 'testCodeFailure'
      ...
    1..1
not ok 4 - suite
  ---
  duration_ms: 0.2034
  type: 'suite'
  failureType: 'subtestsFailed'
  ...
# Subtest: skipped
ok 5 - skipped # SKIP
  ---
  duration_ms: 0.0519
  ...
# Subtest: todo throws
not ok 6 - todo throws # TODO
  ---
  duration_ms: 0.0428
  failureType: 'testCodeFailure'
  ...
# Subtest: b ok
ok 7 - b ok
  ---
  duration_ms: 0.3596
  ...
# Error: load fail
# Node.js v26.13.1
# Subtest: t\\c.test.mjs
not ok 3 - t\\c.test.mjs
  ---
  duration_ms: 645.0813
  failureType: 'testCodeFailure'
  exitCode: 1
  ...
1..3
# tests 9
# suites 1
# pass 3
# fail 4
# cancelled 0
# skipped 1
# todo 1
# duration_ms 1872.3`;

const RUN4 = String.raw`TAP version 13
# Subtest: b ok
ok 1 - b ok
  ---
  duration_ms: 0.3
  ...
1..1
# tests 1
# suites 0
# pass 1
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 655.3`;

const RUN5_TAP = String.raw`TAP version 13
# Subtest: slow
not ok 1 - slow
  ---
  duration_ms: 54.2
  failureType: 'testTimeoutFailure'
  ...
# Subtest: ok1
ok 2 - ok1
# Subtest: ok2
ok 3 - ok2
1..3
# tests 3
# suites 0
# pass 2
# fail 0
# cancelled 1
# skipped 0
# todo 0
# duration_ms 967.5`;

// A failing before hook cancels its children; the failing section lists them without a duration, and suites too.
const RUN6 = String.raw`▶ hooked
  ✖ h1
  ✖ h2
✖ hooked (0.5ms)
✖ plain bad (0.1ms)
ℹ tests 7
ℹ suites 2
ℹ pass 2
ℹ fail 3
ℹ cancelled 2
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 660.9

✖ failing tests:

✖ h1
✖ h2
✖ hooked (0.5ms)
✖ afterhook (0.3ms)
✖ sub bad (0.1ms)
✖ plain bad (0.1ms)`;

const RUN6_TAP = String.raw`TAP version 13
# Subtest: hooked
    not ok 1 - h1
      ---
      failureType: 'cancelledByParent'
      ...
not ok 1 - hooked
  ---
  failureType: 'hookFailed'
  ...
not ok 4 - plain bad
  ---
  failureType: 'testCodeFailure'
  ...
# tests 7
# suites 2
# pass 2
# fail 3
# cancelled 2
# skipped 0
# todo 0
# duration_ms 665.1`;

const RUN1_NAMES = ['fails plainly', 'name with - dash # hash', 'inner bad', 't\\c.test.mjs'];
const RUN1_COUNTS = { tests: 9, pass: 3, fail: 4, skipped: 1, todo: 1, cancelled: 0 };

test('summarizeTestOutput reads counts and failing names from the spec and TAP reporters', () => {
  assert.deepEqual(summarizeTestOutput(RUN1), { format: 'node-spec', ...RUN1_COUNTS, failing: RUN1_NAMES });
  assert.deepEqual(summarizeTestOutput(RUN2), { format: 'node-tap', ...RUN1_COUNTS, failing: RUN1_NAMES });
  assert.deepEqual(summarizeTestOutput(RUN3)?.failing, []);
  assert.deepEqual(summarizeTestOutput(RUN4)?.failing, []);
  assert.deepEqual(summarizeTestOutput(RUN3), { format: 'node-spec', tests: 1, pass: 1, fail: 0, cancelled: 0, skipped: 0, todo: 0, failing: [] });
});

test('summarizeTestOutput accepts only one complete column-0 summary block', () => {
  const lone = RUN2.replace('# Subtest: passes', '# fail 0\n# Subtest: passes');
  assert.deepEqual(summarizeTestOutput(lone), summarizeTestOutput(RUN2), 'a lone logged `# fail 0` is ignored');
  assert.equal(summarizeTestOutput(RUN3.replace('ℹ duration_ms 656.5', 'ℹ duration_ms 656'))?.tests, 1, 'an integer duration stays in the block');
  const nulls = {
    empty: '', undefined, null: null, number: 42, 'no summary': 'garbage\nok 1 - x', 'the output twice': `${RUN1}\n${RUN1}`,
    'no fail': RUN4.replace('# fail 0\n', ''), 'tests twice': RUN4.replace('# tests 1', '# tests 1\n# tests 1'),
    indented: RUN4.replace(/^# /gm, '  # '), 'prefix changes mid-run': '# tests 1\nℹ pass 1\n# fail 0', fraction: '# tests 3.5\n# pass 3\n# fail 0',
    'trailing text': RUN4.replace('# fail 0', '# fail 0 really'),
  };
  for (const [what, text] of Object.entries(nulls)) assert.equal(summarizeTestOutput(text), null, what);
});

test('summarizeTestOutput ignores BOM, colour codes, CRLF and an npm preamble', () => {
  const variants = (text: string) => [String.fromCharCode(0xfeff) + text, text.replace(/^(ℹ|✖|✔) /gm, '\x1b[34m$1 \x1b[39m'), text.replace(/\n/g, '\r\n'), `\n> project@1.0.0 test\n> node --test test/\n\n${text}`];
  for (const fixture of [RUN1, RUN3]) for (const v of variants(fixture)) assert.deepEqual(summarizeTestOutput(v), summarizeTestOutput(fixture));
});

test('summarizeTestOutput gives no names when it cannot read exactly the failing tests', () => {
  for (const text of [RUN5, RUN5_TAP, RUN6, RUN6_TAP]) assert.equal(summarizeTestOutput(text)?.failing, null);
  assert.deepEqual(summarizeTestOutput(RUN5_TAP), { format: 'node-tap', tests: 3, pass: 2, fail: 0, cancelled: 1, skipped: 0, todo: 0, failing: null });
  const oneMissing = RUN1.replace('test at t\\a.test.mjs:3:1\n✖ fails plainly (0.6ms)\n', '');
  assert.notEqual(oneMissing, RUN1);
  assert.equal(summarizeTestOutput(oneMissing)?.failing, null);
  assert.equal(summarizeTestOutput(RUN1.replace('✖ failing tests:', '✖ failing tests:\n✖ failing tests:'))?.failing, null, 'two failing sections');
  assert.equal(summarizeTestOutput(RUN2.replace('not ok 2 - fails plainly', 'not ok 2 - fails plainly # WHAT'))?.failing, null, 'an unknown directive');
});

test('summarizeTestOutput has only the counts the output printed', () => {
  const node20 = 'TAP version 13\nnot ok 1 - broken\n  ---\n  failureType: \'testCodeFailure\'\n  ...\n1..1\n# tests 1\n# pass 0\n# fail 1\n# duration_ms 12';
  assert.deepEqual(summarizeTestOutput(node20), { format: 'node-tap', tests: 1, pass: 0, fail: 1, failing: ['broken'] });
});

test('summarizeTestOutput is total and linear', () => {
  const huge = `${Array.from({ length: 200000 }, (_, i) => `ok ${i + 1} - x`).join('\n')}\n${RUN2}`;
  assert.deepEqual(summarizeTestOutput(huge), summarizeTestOutput(RUN2));
  for (const odd of [{}, [], Symbol('x'), { toString: () => { throw new Error('boom'); } }]) assert.equal(summarizeTestOutput(odd), null);
});

test('failureSignature names the failing node tests, without durations, stacks or temp paths', () => {
  const noisy = RUN1.replace(/\(\d+(?:\.\d+)?ms\)/g, '(9.9ms)').replace(/\.mjs:(\d+):(\d+)/g, '.mjs:1$1:2$2').replaceAll('file:///x/', 'file:///tmp/abc123/');
  assert.notEqual(noisy, RUN1);
  assert.equal(sig({ checks: [check(noisy)] }), sig({ checks: [check(RUN1)] }));
  assert.deepEqual(failureSignature({ checks: [check(RUN1)] }).parts, ['check main `npm test` exit 1: tests fails plainly | inner bad | name with - dash # hash | t\\c.test.mjs']);
  assert.notEqual(sig({ checks: [check(RUN1.replaceAll('inner bad', 'inner worse'))] }), sig({ checks: [check(RUN1)] }));
  const twoWorks = (failing: number) => [
    '▶ a', '  ✖ works (1ms)', '✖ a (2ms)', '▶ b', `  ${failing === 2 ? '✖' : '✔'} works (1ms)`, `${failing === 2 ? '✖' : '✔'} b (2ms)`,
    'ℹ tests 2', 'ℹ suites 2', `ℹ pass ${2 - failing}`, `ℹ fail ${failing}`, 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0', 'ℹ duration_ms 5', '',
    '✖ failing tests:', '', 'test at t\\a.test.mjs:2:3', '✖ works (1ms)', '  Error: x',
    ...(failing === 2 ? ['', 'test at t\\a.test.mjs:5:3', '✖ works (1ms)', '  Error: y'] : []),
  ].join('\n');
  assert.deepEqual(summarizeTestOutput(twoWorks(2))?.failing, ['works', 'works']);
  assert.deepEqual(summarizeTestOutput(twoWorks(1))?.failing, ['works']);
  assert.notEqual(sig({ checks: [check(twoWorks(2))] }), sig({ checks: [check(twoWorks(1))] }));
  const rooted = failureSignature({ roots: ['C:\\work\\a'], checks: [check(RUN1.replaceAll('✖ t\\c.test.mjs', '✖ C:\\work\\a\\t\\c.test.mjs'))] }).parts[0];
  assert.ok(rooted !== undefined);
  assert.match(rooted, /<root>\\t\\c\.test\.mjs/);
  assert.ok(!rooted.includes('C:\\work\\a'));
});
