// Tests of factory/lib/core/spec/layer-summary.mts: a project's test strength by layer, read back from what the gate
// records (#725): each job's testLayers, property, dataChange and services entries, its slow fast checks and its
// journey trust flags, and their totals across jobs for stats.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  LAYER_SUMMARY_IDS,
  jobLayerSummary,
  layerSummaryLine,
  layerTotals,
} from '../factory/lib/core.mts';

const cfg = { ...DEFAULT_CONFIG, checks: [{ name: 'unit', cmd: 'npm test', fast: true }, { name: 'e2e', cmd: 'npm run e2e' }], fastCheckMs: 60000 };
const PLAN = { mode: 'flag', form: 'table', layers: { AC1: ['unit'], AC2: ['integration', 'unit'], AC3: ['integration'], AC4: ['property'], AC5: ['journey'] }, problems: [] };

/** A gated job with the given last gate entries beside a passing check record. */
const gated = (id: string, gate: object = {}, extra: object = {}) => ({
  id,
  testPlan: PLAN,
  lastGate: { round: 1, checks: [{ name: 'unit', cmd: 'npm test', set: 'main', pass: true, ms: 500 }], ...gate },
  ...extra,
});
const LAYERS = { mode: 'flag', rule: 'judged', matches: 2, below: 1, cannotTell: 1, verdicts: { AC1: 'matches', AC2: 'matches', AC3: 'below-plan', AC4: 'cannot-tell' } };
const none = { unit: 0, property: 0, integration: 0, model: 0, journey: 0 };

test('jobLayerSummary: criteria proven at each planned layer, below plan, cannot tell and with no cited test', () => {
  const s = jobLayerSummary(gated('j1', { testLayers: LAYERS }), cfg);
  assert.deepEqual(s.layers, { proven: { ...none, unit: 2, integration: 1 }, belowPlan: ['AC3'], cannotTell: ['AC4'], uncited: ['AC5'] });
  assert.equal(s.gated, true);
  assert.equal(s.id, 'j1');
  assert.deepEqual([s.property, s.data, s.journeyFlags, s.slowFastChecks], [null, null, 0, 0]);
  assert.equal(layerSummaryLine(s), 'test layers: proven unit 2, integration 1; below plan AC3; cannot tell AC4; no cited test AC5');
});

test('jobLayerSummary: planned property tests not seen, the data change and services verdicts, mock only', () => {
  const property = { seen: ['AC1'], notSeen: ['AC4'], cannotTell: [] };
  const s = jobLayerSummary(gated('j2', {
    testLayers: { ...LAYERS, verdicts: { AC4: 'matches' }, property },
    dataChange: { mode: 'flag', verdict: 'proven', paths: ['src/db/a.js'], services: { verdict: 'with-services', mocked: 2, files: 2 } },
  }), cfg);
  assert.deepEqual(s.property, property);
  assert.deepEqual(s.data, { verdict: 'proven', services: { verdict: 'with-services', files: 2, mocked: 2, mockOnly: true } });
  assert.deepEqual(s.layers?.proven, { ...none, property: 1 });
  assert.equal(layerSummaryLine(s), 'test layers: proven property 1; no cited test AC1, AC2, AC3, AC5; property not seen AC4; data change proven');
  const partly = jobLayerSummary(gated('j3', { dataChange: { verdict: 'unit-only', services: { verdict: 'no-services', mocked: 1, files: 2 } } }), cfg);
  assert.deepEqual(partly.data, { verdict: 'unit-only', services: { verdict: 'no-services', files: 2, mocked: 1, mockOnly: false } });
  assert.equal(partly.layers, null);
  assert.equal(layerSummaryLine(partly), 'test layers: data change unit-only');
  const noFiles = jobLayerSummary(gated('j4', { dataChange: { verdict: 'proven', services: { verdict: 'no-services', mocked: 0, files: 0 } } }), cfg);
  assert.equal(noFiles.data?.services?.mockOnly, false, 'no cited file is not mock only');
});

test('jobLayerSummary: journey trust flags come from the sloppy work, slow fast checks from the check times and the config', () => {
  const sloppyWork = [{ kind: 'gate-journey-fixed-wait', round: 1 }, { kind: 'gate-journey-single-assertion', round: 2 }, { kind: 'gate-stall' }, 'junk', null];
  const checks = [
    { name: 'unit', cmd: 'npm test', set: 'main', pass: true, ms: 95000 },
    { name: 'unit', cmd: 'npm test', set: 'job', pass: true, ms: 95000 },
    { name: 'e2e', cmd: 'npm run e2e', set: 'main', pass: true, ms: 900000 },
  ];
  const s = jobLayerSummary(gated('j5', { checks }, { sloppyWork }), cfg);
  assert.equal(s.journeyFlags, 2);
  assert.equal(s.slowFastChecks, 1, 'only a main run of a check marked fast counts; the unmarked slow one does not');
  assert.equal(layerSummaryLine(s), 'test layers: 2 journey trust flags; 1 slow fast check');
  assert.equal(jobLayerSummary(gated('j6', { checks }), { ...cfg, checks: ['npm test'] }).slowFastChecks, 0, 'a text check is never fast');
  const one = jobLayerSummary(gated('j7', {}, { sloppyWork: [sloppyWork[0]] }), cfg);
  assert.equal(layerSummaryLine(one), 'test layers: 1 journey trust flag');
});

