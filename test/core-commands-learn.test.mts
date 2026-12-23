// Tests of the commands area (factory/lib/core/commands/learn.mts, #588): what the corrections, learn and learned
// commands decide, without a repository, git or a code host.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORRECTION_LOG,
  DEFAULT_CONFIG,
  archiveSaveFailure,
  correctionCommits,
  decideCorrectionPaths,
  decideCorrectionScan,
  decideCorrections,
  decideCorrectionsReport,
  decideLearnBatch,
  decideLearnReport,
  decideLearnedMark,
  decideLearnedMemory,
  decideLearnedNamed,
  decideLearnedStart,
  decideReviewCommentScan,
  decideReviewComments,
  decideScanStart,
} from '../factory/lib/core.mts';
import type { LearnJob } from '../factory/lib/core/commands/index.mts';
import type { Config } from '../factory/lib/core/config-types.mts';

const NOW = '2026-12-22T10:00:00.000Z';
const MERGED_AT = '2026-12-20T10:00:00.000Z';
const OLD = '2026-01-01T00:00:00.000Z';
const cfg = DEFAULT_CONFIG;
const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const USAGE = 'Usage: learned <job> [<job> ...]  |  learned --pending';

/** A merged job inside the correction window, with any field changed. */
function merged(id = 'j-1', more: Record<string, unknown> = {}): LearnJob {
  return { id, stage: 'merged', history: [{ stage: 'build', at: OLD }, { stage: 'merged', at: MERGED_AT }], lastGate: { base: 'b0', head: 'h0' }, baseRef: 'main', pr: { number: 7 }, learn: 'none', ...more };
}
/** A finished job waiting to be learned, finished at `at`. */
const pending = (id: string, at = MERGED_AT): LearnJob => merged(id, { learn: 'pending', history: [{ stage: 'merged', at }], updatedAt: at });

/** `fn(value)`, checked not to change `value`. */
function unchanged<T, R>(value: T, fn: (v: T) => R): R {
  const before = structuredClone(value);
  const out = fn(value);
  assert.deepEqual(value, before, 'what was given is not changed');
  return out;
}

const ADDED_DIFF = 'diff --git a/rules.txt b/rules.txt\n--- a/rules.txt\n+++ b/rules.txt\n@@ -0,0 +1,3 @@\n+alpha rule one\n+beta rule two\n+gamma rule three\n';
const FIX_DIFF = 'diff --git a/rules.txt b/rules.txt\n--- a/rules.txt\n+++ b/rules.txt\n@@ -2,2 +2,2 @@\n-beta rule two\n-gamma rule three\n+beta rule TWO\n+gamma rule THREE\n';

test('decideScanStart: corrections and learn take no word (#588)', () => {
  assert.deepEqual(decideScanStart('corrections', []), { kind: 'scan' });
  assert.deepEqual(decideScanStart('corrections', ['x']), { kind: 'refuse', message: 'Usage: corrections' });
  assert.deepEqual(decideScanStart('learn', ['x', 'y']), { kind: 'refuse', message: 'Usage: learn' });
  assert.deepEqual(decideScanStart('learn', []), { kind: 'scan' });
});

test('decideCorrectionScan reads only a merged job inside its window with a base ref, over its last gated range (#588)', () => {
  assert.deepEqual(unchanged(merged(), (j) => decideCorrectionScan(j, { now: NOW, cfg })), { kind: 'diff', range: 'b0...h0', since: MERGED_AT, until: '2027-01-03T10:00:00.000Z', baseRef: 'main' });
  for (const j of [merged('j', { stage: 'rejected' }), merged('j', { baseRef: '' }), merged('j', { lastGate: undefined }), merged('j', { history: [] })]) {
    assert.deepEqual(decideCorrectionScan(j, { now: NOW, cfg }), { kind: 'skip' });
  }
  assert.deepEqual(decideCorrectionScan(merged(), { now: '2027-01-04T00:00:00.000Z', cfg }), { kind: 'skip' }, 'the window has closed');
  const shut: Config = { ...cfg, learning: { ...cfg.learning, correctionWindowDays: 0 } };
  assert.deepEqual(decideCorrectionScan(merged(), { now: NOW, cfg: shut }), { kind: 'skip' });
});

test('decideCorrectionPaths: a failed diff or one adding nothing is skipped; else the added lines by path (#588)', () => {
  assert.deepEqual(decideCorrectionPaths({ ok: false, out: ADDED_DIFF }), { kind: 'skip' });
  assert.deepEqual(decideCorrectionPaths({ ok: true, out: '' }), { kind: 'skip' });
  assert.deepEqual(decideCorrectionPaths({ ok: true, out: ADDED_DIFF }), { kind: 'log', added: { 'rules.txt': ['alpha rule one', 'beta rule two', 'gamma rule three'] }, paths: ['rules.txt'] });
});

