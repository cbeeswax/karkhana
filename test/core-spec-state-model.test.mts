// Tests of the state model check, in factory/lib/core/spec/state-model.mts (#724): reading a design's `## State model`
// section, every missing part, rule ids and the ids Broken on purpose names, path plausibility, the modes at
// design-done, the record it leaves, the gate's decision and the status line.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  STATE_MODEL_MODES,
  STATE_MODEL_PARTS,
  STATE_MODEL_SURFACE,
  SURFACES,
  decideDesignStateModel,
  decideStateModelGate,
  isModelTestPath,
  mergeConfig,
  namesSharedState,
  readStateModel,
  stateModelConfigProblems,
  stateModelGateFiles,
  stateModelLine,
  stateModelMode,
  stateModelProblems,
  stateModelRecordOf,
} from '../factory/lib/core.mts';
import type { DesignStateModel, StateModelGate } from '../factory/lib/core/spec/index.mts';

const TEST_PATH = 'test/orders.model.test.js';
const PARTS: Record<string, string[]> = {
  actors: ['Actors: the checkout request, the payment webhook and the retry job.'],
  state: ['Shared state: the order status and its payment record.'],
  rules: ['Rules:', '- R1: An order is charged at most once.', '- R2: A refunded order never becomes paid again.'],
  test: [`Model test: \`${TEST_PATH}\``],
  broken: ['Broken on purpose:', '- R1: drop the status check before charging; the search finds two charges.'],
  code: ['In the code:', '- R1: an assertion in chargeOrder before it charges.', '- R2: a property test over refund sequences.'],
};
/** A design whose State model holds the named parts (all by default), each part's lines replaceable. */
function design(over: Partial<Record<keyof typeof PARTS, string[]>> = {}, without: string[] = []): string {
  const body = Object.entries({ ...PARTS, ...over }).filter(([k]) => !without.includes(k)).flatMap(([, lines]) => lines);
  return ['# Design: Pay once', '', '## The design', '', 'A queue.', '', '## State model', '', ...body, '', '## Open questions', '', 'None.', ''].join('\n');
}
const rules = (text: string): string[] => stateModelProblems(readStateModel(text)).map((p) => p.rule);
const marked = { surfaces: ['logic', STATE_MODEL_SURFACE] };
const cfgOf = (mode: 'off' | 'flag' | 'block') => mergeConfig(DEFAULT_CONFIG, { stateModel: { mode } });

test('shared-state is a surface, a design trigger by default, and the check flags by default (#724)', () => {
  assert.equal(STATE_MODEL_SURFACE, 'shared-state');
  assert.ok(SURFACES.includes('shared-state'));
  assert.ok(DEFAULT_CONFIG.designTriggers.surfaces.includes('shared-state'));
  assert.deepEqual(DEFAULT_CONFIG.stateModel, { mode: 'flag' });
  assert.deepEqual([...STATE_MODEL_MODES], ['off', 'flag', 'block']);
  assert.deepEqual([...STATE_MODEL_PARTS], ['Actors', 'Shared state', 'Rules', 'Model test', 'Broken on purpose', 'In the code']);
});

test('readStateModel reads each part, the numbered rules and every id Broken on purpose names; fences and other sections are not read', () => {
  const read = readStateModel(design());
  assert.equal(read.found, true);
  assert.equal(read.parts.Actors, 'the checkout request, the payment webhook and the retry job.');
  assert.equal(read.parts['Model test'], `\`${TEST_PATH}\``);
  assert.deepEqual([read.rules, read.broken], [['R1', 'R2'], ['R1']]);
  // Bold labels, list markers and any letter case; a label line inside a fence opens no part.
  const bold = design({ actors: ['- **Actors:** the webhook'], state: ['**SHARED STATE:** the row'], broken: ['Broken on purpose: R2 and R01 break when the guard goes.'] });
  const r2 = readStateModel(bold);
  assert.deepEqual([r2.parts.Actors, r2.parts['Shared state'], r2.broken], ['the webhook', 'the row', ['R2', 'R1']]);
  const fencedOnly = design({ code: ['```', 'In the code: R1 here', '```'] });
  assert.equal(readStateModel(fencedOnly).parts['In the code'], '');
  assert.deepEqual(readStateModel('# Design\n\n## The design\n\nActors: a\n'), readStateModel(null));
  assert.equal(readStateModel('## State models\n\nActors: a\n').found, false);
});

