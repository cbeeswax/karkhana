// Part of the job program (factory/cli/job.mts): the gate run on the worktree's HEAD (runGate) and the checks it reads (#582).
// What the run decides is a set of pure functions in factory/lib/core/commands/gate-run.mts, gate-checks.mts and gate-file.mts
// (#588): runGate reads git and the job folder, runs the checks, and applies each phase's decision in the order it gives.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CITATION_LIMITS,
  COMMIT_LOG_FORMAT,
  DUPLICATION_LIMITS,
  JOURNEY_TRUST_LIMITS,
  PROPERTY_LIMITS,
  SERVICES_PROOF_LIMITS,
  STATE_MODEL_LIMITS,
  addedJourneyFiles,
  attributionExemptHead,
  attributionListFailed,
  branchServicesIgnored,
  changedPaths,
  checkBuildNote,
  checkSpecCriteria,
  commitRecords,
  decideAttribution,
  decideCitedLayers,
  decideGateAcceptance,
  decideGateCheckNext,
  decideGateCheckSections,
  decideGateChecks,
  decideGateFile,
  decideGateMutation,
  decideGateReads,
  decideGateRegression,
  decideGateRules,
  decideGateRunResult,
  decideGateScans,
  decideJourneyTrust,
  decidePropertySeen,
  decideRealServices,
  decideServicesProof,
  decideSlowFastChecks,
  decideStateModelGate,
  gateCheckNoResult,
  gateLogUnwritten,
  propertyCitedFiles,
  rateCheck,
  recordsAttribution,
  servicesProofFiles,
  servicesVerdict,
  stateModelGateFiles,
  withCheckRating,
  withJourneyTrust,
  withPropertySeen,
  withServicesProof,
  withSlowFastChecks,
} from '../../lib/core.mts';
import {
  ROOT,
  git,
  gitRaw,
  gitTry,
  jobDir,
  readConfigAt,
  writeJobFile,
} from '../../lib/env.mts';
import { fileStat, jobFileExists, readJobFile, readTextFile } from '../../lib/job-files.mts';
import { readCheckRun, resolveChecks, runChecks, tail } from '../../lib/checks.mts';
import { withServices } from '../../lib/services.mts';
import { dig } from '../../lib/core/values.mts';
import { cfg, tracker } from './session.mts';
import { worktreeOf } from './jobs.mts';
import { hasOrigin } from './git.mts';
import { acceptanceCheck, mutationCheck, newTestsCheck, regressionCheck } from './test-checks.mts';
import { fileFlakyTickets } from './flaky-tickets.mts';
import { worktreeHeads } from './worktree-heads.mts';
import type { CommitRecord } from '../../lib/core/gate/index.mts';
import type { DetectedSloppy } from '../../lib/core/spend/index.mts';
import type { GateCheckRun, GateChecksRan, GateRunResult } from '../../lib/core/commands/index.mts';
import type { ServicesRun, StateModelGateRecord } from '../../lib/core/spec/index.mts';
import type { JobRecord } from './jobs.mts';

/**
 * The duplication check's input: the text of each of `paths` (the tracked source files decideGateReads named), read
 * from the worktree (the gate has found it clean and at the gated commit), each at most DUPLICATION_LIMITS.bytes; a file
 * it cannot read is left out. Writes nothing.
 */
function duplicationTexts(wt: string, paths: readonly string[]): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const path of paths) {
    const full = join(wt, path);
    const st = fileStat(full);
    if (!st.ok || !(st.size <= DUPLICATION_LIMITS.bytes)) continue;
    const r = readTextFile(full);
    if (r.ok) out[path] = r.text;
  }
  return out;
}

/**
 * Each of `paths` (the changed dependency manifests) as text at the gated commit, for scanDiff's dependency rules. Read
 * with gitRaw, so leading blank lines keep their line numbers. A path git cannot show (deleted, a rename's old side) is left out.
 */
function manifestTexts(wt: string, paths: readonly string[]): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const path of paths) {
    const r = gitRaw(['show', `HEAD:${path}`], wt);
    if (r.ok) out[path] = r.out;
  }
  return out;
}

