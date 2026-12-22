// Part of the job program (factory/cli/job.mts): the verdict command: recording a reviewer's verdict (#582).
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import {
  afterReviews,
  checkReview,
  citationBlobPaths,
  contradictedCitations,
  decideApprover,
  decideHostMerge,
  detectedSloppy,
  isCodeDecision,
  renderCodeDecision,
  reviewFindings,
  roundReviewers,
  unbackedRunClaims,
} from '../../lib/core.mts';
import {
  ROOT,
  gitRaw,
  jobDir,
  writeJobFile,
} from '../../lib/env.mts';
import { tail } from '../../lib/checks.mts';
import { dig, isOneOf } from '../../lib/core/values.mts';
import { cfg, codeHost, fail } from './session.mts';
import { loadJob, readJobText } from './jobs.mts';
import { isAncestor, touchedPaths } from './git.mts';
import { comment } from './host-text.mts';
import { blockJob, recordMistake, recordSloppy, refuseSloppy, requireStage, transition } from './transition.mts';
import { openPr } from './records.mts';
import { report } from './briefs.mts';
import { citedBlobs } from './gate-run.mts';
import { budgetSize, hostFacts, moveHead, pinRemote, remoteHead, waitFacts } from './host-merge.mts';
import type { Args } from './args.mts';
import type { JobRecord } from './jobs.mts';