test('jobLayerSummary: an old job or one never gated has no record, and shows no line', () => {
  const old = jobLayerSummary({ id: 'old', lastGate: { round: 1, checks: [] } }, cfg);
  assert.deepEqual(old, { id: 'old', gated: true, layers: null, property: null, data: null, journeyFlags: 0, slowFastChecks: 0 });
  assert.equal(layerSummaryLine(old), null);
  const never = jobLayerSummary({ id: 'new', sloppyWork: [{ kind: 'gate-journey-fixed-wait' }] }, cfg);
  assert.equal(never.gated, false);
  assert.equal(never.journeyFlags, 1);
  for (const v of [undefined, null, 7, 'job', [], { lastGate: 'x' }]) assert.equal(jobLayerSummary(v, cfg).gated, false);
});

test('jobLayerSummary: anything not well formed in a record is skipped, never thrown on', () => {
  const bad = gated('j8', {
    testLayers: { verdicts: { AC1: 'matches', AC2: 'great', 'bad id with spaces': 'below-plan', AC3: 7, ['x'.repeat(41)]: 'cannot-tell' }, property: { seen: 'AC1', notSeen: [1, 'AC4', 'AC4', 'a\nb'], cannotTell: null } },
    dataChange: { verdict: 'proven', services: { verdict: 'with-services', mocked: 3, files: 2 } },
    checks: 'none',
  }, { testPlan: { layers: { AC1: 'unit', 'no good': ['unit'] } } });
  const s = jobLayerSummary(bad, 'not a config');
  assert.deepEqual(s.layers, { proven: none, belowPlan: [], cannotTell: [], uncited: [] }, 'a plan entry that is no list proves no layer');
  assert.deepEqual(s.property, { seen: [], notSeen: ['AC4'], cannotTell: [] });
  assert.deepEqual(s.data, { verdict: 'proven', services: null }, 'more mocked files than files is not read');
  assert.equal(s.slowFastChecks, 0);
  assert.equal(jobLayerSummary(gated('j9', { testLayers: { verdicts: [] }, dataChange: { verdict: 'not-applicable' } }), cfg).layers, null);
  assert.equal(jobLayerSummary(gated('j9', { dataChange: { verdict: 'not-applicable' } }), cfg).data, null);
  assert.equal(jobLayerSummary({ id: 'a\nb', lastGate: {} }, cfg).id, '', 'an id on more than one line is not shown');
  const hostile = { get lastGate(): never { throw new Error('should not be reached'); } };
  assert.deepEqual(jobLayerSummary(hostile, cfg), { id: '', gated: false, layers: null, property: null, data: null, journeyFlags: 0, slowFastChecks: 0 }, 'a throwing getter is not a job record');
});

test('layerSummaryLine: a long list of criteria stops at the cap with "and N more"', () => {
  const many = Object.fromEntries(Array.from({ length: LAYER_SUMMARY_IDS + 3 }, (_, i) => [`AC${i + 1}`, 'below-plan']));
  const line = layerSummaryLine(jobLayerSummary({ id: 'm', lastGate: { testLayers: { verdicts: many } } }, cfg));
  assert.equal(line, 'test layers: proven none; below plan AC1, AC2, AC3, AC4, AC5, AC6, AC7, AC8, AC9, AC10 and 3 more');
});

test('layerTotals: totals over gated jobs, the unit-only and mock-only job ids, and old jobs as no record', () => {
  const jobs = [
    gated('a', { testLayers: LAYERS, dataChange: { verdict: 'unit-only', services: { verdict: 'no-services', mocked: 0, files: 0 } } }, { sloppyWork: [{ kind: 'gate-journey-fixed-wait' }] }),
    gated('b', { testLayers: { ...LAYERS, property: { seen: ['AC4'], notSeen: [], cannotTell: ['AC9'] } }, dataChange: { verdict: 'proven', services: { verdict: 'with-services', mocked: 1, files: 1 } } }),
    gated('c', { dataChange: { verdict: 'cannot-tell' }, checks: [{ name: 'unit', cmd: 'npm test', set: 'main', pass: false, ms: 70000 }] }),
    { id: 'old', lastGate: { round: 2 } },
    { id: 'ungated', sloppyWork: [{ kind: 'gate-journey-fixed-wait' }] },
    'junk',
  ];
  assert.deepEqual(layerTotals(jobs, cfg), {
    jobs: 4,
    noRecord: 2,
    proven: { ...none, unit: 4, integration: 2 },
    belowPlan: 2,
    cannotTell: 2,
    uncited: 2,
    property: { seen: 1, notSeen: 0, cannotTell: 1 },
    dataChange: { proven: 1, unitOnly: 1, cannotTell: 1, mockOnly: 1, services: { 'with-services': 1, 'no-services': 1, 'services-not-up': 0, 'cannot-tell': 0 } },
    unitOnlyJobs: { ids: ['a'], more: 0 },
    mockOnlyJobs: { ids: ['b'], more: 0 },
    journeyFlags: 1,
    slowFastChecks: 1,
  });
  for (const v of [undefined, null, {}, 'jobs']) assert.equal(layerTotals(v, cfg).jobs, 0);
});

test('layerTotals: the job id lists stop at the cap and count the rest', () => {
  const jobs = Array.from({ length: LAYER_SUMMARY_IDS + 2 }, (_, i) => gated(`job-${i + 1}`, { dataChange: { verdict: 'unit-only', services: { verdict: 'no-services', mocked: 1, files: 1 } } }));
  const t = layerTotals(jobs, cfg);
  assert.deepEqual(t.unitOnlyJobs, { ids: jobs.slice(0, LAYER_SUMMARY_IDS).map((j) => j.id), more: 2 });
  assert.equal(t.mockOnlyJobs.more, 2);
  assert.equal(t.dataChange.unitOnly, LAYER_SUMMARY_IDS + 2);
});
