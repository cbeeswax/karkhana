// Tests of factory/lib/core/dashboard.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONFIG_KEYS_BEYOND_DEFAULTS,
  DASHBOARD_SETTINGS,
  DEFAULT_CONFIG,
  applySettings,
  dashboardSummary,
  formatConfig,
  mergeConfig,
  settingValue,
  settingsProblems,
} from '../factory/lib/core.mts';
import {
  at,
  ok,
} from './core-shared.mts';


// ---------------------------------------------------------------- the dashboard's summary and settings

const DB_NOW = Date.parse('2026-12-14T12:00:00Z');
const dbRec = (at: string, output: number) => ({ source: 'transcript', model: 'claude-opus-5-5', input: 0, output, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, stage: 'build', recordedAt: at });
const dbJob = (id: string, stage: string, created: string, ended: string | null, o: Record<string, unknown> = {}) => ({ id, title: id, stage, createdAt: created, round: 1, gateFailures: 0, usage: [],
  history: [{ stage: 'intake', at: created }, ...(ended ? [{ stage, at: ended }] : [])], ...o });
const DB_JOBS = [
  dbJob('a', 'merged', '2026-12-10T10:00:00Z', '2026-12-10T12:00:00Z', { mergedBy: 'approver', usage: [dbRec('2026-12-10T11:00:00Z', 1e6)] }),
  dbJob('b', 'merged', '2026-12-12T08:00:00Z', '2026-12-12T12:00:00Z', { mergedBy: 'human', round: 2, pr: { url: 'https://example.test/pr/2' } }),
  dbJob('c', 'rejected', '2026-12-11T08:00:00Z', '2026-12-11T09:00:00Z'),
  dbJob('d', 'merged', '2026-11-01T08:00:00Z', '2026-11-01T09:00:00Z', { mergedBy: 'human' }),
  dbJob('e', 'needs-human', '2026-12-14T08:00:00Z', '2026-12-14T10:00:00Z', { waitingFor: 'budget', blockedReason: 'Spending cap reached.' }),
  dbJob('f', 'needs-human', '2026-12-13T08:00:00Z', '2026-12-13T10:00:00Z', { waitingFor: 'plan' }),
  dbJob('g', 'build', '2026-12-14T09:00:00Z', null),
];

test('dashboardSummary: windows, rates, time to ship, attention oldest first, twelve weeks and recent merges', () => {
  const s = dashboardSummary(DB_JOBS, mergeConfig(DEFAULT_CONFIG, { budget: { unit: 'usd' } }), DB_NOW);
  assert.deepEqual(s.current, { merged: 2, rejected: 1, successRate: 2 / 3, autonomy: 0.5, firstPass: 0.5, cycleMs: 3 * 3_600_000, costPerMerge: 10, spend: 20 });
  assert.deepEqual([s.previous.merged, s.previous.rejected, s.previous.spend], [1, 0, 0]);
  assert.deepEqual(s.attention.map((a) => [a.id, a.waitingFor, a.ageMs]), [['f', 'plan', 26 * 3_600_000], ['e', 'budget', 2 * 3_600_000]]);
  assert.deepEqual([s.inFlight.build, s.active], [1, 1]);
  assert.equal(s.weeks.length, 12);
  assert.deepEqual(s.weeks.at(-1), { week: '2026-12-14', started: 2, merged: 0, rejected: 0, spend: 0 });
  assert.deepEqual(s.weeks.at(-2), { week: '2026-12-07', started: 4, merged: 2, rejected: 1, spend: 20 });
  assert.deepEqual(s.recent.map((r) => [r.id, r.mergedBy, r.cost, r.pr]), [['b', 'human', 0, 'https://example.test/pr/2'], ['a', 'approver', 20, null], ['d', 'human', 0, null]]);
  assert.deepEqual([s.totals.jobs, s.totals.merged, s.totals.spend, s.budget.state], [7, 3, 20, 'off']);
  assert.deepEqual(s.spendBy.stage, { build: 20 });
  assert.deepEqual(s.jobSpend, { a: 20, b: 0, c: 0, d: 0, e: 0, f: 0, g: 0 });
  const tok = dashboardSummary(DB_JOBS, DEFAULT_CONFIG, DB_NOW);
  assert.deepEqual([tok.unit, tok.current.spend, tok.totals.spend], ['tokens', 5e6, 5e6], 'weighted tokens are the default: 1M output weighs 5M');
  const empty = dashboardSummary([null, 7, {}, { stage: 'merged', history: 'x', usage: 'x' }], undefined, DB_NOW);
  assert.deepEqual([empty.current.merged, empty.current.successRate, empty.current.cycleMs, empty.attention.length], [0, null, null, 0]);
  assert.equal(dashboardSummary(undefined, null, DB_NOW).totals.jobs, 0);
});

