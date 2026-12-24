// End-to-end tests of the job program: settled spec rounds and the spec check records grill keeps, in factory/cli/job/spec-rounds.mts and grill.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  CLEAR_GRILL,
  PROBED_SPEC,
  READABLE_GRILL,
  SECTIONS_CHECKED,
  earlierTable,
  markedGrill,
} from './job-fixtures.mts';
import {
  editJob,
  jobText,
  makeRepo,
  present,
  refusals,
  reviseSpec,
  sloppyOf,
  specRound2,
  toBuild,
  unrecorded,
  withEarlier,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

// ---------------------------------------------------------------- a spec check item an earlier settled round closed (#247)

const RS_Q = 'Should an empty list return null or throw an error?';
const RS_CLAIMS = ['## Claims checked', 'The claim about `src/app.js` holds.', '', 'RESULT: result=ask summary="one question, one gap"', ''];
const RS_Q_LINES = ['   - Why it matters: callers handle the two differently.', '   - Options: A return null / B throw an error', '   - Recommended: A, because callers already check for null.'];
const RS_GAP = ['- **Gap:** The spec does not say what an empty list returns.', '  **Answer:** say that it returns null.', '  **Needs a human:** no'];
const RS_GRILL_1 = ['# Spec check, round 1: ASK', '', '## Verdict', 'One question for a human and one gap.', '', SECTIONS_CHECKED, '## Questions for a human',
  `1. **${RS_Q}**`, ...RS_Q_LINES, '   - Needs a human: yes, scope', '', '## Gaps the spec writer should close', ...RS_GAP, '', ...RS_CLAIMS].join('\n');
const RS_Q_ITEM_2 = [`1. **${RS_Q}**`, ...RS_Q_LINES, '   - Repeats: no', '   - Needs a human: yes, scope'].join('\n');
const RS_GRILL_2 = ['# Spec check, round 2: ASK', '', '## Verdict', 'Checked again.', '', SECTIONS_CHECKED, '## Questions for a human', RS_Q_ITEM_2, '',
  '## Gaps the spec writer should close', ...RS_GAP, '', ...RS_CLAIMS].join('\n');
const settledOf = (r: Repo, id: string) => present(r.state(id).settledSpecRounds).map(({ round, how, at }) => [round, how, typeof at]);

// Round 1 asks a human (GRILL_1), and the job waits for answers.
function rsAsked(r: Repo, title: string) {
  const id = toBuild(r, title, undefined, 'feature');
  assert.equal(r.job('spec-done', id).code, 0);
  r.jobFile(id, 'grill-1.md', RS_GRILL_1);
  assert.equal(r.job('grill', id, '--result', 'ask').code, 0);
  assert.deepEqual([r.state(id).stage, r.state(id).waitingFor, r.state(id).sloppyWork], ['needs-human', 'answers', []]);
  return id;
}

// The spec writer revises the spec and round 2's spec check runs on `text`.
function rsRound2(r: Repo, id: string, text: string, result = 'ask') {
  reviseSpec(r, id);
  assert.equal(r.job('spec-done', id).code, 0);
  r.jobFile(id, 'grill-2.md', text);
  return r.job('grill', id, '--result', result);
}

test('a new job has an empty settledSpecRounds between specSignatures and reviewSignatures (#247 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Settled rounds', undefined, 'feature');
    const keys = Object.keys(r.state(id));
    assert.deepEqual([r.state(id).settledSpecRounds, keys.indexOf('settledSpecRounds') - keys.indexOf('specSignatures'), keys.indexOf('reviewSignatures') - keys.indexOf('settledSpecRounds')], [[], 1, 2]);
    assert.deepEqual([r.state(id).specCheckRounds, keys.indexOf('specCheckRounds') - keys.indexOf('settledSpecRounds')], [[], 1], 'specCheckRounds sits directly after settledSpecRounds (E9.12 AC8)');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- Sections checked and gaps per spec round (E9.12)

// READABLE_GRILL as it was before E9.12: no "## Sections checked" table.
const NO_TABLE = READABLE_GRILL.replace(SECTIONS_CHECKED, '');
// CLEAR_GRILL without the table: a clear file may list no item (#636).
const CLEAR_NO_TABLE = CLEAR_GRILL.replace(SECTIONS_CHECKED, '');
const checkRounds = (r: Repo, id: string) => present(r.state(id).specCheckRounds).map((c) => [c.round, c.result, c.questions, c.gaps, c.reopened]);

test('grill refuses a spec check file without a Sections checked table, for every result (E9.12 AC6, job A)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Sections checked', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = unrecorded(dir);
    for (const result of ['clear', 'revise', 'ask']) {
      r.jobFile(id, 'grill-1.md', result === 'clear' ? CLEAR_NO_TABLE : NO_TABLE);
      const out = r.job('grill', id, '--result', result);
      assert.deepEqual([out.code, r.state(id).stage], [1, 'grill'], result);
      assert.ok(out.out.includes('grill-1.md has no "## Sections checked" table outside a code block or HTML comment.'), out.out);
    }
    assert.deepEqual(refusals(dir), Array.from({ length: 3 }, () => ['grill-refused', 'sections checked']));
    assert.deepEqual(unrecorded(dir), before);
    assert.equal(existsSync(join(dir, 'spec-1.md')), false);
    assert.deepEqual(r.state(id).specCheckRounds, []);
    editJob(r, id, (s) => { delete s.specCheckRounds; });
    r.jobFile(id, 'grill-1.md', READABLE_GRILL);
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.deepEqual(checkRounds(r, id), [[1, 'revise', 0, 1, 0]]);
  } finally { r.cleanup(); }
});

