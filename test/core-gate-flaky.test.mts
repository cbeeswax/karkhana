// Tests of the flaky check rule, in factory/lib/core/gate/flaky.mts (#649): a check that both failed and passed on the
// same commit, through this run, the job's earlier gate record and the builder's checks.mjs record.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  failingNames,
  flakyChecks,
  renderFlaky,
} from '../factory/lib/core.mts';
import { RUN1, RUN3 } from './core-shared.mts';

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const NAMES = ['fails plainly', 'name with - dash # hash', 'inner bad', 't\\c.test.mjs'];
const passed = (over: Record<string, unknown> = {}) => ({ cmd: 'npm test', set: 'main', pass: true, code: 0, ms: 10, out: RUN3, ...over });
const failed = (over: Record<string, unknown> = {}) => ({ cmd: 'npm test', set: 'main', pass: false, code: 1, ms: 10, out: RUN1, ...over });
const gate = (checks: unknown[], over: Record<string, unknown> = {}) => ({ head: HEAD, checks, ...over });
const builder = (results: unknown[], over: Record<string, unknown> = {}) => ({ head: HEAD, clean: true, results, ...over });

test('flakyChecks: a check that failed in the earlier gate and passes now on the same commit is flaky, with its failing tests', () => {
  const earlier = gate([{ cmd: 'npm test', set: 'main', pass: false, code: 1, failing: NAMES }]);
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], gates: [earlier] }), [{ cmd: 'npm test', set: 'main', failing: NAMES }]);
  // The other order: it passed before and fails now; the names come from this run's output.
  assert.deepEqual(flakyChecks({ head: HEAD, results: [failed()], gates: [gate([{ cmd: 'npm test', set: 'main', pass: true }])] }), [{ cmd: 'npm test', set: 'main', failing: NAMES }]);
  // An earlier failure whose names were not kept is flaky without names.
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], gates: [gate([{ cmd: 'npm test', set: 'main', pass: false }])] }), [{ cmd: 'npm test', set: 'main', failing: null }]);
});

test('flakyChecks: the builder\'s record counts only when it names the gated commit and a clean tree', () => {
  const failedRun = { cmd: 'npm test', pass: false, code: 1, ms: 5, out: RUN1 };
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], builderRun: builder([failedRun]) }), [{ cmd: 'npm test', set: 'main', failing: NAMES }]);
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], builderRun: builder([failedRun], { head: OTHER }) }), []);
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], builderRun: builder([failedRun], { clean: false }) }), []);
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], builderRun: builder([failedRun], { head: HEAD.slice(0, 7) }) }), []);
  // The builder's record names no set: its run counts for the command in the set this run gave it.
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed({ set: 'job' })], builderRun: builder([failedRun]) }), [{ cmd: 'npm test', set: 'job', failing: NAMES }]);
  // A builder failure and an earlier gate pass, with no run of the check now, is still flaky.
  assert.deepEqual(flakyChecks({ head: HEAD, results: [], gates: [gate([{ cmd: 'npm test', set: 'main', pass: true }])], builderRun: builder([failedRun]) }), [{ cmd: 'npm test', set: 'main', failing: NAMES }]);
});

test('flakyChecks: a run on another commit never counts', () => {
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], gates: [gate([{ cmd: 'npm test', set: 'main', pass: false }], { head: OTHER })] }), []);
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], gates: [gate([], { head: OTHER, flaky: [{ cmd: 'npm test', set: 'main', failing: null }] })] }), []);
});

test('flakyChecks: two passes, two failures, or a reused run are not flaky', () => {
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], gates: [gate([{ cmd: 'npm test', set: 'main', pass: true }])] }), []);
  assert.deepEqual(flakyChecks({ head: HEAD, results: [failed()], gates: [gate([{ cmd: 'npm test', set: 'main', pass: false }])] }), []);
  const reused = passed({ reused: true, out: 'ok' });
  assert.deepEqual(flakyChecks({ head: HEAD, results: [reused], builderRun: builder([{ cmd: 'npm test', pass: true, code: 0, ms: 5, out: 'ok' }]) }), []);
  // A result the gate reused is the builder's run itself: the builder's record of that command is not counted again.
  assert.deepEqual(flakyChecks({ head: HEAD, results: [reused], builderRun: builder([{ cmd: 'npm test', pass: false, code: 1, ms: 5, out: RUN1 }]) }), []);
  // A record saying pass with a non-zero exit code is neither a pass nor a failure.
  assert.deepEqual(flakyChecks({ head: HEAD, results: [failed()], builderRun: builder([{ cmd: 'npm test', pass: true, code: 1 }]) }), []);
});

