// Tests of the check rating, in factory/lib/core/gate/rating.mts (#658): each check run's speed band and whether its
// failure can be acted on, the gate file's Check rating section, status's checks: line and stats' per-check figures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAST_CHECK_MS,
  TOO_SLOW_CHECK_MS,
  checkStats,
  rateCheck,
  ratingLine,
  readRating,
  renderCheckRating,
  withCheckRating,
} from '../factory/lib/core.mts';
import { RUN1, RUN3 } from './core-shared.mts';
import { assertLinear, hostileTails } from './hostile-inputs.mts';

const failed = (out: unknown, over: Record<string, unknown> = {}) => ({ cmd: 'npm test', pass: false, code: 1, ms: 1000, out, ...over });
const failure = (out: unknown, over: Record<string, unknown> = {}) => rateCheck(failed(out, over)).failure;

test('rateCheck: the speed band is fast up to one minute, slow up to ten, too slow above', () => {
  assert.equal(FAST_CHECK_MS, 60_000);
  assert.equal(TOO_SLOW_CHECK_MS, 600_000);
  const speed = (ms: unknown) => rateCheck({ cmd: 'x', pass: true, code: 0, ms, out: '' }).speed;
  assert.equal(speed(0), 'fast');
  assert.equal(speed(60_000), 'fast');
  assert.equal(speed(60_001), 'slow');
  assert.equal(speed(600_000), 'slow');
  assert.equal(speed(600_001), 'too-slow');
  for (const ms of [undefined, null, -1, Number.NaN, Infinity, '5']) assert.equal(speed(ms), null, String(ms));
});

test('rateCheck: a passing run has no failure reading', () => {
  assert.deepEqual(rateCheck({ cmd: 'npm test', pass: true, code: 0, ms: 10, out: RUN3 }), { speed: 'fast', failure: null });
  // Only pass === false is a failed run.
  assert.equal(rateCheck({ cmd: 'npm test', code: 1, ms: 10, out: '' }).failure, null);
});

test('rateCheck: a failure that names its failing tests is readable', () => {
  assert.equal(failure(RUN1), 'tests');
  // Per-test results with a failed test name it too, whatever the output holds.
  const perTest = { source: 'junit', tests: [{ name: 'adds', path: [], status: 'fail' }], counts: { pass: 0, fail: 1, skip: 0 }, reason: null };
  assert.equal(failure('', { perTest }), 'tests');
  assert.equal(failure('', { perTest: { source: 'junit', tests: [{ name: 'adds', path: [], status: 'pass' }] } }), 'unreadable');
});

test('rateCheck: a failure that shows an expected and an actual value is readable', () => {
  for (const out of [
    'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n\n1 !== 2\n\n+ actual - expected',
    'expect(received).toBe(expected)\n\nExpected: 2\nReceived: 1',
    'AssertionError: expected 1 to equal 2',
    'E       AssertionError: assert 1 == 2',
    '    sum_test.go:12: got 1, want 2',
    "thread 'main' panicked at 'assertion failed: `(left == right)`\n  left: `1`,\n right: `2`'",
  ]) assert.ok(['values', 'location'].includes(String(failure(out))), out);
  assert.equal(failure('Expected: 2\nReceived: 1'), 'values');
  assert.equal(failure('AssertionError: expected 1 to equal 2'), 'values');
  assert.equal(failure('E   AssertionError: assert 1 == 2'), 'values');
  assert.equal(failure('got 1, want 2'), 'values');
  assert.equal(failure('  left: `1`,\n right: `2`'), 'values');
});

test('rateCheck: a failure that names a file and line is readable', () => {
  assert.equal(failure('src/a.js:12:5 error  Unexpected var'), 'location');
  assert.equal(failure('  File "app/views.py", line 40, in index'), 'location');
  assert.equal(failure('Program.cs(12,5): error CS1002: ; expected'), 'location');
});

test('rateCheck: a failure that is only an exit code and unparsed output is unreadable', () => {
  for (const out of ['', 'Error: something broke', 'npm ERR! Test failed.  See above for more details.', null, undefined, 42]) {
    assert.equal(failure(out), 'unreadable', String(out));
  }
  // Only one side of a comparison is not enough.
  assert.equal(failure('expected the server to start'), 'unreadable');
});

test('rateCheck never throws: input that is not an object has no rating', () => {
  for (const v of [null, undefined, 0, 'x', [], [null], true]) assert.deepEqual(rateCheck(v), { speed: null, failure: null }, JSON.stringify(v));
  assert.deepEqual(rateCheck({}), { speed: null, failure: null });
  assert.deepEqual(rateCheck({ pass: false }), { speed: null, failure: 'unreadable' });
});

test('rateCheck runs in linear time on hostile output', () => {
  const shapes: ((size: number) => string)[] = [
    (n) => 'expected '.repeat(n / 9),
    (n) => `${' '.repeat(n)}left`,
    (n) => '.a'.repeat(n / 2),
    (n) => `.cs(${'1'.repeat(n)}`,
    (n) => '\x1b['.repeat(n / 2),
    (n) => 'a.js:'.repeat(n / 5).replace(/:$/, ''),
    (n) => `${'x\n'.repeat(n / 2)}`,
    ...hostileTails(1).map((_, i) => (n: number) => hostileTails(n)[i] ?? ''),
  ];
  shapes.forEach((shape, i) => assertLinear(`hostile output ${i}`, (size) => {
    const out = shape(size);
    return () => rateCheck(failed(out));
  }));
});

