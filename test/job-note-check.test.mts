// End-to-end tests of the job program: note-check and the commit attribution check, in factory/cli/job/status.mts and gate-run.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  JOB,
  attrHead,
  createJob,
  editJob,
  jobText,
  makeHost,
  makeRepo,
  onMain,
  present,
  specDone,
  toApprove,
  toBuild,
  worktreeHead,
  worktreeOf,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

// ---------------------------------------------------------------- note-check: the gate's build-note check as a command (#217)

const SPEC_A = '# Spec\n\n## Acceptance criteria\n- [ ] AC1: a.txt exists.\n';
const NOTE_B = '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `./b.txt`.\n';
const NOTE_A = NOTE_B.replace('./b.txt', './a.txt');
const NOTE_DIRTY = 'Uncommitted changes in the worktree. Commit everything, then run note-check again: the gate reads HEAD and fails a dirty worktree.';
const noteProblems = (n: number) => `ERROR: build-1.md has ${n} problem(s), listed above. Fix them, commit, and run note-check again.`;

// A job in build, round 1, with a.txt committed in its worktree, SPEC_A and NOTE_B in its folder.
function noteCheckJob(r: Repo, title: string) {
  const id = toBuild(r, title);
  specDone(r, id);
  r.commit(id, 'a.txt', 'v1\n');
  r.jobFile(id, 'spec.md', SPEC_A);
  r.jobFile(id, 'build-1.md', NOTE_B);
  return id;
}

// gate-1.md from its "## Acceptance criteria evidence" line up to the next "## " line or the end, trailing white space removed.
function gateEvidence(r: Repo, id: string) {
  const lines = jobText(r, id, 'gate-1.md').split('\n');
  const from = lines.indexOf('## Acceptance criteria evidence');
  assert.ok(from >= 0, 'gate-1.md has an evidence section');
  const to = lines.findIndex((l, i) => i > from && l.startsWith('## '));
  return lines.slice(from, to < 0 ? undefined : to).join('\n').trimEnd();
}

// Every file in the job folder, by name, with its contents.
const jobFolder = (r: Repo, id: string) => Object.fromEntries(readdirSync(join(r.root, 'factory', 'jobs', id)).sort().map((f) => [f, jobText(r, id, f)]));
const wtGit = (r: Repo, id: string, ...args: string[]) => execFileSync('git', args, { cwd: worktreeOf(r.state(id)), encoding: 'utf8' });

test('note-check prints the evidence section the gate then writes, for a failing and a passing note, and writes nothing (#217 AC1-AC3)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check parity');
    const failing = r.job('note-check', id);
    assert.equal(failing.code, 1, failing.out);
    assert.equal(failing.out.split('\n')[0], `note-check ${id}: build-1.md against main...HEAD (${worktreeHead(r, id).slice(0, 7)})`);
    assert.ok(failing.out.includes('| AC1 | unproven | `b.txt` |'), failing.out);
    assert.ok(failing.out.includes('- AC1 cites `b.txt`, which is not a committed file. Commit it, or cite the right path.'), failing.out);
    assert.ok(failing.out.trimEnd().endsWith(noteProblems(1)), failing.out);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(failing.out.includes(gateEvidence(r, id)), `${gateEvidence(r, id)}\n---\n${failing.out}`);

    assert.equal(r.state(id).stage, 'build');
    r.jobFile(id, 'build-1.md', NOTE_A);
    const passing = r.job('note-check', id);
    assert.equal(passing.code, 0, passing.out);
    assert.ok(passing.out.includes('| AC1 | proven | `a.txt` |'), passing.out);
    assert.ok(passing.out.trimEnd().endsWith("No problems: build-1.md passes the gate's build-note check."), passing.out);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(passing.out.includes(gateEvidence(r, id)), `${gateEvidence(r, id)}\n---\n${passing.out}`);

    assert.equal(r.state(id).stage, 'review');
    const before = { folder: jobFolder(r, id), status: wtGit(r, id, 'status', '--porcelain'), head: worktreeHead(r, id) };
    assert.equal(before.status, '');
    assert.equal(r.job('note-check', id).code, 0);
    assert.deepEqual({ folder: jobFolder(r, id), status: wtGit(r, id, 'status', '--porcelain'), head: worktreeHead(r, id) }, before);
  } finally { r.cleanup(); }
});

