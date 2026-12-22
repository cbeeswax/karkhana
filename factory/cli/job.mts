#!/usr/bin/env node
// The deterministic spine of the factory, and the ONLY writer of factory/jobs/<id>/job.json.
// Agents never edit job state. They do their work, then the orchestrator calls a command here,
// and this script decides what stage the job is in and what happens next.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import {
  AUTO_ANSWER_NOTE,
  BENCH_COMMAND,
  BENCH_MARKERS,
  BENCH_OUTPUTS,
  BRIEF_ROLES,
  CITATION_LIMITS,
  COMMIT_LOG_FORMAT,
  DEFAULT_CLAIM_HOURS,
  DUPLICATION_LIMITS,
  HOST_NEXT_STEP,
  HOST_POLL_MS,
  LESSON_AGENTS,
  LINE_BREAKERS,
  PR_SECTIONS,
  RECORDS_DEFAULTS,
  RECORD_STAGES,
  RESUME_STAGES,
  RISKS,
  SHA,
  SHARE_REF,
  SURFACES,
  TERMINAL,
  TRANSCRIPT_ID,
  TYPES,
  WORK_REF,
  acceptanceConfigProblems,
  acceptanceDisputes,
  acceptanceFileProblems,
  acceptancePlan,
  acceptedPlan,
  addLesson,
  addNote,
  afterGrill,
  afterReviews,
  archiveLessons,
  archivedDay,
  atlasHash,
  atlasLimit,
  atlasModulePaths,
  atlasProseText,
  benchFailure,
  blankRoots,
  briefFileFor,
  budgetAmount,
  budgetGrant,
  budgetHold,
  buildAtlas,
  buildRecord,
  callerSourcePaths,
  changePromotion,
  changedLines,
  changedPaths,
  charterFiles,
  charterGlobs,
  checkBuildNote,
  checkLogNames,
  checkPace,
  checkReview,
  checkSpecCriteria,
  citationBlobPaths,
  claimHolder,
  claimLine,
  closingLine,
  combineRuleSets,
  commitRecords,
  compareTicketIds,
  completeRegeneration,
  computeStats,
  contextPack,
  contextPackNote,
  contextReport,
  contractFindings,
  contractSourcePaths,
  contractTestPaths,
  contractsConfigProblems,
  contradictedCitations,
  coordinatorConfigProblems,
  correctionScope,
  correctionStats,
  countedSpecRounds,
  countsAsRunning,
  criterionEvidence,
  currentPick,
  customGuidelinePath,
  customReviewerPath,
  customReviewerProblems,
  customReviewers,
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
  decidePick,
  decidePlanner,
  decideRegressionTest,
  decideReplacement,
  decideReroute,
  decideReviewRanges,
  decideReworkScope,
  decideSpecScope,
  decideTicketIntake,
  decideTrackerChildIntake,
  defersLessonTickets,
  designTriggerText,
  detectedSloppy,
  duplicateFindings,
  duplicationApplies,
  duplicationConfigProblems,
  duplicationSourcePaths,
  earlierGapAnswers,
  earlierGrillItems,
  editLesson,
  evidenceConfigProblems,
  evidenceRecord,
  explainSpend,
  exportedNames,
  extendLessonSet,
  failureSignature,
  filedChild,
  filesRecord,
  findCorrections,
  findMark,
  findNotes,
  finishPrDescription,
  fmtTokens,
  formatDuration,
  grillFormatProblems,
  growthConfigProblems,
  growthRules,
  growthStatus,
  hostChoice,
  hostWaitSlice,
  inputTokenStats,
  instanceBudget,
  instanceStop,
  isArchived,
  isBlocking,
  isCodeDecision,
  isDependencyManifest,
  isInstanceName,
  isJobId,
  isNewDecision,
  isRecordFile,
  isTicketId,
  jobAddedLines,
  jobAtlas,
  jobAtlasNote,
  jobBudget,
  jobFiles as filesJobNames,
  jobNotes,
  jobNotesNote,
  jobOnlyFindings,
  jobRules,
  knownGapsPath,
  lastReviewed,
  learnOnFinish,
  learningConfigProblems,
  lessonCarry,
  lessonSet,
  lessonsToFile,
  lessonsToPromote,
  lessonsToRefresh,
  localSplitStatus,
  markSeen,
  mergeLockHeld,
  mergeMessage,
  missingBoundaryProbes,
  missingBudgetBasis,
  missingClosedSpans,
  missingDecisionTables,
  missingDocImpact,
  missingFixtures,
  missingFreshTestNames,
  missingHostileValues,
  missingIoTrace,
  missingKnownGaps,
  missingLensAnswers,
  missingLessonRows,
  missingNullSafety,
  missingProbesBeyond,
  missingRiskCriteria,
  missingRootCause,
  missingSectionsChecked,
  missingSelfCheck,
  missingSpecPins,
  missingTestImpact,
  missingTestPlan,
  missingToolProbes,
  mutatedLine,
  mutationConfigProblems,
  mutationPlan,
  needsRegeneration,
  nextLocalId,
  nextStep,
  noteFreshness,
  notesLimit,
  notesText,
  parseDependencies,
  parseGrill,
  parseTrackerCommand,
  parseTranscriptUsage,
  pathsIn,
  pickState,
  planCandidates,
  planReviewAhead,
  planReviewReason,
  planStarts,
  plannerChoice,
  profileLimit,
  projectProfile,
  promotionOf,
  promotionTicket,
  prosePathShown,
  pullFeedback,
  pullTitle,
  readAtlasProse,
  readLessonSet,
  readNotes,
  readPlanRun,
  readRanking,
  readRunnerState,
  readSizeEstimate,
  readTestResults,
  recordLink,
  recordsConfigProblems,
  recurrenceComment,
  refreshAtlas,
  regressionPlan,
  releaseLine,
  removeAtlasProse,
  removeNote,
  renderAttribution,
  renderBacklog,
  renderBrief,
  renderBriefs,
  renderBuilderGaps,
  renderCheck,
  renderCheckOutput,
  renderCheckPace,
  renderCodeDecision,
  renderContracts,
  renderCriterionEvidence,
  renderDuplicates,
  renderEvidence,
  renderEvidenceSummary,
  renderFindings,
  renderLessons,
  renderNextStep,
  renderNote,
  renderNoteList,
  renderPickComment,
  renderPlan,
  renderPlannerHandoff,
  renderPrescopedIntake,
  renderPullFeedback,
  renderReroute,
  renderResolvedConflicts,
  renderRetroHandoff,
  renderStall,
  renderStrictness,
  repoSizeFrom,
  resolveRunIdentity,
  restatedSettledItems,
  retroBatch,
  reusableCheckRun,
  reviewCommentScope,
  reviewCommentStats,
  reviewFindings,
  reviewRange,
  reviewerYield,
  roundReviewers,
  runnerLockState,
  runsByStage,
  scanDiff,
  scanSecrets,
  setAtlasProse,
  shareDecision,
  sizeBudget,
  skippedCheckRows,
  sliceAfterMark,
  sloppyEntry,
  sloppyTally,
  slugify,
  sourceKeyOf,
  specCheckRecord,
  specCriteria,
  specSize,
  specSizeConfigProblems,
  specTestPaths,
  splitTime,
  stageDurations,
  stalledJobs,
  strictCompilerConfigProblems,
  strictSettingsPaths,
  strictnessFindings,
  summarizeTestOutput,
  summarizeUsage,
  teamConfigProblems,
  teamRows,
  testImpactFiles,
  ticketId,
  ticketRef,
  transcriptContext,
  trustedComment,
  unansweredToolProbes,
  unarchiveLesson,
  unbackedRunClaims,
  updateNote,
  usagePasses,
  usageRecords,
  validatePrDescription,
  validateTickets,
  waitingLessonsFor,
  waitingOnChecks,
  waivedNote,
  withTrailers,
  yieldConfigProblems,
} from '../lib/core.mts';
import {
  JOBS_DIR,
  PROSE_FILE,
  ROOT,
  alive,
  errorCode,
  git,
  gitRaw,
  gitTry,
  jobDir,
  jobFiles,
  listJobIds,
  listJobs as listJobFiles,
  loadConfig,
  loadJob as findJobFile,
  loadLessons,
  readAtlas,
  readAtlasProseFile,
  readConfigAt,
  readNotesFile,
  readRunnerLock,
  readRunnerStateText,
  saveAtlas,
  saveAtlasProse,
  saveJob,
  saveLessons,
  saveNotes,
  savedJobIds,
  sh,
  shWithin,
  trackedFileBytes,
  withFileLock,
  withNotesLock,
  worktreeSources,
  writeJobFile,
} from '../lib/env.mts';
import { detectSetup, readCheckRun, readReports, resolveChecks, runChecks, tail } from '../lib/checks.mts';
import { HostError, attempt, baseBranchOf, openCodeHost, openTracker } from '../lib/hosts.mts';
import { dig, isOneOf, isPlain, isWhole, lookup, timeOf } from '../lib/core/values.mts';
import type { Dirent, Stats } from 'node:fs';
import type { Attempt, HostFeedback, OpenTicket, OpenedPull } from '../lib/hosts.mts';
import type { Correction, PullFeedback } from '../lib/core/corrections.mts';
import type { PickDecision, PickState, PlanCandidates, PlanRun, PlannerConfig } from '../lib/core/planner.mts';
import type { GateCheck, HistoryEntry, Job, JobClaim, JobVerdict, LastGate } from '../lib/core/types.mts';
import type { PendingIssue, ReadyTicket, TicketId } from '../lib/core/tickets.mts';
import type { RecordFile } from '../lib/core/records.mts';
import type { Config, SlopConfig, Surface } from '../lib/core/config-types.mts';
import type { AttributedCommit, Attribution, CommitRecord, ConflictClassification, FileRecord, RefusedFile, RenderedFile, ReusedCheckRun, ScanResult } from '../lib/core/gate/index.mts';
import type { AddedReviewer, AddedSurface, BranchCheck, ReplacementDecision, RerouteAdded, SizeReason } from '../lib/core/routing/index.mts';
import type { CheckResult, CheckSpec } from '../lib/checks.mts';
import type { RegressionPlan } from '../lib/core/regression.mts';
import type { TestResults } from '../lib/core/results.mts';
import type { DetectedSloppy, RepoSize, SpendCause, SpendGroup, SpendReport, SpendRules, SpendVerdict, UsageBucket, UsagePass } from '../lib/core/spend/index.mts';
import type { BaseCheckDecision, BaseCheckFacts, HeadPinDecision, HostMergeDecision, HostPending } from '../lib/core/host.mts';
import type { LessonSetFile, PromotionTicket, RetroBatch } from '../lib/core/memory/index.mts';
import type { AcceptedFields } from '../lib/core/plan.mts';
import type { AtlasBuild, AtlasRefresh, JobAtlas, JobNotes, NoteChange, ProseChange, ProseRecord, ResearchNote } from '../lib/core/context/index.mts';
import type { NextStep } from '../lib/core/next/index.mts';
import type { EarlierGrillItems, RestatedItem, SpecScope } from '../lib/core/grill/index.mts';
import type { PlanCaller, Probe } from '../lib/core/spec/index.mts';
import type { ShResult, Tracked } from '../lib/env.mts';

/** Sloppy work a code check caught, as detectedSloppy gives it. */
type SloppyItem = DetectedSloppy;

/** One run of the regression command, with its per-test results. */
type RegressionRunResult = ShResult & { perTest: TestResults };

/** The regression check's base run when the project's setup failed. */
interface SetupFailed {
  setupFailed: { cmd: string; code: number };
}

/** One shared job record as sharedRecords reads it: job and shared are null when unreadable. */
interface SharedRecord {
  id: string;
  ref: string;
  job: JobRecord | null;
  shared: { instance?: unknown } | null;
}

/** A flag's value: the text after it, or true when it is bare. */
type FlagValue = string | true;

/** A flag's value as text: a bare flag reads as "true", as a template prints it. */
const flagText = (v: FlagValue | undefined): string | undefined => (v === undefined ? undefined : String(v));

/** One ticket of tickets.json as split reads it, once validateTickets has checked its shape. */
interface SplitInput {
  title: string;
  body: string;
  dependsOn: unknown[];
  classification: unknown;
}

/** The command line as parseArgs reads it. */
interface Args {
  _: string[];
  flags: Record<string, FlagValue>;
  /** Every flag in command-line order; absent when a command is run on behalf of a ticket comment (quietly). */
  repeated?: [string, FlagValue][];
}

/**
 * A job as job.json holds it, once read. Every job.json this script writes has these fields from its first save
 * (startJob); the others may be missing in a job an older factory wrote, and are read where they are used.
 */
/**
 * The job's worktree folder. Only a finished job adopted or restored from another instance has none (null), and such
 * a job never reaches a stage that works in one.
 */
function worktreeOf(job: JobRecord): string {
  if (job.worktree === null) throw new Error(`Job ${job.id} has no worktree.`);
  return job.worktree;
}

type JobRecord = Job & {
  id: string; history: HistoryEntry[]; stage: string; worktree: string | null; branch: string; base: string; baseRef: string; round: number; specRound: number; gateFailures: number;
  verdicts: Record<string, Record<string, JobVerdict>>; reviewers: StoredReviewer[]; usage: unknown[]; surfaces: unknown[];
};

/** A reviewer as a job stores it: its name, and the model it runs on. */
interface StoredReviewer {
  name: string;
  model?: unknown;
}

/** Is `r` a reviewer as a job stores it? */
const isStoredReviewer = (r: unknown): r is StoredReviewer => isPlain(r) && typeof r.name === 'string';

/** Is `x` a job as job.json holds it? Only the fields JobRecord requires are checked; every other field is read where it is used. */
function isJobRecord(x: unknown): x is JobRecord {
  return isPlain(x) && typeof x.id === 'string' && Array.isArray(x.history) && typeof x.stage === 'string' && (typeof x.worktree === 'string' || x.worktree === null)
    && typeof x.branch === 'string' && typeof x.base === 'string' && typeof x.baseRef === 'string' && typeof x.round === 'number' && typeof x.specRound === 'number'
    && typeof x.gateFailures === 'number' && isPlain(x.verdicts) && Array.isArray(x.reviewers) && x.reviewers.every(isStoredReviewer)
    && Array.isArray(x.usage) && Array.isArray(x.surfaces);
}

/** `x` read from a job.json, or a TypeError when it is not a job: the one place job state from disk is narrowed. */
function asJob(x: unknown): JobRecord {
  if (!isJobRecord(x)) throw new TypeError(`a job.json is not a job this script wrote: ${JSON.stringify(dig(x, 'id') ?? null)} lacks one of id, history, stage, worktree, branch, base, baseRef, round, specRound, gateFailures, verdicts, reviewers, usage and surfaces`);
  return x;
}

/** A job as the list of all jobs gives it: any job.json with an id. The commands that read every job read each field where they use it. */
type ListedJob = Job & { id: string };

/** Is `x` a job.json the job list can hold: an object with a string id? */
const isListedJob = (x: unknown): x is ListedJob => isPlain(x) && typeof x.id === 'string';

/** Every job.json under factory/jobs (env's listJobs), or a TypeError naming one that has no id. */
function listJobs(): ListedJob[] {
  return listJobFiles().map((x) => {
    if (!isListedJob(x)) throw new TypeError(`a job.json under factory/jobs has no id: ${JSON.stringify(dig(x, 'title') ?? null)}`);
    return x;
  });
}

/**
 * The job a full id or an issue number names, as the job list holds it: for the commands that only read a job
 * (status, next), which also show a record an earlier factory or a hand wrote with fewer fields.
 */
function loadListed(ref: unknown, jobs?: readonly ListedJob[]): ListedJob {
  const job = jobs === undefined ? findJobFile(ref) : findJobFile(ref, jobs);
  if (!isListedJob(job)) throw new TypeError(`a job.json under factory/jobs has no id: ${JSON.stringify(dig(job, 'title') ?? null)}`);
  return job;
}

/** The job a full id or an issue number names (env's loadJob), narrowed to a job. */
function loadJob(ref: unknown, jobs?: readonly ListedJob[]): JobRecord {
  return asJob(jobs === undefined ? findJobFile(ref) : findJobFile(ref, jobs));
}

/**
 * Is `x` the factory's config as loadConfig gives it: DEFAULT_CONFIG with factory.config.json laid over it? Only that it
 * is an object is checked here; the blocks a wrong value would break are checked by the config problems below, which
 * stop the script, and every other value is read as the file gives it, as before the script was typed.
 */
function isConfig(x: unknown): x is Config {
  return isPlain(x);
}

const loaded = loadConfig();
if (!isConfig(loaded)) throw new TypeError('factory/factory.config.json must hold one JSON object.');
const cfg = loaded;
const SELF = 'node factory/bin/job.mjs';
// The gate's problem line when a function-contract finding blocks (#446).
const CONTRACT_PROBLEM = 'Exported functions or classes were added or changed without a valid contract block, or a contract tag names no criterion of spec.md (listed under "Function contracts"). Add the block the function-contracts skill describes; do not remove the export or the tag to get past the check.';
// The gate's problem line when a strict-compiler finding blocks.
const EVIDENCE_PROBLEM = 'An acceptance criterion is proved by a test that did not run and pass in the gate\'s checks, or by a test file with no test name quoted (listed under "Acceptance criteria tests"). Make each quoted test run and pass, and quote each test\'s name exactly as its file writes it.';
const DUPLICATION_PROBLEM = 'The diff copies code that already exists in the repository (listed under "Duplicated code"). Reuse the existing code, or move what both places need into one shared function, instead of copying it. A human who must keep a copy sets duplication.mode to flag or off in factory.config.json.';

/**
 * The duplication check's input: the text of each tracked source file duplicationSourcePaths picks, read from the
 * worktree (the gate has found it clean and at the gated commit), each at most DUPLICATION_LIMITS.bytes; a file it
 * cannot read is left out. Writes nothing.
 */
function duplicationTexts(wt: string, tracked: unknown): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const path of duplicationSourcePaths(tracked, cfg)) {
    try {
      const full = join(wt, path);
      if (statSync(full).size <= DUPLICATION_LIMITS.bytes) out[path] = readFileSync(full, 'utf8');
    } catch { /* unreadable: left out */ }
  }
  return out;
}

const STRICT_PROBLEM = 'The changed TypeScript, C# or Python code is compiled or type-checked with safety checks off, or no check runs the checker (listed under "Compiler strictness"). Turn the settings on and fix what the checker then reports, or add a check that runs it. Do not weaken a setting; a human who must keep them off sets strictCompiler to flag or off in factory.config.json.';

/** `{ _, flags, repeated }`: the words, each flag's last value (true when bare), and every flag occurrence as a `[flag, value]` pair in command-line order. */
function parseArgs(argv: readonly string[]): Args {
  const repeated: [string, FlagValue][] = [];
  const out: Args = { _: [], flags: {}, repeated };
  const set = (flag: string, value: FlagValue): void => { out.flags[flag] = value; repeated.push([flag, value]); };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    const next = argv[i + 1];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) set(a.slice(2, eq), a.slice(eq + 1));
      else if (next !== undefined && !next.startsWith('--')) { set(a.slice(2), next); i++; }
      else set(a.slice(2), true);
    } else out._.push(a);
  }
  return out;
}

// While a command runs on behalf of a ticket comment, its output is captured instead of printed.
let sink: string[] | null = null;
function fail(msg: string): never { if (sink) throw new Error(msg); console.error(`ERROR: ${msg}`); process.exit(1); }
function say(msg: string): void { if (sink) sink.push(msg); else console.log(msg); }

// Where tickets live and where pull requests are opened, as the config chooses; an unknown type stops every command here.
const hostProblems = [...acceptanceConfigProblems(cfg), ...mutationConfigProblems(cfg), ...yieldConfigProblems(cfg), ...hostChoice(cfg).problems, ...teamConfigProblems(cfg), ...coordinatorConfigProblems(cfg), ...recordsConfigProblems(cfg), ...contractsConfigProblems(cfg), ...strictCompilerConfigProblems(cfg), ...duplicationConfigProblems(cfg), ...growthConfigProblems(cfg), ...evidenceConfigProblems(cfg), ...specSizeConfigProblems(cfg), ...learningConfigProblems(cfg), ...customReviewerProblems(cfg)];
// A custom reviewer with no rules file would run with nothing to judge by (#483).
for (const [name] of customReviewers(cfg)) if (!existsSync(join(ROOT, customReviewerPath(name)))) hostProblems.push(`routing.custom names the reviewer "${name}", but ${customReviewerPath(name)} is missing: write its rules there, or remove it from routing.custom.`);
if (hostProblems.length) fail(hostProblems.join(' '));
const tracker = openTracker(cfg);
const codeHost = openCodeHost(cfg);

const LABEL_RUNNING = `${dig(cfg, 'label')}:running`;
const LABEL_HUMAN = `${dig(cfg, 'label')}:needs-human`;

/** Is `stage` one of the stages a job ends in? */
const isTerminal = (stage: unknown): boolean => isOneOf(TERMINAL, stage);

/** Labels are how the ticket tracker shows a human, and any other factory, what a ticket is doing. */
function label(job: Job, add: readonly string[], remove: readonly string[] = []): void {
  if (!job.issue || !tracker.enabled) return;
  for (const l of remove) tracker.removeLabel(job.issue, l);
  for (const l of add) tracker.addLabel(job.issue, l);
}

function transition(job: JobRecord, stage: string, note?: string | null): void {
  const was = job.stage;
  if (stage === 'needs-human' && was !== 'needs-human') label(job, [LABEL_HUMAN]);
  if (was === 'needs-human' && stage !== 'needs-human') label(job, [], [LABEL_HUMAN]);
  if (isTerminal(stage)) label(job, [], [LABEL_RUNNING, LABEL_HUMAN]);
  if (isTerminal(stage) && job.claim && job.issue != null) releaseClaim(job.issue, job.claim);
  // A wait for the host's checks exists only while the job is in approve.
  if (was === 'approve' && stage !== 'approve') {
    delete job.checksWait;
    if (job.waitingFor === 'checks') job.waitingFor = null;
  }
  if (job.stage !== stage) job.prevStage = job.stage;
  job.stage = stage;
  job.history.push({ stage, at: new Date().toISOString(), ...(note ? { note } : {}), ...byWorker() });
  // A finished job that went wrong somewhere (mistakes or sloppy work) owes the factory a lesson.
  // A merged job that went cleanly is still sampled now and then, to catch what every agent missed.
  if (isTerminal(stage)) job.learn = learnOnFinish(job, stage, Number(dig(cfg, 'memory', 'sampleCleanJobs')));
}

// ---------------------------------------------------------------- team claims (E6.1)

/** `{ by: <worker> }` when a coordinator's worker runs this command (FACTORY_WORKER, E6.6), so the record names it. */
function byWorker() {
  const w = process.env.FACTORY_WORKER;
  return isInstanceName(w) ? { by: w } : {};
}

/** This factory's instance name: FACTORY_INSTANCE, or one made once and kept in .factory/instance. */
function instanceName() {
  const named = process.env.FACTORY_INSTANCE;
  if (named !== undefined) {
    if (!isInstanceName(named)) fail('FACTORY_INSTANCE must be 1 to 64 letters, digits, ".", "_" or "-".');
    return named;
  }
  const file = join(ROOT, '.factory', 'instance');
  const kept = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  if (isInstanceName(kept)) return kept;
  const made = `factory-${randomBytes(4).toString('hex')}`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${made}\n`);
  return made;
}

/**
 * With team.claim on, claims the ticket for this instance before a job starts (E6.1): refuses when another instance
 * holds it, posts this instance's claim, reads the comments back and keeps the ticket only when that claim is the
 * earliest live one, releasing it otherwise, so two instances racing for one ticket never both build it. Returns
 * `{ instance, nonce }`, or null with team.claim off or no tracker.
 */
function takeClaim(issue: TicketId): JobClaim | null {
  // Under a coordinator's lease (FACTORY_LEASE, set by worker.mjs) the coordinator owns the ticket: no tracker claim.
  if (!dig(cfg, 'team', 'claim') || !tracker.enabled || process.env.FACTORY_LEASE) return null;
  const opts = () => ({ now: Date.now(), claimHours: claimHours() });
  const read = () => {
    const r = attempt(() => tracker.comments(issue));
    if (!r.ok) fail(`Could not read ticket ${ticketRef(issue)}'s comments to claim it: ${r.err}`);
    return r.value;
  };
  const me = instanceName();
  const before = claimHolder(read(), opts());
  if (before && before.instance !== me) fail(`Ticket ${ticketRef(issue)} is claimed by the factory instance ${before.instance}${before.at ? ` since ${before.at}` : ''}. Run queue again.`);
  // A claim of this instance's own that was never released (its run stopped): release it, so the new one can win.
  if (before) releaseClaim(issue, before);
  const nonce = randomBytes(6).toString('hex');
  tracker.comment(issue, hostText(null, `**Factory** instance \`${me}\` takes this ticket.\n\n${claimLine(me, nonce)}`));
  const holder = claimHolder(read(), opts());
  if (holder?.nonce === nonce) return { instance: me, nonce };
  releaseClaim(issue, { instance: me, nonce });
  return fail(`Ticket ${ticketRef(issue)} was claimed by the factory instance ${holder?.instance ?? 'another instance'} first. Run queue again.`);
}

/** team.claimHours, as teamConfigProblems has checked it, or its default. */
function claimHours(): number {
  const hours = dig(cfg, 'team', 'claimHours');
  return isWhole(hours) ? hours : DEFAULT_CLAIM_HOURS;
}

/** Posts the release of a claim; a failure is not thrown, and the claim goes stale after team.claimHours. */
function releaseClaim(issue: TicketId, claim: JobClaim): void {
  attempt(() => tracker.comment(issue, hostText(null, `**Factory** instance \`${claim.instance}\` releases this ticket.\n\n${releaseLine(claim.instance, claim.nonce)}`)));
}

// ---------------------------------------------------------------- job records (E1.1)

const RECORDS = recordsSettings(dig(cfg, 'records'));

/** `records` in the config as recordsConfigProblems has checked it (a wrong one stopped the script above), over its defaults. */
function recordsSettings(set: unknown): { enabled: boolean; branch: string } {
  const enabled = dig(set, 'enabled');
  const branch = dig(set, 'branch');
  return { enabled: typeof enabled === 'boolean' ? enabled : RECORDS_DEFAULTS.enabled, branch: typeof branch === 'string' ? branch : RECORDS_DEFAULTS.branch };
}

/** What storeRecord gives. */
interface StoredRecord {
  ok: boolean;
  commit: string | null;
  changed: boolean;
  pushed: boolean;
  err: string;
}

/**
 * Puts `files` ([{ name, text }]) at jobs/<id>/ on the records branch, replacing that folder and keeping every other
 * job's, with git plumbing in this checkout's object store (no checkout, no index). With `push`, builds on origin's tip
 * and pushes without force, rebuilding on a lost race up to three times. A tree equal to the tip's writes no commit.
 * Never throws: returns { ok, commit, changed, pushed, err }.
 */