test('grill lists the probes beyond and the Sections checked problems in one refusal, each its own check (E9.12 AC6, job B)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Both checks', undefined, 'feature');
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    const bare = NO_TABLE.replace(/## Probes beyond the spec[\s\S]*?(?=RESULT: )/, '');
    assert.ok(bare.endsWith('The claim about `src/app.js` holds.\n\nRESULT: result=revise summary="one gap"\n'), bare);
    r.jobFile(id, 'grill-1.md', bare);
    const both = r.job('grill', id, '--result', 'revise');
    assert.equal(both.code, 1);
    const lines = both.out.split(/\r?\n/);
    const beyondAt = lines.findIndex((l) => l.includes('grill-1.md needs a "## Probes beyond the spec"'));
    const sectionsAt = lines.findIndex((l) => l.includes('grill-1.md has no "## Sections checked" table'));
    assert.ok(beyondAt >= 0 && sectionsAt > beyondAt, both.out);
    r.jobFile(id, 'grill-1.md', bare.replace('settled by the code.\n\n', `settled by the code.\n\n${SECTIONS_CHECKED}`));
    const one = r.job('grill', id, '--result', 'revise');
    assert.equal(one.code, 1);
    assert.ok(!one.out.includes('"## Sections checked"'), one.out);
    assert.deepEqual(refusals(dir), [['grill-refused', 'probes beyond, sections checked'], ['grill-refused', 'probes beyond']]);
  } finally { r.cleanup(); }
});

