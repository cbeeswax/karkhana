// Lesson L88 as a spec-done check: every acceptance criterion is named in the spec's "## Test plan" (#399).
import test from 'node:test';
import assert from 'node:assert/strict';
import { missingTestPlan } from '../factory/lib/core.mts';

// A spec with three criteria, AC3a among them, and the given Test plan lines (null: no Test plan section).
const spec = (plan: string[] | null) => ['# Spec', '', '## Acceptance criteria', '- [ ] AC1: one.', '- [ ] AC2: two.', '- [ ] AC3a: three.', '',
  ...(plan === null ? [] : ['## Test plan', ...plan, '']), '## Plan', '1. Build it.', ''].join('\n');
const missing = (plan: string[] | null) => missingTestPlan(spec(plan)).problems.map((p) => p.message.split(' ')[0]);

test('missingTestPlan names each criterion the Test plan leaves out', () => {
  assert.deepEqual(missing(['- AC1: `test/a.test.mjs`.']), ['AC2', 'AC3A']);
  assert.deepEqual(missing(['- AC1, AC2 and AC3a: `test/a.test.mjs`.']), []);
  assert.equal(missingTestPlan(spec(['- AC1.'])).problems[0]?.rule, 'test-plan-criterion-missing');
});

test('missingTestPlan reads ranges, and an id only as a whole word', () => {
  assert.deepEqual(missing(['- AC1 to AC3: all in `test/a.test.mjs`.']), [], 'AC3a lies in AC1 to AC3');
  assert.deepEqual(missing(['- AC1-AC2: x.', '- AC3a: y.']), []);
  assert.deepEqual(missing(['- AC1–2: x.']), ['AC3A']);
  assert.deepEqual(missing(['- AC12 and XAC2: x.']), ['AC1', 'AC2', 'AC3A'], 'AC12 is not AC1, and XAC2 is no id');
});

test('missingTestPlan checks only a spec that has criteria and a Test plan section, and never throws', () => {
  assert.deepEqual(missing(null), [], 'no Test plan section');
  assert.deepEqual(missingTestPlan('# Spec\n\n## Test plan\n- nothing\n').problems, [], 'no criteria');
  assert.deepEqual(missingTestPlan(null), { criteria: [], problems: [] });
  assert.deepEqual(missingTestPlan(42).problems, []);
});