function storeRecord(id: string, files: readonly RecordFile[], push: boolean): StoredRecord {
  const ref = `refs/heads/${RECORDS.branch}`;
  let err = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (push) gitTry(['fetch', '-q', 'origin', `+${ref}:refs/remotes/origin/${RECORDS.branch}`]);
      const remoteTip = push ? gitTry(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${RECORDS.branch}^{commit}`]) : { ok: false, code: null, out: '', err: '' };
      const localTip = gitTry(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
      const base = remoteTip.ok ? remoteTip.out : localTip.ok ? localTip.out : null;
      const blob = (text: string): string => gitIn(['hash-object', '-w', '--stdin'], text);
      const tree = (entries: readonly string[]): string => gitIn(['mktree'], entries.length ? `${entries.join('\n')}\n` : '');
      const listed = (spec: string): string[] => { const r = gitTry(['ls-tree', spec]); return r.ok ? r.out.split('\n').filter(Boolean) : []; };
      const named = (entry: string): string | undefined => entry.split('\t')[1];
      const jobTree = tree(files.map((f) => `100644 blob ${blob(f.text)}\t${f.name}`));
      const jobs = tree([...(base ? listed(`${base}:jobs`) : []).filter((e) => named(e) !== id), `040000 tree ${jobTree}\t${id}`]);
      const root = tree([...(base ? listed(base) : [`100644 blob ${blob('# Factory job records\n\nOne folder per job under jobs/, published when the job reaches a decision. Never merged into the code.\n')}\tREADME.md`]).filter((e) => named(e) !== 'jobs'), `040000 tree ${jobs}\tjobs`]);
      if (base && gitTry(['rev-parse', `${base}^{tree}`]).out === root) {
        if (!localTip.ok || localTip.out !== base) gitTry(['update-ref', ref, base]);
        return { ok: true, commit: base, changed: false, pushed: push, err: '' };
      }
      const commit = gitIn(['commit-tree', root, ...(base ? ['-p', base] : []), '-m', `Record of job ${id}`], '');
      gitIn(['update-ref', ref, commit], '');
      if (!push) return { ok: true, commit, changed: true, pushed: false, err: '' };
      const pushed = gitTry(['push', '-q', 'origin', `${commit}:${ref}`]);
      if (pushed.ok) return { ok: true, commit, changed: true, pushed: true, err: '' };
      err = pushed.err.split('\n')[0] ?? '';
    } catch (e) {
      return { ok: false, commit: null, changed: false, pushed: false, err: firstLine(e) };
    }
  }
  return { ok: false, commit: null, changed: false, pushed: false, err: err || 'the push lost three races' };
}

/**
 * Publishes the job's record (buildRecord, then storeRecord), saves `job.record`, and shows the record on the pull
 * request, or on the ticket of a finished job without one. Never throws and changes nothing else in the job; returns the
 * line for the command's output.
 */
function publishRecord(job: JobRecord): string {
  const decision = job.history.findLast((h) => typeof h.stage === 'string' && RECORD_STAGES.includes(h.stage));
  const at = new Date().toISOString();
  const push = Boolean(job.issue && codeHost.enabled && hasOrigin());
  let line: string;
  try {
    const dir = jobDir(job.id);
    const files: Record<string, string> = {};
    for (const name of existsSync(dir) ? readdirSync(dir).filter(isRecordFile) : []) {
      try { files[name] = readFileSync(join(dir, name), 'utf8'); } catch { /* unreadable: left out of the record */ }
    }
    const hostType = dig(cfg, 'codeHost', 'type');
    const link = push ? recordLink(job, RECORDS.branch, typeof hostType === 'string' ? hostType : undefined) : null;
    const where = link ?? `the branch ${RECORDS.branch} of this repository, at jobs/${job.id}/ (git show ${RECORDS.branch}:jobs/${job.id}/index.md)`;
    const built = buildRecord(job, files, { blank: (t) => hostText(job, t), scan: scanSecrets, where });
    const stored = storeRecord(job.id, built.files, push);
    const error = stored.ok ? null : hostText(job, stored.err).slice(0, 500);
    job.record = { decisionAt: decision?.at ?? null, at, branch: RECORDS.branch, commit: stored.commit, pushed: stored.pushed, link: stored.pushed ? link : null, withheld: built.withheld, pending: !stored.ok, error };
    const kept = built.withheld.length ? ` ${built.withheld.length} file(s) withheld by the secrets scan: ${built.withheld.map((w) => w.name).join(', ')}.` : '';
    line = stored.ok ? `Record published: ${link ?? where}.${kept}` : `Record not published: ${error}. Retry with: ${SELF} record ${job.id}`;
  } catch (e) {
    job.record = { decisionAt: decision?.at ?? null, at, branch: RECORDS.branch, commit: null, pushed: false, link: null, withheld: [], pending: true, error: hostText(job, firstLine(e)).slice(0, 500) };
    line = `Record not published: ${job.record.error}. Retry with: ${SELF} record ${job.id}`;
  }
  saveJob(job);
  if (job.record.pushed) {
    try {
      if (job.pr) refreshPullBody(job);
      else if (isTerminal(job.stage)) comment(job, `the job record is at ${job.record.link}`);
    } catch (e) { line += ` The pull request or ticket was not updated: ${firstLine(e)}.`; }
  }
  return line;
}

// ---------------------------------------------------------------- shared job state (E6.2)

/** Runs git with `input` on stdin; returns trimmed stdout, or throws with git's message. */
function gitIn(args: readonly string[], input: string): string {
  return execFileSync('git', args, { cwd: ROOT, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
}

/**
 * With team.share on, publishes each job this command saved to origin (E6.2): the job folder as one commit under
 * refs/factory/jobs/<id>, each file with the local roots blanked and none the secrets scan flags (shareDecision), and
 * the job's branch under refs/factory/work/<id> while it exists, so another instance can list the job and adopt it.
 * Never fails the command: a share that cannot be pushed is said and tried again at the job's next save.
 */
function shareSaved(): void {
  if (!dig(cfg, 'team', 'share') || !hasOrigin()) return;
  const saved = [...savedJobIds].filter((id) => isJobId(id) && existsSync(join(jobDir(id), 'job.json')));
  if (!saved.length) return;
  const instance = instanceName();
  const push: string[] = [];
  for (const id of saved) {
    const job = asJob(JSON.parse(readFileSync(join(jobDir(id), 'job.json'), 'utf8')));
    const roots = localRoots(job.worktree);
    const entries: string[] = [];
    for (const name of readdirSync(jobDir(id)).sort()) {
      if (!statSync(join(jobDir(id), name)).isFile()) continue;
      const raw = readFileSync(join(jobDir(id), name), 'utf8');
      // In JSON a path's backslashes are escaped, so its values are blanked one by one rather than its text.
      const text = name.endsWith('.json') ? blankJson(raw, roots) : blankRoots(raw, roots);
      if (!shareDecision(name, text, scanSecrets).share) continue;
      entries.push(`100644 blob ${gitIn(['hash-object', '-w', '--stdin'], text)}\t${name}`);
    }
    const sharedBy = JSON.stringify({ instance, at: new Date().toISOString() }, null, 2);
    entries.push(`100644 blob ${gitIn(['hash-object', '-w', '--stdin'], `${sharedBy}\n`)}\tshared.json`);
    const tree = gitIn(['mktree'], `${entries.sort((a, b) => String(a.split('\t')[1]).localeCompare(String(b.split('\t')[1]))).join('\n')}\n`);
    const commit = gitIn(['commit-tree', tree, '-m', `Factory job ${id} at ${job.stage}, shared by ${instance}`], '');
    gitTry(['update-ref', `${SHARE_REF}${id}`, commit]);
    push.push(`+${SHARE_REF}${id}:${SHARE_REF}${id}`);
    if (gitTry(['rev-parse', '--verify', '--quiet', `refs/heads/${job.branch}`]).ok) push.push(`+refs/heads/${job.branch}:${WORK_REF}${id}`);
    // A finished job's work ref goes: its branch is merged or dropped. A ref already gone is fine.
    else if (isTerminal(job.stage)) gitTry(['push', '-q', 'origin', `:${WORK_REF}${id}`]);
  }
  const pushed = gitTry(['push', '-q', 'origin', ...push]);
  if (!pushed.ok) say(`Could not share ${saved.join(', ')} with the team: ${pushed.err.split('\n')[0]}. The next save tries again.`);
}

/** JSON text with every string value's local roots blanked; text that is not JSON is blanked as text. */
function blankJson(raw: string, roots: readonly unknown[]): string {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return blankRoots(raw, roots); }
  const walk = (v: unknown): unknown => (typeof v === 'string' ? blankRoots(v, roots) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
  return `${JSON.stringify(walk(value), null, 2)}\n`;
}

/** Fetches every shared job record; returns `{ id, job, shared, ref }` for each, job and shared null when unreadable. */
function sharedRecords(): SharedRecord[] {
  const fetched = gitTry(['fetch', '-q', '--prune', 'origin', `+${SHARE_REF}*:${SHARE_REF}*`]);
  if (!fetched.ok) fail(`Could not fetch the team's jobs from origin: ${fetched.err.split('\n')[0]}`);
  const refs = gitTry(['for-each-ref', '--format=%(refname)', SHARE_REF]).out.split('\n').filter(Boolean);
  const read = (spec: string): unknown => { const r = gitTry(['show', spec]); try { return r.ok ? JSON.parse(r.out) : null; } catch { return null; } };
  const readJob = (spec: string): JobRecord | null => { const job = read(spec); return isJobRecord(job) ? job : null; };
  const readShared = (spec: string): { instance?: unknown } | null => { const shared = read(spec); return isPlain(shared) ? shared : null; };
  return refs.map((ref) => ref.slice(SHARE_REF.length)).filter(isJobId)
    .map((id) => ({ id, ref: `${SHARE_REF}${id}`, job: readJob(`${SHARE_REF}${id}:job.json`), shared: readShared(`${SHARE_REF}${id}:shared.json`) }));
}

/** Every failure along the way is kept: this is the raw material the factory learns from. */
function recordMistake(job: JobRecord, stage: string | null | undefined, kind: string, detail: unknown): void {
  job.mistakes = job.mistakes || [];
  job.mistakes.push({ stage, kind, detail: String(detail || '').slice(0, 500), round: job.round, at: new Date().toISOString() });
}

/**
 * Sloppy work a code check caught (detectedSloppy's items), kept for the per-stage rate in stats. Never posted; no save.
 * With `oncePerRound`, an item whose kind already has an entry for job.round is dropped.
 */
function recordSloppy(job: JobRecord, found: readonly SloppyItem[], { oncePerRound = false }: { oncePerRound?: boolean } = {}): void {
  const at = new Date().toISOString();
  const earlier: unknown[] = Array.isArray(job.sloppyWork) ? job.sloppyWork : [];
  const seen = (kind: unknown): boolean => oncePerRound && earlier.some((e) => dig(e, 'kind') === kind && dig(e, 'round') === job.round);
  const entries = found.filter(({ kind }) => !seen(kind)).map(({ kind, detail }) => sloppyEntry(kind, { round: job.round, at, detail }));
  job.sloppyWork = [...earlier, ...entries];
}

/**
 * Refuses the command with `message` after recording `found` on the job as it is on disk, so nothing else the refused
 * command changed is saved. A record that cannot be saved is named after the message; the refusal stands either way.
 */
function refuseSloppy(job: JobRecord, found: readonly SloppyItem[], message: string): never {
  try {
    const fresh = loadJob(job.id);
    recordSloppy(fresh, found);
    saveJob(fresh);
  } catch (e) {
    fail(`${message}\nThe sloppy-work record could not be saved (${dig(e, 'code') || 'error'}).`);
  }
  fail(message);
}

/** Why a command that needs one of `stages` cannot run on this job, or null. */
function stageRefusal(job: JobRecord, ...stages: string[]): string | null {
  return stages.some((s) => s === job.stage) ? null : `Job ${job.id} is in "${job.stage}", but this command needs: ${stages.join(' or ')}.\n${nextHint(job)}`;
}

function requireStage(job: JobRecord, ...stages: string[]): void {
  const refused = stageRefusal(job, ...stages);
  if (refused) fail(refused);
}

/** Posts on the job's issue. Every factory comment goes through here, and its whole text through hostText; it never throws. */
function comment(job: Job, body: unknown): void {
  if (!job.issue || !cfg.comments || !tracker.enabled) return;
  tracker.comment(job.issue, hostText(job, `**Factory** (job \`${job.id}\`): ${String(body ?? '')}`));
}

/**
 * Tells the job's ticket about its pull request (linkPull) or its merge (resolve). A failure, a tracker that cannot
 * do it yet included, is said and never thrown: the pull request or the merge it reports is already settled.
 */
function tellTicket(job: Job, what: string, fn: () => void): void {
  if (!job.issue || !tracker.enabled) return;
  try {
    fn();
  } catch (e) {
    say(`Could not ${what} on ticket ${ticketRef(job.issue)}: ${firstLine(e)}.`);
  }
}

/** The folders that must not leave the machine: the checkout, any `more` (a job's worktree), the temp folder and the home folder. */
function localRoots(...more: unknown[]): unknown[] {
  let home: string | undefined;
  try { home = homedir(); } catch { /* no home folder can be found: there is no home root to blank */ }
  return [ROOT, ...more, tmpdir(), home];
}

/** Text as it may leave the machine: the local roots (the checkout, the job's worktree when there is a job, the temp and home folders) blanked to `<root>`. Every body job.mjs posts to the host goes through here, and test/core.test.mjs fails on one that does not. */
function hostText(job: Job | null | undefined, text: unknown): string {
  return blankRoots(String(text ?? ''), localRoots(job?.worktree));
}

function hasOrigin() { return gitTry(['remote', 'get-url', 'origin']).ok; }

function changedFiles(job: JobRecord): string[] {
  const r = gitTry(['diff', '--name-only', `${job.baseRef}...HEAD`], worktreeOf(job));
  return r.ok ? r.out.split(/\r?\n/).filter(Boolean) : [];
}

/**
 * Every path the job's pinned head changes against the base, both sides of a rename, read in the main checkout so a
 * missing or broken worktree cannot hide a change. null when it cannot be read: approval then fails closed.
 */
function touchedPaths(job: Job): string[] | null {
  if (!job.baseRef || !job.lastGate?.head) return null;
  const r = gitRaw(['diff', '--name-only', '-z', '--no-renames', '--no-relative', '--no-color', '--no-ext-diff', `${job.baseRef}...${job.lastGate.head}`]);
  return r.ok ? r.out.split('\0').filter(Boolean) : null;
}

/** The product charter files on the base branch, read in the main checkout; null when the base cannot be listed. */
function baseCharter(job: Job): string[] | null {
  if (!charterGlobs(cfg).length) return [];
  if (!job.baseRef) return null;
  const r = gitRaw(['ls-tree', '-r', '-z', '--full-tree', '--name-only', job.baseRef]);
  return r.ok ? charterFiles(r.out.split('\0').filter(Boolean), cfg) : null;
}

function cleanupWorktree(job: JobRecord): void {
  if (job.worktree && existsSync(job.worktree)) gitTry(['worktree', 'remove', '--force', job.worktree]);
  gitTry(['worktree', 'prune']);
  gitTry(['branch', '-D', job.branch]);
}

/** Removes the regression check's base worktree at `path`, and prunes. Never throws: a folder left behind is removed by the next run. */
function removeRegressionBase(path: string): void {
  try { gitTry(['worktree', 'remove', '--force', path]); } catch { /* the next step removes the folder */ }
  try { rmSync(path, { recursive: true, force: true, maxRetries: 5 }); } catch { /* left for the next run's removal */ }
  try { gitTry(['worktree', 'prune']); } catch { /* the next run prunes again */ }
}

/**
 * The regression check's run on the base code: a detached worktree at `mergeBase`, beside the job's, with the plan's
 * test files from the `gated` commit laid over it and the project's setup run, then `plan.cmd` in it. Returns the run
 * (`{ code, out, ms }`) or `{ setupFailed: { cmd, code } }`. The worktree is removed on every path; a git error throws
 * as git throws it, and a file that cannot be written throws a message that names no local path.
 */
function regressionBase(job: JobRecord, mergeBase: string, gated: string, plan: RegressionPlan): RegressionRunResult | SetupFailed {
  const path = resolve(ROOT, cfg.worktreeDir, `${job.id}.base`);
  removeRegressionBase(path);
  git(['worktree', 'add', '--detach', path, mergeBase]);
  try {
    for (const file of plan.files) {
      const bytes = execFileSync('git', ['cat-file', 'blob', `${gated}:${file}`], { cwd: worktreeOf(job), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
      try {
        mkdirSync(dirname(join(path, file)), { recursive: true });
        writeFileSync(join(path, file), bytes);
      } catch (e) {
        throw new Error(`Could not lay the branch's test files over ${job.baseRef} at ${mergeBase.slice(0, 7)} for the regression check (${dig(e, 'code') || 'error'}).`);
      }
    }
    for (const cmd of cfg.setup === null ? detectSetup(path) : cfg.setup) {
      const r = sh(cmd, path);
      if (r.code !== 0) return { setupFailed: { cmd, code: r.code } };
    }
    return regressionRun(plan.cmd ?? '', path);
  } finally {
    removeRegressionBase(path);
  }
}

/** One run of the regression command in `dir`, with the per-test results read from its output or its `regression.results` reports. */
function regressionRun(cmd: string, dir: string | undefined): RegressionRunResult {
  const started = Date.now();
  const run = sh(cmd, dir);
  return { ...run, perTest: readTestResults({ out: run.out, ...readReports(String(dir), dig(cfg, 'regression', 'results'), started) }) };
}

/**
 * The regression check of a gate that reached its checks, with main's config: regressionPlan, the run on the branch,
 * then, when it passes, the run on the base code (regressionBase), and decideRegressionTest. A failing run's output goes
 * to `<stem>-regression-<side>.log` in the job folder. Returns the decision, its gate file sections and `record`, the
 * gate record's `regression` entry (null for a job that is not a bug).
 */
function regressionCheck(job: JobRecord, { gated, baseSha, nameStatus, stem }: { gated: string; baseSha: string; nameStatus: unknown; stem: string }) {
  const plan = regressionPlan({ type: job.type, nameStatus }, cfg);
  let mergeBase: string | null = null;
  let branchRun: RegressionRunResult | null = null;
  let baseRun: RegressionRunResult | SetupFailed | null = null;
  if (plan.rule === 'run') {
    branchRun = regressionRun(plan.cmd ?? '', worktreeOf(job));
    if (branchRun.code === 0) {
      mergeBase = git(['merge-base', gated, baseSha], worktreeOf(job));
      baseRun = regressionBase(job, mergeBase, gated, plan);
    }
  }
  const roots = [job.worktree, resolve(ROOT, cfg.worktreeDir, `${job.id}.base`)];
  const decision = decideRegressionTest({ plan, branch: branchRun, base: baseRun, baseRef: job.baseRef, baseSha: mergeBase ?? baseSha, roots });
  const sections = decision.section ? [decision.section] : [];
  const failed: [string, RegressionRunResult | SetupFailed | null] | null = decision.rule === 'fails-on-branch' ? ['branch', branchRun] : decision.rule === 'passes-on-base' ? ['base', baseRun] : null;
  if (failed) {
    const [side, run] = failed;
    const name = `${stem}-regression-${side}.log`;
    const out = String(dig(run, 'out') ?? '');
    try { writeJobFile(job, name, out); }
    catch (e) { throw new Error(`Could not write ${name} in the job folder (${dig(e, 'code') || 'error'}).`); }
    sections.push(renderCheckOutput({ cmd: plan.cmd, out }, join(jobDir(job.id), name)));
  }
  const ran = (run: RegressionRunResult | null): { code: number; ms: number } | null => (run ? { code: run.code, ms: run.ms } : null);
  const record = decision.rule === 'not-bug' ? null : {
    rule: decision.rule, files: plan.files, base: mergeBase, branch: ran(branchRun),
    baseRun: baseRun && 'setupFailed' in baseRun ? { setupFailed: baseRun.setupFailed } : ran(baseRun),
    ...(decision.byTest?.judged && { byTest: { reproduced: decision.byTest.reproduced.length, missing: decision.byTest.missing.length } }),
  };
  return { decision, sections, record, files: plan.files };
}

/**
 * The mutation check of a gate whose checks passed (#487): mutationPlan, one unmutated run of the test files, then each
 * mutant written into its file, run, and the file put back byte for byte (in a finally, so a crash cannot leave a mutant
 * behind). A mutant whose file is not a regular file inside the worktree, or no longer holds the line, is stale. A run
 * over its time limit (ten times the unmutated run, at least 30 seconds) counts as caught. Returns decideMutants' result.
 */
function mutationCheck(job: JobRecord, { diff, nameStatus }: { diff: unknown; nameStatus: unknown }) {
  const plan = mutationPlan({ risk: job.risk, diff, nameStatus }, cfg);
  if (plan.rule !== 'run') return decideMutants({ plan });
  const wt = resolve(worktreeOf(job));
  const first = sh(plan.cmd ?? '', wt);
  if (first.code !== 0) return decideMutants({ plan, baseline: first.code });
  const limit = Math.max(30000, first.ms * 10);
  const results = plan.mutants.map((m) => {
    const path = resolve(wt, m.file);
    if (!path.startsWith(wt + sep)) return { outcome: 'stale' };
    let original: Buffer;
    try {
      if (!lstatSync(path).isFile()) return { outcome: 'stale' };
      original = readFileSync(path);
    } catch { return { outcome: 'stale' }; }
    const text = original.toString('utf8');
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(eol);
    if (lines[m.line - 1] !== m.text) return { outcome: 'stale' };
    lines[m.line - 1] = mutatedLine(m);
    try {
      writeFileSync(path, lines.join(eol));
      return { outcome: shWithin(plan.cmd ?? '', wt, limit).code === 0 ? 'survived' : 'killed' };
    } finally {
      writeFileSync(path, original);
    }
  });
  return decideMutants({ plan, baseline: 0, results });
}

/**
 * The acceptance check of a gate that reached its checks (#488), for a job whose plan has acceptance tests and whose
 * tests were accepted: acceptancePlan, then each file's bytes read from the job folder and compared with the hash
 * `acceptance-done` recorded, laid over the worktree, run, and taken away again (in a finally, so a crash cannot leave
 * one behind). A path that is not inside the worktree, or is there as something other than a regular file it can put
 * back, is not laid over and its run counts as not run. A failing run's output goes to `<stem>-acceptance-<n>.log`.
 * Returns decideAcceptance's result plus `logs`, the gate file sections showing failing output.
 */
function acceptanceCheck(job: JobRecord, { noteText, stem }: { noteText: unknown; stem: string }) {
  const off = { ...decideAcceptance(null), logs: [] };
  const acceptedFiles = dig(job.acceptance, 'files');
  if (dig(job.plan, 'acceptance') !== true || !Array.isArray(acceptedFiles)) return off;
  const plan = acceptancePlan(acceptedFiles, cfg);
  if (plan.rule !== 'run') return { ...decideAcceptance({ plan }), logs: [] };
  const wt = resolve(worktreeOf(job));
  const states: Record<string, string> = {};
  const bytes: Record<string, Buffer> = {};
  for (const f of acceptedFiles) {
    try {
      const b = readFileSync(join(jobDir(job.id), ACCEPTANCE_DIR, f));
      bytes[f] = b;
      states[f] = sha256(b) === dig(job.acceptance, 'hashes', f) ? 'ok' : 'changed';
    } catch { states[f] = 'missing'; }
  }
  const logs: string[] = [];
  const results = plan.runs.map((run, i) => {
    const laid: { path: string; original: Buffer | null }[] = [];
    try {
      for (const f of run.files) {
        const path = resolve(wt, f);
        const laidBytes = bytes[f];
        if (!path.startsWith(wt + sep) || !laidBytes) return { error: 'not laid over' };
        let original: Buffer | null = null;
        try {
          const st = lstatSync(path);
          if (!st.isFile()) return { error: 'not laid over' };
          original = readFileSync(path);
        } catch (e) { if (dig(e, 'code') !== 'ENOENT') return { error: 'not laid over' }; }
        mkdirSync(dirname(path), { recursive: true });
        laid.push({ path, original });
        writeFileSync(path, laidBytes);
      }
      const r = sh(run.cmd ?? '', wt);
      if (r.code !== 0) {
        const name = `${stem}-acceptance-${i + 1}.log`;
        try { writeJobFile(job, name, String(r.out ?? '')); logs.push(renderCheckOutput({ cmd: run.cmd, out: String(r.out ?? '') }, join(jobDir(job.id), name))); }
        catch { /* the verdict still stands without its log */ }
      }
      return { code: r.code };
    } finally {
      for (const { path, original } of laid.reverse()) {
        try { if (original === null) unlinkSync(path); else writeFileSync(path, original); } catch { /* the uncommitted check of the next gate shows it */ }
      }
    }
  });
  return { ...decideAcceptance({ plan, results, disputed: acceptanceDisputes(noteText), files: states }), logs };
}

function blockJob(job: JobRecord, reason: string, waitingFor: string | null = null): void {
  transition(job, 'needs-human', reason);
  job.blockedReason = reason;
  job.waitingFor = waitingFor;
  comment(job, `needs a human. ${reason}`);
}

const NEXT_CTX = { self: SELF, jobsDir: JOBS_DIR };

/**
 * The retro hand-off for jobs waiting to be learned: for one job, its own lines as before batches existed; for more,
 * one retro over the batch, whose RESULT line names the jobs it covered. `jobs` holds the one job's record.
 */
function retroHandoff(ids: readonly string[], jobs: readonly ListedJob[]): string {
  const job = ids.length === 1 ? jobs.find((j) => j.id === ids[0]) : null;
  return renderRetroHandoff({ ids, model: cfg.models.approver, ...(job && { jobDir: jobDir(job.id), worktree: job.worktree, round: job.round }) }, NEXT_CTX);
}

/**
 * The retro batch as the jobs stand now. A job is saved before its hint is shown, so an unreadable job list must not
 * fail the command that saved it: the batch is then read from this job alone.
 */
function currentBatch(job: ListedJob): RetroBatch {
  try {
    return retroBatch(listJobs(), cfg);
  } catch {
    return retroBatch([job], cfg);
  }
}

/** What the orchestrator should do next for this job, as data (nextStep). `batch` is retroBatch's, if known. */
function stepOf(job: ListedJob, batch?: RetroBatch | null): NextStep {
  return nextStep(job, {
    config: cfg,
    jobDir: jobDir(job.id),
    now: Date.now(),
    batch: job.learn === 'pending' ? batch ?? currentBatch(job) : null,
    // Only a local split parent reads every job, to say how far its children got.
    localSplit: job.stage === 'split' && Array.isArray(job.tickets) ? localSplitStatus(job, listJobs()) : null,
  });
}

/** What the orchestrator should do next for this job, as NEXT: prose. This is what makes the factory resumable. */
function nextHint(job: ListedJob, batch?: RetroBatch | null): string { return renderNextStep(stepOf(job, batch), NEXT_CTX); }

/**
 * The earlier spec check items every rendered brief lists: grill-<r>.md of each round that still counts, read here
 * (null when it cannot be read: missing, a directory, no permission) and parsed by earlierGrillItems. Never throws.
 */
function earlierFor(job: JobRecord): EarlierGrillItems {
  const texts: Record<number, string | null> = {};
  for (const round of countedSpecRounds(job)) {
    try {
      texts[round] = readFileSync(join(jobDir(job.id), `grill-${round}.md`), 'utf8');
    } catch {
      texts[round] = null;
    }
  }
  return earlierGrillItems(job, texts);
}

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

/** Appends to job.settledSpecRounds that spec round job.specRound's spec check was settled `how` ('accepted' or 'answered'). */
function settleSpecRound(job: JobRecord, how: string): void {
  const earlier = Array.isArray(job.settledSpecRounds) ? job.settledSpecRounds : [];
  job.settledSpecRounds = [...earlier, { round: job.specRound, how, at: new Date().toISOString() }];
}

/**
 * A job file's text, null when it does not exist, or false when it cannot be read (a directory, no permission).
 * Never throws.
 */
function jobText(job: ListedJob, name: string): string | false | null {
  try {
    return readFileSync(join(jobDir(job.id), name), 'utf8');
  } catch (err) {
    return dig(err, 'code') === 'ENOENT' ? null : false;
  }
}

/**
 * The round 2+ spec check's scope for the brief: the spec and the design now and as the previous round checked them,
 * read here and decided by decideSpecScope. Null outside stage grill or before spec round 2. Never throws.
 */
function scopeFor(job: JobRecord): SpecScope | null {
  if (job.stage !== 'grill' || !(job.specRound >= 2)) return null;
  const since = job.specRound - 1;
  return decideSpecScope({
    job, previous: jobText(job, `spec-${since}.md`), current: jobText(job, 'spec.md'),
    designBefore: jobText(job, `design-${since}.md`), designNow: jobText(job, 'design.md'),
  }, cfg);
}

// ------------------------------------------------ lesson sets: the lessons a job reads, fixed when it is planned (#280)

const LESSON_SET_FILE = 'lessons.json';
const hasLessonSet = (job: JobRecord) => job.lessonSet !== undefined && job.lessonSet !== null;

/** Why a job's lesson set cannot be read, and how to repair it. */
const unreadableSet = (id: string, reason: string): string => `Job ${id}'s lesson set, factory/jobs/${id}/${LESSON_SET_FILE}, cannot be read: ${reason}. Repair it: unless the job already waits on a person, run ${SELF} block ${id}; then run ${SELF} feedback ${id} "<why>" --to intake, which clears the set, and the next intake accept makes a new one.`;

/**
 * The lessons a job reads: `{ ok: true, lessons }` from its lesson set, or from the live memory for a job without one
 * (whose read error throws, as loadLessons does); `{ ok: false, problem }` when the set cannot be read. Never the live
 * memory in place of a set: a spec check would pass against a list its brief never showed.
 */
function lessonsForJob(job: JobRecord): { ok: true; lessons: unknown } | { ok: false; problem: string } {
  if (!hasLessonSet(job)) return { ok: true, lessons: loadLessons() };
  const file = join(jobDir(job.id), LESSON_SET_FILE);
  let text: string | null = null;
  // A link or a directory reads as missing: job.mjs writes a plain file, and following a link could hang on a pipe.
  try { if (lstatSync(file).isFile()) text = readFileSync(file, 'utf8'); } catch { /* missing */ }
  const read = readLessonSet(text, job.lessonSet);
  return read.ok ? read : { ok: false, problem: unreadableSet(job.id, read.reason) };
}

/**
 * The lessons a brief lists: `lessons` when it is a list. The live memory may be anything its file holds; a brief from
 * one that is not a list throws, as reading it as a list did before this script was typed.
 */
function briefLessons(lessons: unknown): readonly unknown[] {
  if (!Array.isArray(lessons)) throw new TypeError('factory/memory/lessons.json is not a list of lessons.');
  return lessons;
}

/** The job's lesson set made from the memory now, for `facts` (type and surfaces). Fails when the memory cannot be read. */
function freezeLessons(facts: unknown): LessonSetFile {
  let lessons: unknown;
  // A parse error names no path; any other read error's message does, so only its code is printed.
  try { lessons = loadLessons(); } catch (e) { fail(`factory/memory/lessons.json cannot be read, so the job's lesson set cannot be made: ${e instanceof SyntaxError ? e.message : errorCode(e)}`); }
  if (!Array.isArray(lessons)) fail('factory/memory/lessons.json is not a list of lessons, so the job\'s lesson set cannot be made.');
  return lessonSet(lessons, facts, cfg);
}

/** Writes lessons.json and records its digest in job.lessonSet (job.json is the caller's to save). Returns null, or why it could not. */
function writeLessonSet(job: JobRecord, set: LessonSetFile): string | null {
  try { writeJobFile(job, LESSON_SET_FILE, set.text); } catch (e) { return `Could not write ${LESSON_SET_FILE} in factory/jobs/${job.id}: ${errorCode(e)}.`; }
  job.lessonSet = { at: new Date().toISOString(), count: set.count, sha256: set.sha256 };
  return null;
}

const ATLAS_MD = 'atlas.md';

/** Whether the job folder holds atlas.md as a regular file (lstat: a link or a directory is not). */
function hasAtlasFile(job: JobRecord) {
  try { return lstatSync(join(jobDir(job.id), ATLAS_MD)).isFile(); } catch { return false; }
}

/**
 * Writes atlas.md, the repo atlas checked against the job's worktree (jobAtlas), after removing any earlier one.
 * Nothing is read when atlas.maxBytes is 0, and the worktree is not read when there is no .factory/atlas.json. Never
 * throws: returns '' when it wrote atlas.md or there is nothing to write, else the report's line: the write or
 * jobAtlasNote sentence first, then the removal sentence, joined by one space, either alone when the other is empty.
 * It also reads factory/memory/atlas-prose.json when it reads the atlas; a store that cannot be read gives atlas.md
 * without prose and one more sentence in the line, after the others.
 */
function writeAtlasFile(job: JobRecord): string {
  let result: JobAtlas | { text: null; reason: 'error' };
  let proseNote = '';
  try {
    const stored = atlasLimit(cfg) === 0 ? undefined : readAtlas();
    let current: { path: string; sha256: string | null }[] = [];
    let prose: ProseRecord[] | null = null;
    if (stored !== undefined) {
      const read = proseStore();
      if (read.modules) prose = read.modules;
      else proseNote = `Recorded module prose was left out of atlas.md: factory/memory/atlas-prose.json cannot be read (${'code' in read ? read.code : read.problem}).`;
      if (!job.worktree) throw new Error('The job has no worktree.');
      current = trackedFileBytes(job.worktree, (files) => atlasModulePaths(files, cfg)).sources.map((s) => ({ path: s.path, sha256: atlasHash(s.bytes) }));
    }
    result = jobAtlas(stored, current, cfg, prose);
  } catch {
    result = { text: null, reason: 'error' };
  }
  let removed = '';
  try { unlinkSync(join(jobDir(job.id), ATLAS_MD)); } catch (e) { if (dig(e, 'code') !== 'ENOENT') removed = `An earlier atlas.md could not be removed (${errorCode(e)}).`; }
  let written = jobAtlasNote(result);
  if (typeof result.text === 'string') {
    try { writeJobFile(job, ATLAS_MD, result.text); } catch (e) { written = `atlas.md not written: it could not be written (${errorCode(e)}).`; }
  }
  return [written, removed, proseNote].filter(Boolean).join(' ');
}

/** The BRIEF_ROLES with a project guidelines file (#483), read from the job's worktree, or the main checkout before it has one. */
function guidelineRoles(job: JobRecord) {
  const base = job.worktree && existsSync(job.worktree) ? job.worktree : ROOT;
  return BRIEF_ROLES.filter((role) => { try { return lstatSync(join(base, customGuidelinePath(role))).isFile(); } catch { return false; } });
}

const PROFILE_MD = 'profile.md';

/** Whether the job folder holds profile.md as a regular file (lstat: a link or a directory is not). */
function hasProfileFile(job: JobRecord) {
  try { return lstatSync(join(jobDir(job.id), PROFILE_MD)).isFile(); } catch { return false; }
}

/**
 * The tracked files at a commit as [{ path, bytes }], from one `git ls-tree -r -l`, or null when git cannot list them.
 * Submodules and links have no size and are left out.
 */
function filesAt(ref: string): { path: string; bytes: number }[] | null {
  const r = gitTry(['ls-tree', '-r', '-l', '-z', '--full-tree', ref]);
  if (!r.ok) return null;
  return r.out.split('\0').flatMap((row) => {
    const tab = row.indexOf('\t');
    const size = tab < 0 ? NaN : Number(row.slice(0, tab).trim().split(/\s+/)[3]);
    return Number.isSafeInteger(size) ? [{ path: row.slice(tab + 1), bytes: size }] : [];
  });
}

/**
 * Writes profile.md, the project profile (projectProfile), once per job: from the files tracked at the job's base and
 * the base's last 50 commit subjects. A job folder that already holds it, a job with no base yet, or profile.maxBytes 0
 * writes nothing. Never throws: returns '' when it wrote profile.md or had nothing to write, else the report's line.
 */
function writeProfileFile(job: JobRecord) {
  if (hasProfileFile(job) || !job.baseRef || profileLimit(cfg) === 0) return '';
  try {
    const files = filesAt(job.baseRef);
    if (!files) return `profile.md not written: git could not list the files at ${job.baseRef}.`;
    const log = gitTry(['log', '-50', '--format=%s', job.baseRef]);
    const result = projectProfile({ files, subjects: log.ok ? log.out.split('\n') : [] }, cfg);
    if (typeof result.text !== 'string') return '';
    writeJobFile(job, PROFILE_MD, result.text);
    return '';
  } catch (e) {
    return `profile.md not written (${errorCode(e)}).`;
  }
}

const NOTES_MD = 'notes.md';

/** Whether the job folder holds notes.md as a regular file (lstat: a link or a directory is not). */
function hasNotesFile(job: JobRecord) {
  try { return lstatSync(join(jobDir(job.id), NOTES_MD)).isFile(); } catch { return false; }
}

/** The store's notes for notes.md: { ok: true, notes }, or { ok: false, why }, why being " (<code>)" or ": <problem>". */
function notesForBrief(): { ok: true; notes: ResearchNote[] } | { ok: false; why: string } {
  let text: string | null;
  try { text = readNotesFile(); } catch (e) { return { ok: false, why: ` (${errorCode(e)})` }; }
  const read = readNotes(text);
  return read.ok ? read : { ok: false, why: `: ${read.problem}` };
}

/**
 * Writes notes.md, the fresh research notes of factory/memory/notes.json ranked for this job (jobNotes), after removing
 * any earlier one. The store is read without the lock, and not at all when notes.maxBytes is 0. Never throws: returns
 * '' when it wrote notes.md or there is nothing to write, else the report's line: the read problem, the write failure
 * or jobNotesNote's sentence first, then the removal sentence, joined by one space, either alone when the other is empty.
 */
function writeNotesFile(job: JobRecord): string {
  let result: JobNotes | { text: null; reason: 'off' | 'error' } = { text: null, reason: 'off' };
  let problem = '';
  try {
    if (notesLimit(cfg) !== 0) {
      const read = notesForBrief();
      const issue = jobText(job, 'issue.md');
      if (read.ok) result = jobNotes(read.notes, { text: `${job.title}\n${typeof issue === 'string' ? issue : ''}`, now: new Date().toISOString() }, cfg);
      else problem = `notes.md not written: factory/memory/notes.json cannot be read${read.why}.`;
    }
  } catch {
    result = { text: null, reason: 'error' };
  }
  let removed = '';
  try { unlinkSync(join(jobDir(job.id), NOTES_MD)); } catch (e) { if (dig(e, 'code') !== 'ENOENT') removed = `An earlier notes.md could not be removed (${errorCode(e)}).`; }
  let written = problem || jobNotesNote(result);
  if (typeof result.text === 'string') {
    try { writeJobFile(job, NOTES_MD, result.text); } catch (e) { written = `notes.md not written: it could not be written (${errorCode(e)}).`; }
  }
  return [written, removed].filter(Boolean).join(' ');
}

/**
 * Writes the full brief.md and one brief-<role>.md per stage, while the job is not finished, from the job's lessons
 * (lessonsForJob). In stage grill from spec round 2 the full and grill briefs also carry scopeFor's spec scope. It
 * writes profile.md once (writeProfileFile), writes or removes atlas.md (writeAtlasFile), then notes.md (writeNotesFile), and
 * passes hasAtlasFile(job), hasNotesFile(job) and hasProfileFile(job) to the briefs, which then carry the "## Repo atlas",
 * "## Research notes" and "## Project profile" sections. A profile.md failure line goes before the atlas line. Returns
 * { problem, atlas, notes }: problem null, or the message saying why the job's lesson set cannot be read, in which case
 * atlas.md, notes.md and the brief files are left as they are; atlas writeAtlasFile's line or ''; notes writeNotesFile's
 * line or ''.
 */
function writeBrief(job: JobRecord): { problem: string | null; atlas: string; notes: string } {
  if (isTerminal(job.stage)) return { problem: null, atlas: '', notes: '' };
  const read = lessonsForJob(job);
  if (!read.ok) return { problem: read.problem, atlas: '', notes: '' };
  const profile = writeProfileFile(job);
  const atlas = [profile, writeAtlasFile(job)].filter(Boolean).join(' ');
  const notes = writeNotesFile(job);
  const briefs = renderBriefs(job, briefLessons(read.lessons), cfg, baseCharter(job), earlierFor(job), scopeFor(job), hasAtlasFile(job), hasNotesFile(job), hasProfileFile(job), guidelineRoles(job));
  for (const [name, text] of Object.entries(briefs)) writeJobFile(job, name, text);
  return { problem: null, atlas, notes };
}

function report(job: JobRecord, headline: string): void {
  // A job over its spending cap is not handed its next agent stage: it waits for a human (budgetHold).
  const hold = budgetHold(job, cfg);
  if (hold) { blockJob(job, hold.reason, 'budget'); headline += `\n${hold.reason}`; }
  saveJob(job);
  // A decision is saved before its record is published, so a failed publication can never undo or half-write it.
  const published = RECORDS.enabled && isNewDecision(job) ? `\n${publishRecord(job)}` : '';
  const { problem, atlas, notes } = writeBrief(job);
  say(`${headline}${published}\n${problem ? `Briefs not rewritten. ${problem}\n` : ''}${atlas ? `${atlas}\n` : ''}${notes ? `${notes}\n` : ''}[${job.id}] stage=${job.stage} round=${job.round}\n${nextHint(job)}`);
}

// ---------------------------------------------------------------- commands

/** An issue as queue lists it: its id and title as the tracker gave them. */
interface QueueIssue {
  number: TicketId;
  title: unknown;
}

/** Does a listed ticket have an id a ticket can have (a number or a string)? */
const hasTicketId = <T extends { id: unknown }>(t: T): t is T & { id: TicketId } => typeof t.id === 'number' || typeof t.id === 'string';

/** A ticket's labels as the tracker gave them, as a list: what is not a list holds none. */
const labelsOf = (labels: unknown): unknown[] => (Array.isArray(labels) ? labels : []);

/** The commands, by the name typed on the command line. */
const commands: Record<string, (args: Args) => void> = {};

/** Runs another command with its output captured, for work done on behalf of a ticket comment. */
function quietly(name: string, args: Args): { ok: boolean; out: string } {
  const out: string[] = [];
  sink = out;
  try {
    const command = commands[name];
    if (command === undefined) throw new TypeError(`No command is named "${name}".`);
    command(args);
    return { ok: true, out: out.join('\n') };
  } catch (e) { return { ok: false, out: String(dig(e, 'message')) }; } finally { sink = null; }
}

/** What readTracker did for a trusted ticket comment. */
interface TrackerAction {
  job: string;
  by: unknown;
  action: string;
  ok: boolean;
  result: string | undefined;
}

/**
 * A trusted human answered a waiting job, or vetoed a running pick, in a ticket comment: act on it. With `veto`, only a
 * reject is acted on, read from every comment after the job's first own comment; other commands are left unmarked.
 */
function readTracker(job: JobRecord, veto = false): TrackerAction | null {
  const issue = job.issue;
  if (issue === null || issue === undefined) return null;
  const r = attempt(() => tracker.comments(issue));
  if (!r.ok) return null;
  const comments = r.value;
  const startsWith = (body: unknown, head: string): boolean => typeof body === 'string' && body.startsWith(head);
  // Only what was said after the factory last spoke on the ticket (for a veto, after its first comment for this job, so
  // a reject between two steps is not hidden). Going by position avoids trusting this machine's clock to agree with the tracker's.
  const own = veto ? comments.findIndex((c) => startsWith(c.body, `**Factory** (job \`${job.id}\`)`)) : comments.findLastIndex((c) => startsWith(c.body, '**Factory**'));
  const since = timeOf((veto ? job.history[0] : job.history.at(-1))?.at);
  for (const c of comments.slice(own + 1)) {
    if (own < 0 && timeOf(c.createdAt) <= since) continue;
    if (c.id === job.trackerSeen || !trustedComment(c, cfg)) continue;
    const cmd = parseTrackerCommand(c.body, cfg.tracker.commandPrefix);
    if (!cmd || (veto && cmd.action !== 'reject')) continue;
    // A veto is read after other commands may have saved the job: mark the comment seen on the job as it is now.
    let seen = job;
    if (veto) {
      try { seen = loadJob(job.id); } catch { return null; }
    }
    seen.trackerSeen = c.id;
    saveJob(seen);
    const args: Args = { _: cmd.action === 'feedback' ? [job.id, cmd.text] : [job.id], flags: cmd.action === 'reject' ? { reason: cmd.text || 'Rejected on the ticket' } : {} };
    const done = quietly(cmd.action === 'approve' ? 'approve-human' : cmd.action, args);
    return { job: job.id, by: c.author, action: cmd.action, ok: done.ok, result: done.out.split('\n')[0] };
  }
  return null;
}

commands.queue = () => {
  let jobs = listJobs();
  const fromTracker: TrackerAction[] = [];
  if (tracker.enabled) for (const j of jobs.filter((x) => x.stage === 'needs-human' && x.issue)) { const t = readTracker(asJob(j)); if (t) fromTracker.push(t); }
  jobs = listJobs();
  const planner = plannerChoice(cfg);
  // The ticket veto of a running pick (#385): a reject on its issue stops it in any stage but approve.
  const pick = planner.planner.enabled && tracker.enabled ? currentPick(jobs) : null;
  const picked = isJobRecord(pick) ? pick : null;
  if (picked?.issue && !isTerminal(picked.stage) && picked.stage !== 'approve') {
    const t = readTracker(picked, true);
    if (t) { fromTracker.push(t); jobs = listJobs(); }
  }
  // A job resumed here after an interruption is held at its cap as report would hold it.
  for (const j of jobs) {
    const hold = budgetHold(j, cfg);
    if (hold) { const held = asJob(j); blockJob(held, hold.reason, 'budget'); saveJob(held); }
  }
  const spend = instanceBudget(jobs, cfg);
  const spent = instanceStop(spend);
  const active = jobs.filter((j) => !isTerminal(j.stage));
  const running = jobs.filter(countsAsRunning).map(asJob);
  // Local splits work with the tracker off: their tickets become local jobs once every dependency merged.
  const pendingTickets: { parent: string; key: string; title: string | undefined }[] = [];
  const ticketCandidates: ReadyTicket[] = [];
  const localBlocked: { parent: string; key: string; title: string | undefined; waitingOn: unknown }[] = [];
  const tracking: { id: string; title: unknown; summary: unknown }[] = [];
  for (const p of jobs) {
    const s = localSplitStatus(p, jobs);
    if (!s?.open) continue;
    tracking.push({ id: p.id, title: p.title, summary: s.summary });
    for (const t of s.tickets) {
      if (t.state === 'ready') {
        pendingTickets.push({ parent: p.id, key: t.key, title: t.title });
        ticketCandidates.push({ parent: p.id, key: t.key, title: t.title, files: pathsIn(p.tickets?.find((x) => x.key === t.key)?.body) });
      }
      if (t.state === 'waiting') localBlocked.push({ parent: p.id, key: t.key, title: t.title, waitingOn: t.waitingOn });
    }
  }
  let pending: QueueIssue[] = [];
  const issueCandidates: PendingIssue[] = [];
  const blocked: (QueueIssue & { waitingOn: TicketId[] })[] = [];
  const claimedElsewhere: QueueIssue[] = [];
  let warning: string | null = null;
  if (tracker.enabled) {
    const r = attempt(() => tracker.readyTickets());
    if (r.ok) {
      const mine = new Set(active.map((j) => j.issue).filter(Boolean));
      const all = attempt(() => tracker.openTicketIds());
      const open = new Set(all.ok ? all.value : []);
      const finished = new Set(jobs.filter((j) => isTerminal(j.stage)).map((j) => j.issue).filter(Boolean));
      // In team mode each person's factory takes only the tickets assigned to them (E6.1); an unreadable list offers none.
      const assigned = dig(cfg, 'team', 'assignedOnly') ? attempt(() => tracker.assignedToMe()) : null;
      if (assigned && !assigned.ok) warning = `Could not read the tickets assigned to you, so none is offered: ${assigned.err}`;
      const mineOnly = assigned ? new Set(assigned.ok ? assigned.value : []) : null;
      for (const i of r.value.filter(hasTicketId).sort((a, b) => compareTicketIds(a.id, b.id))) {
        if (mine.has(i.id)) continue;
        if (mineOnly && !mineOnly.has(i.id)) continue;
        // The tracker's label search lags by a few seconds. For a ticket this factory already
        // finished with, ask for the ticket itself before believing it is queued again.
        if (finished.has(i.id)) {
          const now = attempt(() => tracker.ticketStatus(i.id));
          if (!now.ok) continue;
          const fresh = now.value;
          if (!fresh.open || !labelsOf(fresh.labels).includes(cfg.label)) continue;
          i.labels = fresh.labels;
        }
        const entry: QueueIssue = { number: i.id, title: i.title };
        const waitingOn = parseDependencies(i.body).filter((d) => d !== i.id && open.has(d));
        // Another factory has this ticket. Two runs must never do the same work.
        if (labelsOf(i.labels).includes(LABEL_RUNNING)) claimedElsewhere.push(entry);
        else if (waitingOn.length) blocked.push({ ...entry, waitingOn });
        else {
          pending.push(entry);
          issueCandidates.push({ number: i.id, title: typeof i.title === 'string' ? i.title : undefined, files: pathsIn(`${i.title}\n${i.body ?? ''}`) });
        }
      }
    } else warning = `Could not read GitHub issues: ${r.err}`;
  }
  const firstRunning = running[0];
  if (firstRunning) {
    // A job started before role briefs existed has only brief.md until its next report: write the rest now; a job whose lesson set cannot be read is left as it is.
    const names = Object.keys(renderBriefs(firstRunning, [], cfg, []));
    for (const j of running) if (names.some((n) => !existsSync(join(jobDir(j.id), n)))) writeBrief(j);
  }
  const slots = Math.max(0, cfg.concurrency - running.length);
  // A running job's files: those its intake says it lands in, else those its issue names. Unreadable reads as none.
  const readOrNull = (file: string): string | null => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
  const runningFiles = running.map((j) => {
    const read = (name: string): string | null => readOrNull(join(jobDir(j.id), name));
    return { id: j.id, files: filesJobNames({ intake: read('intake.md'), issue: read('issue.md') }) };
  });
  const plan = planStarts({ readyTickets: ticketCandidates, pendingIssues: issueCandidates, slots, running: runningFiles });
  const stalled = stalledJobs(jobs);
  const unfiled = lessonsWithoutTicket();
  const batch = retroBatch(jobs, cfg);
  // A live headless orchestrator owns the queue; the skill reads this key and leaves the jobs alone.
  const runner = runnerLockState(readRunnerLock(), alive);
  // When none is live, why the last one stopped (its durable state, #127), so an idle factory still says why.
  const lastHeadless = runner.state === 'held' ? null : readRunnerState(readRunnerStateText(), Date.now()).lastRun;
  // At size 1 each job keeps its own hand-off, so the batch's next is the oldest job's.
  const learnBatch = { pending: batch.pending, size: batch.size, cap: batch.cap, due: batch.due, next: batch.due ? retroHandoff(batch.size === 1 ? batch.ids.slice(0, 1) : batch.ids, jobs) : null };
  const idle = !running.length && !plan.starts.length && !pending.length && !pendingTickets.length && batch.due !== true;
  const { key: plannerKey, problems: plannerProblems } = plannerQueue(planner, jobs, idle);
  say(JSON.stringify({
    concurrency: cfg.concurrency,
    freeSlots: slots,
    running: running.map((j) => { const step = stepOf(j); return { id: j.id, stage: j.stage, round: j.round, next: renderNextStep(step, NEXT_CTX), step, stalled: Object.hasOwn(stalled, j.id) }; }),
    ...(batch.pending ? { learnBatch } : {}),
    toLearn: jobs.filter((j) => j.learn === 'pending').map(asJob).map((j) => ({ id: j.id, mistakes: j.mistakes?.length, sloppy: sloppyTally(j).reduce((n, row) => n + row.count, 0), next: nextHint(j, batch) })),
    ...(unfiled.length ? { lessonsWithoutTicket: unfiled } : {}),
    needsHuman: active.filter((j) => j.stage === 'needs-human').map((j) => ({ id: j.id, title: j.title, reason: j.blockedReason })),
    pendingIssues: pending,
    ...(pendingTickets.length ? { pendingTickets } : {}),
    ...(blocked.length || localBlocked.length ? { blockedByDependencies: [...blocked, ...localBlocked] } : {}),
    ...(tracking.length ? { tracking } : {}),
    ...(claimedElsewhere.length ? { claimedElsewhere, claimedElsewhereNote: `These carry the "${LABEL_RUNNING}" label but have no job here. Another factory is working on them; if none is, remove the label to release them.` } : {}),
    ...(fromTracker.length ? { fromTracker } : {}),
    ...(plan.heldBack.length ? { heldBack: plan.heldBack } : {}),
    ...(spend.state === 'warn' || spend.state === 'stop' ? { budget: { state: spend.state, day: spend.day, month: spend.month, note: spent ?? 'Over the warning share of this checkout\'s budget.' } } : {}),
    ...(spend.problems.length ? { budgetProblems: spend.problems } : {}),
    startNow: spent ? [] : plan.starts.map((st) => (!('number' in st) ? `${SELF} create --parent ${st.parent} --ticket ${st.key}` : `${SELF} create ${st.number}`)),
    ...(warning ? { warning } : {}),
    ...(runner.state === 'held' ? { runner: { pid: runner.pid, since: runner.since } } : {}),
    ...(lastHeadless?.stopped ? { lastHeadlessRun: lastHeadless } : {}),
    ...(plannerKey ? { planner: plannerKey } : {}),
    ...(plannerProblems.length ? { plannerProblems } : {}),
  }, null, 2));
};

/** Lessons waiting for a check that have no tracker ticket, for queue. A memory that cannot be read lists none: queue never fails on it. */
function lessonsWithoutTicket(): { id: unknown; title: string | undefined }[] {
  let lessons: unknown;
  try { lessons = loadLessons(); } catch { return []; }
  return lessonsToFile(lessons, cfg).map((l) => ({ id: l.id, title: promotionTicket(l, cfg)?.title }));
}

// ---------------------------------------------------------------- the backlog planner (#385)

// Planning runs live in .factory/plans/P<n>/ (uncommitted): plan.json (written only here), backlog.md, the agent's
// ranking.json and plan.md. plan.lock keeps two plan commands apart, and a run's apply.lock two plan apply commands.
const PLANS_DIR = join(ROOT, '.factory', 'plans');
const RUN_NAME = /^P[1-9][0-9]{0,5}$/;
const PLAN_USAGE = 'Usage: plan  |  plan apply <run, such as P1> [--no-setup]';
const RANKING_MAX_BYTES = 262144;
const runDir = (id: string): string => join(PLANS_DIR, id);
const shownPath = (path: string): string => relative(ROOT, path).replaceAll('\\', '/');
const readTextOrNull = (file: string): string | null => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
const unreadableRun = (id: string): string => `Planning run ${id} has no readable plan.json; it is skipped.`;
const plannerHandoff = (id: string): string => renderPlannerHandoff({ run: id, dir: `.factory/plans/${id}`, model: cfg.models.planner }, NEXT_CTX);

/** The planning runs as planRuns reads them. */
interface PlanRuns {
  open: (PlanRun & { id: string }) | null;
  last: (PlanRun & { id: string }) | null;
  unreadable: string[];
  applying: string[];
  next: string;
}

/** A tracker error the planner prints or stores: one line, local folders blanked, at most 300 code units. */
function trackerError(e: unknown): string {
  const text = e instanceof HostError ? e.err : dig(e, 'message') ?? e;
  return hostText(null, String(text).replace(LINE_BREAKERS, ' ')).slice(0, 300);
}

/**
 * The planning runs: `{ open, last, unreadable, applying, next }`: the open run, the highest-numbered closed run, the ids
 * whose plan.json cannot be read, the ids whose folder holds apply.lock, and the next id. A missing .factory/plans, or one
 * that is not a folder, holds no runs; any other read error is thrown.
 */
function planRuns(): PlanRuns {
  let entries: Dirent[] = [];
  try {
    entries = readdirSync(PLANS_DIR, { withFileTypes: true });
  } catch (e) {
    const code = dig(e, 'code');
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw e;
  }
  const ids = entries.filter((d) => d.isDirectory() && RUN_NAME.test(d.name)).map((d) => d.name).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const runs: PlanRuns = { open: null, last: null, unreadable: [], applying: [], next: `P${ids.length ? Number(String(ids.at(-1)).slice(1)) + 1 : 1}` };
  for (const id of ids) {
    if (existsSync(join(runDir(id), 'apply.lock'))) runs.applying.push(id);
    const run = readPlanRun(readTextOrNull(join(runDir(id), 'plan.json')));
    if (!run) runs.unreadable.push(id);
    else if (run.state === 'open') runs.open ??= { ...run, id };
    else runs.last = { ...run, id };
  }
  return runs;
}

/** The open run `id`'s record; throws when it cannot be read or is already closed. */
function openRun(id: string): PlanRun {
  const run = readPlanRun(readTextOrNull(join(runDir(id), 'plan.json')));
  if (!run) throw new Error(`Planning run ${id} has no readable plan.json.`);
  if (run.state !== 'open') throw new Error(`Planning run ${id} is already closed (${run.state}).`);
  return run;
}

function writePlanRun(dir: string, record: PlanRun): void {
  const tmp = join(dir, `plan.json.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(tmp, join(dir, 'plan.json'));
}

/** The agent's ranking.json in `dir`: `{ text }` to give readRanking (null when missing), or `{ problem }`. */
function readRankingFile(dir: string): { text: string | null } | { problem: string } {
  const file = join(dir, 'ranking.json');
  let st: Stats;
  try {
    st = statSync(file);
  } catch (e) {
    return dig(e, 'code') === 'ENOENT' ? { text: null } : { problem: 'ranking.json cannot be read.' };
  }
  if (!st.isFile() || st.size > RANKING_MAX_BYTES) return { problem: `ranking.json is larger than ${RANKING_MAX_BYTES} bytes or not a regular file.` };
  try {
    return { text: readFileSync(file, 'utf8') };
  } catch {
    return { problem: 'ranking.json cannot be read.' };
  }
}

/**
 * Creates the lock file `path` (its folder first) and returns the function that removes it, or null when the lock is
 * already there. Any other failure ends the command with no lock left. An exit handler removes the lock if a fail
 * inside the command exits before its finally runs; a command killed by a signal leaves it for a person to delete.
 */
function holdLock(path: string): (() => void) | null {
  const cannot = (e: unknown): never => fail(`Could not create ${shownPath(path)} (${errorCode(e)}).`);
  try { mkdirSync(dirname(path), { recursive: true }); } catch (e) { cannot(e); }
  try {
    writeFileSync(path, `${process.pid}\n`, { flag: 'wx' });
  } catch (e) {
    if (dig(e, 'code') === 'EEXIST') return null;
    cannot(e);
  }
  const drop = () => rmSync(path, { force: true });
  process.once('exit', drop);
  return () => { process.removeListener('exit', drop); drop(); };
}

/** The planner's facts for an idle check: the candidates and the current pick, from one openTickets read. */
function plannerFacts(planner: PlannerConfig, jobs: readonly ListedJob[], tickets: readonly OpenTicket[]): { pick: PickState | null; candidates: PlanCandidates } {
  return { pick: pickState({ jobs, tickets, label: cfg.label }), candidates: planCandidates({ tickets, jobs, planner, label: cfg.label }) };
}

/** queue's `planner` key and `plannerProblems`. The open issues are read only when the queue is idle and no run is open; queue never fails on a planner read. */
function plannerQueue(choice: { planner: PlannerConfig; problems: string[] }, jobs: readonly ListedJob[], idle: boolean): { key: unknown; problems: string[] } {
  if (!choice.planner.enabled) return { key: null, problems: choice.problems };
  let runs: PlanRuns;
  try {
    runs = planRuns();
  } catch (e) {
    return { key: null, problems: [`.factory/plans cannot be read (${errorCode(e)}).`, ...choice.problems] };
  }
  const problems = [...runs.unreadable.map(unreadableRun), ...choice.problems];
  const facts = { planner: choice.planner, trackerOn: tracker.enabled, idle, forced: false, run: runs.open?.id ?? null, last: runs.last };
  let d = decidePlanner(facts);
  let pick: PickState | null = null;
  if (d.action === 'offer') {
    let tickets: OpenTicket[];
    try {
      tickets = tracker.openTickets();
    } catch (e) {
      return { key: { warning: `Could not read open issues: ${trackerError(e)}` }, problems };
    }
    const read = plannerFacts(choice.planner, jobs, tickets);
    pick = read.pick;
    d = decidePlanner({ ...facts, pick, key: read.candidates.key });
  }
  // decidePlanner says run-open only with an open run, pick-open only with a pick, and unchanged only with a last run.
  const { open, last } = runs;
  const shown = pick;
  const keys: Record<string, () => unknown> = {
    'run-open': () => (open ? { run: open.id, next: plannerHandoff(open.id) } : null),
    'pick-open': () => (shown ? { pick: { job: shown.job, issue: shown.issue, summary: shown.summary } } : null),
    unchanged: () => (last ? { unchanged: last.id } : null),
    'none-eligible': () => ({ eligible: 0 }),
    offer: () => ({ offer: `${SELF} plan` }),
  };
  const make = lookup(keys, d.action);
  return { key: make ? make() : null, problems };
}

commands.plan = ({ _, flags }) => {
  if (_[0] === 'apply') {
    const run = _[1];
    if (_.length !== 2 || run === undefined || !RUN_NAME.test(run)) fail(PLAN_USAGE);
    return applyPlan(run, flags);
  }
  if (_.length) fail(PLAN_USAGE);
  return startPlan();
};

/** plan: opens a planning run (backlog.md and plan.json in a new run folder), or shows the open one, or says why not. */
function startPlan(): void {
  const choice = plannerChoice(cfg);
  let runs: PlanRuns | null = null;
  if (choice.planner.enabled) {
    try { runs = planRuns(); } catch (e) { fail(`Could not read .factory/plans (${errorCode(e)}).`); }
  }
  for (const line of [...(runs?.unreadable ?? []).map(unreadableRun), ...choice.problems]) say(`Planner problem: ${line}`);
  const off = decidePlanner({ planner: choice.planner, trackerOn: tracker.enabled, forced: true });
  if (off.action === 'off') return say(`Nothing to plan: ${off.why}.`);
  const lock = join(PLANS_DIR, 'plan.lock');
  const release = holdLock(lock);
  if (!release) fail(`Planning run ${runs?.next} is being created by another command (${shownPath(lock)}). If none is running, delete that file and run plan again.`);
  try {
    runs = planRuns();
    const applying = runs.applying[0];
    if (applying) throw new Error(`Planning run ${applying} is being applied by another command (.factory/plans/${applying}/apply.lock). If none is running, delete that file and run plan again.`);
    if (runs.open) return say(`Planning run ${runs.open.id} is open.\n${plannerHandoff(runs.open.id)}`);
    let tickets: OpenTicket[];
    try { tickets = tracker.openTickets(); } catch (e) { throw new Error(`Could not read open issues: ${trackerError(e)}`); }
    const jobs = listJobs();
    const { pick, candidates } = plannerFacts(choice.planner, jobs, tickets);
    const d = decidePlanner({ planner: choice.planner, trackerOn: true, idle: true, forced: true, run: null, pick, last: runs.last, key: candidates.key });
    if (d.action !== 'offer') return say(`Nothing to plan: ${d.why}.`);
    const id = runs.next;
    const roadmapIssue = choice.planner.roadmap;
    const road = roadmapIssue === null ? undefined : tickets.find((t) => t.id === roadmapIssue);
    const roadmap = roadmapIssue === null ? null : road ? { issue: roadmapIssue, title: road.title, body: road.body } : { issue: roadmapIssue, missing: true };
    // The run folder appears whole: built under a temporary name, then renamed.
    const tmp = join(PLANS_DIR, `${id}.tmp`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp);
    writePlanRun(tmp, {
      version: 1, id, createdAt: new Date().toISOString(), state: 'open', key: candidates.key,
      candidates: candidates.eligible.map(({ issue, tier }) => ({ issue, tier })), appliedAt: null, pick: null, job: null, why: null,
    });
    writeFileSync(join(tmp, 'backlog.md'), renderBacklog({ run: id, eligible: candidates.eligible, ineligible: candidates.ineligible, roadmap, priorityLabels: choice.planner.priorityLabels, maxBytes: choice.planner.maxBytes }));
    try {
      renameSync(tmp, runDir(id));
    } catch {
      rmSync(tmp, { recursive: true, force: true });
      throw new Error(`Planning run ${id} already exists. Run plan again.`);
    }
    return say(`Planning run ${id} started with ${candidates.eligible.length} candidates.\n${plannerHandoff(id)}`);
  } finally {
    release();
  }
}

/**
 * plan apply <run>: code picks from the agent's ranking among the run's candidates that are still eligible, closes the
 * run, creates the pick's job (waiting for a person unless planner.autoPick), comments on the issue and labels it.
 */
function applyPlan(id: string, flags: Args['flags']): PlanRun | undefined {
  openRun(id);
  const choice = plannerChoice(cfg);
  const { autoPick } = choice.planner;
  if (!choice.planner.enabled) fail(`The planner is off (planner.enabled is false); planning run ${id} stays open.`);
  if (!tracker.enabled) fail(`The tracker is off; planning run ${id} stays open.`);
  const dir = runDir(id);
  const lock = join(dir, 'apply.lock');
  const release = holdLock(lock);
  if (!release) fail(`Planning run ${id} is being applied by another command (${shownPath(lock)}). If none is running, delete that file and run plan apply again.`);
  try {
    const run = openRun(id);
    const close = (decision: PickDecision, problems: readonly string[], over: Partial<PlanRun> = {}): PlanRun => {
      writeFileSync(join(dir, 'plan.md'), renderPlan({ run: id, decision, problems }));
      rmSync(join(dir, 'backlog.md'), { force: true });
      const closed: PlanRun = { ...run, state: decision.pick ? 'picked' : 'none', appliedAt: new Date().toISOString(), pick: decision.pick?.issue ?? null, job: null, why: decision.why, ...over };
      writePlanRun(dir, closed);
      if (!decision.pick) say(`Planning run ${id} closed with no pick: ${decision.why}.`);
      return closed;
    };
    let tickets: OpenTicket[];
    try {
      tickets = tracker.openTickets();
    } catch (e) {
      // The candidates cannot be read again, so this run never counts as the same candidates for the brake.
      return close({ pick: null, order: [], why: `could not read open issues: ${trackerError(e)}` }, [], { key: null });
    }
    const file = readRankingFile(dir);
    const { ranking, problems } = 'problem' in file ? { ranking: [], problems: [file.problem] } : readRanking(file.text, localRoots());
    const inRun = new Set(run.candidates.map((c) => c.issue));
    const eligible = planCandidates({ tickets, jobs: listJobs(), planner: choice.planner, label: cfg.label }).eligible.filter((e) => inRun.has(e.issue));
    const decision = decidePick({ eligible, ranking });
    const closed = close(decision, problems);
    if (!decision.pick) return undefined;
    const { issue } = decision.pick;
    say(`Planning run ${id} picked ${ticketRef(issue)}.${decision.why ? ` Code's rule: ${decision.why}.` : ''}`);
    const t = tickets.find((x) => x.id === issue);
    // decidePick picks only among the eligible tickets, read from these open issues.
    if (t === undefined) throw new TypeError(`The pick ${ticketRef(issue)} is not among the open issues.`);
    const url = t.url ?? null;
    const job = startJob({
      issue, url, title: typeof t.title === 'string' ? t.title : undefined, issueText: `# ${t.title}\n\n${url ? `${url}\n\n` : ''}${t.body || '(no description)'}`,
      setup: !flags['no-setup'], planned: null, extra: { pick: { plan: id, at: new Date().toISOString(), autoPick } },
      wait: autoPick ? null : { waitingFor: 'pick', reason: `Picked by planning run ${id}. Approve to start it, or reject to drop it.` },
    });
    writePlanRun(dir, { ...closed, job: job.id });
    comment(job, renderPickComment({ run: id, pick: decision.pick, total: decision.order.length, autoPick, why: decision.why, prefix: cfg.tracker.commandPrefix }));
    tracker.addLabel(issue, cfg.label);
    return undefined;
  } finally {
    release();
  }
}

/** A pre-scoped job's plan as startJob takes it: decideTicketIntake's stage and fields, the history note, and the intake.md text. */
interface PlannedStart {
  stage: string;
  fields: AcceptedFields;
  note: string;
  intakeText: string;
}

/** What startJob takes. */
interface StartInput {
  issue: TicketId | null;
  url: unknown;
  title: string | undefined;
  issueText: string;
  setup: boolean;
  planned?: PlannedStart | null;
  extra?: Job;
  wait?: { waitingFor: string; reason: string } | null;
}

/** A ticket's url as job.json keeps it: a string or null as the tracker gave it, and nothing (no key) for any other value. */
const urlOf = (v: unknown): string | null | undefined => (typeof v === 'string' || v === null ? v : undefined);

const CREATE_USAGE = 'Usage: create <issue-number>  |  create --title "..." [--body "..."]  |  create --parent <job> --ticket <key>';

commands.create = ({ _, flags }) => {
  if (flags.parent !== undefined || flags.ticket !== undefined) return createTicketJob({ _, flags });
  let issue: TicketId | null = null;
  let title: unknown = flags.title;
  let body: unknown = flags.body || '';
  let url: unknown = null;
  let planned: PlannedStart | null = null;
  if (_[0]) {
    const id = ticketId(String(_[0]));
    if (id === null) fail(CREATE_USAGE);
    issue = id;
    const jobs = listJobs();
    const existing = jobs.find((j) => j.issue === id && !isTerminal(j.stage));
    if (existing) return report(asJob(existing), `Job already exists for issue ${ticketRef(id)}.`);
    ({ title, body, url } = tracker.ticket(id));
    planned = trackerChildPlan(id, title, body, jobs);
  }
  if (!title || typeof title !== 'string') fail(CREATE_USAGE);
  startJob({ issue, url, title, issueText: `# ${title}\n\n${url ? `${url}\n\n` : ''}${body || '(no description)'}`, setup: !flags['no-setup'], planned });
};

/**
 * A tracker split's child is planned from the classification its parent job recorded (decideTrackerChildIntake); any other
 * issue runs intake. The decision reads the jobs; the issue body gives only its Factory-Source key (sourceKeyOf) for the recurrence check.
 */
function trackerChildPlan(issue: TicketId, title: unknown, body: unknown, jobs: readonly ListedJob[]): PlannedStart | null {
  const history = { self: { id: null, issue, sourceKey: sourceKeyOf(body) }, jobs, at: new Date().toISOString() };
  const decided = decideTrackerChildIntake(issue, jobs, cfg, history);
  if (!decided.skip) {
    if (decided.problems) say(`Issue ${ticketRef(issue)} starts at intake: ${decided.problems.join(' ')}`);
    return null;
  }
  const { key, parent } = decided;
  return {
    stage: decided.stage,
    fields: decided.fields,
    note: `intake skipped: ticket "${key}" was pre-scoped by job ${parent.id}`,
    intakeText: renderPrescopedIntake({ title, key, parentId: parent.id, parentTitle: parent.title, parentIssue: parent.issue, issue, classification: decided.classification }),
  };
}

/** create --parent <job> --ticket <key>: starts the local job for one ticket of a local split, once its dependencies merged. */
function createTicketJob({ _, flags }: Args): void {
  const { parent: ref, ticket: key } = flags;
  if (_.length || typeof ref !== 'string' || typeof key !== 'string') fail(CREATE_USAGE);
  const parent = loadJob(ref);
  const jobs = listJobs();
  const status = localSplitStatus(parent, jobs);
  if (!status) fail(`Job ${parent.id} is not split into local tickets.`);
  const byKey = new Map(status.tickets.map((t) => [t.key, t]));
  const t = byKey.get(key);
  if (!t) fail(`Job ${parent.id} has no ticket "${key}". Its tickets: ${status.tickets.map((x) => x.key).join(', ')}.`);
  if (t.child) {
    const child = jobs.find((j) => j.id === t.child);
    // localSplitStatus names a child only when it found that job among these.
    if (child === undefined) throw new TypeError(`Ticket "${key}"'s job ${t.child} is not among the jobs.`);
    const retry = child.stage === 'rejected' ? ' A rejected ticket is not retried; start a new job with create --title if it is still wanted.' : '';
    return say(`Job already exists for ticket "${key}": ${child.id} (stage ${child.stage}).${retry}\n${nextHint(asJob(child))}`);
  }
  if (t.state === 'waiting') {
    const deps = t.waitingOn.map((d) => { const dep = byKey.get(d); return dep?.child ? `${d} (${dep.child}, ${jobs.find((j) => j.id === dep.child)?.stage})` : `${d} (not started)`; });
    fail(`Ticket "${key}" cannot start yet: it waits on ${deps.join(', ')}.`);
  }
  if (t.state === 'dropped') fail(`Ticket "${key}" will not start: it depends on "${t.droppedBecause}", which was ${byKey.get(String(t.droppedBecause))?.state}.`);
  const entry = parent.tickets?.find((x) => x.key === key);
  // localSplitStatus read the ticket from these same tickets.
  if (entry === undefined) throw new TypeError(`Job ${parent.id} has no ticket "${key}".`);
  const issueText = `# ${t.title}\n\n${entry.body}\n\n---\nPart of job ${parent.id} (${parent.title}), ticket "${key}".`;
  // A ticket the decompose agent rated is planned now; one without a usable rating runs intake.
  const history = { self: { id: null, issue: null, sourceKey: sourceKeyOf(issueText) }, jobs, at: new Date().toISOString() };
  const decided = decideTicketIntake(entry, cfg, history);
  if (!decided.skip && decided.problems) say(`Ticket "${key}" starts at intake: ${decided.problems.join(' ')}`);
  const planned: PlannedStart | null = decided.skip ? {
    stage: decided.stage,
    fields: decided.fields,
    note: `intake skipped: ticket "${key}" was pre-scoped by job ${parent.id}`,
    intakeText: renderPrescopedIntake({ title: t.title, key, parentId: parent.id, parentTitle: parent.title, classification: entry.classification }),
  } : null;
  startJob({
    issue: null, url: null, title: t.title, setup: !flags['no-setup'], planned, issueText,
    extra: { parent: parent.id, ticket: key, dependsOn: (entry.dependsOn ?? []).map((d) => byKey.get(d)?.child) },
  });
}

/**
 * Claims the job's directory, cuts its worktree, and saves it in intake (or, for a pre-scoped ticket, planned at design or spec) before setup runs, and last, refreshes an existing repo atlas (refreshAtlasFile), whose failure adds one sentence to the report and never stops the job. A planned job's lesson set is made from the memory before the directory is claimed, and written with the job.
 * planned: null, or decideTicketIntake's stage and fields with the history note and the generated intake.md text.
 * It records the issue text's Factory-Source key as sourceKey (sourceKeyOf).
 * With `wait` ({ waitingFor, reason }), the job is saved in needs-human from its first save, with prevStage intake: a planner pick waiting for approval.
 * Returns the job.
 */
function startJob({ issue, url, title, issueText, setup, planned = null, extra = {}, wait = null }: StartInput): JobRecord {
  const spent = instanceStop(instanceBudget(listJobs(), cfg));
  if (spent) fail(spent);
  const lessons = planned ? freezeLessons(planned.fields) : null;
  const claim = issue ? takeClaim(issue) : null;
  const idBase = issue ? `${issue}-${slugify(title)}` : nextLocalId(listJobIds(), slugify(title));
  let id = idBase;
  for (let n = 2; existsSync(jobDir(id)); n++) id = `${idBase}-r${n}`;
  // The directory is the claim: two creates that picked the same id cannot both write it.
  mkdirSync(JOBS_DIR, { recursive: true });
  let claimError: string | null = null;
  try { mkdirSync(jobDir(id)); } catch (e) { claimError = errorCode(e); }
  if (claimError && claim && issue !== null) releaseClaim(issue, claim);
  if (claimError === 'EEXIST') fail(`Job ${id} is being created by another command. Run queue again.`);
  if (claimError) fail(`Could not claim the job directory for ${id}: ${claimError}`);
  // baseRef is the ref the job will merge into: origin/<base> for a job that gets a pull request, the local base otherwise.
  const remote = issue && codeHost.enabled && hasOrigin();
  // Only a job from a ticket asks the host for its default branch; a local job keeps origin/HEAD.
  const pick = baseBranchOf(cfg, codeHost, Boolean(remote));
  const base = pick.branch;
  if (remote) gitTry(['fetch', 'origin', base]);
  const baseRef = remote && gitTry(['rev-parse', '--verify', '--quiet', `origin/${base}`]).ok ? `origin/${base}` : base;
  const branch = `factory/${id}`;
  const worktree = resolve(ROOT, cfg.worktreeDir, id);
  mkdirSync(resolve(ROOT, cfg.worktreeDir), { recursive: true });
  const wt = gitTry(['worktree', 'add', '-b', branch, worktree, baseRef]);
  if (!wt.ok) {
    try { rmdirSync(jobDir(id)); } catch { /* the claim is best-effort cleanup; the worktree error is what matters */ }
    if (claim && issue !== null) releaseClaim(issue, claim);
    fail(`Could not create worktree: ${wt.err}`);
  }

  const now = new Date().toISOString();
  const stage = wait ? 'needs-human' : planned ? planned.stage : 'intake';
  const job: JobRecord = {
    id, issue, url: urlOf(url), title, source: issue ? 'issue' : 'local', sourceKey: sourceKeyOf(issueText), branch, base, baseRef, worktree,
    stage, prevStage: wait ? 'intake' : null, waitingFor: wait ? wait.waitingFor : null, ...(wait ? { blockedReason: wait.reason } : {}), round: 1, baseRounds: 0, specRound: 1, risk: null, pain: null, surfaces: [], reviewers: [],
    type: null, plan: null, mistakes: [], learn: null, verdicts: {}, gateFailures: 0, gateSignatures: [], specSignatures: [], settledSpecRounds: [], specCheckRounds: [], reviewSignatures: [], sloppyWork: [], usage: [], pr: null, attribution: { exemptHead: null }, createdAt: now, updatedAt: now,
    history: [{ ...(wait ? { stage, at: now, note: wait.reason } : planned ? { stage, at: now, note: planned.note } : { stage, at: now }), ...byWorker() }], ...planned?.fields, ...extra,
    ...(claim ? { claim } : {}),
  };
  if (lessons) {
    // Left like an issue.md write error: the claimed directory and the worktree stay, with no job.json.
    const unwritten = writeLessonSet(job, lessons);
    if (unwritten) fail(unwritten);
  }
  writeJobFile(job, 'issue.md', issueText);
  if (planned) writeJobFile(job, 'intake.md', planned.intakeText);
  saveJob(job);

  if (setup) {
    const cmds = cfg.setup === null ? detectSetup(worktree) : cfg.setup;
    const failed = cmds.map((cmd) => ({ cmd, ...sh(cmd, worktree) })).filter((r) => r.code !== 0);
    if (failed.length) writeJobFile(job, 'setup-failed.md', failed.map((f) => `## \`${f.cmd}\` exited ${f.code}\n\n\`\`\`\n${tail(f.out, 60)}\n\`\`\``).join('\n\n'));
  }
  label(job, wait ? [LABEL_RUNNING, LABEL_HUMAN] : [LABEL_RUNNING]);
  comment(job, `picked up. ${wait ? 'Waiting for a person before intake.' : `Starting ${job.stage}.`} To answer the factory while it waits on you, comment here starting with \`${cfg.tracker.commandPrefix}\`: \`${cfg.tracker.commandPrefix} approve\`, \`${cfg.tracker.commandPrefix} reject <why>\`, or \`${cfg.tracker.commandPrefix} <your answer or feedback>\`.`);
  const atlasNote = refreshAtlasFile();
  report(job, `Created job ${id} on branch ${branch}.` + atlasNote + (pick.note ? `\n${pick.note}` : ''));
  return job;
}

commands.intake = ({ _, flags }) => {
  const jobs = listJobs();
  const job = loadJob(_[0], jobs);
  requireStage(job, 'intake');
  const { decision, risk } = flags;
  const reason = flagText(flags.reason);
  const pain = flags.pain || 'low';
  if (!isOneOf(['accept', 'reject', 'needs-info', 'split'], decision)) fail('--decision must be accept, reject, needs-info or split');
  if (decision === 'split') {
    transition(job, 'decompose', reason || 'Too big for one job');
    return report(job, 'Too big for one job. It will be split into tickets.');
  }
  if (decision === 'reject') {
    transition(job, 'rejected', reason || 'Rejected at intake');
    cleanupWorktree(job);
    comment(job, `rejected at intake. ${reason || ''}`);
    if (job.issue && tracker.enabled) tracker.removeLabel(job.issue, cfg.label);
    return report(job, 'Rejected.');
  }
  if (decision === 'needs-info') {
    blockJob(job, `Intake needs more information: ${reason || 'see intake.md'}`, 'answers');
    return report(job, 'Blocked for more information.');
  }
  if (!isOneOf(RISKS, risk)) fail(`--risk must be one of ${RISKS.join(', ')}`);
  const type = flags.type;
  if (!isOneOf(TYPES, type)) fail(`--type must be one of ${TYPES.join(', ')}`);
  if (!isOneOf(['low', 'high'] as const, pain)) fail('--pain must be low or high');
  const named = String(flags.surfaces || '').split(',').map((s) => s.trim()).filter(Boolean);
  const surfaces = named.filter((s): s is Surface => isOneOf(SURFACES, s));
  const unknown = named.filter((s) => !isOneOf(SURFACES, s));
  if (unknown.length) fail(`Unknown surfaces: ${unknown.join(', ')}. Allowed: ${SURFACES.join(', ')}`);
  if (!existsSync(join(jobDir(job.id), 'intake.md'))) fail(`intake.md is missing from ${jobDir(job.id)}. The intake agent must write it before the job is accepted.`);
  // The plan is set now, so the lessons the job reads are fixed now; any earlier set is replaced.
  const unwritten = writeLessonSet(job, freezeLessons({ type, surfaces }));
  if (unwritten) fail(unwritten);
  const issue = jobText(job, 'issue.md');
  const files = filesJobNames({ intake: jobText(job, 'intake.md'), issue });
  // The design triggers' keywords read the issue's title and body, never its URL line (a repository named schema-change).
  const url = typeof job.url === 'string' && job.url ? job.url : null;
  const issueText = typeof issue === 'string' ? issue.split('\n').filter((line) => line.trim() !== url).join('\n') : '';
  const history = { self: { id: job.id, issue: job.issue, sourceKey: typeof job.sourceKey === 'string' ? job.sourceKey : null }, jobs, at: new Date().toISOString() };
  const { stage, fields } = acceptedPlan({ type, risk, pain, surfaces }, cfg, files, issueText, history);
  Object.assign(job, fields);
  // A re-plan as another type drops the recurrence an earlier accept stored.
  if (!Object.hasOwn(fields, 'recurrence')) delete job.recurrence;
  // Likewise the reviewers an earlier accept left out for low yield (#485).
  if (!Object.hasOwn(fields, 'reviewerYield')) delete job.reviewerYield;
  // Re-planned by intake now, so no longer the decompose agent's rating.
  delete job.classifiedBy;
  transition(job, stage, reason);
  const forcedBy = designTriggerText(fields.plan.designTriggers);
  comment(job, `accepted as a **${type}**. Risk **${risk}**, touches: ${surfaces.join(', ') || 'nothing flagged'}. Pipeline: ${fields.plan.stages.join(' → ')}.${forcedBy ? ` Design forced by rule: ${forcedBy}.` : ''}${recurrenceComment(fields.recurrence ?? null)}`);
  const left = fields.reviewerYield?.skipped ?? [];
  report(job, `Accepted.${left.length ? ` Left out for low yield on this project (routing.yield): ${left.map((s) => `${s.name} (${s.fails} fail${s.fails === 1 ? '' : 's'} in ${s.runs} runs)`).join(', ')}.` : ''}`);
};

commands.split = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'decompose');
  const file = join(jobDir(job.id), 'tickets.json');
  if (!existsSync(file)) fail(`tickets.json is missing from ${jobDir(job.id)}. The decompose agent must write it.`);
  let tickets: unknown;
  try { tickets = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { fail(`tickets.json is not valid JSON: ${dig(e, 'message')}`); }
  const { problems, order } = validateTickets(tickets);
  if (problems.length) fail(`tickets.json needs fixing:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  // validateTickets checked each ticket's shape: an object whose key, title and body read as text and whose dependsOn is a list.
  const listed: readonly unknown[] = Array.isArray(tickets) ? tickets : [];
  const ticketOf = (key: unknown): SplitInput => {
    const t = listed.find((x) => dig(x, 'key') === key);
    const dependsOn = dig(t, 'dependsOn');
    return { title: String(dig(t, 'title')), body: String(dig(t, 'body')), dependsOn: Array.isArray(dependsOn) ? dependsOn : [], classification: dig(t, 'classification') };
  };
  // validateTickets checked each classification; copy its four keys in their order, or none when it is absent.
  const ratingOf = (c: unknown) => {
    if (c === undefined) return undefined;
    const surfaces = dig(c, 'surfaces');
    return { type: dig(c, 'type'), risk: dig(c, 'risk'), pain: dig(c, 'pain'), surfaces: Array.isArray(surfaces) ? [...surfaces] : [] };
  };
  if (!job.issue || !tracker.enabled) {
    // A tracker split that a tracker failure interrupted already filed issues: finishing it locally would build them twice.
    const filed = Object.values(job.children || {});
    if (filed.length) fail(`Job ${job.id} already filed tickets on the tracker (${filed.map(ticketRef).join(', ')}); finish the split with GitHub on.`);
    job.tickets = order.map((key) => {
      const { title, body, dependsOn, classification } = ticketOf(key);
      const rated = ratingOf(classification);
      return { key: String(key), title, body, dependsOn: dependsOn.map(String), ...(rated === undefined ? {} : { classification: rated }) };
    });
    transition(job, 'split', `split into ${order.length} local tickets`);
    cleanupWorktree(job);
    return report(job, `Split into ${order.length} local tickets. They start through queue.`);
  }
  // Created in dependency order, and remembered as we go (each number with its classification, in one save) so a retry never files a ticket twice.
  // A hand-edited children or childClassifications that is not an object is replaced, so the assignments below can
  // neither throw nor be lost. Ticket keys are read as own properties only: a key such as `constructor` is not inherited.
  const plain = (v: unknown): Record<string, unknown> => (isPlain(v) ? v : {});
  const children = plain(job.children);
  job.children = children;
  const classifications = plain(job.childClassifications);
  job.childClassifications = classifications;
  const issueOf = (k: unknown): unknown => (Object.hasOwn(children, String(k)) ? children[String(k)] : undefined);
  for (const key of order) {
    if (filedChild(children, key) !== null) continue;
    const t = ticketOf(key);
    const rated = ratingOf(t.classification);
    const deps = t.dependsOn.map((d) => ticketRef(issueOf(d)));
    const body = `${t.body.trim()}\n\n---\nPart of ${ticketRef(job.issue)}.${deps.length ? `\nDepends on ${deps.join(', ')}` : ''}`;
    const made = tracker.create({ title: t.title, labels: [cfg.label], body: hostText(job, body), parent: job.issue });
    children[String(key)] = made.id;
    if (rated !== undefined) classifications[String(key)] = rated;
    saveJob(job);
  }
  comment(job, `too big for one job, so it was split into ${order.map((k) => ticketRef(issueOf(k))).join(', ')}. They are built in dependency order; this ticket stays open to track them.`);
  tracker.removeLabel(job.issue, cfg.label);
  transition(job, 'split', `split into ${order.length} tickets`);
  cleanupWorktree(job);
  report(job, `Split into ${order.length} tickets.`);
};

commands['design-done'] = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'design');
  if (!existsSync(join(jobDir(job.id), 'design.md'))) fail(`design.md is missing from ${jobDir(job.id)}. The design agent must write it.`);
  transition(job, 'spec');
  report(job, 'Design written.');
};

commands['spec-done'] = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'spec');
  if (!existsSync(join(jobDir(job.id), 'spec.md'))) refuseSloppy(job, detectedSloppy('spec-done', { rule: 'spec-missing' }), `spec.md is missing from ${jobDir(job.id)}. The spec agent must write it.`);
  const spec = readFileSync(join(jobDir(job.id), 'spec.md'), 'utf8');
  const noCriteria = checkSpecCriteria(spec);
  if (noCriteria) refuseSloppy(job, detectedSloppy('spec-done', { rule: noCriteria.rule }), noCriteria.message);
  // One read of the worktree, shared by the Boundary probes check and the context pack.
  const read = worktreeSources(job.worktree, (files) => callerSourcePaths(files, cfg));
  const size = specSize(spec, cfg);
  const failed = specFailures([
    { title: 'Boundary probes', lesson: 'L10', ...missingBoundaryProbes(spec, cfg, read.sources) },
    { title: 'I/O trace', lesson: 'L14', ...missingIoTrace(spec, cfg) },
    { title: 'Self-check', lesson: 'L39', scope: 'every spec with acceptance criteria', ...missingSelfCheck(spec) },
    { title: 'Tests that change', lesson: 'L91', ...missingTestImpact(spec, cfg) },
    { title: 'Test plan', lesson: 'L88', scope: 'every spec with acceptance criteria and a ## Test plan section', ...missingTestPlan(spec) },
    { title: 'Never throws', lesson: 'L78', ...missingNullSafety(spec, cfg) },
    { title: 'Hostile values', key: 'hostile-values', scope: 'every spec claiming a function never throws for any value, or falls back when a field read throws, when probes.throwClaims is set', ...missingHostileValues(spec, cfg) },
    { title: 'Docs that change', lesson: 'L51', ...missingDocImpact(spec, cfg) },
    { title: 'Decision tables', lesson: 'L41', scope: 'every spec with acceptance criteria', ...missingDecisionTables(spec) },
    { title: 'Known gaps', lesson: 'L119', scope: 'every spec, when probes.knownGaps names a file with a ## Known gaps heading', ...missingKnownGaps({ spec, design: knownGapsText(job) }, cfg) },
    { title: 'Root cause', key: 'root-cause', scope: 'bug jobs', ...missingRootCause(spec, job.type) },
    { title: 'Lens questions', key: 'lens-questions', scope: 'jobs that go to the security, privacy or architecture reviewer', ...missingLensAnswers(spec, job.reviewers) },
    { title: 'Budget basis', lesson: 'L3', scope: 'every spec', ...missingBudgetBasis(spec) },
    { title: 'Closed code spans', lesson: 'L37', scope: 'every spec with acceptance criteria', ...missingClosedSpans(spec) },
    { title: 'Fixtures', lesson: 'L104', scope: 'every spec whose criteria or Boundary probes rows cite a fixture by name', ...missingFixtures(spec, (name) => definedInWorktree(job, name)) },
    { title: 'Plan risks', key: 'plan-risks', scope: 'every spec whose Plan writes through a temporary or lock file, cuts text into tokens, or adds a stored field', ...missingRiskCriteria(spec) },
    { title: 'Tool probes', lesson: 'L68', scope: 'every spec that claims how a tool in probes.tools treats an input', ...missingToolProbes(spec, cfg) },
    { title: 'Spec pins', key: 'spec-pins', scope: 'every spec with acceptance criteria', ...missingSpecPins(spec, baseCoreExports(job)) },
    { title: 'Fresh test names', lesson: 'L121', scope: 'every spec that names a test file and declares a top-level const', ...missingFreshTestNames(spec, namedTestFiles(job, spec)) },
    { title: 'Spec size', key: 'spec-size', scope: 'every spec', problems: size.problems },
  ]);
  if (failed.length) {
    const file = writeProbes(job, failed);
    const named = failed.map((c) => (c.lesson ? `the ${c.title} check (lesson ${c.lesson})` : `the ${c.title} check`));
    const checks = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
    const detail = failed.map((c) => c.lesson ?? c.key).join(', ');
    refuseSloppy(job, [{ kind: 'spec-checks-refused', detail }], `spec.md does not pass ${checks}. Fix these, listed in ${file}:\n${failed.flatMap((c) => c.problems).map((p) => `- ${p.message}`).join('\n')}`);
  }
  const { estimate, problem } = readSizeEstimate(spec);
  // Recorded on every accepted spec, never refused on: a later round's estimate replaces the earlier one.
  job.estimate = estimate ? { ...estimate, specRound: job.specRound } : null;
  const sizeLine = (estimate ? `Size estimate: +${estimate.added} -${estimate.removed}.` : `No size estimate read: ${problem}.`)
    + (size.over ? `\nspec.md is ${size.bytes} bytes, over the ${size.budget}-byte budget (specSize.budget), recorded as sloppy work. Largest sections: ${size.sections.slice(0, 3).map((s) => `${s.title} ${s.bytes}`).join(', ')}.` : '');
  // Over budget but under the ceiling: accepted, and recorded once per spec round, so the retro and stats see it (#471).
  if (size.over) recordSloppy(job, [{ kind: 'spec-over-budget', detail: `${size.bytes} bytes, spec round ${job.specRound}` }]);
  const note = writeContextPack(job, spec, read);
  if (job.plan ? dig(job.plan, 'specCheck') : cfg.specReview) {
    transition(job, 'grill');
    return report(job, `Spec written. It goes to the spec check next.${note}\n${sizeLine}`);
  }
  specAccepted(job, 'Spec written.' + note, sizeLine);
};

/** One spec check spec-done runs, as writeProbes prints it: anchors (and the helpers that reached them) or the specs it applies to. */
interface SpecCheckRow {
  title: string;
  lesson?: string;
  key?: string;
  scope?: string;
  anchors?: readonly string[];
  via?: readonly PlanCaller[];
  problems: readonly Probe[];
}

/** The spec checks that found problems. */
function specFailures(checks: readonly SpecCheckRow[]): SpecCheckRow[] {
  return checks.filter((c) => c.problems.length);
}

/**
 * What factory/lib/core.mts exports at the job's base, or null where the base has no such file (another project). A
 * base from before #559 has it as factory/lib/core.mjs, so a job started then still reads its base's names.
 */
function baseCoreExports(job: JobRecord) {
  if (!job.baseRef) return null;
  for (const path of ['factory/lib/core.mts', 'factory/lib/core.mjs']) {
    const shown = gitRaw(['show', `${job.baseRef}:${path}`]);
    if (shown.ok) return exportedNames(shown.out);
  }
  return null;
}

/** Whether the job's worktree already names `name` as a whole word under test/ or factory/: a fixture defined in code. */
function definedInWorktree(job: JobRecord, name: string): boolean {
  return job.worktree ? gitTry(['grep', '-q', '-w', '-F', '-e', name, '--', 'test', 'factory'], job.worktree).ok : false;
}

/** The test files the spec names that exist in the job's worktree, as [{ path, text }]; one that cannot be read is skipped. */
function namedTestFiles(job: JobRecord, spec: string): { path: string; text: string }[] {
  const wt = job.worktree;
  if (!wt) return [];
  return specTestPaths(spec).flatMap((path) => {
    try { return [{ path, text: readFileSync(join(wt, path), 'utf8') }]; } catch { return []; }
  });
}

/**
 * Writes context.md, the context pack, for the accepted spec, or removes a stale one when no pack is built. Never
 * throws: returns '' when it wrote the pack, else the sentence that says why not, for spec-done's report.
 */
function writeContextPack(job: JobRecord, spec: string, read: Tracked<{ text: string }>): string {
  const remove = () => { try { unlinkSync(join(jobDir(job.id), 'context.md')); } catch { /* none to remove, or cannot */ } };
  try {
    const pack = contextPack({ spec, files: read.files, sources: read.sources }, cfg);
    if (typeof pack.text === 'string') {
      writeJobFile(job, 'context.md', pack.text);
      return '';
    }
    remove();
    return contextPackNote(pack);
  } catch (e) {
    remove();
    return ` context.md not written: it could not be written (${errorCode(e)}).`;
  }
}

/**
 * The tracked JavaScript and TypeScript sources of the job's worktree that the Plan caller rule reads, as
 * `[{ path, text }]`; `[]` without a worktree. A path that is not a regular file, or cannot be read, is skipped.
 */
function callerSources(job: JobRecord) {
  return worktreeSources(job.worktree, (files) => callerSourcePaths(files, cfg)).sources;
}

/** probes-<specRound>.md: one block per check that stops the spec (Boundary probes, I/O trace, Self-check, Tests that change, Never throws, Docs that change, Decision tables, Known gaps, Root cause). Returns the file name. */
function writeProbes(job: JobRecord, checks: readonly SpecCheckRow[]): string {
  const round = job.specRound || 1;
  const file = `probes-${round}.md`;
  // Only the Boundary probes check fails with no anchor fired: a spec that has the section is always checked.
  // A check without anchors (Self-check, Decision tables, Known gaps, Root cause) says which specs it applies to instead. An anchor the Plan reached through a helper says which.
  const why = (via: readonly PlanCaller[] = []) => (a: string): string => {
    const v = via.find((x) => x.anchor === a);
    return v ? `${a} (uses ${v.calls.join(', ')}, which the Plan names; ${v.path})` : a;
  };
  const fired = ({ anchors, scope, via }: Omit<SpecCheckRow, 'title' | 'problems'>): string => (anchors ? `Anchors that fired: ${anchors.map(why(via)).join(', ') || 'none (the spec has a Boundary probes section, so it is checked)'}.` : `Applies to: ${scope}.`);
  const block = ({ title, problems, ...check }: SpecCheckRow): string => `# ${title}, spec round ${round}: FAIL\n\n${fired(check)}\n\n## Problems\n\n${problems.map((p) => `- ${p.message}`).join('\n')}\n\nThe format is under "${title}" in \`.claude/agents/factory-spec.md\`.\n`;
  writeJobFile(job, file, checks.map(block).join('\n'));
  return file;
}

/** The text of the probes.knownGaps document in the job's worktree, or null: no usable path, no such regular file, or a read that fails. */
function knownGapsText(job: JobRecord): string | null {
  const path = knownGapsPath(cfg);
  if (path === null) return null;
  try {
    const file = join(worktreeOf(job), path);
    return lstatSync(file).isFile() ? readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
}

/** Moves an accepted spec on to build, or to a plan review. `sizeLine`, when a non-empty string, is printed on its own line after the headline. */
function specAccepted(job: JobRecord, headline: string, sizeLine?: string): void {
  const size = typeof sizeLine === 'string' && sizeLine ? `\n${sizeLine}` : '';
  if (planReviewAhead(job, cfg)) {
    blockJob(job, planReviewReason(job), 'plan');
    return report(job, `${headline} Waiting for a human to approve the plan.${size}`);
  }
  toBuild(job);
  report(job, headline + size);
}

/** The step after an accepted, approved spec: the acceptance tests stage when the plan has it (#488), else the build. */
function toBuild(job: JobRecord, note?: string): void {
  transition(job, dig(job.plan, 'acceptance') === true ? 'acceptance' : 'build', note);
}

const ACCEPTANCE_DIR = 'acceptance';

/**
 * The files under `<job dir>/acceptance/`, as `{ files, problems }`: each regular file's path relative to it with
 * forward slashes, sorted; anything else there (a link, a socket) is a problem. A folder that is missing gives none.
 */
function acceptanceFolder(job: JobRecord): { files: string[]; problems: string[] } {
  const root = join(jobDir(job.id), ACCEPTANCE_DIR);
  const files: string[] = [];
  const problems: string[] = [];
  const walk = (dir: string, rel: string): void => {
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(dir, e.name), path);
      else if (e.isFile()) files.push(path);
      else problems.push(`\`${path}\` is not a regular file: write plain files only.`);
    }
  };
  walk(root, '');
  return { files: files.sort(), problems };
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

// The acceptance agent wrote its tests (#488): checks them and records each one's hash, which the gate compares
// before it runs them, then moves the job on to the build.
commands['acceptance-done'] = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'acceptance');
  const { files, problems } = acceptanceFolder(job);
  const wt = job.worktree;
  const taken = wt ? files.filter((f) => existsSync(join(wt, f))) : [];
  const all = [
    ...problems,
    ...acceptanceFileProblems(files, cfg),
    ...taken.map((f) => `\`${f}\` already exists in the worktree: an acceptance test goes in a new file, so the gate never replaces one of the project's own.`),
  ];
  if (all.length) fail(`The acceptance tests in ${join(jobDir(job.id), ACCEPTANCE_DIR)} cannot be accepted:\n${all.map((p) => `- ${p}`).join('\n')}`);
  const hashes = Object.fromEntries(files.map((f) => [f, sha256(readFileSync(join(jobDir(job.id), ACCEPTANCE_DIR, f)))]));
  job.acceptance = { specRound: job.specRound, files, hashes };
  transition(job, 'build', `${files.length} acceptance test file${files.length === 1 ? '' : 's'} written`);
  report(job, `Acceptance tests written: ${files.join(', ')}.`);
};