test('settingsProblems and applySettings: the form changes only its own settings, each checked for shape and range', () => {
  const repo = JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
  assert.deepEqual(settingsProblems(repo), [], 'this repository\'s own config saves');
  assert.deepEqual(settingsProblems([]), ['The config must be a JSON object.']);
  assert.deepEqual(settingsProblems({ concurency: 2, $schema: 'x', modelEvidence: {} }), ['Unknown setting "concurency".']);
  assert.deepEqual(settingsProblems({ concurrency: 0, approval: { autoMerge: 'yes', escalateRisk: ['huge'] }, budget: { instance: { day: -5 } }, models: { spec: 'rm -rf' } }), [
    'Jobs at once must be from 1 to 20.', 'Merge without a person must be on or off.', 'Escalate risk may hold only low, medium, high.',
    'Budget per day must be above 0, or empty for no cap.', 'Spec must be a short name of letters, digits, dots, dashes or slashes.']);
  const before = { concurrency: 3, approval: { autoMerge: false } };
  const ok = applySettings(before, { concurrency: 5, 'approval.autoMerge': true, 'budget.job.default.low': 12.5, 'budget.instance.day': null, 'models.spec': 'claude-opus-5-5' });
  assert.deepEqual(ok, { problems: [], cfg: { concurrency: 5, approval: { autoMerge: true }, budget: { job: { default: { low: 12.5 } }, instance: { day: null } }, models: { spec: 'claude-opus-5-5' } } });
  assert.deepEqual(before, { concurrency: 3, approval: { autoMerge: false } }, 'the input is not changed');
  assert.deepEqual(applySettings(before, { checks: [], concurrency: 2.5, 'approval.mergeMethod': 'fast' }).problems,
    ['"checks" cannot be changed from the form.', 'Jobs at once must be a whole number.', 'Merge method must be one of squash, merge, rebase.']);
  assert.deepEqual(applySettings(null, {}).problems, ['Nothing to apply.']);
  assert.deepEqual([settingValue({}, 'concurrency'), settingValue({ concurrency: 7 }, 'concurrency'), settingValue({}, 'records.branch')], [DEFAULT_CONFIG.concurrency, 7, 'factory-records']);
  for (const s of DASHBOARD_SETTINGS) assert.notEqual(settingValue({}, s.path), undefined, `${s.path} has a default`);
});

test('formatConfig: the same value as JSON, short parts on one line, and the same text every time', () => {
  const repo = JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
  const text = formatConfig(repo);
  assert.deepEqual(JSON.parse(text), repo);
  assert.equal(formatConfig(JSON.parse(text)), text);
  assert.equal(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n'), text, 'the committed config is in this format, so a save from the dashboard shows only its change');
  assert.equal(formatConfig({ a: [1, 2], b: { c: 'x, y' }, d: {}, e: [] }), '{ "a": [1, 2], "b": { "c": "x, y" }, "d": {}, "e": [] }\n');
  const long = { list: Array.from({ length: 30 }, (_, i) => `item-${i}`) };
  assert.ok(formatConfig(long).split('\n').every((l) => l.length <= 100));
  assert.equal(formatConfig(long, 1000).split('\n').length, 2);
});

test('every top-level config key the factory reads is known to the settings check, so a valid config always saves', () => {
  const known = new Set<string | undefined>([...Object.keys(DEFAULT_CONFIG), ...CONFIG_KEYS_BEYOND_DEFAULTS]);
  const unknown = new Set<string>();
  const walk = (dir: string): void => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, f.name);
      if (f.isDirectory()) walk(p);
      // skills.mts calls the skills section cfg. A typed file reads a key as dig(cfg, '<key>', ...) (#562).
      else if (/\.m[jt]s$/.test(f.name) && f.name !== 'skills.mts') for (const m of readFileSync(p, 'utf8').matchAll(/(?<![.\w])cfg\??\.([a-zA-Z]+)|\bdig\(cfg, '([a-zA-Z]+)'/g)) if (!known.has(m[1] ?? m[2])) unknown.add(`${m[1] ?? m[2]} (${f.name})`);
    }
  };
  walk(fileURLToPath(new URL('../factory', import.meta.url)));
  assert.deepEqual([...unknown], []);
});
