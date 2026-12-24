// Tests of the commands area (factory/lib/core/commands/feedback.mts, #588): what the feedback, block and reject
// commands decide, without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  budgetGrant,
  decideBlock,
  decideFeedback,
  decideReject,
  mergeConfig,
  nextFeedbackNumber,
  rejectReport,
} from '../factory/lib/core.mts';
import type { CommandJob, FeedbackDecision, FeedbackFollowUp, FeedbackInput, RejectInput } from '../factory/lib/core/commands/index.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const cfg = DEFAULT_CONFIG;

/** A job in `stage`, with any field changed. */
function job(stage: string, more: Record<string, unknown> = {}): CommandJob {
  return { id: 'j-1', stage, branch: 'factory/j-1', round: 2, specRound: 3, gateFailures: 4, usage: [], ...more };
}

const blocked = (prevStage: string | null, more: Record<string, unknown> = {}): CommandJob =>
  job('needs-human', { prevStage, blockedReason: 'stuck', waitingFor: null, ...more });

const input = (more: Partial<FeedbackInput> = {}): FeedbackInput =>
  ({ text: 'fix the thing', to: undefined, feedbackNumber: 2, grillFileExists: false, cfg, now: NOW, ...more });

/** decideFeedback, checked not to change the job it was given. */
function decide(j: CommandJob, i: FeedbackInput = input()): FeedbackDecision {
  const before = structuredClone(j);
  const d = decideFeedback(j, i);
  assert.deepEqual(j, before, 'the job is not changed');
  return d;
}

/** What follows the recorded feedback; fails when the decision is a refusal. */
function followUp(d: FeedbackDecision): FeedbackFollowUp {
  assert.equal(d.kind, 'record');
  return d.kind === 'record' ? d.then : { kind: 'report', message: '' };
}

/** The resume of a decision; fails when it is anything else. */
function resume(d: FeedbackDecision) {
  const then = followUp(d);
  assert.equal(then.kind, 'resume', JSON.stringify(then));
  if (then.kind !== 'resume') throw new Error('not a resume');
  return then;
}

test('decideFeedback refuses no text and a finished job, before anything is written (#588)', () => {
  for (const text of ['', '   ']) {
    assert.deepEqual(decide(job('build'), input({ text })), { kind: 'refuse', message: 'Usage: feedback <job> "<what the human said>" [--to <stage>] [--allow-journey <path>]' });
  }
  // The usage refusal comes first, even on a finished job.
  assert.deepEqual(decide(job('merged'), input({ text: '' })), { kind: 'refuse', message: 'Usage: feedback <job> "<what the human said>" [--to <stage>] [--allow-journey <path>]' });
  for (const stage of ['merged', 'rejected', 'split']) {
    assert.deepEqual(decide(job(stage)), { kind: 'refuse', message: `Job j-1 is already ${stage}.` });
  }
});

test('decideFeedback on a running job writes the next feedback file, records a correction and only reports (#588)', () => {
  assert.deepEqual(decide(job('build'), input({ text: '  fix the thing \n', feedbackNumber: 3 })), {
    kind: 'record',
    file: { name: 'feedback-3.md', content: '# Human feedback 3\n\nGiven while the job was in: build\n\nfix the thing' },
    mistake: { stage: 'build', kind: 'human-correction', detail: 'fix the thing' },
    then: { kind: 'report', message: 'Feedback recorded as feedback-3.md.' },
  });
  // --to is not read on a job that is not blocked.
  assert.deepEqual(followUp(decide(job('spec'), input({ to: 'nowhere' }))), { kind: 'report', message: 'Feedback recorded as feedback-2.md.' });
});

test('decideFeedback: the mistake by what the job waits for, charged to the stage it was blocked in (#588)', () => {
  const mistakeOf = (j: CommandJob, i?: FeedbackInput) => { const d = decide(j, i); return d.kind === 'record' ? d.mistake : 'refused'; };
  assert.equal(mistakeOf(blocked('intake', { waitingFor: 'pick' })), null, 'a pick waiting to start: no mistake');
  assert.deepEqual(mistakeOf(blocked('grill', { waitingFor: 'answers' })), { stage: 'grill', kind: 'human-answer', detail: 'fix the thing' });
  assert.deepEqual(mistakeOf(blocked('review')), { stage: 'review', kind: 'human-correction', detail: 'fix the thing' });
  assert.deepEqual(mistakeOf(blocked('build', { waitingFor: 'budget' })), { stage: 'build', kind: 'human-correction', detail: 'fix the thing' });
  assert.deepEqual(mistakeOf(job('gate', { waitingFor: 'answers' })), { stage: 'gate', kind: 'human-answer', detail: 'fix the thing' });
  // prevStage as the job holds it: null, or absent. Such a job resumes only with --to (#591).
  assert.deepEqual(mistakeOf(blocked(null, { waitingFor: null }), input({ to: 'spec' })), { stage: null, kind: 'human-correction', detail: 'fix the thing' });
  const { prevStage: _, ...noPrev } = blocked('build');
  assert.deepEqual(mistakeOf(noPrev, input({ to: 'spec' })), { stage: undefined, kind: 'human-correction', detail: 'fix the thing' });
});

