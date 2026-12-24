// End-to-end tests of the job program: spec rounds: the spec loop brake, spec snapshots, earlier items and the round 2+ scope, in factory/cli/job/spec-rounds.mts and grill.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_CONFIG,
  afterGrill,
  parseGrill,
  specSubstance,
} from '../factory/lib/core.mts';
import {
  CRITERIA,
  PROBED_SPEC,
  PROBES_BEYOND,
  SECTIONS_CHECKED,
  earlierTable,
  markedGrill,
  repeatGrill,
  review,
} from './job-fixtures.mts';
import {
  BRIEF_FILES,
  jobText,
  makeRepo,
  present,
  refusals,
  reviseSpec,
  sloppyOf,
  specDone,
  specRound1,
  specRound2,
  str,
  toBuild,
  unrecorded,
  withEarlier,
} from './job-harness.mts';
import type { CommandResult, Repo } from './job-harness.mts';

// ---------------------------------------------------------------- the stall brake for the spec-check and review loops (#151)

// Spec snapshots and the earlier spec check items in the round 2+ grill brief (#252).

const EARLIER = '## Earlier spec check items';
const G11 = '### G1.1 (grill-1.md, gap 1)';
const snapshotPath = (r: Repo, id: string, round: unknown) => join(r.root, 'factory', 'jobs', id, `spec-${round}.md`);
// The stall record's hash of a snapshot, as afterGrill makes it for the text it is given.
const checkedOf = (text: string) => present(afterGrill({ specRound: 1, specSignatures: [] }, 'revise', DEFAULT_CONFIG, null, [], null, text).record).checked;

// markedGrill as a clear file: no item under either heading, as `grill --result clear` requires (#636).
const CLEAR_MARKED = markedGrill().replace(': REVISE', ': CLEAR').replace(/- \*\*Gap:\*\*[\s\S]*$/, 'None.\n');

const STALL_TAIL = ' Answer the questions in grill-2.md, approve to accept its recommended answers, or give feedback.';

test('loop brake: grill refuses a revise or ask file with an item marked Repeats: yes (#151 AC2, #253 AC7)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Marked yes', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'grill-1.md', markedGrill().replace('**Repeats:** no', '**Repeats:** yes'));
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    for (const result of ['revise', 'ask']) {
      const out = r.job('grill', id, '--result', result);
      assert.equal(out.code, 1, result);
      assert.match(out.out, /grill-1\.md is not in the format the factory reads \(see "Output" in \.claude\/agents\/factory-grill\.md\)\. Rewrite it; it has:\n- gap 1 is marked "Repeats: yes", but an earlier item that is still open is marked "no" in the "## Earlier gaps" table instead; remove the Repeats: line/);
      assert.deepEqual(unrecorded(dir), unrecorded(before), 'job.json is untouched but for the record');
    }
    const twoFormat = [['grill-refused', 'format'], ['grill-refused', 'format']];
    assert.deepEqual(refusals(dir), twoFormat);
    r.jobFile(id, 'grill-1.md', CLEAR_MARKED);
    assert.equal(r.job('grill', id, '--result', 'clear').code, 0, 'a clear file is never read for markers');
    assert.deepEqual(refusals(dir), twoFormat, 'an accepted grill adds nothing');
    const unmarked = toBuild(r, 'No marker', undefined, 'feature');
    assert.equal(r.job('spec-done', unmarked).code, 0);
    r.jobFile(unmarked, 'grill-1.md', markedGrill().replace('  **Repeats:** no\n', ''));
    assert.equal(r.job('grill', unmarked, '--result', 'revise').code, 0, 'an item without a Repeats: line is accepted');
  } finally { r.cleanup(); }
});

test('loop brake: verdict refuses a FAIL review without a finding, or with a finding that has no Repeats: line (#151, AC4)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unmarked finding');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'review-1-code.md', review('fail', 'unclear naming').replace('- **Repeats:** no\n', ''));
    const unmarked = r.job('verdict', id, 'code', 'fail');
    assert.equal(unmarked.code, 1);
    assert.match(unmarked.out, /review-1-code\.md cannot be recorded as fail:\n- Finding 1 under "## Findings" has no readable "Repeats:" marker \(yes or no\)\./);
    r.jobFile(id, 'review-1-code.md', '# Review, round 1: FAIL\n\n- unclear naming\n\n## What I checked\nThe diff.\n');
    assert.match(r.job('verdict', id, 'code', 'fail').out, /- A FAIL review needs at least one finding under "## Findings"/);
    assert.deepEqual(unrecorded(dir), unrecorded(before), 'job.json is untouched but for the record');
    assert.deepEqual(refusals(dir), [['review-refused', 'code: finding-without-repeats'], ['review-refused', 'code: fail-without-findings']]);
  } finally { r.cleanup(); }
});

