// Tests of factory/lib/core/spec/cited-layers.mts: the gate checks the tests a build cites are of the layer the spec's
// Test plan named, reading a test's layer from its path only (#709).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CITED_LAYERS_HEAD,
  DEFAULT_CONFIG,
  PATH_LAYERS,
  citedLayerOf,
  citedLayersMode,
  decideCitedLayers,
  testPlanConfigProblems,
} from '../factory/lib/core.mts';

// Main's config: unit, integration and model tests by folder, and journey tests under e2e/.
const PATHS = { unit: ['test/unit/**'], integration: ['test/integration/**'], model: ['test/model/**'] };
const JOURNEY = ['e2e/**'];
const cfgOf = (testPlan: object = {}, journeyTests: string[] = JOURNEY) => ({ ...DEFAULT_CONFIG, journeyTests, testPlan: { ...DEFAULT_CONFIG.testPlan, paths: PATHS, ...testPlan } });
/** A job.testPlan record in table form with these layers per criterion. */
const planOf = (layers: Record<string, unknown>) => ({ mode: 'flag', form: 'table', layers, problems: [], specRound: 1 });
/** A build note whose Acceptance criteria section holds these items. */
const note = (...items: string[]): string => ['# Build, round 1', '', '## Acceptance criteria', ...items, ''].join('\n');
/** One criterion's item citing each path with a quoted test name. */
const item = (id: string, ...paths: string[]): string => `- ${id}: met. Proven by ${paths.map((p, i) => `\`${p}\` ("${id} test ${i + 1}")`).join(' and ')}.`;
const decide = (layers: Record<string, unknown>, text: string, testPlan: object = {}, input: object = {}) => decideCitedLayers({ record: planOf(layers), note: text, ...input }, cfgOf(testPlan));

test('citedLayerOf reads a path\'s layers from testPlan.paths and journeyTests only, and never guesses unit', () => {
  const cfg = cfgOf();
  assert.deepEqual(citedLayerOf('test/unit/split.test.js', cfg), ['unit']);
  assert.deepEqual(citedLayerOf('test/integration/db/save.test.js', cfg), ['integration']);
  assert.deepEqual(citedLayerOf('e2e/checkout.spec.ts', cfg), ['journey']);
  assert.deepEqual(citedLayerOf('test\\integration\\save.test.js', cfg), ['integration'], 'backslashes read as slashes');
  assert.deepEqual(citedLayerOf('./test/unit/split.test.js', cfg), ['unit'], 'a leading ./ is dropped');
  assert.deepEqual(citedLayerOf('test/split.test.js', cfg), [], 'a path no pattern names is cannot tell, not unit');
  const overlap = cfgOf({ paths: { integration: ['test/integration/**'], unit: ['test/**'] } });
  assert.deepEqual(citedLayerOf('test/integration/save.test.js', overlap), ['unit', 'integration'], 'several matches give every layer, in TEST_LAYERS order');
  assert.deepEqual(citedLayerOf('e2e/a.test.js', cfgOf({ paths: { journey: ['e2e/**'] } })), ['journey'], 'journeyTests and paths.journey add up');
  const hostile = cfgOf({ paths: { manual: ['test/**'], smoke: ['test/**'], unit: 'test/**', model: [42, '', 'test/model/**'] } }, []);
  assert.deepEqual(citedLayerOf('test/unit/a.test.js', hostile), [], 'manual, unknown keys and a value that is no list name nothing');
  assert.deepEqual(citedLayerOf('test/model/a.test.js', hostile), ['model'], 'only the string entries of a list count');
  for (const v of [null, undefined, 42, {}, ['test/unit/a.test.js']]) assert.deepEqual(citedLayerOf(v, cfg), [], String(v));
  for (const c of [null, 42, {}, { testPlan: 'x' }]) assert.deepEqual(citedLayerOf('test/unit/a.test.js', c), []);
  assert.deepEqual(citedLayerOf('test/unit/a.test.js', { get testPlan(): unknown { throw new Error('boom'); } }), []);
  assert.deepEqual([...PATH_LAYERS], ['unit', 'property', 'integration', 'model', 'journey']);
});

test('citedLayersMode: flag by default, testPlan.gate when it is a mode, the default otherwise', () => {
  assert.equal(DEFAULT_CONFIG.testPlan.gate, 'flag');
  assert.deepEqual(['off', 'flag', 'block'].map((gate) => citedLayersMode({ testPlan: { mode: 'flag', gate } })), ['off', 'flag', 'block']);
  for (const c of [null, {}, { testPlan: { gate: 'loud' } }, { testPlan: 'block' }, { get testPlan(): unknown { throw new Error('boom'); } }]) assert.equal(citedLayersMode(c), 'flag');
});

// [name, the criterion's planned layers, the cited paths, the verdict]
const VERDICTS: [string, unknown, string[], string][] = [
  ['integration planned, a unit test cited', ['integration'], ['test/unit/save.test.js'], 'below-plan'],
  ['journey planned, a unit test cited', ['journey'], ['test/unit/save.test.js'], 'below-plan'],
  ['model planned, a unit test cited', ['model'], ['test/unit/save.test.js'], 'below-plan'],
  ['integration planned, two unit tests cited', ['integration'], ['test/unit/a.test.js', 'test/unit/b.test.js'], 'below-plan'],
  ['integration planned, an integration test cited', ['integration'], ['test/integration/save.test.js'], 'matches'],
  ['integration planned, a journey cited (stronger)', ['integration'], ['e2e/save.spec.ts'], 'matches'],
  ['unit planned, an integration test cited (stronger)', ['unit'], ['test/integration/save.test.js'], 'matches'],
  ['unit and integration planned, a unit test cited', ['unit', 'integration'], ['test/unit/save.test.js'], 'matches'],
  ['integration planned, one of two cited tests is integration', ['integration'], ['test/unit/a.test.js', 'test/integration/b.test.js'], 'matches'],
  ['integration planned, one cited path is declared nowhere', ['integration'], ['test/unit/a.test.js', 'src/save.test.js'], 'cannot-tell'],
  ['integration planned, the only cited path is declared nowhere', ['integration'], ['src/save.test.js'], 'cannot-tell'],
  ['integration and manual planned, a unit test cited', ['integration', 'manual'], ['test/unit/save.test.js'], 'cannot-tell'],
  ['manual only planned, a unit test cited', ['manual'], ['test/unit/save.test.js'], 'cannot-tell'],
  ['property planned, a unit test cited (not a judged layer)', ['property'], ['test/unit/save.test.js'], 'cannot-tell'],
  ['unit planned, a journey cited', ['unit'], ['e2e/save.spec.ts'], 'matches'],
  ['model planned, a journey cited', ['model'], ['e2e/save.spec.ts'], 'below-plan'],
  ['a layer list that is no list', 'integration', ['test/unit/save.test.js'], 'cannot-tell'],
  ['unknown layers and repeats are dropped', ['smoke', 'integration', 'integration', 7], ['test/unit/save.test.js'], 'below-plan'],
];

test('decideCitedLayers gives each criterion the verdict its planned and cited layers call for', () => {
  for (const [name, planned, paths, verdict] of VERDICTS) {
    const d = decide({ AC1: planned }, note(item('AC1', ...paths)));
    assert.deepEqual(d.rows.map((r) => r.verdict), [verdict], name);
  }
  const none = decide({ AC1: ['integration'] }, note(item('AC1', 'test/unit/a.test.js'), item('AC2', 'test/unit/b.test.js')));
  assert.deepEqual(none.rows.map((r) => [r.id, r.planned, r.verdict]), [['AC1', ['integration'], 'below-plan'], ['AC2', [], 'cannot-tell']], 'a criterion with no plan entry is never below-plan');
  assert.deepEqual(none.rows[0]?.tests, [{ path: 'test/unit/a.test.js', test: 'AC1 test 1', layers: ['unit'] }]);
});

test('decideCitedLayers under flag: a criterion below its plan is a warning, recorded once as sloppy work', () => {
  const d = decide({ AC1: ['integration'], AC2: ['unit'] }, note(item('AC1', 'test/unit/save.test.js'), item('AC2', 'test/unit/total.test.js')));
  assert.equal(d.pass, true);
  assert.equal(d.reason, null);
  assert.deepEqual(d.record, { mode: 'flag', rule: 'judged', matches: 1, below: 1, cannotTell: 0, verdicts: { AC1: 'below-plan', AC2: 'matches' } });
  assert.deepEqual(d.sloppy, [{ kind: 'gate-test-layer-below-plan', detail: 'AC1' }]);
  const section = d.section ?? '';
  assert.ok(section.startsWith(`${CITED_LAYERS_HEAD}\n\nEach cited test's layer is read from its path, as testPlan.paths and journeyTests in main's config declare it.`), section);
  assert.ok(section.includes('\n| Criterion | Planned | Cited tests | Verdict |\n|---|---|---|---|\n'), section);
  assert.ok(section.includes('\n| AC1 | integration | "AC1 test 1" in test/unit/save.test.js (unit) | below-plan |\n'), section);
  assert.ok(section.includes('\n| AC2 | unit | "AC2 test 1" in test/unit/total.test.js (unit) | matches |\n'), section);
  assert.ok(section.includes('\nWarnings, not blocking (testPlan.gate: flag). Reviewers: judge each one.\n- AC1: the plan names integration, but every cited test is of another layer (unit). Cite a test of the planned layer'), section);
  const clean = decide({ AC1: ['integration'] }, note(item('AC1', 'test/integration/save.test.js')));
  assert.deepEqual([clean.pass, clean.sloppy, clean.section?.endsWith('\nPASS: no criterion is proven only by tests of a layer below its plan.')], [true, [], true]);
});

test('decideCitedLayers under block: only below-plan fails the gate, with a Must fix line', () => {
  const block = { gate: 'block' };
  const d = decide({ AC1: ['integration'], AC2: ['journey'] }, note(item('AC1', 'test/unit/a.test.js', 'test/unit/b.test.js'), item('AC2', 'test/unit/c.test.js')), block);
  assert.equal(d.pass, false);
  assert.deepEqual(d.sloppy, [], 'a blocked gate records no sloppy work for it');
  assert.equal(d.reason, 'Test layers (below-plan): AC1, AC2 are proven only by tests of a layer the spec\'s Test plan does not name for them (listed under "Test layers"). Cite a test of the planned layer; do not move a test to another folder to pass.');
  assert.ok(d.section?.includes('\nThese block the gate (testPlan.gate: block):\n- AC1: '), d.section ?? '');
  const one = decide({ AC1: ['model'] }, note(item('AC1', 'test/unit/a.test.js')), block);
  assert.ok(one.reason?.startsWith('Test layers (below-plan): AC1 is proven only by tests of a layer the spec\'s Test plan does not name for it '), one.reason ?? '');
  for (const [name, layers, paths] of [['matches', ['integration'], ['test/integration/a.test.js']], ['cannot tell', ['integration'], ['src/a.test.js']], ['manual planned', ['integration', 'manual'], ['test/unit/a.test.js']]] as const) {
    assert.equal(decide({ AC1: layers }, note(item('AC1', ...paths)), block).pass, true, name);
  }
  assert.equal(decide({ AC1: ['integration'] }, note(item('AC1', 'test/unit/a.test.js')), block, { merging: true }).pass, false, 'the base check at merge time runs it under block');
});

test('decideCitedLayers shows nothing when off, under flag at merge time, without a table plan, or with no quoted test', () => {
  const text = note(item('AC1', 'test/unit/a.test.js'));
  const nothing = (d: ReturnType<typeof decideCitedLayers>, name: string) => assert.deepEqual([d.pass, d.reason, d.section, d.record, d.rows, d.sloppy], [true, null, null, null, [], []], name);
  nothing(decide({ AC1: ['integration'] }, text, { gate: 'off' }), 'off');
  nothing(decide({ AC1: ['integration'] }, text, {}, { merging: true }), 'flag at merge time');
  for (const record of [undefined, null, [null], 'table', { mode: 'flag', form: 'free-text', layers: {} }, { mode: 'flag', form: 'none', layers: {} }, { form: 'table', layers: [['AC1', ['integration']]] }, { form: 'table' }]) {
    nothing(decideCitedLayers({ record, note: text }, cfgOf()), String(JSON.stringify(record)));
  }
  nothing(decide({ AC1: ['integration'] }, note('- AC1: met. Proven by `test/unit/a.test.js`.')), 'a cited file with no quoted name is the evidence check\'s business');
  for (const n of [null, 42, '', '# Build\n']) nothing(decideCitedLayers({ record: planOf({ AC1: ['integration'] }), note: n }, cfgOf()), String(n));
  for (const input of [null, [null], 'x', 42]) nothing(decideCitedLayers(input, cfgOf()), String(input));
  nothing(decideCitedLayers({ record: planOf({ AC1: ['integration'] }), note: text }, { get testPlan(): unknown { throw new Error('boom'); } }), 'a throwing config');
});

test('decideCitedLayers prints one line in total when it can tell nothing, and says how to declare paths when none are', () => {
  const two = note(item('AC1', 'test/unit/a.test.js'), item('AC2', 'test/integration/b.test.js'));
  const undeclared = decideCitedLayers({ record: planOf({ AC1: ['integration'], AC2: ['journey'] }), note: two }, cfgOf({ paths: {} }, []));
  assert.equal(undeclared.section, `${CITED_LAYERS_HEAD}\n\nCould not tell any cited test's layer: main's config declares no test paths. Set testPlan.paths in factory/factory.config.json on the base branch, a layer name to path patterns, for example { "integration": ["test/integration/**"] }, or list journeyTests. Not blocking.`);
  assert.deepEqual([undeclared.pass, undeclared.sloppy, undeclared.record], [true, [], { mode: 'flag', rule: 'no-paths', matches: 0, below: 0, cannotTell: 2, verdicts: { AC1: 'cannot-tell', AC2: 'cannot-tell' } }]);
  assert.equal(decideCitedLayers({ record: planOf({ AC1: ['integration'] }), note: two }, cfgOf({ paths: {}, gate: 'block' }, [])).pass, true, 'nothing declared never blocks');
  const unmatched = decide({ AC1: ['integration'], AC2: ['manual'] }, note(item('AC1', 'src/a.test.js'), item('AC2', 'test/unit/b.test.js')));
  assert.equal(unmatched.section, `${CITED_LAYERS_HEAD}\n\nCould not tell for any criterion whether its cited tests are of the planned layer: no cited file matches testPlan.paths or journeyTests, or the plan names manual or no layer a path can show. Not blocking.`);
  assert.deepEqual([unmatched.record?.rule, unmatched.sloppy], ['cannot-tell', []]);
  const journeyOnly = decideCitedLayers({ record: planOf({ AC1: ['journey'] }), note: note(item('AC1', 'e2e/buy.spec.ts')) }, cfgOf({ paths: {} }));
  assert.deepEqual([journeyOnly.record?.rule, journeyOnly.rows[0]?.verdict], ['judged', 'matches'], 'journeyTests alone declares a layer');
});

test('decideCitedLayers escapes pipes and line breaks in a cell and shows at most five tests a row', () => {
  const many = note(`- AC1: met. Proven by ${Array.from({ length: 7 }, (_, i) => `\`test/unit/t${i}.test.js\` ("case ${i}")`).join(' and ')}.`);
  const d = decide({ AC1: ['integration'] }, many);
  assert.ok(d.section?.includes('"case 4" in test/unit/t4.test.js (unit); and 2 more | below-plan |'), d.section ?? '');
  assert.ok(!d.section?.includes('case 5'), d.section ?? '');
  const piped = decide({ AC1: ['integration'] }, note('- AC1: met. Proven by `test/unit/a.test.js` ("a | b").'));
  assert.ok(piped.section?.includes('"a \\| b" in test/unit/a.test.js (unit)'), piped.section ?? '');
});

test('testPlanConfigProblems checks testPlan.gate and testPlan.paths (#709)', () => {
  assert.deepEqual(testPlanConfigProblems({ testPlan: { mode: 'flag', gate: 'block', paths: { integration: ['test/integration/**'], journey: ['e2e/**'] } } }), []);
  assert.deepEqual(testPlanConfigProblems({ testPlan: { mode: 'flag', gate: 'loud' } }), ['testPlan.gate must be one of: off, flag, block.']);
  assert.deepEqual(testPlanConfigProblems({ testPlan: { mode: 'flag', paths: [] } }), ['testPlan.paths must be an object: a layer name to a list of path patterns.']);
  assert.deepEqual(testPlanConfigProblems({ testPlan: { mode: 'flag', paths: { manual: ['x/**'], smoke: ['y/**'], unit: 'test/**', integration: ['', 'a/**'] } } }), [
    'testPlan.paths.manual is not a layer a test file can be: use unit, property, integration, model, journey.',
    'testPlan.paths.smoke is not a layer a test file can be: use unit, property, integration, model, journey.',
    'testPlan.paths.unit must be a list of path patterns, each a non-empty string.',
    'testPlan.paths.integration must be a list of path patterns, each a non-empty string.',
  ]);
  assert.deepEqual(testPlanConfigProblems(DEFAULT_CONFIG), [], 'the defaults are well formed');
});
