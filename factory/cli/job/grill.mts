// Part of the job program (factory/cli/job.mts): the grill command: recording the spec check (#582).
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  afterGrill,
  detectedSloppy,
  earlierGapAnswers,
  grillFormatProblems,
  missingBoundaryProbes,
  missingLessonRows,
  missingProbesBeyond,
  missingSectionsChecked,
  parseGrill,
  renderBuilderGaps,
  restatedSettledItems,
  specCheckRecord,
  unansweredToolProbes,
  waitingLessonsFor,
  waivedNote,
} from '../../lib/core.mts';
import {
  git,
  jobDir,
  writeJobFile,
} from '../../lib/env.mts';
import { dig, isOneOf, isWhole } from '../../lib/core/values.mts';
import { cfg, fail } from './session.mts';
import { jobText, loadJob } from './jobs.mts';
import { comment } from './host-text.mts';
import { blockJob, recordMistake, recordSloppy, refuseSloppy, requireStage, transition } from './transition.mts';
import { lessonsForJob } from './lesson-sets.mts';
import { readNoteStore } from './context-files.mts';
import { acceptRecommendations, earlierFor } from './spec-rounds.mts';
import { report } from './briefs.mts';
import { callerSources, specAccepted, writeProbes } from './spec.mts';
import type { RestatedItem } from '../../lib/core/grill/index.mts';
import type { Args } from './args.mts';
import type { JobRecord } from './jobs.mts';

/**
 * The items of this round's spec check file that restate one an earlier settled round closed: grill-<r>.md and
 * spec-<r>.md of each settled round below job.specRound, read here, compared by restatedSettledItems. Never throws.
 */
function settledFor(job: JobRecord, text: unknown, spec: unknown, open: unknown): RestatedItem[] {
  const earlier: Record<number, string | false | null> = {};
  const specs: Record<number, string | false | null> = {};
  for (const record of Array.isArray(job.settledSpecRounds) ? job.settledSpecRounds : []) {
    const r = dig(record, 'round');
    if (!isWhole(r) || !Number.isSafeInteger(r) || r < 1 || r >= job.specRound || Object.hasOwn(earlier, r)) continue;
    earlier[r] = jobText(job, `grill-${r}.md`);
    specs[r] = jobText(job, `spec-${r}.md`);
  }
  return restatedSettledItems({ round: job.specRound, text, settled: job.settledSpecRounds, earlier, specs, spec, open });
}

