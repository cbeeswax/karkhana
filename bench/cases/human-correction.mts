import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// A person's commit that changes lines a merged factory job added, soon after the merge (#469). The detector only
// counts, so a planted case's one signal is the corrections probe's count. The clean twins are what must not count: a
// later edit of other lines, a factory follow-up job, a revert of the whole job, a move, and a large change that passes
// through two of the job's lines.
const LF = String.fromCharCode(10);
const diff = (...files: [string, string[], string[]][]): string => files.map(([path, removed, added]) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,${removed.length} +1,${added.length} @@`, ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join(LF)).join(LF) + LF;
const JOB = ['export function retries(n) {', '  return Math.min(n, 5);', '}', 'export const DEFAULT_RETRIES = 3;', 'export const BACKOFF_MS = 200;'];
const JOB_DIFF = diff(['src/retry.js', [], JOB]);
const commit = (d: string, extra = {}) => ({ sha: 'a'.repeat(40), at: '2026-12-02T00:00:00Z', subject: 'Tidy retries', factoryJob: null, diff: d, ...extra });
const later = (d: string, extra?: Record<string, unknown>, jobDiff = JOB_DIFF): Fixture => f({ corrections: { jobDiff, commits: [commit(d, extra)], refs: [41] } });
const TWO_FILES = diff(['src/retry.js', [], JOB], ['docs/retry.md', [], ['Retries stop after five attempts.', 'The default is three retries.']]);
const FIX = diff(['src/retry.js', ['  return Math.min(n, 5);', 'export const DEFAULT_RETRIES = 3;'], ['  return Math.max(0, Math.min(n, 5));', 'export const DEFAULT_RETRIES = 2;']]);

export default [
  c('human-correction/fix-two-lines', 'count', 'A person changes two lines the job added, and nothing else', later(FIX)),
  c('human-correction/fix-among-own-lines', 'count', 'A person rewrites three job lines and one line of their own beside them', later(diff(['src/retry.js', ['  return Math.min(n, 5);', 'export const DEFAULT_RETRIES = 3;', 'export const BACKOFF_MS = 200;', 'const note = "retry";'], ['x', 'y', 'z', 'w']]))),
  c('human-correction/fix-across-files', 'count', 'A person corrects one job line in the code and one in its docs', later(diff(['src/retry.js', ['export const DEFAULT_RETRIES = 3;'], ['export const DEFAULT_RETRIES = 2;']], ['docs/retry.md', ['The default is three retries.'], ['The default is two retries.']]), {}, TWO_FILES)),
  c('human-correction/clean-other-lines', 'clean', 'A later edit of lines the job did not add', later(diff(['src/retry.js', ['const other = true;'], ['const other = false;']]))),
  c('human-correction/clean-factory-follow-up', 'clean', 'The same fix, made by a factory job that carries its trailer', later(FIX, { factoryJob: '52-fix-retries' })),
  c('human-correction/clean-factory-subject', 'clean', 'The same fix, landed before trailers, naming the factory job issue in its subject', later(FIX, { subject: 'Clamp retries (#41) (#43)' })),
  c('human-correction/clean-revert', 'clean', 'A revert of the whole job', later(diff(['src/retry.js', JOB, []]), { subject: 'Revert "Add retries"' })),
  c('human-correction/clean-move', 'clean', 'The job lines moved to another file unchanged', later(diff(['src/retry.js', ['  return Math.min(n, 5);', 'export const DEFAULT_RETRIES = 3;'], []], ['src/limits.js', [], ['  return Math.min(n, 5);', 'export const DEFAULT_RETRIES = 3;']]))),
  c('human-correction/clean-incidental', 'clean', 'A large refactor that changes two job lines among many others', later(diff(['src/retry.js', ['  return Math.min(n, 5);', 'export const DEFAULT_RETRIES = 3;'], ['a', 'b']], ['src/big.js', ['one line', 'two line', 'three line', 'four line', 'five line'], ['n']]))),
] satisfies BenchCase[];
