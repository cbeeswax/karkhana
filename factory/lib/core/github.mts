// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
// The pure side of the GitHub adapter (factory/lib/github.mts): a pull request's review threads, as `gh api graphql`
// reads them, turned into the thread shape every code host gives (HostThread).
import type { HostThread } from './types.mts';
import { dig, isPlain, oneLineText } from './values.mts';

/** The first entry of a list, or undefined. */
const firstOf = (list: unknown): unknown => (Array.isArray(list) ? list[0] : undefined);
/** A line number GitHub gives: a positive safe integer, else null. */
const lineOf = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null);

/**
 * A pull request's review threads from the answer to the GraphQL query `repository.pullRequest.reviewThreads.nodes`,
 * each with its first comment, as HostThreads.
 * Requires: `answer` any JSON value.
 * Ensures: null when the answer has no list of thread nodes (an error answer, or anything else); otherwise one thread per
 * node with a non-empty string id, in input order. A thread is resolved only when `isResolved` is true, outdated only
 * when `isOutdated` is true, and the factory may resolve it only when `viewerCanResolve` is true. Its author is a person
 * only when the author's `__typename` is `User`; anything else is an app. The path is kept only when oneLineText allows
 * it (300 characters); the line is `line`, else `originalLine` for an outdated thread, else null. The author's login is
 * its GitHub login; its name is always null.
 * Ensures: never throws.
 */
export function githubReviewThreads(answer: unknown): HostThread[] | null {
  const nodes = dig(answer, 'data', 'repository', 'pullRequest', 'reviewThreads', 'nodes');
  if (!Array.isArray(nodes)) return null;
  const threads: HostThread[] = [];
  for (const t of nodes) {
    if (!isPlain(t) || typeof t.id !== 'string' || t.id === '') continue;
    const first = firstOf(dig(t, 'comments', 'nodes'));
    const author = dig(first, 'author');
    const body = dig(first, 'body');
    const at = dig(first, 'createdAt');
    threads.push({
      id: t.id,
      author: { login: oneLineText(dig(author, 'login'), 100), name: null, kind: dig(author, '__typename') === 'User' ? 'person' : 'app' },
      path: oneLineText(t.path, 300),
      line: lineOf(t.line) ?? lineOf(t.originalLine),
      outdated: t.isOutdated === true,
      resolved: t.isResolved === true,
      canResolve: t.viewerCanResolve === true,
      text: typeof body === 'string' ? body : '',
      at: typeof at === 'string' ? at : null,
    });
  }
  return threads;
}

/** One page of a pull request's review threads: its threads and the cursor of the next page, null on the last. */
interface GithubThreadsPage {
  threads: HostThread[];
  next: string | null;
}

/**
 * One page of the GraphQL answer `repository.pullRequest.reviewThreads`, read with `pageInfo { hasNextPage endCursor }`.
 * Requires: `answer` any JSON value.
 * Ensures: null when githubReviewThreads gives null, when `pageInfo.hasNextPage` is not a boolean, or when it is true
 * and `endCursor` is not a non-empty one-line string of at most 1,000 characters (oneLineText); otherwise the page's
 * threads (githubReviewThreads) and `next`: the end cursor when there is a next page, else null.
 * Ensures: never throws.
 */
export function githubReviewThreadsPage(answer: unknown): GithubThreadsPage | null {
  const threads = githubReviewThreads(answer);
  const info = dig(answer, 'data', 'repository', 'pullRequest', 'reviewThreads', 'pageInfo');
  const more = dig(info, 'hasNextPage');
  if (threads === null || typeof more !== 'boolean') return null;
  if (!more) return { threads, next: null };
  const next = oneLineText(dig(info, 'endCursor'), 1000);
  return next === null ? null : { threads, next };
}
