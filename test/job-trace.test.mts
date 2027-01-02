// End-to-end tests of the trace on the ticket (#726): factory/cli/job/trace.mts, called from report() in briefs.mts.
// A job taken through its stages on the fake tracker leaves one entry per stage event, in order, and none twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CRITERIA, FT1 } from './job-fixtures.mts';
import {
  createFrom7,
  fakeState,
  fakeTicket,
  makeRepo,
  passAllReviews,
  specDone,
} from './job-harness.mts';
import type { Repo, RepoConfig } from './job-harness.mts';

const TRACE = /^\*\*Factory\*\* \(job `7-add-a`\): \*\*Trace: /;
const bodies = (r: Repo) => fakeTicket(r, 7).comments.map((c) => c.body);
const traces = (r: Repo) => bodies(r).filter((b) => TRACE.test(b));

function repo(config: RepoConfig = {}): Repo {
  const r = makeRepo({ tracker: { type: 'fake' }, ...config });
  fakeState(r, FT1);
  return r;
}

/** Drives issue 7 from intake through spec, build, gate and review to approve's merge, rerunning a command on the way. */
function drive(r: Repo): string {
  const id = createFrom7(r);
  r.jobFile(id, 'intake.md', '# Intake\n');
  assert.equal(r.job('usage', id, '--stage', 'intake', '--tokens', '100', '--model', 'sonnet', '--agent', 'factory-intake').code, 0);
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'feature', '--risk', 'medium', '--surfaces', 'logic', '--reason', 'small, @alice said so. Closes #12').code, 0);
  // The same command again is refused: it ends no stage event, so it posts nothing.
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'feature', '--risk', 'medium', '--surfaces', 'logic', '--reason', 'again').code, 1);
  if (r.state(id).stage === 'design') { r.jobFile(id, 'design.md', '# Design\n'); assert.equal(r.job('design-done', id).code, 0); }
  r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
  assert.equal(r.job('usage', id, '--stage', 'spec', '--tokens', '100', '--model', 'opus', '--agent', 'factory-spec').code, 0);
  specDone(r, id);
  r.commit(id, 'a.txt', 'a\n');
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  passAllReviews(r, id);
  assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'small and reviewed').out, /Merged/);
  // A status command after the end changes nothing and posts nothing.
  assert.equal(r.job('status', id).code, 0);
  return id;
}

test('a job taken from intake to merged leaves one trace entry per stage event on its ticket, in order, none twice (#726)', () => {
  const r = repo();
  try {
    drive(r);
    const entries = traces(r);
    const heads = entries.map((b) => /\*\*Trace: ([^*]+)\*\*/.exec(b)?.[1]);
    assert.deepEqual(heads, ['intake', 'design', 'spec, round 1', 'grill, round 1', 'gate, round 1', 'review, round 1', 'approve, round 1']);
    assert.equal(new Set(entries).size, entries.length, 'no entry is posted twice');
    const [intake = '', design = '', spec = '', grill = '', gate = '', review = '', approve = ''] = entries;
    assert.match(intake, /\nWho: factory-intake \(sonnet\)\.\n/);
    assert.match(intake, /Decision: Accepted as a feature, risk medium; pipeline intake → design → [^\n]*\. Reason: "small, `@alice` said so\. Closes `#12`"\./);
    assert.match(intake, /Sources: ticket #7; files `intake\.md`\.$/);
    assert.match(design, /Who: not recorded\.\nDecision: Design written; moved to spec\./);
    assert.match(spec, /Who: factory-spec \(opus\)\.\nDecision: Spec round 1 written; sent to the spec check\.\nSources: ticket #7; files `spec\.md`\.$/);
    assert.match(grill, /Decision: The spec check of round 1 passed; moved to build\. No plan approval is needed\./);
    assert.match(gate, /Who: the gate \(code checks, no agent\)\.\nDecision: Gate passed \d+ of \d+ checks?\. The change touches 1 file\. Moved to review\./);
    assert.match(review, /Decision: Review round 1: code pass \("ok"\); qa pass \("ok"\); security pass \("ok"\)\. Moved to approve\.\nSources: ticket #7; files `review-1-code\.md`, `review-1-qa\.md`, `review-1-security\.md`\.$/);
    assert.match(approve, /Decision: Approval: merge decided by approver, reason "small and reviewed"\. Merged \(merged by factory\)\.\nSources: ticket #7; files `decision\.md`\.$/);
    for (const e of entries) assert.ok(e.length <= 1500 + 40, `an entry stays short: ${e.length}`);
    // Every other comment is still posted as before, each once.
    const others = bodies(r).filter((b) => !TRACE.test(b));
    assert.ok(others.some((b) => b.includes('picked up. Starting intake.')));
    assert.ok(others.some((b) => b.includes('accepted as a **feature**')));
    assert.ok(others.some((b) => b.includes('merged')));
  } finally { r.cleanup(); }
});

test('tracker.trace off leaves the ticket with exactly the comments it got before the trace (#726)', () => {
  const off = repo({ tracker: { type: 'fake', trace: 'off' } });
  const on = repo();
  try {
    drive(off);
    drive(on);
    assert.deepEqual(traces(off), []);
    const shape = (b: string) => b.replace(/[0-9a-f]{7,40}/g, '<sha>').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>');
    assert.deepEqual(bodies(off).map(shape), bodies(on).filter((b) => !TRACE.test(b)).map(shape), 'the trace adds entries and changes no other comment');
    assert.deepEqual([bodies(off).length, bodies(on).length], [4, 11], 'seven trace entries: intake, design, spec, spec check, gate, review, approve');
  } finally { off.cleanup(); on.cleanup(); }
});

test('a bad tracker.trace stops every job.mjs command with the key named (#726)', () => {
  const r = repo();
  try {
    const file = join(r.root, 'factory', 'factory.config.json');
    const config: unknown = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...(typeof config === 'object' ? config : {}), tracker: { type: 'fake', trace: 'all' } }));
    const out = r.job('list');
    assert.equal(out.code, 1);
    assert.match(out.out, /tracker\.trace must be one of: off, stages \(it is "all"\)\./);
  } finally { r.cleanup(); }
});

test('a job with no ticket posts no trace and does not fail (#726)', () => {
  const r = repo();
  try {
    const created = r.job('create', '--title', 'Local work', '--no-setup');
    assert.equal(created.code, 0, created.out);
    const id = String(/^Created job (\S+) on branch /m.exec(created.out)?.[1]);
    r.jobFile(id, 'intake.md', '# Intake\n');
    assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine').code, 0);
    assert.deepEqual(fakeState(r).calls.filter((c) => c.method === 'comment'), []);
    assert.equal(Object.hasOwn(r.state(id), 'traced'), false, 'a job that cannot be traced gets no mark');
  } finally { r.cleanup(); }
});

test('a tracker that fails to take the entry never fails the job command (#726)', () => {
  const r = repo();
  try {
    const id = createFrom7(r);
    r.jobFile(id, 'intake.md', '# Intake\n');
    // The tracker's file cannot be read: every comment on it fails, the trace entry's included.
    writeFileSync(join(r.root, '.factory', 'fake-tracker.json'), '{ not json');
    const out = r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine');
    assert.equal(out.code, 0, out.out);
    assert.equal(r.state(id).stage, 'spec');
    assert.equal(r.state(id).traced, 2, 'the stage event is marked even though its entry could not be posted, so it is never posted twice');
  } finally { r.cleanup(); }
});