test('grill records every accepted spec check in specCheckRounds, which nothing clears, and stats counts them (E9.12 AC8, AC11)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Gaps per round', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', markedGrill().replace(SECTIONS_CHECKED, ''));
    assert.equal(r.job('grill', id, '--result', 'revise').code, 1);
    assert.deepEqual(r.state(id).specCheckRounds, [], 'a refused call records nothing');
    editJob(r, id, (s) => { s.specCheckRounds = null; });
    r.jobFile(id, 'grill-1.md', markedGrill());
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 2]);
    assert.deepEqual(checkRounds(r, id), [[1, 'revise', 0, 1, 0]], 'the null field is replaced');
    assert.equal(typeof present(present(r.state(id).specCheckRounds)[0]).at, 'string');
    specRound2(r, id, `${markedGrill()}${earlierTable('| G1.1 | no | |')}`);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers'], 'the open G1.1 stalls the job');
    assert.deepEqual(checkRounds(r, id), [[1, 'revise', 0, 1, 0], [2, 'revise', 0, 1, 1]], 'a stall still records its round');
    r.job('approve-human', id);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound, r.state(id).specSignatures, present(r.state(id).specCheckRounds).length], ['spec', 3, [], 2]);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-3.md', `# Spec check, round 3: CLEAR\n\n## Verdict\nNothing left to settle.\n\n${SECTIONS_CHECKED}`);
    assert.equal(r.job('grill', id, '--result', 'clear').code, 0);
    assert.deepEqual(checkRounds(r, id), [[1, 'revise', 0, 1, 0], [2, 'revise', 0, 1, 1], [3, 'clear', 0, 0, 0]]);
    assert.deepEqual(r.state(id).specSignatures, []);
    assert.deepEqual(JSON.parse(r.job('stats').out).gapsPerSpecRound, { jobs: 1, rounds: 3, byRound: [
      { round: 1, rounds: 1, found: 1, newFound: 1, meanFound: 1, meanNewFound: 1 },
      { round: 2, rounds: 1, found: 1, newFound: 0, meanFound: 1, meanNewFound: 0 },
      { round: 3, rounds: 1, found: 0, newFound: 0, meanFound: 0, meanNewFound: 0 },
    ] });
  } finally { r.cleanup(); }
});

test('a question a human answered and the spec check raises again is counted as grill-reasked (#247 AC19)', () => {
  const r = makeRepo();
  try {
    const id = rsAsked(r, 'Answered question');
    assert.equal(r.job('feedback', id, 'Return null.').code, 0);
    const s = r.state(id);
    assert.deepEqual([settledOf(r, id), s.specSignatures, s.specRound, s.stage], [[[1, 'answered', 'string']], [], 2, 'spec']);
    const out = rsRound2(r, id, RS_GRILL_2);
    assert.equal(out.code, 0, out.out);
    assert.equal(r.state(id).stage, 'needs-human');
    assert.deepEqual(sloppyOf(r, id), [['grill-reasked', 'grill', 1, 'Q2.1 restates Q1.1']]);
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.grill], [{ 'grill-reasked': 1 }, { occurrences: 1, visits: 2, rate: 0.5 }]);
    const clear = rsAsked(r, 'Answered question, clear');
    assert.equal(r.job('feedback', clear, 'Return null.').code, 0);
    // A clear file lists no item (#636): the question and the gap give way to None.
    const clearRound2 = RS_GRILL_2.replace('round 2: ASK', 'round 2: CLEAR').replace(RS_Q_ITEM_2, 'None.').replace(RS_GAP.join('\n'), 'None.')
      .replace('RESULT: result=ask summary="one question, one gap"', 'RESULT: result=clear summary="nothing left"');
    assert.equal(rsRound2(r, clear, clearRound2, 'clear').code, 0);
    assert.deepEqual(sloppyOf(r, clear), [], 'a clear spec check runs no detector');
  } finally { r.cleanup(); }
});

