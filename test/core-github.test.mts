// Tests of factory/lib/core/github.mts: a pull request's review threads from GitHub's GraphQL answer (#684).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  githubReviewThreads,
  githubReviewThreadsPage,
} from '../factory/lib/core.mts';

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
    { id: 'T1', author: { login: 'ann', name: null, kind: 'person' }, path: 'src/a.ts', line: 3, outdated: false, resolved: false, canResolve: true, text: 'Rename this.', at: '2026-12-25T10:00:00Z' },
    { id: 'T2', author: { login: 'some-app', name: null, kind: 'app' }, path: 'src/b.ts', line: 9, outdated: true, resolved: true, canResolve: false, text: 'Rename this.', at: '2026-12-25T10:00:00Z' },
    { id: 'T3', author: { login: 'reviewer', name: null, kind: 'app' }, path: null, line: null, outdated: false, resolved: false, canResolve: false, text: '', at: null },
    { id: 'T4', author: { login: null, name: null, kind: 'app' }, path: 'c.ts', line: null, outdated: false, resolved: false, canResolve: false, text: '', at: null },
  ]);
  assert.deepEqual(githubReviewThreads(answer([])), []);
});

test('githubReviewThreads answers null for an error answer or anything without a list of threads, and never throws (#684)', () => {
  for (const odd of [null, undefined, 'x', [], { errors: [{ message: 'Could not resolve to a PullRequest' }], data: null }, answer('x'), answer({})]) {
    assert.equal(githubReviewThreads(odd), null, JSON.stringify(odd));
  }
});

const paged = (nodes: unknown, pageInfo: unknown) => ({ data: { repository: { pullRequest: { reviewThreads: { pageInfo, nodes } } } } });
const one = [{ id: 'T1', path: 'a.ts', line: 1, comments: comment({ login: 'ann', __typename: 'User' }) }];

test('githubReviewThreadsPage gives a page\'s threads and the next cursor, null on the last page (#693)', () => {
  const page = githubReviewThreadsPage(paged(one, { hasNextPage: true, endCursor: 'Y3Vyc29yOjE=' }));
  assert.deepEqual([page?.threads.map((t) => t.id), page?.next], [['T1'], 'Y3Vyc29yOjE=']);
  assert.deepEqual(githubReviewThreadsPage(paged(one, { hasNextPage: false, endCursor: 'Y3Vyc29yOjE=' }))?.next, null);
  assert.deepEqual(githubReviewThreadsPage(paged([], { hasNextPage: false, endCursor: null })), { threads: [], next: null });
  assert.deepEqual(githubReviewThreadsPage(paged(one, { hasNextPage: false }))?.threads, githubReviewThreads(answer(one)));
});

test('githubReviewThreadsPage answers null for a malformed pageInfo or a next page with no usable cursor, and never throws (#693)', () => {
  for (const info of [undefined, null, 'x', {}, { hasNextPage: 'true', endCursor: 'c' }, { hasNextPage: true }, { hasNextPage: true, endCursor: '' }, { hasNextPage: true, endCursor: 7 }, { hasNextPage: true, endCursor: 'a\nb' }, { hasNextPage: true, endCursor: 'c'.repeat(1001) }]) {
    assert.equal(githubReviewThreadsPage(paged(one, info)), null, JSON.stringify(info));
  }
  for (const odd of [null, 'x', [], paged('x', { hasNextPage: false })]) assert.equal(githubReviewThreadsPage(odd), null, JSON.stringify(odd));
});
