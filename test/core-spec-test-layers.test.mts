// Tests of factory/lib/core/spec/test-layers.mts: the spec's Test plan names the layer that proves each criterion (#704).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  TEST_LAYERS,
  missingTestPlan,
  testPlanConfigProblems,
  testPlanLayers,
  testPlanMode,
  testPlanVerdict,
  twoPartsTogether,
} from '../factory/lib/core.mts';

// Three criteria: AC2 writes to a file (two parts working together), AC3a is a suffixed id inside AC1 to AC3.
const CRITERIA = ['## Acceptance criteria', '- [ ] AC1: totals the rows.', '- [ ] AC2: writes the report to a file on disk.', '- [ ] AC3a: rounds half up.', ''];
const HEAD = ['| Criterion | Layer | Why |', '|---|---|---|'];
/** A spec with CRITERIA and the given Test plan lines (null: no Test plan section). */
const spec = (plan: string[] | null): string => ['# Spec', '', ...CRITERIA, ...(plan === null ? [] : ['## Test plan', '', ...plan, '']), '## Plan', '1. Build it.', ''].join('\n');
const table = (...rows: string[]): string => spec([...HEAD, ...rows]);
const rules = (text: unknown): string[] => testPlanLayers(text).problems.map((p) => p.rule);
const CLEAN = ['| AC1 | unit | a pure sum |', '| AC2 | integration | it writes a real file |', '| AC3a | property | must hold for every amount |'];

test('testPlanLayers reads each criterion\'s layers from a clean table, and finds no problem', () => {
  const read = testPlanLayers(table(...CLEAN));
  assert.deepEqual(read, { criteria: ['AC1', 'AC2', 'AC3A'], form: 'table', layers: { AC1: ['unit'], AC2: ['integration'], AC3A: ['property'] }, problems: [] });
  assert.deepEqual(missingTestPlan(table(...CLEAN)).problems, [], 'lesson L88 reads the table as it reads free text');
});

test('testPlanLayers: a range counts for each criterion in it, several layers and several rows add up, browser reads as journey', () => {
  const read = testPlanLayers(table('| AC1 to AC3 | unit and integration | the sum, then the file |', '| AC3a | browser | the user sees the rounded total |'));
  assert.deepEqual(read.layers, { AC1: ['unit', 'integration'], AC2: ['unit', 'integration'], AC3A: ['unit', 'integration', 'journey'] });
  assert.deepEqual(read.problems, []);
  assert.deepEqual(testPlanLayers(table('| `AC1`-AC2 | **Unit** tests, property | exact rule |', '| AC3a | model | actors |')).layers, { AC1: ['unit', 'property'], AC2: ['unit', 'property'], AC3A: ['model'] });
});

test('testPlanLayers names every problem of a table', () => {
  assert.deepEqual(rules(spec(null)), ['test-plan-missing']);
  assert.deepEqual(rules(table('| AC1 | unit | a sum |', '| AC2 | integration | a file |')), ['test-plan-row-missing'], 'AC3a is in no row');
  assert.deepEqual(rules(table('| AC1 | smoke | a sum |', ...CLEAN.slice(1))), ['test-plan-layer-unknown']);
  assert.deepEqual(rules(table('| AC1 |  | a sum |', ...CLEAN.slice(1))), ['test-plan-layer-unknown'], 'no layer');
  assert.deepEqual(rules(table('| AC1 | unit | TBD |', ...CLEAN.slice(1))), ['test-plan-reason-missing']);
  assert.deepEqual(rules(table('| AC1 | unit |  |', ...CLEAN.slice(1))), ['test-plan-reason-missing']);
  assert.deepEqual(rules(table('| AC1 | manual | by eye |', ...CLEAN.slice(1))), ['test-plan-manual-only']);
  assert.deepEqual(rules(table('| AC1 | manual, unit | by eye and a test |', ...CLEAN.slice(1))), [], 'manual beside another layer is fine');
  assert.deepEqual(rules(table(CLEAN[0] ?? '', '| AC2 | unit | fast |', CLEAN[2] ?? '')), ['test-plan-unit-only'], 'AC2 writes a file');
  assert.deepEqual(rules(table('| AC1 | unit | a sum |', '| AC2 | unit | fast |', '| AC2 | integration | the file |', CLEAN[2] ?? '')), [], 'a second row adds the layer');
  assert.deepEqual(rules(table('| AC1 | unit |', ...CLEAN.slice(1))), ['test-plan-row-unreadable', 'test-plan-row-missing']);
  assert.deepEqual(rules(table('| AC9 | unit | x |', ...CLEAN)), ['test-plan-row-unknown']);
  const problems = testPlanLayers(table('| AC1 | smoke | a sum |', ...CLEAN.slice(1))).problems;
  assert.match(problems[0]?.message ?? '', /"smoke", which is no layer\. Name one or more of unit, property, integration, model, journey, manual/);
});

test('testPlanLayers: a header with a Layer column that is not the template, or a broken separator, is unreadable', () => {
  assert.deepEqual(rules(spec(['| Criterion | Layer | Reason |', '|---|---|---|', '| AC1 | unit | x |'])), ['test-plan-table-unreadable']);
  assert.deepEqual(rules(spec(['| Criterion | Layers |', '|---|---|', '| AC1 | unit |'])), ['test-plan-table-unreadable']);
  assert.deepEqual(rules(spec(['| Criterion | Layer | Why |', '| AC1 | unit | x |'])), ['test-plan-table-unreadable']);
});