test('a gap the factory accepted and the spec check raises again is counted though its Earlier gaps row says yes (#247 AC20)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Accepted gap', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', RS_GRILL_1.replace('Needs a human: yes, scope', 'Needs a human: no'));
    assert.equal(r.job('grill', id, '--result', 'ask').code, 0);
    let s = r.state(id);
    assert.deepEqual([settledOf(r, id), present(s.specSignatures).length, s.stage, s.specRound], [[[1, 'accepted', 'string']], 1, 'spec', 2]);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    const round2 = RS_GRILL_2.replace('round 2: ASK', 'round 2: REVISE').replace(RS_Q_ITEM_2, 'None.')
      .replace('what an empty list returns.', 'what an empty list returns to the caller.')
      .replace('**Needs a human:** no', '**Needs a human:** yes, scope')
      .replace('RESULT: result=ask summary="one question, one gap"', 'RESULT: result=revise summary="one gap"');
    r.jobFile(id, 'grill-2.md', withEarlier(r, id, round2));
    assert.match(jobText(r, id, 'grill-2.md'), /\| Q1\.1 \| yes \|[\s\S]*\| G1\.1 \| yes \|/);
    const out = r.job('grill', id, '--result', 'revise');
    assert.equal(out.code, 0, out.out);
    s = r.state(id);
    assert.equal(s.stage, 'needs-human');
    assert.deepEqual(sloppyOf(r, id), [['grill-reasked', 'grill', 1, 'G2.1 restates G1.1']], 'no spec-loop entry, and the yes row does not hide it');
  } finally { r.cleanup(); }
});

test('approve-human settles every item of its round; feedback that does not resume the spec round settles nothing (#247 AC21)', () => {
  const r = makeRepo();
  try {
    const approved = rsAsked(r, 'Approved answers');
    assert.equal(r.job('approve-human', approved).code, 0);
    assert.deepEqual([settledOf(r, approved), r.state(approved).specSignatures], [[[1, 'accepted', 'string']], []]);

    const inSpec = toBuild(r, 'Feedback in spec', undefined, 'feature');
    assert.equal(r.job('feedback', inSpec, 'note').code, 0);
    assert.deepEqual(r.state(inSpec).settledSpecRounds, []);

    const blocked = toBuild(r, 'Blocked in spec', undefined, 'feature');
    assert.equal(r.job('block', blocked, '--reason', 'stuck').code, 0);
    assert.equal(r.job('feedback', blocked, 'go on').code, 0);
    assert.deepEqual(r.state(blocked).settledSpecRounds, []);

    const toDesign = rsAsked(r, 'Back to design');
    assert.equal(r.job('feedback', toDesign, 'rethink it', '--to', 'design').code, 0);
    assert.deepEqual([r.state(toDesign).settledSpecRounds, r.state(toDesign).specRound], [[], 1]);

    // Blocked during the spec check, not waiting for answers: the spec round moves on, but nothing was answered.
    const grillBlocked = toBuild(r, 'Blocked in grill', undefined, 'feature');
    assert.equal(r.job('spec-done', grillBlocked).code, 0);
    r.jobFile(grillBlocked, 'grill-1.md', RS_GRILL_1);
    assert.equal(r.job('block', grillBlocked, '--reason', 'stuck').code, 0);
    assert.equal(r.job('feedback', grillBlocked, 'go on').code, 0);
    assert.deepEqual([r.state(grillBlocked).settledSpecRounds, r.state(grillBlocked).specRound], [[], 2]);

    const noFile = rsAsked(r, 'Grill file gone');
    rmSync(join(r.root, 'factory', 'jobs', noFile, 'grill-1.md'));
    assert.equal(r.job('feedback', noFile, 'Return null.').code, 0);
    assert.deepEqual([r.state(noFile).settledSpecRounds, r.state(noFile).specRound, r.state(noFile).stage], [[], 1, 'spec']);
  } finally { r.cleanup(); }
});

test('a settled round whose grill file cannot be read is skipped (#247 AC22)', () => {
  const r = makeRepo();
  try {
    const id = rsAsked(r, 'Unreadable round');
    assert.equal(r.job('feedback', id, 'Return null.').code, 0);
    const grill1 = join(r.root, 'factory', 'jobs', id, 'grill-1.md');
    rmSync(grill1);
    mkdirSync(grill1);
    const out = rsRound2(r, id, RS_GRILL_2);
    assert.equal(out.code, 0, out.out);
    assert.equal(r.state(id).stage, 'needs-human');
    assert.deepEqual(sloppyOf(r, id), []);
  } finally { r.cleanup(); }
});
