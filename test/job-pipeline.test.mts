// End-to-end tests of the job program: the pipeline from intake to merge: the happy path, stage order, the plan each kind of job gets, role briefs and the pull request description, in factory/cli/job/transition.mts and briefs.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRIEF_ROLES,
  renderBriefs,
} from '../factory/lib/core.mts';
import { PR_DESCRIPTION } from './job-fixtures.mts';
import {
  attrHead,
  createJob,
  gatedLines,
  jobText,
  makeRepo,
  parents,
  passAllReviews,
  present,
  specDone,
  toApprove,
  toBuild,
  worktreeOf,
} from './job-harness.mts';

test('happy path: a low-risk local job is built, gated, reviewed and auto-merged', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add hello file');
    assert.match(id, /^L1-add-hello-file$/);
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa']);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'build', 'a chore skips the design stage and the spec check');
    assert.equal(r.state(id).learn ?? null, null);

    r.commit(id, 'hello.txt', 'hello\n');
    const gate = r.job('gate', id);
    assert.match(gate.out, /Gate PASSED/);
    assert.equal(r.state(id).stage, 'review');
    const lastGate = present(r.state(id).lastGate);
    assert.match(lastGate.base, /^[0-9a-f]{40}$/);
    assert.equal(lastGate.head, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktreeOf(r.state(id)), encoding: 'utf8' }).trim());
    assert.equal(lastGate.base, r.g('rev-parse', 'main').trim());
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md'), 'utf8'), new RegExp(`^# Gate, round 1: PASS\\n\\nChecked against main at ${lastGate.base.slice(0, 7)}\\.`));
    assert.match(jobText(r, id, 'gate-1.md'), /\| AC1 \| by-hand \| by hand: the test reads the committed file back\. \|/);
    assert.match(lastGate.head, /^[0-9a-f]{40}$/);
    assert.deepEqual(gatedLines(jobText(r, id, 'gate-1.md')), [`Gated commit: ${lastGate.head}.`]);
    assert.match(jobText(r, id, 'gate-1.md'), new RegExp(`main at ${lastGate.base.slice(0, 7)}\\.\\n\\nGated commit: ${lastGate.head}\\.\\n\\nDiff: `));
    assert.match(jobText(r, id, 'gate-1.md'), /\n## Checks\n\n- PASS `node check\.js` \(\d+s\)\. Exit code 0\. Test counts unavailable: the output has no node --test summary\.\n/);
    assert.deepEqual(lastGate.checks, [{ name: 'check', cmd: 'node check.js', set: 'main', pass: true, code: 0, ms: present(lastGate.checks[0]).ms, tests: null, rating: { speed: 'fast', failure: null } }]);
    assert.deepEqual(Object.keys(present(lastGate.checks[0])), ['name', 'cmd', 'set', 'pass', 'code', 'ms', 'tests', 'rating'], 'no baselineMs, so no pace keys (#390); the rating last (#658)');
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Check rating'), 'a fast passing check is no problem (#658)');
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Check timing'), 'no baselineMs, so no timing section (#390)');
    const first = { from: null, to: lastGate.head, rule: 'first-review' };
    assert.deepEqual(r.state(id).panels, { 1: { reviewers: ['code', 'qa'], rule: 'full', reason: 'a normal round', beyond: [], ranges: { code: first, qa: first } } });
    assert.match(jobText(r, id, 'gate-1.md'), /\n## Review panel\n\nRule: full\. Reviewers: code, qa\. Reason: a normal round\.\nBeyond the conflict: none\.\nRange for code: whole diff, main\.\.\.HEAD \(first-review\)\.\nRange for qa: whole diff, main\.\.\.HEAD \(first-review\)\.\n$/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('\n\n## Re-route\n\nNothing added: the diff touches no surface this job lacks.\n\n## Review panel\n'));
    assert.equal(r.state(id).reroutes, undefined);
    assert.equal(lastGate.merged, undefined, 'the base did not move, so the gate merged nothing');
    assert.doesNotMatch(jobText(r, id, 'gate-1.md'), /this job's config/, "the branch config equals main's, so its rules run once");

    passAllReviews(r, id);
    assert.equal(r.state(id).stage, 'approve');
    const done = r.job('approve', id, '--decision', 'merge', '--reason', 'clean');
    assert.match(done.out, /Merged \(factory\)/);
    const s = r.state(id);
    assert.equal(s.stage, 'merged');
    assert.equal(s.mergedBy, 'factory');
    assert.deepEqual([s.filesChanged, s.changedPaths], [1, ['hello.txt']], 'the merge records the paths it changed (#112 AC16)');
    assert.equal(s.learn, 'none', 'a job with no mistakes has nothing to learn');
    assert.deepEqual(parents(r, 'main')[1], lastGate.head, 'the merge names the pinned commit');
    assert.equal(r.g('log', '-1', '--format=%s', 'main').trim(), `Merge ${s.branch}: Add hello file`);
    assert.equal(r.g('log', '-1', '--format=%B', 'main').trim(), `Merge ${s.branch}: Add hello file\n\n* work\n\nFactory-Job: ${id}\nFactory-Stage: approve`, 'the landed commit lists the work and ends in the trailers (#105 AC20)');
    assert.deepEqual(present(attrHead(r.root, 'main')).stages, ['approve']);
    assert.equal(s.hostCheck, undefined);
    assert.equal(readFileSync(join(r.root, 'hello.txt'), 'utf8'), 'hello\n');
    assert.equal(existsSync(worktreeOf(s)), false, 'worktree is removed after merge');
    assert.deepEqual(s.history.map((h) => h.stage), ['intake', 'spec', 'build', 'gate', 'review', 'approve', 'merged']);
    assert.deepEqual(s.lastGate, lastGate, 'the base did not move, so nothing was checked again');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'base-1.md')), false);
  } finally { r.cleanup(); }
});