test('correctionCommits reads the CORRECTION_LOG records oldest first, with each Factory-Job trailer or null (#588)', () => {
  assert.match(CORRECTION_LOG, /%x1f.*%x1e$/);
  const out = `${SHA2}\x1f2026-12-21T00:00:00Z\x1fNewer\x1fL1-job\x1e\n${SHA}\x1f2026-12-20T12:00:00Z\x1fFix the rules\x1f \x1e`;
  assert.deepEqual(correctionCommits(out), [
    { sha: SHA, at: '2026-12-20T12:00:00Z', subject: 'Fix the rules', factoryJob: null },
    { sha: SHA2, at: '2026-12-21T00:00:00Z', subject: 'Newer', factoryJob: 'L1-job' },
  ]);
  assert.deepEqual(correctionCommits(''), []);
  assert.deepEqual(correctionCommits('abc'), [{ sha: 'abc', at: undefined, subject: undefined, factoryJob: null }]);
});

test('decideCorrections records the new corrections, each as a mistake charged to build, and sends the job to the retro; none new is skipped (#588)', () => {
  const added = { 'rules.txt': ['alpha rule one', 'beta rule two', 'gamma rule three'] };
  const commits = [{ sha: SHA, at: '2026-12-20T12:00:00Z', subject: 'Fix the rules', factoryJob: null, diff: FIX_DIFF }, { sha: SHA2, at: null, subject: 'x', factoryJob: 'other', diff: null }];
  const job = merged('j-1', { corrections: [{ sha: 'old' }] });
  const d = unchanged(job, (j) => decideCorrections(j, added, commits));
  assert.deepEqual(d, {
    kind: 'record', field: 'corrections', file: null, learn: 'pending',
    value: [{ sha: 'old' }, { sha: SHA, at: '2026-12-20T12:00:00Z', files: ['rules.txt'], lines: 2, focus: 1 }],
    mistakes: [{ stage: 'build', kind: 'human-correction', detail: `${SHA.slice(0, 12)} changed 2 line(s) this job added, in rules.txt` }],
    fresh: [{ sha: SHA, at: '2026-12-20T12:00:00Z', files: ['rules.txt'], lines: 2, focus: 1 }],
  });
  assert.deepEqual(decideCorrections(merged('j-1', { corrections: [{ sha: SHA }] }), added, commits), { kind: 'skip' }, 'recorded once');
  assert.deepEqual(decideCorrections(merged('j-1', { corrections: 'junk' }), added, []), { kind: 'skip' });
  const first = decideCorrections(merged('j-1', { corrections: 'junk' }), added, commits);
  assert.equal(first.kind === 'record' ? first.value.length : 0, 1, 'a corrections field that is not a list counts as none');
});

test('decideReviewCommentScan reads a merged or rejected job with a pull request inside its window, only on a host that reads comments (#588)', () => {
  assert.deepEqual(decideReviewCommentScan(merged(), { hostReads: true, now: NOW, cfg }), { kind: 'read', number: 7 });
  assert.deepEqual(decideReviewCommentScan(merged('j', { stage: 'rejected', history: [{ stage: 'rejected', at: MERGED_AT }] }), { hostReads: true, now: NOW, cfg }), { kind: 'read', number: 7 });
  assert.deepEqual(decideReviewCommentScan(merged(), { hostReads: false, now: NOW, cfg }), { kind: 'skip' });
  assert.deepEqual(decideReviewCommentScan(merged('j', { pr: null }), { hostReads: true, now: NOW, cfg }), { kind: 'skip' });
  assert.deepEqual(decideReviewCommentScan(merged('j', { stage: 'build' }), { hostReads: true, now: NOW, cfg }), { kind: 'skip' });
});

