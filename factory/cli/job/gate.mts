// Part of the job program (factory/cli/job.mts): the gate command (#582).
import { existsSync } from 'node:fs';
import {
  BENCH_COMMAND,
  BENCH_MARKERS,
  decideGateBase,
  decideReworkScope,
  detectedSloppy,
  needsRegeneration,
  renderResolvedConflicts,
  withTrailers,
} from '../../lib/core.mts';
import {
  gitTry,
  saveJob,
} from '../../lib/env.mts';
import { isOneOf, isPlain } from '../../lib/core/values.mts';
import { fail } from './session.mts';
import { loadJob, worktreeOf } from './jobs.mts';
import { comment } from './host-text.mts';
import { blockJob, recordMistake, recordSloppy, requireStage, transition } from './transition.mts';
import { report } from './briefs.mts';
import { adoptAttribution, attributionFailed, readAttribution, runGate } from './gate-run.mts';
import { gateBaseConflict, gateBaseFacts, gateConflictFacts, gateFailed, refusedText, regenerateBench, resolveGateConflict, restoreGateWrites, stageZeroPaths } from './gate-base.mts';
import { recordPanel, reworkScopeFacts } from './gate-panel.mts';
import { applyReroute, rerouteComment } from './gate-reroute.mts';
import type { RenderedFile } from '../../lib/core/gate/index.mts';
import type { Args } from './args.mts';

/** Is `f` a resolved file as renderResolvedConflicts takes it? The gate's own resolution (classifyBaseConflict, completeRegeneration) made each one. */
const isRenderedFile = (f: unknown): f is RenderedFile => isPlain(f) && typeof f.path === 'string' && isOneOf(['text', 'regenerate', 'headline'], f.how);

