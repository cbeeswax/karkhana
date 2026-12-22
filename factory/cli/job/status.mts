// Part of the job program (factory/cli/job.mts): the commands that read jobs: next, status, list, stats, pr-preview, note-check and brief (#582).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BRIEF_ROLES,
  budgetAmount,
  computeStats,
  contextReport,
  correctionStats,
  formatDuration,
  growthRules,
  growthStatus,
  inputTokenStats,
  jobBudget,
  lessonCarry,
  lessonsToPromote,
  promotionOf,
  renderAttribution,
  renderBrief,
  renderEvidence,
  reviewCommentStats,
  reviewerYield,
  splitTime,
  stageDurations,
  stalledJobs,
  validatePrDescription,
} from '../../lib/core.mts';
import {
  git,
  jobDir,
  jobFiles,
  loadLessons,
} from '../../lib/env.mts';
import { cfg, commands, fail, say } from './session.mts';
import { jobText, listJobs, listOf, loadJob, loadListed } from './jobs.mts';
import { hostText } from './host-text.mts';
import { nextHint, stepOf } from './next.mts';
import { prBody } from './records.mts';
import { LESSON_SET_FILE, briefLessons, lessonsForJob } from './lesson-sets.mts';
import { guidelineRoles, hasAtlasFile, hasNotesFile, hasProfileFile } from './context-files.mts';
import { earlierFor, scopeFor } from './spec-rounds.mts';
import { baseCharter } from './briefs.mts';
import { branchView, hasAttribution, noteEvidence, readAttribution } from './gate-run.mts';
import { spendLines, spendReport, usageLines } from './usage.mts';
import type { Args } from './args.mts';
import type { ListedJob } from './jobs.mts';

/** One job's `budget:` line for status: what it charged and its agent runs since its last grant, against its limits. */
function budgetLine(job: ListedJob) {
  const b = jobBudget(job, cfg);
  if (b.state === 'off') return null;
  const amount = (n: unknown): string => budgetAmount(n, b.unit).replace(' weighted tokens', '');
  const parts = [
    b.cap === null ? null : `${amount(b.windowSpent)} of ${amount(b.cap).replace('~', '')}${b.unit === 'tokens' ? ' weighted tokens' : ''}`,
    b.runs.cap === null ? null : `${b.runs.count} of ${b.runs.cap} agent runs`,
  ].filter(Boolean);
  return `budget: ${parts.join(', ')} (${b.state}${b.grants ? `, ${b.grants} grant${b.grants === 1 ? '' : 's'}` : ''})${b.problems.length ? `; ${b.problems.join(' ')}` : ''}`;
}

export const nextCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadListed(_[0]);
  if (flags.json === true) return say(JSON.stringify({ id: job.id, stage: job.stage, round: job.round, step: stepOf(job) }));
  say(`[${job.id}] stage=${job.stage} round=${job.round}\n${nextHint(job)}`);
};

export const statusCommand: (args: Args) => void = ({ _, flags }) => {
  if (_[0]) {
    const jobs = listJobs();
    const job = loadListed(_[0], jobs);
    if (flags.json) return say(JSON.stringify(job, null, 2));
    const d = stageDurations(job);
    const report = spendReport(jobs);
    say([
      `${job.id}: ${job.title}`,
      `stage=${job.stage} round=${job.round} risk=${job.risk || '?'} surfaces=${listOf(job.surfaces).join(',') || '-'} gateFailures=${job.gateFailures}`,
      job.url ? `issue: ${job.url}` : null,
      job.pr ? `pr:    ${job.pr.url}` : null,
      `time:  ${Object.entries(d).map(([s, ms]) => `${s} ${formatDuration(ms)}`).join(', ')}`,
      growthStatus(job, growthRules(cfg.growth)),
      budgetLine(job),
      ...usageLines(job),
      ...spendLines(Object.hasOwn(report.byJob, job.id) ? report.byJob[job.id] : null, report.rules),
      `files: ${jobFiles(job.id).join(', ')}`,
      nextHint(job),
    ].filter(Boolean).join('\n'));
    return;
  }
  const list = commands.list;
  if (!list) throw new TypeError('No command is named "list".');
  list({ _: [], flags });
};

export const listCommand: (args: Args) => void = ({ flags }) => {
  const jobs = listJobs();
  if (flags.json) return say(JSON.stringify(jobs, null, 2));
  if (!jobs.length) return say('No jobs yet.');
  const stalled = stalledJobs(jobs);
  for (const j of jobs) {
    const line = `${String(j.stage).padEnd(12)} ${j.id.padEnd(44)} risk=${(j.risk || '?').padEnd(6)} round=${j.round}${j.stage === 'needs-human' ? `  <- ${j.blockedReason}` : ''}`;
    const mark = Object.hasOwn(stalled, j.id) ? stalled[j.id] ?? null : null;
    say(mark ? `${line}  stalled? ${formatDuration(mark.inStageMs)} in ${mark.stage}, typical ${formatDuration(mark.typicalMs)}` : line);
  }
};