test('decideReviewComments keeps new feedback from people, rewrites pr-comments.md with all of it, and records each new piece as a review mistake (#588)', () => {
  const said = 'Please reuse the formatDate helper instead of a second one.';
  const read = { comments: [
    { id: 'IC_1', author: { login: 'ann' }, body: said, createdAt: '2026-12-21T00:00:00Z' },
    { id: 'IC_2', author: { login: 'ann' }, body: `${said}\n\n  and   more`, createdAt: '2026-12-21T01:00:00Z' },
    { id: 'IC_3', author: { login: 'helper[bot]' }, body: said, createdAt: '2026-12-21T00:00:00Z' },
  ], reviews: [], lines: [{ id: 5, user: { login: 'bob' }, body: said, path: 'src/a.ts', line: 3, created_at: '2026-12-21T02:00:00Z' }] };
  const job = merged('j-1', { reviewComments: [{ id: 'IC_1', kind: 'comment', at: '2026-12-21T00:00:00Z' }] });
  const d = unchanged(job, (j) => decideReviewComments(j, read, cfg));
  assert.equal(d.kind, 'record');
  if (d.kind !== 'record') return;
  assert.equal(d.field, 'reviewComments');
  assert.deepEqual(d.value, [{ id: 'IC_1', kind: 'comment', at: '2026-12-21T00:00:00Z' }, { id: 'IC_2', kind: 'comment', at: '2026-12-21T01:00:00Z' }, { id: '5', kind: 'line', at: '2026-12-21T02:00:00Z' }]);
  assert.equal(d.file?.name, 'pr-comments.md');
  assert.ok(d.file?.content.includes('## 1. Comment, 2026-12-21'), d.file?.content);
  assert.deepEqual(d.mistakes, [
    { stage: 'review', kind: 'human-review-comment', detail: `comment: ${said} and more` },
    { stage: 'review', kind: 'human-review-comment', detail: `line on src/a.ts: ${said}` },
  ]);
  assert.equal(d.learn, 'pending');
  assert.deepEqual(d.fresh.map((f) => f.id), ['IC_2', '5']);
  assert.deepEqual(decideReviewComments(merged('j', { reviewComments: d.value }), read, cfg), { kind: 'skip' }, 'recorded once');
  assert.deepEqual(decideReviewComments(merged(), null, cfg), { kind: 'skip' });
});

test('decideCorrectionsReport and decideLearnReport word what the scans found and the retro hand-off (#588)', () => {
  const fix = { sha: SHA, at: null, files: ['a'], lines: 2, focus: 1 };
  assert.deepEqual(decideCorrectionsReport([], []), { kind: 'say', lines: ['No new human corrections of merged jobs.'] });
  assert.deepEqual(decideCorrectionsReport([{ id: 'j-1', fresh: [fix, { ...fix, sha: SHA2 }] }], [{ id: 'j-2', fresh: [1] }]), { kind: 'say', lines: [
    `Job j-1: 2 human correction(s) recorded (${SHA.slice(0, 12)}, ${SHA2.slice(0, 12)}); it goes back to the retro.\nJob j-2: 1 pull request comment(s) from people recorded in pr-comments.md; it goes back to the retro.`,
  ] });
  assert.deepEqual(decideLearnReport([], [], null), { kind: 'say', lines: ['Nothing waiting to be learned.'] });
  assert.deepEqual(decideLearnReport([{ id: 'j-1', fresh: [fix] }], [{ id: 'j-1', fresh: [1, 2] }], 'HANDOFF'), { kind: 'say', lines: [
    `Job j-1: 1 human correction(s) recorded (${SHA.slice(0, 12)}); it goes back to the retro.\nJob j-1: 2 pull request comment(s) from people recorded in pr-comments.md; it goes back to the retro.\nHANDOFF`,
  ] });
  assert.deepEqual(decideLearnReport([], [{ id: 'j-3', fresh: [1] }], 'H'), { kind: 'say', lines: ['Job j-3: 1 pull request comment(s) from people recorded in pr-comments.md; it goes back to the retro.\nH'] });
});

test('decideLearnBatch offers the oldest jobs waiting to be learned, below the batch size too (#588)', () => {
  const jobs = [merged('done'), pending('a', '2026-12-01T00:00:00.000Z'), pending('b')];
  assert.deepEqual(unchanged(jobs, (j) => decideLearnBatch(j, cfg)), { kind: 'handoff', ids: ['a', 'b'] });
  assert.deepEqual(decideLearnBatch([merged()], cfg), { kind: 'nothing' });
});

test('decideLearnedStart: --pending bare and alone is the batch, refused when empty; words name jobs, refused when none (#588)', () => {
  const jobs = [pending('a'), merged('x'), pending('b')];
  assert.deepEqual(decideLearnedStart([], {}, { jobs, cfg }), { kind: 'refuse', message: USAGE });
  assert.deepEqual(decideLearnedStart(['a'], { pending: true }, { jobs, cfg }), { kind: 'refuse', message: USAGE });
  assert.deepEqual(decideLearnedStart([], { pending: 'yes' }, { jobs, cfg }), { kind: 'refuse', message: USAGE });
  assert.deepEqual(decideLearnedStart([], { pending: true }, { jobs: [merged()], cfg }), { kind: 'refuse', message: 'Nothing waiting to be learned.' });
  const start = unchanged(jobs, (j) => decideLearnedStart([], { pending: true }, { jobs: j, cfg }));
  assert.equal(start.kind, 'pending');
  if (start.kind === 'pending') assert.ok(start.jobs[0] === jobs[0] && start.jobs[1] === jobs[2] && start.jobs.length === 2, 'the listed records themselves');
  assert.deepEqual(decideLearnedStart(['a', '7', 'a'], { other: true }, { jobs, cfg }), { kind: 'named', refs: ['a', '7', 'a'] });
});

