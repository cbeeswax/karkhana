// End-to-end tests of the job program: the spec check's gaps, a human's answers and the recommendations the factory accepts, in factory/cli/job/grill.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HistoryEntry } from '../factory/lib/core/types.mts';
import {
  READABLE_GRILL,
  markedGrill,
} from './job-fixtures.mts';
import {
  createJob,
  jobText,
  makeRepo,
  present,
  reviseSpec,
  sloppyOf,
  specDone,
  toBuild,
  withEarlier,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

test('spec check: gaps the builder can close go to build in builder-gaps.md, with no spec round (#399)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Builder gaps', undefined, 'feature');
    r.job('spec-done', id);
    r.jobFile(id, 'grill-1.md', READABLE_GRILL.replace('**Needs a human:** no', '**Needs a human:** no\n  **Builder can close:** yes'));
    const out = r.job('grill', id, '--result', 'revise', '--summary', 'one small gap');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /only gaps the builder can close: see builder-gaps\.md/);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['build', 1], 'no further spec round');
    const gaps = jobText(r, id, 'builder-gaps.md');
    assert.match(gaps, /^# Gaps the builder closes\n/);
    assert.match(gaps, /\n## G1\.1\n\n- \*\*Gap:\*\* what an empty list returns\.\n/);
  } finally { r.cleanup(); }
});

test('spec check: gaps go back to the spec writer, then to a human when they persist', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Vague feature', undefined, 'feature');
    assert.equal(r.job('grill', id, '--result', 'clear').code, 1, 'cannot grill before the spec is written');
    assert.deepEqual(sloppyOf(r, id), [], 'a grill in the wrong stage records nothing');
    r.job('spec-done', id);
    assert.match(r.job('grill', id, '--result', 'revise').out, /grill-1\.md is missing/);
    assert.deepEqual(sloppyOf(r, id), [['grill-missing', 'grill', 1, 'spec round 1']]);

    assert.match(specDone(r, id, 'revise').out, /gaps the spec writer can close/);
    assert.equal(r.state(id).stage, 'spec');
    assert.equal(r.state(id).specRound, 2);

    assert.match(specDone(r, id, 'revise').out, /questions for a human/, 'second failed check stops the loop');
    assert.equal(r.state(id).stage, 'needs-human');
    assert.equal(r.state(id).waitingFor, 'answers');
    assert.match(present(r.state(id).blockedReason), /still has gaps after 2 attempts/);
  } finally { r.cleanup(); }
});

test('spec check: a human can answer the questions or accept the recommendations', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Needs a decision', undefined, 'feature');
    assert.match(specDone(r, id, 'ask').out, /questions for a human/);
    assert.equal(r.state(id).waitingFor, 'answers');

    assert.match(r.job('approve-human', id).out, /Recommended answers accepted/);
    assert.equal(r.state(id).stage, 'spec');
    assert.equal(r.state(id).specRound, 2);
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', id, 'feedback-1.md'), 'utf8'), /accepted every recommended answer in grill-1\.md/);

    assert.match(specDone(r, id, 'ask').out, /questions for a human/);
    r.job('feedback', id, '1:', 'option', 'B');
    assert.equal(r.state(id).stage, 'spec');
    assert.equal(r.state(id).specRound, 3);
    assert.match(specDone(r, id).out, /Spec check passed/);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

// Takes a job through the spec check with this grill file and result, revising first when the rounds must be used up.
function grillWith(r: Repo, id: string, text: string, result = 'revise') {
  if (result === 'revise' && r.state(id).specRound < 2) { r.job('spec-done', id); r.jobFile(id, `grill-${r.state(id).specRound}.md`, text); r.job('grill', id, '--result', 'revise'); }
  reviseSpec(r, id);
  r.job('spec-done', id);
  r.jobFile(id, `grill-${r.state(id).specRound}.md`, withEarlier(r, id, text));
  return r.job('grill', id, '--result', result, '--summary', 'gaps').out;
}

test('spec check: the factory accepts the recommendations itself when no item needs a human', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Clear recommendations', undefined, 'feature');
    const out = grillWith(r, id, markedGrill());
    assert.match(out, /The factory accepted the spec check's recommended answers \(no item needed a human\)\. The spec writer will fold them in from feedback-1\.md\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.specRound, s.blockedReason, s.waitingFor], ['spec', 3, null, null]);
    assert.deepEqual((({ stage, note }: HistoryEntry) => ({ stage, note }))(present(s.history.at(-1))), { stage: 'spec', note: 'factory accepted the recommended answers' });
    assert.ok(!s.history.some((h) => h.stage === 'needs-human'), 'never waits for a human');
    assert.deepEqual(present(s.mistakes).map((m) => m.kind), ['spec-gap', 'spec-gap']);
    assert.equal(jobText(r, id, 'feedback-1.md'), '# Factory feedback 1\n\nThe factory accepted every recommended answer in grill-2.md, because no item needed a human. Write them into the spec as decisions.\n');
    assert.equal(JSON.parse(r.job('stats').out).specEscalationsAvoided, 1);
  } finally { r.cleanup(); }
});

