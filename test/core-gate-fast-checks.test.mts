// Tests of the fast checks, in factory/lib/core/gate/fast-checks.mts (#718): which checks are marked fast, the limit a
// config sets, its config problems, and the flag for a check marked fast that took more than the limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  FAST_CHECK_MS,
  MAX_FAST_CHECK_MS,
  decideSlowFastChecks,
  fastCheckLimit,
  fastChecks,
  fastChecksConfigProblems,
  renderSlowFastChecks,
  withSlowFastChecks,
} from '../factory/lib/core.mts';

const UNIT = { name: 'unit', cmd: 'npm run unit', fast: true };
const LINT = { name: 'lint', cmd: 'npm run lint', fast: true };
const FULL = { name: 'test', cmd: 'npm test' };
const run = (check: { name?: string; cmd: string }, ms: unknown, over: Record<string, unknown> = {}) => ({ name: check.name, cmd: check.cmd, set: 'main', pass: true, code: 0, ms, out: '', ...over });
const lines = (results: unknown, cfg: unknown): string[] => decideSlowFastChecks(results, cfg).slow.map((s) => s.line);

test('fastChecks keeps the entries marked fast: true, the same objects, in order', () => {
  const lax = { name: 'lax', cmd: 'x', fast: 'true' };
  const checks = ['npm run unit', UNIT, FULL, lax, { name: 'off', cmd: 'y', fast: false }, LINT, { name: 'blank', cmd: ' ', fast: true }, null];
  const kept = fastChecks(checks);
  assert.deepEqual(kept, [UNIT, LINT]);
  assert.equal(kept[0], UNIT);
  assert.deepEqual(fastChecks([]), []);
  assert.deepEqual(fastChecks([FULL, 'npm test']), []);
});

test('fastCheckLimit reads fastCheckMs, 60 seconds by default and for any value a config may not set', () => {
  assert.equal(DEFAULT_CONFIG.fastCheckMs, 60000);
  assert.equal(fastCheckLimit(DEFAULT_CONFIG), 60000);
  assert.equal(FAST_CHECK_MS, 60000);
  assert.equal(MAX_FAST_CHECK_MS, 3600000);
  for (const v of [1, 30000, 3600000]) assert.equal(fastCheckLimit({ fastCheckMs: v }), v);
  for (const v of [0, -1, 1.5, '60000', null, 3600001, Number.NaN]) assert.equal(fastCheckLimit({ fastCheckMs: v }), 60000, String(v));
  for (const cfg of [null, undefined, [], 'x', {}]) assert.equal(fastCheckLimit(cfg), 60000);
});

test('fastChecksConfigProblems names a bad fastCheckMs and a fast that is not true or false', () => {
  for (const cfg of [null, 'x', {}, DEFAULT_CONFIG, { fastCheckMs: 1 }, { fastCheckMs: 3600000 }, { checks: [UNIT, FULL, 'npm test', { cmd: 'z', fast: false }] }, { checks: 'x' }]) {
    assert.deepEqual(fastChecksConfigProblems(cfg), [], JSON.stringify(cfg));
  }
  assert.deepEqual(fastChecksConfigProblems({ fastCheckMs: 0 }), ['fastCheckMs must be a whole number of milliseconds from 1 to 3600000 (it is 0).']);
  assert.deepEqual(fastChecksConfigProblems({ fastCheckMs: '60000' }), ['fastCheckMs must be a whole number of milliseconds from 1 to 3600000 (it is "60000").']);
  assert.deepEqual(fastChecksConfigProblems({ fastCheckMs: 1.5 }), ['fastCheckMs must be a whole number of milliseconds from 1 to 3600000 (it is 1.5).']);
  assert.deepEqual(fastChecksConfigProblems({ fastCheckMs: 3600001 }), ['fastCheckMs must be a whole number of milliseconds from 1 to 3600000 (it is 3600001).']);
  assert.deepEqual(fastChecksConfigProblems({ fastCheckMs: null }), ['fastCheckMs must be a whole number of milliseconds from 1 to 3600000 (it is null).']);
  assert.deepEqual(fastChecksConfigProblems({ checks: [FULL, { cmd: 'a', fast: 'yes' }, { cmd: 'b', fast: 1 }] }), [
    'checks[1].fast must be true or false (it is "yes").',
    'checks[2].fast must be true or false (it is 1).',
  ]);
  assert.deepEqual(fastChecksConfigProblems({ checks: [{ cmd: 'a', fast: 'a\nb' }] }), ['checks[0].fast must be true or false (it is "a\\nb").']);
});