test('flakyChecks: the same command in two sets is two checks; another command is not the same check', () => {
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed({ set: 'job' })], gates: [gate([{ cmd: 'npm test', set: 'main', pass: false }])] }), []);
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], gates: [gate([{ cmd: 'npm run lint', set: 'main', pass: false }])] }), []);
  const results = [passed(), passed({ cmd: 'npm run lint' })];
  const earlier = gate([{ cmd: 'npm run lint', set: 'main', pass: false }, { cmd: 'npm test', set: 'main', pass: false }]);
  assert.deepEqual(flakyChecks({ head: HEAD, results, gates: [earlier] }).map((f) => f.cmd), ['npm test', 'npm run lint'], "in this run's order");
});

test('flakyChecks: an earlier gate\'s flaky list on the same commit carries forward', () => {
  const earlier = gate([{ cmd: 'npm test', set: 'main', pass: true }], { flaky: [{ cmd: 'npm test', set: 'main', failing: ['a'] }] });
  assert.deepEqual(flakyChecks({ head: HEAD, results: [passed()], gates: [earlier] }), [{ cmd: 'npm test', set: 'main', failing: ['a'] }]);
});

test('flakyChecks: failing names are capped as renderCheck caps them', () => {
  const many = Array.from({ length: 25 }, (_, i) => `t${i}`);
  const long = 'x'.repeat(250);
  const [f] = flakyChecks({ head: HEAD, results: [passed()], gates: [gate([{ cmd: 'npm test', set: 'main', pass: false, failing: [long, 'a\nb', ...many] }])] });
  assert.equal(f?.failing?.length, 20);
  assert.equal(f?.failing?.[0], `${'x'.repeat(199)}…`);
  assert.equal(f?.failing?.[1], 'a b');
});

test('flakyChecks never throws and finds nothing in unreadable input', () => {
  const values = [null, [null], undefined, 0, '', 'x', true, [], {}, [{}], { head: HEAD }, [{ head: HEAD, checks: [null, 1, { cmd: 3 }] }]];
  for (const head of [null, [null], undefined, '', 'abc', HEAD]) {
    for (const v of values) {
      assert.deepEqual(flakyChecks({ head, results: v, gates: v, builderRun: v }), [], JSON.stringify([head, v]));
    }
  }
  assert.deepEqual(flakyChecks(), []);
  assert.deepEqual(flakyChecks({ head: HEAD.slice(0, 39), results: [passed()], gates: [gate([{ cmd: 'npm test', pass: false }], { head: HEAD.slice(0, 39) })] }), [], 'a short hash');
});

test('failingNames: the failing tests of a node --test output, or null', () => {
  assert.deepEqual(failingNames(RUN1), NAMES);
  for (const out of [RUN3, 'not a summary', null, [null], undefined]) assert.equal(failingNames(out), null, JSON.stringify(out));
});

test('renderFlaky: the gate file section, with failing tests or a note that they could not be read', () => {
  assert.equal(renderFlaky([]), '');
  for (const v of [null, [null], undefined, 'x', {}, [{ cmd: 3 }]]) assert.equal(renderFlaky(v), '', JSON.stringify(v));
  assert.equal(renderFlaky([{ cmd: 'npm test', set: 'main', failing: ['a', 'b'] }, { cmd: 'npm run e2e', set: 'job', failing: null }]), [
    '## Flaky checks',
    '',
    "Each check below both failed and passed on the gated commit, so a test in it is flaky. This does not change the gate's result; a person approves the merge.",
    '',
    '- `npm test`. Failing tests in its failed run:',
    '  - a',
    '  - b',
    "- `npm run e2e` (this job's config): the failing tests of its failed run could not be read.",
  ].join('\n'));
});

test('renderFlaky: with the tracker off, one line says no ticket is filed (#658)', () => {
  const list = [{ cmd: 'npm test', set: 'main', failing: null }];
  assert.ok(renderFlaky(list, true).endsWith('could not be read.\n\nNo tracker is configured, so no ticket is filed for a flaky check.'));
  assert.equal(renderFlaky(list, false), renderFlaky(list));
  assert.equal(renderFlaky([], true), '');
});