test('decideFeedback: the file names the blocked reason when there is one (#588)', () => {
  const d = decide(blocked('build', { blockedReason: 'Gate failed twice' }));
  assert.equal(d.kind === 'record' && d.file.content, '# Human feedback 2\n\nGiven while the job was in: needs-human (Gate failed twice)\n\nfix the thing');
  const plain = decide(blocked('build', { blockedReason: null }));
  assert.equal(plain.kind === 'record' && plain.file.content, '# Human feedback 2\n\nGiven while the job was in: needs-human\n\nfix the thing');
});

test('decideFeedback resumes into the stage before the block, or into --to (#588)', () => {
  const cases: [string | null, string | true | undefined, string][] = [
    ['approve', undefined, 'build'], ['review', undefined, 'build'], ['gate', undefined, 'build'], ['grill', undefined, 'spec'],
    ['intake', undefined, 'intake'], ['design', undefined, 'design'], ['spec', undefined, 'spec'], ['acceptance', undefined, 'acceptance'], ['build', undefined, 'build'],
    ['review', 'spec', 'spec'], ['gate', 'design', 'design'], ['build', 'intake', 'intake'], ['grill', 'acceptance', 'acceptance'],
    // An empty --to= is no --to.
    ['review', '', 'build'],
  ];
  for (const [prev, to, want] of cases) {
    const r = resume(decide(blocked(prev), input({ to })));
    assert.equal(r.to, want, `${prev} --to ${String(to)}`);
    assert.equal(r.note, 'human feedback 2');
    assert.equal(r.message, 'Feedback recorded as feedback-2.md. Job resumed.');
    assert.deepEqual(r.cleared, { blockedReason: null, waitingFor: null });
  }
});

test('decideFeedback refuses a stage it cannot resume into before anything is written (#591)', () => {
  const USE = 'Use --to intake, design, spec, acceptance or build.';
  // A --to that names no resume stage is refused by what was typed.
  for (const [to, shown] of [['gate', 'gate'], ['review', 'review'], [true, 'true'], ['Build', 'Build']] as const) {
    assert.deepEqual(decide(blocked('build'), input({ to })), { kind: 'refuse', message: `Cannot resume into "${shown}". ${USE}` }, shown);
  }
  // With no --to, a job stopped in a stage feedback cannot resume says so, and never prints "null".
  for (const prev of ['needs-human', 'merged']) {
    assert.deepEqual(decide(blocked(prev)), { kind: 'refuse', message: `Job j-1 was stopped in "${prev}", which feedback cannot resume. ${USE}` }, prev);
  }
  const { prevStage: _, ...noPrev } = blocked('build');
  for (const j of [blocked(null), noPrev]) assert.deepEqual(decide(j), { kind: 'refuse', message: `Job j-1 records no stage to resume into. ${USE}` });
  // A --to that can be resumed into rescues each of them.
  for (const j of [blocked(null), blocked('merged')]) assert.equal(resume(decide(j, input({ to: 'spec' }))).to, 'spec');
});

test('nextFeedbackNumber is one past the highest feedback file, so a gap overwrites nothing (#591)', () => {
  const rows: [string[], number][] = [
    [[], 1],
    [['feedback-1.md'], 2],
    [['feedback-1.md', 'feedback-2.md'], 3],
    [['feedback-2.md'], 3],
    [['feedback-1.md', 'feedback-10.md', 'feedback-9.md'], 11],
    [['feedback-03.md'], 4],
    [['brief.md', 'feedback-x.md', 'feedback-.md', 'feedback-2.md.bak', 'xfeedback-7.md', 'feedback-4-old.md'], 1],
    [['feedback-0.md'], 1],
  ];
  for (const [names, expected] of rows) assert.equal(nextFeedbackNumber(names), expected, names.join(' '));
});

