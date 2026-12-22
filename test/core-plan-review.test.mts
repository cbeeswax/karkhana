// Tests of factory/lib/core/plan-review.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  afterGrill,
  mergeConfig,
  needsPlanReview,
  planReviewAhead,
} from '../factory/lib/core.mts';
import {
  AUTO,
  FILES51,
  NO_PLAN,
  PENDING,
  PROTECTED,
  PROTECTED_HELD,
  cfg,
  grillOn,
  j,
  modes,
} from './core-shared.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import { isPlain } from '../factory/lib/core/values.mts';

/** mergeConfig returns unknown; these tests pass its result as a config, so it is checked to be a whole one first. */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
const merged = (base: Config, over: unknown): Config => {
  const m = mergeConfig(base, over);
  assert.ok(isConfig(m), 'mergeConfig gives a whole config');
  return m;
};


test('plan review is required for high pain or high risk', () => {
  assert.equal(needsPlanReview({ risk: 'low', pain: 'low' }, cfg), false);
  assert.equal(needsPlanReview({ risk: 'low', pain: 'high' }, cfg), true);
  assert.equal(needsPlanReview({ risk: 'high', pain: 'low' }, cfg), true);
  assert.equal(needsPlanReview({ risk: 'low', pain: 'low' }, merged(cfg, { planReview: 'always' })), true);
  assert.equal(needsPlanReview({ risk: 'high', pain: 'high' }, merged(cfg, { planReview: 'never' })), false);
});

test('planReviewAhead: a plan review is configured for the job and nobody has approved it yet', () => {
  const absent = Object.fromEntries(Object.entries(cfg).filter(([k]) => k !== 'planReview'));
  const modes = { always: [true, true, true], never: [false, false, false], 'high-pain': [false, true, true], absent: [false, true, true] };
  const jobs = [{ risk: 'low', pain: 'low' }, { risk: 'high', pain: 'low' }, { risk: 'low', pain: 'high' }];
  for (const [mode, want] of Object.entries(modes)) {
    const c = mode === 'absent' ? absent : merged(cfg, { planReview: mode });
    jobs.forEach((j, i) => {
      assert.equal(planReviewAhead(j, c), want[i], `${mode} ${j.risk}/${j.pain}`);
      assert.equal(planReviewAhead({ ...j, planApproved: true }, c), false, `${mode} ${j.risk}/${j.pain} approved`);
    });
  }
  assert.equal(planReviewAhead({}, cfg), false, 'no risk or pain under high-pain');
  assert.equal(planReviewAhead({}, merged(cfg, { planReview: 'always' })), true, 'no risk or pain under always');
});

test('planReviewAhead: a plan review intake planned stays ahead whatever the config says later (job 87)', () => {
  const planned = { ...NO_PLAN, planReview: true };
  for (const mode of ['never', 'high-pain', 'always']) {
    const c = merged(cfg, { planReview: mode });
    assert.equal(planReviewAhead(planned, c), true, mode);
    assert.equal(planReviewAhead({ ...planned, planApproved: true }, c), false, `${mode} approved`);
  }
  assert.equal(planReviewAhead({ ...PENDING, planReview: false }, cfg), true, 'a config that now asks for one still counts');
  const never = merged(cfg, { planReview: 'never' });
  assert.equal(planReviewAhead({ ...PENDING, planReview: false }, never), false, 'nothing planned and nothing asked');
  assert.deepEqual(grillOn(planned, PROTECTED, FILES51, never), { ...AUTO, waived: PROTECTED_HELD }, 'the waiver follows the same predicate');
  assert.deepEqual(grillOn({ ...planned, planApproved: true }, PROTECTED, FILES51, never).held, PROTECTED_HELD);
  assert.deepEqual(afterGrill(planned, 'clear', never), { stage: 'needs-human', waitingFor: 'plan' }, 'and so does the plan stop');
});
