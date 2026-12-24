// End-to-end tests of the job program: run claims, citations and rework scope, judged as a builder's or reviewer's sloppy work, in factory/cli/job/transition.mts and gate-run.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILD_NOTE,
  review,
} from './job-fixtures.mts';
import {
  editJob,
  jobText,
  makeRepo,
  onMain,
  present,
  sloppyOf,
  specDone,
  toApprove,
  toBuild,
  worktreeOf,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

// ---------------------------------------------------------------- run claims (#243)

// BUILD_NOTE with two run claims, on lines 6 and 7: a script no check runs, and the gate's own check.
const CLAIM_NOTE = `${BUILD_NOTE}\nRan \`node other.js\` and it passed.\nRan \`node check.js\` and it passed.\n`;
const CLAIM_ENTRY = ['run-claim-unbacked', 'build', 1, '1 claim, line 6'];

test('run claims: a gate that ran its checks records the build note\'s unbacked claim and changes nothing else (#243 AC17)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Gate a note');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    const s = r.state(id);
    assert.equal(s.stage, 'review');
    assert.deepEqual(sloppyOf(r, id), [CLAIM_ENTRY]);
    assert.ok(!/claim/i.test(jobText(r, id, 'gate-1.md')), 'the gate file says nothing of run claims');
    assert.ok(!Object.hasOwn(present(s.lastGate), 'runClaims'));
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.build.occurrences], [{ 'run-claim-unbacked': 1 }, 1]);
  } finally { r.cleanup(); }
});

test('run claims: a gate that stopped before its checks judges nothing; every gate run that reached them judges again (#243 AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Claims twice');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    rmSync(join(r.root, 'factory', 'jobs', id, 'pr.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Checks'));
    assert.deepEqual(sloppyOf(r, id), []);

    r.commit(id, 'BROKEN', 'x\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.deepEqual(sloppyOf(r, id), [CLAIM_ENTRY], 'a failing check still shows a run');

    rmSync(join(worktreeOf(r.state(id)), 'BROKEN'));
    r.commit(id, 'b.txt', 'b\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), [CLAIM_ENTRY, CLAIM_ENTRY], 'once per gate run, not once per round');
  } finally { r.cleanup(); }
});

test('run claims: the base check records nothing new (#243 AC19)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    onMain(r, 'b.txt', 'b\n');
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    assert.match(out, /Merged \(factory\)/);
    assert.match(jobText(r, id, 'base-1.md'), /^# Base check, round 1: PASS/);
    assert.deepEqual(r.state(id).sloppyWork, []);
  } finally { r.cleanup(); }
});

test('run claims: verdict refuses a review whose run claim shows no run, and accepts it once the claim shows one (#243 AC20, lesson L117)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Review claims');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const checked = '## What I checked\nRan `node other.js` and it passed.\n';
    r.jobFile(id, 'review-1-code.md', `# Review, round 1: FAIL\n\n${checked}`);
    assert.equal(r.job('verdict', id, 'code', 'pass').code, 1);
    const refused = ['review-refused', 'review', 1, 'code: verdict-contradicts-heading'];
    assert.deepEqual(sloppyOf(r, id), [refused], 'a refused file is not judged');

    r.jobFile(id, 'review-1-code.md', `# Review, round 1: PASS\n\n${checked}The gate ran \`node check.js\` and it passed.\n`);
    let out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 1, 'an unbacked run claim refuses the review');
    assert.match(out.out, /line 4 claims a command ran: give the count, the exit code or a printed line/);
    const claim = ['review-run-claim-unbacked', 'review', 1, 'code: 1 claim, line 4'];
    assert.deepEqual(sloppyOf(r, id), [refused, claim]);

    r.jobFile(id, 'review-1-code.md', `# Review, round 1: PASS\n\n## What I checked\nRan \`node other.js\`: exit code 0.\nThe gate ran \`node check.js\` and it passed.\n`);
    out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 0);
    assert.match(out.out, /Recorded code: pass\. Waiting on: qa\./);

    out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 0);
    assert.deepEqual(sloppyOf(r, id), [refused, claim], 'a repeated verdict judges nothing');

    r.jobFile(id, 'review-1-qa.md', '# Review, round 1: PASS\n\n## What I checked\nThe gate record shows `node check.js` passed with exit code 0. I never ran the suite again.\n');
    assert.equal(r.job('verdict', id, 'qa', 'pass').code, 0);
    assert.deepEqual(sloppyOf(r, id), [refused, claim]);
    assert.equal(r.state(id).stage, 'approve');
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.review.occurrences], [{ 'review-refused': 1, 'review-run-claim-unbacked': 1 }, 2]);
  } finally { r.cleanup(); }
});