test('decideFeedback: a job waiting on its budget gets a fresh grant on resume, after the ones it has (#588)', () => {
  const usage = [{ stage: 'build', model: 'x', input: 10, output: 5 }];
  const grant = budgetGrant({ usage }, cfg, NOW);
  assert.deepEqual(resume(decide(blocked('build', { waitingFor: 'budget', usage }))).changes.budgetGrants, [grant]);
  const earlier = { at: '2026-12-01T00:00:00.000Z', spent: 1, unit: 'tokens' };
  assert.deepEqual(resume(decide(blocked('build', { waitingFor: 'budget', usage, budgetGrants: [earlier] }))).changes.budgetGrants, [earlier, grant]);
  assert.deepEqual(resume(decide(blocked('build', { waitingFor: 'budget', usage, budgetGrants: 'broken' }))).changes.budgetGrants, [grant]);
  assert.equal('budgetGrants' in resume(decide(blocked('build'))).changes, false, 'no grant when not waiting on the budget');
});

test('decideFeedback: the field changes of a resume, in the order they are assigned (#588)', () => {
  // To build from review: the round goes up and the gate failures reset.
  assert.deepEqual(Object.entries(resume(decide(blocked('review'))).changes), [
    ['round', 3], ['gateFailures', 0], ['gateSignatures', []], ['specSignatures', []], ['reviewSignatures', []],
  ]);
  // To intake: the lesson set is cleared; nothing else but the signatures.
  assert.deepEqual(Object.entries(resume(decide(blocked('review', { waitingFor: 'budget' }), input({ to: 'intake' }))).changes).map(([k]) => k),
    ['budgetGrants', 'lessonSet', 'round', 'gateSignatures', 'specSignatures', 'reviewSignatures']);
  const roundAndFailures = (prev: string, to?: string) => { const c = resume(decide(blocked(prev), input({ to }))).changes; return [c.round, c.gateFailures, c.lessonSet]; };
  assert.deepEqual(roundAndFailures('approve'), [3, 0, undefined], 'approve into build: next round');
  assert.deepEqual(roundAndFailures('review'), [3, 0, undefined], 'review into build: next round');
  assert.deepEqual(roundAndFailures('gate'), [2, 0, undefined], 'gate into build: same round, failures reset');
  assert.deepEqual(roundAndFailures('build'), [2, 0, undefined], 'build into build');
  assert.deepEqual(roundAndFailures('review', 'spec'), [2, undefined, undefined], 'review into spec: no reset');
  assert.deepEqual(roundAndFailures('design', 'intake'), [2, undefined, null], 'into intake: the lesson set goes');
  assert.deepEqual(roundAndFailures('design'), [2, undefined, undefined]);
});

test('decideFeedback: the spec round goes up only into spec with a grill file, and settles only an answered spec check (#588)', () => {
  const step = (prev: string, more: Partial<FeedbackInput>, waitingFor: string | null = null) => resume(decide(blocked(prev, { waitingFor }), input(more))).specRound;
  assert.deepEqual(step('grill', { grillFileExists: true }, 'answers'), { kind: 'raise', settle: 'answered', to: 4 });
  assert.deepEqual(step('grill', { grillFileExists: true }), { kind: 'raise', settle: null, to: 4 }, 'not waiting for answers: nothing settled');
  assert.deepEqual(step('review', { grillFileExists: true, to: 'spec' }), { kind: 'raise', settle: null, to: 4 });
  assert.deepEqual(step('spec', { grillFileExists: true }, 'answers'), { kind: 'raise', settle: null, to: 4 }, 'answers settle only a spec check');
  assert.deepEqual(step('grill', { grillFileExists: false }, 'answers'), { kind: 'keep' }, 'no grill file: the round stays');
  assert.deepEqual(step('grill', { grillFileExists: true, to: 'build' }, 'answers'), { kind: 'keep' }, 'not into spec: the round stays');
});

test('decideBlock: a finished or blocked job is refused; the reason defaults (#588)', () => {
  for (const stage of ['merged', 'rejected', 'split', 'needs-human']) assert.deepEqual(decideBlock(job(stage), { reason: 'x' }), { kind: 'refuse', message: `Job j-1 is ${stage}.` });
  const dflt = 'Blocked by an agent. See the job files.';
  for (const [reason, want] of [[undefined, dflt], [true, dflt], ['', dflt], ['Needs a key', 'Needs a key']] as const) {
    const j = job('build');
    const before = structuredClone(j);
    assert.deepEqual(decideBlock(j, { reason }), { kind: 'block', reason: want, message: 'Blocked.' });
    assert.deepEqual(j, before);
  }
});

