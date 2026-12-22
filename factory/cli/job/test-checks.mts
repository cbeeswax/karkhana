// Part of the job program (factory/cli/job.mts): the gate's regression, mutation and acceptance checks (#582).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import {
  acceptanceDisputes,
  acceptancePlan,
  decideAcceptance,
  decideMutants,
  decideRegressionTest,
  mutatedLine,
  mutationPlan,
  readTestResults,
  regressionPlan,
  renderCheckOutput,
} from '../../lib/core.mts';
import {
  ROOT,
  git,
  gitTry,
  jobDir,
  sh,
  shWithin,
  writeJobFile,
} from '../../lib/env.mts';
import { detectSetup, readReports } from '../../lib/checks.mts';
import { dig } from '../../lib/core/values.mts';
import { cfg } from './session.mts';
import { worktreeOf } from './jobs.mts';
import type { RegressionPlan } from '../../lib/core/regression.mts';
import type { TestResults } from '../../lib/core/results.mts';
import type { ShResult } from '../../lib/env.mts';
import type { JobRecord } from './jobs.mts';

/** One run of the regression command, with its per-test results. */
type RegressionRunResult = ShResult & { perTest: TestResults };

/** The regression check's base run when the project's setup failed. */
interface SetupFailed {
  setupFailed: { cmd: string; code: number };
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
export function regressionCheck(job: JobRecord, { gated, baseSha, nameStatus, stem }: { gated: string; baseSha: string; nameStatus: unknown; stem: string }) {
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
export function mutationCheck(job: JobRecord, { diff, nameStatus }: { diff: unknown; nameStatus: unknown }) {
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
export function acceptanceCheck(job: JobRecord, { noteText, stem }: { noteText: unknown; stem: string }) {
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

export const ACCEPTANCE_DIR = 'acceptance';

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