test('stateModelProblems: a complete section has none; the section and each part missing are named, in order', () => {
  assert.deepEqual(rules(design()), []);
  assert.deepEqual(stateModelProblems(readStateModel('# Design\n')), [{ rule: 'section', message: 'design.md has no `## State model` section.' }]);
  assert.deepEqual(stateModelProblems(readStateModel(design({}, ['actors', 'code']))).map((p) => p.message), ['Actors is missing or empty.', 'In the code is missing or empty.']);
  assert.deepEqual(rules(design({}, ['actors', 'state', 'rules', 'test', 'broken', 'code'])), ['part', 'part', 'part', 'part', 'part', 'part']);
  // A label with nothing after it, up to the next label, is empty.
  assert.deepEqual(rules(design({ state: ['Shared state:'] })), ['part']);
});

test('stateModelProblems: rules need ids, Broken on purpose must name one of them, and an unknown id is named', () => {
  assert.deepEqual(rules(design({ rules: ['Rules: an order is charged at most once.'] })), ['rule-ids']);
  assert.deepEqual(rules(design({ broken: ['Broken on purpose: drop the status check.'] })), ['broken-rule']);
  const unknown = stateModelProblems(readStateModel(design({ broken: ['Broken on purpose:', '- R7: drop the check.'] })));
  assert.deepEqual(unknown.map((p) => p.rule), ['broken-rule', 'broken-unknown']);
  assert.equal(unknown[1]?.message, 'Broken on purpose names R7, which the Rules do not list.');
  // One known and one unknown: only the unknown one is a problem. A rule id inside a word (PR12) is not an id.
  assert.deepEqual(rules(design({ broken: ['Broken on purpose: R1 and R9 break; see PR12.'] })), ['broken-unknown']);
  const many = stateModelProblems(readStateModel(design({ broken: ['Broken on purpose: R1 R3 R4 R5 R6 R7 R8'] })));
  assert.equal(many[0]?.message, 'Broken on purpose names R3, R4, R5, R6, R7, and 1 more, which the Rules do not list.');
  // No message quotes the design's text.
  for (const p of stateModelProblems(readStateModel(design({ rules: ['Rules: SECRET-TEXT'], broken: ['Broken on purpose: SECRET-TEXT'] })))) assert.ok(!p.message.includes('SECRET'), p.message);
});

test('isModelTestPath: a relative path to a file, one line, no spaces or dot segments', () => {
  for (const ok of [TEST_PATH, 'order_model_test.go', 'src/__tests__/lease.model.spec.ts', 'tests/test_locks.py']) assert.equal(isModelTestPath(ok), true, ok);
  for (const bad of ['', '/abs/x.test.js', 'C:\\x\\y.test.js', '../x.test.js', 'a/../x.test.js', './x.test.js', 'test/x test.js', 'test/', 'test/model', 'a//b.js', `t/${'x'.repeat(200)}.js`, 'a.js\nb.js', 7, null]) {
    assert.equal(isModelTestPath(bad), false, String(bad));
  }
  assert.deepEqual(rules(design({ test: ['Model test: /tmp/x.test.js'] })), ['model-test-path']);
  assert.deepEqual(rules(design({ test: ['Model test:', TEST_PATH, 'test/other.test.js'] })), ['model-test-path']);
  assert.deepEqual(rules(design({ test: [`Model test: ${TEST_PATH}`] })), []);
});