commands.grill = ({ _, flags }) => {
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

/**
 * Each changed dependency manifest's text at the gated commit, for scanDiff's dependency rules. Read with gitRaw, so
 * leading blank lines keep their line numbers. A path git cannot show (deleted, a rename's old side) is left out.
 */
function manifestTexts(wt: string, nameStatus: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const path of changedPaths(nameStatus).filter((p) => isDependencyManifest(p))) {
    const r = gitRaw(['show', `HEAD:${path}`], wt);
    if (r.ok) out[path] = r.out;
  }
  return out;
}

/**
 * The text at `sha` of each path a document cites (citationBlobPaths), read in `cwd`: an Object.create(null) map. A path
 * git cannot show, or whose blob is over CITATION_LIMITS.bytes, is left out, so its citations are not judged.
 */
function citedBlobs(sha: string, paths: readonly string[], cwd: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const path of paths) {
    const size = gitRaw(['cat-file', '-s', `${sha}:${path}`], cwd);
    if (!size.ok || !(Number(size.out.trim()) <= CITATION_LIMITS.bytes)) continue;
    const blob = gitRaw(['cat-file', 'blob', `${sha}:${path}`], cwd);
    if (blob.ok) out[path] = blob.out;
  }
  return out;
}

/** The branch's diff against job.baseRef at HEAD, its --name-status diff and its tracked files, read in the worktree with the gate's pinned flags. Writes nothing. */
function branchView(job: JobRecord) {
  const wt = worktreeOf(job);
  const pinned = ['--no-color', '--no-ext-diff', '-M'];
  // Trimmed by gitTry: read for findings and anchor names only, never for line positions (L11).
  const diff = gitTry(['diff', ...pinned, '--src-prefix=a/', '--dst-prefix=b/', '--diff-algorithm=myers', `${job.baseRef}...HEAD`], wt).out;
  const nameStatus = gitTry(['diff', ...pinned, '--name-status', `${job.baseRef}...HEAD`], wt).out;
  const tracked = git(['ls-files', '-z'], wt).split('\0').filter(Boolean);
  return { diff, nameStatus, tracked };
}

