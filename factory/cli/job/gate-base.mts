// Part of the job program (factory/cli/job.mts): the gate's base merge and its conflicts, and a gate failure (#582).
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BENCH_COMMAND,
  BENCH_OUTPUTS,
  benchFailure,
  completeRegeneration,
  decideGateFailure,
  detectedSloppy,
  failureSignature,
  renderStall,
} from '../../lib/core.mts';
import {
  git,
  gitRaw,
  gitTry,
  writeJobFile,
} from '../../lib/env.mts';
import { tail } from '../../lib/checks.mts';
import { dig } from '../../lib/core/values.mts';
import { cfg } from './session.mts';
import { worktreeOf } from './jobs.mts';
import { hasOrigin } from './git.mts';
import { blockJob, recordSloppy, transition } from './transition.mts';
import { report } from './briefs.mts';
import type { ConflictClassification, FileRecord, RefusedFile } from '../../lib/core/gate/index.mts';
import type { JobRecord } from './jobs.mts';

/** What the gate needs to know about the base before its checks. An odd git error throws, and the job stays in gate. */
export function gateBaseFacts(job: JobRecord) {
  const wt = worktreeOf(job);
  if (hasOrigin()) gitTry(['fetch', 'origin', job.base]);
  const target = git(['rev-parse', '--verify', `${job.baseRef}^{commit}`], wt);
  const contained = gitTry(['merge-base', '--is-ancestor', target, 'HEAD'], wt);
  if (contained.code !== 0 && contained.code !== 1) throw new Error(`git merge-base failed: ${contained.err}`);
  const dirty = Boolean(git(['status', '--porcelain'], wt));
  const ahead = Number(gitTry(['rev-list', '--count', `${job.baseRef}..HEAD`], wt).out || 0);
  return { target, facts: { baseInHead: contained.code === 0, dirty, ahead, merge: null } };
}

/** One more gate failure: back to the builder, or to a human when it repeats the last one or the brake is reached. */
export function gateFailed(job: JobRecord, file: string, note = '', facts: unknown = {}) {
  job.gateFailures += 1;
  const { signature, parts } = failureSignature(facts);
  const previous = Array.isArray(job.gateSignatures) ? job.gateSignatures : [];
  const d = decideGateFailure({ failures: job.gateFailures, previous, signature }, cfg);
  job.gateSignatures = [...previous, signature];
  if (d.rule === 'stall') {
    recordSloppy(job, detectedSloppy('gate', d));
    blockJob(job, renderStall(parts, file));
    return report(job, 'Gate FAILED the same way twice: not converging.');
  }
  if (d.rule === 'cap') {
    blockJob(job, `The gate has failed ${job.gateFailures} times. See ${file}.`);
    return report(job, 'Gate FAILED too many times.');
  }
  transition(job, 'build', `gate failed (${job.gateFailures})${note}`);
  report(job, `Gate FAILED. The builder must read ${file} and fix it.`);
}

const READABLE_MODES = ['100644', '100755'];

/** A worktree file's text: null unless it is a regular file (a symlink is never followed) of valid UTF-8. Never throws. */
function readWorktreeText(wt: string, path: string): string | null {
  try {
    return lstatSync(join(wt, path)).isFile() ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(join(wt, path))) : null;
  } catch {
    return null; // unreadable or not UTF-8: the caller refuses the file
  }
}

/**
 * The conflict facts classifyBaseConflict reads, one per conflicted path in git's order: its stages' modes, and its
 * text only when both sides are regular files on disk (a symlink's target is never opened). Never throws.
 */