test('stateModelMode and stateModelConfigProblems read the key, and default to flag', () => {
  assert.deepEqual([stateModelMode(DEFAULT_CONFIG), stateModelMode(cfgOf('block')), stateModelMode({ stateModel: { mode: 'x' } }), stateModelMode(null)], ['flag', 'block', 'flag', 'flag']);
  assert.deepEqual(stateModelConfigProblems({}), []);
  assert.deepEqual(stateModelConfigProblems({ stateModel: { mode: 'off' } }), []);
  assert.deepEqual(stateModelConfigProblems({ stateModel: 'flag' }), ['stateModel must be an object with mode.']);
  assert.deepEqual(stateModelConfigProblems({ stateModel: { mode: 'warn', gate: 1 } }), ['stateModel.gate is not a setting: use mode.', 'stateModel.mode must be one of: off, flag, block.']);
});

test('decideDesignStateModel: a job intake did not mark, or mode off, is never checked', () => {
  assert.equal(namesSharedState(['shared-state']), true);
  assert.equal(namesSharedState(['Shared-State', 'data']), false);
  assert.equal(namesSharedState('shared-state'), false);
  const skip: DesignStateModel = { kind: 'skip' };
  assert.deepEqual(decideDesignStateModel({ surfaces: ['data'], design: '# Design\n' }, DEFAULT_CONFIG), skip);
  assert.deepEqual(decideDesignStateModel({ surfaces: ['data'], design: design() }, cfgOf('block')), skip);
  assert.deepEqual(decideDesignStateModel({ ...marked, design: '# Design\n' }, cfgOf('off')), skip);
  assert.deepEqual(decideDesignStateModel(null, DEFAULT_CONFIG), skip);
});

test('decideDesignStateModel: complete is silent with the record; flag prints, records sloppy work and keeps a plausible path; block refuses', () => {
  assert.deepEqual(decideDesignStateModel({ ...marked, design: design() }, DEFAULT_CONFIG), { kind: 'accept', line: '', sloppy: [], record: { test: TEST_PATH, rules: 2 }, problems: [] });
  const flagged = decideDesignStateModel({ ...marked, design: design({}, ['broken']) }, DEFAULT_CONFIG);
  assert.ok(flagged.kind === 'accept');
  assert.equal(flagged.line, 'State model: 1 problem (stateModel.mode flag), recorded as sloppy work. Intake named the shared-state surface, so the design needs a complete `## State model` section:\n- Broken on purpose is missing or empty.');
  assert.deepEqual([flagged.sloppy, flagged.record], [[{ kind: 'design-state-model-missing', detail: '1 problem' }], { test: TEST_PATH, rules: 2 }]);
  const none = decideDesignStateModel({ ...marked, design: '# Design\n' }, DEFAULT_CONFIG);
  assert.ok(none.kind === 'accept');
  assert.deepEqual([none.sloppy, none.record], [[{ kind: 'design-state-model-missing', detail: '1 problem' }], null]);
  const badPath = decideDesignStateModel({ ...marked, design: design({ test: ['Model test: ../x.js'] }) }, DEFAULT_CONFIG);
  assert.ok(badPath.kind === 'accept' && badPath.record === null);
  const refused = decideDesignStateModel({ ...marked, design: design({}, ['actors', 'test']) }, cfgOf('block'));
  assert.ok(refused.kind === 'refuse');
  assert.equal(refused.message, 'design.md does not pass the State model check (stateModel.mode block). Intake named the shared-state surface, so the design needs a complete `## State model` section: Actors, Shared state, Rules, Model test, Broken on purpose, In the code. Missing:\n- Actors is missing or empty.\n- Model test is missing or empty.');
  assert.equal(decideDesignStateModel({ ...marked, design: design() }, cfgOf('block')).kind, 'accept');
});

