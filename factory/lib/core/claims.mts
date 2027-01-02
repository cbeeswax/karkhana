// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// The claims table (#530 part 1): every kind of claim a stage's agent can make to the factory, and what the factory
// does about it. A claim code does not verify is taken on trust, and the table says so: the count of those is the
// number to drive down. Data only; the tests hold it to the agents' RESULT lines and to the checks it names.

/**
 * What the factory does with a claim:
 * `checked`: code verifies it against something the agent cannot simply assert (it runs the tests, reads the diff).
 * `counted`: code looks for a contradiction and records one as sloppy work, but refuses nothing.
 * `shape`: code checks the claim is well formed or agrees with the agent's own file, not that it is true.
 * `overridden`: the agent's value is advice; code decides, and can only make the outcome stricter.
 * `trusted`: nothing checks it.
 */
export type ClaimStatus = 'checked' | 'counted' | 'shape' | 'overridden' | 'trusted';

/** One kind of claim. */
export interface Claim {
  id: string;
  /** The agent that makes it, by its file name without `factory-`; `reviewer` is every reviewer, `any` every agent. */
  agent: string;
  /** The RESULT token or field that carries it (`built`, `risk`), or null when a file carries it. */
  result: string | null;
  /** Where it is written: the RESULT line, or a job file and its section. */
  carried: string;
  claim: string;
  status: ClaimStatus;
  /** The public functions of core.mts that check it, shape it or decide over it, or that act on a trusted claim. */
  by: readonly string[];
  /** For a claim that is not fully checked: what acts on it, or what the check leaves out. */
  gap: string | null;
}

export const CLAIM_STATUSES: readonly ClaimStatus[] = ['checked', 'counted', 'shape', 'overridden', 'trusted'];

const row = (id: string, agent: string, result: string | null, carried: string, claim: string, status: ClaimStatus, by: readonly string[], gap: string | null = null): Claim =>
  Object.freeze({ id, agent, result, carried, claim, status, by: Object.freeze([...by]), gap });

