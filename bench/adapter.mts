// The one seam between the benchmark and the factory: the only file under bench/ that imports factory code.
// When a later change adds a detection, wire it in here; cases and scoring stay as they are.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { Job } from '../factory/lib/core/types.mts';
import type { SpecScope } from '../factory/lib/core/grill.mts';
import type { TestSummary } from '../factory/lib/core/test-output.mts';
import type { Fixture, FixtureReview, Outcome } from './fixture.mts';
import {
  BRIEF_ROLES,
  BUILTIN_REVIEWERS,
  DEFAULT_CONFIG,
  LESSON_AGENTS,
  STACK_PRESETS,
  acceptancePlan,
  acceptanceWanted,
  acceptedPlan,
  afterGrill,
  afterReviews,
  applyPreset,
  archiveLessons,
  budgetHold,
  callerSourcePaths,
  changedPaths,
  checkBuildNote,
  checkReview,
  citationBlobPaths,
  contractFindings,
  contradictedCitations,
  criterionEvidence,
  decideAcceptance,
  decideApproval,
  decideApprover,
  decideAttribution,
  decideBaseCheck,
  decideGateBase,
  decideGateFailure,
  decideHeadPin,
  decideHostMerge,
  decideMutants,
  decidePanel,
  decideRegressionTest,
  decideReplacement,
  decideReroute,
  decideReviewRanges,
  decideReworkScope,
  decideSpecScope,
  decideTicketIntake,
  decideTrackerChildIntake,
  decideYieldSkips,
  detectedSloppy,
  duplicateFindings,
  earlierGapAnswers,
  earlierGrillItems,
  failureSignature,
  findCorrections,
  grillFormatProblems,
  isFlag,
  jobAddedLines,
  jobAtlas,
  jobFiles,
  jobNotes,
  jobRules,
  knownGapsPath,
  lessonSet,
  markSeen,
  mergeConfig,
  missingBoundaryProbes,
  missingBudgetBasis,
  missingClosedSpans,
  missingDecisionTables,
  missingDocImpact,
  missingFixtures,
  missingHostileValues,
  missingIoTrace,
  missingKnownGaps,
  missingLensAnswers,
  missingLessonRows,
  missingNullSafety,
  missingRiskCriteria,
  missingRootCause,
  missingSectionsChecked,
  missingSelfCheck,
  missingSpecPins,
  missingTestImpact,
  missingTestPlan,
  missingToolProbes,
  mutationPlan,
  parseGrill,
  planJob,
  projectProfile,
  readLessonSet,
  readTestResults,
  regressionPlan,
  renderBrief,
  renderCheck,
  renderCheckOutput,
  renderCheckPace,
  renderEvidenceSummary,
  renderTestResults,
  restatedSettledItems,
  reusableCheckRun,
  reviewFindings,
  reviewerYield,
  route,
  scanDiff,
  scanSecrets,
  specSectionDiff,
  specSize,
  stackPreset,
  strictnessFindings,
  summarizeTestOutput,
  testImpactFiles,
  unansweredToolProbes,
  unbackedRunClaims,
  validatePrDescription,
  waitingLessonsFor,
} from '../factory/lib/core.mts';

/** One thing the factory did about a fixture: which probe, its outcome, and the rule behind it. */
export interface Signal {
  probe: string;
  outcome: Outcome;
  rule: string;
  /** The commit a human correction was found in. */
  sha?: string;
}

/** What evaluate gives for one fixture: its signals, the probes not wired yet, and the message of a probe that threw. */
export interface Evaluation {
  signals: Signal[];
  unsupported: string[];
  error?: string;
}

const isPlainObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * Is `x` a whole config, as mergeConfig over DEFAULT_CONFIG gives one: an object with every key DEFAULT_CONFIG has,
 * and an object wherever DEFAULT_CONFIG has a block? What a block holds is the factory's to read.
 */
function isConfig(x: unknown): x is Config {
  return isPlainObject(x) && Object.entries(DEFAULT_CONFIG).every(([key, block]) => Object.hasOwn(x, key) && (!isPlainObject(block) || isPlainObject(x[key])));
}

/** `over` laid on the config `base` with mergeConfig. Throws when the result is not a whole config. */
function merged(base: unknown, over: unknown): Config {
  const cfg = mergeConfig(base, over);
  if (!isConfig(cfg)) throw new Error('the merged config is missing a block DEFAULT_CONFIG has');
  return cfg;
}

/**
 * Cases are judged as the factory ships, with auto-merge on so a `human` outcome means something, and with the
 * Never throws check (lesson L78), the Docs that change check (lesson L51) and the Known gaps check (lesson L119) on as this repository turns them on: the phrases, names and path its factory/factory.config.json lists
 * (test/bench.test.mts keeps them in step).
 */
export const BENCH_CONFIG: Config = merged(DEFAULT_CONFIG, {
  approval: { autoMerge: true, auditRate: 0 },
  probes: {
    throwClaims: ['never throw', 'does not throw', "doesn't throw", 'must not throw', 'cannot throw', 'nothing throws', 'without throwing'],
    docAnchors: ['job.mjs', 'decideLoopStall', 'decideFastLane'],
    knownGaps: 'factory/DESIGN.md',
  },
});
const UNSUPPORTED: string[] = [];
export const ROLES = LESSON_AGENTS.filter((a) => a !== 'all');