test('loop brake: a spec check that marks an earlier gap not closed goes to a human, not to another round (#151 AC9, AC12, AC19; #253 AC13, AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Repeated gap', undefined, 'feature');
    assert.deepEqual([r.state(id).specSignatures, r.state(id).reviewSignatures, r.state(id).gateSignatures], [[], [], []], 'AC18: a new job');
    const keys = Object.keys(r.state(id));
    assert.deepEqual([r.state(id).sloppyWork, keys.indexOf('sloppyWork') - keys.indexOf('reviewSignatures'), keys.indexOf('usage') - keys.indexOf('sloppyWork')], [[], 1, 1]);
    specRound1(r, id);
    assert.deepEqual(r.state(id).sloppyWork, [], 'a spec check that does not stall records nothing');
    const feedbackBefore = () => readdirSync(join(r.root, 'factory', 'jobs', id)).filter((f) => /^feedback-.*\.md$/.test(f)).length;
    const open = `${markedGrill()}\n## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n| G1.1 | no | C:\\work\\x.js still says nothing |\n`;
    const out = specRound2(r, id, open);
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Spec check found the same problems again: not converging\. See grill-2\.md\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.specSignatures).length], ['needs-human', 'answers', 'grill', 2]);
    assert.equal(s.blockedReason, `The spec check in round 2 found the same problems as round 1, so the spec is not converging: G1.1 is not closed. See grill-2.md.${STALL_TAIL}`);
    assert.doesNotMatch(s.blockedReason, /C:|x\.js|still says/, 'AC19: no cell text or path');
    assert.deepEqual(sloppyOf(r, id), [['spec-repeated', 'spec', 1, 'spec round 2']]);
    assert.deepEqual(present(present(s.specSignatures)[1]).repeated, ['G1.1']);
    // Decision 16: the open item is raised again in grill-2.md, with its current recommendation.
    const raised = parseGrill(jobText(r, id, 'grill-2.md')).items;
    assert.deepEqual(raised.map((i) => [i.section, i.quote.split('\n')[0], i.recommendation]), [['gap', '- **Gap:** something.', 'Use the default.']]);
    // #252 AC13: one snapshot per round, each the text its record hashed; the brief lists round 1 only.
    assert.equal(readFileSync(snapshotPath(r, id, 2), 'utf8').includes('Revision 2.'), true);
    assert.equal(readFileSync(snapshotPath(r, id, 1), 'utf8').includes('Revision 2.'), false);
    for (const record of present(s.specSignatures)) assert.equal(checkedOf(readFileSync(snapshotPath(r, id, record.round), 'utf8')), record.checked, `round ${record.round}`);
    assert.ok(jobText(r, id, 'brief-grill.md').includes(G11));
    assert.equal(jobText(r, id, 'brief-grill.md').includes('### G2.1'), false, 'the stalled round\'s own items do not count yet');
    // AC12: a human accepting the answers starts the brake over, so round 3 needs no table and does not stall.
    const k = feedbackBefore() + 1;
    assert.equal(r.job('approve-human', id).code, 0);
    const feedback = jobText(r, id, `feedback-${k}.md`);
    assert.ok(feedback.startsWith(`# Human feedback ${k}`) && feedback.includes('The human accepted every recommended answer in grill-2.md.'), feedback);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound, r.state(id).specSignatures], ['spec', 3, []]);
    assert.equal(jobText(r, id, 'brief-grill.md').includes(EARLIER), false, 'a human acceptance forgets the earlier rounds');
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-3.md', markedGrill());
    assert.match(r.job('grill', id, '--result', 'revise').out, /The factory accepted/);
    assert.deepEqual([r.state(id).stage, present(r.state(id).specSignatures).length], ['spec', 1], 'the factory\'s own answer keeps the record');
    const third = jobText(r, id, 'brief-grill.md');
    assert.ok(third.includes('### G3.1 (grill-3.md, gap 1)'), third);
    assert.doesNotMatch(third, /^### .*\(grill-[12]\.md/m);
    assert.equal(readFileSync(snapshotPath(r, id, 3), 'utf8').includes('Revision 3.'), true);
  } finally { r.cleanup(); }
});

