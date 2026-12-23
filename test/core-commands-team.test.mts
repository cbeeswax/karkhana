// Tests of the commands area (factory/lib/core/commands/team.mts, #588): what the team, adopt, restore and record
// commands decide, without a repository, an origin or a tracker.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  claimLine,
  decideAdoptClaim,
  decideAdoptFinish,
  decideAdoptRecord,
  decideAdoptStart,
  decidePlacement,
  decidePlacementStep,
  decidePlacementUndo,
  decideRecord,
  decideRecordStart,
  decideRestore,
  decideRestoreReport,
  decideRestoreStart,
  decideTeam,
  decideTeamStart,
  recordLine,
  releaseLine,
  sharedJobFiles,
} from '../factory/lib/core.mts';
import type { AdoptClaimInput, ClaimSettings, SharedJob } from '../factory/lib/core/commands/index.mts';
import type { Job } from '../factory/lib/core/types.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const SELF = 'node factory/bin/job.mjs';
const NO_ORIGIN = (command: string) => ({ kind: 'refuse', message: `${command} reads the jobs shared on origin, and this checkout has no origin remote.` });

type TestJob = Job & { id: string; stage: string; branch: string };

/** A shared record of the job `id` in `stage`, shared by `instance`, with any field of its job changed. */
function shared(id: string, stage: string, instance: unknown = 'alice', more: Record<string, unknown> = {}): SharedJob<TestJob> {
  return { id, ref: `refs/factory/jobs/${id}`, job: { id, stage, branch: `factory/${id}`, title: `Job ${id}`, ...more }, shared: { instance } };
}

/** `fn(value)`, checked not to change `value`. */
function unchanged<T, R>(value: T, fn: (v: T) => R): R {
  const before = structuredClone(value);
  const out = fn(value);
  assert.deepEqual(value, before, 'the input is not changed');
  return out;
}

test('decideTeamStart and decideTeam: no origin refuses; --json, an empty list and one line per job (#588)', () => {
  assert.deepEqual(decideTeamStart({ originExists: false }), NO_ORIGIN('team'));
  assert.deepEqual(decideTeamStart({ originExists: true }), { kind: 'read-shared' });
  const records = [
    shared('a-1', 'merged', 'alice', { updatedAt: '2026-12-22T09:00:00.000Z' }),
    shared('b-2', 'build', 'bob', { updatedAt: '2026-12-21T09:00:00.000Z' }),
    { id: 'c-3', ref: 'refs/factory/jobs/c-3', job: null, shared: null },
  ];
  const json = unchanged(records, (r) => decideTeam({ records: r, localIds: ['b-2'], json: true }));
  assert.equal(json.lines.length, 1);
  const rows: unknown = JSON.parse(json.lines[0] ?? '');
  assert.ok(Array.isArray(rows));
  assert.deepEqual(rows.map((r: { id: string; here: boolean }) => [r.id, r.here]), [['b-2', true], ['c-3', false], ['a-1', false]], 'running first, the newest first, merged last');
  assert.deepEqual(decideTeam({ records, localIds: [], json: 'yes' }).lines.length, 1, 'any --json value');
  assert.deepEqual(decideTeam({ records: [], localIds: ['x'], json: undefined }), { kind: 'say', lines: ['No job is shared yet. Each instance shares its jobs with team.share on.'] });
  assert.deepEqual(decideTeam({ records: [], localIds: [], json: true }), { kind: 'say', lines: ['[]'] });
  assert.deepEqual(decideTeam({ records, localIds: ['b-2'], json: '' }).lines, [
    `${'build'.padEnd(12)} ${'b-2'.padEnd(44)} ${'bob'.padEnd(20)} 2026-12-21T09:00:00.000Z  (here)`,
    `${'unreadable'.padEnd(12)} ${'c-3'.padEnd(44)} ${'?'.padEnd(20)} `,
    `${'merged'.padEnd(12)} ${'a-1'.padEnd(44)} ${'alice'.padEnd(20)} 2026-12-22T09:00:00.000Z`,
  ]);
});

test('decideAdoptStart: a job id, not here, and an origin, refused in that order (#588)', () => {
  for (const id of [undefined, '', '../x', '-x', 'a/b']) {
    assert.deepEqual(decideAdoptStart(id, { here: false, originExists: true }), { kind: 'refuse', message: 'adopt takes the id of a shared job, as team lists it.' }, String(id));
  }
  assert.deepEqual(decideAdoptStart('j-1', { here: true, originExists: false }), { kind: 'refuse', message: 'Job j-1 is already here.' });
  assert.deepEqual(decideAdoptStart('j-1', { here: false, originExists: false }), NO_ORIGIN('adopt'));
  assert.deepEqual(decideAdoptStart('j-1', { here: false, originExists: true }), { kind: 'read-shared', id: 'j-1' });
});