export const CLAIMS: readonly Claim[] = Object.freeze([
  row('blocked', 'any', 'blocked', 'RESULT', 'I cannot do this stage', 'trusted', [], 'The job stops for a person, the safe direction.'),
  row('blocked-reason', 'any', 'reason', 'RESULT', 'why', 'trusted', [], 'Shown to people; nothing acts on its text.'),
  row('summary', 'any', 'summary', 'RESULT', 'a one-line summary', 'trusted', [], 'Shown to people; nothing acts on its text.'),

  row('intake-decision', 'intake', 'decision', 'RESULT, intake.md', 'the issue should be built, dropped, split or asked about', 'shape', ['decideIntake'], 'The value is one of four and intake.md exists; reject and split are acted on as given.'),
  row('intake-type', 'intake', 'type', 'RESULT', 'the kind of work', 'shape', ['decideIntake', 'planJob'], 'One of six values; it picks the playbook and is not recomputed.'),
  row('intake-risk', 'intake', 'risk', 'RESULT', 'how risky the change is', 'trusted', [], 'Drives plan review, the fast lane, escalation, acceptance tests, mutation and reviewer skips; nothing recomputes it.'),
  row('intake-pain', 'intake', 'pain', 'RESULT', 'how much the problem hurts', 'trusted', [], 'Drives plan review, design and the fast lane.'),
  row('intake-surfaces', 'intake', 'surfaces', 'RESULT', 'which areas the change touches', 'overridden', ['decideReroute', 'decideFastLane'], 'The gate adds surfaces and reviewers from the diff and never removes one.'),
  row('intake-where-it-lands', 'intake', null, 'intake.md, Where it lands', 'the files the change will touch', 'overridden', ['decideDesignTriggers', 'decideReroute'], 'Used for design triggers and queue order; the real diff is routed again at the gate.'),

  row('decompose-tickets', 'decompose', 'tickets', 'RESULT, tickets.json', 'the work splits into these tickets with these dependencies', 'shape', ['validateTickets', 'decideSplit'], 'The file is well formed; whether the split is right is not checked.'),
  row('decompose-classification', 'decompose', null, 'tickets.json, classification', "each ticket's type, risk, pain and surfaces", 'shape', ['validateTickets'], 'A well-formed one skips intake for the child job.'),

  row('design-done', 'design', 'designed', 'RESULT, design.md', 'the design is written and workable', 'shape', ['decideDesignDone'], 'The file exists; no code reads the design.'),

  row('spec-written', 'spec', 'spec-written', 'RESULT, spec.md', 'the spec is complete', 'shape', ['decideSpecDoneChecks'], 'Every required section is present and well formed.'),
  row('spec-criteria', 'spec', null, 'spec.md, Acceptance criteria', 'these criteria define done', 'shape', ['checkSpecCriteria'], 'At least one numbered criterion; whether they match the issue is for the spec check or a person.'),
  row('spec-boundary-probes', 'spec', null, 'spec.md, Boundary probes', 'every allowed and edge input is covered', 'shape', ['missingBoundaryProbes', 'ruleAnchors'], 'The table covers each rule the plan names; the rows are not run.'),
  row('spec-sections', 'spec', null, 'spec.md, the required sections', 'each section is true and complete', 'shape',
    ['missingBudgetBasis', 'missingClosedSpans', 'missingDecisionTables', 'missingDocImpact', 'missingFixtures', 'missingFreshTestNames', 'missingHostileValues', 'missingIoTrace', 'missingKnownGaps', 'missingLensAnswers', 'missingNullSafety', 'missingRiskCriteria', 'missingRootCause', 'missingSelfCheck', 'missingSpecPins', 'missingTestPlan'],
    'Code checks the shape of each section only.'),
  row('spec-tests-that-change', 'spec', null, 'spec.md, Tests that change', 'these test edits are intended', 'trusted', ['missingTestImpact', 'testImpactFiles'], 'A listed test file is no longer flagged when the diff edits it.'),
  row('spec-tool-probes', 'spec', null, 'spec.md, Tool probes', 'a tool treats this input this way', 'shape', ['missingToolProbes'], 'The command and its output are not run again.'),
  row('spec-hard-to-reverse', 'spec', null, 'spec.md, Decisions that are hard to reverse', 'these are the expensive decisions', 'trusted', [], 'Shown to a person at plan review, which intake risk and pain trigger, not this section.'),
  row('spec-size', 'spec', null, 'spec.md, size estimate', 'how many lines the change will add and remove', 'trusted', ['growthOf'], 'Reported in status and stats; it gates nothing.'),

  row('grill-result', 'grill', 'result', 'RESULT, grill-N.md', 'the spec is clear, needs revising, or needs a person', 'shape', ['decideGrillCheck', 'afterGrill'], 'A revise or ask file must be well formed, and a clear one may list no item (specCheckResultProblems); whether the items listed are all the gaps there are is not checked.'),
  row('grill-needs-human', 'grill', null, 'grill-N.md, Needs a human', 'this question does or does not need a person', 'trusted', ['afterGrill'], 'No, with a recommendation, lets the factory accept the answer itself, up to maxAutoAnswers.'),
  row('grill-recommendation', 'grill', null, 'grill-N.md, recommended answer', 'the recommended answer is right', 'trusted', ['afterGrill'], 'Accepted without a person when the item does not need one.'),
  row('grill-builder-can-close', 'grill', null, 'grill-N.md, Builder can close', 'the builder can close this gap while building', 'trusted', ['builderClosable'], 'Skips a spec round; nothing checks the builder closed it.'),
  row('grill-probes-beyond', 'grill', null, 'grill-N.md, Probes beyond the spec', 'here is an input the spec missed', 'shape', ['missingProbesBeyond'], 'The row is new and readable; it is not run.'),
  row('grill-lessons', 'grill', null, 'grill-N.md, Lessons waiting for a check', 'each waiting lesson was checked against the spec', 'shape', ['missingLessonRows'], 'One row per lesson; the answer is not checked.'),
  row('grill-earlier-gaps', 'grill', null, 'grill-N.md, Earlier gaps', 'each earlier item is closed or still open', 'shape', ['earlierGapAnswers', 'decideLoopStall'], 'Still open stops a stalled loop; a false closed is caught only if the spec did not change.'),
  row('grill-sections-checked', 'grill', null, 'grill-N.md, Sections checked', 'I read these spec sections', 'shape', ['missingSectionsChecked'], 'The list names the sections it must; reading is not checked.'),
  row('grill-claims-checked', 'grill', null, 'grill-N.md, Claims checked', 'a tool claim is backed by a note or a source', 'shape', ['unansweredToolProbes'], 'A cited note must exist; a source is not fetched.'),
  row('grill-not-reasked', 'grill', null, 'grill-N.md, items', 'these items are new, not settled ones asked again', 'counted', ['restatedSettledItems'], 'A settled item asked again is recorded as sloppy work.'),

  row('acceptance-written', 'acceptance', 'tests-written', 'RESULT, the acceptance test files', 'one test per criterion, written from the spec', 'shape', ['decideAcceptanceDone'], 'One to twenty new test files; they are not matched to criteria.'),
  row('acceptance-unchanged', 'builder', null, 'the acceptance test files', 'the gate runs the acceptance tests as they were accepted', 'checked', ['decideAcceptance'], null),
  row('acceptance-dispute', 'builder', null, 'build-N.md, Acceptance disputes', 'this acceptance test misreads the spec', 'trusted', ['acceptanceDisputes'], 'A disputed failing file stops blocking and goes to the reviewers.'),

  row('builder-built', 'builder', 'built', 'RESULT', 'the work is committed and the worktree is clean', 'checked', ['decideGateFile'], null),
  row('builder-tests-pass', 'builder', null, 'build-N.md', 'the checks pass', 'checked', ['decideGateChecks', 'reusableCheckRun', 'flakyChecks'], 'The gate runs the checks, or reuses the run the builder recorded for the same commit and command; nothing signs that record (a known gap). A check that failed and passed on the same commit is recorded as flaky and sends the job to a human.'),
  row('builder-criterion-files', 'builder', null, 'build-N.md, Acceptance criteria', 'this criterion is met by these files', 'checked', ['checkBuildNote'], 'Every criterion is accounted for and each cited file exists; that the file proves the criterion is not checked.'),
  row('builder-criterion-test', 'builder', null, 'build-N.md, quoted test names', 'this test proves the criterion and passed', 'checked', ['criterionEvidence'], 'The test ran and passed where per-test results can be read; that it tests the criterion is not checked.'),
  row('builder-verified-by-hand', 'builder', null, 'build-N.md, Verified by hand', 'I verified this criterion by hand', 'shape', ['checkBuildNote'], 'The note says how; nothing is run.'),
  row('builder-probes-beyond', 'builder', null, 'build-N.md, Probes beyond the spec', 'I tried an input the spec did not name', 'shape', ['missingProbesBeyond'], 'The row is new and readable; it is not run.'),
  row('builder-run-claims', 'builder', null, 'build-N.md', 'I ran this and it passed', 'counted', ['unbackedRunClaims'], 'A claim with no number or output is recorded as sloppy work.'),
  row('builder-what-changed', 'builder', null, 'build-N.md, What changed', 'these paths changed', 'counted', ['contradictedCitations'], 'A path the diff does not hold is recorded as sloppy work.'),
  row('builder-contracts', 'builder', null, 'doc comments, Requires and Ensures', 'this is what the function needs and guarantees', 'shape', ['contractFindings'], 'Present, tied to a real criterion and named by a changed test; the promise is not proven.'),
  row('builder-commits', 'builder', null, 'commit trailers', "these commits are this job's, made at this stage", 'shape', ['decideAttribution'], 'The trailers are well formed and name this job.'),
  row('builder-bug-fixed', 'builder', null, 'the regression test of a bug job', 'the test fails before the fix and passes after', 'checked', ['decideRegressionTest'], null),
  row('builder-tests-catch-mistakes', 'builder', null, 'the changed tests', 'the tests would fail on wrong code', 'checked', ['decideMutants'], 'Only when mutation is on, which it is not by default.'),
  row('builder-pr-description', 'builder', null, 'pr.md', 'this describes the change', 'shape', ['validatePrDescription'], 'The sections and diagrams are present and parse.'),
  row('builder-rework', 'builder', null, 'the rework commits', 'the rework fixes what the reviewers found', 'counted', ['decideReworkScope'], 'A rework that touches none of the cited places is recorded as sloppy work.'),
  row('builder-gaps-closed', 'builder', null, 'build-N.md', "I closed the gaps the spec check left to me", 'shape', ['unansweredBuilderGaps'], 'The note must answer each id in builder-gaps.md; whether the code closes the gap is not checked.'),

  row('review-verdict', 'reviewer', 'verdict', 'RESULT, review-N-<reviewer>.md', 'the build passes or fails from my angle', 'shape', ['checkReview', 'decideVerdictStart', 'afterReviews'], 'The verdict agrees with the file, which says what was checked; a pass is not otherwise verified.'),
  row('review-finding-real', 'reviewer', null, 'review-N-<reviewer>.md, Findings', 'this finding is a real defect', 'trusted', [], 'A fail always costs a round; no code reads the evidence.'),
  row('review-finding-severity', 'reviewer', null, 'review-N-<reviewer>.md, Findings', 'this finding is a blocker, major or minor', 'shape', ['checkReview'], 'A pass may hold no finding under Findings, where blockers and majors go; a finding filed under Minor is not read.'),
  row('review-finding-where', 'reviewer', null, 'review-N-<reviewer>.md, Where', 'the defect is at this path and line', 'counted', ['contradictedCitations', 'decideVerdictRecord'], 'A place the diff does not hold is recorded as sloppy work.'),
  row('review-repeats', 'reviewer', null, 'review-N-<reviewer>.md, Repeats', 'this is the same problem as my last round, or a new one', 'trusted', ['reviewFindings', 'decideLoopStall'], 'Yes stops the job for a person; a false no is caught only when the commit did not change.'),
  row('review-ran', 'reviewer', null, 'review-N-<reviewer>.md, What I checked', 'I ran these commands with these results', 'shape', ['unbackedRunClaims', 'decideVerdictReview'], 'A claim must show a number or output; the number is not compared with a run.'),
  row('review-read', 'reviewer', null, 'review-N-<reviewer>.md, What I checked', 'I read the whole range and the code around it', 'trusted', [], 'Nothing checks it.'),
  row('review-flags-answered', 'reviewer', null, 'review-N-<reviewer>.md', "each of the gate's flags is confirmed or explained", 'shape', ['unansweredGateFlags', 'decideApproval'], "One review must name each flag's rule, or the job goes to a person; whether the explanation is right is not checked."),

  row('approver-decision', 'approver', 'decision', 'RESULT, decision.md', 'merge it, or a person should decide', 'overridden', ['decideApproval', 'decideApproveFile'], 'Merge happens only when no rule sends the job to a person; escalate is always honoured.'),

  row('retro-lessons', 'retro', 'lessons', 'RESULT, job.mjs lesson', 'these mistakes are worth a lesson', 'trusted', ['decideLesson'], 'Each lesson is well formed; whether it is true is for a person reading LESSONS.md.'),
  row('retro-repeated', 'retro', 'repeated', 'RESULT, job.mjs lesson seen', 'the same mistake happened again', 'trusted', ['decidePromotion'], 'The count drives promotion to a ticket for a check.'),
  row('retro-skipped', 'retro', 'skipped', 'RESULT', 'these were one-offs', 'trusted', [], 'Nothing acts on the count.'),
  row('retro-jobs', 'retro', 'jobs', 'RESULT', 'I covered exactly these jobs', 'shape', ['decideLearnedNamed'], 'Each named job must be waiting to be learned from; coverage is not checked.'),
  row('retro-proposals', 'retro', 'proposals', 'RESULT', 'the factory should change in these ways', 'trusted', [], 'For a person.'),
  row('retro-removed', 'retro', 'removed', 'RESULT', 'these lessons should go', 'trusted', [], 'For a person.'),

  row('scout-candidates', 'scout', 'candidates', 'RESULT, factory/inbox', 'these are worth doing', 'trusted', [], 'The collector files them as tickets for a person to triage.'),
  row('journeys-proposed', 'journeys', 'proposed', 'RESULT, job.mjs journeys propose', 'these are the critical journeys and the ways each can fail', 'shape', ['checkProposal', 'decideJourneysPropose'], 'The command stores only a well-formed list with no secret or personal data; a person checks it before any journey is built, and a journey left out is not noticed.'),
  row('planner-ranking', 'planner', 'ranked', 'RESULT, ranking.json', 'this is the order to do the backlog in', 'overridden', ['decidePick', 'decidePlanApplyPick'], 'Code picks among the tickets it finds eligible, and the pick waits for a person unless autoPick is on.'),

  row('research-note', 'any', null, 'job.mjs note', 'this fact comes from this source and was verified on this date', 'trusted', ['noteFreshness'], 'A note ages by its date; the source is not fetched.'),
  row('atlas-prose', 'any', null, 'job.mjs prose', 'this is what the module is for', 'shape', ['decideProseStamp'], 'Shown only while the file is unchanged; the text is not checked.'),
]);

/** How many claims have each status. */
export function claimCounts(claims: readonly Claim[] = CLAIMS): Record<ClaimStatus, number> {
  const counts: Record<ClaimStatus, number> = { checked: 0, counted: 0, shape: 0, overridden: 0, trusted: 0 };
  for (const c of claims) counts[c.status] += 1;
  return counts;
}
