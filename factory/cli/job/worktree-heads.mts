// Part of the job program (factory/cli/job.mts): the capped, inside-the-worktree file reads the gate's text checks take
// (#714, #719). Each check decides from the text in factory/lib/core; this file only reads, and writes nothing.
import { isAbsolute, relative, resolve } from 'node:path';
import { realPath, regularFileHead } from '../../lib/job-files.mts';

/** Is `path` inside the folder `root` (not the folder itself)? A name starting with `..` is refused too. */
const inside = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

/**
 * The first `bytes` of each of `paths`, read from the worktree `wt` (the gate has found it clean and at the gated
 * commit), as an Object.create(null) map.
 * Requires: wt is a worktree folder; paths are paths inside it as git prints them; bytes is a positive whole number.
 * Ensures: each path maps to its text, or to null when it is missing, is not a regular file, or leads outside the
 * worktree, directly or through a link. Writes nothing.
 */
export function worktreeHeads(wt: string, paths: readonly string[], bytes: number): Record<string, string | null> {
  const out: Record<string, string | null> = Object.create(null);
  const root = realPath(wt);
  for (const path of paths) {
    out[path] = null;
    if (root === null) continue;
    const full = resolve(root, path);
    const real = inside(root, full) ? realPath(full) : null;
    if (real !== null && inside(root, real)) out[path] = regularFileHead(real, bytes);
  }
  return out;
}