test('run claims: a gate with no checks configured judges every claim against none (#243 AC23)', () => {
  const r = makeRepo({ checks: [] });
  try {
    const id = toBuild(r, 'No checks');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    assert.equal(present(r.state(id).lastGate).none, true);
    assert.deepEqual(sloppyOf(r, id), [['run-claim-unbacked', 'build', 1, '2 claims, lines 6, 7']]);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- citations (#244)

// Line 5 lists a file the branch never touched, and line 8 quotes a name README.md does not hold.
const CITE_NOTE = ['# Build, round 1', '', '## What changed', '- `./a.txt`: the new file, written like `src/model.js`.', '- `src/gone.js`: removed.', '',
  '## Acceptance criteria', '- AC1: met. Proven by `./a.txt` ("v1") and `./README.md` ("demo", "absent name").', ''].join(String.fromCharCode(10));
const CITE_ENTRY = ['citation-contradicted', 'build', 1, '2 citations, lines 5, 8'];

test('citations: a gate that ran its checks records the build note\'s contradicted citations and changes nothing else (#244 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Gate cited files');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    const s = r.state(id);
    assert.equal(s.stage, 'review');
    assert.deepEqual(sloppyOf(r, id), [CITE_ENTRY]);
    assert.ok(!/citation/i.test(jobText(r, id, 'gate-1.md')), 'the gate file says nothing of citations');
    assert.ok(!Object.hasOwn(present(s.lastGate), 'citations'));
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.build.occurrences], [{ 'citation-contradicted': 1 }, 1]);
  } finally { r.cleanup(); }
});

test('citations: a gate that stopped before its checks judges nothing; every gate run that reached them judges again (#244 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Citations twice');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    rmSync(join(r.root, 'factory', 'jobs', id, 'pr.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Checks'));
    assert.deepEqual(sloppyOf(r, id), []);

    r.commit(id, 'BROKEN', 'x\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.deepEqual(sloppyOf(r, id), [CITE_ENTRY], 'a failing gate that reached its checks still judges');

    rmSync(join(worktreeOf(r.state(id)), 'BROKEN'));
    r.commit(id, 'b.txt', 'b\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), [CITE_ENTRY, CITE_ENTRY], 'once per gate run, not once per round');
  } finally { r.cleanup(); }
});

test('citations: the base check records nothing new (#244 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    onMain(r, 'b.txt', 'b\n');
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    assert.match(out, /Merged \(factory\)/);
    assert.match(jobText(r, id, 'base-1.md'), /^# Base check, round 1: PASS/);
    assert.deepEqual(r.state(id).sloppyWork, []);
  } finally { r.cleanup(); }
});