test('spec snapshot: grill keeps the spec it checked as spec-<n>.md, the text the stall brake hashes (#252, AC1)', () => {
  for (const ending of ['\n', '']) {
    const r = makeRepo();
    try {
      const id = toBuild(r, `Snapshot ${ending ? 'with' : 'without'} a final newline`, undefined, 'feature');
      assert.equal(r.job('spec-done', id).code, 0);
      assert.equal(existsSync(snapshotPath(r, id, 1)), false, 'spec-done writes no snapshot');
      const spec = `${jobText(r, id, 'spec.md')}Edited after spec-done.${ending}`;
      r.jobFile(id, 'spec.md', spec);
      r.jobFile(id, 'grill-1.md', repeatGrill('no'));
      assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
      const snapshot = readFileSync(snapshotPath(r, id, 1), 'utf8');
      assert.equal(snapshot, ending ? spec : `${spec}\n`);
      assert.equal(checkedOf(snapshot), present(present(r.state(id).specSignatures)[0]).checked);
    } finally { r.cleanup(); }
  }
});

test('spec snapshot: every accepted grill writes one, a refused one writes none (#252, AC2)', () => {
  const r = makeRepo();
  try {
    const accepted = (title: string, run: (id: string) => void) => {
      const id = toBuild(r, title, undefined, 'feature');
      run(id);
      assert.ok(existsSync(snapshotPath(r, id, r.state(id).specRound - (r.state(id).stage === 'spec' ? 1 : 0))), title);
      return id;
    };
    const clear = accepted('Clear', (id) => assert.equal(specDone(r, id, 'clear').code, 0));
    assert.deepEqual(r.state(clear).specSignatures, [], 'a clear round makes no record, and still has its snapshot');
    accepted('Revise', (id) => specRound1(r, id));
    accepted('Ask', (id) => assert.equal(specDone(r, id, 'ask').code, 0));
    const stalled = accepted('Stall', (id) => { specRound1(r, id); assert.equal(specRound2(r, id, withEarlier(r, id, markedGrill(), 'no')).code, 0); });
    assert.deepEqual([r.state(stalled).stage, existsSync(snapshotPath(r, stalled, 2))], ['needs-human', true]);
    const auto = toBuild(r, 'Auto-answered', undefined, 'feature');
    specRound1(r, auto);
    assert.match(specRound2(r, auto, repeatGrill('no')).out, /The factory accepted/);
    assert.equal(existsSync(snapshotPath(r, auto, 2)), true, 'a round the factory answers itself');

    const refused = toBuild(r, 'Refused', undefined, 'feature');
    assert.equal(r.job('spec-done', refused).code, 0);
    assert.equal(r.job('grill', refused, '--result', 'revise').code, 1, 'grill-1.md is missing');
    r.jobFile(refused, 'grill-1.md', markedGrill().replace('**Repeats:** no', '**Repeats:** yes'));
    assert.equal(r.job('grill', refused, '--result', 'revise').code, 1, 'a gap marked Repeats: yes');
    rmSync(join(r.root, 'factory', 'jobs', refused, 'grill-1.md'));
    rmSync(join(r.root, 'factory', 'jobs', refused, 'spec.md'));
    r.jobFile(refused, 'grill-1.md', repeatGrill('no'));
    assert.equal(r.job('grill', refused, '--result', 'revise').code, 1, 'spec.md is missing');
    assert.equal(existsSync(snapshotPath(r, refused, 1)), false);
  } finally { r.cleanup(); }
});

test('spec snapshot: a snapshot that cannot be written fails grill and changes no job state (#252, AC3)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unwritable snapshot', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', repeatGrill('no'));
    mkdirSync(snapshotPath(r, id, 1));
    const before = readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
    assert.notEqual(r.job('grill', id, '--result', 'revise').code, 0);
    assert.equal(readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8'), before);
    assert.deepEqual([r.state(id).stage, r.state(id).specSignatures, r.state(id).sloppyWork], ['grill', [], []]);
    rmSync(snapshotPath(r, id, 1), { recursive: true });
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.equal(statSync(snapshotPath(r, id, 1)).isFile(), true);
  } finally { r.cleanup(); }
});

// Round 1 revised, then round 2 written; `between` runs on the job folder before round 2's spec-done.
function toRound2Check(r: Repo, title: string, between: (dir: string) => void = () => {}) {
  const id = toBuild(r, title, undefined, 'feature');
  specRound1(r, id);
  between(join(r.root, 'factory', 'jobs', id));
  reviseSpec(r, id);
  assert.equal(r.job('spec-done', id).code, 0);
  return id;
}