test('note-check reports a missing build note, and a missing or criterion-less spec as the one problem (#217 AC4, AC5)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check missing');
    rmSync(join(r.root, 'factory', 'jobs', id, 'build-1.md'));
    let out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('build-1.md is missing, so no criterion is accounted for.'), out.out);
    assert.ok(out.out.includes('- build-1.md is missing. Write it in the format in the builder instructions.'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);

    r.jobFile(id, 'build-1.md', NOTE_A);
    rmSync(join(r.root, 'factory', 'jobs', id, 'spec.md'));
    out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('- spec.md is missing from the job folder, so the build has nothing to prove.'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);

    r.jobFile(id, 'spec.md', '# Spec\n');
    out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('- spec.md has no numbered acceptance criteria (a "## Acceptance criteria" section with items AC1, AC2, …), so the build has nothing to prove.'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);
  } finally { r.cleanup(); }
});

test('note-check counts a dirty worktree as a problem, even when the evidence passes on the index (#217 AC6)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check dirty');
    writeFileSync(join(worktreeOf(r.state(id)), 'b.txt'), 'staged\n');
    wtGit(r, id, 'add', 'b.txt');
    let out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('| AC1 | proven | `b.txt` |'), out.out);
    assert.ok(out.out.split('\n').includes(NOTE_DIRTY), out.out);
    assert.ok(!out.out.includes('No problems:'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);

    wtGit(r, id, 'reset', '-q', '--', 'b.txt');
    assert.equal(wtGit(r, id, 'status', '--porcelain'), '?? b.txt\n');
    out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.split('\n').includes(NOTE_DIRTY), out.out);
    assert.ok(out.out.includes('| AC1 | unproven | `b.txt` |'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(2)), out.out);
  } finally { r.cleanup(); }
});

test('note-check refuses an unknown job and a job without a worktree, printing only the error (#217 AC7)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check refusals');
    const before = jobText(r, id, 'job.json');
    assert.deepEqual(r.job('note-check', 'no-such-job'), { code: 1, out: 'ERROR: No job matches "no-such-job". Run: node factory/bin/job.mjs list\n' });
    assert.equal(jobText(r, id, 'job.json'), before);
    r.g('worktree', 'remove', '--force', worktreeOf(r.state(id)));
    assert.deepEqual(r.job('note-check', id), { code: 1, out: `ERROR: Job ${id} has no worktree, so there is no build to check.\n` });
    assert.equal(jobText(r, id, 'job.json'), before);
  } finally { r.cleanup(); }
});

test('help lists note-check directly after pr-preview, in the description column (#217 AC8)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const column = present(lines.find((l) => l.startsWith('  queue '))).indexOf('What is running');
    const at = lines.findIndex((l) => l.startsWith('  pr-preview <job> '));
    assert.equal(lines[at + 1], `${'  note-check <job>'.padEnd(column)}Check build-<round>.md and the commit trailers as the gate will, against the worktree's HEAD; exits 1 on any problem`);
  } finally { r.cleanup(); }
});

test('job.mjs calls checkBuildNote in one place, and runGate gathers no note input itself (#217 AC9)', () => {
  const source = ['job.mts', ...readdirSync(resolve(dirname(JOB), '../cli/job')).filter((n) => n.endsWith('.mts')).sort().map((n) => `job/${n}`)].map((n) => readFileSync(resolve(dirname(JOB), '../cli', n), 'utf8')).join('\n').replace(/\r\n/g, '\n');
  assert.equal(source.split('checkBuildNote(').length - 1, 1);
  const runGate = source.slice(source.indexOf('function runGate('), source.indexOf('\n}\n', source.indexOf('function runGate(')));
  for (const text of ['checkBuildNote(', "git(['ls-files'", "'--name-status'"]) assert.ok(!runGate.includes(text), text);
});