export const verdictCommand: (args: Args) => void = ({ _, flags }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'review');
  const [, name, verdict] = _;
  if (name === undefined || !job.reviewers.some((r) => r.name === name)) fail(`"${name}" is not a reviewer on this job. Reviewers: ${job.reviewers.map((r) => r.name).join(', ')}`);
  const panel = roundReviewers(job);
  if (!panel.some((r) => r.name === name)) fail(`"${name}" is not on the round ${job.round} review panel. Reviewers this round: ${panel.map((r) => r.name).join(', ')}`);
  if (!isOneOf(['pass', 'fail'], verdict)) fail('Verdict must be pass or fail');
  const file = `review-${job.round}-${name}.md`;
  if (!existsSync(join(jobDir(job.id), file))) refuseSloppy(job, detectedSloppy('verdict', { missing: true, reviewer: name }), `${file} is missing from ${jobDir(job.id)}. The reviewer must write its findings there first.`);
  const text = readFileSync(join(jobDir(job.id), file), 'utf8');
  const refused = checkReview(text, verdict);
  if (refused.length) refuseSloppy(job, detectedSloppy('verdict', { reviewer: name, problems: refused }), `${file} cannot be recorded as ${verdict}:\n${refused.map((p) => `- ${p.message}`).join('\n')}\nRe-run the ${name} reviewer, or record the verdict its file states.`);
  // Only a reviewer's first accepted file in a round is judged: a repeated verdict would count the same file again.
  if (!Object.hasOwn(job.verdicts?.[job.round] ?? {}, name)) {
    // A claim that a run happened, with nothing behind it, is refused like an empty "What I checked" (lesson L117).
    const claims = unbackedRunClaims({ document: 'review', text, checks: job.lastGate?.checks ?? null });
    if (claims.length) refuseSloppy(job, detectedSloppy('run-claims', { document: 'review', reviewer: name, claims }), `${file} cannot be recorded: its "What I checked" says something ran with nothing to show it did:\n${claims.map((c) => `- line ${c.line} claims ${c.kind === 'tests' ? 'tests' : 'a command'} ran: give the count, the exit code or a printed line of your own run in the same item, or a fenced block of its output right after it`).join('\n')}\nRe-run the ${name} reviewer.`);
    const head = job.lastGate?.head;
    if (typeof head === 'string' && !job.lastGate?.conflict) {
      const tree = gitRaw(['ls-tree', '-r', '-z', '--full-tree', '--name-only', head]);
      const cited = { document: 'review', text, files: tree.ok ? tree.out.split('\0').filter(Boolean) : null };
      const contradicted = contradictedCitations({ ...cited, changed: touchedPaths(job), blobs: citedBlobs(head, citationBlobPaths(cited), ROOT) });
      recordSloppy(job, detectedSloppy('citations', { document: 'review', reviewer: name, contradicted }));
    }
  }
  job.verdicts[job.round] = { ...(job.verdicts[job.round] || {}), [name]: { verdict, at: new Date().toISOString(), summary: flags.summary === true ? '' : flags.summary || '', commit: job.lastGate?.head ?? null, ...(verdict === 'fail' ? { repeated: reviewFindings(text).filter((f) => f.repeats === true).map((f) => f.n) } : {}) } };

  if (verdict === 'fail') recordMistake(job, 'build', `review-fail:${name}`, flags.summary === true ? file : flags.summary || file);
  const result = afterReviews(job, cfg);
  if ('record' in result && result.record) job.reviewSignatures = [...(Array.isArray(job.reviewSignatures) ? job.reviewSignatures : []), result.record];
  if (!result.done) return report(job, `Recorded ${name}: ${verdict}. Waiting on: ${result.pending.join(', ')}.`);
  const summary = Object.entries(job.verdicts[job.round] ?? {}).map(([n, v]) => `${n} ${v.verdict}`).join(', ');
  if (result.stage === 'approve') {
    // A passing round ends the problem, as a passing gate does: a later failed round compares with nothing.
    job.reviewSignatures = [];
    clearCodeDecision(job);
    try { openPr(job); } catch (e) {
      // A push the remote refused may mean the branch moved during review: decide it like a moved head.
      const remote = dig(e, 'push') && job.pr ? remoteHead(job) : null;
      const d = remote !== null && !(remote && isAncestor(remote, String(job.lastGate?.head)) === true) ? pinRemote(job, remote) : null;
      if (d && d.next !== 'merge') return report(job, moveHead(job, d, false, `Push refused: ${tail(String(dig(e, 'detail')), 5)} `));
      blockJob(job, `All reviews passed but the pull request could not be opened: ${dig(e, 'message')}`, 'approval');
      return report(job, 'Could not open the pull request.');
    }
    delete job.hostCheck;
    let host = '';
    if (job.pr && codeHost.enabled) {
      const view = hostFacts(job);
      let h = decideHostMerge(view, job.lastGate?.head, 'approve', waitFacts(job, null), cfg);
      if (h.next === 'head-moved') {
        const d = pinRemote(job);
        if (d.next !== 'merge') return report(job, moveHead(job, d, false));
        h = { next: 'merge', note: "the host's view was stale" };
      }
      // A wait carries the host's rule and reason; a merge carries at most a note.
      const held = h.next === 'wait' || h.next === 'pending' ? h : null;
      const note = h.next === 'merge' ? h.note : undefined;
      job.hostCheck = { at: new Date().toISOString(), when: 'approve', next: h.next, rule: held?.rule ?? null, reason: held?.reason ?? null, nextStep: held?.nextStep ?? null, blockers: held?.blockers ?? [], note: note ?? null };
      host = held && h.next === 'wait' ? ` The host will refuse the merge: ${held.reason}`
        : h.next === 'pending' ? " The host's checks are still running; the merge will wait for them." : view === null ? ' The host could not be read.' : '';
    }
    transition(job, 'approve');
    comment(job, `round ${job.round} reviews all passed (${summary}).${job.pr ? ` Pull request: ${job.pr.url}` : ''}${host}`);
    const approver = decideApprover({ job, files: touchedPaths(job), size: budgetSize(job) }, cfg);
    if (approver.run) return report(job, 'All reviewers passed.');
    escalateByRules(job, approver.reasons);
    return report(job, 'All reviewers passed. Escalated to a human by the rules; the approver did not run.');
  }
  if (result.stage === 'needs-human' && result.stall) {
    recordSloppy(job, detectedSloppy('review-loop', { rules: result.stall.rules, failed: result.failed }));
    blockJob(job, result.reason);
    return report(job, 'Review FAILED the same way twice: not converging.');
  }
  if (result.stage === 'needs-human') {
    blockJob(job, result.reason);
    return report(job, 'Review rounds exhausted.');
  }
  comment(job, `round ${job.round} review: ${summary}. Sending back to the builder.`);
  job.round = result.round;
  transition(job, 'build', `rework after review: ${result.failed.join(', ')}`);
  report(job, `Review failed (${result.failed.join(', ')}). The builder must address review-${result.round - 1}-*.md.`);
};

/**
 * A rule already needs a human, so the approver does not run: write the factory's own decision.md, record the
 * approval as decided by code, and wait for a human. A decision.md that cannot be written is noted, not fatal: the
 * pull request is already pushed, and the outcome (a human) does not depend on the file.
 */
function escalateByRules(job: JobRecord, reasons: string[]): void {
  let note = '';
  try { writeJobFile(job, 'decision.md', renderCodeDecision(job, reasons)); } catch (e) { note = ` decision.md could not be written (${dig(e, 'code') || 'error'}).`; }
  job.approval = { decidedBy: 'code', recommendation: null, reason: '', escalations: reasons, round: job.round, at: new Date().toISOString() };
  blockJob(job, `Approval needed: ${reasons.join('. ')}. The approver did not run: the rules already need a human.${note}${job.pr ? ` Review ${job.pr.url}` : ''}`, 'approval');
}

/** Removes an earlier round's code-written decision.md and its record, so neither outlives the round that wrote them. */
function clearCodeDecision(job: JobRecord): void {
  const file = join(jobDir(job.id), 'decision.md');
  if (isCodeDecision(readJobText(file))) try { unlinkSync(file); } catch { /* the next verdict tries again */ }
  if (job.approval?.decidedBy === 'code') delete job.approval;
}