test('decideLearnedNamed marks each named job once, refusing all when any has nothing waiting; decideLearnedMark words it (#588)', () => {
  const [a, b] = [pending('a'), pending('b')];
  const mark = decideLearnedNamed([a, b, a]);
  assert.deepEqual(mark, { kind: 'mark', jobs: [a, b], learn: 'done', ids: ['a', 'b'], message: 'Recorded: the factory has learned from a, b. Commit factory/memory and factory/LESSONS.md so the lessons are shared.' });
  assert.deepEqual(decideLearnedNamed([a, merged('x'), merged('y', { learn: undefined })]), { kind: 'refuse', message: 'Job x has nothing waiting to be learned (learn=none).\nJob y has nothing waiting to be learned (learn=undefined).' });
  assert.deepEqual(decideLearnedMark([b]).ids, ['b']);
  assert.equal(a.learn, 'pending', 'the jobs are not changed');
});

test('decideLearnedMemory: an unreadable memory says so; else the archive, the tickets re-written, and the memory to file from (#588)', () => {
  assert.deepEqual(decideLearnedMemory({ ok: false, why: 'Unexpected end of JSON input' }, { jobs: [], ids: [], cfg, now: NOW }), { kind: 'say', lines: ['Could not read factory/memory/lessons.json, so no lesson tickets were filed: Unexpected end of JSON input.'] });
  const filed = { id: 'L2', text: 'Waiting lesson with a ticket, sighted in job a.', agents: ['spec'], types: [], surfaces: [], jobs: ['a'], seen: 3, createdAt: OLD, updatedAt: OLD,
    promotion: { state: 'waiting', kind: 'spec-done', draft: null, issue: 4, filedAt: OLD, check: null, landedAt: null, since: OLD } };
  const plain = { id: 'L1', text: 'An old lesson no job sighted in a long while.', agents: ['spec'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: OLD, updatedAt: OLD };
  const memory = [plain, filed];
  const few = decideLearnedMemory({ ok: true, memory }, { jobs: [pending('a')], ids: ['a'], cfg, now: NOW });
  assert.deepEqual(few, { kind: 'memory', archive: null, refresh: [filed], file: memory });
  // Enough finished jobs that never sighted L1: it is archived.
  const retire: Config = { ...cfg, memory: { ...cfg.memory, retireAfterJobs: 2 } };
  const jobs = [merged('m1', { history: [{ stage: 'merged', at: '2026-12-01T00:00:00.000Z' }] }), merged('m2', { history: [{ stage: 'merged', at: '2026-12-02T00:00:00.000Z' }] })];
  const d = unchanged(memory, (m) => decideLearnedMemory({ ok: true, memory: m }, { jobs, ids: ['m2'], cfg: retire, now: NOW }));
  assert.equal(d.kind, 'memory');
  if (d.kind !== 'memory') return;
  assert.ok(d.archive);
  assert.equal(d.archive?.names, 'L1');
  assert.equal(d.archive?.message, 'Archived 1 lesson(s) no job sighted in the last 2 finished jobs they apply to: L1. They stay in factory/memory/lessons.json and leave the briefs of jobs planned from now on; a sighting or lesson unarchive <id> brings one back.');
  assert.equal(d.file, d.archive?.lessons, 'tickets are filed from the archived memory');
  assert.deepEqual(d.refresh, []);
  // A memory that is not a list archives nothing and refreshes nothing; filing it is the command's to refuse.
  // A memory that is no list is said like one that cannot be read: learned never fails once the jobs are saved (#596).
  for (const memory of [{}, null, 'x']) {
    assert.deepEqual(decideLearnedMemory({ ok: true, memory }, { jobs, ids: ['m2'], cfg, now: NOW }), { kind: 'say', lines: ['Could not read factory/memory/lessons.json, so no lesson tickets were filed: it is not a list of lessons.'] });
  }
  assert.equal(archiveSaveFailure('L1, L2', 'EACCES'), 'Could not save factory/memory/lessons.json and factory/LESSONS.md after archiving L1, L2: EACCES. Run node factory/bin/job.mjs lesson list to see what was saved; the next learned archives any that were not.');
});