export function gateConflictFacts(wt: string): { path: string; stages: Record<string, string>; text: string | null }[] {
  const listed = gitRaw(['ls-files', '-u', '-z'], wt);
  if (!listed.ok) return [];
  const stages = new Map<string, Record<string, string>>();
  for (const record of listed.out.split('\0').filter(Boolean)) {
    const m = /^(\d{6}) ([0-9a-f]{40,64}) ([1-3])\t(.+)$/.exec(record);
    if (!m) return [];
    const [, mode = '', , stage = '', path = ''] = m;
    let held = stages.get(path);
    if (!held) { held = {}; stages.set(path, held); }
    held[stage] = mode;
  }
  return [...stages].map(([path, s]) => ({ path, stages: s, text: READABLE_MODES.includes(String(s['2'])) && READABLE_MODES.includes(String(s['3'])) ? readWorktreeText(wt, path) : null }));
}

/** Which of `paths` the in-progress merge's index holds at stage 0, merged cleanly. [] on any git failure. */
export function stageZeroPaths(wt: string, paths: readonly string[]): string[] {
  const listed = gitRaw(['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...paths], wt);
  if (!listed.ok) return [];
  return listed.out.split('\0').flatMap((record) => /^\d{6} [0-9a-f]{40,64} 0\t(.+)$/s.exec(record)?.[1] ?? []);
}

/**
 * Regenerates the bench on the merged tree for a resolution that needs it: writes the resolved import lists, takes
 * the base's side of each conflicted bench file (the bench parses scorecard.json before anything else), runs
 * BENCH_COMMAND once, and completes the resolution from what it wrote (completeRegeneration).
 * Returns { ok: true, writes, stage, files } or { ok: false, why }; never throws, and never cleans up.
 */
export function regenerateBench(job: JobRecord, resolution: ConflictClassification): { ok: true; headline: string; writes: { path: string; text: string }[]; stage: string[]; files: FileRecord[] } | { ok: false; why: string } {
  const wt = worktreeOf(job);
  const fails = (why: string): { ok: false; why: string } => ({ ok: false, why });
  try {
    for (const f of resolution.files) if (f.how === 'text') writeFileSync(join(wt, f.path), f.text);
  } catch {
    return fails('writing the resolved files failed');
  }
  const scorecards = resolution.files.filter((f) => f.kind === 'bench-scorecard').map((f) => f.path);
  if (scorecards.length && !gitTry(['--literal-pathspecs', 'checkout', '--theirs', '--', ...scorecards], wt).ok) return fails('taking the base side of the bench files failed');
  try {
    execFileSync(process.execPath, [BENCH_COMMAND.script], { cwd: wt, timeout: BENCH_COMMAND.timeoutMs, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  } catch (e) {
    return fails(benchFailure(e));
  }
  // What the bench changed: the worktree against the index (unmerged paths included), and new untracked files.
  const [diffed, untracked] = [['diff', '--name-only', '-z'], ['ls-files', '--others', '--exclude-standard', '-z']].map((args) => gitRaw(args, wt))
    .map((r) => (r.ok ? r.out.split('\0').filter(Boolean) : null));
  const done = completeRegeneration(resolution, {
    scorecard: readWorktreeText(wt, 'bench/SCORECARD.md'),
    readme: readWorktreeText(wt, 'README.md'),
    outputs: BENCH_OUTPUTS.filter((p) => readWorktreeText(wt, p) !== null),
    changed: diffed && untracked && [...new Set([...diffed, ...untracked])],
  });
  return done.ok ? done : fails(done.reason);
}

/**
 * Before a failed regeneration's merge is aborted: puts back, from the index, the files the gate may have rewritten
 * that git had merged cleanly, which `git merge --abort` would otherwise refuse or leave dirty. Never throws.
 */
export function restoreGateWrites(wt: string): void {
  const clean = stageZeroPaths(wt, [...BENCH_OUTPUTS, 'README.md']);
  if (clean.length) gitTry(['--literal-pathspecs', 'checkout', '--', ...clean], wt);
}

/**
 * Writes the resolution of an in-progress merge of `target` (`writes`), stages `stage` and commits the merge with
 * `message`. Returns { ok: true }, or { ok: false, why } for the gate file; never throws, and never cleans up.
 */
export function resolveGateConflict(job: JobRecord, target: string, { writes, stage }: { writes: readonly { path: string; text: string }[]; stage: readonly string[] }, message: string): { ok: true } | { ok: false; why: string } {
  const wt = worktreeOf(job);
  const fails = (why: string): { ok: false; why: string } => ({ ok: false, why });
  try {
    try {
      for (const w of writes) writeFileSync(join(wt, w.path), w.text);
    } catch {
      return fails('writing the resolved files failed');
    }
    // Without --literal-pathspecs, a path holding * ? [ or starting with :( could stage other files.
    if (!gitTry(['--literal-pathspecs', 'add', '--', ...stage], wt).ok) return fails('git add failed');
    if (gitTry(['diff', '--name-only', '--diff-filter=U'], wt).out) return fails('the merge still has unresolved paths');
    if (gitTry(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], wt).out !== target) return fails('the merge being resolved is not the base the gate merged');
    if (!gitTry(['commit', '-q', '-m', message], wt).ok) return fails('git commit failed');
    if (gitTry(['rev-parse', 'HEAD^2'], wt).out !== target) return fails('the commit is not a merge of the base');
    return { ok: true };
  } catch (e) {
    return fails(`resolving it failed (${dig(e, 'code') || 'error'})`);
  }
}

/** The files the classifier refused, for the gate file: the first ten with their reasons. */
export function refusedText(refused: readonly RefusedFile[]): string {
  if (!refused.length) return 'git listed no conflicted file';
  const shown = refused.slice(0, 10).map((r) => `\`${r.path}\` (${r.reason})`).join('; ');
  return refused.length > 10 ? `${shown}; and ${refused.length - 10} more` : shown;
}

/**
 * The base conflicts with the branch: undo the merge and send it back. Nobody erred, so no mistake is recorded.
 * `paths` are the conflicted paths read before any resolving; `tried` says why the gate did not resolve them itself.
 */
export function gateBaseConflict(job: JobRecord, file: string, target: string, m: { out: string; err: string }, { paths, tried }: { paths?: readonly string[] | null; tried?: string | null } = {}): void {
  const wt = worktreeOf(job);
  const conflicted = Array.isArray(paths) && paths.length ? paths : gitTry(['diff', '--name-only', '--diff-filter=U', '-z'], wt).out.split('\0').filter(Boolean);
  gitTry(['merge', '--abort'], wt); // fails harmlessly when git refused to start the merge
  const left = git(['status', '--porcelain'], wt);
  if (left) {
    // Never reset someone's worktree: a person decides what to keep.
    blockJob(job, `Merging ${job.baseRef} at the gate failed, and aborting it left the worktree dirty:\n${left}`);
    return report(job, 'Gate merge could not be undone.');
  }
  const short = target.slice(0, 7);
  const files = conflicted.length ? `: ${conflicted.map((p) => `\`${p}\``).join(', ')}` : ' (git named no conflicted file; see its output below)';
  writeJobFile(job, file, `# Gate, round ${job.round}: FAIL\n\nThe base moved: ${job.baseRef} is at ${short}, which the branch did not contain, and merging it into the branch conflicts. No other check ran.\n\nChecked against ${job.baseRef} at ${short}.\n\n## Must fix\n\n- Merge ${job.baseRef} into the branch and resolve the conflicts${files}. Then commit, so the gate checks the merged result.${tried ? `\n\nThe gate did not resolve it itself: ${tried}.` : ''}\n\n### Output of \`git merge\`\n\n\`\`\`\n${tail(`${m.out}\n${m.err}`.trim())}\n\`\`\``);
  job.lastGate = { round: job.round, base: target, head: git(['rev-parse', 'HEAD'], wt), stats: { files: 0, added: 0, removed: 0 }, none: false, checks: [], skipped: [], conflict: true };
  return gateFailed(job, file, ': the base conflicts', { conflict: { base: target, files: conflicted } });
}
