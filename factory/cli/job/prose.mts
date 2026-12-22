// Part of the job program (factory/cli/job.mts): the prose command: module prose for the atlas (#323) (#582).
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  atlasHash,
  atlasModulePaths,
  atlasProseText,
  prosePathShown,
  removeAtlasProse,
  setAtlasProse,
} from '../../lib/core.mts';
import {
  PROSE_FILE,
  ROOT,
  errorCode,
  git,
  saveAtlasProse,
  withFileLock,
} from '../../lib/env.mts';
import { dig, lookup } from '../../lib/core/values.mts';
import { cfg, fail, say } from './session.mts';
import { loadJob } from './jobs.mts';
import { proseStore } from './context-files.mts';
import type { ProseChange, ProseRecord } from '../../lib/core/context/index.mts';
import type { Args } from './args.mts';

const PROSE_USAGE = `Usage: prose set <path> --purpose "<one line>" [--convention "<one line>"]... [--job <job>]
       prose remove <path>`;
// The flags each prose action takes; an action not listed here is not one.
const PROSE_FLAGS: Record<string, string[]> = { set: ['purpose', 'convention', 'job'], remove: [] };
const PROSE_NAME = 'factory/memory/atlas-prose.json';

/** The tracked atlas modules under `root` (`git ls-files -z`), or an Error naming `where` and git's exit status, never its stderr. */
function proseModules(root: string, where: string): string[] {
  let files: string[];
  try {
    files = git(['ls-files', '-z'], root).split('\0').filter(Boolean);
  } catch (e) {
    const status = dig(e, 'status');
    const why = typeof status === 'number' ? `git exited with ${status}` : errorCode(e);
    throw new Error(`Could not list the tracked files of ${where} (${why}); nothing was recorded.`);
  }
  return atlasModulePaths(files, cfg);
}

/** The atlasHash of the module at `path` under `root`, or an Error saying it is not a regular file or cannot be read. */
function proseStamp(root: string, path: string): string | null {
  const file = join(root, path);
  const shown = prosePathShown(path);
  let regular = false;
  try { regular = lstatSync(file).isFile(); } catch { /* missing or unreadable: not a regular file */ }
  if (!regular) throw new Error(`${shown} is not a regular file; nothing was recorded.`);
  try { return atlasHash(readFileSync(file)); } catch (e) { throw new Error(`${shown} cannot be read (${errorCode(e)}); nothing was recorded.`); }
}

/**
 * Reads the prose store, applies change(modules) (a core operation returning { modules, record }) and saves the
 * result, all under the store's lock. Every refusal is thrown, never passed to fail, whose exit would skip the lock's release.
 */
function changeProseStore(change: (modules: ProseRecord[]) => ProseChange): ProseRecord {
  return withFileLock(PROSE_FILE, 'prose', () => {
    const read = proseStore();
    if ('code' in read && read.code) throw new Error(`${PROSE_NAME} cannot be read (${read.code}). Nothing was changed.`);
    if ('problem' in read && read.problem) throw new Error(`${PROSE_NAME} cannot be read: ${read.problem}. Nothing was changed. Fix the file by hand, or restore it with git checkout ${PROSE_NAME}.`);
    // proseStore gives modules whenever it gives no code or problem.
    if (read.modules === null) throw new Error(`${PROSE_NAME} cannot be read. Nothing was changed.`);
    const result = change(read.modules);
    try { saveAtlasProse(atlasProseText(result.modules)); } catch (e) { throw new Error(`Could not write ${PROSE_NAME} (${errorCode(e)}); the store was not changed.`); }
    return result.record;
  });
}

/** `prose`: module prose, a purpose line and conventions for one atlas module, stamped with its file's hash (#323). Touches no job state. */
export const proseCommand: (args: Args) => void = ({ _, flags, repeated = [] }) => {
  const [action = '', ...words] = _;
  const allowed = lookup(PROSE_FLAGS, action);
  const [path] = words;
  if (!allowed || path === undefined || words.length !== 1) fail(PROSE_USAGE);
  const stray = repeated.find(([flag]) => !allowed.includes(flag));
  if (stray) fail(`prose ${action} does not take --${stray[0]}.`);
  const bare = repeated.find(([, value]) => value === true);
  if (bare) fail(`--${bare[0]} needs a value.`);
  const twice = ['purpose', 'job'].find((flag) => repeated.filter(([f]) => f === flag).length > 1);
  if (twice) fail(`--${twice} may be given once.`);
  if (action === 'remove') {
    changeProseStore((modules) => removeAtlasProse(modules, path));
    return say(`Removed the prose for ${path}. It stays in git history if ${PROSE_NAME} was committed with it.`);
  }
  if (flags.purpose === undefined) fail('prose set needs --purpose.');
  const job = flags.job === undefined ? null : loadJob(flags.job);
  if (job) {
    let folder = false;
    try { folder = typeof job.worktree === 'string' && job.worktree !== '' && lstatSync(job.worktree).isDirectory(); } catch { /* gone */ }
    if (!folder) fail(`Job ${job.id} has no worktree; run prose set without --job to describe the main checkout's file.`);
  }
  // The check above leaves only a job whose worktree is a folder.
  const root = job && typeof job.worktree === 'string' ? job.worktree : ROOT;
  const record = changeProseStore((modules) => {
    const modulePaths = proseModules(root, job ? `job ${job.id}'s worktree` : 'the main checkout');
    const sha256 = modulePaths.includes(path) ? proseStamp(root, path) : null;
    const conventions = repeated.filter(([flag]) => flag === 'convention').map(([, value]) => value);
    return setAtlasProse(modules, { path, sha256, purpose: flags.purpose, conventions, job: job?.id ?? null, modulePaths }, new Date().toISOString());
  });
  return say(`Recorded prose for ${path} (stamped ${String(record.sha256).slice(0, 12)}).`);
};