// An intake for a docs job that rewrites the front page (#224).
const INTAKE_FP = '# Intake: Refresh the front page\n\n**Decision:** accept\n**Type:** docs\n**Risk:** low\n**Pain:** low\n**Surfaces:** docs\n\n'
  + '## Summary\nRewrite the opening of the front page.\n\n## Where it lands\n- `README.md`\n';
const FP_STAGES = ['intake', 'spec', 'spec check', 'build', 'gate', 'review (code)', 'approve'];

test('front page: intake accept reads the intake, else the issue, for the expected files (#224, AC7)', () => {
  const r = makeRepo();
  try {
    const accept = (title: string, intake: string | null, type = 'docs') => {
      const id = createJob(r, '--title', title, '--no-setup').id;
      if (intake === null) mkdirSync(join(r.root, 'factory', 'jobs', id, 'intake.md'));
      else r.jobFile(id, 'intake.md', intake);
      const out = r.job('intake', id, '--decision', 'accept', '--type', type, '--risk', 'low', '--surfaces', 'docs', '--reason', 'fine');
      assert.equal(out.code, 0, out.out);
      return r.state(id);
    };
    const a = accept('Refresh the front page', INTAKE_FP);
    assert.deepEqual([a.stage, present(a.plan).specCheck, present(a.plan).frontPage, present(a.plan).stages, a.reviewers], ['spec', true, ['README.md'], FP_STAGES, [{ name: 'code', model: 'sonnet' }]]);
    const b = accept('Refresh README.md', INTAKE_FP.replace('- `README.md`', '- `docs/guide.md`'));
    assert.deepEqual([present(b.plan).specCheck, Object.hasOwn(present(b.plan), 'frontPage')], [false, false], 'the intake section wins over the issue');
    const c = accept('Refresh README.md', '# Intake\n');
    assert.deepEqual([present(c.plan).specCheck, present(c.plan).frontPage], [true, ['README.md']], 'no section: the issue names the file');
    const d = accept('Refresh README.md', null);
    assert.deepEqual(present(d.plan).frontPage, ['README.md'], 'an unreadable intake falls back to the issue');
    const e = accept('Refresh the front page', INTAKE_FP, 'chore');
    assert.deepEqual([present(e.plan).specCheck, Object.hasOwn(present(e.plan), 'frontPage')], [false, false]);
  } finally { r.cleanup(); }
});

test('front page: a fast-lane docs job naming README.md gets the spec check, and its questions wait for a human (#224, AC8)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Refresh README.md', ['--risk', 'low', '--surfaces', 'docs'], 'docs');
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    const out = grillWith(r, id, markedGrill());
    assert.match(out, /Spec check found questions for a human\.\nThe factory did not answer them itself because:\n- this docs job changes the front page \(README\.md\), so a human answers its spec check/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers']);

    const twin = toBuild(r, 'Refresh the guide', ['--risk', 'low', '--surfaces', 'docs'], 'docs');
    assert.equal(r.job('spec-done', twin).code, 0);
    assert.equal(r.state(twin).stage, 'build');
  } finally { r.cleanup(); }
});