test('decideReject: a finished job is refused; the reason defaults (#588)', () => {
  const facts: RejectInput = { reason: undefined, codeHostEnabled: false, originExists: false, branchPushed: false, trackerEnabled: false, cfg };
  for (const stage of ['merged', 'rejected', 'split']) assert.deepEqual(decideReject(job(stage), facts), { kind: 'refuse', message: `Job j-1 is already ${stage}.` });
  for (const [reason, want] of [[undefined, 'Rejected'], [true, 'Rejected'], ['', 'Rejected'], ['Out of scope', 'Out of scope']] as const) {
    assert.deepEqual(decideReject(job('needs-human'), { ...facts, reason }), { kind: 'reject', steps: [
      { kind: 'transition', note: want }, { kind: 'save' }, { kind: 'cleanup-worktree' }, { kind: 'comment', body: `rejected. ${want}` }, { kind: 'report' },
    ] });
  }
});

test('decideReject: the job is rejected and saved before any host step, by every combination of the facts (#588, #592)', () => {
  const pr = { number: 7, url: null };
  for (let bits = 0; bits < 64; bits++) {
    const [hasPr, codeHostEnabled, originExists, hasIssue, trackerEnabled, branchPushed] = [0, 1, 2, 3, 4, 5].map((b) => Boolean(bits & (1 << b)));
    const j = job('review', { pr: hasPr ? pr : null, issue: hasIssue ? 12 : null });
    const before = structuredClone(j);
    const d = decideReject(j, { reason: 'No', codeHostEnabled: Boolean(codeHostEnabled), originExists: Boolean(originExists), branchPushed: Boolean(branchPushed), trackerEnabled: Boolean(trackerEnabled), cfg });
    assert.deepEqual(j, before);
    const want = [
      { kind: 'transition', note: 'No' },
      { kind: 'save' },
      { kind: 'cleanup-worktree' },
      ...(hasPr && codeHostEnabled ? [{ kind: 'close-pull', number: 7 }] : []),
      // A branch that was pushed is deleted whether or not it has a pull request.
      ...((hasPr && originExists) || branchPushed ? [{ kind: 'delete-remote-branch', branch: 'factory/j-1' }] : []),
      { kind: 'comment', body: 'rejected. No' },
      ...(hasIssue && trackerEnabled ? [{ kind: 'remove-label', issue: 12, label: cfg.label }] : []),
      { kind: 'report' },
    ];
    assert.deepEqual(d, { kind: 'reject', steps: want }, `facts ${bits.toString(2)}`);
  }
});

test('rejectReport: what could not be cleaned up on the host is said after the rejection (#592)', () => {
  assert.equal(rejectReport({ closePull: null, deleteBranch: null }), 'Rejected.');
  assert.equal(rejectReport({ closePull: { number: 7, err: 'HTTP 503' }, deleteBranch: null }), 'Rejected.\nCould not close pull request #7: HTTP 503. Close it on the host.');
  const gone = "error: unable to delete 'factory/j-1': remote ref does not exist\nerror: failed to push some refs to 'https://example.invalid/o/r'";
  assert.equal(rejectReport({ closePull: null, deleteBranch: { branch: 'factory/j-1', err: gone } }), 'Rejected.', 'a branch the host already removed is no problem');
  const denied = "To https://example.invalid/o/r\n ! [remote rejected] factory/j-1 (protected)\nerror: failed to push some refs to 'https://example.invalid/o/r'";
  assert.equal(rejectReport({ closePull: { number: 7, err: '' }, deleteBranch: { branch: 'factory/j-1', err: denied } }),
    "Rejected.\nCould not close pull request #7: the host gave no reason. Close it on the host.\nCould not delete the branch factory/j-1 on origin: error: failed to push some refs to 'https://example.invalid/o/r'. Delete it with: git push origin --delete factory/j-1");
  assert.equal(rejectReport({ closePull: null, deleteBranch: { branch: 'b', err: '' } }), 'Rejected.\nCould not delete the branch b on origin: git gave no reason. Delete it with: git push origin --delete b');
});

test('the decisions do not change the job they decide on (#588)', () => {
  const j = blocked('grill', { waitingFor: 'budget', budgetGrants: [{ at: 'x', spent: 0, unit: 'tokens' }], lessonSet: 'L', gateSignatures: ['a'], specSignatures: ['b'], reviewSignatures: ['c'] });
  const before = structuredClone(j);
  resume(decideFeedback(j, input({ to: 'intake', grillFileExists: true })));
  resume(decideFeedback(j, input({ grillFileExists: true })));
  assert.deepEqual(j, before);
});

