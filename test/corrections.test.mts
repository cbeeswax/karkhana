// Human corrections (#469): a person's commit that changes lines a merged factory job added, inside the window after
// the merge, is recorded as a mistake and sends the job back to the retro (factory/lib/core/corrections.mts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  correctionScope,
  correctionStats,
  correctionWindowDays,
  findCorrections,
  jobAddedLines,
  learningConfigProblems,
} from '../factory/lib/core.mts';

const LF = String.fromCharCode(10);
// A unified diff of one or more files: [path, removed lines, added lines].
const diff = (...files: [string, string[], string[]][]) => files.map(([path, removed, added]) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,${removed.length} +1,${added.length} @@`, ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join(LF)).join(LF) + LF;
const JOB_DIFF = diff(['src/rules.js', [], ['export const limit = 10;', 'export const name = "rules";', 'export const mode = "fast";', '}', '', 'export const size = 3;']]);
const ADDED = jobAddedLines(JOB_DIFF);
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);
const commit = (n: number, d: string, extra: Record<string, unknown> = {}) => ({ sha: sha(n), at: '2026-12-02T00:00:00Z', subject: 'Tidy rules', factoryJob: null, diff: d, ...extra });

test('jobAddedLines keeps each meaningful added line once per path, and nothing for anything else', () => {
  assert.deepEqual(ADDED, { 'src/rules.js': ['export const limit = 10;', 'export const name = "rules";', 'export const mode = "fast";', 'export const size = 3;'] });
  for (const v of [null, 5, '', 'not a diff']) assert.deepEqual(jobAddedLines(v), {});
});

test('findCorrections records a focused human change of the job lines, with its files, lines and focus', () => {
  const fix = commit(1, diff(['src/rules.js', ['export const limit = 10;', 'export const mode = "fast";'], ['export const limit = 20;', 'export const mode = "safe";']]));
  assert.deepEqual(findCorrections(ADDED, [fix]), { corrections: [{ sha: sha(1), at: '2026-12-02T00:00:00Z', files: ['src/rules.js'], lines: 2, focus: 1 }], skipped: [] });
});

test('findCorrections leaves out unrelated edits, factory commits, reverts, moves and incidental passes', () => {
  const twoLines = diff(['src/rules.js', ['export const limit = 10;', 'export const mode = "fast";'], ['export const limit = 20;', 'export const mode = "safe";']]);
  const cases: [string, unknown, unknown][] = [
    ['an edit of other lines', commit(1, diff(['src/rules.js', ['const other = 1;'], ['const other = 2;']])), { corrections: [], skipped: [] }],
    ['an edit of another file', commit(2, diff(['src/other.js', ['export const limit = 10;'], ['x']])), { corrections: [], skipped: [] }],
    ['a commit with a Factory-Job trailer', commit(3, twoLines, { factoryJob: '12-fix' }), { corrections: [], skipped: [{ sha: sha(3), why: 'factory' }] }],
    ['a commit naming a factory issue', commit(4, twoLines, { subject: 'Fix the limit (#77) (#80)' }), { corrections: [], skipped: [{ sha: sha(4), why: 'factory' }] }],
    ['a revert by subject', commit(5, twoLines, { subject: 'Revert "Add rules"' }), { corrections: [], skipped: [{ sha: sha(5), why: 'revert' }] }],
    ['a revert by share', commit(6, diff(['src/rules.js', ['export const limit = 10;', 'export const name = "rules";', 'export const mode = "fast";', 'export const size = 3;'], []])), { corrections: [], skipped: [{ sha: sha(6), why: 'revert' }] }],
    ['a move to another file', commit(7, diff(['src/rules.js', ['export const limit = 10;', 'export const mode = "fast";'], []], ['src/limits.js', [], ['export const limit = 10;', 'export const mode = "fast";']])), { corrections: [], skipped: [] }],
    ['a large change passing through two job lines', commit(8, diff(['src/rules.js', ['export const limit = 10;', 'export const mode = "fast";'], ['a2', 'b2']], ['src/big.js', ['line one', 'line two', 'line three', 'line four'], ['n']])), { corrections: [], skipped: [{ sha: sha(8), why: 'incidental' }] }],
    ['a change of one job line only', commit(9, diff(['src/rules.js', ['export const limit = 10;'], ['export const limit = 11;']])), { corrections: [], skipped: [{ sha: sha(9), why: 'incidental' }] }],
  ];
  for (const [name, c, want] of cases) assert.deepEqual(findCorrections(ADDED, [c], new Set([77])), want, name);
});

test('findCorrections never throws and reads nothing from malformed input', () => {
  for (const v of [null, 5, 'x', [], {}]) {
    assert.deepEqual(findCorrections(v, [commit(1, JOB_DIFF)]), { corrections: [], skipped: [] });
    assert.deepEqual(findCorrections(ADDED, v), { corrections: [], skipped: [] });
  }
  assert.deepEqual(findCorrections(ADDED, [null, { sha: 'not-a-sha' }, { sha: sha(1), diff: 7 }], 'refs'), { corrections: [], skipped: [] });
});

test('correctionWindowDays and learningConfigProblems read learning.correctionWindowDays', () => {
  assert.deepEqual(DEFAULT_CONFIG.learning, { correctionWindowDays: 14, ignoreAuthors: ['github-actions', 'copilot-pull-request-reviewer', 'dependabot', 'renovate', 'codecov', 'sonarqubecloud'] });
  assert.equal(correctionWindowDays({ learning: { correctionWindowDays: 0 } }), 0);
  assert.equal(correctionWindowDays({ learning: { correctionWindowDays: 3 } }), 3);
  for (const cfg of [undefined, null, {}, { learning: 1 }, { learning: { correctionWindowDays: -1 } }, { learning: { correctionWindowDays: 1.5 } }]) assert.equal(correctionWindowDays(cfg), 14);
  assert.deepEqual(learningConfigProblems({ learning: { correctionWindowDays: 7 } }), []);
  assert.deepEqual(learningConfigProblems({}), []);
  assert.deepEqual(learningConfigProblems({ learning: [] }), ['learning must be an object.']);
  assert.deepEqual(learningConfigProblems({ learning: { correctionWindowDays: 'a' } }), ['learning.correctionWindowDays must be a whole number of days, 0 or more (it is "a").']);
});

test('correctionScope opens a merged, gated job until the window after its last merge closes', () => {
  const job = { stage: 'merged', lastGate: { base: 'b', head: 'h' }, history: [{ stage: 'merged', at: '2026-12-01T00:00:00.000Z' }] };
  assert.deepEqual(correctionScope(job, '2026-12-10T00:00:00Z', DEFAULT_CONFIG), { open: true, since: '2026-12-01T00:00:00.000Z', until: '2026-12-15T00:00:00.000Z' });
  assert.equal(correctionScope(job, '2026-12-15T00:00:00Z', DEFAULT_CONFIG).open, false, 'the window has closed');
  assert.equal(correctionScope(job, '2026-12-02T00:00:00Z', { learning: { correctionWindowDays: 0 } }).open, false, 'off');
  assert.equal(correctionScope({ ...job, lastGate: null }, '2026-12-02T00:00:00Z', DEFAULT_CONFIG).open, false, 'never gated');
  for (const j of [null, { stage: 'rejected', history: job.history }, { stage: 'merged', history: [] }, { stage: 'merged', history: [{ stage: 'merged', at: 'x' }] }]) assert.deepEqual(correctionScope(j, '2026-12-02T00:00:00Z', DEFAULT_CONFIG), { open: false, since: null, until: null });
});

test('correctionStats counts merged jobs, corrected ones, commits and lines', () => {
  const jobs = [
    { stage: 'merged', corrections: [{ sha: sha(1), lines: 3 }, { sha: sha(2), lines: 2 }] },
    { stage: 'merged' },
    { stage: 'merged', corrections: [{ lines: 'x' }] },
    { stage: 'rejected', corrections: [{ lines: 9 }] },
    null,
  ];
  assert.deepEqual(correctionStats(jobs), { merged: 3, corrected: 1, commits: 2, lines: 5 });
  assert.deepEqual(correctionStats(null), { merged: 0, corrected: 0, commits: 0, lines: 0 });
});

test('jobAddedLines keeps a root file named __proto__, constructor or toString, and a correction to it counts (#541)', () => {
  const names = (o: object): string[] => Object.getOwnPropertyNames(o).sort();
  const proto = names(Object.prototype);
  const object = names(Object);
  const keys = ['__proto__', 'constructor', 'toString'];
  const lines = ['export const limit = 10;', 'export const name = "rules";'];
  const added = jobAddedLines(diff(...keys.map((k): [string, string[], string[]] => [k, [], lines])));
  assert.deepEqual(names(Object.prototype), proto);
  assert.deepEqual(names(Object), object);
  assert.equal(Object.getPrototypeOf(added), Object.prototype);
  assert.deepEqual(added, Object.fromEntries(keys.map((k) => [k, lines])));
  const fix = commit(1, diff(['__proto__', lines, ['export const limit = 20;', 'export const name = "x";']]));
  assert.deepEqual(findCorrections(added, [fix]).corrections, [{ sha: sha(1), at: '2026-12-02T00:00:00Z', files: ['__proto__'], lines: 2, focus: 1 }]);
});
