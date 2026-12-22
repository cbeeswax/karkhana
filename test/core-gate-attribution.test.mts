// Tests of commit attribution, in factory/lib/core/gate/attribution.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMIT_LOG_FORMAT,
  TRAILER_JOB,
  TRAILER_STAGE,
  commitRecords,
  commitTrailers,
  decideAttribution,
  mergeMessage,
  renderAttribution,
  withTrailers,
} from '../factory/lib/core.mts';

// ---------------------------------------------------------------- commit attribution (#105)

const attrLF = String.fromCharCode(10);
const [attrUS, attrRS, attrNUL] = [31, 30, 0].map((c) => String.fromCharCode(c));
const attrA = { sha: 'a'.repeat(40), subject: 'a', jobs: ['105-x'], stages: ['build'] };
const attrB = { sha: 'b'.repeat(40), subject: 'b', jobs: [], stages: ['build'] };
const attrC = { sha: 'c'.repeat(40), subject: 'c', jobs: ['99-other'], stages: ['deploy'] };
const attrD = { sha: 'd'.repeat(40), subject: 'd', jobs: ['105-x', '105-x'], stages: ['build', 'nope'] };
const attrE = { sha: 'e'.repeat(40), subject: 'e', jobs: ['105-x'], stages: ['build', 'build'] };
const attrEmpty = (jobId = '') => ({ pass: true, jobId, checked: 0, missing: [], foreign: [], badStage: [], exempt: [] });
const attrAC4 = () => decideAttribution({ jobId: '105-x', commits: [attrA, attrB, attrC, attrD, attrE] });

test('commitTrailers writes the two trailer lines and throws on a bad job id or stage (#105 AC1)', () => {
  assert.equal(TRAILER_JOB, 'Factory-Job');
  assert.equal(TRAILER_STAGE, 'Factory-Stage');
  assert.equal(commitTrailers('105-x', 'build'), `Factory-Job: 105-x${attrLF}Factory-Stage: build`);
  for (const jobId of [undefined, null, 5, '', `105${attrLF}x`, `105${String.fromCharCode(13)}`, `a${String.fromCharCode(0x2028)}b`]) {
    assert.throws(() => commitTrailers(jobId, 'build'), Error, String(jobId));
  }
  for (const stage of ['deploy', 'Build', undefined, null]) assert.throws(() => commitTrailers('105-x', stage), Error, String(stage));
  // The global regex is never left mid-search: the same call answers the same twice.
  assert.equal(commitTrailers('105-x', 'gate'), commitTrailers('105-x', 'gate'));
});

test('withTrailers puts the trailers in the last paragraph after the trimmed message (#105 AC2)', () => {
  assert.equal(withTrailers(`Merge main into factory/105-x${attrLF}${attrLF}`, '105-x', 'gate'), `Merge main into factory/105-x${attrLF}${attrLF}Factory-Job: 105-x${attrLF}Factory-Stage: gate`);
  assert.throws(() => withTrailers('m', '', 'gate'));
  assert.throws(() => withTrailers('m', '105-x', 'deploy'));
});

test('commitRecords splits git log -z output, and a record of other than five fields keeps no trailer values (#105 AC3)', () => {
  assert.equal(COMMIT_LOG_FORMAT, '%H%x1f%s%x1f%(trailers:key=Factory-Job,valueonly,unfold,separator=%x1e)%x1f%(trailers:key=Factory-Stage,valueonly,unfold,separator=%x1e)%x1f%(trailers:key=Co-authored-by,valueonly,unfold,separator=%x1e)');
  const text = ['a1', 'one', `105-x${attrRS}105-x`, 'build', 'X <x@y>'].join(attrUS) + attrNUL
    + ['b2', 'two'].join(attrUS) + attrNUL
    + ['c3', 'x', '105-x', 'build', '', ''].join(attrUS) + attrNUL + attrNUL;
  assert.deepEqual(commitRecords(text), [
    { sha: 'a1', subject: 'one', jobs: ['105-x', '105-x'], stages: ['build'], coAuthors: ['X <x@y>'] },
    { sha: 'b2', subject: 'two', jobs: [], stages: [], coAuthors: [] },
    { sha: 'c3', subject: 'x', jobs: [], stages: [], coAuthors: [] },
  ]);
  assert.deepEqual(commitRecords('only'), [{ sha: 'only', subject: '', jobs: [], stages: [], coAuthors: [] }]);
  for (const v of ['', null, [null], undefined, 5, {}]) assert.deepEqual(commitRecords(v), [], JSON.stringify(v));
});

test('decideAttribution classifies each commit as missing, foreign, badStage or passing, first rule wins (#105 AC4)', () => {
  assert.deepEqual(attrAC4(), {
    pass: false, jobId: '105-x', checked: 5,
    missing: [{ sha: 'b'.repeat(40), subject: 'b' }],
    foreign: [{ sha: 'c'.repeat(40), subject: 'c', jobs: ['99-other'] }],
    badStage: [{ sha: 'd'.repeat(40), subject: 'd', stages: ['nope'] }],
    exempt: [],
  });
  assert.deepEqual(decideAttribution({ jobId: '105-x', commits: [attrA, attrE] }), { ...attrEmpty('105-x'), checked: 2 });
  // A job id is exact and case-sensitive; only the differing values are listed, repeats kept.
  assert.deepEqual(decideAttribution({ jobId: '105-x', commits: [{ ...attrA, jobs: ['105-X', '105-x', '105-X'] }] }).foreign, [{ sha: 'a'.repeat(40), subject: 'a', jobs: ['105-X', '105-X'] }]);
});