test('stateModelRecordOf and stateModelGateFiles read the record back; off, merging and a bad record read nothing', () => {
  assert.deepEqual(stateModelRecordOf({ test: TEST_PATH, rules: 2, extra: 1 }), { test: TEST_PATH, rules: 2 });
  for (const bad of [null, {}, { test: '../x.js', rules: 1 }, { test: TEST_PATH, rules: -1 }, { test: TEST_PATH }]) assert.equal(stateModelRecordOf(bad), null);
  const record = { test: TEST_PATH, rules: 2 };
  assert.deepEqual(stateModelGateFiles(record, DEFAULT_CONFIG), [TEST_PATH]);
  assert.deepEqual([stateModelGateFiles(record, DEFAULT_CONFIG, true), stateModelGateFiles(record, cfgOf('off')), stateModelGateFiles(undefined, DEFAULT_CONFIG)], [[], [], []]);
});

const record = { test: TEST_PATH, rules: 2 };
const gate = (over: object, mode: 'off' | 'flag' | 'block' = 'flag'): StateModelGate => decideStateModelGate({ record, texts: { [TEST_PATH]: 'test()' }, changed: [TEST_PATH], note: '', merging: false, ...over }, cfgOf(mode));

test('decideStateModelGate: present when the diff changes the test or the note cites it; missing and untouched flag once, or fail under block', () => {
  const present = gate({});
  assert.deepEqual([present.pass, present.reason, present.record, present.sloppy], [true, null, { mode: 'flag', test: TEST_PATH, verdict: 'present' }, []]);
  assert.ok(present.section?.startsWith(`## State model\n\nPASS: the model test \`${TEST_PATH}\` the design's State model names is in the worktree, and the diff changes it.`), present.section ?? '');
  const cited = gate({ changed: [], note: `- R1: met. Proven by \`${TEST_PATH}\` ("charges once").` });
  assert.ok(cited.section?.includes('and the build note cites it.'));
  const missing = gate({ texts: { [TEST_PATH]: null } });
  assert.deepEqual([missing.pass, missing.record?.verdict, missing.sloppy], [true, 'missing', [{ kind: 'gate-state-model-missing', detail: 'model test missing' }]]);
  assert.ok(missing.section?.includes('is not in the job\'s worktree at the gated commit.') && missing.section.includes('Warning, not blocking (stateModel.mode: flag).'), missing.section ?? '');
  const untouched = gate({ changed: ['src/a.js'] });
  assert.deepEqual([untouched.pass, untouched.record?.verdict, untouched.sloppy], [true, 'untouched', [{ kind: 'gate-state-model-missing', detail: 'model test not in the diff' }]]);
  const blocked = gate({ texts: {} }, 'block');
  assert.deepEqual([blocked.pass, blocked.record, blocked.sloppy], [false, { mode: 'block', test: TEST_PATH, verdict: 'missing' }, []]);
  assert.equal(blocked.reason, 'The state model test the design names is missing or not part of this job (see "State model" in the gate file). Write it and cite it in the build note.');
  assert.ok(blocked.section?.includes('Blocking (stateModel.mode: block).'));
  assert.equal(gate({}, 'block').pass, true);
});

test('decideStateModelGate: off, merge time and no record read nothing', () => {
  const nothing: StateModelGate = { pass: true, reason: null, section: null, record: null, sloppy: [] };
  assert.deepEqual(gate({ texts: {} }, 'off'), nothing);
  assert.deepEqual(gate({ texts: {}, merging: true }, 'block'), nothing);
  assert.deepEqual(gate({ record: undefined, texts: {} }, 'block'), nothing);
  assert.deepEqual(decideStateModelGate(null, DEFAULT_CONFIG), nothing);
});

test('stateModelLine: the recorded test and rules, and the last gate verdict when there is one', () => {
  assert.equal(stateModelLine({}), null);
  assert.equal(stateModelLine({ stateModel: record }), `state model: ${TEST_PATH}, 2 rules`);
  assert.equal(stateModelLine({ stateModel: { test: TEST_PATH, rules: 1 }, lastGate: { stateModel: { verdict: 'missing' } } }), `state model: ${TEST_PATH}, 1 rule, gate: missing`);
  assert.equal(stateModelLine({ stateModel: record, lastGate: { stateModel: { verdict: 'odd' } } }), `state model: ${TEST_PATH}, 2 rules`);
});