test('intake and approve are refused until their agent has written its file', () => {
  const r = makeRepo();
  try {
    const id = createJob(r, '--title', 'No intake', '--no-setup').id;
    let before = jobText(r, id, 'job.json');
    const intake = r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--reason', 'fine');
    assert.equal(intake.code, 1);
    assert.match(intake.out, /intake\.md is missing from .+\. The intake agent must write it before the job is accepted\./);
    assert.equal(jobText(r, id, 'job.json'), before);

    const ap = toApprove(r, 'No decision', 'a.txt', 'a\n');
    rmSync(join(r.root, 'factory', 'jobs', ap, 'decision.md'));
    before = jobText(r, ap, 'job.json');
    const approve = r.job('approve', ap, '--decision', 'merge', '--reason', 'ok');
    assert.equal(approve.code, 1);
    assert.match(approve.out, /decision\.md is missing from .+\. The approver must write it before its recommendation is recorded\./);
    assert.equal(jobText(r, ap, 'job.json'), before);
  } finally { r.cleanup(); }
});

test('a gate that ran no checks passes, but the job never auto-merges', () => {
  const r = makeRepo({ checks: [] });
  try {
    const id = toApprove(r, 'Unchecked', 'a.txt', 'a\n');
    assert.equal(present(r.state(id).lastGate).none, true);
    assert.deepEqual(present(r.state(id).lastGate).skipped, []);
    assert.match(present(r.state(id).blockedReason), /The gate ran no checks, so nothing verified this build/);
  } finally { r.cleanup(); }
});