/** checkBuildNote over spec.md and build-<job.round>.md in the job folder, with view's diff and tracked files, and spec.md's text (null when missing). Writes nothing. */
function noteEvidence(job: JobRecord, { diff, tracked }: { diff: string; tracked: string[] }) {
  const dir = jobDir(job.id);
  const read = (f: string): string | null => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
  const note = `build-${job.round}.md`;
  const spec = read('spec.md');
  const noteText = read(note);
  const evidence = checkBuildNote({ spec, note: noteText, files: tracked, round: job.round, diff }, cfg);
  return { note, noteText, spec, specProblem: checkSpecCriteria(spec), evidence };
}

/** Has the job a record of where its attribution check starts? A job from before the check has none. */
const hasAttribution = (job: JobRecord) => job.attribution !== null && typeof job.attribution === 'object' && !Array.isArray(job.attribution);

/** A job without that record starts it at its worktree HEAD: every commit already on the branch is exempt. */
function adoptAttribution(job: JobRecord) {
  if (!hasAttribution(job)) job.attribution = { exemptHead: git(['rev-parse', 'HEAD'], worktreeOf(job)) };
}

/**
 * decideAttribution over the commits the job added up to `head` (past `attribution.exemptHead`, which must be a full
 * sha), as git reads their trailers. Throws when git cannot list them.
 */
