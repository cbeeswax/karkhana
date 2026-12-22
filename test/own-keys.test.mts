// Keys from outside (#541): a reviewer, stage, reason, budget row or failure key named __proto__, constructor or
// toString is kept and counted like any other, and no object the process shares gains a property.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  budgetSettings,
  chargeUsage,
  computeStats,
  contextReport,
  planJob,
  readRunnerState,
  reviewerYield,
  route,
  stageDurations,
} from '../factory/lib/core.mts';

const KEYS = ['__proto__', 'constructor', 'toString'];
// An object holding `value(key)` under each of KEYS as its own entry.
const table = <T,>(value: (key: string) => T): Record<string, T> => Object.fromEntries(KEYS.map((k) => [k, value(k)]));
const names = (o: object): string[] => Object.getOwnPropertyNames(o).sort();
const PROTO = names(Object.prototype);
const OBJECT = names(Object);
const TO_STRING = names(Object.prototype.toString);
// Checked straight after each call: a failing site changes the process, so nothing is restored.
function untouched() {
  assert.deepEqual(names(Object.prototype), PROTO, 'Object.prototype gained no property');
  assert.deepEqual(names(Object), OBJECT, 'Object gained no property');
  assert.deepEqual(names(Object.prototype.toString), TO_STRING, 'Object.prototype.toString gained no property');
}
const T0 = Date.parse('2026-01-01T00:00:00Z');
const at = (minutes: number): string => new Date(T0 + minutes * 60_000).toISOString();

test('reviewerYield counts a reviewer named __proto__, constructor or toString like any other (#541)', () => {
  const round = table(() => ({ verdict: 'fail' }));
  const r = reviewerYield([{ verdicts: { 1: round, 2: { ...round, toString: { verdict: 'pass' } } } }]);
  untouched();
  assert.deepEqual(r, { ...table(() => ({ runs: 2, fails: 2 })), toString: { runs: 2, fails: 1 } });
});

test('computeStats counts a blocked reason named __proto__, constructor or toString like any other (#541)', () => {
  const history = [...KEYS, ...KEYS].map((note) => ({ stage: 'needs-human', at: at(0), note }));
  const s = computeStats([{ id: 'a', stage: 'needs-human', round: 1, verdicts: {}, history }]);
  untouched();
  assert.deepEqual(s.blockedReasons, table(() => 2));
});

test('computeStats counts reviewer fails under a name of __proto__, constructor or toString like any other (#541)', () => {
  const round = table(() => ({ verdict: 'fail' }));
  const s = computeStats([{ id: 'a', stage: 'merged', round: 2, verdicts: { 1: round, 2: round }, history: [] }]);
  untouched();
  assert.deepEqual(s.reviewerFails, table(() => 2));
});

test('computeStats counts and times a stage named __proto__, constructor or toString like any other (#541)', () => {
  const jobs = [...KEYS, ...KEYS].map((stage, i) => ({ id: `j${i}`, stage, round: 1, verdicts: {}, history: [{ stage, at: at(0) }, { stage: 'merged', at: at(1) }] }));
  const s = computeStats(jobs);
  untouched();
  assert.deepEqual(s.byStage, table(() => 2));
  assert.deepEqual(s.avgStageMs, { ...table(() => 60_000), merged: 0 });
});

test('stageDurations sums a stage named __proto__, constructor or toString like any other (#541)', () => {
  const history = [...KEYS, ...KEYS].map((stage, i) => ({ stage, at: at(i) }));
  const d = stageDurations({ history: [...history, { stage: 'merged', at: at(6) }] });
  untouched();
  assert.deepEqual(d, { ...table(() => 120_000), merged: 0 });
});

test('budgetSettings keeps a job type named __proto__, constructor or toString as its own row (#541)', () => {
  const b = budgetSettings({ budget: { job: Object.fromEntries(KEYS.map((k, i) => [k, { low: 5 + i }])) } });
  untouched();
  assert.deepEqual(b.problems, []);
  assert.equal(Object.getPrototypeOf(b.job), Object.prototype);
  assert.deepEqual(Object.keys(b.job), ['default', ...KEYS]);
  KEYS.forEach((k, i) => assert.deepEqual(Object.hasOwn(b.job, k) && b.job[k], { low: 5 + i }, k));
});