test('note-check does not merge a moved base, so it can fail a citation the gate then proves (#217 AC13)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check moved base');
    onMain(r, 'b.txt', 'b\n');
    const head = worktreeHead(r, id);
    const out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('| AC1 | unproven | `b.txt` |'), out.out);
    assert.equal(worktreeHead(r, id), head);
    assert.ok(!existsSync(join(worktreeOf(r.state(id)), 'b.txt')));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(gateEvidence(r, id).includes('| AC1 | proven | `b.txt` |'), gateEvidence(r, id));
  } finally { r.cleanup(); }
});

const attrSummary = (id: string, checked: number, failed: number, exempt: number) => `Checked ${checked} commit(s) the job added for \`Factory-Job: ${id}\` and a \`Factory-Stage\` that names a factory stage: ${failed} failed, ${exempt} exempt.`;
const attrProblem = (branch: string) => `- Commits on ${branch} do not carry this job's Factory-Job and Factory-Stage trailers (listed under "Commit attribution"). Add them as the builder instructions say: \`git commit --amend\` or \`git rebase --exec\` with \`--trailer\`, over your own commits only.`;
const attrMissing = (sha: string, subject: string) => `- \`${sha.slice(0, 7)}\` ${subject}: no Factory-Job or no Factory-Stage trailer`;
// A commit in the job's worktree, made as a person or a careless builder would: `extra` are more `git commit` arguments.
const attrCommit = (r: Repo, id: string, subject: string, ...extra: string[]) => {
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', subject, ...extra], { cwd: worktreeOf(r.state(id)) });
  return worktreeHead(r, id);
};
const attrTrailers = (id: string, stage = 'build') => ['--trailer', `Factory-Job: ${id}`, '--trailer', `Factory-Stage: ${stage}`];
const mustFixItems = (text: string) => present(present(text.split('\n## Must fix\n\n')[1]).split('\n\n')[0]).split('\n');

test('a new job records attribution with no exempt head, directly after pr (#105 AC10)', () => {
  const r = makeRepo();
  try {
    const s = r.state(createJob(r, '--title', 'Attribute it', '--no-setup').id);
    assert.deepEqual(s.attribution, { exemptHead: null });
    const keys = Object.keys(s);
    assert.deepEqual(keys.slice(keys.indexOf('pr'), keys.indexOf('pr') + 3), ['pr', 'attribution', 'createdAt']);
  } finally { r.cleanup(); }
});

test('gate: commits with this job trailers pass, and the gate merge of a moved base carries them too (#105 AC11)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Attributed work');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    onMain(r, 'm.txt', 'm\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const s = r.state(id);
    const merge = present(attrHead(worktreeOf(s)));
    assert.deepEqual([merge.subject, merge.jobs, merge.stages], [`Merge main into ${s.branch}`, [id], ['gate']]);
    assert.deepEqual(present(s.lastGate).attribution, { checked: 2, exempt: 0, failed: 0 });
    assert.ok(present(s.lastGate).merged, 'the base was merged');
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes(`\n\n## Commit attribution\n\n${attrSummary(id, 2, 0, 0)}\n\n## Re-route\n`), gate);
  } finally { r.cleanup(); }
});

test('gate: a commit without trailers fails the gate after the checks, the base is not merged, and a repeat stalls (#105 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Loose commit');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const loose = attrCommit(r, id, 'loose');
    onMain(r, 'm.txt', 'm\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    let s = r.state(id);
    const gate = jobText(r, id, 'gate-1.md');
    assert.equal(mustFixItems(gate).at(-1), attrProblem(s.branch));
    assert.ok(gate.includes(`\nFailed:\n${attrMissing(loose, 'loose')}`), gate);
    assert.ok(gate.includes('\n## Checks\n'), 'the checks ran');
    assert.deepEqual([worktreeHead(r, id), present(s.lastGate).merged, s.stage, present(s.lastGate).attribution.failed], [loose, undefined, 'build', 1]);
    r.job('gate', id);
    s = r.state(id);
    assert.equal(s.stage, 'needs-human');
    assert.ok(present(s.blockedReason).startsWith(`The gate failed the same way twice in a row, so the build is not converging: attribution ${loose}`), present(s.blockedReason));
  } finally { r.cleanup(); }
});