function readAttribution(job: JobRecord, head = 'HEAD') {
  const recorded = dig(job.attribution, 'exemptHead');
  const exemptHead = hasAttribution(job) && typeof recorded === 'string' && SHA.test(recorded) ? recorded : null;
  const list = (...refs: string[]): CommitRecord[] => {
    const r = gitRaw(['log', '-z', `--format=${COMMIT_LOG_FORMAT}`, ...refs, `^${job.baseRef}`], worktreeOf(job));
    if (!r.ok) throw new Error(`Could not list the commits for the attribution check: ${tail(r.err, 5)}`);
    return commitRecords(r.out);
  };
  return decideAttribution({
    jobId: job.id,
    commits: exemptHead ? list(head, `^${exemptHead}`) : list(head),
    exempt: exemptHead ? list(exemptHead) : [],
  });
}

const attributionFailed = (a: Attribution): AttributedCommit[] => [...a.missing, ...a.foreign, ...a.badStage];

/**
 * The whole gate on the worktree's HEAD, written to `file`. No transition and no accounting: the caller decides.
 * `base` names the sha a base check merged in; without it, the gate records where `job.baseRef` is after the fetch.
 * `sections` go first among the gate file's sections.
 * It also returns `runClaims`: unbackedRunClaims of build-<round>.md against this run's checks (record.checks, [] when
 * none is configured), or [] when the gate stopped before its checks.
 * It also returns `citations`: contradictedCitations of build-<round>.md against the branch diff and the cited files' text
 * at the gated commit, or [] when the gate stopped before its checks.
 * It also checks the commits the job added for this job's trailers (decideAttribution), after the checks, and returns the offending shas in failure.attribution.
 * For a bug job that reaches its checks it also runs the regression check (regressionPlan, decideRegressionTest) and returns record.regression.
 * After the build note check it runs the function-contract check (contractFindings) under main's config; its findings block and count in failure.findings.
 */
function runGate(job: JobRecord, file: string, title: string, { intro = '', base, sections: first = [] }: { intro?: string; base?: string; sections?: readonly string[] } = {}) {
  const wt = worktreeOf(job);
  const problems: string[] = [];
  const sections: string[] = [...first];
  const dirty = git(['status', '--porcelain'], wt);
  if (dirty) problems.push(`Uncommitted changes in the worktree. Commit everything:\n\`\`\`\n${tail(dirty, 30)}\n\`\`\``);
  const ahead = Number(gitTry(['rev-list', '--count', `${job.baseRef}..HEAD`], wt).out || 0);
  if (!ahead) problems.push(`No commits on ${job.branch}. Nothing was built.`);

  if (hasOrigin()) gitTry(['fetch', 'origin', job.base]);
  const baseSha = base || git(['rev-parse', '--verify', job.baseRef], wt);
  const mt = gitTry(['merge-tree', '--write-tree', 'HEAD', job.baseRef], wt);
  if (mt.code === 1) problems.push(`The branch conflicts with ${job.baseRef}. Merge ${job.baseRef} into the branch and resolve the conflicts.`);
  // Read before the checks run: the file names the commit they ran on, even if a check commits.
  const gated = git(['rev-parse', 'HEAD'], wt);

  const { diff, nameStatus, tracked } = branchView(job);
  // The test files the spec lets the build change (#486); null without a spec, which leaves unlisted-test-edit silent.
  const specFile = join(jobDir(job.id), 'spec.md');
  const testsThatChange = existsSync(specFile) ? testImpactFiles(readFileSync(specFile, 'utf8')) : null;
  const deps = { tracked, manifests: manifestTexts(wt, nameStatus), testsThatChange };
  const scan = scanDiff(diff, nameStatus, cfg, deps);
  if (scan.blocking) problems.push('The slop and secrets scan found blocking problems (listed below). Fix the cause; do not suppress checks, skip tests, or commit credentials.');
  // The job's own rules: `checks` and `slop` from the branch's config, on top of main's (jobRules).
  const branch = readConfigAt(wt);
  const mainChecks = resolveChecks(wt, cfg);
  const own = jobRules(cfg, branch.cfg, mainChecks);
  const ownError = branch.error || own.error;
  const ownFindings = own.slop && isSlopConfig(own.slop) ? jobOnlyFindings(scan.findings, scanDiff(diff, nameStatus, { ...cfg, slop: own.slop }, deps).findings) : [];
  sections.push(...renderFindings({ main: scan.findings, job: ownFindings }));

  const dir = jobDir(job.id);
  const read = (f: string, missing: null): string | null => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : missing);
  const pr = read('pr.md', null);
  const prProblems = pr === null ? [`pr.md is missing from ${dir}.`] : validatePrDescription(pr);
  if (prProblems.length) {
    problems.push('The pull request description (pr.md in the job folder) is missing or not in the required format. Fix what is listed below.');
    sections.push(`## Pull request description\n\nRequired headings, in this order: ${PR_SECTIONS.join(', ')}.\n\n${prProblems.map((p) => `- ${p}`).join('\n')}`);
  }

  const { note, noteText, spec, specProblem, evidence } = noteEvidence(job, { diff, tracked });
  sections.push(renderEvidence(evidence, job.round));
  if (specProblem) problems.push(specProblem.message);
  else if (evidence.problems.length) problems.push(`The build note (${note} in ${dir}) does not prove every acceptance criterion. Fix what is listed under "Acceptance criteria evidence".`);

  // Function contracts (#446), under main's config only: tags are judged only against a spec whose criteria could be read.
  const contracts = contractFindings({
    diff,
    sources: citedBlobs(gated, contractSourcePaths(diff, cfg), wt),
    tests: citedBlobs(gated, contractTestPaths(diff, cfg), wt),
    criteria: specProblem ? null : new Set(specCriteria(spec).keys()),
    cfg,
  });
  const contractSection = renderContracts(contracts);
  if (contractSection) sections.push(contractSection);
  if (contracts.findings.some(isBlocking)) problems.push(CONTRACT_PROBLEM);

  // Strict compiler settings, under main's config: the settings files at the gated commit, and the checks that will run.
  const branchChecksSet = dig(branch.cfg, 'checks');
  const branchChecks: unknown[] = Array.isArray(branchChecksSet) ? branchChecksSet : [];
  const strictness = strictnessFindings({
    diff,
    files: citedBlobs(gated, strictSettingsPaths(diff, tracked, cfg), wt),
    checks: [...mainChecks, ...branchChecks],
    cfg,
  });
  const strictSection = renderStrictness(strictness);
  if (strictSection) sections.push(strictSection);
  if (strictness.findings.some(isBlocking)) problems.push(STRICT_PROBLEM);

  // Duplicated code (#504), under main's config: added runs that repeat a tracked source file, read only when the diff
  // adds to a source file and the worktree is clean (a dirty one is already a problem, and would not be the gated commit).
  if (!dirty && duplicationApplies(diff, cfg)) {
    const duplicates = duplicateFindings({ diff, files: duplicationTexts(wt, tracked), cfg });
    const dupSection = renderDuplicates(duplicates);
    if (dupSection) sections.push(dupSection);
    if (duplicates.findings.some(isBlocking)) problems.push(DUPLICATION_PROBLEM);
  }

  let checks: { results: GateRun[]; pass: boolean; none: boolean } = { results: [], pass: true, none: false };
  let ownChecks: { results: GateRun[]; pass: boolean } = { results: [], pass: true };
  const skipped: { name: string | undefined; cmd: string; set: string; rule: string; replacedBy: string }[] = [];
  let regression: ReturnType<typeof regressionCheck> | null = null; // regressionCheck's result, when the gate reached its checks
  const ranChecks = !problems.length; // true also when no check is configured: the gate then ran none, and showed it
  if (ranChecks) {
    // Main's checks in main's order; a replacement runs in its main check's place, and main's runs too only when the
    // replacement proves nothing (decideReplacement). The added checks run last. A check the builder's own checks.mjs
    // run already passed on this very commit, with a clean tree, is taken from that record (reusableCheckRun).
    const builderRun = readCheckRun(wt);
    const run = (set: string, c: CheckSpec): GateRun => {
      const reused = reusableCheckRun({ record: builderRun, head: gated, check: c });
      if (!reused) {
        const result = runChecks(wt, cfg, { set, checks: [c] }).results[0];
        if (result === undefined) throw new Error(`The check \`${c.cmd}\` gave no result.`);
        return result;
      }
      return { name: c.name, ...reused, set, perTest: readTestResults({ out: reused.out }), resultsConfigured: false, ...(Object.hasOwn(c, 'baselineMs') && { baselineMs: c.baselineMs }) };
    };
    const ran = new Map<BranchCheck, GateRun>(); // each branch check -> its result
    const decisions = new Map<BranchCheck, ReplacementDecision>(); // each replacement -> decideReplacement's answer
    // Every branch check has run by the time this is called: the loops below run each one first.
    const ranFor = (c: BranchCheck): GateRun => { const r = ran.get(c); if (r === undefined) throw new Error(`The check \`${c.cmd}\` did not run.`); return r; };
    const mainRan: GateRun[] = [];
    const listed: GateRun[] = []; // the `## Checks` lines: main's checks that ran, and a skipped check's replacement in its place
    for (const m of mainChecks) {
      const rep = own.checks.find((c) => c.replaces && c.replaces.name === m?.name);
      if (rep) {
        const result = run('job', rep);
        ran.set(rep, result);
        const decision = decideReplacement({ main: m, job: rep, result });
        decisions.set(rep, decision);
        if (decision.skip) {
          listed.push(result);
          skipped.push({ name: m.name, cmd: m.cmd, set: 'main', rule: decision.rule, replacedBy: rep.cmd });
          continue;
        }
      }
      const result = run('main', m);
      mainRan.push(result);
      listed.push(result);
    }
    for (const c of own.checks) if (!ran.has(c)) ran.set(c, run('job', c));
    checks = { results: mainRan, pass: mainRan.every((r) => r.pass), none: mainChecks.length === 0 };
    ownChecks = { results: own.checks.map(ranFor), pass: own.checks.every((c) => ranFor(c).pass) };
    // Under `## Checks (this job's config)`: the added checks and the replacements that did not stand in for main's.
    const ownListed = own.checks.filter((c) => !decisions.get(c)?.skip).map(ranFor);
    if (checks.none) sections.push('## Checks\n\nWARNING: no checks are configured and none were detected. Add `checks` to factory/factory.config.json.');
    else sections.push(`## Checks\n\n${listed.map(renderCheck).join('\n')}`);
    for (const r of mainRan.filter((x) => !x.pass)) problems.push(`Check \`${r.cmd}\` failed with exit code ${r.code}.`);
    // Every failed check's full output goes to a log in the job folder before the gate file names it.
    const listedFailed = listed.filter((x) => !x.pass);
    const failed = [...listedFailed, ...ownListed.filter((x) => !x.pass)];
    const names = checkLogNames(file.replace(/\.md$/, ''), failed);
    const output = failed.map((r, i) => {
      const name = String(names[i]);
      try { writeJobFile(job, name, String(r.out ?? '')); }
      catch (e) { throw new Error(`Could not write ${name} in the job folder (${dig(e, 'code') || 'error'}).`); }
      return renderCheckOutput(r, join(dir, name));
    });
    sections.push(...output.slice(0, listedFailed.length));
    if (decisions.size) sections.push(`## Checks replaced by this job's config\n\n${own.checks.filter((c) => decisions.has(c)).map((c) => decisions.get(c)?.line).join('\n')}`);
    if (ownListed.length) sections.push(`## Checks (this job's config)\n\n${ownListed.map(renderCheck).join('\n')}`, ...output.slice(listedFailed.length));
    // Information only: a check that took over twice its baselineMs, or whose baselineMs is ignored. Never a problem.
    const pace = renderCheckPace([...listed, ...ownListed]);
    if (pace) sections.push(pace);
    // The regression check runs whether or not a check failed, so the builder sees every failure in one round.
    regression = regressionCheck(job, { gated, baseSha, nameStatus, stem: file.replace(/\.md$/, '') });
    if (!regression.decision.pass) problems.push(regression.decision.reason ?? '');
    sections.push(...regression.sections);
  }
  // Criterion tests: each test the build note quotes for a criterion must be among the tests the checks ran, and pass.
  const criteria = ranChecks ? criterionEvidence({ spec, note: noteText, runs: [...checks.results, ...ownChecks.results], cfg }) : null;
  const criteriaSection = renderCriterionEvidence(criteria);
  if (criteriaSection) sections.push(criteriaSection);
  const criteriaBlocking = criteria?.mode === 'block' ? criteria.findings : [];
  if (criteriaBlocking.length) problems.push(EVIDENCE_PROBLEM);
  const ownScanBlocking = ownFindings.some(isBlocking);
  const sets = combineRuleSets({ main: { scanBlocking: scan.blocking, checksPass: checks.pass }, job: { scanBlocking: ownScanBlocking, checksPass: ownChecks.pass, error: ownError } });
  if (sets.failed.includes('job')) {
    const why = [ownError && `job-config-invalid: ${ownError}`, ...ownChecks.results.filter((r) => !r.pass).map((r) => `check \`${r.cmd}\` failed with exit code ${r.code}`), ownScanBlocking && 'its slop and secrets scan blocks (listed below)'];
    problems.push(`The job's own rules (factory/factory.config.json on the branch) fail${sets.failed.includes('main') ? ' too' : " where main's pass"}: ${why.filter(Boolean).join('; ')}.`);
  }

  // The acceptance tests (#488) run whenever the checks ran, so the builder sees every failure in one round.
  const acceptance = ranChecks ? acceptanceCheck(job, { noteText, stem: file.replace(/\.md$/, '') }) : null;
  if (acceptance?.section) sections.push(acceptance.section, ...acceptance.logs);
  if (acceptance && !acceptance.pass) problems.push(acceptance.reason ?? '');

  // The mutation check (#487) runs only when everything above passed: a mutant of code that already fails proves nothing.
  const mutation = ranChecks && !problems.length ? mutationCheck(job, { diff, nameStatus }) : null;
  if (mutation?.section) sections.push(mutation.section);
  if (mutation && !mutation.pass) problems.push(mutation.reason ?? '');

  const attribution = readAttribution(job, gated);
  const unattributed = attributionFailed(attribution);
  sections.push(renderAttribution(attribution));
  if (unattributed.length) problems.push(`Commits on ${job.branch} do not carry this job's Factory-Job and Factory-Stage trailers (listed under "Commit attribution"). Add them as the builder instructions say: \`git commit --amend\` or \`git rebase --exec\` with \`--trailer\`, over your own commits only.`);

  const pass = problems.length === 0;
  const head = `# ${title}, round ${job.round}: ${pass ? 'PASS' : 'FAIL'}\n\n${intro}Checked against ${job.baseRef} at ${baseSha.slice(0, 7)}.\n\nGated commit: ${gated}.\n\nDiff: ${scan.stats.files} files, +${scan.stats.added} -${scan.stats.removed}.`;
  writeJobFile(job, file, [head, pass ? '' : `## Must fix\n\n${problems.map((p) => `- ${p}`).join('\n')}`, ...sections].filter(Boolean).join('\n\n'));

  // A check with a usable baseline keeps it in the record, and whether this run was slow against it.
  const paceFields = (r: GateRun) => {
    const { state, baselineMs } = checkPace(r);
    return state === 'slow' || state === 'within' ? { baselineMs, slow: state === 'slow' } : {};
  };
  const testCounts = (out: string) => {
    const summary = summarizeTestOutput(out);
    if (!summary) return null;
    const { failing, ...counts } = summary;
    return counts;
  };
  // What the per-test results held, as counts: the tests themselves stay in memory for this gate run only.
  const perTestFields = (r: GateRun) => (r.perTest.tests ? { perTest: { source: r.perTest.source, ...r.perTest.counts } } : {});
  const record: GateRecord = { round: job.round, stats: scan.stats, none: checks.none, checks: [...checks.results, ...ownChecks.results].map((r) => ({ name: r.name, cmd: r.cmd, set: r.set, pass: r.pass, code: r.code, ms: r.ms, tests: testCounts(r.out), ...perTestFields(r), ...paceFields(r), ...('reused' in r && r.reused === true && { reused: true }) })), skipped, base: baseSha, head: gated, attribution: { checked: attribution.checked, exempt: attribution.exempt.length, failed: unattributed.length } };
  if (regression?.record) record.regression = regression.record;
  if (mutation?.record) record.mutation = mutation.record;
  if (acceptance?.record) record.acceptance = acceptance.record;
  if (criteria?.rows.length) record.criterionTests = { mode: criteria.mode, readable: criteria.readable, statuses: Object.fromEntries(criteria.rows.map((r) => [r.id, r.status])) };
  // The round's evidence record: what proves each criterion, which tests ran, and the regression verdict, from the
  // gate's own facts. The pull request's Evidence section is built from it, never from what the builder wrote.
  const byTest = regression?.decision.byTest?.judged ? regression.decision.byTest : null;
  const regressionFacts = regression?.record ? { rule: regression.decision.rule, reproduced: byTest?.reproduced ?? [], missing: byTest?.missing ?? [] } : null;
  const evidenceFile = `evidence-${job.round}.json`;
  const proof = evidenceRecord({ round: job.round, head: gated, base: baseSha, rows: evidence.rows, criteria, checks: [...checks.results, ...ownChecks.results], regression: regressionFacts });
  try { writeJobFile(job, evidenceFile, `${JSON.stringify(proof, null, 2)}\n`); }
  catch (e) { throw new Error(`Could not write ${evidenceFile} in the job folder (${dig(e, 'code') || 'error'}).`); }
  const runClaims = unbackedRunClaims({ document: 'build-note', text: noteText, checks: ranChecks ? record.checks : null });
  const cited = { document: 'build-note', text: noteText ?? '', files: tracked };
  const citations = ranChecks
    ? contradictedCitations({ ...cited, changed: changedPaths(nameStatus), blobs: citedBlobs(gated, citationBlobPaths(cited), wt) })
    : [];
  // What made the gate fail, for the stall brake: the full check output, and no local path from the gate file.
  const failure = {
    roots: [wt, ROOT, tmpdir()], dirty: dirty ? dirty.split(/\r?\n/) : [], noCommits: !ahead, conflict: mt.code === 1 ? { base: baseSha, files: [] } : null,
    prProblems: pr === null ? ['pr.md is missing'] : prProblems, evidence: [...evidence.problems, ...criteriaBlocking],
    findings: [...scan.findings.map((f) => ({ ...f, set: 'main' })), ...contracts.findings.map((f) => ({ ...f, set: 'main' })), ...strictness.findings.map((f) => ({ ...f, set: 'main' })), ...ownFindings.map((f) => ({ ...f, set: 'job' }))],
    jobConfigError: ownError || null, checks: [...checks.results, ...ownChecks.results], attribution: unattributed.map((c) => c.sha),
    regression: regression ? { rule: regression.decision.rule, files: regression.files } : null,
  };
  return { pass, problems, record, specProblem, files: changedPaths(nameStatus), failure, runClaims, citations };
}

/** One check's run as the gate keeps it: run here (runChecks), or taken from the builder's own passing run (reusableCheckRun). */
type GateRun = CheckResult | (ReusedCheckRun & { name: string | undefined; set: string; perTest: TestResults; resultsConfigured: boolean; baselineMs?: unknown });

/** What runGate gives: whether the gate passed, its problems and record, and what the gate command and the base check read of it. */
type GateOutcome = ReturnType<typeof runGate>;

/** The gate record a gate run saves as job.lastGate. The last four are there only when their check ran or had rows. */
interface GateRecord {
  round: number;
  stats: ScanResult['stats'];
  none: boolean;
  checks: GateCheck[];
  skipped: { name: string | undefined; cmd: string; set: string; rule: string; replacedBy: string }[];
  base: string;
  head: string;
  attribution: { checked: number; exempt: number; failed: number };
  regression?: unknown;
  mutation?: unknown;
  acceptance?: unknown;
  criterionTests?: unknown;
}

/** jobRules' slop: main's slop block with the branch's own laid over it, which jobRules has read and checked. */
function isSlopConfig(x: unknown): x is SlopConfig {
  return isPlain(x);
}

