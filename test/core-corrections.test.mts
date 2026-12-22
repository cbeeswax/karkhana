// Tests of factory/lib/core/corrections.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  learningConfigProblems,
  pullFeedback,
  renderPullFeedback,
  reviewCommentScope,
  reviewCommentStats,
} from '../factory/lib/core.mts';
import {
  at,
  md,
} from './core-shared.mts';


// ---------------------------------------------------------------- what people say on factory pull requests (#502)

test('pullFeedback keeps people\'s feedback: not bots, ignored accounts, short notes or /factory commands; oldest first, each once (#502)', () => {
  const said = 'Please use the existing formatDate helper in src/lib.';
  const raw = {
    comments: [
      { id: 'c1', author: { login: 'ann' }, body: said, createdAt: '2026-12-03T00:00:00Z' },
      { id: 'c1', author: { login: 'ann' }, body: said, createdAt: '2026-12-03T00:00:00Z' },
      { id: 'c2', author: { login: 'ann' }, body: 'LGTM, tracked by #463.', createdAt: '2026-12-01T00:00:00Z' },
      { id: 'c3', author: { login: 'ann' }, body: '/factory the dates are formatted twice here', createdAt: '2026-12-01T00:00:00Z' },
      { id: 'c4', author: { login: 'renovate[bot]' }, body: said, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'c5', author: { login: 'GitHub-Actions' }, body: said, createdAt: '2026-12-01T00:00:00Z' },
      { id: 'c6', author: null, body: said },
      'junk',
    ],
    reviews: [{ id: 'r1', author: { login: 'bob' }, body: 'This needs a test for the empty list case.', state: 'CHANGES_REQUESTED', submittedAt: '2026-12-02T00:00:00Z' }, { id: 'r2', author: { login: 'bob' }, body: '', state: 'APPROVED' }],
    lines: [{ id: 7, user: { login: 'cy', type: 'User' }, body: 'This should throw, not return null here.', path: 'src/a.js', line: 3, created_at: '2026-12-01T00:00:00Z' }, { id: 8, user: { login: 'scan', type: 'Bot' }, body: said }],
  };
  assert.deepEqual(pullFeedback(raw, DEFAULT_CONFIG), [
    { id: '7', kind: 'line', state: null, path: 'src/a.js', line: 3, at: '2026-12-01T00:00:00Z', text: 'This should throw, not return null here.' },
    { id: 'r1', kind: 'review', state: 'CHANGES_REQUESTED', path: null, line: null, at: '2026-12-02T00:00:00Z', text: 'This needs a test for the empty list case.' },
    { id: 'c1', kind: 'comment', state: null, path: null, line: null, at: '2026-12-03T00:00:00Z', text: said },
  ]);
  assert.deepEqual(pullFeedback({ comments: [raw.comments[0]] }, { learning: { ignoreAuthors: ['ANN'] } }), []);
  assert.equal(pullFeedback({ comments: [raw.comments[4]] }, { learning: { ignoreAuthors: [] } }).length, 0, 'a [bot] login is always left out');
  for (const junk of [null, 'x', [], { comments: 'x', reviews: 5 }]) assert.deepEqual(pullFeedback(junk, DEFAULT_CONFIG), []);
  assert.equal(pullFeedback(raw, null).length, 3);
});

test('renderPullFeedback quotes each piece under what it is; reviewCommentScope and reviewCommentStats (#502)', () => {
  const md = renderPullFeedback([
    { id: '7', kind: 'line', path: 'src/a.js', line: 3, at: '2026-12-01T00:00:00Z', text: 'Throw here.\nNot null.' },
    { id: 'r1', kind: 'review', state: 'CHANGES_REQUESTED', at: '2026-12-02T00:00:00Z', text: 'Needs a test.' },
    { id: 'c1', kind: 'comment', at: null, text: 'Reuse it.' },
    { kind: 'other', text: 'x' },
  ]);
  assert.ok(md.startsWith('# What people said on the pull request\n'));
  assert.ok(md.includes('## 1. Line comment on `src/a.js:3`, 2026-12-01\n\n> Throw here.\n> Not null.'), md);
  assert.ok(md.includes('## 2. Review (changes requested), 2026-12-02\n\n> Needs a test.'), md);
  assert.ok(md.includes('## 3. Comment\n\n> Reuse it.\n'), md);
  assert.ok(!md.includes('## 4.'));
  assert.ok(renderPullFeedback(null).endsWith('None.\n'));

  const job = (stage: string, at: string) => ({ stage, pr: { number: 5 }, history: [{ stage, at }] });
  const now = '2026-12-10T00:00:00Z';
  assert.deepEqual(reviewCommentScope(job('merged', '2026-12-01T00:00:00Z'), now, DEFAULT_CONFIG), { open: true, since: '2026-12-01T00:00:00Z', until: '2026-12-15T00:00:00.000Z' });
  assert.equal(reviewCommentScope(job('rejected', '2026-12-01T00:00:00Z'), now, DEFAULT_CONFIG).open, true, 'a rejected pull request is read too');
  assert.equal(reviewCommentScope(job('merged', '2026-11-01T00:00:00Z'), now, DEFAULT_CONFIG).open, false, 'past the window');
  assert.equal(reviewCommentScope(job('merged', '2026-12-01T00:00:00Z'), now, { learning: { correctionWindowDays: 0 } }).open, false, '0 turns it off');
  for (const shut of [job('review', '2026-12-01T00:00:00Z'), { ...job('merged', '2026-12-01T00:00:00Z'), pr: null }, { stage: 'merged', pr: { number: 5 } }, null]) {
    assert.deepEqual(reviewCommentScope(shut, now, DEFAULT_CONFIG), { open: false, since: null, until: null });
  }
  assert.deepEqual(reviewCommentStats([
    { stage: 'merged', pr: { number: 1 }, reviewComments: [{ id: 'a' }, { id: 'b' }, null] },
    { stage: 'rejected', pr: { number: 2 } },
    { stage: 'merged' }, { stage: 'build', pr: { number: 3 }, reviewComments: [{ id: 'c' }] }, 7,
  ]), { ended: 2, commented: 1, comments: 2 });
  assert.deepEqual(learningConfigProblems({ learning: { ignoreAuthors: 'ann' } }), ['learning.ignoreAuthors must be a list of account names.']);
  assert.deepEqual(learningConfigProblems({ learning: { ignoreAuthors: ['ann'] } }), []);
});