// ---------------------------------------------------------------- --allow-journey (#642)

const journeyCfg = (): FeedbackInput['cfg'] => {
  const c = mergeConfig(cfg, { journeyTests: ['e2e/**'] });
  if (!isConfig(c)) throw new Error('mergeConfig gives a whole config');
  return c;
};
function isConfig(x: unknown): x is FeedbackInput['cfg'] {
  return typeof x === 'object' && x !== null && 'journeyTests' in x;
}
const USAGE = 'Usage: feedback <job> "<what the human said>" [--to <stage>] [--allow-journey <path>]';
const ALLOWANCE = { path: 'e2e/checkout.spec.ts', by: 'human', at: '2026-12-22T10:00:00.000Z', round: 2 } as const;

test('feedback --allow-journey records who, when and the round for a path the journey list matches, and resumes as feedback does (#642)', () => {
  const d = decide(blocked('gate'), input({ allowJourney: 'e2e/checkout.spec.ts', cfg: journeyCfg() }));
  assert.equal(d.kind, 'record');
  if (d.kind !== 'record') return;
  assert.deepEqual(d.allowance, ALLOWANCE);
  const then = resume(d);
  assert.equal(then.to, 'build');
  assert.equal(then.message, 'Feedback recorded as feedback-2.md. This job may change the journey test e2e/checkout.spec.ts; it goes to a human at approval. Job resumed.');
  // A job that is not blocked keeps going; the allowance is still recorded.
  const running = decide(job('build'), input({ allowJourney: ' e2e/checkout.spec.ts ', cfg: journeyCfg() }));
  assert.ok(running.kind === 'record' && running.allowance?.path === 'e2e/checkout.spec.ts');
  assert.deepEqual(followUp(running), { kind: 'report', message: 'Feedback recorded as feedback-2.md. This job may change the journey test e2e/checkout.spec.ts; it goes to a human at approval.' });
});

test('feedback --allow-journey: recorded once per path; without the flag nothing changes (#642)', () => {
  const again = decide(job('build', { journeyAllowed: [ALLOWANCE] }), input({ allowJourney: 'e2e/checkout.spec.ts', cfg: journeyCfg() }));
  assert.ok(again.kind === 'record' && !('allowance' in again));
  assert.match(followUp(again).message, /e2e\/checkout\.spec\.ts \(already allowed\); it goes to a human at approval\.$/);
  const other = decide(job('build', { journeyAllowed: [ALLOWANCE] }), input({ allowJourney: 'e2e/b.ts', cfg: journeyCfg() }));
  assert.ok(other.kind === 'record' && other.allowance?.path === 'e2e/b.ts');
  const plain = decide(job('build'), input({ cfg: journeyCfg() }));
  assert.ok(plain.kind === 'record' && !('allowance' in plain));
  assert.deepEqual(followUp(plain), { kind: 'report', message: 'Feedback recorded as feedback-2.md.' });
});

test('feedback --allow-journey refuses, before anything is written, a bare flag, a path off the list, or a project with no list (#642)', () => {
  const refuse = (allowJourney: FeedbackInput['allowJourney'], c: FeedbackInput['cfg'] = journeyCfg()): string => {
    const d = decide(blocked('gate'), input({ allowJourney, cfg: c }));
    assert.equal(d.kind, 'refuse');
    return d.kind === 'refuse' ? d.message : '';
  };
  assert.equal(refuse(true), `--allow-journey needs the path of a journey test. ${USAGE}`);
  assert.equal(refuse('  '), `--allow-journey needs the path of a journey test. ${USAGE}`);
  assert.equal(refuse('src/a.ts'), `"src/a.ts" matches no journeyTests pattern (e2e/**). ${USAGE}`);
  assert.equal(refuse('e2e'), `"e2e" matches no journeyTests pattern (e2e/**). ${USAGE}`);
  assert.equal(refuse('e2e/a.ts', cfg), `This project lists no journey tests (journeyTests in factory.config.json), so there is nothing to allow. ${USAGE}`);
  // The text and a finished job are still refused first.
  assert.deepEqual(decide(job('build'), input({ text: '', allowJourney: 'src/a.ts', cfg: journeyCfg() })), { kind: 'refuse', message: USAGE });
  assert.deepEqual(decide(job('merged'), input({ allowJourney: 'src/a.ts', cfg: journeyCfg() })), { kind: 'refuse', message: 'Job j-1 is already merged.' });
});