/** What the gate needs to know about the base before its checks. An odd git error throws, and the job stays in gate. */
function gateBaseFacts(job: JobRecord) {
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
function gateFailed(job: JobRecord, file: string, note = '', facts: unknown = {}) {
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
function gateConflictFacts(wt: string): { path: string; stages: Record<string, string>; text: string | null }[] {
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
function stageZeroPaths(wt: string, paths: readonly string[]): string[] {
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
function regenerateBench(job: JobRecord, resolution: ConflictClassification): { ok: true; headline: string; writes: { path: string; text: string }[]; stage: string[]; files: FileRecord[] } | { ok: false; why: string } {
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
function restoreGateWrites(wt: string): void {
  const clean = stageZeroPaths(wt, [...BENCH_OUTPUTS, 'README.md']);
  if (clean.length) gitTry(['--literal-pathspecs', 'checkout', '--', ...clean], wt);
}

/**
 * Writes the resolution of an in-progress merge of `target` (`writes`), stages `stage` and commits the merge with
 * `message`. Returns { ok: true }, or { ok: false, why } for the gate file; never throws, and never cleans up.
 */
function resolveGateConflict(job: JobRecord, target: string, { writes, stage }: { writes: readonly { path: string; text: string }[]; stage: readonly string[] }, message: string): { ok: true } | { ok: false; why: string } {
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
function refusedText(refused: readonly RefusedFile[]): string {
  if (!refused.length) return 'git listed no conflicted file';
  const shown = refused.slice(0, 10).map((r) => `\`${r.path}\` (${r.reason})`).join('; ');
  return refused.length > 10 ? `${shown}; and ${refused.length - 10} more` : shown;
}

/**
 * The base conflicts with the branch: undo the merge and send it back. Nobody erred, so no mistake is recorded.
 * `paths` are the conflicted paths read before any resolving; `tried` says why the gate did not resolve them itself.
 */
function gateBaseConflict(job: JobRecord, file: string, target: string, m: { out: string; err: string }, { paths, tried }: { paths?: readonly string[] | null; tried?: string | null } = {}): void {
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
function reworkScopeFacts(job: JobRecord) {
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

/** One entry of job.reroutes: what a passing gate added, and the lessons its new surfaces brought (or why they did not). */
interface RerouteEntry {
  round: number;
  at: string;
  gated: string | undefined;
  surfaces: { name: string; paths: string[] }[];
  reviewers: AddedReviewer[];
  size?: SizeReason;
  redesign?: string[];
  lessons?: string[];
  lessonsProblem?: string;
}

/** A value read as a list: what is not a list holds nothing. */
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Is `f` a resolved file as renderResolvedConflicts takes it? The gate's own resolution (classifyBaseConflict, completeRegeneration) made each one. */
const isRenderedFile = (f: unknown): f is RenderedFile => isPlain(f) && typeof f.path === 'string' && isOneOf(['text', 'regenerate', 'headline'], f.how);

/**
 * Adds the surfaces and reviewers the diff touches but the job's classification missed, and the simplification reviewer a large
 * diff brings (decideReroute, add-only), records them in job.reroutes (with size when the size rule fired), and, for an entry
 * that added surfaces and a job with a lesson set, adds the lessons for the new surfaces (extendLessonSet) and saves job.json at once;
 * a problem is stored as the entry's lessonsProblem. Says what was added under "## Re-route" in the gate file. Returns what was added.
 * When decideReroute sets added.redesign, the entry records the surface names as redesign and the job is sent back to design (sendBackToDesign) before the lesson-set save, so any save that keeps the new surfaces keeps the return.
 */
function applyReroute(job: JobRecord, file: string, files: string[]): RerouteAdded {
  const stats = job.lastGate?.stats;
  const lines = stats && typeof stats === 'object' ? stats.added + stats.removed : NaN;
  const d = decideReroute({ job, files, lines }, cfg);
  const { surfaces, reviewers, size, redesign } = d.added;
  const entry: RerouteEntry | null = surfaces.length || reviewers.length
    ? {
      round: job.round, at: new Date().toISOString(), gated: job.lastGate?.head, surfaces: surfaces.map((s) => ({ name: s.name, paths: s.paths.slice(0, 20) })), reviewers,
      ...(size && { size }), ...(redesign && { redesign: redesign.surfaces.map((s) => s.name) }),
    }
    : null;
  if (surfaces.length) job.surfaces = d.surfaces;
  if (entry) {
    const reroutes: unknown[] = Array.isArray(job.reroutes) ? job.reroutes : [];
    job.reroutes = reroutes;
    reroutes.push(entry);
  }
  if (reviewers.length) job.reviewers = d.reviewers.filter(isStoredReviewer);
  if (d.stages && isPlain(job.plan)) job.plan.stages = d.stages;
  const text = readFileSync(join(jobDir(job.id), file), 'utf8').trimEnd();
  writeJobFile(job, file, `${text}\n\n## Re-route\n\n${renderReroute(d.added)}`);
  if (redesign) sendBackToDesign(job, entry?.redesign ?? []);
  // An entry is made whenever surfaces were added.
  if (entry && surfaces.length && hasLessonSet(job)) {
    const problem = extendLessons(job, entry);
    if (problem) entry.lessonsProblem = problem;
  }
  return d.added;
}

/**
 * The gate's return to design: a human plan review made due whatever the config says, the design and spec check stages on the
 * plan, the spec round moved on when its spec check already ran, the gate's failure counters cleared, and the move to design.
 * The review round, verdicts and lastGate stay: no review was spent. In memory only; the caller saves.
 */
function sendBackToDesign(job: JobRecord, names: readonly string[]): void {
  job.planReview = true;
  job.planApproved = false;
  if (isPlain(job.plan)) {
    job.plan.design = true;
    job.plan.specCheck = job.plan.specCheck === true || Boolean(cfg.specReview);
  }
  if (existsSync(join(jobDir(job.id), 'grill-' + job.specRound + '.md'))) job.specRound += 1;
  job.gateFailures = 0;
  job.gateSignatures = [];
  transition(job, 'design', `re-route: ${names.join(', ')}`);
}

/**
 * Adds to the job's lesson set each lesson in the memory that applies to its grown surfaces, records their ids as the
 * re-route entry's lessons, and saves job.json at once, so the file and its digest are not left apart while the gate goes
 * on. Returns null, or why the set was not extended; never throws, so the gate always goes on.
 */
function extendLessons(job: JobRecord, entry: RerouteEntry): string | null {
  try {
    const read = lessonsForJob(job);
    if (!read.ok) return read.problem;
    let memory: unknown;
    try { memory = loadLessons(); } catch { return 'factory/memory/lessons.json cannot be read, so the job\'s lesson set was not extended.'; }
    if (!Array.isArray(memory)) return 'factory/memory/lessons.json is not a list of lessons, so the job\'s lesson set was not extended.';
    const set = extendLessonSet(read.lessons, memory, { type: job.type, surfaces: job.surfaces }, cfg);
    if (!set.added.length) return null;
    const unwritten = writeLessonSet(job, set);
    if (unwritten) return unwritten;
    entry.lessons = set.added;
    saveJob(job);
    return null;
  } catch (e) {
    return `The job's lesson set was not extended: ${errorCode(e)}.`;
  }
}

/** The ticket comment for a gate re-route: the return to design, the reviewers the touched surfaces brought, and the one a large diff brought. */
function rerouteComment(job: JobRecord, { surfaces, reviewers, size, redesign }: RerouteAdded): string {
  const named = (list: readonly AddedSurface[]): string => list.map((s) => `${s.name} (${String(s.paths[0]).replace(LINE_BREAKERS, ' ')})`).join(', ');
  const touched = named(surfaces);
  const bySurface = reviewers.filter((r) => !size || r.name !== 'simplification').map((r) => r.name);
  const why = [
    ...(redesign ? [`the plan did not cover ${named(redesign.surfaces)}, so the job goes back to design and spec, and a human reviews the plan before it builds again`] : []),
    ...(bySurface.length ? [`the build touches ${touched}, so ${bySurface.join(', ')} now review it`] : []),
    ...(size ? [`the diff has ${size.lines} changed lines, so simplification now reviews it`] : []),
  ];
  const stages = dig(job.plan, 'stages') || [];
  return `${why.join(', and ')}, from round ${job.round}. Pipeline: ${(Array.isArray(stages) ? stages : []).join(' → ')}.`;
}

/** Decides who reviews this round and what each reads, records both, and says so at the end of the gate file the approver reads. */
function recordPanel(job: JobRecord, file: string, target: string): void {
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

commands.gate = ({ _ }) => {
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

function prBody(job: JobRecord): string {
  const dir = jobDir(job.id);
  const read = (f: string): string => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8').trim() : '');
  const fewer = (p: unknown): string => {
    const count = listOf(dig(p, 'reviewers')).length;
    return dig(p, 'rule') === 'conflict-only' ? ` (conflict-only: ${count === 1 ? 'one reviewer' : `${count} reviewers`})` : '';
  };
  const rounds = Object.entries(job.verdicts).filter(([, v]) => Object.keys(v).length).map(([round, v]) => `- Round ${round}: ${Object.entries(v).map(([n, x]) => `${n} ${x.verdict}`).join(', ')}${fewer(dig(job.panels, round))}`);
  const spec = read('spec.md');
  const gate: LastGate = job.lastGate || { checks: [] };
  const sha = (s: string): string => s.slice(0, 7);
  const when = !gate.head || !gate.base ? 'These ran on this exact commit before any reviewer saw it.'
    : gate.rechecked ? `These ran on this exact commit (${sha(gate.head)}) after the factory merged ${job.baseRef} at ${sha(gate.base)} into the branch. The reviewers saw the branch before that merge, which brought in only the base's own commits.`
      : gate.merged ? `These ran on this exact commit (${sha(gate.head)}), after the factory merged ${job.baseRef} at ${sha(String(dig(gate.merged, 'base')))} into the branch, before any reviewer saw it.`
      : `These ran on this exact commit (${sha(gate.head)}, checked against ${job.baseRef} at ${sha(gate.base)}) before any reviewer saw it.`;
  const gateChecks = gate.checks ?? [];
  const ran = gateChecks.length
    ? gateChecks.map((c) => `| \`${c.cmd}\`${c.set === 'job' ? " (this job's config)" : ''} | ${c.pass ? 'passed' : 'FAILED'} | ${formatDuration(c.ms)} |`)
    : ['| (no checks configured) | - | - |'];
  ran.push(...skippedCheckRows(gate.skipped));
  let proof: { text: string } | null = null;
  try { proof = renderEvidenceSummary(JSON.parse(read(`evidence-${gate.round ?? job.round}.json`) || 'null')); } catch { /* an unreadable record leaves the section out */ }
  const fold = (title: string, body: string): string => (body ? `<details><summary>${title}</summary>\n\n${body.length > 20000 ? `${body.slice(0, 20000)}\n\n(truncated)` : body}\n\n</details>` : '');
  return [
    finishPrDescription(read('pr.md')),
    `### Checks the factory ran\n\n${when}\n\n| Check | Result | Time |\n|---|---|---|\n${ran.join('\n')}`,
    proof?.text ?? '',
    `### Reviews\n\n${rounds.join('\n') || 'Reviews have not run yet.'}`,
    RECORDS.enabled ? `### Job record\n\n${job.record?.link ? `Every stage file of this job: ${job.record.link}` : 'Published when the job reaches a decision.'}` : '',
    '---',
    job.issue ? closingLine(job.issue) : '',
    '> This pull request was written and reviewed by AI agents in the software factory. A human owns the decision to ship it.',
    `**Kind:** ${job.type} | **Risk:** ${job.risk} | **Touches:** ${listOf(job.surfaces).join(', ') || 'nothing flagged'} | **Review rounds:** ${job.round} | **Gate failures:** ${job.gateFailures}`,
    fold('Builder notes', read(`build-${job.round}.md`)),
    fold('Design', read('design.md')),
    fold('Spec', spec),
  ].filter(Boolean).join('\n\n');
}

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

/** Re-renders the open pull request's body from the job folder. */
function refreshPullBody(job: JobRecord): void {
  codeHost.updatePull(job.pr?.number, { body: hostText(job, prBody(job)) });
}

function openPr(job: JobRecord): void {
  if (!job.issue || !codeHost.enabled || !hasOrigin()) return;
  const push = gitTry(['push', '-u', 'origin', job.branch], worktreeOf(job));
  if (!push.ok) throw Object.assign(new Error(`git push failed: ${push.err}`), { push: true, detail: push.err });
  // What was pushed, and when: a head pushed moments ago may have checks the host has not reported yet (decideHostMerge).
  const at = new Date().toISOString();
  const recordPush = (pr: NonNullable<Job['pr']>): void => { const head = gitTry(['rev-parse', '--verify', `${job.branch}^{commit}`]); pr.pushed = head.ok ? { head: head.out, at } : null; };
  if (job.pr) { recordPush(job.pr); refreshPullBody(job); return; }
  const pr = pullOf(codeHost.openPull({ head: job.branch, base: job.base, title: pullTitle(job.title, job.issue), body: hostText(job, prBody(job)) }));
  job.pr = pr;
  recordPush(pr);
  const issue = job.issue;
  tellTicket(job, 'link the pull request', () => tracker.linkPull(issue, { url: String(pr.url), number: pr.number, title: pullTitle(job.title, issue) }));
}

/** An opened pull request as job.pr keeps it: the host's url and number, each null when the host gave none of that type. */
function pullOf(opened: OpenedPull): NonNullable<Job['pr']> {
  return { url: typeof opened.url === 'string' ? opened.url : null, number: typeof opened.number === 'number' ? opened.number : null };
}

/** The clock and the push record decideHostMerge needs; `since` is when the wait for the host's checks began. */
const waitFacts = (job: JobRecord, since: unknown = dig(job.checksWait, 'since') ?? null) => ({ now: Date.now(), pushed: job.pr?.pushed ?? null, since });

commands.verdict = ({ _, flags }) => {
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

/** A file's text, or '' when it is missing or unreadable (a directory included). */
function readJobText(file: string): string {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}

/** Removes an earlier round's code-written decision.md and its record, so neither outlives the round that wrote them. */
function clearCodeDecision(job: JobRecord): void {
  const file = join(jobDir(job.id), 'decision.md');
  if (isCodeDecision(readJobText(file))) try { unlinkSync(file); } catch { /* the next verdict tries again */ }
  if (job.approval?.decidedBy === 'code') delete job.approval;
}

const short = (sha: unknown): string => String(sha).slice(0, 7);

/** git merge-base --is-ancestor: exit 0 true, 1 false, anything else null. */
function isAncestor(a: string, b: string): boolean | null {
  const r = gitTry(['merge-base', '--is-ancestor', a, b]);
  return r.code === 0 ? true : r.code === 1 ? false : null;
}

/** The pull request as the host sees it; null with no pull request, GitHub off, or an answer that is not JSON. */
function hostFacts(job: JobRecord): unknown {
  return job.pr && codeHost.enabled ? codeHost.pull(job.pr.number) : null;
}

/** The remote branch's head, fetched into its tracking ref only (never the job's branch); '' when it cannot be read. */
function remoteHead(job: JobRecord): string {
  const ref = `refs/remotes/origin/${job.branch}`;
  const r = gitTry(['fetch', 'origin', `+refs/heads/${job.branch}:${ref}`]).ok ? gitTry(['rev-parse', '--verify', `${ref}^{commit}`]) : { ok: false, out: '' };
  return r.ok ? r.out : '';
}

/** decideHeadPin with the remote branch's real head, read when the host shows a commit other than the pinned one. */
function pinRemote(job: JobRecord, remote: string = remoteHead(job)): HeadPinDecision {
  const pinned = job.lastGate?.head ?? null;
  const l = gitTry(['rev-parse', '--verify', `${job.branch}^{commit}`]);
  const moved = remote && remote !== pinned ? remote : l.ok ? l.out : '';
  return decideHeadPin({ pinned, local: l.ok ? l.out : '', remote, keepsPinned: pinned && moved ? isAncestor(pinned, moved) : null }, job, cfg);
}

/** In tryMerge: when the host shows another head and the fetched remote confirms it moved, act on it (a headline). */
function hostMoved(job: JobRecord, h: HostMergeDecision): string | null {
  const d = h.next === 'head-moved' ? pinRemote(job) : null;
  return d && d.next !== 'merge' ? moveHead(job, d, true) : null;
}

/** The branch moved after review and descends from the reviewed head: fast-forward the worktree to it and gate it as a new round, with the last build note carried forward. Throws before changing anything when that cannot be done. */
function reGate(job: JobRecord, d: Extract<HeadPinDecision, { next: 'gate' }>): string {
  const [wt, reviewed, from] = [worktreeOf(job), job.lastGate?.head, job.round];
  const dirty = git(['status', '--porcelain'], wt);
  const ff = dirty ? { ok: false, err: `uncommitted changes:\n${dirty}` } : git(['rev-parse', 'HEAD'], wt) === d.sha ? { ok: true, err: '' } : gitTry(['merge', '--ff-only', d.sha], wt);
  if (!ff.ok) throw new Error(`Could not fast-forward the worktree to ${short(d.sha)}: ${tail(ff.err, 20)}`);
  const note = join(jobDir(job.id), `build-${from}.md`);
  const shas = `Reviewed head: ${reviewed}.\nNew head: ${d.sha}.`;
  writeJobFile(job, `build-${d.round}.md`, `${existsSync(note) ? readFileSync(note, 'utf8').trimEnd() : `# Build, round ${d.round}`}\n\n## Carried forward\n\nCopied by the factory from round ${from}: nobody rebuilt, the branch moved after review. Every citation is checked again against the new head.\n\n${shas}`);
  writeJobFile(job, `merge-${from}.md`, `# Merge, round ${from}: re-gate\n\n${d.reason}\n\n${shas}`);
  Object.assign(job, { reopened: { round: d.round, rule: 'head-moved', reviewedHead: reviewed }, round: d.round, blockedReason: null, waitingFor: null, attribution: { exemptHead: d.sha } });
  delete job.hostCheck;
  transition(job, 'gate', `head moved: ${short(reviewed)} → ${short(d.sha)}, re-gating`);
  comment(job, `the branch moved after review (${short(reviewed)} → ${short(d.sha)}). Round ${job.round} goes through the gate and the full review again.`);
  return `The branch moved after review. Round ${job.round} goes through the gate again.`;
}

/** Acts on a decideHeadPin outcome other than merge: re-gate, or wait for a person. Only a wait inside tryMerge keeps prevStage 'approve', so approve-human retries it; on the verdict path the job never reached approve. */
function moveHead(job: JobRecord, d: Extract<BaseCheckDecision, { next: 'gate' | 'human' }>, inMerge: boolean, prefix = ''): string {
  try {
    if (d.next === 'gate') return reGate(job, d);
    blockJob(job, `${prefix}${d.reason}`, 'approval');
  } catch (e) {
    blockJob(job, `Re-gate failed: ${dig(e, 'message')} Send it back with feedback, or reject it.`, 'approval');
  }
  if (inMerge) job.prevStage = 'approve';
  return 'The branch moved after review, and a person must decide.';
}

/** Why the host will not merge yet: a decideHostMerge wait, or one job.mjs makes after the host's merge call. */
interface HostHold {
  rule: string;
  reason: string;
  nextStep: string;
  blockers?: string[];
}

/** The host will not merge yet: wait in 'host', so approve-human retries the merge once the host condition changes. */
function waitHost(job: JobRecord, h: HostHold): string {
  const nextStep = h.nextStep.replace('<id>', job.id);
  job.hostCheck = { at: new Date().toISOString(), when: 'merge', next: 'wait', rule: h.rule, reason: h.reason, nextStep, blockers: h.blockers ?? [], note: null };
  blockJob(job, `${h.reason} Next: ${nextStep}`, 'host');
  job.prevStage = 'approve';
  return `The host will not merge it yet (${h.rule}).`;
}

/**
 * The merge is approved and only the host's checks are still running: wait in approve, where `merge <id>` merges once
 * they pass. A first entry records who approved and when the wait began; a re-entry keeps both, so the deadline holds.
 */
function enterChecksWait(job: JobRecord, by: string, h: HostPending): string {
  const first = !waitingOnChecks(job);
  const checks = h.blockers.join(', ');
  if (first) {
    transition(job, 'approve', "approved; waiting for the host's checks");
    job.checksWait = { by, since: new Date().toISOString() };
  }
  Object.assign(job, { waitingFor: 'checks', blockedReason: null });
  job.hostCheck = { at: new Date().toISOString(), when: 'merge', next: 'pending', rule: h.rule, reason: h.reason, nextStep: h.nextStep.replace('<id>', job.id), blockers: h.blockers, note: null };
  if (first) comment(job, `the merge is approved (by ${by === 'human' ? 'a human' : 'the factory'}); waiting for the host's checks (${checks}), up to ${cfg.hostWaitMinutes} minutes.`);
  return `Waiting for the host's checks (${checks}).`;
}

/**
 * Records a merge the host or git has made. `files` is read before a local merge removes the worktree. It stores
 * filesChanged and the first 300 changed paths (filesRecord).
 */
function recordMerged(job: JobRecord, by: string, files: string[] = changedFiles(job)): string {
  measureRepo(job);
  cleanupWorktree(job);
  if (job.pr && codeHost.enabled) gitTry(['push', 'origin', '--delete', job.branch]);
  job.mergedBy = by;
  Object.assign(job, filesRecord(files));
  transition(job, 'merged', `merged by ${by}`);
  comment(job, `merged (${by === 'human' ? 'approved by a human' : 'auto-merged by the factory'}).`);
  const issue = job.issue;
  // tellTicket calls this only for a job with a ticket.
  tellTicket(job, 'mark the ticket done', () => { if (issue) tracker.resolve(issue, { url: job.pr?.url ?? null }); });
  return `Merged (${by}).`;
}

/** The landed commit's body: mergeMessage over the branch's non-merge commits from `pinned` not on the base, oldest first, read in the main checkout. Throws when git does. */
function landedBody(job: JobRecord, pinned: string): string {
  const commits = commitRecords(git(['log', '-z', '--no-merges', '--reverse', `--format=${COMMIT_LOG_FORMAT}`, pinned, `^${job.baseRef}`]));
  return mergeMessage({ jobId: job.id, commits });
}

/**
 * Sets job.repoSize to the size of the merged commit's tree (repoSizeFrom), read from the object store before the
 * worktree is cleaned up. Measuring must never block recording a merge: any failure leaves the key unset.
 */
function measureRepo(job: JobRecord): void {
  try {
    const head = job.lastGate?.head;
    const size = treeSize(head);
    if (size && head) job.repoSize = { commit: head, ...size, at: new Date().toISOString() };
  } catch { /* no size is recorded; the merge is */ }
}

/** repoSizeFrom's count of the tree at commit `head`, read from the object store; null when it cannot be read. Never throws. */
function treeSize(head: unknown): RepoSize | null {
  try {
    if (typeof head !== 'string' || !head) return null;
    // The empty tree's id, from git so it holds for SHA-1 and SHA-256 repositories alike; stdin is empty.
    const empty = gitTry(['hash-object', '-t', 'tree', '--stdin']);
    if (!empty.ok || !empty.out) return null;
    const diff = gitRaw(['diff', '--numstat', '-z', '--no-renames', '--no-textconv', '--no-ext-diff', empty.out, head]);
    return diff.ok ? repoSizeFrom(diff.out, cfg) : null;
  } catch {
    return null;
  }
}

/** The size the approval rules read for growth.budget (#510): the gated head's tree, measured only while the budget is on. */
const budgetSize = (job: JobRecord) => (sizeBudget(cfg) === null ? null : treeSize(job.lastGate?.head));

/** Merges exactly the pinned head (job.lastGate.head), with mergeMessage as the landed commit's body (none for the rebase method), and records it only once the host or git says it merged. */
function doMerge(job: JobRecord, by: string): string {
  const pinned = job.lastGate?.head;
  if (!pinned) throw new Error('No reviewed commit is recorded, so nothing can be merged.');
  const body = landedBody(job, pinned);
  const pr = job.pr;
  if (pr && codeHost.enabled) {
    const m = attempt(() => codeHost.merge(pr.number, { method: cfg.approval.mergeMethod, head: pinned, body: hostText(job, body) }));
    const view = hostFacts(job);
    const h = decideHostMerge(view, pinned, 'merge', waitFacts(job), cfg);
    if (m.ok) return h.next === 'merge' && h.merged ? recordMerged(job, by) : waitHost(job, { rule: 'host-queued', reason: `The host queued the merge (state ${dig(view, 'state') ?? 'unknown'}); it has not merged yet.`, nextStep: HOST_NEXT_STEP['host-queued'] });
    // Refused: a moved head, running checks or a host rule explains it; otherwise the host's own words do.
    if (h.next === 'pending') return enterChecksWait(job, by, h);
    return hostMoved(job, h) ?? waitHost(job, h.next === 'wait' ? h : { rule: 'host-refused', reason: tail(m.ok ? '' : m.err, 20), nextStep: HOST_NEXT_STEP['host-refused'] });
  }
  const current = git(['branch', '--show-current']);
  if (current !== job.base) throw new Error(`The main checkout is on "${current}", not "${job.base}". Switch to ${job.base} and retry.`);
  const files = changedFiles(job);
  if (job.worktree !== null && existsSync(job.worktree)) gitTry(['worktree', 'remove', '--force', job.worktree]);
  const m = gitTry(['merge', '--no-ff', '-m', `Merge ${job.branch}: ${job.title}\n\n${body}`, pinned]);
  if (!m.ok) { gitTry(['merge', '--abort']); throw new Error(`git merge failed: ${m.err || m.out}`); }
  return recordMerged(job, by, files);
}

/** What the base check needs from git. Any git error throws, and the job is blocked rather than merged. */
function baseFacts(job: JobRecord): { target: string; facts: BaseCheckFacts & { gatedHead: string | null; head: string } } {
  if (job.baseRef.startsWith('origin/')) gitTry(['fetch', 'origin', job.base]);
  const target = git(['rev-parse', '--verify', `${job.baseRef}^{commit}`]);
  const head = git(['rev-parse', '--verify', `${job.branch}^{commit}`]);
  const contained = gitTry(['merge-base', '--is-ancestor', target, head]);
  if (contained.code !== 0 && contained.code !== 1) throw new Error(`git merge-base failed: ${contained.err}`);
  const worktree = job.worktree ? existsSync(job.worktree) : false;
  const gatedHead = job.lastGate?.head || null;
  const keepsPinned = gatedHead && head !== gatedHead ? isAncestor(gatedHead, head) : null;
  return { target, facts: { gatedHead, head, keepsPinned, baseInHead: contained.code === 0, worktree, merge: null, checks: null } };
}

/** The base moved: merge its tip into the branch and run the whole gate on the result, then decide again. */
function recheckBase(job: JobRecord, target: string, facts: BaseCheckFacts): { d: BaseCheckDecision; run: GateOutcome | null } {
  const wt = worktreeOf(job);
  const file = `base-${job.round}.md`;
  const moved = `The base branch moved: ${job.baseRef} is at ${target.slice(0, 7)}, which the gated branch did not contain.`;
  adoptAttribution(job);
  const m = gitTry(['merge', '--no-ff', '-m', withTrailers(`Merge ${job.baseRef} into ${job.branch}`, job.id, 'approve'), target], wt);
  let run: GateOutcome | null = null;
  if (!m.ok) {
    gitTry(['merge', '--abort'], wt); // fails harmlessly when git refused to start the merge
    writeJobFile(job, file, `# Base check, round ${job.round}: FAIL\n\n${moved} Merging it into the branch failed.\n\nChecked against ${job.baseRef} at ${target.slice(0, 7)}.\n\n## Must fix\n\n- Merge ${job.baseRef} into the branch and resolve the conflicts, then make the gate pass on the result.\n\n### Output of \`git merge\`\n\n\`\`\`\n${tail(`${m.out}\n${m.err}`.trim())}\n\`\`\``);
  } else run = runGate(job, file, 'Base check', { intro: `${moved} The factory merged it into the branch and ran the whole gate again.\n\n`, base: target });
  const after = { ...facts, head: git(['rev-parse', 'HEAD'], wt), merge: m.ok ? 'clean' : 'conflict', checks: run && (run.pass ? 'pass' : 'fail'), skipped: run ? run.record.skipped : undefined };
  return { d: decideBaseCheck(after, job, cfg), run };
}

/**
 * The base re-check skipped a check the approved record did not: keep the re-run record, so the next approve-human
 * merges what the human was shown, update the pull request, and wait for a human. A failed push is added to the
 * reason, never put in its place.
 */
function holdNewSkip(job: JobRecord, d: Extract<BaseCheckDecision, { reason: string }>, run: GateOutcome | null, target: string): string {
  if (!run) throw new Error('The base check skipped a new check without running the gate.');
  job.lastGate = { ...run.record, rechecked: true };
  transition(job, job.stage, `base moved: merged ${target.slice(0, 7)} and re-checked`);
  saveJob(job);
  let pushed = '';
  try { openPr(job); } catch (e) { pushed = String(dig(e, 'message')).trim(); }
  blockJob(job, `${d.reason} See base-${job.round}.md.${pushed ? ` The pull request could not be updated: ${pushed}.` : ''}`, 'approval');
  job.prevStage = 'approve';
  return 'The base check skipped a new check: a human must approve the merge.';
}

/** Merges only what was checked and reviewed: the pinned head, after the base check (see decideBaseCheck) and, with a pull request, the host's own read (see decideHostMerge). A moved head re-gates; a host that will refuse waits. */
function tryMerge(job: JobRecord, by: string): void {
  try {
    const hosted = Boolean(job.pr && codeHost.enabled);
    let view = hostFacts(job);
    if (hosted) {
      // Read first: a queued merge that has landed is recorded, and a moved remote head is decided before the base check.
      const h = decideHostMerge(view, job.lastGate?.head, 'merge', waitFacts(job), cfg);
      if (h.next === 'merge' && h.merged) return report(job, recordMerged(job, by));
      const moved = hostMoved(job, h);
      if (moved) return report(job, moved);
    }
    const { target, facts } = baseFacts(job);
    let d = decideBaseCheck(facts, job, cfg);
    let run: GateOutcome | null = null;
    if (d.next === 'recheck') ({ d, run } = recheckBase(job, target, facts));
    if ('rule' in d && d.rule === 'base-new-skip') return report(job, holdNewSkip(job, d, run, target));
    if (d.next === 'build') {
      const file = `base-${job.round}.md`;
      // Why the next round exists, and the head every reviewer passed: the gate reads both to pick its panel.
      job.reopened = { round: d.round, rule: d.rule, reviewedHead: facts.gatedHead, base: target };
      job.round = d.round;
      if ('baseRounds' in d) job.baseRounds = d.baseRounds;
      job.blockedReason = null;
      job.waitingFor = null;
      transition(job, 'build', `base moved: see ${file}`);
      comment(job, `the base branch moved and the combination did not pass. Back to the builder: see ${file}.`);
      return report(job, `Base check FAILED. The builder must read ${file} and fix it.`);
    }
    if (d.next === 'gate' || d.next === 'human') return report(job, moveHead(job, d, true));
    if (run) {
      job.lastGate = { ...run.record, rechecked: true };
      transition(job, job.stage, `base moved: merged ${target.slice(0, 7)} and re-checked`);
      saveJob(job);
      openPr(job);
      view = hostFacts(job);
    }
    if (hosted) {
      const h = decideHostMerge(view, job.lastGate?.head, 'merge', waitFacts(job), cfg);
      const stop = hostMoved(job, h) ?? (h.next === 'wait' ? waitHost(job, h) : h.next === 'pending' ? enterChecksWait(job, by, h) : null);
      if (stop) return report(job, stop);
    }
    return report(job, doMerge(job, by));
  } catch (e) {
    blockJob(job, `Merge failed: ${String(dig(e, 'stderr') || dig(e, 'message')).trim()}`, 'approval');
    job.prevStage = 'approve';
    return report(job, 'Merge failed.');
  }
}

commands.approve = ({ _, flags }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'approve');
  if (waitingOnChecks(job)) fail(`Job ${job.id} is waiting for the host's checks, and its merge is already approved (by ${job.checksWait?.by}). Run: ${SELF} merge ${job.id}`);
  if (!isOneOf(['merge', 'escalate'], flags.decision)) fail('--decision must be merge or escalate');
  const decision = join(jobDir(job.id), 'decision.md');
  if (!existsSync(decision)) fail(`decision.md is missing from ${jobDir(job.id)}. The approver must write it before its recommendation is recorded.`);
  if (isCodeDecision(readJobText(decision))) fail('decision.md was written by the factory, not the approver. The approver must write its own decision.md before its recommendation is recorded.');
  const verdict = decideApproval({ job, recommendation: flags.decision, files: touchedPaths(job), size: budgetSize(job) }, cfg);
  const reason = flags.reason === true ? '' : flags.reason || '';
  job.approval = { decidedBy: 'approver', round: job.round, recommendation: flags.decision, reason, escalations: verdict.reasons, at: new Date().toISOString() };
  if (verdict.merge) return tryMerge(job, 'factory');
  const why = [...verdict.reasons, reason].filter(Boolean).join('. ');
  blockJob(job, `Approval needed: ${why}.${job.pr ? ` Review ${job.pr.url}` : ''}`, 'approval');
  report(job, 'Escalated to a human.');
};

/** Why `merge` cannot run this job, or null. It never fails itself, so a run can also ask it of the job it reloads. */
function mergeRefusal(job: JobRecord): string | null {
  const stage = stageRefusal(job, 'approve');
  if (stage) return stage;
  if (!waitingOnChecks(job)) return `Job ${job.id} is not waiting for the host's checks, so there is nothing to merge.\n${nextHint(job)}`;
  if (!codeHost.enabled || !job.pr) return `Job ${job.id} is waiting for the host's checks, but the host cannot be read here (GitHub is off or there is no pull request). Run merge where gh works, or reject the job.`;
  return null;
}

const mergeLockPath = (job: JobRecord) => join(jobDir(job.id), 'merge.lock');
const readMergeLock = (job: JobRecord): string => { try { return readFileSync(mergeLockPath(job), 'utf8'); } catch { return ''; } };

/**
 * Takes the job's merge.lock, so two `merge` runs never wait for one job at once: { held: false } when this run now
 * holds it, { held: true, at } when a live run does. A lock that is unreadable, old, or names a dead process (or this
 * run's own pid, which the operating system may have reused) is stale and is replaced.
 */
function takeMergeLock(job: JobRecord): { held: false } | { held: true; at: string } {
  const create = (): boolean => {
    let fd: number;
    try { fd = openSync(mergeLockPath(job), 'wx'); } catch (e) { if (dig(e, 'code') === 'EEXIST') return false; throw e; }
    try { writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); } finally { closeSync(fd); }
    return true;
  };
  const heldBy = (text: string): { held: true; at: string } => {
    let at: unknown;
    try { at = dig(JSON.parse(text), 'at'); } catch { /* an unreadable lock: when its run started is unknown */ }
    return { held: true, at: typeof at === 'string' ? at.replace(LINE_BREAKERS, ' ').slice(0, 40) : 'at an unknown time' };
  };
  const alive = (pid: number): boolean => { if (pid === process.pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return dig(e, 'code') === 'EPERM'; } };
  if (create()) return { held: false };
  const text = readMergeLock(job);
  if (mergeLockHeld(text, Date.now(), alive)) return heldBy(text);
  try { unlinkSync(mergeLockPath(job)); } catch (e) { if (dig(e, 'code') !== 'ENOENT') throw e; }
  return create() ? { held: false } : heldBy(readMergeLock(job));
}

/** Removes the job's merge.lock only while it still names this run; never throws. */
function dropMergeLock(job: JobRecord): void {
  try { if (dig(JSON.parse(readMergeLock(job)), 'pid') === process.pid) unlinkSync(mergeLockPath(job)); } catch { /* another run's lock, or none: leave it */ }
}

const sleep = (ms: number): void => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/**
 * An approved merge waits for the host's checks: watch them for one slice (at most HOST_WATCH_SLICE_MS, never past the
 * wait's deadline), then reload the job and merge through tryMerge, which reads the host again. Writes nothing while it
 * waits, and nothing at all when the job changed meanwhile.
 */
commands.merge = ({ _ }) => {
  const job = loadJob(_[0]);
  const refused = mergeRefusal(job);
  if (refused) fail(refused);
  const lock = takeMergeLock(job);
  if (lock.held) {
    return say(`Another merge run is already waiting for this job's checks; nothing was done.\n[${job.id}] stage=${job.stage} round=${job.round}\n`
      + `NEXT: another merge run is already waiting for this job's checks (started ${lock.at}). Advance other jobs; run ${SELF} merge ${job.id} again once that run has ended.`);
  }
  try {
    // mergeRefusal passed, so the job waits on checks and checksWait is there (waitingOnChecks).
    const { since, by } = job.checksWait ?? {};
    const end = Date.now() + hostWaitSlice({ now: Date.now(), since }, cfg);
    while (Date.now() < end) {
      const t0 = Date.now();
      // Only passes time: what decides is a fresh read of the host, never how the code host's check watch ended.
      codeHost.watchChecks(job.pr?.number, { intervalSeconds: HOST_POLL_MS / 1000, timeoutMs: Math.max(1, end - t0) });
      if (decideHostMerge(hostFacts(job), job.lastGate?.head, 'merge', waitFacts(job), cfg).next !== 'pending') break;
      const spent = Date.now() - t0;
      if (spent < HOST_POLL_MS) sleep(Math.min(HOST_POLL_MS - spent, end - Date.now()));
    }
    const fresh = loadJob(job.id);
    if (mergeRefusal(fresh) || fresh.checksWait?.since !== since || fresh.checksWait?.by !== by) {
      return say(`The job changed while merge was waiting; nothing was merged.\n[${fresh.id}] stage=${fresh.stage} round=${fresh.round}\n${nextHint(fresh)}`);
    }
    return tryMerge(fresh, String(fresh.checksWait?.by));
  } finally {
    dropMergeLock(job);
  }
};

/**
 * The spec check's recommended answers are accepted, by a human (`by` is 'human') or by the factory
 * itself ('factory'): the spec writer gets them as feedback-<n>.md, with the protected-path reasons the factory
 * `waived` listed for the spec's decisions table. Returns n.
 */
function acceptRecommendations(job: JobRecord, by: string, waived?: readonly string[] | null): number {
  const n = jobFiles(job.id).filter((f) => f.startsWith('feedback-')).length + 1;
  const grill = 'grill-' + job.specRound + '.md';
  writeJobFile(job, 'feedback-' + n + '.md', by === 'human'
    ? '# Human feedback ' + n + '\n\nThe human accepted every recommended answer in ' + grill + '. Write them into the spec as decisions.'
    : '# Factory feedback ' + n + '\n\nThe factory accepted every recommended answer in ' + grill + ', because no item needed a human. Write them into the spec as decisions.'
      + waivedNote(waived, grill, 'feedback-' + n + '.md').feedback);
  settleSpecRound(job, 'accepted');
  job.specRound += 1;
  // A person who accepts the answers has seen the loop, so the stall brake starts over; the factory's own answer never clears it.
  if (by === 'human') job.specSignatures = [];
  job.blockedReason = null;
  job.waitingFor = null;
  transition(job, 'spec', by === 'human' ? 'human accepted the recommended answers' : AUTO_ANSWER_NOTE);
  return n;
}

commands['approve-human'] = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'needs-human');
  const waiting = job.waitingFor;
  if (waiting === 'budget') {
    // A fresh cap from what the job has spent so far, for the stage that was about to run.
    job.budgetGrants = [...(Array.isArray(job.budgetGrants) ? job.budgetGrants : []), budgetGrant(job, cfg)];
    job.blockedReason = null;
    job.waitingFor = null;
    // blockJob moved the job to needs-human, so prevStage names the stage it left.
    transition(job, String(job.prevStage), 'budget raised by a human');
    comment(job, 'spending cap raised by a human. Continuing.');
    return report(job, 'Budget raised: the job continues with a fresh cap.');
  }
  if (waiting === 'plan') {
    job.planApproved = true;
    job.blockedReason = null;
    job.waitingFor = null;
    toBuild(job, 'plan approved by human');
    comment(job, 'plan approved by a human. Building.');
    return report(job, 'Plan approved.');
  }
  if (waiting === 'answers' && job.prevStage === 'grill') {
    acceptRecommendations(job, 'human');
    return report(job, 'Recommended answers accepted. The spec writer will fold them in.');
  }
  if ((waiting === 'approval' || waiting === 'host') && job.prevStage === 'approve') return tryMerge(job, 'human');
  if (waiting === 'pick') {
    job.blockedReason = null;
    job.waitingFor = null;
    transition(job, 'intake', 'pick approved by human');
    comment(job, 'pick approved by a human. Starting intake.');
    return report(job, 'Pick approved.');
  }
  fail(`This job was blocked during "${job.prevStage}", so there is nothing to approve. Reply with: ${SELF} feedback ${job.id} "<guidance>"`);
};

commands.feedback = ({ _, flags }) => {
  const job = loadJob(_[0]);
  const text = _.slice(1).join(' ').trim();
  if (!text) fail('Usage: feedback <job> "<what the human said>" [--to <stage>]');
  if (isTerminal(job.stage)) fail(`Job ${job.id} is already ${job.stage}.`);
  const n = jobFiles(job.id).filter((f) => f.startsWith('feedback-')).length + 1;
  writeJobFile(job, `feedback-${n}.md`, `# Human feedback ${n}\n\nGiven while the job was in: ${job.stage}${job.blockedReason ? ` (${job.blockedReason})` : ''}\n\n${text}`);
  // Guidance on a pick waiting to start corrects nothing the factory did, so it is no mistake.
  if (job.waitingFor !== 'pick') recordMistake(job, job.stage === 'needs-human' ? job.prevStage : job.stage, job.waitingFor === 'answers' ? 'human-answer' : 'human-correction', text);
  if (job.stage !== 'needs-human') return report(job, `Feedback recorded as feedback-${n}.md.`);
  // Feedback on a job stopped at its cap resumes it with a fresh cap, so it does not stop again at once.
  if (job.waitingFor === 'budget') job.budgetGrants = [...(Array.isArray(job.budgetGrants) ? job.budgetGrants : []), budgetGrant(job, cfg)];
  const prev = job.prevStage;
  const to = flags.to || (prev === 'approve' || prev === 'review' || prev === 'gate' ? 'build' : prev === 'grill' ? 'spec' : prev);
  if (!isOneOf(['intake', 'design', 'spec', 'acceptance', 'build'], to)) fail(`Cannot resume into "${to}". Use --to intake, design, spec, acceptance or build.`);
  // Back to intake, the job is planned again: its next accept makes a new lesson set (this also repairs a broken one).
  if (to === 'intake') job.lessonSet = null;
  if (to === 'build' && (prev === 'approve' || prev === 'review')) job.round += 1;
  if (to === 'build') job.gateFailures = 0;
  job.gateSignatures = [];
  job.specSignatures = [];
  job.reviewSignatures = [];
  if (to === 'spec' && existsSync(join(jobDir(job.id), 'grill-' + job.specRound + '.md'))) {
    // A human's answer to the spec check's questions settles them; any other feedback that resumes the spec settles nothing.
    if (prev === 'grill' && job.waitingFor === 'answers') settleSpecRound(job, 'answered');
    job.specRound += 1;
  }
  job.blockedReason = null;
  job.waitingFor = null;
  transition(job, to, `human feedback ${n}`);
  report(job, `Feedback recorded as feedback-${n}.md. Job resumed.`);
};

commands.block = ({ _, flags }) => {
  const job = loadJob(_[0]);
  if (isTerminal(job.stage) || job.stage === 'needs-human') fail(`Job ${job.id} is ${job.stage}.`);
  blockJob(job, typeof flags.reason === 'string' && flags.reason ? flags.reason : 'Blocked by an agent. See the job files.');
  report(job, 'Blocked.');
};

commands.reject = ({ _, flags }) => {
  const job = loadJob(_[0]);
  if (isTerminal(job.stage)) fail(`Job ${job.id} is already ${job.stage}.`);
  const reason = typeof flags.reason === 'string' && flags.reason ? flags.reason : 'Rejected';
  if (job.pr && codeHost.enabled) codeHost.closePull(job.pr.number);
  transition(job, 'rejected', reason);
  cleanupWorktree(job);
  if (job.pr && hasOrigin()) gitTry(['push', 'origin', '--delete', job.branch]);
  comment(job, `rejected. ${reason}`);
  if (job.issue && tracker.enabled) tracker.removeLabel(job.issue, cfg.label);
  report(job, 'Rejected.');
};

const USAGE_HELP = 'Usage: usage <job> --stage <name> (--transcript <file> | --tokens <n> [--model <model>]) [--ms <n>] [--agent <name>] [--cli <name>] [--cli-version <v>]';
// A subagent's meta file holds two short fields; anything larger or odd is treated as absent.
const META_MAX_BYTES = 65536;

// The transcript's key, from its path alone: `<session>/subagents/[...]/agent-<id>.jsonl` is a subagent
// run, `<session>.jsonl` the main session. Read with basename/dirname so either separator works on Windows.
// Ids of any other shape are refused, so the key stored in job.json is always a short opaque id.
function transcriptKey(file: string): { session: string; agent: string | null } | null {
  const base = basename(file);
  const ids = (key: { session: string; agent: string | null }): { session: string; agent: string | null } | null => (TRANSCRIPT_ID.test(key.session) && (key.agent === null || TRANSCRIPT_ID.test(key.agent)) ? key : null);
  const agent = /^agent-(.+)\.jsonl$/.exec(base);
  if (agent) {
    for (let dir = dirname(resolve(file)); dirname(dir) !== dir; dir = dirname(dir)) {
      if (basename(dir) === 'subagents') return ids({ session: basename(dirname(dir)), agent: agent[1] ?? '' });
    }
    return null;
  }
  const main = /^(.+)\.jsonl$/.exec(base);
  return main && base !== 'journal.jsonl' ? ids({ session: main[1] ?? '', agent: null }) : null;
}

// The bytes of `file` when it is a regular file (not a link, folder or device) of at most `max` bytes, else null.
// Never throws, and says nothing: a missing or odd file only means a value is recorded as unknown.
function regularFileBytes(file: string, max = Infinity): Buffer | null {
  try {
    const st = lstatSync(file);
    return st.isFile() && st.size <= max ? readFileSync(file) : null;
  } catch { return null; }
}

// The agent type a subagent transcript's `agent-<id>.meta.json` names, or undefined. Only that field is read.
function metaAgentType(transcript: string, agent: string): unknown {
  const bytes = regularFileBytes(join(dirname(transcript), `agent-${agent}.meta.json`), META_MAX_BYTES);
  if (!bytes) return undefined;
  try {
    const meta: unknown = JSON.parse(bytes.toString('utf8'));
    return isPlain(meta) && Object.hasOwn(meta, 'agentType') ? meta.agentType : undefined;
  } catch { return undefined; }
}

// Who ran the agent: resolveRunIdentity over the flags, the transcript's values and the hash of the stage's brief.
// Each warning is printed; nothing else is.
function runIdentityFor(job: JobRecord, flags: Record<string, FlagValue>, transcript: { agentType: unknown; version: unknown } | null) {
  const brief = briefFileFor(flags.stage);
  const bytes = brief && regularFileBytes(join(JOBS_DIR, job.id, brief));
  const { identity, warnings } = resolveRunIdentity({
    flags: { agent: flags.agent, cli: flags.cli, cliVersion: flags['cli-version'] },
    transcript,
    briefHash: bytes ? atlasHash(bytes) : null,
  });
  for (const w of warnings) say(w);
  return identity;
}

// A bucket's cost; one with unpriced tokens beside a priced part is marked, never shown as complete.
const fmtCost = (b: UsageBucket): string => (b.cost === null ? 'unpriced' : `~$${b.cost.toFixed(2)}${Object.keys(b.unpriced).length ? ' + unpriced' : ''}`);

// Records what an agent run, or the orchestrator's own session, spent. With --transcript, only the
// messages after the newest record of the same transcript are counted, so nothing is charged twice.
// The path is never stored or printed to stdout: it holds the user's home folder name.
// --agent, --cli and --cli-version name who ran it; resolveRunIdentity in core.mts decides what is stored.
commands.usage = ({ _, flags }) => {
  const job = loadJob(_[0]);
  const hasTranscript = flags.transcript !== undefined;
  if (!flags.stage || flags.stage === true || hasTranscript === (flags.tokens !== undefined)) fail(USAGE_HELP);
  const ms = Number(flags.ms) || null;
  const now = new Date().toISOString();
  if (!hasTranscript) {
    const tokens = flags.tokens === true ? NaN : Number(flags.tokens);
    if (!Number.isFinite(tokens)) fail(USAGE_HELP);
    const identity = runIdentityFor(job, flags, null);
    job.usage.push({ stage: flags.stage, model: flags.model || 'unknown', tokens, ms, source: 'legacy', identity, recordedAt: now });
    saveJob(job);
    return say(`Recorded ${tokens} tokens for ${flags.stage}.`);
  }
  const transcript = flagText(flags.transcript) ?? '';
  const key = flags.transcript === true ? null : transcriptKey(transcript);
  if (!key) fail(`${USAGE_HELP}\nThe transcript's name is not one this command reads: expected <session>.jsonl or <session>/subagents/agent-<id>.jsonl, with ids of letters, digits, _ and - only.`);
  let text: string;
  // Only the file name and the error code: the folder holds the user's home folder name.
  try { text = readFileSync(transcript, 'utf8'); } catch (e) { fail(`Cannot read transcript ${basename(transcript)}: ${dig(e, 'code') || 'unreadable'}`); }
  const parsed = parseTranscriptUsage(text.split(/\r?\n/));
  if (!parsed.usageLines) fail('no usage found in transcript; has the format changed?');
  if (parsed.skipped) say(`Warning: skipped ${parsed.skipped} transcript lines that are not JSON or whose id, model or time is not of the expected shape; their usage is not counted.`);
  const mark = findMark(listJobs(), key.session, key.agent);
  const { messages, fallback, noTime } = sliceAfterMark(parsed.messages, mark);
  if (noTime) fail('The last recorded message of this transcript is no longer in it, and its time is unknown; nothing recorded.');
  if (fallback) say(`Warning: the last recorded message is no longer in the transcript; counting messages after ${mark?.lastAt}.`);
  if (!messages.length) return say(mark ? `No new usage since ${mark.lastAt}.` : 'No new usage in the transcript.');
  const agentType = key.agent === null ? undefined : metaAgentType(transcript, key.agent);
  const identity = runIdentityFor(job, flags, { agentType, version: messages.at(-1)?.version });
  // What the slice's tool calls read into context, by kind (#472): sizes and kinds only, never the text.
  const context = transcriptContext(text.split(/\r?\n/), new Set(messages.map((m) => m.id)), [ROOT]);
  const records = usageRecords(messages, { stage: flags.stage, ...key, ms, identity, context, now });
  job.usage.push(...records);
  saveJob(job);
  const parts = records.map((r) => `${r.model} in ${fmtTokens(r.input)} out ${fmtTokens(r.output)} cache read ${fmtTokens(r.cacheRead)} cache write ${fmtTokens(r.cacheWrite)}`);
  say(`Recorded ${messages.length} messages for ${flags.stage}: ${parts.join('; ')}`);
};

// The cost of each pass of the spec and build stages, numbered within its stage, e.g. `  passes: build 1 ~$0.40,
// 2 continued ~$0.20`; null unless some stage has two passes or more.
function passesLine(job: ListedJob): string | null {
  const passes = usagePasses(job.usage, cfg.pricing);
  const byStage = RESUME_STAGES.map((stage): [string, UsagePass[]] => [stage, passes.filter((p) => p.stage === stage)]).filter(([, list]) => list.length);
  if (!byStage.some(([, list]) => list.length > 1)) return null;
  const pass = (p: UsagePass, i: number): string => `${i + 1}${p.kind === 'first' ? '' : ` ${p.kind}`} ${fmtCost(p)}`;
  return `  passes: ${byStage.map(([stage, list]) => `${stage} ${list.map(pass).join(', ')}`).join('; ')}`;
}

// One job's spend, as `status` prints it: lines with nothing to show are left out.
function usageLines(job: ListedJob): string[] {
  const { total, byStage, byModel, byCli } = summarizeUsage(job.usage, cfg.pricing);
  const lines = changedLines(job);
  const spent = (buckets: Record<string, UsageBucket>): string => Object.entries(buckets).filter(([, b]) => b.messages > 0).map(([name, b]) => `${name} ${fmtCost(b)}`).join(', ');
  const out: string[] = [];
  if (total.cost !== null) {
    const pricingAsOf = dig(cfg.pricing, 'asOf');
    const asOf = pricingAsOf ? ` (pricing ${pricingAsOf})` : '';
    const per = lines ? ` · ~$${(total.cost / lines).toFixed(3)} per changed line (${lines})` : '';
    out.push(`cost:   ${fmtCost(total)} at standard rates${asOf}${per}`);
  }
  if (total.messages) {
    out.push(`tokens: in ${fmtTokens(total.input)} · out ${fmtTokens(total.output)} · cache read ${fmtTokens(total.cacheRead)} · cache write ${fmtTokens(total.cacheWrite)}`);
    if (total.premiumMessages) out.push(`  premium: ${total.premiumMessages} messages at fast or US-only rates, priced at standard rates`);
    out.push(`  by stage: ${spent(byStage)}`, `  by model: ${spent(byModel)}`, `  by CLI: ${spent(byCli)}`);
  }
  const unpriced = Object.entries(total.unpriced);
  if (unpriced.length) out.push(`  unpriced: ${unpriced.map(([model, n]) => `${model} ${fmtTokens(n)} tokens`).join(', ')}`);
  if (total.legacyTokens) out.push(`  legacy, unsplit: ${fmtTokens(total.legacyTokens)} tokens${total.legacyCost === null ? '' : ` (~$${total.legacyCost.toFixed(2)} at the old flat rate)`}`);
  const runs = runsByStage(job.usage);
  if (runs.length) {
    out.push('  runs:');
    for (const r of runs) {
      const version = r.cliVersion === 'unknown' ? '' : ` ${r.cliVersion}`;
      out.push(`    ${r.stage} ${r.agent} on ${r.models.join(', ')} via ${r.cli}${version} (${r.runs} run${r.runs === 1 ? '' : 's'})`);
    }
  }
  const passes = passesLine(job);
  if (passes) out.push(passes);
  return out.length ? out : ['usage: none recorded'];
}

// A job id that names one directory under factory/jobs, and nothing above or beside it.
const JOB_DIR_NAME = /^[A-Za-z0-9._-]+$/;

// The size in bytes of each job's brief.md, null when it is missing or not a regular file; by job id, as own keys.
function briefBytes(jobs: readonly Job[]): Record<string, number | null> {
  const size = (id: string): number | null => {
    try {
      const st = lstatSync(join(jobDir(id), 'brief.md'));
      return st.isFile() ? st.size : null;
    } catch {
      return null;
    }
  };
  const ids = jobs.map((j) => j?.id).filter((id): id is string => typeof id === 'string' && JOB_DIR_NAME.test(id) && id !== '.' && id !== '..');
  return Object.fromEntries(ids.map((id) => [id, size(id)]));
}

// The one overspend report status and stats both read.
const spendReport = (jobs: readonly Job[]): SpendReport => explainSpend(jobs, cfg.pricing, { briefBytes: briefBytes(jobs) });

const usd = (n: number): string => `~$${n.toFixed(2)}`;
const fmtTokenCount = (n: number): string => fmtTokens(Math.round(n));
const fmtShare = (n: number | null): string => (n === null ? 'none' : `${Math.round(n * 100)}%`);
const NOT_JUDGED_TEXT = { 'no-usage': 'no usage recorded', legacy: 'usage holds legacy records', unpriced: 'usage not fully priced' };

// What a spend group is, after "<N> merged <type> jobs".
function groupText({ band, fallback }: SpendGroup): string {
  const sized = band !== 'unsized';
  if (!fallback) return sized ? ` of ${band} size` : ' with no recorded size';
  return sized ? ` (any size: too few ${band} ones)` : ' (any size: this job has no recorded size)';
}

// One cause of an overspent job, after its number.
function causeText(c: SpendCause): string {
  switch (c.kind) {
    case 'stage': return `${c.stage} stage ${usd(c.cost)} against ${usd(c.norm)} (+$${c.excess.toFixed(2)}): ${c.visits} visits, passes ${c.passes.first} first, ${c.passes.fresh} fresh, ${c.passes.continued} continued`;
    case 'spec-rounds': return `spec rounds: ${c.rounds} against ${c.norm} (+${c.extra})`;
    case 'rework-rounds': {
      const fails = Object.entries(c.reviewerFails).map(([name, n]) => `${name} ${n}`).join(', ');
      return `rework rounds: ${c.rounds} against ${c.norm} (+${c.extra})${fails ? `; reviewer fails: ${fails}` : ''}${c.baseRounds > 0 ? `; base rounds ${c.baseRounds}` : ''}${c.reopenedRule === null ? '' : `; reopened by ${c.reopenedRule}`}`;
    }
    case 'gate-failures': return `gate failures: ${c.failures} against ${c.norm} (+${c.extra})`;
    case 'fresh-passes': return `fresh passes: ${c.fresh} against ${c.norm} (${usd(c.freshCost)}), ${c.continued} continued`;
    case 'sloppy-work': return `sloppy work: ${c.total} against ${c.norm}: ${c.byKind.map((row) => `${row.kind} (${row.stage}) x${row.count}`).join(', ')}`;
    case 'brief-size': return `brief: ${Math.round(c.bytes)} bytes against ${Math.round(c.norm)}`;
    default: return `input: ${fmtTokenCount(c.inputTokens)} tokens against ${fmtTokenCount(c.norm)}, cache-read share ${fmtShare(c.cacheReadShare)} against ${fmtShare(c.normShare)}${c.maxContext === null ? '' : `, largest context ${fmtTokenCount(c.maxContext)} tokens`}`;
  }
}

// One job's overspend verdict, as `status` prints it under its usage; `rules` are those of the report it came from.
function spendLines(verdict: SpendVerdict | null | undefined, rules: SpendRules): string[] {
  if (!verdict) return [];
  const { status, why, group, cost, median } = verdict;
  if (verdict.status === 'not-judged') return [`spend:  not judged, ${NOT_JUDGED_TEXT[verdict.why]}`];
  if (why === 'no-type') return ['spend:  no norm, the job has no type'];
  if (why === 'too-few') return [`spend:  no norm, only ${group?.jobs} merged ${group?.type} jobs to compare with (fewer than ${rules.minGroup})`];
  // explainSpend gives a judged job its group, cost and median.
  if (!group || cost === null || median === null) return [];
  const of = `${usd(median)} of ${group.jobs} merged ${group.type} jobs${groupText(group)}`;
  if (status === 'within') return [`spend:  within the norm, ${usd(cost)} against a median ${of}`];
  const ratio = median > 0 ? `is ${(cost / median).toFixed(1)}x the median` : 'is above the median';
  return [
    `spend:  overspent, ${usd(cost)} ${ratio} ${of}, ${usd(Number(verdict.excess))} over${verdict.finished ? '' : ' so far'}`,
    ...verdict.causes.map((c, i) => `  ${i + 1}. ${causeText(c)}`),
  ];
}

commands.next = ({ _, flags }) => {
  const job = loadListed(_[0]);
  if (flags.json === true) return say(JSON.stringify({ id: job.id, stage: job.stage, round: job.round, step: stepOf(job) }));
  say(`[${job.id}] stage=${job.stage} round=${job.round}\n${nextHint(job)}`);
};

commands.status = ({ _, flags }) => {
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

commands.list = ({ flags }) => {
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

commands.stats = ({ flags }) => {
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
commands['pr-preview'] = ({ _ }) => {
  const job = loadJob(_[0]);
  const file = join(jobDir(job.id), 'pr.md');
  if (!existsSync(file)) fail(`pr.md is missing from ${jobDir(job.id)}.`);
  const problems = validatePrDescription(readFileSync(file, 'utf8'));
  if (problems.length) fail(`pr.md is not in the required format:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  say(hostText(job, prBody(job)));
};

// The gate's build-note and commit attribution checks on the worktree's committed HEAD, through the gate's own helpers, for the builder to run
// before it hands back (L43). It reads only: no fetch, no base merge, no file or job state written.
commands['note-check'] = ({ _ }) => {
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

commands.brief = ({ _, flags }) => {
  const role = flags.role ?? null;
  if (role !== null && (typeof role !== 'string' || !BRIEF_ROLES.includes(role))) fail(`--role must be one of: ${BRIEF_ROLES.join(', ')}. Omit --role for the full brief.`);
  const job = loadJob(_[0]);
  const read = lessonsForJob(job);
  if (!read.ok) fail(read.problem);
  say(renderBrief(job, briefLessons(read.lessons), cfg, baseCharter(job), role, earlierFor(job), scopeFor(job), hasAtlasFile(job), hasNotesFile(job), hasProfileFile(job), guidelineRoles(job)));
};

/** `atlas [--full]`: refresh the repo atlas of the main checkout's tracked files in .factory/atlas.json, or rebuild it whole with --full. Touches no job. */
commands.atlas = ({ flags }) => {
  if (atlasLimit(cfg) === 0) return say('The atlas is off (atlas.maxBytes is 0): nothing was built or written.');
  let picked: string[] = [];
  const tracked = trackedFileBytes(ROOT, (files) => (picked = atlasModulePaths(files, cfg)));
  // Any value of --full forces the full build, and the stored file is then never read.
  const full = flags.full !== undefined;
  const refreshed: AtlasRefresh | null = full ? null : refreshAtlas(readAtlas(), tracked, cfg);
  const built: AtlasBuild = refreshed ?? buildAtlas(tracked, cfg);
  // A build without the error reason has its atlas and text.
  if (built.reason === 'error' || built.atlas === null || built.text === null) fail('The atlas could not be built; nothing was written.');
  let saved: string;
  try { saved = saveAtlas(built.text); } catch (e) { fail(`Could not write .factory/atlas.json (${errorCode(e)}); the atlas on disk was not changed.`); }
  const { entries } = built.atlas;
  // An entry is read as JavaScript or TypeScript exactly when buildAtlas or refreshAtlas gave it names or withheld them.
  const sources = entries.filter((e) => e.names || e.withheld).length;
  const names = entries.reduce((sum, e) => sum + (e.names?.length ?? 0), 0);
  say(`Atlas ${saved}: .factory/atlas.json. Entries: ${entries.length}, read as JavaScript or TypeScript: ${sources}, names: ${names}.`);
  if (full) say('Full rebuild (--full).');
  else if (refreshed?.mode === 'incremental') say(`Reused: ${refreshed.reused}, rebuilt: ${refreshed.rebuilt}, dropped: ${refreshed.dropped}, callers re-read: ${refreshed.relinked}.`);
  else say(refreshed?.why === 'no-atlas' ? 'Full rebuild (no atlas).' : 'Full rebuild (the atlas on disk could not be read).');
  const skipped = picked.length - entries.length;
  if (skipped > 0) say(`Skipped tracked paths that are not regular files or could not be read: ${skipped}.`);
  for (const w of built.withheld) say(`Withheld by the secrets scan: ${w.path} (${w.rules.join(', ')}).`);
};

/**
 * Refreshes an existing repo atlas for create, and returns the note its report adds: '' when the atlas is off (before
 * anything is read), when there is no .factory/atlas.json (nothing is built), or when the refresh was written; a
 * sentence when refreshAtlas could not build it (nothing is written) or anything threw (git, a read, saveAtlas).
 * Never throws, never fails the command, and touches no job state or tracker.
 */
function refreshAtlasFile(): string {
  try {
    if (atlasLimit(cfg) === 0) return '';
    const previous = readAtlas();
    if (previous === undefined) return '';
    const built = refreshAtlas(previous, trackedFileBytes(ROOT, (files) => atlasModulePaths(files, cfg)), cfg);
    // A build without the error reason has its text.
    if (built.reason === 'error' || built.text === null) return ' The repo atlas was not refreshed: it could not be built.';
    saveAtlas(built.text);
    return '';
  } catch (e) {
    return ` The repo atlas was not refreshed (${errorCode(e)}); run job.mjs atlas to see why.`;
  }
}

const NOTE_USAGE = `Usage: note add --topic <topic> --fact "<fact>" --source "<url|command|path>" [--fresh-days <1-3650>] [--job <job>]
       note update <id> [--fact "..."] [--source "..."] [--fresh-days <1-3650|default>]   (at least one)
       note verify <id>   |   note remove <id>   |   note list   |   note show <id|topic>`;
// The flags each note action takes; an action not listed here is not one.
const NOTE_FLAGS: Record<string, string[]> = { add: ['topic', 'fact', 'source', 'fresh-days', 'job'], update: ['fact', 'source', 'fresh-days'], verify: [], remove: [], list: [], show: [] };

/** The notes in factory/memory/notes.json, or an Error that says why they cannot be read. Takes no lock: a write replaces the file whole. */
function readNoteStore(): ResearchNote[] {
  let text: unknown;
  try { text = readNotesFile(); } catch (e) { throw new Error(`factory/memory/notes.json cannot be read (${errorCode(e)}). Nothing was changed.`); }
  const read = readNotes(text);
  if (!read.ok) throw new Error(`factory/memory/notes.json cannot be read: ${read.problem}. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/notes.json.`);
  return read.notes;
}

/**
 * Reads the store, applies change(notes) (a core operation returning { notes, note }) and saves the result, all under
 * the notes lock. Every refusal is thrown, never passed to fail, whose exit would skip the lock's release.
 */
function changeNoteStore(change: (notes: ResearchNote[]) => NoteChange): ResearchNote {
  return withNotesLock(() => {
    const result = change(readNoteStore());
    try { saveNotes(notesText(result.notes)); } catch (e) { throw new Error(`Could not write factory/memory/notes.json (${errorCode(e)}); the store was not changed.`); }
    return result.note;
  });
}

/** --fresh-days as core reads it: null for default, a number for digits, else the text, which core refuses. */
const freshDaysFlag = (v: FlagValue): number | FlagValue | null => (v === 'default' ? null : /^[0-9]+$/.test(String(v)) ? Number(v) : v);

/** `note`: research notes, facts from outside sources kept with their source and when they were last verified (#320). */
commands.note = ({ _, flags }) => {
  const [action = '', ...words] = _;
  const allowed = lookup(NOTE_FLAGS, action);
  if (!allowed) fail(NOTE_USAGE);
  if (words.length !== (action === 'add' || action === 'list' ? 0 : 1)) fail(NOTE_USAGE);
  const given = Object.keys(flags);
  const stray = given.find((f) => !allowed.includes(f));
  if (stray) fail(`note ${action} does not take --${stray}.`);
  const bare = given.find((f) => flags[f] === true);
  if (bare) fail(`--${bare} needs a value.`);
  if (action === 'update' && !given.length) fail(NOTE_USAGE);
  const job = flags.job === undefined ? undefined : loadJob(flags.job).id;
  const now = new Date().toISOString();
  const [ref] = words;
  const until = (note: ResearchNote): string => String(noteFreshness(note, now, cfg).staleAt).slice(0, 10);
  if (action === 'list') return say(renderNoteList(readNoteStore(), now, cfg));
  if (action === 'show') {
    const found = findNotes(readNoteStore(), ref, now, cfg);
    if (!found.length) fail(`No research note matches "${ref}". Run: ${SELF} note list`);
    return say(found.map((n) => renderNote(n, now, cfg)).join('\n\n'));
  }
  if (action === 'remove') {
    const note = changeNoteStore((notes) => removeNote(notes, ref));
    return say(`Removed note ${note.id}. It stays in git history if factory/memory/notes.json was committed with it.`);
  }
  if (action === 'add') {
    const input = { topic: flags.topic, fact: flags.fact, source: flags.source, freshDays: flags['fresh-days'] === undefined ? undefined : freshDaysFlag(flags['fresh-days']), job };
    const note = changeNoteStore((notes) => addNote(notes, input, now, cfg));
    return say(`Added note ${note.id} (fresh until ${until(note)}).`);
  }
  const changes: Record<string, unknown> = {};
  if (flags.fact !== undefined) changes.fact = flags.fact;
  if (flags.source !== undefined) changes.source = flags.source;
  if (flags['fresh-days'] !== undefined) changes.freshDays = freshDaysFlag(flags['fresh-days']);
  const note = changeNoteStore((notes) => updateNote(notes, ref, changes, now, cfg));
  return say(`${action === 'verify' ? 'Verified' : 'Updated'} note ${note.id} (fresh until ${until(note)}).`);
};

const PROSE_USAGE = `Usage: prose set <path> --purpose "<one line>" [--convention "<one line>"]... [--job <job>]
       prose remove <path>`;
// The flags each prose action takes; an action not listed here is not one.
const PROSE_FLAGS: Record<string, string[]> = { set: ['purpose', 'convention', 'job'], remove: [] };
const PROSE_NAME = 'factory/memory/atlas-prose.json';

/** The module prose records, or `{ modules: null, code }` when the file cannot be read, or `{ modules: null, problem }` when readAtlasProse refuses it. Never throws. */
function proseStore(): { modules: ProseRecord[] } | { modules: null; code: string } | { modules: null; problem: string } {
  let text: string | null;
  try { text = readAtlasProseFile(); } catch (e) { return { modules: null, code: errorCode(e) }; }
  const read = readAtlasProse(text);
  return read.ok ? { modules: read.modules } : { modules: null, problem: read.problem };
}

/** The tracked atlas modules under `root` (`git ls-files -z`), or an Error naming `where` and git's exit status, never its stderr. */
function proseModules(root: string, where: string): string[] {
  let files: string[];
  try {
    files = git(['ls-files', '-z'], root).split('\0').filter(Boolean);
  } catch (e) {
    const status = dig(e, 'status');
    const why = typeof status === 'number' ? `git exited with ${status}` : errorCode(e);
    throw new Error(`Could not list the tracked files of ${where} (${why}); nothing was recorded.`);
  }
  return atlasModulePaths(files, cfg);
}

/** The atlasHash of the module at `path` under `root`, or an Error saying it is not a regular file or cannot be read. */
function proseStamp(root: string, path: string): string | null {
  const file = join(root, path);
  const shown = prosePathShown(path);
  let regular = false;
  try { regular = lstatSync(file).isFile(); } catch { /* missing or unreadable: not a regular file */ }
  if (!regular) throw new Error(`${shown} is not a regular file; nothing was recorded.`);
  try { return atlasHash(readFileSync(file)); } catch (e) { throw new Error(`${shown} cannot be read (${errorCode(e)}); nothing was recorded.`); }
}

/**
 * Reads the prose store, applies change(modules) (a core operation returning { modules, record }) and saves the
 * result, all under the store's lock. Every refusal is thrown, never passed to fail, whose exit would skip the lock's release.
 */
function changeProseStore(change: (modules: ProseRecord[]) => ProseChange): ProseRecord {
  return withFileLock(PROSE_FILE, 'prose', () => {
    const read = proseStore();
    if ('code' in read && read.code) throw new Error(`${PROSE_NAME} cannot be read (${read.code}). Nothing was changed.`);
    if ('problem' in read && read.problem) throw new Error(`${PROSE_NAME} cannot be read: ${read.problem}. Nothing was changed. Fix the file by hand, or restore it with git checkout ${PROSE_NAME}.`);
    // proseStore gives modules whenever it gives no code or problem.
    if (read.modules === null) throw new Error(`${PROSE_NAME} cannot be read. Nothing was changed.`);
    const result = change(read.modules);
    try { saveAtlasProse(atlasProseText(result.modules)); } catch (e) { throw new Error(`Could not write ${PROSE_NAME} (${errorCode(e)}); the store was not changed.`); }
    return result.record;
  });
}

/** `prose`: module prose, a purpose line and conventions for one atlas module, stamped with its file's hash (#323). Touches no job state. */
commands.prose = ({ _, flags, repeated = [] }) => {
  const [action = '', ...words] = _;
  const allowed = lookup(PROSE_FLAGS, action);
  const [path] = words;
  if (!allowed || path === undefined || words.length !== 1) fail(PROSE_USAGE);
  const stray = repeated.find(([flag]) => !allowed.includes(flag));
  if (stray) fail(`prose ${action} does not take --${stray[0]}.`);
  const bare = repeated.find(([, value]) => value === true);
  if (bare) fail(`--${bare[0]} needs a value.`);
  const twice = ['purpose', 'job'].find((flag) => repeated.filter(([f]) => f === flag).length > 1);
  if (twice) fail(`--${twice} may be given once.`);
  if (action === 'remove') {
    changeProseStore((modules) => removeAtlasProse(modules, path));
    return say(`Removed the prose for ${path}. It stays in git history if ${PROSE_NAME} was committed with it.`);
  }
  if (flags.purpose === undefined) fail('prose set needs --purpose.');
  const job = flags.job === undefined ? null : loadJob(flags.job);
  if (job) {
    let folder = false;
    try { folder = typeof job.worktree === 'string' && job.worktree !== '' && lstatSync(job.worktree).isDirectory(); } catch { /* gone */ }
    if (!folder) fail(`Job ${job.id} has no worktree; run prose set without --job to describe the main checkout's file.`);
  }
  // The check above leaves only a job whose worktree is a folder.
  const root = job && typeof job.worktree === 'string' ? job.worktree : ROOT;
  const record = changeProseStore((modules) => {
    const modulePaths = proseModules(root, job ? `job ${job.id}'s worktree` : 'the main checkout');
    const sha256 = modulePaths.includes(path) ? proseStamp(root, path) : null;
    const conventions = repeated.filter(([flag]) => flag === 'convention').map(([, value]) => value);
    return setAtlasProse(modules, { path, sha256, purpose: flags.purpose, conventions, job: job?.id ?? null, modulePaths }, new Date().toISOString());
  });
  return say(`Recorded prose for ${path} (stamped ${String(record.sha256).slice(0, 12)}).`);
};

const csv = (v: unknown): string[] => (v && v !== true ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);

const LESSON_USAGE = `Usage: lesson add --text "<what to do differently>" [--agents ${LESSON_AGENTS.join(',')}] [--types ${TYPES.join(',')}] [--surfaces <csv>] [--kind <k>] [--draft "<the check>"] [--job <job>]
       lesson edit <id> [--text "..."] [--agents <csv>] [--types <csv>] [--surfaces <csv>]
       lesson seen <id> [--job <job>] [--kind <k>] [--draft "<the check>"]   |   lesson remove <id>   |   lesson list
       lesson draft <id> [--kind <k>] [--draft "<the check>"]   |   lesson landed <id> --check "<what and where>" | --reopen   |   lesson file   |   lesson unarchive <id>`;

// The flags each lesson action reads a value from: given with no value, they are refused before anything is saved.
const LESSON_VALUE_FLAGS: Record<string, string[]> = { add: ['kind', 'draft'], seen: ['kind', 'draft'], draft: ['kind', 'draft'], landed: ['check'] };

/** `lesson edit`: only the flags given change, and --job is refused because an edit is not a sighting. */
function editLessonCommand(id: string | undefined, flags: Record<string, FlagValue>): void {
  if (!id) fail(LESSON_USAGE);
  if (Object.hasOwn(flags, 'job')) fail('lesson edit does not take --job: an edit is not a sighting (use lesson seen).');
  if (flags.text === true) fail('--text needs a value.');
  for (const key of ['agents', 'types', 'surfaces']) if (flags[key] === true) fail(`--${key} needs a value; give "" to clear it.`);
  const changes: Record<string, unknown> = {};
  if (Object.hasOwn(flags, 'text')) changes.text = flags.text;
  for (const key of ['agents', 'types', 'surfaces']) if (Object.hasOwn(flags, key)) changes[key] = csv(flags[key]);
  const r = editLesson(briefLessons(loadLessons()), id, changes);
  saveLessons(r.lessons, renderLessons(r.lessons, cfg));
  say(`Edited lesson ${id} (seen=${r.lesson.seen} kept).`);
}

/** `lesson unarchive`: a hand restore. --job is refused because bringing a lesson back is not a sighting. */
function unarchiveLessonCommand(id: string | undefined, flags: Record<string, FlagValue>): void {
  if (!id) fail(LESSON_USAGE);
  if (Object.hasOwn(flags, 'job')) fail('lesson unarchive does not take --job: bringing a lesson back is not a sighting (use lesson seen).');
  saveMemory(unarchiveLesson(loadLessons(), id, undefined, cfg).lessons);
  say(`Lesson ${id} is back in briefs of jobs planned from now on.`);
}

const saveMemory = (lessons: readonly unknown[]): void => saveLessons(lessons, renderLessons(lessons, cfg));
const firstLine = (e: unknown): string => String(dig(e, 'stderr') || dig(e, 'message') || e).trim().split(/\r?\n/)[0] ?? '';

/** The `{ draft }` promotion change that --kind and --draft ask for, or null when neither is given. */
function draftChange(flags: Record<string, FlagValue>): { draft: Record<string, unknown> } | null {
  const draft: Record<string, unknown> = {};
  if (Object.hasOwn(flags, 'kind')) draft.kind = flags.kind;
  if (Object.hasOwn(flags, 'draft')) draft.text = flags.draft;
  return Object.keys(draft).length ? { draft } : null;
}

/** --kind and --draft on a sighting: refused, before anything is saved, unless the sighting left the lesson waiting. */
function sightingDraft(lessons: readonly unknown[], id: unknown, change: unknown): unknown[] {
  try {
    return changePromotion(lessons, id, change, cfg).lessons;
  } catch (e) {
    return fail(dig(e, 'baseState') ? `${dig(e, 'message')} Run it without --kind and --draft.` : String(dig(e, 'message')));
  }
}

/** What a sighting says: the plain count, or that the lesson now waits for a check, or that its landed check missed. */
function sightingLine(lesson: unknown): string {
  const p = promotionOf(lesson, cfg);
  const [id, seen] = [dig(lesson, 'id'), dig(lesson, 'seen')];
  if (p?.state === 'landed') return `Lesson ${id} has gone wrong ${seen} times, though its check landed (${p.check}). Say in the retro why the check did not catch it.`;
  const count = `Lesson ${id} has now gone wrong ${seen} times.`;
  return p ? `${count} Advice is not working: it now waits for a check (${p.kind}), and the spec check must answer it on every job whose brief carries it.` : count;
}

/** `lesson list`: the lessons not archived, then the archived ones under their own line, each in memory order. */
function lessonList(lessons: readonly unknown[]): string {
  if (!lessons.length) return 'No lessons yet.';
  const entry = (l: unknown, tail = ''): string => {
    const [types, surfaces] = [listOf(dig(l, 'types')), listOf(dig(l, 'surfaces'))];
    return `${dig(l, 'id')}  seen=${dig(l, 'seen')}  [${listOf(dig(l, 'agents')).join(',')}]${types.length ? ` types=${types.join(',')}` : ''}${surfaces.length ? ` surfaces=${surfaces.join(',')}` : ''}${promotionNote(l)}${tail}\n     ${dig(l, 'text')}`;
  };
  const archived = lessons.filter((l) => isArchived(l, cfg));
  const live = lessons.filter((l) => !archived.includes(l)).map((l) => entry(l));
  const gone = archived.length ? ['Archived (left out of new briefs):', ...archived.map((l) => entry(l, `  archived ${archivedDay(l)}`))] : [];
  return [...live, ...gone].join('\n');
}

function promotionNote(lesson: unknown): string {
  const p = promotionOf(lesson, cfg);
  if (!p) return '';
  if (p.state === 'landed') return `  landed: ${p.check}`;
  return `  waiting ${p.kind}${p.issue === null ? ', not filed' : ` ${ticketRef(p.issue)}`}`;
}

/** A waiting lesson's ticket as it leaves the machine: local roots blanked through hostText in the text and draft before the title is cut, then in the whole. */
function trackerTicket(lesson: unknown): PromotionTicket {
  const blank = (s: unknown): string => hostText(null, s);
  const t = promotionTicket(lesson, cfg, blank);
  // Only a lesson waiting for a check is filed or edited, and such a lesson has a ticket.
  if (!t) throw new Error('the lesson is not waiting for a check');
  return { ...t, title: blank(t.title), body: blank(t.body) };
}

/** The tracker issue for a ticket: the one its Factory-Source line finds, else one filed now. Throws when either fails. */
function ticketIssue(ticket: PromotionTicket, labels: readonly string[]): { issue: TicketId; found: boolean } {
  const search = attempt(() => tracker.findBySource(ticket.key, 'all'));
  if (!search.ok) throw new Error(search.err || 'the search failed');
  const found = search.value;
  if (found) {
    if (!isTicketId(found.id)) throw new Error('the search returned an issue without a ticket id');
    return { issue: found.id, found: true };
  }
  for (const l of labels) tracker.ensureLabel(l);
  const made = attempt(() => tracker.create({ title: ticket.title, labels: [...labels], body: hostText(null, ticket.body) }));
  if (!made.ok) throw new Error(made.err || 'issue create failed');
  const issue = made.value.id;
  if (!isTicketId(issue)) throw new Error(`issue create printed no issue number (${String(made.value.url).split('/').pop()})`);
  return { issue, found: false };
}

/**
 * Files one tracker ticket for each lesson waiting for a check that has none, saving each number as soon as it is
 * known so an interruption never files twice. Silent with the tracker off or no origin. Never throws; a failure is one line.
 */
function fileLessonTickets(lessons: readonly unknown[]): void {
  if (!lessonsToFile(lessons, cfg).length || !tracker.enabled || !hasOrigin()) return;
  const labels = [cfg.collect.label, ...(cfg.collect.autoQueue === true ? [cfg.label] : [])];
  let current: readonly unknown[] = lessons;
  for (const lesson of lessonsToFile(lessons, cfg)) {
    try {
      const { issue, found } = ticketIssue(trackerTicket(lesson), labels);
      current = changePromotion(current, lesson.id, { filed: { issue } }, cfg).lessons;
      saveMemory(current);
      say(found ? `Lesson ${lesson.id}'s ticket is ${ticketRef(issue)} (found by its Factory-Source line).` : `Filed ticket ${ticketRef(issue)} for lesson ${lesson.id}.`);
    } catch (e) {
      say(`Could not file a ticket for lesson ${lesson.id}: ${firstLine(e)}. It is tried again on the next lesson command or learned.`);
    }
  }
}

/** The lesson's filed ticket shows its current draft and count. A failure is one line; it never throws. */
function updateLessonTicket(lesson: unknown): void {
  const issue = promotionOf(lesson, cfg)?.issue;
  if (!issue || !tracker.enabled || !hasOrigin()) return;
  const failed = (why: unknown): void => say(`Could not update ticket ${ticketRef(issue)} for lesson ${dig(lesson, 'id')}: ${firstLine(why)}.`);
  try {
    const t = trackerTicket(lesson);
    const r = attempt(() => tracker.edit(issue, { title: t.title, body: hostText(null, t.body) }));
    if (!r.ok) failed(r.err);
  } catch (e) {
    failed(e);
  }
}

commands.lesson = ({ _, flags }) => {
  const [action, id] = _;
  if (action === 'edit') return editLessonCommand(id, flags);
  if (action === 'unarchive') return unarchiveLessonCommand(id, flags);
  let lessons: readonly unknown[] = briefLessons(loadLessons());
  const job = flags.job && flags.job !== true ? loadJob(flags.job) : undefined;
  for (const flag of lookup(LESSON_VALUE_FLAGS, String(action)) ?? []) if (flags[flag] === true) fail(`--${flag} needs a value.`);
  const find = (lessonId: unknown): unknown => lessons.find((l) => dig(l, 'id') === lessonId);
  if (action === 'list') return say(lessonList(lessons));
  if (action === 'add' || action === 'seen') {
    const change = draftChange(flags);
    let lessonId = id;
    let duplicate = false;
    let unarchived = false;
    if (action === 'add') {
      const agents = csv(flags.agents);
      const r = addLesson(lessons, { text: flags.text, agents: agents.length ? agents : ['all'], types: csv(flags.types), surfaces: csv(flags.surfaces), job: job?.id }, undefined, cfg);
      ({ lessons, duplicate, unarchived } = r);
      lessonId = String(r.lesson.id);
    } else ({ lessons, unarchived } = markSeen(lessons, id, job?.id, undefined, cfg));
    if (change) lessons = sightingDraft(lessons, lessonId, change);
    saveMemory(lessons);
    const lesson = find(lessonId);
    if (action === 'seen') say(sightingLine(lesson));
    else if (!duplicate) say(`Added lesson ${lessonId}.`);
    else say([`That lesson already exists as ${lessonId}; counted it as happening again.`, ...(promotionOf(lesson, cfg) ? [sightingLine(lesson)] : [])].join('\n'));
    if (unarchived) say(`Lesson ${lessonId} was archived; this sighting brings it back into briefs of jobs planned from now on.`);
    // A job still waiting to be learned has its tickets filed and edited once, by its `learned`.
    if (defersLessonTickets(job)) {
      const owed = lessonsToFile(lessons, cfg).length > 0 || Boolean(change && promotionOf(lesson, cfg)?.issue);
      if (owed && tracker.enabled && hasOrigin()) say(`Ticket filing for lesson(s) waits for learned (job ${job?.id} is waiting to be learned).`);
      return;
    }
    if (change) updateLessonTicket(lesson);
    return fileLessonTickets(lessons);
  }
  if (action === 'draft') {
    const change = draftChange(flags);
    if (!id || !change) fail(LESSON_USAGE);
    lessons = changePromotion(lessons, id, change, cfg).lessons;
    saveMemory(lessons);
    say(`Lesson ${id}'s draft changed.`);
    updateLessonTicket(find(id));
    return fileLessonTickets(lessons);
  }
  if (action === 'landed') {
    const reopen = Object.hasOwn(flags, 'reopen');
    if (!id || reopen === Object.hasOwn(flags, 'check')) fail(LESSON_USAGE);
    lessons = changePromotion(lessons, id, reopen ? { reopen: true } : { landed: { check: flags.check } }, cfg).lessons;
    saveMemory(lessons);
    say(reopen ? `Lesson ${id} waits for a check again.` : `Lesson ${id}'s check landed: ${promotionOf(find(id), cfg)?.check}. Jobs planned from now on are no longer held to it; jobs planned while it waited still answer it.`);
    return fileLessonTickets(lessons);
  }
  if (action === 'file') {
    const due = lessonsToFile(lessons, cfg).length;
    if (!due) return say('Every lesson waiting for a check has a ticket.');
    if (!tracker.enabled || !hasOrigin()) return say(`GitHub is off or there is no origin: ${due} lesson(s) wait for a ticket. Their drafted tickets are in factory/LESSONS.md under "## Waiting for a check".`);
    return fileLessonTickets(lessons);
  }
  if (action === 'remove') {
    const gone = find(id);
    if (!gone) fail(`No lesson ${id}`);
    lessons = lessons.filter((l) => dig(l, 'id') !== id);
    saveMemory(lessons);
    const issue = promotionOf(gone, cfg)?.issue;
    return say(issue ? `Removed lesson ${id}. Its ticket ${ticketRef(issue)} stays open; close it if the check is no longer wanted.` : `Removed lesson ${id}.`);
  }
  fail(LESSON_USAGE);
};

/** `/factory learn`: the retro hand-off over the oldest jobs waiting to be learned, below the batch size too. Writes nothing. */
// The base branch's commits as the correction scan reads them: sha, committer time, subject, Factory-Job trailers.
const CORRECTION_LOG = '%H%x1f%cI%x1f%s%x1f%(trailers:key=Factory-Job,valueonly,unfold,separator=%x2c)%x1e';

/**
 * Human corrections (#469): for each merged job still inside learning.correctionWindowDays of its merge, reads the
 * base branch's commits after the merge that touch the job's files (at most 200 per job), and records each commit
 * findCorrections calls a correction once: on job.corrections, as a human-correction mistake, and by setting the job's
 * learn to pending, which sends it back to the retro. Reads git only; a job git cannot read is skipped. Returns
 * [{ id, fresh }], the jobs with new corrections.
 */
function scanCorrections(jobs: readonly ListedJob[], now: string = new Date().toISOString()): { id: string; fresh: Correction[] }[] {
  const found: { id: string; fresh: Correction[] }[] = [];
  const shown = new Map<string, string | null>();
  const showDiff = (sha: string): string | null | undefined => {
    if (!shown.has(sha)) { const r = gitRaw(['show', '--no-color', '--no-ext-diff', '--no-renames', '--format=', '-U0', sha]); shown.set(sha, r.ok ? r.out : null); }
    return shown.get(sha);
  };
  for (const job of jobs) {
    const scope = correctionScope(job, now, cfg);
    if (!scope.open || !job.baseRef) continue;
    const d = gitRaw(['diff', '--no-color', '--no-ext-diff', '--no-renames', '-U0', `${job.lastGate?.base}...${job.lastGate?.head}`]);
    if (!d.ok) continue;
    const added = jobAddedLines(d.out);
    const paths = Object.keys(added);
    if (!paths.length) continue;
    const log = gitTry(['log', '--no-merges', '-n', '200', `--since=${scope.since}`, `--until=${scope.until}`, `--format=${CORRECTION_LOG}`, job.baseRef, '--', ...paths.map((p) => `:(literal)${p}`)]);
    if (!log.ok) continue;
    const commits = log.out.split('\x1e').map((rec) => rec.replace(/^\s+/, '')).filter(Boolean).reverse().map((rec) => {
      const [sha = '', at, subject, trailer] = rec.split('\x1f');
      const factoryJob = (trailer ?? '').trim() || null;
      return { sha, at, subject, factoryJob, diff: factoryJob ? null : showDiff(sha) };
    });
    const { corrections } = findCorrections(added, commits);
    const seen = new Set((Array.isArray(job.corrections) ? job.corrections : []).map((c: unknown) => dig(c, 'sha')));
    const fresh = corrections.filter((c) => !seen.has(c.sha));
    if (!fresh.length) continue;
    job.corrections = [...(Array.isArray(job.corrections) ? job.corrections : []), ...fresh];
    for (const c of fresh) recordMistake(asJob(job), 'build', 'human-correction', `${c.sha.slice(0, 12)} changed ${c.lines} line(s) this job added, in ${c.files.join(', ')}`);
    job.learn = 'pending';
    saveJob(job);
    found.push({ id: job.id, fresh });
  }
  return found;
}

/** The report line for scanCorrections' result: one line per job with new corrections, or that none were found. */
function correctionLines(found: readonly { id: string; fresh: readonly Correction[] }[]): string {
  if (!found.length) return 'No new human corrections of merged jobs.';
  return found.map(({ id, fresh }) => `Job ${id}: ${fresh.length} human correction(s) recorded (${fresh.map((c) => c.sha.slice(0, 12)).join(', ')}); it goes back to the retro.`).join('\n');
}

/**
 * What people said on factory pull requests (#502): for each merged or rejected job inside
 * learning.correctionWindowDays of its end (reviewCommentScope), reads its pull request's comments, reviews and line
 * comments from the code host, keeps people's feedback (pullFeedback), and records each piece not seen before once: on
 * job.reviewComments ({ id, kind, at }), as a human-review-comment mistake, in pr-comments.md in the job folder (all of
 * it, rewritten), and by setting the job's learn to pending, which sends it back to the retro. A host that cannot read
 * comments, or a read that fails, skips the job. Returns [{ id, fresh }], the jobs with new feedback.
 */
function scanReviewComments(jobs: readonly ListedJob[], now: string = new Date().toISOString()): { id: string; fresh: PullFeedback[] }[] {
  const found: { id: string; fresh: PullFeedback[] }[] = [];
  if (!codeHost.enabled || typeof codeHost.pullFeedback !== 'function') return found;
  for (const job of jobs) {
    if (!reviewCommentScope(job, now, cfg).open) continue;
    let read: Attempt<HostFeedback>;
    try { read = attempt(() => codeHost.pullFeedback(job.pr?.number)); } catch { continue; } // output it cannot parse
    if (!read.ok) continue;
    const all = pullFeedback(read.value, cfg);
    const seen = new Set((Array.isArray(job.reviewComments) ? job.reviewComments : []).map((c: unknown) => dig(c, 'id')));
    const fresh = all.filter((c) => !seen.has(c.id));
    if (!fresh.length) continue;
    job.reviewComments = [...(Array.isArray(job.reviewComments) ? job.reviewComments : []), ...fresh.map(({ id, kind, at }) => ({ id, kind, at }))];
    writeJobFile(job, 'pr-comments.md', renderPullFeedback(all));
    for (const c of fresh) recordMistake(asJob(job), 'review', 'human-review-comment', `${c.kind}${c.path ? ` on ${c.path}` : ''}: ${c.text.replace(/\s+/g, ' ').slice(0, 120)}`);
    job.learn = 'pending';
    saveJob(job);
    found.push({ id: job.id, fresh });
  }
  return found;
}

/** The report line for scanReviewComments' result, or '' when there is nothing new. */
function reviewCommentLines(found: readonly { id: string; fresh: readonly unknown[] }[]): string {
  return found.map(({ id, fresh }) => `Job ${id}: ${fresh.length} pull request comment(s) from people recorded in pr-comments.md; it goes back to the retro.`).join('\n');
}

commands.corrections = ({ _ }) => {
  if (_.length) fail('Usage: corrections');
  const jobs = listJobs();
  const comments = reviewCommentLines(scanReviewComments(jobs));
  say([correctionLines(scanCorrections(jobs)), comments].filter(Boolean).join('\n'));
};

commands.learn = ({ _ }) => {
  if (_.length) fail('Usage: learn');
  const jobs = listJobs();
  // Corrections first, so a job a person corrected since its merge is in this retro batch.
  const found = scanCorrections(jobs);
  const comments = reviewCommentLines(scanReviewComments(jobs));
  const { ids } = retroBatch(jobs, cfg, true);
  say(`${found.length ? `${correctionLines(found)}\n` : ''}${comments ? `${comments}\n` : ''}${ids.length ? retroHandoff(ids, jobs) : 'Nothing waiting to be learned.'}`);
};

const LEARNED_USAGE = 'Usage: learned <job> [<job> ...]  |  learned --pending';

/** The jobs `learned` marks: the ones named, each once, or with --pending the batch `learn` offers. Refuses all or none. */
function jobsToMarkLearned(_: readonly string[], flags: Record<string, FlagValue>, jobs: readonly ListedJob[]): JobRecord[] {
  if (Object.hasOwn(flags, 'pending')) {
    if (_.length || flags.pending !== true) fail(LEARNED_USAGE);
    const { ids } = retroBatch(jobs, cfg, true);
    if (!ids.length) fail('Nothing waiting to be learned.');
    // retroBatch picks its ids from these jobs.
    return ids.flatMap((id) => jobs.filter((j) => j.id === id).slice(0, 1)).map(asJob);
  }
  if (!_.length) fail(LEARNED_USAGE);
  // loadJob returns the listed record itself, so a job named twice (by id or by issue number) is one entry here.
  const named = [...new Set(_.map((ref) => loadJob(ref, jobs)))];
  const notPending = named.filter((j) => j.learn !== 'pending');
  if (notPending.length) fail(notPending.map((j) => `Job ${j.id} has nothing waiting to be learned (learn=${j.learn}).`).join('\n'));
  return named;
}

// The jobs are saved before the memory is read and the archive saved, so a broken memory never blocks marking them
// learned; a failed save of the archive is one line and keeps exit 0, since a retry of learned is refused.
commands.learned = ({ _, flags }) => {
  // Read before the arguments, so an unreadable job list is reported even for a usage error.
  const jobs = listJobs();
  const learned = jobsToMarkLearned(_, flags, jobs);
  for (const job of learned) {
    job.learn = 'done';
    saveJob(job);
  }
  const ids = learned.map((j) => j.id);
  say(`Recorded: the factory has learned from ${ids.join(', ')}. Commit factory/memory and factory/LESSONS.md so the lessons are shared.`);
  // The jobs are saved: a broken memory only means no lesson tickets are filed this time.
  let lessons: unknown;
  try {
    lessons = loadLessons();
  } catch (e) {
    return say(`Could not read factory/memory/lessons.json, so no lesson tickets were filed: ${firstLine(e)}.`);
  }
  const retired = archiveLessons(lessons, jobs, cfg);
  if (retired.archived.length) {
    const names = retired.archived.map((a) => a.id).join(', ');
    lessons = retired.lessons;
    try {
      saveMemory(briefLessons(lessons));
      say(`Archived ${retired.archived.length} lesson(s) no job sighted in the last ${retired.after} finished jobs they apply to: ${names}. They stay in factory/memory/lessons.json and leave the briefs of jobs planned from now on; a sighting or lesson unarchive <id> brings one back.`);
    } catch (e) {
      say(`Could not save factory/memory/lessons.json and factory/LESSONS.md after archiving ${names}: ${errorCode(e)}. Run node factory/bin/job.mjs lesson list to see what was saved; the next learned archives any that were not.`);
    }
  }
  // Lesson commands for these jobs edited no ticket, so each one sighted in them is re-written once here.
  for (const lesson of lessonsToRefresh(lessons, ids, cfg)) updateLessonTicket(lesson);
  fileLessonTickets(briefLessons(lessons));
};

// team: every job any instance shared, whoever started it, with its stage and who last moved it.
commands.team = ({ flags }) => {
  if (!hasOrigin()) fail('team reads the jobs shared on origin, and this checkout has no origin remote.');
  const rows = teamRows(sharedRecords(), listJobIds());
  if (flags.json) return say(JSON.stringify(rows, null, 2));
  if (!rows.length) return say(`No job is shared yet. Each instance shares its jobs with team.share on.`);
  for (const r of rows) say(`${String(r.stage ?? 'unreadable').padEnd(12)} ${r.id.padEnd(44)} ${String(r.instance ?? '?').padEnd(20)} ${r.updatedAt ?? ''}${r.here ? '  (here)' : ''}`);
};

/**
 * adopt <job>: resumes here a job another instance shared (E6.2). Copies its record into factory/jobs, cuts its
 * worktree from the shared work, and with team.claim takes over the ticket's claim, which needs --force while the
 * other instance's claim is live. The job then moves as if it had started here.
 */
commands.adopt = ({ _, flags }) => {
  const id = _[0];
  if (!isJobId(id)) fail('adopt takes the id of a shared job, as team lists it.');
  if (existsSync(join(jobDir(id), 'job.json'))) fail(`Job ${id} is already here.`);
  if (!hasOrigin()) fail('adopt reads the jobs shared on origin, and this checkout has no origin remote.');
  const record = sharedRecords().find((r) => r.id === id);
  if (!record?.job) fail(`No job ${id} is shared on origin${record ? ' in a readable form' : ''}. Run: ${SELF} team`);
  const job = record.job;
  const me = instanceName();
  let claim = null;
  const issue = job.issue;
  if (issue && dig(cfg, 'team', 'claim') && tracker.enabled && !process.env.FACTORY_LEASE && !isTerminal(job.stage)) {
    const read = attempt(() => tracker.comments(issue));
    if (!read.ok) fail(`Could not read ticket ${ticketRef(issue)}'s comments to take its claim: ${read.err}`);
    const holder = claimHolder(read.value, { now: Date.now(), claimHours: claimHours() });
    if (holder && holder.instance !== me && !flags.force) fail(`Ticket ${ticketRef(issue)} is claimed by the factory instance ${holder.instance}. If it has stopped, run adopt ${id} --force to take the job over.`);
    if (holder) releaseClaim(issue, holder);
    claim = takeClaim(issue);
  }
  const live = placeShared(record, job);
  const adoptedFrom = { instance: record.shared?.instance ?? null, at: new Date().toISOString() };
  job.adoptedFrom = adoptedFrom;
  if (claim) job.claim = claim;
  else delete job.claim;
  saveJob(job);
  report(job, `Adopted job ${id} from ${adoptedFrom.instance ?? 'another instance'}${live ? `, on branch ${job.branch}` : ''}.`);
};

/**
 * Writes a shared record's files into factory/jobs/<id> and, for a job still running, fetches its work into its branch
 * and cuts its worktree at this checkout's path; sets record.job.worktree to match. Returns whether the job is running.
 * The caller saves the job.
 */
function placeShared(record: SharedRecord, job: JobRecord): boolean {
  const { id } = record;
  const live = !isTerminal(job.stage);
  if (live) {
    const fetched = gitTry(['fetch', '-q', 'origin', `+${WORK_REF}${id}:refs/heads/${job.branch}`]);
    if (!fetched.ok) fail(`Could not fetch the work of ${id}: ${fetched.err.split('\n')[0]}`);
    job.worktree = resolve(ROOT, cfg.worktreeDir, id);
    mkdirSync(resolve(ROOT, cfg.worktreeDir), { recursive: true });
    const wt = gitTry(['worktree', 'add', job.worktree, job.branch]);
    if (!wt.ok) fail(`Could not create the worktree for ${id}: ${wt.err}`);
  } else job.worktree = null;
  mkdirSync(jobDir(id), { recursive: true });
  for (const name of gitTry(['ls-tree', '--name-only', record.ref]).out.split('\n')) {
    if (!name || name === 'job.json' || name === 'shared.json' || !shareDecision(name, '', () => []).share) continue;
    writeFileSync(join(jobDir(id), name), gitRaw(['show', `${record.ref}:${name}`]).out);
  }
  return live;
}

/**
 * restore: brings back every job this instance shared and this checkout lacks (E6.4). A CI runner starts each run from
 * a fresh clone; with team.share on and a fixed FACTORY_INSTANCE, a run picks up where the last one stopped. The
 * jobs keep their claims: they are this instance's own.
 */
commands.restore = () => {
  if (!dig(cfg, 'team', 'share')) fail('restore needs team.share on: it reads the jobs this instance shared on origin.');
  if (!hasOrigin()) fail('restore reads the jobs shared on origin, and this checkout has no origin remote.');
  const me = instanceName();
  const here = new Set(listJobIds());
  const mine = sharedRecords().filter((r) => r.job && r.shared?.instance === me && !here.has(r.id));
  for (const record of mine) {
    // The filter kept only records with a job.
    const job = record.job;
    if (!job) continue;
    placeShared(record, job);
    saveJob(job);
  }
  say(mine.length ? `Restored ${mine.length} job(s) of ${me}: ${mine.map((r) => r.id).join(', ')}.` : `Nothing to restore: every job ${me} shared is here.`);
};

/** record <job> republishes one job's record now; record --pending retries every record a failed push left pending. */
commands.record = ({ _, flags }) => {
  if (!RECORDS.enabled) return say('Job records are off (records.enabled in factory/factory.config.json). Nothing published.');
  const jobs = flags.pending ? listJobs().filter((j) => j.record?.pending) : [loadJob(_[0])];
  if (!flags.pending && !_[0]) fail(`Usage: ${SELF} record <job> | record --pending`);
  if (!jobs.length) return say('No record is pending.');
  for (const job of jobs) say(`[${job.id}] ${publishRecord(asJob(job))}`);
};

commands.help = () => say(`Factory job control. The only writer of factory/jobs/<id>/job.json.

  queue                                   What is running, what is waiting, what to start
  create <issue#> | --title "..."         Start a job from a GitHub issue, or a local job
  create --parent <job> --ticket <key>    Start the local job for one ticket of a local split (queue offers these)
  intake <job> --decision --type --risk --pain --surfaces --reason
  split <job>                             File the tickets a decompose run proposed, in dependency order; a local job's become local tickets
  design-done <job>                       Design is written
  spec-done <job>                         Spec is written; it goes to the spec check
  grill <job> --result <clear|revise|ask> Record the spec check (may stop for answers or plan review)
  acceptance-done <job>                   Acceptance tests are written; the build starts
  gate <job>                              Run the deterministic checks on the build
  verdict <job> <reviewer> <pass|fail>    Record one reviewer's verdict
  approve <job> --decision <merge|escalate> --reason
  approve-human <job>                     A human approved the plan, the recommended answers, the merge, or a planner pick
  merge <job>                             Wait for the host's checks on an approved merge, then merge (queue offers it)
  feedback <job> "<text>" [--to stage]    Record human guidance and resume a blocked job
  block <job> --reason "..."              Stop and wait for a human
  reject <job> --reason "..."             Drop the job
  plan                                    Start a planning run of the backlog planner, or show the open one
  plan apply <run> [--no-setup]           Apply the planner's ranking: pick, create the job, comment, label
  usage <job> --stage --transcript <f>    Record an agent run's or the session's spend and who ran it (--agent, --cli, --cli-version; --tokens <n> [--model] if no transcript)
  lesson add|seen|edit|draft|landed|file|remove|list|unarchive  The factory's memory of its own mistakes
  corrections                             Record human commits that changed lines a merged job added, and people's comments on a merged or rejected job's pull request, within learning.correctionWindowDays; each sends the job back to the retro
  learn                                   Offer the retro now over the oldest jobs waiting to be learned, at most max(memory.retroBatch, 15)
  learned <job> [<job> ...] | --pending   The retro over finished jobs is done; files lesson tickets once
  pr-preview <job>                        Check pr.md and print the pull request description as it will be posted
  note-check <job>                        Check build-<round>.md and the commit trailers as the gate will, against the worktree's HEAD; exits 1 on any problem
  brief <job> [--role <role>]             Print the job's brief, or one stage's (intake, design, spec, grill, builder, reviewers)
  atlas [--full]                          Refresh the repo atlas of the main checkout in .factory/atlas.json; --full rebuilds it whole
  note add|update|verify|remove|list|show Research notes: facts from outside sources, with their source and when they were last verified
  prose set|remove                        Module prose: a purpose line and conventions for one atlas module, stamped with its file's hash
  stats [--split <date>]                  Totals across jobs as JSON, with overspent jobs and their causes ranked under overspend (a cause's excess is its jobs' whole excess, so it does not add up across causes); --split adds input tokens and cache-read share for jobs finished before <date> (YYYY-MM-DD or a UTC time) and on or after it; context lists, per stage, the kinds of tool call that filled the agents' context; corrections counts merged jobs a person corrected after the merge
  team [--json]                           Every job any instance shared on origin (team.share), with its stage and who last moved it
  adopt <job> [--force]                   Resume here a job another instance shared; --force takes over a live claim
  restore                                 Bring back every job this instance shared and this checkout lacks (a CI run's fresh clone)
  record <job> | record --pending         Publish a job's record (its stage files) on the records branch now, or retry every pending one (records.enabled)
  status <job>                            One job's state, time and spend, and whether it cost over 1.5x the median of merged jobs like it, with the causes
  next <job> [--json] | status [job] | list`);

const [cmd = 'help', ...rest] = process.argv.slice(2);
const command = Object.hasOwn(commands, cmd) ? commands[cmd] : undefined;
if (!command) fail(`Unknown command "${cmd}". Run: ${SELF} help`);
try { command(parseArgs(rest)); } catch (e) { fail(String(dig(e, 'stderr') || dig(e, 'message')).trim()); }
// A job saved by this command is shared after it, once, whatever the command (team.share).
shareSaved();
