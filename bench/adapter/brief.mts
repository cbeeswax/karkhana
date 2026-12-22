// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: what an agent is told to read (briefs, the spec scope, the job files, a reviewer's range).
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { Job } from '../../factory/lib/core/types.mts';
import type { SpecScope } from '../../factory/lib/core/grill/index.mts';
import {
  BRIEF_ROLES,
  decideReviewRanges,
  decideSpecScope,
  earlierGrillItems,
  jobAtlas,
  jobNotes,
  planJob,
  projectProfile,
  renderBrief,
  specSectionDiff,
} from '../../factory/lib/core.mts';
import { BENCH_CONFIG } from './config.mts';

/** The spec check's scope job.mjs passes to the brief, from `{ previous, current, designBefore, designNow }`; null for none. */
/** The texts a round-2 spec check's scope compares: the spec before and now, and the design before and now (null: none). */
export interface SpecTexts {
  previous: string;
  current: string;
  designBefore: string | null;
  designNow: string | null;
}

export function specScope(job: unknown, specTexts: SpecTexts | null, cfg: Config = BENCH_CONFIG): SpecScope | null {
  return specTexts === null ? null : decideSpecScope({ job, ...specTexts }, cfg);
}

/** How many sections the current spec has, as the spec check's scope counts them. */
export const specSectionCount = (previous: string, current: string): number => specSectionDiff(previous, current).sections;

/**
 * The brief an agent in `role` reads: its own role brief, or the full brief for the approver, which judges the whole job.
 * grillTexts: the earlier rounds' grill-<r>.md texts by round, read as job.mjs reads them for the brief; null lists none.
 * specTexts: the spec and design texts specScope reads; null gives no scope.
 * atlas: true when the job folder holds atlas.md, which adds the brief's "## Repo atlas" section.
 * notes: true when the job folder holds notes.md, which adds the brief's "## Research notes" section to the full brief and the NOTE_ROLES briefs.
 */
export function briefFor(job: Job, lessons: readonly unknown[], role: string, cfg: Config = BENCH_CONFIG, grillTexts: Readonly<Record<number, string>> | null = null, specTexts: SpecTexts | null = null, atlas = false, notes = false, profile = false): string {
  const earlier = grillTexts === null ? null : earlierGrillItems(job, grillTexts);
  const plan = planJob(job, cfg);
  return renderBrief({ ...job, plan }, lessons, cfg, [], BRIEF_ROLES.includes(role) ? role : null, earlier, specScope({ ...job, plan }, specTexts, cfg), atlas, notes, profile);
}

/** The profile.md a job reads (#470): from the files tracked at its base and the base's recent commit subjects. */
export function projectProfileFor(files: readonly { path: string; bytes: number }[], subjects: readonly string[], cfg: Config = BENCH_CONFIG): ReturnType<typeof projectProfile> {
  return projectProfile({ files, subjects }, cfg);
}

/** The atlas.md a job reads: the stored repo atlas checked against the worktree's `[{ path, sha256 }]`. */
export function jobAtlasFor(stored: unknown, current: readonly { path: string; sha256: string }[], cfg: Config = BENCH_CONFIG): ReturnType<typeof jobAtlas> {
  return jobAtlas(stored, current, cfg);
}

/** The notes.md a job reads: the research notes store ranked for the job's `{ text, now }`. jobNotes reads `cfg` as it finds it. */
export function jobNotesFor(notes: readonly unknown[], job: { text: string; now: string }, cfg: unknown = BENCH_CONFIG): ReturnType<typeof jobNotes> {
  return jobNotes(notes, job, cfg);
}

/** What a round-2 reviewer is told to read: the delta when it reviewed round 1 on a linear history, else the whole diff. */
export function reviewerReading({ wholeDiff, round2Delta }: { wholeDiff: string; round2Delta: string }): string {
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const ranges = decideReviewRanges({
    reviewers: ['code'], round: 2, gated: B, verdicts: { 1: { code: { verdict: 'fail', commit: A } } }, facts: { [A]: { ancestor: true, merges: 0 } },
  });
  return ranges.code?.rule === 'delta' ? round2Delta : wholeDiff;
}
