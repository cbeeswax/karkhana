// End-to-end tests of the job program: the verdict command and the review loop brake, in factory/cli/job/review.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILD_NOTE,
  review,
} from './job-fixtures.mts';
import {
  editJob,
  jobText,
  makeRepo,
  passAllReviews,
  present,
  sloppyOf,
  specDone,
  toBuild,
  unrecorded,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

test('a failed review sends the job back for another round', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Needs rework');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    r.jobFile(id, 'review-1-code.md', review('fail', 'unclear naming'));
    r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
    // A command given no job, or no reviewer, says what it needs and never prints "undefined" (#596).
    assert.match(r.job('status', '').out, /^ERROR: No job was named: give its id or issue number\./m);
    for (const args of [['verdict'], ['verdict', id], ['next'], ['gate']]) {
      const bare = r.job(...args);
      assert.equal(bare.code, 1, args.join(' '));
      assert.ok(!bare.out.includes('undefined'), bare.out);
    }
    assert.match(r.job('verdict').out, /^ERROR: No job was named: give its id or issue number\. Run: node factory\/bin\/job\.mjs list$/m);
    assert.match(r.job('verdict', id).out, /^ERROR: Usage: verdict <job> <reviewer> <pass\|fail>$/m);
    assert.match(r.job('verdict', id, 'code', 'fail').out, /Waiting on: qa/);
    assert.match(r.job('verdict', id, 'qa', 'pass').out, /Review failed \(code\)/);
    assert.equal(r.state(id).stage, 'build');
    assert.equal(r.state(id).round, 2);

    r.commit(id, 'a.txt', 'v2\n');
    r.job('gate', id);
    passAllReviews(r, id);
    assert.equal(r.state(id).stage, 'approve');
  } finally { r.cleanup(); }
});

test('a verdict is refused without the reviewer\'s written findings', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'No findings');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    const out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 1);
    assert.match(out.out, /review-1-code\.md is missing/);
    assert.deepEqual(sloppyOf(r, id), [['review-missing', 'review', 1, 'code']]);
  } finally { r.cleanup(); }
});

test('a verdict its review contradicts, or a review that checked nothing, is refused and changes nothing', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Contradiction');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    r.jobFile(id, 'review-1-code.md', '# Review, round 1: FAIL\n\n## What I checked\n\nRESULT: verdict=fail\n');
    const before = jobText(r, id, 'job.json');
    const out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 1);
    assert.match(out.out, /heading says FAIL, but the verdict being recorded is pass/);
    assert.match(out.out, /no "## What I checked" section with anything in it/);
    assert.match(out.out, /Re-run the code reviewer, or record the verdict its file states\./);
    assert.deepEqual(unrecorded(jobText(r, id, 'job.json')), unrecorded(before));
    assert.deepEqual(sloppyOf(r, id), [['review-refused', 'review', 1, 'code: verdict-contradicts-heading, nothing-checked']]);
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual(Object.keys(sloppyWork.byStage), ['spec', 'build', 'grill', 'review', 'design']);
    assert.deepEqual([sloppyWork.byStage.review, sloppyWork.byKind], [{ occurrences: 1, visits: 1, rate: 1 }, { 'review-refused': 1 }]);
  } finally { r.cleanup(); }
});

// A review file with one finding per marker, each finding's title holding a local path.
const markedReview = (verdict: string, ...markers: string[]) => `# Review, round 1: ${verdict.toUpperCase()}\n\n## Findings\n${markers.map((m, i) => `### [major] finding ${i + 1} in C:\\work\\x.js\n- **Repeats:** ${m}\n`).join('')}\n## What I checked\nThe diff.\n`;

// One review round: code gives this verdict with these markers, qa passes.
function reviewRound(r: Repo, id: string, ...markers: string[]) {
  const { round } = r.state(id);
  r.jobFile(id, `review-${round}-code.md`, markedReview('fail', ...markers));
  assert.equal(r.job('verdict', id, 'code', 'fail').code, 0);
  r.jobFile(id, `review-${round}-qa.md`, review('pass', 'ok'));
  return r.job('verdict', id, 'qa', 'pass');
}