test('high-pain work stops for human plan review before any code is written', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change the schema', ['--risk', 'medium', '--pain', 'high', '--surfaces', 'data'], 'feature');
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa', 'security', 'privacy', 'architecture']);
    assert.match(specDone(r, id).out, /Waiting for a human to approve the plan/);
    assert.equal(r.state(id).stage, 'needs-human');
    assert.equal(r.state(id).waitingFor, 'plan');
    assert.equal(r.state(id).blockedReason, 'Plan review: read spec.md and approve it, or give feedback, before any code is written.');

    assert.equal(r.job('feedback', id, 'use', 'a', 'separate', 'table').code, 0);
    assert.equal(r.state(id).stage, 'spec', 'feedback sends the plan back to the spec agent');
    specDone(r, id);
    assert.equal(r.job('approve-human', id).code, 0);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

test('commands refuse to run out of order', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Out of order');
    const out = r.job('approve', id, '--decision', 'merge');
    assert.equal(out.code, 1);
    assert.match(out.out, /is in "spec", but this command needs: approve/);
    assert.equal(r.job('intake', id, '--decision', 'accept', '--risk', 'low').code, 1);
  } finally { r.cleanup(); }
});

test('high-risk personal-data work gets privacy and doubt reviewers', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Export user emails', ['--risk', 'high', '--surfaces', 'pii,api'], 'feature');
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa', 'security', 'privacy', 'doubt', 'architecture']);
    assert.ok(r.state(id).reviewers.every((x) => x.model === 'opus'));
  } finally { r.cleanup(); }
});

test('the Copilot agent copies are in sync with the Claude agents', () => {
  const script = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/sync-agents.mjs');
  const out = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
});

test('role briefs: every brief an agent names is written, and every role brief written is named', () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const agents = readdirSync(join(repo, '.claude', 'agents')).filter((f) => /^factory-.*\.md$/.test(f)).map((f) => join(repo, '.claude', 'agents', f));
  const named = [...agents, join(repo, 'factory', 'REVIEW_CONTRACT.md')].flatMap((f) => readFileSync(f, 'utf8').match(/brief(?:-[a-z]+)?\.md/g) ?? []);
  const written = Object.keys(renderBriefs({ title: 'x', type: 'chore', surfaces: [] }, []));
  for (const name of named) assert.ok(written.includes(name), `${name} is named by an agent but never written`);
  for (const name of written.filter((n) => n !== 'brief.md')) assert.ok(named.includes(name), `${name} is written but no agent reads it`);
});

test('role briefs: written with the full brief, printed by --role, and filled in by queue', () => {
  const r = makeRepo();
  try {
    const files = ['brief.md', ...BRIEF_ROLES.map((role) => `brief-${role}.md`)];
    const has = (id: string) => files.filter((f) => existsSync(join(r.root, 'factory', 'jobs', id, f)));
    const id = createJob(r, '--title', 'Role briefs', '--no-setup').id;
    assert.deepEqual(has(id), files, 'before intake');
    r.jobFile(id, 'intake.md', '# Intake\n');
    assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'bug', '--risk', 'low', '--surfaces', 'logic', '--reason', 'ok').code, 0);
    assert.deepEqual(has(id), files, 'after intake');

    const builder = r.job('brief', id, '--role', 'builder');
    assert.equal(builder.code, 0);
    assert.match(builder.out, /This copy is for the Builder/);
    assert.equal(r.job('brief', '--role', 'reviewers', id).out, `${jobText(r, id, 'brief-reviewers.md')}\n`);
    const refused = 'ERROR: --role must be one of: intake, design, spec, grill, builder, reviewers. Omit --role for the full brief.\n';
    for (const args of [[id, '--role', 'approver'], [id, '--role'], [id, '--role='], [id, '--role', ' builder'], ['nosuchjob', '--role', 'nope']]) {
      assert.deepEqual(r.job('brief', ...args), { code: 1, out: refused }, args.join(' '));
    }

    const before = JSON.parse(r.job('queue').out);
    for (const f of ['brief-builder.md', 'brief-reviewers.md']) rmSync(join(r.root, 'factory', 'jobs', id, f));
    assert.deepEqual(JSON.parse(r.job('queue').out), before);
    assert.deepEqual(has(id), files, 'queue wrote the missing briefs');
    assert.equal(r.job('brief', id, '--role', 'builder').out, `${jobText(r, id, 'brief-builder.md')}\n`);

    const pinned = new Date('2020-01-01');
    utimesSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md'), pinned, pinned);
    r.job('queue');
    assert.equal(statSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md')).mtimeMs, pinned.getTime(), 'a complete folder is not rewritten');
  } finally { r.cleanup(); }
});

