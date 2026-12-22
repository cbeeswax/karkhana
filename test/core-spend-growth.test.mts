// Tests of code growth, its monthly stats and the size budget, in factory/lib/core/spend/growth.mts, growth-stats.mts and size-budget.mts (split from core-spend.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import type { RepoSize } from '../factory/lib/core/spend/index.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { Job } from '../factory/lib/core/types.mts';
import {
  DEFAULT_CONFIG,
  computeStats,
  decideApproval,
  decideApprover,
  growthConfigProblems,
  growthOf,
  growthRules,
  growthStats,
  growthStatus,
  readSizeEstimate,
  repoSizeFrom,
  sizeBudget,
  sizeBudgetReason,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import {
  DASHBOARD,
  GR_LF,
  grThrows,
  loadGrowthTrend,
} from './core-shared.mts';


// ---------------------------------------------------------------- code growth (#110)

const GR_TAB = String.fromCharCode(9);
const GR_NUL = String.fromCharCode(0);
const GR_CR = String.fromCharCode(13);
const grRec = (added: string, removed: string, path: string): string => added + GR_TAB + removed + GR_TAB + path + GR_NUL;
const GR_NUMSTAT = grRec('3', '0', 'a.js') + grRec('-', '-', 'img.png') + grRec('10', '0', 'package-lock.json')
  + grRec('2', '0', 'dir/b c.md') + grRec('-', '-', 'a/logo.min.png');
const grMerged = (at: string): { stage: string; at: string }[] => [{ stage: 'build', at: '2026-09-01T00:00:00.000Z' }, { stage: 'merged', at }];
const GR_JOBS: unknown[] = [
  { id: 'ga', stage: 'merged', history: grMerged('2026-10-05T10:00:00.000Z'), estimate: { added: 100, removed: 0, specRound: 1 },
    lastGate: { stats: { files: 3, added: 400, removed: 350 } },
    repoSize: { commit: 'a'.repeat(40), files: 10, lines: 1000, binary: 0, at: '2026-10-05T09:59:59.000Z' } },
  { id: 'gb', stage: 'merged', history: grMerged('2026-10-20T00:00:00.000Z'), estimate: { added: 300, removed: 20, specRound: 2 },
    lastGate: { stats: { files: 2, added: 320, removed: 20 } },
    repoSize: { commit: 'b'.repeat(40), files: 12, lines: 1400, binary: 1, at: '2026-10-20T00:00:00.000Z' } },
  { id: 'gc', stage: 'merged', history: grMerged('2026-12-01T00:00:00.000Z'),
    lastGate: { stats: { files: 1, added: 90, removed: 10 } },
    repoSize: { commit: 'c'.repeat(40), files: 13, lines: 1600, binary: 1, at: '2026-11-30T23:59:59.000Z' } },
  { id: 'gd', stage: 'merged', history: grMerged('2026-12-03T00:00:00.000Z'), estimate: { added: 0, removed: 0, specRound: 1 },
    lastGate: { stats: { files: 1, added: 150, removed: 0 } } },
  { id: 'ge', stage: 'review', history: [], estimate: { added: 100, removed: 0, specRound: 1 },
    lastGate: { stats: { files: 1, added: 50, removed: 80 } } },
  { id: 'gf', stage: 'merged', history: grMerged('2026-12-02T00:00:00.000Z'),
    lastGate: { conflict: true, stats: { files: 0, added: 0, removed: 0 } } },
  { id: 'gg', stage: 'merged', history: [{ stage: 'merged', at: 'yesterday' }],
    lastGate: { stats: { files: 1, added: 10, removed: 0 } } },
  null,
  7,
];
const GR_STATS = {
  merged: 6, measured: 5, estimated: 3, added: 970, removed: 380, net: 590, netPerJob: 118,
  over: [
    { id: 'gd', estimate: { added: 0, removed: 0 }, actual: { added: 150, removed: 0, net: 150 }, factor: null, excess: 150 },
    { id: 'ga', estimate: { added: 100, removed: 0 }, actual: { added: 400, removed: 350, net: 50 }, factor: 4, excess: 300 },
  ],
  repo: { first: { at: '2026-10-05T09:59:59.000Z', lines: 1000, files: 10 }, last: { at: '2026-11-30T23:59:59.000Z', lines: 1600, files: 13 } },
  byMonth: [
    { month: '2026-10', merged: 2, measured: 2, net: 350, netPerJob: 175, repoLines: 1400, repoDelta: null, outsideNet: null },
    { month: '2026-11', merged: 0, measured: 0, net: 0, netPerJob: null, repoLines: null, repoDelta: null, outsideNet: null },
    { month: '2026-12', merged: 3, measured: 2, net: 230, netPerJob: 115, repoLines: 1600, repoDelta: 200, outsideNet: -30 },
  ],
  undated: 1,
  dropped: 0,
};
const GR_EMPTY = { merged: 0, measured: 0, estimated: 0, added: 0, removed: 0, net: 0, netPerJob: null, over: [], repo: { first: null, last: null }, byMonth: [], undated: 0, dropped: 0 };
const GR_SPEC_LINES = ['# Spec: sized', '', '## Plan', '1. Do it.', '', '## Size estimate', '- Added: 420', '- Removed: 60', '', '## Test plan', 'Unit tests.'];
const grSpec = (lines: readonly string[]): string => lines.join(GR_LF) + GR_LF;
const GR_SPEC = grSpec(GR_SPEC_LINES);
// GR_SPEC with its line `from` replaced by `to` (a list of lines, possibly empty).
const grSwap = (from: string, ...to: string[]): string => {
  const i = GR_SPEC_LINES.indexOf(from);
  assert.ok(i >= 0, from);
  return grSpec([...GR_SPEC_LINES.slice(0, i), ...to, ...GR_SPEC_LINES.slice(i + 1)]);
};
const grJob = (ea: number, er: number, sa: number, sr: number): Job => ({ estimate: { added: ea, removed: er, specRound: 1 }, lastGate: { stats: { files: 1, added: sa, removed: sr } } });
// A job record of GR_JOBS: an object, which is all computeStats reads of it before its own checks.
const isJobRecord = (x: unknown): x is Job => isPlain(x);
const GR_NONE = { estimate: null, actual: null, verdict: 'no-actual', factor: null, excess: null };

test('growth is the last config key, and growthRules takes each usable value and defaults the rest (#110 AC1)', () => {
  const d = { overFactor: 2, minExcess: 150 };
  assert.deepEqual(DEFAULT_CONFIG.growth, { ...d, budget: null }, 'growth.budget is off by default (#510)');
  assert.deepEqual(Object.keys(DEFAULT_CONFIG).slice(-2), ['growth', 'runner']);
  assert.deepEqual(growthRules(undefined), d);
  assert.deepEqual(growthRules({}), d);
  assert.deepEqual(growthRules({ overFactor: 3, minExcess: 0 }), { overFactor: 3, minExcess: 0 });
  assert.deepEqual(growthRules({ overFactor: 1.01 }), { overFactor: 1.01, minExcess: 150 });
  for (const overFactor of [1, Infinity, '3', NaN]) assert.equal(growthRules({ overFactor }).overFactor, 2, String(overFactor));
  for (const minExcess of [2.5, -1, 9007199254740992, '10']) assert.equal(growthRules({ minExcess }).minExcess, 150, String(minExcess));
  assert.deepEqual(growthRules({ overFactor: 3, minExcess: 'x' }), { overFactor: 3, minExcess: 150 });
});

test('growthRules never throws: other values give the defaults, a throwing getter costs only its own value (#110 AC2)', () => {
  for (const raw of [null, [null], 7, 'x']) assert.deepEqual(growthRules(raw), { overFactor: 2, minExcess: 150 }, JSON.stringify(raw));
  assert.deepEqual(growthRules({ get overFactor() { return grThrows(); }, minExcess: 10 }), { overFactor: 2, minExcess: 10 });
});

// Every spec text AC3 accepts, with the estimate it gives.
const GR_ACCEPTED: [string, { added: number; removed: number }][] = [
  [GR_SPEC, { added: 420, removed: 60 }],
  [grSwap('## Size estimate', '## size ESTIMATE  '), { added: 420, removed: 60 }],
  [GR_SPEC.split(GR_LF).join(GR_CR + GR_LF), { added: 420, removed: 60 }],
  [grSpec(GR_SPEC_LINES.map((l) => (l === '- Added: 420' ? '* added:420' : l === '- Removed: 60' ? `-${GR_TAB}Removed :${GR_TAB}60` : l))), { added: 420, removed: 60 }],
  [grSwap('- Added: 420', `- Added: 420${GR_TAB}`), { added: 420, removed: 60 }],
  [grSpec([...GR_SPEC_LINES, '## Size estimate', '- Added: 1', '- Removed: 1']), { added: 420, removed: 60 }],
  [grSwap('- Added: 420', '- Added: 007'), { added: 7, removed: 60 }],
  [grSwap('- Added: 420', '- Added: 0'), { added: 0, removed: 60 }],
];

test('readSizeEstimate reads the first Size estimate section: heading case, CRLF, item spelling and trailing blanks (#110 AC3)', () => {
  for (const [text, estimate] of GR_ACCEPTED) assert.deepEqual(readSizeEstimate(text), { estimate, problem: null }, JSON.stringify(text));
});

test('readSizeEstimate names the first rule a spec breaks, Added before Removed (#110 AC4)', () => {
  const noSection = 'no ## Size estimate section';
  const notWhole = 'the Added: value is not a whole number of lines';
  const rows: [string, string][] = [
    [grSpec(GR_SPEC_LINES.filter((l) => !['## Size estimate', '- Added: 420', '- Removed: 60'].includes(l))), noSection],
    [grSwap('## Size estimate', '### Size estimate'), noSection],
    [grSpec(GR_SPEC_LINES.flatMap((l) => (l === '## Size estimate' ? ['```', l] : l === '- Removed: 60' ? [l, '```'] : [l]))), noSection],
    [grSwap('- Added: 420', '  - Added: 420'), 'no Added: item'],
    [grSwap('- Added: 420', '```', '- Added: 420', '```'), 'no Added: item'],
    [grSpec([...GR_SPEC_LINES.filter((l) => l !== '- Added: 420'), '- Added: 420']), 'no Added: item'],
    [grSwap('- Added: 420', '- Added: 420', '- Added: 5'), 'more than one Added: item'],
    ...['~420', '1,000', '400-450', '9007199254740992', '', `420${String.fromCharCode(0xa0)}`, `4${GR_CR}5`]
      .map((v): [string, string] => [grSwap('- Added: 420', `- Added:${v === '' ? '' : ' '}${v}`), notWhole]),
    [grSwap('- Removed: 60'), 'no Removed: item'],
    [grSwap('- Removed: 60', '- Removed: -60'), 'the Removed: value is not a whole number of lines'],
    [grSpec(GR_SPEC_LINES.filter((l) => l !== '- Removed: 60').map((l) => (l === '- Added: 420' ? '- Added: ~420' : l))), notWhole],
  ];
  for (const [text, problem] of rows) assert.deepEqual(readSizeEstimate(text), { estimate: null, problem }, JSON.stringify(text));
});

test('readSizeEstimate never throws: anything but text is not text (#110 AC5)', () => {
  for (const spec of [null, [null], 7, undefined]) assert.deepEqual(readSizeEstimate(spec), { estimate: null, problem: 'not text' }, String(spec));
  assert.deepEqual(readSizeEstimate(''), { estimate: null, problem: 'no ## Size estimate section' });
});

test('repoSizeFrom counts the files and text lines of a numstat listing, generated files left out (#110 AC6)', () => {
  const size = (files: number, lines: number, binary: number): RepoSize => ({ files, lines, binary });
  for (const cfg of [DEFAULT_CONFIG, null, { slop: { generated: 'x' } }]) assert.deepEqual(repoSizeFrom(GR_NUMSTAT, cfg), size(3, 5, 1), JSON.stringify(cfg));
  assert.deepEqual(repoSizeFrom(GR_NUMSTAT, { slop: { generated: [] } }), size(5, 15, 2));
  assert.deepEqual(repoSizeFrom(GR_NUMSTAT, { slop: { generated: ['**/*.md'] } }), size(4, 13, 2));
  assert.deepEqual(repoSizeFrom('', DEFAULT_CONFIG), size(0, 0, 0));
  assert.deepEqual(repoSizeFrom(grRec('3', '0', 'a.js').slice(0, -1), DEFAULT_CONFIG), size(1, 3, 0));
  assert.deepEqual(repoSizeFrom(grRec('1', '0', `a${GR_TAB}b`), DEFAULT_CONFIG), size(1, 1, 0));
});

test('repoSizeFrom gives null on a malformed record, and never throws (#110 AC7)', () => {
  const malformed = [grRec('3', '0', ''), `3${GR_TAB}0${GR_NUL}`, grRec('x', '0', 'a'), grRec('-', '0', 'a'), grRec('-3', '0', 'a'),
    grRec('3', '0', 'a') + GR_NUL + grRec('1', '0', 'b'), grRec('x', '0', 'package-lock.json')];
  for (const text of malformed) assert.equal(repoSizeFrom(text, DEFAULT_CONFIG), null, JSON.stringify(text));
  assert.deepEqual(repoSizeFrom(grRec('-', '-', 'a/logo.min.png'), DEFAULT_CONFIG), { files: 0, lines: 0, binary: 0 });
  assert.equal(repoSizeFrom(null, DEFAULT_CONFIG), null);
  assert.equal(repoSizeFrom([null], DEFAULT_CONFIG), null);
  assert.deepEqual(repoSizeFrom(GR_NUMSTAT, [null]), { files: 3, lines: 5, binary: 1 });
  assert.equal(repoSizeFrom(GR_NUMSTAT, { get slop() { return grThrows(); } }), null);
});

test('size budget (#510): a job that adds lines past growth.budget needs a human at approval; shrinking never does', () => {
  const on = (budget: unknown): Omit<Config, 'growth'> & { growth: Omit<Config['growth'], 'budget'> & { budget: unknown } } => ({ ...DEFAULT_CONFIG, growth: { ...DEFAULT_CONFIG.growth, budget } });
  assert.equal(DEFAULT_CONFIG.growth.budget, null, 'off by default');
  assert.deepEqual([null, 0, -5, 1.5, '900', NaN, undefined].map((b) => sizeBudget(on(b))), [null, null, null, null, null, null, null]);
  assert.deepEqual([sizeBudget(on(1)), sizeBudget(on(1000)), sizeBudget(null), sizeBudget({ growth: 7 })], [1, 1000, null, null]);
  // Config check: absent and null pass; anything else that is not a whole number of 1 or more is named.
  assert.deepEqual([growthConfigProblems(DEFAULT_CONFIG), growthConfigProblems({}), growthConfigProblems(on(500))], [[], [], []]);
  assert.deepEqual(growthConfigProblems(on(0)), ['growth.budget must be null or a whole number of lines, 1 or more (it is 0).']);
  assert.deepEqual(growthConfigProblems(on('1000')), ['growth.budget must be null or a whole number of lines, 1 or more (it is "1000").']);
  const grows = grJob(10, 0, 40, 10);
  const shrinks = grJob(10, 0, 5, 30);
  const reason = (job: unknown, lines: number | null, cfg: unknown = on(1000)): string | null => sizeBudgetReason({ job, size: lines === null ? null : { files: 3, lines, binary: 0 } }, cfg);
  assert.equal(reason(grows, 1200, DEFAULT_CONFIG), null, 'budget off');
  assert.equal(reason(grows, 1000), null, 'at the budget is within it');
  assert.equal(reason(grows, 1001), 'The merge brings the repository to 1001 lines, over growth.budget (1000); this job adds 30 net. Approve it and raise growth.budget with the reason, or send it back for a smaller change');
  assert.equal(reason(shrinks, 5000), null, 'a job that removes lines is never held');
  assert.equal(reason(grJob(0, 0, 7, 7), 5000), null, 'net 0 is not growth');
  const unread = reason({ lastGate: null }, 5000);
  assert.ok(typeof unread === 'string');
  assert.match(unread, /^The merge brings the repository to 5000 lines, over growth\.budget \(1000\); its net lines could not be read\./);
  // On with no usable size: fail closed.
  for (const size of [null, { lines: -1 }, { lines: '9' }, 7]) {
    assert.equal(sizeBudgetReason({ job: grows, size }, on(1000)), "The repository's size at this job's head could not be measured, so growth.budget (1000 lines) was not checked", JSON.stringify(size));
  }
  assert.equal(sizeBudgetReason(undefined, on(1000)), "The repository's size at this job's head could not be measured, so growth.budget (1000 lines) was not checked");
  // growthRules keeps its two keys; the budget is read on its own.
  assert.deepEqual(growthRules(on(1000).growth), { overFactor: 2, minExcess: 150 });
  // decideApprover and decideApproval both carry the reason; without a size, the old calls are unchanged when the budget is off.
  // on(1000) with the budget's type kept, as the approval rules take a whole config.
  const onBudget = (budget: number): Config => ({ ...DEFAULT_CONFIG, growth: { ...DEFAULT_CONFIG.growth, budget } });
  const cfg = { ...onBudget(1000), approval: { ...DEFAULT_CONFIG.approval, auditRate: 0, autoMerge: true, escalatePaths: [], escalateRisk: [] } };
  const job = { id: 'j1', risk: 'low', ...grows, lastGate: { ...grows.lastGate, checks: [{ cmd: 'npm test' }] } };
  const big = { files: 3, lines: 1500, binary: 0 };
  assert.deepEqual(decideApprover({ job, files: ['src/a.js'], size: big }, cfg).reasons, [reason(grows, 1500)]);
  assert.deepEqual(decideApproval({ job, recommendation: 'merge', files: ['src/a.js'], size: big }, cfg), { merge: false, reasons: [reason(grows, 1500)] });
  assert.equal(decideApproval({ job, recommendation: 'merge', files: ['src/a.js'], size: { ...big, lines: 900 } }, cfg).merge, true);
  assert.equal(decideApproval({ job, recommendation: 'merge', files: ['src/a.js'] }, { ...cfg, growth: DEFAULT_CONFIG.growth }).merge, true);
});

test('growthOf compares added lines with the estimate: over past both minExcess and overFactor (#110 AC8)', () => {
  const rows: [[number, number, number, number], string, number | null, number][] = [
    [[100, 0, 400, 350], 'over', 4, 300],
    [[100, 500, 100, 900], 'within', 1, 0],
    [[100, 0, 249, 0], 'within', 2.49, 149],
    [[100, 0, 250, 0], 'over', 2.5, 150],
    [[200, 0, 400, 0], 'within', 2, 200],
    [[200, 0, 401, 0], 'over', 2.005, 201],
    [[0, 0, 150, 0], 'over', null, 150],
    [[0, 0, 149, 0], 'within', null, 149],
    [[10, 0, 30, 0], 'within', 3, 20],
  ];
  for (const [counts, verdict, factor, excess] of rows) {
    const g = growthOf(grJob(...counts), DEFAULT_CONFIG.growth);
    assert.deepEqual([g.verdict, g.factor, g.excess], [verdict, factor, excess], counts.join('/'));
    assert.deepEqual(g.estimate, { added: counts[0], removed: counts[1] });
  }
  assert.deepEqual(growthOf(grJob(100, 0, 400, 350), DEFAULT_CONFIG.growth).actual, { added: 400, removed: 350, net: 50 });
  const five = growthOf(grJob(100, 0, 400, 350), { overFactor: 5, minExcess: 0 });
  assert.deepEqual([five.verdict, five.factor, five.excess], ['within', 4, 300]);
  assert.deepEqual(growthOf(grJob(0, 0, 0, 40), { overFactor: 2, minExcess: 0 }),
    { estimate: { added: 0, removed: 0 }, actual: { added: 0, removed: 40, net: -40 }, verdict: 'within', factor: null, excess: 0 });
});

test('growthOf reports an absent or unusable estimate or gate count as absent, never as 0, and never throws (#110 AC9)', () => {
  const stats = { lastGate: { stats: { files: 1, added: 5, removed: 1 } } };
  for (const estimate of [undefined, null, { added: '100', removed: 0 }, { added: 1.5, removed: 0 }, { added: -1, removed: 0 }]) {
    assert.deepEqual(growthOf({ ...stats, estimate }, DEFAULT_CONFIG.growth),
      { estimate: null, actual: { added: 5, removed: 1, net: 4 }, verdict: 'no-estimate', factor: null, excess: null }, JSON.stringify(estimate));
  }
  const gates = [undefined, { conflict: true, stats: { added: 5, removed: 0 } }, { conflict: true, stats: { files: 0, added: 0, removed: 0 } },
    { stats: null }, { stats: { added: '5', removed: 0 } }];
  for (const lastGate of gates) {
    assert.deepEqual(growthOf({ estimate: { added: 100, removed: 0, specRound: 1 }, lastGate }, DEFAULT_CONFIG.growth),
      { ...GR_NONE, estimate: { added: 100, removed: 0 } }, JSON.stringify(lastGate));
  }
  assert.deepEqual(growthOf({}, DEFAULT_CONFIG.growth), GR_NONE);
  assert.deepEqual(growthOf(null, DEFAULT_CONFIG.growth), GR_NONE);
  assert.deepEqual(growthOf([null], DEFAULT_CONFIG.growth), GR_NONE);
  assert.deepEqual(growthOf({ estimate: { added: 1, removed: 0 }, get lastGate() { return grThrows(); } }, null), GR_NONE);
  assert.deepEqual(growthOf({}, [null]), GR_NONE);
});

test("growth round trips: an estimate read keeps its numbers, a measured size reaches repo.last, the caller's rules apply (#110 AC10)", () => {
  for (const [text] of GR_ACCEPTED) {
    const { estimate } = readSizeEstimate(text);
    assert.deepEqual(growthOf({ estimate: { ...estimate, specRound: 1 } }, DEFAULT_CONFIG.growth).estimate, estimate, JSON.stringify(text));
  }
  const at = '2026-12-02T00:00:00.000Z';
  const job = { stage: 'merged', history: [{ stage: 'merged', at }], repoSize: { commit: 'c'.repeat(40), ...repoSizeFrom(GR_NUMSTAT, DEFAULT_CONFIG), at } };
  assert.deepEqual(growthStats([job], DEFAULT_CONFIG.growth).repo.last, { at, lines: 5, files: 3 });
  assert.deepEqual(growthStats(GR_JOBS, { overFactor: 5, minExcess: 0 }).over.map((o) => o.id), ['gd']);
});

test('growthStats: totals, over-estimate jobs, repository size and the monthly trend of the merged jobs (#110 AC11)', () => {
  assert.deepEqual(growthStats(GR_JOBS, DEFAULT_CONFIG.growth), GR_STATS);
  assert.deepEqual(Object.keys(growthStats(GR_JOBS, DEFAULT_CONFIG.growth)),
    ['merged', 'measured', 'estimated', 'added', 'removed', 'net', 'netPerJob', 'over', 'repo', 'byMonth', 'undated', 'dropped']);
});

test('growthStats edges: never throws, a 24-month window, equal times in input order (#110 AC12)', () => {
  for (const [jobs, rules] of [[[], DEFAULT_CONFIG.growth], [null, DEFAULT_CONFIG.growth], [[null], DEFAULT_CONFIG.growth], ['x', null],
    [[{ stage: 'merged', get lastGate() { return grThrows(); } }], DEFAULT_CONFIG.growth]]) {
    assert.deepEqual(growthStats(jobs, rules), GR_EMPTY, String(jobs));
  }
  const one = (id: string, at: string): Record<string, unknown> => ({ id, stage: 'merged', history: [{ stage: 'merged', at }], lastGate: { stats: { added: 1, removed: 0 } } });
  const window = growthStats([one('w1', '2024-12-31T23:59:59.999Z'), one('w2', '2025-01-01T00:00:00.000Z'), one('w3', '2026-12-15T00:00:00.000Z')], DEFAULT_CONFIG.growth);
  assert.equal(window.byMonth.length, 24);
  assert.deepEqual([window.byMonth[0]?.month, window.byMonth[0]?.merged, window.byMonth[23]?.month], ['2025-01', 1, '2026-12']);
  assert.deepEqual([window.dropped, window.merged, window.measured, window.net], [1, 3, 3, 3]);
  const at = '2026-12-05T00:00:00.000Z';
  const sized = (lines: number): Record<string, unknown> => ({ stage: 'merged', history: [{ stage: 'merged', at }], repoSize: { commit: 'e'.repeat(40), files: 1, lines, binary: 0, at } });
  const ties = growthStats([sized(10), sized(20)], DEFAULT_CONFIG.growth);
  assert.deepEqual([ties.repo.first?.lines, ties.repo.last?.lines, ties.byMonth[0]?.repoLines], [10, 20, 20]);
  const over = (id: string, history: unknown[]): Record<string, unknown> => ({ id, stage: 'merged', history, estimate: { added: 0, removed: 0 }, lastGate: { stats: { added: 200, removed: 0 } } });
  assert.deepEqual(growthStats([over('u', []), over('v', [{ stage: 'merged', at: '2026-12-01T00:00:00.000Z' }])], DEFAULT_CONFIG.growth).over.map((o) => o.id), ['v', 'u']);
});

test('computeStats ends with growth, from growthStats with the rules it is given (#110 AC13)', () => {
  const plainJobs = GR_JOBS.slice(0, 7).filter(isJobRecord);
  assert.deepEqual(computeStats(plainJobs).growth, growthStats(plainJobs, DEFAULT_CONFIG.growth));
  assert.deepEqual(computeStats(plainJobs).growth, GR_STATS);
  assert.deepEqual(computeStats(plainJobs, {}, { overFactor: 5, minExcess: 0 }).growth.over.map((o) => o.id), ['gd']);
});

test('growthStatus prints one line per growthOf verdict, so far until the job merges (#110 AC14)', () => {
  const [ga, gb, gc, gd, ge, gf] = GR_JOBS;
  const rows: [unknown, string][] = [
    [ga, 'growth: +400 -350 (net +50) against an estimate of +100 -0: over, 4.0x, 300 lines past it'],
    [gb, 'growth: +320 -20 (net +300) against an estimate of +300 -20: within'],
    [gc, 'growth: +90 -10 (net +80), no size estimate'],
    [gd, 'growth: +150 -0 (net +150) against an estimate of +0 -0: over, 150 lines past it'],
    [ge, 'growth: +50 -80 (net -30) so far against an estimate of +100 -0: within'],
    [gf, 'growth: no gate count yet, no size estimate'],
    [{ stage: 'spec', estimate: { added: 250, removed: 30, specRound: 1 } }, 'growth: no gate count yet, estimate +250 -30'],
    [{ stage: 'build', lastGate: { stats: { added: 7, removed: 0 } } }, 'growth: +7 -0 (net +7) so far, no size estimate'],
  ];
  for (const [job, line] of rows) assert.equal(growthStatus(job, DEFAULT_CONFIG.growth), line);
  assert.equal(growthStatus(ga, { overFactor: 5, minExcess: 0 }), 'growth: +400 -350 (net +50) against an estimate of +100 -0: within');
});

test('growthStatus never throws (#110 AC15)', () => {
  const none = 'growth: no gate count yet, no size estimate';
  assert.equal(growthStatus(null, DEFAULT_CONFIG.growth), none);
  assert.equal(growthStatus([null], DEFAULT_CONFIG.growth), none);
  assert.equal(growthStatus({ get stage() { return grThrows(); } }, null), none);
  assert.equal(growthStatus(GR_JOBS[0], [null]), 'growth: +400 -350 (net +50) against an estimate of +100 -0: over, 4.0x, 300 lines past it');
});

test('the dashboard shows code growth after the sloppy-work trend, through text nodes only (#110 AC22)', () => {
  const html = DASHBOARD();
  assert.match(html, /<span class="stat" id="s-sloppy-months"><\/span>\r?\n\s*<span class="stat" id="s-growth"><\/span>/);
  assert.match(html, /setOrClear\('s-sloppy-months', [^\r\n]*\r?\n {4}const growth = growthTrend\(s\.stats\.growth\);\r?\n {4}setOrClear\('s-growth', 'Growth', growth\.text\);\r?\n {4}document\.getElementById\('s-growth'\)\.title = growth\.title;/);
  assert.match(html, /^function growthTrend\(growth\) \{\r?$/m);
  assert.doesNotMatch(html, /innerHTML/);
  const growthTrend = loadGrowthTrend();
  assert.deepEqual(growthTrend(growthStats(GR_JOBS, DEFAULT_CONFIG.growth)),
    { text: '+590 net lines over 5 merged jobs (+118 per job) · repo 1600 lines · 2 over estimate', title: 'Over estimate: gd, ga' });
  assert.deepEqual(growthTrend(GR_EMPTY), { text: '', title: '' });
  assert.deepEqual(growthTrend({ merged: 1, measured: 0, net: 0, netPerJob: null, over: [], repo: { first: null, last: null } }), { text: 'no line counts for 1 merged job', title: '' });
  const base = { merged: 2, measured: 1, net: -30, netPerJob: -30, over: [], repo: { first: null, last: { at: 'x', lines: 12, files: 1 } } };
  assert.deepEqual(growthTrend(base), { text: '-30 net lines over 1 merged job (-30 per job) · repo 12 lines', title: '' });
  assert.equal(dig(growthTrend({ ...base, net: 5, measured: 2, netPerJob: 2.5 }), 'text'), '+5 net lines over 2 merged jobs (+3 per job) · repo 12 lines');
  assert.deepEqual(growthTrend({ ...base, over: [{ id: 7 }] }), { text: '-30 net lines over 1 merged job (-30 per job) · repo 12 lines · 1 over estimate', title: '' });
  assert.equal(dig(growthTrend({ ...base, repo: null }), 'text'), '-30 net lines over 1 merged job (-30 per job)');
  assert.equal(dig(growthTrend({ ...base, repo: { first: null, last: { at: 'x', lines: '12', files: 1 } } }), 'text'), '-30 net lines over 1 merged job (-30 per job)');
});

test('readSizeEstimate and repoSizeFrom run in linear time on their worst shapes (#110 AC24)', () => {
  const extra = (n: number): string => grSwap('- Removed: 60', '- Removed: 60', ...Array.from({ length: n }, () => '- Added: 1'));
  const shapes: Record<string, (n: number) => string> = {
    'many Added items': (n) => extra(Math.floor(n / 10)),
    'a heading with trailing spaces': (n) => `## Size estimate${' '.repeat(n)}`,
    'a heading with trailing spaces then x': (n) => `## Size estimate${' '.repeat(n)}x`,
    'a long Added value': (n) => `## Size estimate${GR_LF}- Added: ${'1'.repeat(n)}`,
    'a long fence opener': (n) => grSwap('- Removed: 60', '- Removed: 60', `${'`'.repeat(n)}x`),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`readSizeEstimate: ${label}`, (n) => { const spec = make(n); return () => readSizeEstimate(spec); });
  const listings: Record<string, (n: number) => string> = {
    'many records': (n) => grRec('1', '0', 'f').repeat(Math.floor(n / 10)),
    'a deep path': (n) => grRec('1', '0', `${'a/'.repeat(n)}f.js`),
    'a path of .min': (n) => grRec('1', '0', '.min'.repeat(n)),
  };
  for (const [label, make] of Object.entries(listings)) assertLinear(`repoSizeFrom: ${label}`, (n) => { const text = make(n); return () => repoSizeFrom(text, DEFAULT_CONFIG); });
});