test('earlier items: the round-2 grill and full briefs list round 1\'s items, and brief prints the same (#252, AC12)', () => {
  const r = makeRepo();
  try {
    const id = toRound2Check(r, 'Listed');
    for (const name of ['brief-grill.md', 'brief.md']) {
      const text = jobText(r, id, name);
      assert.ok(text.includes(`${G11}\n`) && text.includes('\n- **Gap:** something.\n'), `${name}:\n${text}`);
    }
    for (const name of ['brief-spec.md', 'brief-builder.md']) assert.equal(jobText(r, id, name).includes(EARLIER), false, name);
    assert.deepEqual(r.job('brief', id, '--role', 'grill'), { code: 0, out: `${jobText(r, id, 'brief-grill.md')}\n` });
    assert.deepEqual(r.job('brief', id), { code: 0, out: `${jobText(r, id, 'brief.md')}\n` });
  } finally { r.cleanup(); }
});

test('earlier items: a counted grill file that is gone or a directory is named as unreadable (#252, AC12)', () => {
  const breaks = {
    deleted: (dir: string) => rmSync(join(dir, 'grill-1.md')),
    directory: (dir: string) => { rmSync(join(dir, 'grill-1.md')); mkdirSync(join(dir, 'grill-1.md')); },
  };
  for (const [what, damage] of Object.entries(breaks)) {
    const r = makeRepo();
    try {
      const id = toRound2Check(r, `Unreadable (${what})`, damage);
      assert.ok(jobText(r, id, 'brief-grill.md').includes('`grill-1.md` could not be read. Read it yourself.'), what);
    } finally { r.cleanup(); }
  }
});

test('earlier items: a human resume forgets the earlier rounds, human feedback while not waiting does not (#252, AC13)', () => {
  const r = makeRepo();
  try {
    const resumed = toBuild(r, 'Resumed by feedback', undefined, 'feature');
    specRound1(r, resumed);
    assert.equal(specRound2(r, resumed, withEarlier(r, resumed, markedGrill(), 'no')).code, 0);
    assert.equal(r.state(resumed).stage, 'needs-human');
    assert.equal(r.job('feedback', resumed, 'x').code, 0);
    assert.equal(r.state(resumed).specRound, 3);
    assert.equal(jobText(r, resumed, 'brief-grill.md').includes(EARLIER), false);

    // The stall record still holds round 1 here; a rule keyed to feedback files would drop it.
    const noted = toBuild(r, 'Feedback while not waiting', undefined, 'feature');
    specRound1(r, noted);
    assert.equal(r.job('feedback', noted, 'note').code, 0);
    assert.ok(jobText(r, noted, 'feedback-1.md').startsWith('# Human feedback 1'));
    assert.deepEqual([r.state(noted).stage, present(r.state(noted).specSignatures).length], ['spec', 1]);
    reviseSpec(r, noted);
    assert.equal(r.job('spec-done', noted).code, 0);
    assert.ok(jobText(r, noted, 'brief-grill.md').includes(G11));
  } finally { r.cleanup(); }
});

test('earlier items: after a refused and rewritten grill file, the brief quotes the accepted text (#252, AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Rewritten', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', markedGrill().replace('**Repeats:** no', '**Repeats:** yes'));
    assert.equal(r.job('grill', id, '--result', 'revise').code, 1);
    r.jobFile(id, 'grill-1.md', repeatGrill('no').replace('something.', 'the rewritten gap.'));
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    const brief = jobText(r, id, 'brief-grill.md');
    assert.equal(brief.split('- **Gap:** the rewritten gap.').length, 2, brief);
    assert.ok(brief.includes(`${G11}\n\n\`\`\`\n- **Gap:** the rewritten gap.\n`), brief);
    assert.equal(brief.includes('something.'), false);
  } finally { r.cleanup(); }
});

