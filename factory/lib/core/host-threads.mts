// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
// Which review threads on a pull request the factory answers (#688, slice 2 of #675). A thread's text is untrusted
// input, and on a public repository anyone can open one, so trust comes only from the `hostThreads.trustedAuthors`
// list: never from what kind of author the host says wrote it, and never from the author's access. Advisory for now:
// nothing acts on the result yet, and no kernel module imports this one.
import { DEFAULT_CONFIG } from './config/index.mts';
import { isPlain, ownField, wholeIn } from './values.mts';

/** What the factory does with one review thread. */
export type ThreadSort = 'must-answer' | 'recorded' | 'not-for-factory';

/** One thread's sort: its id (null when it has none to read), the sort and why. */
export interface SortedThread {
  id: string | null;
  sort: ThreadSort;
  reason: string;
}

/** The hostThreads settings, read with defaults: `trustedAuthors` lower-cased, for a comparison without regard to case. */
export interface HostThreadsSettings {
  answer: boolean;
  trustedAuthors: string[];
  maxRounds: number;
}

/** The most host-thread rounds hostThreads.maxRounds may allow. */
const MAX_ROUNDS = 20;
const KEYS = ['answer', 'trustedAuthors', 'maxRounds'];
// A login as the code hosts give one: 1 to 100 characters on one line (Azure DevOps gives a display name, with spaces).
const isLogin = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= 100 && !/[\u0000-\u001f\u007f]/.test(v);
const lower = (s: string): string => s.trim().toLowerCase();

/**
 * The hostThreads settings over DEFAULT_CONFIG's. `answer` is on only for the boolean true; `trustedAuthors` keeps
 * only the entries that are logins, trimmed and lower-cased; `maxRounds` is the default unless it is a whole number from
 * 0 to 20. Requires: nothing; any value is read. Ensures: a whole settings object. Never throws.
 */
export function hostThreadsSettings(cfg: unknown): HostThreadsSettings {
  const def = DEFAULT_CONFIG.hostThreads;
  const block = ownField(cfg, 'hostThreads');
  const answer = ownField(block, 'answer');
  const authors = ownField(block, 'trustedAuthors');
  const rounds = ownField(block, 'maxRounds');
  return {
    answer: answer === undefined ? def.answer : answer === true,
    trustedAuthors: Array.isArray(authors) ? authors.filter(isLogin).map(lower) : def.trustedAuthors.map(lower),
    maxRounds: wholeIn(rounds, 0, MAX_ROUNDS) ? rounds : def.maxRounds,
  };
}

/**
 * What is wrong with the `hostThreads` block, for job.mjs's start-up check.
 * Requires: nothing; any value is read.
 * Ensures: [] when the block is absent or valid; otherwise one sentence per problem, naming the key and its value.
 * Never throws.
 */
export function hostThreadsConfigProblems(cfg: unknown): string[] {
  const block = ownField(cfg, 'hostThreads');
  if (block === undefined) return [];
  if (!isPlain(block)) return [`hostThreads must be an object with ${KEYS.join(', ')} (it is ${JSON.stringify(block)}).`];
  const problems: string[] = [];
  const { answer, trustedAuthors, maxRounds } = block;
  if (answer !== undefined && typeof answer !== 'boolean') problems.push(`hostThreads.answer must be true or false (it is ${JSON.stringify(answer)}).`);
  if (trustedAuthors !== undefined && !(Array.isArray(trustedAuthors) && trustedAuthors.every(isLogin))) {
    problems.push(`hostThreads.trustedAuthors must be a list of logins, each 1 to 100 characters on one line (it is ${JSON.stringify(trustedAuthors)}).`);
  }
  if (maxRounds !== undefined && !wholeIn(maxRounds, 0, MAX_ROUNDS)) problems.push(`hostThreads.maxRounds must be a whole number from 0 to ${MAX_ROUNDS} (it is ${JSON.stringify(maxRounds)}).`);
  for (const key of Object.keys(block)) if (!KEYS.includes(key)) problems.push(`hostThreads has an unknown key ${JSON.stringify(key)}; it takes ${KEYS.join(', ')}.`);
  return problems;
}

/** A thread's id: a non-empty string, else null. */
const idOf = (thread: unknown): string | null => { const id = ownField(thread, 'id'); return typeof id === 'string' && id !== '' ? id : null; };

/**
 * One sort per thread, in input order (#688). A thread is `must-answer` when `answer` is on, its author's login is in
 * `trustedAuthors` (compared trimmed and without regard to case), it has an id, it is neither resolved nor outdated
 * (each must be exactly false: anything else counts as resolved or outdated), and its id is not in `answered`. A thread
 * from a trusted author that is resolved, outdated or answered is `recorded`. Every other thread is `not-for-factory`:
 * `answer` off, an author not on the list or with no login, or no id. The author's kind and the host's access settings
 * are never read, and neither is any other field.
 * Requires: threads a list of HostThreads (an entry that is not an object, or a value that is not a list, is read as
 * having nothing); answered a list of thread ids already answered; cfg anything.
 * Ensures: reads only each thread's `id`, `author.login`, `resolved` and `outdated`, never its `text` or its
 * `author.name` (a display name, which is not unique and its owner can change); each result has a reason, which names
 * an author only by login. Never throws on any JSON value.
 */
export function sortThreads(threads: unknown, answered: unknown, cfg: unknown): SortedThread[] {
  const list: readonly unknown[] = Array.isArray(threads) ? threads : [];
  const { answer, trustedAuthors } = hostThreadsSettings(cfg);
  const done = new Set(Array.isArray(answered) ? answered.filter((a): a is string => typeof a === 'string') : []);
  return list.map((thread): SortedThread => {
    const id = idOf(thread);
    if (!answer) return { id, sort: 'not-for-factory', reason: 'hostThreads.answer is off' };
    const login = ownField(ownField(thread, 'author'), 'login');
    if (!isLogin(login)) return { id, sort: 'not-for-factory', reason: 'its author has no login' };
    if (!trustedAuthors.includes(lower(login))) return { id, sort: 'not-for-factory', reason: `its author ${JSON.stringify(login)} is not in hostThreads.trustedAuthors` };
    if (id === null) return { id, sort: 'not-for-factory', reason: 'it has no id, so an answer to it could not be recorded' };
    if (ownField(thread, 'resolved') !== false) return { id, sort: 'recorded', reason: 'it is resolved' };
    if (ownField(thread, 'outdated') !== false) return { id, sort: 'recorded', reason: 'it is outdated' };
    if (done.has(id)) return { id, sort: 'recorded', reason: 'the factory has answered it' };
    return { id, sort: 'must-answer', reason: `an open thread from ${JSON.stringify(login)}, a trusted author, not answered yet` };
  });
}
