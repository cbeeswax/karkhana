// Tests of factory/lib/core/records.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blankHomes,
  isNewDecision,
  isRecordFile,
  recordLink,
  recordProjection,
  recordSummary,
  recordsConfigProblems,
} from '../factory/lib/core.mts';
import { untyped } from './untyped.mts';
import { isPlain } from '../factory/lib/core/values.mts';


test('records: which files and fields a job record publishes, where it links, and when a decision is new (#103)', () => {
  assert.deepEqual(['spec.md', 'grill-2.md', 'review-1-code.md', 'tickets.json', 'brief.md', 'atlas.md', 'gate-1-test.log', 'job.json', '../spec.md'].map(isRecordFile), [true, true, true, true, false, false, false, false, false]);
  const job = { id: '9-a', worktree: '/w', usage: [1], stage: 'merged', history: [{ at: 't1', stage: 'spec' }, { at: 't2', stage: 'merged' }], pr: { number: 4, url: 'https://github.com/o/r/pull/4', pushed: {} } };
  // `pr.pushed: {}` is an old or damaged record the Job type refuses, so the calls that take `job` go through untyped.
  const p = untyped(recordProjection, job);
  assert.ok(isPlain(p));
  assert.deepEqual(Object.keys(p), ['recordVersion', 'id', 'stage', 'history', 'pr']);
  assert.deepEqual(p.pr, { number: 4, url: 'https://github.com/o/r/pull/4' });
  assert.equal(untyped(recordLink, job, 'factory-records'), 'https://github.com/o/r/tree/factory-records/jobs/9-a');
  assert.equal(recordLink({ id: '9-a', url: 'https://gitlab.com/g/p/-/issues/3' }, 'rec', 'gitlab'), 'https://gitlab.com/g/p/-/tree/rec/jobs/9-a');
  assert.equal(recordLink({ id: '9-a', url: 'file:///x' }, 'rec'), null);
  assert.equal(untyped(isNewDecision, job), true);
  assert.equal(untyped(isNewDecision, { ...job, record: { decisionAt: 't2' } }), false);
  assert.equal(untyped(isNewDecision, { ...job, history: [{ at: 't1', stage: 'spec' }] }), false);
  assert.deepEqual(recordsConfigProblems({ records: { enabled: 'yes', branch: 'a/b', x: 1 } }).length, 3);
  assert.deepEqual(recordsConfigProblems({ records: { enabled: true, branch: 'factory-records' } }), []);
  assert.ok(String(untyped(recordSummary, { ...job, history: Array.from({ length: 70 }, (_, i) => ({ at: `t${i}`, stage: 'build', note: 'n'.repeat(500) })) }, 'here')).includes('(10 earlier entries)'));
});

test('records: blankHomes blanks home roots, not relative paths that contain home or users (#730)', () => {
  assert.equal(blankHomes('at C:\\Users\\ann\\x and /home/bob/y and /usr/lib'), 'at <home>\\x and <home>/y and /usr/lib');
  for (const [input, expected] of [
    ['/home/bob/y', '<home>/y'],
    ['/Users/bob/y', '<home>/y'],
    ['C:\\Users\\ann\\x', '<home>\\x'],
    ['C:/Users/ann/x', '<home>/x'],
    ['D:/home/ann/x', '<home>/x'],
    ['/mnt/c/Users/ann/x', '<home>/x'],
    ['cd /mnt/d/Users/ann && ls', 'cd <home> && ls'],
    ['see ("/Users/bob/y")', 'see ("<home>/y")'],
  ] as const) assert.equal(blankHomes(input), expected);
  for (const relative of ['src/home/page.ts', 'src/users/x', 'repo/Users/avatar.png', './home/alice', '~/home/bob', 'https://example.com/home/page', '/usr/lib/home/x', '/mnt/Users/bob', '//server/Users/bob']) {
    assert.equal(blankHomes(relative), relative);
  }
});