test('decideAdoptRecord: the record named, refused when absent or unreadable; the claim is checked only when every condition holds (#588)', () => {
  const on: ClaimSettings & { self: string } = { claimOn: true, trackerEnabled: true, leased: false, self: SELF };
  const records = [shared('j-1', 'build', 'alice', { issue: 7 }), { id: 'j-2', ref: 'refs/factory/jobs/j-2', job: null, shared: null }];
  assert.deepEqual(decideAdoptRecord('j-9', records, on), { kind: 'refuse', message: `No job j-9 is shared on origin. Run: ${SELF} team` });
  assert.deepEqual(decideAdoptRecord('j-2', records, on), { kind: 'refuse', message: `No job j-2 is shared on origin in a readable form. Run: ${SELF} team` });
  const found = unchanged(records, (r) => decideAdoptRecord('j-1', r, on));
  assert.equal(found.kind, 'adopt');
  if (found.kind !== 'adopt') return;
  assert.equal(found.record, records[0], 'the record itself, for the command to place');
  assert.equal(found.job, records[0]?.job);
  assert.deepEqual(found.claim, { kind: 'read-comments', issue: 7 });
  const claimOf = (record: SharedJob<TestJob>, settings: Partial<ClaimSettings> = {}) => {
    const d = decideAdoptRecord(record.id, [record], { ...on, ...settings });
    return d.kind === 'adopt' ? d.claim : d;
  };
  const none = { kind: 'none' };
  assert.deepEqual(claimOf(shared('j-1', 'build', 'a', { issue: 'PROJ-3' })), { kind: 'read-comments', issue: 'PROJ-3' });
  for (const issue of [undefined, null, 0, '']) assert.deepEqual(claimOf(shared('j-1', 'build', 'a', { issue })), none, `issue ${String(issue)}`);
  assert.deepEqual(claimOf(records[0] ?? shared('x', 'x'), { claimOn: false }), none);
  assert.deepEqual(claimOf(records[0] ?? shared('x', 'x'), { trackerEnabled: false }), none);
  assert.deepEqual(claimOf(records[0] ?? shared('x', 'x'), { leased: true }), none);
  for (const stage of ['merged', 'rejected', 'split']) assert.deepEqual(claimOf(shared('j-1', stage, 'a', { issue: 7 })), none, stage);
  assert.deepEqual(claimOf(shared('j-1', 'needs-human', 'a', { issue: 7 })), { kind: 'read-comments', issue: 7 });
});

test('decideAdoptClaim: an unread ticket and another live claim without --force refuse; otherwise take it, releasing a live claim first (#588)', () => {
  const comment = (body: string, at = '2026-12-22T09:00:00.000Z') => ({ body, createdAt: at });
  const base: AdoptClaimInput = { id: 'j-1', issue: 7, me: 'bob', force: undefined, read: { ok: true, value: [] }, now: NOW, claimHours: 24 };
  const decide = (more: Partial<AdoptClaimInput>) => unchanged({ ...base, ...more }, decideAdoptClaim);
  assert.deepEqual(decide({ read: { ok: false, err: 'HTTP 500' } }), { kind: 'refuse', message: "Could not read ticket #7's comments to take its claim: HTTP 500" });
  assert.deepEqual(decide({ issue: 'PROJ-3', read: { ok: false, err: 'down' } }), { kind: 'refuse', message: "Could not read ticket PROJ-3's comments to take its claim: down" });
  assert.deepEqual(decide({}), { kind: 'take', issue: 7, release: null }, 'no claim: take it');
  const alice = { ok: true as const, value: [comment(claimLine('alice', 'n1'))] };
  assert.deepEqual(decide({ read: alice }), { kind: 'refuse', message: 'Ticket #7 is claimed by the factory instance alice. If it has stopped, run adopt j-1 --force to take the job over.' });
  assert.deepEqual(decide({ read: alice, force: true }), { kind: 'take', issue: 7, release: { instance: 'alice', nonce: 'n1', at: '2026-12-22T09:00:00.000Z' } });
  assert.deepEqual(decide({ read: alice, force: 'x' }).kind, 'take');
  assert.deepEqual(decide({ read: alice, force: '' }).kind, 'refuse', 'an empty --force is no force');
  assert.deepEqual(decide({ read: alice, me: 'alice' }), { kind: 'take', issue: 7, release: { instance: 'alice', nonce: 'n1', at: '2026-12-22T09:00:00.000Z' } }, 'its own claim: released, then taken again');
  assert.deepEqual(decide({ read: { ok: true, value: [comment(claimLine('alice', 'n1')), comment(releaseLine('alice', 'n1'))] } }), { kind: 'take', issue: 7, release: null }, 'a released claim');
  assert.deepEqual(decide({ read: alice, now: NOW + 25 * 3_600_000 }), { kind: 'take', issue: 7, release: null }, 'a stale claim');
  assert.deepEqual(decide({ read: alice, now: NOW + 25 * 3_600_000, claimHours: 48 }).kind, 'refuse', 'claimHours is read');
});