test('renderCheckRating: a slow check and an unreadable failure are listed; a check with a baseline gets no speed line', () => {
  assert.equal(renderCheckRating([{ cmd: 'npm test', pass: true, code: 0, ms: 10, out: RUN3 }, failed(RUN1)]), '');
  for (const v of [null, undefined, 'x', {}, [null], [{ cmd: 3 }]]) assert.equal(renderCheckRating(v), '', JSON.stringify(v));
  const results = [
    { cmd: 'npm run e2e', set: 'job', pass: true, code: 0, ms: 120_000, out: '' },
    { cmd: 'npm run long', pass: true, code: 0, ms: 700_000, out: '' },
    failed('boom', { cmd: 'npm run lint' }),
    // Check timing judges a check with a baseline: no speed line here, but its unreadable failure is listed.
    failed('boom', { cmd: 'npm run paced', ms: 120_000, baselineMs: 100_000 }),
  ];
  assert.equal(renderCheckRating(results), [
    '## Check rating',
    '',
    'Not blocking. An agent can use a check only when it is fast enough to run many times and its failure says what went wrong.',
    '',
    "- `npm run e2e` (this job's config) took 2m 0s, over 1m 0s: slow, an agent cannot run it many times.",
    '- `npm run long` took 11m 40s, over 10m 0s: too slow to run more than once.',
    '- `npm run lint` failed without naming a failing test, an expected and an actual value, or a file and line: its failure is unreadable.',
    '- `npm run paced` failed without naming a failing test, an expected and an actual value, or a file and line: its failure is unreadable.',
  ].join('\n'));
});

test('withCheckRating: the section is added last, and a draft without a problem is unchanged', () => {
  const draft = { problems: ['p'], sections: ['## Check timing\n\n- x'] };
  assert.equal(withCheckRating(draft, [failed(RUN1)]), draft);
  const next = withCheckRating(draft, [failed('boom')]);
  assert.deepEqual(next.problems, ['p'], 'never a problem');
  assert.equal(next.sections.length, 2);
  assert.match(String(next.sections[1]), /^## Check rating\n/);
});

test('readRating: a record from before #658 has no rating', () => {
  for (const v of [undefined, null, 'slow', [], 3]) assert.equal(readRating(v), null, JSON.stringify(v));
  assert.deepEqual(readRating({ speed: 'slow', failure: 'unreadable' }), { speed: 'slow', failure: 'unreadable' });
  assert.deepEqual(readRating({ speed: 'warp', failure: 9 }), { speed: null, failure: null });
});

test('ratingLine: status names each check whose rating is a problem; old records and good ratings show nothing', () => {
  assert.equal(ratingLine([{ cmd: 'npm test', pass: true, ms: 10, rating: { speed: 'fast', failure: null } }]), null);
  assert.equal(ratingLine([{ cmd: 'npm test', pass: false, ms: 10 }]), null, 'a record from before #658 has no rating');
  for (const v of [undefined, null, 'x', {}, [null], [{ cmd: 1 }]]) assert.equal(ratingLine(v), null, JSON.stringify(v));
  const checks = [
    { cmd: 'npm test', pass: false, ms: 120_000, rating: { speed: 'slow', failure: 'unreadable' } },
    { cmd: 'npm run paced', pass: true, ms: 120_000, baselineMs: 100_000, rating: { speed: 'slow', failure: null } },
  ];
  assert.equal(ratingLine(checks), 'checks: `npm test` took 2m 0s, over 1m 0s: slow, an agent cannot run it many times; failed without naming a failing test, an expected and an actual value, or a file and line: its failure is unreadable');
});

test('checkStats: per check command, runs, median time, failures, unreadable failures, flaky count and unrated runs', () => {
  const jobs = [
    { id: 'a', lastGate: { checks: [{ cmd: 'npm test', pass: false, ms: 100, rating: { speed: 'fast', failure: 'unreadable' } }, { cmd: 'lint', pass: true, ms: 5, rating: { speed: 'fast', failure: null } }], flaky: [{ cmd: 'npm test', set: 'main', failing: null }] } },
    { id: 'b', lastGate: { checks: [{ cmd: 'npm test', pass: false, ms: 300, rating: { speed: 'fast', failure: 'tests' } }] } },
    // A job from before #658: its runs count, never as unreadable.
    { id: 'c', lastGate: { checks: [{ cmd: 'npm test', pass: false, ms: 200 }] } },
    { id: 'd' },
    { id: 'e', lastGate: { checks: 'x' } },
    null,
  ];
  assert.deepEqual(checkStats(jobs), [
    { cmd: 'lint', runs: 1, medianMs: 5, failures: 0, unreadable: 0, flaky: 0, unrated: 0 },
    { cmd: 'npm test', runs: 3, medianMs: 200, failures: 3, unreadable: 1, flaky: 1, unrated: 1 },
  ]);
  for (const v of [undefined, null, 'x', {}, [null]]) assert.deepEqual(checkStats(v), [], JSON.stringify(v));
});
