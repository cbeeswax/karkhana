// Tests of factory/lib/core/github.mts: a pull request's review threads from GitHub's GraphQL answer (#684).
import test from 'node:test';
import assert from 'node:assert/strict';
import { githubReviewThreads } from '../factory/lib/core.mts';

const answer = (nodes: unknown) => ({ data: { repository: { pullRequest: { reviewThreads: { nodes } } } } });
const comment = (author: unknown, body: unknown = 'Rename this.', createdAt: unknown = '2026-12-25T10:00:00Z') => ({ nodes: [{ body, createdAt, author }, { body: 'a reply', createdAt: 'later', author: null }] });

test('githubReviewThreads reads each thread\'s place, state and first comment, and calls only a User a person (#684)', () => {
  const nodes = [
    { id: 'T1', isResolved: false, isOutdated: false, path: 'src/a.ts', line: 3, originalLine: 2, viewerCanResolve: true, comments: comment({ login: 'ann', __typename: 'User' }) },
    { id: 'T2', isResolved: true, isOutdated: true, path: 'src/b.ts', line: null, originalLine: 9, viewerCanResolve: false, comments: comment({ login: 'some-app', __typename: 'Bot' }) },
    { id: 'T3', path: 'x\ny.ts', line: 0, comments: comment({ login: 'reviewer', __typename: 'Copilot' }, 7, 5) },
    { id: 'T4', isResolved: 'true', path: 'c.ts', line: 1.5, comments: { nodes: [] } },
    { id: '', path: 'd.ts' }, { path: 'e.ts' }, null, 'x',
  ];
  assert.deepEqual(githubReviewThreads(answer(nodes)), [
    { id: 'T1', author: { login: 'ann', kind: 'person' }, path: 'src/a.ts', line: 3, outdated: false, resolved: false, canResolve: true, text: 'Rename this.', at: '2026-12-25T10:00:00Z' },
    { id: 'T2', author: { login: 'some-app', kind: 'app' }, path: 'src/b.ts', line: 9, outdated: true, resolved: true, canResolve: false, text: 'Rename this.', at: '2026-12-25T10:00:00Z' },
    { id: 'T3', author: { login: 'reviewer', kind: 'app' }, path: null, line: null, outdated: false, resolved: false, canResolve: false, text: '', at: null },
    { id: 'T4', author: { login: null, kind: 'app' }, path: 'c.ts', line: null, outdated: false, resolved: false, canResolve: false, text: '', at: null },
  ]);
  assert.deepEqual(githubReviewThreads(answer([])), []);
});

test('githubReviewThreads answers null for an error answer or anything without a list of threads, and never throws (#684)', () => {
  for (const odd of [null, undefined, 'x', [], { errors: [{ message: 'Could not resolve to a PullRequest' }], data: null }, answer('x'), answer({})]) {
    assert.equal(githubReviewThreads(odd), null, JSON.stringify(odd));
  }
});