test('readRunnerState keeps a failure key of __proto__, constructor or toString (#541)', () => {
  const entry = { n: 3, at: '2026-12-21T00:00:00Z' };
  const s = readRunnerState(JSON.stringify({ failures: table(() => entry) }), Date.parse('2026-12-21T01:00:00Z'));
  untouched();
  assert.equal(Object.getPrototypeOf(s.failures), Object.prototype);
  assert.deepEqual(s.failures, table(() => entry));
});

test('contextReport reports a stage named __proto__, constructor or toString like any other (#541)', () => {
  const usage = [...KEYS, ...KEYS].map((stage) => ({ stage, context: { toolChars: 10, top: [] } }));
  const r = contextReport([{ usage }]);
  untouched();
  assert.deepEqual(r, { runs: 6, toolChars: 60, byStage: table(() => ({ runs: 2, toolChars: 20, top: [] })) });
});

test('job.mjs refuses a command named __proto__, constructor or toString as unknown (#541)', () => {
  const job = fileURLToPath(new URL('../factory/bin/job.mjs', import.meta.url));
  const root = mkdtempSync(join(tmpdir(), 'factory-own-keys-'));
  try {
    const env = { ...process.env, FACTORY_ROOT: root, FACTORY_NO_GH: '1' };
    for (const cmd of KEYS) {
      const r = spawnSync(process.execPath, [job, cmd], { cwd: root, env, encoding: 'utf8' });
      assert.deepEqual({ code: r.status, stdout: r.stdout, stderr: r.stderr.replace(/\r?\n$/, '') }, { code: 1, stdout: '', stderr: `ERROR: Unknown command "${cmd}". Run: node factory/bin/job.mjs help` }, cmd);
    }
    assert.deepEqual(readdirSync(root), [], 'nothing was written in the throwaway root');
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('chargeUsage counts a stage and a model named __proto__, constructor or toString like any other (#549)', () => {
  const before = [names(Object.prototype), names(Object), names(Object.prototype.toString)];
  const records = KEYS.flatMap((k) => [{ tokens: 50, stage: k, model: k }, { tokens: 25, stage: k, model: k }]);
  const charge = chargeUsage(records, {}, 'tokens');
  assert.deepEqual([names(Object.prototype), names(Object), names(Object.prototype.toString)], before);
  assert.deepEqual(charge.byStage, table(() => 75));
  assert.deepEqual(charge.byModel, table(() => 75));
  assert.equal(charge.spent, 225);
  for (const part of [charge.byStage, charge.byModel]) {
    assert.deepEqual(names(part), [...KEYS].sort());
    assert.equal(Object.getPrototypeOf(part), Object.prototype);
  }
});

test('a risk or type named __proto__, constructor or toString is an unknown name: the medium model and the feature playbook (#557)', () => {
  const unknownRoute = route({ risk: 'no-such-risk', type: 'no-such-type', surfaces: ['ui'] }, DEFAULT_CONFIG);
  // The job as planJob is handed it, title and all.
  const planInput = (type: string) => ({ type, risk: 'low', surfaces: [], title: 't' });
  const unknownPlan = planJob(planInput('no-such-type'), DEFAULT_CONFIG);
  assert.ok(unknownRoute.length > 0);
  assert.ok(unknownRoute.every((r) => r.model === DEFAULT_CONFIG.models.reviewer.medium));
  assert.equal(unknownPlan.approach, DEFAULT_CONFIG.playbooks.feature.approach);
  for (const key of KEYS) {
    assert.deepEqual(route({ risk: key, type: key, surfaces: ['ui'] }, DEFAULT_CONFIG), unknownRoute, key);
    assert.deepEqual(planJob(planInput(key), DEFAULT_CONFIG), unknownPlan, key);
  }
});