test('spec check: an item that needs a human, or names a protected path, still stops the job and says why', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Needs a person', undefined, 'feature');
    const out = grillWith(r, id, markedGrill('Use the default.', 'yes, scope'));
    assert.match(out, /Spec check found questions for a human\.\nThe factory did not answer them itself because:\n- gap 1 needs a human: scope/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers']);
    assert.equal(r.state(id).blockedReason, 'The spec still has gaps after 2 attempts. Answer the questions in grill-2.md, or approve to accept its recommended answers.');

    const other = toBuild(r, 'Protected path', undefined, 'feature');
    assert.match(grillWith(r, other, markedGrill('Edit `factory/lib/core.mts`.')), /- gap 1 names a protected path: factory\/lib\/core\.mts/);
    assert.equal(r.state(other).stage, 'needs-human');

    // The worktree commits factory/factory.config.json, a protected file, so its bare name holds too.
    const bare = toBuild(r, 'Bare name', undefined, 'feature');
    assert.match(grillWith(r, bare, markedGrill('Leave `factory.config.json` alone.')), /- gap 1 names a protected file without its folder: factory\.config\.json/);
    assert.equal(r.state(bare).stage, 'needs-human');
  } finally { r.cleanup(); }
});

test('spec check: the factory accepts recommendations at most maxAutoAnswers times, and an ask can be accepted', () => {
  const r = makeRepo({ maxAutoAnswers: 1 });
  try {
    const id = toBuild(r, 'Capped', undefined, 'feature');
    assert.match(grillWith(r, id, markedGrill()), /The factory accepted/);
    assert.match(grillWith(r, id, markedGrill()), /the factory has already accepted recommendations 1 time\(s\) on this job \(maxAutoAnswers is 1\)/);
    assert.equal(r.state(id).waitingFor, 'answers');

    const asked = toBuild(r, 'Asked', undefined, 'feature');
    assert.match(grillWith(r, asked, markedGrill(), 'ask'), /The factory accepted/);
    assert.equal(r.state(asked).specRound, 2);
  } finally { r.cleanup(); }
  const off = makeRepo({ maxAutoAnswers: 0 });
  try {
    const id = toBuild(off, 'Off', undefined, 'feature');
    assert.match(grillWith(off, id, markedGrill()), /automatic answers are off/);
    assert.equal(off.state(id).stage, 'needs-human');
  } finally { off.cleanup(); }
});

test('spec check: a protected path does not hold while a plan review is ahead, and the job then stops for the plan', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Pending plan', ['--risk', 'low', '--pain', 'high', '--surfaces', 'logic'], 'feature');
    const out = grillWith(r, id, markedGrill('Edit `factory/lib/core.mts`.'));
    assert.match(out, /The factory accepted/);
    assert.match(out, /Not held for these, because a human reviews the plan before the job builds:\n(- .*\n)*- gap 1 names a protected path: factory\/lib\/core\.mts/);
    const feedback = jobText(r, id, 'feedback-1.md');
    assert.ok(feedback.startsWith('# Factory feedback 1\n\nThe factory accepted every recommended answer in grill-2.md, because no item needed a human. Write them into the spec as decisions.'));
    assert.match(feedback, /^- gap 1 names a protected path: factory\/lib\/core\.mts$/m);
    assert.match(feedback, /^Name each change to these paths in the spec's "Decisions that are hard to reverse" table\.$/m);
    specDone(r, id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.blockedReason], ['needs-human', 'plan', 'Plan review: read spec.md and approve it, or give feedback, before any code is written.']);
    assert.ok(!s.history.some((h) => h.stage === 'build'), 'never builds before the plan is approved');
  } finally { r.cleanup(); }
});

test('spec accepted: a config set to never later does not cancel the plan review intake planned', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Planned review', ['--risk', 'low', '--pain', 'high', '--surfaces', 'logic'], 'feature');
    assert.equal(r.state(id).planReview, true);
    const file = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), planReview: 'never' }));
    assert.match(specDone(r, id).out, /Waiting for a human to approve the plan/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'plan']);
  } finally { r.cleanup(); }
});

test('spec accepted: a config set to always later adds a plan review intake did not plan', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Config changed later', undefined, 'feature');
    assert.equal(r.state(id).planReview, false);
    const file = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), planReview: 'always' }));
    assert.match(specDone(r, id).out, /Waiting for a human to approve the plan/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor, r.state(id).planReview], ['needs-human', 'plan', false]);
  } finally { r.cleanup(); }
});

test('the spec check can be turned off', () => {
  const r = makeRepo({ specReview: false });
  try {
    const id = toBuild(r, 'No check', undefined, 'feature');
    r.job('spec-done', id);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});