test('decideSlowFastChecks: a check marked fast over the limit is flagged with its time, by name or command', () => {
  const cfg = { checks: [UNIT, LINT, FULL] };
  const slow = decideSlowFastChecks([run(UNIT, 95000), run(LINT, 1000), run(FULL, 900000)], cfg);
  assert.equal(slow.limitMs, 60000);
  assert.deepEqual(slow.slow, [{ name: 'unit', cmd: 'npm run unit', ms: 95000, limitMs: 60000, line: '`unit` is marked fast and took 95 s (limit 60 s). Take `fast` off it or make it quicker.' }]);
  // No name: the command names it.
  assert.deepEqual(lines([run({ cmd: 'npm run unit' }, 61000)], cfg), ['`npm run unit` is marked fast and took 61 s (limit 60 s). Take `fast` off it or make it quicker.']);
  // Under a second, and a time that rounds to the limit, are shown in milliseconds.
  assert.deepEqual(lines([run(UNIT, 40)], { ...cfg, fastCheckMs: 1 }), ['`unit` is marked fast and took 40 ms (limit 1 ms). Take `fast` off it or make it quicker.']);
  assert.deepEqual(lines([run(UNIT, 60400)], cfg), ['`unit` is marked fast and took 60400 ms (limit 60000 ms). Take `fast` off it or make it quicker.']);
  // A custom limit; both of two slow runs, in order.
  assert.deepEqual(lines([run(LINT, 12000), run(FULL, 50000), run(UNIT, 11000)], { ...cfg, fastCheckMs: 10000 }), [
    '`lint` is marked fast and took 12 s (limit 10 s). Take `fast` off it or make it quicker.',
    '`unit` is marked fast and took 11 s (limit 10 s). Take `fast` off it or make it quicker.',
  ]);
});

test('decideSlowFastChecks flags nothing for a run at or under the limit, a check not marked fast, or a branch check', () => {
  const cfg = { checks: [UNIT, FULL] };
  assert.deepEqual(lines([run(UNIT, 60000), run(UNIT, 0), run(FULL, 900000)], cfg), []);
  assert.deepEqual(lines([run(UNIT, 95000, { set: 'job' })], cfg), [], "a branch's own check is not main's");
  assert.deepEqual(lines([run(UNIT, 95000)], { checks: [FULL] }), []);
  assert.deepEqual(lines([run(UNIT, 95000)], { checks: [{ ...UNIT, fast: 'true' }] }), []);
  assert.deepEqual(lines([run(UNIT, 95000)], { ...cfg, fastCheckMs: 120000 }), [], 'the limit raised');
  for (const ms of [undefined, null, '95000', Number.POSITIVE_INFINITY, Number.NaN]) assert.deepEqual(lines([run(UNIT, ms)], cfg), [], String(ms));
  for (const results of [null, 'x', [null, 'x', { ms: 95000 }], []]) assert.deepEqual(lines(results, cfg), []);
  for (const bad of [null, {}, { checks: 'x' }]) assert.deepEqual(decideSlowFastChecks([run(UNIT, 95000)], bad), { limitMs: 60000, slow: [] });
});

test('decideSlowFastChecks only flags: a failed run is flagged by its time, and nothing it gives says pass or fail', () => {
  const slow = decideSlowFastChecks([run(UNIT, 95000, { pass: false, code: 1 })], { checks: [UNIT] });
  assert.equal(slow.slow.length, 1);
  assert.deepEqual(Object.keys(slow), ['limitMs', 'slow']);
  assert.deepEqual(lines([run(UNIT, 30000, { pass: false, code: 1 })], { checks: [UNIT] }), [], 'a failed run under the limit');
});

test('renderSlowFastChecks and withSlowFastChecks add the Fast checks section only when a check went over', () => {
  const decision = decideSlowFastChecks([run(UNIT, 95000)], { checks: [UNIT] });
  assert.equal(renderSlowFastChecks(decision), [
    '## Fast checks',
    '',
    'Not blocking. The builder runs the checks marked fast after each task, so each should stay under `fastCheckMs`.',
    '',
    '- `unit` is marked fast and took 95 s (limit 60 s). Take `fast` off it or make it quicker.',
  ].join('\n'));
  const draft = { sections: ['## Checks'], pass: true };
  const next = withSlowFastChecks(draft, decision);
  assert.deepEqual(next.sections, ['## Checks', renderSlowFastChecks(decision)]);
  assert.equal(next.pass, true);
  const none = { limitMs: 60000, slow: [] };
  assert.equal(renderSlowFastChecks(none), '');
  assert.equal(withSlowFastChecks(draft, none), draft);
});