test('loop brake: a review finding marked as not fixed goes to a human instead of another round (#151, AC13, AC15, AC19)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Repeated finding');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    assert.match(reviewRound(r, id, 'no').out, /Review failed \(code\)/);
    const v1 = present(r.state(id).verdicts[1]);
    assert.deepEqual([present(v1.code).repeated, Object.hasOwn(present(v1.qa), 'repeated')], [[], false], 'AC13');
    assert.deepEqual(Object.keys(present(v1.code)).sort(), ['at', 'commit', 'repeated', 'summary', 'verdict']);
    assert.deepEqual(r.state(id).sloppyWork, [], 'a failed round that does not stall records nothing');
    // A job file from before sloppyWork existed: the stall starts the list.
    editJob(r, id, (s) => { delete s.sloppyWork; });
    r.commit(id, 'a.txt', 'v2\n');
    r.job('gate', id);
    const out = reviewRound(r, id, 'yes, still unquoted', 'no');
    assert.match(out.out, /Review FAILED the same way twice: not converging\./);
    const s = r.state(id);
    assert.deepEqual(present(present(s.verdicts[2]).code).repeated, [1]);
    assert.deepEqual([s.stage, s.prevStage, s.waitingFor, present(s.reviewSignatures).length], ['needs-human', 'review', null, 2]);
    assert.equal(s.blockedReason, 'Review round 2 failed the same way as round 1, so the rework is not converging: code finding 1 is marked as not fixed. See review-2-code.md.');
    assert.doesNotMatch(s.blockedReason, /still unquoted|C:|x\.js/, 'AC19: no marker note or finding title');
    assert.deepEqual(present(s.sloppyWork).map((e) => [e.kind, e.stage, e.round, e.detail]), [['rework-repeated', 'build', 2, 'code']]);
    // AC12: a human resume starts the review brake over too.
    assert.equal(r.job('feedback', id, 'quote it this time').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).round, r.state(id).reviewSignatures], ['build', 3, []]);
  } finally { r.cleanup(); }
});

test('loop brake: a second review of the same commit goes to a human (#151, AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Same commit');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    const head = present(r.state(id).lastGate).head;
    reviewRound(r, id, 'no');
    r.jobFile(id, 'build-2.md', BUILD_NOTE);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(r.state(id).lastGate).head, head, 'no new commit');
    reviewRound(r, id, 'no');
    assert.equal(r.state(id).blockedReason, `Review round 2 failed the same way as round 1, so the rework is not converging: the reviewers saw the same commit (${head.slice(0, 7)}) as in round 1. See review-2-code.md.`);
  } finally { r.cleanup(); }
});

test('loop brake: new findings on new commits go back to the builder, the cap still applies, and a pass clears the record (#151, AC17, AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Converging');
    specDone(r, id);
    for (const [round, out] of [[1, /Review failed \(code\)/], [2, /Review failed \(code\)/], [3, /Review rounds exhausted\./]] satisfies [number, RegExp][]) {
      r.commit(id, 'a.txt', `v${round}\n`);
      r.job('gate', id);
      assert.match(reviewRound(r, id, 'no').out, out, `round ${round}`);
      // AC18: an old job without the records behaves as having no earlier one.
      if (round === 1) editJob(r, id, (s) => { delete s.specSignatures; delete s.reviewSignatures; });
    }
    const s = r.state(id);
    assert.deepEqual([s.stage, s.blockedReason, present(s.reviewSignatures).length], ['needs-human', 'Still failing review after 3 review rounds (round 3): code', 2]);

    const passing = toBuild(r, 'Passes later');
    specDone(r, passing);
    r.commit(passing, 'a.txt', 'v1\n');
    r.job('gate', passing);
    reviewRound(r, passing, 'no');
    assert.equal(present(r.state(passing).reviewSignatures).length, 1);
    r.commit(passing, 'a.txt', 'v2\n');
    r.job('gate', passing);
    passAllReviews(r, passing);
    assert.deepEqual([r.state(passing).stage, r.state(passing).reviewSignatures], ['approve', []]);
  } finally { r.cleanup(); }
});
