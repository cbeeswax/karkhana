// Part of the job program (factory/cli/job.mts): the gate run on the worktree's HEAD (runGate) and the checks it reads (#582).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CITATION_LIMITS,
  COMMIT_LOG_FORMAT,
  DUPLICATION_LIMITS,
  PR_SECTIONS,
  SHA,
  changedPaths,
  checkBuildNote,
  checkLogNames,
  checkPace,
  checkSpecCriteria,
  citationBlobPaths,
  combineRuleSets,
  commitRecords,
  contractFindings,
  contractSourcePaths,
  contractTestPaths,
  contradictedCitations,
  criterionEvidence,
  decideAttribution,
  decideReplacement,
  duplicateFindings,
  duplicationApplies,
  duplicationSourcePaths,
  evidenceRecord,
  isBlocking,
  isDependencyManifest,
  jobOnlyFindings,
  jobRules,
  readTestResults,
  renderAttribution,
  renderCheck,
  renderCheckOutput,
  renderCheckPace,
  renderContracts,
  renderCriterionEvidence,
  renderDuplicates,
  renderEvidence,
  renderFindings,
  renderStrictness,
  reusableCheckRun,
  scanDiff,
  specCriteria,
  strictSettingsPaths,
  strictnessFindings,
  summarizeTestOutput,
  testImpactFiles,
  unbackedRunClaims,
  validatePrDescription,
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
import { readCheckRun, resolveChecks, runChecks, tail } from '../../lib/checks.mts';
import { dig, isPlain } from '../../lib/core/values.mts';
import { cfg } from './session.mts';
import { worktreeOf } from './jobs.mts';
import { hasOrigin } from './git.mts';
import { acceptanceCheck, mutationCheck, regressionCheck } from './test-checks.mts';
import type { GateCheck } from '../../lib/core/types.mts';
import type { SlopConfig } from '../../lib/core/config-types.mts';
import type { AttributedCommit, Attribution, CommitRecord, ReusedCheckRun, ScanResult } from '../../lib/core/gate/index.mts';
import type { BranchCheck, ReplacementDecision } from '../../lib/core/routing/index.mts';
import type { CheckResult, CheckSpec } from '../../lib/checks.mts';
import type { TestResults } from '../../lib/core/results.mts';
import type { JobRecord } from './jobs.mts';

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

/** checkBuildNote over spec.md and build-<job.round>.md in the job folder, with view's diff and tracked files, and spec.md's text (null when missing). Writes nothing. */
export function noteEvidence(job: JobRecord, { diff, tracked }: { diff: string; tracked: string[] }) {
  const dir = jobDir(job.id);
  const read = (f: string): string | null => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
  const note = `build-${job.round}.md`;
  const spec = read('spec.md');
  const noteText = read(note);
  const evidence = checkBuildNote({ spec, note: noteText, files: tracked, round: job.round, diff }, cfg);
  return { note, noteText, spec, specProblem: checkSpecCriteria(spec), evidence };
}

/** Has the job a record of where its attribution check starts? A job from before the check has none. */
export const hasAttribution = (job: JobRecord) => job.attribution !== null && typeof job.attribution === 'object' && !Array.isArray(job.attribution);

/** A job without that record starts it at its worktree HEAD: every commit already on the branch is exempt. */
export function adoptAttribution(job: JobRecord) {
  if (!hasAttribution(job)) job.attribution = { exemptHead: git(['rev-parse', 'HEAD'], worktreeOf(job)) };
}

/**
 * decideAttribution over the commits the job added up to `head` (past `attribution.exemptHead`, which must be a full
 * sha), as git reads their trailers. Throws when git cannot list them.
 */
export function readAttribution(job: JobRecord, head = 'HEAD') {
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

export const attributionFailed = (a: Attribution): AttributedCommit[] => [...a.missing, ...a.foreign, ...a.badStage];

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
export function runGate(job: JobRecord, file: string, title: string, { intro = '', base, sections: first = [] }: { intro?: string; base?: string; sections?: readonly string[] } = {}) {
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
export type GateOutcome = ReturnType<typeof runGate>;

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
