// Part of factory/lib/core.mts: the text area (#578), whose public names text/index.mts lists.
// Why a build round exists (#652), read from the job's history, and the builder brief's "## This build round" section
// that tells the builder what to read first. Pure functions, no I/O. Callers import from core.mts, not from here.
import type { Job } from '../types.mts';
import { isPlain } from '../values.mts';

/**
 * Why the job is in build: the first build, a fix after a failed gate, after a failed review, after a human's feedback
 * or after the base moved, a rebuild against a changed spec after a return to design, or a continued build after the job
 * was held (a raised budget) with no new failure to fix.
 */
export type BuildRoundKind = 'first' | 'gate' | 'review' | 'feedback' | 'base' | 'redesign' | 'continued';

/** A build round as buildRound reads it: its kind, and the job-folder files that say what it must fix ([] for none). */
export interface BuildRound {
  readonly kind: BuildRoundKind;
  readonly read: readonly string[];
}

/** The fix kinds: the rounds that exist to fix what a gate, reviewer, person or base check sent back. */
const FIX_KINDS: readonly BuildRoundKind[] = ['gate', 'review', 'feedback', 'base'];

// The note `feedback` writes on the move it resumes (feedback.mts): `human feedback <n>`, the file being feedback-<n>.md.
const FEEDBACK_NOTE = /^human feedback (\d+)$/;

/**
 * Why the job's current build round exists, read from job.history: the stage the job came into build from, and the
 * note on that move. Gives null when the job is not in build.
 * Requires: job.history, when present, is the list `transition` writes, oldest first; job.round is the current round.
 * Ensures: kind is 'first' when no earlier visit to build is recorded and the move came from a planning stage or a
 * plan approval; 'gate', 'review' and 'base' when the move came from gate, review or approve; 'feedback' when it came
 * from needs-human with a `human feedback <n>` note; 'redesign' or 'continued' for any other move after an earlier visit.
 */
export function buildRound(job: Job): BuildRound | null {
  if (job.stage !== 'build') return null;
  const history = (Array.isArray(job.history) ? job.history : []).filter(isPlain);
  const round = typeof job.round === 'number' && Number.isInteger(job.round) && job.round > 0 ? job.round : 1;
  // The current visit starts at the last move into build from another stage.
  let start = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.stage === 'build' && history[i - 1]?.stage !== 'build') { start = i; break; }
  }
  if (start < 0) return { kind: 'first', read: [] };
  const from = history[start - 1]?.stage;
  const note = history[start]?.note;
  const built = history.slice(0, start).some((h) => h.stage === 'build');
  if (from === 'gate') return { kind: 'gate', read: [`gate-${round}.md`] };
  if (from === 'review') return { kind: 'review', read: [`review-${round - 1}-*.md`] };
  if (from === 'approve') return { kind: 'base', read: [`base-${round - 1}.md`] };
  const feedback = from === 'needs-human' && typeof note === 'string' ? FEEDBACK_NOTE.exec(note) : null;
  if (feedback) return { kind: 'feedback', read: [`feedback-${feedback[1]}.md`] };
  if (!built) return { kind: 'first', read: [] };
  return { kind: from === 'needs-human' ? 'continued' : 'redesign', read: [] };
}

/** Whether a build round exists to fix what was sent back. */
const isFixRound = (r: BuildRound): boolean => FIX_KINDS.includes(r.kind);

const KIND_TEXT: Readonly<Record<BuildRoundKind, string>> = {
  first: 'first build: nothing has been built on this branch for this job yet.',
  gate: 'fix after a failed gate.',
  review: 'fix after a failed review.',
  feedback: "fix after a human's feedback.",
  base: 'fix after the base branch moved and the combination failed.',
  redesign: 'rebuild against a changed spec (after a return to design or a new spec round): read the spec as round 1 does, and build on top of the code already on the branch.',
  continued: 'continued build: the job was held and resumed with no new failure to fix.',
};

/**
 * The builder brief's "## This build round" section (#652): the round's kind, and for every round but the first what
 * to read first and how little of the rest. Nothing when the job is not in build.
 */
export function buildRoundLines(job: Job): string[] {
  const r = buildRound(job);
  if (r === null) return [];
  const lines = ['## This build round', '', `**Round kind:** ${KIND_TEXT[r.kind]}`, ''];
  if (r.kind === 'first') return lines;
  if (isFixRound(r)) {
    const files = r.read.map((f) => `\`${f}\``).join(', ');
    const first = r.kind === 'review' ? `Read every ${files} that failed first` : `Read ${files} first`;
    lines.push(`${first}: it says what this round fixes. This is a fix round: from \`spec.md\`, read the Acceptance criteria section whole and only the other sections the failure names or that the lines you will change fall under; do not re-read \`design.md\` or files you are not changing.`, '');
  }
  const base = typeof job.baseRef === 'string' && job.baseRef !== '' ? job.baseRef : '<base>';
  lines.push(`The branch already has this job's commits: start from \`git diff --stat ${base}...HEAD\` and the newest \`build-<n>.md\`, then read only the files you will change, by part (the lines around the change) where a file is long.`, '');
  return lines;
}