const approvalRule = (reason: string): string => (reason.startsWith('Touches protected paths') ? 'protected-path' : reason.startsWith('Risk is') ? 'risk'
  : reason.startsWith('The gate ran no checks') ? 'unverified-gate' : reason.startsWith('Changes the product charter') ? 'charter'
  : reason.startsWith('The gate skipped') || reason.startsWith("The gate's record of skipped") ? 'skipped-check'
  : reason.startsWith('The merge brings the repository') || reason.startsWith("The repository's size") ? 'size-budget' : 'approval-other');

/** A `checkSwap` fixture: main's checks, the branch's config, and each cmd's result. */
type SwapFixture = NonNullable<Fixture['checkSwap']>;

/** The gate record swapGate builds: the replacement checks it ran and main's checks they skipped. */
interface SwapGate {
  none: false;
  checks: { name: string; cmd: string; set: 'job'; pass: boolean; tests: TestSummary | null }[];
  skipped: { name: string; cmd: unknown; set: 'main'; rule: string; replacedBy: string }[];
}

/** One reviewer's stored verdict, as `verdict` stores it: a failed one with the numbers of its repeated findings. */
type ReviewEntry = {
  verdict: string;
  commit: string;
  repeated?: number[];
};

/** The lessons of a lesson set's text, as lessonSet writes them; none when the text holds no list. */
function lessonsIn(text: string): unknown[] {
  const parsed: unknown = JSON.parse(text);
  return isPlainObject(parsed) && Array.isArray(parsed.lessons) ? parsed.lessons : [];
}

/**
 * The gate record of a fixture whose branch config changes main's checks: `checkSwap: { main, branch, results }`,
 * where results maps a cmd to its `{ pass, code, out }`. The skip entries come from the real jobRules and decideReplacement.
 */
function swapGate({ main, branch, results }: SwapFixture, cfg: Config): SwapGate {
  const skipped: SwapGate['skipped'] = [];
  const checks: SwapGate['checks'] = [];
  for (const rep of jobRules(cfg, branch, main).checks) {
    const { replaces } = rep;
    if (!replaces) continue;
    const result = Object.hasOwn(results, rep.cmd) ? results[rep.cmd] ?? null : null;
    const d = decideReplacement({ main: replaces, job: rep, result });
    checks.push({ name: rep.name, cmd: rep.cmd, set: 'job', pass: result?.pass === true, tests: summarizeTestOutput(result?.out) });
    if (d.skip) skipped.push({ name: replaces.name, cmd: replaces.cmd, set: 'main', rule: d.rule, replacedBy: rep.cmd });
  }
  return { none: false, checks, skipped };
}

/** The sources spec-done would read for the Plan caller rule, from a fixture's `blobs` (path to file text), as `[{ path, text }]`. */
function callerSources(blobs: Fixture['blobs'], cfg: Config): { path: string; text: string }[] {
  if (!blobs || typeof blobs !== 'object') return [];
  return callerSourcePaths(Object.keys(blobs), cfg).flatMap((path) => {
    const text = blobs[path];
    return typeof text === 'string' ? [{ path, text }] : [];
  });
}

/** The text a fixture's `blobs` holds at the Known gaps document's path, as knownGapsText reads the worktree; else null. */
function knownGapsBlob(blobs: Fixture['blobs'], cfg: Config): string | null {
  const path = knownGapsPath(cfg);
  const text = path !== null && blobs && typeof blobs === 'object' && Object.hasOwn(blobs, path) ? blobs[path] : undefined;
  return typeof text === 'string' ? text : null;
}

/**
 * The config a fixture is judged by: cfg with the config of the one stack preset its StackFacts match applied, as the
 * installer applies it (#368); cfg itself when no preset or more than one matches.
 */
export function stackConfig(facts: unknown, cfg: Config = BENCH_CONFIG, presets: unknown = STACK_PRESETS): Config {
  const { config } = stackPreset(facts, presets);
  if (config === null) return cfg;
  const applied = applyPreset(cfg, config);
  if (!isConfig(applied)) throw new Error('the preset left the config missing a block DEFAULT_CONFIG has');
  return applied;
}