export const statsCommand: (args: Args) => void = ({ flags }) => {
  // Checked before anything is read, so a bad date fails fast whatever state the jobs are in.
  const split = flags.split === undefined ? null : splitTime(flags.split);
  if (flags.split !== undefined && split === null) fail('stats --split takes a date: YYYY-MM-DD, or a UTC time such as 2026-12-01T09:30:00Z.');
  const lessons = briefLessons(loadLessons());
  const promoted = lessonsToPromote(lessons, cfg).map((l) => {
    // lessonsToPromote gives only lessons that have a promotion.
    const p = promotionOf(l, cfg);
    return { id: l.id, seen: l.seen, text: l.text, state: p?.state, kind: p?.kind, issue: p?.issue };
  });
  const lessonsLanded = lessons.filter((l) => promotionOf(l, cfg)?.state === 'landed').length;
  const jobs = listJobs();
  // byJob is left out: it would repeat every job, and status <job> prints one job's verdict.
  const { byJob, ...overspend } = spendReport(jobs);
  say(JSON.stringify({ ...computeStats(jobs, cfg.pricing, growthRules(cfg.growth)), lessons: lessons.length, lessonsToPromote: promoted, lessonsLanded, overspend, inputTokens: inputTokenStats(jobs, split), context: contextReport(jobs), corrections: correctionStats(jobs), reviewerYield: reviewerYield(jobs), lessonCarry: lessonCarry(lessons, jobs.map((j) => ({ job: j.id, set: jobText(j, LESSON_SET_FILE) }))), reviewComments: reviewCommentStats(jobs) }, null, 2));
};

// Prints the pull request description exactly as it will be posted, for a human or an agent to check.
export const prPreviewCommand: (args: Args) => void = ({ _ }) => {
  const job = loadJob(_[0]);
  const file = join(jobDir(job.id), 'pr.md');
  if (!existsSync(file)) fail(`pr.md is missing from ${jobDir(job.id)}.`);
  const problems = validatePrDescription(readFileSync(file, 'utf8'));
  if (problems.length) fail(`pr.md is not in the required format:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  say(hostText(job, prBody(job)));
};

// The gate's build-note and commit attribution checks on the worktree's committed HEAD, through the gate's own helpers, for the builder to run
// before it hands back (L43). It reads only: no fetch, no base merge, no file or job state written.
export const noteCheckCommand: (args: Args) => void = ({ _ }) => {
  const job = loadJob(_[0]);
  const wt = job.worktree;
  if (!wt || !existsSync(wt)) fail(`Job ${job.id} has no worktree, so there is no build to check.`);
  const dirty = git(['status', '--porcelain'], wt) !== '';
  const head = git(['rev-parse', 'HEAD'], wt);
  const { note, evidence } = noteEvidence(job, branchView(job));
  say(`note-check ${job.id}: ${note} against ${job.baseRef}...HEAD (${head.slice(0, 7)})`);
  if (dirty) say('Uncommitted changes in the worktree. Commit everything, then run note-check again: the gate reads HEAD and fails a dirty worktree.');
  say(renderEvidence(evidence, job.round));
  const attribution = hasAttribution(job) ? readAttribution(job) : null;
  say(attribution ? renderAttribution(attribution) : 'Commit attribution: not checked, because this job has not been through the gate since the check was added. The next gate exempts the commits already on the branch.');
  const n = evidence.problems.length + (dirty ? 1 : 0) + (attribution && !attribution.pass ? 1 : 0);
  if (n) fail(`${note} has ${n} problem(s), listed above. Fix them, commit, and run note-check again.`);
  say(`No problems: ${note} passes the gate's build-note check.`);
};

export const briefCommand: (args: Args) => void = ({ _, flags }) => {
  const role = flags.role ?? null;
  if (role !== null && (typeof role !== 'string' || !BRIEF_ROLES.includes(role))) fail(`--role must be one of: ${BRIEF_ROLES.join(', ')}. Omit --role for the full brief.`);
  const job = loadJob(_[0]);
  const read = lessonsForJob(job);
  if (!read.ok) fail(read.problem);
  say(renderBrief(job, briefLessons(read.lessons), cfg, baseCharter(job), role, earlierFor(job), scopeFor(job), hasAtlasFile(job), hasNotesFile(job), hasProfileFile(job), guidelineRoles(job)));
};
