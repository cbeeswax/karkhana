// Tests of factory/lib/core/budget.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  TOKEN_WEIGHTS,
  budgetAmount,
  budgetGrant,
  budgetHold,
  budgetSettings,
  chargeUsage,
  instanceBudget,
  instanceStop,
  jobBudget,
  mergeConfig,
  weightedTokens,
} from '../factory/lib/core.mts';
import {
  at,
  cfg,
  visits,
} from './core-shared.mts';
import { dig } from '../factory/lib/core/values.mts';


test('budget: charges never null, caps by type and risk, warn and stop, grants, UTC periods and the hold rules (#149)', () => {
  const cfg = mergeConfig(DEFAULT_CONFIG, { budget: { unit: 'usd', job: { default: { low: 10, medium: 20, high: 40 }, docs: { low: 2 } }, instance: { day: 30, month: null } } });
  const rec = (o: Record<string, unknown>) => ({ source: 'transcript', model: 'claude-opus-5-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, stage: 'build', recordedAt: '2026-12-14T10:00:00.000Z', ...o });
  // 1M output tokens: 20 USD priced at Opus, 40 at the ceiling for an unpriced model; legacy at the highest rate.
  const charge = chargeUsage([rec({ output: 1e6 }), rec({ model: 'claude-x', output: 1e6 }), { tokens: 1e6, stage: 'spec' }], dig(cfg, 'pricing'));
  assert.deepEqual([charge.spent, charge.estimated, charge.byStage.build, charge.byStage.spec], [100, 80, 60, 40]);
  const job = (o: Record<string, unknown> = {}) => ({ type: 'feature', risk: 'low', stage: 'build', round: 1, verdicts: {}, usage: [rec({ output: 3e5 })], ...o });
  assert.deepEqual([jobBudget(job(), cfg).state, jobBudget(job({ usage: [rec({ output: 5e5 })] }), cfg).state], ['ok', 'stop']);
  assert.equal(jobBudget(job({ usage: [rec({ output: 4.1e5 })] }), cfg).state, 'warn');
  assert.equal(jobBudget(job({ type: 'docs' }), cfg).cap, 2);
  assert.equal(jobBudget(job({ type: 'docs', risk: 'high' }), cfg).cap, 40, 'a type row falls back to the default row');
  assert.equal(jobBudget(job({ risk: undefined }), cfg).cap, 40, 'before intake: the highest cap');
  assert.equal(jobBudget(job(), DEFAULT_CONFIG).state, 'off');
  const over = job({ usage: [rec({ output: 6e5 })] });
  const overHold = budgetHold(over, cfg);
  assert.ok(overHold);
  assert.match(overHold.reason, /^Spending cap reached: ~\$12\.00 since the job started against the \$10\.00 cap for a low-risk feature job; ~\$12\.00 in all\./);
  assert.equal(budgetHold({ ...over, stage: 'gate' }, cfg), null);
  assert.equal(budgetHold({ ...over, stage: 'review', verdicts: { 1: { code: { verdict: 'pass' } } } }, cfg), null, 'a review round under way finishes');
  const grant = budgetGrant(over, cfg, Date.parse('2026-12-14T11:00:00Z'));
  assert.deepEqual(grant, { at: '2026-12-14T11:00:00.000Z', spent: 12, unit: 'usd' });
  assert.equal(jobBudget({ ...over, budgetGrants: [grant] }, cfg).windowSpent, 0);
  assert.equal(jobBudget({ ...over, budgetGrants: [{ spent: 'x' }] }, cfg).state, 'stop', 'a malformed grant opens nothing');
  const inst = instanceBudget([over, job({ usage: [rec({ output: 1e6, recordedAt: '2026-12-13T23:59:00Z' })] })], cfg, Date.parse('2026-12-14T12:00:00Z'));
  assert.deepEqual([inst.day.spent, inst.day.state, inst.month.state, inst.state, inst.day.resetsAt], [12, 'ok', 'off', 'ok', '2026-12-15T00:00:00.000Z']);
  assert.equal(instanceStop(inst), null);
  const dayStop = instanceStop(instanceBudget([job({ usage: [rec({ output: 2e6 })] })], cfg, Date.parse('2026-12-14T12:00:00Z')));
  assert.ok(dayStop !== null);
  assert.match(dayStop, /^The day budget of this checkout is spent: ~\$40\.00 of \$30\.00/);
  assert.deepEqual(budgetSettings({ budget: { warnAt: 2, instance: { day: -1 } } }).problems.length, 2);
});

test('budget in weighted tokens and agent runs: plan-neutral limits that every CLI can be held to (#149)', () => {
  assert.deepEqual(TOKEN_WEIGHTS, { input: 1, output: 5, cacheRead: 0.05, cacheWrite5m: 1.25, cacheWrite1h: 2 });
  assert.equal(weightedTokens({ source: 'transcript', input: 10, output: 10, cacheRead: 1000, cacheWrite: 100, cacheWrite1h: 20 }), 250);
  assert.deepEqual([weightedTokens({ tokens: 400 }), weightedTokens(null), weightedTokens({ source: 'transcript', cacheWrite: 1, cacheWrite1h: 9 })], [400, 0, 2]);
  assert.deepEqual([budgetAmount(5.02e6, 'tokens'), budgetAmount(1.5e9, 'tokens'), budgetAmount(850, 'tokens'), budgetAmount(3, 'usd'), budgetAmount(NaN, 'usd')],
    ['5.0M weighted tokens', '1.50B weighted tokens', '850 weighted tokens', '~$3.00', '~$0.00']);

  const cfg = mergeConfig(DEFAULT_CONFIG, { budget: { job: { default: { low: 1000, medium: 1000, high: 1000 } }, runs: { job: 3, day: 2 } } });
  const at = (h: string) => `2026-12-14T${h}:00:00.000Z`;
  const rec = (o: Record<string, unknown>) => ({ source: 'transcript', model: 'gpt-5', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, stage: 'build', recordedAt: at('09'), ...o });
  const job = (o: Record<string, unknown> = {}) => ({ type: 'feature', risk: 'low', stage: 'build', round: 1, verdicts: {}, usage: [], history: [], ...o });
  // Any model is measured: a model no price list holds weighs the same as any other.
  const spender = job({ usage: [rec({ output: 300 })] });
  const b = jobBudget(spender, cfg);
  assert.deepEqual([b.unit, b.windowSpent, b.cap, b.spendState, b.state, b.estimated], ['tokens', 1500, 1000, 'stop', 'stop', 0]);
  const spenderHold = budgetHold(spender, cfg);
  assert.ok(spenderHold);
  assert.match(spenderHold.reason, /^Spending cap reached: 1\.5k weighted tokens since the job started against the 1\.0k weighted tokens cap for a low-risk feature job; 1\.5k weighted tokens in all\. By stage: build 1\.5k weighted tokens\. By model: gpt-5 1\.5k/);
  assert.equal(jobBudget(job({ usage: [{ tokens: 200, stage: 'spec' }] }), cfg).estimated, 200, 'an unsplit number is an estimate');

  // A CLI that reports no tokens is still held by its runs: one per visit to an agent stage; the gate is code.
  const visits = ['intake', 'spec', 'gate', 'build'].map((stage, i) => ({ stage, at: at(`0${i + 1}`) }));
  const runner = job({ history: visits });
  assert.deepEqual([jobBudget(runner, cfg).runs, jobBudget(runner, cfg).state], [{ count: 3, cap: 3, state: 'stop' }, 'stop']);
  const runnerHold = budgetHold(runner, cfg);
  assert.ok(runnerHold);
  assert.match(runnerHold.reason, /^Agent run limit reached: 3 runs since the job started against the limit of 3 for one job\./);
  const granted = { ...runner, budgetGrants: [budgetGrant(runner, cfg, Date.parse(at('05')))] };
  assert.deepEqual([granted.budgetGrants[0]?.unit, jobBudget(granted, cfg).runs.count, budgetHold(granted, cfg)], ['tokens', 0, null]);
  assert.deepEqual(budgetGrant(spender, cfg, Date.parse(at('10'))), { at: at('10'), spent: 1500, unit: 'tokens' });
  assert.equal(jobBudget({ ...spender, budgetGrants: [{ at: at('10'), spent: 1500, unit: 'usd' }] }, cfg).windowSpent, 0, 'a grant counts by time, whatever unit it was made in');

  const inst = instanceBudget([runner, job({ history: [{ stage: 'spec', at: '2026-12-13T23:00:00Z' }] })], cfg, Date.parse(at('12')));
  assert.deepEqual([inst.unit, inst.runs.spent, inst.runs.cap, inst.runs.state, inst.state], ['tokens', 3, 2, 'stop', 'stop']);
  const runsStop = instanceStop(inst);
  assert.ok(runsStop !== null);
  assert.match(runsStop, /^This checkout ran 3 agent runs today, its limit of 2 \(resets 2026-12-15T00:00:00\.000Z\)\./);
  assert.deepEqual(budgetSettings({ budget: { unit: 'euros', runs: { job: 1.5 } } }).problems, [
    'budget.unit is "euros", not tokens or usd; using "tokens".', 'budget.runs.job is 1.5, not a whole number above 0 or null; using null.']);
});