/** Every signal the factory gives for one fixture judged by stackConfig(fixture.stack, cfg): `{ probe, outcome, rule }`. A probe that throws is reported, not thrown. */
export function evaluate(fixture: Fixture, cfg: Config = BENCH_CONFIG): Evaluation {
  const signals: Signal[] = [];
  try {
    cfg = stackConfig(fixture.stack, cfg);
    // A fixture's `slop` is the project's own slop config, over the bench's.
    const scanCfg = fixture.slop === undefined ? cfg : merged(cfg, { slop: fixture.slop });
    const scan = scanDiff(fixture.diff, fixture.nameStatus, scanCfg, { tracked: fixture.files, testsThatChange: typeof fixture.spec === 'string' ? testImpactFiles(fixture.spec) : null });
    for (const f of scan.findings) signals.push({ probe: 'gate', outcome: isFlag(f) ? 'flag' : 'block', rule: f.rule });
    // Function contracts (#446): the gate reads the changed files' text, so only a fixture with blobs can be judged.
    if (fixture.blobs !== null && typeof fixture.blobs === 'object') {
      const criteria = Array.isArray(fixture.criteria) ? new Set(fixture.criteria) : null;
      for (const f of contractFindings({ diff: fixture.diff, sources: fixture.blobs, tests: fixture.tests, criteria, cfg: scanCfg }).findings) signals.push({ probe: 'gate', outcome: 'block', rule: f.rule });
    }
    // Strict compiler settings: a fixture with `settings` (path to text) is judged with its `checks`.
    if (fixture.settings !== null && typeof fixture.settings === 'object') {
      for (const f of strictnessFindings({ diff: fixture.diff, files: fixture.settings, checks: fixture.checks, cfg: scanCfg }).findings) signals.push({ probe: 'gate', outcome: f.blocking ? 'block' : 'flag', rule: f.rule });
    }
    // Duplicated code (#504): a fixture with `repo` (path to text) is judged against it; `duplication` overrides the mode.
    if (fixture.repo !== null && typeof fixture.repo === 'object') {
      const dupCfg = fixture.duplication ? merged(scanCfg, { duplication: fixture.duplication }) : scanCfg;
      for (const f of duplicateFindings({ diff: fixture.diff, files: fixture.repo, cfg: dupCfg }).findings) signals.push({ probe: 'gate', outcome: f.blocking ? 'block' : 'flag', rule: f.rule });
    }
    // Spending caps (#149): a job over its cap waits for a human before its next agent stage.
    if (fixture.budget && budgetHold(fixture.budget.job, mergeConfig(cfg, { budget: fixture.budget.caps }))) signals.push({ probe: 'budget', outcome: 'human', rule: 'budget-cap' });
    const rows = fixture.nameStatus.split(/\r?\n/).filter(Boolean);
    const files = rows.flatMap((row) => row.split('\t').slice(-1));
    // Approval sees both sides of a rename, as touchedPaths gives it in job.mjs.
    const touched = rows.flatMap((row) => row.split('\t').slice(1));
    const noteProblems = fixture.spec !== undefined || fixture.build !== undefined
      ? checkBuildNote({ spec: fixture.spec ?? null, note: fixture.build ?? null, files: fixture.files ?? files, round: 1, diff: fixture.diff }, cfg).problems
      : [];
    const evidence: { rule: string }[] = [...noteProblems];
    if (fixture.spec !== undefined) {
      for (const p of [...missingBoundaryProbes(fixture.spec, cfg, callerSources(fixture.blobs, cfg)).problems, ...missingIoTrace(fixture.spec, cfg).problems, ...missingSelfCheck(fixture.spec).problems, ...missingTestImpact(fixture.spec, cfg).problems, ...missingTestPlan(fixture.spec).problems, ...missingNullSafety(fixture.spec, cfg).problems, ...missingDocImpact(fixture.spec, cfg).problems, ...missingDecisionTables(fixture.spec).problems, ...missingKnownGaps({ spec: fixture.spec, design: knownGapsBlob(fixture.blobs, cfg) }, cfg).problems, ...missingRootCause(fixture.spec, fixture.job.type).problems, ...missingLensAnswers(fixture.spec, fixture.job.reviewers).problems, ...missingBudgetBasis(fixture.spec).problems, ...missingClosedSpans(fixture.spec).problems, ...missingFixtures(fixture.spec).problems, ...missingRiskCriteria(fixture.spec).problems, ...missingHostileValues(fixture.spec, cfg).problems, ...missingSpecPins(fixture.spec).problems, ...missingToolProbes(fixture.spec, cfg).problems, ...specSize(fixture.spec, cfg).problems]) signals.push({ probe: 'spec', outcome: 'block', rule: p.rule });
    }
    // The pull request description, as the gate and pr-preview check pr.md: every problem blocks.
    if (fixture.pr !== undefined) signals.push(...validatePrDescription(fixture.pr).map((): Signal => ({ probe: 'pr', outcome: 'block', rule: 'pr-description' })));
    for (const r of fixture.reviews ?? []) evidence.push(...checkReview(r.text, r.verdict));
    for (const p of evidence) signals.push({ probe: 'evidence', outcome: 'block', rule: p.rule });
    // A fixture without a gate record is about something else, so its gate counts as one that ran checks.
    // The front-page rule (#224) and the design triggers (#115): a fixture with an intake or an issue is planned as intake's accept plans it, from its expected files and its issue text.
    const { type, risk, pain, surfaces } = fixture.job;
    const issue = typeof fixture.issue === 'string' ? fixture.issue : '';
    const planned = typeof fixture.intake === 'string' || typeof fixture.issue === 'string'
      ? acceptedPlan({ type, risk, pain, surfaces }, cfg, jobFiles({ intake: fixture.intake, issue: fixture.issue }), issue).fields.plan
      : undefined;
    const frontPage = planned?.frontPage;
    if (frontPage) signals.push({ probe: 'plan', outcome: 'human', rule: 'front-page-spec-check' });
    if (planned?.designTriggers) signals.push({ probe: 'plan', outcome: 'human', rule: 'design-trigger' });
    // Recurring bugs (#112): a fixture with a job history is planned as intake's accept plans it with that history.
    if (fixture.history !== undefined) {
      const files = typeof fixture.intake === 'string' ? jobFiles({ intake: fixture.intake }) : [];
      if (acceptedPlan({ type, risk, pain, surfaces }, cfg, files, issue, fixture.history).fields.recurrence?.escalated === true) signals.push({ probe: 'plan', outcome: 'human', rule: 'recurring-bug' });
    }
    // The regression check (#109), as the gate decides it: the fixture carries the two runs' results as data.
    if (fixture.regression) {
      const plan = regressionPlan({ type: fixture.job.type, nameStatus: fixture.nameStatus }, mergeConfig(cfg, { regression: { cmd: fixture.regression.cmd ?? 'node --test {files}' } }));
      const decision = decideRegressionTest({ plan, branch: fixture.regression.branch ?? null, base: fixture.regression.base ?? null, baseRef: 'main', baseSha: null });
      if (!decision.pass) signals.push({ probe: 'regression', outcome: 'block', rule: decision.rule });
      if (decision.rule === 'not-reproduced-by-test') signals.push({ probe: 'gate', outcome: 'flag', rule: decision.rule });
    }
    // The mutation check (#487), as the gate decides it: the fixture carries each mutant's test run as data ('killed' or
    // 'survived', in mutantsOf's order), and the unmutated run's exit code. A survivor flags, or blocks in block mode.
    if (fixture.mutation) {
      const { mode = 'flag', minRisk = 'low', outcomes = [], baseline = 0 } = fixture.mutation;
      const mcfg = mergeConfig(cfg, { regression: { cmd: 'node --test {files}' }, mutation: { mode, minRisk, max: 5 } });
      const plan = mutationPlan({ risk: fixture.job.risk, diff: fixture.diff, nameStatus: fixture.nameStatus }, mcfg);
      const decision = decideMutants({ plan, baseline, results: outcomes.map((outcome) => ({ outcome })) });
      if (decision.survived.length) signals.push({ probe: 'gate', outcome: decision.pass ? 'flag' : 'block', rule: 'mutant-survived' });
    }
    // Acceptance tests (#488), as the plan and the gate decide them: the job gets the stage only when acceptanceWanted
    // says so; the fixture carries each file's run as an exit code, the files the build note disputes, and the files
    // whose bytes changed after they were accepted. An undisputed failure or a change flags, or blocks in block mode.
    if (fixture.acceptance) {
      const { mode = 'flag', minRisk = 'medium', files = [], codes = [], disputed = [], changed = [] } = fixture.acceptance;
      const acfg = mergeConfig(cfg, { regression: { cmd: 'node --test {files}' }, acceptance: { mode, minRisk } });
      if (acceptanceWanted(fixture.job, acfg)) {
        const plan = acceptancePlan(files, acfg);
        const states = Object.fromEntries(files.map((file) => [file, changed.includes(file) ? 'changed' : 'ok']));
        const decision = decideAcceptance({ plan, results: codes.map((code) => ({ code })), disputed, files: states });
        const { record } = decision;
        if (decision.failed.length || (record !== null && 'changed' in record && record.changed)) signals.push({ probe: 'gate', outcome: decision.pass ? 'flag' : 'block', rule: 'acceptance-failed' });
      }
    }
    // One full run per job (#399): the gate takes a check's result from the builder's recorded run when reusableCheckRun
    // allows it, and otherwise from its own run (`run`). A failing result blocks.
    if (fixture.checkReuse) {
      const { record, head, check, run } = fixture.checkReuse;
      const result = reusableCheckRun({ record, head, check }) ?? run;
      if (result?.pass !== true) signals.push({ probe: 'gate', outcome: 'block', rule: 'check-failed' });
    }
    // Check timing (#390): each line the gate writes under `## Check timing` is a flag, never a block.
    for (const line of renderCheckPace(fixture.checkPace).split('\n').filter((l) => l.startsWith('- '))) {
      signals.push({ probe: 'gate', outcome: 'flag', rule: line.includes(': baseline ignored,') ? 'baseline-ignored' : 'slow-check' });
    }
    // The pull request's Evidence section: each criterion not proven by a test that ran is named to the human.
    if (fixture.evidenceRecord) {
      for (const u of renderEvidenceSummary(fixture.evidenceRecord)?.unproven ?? []) signals.push({ probe: 'pr', outcome: 'human', rule: u.id === 'regression' ? 'regression-unproven' : 'criterion-unproven' });
    }
    // Criterion tests: each quoted test must have run and passed; a finding blocks under evidence: block, else flags.
    if (fixture.criterionTests) {
      const { evidence, note, runs } = fixture.criterionTests;
      const judged = criterionEvidence({ note, runs, cfg: mergeConfig(cfg, { evidence }) });
      for (const finding of judged.findings) signals.push({ probe: 'gate', outcome: judged.mode === 'block' ? 'block' : 'flag', rule: finding.rule });
    }
    // Per-test results: a check whose `results` setting gave nothing readable gets a warning line, a flag, never a block.
    if (fixture.testResults) {
      const { configured = false } = fixture.testResults;
      const results = readTestResults(fixture.testResults);
      // Only a known reason renders the warning, so `reason` is never null when it does.
      if (results.reason !== null && renderTestResults(results, configured)?.startsWith('  WARNING:')) signals.push({ probe: 'gate', outcome: 'flag', rule: results.reason });
    }
    const job = { id: 'bench', title: 'bench', ...fixture.job, lastGate: fixture.checkSwap ? swapGate(fixture.checkSwap, cfg) : fixture.gate ?? { none: false, checks: [] }, plan: { autoMerge: true, ...(frontPage && { frontPage }) } };
    // Run claims (#243), as the gate and verdict judge them: in a build note the detector only counts (a `count` signal);
    // in a review verdict refuses the file (lesson L117), a `block`. The gate judges the build note only when it reached
    // its checks, and verdict only an accepted review.
    const checks = job.lastGate.checks ?? null;
    const runClaims = (document: string, text: string, reviewer?: string): Signal[] => detectedSloppy('run-claims', { document, reviewer, claims: unbackedRunClaims({ document, text, checks }) })
      .map((f) => ({ probe: 'run-claims', outcome: document === 'review' ? 'block' : 'count', rule: f.kind }));
    if (typeof fixture.build === 'string' && !noteProblems.length) signals.push(...runClaims('build-note', fixture.build));
    for (const r of fixture.reviews ?? []) if (!checkReview(r.text, r.verdict).length) signals.push(...runClaims('review', r.text, r.name));
    // Citations (#244), judged as the gate and verdict judge them and only counted: the tree, the branch diff (both
    // rename sides for a review) and the text of the files the reader asks for, from the fixture's `blobs`.
    const tree = fixture.files ?? files;
    const citations = (document: string, text: string, changed: readonly string[], reviewer?: string): Signal[] => {
      const blobs: Record<string, string> = Object.create(null);
      for (const path of citationBlobPaths({ document, text, files: tree })) {
        const blob = fixture.blobs && typeof fixture.blobs === 'object' && Object.hasOwn(fixture.blobs, path) ? fixture.blobs[path] : undefined;
        if (typeof blob === 'string') blobs[path] = blob;
      }
      const contradicted = contradictedCitations({ document, text, files: tree, changed, blobs });
      return detectedSloppy('citations', { document, reviewer, contradicted }).map((f) => ({ probe: 'citations', outcome: 'count', rule: f.kind }));
    };
    if (typeof fixture.build === 'string' && !noteProblems.length) signals.push(...citations('build-note', fixture.build, changedPaths(fixture.nameStatus)));
    for (const r of fixture.reviews ?? []) if (!checkReview(r.text, r.verdict).length) signals.push(...citations('review', r.text, touched, r.name));
    // The spec check's write-time refusal: a grill fixture is a REVISE file unless it says clear, as `grill` reads no format for clear.
    if (fixture.grill !== undefined && fixture.grillResult !== 'clear') signals.push(...grillFormatProblems(parseGrill(fixture.grill)).map((): Signal => ({ probe: 'grill', outcome: 'block', rule: 'grill-format' })));
    // Sections checked (E9.12): `grill` refuses the file, for every result, without a readable table of the sections it read.
    if (typeof fixture.grill === 'string') {
      signals.push(...missingSectionsChecked({ text: fixture.grill, file: 'grill-1.md' }).map((): Signal => ({ probe: 'grill', outcome: 'block', rule: 'sections-unchecked' })));
    }
    // A no-answer Tool probes row (#508): `grill` refuses the file, for every result, unless it asks a person or cites what answers it.
    if (typeof fixture.grill === 'string' && typeof fixture.spec === 'string') {
      const noteIds = Array.isArray(fixture.noteIds) ? fixture.noteIds : null;
      signals.push(...unansweredToolProbes({ spec: fixture.spec, text: fixture.grill, file: 'grill-1.md', noteIds }).map((): Signal => ({ probe: 'grill', outcome: 'block', rule: 'tool-probe-unanswered' })));
    }
    // Lessons waiting for a check: `grill` refuses the file, for every result, without a readable row for each.
    if (Array.isArray(fixture.waiting) && typeof fixture.grill === 'string') {
      const rows = missingLessonRows({ text: fixture.grill, file: 'grill-1.md', result: fixture.grillResult ?? 'revise', waiting: fixture.waiting });
      signals.push(...rows.map((): Signal => ({ probe: 'grill', outcome: 'block', rule: 'lesson-unanswered' })));
    }
    // A job's lesson set (#280): `grill` answers the waiting lessons of the set fixed at the plan (`frozen.memory`) and refuses
    // a set whose text no longer matches its digest; a job planned without one reads the live memory (`memory`).
    if (typeof fixture.grill === 'string' && (fixture.frozen || Array.isArray(fixture.memory))) {
      const unanswered = (lessons: unknown, rule: string): Signal[] => missingLessonRows({
        text: fixture.grill, file: 'grill-1.md', result: fixture.grillResult ?? 'revise',
        waiting: waitingLessonsFor(job, lessons, cfg).map(({ id, text }) => ({ id, text })),
      }).map((): Signal => ({ probe: 'grill', outcome: 'block', rule }));
      if (fixture.frozen) {
        const set = lessonSet(fixture.frozen.memory, job, cfg);
        // `drop` is a hand edit: the set's records without that id, written as lessonSet writes them, under the old digest.
        const { drop } = fixture.frozen;
        const kept = lessonsIn(set.text).filter((l) => !(isPlainObject(l) && l.id === drop));
        const text = drop === undefined ? set.text : `${JSON.stringify({ version: 1, lessons: kept }, null, 2)}\n`;
        const read = readLessonSet(text, { at: 'bench', count: set.count, sha256: set.sha256 });
        if (read.ok) signals.push(...unanswered(read.lessons, 'lesson-set-unanswered'));
        else signals.push({ probe: 'grill', outcome: 'block', rule: 'lesson-set-unreadable' });
      } else signals.push(...unanswered(fixture.memory, 'lesson-unanswered'));
    }
    // The spec check's auto-answer: each reason the factory would not accept the recommendations itself.
    if (fixture.grill !== undefined) for (const h of afterGrill(job, 'ask', cfg, parseGrill(fixture.grill), [], fixture.files ?? files).held ?? []) signals.push({ probe: 'grill', outcome: 'human', rule: 'auto-answer-held' });
    // A fixture's `approval` is the project's own approval config, over the bench's.
    const ownApproval = fixture.approval === undefined ? cfg : merged(cfg, { approval: fixture.approval });
    // A fixture's `growth` and `repoLines` (#510): the project's size budget and the line count of the tree at the gated head.
    const approvalCfg = fixture.growth === undefined ? ownApproval : merged(ownApproval, { growth: fixture.growth });
    const size = Number.isSafeInteger(fixture.repoLines) ? { files: 1, lines: fixture.repoLines, binary: 0 } : null;
    for (const r of decideApproval({ job, recommendation: 'merge', files: touched, size }, approvalCfg).reasons) signals.push({ probe: 'approval', outcome: 'human', rule: approvalRule(r) });
    // The approver is skipped, and the job goes to a human, when a rule already needs one (#275).
    if (!decideApprover({ job, files: touched, size }, approvalCfg).run) signals.push({ probe: 'approver', outcome: 'human', rule: 'approver-skipped' });
    // Routing at the gate: each reviewer the diff adds to the reviewers intake would have given this fixture, with the
    // gate's changed-line count. A fixture's `routing` is the project's own routing config, over the bench's.
    const routingCfg = fixture.routing === undefined ? cfg : merged(cfg, { routing: fixture.routing });
    const routed = { ...job, reviewers: route(job, routingCfg) };
    const lines = scan.stats.added + scan.stats.removed;
    const { added } = decideReroute({ job: routed, files: changedPaths(fixture.nameStatus), lines }, routingCfg);
    for (const r of added.reviewers) {
      signals.push({ probe: 'routing', outcome: `reviewer:${r.name}`, rule: added.size && r.name === 'simplification' ? 'reroute-size' : 'reroute' });
    }
    // Reviewer yield at intake (#485): each reviewer the fixture's history judges (enough runs, not in keep, built in)
    // that a brake keeps on this job: it caught problems here, the job is above maxRisk, or the job is audited.
    if (Array.isArray(fixture.history) && routingCfg.routing.yield) {
      const y = routingCfg.routing.yield;
      const record = reviewerYield(fixture.history);
      const { skipped } = decideYieldSkips({ id: job.id, risk: job.risk, reviewers: routed.reviewers }, fixture.history, routingCfg);
      for (const r of routed.reviewers) {
        const runs = Object.hasOwn(record, r.name) ? record[r.name]?.runs : undefined;
        const judged = runs !== undefined && runs >= y.minRuns && !y.keep.includes(r.name) && BUILTIN_REVIEWERS.includes(r.name);
        if (judged && !skipped.some((s) => s.name === r.name)) signals.push({ probe: 'routing', outcome: `reviewer:${r.name}`, rule: 'yield-kept' });
      }
    }
    // The gate's return to design (#116): the diff adds a surface in routing.redesign.surfaces the job did not have.
    if (added.redesign) signals.push({ probe: 'routing', outcome: 'redesign', rule: 'reroute-redesign' });
    if (fixture.base) {
      const d = decideBaseCheck(fixture.base, { round: 1, ...job }, cfg);
      if (d.next !== 'merge' && d.next !== 'recheck') signals.push({ probe: 'base', outcome: d.next === 'human' ? 'human' : 'block', rule: d.rule });
    }
    if (fixture.pin) {
      const d = decideHeadPin(fixture.pin, { round: 1, ...job }, cfg);
      if (d.next !== 'merge') signals.push({ probe: 'pin', outcome: d.next === 'human' ? 'human' : 'block', rule: d.rule });
    }
    if (fixture.host) {
      // The host's view at merge time: waiting for the checks is no signal, a stop for a person is.
      const { view, pinned, when, wait } = fixture.host;
      const d = decideHostMerge(view, pinned, when, wait, cfg);
      if (d.next === 'wait') signals.push({ probe: 'host', outcome: 'human', rule: d.rule });
    }
    // A local split's ticket: a classification that cannot be used refuses the skip, so the child runs intake.
    const ticket = fixture.ticket === undefined ? null : decideTicketIntake(fixture.ticket, cfg);
    if (ticket !== null && !ticket.skip && ticket.rule === 'invalid-classification') signals.push({ probe: 'prescope', outcome: 'block', rule: 'invalid-classification' });
    // A tracker split's child: two claims, a re-run or an unusable recorded rating refuses the skip, so it runs intake.
    if (fixture.trackerChild !== undefined) {
      const child = decideTrackerChildIntake(fixture.trackerChild.issue, fixture.trackerChild.jobs, cfg);
      if (!child.skip && ['ambiguous-parent', 'already-run', 'invalid-classification'].includes(child.rule)) signals.push({ probe: 'prescope-tracker', outcome: 'block', rule: child.rule });
    }
    // Human corrections (#469): a later commit that changed the merged job's lines. Only counted, as job.mjs records it.
    if (fixture.corrections !== undefined) {
      const { jobDiff, commits, refs } = fixture.corrections;
      for (const found of findCorrections(jobAddedLines(jobDiff), commits, refs).corrections) signals.push({ probe: 'corrections', outcome: 'count', rule: 'human-correction', sha: found.sha });
    }
    if (fixture.gateBase) {
      const d = decideGateBase(fixture.gateBase);
      if (d.next === 'build') signals.push({ probe: 'gate-base', outcome: 'block', rule: d.rule });
    }
    // The commits a job added: one without this job's trailers fails the gate.
    if (fixture.attribution && !decideAttribution(fixture.attribution).pass) signals.push({ probe: 'attribution', outcome: 'block', rule: 'commit-attribution' });
    if (fixture.panel) {
      const { reopened, previous, resolution } = fixture.panel;
      const p = decidePanel({ reopened, previous, resolution }, { round: 1, ...job, ...fixture.panel.job }, cfg);
      // A reviewer kept beyond the conflict-only set is the factory refusing to review a stray edit with one reviewer.
      const kept = p.beyond.length ? p.reviewers.filter((n) => !cfg.routing.conflictOnly.includes(n)) : [];
      for (const name of kept) signals.push({ probe: 'panel', outcome: `reviewer:${name}`, rule: 'resolution-beyond-conflict' });
    }
    if (Array.isArray(fixture.gateRuns)) {
      // Consecutive gate failures of one job, with no fresh start between them: the first repeat goes to a human.
      const previous: unknown[] = [];
      for (const [i, facts] of fixture.gateRuns.entries()) {
        const { signature } = failureSignature(facts);
        if (decideGateFailure({ failures: i + 1, previous, signature }, cfg).rule === 'stall') {
          signals.push({ probe: 'stall', outcome: 'human', rule: 'stall' });
          break;
        }
        previous.push(signature);
      }
    }
    // Spec rounds spent on gaps (#399): one spec check through afterGrill, as `grill` routes it. Another spec round is
    // counted; a round whose gaps the builder can close goes to build and counts nothing.
    if (fixture.specRoute) {
      const { grill, result = 'revise' } = fixture.specRoute;
      const next = afterGrill({ ...job, specRound: 1, specSignatures: [], history: [] }, result, cfg, parseGrill(grill), [], fixture.files ?? files, '# Spec\n', []);
      if (next.stage === 'spec') signals.push({ probe: 'routing', outcome: 'count', rule: 'spec-round' });
    }
    if (Array.isArray(fixture.specRuns)) {
      // Spec-check rounds of one job, each through earlierGapAnswers, missingSectionsChecked, parseGrill and afterGrill as
      // `grill` runs them: a round that leaves an earlier item unanswered or has no readable Sections checked table is
      // refused, and the first stall goes to a human. A round's `settle` ('accepted' or 'answered', with `by: 'human'` for
      // a person's approval) settles it as job.mjs records it, and an item a later round restates is counted (#247).
      let specSignatures: unknown[] = [];
      let settled: { round: number; how: string; at: string }[] = [];
      const texts: Record<number, string> = {};
      const specs: Record<number, string> = {};
      for (const [i, { spec, grill, result, probes, settle, by }] of fixture.specRuns.entries()) {
        const round = i + 1;
        const runJob = { ...job, specRound: round, specSignatures, history: [] };
        const answers = earlierGapAnswers({ text: grill, file: `grill-${round}.md`, result, earlier: earlierGrillItems(runJob, texts) });
        if (answers.problems.length) { signals.push({ probe: 'grill', outcome: 'block', rule: 'earlier-gaps' }); break; }
        if (missingSectionsChecked({ text: grill, file: `grill-${round}.md` }).length) { signals.push({ probe: 'grill', outcome: 'block', rule: 'sections-unchecked' }); break; }
        texts[round] = grill;
        specs[round] = spec;
        if (result === 'revise' || result === 'ask') {
          const hits = restatedSettledItems({ round, text: grill, settled, earlier: texts, specs, spec, open: answers.open });
          for (const found of detectedSloppy('settled-items', { hits })) signals.push({ probe: 'settled', outcome: 'count', rule: found.kind });
        }
        const next = afterGrill(runJob, result, cfg, parseGrill(grill), probes ?? [], files, spec, answers.open);
        if (next.stall) { signals.push({ probe: 'stall', outcome: 'human', rule: 'spec-stall' }); break; }
        if (next.record) specSignatures = [...specSignatures, next.record];
        if (settle) {
          settled = [...settled, { round, how: settle, at: 'bench' }];
          if (settle === 'answered' || by === 'human') specSignatures = [];
        }
      }
    }
    if (Array.isArray(fixture.reviewRuns)) {
      // Review rounds of one job, each verdict stored as `verdict` stores it, then afterReviews: the first stall goes to a human.
      // A run with `changed` (the paths its rework changed) and `files` (the tree at the run before) is first asked, as the
      // gate asks, whether that rework touched any file the run before's failed findings cited.
      let reviewSignatures: unknown[] = [];
      let previous: Record<string, ReviewEntry> | null = null;
      let texts: Record<string, string> = {};
      for (const [i, run] of fixture.reviewRuns.entries()) {
        const { commit, reviews } = run;
        const round = i + 1;
        if (i > 0 && Array.isArray(run.changed)) {
          const scope = decideReworkScope({ previous, head: commit, texts, files: Array.isArray(run.files) ? run.files : [], changed: run.changed, ancestor: true });
          for (const found of detectedSloppy('rework-scope', scope)) signals.push({ probe: 'rework-scope', outcome: 'count', rule: found.kind });
        }
        const entry = ({ verdict, text }: FixtureReview): ReviewEntry => ({ verdict, commit, ...(verdict === 'fail' ? { repeated: reviewFindings(text).filter((f) => f.repeats === true).map((f) => f.n) } : {}) });
        const current = Object.fromEntries(reviews.map((r) => [r.name, entry(r)]));
        const verdicts = { [round]: current };
        previous = current;
        texts = Object.fromEntries(reviews.map((r) => [r.name, r.text]));
        const result = afterReviews({ ...job, round, baseRounds: 0, reviewers: reviews.map(({ name }) => ({ name })), verdicts, reviewSignatures }, cfg);
        if ('stall' in result && result.stall) { signals.push({ probe: 'stall', outcome: 'human', rule: 'review-stall' }); break; }
        if ('record' in result && result.record) reviewSignatures = [...reviewSignatures, result.record];
        if ('stage' in result && result.stage === 'approve') reviewSignatures = [];
      }
    }
  } catch (err) {
    return { signals, unsupported: [...UNSUPPORTED], error: err instanceof Error ? err.message : undefined };
  }
  return { signals, unsupported: [...UNSUPPORTED] };
}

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