test('decideAdoptFinish: adopted from the sharing instance, the claim set or deleted, the branch named only for a running job (#588)', () => {
  const at = '2026-12-22T10:00:00.000Z';
  const claim = { instance: 'bob', nonce: 'n2' };
  const input = { id: 'j-1', shared: { instance: 'alice' }, live: true, branch: 'factory/j-1', claim, at };
  assert.deepEqual(unchanged(input, decideAdoptFinish), {
    adoptedFrom: { instance: 'alice', at },
    claim: { kind: 'set', claim },
    message: 'Adopted job j-1 from alice, on branch factory/j-1.',
  });
  assert.deepEqual(Object.keys(decideAdoptFinish(input).adoptedFrom), ['instance', 'at'], 'the key order job.json keeps');
  assert.deepEqual(decideAdoptFinish({ ...input, shared: null, live: false, claim: null }), {
    adoptedFrom: { instance: null, at },
    claim: { kind: 'delete' },
    message: 'Adopted job j-1 from another instance.',
  });
  assert.equal(decideAdoptFinish({ ...input, shared: {} }).message, 'Adopted job j-1 from another instance, on branch factory/j-1.');
  // Whatever shared.json holds is kept and shown as it is.
  assert.deepEqual(decideAdoptFinish({ ...input, shared: { instance: 5 } }).adoptedFrom, { instance: 5, at });
});

test('decidePlacement, decidePlacementStep and sharedJobFiles: the work of a running job only, git failures refused, the files a record shares (#588)', () => {
  assert.deepEqual(decidePlacement('j-1', { stage: 'build', branch: 'factory/j-1' }), { kind: 'live', fetch: ['fetch', '-q', 'origin', '+refs/factory/work/j-1:refs/heads/factory/j-1'] });
  assert.deepEqual(decidePlacement('j-1', { stage: 'needs-human', branch: 'b' }).kind, 'live');
  for (const stage of ['merged', 'rejected', 'split']) assert.deepEqual(decidePlacement('j-1', { stage, branch: 'b' }), { kind: 'finished' });
  assert.deepEqual(decidePlacementStep('j-1', 'fetch', { ok: true, err: 'ignored' }), { kind: 'go' });
  assert.deepEqual(decidePlacementStep('j-1', 'worktree', { ok: true, err: '' }), { kind: 'go' });
  assert.deepEqual(decidePlacementStep('j-1', 'fetch', { ok: false, err: 'fatal: no ref\nmore' }), { kind: 'refuse', message: 'Could not fetch the work of j-1: fatal: no ref' });
  // git's error line is said, not the progress line before it nor the lines after (#597).
  assert.deepEqual(decidePlacementStep('j-1', 'worktree', { ok: false, err: "Preparing worktree (checking out 'factory/j-1')\nfatal: 'x' already exists\nmore" }), { kind: 'refuse', message: "Could not create the worktree for j-1: fatal: 'x' already exists" });
  assert.deepEqual(decidePlacementStep('j-1', 'fetch', { ok: false, err: 'From origin\nerror: no such ref' }), { kind: 'refuse', message: 'Could not fetch the work of j-1: error: no such ref' });
  assert.deepEqual(decidePlacementStep('j-1', 'worktree', { ok: false, err: 'odd\n\nlast words\n' }), { kind: 'refuse', message: 'Could not create the worktree for j-1: last words' }, 'no error line: the last line');
  assert.deepEqual(decidePlacementStep('j-1', 'worktree', { ok: false, err: '' }), { kind: 'refuse', message: 'Could not create the worktree for j-1: git gave no reason' });
  assert.deepEqual(sharedJobFiles(''), []);
  assert.deepEqual(sharedJobFiles('spec.md\njob.json\nshared.json\ngate-1.log\nx.tmp\n.hidden\nbuild-1.md\n\nissue.md'), ['spec.md', 'build-1.md', 'issue.md'], 'in git\'s order');
});