test('decideAttribution never throws for JSON values and reads only what counts (#105 AC5)', () => {
  assert.deepEqual(decideAttribution(null), attrEmpty());
  assert.deepEqual(decideAttribution([null]), attrEmpty());
  assert.deepEqual(decideAttribution({ jobId: '105-x', commits: [null, 'x', { sha: 5 }, [1]], exempt: null }), attrEmpty('105-x'));
  const noJob = decideAttribution({ jobId: '', commits: [attrA] });
  assert.deepEqual(noJob.foreign, [{ sha: 'a'.repeat(40), subject: 'a', jobs: ['105-x'] }]);
  assert.equal(noJob.pass, false);
  assert.deepEqual(decideAttribution({ jobId: '105-x', commits: [], exempt: [attrB] }), { ...attrEmpty('105-x'), exempt: [{ sha: 'b'.repeat(40), subject: 'b' }] });
  for (const v of [undefined, 0, 'x', true, [], {}, { jobId: 5, commits: {}, exempt: 'x' }, { commits: [{ sha: 'a', subject: 7, jobs: [1, null], stages: 'build' }] }]) {
    assert.doesNotThrow(() => decideAttribution(v), JSON.stringify(v));
  }
  assert.deepEqual(decideAttribution({ jobId: 'j', commits: [{ sha: 'a', subject: 7, jobs: [1, 'j'], stages: [null, 'gate'] }] }), { ...attrEmpty('j'), checked: 1 });
});

test('renderAttribution writes the Commit attribution section (#105 AC6)', () => {
  const result = { ...attrAC4(), exempt: [{ sha: 'f'.repeat(40), subject: `a${attrLF}b` }] };
  assert.equal(renderAttribution(result), [
    '## Commit attribution',
    '',
    'Checked 5 commit(s) the job added for `Factory-Job: 105-x` and a `Factory-Stage` that names a factory stage: 3 failed, 1 exempt.',
    '',
    'Failed:',
    '- `bbbbbbb` b: no Factory-Job or no Factory-Stage trailer',
    '- `ccccccc` c: Factory-Job 99-other is not this job',
    '- `ddddddd` d: Factory-Stage nope is not a factory stage',
    '',
    "Exempt (reachable from `attribution.exemptHead`: on the branch before this job's trailers were checked, or before a head the factory adopted after review):",
    '- `fffffff` a b',
  ].join(attrLF));
  const clean = 'Checked 0 commit(s) the job added for `Factory-Job: 105-x` and a `Factory-Stage` that names a factory stage: 0 failed, 0 exempt.';
  assert.equal(renderAttribution(attrEmpty('105-x')), ['## Commit attribution', '', clean].join(attrLF));
  const many = renderAttribution({ jobId: '105-x', checked: 25, missing: Array.from({ length: 25 }, (_, i) => ({ sha: String(i).padStart(40, '0'), subject: '' })) }).split(attrLF);
  assert.equal(many.filter((l) => l.endsWith('(no subject): no Factory-Job or no Factory-Stage trailer')).length, 20);
  assert.equal(many.at(-1), '- and 5 more');
  assert.equal(renderAttribution(null), '');
  assert.equal(renderAttribution([null]), '');
  for (const v of [undefined, 1, 'x', {}, { checked: -1, missing: [null, 1, { sha: 5, subject: null }], foreign: [{ jobs: [null] }], badStage: 'x', exempt: {} }]) {
    assert.doesNotThrow(() => renderAttribution(v), JSON.stringify(v));
  }
  assert.ok(renderAttribution({ checked: -1, jobId: `a${attrLF}b` }).includes('Checked 0 commit(s) the job added for `Factory-Job: a b`'));
});

test('mergeMessage lists the subjects, then the trailers and each distinct co-author (#105 AC7)', () => {
  const commits = [{ subject: 'one', coAuthors: ['X <x@y>'] }, { subject: 'two', coAuthors: ['X <x@y>', 'Y <y@z>'] }];
  assert.equal(mergeMessage({ jobId: '105-x', commits }), ['* one', '* two', '', 'Factory-Job: 105-x', 'Factory-Stage: approve', 'Co-authored-by: X <x@y>', 'Co-authored-by: Y <y@z>'].join(attrLF));
  assert.equal(mergeMessage({ jobId: '105-x', commits: [] }), `Factory-Job: 105-x${attrLF}Factory-Stage: approve`);
  assert.equal(mergeMessage({ jobId: '105-x', commits: [null, { subject: `a${attrLF}b`, coAuthors: [5, `c${attrLF}d`] }, { subject: 3 }] }), ['* a b', '* ', '', 'Factory-Job: 105-x', 'Factory-Stage: approve', 'Co-authored-by: c d'].join(attrLF));
  for (const v of [null, {}, { jobId: '' }, { commits }]) assert.throws(() => mergeMessage(v), Error, JSON.stringify(v));
});