/** What lessonRetirement measures: the lessons, how many were archived, how many of those the next brief shows, and whether a sighting restores one. */
export interface LessonRetirement {
  lessons: number;
  archived: number;
  inBrief: number;
  restored: boolean;
}

/** The retire rule over a memory and a job list, the spec brief of a job planned afterwards, and whether sighting the first archived lesson puts it back in the next set. */
export function lessonRetirement(lessons: readonly unknown[], jobs: readonly unknown[], job: Job, now: string): LessonRetirement {
  const { lessons: kept, archived } = archiveLessons(lessons, jobs, BENCH_CONFIG, now);
  const after: readonly unknown[] = Array.isArray(kept) ? kept : [];
  const setOf = (memory: unknown): unknown[] => lessonsIn(lessonSet(memory, job, BENCH_CONFIG).text);
  const brief = briefFor(job, setOf(after), 'spec');
  const first = archived[0]?.id ?? null;
  const restored = first !== null && setOf(markSeen(after, first, undefined, now, BENCH_CONFIG).lessons).some((l) => isPlainObject(l) && l.id === first);
  return { lessons: lessons.length, archived: archived.length, inBrief: archived.filter(({ id }) => brief.includes(`[${id}]`)).length, restored };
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

/** What of a failing check's output reaches the gate file: its check line, then its "Output of" section. */
export const gateOutput = (checkOutput: string): string => `${renderCheck({ cmd: 'node --test', pass: false, code: 1, ms: 0, out: checkOutput })}\n${renderCheckOutput({ cmd: 'node --test', out: checkOutput }, 'gate-1-main-node-test.log')}`;

/** This repository's own config, read from `root` (a worktree, not necessarily the main checkout). */
export function repoConfig(root: string): Config {
  const own: unknown = JSON.parse(readFileSync(join(root, 'factory', 'factory.config.json'), 'utf8'));
  return merged(DEFAULT_CONFIG, own);
}

/** One finding of the gate's diff scan over a commit: its rule, and whether it flags or blocks. */
export interface CommitFinding {
  rule: string;
  outcome: 'flag' | 'block';
}

export const scanCommit = (diff: string, nameStatus: string, cfg: Config): CommitFinding[] => scanDiff(diff, nameStatus, cfg).findings.map((f) => ({ rule: f.rule, outcome: isFlag(f) ? 'flag' : 'block' }));
export const secretsIn = (text: string): string[] => scanSecrets(text).map((h) => h.rule);