test('decideRestoreStart and decideRestore: team.share then origin; this instance\'s readable jobs not here, in origin\'s order (#588)', () => {
  assert.deepEqual(decideRestoreStart({ shareOn: false, originExists: true }), { kind: 'refuse', message: 'restore needs team.share on: it reads the jobs this instance shared on origin.' });
  assert.deepEqual(decideRestoreStart({ shareOn: true, originExists: false }), NO_ORIGIN('restore'));
  assert.deepEqual(decideRestoreStart({ shareOn: true, originExists: true }), { kind: 'read-shared' });
  const records = [
    shared('a-1', 'build', 'ci'),
    shared('b-2', 'merged', 'ci'),
    shared('c-3', 'build', 'other'),
    shared('d-4', 'build', 'ci'),
    { id: 'e-5', ref: 'refs/factory/jobs/e-5', job: null, shared: { instance: 'ci' } },
    { ...shared('f-6', 'build'), shared: null },
  ];
  const d = unchanged(records, (r) => decideRestore({ records: r, me: 'ci', here: ['d-4'] }));
  assert.deepEqual(d.jobs.map((j) => [j.record.id, j.job.stage]), [['a-1', 'build'], ['b-2', 'merged']]);
  assert.equal(d.jobs[0]?.record, records[0]);
  assert.deepEqual(decideRestore({ records, me: 'nobody', here: [] }), { kind: 'restore', jobs: [] });
});

test('decideRestoreReport and decidePlacementUndo: every job is tried, each failure is listed, and only a branch the fetch made is deleted (#597)', () => {
  assert.deepEqual(decideRestoreReport('ci', [], []), { say: 'Nothing to restore: every job ci shared is here.', fail: null });
  assert.deepEqual(decideRestoreReport('ci', ['a-1', 'b-2'], []), { say: 'Restored 2 job(s) of ci: a-1, b-2.', fail: null });
  const again = 'Fix the cause and run restore again: it brings back only the jobs that are missing.';
  assert.deepEqual(decideRestoreReport('ci', ['a-1'], ['Could not create the worktree for b-2: fatal: exists']),
    { say: 'Restored 1 job(s) of ci: a-1.', fail: `Could not restore 1 job(s) of ci:\n  Could not create the worktree for b-2: fatal: exists\n${again}` });
  assert.deepEqual(decideRestoreReport('ci', [], ['one', 'two']), { say: null, fail: `Could not restore 2 job(s) of ci:\n  one\n  two\n${again}` });
  assert.deepEqual(decidePlacementUndo('worktree', { branch: 'factory/j-1', branchWasHere: false }), [['branch', '-D', 'factory/j-1']]);
  assert.deepEqual(decidePlacementUndo('worktree', { branch: 'factory/j-1', branchWasHere: true }), [], 'a branch that was here before the fetch is left');
  assert.deepEqual(decidePlacementUndo('fetch', { branch: 'factory/j-1', branchWasHere: false }), [], 'a failed fetch made nothing');
});

test('decideRecordStart, decideRecord and recordLine: off, pending or one job; the usage and nothing-pending reports (#588)', () => {
  assert.deepEqual(decideRecordStart({ enabled: false, pending: true }), { kind: 'report', message: 'Job records are off (records.enabled in factory/factory.config.json). Nothing published.' });
  assert.deepEqual(decideRecordStart({ enabled: true, pending: true }), { kind: 'list-pending' });
  assert.deepEqual(decideRecordStart({ enabled: true, pending: 'x' }), { kind: 'list-pending' });
  assert.deepEqual(decideRecordStart({ enabled: true, pending: undefined }), { kind: 'load-one' });
  assert.deepEqual(decideRecordStart({ enabled: true, pending: '' }), { kind: 'load-one' });
  const jobs = [
    { id: 'a-1', record: { pending: true } },
    { id: 'b-2', record: { pending: false } },
    { id: 'c-3' },
    { id: 'd-4', record: { pending: true } },
  ];
  const pending = unchanged(jobs, (j) => decideRecord({ pending: true, ref: undefined, jobs: j, self: SELF }));
  assert.deepEqual(pending.kind === 'publish' ? pending.jobs.map((j) => j.id) : pending, ['a-1', 'd-4']);
  assert.deepEqual(decideRecord({ pending: true, ref: undefined, jobs: [{ id: 'c-3' }], self: SELF }), { kind: 'report', message: 'No record is pending.' });
  assert.deepEqual(decideRecord({ pending: undefined, ref: 'b-2', jobs: [{ id: 'b-2' }], self: SELF }), { kind: 'publish', jobs: [{ id: 'b-2' }] }, 'the job named, pending or not');
  assert.deepEqual(decideRecord({ pending: undefined, ref: undefined, jobs: [{ id: 'b-2' }], self: SELF }), { kind: 'refuse', message: `Usage: ${SELF} record <job> | record --pending` });
  assert.deepEqual(decideRecord({ pending: '', ref: '', jobs: [], self: SELF }).kind, 'refuse', 'the usage comes before nothing pending');
  assert.equal(recordLine('a-1', 'Record published: x.'), '[a-1] Record published: x.');
});