test('testPlanLayers reads a spec written before the table as before: free text, or a table without a Layer column', () => {
  for (const plan of [['- AC1 to AC3: unit tests in `test/a.test.mjs`.'], ['| Criteria | Proven by |', '|---|---|', '| AC1 to AC3 | `test/a.test.mjs` |'], ['Only AC1.']]) {
    const read = testPlanLayers(spec(plan));
    assert.deepEqual([read.form, read.layers, read.problems], ['free-text', {}, []], plan.join(' '));
  }
  assert.equal(missingTestPlan(spec(['Only AC1.'])).problems.length, 2, 'lesson L88 still names the criteria the free text leaves out');
});

test('testPlanLayers is pure, never throws, and stays linear on hostile input', () => {
  for (const v of [null, undefined, 42, {}, [], Symbol('s'), () => 1]) assert.deepEqual(testPlanLayers(v), { criteria: [], form: 'none', layers: {}, problems: [] });
  assert.deepEqual(rules('# Spec\n\n## Test plan\n\nnothing\n'), [], 'no criteria, nothing owed');
  assert.deepEqual(rules('# Spec\n'), [], 'no criteria and no section');
  const long = `| AC1 | ${'x'.repeat(200000)} | y |`;
  const started = Date.now();
  const read = testPlanLayers(table(long, ...CLEAN.slice(1)));
  assert.ok(Date.now() - started < 2000, 'a 200 kB cell is read quickly');
  assert.ok((read.problems[0]?.message.length ?? 0) < 1000, 'a problem quotes only the start of a huge row');
  const rows = Array.from({ length: 5000 }, (_, i) => `| AC${i + 10} | unit | x |`);
  assert.doesNotThrow(() => testPlanLayers(table(...rows, ...CLEAN)));
  assert.deepEqual(rules(table('| AC1 | unit | x |\r', '| AC2 | integration | y |', '| AC3a | property | z |')), [], 'a CR line end');
  assert.deepEqual(rules(spec(['```', '| Criterion | Layer | Why |', '|---|---|---|', '```', '- AC1 to AC3.'])), [], 'a table in a code block is not the table');
});

test('twoPartsTogether: a verb of reading, writing or calling with something outside, or end to end; whole words only', () => {
  const yes = ['writes the report to a file', 'reads the row from the database', 'sends the event to the queue', 'calls the pricing service', 'runs the git command', 'the checkout works end to end', 'End-to-end: pay and ship'];
  const no = ['totals the rows', 'the file name is trimmed', 'reads the value', 'profile shows the rewrite count', 'rounds half up', 'endpoints are listed'];
  for (const t of yes) assert.equal(twoPartsTogether(t), true, t);
  for (const t of no) assert.equal(twoPartsTogether(t), false, t);
  for (const v of [null, 42, {}, ['writes a file']]) assert.equal(twoPartsTogether(v), false);
});

test('testPlanConfigProblems and testPlanMode: flag by default, a wrong setting named and read as the default', () => {
  assert.deepEqual(DEFAULT_CONFIG.testPlan, { mode: 'flag', gate: 'flag', paths: {} });
  assert.deepEqual(testPlanConfigProblems({}), []);
  assert.deepEqual(testPlanConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(testPlanConfigProblems({ testPlan: { mode: 'block' } }), []);
  assert.deepEqual(testPlanConfigProblems({ testPlan: 'block' }), ['testPlan must be an object with mode.']);
  assert.deepEqual(testPlanConfigProblems({ testPlan: { mode: 'loud', layers: [] } }), ['testPlan.layers is not a setting: use mode, gate, paths.', 'testPlan.mode must be one of: off, flag, block.']);
  const throwing = { get testPlan(): unknown { throw new Error('boom'); } };
  assert.deepEqual(testPlanConfigProblems(throwing), ['testPlan could not be read.']);
  assert.equal(testPlanMode(throwing), 'flag');
  assert.deepEqual([testPlanMode(null), testPlanMode({ testPlan: { mode: 'loud' } }), testPlanMode({ testPlan: { mode: 'off' } }), testPlanMode({ testPlan: { mode: 'block' } })], ['flag', 'flag', 'off', 'block']);
  assert.deepEqual([...TEST_LAYERS], ['unit', 'property', 'integration', 'model', 'journey', 'manual']);
});

test('testPlanVerdict: off reads nothing; flag and block give the problems and the record the job keeps', () => {
  const off = { ...DEFAULT_CONFIG, testPlan: { mode: 'off' } };
  const block = { ...DEFAULT_CONFIG, testPlan: { mode: 'block' } };
  assert.deepEqual(testPlanVerdict(spec(null), off), { mode: 'off', problems: [], record: null });
  const flagged = testPlanVerdict(spec(null), DEFAULT_CONFIG);
  assert.deepEqual([flagged.mode, flagged.problems.map((p) => p.rule), flagged.record], ['flag', ['test-plan-missing'], { mode: 'flag', form: 'none', layers: {}, problems: ['test-plan-missing'] }]);
  const blocked = testPlanVerdict(table('| AC1 | manual | eye |', '| AC2 | unit | x |', '| AC3a | unit | y |'), block);
  assert.deepEqual(blocked.record, { mode: 'block', form: 'table', layers: { AC1: ['manual'], AC2: ['unit'], AC3A: ['unit'] }, problems: ['test-plan-manual-only', 'test-plan-unit-only'] });
  assert.deepEqual(testPlanVerdict('# Spec\n', DEFAULT_CONFIG), { mode: 'flag', problems: [], record: null }, 'no criteria, no record');
  assert.deepEqual(testPlanVerdict(null, null), { mode: 'flag', problems: [], record: null });
});
