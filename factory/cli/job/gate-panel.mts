// Part of the job program (factory/cli/job.mts): the gate's review panel and the facts it reads (#582).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SHA,
  decidePanel,
  decideReviewRanges,
  lastReviewed,
  reviewRange,
} from '../../lib/core.mts';
import {
  gitRaw,
  gitTry,
  jobDir,
  writeJobFile,
} from '../../lib/env.mts';
import { dig, isPlain } from '../../lib/core/values.mts';
import { cfg } from './session.mts';
import { worktreeOf } from './jobs.mts';
import { isAncestor } from './git.mts';
import type { JobRecord } from './jobs.mts';

/**
 * What the builder changed in a reopened round: the diff from the reviewed head merged with `target` (conflict
 * markers left in) to HEAD. Read untrimmed, so leading blank lines keep their line numbers. Null on any git failure.
 * A conflicted path whose text cannot be read is left out of `texts`, which brings back the full panel.
 */
function resolutionFacts(job: JobRecord, target: string) {
  const reviewed = dig(job.reopened, 'reviewedHead');
  if (!reviewed || typeof reviewed !== 'string') return null;
  const run = (args: string[], codes: (number | null)[] = [0]): string => {
    const r = gitRaw(args, worktreeOf(job));
    if (!codes.includes(r.code)) throw new Error(r.err);
    return r.out;
  };
  try {
    run(['merge-base', '--is-ancestor', reviewed, 'HEAD']);
    const [tree = '', ...rest] = run(['merge-tree', '--write-tree', '--name-only', '-z', reviewed, target], [0, 1]).split('\0');
    const end = rest.indexOf('') < 0 ? rest.length : rest.indexOf('');
    const conflicted = [...new Set(rest.slice(0, end))];
    // Messages follow: <number of paths>, the paths, a stable conflict type, the message text.
    const wholeFile: string[] = [];
    for (let i = end + 1; i < rest.length && rest[i];) {
      const n = Number(rest[i]);
      const paths = rest.slice(i + 1, i + 1 + n);
      if (['CONFLICT (binary)', 'CONFLICT (modify/delete)'].includes(String(rest[i + 1 + n]))) wholeFile.push(...paths);
      i += n + 3;
    }
    const diff = ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-renames'];
    const texts: Record<string, string> = Object.create(null);
    for (const path of conflicted) {
      const blob = gitRaw(['cat-file', 'blob', `${tree}:${path}`], worktreeOf(job));
      if (blob.ok) texts[path] = blob.out;
    }
    return {
      conflicted,
      files: run([...diff, '--name-only', '-z', tree, 'HEAD']).split('\0').filter(Boolean),
      diff: run([...diff, '-U0', '--src-prefix=a/', '--dst-prefix=b/', '--diff-algorithm=myers', tree, 'HEAD']),
      texts,
      wholeFile,
    };
  } catch {
    return null;
  }
}

/** The git facts decideReviewRanges reads for each reviewer's last reviewed commit. A failed git call gives null, never a throw. */
function rangeFacts(last: Record<string, unknown>, gated: unknown): Record<string, { ancestor: boolean | null; merges: number | null }> {
  const facts: Record<string, { ancestor: boolean | null; merges: number | null }> = Object.create(null);
  if (typeof gated !== 'string' || !SHA.test(gated)) return facts;
  for (const seen of Object.values(last)) {
    const c = dig(seen, 'commit');
    if (typeof c !== 'string' || !SHA.test(c) || c === gated || Object.hasOwn(facts, c)) continue;
    const m = gitTry(['rev-list', '--merges', '--count', `${c}..${gated}`]);
    facts[c] = { ancestor: isAncestor(c, gated), merges: m.ok && /^\d+$/.test(m.out) ? Number(m.out) : null };
  }
  return facts;
}

/**
 * The facts decideReworkScope reads for round job.round: the last round's verdicts, the gated commit, and, when that
 * round failed at a readable commit, the failed reviewers' review files, the tree at the failed commit, the paths the
 * branch's own first-parent, non-merge commits changed since then (both rename sides) and their ancestry. Never throws.
 */
export function reworkScopeFacts(job: JobRecord) {
  const previous = job.verdicts?.[job.round - 1];
  const head = job.lastGate?.head ?? null;
  const failed = previous && typeof previous === 'object' ? Object.keys(previous).filter((name) => previous[name]?.verdict === 'fail') : [];
  const commit = failed.length ? dig(previous, String(failed[0]), 'commit') : null;
  if (typeof commit !== 'string' || !SHA.test(commit) || typeof head !== 'string' || !SHA.test(head)) return { previous, head };
  const read = (name: string): string | null => { try { return readFileSync(join(jobDir(job.id), `review-${job.round - 1}-${name}.md`), 'utf8'); } catch { return null; } };
  const paths = (args: string[]): string[] | null => { const r = gitRaw(args); return r.ok ? r.out.split('\0').filter(Boolean) : null; };
  return {
    previous,
    head,
    texts: Object.fromEntries(failed.map((name) => [name, read(name)])),
    files: paths(['ls-tree', '-r', '-z', '--full-tree', '--name-only', commit]),
    changed: paths(['log', '--no-color', '--no-show-signature', '--first-parent', '--no-merges', '--no-renames', '--name-only', '-z', '--format=', `${commit}..${head}`]),
    ancestor: isAncestor(commit, head),
  };
}

/** Decides who reviews this round and what each reads, records both, and says so at the end of the gate file the approver reads. */
export function recordPanel(job: JobRecord, file: string, target: string): void {
  const resolution = dig(job.reopened, 'round') === job.round ? resolutionFacts(job, target) : null;
  const panel = decidePanel({ reopened: isPlain(job.reopened) ? job.reopened : undefined, previous: job.verdicts[job.round - 1] || {}, resolution }, job, cfg);
  const gated = job.lastGate?.head;
  const last = lastReviewed(job.verdicts, panel.reviewers, job.round);
  const ranges = decideReviewRanges({ reviewers: panel.reviewers, verdicts: job.verdicts, round: job.round, gated, facts: rangeFacts(last, gated) });
  const panels: Record<string, unknown> = isPlain(job.panels) ? job.panels : {};
  job.panels = panels;
  panels[String(job.round)] = { ...panel, ranges };
  const rangeLine = (name: string): string => {
    const range = reviewRange(ranges, name);
    return `Range for ${name}: ${range ? `${range} (delta since round ${last[name]?.round})` : `whole diff, ${job.baseRef}...HEAD (${ranges[name]?.rule})`}.`;
  };
  const text = readFileSync(join(jobDir(job.id), file), 'utf8').trimEnd();
  writeJobFile(job, file, `${text}\n\n## Review panel\n\nRule: ${panel.rule}. Reviewers: ${panel.reviewers.join(', ')}. Reason: ${panel.reason}.\nBeyond the conflict: ${panel.beyond.join(', ') || 'none'}.\n${panel.reviewers.map(rangeLine).join('\n')}`);
}