export const gateCommand: (args: Args) => void = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'build', 'gate');
  if (job.worktree === null || !existsSync(job.worktree)) fail(`Worktree is missing: ${job.worktree}`);
  transition(job, 'gate');
  saveJob(job);
  adoptAttribution(job);
  const file = `gate-${job.round}.md`;
  // A base that moved since the build is merged first, unless a commit the job added fails the attribution check, so the checks and the reviewers see what will merge.
  const { target, facts } = gateBaseFacts(job);
  const unattributed = attributionFailed(readAttribution(job)).length;
  const merged = decideGateBase({ ...facts, unattributed }).next === 'merge';
  let resolved: RenderedFile[] | null = null;
  let regenerated = false;
  if (merged) {
    // diff3 markers carry the base section, so the classifier can tell a name one side removed from one the other added.
    const message = withTrailers(`Merge ${job.baseRef} into ${job.branch}`, job.id, 'gate');
    const m = gitTry(['-c', 'merge.conflictStyle=diff3', 'merge', '--no-ff', '-m', message, target], worktreeOf(job));
    if (!m.ok) {
      const conflicted = gateConflictFacts(worktreeOf(job));
      const paths = conflicted.map((f) => f.path);
      const d = decideGateBase({ ...facts, merge: 'conflict', conflicted, bench: stageZeroPaths(worktreeOf(job), BENCH_MARKERS) });
      if (d.next === 'build') return gateBaseConflict(job, file, target, m, { paths, tried: refusedText(d.refused ?? []) });
      // A merge that conflicts is either sent back (build) or resolved by the gate.
      if (d.next !== 'resolve') throw new Error(`The gate cannot go on from a conflicted merge with "${d.next}".`);
      regenerated = needsRegeneration(d.resolution.files);
      const list = d.resolution.files;
      // Without a regeneration every file is resolved as text (needsRegeneration).
      const done = regenerated ? regenerateBench(job, d.resolution) : { ok: true as const, writes: list.flatMap((f) => (f.how === 'text' ? [{ path: f.path, text: f.text }] : [])), stage: list.map((f) => f.path), files: list };
      const r = done.ok ? resolveGateConflict(job, target, done, message) : done;
      if (!r.ok) {
        if (regenerated) restoreGateWrites(worktreeOf(job));
        return gateBaseConflict(job, file, target, m, { paths, tried: r.why });
      }
      if (!done.ok) return undefined;
      const doneFiles: readonly unknown[] = done.files;
      resolved = doneFiles.filter(isRenderedFile);
    }
  }
  const how = regenerated
    ? `lists and generated files the factory resolves itself, so the gate resolved them, regenerating the bench files with \`node ${BENCH_COMMAND.script}\` on the merged code;`
    : 'lists the factory resolves itself, so the gate resolved them;';
  const intro = `The base moved: the factory merged ${job.baseRef} at ${target.slice(0, 7)} into the branch before the gate.\n\n${resolved ? `Its conflicts lay only in ${how} they are listed under "Base conflicts the gate resolved".\n\n` : ''}`;
  const sections = resolved ? [renderResolvedConflicts(resolved)] : [];
  const { pass, problems, record, specProblem, files, failure, runClaims, citations } = runGate(job, file, 'Gate', merged ? { intro, base: target, sections } : {});
  const recordOf = (f: RenderedFile) => (f.how === 'regenerate' ? { path: f.path, kind: f.kind, regenerated: true, conflicted: f.conflicted }
    : f.how === 'headline' ? { path: f.path, kind: f.kind, blocks: f.blocks.map(({ start, end }) => ({ start, end })), rewritten: f.rewritten.map((w) => w.line), headline: f.headline }
      : { path: f.path, kind: f.kind, blocks: f.blocks.map(({ start, end, resolved: names }) => ({ start, end, resolved: names })) });
  const resolvedRecord = resolved && { resolved: resolved.map(recordOf) };
  job.lastGate = merged ? { ...record, merged: { base: target, commit: record.head, ...resolvedRecord } } : record;
  recordSloppy(job, detectedSloppy('run-claims', { document: 'build-note', claims: runClaims }));
  recordSloppy(job, detectedSloppy('citations', { document: 'build-note', contradicted: citations }));
  if (pass) {
    const added = applyReroute(job, file, files);
    const names = added.reviewers.map((r) => r.name).join(', ');
    const lists = resolved?.filter((f) => f.how === 'text').length;
    const regen = resolved?.filter((f) => f.how !== 'text').map((f) => f.path).join(', ');
    const itself = !resolved ? ''
      : regenerated ? ` Resolved base conflicts itself: ${lists ? `${lists} import list(s); ` : ''}regenerated ${regen}.`
        : ` Resolved base conflicts in ${resolved.length} import list(s) itself.`;
    const rerouted = names ? ` Re-routed: added ${names}.` : '';
    if (added.redesign) {
      comment(job, rerouteComment(job, added));
      const back = added.redesign.surfaces.map((s) => s.name).join(', ');
      return report(job, `Gate PASSED, but the build touched ${back}, which the plan did not cover: sent back to design.${itself}${rerouted}`);
    }
    recordPanel(job, file, target);
    recordSloppy(job, detectedSloppy('rework-scope', decideReworkScope(reworkScopeFacts(job))), { oncePerRound: true });
    job.verdicts[job.round] = {};
    job.gateSignatures = [];
    transition(job, 'review');
    if (names) comment(job, rerouteComment(job, added));
    return report(job, `Gate PASSED.${itself}${rerouted}`);
  }
  if (specProblem) {
    // The builder cannot fix a missing spec, so this is not a gate failure: a person sends it back to the spec writer.
    recordMistake(job, 'spec', 'gate-spec', specProblem.message);
    blockJob(job, `${specProblem.message} Send it back: feedback ${job.id} "<guidance>" --to spec.`);
    return report(job, `Gate stopped: ${specProblem.rule}.`);
  }
  recordMistake(job, 'build', 'gate-failure', problems.map((p) => p.split('\n')[0]).join(' | '));
  recordSloppy(job, detectedSloppy('build-note', { problems: failure.evidence }));
  gateFailed(job, file, '', failure);
};
