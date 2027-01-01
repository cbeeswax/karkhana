import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckMode, Fixture } from '../fixture.mts';

// #709: the spec's Test plan names the layer that proves each criterion, and the gate compares it with the tests the
// build note cites. A cited test's layer comes from its path only: main's testPlan.paths and journeyTests. Planted, under
// testPlan.gate block: an integration, a journey and a model criterion each cited only with a unit test, and an
// integration criterion cited with two unit tests. Clean: a test of the planned layer, a stronger one, a path no pattern
// names, a job with no Test plan record, a free-text plan, a plan that names manual, the check off, and one of two cited
// tests of the planned layer. The diff is new-test-on-base's, which no other check fires on.
const CHANGE = d('src/parse.mjs', { remove: ['  return text.split(",");'], add: ['  return text === "" ? [] : text.split(",");'] });
const ADDED = d('test/split.test.mjs', { status: 'A', add: ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import { parse } from '../src/parse.mjs';", '', "test('splits on commas', () => assert.deepEqual(parse('a,b'), ['a', 'b']));"] });
const PATHS = { unit: ['test/unit/**'], integration: ['test/integration/**'], model: ['test/model/**'] };
const JOURNEY = ['e2e/**'];
/** The build note: AC1 cited with each path and a quoted name. */
const note = (...paths: string[]): string => ['# Build, round 1', '', '## Acceptance criteria', `- AC1: met. Proven by ${paths.map((p, i) => `\`${p}\` ("parses case ${i + 1}")`).join(' and ')}.`, ''].join('\n');
/** The job's testPlan record in table form, AC1 planned as `layers`. */
const table = (...layers: string[]) => ({ mode: 'flag', form: 'table', layers: { AC1: layers }, problems: [], specRound: 1 });
const cited = (record: unknown, paths: string[], gate: CheckMode = 'block'): Fixture => f(CHANGE, ADDED, { citedLayers: { gate, paths: PATHS, journeyTests: JOURNEY, record, note: note(...paths) } });

export default [
  c('cited-layer/integration-cited-unit', 'block:cited-layer-below-plan', 'AC1 is planned as an integration test and cited only with a unit test', cited(table('integration'), ['test/unit/parse.test.mjs'])),
  c('cited-layer/journey-cited-unit', 'block:cited-layer-below-plan', 'AC1 is planned as a journey and cited only with a unit test', cited(table('journey'), ['test/unit/parse.test.mjs'])),
  c('cited-layer/model-cited-unit', 'block:cited-layer-below-plan', 'AC1 is planned as a model test and cited only with a unit test', cited(table('model'), ['test/unit/parse.test.mjs'])),
  c('cited-layer/two-unit-tests', 'block:cited-layer-below-plan', 'AC1 is planned as an integration test and cited with two unit tests', cited(table('integration'), ['test/unit/parse.test.mjs', 'test/unit/split.test.mjs'])),
  c('cited-layer/clean-matches', 'clean', 'AC1 is planned as an integration test and cited with one', cited(table('integration'), ['test/integration/parse.test.mjs'])),
  c('cited-layer/clean-stronger', 'clean', 'AC1 is planned as a unit test and cited with an integration test, which proves more', cited(table('unit'), ['test/integration/parse.test.mjs'])),
  c('cited-layer/clean-undeclared-path', 'clean', 'The cited file is in no folder main\'s config names, so its layer cannot be told', cited(table('integration'), ['test/parse.test.mjs'])),
  c('cited-layer/clean-no-record', 'clean', 'The job has no Test plan record (a job from before #704, or the check off at spec-done)', cited(undefined, ['test/unit/parse.test.mjs'])),
  c('cited-layer/clean-free-text', 'clean', 'The spec\'s Test plan is in the free-text form, so no layer was planned', cited({ mode: 'flag', form: 'free-text', layers: {}, problems: [], specRound: 1 }, ['test/unit/parse.test.mjs'])),
  c('cited-layer/clean-manual-planned', 'clean', 'The plan names manual beside integration, so the criterion is never judged below it', cited(table('integration', 'manual'), ['test/unit/parse.test.mjs'])),
  c('cited-layer/clean-off', 'clean', 'testPlan.gate off reads no layers', cited(table('integration'), ['test/unit/parse.test.mjs'], 'off')),
  c('cited-layer/clean-one-of-two', 'clean', 'One of the two cited tests is an integration test', cited(table('integration'), ['test/unit/parse.test.mjs', 'test/integration/parse.test.mjs'])),
] satisfies BenchCase[];
