// Part of the job program (factory/cli/job.mts): the spec stages: the design-done, spec-done and acceptance-done commands (#582).
import { existsSync, lstatSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import {
  acceptanceFileProblems,
  callerSourcePaths,
  checkSpecCriteria,
  contextPack,
  contextPackNote,
  detectedSloppy,
  exportedNames,
  knownGapsPath,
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
  missingNullSafety,
  missingRiskCriteria,
  missingRootCause,
  missingSelfCheck,
  missingSpecPins,
  missingTestImpact,
  missingTestPlan,
  missingToolProbes,
  planReviewAhead,
  planReviewReason,
  readSizeEstimate,
  specSize,
  specTestPaths,
} from '../../lib/core.mts';
import {
  errorCode,
  gitRaw,
  gitTry,
  jobDir,
  worktreeSources,
  writeJobFile,
} from '../../lib/env.mts';
import { dig } from '../../lib/core/values.mts';
import { cfg, fail } from './session.mts';
import { loadJob, worktreeOf } from './jobs.mts';
import { blockJob, recordSloppy, refuseSloppy, requireStage, transition } from './transition.mts';
import { ACCEPTANCE_DIR, sha256 } from './test-checks.mts';
import { report } from './briefs.mts';
import type { Dirent } from 'node:fs';
import type { PlanCaller, Probe } from '../../lib/core/spec/index.mts';
import type { Tracked } from '../../lib/env.mts';
import type { Args } from './args.mts';
import type { JobRecord } from './jobs.mts';

export const designDoneCommand: (args: Args) => void = ({ _ }) => {
  const job = loadJob(_[0]);
  requireStage(job, 'design');
  if (!existsSync(join(jobDir(job.id), 'design.md'))) fail(`design.md is missing from ${jobDir(job.id)}. The design agent must write it.`);
  transition(job, 'spec');
  report(job, 'Design written.');
};

export const specDoneCommand: (args: Args) => void = ({ _ }) => {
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
export function callerSources(job: JobRecord) {
  return worktreeSources(job.worktree, (files) => callerSourcePaths(files, cfg)).sources;
}

/** probes-<specRound>.md: one block per check that stops the spec (Boundary probes, I/O trace, Self-check, Tests that change, Never throws, Docs that change, Decision tables, Known gaps, Root cause). Returns the file name. */
export function writeProbes(job: JobRecord, checks: readonly SpecCheckRow[]): string {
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
export function specAccepted(job: JobRecord, headline: string, sizeLine?: string): void {
  const size = typeof sizeLine === 'string' && sizeLine ? `\n${sizeLine}` : '';
  if (planReviewAhead(job, cfg)) {
    blockJob(job, planReviewReason(job), 'plan');
    return report(job, `${headline} Waiting for a human to approve the plan.${size}`);
  }
  toBuild(job);
  report(job, headline + size);
}

/** The step after an accepted, approved spec: the acceptance tests stage when the plan has it (#488), else the build. */
export function toBuild(job: JobRecord, note?: string): void {
  transition(job, dig(job.plan, 'acceptance') === true ? 'acceptance' : 'build', note);
}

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

// The acceptance agent wrote its tests (#488): checks them and records each one's hash, which the gate compares
// before it runs them, then moves the job on to the build.
export const acceptanceDoneCommand: (args: Args) => void = ({ _ }) => {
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