test('gate: commits are judged by git reading of their trailers, not by the text of the message (#105 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Trailer reading');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const typed = attrCommit(r, id, ['typed', '', 'not a trailer line', `Factory-Job: ${id}`, 'Factory-Stage: build'].join('\n'));
    assert.ok(r.g('log', '-1', '--format=%B', typed).includes('Factory-Stage: build'), 'a text search finds the keys');
    attrCommit(r, id, 'lower', '--trailer', `factory-job: ${id}`, '--trailer', 'factory-stage: build');
    const other = attrCommit(r, id, 'other', '--trailer', 'Factory-Job: 99-other', '--trailer', 'Factory-Stage: build');
    const deploy = attrCommit(r, id, 'deploy', ...attrTrailers(id, 'deploy'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes(`${attrSummary(id, 5, 3, 0)}\n\nFailed:\n${attrMissing(typed, 'typed')}\n- \`${other.slice(0, 7)}\` other: Factory-Job 99-other is not this job\n- \`${deploy.slice(0, 7)}\` deploy: Factory-Stage deploy is not a factory stage\n`), gate);
    assert.doesNotMatch(gate, /` lower:/);
  } finally { r.cleanup(); }
});

test('gate: a job from before the check exempts what its branch already holds, once; an exempt head that is not a full sha checks everything (#105 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'In flight');
    specDone(r, id);
    r.commit(id, 'BROKEN', 'x\n');
    const broken = worktreeHead(r, id);
    editJob(r, id, (s) => { delete s.attribution; });
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.deepEqual(r.state(id).attribution, { exemptHead: broken });
    assert.ok(jobText(r, id, 'gate-1.md').includes(`${attrSummary(id, 0, 0, 1)}\n\nExempt (`), 'the earlier commit is exempt');
    execFileSync('git', ['rm', '-q', 'BROKEN'], { cwd: worktreeOf(r.state(id)) });
    const fix = attrCommit(r, id, 'fix');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes(`Failed:\n${attrMissing(fix, 'fix')}`));
    assert.deepEqual(r.state(id).attribution, { exemptHead: broken }, 'a later gate does not rewrite the field');
    execFileSync('git', ['commit', '-q', '--amend', '--no-edit', ...attrTrailers(id)], { cwd: worktreeOf(r.state(id)) });
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual([r.state(id).attribution, present(r.state(id).lastGate).attribution], [{ exemptHead: broken }, { checked: 1, exempt: 1, failed: 0 }]);

    const relative = toBuild(r, 'Relative exempt head');
    specDone(r, relative);
    r.commit(relative, 'b.txt', 'b\n');
    editJob(r, relative, (s) => { s.attribution = { exemptHead: 'HEAD~1' }; });
    assert.match(r.job('gate', relative).out, /Gate PASSED/);
    assert.deepEqual([r.state(relative).attribution, present(r.state(relative).lastGate).attribution], [{ exemptHead: 'HEAD~1' }, { checked: 1, exempt: 0, failed: 0 }]);

    for (const [title, value] of [['Null attribution', null], ['Array attribution', []], ['String attribution', 'x']] satisfies [string, unknown][]) {
      const other = toBuild(r, title);
      specDone(r, other);
      r.commit(other, `${title.split(' ')[0]}.txt`, 'c\n');
      editJob(r, other, (s) => { s.attribution = value; });
      assert.match(r.job('gate', other).out, /Gate PASSED/, title);
      assert.deepEqual([r.state(other).attribution, present(r.state(other).lastGate).attribution], [{ exemptHead: worktreeHead(r, other) }, { checked: 0, exempt: 1, failed: 0 }], title);
    }
  } finally { r.cleanup(); }
});

test('gate: when listing the commits fails, gate, note-check and the base check stop with the error (#105 AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unknown exempt head');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    editJob(r, id, (s) => { s.attribution = { exemptHead: 'f'.repeat(40) }; });
    const gate = r.job('gate', id);
    assert.notEqual(gate.code, 0);
    assert.ok(gate.out.startsWith('ERROR: Could not list the commits for the attribution check:'), gate.out);
    assert.equal(r.state(id).stage, 'gate');
    const check = r.job('note-check', id);
    assert.notEqual(check.code, 0);
    assert.ok(check.out.includes('ERROR: Could not list the commits for the attribution check:'), check.out);

    const later = toApprove(r, 'Unknown exempt head at the base check', 'b.txt', 'b\n');
    editJob(r, later, (s) => { s.attribution = { exemptHead: 'f'.repeat(40) }; });
    onMain(r, 'm.txt', 'm\n');
    r.job('approve', later, '--decision', 'merge', '--reason', 'ok');
    const s = r.state(later);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.ok(present(s.blockedReason).startsWith('Merge failed: Could not list the commits for the attribution check:'), present(s.blockedReason));
  } finally { r.cleanup(); }
});

test('base check: its merge carries the approve trailers, and a job from before the check exempts its earlier commits (#105 AC17)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const s = r.state(id);
    const merge = present(attrHead(r.root, present(s.lastGate).head));
    assert.deepEqual([merge.subject, merge.jobs, merge.stages], [`Merge main into ${s.branch}`, [id], ['approve']]);
    assert.ok(jobText(r, id, 'base-1.md').includes(`\n## Commit attribution\n\n${attrSummary(id, 2, 0, 0)}`));

    const legacy = toApprove(r, 'Add c', 'c.txt', 'c\n');
    editJob(r, legacy, (j) => { delete j.attribution; });
    const before = worktreeHead(r, legacy);
    onMain(r, 'd.txt', 'd\n');
    assert.match(r.job('approve', legacy, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    assert.deepEqual(r.state(legacy).attribution, { exemptHead: before });
    assert.ok(jobText(r, legacy, 'base-1.md').includes(attrSummary(legacy, 1, 0, 1)));
  } finally { r.cleanup(); }
});

test('host: the landed commit body is the commit subjects and the trailers, and the rebase method sends none (#105 AC19)', () => {
  for (const method of ['squash', 'rebase']) {
    const r = makeRepo({ approval: { auditRate: 0, autoMerge: true, mergeMethod: method } });
    const h = makeHost(r);
    try {
      const id = toApprove(r, 7, 'a.txt', 'a\n');
      const pinned = present(r.state(id).lastGate).head;
      assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/, method);
      const lines = h.log().split('\n');
      const at = lines.indexOf(method === 'rebase' ? `pr merge 7 --rebase --match-head-commit ${pinned}` : `pr merge 7 --squash --match-head-commit ${pinned} --body-file -`);
      assert.ok(at >= 0, h.log());
      const body = method === 'rebase' ? [] : ['* work', '', `Factory-Job: ${id}`, 'Factory-Stage: approve'];
      assert.deepEqual(lines.slice(at + 1, at + 1 + body.length), body, method);
      assert.match(present(lines[at + 1 + body.length]), /^(pr|issue) /, 'the next logged call starts its own line');
    } finally { r.cleanup(); }
  }
});

test('note-check prints the commit attribution section, counts a failure once, and explains a job from before the check (#105 AC21)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check attribution');
    r.jobFile(id, 'build-1.md', NOTE_A);
    const shas = ['one', 'two'].map((subject) => attrCommit(r, id, subject));
    const before = { folder: jobFolder(r, id), status: wtGit(r, id, 'status', '--porcelain'), head: worktreeHead(r, id), job: r.state(id) };
    const out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes(`## Commit attribution\n\n${attrSummary(id, 3, 2, 0)}\n\nFailed:\n${attrMissing(present(shas[1]), 'two')}\n${attrMissing(present(shas[0]), 'one')}\n`), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);
    r.jobFile(id, 'build-1.md', NOTE_B);
    assert.ok(r.job('note-check', id).out.trimEnd().endsWith(noteProblems(2)));
    r.jobFile(id, 'build-1.md', NOTE_A);
    assert.deepEqual({ folder: jobFolder(r, id), status: wtGit(r, id, 'status', '--porcelain'), head: worktreeHead(r, id), job: r.state(id) }, before, 'note-check writes nothing');

    editJob(r, id, (s) => { delete s.attribution; });
    const legacy = r.job('note-check', id);
    assert.equal(legacy.code, 0, legacy.out);
    assert.ok(legacy.out.includes('\nCommit attribution: not checked, because this job has not been through the gate since the check was added. The next gate exempts the commits already on the branch.\n'), legacy.out);
    assert.ok(legacy.out.trimEnd().endsWith("No problems: build-1.md passes the gate's build-note check."));
  } finally { r.cleanup(); }
});