test('earlier gaps: grill refuses a round-2 file that leaves an earlier item unanswered, clear included (#253 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unanswered', undefined, 'feature');
    specRound1(r, id, markedGrill());
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    for (const result of ['revise', 'clear']) {
      r.jobFile(id, 'grill-2.md', result === 'clear' ? CLEAR_MARKED : markedGrill());
      const out = r.job('grill', id, '--result', result);
      assert.equal(out.code, 1, result);
      assert.ok(out.out.includes('grill-2.md has no row for G1.1 in its "## Earlier gaps" table'), out.out);
    }
    assert.deepEqual(unrecorded(dir), unrecorded(before), 'job.json is untouched but for the record');
    assert.equal(existsSync(join(dir, 'spec-2.md')), false, 'no snapshot for a refused file');
    r.jobFile(id, 'grill-2.md', `${CLEAR_MARKED}${earlierTable('| G1.1 | no | |')}`);
    const cleared = r.job('grill', id, '--result', 'clear');
    assert.equal(cleared.code, 1);
    assert.ok(cleared.out.includes('grill-2.md says G1.1 is not closed, but the result is clear.'), cleared.out);
    r.jobFile(id, 'grill-2.md', markedGrill('Use the default.').replace('**Repeats:** no', '**Repeats:** yes'));
    const both = r.job('grill', id, '--result', 'revise');
    assert.equal(both.code, 1);
    const at = (text: string) => both.out.indexOf(text);
    assert.ok(at('no row for G1.1') >= 0 && at('no row for G1.1') < at('is not in the format the factory reads'), both.out);
    const four = [['grill-refused', 'earlier gaps'], ['grill-refused', 'earlier gaps'], ['grill-refused', 'earlier gaps'], ['grill-refused', 'earlier gaps, format']];
    assert.deepEqual(refusals(dir), four);
    r.jobFile(id, 'grill-2.md', `${CLEAR_MARKED}${earlierTable('| g1.1 | yes | Revision 2 line |')}`);
    const accepted = r.job('grill', id, '--result', 'clear');
    assert.equal(accepted.code, 0, accepted.out);
    assert.notEqual(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), four, 'an accepted grill adds nothing');
  } finally { r.cleanup(); }
});

test('earlier gaps: when grill-1.md cannot be read, no row is required, a G1 row is read and any other is refused (#253 AC15)', () => {
  const rounds = [
    ['no table', markedGrill(), (r, id, out, dir) => {
      assert.equal(out.code, 0, out.out);
      assert.match(out.out, /The factory accepted/);
      assert.deepEqual(refusals(dir), []);
    }],
    ['an open G1.1', `${markedGrill()}${earlierTable('| G1.1 | no | |')}`, (r, id, out) => {
      assert.equal(out.code, 0, out.out);
      assert.equal(r.state(id).stage, 'needs-human');
      assert.ok(present(r.state(id).blockedReason).includes('G1.1 is not closed'), present(r.state(id).blockedReason));
    }],
    ['a G3.1 row', `${markedGrill()}${earlierTable('| G3.1 | yes | AC1 |')}`, (r, id, out, dir) => {
      assert.equal(out.code, 1);
      assert.ok(out.out.includes('The ids it lists are none.'), out.out);
      assert.deepEqual(refusals(dir), [['grill-refused', 'earlier gaps']]);
    }],
  ] satisfies [string, string, (r: Repo, id: string, out: CommandResult, dir: string) => void][];
  for (const [label, text, check] of rounds) {
    const r = makeRepo();
    try {
      const id = toRound2Check(r, `Unreadable round 1 (${label})`, (dir) => rmSync(join(dir, 'grill-1.md')));
      const dir = join(r.root, 'factory', 'jobs', id);
      assert.ok(jobText(r, id, 'brief-grill.md').includes('`grill-1.md` could not be read.'), label);
      r.jobFile(id, 'grill-2.md', text);
      check(r, id, r.job('grill', id, '--result', 'revise'), dir);
    } finally { r.cleanup(); }
  }
});

test('earlier items: a job in flight without its snapshot still gets its brief (#252, AC15)', () => {
  const r = makeRepo();
  try {
    const id = toRound2Check(r, 'In flight', (dir) => rmSync(join(dir, 'spec-1.md')));
    assert.ok(jobText(r, id, 'brief-grill.md').includes(G11));
    assert.equal(existsSync(snapshotPath(r, id, 1)), false);
  } finally { r.cleanup(); }
});

// The round 2+ spec check's scope in its brief (#254).

const SPEC_CHANGES = '## Spec changes since round';
const READ_WHOLE = '## Read the whole spec';

const hasScope = (text: string) => text.includes(SPEC_CHANGES) || text.includes(READ_WHOLE);
const SCOPED = [
  '## Spec changes since round 1', '',
  "`spec-1.md` holds the spec as round 1's spec check read it. Raise new questions for a human, and new gaps you find by reading the spec, only in the sections listed here as changed or touched, and read the rest of the spec only to check them. The rest of the grill file is not limited by section: each item listed under \"## Earlier spec check items\" still needs its row in \"## Earlier gaps\", each row of \"## Lessons waiting for a check\" judges the whole spec and a gap it finds is raised wherever it sits, and \"## Probes beyond the spec\" and \"## Claims checked\" may cover any section.", '',
  'Changed sections:', '', '- `(before the first heading)`: changed, 1 line added, 0 removed', '', 'Touched sections: none.', '',
  '1 of 12 lines changed. The whole spec is read when more than 0.4 of them change (`grill.fullReadAbove`).',
].join('\n');
// brief-grill.md's "## Read the whole spec" section, to the end of the brief.
const wholeSpecSection = (r: Repo, id: string) => {
  const brief = jobText(r, id, 'brief-grill.md');
  const at = brief.indexOf(READ_WHOLE);
  assert.ok(at >= 0, brief);
  return brief.slice(at);
};
const wholeSpecBecause = (...bullets: string[]) => `${READ_WHOLE}\n\nThis round, read the whole spec, not only the sections that changed, because:\n\n${bullets.map((b) => `- ${b}\n`).join('')}`;
const NO_DESIGN_COPY = '`design.md` has no copy from round 1 to compare (the round may predate design copies), so it counts as changed.';

