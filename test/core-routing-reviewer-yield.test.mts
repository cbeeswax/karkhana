// Tests of reviewer yield, in factory/lib/core/routing/reviewer-yield.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { YieldSkips } from '../factory/lib/core/routing/index.mts';
import { untyped } from './untyped.mts';
import {
  DEFAULT_CONFIG,
  decideYieldSkips,
  reviewerYield,
  yieldConfigProblems,
} from '../factory/lib/core.mts';
import {
  yHistory,
} from './core-shared.mts';

const yReviewers = (...names: string[]) => names.map((name) => ({ name, model: 'sonnet' }));
const yNames = (d: YieldSkips) => d.skipped.map((s) => s.name);

test('reviewerYield: runs and fails per reviewer over every round of every job; junk skipped', () => {
  const jobs = [
    { verdicts: { 1: { qa: { verdict: 'fail' }, code: { verdict: 'pass' } }, 2: { qa: { verdict: 'pass' } } } },
    { verdicts: { 1: { qa: { verdict: 'pass' }, code: 'pass', x: { verdict: 3 } }, 2: null } },
    null, 7, { verdicts: [] }, {},
  ];
  assert.deepEqual(reviewerYield(jobs), { qa: { runs: 3, fails: 1 }, code: { runs: 1, fails: 0 } });
  for (const junk of [null, undefined, 'x', {}]) assert.deepEqual(reviewerYield(junk), {});
});

test('yieldConfigProblems: null and the default are fine; each bad field is named', () => {
  assert.deepEqual(yieldConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(yieldConfigProblems({ routing: { yield: null } }), []);
  assert.deepEqual(yieldConfigProblems({ routing: {} }), []);
  const bad = yieldConfigProblems({ routing: { yield: { minRuns: 0, maxFailRate: 2, maxRisk: 'huge', auditRate: -1, keep: 'qa', extra: 1 } } });
  assert.equal(bad.length, 6, bad.join('\n'));
  for (const key of ['extra', 'minRuns', 'maxFailRate', 'auditRate', 'maxRisk', 'keep']) assert.ok(bad.some((p) => p.includes(key)), key);
  assert.equal(yieldConfigProblems({ routing: { yield: 'on' } }).length, 1);
});

test('decideYieldSkips: leaves out a low-yield built-in reviewer, with its record, and only that one', () => {
  const jobs = [...yHistory('qa', 50, 0), ...yHistory('architecture', 50, 2), ...yHistory('code', 50, 0)];
  const d = decideYieldSkips({ id: 'Y3-job', risk: 'medium', reviewers: yReviewers('code', 'qa', 'architecture') }, jobs, DEFAULT_CONFIG);
  // code is in keep; architecture failed 4% of the time.
  assert.deepEqual(d, { skipped: [{ name: 'qa', runs: 50, fails: 0 }], audited: [] });
});

test('decideYieldSkips: every brake keeps the reviewer', () => {
  const jobs = yHistory('qa', 50, 0);
  const at = (over: { risk?: string; jobs?: unknown; cfg?: unknown } = {}) => yNames(decideYieldSkips({ id: 'Y3-job', risk: 'medium', reviewers: yReviewers('code', 'qa'), ...over }, over.jobs ?? jobs, over.cfg ?? DEFAULT_CONFIG));
  assert.deepEqual(at(), ['qa']);
  assert.deepEqual(at({ risk: 'high' }), [], 'above maxRisk');
  assert.deepEqual(at({ risk: 'bogus' }), [], 'unknown risk');
  assert.deepEqual(at({ jobs: yHistory('qa', 39, 0) }), [], 'too few runs');
  assert.deepEqual(at({ jobs: yHistory('qa', 100, 2) }), [], 'fail rate over 1%');
  assert.deepEqual(at({ cfg: { ...DEFAULT_CONFIG, routing: { ...DEFAULT_CONFIG.routing, yield: null } } }), [], 'off');
  assert.deepEqual(at({ cfg: { ...DEFAULT_CONFIG, routing: { ...DEFAULT_CONFIG.routing, yield: { ...DEFAULT_CONFIG.routing.yield, keep: ['qa'] } } } }), [], 'kept');
  assert.deepEqual(at({ cfg: { ...DEFAULT_CONFIG, routing: { ...DEFAULT_CONFIG.routing, yield: { ...DEFAULT_CONFIG.routing.yield, minRuns: 'x' } } } }), [], 'faulty config');
  // The audit sample: Y1-job:qa is sampled at 0.25.
  assert.deepEqual(decideYieldSkips({ id: 'Y1-job', risk: 'low', reviewers: yReviewers('code', 'qa') }, jobs, DEFAULT_CONFIG), { skipped: [], audited: ['qa'] });
  // A custom reviewer with the same record stays.
  const custom = { ...DEFAULT_CONFIG, routing: { ...DEFAULT_CONFIG.routing, custom: { 'api-style': { always: true } } } };
  assert.deepEqual(yNames(decideYieldSkips({ id: 'Y3-job', risk: 'low', reviewers: yReviewers('api-style') }, yHistory('api-style', 50, 0), custom)), []);
  // Never every reviewer: the first one stays.
  assert.deepEqual(yNames(decideYieldSkips({ id: 'Y3-job', risk: 'low', reviewers: yReviewers('qa', 'architecture') }, [...jobs, ...yHistory('architecture', 50, 0)], DEFAULT_CONFIG)), ['architecture']);
  for (const junk of [null, 'x', { reviewers: 'qa' }]) assert.deepEqual(untyped(decideYieldSkips, junk ?? {}, jobs, DEFAULT_CONFIG), { skipped: [], audited: [] });
});