export const grillCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'grill');
  if (!isOneOf(['clear', 'revise', 'ask'], flags.result)) fail('--result must be clear, revise or ask');
  const file = 'grill-' + job.specRound + '.md';
  if (!existsSync(join(jobDir(job.id), file))) refuseSloppy(job, detectedSloppy('grill', { missing: true, specRound: job.specRound }), file + ' is missing from ' + jobDir(job.id) + '. The spec check agent must write it.');
  if (!existsSync(join(jobDir(job.id), 'spec.md'))) fail('spec.md is missing from ' + jobDir(job.id) + '. The spec check has nothing to check.');
  const text = readFileSync(join(jobDir(job.id), file), 'utf8');
  const spec = readFileSync(join(jobDir(job.id), 'spec.md'), 'utf8');
  const grill = parseGrill(text);
  // A job with a lesson set is checked against it, never the live memory, and a set that cannot be read fails. A job without one reads the live memory: a parse error throws here, and a value that is not a list fails.
  const read = lessonsForJob(job);
  if (!read.ok) fail(read.problem);
  const { lessons } = read;
  if (!Array.isArray(lessons)) fail('factory/memory/lessons.json is not a list of lessons, so the lessons waiting for a check cannot be read.');
  const waiting = waitingLessonsFor(job, lessons, cfg).map(({ id, text: lessonText }) => ({ id, text: lessonText }));
  const lessonRows = missingLessonRows({ text, file, result: flags.result, waiting });
  const beyond = missingProbesBeyond({ spec, text, file }, cfg);
  // A clear file's sections are never read; a revise or ask file the factory cannot read goes back to the agent now.
  const format = flags.result === 'clear' ? [] : grillFormatProblems(grill);
  const rewrite = format.length ? [`${file} is not in the format the factory reads (see "Output" in .claude/agents/factory-grill.md). Rewrite it; it has:`, ...format.map((p) => `- ${p}`)] : [];
  // Every earlier item the brief lists needs its row, for clear too, so no round leaves one unanswered.
  const earlierGaps = earlierGapAnswers({ text, file, result: flags.result, earlier: earlierFor(job) });
  const sectionsChecked = missingSectionsChecked({ text, file });
  // A Tool probes row that says no answer goes to a person, or the file names the note or source that answers it (#508).
  let noteIds = null;
  try { noteIds = readNoteStore().map((n) => n.id); } catch { /* an unreadable store: any note id counts */ }
  const toolProbes = unansweredToolProbes({ spec, text, file, noteIds });
  // A waiting lesson, an earlier item and the Sections checked table need their rows for clear too: a clear spec check
  // that skipped one is the recurrence this stops.
  if (beyond.length || lessonRows.length || earlierGaps.problems.length || sectionsChecked.length || toolProbes.length || format.length) {
    const message = [...beyond, ...lessonRows, ...earlierGaps.problems, ...sectionsChecked, ...toolProbes].map((p) => p.message).concat(rewrite).join('\n');
    refuseSloppy(job, detectedSloppy('grill', { beyond, lessonRows, earlierGaps: earlierGaps.problems, format, sectionsChecked, toolProbes }), message);
  }
  // The spec as this round checked it: the same text the stall brake hashes below, written before any state changes.
  writeJobFile(job, 'spec-' + job.specRound + '.md', spec);
  // design.md as this round checked it, so the next round can tell whether it changed.
  const design = jobText(job, 'design.md');
  if (typeof design === 'string') {
    try {
      writeFileSync(join(jobDir(job.id), `design-${job.specRound}.md`), design);
    } catch {
      // The next round names design-<n>.md as missing or unreadable and reads the whole spec.
    }
  }
  // An item an earlier settled round closed, raised again: counted only, so the outcome below is what it would be without it.
  if (flags.result !== 'clear') recordSloppy(job, detectedSloppy('settled-items', { hits: settledFor(job, text, spec, earlierGaps.open) }));
  // Backstop: spec.md edited after spec-done no longer passes its Boundary probes.
  const probes = missingBoundaryProbes(spec, cfg, callerSources(job));
  // Committed paths, so a recommendation naming a protected file without its folder still holds.
  const files = job.worktree && existsSync(job.worktree) ? git(['ls-files', '-z'], job.worktree).split('\0').filter(Boolean) : null;
  const next = afterGrill(job, flags.result, cfg, grill, probes.problems, files, spec, earlierGaps.open);
  // builder-gaps.md belongs to the round that wrote it: every later spec check writes it again or leaves none.
  rmSync(join(jobDir(job.id), 'builder-gaps.md'), { force: true });
  // What this accepted round raised, kept whatever the outcome below: nothing clears it, so stats can count gaps per round.
  const checked = specCheckRecord({ round: job.specRound, result: flags.result, grill, open: earlierGaps.open, at: new Date().toISOString() });
  if (checked) job.specCheckRounds = [...(Array.isArray(job.specCheckRounds) ? job.specCheckRounds : []), checked];
  if (next.record) job.specSignatures = [...(Array.isArray(job.specSignatures) ? job.specSignatures : []), next.record];
  const probeFile = flags.result === 'clear' && probes.problems.length ? writeProbes(job, [{ title: 'Boundary probes', ...probes }]) : null;
  if (flags.result !== 'clear') recordMistake(job, 'spec', flags.result === 'ask' ? 'spec-open-question' : 'spec-gap', flags.summary === true ? file : flags.summary || file);
  if (next.stall) {
    recordSloppy(job, detectedSloppy('spec-loop', { rules: next.stall.rules, specRound: job.specRound }));
    const tail = probeFile ? ` Fix spec.md as ${probeFile} lists, then approve or give feedback.` : ` Answer the questions in ${file}, approve to accept its recommended answers, or give feedback.`;
    blockJob(job, next.stall.reason + tail, 'answers');
    return report(job, `Spec check found the same problems again: not converging. See ${probeFile || file}.`);
  }
  if (next.autoAnswered) {
    const n = acceptRecommendations(job, 'factory', next.waived);
    const note = waivedNote(next.waived, file, 'feedback-' + n + '.md');
    comment(job, "accepted the spec check's recommended answers in " + file + ' itself; no item needed a human. Plan review and approval still apply.' + note.comment);
    return report(job, "The factory accepted the spec check's recommended answers (no item needed a human). The spec writer will fold them in from feedback-" + n + '.md.' + note.report);
  }
  if (next.builderGaps) {
    writeJobFile(job, 'builder-gaps.md', renderBuilderGaps(grill, job.specRound));
    comment(job, 'the spec check found only gaps the builder can close while building, so the job goes on without another spec round. They are in builder-gaps.md in the job folder.');
    return specAccepted(job, 'Spec check found only gaps the builder can close: see builder-gaps.md. No further spec round.');
  }
  const see = probeFile || file;
  if (next.stage === 'spec') {
    job.specRound = next.specRound ?? job.specRound;
    transition(job, 'spec', 'spec has gaps: see ' + see);
    return report(job, 'The spec has gaps the spec writer can close. It must address ' + see + '.');
  }
  if (probeFile) {
    blockJob(job, `The spec's Boundary probes still fail after ${job.specRound} attempts. Fix spec.md as ${probeFile} lists, then approve or give feedback.`, 'answers');
    comment(job, `the spec's Boundary probes section still has problems (lesson L10). See ${probeFile} in the job folder.`);
    return report(job, `The spec's Boundary probes still fail. See ${probeFile}.`);
  }
  if (next.waitingFor === 'answers') {
    const lead = next.exhausted ? 'The spec still has gaps after ' + job.specRound + ' attempts.' : 'The spec has open questions only a person can answer.';
    blockJob(job, lead + ' Answer the questions in ' + file + ', or approve to accept its recommended answers.', 'answers');
    const why = '\nThe factory did not answer them itself because:\n' + (next.held ?? []).map((h) => '- ' + h).join('\n');
    comment(job, 'the spec has open questions for a human. See ' + file + ' in the job folder.' + why);
    return report(job, 'Spec check found questions for a human.' + why);
  }
  specAccepted(job, 'Spec check passed.');
};