test('spec scope: the round-2 grill and full briefs list the changed sections, and brief prints the same (#254 AC12, AC14)', () => {
  const r = makeRepo();
  try {
    const first = toBuild(r, 'Round one', undefined, 'feature');
    assert.equal(r.job('spec-done', first).code, 0);
    for (const name of BRIEF_FILES) assert.equal(hasScope(jobText(r, first, name)), false, `round 1: ${name}`);

    const id = toRound2Check(r, 'Scoped');
    for (const name of ['brief-grill.md', 'brief.md']) {
      const text = jobText(r, id, name);
      const [item, block, lessons] = [text.indexOf(G11), text.indexOf(`${SCOPED}\n`), text.indexOf('## Lessons from earlier jobs')];
      assert.ok(lessons >= 0 && lessons < item && item < block, `${name}:\n${text}`);
    }
    for (const name of ['brief-spec.md', 'brief-builder.md']) assert.equal(hasScope(jobText(r, id, name)), false, name);
    assert.deepEqual(r.job('brief', id, '--role', 'grill'), { code: 0, out: `${jobText(r, id, 'brief-grill.md')}\n` });
    assert.deepEqual(r.job('brief', id), { code: 0, out: `${jobText(r, id, 'brief.md')}\n` });

    r.jobFile(id, 'grill-2.md', withEarlier(r, id, CLEAR_MARKED));
    assert.equal(r.job('grill', id, '--result', 'clear').code, 0);
    assert.notEqual(r.state(id).stage, 'grill');
    for (const name of BRIEF_FILES) assert.equal(hasScope(jobText(r, id, name)), false, `after round 2: ${name}`);
  } finally { r.cleanup(); }
});

test('spec scope: grill keeps design.md as design-<n>.md, and a copy that fails only widens the next read (#254 AC13)', () => {
  const r = makeRepo();
  try {
    const kept = toBuild(r, 'Design kept', undefined, 'feature');
    r.jobFile(kept, 'design.md', '# Design\nNo newline at the end.');
    assert.equal(r.job('spec-done', kept).code, 0);
    const keptDir = join(r.root, 'factory', 'jobs', kept);
    assert.equal(r.job('grill', kept, '--result', 'revise').code, 1, 'no grill-1.md: refused');
    assert.deepEqual([existsSync(join(keptDir, 'spec-1.md')), existsSync(join(keptDir, 'design-1.md'))], [false, false], 'a refused grill writes neither snapshot');
    r.jobFile(kept, 'grill-1.md', repeatGrill('no'));
    assert.equal(r.job('grill', kept, '--result', 'revise').code, 0);
    assert.equal(readFileSync(join(keptDir, 'design-1.md'), 'utf8'), '# Design\nNo newline at the end.');

    const id = toBuild(r, 'Design copy fails', undefined, 'feature');
    r.jobFile(id, 'design.md', '# Design\n');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', repeatGrill('no'));
    const dir = join(r.root, 'factory', 'jobs', id);
    mkdirSync(join(dir, 'design-1.md'));
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound, statSync(join(dir, 'spec-1.md')).isFile()], ['spec', 2, true]);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(wholeSpecSection(r, id), wholeSpecBecause('The factory could not read `design-1.md`.'));
  } finally { r.cleanup(); }
});

test('spec scope: a design.md that is a directory is named as unreadable and spec-done still exits 0 (#254 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toRound2Check(r, 'Design directory', (dir) => mkdirSync(join(dir, 'design.md')));
    assert.equal(wholeSpecSection(r, id), wholeSpecBecause('The factory could not read `design.md`.'));
  } finally { r.cleanup(); }
});