test('citations: verdict judges a reviewer\'s first accepted review in a round against the gated commit, and only counts (#244 AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Review citations');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const reviewText = (heading: string) => [`# Review, round 1: ${heading}`, '', '## Findings', '### [major] Reads past the config',
      '- **Where:** factory/factory.config.json:9, src/missing.js:3 and `factory/factory.config.json:1`', '- **Repeats:** no', '',
      '## What I checked', 'The diff and `src/elsewhere.js`.', ''].join('\n');
    // A review with a finding is a FAIL (#634), so the refused file is the one whose heading says PASS.
    r.jobFile(id, 'review-1-code.md', reviewText('PASS'));
    assert.equal(r.job('verdict', id, 'code', 'fail').code, 1);
    const refused = ['review-refused', 'review', 1, 'code: verdict-contradicts-heading'];
    assert.deepEqual(sloppyOf(r, id), [refused], 'a refused file is not judged');

    r.jobFile(id, 'review-1-code.md', reviewText('FAIL'));
    let out = r.job('verdict', id, 'code', 'fail');
    assert.equal(out.code, 0);
    assert.match(out.out, /Recorded code: fail\. Waiting on: qa\./);
    const cited = ['review-citation-contradicted', 'review', 1, 'code: 2 citations, lines 5, 5'];
    assert.deepEqual(sloppyOf(r, id), [refused, cited]);

    out = r.job('verdict', id, 'code', 'fail');
    assert.equal(out.code, 0);
    assert.deepEqual(sloppyOf(r, id), [refused, cited], 'a repeated verdict judges nothing');

    editJob(r, id, (s) => { present(s.lastGate).head = '0'.repeat(40); });
    r.jobFile(id, 'review-1-qa.md', reviewText('FAIL'));
    assert.equal(r.job('verdict', id, 'qa', 'fail').code, 0);
    assert.deepEqual(sloppyOf(r, id), [refused, cited], 'a tree git cannot read judges nothing');
    // Both reviews failed, so the job is back with the builder.
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['build', null]);
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.review.occurrences], [{ 'review-refused': 1, 'review-citation-contradicted': 1 }, 2]);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- a rework that touched no cited file (#245)

const SCOPE_REVIEW = (where: string) => ['# Review, round 1: FAIL', '', '## Findings', '### [major] The first line is wrong', `- **Where:** ${where}`,
  '- **Repeats:** no', '', '## What I checked', 'The diff.', ''].join(String.fromCharCode(10));
const UNTOUCHED = ['rework-untouched', 'build', 2, 'code'];

// Round 1 commits a.txt and passes its gate; code fails citing `where`, qa passes, and the job is back in build for round 2.
function failedCiting(r: Repo, title: string, where: string) {
  const id = toBuild(r, title);
  specDone(r, id);
  r.commit(id, 'a.txt', 'v1\n');
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  assert.deepEqual(sloppyOf(r, id), [], 'round 1 is a first review');
  r.jobFile(id, 'review-1-code.md', SCOPE_REVIEW(where));
  assert.equal(r.job('verdict', id, 'code', 'fail').code, 0);
  r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
  assert.match(r.job('verdict', id, 'qa', 'pass').out, /Review failed \(code\)/);
  assert.deepEqual(sloppyOf(r, id), [], 'the round 1 reviews record nothing');
  return id;
}

test('rework scope: a rework that touches no cited file is counted once at its gate (#245 AC9)', () => {
  const r = makeRepo();
  try {
    const id = failedCiting(r, 'Rework once', '`./a.txt:1`');
    r.commit(id, 'b.txt', 'b\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), [UNTOUCHED]);
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.build.occurrences], [{ 'rework-untouched': 1 }, 1]);
    assert.doesNotMatch(jobText(r, id, 'gate-2.md'), /untouched|rework-scope/i);
    assert.deepEqual(Object.keys(present(present(r.state(id).verdicts['1']).code)).sort(), ['at', 'commit', 'repeated', 'summary', 'verdict']);

    editJob(r, id, (s) => { s.stage = 'build'; });
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), [UNTOUCHED], 'at most one per round');
  } finally { r.cleanup(); }
});

test('rework scope: a base merge never counts as touching a cited file (#245 AC10)', () => {
  const r = makeRepo();
  try {
    const NL = String.fromCharCode(10);
    const id = failedCiting(r, 'Rework scope, base moved', '`./README.md:1`');
    onMain(r, 'README.md', '# demo' + NL + 'more' + NL);
    r.commit(id, 'b.txt', 'b\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const s = r.state(id);
    assert.ok(present(s.lastGate).merged, 'the gate merged the moved base');
    assert.deepEqual(sloppyOf(r, id), [UNTOUCHED]);
    const failed = present(present(s.verdicts['1']).code).commit;
    assert.deepEqual(r.g('diff', '--name-only', present(failed), present(s.lastGate).head).trim().split(NL), ['README.md', 'b.txt'],
      'a two-dot diff would count the base change as touching the cited file');
  } finally { r.cleanup(); }
});

test('rework scope: a renamed cited file counts as touched (#245 AC11)', () => {
  const r = makeRepo();
  try {
    const NL = String.fromCharCode(10);
    const id = failedCiting(r, 'Rework scope, rename', '`./a.txt:1`');
    rmSync(join(worktreeOf(r.state(id)), 'a.txt'));
    r.commit(id, 'c.txt', 'v1' + NL, 'rename a.txt to c.txt');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), []);
    const s = r.state(id);
    const range = present(present(s.verdicts['1']).code).commit + '..' + present(s.lastGate).head;
    assert.deepEqual(r.g('log', '-M', '--first-parent', '--no-merges', '--name-only', '--format=', range).trim().split(NL), ['c.txt'],
      'a rename-detecting log would lose the cited a.txt');
  } finally { r.cleanup(); }
});

test('rework scope: a missing review file records nothing (#245 AC12)', () => {
  const r = makeRepo();
  try {
    const id = failedCiting(r, 'Rework scope, no review file', '`./a.txt:1`');
    r.commit(id, 'b.txt', 'b\n');
    rmSync(join(r.root, 'factory', 'jobs', id, 'review-1-code.md'));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), []);
  } finally { r.cleanup(); }
});