/**
 * The text at `sha` of each path a document cites (citationBlobPaths), read in `cwd`: an Object.create(null) map. A path
 * git cannot show, or whose blob is over CITATION_LIMITS.bytes, is left out, so its citations are not judged.
 */
export function citedBlobs(sha: string, paths: readonly string[], cwd: string): Record<string, string> {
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
export function branchView(job: JobRecord) {
  const wt = worktreeOf(job);
  const pinned = ['--no-color', '--no-ext-diff', '-M'];
  // Trimmed by gitTry: read for findings and anchor names only, never for line positions (L11).
  const diff = gitTry(['diff', ...pinned, '--src-prefix=a/', '--dst-prefix=b/', '--diff-algorithm=myers', `${job.baseRef}...HEAD`], wt).out;
  const nameStatus = gitTry(['diff', ...pinned, '--name-status', `${job.baseRef}...HEAD`], wt).out;
  const tracked = git(['ls-files', '-z'], wt).split('\0').filter(Boolean);
  return { diff, nameStatus, tracked };
}

/** A job file's text, or null when the job folder has no such file. */
const jobText = (job: JobRecord, name: string): string | null => (jobFileExists(job.id, name) ? readJobFile(job.id, name) : null);

/** checkBuildNote over spec.md and build-<job.round>.md in the job folder, with view's diff and tracked files, and spec.md's text (null when missing). Writes nothing. */
export function noteEvidence(job: JobRecord, { diff, tracked }: { diff: string; tracked: string[] }) {
  const note = `build-${job.round}.md`;
  const spec = jobText(job, 'spec.md');
  const noteText = jobText(job, note);
  const evidence = checkBuildNote({ spec, note: noteText, files: tracked, round: job.round, diff, gaps: jobText(job, 'builder-gaps.md') }, cfg);
  return { note, noteText, spec, specProblem: checkSpecCriteria(spec), evidence };
}

/** Has the job a record of where its attribution check starts? A job from before the check has none. */
export const hasAttribution = (job: JobRecord) => recordsAttribution(job);

/** A job without that record starts it at its worktree HEAD: every commit already on the branch is exempt. */
export function adoptAttribution(job: JobRecord) {
  // HEAD is read only for a job that has no record yet.
  if (!recordsAttribution(job)) job.attribution = { exemptHead: git(['rev-parse', 'HEAD'], worktreeOf(job)) };
}

/**
 * decideAttribution over the commits the job added up to `head` (past `attribution.exemptHead`, which must be a full
 * sha), as git reads their trailers. Throws when git cannot list them.
 */
export function readAttribution(job: JobRecord, head = 'HEAD') {
  const exemptHead = attributionExemptHead(job);
  const list = (...refs: string[]): CommitRecord[] => {
    const r = gitRaw(['log', '-z', `--format=${COMMIT_LOG_FORMAT}`, ...refs, `^${job.baseRef}`], worktreeOf(job));
    if (!r.ok) throw new Error(attributionListFailed(tail(r.err, 5)));
    return commitRecords(r.out);
  };
  return decideAttribution({
    jobId: job.id,
    commits: exemptHead ? list(head, `^${exemptHead}`) : list(head),
    exempt: exemptHead ? list(exemptHead) : [],
  });
}

/** Writes the gate's job file `name`; one that cannot be written throws a message that names no local path. */
function writeGateFile(job: JobRecord, name: string, content: string): void {
  try { writeJobFile(job, name, content); }
  catch (e) { throw new Error(gateLogUnwritten(name, dig(e, 'code'))); }
}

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
 * For any other job that reaches its checks it runs the new-tests check (newTestsCheck, #695) and returns record.newTests;
 * `merging` (the base check at merge time) runs it only in block mode.
 * Beside it, it compares the layers of the tests the build note cites with job.testPlan (decideCitedLayers, #709), returns
 * record.testLayers, and gives in `layerSloppy` the sloppy work a flagged criterion records; `merging` runs it only under block.
 * With it, for a criterion planned as property, it reads the cited test files' text in the worktree and flags one whose
 * files import no property-testing library known for their language (decidePropertySeen, #714): a line under "Test
 * layers", record.testLayers.property and a `gate-property-not-seen` item in `layerSloppy`; it never fails the gate.
 * When the diff touches a data path it reads whether a cited test is of a layer that runs against the real service
 * (decideRealServices, #712), returns record.dataChange, and gives in `dataSloppy` the sloppy work a flagged job records.
 * Beside it, whether the cited integration tests ran with main's declared services up and the checks passed, and whether
 * every cited integration test file holds a `services.mocks` pattern (decideServicesProof, #721): record.dataChange.services
 * and lines under "Data changes"; a mock-only proof adds to `dataSloppy`; it never fails the gate, and `merging` skips it.
 * For each journey test file the job adds (an A row matching main's journeyTests) it reads the file's first 200 KB in the
 * worktree and flags a fixed wait, structural selectors only, or fewer than two assertion calls (decideJourneyTrust, #719):
 * a "Journey tests" section and the sloppy work in `journeySloppy`; it never fails the gate, and `merging` skips it.
 * For a job whose design-done recorded a state model (job.stateModel, #724) it reads whether the model test is in the
 * worktree and whether the diff changes it or the build note cites it (decideStateModelGate): a "State model" section,
 * `stateModel` (the record) and `stateModelSloppy`; under stateModel.mode block a missing or untouched test fails the gate; `merging` skips it.
 * After the build note check it runs the function-contract check (contractFindings) under main's config; its findings block and count in failure.findings.
 * It names each check that both failed and passed on the gated commit (flakyChecks, over this run, job.lastGate before it and the builder's checks.mjs record) under "Flaky checks" and in record.flaky, and files a ticket for each new one (fileFlakyTickets, #658); that never changes the result.
 * It rates each check (rateCheck) in record.checks and lists a slow check or an unreadable failure under "Check rating" (#658).
 * After it, "Fast checks" names each of main's checks marked fast that took more than main's fastCheckMs (#718); only a flag.
 * When it reaches its checks it starts the services main's config declares (withServices, #713) and keeps them up through the
 * mutation check; one that is not ready fails the gate before any check runs. "Services" lists them, and names a branch's own  as ignored.
 */
export function runGate(job: JobRecord, file: string, title: string, { intro = '', base, sections: first = [], merging = false }: { intro?: string; base?: string; sections?: readonly string[]; merging?: boolean } = {}): GateRunResult & { readonly layerSloppy: readonly DetectedSloppy[]; readonly dataSloppy: readonly DetectedSloppy[]; readonly journeySloppy: readonly DetectedSloppy[]; readonly stateModel: StateModelGateRecord | null; readonly stateModelSloppy: readonly DetectedSloppy[] } {
  const wt = worktreeOf(job);
  const dir = jobDir(job.id);
  const dirty = git(['status', '--porcelain'], wt);
  const ahead = Number(gitTry(['rev-list', '--count', `${job.baseRef}..HEAD`], wt).out || 0);
  // Only a checkout with an origin can fetch the base.
  if (hasOrigin()) gitTry(['fetch', 'origin', job.base]);
  // The base's sha is read only when the caller did not name the one it merged.
  const baseSha = base || git(['rev-parse', '--verify', job.baseRef], wt);
  const mt = gitTry(['merge-tree', '--write-tree', 'HEAD', job.baseRef], wt);
  // Read before the checks run: the file names the commit they ran on, even if a check commits.
  const gated = git(['rev-parse', 'HEAD'], wt);
  const view = branchView(job);
  const reads = decideGateReads(view, { dirty, cfg });
  const specText = jobText(job, 'spec.md');
  const manifests = manifestTexts(wt, reads.manifests);
  const branch = readConfigAt(wt);
  const mainChecks = resolveChecks(wt, cfg);
  const pr = jobText(job, 'pr.md');
  const note = noteEvidence(job, view);
  const contractSources = citedBlobs(gated, reads.contractSources, wt);
  const contractTests = citedBlobs(gated, reads.contractTests, wt);
  const strictFiles = citedBlobs(gated, reads.strictSettings, wt);
  const duplication = reads.duplication && duplicationTexts(wt, reads.duplication);
  const scans = decideGateScans(job, {
    first, dirty, dirtyTail: tail(dirty, 30), ahead, mergeTreeCode: mt.code, view, specText, manifests, branch, mainChecks, pr, dir, note,
    contractSources, contractTests, strictFiles, duplication, cfg,
  });
  // The builder's own checks.mjs record: reused for a check it passed on this commit, and an earlier run for the flaky check (#649).
  const builderRun = readCheckRun(wt);
  // Everything that runs the project's commands: the checks, the regression and new-tests checks, the acceptance tests and
  // the mutation check. `runs` false skips the checks (and so the rest), as when the scans stopped the gate.
  const phase = (runs: boolean, up: Readonly<ServicesRun> | null = null) => {
    let draft = scans.draft;
    let ran: GateChecksRan | null = null;
    let regression: ReturnType<typeof regressionCheck> | null = null;
    let newTests: ReturnType<typeof newTestsCheck> | null = null;
    let testLayers: ReturnType<typeof decideCitedLayers> | null = null;
    let dataChange: ReturnType<typeof decideRealServices> | null = null;
    let journey: ReturnType<typeof decideJourneyTrust> | null = null;
    let stateModel: ReturnType<typeof decideStateModelGate> | null = null;
    if (runs) {
      const results: GateCheckRun[] = [];
      const input = { mainChecks, ownChecks: scans.own.checks, results, builderRun, gated };
      for (let step = decideGateCheckNext(input); step.kind === 'run'; step = decideGateCheckNext(input)) {
        // A check the builder's own run already passed on this commit is taken from that record instead of run again.
        const result = step.reused ?? runChecks(wt, cfg, { set: step.set, checks: [step.check] }).results[0];
        if (result === undefined) throw new Error(gateCheckNoResult(step.check.cmd));
        results.push(result);
      }
      ran = decideGateChecks(draft, { ...input, stem: file.replace(/\.md$/, '') });
      // Every failed check's full output goes to a log in the job folder before the gate file names it.
      for (const log of ran.logs) writeGateFile(job, log.name, log.content);
      draft = decideGateCheckSections(ran, ran.logs.map((log) => join(dir, log.name)));
      // Information only, beside the check timing: a slow check or an unreadable failure (#658).
      draft = withCheckRating(draft, [...ran.listed, ...ran.ownListed]);
      // Beside it, a check main's config marks fast that took more than main's fastCheckMs (#718): a flag, never a failure.
      draft = withSlowFastChecks(draft, decideSlowFastChecks(ran.listed, cfg));
      // The regression check runs whether or not a check failed, so the builder sees every failure in one round.
      regression = regressionCheck(job, { gated, baseSha, nameStatus: view.nameStatus, stem: file.replace(/\.md$/, '') });
      draft = decideGateRegression(draft, regression);
      // A feature job's new tests run on the base code beside it (#695); its verdict adds to the gate file as the mutation check's does.
      newTests = newTestsCheck(job, { gated, baseSha, nameStatus: view.nameStatus, merging });
      draft = decideGateMutation(draft, newTests);
      // The cited tests' layers against the spec's Test plan (#709), read from their paths in main's config.
      testLayers = decideCitedLayers({ record: job.testPlan, note: note.noteText, merging }, cfg);
      // A criterion planned as property whose cited files import no property-testing library (#714): flagged beside it, never blocking.
      const planned = { record: job.testPlan, note: note.noteText, merging };
      const property = decidePropertySeen({ ...planned, texts: worktreeHeads(wt, propertyCitedFiles(planned, cfg), PROPERTY_LIMITS.bytes) }, cfg);
      testLayers = withPropertySeen(testLayers, property);
      draft = decideGateMutation(draft, testLayers);
      // A data path changed with only unit-layer tests cited (#712), read from the paths in main's config.
      dataChange = decideRealServices({ changed: changedPaths(view.nameStatus), note: note.noteText, merging }, cfg);
      // Whether the cited integration tests ran with main's services up, and a proof through mocks only (#721): a flag, never a failure.
      const proof = { dataChange, note: note.noteText, run: up, checksPassed: ran.checks.pass && !ran.checks.none, merging };
      dataChange = withServicesProof(dataChange, decideServicesProof({ ...proof, texts: worktreeHeads(wt, servicesProofFiles(proof, cfg), SERVICES_PROOF_LIMITS.bytes) }, cfg));
      draft = decideGateMutation(draft, dataChange);
      // A journey test the job adds that sleeps for a fixed time, finds elements by structure or asserts once (#719): a flag, never a failure.
      journey = decideJourneyTrust({ texts: worktreeHeads(wt, addedJourneyFiles(view.nameStatus, cfg, merging), JOURNEY_TRUST_LIMITS.bytes), merging }, cfg);
      draft = withJourneyTrust(draft, journey);
      // The model test a shared-state job's design names (#724): in the worktree and part of the job; flag warns, block fails.
      const modelFiles = worktreeHeads(wt, stateModelGateFiles(job.stateModel, cfg, merging), STATE_MODEL_LIMITS.bytes);
      stateModel = decideStateModelGate({ record: job.stateModel, texts: modelFiles, changed: changedPaths(view.nameStatus), note: note.noteText, merging }, cfg);
      draft = decideGateMutation(draft, stateModel);
    }
    const rules = decideGateRules(draft, { scans, ran, note, cfg });
    // The acceptance tests (#488) run whenever the checks ran, so the builder sees every failure in one round.
    const acceptance = rules.next === 'acceptance' ? acceptanceCheck(job, { noteText: note.noteText, stem: file.replace(/\.md$/, '') }) : null;
    const afterAcceptance = decideGateAcceptance(rules.draft, { ran: ran !== null, acceptance });
    // The mutation check (#487) runs only when everything above passed: a mutant of code that already fails proves nothing.
    const mutation = afterAcceptance.next === 'mutation' ? mutationCheck(job, { diff: view.diff, nameStatus: view.nameStatus }) : null;
    return { draft: decideGateMutation(afterAcceptance.draft, mutation), ran, regression, newTests, testLayers, dataChange, journey, stateModel, rules, acceptance, mutation };
  };
  // The services main's config declares are up around it, as around checks.mjs (#713); one not ready fails the gate before any check.
  const services = scans.next === 'checks' ? withServices(cfg, { cwd: wt, logDir: dir }, (run) => phase(true, run)) : null;
  const done = services?.ran ? services.value : phase(false);
  const { ran, regression, newTests, testLayers, dataChange, journey, stateModel, rules, acceptance, mutation } = done;
  const servicesCheck = services && servicesVerdict(services.run, { branchIgnored: branchServicesIgnored(cfg, branch.cfg), where: 'the job folder' });
  const draft = decideGateMutation(done.draft, servicesCheck);
  const attribution = readAttribution(job, gated);
  // The job's earlier gate record, read before this run replaces it: a check that failed there and passes here on the same commit is flaky (#649).
  const earlier = { gates: job.lastGate ? [job.lastGate] : [], builderRun };
  // The rating and the tracker are given to the gate file as facts, so neither enters the kernel (#658).
  const facts = { title, intro, baseSha, gated, scans, ran, regression, newTests, testLayers, dataChange, rules, acceptance, mutation, attribution, note, view, earlier, rate: rateCheck, trackerOff: !tracker.enabled };
  const gate = decideGateFile(job, draft, facts);
  writeJobFile(job, file, gate.file);
  // A flaky check this gate found, and no earlier record on this commit named, is filed once; that never changes the result.
  fileFlakyTickets(job, gate.record, earlier.gates);
  writeGateFile(job, gate.evidence.name, gate.evidence.content);
  const blobs = gate.citationPaths && citedBlobs(gated, gate.citationPaths, wt);
  const result = decideGateRunResult({ ...facts, gate, roots: [wt, ROOT, tmpdir()], dirtyLines: dirty ? dirty.split(/\r?\n/) : [], ahead, mergeTreeCode: mt.code, pr, blobs });
  return { ...result, layerSloppy: testLayers?.sloppy ?? [], dataSloppy: dataChange?.sloppy ?? [], journeySloppy: journey?.sloppy ?? [], stateModel: stateModel?.record ?? null, stateModelSloppy: stateModel?.sloppy ?? [] };
}

/** What runGate gives: whether the gate passed, its problems and record, and what the gate command and the base check read of it. */
export type GateOutcome = ReturnType<typeof runGate>;