test('spec scope: a large rewrite, a design change or human feedback reads the whole spec (#254 AC15 a-d)', () => {
  const r = makeRepo();
  try {
    const rewritten = toRound2Check(r, 'Large rewrite', (dir) => writeFileSync(join(dir, 'spec.md'), `# Spec\nA.\nB.\nC.\nD.\nE.\nF.\nG.\nH.\n${CRITERIA}`));
    assert.equal(wholeSpecSection(r, rewritten), wholeSpecBecause('9 of 20 lines changed, more than `grill.fullReadAbove` (0.4) of the spec.'));

    const uncopied = toRound2Check(r, 'Design without a copy', (dir) => writeFileSync(join(dir, 'design.md'), '# Design\n'));
    assert.equal(wholeSpecSection(r, uncopied), wholeSpecBecause(NO_DESIGN_COPY));

    for (const [now, expect] of [['# Design\nChanged.\n', READ_WHOLE], ['# Design  \n\n', '## Spec changes since round 1']]) {
      const id = toBuild(r, `Design edited to ${JSON.stringify(now)}`, undefined, 'feature');
      r.jobFile(id, 'design.md', '# Design\n');
      specRound1(r, id);
      assert.equal(jobText(r, id, 'design-1.md'), '# Design\n');
      r.jobFile(id, 'design.md', present(now));
      reviseSpec(r, id);
      assert.equal(r.job('spec-done', id).code, 0);
      assert.ok(jobText(r, id, 'brief-grill.md').includes(present(expect)), now);
      if (expect === READ_WHOLE) assert.equal(wholeSpecSection(r, id), wholeSpecBecause('`design.md` changed since round 1.'));
    }

    const noted = toBuild(r, 'Feedback', undefined, 'feature');
    specRound1(r, noted);
    assert.equal(r.job('feedback', noted, 'note').code, 0);
    reviseSpec(r, noted);
    assert.equal(r.job('spec-done', noted).code, 0);
    assert.equal(wholeSpecSection(r, noted), wholeSpecBecause("A human gave feedback since round 1's spec check began."));
  } finally { r.cleanup(); }
});

const ASK2 = `# Spec check, round 2: ASK\n\n## Verdict\nOne question for a person.\n\n${SECTIONS_CHECKED}## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n| G1.1 | yes | Revision line |\n\n`
  + '## Questions for a human\n1. **Which one?**\n   - Recommended: A\n   - Needs a human: yes, scope\n\n## Gaps the spec writer should close\nNone.\n\n## Claims checked\nThe spec names one file.\n';

test('spec scope: a human accepting the answers still narrows the next round (#254 AC15 e)', () => {
  const r = makeRepo();
  try {
    const id = toRound2Check(r, 'Accepted');
    r.jobFile(id, 'grill-2.md', ASK2);
    assert.equal(r.job('grill', id, '--result', 'ask').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers']);
    assert.equal(r.job('approve-human', id).code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 3]);
    const feedback = readdirSync(join(r.root, 'factory', 'jobs', id)).filter((f) => f.startsWith('feedback-'));
    assert.equal(feedback.length, 1);
    assert.ok(jobText(r, id, present(feedback[0])).startsWith('# Human feedback'));
    assert.deepEqual((r.state(id).mistakes ?? []).filter((m) => str(m.kind).startsWith('human-')), []);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    const brief = jobText(r, id, 'brief-grill.md');
    assert.ok(brief.includes('## Spec changes since round 2\n') && brief.includes('\n1 of 13 lines changed.'), brief);
  } finally { r.cleanup(); }
});

test('loop brake: a repeated question that needs a human gives the stall reason, not the held list (#151, AC9)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Repeated question', undefined, 'feature');
    specRound1(r, id);
    const asked = `# Spec check, round 2: ASK\n\n${SECTIONS_CHECKED}## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n| G1.1 | no | |\n\n## Questions for a human\n1. **Which one?**\n   - Recommended: A\n   - Needs a human: yes, scope\n\n## Gaps the spec writer should close\nNone.\n`;
    const out = specRound2(r, id, asked, 'ask');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor], ['needs-human', 'answers']);
    assert.ok(present(s.blockedReason).startsWith('The spec check in round 2 found the same problems as round 1'), present(s.blockedReason));
    assert.ok(present(s.blockedReason).endsWith(STALL_TAIL), present(s.blockedReason));
    assert.equal(s.blockedReason, `The spec check in round 2 found the same problems as round 1, so the spec is not converging: G1.1 is not closed. See grill-2.md.${STALL_TAIL}`, '#253 AC13: the same reason as revise');
    assert.doesNotMatch(out.out, /The factory did not answer them itself because/);
  } finally { r.cleanup(); }
});