test('the kind of job decides the pipeline: a risky feature is designed first, a bug is not', () => {
  const r = makeRepo();
  try {
    const feature = createJob(r, '--title', 'Add teams', '--no-setup').id;
    assert.equal(r.job('intake', feature, '--decision', 'accept', '--risk', 'low').code, 1, 'a type is required');
    r.jobFile(feature, 'intake.md', '# Intake\n');
    r.job('intake', feature, '--decision', 'accept', '--type', 'feature', '--risk', 'medium', '--surfaces', 'api', '--reason', 'ok');
    assert.equal(r.state(feature).stage, 'design');
    assert.equal(r.job('design-done', feature).code, 1, 'design.md must exist');
    // A folder of that name is not the design (#596).
    mkdirSync(join(r.root, 'factory', 'jobs', feature, 'design.md'));
    assert.match(r.job('design-done', feature).out, /^ERROR: design\.md is missing from /m);
    rmSync(join(r.root, 'factory', 'jobs', feature, 'design.md'), { recursive: true });
    r.jobFile(feature, 'design.md', '# Design\n');
    assert.equal(r.job('design-done', feature).code, 0);
    assert.equal(r.state(feature).stage, 'spec');

    const bug = createJob(r, '--title', 'Fix crash on empty list', '--no-setup').id;
    r.jobFile(bug, 'intake.md', '# Intake\n');
    r.job('intake', bug, '--decision', 'accept', '--type', 'bug', '--risk', 'medium', '--surfaces', 'logic', '--reason', 'ok');
    assert.equal(r.state(bug).stage, 'spec', 'bugs skip design');
    const brief = readFileSync(join(r.root, 'factory', 'jobs', bug, 'brief.md'), 'utf8');
    assert.match(brief, /Kind of job:\*\* bug/);
    assert.match(brief, /Reproduce it first/);
    // The plan keeps the bug playbook's skills; a brief names one only when the project has it (#673), and this one has none.
    assert.ok(JSON.stringify(r.state(bug).plan).includes('debugging-and-error-recovery'));
    assert.doesNotMatch(brief, /debugging-and-error-recovery/);
  } finally { r.cleanup(); }
});

test('a spike is never merged without a human', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Try a new parser', undefined, 'spike');
    specDone(r, id);
    r.commit(id, 'spike.txt', 'notes\n');
    r.job('gate', id);
    passAllReviews(r, id);
    assert.match(present(r.state(id).blockedReason), /A spike is never merged without a human/);
  } finally { r.cleanup(); }
});

test('the gate requires a pull request description in the fixed format', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Describe yourself');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    const gateFile = () => readFileSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md'), 'utf8');
    assert.match(r.job('pr-preview', id).out, /\n\nThese ran on this exact commit before any reviewer saw it\.\n\n/, 'no gate yet: no shas to name');

    rmSync(join(r.root, 'factory', 'jobs', id, 'pr.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(gateFile(), /pr\.md is missing/);
    assert.equal(r.job('pr-preview', id).code, 1);

    r.jobFile(id, 'pr.md', PR_DESCRIPTION.replace('### Why', '### Reason'));
    r.job('gate', id);
    assert.match(gateFile(), /Missing the "### Why" heading/);

    r.jobFile(id, 'pr.md', PR_DESCRIPTION.replaceAll(':::unchanged', ''));
    r.job('gate', id);
    assert.match(gateFile(), /shows no unchanged component/);

    r.jobFile(id, 'pr.md', PR_DESCRIPTION);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(present(r.state(id).lastGate).checks.map((c) => [c.cmd, c.pass]), [['node check.js', true]]);
  } finally { r.cleanup(); }
});