test('loop brake: a second spec check on an unchanged spec goes to a human, and is not auto-answered (#151, AC10, AC12)', () => {
  for (const edit of [null, (text: string) => text.replace(/\n/g, '  \r\n')]) {
    const r = makeRepo();
    try {
      const id = toBuild(r, 'Unchanged spec', undefined, 'feature');
      specRound1(r, id);
      if (edit) r.jobFile(id, 'spec.md', edit(jobText(r, id, 'spec.md')));
      specRound2(r, id, repeatGrill('no'), 'revise', false);
      const s = r.state(id);
      assert.equal(s.stage, 'needs-human');
      assert.ok(present(s.blockedReason).startsWith('The spec check in round 2 found the same problems as round 1, so the spec is not converging: spec.md did not change since round 1. See grill-2.md.'), present(s.blockedReason));
      assert.ok(!s.history.some((h) => h.note === 'factory accepted the recommended answers'), 'not auto-answered');
      // AC12: feedback (every resume) starts every brake over.
      assert.equal(r.job('feedback', id, 'look again').code, 0);
      assert.deepEqual([r.state(id).specSignatures, r.state(id).reviewSignatures, r.state(id).gateSignatures], [[], [], []]);
    } finally { r.cleanup(); }
  }
});

test('loop brake: a spec that is only reworded after a failed spec check goes to a human as spec-reworded (#246 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Reworded spec', undefined, 'feature');
    specRound1(r, id);
    r.jobFile(id, 'spec.md', ['# SPEC', '', '## Acceptance Criteria', '- [x] AC1: The file exists!', '', '## SELF-CHECK', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | `a.txt` | none |',
      '', '## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the tests classify nothing | does not apply |', ''].join(String.fromCharCode(10)));
    const out = specRound2(r, id, markedGrill(), 'revise', false);
    assert.equal(out.code, 0, out.out);
    assert.ok(out.out.includes('Spec check found the same problems again: not converging. See grill-2.md.'), out.out);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.specSignatures).length], ['needs-human', 'answers', 'grill', 2]);
    assert.equal(s.blockedReason, `The spec check in round 2 found the same problems as round 1, so the spec is not converging: spec.md changed only in wording since round 1. See grill-2.md.${STALL_TAIL}`);
    assert.deepEqual(sloppyOf(r, id), [['spec-reworded', 'spec', 1, 'spec round 2']]);
    const [one, two] = present(s.specSignatures);
    assert.ok(one && two);
    assert.notEqual(one.checked, two.checked);
    assert.deepEqual([one.failure, two.failure], ['', '']);
    assert.equal(one.substance, two.substance);
    for (const record of present(s.specSignatures)) assert.equal(specSubstance(readFileSync(snapshotPath(r, id, record.round), 'utf8')), record.substance, `round ${record.round}`);
    const stats = JSON.parse(r.job('stats').out);
    assert.equal(stats.sloppyWork.byKind['spec-reworded'], 1);
    assert.equal(stats.sloppyWork.byStage.spec.occurrences, 1);
  } finally { r.cleanup(); }
});

test('loop brake: the same broken Boundary probes on an unchanged spec go to a human with both rules (#151, AC11)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Same probes', undefined, 'feature');
    const broken = PROBED_SPEC.replace('| n=0 | 0 rows | hold |\n', '');
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'spec.md', broken);
    r.jobFile(id, 'grill-1.md', `# Spec check\n\n${SECTIONS_CHECKED}${PROBES_BEYOND}`);
    assert.match(r.job('grill', id, '--result', 'clear').out, /must address probes-1\.md/);
    assert.deepEqual(r.state(id).sloppyWork, [], 'a spec check that does not stall records nothing');
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'spec.md', broken);
    r.jobFile(id, 'grill-2.md', `${SECTIONS_CHECKED}${PROBES_BEYOND}`);
    const out = r.job('grill', id, '--result', 'clear');
    assert.match(out.out, /Spec check found the same problems again: not converging\. See probes-2\.md\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor], ['needs-human', 'answers']);
    assert.equal(s.blockedReason, 'The spec check in round 2 found the same problems as round 1, so the spec is not converging: spec.md did not change since round 1; the Boundary probes fail the same way as in round 1. See grill-2.md. Fix spec.md as probes-2.md lists, then approve or give feedback.');
    assert.deepEqual(present(s.sloppyWork).map((e) => [e.kind, e.stage, e.round, e.detail]), [['spec-unchanged', 'spec', 1, 'spec round 2'], ['spec-same-failure', 'spec', 1, 'spec round 2']]);
  } finally { r.cleanup(); }
});
