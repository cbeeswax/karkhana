// End-to-end tests of the job lifecycle against a real throwaway git repository, with GitHub off.
// The tests run in SHARDS processes so they finish in parallel: this file is shard 0, and test/job-shard-<k>.test.mts
// imports it as shard k, so each process declares every SHARDS-th test. Running this file alone runs only shard 0, one
// shard of the job tests; to run them all, name this file and every test/job-shard-*.test.mts file.
import nodeTest, { after } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { createHash, createHmac } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BRIEF_ROLES,
  CODE_DECISION_TITLE,
  COMMIT_LOG_FORMAT,
  DEFAULT_CONFIG,
  OUTAGE_MAX_WAITS,
  RUNNER_COMMANDS,
  afterGrill,
  atlasHash,
  atlasProseText,
  buildAtlas,
  commitRecords,
  failureKey,
  failureText,
  growthRules,
  growthStats,
  isCodeDecision,
  lessonSet,
  matchesAny,
  mergeConfig,
  outsideLine,
  parseGrill,
  planReviewReason,
  readPlanRun,
  renderBriefs,
  renderCodeDecision,
  renderPlannerHandoff,
  renderPrescopedIntake,
  repoSizeFrom,
  runIdentity,
  runnerChoice,
  runnerLockState,
  spawnErrorDetail,
  specSubstance,
  waitingLessonsFor,
  withFailure,
} from '../factory/lib/core.mts';
import { readCommitted, staleProblems } from '../bench/bench.mts';
import { openAdapter } from '../factory/lib/adapters.mts';
import type { AgentRequest, HarnessAdapter } from '../factory/lib/adapters.mts';
import type { AdapterName } from '../factory/lib/core/config-types.mts';
import {
  alive,
  shWithin,
} from '../factory/lib/env.mts';
import { runFactory as runFactoryTyped } from '../factory/lib/runner/index.mts';
import type { RunOptions, RunResult } from '../factory/lib/runner/index.mts';
import { FX_PACK, FX_SPEC, FX_SRC, lf } from './context-pack-fixtures.mts';
import { runInProcess } from './run-in-process.mts';
import type { InProcessOptions, InProcessResult } from './run-in-process.mts';
import { untyped } from './untyped.mts';
import { dig, isPlain, lookup } from '../factory/lib/core/values.mts';
import type { GateCheck, HistoryEntry, Job, JobVerdict, LastGate } from '../factory/lib/core/types.mts';

/**
 * The job test shards for the names in a directory: `shards` is 1 (this file) plus each job-shard-<k>.test.mts name,
 * `missing` the names job-shard-1 to job-shard-<shards - 1> that are absent, and `extra` every other job-shard- name.
 * A gap (files 1, 2 and 4) would leave one shard's tests running nowhere, so the guard test asserts both lists empty.
 */
function shardLayout(names: readonly string[]): { shards: number; missing: string[]; extra: string[] } {
  const shards = 1 + names.filter((name) => /^job-shard-\d+\.test\.mts$/.test(name)).length;
  const expected = Array.from({ length: shards - 1 }, (_, i) => `job-shard-${i + 1}.test.mts`);
  return {
    shards,
    missing: expected.filter((name) => !names.includes(name)),
    extra: names.filter((name) => name.startsWith('job-shard-') && !expected.includes(name)),
  };
}
const SHARDS = shardLayout(readdirSync(dirname(fileURLToPath(import.meta.url)))).shards;
const rawShard = new URL(import.meta.url).searchParams.get('shard');
if (rawShard !== null && !(/^[0-9]+$/.test(rawShard) && Number(rawShard) < SHARDS)) {
  throw new Error(`test/job.test.mts: shard must be a whole number from 0 to ${SHARDS - 1}, got "${rawShard}".`);
}
const shard = Number(rawShard ?? 0);
let declared = 0;
// The i-th test in source order, counting from 0, is declared only in shard i % SHARDS.
const test = (name: string, fn: (t: TestContext) => void | Promise<void>): void => { if (declared++ % SHARDS === shard) nodeTest(name, fn); };

const JOB = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/job.mjs');
const CHECKS = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/checks.mjs');

const PR_DESCRIPTION = "## Summary\n\n### What\nPeople can now switch the app to a dark colour scheme from the settings page.\n\n### Why\nSeveral users asked for it because the bright screen is tiring to read at night.\n\n### How\nThe settings page saves the choice through a new preferences service, and the page reads it on load.\n\n## Component diagram\n\n```mermaid\nflowchart LR\n  ui[Settings page]:::changed --> api[Preferences service]:::added\n  api --> store[(User store)]:::unchanged\n```\n\n## Sequence diagram\n\n```mermaid\nsequenceDiagram\n  actor User\n  User->>Settings page: turns on dark mode\n  Settings page-->>User: page switches to dark\n```\n\n## Tests\n- Saving and reading the preference: automated tests.\n- Switching themes in the browser: checked by hand.\n";

// The one criterion every test spec has, and a build note that proves it. CRITERIA carries the Self-check row and
// the none-row Decision tables section spec-done asks for (lessons L39 and L41); BARE_CRITERIA is the criterion
// alone, and UNTRACED_CRITERIA and UNDECIDED_CRITERIA each leave out one of the two.
const BARE_CRITERIA = '\n## Acceptance criteria\n- [ ] AC1: the file exists.\n';
const SELF_CHECK = '\n## Self-check\n\n| Criterion | Traced through | Excludes |\n|---|---|---|\n| AC1 | `a.txt` | none |\n';
const DECISION_TABLES = '\n## Decision tables\n\n| Table | Throws | Overlap |\n|---|---|---|\n| none | the tests classify nothing | does not apply |\n';
const CRITERIA = `${BARE_CRITERIA}${SELF_CHECK}${DECISION_TABLES}`;
const UNTRACED_CRITERIA = `${BARE_CRITERIA}${DECISION_TABLES}`;
const UNDECIDED_CRITERIA = `${BARE_CRITERIA}${SELF_CHECK}`;
const BUILD_NOTE = '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Verified by hand: the test reads the committed file back.\n';
const review = (verdict: string, detail: string): string => `# Review, round 1: ${verdict.toUpperCase()}\n\n${detail}\n\n${verdict === 'fail' ? `## Findings\n### [major] ${detail}\n- **Repeats:** no\n` : ''}## What I checked\nThe diff.\n`;

// One template repository per config, built the first time a process asks for it and removed when the process ends.
// Each test gets its own copy, so no test ever runs in a template or sees another test's repository.
const templates = new Map<string, string>();
after(() => { for (const dir of templates.values()) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** The config a test's repository starts with, over the template's checks and approval; `memory` is merged field by field. */
interface RepoConfig {
  memory?: Record<string, unknown>;
  [key: string]: unknown;
}

/** What one job.mjs command gave: its exit code (null when a signal ended the process) and its stdout, then its stderr. */
interface CommandResult {
  code: number | null;
  out: string;
}

/** A reviewer as a job stores it: its name, and the model it runs on. */
interface StoredReviewer {
  name: string;
  model?: unknown;
}

/** A record in job.json whose fields a test compares as they are. */
type Rec = Record<string, unknown>;

/** A usage record in job.json; a transcript's carries the slice of the transcript it read and who ran it. */
interface UsageRec extends Rec {
  slice?: Rec;
  identity?: Rec;
  context?: Rec;
}

/** The gate's last run as the job script records it (job.mts's GateRecord), with what a merge or a re-check adds. */
interface GateState extends LastGate {
  round: number;
  base: string;
  head: string;
  stats: { files: number; added: number; removed: number };
  none: boolean;
  checks: (GateCheck & Rec)[];
  skipped: Rec[];
  attribution: { checked: number; exempt: number; failed: number };
  merged?: Rec & { resolved?: Rec[] };
  regression?: Rec & { branch: Rec; baseRun: Rec };
}

/**
 * A job.json as the job script writes it. The fields it always writes are the ones job.mts's own isJobRecord checks,
 * and isJobState checks them the same way. The fields it writes only at some stage are typed as job.mts writes them
 * and, as in the core's Job type, are not checked: a test that reads one the job does not have fails as it did in
 * JavaScript, at the read.
 */
interface JobState extends Job {
  id: string;
  history: HistoryEntry[];
  stage: string;
  worktree: string | null;
  branch: string;
  base: string;
  baseRef: string;
  round: number;
  specRound: number;
  gateFailures: number;
  verdicts: Record<string, Record<string, JobVerdict & Rec>>;
  reviewers: StoredReviewer[];
  usage: UsageRec[];
  surfaces: unknown[];
  lastGate?: GateState;
  plan?: (Rec & { stages: string[] }) | null;
  panels?: Record<string, Rec & { reviewers: string[]; rule: string; reason: string; beyond: string[]; ranges: Rec }>;
  corrections?: Rec[];
  lessonSet?: Rec | null;
  childClassifications?: Record<string, Rec>;
  reopened?: Rec;
  reroutes?: Rec[];
  mistakes?: Rec[];
  sloppyWork?: Rec[];
  specSignatures?: Rec[];
  gateSignatures?: string[];
  reviewSignatures?: Rec[];
  specCheckRounds?: Rec[] | null;
  settledSpecRounds?: Rec[];
  recurrence?: Rec & { fixes: Rec[] };
}

const isStoredReviewer = (x: unknown): x is StoredReviewer => isPlain(x) && typeof x.name === 'string';

/** Is `x` a job.json the job script wrote? The same fields job.mts's isJobRecord checks. */
function isJobState(x: unknown): x is JobState {
  return isPlain(x) && typeof x.id === 'string' && Array.isArray(x.history) && typeof x.stage === 'string' && (typeof x.worktree === 'string' || x.worktree === null)
    && typeof x.branch === 'string' && typeof x.base === 'string' && typeof x.baseRef === 'string' && typeof x.round === 'number' && typeof x.specRound === 'number'
    && typeof x.gateFailures === 'number' && isPlain(x.verdicts) && Array.isArray(x.reviewers) && x.reviewers.every(isStoredReviewer)
    && Array.isArray(x.usage) && x.usage.every(isPlain) && Array.isArray(x.surfaces);
}

/** `v` when it is an array; otherwise the test fails. */
function list(v: unknown): unknown[] {
  assert.ok(Array.isArray(v), `not a list: ${JSON.stringify(v)}`);
  return v;
}

/** `v` when it is a string; otherwise the test fails. */
function str(v: unknown): string {
  assert.ok(typeof v === 'string', `not a string: ${JSON.stringify(v)}`);
  return v;
}

/** `v`, when it is neither undefined nor null; otherwise the test fails, naming `what`. */
function present<T>(v: T, what = 'a value the test reads'): NonNullable<T> {
  assert.ok(v !== undefined && v !== null, `${what} is missing`);
  return v;
}

/** A test's own repository: its root, the env its commands get, and the helpers that run git and job.mjs in it. */
interface Repo {
  root: string;
  env: NodeJS.ProcessEnv;
  g: (...args: string[]) => string;
  job: (...args: unknown[]) => CommandResult;
  jobProcess: (...args: unknown[]) => CommandResult;
  /** The job's job.json, read back; it fails the test when the file is not a job the job script wrote. */
  state: (id: string) => JobState;
  /** The job's job.json as it is, unchecked: for a record a test wrote itself, with only the fields it reads. */
  record: (id: string) => unknown;
  jobFile: (id: string, name: string, text: string) => void;
  commit: (id: string, file: string, text: string, msg?: string) => void;
  cleanup: () => void;
}

function buildTemplate(config: RepoConfig): string {
  const root = mkdtempSync(join(tmpdir(), 'factory-test-template-'));
  try {
    const g = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
    g('init', '-q', '-b', 'main');
    g('config', 'user.email', 'factory@example.invalid');
    g('config', 'user.name', 'Factory Test');
    g('config', 'commit.gpgsign', 'false');
    g('config', 'core.autocrlf', 'false');
    // A commit otherwise starts a detached `git maintenance run --auto`, which can still be writing objects/maintenance.lock
    // while cpSync reads the template, or while a test's cleanup removes its copy. Every copy inherits this config.
    g('config', 'maintenance.auto', 'false');
    g('config', 'gc.auto', '0');
    writeFileSync(join(root, 'README.md'), '# demo\n');
    writeFileSync(join(root, '.gitignore'), 'factory/jobs/\n.factory/\n');
    mkdirSync(join(root, 'factory'), { recursive: true });
    writeFileSync(join(root, 'factory', 'factory.config.json'), JSON.stringify({
      checks: [{ name: 'check', cmd: 'node check.js' }],
      approval: { auditRate: 0, autoMerge: true },
      ...config,
      // A test learns from each finished job on its own unless it sets memory.retroBatch (#268).
      memory: { sampleCleanJobs: 0, retroBatch: 1, ...config.memory },
    }));
    writeFileSync(join(root, 'check.js'), 'process.exit(require("fs").existsSync("BROKEN") ? 1 : 0);\n');
    g('add', '-A');
    g('commit', '-q', '-m', 'init');
    return root;
  } catch (err) {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    throw err;
  }
}

/**
 * The env a job.mjs command runs with, on either route: the test process's env, FACTORY_ROOT and the repository's own
 * overrides, which win. A `node --test` run under a test file inherits NODE_TEST_CONTEXT, and a nested `node --test`
 * (a check, or the regression check's command) then skips every file and exits 0, so it is left out.
 */
function commandEnv(root: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env, FACTORY_ROOT: root, ...env };
  delete merged.NODE_TEST_CONTEXT;
  return merged;
}

// Env names whose values a worker takes from the test process, not from its own env copy (test/run-in-process.mts).
const PROCESS_ENV_KEYS = new Set(['HOME', 'USERPROFILE', 'NODE_OPTIONS']);

/**
 * Whether a job.mjs command runs as its own node process rather than in a worker thread: when `value` (the
 * FACTORY_TEST_OUT_OF_PROCESS switch) is exactly '1', or when the repository's own `env` sets a name a worker cannot
 * honour, in any letter case.
 */
function useProcessRoute(value: string | undefined, env: NodeJS.ProcessEnv): boolean {
  return value === '1' || Object.keys(env).some((key) => PROCESS_ENV_KEYS.has(key.toUpperCase()));
}

function makeRepo(config: RepoConfig = {}): Repo {
  const key = JSON.stringify(config);
  const template = templates.get(key) ?? buildTemplate(config);
  templates.set(key, template);
  const root = mkdtempSync(join(tmpdir(), 'factory-test-'));
  cpSync(template, root, { recursive: true });
  const env: NodeJS.ProcessEnv = { FACTORY_NO_GH: '1' };
  const g = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  // The copied index holds the template's file times and inodes; refresh it so git does not see every file as changed.
  g('update-index', '-q', '--refresh');
  // jobProcess runs job.mjs as its own node process; job runs it in a worker thread unless useProcessRoute says not to.
  const jobProcess = (...args: unknown[]): CommandResult => {
    // spawnSync passes each argument as String(arg), as runInProcess does.
    const r = spawnSync(process.execPath, [JOB, ...args.map(String)], { cwd: root, encoding: 'utf8', env: commandEnv(root, env) });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
  };
  const job = (...args: unknown[]): CommandResult => {
    if (useProcessRoute(process.env.FACTORY_TEST_OUT_OF_PROCESS, env)) return jobProcess(...args);
    const r = runInProcess(JOB, args, { cwd: root, env: commandEnv(root, env) });
    return { code: r.code, out: `${r.stdout}${r.stderr}` };
  };
  const record = (id: string): unknown => JSON.parse(readFileSync(join(root, 'factory', 'jobs', id, 'job.json'), 'utf8'));
  const state = (id: string): JobState => {
    const read = record(id);
    assert.ok(isJobState(read), `factory/jobs/${id}/job.json is not a job the job script wrote`);
    return read;
  };
  const jobFile = (id: string, name: string, text: string): void => writeFileSync(join(root, 'factory', 'jobs', id, name), text);
  const commit = (id: string, file: string, text: string, msg = 'work'): void => {
    const { worktree: wt, round } = state(id);
    assert.ok(wt !== null, `job ${id} has no worktree to commit in`);
    jobFile(id, 'pr.md', PR_DESCRIPTION);
    // A diff touching the factory's config names a rule anchor, so the note needs probes beyond the spec (lesson L10).
    jobFile(id, `build-${round}.md`, file.startsWith('factory/') ? `${BUILD_NOTE}\n${PROBES_BEYOND}` : BUILD_NOTE);
    writeFileSync(join(wt, file), text);
    execFileSync('git', ['add', '-A'], { cwd: wt });
    execFileSync('git', ['commit', '-q', '-m', msg, '--trailer', 'Factory-Job: ' + id, '--trailer', 'Factory-Stage: build'], { cwd: wt });
  };
  return { root, env, g, job, jobProcess, state, record, jobFile, commit, cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 5 }) };
}

if (shard === 0) nodeTest('test harness: the job test shards are complete and each repository is a fresh copy', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  for (const [names, want] of [
    [['job-shard-1.test.mts', 'job-shard-2.test.mts', 'job-shard-4.test.mts'], { shards: 4, missing: ['job-shard-3.test.mts'], extra: ['job-shard-4.test.mts'] }],
    [['job-shard-1.test.mts', 'job-shard-x.test.mts'], { shards: 2, missing: [], extra: ['job-shard-x.test.mts'] }],
    [['job-shard-01.test.mts'], { shards: 2, missing: ['job-shard-1.test.mts'], extra: ['job-shard-01.test.mts'] }],
    [['core.test.mjs', 'job.test.mts'], { shards: 1, missing: [], extra: [] }],
    [[], { shards: 1, missing: [], extra: [] }],
  ] satisfies [string[], ReturnType<typeof shardLayout>][]) assert.deepEqual(shardLayout(names), want, names.join(', '));
  const { missing, extra } = shardLayout(readdirSync(dir));
  assert.deepEqual({ missing, extra }, { missing: [], extra: [] }, `shard files missing: ${missing.join(', ') || 'none'}; extra: ${extra.join(', ') || 'none'}`);
  for (let k = 1; k < SHARDS; k++) {
    const name = `job-shard-${k}.test.mts`;
    assert.ok(readFileSync(join(dir, name), 'utf8').includes(`import(new URL('./job.test.mts?shard=${k}', import.meta.url).href)`), `${name} imports its own shard`);
  }
  const href = pathToFileURL(fileURLToPath(new URL('job.test.mts', import.meta.url))).href;
  for (const raw of [String(SHARDS), '']) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(`${href}?shard=${raw}`)});`], { encoding: 'utf8' });
    assert.notEqual(child.status, 0, `shard "${raw}" must not load`);
    assert.ok(child.stderr.includes(`test/job.test.mts: shard must be a whole number from 0 to ${SHARDS - 1}, got "${raw}".`), child.stderr);
  }
  const r1 = makeRepo();
  let r2;
  try {
    r2 = makeRepo();
    assert.notEqual(r1.root, r2.root);
    for (const template of templates.values()) {
      assert.ok(!r1.root.startsWith(template) && !r2.root.startsWith(template), 'a repository is never inside its template');
    }
    assert.equal(r2.g('status', '--porcelain'), '', 'a fresh copy has a clean status');
    assert.equal(r2.g('config', 'maintenance.auto').trim(), 'false', 'a commit in a template or a copy starts no background maintenance');
    const start = r2.g('rev-parse', 'main').trim();
    r1.g('commit', '--allow-empty', '-q', '-m', 'x');
    assert.notEqual(r1.g('rev-parse', 'main').trim(), start);
    assert.equal(r2.g('rev-parse', 'main').trim(), start, "a commit in one repository leaves the other's main where it was");
  } finally {
    r1.cleanup();
    r2?.cleanup();
  }
});

if (shard === 0) nodeTest('in-process runner: job.mjs gives the same exit code, stdout and stderr in a worker as in a process (#390)', () => {
  const r = makeRepo();
  try {
    const env = commandEnv(r.root, r.env);
    const both = (args: string[]): InProcessResult => {
      const worker = runInProcess(JOB, args, { cwd: r.root, env });
      const child = spawnSync(process.execPath, [JOB, ...args], { cwd: r.root, env, encoding: 'utf8' });
      assert.deepEqual(worker, { code: child.status, stdout: child.stdout, stderr: child.stderr }, args.join(' '));
      return worker;
    };
    const help = both(['help']);
    assert.equal(help.code, 0);
    assert.equal(help.stderr, '');
    assert.equal(help.stdout.split(/\r?\n/)[0], 'Factory job control. The only writer of factory/jobs/<id>/job.json.');
    assert.deepEqual(both(['no-such-command']), { code: 1, stdout: '', stderr: lf('ERROR: Unknown command "no-such-command". Run: node factory/bin/job.mjs help') });
    assert.deepEqual(both(['next', 'no-such-job', '--json']), { code: 1, stdout: '', stderr: lf('ERROR: No job matches "no-such-job". Run: node factory/bin/job.mjs list') });
  } finally { r.cleanup(); }
});

if (shard === 0) nodeTest('in-process runner: exit codes, output, a crash, isolation, cwd and a hang (#390)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-rip-'));
  try {
    const fixtures = {
      'exitcode.mjs': "console.log('a'); process.exitCode = 3;",
      'exit4.mjs': "process.stdout.write('x'); console.error('e'); process.exit(4); console.log('never');",
      'throwit.mjs': "process.exitCode = 3; throw new Error('boom-uncaught');",
      'reject.mjs': "Promise.reject(new Error('boom-rejected'));",
      'utf.mjs': 'process.stdout.write(Buffer.from([0xc3])); process.stdout.write(Buffer.from([0xa9]));',
      'state.mjs': `console.log(JSON.stringify(process.argv.slice(2))); console.log(process.argv[1] === ${JSON.stringify(join(dir, 'state.mjs'))}); globalThis.n = (globalThis.n ?? 0) + 1; console.log(globalThis.n); console.log(process.env.RIP_IN); process.env.RIP_MARK = 'x';`,
      'cwd.mjs': 'console.log(process.cwd());',
      'hang.mjs': 'setInterval(() => {}, 1000);',
    };
    for (const [name, text] of Object.entries(fixtures)) writeFileSync(join(dir, name), text);
    const env = commandEnv(dir, {});
    const inWorker = (name: string, args: unknown[] = [], options: Partial<InProcessOptions> = {}): InProcessResult => runInProcess(join(dir, name), args, { cwd: dir, env, ...options });
    // spawnSync's types take only strings; the test hands it what it hands the worker, as it is.
    const inProcess = (name: string, args: unknown[] = []): { code: number | null; stdout: string; stderr: string } => {
      const child = untyped(spawnSync, process.execPath, [join(dir, name), ...args], { cwd: dir, env, encoding: 'utf8' });
      const { status, stdout, stderr } = isPlain(child) ? child : {};
      assert.ok((typeof status === 'number' || status === null) && typeof stdout === 'string' && typeof stderr === 'string', 'spawnSync gives a status and two strings');
      return { code: status, stdout, stderr };
    };

    for (const [name, want] of [
      ['exitcode.mjs', { code: 3, stdout: 'a\n', stderr: '' }],
      ['exit4.mjs', { code: 4, stdout: 'x', stderr: 'e\n' }],
      ['utf.mjs', { code: 0, stdout: 'é', stderr: '' }],
    ] satisfies [string, InProcessResult][]) {
      assert.deepEqual(inWorker(name), want, name);
      assert.deepEqual(inProcess(name), want, name);
    }

    for (const [name, message] of [['throwit.mjs', 'boom-uncaught'], ['reject.mjs', 'boom-rejected']]) {
      for (const [route, got] of [['worker', inWorker(present(name))], ['process', inProcess(present(name))]] satisfies [string, { code: number | null; stdout: string; stderr: string }][]) {
        assert.equal(got.code, 1, `${name} on the ${route} route`);
        assert.equal(got.stdout, '', `${name} on the ${route} route`);
        assert.ok(got.stderr.includes(present(message)), `${name} on the ${route} route: ${got.stderr}`);
      }
    }

    const stateEnv = { ...env, RIP_IN: 'given' };
    const given = structuredClone(stateEnv);
    const state = ['a', '--b', 'c d'];
    for (let call = 0; call < 2; call++) {
      assert.deepEqual(inWorker('state.mjs', state, { env: stateEnv }), { code: 0, stdout: '["a","--b","c d"]\ntrue\n1\ngiven\n', stderr: '' }, `call ${call + 1}`);
    }
    assert.equal(process.env.RIP_MARK, undefined);
    assert.deepEqual(stateEnv, given);
    // An argument that is not a string reaches the script as String(arg) on both routes, as `toBuild(r)`'s title does.
    assert.deepEqual(inWorker('state.mjs', [undefined, 5]), inProcess('state.mjs', [undefined, 5]));

    const cwdBefore = process.cwd();
    const printed = inWorker('cwd.mjs');
    assert.deepEqual(printed, inProcess('cwd.mjs'));
    assert.equal(printed.code, 0);
    assert.match(printed.stdout, /^[^\n]+\n$/);
    assert.equal(realpathSync(printed.stdout.slice(0, -1)), realpathSync(dir));
    assert.equal(process.cwd(), cwdBefore);
    assert.throws(() => inWorker('cwd.mjs', [], { cwd: join(dir, 'missing') }), (err) => dig(err, 'code') === 'ENOENT');
    assert.equal(process.cwd(), cwdBefore);

    const started = Date.now();
    assert.throws(() => inWorker('hang.mjs', [], { timeoutMs: 500 }), { name: 'Error', message: 'hang.mjs did not report from its worker within 500 ms' });
    assert.ok(Date.now() - started < 10_000, `the hang returned after ${Date.now() - started} ms`);
    assert.deepEqual(inWorker('exitcode.mjs'), { code: 3, stdout: 'a\n', stderr: '' });
    assert.throws(() => inWorker('hang.mjs', ['x'], { timeoutMs: 500 }), { name: 'Error', message: 'hang.mjs x did not report from its worker within 500 ms' });
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
});

if (shard === 0) nodeTest('in-process runner: the route a value and an env pick, and the env of a command (#390)', () => {
  for (const [value, env, want] of [
    ['1', {}, true],
    [undefined, {}, false],
    ['', {}, false],
    ['0', {}, false],
    ['true', {}, false],
    [' 1', {}, false],
    [undefined, { FACTORY_NO_GH: '1', GIT_CEILING_DIRECTORIES: 'x' }, false],
    [undefined, { HOME: 'x' }, true],
    [undefined, { UserProfile: 'x' }, true],
    ['0', { NODE_OPTIONS: '' }, true],
  ] satisfies [string | undefined, NodeJS.ProcessEnv, boolean][]) assert.equal(useProcessRoute(value, env), want, `${JSON.stringify(value)} ${JSON.stringify(env)}`);

  const saved = process.env.NODE_TEST_CONTEXT;
  process.env.NODE_TEST_CONTEXT = saved ?? 'child-v8';
  try {
    const before = { ...process.env };
    const env = commandEnv('/r', { FACTORY_NO_GH: '1', FACTORY_ROOT: '/other' });
    assert.equal(env.FACTORY_ROOT, '/other');
    assert.equal(env.FACTORY_NO_GH, '1');
    assert.equal(Object.hasOwn(env, 'NODE_TEST_CONTEXT'), false);
    assert.equal(commandEnv('/r', {}).FACTORY_ROOT, '/r');
    assert.deepEqual({ ...process.env }, before);
  } finally {
    if (saved === undefined) delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT = saved;
  }
});

/** Runs `create` and returns the new job's id with the output. create prints the id, so no `job list` launch is needed. */
function createJob(r: Repo, ...args: unknown[]): { id: string; out: string } {
  const created = r.job('create', ...args);
  assert.equal(created.code, 0, created.out);
  const id = /^Created job (\S+) on branch /m.exec(created.out)?.[1];
  assert.ok(id, `create printed no job id:\n${created.out}`);
  return { id, out: created.out };
}

// The lens sections (#482) a spec needs for the security, privacy and architecture reviewers a job has, each answered.
const LENS_ANSWERS = {
  security: '\n## Security lens\n\n- Who may call it: only the person running the CLI.\n- Untrusted input: none; the change reads no outside input.\n- Secrets: none; it reads no credentials.\n',
  privacy: '\n## Privacy lens\n\n- Personal data: none; it reads no data about a person.\n- Where it goes: nowhere outside the repository.\n- How long it is kept: as long as the file it changes.\n',
  architecture: '\n## Architecture lens\n\n- Boundary crossed: none; the change stays in one module.\n- Owner of new state: the module it changes.\n- Dependency direction: it adds no dependency.\n',
};
// The ones a spec does not have yet, so a job a re-route gives a new lens reviewer answers it in its next spec round.
const lensSections = (r: Repo, id: string, spec = '') => (r.state(id).reviewers ?? []).map((rv) => lookup(LENS_ANSWERS, rv.name) ?? '').filter((s) => s && !spec.includes(present(s.split('\n')[1]))).join('');

function toBuild(r: Repo, title?: string | number, intake = ['--risk', 'low', '--surfaces', 'logic'], type = 'chore') {
  const { id } = createJob(r, ...(typeof title === 'number' ? [String(title)] : ['--title', title]), '--no-setup');
  r.jobFile(id, 'intake.md', '# Intake\n');
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', type, ...intake, '--reason', 'fine').code, 0);
  if (r.state(id).stage === 'design') { r.jobFile(id, 'design.md', '# Design\n'); assert.equal(r.job('design-done', id).code, 0); }
  r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${lensSections(r, id)}`);
  return id;
}

// The "## Sections checked" table every spec check file needs (E9.12), followed by one empty line.
const SECTIONS_CHECKED = '## Sections checked\n| Section | Checked | Raised |\n|---|---|---|\n| ## Acceptance criteria | AC1 | none |\n\n';
// A spec check file in the template's format, with a Probes beyond table and the closing line.
const READABLE_GRILL = `# Spec check, round 1: REVISE\n\n## Verdict\nOne gap, settled by the code.\n\n${SECTIONS_CHECKED}## Questions for a human\nNone.\n\n`
  + '## Gaps the spec writer should close\n- **Gap:** what an empty list returns.\n  **Answer:** return null.\n  **Repeats:** no\n  **Needs a human:** no\n\n'
  + '## Claims checked\nThe claim about `src/app.js` holds.\n\n## Probes beyond the spec\n\n| Probe | Input | Expected |\n|---|---|---|\n'
  + '| list empty | `first([])` | pass |\n\nRESULT: result=revise summary="one gap"\n';
// Job 30's shape: `gap:` under Claims checked reads as a field label, so the factory cannot read the file.
const UNREADABLE_CLAIM = 'Accepted limit, not a gap: old jobs keep their files.';
const UNREADABLE_GRILL = READABLE_GRILL.replace('The claim about `src/app.js` holds.', UNREADABLE_CLAIM);
// Readable, with one gap only a person can settle.
const HUMAN_GRILL = READABLE_GRILL.replace('**Needs a human:** no', '**Needs a human:** yes, scope');

// A spec writer's revision: a new line after spec.md's first, so a later spec check does not see an unchanged spec, and
// a section for each lens reviewer the job gained since (#482).
function reviseSpec(r: Repo, id: string) {
  const { specRound } = r.state(id);
  const spec = jobText(r, id, 'spec.md');
  const revised = (specRound > 1 ? spec.replace(/^(.*\n)/, `$1Revision ${specRound}.\n`) : spec) + lensSections(r, id, spec);
  if (revised !== spec) r.jobFile(id, 'spec.md', revised);
}

// `text` with an "## Earlier gaps" table answering every earlier item brief-grill.md lists, each `closed` ('yes' or 'no'),
// before its RESULT: line or else at its end; `text` unchanged when the brief lists none (#253).
function withEarlier(r: Repo, id: string, text: string, closed = 'yes') {
  const ids = [...jobText(r, id, 'brief-grill.md').matchAll(/^### ([QG][1-9]\d*\.[1-9]\d*) \(grill-/gm)].map((m) => m[1]);
  if (!ids.length) return text;
  const table = ['## Earlier gaps', '| Gap | Closed | Where |', '|---|---|---|', ...ids.map((g) => `| ${g} | ${closed} | ${closed === 'yes' ? 'Revision line' : ''} |`), ''].join('\n');
  const at = text.search(/^RESULT: /m);
  return at < 0 ? `${text.replace(/\n*$/, '\n')}\n${table}` : `${text.slice(0, at)}${table}\n${text.slice(at)}`;
}

// The spec is written; pass the spec check so the job moves on.
function specDone(r: Repo, id: string, result = 'clear') {
  let out: CommandResult = { code: null, out: '' };
  if (r.state(id).stage === 'spec') { reviseSpec(r, id); out = r.job('spec-done', id); assert.equal(out.code, 0); }
  if (r.state(id).stage !== 'grill') return out;
  r.jobFile(id, `grill-${r.state(id).specRound}.md`, withEarlier(r, id, HUMAN_GRILL));
  return r.job('grill', id, '--result', result, '--summary', 'checked');
}

// Every reviewer passes; returns the last verdict's output.
function passReviews(r: Repo, id: string) {
  const { round, reviewers, panels } = r.state(id);
  let last;
  for (const name of panels?.[round]?.reviewers ?? reviewers.map((rv) => rv.name)) {
    r.jobFile(id, `review-${round}-${name}.md`, review('pass', 'ok'));
    last = r.job('verdict', id, name, 'pass', '--summary', 'ok');
    assert.equal(last.code, 0, last.out);
  }
  return last;
}

// Every reviewer passes, and when the job waits for the approver, the approver writes its decision, so `approve` can
// follow. A job a rule already sends to a human keeps the factory's own decision.md (#275).
function passAllReviews(r: Repo, id: string) {
  passReviews(r, id);
  if (r.state(id).stage === 'approve') r.jobFile(id, 'decision.md', '# Decision\n');
}

// A job built, gated and reviewed, waiting for `approve`.
function toApprove(r: Repo, title: string | number, file: string, text: string) {
  const id = toBuild(r, title);
  specDone(r, id);
  r.commit(id, file, text);
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  passAllReviews(r, id);
  return id;
}

// Another job merges first: a commit lands on main in the main checkout. Returns its sha.
function onMain(r: Repo, file: string, text: string) {
  writeFileSync(join(r.root, file), text);
  r.g('add', '-A');
  r.g('commit', '-q', '-m', `main: ${file}`);
  return r.g('rev-parse', 'HEAD').trim();
}

/** A job's worktree folder; it fails the test for a job with none (a finished job adopted from another instance). */
function worktreeOf(s: Job): string {
  assert.ok(typeof s.worktree === 'string', `job ${s.id} has no worktree`);
  return s.worktree;
}

const jobText = (r: Repo, id: string, name: string) => readFileSync(join(r.root, 'factory', 'jobs', id, name), 'utf8');
const branchHead = (r: Repo, id: string) => r.g('rev-parse', r.state(id).branch).trim();
const gatedLines = (text: string) => text.split('\n').filter((line) => line.startsWith('Gated commit:'));
const worktreeHead = (r: Repo, id: string) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktreeOf(r.state(id)), encoding: 'utf8' }).trim();
const parents = (r: Repo, sha: string) => r.g('rev-list', '--parents', '-n', '1', sha).trim().split(' ').slice(1);

// Round 1 was reviewed, then main changed the same file: the base check sends the job back to build for
// round 2, and the builder starts by merging main, which leaves the conflict markers in the worktree.
function reopenOnConflict(r: Repo, file: string, jobText1: string, mainText: string) {
  const id = toApprove(r, `Write ${file}`, file, jobText1);
  const reviewedHead = present(r.state(id).lastGate).head;
  const tip = onMain(r, file, mainText);
  assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
  spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(r.state(id)) });
  return { id, reviewedHead, tip };
}

test('happy path: a low-risk local job is built, gated, reviewed and auto-merged', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add hello file');
    assert.match(id, /^L1-add-hello-file$/);
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa']);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'build', 'a chore skips the design stage and the spec check');
    assert.equal(r.state(id).learn ?? null, null);

    r.commit(id, 'hello.txt', 'hello\n');
    const gate = r.job('gate', id);
    assert.match(gate.out, /Gate PASSED/);
    assert.equal(r.state(id).stage, 'review');
    const lastGate = present(r.state(id).lastGate);
    assert.match(lastGate.base, /^[0-9a-f]{40}$/);
    assert.equal(lastGate.head, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktreeOf(r.state(id)), encoding: 'utf8' }).trim());
    assert.equal(lastGate.base, r.g('rev-parse', 'main').trim());
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md'), 'utf8'), new RegExp(`^# Gate, round 1: PASS\\n\\nChecked against main at ${lastGate.base.slice(0, 7)}\\.`));
    assert.match(jobText(r, id, 'gate-1.md'), /\| AC1 \| by-hand \| by hand: the test reads the committed file back\. \|/);
    assert.match(lastGate.head, /^[0-9a-f]{40}$/);
    assert.deepEqual(gatedLines(jobText(r, id, 'gate-1.md')), [`Gated commit: ${lastGate.head}.`]);
    assert.match(jobText(r, id, 'gate-1.md'), new RegExp(`main at ${lastGate.base.slice(0, 7)}\\.\\n\\nGated commit: ${lastGate.head}\\.\\n\\nDiff: `));
    assert.match(jobText(r, id, 'gate-1.md'), /\n## Checks\n\n- PASS `node check\.js` \(\d+s\)\. Exit code 0\. Test counts unavailable: the output has no node --test summary\.\n/);
    assert.deepEqual(lastGate.checks, [{ name: 'check', cmd: 'node check.js', set: 'main', pass: true, code: 0, ms: present(lastGate.checks[0]).ms, tests: null }]);
    assert.deepEqual(Object.keys(present(lastGate.checks[0])), ['name', 'cmd', 'set', 'pass', 'code', 'ms', 'tests'], 'no baselineMs, so the record is as before (#390)');
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Check timing'), 'no baselineMs, so no timing section (#390)');
    const first = { from: null, to: lastGate.head, rule: 'first-review' };
    assert.deepEqual(r.state(id).panels, { 1: { reviewers: ['code', 'qa'], rule: 'full', reason: 'a normal round', beyond: [], ranges: { code: first, qa: first } } });
    assert.match(jobText(r, id, 'gate-1.md'), /\n## Review panel\n\nRule: full\. Reviewers: code, qa\. Reason: a normal round\.\nBeyond the conflict: none\.\nRange for code: whole diff, main\.\.\.HEAD \(first-review\)\.\nRange for qa: whole diff, main\.\.\.HEAD \(first-review\)\.\n$/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('\n\n## Re-route\n\nNothing added: the diff touches no surface this job lacks.\n\n## Review panel\n'));
    assert.equal(r.state(id).reroutes, undefined);
    assert.equal(lastGate.merged, undefined, 'the base did not move, so the gate merged nothing');
    assert.doesNotMatch(jobText(r, id, 'gate-1.md'), /this job's config/, "the branch config equals main's, so its rules run once");

    passAllReviews(r, id);
    assert.equal(r.state(id).stage, 'approve');
    const done = r.job('approve', id, '--decision', 'merge', '--reason', 'clean');
    assert.match(done.out, /Merged \(factory\)/);
    const s = r.state(id);
    assert.equal(s.stage, 'merged');
    assert.equal(s.mergedBy, 'factory');
    assert.deepEqual([s.filesChanged, s.changedPaths], [1, ['hello.txt']], 'the merge records the paths it changed (#112 AC16)');
    assert.equal(s.learn, 'none', 'a job with no mistakes has nothing to learn');
    assert.deepEqual(parents(r, 'main')[1], lastGate.head, 'the merge names the pinned commit');
    assert.equal(r.g('log', '-1', '--format=%s', 'main').trim(), `Merge ${s.branch}: Add hello file`);
    assert.equal(r.g('log', '-1', '--format=%B', 'main').trim(), `Merge ${s.branch}: Add hello file\n\n* work\n\nFactory-Job: ${id}\nFactory-Stage: approve`, 'the landed commit lists the work and ends in the trailers (#105 AC20)');
    assert.deepEqual(present(attrHead(r.root, 'main')).stages, ['approve']);
    assert.equal(s.hostCheck, undefined);
    assert.equal(readFileSync(join(r.root, 'hello.txt'), 'utf8'), 'hello\n');
    assert.equal(existsSync(worktreeOf(s)), false, 'worktree is removed after merge');
    assert.deepEqual(s.history.map((h) => h.stage), ['intake', 'spec', 'build', 'gate', 'review', 'approve', 'merged']);
    assert.deepEqual(s.lastGate, lastGate, 'the base did not move, so nothing was checked again');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'base-1.md')), false);
  } finally { r.cleanup(); }
});

test('base check: the base moved and merges cleanly, so the job is re-gated and merges with no new review', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    const gated = present(r.state(id).lastGate);
    assert.match(r.job('pr-preview', id).out, new RegExp(`These ran on this exact commit \\(${gated.head.slice(0, 7)}, checked against main at ${gated.base.slice(0, 7)}\\) before any reviewer saw it\\.`));
    const tip = onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.mergedBy, s.round, s.gateFailures, s.mistakes, Object.keys(s.verdicts)], ['merged', 'factory', 1, 0, [], ['1']]);
    assert.equal(readFileSync(join(r.root, 'a.txt'), 'utf8'), 'a\n');
    assert.equal(readFileSync(join(r.root, 'b.txt'), 'utf8'), 'b\n');
    const file = jobText(r, id, 'base-1.md');
    assert.match(file, /^# Base check, round 1: PASS\n\nThe base branch moved/);
    assert.match(file, new RegExp(`Checked against main at ${tip.slice(0, 7)}\\.`));
    assert.deepEqual(gatedLines(file), [`Gated commit: ${present(s.lastGate).head}.`], 'the base check names the merged head');
    assert.deepEqual([present(s.lastGate).rechecked, present(s.lastGate).base], [true, tip]);
    assert.deepEqual([s.reroutes, s.surfaces], [undefined, ['logic']], 'the base check never re-routes');
    assert.ok(r.g('rev-list', '--parents', '-n', '1', present(s.lastGate).head).trim().split(' ').slice(1).includes(tip), 'the merged head has the main tip as a parent');
    assert.ok(s.history.some((h) => h.note === `base moved: merged ${tip.slice(0, 7)} and re-checked`));
    const preview = r.job('pr-preview', id).out;
    assert.match(preview, new RegExp(`These ran on this exact commit \\(${present(s.lastGate).head.slice(0, 7)}\\) after the factory merged main at ${tip.slice(0, 7)} into the branch`));
    assert.doesNotMatch(preview, /before any reviewer saw it/);
  } finally { r.cleanup(); }
});

test('base check: a human who approved is not asked again when the base merges cleanly', () => {
  const r = makeRepo({ approval: { auditRate: 0, autoMerge: true, escalatePaths: ['billing.txt'] } });
  try {
    const id = toApprove(r, 'Touch billing', 'billing.txt', '10\n');
    assert.equal(r.state(id).waitingFor, 'approval');
    const tip = onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.mergedBy], ['merged', 'human']);
    const notes = s.history.filter((h) => h.stage === 'needs-human').map((h) => h.note);
    assert.match(present(notes[0]), /Touches protected paths/);
    assert.deepEqual(notes.slice(1), [`base moved: merged ${tip.slice(0, 7)} and re-checked`], 'never blocked again, only the base check noted');
    assert.match(jobText(r, id, 'base-1.md'), /^# Base check, round 1: PASS/);
  } finally { r.cleanup(); }
});

test('base check: a conflict with the moved base goes back to the builder, then through gate and every review again', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Write a', 'a.txt', 'job\n');
    const gateFile = jobText(r, id, 'gate-1.md');
    const gatedHead = present(r.state(id).lastGate).head;
    const tip = onMain(r, 'a.txt', 'main\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.gateFailures, s.mistakes, s.blockedReason, s.waitingFor], ['build', 2, 0, [], null, null]);
    assert.equal(present(s.history.at(-1)).note, 'base moved: see base-1.md');
    assert.equal(branchHead(r, id), gatedHead, 'the merge was aborted');
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: worktreeOf(s), encoding: 'utf8' }), '');
    const file = jobText(r, id, 'base-1.md');
    assert.match(file, /^# Base check, round 1: FAIL/);
    assert.match(file, new RegExp(`main at ${tip.slice(0, 7)}`));
    assert.match(file, /Merge main into the branch and resolve the conflicts/);
    assert.equal(jobText(r, id, 'gate-1.md'), gateFile, 'the gate file of the reviewed round is untouched');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-2.md')), false);

    assert.deepEqual(s.reopened, { round: 2, rule: 'base-conflict', reviewedHead: gatedHead, base: tip });

    spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(s) });
    r.commit(id, 'a.txt', 'job and main\n', 'merge main and resolve');
    const gate = r.job('gate', id).out;
    assert.match(gate, /Gate PASSED/);
    assert.deepEqual([r.state(id).stage, r.state(id).verdicts['2']], ['review', {}]);
    const gated2 = present(r.state(id).lastGate).head;
    assert.deepEqual(present(r.state(id).panels)['2'], { reviewers: ['code'], rule: 'conflict-only', reason: 'only the base conflict was resolved', beyond: [], ranges: { code: { from: null, to: gated2, rule: 'merge-in-range' } } });
    assert.match(gate, /"factory-reviewer-code" \(model [^)]+, whole diff\)/, 'a merge in the range gives the whole diff');
    const gate2 = jobText(r, id, 'gate-2.md');
    assert.match(gate2, /^# Gate, round 2: PASS/);
    assert.match(gate2, /## Review panel\n\nRule: conflict-only\. Reviewers: code\. Reason: only the base conflict was resolved\.\nBeyond the conflict: none\./);
    assert.match(gate, /NEXT: delegate to these reviewer agents, in parallel if your harness can: "factory-reviewer-code" \(model [^)]+\)\. /);
    assert.doesNotMatch(gate, /factory-reviewer-qa/);

    r.jobFile(id, 'review-2-qa.md', review('pass', 'ok'));
    const qa = r.job('verdict', id, 'qa', 'pass');
    assert.equal(qa.code, 1);
    assert.match(qa.out, /"qa" is not on the round 2 review panel\. Reviewers this round: code/);
    const nobody = r.job('verdict', id, 'nobody', 'pass');
    assert.equal(nobody.code, 1);
    assert.match(nobody.out, /"nobody" is not a reviewer on this job\. Reviewers: code, qa/);
    passAllReviews(r, id);
    assert.equal(r.state(id).stage, 'approve', 'the code reviewer alone completes a conflict-only round');
    assert.match(r.job('pr-preview', id).out, /- Round 2: code pass \(conflict-only: one reviewer\)/);
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
  } finally { r.cleanup(); }
});

test('base check: base conflicts at merge count against maxBaseRounds, so three in a row go back to the builder and the fourth to a human (#190)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Write a', 'a.txt', 'job\n');
    assert.deepEqual([r.state(id).round, r.state(id).baseRounds], [1, 0], 'a new job starts with no base-conflict rounds');
    for (const n of [1, 2, 3]) {
      onMain(r, 'a.txt', `main ${n}\n`);
      assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
      const s = r.state(id);
      assert.deepEqual([s.stage, s.round, s.baseRounds, present(s.reopened).rule], ['build', n + 1, n, 'base-conflict']);
      spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(s) });
      r.commit(id, 'a.txt', `job and main ${n}\n`, `merge main and resolve, round ${n + 1}`);
      assert.match(r.job('gate', id).out, /Gate PASSED/);
      passAllReviews(r, id);
      assert.equal(r.state(id).stage, 'approve');
    }
    onMain(r, 'a.txt', 'main 4\n');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.round, s.baseRounds], ['needs-human', 'approval', 'approve', 4, 3]);
    assert.equal(s.blockedReason, 'The base branch moved and merging it into the branch conflicts, and all 3 base-conflict rounds (maxBaseRounds) are used.');
  } finally { r.cleanup(); }
});

test('base check: a resolution that also changes another file brings back the full review panel', () => {
  const r = makeRepo();
  try {
    const { id } = reopenOnConflict(r, 'a.txt', 'job\n', 'main\n');
    writeFileSync(join(worktreeOf(r.state(id)), 'c.txt'), 'unrelated\n');
    r.commit(id, 'a.txt', 'job and main\n', 'merge main and resolve');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const panels = present(r.state(id).panels);
    assert.deepEqual([present(panels['2']).rule, present(panels['2']).reviewers], ['full', ['code', 'qa']]);
    assert.ok(present(panels['2']).beyond.includes('c.txt'));
    assert.match(jobText(r, id, 'gate-2.md'), /Rule: full\. Reviewers: code, qa\. Reason: the resolution changes lines outside the conflict\.\nBeyond the conflict: .*c\.txt/);
    r.jobFile(id, 'review-2-code.md', review('pass', 'ok'));
    assert.match(r.job('verdict', id, 'code', 'pass').out, /Waiting on: qa/);
    r.jobFile(id, 'review-2-qa.md', review('pass', 'ok'));
    r.job('verdict', id, 'qa', 'pass');
    assert.equal(r.state(id).stage, 'approve');
  } finally { r.cleanup(); }
});

test('base check: when the reviewed head is no longer in the branch, the round gets the full panel', () => {
  const r = makeRepo();
  try {
    const { id } = reopenOnConflict(r, 'a.txt', 'job\n', 'main\n');
    const wt = worktreeOf(r.state(id));
    spawnSync('git', ['merge', '--abort'], { cwd: wt });
    execFileSync('git', ['reset', '-q', '--hard', 'main'], { cwd: wt });
    r.commit(id, 'a.txt', 'job and main\n', 'redo the work on main');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const rewritten = { from: null, to: present(r.state(id).lastGate).head, rule: 'not-ancestor' };
    assert.deepEqual(present(r.state(id).panels)['2'], { reviewers: ['code', 'qa'], rule: 'full', reason: 'the resolution could not be read', beyond: [], ranges: { code: rewritten, qa: rewritten } });
  } finally { r.cleanup(); }
});

test('base check: leading blank lines do not shift the conflict, so only edits beyond it bring back the full panel', () => {
  for (const [after, rule] of [['tail\n', 'conflict-only'], ['TAIL\n', 'full']]) {
    const r = makeRepo();
    try {
      const { id } = reopenOnConflict(r, 'p.txt', '\n\njob\ntail\n', '\n\nmain\ntail\n');
      r.commit(id, 'p.txt', `\n\njob and main\n${after}`, 'merge main and resolve');
      assert.match(r.job('gate', id).out, /Gate PASSED/);
      const panel = present(present(r.state(id).panels)['2']);
      assert.equal(panel.rule, rule, after);
      if (rule === 'full') assert.ok(panel.beyond.some((b) => b.startsWith('p.txt')), panel.beyond.join());
    } finally { r.cleanup(); }
  }
});

test('base check: a conflicted file with a non-ASCII name is matched across every git command', () => {
  const r = makeRepo();
  try {
    const { id } = reopenOnConflict(r, 'ä.txt', 'job\n', 'main\n');
    r.commit(id, 'ä.txt', 'job and main\n', 'merge main and resolve');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(present(r.state(id).panels)['2']).rule, 'conflict-only', present(present(r.state(id).panels)['2']).reason);
  } finally { r.cleanup(); }
});

test('base check: a file the base deleted and the job changed is all conflict, because git reports it as modify/delete', () => {
  const r = makeRepo();
  try {
    onMain(r, 'm.txt', 'one\n');
    const id = toApprove(r, 'Change m', 'm.txt', 'job\n');
    r.g('rm', '-q', 'm.txt');
    r.g('commit', '-q', '-m', 'main: drop m.txt');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
    spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(r.state(id)) });
    r.commit(id, 'm.txt', 'job, kept\n', 'merge main and keep m.txt');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(present(r.state(id).panels)['2']).rule, 'conflict-only', present(present(r.state(id).panels)['2']).reason);
  } finally { r.cleanup(); }
});

test('base check: a clean merge that fails the gate goes back to the builder with the merge commit kept', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    writeFileSync(join(r.root, 'check.js'), 'const fs = require("fs");\nif (fs.existsSync("a.txt") && fs.existsSync("b.txt")) { console.error("a and b clash"); process.exit(1); }\n');
    const tip = onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.gateFailures, s.mistakes], ['build', 2, 0, []]);
    const file = jobText(r, id, 'base-1.md');
    assert.match(file, /^# Base check, round 1: FAIL/);
    assert.match(file, /Check `node check\.js` failed/);
    assert.match(file, /a and b clash/);
    assert.ok(r.g('rev-list', '--parents', '-n', '1', branchHead(r, id)).trim().split(' ').slice(1).includes(tip));
    assert.equal(existsSync(join(r.root, 'a.txt')), false, 'nothing merged into main');

    assert.equal(present(s.reopened).rule, 'base-checks');
    r.commit(id, 'check.js', 'process.exit(0);\n', 'fix the clash');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const panel = present(present(r.state(id).panels)['2']);
    assert.deepEqual([panel.rule, panel.beyond], ['full', ['check.js']], 'a fix is beyond the conflict');
  } finally { r.cleanup(); }
});

test('base check: a log that cannot be written blocks the merge with a message that names no local path', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    writeFileSync(join(r.root, 'check.js'), 'const fs = require("fs");\nif (fs.existsSync("a.txt") && fs.existsSync("b.txt")) { console.error("a and b clash"); process.exit(1); }\n');
    onMain(r, 'b.txt', 'b\n');
    mkdirSync(join(r.root, 'factory', 'jobs', id, 'base-1-main-check.log'));
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merge failed\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.match(present(s.blockedReason), /^Merge failed: Could not write base-1-main-check\.log in the job folder \([A-Z]+\)\.$/);
    assert.ok(!present(s.blockedReason).includes(r.root));
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'base-1.md')), false);
    assert.equal(existsSync(join(r.root, 'a.txt')), false, 'nothing merged into main');
  } finally { r.cleanup(); }
});

test('gate: a base that moved cleanly is merged first, and the base check does not merge it again', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add a');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const built = branchHead(r, id);
    const tip = onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const lastGate = present(r.state(id).lastGate);
    assert.deepEqual(parents(r, lastGate.head), [built, tip]);
    assert.deepEqual([lastGate.merged, lastGate.base], [{ base: tip, commit: lastGate.head }, tip]);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.startsWith(`# Gate, round 1: PASS\n\nThe base moved: the factory merged main at ${tip.slice(0, 7)} into the branch before the gate.`), gate);
    assert.match(gate, /Diff: 1 files, \+1 -0\./, 'the budget counts only the job\'s own lines');
    assert.match(r.job('pr-preview', id).out, new RegExp(`These ran on this exact commit \\(${lastGate.head.slice(0, 7)}\\), after the factory merged main at ${tip.slice(0, 7)} into the branch, before any reviewer saw it\\.`));

    passAllReviews(r, id);
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const s = r.state(id);
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'base-1.md')), false);
    assert.deepEqual(s.lastGate, lastGate);
    assert.ok(!s.history.some((h) => /re-checked/.test(h.note || '')));
  } finally { r.cleanup(); }
});

test('gate: a base that conflicts is not merged, and the job goes back to the builder with no mistake recorded', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Write a');
    specDone(r, id);
    r.commit(id, 'a.txt', 'job\n');
    const built = branchHead(r, id);
    const tip = onMain(r, 'a.txt', 'main\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.gateFailures, s.mistakes], ['build', 1, 1, []]);
    assert.equal(branchHead(r, id), built);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: worktreeOf(s), encoding: 'utf8' }), '');
    const gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /^# Gate, round 1: FAIL/);
    assert.match(gate, new RegExp(`main at ${tip.slice(0, 7)}`));
    assert.match(gate, /## Must fix\n\n- Merge main into the branch and resolve the conflicts: `a\.txt`/);
    assert.deepEqual([present(s.lastGate).conflict, present(s.lastGate).base], [true, tip]);
    assert.equal(present(s.history.at(-1)).note, 'gate failed (1): the base conflicts');

    spawnSync('git', ['merge', 'main'], { cwd: worktreeOf(s) });
    r.commit(id, 'a.txt', 'job and main\n', 'merge main and resolve');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(r.state(id).lastGate).merged, undefined, 'the builder merged it, so the gate did not');
  } finally { r.cleanup(); }
});

test('gate: a base conflict counts toward the gate failure brake', () => {
  const r = makeRepo({ maxGateFailures: 0 });
  try {
    const id = toBuild(r, 'Write a');
    specDone(r, id);
    r.commit(id, 'a.txt', 'job\n');
    onMain(r, 'a.txt', 'main\n');
    assert.match(r.job('gate', id).out, /Gate FAILED too many times/);
    const s = r.state(id);
    assert.equal(s.stage, 'needs-human');
    assert.match(present(s.blockedReason), /failed 1 times\. See gate-1\.md\./);
  } finally { r.cleanup(); }
});

// Job 191: two jobs each add a name to the same core.mts import list, and main takes the other one first.
const APP = (names: string[], last = 'export const x = alpha;', prefix = '') => `${prefix}import {\n${names.map((n) => `  ${n},\n`).join('')}} from './lib/core.mts';\n\nexport const x = ${last};\n`;
const RESOLVED_APP = APP(['alpha', 'beta', 'charlie', 'delta'], 'alpha');
const RESOLVED_LINE = '- `app.mjs`, lines 3-8 (core-import-list, the import at line 1): the branch added `beta`; the base added `charlie`; resolved to `beta`, `charlie`.';
const MUST_MERGE = '- Merge main into the branch and resolve the conflicts: `app.mjs`. Then commit, so the gate checks the merged result.';
const porcelain = (wt: string) => execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' });
function importConflict(r: Repo, { job = 'alpha', main = 'alpha', prefix = '' } = {}) {
  onMain(r, 'app.mjs', APP(['alpha', 'delta'], 'alpha', prefix));
  const id = toBuild(r, 'Add beta');
  specDone(r, id);
  r.commit(id, 'app.mjs', APP(['alpha', 'beta', 'delta'], job, prefix));
  const built = branchHead(r, id);
  const tip = onMain(r, 'app.mjs', APP(['alpha', 'charlie', 'delta'], main, prefix));
  return { id, built, tip };
}

test('gate: a base conflict only inside a core.mts import list is resolved by the gate, which then runs every check', () => {
  const r = makeRepo();
  try {
    const { id, built, tip } = importConflict(r);
    assert.match(r.job('gate', id).out, /Gate PASSED\. Resolved base conflicts in 1 import list\(s\) itself\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.gateFailures, s.gateSignatures, s.mistakes], ['review', 1, 0, [], []]);
    assert.deepEqual(s.history.slice(-2).map((h) => h.stage), ['gate', 'review']);
    assert.equal(readFileSync(join(worktreeOf(s), 'app.mjs'), 'utf8'), RESOLVED_APP);
    assert.equal(porcelain(worktreeOf(s)), '');
    const head = worktreeHead(r, id);
    assert.deepEqual(parents(r, head), [built, tip]);
    assert.equal(r.g('log', '-1', '--format=%s', head).trim(), `Merge main into ${s.branch}`);
    assert.deepEqual([present(attrHead(r.root, head)).jobs, present(attrHead(r.root, head)).stages], [[id], ['gate']], 'the resolved merge carries the trailers (#105 AC16)');
    assert.deepEqual(present(s.lastGate).merged, { base: tip, commit: head, resolved: [{ path: 'app.mjs', kind: 'core-import-list', blocks: [{ start: 3, end: 8, resolved: ['beta', 'charlie'] }] }] });
    assert.deepEqual(present(s.lastGate).checks.map((c) => c.pass), [true]);
    const gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /^# Gate, round 1: PASS/);
    assert.ok(gate.includes('Its conflicts lay only in lists the factory resolves itself, so the gate resolved them; they are listed under "Base conflicts the gate resolved".'));
    assert.ok(gate.includes(`## Base conflicts the gate resolved\n\n${RESOLVED_LINE}`));
  } finally { r.cleanup(); }
});

test('gate: an import-list conflict in a checkout with CR LF endings is resolved, and committed with LF', () => {
  const r = makeRepo();
  try {
    r.g('config', 'core.autocrlf', 'true');
    const { id } = importConflict(r);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const wt = worktreeOf(r.state(id));
    assert.equal(execFileSync('git', ['show', 'HEAD:app.mjs'], { cwd: wt, encoding: 'utf8' }), RESOLVED_APP);
    assert.equal(readFileSync(join(wt, 'app.mjs'), 'utf8'), RESOLVED_APP.replace(/\n/g, '\r\n'));
    assert.equal(porcelain(wt), '');
  } finally { r.cleanup(); }
});

test('gate: a base conflict in code as well as in the import list goes back to the builder, saying why the gate did not resolve it', () => {
  const r = makeRepo();
  try {
    const { id, built } = importConflict(r, { job: 'beta', main: 'charlie' });
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.gateFailures, s.mistakes], ['build', 1, 1, []]);
    assert.equal(branchHead(r, id), built);
    assert.equal(porcelain(worktreeOf(s)), '');
    assert.equal(present(s.history.at(-1)).note, 'gate failed (1): the base conflicts');
    assert.deepEqual([present(s.lastGate).conflict, present(s.lastGate).merged], [true, undefined]);
    assert.ok(jobText(r, id, 'gate-1.md').includes(`${MUST_MERGE}\n\nThe gate did not resolve it itself: \`app.mjs\` (the conflict blocks do not lie in one import statement).`));
  } finally { r.cleanup(); }
});

test('gate: a failure while committing the resolved merge undoes it and goes back to the builder', () => {
  const r = makeRepo();
  try {
    const { id, built } = importConflict(r);
    const hooks = join(r.root, '.factory', 'test-hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    r.g('config', 'core.hooksPath', hooks);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.gateFailures], ['build', 1]);
    assert.equal(branchHead(r, id), built);
    assert.equal(porcelain(worktreeOf(s)), '');
    assert.notEqual(spawnSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { cwd: worktreeOf(s) }).status, 0);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- Merge main into the branch and resolve the conflicts: `app.mjs`.'));
    assert.ok(gate.includes('The gate did not resolve it itself: git commit failed.'));
  } finally { r.cleanup(); }
});

test('gate: checks that fail after the gate resolved the base conflict are an ordinary gate failure on the merged head', () => {
  const r = makeRepo();
  try {
    const { id, built } = importConflict(r);
    const tip = onMain(r, 'BROKEN', 'x\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.gateFailures], ['build', 1]);
    assert.deepEqual(parents(r, worktreeHead(r, id)), [built, tip]);
    const gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /^# Gate, round 1: FAIL/);
    assert.ok(gate.includes('## Base conflicts the gate resolved'));
    assert.equal(present(present(present(s.lastGate).merged).resolved?.[0]).path, 'app.mjs');
    assert.deepEqual(present(s.mistakes).map((m) => [m.stage, m.kind]), [['build', 'gate-failure']]);
  } finally { r.cleanup(); }
});

test('gate: a base conflict the gate cannot resolve names the reason it refused each file', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Write a');
    specDone(r, id);
    r.commit(id, 'a.txt', 'job\n');
    onMain(r, 'a.txt', 'main\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('The gate did not resolve it itself: `a.txt` (git did not record all three stages of this file).'));
  } finally { r.cleanup(); }
});

test('gate: a byte-order mark at the start of a file with an import-list conflict is kept', () => {
  const r = makeRepo();
  try {
    const prefix = `${String.fromCharCode(0xfeff)}// app\n`;
    const { id } = importConflict(r, { prefix });
    assert.match(r.job('gate', id).out, /Gate PASSED\. Resolved base conflicts in 1 import list\(s\) itself\./);
    const s = r.state(id);
    const bytes = readFileSync(join(worktreeOf(s), 'app.mjs'));
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.equal(bytes.toString('utf8'), prefix + RESOLVED_APP);
    assert.deepEqual(present(present(present(s.lastGate).merged).resolved?.[0]).blocks, [{ start: 4, end: 9, resolved: ['beta', 'charlie'] }]);
  } finally { r.cleanup(); }
});

// Job 193: a throwaway repository with the bench markers and a fake bench that keeps the real one's contract: it
// parses the committed scorecard.json first, writes both outputs, and writes a stray file or fails on demand.
const FAKE_BENCH = `import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
JSON.parse(readFileSync(join(root, 'bench', 'scorecard.json'), 'utf8'));
const names = readdirSync(join(root, 'bench', 'cases')).sort();
const line = \`Planted problems detected: \${names.length} of \${names.length + 1}; false positives: 0 of 2; replay findings: 0\`;
writeFileSync(join(root, 'bench', 'SCORECARD.md'), \`# Factory scorecard\\n\\n\${line}\\n\\n\${names.map((x) => \`- \${x}\`).join('\\n')}\\n\`);
writeFileSync(join(root, 'bench', 'scorecard.json'), \`{\\n  "cases": \${JSON.stringify(names)},\\n  "replay": { "findings": 0 }\\n}\\n\`);
if (existsSync(join(root, 'bench', 'stray'))) writeFileSync(join(root, 'stray.txt'), 'stray\\n');
if (existsSync(join(root, 'bench', 'fail'))) { console.log('Planted problems detected is 1, below the floor of 9'); process.exit(1); }
`;
const HL = (d: number, p: number) => `Planted problems detected: ${d} of ${p}; false positives: 0 of 2; replay findings: 0`;
const fakeRun = (names: string[], n = names.length) => ({
  markdown: `# Factory scorecard\n\n${HL(n, n + 1)}\n\n${names.map((x) => `- ${x}`).join('\n')}\n`,
  json: `{\n  "cases": ${JSON.stringify(names)},\n  "replay": { "findings": 0 }\n}\n`,
  scorecard: { detection: { detected: n, planted: n + 1 }, falsePositives: { fired: 0, clean: 2 }, replay: { findings: 0 } },
});
const benchOutputs = (names: string[]) => ({ 'bench/SCORECARD.md': fakeRun(names).markdown, 'bench/scorecard.json': fakeRun(names).json, 'README.md': `# demo\n\n${HL(names.length, names.length + 1)}\n\nmore\n` });
const cases = (...names: string[]) => Object.fromEntries(names.map((n) => [`bench/cases/${n}`, `// ${n}\n`]));
const put = (dir: string, files: Record<string, string>) => Object.entries(files).forEach(([path, text]) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
});
const commitAll = (r: Repo, message: string) => { r.g('add', '-A'); r.g('commit', '-q', '-m', message); };
// Main gets the bench (without install.mjs when `markers` is false); the job commits `job`, then main commits `main`.
function benchConflict(r: Repo, { job, main, markers = true }: { job: Record<string, string>; main: Record<string, string>; markers?: boolean }) {
  const stubs = { 'bench/bench.mts': '// stub\n', 'bench/adapter/index.mts': '// stub\n', 'bench/floor.json': '{}\n', 'bench/run.mts': FAKE_BENCH };
  put(r.root, { ...(markers ? { 'install.mjs': '// stub\n' } : {}), ...stubs, ...cases('a.mjs'), ...benchOutputs(['a.mjs']) });
  commitAll(r, 'bench');
  const id = toBuild(r, 'Add bench cases');
  specDone(r, id);
  const [head, ...rest] = Object.entries(job);
  const [first, text] = present(head, 'the first file the job commits');
  put(worktreeOf(r.state(id)), Object.fromEntries(rest));
  r.commit(id, first, text);
  const built = branchHead(r, id);
  put(r.root, main);
  commitAll(r, 'main: bench cases');
  return { id, built, tip: r.g('rev-parse', 'HEAD').trim() };
}
const BENCH_INTRO = 'Its conflicts lay only in lists and generated files the factory resolves itself, so the gate resolved them, regenerating the bench files with `node bench/run.mts` on the merged code; they are listed under "Base conflicts the gate resolved".';
const REGENERATED = (path: string, how = 'conflicted') => `- \`${path}\` (bench-scorecard): ${how}; regenerated by \`node bench/run.mts\` on the merged code.`;
const SCJ_ONLY = (flag: string) => ({ job: { ...cases('b.mjs'), [`bench/${flag}`]: '', 'bench/scorecard.json': fakeRun(['a.mjs', 'b.mjs']).json }, main: { ...cases('d.mjs'), ...benchOutputs(['a.mjs', 'd.mjs']) } });

test('gate: conflicts only in the bench scorecard and the README headline are regenerated by the gate, which then runs every check (#193)', () => {
  const r = makeRepo();
  try {
    const { id, built, tip } = benchConflict(r, { job: { ...cases('b.mjs', 'c.mjs'), ...benchOutputs(['a.mjs', 'b.mjs', 'c.mjs']) }, main: { ...cases('d.mjs'), ...benchOutputs(['a.mjs', 'd.mjs']) } });
    assert.match(r.job('gate', id).out, /Gate PASSED\. Resolved base conflicts itself: regenerated README\.md, bench\/SCORECARD\.md, bench\/scorecard\.json\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.gateFailures, s.mistakes], ['review', 0, []]);
    assert.deepEqual(parents(r, worktreeHead(r, id)), [built, tip]);
    assert.equal(porcelain(worktreeOf(s)), '');
    assert.equal(readFileSync(join(worktreeOf(s), 'README.md'), 'utf8'), `# demo\n\n${HL(4, 5)}\n\nmore\n`);
    assert.deepEqual(untyped(staleProblems, readCommitted(worktreeOf(s)), fakeRun(['a.mjs', 'b.mjs', 'c.mjs', 'd.mjs'])), []);
    assert.deepEqual(present(present(s.lastGate).merged).resolved, [
      { path: 'README.md', kind: 'readme-headline', blocks: [{ start: 3, end: 9 }], rewritten: [], headline: HL(4, 5) },
      { path: 'bench/SCORECARD.md', kind: 'bench-scorecard', regenerated: true, conflicted: true },
      { path: 'bench/scorecard.json', kind: 'bench-scorecard', regenerated: true, conflicted: true },
    ]);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes(`main at ${tip.slice(0, 7)} into the branch before the gate.\n\n${BENCH_INTRO}`));
    const headline = `- \`README.md\`, lines 3-9 (readme-headline): the branch had \`${HL(3, 4)}\`; the base had \`${HL(2, 3)}\`; replaced with the regenerated headline \`${HL(4, 5)}\`.`;
    assert.ok(gate.includes(`## Base conflicts the gate resolved\n\n${headline}\n${REGENERATED('bench/SCORECARD.md')}\n${REGENERATED('bench/scorecard.json')}`));
  } finally { r.cleanup(); }
});

test('gate: a README headline that merged cleanly but went stale is rewritten with the regenerated one (#193)', () => {
  const r = makeRepo();
  try {
    const { id } = benchConflict(r, { job: { ...cases('b.mjs'), ...benchOutputs(['a.mjs', 'b.mjs']) }, main: { ...cases('d.mjs'), ...benchOutputs(['a.mjs', 'd.mjs']) } });
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const s = r.state(id);
    assert.equal(readFileSync(join(worktreeOf(s), 'README.md'), 'utf8').split('\n')[2], HL(3, 4));
    assert.deepEqual(untyped(staleProblems, readCommitted(worktreeOf(s)), fakeRun(['a.mjs', 'b.mjs', 'd.mjs'])), []);
    assert.deepEqual(present(present(present(s.lastGate).merged).resolved).at(-1), { path: 'README.md', kind: 'readme-headline', blocks: [], rewritten: [3], headline: HL(3, 4) });
    assert.ok(jobText(r, id, 'gate-1.md').includes(`- \`README.md\`, line 3 (readme-headline): did not conflict; the stale headline \`${HL(2, 3)}\` was replaced with the regenerated headline \`${HL(3, 4)}\`.`));
  } finally { r.cleanup(); }
});

test('gate: a bench run that fails undoes the merge, restoring the file it rewrote, and goes back to the builder (#193)', () => {
  const r = makeRepo();
  try {
    const { id, built } = benchConflict(r, SCJ_ONLY('fail'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.gateFailures, s.mistakes], ['build', 1, []]);
    assert.equal(branchHead(r, id), built);
    assert.notEqual(spawnSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { cwd: worktreeOf(s) }).status, 0);
    assert.equal(porcelain(worktreeOf(s)), '');
    assert.ok(jobText(r, id, 'gate-1.md').includes('- Merge main into the branch and resolve the conflicts: `bench/scorecard.json`. Then commit, so the gate checks the merged result.\n\nThe gate did not resolve it itself: regenerating the bench failed (exit 1): Planted problems detected is 1, below the floor of 9.'));
  } finally { r.cleanup(); }
});

test('gate: a bench run that writes a file it does not generate is undone, and the stray file stops the job for a human (#193)', () => {
  const r = makeRepo();
  try {
    const { id, built } = benchConflict(r, SCJ_ONLY('stray'));
    r.job('gate', id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.prevStage, s.gateFailures], ['needs-human', 'gate', 0]);
    assert.match(present(s.blockedReason), /^Merging main at the gate failed, and aborting it left the worktree dirty:\n[^]*\?\? stray\.txt/);
    assert.ok(existsSync(join(worktreeOf(s), 'stray.txt')));
    assert.equal(branchHead(r, id), built);
  } finally { r.cleanup(); }
});

test('gate: in a project without every bench marker the bench files are not resolved and the bench never runs (#193)', () => {
  const r = makeRepo();
  try {
    const job = { ...cases('b.mjs', 'c.mjs'), 'bench/stray': '', ...benchOutputs(['a.mjs', 'b.mjs', 'c.mjs']) };
    const { id } = benchConflict(r, { markers: false, job, main: { ...cases('d.mjs'), ...benchOutputs(['a.mjs', 'd.mjs']) } });
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.equal(s.stage, 'build');
    assert.equal(existsSync(join(worktreeOf(s), 'stray.txt')), false);
    assert.equal(porcelain(worktreeOf(s)), '');
    const refused = ['README.md', 'bench/SCORECARD.md', 'bench/scorecard.json'].map((p) => `\`${p}\` (no conflict kind the gate resolves applies to this path)`).join('; ');
    assert.ok(jobText(r, id, 'gate-1.md').includes(`The gate did not resolve it itself: ${refused}.`));
  } finally { r.cleanup(); }
});

test('gate: a dirty worktree, or a branch with nothing built, is never merged into', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Nothing yet');
    specDone(r, id);
    onMain(r, 'b.txt', 'b\n');
    const empty = branchHead(r, id);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(jobText(r, id, 'gate-1.md'), /No commits/);
    assert.equal(branchHead(r, id), empty);

    r.commit(id, 'a.txt', 'a\n');
    const built = branchHead(r, id);
    writeFileSync(join(worktreeOf(r.state(id)), 'stray.txt'), 'left behind\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(jobText(r, id, 'gate-1.md'), /Uncommitted changes/);
    assert.equal(branchHead(r, id), built);
    assert.equal(present(r.state(id).lastGate).merged, undefined);
  } finally { r.cleanup(); }
});

// The host, played by a Node script job.mjs runs in place of gh (FACTORY_GH): it logs every call and stdin body,
// answers `pr view` from a state file over the bare origin's branch tip, and merges, queues or refuses as the state says.
// `issue view` answers issue 7 unless `issue` overrides its fields; `issue create` files issues numbered from 101, and refuses once `create.failAfter` of them were filed; `issue edit` fails with `edit.code`.
// `repo view` names `defaultBranch` as the default branch when the state has that key, and prints nothing otherwise.
function hostStub() {
  const fs = require('fs');
  const { FACTORY_GH_STATE: file, FACTORY_GH_ORIGIN: origin } = process.env;
  const args = process.argv.slice(2);
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const body = args.includes('--body-file') || args.includes('--notes-file') ? fs.readFileSync(0, 'utf8') : '';
  fs.appendFileSync(`${file}.log`, `${args.join(' ')}\n${body}${body && !body.endsWith('\n') ? '\n' : ''}`);
  const tip = require('child_process').execFileSync('git', ['for-each-ref', '--format=%(objectname)', 'refs/heads/factory/'], { cwd: origin, encoding: 'utf8' }).trim();
  const call = args.slice(0, 2).join(' ');
  if (call === 'issue view') console.log(JSON.stringify({ number: 7, title: 'Add a', body: '', url: 'https://example.invalid/o/r/issues/7', ...st.issue }));
  if (call === 'issue list') console.log(JSON.stringify(st.issues ?? []));
  if (call === 'repo view' && Object.hasOwn(st, 'defaultBranch')) console.log(JSON.stringify({ defaultBranchRef: { name: st.defaultBranch } }));
  if (call === 'issue create') {
    const created = st.created ?? 100;
    if (st.create?.failAfter !== undefined && created - 100 >= st.create.failAfter) { process.stderr.write('refused'); process.exit(1); }
    fs.writeFileSync(file, JSON.stringify({ ...st, created: created + 1 }));
    console.log(`https://example.invalid/o/r/issues/${created + 1}`);
  }
  if (call === 'issue edit' && st.edit?.code) { process.stderr.write('edit refused'); process.exit(st.edit.code); }
  if (call === 'pr create') console.log('https://example.invalid/o/r/pull/7');
  // `views` answers the next reads in turn, each over the same default as `view`; `checks` acts once on `pr checks`.
  if (call === 'pr view' && st.views?.length) fs.writeFileSync(file, JSON.stringify({ ...st, views: st.views.slice(1) }));
  if (call === 'pr view') console.log(JSON.stringify({ state: 'OPEN', headRefOid: tip, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', ...(st.views?.length ? st.views[0] : st.view) }));
  if (call === 'pr checks') {
    if (st.checks?.write) fs.writeFileSync(st.checks.write.file, st.checks.write.text);
    if (st.checks?.view !== undefined) fs.writeFileSync(file, JSON.stringify({ ...st, view: st.checks.view, checks: undefined }));
    if (st.checks?.hangMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, st.checks.hangMs);
  }
  if (call !== 'pr merge') return;
  if (st.merge?.code) { process.stderr.write(st.merge.stderr || 'refused'); process.exit(st.merge.code); }
  if (!st.merge?.queue) fs.writeFileSync(file, JSON.stringify({ ...st, view: { ...st.view, state: 'MERGED', headRefOid: tip } }));
}

/** The stub host behind a repository: its bare origin, the call that sets its state, its log, and a job branch's tip there. */
interface Host {
  origin: string;
  host: (state?: Rec) => void;
  log: () => string;
  tip: (id: string) => string | undefined;
}

/** Puts a bare origin and the stub host behind the repository: jobs created from issue 7 get a pull request. */
function makeHost(r: Repo): Host {
  const origin = mkdtempSync(join(tmpdir(), 'factory-origin-'));
  const file = join(origin, 'host.json');
  execFileSync('git', ['init', '-q', '--bare', origin]);
  r.g('remote', 'add', 'origin', origin);
  r.g('push', '-q', 'origin', 'main');
  writeFileSync(join(origin, 'gh.cjs'), `(${hostStub})();\n`);
  writeFileSync(`${file}.log`, '');
  delete r.env.FACTORY_NO_GH;
  Object.assign(r.env, { FACTORY_GH: join(origin, 'gh.cjs'), FACTORY_GH_STATE: file, FACTORY_GH_ORIGIN: origin });
  const cleanup = r.cleanup;
  r.cleanup = () => { cleanup(); rmSync(origin, { recursive: true, force: true, maxRetries: 5 }); };
  const host = (state: Rec = {}): void => writeFileSync(file, JSON.stringify(state));
  host();
  return { origin, host, log: () => readFileSync(`${file}.log`, 'utf8'), tip: (id: string) => r.g('ls-remote', origin, r.state(id).branch).split('\t')[0] };
}

test('host: every issue comment has the local roots blanked, and local state keeps the raw text (#92)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  const forms = (p: string) => [p, p.replaceAll('\\', '/'), p.replaceAll('/', '\\')].map((f) => f.toLowerCase());
  const postedComment = (before: number) => {
    const lines = h.log().slice(before).split('\n').filter((l) => l.startsWith('issue comment 7 --body '));
    assert.equal(lines.length, 1);
    return present(lines[0]);
  };
  try {
    const id = toBuild(r, 7);
    const worktree = worktreeOf(r.state(id));
    const win = ['C:', 'Users', 'Ann'].join('\\');
    Object.assign(r.env, { HOME: win, USERPROFILE: win });
    const reason = [r.root, r.root.replaceAll('\\', '/'), r.root.replaceAll('/', '\\'), r.root.toUpperCase(), `${worktree}/a.txt`,
      `${win}\\b.txt`, `${win.replaceAll('\\', '/').toUpperCase()}/b.txt`, `${tmpdir()}/c.txt`].join(' ');
    let before = h.log().length;
    assert.equal(r.job('block', id, '--reason', reason).code, 0);
    const blocked = present(postedComment(before));
    assert.ok(blocked.includes(`**Factory** (job \`${id}\`): needs a human.`));
    assert.ok(blocked.includes('<root>'));
    for (const needle of [r.root, worktree, win, tmpdir()].flatMap(forms)) assert.ok(!blocked.toLowerCase().includes(needle), needle);
    assert.equal(r.state(id).blockedReason, reason, 'local state keeps the raw reason');
    assert.equal(present(r.state(id).history.at(-1)).note, reason);

    Object.assign(r.env, { HOME: '/home/ann', USERPROFILE: '/home/ann' });
    before = h.log().length;
    assert.equal(r.job('reject', id, '--reason', `${r.root}/z /home/ann/z`).code, 0);
    const rejected = present(postedComment(before));
    assert.ok(rejected.includes('rejected. <root>/z <root>/z'), rejected);
    for (const needle of [r.root, '/home/ann'].flatMap(forms)) assert.ok(!rejected.toLowerCase().includes(needle), needle);
  } finally { r.cleanup(); }
});

// A home folder no real machine has, built from pieces in the platform's own spelling (#218).
const PIECED_HOME = process.platform === 'win32' ? ['C:', 'Users', 'zqxfactoryuser'].join('\\') : ['', 'home', 'zqxfactoryuser'].join('/');
// Each spelling blankRoots covers for a root (as given, all `/`, all `\`), lower-cased.
const rootForms = (p: string) => [p, p.replaceAll('\\', '/'), p.replaceAll('/', '\\')].map((f) => f.toLowerCase());
const assertNoRoots = (text: string, roots: string[]) => {
  for (const needle of roots.flatMap(rootForms)) assert.ok(!text.toLowerCase().includes(needle), `${needle} in:\n${text}`);
};
// The text a stub-host log holds from the line that starts `call` to the next gh call after it.
const loggedBody = (log: string, call: string) => {
  const from = log.indexOf(`\n${call}`) + 1;
  assert.ok(from > 0, `${call} was not logged`);
  const next = log.slice(from).search(/\n(?:pr|issue|label|repo) [a-z]+ /);
  return next < 0 ? log.slice(from) : log.slice(from, from + next);
};

test('host: the pull request body is posted, edited and previewed with the local roots blanked, and pr.md keeps them (#218)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  Object.assign(r.env, { HOME: PIECED_HOME, USERPROFILE: PIECED_HOME });
  try {
    const id = toBuild(r, 7);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const worktree = worktreeOf(r.state(id));
    const roots = [r.root, worktree, PIECED_HOME];
    const notes = `Notes live in ${r.root}/notes/a.md, ${worktree}/b.md and ${PIECED_HOME}/c.md.`;
    const blanked = 'Notes live in <root>/notes/a.md, <root>/b.md and <root>/c.md.';
    const pr = PR_DESCRIPTION.replace('### Why\n', `### Why\n${notes}\n`);
    r.jobFile(id, 'pr.md', pr);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    passAllReviews(r, id);
    const created = loggedBody(h.log(), 'pr create ');
    assert.ok(created.includes(blanked), created);
    assertNoRoots(created, roots);
    assert.equal(jobText(r, id, 'pr.md'), pr, 'pr.md keeps the raw paths');

    const preview = r.job('pr-preview', id);
    assert.equal(preview.code, 0, preview.out);
    assert.ok(preview.out.includes(blanked), preview.out);
    assertNoRoots(preview.out, roots);

    onMain(r, 'b.txt', 'b\n');
    r.g('push', '-q', 'origin', 'main');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    const log = h.log();
    assert.equal(log.split('\n').filter((l) => l === 'pr edit 7 --body-file -').length, 1, log);
    const edited = loggedBody(log, 'pr edit 7 --body-file -');
    assert.ok(edited.includes(blanked), edited);
    assertNoRoots(edited, roots);
  } finally { r.cleanup(); }
});

test('host: the merge is pinned to the reviewed commit, a refusal waits, and a stale view still merges with the pin (#30, #37)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'factory/factory.config.json', JSON.stringify({ checks: [{ name: 'own', cmd: 'node check.js own' }] }));
    const pinned = present(r.state(id).lastGate).head;
    assert.deepEqual([present(r.state(id).hostCheck).when, present(r.state(id).hostCheck).next], ['approve', 'merge']);
    assert.match(h.log(), /\| `node check\.js own` \(this job's config\) \| passed \|/);
    assert.equal(r.state(id).blockedReason, 'Approval needed: Touches protected paths: factory/factory.config.json. The approver did not run: the rules already need a human. Review ' + present(r.state(id).pr).url);
    h.host({ merge: { code: 1, stderr: 'refused by a rule the view does not show' } });
    r.job('approve-human', id);
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.hostCheck).rule], ['needs-human', 'host', 'approve', 'host-refused']);
    assert.match(present(s.blockedReason), /refused by a rule the view does not show Next: Check the pull request on the host/);
    assert.equal(existsSync(worktreeOf(s)), true, 'nothing recorded as merged');
    h.host({ view: { headRefOid: 'f'.repeat(40) } });
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    s = r.state(id);
    assert.ok(h.log().includes(`pr merge 7 --squash --match-head-commit ${pinned} --body-file -\n`));
    assert.deepEqual([s.stage, existsSync(worktreeOf(s)), h.tip(id)], ['merged', false, ''], 'the worktree and the remote branch go only after MERGED');
  } finally { r.cleanup(); }
});

test('host: a commit pushed after review re-gates before the base check, and a force-push before the last verdict waits (#30)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    const { worktree: wt, branch, lastGate } = r.state(id);
    assert.ok(wt !== null && lastGate);
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'pushed after review'], { cwd: wt });
    const pushed = worktreeHead(r, id);
    for (const args of [['push', '-q', 'origin', `HEAD:${branch}`], ['reset', '-q', '--hard', lastGate.head]]) execFileSync('git', args, { cwd: wt });
    onMain(r, 'm.txt', 'm\n');
    r.g('push', '-q', 'origin', 'main');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    let s = r.state(id);
    assert.deepEqual([s.stage, s.round, present(s.reopened).rule, worktreeHead(r, id), present(s.lastGate).head], ['gate', 2, 'head-moved', pushed, lastGate.head]);
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'base-1.md')), false, 'recheckBase did not run');
    assert.doesNotMatch(h.log(), /pr merge/);
    assert.deepEqual(s.attribution, { exemptHead: pushed }, 'the adopted head is exempt (#105 AC15)');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(r.state(id).lastGate).attribution.failed, 0);
    assert.ok(jobText(r, id, 'gate-2.md').includes(`\n- \`${pushed.slice(0, 7)}\` pushed after review`), 'the person commit is listed as exempt');
    const main = r.g('rev-parse', 'main').trim();
    r.g('push', '-q', '-f', 'origin', `${r.g('commit-tree', `${main}^{tree}`, '-p', main, '-m', 'force').trim()}:refs/heads/${branch}`);
    passAllReviews(r, id);
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'review']);
    assert.match(present(s.blockedReason), /^Push refused: [\s\S]*reset or force-pushed/);
    assert.doesNotMatch(present(s.blockedReason), /could not be opened/);
    assert.match(r.job('approve-human', id).out, /nothing to approve/);
  } finally { r.cleanup(); }
});

test('host: a blocked pull request waits in host, approve-human retries, and a queued merge is recorded once it lands (#37)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ view: { mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', statusCheckRollup: [{ name: 'ci/test', status: 'COMPLETED', conclusion: 'FAILURE' }] } });
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    assert.deepEqual([present(r.state(id).hostCheck).when, present(r.state(id).hostCheck).rule], ['approve', 'host-blocked']);
    assert.match(h.log(), /reviews all passed[^\n]*The host will refuse the merge: The host blocks the merge: a required review, ci\/test\./);
    assert.match(present(r.state(id).blockedReason), /^Approval needed: The host will refuse the merge/);
    r.job('approve-human', id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'host', 'approve']);
    assert.match(present(s.blockedReason), /a required review, ci\/test\. Next: Clear what blocks it, then approve-human to retry\.$/);
    assert.match(r.job('next', id).out, /WAITING ON HUMAN \(host\): /);
    assert.doesNotMatch(h.log(), /pr merge/);
    h.host({ merge: { queue: true } });
    r.job('approve-human', id);
    assert.deepEqual([present(r.state(id).hostCheck).rule, existsSync(worktreeOf(s)), h.tip(id) !== ''], ['host-queued', true, true]);
    assert.match(present(r.state(id).blockedReason), /The host queued the merge \(state OPEN\)[\s\S]*Next: Wait for the host's merge queue, then approve-human to record it\.$/);
    h.host({ view: { state: 'MERGED' } });
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    assert.equal(present(h.log().match(/pr merge/g)).length, 1, 'a landed merge is recorded, not merged again');
    assert.deepEqual(r.state(id).history.filter((e) => e.stage === 'gate' || e.stage === 'review').length, 2, 'no stage re-ran');
  } finally { r.cleanup(); }
});
// #211: an approved merge waits in approve for the host's checks that are still running, and `merge <id>` merges it.
const RUN = { __typename: 'CheckRun', name: 'ci/test', status: 'IN_PROGRESS' };
const RUNNING = { mergeStateStatus: 'BLOCKED', statusCheckRollup: [RUN] };
const iso = (ms: number) => new Date(ms).toISOString();
const lockFile = (r: Repo, id: string) => join(r.root, 'factory', 'jobs', id, 'merge.lock');
const editJob = (r: Repo, id: string, change: (s: JobState) => void) => { const s = r.state(id); change(s); r.jobFile(id, 'job.json', `${JSON.stringify(s, null, 2)}\n`); };
const NOT_WAITING = (id: string) => `Job ${id} is not waiting for the host's checks, so there is nothing to merge.`;
// Runs a command that must refuse (exit 1) and leave job.json byte for byte as it was; returns its output.
function refuses(r: Repo, id: string, ...args: string[]) {
  const before = jobText(r, id, 'job.json');
  const out = r.job(...args);
  assert.equal(out.code, 1, out.out);
  assert.equal(jobText(r, id, 'job.json'), before, `${args[0]} left job.json as it was`);
  return out.out;
}
// The job for issue 7 approved by the factory, and waiting for one running check.
function toWait(r: Repo, h: Host) {
  h.host({ view: RUNNING });
  const id = toApprove(r, 7, 'a.txt', 'a\n');
  assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Waiting for the host's checks \(ci\/test\)\./);
  return id;
}

test('host: running checks wait in approve and merge once they pass (#211)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [] } });
    const id = toBuild(r, 7);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.match(refuses(r, id, 'merge', id), new RegExp(`Job ${id} is in "review", but this command needs: approve\\.`));
    passAllReviews(r, id);
    let s = r.state(id);
    assert.equal(present(present(s.pr).pushed).head, present(s.lastGate).head, 'the pushed head is recorded');
    assert.ok(Number.isFinite(Date.parse(present(present(s.pr).pushed).at)));
    assert.deepEqual([s.stage, s.checksWait, present(s.hostCheck).when, present(s.hostCheck).next, present(s.hostCheck).rule], ['approve', undefined, 'approve', 'pending', 'host-pending']);
    assert.match(h.log(), /reviews all passed[^\n]* The host's checks are still running; the merge will wait for them\.\n/);
    assert.doesNotMatch(h.log(), /will refuse/);
    assert.ok(refuses(r, id, 'merge', id).includes(NOT_WAITING(id)));
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.blockedReason, present(s.checksWait).by], ['approve', 'checks', 'review', null, 'factory']);
    assert.deepEqual([present(s.hostCheck).when, present(s.hostCheck).next, present(s.hostCheck).nextStep], ['merge', 'pending', `Wait: \`merge ${id}\` merges once the checks pass.`]);
    assert.match(h.log(), /the merge is approved \(by the factory\); waiting for the host's checks \(checks the host has not reported yet\), up to 30 minutes\./);
    const hint = `NEXT: node factory/bin/job.mjs merge ${id}   (the host's checks are still running: checks the host has not reported yet; each run waits up to 8 minutes, until ${iso(Date.parse(present(present(s.checksWait).since)) + 30 * 60000)} at the latest)`;
    assert.ok(out.includes(`Waiting for the host's checks (checks the host has not reported yet).\n[${id}] stage=approve round=1\n${hint}`), out);
    assert.ok(r.job('next', id).out.includes(hint));
    const approved = `Job ${id} is waiting for the host's checks, and its merge is already approved (by factory). Run: node factory/bin/job.mjs merge ${id}`;
    assert.ok(refuses(r, id, 'approve', id, '--decision', 'merge').includes(approved));
    assert.ok(refuses(r, id, 'approve', id).includes(approved));
    r.env.FACTORY_NO_GH = '1';
    assert.ok(refuses(r, id, 'merge', id).includes(`Job ${id} is waiting for the host's checks, but the host cannot be read here (GitHub is off or there is no pull request). Run merge where gh works, or reject the job.`));
    delete r.env.FACTORY_NO_GH;
    assert.equal(r.job('feedback', id, 'looks fine').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor, r.state(id).checksWait], ['approve', 'checks', s.checksWait]);
    refuses(r, id, 'gate', id);
    h.host({ view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [] }, checks: { view: {} } });
    assert.match(r.job('merge', id).out, /Merged \(factory\)/);
    const [watched, merged] = ['pr checks 7 --required --watch --fail-fast --interval 15\n', `pr merge 7 --squash --match-head-commit ${present(s.lastGate).head} --body-file -\n`].map((line) => h.log().indexOf(line));
    assert.ok(watched !== undefined && merged !== undefined && watched >= 0 && merged > watched, h.log());
    assert.deepEqual([r.state(id).stage, r.state(id).mergedBy, r.state(id).checksWait, existsSync(lockFile(r, id))], ['merged', 'factory', undefined, false]);
  } finally { r.cleanup(); }
});

test('host: a human-approved wait keeps its start, goes to a human on a red or slow check, and retries (#211)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  const entries = () => h.log().match(/the merge is approved \(by a human\)/g)?.length ?? 0;
  try {
    h.host({ view: RUNNING });
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    r.job('approve', id, '--decision', 'escalate', '--reason', 'look');
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'approval']);
    r.job('approve-human', id);
    const { since } = present(r.state(id).checksWait);
    assert.deepEqual([r.state(id).stage, r.state(id).prevStage, present(r.state(id).checksWait).by, entries()], ['approve', 'needs-human', 'human', 1]);
    h.host({ view: RUNNING, views: [{}] });
    assert.match(r.job('merge', id).out, /NEXT: node factory\/bin\/job\.mjs merge /);
    assert.deepEqual([r.state(id).waitingFor, present(r.state(id).checksWait).since, entries()], ['checks', since, 1], 'still pending: the same wait, no second comment');
    h.host({ view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci/lint', status: 'COMPLETED', conclusion: 'FAILURE' }, RUN] } });
    r.job('merge', id);
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.hostCheck).rule, s.checksWait], ['needs-human', 'host', 'approve', 'host-blocked', undefined]);
    h.host({ view: RUNNING });
    r.job('approve-human', id);
    assert.deepEqual([r.state(id).stage, present(r.state(id).checksWait).by], ['approve', 'human']);
    editJob(r, id, (j) => { present(j.checksWait).since = iso(Date.now() - 31 * 60000); });
    let before = h.log().length;
    r.job('merge', id);
    s = r.state(id);
    assert.doesNotMatch(h.log().slice(before), /pr checks/, 'a slice of 0 watches nothing');
    assert.deepEqual([s.stage, s.waitingFor, present(s.hostCheck).rule], ['needs-human', 'host', 'host-slow-checks']);
    assert.match(present(s.blockedReason), /^The host's checks are still running after \d+ minutes: ci\/test\. Next: Find out why the checks have not finished; once they pass, approve-human to retry\.$/);
    r.job('approve-human', id);
    assert.notEqual(present(r.state(id).checksWait).since, since, 'a new wait');
    editJob(r, id, (j) => { present(j.checksWait).since = iso(Date.now() - 30 * 60000 + 5000); });
    h.host({ view: RUNNING, checks: { hangMs: 60000 } });
    before = h.log().length;
    const started = Date.now();
    r.job('merge', id);
    assert.ok(Date.now() - started < 20000, `merge took ${Date.now() - started} ms`);
    assert.match(h.log().slice(before), /pr checks 7 --required --watch --fail-fast --interval 15\n/);
    assert.equal(present(r.state(id).hostCheck).rule, 'host-slow-checks');
    h.host({ view: {} });
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    assert.equal(r.state(id).mergedBy, 'human');
  } finally { r.cleanup(); }
});

test('host: a merge run whose job changed, or that finds another run, merges nothing (#211)', () => {
  const inRepo = (drive: (r: Repo, h: Host, id: string) => void) => { const r = makeRepo(); const h = makeHost(r); try { drive(r, h, toWait(r, h)); } finally { r.cleanup(); } };
  inRepo((r, h, id) => {
    for (const change of [(j: JobState) => { present(j.checksWait).since = iso(Date.now() - 60000); }, (j: JobState) => { j.stage = 'rejected'; }]) {
      const s = r.state(id);
      change(s);
      const text = `${JSON.stringify(s, null, 2)}\n`;
      h.host({ view: RUNNING, checks: { write: { file: join(r.root, 'factory', 'jobs', id, 'job.json'), text }, view: {} } });
      const before = h.log().length;
      const out = r.job('merge', id);
      assert.equal(out.code, 0, out.out);
      assert.match(out.out, /The job changed while merge was waiting; nothing was merged\./);
      assert.equal(jobText(r, id, 'job.json'), text);
      assert.doesNotMatch(h.log().slice(before), /pr merge/);
      assert.equal(existsSync(lockFile(r, id)), false);
    }
  });
  inRepo((r, h, id) => {
    const at = iso(Date.now());
    writeFileSync(lockFile(r, id), JSON.stringify({ pid: process.pid, at }));
    const [job, lock, before] = [jobText(r, id, 'job.json'), readFileSync(lockFile(r, id), 'utf8'), h.log().length];
    const out = r.jobProcess('merge', id);
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /^Another merge run is already waiting for this job's checks; nothing was done\./);
    assert.equal(out.out.trim().split('\n').at(-1), `NEXT: another merge run is already waiting for this job's checks (started ${at}). Advance other jobs; run node factory/bin/job.mjs merge ${id} again once that run has ended.`);
    assert.ok(!out.out.includes('NEXT: node factory/bin/job.mjs merge'));
    assert.deepEqual([jobText(r, id, 'job.json'), readFileSync(lockFile(r, id), 'utf8')], [job, lock]);
    assert.doesNotMatch(h.log().slice(before), /pr checks/);
    writeFileSync(lockFile(r, id), JSON.stringify({ pid: spawnSync(process.execPath, ['-e', '']).pid, at }));
    h.host({ view: RUNNING, checks: { view: {} } });
    assert.match(r.jobProcess('merge', id).out, /Merged \(factory\)/, 'a dead run leaves a stale lock');
    assert.match(h.log().slice(before), /pr checks/);
    assert.equal(existsSync(lockFile(r, id)), false);
  });
  inRepo((r, h, id) => {
    writeFileSync(lockFile(r, id), 'not json');
    h.host({ view: RUNNING, checks: { view: {} } });
    assert.match(r.job('merge', id).out, /Merged \(factory\)/);
    assert.equal(existsSync(lockFile(r, id)), false);
  });
  inRepo((r, h, id) => {
    assert.equal(r.job('block', id, '--reason', 'stop').code, 0);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.checksWait], ['needs-human', null, 'approve', undefined]);
  });
});

test('host: a refused merge whose checks are still running waits, and reject ends the wait (#211)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    // tryMerge's one read is clean, so the merge is tried; the host refuses it, and doMerge's read shows a running check.
    h.host({ view: RUNNING, views: [{}], merge: { code: 1, stderr: 'Required status check "ci/test" is in progress' } });
    const before = h.log().length;
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    assert.match(out, /Waiting for the host's checks \(ci\/test\)\./);
    const calls = h.log().slice(before).split('\n').filter((l) => l.startsWith('pr '));
    assert.deepEqual(calls.map((l) => l.split(' ').slice(0, 2).join(' ')), ['pr view', 'pr merge', 'pr view'], 'the merge was tried, refused, and read again');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.blockedReason, present(s.checksWait).by], ['approve', 'checks', 'review', null, 'factory']);
    assert.deepEqual([present(s.hostCheck).when, present(s.hostCheck).next, present(s.hostCheck).rule], ['merge', 'pending', 'host-pending']);
    assert.equal(h.log().match(/the merge is approved \(by the factory\); waiting for the host's checks/g)?.length, 1, 'one entry comment');
    assert.equal(r.job('reject', id, '--reason', 'not wanted').code, 0);
    const rejected = r.state(id);
    assert.deepEqual([rejected.stage, rejected.waitingFor, 'checksWait' in rejected], ['rejected', null, false]);
    assert.match(refuses(r, id, 'merge', id), new RegExp(`Job ${id} is in "rejected", but this command needs: approve\\.`));
  } finally { r.cleanup(); }
});

test('host: a partly present waiting state is an ordinary approve job (#211)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    const approver = /NEXT: delegate to agent "factory-approver"/;
    for (const checksWait of [undefined, null, [], { by: 'robot', since: iso(Date.now()) }]) {
      editJob(r, id, (j) => Object.assign(j, { waitingFor: 'checks', checksWait }));
      assert.match(r.job('next', id).out, approver, JSON.stringify(checksWait));
      const queue = r.job('queue');
      assert.equal(queue.code, 0, queue.out);
      assert.match(String(dig(list(dig(JSON.parse(queue.out), 'running')).find((j) => dig(j, 'id') === id), 'next')), approver);
      assert.ok(refuses(r, id, 'merge', id).includes(NOT_WAITING(id)));
    }
    editJob(r, id, (j) => Object.assign(j, { checksWait: { by: 'factory', since: iso(Date.now()) }, hostCheck: { blockers: null } }));
    assert.match(r.job('next', id).out, /NEXT: node factory\/bin\/job\.mjs merge \S+ {3}\(the host's checks are still running: checks the host has not reported yet; each run waits up to 8 minutes, until \S+ at the latest\)/);
    editJob(r, id, (j) => Object.assign(j, { checksWait: null }));
    r.job('approve', id, '--decision', 'escalate', '--reason', 'look');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, 'checksWait' in s], ['needs-human', 'approval', false]);
  } finally { r.cleanup(); }
});

test("job's own rules: the branch config's checks and slop run on top of main's, and a bad file is named (#32)", () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Own rules');
    specDone(r, id);
    r.commit(id, 'factory/factory.config.json', '{');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(jobText(r, id, 'gate-1.md'), /fail where main's pass: job-config-invalid: not valid JSON: /, 'readConfigAt never throws');
    r.commit(id, 'factory/factory.config.json', JSON.stringify({ checks: [{ name: 'own', cmd: ' ' }] }));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(jobText(r, id, 'gate-1.md'), /fail where main's pass: job-config-invalid: checks\[0\]\.cmd must be a non-blank string\.[\s\S]*\n## Checks\n\n- PASS `node check\.js`/);
    r.commit(id, 'factory/factory.config.json', JSON.stringify({ checks: [{ name: 'own', cmd: 'node -e "process.exit(3)"' }], slop: { maxDiffLines: 1, diffCeiling: 1 } }));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /- The job's own rules \(factory\/factory\.config\.json on the branch\) fail where main's pass: check `node -e "process\.exit\(3\)"` failed with exit code 3; its slop and secrets scan blocks/);
    assert.match(gate, /\n## Checks\n\n- PASS `node check\.js`[\s\S]*\n## Checks \(this job's config\)\n\n- FAIL `node -e/);
    assert.match(gate, /\n## Slop and secrets scan \(this job's config\)\n\n- BLOCKING `diff-too-large`/);
    assert.ok(gate.indexOf("## Slop and secrets scan (this job's config)") < gate.indexOf('\n## Checks\n'), 'the scan sections come before the checks');
    assert.doesNotMatch(gate, /\n## Slop and secrets scan\n/, "main's scan found nothing");
    assert.deepEqual(present(r.state(id).lastGate).checks.map((c) => c.set), ['main', 'job']);
  } finally { r.cleanup(); }
});

test('check timing: a check over twice its baselineMs, or with a bad one, is named under ## Check timing and never fails the gate (#390)', () => {
  const r = makeRepo({ checks: [{ name: 'check', cmd: 'node check.js', baselineMs: 1 }] });
  const bad = makeRepo({ checks: [{ name: 'check', cmd: 'node check.js', baselineMs: 0 }] });
  try {
    const id = toBuild(r, 'Timed');
    specDone(r, id);
    r.commit(id, 'factory/factory.config.json', JSON.stringify({ checks: [{ name: 'own', cmd: 'node -e 0', baselineMs: 9007199254740991 }] }));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(!gate.includes('## Must fix'), gate);
    assert.match(gate, /\n## Checks\n\n- PASS `node check\.js` \(\d+s\)\. Exit code 0\. Test counts unavailable: the output has no node --test summary\.\n/);
    const timing = sectionLines(gate, '## Check timing');
    assert.equal(timing?.length, 1, gate);
    assert.match(present(timing[0]), /^- `node check\.js` took \d+s, more than twice its baseline of 0s\. Not blocking\.$/);
    assert.ok(gate.indexOf("## Checks (this job's config)") < gate.indexOf('## Check timing'), 'the timing section comes after the check sections');
    const paced = present(r.state(id).lastGate).checks.map(({ cmd, baselineMs, slow }) => ({ cmd, baselineMs, slow }));
    assert.deepEqual(paced, [{ cmd: 'node check.js', baselineMs: 1, slow: true }, { cmd: 'node -e 0', baselineMs: 9007199254740991, slow: false }]);

    const other = toBuild(bad, 'Badly timed');
    specDone(bad, other);
    bad.commit(other, 'a.txt', 'a\n');
    assert.match(bad.job('gate', other).out, /Gate PASSED/);
    assert.deepEqual(sectionLines(jobText(bad, other, 'gate-1.md'), '## Check timing'), ['- `node check.js`: baseline ignored, `baselineMs` must be a whole number of milliseconds above 0.']);
    const [record] = present(bad.state(other).lastGate).checks;
    assert.deepEqual([Object.hasOwn(present(record), 'baselineMs'), Object.hasOwn(present(record), 'slow')], [false, false]);
  } finally { r.cleanup(); bad.cleanup(); }
});

test('one full run per job: the gate reuses a passing checks.mjs run of the gated commit, and runs the check itself once HEAD moves (#399)', () => {
  // The check counts its runs in a file outside the worktree, so the test sees whether the gate ran it.
  const r = makeRepo({ checks: [{ name: 'check', cmd: 'node check.js' }] });
  try {
    // Each job's check counts its runs in a file outside the worktree; checks.mjs runs it once and records the run.
    const recorded = (title: string) => {
      const id = toBuild(r, title);
      specDone(r, id);
      r.commit(id, 'a.txt', 'a\n');
      const wt = worktreeOf(r.state(id));
      const runs = join(r.root, `runs-${id}.txt`);
      writeFileSync(join(wt, 'check.js'), `require('fs').appendFileSync(${JSON.stringify(runs)}, 'x');\n`);
      execFileSync('git', ['commit', '-qam', 'count runs', '--trailer', `Factory-Job: ${id}`, '--trailer', 'Factory-Stage: build'], { cwd: wt });
      const checks = spawnSync(process.execPath, [CHECKS, wt], { cwd: r.root, encoding: 'utf8', env: commandEnv(r.root, r.env) });
      assert.equal(checks.status, 0, checks.stdout + checks.stderr);
      assert.match(checks.stdout, /Recorded for commit [0-9a-f]{12}/);
      assert.equal(readFileSync(runs, 'utf8'), 'x', 'checks.mjs ran the check once');
      return { id, runs: () => readFileSync(runs, 'utf8') };
    };

    const same = recorded('Reuse');
    assert.match(r.job('gate', same.id).out, /Gate PASSED/);
    assert.equal(same.runs(), 'x', 'the gate reused that run');
    assert.match(jobText(r, same.id, 'gate-1.md'), /\n## Checks\n\n- PASS `node check\.js` \(\d+s\)\. Exit code 0\. Reused the builder's `node factory\/bin\/checks\.mjs` run on this commit\./);
    assert.equal(present(present(r.state(same.id).lastGate).checks[0]).reused, true);

    // A commit after the run: the record names the old HEAD, so the gate runs the check itself.
    const moved = recorded('Moved');
    r.commit(moved.id, 'b.txt', 'b\n');
    assert.match(r.job('gate', moved.id).out, /Gate PASSED/);
    assert.equal(moved.runs(), 'xx', 'the gate ran the check on the new commit');
    assert.ok(!jobText(r, moved.id, 'gate-1.md').includes('Reused'));
    assert.equal(Object.hasOwn(present(present(r.state(moved.id).lastGate).checks[0]), 'reused'), false);
  } finally { r.cleanup(); }
});

// A replacement that prints a node --test summary itself: a nested `node --test` prints nothing under the test runner.
const SUMMARY_JS = (code = 0) => `console.log(['ℹ tests 1', 'ℹ pass 1', 'ℹ fail 0'].join('\\n'));\nprocess.exit(${code});\n`;
const SWAP_CONFIG = (cmd: string, name = 'check') => JSON.stringify({ checks: [{ name, cmd }] });
// The lines of a gate file section, from its heading to the next heading.
const sectionLines = (text: string, heading: string) => {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  if (start === -1) return null;
  const end = lines.findIndex((l, i) => i > start && l.startsWith('#'));
  return lines.slice(start + 1, end === -1 ? undefined : end).filter(Boolean);
};
const SKIPPED_CHECK = "- SKIPPED `node check.js` (main's check \"check\"): this job's config replaced it with `node summary.js`, which";

test("check swap: a failing replacement fails the gate, and a proven one stands in for main's check (#226, AC4, AC5, AC14)", () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Swap');
    specDone(r, id);
    r.commit(id, 'BROKEN', 'x\n');
    r.commit(id, 'summary.js', SUMMARY_JS(3));
    r.commit(id, 'factory/factory.config.json', SWAP_CONFIG('node summary.js'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    let gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /- The job's own rules \(factory\/factory\.config\.json on the branch\) fail where main's pass: check `node summary\.js` failed with exit code 3\./);
    assert.deepEqual(present(r.state(id).lastGate).checks.map((c) => c.cmd), ['node summary.js'], "main's check did not run");
    assert.equal(present(present(r.state(id).lastGate).skipped[0]).rule, 'replaced-failed');
    assert.ok(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-1-job-check.log')));
    const output = gate.indexOf('### Output of `node summary.js`');
    assert.ok(gate.indexOf('\n## Checks\n') < output && output < gate.indexOf("## Checks replaced by this job's config"), 'the output follows the check it belongs to');
    assert.deepEqual(sectionLines(gate, "## Checks replaced by this job's config"), [`${SKIPPED_CHECK} failed with exit code 3; the gate fails on that, so main's check did not run.`]);

    r.commit(id, 'summary.js', SUMMARY_JS(0));
    r.jobFile(id, 'build-1.md', `${BUILD_NOTE}\n${PROBES_BEYOND}`); // the diff still touches factory/
    assert.match(r.job('gate', id).out, /Gate PASSED/, "main's node check.js would have failed on BROKEN");
    const last = present(r.state(id).lastGate);
    assert.deepEqual(last.checks.map(({ cmd, set, pass }) => ({ cmd, set, pass })), [{ cmd: 'node summary.js', set: 'job', pass: true }]);
    assert.deepEqual(last.skipped, [{ name: 'check', cmd: 'node check.js', set: 'main', rule: 'replaced-proven', replacedBy: 'node summary.js' }]);
    assert.equal(last.none, false);
    gate = jobText(r, id, 'gate-1.md');
    const listed = present(sectionLines(gate, '## Checks'));
    assert.equal(listed.length, 1);
    assert.ok(present(listed[0]).startsWith('- PASS `node summary.js` ') && present(listed[0]).endsWith('Tests: 1 run, 1 passed, 0 failed.'), listed[0]);
    assert.deepEqual(sectionLines(gate, "## Checks replaced by this job's config"), [`${SKIPPED_CHECK} passed a full node --test run (1 run, 1 passed), so main's check did not run.`]);
    assert.ok(!gate.includes("## Checks (this job's config)"));
    assert.ok(!gate.includes('no checks are configured'));
    const preview = r.job('pr-preview', id).out;
    assert.ok(preview.includes("| `node summary.js` (this job's config) | passed |"), preview);
    assert.ok(preview.includes('| `node check.js` | skipped: replaced by `node summary.js` | - |'), preview);
  } finally { r.cleanup(); }
});

test("check swap: a replacement that proves nothing runs main's check too, and an added check runs on top (#226, AC6, AC7)", () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Swap to nothing');
    specDone(r, id);
    r.commit(id, 'BROKEN', 'x\n');
    r.commit(id, 'factory/factory.config.json', SWAP_CONFIG('node -e 0'));
    const out = r.job('gate', id).out;
    assert.match(out, /Gate FAILED/);
    let last = present(r.state(id).lastGate);
    assert.deepEqual(last.skipped, []);
    assert.deepEqual(last.checks.map((c) => [c.cmd, c.set]), [['node check.js', 'main'], ['node -e 0', 'job']]);
    let gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- Check `node check.js` failed with exit code 1.'));
    assert.deepEqual(sectionLines(gate, "## Checks replaced by this job's config"), ["- RAN BOTH `node check.js` (main's check \"check\"): this job's config replaced it with `node -e 0`, which did not show a full passing node --test run, so main's check ran too."]);
    assert.match(present(present(sectionLines(gate, "## Checks (this job's config)"))[0]), /^- PASS `node -e 0` /);

    rmSync(join(worktreeOf(r.state(id)), 'BROKEN'));
    r.commit(id, 'factory/factory.config.json', SWAP_CONFIG('node -e 0', 'own'));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    last = present(r.state(id).lastGate);
    assert.deepEqual([last.checks.map((c) => c.set), last.skipped], [['main', 'job'], []]);
    gate = jobText(r, id, 'gate-1.md');
    assert.ok(!gate.includes("## Checks replaced by this job's config"));
  } finally { r.cleanup(); }
});

test("check swap: a replacement runs after main's checks listed before the one it replaces (#226, AC19)", () => {
  const r = makeRepo({ checks: [{ name: 'build', cmd: 'node build.js' }, { name: 'check', cmd: 'node check.js' }] });
  try {
    const id = toBuild(r, 'Swap after build');
    specDone(r, id);
    r.commit(id, 'build.js', 'require("fs").writeFileSync("made.txt", "x");\n');
    r.commit(id, '.gitignore', 'factory/jobs/\n.factory/\nmade.txt\n');
    r.commit(id, 'summary.js', `if (!require('fs').existsSync('made.txt')) process.exit(1);\n${SUMMARY_JS(0)}`);
    r.commit(id, 'factory/factory.config.json', SWAP_CONFIG('node summary.js'));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const last = present(r.state(id).lastGate);
    assert.deepEqual(last.checks.map((c) => [c.cmd, c.set]), [['node build.js', 'main'], ['node summary.js', 'job']]);
    assert.equal(present(last.skipped[0]).rule, 'replaced-proven');
  } finally { r.cleanup(); }
});

// Prints s.txt when main has it: the branch's replacement proves nothing until the base moves.
const R_JS = "const fs = require('fs');\nif (fs.existsSync('s.txt')) process.stdout.write(fs.readFileSync('s.txt', 'utf8'));\n";
const S_TXT = 'ℹ tests 1\nℹ pass 1\nℹ fail 0\n';
const NEW_SKIP = "The base branch moved, and the gate on the merged head skipped main's check `node check.js`, which the approved record did not skip, so a human must approve the merge.";
// A job whose gate skipped nothing, reviewed, and escalated at approve because its diff touches factory/.
function toNewSkip(r: Repo, title: string | number) {
  const id = toBuild(r, title);
  specDone(r, id);
  r.commit(id, 'r.js', R_JS);
  r.commit(id, 'factory/factory.config.json', SWAP_CONFIG('node r.js'));
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  assert.deepEqual(present(r.state(id).lastGate).skipped, []);
  passAllReviews(r, id);
  const s = r.state(id);
  assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
  assert.match(present(s.blockedReason), /Touches protected paths/);
  onMain(r, 's.txt', S_TXT);
  return id;
}

test('check swap: a base check whose re-run skips a new check goes to a human, who then merges that record (#226, AC12)', () => {
  const r = makeRepo();
  try {
    const id = toNewSkip(r, 'Swap at base');
    r.job('approve-human', id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.equal(s.blockedReason, `${NEW_SKIP} See base-1.md.`);
    assert.equal(present(s.lastGate).rechecked, true);
    assert.equal(present(present(s.lastGate).skipped[0]).cmd, 'node check.js');
    assert.ok(jobText(r, id, 'base-1.md').includes('- SKIPPED `node check.js`'));
    assert.equal(existsSync(join(r.root, 'r.js')), false, 'nothing merged into main');
    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
  } finally { r.cleanup(); }
});

test('check swap: a failed push on a new base skip keeps the skip reason (#226, AC13)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    // The last verdict pushed the branch and opened the pull request; only then does the origin start refusing pushes.
    const id = toNewSkip(r, 7);
    r.g('push', '-q', 'origin', 'main');
    const hooks = join(h.origin, 'hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'pre-receive'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(hooks, 'pre-receive'), 0o755);
    execFileSync('git', ['config', 'core.hooksPath', hooks], { cwd: h.origin });
    r.job('approve-human', id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.ok(present(s.blockedReason).startsWith(`${NEW_SKIP} See base-1.md. The pull request could not be updated: git push failed:`), present(s.blockedReason));
    assert.equal(present(present(s.lastGate).skipped[0]).cmd, 'node check.js');
  } finally { r.cleanup(); }
});

test('pin: a branch reset to a commit without the reviewed head is not merged, and waits for a person (#30)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    const wt = worktreeOf(r.state(id));
    execFileSync('git', ['reset', '-q', '--hard', 'HEAD~1'], { cwd: wt });
    r.commit(id, 'other.txt', 'unreviewed\n');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.match(present(s.blockedReason), /reset or force-pushed.*Send it back with feedback, or reject it\.$/);
    assert.equal(existsSync(join(r.root, 'other.txt')), false, 'nothing merged into main');
  } finally { r.cleanup(); }
});

test('review range: a returning reviewer reads the delta since its last verdict, a reviewer new to the job the whole diff', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add a', ['--risk', 'medium', '--surfaces', 'logic']);
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa', 'security']);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const A = present(r.state(id).lastGate).head;
    r.jobFile(id, 'review-1-code.md', review('fail', 'a.txt needs a second line'));
    r.job('verdict', id, 'code', 'fail', '--summary', 'needs work');
    r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
    r.job('verdict', id, 'qa', 'pass', '--summary', 'ok');
    assert.equal(r.job('block', id, '--reason', 'stop before security reports').code, 0);
    assert.equal(r.job('feedback', id, 'fix', 'the', 'code', 'finding').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 2]);

    r.commit(id, 'a.txt', 'a\nb\n', 'second line');
    const gate = r.job('gate', id).out;
    assert.match(gate, /Gate PASSED/);
    const s = r.state(id);
    const B = present(s.lastGate).head;
    assert.equal(B, worktreeHead(r, id));
    assert.deepEqual([present(present(s.verdicts['1']).code).commit, present(present(s.verdicts['1']).qa).commit], [A, A]);
    assert.ok(gate.includes(`"factory-reviewer-code" (model ${present(s.reviewers[0]).model}, range ${A}..${B})`), gate);
    assert.ok(gate.includes(`"factory-reviewer-qa" (model ${present(s.reviewers[1]).model}, range ${A}..${B})`), gate);
    assert.match(gate, /"factory-reviewer-security" \(model [^)]+, whole diff\)\. /);
    const gate2 = jobText(r, id, 'gate-2.md');
    assert.ok(gate2.includes(`\nRange for code: ${A}..${B} (delta since round 1).\n`), gate2);
    assert.ok(gate2.includes('\nRange for security: whole diff, main...HEAD (first-review).'), gate2);
    assert.deepEqual(present(present(s.panels)['2']).reviewers, ['code', 'qa', 'security']);

    passAllReviews(r, id);
    assert.equal(present(present(r.state(id).verdicts['2']).code).commit, B);
  } finally { r.cleanup(); }
});

test('pin: a commit added after review re-gates as a new round with the full panel, once the worktree is clean (#30)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    const pinned = present(r.state(id).lastGate).head;
    r.commit(id, 'late.txt', 'unreviewed\n');
    const late = branchHead(r, id);
    writeFileSync(join(worktreeOf(r.state(id)), 'scratch.txt'), 'dirty\n');
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, s.round, s.reopened], ['needs-human', 'approval', 'approve', 1, undefined]);
    assert.ok(present(s.blockedReason).startsWith(`Re-gate failed: Could not fast-forward the worktree to ${late.slice(0, 7)}`), present(s.blockedReason));
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'build-2.md')), false);
    rmSync(join(worktreeOf(s), 'scratch.txt'));
    assert.match(r.job('approve-human', id).out, /goes through the gate again/);
    s = r.state(id);
    assert.deepEqual([s.stage, s.round, s.reopened], ['gate', 2, { round: 2, rule: 'head-moved', reviewedHead: pinned }]);
    assert.match(r.job('next', id).out, /the branch moved after review/);
    assert.equal(jobText(r, id, 'build-2.md').startsWith(BUILD_NOTE.trimEnd()), true);
    assert.match(jobText(r, id, 'build-2.md'), new RegExp(`\\n## Carried forward\\n[\\s\\S]*${pinned}[\\s\\S]*${late}`));
    assert.match(jobText(r, id, 'merge-1.md'), new RegExp(`${pinned}[\\s\\S]*${late}`));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(present(present(r.state(id).panels)[2]).reviewers, ['code', 'qa']);
    assert.equal(present(r.state(id).lastGate).head, late);
    assert.deepEqual(present(present(r.state(id).panels)[2]).ranges.code, { from: pinned, to: late, rule: 'delta' }, 'the moved head descends from the reviewed one');
    assert.equal(r.g('rev-parse', 'main').trim(), present(r.state(id).lastGate).base, 'nothing reached main');
  } finally { r.cleanup(); }
});

test('a local job in a repository with a remote starts from, and is checked against, the local base it merges into', () => {
  const r = makeRepo();
  const bare = `${r.root}-origin.git`;
  try {
    r.g('clone', '-q', '--bare', r.root, bare);
    r.g('remote', 'add', 'origin', bare);
    r.g('fetch', '-q', 'origin');
    writeFileSync(join(r.root, 'local.txt'), 'not pushed\n');
    r.g('add', '-A');
    r.g('commit', '-q', '-m', 'local only');
    const id = toBuild(r, 'Local job');
    assert.equal(r.state(id).baseRef, 'main');
    assert.equal(existsSync(join(worktreeOf(r.state(id)), 'local.txt')), true, 'the worktree starts from local main');
  } finally { r.cleanup(); rmSync(bare, { recursive: true, force: true, maxRetries: 5 }); }
});

test('the gate sends failing builds back, and blocks after too many failures', () => {
  const r = makeRepo({ maxGateFailures: 1 });
  try {
    const id = toBuild(r, 'Break things');
    specDone(r, id);
    assert.match(r.job('gate', id).out, /Gate FAILED/, 'no commits yet');
    assert.equal(r.state(id).stage, 'build');
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md'), 'utf8'), /No commits/);

    assert.match(present(r.state(id).lastGate).base, /^[0-9a-f]{40}$/, 'a failed gate records the base too');
    assert.match(present(r.state(id).lastGate).head, /^[0-9a-f]{40}$/);
    assert.deepEqual(gatedLines(jobText(r, id, 'gate-1.md')), [`Gated commit: ${present(r.state(id).lastGate).head}.`], 'a gate that ran no checks names its commit too');
    r.commit(id, 'BROKEN', 'x\n');
    const second = r.job('gate', id);
    assert.match(second.out, /too many times/);
    assert.equal(r.state(id).stage, 'needs-human');
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md'), 'utf8'), /node check\.js` failed/);
  } finally { r.cleanup(); }
});

test('stall: a new job starts with no gate signatures, and a failed gate records one', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Sign it');
    assert.deepEqual(r.state(id).gateSignatures, []);
    specDone(r, id);
    r.commit(id, 'BROKEN', 'x\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.equal(s.stage, 'build');
    assert.equal(present(s.gateSignatures).length, 1);
    assert.match(present(present(s.gateSignatures)[0]), /^[0-9a-f]{16}$/);
  } finally { r.cleanup(); }
});

test('stall: the same gate failure twice in a row goes to a human, and a resume starts fresh', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Stuck');
    specDone(r, id);
    r.commit(id, 'BROKEN', 'x\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.deepEqual(r.state(id).sloppyWork, [], 'a first failure with a valid build note is not sloppy work');
    r.commit(id, 'c.txt', 'unrelated\n');
    assert.match(r.job('gate', id).out, /Gate FAILED the same way twice: not converging\./);
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.gateFailures], ['needs-human', null, 2]);
    assert.equal(present(s.gateSignatures).length, 2);
    assert.equal(present(s.gateSignatures)[0], present(s.gateSignatures)[1]);
    assert.deepEqual([present(present(s.mistakes).at(-1)).stage, present(present(s.mistakes).at(-1)).kind], ['build', 'gate-failure']);
    assert.equal(s.blockedReason, 'The gate failed the same way twice in a row, so the build is not converging: check main `node check.js` exit 1, same output. See gate-1.md.');
    assert.deepEqual(present(s.sloppyWork).map((e) => [e.kind, e.stage, e.round, Object.hasOwn(e, 'detail')]), [['gate-stall', 'build', 1, false]]);
    const sloppy = JSON.parse(r.job('stats').out).sloppyWork;
    assert.deepEqual([sloppy.byStage.build.occurrences, sloppy.byStage.spec.occurrences, sloppy.byKind], [1, 0, { 'gate-stall': 1 }]);

    assert.equal(r.job('feedback', id, 'try again').code, 0);
    s = r.state(id);
    assert.deepEqual([s.stage, s.gateSignatures, s.gateFailures], ['build', [], 0]);
    assert.match(r.job('gate', id).out, /Gate FAILED\. The builder/);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

test('stall: two different failures in a row go back to the builder, and a missing pr.md names no local path', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Progress');
    specDone(r, id);
    assert.match(r.job('gate', id).out, /Gate FAILED/, 'no commits');
    r.commit(id, 'BROKEN', 'x\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.gateFailures], ['build', 2]);
    assert.notEqual(present(s.gateSignatures)[0], present(s.gateSignatures)[1]);

    const other = toBuild(r, 'No pr');
    specDone(r, other);
    r.commit(other, 'a.txt', 'a\n');
    rmSync(join(r.root, 'factory', 'jobs', other, 'pr.md'));
    r.job('gate', other);
    r.job('gate', other);
    const t = r.state(other);
    assert.deepEqual([present(t.lastGate).none, present(t.lastGate).skipped], [false, []], 'the checks never ran');
    assert.equal(t.stage, 'needs-human');
    assert.equal(t.blockedReason, 'The gate failed the same way twice in a row, so the build is not converging: pr: pr.md is missing. See gate-1.md.');
    assert.ok(!t.blockedReason.includes(join(r.root, 'factory', 'jobs', other)));
  } finally { r.cleanup(); }
});

test('stall: the signature reads the full check output, not the tail in the gate file', () => {
  const r = makeRepo({ checks: [{ name: 'check', cmd: 'node out.js' }] });
  try {
    const id = toBuild(r, 'Long output');
    specDone(r, id);
    r.commit(id, 'out.js', 'console.log(require("fs").readFileSync("first.txt", "utf8").trim());\nfor (let i = 0; i < 150; i++) console.log("same line");\nprocess.exit(1);\n');
    r.commit(id, 'first.txt', 'one\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    r.commit(id, 'first.txt', 'two\n');
    assert.match(r.job('gate', id).out, /Gate FAILED\. The builder/);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

// exitCode, not process.exit(), so the process ends only after stdout drains. A guess at one Linux CI failure, not a confirmed cause.
const PRINT_300 = 'for (let i = 1; i <= 300; i++) console.log(`line ${i}`);\nprocess.exitCode = 1;\n';

test('gate: a failed check shows its head and tail with a count, and its full output is in a log the gate file names', () => {
  const r = makeRepo({ checks: [{ name: 'check', cmd: 'node out.js' }] });
  try {
    const id = toBuild(r, 'Long output');
    specDone(r, id);
    r.commit(id, 'out.js', PRINT_300);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    const lines = gate.split(/\r?\n/);
    // On failure, show what the gate wrote: its left-out line, how many output lines it kept, and the whole file.
    const shown = (problem: string) => `${problem}; left out: ${lines.find((l) => l.includes('left out')) ?? 'none'}; `
      + `output lines kept: ${lines.filter((l) => /^line \d+$/.test(l)).length}; gate-1.md:\n${gate}`;
    for (const kept of ['line 1', 'line 40', '… 180 lines left out …', 'line 221', 'line 300']) assert.ok(lines.includes(kept), shown(`missing ${kept}`));
    for (const cut of ['line 41', 'line 220']) assert.ok(!lines.includes(cut), shown(`not cut ${cut}`));
    const log = join(r.root, 'factory', 'jobs', id, 'gate-1-main-check.log');
    assert.ok(gate.includes(`Full output, 300 lines: \`${log}\``));
    assert.deepEqual(readFileSync(log, 'utf8').trimEnd().split(/\r?\n/), Array.from({ length: 300 }, (_, i) => `line ${i + 1}`));
    assert.ok(!readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8').includes('gate-1-main-check.log'));
    for (const c of present(r.state(id).lastGate).checks) assert.deepEqual(Object.keys(c), ['name', 'cmd', 'set', 'pass', 'code', 'ms', 'tests']);

    const ok = toBuild(r, 'Short output');
    specDone(r, ok);
    r.commit(ok, 'out.js', 'console.log("ok");\n');
    assert.match(r.job('gate', ok).out, /Gate PASSED/);
    assert.deepEqual(readdirSync(join(r.root, 'factory', 'jobs', ok)).filter((f) => f.endsWith('.log')), []);
    const passed = jobText(r, ok, 'gate-1.md');
    assert.ok(!passed.includes('### Output of'));
    assert.equal(passed.split(/\r?\n/).filter((l) => l.startsWith('- PASS ')).length, 1);
  } finally { r.cleanup(); }
});

test('gate: a log that cannot be written stops the gate with a message that names no local path, and a rerun recovers', () => {
  const r = makeRepo({ checks: [{ name: 'check', cmd: 'node out.js' }] });
  try {
    const id = toBuild(r, 'Blocked log');
    specDone(r, id);
    r.commit(id, 'out.js', 'console.log("bad");\nprocess.exit(1);\n');
    const log = join(r.root, 'factory', 'jobs', id, 'gate-1-main-check.log');
    mkdirSync(log);
    const res = r.job('gate', id);
    assert.equal(res.code, 1);
    assert.match(res.out.trim(), /^ERROR: Could not write gate-1-main-check\.log in the job folder \([A-Z]+\)\.$/);
    assert.ok(!res.out.includes(r.root));
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md')), false);
    assert.equal(r.state(id).stage, 'gate');
    rmSync(log, { recursive: true });
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md')) && statSync(log).isFile());
  } finally { r.cleanup(); }
});

test('stall: the same base conflict twice stops the job, and a new base tip does not', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Conflict');
    specDone(r, id);
    r.commit(id, 'a.txt', 'job\n');
    const tip = onMain(r, 'a.txt', 'main\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.deepEqual(r.state(id).sloppyWork, []);
    r.job('gate', id);
    const s = r.state(id);
    assert.equal(s.stage, 'needs-human');
    assert.ok(present(s.blockedReason).includes(`conflict ${tip}: a.txt`), present(s.blockedReason));
    assert.ok(present(s.blockedReason).endsWith('See gate-1.md.'), present(s.blockedReason));
    assert.deepEqual(present(s.sloppyWork).map((e) => e.kind), ['gate-stall']);
  } finally { r.cleanup(); }
  const r2 = makeRepo();
  try {
    const id = toBuild(r2, 'Conflict again');
    specDone(r2, id);
    r2.commit(id, 'a.txt', 'job\n');
    onMain(r2, 'a.txt', 'main\n');
    assert.match(r2.job('gate', id).out, /Gate FAILED/);
    onMain(r2, 'a.txt', 'main again\n');
    assert.match(r2.job('gate', id).out, /Gate FAILED\. The builder/);
    assert.equal(r2.state(id).stage, 'build');
  } finally { r2.cleanup(); }
});

test('stall: a passing gate starts fresh, so the same failure after review rework is not a stall', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Rework');
    specDone(r, id);
    r.commit(id, 'BROKEN', 'x\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const first = present(present(r.state(id).gateSignatures)[0]);
    execFileSync('git', ['rm', '-q', 'BROKEN'], { cwd: worktreeOf(r.state(id)) });
    execFileSync('git', ['commit', '-q', '-m', 'fix', '--trailer', 'Factory-Job: ' + id, '--trailer', 'Factory-Stage: build'], { cwd: worktreeOf(r.state(id)) });
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(r.state(id).gateSignatures, []);
    r.jobFile(id, 'review-1-code.md', review('fail', 'say more'));
    r.job('verdict', id, 'code', 'fail', '--summary', 'needs work');
    r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
    r.job('verdict', id, 'qa', 'pass', '--summary', 'ok');
    assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 2]);
    r.commit(id, 'BROKEN', 'x\n');
    assert.match(r.job('gate', id).out, /Gate FAILED\. The builder/);
    const s = r.state(id);
    assert.equal(s.stage, 'build');
    assert.deepEqual(s.gateSignatures, [first]);
  } finally { r.cleanup(); }
});

test('gate: the file names the commit the checks ran on, even when a check commits', () => {
  const r = makeRepo({ checks: [{ name: 'c', cmd: 'git commit --allow-empty -q -m during-check' }] });
  try {
    const id = toBuild(r, 'Add a');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const built = branchHead(r, id);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(r.state(id).lastGate).head, built);
    assert.deepEqual(gatedLines(jobText(r, id, 'gate-1.md')), [`Gated commit: ${built}.`]);
    assert.notEqual(worktreeHead(r, id), built, 'the check committed after the head was read');
  } finally { r.cleanup(); }
});

test('gate: the check lines show the test counts, the decision follows the exit code, and a later commit makes the record stale', () => {
  const r = makeRepo();
  try {
    onMain(r, 'check.js', [
      'const broken = require("fs").existsSync("BROKEN");',
      'console.log(broken ? "ℹ tests 1\\nℹ pass 1\\nℹ fail 0" : "not ok 1 - a\\nnot ok 2 - b\\nnot ok 3 - c\\n# tests 3\\n# pass 0\\n# fail 3");',
      'process.exit(broken ? 1 : 0);', ''].join('\n'));
    const id = toBuild(r, 'Add a');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/, 'exit 0 passes, whatever the output says');
    const gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /\n## Checks\n\n- PASS `node check\.js` \(\d+s\)\. Exit code 0\. Tests: 3 run, 0 passed, 3 failed\.\n {2}Failing tests:\n {2}- a\n {2}- b\n {2}- c\n/);
    assert.deepEqual(present(r.state(id).lastGate).checks.map((c) => [c.code, c.tests]), [[0, { format: 'node-tap', tests: 3, pass: 0, fail: 3 }]]);
    const gated = present(r.state(id).lastGate).head;
    r.commit(id, 'b.txt', 'b\n');
    assert.notEqual(worktreeHead(r, id), gated, 'HEAD moved past the gated commit');
    assert.equal(jobText(r, id, 'gate-1.md'), gate, 'a commit does not rewrite the gate file');

    const broken = toBuild(r, 'Break it');
    specDone(r, broken);
    r.commit(broken, 'BROKEN', 'x\n');
    assert.match(r.job('gate', broken).out, /Gate FAILED/, 'exit 1 fails, whatever the output says');
    const failed = jobText(r, broken, 'gate-1.md');
    assert.match(failed, /- Check `node check\.js` failed with exit code 1\./);
    assert.match(failed, /\n- FAIL `node check\.js` \(\d+s\)\. Exit code 1\. Tests: 1 run, 1 passed, 0 failed\.\n/);
    assert.match(failed, /### Output of `node check\.js`\n\n```\nℹ tests 1/);
  } finally { r.cleanup(); }
});

test('the gate rejects uncommitted work and lowered quality bars', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Sneaky build');
    specDone(r, id);
    r.commit(id, 'a.js', 'export const a = 1;\n');
    writeFileSync(join(worktreeOf(r.state(id)), 'stray.txt'), 'left behind\n');
    r.job('gate', id);
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md'), 'utf8'), /Uncommitted changes/);

    r.commit(id, 'a.test.js', `${['it', '.skip("todo", () => {});'].join('')}\n`);
    r.job('gate', id);
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md'), 'utf8'), /BLOCKING `skipped-test` in a\.test\.js:1/);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

test('gate: a dependency added far below its header without the tracked lockfile blocks; a deleted manifest does not throw', () => {
  const r = makeRepo();
  try {
    const deps = Array.from({ length: 10 }, (_, i) => `    "dep${i}": "1.0.0"`);
    const manifest = (list: string[]) => `{\n  "name": "demo",\n  "dependencies": {\n${list.join(',\n')}\n  }\n}\n`;
    onMain(r, 'package.json', manifest(deps));
    onMain(r, 'package-lock.json', '{}\n');
    const id = toBuild(r, 'Add left-pad');
    specDone(r, id);
    r.commit(id, 'package.json', manifest([...deps.slice(0, 8), '    "left-pad": "^1.3.0"', ...deps.slice(8)]));
    assert.doesNotMatch(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /BLOCKING `dependency-without-lockfile` in package\.json:12: left-pad added; package-lock\.json not changed/);
    assert.match(gate.slice(gate.indexOf('## Flags for reviewers')), /`added-dependency` in package\.json:12: left-pad/);

    const gone = toBuild(r, 'Drop the manifest');
    specDone(r, gone);
    r.commit(gone, 'a.js', 'export const a = 1;\n');
    execFileSync('git', ['rm', '-q', 'package.json'], { cwd: worktreeOf(r.state(gone)) });
    execFileSync('git', ['commit', '-q', '-m', 'drop', '--trailer', 'Factory-Job: ' + gone, '--trailer', 'Factory-Stage: build'], { cwd: worktreeOf(r.state(gone)) });
    assert.match(r.job('gate', gone).out, /Gate PASSED/);
    assert.doesNotMatch(jobText(r, gone, 'gate-1.md'), /dependency/);
  } finally { r.cleanup(); }
});

test('re-route: the gate adds the surfaces and reviewers the diff touches, and earlier rounds stay complete (#56)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Write notes');
    specDone(r, id);
    const stages = present(r.state(id).plan).stages;
    r.commit(id, 'notes.md', 'notes\n');
    r.commit(id, 'BROKEN', 'x\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    let s = r.state(id);
    assert.deepEqual([s.surfaces, s.reroutes, s.reviewers.map((x) => x.name), present(s.plan).stages], [['logic'], undefined, ['code', 'qa'], stages]);
    assert.doesNotMatch(jobText(r, id, 'gate-1.md'), /## Re-route/);

    const wt = worktreeOf(s);
    execFileSync('git', ['rm', '-q', 'BROKEN'], { cwd: wt });
    execFileSync('git', ['commit', '-q', '-m', 'fix', '--trailer', 'Factory-Job: ' + id, '--trailer', 'Factory-Stage: build'], { cwd: wt });
    const frozen = readFileSync(setPath(r, id), 'utf8');
    const gate1 = r.job('gate', id).out;
    assert.match(gate1, /Gate PASSED\./);
    assert.doesNotMatch(gate1, /Re-routed/);
    s = r.state(id);
    assert.equal(readFileSync(setPath(r, id), 'utf8'), frozen, 'an empty memory adds no lessons: the set stays as it was (#280 AC19)');
    assert.ok(jobText(r, id, 'gate-1.md').includes('\n## Re-route\n\nSurface added: docs (notes.md).\nNo reviewer added: no reviewer is routed from docs.\n\n## Review panel\n'));
    assert.deepEqual([s.surfaces, s.reviewers.map((x) => x.name), present(s.plan).stages], [['logic', 'docs'], ['code', 'qa'], stages]);
    assert.deepEqual(present(s.reroutes).map(({ at, ...rest }) => rest), [{ round: 1, gated: present(s.lastGate).head, surfaces: [{ name: 'docs', paths: ['notes.md'] }], reviewers: [] }]);
    const gate1File = jobText(r, id, 'gate-1.md');

    r.jobFile(id, 'review-1-code.md', review('fail', 'say more'));
    r.job('verdict', id, 'code', 'fail', '--summary', 'needs work');
    r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
    r.job('verdict', id, 'qa', 'pass', '--summary', 'ok');
    assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 2]);

    r.commit(id, 'package.json', '{"name":"demo"}\n');
    const gate2 = r.job('gate', id).out;
    assert.ok(gate2.includes('Gate PASSED. Re-routed: added security.'), gate2);
    assert.match(gate2, /"factory-reviewer-security" \(model [^)]+, whole diff\)/);
    s = r.state(id);
    const text = jobText(r, id, 'gate-2.md');
    assert.ok(text.includes('\n## Re-route\n\nSurface added: deps (package.json).\nReviewer added: security, because of deps.\n\n## Review panel\n'), text);
    assert.ok(text.includes('Reviewers: code, qa, security.'), text);
    assert.ok(text.includes('\nRange for security: whole diff, main...HEAD (first-review).'), text);
    assert.deepEqual([s.surfaces, s.reviewers.map((x) => x.name)], [['logic', 'docs', 'deps'], ['code', 'qa', 'security']]);
    const model = present(s.reviewers[2]).model;
    assert.deepEqual(present(s.reroutes)[1], { round: 2, at: present(present(s.reroutes)[1]).at, gated: present(s.lastGate).head, surfaces: [{ name: 'deps', paths: ['package.json'] }], reviewers: [{ name: 'security', model, because: ['deps'] }] });
    assert.ok(present(s.plan).stages.includes('review (code, qa, security)'));
    const brief = jobText(r, id, 'brief.md');
    assert.ok(brief.includes('**Touches:** logic, docs, deps'), brief);
    assert.ok(brief.includes('review (code, qa, security)'), brief);

    assert.deepEqual(present(present(s.panels)['1']).reviewers, ['code', 'qa'], 'the earlier round keeps its panel');
    assert.deepEqual(Object.keys(present(s.verdicts['1'])).sort(), ['code', 'qa']);
    assert.equal(jobText(r, id, 'gate-1.md'), gate1File);
  } finally { r.cleanup(); }
});

test('re-route: a diff of routing.simplification.minLines changed lines brings the simplification reviewer (#111)', () => {
  const r = makeRepo({ routing: { simplification: { minLines: 5 } } });
  const h = makeHost(r);
  const sizeLine = 'Reviewer added: simplification, because the diff has 6 changed lines (at least routing.simplification.minLines, 5).';
  const sixLines = (line: (i: number) => string) => Array.from({ length: 6 }, (_, i) => `${line(i)}\n`).join('');
  // Builds a job (from issue `issue`, or a title without one), commits `file` and gates it; returns its gate output, its
  // gate-1.md, its state and the issue comments the gate posted.
  const gated = (issue: string | number, file: string, text: string) => {
    if (typeof issue === 'number') h.host({ issue: { number: issue, title: `Add ${issue}` } });
    const id = toBuild(r, issue);
    specDone(r, id);
    r.commit(id, file, text);
    const before = h.log().length;
    const out = r.job('gate', id).out;
    const comments = h.log().slice(before).split('\n').filter((l) => l.startsWith(`issue comment ${issue} --body `));
    return { out, gate: jobText(r, id, 'gate-1.md'), s: r.state(id), comments };
  };
  const reroute = (lines: string[]) => `\n## Re-route\n\n${lines.join('\n')}\n\n## Review panel\n`;
  try {
    // AC10: a surface reason and the size reason together.
    const pkg = ['{', '  "name": "demo",', '  "version": "1.0.0",', '  "private": true,', '  "license": "MIT"', '}'].map((l) => `${l}\n`).join('');
    let g = gated(7, 'package.json', pkg);
    assert.equal(present(g.s.lastGate).stats.added + present(g.s.lastGate).stats.removed, 6);
    assert.ok(g.out.includes('Gate PASSED. Re-routed: added security, simplification.'), g.out);
    assert.match(g.out, /"factory-reviewer-simplification" \(model sonnet, whole diff\)/);
    assert.ok(g.gate.includes(reroute(['Surface added: deps (package.json).', 'Reviewer added: security, because of deps.', sizeLine])), g.gate);
    assert.ok(g.gate.includes('Reviewers: code, qa, security, simplification.'), g.gate);
    const { at, ...entry } = present(present(g.s.reroutes)[0]);
    assert.ok(at);
    assert.deepEqual(entry, {
      round: 1, gated: present(g.s.lastGate).head, surfaces: [{ name: 'deps', paths: ['package.json'] }],
      reviewers: [{ name: 'security', model: 'sonnet', because: ['deps'] }, { name: 'simplification', model: 'sonnet', because: ['size'] }],
      size: { lines: 6, minLines: 5 },
    });
    assert.ok(present(g.s.plan).stages.includes('review (code, qa, security, simplification)'), present(g.s.plan).stages.join(' | '));
    assert.equal(g.comments.length, 1);
    assert.ok(present(g.comments[0]).includes('the build touches deps (package.json), so security now review it, and the diff has 6 changed lines, so simplification now reviews it, from round 1. Pipeline: '), g.comments[0]);

    // AC11: the size reason alone.
    g = gated(8, 'a.js', sixLines((i) => `const v${i} = ${i};`));
    assert.ok(g.out.includes('Gate PASSED. Re-routed: added simplification.'), g.out);
    assert.ok(g.gate.includes(reroute([sizeLine])), g.gate);
    assert.deepEqual(g.s.surfaces, ['logic']);
    assert.deepEqual(Object.keys(present(present(g.s.reroutes)[0])), ['round', 'at', 'gated', 'surfaces', 'reviewers', 'size']);
    assert.deepEqual(present(present(g.s.reroutes)[0]).surfaces, []);
    assert.equal(g.comments.length, 1);
    assert.ok(present(g.comments[0]).includes('the diff has 6 changed lines, so simplification now reviews it, from round 1. Pipeline: '), g.comments[0]);
    assert.ok(!present(g.comments[0]).includes('the build touches'), g.comments[0]);

    // AC12: under the threshold, nothing is added.
    g = gated('Small change', 'b.js', 'const v0 = 0;\nconst v1 = 1;\n');
    assert.doesNotMatch(g.out, /Re-routed/);
    assert.ok(g.gate.includes(reroute(['Nothing added: the diff touches no surface this job lacks.'])), g.gate);
    assert.equal(g.s.reroutes, undefined);
    assert.deepEqual(g.s.reviewers.map((x) => x.name), ['code', 'qa']);

    // AC11a: a surface reason alone, under the threshold, keeps today's text.
    g = gated(9, 'package.json', '{"name":"demo"}\n');
    assert.ok(g.out.includes('Gate PASSED. Re-routed: added security.'), g.out);
    assert.ok(g.gate.includes(reroute(['Surface added: deps (package.json).', 'Reviewer added: security, because of deps.'])), g.gate);
    assert.equal(Object.hasOwn(present(present(g.s.reroutes)[0]), 'size'), false);
    assert.equal(g.comments.length, 1);
    assert.ok(present(g.comments[0]).includes('the build touches deps (package.json), so security now review it, from round 1. Pipeline: '), g.comments[0]);
    assert.ok(!present(g.comments[0]).includes('changed lines'), g.comments[0]);

    // AC11b: a surface that routes no reviewer, plus the size reason.
    g = gated(10, 'notes.md', sixLines((i) => `note ${i}`));
    assert.ok(g.out.includes('Gate PASSED. Re-routed: added simplification.'), g.out);
    assert.ok(g.gate.includes(reroute(['Surface added: docs (notes.md).', 'No reviewer is routed from docs.', sizeLine])), g.gate);
    assert.deepEqual(present(present(g.s.reroutes)[0]).surfaces, [{ name: 'docs', paths: ['notes.md'] }]);
    assert.deepEqual(present(present(g.s.reroutes)[0]).size, { lines: 6, minLines: 5 });
    assert.equal(g.comments.length, 1);
    assert.ok(present(g.comments[0]).includes('the diff has 6 changed lines, so simplification now reviews it, from round 1. Pipeline: '), g.comments[0]);
    assert.ok(!present(g.comments[0]).includes('the build touches'), g.comments[0]);
  } finally { r.cleanup(); }
});

// The return to design (#116): a gate pass whose diff adds a surface in routing.redesign.surfaces the job lacked.
const RETURN_STAGES = ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa, security, privacy)', 'approve'];
const RETURN_REASON = (names: string) => `Plan review: the gate sent this job back to design because the build touched ${names}, which the plan did not cover.`
  + ' Read design.md and spec.md and approve them, or give feedback, before the job builds again; the code built so far stays on the branch.';
const SENT_BACK = (list: string) => `Sent back to design: the plan did not cover ${list}. The design, the spec and a human plan review come before the job builds again; the code built so far stays on the branch.`;
const INIT_SQL = 'CREATE TABLE t (id int);\n';

test('re-route: a migration the plan lacked sends the job back to design, and the next gate goes to review (#116)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ issue: { number: 7, title: 'Add 7' } });
    const id = toBuild(r, 7);
    assert.equal(r.job('lesson', 'add', '--agents', 'design', '--surfaces', 'data', '--text', FORMAT_LESSON).code, 0);
    specDone(r, id);
    assert.equal(r.state(id).stage, 'build');
    r.commit(id, '0001_init.sql', INIT_SQL);
    const before = h.log().length;
    const gate = r.job('gate', id);
    // AC8: the report, the state and the history.
    assert.equal(gate.code, 0, gate.out);
    assert.ok(gate.out.includes('Gate PASSED, but the build touched data, which the plan did not cover: sent back to design. Re-routed: added security, privacy.'), gate.out);
    assert.ok(gate.out.includes('stage=design round=1'), gate.out);
    assert.ok(gate.out.includes('NEXT: delegate to agent "factory-design"'), gate.out);
    assert.ok(!gate.out.includes('Gate PASSED.'), gate.out);
    let s = r.state(id);
    assert.deepEqual(
      [s.stage, s.prevStage, s.round, s.specRound, s.planReview, s.planApproved, present(s.plan).design, present(s.plan).specCheck, s.gateFailures, s.gateSignatures, s.surfaces],
      ['design', 'gate', 1, 1, true, false, true, true, 0, [], ['logic', 'data']]);
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'grill-1.md')), false);
    assert.deepEqual(s.reviewers.map((x) => x.name), ['code', 'qa', 'security', 'privacy']);
    assert.deepEqual(present(s.plan).stages, RETURN_STAGES);
    assert.equal(Object.hasOwn(s.verdicts, '1'), false);
    assert.equal(s.panels?.['1'], undefined);
    assert.deepEqual([present(s.history.at(-1)).stage, present(s.history.at(-1)).note], ['design', 're-route: data']);
    // AC9: the gate file, the re-route entry, the comment and the brief.
    const gateFile = jobText(r, id, 'gate-1.md').replace(/\r\n/g, '\n');
    assert.ok(gateFile.includes(['', '## Re-route', '', 'Surface added: data (0001_init.sql).', 'Reviewer added: security, because of data.',
      'Reviewer added: privacy, because of data.', SENT_BACK('data (0001_init.sql)')].join('\n')), gateFile);
    assert.ok(!gateFile.includes('## Review panel'), gateFile);
    assert.deepEqual(Object.keys(present(present(s.reroutes)[0])), ['round', 'at', 'gated', 'surfaces', 'reviewers', 'redesign', 'lessons']);
    const { at, ...entry } = present(present(s.reroutes)[0]);
    assert.ok(at);
    assert.deepEqual(entry, {
      round: 1, gated: present(s.lastGate).head, surfaces: [{ name: 'data', paths: ['0001_init.sql'] }],
      reviewers: [{ name: 'security', model: 'sonnet', because: ['data'] }, { name: 'privacy', model: 'sonnet', because: ['data'] }], redesign: ['data'], lessons: ['L1'],
    });
    const comments = h.log().slice(before).split('\n').filter((l) => l.startsWith('issue comment 7 --body '));
    assert.equal(comments.length, 1, comments.join('\n'));
    assert.ok(present(comments[0]).includes('the plan did not cover data (0001_init.sql), so the job goes back to design and spec, and a human reviews the plan before it builds again, '
      + 'and the build touches data (0001_init.sql), so security, privacy now review it, from round 1. Pipeline: intake → design → spec → spec check → human plan review → build → gate → review (code, qa, security, privacy) → approve.'), comments[0]);
    assert.ok(jobText(r, id, 'brief.md').includes('- **Pipeline:** intake → design → spec → spec check → human plan review → build → gate → review (code, qa, security, privacy) → approve'));

    // AC10: design, spec, the spec check and the plan review come before the rebuild; the next gate goes to review.
    r.jobFile(id, 'design.md', '# Design\n');
    assert.equal(r.job('design-done', id).code, 0);
    assert.equal(r.state(id).stage, 'spec');
    specDone(r, id);
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.blockedReason], ['needs-human', 'plan', RETURN_REASON('data')]);
    assert.equal(r.job('approve-human', id).code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).planApproved], ['build', true]);
    r.commit(id, 'b.js', 'export const b = 1;\n');
    const again = r.job('gate', id).out;
    assert.ok(again.includes('Gate PASSED.'), again);
    assert.ok(!again.includes('sent back to design'), again);
    s = r.state(id);
    assert.deepEqual([s.stage, s.round, present(s.reroutes).length], ['review', 1, 1]);
    const rewritten = jobText(r, id, 'gate-1.md').replace(/\r\n/g, '\n');
    assert.ok(rewritten.includes('## Re-route\n\nNothing added: the diff touches no surface this job lacks.'), rewritten);
    assert.ok(rewritten.includes('Reviewers: code, qa, security, privacy.'), rewritten);
  } finally { r.cleanup(); }
});

test('re-route: an approved plan is sent back too, and the spec round moves on (#116)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add a report', ['--risk', 'medium', '--pain', 'high', '--surfaces', 'logic'], 'feature');
    specDone(r, id);
    let s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.blockedReason], ['needs-human', 'plan', 'Plan review: read spec.md and approve it, or give feedback, before any code is written.']);
    assert.equal(r.job('approve-human', id).code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).planApproved], ['build', true]);
    r.commit(id, 'schema.prisma', 'model Report { id Int @id }\n');
    const grill1 = readFileSync(join(r.root, 'factory', 'jobs', id, 'grill-1.md'));
    const spec1 = readFileSync(join(r.root, 'factory', 'jobs', id, 'spec-1.md'));
    const out = r.job('gate', id).out;
    assert.ok(out.includes('Gate PASSED, but the build touched data, which the plan did not cover: sent back to design. Re-routed: added privacy.'), out);
    s = r.state(id);
    assert.deepEqual([s.stage, s.specRound, s.planApproved, s.planReview], ['design', 2, false, true]);
    assert.deepEqual(present(s.plan).stages, ['intake', 'design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa, security, architecture, privacy)', 'approve']);
    assert.equal(r.job('design-done', id).code, 0);
    specDone(r, id);
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.blockedReason], ['needs-human', 'plan', RETURN_REASON('data')]);
    assert.deepEqual(readFileSync(join(r.root, 'factory', 'jobs', id, 'grill-1.md')), grill1);
    assert.deepEqual(readFileSync(join(r.root, 'factory', 'jobs', id, 'spec-1.md')), spec1);
    assert.ok(existsSync(join(r.root, 'factory', 'jobs', id, 'spec-2.md')));
  } finally { r.cleanup(); }
});

test('re-route: nothing is sent back when the rule is off or the surface was foreseen, and a job without a plan is still held (#116)', () => {
  const off = makeRepo({ routing: { redesign: { surfaces: [] } } });
  try {
    const id = toBuild(off, 'Add a table');
    specDone(off, id);
    off.commit(id, '0001_init.sql', INIT_SQL);
    const out = off.job('gate', id).out;
    assert.ok(out.includes('Gate PASSED. Re-routed: added security, privacy.'), out);
    const s = off.state(id);
    assert.deepEqual([s.stage, Object.hasOwn(present(present(s.reroutes)[0]), 'redesign'), s.planReview], ['review', false, false]);
  } finally { off.cleanup(); }
  const r = makeRepo();
  try {
    const foreseen = toBuild(r, 'Add a table', ['--risk', 'low', '--surfaces', 'logic,data']);
    specDone(r, foreseen);
    // Planning for data fires the design trigger (#115), so the plan review comes before the build.
    assert.deepEqual([r.state(foreseen).stage, r.state(foreseen).waitingFor], ['needs-human', 'plan']);
    assert.equal(r.job('approve-human', foreseen).code, 0);
    r.commit(foreseen, '0001_init.sql', INIT_SQL);
    r.job('gate', foreseen);
    const s = r.state(foreseen);
    assert.deepEqual([s.stage, s.reroutes], ['review', undefined]);
    assert.ok(jobText(r, foreseen, 'gate-1.md').replace(/\r\n/g, '\n').includes('## Re-route\n\nNothing added: the diff touches no surface this job lacks.'));

    const planless = toBuild(r, 'Add another table');
    specDone(r, planless);
    editJob(r, planless, (job) => { job.plan = null; });
    r.commit(planless, '0001_init.sql', INIT_SQL);
    r.job('gate', planless);
    const p = r.state(planless);
    assert.deepEqual([p.stage, p.planReview, p.planApproved, p.plan], ['design', true, false, null]);
  } finally { r.cleanup(); }
});

test('re-route: a return that adds no reviewer still reports and comments it (#116)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ issue: { number: 8, title: 'Add 8' } });
    const id = toBuild(r, 8, ['--risk', 'medium', '--surfaces', 'logic,pii']);
    specDone(r, id);
    r.commit(id, '0001_init.sql', INIT_SQL);
    const before = h.log().length;
    const out = r.job('gate', id).out;
    assert.ok(out.includes('Gate PASSED, but the build touched data, which the plan did not cover: sent back to design.'), out);
    assert.ok(!out.includes('Re-routed'), out);
    const s = r.state(id);
    assert.deepEqual([s.stage, present(present(s.reroutes)[0]).reviewers, present(present(s.reroutes)[0]).redesign], ['design', [], ['data']]);
    const comments = h.log().slice(before).split('\n').filter((l) => l.startsWith('issue comment 8 --body '));
    assert.equal(comments.length, 1, comments.join('\n'));
    assert.ok(present(comments[0]).includes('the plan did not cover data (0001_init.sql), so the job goes back to design and spec, and a human reviews the plan before it builds again, from round 1. '
      + 'Pipeline: intake → design → spec → spec check → human plan review → build → gate → review (code, qa, security, privacy) → approve.'), comments[0]);
  } finally { r.cleanup(); }
});

test('fast lane: a docs-only chore skips the spec check, and the gate brings qa back when it touches CLAUDE.md (#276)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Fix a typo', ['--risk', 'low', '--surfaces', 'docs']);
    specDone(r, id);
    let s = r.state(id);
    assert.equal(s.stage, 'build', 'no spec check ran');
    assert.deepEqual([s.reviewers.map((x) => x.name), present(s.plan).stages], [['code'], ['intake', 'spec', 'build', 'gate', 'review (code)', 'approve']]);

    r.commit(id, 'CLAUDE.md', 'Always run the tests.\n');
    const gate = r.job('gate', id).out;
    assert.ok(gate.includes('Gate PASSED. Re-routed: added qa.'), gate);
    const text = jobText(r, id, 'gate-1.md');
    const section = ['Surface added: logic (CLAUDE.md).', 'The job leaves the fast lane: CLAUDE.md are not trivial docs.', 'Reviewer added: qa, because of logic.'];
    assert.ok(text.includes(`\n## Re-route\n\n${section.join('\n')}\n\n## Review panel\n`), text);
    s = r.state(id);
    assert.deepEqual([s.surfaces, s.reviewers.map((x) => x.name)], [['docs', 'logic'], ['code', 'qa']]);
    assert.ok(present(s.plan).stages.includes('review (code, qa)'), present(s.plan).stages.join(' | '));
  } finally { r.cleanup(); }
});

test('a failed review sends the job back for another round', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Needs rework');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    r.jobFile(id, 'review-1-code.md', review('fail', 'unclear naming'));
    r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
    assert.match(r.job('verdict', id, 'code', 'fail').out, /Waiting on: qa/);
    assert.match(r.job('verdict', id, 'qa', 'pass').out, /Review failed \(code\)/);
    assert.equal(r.state(id).stage, 'build');
    assert.equal(r.state(id).round, 2);

    r.commit(id, 'a.txt', 'v2\n');
    r.job('gate', id);
    passAllReviews(r, id);
    assert.equal(r.state(id).stage, 'approve');
  } finally { r.cleanup(); }
});

// A refusal of an agent's file changes job.json only by its sloppy-work record (#240 AC13, #241): job.json, from a job
// folder or its text, without the two fields the record touches; the recorded refusals as [kind, detail]; and a job's
// whole record as [kind, stage, round, detail].
const unrecorded = (dirOrText: string) => {
  const job = JSON.parse(dirOrText.startsWith('{') ? dirOrText : readFileSync(join(dirOrText, 'job.json'), 'utf8'));
  delete job.sloppyWork;
  delete job.updatedAt;
  return job;
};
const refusals = (dir: string) => list(dig(JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8')), 'sloppyWork')).map((e) => [dig(e, 'kind'), dig(e, 'detail')]);
const sloppyOf = (r: Repo, id: string) => present(r.state(id).sloppyWork).map((e) => [e.kind, e.stage, e.round, e.detail]);

test('a verdict is refused without the reviewer\'s written findings', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'No findings');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    const out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 1);
    assert.match(out.out, /review-1-code\.md is missing/);
    assert.deepEqual(sloppyOf(r, id), [['review-missing', 'review', 1, 'code']]);
  } finally { r.cleanup(); }
});

test('no spec, or a spec with no criteria, stops the gate for a human and spec-done refuses it (#38)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'No spec');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    for (const [spec, message, to] of [[null, /spec\.md is missing from the job folder/, 'build'], ['# Spec\n', /spec\.md has no numbered acceptance criteria/, 'spec']] satisfies [string | null, RegExp, string][]) {
      if (spec === null) rmSync(join(r.root, 'factory', 'jobs', id, 'spec.md')); else r.jobFile(id, 'spec.md', spec);
      assert.match(r.job('gate', id).out, /Gate stopped/);
      const s = r.state(id);
      assert.match(jobText(r, id, 'gate-1.md'), message);
      assert.deepEqual([s.stage, s.waitingFor, s.gateFailures, present(present(s.mistakes).at(-1)).stage, present(present(s.mistakes).at(-1)).kind], ['needs-human', null, 0, 'spec', 'gate-spec']);
      assert.deepEqual(s.gateSignatures, [], 'a spec problem is not a gate failure');
      assert.ok(present(s.blockedReason).endsWith(`Send it back: feedback ${id} "<guidance>" --to spec.`), present(s.blockedReason));
      assert.deepEqual(s.sloppyWork, [], "a spec problem is not the builder's sloppy work");
      assert.equal(r.job('feedback', id, 'write the spec', '--to', to).code, 0);
    }
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, r.state(id).stage], [1, 'spec']);
    assert.match(refused.out, /spec\.md has no numbered acceptance criteria/);
    assert.deepEqual(sloppyOf(r, id), [['spec-no-criteria', 'spec', 1, undefined]]);
  } finally { r.cleanup(); }
});

test('the gate fails a build note that does not prove every criterion with a committed file', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Prove it');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    const gateFile = () => jobText(r, id, 'gate-1.md');
    rmSync(join(r.root, 'factory', 'jobs', id, 'build-1.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(gateFile(), /The build note \(build-1\.md in .+\) does not prove every acceptance criterion\. Fix what is listed under "Acceptance criteria evidence"\./);
    assert.match(gateFile(), /build-1\.md is missing, so no criterion is accounted for/);
    assert.doesNotMatch(gateFile(), /## Checks/, 'the checks do not run');
    const sloppy = () => present(r.state(id).sloppyWork).map((e) => [e.kind, e.detail]);
    assert.deepEqual(sloppy(), [['build-note-missing', undefined]]);
    assert.equal(present(present(r.state(id).mistakes).at(-1)).kind, 'gate-failure');

    r.jobFile(id, 'spec.md', '# Spec\n\n## Acceptance criteria\n- AC1: a.txt exists.\n');
    r.jobFile(id, 'build-1.md', '## Acceptance criteria\n- AC1: met. Proven by `./b.txt`.\n');
    writeFileSync(join(worktreeOf(r.state(id)), 'b.txt'), 'untracked\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(gateFile(), /AC1 cites `b\.txt`, which is not a committed file/, 'an untracked file is not evidence');
    assert.deepEqual(sloppy(), [['build-note-missing', undefined], ['cited-file-missing', 'AC1']]);

    rmSync(join(worktreeOf(r.state(id)), 'b.txt'));
    r.jobFile(id, 'build-1.md', '## Acceptance criteria\n- AC1: met. Proven by `./a.txt`.\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.match(gateFile(), /\| AC1 \| proven \| `a\.txt` \|/);
    assert.deepEqual(sloppy(), [['build-note-missing', undefined], ['cited-file-missing', 'AC1']], 'a passing gate adds nothing');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- note-check: the gate's build-note check as a command (#217)

const SPEC_A = '# Spec\n\n## Acceptance criteria\n- [ ] AC1: a.txt exists.\n';
const NOTE_B = '# Build, round 1\n\n## Acceptance criteria\n- AC1: met. Proven by `./b.txt`.\n';
const NOTE_A = NOTE_B.replace('./b.txt', './a.txt');
const NOTE_DIRTY = 'Uncommitted changes in the worktree. Commit everything, then run note-check again: the gate reads HEAD and fails a dirty worktree.';
const noteProblems = (n: number) => `ERROR: build-1.md has ${n} problem(s), listed above. Fix them, commit, and run note-check again.`;

// A job in build, round 1, with a.txt committed in its worktree, SPEC_A and NOTE_B in its folder.
function noteCheckJob(r: Repo, title: string) {
  const id = toBuild(r, title);
  specDone(r, id);
  r.commit(id, 'a.txt', 'v1\n');
  r.jobFile(id, 'spec.md', SPEC_A);
  r.jobFile(id, 'build-1.md', NOTE_B);
  return id;
}

// gate-1.md from its "## Acceptance criteria evidence" line up to the next "## " line or the end, trailing white space removed.
function gateEvidence(r: Repo, id: string) {
  const lines = jobText(r, id, 'gate-1.md').split('\n');
  const from = lines.indexOf('## Acceptance criteria evidence');
  assert.ok(from >= 0, 'gate-1.md has an evidence section');
  const to = lines.findIndex((l, i) => i > from && l.startsWith('## '));
  return lines.slice(from, to < 0 ? undefined : to).join('\n').trimEnd();
}

// Every file in the job folder, by name, with its contents.
const jobFolder = (r: Repo, id: string) => Object.fromEntries(readdirSync(join(r.root, 'factory', 'jobs', id)).sort().map((f) => [f, jobText(r, id, f)]));
const wtGit = (r: Repo, id: string, ...args: string[]) => execFileSync('git', args, { cwd: worktreeOf(r.state(id)), encoding: 'utf8' });

test('note-check prints the evidence section the gate then writes, for a failing and a passing note, and writes nothing (#217 AC1-AC3)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check parity');
    const failing = r.job('note-check', id);
    assert.equal(failing.code, 1, failing.out);
    assert.equal(failing.out.split('\n')[0], `note-check ${id}: build-1.md against main...HEAD (${worktreeHead(r, id).slice(0, 7)})`);
    assert.ok(failing.out.includes('| AC1 | unproven | `b.txt` |'), failing.out);
    assert.ok(failing.out.includes('- AC1 cites `b.txt`, which is not a committed file. Commit it, or cite the right path.'), failing.out);
    assert.ok(failing.out.trimEnd().endsWith(noteProblems(1)), failing.out);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(failing.out.includes(gateEvidence(r, id)), `${gateEvidence(r, id)}\n---\n${failing.out}`);

    assert.equal(r.state(id).stage, 'build');
    r.jobFile(id, 'build-1.md', NOTE_A);
    const passing = r.job('note-check', id);
    assert.equal(passing.code, 0, passing.out);
    assert.ok(passing.out.includes('| AC1 | proven | `a.txt` |'), passing.out);
    assert.ok(passing.out.trimEnd().endsWith("No problems: build-1.md passes the gate's build-note check."), passing.out);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(passing.out.includes(gateEvidence(r, id)), `${gateEvidence(r, id)}\n---\n${passing.out}`);

    assert.equal(r.state(id).stage, 'review');
    const before = { folder: jobFolder(r, id), status: wtGit(r, id, 'status', '--porcelain'), head: worktreeHead(r, id) };
    assert.equal(before.status, '');
    assert.equal(r.job('note-check', id).code, 0);
    assert.deepEqual({ folder: jobFolder(r, id), status: wtGit(r, id, 'status', '--porcelain'), head: worktreeHead(r, id) }, before);
  } finally { r.cleanup(); }
});

test('note-check reports a missing build note, and a missing or criterion-less spec as the one problem (#217 AC4, AC5)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check missing');
    rmSync(join(r.root, 'factory', 'jobs', id, 'build-1.md'));
    let out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('build-1.md is missing, so no criterion is accounted for.'), out.out);
    assert.ok(out.out.includes('- build-1.md is missing. Write it in the format in the builder instructions.'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);

    r.jobFile(id, 'build-1.md', NOTE_A);
    rmSync(join(r.root, 'factory', 'jobs', id, 'spec.md'));
    out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('- spec.md is missing from the job folder, so the build has nothing to prove.'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);

    r.jobFile(id, 'spec.md', '# Spec\n');
    out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('- spec.md has no numbered acceptance criteria (a "## Acceptance criteria" section with items AC1, AC2, …), so the build has nothing to prove.'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);
  } finally { r.cleanup(); }
});

test('note-check counts a dirty worktree as a problem, even when the evidence passes on the index (#217 AC6)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check dirty');
    writeFileSync(join(worktreeOf(r.state(id)), 'b.txt'), 'staged\n');
    wtGit(r, id, 'add', 'b.txt');
    let out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('| AC1 | proven | `b.txt` |'), out.out);
    assert.ok(out.out.split('\n').includes(NOTE_DIRTY), out.out);
    assert.ok(!out.out.includes('No problems:'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);

    wtGit(r, id, 'reset', '-q', '--', 'b.txt');
    assert.equal(wtGit(r, id, 'status', '--porcelain'), '?? b.txt\n');
    out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.split('\n').includes(NOTE_DIRTY), out.out);
    assert.ok(out.out.includes('| AC1 | unproven | `b.txt` |'), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(2)), out.out);
  } finally { r.cleanup(); }
});

test('note-check refuses an unknown job and a job without a worktree, printing only the error (#217 AC7)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check refusals');
    const before = jobText(r, id, 'job.json');
    assert.deepEqual(r.job('note-check', 'no-such-job'), { code: 1, out: 'ERROR: No job matches "no-such-job". Run: node factory/bin/job.mjs list\n' });
    assert.equal(jobText(r, id, 'job.json'), before);
    r.g('worktree', 'remove', '--force', worktreeOf(r.state(id)));
    assert.deepEqual(r.job('note-check', id), { code: 1, out: `ERROR: Job ${id} has no worktree, so there is no build to check.\n` });
    assert.equal(jobText(r, id, 'job.json'), before);
  } finally { r.cleanup(); }
});

test('help lists note-check directly after pr-preview, in the description column (#217 AC8)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const column = present(lines.find((l) => l.startsWith('  queue '))).indexOf('What is running');
    const at = lines.findIndex((l) => l.startsWith('  pr-preview <job> '));
    assert.equal(lines[at + 1], `${'  note-check <job>'.padEnd(column)}Check build-<round>.md and the commit trailers as the gate will, against the worktree's HEAD; exits 1 on any problem`);
  } finally { r.cleanup(); }
});

test('job.mjs calls checkBuildNote in one place, and runGate gathers no note input itself (#217 AC9)', () => {
  const source = ['job.mts', ...readdirSync(resolve(dirname(JOB), '../cli/job')).filter((n) => n.endsWith('.mts')).sort().map((n) => `job/${n}`)].map((n) => readFileSync(resolve(dirname(JOB), '../cli', n), 'utf8')).join('\n').replace(/\r\n/g, '\n');
  assert.equal(source.split('checkBuildNote(').length - 1, 1);
  const runGate = source.slice(source.indexOf('function runGate('), source.indexOf('\n}\n', source.indexOf('function runGate(')));
  for (const text of ['checkBuildNote(', "git(['ls-files'", "'--name-status'"]) assert.ok(!runGate.includes(text), text);
});

test('note-check does not merge a moved base, so it can fail a citation the gate then proves (#217 AC13)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check moved base');
    onMain(r, 'b.txt', 'b\n');
    const head = worktreeHead(r, id);
    const out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes('| AC1 | unproven | `b.txt` |'), out.out);
    assert.equal(worktreeHead(r, id), head);
    assert.ok(!existsSync(join(worktreeOf(r.state(id)), 'b.txt')));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(gateEvidence(r, id).includes('| AC1 | proven | `b.txt` |'), gateEvidence(r, id));
  } finally { r.cleanup(); }
});

test('a verdict its review contradicts, or a review that checked nothing, is refused and changes nothing', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Contradiction');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    r.jobFile(id, 'review-1-code.md', '# Review, round 1: FAIL\n\n## What I checked\n\nRESULT: verdict=fail\n');
    const before = jobText(r, id, 'job.json');
    const out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 1);
    assert.match(out.out, /heading says FAIL, but the verdict being recorded is pass/);
    assert.match(out.out, /no "## What I checked" section with anything in it/);
    assert.match(out.out, /Re-run the code reviewer, or record the verdict its file states\./);
    assert.deepEqual(unrecorded(jobText(r, id, 'job.json')), unrecorded(before));
    assert.deepEqual(sloppyOf(r, id), [['review-refused', 'review', 1, 'code: verdict-contradicts-heading, nothing-checked']]);
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual(Object.keys(sloppyWork.byStage), ['spec', 'build', 'grill', 'review']);
    assert.deepEqual([sloppyWork.byStage.review, sloppyWork.byKind], [{ occurrences: 1, visits: 1, rate: 1 }, { 'review-refused': 1 }]);
  } finally { r.cleanup(); }
});

test('intake and approve are refused until their agent has written its file', () => {
  const r = makeRepo();
  try {
    const id = createJob(r, '--title', 'No intake', '--no-setup').id;
    let before = jobText(r, id, 'job.json');
    const intake = r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--reason', 'fine');
    assert.equal(intake.code, 1);
    assert.match(intake.out, /intake\.md is missing from .+\. The intake agent must write it before the job is accepted\./);
    assert.equal(jobText(r, id, 'job.json'), before);

    const ap = toApprove(r, 'No decision', 'a.txt', 'a\n');
    rmSync(join(r.root, 'factory', 'jobs', ap, 'decision.md'));
    before = jobText(r, ap, 'job.json');
    const approve = r.job('approve', ap, '--decision', 'merge', '--reason', 'ok');
    assert.equal(approve.code, 1);
    assert.match(approve.out, /decision\.md is missing from .+\. The approver must write it before its recommendation is recorded\./);
    assert.equal(jobText(r, ap, 'job.json'), before);
  } finally { r.cleanup(); }
});

test('a gate that ran no checks passes, but the job never auto-merges', () => {
  const r = makeRepo({ checks: [] });
  try {
    const id = toApprove(r, 'Unchecked', 'a.txt', 'a\n');
    assert.equal(present(r.state(id).lastGate).none, true);
    assert.deepEqual(present(r.state(id).lastGate).skipped, []);
    assert.match(present(r.state(id).blockedReason), /The gate ran no checks, so nothing verified this build/);
  } finally { r.cleanup(); }
});

test('high-pain work stops for human plan review before any code is written', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change the schema', ['--risk', 'medium', '--pain', 'high', '--surfaces', 'data'], 'feature');
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa', 'security', 'privacy', 'architecture']);
    assert.match(specDone(r, id).out, /Waiting for a human to approve the plan/);
    assert.equal(r.state(id).stage, 'needs-human');
    assert.equal(r.state(id).waitingFor, 'plan');
    assert.equal(r.state(id).blockedReason, 'Plan review: read spec.md and approve it, or give feedback, before any code is written.');

    assert.equal(r.job('feedback', id, 'use', 'a', 'separate', 'table').code, 0);
    assert.equal(r.state(id).stage, 'spec', 'feedback sends the plan back to the spec agent');
    specDone(r, id);
    assert.equal(r.job('approve-human', id).code, 0);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

test('design triggers: intake accept forces the design stage from the issue title and body, never its URL (#115 AC11)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  const SCHEMA = { title: 'Add a schema change', body: 'Orders need a status.' };
  const PLAIN = { title: 'Rename the orders page', body: 'Plain copy change.' };
  const url = (repo: string, n: number) => `https://example.invalid/${repo}/issues/${n}`;
  const accept = (n: number, issue: Rec, surfaces = 'logic', before: (id: string) => void = () => {}) => {
    h.host({ issue: { number: n, url: url('o/r', n), ...issue } });
    const id = createJob(r, String(n), '--no-setup').id;
    before(id);
    r.jobFile(id, 'intake.md', '# Intake\n');
    const out = r.job('intake', id, '--decision', 'accept', '--type', 'feature', '--risk', 'low', '--surfaces', surfaces, '--reason', 'fine');
    assert.equal(out.code, 0, out.out);
    return { id, s: r.state(id), comment: h.log().split('\n').filter((l) => l.startsWith(`issue comment ${n} --body `) && l.includes('accepted as')).at(-1) ?? '' };
  };
  const issueMd = (id: string) => join(r.root, 'factory', 'jobs', id, 'issue.md');
  try {
    const seven = accept(7, SCHEMA);
    assert.deepEqual([seven.s.stage, seven.s.planReview, present(seven.s.plan).designTriggers], ['design', true, [{ kind: 'keyword', match: 'schema change', by: 'issue' }]]);
    assert.ok(seven.comment.includes('Design forced by rule: keyword "schema change".'), seven.comment);
    assert.ok(jobText(r, seven.id, 'brief.md').split(/\r?\n/).includes('- **Design forced by:** keyword "schema change"'));

    const eight = accept(8, PLAIN);
    assert.ok(eight.comment.endsWith('→ approve.'), eight.comment);
    assert.ok(!eight.comment.includes('Design forced by'), eight.comment);

    // The URL line names a repository called schema-change: it is removed before the keywords are matched.
    const eleven = accept(11, { ...PLAIN, url: url('acme/schema-change', 11) });
    assert.match(jobText(r, eleven.id, 'issue.md'), /acme\/schema-change/);
    assert.deepEqual([Object.hasOwn(present(eleven.s.plan), 'designTriggers'), eleven.s.stage], [false, 'spec']);
    assert.ok(!eleven.comment.includes('Design forced by'), eleven.comment);

    // issue.md missing (null) or a directory (false): no keyword is read, and the rated surface still fires.
    const nine = accept(9, SCHEMA, 'data', (id) => rmSync(issueMd(id)));
    const ten = accept(10, SCHEMA, 'data', (id) => { rmSync(issueMd(id)); mkdirSync(issueMd(id)); });
    for (const { s } of [nine, ten]) assert.deepEqual(present(s.plan).designTriggers, [{ kind: 'surface', match: 'data', by: 'classification' }], s.id);

    // A local job has no URL, so nothing is removed and its title is read.
    const local = createJob(r, '--title', SCHEMA.title, '--body', SCHEMA.body, '--no-setup').id;
    assert.equal(r.state(local).url, null);
    r.jobFile(local, 'intake.md', '# Intake\n');
    assert.equal(r.job('intake', local, '--decision', 'accept', '--type', 'feature', '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine').code, 0);
    const s = r.state(local);
    assert.deepEqual([s.stage, s.planReview, present(s.plan).designTriggers], ['design', true, [{ kind: 'keyword', match: 'schema change', by: 'issue' }]]);
  } finally { r.cleanup(); }
});

test('protected paths escalate to a human, who can then approve the merge', () => {
  const r = makeRepo({ approval: { auditRate: 0, autoMerge: true, escalatePaths: ['**/billing/**'] } });
  try {
    const id = toBuild(r, 'Touch billing');
    specDone(r, id);
    mkdirSync(join(worktreeOf(r.state(id)), 'billing'));
    r.commit(id, 'billing/price.txt', '10\n');
    r.job('gate', id);
    assert.match(present(passReviews(r, id)).out, /Escalated to a human by the rules; the approver did not run\./);
    assert.match(present(r.state(id).blockedReason), /Touches protected paths: billing\/price\.txt/);
    assert.equal(existsSync(join(r.root, 'billing', 'price.txt')), false, 'nothing merged yet');

    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    assert.equal(r.state(id).mergedBy, 'human');
    assert.equal(existsSync(join(r.root, 'billing', 'price.txt')), true);
  } finally { r.cleanup(); }
});

// #275: when a rule already needs a human, the last verdict escalates without the approver.
const NOTES_REASON = 'Touches protected paths: factory/notes.txt';
const RULES_ESCALATED = 'All reviewers passed. Escalated to a human by the rules; the approver did not run.';
const decisionPath = (r: Repo, id: string) => join(r.root, 'factory', 'jobs', id, 'decision.md');

// A job whose commit adds factory/notes.txt, built and gated; `issue` gives it a pull request under makeHost.
function toNotesReview(r: Repo, issue: string | number = 'Write notes') {
  const id = toBuild(r, issue);
  specDone(r, id);
  r.commit(id, 'factory/notes.txt', 'notes\n');
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  return id;
}

// The job after feedback, round 2: factory/notes.txt is gone and a.txt is committed, gated.
function reworkWithoutNotes(r: Repo, id: string) {
  assert.equal(r.job('feedback', id, 'drop', 'the', 'notes').code, 0);
  assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 2]);
  rmSync(join(worktreeOf(r.state(id)), 'factory', 'notes.txt'));
  r.commit(id, 'a.txt', 'a\n');
  assert.match(r.job('gate', id).out, /Gate PASSED/);
}

test('approver skip: a protected path escalates at the last verdict, with the factory\'s decision.md, and approve-human merges (#275 AC10, AC11)', () => {
  const r = makeRepo();
  try {
    const id = toNotesReview(r);
    const out = present(passReviews(r, id));
    assert.ok(out.out.includes(RULES_ESCALATED), out.out);
    assert.ok(!out.out.includes('factory-approver'), out.out);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.equal(s.blockedReason, `Approval needed: ${NOTES_REASON}. The approver did not run: the rules already need a human.`);
    assert.deepEqual(s.history.slice(-3).map((h) => h.stage), ['review', 'approve', 'needs-human']);
    assert.equal(jobText(r, id, 'decision.md'), renderCodeDecision(s, [NOTES_REASON]));
    const { at, ...approval } = present(s.approval);
    assert.deepEqual(approval, { decidedBy: 'code', recommendation: null, reason: '', escalations: [NOTES_REASON], round: 1 });
    assert.equal(new Date(present(at)).toISOString(), at);
    refuses(r, id, 'approve', id, '--decision', 'merge');

    assert.match(r.job('approve-human', id).out, /Merged \(human\)/);
    assert.equal(r.state(id).mergedBy, 'human');
    assert.equal(existsSync(join(r.root, 'factory', 'notes.txt')), true);
  } finally { r.cleanup(); }
});

test('approver skip: a round no rule holds runs the approver, with the factory\'s decision.md and record gone (#275 AC12, AC13)', () => {
  const r = makeRepo();
  try {
    const id = toNotesReview(r);
    passReviews(r, id);
    assert.ok(isCodeDecision(jobText(r, id, 'decision.md')));
    reworkWithoutNotes(r, id);
    const out = present(passReviews(r, id));
    assert.ok(out.out.includes('All reviewers passed.') && !out.out.includes(RULES_ESCALATED), out.out);
    const s = r.state(id);
    assert.equal(s.stage, 'approve');
    assert.match(r.job('next', id).out, /NEXT: delegate to agent "factory-approver"/);
    assert.equal(existsSync(decisionPath(r, id)), false, 'the code-written decision.md was removed');
    assert.equal(Object.hasOwn(s, 'approval'), false);

    r.jobFile(id, 'decision.md', '# Decision\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const { at, ...approval } = present(r.state(id).approval);
    assert.deepEqual(approval, { decidedBy: 'approver', round: 2, recommendation: 'merge', reason: 'ok', escalations: [] });
  } finally { r.cleanup(); }
});

test('approver skip: a failed push before the decision leaves no stale code-written decision.md (#275 AC12a)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toNotesReview(r, 7);
    passReviews(r, id);
    assert.ok(isCodeDecision(jobText(r, id, 'decision.md')));
    assert.equal(present(r.state(id).approval).decidedBy, 'code');
    reworkWithoutNotes(r, id);
    r.g('remote', 'set-url', 'origin', join(h.origin, 'missing'));
    passReviews(r, id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'review']);
    assert.match(present(s.blockedReason), /^Push refused: /);
    assert.equal(existsSync(decisionPath(r, id)), false);
    assert.equal(Object.hasOwn(s, 'approval'), false);
  } finally { r.cleanup(); }
});

test('approver skip: approve refuses a decision.md the factory wrote (#275 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Write a', 'a.txt', 'a\n');
    assert.equal(r.state(id).stage, 'approve');
    r.jobFile(id, 'decision.md', `${CODE_DECISION_TITLE}\n`);
    const out = refuses(r, id, 'approve', id, '--decision', 'merge', '--reason', 'ok');
    assert.ok(out.includes('decision.md was written by the factory, not the approver. The approver must write its own decision.md before its recommendation is recorded.'), out);
  } finally { r.cleanup(); }
});

test('approver skip: a decision.md the factory cannot write still escalates (#275 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toNotesReview(r);
    mkdirSync(decisionPath(r, id));
    passReviews(r, id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.approval).decidedBy], ['needs-human', 'approval', 'approve', 'code']);
    assert.match(present(s.blockedReason), /^Approval needed: Touches protected paths: factory\/notes\.txt\. The approver did not run: the rules already need a human\. decision\.md could not be written \([A-Z]+\)\.$/);
  } finally { r.cleanup(); }
});

test('commands refuse to run out of order', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Out of order');
    const out = r.job('approve', id, '--decision', 'merge');
    assert.equal(out.code, 1);
    assert.match(out.out, /is in "spec", but this command needs: approve/);
    assert.equal(r.job('intake', id, '--decision', 'accept', '--risk', 'low').code, 1);
  } finally { r.cleanup(); }
});

test('intake can reject, and the queue reports free slots', () => {
  const r = makeRepo({ concurrency: 2 });
  try {
    const id = createJob(r, '--title', 'Bad idea', '--no-setup').id;
    assert.equal(JSON.parse(r.job('queue').out).freeSlots, 1);
    r.job('intake', id, '--decision', 'reject', '--reason', 'out of scope');
    assert.equal(r.state(id).stage, 'rejected');
    assert.equal(existsSync(worktreeOf(r.state(id))), false);
    assert.equal(JSON.parse(r.job('queue').out).freeSlots, 2);
  } finally { r.cleanup(); }
});

test('list and queue flag a job whose current build visit has run past three typical visits (#91)', () => {
  const r = makeRepo();
  try {
    const a = toBuild(r, 'Stuck in build');
    specDone(r, a);
    const b = toBuild(r, 'Building fine');
    specDone(r, b);
    assert.deepEqual([r.state(a).stage, r.state(b).stage], ['build', 'build']);
    // A's three closed build visits are 10 min each, and its current one is 200 min 30 s old.
    const t = Date.now();
    const ago = (stage: string, minutes: number) => ({ stage, at: new Date(t - minutes * 60_000).toISOString() });
    const stuck = r.state(a);
    stuck.history = [ago('intake', 260), ago('build', 240), ago('gate', 230), ago('build', 228), ago('gate', 218), ago('build', 216), ago('gate', 206), ago('build', 200.5)];
    writeFileSync(join(r.root, 'factory', 'jobs', a, 'job.json'), JSON.stringify(stuck));
    const lines = r.job('list').out.split(/\r?\n/);
    const lineOf = (id: string) => present(lines.find((l) => l.includes(` ${id} `)));
    assert.ok(lineOf(a).endsWith('  stalled? 3h 20m in build, typical 10m 0s'), lineOf(a));
    assert.ok(!lineOf(b).includes('stalled?'), lineOf(b));

    const running = list(dig(JSON.parse(r.job('queue').out), 'running'));
    const entryOf = (id: string) => present(running.find((j) => dig(j, 'id') === id));
    assert.deepEqual(Object.keys(entryOf(a)), ['id', 'stage', 'round', 'next', 'step', 'stalled']);
    assert.deepEqual(entryOf(a), { id: a, stage: 'build', round: stuck.round, next: dig(entryOf(a), 'next'), step: dig(entryOf(a), 'step'), stalled: true });
    assert.equal(typeof dig(entryOf(a), 'next'), 'string');
    assert.equal(dig(entryOf(b), 'stalled'), false);
  } finally { r.cleanup(); }
});

test('next --json prints the step as data, and queue carries it and a live headless run (#120 AC6, AC7)', () => {
  const r = makeRepo();
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    const { id } = createJob(r, '--title', 'Data step', '--no-setup');
    const printed = r.job('next', id, '--json');
    assert.equal(printed.code, 0, printed.out);
    const next = JSON.parse(printed.out);
    assert.deepEqual(Object.keys(next), ['id', 'stage', 'round', 'step']);
    assert.deepEqual([next.id, next.stage, next.step.kind, next.step.tasks[0].agent, next.step.jobDir], [id, 'intake', 'agents', 'factory-intake', join(r.root, 'factory', 'jobs', id)]);
    assert.match(r.job('next', id).out, /^\[\S+\] stage=intake round=1\r?\nNEXT: delegate to agent "factory-intake"/);
    assert.equal(r.job('next', 'no-such-job', '--json').code, 1);
    const lock = (text: string) => { mkdirSync(join(r.root, '.factory'), { recursive: true }); writeFileSync(join(r.root, '.factory', 'runner.lock'), text); };
    const queue = () => JSON.parse(r.job('queue').out);
    const q = queue();
    assert.deepEqual(Object.keys(q.running[0]), ['id', 'stage', 'round', 'next', 'step', 'stalled']);
    assert.deepEqual(q.running[0].step, next.step);
    assert.ok(!Object.hasOwn(q, 'runner'));
    lock(JSON.stringify({ pid: sleeper.pid, at: '2026-12-13T10:00:00.000Z', children: [] }));
    const held = queue();
    assert.deepEqual(held.runner, { pid: sleeper.pid, since: '2026-12-13T10:00:00.000Z' });
    assert.equal(Object.keys(held).at(-1), 'runner');
    for (const text of ['{', JSON.stringify({ pid: 2 ** 30, children: [] }), JSON.stringify({ pid: 2 ** 30, children: [sleeper.pid] })]) {
      lock(text);
      assert.ok(!Object.hasOwn(queue(), 'runner'), text);
    }
  } finally { sleeper.kill(); r.cleanup(); }
});

test('spec check: gaps the builder can close go to build in builder-gaps.md, with no spec round (#399)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Builder gaps', undefined, 'feature');
    r.job('spec-done', id);
    r.jobFile(id, 'grill-1.md', READABLE_GRILL.replace('**Needs a human:** no', '**Needs a human:** no\n  **Builder can close:** yes'));
    const out = r.job('grill', id, '--result', 'revise', '--summary', 'one small gap');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /only gaps the builder can close: see builder-gaps\.md/);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['build', 1], 'no further spec round');
    const gaps = jobText(r, id, 'builder-gaps.md');
    assert.match(gaps, /^# Gaps the builder closes\n/);
    assert.match(gaps, /\n## G1\.1\n\n- \*\*Gap:\*\* what an empty list returns\.\n/);
  } finally { r.cleanup(); }
});

test('spec check: gaps go back to the spec writer, then to a human when they persist', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Vague feature', undefined, 'feature');
    assert.equal(r.job('grill', id, '--result', 'clear').code, 1, 'cannot grill before the spec is written');
    assert.deepEqual(sloppyOf(r, id), [], 'a grill in the wrong stage records nothing');
    r.job('spec-done', id);
    assert.match(r.job('grill', id, '--result', 'revise').out, /grill-1\.md is missing/);
    assert.deepEqual(sloppyOf(r, id), [['grill-missing', 'grill', 1, 'spec round 1']]);

    assert.match(specDone(r, id, 'revise').out, /gaps the spec writer can close/);
    assert.equal(r.state(id).stage, 'spec');
    assert.equal(r.state(id).specRound, 2);

    assert.match(specDone(r, id, 'revise').out, /questions for a human/, 'second failed check stops the loop');
    assert.equal(r.state(id).stage, 'needs-human');
    assert.equal(r.state(id).waitingFor, 'answers');
    assert.match(present(r.state(id).blockedReason), /still has gaps after 2 attempts/);
  } finally { r.cleanup(); }
});

test('spec check: a human can answer the questions or accept the recommendations', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Needs a decision', undefined, 'feature');
    assert.match(specDone(r, id, 'ask').out, /questions for a human/);
    assert.equal(r.state(id).waitingFor, 'answers');

    assert.match(r.job('approve-human', id).out, /Recommended answers accepted/);
    assert.equal(r.state(id).stage, 'spec');
    assert.equal(r.state(id).specRound, 2);
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', id, 'feedback-1.md'), 'utf8'), /accepted every recommended answer in grill-1\.md/);

    assert.match(specDone(r, id, 'ask').out, /questions for a human/);
    r.job('feedback', id, '1:', 'option', 'B');
    assert.equal(r.state(id).stage, 'spec');
    assert.equal(r.state(id).specRound, 3);
    assert.match(specDone(r, id).out, /Spec check passed/);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

test('human corrections (#469): a person fixing a merged job\'s lines is recorded once and sends the job to the retro', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Write rules', 'rules.txt', 'alpha rule one\nbeta rule two\ngamma rule three\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'clean').out, /Merged/);
    assert.equal(r.state(id).learn, 'none');
    assert.equal(r.job('corrections').out.trim(), 'No new human corrections of merged jobs.');
    // A person's commit a minute after the merge: two of the job's three lines changed, and an unrelated file.
    const later = new Date(Date.now() + 60000).toISOString();
    writeFileSync(join(r.root, 'rules.txt'), 'alpha rule one\nbeta rule TWO\ngamma rule THREE\n');
    writeFileSync(join(r.root, 'other.txt'), 'unrelated\n');
    r.g('add', '-A');
    execFileSync('git', ['commit', '-q', '-m', 'Fix the rules'], { cwd: r.root, env: { ...process.env, GIT_AUTHOR_DATE: later, GIT_COMMITTER_DATE: later } });
    const fix = r.g('rev-parse', 'HEAD').trim();
    const out = r.job('corrections');
    assert.equal(out.code, 0, out.out);
    assert.equal(out.out.trim(), `Job ${id}: 1 human correction(s) recorded (${fix.slice(0, 12)}); it goes back to the retro.`);
    const s = r.state(id);
    assert.deepEqual(present(s.corrections).map(({ sha, files, lines, focus }) => ({ sha, files, lines, focus })), [{ sha: fix, files: ['rules.txt'], lines: 2, focus: 1 }]);
    assert.deepEqual(present(s.mistakes).filter((m) => m.kind === 'human-correction').map((m) => [m.stage, m.detail]), [['build', `${fix.slice(0, 12)} changed 2 line(s) this job added, in rules.txt`]]);
    assert.equal(s.learn, 'pending');
    assert.equal(r.job('corrections').out.trim(), 'No new human corrections of merged jobs.', 'recorded once');
    assert.deepEqual(JSON.parse(r.job('stats').out).corrections, { merged: 1, corrected: 1, commits: 1, lines: 2 });
  } finally { r.cleanup(); }
});

test('project profile (#470): a job gets profile.md once, from its base, and every brief points to it; maxBytes 0 writes none', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Profile a job');
    const dir = join(r.root, 'factory', 'jobs', id);
    const profile = readFileSync(join(dir, 'profile.md'), 'utf8');
    assert.match(profile, /^# Project profile\n/);
    assert.match(profile, /## Checks the gate runs\n/);
    assert.match(profile, /## Commit subjects\n\n/);
    for (const name of readdirSync(dir).filter((n) => /^brief(?:-[a-z]+)?\.md$/.test(n))) assert.match(readFileSync(join(dir, name), 'utf8'), /\n## Project profile\n\n`profile\.md` in this folder/, name);
    writeFileSync(join(dir, 'profile.md'), 'kept\n');
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(readFileSync(join(dir, 'profile.md'), 'utf8'), 'kept\n', 'written once: a later brief does not rewrite it');
  } finally { r.cleanup(); }
  const off = makeRepo({ profile: { maxBytes: 0 } });
  try {
    const id = toBuild(off, 'No profile');
    const dir = join(off.root, 'factory', 'jobs', id);
    assert.equal(existsSync(join(dir, 'profile.md')), false);
    assert.doesNotMatch(readFileSync(join(dir, 'brief.md'), 'utf8'), /## Project profile/);
  } finally { off.cleanup(); }
});

test('spec size (#471): spec-done refuses a spec over specSize.ceiling with its largest sections, and accepts one over budget as sloppy work', () => {
  const base = `# Spec\n\n## Plan\nEdit \`src/a.js\`.\n${CRITERIA}`;
  const budget = Buffer.byteLength(base) + 500;
  const r = makeRepo({ specSize: { budget, ceiling: budget + 2000 } });
  try {
    const id = toBuild(r, 'Size a spec', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `${base}\n## Notes\n\n${'n'.repeat(3000)}\n`);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /the Spec size check/);
    assert.match(refused.out, new RegExp(`over the ${budget + 2000}-byte ceiling \\(specSize\\.ceiling; the budget is ${budget}\\)\\..*Largest sections: Notes \\d+`));
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'spec-size']]);
    assert.equal(r.state(id).stage, 'spec');

    r.jobFile(id, 'spec.md', `${base}\n## Notes\n\n${'n'.repeat(1000)}\n`);
    const accepted = r.job('spec-done', id);
    assert.equal(accepted.code, 0, accepted.out);
    assert.match(accepted.out, new RegExp(`spec\\.md is \\d+ bytes, over the ${budget}-byte budget \\(specSize\\.budget\\), recorded as sloppy work\\. Largest sections: Notes \\d+`));
    const [, over] = refusals(dir);
    assert.equal(present(over)[0], 'spec-over-budget');
    assert.match(str(present(over)[1]), /^\d+ bytes, spec round 1$/);
    assert.notEqual(r.state(id).stage, 'spec');
  } finally { r.cleanup(); }
});

test('spec size (#471): a spec under budget is accepted with no size line and nothing recorded', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Size a small spec', undefined, 'feature');
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nEdit \`src/a.js\`.\n${CRITERIA}`);
    const out = r.job('spec-done', id);
    assert.equal(out.code, 0, out.out);
    assert.doesNotMatch(out.out, /byte budget/);
    assert.equal((r.state(id).sloppyWork ?? []).some((e) => e.kind === 'spec-over-budget'), false);
  } finally { r.cleanup(); }
});

// Lesson L10: a spec naming a skip rule (afterGrill) with a Boundary probes section that passes.
const PROBED_SPEC = '# Spec\n\n## Plan\nChange `afterGrill`.\n\n## Boundary probes\n\n- S1: `<n:n> rows`\n\n| Probe | Input | Expected |\n|---|---|---|\n'
  + '| S1 missing | none | hold |\n| S1 twice | two | hold |\n| S1 stray | extra | hold |\n| n=0 | 0 rows | hold |\n| n=max | 9999 rows | pass |\n' + CRITERIA;
const PROBES_BEYOND = '## Probes beyond the spec\n\n| Probe | Input | Expected |\n|---|---|---|\n| n=-1 | -1 rows | hold |\n';

test('Boundary probes: spec-done refuses until the probes pass, grill needs a new probe, and a clear spec that broke goes back', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change a skip rule', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nChange \`afterGrill\`.\n${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10']]);
    assert.match(refused.out, /Lesson L10: the spec names afterGrill.*"## Boundary probes"/);
    assert.match(readFileSync(join(dir, 'probes-1.md'), 'utf8'), /Anchors that fired: afterGrill\.\n\n## Problems\n\n- Lesson L10[^\n]*\n\nThe format is under "Boundary probes" in `\.claude\/agents\/factory-spec\.md`/);
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    for (const result of ['clear', 'revise', 'ask']) {
      r.jobFile(id, 'grill-1.md', `# Spec check\n\nchecked\n\n${SECTIONS_CHECKED}`);
      const g = r.job('grill', id, '--result', result);
      assert.deepEqual([g.code, r.state(id).stage], [1, 'grill'], result);
      assert.match(g.out, /grill-1\.md needs a "## Probes beyond the spec"/);
    }
    const four = [['spec-checks-refused', 'L10'], ['grill-refused', 'probes beyond'], ['grill-refused', 'probes beyond, format'], ['grill-refused', 'probes beyond, format']];
    assert.deepEqual(refusals(dir), four);
    r.jobFile(id, 'grill-1.md', `# Spec check\n\n${SECTIONS_CHECKED}${PROBES_BEYOND}`);
    rmSync(join(dir, 'spec.md'));
    assert.match(r.job('grill', id, '--result', 'clear').out, /spec\.md is missing/);
    assert.deepEqual(refusals(dir), four, 'grill finding no spec.md records nothing');
    const broken = PROBED_SPEC.replace('| n=0 | 0 rows | hold |\n', '');
    r.jobFile(id, 'spec.md', broken);
    assert.match(r.job('grill', id, '--result', 'clear').out, /must address probes-1\.md/);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound, present(r.state(id).history.at(-1)).note], ['spec', 2, 'spec has gaps: see probes-1.md']);
    assert.match(readFileSync(join(dir, 'probes-1.md'), 'utf8'), /covers `n=0`/);
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'spec.md', PROBED_SPEC.replace('| n=max | 9999 rows | pass |\n', ''));
    r.jobFile(id, 'grill-2.md', `${SECTIONS_CHECKED}${PROBES_BEYOND}`);
    assert.match(r.job('grill', id, '--result', 'clear').out, /Boundary probes still fail\. See probes-2\.md/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers']);
    assert.match(present(r.state(id).blockedReason), /probes-2\.md/);
    assert.doesNotMatch(present(r.state(id).blockedReason), /grill-2\.md|Answer the questions/);
  } finally { r.cleanup(); }
});

test('spec check: grill refuses a revise or ask file the factory cannot read, and accepts it as clear', () => {
  const r = makeRepo();
  try {
    const header = 'grill-1.md is not in the format the factory reads (see "Output" in .claude/agents/factory-grill.md). Rewrite it; it has:';
    const problem = `- the spec check file has content the factory does not read under "## Claims checked": "${UNREADABLE_CLAIM}"`;
    const id = toBuild(r, 'Unreadable spec check', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'grill-1.md', UNREADABLE_GRILL);
    for (const result of ['revise', 'ask']) {
      const g = r.job('grill', id, '--result', result);
      assert.deepEqual([g.code, unrecorded(dir)], [1, unrecorded(before)], `${result}: refused, no state change but the record`);
      assert.ok(g.out.includes(`ERROR: ${header}\n${problem}\n`), `${result}: ${g.out}`);
      assert.deepEqual(g.out.split('\n').filter((l) => l.startsWith('- ')), [problem], `${result}: one problem`);
      for (const root of [r.root, tmpdir(), homedir()]) assert.ok(!g.out.includes(root), `${result}: no local root`);
    }
    const twoFormat = [['grill-refused', 'format'], ['grill-refused', 'format']];
    assert.deepEqual(refusals(dir), twoFormat);
    assert.match(r.job('grill', id, '--result', 'clear').out, /Spec check passed/, 'a clear file is not read');
    assert.deepEqual(refusals(dir), twoFormat, 'an accepted grill adds nothing');

    const ok = toBuild(r, 'Readable spec check', undefined, 'feature');
    assert.equal(r.job('spec-done', ok).code, 0);
    r.jobFile(ok, 'grill-1.md', READABLE_GRILL);
    const g = r.job('grill', ok, '--result', 'revise');
    assert.equal(g.code, 0, g.out);
    assert.match(g.out, /gaps the spec writer can close/);
    assert.deepEqual([r.state(ok).stage, r.state(ok).specRound], ['spec', 2]);

    const probed = toBuild(r, 'Readable spec check with probes', undefined, 'feature');
    r.jobFile(probed, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', probed).code, 0);
    r.jobFile(probed, 'grill-1.md', READABLE_GRILL);
    assert.equal(r.job('grill', probed, '--result', 'revise').code, 0, 'the Probes beyond row first([]) is new to PROBED_SPEC');

    const both = toBuild(r, 'Unreadable spec check without probes', undefined, 'feature');
    r.jobFile(both, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', both).code, 0);
    const bothDir = join(r.root, 'factory', 'jobs', both);
    const bothBefore = readFileSync(join(bothDir, 'job.json'), 'utf8');
    r.jobFile(both, 'grill-1.md', UNREADABLE_GRILL.slice(0, UNREADABLE_GRILL.indexOf('## Probes beyond the spec')));
    const refused = r.job('grill', both, '--result', 'revise');
    assert.deepEqual([refused.code, unrecorded(bothDir)], [1, unrecorded(bothBefore)], 'refused, no state change but the record');
    assert.deepEqual(refusals(bothDir), [['grill-refused', 'probes beyond, format']]);
    assert.match(refused.out, new RegExp(`^ERROR: grill-1\\.md needs a "## Probes beyond the spec"[^\\n]*\\n${header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n- [^\\n]+\\n$`));
  } finally { r.cleanup(); }
});

test('I/O trace: spec-done refuses a spec naming tryMerge without a trace, then with both checks failing, then passes', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change the merge flow', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const TRACE = '\n## I/O trace\n\n1. `tryMerge` pushes the branch.\n';
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`tryMerge\`.\n${CRITERIA}`);
    const traceOnly = r.job('spec-done', id);
    assert.deepEqual([traceOnly.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L14']]);
    assert.match(traceOnly.out, /spec\.md does not pass the I\/O trace check \(lesson L14\)\. Fix these, listed in probes-1\.md:\n- Lesson L14: the spec names tryMerge[^\n]*"## I\/O trace" section[^\n]*\n- No numbered step [^\n]*`tryMerge`/);
    assert.match(readFileSync(join(dir, 'probes-1.md'), 'utf8'), /^# I\/O trace, spec round 1: FAIL\n\nAnchors that fired: tryMerge\.\n\n## Problems\n\n- Lesson L14[^\n]*\n- No numbered step[^\n]*\n\nThe format is under "I\/O trace" in `\.claude\/agents\/factory-spec\.md`\.\n$/);
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`tryMerge\` and \`afterGrill\`.\n${CRITERIA}`);
    const both = r.job('spec-done', id);
    assert.deepEqual([both.code, unrecorded(dir)], [1, unrecorded(before)]);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L14'], ['spec-checks-refused', 'L10, L14']]);
    assert.match(both.out, /does not pass the Boundary probes check \(lesson L10\) and the I\/O trace check \(lesson L14\)\. Fix these, listed in probes-1\.md:\n- Lesson L10[^\n]*\n- Lesson L14[^\n]*\n- No numbered step/);
    assert.match(readFileSync(join(dir, 'probes-1.md'), 'utf8'), /^# Boundary probes, spec round 1: FAIL\n[\s\S]*\n\n# I\/O trace, spec round 1: FAIL\n\nAnchors that fired: tryMerge\./);
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`tryMerge\` and \`afterGrill\`.\n${TRACE}${CRITERIA}`);
    const probesOnly = r.job('spec-done', id);
    assert.match(probesOnly.out, /spec\.md does not pass the Boundary probes check \(lesson L10\)\. Fix these/);
    assert.doesNotMatch(probesOnly.out + readFileSync(join(dir, 'probes-1.md'), 'utf8'), /I\/O trace|L14/);
    const three = [['spec-checks-refused', 'L14'], ['spec-checks-refused', 'L10, L14'], ['spec-checks-refused', 'L10']];
    assert.deepEqual(refusals(dir), three);
    r.jobFile(id, 'spec.md', PROBED_SPEC.replace('Change `afterGrill`.', `Change \`afterGrill\` and \`tryMerge\`.\n${TRACE}`));
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), three, 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

// Plan callers (#221): a helper in a file the Plan names fires the rule anchors in that file that use it.
const joinLines = (...lines: string[]) => lines.join('\n');
const JOB_SRC = joinLines("const skipHelper = (job) => job.risk === 'low';", '', 'export function afterGrill(job) {', '  return skipHelper(job);', '}', '');
const JOB_TEST = joinLines('const skipHelper = (job) => true;', '', 'export function decideApproval(job) {', '  return skipHelper(job);', '}', '');
const JOB_SPEC = `# Spec\n\n## Plan\nChange \`skipHelper\` in \`src/rules.mjs\`, \`src/link.mjs\` and \`test/rules.test.mjs\`.\n${CRITERIA}`;
const CALLER_FIRED = 'Anchors that fired: afterGrill (uses skipHelper, which the Plan names; src/rules.mjs).';
// Writes `files` (path to text) into the job's worktree and stages them.
const stage = (r: Repo, id: string, files: Record<string, string>) => {
  const wt = worktreeOf(r.state(id));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(wt, path)), { recursive: true });
    writeFileSync(join(wt, path), text);
  }
  execFileSync('git', ['add', '-A'], { cwd: wt });
  return wt;
};

test('Plan callers: spec-done reads the tracked sources, skipping test paths, links and deleted files, and names the helper (#221 AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change a skip helper', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const wt = stage(r, id, { 'src/rules.mjs': JOB_SRC, 'test/rules.test.mjs': JOB_TEST, 'src/gone.mjs': JOB_SRC });
    let linked = true;
    try { symlinkSync('rules.mjs', join(wt, 'src', 'link.mjs')); } catch { linked = false; } // Windows without the symlink privilege
    if (linked) execFileSync('git', ['add', '-A'], { cwd: wt });
    rmSync(join(wt, 'src', 'gone.mjs'));
    r.jobFile(id, 'spec.md', JOB_SPEC);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1, refused.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10']]);
    assert.ok(refused.out.includes('- Lesson L10: the spec\'s Plan names skipHelper, which afterGrill uses in src/rules.mjs; these decide whether a job skips a human, a review or a stage. Add a "## Boundary probes" section'), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8').split('\n').filter(Boolean)[1], CALLER_FIRED);
    const listed = execFileSync('git', ['ls-files'], { cwd: wt, encoding: 'utf8' });
    if (linked) assert.ok(listed.indexOf('src/link.mjs') < listed.indexOf('src/rules.mjs'), 'the link is listed first');
    rmSync(wt, { recursive: true, force: true, maxRetries: 5 });
    const passed = r.job('spec-done', id);
    assert.deepEqual([passed.code, r.state(id).stage], [0, 'grill'], passed.out);
  } finally { r.cleanup(); }
});

test('Plan callers: the I/O trace check counts a name under Assumptions but not a helper the Plan names (#221 AC17)', () => {
  const r = makeRepo({ probes: { traceAnchors: ['pushStep'] } });
  try {
    const SRC_T = joinLines('function pushHelper(job) {', '  return job.branch;', '}', '', 'export function pushStep(job) {', '  return pushHelper(job);', '}', '');
    const SPEC_T = `# Spec: push faster\n\n## Plan\n\n1. Change \`pushHelper\` in \`src/flow.mjs\`.\n${CRITERIA}`;
    const id = toBuild(r, 'Change a push helper', undefined, 'feature');
    stage(r, id, { 'src/flow.mjs': SRC_T });
    r.jobFile(id, 'spec.md', SPEC_T);
    const passed = r.job('spec-done', id);
    assert.deepEqual([passed.code, r.state(id).stage], [0, 'grill'], passed.out);
    assert.ok(!existsSync(join(r.root, 'factory', 'jobs', id, 'probes-1.md')), 'no probes file');
    const parked = toBuild(r, 'Park a push step', undefined, 'feature');
    stage(r, parked, { 'src/flow.mjs': SRC_T });
    r.jobFile(parked, 'spec.md', `${SPEC_T}\n## Assumptions\n\n- \`pushStep\` is unchanged.\n`);
    const refused = r.job('spec-done', parked);
    assert.equal(refused.code, 1, refused.out);
    assert.ok(refused.out.includes('spec.md does not pass the I/O trace check (lesson L14).'), refused.out);
    assert.ok(readFileSync(join(r.root, 'factory', 'jobs', parked, 'probes-1.md'), 'utf8').startsWith('# I/O trace, spec round 1: FAIL\n\nAnchors that fired: pushStep.\n'));
  } finally { r.cleanup(); }
});

test('Plan callers: the grill backstop reads the worktree too, and sends a clear spec back (#221 AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Change a skip helper later', undefined, 'feature');
    r.jobFile(id, 'spec.md', JOB_SPEC);
    assert.deepEqual([r.job('spec-done', id).code, r.state(id).stage], [0, 'grill']);
    stage(r, id, { 'src/rules.mjs': JOB_SRC });
    r.jobFile(id, 'grill-1.md', `# Spec check\n\n${SECTIONS_CHECKED}`);
    assert.match(r.job('grill', id, '--result', 'clear').out, /must address probes-1\.md/);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 2]);
    assert.ok(readFileSync(join(r.root, 'factory', 'jobs', id, 'probes-1.md'), 'utf8').includes(CALLER_FIRED));
  } finally { r.cleanup(); }
});

// The self-check-missing message missingSelfCheck gives a spec whose only criterion is AC1.
const SELF_CHECK_MISSING = 'Add a "## Self-check" section: a table with the header | Criterion | Traced through | Excludes |, then |---|---|---|, and one row for each acceptance criterion (AC1) that names, in a code span, what its fixture and expected values were traced through (lesson L39). See "Self-check" in .claude/agents/factory-spec.md.';

test('Self-check: spec-done refuses a spec without the section, writes probes-1.md, and a traced spec moves on (#214 AC15, AC17)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Untraced spec', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `# Spec\n${UNTRACED_CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L39']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Self-check check (lesson L39). Fix these, listed in probes-1.md:\n- ${SELF_CHECK_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Self-check, spec round 1: FAIL', '', 'Applies to: every spec with acceptance criteria.', '', '## Problems', '',
      `- ${SELF_CHECK_MISSING}`, '', 'The format is under "Self-check" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L39']], 'a passing spec-done records nothing');

    const none = toBuild(r, 'No criteria', undefined, 'feature');
    const noneDir = join(r.root, 'factory', 'jobs', none);
    r.jobFile(none, 'spec.md', '# Spec\n\n## Plan\nChange `afterGrill`.\n');
    const noCriteria = r.job('spec-done', none);
    assert.deepEqual([noCriteria.code, r.state(none).stage], [1, 'spec']);
    assert.deepEqual(refusals(noneDir), [['spec-no-criteria', undefined]], 'refused only for having no criteria');
    assert.ok(!existsSync(join(noneDir, 'probes-1.md')), 'that refusal writes no probes file');
  } finally { r.cleanup(); }
});

// A feature job in spec with src/flow.mjs staged in its worktree and spec.md holding `spec` (#282).
function packJob(r: Repo, title: string, spec = FX_SPEC) {
  const id = toBuild(r, title, undefined, 'feature');
  stage(r, id, { 'src/flow.mjs': FX_SRC });
  r.jobFile(id, 'spec.md', spec);
  return id;
}
const packFile = (r: Repo, id: string) => join(r.root, 'factory', 'jobs', id, 'context.md');
const firstLine = (out: string) => present(out.split('\n')[0]);

test('Context pack: spec-done writes context.md from the accepted spec and the worktree before the spec check (#282 AC17)', () => {
  const r = makeRepo();
  try {
    const id = packJob(r, 'Pack a feature');
    const before = r.state(id).sloppyWork;
    const out = r.job('spec-done', id);
    assert.deepEqual([out.code, r.state(id).stage], [0, 'grill'], out.out);
    assert.equal(readFileSync(packFile(r, id), 'utf8'), FX_PACK);
    assert.equal(firstLine(out.out), 'Spec written. It goes to the spec check next.');
    assert.deepEqual(r.state(id).sloppyWork, before);
  } finally { r.cleanup(); }
});

test('Context pack: a job without a spec check gets context.md too (#282 AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Pack a chore');
    stage(r, id, { 'src/flow.mjs': FX_SRC });
    r.jobFile(id, 'spec.md', FX_SPEC);
    const out = r.job('spec-done', id);
    assert.deepEqual([out.code, r.state(id).stage], [0, 'build'], out.out);
    assert.ok(readFileSync(packFile(r, id), 'utf8').startsWith('# Context pack\n'));
  } finally { r.cleanup(); }
});

test('Context pack: every accepted spec-done rebuilds context.md and a refused one leaves it alone (#282 AC19)', () => {
  const r = makeRepo();
  try {
    const x = packJob(r, 'Pack round one');
    specRound1(r, x);
    const a = readFileSync(packFile(r, x), 'utf8');
    r.jobFile(x, 'spec.md', '# Spec\n\nNo criteria.\n');
    assert.equal(r.job('spec-done', x).code, 1);
    assert.equal(readFileSync(packFile(r, x), 'utf8'), a);
    r.jobFile(x, 'spec.md', FX_SPEC);
    const accepted = r.job('spec-done', x);
    assert.equal(accepted.code, 0, accepted.out);
    assert.equal(readFileSync(packFile(r, x), 'utf8'), a);

    const y = packJob(r, 'Pack round two');
    specRound1(r, y);
    r.jobFile(y, 'spec.md', FX_SPEC.replace('`greet`', '`main`'));
    assert.equal(r.job('spec-done', y).code, 0);
    const b = readFileSync(packFile(r, y), 'utf8');
    assert.ok(b.includes('### `main` (src/flow.mjs:6)') && !b.includes('### `greet`'), b);

    const refused = packJob(r, 'Pack refused', '# Spec\n\nNo criteria.\n');
    assert.equal(r.job('spec-done', refused).code, 1);
    assert.ok(!existsSync(packFile(r, refused)));
  } finally { r.cleanup(); }
});

test('Context pack: a likely secret, a cap of 0 or a failed write leaves no context.md and the spec still goes on (#282 AC20, AC21)', () => {
  const r = makeRepo();
  const off = makeRepo({ contextPack: { maxBytes: 0 } });
  try {
    const key = 'AKIA' + 'ABCDEFGHIJKLMNOP';
    const id = packJob(r, 'Pack a secret');
    specRound1(r, id);
    assert.ok(existsSync(packFile(r, id)));
    stage(r, id, { 'src/flow.mjs': FX_SRC.replace("  return 'hi ' + name;", `  return '${key}';`) });
    reviseSpec(r, id);
    const before = r.state(id).sloppyWork;
    const out = r.job('spec-done', id);
    assert.deepEqual([out.code, r.state(id).stage], [0, 'grill'], out.out);
    assert.equal(firstLine(out.out), 'Spec written. It goes to the spec check next. context.md not written: the secrets scan found aws-access-key at src/flow.mjs:3.');
    assert.ok(!existsSync(packFile(r, id)));
    assert.ok(!out.out.includes(key));
    const dir = join(r.root, 'factory', 'jobs', id);
    for (const name of readdirSync(dir)) assert.ok(!readFileSync(join(dir, name), 'utf8').includes(key), name);
    assert.deepEqual(r.state(id).sloppyWork, before);

    const quiet = packJob(off, 'Pack turned off');
    writeFileSync(packFile(off, quiet), 'stale\n');
    const offOut = off.job('spec-done', quiet);
    assert.equal(offOut.code, 0, offOut.out);
    assert.ok(firstLine(offOut.out).endsWith(' context.md not written: contextPack.maxBytes is 0.'), offOut.out);
    assert.ok(!existsSync(packFile(off, quiet)));

    const blocked = packJob(r, 'Pack cannot be written');
    mkdirSync(packFile(r, blocked));
    const blockedBefore = r.state(blocked).sloppyWork;
    const blockedOut = r.job('spec-done', blocked);
    assert.deepEqual([blockedOut.code, r.state(blocked).stage], [0, 'grill'], blockedOut.out);
    assert.match(present(firstLine(blockedOut.out)), /^Spec written\. It goes to the spec check next\. context\.md not written: it could not be written \((?:[A-Z]+|unknown)\)\.$/);
    assert.ok(statSync(packFile(r, blocked)).isDirectory());
    assert.deepEqual(r.state(blocked).sloppyWork, blockedBefore);
  } finally { r.cleanup(); off.cleanup(); }
});

test('Self-check: spec-done names two or three failed checks in one sentence and one probes file (#214 AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Three failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`tryMerge\` and \`afterGrill\`.\n${UNTRACED_CRITERIA}`);
    const three = r.job('spec-done', id);
    assert.equal(three.code, 1);
    assert.ok(three.out.includes('spec.md does not pass the Boundary probes check (lesson L10), the I/O trace check (lesson L14) and the Self-check check (lesson L39). Fix these, listed in probes-1.md:'), three.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Boundary probes, spec round 1: FAIL', '# I/O trace, spec round 1: FAIL', '# Self-check, spec round 1: FAIL']);
    assert.ok(present(blocks[2]).startsWith('# Self-check, spec round 1: FAIL\n\nApplies to: every spec with acceptance criteria.\n'), blocks[2]);
    assert.ok(present(blocks[1]).endsWith('`.claude/agents/factory-spec.md`.\n'), 'blocks are joined by a blank line');

    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nChange \`afterGrill\`.\n${UNTRACED_CRITERIA}`);
    const two = r.job('spec-done', id);
    assert.ok(two.out.includes('spec.md does not pass the Boundary probes check (lesson L10) and the Self-check check (lesson L39). Fix these, listed in probes-1.md:'), two.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39'], ['spec-checks-refused', 'L10, L39']]);
  } finally { r.cleanup(); }
});

// The two messages missingTestImpact gives a spec whose Plan names probes.anchors and that has no Tests that change section.
const TESTS_CHANGE_MISSING = 'Lesson L91: the Plan changes probes.anchors, whose whole value or order tests pin. Add a "## Tests that change" section: a table with the header | Name | Where | Change |, then |---|---|---|, and for each name the Plan changes, one row per test or bench line that asserts on it (a file in a code span, then its new expected value), or one row with Where none and the search you ran in a code span. See "Tests that change" in .claude/agents/factory-spec.md.';
const TESTS_CHANGE_ROW_MISSING = 'Plan changes probes.anchors but ## Tests that change lists no assertion on it; grep test/ and bench/cases/ for deepEqual and fixtures on probes.anchors and give each line its new value. See "Tests that change" in .claude/agents/factory-spec.md.';

test('Tests that change: spec-done refuses a Plan naming probes.anchors without the section, writes probes-1.md, and a listed spec moves on (#256 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Untested change', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const plan = ['# Spec', '', '## Plan', 'Append a name to `probes.anchors`.', ''];
    r.jobFile(id, 'spec.md', `${plan.join('\n')}${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L91']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Tests that change check (lesson L91). Fix these, listed in probes-1.md:\n- ${TESTS_CHANGE_MISSING}\n- ${TESTS_CHANGE_ROW_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Tests that change, spec round 1: FAIL', '', 'Anchors that fired: probes.anchors.', '', '## Problems', '',
      `- ${TESTS_CHANGE_MISSING}`, `- ${TESTS_CHANGE_ROW_MISSING}`, '', 'The format is under "Tests that change" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    const section = ['', '## Tests that change', '', '| Name | Where | Change |', '|---|---|---|', '| `probes.anchors` | none | `grep -rn probes.anchors test` |', ''];
    r.jobFile(id, 'spec.md', `${[...plan, ...section].join('\n')}${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L91']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Tests that change: spec-done names all four failed checks in one sentence and one probes file (#256 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Four failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const trace = DEFAULT_CONFIG.probes.traceAnchors[0];
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`${trace}\` and \`afterGrill\`, and list it in \`probes.anchors\`.\n${UNTRACED_CRITERIA}`);
    const four = r.job('spec-done', id);
    assert.equal(four.code, 1);
    assert.ok(four.out.includes('spec.md does not pass the Boundary probes check (lesson L10), the I/O trace check (lesson L14), the Self-check check (lesson L39) and the Tests that change check (lesson L91). Fix these, listed in probes-1.md:'), four.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39, L91']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Boundary probes, spec round 1: FAIL', '# I/O trace, spec round 1: FAIL', '# Self-check, spec round 1: FAIL', '# Tests that change, spec round 1: FAIL']);
    assert.equal(present(blocks[3]).split('\n').filter(Boolean)[1], 'Anchors that fired: probes.anchors.');
    assert.ok(present(blocks[2]).endsWith('`.claude/agents/factory-spec.md`.\n'), 'blocks are joined by a blank line');
  } finally { r.cleanup(); }
});

// The two messages missingNullSafety gives a spec that says parseRow never throws and calls it nowhere in its criteria.
const NULL_CALL_MISSING = 'Lesson L78: the spec says each of parseRow never throws. No code span or code block line of the acceptance criteria holds `parseRow(` with null after it. Add `parseRow(null)`, or null inside the argument it takes whole, to a criterion with the result it gives. See "Never throws" in .claude/agents/factory-spec.md.';
const NULL_ARRAY_CALL_MISSING = 'No code span or code block line of the acceptance criteria holds `parseRow(` with [null] after it. Add `parseRow([null])`, or [null] inside the argument it takes whole, to a criterion with the result it gives. See "Never throws" in .claude/agents/factory-spec.md.';
const NEVER_THROWS_PLAN = ['# Spec', '', '## Plan', '1. Add `parseRow(line)`; it never throws.'];
// The check is off by default (human feedback on job 239); a project opts in through probes.throwClaims, as this repository does.
const NEVER_THROWS_ON = { probes: { throwClaims: ['never throw', 'does not throw', "doesn't throw", 'must not throw', 'cannot throw', 'nothing throws', 'without throwing'] } };

test('Never throws: spec-done refuses a claim with no null and [null] calls, writes probes-1.md, and a spec with both moves on (#239 AC12)', () => {
  const r = makeRepo(NEVER_THROWS_ON);
  try {
    const id = toBuild(r, 'Null-unsafe claim', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `${NEVER_THROWS_PLAN.join('\n')}${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L78']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Never throws check (lesson L78). Fix these, listed in probes-1.md:\n- ${NULL_CALL_MISSING}\n- ${NULL_ARRAY_CALL_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Never throws, spec round 1: FAIL', '', 'Anchors that fired: parseRow.', '', '## Problems', '',
      `- ${NULL_CALL_MISSING}`, `- ${NULL_ARRAY_CALL_MISSING}`, '', 'The format is under "Never throws" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    const fixed = [...NEVER_THROWS_PLAN, '', '## Acceptance criteria', '- [ ] AC1: `parseRow(null)` and `parseRow([null])` give [].', '',
      '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | `a.txt` | none |',
      '', '## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the tests classify nothing | does not apply |'];
    r.jobFile(id, 'spec.md', fixed.join('\n'));
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L78']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Never throws: spec-done names the Self-check and Never throws checks in one sentence and one probes file (#239 AC13)', () => {
  const r = makeRepo(NEVER_THROWS_ON);
  try {
    const id = toBuild(r, 'Two failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `${NEVER_THROWS_PLAN.join('\n')}${UNTRACED_CRITERIA}`);
    const two = r.job('spec-done', id);
    assert.equal(two.code, 1);
    assert.ok(two.out.includes('spec.md does not pass the Self-check check (lesson L39) and the Never throws check (lesson L78). Fix these, listed in probes-1.md:'), two.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L39, L78']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Self-check, spec round 1: FAIL', '# Never throws, spec round 1: FAIL']);
    assert.equal(present(blocks[1]).split('\n').filter(Boolean)[1], 'Anchors that fired: parseRow.');
  } finally { r.cleanup(); }
});

test('Never throws: a project that does not opt in moves on with the same claim (#239, human feedback 2)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Claim with the check off', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `${NEVER_THROWS_PLAN.join('\n')}${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), []);
  } finally { r.cleanup(); }
});

// The message missingDocImpact gives a spec whose Plan names job.mjs and that has no Docs that change section.
const DOCS_CHANGE_MISSING = 'Lesson L51: the Plan names job.mjs, whose behaviour the documentation describes line by line. Add a "## Docs that change" section: a table with the header | Name | Where | New text |, then |---|---|---|, one row with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes, and one row per documentation line that changes (its file in a code span, then the line\'s new text). See "Docs that change" in .claude/agents/factory-spec.md.';
const DOCS_PLAN = ['# Spec', '', '## Plan', 'Change a refusal in `factory/bin/job.mjs`.'];
// The check is off by default; a project opts in through probes.docAnchors, as this repository does.
const DOCS_ON = { probes: { docAnchors: ['job.mjs', 'decideLoopStall', 'decideFastLane'] } };

test('Docs that change: spec-done refuses a Plan naming job.mjs without the section, writes probes-1.md, and a spec with a search row moves on (#215 AC11)', () => {
  const r = makeRepo(DOCS_ON);
  try {
    const id = toBuild(r, 'Undocumented change', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `${DOCS_PLAN.join('\n')}${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L51']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Docs that change check (lesson L51). Fix these, listed in probes-1.md:\n- ${DOCS_CHANGE_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Docs that change, spec round 1: FAIL', '', 'Anchors that fired: job.mjs.', '', '## Problems', '',
      `- ${DOCS_CHANGE_MISSING}`, '', 'The format is under "Docs that change" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    const section = ['', '## Docs that change', '', '| Name | Where | New text |', '|---|---|---|', '| `spec-done` | search | `grep -rn spec-done README.md docs` |'];
    r.jobFile(id, 'spec.md', `${[...DOCS_PLAN, ...section].join('\n')}${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L51']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Docs that change: spec-done names all five failed checks in one sentence and one probes file (#215 AC12)', () => {
  const r = makeRepo(DOCS_ON);
  try {
    const id = toBuild(r, 'Five failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const trace = DEFAULT_CONFIG.probes.traceAnchors[0];
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nAdd a check to \`${trace}\` and \`afterGrill\` in \`job.mjs\`, and list it in \`probes.anchors\`.\n${UNTRACED_CRITERIA}`);
    const five = r.job('spec-done', id);
    assert.equal(five.code, 1);
    assert.ok(five.out.includes('spec.md does not pass the Boundary probes check (lesson L10), the I/O trace check (lesson L14), the Self-check check (lesson L39), the Tests that change check (lesson L91) and the Docs that change check (lesson L51). Fix these, listed in probes-1.md:'), five.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39, L91, L51']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Boundary probes, spec round 1: FAIL', '# I/O trace, spec round 1: FAIL', '# Self-check, spec round 1: FAIL', '# Tests that change, spec round 1: FAIL', '# Docs that change, spec round 1: FAIL']);
    assert.equal(present(blocks[4]).split('\n').filter(Boolean)[1], 'Anchors that fired: job.mjs.');
  } finally { r.cleanup(); }
});

test('Docs that change: a project that does not opt in moves on with the same Plan (#215 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Plan with the check off', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `${DOCS_PLAN.join('\n')}${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), []);
  } finally { r.cleanup(); }
});

// The message missingDecisionTables gives a spec with criteria and no Decision tables section.
const DECISION_TABLES_MISSING = 'Lesson L41: a spec that classifies inputs says what happens when the classifying call throws and which row wins when two apply. Add a "## Decision tables" section: a table with the header | Table | Throws | Overlap |, then |---|---|---|, and one row per decision table or classifier in the spec, citing in Throws the acceptance criterion that pins what happens when the classifying call throws and in Overlap the one that pins which row wins when two apply, or writing does not apply and the reason. A spec that classifies nothing has the one row | none | <why nothing is classified> | does not apply |. See "Decision tables" in .claude/agents/factory-spec.md.';

test('Decision tables: spec-done refuses a spec without the section, writes probes-1.md, and a spec with it moves on (#216 AC10)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Undecided spec', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'spec.md', `# Spec\n${UNDECIDED_CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L41']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Decision tables check (lesson L41). Fix these, listed in probes-1.md:\n- ${DECISION_TABLES_MISSING}`), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Decision tables, spec round 1: FAIL', '', 'Applies to: every spec with acceptance criteria.', '', '## Problems', '',
      `- ${DECISION_TABLES_MISSING}`, '', 'The format is under "Decision tables" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill', 'moves on as today');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L41']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Decision tables: spec-done names all six failed checks in one sentence and one probes file, Decision tables last (#216 AC11)', () => {
  const r = makeRepo(NEVER_THROWS_ON);
  try {
    const id = toBuild(r, 'Six failed checks', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const trace = DEFAULT_CONFIG.probes.traceAnchors[0];
    const plan = [...NEVER_THROWS_PLAN.slice(0, 3), `1. Add \`parseRow(line)\`; it never throws. Call it from \`${trace}\` and \`afterGrill\`, and list it in \`probes.anchors\`.`];
    r.jobFile(id, 'spec.md', `${plan.join('\n')}${BARE_CRITERIA}`);
    const six = r.job('spec-done', id);
    assert.equal(six.code, 1);
    assert.ok(six.out.includes('spec.md does not pass the Boundary probes check (lesson L10), the I/O trace check (lesson L14), the Self-check check (lesson L39), the Tests that change check (lesson L91), the Never throws check (lesson L78) and the Decision tables check (lesson L41). Fix these, listed in probes-1.md:'), six.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L10, L14, L39, L91, L78, L41']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['Boundary probes', 'I/O trace', 'Self-check', 'Tests that change', 'Never throws', 'Decision tables'].map((t) => `# ${t}, spec round 1: FAIL`));
    assert.equal(present(blocks[5]).split('\n').filter(Boolean)[1], 'Applies to: every spec with acceptance criteria.');
  } finally { r.cleanup(); }
});

// The Known gaps check (lesson L119): this repository's config turns it on, and DG is the design document's text.
const KNOWN_GAPS_ON = { probes: { knownGaps: 'factory/DESIGN.md' } };
const KNOWN_GAPS_DG = '# Design\n\n## Known gaps\n\n- **Exports are not streamed.** A large export is built in memory.\n';
const KNOWN_GAPS_SPEC = `# Spec\n${CRITERIA}\n## Out of scope\n\n- Streaming large exports.\n`;
const KNOWN_GAPS_UNCOVERED = 'Lesson L119: each limit a spec accepts gets a bullet under "## Known gaps" in factory/DESIGN.md, quoted in an acceptance criterion, or says why it is no gap. The Out of scope item "Streaming large exports." records a limit with no Known gaps bullet. Cite an acceptance criterion that names factory/DESIGN.md, says Known gaps and quotes the bullet\'s text in a code span of at least 20 letters, or write no gap: and the reason in at least 20 letters. See "Known gaps" in .claude/agents/factory-spec.md.';
const writeDesign = (r: Repo, id: string, make = (file: string): void => writeFileSync(file, KNOWN_GAPS_DG)) => {
  const file = join(worktreeOf(r.state(id)), 'factory', 'DESIGN.md');
  mkdirSync(dirname(file), { recursive: true });
  make(file);
};

test('Known gaps: spec-done refuses an uncovered item, writes probes-1.md, and a no gap: reason moves on (#337 AC13)', () => {
  const r = makeRepo(KNOWN_GAPS_ON);
  try {
    const id = toBuild(r, 'Unrecorded gap', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    writeDesign(r, id);
    r.jobFile(id, 'spec.md', KNOWN_GAPS_SPEC);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L119']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Known gaps check (lesson L119). Fix these, listed in probes-1.md:\n- ${KNOWN_GAPS_UNCOVERED}`), refused.out);
    assert.deepEqual(readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\r?\n/), [
      '# Known gaps, spec round 1: FAIL', '', 'Applies to: every spec, when probes.knownGaps names a file with a ## Known gaps heading.', '', '## Problems', '',
      `- ${KNOWN_GAPS_UNCOVERED}`, '', 'The format is under "Known gaps" in `.claude/agents/factory-spec.md`.', '',
    ]);
    r.jobFile(id, 'spec.md', KNOWN_GAPS_SPEC.replace('- Streaming large exports.', '- Streaming large exports. no gap: the tests write one small file and stop.'));
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L119']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Known gaps: spec-done stays silent without a readable document or with the key unset (#337 AC14)', () => {
  const cases = [
    ['no file', KNOWN_GAPS_ON, () => {}],
    ['a directory', KNOWN_GAPS_ON, (r, id) => writeDesign(r, id, (file) => { mkdirSync(file); })],
    ['the key unset', {}, (r, id) => writeDesign(r, id)],
  ] satisfies [string, RepoConfig, (r: Repo, id: string) => void][];
  for (const [label, config, setup] of cases) {
    const r = makeRepo(config);
    try {
      const id = toBuild(r, `Silent ${label}`, undefined, 'feature');
      const dir = join(r.root, 'factory', 'jobs', id);
      setup(r, id);
      r.jobFile(id, 'spec.md', KNOWN_GAPS_SPEC);
      assert.equal(r.job('spec-done', id).code, 0, label);
      assert.equal(r.state(id).stage, 'grill', label);
      assert.deepEqual(refusals(dir), [], label);
    } finally { r.cleanup(); }
  }
});

// A Root cause section that passes missingRootCause (#108), to follow CRITERIA in a bug job's spec.
const ROOT_CAUSE = '\n## Root cause\n\n- Reproduction: reading a.txt before the job writes it fails with ENOENT.\n- Cause: the reader opens a.txt without checking that the file exists.\n- Why the fix removes it: the job now writes a.txt before the reader runs, so the reader always finds it.\n';
// The message missingRootCause gives a bug spec with no Root cause section.
const RC_MISSING = 'A bug spec names the cause of the bug and why the planned change removes it, not only the symptom. Add a "## Root cause" section. The section holds three column-0 list items, each once and each saying something: "- Reproduction: <how the bug was reproduced>", "- Cause: <why it happens, in the code>" and "- Why the fix removes it: <why the planned change removes that cause>". See "Root cause" in .claude/agents/factory-spec.md.';

test('Root cause: spec-done refuses a bug spec without the section, writes probes-1.md, and a spec with it moves on (#108 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Rootless bug', undefined, 'bug');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, unrecorded(dir)], [1, unrecorded(before)], 'refused, no state change but the record');
    assert.equal(r.state(id).stage, 'spec');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'root-cause']]);
    assert.ok(refused.out.includes(`spec.md does not pass the Root cause check. Fix these, listed in probes-1.md:\n- ${RC_MISSING}`), refused.out);
    assert.ok(!refused.out.includes('(lesson'), refused.out);
    assert.equal(readFileSync(join(dir, 'probes-1.md'), 'utf8'), [
      '# Root cause, spec round 1: FAIL', '', 'Applies to: bug jobs.', '', '## Problems', '',
      `- ${RC_MISSING}`, '', 'The format is under "Root cause" in `.claude/agents/factory-spec.md`.', '',
    ].join('\n'));
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${ROOT_CAUSE}`);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'root-cause']], 'a passing spec-done records nothing');
  } finally { r.cleanup(); }
});

test('Root cause: spec-done does not ask a feature or chore spec for the section (#108 AC13)', () => {
  const r = makeRepo();
  try {
    for (const type of ['feature', 'chore']) {
      const id = toBuild(r, `No root cause, ${type}`, undefined, type);
      assert.equal(r.job('spec-done', id).code, 0, type);
      if (type === 'feature') assert.equal(r.state(id).stage, 'grill');
    }
  } finally { r.cleanup(); }
});

test('Root cause: spec-done names a check with a lesson and one without in one sentence (#108 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Undecided rootless bug', undefined, 'bug');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'spec.md', `# Spec\n${UNDECIDED_CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1);
    assert.ok(refused.out.includes('spec.md does not pass the Decision tables check (lesson L41) and the Root cause check. Fix these, listed in probes-1.md:'), refused.out);
    assert.deepEqual(refusals(dir), [['spec-checks-refused', 'L41, root-cause']]);
    const blocks = readFileSync(join(dir, 'probes-1.md'), 'utf8').split(/\n(?=# )/);
    assert.deepEqual(blocks.map((b) => b.split('\n')[0]), ['# Decision tables, spec round 1: FAIL', '# Root cause, spec round 1: FAIL']);
    assert.equal(present(blocks[1]).split('\n').filter(Boolean)[1], 'Applies to: bug jobs.');
  } finally { r.cleanup(); }
});

test('spec-done still refuses when its sloppy-work record cannot be saved, and leaves job.json as it was', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unsaved record', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    mkdirSync(join(dir, 'job.json.tmp'));
    r.jobFile(id, 'spec.md', `# Spec\n\n## Plan\nChange \`afterGrill\`.\n${CRITERIA}`);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1);
    assert.match(refused.out, /spec\.md does not pass the Boundary probes check \(lesson L10\)\. Fix these, listed in probes-1\.md:\n- Lesson L10[^\n]*\nThe sloppy-work record could not be saved \([A-Za-z]+\)\./);
    assert.equal(readFileSync(join(dir, 'job.json'), 'utf8'), before);
  } finally { r.cleanup(); }
});

test('spec-done records a missing spec.md as the spec writer\'s sloppy work, and a later spec passes (#241 AC8)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Missing spec', undefined, 'feature');
    const dir = join(r.root, 'factory', 'jobs', id);
    const spec = jobText(r, id, 'spec.md');
    rmSync(join(dir, 'spec.md'));
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    const refused = r.job('spec-done', id);
    assert.deepEqual([refused.code, refused.out.trim(), r.state(id).stage], [1, `ERROR: spec.md is missing from ${dir}. The spec agent must write it.`, 'spec']);
    assert.deepEqual(unrecorded(dir), unrecorded(before), 'nothing changes but the record');
    assert.deepEqual(sloppyOf(r, id), [['spec-missing', 'spec', 1, undefined]]);
    r.jobFile(id, 'spec.md', spec);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.deepEqual(sloppyOf(r, id), [['spec-missing', 'spec', 1, undefined]], 'a passing spec-done adds nothing');
  } finally { r.cleanup(); }
});

test('a refusal that is the caller\'s mistake records no sloppy work (#241 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Caller mistakes', undefined, 'feature');
    const refuses = (args: string[], message: RegExp) => {
      const before = r.state(id).sloppyWork;
      const out = r.job(...args);
      assert.deepEqual([out.code, r.state(id).sloppyWork], [1, before], `${args.join(' ')}: ${out.out}`);
      assert.match(out.out, message, args.join(' '));
    };
    refuses(['verdict', id, 'code', 'pass'], /is in "spec", but this command needs: review/);
    assert.equal(r.job('spec-done', id).code, 0);
    refuses(['grill', id, '--result', 'maybe'], /--result must be clear, revise or ask/);
    refuses(['grill', id], /--result must be clear, revise or ask/);
    refuses(['verdict', id, 'code', 'pass'], /is in "grill", but this command needs: review/);
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    assert.equal(r.state(id).stage, 'review');
    refuses(['verdict', id, 'nobody', 'pass'], /"nobody" is not a reviewer on this job/);
    refuses(['verdict', id, 'code', 'maybe'], /Verdict must be pass or fail/);
    assert.deepEqual(r.state(id).sloppyWork, []);
  } finally { r.cleanup(); }
});

test('verdict still refuses a missing review file when its sloppy-work record cannot be saved (#241 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unsaved verdict record');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    mkdirSync(join(dir, 'job.json.tmp'));
    const refused = r.job('verdict', id, 'code', 'pass');
    assert.equal(refused.code, 1);
    const lines = refused.out.trim().split(/\r?\n/);
    assert.deepEqual(lines.slice(0, -1), [`ERROR: review-1-code.md is missing from ${dir}. The reviewer must write its findings there first.`]);
    assert.match(present(lines.at(-1)), /^The sloppy-work record could not be saved \([A-Za-z]+\)\.$/);
    assert.equal(readFileSync(join(dir, 'job.json'), 'utf8'), before);
  } finally { r.cleanup(); }
});

test('Boundary probes: a diff that edits a skip rule fails the gate until the build note adds a probe', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r);
    specDone(r, id);
    r.commit(id, 'rules.js', 'export function decideApproval() { return true; }\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.match(gate, /## Acceptance criteria evidence[\s\S]*Rule anchors \(lesson L10\): decideApproval from the diff\. The spec has no Boundary probes section\.\n\n- build-1\.md needs a "## Probes beyond the spec"/);
    r.jobFile(id, 'build-1.md', `${BUILD_NOTE}\n${PROBES_BEYOND}`);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
  } finally { r.cleanup(); }
});

// A spec check file in the marked format: one gap with this answer and this marker.
const markedGrill = (answer = 'Use the default.', marker = 'no') => `# Spec check, round 2: REVISE\n\n${SECTIONS_CHECKED}## Questions for a human\nNone.\n\n## Gaps the spec writer should close\n- **Gap:** something.\n  **Answer:** ${answer}\n  **Repeats:** no\n  **Needs a human:** ${marker}\n`;

// Takes a job through the spec check with this grill file and result, revising first when the rounds must be used up.
function grillWith(r: Repo, id: string, text: string, result = 'revise') {
  if (result === 'revise' && r.state(id).specRound < 2) { r.job('spec-done', id); r.jobFile(id, `grill-${r.state(id).specRound}.md`, text); r.job('grill', id, '--result', 'revise'); }
  reviseSpec(r, id);
  r.job('spec-done', id);
  r.jobFile(id, `grill-${r.state(id).specRound}.md`, withEarlier(r, id, text));
  return r.job('grill', id, '--result', result, '--summary', 'gaps').out;
}

test('spec check: the factory accepts the recommendations itself when no item needs a human', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Clear recommendations', undefined, 'feature');
    const out = grillWith(r, id, markedGrill());
    assert.match(out, /The factory accepted the spec check's recommended answers \(no item needed a human\)\. The spec writer will fold them in from feedback-1\.md\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.specRound, s.blockedReason, s.waitingFor], ['spec', 3, null, null]);
    assert.deepEqual((({ stage, note }: HistoryEntry) => ({ stage, note }))(present(s.history.at(-1))), { stage: 'spec', note: 'factory accepted the recommended answers' });
    assert.ok(!s.history.some((h) => h.stage === 'needs-human'), 'never waits for a human');
    assert.deepEqual(present(s.mistakes).map((m) => m.kind), ['spec-gap', 'spec-gap']);
    assert.equal(jobText(r, id, 'feedback-1.md'), '# Factory feedback 1\n\nThe factory accepted every recommended answer in grill-2.md, because no item needed a human. Write them into the spec as decisions.\n');
    assert.equal(JSON.parse(r.job('stats').out).specEscalationsAvoided, 1);
  } finally { r.cleanup(); }
});

// An intake for a docs job that rewrites the front page (#224).
const INTAKE_FP = '# Intake: Refresh the front page\n\n**Decision:** accept\n**Type:** docs\n**Risk:** low\n**Pain:** low\n**Surfaces:** docs\n\n'
  + '## Summary\nRewrite the opening of the front page.\n\n## Where it lands\n- `README.md`\n';
const FP_STAGES = ['intake', 'spec', 'spec check', 'build', 'gate', 'review (code)', 'approve'];

test('front page: intake accept reads the intake, else the issue, for the expected files (#224, AC7)', () => {
  const r = makeRepo();
  try {
    const accept = (title: string, intake: string | null, type = 'docs') => {
      const id = createJob(r, '--title', title, '--no-setup').id;
      if (intake === null) mkdirSync(join(r.root, 'factory', 'jobs', id, 'intake.md'));
      else r.jobFile(id, 'intake.md', intake);
      const out = r.job('intake', id, '--decision', 'accept', '--type', type, '--risk', 'low', '--surfaces', 'docs', '--reason', 'fine');
      assert.equal(out.code, 0, out.out);
      return r.state(id);
    };
    const a = accept('Refresh the front page', INTAKE_FP);
    assert.deepEqual([a.stage, present(a.plan).specCheck, present(a.plan).frontPage, present(a.plan).stages, a.reviewers], ['spec', true, ['README.md'], FP_STAGES, [{ name: 'code', model: 'sonnet' }]]);
    const b = accept('Refresh README.md', INTAKE_FP.replace('- `README.md`', '- `docs/guide.md`'));
    assert.deepEqual([present(b.plan).specCheck, Object.hasOwn(present(b.plan), 'frontPage')], [false, false], 'the intake section wins over the issue');
    const c = accept('Refresh README.md', '# Intake\n');
    assert.deepEqual([present(c.plan).specCheck, present(c.plan).frontPage], [true, ['README.md']], 'no section: the issue names the file');
    const d = accept('Refresh README.md', null);
    assert.deepEqual(present(d.plan).frontPage, ['README.md'], 'an unreadable intake falls back to the issue');
    const e = accept('Refresh the front page', INTAKE_FP, 'chore');
    assert.deepEqual([present(e.plan).specCheck, Object.hasOwn(present(e.plan), 'frontPage')], [false, false]);
  } finally { r.cleanup(); }
});

test('front page: a fast-lane docs job naming README.md gets the spec check, and its questions wait for a human (#224, AC8)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Refresh README.md', ['--risk', 'low', '--surfaces', 'docs'], 'docs');
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    const out = grillWith(r, id, markedGrill());
    assert.match(out, /Spec check found questions for a human\.\nThe factory did not answer them itself because:\n- this docs job changes the front page \(README\.md\), so a human answers its spec check/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers']);

    const twin = toBuild(r, 'Refresh the guide', ['--risk', 'low', '--surfaces', 'docs'], 'docs');
    assert.equal(r.job('spec-done', twin).code, 0);
    assert.equal(r.state(twin).stage, 'build');
  } finally { r.cleanup(); }
});

test('spec check: an item that needs a human, or names a protected path, still stops the job and says why', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Needs a person', undefined, 'feature');
    const out = grillWith(r, id, markedGrill('Use the default.', 'yes, scope'));
    assert.match(out, /Spec check found questions for a human\.\nThe factory did not answer them itself because:\n- gap 1 needs a human: scope/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers']);
    assert.equal(r.state(id).blockedReason, 'The spec still has gaps after 2 attempts. Answer the questions in grill-2.md, or approve to accept its recommended answers.');

    const other = toBuild(r, 'Protected path', undefined, 'feature');
    assert.match(grillWith(r, other, markedGrill('Edit `factory/lib/core.mts`.')), /- gap 1 names a protected path: factory\/lib\/core\.mts/);
    assert.equal(r.state(other).stage, 'needs-human');

    // The worktree commits factory/factory.config.json, a protected file, so its bare name holds too.
    const bare = toBuild(r, 'Bare name', undefined, 'feature');
    assert.match(grillWith(r, bare, markedGrill('Leave `factory.config.json` alone.')), /- gap 1 names a protected file without its folder: factory\.config\.json/);
    assert.equal(r.state(bare).stage, 'needs-human');
  } finally { r.cleanup(); }
});

test('spec check: the factory accepts recommendations at most maxAutoAnswers times, and an ask can be accepted', () => {
  const r = makeRepo({ maxAutoAnswers: 1 });
  try {
    const id = toBuild(r, 'Capped', undefined, 'feature');
    assert.match(grillWith(r, id, markedGrill()), /The factory accepted/);
    assert.match(grillWith(r, id, markedGrill()), /the factory has already accepted recommendations 1 time\(s\) on this job \(maxAutoAnswers is 1\)/);
    assert.equal(r.state(id).waitingFor, 'answers');

    const asked = toBuild(r, 'Asked', undefined, 'feature');
    assert.match(grillWith(r, asked, markedGrill(), 'ask'), /The factory accepted/);
    assert.equal(r.state(asked).specRound, 2);
  } finally { r.cleanup(); }
  const off = makeRepo({ maxAutoAnswers: 0 });
  try {
    const id = toBuild(off, 'Off', undefined, 'feature');
    assert.match(grillWith(off, id, markedGrill()), /automatic answers are off/);
    assert.equal(off.state(id).stage, 'needs-human');
  } finally { off.cleanup(); }
});

test('spec check: a protected path does not hold while a plan review is ahead, and the job then stops for the plan', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Pending plan', ['--risk', 'low', '--pain', 'high', '--surfaces', 'logic'], 'feature');
    const out = grillWith(r, id, markedGrill('Edit `factory/lib/core.mts`.'));
    assert.match(out, /The factory accepted/);
    assert.match(out, /Not held for these, because a human reviews the plan before the job builds:\n(- .*\n)*- gap 1 names a protected path: factory\/lib\/core\.mts/);
    const feedback = jobText(r, id, 'feedback-1.md');
    assert.ok(feedback.startsWith('# Factory feedback 1\n\nThe factory accepted every recommended answer in grill-2.md, because no item needed a human. Write them into the spec as decisions.'));
    assert.match(feedback, /^- gap 1 names a protected path: factory\/lib\/core\.mts$/m);
    assert.match(feedback, /^Name each change to these paths in the spec's "Decisions that are hard to reverse" table\.$/m);
    specDone(r, id);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.blockedReason], ['needs-human', 'plan', 'Plan review: read spec.md and approve it, or give feedback, before any code is written.']);
    assert.ok(!s.history.some((h) => h.stage === 'build'), 'never builds before the plan is approved');
  } finally { r.cleanup(); }
});

test('spec accepted: a config set to never later does not cancel the plan review intake planned', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Planned review', ['--risk', 'low', '--pain', 'high', '--surfaces', 'logic'], 'feature');
    assert.equal(r.state(id).planReview, true);
    const file = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), planReview: 'never' }));
    assert.match(specDone(r, id).out, /Waiting for a human to approve the plan/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'plan']);
  } finally { r.cleanup(); }
});

test('spec accepted: a config set to always later adds a plan review intake did not plan', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Config changed later', undefined, 'feature');
    assert.equal(r.state(id).planReview, false);
    const file = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), planReview: 'always' }));
    assert.match(specDone(r, id).out, /Waiting for a human to approve the plan/);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor, r.state(id).planReview], ['needs-human', 'plan', false]);
  } finally { r.cleanup(); }
});

test('the spec check can be turned off', () => {
  const r = makeRepo({ specReview: false });
  try {
    const id = toBuild(r, 'No check', undefined, 'feature');
    r.job('spec-done', id);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

test('high-risk personal-data work gets privacy and doubt reviewers', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Export user emails', ['--risk', 'high', '--surfaces', 'pii,api'], 'feature');
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa', 'security', 'privacy', 'doubt', 'architecture']);
    assert.ok(r.state(id).reviewers.every((x) => x.model === 'opus'));
  } finally { r.cleanup(); }
});

test('the Copilot agent copies are in sync with the Claude agents', () => {
  const script = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/sync-agents.mjs');
  const out = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
});

test('role briefs: every brief an agent names is written, and every role brief written is named', () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const agents = readdirSync(join(repo, '.claude', 'agents')).filter((f) => /^factory-.*\.md$/.test(f)).map((f) => join(repo, '.claude', 'agents', f));
  const named = [...agents, join(repo, 'factory', 'REVIEW_CONTRACT.md')].flatMap((f) => readFileSync(f, 'utf8').match(/brief(?:-[a-z]+)?\.md/g) ?? []);
  const written = Object.keys(renderBriefs({ title: 'x', type: 'chore', surfaces: [] }, []));
  for (const name of named) assert.ok(written.includes(name), `${name} is named by an agent but never written`);
  for (const name of written.filter((n) => n !== 'brief.md')) assert.ok(named.includes(name), `${name} is written but no agent reads it`);
});

test('role briefs: written with the full brief, printed by --role, and filled in by queue', () => {
  const r = makeRepo();
  try {
    const files = ['brief.md', ...BRIEF_ROLES.map((role) => `brief-${role}.md`)];
    const has = (id: string) => files.filter((f) => existsSync(join(r.root, 'factory', 'jobs', id, f)));
    const id = createJob(r, '--title', 'Role briefs', '--no-setup').id;
    assert.deepEqual(has(id), files, 'before intake');
    r.jobFile(id, 'intake.md', '# Intake\n');
    assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'bug', '--risk', 'low', '--surfaces', 'logic', '--reason', 'ok').code, 0);
    assert.deepEqual(has(id), files, 'after intake');

    const builder = r.job('brief', id, '--role', 'builder');
    assert.equal(builder.code, 0);
    assert.match(builder.out, /This copy is for the Builder/);
    assert.equal(r.job('brief', '--role', 'reviewers', id).out, `${jobText(r, id, 'brief-reviewers.md')}\n`);
    const refused = 'ERROR: --role must be one of: intake, design, spec, grill, builder, reviewers. Omit --role for the full brief.\n';
    for (const args of [[id, '--role', 'approver'], [id, '--role'], [id, '--role='], [id, '--role', ' builder'], ['nosuchjob', '--role', 'nope']]) {
      assert.deepEqual(r.job('brief', ...args), { code: 1, out: refused }, args.join(' '));
    }

    const before = JSON.parse(r.job('queue').out);
    for (const f of ['brief-builder.md', 'brief-reviewers.md']) rmSync(join(r.root, 'factory', 'jobs', id, f));
    assert.deepEqual(JSON.parse(r.job('queue').out), before);
    assert.deepEqual(has(id), files, 'queue wrote the missing briefs');
    assert.equal(r.job('brief', id, '--role', 'builder').out, `${jobText(r, id, 'brief-builder.md')}\n`);

    const pinned = new Date('2020-01-01');
    utimesSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md'), pinned, pinned);
    r.job('queue');
    assert.equal(statSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md')).mtimeMs, pinned.getTime(), 'a complete folder is not rewritten');
  } finally { r.cleanup(); }
});

test('the kind of job decides the pipeline: a risky feature is designed first, a bug is not', () => {
  const r = makeRepo();
  try {
    const feature = createJob(r, '--title', 'Add teams', '--no-setup').id;
    assert.equal(r.job('intake', feature, '--decision', 'accept', '--risk', 'low').code, 1, 'a type is required');
    r.jobFile(feature, 'intake.md', '# Intake\n');
    r.job('intake', feature, '--decision', 'accept', '--type', 'feature', '--risk', 'medium', '--surfaces', 'api', '--reason', 'ok');
    assert.equal(r.state(feature).stage, 'design');
    assert.equal(r.job('design-done', feature).code, 1, 'design.md must exist');
    r.jobFile(feature, 'design.md', '# Design\n');
    assert.equal(r.job('design-done', feature).code, 0);
    assert.equal(r.state(feature).stage, 'spec');

    const bug = createJob(r, '--title', 'Fix crash on empty list', '--no-setup').id;
    r.jobFile(bug, 'intake.md', '# Intake\n');
    r.job('intake', bug, '--decision', 'accept', '--type', 'bug', '--risk', 'medium', '--surfaces', 'logic', '--reason', 'ok');
    assert.equal(r.state(bug).stage, 'spec', 'bugs skip design');
    const brief = readFileSync(join(r.root, 'factory', 'jobs', bug, 'brief.md'), 'utf8');
    assert.match(brief, /Kind of job:\*\* bug/);
    assert.match(brief, /Reproduce it first/);
    assert.match(brief, /debugging-and-error-recovery/);
  } finally { r.cleanup(); }
});

test('a spike is never merged without a human', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Try a new parser', undefined, 'spike');
    specDone(r, id);
    r.commit(id, 'spike.txt', 'notes\n');
    r.job('gate', id);
    passAllReviews(r, id);
    assert.match(present(r.state(id).blockedReason), /A spike is never merged without a human/);
  } finally { r.cleanup(); }
});

test('memory: mistakes are recorded, a lesson is learned, and the next job is briefed with it', () => {
  const r = makeRepo();
  try {
    const first = toBuild(r, 'First job');
    specDone(r, first);
    r.job('gate', first);
    r.commit(first, 'a.txt', 'v1\n');
    r.job('gate', first);
    r.jobFile(first, 'review-1-code.md', review('fail', 'duplicated a helper'));
    r.jobFile(first, 'review-1-qa.md', review('pass', 'ok'));
    r.job('verdict', first, 'code', 'fail', '--summary', 'duplicated the date helper');
    r.job('verdict', first, 'qa', 'pass');
    r.commit(first, 'a.txt', 'v2\n');
    r.job('gate', first);
    passAllReviews(r, first);
    const merged = r.job('approve', first, '--decision', 'merge', '--reason', 'ok');
    assert.match(merged.out, /made 2 mistake\(s\) along the way/);
    assert.match(merged.out, /factory-retro/);
    const s = r.state(first);
    assert.deepEqual(present(s.mistakes).map((m) => m.kind), ['gate-failure', 'review-fail:code']);
    assert.equal(s.learn, 'pending');
    assert.equal(JSON.parse(r.job('queue').out).toLearn[0].id, first);

    assert.match(r.job('lesson', 'add', '--job', first, '--agents', 'builder', '--surfaces', 'logic', '--text', 'Dates are formatted with formatDate in src/lib/format.js; do not add another formatter.').out, /Added lesson L1/);
    assert.equal(r.job('lesson', 'add', '--text', 'too short').code, 1);
    assert.equal(r.job('lesson', 'add', '--agents', 'nobody', '--text', 'A perfectly long lesson about something.').code, 1);
    assert.equal(r.job('learned', first).code, 0);
    assert.equal(r.state(first).learn, 'done');
    assert.match(readFileSync(join(r.root, 'factory', 'LESSONS.md'), 'utf8'), /formatDate/);

    const second = toBuild(r, 'Second job');
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', second, 'brief.md'), 'utf8'), /\*\*Builder\*\*\n- Dates are formatted with formatDate/);
    assert.match(jobText(r, second, 'brief-builder.md'), /\*\*Builder\*\*\n- Dates are formatted with formatDate/);
    assert.doesNotMatch(jobText(r, second, 'brief-reviewers.md'), /formatDate/);

    const other = toBuild(r, 'Docs only job', ['--risk', 'low', '--surfaces', 'docs']);
    assert.doesNotMatch(readFileSync(join(r.root, 'factory', 'jobs', other, 'brief.md'), 'utf8'), /formatDate/, 'lessons are only shown where they apply');

    r.job('lesson', 'seen', 'L1', '--job', second);
    assert.match(r.job('lesson', 'seen', 'L1').out, /gone wrong 3 times\. Advice is not working/);
    assert.equal(JSON.parse(r.job('stats').out).lessonsToPromote[0].id, 'L1');
    assert.match(readFileSync(join(r.root, 'factory', 'LESSONS.md'), 'utf8'), /## Waiting for a check/);
  } finally { r.cleanup(); }
});

test('memory: lesson edit rewords or retags a lesson and keeps its seen count and jobs (#92)', () => {
  const r = makeRepo();
  const memory = () => ['memory/lessons.json', 'LESSONS.md'].map((f) => readFileSync(join(r.root, 'factory', f), 'utf8'));
  const lesson = () => JSON.parse(present(memory()[0]))[0];
  try {
    const first = toBuild(r, 'First job');
    const oldText = 'Dates are formatted with formatDate in src/lib/format.js; do not add another formatter.';
    const newText = 'Format every date with formatDate from src/lib/format.js and never write a second formatter.';
    assert.equal(r.job('lesson', 'add', '--job', first, '--agents', 'builder', '--text', oldText).code, 0);
    assert.equal(r.job('lesson', 'seen', 'L1').code, 0);

    const edited = r.job('lesson', 'edit', 'L1', '--text', newText);
    assert.equal(edited.code, 0);
    assert.match(edited.out, /^Edited lesson L1 \(seen=2 kept\)\.$/m);
    assert.deepEqual([lesson().text, lesson().seen, lesson().jobs], [newText, 2, [first]]);
    assert.ok(present(memory()[1]).includes(newText) && !present(memory()[1]).includes(oldText));
    assert.ok(r.job('lesson', 'list').out.includes(`L1  seen=2  [builder]\n     ${newText}`));

    assert.equal(r.job('lesson', 'edit', 'L1', '--agents', 'spec,grill').code, 0);
    assert.equal(r.job('lesson', 'edit', 'L1', '--surfaces', 'logic,pii').code, 0);
    assert.deepEqual([lesson().agents, lesson().surfaces], [['spec', 'grill'], ['logic', 'pii']]);
    assert.equal(r.job('lesson', 'edit', 'L1', '--surfaces', '').code, 0);
    assert.deepEqual([lesson().surfaces, lesson().text, lesson().seen], [[], newText, 2]);

    const valid = 'A perfectly valid lesson about something else entirely.';
    const usage = 'lesson edit <id> [--text "..."] [--agents <csv>] [--types <csv>] [--surfaces <csv>]';
    const noJob = 'lesson edit does not take --job: an edit is not a sighting (use lesson seen).';
    const needs = (flag: string) => `--${flag} needs a value; give "" to clear it.`;
    const failures = [
      [['L1', '--text'], '--text needs a value.'],
      [['L1', '--types'], needs('types')], [['L1', '--agents'], needs('agents')], [['L1', '--surfaces'], needs('surfaces')],
      [['L1'], 'Nothing to change: give text, agents, types or surfaces.'],
      [['L99', '--text', valid], 'No lesson L99'],
      [['L1', '--text', valid, '--job', first], noJob], [['L1', '--text', valid, '--job', 'nosuch'], noJob], [['L1', '--text', valid, '--job'], noJob],
      [[], usage],
      [['--job', 'x'], usage], [['L1', '--job', '--types'], noJob], [['L1', '--text', '--types'], '--text needs a value.'], [['L99', '--types'], needs('types')],
    ] satisfies [string[], string][];
    const before = memory();
    for (const [args, message] of failures) {
      const out = r.job('lesson', 'edit', ...args);
      assert.notEqual(out.code, 0, args.join(' '));
      assert.ok(out.out.includes(message), `${args.join(' ')}: ${out.out}`);
      assert.deepEqual(memory(), before, `${args.join(' ')} leaves the lesson files alone`);
    }
    assert.ok(r.job('lesson').out.includes(`[--job <job>]\n       ${usage}\n       lesson seen <id>`), 'the edit line sits between add and seen');
  } finally { r.cleanup(); }
});

test('the gate requires a pull request description in the fixed format', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Describe yourself');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    const gateFile = () => readFileSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md'), 'utf8');
    assert.match(r.job('pr-preview', id).out, /\n\nThese ran on this exact commit before any reviewer saw it\.\n\n/, 'no gate yet: no shas to name');

    rmSync(join(r.root, 'factory', 'jobs', id, 'pr.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(gateFile(), /pr\.md is missing/);
    assert.equal(r.job('pr-preview', id).code, 1);

    r.jobFile(id, 'pr.md', PR_DESCRIPTION.replace('### Why', '### Reason'));
    r.job('gate', id);
    assert.match(gateFile(), /Missing the "### Why" heading/);

    r.jobFile(id, 'pr.md', PR_DESCRIPTION.replaceAll(':::unchanged', ''));
    r.job('gate', id);
    assert.match(gateFile(), /shows no unchanged component/);

    r.jobFile(id, 'pr.md', PR_DESCRIPTION);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(present(r.state(id).lastGate).checks.map((c) => [c.cmd, c.pass]), [['node check.js', true]]);
  } finally { r.cleanup(); }
});

test('a job too big for one run goes to decompose, and its tickets are checked before filing', () => {
  const r = makeRepo();
  try {
    const id = createJob(r, '--title', 'Rebuild billing', '--no-setup').id;
    assert.match(r.job('intake', id, '--decision', 'split', '--reason', 'three separate pieces').out, /factory-decompose/);
    assert.equal(r.state(id).stage, 'decompose');
    assert.match(r.job('split', id).out, /tickets\.json is missing/);
    r.jobFile(id, 'tickets.json', JSON.stringify([{ key: 'a', title: 'Only one', body: 'x', dependsOn: [] }]));
    assert.match(r.job('split', id).out, /at least two tickets/);
    const body = 'Build this piece; it is done when its acceptance checks pass.';
    r.jobFile(id, 'tickets.json', JSON.stringify([{ key: 'api', title: 'Billing API', body, dependsOn: [] }, { key: 'ui', title: 'Billing page', body, dependsOn: ['api'] }]));
    const { worktree, branch } = r.state(id);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    assert.match(split.out, /Split into 2 local tickets/);
    const s = r.state(id);
    assert.equal(s.stage, 'split');
    assert.deepEqual(s.tickets, [{ key: 'api', title: 'Billing API', body, dependsOn: [] }, { key: 'ui', title: 'Billing page', body, dependsOn: ['api'] }]);
    assert.equal(existsSync(present(worktree)), false, 'the worktree is removed');
    assert.equal(r.g('branch', '--list', branch).trim(), '', 'the branch is deleted');
    const again = r.job('split', id);
    assert.equal(again.code, 1);
    assert.match(again.out, /is in "split"/);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- local splits

const TICKET_BODY = 'Build this piece; it is done when its acceptance checks pass.';
const tk = (key: string, title: string, dependsOn: string[] = []) => ({ key, title, body: TICKET_BODY, dependsOn });
const BILLING_TICKETS = [tk('api', 'Billing API'), tk('ui', 'Billing page', ['api']), tk('docs', 'Billing docs')];
/** What `queue` prints, read back: the lists every queue has are checked; the rest is compared as it is. */
interface QueueView extends Rec {
  running: Rec[];
  toLearn: Rec[];
  needsHuman: Rec[];
  startNow: string[];
}
const queueOf = (r: Repo): QueueView => {
  const q: unknown = JSON.parse(r.job('queue').out);
  assert.ok(isPlain(q), 'queue prints an object');
  const { running, toLearn, needsHuman, startNow } = q;
  assert.ok(Array.isArray(running) && running.every(isPlain) && Array.isArray(toLearn) && toLearn.every(isPlain)
    && Array.isArray(needsHuman) && needsHuman.every(isPlain) && Array.isArray(startNow) && startNow.every((c) => typeof c === 'string'), 'queue prints its lists');
  return { ...q, running, toLearn, needsHuman, startNow };
};
const jobCount = (r: Repo) => JSON.parse(r.job('list', '--json').out).length;

/** A local job decomposed and split into local tickets. Returns its id. */
function splitLocally(r: Repo, title: string, tickets: unknown, beforeSplit: (id: string) => void = () => {}) {
  const id = createJob(r, '--title', title, '--no-setup').id;
  assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'separate pieces').code, 0);
  r.jobFile(id, 'tickets.json', JSON.stringify(tickets));
  beforeSplit(id);
  const out = r.job('split', id);
  assert.equal(out.code, 0, out.out);
  return id;
}

/** Starts the child job for one ticket, as queue's startNow would. Returns its id. */
function startTicket(r: Repo, parent: string, key: string) {
  const out = r.job('create', '--parent', parent, '--ticket', key, '--no-setup');
  assert.equal(out.code, 0, out.out);
  return present(present(out.out.match(/Created job (\S+) on/))[1]);
}

/** Drives a job from intake to merged, committing one file. */
function mergeJob(r: Repo, id: string, file: string) {
  r.jobFile(id, 'intake.md', '# Intake\n');
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine').code, 0);
  r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
  specDone(r, id);
  r.commit(id, file, `${file}\n`);
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  passAllReviews(r, id);
  assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged/);
}

test('local split: queue offers ready tickets, children start once their dependencies merged, and the parent settles', () => {
  const r = makeRepo();
  try {
    const parent = splitLocally(r, 'Rebuild billing', BILLING_TICKETS);
    assert.equal(parent, 'L1-rebuild-billing');
    const cmd = (key: string) => `node factory/bin/job.mjs create --parent ${parent} --ticket ${key}`;
    let q = queueOf(r);
    assert.deepEqual([q.running, q.freeSlots], [[], q.concurrency]);
    assert.deepEqual(q.pendingTickets, [{ parent, key: 'api', title: 'Billing API' }, { parent, key: 'docs', title: 'Billing docs' }]);
    assert.deepEqual(q.blockedByDependencies, [{ parent, key: 'ui', title: 'Billing page', waitingOn: ['api'] }]);
    assert.deepEqual(q.tracking, [{ id: parent, title: 'Rebuild billing', summary: '0 of 3 merged; 3 not started' }]);
    assert.deepEqual(q.startNow, [cmd('api'), cmd('docs')]);

    const api = startTicket(r, parent, 'api');
    const s = r.state(present(api));
    assert.deepEqual([api, s.stage, s.parent, s.ticket, s.dependsOn, s.source], ['L2-billing-api', 'intake', parent, 'api', [], 'local']);
    assert.ok(jobText(r, present(api), 'issue.md').endsWith(`Part of job ${parent} (Rebuild billing), ticket "api".\n`));
    const count = jobCount(r);
    const again = r.job('create', '--parent', parent, '--ticket', 'api', '--no-setup');
    assert.equal(again.code, 0);
    assert.match(again.out, /Job already exists for ticket "api": L2-billing-api \(stage intake\)\./);
    assert.equal(jobCount(r), count);
    q = queueOf(r);
    assert.deepEqual(q.running.map((j) => j.id), [api]);
    assert.deepEqual(q.startNow, [cmd('docs')]);
    assert.match(r.job('next', parent).out, /^TRACKING: split into 3 local jobs\. 0 of 3 merged; waiting on L2-billing-api \(intake\); 2 not started\. Children start through queue\.$/m);

    const early = r.job('create', '--parent', parent, '--ticket', 'ui', '--no-setup');
    assert.equal(early.code, 1);
    assert.match(early.out, /Ticket "ui" cannot start yet: it waits on api \(L2-billing-api, intake\)\./);
    assert.equal(jobCount(r), count);

    mergeJob(r, present(api), 'api.txt');
    assert.ok(queueOf(r).startNow.includes(cmd('ui')));
    const ui = startTicket(r, parent, 'ui');
    assert.deepEqual(r.state(present(ui)).dependsOn, [api]);
    assert.ok(existsSync(join(worktreeOf(r.state(present(ui))), 'api.txt')), 'the child is cut from a base holding its dependency');

    mergeJob(r, present(ui), 'ui.txt');
    mergeJob(r, present(startTicket(r, parent, 'docs')), 'docs.txt');
    q = queueOf(r);
    assert.deepEqual([q.tracking, q.pendingTickets, q.blockedByDependencies], [undefined, undefined, undefined]);
    assert.match(r.job('next', parent).out, /^DONE: split into 3 local jobs, all settled: 3 of 3 merged\.$/m);
  } finally { r.cleanup(); }
  const one = makeRepo({ concurrency: 1 });
  try {
    const parent = splitLocally(one, 'Rebuild billing', BILLING_TICKETS);
    assert.deepEqual(queueOf(one).startNow, [`node factory/bin/job.mjs create --parent ${parent} --ticket api`]);
  } finally { one.cleanup(); }
});

test('queue holds a ready ticket that names a running job\'s file, starts the next one, and offers it again later (#192 AC11)', () => {
  const r = makeRepo({ concurrency: 2 });
  try {
    assert.equal(r.job('create', '--title', 'Core work', '--body', 'Touches factory/lib/core.mts.', '--no-setup').code, 0);
    const parent = splitLocally(r, 'Rebuild billing', [
      { key: 'core', title: 'Core change', body: 'Change `factory/lib/core.mts:2979`. It is done when the tests pass.', dependsOn: [] },
      { key: 'guide', title: 'Guide', body: 'Edit docs/guide.md only. It is done when the tests pass.', dependsOn: [] },
    ]);
    assert.equal(parent, 'L2-rebuild-billing');
    const cmd = (key: string) => `node factory/bin/job.mjs create --parent ${parent} --ticket ${key}`;
    const held = queueOf(r);
    assert.deepEqual(held.running.map((j) => [j.id, j.stage]), [['L1-core-work', 'intake']]);
    assert.equal(held.freeSlots, 1);
    assert.deepEqual(held.startNow, [cmd('guide')]);
    assert.deepEqual(held.heldBack, [{ parent, key: 'core', title: 'Core change', waitsOn: [{ job: 'L1-core-work', paths: ['factory/lib/core.mts'] }] }]);
    assert.deepEqual(held.pendingTickets, [{ parent, key: 'core', title: 'Core change' }, { parent, key: 'guide', title: 'Guide' }]);

    r.jobFile('L1-core-work', 'intake.md', '# Intake\n\n## Where it lands\n- `factory/bin/job.mjs`\n');
    let q = queueOf(r);
    assert.deepEqual(q.startNow, [cmd('core')]);
    assert.equal(Object.hasOwn(q, 'heldBack'), false);

    const intake = join(r.root, 'factory', 'jobs', 'L1-core-work', 'intake.md');
    rmSync(intake);
    mkdirSync(intake);
    const unreadable = r.job('queue');
    assert.equal(unreadable.code, 0, unreadable.out);
    assert.deepEqual(JSON.parse(unreadable.out), held);

    assert.equal(r.job('reject', 'L1-core-work', '--reason', 'done').code, 0);
    q = queueOf(r);
    assert.deepEqual(q.startNow, [cmd('core'), cmd('guide')]);
    assert.equal(Object.hasOwn(q, 'heldBack'), false);
  } finally { r.cleanup(); }
});

test('queue holds tracker issues by their title and body, behind a running job or a start in the same plan (#192 AC12)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job('create', '--title', 'Core work', '--body', 'Touches factory/lib/core.mts.', '--no-setup').code, 0);
    const h = makeHost(r);
    h.host({ issues: [
      { number: 201, title: 'Plan starts by file in factory/lib/core.mts', body: '', labels: [] },
      { number: 202, title: 'Guide', body: 'Edit `docs/guide.md`.', labels: [] },
      { number: 203, title: 'Also guide', body: 'See docs/guide.md:4', labels: [] },
    ] });
    const q = queueOf(r);
    assert.equal(q.freeSlots, 2);
    assert.deepEqual(q.startNow, ['node factory/bin/job.mjs create 202']);
    assert.deepEqual(q.heldBack, [
      { number: 201, title: 'Plan starts by file in factory/lib/core.mts', waitsOn: [{ job: 'L1-core-work', paths: ['factory/lib/core.mts'] }] },
      { number: 203, title: 'Also guide', waitsOn: [{ startingNow: { number: 202 }, paths: ['docs/guide.md'] }] },
    ]);
    assert.deepEqual(q.pendingIssues, [
      { number: 201, title: 'Plan starts by file in factory/lib/core.mts' },
      { number: 202, title: 'Guide' },
      { number: 203, title: 'Also guide' },
    ]);
  } finally { r.cleanup(); }
});

test('local split: a rejected ticket drops its dependents and is not retried', () => {
  const r = makeRepo();
  try {
    const parent = splitLocally(r, 'Rebuild search', [tk('api', 'Search API'), tk('ui', 'Search page', ['api'])]);
    assert.equal(r.job('reject', startTicket(r, parent, 'api'), '--reason', 'not wanted').code, 0);
    const q = queueOf(r);
    assert.deepEqual([q.pendingTickets, q.tracking, q.blockedByDependencies, q.startNow], [undefined, undefined, undefined, []]);
    assert.match(r.job('next', parent).out, /^DONE: split into 2 local jobs, all settled: 0 of 2 merged; rejected: api; dropped: ui\.$/m);
    const count = jobCount(r);
    const ui = r.job('create', '--parent', parent, '--ticket', 'ui', '--no-setup');
    assert.equal(ui.code, 1);
    assert.match(ui.out, /Ticket "ui" will not start: it depends on "api", which was rejected\./);
    const api = r.job('create', '--parent', parent, '--ticket', 'api', '--no-setup');
    assert.equal(api.code, 0);
    assert.match(api.out, /A rejected ticket is not retried/);
    assert.equal(jobCount(r), count);
  } finally { r.cleanup(); }
});

test('local split: a child split again tracks its own tickets, and a rejected grandchild drops the uncle', () => {
  const r = makeRepo();
  try {
    const top = splitLocally(r, 'Rebuild billing', [tk('api', 'Billing API'), tk('ui', 'Billing page', ['api'])]);
    const api = startTicket(r, top, 'api');
    assert.equal(r.job('intake', api, '--decision', 'split', '--reason', 'still too big').code, 0);
    r.jobFile(present(api), 'tickets.json', JSON.stringify([tk('schema', 'API schema'), tk('routes', 'API routes', ['schema'])]));
    assert.equal(r.job('split', api).code, 0);
    const q = queueOf(r);
    assert.deepEqual(q.pendingTickets, [{ parent: api, key: 'schema', title: 'API schema' }]);
    assert.match(str(dig(list(q.tracking).find((t) => dig(t, 'id') === top), 'summary')), new RegExp(`waiting on ${api} \\(split\\)`));
    assert.equal(r.job('reject', startTicket(r, present(api), 'schema'), '--reason', 'wrong approach').code, 0);
    assert.match(r.job('next', top).out, /^DONE: split into 2 local jobs, all settled: 0 of 2 merged; rejected: api; dropped: ui\.$/m);
  } finally { r.cleanup(); }
});

test('local split: a parent that made a mistake shows the retro hint before the tracking line', () => {
  const r = makeRepo();
  try {
    const parent = splitLocally(r, 'Rebuild billing', BILLING_TICKETS, (id) => assert.equal(r.job('feedback', id, 'split it by screen').code, 0));
    assert.match(r.job('next', parent).out, /factory-retro[\s\S]*learned L1-rebuild-billing\nTRACKING: split into 3 local jobs\./);
  } finally { r.cleanup(); }
});

test('create --parent refuses bad input and creates nothing', () => {
  const r = makeRepo();
  try {
    const parent = splitLocally(r, 'Rebuild billing', BILLING_TICKETS);
    r.job('create', '--title', 'Plain job', '--no-setup');
    const usage = /Usage: create <issue-number> {2}\| {2}create --title "\.\.\." \[--body "\.\.\."\] {2}\| {2}create --parent <job> --ticket <key>/;
    const cases = [
      [['--parent', parent], usage],
      [['--ticket', 'api'], usage],
      [['7', '--parent', parent, '--ticket', 'api'], usage],
      [['--parent', '--ticket', 'api'], usage],
      [['--parent', 'L99', '--ticket', 'api'], /No job matches "L99"/],
      [['--parent', 'L2-plain-job', '--ticket', 'api'], /Job L2-plain-job is not split into local tickets\./],
      // Tickets are stored in dependency order, so docs comes before ui.
      [['--parent', parent, '--ticket', 'nope'], /Job L1-rebuild-billing has no ticket "nope"\. Its tickets: api, docs, ui\./],
    ] satisfies [string[], RegExp][];
    const count = jobCount(r);
    for (const [args, expected] of cases) {
      const out = r.job('create', ...args, '--no-setup');
      assert.equal(out.code, 1, args.join(' '));
      assert.match(out.out, expected, args.join(' '));
    }
    assert.equal(jobCount(r), count);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- pre-scoped tickets: a local split's child may skip intake

/** A ticket as tickets.json holds it, with the classification a pre-scoped one carries. */
interface TicketInput {
  key: string;
  title: string;
  body: string;
  dependsOn: string[];
  classification?: { type: string; risk: string; pain: string; surfaces: string[] };
}
const PRESCOPED_TICKETS: TicketInput[] = [
  { key: 'api', title: 'Billing API', body: TICKET_BODY, dependsOn: [], classification: { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] } },
  { key: 'docs', title: 'Billing docs', body: TICKET_BODY, dependsOn: [], classification: { type: 'feature', risk: 'medium', pain: 'high', surfaces: ['docs'] } },
  { key: 'ui', title: 'Billing page', body: TICKET_BODY, dependsOn: [] },
];

/** Asserts a child started at intake exactly as one without a classification always has. */
function assertStartedAtIntake(r: Repo, id: string) {
  const s = r.state(id);
  assert.equal(s.stage, 'intake');
  assert.deepEqual(s.history, [{ stage: 'intake', at: s.createdAt }]);
  assert.deepEqual([s.type, s.plan, Object.hasOwn(s, 'classifiedBy')], [null, null, false]);
  assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'intake.md')), false);
}

test('pre-scoped tickets: a split keeps each classification, and a classified child starts planned (AC12, AC14, AC15, AC17, AC19)', () => {
  const r = makeRepo();
  try {
    const parent = splitLocally(r, 'Rebuild billing', PRESCOPED_TICKETS);
    assert.equal(parent, 'L1-rebuild-billing');
    const { tickets } = r.state(parent);
    assert.deepEqual(tickets, PRESCOPED_TICKETS);
    assert.deepEqual(present(tickets).slice(0, 2).map((t) => Object.keys(present(t.classification))), [['type', 'risk', 'pain', 'surfaces'], ['type', 'risk', 'pain', 'surfaces']]);
    assert.equal(Object.hasOwn(present(present(tickets)[2]), 'classification'), false);

    const made = r.job('create', '--parent', parent, '--ticket', 'api', '--no-setup');
    assert.equal(made.code, 0, made.out);
    assert.match(made.out, /Created job L2-billing-api/);
    assert.match(made.out, /NEXT:.*factory-spec/);
    const api = r.state('L2-billing-api');
    assert.deepEqual(
      [api.stage, api.prevStage, api.waitingFor, api.type, api.risk, api.pain, api.surfaces, api.reviewers.map((x) => x.name), api.planReview, api.classifiedBy],
      ['spec', null, null, 'bug', 'low', 'low', ['logic'], ['code', 'qa'], false, 'decompose'],
    );
    assert.deepEqual(present(api.plan).stages, ['spec', 'spec check', 'build', 'gate', 'review (code, qa)', 'approve']);
    assert.deepEqual([api.parent, api.ticket, api.dependsOn, api.source], [parent, 'api', [], 'local']);
    assert.deepEqual(api.history, [{ stage: 'spec', at: api.createdAt, note: 'intake skipped: ticket "api" was pre-scoped by job L1-rebuild-billing' }]);
    assert.equal(jobText(r, api.id, 'intake.md'), renderPrescopedIntake({ title: 'Billing API', key: 'api', parentId: parent, parentTitle: 'Rebuild billing', classification: present(PRESCOPED_TICKETS[0]).classification }));
    assert.ok(jobText(r, api.id, 'issue.md').endsWith(`Part of job ${parent} (Rebuild billing), ticket "api".\n`));
    assert.match(jobText(r, api.id, 'brief.md'), /^- \*\*Pipeline:\*\* spec → spec check → build → gate → review \(code, qa\) → approve\r?$/m);

    const docs = r.job('create', '--parent', parent, '--ticket', 'docs', '--no-setup');
    assert.equal(docs.code, 0, docs.out);
    assert.match(docs.out, /NEXT:.*factory-design/);
    const d = r.state('L3-billing-docs');
    assert.deepEqual([d.stage, d.planReview, d.reviewers.map((x) => x.name)], ['design', true, ['code', 'qa', 'security', 'architecture']]);
    assert.deepEqual(present(d.plan).stages, ['design', 'spec', 'spec check', 'human plan review', 'build', 'gate', 'review (code, qa, security, architecture)', 'approve']);

    const ui = r.job('create', '--parent', parent, '--ticket', 'ui', '--no-setup');
    assert.equal(ui.code, 0, ui.out);
    assert.match(ui.out, /NEXT:.*factory-intake/);
    assert.doesNotMatch(ui.out, /^Ticket "ui"/m);
    assertStartedAtIntake(r, 'L4-billing-page');

    const timeLine = (id: string) => r.job('status', id).out.split(/\r?\n/).find((l) => l.trimStart().startsWith('time:'));
    assert.doesNotMatch(present(timeLine(api.id)), /intake/);
    assert.match(present(timeLine('L4-billing-page')), /intake/);
  } finally { r.cleanup(); }
});

test('pre-scoped tickets: split refuses an invalid classification and saves nothing (AC13)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job('create', '--title', 'Rebuild billing', '--no-setup').code, 0);
    const id = 'L1-rebuild-billing';
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'separate pieces').code, 0);
    const { pain, ...noPain } = present(present(PRESCOPED_TICKETS[0]).classification);
    assert.equal(pain, 'low');
    r.jobFile(id, 'tickets.json', JSON.stringify([{ ...PRESCOPED_TICKETS[0], classification: noPain }, ...PRESCOPED_TICKETS.slice(1)]));
    const split = r.job('split', id);
    assert.equal(split.code, 1, split.out);
    assert.ok(split.out.includes('tickets.json needs fixing:'), split.out);
    assert.ok(split.out.includes('  - Ticket 1: "classification" is missing "pain".'), split.out);
    const s = r.state(id);
    assert.equal(s.stage, 'decompose');
    assert.equal(Object.hasOwn(s, 'tickets'), false);
  } finally { r.cleanup(); }
});

test('pre-scoped tickets: a classification that became invalid after the split falls back to intake (AC16)', () => {
  const r = makeRepo();
  try {
    const parent = splitLocally(r, 'Rebuild billing', PRESCOPED_TICKETS);
    const file = join(r.root, 'factory', 'jobs', parent, 'job.json');
    const job = JSON.parse(readFileSync(file, 'utf8'));
    job.tickets.find((t: unknown) => dig(t, 'key') === 'api').classification.risk = 'severe';
    writeFileSync(file, JSON.stringify(job, null, 2));
    const made = r.job('create', '--parent', parent, '--ticket', 'api', '--no-setup');
    assert.equal(made.code, 0, made.out);
    assert.ok(made.out.includes('Ticket "api" starts at intake: "classification.risk" must be one of: low, medium, high.'), made.out);
    assertStartedAtIntake(r, 'L2-billing-api');
  } finally { r.cleanup(); }
});

test('pre-scoped tickets: sending the child back to intake re-plans it (AC18)', () => {
  const r = makeRepo();
  try {
    const parent = splitLocally(r, 'Rebuild billing', PRESCOPED_TICKETS);
    const api = startTicket(r, parent, 'api');
    assert.equal(r.job('block', api, '--reason', 'x').code, 0);
    assert.equal(r.job('feedback', api, 'rate it again', '--to', 'intake').code, 0);
    assert.equal(r.state(present(api)).stage, 'intake');
    r.jobFile(present(api), 'intake.md', '# Intake\n');
    const accepted = r.job('intake', api, '--decision', 'accept', '--type', 'feature', '--risk', 'medium', '--surfaces', 'logic', '--reason', 'ok');
    assert.equal(accepted.code, 0, accepted.out);
    const s = r.state(present(api));
    assert.deepEqual([Object.hasOwn(s, 'classifiedBy'), s.risk, s.stage, present(s.plan).stages[0]], [false, 'medium', 'design', 'intake']);
  } finally { r.cleanup(); }
});

test('create: a local id is one past the highest job directory, and a failed worktree leaves no directory behind', () => {
  const r = makeRepo();
  try {
    mkdirSync(join(r.root, 'factory', 'jobs', 'L9-stray'), { recursive: true });
    assert.match(r.job('create', '--title', 'X', '--no-setup').out, /Created job L10-x /);
  } finally { r.cleanup(); }
  const w = makeRepo();
  try {
    w.g('branch', 'factory/L1-x');
    const out = w.job('create', '--title', 'X', '--no-setup');
    assert.equal(out.code, 1);
    assert.match(out.out, /Could not create worktree/);
    assert.equal(existsSync(join(w.root, 'factory', 'jobs', 'L1-x')), false);
  } finally { w.cleanup(); }
});

/** Issue 7, decomposed into api and ui (ui depends on api), with the stub host behind it. */
function issueToSplit(r: Repo) {
  const h = makeHost(r);
  assert.equal(r.job('create', '7', '--no-setup').code, 0);
  const id = '7-add-a';
  r.jobFile(id, 'tickets.json', JSON.stringify([tk('api', 'Billing API'), tk('ui', 'Billing page', ['api'])]));
  return { h, id };
}

test('split: an issue job split with GitHub off takes the local path and calls no host', () => {
  const r = makeRepo();
  try {
    const { h, id } = issueToSplit(r);
    const logged = h.log().length;
    r.env.FACTORY_NO_GH = '1';
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    assert.equal(r.job('split', id).code, 0);
    const s = r.state(id);
    assert.deepEqual([s.stage, present(s.tickets).map((t) => t.key), s.children], ['split', ['api', 'ui'], undefined]);
    assert.equal(h.log().length, logged);
  } finally { r.cleanup(); }
});

test('split: with GitHub on, tickets are filed on the tracker in dependency order', () => {
  const r = makeRepo();
  try {
    const { h, id } = issueToSplit(r);
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    assert.equal(r.job('split', id).code, 0);
    const log = h.log();
    const ui = log.slice(log.indexOf('issue create --title Billing page'));
    assert.ok(log.indexOf('issue create --title Billing API') < log.indexOf('issue create --title Billing page'), 'api is filed first');
    assert.match(ui, /Part of #7\.\nDepends on #101/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.children, s.tickets], ['split', { api: 101, ui: 102 }, undefined]);
    assert.ok(log.includes('issue edit 7 --remove-label factory\n'));
    assert.match(r.job('next', id).out, /^DONE: job is split\.$/m);
  } finally { r.cleanup(); }
});

test('split: with GitHub on, a child ticket is filed with the local roots blanked, and tickets.json keeps them (#218)', () => {
  const r = makeRepo();
  try {
    const { h, id } = issueToSplit(r);
    const notes = `Notes in ${r.root}/notes/t.md and ${PIECED_HOME}/u.md.`;
    const tickets = JSON.stringify([{ ...tk('api', 'Billing API'), body: `${TICKET_BODY}
${notes}` }, tk('ui', 'Billing page', ['api'])]);
    r.jobFile(id, 'tickets.json', tickets);
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    Object.assign(r.env, { HOME: PIECED_HOME, USERPROFILE: PIECED_HOME });
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const log = h.log();
    const filed = log.slice(log.indexOf('issue create --title Billing API'));
    assert.ok(loggedBody(log, 'issue create --title Billing API').includes('Notes in <root>/notes/t.md and <root>/u.md.'), filed);
    assertNoRoots(filed, [r.root, PIECED_HOME]);
    assert.equal(jobText(r, id, 'tickets.json'), tickets, 'tickets.json keeps the raw paths');
  } finally { r.cleanup(); }
});

test('pre-scoped tickets: an issue job still says it starts intake, and a tracker split never files a classification (AC19)', () => {
  const r = makeRepo();
  try {
    const h = makeHost(r);
    assert.equal(r.job('create', '7', '--no-setup').code, 0);
    const id = '7-add-a';
    assert.ok(h.log().split('\n').some((l) => l.startsWith('issue comment 7 --body ') && l.includes('picked up. Starting intake. To answer the factory')), h.log());
    assert.equal(r.state(id).stage, 'intake');
    r.jobFile(id, 'tickets.json', JSON.stringify(PRESCOPED_TICKETS.slice(0, 2)));
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const log = h.log();
    assert.ok(log.includes('issue create --title Billing API'), log);
    assert.doesNotMatch(log, /classification|"risk"/);
    assert.deepEqual([r.state(id).children, r.state(id).tickets], [{ api: 101, docs: 102 }, undefined]);
  } finally { r.cleanup(); }
});

test('split: a tracker split cut short by a host failure is not finished locally', () => {
  const r = makeRepo();
  try {
    const { h, id } = issueToSplit(r);
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    h.host({ create: { failAfter: 1 } });
    assert.equal(r.job('split', id).code, 1);
    assert.deepEqual([r.state(id).stage, r.state(id).children], ['decompose', { api: 101 }]);
    const before = jobText(r, id, 'job.json');
    r.env.FACTORY_NO_GH = '1';
    const out = r.job('split', id);
    assert.equal(out.code, 1);
    assert.match(out.out, /Job 7-add-a already filed tickets on the tracker \(#101\); finish the split with GitHub on\./);
    assert.equal(jobText(r, id, 'job.json'), before);
    assert.equal(r.state(id).tickets, undefined);
  } finally { r.cleanup(); }
});
// ---------------------------------------------------------------- tracker split children (#277)

const API_RATING = present(present(PRESCOPED_TICKETS[0]).classification);
const DOCS_RATING = present(present(PRESCOPED_TICKETS[1]).classification);

/** Issue 7, marked split at intake with PRESCOPED_TICKETS, ready for `split 7-add-a` against the stub host. */
function trackerToSplit(r: Repo) {
  const h = makeHost(r);
  assert.equal(r.job('create', '7', '--no-setup').code, 0);
  const id = '7-add-a';
  r.jobFile(id, 'tickets.json', JSON.stringify(PRESCOPED_TICKETS));
  assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
  return { h, id };
}

// The titles of the `issue create` calls logged. A body is logged without a final line break, so the next call can
// follow it on the same line: match the calls, not lines.
const createsIn = (text: string) => [...text.matchAll(/issue create --title (.+?) --label /g)].map((m) => m[1]);
const issueCreates = (h: Host) => createsIn(h.log());

test('tracker split: each filed ticket\'s rating is recorded beside its number, and the parent stays a tracker parent (AC10, AC11)', () => {
  const r = makeRepo();
  try {
    const { h, id } = trackerToSplit(r);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const s = r.state(id);
    assert.deepEqual(s.children, { api: 101, docs: 102, ui: 103 });
    assert.deepEqual(s.childClassifications, { api: API_RATING, docs: DOCS_RATING });
    assert.deepEqual(Object.values(present(s.childClassifications)).map((c) => Object.keys(c)), [['type', 'risk', 'pain', 'surfaces'], ['type', 'risk', 'pain', 'surfaces']]);
    assert.equal(Object.hasOwn(s.childClassifications, 'ui'), false);
    assert.equal(s.tickets, undefined);
    const bodies = h.log().split('issue create ').slice(1).join('');
    assert.doesNotMatch(bodies, /classification|"risk"/);
    const queue = JSON.parse(r.job('queue').out);
    assert.equal(Object.hasOwn(queue, 'pendingTickets'), false);
    assert.equal(Object.hasOwn(queue, 'tracking'), false);
    assert.ok(list(queue.startNow || []).every((cmd) => !String(cmd).includes('--parent')), JSON.stringify(queue));
  } finally { r.cleanup(); }
});

test('tracker split: a host failure saves the rating with the number, and a retry does not backfill it (AC12)', () => {
  const r = makeRepo();
  try {
    const { h, id } = trackerToSplit(r);
    h.host({ create: { failAfter: 1 } });
    assert.equal(r.job('split', id).code, 1);
    const cut = r.state(id);
    assert.deepEqual([cut.stage, cut.children, cut.childClassifications], ['decompose', { api: 101 }, { api: API_RATING }]);
    r.jobFile(id, 'tickets.json', JSON.stringify([{ ...PRESCOPED_TICKETS[0], classification: { ...API_RATING, risk: 'high' } }, ...PRESCOPED_TICKETS.slice(1)]));
    h.host({ created: 101 });
    const retry = r.job('split', id);
    assert.equal(retry.code, 0, retry.out);
    assert.deepEqual(r.state(id).children, { api: 101, docs: 102, ui: 103 });
    assert.equal(present(present(r.state(id).childClassifications).api).risk, 'low', 'the record is what was filed, not the current tickets.json');
  } finally { r.cleanup(); }
});

test('tracker split: a hand-edited childClassifications cannot break the split (AC12a)', () => {
  for (const value of ['x', [], null]) {
    const r = makeRepo();
    try {
      const { h, id } = trackerToSplit(r);
      r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), childClassifications: value }, null, 2));
      const split = r.job('split', id);
      assert.equal(split.code, 0, `${JSON.stringify(value)}: ${split.out}`);
      const s = r.state(id);
      assert.equal(s.stage, 'split');
      assert.deepEqual(s.children, { api: 101, docs: 102, ui: 103 });
      assert.deepEqual(s.childClassifications, { api: API_RATING, docs: DOCS_RATING }, JSON.stringify(value));
      assert.deepEqual(issueCreates(h), ['Billing API', 'Billing docs', 'Billing page'], 'each ticket is filed once');
    } finally { r.cleanup(); }
  }
});

// ---------------------------------------------------------------- tracker split: a ticket counts as filed only by its own number (#293)

/** Issue 7, marked split at intake, with tickets keyed `constructor` and `ui` (ui depends on constructor). */
function constructorToSplit(r: Repo) {
  const h = makeHost(r);
  assert.equal(r.job('create', '7', '--no-setup').code, 0);
  const id = '7-add-a';
  r.jobFile(id, 'tickets.json', JSON.stringify([tk('constructor', 'Billing API'), tk('ui', 'Billing page', ['constructor'])]));
  assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
  return { h, id };
}

// The parent comments logged, each to the end of its line. Like issueCreates, match the calls: one can follow a body on its line.
const parentComments = (text: string) => [...text.matchAll(/issue comment 7 --body .*/g)].map((m) => m[0]);

test('tracker split: a ticket keyed constructor is filed, not read as the inherited Object (#293 AC2)', () => {
  const r = makeRepo();
  try {
    const { h, id } = constructorToSplit(r);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const log = h.log();
    assert.deepEqual(issueCreates(h), ['Billing API', 'Billing page']);
    assert.match(log.slice(log.indexOf('issue create --title Billing page')), /Part of #7\.\nDepends on #101/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.children], ['split', { constructor: 101, ui: 102 }]);
    assert.ok(parentComments(log).some((l) => l.includes('split into #101, #102.')), log);
    assert.doesNotMatch(log, /function Object/);
    assert.doesNotMatch(jobText(r, id, 'job.json'), /function Object/);
  } finally { r.cleanup(); }
});

test('tracker split: a retry after a host failure files nothing twice when a key is constructor (#293 AC3)', () => {
  const r = makeRepo();
  try {
    const { h, id } = constructorToSplit(r);
    h.host({ create: { failAfter: 1 } });
    const first = h.log().length;
    assert.equal(r.job('split', id).code, 1);
    assert.deepEqual(createsIn(h.log().slice(first)), ['Billing API', 'Billing page'], 'Billing page is logged, then refused');
    assert.deepEqual([r.state(id).stage, r.state(id).children], ['decompose', { constructor: 101 }]);
    h.host({ created: 101 });
    const retry = h.log().length;
    const again = r.job('split', id);
    assert.equal(again.code, 0, again.out);
    const since = h.log().slice(retry);
    assert.deepEqual(createsIn(since), ['Billing page'], 'Billing API is not filed again');
    assert.deepEqual(issueCreates(h), ['Billing API', 'Billing page', 'Billing page']);
    assert.deepEqual(r.state(id).children, { constructor: 101, ui: 102 });
    assert.match(since, /Depends on #101/);
    assert.ok(parentComments(since).some((l) => l.includes('split into #101, #102.')), since);
  } finally { r.cleanup(); }
});

test('tracker split: a hand-edited children that is not a plain object cannot break the split (#293 AC4)', () => {
  for (const value of ['x', [], null]) {
    const r = makeRepo();
    try {
      const { h, id } = trackerToSplit(r);
      r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), children: value }, null, 2));
      const split = r.job('split', id);
      assert.equal(split.code, 0, `${JSON.stringify(value)}: ${split.out}`);
      const s = r.state(id);
      assert.equal(s.stage, 'split');
      assert.deepEqual(s.children, { api: 101, docs: 102, ui: 103 }, JSON.stringify(value));
      assert.deepEqual(issueCreates(h), ['Billing API', 'Billing docs', 'Billing page'], 'each ticket is filed once');
    } finally { r.cleanup(); }
  }
});

test('tracker split: an own value that is not a positive safe integer is filed again (#293 AC5)', () => {
  const r = makeRepo();
  try {
    const { h, id } = trackerToSplit(r);
    r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), children: { api: '101', docs: 102 } }, null, 2));
    h.host({ created: 102 });
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    assert.deepEqual(issueCreates(h), ['Billing API', 'Billing page'], 'docs is not filed again');
    assert.deepEqual(r.state(id).children, { api: 103, docs: 102, ui: 104 });
    assert.ok(parentComments(h.log()).some((l) => l.includes('split into #103, #102, #104.')), h.log());
  } finally { r.cleanup(); }
});

test('tracker child: a recorded child starts planned and its issue cannot change the rating; others run intake (AC13 to AC16)', () => {
  const r = makeRepo();
  const issue = (n: number, title: string, body = '') => ({ issue: { title, body, url: `https://example.invalid/o/r/issues/${n}` } });
  const commentFor = (h: Host, n: number) => h.log().split('\n').filter((l) => l.startsWith(`issue comment ${n} --body `));
  try {
    const { h, id } = trackerToSplit(r);
    assert.equal(r.job('split', id).code, 0);
    // AC13: the body claims a higher risk; only the parent's record is read.
    h.host(issue(101, 'Billing API', 'Risk: high. Type: feature. Surfaces: auth, pii. This is a large change.'));
    const api = r.job('create', '101', '--no-setup');
    assert.equal(api.code, 0, api.out);
    assert.match(api.out, /Created job 101-billing-api/);
    assert.match(api.out, /^NEXT:.*factory-spec/m);
    assert.doesNotMatch(api.out, /^Issue #101/m);
    const s = r.state('101-billing-api');
    assert.deepEqual(
      [s.stage, s.prevStage, s.waitingFor, s.issue, s.source, s.type, s.risk, s.pain, s.surfaces, s.planReview, s.classifiedBy],
      ['spec', null, null, 101, 'issue', 'bug', 'low', 'low', ['logic'], false, 'decompose'],
    );
    // #112 AC20: a bug child is planned with its recurrence checked; its body carries no Factory-Source key.
    assert.deepEqual([present(s.recurrence).status, present(s.recurrence).count, s.sourceKey], ['checked', 0, null]);
    assert.deepEqual(s.reviewers.map((x) => x.name), ['code', 'qa']);
    assert.deepEqual(present(s.plan).stages, ['spec', 'spec check', 'build', 'gate', 'review (code, qa)', 'approve']);
    assert.deepEqual(['parent', 'ticket', 'dependsOn'].filter((k) => Object.hasOwn(s, k)), []);
    assert.deepEqual(s.history, [{ stage: 'spec', at: s.createdAt, note: 'intake skipped: ticket "api" was pre-scoped by job 7-add-a' }]);
    assert.equal(jobText(r, '101-billing-api', 'intake.md'), renderPrescopedIntake({ title: 'Billing API', key: 'api', parentId: '7-add-a', parentTitle: 'Add a', parentIssue: 7, issue: 101, classification: API_RATING }));
    assert.match(jobText(r, '101-billing-api', 'issue.md'), /Risk: high\. Type: feature\./);
    assert.ok(jobText(r, '101-billing-api', 'brief.md').split(/\r?\n/).includes('- **Pipeline:** spec → spec check → build → gate → review (code, qa) → approve'));
    // AC16: the start comment names the stage the job starts at.
    assert.ok(commentFor(h, 101).some((l) => l.includes('picked up. Starting spec. To answer the factory')), h.log());

    // AC14: the docs child starts at design; the unrated ui child and an unrelated issue run intake.
    h.host(issue(102, 'Billing docs'));
    const docs = r.job('create', '102', '--no-setup');
    assert.equal(docs.code, 0, docs.out);
    const d = r.state('102-billing-docs');
    assert.deepEqual([d.stage, d.planReview, Object.hasOwn(d, 'recurrence')], ['design', true, false]);
    assert.deepEqual(d.reviewers.map((x) => x.name), ['code', 'qa', 'security', 'architecture']);
    assert.match(docs.out, /^NEXT:.*factory-design/m);
    h.host(issue(103, 'Billing page'));
    const ui = r.job('create', '103', '--no-setup');
    assert.equal(ui.code, 0, ui.out);
    assert.match(ui.out, /^Issue #103 starts at intake: Job 7-add-a recorded no classification for ticket "ui"\.$/m);
    assertStartedAtIntake(r, '103-billing-page');
    assert.ok(commentFor(h, 103).some((l) => l.includes('picked up. Starting intake. To answer the factory')), h.log());
    h.host(issue(55, 'Other work'));
    const other = r.job('create', '55', '--no-setup');
    assert.equal(other.code, 0, other.out);
    assert.doesNotMatch(other.out, /^Issue #55/m);
    assertStartedAtIntake(r, '55-other-work');

    // AC15: once the child ran, a re-run goes through intake.
    assert.equal(r.job('reject', '101-billing-api', '--reason', 'x').code, 0);
    h.host(issue(101, 'Billing API', 'Risk: high. Type: feature. Surfaces: auth, pii. This is a large change.'));
    const again = r.job('create', '101', '--no-setup');
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /^Issue #101 starts at intake: Issue #101 already ran as job 101-billing-api \(stage rejected\), so it goes through intake again\.$/m);
    assertStartedAtIntake(r, '101-billing-api-r2');
  } finally { r.cleanup(); }
});

test('a clean merged job can be sampled for a routine retro', () => {
  const r = makeRepo({ memory: { sampleCleanJobs: 1 } });
  try {
    const id = toBuild(r, 'Clean job');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    passAllReviews(r, id);
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    assert.match(out, /picked for a routine retro/);
    assert.equal(r.state(id).learn, 'pending');
  } finally { r.cleanup(); }
});

test('a job that finishes with sloppy work and no mistakes owes a retro, and stats shows it by month (#242 AC14, AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Sloppy only');
    r.jobFile(id, 'spec.md', '# Spec\n');
    assert.equal(r.job('spec-done', id).code, 1);
    const stats = JSON.parse(r.job('stats').out);
    assert.deepEqual(stats.sloppyWorkByMonth.months.map((m: unknown) => [dig(m, 'month'), dig(m, 'byStage', 'spec', 'occurrences')]), [[present(r.state(id).createdAt).slice(0, 7), 1]]);
    assert.deepEqual([stats.sloppyWorkByMonth.undated, stats.sloppyWorkByMonth.dropped], [0, 0]);
    assert.equal(stats.sloppyWork.byStage.spec.occurrences, 1);
    const rejected = r.job('reject', id, '--reason', 'not needed');
    assert.equal(rejected.code, 0);
    const lines = rejected.out.split(/\r?\n/).map((l) => l.trim());
    const done = lines.indexOf('DONE: job is rejected, and it handed on 1 piece(s) of sloppy work along the way: spec-no-criteria (spec) x1.');
    assert.ok(done >= 0, rejected.out);
    assert.match(present(lines[done + 1]), /^NEXT: .*factory-retro/);
    assert.deepEqual([r.state(id).learn, r.state(id).mistakes], ['pending', []]);
    const row = present(queueOf(r).toLearn.find((j) => j.id === id));
    assert.deepEqual([row.id, row.mistakes, row.sloppy], [id, 0, 1]);
    assert.equal(r.job('learned', id).code, 0);
    assert.equal(r.state(id).learn, 'done');
  } finally { r.cleanup(); }
});

test('a job rejected with no mistakes and no sloppy work owes no retro (#242 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Nothing wrong');
    const rejected = r.job('reject', id, '--reason', 'not needed');
    assert.equal(rejected.code, 0);
    assert.deepEqual([r.state(id).learn, r.state(id).sloppyWork], ['none', []]);
    assert.equal(present(rejected.out.trim().split(/\r?\n/).at(-1)).trim(), 'DONE: job is rejected.');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- usage and cost

// Synthetic transcript lines; nothing is copied from a real transcript.
let clock = 0;
const tline = (id: string, { model = 'claude-opus-5-5', input = 1000, output = 2000, cacheRead = 3000, cacheWrite = 4000, text = 'ok', version }: { model?: string; input?: number; output?: number; cacheRead?: number; cacheWrite?: number; text?: string; version?: string } = {}) => JSON.stringify({
  type: 'assistant', timestamp: new Date(Date.UTC(2026, 11, 1, 0, 0, ++clock)).toISOString(), ...(version === undefined ? {} : { version }),
  message: { id, model, content: [{ type: 'text', text }], usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite } },
});
/** A folder of transcript files a test writes, and its removal. */
interface Transcripts {
  dir: string;
  write: (rel: string, lines: string[], append?: boolean) => string;
  cleanup: () => void;
}
function transcripts(): Transcripts {
  const dir = mkdtempSync(join(tmpdir(), 'factory-transcripts-'));
  const write = (rel: string, lines: string[], append = false) => {
    const file = join(dir, ...rel.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${lines.join('\n')}\n`, { flag: append ? 'a' : 'w' });
    return file;
  };
  return { dir, write, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const transcriptRecords = (r: Repo, id: string) => r.state(id).usage.filter((u) => u.source === 'transcript');

test('usage --transcript records split tokens per model, keeps no text or path, and ms once per call', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Split spend');
    const sentinel = ['SENT', 'INEL', String(process.pid)].join('-');
    const file = t.write('sess-1/subagents/agent-a1.jsonl', [
      JSON.stringify({ type: 'user', message: { content: `${sentinel} prompt` } }),
      tline('m1', { text: sentinel }), tline('m2', { model: 'claude-sonnet-5-5', input: 10, output: 20, cacheRead: 30, cacheWrite: 40 }), tline('m3'),
      '{broken',
    ]);
    const out = r.job('usage', id, '--stage', 'build', '--transcript', file, '--ms', '1500');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /skipped 1 transcript lines/);
    assert.match(out.out, /^Recorded 3 messages for build: claude-opus-5-5 in 2k out 4k cache read 6k cache write 8k; claude-sonnet-5-5 in 10 out 20 cache read 30 cache write 40$/m);
    assert.doesNotMatch(out.out, new RegExp(t.dir.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')), 'the path is never printed');
    const recs = transcriptRecords(r, id);
    assert.deepEqual(recs.map((u) => [u.model, u.messages, u.ms, u.run, present(u.slice).session, present(u.slice).agent]), [
      ['claude-opus-5-5', 2, 1500, 'sess-1:a1:m3', 'sess-1', 'a1'], ['claude-sonnet-5-5', 1, null, 'sess-1:a1:m3', 'sess-1', 'a1'],
    ]);
    const raw = readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
    assert.equal(raw.includes(sentinel), false, 'no transcript text in job.json');
    assert.equal(raw.includes(t.dir) || raw.includes(JSON.stringify(t.dir).slice(1, -1)) || raw.includes('factory-transcripts-'), false, 'no transcript path in job.json');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --transcript records what the run read into context by kind of call, with no text, and stats pools it (#472)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Context spend');
    const sentinel = ['SENT', 'INEL', String(process.pid)].join('-');
    const withTool = JSON.parse(tline('m1'));
    withTool.message.content = [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: `sed -n 1,9p ${sentinel}.js` } }];
    const file = t.write('sess-ctx/subagents/agent-c1.jsonl', [
      JSON.stringify(withTool),
      JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: `${sentinel} ${'x'.repeat(200)}` }] } }),
      tline('m2'),
    ]);
    const out = r.job('usage', id, '--stage', 'build', '--transcript', file);
    assert.equal(out.code, 0, out.out);
    const [rec] = transcriptRecords(r, id);
    assert.deepEqual(present(rec).context, { toolChars: sentinel.length + 201, calls: 1, top: [{ key: 'shell:sed', chars: sentinel.length + 201, calls: 1 }] });
    assert.equal(readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8').includes(sentinel), false, 'no command or result text in job.json');
    const stats = JSON.parse(r.job('stats').out);
    assert.deepEqual(stats.context.byStage.build, { runs: 1, toolChars: sentinel.length + 201, top: [{ key: 'shell:sed', chars: sentinel.length + 201, calls: 1, share: 1 }] });
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --transcript records only what a resumed subagent added, and nothing when nothing is new', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const a = toBuild(r, 'First job');
    const b = toBuild(r, 'Second job');
    const file = t.write('sess-2/subagents/workflows/wf_1/agent-x.jsonl', [tline('m1'), tline('m2')]);
    assert.equal(r.job('usage', a, '--stage', 'build', '--transcript', file).code, 0);
    const before = r.state(a).usage;
    const again = r.job('usage', a, '--stage', 'build', '--transcript', file);
    assert.equal(again.code, 0);
    assert.match(again.out, new RegExp(`^No new usage since ${present(present(before[0]).slice).lastAt}\\.$`, 'm'));
    assert.equal(r.state(a).usage.length, 1, 'nothing written');
    t.write('sess-2/subagents/workflows/wf_1/agent-x.jsonl', [tline('m3', { input: 7 }), tline('m4', { input: 9 })], true);
    assert.equal(r.job('usage', b, '--stage', 'review', '--transcript', file).code, 0);
    const second = transcriptRecords(r, b);
    assert.deepEqual(second.map((u) => [u.messages, u.input, present(u.slice).firstMessageId, present(u.slice).lastMessageId]), [[2, 16, 'm3', 'm4']]);
    assert.deepEqual(r.state(a).usage, before, 'the first record is unchanged');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --transcript charges a main session to two jobs without counting a message twice', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const a = toBuild(r, 'Job A');
    const b = toBuild(r, 'Job B');
    const file = t.write('main-sess.jsonl', [tline('o1'), tline('o2'), tline('syn', { model: '<synthetic>' })]);
    assert.equal(r.job('usage', a, '--stage', 'orchestrator', '--transcript', file).code, 0);
    const before = r.state(a).usage;
    assert.deepEqual(before.map((u) => [present(u.slice).session, present(u.slice).agent, u.messages, u.run]), [['main-sess', null, 2, 'main-sess:main:o2']]);
    t.write('main-sess.jsonl', [tline('o3')], true);
    assert.equal(r.job('usage', b, '--stage', 'orchestrator', '--transcript', file).code, 0);
    assert.deepEqual(transcriptRecords(r, b).map((u) => [u.messages, present(u.slice).firstMessageId]), [[1, 'o3']]);
    assert.deepEqual(r.state(a).usage, before);
    // A newest record without a usable time, whose message is gone: nothing is recounted, and it says so.
    const lost = r.state(b);
    present(present(lost.usage[0]).slice).lastAt = '';
    writeFileSync(join(r.root, 'factory', 'jobs', b, 'job.json'), JSON.stringify(lost));
    t.write('main-sess.jsonl', [tline('o9')]);
    const out = r.job('usage', b, '--stage', 'orchestrator', '--transcript', file);
    assert.deepEqual([out.code !== 0, /its time is unknown; nothing recorded/.test(out.out), r.state(b).usage.length], [true, true, 1]);
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --transcript reads the key from the path, and refuses paths, files and flags it cannot use', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Bad calls');
    const good = [tline('k1')];
    const okFiles = [['s1/subagents/agent-abc.jsonl', 's1', 'abc'], ['s2/subagents/workflows/wf_1/agent-abc.jsonl', 's2', 'abc'], ['s3.jsonl', 's3', null]] satisfies [string, string, string | null][];
    for (const [rel, session, agent] of okFiles) {
      assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', t.write(rel, good)).code, 0, rel);
      assert.deepEqual([present(present(transcriptRecords(r, id).at(-1)).slice).session, present(present(transcriptRecords(r, id).at(-1)).slice).agent], [session, agent], rel);
    }
    const count = r.state(id).usage.length;
    const usage = /Usage: usage <job> --stage/;
    const named = /Usage: usage <job> --stage[^]*expected <session>\.jsonl or <session>\/subagents\/agent-<id>\.jsonl/;
    const refused = [
      [['--transcript', t.write('s4/subagents/workflows/wf_1/journal.jsonl', good)], named],
      [['--transcript', t.write('loose/agent-abc.jsonl', good)], named],
      [['--transcript', t.write('s5/notes.txt', good)], named],
      [['--transcript', t.write('bad id!.jsonl', good)], named],
      [['--transcript', t.write('s10/subagents/agent-x.y.jsonl', good)], named],
      [['--transcript', t.write(`${'s'.repeat(129)}.jsonl`, good)], named],
      [['--transcript'], usage],
      [['--transcript', t.write('s6.jsonl', good), '--tokens', '5'], usage],
      [[], usage],
      [['--tokens'], usage],
      [['--transcript', join(t.dir, 'missing.jsonl')], /Cannot read transcript missing\.jsonl: ENOENT/],
      [['--transcript', t.write('s7.jsonl', [JSON.stringify({ type: 'user', message: {} })])], /no usage found in transcript; has the format changed\?/],
    ] satisfies [string[], RegExp][];
    for (const [args, message] of refused) {
      const out = r.job('usage', id, '--stage', 'build', ...args);
      assert.notEqual(out.code, 0, args.join(' '));
      assert.match(out.out, present(message), args.join(' '));
      assert.equal(out.out.includes(t.dir), false, `the folder is not printed: ${args.join(' ')}`);
    }
    const noStage = r.job('usage', id, '--transcript', t.write('s8.jsonl', good));
    assert.notEqual(noStage.code, 0);
    assert.match(noStage.out, usage);
    const onlySynthetic = r.job('usage', id, '--stage', 'build', '--transcript', t.write('s9.jsonl', [tline('z', { model: '<synthetic>' })]));
    assert.equal(onlySynthetic.code, 0);
    assert.match(onlySynthetic.out, /No new usage/);
    assert.equal(r.state(id).usage.length, count, 'no failure wrote anything');
    assert.equal(r.job('usage', id, '--stage', 'spec', '--model', 'opus', '--tokens', '500', '--ms', '9').code, 0);
    const legacy = present(r.state(id).usage.at(-1));
    assert.deepEqual(Object.keys(legacy), ['stage', 'model', 'tokens', 'ms', 'source', 'identity', 'recordedAt']);
    assert.deepEqual([legacy.stage, legacy.model, legacy.tokens, legacy.ms, legacy.source], ['spec', 'opus', 500, 9, 'legacy']);
  } finally { t.cleanup(); r.cleanup(); }
});

test('status shows cost, tokens by kind, stage and model, unpriced and legacy tokens; stats returns the usage object', () => {
  const r = makeRepo({ pricing: { opus: 15 } });
  const t = transcripts();
  try {
    const id = toBuild(r, 'Count spend');
    assert.match(r.job('status', id).out, /^usage: none recorded$/m);
    assert.equal(r.job('usage', id, '--stage', 'spec', '--model', 'opus', '--tokens', '1200000').code, 0);
    let status = r.job('status', id).out;
    assert.match(status, /^ {2}legacy, unsplit: 1\.2M tokens \(~\$18\.00 at the old flat rate\)$/m);
    assert.doesNotMatch(status, /^cost:|^tokens:|by stage:/m, 'a legacy-only job shows only the legacy line');
    const file = t.write('s/subagents/agent-q.jsonl', [
      tline('a', { input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0, version: '2.1.340' }),
      tline('b', { model: 'claude-haiku-5-5', input: 30000, output: 0, cacheRead: 0, cacheWrite: 0, version: '2.1.340' }),
    ]);
    status = r.job('status', id).out;
    assert.match(status, /^ {2}runs:\r?\n {4}spec unknown on opus via unknown \(1 run\)$/m, 'a legacy-only job lists its run');
    assert.doesNotMatch(status, /by stage:|by CLI:/);
    assert.equal(r.job('usage', id, '--stage', 'build', '--agent', 'factory-builder', '--cli', 'claude-code', '--transcript', file).code, 0);
    status = r.job('status', id).out;
    assert.match(status, /^cost: {3}~\$4\.00 \+ unpriced at standard rates \(pricing 2026-12-06\)$/m, 'a partly unpriced total is never shown as complete');
    assert.match(status, /^tokens: in 1\.0M · out 0 · cache read 0 · cache write 0$/m);
    assert.match(status, /^ {2}by stage: build ~\$4\.00 \+ unpriced$/m, 'the legacy-only spec stage is left out');
    assert.match(status, /^ {2}by model: claude-opus-5-5 ~\$4\.00, claude-haiku-5-5 unpriced$/m);
    assert.match(status, /^ {2}unpriced: claude-haiku-5-5 30k tokens$/m);
    assert.match(status, /^ {2}legacy, unsplit: 1\.2M tokens/m);
    const lines = status.split(/\r?\n/);
    const order = ['  by CLI: claude-code ~$4.00 + unpriced', '  runs:', '    spec unknown on opus via unknown (1 run)', '    build factory-builder on claude-opus-5-5, claude-haiku-5-5 via claude-code 2.1.340 (1 run)'].map((l) => lines.indexOf(l));
    assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > present(order[i - 1]))), `by CLI and runs lines in order: ${order}`);
    assert.ok(lines.indexOf('  by CLI: claude-code ~$4.00 + unpriced') === lines.findIndex((l) => l.startsWith('  by model: ')) + 1, 'by CLI follows by model');
    assert.ok(lines.findIndex((l) => l.startsWith('  legacy, unsplit:')) < present(order[1]), 'runs come after the legacy line');
    const stats = JSON.parse(r.job('stats').out);
    assert.deepEqual(Object.keys(stats.usage.byCli), ['unknown', 'claude-code']);
    assert.equal(stats.usage.byCli.unknown.legacyTokens, 1200000);
    assert.equal(stats.usage.byCli['claude-code'].cost, 4);
    assert.equal(stats.usage.total.cost, 4);
    assert.equal(stats.usage.total.legacyTokens, 1200000);
    assert.equal(stats.usage.byJob[id].cost, 4);
    assert.deepEqual(stats.pricing, { source: 'https://platform.claude.com/docs/en/about-claude/pricing', asOf: '2026-12-06' });
    assert.deepEqual(stats.pricingErrors, []);
    assert.equal(stats.tokens, undefined);
  } finally { t.cleanup(); r.cleanup(); }
});

// The sha256 the factory stores for a brief: over its bytes with CR LF folded to LF.
const lfHash = (text: string) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
const metaSentinel = () => ['META', 'SENT', String(process.pid)].join('-');
const META = () => `{"agentType":"factory-builder","description":"${metaSentinel()} free text that must never be stored"}`;
const transcriptJob = (sentinel: string) => [
  JSON.stringify({ type: 'user', message: { content: `${sentinel} prompt` } }),
  tline('m1', { text: sentinel, version: '2.1.340' }),
  tline('m2', { model: 'claude-sonnet-5-5', input: 10, output: 20, cacheRead: 30, cacheWrite: 40, version: '2.1.340' }),
];

test('usage records who ran a subagent, from the flags, the meta file and the transcript, with the brief hash over LF bytes (#104 AC10)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Identity');
    const brief = join(r.root, 'factory', 'jobs', id, 'brief-builder.md');
    writeFileSync(brief, 'one\r\ntwo\r\n');
    const H = createHash('sha256').update('one\ntwo\n').digest('hex');
    assert.notEqual(H, createHash('sha256').update(readFileSync(brief)).digest('hex'), 'the raw bytes hash differently');
    const sentinel = ['SENT', 'INEL', String(process.pid)].join('-');
    const lines = transcriptJob(sentinel);
    const file = t.write('sess-1/subagents/agent-a1.jsonl', lines);
    t.write('sess-1/subagents/agent-a1.meta.json', [META()]);
    const out = r.job('usage', id, '--stage', 'build', '--agent', 'factory-builder', '--cli', 'claude-code', '--transcript', file);
    assert.equal(out.code, 0, out.out);
    assert.doesNotMatch(out.out, /Warning:/);
    const recs = transcriptRecords(r, id);
    assert.deepEqual(recs.map((u) => u.model), ['claude-opus-5-5', 'claude-sonnet-5-5']);
    const firstAt = JSON.parse(present(lines[1])).timestamp;
    for (const u of recs) {
      assert.deepEqual(u.identity, { agent: 'factory-builder', cli: 'claude-code', cliVersion: '2.1.340', briefHash: H });
      assert.equal(present(u.slice).firstAt, firstAt);
    }
    const raw = readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
    for (const text of [metaSentinel(), sentinel, t.dir, JSON.stringify(t.dir).slice(1, -1), 'factory-transcripts-']) assert.equal(raw.includes(text), false, 'no meta text, transcript text or path in job.json');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage takes the agent from a regular, small, JSON meta file of the right shape, and otherwise records unknown without a warning (#104 AC11)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Meta files');
    const cases = [
      ['none', () => {}],
      ['big', (meta) => {
        const [open, close] = ['{"agentType":"factory-builder","pad":"', '"}'];
        writeFileSync(meta, `${open}${'x'.repeat(65537 - open.length - close.length)}${close}`);
      }],
      ['notjson', (meta) => writeFileSync(meta, '{not json')],
      ['badname', (meta) => writeFileSync(meta, '{"agentType":"bad name"}')],
      ['folder', (meta) => { mkdirSync(meta); }],
    ] satisfies [string, (meta: string) => void][];
    for (const [name, make] of cases) {
      for (const agent of [[], ['--agent', 'factory-qa']]) {
        const session = `${name}${agent.length}`;
        const file = t.write(`${session}/subagents/agent-a1.jsonl`, [tline(`${session}-m`, { version: '2.1.340' })]);
        const meta = join(dirname(file), 'agent-a1.meta.json');
        make(meta);
        if (name === 'big') assert.equal(statSync(meta).size, 65537);
        const out = r.job('usage', id, '--stage', 'build', ...agent, '--transcript', file);
        assert.equal(out.code, 0, `${name} ${out.out}`);
        assert.doesNotMatch(out.out, /Warning:/, name);
        const rec = present(transcriptRecords(r, id).at(-1));
        assert.equal(present(rec.slice).session, session);
        assert.equal(present(rec.identity).agent, agent.length ? 'factory-qa' : 'unknown', name);
      }
    }
    const file = t.write('good/subagents/agent-a1.jsonl', [tline('good-m')]);
    t.write('good/subagents/agent-a1.meta.json', [META()]);
    assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', file).code, 0);
    assert.equal(present(present(transcriptRecords(r, id).at(-1)).identity).agent, 'factory-builder');
    const main = t.write('main-x.jsonl', [tline('main-m')]);
    t.write('main-x.meta.json', [META()]);
    assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', main).code, 0);
    assert.equal(present(present(transcriptRecords(r, id).at(-1)).identity).agent, 'unknown', 'a main session reads no meta file');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage drops flag values of the wrong shape with a warning, warns on a disagreeing agent, and resolves nothing when nothing is recorded (#104 AC12)', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Bad flags');
    const H2 = lfHash(readFileSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md'), 'utf8'));
    const file = t.write('bad-flags.jsonl', transcriptJob('x'));
    const out = r.job('usage', id, '--stage', 'build', '--agent', 'bad name', '--cli-version', '2.1 340', '--transcript', file);
    assert.equal(out.code, 0, out.out);
    const lines = out.out.split(/\r?\n/);
    const warnAgent = lines.indexOf('Warning: the --agent value is not of the expected shape; it was not recorded.');
    const warnVersion = lines.indexOf('Warning: the --cli-version value is not of the expected shape; it was not recorded.');
    const recorded = lines.findIndex((l) => l.startsWith('Recorded '));
    assert.ok(warnAgent >= 0 && warnVersion > warnAgent && recorded > warnVersion, out.out);
    const recs = transcriptRecords(r, id);
    assert.equal(recs.length, 2, 'the tokens are recorded');
    for (const u of recs) assert.deepEqual(u.identity, { agent: 'unknown', cli: 'unknown', cliVersion: '2.1.340', briefHash: H2 });
    const raw = readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
    for (const text of ['bad name', '2.1 340']) {
      assert.equal(out.out.includes(text), false, text);
      assert.equal(raw.includes(text), false, text);
    }
    const count = r.state(id).usage.length;
    const again = r.job('usage', id, '--stage', 'build', '--agent', 'bad name', '--transcript', file);
    assert.equal(again.code, 0);
    assert.deepEqual(again.out.trim().split(/\r?\n/).length, 1, again.out);
    assert.match(again.out, /^No new usage since /);
    assert.doesNotMatch(again.out, /Warning:/);
    assert.equal(r.state(id).usage.length, count);

    const sub = t.write('dis/subagents/agent-a1.jsonl', [tline('dis-m')]);
    t.write('dis/subagents/agent-a1.meta.json', [META()]);
    const differs = r.job('usage', id, '--stage', 'build', '--agent', 'factory-spec', '--transcript', sub);
    assert.equal(differs.code, 0);
    assert.match(differs.out, /^Warning: --agent factory-spec differs from the transcript's agent type factory-builder; factory-spec was recorded\.$/m);
    assert.equal(present(present(transcriptRecords(r, id).at(-1)).identity).agent, 'factory-spec');

    const trailing = r.job('usage', id, '--stage', 'spec', '--tokens', '5', '--cli');
    assert.equal(trailing.code, 0, trailing.out);
    const tl = trailing.out.split(/\r?\n/);
    const warnCli = tl.indexOf('Warning: the --cli value is not of the expected shape; it was not recorded.');
    assert.ok(warnCli >= 0 && tl.indexOf('Recorded 5 tokens for spec.') > warnCli, trailing.out);
    assert.equal(present(present(r.state(id).usage.at(-1)).identity).cli, 'unknown');
  } finally { t.cleanup(); r.cleanup(); }
});

test('usage --tokens records identity with the stage brief\'s hash, or null when the stage has none or it is not a readable regular file (#104 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Tokens identity');
    const dir = join(r.root, 'factory', 'jobs', id);
    const briefSpec = join(dir, 'brief-spec.md');
    writeFileSync(briefSpec, '# spec brief\r\nline\r\n');
    const hash = lfHash('# spec brief\nline\n');
    const out = r.job('usage', id, '--stage', 'spec', '--model', 'opus', '--tokens', '500', '--ms', '9', '--agent', 'factory-spec', '--cli', 'copilot-cli', '--cli-version', '1.0.2');
    assert.equal(out.code, 0, out.out);
    const rec = present(r.state(id).usage.at(-1));
    assert.deepEqual(Object.keys(rec), ['stage', 'model', 'tokens', 'ms', 'source', 'identity', 'recordedAt']);
    const identity = { agent: 'factory-spec', cli: 'copilot-cli', cliVersion: '1.0.2', briefHash: hash };
    assert.deepEqual(rec.identity, identity);
    assert.deepEqual(runIdentity(rec), { ...identity, startedAt: null, endedAt: null });

    assert.equal(r.job('usage', id, '--stage', 'orchestrator', '--tokens', '5').code, 0);
    assert.deepEqual(present(r.state(id).usage.at(-1)).identity, { agent: 'unknown', cli: 'unknown', cliVersion: 'unknown', briefHash: null });

    rmSync(briefSpec);
    assert.equal(r.job('usage', id, '--stage', 'spec', '--tokens', '5').code, 0);
    assert.equal(present(present(r.state(id).usage.at(-1)).identity).briefHash, null);

    mkdirSync(briefSpec);
    const folder = r.job('usage', id, '--stage', 'spec', '--tokens', '5');
    assert.equal(folder.code, 0);
    assert.equal(present(present(r.state(id).usage.at(-1)).identity).briefHash, null);
    assert.doesNotMatch(folder.out, /Warning:|brief-spec/);
  } finally { r.cleanup(); }
});

test('usage help names the identity flags (#104 AC20)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const column = present(lines.find((l) => l.startsWith('  queue '))).indexOf('What is running');
    assert.equal(column, 42);
    const line = lines.find((l) => l.startsWith('  usage <job> '));
    assert.equal(line, `${'  usage <job> --stage --transcript <f>'.padEnd(column)}Record an agent run's or the session's spend and who ran it (--agent, --cli, --cli-version; --tokens <n> [--model] if no transcript)`);
    const bare = r.job('usage', toBuild(r, 'Help'), '--stage', 'build');
    assert.notEqual(bare.code, 0);
    assert.match(bare.out, /Usage: usage <job> --stage <name> \(--transcript <file> \| --tokens <n> \[--model <model>\]\) \[--ms <n>\] \[--agent <name>\] \[--cli <name>\] \[--cli-version <v>\]$/m);
  } finally { r.cleanup(); }
});

test('status and stats still work when pricing.models is not an object', () => {
  const r = makeRepo({ pricing: { models: [] } });
  const t = transcripts();
  try {
    const id = toBuild(r, 'Broken pricing');
    assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', t.write('p.jsonl', [tline('a', { input: 5, output: 0, cacheRead: 0, cacheWrite: 0 })])).code, 0);
    const status = r.job('status', id);
    assert.equal(status.code, 0);
    assert.match(status.out, /^ {2}unpriced: claude-opus-5-5 5 tokens$/m);
    const stats = r.job('stats');
    assert.equal(stats.code, 0);
    assert.deepEqual(JSON.parse(stats.out).pricingErrors, ['models']);
  } finally { t.cleanup(); r.cleanup(); }
});

test('stats reports input tokens and cache-read share, split by finish time with --split, and refuses a bad date (#279 AC9, AC10)', () => {
  const r = makeRepo();
  const tokenRecord = (o: Rec) => ({ stage: 'build', model: 'claude-opus-5-5', source: 'transcript', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, ...o });
  const finishedHistory = (at: string) => [{ stage: 'intake', at: '2026-11-01T00:00:00.000Z' }, { stage: 'merged', at }];
  const jobs = [
    { id: 't-before', round: 1, stage: 'merged', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z', history: finishedHistory('2026-11-20T00:00:00.000Z'), usage: [tokenRecord({ input: 250, cacheRead: 750, output: 5000 })] },
    { id: 't-after', round: 1, stage: 'merged', createdAt: '2026-11-25T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z', history: finishedHistory('2026-12-02T00:00:00.000Z'), usage: [tokenRecord({ input: 2000, cacheWrite: 1000, cacheWrite1h: 400 })] },
  ];
  const stats = (...args: string[]) => spawnSync(process.execPath, [JOB, 'stats', ...args], { cwd: r.root, encoding: 'utf8', env: { ...process.env, FACTORY_ROOT: r.root, ...r.env } });
  const refusal = 'ERROR: stats --split takes a date: YYYY-MM-DD, or a UTC time such as 2026-12-01T09:30:00Z.';
  try {
    for (const job of jobs) {
      mkdirSync(join(r.root, 'factory', 'jobs', job.id), { recursive: true });
      writeFileSync(join(r.root, 'factory', 'jobs', job.id, 'job.json'), JSON.stringify(job));
    }
    const plain = stats();
    assert.equal(plain.status, 0, plain.stderr);
    const s = JSON.parse(plain.stdout);
    assert.deepEqual(Object.keys(s).slice(-6), ['inputTokens', 'context', 'corrections', 'reviewerYield', 'lessonCarry', 'reviewComments'], 'the context report (#472), human corrections (#469), reviewer yield (#485), lesson carry (#489), then pull request comments (#502), come last');
    assert.deepEqual([s.inputTokens.byJob['t-before'].cacheReadShare, s.inputTokens.all.jobs, s.inputTokens.split], [0.75, 2, null]);
    for (const key of ['usage', 'passCost', 'sloppyWork']) assert.ok(Object.hasOwn(s, key), key);
    const split = stats('--split', '2026-12-01');
    assert.equal(split.status, 0, split.stderr);
    const { at, before, after } = JSON.parse(split.stdout).inputTokens.split;
    assert.deepEqual([at, before.jobs, after.jobs, before.inputTokens.median, after.inputTokens.median], ['2026-12-01T00:00:00.000Z', 1, 1, 1000, 3000]);
    assert.equal(JSON.parse(stats('--split', '2026-02-30', '--split', '2026-12-01').stdout).inputTokens.split.at, '2026-12-01T00:00:00.000Z', 'the last --split wins');
    // An unreadable job proves the flag is checked before any job is read.
    mkdirSync(join(r.root, 'factory', 'jobs', 'broken'), { recursive: true });
    writeFileSync(join(r.root, 'factory', 'jobs', 'broken', 'job.json'), '{ not json');
    for (const args of [['--split', '2026-02-30'], ['--split'], ['--split='], ['--split', '2026-12-01T09:30:00+01:00']]) {
      const bad = stats(...args);
      assert.deepEqual([bad.status, bad.stdout, bad.stderr.trim()], [1, '', refusal], args.join(' '));
    }
  } finally { r.cleanup(); }
});

test('help lists stats and its --split flag on a line of its own, and status <job> before the last line (#279 AC11, #150 AC16)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const stats = present(lines.find((l) => l.startsWith('  stats ')));
    assert.ok(stats.startsWith('  stats [--split <date>]'), stats);
    const column = present(lines.find((l) => l.startsWith('  queue '))).indexOf('What is running');
    assert.equal(column, 42);
    assert.equal(stats.slice(column), "Totals across jobs as JSON, with overspent jobs and their causes ranked under overspend (a cause's excess is its jobs' whole excess, so it does not add up across causes); --split adds input tokens and cache-read share for jobs finished before <date> (YYYY-MM-DD or a UTC time) and on or after it; context lists, per stage, the kinds of tool call that filled the agents' context; corrections counts merged jobs a person corrected after the merge");
    assert.equal(stats.slice(0, column).trimEnd(), '  stats [--split <date>]');
    assert.equal(lines.filter(Boolean).at(-1), '  next <job> [--json] | status [job] | list');
    assert.equal(lines.filter(Boolean).at(-2), `${'  status <job>'.padEnd(column)}One job's state, time and spend, and whether it cost over 1.5x the median of merged jobs like it, with the causes`);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- overspending (#150)

// claude-opus-5-5 input costs $4 per million tokens, so 250000 input tokens cost exactly $1.00.
const spendRec = (stage: string, input: number, run: string) => ({ stage, model: 'claude-opus-5-5', source: 'transcript', input, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 1, run });
const spendJob = (id: string, lines: number | null, usage: Rec[], o: Rec = {}) => ({ id, type: 'feature', stage: 'merged', round: 1, specRound: 1, gateFailures: 0, baseRounds: 0,
  verdicts: {}, sloppyWork: [], history: [], lastGate: lines === null ? undefined : { stats: { added: lines, removed: 0 } }, usage, ...o });
const STATUS_FLEET = [
  ...['s1', 's2'].map((id) => spendJob(id, 100, [spendRec('build', 250000, id)])),
  ...['s3', 's4', 's5'].map((id) => spendJob(id, 100, [spendRec('build', 500000, id)])),
  spendJob('t1', 100, [spendRec('spec', 125000, 't1-s'), spendRec('build', 437500, 't1-b1'), spendRec('build', 437500, 't1-b2')], {
    specRound: 3, round: 2, verdicts: { 1: { code: { verdict: 'fail' }, qa: { verdict: 'pass' } } },
    sloppyWork: [{ kind: 'spec-repeated', stage: 'spec' }],
    history: [{ stage: 'spec' }, { stage: 'spec' }, { stage: 'build' }, { stage: 'build' }, { stage: 'merged' }] }),
  spendJob('u1', 100, [spendRec('build', 1250000, 'u1')], { stage: 'needs-human', blockedReason: 'x' }),
  spendJob('w1', 500, [spendRec('build', 250000, 'w1')]),
  spendJob('x1', null, [spendRec('build', 250000, 'x1')]),
  ...['d1', 'd2', 'd3', 'd4', 'd5'].map((id) => spendJob(id, 10, [spendRec('build', 0, id)], { type: 'docs' })),
  spendJob('d6', 10, [spendRec('build', 250000, 'd6')], { type: 'docs' }),
  spendJob('b1', 100, [spendRec('build', 250000, 'b1')], { type: 'bug' }),
  spendJob('n1', 100, []),
  spendJob('n2', 100, [spendRec('build', 250000, 'n2'), { stage: 'spec', model: 'opus', tokens: 500, source: 'legacy' }], { type: null }),
  spendJob('n3', 100, [{ ...spendRec('build', 1000, 'n3'), model: 'claude-haiku-5-5' }]),
  spendJob('n4', 100, [spendRec('build', 250000, 'n4')], { type: null }),
];
const SPEND_BRIEFS = { s1: 4000, s2: 4000, s3: 4000, s4: 4000, s5: 4000, t1: 9000 };

// Writes STATUS_FLEET as job.json files, created a minute apart in list order, with brief.md for the jobs in SPEND_BRIEFS
// and a 5000-byte brief-grill.md beside t1's and s1's, which no spend line may read.
function writeSpendFleet(r: Repo, edit: Record<string, Rec> = {}) {
  STATUS_FLEET.forEach((base, i) => {
    const at = (k: number) => new Date(Date.UTC(2026, 10, 1) + i * 60_000 + k * 1000).toISOString();
    const job: Rec = { ...base, title: base.id, risk: 'low', surfaces: [], createdAt: at(0), updatedAt: at(59), ...edit[base.id] };
    job.history = list(job.history).map((h, k) => ({ ...present(h), at: at(k + 1) }));
    const id = str(job.id);
    const dir = join(r.root, 'factory', 'jobs', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'job.json'), `${JSON.stringify(job, null, 2)}\n`);
    const brief = lookup(SPEND_BRIEFS, id);
    if (brief !== undefined) writeFileSync(join(dir, 'brief.md'), 'b'.repeat(brief));
    if (job.id === 't1' || job.id === 's1') writeFileSync(join(dir, 'brief-grill.md'), 'g'.repeat(5000));
  });
}

// The lines `status <id>` prints from its spend line up to its files: line, which must follow them directly.
function spendBlock(r: Repo, id: string) {
  const res = r.job('status', id);
  assert.equal(res.code, 0, res.out);
  const lines = res.out.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('spend:'));
  const files = lines.findIndex((l) => l.startsWith('files:'));
  assert.ok(start > 0 && files > start, res.out);
  assert.match(present(lines[start - 1]), /^(cost:|tokens:|usage:| {2})/, 'the spend lines follow the usage lines');
  return lines.slice(start, files);
}

const T1_SPEND = [
  'spend:  overspent, ~$4.00 is 2.0x the median ~$2.00 of 5 merged feature jobs of small size, ~$2.00 over',
  '  1. build stage ~$3.50 against ~$2.00 (+$1.50): 2 visits, passes 1 first, 1 fresh, 0 continued',
  '  2. spec stage ~$0.50 against ~$0.00 (+$0.50): 2 visits, passes 1 first, 0 fresh, 0 continued',
  '  3. spec rounds: 3 against 1 (+2)',
  '  4. rework rounds: 1 against 0 (+1); reviewer fails: code 1',
  '  5. fresh passes: 1 against 0 (~$1.75), 0 continued',
  '  6. sloppy work: 1 against 0: spec-repeated (spec) x1',
  '  7. brief: 9000 bytes against 4000',
  '  8. input: 1.0M tokens against 500k, cache-read share 0% against 0%',
];

test('status says whether a job cost more than merged jobs like it and lists its causes, and writes nothing (#150 AC12, AC13)', () => {
  const r = makeRepo();
  try {
    writeSpendFleet(r);
    const jobsDir = join(r.root, 'factory', 'jobs');
    const snapshot = () => STATUS_FLEET.map((j) => readFileSync(join(jobsDir, j.id, 'job.json'), 'utf8'));
    const before = snapshot();
    assert.deepEqual(spendBlock(r, 't1'), T1_SPEND);
    const first = {
      u1: 'spend:  overspent, ~$5.00 is 2.5x the median ~$2.00 of 6 merged feature jobs of small size, ~$3.00 over so far',
      w1: 'spend:  within the norm, ~$1.00 against a median ~$2.00 of 7 merged feature jobs (any size: too few medium ones)',
      x1: 'spend:  within the norm, ~$1.00 against a median ~$2.00 of 7 merged feature jobs (any size: this job has no recorded size)',
      d1: 'spend:  within the norm, ~$0.00 against a median ~$0.00 of 5 merged docs jobs of small size',
      b1: 'spend:  no norm, only 0 merged bug jobs to compare with (fewer than 5)',
      n1: 'spend:  not judged, no usage recorded',
      n2: 'spend:  not judged, usage holds legacy records',
      n3: 'spend:  not judged, usage not fully priced',
      n4: 'spend:  no norm, the job has no type',
    };
    for (const [id, line] of Object.entries(first)) assert.equal(spendBlock(r, id)[0], line, id);
    assert.deepEqual(spendBlock(r, 'd6'), [
      'spend:  overspent, ~$1.00 is above the median ~$0.00 of 5 merged docs jobs of small size, ~$1.00 over',
      '  1. build stage ~$1.00 against ~$0.00 (+$1.00): 0 visits, passes 1 first, 0 fresh, 0 continued',
      '  2. input: 250k tokens against 0, cache-read share 0% against none',
    ]);
    const json = r.job('status', 't1', '--json');
    assert.equal(json.code, 0, json.out);
    assert.equal(json.out.trimEnd(), JSON.stringify(r.record('t1'), null, 2));
    assert.deepEqual(snapshot(), before, 'no job.json changes');
  } finally { r.cleanup(); }
});

test('stats lists the finished overspent jobs and the causes ranked across them under overspend, before inputTokens (#150 AC14)', () => {
  const r = makeRepo();
  try {
    writeSpendFleet(r);
    const res = r.job('stats');
    assert.equal(res.code, 0, res.out);
    const s = JSON.parse(res.out);
    const keys = Object.keys(s);
    assert.deepEqual(keys.slice(-7), ['overspend', 'inputTokens', 'context', 'corrections', 'reviewerYield', 'lessonCarry', 'reviewComments']);
    assert.deepEqual(Object.keys(s.overspend), ['rules', 'judged', 'notJudged', 'noNorm', 'overspent', 'ranked']);
    assert.deepEqual(list(s.overspend.overspent).map((o) => dig(o, 'id')), ['t1', 'd6']);
    assert.equal(s.overspend.judged, 15);
    assert.deepEqual(s.overspend.notJudged, { 'no-usage': 1, legacy: 1, unpriced: 1 });
    assert.deepEqual(s.overspend.noNorm, { 'no-type': 1, 'too-few': 1 });
    for (const key of ['usage', 'passCost', 'sloppyWork']) assert.ok(Object.hasOwn(s, key), key);
  } finally { r.cleanup(); }
});

test("status measures a brief by brief.md alone, and leaves the brief cause out when it is missing or not a file (#150 AC15)", () => {
  const r = makeRepo();
  try {
    writeSpendFleet(r);
    const t1 = join(r.root, 'factory', 'jobs', 't1');
    const withoutBrief = [...T1_SPEND.slice(0, 7), '  7. input: 1.0M tokens against 500k, cache-read share 0% against 0%'];
    rmSync(join(t1, 'brief.md'));
    assert.deepEqual(spendBlock(r, 't1'), withoutBrief, 'brief.md deleted');
    mkdirSync(join(t1, 'brief.md'));
    assert.deepEqual(spendBlock(r, 't1'), withoutBrief, 'a directory named brief.md');
    assert.ok(existsSync(join(t1, 'brief-grill.md')));
    rmSync(join(t1, 'brief.md'), { recursive: true });
    writeFileSync(join(t1, 'brief.md'), 'b'.repeat(9000));
    rmSync(join(r.root, 'factory', 'jobs', 's1', 'brief.md'));
    assert.equal(spendBlock(r, 't1')[7], '  7. brief: 9000 bytes against 4000', "s1's brief-grill.md is not read");
  } finally { r.cleanup(); }
});

test('status lists two failing reviewers and two sloppy kinds, and no reviewer part when none failed (#150 AC22)', () => {
  const verdicts = { 1: { code: { verdict: 'fail' }, qa: { verdict: 'pass' } }, 2: { qa: { verdict: 'fail' }, code: { verdict: 'fail' } } };
  const sloppyWork = [{ kind: 'spec-repeated', stage: 'spec' }, { kind: 'spec-repeated', stage: 'spec' }, { kind: 'gate-stall', stage: 'build' }];
  const r = makeRepo();
  try {
    writeSpendFleet(r, { t1: { round: 3, verdicts, sloppyWork } });
    const block = spendBlock(r, 't1');
    assert.equal(block[4], '  4. rework rounds: 2 against 0 (+2); reviewer fails: code 2, qa 1');
    assert.equal(block[6], '  6. sloppy work: 3 against 0: spec-repeated (spec) x2, gate-stall (build) x1');
    writeSpendFleet(r, { t1: { round: 3, verdicts: {}, sloppyWork } });
    assert.equal(spendBlock(r, 't1')[4], '  4. rework rounds: 2 against 0 (+2)');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- continuing an earlier run

// A transcript line like tline's, at a chosen time.
const tlineAt = (id: string, at: string, usage: Parameters<typeof tline>[1]) => JSON.stringify({ ...JSON.parse(tline(id, usage)), timestamp: at });
const INPUT_ONLY = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0 });
// The NEXT: line and the then: line of `next`, after its header.
const nextLines = (r: Repo, id: string) => r.job('next', id).out.trim().split(/\r?\n/).slice(1);
const FRESH_BUILD = (r: Repo, id: string) => `NEXT: delegate to agent "factory-builder" (model opus). Job dir: ${join(r.root, 'factory', 'jobs', id)} | Worktree: ${r.state(id).worktree} | Round: 1`;
const GATE_THEN = (id: string) => `      then: node factory/bin/job.mjs gate ${id}`;
const RETRY_TEXT = ' (fresh: the last run of this stage was in this visit, so this is a retry)';

// After toBuild and specDone: a builder run that ended two minutes ago is recorded, and the job is blocked and sent
// back by a human, so it returns to build in a new visit.
function revisedBuild(r: Repo, t: Transcripts, title: string) {
  const id = toBuild(r, title);
  specDone(r, id);
  const file = t.write('sess-r/subagents/agent-r1.jsonl', [tlineAt('m1', new Date(Date.now() - 120000).toISOString(), INPUT_ONLY(100000))]);
  assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', file).code, 0);
  assert.equal(r.job('block', id, '--reason', 'x').code, 0);
  assert.deepEqual([r.state(id).stage, r.state(id).prevStage], ['needs-human', 'build']);
  assert.equal(r.job('feedback', id, 'fix it').code, 0);
  assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 1]);
  return { id, file };
}

test('next: round 1 of build delegates to a fresh builder, as before', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Fresh build');
    specDone(r, id);
    assert.deepEqual([r.state(id).stage, r.state(id).round], ['build', 1]);
    assert.deepEqual(nextLines(r, id), [FRESH_BUILD(r, id), GATE_THEN(id)]);
  } finally { r.cleanup(); }
});

test('next: a build revision names the earlier builder run to continue, and status shows the cost of each pass', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const { id, file } = revisedBuild(r, t, 'Continue the builder');
    const [line, then] = nextLines(r, id);
    const ctx = FRESH_BUILD(r, id).replace('NEXT: delegate to agent "factory-builder" (model opus). ', '');
    const resume = /^NEXT: continue agent run r1 of "factory-builder" if your harness can, else delegate to agent "factory-builder" \(model opus\)\. (.*) \(last run (\d+) min ago, context 100k tokens\)$/.exec(present(line));
    assert.ok(resume, line);
    assert.equal(resume[1], ctx);
    assert.ok(['2', '3'].includes(present(resume[2])), line);
    assert.equal(then, GATE_THEN(id));
    // A second pass of the same run: it is a continued pass, and being in this visit, the next one is a retry.
    t.write('sess-r/subagents/agent-r1.jsonl', [tlineAt('m2', new Date().toISOString(), INPUT_ONLY(50000))], true);
    assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', file).code, 0);
    assert.match(r.job('status', id).out, /^ {2}passes: build 1 ~\$0\.40, 2 continued ~\$0\.20$/m);
    assert.deepEqual(nextLines(r, id), [`${FRESH_BUILD(r, id)}${RETRY_TEXT}`, GATE_THEN(id)]);
    assert.equal(JSON.parse(r.job('stats').out).passCost.build.continued.passes, 1);
  } finally { t.cleanup(); r.cleanup(); }
});

test('next: resume.enabled false always delegates fresh, with no reason', () => {
  const r = makeRepo({ resume: { enabled: false } });
  const t = transcripts();
  try {
    const { id } = revisedBuild(r, t, 'Never continue');
    assert.deepEqual(nextLines(r, id), [FRESH_BUILD(r, id), GATE_THEN(id)]);
  } finally { t.cleanup(); r.cleanup(); }
});

test('next: a run inside the current build visit is a retry, delegated fresh with the reason', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Retry the builder');
    specDone(r, id);
    const file = t.write('sess-q/subagents/agent-q1.jsonl', [tlineAt('m1', new Date().toISOString(), INPUT_ONLY(1000))]);
    assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', file).code, 0);
    assert.deepEqual(nextLines(r, id), [`${FRESH_BUILD(r, id)}${RETRY_TEXT}`, GATE_THEN(id)]);
    assert.doesNotMatch(r.job('status', id).out, /passes:/, 'one pass of build shows no passes line');
  } finally { t.cleanup(); r.cleanup(); }
});

test('status: a pass with unpriced tokens is marked, and a pass with only unpriced tokens shows unpriced', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Unpriced passes');
    specDone(r, id);
    const record = () => assert.equal(r.job('usage', id, '--stage', 'build', '--transcript', join(t.dir, 'sess-u', 'subagents', 'agent-u1.jsonl')).code, 0);
    t.write('sess-u/subagents/agent-u1.jsonl', [tline('a', INPUT_ONLY(100000)), tline('b', { model: 'claude-haiku-5-5', ...INPUT_ONLY(30000) })]);
    record();
    t.write('sess-u/subagents/agent-u1.jsonl', [tline('c', INPUT_ONLY(50000))], true);
    record();
    t.write('sess-u/subagents/agent-u1.jsonl', [tline('d', { model: 'claude-haiku-5-5', ...INPUT_ONLY(10) })], true);
    record();
    assert.match(r.job('status', id).out, /^ {2}passes: build 1 ~\$0\.40 \+ unpriced, 2 continued ~\$0\.20, 3 continued unpriced$/m);
  } finally { t.cleanup(); r.cleanup(); }
});

test('next: a spec revision names the earlier spec run to continue, after the spec round', () => {
  const r = makeRepo();
  const t = transcripts();
  try {
    const id = toBuild(r, 'Continue the spec writer', undefined, 'feature');
    const file = t.write('sess-s/subagents/agent-s1.jsonl', [tlineAt('m1', new Date(Date.now() - 60000).toISOString(), INPUT_ONLY(2000))]);
    assert.equal(r.job('usage', id, '--stage', 'spec', '--transcript', file).code, 0);
    specRound1(r, id);
    const [line] = nextLines(r, id);
    const ctx = `Job dir: ${join(r.root, 'factory', 'jobs', id)} | Worktree: ${r.state(id).worktree} | Round: 1 | Spec round: 2`;
    const prefix = 'NEXT: continue agent run s1 of "factory-spec" if your harness can, else delegate to agent "factory-spec" (model opus). ';
    assert.ok(present(line).startsWith(`${prefix}${ctx} (last run `), line);
    assert.match(present(line), / \(last run [12] min ago, context 2k tokens\)$/);
  } finally { t.cleanup(); r.cleanup(); }
});

// ---------------------------------------------------------------- product charter

const CHARTER_REASON = 'Changes the product charter: PRODUCT.md';
const assertCharterHeld = (r: Repo, id: string, what: string) => {
  const s = r.state(id);
  assert.deepEqual([s.stage, s.waitingFor], ['needs-human', 'approval'], what);
  assert.ok(present(s.blockedReason).includes(CHARTER_REASON), `${what}: ${s.blockedReason}`);
};

test('charter: the brief lists the charter files on the base branch, re-read on every render', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add a thing');
    assert.doesNotMatch(jobText(r, id, 'brief.md'), /## Product charter/);
    onMain(r, 'PRODUCT.md', '# Product\n');
    assert.match(r.job('brief', id).out, /## Product charter[\s\S]*- `PRODUCT.md`/);
    r.commit(id, 'DESIGN.md', '# Design written by the job\n');
    specDone(r, id);
    const brief = jobText(r, id, 'brief.md');
    assert.match(brief, /- `PRODUCT.md`/);
    assert.doesNotMatch(brief, /`DESIGN.md`/, 'a file only on the job branch is not charter');
  } finally { r.cleanup(); }
});

test('charter: approve escalates a job that edits or renames a charter file', () => {
  const r = makeRepo();
  try {
    onMain(r, 'PRODUCT.md', '# Product\n');
    const edit = toApprove(r, 'Edit the product', 'PRODUCT.md', '# Product, rewritten\n');
    assertCharterHeld(r, edit, 'edit');

    const rename = toBuild(r, 'Move the product file');
    specDone(r, rename);
    const wt = worktreeOf(r.state(rename));
    mkdirSync(join(wt, 'docs'), { recursive: true });
    execFileSync('git', ['mv', 'PRODUCT.md', 'docs/product.md'], { cwd: wt });
    execFileSync('git', ['commit', '-q', '-m', 'move', '--trailer', 'Factory-Job: ' + rename, '--trailer', 'Factory-Stage: build'], { cwd: wt });
    r.jobFile(rename, 'pr.md', PR_DESCRIPTION);
    r.jobFile(rename, 'build-1.md', BUILD_NOTE);
    assert.match(r.job('gate', rename).out, /Gate PASSED/);
    passAllReviews(r, rename);
    assertCharterHeld(r, rename, 'rename');
  } finally { r.cleanup(); }
});

test('charter: approve reads the changed files from the pinned head, whatever state the worktree is in', () => {
  const r = makeRepo();
  try {
    onMain(r, 'PRODUCT.md', '# Product\n');
    const breakWorktree = {
      'worktree removed': (wt: string) => rmSync(wt, { recursive: true, force: true, maxRetries: 5 }),
      'worktree without git link': (wt: string) => rmSync(join(wt, '.git'), { force: true }),
      'worktree on another commit': (wt: string) => execFileSync('git', ['checkout', '-q', '--detach', 'main'], { cwd: wt }),
    };
    for (const [what, damage] of Object.entries(breakWorktree)) {
      // The worktree is damaged after the gate and before the verdicts, which decide the approval from the pinned head.
      const id = toBuild(r, `Edit the product (${what})`);
      specDone(r, id);
      r.commit(id, 'PRODUCT.md', `# Product, ${what}\n`);
      assert.match(r.job('gate', id).out, /Gate PASSED/);
      damage(worktreeOf(r.state(id)));
      passAllReviews(r, id);
      assertCharterHeld(r, id, what);
    }
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- the stall brake for the spec-check and review loops (#151)

// Spec snapshots and the earlier spec check items in the round 2+ grill brief (#252).

const EARLIER = '## Earlier spec check items';
const G11 = '### G1.1 (grill-1.md, gap 1)';
const snapshotPath = (r: Repo, id: string, round: unknown) => join(r.root, 'factory', 'jobs', id, `spec-${round}.md`);
// The stall record's hash of a snapshot, as afterGrill makes it for the text it is given.
const checkedOf = (text: string) => present(afterGrill({ specRound: 1, specSignatures: [] }, 'revise', DEFAULT_CONFIG, null, [], null, text).record).checked;

// markedGrill with this Repeats: value on its one gap.
const repeatGrill = (repeats: string, marker = 'no') => markedGrill('Use the default.', marker).replace('**Repeats:** no', `**Repeats:** ${repeats}`);
const STALL_TAIL = ' Answer the questions in grill-2.md, approve to accept its recommended answers, or give feedback.';

// Round 1 of the spec check: spec-done, then this grill file recorded as revise; the job goes back to spec for round 2.
function specRound1(r: Repo, id: string, text = repeatGrill('no')) {
  assert.equal(r.job('spec-done', id).code, 0);
  r.jobFile(id, 'grill-1.md', text);
  assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
  assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 2]);
}

// Round 2: spec-done (after revising spec.md when `revise` is set), then this grill file with this result. A file
// without its own "## Earlier gaps" table gets one closing every earlier item.
function specRound2(r: Repo, id: string, text: string, result = 'revise', revise = true) {
  if (revise) reviseSpec(r, id);
  assert.equal(r.job('spec-done', id).code, 0);
  r.jobFile(id, 'grill-2.md', text.includes('## Earlier gaps') ? text : withEarlier(r, id, text));
  return r.job('grill', id, '--result', result);
}

test('loop brake: grill refuses a revise or ask file with an item marked Repeats: yes (#151 AC2, #253 AC7)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Marked yes', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'grill-1.md', markedGrill().replace('**Repeats:** no', '**Repeats:** yes'));
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    for (const result of ['revise', 'ask']) {
      const out = r.job('grill', id, '--result', result);
      assert.equal(out.code, 1, result);
      assert.match(out.out, /grill-1\.md is not in the format the factory reads \(see "Output" in \.claude\/agents\/factory-grill\.md\)\. Rewrite it; it has:\n- gap 1 is marked "Repeats: yes", but an earlier item that is still open is marked "no" in the "## Earlier gaps" table instead; remove the Repeats: line/);
      assert.deepEqual(unrecorded(dir), unrecorded(before), 'job.json is untouched but for the record');
    }
    const twoFormat = [['grill-refused', 'format'], ['grill-refused', 'format']];
    assert.deepEqual(refusals(dir), twoFormat);
    assert.equal(r.job('grill', id, '--result', 'clear').code, 0, 'a clear file is never read for markers');
    assert.deepEqual(refusals(dir), twoFormat, 'an accepted grill adds nothing');
    const unmarked = toBuild(r, 'No marker', undefined, 'feature');
    assert.equal(r.job('spec-done', unmarked).code, 0);
    r.jobFile(unmarked, 'grill-1.md', markedGrill().replace('  **Repeats:** no\n', ''));
    assert.equal(r.job('grill', unmarked, '--result', 'revise').code, 0, 'an item without a Repeats: line is accepted');
  } finally { r.cleanup(); }
});

test('loop brake: verdict refuses a FAIL review without a finding, or with a finding that has no Repeats: line (#151, AC4)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unmarked finding');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'review-1-code.md', review('fail', 'unclear naming').replace('- **Repeats:** no\n', ''));
    const unmarked = r.job('verdict', id, 'code', 'fail');
    assert.equal(unmarked.code, 1);
    assert.match(unmarked.out, /review-1-code\.md cannot be recorded as fail:\n- Finding 1 under "## Findings" has no readable "Repeats:" marker \(yes or no\)\./);
    r.jobFile(id, 'review-1-code.md', '# Review, round 1: FAIL\n\n- unclear naming\n\n## What I checked\nThe diff.\n');
    assert.match(r.job('verdict', id, 'code', 'fail').out, /- A FAIL review needs at least one finding under "## Findings"/);
    assert.deepEqual(unrecorded(dir), unrecorded(before), 'job.json is untouched but for the record');
    assert.deepEqual(refusals(dir), [['review-refused', 'code: finding-without-repeats'], ['review-refused', 'code: fail-without-findings']]);
  } finally { r.cleanup(); }
});

test('loop brake: a spec check that marks an earlier gap not closed goes to a human, not to another round (#151 AC9, AC12, AC19; #253 AC13, AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Repeated gap', undefined, 'feature');
    assert.deepEqual([r.state(id).specSignatures, r.state(id).reviewSignatures, r.state(id).gateSignatures], [[], [], []], 'AC18: a new job');
    const keys = Object.keys(r.state(id));
    assert.deepEqual([r.state(id).sloppyWork, keys.indexOf('sloppyWork') - keys.indexOf('reviewSignatures'), keys.indexOf('usage') - keys.indexOf('sloppyWork')], [[], 1, 1]);
    specRound1(r, id);
    assert.deepEqual(r.state(id).sloppyWork, [], 'a spec check that does not stall records nothing');
    const feedbackBefore = () => readdirSync(join(r.root, 'factory', 'jobs', id)).filter((f) => /^feedback-.*\.md$/.test(f)).length;
    const open = `${markedGrill()}\n## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n| G1.1 | no | C:\\work\\x.js still says nothing |\n`;
    const out = specRound2(r, id, open);
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Spec check found the same problems again: not converging\. See grill-2\.md\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.specSignatures).length], ['needs-human', 'answers', 'grill', 2]);
    assert.equal(s.blockedReason, `The spec check in round 2 found the same problems as round 1, so the spec is not converging: G1.1 is not closed. See grill-2.md.${STALL_TAIL}`);
    assert.doesNotMatch(s.blockedReason, /C:|x\.js|still says/, 'AC19: no cell text or path');
    assert.deepEqual(sloppyOf(r, id), [['spec-repeated', 'spec', 1, 'spec round 2']]);
    assert.deepEqual(present(present(s.specSignatures)[1]).repeated, ['G1.1']);
    // Decision 16: the open item is raised again in grill-2.md, with its current recommendation.
    const raised = parseGrill(jobText(r, id, 'grill-2.md')).items;
    assert.deepEqual(raised.map((i) => [i.section, i.quote.split('\n')[0], i.recommendation]), [['gap', '- **Gap:** something.', 'Use the default.']]);
    // #252 AC13: one snapshot per round, each the text its record hashed; the brief lists round 1 only.
    assert.equal(readFileSync(snapshotPath(r, id, 2), 'utf8').includes('Revision 2.'), true);
    assert.equal(readFileSync(snapshotPath(r, id, 1), 'utf8').includes('Revision 2.'), false);
    for (const record of present(s.specSignatures)) assert.equal(checkedOf(readFileSync(snapshotPath(r, id, record.round), 'utf8')), record.checked, `round ${record.round}`);
    assert.ok(jobText(r, id, 'brief-grill.md').includes(G11));
    assert.equal(jobText(r, id, 'brief-grill.md').includes('### G2.1'), false, 'the stalled round\'s own items do not count yet');
    // AC12: a human accepting the answers starts the brake over, so round 3 needs no table and does not stall.
    const k = feedbackBefore() + 1;
    assert.equal(r.job('approve-human', id).code, 0);
    const feedback = jobText(r, id, `feedback-${k}.md`);
    assert.ok(feedback.startsWith(`# Human feedback ${k}`) && feedback.includes('The human accepted every recommended answer in grill-2.md.'), feedback);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound, r.state(id).specSignatures], ['spec', 3, []]);
    assert.equal(jobText(r, id, 'brief-grill.md').includes(EARLIER), false, 'a human acceptance forgets the earlier rounds');
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-3.md', markedGrill());
    assert.match(r.job('grill', id, '--result', 'revise').out, /The factory accepted/);
    assert.deepEqual([r.state(id).stage, present(r.state(id).specSignatures).length], ['spec', 1], 'the factory\'s own answer keeps the record');
    const third = jobText(r, id, 'brief-grill.md');
    assert.ok(third.includes('### G3.1 (grill-3.md, gap 1)'), third);
    assert.doesNotMatch(third, /^### .*\(grill-[12]\.md/m);
    assert.equal(readFileSync(snapshotPath(r, id, 3), 'utf8').includes('Revision 3.'), true);
  } finally { r.cleanup(); }
});

test('spec snapshot: grill keeps the spec it checked as spec-<n>.md, the text the stall brake hashes (#252, AC1)', () => {
  for (const ending of ['\n', '']) {
    const r = makeRepo();
    try {
      const id = toBuild(r, `Snapshot ${ending ? 'with' : 'without'} a final newline`, undefined, 'feature');
      assert.equal(r.job('spec-done', id).code, 0);
      assert.equal(existsSync(snapshotPath(r, id, 1)), false, 'spec-done writes no snapshot');
      const spec = `${jobText(r, id, 'spec.md')}Edited after spec-done.${ending}`;
      r.jobFile(id, 'spec.md', spec);
      r.jobFile(id, 'grill-1.md', repeatGrill('no'));
      assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
      const snapshot = readFileSync(snapshotPath(r, id, 1), 'utf8');
      assert.equal(snapshot, ending ? spec : `${spec}\n`);
      assert.equal(checkedOf(snapshot), present(present(r.state(id).specSignatures)[0]).checked);
    } finally { r.cleanup(); }
  }
});

test('spec snapshot: every accepted grill writes one, a refused one writes none (#252, AC2)', () => {
  const r = makeRepo();
  try {
    const accepted = (title: string, run: (id: string) => void) => {
      const id = toBuild(r, title, undefined, 'feature');
      run(id);
      assert.ok(existsSync(snapshotPath(r, id, r.state(id).specRound - (r.state(id).stage === 'spec' ? 1 : 0))), title);
      return id;
    };
    const clear = accepted('Clear', (id) => assert.equal(specDone(r, id, 'clear').code, 0));
    assert.deepEqual(r.state(clear).specSignatures, [], 'a clear round makes no record, and still has its snapshot');
    accepted('Revise', (id) => specRound1(r, id));
    accepted('Ask', (id) => assert.equal(specDone(r, id, 'ask').code, 0));
    const stalled = accepted('Stall', (id) => { specRound1(r, id); assert.equal(specRound2(r, id, withEarlier(r, id, markedGrill(), 'no')).code, 0); });
    assert.deepEqual([r.state(stalled).stage, existsSync(snapshotPath(r, stalled, 2))], ['needs-human', true]);
    const auto = toBuild(r, 'Auto-answered', undefined, 'feature');
    specRound1(r, auto);
    assert.match(specRound2(r, auto, repeatGrill('no')).out, /The factory accepted/);
    assert.equal(existsSync(snapshotPath(r, auto, 2)), true, 'a round the factory answers itself');

    const refused = toBuild(r, 'Refused', undefined, 'feature');
    assert.equal(r.job('spec-done', refused).code, 0);
    assert.equal(r.job('grill', refused, '--result', 'revise').code, 1, 'grill-1.md is missing');
    r.jobFile(refused, 'grill-1.md', markedGrill().replace('**Repeats:** no', '**Repeats:** yes'));
    assert.equal(r.job('grill', refused, '--result', 'revise').code, 1, 'a gap marked Repeats: yes');
    rmSync(join(r.root, 'factory', 'jobs', refused, 'grill-1.md'));
    rmSync(join(r.root, 'factory', 'jobs', refused, 'spec.md'));
    r.jobFile(refused, 'grill-1.md', repeatGrill('no'));
    assert.equal(r.job('grill', refused, '--result', 'revise').code, 1, 'spec.md is missing');
    assert.equal(existsSync(snapshotPath(r, refused, 1)), false);
  } finally { r.cleanup(); }
});

test('spec snapshot: a snapshot that cannot be written fails grill and changes no job state (#252, AC3)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unwritable snapshot', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', repeatGrill('no'));
    mkdirSync(snapshotPath(r, id, 1));
    const before = readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
    assert.notEqual(r.job('grill', id, '--result', 'revise').code, 0);
    assert.equal(readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8'), before);
    assert.deepEqual([r.state(id).stage, r.state(id).specSignatures, r.state(id).sloppyWork], ['grill', [], []]);
    rmSync(snapshotPath(r, id, 1), { recursive: true });
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.equal(statSync(snapshotPath(r, id, 1)).isFile(), true);
  } finally { r.cleanup(); }
});

// Round 1 revised, then round 2 written; `between` runs on the job folder before round 2's spec-done.
function toRound2Check(r: Repo, title: string, between: (dir: string) => void = () => {}) {
  const id = toBuild(r, title, undefined, 'feature');
  specRound1(r, id);
  between(join(r.root, 'factory', 'jobs', id));
  reviseSpec(r, id);
  assert.equal(r.job('spec-done', id).code, 0);
  return id;
}

test('earlier items: the round-2 grill and full briefs list round 1\'s items, and brief prints the same (#252, AC12)', () => {
  const r = makeRepo();
  try {
    const id = toRound2Check(r, 'Listed');
    for (const name of ['brief-grill.md', 'brief.md']) {
      const text = jobText(r, id, name);
      assert.ok(text.includes(`${G11}\n`) && text.includes('\n- **Gap:** something.\n'), `${name}:\n${text}`);
    }
    for (const name of ['brief-spec.md', 'brief-builder.md']) assert.equal(jobText(r, id, name).includes(EARLIER), false, name);
    assert.deepEqual(r.job('brief', id, '--role', 'grill'), { code: 0, out: `${jobText(r, id, 'brief-grill.md')}\n` });
    assert.deepEqual(r.job('brief', id), { code: 0, out: `${jobText(r, id, 'brief.md')}\n` });
  } finally { r.cleanup(); }
});

test('earlier items: a counted grill file that is gone or a directory is named as unreadable (#252, AC12)', () => {
  const breaks = {
    deleted: (dir: string) => rmSync(join(dir, 'grill-1.md')),
    directory: (dir: string) => { rmSync(join(dir, 'grill-1.md')); mkdirSync(join(dir, 'grill-1.md')); },
  };
  for (const [what, damage] of Object.entries(breaks)) {
    const r = makeRepo();
    try {
      const id = toRound2Check(r, `Unreadable (${what})`, damage);
      assert.ok(jobText(r, id, 'brief-grill.md').includes('`grill-1.md` could not be read. Read it yourself.'), what);
    } finally { r.cleanup(); }
  }
});

test('earlier items: a human resume forgets the earlier rounds, human feedback while not waiting does not (#252, AC13)', () => {
  const r = makeRepo();
  try {
    const resumed = toBuild(r, 'Resumed by feedback', undefined, 'feature');
    specRound1(r, resumed);
    assert.equal(specRound2(r, resumed, withEarlier(r, resumed, markedGrill(), 'no')).code, 0);
    assert.equal(r.state(resumed).stage, 'needs-human');
    assert.equal(r.job('feedback', resumed, 'x').code, 0);
    assert.equal(r.state(resumed).specRound, 3);
    assert.equal(jobText(r, resumed, 'brief-grill.md').includes(EARLIER), false);

    // The stall record still holds round 1 here; a rule keyed to feedback files would drop it.
    const noted = toBuild(r, 'Feedback while not waiting', undefined, 'feature');
    specRound1(r, noted);
    assert.equal(r.job('feedback', noted, 'note').code, 0);
    assert.ok(jobText(r, noted, 'feedback-1.md').startsWith('# Human feedback 1'));
    assert.deepEqual([r.state(noted).stage, present(r.state(noted).specSignatures).length], ['spec', 1]);
    reviseSpec(r, noted);
    assert.equal(r.job('spec-done', noted).code, 0);
    assert.ok(jobText(r, noted, 'brief-grill.md').includes(G11));
  } finally { r.cleanup(); }
});

test('earlier items: after a refused and rewritten grill file, the brief quotes the accepted text (#252, AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Rewritten', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', markedGrill().replace('**Repeats:** no', '**Repeats:** yes'));
    assert.equal(r.job('grill', id, '--result', 'revise').code, 1);
    r.jobFile(id, 'grill-1.md', repeatGrill('no').replace('something.', 'the rewritten gap.'));
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    const brief = jobText(r, id, 'brief-grill.md');
    assert.equal(brief.split('- **Gap:** the rewritten gap.').length, 2, brief);
    assert.ok(brief.includes(`${G11}\n\n\`\`\`\n- **Gap:** the rewritten gap.\n`), brief);
    assert.equal(brief.includes('something.'), false);
  } finally { r.cleanup(); }
});

// An "## Earlier gaps" table with these rows, after a blank line.
const earlierTable = (...rows: string[]) => `\n## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n${rows.map((row) => `${row}\n`).join('')}`;

test('earlier gaps: grill refuses a round-2 file that leaves an earlier item unanswered, clear included (#253 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unanswered', undefined, 'feature');
    specRound1(r, id, markedGrill());
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = readFileSync(join(dir, 'job.json'), 'utf8');
    r.jobFile(id, 'grill-2.md', markedGrill());
    for (const result of ['revise', 'clear']) {
      const out = r.job('grill', id, '--result', result);
      assert.equal(out.code, 1, result);
      assert.ok(out.out.includes('grill-2.md has no row for G1.1 in its "## Earlier gaps" table'), out.out);
    }
    assert.deepEqual(unrecorded(dir), unrecorded(before), 'job.json is untouched but for the record');
    assert.equal(existsSync(join(dir, 'spec-2.md')), false, 'no snapshot for a refused file');
    r.jobFile(id, 'grill-2.md', `${markedGrill()}${earlierTable('| G1.1 | no | |')}`);
    const cleared = r.job('grill', id, '--result', 'clear');
    assert.equal(cleared.code, 1);
    assert.ok(cleared.out.includes('grill-2.md says G1.1 is not closed, but the result is clear.'), cleared.out);
    r.jobFile(id, 'grill-2.md', markedGrill('Use the default.').replace('**Repeats:** no', '**Repeats:** yes'));
    const both = r.job('grill', id, '--result', 'revise');
    assert.equal(both.code, 1);
    const at = (text: string) => both.out.indexOf(text);
    assert.ok(at('no row for G1.1') >= 0 && at('no row for G1.1') < at('is not in the format the factory reads'), both.out);
    const four = [['grill-refused', 'earlier gaps'], ['grill-refused', 'earlier gaps'], ['grill-refused', 'earlier gaps'], ['grill-refused', 'earlier gaps, format']];
    assert.deepEqual(refusals(dir), four);
    r.jobFile(id, 'grill-2.md', `${markedGrill()}${earlierTable('| g1.1 | yes | Revision 2 line |')}`);
    const accepted = r.job('grill', id, '--result', 'clear');
    assert.equal(accepted.code, 0, accepted.out);
    assert.notEqual(r.state(id).stage, 'grill');
    assert.deepEqual(refusals(dir), four, 'an accepted grill adds nothing');
  } finally { r.cleanup(); }
});

test('earlier gaps: when grill-1.md cannot be read, no row is required, a G1 row is read and any other is refused (#253 AC15)', () => {
  const rounds = [
    ['no table', markedGrill(), (r, id, out, dir) => {
      assert.equal(out.code, 0, out.out);
      assert.match(out.out, /The factory accepted/);
      assert.deepEqual(refusals(dir), []);
    }],
    ['an open G1.1', `${markedGrill()}${earlierTable('| G1.1 | no | |')}`, (r, id, out) => {
      assert.equal(out.code, 0, out.out);
      assert.equal(r.state(id).stage, 'needs-human');
      assert.ok(present(r.state(id).blockedReason).includes('G1.1 is not closed'), present(r.state(id).blockedReason));
    }],
    ['a G3.1 row', `${markedGrill()}${earlierTable('| G3.1 | yes | AC1 |')}`, (r, id, out, dir) => {
      assert.equal(out.code, 1);
      assert.ok(out.out.includes('The ids it lists are none.'), out.out);
      assert.deepEqual(refusals(dir), [['grill-refused', 'earlier gaps']]);
    }],
  ] satisfies [string, string, (r: Repo, id: string, out: CommandResult, dir: string) => void][];
  for (const [label, text, check] of rounds) {
    const r = makeRepo();
    try {
      const id = toRound2Check(r, `Unreadable round 1 (${label})`, (dir) => rmSync(join(dir, 'grill-1.md')));
      const dir = join(r.root, 'factory', 'jobs', id);
      assert.ok(jobText(r, id, 'brief-grill.md').includes('`grill-1.md` could not be read.'), label);
      r.jobFile(id, 'grill-2.md', text);
      check(r, id, r.job('grill', id, '--result', 'revise'), dir);
    } finally { r.cleanup(); }
  }
});

test('earlier items: a job in flight without its snapshot still gets its brief (#252, AC15)', () => {
  const r = makeRepo();
  try {
    const id = toRound2Check(r, 'In flight', (dir) => rmSync(join(dir, 'spec-1.md')));
    assert.ok(jobText(r, id, 'brief-grill.md').includes(G11));
    assert.equal(existsSync(snapshotPath(r, id, 1)), false);
  } finally { r.cleanup(); }
});

// The round 2+ spec check's scope in its brief (#254).

const SPEC_CHANGES = '## Spec changes since round';
const READ_WHOLE = '## Read the whole spec';
const BRIEF_FILES = ['brief.md', ...BRIEF_ROLES.map((role) => `brief-${role}.md`)];
const hasScope = (text: string) => text.includes(SPEC_CHANGES) || text.includes(READ_WHOLE);
const SCOPED = [
  '## Spec changes since round 1', '',
  "`spec-1.md` holds the spec as round 1's spec check read it. Raise new questions for a human, and new gaps you find by reading the spec, only in the sections listed here as changed or touched, and read the rest of the spec only to check them. The rest of the grill file is not limited by section: each item listed under \"## Earlier spec check items\" still needs its row in \"## Earlier gaps\", each row of \"## Lessons waiting for a check\" judges the whole spec and a gap it finds is raised wherever it sits, and \"## Probes beyond the spec\" and \"## Claims checked\" may cover any section.", '',
  'Changed sections:', '', '- `(before the first heading)`: changed, 1 line added, 0 removed', '', 'Touched sections: none.', '',
  '1 of 12 lines changed. The whole spec is read when more than 0.4 of them change (`grill.fullReadAbove`).',
].join('\n');
// brief-grill.md's "## Read the whole spec" section, to the end of the brief.
const wholeSpecSection = (r: Repo, id: string) => {
  const brief = jobText(r, id, 'brief-grill.md');
  const at = brief.indexOf(READ_WHOLE);
  assert.ok(at >= 0, brief);
  return brief.slice(at);
};
const wholeSpecBecause = (...bullets: string[]) => `${READ_WHOLE}\n\nThis round, read the whole spec, not only the sections that changed, because:\n\n${bullets.map((b) => `- ${b}\n`).join('')}`;
const NO_DESIGN_COPY = '`design.md` has no copy from round 1 to compare (the round may predate design copies), so it counts as changed.';

test('spec scope: the round-2 grill and full briefs list the changed sections, and brief prints the same (#254 AC12, AC14)', () => {
  const r = makeRepo();
  try {
    const first = toBuild(r, 'Round one', undefined, 'feature');
    assert.equal(r.job('spec-done', first).code, 0);
    for (const name of BRIEF_FILES) assert.equal(hasScope(jobText(r, first, name)), false, `round 1: ${name}`);

    const id = toRound2Check(r, 'Scoped');
    for (const name of ['brief-grill.md', 'brief.md']) {
      const text = jobText(r, id, name);
      const [item, block, lessons] = [text.indexOf(G11), text.indexOf(`${SCOPED}\n`), text.indexOf('## Lessons from earlier jobs')];
      assert.ok(lessons >= 0 && lessons < item && item < block, `${name}:\n${text}`);
    }
    for (const name of ['brief-spec.md', 'brief-builder.md']) assert.equal(hasScope(jobText(r, id, name)), false, name);
    assert.deepEqual(r.job('brief', id, '--role', 'grill'), { code: 0, out: `${jobText(r, id, 'brief-grill.md')}\n` });
    assert.deepEqual(r.job('brief', id), { code: 0, out: `${jobText(r, id, 'brief.md')}\n` });

    r.jobFile(id, 'grill-2.md', withEarlier(r, id, markedGrill()));
    assert.equal(r.job('grill', id, '--result', 'clear').code, 0);
    assert.notEqual(r.state(id).stage, 'grill');
    for (const name of BRIEF_FILES) assert.equal(hasScope(jobText(r, id, name)), false, `after round 2: ${name}`);
  } finally { r.cleanup(); }
});

test('spec scope: grill keeps design.md as design-<n>.md, and a copy that fails only widens the next read (#254 AC13)', () => {
  const r = makeRepo();
  try {
    const kept = toBuild(r, 'Design kept', undefined, 'feature');
    r.jobFile(kept, 'design.md', '# Design\nNo newline at the end.');
    assert.equal(r.job('spec-done', kept).code, 0);
    const keptDir = join(r.root, 'factory', 'jobs', kept);
    assert.equal(r.job('grill', kept, '--result', 'revise').code, 1, 'no grill-1.md: refused');
    assert.deepEqual([existsSync(join(keptDir, 'spec-1.md')), existsSync(join(keptDir, 'design-1.md'))], [false, false], 'a refused grill writes neither snapshot');
    r.jobFile(kept, 'grill-1.md', repeatGrill('no'));
    assert.equal(r.job('grill', kept, '--result', 'revise').code, 0);
    assert.equal(readFileSync(join(keptDir, 'design-1.md'), 'utf8'), '# Design\nNo newline at the end.');

    const id = toBuild(r, 'Design copy fails', undefined, 'feature');
    r.jobFile(id, 'design.md', '# Design\n');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', repeatGrill('no'));
    const dir = join(r.root, 'factory', 'jobs', id);
    mkdirSync(join(dir, 'design-1.md'));
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound, statSync(join(dir, 'spec-1.md')).isFile()], ['spec', 2, true]);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(wholeSpecSection(r, id), wholeSpecBecause('The factory could not read `design-1.md`.'));
  } finally { r.cleanup(); }
});

test('spec scope: a design.md that is a directory is named as unreadable and spec-done still exits 0 (#254 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toRound2Check(r, 'Design directory', (dir) => mkdirSync(join(dir, 'design.md')));
    assert.equal(wholeSpecSection(r, id), wholeSpecBecause('The factory could not read `design.md`.'));
  } finally { r.cleanup(); }
});

test('spec scope: a large rewrite, a design change or human feedback reads the whole spec (#254 AC15 a-d)', () => {
  const r = makeRepo();
  try {
    const rewritten = toRound2Check(r, 'Large rewrite', (dir) => writeFileSync(join(dir, 'spec.md'), `# Spec\nA.\nB.\nC.\nD.\nE.\nF.\nG.\nH.\n${CRITERIA}`));
    assert.equal(wholeSpecSection(r, rewritten), wholeSpecBecause('9 of 20 lines changed, more than `grill.fullReadAbove` (0.4) of the spec.'));

    const uncopied = toRound2Check(r, 'Design without a copy', (dir) => writeFileSync(join(dir, 'design.md'), '# Design\n'));
    assert.equal(wholeSpecSection(r, uncopied), wholeSpecBecause(NO_DESIGN_COPY));

    for (const [now, expect] of [['# Design\nChanged.\n', READ_WHOLE], ['# Design  \n\n', '## Spec changes since round 1']]) {
      const id = toBuild(r, `Design edited to ${JSON.stringify(now)}`, undefined, 'feature');
      r.jobFile(id, 'design.md', '# Design\n');
      specRound1(r, id);
      assert.equal(jobText(r, id, 'design-1.md'), '# Design\n');
      r.jobFile(id, 'design.md', present(now));
      reviseSpec(r, id);
      assert.equal(r.job('spec-done', id).code, 0);
      assert.ok(jobText(r, id, 'brief-grill.md').includes(present(expect)), now);
      if (expect === READ_WHOLE) assert.equal(wholeSpecSection(r, id), wholeSpecBecause('`design.md` changed since round 1.'));
    }

    const noted = toBuild(r, 'Feedback', undefined, 'feature');
    specRound1(r, noted);
    assert.equal(r.job('feedback', noted, 'note').code, 0);
    reviseSpec(r, noted);
    assert.equal(r.job('spec-done', noted).code, 0);
    assert.equal(wholeSpecSection(r, noted), wholeSpecBecause("A human gave feedback since round 1's spec check began."));
  } finally { r.cleanup(); }
});

const ASK2 = `# Spec check, round 2: ASK\n\n## Verdict\nOne question for a person.\n\n${SECTIONS_CHECKED}## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n| G1.1 | yes | Revision line |\n\n`
  + '## Questions for a human\n1. **Which one?**\n   - Recommended: A\n   - Needs a human: yes, scope\n\n## Gaps the spec writer should close\nNone.\n\n## Claims checked\nThe spec names one file.\n';

test('spec scope: a human accepting the answers still narrows the next round (#254 AC15 e)', () => {
  const r = makeRepo();
  try {
    const id = toRound2Check(r, 'Accepted');
    r.jobFile(id, 'grill-2.md', ASK2);
    assert.equal(r.job('grill', id, '--result', 'ask').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers']);
    assert.equal(r.job('approve-human', id).code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 3]);
    const feedback = readdirSync(join(r.root, 'factory', 'jobs', id)).filter((f) => f.startsWith('feedback-'));
    assert.equal(feedback.length, 1);
    assert.ok(jobText(r, id, present(feedback[0])).startsWith('# Human feedback'));
    assert.deepEqual((r.state(id).mistakes ?? []).filter((m) => str(m.kind).startsWith('human-')), []);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    const brief = jobText(r, id, 'brief-grill.md');
    assert.ok(brief.includes('## Spec changes since round 2\n') && brief.includes('\n1 of 13 lines changed.'), brief);
  } finally { r.cleanup(); }
});

test('loop brake: a repeated question that needs a human gives the stall reason, not the held list (#151, AC9)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Repeated question', undefined, 'feature');
    specRound1(r, id);
    const asked = `# Spec check, round 2: ASK\n\n${SECTIONS_CHECKED}## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n| G1.1 | no | |\n\n## Questions for a human\n1. **Which one?**\n   - Recommended: A\n   - Needs a human: yes, scope\n\n## Gaps the spec writer should close\nNone.\n`;
    const out = specRound2(r, id, asked, 'ask');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor], ['needs-human', 'answers']);
    assert.ok(present(s.blockedReason).startsWith('The spec check in round 2 found the same problems as round 1'), present(s.blockedReason));
    assert.ok(present(s.blockedReason).endsWith(STALL_TAIL), present(s.blockedReason));
    assert.equal(s.blockedReason, `The spec check in round 2 found the same problems as round 1, so the spec is not converging: G1.1 is not closed. See grill-2.md.${STALL_TAIL}`, '#253 AC13: the same reason as revise');
    assert.doesNotMatch(out.out, /The factory did not answer them itself because/);
  } finally { r.cleanup(); }
});

test('loop brake: a second spec check on an unchanged spec goes to a human, and is not auto-answered (#151, AC10, AC12)', () => {
  for (const edit of [null, (text: string) => text.replace(/\n/g, '  \r\n')]) {
    const r = makeRepo();
    try {
      const id = toBuild(r, 'Unchanged spec', undefined, 'feature');
      specRound1(r, id);
      if (edit) r.jobFile(id, 'spec.md', edit(jobText(r, id, 'spec.md')));
      specRound2(r, id, repeatGrill('no'), 'revise', false);
      const s = r.state(id);
      assert.equal(s.stage, 'needs-human');
      assert.ok(present(s.blockedReason).startsWith('The spec check in round 2 found the same problems as round 1, so the spec is not converging: spec.md did not change since round 1. See grill-2.md.'), present(s.blockedReason));
      assert.ok(!s.history.some((h) => h.note === 'factory accepted the recommended answers'), 'not auto-answered');
      // AC12: feedback (every resume) starts every brake over.
      assert.equal(r.job('feedback', id, 'look again').code, 0);
      assert.deepEqual([r.state(id).specSignatures, r.state(id).reviewSignatures, r.state(id).gateSignatures], [[], [], []]);
    } finally { r.cleanup(); }
  }
});

test('loop brake: a spec that is only reworded after a failed spec check goes to a human as spec-reworded (#246 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Reworded spec', undefined, 'feature');
    specRound1(r, id);
    r.jobFile(id, 'spec.md', ['# SPEC', '', '## Acceptance Criteria', '- [x] AC1: The file exists!', '', '## SELF-CHECK', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | `a.txt` | none |',
      '', '## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the tests classify nothing | does not apply |', ''].join(String.fromCharCode(10)));
    const out = specRound2(r, id, markedGrill(), 'revise', false);
    assert.equal(out.code, 0, out.out);
    assert.ok(out.out.includes('Spec check found the same problems again: not converging. See grill-2.md.'), out.out);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage, present(s.specSignatures).length], ['needs-human', 'answers', 'grill', 2]);
    assert.equal(s.blockedReason, `The spec check in round 2 found the same problems as round 1, so the spec is not converging: spec.md changed only in wording since round 1. See grill-2.md.${STALL_TAIL}`);
    assert.deepEqual(sloppyOf(r, id), [['spec-reworded', 'spec', 1, 'spec round 2']]);
    const [one, two] = present(s.specSignatures);
    assert.ok(one && two);
    assert.notEqual(one.checked, two.checked);
    assert.deepEqual([one.failure, two.failure], ['', '']);
    assert.equal(one.substance, two.substance);
    for (const record of present(s.specSignatures)) assert.equal(specSubstance(readFileSync(snapshotPath(r, id, record.round), 'utf8')), record.substance, `round ${record.round}`);
    const stats = JSON.parse(r.job('stats').out);
    assert.equal(stats.sloppyWork.byKind['spec-reworded'], 1);
    assert.equal(stats.sloppyWork.byStage.spec.occurrences, 1);
  } finally { r.cleanup(); }
});

test('loop brake: the same broken Boundary probes on an unchanged spec go to a human with both rules (#151, AC11)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Same probes', undefined, 'feature');
    const broken = PROBED_SPEC.replace('| n=0 | 0 rows | hold |\n', '');
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'spec.md', broken);
    r.jobFile(id, 'grill-1.md', `# Spec check\n\n${SECTIONS_CHECKED}${PROBES_BEYOND}`);
    assert.match(r.job('grill', id, '--result', 'clear').out, /must address probes-1\.md/);
    assert.deepEqual(r.state(id).sloppyWork, [], 'a spec check that does not stall records nothing');
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'spec.md', broken);
    r.jobFile(id, 'grill-2.md', `${SECTIONS_CHECKED}${PROBES_BEYOND}`);
    const out = r.job('grill', id, '--result', 'clear');
    assert.match(out.out, /Spec check found the same problems again: not converging\. See probes-2\.md\./);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor], ['needs-human', 'answers']);
    assert.equal(s.blockedReason, 'The spec check in round 2 found the same problems as round 1, so the spec is not converging: spec.md did not change since round 1; the Boundary probes fail the same way as in round 1. See grill-2.md. Fix spec.md as probes-2.md lists, then approve or give feedback.');
    assert.deepEqual(present(s.sloppyWork).map((e) => [e.kind, e.stage, e.round, e.detail]), [['spec-unchanged', 'spec', 1, 'spec round 2'], ['spec-same-failure', 'spec', 1, 'spec round 2']]);
  } finally { r.cleanup(); }
});

// A review file with one finding per marker, each finding's title holding a local path.
const markedReview = (verdict: string, ...markers: string[]) => `# Review, round 1: ${verdict.toUpperCase()}\n\n## Findings\n${markers.map((m, i) => `### [major] finding ${i + 1} in C:\\work\\x.js\n- **Repeats:** ${m}\n`).join('')}\n## What I checked\nThe diff.\n`;

// One review round: code gives this verdict with these markers, qa passes.
function reviewRound(r: Repo, id: string, ...markers: string[]) {
  const { round } = r.state(id);
  r.jobFile(id, `review-${round}-code.md`, markedReview('fail', ...markers));
  assert.equal(r.job('verdict', id, 'code', 'fail').code, 0);
  r.jobFile(id, `review-${round}-qa.md`, review('pass', 'ok'));
  return r.job('verdict', id, 'qa', 'pass');
}

test('loop brake: a review finding marked as not fixed goes to a human instead of another round (#151, AC13, AC15, AC19)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Repeated finding');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    assert.match(reviewRound(r, id, 'no').out, /Review failed \(code\)/);
    const v1 = present(r.state(id).verdicts[1]);
    assert.deepEqual([present(v1.code).repeated, Object.hasOwn(present(v1.qa), 'repeated')], [[], false], 'AC13');
    assert.deepEqual(Object.keys(present(v1.code)).sort(), ['at', 'commit', 'repeated', 'summary', 'verdict']);
    assert.deepEqual(r.state(id).sloppyWork, [], 'a failed round that does not stall records nothing');
    // A job file from before sloppyWork existed: the stall starts the list.
    editJob(r, id, (s) => { delete s.sloppyWork; });
    r.commit(id, 'a.txt', 'v2\n');
    r.job('gate', id);
    const out = reviewRound(r, id, 'yes, still unquoted', 'no');
    assert.match(out.out, /Review FAILED the same way twice: not converging\./);
    const s = r.state(id);
    assert.deepEqual(present(present(s.verdicts[2]).code).repeated, [1]);
    assert.deepEqual([s.stage, s.prevStage, s.waitingFor, present(s.reviewSignatures).length], ['needs-human', 'review', null, 2]);
    assert.equal(s.blockedReason, 'Review round 2 failed the same way as round 1, so the rework is not converging: code finding 1 is marked as not fixed. See review-2-code.md.');
    assert.doesNotMatch(s.blockedReason, /still unquoted|C:|x\.js/, 'AC19: no marker note or finding title');
    assert.deepEqual(present(s.sloppyWork).map((e) => [e.kind, e.stage, e.round, e.detail]), [['rework-repeated', 'build', 2, 'code']]);
    // AC12: a human resume starts the review brake over too.
    assert.equal(r.job('feedback', id, 'quote it this time').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).round, r.state(id).reviewSignatures], ['build', 3, []]);
  } finally { r.cleanup(); }
});

test('loop brake: a second review of the same commit goes to a human (#151, AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Same commit');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.job('gate', id);
    const head = present(r.state(id).lastGate).head;
    reviewRound(r, id, 'no');
    r.jobFile(id, 'build-2.md', BUILD_NOTE);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(r.state(id).lastGate).head, head, 'no new commit');
    reviewRound(r, id, 'no');
    assert.equal(r.state(id).blockedReason, `Review round 2 failed the same way as round 1, so the rework is not converging: the reviewers saw the same commit (${head.slice(0, 7)}) as in round 1. See review-2-code.md.`);
  } finally { r.cleanup(); }
});

test('loop brake: new findings on new commits go back to the builder, the cap still applies, and a pass clears the record (#151, AC17, AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Converging');
    specDone(r, id);
    for (const [round, out] of [[1, /Review failed \(code\)/], [2, /Review failed \(code\)/], [3, /Review rounds exhausted\./]] satisfies [number, RegExp][]) {
      r.commit(id, 'a.txt', `v${round}\n`);
      r.job('gate', id);
      assert.match(reviewRound(r, id, 'no').out, out, `round ${round}`);
      // AC18: an old job without the records behaves as having no earlier one.
      if (round === 1) editJob(r, id, (s) => { delete s.specSignatures; delete s.reviewSignatures; });
    }
    const s = r.state(id);
    assert.deepEqual([s.stage, s.blockedReason, present(s.reviewSignatures).length], ['needs-human', 'Still failing review after 3 review rounds (round 3): code', 2]);

    const passing = toBuild(r, 'Passes later');
    specDone(r, passing);
    r.commit(passing, 'a.txt', 'v1\n');
    r.job('gate', passing);
    reviewRound(r, passing, 'no');
    assert.equal(present(r.state(passing).reviewSignatures).length, 1);
    r.commit(passing, 'a.txt', 'v2\n');
    r.job('gate', passing);
    passAllReviews(r, passing);
    assert.deepEqual([r.state(passing).stage, r.state(passing).reviewSignatures], ['approve', []]);
  } finally { r.cleanup(); }
});

// Recurring lessons wait for a check (#152).
const FORMAT_LESSON = 'Dates are formatted with formatDate in src/lib/format.js; do not add another formatter.';
const PARSE_LESSON = 'Never write a second date parser; use parseDate from src/lib/parse.js instead.';
const memoryFiles = (r: Repo) => ['memory/lessons.json', 'LESSONS.md'].map((f) => readFileSync(join(r.root, 'factory', f), 'utf8'));
const storedLesson = (r: Repo, id: string): Rec => {
  const lesson = list(JSON.parse(present(memoryFiles(r)[0]))).find((l) => dig(l, 'id') === id);
  assert.ok(isPlain(lesson), `lesson ${id} is stored`);
  return lesson;
};
const WAITS = (id: string, n: number, kind: string) => `Lesson ${id} has now gone wrong ${n} times. Advice is not working: it now waits for a check (${kind}), and the spec check must answer it on every job whose brief carries it.`;

test('memory: a lesson seen three times waits for a check, and draft, landed and file work without GitHub (#152)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON).code, 0);
    assert.equal(r.job('lesson', 'seen', 'L1').out.trim(), 'Lesson L1 has now gone wrong 2 times.');
    const duplicate = r.job('lesson', 'add', '--text', FORMAT_LESSON);
    assert.equal(duplicate.out.trim(), `That lesson already exists as L1; counted it as happening again.\n${WAITS('L1', 3, 'slop-rule')}`);
    assert.ok(r.job('lesson', 'list').out.includes('L1  seen=3  [builder] surfaces=logic  waiting slop-rule, not filed\n'));
    const md = present(memoryFiles(r)[1]);
    const title = `Turn lesson L1 into a check (slop-rule): ${[...FORMAT_LESSON].slice(0, 60).join('')}...`;
    assert.ok(md.includes(`## Waiting for a check\n\n### ${title}\n\nTicket: not filed yet\n\nA lesson in the factory's memory has gone wrong 3 times`), md);
    const queue = JSON.parse(r.job('queue').out);
    assert.deepEqual(queue.lessonsWithoutTicket, [{ id: 'L1', title }]);
    assert.equal(Object.keys(queue).indexOf('lessonsWithoutTicket'), Object.keys(queue).indexOf('toLearn') + 1);
    const stats = JSON.parse(r.job('stats').out);
    assert.deepEqual([stats.lessonsToPromote, stats.lessonsLanded], [[{ id: 'L1', seen: 3, text: FORMAT_LESSON, state: 'waiting', kind: 'slop-rule', issue: null }], 0]);
    assert.equal(r.job('lesson', 'file').out.trim(), 'GitHub is off or there is no origin: 1 lesson(s) wait for a ticket. Their drafted tickets are in factory/LESSONS.md under "## Waiting for a check".');

    assert.equal(r.job('lesson', 'add', '--text', PARSE_LESSON).code, 0);
    let before = memoryFiles(r);
    const early = r.job('lesson', 'seen', 'L2', '--kind', 'spec-done');
    assert.deepEqual([early.code, early.out.trim()], [1, 'ERROR: Lesson L2 is not waiting for a check (seen 2 of 3). Run it without --kind and --draft.']);
    assert.deepEqual(memoryFiles(r), before, 'a refused sighting saves nothing');
    r.job('lesson', 'seen', 'L2');
    assert.equal(r.job('lesson', 'seen', 'L2').out.trim(), WAITS('L2', 3, 'gate-check'));

    const draft = 'A slop rule whose pattern matches new Intl.DateTimeFormat( outside src/lib/format.js.';
    assert.equal(r.job('lesson', 'draft', 'L1', '--kind', 'gate-check', '--draft', draft).out.trim(), "Lesson L1's draft changed.");
    assert.deepEqual([dig(storedLesson(r, 'L1'), 'promotion', 'kind'), dig(storedLesson(r, 'L1'), 'promotion', 'draft')], ['gate-check', draft]);
    assert.ok(present(memoryFiles(r)[1]).includes(draft));

    const check = 'the formatDate slop rule in factory/factory.config.json';
    assert.equal(r.job('lesson', 'landed', 'L1', '--check', check).out.trim(), `Lesson L1's check landed: ${check}. Jobs planned from now on are no longer held to it; jobs planned while it waited still answer it.`);
    assert.ok(r.job('lesson', 'list').out.includes(`L1  seen=3  [builder] surfaces=logic  landed: ${check}\n`));
    assert.match(present(memoryFiles(r)[1]), new RegExp(`## Checks that landed\\n\\n- \\[L1\\] ${check.replace(/\./g, '\\.')} \\(landed \\d{4}-\\d{2}-\\d{2}\\)`));
    assert.deepEqual([list(JSON.parse(r.job('stats').out).lessonsToPromote).map((l) => dig(l, 'id')), JSON.parse(r.job('stats').out).lessonsLanded], [['L2'], 1]);
    before = memoryFiles(r);
    const landedDraft = r.job('lesson', 'seen', 'L1', '--draft', draft);
    assert.deepEqual([landedDraft.code, landedDraft.out.trim()], [1, `ERROR: Lesson L1's check has landed (${check}); run lesson landed L1 --reopen before changing its draft. Run it without --kind and --draft.`]);
    assert.deepEqual(memoryFiles(r), before);
    assert.equal(r.job('lesson', 'seen', 'L1').out.trim(), `Lesson L1 has gone wrong 4 times, though its check landed (${check}). Say in the retro why the check did not catch it.`);
    assert.equal(dig(storedLesson(r, 'L1'), 'promotion', 'state'), 'landed');
    assert.equal(r.job('lesson', 'landed', 'L1', '--reopen').out.trim(), 'Lesson L1 waits for a check again.');
    assert.ok(r.job('lesson', 'list').out.includes('L1  seen=4  [builder] surfaces=logic  waiting gate-check, not filed\n'));

    for (const id of ['L1', 'L2']) assert.equal(r.job('lesson', 'landed', id, '--check', check).code, 0);
    assert.equal(r.job('lesson', 'file').out.trim(), 'Every lesson waiting for a check has a ticket.');
    assert.equal(JSON.parse(r.job('queue').out).lessonsWithoutTicket, undefined);
  } finally { r.cleanup(); }
});

test('memory: every refusal of the new lesson flags and actions leaves the memory alone (#152)', () => {
  const r = makeRepo();
  try {
    const jobId = createJob(r, '--title', 'A job to name', '--no-setup').id;
    r.job('lesson', 'add', '--agents', 'builder', '--text', FORMAT_LESSON);
    r.job('lesson', 'seen', 'L1');
    r.job('lesson', 'seen', 'L1');
    r.job('lesson', 'add', '--text', PARSE_LESSON);
    r.job('lesson', 'add', '--text', 'Run the whole suite before handing back, never only one file of it.');
    for (let i = 0; i < 2; i++) r.job('lesson', 'seen', 'L3');
    const landedCheck = 'missingIoTrace in factory/lib/core.mts';
    assert.equal(r.job('lesson', 'landed', 'L3', '--check', landedCheck).code, 0);
    const usage = 'lesson draft <id> [--kind <k>] [--draft "<the check>"]   |   lesson landed <id> --check "<what and where>" | --reopen   |   lesson file';
    const kindMsg = (id: string) => `Lesson ${id}'s check kind must be one of slop-rule, spec-done, gate-check.`;
    const draftMsg = (id: string) => `Lesson ${id}'s draft must be 20 to 1500 characters.`;
    const noJob = 'No job matches "nosuch". Run: node factory/bin/job.mjs list';
    const check = 'a check that is long enough';
    const longDraft = 'A slop rule that matches a second date formatter.';
    const failures = [
      [['add', '--text', 'Another lesson that is long enough.', '--kind'], '--kind needs a value.'],
      [['add', '--text', 'Another lesson that is long enough.', '--draft'], '--draft needs a value.'],
      [['seen', 'L1', '--kind'], '--kind needs a value.'], [['seen', 'L1', '--draft'], '--draft needs a value.'],
      [['draft', 'L1', '--kind'], '--kind needs a value.'], [['draft', 'L1', '--draft'], '--draft needs a value.'],
      [['landed', 'L1', '--check'], '--check needs a value.'], [['landed', 'L1', '--check', '--reopen'], '--check needs a value.'],
      [['seen', 'L1', '--kind', ''], kindMsg('L1')], [['seen', 'L1', '--draft', ''], draftMsg('L1')],
      [['landed', 'L1', '--reopen'], 'Lesson L1 is not landed, so there is nothing to reopen.'],
      [['landed', 'L1', '--check', check, '--reopen'], usage], [['landed', 'L1'], usage], [['draft', 'L1'], usage],
      [['draft', 'L99', '--kind', 'gate-check'], 'No lesson L99'], [['landed', 'L99', '--check', check], 'No lesson L99'],
      ...['add', 'seen', 'draft', 'file', 'list', 'remove'].map((a): [string[], string] => [[a, 'L1', '--job', 'nosuch'], noJob]),
      [['landed', 'L1', '--check', check, '--job', 'nosuch'], noJob],
      [['seen', 'L2', '--kind', 'bogus'], kindMsg('L2')],
      [['draft', 'L3', '--draft', 'short'], draftMsg('L3')],
      [['landed', 'L1', '--check', 'short', '--reopen'], usage],
      [['draft', 'L99', '--kind', 'bogus'], 'No lesson L99'],
      [['draft', 'L2', '--kind'], '--kind needs a value.'],
      [['seen', 'L99', '--job', 'nosuch'], noJob], [['seen', 'L99', '--kind'], '--kind needs a value.'],
      [['seen', 'L2', '--kind', 'spec-done'], 'Lesson L2 is not waiting for a check (seen 2 of 3). Run it without --kind and --draft.'],
      [['seen', 'L3', '--draft', longDraft], `Lesson L3's check has landed (${landedCheck}); run lesson landed L3 --reopen before changing its draft. Run it without --kind and --draft.`],
      [['add', '--text', 'A brand new lesson that is long enough.', '--kind', 'spec-done'], 'Lesson L4 is not waiting for a check (seen 1 of 3). Run it without --kind and --draft.'],
    ] satisfies [string[], string][];
    const before = memoryFiles(r);
    for (const [args, message] of failures) {
      const out = r.job('lesson', ...args);
      assert.equal(out.code, 1, `${args.join(' ')}: ${out.out}`);
      assert.ok(out.out.includes(message), `${args.join(' ')}: ${out.out}`);
      assert.deepEqual(memoryFiles(r), before, `${args.join(' ')} leaves the lesson files alone`);
    }
    for (const args of [['list', '--job', jobId], ['list', '--job'], ['file', 'L1', '--job', jobId], ['file', '--job'], ['draft', 'L1', '--kind', 'gate-check', '--job', jobId], ['seen', 'L2', '--check', check], ['landed', 'L1', '--check', check, '--job']]) {
      const out = r.job('lesson', ...args);
      assert.equal(out.code, 0, `${args.join(' ')} ignores the extra flag: ${out.out}`);
    }
    const help = r.job('lesson').out;
    assert.ok(help.includes('[--surfaces <csv>] [--kind <k>] [--draft "<the check>"] [--job <job>]\n'), help);
    assert.ok(help.includes(`lesson seen <id> [--job <job>] [--kind <k>] [--draft "<the check>"]   |   lesson remove <id>   |   lesson list\n       ${usage}`), help);
    assert.match(r.job('help').out, /lesson add\|seen\|edit\|draft\|landed\|file\|remove\|list/);
  } finally { r.cleanup(); }
});

test('host: a lesson that starts waiting for a check gets one ticket, found again by its Factory-Source line, with local roots blanked (#152)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  // A logged body has no newline at its end, so the next call can follow it on the same line.
  const calls = (name: string) => [...h.log().matchAll(new RegExp(`${name} [^\\n]*`, 'g'))].map((m) => m[0]);
  const creates = () => calls('issue create');
  const titleOf = (line: string) => line.slice('issue create --title '.length, line.indexOf(' --label '));
  try {
    const user = 'zqxfactoryuser';
    const home = process.platform === 'win32' ? ['C:', 'Users', user].join('\\') : ['', 'home', user].join('/');
    Object.assign(r.env, { HOME: home, USERPROFILE: home });
    const forms = [home, home.replaceAll('\\', '/'), home.replaceAll('/', '\\')].map((f) => f.toLowerCase());
    r.job('lesson', 'add', '--agents', 'builder', '--text', `Agent notes live in ${home}/notes/x.md and are never committed.`);
    r.job('lesson', 'seen', 'L1');
    assert.equal(creates().length, 0, 'nothing is filed below the threshold');
    const third = r.job('lesson', 'seen', 'L1');
    assert.equal(third.code, 0);
    assert.ok(third.out.includes('Filed ticket #101 for lesson L1.'), third.out);
    const log = h.log();
    assert.equal(creates().length, 1);
    assert.ok(present(creates()[0]).endsWith(' --label factory:triage --body-file -'), creates()[0]);
    assert.match(log, /\n---\nFiled automatically by the software factory from its lessons\.\nFactory-Source: lesson:L1:\d{17}\n$/);
    const posted = log.slice(log.indexOf('issue create '));
    for (const f of forms) assert.ok(!posted.toLowerCase().includes(f), f);
    assert.ok(titleOf(present(creates()[0])).includes('<root>/notes/x.md') && posted.includes('\nAgent notes live in <root>/notes/x.md and are never committed.\n'), posted);
    assert.equal(dig(storedLesson(r, 'L1'), 'promotion', 'issue'), 101);
    assert.equal(r.job('lesson', 'seen', 'L1').code, 0);
    assert.equal(h.log(), log, 'a fourth sighting files and searches nothing');

    h.host({ issues: [{ number: 55, state: 'OPEN' }] });
    r.job('lesson', 'add', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L2');
    assert.ok(r.job('lesson', 'seen', 'L2').out.includes("Lesson L2's ticket is #55 (found by its Factory-Source line)."));
    assert.equal(creates().length, 1, 'found, so not filed again');
    assert.equal(dig(storedLesson(r, 'L2'), 'promotion', 'issue'), 55);

    h.host({ create: { failAfter: 0 } });
    r.job('lesson', 'add', '--text', `${'a'.repeat(49)}${home}/notes/y.md`);
    r.job('lesson', 'seen', 'L3');
    const refused = r.job('lesson', 'seen', 'L3');
    assert.equal(refused.code, 0, 'a failed filing never fails the sighting');
    assert.ok(refused.out.includes('Could not file a ticket for lesson L3: refused. It is tried again on the next lesson command or learned.'), refused.out);
    assert.deepEqual([storedLesson(r, 'L3').seen, storedLesson(r, 'L3').promotion], [3, undefined]);
    h.host();
    assert.ok(r.job('lesson', 'file').out.includes('Filed ticket #101 for lesson L3.'));
    const straddle = titleOf(present(creates().at(-1)));
    assert.ok(straddle.includes('<root>') && !/zqx|users|\/home/i.test(straddle), straddle);

    const edits = () => calls('issue edit');
    assert.equal(r.job('lesson', 'draft', 'L1', '--kind', 'spec-done').code, 0);
    assert.equal(edits().length, 1);
    assert.ok(present(edits()[0]).startsWith('issue edit 101 --title Turn lesson L1 into a check (spec-done): ') && present(edits()[0]).endsWith(' --body-file -'), edits()[0]);
    assert.ok(!h.log().slice(h.log().indexOf('issue edit ')).toLowerCase().includes(present(forms[0])));
    h.host({ edit: { code: 1 } });
    const editFailed = r.job('lesson', 'draft', 'L1', '--kind', 'gate-check');
    assert.equal(editFailed.code, 0, 'a failed ticket update never fails the command');
    assert.ok(editFailed.out.includes('Could not update ticket #101 for lesson L1: edit refused.'), editFailed.out);
    assert.equal(dig(storedLesson(r, 'L1'), 'promotion', 'kind'), 'gate-check', 'the draft is saved before the ticket is updated');

    // A search the factory cannot read files nothing and keeps the lesson unfiled.
    r.job('lesson', 'add', '--text', 'Every gh call passes its arguments as an array, never one string.');
    r.job('lesson', 'seen', 'L4');
    const filedBefore = calls('issue create').length;
    for (const [i, issues] of ['not a list', [{ number: 0 }], [{ number: '7' }]].entries()) {
      h.host({ issues });
      const out = i === 0 ? r.job('lesson', 'seen', 'L4') : r.job('lesson', 'file');
      assert.equal(out.code, 0);
      assert.match(out.out, /^Could not file a ticket for lesson L4: .+\. It is tried again on the next lesson command or learned\.$/m, JSON.stringify(issues));
    }
    assert.deepEqual([storedLesson(r, 'L4').seen, storedLesson(r, 'L4').promotion], [3, undefined]);
    assert.equal(calls('issue create').length, filedBefore, 'nothing was filed for L4');
    assert.equal(r.job('lesson', 'remove', 'L1').out.trim(), 'Removed lesson L1. Its ticket #101 stays open; close it if the check is no longer wanted.');
  } finally { r.cleanup(); }
});

// A spec check with a row for lesson L1 under "## Lessons waiting for a check".
const withLessonRow = (grill: string, result = 'met') => grill.replace('## Probes beyond the spec', `## Lessons waiting for a check\n| Lesson | Result | Reason |\n|---|---|---|\n| L1 | ${result} | the spec names formatDate as the only formatter |\n\n## Probes beyond the spec`);

test('spec check: grill holds a job whose brief carries a lesson waiting for a check until the file answers it (#152)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'seen', 'L1');
    r.job('lesson', 'seen', 'L1');
    const id = toBuild(r, 'Held by a lesson', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    const brief = jobText(r, id, 'brief-grill.md');
    assert.ok(brief.includes('## Lessons waiting for a check') && brief.includes('- [L1] '), brief);
    const dir = join(r.root, 'factory', 'jobs', id);
    const state = () => readFileSync(join(dir, 'job.json'), 'utf8');
    const before = state();
    const lessonsFile = join(r.root, 'factory', 'memory', 'lessons.json');
    const memory = readFileSync(lessonsFile, 'utf8');
    // A held call refuses, changes job.json only by its record, and records `detail` as one grill-refused entry (or nothing).
    const held = (args: string[], message: string, not: string | null = null, detail?: string) => {
      const recorded = JSON.parse(state()).sloppyWork.length;
      const g = r.job('grill', id, ...args);
      assert.deepEqual([g.code, unrecorded(state())], [1, unrecorded(before)], `${args.join(' ')}: refused, job.json unchanged: ${g.out}`);
      const added = list(JSON.parse(state()).sloppyWork).slice(recorded).map((e) => [dig(e, 'kind'), dig(e, 'stage'), dig(e, 'detail')]);
      assert.deepEqual(added, detail === undefined ? [] : [['grill-refused', 'grill', detail]], `${args.join(' ')}: recorded`);
      assert.ok(g.out.includes(message), `${args.join(' ')}: ${g.out}`);
      if (not) assert.ok(!g.out.includes(not), `${args.join(' ')}: ${g.out}`);
      return g.out;
    };

    r.jobFile(id, 'grill-1.md', HUMAN_GRILL);
    held(['--result', 'clear'], 'grill-1.md has no row for lesson L1 in its "## Lessons waiting for a check" table', null, 'lesson rows');
    r.jobFile(id, 'grill-1.md', withLessonRow(HUMAN_GRILL));
    held([], '--result must be clear, revise or ask');
    held(['--result', 'CLEAR'], '--result must be clear, revise or ask');
    // The memory refusals for a job without a lesson set moved to the #280 test of jobs without a set: this job has one.
    writeFileSync(lessonsFile, '{}');
    held([], '--result must be clear, revise or ask', 'not a list of lessons');
    writeFileSync(lessonsFile, memory);

    // The three parts of one refusal, in order: probes beyond the spec, lesson rows, then the format block.
    const spec = jobText(r, id, 'spec.md');
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    r.jobFile(id, 'grill-1.md', UNREADABLE_GRILL.slice(0, UNREADABLE_GRILL.indexOf('## Probes beyond the spec')));
    const out = held(['--result', 'revise'], 'no row for lesson L1', null, 'probes beyond, lesson rows, format');
    const at = ['needs a "## Probes beyond the spec" section', 'grill-1.md has no row for lesson L1', 'is not in the format the factory reads', `- the spec check file has content the factory does not read under "## Claims checked"`].map((s) => out.indexOf(s));
    assert.ok(at.every((i, n) => i > (n ? present(at[n - 1]) : -1)), `${at}: ${out}`);
    r.jobFile(id, 'spec.md', spec);

    // --result given twice: parseArgs keeps the last, so a gap row passes as revise.
    r.jobFile(id, 'grill-1.md', withLessonRow(READABLE_GRILL, 'gap'));
    const twice = r.job('grill', id, '--result', 'clear', '--result', 'revise');
    assert.equal(twice.code, 0, twice.out);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 2]);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-2.md', withEarlier(r, id, withLessonRow(HUMAN_GRILL)));
    const passed = r.job('grill', id, '--result', 'clear');
    assert.equal(passed.code, 0, passed.out);
    assert.notEqual(r.state(id).stage, 'grill');
    assert.deepEqual(present(r.state(id).sloppyWork).map((e) => e.detail), ['lesson rows', 'probes beyond, lesson rows, format'], 'the accepted calls add nothing');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- lesson sets: a job's lessons are fixed when it is planned (#280)

const sha256Of = (text: string) => createHash('sha256').update(text).digest('hex');
const memoryPath = (r: Repo) => join(r.root, 'factory', 'memory', 'lessons.json');
const setPath = (r: Repo, id: string) => join(r.root, 'factory', 'jobs', id, 'lessons.json');
const jobJson = (r: Repo, id: string) => readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
const briefFiles = (r: Repo, id: string) => BRIEF_FILES.map((name) => jobText(r, id, name));
const setIds = (r: Repo, id: string) => list(JSON.parse(readFileSync(setPath(r, id), 'utf8')).lessons).map((l) => dig(l, 'id'));
const EDITED_FORMAT = 'Format every date with formatDate from src/lib/format.js and never write a second formatter.';
const GH_LESSON = 'Every gh call passes its arguments as an array, never one string.';
const LANDED_CHECK = 'a spec-done reader in factory/lib/core.mts';
const unreadableSet = (id: string, reason: string) => `Job ${id}'s lesson set, factory/jobs/${id}/lessons.json, cannot be read: ${reason}. Repair it: unless the job already waits on a person, run node factory/bin/job.mjs block ${id}; then run node factory/bin/job.mjs feedback ${id} "<why>" --to intake, which clears the set, and the next intake accept makes a new one.`;
const MEMORY_UNREADABLE = 'ERROR: factory/memory/lessons.json cannot be read, so the job\'s lesson set cannot be made: ';
const MEMORY_NOT_LIST = 'ERROR: factory/memory/lessons.json is not a list of lessons, so the job\'s lesson set cannot be made.';
const withL2Row = (grill: string) => withLessonRow(grill).replace('| L1 | met |', '| L2 | met |');

/** A job created and waiting at intake, with its intake.md written. */
function atIntake(r: Repo, title: string) {
  const id = createJob(r, '--title', title, '--no-setup').id;
  r.jobFile(id, 'intake.md', '# Intake\n');
  return id;
}
const accept = (r: Repo, id: string, type = 'feature', surfaces = 'logic') => r.job('intake', id, '--decision', 'accept', '--type', type, '--risk', 'low', '--surfaces', surfaces, '--reason', 'fine');

/** The job's lesson set is what lessonSet makes of the memory file for these facts, recorded with its digest. */
function assertFrozen(r: Repo, id: string, facts: unknown, ids: string[]) {
  const text = readFileSync(setPath(r, id), 'utf8');
  assert.equal(text, lessonSet(JSON.parse(readFileSync(memoryPath(r), 'utf8')), facts).text);
  assert.deepEqual(setIds(r, id), ids);
  const recorded = present(r.state(id).lessonSet);
  assert.deepEqual(Object.keys(recorded), ['at', 'count', 'sha256']);
  assert.deepEqual([recorded.count, recorded.sha256, new Date(str(recorded.at)).toISOString()], [ids.length, sha256Of(text), recorded.at]);
}

test('lesson set: intake accept copies the lessons that apply into lessons.json, and job.json keeps only the digest (#280 AC10)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--agents', 'spec', '--surfaces', 'docs', '--text', PARSE_LESSON);
    const id = atIntake(r, 'Frozen at accept');
    const out = accept(r, id);
    assert.equal(out.code, 0, out.out);
    assertFrozen(r, id, { type: 'feature', surfaces: ['logic'] }, ['L1']);
    assert.ok(!jobJson(r, id).includes(FORMAT_LESSON) && !jobJson(r, id).includes(PARSE_LESSON));
  } finally { r.cleanup(); }
});

test('lesson set: intake accept refuses with the job unchanged when the memory cannot be read or the set cannot be written (#280 AC11)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    const memory = readFileSync(memoryPath(r), 'utf8');
    const id = atIntake(r, 'Refused at accept');
    const before = jobJson(r, id);
    const refused = (check: (out: string) => void) => {
      const out = accept(r, id);
      assert.equal(out.code, 1, out.out);
      check(out.out.trim());
      assert.ok(!out.out.includes(r.root), `no absolute path: ${out.out}`);
      assert.equal(jobJson(r, id), before);
      assert.equal(r.state(id).stage, 'intake');
    };
    writeFileSync(memoryPath(r), '{');
    refused((out) => assert.ok(out.startsWith(MEMORY_UNREADABLE) && out.length > MEMORY_UNREADABLE.length, out));
    rmSync(memoryPath(r));
    mkdirSync(memoryPath(r));
    refused((out) => assert.match(out, new RegExp(`^${MEMORY_UNREADABLE.replace(/[.']/g, '\\$&')}E[A-Z]+$`)));
    rmSync(memoryPath(r), { recursive: true });
    for (const broken of ['{}', 'null']) {
      writeFileSync(memoryPath(r), broken);
      refused((out) => assert.equal(out, MEMORY_NOT_LIST));
    }
    assert.equal(existsSync(setPath(r, id)), false, 'a refused memory writes no lesson set');
    writeFileSync(memoryPath(r), memory);
    mkdirSync(setPath(r, id));
    refused((out) => assert.match(out, new RegExp(`^ERROR: Could not write lessons\\.json in factory/jobs/${id}: E[A-Z]+\\.$`)));
  } finally { r.cleanup(); }
});

test('lesson set: a pre-scoped ticket and a tracker child are frozen at create, and a broken memory claims nothing (#280 AC12)', () => {
  const r = makeRepo();
  const host = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--agents', 'spec', '--surfaces', 'docs', '--text', PARSE_LESSON);
    const memory = readFileSync(memoryPath(r), 'utf8');
    const parent = splitLocally(r, 'Rebuild billing', PRESCOPED_TICKETS);
    const jobsDir = join(r.root, 'factory', 'jobs');
    const folders = readdirSync(jobsDir);
    const worktrees = r.g('worktree', 'list');
    writeFileSync(memoryPath(r), '{');
    const broken = r.job('create', '--parent', parent, '--ticket', 'api', '--no-setup');
    assert.equal(broken.code, 1, broken.out);
    assert.ok(broken.out.trim().startsWith(MEMORY_UNREADABLE), broken.out);
    assert.deepEqual([readdirSync(jobsDir), r.g('worktree', 'list')], [folders, worktrees], 'nothing claimed');
    writeFileSync(memoryPath(r), memory);
    const child = createJob(r, '--parent', parent, '--ticket', 'api', '--no-setup').id;
    assert.equal(r.state(child).stage, 'spec');
    assertFrozen(r, child, { type: 'bug', surfaces: ['logic'] }, ['L1']);

    const { h, id } = trackerToSplit(host);
    assert.equal(host.job('split', id).code, 0);
    host.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    h.host({ issue: { title: 'Billing API', body: '', url: 'https://example.invalid/o/r/issues/101' } });
    assert.equal(host.job('create', '101', '--no-setup').code, 0);
    assertFrozen(host, '101-billing-api', { type: 'bug', surfaces: ['logic'] }, ['L1']);
  } finally { r.cleanup(); host.cleanup(); }
});

test('lesson set: another job\'s lesson commands change none of a planned job\'s briefs, and a job planned later gets them (#280 AC13, AC14)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--agents', 'spec', '--surfaces', 'logic', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L2');
    r.job('lesson', 'seen', 'L2');
    const id = toBuild(r, 'Frozen', undefined, 'feature');
    assert.equal(r.state(id).stage, 'spec');
    const files = () => [...briefFiles(r, id), readFileSync(setPath(r, id), 'utf8')];
    const before = files();
    const recorded = r.state(id).lessonSet;
    assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', GH_LESSON).code, 0);
    assert.equal(r.job('lesson', 'seen', 'L1').code, 0);
    assert.equal(r.job('lesson', 'edit', 'L1', '--text', EDITED_FORMAT).code, 0);
    assert.equal(r.job('lesson', 'landed', 'L2', '--check', LANDED_CHECK).code, 0);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(files(), before);
    assert.deepEqual(r.state(id).lessonSet, recorded);
    assert.equal(r.job('brief', id).out, `${jobText(r, id, 'brief.md')}\n`);
    assert.equal(r.job('brief', id, '--role', 'grill').out, `${jobText(r, id, 'brief-grill.md')}\n`);

    const later = toBuild(r, 'Later', undefined, 'feature');
    const builder = jobText(r, later, 'brief-builder.md');
    assert.ok(builder.includes(GH_LESSON) && builder.includes(`${EDITED_FORMAT} (this has gone wrong 2 times)`), builder);
    assert.ok(!jobText(r, later, 'brief-grill.md').includes('## Lessons waiting for a check'));
    const first = jobText(r, id, 'brief-builder.md');
    assert.ok(!first.includes(GH_LESSON) && !first.includes(EDITED_FORMAT), first);
  } finally { r.cleanup(); }
});

test('lesson set: grill demands the rows its brief lists, from the set, not the live memory (#280 AC15)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--agents', 'spec', '--surfaces', 'logic', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L2');
    r.job('lesson', 'seen', 'L2');
    const id = toBuild(r, 'Agreeing check', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.job('lesson', 'seen', 'L1');
    r.job('lesson', 'seen', 'L1');
    assert.equal(r.job('lesson', 'landed', 'L2', '--check', LANDED_CHECK).code, 0);
    const brief = jobText(r, id, 'brief-grill.md');
    const waiting = brief.slice(brief.indexOf('## Lessons waiting for a check'));
    assert.ok(brief.includes('## Lessons waiting for a check') && waiting.includes('- [L2] ') && !waiting.includes('- [L1] '), brief);
    const job = r.state(id);
    assert.deepEqual(waitingLessonsFor(job, JSON.parse(readFileSync(memoryPath(r), 'utf8'))).map((l) => l.id), ['L1']);
    assert.deepEqual(waitingLessonsFor(job, JSON.parse(readFileSync(setPath(r, id), 'utf8')).lessons).map((l) => l.id), ['L2']);
    r.jobFile(id, 'grill-1.md', HUMAN_GRILL);
    const held = r.job('grill', id, '--result', 'clear');
    assert.equal(held.code, 1, held.out);
    assert.ok(held.out.includes('grill-1.md has no row for lesson L2 in its "## Lessons waiting for a check" table') && !held.out.includes('lesson L1'), held.out);
    r.jobFile(id, 'grill-1.md', withL2Row(HUMAN_GRILL));
    const passed = r.job('grill', id, '--result', 'clear');
    assert.equal(passed.code, 0, passed.out);
  } finally { r.cleanup(); }
});

test('lesson set: one that cannot be read stops brief and grill, never falls back to the live memory, and is repaired through intake (#280 AC16)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    const breakings = [
      ['deleted', 'the file is missing or cannot be read', (id) => rmSync(setPath(r, id))],
      ['a directory', 'the file is missing or cannot be read', (id) => { rmSync(setPath(r, id)); mkdirSync(setPath(r, id)); }],
      ['a record removed', 'its bytes do not match the sha256 job.json recorded', (id) => {
        const set = JSON.parse(readFileSync(setPath(r, id), 'utf8'));
        writeFileSync(setPath(r, id), `${JSON.stringify({ ...set, lessons: set.lessons.slice(1) }, null, 2)}\n`);
      }],
      ['an empty list', 'it is not a lesson set as job.mjs writes one', (id) => {
        writeFileSync(setPath(r, id), '[]');
        r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), lessonSet: { ...present(r.state(id).lessonSet), count: 0, sha256: sha256Of('[]') } }, null, 2));
      }],
      ['a string record', 'job.json\'s lessonSet is not the record job.mjs writes', (id) => r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), lessonSet: 'x' }, null, 2))],
    ] satisfies [string, string, (id: string) => void][];
    for (const [name, reason, breakIt] of breakings) {
      const id = toBuild(r, `Broken set ${name}`, undefined, 'feature');
      assert.equal(r.job('spec-done', id).code, 0);
      r.jobFile(id, 'grill-1.md', HUMAN_GRILL);
      breakIt(id);
      const message = `ERROR: ${unreadableSet(id, reason)}`;
      const before = jobJson(r, id);
      const briefs = briefFiles(r, id);
      for (const args of [['brief', id], ['grill', id, '--result', 'clear']]) {
        const out = r.job(...args);
        assert.deepEqual([out.code, out.out.trim()], [1, message], `${name}: ${args[0]}`);
        assert.equal(jobJson(r, id), before, `${name}: ${args[0]} records nothing`);
      }
      const blocked = r.job('block', id, '--reason', 'x');
      assert.equal(blocked.code, 0, blocked.out);
      assert.ok(blocked.out.includes(`\nBriefs not rewritten. ${unreadableSet(id, reason)}\n[${id}] stage=`), `${name}: ${blocked.out}`);
      assert.deepEqual(briefFiles(r, id), briefs, `${name}: the briefs stay`);
      const lesson = `A lesson recorded while ${name} broke the set.`;
      assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', lesson).code, 0);
      const resumed = r.job('feedback', id, 'redo', '--to', 'intake');
      assert.equal(resumed.code, 0, resumed.out);
      assert.deepEqual([r.state(id).lessonSet, r.state(id).stage], [null, 'intake']);
      assert.ok(jobText(r, id, 'brief-builder.md').includes(lesson), `${name}: briefs from the live memory`);
      const resumedJson = jobJson(r, id);
      const accepted = accept(r, id);
      if (name === 'a directory') {
        // The directory is still there, so the next accept cannot write the new set and changes nothing.
        assert.equal(accepted.code, 1, accepted.out);
        assert.match(accepted.out.trim(), new RegExp(`^ERROR: Could not write lessons\\.json in factory/jobs/${id}: E[A-Z]+\\.$`));
        assert.deepEqual([jobJson(r, id), r.state(id).stage], [resumedJson, 'intake']);
        continue;
      }
      assert.equal(accepted.code, 0, `${name}: ${accepted.out}`);
      const text = readFileSync(setPath(r, id), 'utf8');
      assert.deepEqual([present(r.state(id).lessonSet).sha256, present(r.state(id).lessonSet).count], [sha256Of(text), JSON.parse(text).lessons.length]);
    }
    const finished = toBuild(r, 'Rejected with no set file', undefined, 'feature');
    rmSync(setPath(r, finished));
    const rejected = r.job('reject', finished, '--reason', 'x');
    assert.equal(rejected.code, 0, rejected.out);
    assert.ok(!rejected.out.includes('Briefs not rewritten.'), rejected.out);
  } finally { r.cleanup(); }
});

test('lesson set: queue writes the missing briefs of every job but one whose set cannot be read (#280 AC17)', () => {
  const r = makeRepo();
  try {
    const good = toBuild(r, 'Good set', undefined, 'feature');
    const broken = toBuild(r, 'Broken set', undefined, 'feature');
    for (const id of [good, broken]) rmSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md'));
    rmSync(setPath(r, broken));
    const q = r.job('queue');
    assert.equal(q.code, 0, q.out);
    assert.deepEqual([good, broken].map((id) => existsSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md'))), [true, false]);
  } finally { r.cleanup(); }
});

test('lesson set: a job without one reads the live memory as before, and grill refuses a broken memory (#280 AC18)', () => {
  const r = makeRepo();
  try {
    for (const [name, clear] of [['no key', (s) => { delete s.lessonSet; return s; }], ['null', (s) => ({ ...s, lessonSet: null })]] satisfies [string, (s: JobState) => unknown][]) {
      const id = toBuild(r, `Live ${name}`, undefined, 'feature');
      r.jobFile(id, 'job.json', JSON.stringify(clear(r.state(id)), null, 2));
      const lesson = `A lesson recorded after a job with ${name} was planned.`;
      assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', lesson).code, 0);
      assert.equal(r.job('spec-done', id).code, 0);
      assert.ok(jobText(r, id, 'brief-builder.md').includes(lesson), name);
      r.jobFile(id, 'grill-1.md', HUMAN_GRILL);
      const memory = readFileSync(memoryPath(r), 'utf8');
      const before = jobJson(r, id);
      for (const [broken, expected] of [['{}', 'ERROR: factory/memory/lessons.json is not a list of lessons, so the lessons waiting for a check cannot be read.'], ['null', 'ERROR: factory/memory/lessons.json is not a list of lessons, so the lessons waiting for a check cannot be read.'], ['{', 'ERROR: ']] satisfies [string, string][]) {
        writeFileSync(memoryPath(r), broken);
        const g = r.job('grill', id, '--result', 'clear');
        assert.equal(g.code, 1, g.out);
        assert.ok(g.out.includes(present(expected)), `${name}, ${broken}: ${g.out}`);
        assert.equal(jobJson(r, id), before, `${name}, ${broken}: job.json unchanged`);
      }
      writeFileSync(memoryPath(r), memory);
    }
  } finally { r.cleanup(); }
});

test('lesson set: a gate re-route adds the lessons for the new surfaces, and a set it cannot read is recorded, not fatal (#280 AC19)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'docs', '--text', FORMAT_LESSON);
    const id = toBuild(r, 'Write notes');
    const broken = toBuild(r, 'Write more notes');
    assert.equal(present(r.state(id).lessonSet).count, 0);
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', PARSE_LESSON);
    specDone(r, id);
    r.commit(id, 'notes.md', 'notes\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const s = r.state(id);
    assert.deepEqual(Object.keys(present(present(s.reroutes)[0])), ['round', 'at', 'gated', 'surfaces', 'reviewers', 'lessons']);
    assert.deepEqual(present(s.reroutes).map(({ at, ...rest }) => rest), [{ round: 1, gated: present(s.lastGate).head, surfaces: [{ name: 'docs', paths: ['notes.md'] }], reviewers: [], lessons: ['L1', 'L2'] }]);
    assert.deepEqual(setIds(r, id), ['L1', 'L2']);
    assert.deepEqual([present(s.lessonSet).count, present(s.lessonSet).sha256], [2, sha256Of(readFileSync(setPath(r, id), 'utf8'))]);
    const builder = jobText(r, id, 'brief-builder.md');
    assert.ok(builder.includes(FORMAT_LESSON) && builder.includes(PARSE_LESSON), builder);

    specDone(r, broken);
    r.commit(broken, 'notes.md', 'notes\n');
    rmSync(setPath(r, broken));
    mkdirSync(setPath(r, broken));
    assert.match(r.job('gate', broken).out, /Gate PASSED/);
    const b = r.state(broken);
    assert.equal(b.stage, 'review');
    assert.equal(present(present(b.reroutes)[0]).lessonsProblem, unreadableSet(broken, 'the file is missing or cannot be read'));
    assert.equal(Object.hasOwn(present(present(b.reroutes)[0]), 'lessons'), false);
  } finally { r.cleanup(); }
});

test('memory: learned saves the job and warns, with exit 0, when lessons.json cannot be read (#152)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Learned with broken memory', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', READABLE_GRILL);
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.equal(r.job('reject', id, '--reason', 'not needed').code, 0);
    assert.equal(r.state(id).learn, 'pending');
    mkdirSync(join(r.root, 'factory', 'memory'), { recursive: true });
    writeFileSync(join(r.root, 'factory', 'memory', 'lessons.json'), '{');
    const out = r.job('learned', id);
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /^Could not read factory\/memory\/lessons\.json, so no lesson tickets were filed: .+\.$/m);
    assert.equal(r.state(id).learn, 'done');
    const queue = r.job('queue');
    assert.equal(queue.code, 0, 'queue tolerates a memory it cannot read');
    assert.equal(JSON.parse(queue.out).lessonsWithoutTicket, undefined);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- learning in batches (#268)

// Creates `count` local jobs, rejects each, and records one mistake on it so it waits to be learned.
function pendingJobs(r: Repo, count: number, from = 1) {
  const ids = [];
  for (let i = from; i < from + count; i++) {
    const id = createJob(r, '--title', `Batch job ${i}`, '--no-setup').id;
    assert.equal(r.job('reject', id, '--reason', 'not needed').code, 0);
    const s = r.state(id);
    s.learn = 'pending';
    s.mistakes = [{ stage: 'gate', kind: 'gate-failure', detail: 'a check failed', round: s.round, at: s.createdAt }];
    writeFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), JSON.stringify(s));
    ids.push(id);
  }
  return ids;
}

// Copies pending job `from` into `count` new jobs, each created one second after the one before.
function clonePending(r: Repo, from: string, count: number) {
  const base = r.state(from);
  const ids = [];
  for (let k = 1; k <= count; k++) {
    const id = `${from}-copy-${String(k).padStart(2, '0')}`;
    const dir = join(r.root, 'factory', 'jobs', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'job.json'), JSON.stringify({ ...base, id, createdAt: new Date(Date.parse(present(base.createdAt)) + k * 1000).toISOString() }));
    ids.push(id);
  }
  return ids;
}

// Every job.json and every memory file, as one string, to prove a command wrote nothing.
function savedState(r: Repo) {
  const dir = (name: string) => join(r.root, 'factory', name);
  const files = (name: string) => (existsSync(dir(name)) ? readdirSync(dir(name)) : []);
  const jobs = files('jobs').filter((id) => existsSync(join(dir('jobs'), id, 'job.json'))).map((id) => [id, readFileSync(join(dir('jobs'), id, 'job.json'), 'utf8')]);
  const memory = files('memory').map((f) => [f, readFileSync(join(dir('memory'), f), 'utf8')]);
  return JSON.stringify({ jobs, memory });
}

const MISTAKE_DONE = 'DONE: job is rejected, and it made 1 mistake(s) along the way.';
const WAITS_FOR_BATCH = (n: number, size: number) => `${MISTAKE_DONE} It waits for a retro batch (${n} of ${size} pending; /factory learn runs one now).`;
const BATCH_THEN = "then: node factory/bin/job.mjs learned <each id after jobs= in the retro's RESULT line, separated by spaces>";
const BATCH_START = (n: number) => `NEXT: delegate to agent "factory-retro" (model opus) for a batch of ${n} jobs. Jobs dir: `;
// One job's own hand-off, as before batches existed, without its DONE line.
const SINGLE_HANDOFF = (r: Repo, id: string) => {
  const s = r.state(id);
  return `NEXT: delegate to agent "factory-retro" (model opus). Job dir: ${join(r.root, 'factory', 'jobs', id)} | Worktree: ${s.worktree} | Round: ${s.round}\n      then: node factory/bin/job.mjs learned ${id}`;
};
// Asserts `text` is the batch hand-off over exactly `ids`, reading the jobs dir as any text.
function assertBatchHandoff(text: string, ids: string[]) {
  const [next, then, ...rest] = text.split('\n');
  assert.ok(next !== undefined);
  assert.ok(next.startsWith(BATCH_START(ids.length)), next);
  assert.ok(next.endsWith(` | Jobs: ${ids.join(' ')}`), next);
  assert.deepEqual([then, rest], [`      ${BATCH_THEN}`, []]);
}

test('learn in batches: below the batch size a finished job waits, and queue counts it (#268 AC8)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  try {
    const ids = pendingJobs(r, 9);
    const out = r.job('queue').out;
    const queue = JSON.parse(out);
    assert.deepEqual(queue.learnBatch, { pending: 9, size: 10, cap: 15, due: false, next: null });
    const keys = Object.keys(queue);
    assert.equal(keys[keys.indexOf('toLearn') - 1], 'learnBatch');
    assert.deepEqual(list(queue.toLearn).map((e) => dig(e, 'id')), ids);
    for (const entry of queue.toLearn) assert.equal(entry.next, WAITS_FOR_BATCH(9, 10));
    assert.ok(!out.includes('factory-retro'), out);
    for (const id of ids) assert.equal(r.job('next', id).out.trim(), `[${id}] stage=rejected round=${r.state(id).round}\n${WAITS_FOR_BATCH(9, 10)}`);
  } finally { r.cleanup(); }
});

test('learn in batches: the job that fills the batch hands the batch to one retro (#268 AC9)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  try {
    const ids = pendingJobs(r, 9);
    const tenth = toBuild(r, 'Tenth job');
    r.jobFile(tenth, 'spec.md', '# Spec\n');
    assert.equal(r.job('spec-done', tenth).code, 1);
    const rejected = r.job('reject', tenth, '--reason', 'not needed');
    assert.equal(rejected.code, 0, rejected.out);
    const all = [...ids, tenth];
    const sloppyDone = 'DONE: job is rejected, and it handed on 1 piece(s) of sloppy work along the way: spec-no-criteria (spec) x1.';
    const lines = rejected.out.split('\n').map((l) => l.trim());
    const at = lines.indexOf(sloppyDone);
    assert.ok(at >= 0, rejected.out);
    const handoff = `${lines[at + 1]}\n      ${lines[at + 2]}`;
    assertBatchHandoff(handoff, all);
    const queue = JSON.parse(r.job('queue').out);
    assert.deepEqual(queue.learnBatch, { pending: 10, size: 10, cap: 15, due: true, next: handoff });
    for (const entry of queue.toLearn) assert.equal(entry.next, `${entry.id === tenth ? sloppyDone : MISTAKE_DONE}\n      ${handoff}`, entry.id);
  } finally { r.cleanup(); }
});

test('learn in batches: learn offers the retro now and writes nothing (#268 AC10)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  const learn = () => {
    const before = savedState(r);
    const out = r.job('learn');
    assert.equal(savedState(r), before, 'learn writes nothing');
    return out;
  };
  try {
    assert.deepEqual(learn(), { code: 0, out: 'Nothing waiting to be learned.\n' });
    const [one] = pendingJobs(r, 1);
    assert.ok(one !== undefined);
    assert.deepEqual(learn(), { code: 0, out: `${SINGLE_HANDOFF(r, present(one))}\n` });
    const three = [present(one), ...pendingJobs(r, 2, 2)];
    const forced = learn();
    assert.equal(forced.code, 0);
    assertBatchHandoff(forced.out.trimEnd(), three);
    const extra = r.job('learn', 'extra');
    assert.equal(extra.code, 1);
    assert.equal(extra.out.trim(), 'ERROR: Usage: learn');
    pendingJobs(r, 7, 4);
    assert.equal(learn().out.trimEnd(), JSON.parse(r.job('queue').out).learnBatch.next);
  } finally { r.cleanup(); }
});

test('learn in batches: at retroBatch 1 each job keeps its own hand-off (#268 AC11)', () => {
  const r = makeRepo();
  try {
    const [a, b] = pendingJobs(r, 2);
    assert.ok(a !== undefined && b !== undefined);
    for (const id of [a, b]) {
      assert.equal(r.job('next', id).out.trim(), `[${id}] stage=rejected round=${r.state(present(id)).round}\n${MISTAKE_DONE}\n      ${SINGLE_HANDOFF(r, present(id))}`);
    }
    assert.deepEqual(JSON.parse(r.job('queue').out).learnBatch, { pending: 2, size: 1, cap: 15, due: true, next: SINGLE_HANDOFF(r, present(a)) });
    assertBatchHandoff(r.job('learn').out.trimEnd(), [a, b]);
  } finally { r.cleanup(); }
});

test('learn in batches: learned marks a list or the pending batch, and refuses all or nothing (#268 AC12)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  const usage = 'ERROR: Usage: learned <job> [<job> ...]  |  learned --pending';
  const recorded = (ids: string[]) => `Recorded: the factory has learned from ${ids.join(', ')}. Commit factory/memory and factory/LESSONS.md so the lessons are shared.`;
  const refused = (args: string[], message: string) => {
    const before = savedState(r);
    const out = r.job('learned', ...args);
    assert.deepEqual([out.code, out.out.trim()], [1, message], args.join(' '));
    assert.equal(savedState(r), before, `${args.join(' ')} changes no file`);
  };
  try {
    const [a, b] = pendingJobs(r, 2);
    assert.ok(a !== undefined && b !== undefined);
    refused([], usage);
    refused([a, '--pending'], usage);
    refused(['--pending=yes'], usage);
    assert.deepEqual(r.job('learned', a, a), { code: 0, out: `${recorded([a])}\n` });
    assert.equal(r.job('learned', b).code, 0);
    refused([a, b], `ERROR: Job ${a} has nothing waiting to be learned (learn=done).\nJob ${b} has nothing waiting to be learned (learn=done).`);
    refused(['no-such-job', a], 'ERROR: No job matches "no-such-job". Run: node factory/bin/job.mjs list');
    const [c, d] = pendingJobs(r, 2, 3);
    assert.ok(c !== undefined && d !== undefined);
    assert.deepEqual(r.job('learned', '--pending'), { code: 0, out: `${recorded([c, d])}\n` });
    assert.deepEqual([c, d].map((id) => r.state(present(id)).learn), ['done', 'done']);
    refused(['--pending'], 'ERROR: Nothing waiting to be learned.');
  } finally { r.cleanup(); }
});

test('learn in batches: learned reports an unreadable job list before anything else (#268 AC12 row 0)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  try {
    const [a, broken] = pendingJobs(r, 2);
    assert.ok(a !== undefined && broken !== undefined);
    writeFileSync(join(r.root, 'factory', 'jobs', present(broken), 'job.json'), '{');
    const before = readFileSync(join(r.root, 'factory', 'jobs', present(a), 'job.json'), 'utf8');
    for (const args of [[], ['--pending'], [a]]) {
      const out = r.job('learned', ...args);
      assert.equal(out.code, 1, args.join(' '));
      assert.ok(out.out.startsWith('ERROR: ') && !out.out.includes('Usage:') && !out.out.includes('No job matches'), out.out);
    }
    assert.equal(readFileSync(join(r.root, 'factory', 'jobs', present(a), 'job.json'), 'utf8'), before);
  } finally { r.cleanup(); }
});

test('learn in batches: lesson tickets are filed and edited once per batch, by learned (#268 AC13)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  const h = makeHost(r);
  const calls = (name: string) => [...h.log().matchAll(new RegExp(`${name} [^\\n]*`, 'g'))].map((m) => m[0]);
  const deferral = (id: string) => `Ticket filing for lesson(s) waits for learned (job ${id} is waiting to be learned).`;
  try {
    const [a, b] = pendingJobs(r, 2);
    assert.ok(a !== undefined && b !== undefined);
    assert.equal(r.job('lesson', 'add', '--job', a, '--agents', 'builder', '--text', FORMAT_LESSON).code, 0);
    assert.equal(r.job('lesson', 'seen', 'L1', '--job', a).code, 0);
    const third = r.job('lesson', 'seen', 'L1', '--job', b);
    assert.ok(third.out.trimEnd().endsWith(deferral(b)), third.out);
    assert.deepEqual([calls('issue create'), calls('issue list')], [[], []]);

    const learned = r.job('learned', '--pending');
    assert.equal(learned.code, 0, learned.out);
    assert.ok(learned.out.includes(`Recorded: the factory has learned from ${a}, ${b}. `) && learned.out.trimEnd().endsWith('Filed ticket #101 for lesson L1.'), learned.out);
    assert.equal(calls('issue create').length, 1);

    const [c] = pendingJobs(r, 1, 3);
    assert.ok(c !== undefined);
    const drafted = r.job('lesson', 'seen', 'L1', '--job', c, '--kind', 'spec-done', '--draft', 'Refuse a spec that adds a second date formatter.');
    assert.ok(drafted.out.includes(deferral(c)), drafted.out);
    assert.equal(calls('issue edit').length, 0);
    assert.equal(r.job('learned', c).code, 0);
    assert.equal(calls('issue edit 101').length, 1);
    assert.equal(calls('issue create').length, 1);

    // A plain sighting defers nothing, yet learned still re-writes the ticket; before batches it edited nothing.
    const [d] = pendingJobs(r, 1, 4);
    assert.ok(d !== undefined);
    const sighted = r.job('lesson', 'seen', 'L1', '--job', d);
    assert.equal(sighted.out.trim(), WAITS('L1', 5, 'spec-done'));
    assert.equal(r.job('learned', d).code, 0);
    assert.equal(calls('issue edit 101').length, 2);

    // Control: without --job, filing is not deferred at retroBatch 10.
    r.job('lesson', 'add', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L2');
    assert.ok(r.job('lesson', 'seen', 'L2').out.includes('Filed ticket #102 for lesson L2.'));
    assert.equal(calls('issue create').length, 2);

    // Control: --job naming a job that is no longer pending files at once.
    r.job('lesson', 'add', '--text', 'Every gh call passes its arguments as an array, never one string.');
    r.job('lesson', 'seen', 'L3');
    const done = r.job('lesson', 'seen', 'L3', '--job', a);
    assert.ok(done.out.includes('Filed ticket #103 for lesson L3.') && !done.out.includes('waits for learned'), done.out);
  } finally { r.cleanup(); }
});

test('learn in batches: tickets wait for learned at retroBatch 1 too (#268 AC14)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  const creates = () => [...h.log().matchAll(/issue create [^\n]*/g)].length;
  try {
    const [a] = pendingJobs(r, 1);
    assert.ok(a !== undefined);
    r.job('lesson', 'add', '--job', a, '--text', FORMAT_LESSON);
    r.job('lesson', 'seen', 'L1', '--job', a);
    r.job('lesson', 'seen', 'L1', '--job', a);
    // The rejected size rule ("never defer at retroBatch 1") would have filed on this third sighting.
    assert.equal(creates(), 0);
    assert.ok(r.job('learned', a).out.includes('Filed ticket #101 for lesson L1.'));
    assert.equal(creates(), 1);
  } finally { r.cleanup(); }
});

test('learn in batches: with GitHub off a deferred sighting prints what it printed before (#268 AC15)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  try {
    const [a] = pendingJobs(r, 1);
    assert.ok(a !== undefined);
    r.job('lesson', 'add', '--job', a, '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L1', '--job', a);
    r.job('lesson', 'seen', 'L2');
    const deferred = r.job('lesson', 'seen', 'L1', '--job', a);
    assert.equal(deferred.out, `${WAITS('L1', 3, 'gate-check')}\n`);
    assert.equal(deferred.out.replaceAll('L1', 'L2'), r.job('lesson', 'seen', 'L2').out);
  } finally { r.cleanup(); }
});

test('learn in batches: learned never fails once the jobs are saved (#268 AC16)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  try {
    const ids = pendingJobs(r, 2);
    mkdirSync(join(r.root, 'factory', 'memory'), { recursive: true });
    writeFileSync(join(r.root, 'factory', 'memory', 'lessons.json'), '{');
    const out = r.job('learned', '--pending');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /^Could not read factory\/memory\/lessons\.json, so no lesson tickets were filed: .+\.$/m);
    assert.deepEqual(ids.map((id) => r.state(id).learn), ['done', 'done']);
  } finally { r.cleanup(); }

  const r2 = makeRepo({ memory: { retroBatch: 10 } });
  const h = makeHost(r2);
  try {
    r2.job('lesson', 'add', '--text', FORMAT_LESSON);
    r2.job('lesson', 'seen', 'L1');
    assert.ok(r2.job('lesson', 'seen', 'L1').out.includes('Filed ticket #101 for lesson L1.'));
    const [a] = pendingJobs(r2, 1);
    assert.ok(a !== undefined);
    r2.job('lesson', 'seen', 'L1', '--job', a);
    h.host({ edit: { code: 1 } });
    const out = r2.job('learned', a);
    assert.equal(out.code, 0, out.out);
    assert.ok(out.out.includes('Could not update ticket #101 for lesson L1: edit refused.'), out.out);
    assert.equal(r2.state(present(a)).learn, 'done');
  } finally { r2.cleanup(); }
});

// ---------------------------------------------------------------- archived lessons (#237)

const RETIRE_OLD = '2026-01-01T00:00:00.000Z';
const retireText = (n: number) => `Retire test lesson ${n}: name the file and the function a step changes.`;
const RETIRE_MEMORY = [
  { id: 'L1', text: retireText(1), agents: ['spec'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: RETIRE_OLD, updatedAt: RETIRE_OLD },
  { id: 'L2', text: retireText(2), agents: ['spec'], types: [], surfaces: [], jobs: [], seen: 1, createdAt: RETIRE_OLD, updatedAt: RETIRE_OLD },
  { id: 'L3', text: retireText(3), agents: ['spec'], types: [], surfaces: ['ui'], jobs: [], seen: 1, createdAt: RETIRE_OLD, updatedAt: RETIRE_OLD },
  { id: 'L4', text: retireText(4), agents: ['spec'], types: [], surfaces: [], jobs: [], seen: 3, createdAt: RETIRE_OLD, updatedAt: RETIRE_OLD },
];
const RECORDED = (ids: string[]) => `Recorded: the factory has learned from ${ids.join(', ')}. Commit factory/memory and factory/LESSONS.md so the lessons are shared.`;
const ARCHIVED = (ids: string[], after: number) => `Archived ${ids.length} lesson(s) no job sighted in the last ${after} finished jobs they apply to: ${ids.join(', ')}. They stay in factory/memory/lessons.json and leave the briefs of jobs planned from now on; a sighting or lesson unarchive <id> brings one back.`;
const UNARCHIVED = (id: string) => `Lesson ${id} was archived; this sighting brings it back into briefs of jobs planned from now on.`;
const writeMemory = (r: Repo, lessons: unknown) => {
  mkdirSync(join(r.root, 'factory', 'memory'), { recursive: true });
  writeFileSync(join(r.root, 'factory', 'memory', 'lessons.json'), JSON.stringify(lessons));
};
const storedLessons = (r: Repo): Rec[] => {
  const lessons = list(JSON.parse(readFileSync(join(r.root, 'factory', 'memory', 'lessons.json'), 'utf8')));
  assert.ok(lessons.every(isPlain), 'every stored lesson is an object');
  return lessons;
};
const lessonsMd = (r: Repo) => readFileSync(join(r.root, 'factory', 'LESSONS.md'), 'utf8');
const archivedIds = (r: Repo) => storedLessons(r).filter((l) => typeof l.archivedAt === 'string' && !Number.isNaN(Date.parse(l.archivedAt))).map((l) => l.id);

test('archive: learned archives a lesson no counted job sighted, and a sighting brings it back (#237 AC14, AC16, AC18)', () => {
  const r = makeRepo({ memory: { retroBatch: 10, retireAfterJobs: 2 } });
  try {
    writeMemory(r, RETIRE_MEMORY); // step 1
    const [a, b] = pendingJobs(r, 2); // step 2
    assert.ok(a !== undefined && b !== undefined);
    assert.equal(r.job('lesson', 'seen', 'L2', '--job', a).code, 0); // step 3
    const first = r.job('learned', a, b); // step 4
    assert.deepEqual(first, { code: 0, out: `${RECORDED([a, b])}\n${ARCHIVED(['L1'], 2)}\n` });
    assert.deepEqual(archivedIds(r), ['L1']);
    const md = lessonsMd(r);
    assert.ok(md.includes('## Archived'), md);
    const archivedSection = md.slice(md.indexOf('## Archived'));
    assert.ok(archivedSection.includes('[L1]') && !/\[L[234]\]/.test(archivedSection), archivedSection);
    const day = new Date(Date.parse(str(present(storedLessons(r)[0]).archivedAt))).toISOString().slice(0, 10);
    const list = r.job('lesson', 'list'); // step 5
    assert.equal(list.code, 0);
    assert.ok(list.out.endsWith(`Archived (left out of new briefs):\nL1  seen=1  [spec]  archived ${day}\n     ${retireText(1)}\n`), list.out);
    assert.ok(list.out.startsWith('L2  seen=2  [spec]\n'), list.out);
    const seen = r.job('lesson', 'seen', 'L1'); // step 6
    assert.deepEqual(seen, { code: 0, out: `Lesson L1 has now gone wrong 2 times.\n${UNARCHIVED('L1')}\n` });
    assert.ok(!lessonsMd(r).includes('## Archived'));
    assert.deepEqual(archivedIds(r), []);
    const [c, d] = pendingJobs(r, 2, 3); // step 7
    assert.ok(c !== undefined && d !== undefined);
    const second = r.job('learned', c, d); // step 8
    assert.deepEqual(second, { code: 0, out: `${RECORDED([c, d])}\n${ARCHIVED(['L1', 'L2'], 2)}\n` });
    assert.deepEqual(archivedIds(r), ['L1', 'L2']);
  } finally { r.cleanup(); }
});

test('archive: a failed save of the archive keeps learned at exit 0 and names no path (#237 AC15)', () => {
  const r = makeRepo({ memory: { retroBatch: 10, retireAfterJobs: 1 } });
  try {
    writeMemory(r, RETIRE_MEMORY.slice(0, 1));
    const [a] = pendingJobs(r, 1);
    assert.ok(a !== undefined);
    const md = join(r.root, 'factory', 'LESSONS.md');
    rmSync(md, { force: true });
    mkdirSync(md);
    const out = r.job('learned', a);
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /^Could not save factory\/memory\/lessons\.json and factory\/LESSONS\.md after archiving L1: E[A-Z]+\. Run node factory\/bin\/job\.mjs lesson list to see what was saved; the next learned archives any that were not\.$/m);
    assert.ok(!out.out.includes('Archived 1 lesson'), out.out);
    assert.ok(!out.out.includes(r.root), out.out);
    assert.equal(r.state(present(a)).learn, 'done');
  } finally { r.cleanup(); }
});

test('archive: a duplicate lesson add brings an archived lesson back (#237 AC16)', () => {
  const r = makeRepo();
  try {
    writeMemory(r, [{ ...RETIRE_MEMORY[0], archivedAt: RETIRE_OLD }]);
    const out = r.job('lesson', 'add', '--text', retireText(1));
    assert.deepEqual(out, { code: 0, out: `That lesson already exists as L1; counted it as happening again.\n${UNARCHIVED('L1')}\n` });
    assert.deepEqual(archivedIds(r), []);
    assert.equal(r.job('lesson', 'seen', 'L1').out, 'Lesson L1 has now gone wrong 3 times. Advice is not working: it now waits for a check (spec-done), and the spec check must answer it on every job whose brief carries it.\n');
  } finally { r.cleanup(); }
});

test('archive: lesson unarchive brings a lesson back by hand, and refuses in order (#237 AC17, AC18, AC19)', () => {
  const r = makeRepo();
  try {
    writeMemory(r, [{ ...RETIRE_MEMORY[0], archivedAt: RETIRE_OLD }, RETIRE_MEMORY[1]]);
    assert.equal(r.job('lesson', 'list').out, `L2  seen=1  [spec]\n     ${retireText(2)}\nArchived (left out of new briefs):\nL1  seen=1  [spec]  archived 2026-01-01\n     ${retireText(1)}\n`);
    const [jobId] = pendingJobs(r, 1);
    assert.ok(jobId !== undefined);
    writeFileSync(join(r.root, 'factory', 'LESSONS.md'), 'before');
    const before = memoryFiles(r);
    const refusals = [
      [['unarchive'], 'ERROR: Usage: lesson add'],
      [['unarchive', 'L1', '--job', jobId], 'ERROR: lesson unarchive does not take --job: bringing a lesson back is not a sighting (use lesson seen).'],
      [['unarchive', 'L1', '--job'], 'ERROR: lesson unarchive does not take --job: bringing a lesson back is not a sighting (use lesson seen).'],
      [['unarchive', 'L99'], 'ERROR: No lesson L99'],
      [['unarchive', 'L2'], 'ERROR: Lesson L2 is not archived.'],
    ] satisfies [unknown[], string][];
    for (const [args, message] of refusals) {
      const out = r.job('lesson', ...args);
      assert.equal(out.code, 1, `${args.join(' ')}: ${out.out}`);
      assert.ok(out.out.startsWith(message), `${args.join(' ')}: ${out.out}`);
      assert.deepEqual(memoryFiles(r), before, `${args.join(' ')} leaves the lesson files alone`);
    }
    assert.deepEqual(r.job('lesson', 'unarchive', 'L1', '--text', 'ignored'), { code: 0, out: 'Lesson L1 is back in briefs of jobs planned from now on.\n' });
    const [l1] = storedLessons(r);
    assert.ok(l1);
    assert.deepEqual([Object.hasOwn(l1, 'archivedAt'), typeof l1.restoredAt, l1.seen, l1.updatedAt], [false, 'string', 1, RETIRE_OLD]);
    assert.ok(!r.job('lesson', 'list').out.includes('Archived'));
    writeMemory(r, [{ ...RETIRE_MEMORY[0], archivedAt: RETIRE_OLD }]);
    assert.ok(r.job('lesson', 'list').out.startsWith('Archived (left out of new briefs):\n'));
    const help = r.job('lesson').out;
    assert.ok(help.includes('lesson landed <id> --check "<what and where>" | --reopen   |   lesson file   |   lesson unarchive <id>'), help);
    assert.ok(r.job('help').out.includes("  lesson add|seen|edit|draft|landed|file|remove|list|unarchive  The factory's memory of its own mistakes\n"));
  } finally { r.cleanup(); }
});

test('learn in batches: one retro covers at most the larger of retroBatch and 15 jobs, oldest first (#268 AC25)', () => {
  const r = makeRepo({ memory: { retroBatch: 10 } });
  try {
    const [a] = pendingJobs(r, 1);
    assert.ok(a !== undefined);
    const copies = clonePending(r, a, 15);
    const batch = [a, ...copies.slice(0, 14)];
    const left = present(copies[14]);
    const queue = JSON.parse(r.job('queue').out);
    const { next, ...counts } = queue.learnBatch;
    assert.deepEqual(counts, { pending: 16, size: 10, cap: 15, due: true });
    // With no cap the hand-off would name all 16 jobs.
    assertBatchHandoff(next, batch);
    assert.ok(!next.includes(left));
    assert.equal(queue.toLearn.length, 16);
    assert.equal(queue.toLearn.find((e: Rec) => e.id === left).next, `${MISTAKE_DONE}\n      ${next}`);

    assert.deepEqual(r.job('learn'), { code: 0, out: `${next}\n` });

    const learned = r.job('learned', '--pending');
    assert.equal(learned.code, 0, learned.out);
    assert.ok(learned.out.startsWith(`Recorded: the factory has learned from ${batch.join(', ')}. Commit factory/memory and factory/LESSONS.md so the lessons are shared.`), learned.out);
    assert.deepEqual(batch.map((id) => r.state(present(id)).learn), batch.map(() => 'done'));
    assert.equal(r.state(present(left)).learn, 'pending');

    assert.deepEqual(JSON.parse(r.job('queue').out).learnBatch, { pending: 1, size: 10, cap: 15, due: false, next: null });
    assert.equal(r.job('next', left).out.trim(), `[${left}] stage=rejected round=${r.state(present(left)).round}\n${WAITS_FOR_BATCH(1, 10)}`);
  } finally { r.cleanup(); }
});

test('learn in batches: help lists learn and the new learned usage in the same column (#268 AC18)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const learn = present(lines.find((l) => l.startsWith('  learn ')));
    const learned = present(lines.find((l) => l.startsWith('  learned ')));
    assert.ok(learn.endsWith(' Offer the retro now over the oldest jobs waiting to be learned, at most max(memory.retroBatch, 15)'), learn);
    assert.ok(learned.startsWith('  learned <job> [<job> ...] | --pending ') && learned.endsWith(' The retro over finished jobs is done; files lesson tickets once'), learned);
    const column = present(lines.find((l) => l.startsWith('  queue '))).indexOf('What is running');
    assert.deepEqual([learn.indexOf('Offer the retro'), learned.indexOf('The retro over')], [column, column]);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- run claims (#243)

// BUILD_NOTE with two run claims, on lines 6 and 7: a script no check runs, and the gate's own check.
const CLAIM_NOTE = `${BUILD_NOTE}\nRan \`node other.js\` and it passed.\nRan \`node check.js\` and it passed.\n`;
const CLAIM_ENTRY = ['run-claim-unbacked', 'build', 1, '1 claim, line 6'];

test('run claims: a gate that ran its checks records the build note\'s unbacked claim and changes nothing else (#243 AC17)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Gate a note');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    const s = r.state(id);
    assert.equal(s.stage, 'review');
    assert.deepEqual(sloppyOf(r, id), [CLAIM_ENTRY]);
    assert.ok(!/claim/i.test(jobText(r, id, 'gate-1.md')), 'the gate file says nothing of run claims');
    assert.ok(!Object.hasOwn(present(s.lastGate), 'runClaims'));
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.build.occurrences], [{ 'run-claim-unbacked': 1 }, 1]);
  } finally { r.cleanup(); }
});

test('run claims: a gate that stopped before its checks judges nothing; every gate run that reached them judges again (#243 AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Claims twice');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    rmSync(join(r.root, 'factory', 'jobs', id, 'pr.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Checks'));
    assert.deepEqual(sloppyOf(r, id), []);

    r.commit(id, 'BROKEN', 'x\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.deepEqual(sloppyOf(r, id), [CLAIM_ENTRY], 'a failing check still shows a run');

    rmSync(join(worktreeOf(r.state(id)), 'BROKEN'));
    r.commit(id, 'b.txt', 'b\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), [CLAIM_ENTRY, CLAIM_ENTRY], 'once per gate run, not once per round');
  } finally { r.cleanup(); }
});

test('run claims: the base check records nothing new (#243 AC19)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    onMain(r, 'b.txt', 'b\n');
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    assert.match(out, /Merged \(factory\)/);
    assert.match(jobText(r, id, 'base-1.md'), /^# Base check, round 1: PASS/);
    assert.deepEqual(r.state(id).sloppyWork, []);
  } finally { r.cleanup(); }
});

test('run claims: verdict refuses a review whose run claim shows no run, and accepts it once the claim shows one (#243 AC20, lesson L117)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Review claims');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const checked = '## What I checked\nRan `node other.js` and it passed.\n';
    r.jobFile(id, 'review-1-code.md', `# Review, round 1: FAIL\n\n${checked}`);
    assert.equal(r.job('verdict', id, 'code', 'pass').code, 1);
    const refused = ['review-refused', 'review', 1, 'code: verdict-contradicts-heading'];
    assert.deepEqual(sloppyOf(r, id), [refused], 'a refused file is not judged');

    r.jobFile(id, 'review-1-code.md', `# Review, round 1: PASS\n\n${checked}The gate ran \`node check.js\` and it passed.\n`);
    let out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 1, 'an unbacked run claim refuses the review');
    assert.match(out.out, /line 4 claims a command ran: give the count, the exit code or a printed line/);
    const claim = ['review-run-claim-unbacked', 'review', 1, 'code: 1 claim, line 4'];
    assert.deepEqual(sloppyOf(r, id), [refused, claim]);

    r.jobFile(id, 'review-1-code.md', `# Review, round 1: PASS\n\n## What I checked\nRan \`node other.js\`: exit code 0.\nThe gate ran \`node check.js\` and it passed.\n`);
    out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 0);
    assert.match(out.out, /Recorded code: pass\. Waiting on: qa\./);

    out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 0);
    assert.deepEqual(sloppyOf(r, id), [refused, claim], 'a repeated verdict judges nothing');

    r.jobFile(id, 'review-1-qa.md', '# Review, round 1: PASS\n\n## What I checked\nThe gate record shows `node check.js` passed with exit code 0. I never ran the suite again.\n');
    assert.equal(r.job('verdict', id, 'qa', 'pass').code, 0);
    assert.deepEqual(sloppyOf(r, id), [refused, claim]);
    assert.equal(r.state(id).stage, 'approve');
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.review.occurrences], [{ 'review-refused': 1, 'review-run-claim-unbacked': 1 }, 2]);
  } finally { r.cleanup(); }
});

test('run claims: a gate with no checks configured judges every claim against none (#243 AC23)', () => {
  const r = makeRepo({ checks: [] });
  try {
    const id = toBuild(r, 'No checks');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CLAIM_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    assert.equal(present(r.state(id).lastGate).none, true);
    assert.deepEqual(sloppyOf(r, id), [['run-claim-unbacked', 'build', 1, '2 claims, lines 6, 7']]);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- citations (#244)

// Line 5 lists a file the branch never touched, and line 8 quotes a name README.md does not hold.
const CITE_NOTE = ['# Build, round 1', '', '## What changed', '- `./a.txt`: the new file, written like `src/model.js`.', '- `src/gone.js`: removed.', '',
  '## Acceptance criteria', '- AC1: met. Proven by `./a.txt` ("v1") and `./README.md` ("demo", "absent name").', ''].join(String.fromCharCode(10));
const CITE_ENTRY = ['citation-contradicted', 'build', 1, '2 citations, lines 5, 8'];

test('citations: a gate that ran its checks records the build note\'s contradicted citations and changes nothing else (#244 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Gate cited files');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    const s = r.state(id);
    assert.equal(s.stage, 'review');
    assert.deepEqual(sloppyOf(r, id), [CITE_ENTRY]);
    assert.ok(!/citation/i.test(jobText(r, id, 'gate-1.md')), 'the gate file says nothing of citations');
    assert.ok(!Object.hasOwn(present(s.lastGate), 'citations'));
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.build.occurrences], [{ 'citation-contradicted': 1 }, 1]);
  } finally { r.cleanup(); }
});

test('citations: a gate that stopped before its checks judges nothing; every gate run that reached them judges again (#244 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Citations twice');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    rmSync(join(r.root, 'factory', 'jobs', id, 'pr.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Checks'));
    assert.deepEqual(sloppyOf(r, id), []);

    r.commit(id, 'BROKEN', 'x\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.deepEqual(sloppyOf(r, id), [CITE_ENTRY], 'a failing gate that reached its checks still judges');

    rmSync(join(worktreeOf(r.state(id)), 'BROKEN'));
    r.commit(id, 'b.txt', 'b\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    const out = r.job('gate', id);
    assert.equal(out.code, 0);
    assert.match(out.out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), [CITE_ENTRY, CITE_ENTRY], 'once per gate run, not once per round');
  } finally { r.cleanup(); }
});

test('citations: the base check records nothing new (#244 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    r.jobFile(id, 'build-1.md', CITE_NOTE);
    onMain(r, 'b.txt', 'b\n');
    const out = r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out;
    assert.match(out, /Merged \(factory\)/);
    assert.match(jobText(r, id, 'base-1.md'), /^# Base check, round 1: PASS/);
    assert.deepEqual(r.state(id).sloppyWork, []);
  } finally { r.cleanup(); }
});

test('citations: verdict judges a reviewer\'s first accepted review in a round against the gated commit, and only counts (#244 AC16)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Review citations');
    specDone(r, id);
    r.commit(id, 'a.txt', 'v1\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const reviewText = (heading: string) => [`# Review, round 1: ${heading}`, '', '## Findings', '### [major] Reads past the config',
      '- **Where:** factory/factory.config.json:9, src/missing.js:3 and `factory/factory.config.json:1`', '- **Repeats:** no', '',
      '## What I checked', 'The diff and `src/elsewhere.js`.', ''].join('\n');
    r.jobFile(id, 'review-1-code.md', reviewText('FAIL'));
    assert.equal(r.job('verdict', id, 'code', 'pass').code, 1);
    const refused = ['review-refused', 'review', 1, 'code: verdict-contradicts-heading'];
    assert.deepEqual(sloppyOf(r, id), [refused], 'a refused file is not judged');

    r.jobFile(id, 'review-1-code.md', reviewText('PASS'));
    let out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 0);
    assert.match(out.out, /Recorded code: pass\. Waiting on: qa\./);
    const cited = ['review-citation-contradicted', 'review', 1, 'code: 2 citations, lines 5, 5'];
    assert.deepEqual(sloppyOf(r, id), [refused, cited]);

    out = r.job('verdict', id, 'code', 'pass');
    assert.equal(out.code, 0);
    assert.deepEqual(sloppyOf(r, id), [refused, cited], 'a repeated verdict judges nothing');

    editJob(r, id, (s) => { present(s.lastGate).head = '0'.repeat(40); });
    r.jobFile(id, 'review-1-qa.md', reviewText('PASS'));
    assert.equal(r.job('verdict', id, 'qa', 'pass').code, 0);
    assert.deepEqual(sloppyOf(r, id), [refused, cited], 'a tree git cannot read judges nothing');
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'approval']);
    assert.ok(present(r.state(id).blockedReason).includes('Could not list the files this job changed'), present(r.state(id).blockedReason));
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.review.occurrences], [{ 'review-refused': 1, 'review-citation-contradicted': 1 }, 2]);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- a rework that touched no cited file (#245)

const SCOPE_REVIEW = (where: string) => ['# Review, round 1: FAIL', '', '## Findings', '### [major] The first line is wrong', `- **Where:** ${where}`,
  '- **Repeats:** no', '', '## What I checked', 'The diff.', ''].join(String.fromCharCode(10));
const UNTOUCHED = ['rework-untouched', 'build', 2, 'code'];

// Round 1 commits a.txt and passes its gate; code fails citing `where`, qa passes, and the job is back in build for round 2.
function failedCiting(r: Repo, title: string, where: string) {
  const id = toBuild(r, title);
  specDone(r, id);
  r.commit(id, 'a.txt', 'v1\n');
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  assert.deepEqual(sloppyOf(r, id), [], 'round 1 is a first review');
  r.jobFile(id, 'review-1-code.md', SCOPE_REVIEW(where));
  assert.equal(r.job('verdict', id, 'code', 'fail').code, 0);
  r.jobFile(id, 'review-1-qa.md', review('pass', 'ok'));
  assert.match(r.job('verdict', id, 'qa', 'pass').out, /Review failed \(code\)/);
  assert.deepEqual(sloppyOf(r, id), [], 'the round 1 reviews record nothing');
  return id;
}

test('rework scope: a rework that touches no cited file is counted once at its gate (#245 AC9)', () => {
  const r = makeRepo();
  try {
    const id = failedCiting(r, 'Rework once', '`./a.txt:1`');
    r.commit(id, 'b.txt', 'b\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), [UNTOUCHED]);
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.build.occurrences], [{ 'rework-untouched': 1 }, 1]);
    assert.doesNotMatch(jobText(r, id, 'gate-2.md'), /untouched|rework-scope/i);
    assert.deepEqual(Object.keys(present(present(r.state(id).verdicts['1']).code)).sort(), ['at', 'commit', 'repeated', 'summary', 'verdict']);

    editJob(r, id, (s) => { s.stage = 'build'; });
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), [UNTOUCHED], 'at most one per round');
  } finally { r.cleanup(); }
});

test('rework scope: a base merge never counts as touching a cited file (#245 AC10)', () => {
  const r = makeRepo();
  try {
    const NL = String.fromCharCode(10);
    const id = failedCiting(r, 'Rework scope, base moved', '`./README.md:1`');
    onMain(r, 'README.md', '# demo' + NL + 'more' + NL);
    r.commit(id, 'b.txt', 'b\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const s = r.state(id);
    assert.ok(present(s.lastGate).merged, 'the gate merged the moved base');
    assert.deepEqual(sloppyOf(r, id), [UNTOUCHED]);
    const failed = present(present(s.verdicts['1']).code).commit;
    assert.deepEqual(r.g('diff', '--name-only', present(failed), present(s.lastGate).head).trim().split(NL), ['README.md', 'b.txt'],
      'a two-dot diff would count the base change as touching the cited file');
  } finally { r.cleanup(); }
});

test('rework scope: a renamed cited file counts as touched (#245 AC11)', () => {
  const r = makeRepo();
  try {
    const NL = String.fromCharCode(10);
    const id = failedCiting(r, 'Rework scope, rename', '`./a.txt:1`');
    rmSync(join(worktreeOf(r.state(id)), 'a.txt'));
    r.commit(id, 'c.txt', 'v1' + NL, 'rename a.txt to c.txt');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), []);
    const s = r.state(id);
    const range = present(present(s.verdicts['1']).code).commit + '..' + present(s.lastGate).head;
    assert.deepEqual(r.g('log', '-M', '--first-parent', '--no-merges', '--name-only', '--format=', range).trim().split(NL), ['c.txt'],
      'a rename-detecting log would lose the cited a.txt');
  } finally { r.cleanup(); }
});

test('rework scope: a missing review file records nothing (#245 AC12)', () => {
  const r = makeRepo();
  try {
    const id = failedCiting(r, 'Rework scope, no review file', '`./a.txt:1`');
    r.commit(id, 'b.txt', 'b\n');
    rmSync(join(r.root, 'factory', 'jobs', id, 'review-1-code.md'));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual(sloppyOf(r, id), []);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- a spec check item an earlier settled round closed (#247)

const RS_Q = 'Should an empty list return null or throw an error?';
const RS_CLAIMS = ['## Claims checked', 'The claim about `src/app.js` holds.', '', 'RESULT: result=ask summary="one question, one gap"', ''];
const RS_Q_LINES = ['   - Why it matters: callers handle the two differently.', '   - Options: A return null / B throw an error', '   - Recommended: A, because callers already check for null.'];
const RS_GAP = ['- **Gap:** The spec does not say what an empty list returns.', '  **Answer:** say that it returns null.', '  **Needs a human:** no'];
const RS_GRILL_1 = ['# Spec check, round 1: ASK', '', '## Verdict', 'One question for a human and one gap.', '', SECTIONS_CHECKED, '## Questions for a human',
  `1. **${RS_Q}**`, ...RS_Q_LINES, '   - Needs a human: yes, scope', '', '## Gaps the spec writer should close', ...RS_GAP, '', ...RS_CLAIMS].join('\n');
const RS_Q_ITEM_2 = [`1. **${RS_Q}**`, ...RS_Q_LINES, '   - Repeats: no', '   - Needs a human: yes, scope'].join('\n');
const RS_GRILL_2 = ['# Spec check, round 2: ASK', '', '## Verdict', 'Checked again.', '', SECTIONS_CHECKED, '## Questions for a human', RS_Q_ITEM_2, '',
  '## Gaps the spec writer should close', ...RS_GAP, '', ...RS_CLAIMS].join('\n');
const settledOf = (r: Repo, id: string) => present(r.state(id).settledSpecRounds).map(({ round, how, at }) => [round, how, typeof at]);

// Round 1 asks a human (GRILL_1), and the job waits for answers.
function rsAsked(r: Repo, title: string) {
  const id = toBuild(r, title, undefined, 'feature');
  assert.equal(r.job('spec-done', id).code, 0);
  r.jobFile(id, 'grill-1.md', RS_GRILL_1);
  assert.equal(r.job('grill', id, '--result', 'ask').code, 0);
  assert.deepEqual([r.state(id).stage, r.state(id).waitingFor, r.state(id).sloppyWork], ['needs-human', 'answers', []]);
  return id;
}

// The spec writer revises the spec and round 2's spec check runs on `text`.
function rsRound2(r: Repo, id: string, text: string, result = 'ask') {
  reviseSpec(r, id);
  assert.equal(r.job('spec-done', id).code, 0);
  r.jobFile(id, 'grill-2.md', text);
  return r.job('grill', id, '--result', result);
}

test('a new job has an empty settledSpecRounds between specSignatures and reviewSignatures (#247 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Settled rounds', undefined, 'feature');
    const keys = Object.keys(r.state(id));
    assert.deepEqual([r.state(id).settledSpecRounds, keys.indexOf('settledSpecRounds') - keys.indexOf('specSignatures'), keys.indexOf('reviewSignatures') - keys.indexOf('settledSpecRounds')], [[], 1, 2]);
    assert.deepEqual([r.state(id).specCheckRounds, keys.indexOf('specCheckRounds') - keys.indexOf('settledSpecRounds')], [[], 1], 'specCheckRounds sits directly after settledSpecRounds (E9.12 AC8)');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- Sections checked and gaps per spec round (E9.12)

// READABLE_GRILL as it was before E9.12: no "## Sections checked" table.
const NO_TABLE = READABLE_GRILL.replace(SECTIONS_CHECKED, '');
const checkRounds = (r: Repo, id: string) => present(r.state(id).specCheckRounds).map((c) => [c.round, c.result, c.questions, c.gaps, c.reopened]);

test('grill refuses a spec check file without a Sections checked table, for every result (E9.12 AC6, job A)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Sections checked', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    const before = unrecorded(dir);
    r.jobFile(id, 'grill-1.md', NO_TABLE);
    for (const result of ['clear', 'revise', 'ask']) {
      const out = r.job('grill', id, '--result', result);
      assert.deepEqual([out.code, r.state(id).stage], [1, 'grill'], result);
      assert.ok(out.out.includes('grill-1.md has no "## Sections checked" table outside a code block or HTML comment.'), out.out);
    }
    assert.deepEqual(refusals(dir), Array.from({ length: 3 }, () => ['grill-refused', 'sections checked']));
    assert.deepEqual(unrecorded(dir), before);
    assert.equal(existsSync(join(dir, 'spec-1.md')), false);
    assert.deepEqual(r.state(id).specCheckRounds, []);
    editJob(r, id, (s) => { delete s.specCheckRounds; });
    r.jobFile(id, 'grill-1.md', READABLE_GRILL);
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.deepEqual(checkRounds(r, id), [[1, 'revise', 0, 1, 0]]);
  } finally { r.cleanup(); }
});

test('grill lists the probes beyond and the Sections checked problems in one refusal, each its own check (E9.12 AC6, job B)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Both checks', undefined, 'feature');
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    assert.equal(r.job('spec-done', id).code, 0);
    const dir = join(r.root, 'factory', 'jobs', id);
    const bare = NO_TABLE.replace(/## Probes beyond the spec[\s\S]*?(?=RESULT: )/, '');
    assert.ok(bare.endsWith('The claim about `src/app.js` holds.\n\nRESULT: result=revise summary="one gap"\n'), bare);
    r.jobFile(id, 'grill-1.md', bare);
    const both = r.job('grill', id, '--result', 'revise');
    assert.equal(both.code, 1);
    const lines = both.out.split(/\r?\n/);
    const beyondAt = lines.findIndex((l) => l.includes('grill-1.md needs a "## Probes beyond the spec"'));
    const sectionsAt = lines.findIndex((l) => l.includes('grill-1.md has no "## Sections checked" table'));
    assert.ok(beyondAt >= 0 && sectionsAt > beyondAt, both.out);
    r.jobFile(id, 'grill-1.md', bare.replace('settled by the code.\n\n', `settled by the code.\n\n${SECTIONS_CHECKED}`));
    const one = r.job('grill', id, '--result', 'revise');
    assert.equal(one.code, 1);
    assert.ok(!one.out.includes('"## Sections checked"'), one.out);
    assert.deepEqual(refusals(dir), [['grill-refused', 'probes beyond, sections checked'], ['grill-refused', 'probes beyond']]);
  } finally { r.cleanup(); }
});

test('grill records every accepted spec check in specCheckRounds, which nothing clears, and stats counts them (E9.12 AC8, AC11)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Gaps per round', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', markedGrill().replace(SECTIONS_CHECKED, ''));
    assert.equal(r.job('grill', id, '--result', 'revise').code, 1);
    assert.deepEqual(r.state(id).specCheckRounds, [], 'a refused call records nothing');
    editJob(r, id, (s) => { s.specCheckRounds = null; });
    r.jobFile(id, 'grill-1.md', markedGrill());
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 2]);
    assert.deepEqual(checkRounds(r, id), [[1, 'revise', 0, 1, 0]], 'the null field is replaced');
    assert.equal(typeof present(present(r.state(id).specCheckRounds)[0]).at, 'string');
    specRound2(r, id, `${markedGrill()}${earlierTable('| G1.1 | no | |')}`);
    assert.deepEqual([r.state(id).stage, r.state(id).waitingFor], ['needs-human', 'answers'], 'the open G1.1 stalls the job');
    assert.deepEqual(checkRounds(r, id), [[1, 'revise', 0, 1, 0], [2, 'revise', 0, 1, 1]], 'a stall still records its round');
    r.job('approve-human', id);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound, r.state(id).specSignatures, present(r.state(id).specCheckRounds).length], ['spec', 3, [], 2]);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-3.md', `# Spec check, round 3: CLEAR\n\n## Verdict\nNothing left to settle.\n\n${SECTIONS_CHECKED}`);
    assert.equal(r.job('grill', id, '--result', 'clear').code, 0);
    assert.deepEqual(checkRounds(r, id), [[1, 'revise', 0, 1, 0], [2, 'revise', 0, 1, 1], [3, 'clear', 0, 0, 0]]);
    assert.deepEqual(r.state(id).specSignatures, []);
    assert.deepEqual(JSON.parse(r.job('stats').out).gapsPerSpecRound, { jobs: 1, rounds: 3, byRound: [
      { round: 1, rounds: 1, found: 1, newFound: 1, meanFound: 1, meanNewFound: 1 },
      { round: 2, rounds: 1, found: 1, newFound: 0, meanFound: 1, meanNewFound: 0 },
      { round: 3, rounds: 1, found: 0, newFound: 0, meanFound: 0, meanNewFound: 0 },
    ] });
  } finally { r.cleanup(); }
});

test('a question a human answered and the spec check raises again is counted as grill-reasked (#247 AC19)', () => {
  const r = makeRepo();
  try {
    const id = rsAsked(r, 'Answered question');
    assert.equal(r.job('feedback', id, 'Return null.').code, 0);
    const s = r.state(id);
    assert.deepEqual([settledOf(r, id), s.specSignatures, s.specRound, s.stage], [[[1, 'answered', 'string']], [], 2, 'spec']);
    const out = rsRound2(r, id, RS_GRILL_2);
    assert.equal(out.code, 0, out.out);
    assert.equal(r.state(id).stage, 'needs-human');
    assert.deepEqual(sloppyOf(r, id), [['grill-reasked', 'grill', 1, 'Q2.1 restates Q1.1']]);
    const { sloppyWork } = JSON.parse(r.job('stats').out);
    assert.deepEqual([sloppyWork.byKind, sloppyWork.byStage.grill], [{ 'grill-reasked': 1 }, { occurrences: 1, visits: 2, rate: 0.5 }]);
    const clear = rsAsked(r, 'Answered question, clear');
    assert.equal(r.job('feedback', clear, 'Return null.').code, 0);
    assert.equal(rsRound2(r, clear, RS_GRILL_2, 'clear').code, 0);
    assert.deepEqual(sloppyOf(r, clear), [], 'a clear spec check runs no detector');
  } finally { r.cleanup(); }
});

test('a gap the factory accepted and the spec check raises again is counted though its Earlier gaps row says yes (#247 AC20)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Accepted gap', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', RS_GRILL_1.replace('Needs a human: yes, scope', 'Needs a human: no'));
    assert.equal(r.job('grill', id, '--result', 'ask').code, 0);
    let s = r.state(id);
    assert.deepEqual([settledOf(r, id), present(s.specSignatures).length, s.stage, s.specRound], [[[1, 'accepted', 'string']], 1, 'spec', 2]);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    const round2 = RS_GRILL_2.replace('round 2: ASK', 'round 2: REVISE').replace(RS_Q_ITEM_2, 'None.')
      .replace('what an empty list returns.', 'what an empty list returns to the caller.')
      .replace('**Needs a human:** no', '**Needs a human:** yes, scope')
      .replace('RESULT: result=ask summary="one question, one gap"', 'RESULT: result=revise summary="one gap"');
    r.jobFile(id, 'grill-2.md', withEarlier(r, id, round2));
    assert.match(jobText(r, id, 'grill-2.md'), /\| Q1\.1 \| yes \|[\s\S]*\| G1\.1 \| yes \|/);
    const out = r.job('grill', id, '--result', 'revise');
    assert.equal(out.code, 0, out.out);
    s = r.state(id);
    assert.equal(s.stage, 'needs-human');
    assert.deepEqual(sloppyOf(r, id), [['grill-reasked', 'grill', 1, 'G2.1 restates G1.1']], 'no spec-loop entry, and the yes row does not hide it');
  } finally { r.cleanup(); }
});

test('approve-human settles every item of its round; feedback that does not resume the spec round settles nothing (#247 AC21)', () => {
  const r = makeRepo();
  try {
    const approved = rsAsked(r, 'Approved answers');
    assert.equal(r.job('approve-human', approved).code, 0);
    assert.deepEqual([settledOf(r, approved), r.state(approved).specSignatures], [[[1, 'accepted', 'string']], []]);

    const inSpec = toBuild(r, 'Feedback in spec', undefined, 'feature');
    assert.equal(r.job('feedback', inSpec, 'note').code, 0);
    assert.deepEqual(r.state(inSpec).settledSpecRounds, []);

    const blocked = toBuild(r, 'Blocked in spec', undefined, 'feature');
    assert.equal(r.job('block', blocked, '--reason', 'stuck').code, 0);
    assert.equal(r.job('feedback', blocked, 'go on').code, 0);
    assert.deepEqual(r.state(blocked).settledSpecRounds, []);

    const toDesign = rsAsked(r, 'Back to design');
    assert.equal(r.job('feedback', toDesign, 'rethink it', '--to', 'design').code, 0);
    assert.deepEqual([r.state(toDesign).settledSpecRounds, r.state(toDesign).specRound], [[], 1]);

    // Blocked during the spec check, not waiting for answers: the spec round moves on, but nothing was answered.
    const grillBlocked = toBuild(r, 'Blocked in grill', undefined, 'feature');
    assert.equal(r.job('spec-done', grillBlocked).code, 0);
    r.jobFile(grillBlocked, 'grill-1.md', RS_GRILL_1);
    assert.equal(r.job('block', grillBlocked, '--reason', 'stuck').code, 0);
    assert.equal(r.job('feedback', grillBlocked, 'go on').code, 0);
    assert.deepEqual([r.state(grillBlocked).settledSpecRounds, r.state(grillBlocked).specRound], [[], 2]);

    const noFile = rsAsked(r, 'Grill file gone');
    rmSync(join(r.root, 'factory', 'jobs', noFile, 'grill-1.md'));
    assert.equal(r.job('feedback', noFile, 'Return null.').code, 0);
    assert.deepEqual([r.state(noFile).settledSpecRounds, r.state(noFile).specRound, r.state(noFile).stage], [[], 1, 'spec']);
  } finally { r.cleanup(); }
});

test('a settled round whose grill file cannot be read is skipped (#247 AC22)', () => {
  const r = makeRepo();
  try {
    const id = rsAsked(r, 'Unreadable round');
    assert.equal(r.job('feedback', id, 'Return null.').code, 0);
    const grill1 = join(r.root, 'factory', 'jobs', id, 'grill-1.md');
    rmSync(grill1);
    mkdirSync(grill1);
    const out = rsRound2(r, id, RS_GRILL_2);
    assert.equal(out.code, 0, out.out);
    assert.equal(r.state(id).stage, 'needs-human');
    assert.deepEqual(sloppyOf(r, id), []);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- repo atlas (#319)

const ATLAS_COUNTS = 'Entries: 6, read as JavaScript or TypeScript: 3, names: 1.';
/** A test repository with src/a.mjs and src/b.mjs, which imports and calls it, committed. */
function atlasRepo(config?: RepoConfig) {
  const r = makeRepo(config);
  mkdirSync(join(r.root, 'src'));
  writeFileSync(join(r.root, 'src', 'a.mjs'), lf('export function a() {}'));
  writeFileSync(join(r.root, 'src', 'b.mjs'), lf("import { a } from './a.mjs';", 'a();'));
  r.g('add', '-A');
  r.g('commit', '-q', '-m', 'atlas sources');
  return r;
}
const atlasPath = (r: Repo) => join(r.root, '.factory', 'atlas.json');
/** buildAtlas's text over the repository's tracked files, read here as the command should read them. */
function expectedAtlas(r: Repo) {
  const files = r.g('ls-files', '-z').split(String.fromCharCode(0)).filter(Boolean);
  const sources = files.filter((f) => existsSync(join(r.root, f))).map((path) => ({ path, bytes: readFileSync(join(r.root, path)) }));
  return buildAtlas({ files, sources }, DEFAULT_CONFIG).text;
}

test('atlas writes the repo atlas of the main checkout and reports its counts (#319 AC24, AC26)', () => {
  const r = atlasRepo();
  try {
    const out = r.job('atlas');
    assert.deepEqual(out, { code: 0, out: lf(`Atlas written: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Full rebuild (no atlas).') });
    const text = readFileSync(atlasPath(r), 'utf8');
    assert.equal(text, expectedAtlas(r));
    const { entries }: { entries: Rec[] } = JSON.parse(text);
    assert.deepEqual(entries.map((e) => e.path), ['.gitignore', 'README.md', 'check.js', 'factory/factory.config.json', 'src/a.mjs', 'src/b.mjs']);
    assert.deepEqual(present(entries.find((e) => e.path === 'src/a.mjs')).names, [{ name: 'a', line: 1, exported: true, callers: ['src/b.mjs'] }]);
    assert.ok(!text.includes(String.fromCharCode(13)));
    assert.equal(existsSync(join(r.root, 'factory', 'jobs')), false);
    assert.equal(r.g('status', '--porcelain'), '');
  } finally { r.cleanup(); }
});

test('atlas leaves the file alone when nothing changed (#319 AC25)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const first = readFileSync(atlasPath(r));
    const written = statSync(atlasPath(r)).mtimeMs;
    utimesSync(atlasPath(r), new Date(0), new Date(0));
    assert.deepEqual(r.job('atlas'), { code: 0, out: lf(`Atlas unchanged: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Reused: 6, rebuilt: 0, dropped: 0, callers re-read: 0.') });
    assert.deepEqual(readFileSync(atlasPath(r)), first);
    assert.equal(statSync(atlasPath(r)).mtimeMs, 0, `not rewritten (was ${written})`);
  } finally { r.cleanup(); }
});

test('atlas.maxBytes 0 turns the command off before git is asked anything (#319 AC27)', () => {
  const r = atlasRepo({ atlas: { maxBytes: 0 } });
  try {
    const off = { code: 0, out: lf('The atlas is off (atlas.maxBytes is 0): nothing was built or written.') };
    assert.deepEqual(r.job('atlas'), off);
    assert.equal(existsSync(atlasPath(r)), false);
    mkdirSync(join(r.root, '.factory'));
    writeFileSync(atlasPath(r), 'old');
    rmSync(join(r.root, '.git'), { recursive: true, force: true, maxRetries: 5 });
    r.env.GIT_CEILING_DIRECTORIES = dirname(r.root);
    assert.deepEqual(r.job('atlas'), off);
    assert.equal(readFileSync(atlasPath(r), 'utf8'), 'old');
  } finally { r.cleanup(); }
});

test('atlas skips a tracked path deleted from disk and counts it (#319 AC28)', () => {
  const r = atlasRepo();
  try {
    rmSync(join(r.root, 'src', 'b.mjs'));
    assert.deepEqual(r.job('atlas'), { code: 0, out: lf(
      'Atlas written: .factory/atlas.json. Entries: 5, read as JavaScript or TypeScript: 2, names: 1.',
      'Full rebuild (no atlas).',
      'Skipped tracked paths that are not regular files or could not be read: 1.') });
    assert.deepEqual(JSON.parse(readFileSync(atlasPath(r), 'utf8')).entries.find((e: Rec) => e.path === 'src/a.mjs').names[0].callers, []);
  } finally { r.cleanup(); }
});

test('atlas names a file the secrets scan withheld by its rules, never its text (#319 AC29)', () => {
  const r = atlasRepo();
  try {
    const ghp = 'ghp' + '_' + 'x1Y2'.repeat(9);
    const akia = 'AK' + 'IA' + 'Q7R2'.repeat(4);
    writeFileSync(join(r.root, 'src', 'k.mjs'), lf('// Token ' + ghp + ' here.', 'const ' + akia + ' = 1;', "import { add } from './m.mjs';", 'add();'));
    r.g('add', '-A');
    r.g('commit', '-q', '-m', 'withheld');
    const { code, out } = r.job('atlas');
    assert.equal(code, 0, out);
    assert.equal(out, lf('Atlas written: .factory/atlas.json. Entries: 7, read as JavaScript or TypeScript: 4, names: 1.', 'Full rebuild (no atlas).',
      'Withheld by the secrets scan: src/k.mjs (aws-access-key, github-token).'));
    const text = readFileSync(atlasPath(r), 'utf8');
    for (const secret of [ghp, akia]) {
      for (let i = 0; i + 8 <= secret.length; i++) assert.ok(!out.includes(secret.slice(i, i + 8)) && !text.includes(secret.slice(i, i + 8)), secret.slice(i, i + 8));
    }
  } finally { r.cleanup(); }
});

test('atlas leaves the old atlas when the write fails, and removes its temp file (#319 AC30)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(atlasPath(r), { recursive: true });
    const { code, out } = r.job('atlas');
    assert.equal(code, 1);
    assert.match(out, /^ERROR: Could not write \.factory\/atlas\.json \([A-Za-z0-9_]+\); the atlas on disk was not changed\.\n$/);
    assert.ok(statSync(atlasPath(r)).isDirectory());
    assert.deepEqual(readdirSync(join(r.root, '.factory')).filter((f) => f.endsWith('.tmp')), []);
  } finally { r.cleanup(); }
});

test('atlas writes nothing when git cannot list the tracked files (#319 AC31)', () => {
  const r = atlasRepo();
  try {
    rmSync(join(r.root, '.git'), { recursive: true, force: true, maxRetries: 5 });
    r.env.GIT_CEILING_DIRECTORIES = dirname(r.root);
    const { code, out } = r.job('atlas');
    assert.equal(code, 1);
    assert.ok(out.startsWith('ERROR: '), out);
    assert.equal(existsSync(atlasPath(r)), false);
  } finally { r.cleanup(); }
});

/** The AC13 edits: src/a.mjs gains a2, and a new src/c.mjs calls it; both staged, not committed. */
function atlasEdit(r: Repo) {
  writeFileSync(join(r.root, 'src', 'a.mjs'), lf('export function a() {}', 'export function a2() {}'));
  writeFileSync(join(r.root, 'src', 'c.mjs'), lf("import { a2 } from './a.mjs';", 'a2();'));
  r.g('add', '-A');
}
const atlasCallersOf = (r: Repo, name: string) => JSON.parse(readFileSync(atlasPath(r), 'utf8')).entries.find((e: Rec) => e.path === 'src/a.mjs').names.find((n: Rec) => n.name === name).callers;
/** A test repository whose .factory/atlas.json holds `text`. */
function atlasRepoWith(text: string, config?: RepoConfig) {
  const r = atlasRepo(config);
  mkdirSync(join(r.root, '.factory'));
  writeFileSync(atlasPath(r), text);
  return r;
}

test('atlas refreshes the stored atlas incrementally after a change (#321 AC13)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    atlasEdit(r);
    assert.deepEqual(r.job('atlas'), { code: 0, out: lf('Atlas written: .factory/atlas.json. Entries: 7, read as JavaScript or TypeScript: 4, names: 2.',
      'Reused: 5, rebuilt: 2, dropped: 0, callers re-read: 0.') });
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
    assert.deepEqual(atlasCallersOf(r, 'a2'), ['src/c.mjs']);
  } finally { r.cleanup(); }
});

test('atlas rebuilds an atlas file it cannot read (#321 AC14)', () => {
  const r = atlasRepoWith('not json');
  try {
    assert.deepEqual(r.job('atlas'), { code: 0, out: lf(`Atlas written: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Full rebuild (the atlas on disk could not be read).') });
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
  } finally { r.cleanup(); }
});

test('atlas --full rebuilds whole with any value, over a broken or a good file (#321 AC15)', () => {
  const r = atlasRepoWith('not json');
  try {
    assert.deepEqual(r.job('atlas', '--full'), { code: 0, out: lf(`Atlas written: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Full rebuild (--full).') });
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
    for (const args of [['--full'], ['--full=no'], ['--full', 'x']]) {
      assert.deepEqual(r.job('atlas', ...args), { code: 0, out: lf(`Atlas unchanged: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Full rebuild (--full).') }, args.join(' '));
    }
  } finally { r.cleanup(); }
});

test('create refreshes an existing atlas before its report (#321 AC18)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    atlasEdit(r);
    const { code, out } = r.job('create', '--title', 'Atlas refresh', '--no-setup');
    assert.equal(code, 0, out);
    assert.match(present(firstLine(out)), /^Created job (\S+) on branch factory\/\1\.$/);
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
    assert.deepEqual(atlasCallersOf(r, 'a2'), ['src/c.mjs']);
  } finally { r.cleanup(); }
});

test('create builds no atlas when there is none (#321 AC19)', () => {
  const r = atlasRepo();
  try {
    const { code, out } = r.job('create', '--title', 'No atlas', '--no-setup');
    assert.equal(code, 0, out);
    assert.match(present(firstLine(out)), /^Created job (\S+) on branch factory\/\1\.$/);
    assert.equal(existsSync(atlasPath(r)), false);
  } finally { r.cleanup(); }
});

test('create rebuilds an atlas file it cannot read (#321 AC20)', () => {
  const r = atlasRepoWith('not json');
  try {
    const { code, out } = r.job('create', '--title', 'Broken atlas', '--no-setup');
    assert.equal(code, 0, out);
    assert.match(present(firstLine(out)), /^Created job (\S+) on branch factory\/\1\.$/);
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
  } finally { r.cleanup(); }
});

test('a failed atlas refresh adds one sentence to create and never stops the job (#321 AC21)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(atlasPath(r), { recursive: true });
    const { code, out } = r.job('create', '--title', 'Atlas dir', '--no-setup');
    assert.equal(code, 0, out);
    const head = firstLine(out).match(/^Created job (\S+) on branch factory\/\1\. The repo atlas was not refreshed \([A-Za-z0-9_]+\); run job\.mjs atlas to see why\.$/);
    assert.ok(head, out);
    assert.equal(r.state(present(head[1])).stage, 'intake');
    assert.deepEqual(sloppyOf(r, present(head[1])), []);
    assert.ok(statSync(atlasPath(r)).isDirectory());
    assert.deepEqual(readdirSync(join(r.root, '.factory')).filter((f) => f.endsWith('.tmp')), []);
  } finally { r.cleanup(); }
});

test('create leaves the atlas alone when atlas.maxBytes is 0 (#321 AC22)', () => {
  const r = atlasRepoWith('old', { atlas: { maxBytes: 0 } });
  try {
    const { code, out } = r.job('create', '--title', 'Atlas off', '--no-setup');
    assert.equal(code, 0, out);
    assert.match(present(firstLine(out)), /^Created job (\S+) on branch factory\/\1\.$/);
    assert.equal(readFileSync(atlasPath(r), 'utf8'), 'old');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- repo atlas delivery (#322)

const jobPath = (r: Repo, id: string, name: string) => join(r.root, 'factory', 'jobs', id, name);
const linesOf = (text: string) => text.split(/\r?\n/);
/** The brief files of job `id` that carry the "## Repo atlas" section. */
const pointing = (r: Repo, id: string) => BRIEF_FILES.filter((f) => linesOf(readFileSync(jobPath(r, id, f), 'utf8')).includes('## Repo atlas'));
const noteLines = (out: string) => linesOf(out).filter((l) => l.startsWith('atlas.md not written') || l.startsWith('An earlier atlas.md'));
/** Creates a job in `r` and returns its id and create's output. */
function atlasJob(r: Repo) {
  return createJob(r, '--title', 'Atlas delivery', '--no-setup');
}
/** Runs intake on job `id` (accept), as the role-briefs test does. */
function atlasIntake(r: Repo, id: string) {
  r.jobFile(id, 'intake.md', '# Intake\n');
  return r.job('intake', id, '--decision', 'accept', '--type', 'bug', '--risk', 'low', '--surfaces', 'logic', '--reason', 'ok');
}

test('create writes atlas.md and every brief points to it (#322 AC13)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const { id, out } = atlasJob(r);
    assert.ok(lstatSync(jobPath(r, id, 'atlas.md')).isFile());
    const atlas = linesOf(readFileSync(jobPath(r, id, 'atlas.md'), 'utf8'));
    assert.ok(atlas.includes('## src/a.mjs') && atlas.includes('## src/b.mjs'));
    assert.ok(!atlas.includes('## Changed since the atlas was built'));
    assert.deepEqual(pointing(r, id), BRIEF_FILES);
    assert.equal(r.job('brief', id, '--role', 'grill').out, `${jobText(r, id, 'brief-grill.md')}\n`);
    assert.equal(firstLine(out), `Created job ${id} on branch factory/${id}.`);
    assert.deepEqual(noteLines(out), []);
  } finally { r.cleanup(); }
});

test('atlas.md is checked against the worktree, uncommitted edits included (#322 AC14)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const { id } = atlasJob(r);
    appendFileSync(join(worktreeOf(r.state(id)), 'src', 'a.mjs'), lf('export const later = 1;'));
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    const atlas = linesOf(readFileSync(jobPath(r, id, 'atlas.md'), 'utf8'));
    assert.ok(!atlas.includes('## src/a.mjs'));
    assert.ok(atlas.includes('## src/b.mjs'));
    const at = atlas.indexOf('## Changed since the atlas was built');
    assert.ok(at > 0);
    assert.deepEqual(atlas.slice(at + 4, at + 5), ['- src/a.mjs']);
  } finally { r.cleanup(); }
});

test('no atlas, or atlas.maxBytes 0, gives no atlas.md and no section (#322 AC15)', () => {
  for (const config of [undefined, { atlas: { maxBytes: 0 } }]) {
    const r = atlasRepo(config);
    try {
      if (config) {
        mkdirSync(join(r.root, '.factory'));
        writeFileSync(atlasPath(r), present(expectedAtlas(r)));
      }
      const { id, out } = atlasJob(r);
      assert.equal(existsSync(jobPath(r, id, 'atlas.md')), false);
      assert.deepEqual(pointing(r, id), []);
      assert.deepEqual(noteLines(out), []);
    } finally { r.cleanup(); }
  }
});

test('deleting the atlas removes atlas.md and the section on the next command (#322 AC16)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const { id } = atlasJob(r);
    rmSync(atlasPath(r));
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    assert.equal(existsSync(jobPath(r, id, 'atlas.md')), false);
    assert.deepEqual(pointing(r, id), []);
    assert.deepEqual(noteLines(intake.out), []);
  } finally { r.cleanup(); }
});

test('an unreadable atlas gives one line and no atlas.md, and the job goes on (#322 AC17)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(atlasPath(r), { recursive: true });
    const { code, out } = r.job('create', '--title', 'Atlas dir', '--no-setup');
    assert.equal(code, 0, out);
    const head = firstLine(out).match(/^Created job (\S+) on branch factory\/\1\. The repo atlas was not refreshed \([A-Za-z0-9_]+\); run job\.mjs atlas to see why\.$/);
    assert.ok(head, out);
    const id = head[1];
    assert.equal(linesOf(out)[1], 'atlas.md not written: .factory/atlas.json could not be read. Run job.mjs atlas --full to rebuild it.');
    assert.equal(existsSync(jobPath(r, present(id), 'atlas.md')), false);
    assert.deepEqual(pointing(r, present(id)), []);
    assert.equal(r.state(present(id)).stage, 'intake');
  } finally { r.cleanup(); }
});

test('a missing worktree gives one line, removes atlas.md, and the command still succeeds (#322 AC18)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const { id } = atlasJob(r);
    rmSync(worktreeOf(r.state(id)), { recursive: true, force: true });
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    assert.ok(linesOf(intake.out).includes('atlas.md not written: the atlas could not be checked against the worktree.'), intake.out);
    assert.equal(existsSync(jobPath(r, id, 'atlas.md')), false);
    assert.deepEqual(pointing(r, id), []);
    assert.notEqual(r.state(id).stage, 'intake');
  } finally { r.cleanup(); }
});

test('an atlas.md that is a directory is reported, never pointed to (#322 AC19)', () => {
  for (const built of [true, false]) {
    const r = atlasRepo();
    try {
      const { id } = atlasJob(r);
      mkdirSync(jobPath(r, id, 'atlas.md'));
      if (built) assert.equal(r.job('atlas').code, 0);
      const intake = atlasIntake(r, id);
      assert.equal(intake.code, 0, intake.out);
      const pattern = built
        ? /^atlas\.md not written: it could not be written \([A-Z]+\)\. An earlier atlas\.md could not be removed \([A-Z]+\)\.$/
        : /^An earlier atlas\.md could not be removed \([A-Z]+\)\.$/;
      const notes = noteLines(intake.out);
      assert.equal(notes.length, 1, intake.out);
      assert.match(present(notes[0]), pattern);
      assert.deepEqual(pointing(r, id), []);
    } finally { r.cleanup(); }
  }
});

test('help lists atlas directly after brief (#319 AC32)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const brief = lines.findIndex((l) => l.startsWith('  brief <job> [--role <role>]'));
    assert.equal(lines[brief + 1], '  atlas [--full]'.padEnd(42) + 'Refresh the repo atlas of the main checkout in .factory/atlas.json; --full rebuilds it whole');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- research notes (#320)

const notesDir = (r: Repo) => join(r.root, 'factory', 'memory');
const notesPath = (r: Repo) => join(notesDir(r), 'notes.json');
const lockPath = (r: Repo) => join(notesDir(r), 'notes.json.lock');
const storedNotes = (r: Repo) => JSON.parse(readFileSync(notesPath(r), 'utf8')).notes;
/** The first 10 characters of verifiedAt plus `days` days, as the command prints it. */
const freshUntil = (verifiedAt: string, days = 90) => new Date(Date.parse(verifiedAt) + days * 86_400_000).toISOString().slice(0, 10);
const NOTE_ADD = ['note', 'add', '--topic', 'node/fetch/keepalive', '--fact', 'fetch keeps connections alive by default since Node 19.', '--source', 'https://nodejs.org/api/globals.html#fetch'];
const NOTE_RULE = "Notes stay fresh for 90 days after they were last verified (notes.freshDays); a note's own freshDays overrides it.";
const NOTE_LOCKED = lf("ERROR: Another note command is writing factory/memory/notes.json; run this one again.");
const NOTE_TWO = lf(
  '{', '  "version": 1,', '  "notes": [',
  '    {', '      "id": "N1",', '      "topic": "tool/x",', '      "fact": "The first fact about tool x, recorded long ago.",', '      "source": "docs/x.md",',
  '      "recordedAt": "2000-01-01T00:00:00.000Z",', '      "verifiedAt": "2000-01-01T00:00:00.000Z",', '      "freshDays": null,', '      "job": null', '    },',
  '    {', '      "id": "N2",', '      "topic": "tool/x",', '      "fact": "The second fact about tool x, recorded a day later.",', '      "source": "docs/x.md",',
  '      "recordedAt": "2000-01-02T00:00:00.000Z",', '      "verifiedAt": "2000-01-02T00:00:00.000Z",', '      "freshDays": null,', '      "job": null', '    }',
  '  ]', '}',
);
const writeNotes = (r: Repo, text: string) => { mkdirSync(notesDir(r), { recursive: true }); writeFileSync(notesPath(r), text); };

test('note add, list and show keep a research note in factory/memory/notes.json (#320 AC23)', () => {
  const r = makeRepo();
  try {
    assert.deepEqual(r.job('note', 'list'), { code: 0, out: lf('No research notes yet.') });
    assert.equal(existsSync(notesPath(r)), false);
    const added = r.job(...NOTE_ADD);
    const [note] = storedNotes(r);
    const until = freshUntil(note.verifiedAt);
    assert.deepEqual(added, { code: 0, out: lf(`Added note N1 (fresh until ${until}).`) });
    assert.equal(readFileSync(notesPath(r), 'utf8'), lf(JSON.stringify({ version: 1, notes: storedNotes(r) }, null, 2)));
    assert.equal(storedNotes(r).length, 1);
    assert.equal(note.recordedAt, note.verifiedAt);
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
    assert.deepEqual(r.job('note', 'list'), { code: 0, out: lf(NOTE_RULE, `N1  fresh until ${until}  node/fetch/keepalive  fetch keeps connections alive by default since Node 19.`) });
    for (const ref of ['N1', 'node/fetch/keepalive']) {
      const shown = r.job('note', 'show', ref);
      assert.equal(shown.code, 0);
      const lines = shown.out.split(/\r?\n/);
      assert.equal(lines[0], `N1  fresh until ${until}`);
      assert.equal(lines[2], 'fact: fetch keeps connections alive by default since Node 19.');
      assert.equal(lines[7], 'job: none');
      assert.equal(lines.length, 9);
    }
    assert.deepEqual(r.job('note', 'show', 'nothing/here'), { code: 1, out: lf('ERROR: No research note matches "nothing/here". Run: node factory/bin/job.mjs note list') });
  } finally { r.cleanup(); }
});

test('note add refuses a second fresh note, a secret and an oversized fact without touching the store (#320 AC24)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job(...NOTE_ADD).code, 0);
    const before = readFileSync(notesPath(r));
    const until = freshUntil(storedNotes(r)[0].verifiedAt);
    const token = 'gh' + 'p_' + 'A'.repeat(36);
    const add = (fact: string) => r.job('note', 'add', '--topic', 'other/topic', '--fact', fact, '--source', 'docs/x.md');
    for (const [out, want] of [
      [r.job('note', 'add', '--topic', 'node/fetch/keepalive', '--fact', 'Another fact about keep-alive in fetch.', '--source', 'docs/x.md'),
        `ERROR: Note N1 on topic node/fetch/keepalive is fresh until ${until}: change it with note update N1, or confirm it with note verify N1.`],
      [add(`The deploy key is ${token} in the old config.`), 'ERROR: The note was not saved: fact: github-token.'],
      [add('a'.repeat(1001)), 'ERROR: The note was not saved: fact is 1001 characters; the cap is 1000.'],
    ] satisfies [CommandResult, string][]) {
      assert.deepEqual(out, { code: 1, out: lf(want) });
      assert.ok(!out.out.includes(token.slice(4)));
      assert.ok(readFileSync(notesPath(r)).equals(before));
      assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
    }
  } finally { r.cleanup(); }
});

test('note update, verify and remove change one note (#320 AC25)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job(...NOTE_ADD).code, 0);
    const thirty = r.job('note', 'update', 'N1', '--fresh-days', '30');
    const [updated] = storedNotes(r);
    assert.deepEqual(thirty, { code: 0, out: lf(`Updated note N1 (fresh until ${freshUntil(updated.verifiedAt, 30)}).`) });
    assert.equal(updated.freshDays, 30);
    assert.equal(r.job('note', 'update', 'N1', '--fresh-days', 'default').code, 0);
    assert.equal(storedNotes(r)[0].freshDays, null);
    assert.deepEqual(r.job('note', 'update', 'N1', '--fresh-days', 'abc'), { code: 1, out: lf('ERROR: The note was not saved: freshDays must be a whole number from 1 to 3650.') });
    const verified = r.job('note', 'verify', 'N1');
    assert.deepEqual(verified, { code: 0, out: lf(`Verified note N1 (fresh until ${freshUntil(storedNotes(r)[0].verifiedAt)}).`) });
    assert.deepEqual(r.job('note', 'remove', 'N1'), { code: 0, out: lf('Removed note N1. It stays in git history if factory/memory/notes.json was committed with it.') });
    assert.deepEqual(r.job('note', 'list'), { code: 0, out: lf('No research notes yet.') });
    assert.deepEqual(r.job('note', 'remove', 'N1'), { code: 1, out: lf('ERROR: No research note N1.') });
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
  } finally { r.cleanup(); }
});

test('note checks its arguments in a fixed order before it reads the store (#320 AC26)', () => {
  const r = makeRepo();
  try {
    const usage = lf('ERROR: Usage: note add --topic <topic> --fact "<fact>" --source "<url|command|path>" [--fresh-days <1-3650>] [--job <job>]',
      '       note update <id> [--fact "..."] [--source "..."] [--fresh-days <1-3650|default>]   (at least one)',
      '       note verify <id>   |   note remove <id>   |   note list   |   note show <id|topic>');
    // A store the reader refuses: every argument check below wins over it.
    writeNotes(r, '{');
    for (const [args, out] of [
      [['note'], usage], [['note', 'frob'], usage], [['note', 'list', 'x'], usage], [['note', 'show', '--topic'], usage], [['note', 'update', 'N1'], usage],
      [['note', 'add', 'x', '--topic', 'a/b'], usage], [['note', 'verify'], usage],
      [['note', 'list', '--topic', 'x'], lf('ERROR: note list does not take --topic.')],
      [['note', 'update', 'N1', '--topic', 'x'], lf('ERROR: note update does not take --topic.')],
      [['note', 'add', '--topic'], lf('ERROR: --topic needs a value.')],
      [[...NOTE_ADD, '--job', 'nope'], lf('ERROR: No job matches "nope". Run: node factory/bin/job.mjs list')],
    ] satisfies [string[], string][]) assert.deepEqual(r.job(...args), { code: 1, out }, args.join(' '));
    rmSync(notesPath(r));
    assert.equal(r.job('create', '--title', 'Demo job', '--no-setup').code, 0);
    const [id] = readdirSync(join(r.root, 'factory', 'jobs'));
    assert.equal(r.job(...NOTE_ADD, '--job', id).code, 0);
    assert.equal(storedNotes(r)[0].job, id);
  } finally { r.cleanup(); }
});

test('note never writes a store it cannot read (#320 AC27)', () => {
  const r = makeRepo();
  try {
    writeNotes(r, '{');
    const broken = lf('ERROR: factory/memory/notes.json cannot be read: not valid JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/notes.json.');
    assert.deepEqual(r.job('note', 'list'), { code: 1, out: broken });
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: broken });
    assert.equal(readFileSync(notesPath(r), 'utf8'), '{');
    writeNotes(r, '{"version":2,"notes":[]}');
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: lf('ERROR: factory/memory/notes.json cannot be read: version 2 was written by a newer factory; this one reads version 1. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/notes.json.') });
    assert.equal(readFileSync(notesPath(r), 'utf8'), '{"version":2,"notes":[]}');
    rmSync(notesPath(r));
    mkdirSync(notesPath(r));
    assert.deepEqual(r.job('note', 'list'), { code: 1, out: lf('ERROR: factory/memory/notes.json cannot be read (EISDIR). Nothing was changed.') });
  } finally { r.cleanup(); }
});

test('note add refuses while a live note command holds the lock, and replaces a stale or broken one (#320 AC28)', () => {
  const r = makeRepo();
  try {
    mkdirSync(notesDir(r), { recursive: true });
    const live = JSON.stringify({ pid: process.pid, at: new Date().toISOString() });
    writeFileSync(lockPath(r), live);
    assert.deepEqual(r.jobProcess(...NOTE_ADD), { code: 1, out: NOTE_LOCKED });
    assert.equal(existsSync(notesPath(r)), false);
    assert.equal(readFileSync(lockPath(r), 'utf8'), live);
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json.lock']);
    assert.deepEqual(r.jobProcess('note', 'list'), { code: 0, out: lf('No research notes yet.') });
    for (const lock of [JSON.stringify({ pid: process.pid, at: new Date(Date.now() - 120_000).toISOString() }), 'x']) {
      rmSync(notesPath(r), { force: true });
      writeFileSync(lockPath(r), lock);
      assert.equal(r.jobProcess(...NOTE_ADD).code, 0, lock);
      assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
    }
  } finally { r.cleanup(); }
});

if (shard === 0) nodeTest('in-process runner: the job helper takes the route the switch and the env pick, shown by a lock naming the test process (#390)', () => {
  const r = makeRepo();
  const saved = process.env.FACTORY_TEST_OUT_OF_PROCESS;
  delete process.env.FACTORY_TEST_OUT_OF_PROCESS;
  try {
    mkdirSync(notesDir(r), { recursive: true });
    const plantLiveLock = () => {
      rmSync(notesPath(r), { force: true });
      writeFileSync(lockPath(r), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    };
    plantLiveLock();
    assert.deepEqual(r.jobProcess(...NOTE_ADD), { code: 1, out: NOTE_LOCKED }, 'the process route sees the test process as a live holder');
    plantLiveLock();
    assert.equal(r.job(...NOTE_ADD).code, 0, 'the worker route reads its own pid as stale');
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
    plantLiveLock();
    process.env.FACTORY_TEST_OUT_OF_PROCESS = '1';
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: NOTE_LOCKED }, 'the switch takes the process route');
    delete process.env.FACTORY_TEST_OUT_OF_PROCESS;
    plantLiveLock();
    r.env.HOME = homedir();
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: NOTE_LOCKED }, 'HOME in the env takes the process route');
    delete r.env.HOME;
  } finally {
    if (saved === undefined) delete process.env.FACTORY_TEST_OUT_OF_PROCESS;
    else process.env.FACTORY_TEST_OUT_OF_PROCESS = saved;
    r.cleanup();
  }
});

test('note add reports a lock it cannot take and changes nothing (#320 AC37)', () => {
  const r = makeRepo();
  try {
    mkdirSync(lockPath(r), { recursive: true });
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: lf('ERROR: Could not take factory/memory/notes.json.lock (EISDIR); nothing was changed.') });
    assert.equal(existsSync(notesPath(r)), false);
    assert.ok(statSync(lockPath(r)).isDirectory());
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json.lock']);
  } finally { r.cleanup(); }
});

test('note show prints every note on a topic, freshest first, a blank line apart (#320 AC38)', () => {
  const r = makeRepo();
  try {
    writeNotes(r, NOTE_TWO);
    const note = (id: string, day: number, stale: string, which: string) => [
      `${id}  stale since ${stale}`, 'topic: tool/x', `fact: The ${which}`, 'source: docs/x.md',
      `recorded: 2000-01-0${day}T00:00:00.000Z`, `verified: 2000-01-0${day}T00:00:00.000Z`, 'fresh for: 90 days after verified (notes.freshDays)', 'job: none',
    ];
    assert.deepEqual(r.job('note', 'show', 'tool/x'), { code: 0, out: lf(
      ...note('N2', 2, '2000-04-01', 'second fact about tool x, recorded a day later.'), '',
      ...note('N1', 1, '2000-03-31', 'first fact about tool x, recorded long ago.'),
    ) });
  } finally { r.cleanup(); }
});

test('help lists the note command after atlas (#320 AC29)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/).filter(Boolean);
    const at = lines.findIndex((l) => l.startsWith('  atlas '));
    assert.equal(lines[at + 1], `${'  note add|update|verify|remove|list|show'.padEnd(42)}Research notes: facts from outside sources, with their source and when they were last verified`);
    assert.ok(present(lines.at(-2)).startsWith('  status <job> '));
    assert.equal(lines.at(-1), '  next <job> [--json] | status [job] | list');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- research notes delivery (#324)

// Verified at the test's start is fresh and in 2000 is stale under any run date.
const NOTES_NOW = new Date().toISOString();
const NOTES_OLD = '2000-01-01T00:00:00.000Z';
const NOTES_BRIEFS = ['brief.md', 'brief-design.md', 'brief-spec.md', 'brief-grill.md', 'brief-builder.md'];
const deliveredNote = (id: string, topic: string, verifiedAt: string, fact = `A fact about ${topic} that a later job can reuse.`) => ({ id, topic, fact, source: 'https://example.com/docs', recordedAt: verifiedAt, verifiedAt, freshDays: null, job: null });
const notesStore = (...notes: Rec[]) => lf(JSON.stringify({ version: 1, notes }, null, 2));
const FRESH_X = deliveredNote('N1', 'tool/x', NOTES_NOW);
const STALE_Y = deliveredNote('N2', 'tool/y', NOTES_OLD);
/** The brief files of job `id` that carry the "## Research notes" section. */
const notesPointing = (r: Repo, id: string) => BRIEF_FILES.filter((f) => linesOf(readFileSync(jobPath(r, id, f), 'utf8')).includes('## Research notes'));
const notesReport = (out: string) => linesOf(out).filter((l) => l.startsWith('notes.md not written') || l.startsWith('An earlier notes.md') || l.startsWith('Research notes withheld'));
const notesMd = (r: Repo, id: string) => linesOf(readFileSync(jobPath(r, id, 'notes.md'), 'utf8'));
/** Creates a job in `r` and returns its id and create's output. */
function notesJob(r: Repo, ...extra: string[]) {
  return createJob(r, '--title', 'Notes delivery', ...extra, '--no-setup');
}

test('create writes notes.md with the fresh notes and points the four role briefs and brief.md to it (#324 AC17)', () => {
  const r = makeRepo();
  try {
    writeNotes(r, notesStore(FRESH_X, STALE_Y));
    const { id, out } = notesJob(r);
    assert.ok(lstatSync(jobPath(r, id, 'notes.md')).isFile());
    const notes = notesMd(r, id);
    assert.ok(notes.includes('## N1 `tool/x`'));
    assert.ok(notes.includes(`Fact: ${FRESH_X.fact}`));
    assert.ok(notes.includes('## Stale, not shown'));
    assert.ok(notes.includes('- N2 `tool/y`'));
    assert.ok(!notes.join('\n').includes(STALE_Y.fact));
    assert.deepEqual(notesPointing(r, id), NOTES_BRIEFS);
    for (const role of ['spec', 'grill']) assert.equal(r.job('brief', id, '--role', role).out, `${jobText(r, id, `brief-${role}.md`)}\n`, role);
    assert.ok(!linesOf(r.job('brief', id, '--role', 'intake').out).includes('## Research notes'));
    assert.ok(linesOf(r.job('brief', id).out).includes('## Research notes'));
    assert.deepEqual(notesReport(out), []);
  } finally { r.cleanup(); }
});

test('notes.md ranks the notes whose topic words are in the title and issue first (#324 AC18)', () => {
  const r = makeRepo();
  try {
    const dayEarlier = new Date(Date.parse(NOTES_NOW) - 86_400_000).toISOString();
    writeNotes(r, notesStore(deliveredNote('N1', 'git/log', NOTES_NOW), deliveredNote('N2', 'mermaid/edge-text', dayEarlier)));
    const id = createJob(r, '--title', 'Diagram fix', '--body', 'The mermaid edge text is cut', '--no-setup').id;
    const notes = notesMd(r, id);
    const [n2, n1] = [notes.indexOf('## N2 `mermaid/edge-text`'), notes.indexOf('## N1 `git/log`')];
    assert.ok(n2 > 0 && n1 > n2, notes.join('\n'));
  } finally { r.cleanup(); }
});

test('no store, only stale notes, or notes.maxBytes 0 give no notes.md, no section and no line (#324 AC19)', () => {
  for (const [config, store] of [[undefined, null], [undefined, notesStore(STALE_Y)], [{ notes: { maxBytes: 0 } }, notesStore(FRESH_X)]] satisfies [RepoConfig | undefined, string | null][]) {
    const r = makeRepo(config);
    try {
      if (store) writeNotes(r, store);
      const { id, out } = notesJob(r);
      assert.equal(existsSync(jobPath(r, id, 'notes.md')), false);
      assert.deepEqual(notesPointing(r, id), []);
      assert.deepEqual(notesReport(out), []);
    } finally { r.cleanup(); }
  }
});

test('deleting the store removes notes.md and the section on the next command (#324 AC20)', () => {
  const r = makeRepo();
  try {
    writeNotes(r, notesStore(FRESH_X, STALE_Y));
    const { id } = notesJob(r);
    assert.ok(existsSync(jobPath(r, id, 'notes.md')));
    rmSync(notesPath(r));
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    assert.equal(existsSync(jobPath(r, id, 'notes.md')), false);
    assert.deepEqual(notesPointing(r, id), []);
    assert.deepEqual(notesReport(intake.out), []);
  } finally { r.cleanup(); }
});

test('a store that cannot be read gives one line and no notes.md, and the job goes on (#324 AC21)', () => {
  for (const [make, pattern] of [
    [(r) => writeNotes(r, '{'), /^notes\.md not written: factory\/memory\/notes\.json cannot be read: not valid JSON\.$/],
    [(r) => { mkdirSync(notesPath(r), { recursive: true }); }, /^notes\.md not written: factory\/memory\/notes\.json cannot be read \([A-Z]+\)\.$/],
  ] satisfies [(r: Repo) => void, RegExp][]) {
    const r = makeRepo();
    try {
      make(r);
      const { id, out } = notesJob(r);
      const lines = notesReport(out);
      assert.equal(lines.length, 1, out);
      assert.match(present(lines[0]), pattern);
      assert.equal(existsSync(jobPath(r, id, 'notes.md')), false);
      assert.deepEqual(notesPointing(r, id), []);
      assert.equal(r.state(id).stage, 'intake');
    } finally { r.cleanup(); }
  }
});

test('a notes.md that is a directory is reported, never pointed to (#324 AC22)', () => {
  for (const stored of [true, false]) {
    const r = makeRepo();
    try {
      const { id } = notesJob(r);
      mkdirSync(jobPath(r, id, 'notes.md'));
      if (stored) writeNotes(r, notesStore(FRESH_X));
      const intake = atlasIntake(r, id);
      assert.equal(intake.code, 0, intake.out);
      const pattern = stored
        ? /^notes\.md not written: it could not be written \([A-Z]+\)\. An earlier notes\.md could not be removed \([A-Z]+\)\.$/
        : /^An earlier notes\.md could not be removed \([A-Z]+\)\.$/;
      const lines = notesReport(intake.out);
      assert.equal(lines.length, 1, intake.out);
      assert.match(present(lines[0]), pattern);
      assert.deepEqual(notesPointing(r, id), []);
    } finally { r.cleanup(); }
  }
});

test('a fresh note holding a token is withheld by rule and named in the report, never quoted (#324 AC23)', () => {
  const r = makeRepo();
  try {
    const token = 'gh' + 'p_' + 'A'.repeat(36);
    writeNotes(r, notesStore(FRESH_X, deliveredNote('N2', 'tool/z', NOTES_NOW, `The token ${token} opens the API.`)));
    const { id, out } = notesJob(r);
    assert.ok(linesOf(out).includes('Research notes withheld from notes.md by the secrets scan or the personal-data check: N2 (github-token).'), out);
    const notes = notesMd(r, id);
    assert.ok(notes.includes('## N1 `tool/x`'));
    assert.ok(!out.includes(token));
    assert.ok(!notes.join('\n').includes(token));
  } finally { r.cleanup(); }
});

test('a note recorded mid-job reaches the next command (#324 AC24)', () => {
  const r = makeRepo();
  try {
    const { id } = notesJob(r);
    assert.equal(existsSync(jobPath(r, id, 'notes.md')), false);
    assert.equal(r.job(...NOTE_ADD).code, 0);
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    assert.ok(notesMd(r, id).includes('## N1 `node/fetch/keepalive`'));
    assert.deepEqual(notesPointing(r, id), NOTES_BRIEFS);
  } finally { r.cleanup(); }
});

test('the report prints the atlas line, then the notes line, before the stage line (#324 AC25)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(atlasPath(r), { recursive: true });
    writeNotes(r, '{');
    const { code, out } = r.job('create', '--title', 'Notes order', '--no-setup');
    assert.equal(code, 0, out);
    const lines = linesOf(out);
    assert.equal(lines[1], 'atlas.md not written: .factory/atlas.json could not be read. Run job.mjs atlas --full to rebuild it.');
    assert.equal(lines[2], 'notes.md not written: factory/memory/notes.json cannot be read: not valid JSON.');
    assert.match(present(lines[3]), /^\[\S+\] stage=intake round=1$/);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- module prose (#323)

const prosePath = (r: Repo) => join(notesDir(r), 'atlas-prose.json');
const proseLock = (r: Repo) => join(notesDir(r), 'atlas-prose.json.lock');
const storedProse = (r: Repo) => JSON.parse(readFileSync(prosePath(r), 'utf8')).modules;
const PROSE_TOKEN = 'gh' + 'p_' + 'A'.repeat(36);
const PROSE_SET = ['prose', 'set', 'src/a.mjs', '--purpose', 'Defines a.', '--convention', 'One export.', '--convention', 'No imports.'];
const PROSE_USAGE = lf('ERROR: Usage: prose set <path> --purpose "<one line>" [--convention "<one line>"]... [--job <job>]', '       prose remove <path>');
const PROSE_LOCKED = lf('ERROR: Another prose command is writing factory/memory/atlas-prose.json; run this one again.');
const PROSE_UNREADABLE = lf('ERROR: factory/memory/atlas-prose.json cannot be read: not valid JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/atlas-prose.json.');
const PROSE_EISDIR = lf('ERROR: factory/memory/atlas-prose.json cannot be read (EISDIR). Nothing was changed.');
const PROSE_LEFT_OUT = 'Recorded module prose was left out of atlas.md: factory/memory/atlas-prose.json cannot be read';
const writeProse = (r: Repo, text: string) => { mkdirSync(notesDir(r), { recursive: true }); writeFileSync(prosePath(r), text); };
/** The bytes of the store, or null when there is none: what a refused command must leave as it found it. */
const proseBytes = (r: Repo) => (existsSync(prosePath(r)) && lstatSync(prosePath(r)).isFile() ? readFileSync(prosePath(r), 'utf8') : null);
const atlasBlockOf = (r: Repo, id: string, path: string) => {
  const lines = linesOf(readFileSync(jobPath(r, id, 'atlas.md'), 'utf8'));
  const at = lines.indexOf(`## ${path}`);
  const end = lines.findIndex((l, i) => i > at && l.startsWith('## '));
  return lines.slice(at, end < 0 ? undefined : end);
};

test('prose set records a stamped purpose and conventions in factory/memory/atlas-prose.json (#323 AC13)', () => {
  const r = atlasRepo();
  try {
    const out = r.job(...PROSE_SET);
    const sha256 = present(atlasHash(readFileSync(join(r.root, 'src', 'a.mjs'))));
    assert.deepEqual(out, { code: 0, out: lf(`Recorded prose for src/a.mjs (stamped ${sha256.slice(0, 12)}).`) });
    const [record] = storedProse(r);
    assert.ok(Number.isFinite(Date.parse(record.recordedAt)));
    assert.deepEqual(record, { path: 'src/a.mjs', sha256, purpose: 'Defines a.', conventions: ['One export.', 'No imports.'], job: null, recordedAt: record.recordedAt });
    assert.equal(readFileSync(prosePath(r), 'utf8'), atlasProseText([record]));
    assert.deepEqual(readdirSync(notesDir(r)), ['atlas-prose.json']);
  } finally { r.cleanup(); }
});

test('prose set --job stamps the file as the job worktree holds it (#323 AC14)', () => {
  const r = atlasRepo();
  try {
    const { id } = atlasJob(r);
    const wt = worktreeOf(r.state(id));
    const CRLF = String.fromCharCode(13, 10);
    const crlf = Buffer.from(`export function a() {}${CRLF}export const b = 2;${CRLF}`);
    writeFileSync(join(wt, 'src', 'a.mjs'), crlf);
    const out = r.job('prose', 'set', 'src/a.mjs', '--job', id, '--purpose', 'Defines a.');
    assert.equal(out.code, 0, out.out);
    const [record] = storedProse(r);
    const lfHash = createHash('sha256').update(lf('export function a() {}', 'export const b = 2;')).digest('hex');
    assert.deepEqual([record.job, record.sha256], [id, lfHash]);
    assert.notEqual(record.sha256, createHash('sha256').update(crlf).digest('hex'));
    writeFileSync(join(wt, 'src', 'new.mjs'), lf('export const n = 1;'));
    execFileSync('git', ['add', 'src/new.mjs'], { cwd: wt });
    assert.equal(r.job('prose', 'set', 'src/new.mjs', '--job', id, '--purpose', 'New.').code, 0);
    assert.deepEqual(r.job('prose', 'set', 'src/new.mjs', '--purpose', 'New.'), { code: 1, out: lf('ERROR: The prose was not recorded: the atlas does not hold src/new.mjs.') });
    assert.deepEqual(storedProse(r).map((m: Rec) => [m.path, m.job]), [['src/a.mjs', id], ['src/new.mjs', id]]);
  } finally { r.cleanup(); }
});

test('atlas.md shows current prose, and the other-version line once the file changed (#323 AC15)', () => {
  for (const changed of [false, true]) {
    const r = atlasRepo();
    try {
      assert.equal(r.job(...PROSE_SET).code, 0);
      if (changed) {
        appendFileSync(join(r.root, 'src', 'a.mjs'), lf('export const later = 1;'));
        r.g('commit', '-q', '-am', 'change a');
      }
      assert.equal(r.job('atlas').code, 0);
      const { id } = atlasJob(r);
      const block = atlasBlockOf(r, id, 'src/a.mjs');
      if (changed) {
        assert.ok(block.includes('The recorded purpose and conventions are for another version of this file, so they are not shown.'), block.join('\n'));
        assert.ok(!block.some((l) => l.startsWith('Purpose (recorded by an agent)')));
      } else {
        assert.deepEqual(block.slice(2, 5), ['Purpose (recorded by an agent): Defines a.', '- Convention: One export.', '- Convention: No imports.']);
      }
    } finally { r.cleanup(); }
  }
});

test('prose checks its arguments in order before it reads anything (#323 AC16)', () => {
  const r = atlasRepo();
  try {
    writeProse(r, '{');
    const { id } = atlasJob(r);
    const refusals = [
      [['prose'], PROSE_USAGE],
      [['prose', 'list', 'src/a.mjs'], PROSE_USAGE],
      [['prose', 'set', '--purpose', 'x'], PROSE_USAGE],
      [['prose', 'remove', 'src/a.mjs', 'src/b.mjs'], PROSE_USAGE],
      [['prose', 'set', 'src/a.mjs', '--zz', 'y', '--5', 'x'], lf('ERROR: prose set does not take --zz.')],
      [['prose', 'remove', 'src/a.mjs', '--job', id], lf('ERROR: prose remove does not take --job.')],
      [['prose', 'set', 'src/a.mjs', '--convention', '--purpose', 'x'], lf('ERROR: --convention needs a value.')],
      [['prose', 'set', 'src/a.mjs', '--purpose', 'x', '--purpose', 'y'], lf('ERROR: --purpose may be given once.')],
      [['prose', 'set', 'src/a.mjs', '--purpose', 'x', '--job', id, '--job', id], lf('ERROR: --job may be given once.')],
      [['prose', 'set', 'src/a.mjs', '--convention', 'x'], lf('ERROR: prose set needs --purpose.')],
      [['prose', 'set', 'src/a.mjs', '--purpose', 'x', '--job', 'nope'], lf('ERROR: No job matches "nope". Run: node factory/bin/job.mjs list')],
    ] satisfies [string[], string][];
    for (const [args, out] of refusals) {
      assert.deepEqual(r.job(...args), { code: 1, out }, args.join(' '));
      assert.equal(proseBytes(r), '{');
    }
    rmSync(worktreeOf(r.state(id)), { recursive: true, force: true });
    assert.deepEqual(r.job('prose', 'set', 'src/a.mjs', '--purpose', 'x', '--job', id),
      { code: 1, out: lf(`ERROR: Job ${id} has no worktree; run prose set without --job to describe the main checkout's file.`) });
    rmSync(prosePath(r));
    assert.deepEqual(r.job('prose', 'set', 'src/nope.mjs', '--purpose', 'x'), { code: 1, out: lf('ERROR: The prose was not recorded: the atlas does not hold src/nope.mjs.') });
    const token = r.job('prose', 'set', PROSE_TOKEN, '--purpose', 'x');
    assert.deepEqual(token, { code: 1, out: lf('ERROR: The prose was not recorded: the atlas does not hold the path given.') });
    assert.equal(proseBytes(r), null);
  } finally { r.cleanup(); }
});

test('prose set takes the lock, reads the store, lists the files and reads the module in that order (#323 AC16a)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(notesDir(r), { recursive: true });
    writeFileSync(proseLock(r), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    writeProse(r, '{');
    assert.deepEqual(r.jobProcess('prose', 'set', 'src/nope.mjs', '--purpose', 'x'), { code: 1, out: PROSE_LOCKED });
    rmSync(proseLock(r));
    assert.deepEqual(r.job('prose', 'set', 'src/nope.mjs', '--purpose', 'x'), { code: 1, out: PROSE_UNREADABLE });
    assert.equal(proseBytes(r), '{');
    rmSync(prosePath(r));
    rmSync(join(r.root, 'src', 'a.mjs'));
    assert.deepEqual(r.job('prose', 'set', 'src/a.mjs', '--purpose', 'x'), { code: 1, out: lf('ERROR: src/a.mjs is not a regular file; nothing was recorded.') });
    r.g('checkout', '--', 'src/a.mjs');
    const { id } = atlasJob(r);
    const wt = worktreeOf(r.state(id));
    // Windows hides the .git file, and a hidden file cannot be opened for writing: replace it.
    rmSync(join(wt, '.git'));
    writeFileSync(join(wt, '.git'), 'gitdir: missing\n');
    const broken = r.job('prose', 'set', 'src/a.mjs', '--job', id, '--purpose', 'x');
    assert.equal(broken.code, 1);
    assert.ok(broken.out.startsWith(`ERROR: Could not list the tracked files of job ${id}'s worktree (`), broken.out);
    assert.ok(!broken.out.includes(wt) && !broken.out.includes('fatal'), broken.out);
    assert.equal(proseBytes(r), null);
    assert.deepEqual(readdirSync(notesDir(r)), []);
  } finally { r.cleanup(); }
});

test('prose set refuses bad text by field and rule, never quoting it, and leaves the store alone (#323 AC17)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job(...PROSE_SET).code, 0);
    const before = proseBytes(r);
    const set = (...flags: string[]) => r.job('prose', 'set', 'src/a.mjs', ...flags);
    assert.deepEqual(set('--purpose', 'p'.repeat(201)), { code: 1, out: lf('ERROR: The prose was not recorded: purpose is 201 characters; the cap is 200.') });
    const keyed = set('--purpose', `Key ${PROSE_TOKEN}`);
    assert.deepEqual(keyed, { code: 1, out: lf('ERROR: The prose was not recorded: purpose: github-token.') });
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((c) => ['--convention', c]);
    assert.deepEqual(set('--purpose', 'x', ...six), { code: 1, out: lf('ERROR: The prose was not recorded: there are 6 conventions; at most 5.') });
    assert.equal(proseBytes(r), before);
  } finally { r.cleanup(); }
});

test('an unreadable store stops prose and leaves prose out of atlas.md with one line (#323 AC18)', () => {
  const r = atlasRepo();
  try {
    writeProse(r, '{');
    assert.deepEqual(r.job(...PROSE_SET), { code: 1, out: PROSE_UNREADABLE });
    assert.deepEqual(r.job('prose', 'remove', 'src/a.mjs'), { code: 1, out: PROSE_UNREADABLE });
    assert.equal(proseBytes(r), '{');
    const absent = atlasJob(r);
    assert.ok(!linesOf(absent.out).some((l) => l.includes(PROSE_LEFT_OUT)), absent.out);
    assert.equal(r.job('atlas').code, 0);
    const { id, out } = atlasJob(r);
    assert.ok(linesOf(out).includes(`${PROSE_LEFT_OUT} (not valid JSON).`), out);
    assert.ok(atlasBlockOf(r, id, 'src/a.mjs').length > 0);
    assert.ok(!readFileSync(jobPath(r, id, 'atlas.md'), 'utf8').includes('recorded'));
    rmSync(prosePath(r));
    mkdirSync(prosePath(r));
    assert.deepEqual(r.job(...PROSE_SET), { code: 1, out: PROSE_EISDIR });
    assert.deepEqual(r.job('prose', 'remove', 'src/a.mjs'), { code: 1, out: PROSE_EISDIR });
    assert.ok(linesOf(atlasJob(r).out).includes(`${PROSE_LEFT_OUT} (EISDIR).`));
    rmSync(prosePath(r), { recursive: true });
    assert.ok(!atlasJob(r).out.includes(PROSE_LEFT_OUT));
  } finally { r.cleanup(); }
  const off = atlasRepo({ atlas: { maxBytes: 0 } });
  try {
    writeProse(off, '{');
    assert.ok(!atlasJob(off).out.includes(PROSE_LEFT_OUT));
  } finally { off.cleanup(); }
});

test('prose set refuses while a live prose command holds the lock, and replaces a stale or broken one (#323 AC19)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(notesDir(r), { recursive: true });
    const live = JSON.stringify({ pid: process.pid, at: new Date().toISOString() });
    writeFileSync(proseLock(r), live);
    assert.deepEqual(r.jobProcess(...PROSE_SET), { code: 1, out: PROSE_LOCKED });
    assert.equal(readFileSync(proseLock(r), 'utf8'), live);
    assert.deepEqual(readdirSync(notesDir(r)), ['atlas-prose.json.lock']);
    for (const lock of [JSON.stringify({ pid: process.pid, at: new Date(Date.now() - 120_000).toISOString() }), 'x']) {
      rmSync(prosePath(r), { force: true });
      writeFileSync(proseLock(r), lock);
      assert.equal(r.jobProcess(...PROSE_SET).code, 0, lock);
      assert.deepEqual(readdirSync(notesDir(r)), ['atlas-prose.json']);
    }
    rmSync(prosePath(r));
    mkdirSync(proseLock(r));
    assert.deepEqual(r.job(...PROSE_SET), { code: 1, out: lf('ERROR: Could not take factory/memory/atlas-prose.json.lock (EISDIR); nothing was changed.') });
    assert.deepEqual(readdirSync(notesDir(r)), ['atlas-prose.json.lock']);
  } finally { r.cleanup(); }
});

test('prose remove drops a record, and refuses one that is not there (#323 AC20)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job(...PROSE_SET).code, 0);
    assert.deepEqual(r.job('prose', 'remove', 'src/a.mjs'),
      { code: 0, out: lf('Removed the prose for src/a.mjs. It stays in git history if factory/memory/atlas-prose.json was committed with it.') });
    assert.equal(proseBytes(r), atlasProseText([]));
    assert.deepEqual(r.job('prose', 'remove', 'src/a.mjs'), { code: 1, out: lf('ERROR: No module prose for src/a.mjs.') });
    assert.equal(proseBytes(r), atlasProseText([]));
  } finally { r.cleanup(); }
});

test('help lists the prose command after note (#323 AC21)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const at = lines.findIndex((l) => l.startsWith('  note add|'));
    assert.equal(lines[at + 1], `${'  prose set|remove'.padEnd(42)}Module prose: a purpose line and conventions for one atlas module, stamped with its file's hash`);
    assert.ok(present(lines[at + 2]).startsWith('  stats [--split <date>]'));
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- commit attribution: Factory-Job and Factory-Stage trailers (#105)

const attrHead = (cwd: string, ref = 'HEAD') => commitRecords(execFileSync('git', ['log', '-1', '-z', `--format=${COMMIT_LOG_FORMAT}`, ref], { cwd, encoding: 'utf8' }))[0];
const attrSummary = (id: string, checked: number, failed: number, exempt: number) => `Checked ${checked} commit(s) the job added for \`Factory-Job: ${id}\` and a \`Factory-Stage\` that names a factory stage: ${failed} failed, ${exempt} exempt.`;
const attrProblem = (branch: string) => `- Commits on ${branch} do not carry this job's Factory-Job and Factory-Stage trailers (listed under "Commit attribution"). Add them as the builder instructions say: \`git commit --amend\` or \`git rebase --exec\` with \`--trailer\`, over your own commits only.`;
const attrMissing = (sha: string, subject: string) => `- \`${sha.slice(0, 7)}\` ${subject}: no Factory-Job or no Factory-Stage trailer`;
// A commit in the job's worktree, made as a person or a careless builder would: `extra` are more `git commit` arguments.
const attrCommit = (r: Repo, id: string, subject: string, ...extra: string[]) => {
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', subject, ...extra], { cwd: worktreeOf(r.state(id)) });
  return worktreeHead(r, id);
};
const attrTrailers = (id: string, stage = 'build') => ['--trailer', `Factory-Job: ${id}`, '--trailer', `Factory-Stage: ${stage}`];
const mustFixItems = (text: string) => present(present(text.split('\n## Must fix\n\n')[1]).split('\n\n')[0]).split('\n');

test('a new job records attribution with no exempt head, directly after pr (#105 AC10)', () => {
  const r = makeRepo();
  try {
    const s = r.state(createJob(r, '--title', 'Attribute it', '--no-setup').id);
    assert.deepEqual(s.attribution, { exemptHead: null });
    const keys = Object.keys(s);
    assert.deepEqual(keys.slice(keys.indexOf('pr'), keys.indexOf('pr') + 3), ['pr', 'attribution', 'createdAt']);
  } finally { r.cleanup(); }
});

test('gate: commits with this job trailers pass, and the gate merge of a moved base carries them too (#105 AC11)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Attributed work');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    onMain(r, 'm.txt', 'm\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const s = r.state(id);
    const merge = present(attrHead(worktreeOf(s)));
    assert.deepEqual([merge.subject, merge.jobs, merge.stages], [`Merge main into ${s.branch}`, [id], ['gate']]);
    assert.deepEqual(present(s.lastGate).attribution, { checked: 2, exempt: 0, failed: 0 });
    assert.ok(present(s.lastGate).merged, 'the base was merged');
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes(`\n\n## Commit attribution\n\n${attrSummary(id, 2, 0, 0)}\n\n## Re-route\n`), gate);
  } finally { r.cleanup(); }
});

test('gate: a commit without trailers fails the gate after the checks, the base is not merged, and a repeat stalls (#105 AC12)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Loose commit');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const loose = attrCommit(r, id, 'loose');
    onMain(r, 'm.txt', 'm\n');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    let s = r.state(id);
    const gate = jobText(r, id, 'gate-1.md');
    assert.equal(mustFixItems(gate).at(-1), attrProblem(s.branch));
    assert.ok(gate.includes(`\nFailed:\n${attrMissing(loose, 'loose')}`), gate);
    assert.ok(gate.includes('\n## Checks\n'), 'the checks ran');
    assert.deepEqual([worktreeHead(r, id), present(s.lastGate).merged, s.stage, present(s.lastGate).attribution.failed], [loose, undefined, 'build', 1]);
    r.job('gate', id);
    s = r.state(id);
    assert.equal(s.stage, 'needs-human');
    assert.ok(present(s.blockedReason).startsWith(`The gate failed the same way twice in a row, so the build is not converging: attribution ${loose}`), present(s.blockedReason));
  } finally { r.cleanup(); }
});

test('gate: commits are judged by git reading of their trailers, not by the text of the message (#105 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Trailer reading');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const typed = attrCommit(r, id, ['typed', '', 'not a trailer line', `Factory-Job: ${id}`, 'Factory-Stage: build'].join('\n'));
    assert.ok(r.g('log', '-1', '--format=%B', typed).includes('Factory-Stage: build'), 'a text search finds the keys');
    attrCommit(r, id, 'lower', '--trailer', `factory-job: ${id}`, '--trailer', 'factory-stage: build');
    const other = attrCommit(r, id, 'other', '--trailer', 'Factory-Job: 99-other', '--trailer', 'Factory-Stage: build');
    const deploy = attrCommit(r, id, 'deploy', ...attrTrailers(id, 'deploy'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes(`${attrSummary(id, 5, 3, 0)}\n\nFailed:\n${attrMissing(typed, 'typed')}\n- \`${other.slice(0, 7)}\` other: Factory-Job 99-other is not this job\n- \`${deploy.slice(0, 7)}\` deploy: Factory-Stage deploy is not a factory stage\n`), gate);
    assert.doesNotMatch(gate, /` lower:/);
  } finally { r.cleanup(); }
});

test('gate: a job from before the check exempts what its branch already holds, once; an exempt head that is not a full sha checks everything (#105 AC14)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'In flight');
    specDone(r, id);
    r.commit(id, 'BROKEN', 'x\n');
    const broken = worktreeHead(r, id);
    editJob(r, id, (s) => { delete s.attribution; });
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.deepEqual(r.state(id).attribution, { exemptHead: broken });
    assert.ok(jobText(r, id, 'gate-1.md').includes(`${attrSummary(id, 0, 0, 1)}\n\nExempt (`), 'the earlier commit is exempt');
    execFileSync('git', ['rm', '-q', 'BROKEN'], { cwd: worktreeOf(r.state(id)) });
    const fix = attrCommit(r, id, 'fix');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes(`Failed:\n${attrMissing(fix, 'fix')}`));
    assert.deepEqual(r.state(id).attribution, { exemptHead: broken }, 'a later gate does not rewrite the field');
    execFileSync('git', ['commit', '-q', '--amend', '--no-edit', ...attrTrailers(id)], { cwd: worktreeOf(r.state(id)) });
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.deepEqual([r.state(id).attribution, present(r.state(id).lastGate).attribution], [{ exemptHead: broken }, { checked: 1, exempt: 1, failed: 0 }]);

    const relative = toBuild(r, 'Relative exempt head');
    specDone(r, relative);
    r.commit(relative, 'b.txt', 'b\n');
    editJob(r, relative, (s) => { s.attribution = { exemptHead: 'HEAD~1' }; });
    assert.match(r.job('gate', relative).out, /Gate PASSED/);
    assert.deepEqual([r.state(relative).attribution, present(r.state(relative).lastGate).attribution], [{ exemptHead: 'HEAD~1' }, { checked: 1, exempt: 0, failed: 0 }]);

    for (const [title, value] of [['Null attribution', null], ['Array attribution', []], ['String attribution', 'x']] satisfies [string, unknown][]) {
      const other = toBuild(r, title);
      specDone(r, other);
      r.commit(other, `${title.split(' ')[0]}.txt`, 'c\n');
      editJob(r, other, (s) => { s.attribution = value; });
      assert.match(r.job('gate', other).out, /Gate PASSED/, title);
      assert.deepEqual([r.state(other).attribution, present(r.state(other).lastGate).attribution], [{ exemptHead: worktreeHead(r, other) }, { checked: 0, exempt: 1, failed: 0 }], title);
    }
  } finally { r.cleanup(); }
});

test('gate: when listing the commits fails, gate, note-check and the base check stop with the error (#105 AC18)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Unknown exempt head');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    editJob(r, id, (s) => { s.attribution = { exemptHead: 'f'.repeat(40) }; });
    const gate = r.job('gate', id);
    assert.notEqual(gate.code, 0);
    assert.ok(gate.out.startsWith('ERROR: Could not list the commits for the attribution check:'), gate.out);
    assert.equal(r.state(id).stage, 'gate');
    const check = r.job('note-check', id);
    assert.notEqual(check.code, 0);
    assert.ok(check.out.includes('ERROR: Could not list the commits for the attribution check:'), check.out);

    const later = toApprove(r, 'Unknown exempt head at the base check', 'b.txt', 'b\n');
    editJob(r, later, (s) => { s.attribution = { exemptHead: 'f'.repeat(40) }; });
    onMain(r, 'm.txt', 'm\n');
    r.job('approve', later, '--decision', 'merge', '--reason', 'ok');
    const s = r.state(later);
    assert.deepEqual([s.stage, s.waitingFor, s.prevStage], ['needs-human', 'approval', 'approve']);
    assert.ok(present(s.blockedReason).startsWith('Merge failed: Could not list the commits for the attribution check:'), present(s.blockedReason));
  } finally { r.cleanup(); }
});

test('base check: its merge carries the approve trailers, and a job from before the check exempts its earlier commits (#105 AC17)', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    onMain(r, 'b.txt', 'b\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const s = r.state(id);
    const merge = present(attrHead(r.root, present(s.lastGate).head));
    assert.deepEqual([merge.subject, merge.jobs, merge.stages], [`Merge main into ${s.branch}`, [id], ['approve']]);
    assert.ok(jobText(r, id, 'base-1.md').includes(`\n## Commit attribution\n\n${attrSummary(id, 2, 0, 0)}`));

    const legacy = toApprove(r, 'Add c', 'c.txt', 'c\n');
    editJob(r, legacy, (j) => { delete j.attribution; });
    const before = worktreeHead(r, legacy);
    onMain(r, 'd.txt', 'd\n');
    assert.match(r.job('approve', legacy, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    assert.deepEqual(r.state(legacy).attribution, { exemptHead: before });
    assert.ok(jobText(r, legacy, 'base-1.md').includes(attrSummary(legacy, 1, 0, 1)));
  } finally { r.cleanup(); }
});

test('host: the landed commit body is the commit subjects and the trailers, and the rebase method sends none (#105 AC19)', () => {
  for (const method of ['squash', 'rebase']) {
    const r = makeRepo({ approval: { auditRate: 0, autoMerge: true, mergeMethod: method } });
    const h = makeHost(r);
    try {
      const id = toApprove(r, 7, 'a.txt', 'a\n');
      const pinned = present(r.state(id).lastGate).head;
      assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/, method);
      const lines = h.log().split('\n');
      const at = lines.indexOf(method === 'rebase' ? `pr merge 7 --rebase --match-head-commit ${pinned}` : `pr merge 7 --squash --match-head-commit ${pinned} --body-file -`);
      assert.ok(at >= 0, h.log());
      const body = method === 'rebase' ? [] : ['* work', '', `Factory-Job: ${id}`, 'Factory-Stage: approve'];
      assert.deepEqual(lines.slice(at + 1, at + 1 + body.length), body, method);
      assert.match(present(lines[at + 1 + body.length]), /^(pr|issue) /, 'the next logged call starts its own line');
    } finally { r.cleanup(); }
  }
});

test('note-check prints the commit attribution section, counts a failure once, and explains a job from before the check (#105 AC21)', () => {
  const r = makeRepo();
  try {
    const id = noteCheckJob(r, 'Note check attribution');
    r.jobFile(id, 'build-1.md', NOTE_A);
    const shas = ['one', 'two'].map((subject) => attrCommit(r, id, subject));
    const before = { folder: jobFolder(r, id), status: wtGit(r, id, 'status', '--porcelain'), head: worktreeHead(r, id), job: r.state(id) };
    const out = r.job('note-check', id);
    assert.equal(out.code, 1, out.out);
    assert.ok(out.out.includes(`## Commit attribution\n\n${attrSummary(id, 3, 2, 0)}\n\nFailed:\n${attrMissing(present(shas[1]), 'two')}\n${attrMissing(present(shas[0]), 'one')}\n`), out.out);
    assert.ok(out.out.trimEnd().endsWith(noteProblems(1)), out.out);
    r.jobFile(id, 'build-1.md', NOTE_B);
    assert.ok(r.job('note-check', id).out.trimEnd().endsWith(noteProblems(2)));
    r.jobFile(id, 'build-1.md', NOTE_A);
    assert.deepEqual({ folder: jobFolder(r, id), status: wtGit(r, id, 'status', '--porcelain'), head: worktreeHead(r, id), job: r.state(id) }, before, 'note-check writes nothing');

    editJob(r, id, (s) => { delete s.attribution; });
    const legacy = r.job('note-check', id);
    assert.equal(legacy.code, 0, legacy.out);
    assert.ok(legacy.out.includes('\nCommit attribution: not checked, because this job has not been through the gate since the check was added. The next gate exempts the commits already on the branch.\n'), legacy.out);
    assert.ok(legacy.out.trimEnd().endsWith("No problems: build-1.md passes the gate's build-note check."));
  } finally { r.cleanup(); }
});

// The regression check (#109). Main's lib.js subtracts; a bug job fixes it to add, with a test file that fails on main
// (ADD_FAILS), passes on both sides (ADD_PASSES) or fails on both (ADD_BROKEN).
const RG_HEAD = "const test = require('node:test');\nconst assert = require('node:assert');\n";
const addTest = (assertion: string) => `${RG_HEAD}const add = require('../lib.js');\ntest('adds', () => ${assertion});\n`;
const ADD_FAILS = addTest('assert.equal(add(1, 2), 3)');
const ADD_PASSES = addTest('assert.equal(add(2, 0), 2)');
const ADD_BROKEN = addTest('assert.equal(add(1, 2), 4)');
const RG_SUB = 'module.exports = (a, b) => a - b;\n';
const RG_FIX: [string, string] = ['lib.js', 'module.exports = (a, b) => a + b;\n'];
const RG_CONFIG = { regression: { cmd: 'node --test {files}' } };
const RG_MAIN: [string, string][] = [['lib.js', RG_SUB], ['test/other.test.js', `${RG_HEAD}test('other', () => assert.ok(true));\n`]];
// The AC12 commits: the fix, the test that reproduces the bug, and a change to a test file that passes on main.
const RG_REPRODUCED: [string, string][] = [RG_FIX, ['test/add.test.js', ADD_FAILS], ['test/other.test.js', `${RG_HEAD}test('other', () => assert.ok(true));\ntest('other again', () => assert.ok(true));\n`]];

const writeAt = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

// A job of `type` after `main` ([path, text] pairs) was committed on main, with `files` committed on its branch.
function regressionJob(r: Repo, files: [string, string][], { type = 'bug', main = RG_MAIN }: { type?: string; main?: [string, string][] } = {}) {
  for (const [path, text] of main) {
    mkdirSync(dirname(join(r.root, path)), { recursive: true });
    onMain(r, path, text);
  }
  const id = toBuild(r, 'Fix add', undefined, type);
  if (type === 'bug') r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${ROOT_CAUSE}`);
  specDone(r, id);
  const wt = worktreeOf(r.state(id));
  for (const [path, text] of files) writeAt(wt, path, text);
  const [last, text] = present(files.at(-1), 'the last file the job commits');
  r.commit(id, last, text);
  return id;
}

const rgBase = (r: Repo, id: string) => join(r.root, '.factory', 'worktrees', `${id}.base`);
const rgWorktrees = (r: Repo, id: string) => r.g('worktree', 'list', '--porcelain').split(/\r?\n/).filter((l) => l.startsWith('worktree ') && l.replace(/\\/g, '/').endsWith(`${id}.base`));
const rgLogs = (r: Repo, id: string) => readdirSync(join(r.root, 'factory', 'jobs', id)).filter((name) => name.startsWith('gate-1-regression-'));
const mustFix = (text: string) => text.split(/\r?\n/).filter((l) => l.startsWith('- Regression check'));
// The branch's config with `"regression": { "cmd": null }` added: the job's own config cannot turn the check off.
const branchConfigOff = (r: Repo, id: string) => {
  const config = JSON.parse(readFileSync(join(worktreeOf(r.state(id)), 'factory', 'factory.config.json'), 'utf8'));
  return ['factory/factory.config.json', JSON.stringify({ ...config, regression: { cmd: null } }, null, 2)] as const;
};

test('regression check: a test that fails on the base and passes on the branch passes the gate, and the base worktree is gone (#109 AC12)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    mkdirSync(rgBase(r, id), { recursive: true });
    writeFileSync(join(rgBase(r, id), 'stale.txt'), 'left over\n');
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const main = r.g('rev-parse', 'main').trim();
    assert.ok(jobText(r, id, 'gate-1.md').includes([
      '## Regression test',
      '',
      'PASS: the regression test files fail on the base code and pass on the branch.',
      '',
      '- Files: `test/add.test.js`, `test/other.test.js`',
      '- Command: `node --test test/add.test.js test/other.test.js`',
      '- On the branch: exit code 0',
      `- On main at ${main.slice(0, 7)}: exit code 1`,
    ].join('\n')), jobText(r, id, 'gate-1.md'));
    const regression = present(present(r.state(id).lastGate).regression);
    assert.deepEqual([regression.rule, regression.files, regression.base, regression.branch.code, regression.baseRun.code],
      ['reproduced', ['test/add.test.js', 'test/other.test.js'], main, 0, 1]);
    assert.equal(typeof regression.branch.ms, 'number');
    assert.equal(typeof regression.baseRun.ms, 'number');
    assert.equal(existsSync(rgBase(r, id)), false);
    assert.deepEqual(rgWorktrees(r, id), []);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: worktreeOf(r.state(id)), encoding: 'utf8' }), '');
  } finally { r.cleanup(); }
});

test('regression check: a test that also passes on the base fails the gate, writes its log, and stalls the second time; the branch cannot turn it off (#109 AC13)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_PASSES]]);
    r.commit(id, ...branchConfigOff(r, id));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.gateFailures], ['build', 1]);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.split(/\r?\n/).some((l) => l.startsWith('- Regression check (passes-on-base): the regression test files (`test/add.test.js`) pass on main at')), gate);
    assert.ok(gate.includes('gate-1-regression-base.log'));
    assert.match(jobText(r, id, 'gate-1-regression-base.log'), /adds/);
    const section = gate.indexOf('## Regression test');
    assert.ok(section >= 0 && gate.indexOf('### Output of', section) > section, gate);
    assert.equal(present(present(s.lastGate).regression).rule, 'passes-on-base');
    r.job('gate', id);
    const again = r.state(id);
    assert.equal(again.stage, 'needs-human');
    assert.ok(present(again.blockedReason).includes('regression passes-on-base: test/add.test.js'), present(again.blockedReason));
  } finally { r.cleanup(); }
});

test('regression check: a test that fails on the branch fails the gate before any base worktree is made (#109 AC14)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_BROKEN]]);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(mustFix(jobText(r, id, 'gate-1.md')).some((l) => l.startsWith('- Regression check (fails-on-branch):')));
    assert.match(jobText(r, id, 'gate-1-regression-branch.log'), /adds/);
    const regression = present(present(r.state(id).lastGate).regression);
    assert.deepEqual([regression.rule, regression.files, regression.base, regression.branch.code, regression.baseRun], ['fails-on-branch', ['test/add.test.js'], null, 1, null]);
  } finally { r.cleanup(); }
});

test('regression check: a bug job with no test file fails the gate (#109 AC15)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX]);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').split(/\r?\n/).includes('- Regression check (no-test): this is a bug job, but the branch adds or changes no test file. Add a test that fails without the fix and passes with it.'));
    assert.deepEqual(present(r.state(id).lastGate).regression, { rule: 'no-test', files: [], base: null, branch: null, baseRun: null });
    assert.deepEqual(rgLogs(r, id), []);
  } finally { r.cleanup(); }
});

test('regression check: a job that is not a bug is not checked, and a bug job without the command gets a warning (#109 AC16, AC17)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_PASSES]], { type: 'chore' });
    r.commit(id, ...branchConfigOff(r, id));
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const lines = jobText(r, id, 'gate-1.md').split(/\r?\n/);
    assert.equal(lines.includes('## Regression test'), false);
    assert.deepEqual(mustFix(lines.join('\n')), []);
    assert.equal(Object.hasOwn(present(r.state(id).lastGate), 'regression'), false);
    assert.equal(existsSync(rgBase(r, id)), false);
  } finally { r.cleanup(); }
  const plain = makeRepo();
  try {
    const id = regressionJob(plain, RG_REPRODUCED);
    const out = plain.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    assert.ok(jobText(plain, id, 'gate-1.md').includes('## Regression test\n\nWARNING: this is a bug job, but the regression check did not run: `regression.cmd` is not set in factory/factory.config.json on the base branch. Set it to a command that runs only the test files put in place of `{files}`, such as `node --test {files}`, or to the project\'s whole test command'));
    assert.deepEqual(present(plain.state(id).lastGate).regression, { rule: 'not-configured', files: [], base: null, branch: null, baseRun: null });
  } finally { plain.cleanup(); }
});

test('regression check: a setup that fails on the base code leaves a warning and passes (#109 AC18)', () => {
  const setup = 'node -e "process.exit(3)"';
  const r = makeRepo({ ...RG_CONFIG, setup: [setup] });
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const main = r.g('rev-parse', 'main').trim();
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('WARNING: this is a bug job, but the regression check did not finish: a setup command failed on the base code, so the test files were not run there.'), gate);
    assert.ok(gate.split(/\r?\n/).includes(`- On main at ${main.slice(0, 7)}: setup \`${setup}\` exit code 3`), gate);
    const regression = present(present(r.state(id).lastGate).regression);
    assert.deepEqual(regression.baseRun, { setupFailed: { cmd: setup, code: 3 } });
    assert.deepEqual([regression.rule, regression.base], ['base-setup-failed', main]);
  } finally { r.cleanup(); }
});

test('regression check: a test file the base worktree cannot take stops the gate with an error and removes the worktree (#109 AC19)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    onMain(r, 'lib.js', RG_SUB);
    const main = onMain(r, 'test', 'x\n');
    const id = toBuild(r, 'Fix add', undefined, 'bug');
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${ROOT_CAUSE}`);
    specDone(r, id);
    const wt = worktreeOf(r.state(id));
    rmSync(join(wt, 'test'));
    writeAt(wt, ...RG_FIX);
    writeAt(wt, 'test/add.test.js', ADD_FAILS);
    r.commit(id, 'test/add.test.js', ADD_FAILS);
    const res = r.job('gate', id);
    assert.equal(res.code, 1, res.out);
    assert.match(res.out, new RegExp(`ERROR: Could not lay the branch's test files over main at ${main.slice(0, 7)} for the regression check \\([A-Za-z]+\\)\\.`));
    assert.equal(r.state(id).stage, 'gate');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md')), false);
    assert.equal(existsSync(rgBase(r, id)), false);
    assert.deepEqual(rgWorktrees(r, id), []);
  } finally { r.cleanup(); }
});

test('regression check: the base check at merge time runs it again (#109 AC20)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [['lib.js', 'module.exports = (a, b) => a + b;\n'], ['test/add.test.js', ADD_FAILS]], {
      main: [['lib.js', "module.exports = require('./impl.js');\n"], ['impl.js', RG_SUB]],
    });
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.equal(present(present(r.state(id).lastGate).regression).rule, 'reproduced');
    passAllReviews(r, id);
    onMain(r, 'impl.js', 'module.exports = (a, b) => a + b;\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Base check FAILED/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.round], ['build', 2]);
    assert.ok(jobText(r, id, 'base-1.md').split(/\r?\n/).some((l) => l.startsWith('- Regression check (passes-on-base):')), jobText(r, id, 'base-1.md'));
  } finally { r.cleanup(); }
});

test('regression check: a gate that stops before its checks runs no regression check (#109 AC33)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    rmSync(join(r.root, 'factory', 'jobs', id, 'pr.md'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.split(/\r?\n/).some((l) => l.startsWith('- The pull request description (pr.md in the job folder) is missing')), gate);
    assert.equal(gate.split(/\r?\n/).includes('## Regression test'), false);
    assert.deepEqual(mustFix(gate), []);
    assert.equal(Object.hasOwn(present(r.state(id).lastGate), 'regression'), false);
    assert.deepEqual(rgLogs(r, id), []);
    assert.equal(existsSync(rgBase(r, id)), false);
  } finally { r.cleanup(); }
});

test('regression check: a regression log that cannot be written stops the gate with an error (#109 AC34)', () => {
  const r = makeRepo(RG_CONFIG);
  try {
    const id = regressionJob(r, [RG_FIX, ['test/add.test.js', ADD_PASSES]]);
    mkdirSync(join(r.root, 'factory', 'jobs', id, 'gate-1-regression-base.log'));
    const res = r.job('gate', id);
    assert.equal(res.code, 1, res.out);
    assert.ok(res.out.includes('ERROR: Could not write gate-1-regression-base.log in the job folder (EISDIR).'), res.out);
    assert.equal(r.state(id).stage, 'gate');
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'gate-1.md')), false);
    assert.equal(existsSync(rgBase(r, id)), false);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- code growth (#110)

// The regression check, test by test: with node --test TAP output, the gate names the tests that reproduce the bug, and
// warns when the base run failed only because a test never ran there.
const RG_TAP = { regression: { cmd: 'node --test --test-reporter=tap {files}' } };
const SUM_TEST = `${RG_HEAD}const sum = require('../sum.js');\ntest('sums', () => assert.equal(sum([1, 2]), 3));\n`;

test('regression check by test: the gate names the test that fails on the base and passes on the branch', () => {
  const r = makeRepo(RG_TAP);
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- Reproduced by: "adds"\n'), gate);
    assert.deepEqual(present(present(r.state(id).lastGate).regression).byTest, { reproduced: 1, missing: 0 });
  } finally { r.cleanup(); }
});

test('regression check by test: a test file that does not load on the base code is a warning, not a reproduction', () => {
  const r = makeRepo(RG_TAP);
  try {
    const id = regressionJob(r, [['sum.js', 'module.exports = (xs) => xs.reduce((a, b) => a + b, 0);\n'], ['test/sum.test.js', SUM_TEST]]);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('WARNING: the regression test files fail on the base code, but no test in them fails there by its own assertion: "sums" did not run on the base code at all'), gate);
    const regression = present(present(r.state(id).lastGate).regression);
    assert.deepEqual([regression.rule, regression.byTest], ['not-reproduced-by-test', { reproduced: 0, missing: 1 }]);
  } finally { r.cleanup(); }
});

test('regression check, whole suite: a command with no {files} runs every test on the base with the branch tests laid over it (#467)', () => {
  const r = makeRepo({ regression: { cmd: 'node --test --test-reporter=tap' } });
  try {
    const id = regressionJob(r, RG_REPRODUCED);
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- Runs the whole suite: on the base code, with the files above laid over it, the tests are compared one by one.\n'), gate);
    assert.ok(gate.includes('- Reproduced by: "adds"\n'), gate);
    assert.deepEqual(present(present(r.state(id).lastGate).regression).byTest, { reproduced: 1, missing: 0 });
  } finally { r.cleanup(); }
});

// Criterion tests: the build note's quoted test names are looked up among the tests the gate's checks ran.
const EV_TEST = `const test = require('node:test');\ntest('splits evenly (#1 AC1)', () => {});\n`;
const EV_CHECKS = { checks: [{ name: 'test', cmd: 'node --test --test-reporter=tap test/split.test.js' }] };
function evidenceJob(r: Repo, note: string) {
  const id = toBuild(r, 'Split evenly');
  specDone(r, id);
  writeAt(worktreeOf(r.state(id)), 'test/split.test.js', EV_TEST);
  r.commit(id, 'test/split.test.js', EV_TEST);
  r.jobFile(id, 'build-1.md', `# Build, round 1\n\n## Acceptance criteria\n- AC1: met. ${note}\n`);
  return id;
}

test('criterion tests: a quoted test that ran and passed proves its criterion, and the gate record keeps the status', () => {
  const r = makeRepo({ ...EV_CHECKS, evidence: 'block' });
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js` ("splits evenly (#1 AC1)").');
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('| AC1 | ran-passed | "splits evenly (#1 AC1)" passed |'), gate);
    assert.ok(gate.includes('  Per-test results: 1 test read from the node --test TAP output: 1 passed, 0 failed, 0 skipped.'), gate);
    assert.deepEqual(present(r.state(id).lastGate).criterionTests, { mode: 'block', readable: true, statuses: { AC1: 'ran-passed' } });
    const proof = JSON.parse(jobText(r, id, 'evidence-1.json'));
    assert.deepEqual([proof.version, proof.round, proof.criteria[0].run, proof.checks[0].tests], [1, 1, 'ran-passed', { source: 'node-tap', pass: 1, fail: 0, skip: 0 }]);
    const body = r.job('pr-preview', id).out;
    assert.ok(body.includes('### Evidence\n\nBuilt from `evidence-1.json`'), body);
    assert.ok(body.includes('| AC1 | tests | "splits evenly (#1 AC1)" passed |'), body);
  } finally { r.cleanup(); }
});

test('criterion tests: with evidence block, a quoted test that never ran fails the gate and the job goes back to build', () => {
  const r = makeRepo({ ...EV_CHECKS, evidence: 'block' });
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js` ("splits fairly").');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- An acceptance criterion is proved by a test that did not run and pass'), gate);
    assert.ok(gate.includes('| AC1 | cited-not-run | "splits fairly" not-run |'), gate);
    assert.ok(gate.includes('These block the gate (evidence: block):'), gate);
    assert.equal(r.state(id).stage, 'build');
  } finally { r.cleanup(); }
});

test('criterion tests: by default (block, #466) a test file cited with no name fails the gate', () => {
  const r = makeRepo(EV_CHECKS);
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js`.');
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('These block the gate (evidence: block):'));
  } finally { r.cleanup(); }
});

test('criterion tests: under evidence: flag a test file cited with no name is a warning and the gate passes', () => {
  const r = makeRepo({ ...EV_CHECKS, evidence: 'flag' });
  try {
    const id = evidenceJob(r, 'Proven by `test/split.test.js`.');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('| AC1 | no-test-named | - |'), gate);
    assert.ok(gate.includes('Warnings, not blocking (evidence: flag):'), gate);
  } finally { r.cleanup(); }
});

const outLines = (res: CommandResult) => res.out.split(/\r?\n/);
const sizedSpec = (added: number | string) => `${FX_SPEC.replace(/\n*$/, '\n')}\n## Size estimate\n- Added: ${added}\n- Removed: 3\n`;
// The line `status <id>` prints directly after its time: line.
function afterTime(r: Repo, id: string) {
  const res = r.job('status', id);
  assert.equal(res.code, 0, res.out);
  const lines = outLines(res);
  const at = lines.findIndex((l) => l.startsWith('time:'));
  assert.ok(at > 0, res.out);
  return lines[at + 1];
}

test('spec-done stores the size estimate, or null and why, on the line after its first; a refusal keeps the last one (#110 AC16)', () => {
  const r = makeRepo();
  try {
    const x = packJob(r, 'Unsized');
    const outX = r.job('spec-done', x);
    assert.equal(outX.code, 0, outX.out);
    assert.deepEqual(outLines(outX).slice(0, 2), ['Spec written. It goes to the spec check next.', 'No size estimate read: no ## Size estimate section.']);
    assert.equal(r.state(x).estimate, null);

    const y = packJob(r, 'Sized', sizedSpec(12));
    const outY = r.job('spec-done', y);
    assert.equal(outY.code, 0, outY.out);
    assert.deepEqual(outLines(outY).slice(0, 2), ['Spec written. It goes to the spec check next.', 'Size estimate: +12 -3.']);
    assert.deepEqual(r.state(y).estimate, { added: 12, removed: 3, specRound: 1 });
    r.jobFile(y, 'grill-1.md', repeatGrill('no'));
    assert.equal(r.job('grill', y, '--result', 'revise').code, 0);
    assert.deepEqual([r.state(y).stage, r.state(y).specRound], ['spec', 2]);

    r.jobFile(y, 'spec.md', '# Spec\n\nNo criteria yet.\n\n## Size estimate\n- Added: 99\n- Removed: 9\n');
    assert.equal(r.job('spec-done', y).code, 1);
    assert.deepEqual(r.state(y).estimate, { added: 12, removed: 3, specRound: 1 }, 'a refused spec stores no estimate');
    r.jobFile(y, 'spec.md', sizedSpec(20));
    const again = r.job('spec-done', y);
    assert.equal(again.code, 0, again.out);
    assert.equal(outLines(again)[1], 'Size estimate: +20 -3.');
    assert.deepEqual(r.state(y).estimate, { added: 20, removed: 3, specRound: 2 });
  } finally { r.cleanup(); }
});

test('spec-done prints the size line after the plan-review sentence when a plan review is ahead (#110 AC16)', () => {
  const r = makeRepo({ specReview: false });
  try {
    const id = toBuild(r, 'Plan first', undefined, 'feature');
    const file = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), planReview: 'always' }));
    const res = r.job('spec-done', id);
    assert.equal(res.code, 0, res.out);
    const [first, second] = outLines(res);
    assert.ok(first !== undefined && second !== undefined, res.out);
    assert.ok(first.endsWith('Waiting for a human to approve the plan.'), first);
    assert.equal(second, 'No size estimate read: no ## Size estimate section.');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor, s.estimate], ['needs-human', 'plan', null]);
  } finally { r.cleanup(); }
});

test("a local merge records the merged tree's size, and status prints the growth line after time: (#110 AC17, AC19)", () => {
  const r = makeRepo();
  try {
    const fresh = toBuild(r, 'Fresh');
    assert.equal(afterTime(r, fresh), 'growth: no gate count yet, no size estimate');
    const id = toApprove(r, 'Add a', 'a.txt', 'a\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged \(factory\)/);
    const s = r.state(id);
    assert.equal(s.stage, 'merged');
    const head = present(s.lastGate).head;
    assert.deepEqual(Object.keys(present(s.repoSize)), ['commit', 'files', 'lines', 'binary', 'at']);
    assert.equal(present(s.repoSize).commit, head);
    const cfg = mergeConfig(DEFAULT_CONFIG, JSON.parse(readFileSync(join(r.root, 'factory', 'factory.config.json'), 'utf8')));
    const empty = execFileSync('git', ['hash-object', '-t', 'tree', '--stdin'], { cwd: r.root, input: '', encoding: 'utf8' }).trim();
    const numstat = execFileSync('git', ['diff', '--numstat', '-z', '--no-renames', empty, head], { cwd: r.root, encoding: 'utf8' });
    const { files, lines, binary } = present(s.repoSize);
    assert.deepEqual({ files, lines, binary }, repoSizeFrom(numstat, cfg));
    const tracked = r.g('ls-tree', '-r', '-z', '--name-only', head).split('\0').filter(Boolean);
    assert.equal(files, tracked.filter((p) => !matchesAny(p, list(dig(cfg, 'slop', 'generated')).map(str))).length);
    const mergedAt = present(s.history.findLast((h) => h.stage === 'merged')).at;
    assert.ok(Date.parse(present(s.repoSize).at) <= Date.parse(present(mergedAt)), `${present(s.repoSize).at} ${mergedAt}`);

    const { added, removed } = present(s.lastGate).stats;
    const net = added - removed;
    const before = jobText(r, id, 'job.json');
    assert.equal(afterTime(r, id), `growth: +${added} -${removed} (net ${net >= 0 ? '+' : ''}${net}), no size estimate`);
    assert.equal(jobText(r, id, 'job.json'), before, 'status writes no job.json');
    assert.deepEqual(JSON.parse(r.job('status', id, '--json').out), r.state(id));
  } finally { r.cleanup(); }
});

test('a merge whose size cannot be measured is still recorded, without a size (#110 AC18)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toApprove(r, 7, 'a.txt', 'a\n');
    const zeros = '0'.repeat(40);
    editJob(r, id, (s) => { present(s.lastGate).head = zeros; });
    h.host({ view: { state: 'MERGED', headRefOid: zeros } });
    // The approver's merge escalates: with the head unknown to git, the job's changed files cannot be listed.
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Escalated to a human/);
    const res = r.job('approve-human', id);
    assert.match(res.out, /Merged \(/);
    const s = r.state(id);
    assert.equal(s.stage, 'merged');
    assert.equal(Object.hasOwn(s, 'repoSize'), false);
  } finally { r.cleanup(); }
});

// ga and gd of GR_JOBS in test/core.test.mjs, as job records: ga is over its estimate by default rules only.
const growthRecord = (id: string, at: string, estimate: Rec, stats: Rec) => ({ ...spendJob(id, null, [], { history: [{ stage: 'build', at: '2026-09-01T00:00:00.000Z' }, { stage: 'merged', at }], estimate, lastGate: { stats } }),
  title: id, risk: 'low', surfaces: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: at });

test('stats reports growth after gapsPerSpecRound, with the growth rules of the config (#110 AC20)', () => {
  const r = makeRepo();
  try {
    for (const job of [growthRecord('ga', '2026-10-05T10:00:00.000Z', { added: 100, removed: 0, specRound: 1 }, { files: 3, added: 400, removed: 350 }),
      growthRecord('gd', '2026-12-03T00:00:00.000Z', { added: 0, removed: 0, specRound: 1 }, { files: 1, added: 150, removed: 0 })]) {
      mkdirSync(join(r.root, 'factory', 'jobs', job.id), { recursive: true });
      r.jobFile(job.id, 'job.json', `${JSON.stringify(job, null, 2)}\n`);
    }
    const records = [r.record('ga'), r.record('gd')];
    const stats = JSON.parse(r.job('stats').out);
    const keys = Object.keys(stats);
    assert.deepEqual(keys.slice(keys.indexOf('gapsPerSpecRound'), keys.indexOf('gapsPerSpecRound') + 3), ['gapsPerSpecRound', 'growth', 'lessons']);
    assert.deepEqual(keys.slice(-7), ['overspend', 'inputTokens', 'context', 'corrections', 'reviewerYield', 'lessonCarry', 'reviewComments']);
    assert.deepEqual(stats.growth, growthStats(records, growthRules(undefined)));
    assert.deepEqual(stats.growth.over.map((o: Rec) => o.id), ['gd', 'ga']);
    const file = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), growth: { overFactor: 5, minExcess: 0 } }));
    const ruled = JSON.parse(r.job('stats').out).growth;
    assert.deepEqual(ruled, growthStats(records, { overFactor: 5, minExcess: 0 }));
    assert.deepEqual(ruled.over.map((o) => o.id), ['gd']);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- the fake tracker drives the lifecycle (#129)

// Fixture FT1: ready ticket 7, ticket 8 waiting on it, ticket 9 claimed by another factory, and closed ticket 10.
const FT1 = {
  next: 100,
  tickets: [
    { id: 7, title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 8, title: 'Add b', body: 'Depends on #7', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 9, title: 'Add c', body: '', url: null, open: true, labels: ['factory', 'factory:running'], comments: [] },
    { id: 10, title: 'Old', body: '', url: null, open: false, labels: ['factory'], comments: [] },
  ],
  calls: [],
};

interface FakeComment extends Rec { body: string }
interface FakeTicket extends Rec { id: string | number; title: string; body: string; labels: string[]; comments: FakeComment[] }
interface FakeCall extends Rec { method: string; args: unknown[] }
/** The fake tracker's file as these tests read it: `{ next, tickets, calls }`, each ticket with its labels and comments. */
interface FakeTracker extends Rec { tickets: FakeTicket[]; calls: FakeCall[] }
const isFakeTicket = (t: unknown): t is FakeTicket => isPlain(t) && (typeof t.id === 'string' || typeof t.id === 'number')
  && typeof t.title === 'string' && typeof t.body === 'string'
  && Array.isArray(t.labels) && t.labels.every((l) => typeof l === 'string')
  && Array.isArray(t.comments) && t.comments.every((c) => isPlain(c) && typeof c.body === 'string');
const isFakeTracker = (s: unknown): s is FakeTracker => isPlain(s)
  && Array.isArray(s.tickets) && s.tickets.every(isFakeTicket)
  && Array.isArray(s.calls) && s.calls.every((c) => isPlain(c) && typeof c.method === 'string' && Array.isArray(c.args));

/** Writes `state` as the repository's fake tracker file when given, and returns the file's state. */
function fakeState(r: Repo, state?: unknown): FakeTracker {
  const file = join(r.root, '.factory', 'fake-tracker.json');
  if (state !== undefined) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(state));
  }
  const read: unknown = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(isFakeTracker(read), `the fake tracker file is { tickets, calls }: ${JSON.stringify(read)}`);
  return read;
}

/** A repository on the fake tracker holding FT1, with GitHub off, so the code host is off and jobs merge locally. */
function fakeRepo() {
  const r = makeRepo({ tracker: { type: 'fake' } });
  fakeState(r, FT1);
  return r;
}

const fakeTicket = (r: Repo, id: string | number) => present(fakeState(r).tickets.find((t) => t.id === id), `ticket ${id}`);
const changeTicket = (r: Repo, id: string | number, change: (t: FakeTicket) => void) => {
  const s = fakeState(r);
  change(present(s.tickets.find((t) => t.id === id), `ticket ${id}`));
  fakeState(r, s);
};
const createFrom7 = (r: Repo) => {
  const created = r.job('create', '7', '--no-setup');
  assert.equal(created.code, 0, created.out);
  return '7-add-a';
};

test('team: two instances on one tracker never build the same ticket, a finished job releases it, and assignedOnly offers only your tickets (#135)', () => {
  const team = { tracker: { type: 'fake' }, team: { claim: true } };
  const a = makeRepo(team);
  const b = makeRepo(team);
  // Both checkouts read one tracker: copy its state across after each command, as a shared tracker would be.
  const share = (from: Repo, to: Repo) => fakeState(to, fakeState(from));
  try {
    a.env.FACTORY_INSTANCE = 'alice-laptop';
    b.env.FACTORY_INSTANCE = 'bob-desk';
    fakeState(a, { ...FT1, tickets: FT1.tickets.map((x) => ({ ...x, comments: [] })) });
    const id = createFrom7(a);
    assert.deepEqual(present(a.state(id).claim).instance, 'alice-laptop');
    const claim = present(fakeTicket(a, 7).comments.at(-2)).body;
    assert.match(claim, /^\*\*Factory\*\* instance `alice-laptop` takes this ticket\.\n\nFactory-Claim: alice-laptop [0-9a-f]{12}$/);
    share(a, b);
    const refused = b.job('create', '7', '--no-setup');
    assert.equal(refused.code, 1);
    assert.match(refused.out, /Ticket #7 is claimed by the factory instance alice-laptop since \S+\. Run queue again\./);
    assert.ok(!existsSync(join(b.root, 'factory', 'jobs')) || readdirSync(join(b.root, 'factory', 'jobs')).length === 0, 'the refused create writes no job');
    // A bad instance name stops the create before it touches the ticket.
    b.env.FACTORY_INSTANCE = 'bob desk';
    assert.match(b.job('create', '7', '--no-setup').out, /FACTORY_INSTANCE must be 1 to 64 letters, digits/);
    b.env.FACTORY_INSTANCE = 'bob-desk';

    assert.equal(a.job('reject', id, '--reason', 'not now').code, 0);
    assert.match(fakeTicket(a, 7).comments.map((c) => c.body).join('\n'), /Factory-Release: alice-laptop [0-9a-f]{12}/);
    share(a, b);
    const taken = createJob(b, '7', '--no-setup').id;
    assert.equal(present(b.state(taken).claim).instance, 'bob-desk', 'a released ticket can be claimed by another instance');

    // Without FACTORY_INSTANCE an instance names itself once and keeps the name.
    delete a.env.FACTORY_INSTANCE;
    fakeState(a, { ...FT1, me: 'alice', tickets: FT1.tickets.map((x) => ({ ...x, comments: [], ...(x.id === 8 ? { body: '', assignee: 'alice' } : {}) })) });
    writeFileSync(join(a.root, 'factory', 'factory.config.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(a.root, 'factory', 'factory.config.json'), 'utf8')), team: { claim: true, assignedOnly: true } }));
    assert.deepEqual(queueOf(a).pendingIssues, [{ number: 8, title: 'Add b' }], 'only the ticket assigned to this person is offered');
    const own = createJob(a, '8', '--no-setup').id;
    const named = readFileSync(join(a.root, '.factory', 'instance'), 'utf8').trim();
    assert.match(named, /^factory-[0-9a-f]{8}$/);
    assert.equal(present(a.state(own).claim).instance, named);
  } finally { a.cleanup(); b.cleanup(); }
});

test('job.mjs stops before any command when the config names an unknown tracker or code host (#129 AC12)', () => {
  for (const [config, line] of [
    [{ tracker: { type: 'linear' } }, 'ERROR: tracker.type must be one of: github, fake, jira, gitlab, azure (it is "linear").'],
    [{ codeHost: { type: 'bitbucket' } }, 'ERROR: codeHost.type must be one of: github, gitlab, azure (it is "bitbucket").'],
  ] satisfies [RepoConfig, string][]) {
    const r = makeRepo(config);
    try {
      const listed = r.job('list');
      assert.deepEqual([listed.code, listed.out.trim()], [1, line]);
      const jobs = join(r.root, 'factory', 'jobs');
      assert.ok(!existsSync(jobs) || readdirSync(jobs).length === 0, 'no job file is written');
    } finally { r.cleanup(); }
  }
});

test('fake tracker: queue lists ready, blocked and claimed tickets, and create claims one (#129 AC20)', () => {
  const r = fakeRepo();
  try {
    const q = queueOf(r);
    assert.deepEqual(q.pendingIssues, [{ number: 7, title: 'Add a' }]);
    assert.deepEqual(q.blockedByDependencies, [{ number: 8, title: 'Add b', waitingOn: [7] }]);
    assert.deepEqual(q.claimedElsewhere, [{ number: 9, title: 'Add c' }]);
    assert.deepEqual(q.startNow, ['node factory/bin/job.mjs create 7']);
    assert.equal(q.warning, undefined);
    assert.deepEqual(fakeState(r).calls, [{ method: 'readyTickets', args: [] }, { method: 'openTicketIds', args: [] }]);

    const id = createFrom7(r);
    const s = r.state(id);
    assert.deepEqual([s.issue, s.url, s.title], [7, null, 'Add a']);
    assert.ok(jobText(r, id, 'issue.md').startsWith('# Add a\n\n(no description)'));
    const added = fakeState(r).calls.slice(2);
    assert.deepEqual(added.slice(0, 2), [{ method: 'ticket', args: [7] }, { method: 'addLabel', args: [7, 'factory:running'] }]);
    assert.equal(added.length, 3);
    assert.deepEqual([present(added[2]).method, present(added[2]).args[0]], ['comment', 7]);
    assert.ok(str(present(added[2]).args[1]).startsWith('**Factory** (job `7-add-a`): picked up. Starting intake.'), str(present(added[2]).args[1]));
    assert.deepEqual(fakeTicket(r, 7).labels, ['factory', 'factory:running']);

    const before = fakeState(r).calls.length;
    const again = queueOf(r);
    assert.deepEqual(again.pendingIssues, []);
    assert.deepEqual(again.blockedByDependencies, [{ number: 8, title: 'Add b', waitingOn: [7] }]);
    assert.deepEqual(again.claimedElsewhere, [{ number: 9, title: 'Add c' }]);
    assert.ok(!fakeState(r).calls.slice(before).some((c) => c.method === 'ticketStatus'));
  } finally { r.cleanup(); }
});

test('fake tracker: a trusted ticket comment answers a waiting job, an untrusted one does not (#129 AC21)', () => {
  const r = fakeRepo();
  try {
    const id = createFrom7(r);
    assert.equal(r.job('block', id, '--reason', 'Need a decision').code, 0);
    assert.ok(fakeTicket(r, 7).labels.includes('factory:needs-human'));
    assert.ok(present(fakeTicket(r, 7).comments.at(-1)).body.startsWith('**Factory** (job `7-add-a`): needs a human. Need a decision'));

    const say = (cid: string, author: string, role: string) => changeTicket(r, 7, (t) => t.comments.push({ id: cid, body: '/factory reject not wanted', createdAt: new Date().toISOString(), author, role }));
    say('u1', 'mallory', 'NONE');
    assert.equal(queueOf(r).fromTracker, undefined);
    assert.equal(r.state(id).stage, 'needs-human');

    say('t1', 'ann', 'OWNER');
    assert.deepEqual(queueOf(r).fromTracker, [{ job: id, by: 'ann', action: 'reject', ok: true, result: 'Rejected.' }]);
    assert.deepEqual([r.state(id).stage, r.state(id).trackerSeen], ['rejected', 't1']);
    const seven = fakeTicket(r, 7);
    assert.deepEqual([seven.labels, seven.open], [[], true]);
    assert.ok(present(seven.comments.at(-1)).body.startsWith('**Factory** (job `7-add-a`): rejected. not wanted'), present(seven.comments.at(-1)).body);

    changeTicket(r, 7, (t) => { t.labels = ['factory', 'factory:running']; });
    const before = fakeState(r).calls.length;
    const claimed = queueOf(r);
    assert.deepEqual(fakeState(r).calls.slice(before).filter((c) => c.method === 'ticketStatus'), [{ method: 'ticketStatus', args: [7] }]);
    assert.deepEqual(claimed.claimedElsewhere, [{ number: 7, title: 'Add a' }, { number: 9, title: 'Add c' }]);
    assert.deepEqual(claimed.pendingIssues, []);

    changeTicket(r, 7, (t) => { t.labels = ['factory']; });
    assert.deepEqual(queueOf(r).pendingIssues, [{ number: 7, title: 'Add a' }]);
  } finally { r.cleanup(); }
});

test('fake tracker: an intake reject removes the labels and says why (#129 AC22)', () => {
  const r = fakeRepo();
  try {
    const id = createFrom7(r);
    r.jobFile(id, 'intake.md', '# Intake\n');
    const before = fakeState(r).calls.length;
    assert.equal(r.job('intake', id, '--decision', 'reject', '--reason', 'out of scope').code, 0);
    const added = fakeState(r).calls.slice(before);
    assert.deepEqual(added.map((c) => [c.method, c.args[0], c.method === 'comment' ? '' : c.args[1]]), [
      ['removeLabel', 7, 'factory:running'],
      ['removeLabel', 7, 'factory:needs-human'],
      ['comment', 7, ''],
      ['removeLabel', 7, 'factory'],
    ]);
    assert.ok(str(present(added[2]).args[1]).startsWith('**Factory** (job `7-add-a`): rejected at intake. out of scope'), str(present(added[2]).args[1]));
    assert.deepEqual(fakeTicket(r, 7).labels, []);
  } finally { r.cleanup(); }
});

test('fake tracker: a split files its children on the tracker in dependency order (#129 AC23)', () => {
  const r = fakeRepo();
  try {
    const id = createFrom7(r);
    r.jobFile(id, 'tickets.json', JSON.stringify([tk('api', 'Billing API'), tk('ui', 'Billing page', ['api'])]));
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const state = fakeState(r);
    const [api, ui] = [101, 102].map((n) => present(state.tickets.find((t) => t.id === n), `ticket ${n}`));
    assert.ok(api && ui);
    assert.deepEqual([api.title, api.labels, api.body], ['Billing API', ['factory'], `${TICKET_BODY}\n\n---\nPart of #7.`]);
    assert.equal(ui.title, 'Billing page');
    assert.ok(ui.body.endsWith('Part of #7.\nDepends on #101'), ui.body);
    assert.equal(state.next, 102);
    assert.deepEqual([r.state(id).children, r.state(id).stage], [{ api: 101, ui: 102 }, 'split']);
    assert.deepEqual(fakeTicket(r, 7).labels, []);
    assert.ok(present(fakeTicket(r, 7).comments.at(-1)).body.startsWith('**Factory** (job `7-add-a`): too big for one job, so it was split into #101, #102.'));
  } finally { r.cleanup(); }
});

// A Jira-style fake tracker: keys instead of numbers, and one numeric ticket beside them (#373).
const FT_KEYS = {
  next: 100,
  keyPrefix: 'PROJ',
  tickets: [
    { id: 'PROJ-10', title: 'Add d', body: 'Depends on PROJ-7 and #3', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 'PROJ-7', title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 'PROJ-9', title: 'Add c', body: '', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 3, title: 'Old style', body: '', url: null, open: true, labels: ['factory'], comments: [] },
  ],
  calls: [],
};

test('fake tracker: a ticket with a key runs through the lifecycle as a numbered one does (#373)', () => {
  const r = makeRepo({ tracker: { type: 'fake' } });
  try {
    fakeState(r, FT_KEYS);
    const q = queueOf(r);
    // Numbers first, then keys by project and number; PROJ-10 waits on PROJ-7 and #3, both open.
    assert.deepEqual(q.pendingIssues, [{ number: 3, title: 'Old style' }, { number: 'PROJ-7', title: 'Add a' }, { number: 'PROJ-9', title: 'Add c' }]);
    assert.deepEqual(q.blockedByDependencies, [{ number: 'PROJ-10', title: 'Add d', waitingOn: ['PROJ-7', 3] }]);
    assert.ok(q.startNow.includes('node factory/bin/job.mjs create PROJ-7'), JSON.stringify(q.startNow));

    for (const bad of ['proj-7', '0', 'PROJ-', '#PROJ-7', 'PROJ-07']) {
      const refused = r.job('create', bad, '--no-setup');
      assert.equal(refused.code, 1, bad);
      assert.match(refused.out, /Usage: create/, bad);
    }
    const created = r.job('create', 'PROJ-7', '--no-setup');
    assert.equal(created.code, 0, created.out);
    const id = 'PROJ-7-add-a';
    assert.deepEqual([r.state(id).issue, r.state(id).title], ['PROJ-7', 'Add a']);
    assert.equal(JSON.parse(readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8')).issue, 'PROJ-7');
    assert.match(r.job('create', 'PROJ-7', '--no-setup').out, /Job already exists for issue PROJ-7\./);
    const status = r.job('status', 'PROJ-7');
    assert.ok(status.code === 0 && status.out.includes(id), 'a key finds its job as an issue number does');
    assert.deepEqual(present(fakeState(r).tickets.find((t) => t.id === 'PROJ-7')).labels, ['factory', 'factory:running']);

    // A split files keyed children and names them by key.
    r.jobFile(id, 'tickets.json', JSON.stringify([tk('api', 'Billing API'), tk('ui', 'Billing page', ['api'])]));
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const state = fakeState(r);
    const ui = present(state.tickets.find((t) => t.id === 'PROJ-102'), 'ticket PROJ-102');
    assert.ok(ui.body.endsWith('Part of PROJ-7.\nDepends on PROJ-101'), ui.body);
    assert.deepEqual(state.tickets.filter((t) => t.parent !== undefined).map((t) => [t.id, t.parent]), [['PROJ-101', 'PROJ-7'], ['PROJ-102', 'PROJ-7']], 'each child is filed under its parent');
    assert.deepEqual(r.state(id).children, { api: 'PROJ-101', ui: 'PROJ-102' });
    assert.ok(present(present(state.tickets.find((t) => t.id === 'PROJ-7')).comments.at(-1)).body.includes('split into PROJ-101, PROJ-102.'));

    // A numbered ticket still stores a number.
    const old = r.job('create', '#3', '--no-setup');
    assert.equal(old.code, 0, old.out);
    assert.equal(r.state('3-old-style').issue, 3);
  } finally { r.cleanup(); }
});

// A Jira stand-in for job tests (FACTORY_JIRA): comments come from STUB_COMMENTS, every search finds nothing, and any
// other request gets an empty object. It logs each request to STUB_LOG.
const JIRA_JOB_STUB = `const fs = require('fs');
const req = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(req) + '\\n');
const comments = JSON.parse(fs.readFileSync(process.env.STUB_COMMENTS, 'utf8'));
const body = req.url.includes('/comment?') ? { comments, total: comments.length } : req.url.includes('/search/') ? { issues: [] } : {};
process.stdout.write(JSON.stringify({ status: 200, body }));
`;

test('jira: queue acts on a ticket comment only from a listed account (#375)', () => {
  const r = makeRepo({ tracker: { type: 'fake' } });
  try {
    fakeState(r, { next: 100, keyPrefix: 'PROJ', tickets: [{ id: 'PROJ-7', title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] });
    assert.equal(r.job('create', 'PROJ-7', '--no-setup').code, 0);
    const id = 'PROJ-7-add-a';
    assert.equal(r.job('block', id, '--reason', 'Need a decision').code, 0);
    // The same job, now on Jira: only the config and the environment change.
    const cfgFile = join(r.root, 'factory', 'factory.config.json');
    const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
    const onJira = (trusted: string[] | null) => writeFileSync(cfgFile, JSON.stringify({ ...cfg, tracker: { type: 'jira', jira: { baseUrl: 'https://example.atlassian.net', project: 'PROJ', ...(trusted ? { trusted } : {}) } } }));
    const dir = join(r.root, '.factory');
    writeFileSync(join(dir, 'jira-stub.cjs'), JIRA_JOB_STUB);
    Object.assign(r.env, { FACTORY_JIRA: join(dir, 'jira-stub.cjs'), STUB_LOG: join(dir, 'jira-log.jsonl'), STUB_COMMENTS: join(dir, 'jira-comments.json'), FACTORY_JIRA_EMAIL: 'bot', FACTORY_JIRA_TOKEN: 'secret' });
    const later = new Date(Date.now() + 60_000).toISOString().replace('Z', '+0000');
    const say = (id2: string, accountId: string) => writeFileSync(str(r.env.STUB_COMMENTS), JSON.stringify([{ id: id2, author: { accountId, emailAddress: 'x@example.com' }, created: later, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '/factory reject not wanted' }] }] } }]));

    say('201', 'acc-mallory');
    onJira(['acc-ann']);
    assert.equal(queueOf(r).fromTracker, undefined, 'an unlisted account is ignored');
    onJira(null);
    say('202', 'acc-ann');
    assert.equal(queueOf(r).fromTracker, undefined, 'with no list, nobody is trusted');
    assert.equal(r.state(id).stage, 'needs-human');
    assert.ok(readFileSync(str(r.env.STUB_LOG), 'utf8').includes('/rest/api/3/issue/PROJ-7/comment?'), 'the comments were read');

    onJira(['acc-ann']);
    const [acted] = list(queueOf(r).fromTracker);
    assert.deepEqual([dig(acted, 'job'), dig(acted, 'by'), dig(acted, 'action')], [id, 'acc-ann', 'reject']);
    assert.equal(r.state(id).trackerSeen, '202');
    assert.ok(!JSON.stringify(r.state(id)).includes('x@example.com'), 'no email reaches job state');
  } finally { r.cleanup(); }
});

test('fake tracker: the pull request is linked to the ticket, and the merge closes it; a failing resolve leaves the job merged (#378)', () => {
  for (const failing of [false, true]) {
    const r = makeRepo({ tracker: { type: 'fake' } });
    const h = makeHost(r);
    try {
      fakeState(r, { next: 100, keyPrefix: 'PROJ', tickets: [{ id: 'PROJ-7', title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] });
      const { id } = createJob(r, 'PROJ-7', '--no-setup');
      const url = 'https://example.invalid/o/r/pull/7';
      if (!failing) {
        mergeJob(r, id, 'a.txt');
      } else {
        // The ticket disappears from the tracker before the merge, so resolve fails.
        r.jobFile(id, 'intake.md', '# Intake\n');
        assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine').code, 0);
        r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
        specDone(r, id);
        r.commit(id, 'a.txt', 'a.txt\n');
        assert.match(r.job('gate', id).out, /Gate PASSED/);
        passAllReviews(r, id);
        const s = fakeState(r);
        fakeState(r, { ...s, tickets: [] });
        const merged = r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
        assert.match(merged.out, /Merged/);
        assert.match(merged.out, /Could not mark the ticket done on ticket PROJ-7: No ticket PROJ-7 in the fake tracker\./);
        assert.equal(r.state(id).stage, 'merged');
        continue;
      }
      assert.equal(r.state(id).stage, 'merged');
      const s = fakeState(r);
      const ticket = present(s.tickets.find((x) => x.id === 'PROJ-7'), 'ticket PROJ-7');
      assert.deepEqual([ticket.open, ticket.pulls], [false, [url]]);
      const linked = s.calls.filter((c) => c.method === 'linkPull');
      assert.deepEqual(linked, [{ method: 'linkPull', args: ['PROJ-7', { url, number: 7, title: 'Add a (PROJ-7)' }] }]);
      assert.deepEqual(s.calls.filter((c) => c.method === 'resolve'), [{ method: 'resolve', args: ['PROJ-7', { url }] }]);
      assert.ok(h.log().includes('Refs PROJ-7'), 'the pull request body refers to the key');
      assert.ok(!/Closes #/.test(h.log()), 'and never says Closes');
    } finally { r.cleanup(); }
  }
});

// Jira for a whole job (#379): one issue PROJ-1 whose status, labels, comments and links live in STUB_JIRA_STATE.
const JIRA_FLOW_STUB = `const fs = require('fs');
const file = process.env.STUB_JIRA_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const req = JSON.parse(fs.readFileSync(0, 'utf8'));
const path = new URL(req.url).pathname;
st.log.push(req.method + ' ' + path);
const category = () => ({ statusCategory: { key: st.done ? 'done' : 'indeterminate' } });
let body = {};
if (req.method === 'GET' && path === '/rest/api/3/issue/PROJ-1') body = { key: 'PROJ-1', fields: { summary: 'Add a', description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Please add a.' }] }] }, labels: st.labels, status: category() } };
if (req.method === 'PUT' && path === '/rest/api/3/issue/PROJ-1') for (const op of req.body.update.labels) st.labels = op.add ? [...new Set([...st.labels, op.add])] : st.labels.filter((l) => l !== op.remove);
if (req.method === 'POST' && path.endsWith('/comment')) st.comments.push(req.body.body);
if (req.method === 'POST' && path.endsWith('/remotelink')) st.links[req.body.globalId] = req.body.object;
if (req.method === 'GET' && path.endsWith('/transitions')) body = { transitions: [{ id: '31', name: 'Done', to: { statusCategory: { key: 'done' } } }] };
if (req.method === 'POST' && path.endsWith('/transitions')) st.done = req.body.transition.id === '31';
if (path.endsWith('/search/jql')) body = { issues: [] };
fs.writeFileSync(file, JSON.stringify(st));
process.stdout.write(JSON.stringify({ status: 200, body }));
`;

test('jira: a ready ticket PROJ-1 goes through to merge, linked to its pull request and transitioned to Done (#379)', () => {
  const r = makeRepo({ tracker: { type: 'jira', jira: { baseUrl: 'https://example.atlassian.net', project: 'PROJ' } } });
  const h = makeHost(r);
  try {
    const dir = join(r.root, '.factory');
    mkdirSync(dir, { recursive: true });
    const state = join(dir, 'jira-state.json');
    writeFileSync(join(dir, 'jira-flow.cjs'), JIRA_FLOW_STUB);
    writeFileSync(state, JSON.stringify({ log: [], labels: ['factory'], comments: [], links: {}, done: false }));
    Object.assign(r.env, { FACTORY_JIRA: join(dir, 'jira-flow.cjs'), STUB_JIRA_STATE: state, FACTORY_JIRA_EMAIL: 'bot', FACTORY_JIRA_TOKEN: 'secret' });
    const { id } = createJob(r, 'PROJ-1', '--no-setup');
    assert.equal(id, 'PROJ-1-add-a');
    assert.ok(readFileSync(join(r.root, 'factory', 'jobs', id, 'issue.md'), 'utf8').includes('Please add a.'));
    let s = JSON.parse(readFileSync(state, 'utf8'));
    assert.deepEqual(s.labels, ['factory', 'factory:running'], 'the ticket is claimed with a Jira label');
    mergeJob(r, id, 'a.txt');
    s = JSON.parse(readFileSync(state, 'utf8'));
    assert.equal(r.state(id).stage, 'merged');
    assert.deepEqual(s.links, { 'factory-pull:https://example.invalid/o/r/pull/7': { url: 'https://example.invalid/o/r/pull/7', title: 'Add a (PROJ-1)' } });
    assert.equal(s.done, true, 'the issue is transitioned to Done');
    assert.ok(!s.labels.includes('factory:running'), 'the running label is gone');
    assert.ok(s.comments.length >= 2 && s.comments.every((c: Rec) => c.type === 'doc'), 'the factory commented in ADF');
    assert.ok(h.log().includes('Refs PROJ-1') && !/Closes #/.test(h.log()));
  } finally { r.cleanup(); }
});

// GitLab for a whole job (#131): issue 7 and merge request 3, whose state lives in STUB_GLAB_STATE. The merge request's
// head is the bare origin's factory branch, and a merge succeeds only at that sha.
const GLAB_FLOW_STUB = `const fs = require('fs');
const { execFileSync } = require('child_process');
const file = process.env.STUB_GLAB_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
const input = fs.readFileSync(0, 'utf8');
const body = input ? JSON.parse(input) : {};
const [method, path] = [args[2], args[3]];
st.log.push(method + ' ' + path);
const tip = execFileSync('git', ['for-each-ref', '--format=%(objectname)', 'refs/heads/factory/'], { cwd: process.env.STUB_GLAB_ORIGIN, encoding: 'utf8' }).trim();
let out = {};
if (path === 'projects/:id/issues/7' && method === 'GET') out = { iid: 7, title: 'Add a', description: 'Please add a.', labels: st.labels, state: st.closed ? 'closed' : 'opened', web_url: 'https://gitlab.example/o/r/-/issues/7' };
if (path === 'projects/:id/issues/7' && method === 'PUT') {
  if (body.add_labels) st.labels = [...new Set([...st.labels, body.add_labels])];
  if (body.remove_labels) st.labels = st.labels.filter((l) => l !== body.remove_labels);
  if (body.state_event === 'close') st.closed = true;
}
if (path.endsWith('/notes') && method === 'POST') st.notes.push(body.body);
if (path.endsWith('/notes') || path.endsWith('/members/all') || path === 'projects/:id/issues') out = [];
if (path === 'projects/:id/merge_requests') { st.mr = body; out = { iid: 3, web_url: 'https://gitlab.example/o/r/-/merge_requests/3' }; }
if (path === 'projects/:id/merge_requests/3' && method === 'GET') out = { iid: 3, state: st.merged ? 'merged' : 'opened', sha: tip, has_conflicts: false, detailed_merge_status: 'mergeable', head_pipeline: { id: 1, status: 'success' } };
if (path === 'projects/:id/merge_requests/3/merge') {
  if (body.sha !== tip) { fs.writeFileSync(file, JSON.stringify(st)); process.stderr.write('glab: 409 SHA does not match HEAD'); process.exit(1); }
  st.merged = true;
  st.mergeBody = body;
}
fs.writeFileSync(file, JSON.stringify(st));
process.stdout.write(JSON.stringify(out));
`;

test('gitlab: issue 7 becomes a reviewed merge request through the factory, merged at the reviewed head (#131)', () => {
  const r = makeRepo({ tracker: { type: 'gitlab' }, codeHost: { type: 'gitlab' } });
  const h = makeHost(r);
  try {
    const dir = join(r.root, '.factory');
    mkdirSync(dir, { recursive: true });
    const state = join(dir, 'glab-state.json');
    writeFileSync(join(dir, 'glab-flow.cjs'), GLAB_FLOW_STUB);
    writeFileSync(state, JSON.stringify({ log: [], labels: ['factory'], notes: [], closed: false, merged: false }));
    delete r.env.FACTORY_NO_GLAB;
    Object.assign(r.env, { FACTORY_GLAB: join(dir, 'glab-flow.cjs'), STUB_GLAB_STATE: state, STUB_GLAB_ORIGIN: h.origin });
    const { id } = createJob(r, '7', '--no-setup');
    assert.equal(id, '7-add-a');
    let s = JSON.parse(readFileSync(state, 'utf8'));
    assert.deepEqual(s.labels, ['factory', 'factory:running'], 'the issue is claimed');
    mergeJob(r, id, 'a.txt');
    s = JSON.parse(readFileSync(state, 'utf8'));
    const job = r.state(id);
    assert.deepEqual([job.stage, present(job.pr).number, present(job.pr).url], ['merged', 3, 'https://gitlab.example/o/r/-/merge_requests/3']);
    assert.deepEqual([s.mr.source_branch, s.mr.target_branch, s.mr.title], [job.branch, 'main', 'Add a (#7)']);
    assert.match(s.mr.description, /Closes #7/);
    assert.deepEqual([s.merged, s.mergeBody.sha, s.mergeBody.squash], [true, present(job.lastGate).head, true], 'merged at the reviewed head');
    assert.equal(s.closed, true, 'resolve closes the issue, since the stub does not act on Closes #7');
    assert.ok(!s.labels.includes('factory:running'));
    assert.ok(s.notes.some((n: string) => n.includes('merged')), 'the factory commented on the issue');
    assert.equal(h.log(), '', 'gh was never called');
  } finally { r.cleanup(); }
});

// Azure DevOps for a whole job (#132): work item 7 and pull request 5, whose state lives in STUB_AZ_STATE. The pull
// request's head is the bare origin's factory branch, and completing it succeeds only at that commit.
const AZURE_FLOW_STUB = `const fs = require('fs');
const { execFileSync } = require('child_process');
const file = process.env.STUB_AZ_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const req = JSON.parse(fs.readFileSync(0, 'utf8'));
const path = new URL(req.url).pathname;
st.log.push(req.method + ' ' + path);
const tip = execFileSync('git', ['for-each-ref', '--format=%(objectname)', 'refs/heads/factory/'], { cwd: process.env.STUB_AZ_ORIGIN, encoding: 'utf8' }).trim();
const item = () => ({ id: 7, fields: { 'System.Title': 'Add a', 'System.Description': '<div>Please add a.</div>', 'System.Tags': st.tags.join('; '), 'System.State': st.state, 'System.WorkItemType': 'Task' }, relations: st.relations });
let body = {};
if (path.endsWith('/workitemtypes')) body = { value: [{ name: 'Task', states: [{ name: 'To Do', category: 'Proposed' }, { name: 'Done', category: 'Completed' }] }] };
if (path.endsWith('/workitems/7') && req.method === 'GET') body = item();
if (path.endsWith('/workitems/7') && req.method === 'PATCH') for (const op of req.body) {
  if (op.path === '/fields/System.Tags') st.tags = op.value.split(';').map((x) => x.trim()).filter(Boolean);
  if (op.path === '/fields/System.State') st.state = op.value;
  if (op.path === '/relations/-') st.relations.push(op.value);
}
if (path.endsWith('/comments') && req.method === 'POST') st.comments.push(req.body.text);
if (path.endsWith('/comments') && req.method === 'GET') body = { comments: [] };
if (path.endsWith('/wiql')) body = { workItems: [] };
if (path.endsWith('/pullrequests') && req.method === 'POST') { st.pr = req.body; body = { pullRequestId: 5, repository: { project: { id: 'p-1' } } }; }
if (path.endsWith('/pullrequests/5') && req.method === 'PATCH' && req.body.status === 'completed') {
  if (req.body.lastMergeSourceCommit.commitId !== tip) { fs.writeFileSync(file, JSON.stringify(st)); process.stdout.write(JSON.stringify({ status: 409, body: { message: 'TF401192: the source branch moved' } })); process.exit(0); }
  st.completed = req.body;
}
if (path.endsWith('/pullrequests/5') && req.method === 'GET') body = { pullRequestId: 5, status: st.completed ? 'completed' : 'active', mergeStatus: 'succeeded', lastMergeSourceCommit: { commitId: tip }, repository: { project: { id: 'p-1' } }, reviewers: [] };
if (path.endsWith('/policy/evaluations')) body = { value: [{ status: 'approved', configuration: { isBlocking: true, isEnabled: true, type: { displayName: 'Build' } } }] };
fs.writeFileSync(file, JSON.stringify(st));
process.stdout.write(JSON.stringify({ status: 200, body }));
`;

test('azure: work item 7 becomes a reviewed Azure Repos pull request, completed at the reviewed head (#132)', () => {
  const r = makeRepo({ tracker: { type: 'azure' }, codeHost: { type: 'azure' }, azure: { organization: 'https://dev.azure.com/acme', project: 'Shop', repository: 'shop' } });
  const h = makeHost(r);
  try {
    const dir = join(r.root, '.factory');
    mkdirSync(dir, { recursive: true });
    const state = join(dir, 'az-state.json');
    writeFileSync(join(dir, 'az-flow.cjs'), AZURE_FLOW_STUB);
    writeFileSync(state, JSON.stringify({ log: [], tags: ['factory'], state: 'To Do', relations: [], comments: [], pr: null, completed: null }));
    Object.assign(r.env, { FACTORY_AZURE: join(dir, 'az-flow.cjs'), STUB_AZ_STATE: state, STUB_AZ_ORIGIN: h.origin, FACTORY_AZURE_TOKEN: 'token' });
    const { id } = createJob(r, '7', '--no-setup');
    assert.equal(id, '7-add-a');
    assert.ok(readFileSync(join(r.root, 'factory', 'jobs', id, 'issue.md'), 'utf8').includes('Please add a.'), 'the HTML description is read as text');
    let s = JSON.parse(readFileSync(state, 'utf8'));
    assert.deepEqual(s.tags, ['factory', 'factory:running'], 'the work item is claimed with a tag');
    mergeJob(r, id, 'a.txt');
    s = JSON.parse(readFileSync(state, 'utf8'));
    const job = r.state(id);
    const url = 'https://dev.azure.com/acme/Shop/_git/shop/pullrequest/5';
    assert.deepEqual([job.stage, present(job.pr).number, present(job.pr).url], ['merged', 5, url]);
    assert.deepEqual([s.pr.sourceRefName, s.pr.targetRefName, s.pr.title], [`refs/heads/${job.branch}`, 'refs/heads/main', 'Add a (#7)']);
    assert.deepEqual([s.completed.lastMergeSourceCommit.commitId, s.completed.completionOptions.mergeStrategy], [present(job.lastGate).head, 'squash'], 'completed at the reviewed head');
    assert.deepEqual(s.relations, [{ rel: 'Hyperlink', url, attributes: { comment: 'Pull request' } }], 'the work item links its pull request');
    assert.equal(s.state, 'Done', 'resolve moves the work item to its Completed state');
    assert.ok(!s.tags.includes('factory:running'));
    assert.ok(s.comments.some((c: string) => c.includes('merged')), 'the factory commented in markdown');
    assert.equal(h.log(), '', 'gh was never called');
  } finally { r.cleanup(); }
});

const RELEASE = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/release.mjs');
/** Runs release.mjs in the test repository. */
const release = (r: Repo, ...args: string[]) => {
  const out = spawnSync(process.execPath, [RELEASE, ...args], { cwd: r.root, encoding: 'utf8', env: commandEnv(r.root, r.env) });
  return { code: out.status, out: `${out.stdout}${out.stderr}` };
};
/** Drives a job from intake to merged as `type`, committing one file. */
function mergeAs(r: Repo, id: string, file: string, type: string) {
  r.jobFile(id, 'intake.md', '# Intake\n');
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', type, '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine').code, 0);
  if (r.state(id).stage === 'design') { r.jobFile(id, 'design.md', '# Design\n'); assert.equal(r.job('design-done', id).code, 0); }
  r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
  reviseSpec(r, id);
  const done = r.job('spec-done', id);
  assert.equal(done.code, 0, done.out);
  specDone(r, id);
  r.commit(id, file, `${file}\n`);
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  passAllReviews(r, id);
  if (r.state(id).stage === 'approve') assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged/);
  if (r.state(id).stage === 'needs-human') assert.match(r.job('approve-human', id).out, /Merged/);
  assert.equal(r.state(id).stage, 'merged');
}

test('release: cut takes the merged jobs no release took, versions them by type, and tags the base with notes that name each job (#142)', () => {
  const r = makeRepo();
  try {
    assert.match(release(r, 'cut').out, /Nothing to release/);
    const feature = createJob(r, '--title', 'Add a', '--no-setup').id;
    mergeAs(r, feature, 'a.txt', 'feature');
    const chore = createJob(r, '--title', 'Tidy b', '--no-setup').id;
    mergeAs(r, chore, 'b.txt', 'chore');
    const dry = release(r, 'cut', '--dry-run');
    assert.match(dry.out, /^Would release v0\.1\.0 with 2 job\(s\)/);
    assert.equal(r.g('tag', '--list').trim(), '', 'a dry run tags nothing');
    const first = release(r, 'cut');
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, new RegExp(`^Released v0\\.1\\.0 at \\w+ \\(main\\) with 2 job\\(s\\): ${feature}, ${chore}\\.`));
    const message = r.g('tag', '-l', '--format=%(contents)', 'v0.1.0');
    assert.match(message, /^# v0\.1\.0 \(\d{4}-\d{2}-\d{2}\)\n\n## Features\n\n- Add a: job `/);
    assert.ok(message.includes(`## Chores\n\n- Tidy b: job \`${chore}\``), message);
    assert.ok(message.trimEnd().endsWith(`Factory-Job: ${feature}\nFactory-Job: ${chore}`), message);
    assert.equal(r.g('rev-parse', 'v0.1.0^{commit}').trim(), r.g('rev-parse', 'main').trim(), 'the tag is on the base branch tip');
    assert.equal(readFileSync(join(r.root, '.factory', 'releases', 'v0.1.0.md'), 'utf8'), message.replace(/\n+$/, '\n'));
    assert.match(release(r, 'cut').out, /Nothing to release: every merged job is in a release\./);
    const fix = createJob(r, '--title', 'Rework c', '--no-setup').id;
    mergeAs(r, fix, 'c.txt', 'refactor');
    assert.match(release(r, 'cut').out, new RegExp(`^Released v0\\.1\\.1 .* with 1 job\\(s\\): ${fix}\\.`), 'a change that is not a feature makes a patch release');
    assert.match(release(r, 'cut', '--bump', 'huge').out, /--bump must be one of: major, minor, patch\./);
    assert.deepEqual(release(r, 'list').out.trim().split('\n'), ['v0.1.0: 2 job(s)', 'v0.1.1: 1 job(s)']);
  } finally { r.cleanup(); }
});

test('release: with a host the tag is pushed and the release published on it, linking the pull request (#142)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const { id } = createJob(r, '7', '--no-setup');
    mergeJob(r, id, 'a.txt');
    // The host merged the pull request; main on origin is where a host merge lands.
    r.g('push', '-q', 'origin', 'main');
    const before = h.log().length;
    const out = release(r, 'cut', '--bump', 'major');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Released v1\.0\.0 at \w+ \(main\) with 1 job\(s\)/);
    assert.match(out.out, /The tag is pushed\./);
    assert.equal(r.g('ls-remote', '--tags', h.origin, 'v1.0.0').split('\t')[1]?.trim(), 'refs/tags/v1.0.0');
    const sent = h.log().slice(before);
    assert.ok(sent.startsWith('repo view --json defaultBranchRef\nrelease create v1.0.0 --verify-tag --title v1.0.0 --notes-file -\n'), sent);
    assert.ok(sent.includes(`- Add a (#7): [pull request](https://example.invalid/o/r/pull/7), job \`${id}\``), sent);
  } finally { r.cleanup(); }
});

// The base branch after the remote's default moved (#445): origin holds `trunk` and `old` beside `main`, and the
// checkout's origin/HEAD still points at `old`, as a clone made before the move would.
function staleOriginHead(r: Repo, h: Host, state: Rec) {
  r.g('push', '-q', 'origin', 'main:trunk');
  r.g('push', '-q', 'origin', 'main:old');
  r.g('fetch', '-q', 'origin');
  r.g('remote', 'set-head', 'origin', 'old');
  h.host(state);
}
const MISMATCH_NOTE = (host: string, head: string) => `The base branch is ${host}, the code host's default branch, but origin/HEAD in this checkout points at ${head}. To bring it in step, run: git remote set-head origin ${host}`;

test('base branch: a job from a ticket is cut from the host\'s default branch when origin/HEAD is stale, and says how to fix it (#445 AC6)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    staleOriginHead(r, h, { defaultBranch: 'trunk' });
    const { id, out } = createJob(r, '7', '--no-setup');
    assert.deepEqual([r.state(id).base, r.state(id).baseRef], ['trunk', 'origin/trunk']);
    const lines = out.split(/\r?\n/);
    assert.match(present(lines[0]), /^Created job \S+ on branch factory\/\S+\.$/);
    assert.equal(lines[1], MISMATCH_NOTE('trunk', 'old'));
    assert.ok(h.log().split('\n').includes('repo view --json defaultBranchRef'), h.log());
  } finally { r.cleanup(); }
});

test('base branch: a host with no answer, a refused name or a branch origin lacks falls back to origin/HEAD without a word (#445 AC7)', () => {
  for (const state of [{}, { defaultBranch: '-x' }, { defaultBranch: 'gone' }, { defaultBranch: 'old' }]) {
    const r = makeRepo();
    const h = makeHost(r);
    try {
      staleOriginHead(r, h, state);
      const { id, out } = createJob(r, '7', '--no-setup');
      assert.deepEqual([r.state(id).base, r.state(id).baseRef], ['old', 'origin/old'], JSON.stringify(state));
      assert.ok(!out.split(/\r?\n/).some((l) => l.startsWith('The base branch is')), out);
    } finally { r.cleanup(); }
  }
});

test('base branch: the setting and a local job never ask the host (#445 AC8)', () => {
  const configured = makeRepo({ baseBranch: 'main' });
  const h1 = makeHost(configured);
  try {
    staleOriginHead(configured, h1, { defaultBranch: 'trunk' });
    const { id } = createJob(configured, '7', '--no-setup');
    assert.equal(configured.state(id).base, 'main');
    assert.ok(!h1.log().includes('repo view'), h1.log());
  } finally { configured.cleanup(); }
  const local = makeRepo();
  const h2 = makeHost(local);
  try {
    h2.host({ defaultBranch: 'trunk' });
    const { id } = createJob(local, '--title', 'Local', '--no-setup');
    assert.equal(local.state(id).base, 'main');
    assert.ok(!h2.log().includes('repo view'), h2.log());
  } finally { local.cleanup(); }
});

test('base branch: a release cut tags the host\'s default branch and says so when origin/HEAD is stale (#445 AC9)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const { id } = createJob(r, '7', '--no-setup');
    mergeJob(r, id, 'a.txt');
    r.g('push', '-q', 'origin', 'main');
    r.g('push', '-q', 'origin', 'main:old');
    r.g('fetch', '-q', 'origin');
    r.g('remote', 'set-head', 'origin', 'old');
    h.host({ defaultBranch: 'main' });
    const out = release(r, 'cut', '--bump', 'major');
    assert.equal(out.code, 0, out.out);
    const lines = out.out.split(/\r?\n/);
    const at = lines.findIndex((l) => /^Released v1\.0\.0 at \w+ \(main\) with 1 job\(s\)/.test(l));
    assert.ok(at > 0, out.out);
    assert.equal(lines[at - 1], MISMATCH_NOTE('main', 'old'));
    assert.equal(r.g('rev-parse', 'v1.0.0^{commit}').trim(), r.g('rev-parse', 'origin/main').trim());
  } finally { r.cleanup(); }
});

// A station's scripts, written into the test repository: each appends what it was asked to do to deploys.log, and a
// smoke check fails while a BAD_<station> file exists.
const STATION_SCRIPTS = {
  'deploy.js': "require('fs').appendFileSync('deploys.log', `deploy ${process.argv[2]} ${process.env.FACTORY_RELEASE_TAG}\\n`);\n",
  'smoke.js': "const s = process.argv[2]; if (require('fs').existsSync('BAD_' + s)) { console.log('health check on ' + s + ': 500 from ' + process.cwd()); process.exit(1); }\n",
  'rollback.js': "require('fs').appendFileSync('deploys.log', `rollback to ${process.env.FACTORY_RELEASE_TAG} from ${process.env.FACTORY_FAILED_TAG}\\n`);\n",
};
const STATIONS_CFG = {
  tracker: { type: 'fake' },
  deploy: {
    staging: { deploy: 'node deploy.js staging', smoke: [{ name: 'health', cmd: 'node smoke.js staging', attempts: 1 }] },
    production: { deploy: 'node deploy.js production', smoke: [{ name: 'health', cmd: 'node smoke.js production', attempts: 2, waitSeconds: 0 }], rollback: 'node rollback.js' },
  },
};

test('deploy: a cut goes to staging and is checked there without a human; promote takes a release that passed it to production, and rolls back when production fails (#143, #144)', () => {
  const r = makeRepo(STATIONS_CFG);
  try {
    for (const [name, text] of Object.entries(STATION_SCRIPTS)) writeFileSync(join(r.root, name), text);
    fakeState(r, { next: 100, tickets: [], calls: [] });
    const log = () => readFileSync(join(r.root, 'deploys.log'), 'utf8');
    const first = createJob(r, '--title', 'Add a', '--no-setup').id;
    mergeAs(r, first, 'a.txt', 'chore');
    let out = release(r, 'cut');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Deploying v0\.1\.0 to staging\.\nsmoke check health: passed\.\nv0\.1\.0 is on staging and passed its checks\./);
    out = release(r, 'promote', 'v0.1.0');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /v0\.1\.0 is on production and passed its checks\./);
    assert.match(release(r, 'promote', 'v0.1.0').out, /v0\.1\.0 is already in production\./);
    assert.match(release(r, 'promote', 'v9.9.9').out, /v9\.9\.9 is not a release tag here/);

    // A failing staging check stops the line: a ticket with the evidence, and the release cannot be promoted.
    writeFileSync(join(r.root, 'BAD_staging'), '');
    const second = createJob(r, '--title', 'Add b', '--no-setup').id;
    mergeAs(r, second, 'b.txt', 'chore');
    out = release(r, 'cut');
    assert.equal(out.code, 1, out.out);
    assert.match(out.out, /Deploy of v0\.1\.1 to staging failed at smoke check health\. Filed ticket 101\./);
    let ticket = present(fakeState(r).tickets.find((x) => x.id === 101), 'ticket 101');
    assert.deepEqual(ticket.labels, ['factory:triage']);
    assert.match(ticket.body, /health check on staging: 500 from <root>/, 'the evidence, with the checkout blanked');
    assert.ok(ticket.body.includes(`- \`${second}\``), 'the ticket names the job the release took');
    assert.ok(ticket.body.endsWith('Factory-Source: deploy-staging-v0.1.1'));
    assert.match(release(r, 'promote', 'v0.1.1').out, /v0\.1\.1 has not passed staging\. Deploy it there first: node factory\/bin\/release\.mjs deploy v0\.1\.1/);

    // Fixed on staging, it passes; production fails its check (twice, its attempts), and the factory rolls back.
    rmSync(join(r.root, 'BAD_staging'));
    assert.match(release(r, 'deploy', 'v0.1.1').out, /v0\.1\.1 is on staging and passed its checks\./);
    writeFileSync(join(r.root, 'BAD_production'), '');
    out = release(r, 'promote', 'v0.1.1');
    assert.equal(out.code, 1, out.out);
    assert.match(out.out, /Rolled production back to v0\.1\.0\.\nDeploy of v0\.1\.1 to production failed at smoke check health\. Filed ticket 102\./);
    ticket = present(fakeState(r).tickets.find((x) => x.id === 102), 'ticket 102');
    assert.match(ticket.body, /## Rollback\n\nRolled back to v0\.1\.0\./);
    assert.match(ticket.body, /\(after 2 attempt\(s\)\)/);
    assert.deepEqual(log().trim().split('\n'), [
      'deploy staging v0.1.0', 'deploy production v0.1.0', 'deploy staging v0.1.1', 'deploy staging v0.1.1', 'deploy production v0.1.1', 'rollback to v0.1.0 from v0.1.1',
    ]);
    assert.deepEqual(release(r, 'status').out.trim().split('\n'), ['staging: v0.1.1', 'production: v0.1.0'], 'production still runs the release it rolled back to');
  } finally { r.cleanup(); }
});

test('deploy: a url smoke check retries until it answers 2xx, and a bad deploy block stops every command (#143)', async () => {
  const { createServer } = await import('node:http');
  let calls = 0;
  const server = createServer((req, res) => { calls += 1; res.writeHead(calls === 1 ? 503 : 200); res.end(); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object', 'the server listens on a port');
  const url = `http://127.0.0.1:${address.port}/health`;
  const r = makeRepo({ deploy: { staging: { deploy: 'node -e 0', smoke: [{ name: 'health', url, attempts: 2, waitSeconds: 0 }] } } });
  try {
    const id = createJob(r, '--title', 'Add a', '--no-setup').id;
    mergeAs(r, id, 'a.txt', 'chore');
    assert.match(release(r, 'cut', '--no-deploy').out, /^Released v0\.1\.0/);
    const out = await new Promise<{ code: number | null; text: string }>((done) => {
      const child = spawn(process.execPath, [RELEASE, 'deploy', 'v0.1.0'], { cwd: r.root, env: commandEnv(r.root, r.env) });
      let text = '';
      child.stdout.on('data', (c) => { text += c; });
      child.stderr.on('data', (c) => { text += c; });
      child.on('close', (code) => done({ code, text }));
    });
    assert.equal(out.code, 0, out.text);
    assert.match(out.text, /smoke check health: passed\.\nv0\.1\.0 is on staging and passed its checks\./);
    assert.equal(calls, 2, 'the first answer (503) was retried');
    writeFileSync(join(r.root, 'factory', 'factory.config.json'), JSON.stringify({ deploy: { production: { deploy: 'x' } } }));
    assert.match(release(r, 'status').out, /ERROR: deploy\.production\.rollback must be the command that puts the previous release back/);
  } finally { server.close(); r.cleanup(); }
});

test('watch: a production error after a release becomes a ticket naming the job whose change it ran through, once (#145)', () => {
  const errors = "console.log(JSON.stringify([" +
    "{ key: 'e1', title: 'TypeError: total is undefined', body: 'at charge (' + process.cwd() + '/src/pay.js:3)', firstSeen: new Date(Date.now() + 1000).toISOString(), files: ['webpack:///./src/pay.js', 'node_modules/x.js'] }," +
    "{ key: 'e0', title: 'Old error', firstSeen: '2000-01-01T00:00:00Z', files: ['src/pay.js'] }]));\n";
  const cfg = { ...STATIONS_CFG, deploy: { production: { ...STATIONS_CFG.deploy.production, watch: { minutes: 1, health: [{ name: 'up', cmd: 'node smoke.js watch' }], errors: { type: 'command', cmd: 'node errors.js' } } } } };
  const r = makeRepo(cfg);
  try {
    for (const [name, text] of Object.entries({ ...STATION_SCRIPTS, 'errors.js': errors })) writeFileSync(join(r.root, name), text);
    fakeState(r, { next: 100, tickets: [], calls: [] });
    const pay = createJob(r, '--title', 'Charge the card', '--no-setup').id;
    mkdirSync(join(worktreeOf(r.state(pay)), 'src'), { recursive: true });
    mergeAs(r, pay, 'src/pay.js', 'chore');
    const docs = createJob(r, '--title', 'Tidy pay notes', '--no-setup').id;
    mergeAs(r, docs, 'pay.js', 'chore');
    assert.match(release(r, 'cut').out, /^Released v0\.1\.0/);
    assert.match(release(r, 'watch', 'v0.1.0', '--once').out, /v0\.1\.0 is not what production runs \(nothing yet\)\./);
    assert.match(release(r, 'promote', 'v0.1.0').out, /v0\.1\.0 is on production and passed its checks\./);
    writeFileSync(join(r.root, 'BAD_watch'), '');
    let out = release(r, 'watch', 'v0.1.0', '--once');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Deploy of v0\.1\.0 to production failed at watch health check up\. Filed ticket 101\./);
    assert.match(out.out, /Fix: TypeError: total is undefined\. Filed ticket 102\./);
    assert.match(out.out, /Watched v0\.1\.0 in production: 1 round\(s\), 1 new error\(s\), 1 failed health check\(s\)\./, 'the error first seen before the deploy is not new');
    const ticket = present(fakeState(r).tickets.find((x) => x.id === 102), 'ticket 102');
    assert.ok(ticket.body.includes(`## Cause\n\nCaused by job \`${pay}\`: the stack trace names \`src/pay.js\`, which it changed.`), ticket.body);
    assert.ok(ticket.body.includes(`## Jobs in v0.1.0\n\n- \`${pay}\`\n- \`${docs}\``), 'every job the release took is listed');
    assert.ok(ticket.body.includes('at charge (<root>/src/pay.js:3)'), 'the error text has the checkout blanked');
    assert.ok(ticket.body.endsWith('Factory-Source: watch-command:e1'));
    out = release(r, 'watch', 'v0.1.0', '--once');
    assert.match(out.out, /Fix: TypeError: total is undefined\. Already filed as ticket 102\./);
    assert.match(out.out, /watch health check up\. Already filed as ticket 101\./);
    assert.equal(fakeState(r).tickets.length, 2, 'a second watch files nothing new');
  } finally { r.cleanup(); }
});

test('team: a job one instance shares is listed by another, which can adopt it with its work, files and claim (#136)', () => {
  const team = { tracker: { type: 'fake' }, team: { claim: true, share: true } };
  const a = makeRepo(team);
  const b = makeRepo(team);
  try {
    const origin = bareOrigin(a);
    b.g('remote', 'add', 'origin', origin);
    a.env.FACTORY_INSTANCE = 'alice-laptop';
    b.env.FACTORY_INSTANCE = 'bob-desk';
    fakeState(a, { ...FT1, tickets: FT1.tickets.map((x) => ({ ...x, comments: [], ...(x.id === 7 ? { body: `See ${a.root}/notes.md` } : {}) })) });
    const id = createFrom7(a);
    a.commit(id, 'a.txt', 'alice was here\n');
    a.jobFile(id, 'gate-1-unit-tests.log', 'raw output\n');
    a.jobFile(id, 'secret-note.md', `token ${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}\n`);
    assert.equal(a.job('block', id, '--reason', 'Alice is away').code, 0);
    fakeState(b, fakeState(a));

    const rows = JSON.parse(b.job('team', '--json').out);
    assert.deepEqual(rows.map((r: Rec) => [r.id, r.stage, r.instance, r.here]), [[id, 'needs-human', 'alice-laptop', false]]);
    const shown = b.job('team').out;
    assert.ok(shown.startsWith(`needs-human  ${id}`), shown);

    const refused = b.job('adopt', id);
    assert.equal(refused.code, 1);
    assert.match(refused.out, /Ticket #7 is claimed by the factory instance alice-laptop\. If it has stopped, run adopt \S+ --force/);
    const adopted = b.job('adopt', id, '--force');
    assert.equal(adopted.code, 0, adopted.out);
    assert.match(adopted.out, /Adopted job \S+ from alice-laptop, on branch factory\//);
    const s = b.state(id);
    assert.deepEqual([s.stage, present(s.claim).instance, dig(s.adoptedFrom, 'instance')], ['needs-human', 'bob-desk', 'alice-laptop']);
    assert.equal(readFileSync(join(worktreeOf(s), 'a.txt'), 'utf8'), 'alice was here\n', "the adopted worktree holds the other instance's work");
    assert.ok(present(s.worktree).startsWith(b.root));
    const files = readdirSync(join(b.root, 'factory', 'jobs', id));
    assert.ok(files.includes('issue.md') && !files.includes('gate-1-unit-tests.log') && !files.includes('secret-note.md') && !files.includes('shared.json'), files.join(', '));
    assert.ok(readFileSync(join(b.root, 'factory', 'jobs', id, 'issue.md'), 'utf8').includes('See <root>/notes.md'), 'local paths never leave the machine');
    const comments = fakeTicket(b, 7).comments.map((c) => c.body).join('\n');
    assert.match(comments, /Factory-Release: alice-laptop [0-9a-f]{12}[\s\S]*Factory-Claim: bob-desk [0-9a-f]{12}/);
    // Adopting saved the job here, so it is shared again, now by this instance.
    assert.deepEqual(JSON.parse(b.job('team', '--json').out).map((r: Rec) => [r.instance, r.here]), [['bob-desk', true]]);
    assert.match(b.job('adopt', id).out, /is already here/);
  } finally { a.cleanup(); b.cleanup(); }
});

test('serve: the service runs a pass, answers health, and wakes only for a webhook carrying the secret (#137)', async () => {
  const r = makeRepo();
  const secret = ['webhook', 'secret', 'for', 'tests'].join('-');
  const serve = resolve(dirname(JOB), 'serve.mjs');
  const p = spawn(process.execPath, [serve, '--port', '0'], { cwd: r.root, env: commandEnv(r.root, { ...r.env, FACTORY_WEBHOOK_SECRET: secret }) });
  let out = '';
  p.stdout.on('data', (c) => { out += c; });
  p.stderr.on('data', (c) => { out += c; });
  const until = async (re: RegExp) => { for (let i = 0; i < 600 && !re.test(out); i++) await new Promise((d) => setTimeout(d, 100)); assert.match(out, re); };
  try {
    await until(/Pass 1 ended\./);
    const base = present(/Factory service: (http:\/\/\S+) /.exec(out), out)[1];
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.passes, 1);
    assert.deepEqual(health.lastSteps.map((st: Rec) => st.name), ['pull', 'collect', 'run']);
    assert.equal(health.lastSteps.at(-1).code, 0, out);
    const hook = (headers: Record<string, string>, body = '{"action":"labeled"}') => fetch(`${base}/webhook`, { method: 'POST', headers, body });
    let res = await hook({});
    assert.deepEqual([res.status, (await res.json()).error], [401, 'no signature, GitLab token or bearer token']);
    res = await hook({ authorization: 'Bearer wrong-secret-value-here' });
    assert.equal(res.status, 401);
    const body = '{"action":"labeled"}';
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    res = await hook({ 'x-hub-signature-256': signature }, body);
    assert.deepEqual([res.status, (await res.json()).from], [202, 'github']);
    res = await hook({ 'x-gitlab-token': secret });
    assert.equal(res.status, 202);
    assert.equal((await fetch(`${base}/jobs`)).status, 404);
  } finally {
    p.kill();
    await new Promise<void>((d) => { if (p.exitCode !== null) d(); else p.on('exit', () => d()); });
    r.cleanup();
  }
});

test('team: a fresh clone with the same instance restores the jobs it shared, with their work, as a CI run does (#138)', () => {
  const team = { team: { share: true } };
  const a = makeRepo(team);
  const b = makeRepo(team);
  const other = makeRepo(team);
  try {
    const origin = bareOrigin(a);
    b.g('remote', 'add', 'origin', origin);
    other.g('remote', 'add', 'origin', origin);
    for (const r of [a, b]) r.env.FACTORY_INSTANCE = 'ci-github';
    other.env.FACTORY_INSTANCE = 'someone-else';
    const id = createJob(a, '--title', 'Carry me over', '--no-setup').id;
    a.commit(id, 'carried.txt', 'from the last run\n');
    const blocked = a.job('block', id, '--reason', 'run ended');
    assert.equal(blocked.code, 0, blocked.out);
    assert.doesNotMatch(blocked.out, /Could not share/);
    const shared = JSON.parse(execFileSync('git', ['--git-dir', origin, 'show', `refs/factory/jobs/${id}:job.json`], { encoding: 'utf8' }));
    assert.equal(shared.stage, 'needs-human');
    assert.ok(shared.worktree.startsWith('<root>'), `the shared job.json carries no local path: ${shared.worktree}`);
    createJob(other, '--title', 'Not mine', '--no-setup');
    assert.match(makeRepo().job('restore').out, /restore needs team\.share on/);
    const restored = b.job('restore');
    assert.equal(restored.code, 0, restored.out);
    assert.equal(restored.out.trim(), `Restored 1 job(s) of ci-github: ${id}.`, "another instance's job is not restored");
    const s = b.state(id);
    assert.deepEqual([s.stage, s.blockedReason], ['needs-human', 'run ended']);
    assert.equal(readFileSync(join(worktreeOf(s), 'carried.txt'), 'utf8'), 'from the last run\n');
    assert.equal(s.adoptedFrom, undefined, 'a restored job is still its own');
    assert.equal(b.job('restore').out.trim(), 'Nothing to restore: every job ci-github shared is here.');
  } finally { a.cleanup(); b.cleanup(); other.cleanup(); }
});

/** A process the coordinator tests started, with everything it printed so far. */
interface Proc extends ChildProcessWithoutNullStreams { out: string }

test('coordinator: a worker that dies loses its lease, and the next worker resumes its job from the shared refs (#139)', async () => {
  // The worker beats every max(5 s, a third of the lease): an 8 s lease leaves 3 s of slack on a loaded machine, where 5 s left none.
  const cfg = { tracker: { type: 'fake' }, team: { share: true }, coordinator: { leaseSeconds: 8, refreshSeconds: 10 } };
  const hub = makeRepo(cfg);
  const a = makeRepo(cfg);
  const b = makeRepo(cfg);
  const token = ['coordinator', 'token', 'for', 'tests'].join('-');
  const bin = (name: string) => resolve(dirname(JOB), name);
  const procs: Proc[] = [];
  const start = (r: Repo, file: string, argv: string[], env: NodeJS.ProcessEnv): Proc => {
    const p = Object.assign(spawn(process.execPath, [file, ...argv], { cwd: r.root, env: commandEnv(r.root, { ...r.env, FACTORY_COORDINATOR_TOKEN: token, ...env }) }), { out: '' });
    p.stdout.on('data', (c) => { p.out += c; });
    p.stderr.on('data', (c) => { p.out += c; });
    procs.push(p);
    return p;
  };
  const until = async (p: Proc, re: RegExp) => { for (let i = 0; i < 250 && !re.test(p.out); i++) await new Promise((d) => setTimeout(d, 100)); assert.match(p.out, re, procs.map((x) => x.out).join('\n----\n')); };
  // A process killed by a signal has a null exitCode and a signalCode instead.
  const exited = (p: Proc) => new Promise<void>((d) => { if (p.exitCode !== null || p.signalCode !== null) d(); else p.on('exit', () => d()); });
  try {
    const origin = bareOrigin(a);
    b.g('remote', 'add', 'origin', origin);
    const tickets = { next: 100, tickets: [{ id: 7, title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] };
    for (const r of [hub, a, b]) fakeState(r, tickets);
    // A run that never ends, writing its pid so the test can kill it with its worker; and a run that finishes the job.
    writeFileSync(join(a.root, 'hang.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync('hang.pid', String(process.pid));\nsetInterval(() => {}, 1000);\n");
    writeFileSync(join(b.root, 'finish.mjs'), `import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, [${JSON.stringify(JOB)}, 'reject', process.argv[2], '--reason', 'finished'], { stdio: 'inherit' });\n`);

    const hubProc = start(hub, bin('coordinator.mjs'), ['--port', '0'], {});
    await until(hubProc, /Factory coordinator: (http:\/\/\S+),/);
    const url = present(/Factory coordinator: (http:\/\/\S+),/.exec(hubProc.out), hubProc.out)[1];
    assert.equal((await fetch(`${url}/status`, { headers: { 'x-factory-worker': 'test' } })).status, 401, 'every request needs the token');
    const status = async () => (await (await fetch(`${url}/status`, { headers: { authorization: `Bearer ${token}`, 'x-factory-worker': 'test' } })).json()).queue;
    assert.deepEqual((await status()).map((t: Rec) => [t.ticket, t.state]), [[7, 'queued']]);

    const wa = start(a, bin('worker.mjs'), [], { FACTORY_COORDINATOR_URL: url, FACTORY_INSTANCE: 'worker-a', FACTORY_WORKER_RUN: join(a.root, 'hang.mjs') });
    await until(wa, /Leased ticket 7 \(L1\)\./);
    for (let i = 0; i < 300 && !existsSync(join(a.root, 'hang.pid')); i++) await new Promise((d) => setTimeout(d, 100));
    // The worker starts the run before its first heartbeat, so the run can write its pid before the coordinator hears the job.
    let leased = (await status())[0];
    for (let i = 0; i < 300 && !leased.jobId; i++) { await new Promise((d) => setTimeout(d, 100)); leased = (await status())[0]; }
    assert.deepEqual([leased.state, leased.worker], ['leased', 'worker-a']);
    assert.ok(leased.jobId, 'the first heartbeat names the job');
    // worker-a dies with its run: no release, no more heartbeats.
    wa.kill('SIGKILL');
    process.kill(Number(readFileSync(join(a.root, 'hang.pid'), 'utf8')), 'SIGKILL');
    await exited(wa);
    // Past the 8 s lease, so the coordinator has let worker-a's lease lapse.
    await new Promise((d) => setTimeout(d, 9000));

    const wb = start(b, bin('worker.mjs'), ['--once'], { FACTORY_COORDINATOR_URL: url, FACTORY_INSTANCE: 'worker-b', FACTORY_WORKER_RUN: join(b.root, 'finish.mjs') });
    await exited(wb);
    assert.match(wb.out, new RegExp(`Leased ticket 7 \\(L2\\), resuming ${leased.jobId}\\.`), wb.out);
    assert.match(wb.out, /with \S+ at rejected: the coordinator marks the ticket done\./, wb.out);
    assert.equal(b.state(leased.jobId).stage, 'rejected', "worker-b finished worker-a's job");
    assert.deepEqual((await status()).map((t: Rec) => [t.ticket, t.state, t.lastWorker]), [[7, 'done', 'worker-b']]);
    assert.match(hubProc.out, /The lease on 7 lapsed: worker-a stopped sending heartbeats\./);
  } finally {
    for (const p of procs) if (p.exitCode === null) p.kill('SIGKILL');
    await Promise.all(procs.map(exited));
    for (const r of [hub, a, b]) r.cleanup();
  }
});

test('coordinator: each worker proves who it is with its own token, takes only what it may, and every action is audited (#140)', async () => {
  const tok = (name: string) => [name, 'token', 'value', 'long'].join('-');
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  const cfg = { tracker: { type: 'fake' }, coordinator: { leaseSeconds: 60, workers: { 'docs-bot': { tokenSha256: sha(tok('docs-bot')), labels: ['docs'] }, builder: { tokenSha256: sha(tok('builder')), stages: ['intake', 'build'], models: ['sonnet'] } } } };
  const hub = makeRepo(cfg);
  const w = makeRepo(cfg);
  const procs: Proc[] = [];
  const start = (r: Repo, file: string, argv: string[], env: NodeJS.ProcessEnv): Proc => {
    const p = Object.assign(spawn(process.execPath, [file, ...argv], { cwd: r.root, env: commandEnv(r.root, { ...r.env, ...env }) }), { out: '' });
    p.stdout.on('data', (c) => { p.out += c; });
    p.stderr.on('data', (c) => { p.out += c; });
    procs.push(p);
    return p;
  };
  const exited = (p: Proc) => new Promise<void>((d) => { if (p.exitCode !== null || p.signalCode !== null) d(); else p.on('exit', () => d()); });
  try {
    const tickets = { next: 100, tickets: [{ id: 7, title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] };
    for (const r of [hub, w]) fakeState(r, tickets);
    writeFileSync(join(w.root, 'finish.mjs'), `import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, [${JSON.stringify(JOB)}, 'reject', process.argv[2], '--reason', 'finished'], { stdio: 'inherit' });\nconsole.log('allowed', process.env.FACTORY_ALLOWED_STAGES, process.env.FACTORY_ALLOWED_MODELS);\n`);
    const h = start(hub, resolve(dirname(JOB), 'coordinator.mjs'), ['--port', '0'], {});
    for (let i = 0; i < 300 && !/Factory coordinator: (http:\/\/\S+),/.test(h.out); i++) await new Promise((d) => setTimeout(d, 100));
    const url = present(/Factory coordinator: (http:\/\/\S+),/.exec(h.out), h.out)[1];
    const as = (name: string, token: string) => ({ FACTORY_COORDINATOR_URL: url, FACTORY_INSTANCE: name, FACTORY_COORDINATOR_TOKEN: token, FACTORY_WORKER_RUN: join(w.root, 'finish.mjs') });
    const once = async (env: NodeJS.ProcessEnv) => { const p = start(w, resolve(dirname(JOB), 'worker.mjs'), ['--once'], env); await exited(p); return p.out; };
    assert.match(await once(as('builder', tok('docs-bot'))), /did not answer the lease: the token is not builder's/);
    assert.match(await once(as('stranger', tok('builder'))), /no worker "stranger" is configured/);
    assert.match(await once(as('docs-bot', tok('docs-bot'))), /Nothing is queued\./, 'a ticket without the docs label is not offered to docs-bot');
    const out = await once(as('builder', tok('builder')));
    assert.match(out, /Leased ticket 7 \(L1\)\./);
    assert.match(out, /allowed intake,build sonnet/, 'the run gets the worker\'s permissions');
    const id = present(/with (\S+) at rejected/.exec(out), out)[1];
    const job = w.state(present(id));
    assert.ok(job.history.every((e) => e.by === 'builder'), 'every history entry names the worker');
    const audit = readFileSync(join(hub.root, '.factory', 'coordinator-audit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(audit.map((e) => [e.worker, e.action]), [['builder', 'refused'], ['stranger', 'refused'], ['builder', 'lease'], ['builder', 'release']]);
    assert.equal(audit.at(-1).jobId, id);
  } finally {
    for (const p of procs) if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
    await Promise.all(procs.map(exited));
    hub.cleanup();
    w.cleanup();
  }
});

/** Adds a bare origin remote, so hasOrigin() holds while the code host stays as it is. Returns its folder. */
function bareOrigin(r: Repo) {
  const origin = mkdtempSync(join(tmpdir(), 'factory-origin-'));
  execFileSync('git', ['init', '-q', '--bare', origin]);
  r.g('remote', 'add', 'origin', origin);
  const cleanup = r.cleanup;
  r.cleanup = () => { cleanup(); rmSync(origin, { recursive: true, force: true, maxRetries: 5 }); };
  return origin;
}

test('fake tracker: a lesson that starts waiting for a check gets one ticket, and its draft edits it (#129 AC24)', () => {
  const r = fakeRepo();
  try {
    bareOrigin(r);
    r.job('lesson', 'add', '--agents', 'builder', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L1');
    const before = fakeState(r).calls.length;
    const third = r.job('lesson', 'seen', 'L1');
    assert.ok(third.out.includes('Filed ticket #101 for lesson L1.'), third.out);
    const added = fakeState(r).calls.slice(before);
    assert.deepEqual(added.map((c) => c.method), ['findBySource', 'ensureLabel', 'create']);
    const [key, scope] = present(added[0]).args;
    assert.ok(str(key).startsWith('lesson:L1:'), str(key));
    assert.equal(scope, 'all');
    assert.deepEqual(present(added[1]).args, ['factory:triage']);
    assert.deepEqual(dig(present(added[2]).args[0], 'labels'), ['factory:triage']);
    assert.ok(fakeTicket(r, 101).body.split('\n').includes(`Factory-Source: ${key}`));

    const drafted = fakeState(r).calls.length;
    assert.equal(r.job('lesson', 'draft', 'L1', '--kind', 'spec-done').code, 0);
    assert.deepEqual(fakeState(r).calls.slice(drafted).map((c) => [c.method, c.args[0]]), [['edit', 101]]);
    assert.ok(fakeTicket(r, 101).title.startsWith('Turn lesson L1 into a check (spec-done): '), fakeTicket(r, 101).title);
  } finally { r.cleanup(); }
});

test('a lesson ticket whose created URL ends in no number keeps its message (#129 AC30)', () => {
  const r = makeRepo();
  try {
    const origin = bareOrigin(r);
    const stub = join(origin, 'gh.cjs');
    writeFileSync(stub, [
      "const args = process.argv.slice(2);",
      "const call = args.slice(0, 2).join(' ');",
      "if (args.includes('--body-file')) require('fs').readFileSync(0);",
      "if (call === 'issue list') console.log('[]');",
      "if (call === 'issue create') console.log('https://example.invalid/o/r/issues/abc');",
    ].join('\n'));
    delete r.env.FACTORY_NO_GH;
    r.env.FACTORY_GH = stub;
    r.job('lesson', 'add', '--agents', 'builder', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L1');
    const third = r.job('lesson', 'seen', 'L1');
    assert.equal(third.code, 0);
    assert.ok(third.out.includes('Could not file a ticket for lesson L1: issue create printed no issue number (abc). It is tried again on the next lesson command or learned.'), third.out);
    assert.equal(storedLesson(r, 'L1').promotion, undefined);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- recurring bugs (#112)

const RECUR_SEEDS_LOCAL = [
  { id: 'old-1', title: 'Seeded fix one', issue: null, url: null, source: 'local', sourceKey: 'sentry:42', stage: 'merged', type: 'bug', round: 1, pr: null,
    history: [{ stage: 'intake', at: '2026-01-01T00:00:00.000Z' }, { stage: 'merged', at: '2026-01-05T00:00:00.000Z' }],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z', mistakes: [], sloppyWork: [], usage: [], learn: 'done' },
  { id: 'old-2', title: 'Seeded fix two', issue: null, url: null, source: 'local', sourceKey: 'sentry:42', stage: 'merged', type: 'bug', round: 1, pr: null,
    history: [{ stage: 'intake', at: '2026-01-02T00:00:00.000Z' }, { stage: 'merged', at: '2026-01-06T00:00:00.000Z' }],
    createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-06T00:00:00.000Z', mistakes: [], sloppyWork: [], usage: [], learn: 'done' },
];
const RECUR_SEEDS_HOST = [
  { id: 'old-1', title: 'Seeded fix one', issue: 7, url: 'https://example.invalid/o/r/issues/7', source: 'issue', sourceKey: null, stage: 'merged', type: 'bug', round: 1,
    pr: { number: 40, url: 'https://example.invalid/o/r/pull/40' },
    history: [{ stage: 'intake', at: '2026-01-01T00:00:00.000Z' }, { stage: 'merged', at: '2026-01-05T00:00:00.000Z' }],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z', mistakes: [], sloppyWork: [], usage: [], learn: 'done' },
  { id: 'old-2', title: 'Seeded fix two', issue: 7, url: 'https://example.invalid/o/r/issues/7', source: 'issue', sourceKey: null, stage: 'merged', type: 'bug', round: 1,
    pr: { number: 41, url: 'https://example.invalid/o/r/pull/41' },
    history: [{ stage: 'intake', at: '2026-01-02T00:00:00.000Z' }, { stage: 'merged', at: '2026-01-06T00:00:00.000Z' }],
    createdAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-06T00:00:00.000Z', mistakes: [], sloppyWork: [], usage: [], learn: 'done' },
];
const RECUR_SEED_SOURCE = { id: 'old-src', title: 'Seeded keyed fix', issue: null, url: null, source: 'local', sourceKey: 'sentry:42', stage: 'merged', type: 'bug', round: 1, pr: null,
  history: [{ stage: 'intake', at: '2026-01-01T00:00:00.000Z' }, { stage: 'merged', at: '2026-01-05T00:00:00.000Z' }],
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z', mistakes: [], sloppyWork: [], usage: [], learn: 'done' };
const RECUR_SECTION = '## Earlier fixes of this bug';
const RECUR_ACCEPT = ['--decision', 'accept', '--type', 'bug', '--risk', 'low', '--pain', 'low', '--surfaces', 'logic', '--reason', 'fine'];

/** Writes each seeded job record as factory/jobs/<id>/job.json, as an earlier job on this machine left it. */
function recurSeed(r: Repo, records: (Rec & { id: string })[]) {
  for (const rec of records) {
    mkdirSync(join(r.root, 'factory', 'jobs', rec.id), { recursive: true });
    writeFileSync(join(r.root, 'factory', 'jobs', rec.id, 'job.json'), JSON.stringify(rec));
  }
}

test('recurring bugs: a job records its Factory-Source key, and a bug fixed twice before gets a design stage and a plan review (#112 AC17, AC18)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job('create', '--title', 'Plain', '--body', 'Crash on save', '--no-setup').code, 0);
    assert.equal(r.state('L1-plain').sourceKey, null);
    recurSeed(r, RECUR_SEEDS_LOCAL);
    const made = r.job('create', '--title', 'Crash', '--body', 'Crash on save\nFactory-Source: sentry:42', '--no-setup');
    assert.equal(made.code, 0, made.out);
    const id = 'L2-crash';
    assert.equal(JSON.parse(r.job('list', '--json').out).at(-1).id, id);
    const keys = Object.keys(r.state(id));
    assert.deepEqual([r.state(id).sourceKey, keys[keys.indexOf('source') + 1]], ['sentry:42', 'sourceKey']);
    r.jobFile(id, 'intake.md', '# Intake\n');
    const accepted = r.job('intake', id, ...RECUR_ACCEPT);
    assert.equal(accepted.code, 0, accepted.out);
    let s = r.state(id);
    assert.deepEqual([s.stage, s.planReview, present(s.recurrence).count, present(s.recurrence).escalated], ['design', true, 2, true]);
    assert.deepEqual(present(s.recurrence).fixes.map((f) => [f.id, f.link]), [['old-1', ['source']], ['old-2', ['source']]]);
    for (const brief of ['brief.md', 'brief-design.md']) assert.ok(jobText(r, id, brief).includes(RECUR_SECTION), brief);
    r.jobFile(id, 'design.md', '# Design\n');
    assert.equal(r.job('design-done', id).code, 0);
    r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${ROOT_CAUSE}`);
    assert.match(specDone(r, id).out, /Waiting for a human to approve the plan/);
    s = r.state(id);
    assert.deepEqual([s.stage, s.waitingFor], ['needs-human', 'plan']);
    assert.equal(s.blockedReason, planReviewReason(s));
    assert.equal(s.blockedReason, 'Plan review: read spec.md and approve it, or give feedback, before any code is written. This bug came back after 2 earlier fixes (a local job, a local job): they did not hold.');

    assert.equal(r.job('feedback', id, 'it is a feature', '--to', 'intake').code, 0);
    assert.equal(r.state(id).stage, 'intake');
    const again = r.job('intake', id, ...RECUR_ACCEPT.map((a) => (a === 'bug' ? 'feature' : a)));
    assert.equal(again.code, 0, again.out);
    s = r.state(id);
    assert.deepEqual([s.type, Object.hasOwn(s, 'recurrence')], ['feature', false]);
    assert.ok(!jobText(r, id, 'brief.md').includes(RECUR_SECTION));
  } finally { r.cleanup(); }
});

test('recurring bugs: the intake comment names the earlier fixes by issue and pull request, never their titles (#112 AC19)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    h.host({ issue: { body: 'Crash on save.\n\n---\nFactory-Source: sentry:42' } });
    recurSeed(r, RECUR_SEEDS_HOST);
    const made = r.job('create', '7', '--no-setup');
    assert.equal(made.code, 0, made.out);
    const id = '7-add-a';
    assert.equal(r.state(id).sourceKey, 'sentry:42');
    r.jobFile(id, 'intake.md', '# Intake\n');
    const before = h.log().length;
    assert.equal(r.job('intake', id, ...RECUR_ACCEPT).code, 0);
    const posted = h.log().slice(before);
    assert.ok(posted.includes('Pipeline: intake → design → spec → spec check → human plan review → build → gate → review (code, qa) → approve. This bug was fixed before in #7 (PR #40), #7 (PR #41). Those fixes did not hold, so the plan has a design stage and a human plan review.'), posted);
    assert.ok(!posted.includes('Seeded fix one') && !posted.includes('Seeded fix two'), posted);
  } finally { r.cleanup(); }
});

test('pre-scoped tickets: a bug ticket\'s Factory-Source key links its recurrence (#112 AC20)', () => {
  const r = makeRepo();
  try {
    recurSeed(r, [RECUR_SEED_SOURCE]);
    // A split needs two tickets: the keyed bug ticket the spec names, and the docs ticket of PRESCOPED_TICKETS.
    const parent = splitLocally(r, 'Rebuild billing', [{ key: 'api', title: 'Billing API', body: TICKET_BODY + '\n\nFactory-Source: sentry:42', dependsOn: [], classification: { type: 'bug', risk: 'low', pain: 'low', surfaces: ['logic'] } }, PRESCOPED_TICKETS[1]]);
    const child = startTicket(r, parent, 'api');
    const s = r.state(present(child));
    assert.deepEqual([s.stage, s.sourceKey, present(s.recurrence).status, present(s.recurrence).count, present(s.recurrence).escalated], ['spec', 'sentry:42', 'checked', 1, false]);
    assert.deepEqual(present(s.recurrence).fixes.map((f) => [f.id, f.link]), [['old-src', ['source']]]);
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- the headless orchestrator (#120)

const RUN_FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const RUN_FAKE = join(RUN_FIXTURES, 'fake-cli.mjs');
const RUN_WRAPPER = join(RUN_FIXTURES, 'job-wrapper.mjs');
const RUN_REPO = { approval: { auditRate: 0, autoMerge: false } };
const RUN_PLAN = {
  'factory-intake': [{ files: { '{jobDir}/intake.md': '# Intake\n' }, final: 'Read the issue.\nRESULT: decision=accept type=chore risk=low pain=low surfaces=docs reason="small note"' }],
  'factory-spec': [{ files: { '{jobDir}/spec.md': '<SPEC>' }, final: 'RESULT: spec-written' }],
  'factory-builder': [{ files: { '{worktree}/notes/demo.md': '# Demo\n', '{jobDir}/pr.md': '<PR>', '{jobDir}/build-{round}.md': '<BUILD>' }, commit: true, final: 'RESULT: built' }],
  'factory-reviewer-code': [{ files: { '{jobDir}/review-{round}-code.md': '<REVIEW>' }, final: 'RESULT: verdict=pass summary="fine"' }],
  'factory-approver': [{ files: { '{jobDir}/decision.md': '# Decision\n' }, final: 'RESULT: decision=escalate reason="a person merges"' }],
};
const RUN_SWAPS = { '<SPEC>': `# Spec\n${CRITERIA}`, '<PR>': PR_DESCRIPTION, '<BUILD>': BUILD_NOTE, '<REVIEW>': review('pass', 'Looks right.') };

/** An adapter as HarnessAdapter has it, except that its name may be a test's CLI, such as 'fake-cli'. */
type FakeAdapter = Omit<HarnessAdapter, 'name'> & { name: string };
/** runFactory's options with a test's adapter, and a test's openAdapter. */
type FakeRunOptions = Omit<RunOptions, 'adapter' | 'openAdapter'> & {
  adapter: FakeAdapter;
  openAdapter?: (name: AdapterName, options: { command: string | null }) => FakeAdapter;
};
const isRunResult = (x: unknown): x is RunResult => isPlain(x)
  && Array.isArray(x.ended) && x.ended.every((e) => isPlain(e) && typeof e.job === 'string' && (e.reason === null || typeof e.reason === 'string'))
  && Array.isArray(x.blocked) && x.blocked.every((b) => isPlain(b) && typeof b.job === 'string' && typeof b.reason === 'string')
  && (x.stopped === null || (isPlain(x.stopped) && typeof x.stopped.reason === 'string' && (x.stopped.detail === null || typeof x.stopped.detail === 'string')))
  && (x.log === null || typeof x.log === 'string');
/**
 * runFactory with a test's adapter. Its types take only an adapter named for one of the CLIs (AdapterName); the
 * runner only writes the name into its log and the usage records, where these tests read 'fake-cli'.
 */
async function runFactory(options: FakeRunOptions): Promise<RunResult> {
  const res = await untyped(runFactoryTyped, options);
  assert.ok(isRunResult(res), `runFactory resolves with { ended, blocked, stopped, log }: ${JSON.stringify(res)}`);
  return res;
}

/** The test's adapter: the Claude Code adapter's readers, with the fake CLI as its process. */
function runFakeAdapter(planFile: string, found?: string[]): FakeAdapter {
  const claude = openAdapter('claude-code', { command: null });
  return {
    name: 'fake-cli',
    invocation: (req: AgentRequest) => ({ file: process.execPath, args: [RUN_FAKE, '--plan', planFile, '--agent', req.agent, '--model', req.model, '--session-id', req.sessionId], stdin: req.prompt }),
    version: () => ({ file: process.execPath, args: [RUN_FAKE, '--plan', planFile, '--version'] }),
    readOutcome: claude.readOutcome,
    readVersion: claude.readVersion,
    transcripts: () => (Array.isArray(found) ? found : []),
  };
}

/**
 * A temp folder holding `plan.json` (RUN_PLAN with `change` merged over it, placeholders replaced), with readers for
 * what the fake CLI, the wrapper and the run log leave there.
 */
function runSetup(r: Repo, change: Rec = {}, wrapper: Rec | null = null) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-run-'));
  const plan = join(dir, 'plan.json');
  let text = JSON.stringify({ ...RUN_PLAN, ...change });
  for (const [from, to] of Object.entries(RUN_SWAPS)) text = text.replaceAll(JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1));
  writeFileSync(plan, text);
  if (wrapper) writeFileSync(join(dir, 'wrapper.json'), JSON.stringify(wrapper));
  const lines = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return {
    dir,
    plan,
    calls: () => lines('calls.jsonl'),
    wrapped: () => lines('wrapper.jsonl'),
    log: (res: RunResult) => readFileSync(join(r.root, present(res.log, 'the run log')), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }),
  };
}

/** runFactory's options for a test: the fake adapter, the default runner settings and a decoy FACTORY_ROOT. */
type RunSetup = ReturnType<typeof runSetup>;
function runOpts(r: Repo, s: RunSetup, extra: Partial<FakeRunOptions> = {}): FakeRunOptions {
  const env: NodeJS.ProcessEnv = { ...process.env, FACTORY_NO_GH: '1', FACTORY_ROOT: join(s.dir, 'decoy-root'), FAKE_WRAPPER_DIR: s.dir };
  delete env.NODE_TEST_CONTEXT;
  return { root: r.root, jobScript: JOB, runner: runnerChoice({}).runner, adapter: runFakeAdapter(s.plan), env, ...extra };
}
const runWrapped = (r: Repo, s: RunSetup, extra: Partial<FakeRunOptions> = {}) => runOpts(r, s, { jobScript: RUN_WRAPPER, ...extra });
const runRoots = (r: Repo) => [r.root, tmpdir(), homedir()];
const runLock = (r: Repo) => join(r.root, '.factory', 'runner.lock');
const runGone = async (pidFile: string) => {
  const pid = Number(readFileSync(pidFile, 'utf8'));
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch (e) { if (dig(e, 'code') === 'ESRCH') return true; }
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
};
const runWaitFor = async (file: string) => { while (!existsSync(file)) await new Promise((done) => setTimeout(done, 20)); };

test('headless run: one job from intake to the merge question with no chat window (#120 AC21, AC37)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r);
  try {
    const { id } = createJob(r, '--title', 'Runner demo', '--body', 'Add a note', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    const job = r.state(id);
    assert.deepEqual({ ...res, log: null }, { ended: [{ job: id, stage: 'needs-human', waitingFor: 'approval', reason: outsideLine(job.blockedReason, runRoots(r)) }], blocked: [], stopped: null, log: null });
    assert.match(present(res.log), /^\.factory\/runs\/.+\.jsonl$/);
    assert.deepEqual([job.stage, job.waitingFor], ['needs-human', 'approval']);
    const usage = job.usage.map((u) => [u.stage, u.tokens, u.model, present(u.identity).cli, present(u.identity).agent]);
    assert.deepEqual(usage, [['intake', 100, 'claude-sonnet-5-5', 'fake-cli', 'factory-intake'], ['spec', 100, 'claude-sonnet-5-5', 'fake-cli', 'factory-spec'], ['build', 100, 'claude-sonnet-5-5', 'fake-cli', 'factory-builder'], ['review', 100, 'claude-sonnet-5-5', 'fake-cli', 'factory-reviewer-code']]);
    const [first, ...rest] = s.calls().filter((c) => !c.argv.includes('--version'));
    assert.equal(first.stdin, `Job ${id}. Job dir: ${join(r.root, 'factory', 'jobs', id)}. Worktree: ${job.worktree}. Round: 1. Spec round: 1. Follow your agent instructions.`);
    assert.deepEqual(first.argv.slice(first.argv.indexOf('--agent'), first.argv.indexOf('--agent') + 4), ['--agent', 'factory-intake', '--model', 'fable']);
    assert.equal(rest.length, 3);
    const real = (p: string) => realpathSync(p);
    for (const c of s.calls()) assert.deepEqual([real(c.cwd), real(c.factoryRoot)], [real(r.root), real(r.root)]);
    assert.ok(!existsSync(join(s.dir, 'decoy-root')));
    const log = s.log(res);
    const commands = log.filter((e) => e.event === 'command');
    assert.ok(commands.length > 0);
    for (const e of commands) assert.ok(RUNNER_COMMANDS.includes(e.argv[0]) && !['approve-human', 'feedback', 'reject', 'answer'].includes(e.argv[0]), e.argv[0]);
    assert.ok(!readFileSync(join(r.root, present(res.log)), 'utf8').includes('Follow your agent instructions'));
    assert.ok(!existsSync(runLock(r)));
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a refused follow-up is retried fresh with the refusal (#120 AC22)', async () => {
  const r = makeRepo(RUN_REPO);
  const original = present(RUN_PLAN['factory-intake'][0]);
  const s = runSetup(r, { 'factory-intake': [{ final: original.final }, { ...original, needPrompt: 'intake.md is missing' }], 'factory-spec': [{ final: 'RESULT: blocked reason="stop here"' }] });
  try {
    const { id } = createJob(r, '--title', 'Refused', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.equal(res.stopped, null);
    const intake = s.calls().filter((c) => c.argv.includes('factory-intake'));
    assert.equal(intake.length, 2);
    const session = (c: { argv: string[] }) => c.argv[c.argv.indexOf('--session-id') + 1];
    assert.notEqual(session(intake[0]), session(intake[1]));
    const refusal = intake[1].stdin.slice(intake[1].stdin.indexOf('What went wrong:\n') + 'What went wrong:\n'.length);
    assert.equal(intake[1].stdin, withFailure(intake[0].stdin, refusal));
    assert.ok(refusal.startsWith(`ERROR: intake.md is missing from ${join(r.root, 'factory', 'jobs', id)}`), refusal);
    assert.notEqual(r.state(id).stage, 'intake');
    const retries = s.log(res).filter((e) => e.event === 'retry');
    assert.equal(retries.length, 1);
    assert.deepEqual([retries[0].who, retries[0].failures], ['factory-intake', 1]);
    assert.ok(retries[0].detail.startsWith('the job script refused intake: ERROR: intake.md is missing from <root>'), retries[0].detail);
    assert.equal(retries[0].detail, outsideLine(failureText({ kind: 'refused', command: 'intake', error: refusal.split(/\r?\n/)[0], code: 1 }), runRoots(r)));
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: two failures, a blocked result and no JSON block the job (#120 AC23)', async () => {
  const r = makeRepo(RUN_REPO);
  const cases = [
    [[{ final: `Thinking about ${r.root}\ndone` }], 'factory-intake failed twice: no usable RESULT: line (the last line is not a RESULT: line)', 2],
    [[{ final: 'RESULT: blocked reason="the issue asks for two products"' }], 'the issue asks for two products', 1],
    [[{ stdout: 'not json', stderr: 'first\nsecond' }], 'factory-intake failed twice: the CLI printed no JSON result', 2],
  ] satisfies [Rec[], string, number][];
  try {
    for (const [attempts, reason, runs] of cases) {
      const s = runSetup(r, { 'factory-intake': attempts });
      try {
        const { id } = createJob(r, '--title', `Blocked ${runs}`, '--no-setup');
        const res = await runFactory(runOpts(r, s, { only: id }));
        assert.deepEqual([res.blocked, res.ended, res.stopped], [[{ job: id, reason }], [], null], reason);
        assert.deepEqual([r.state(id).stage, r.state(id).blockedReason], ['needs-human', reason]);
        const calls = s.calls().filter((c) => c.argv.includes('factory-intake'));
        assert.equal(calls.length, runs);
        if (runs === 2 && reason.includes('RESULT')) assert.ok(present(calls[1]).stdin.endsWith('What went wrong:\nno usable RESULT: line (the last line is not a RESULT: line)'));
        const blocks = s.log(res).filter((e) => e.event === 'command' && e.argv[0] === 'block');
        assert.equal(blocks.length, 1);
        if (runs === 1) assert.equal(blocks[0].argv[2], '--reason=the issue asks for two products');
        assert.equal(s.log(res).filter((e) => e.event === 'retry').length, runs - 1);
      } finally { s.cleanup(); }
    }
  } finally { r.cleanup(); }
});

test('headless run: a run past its timeout is killed with its process tree (#120 AC24)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ hang: true }] });
  try {
    const { id } = createJob(r, '--title', 'Hangs', '--no-setup');
    const runner = { ...runnerChoice({}).runner, timeoutMinutes: { default: 45, build: 120, intake: 0.02 } };
    const res = await runFactory(runOpts(r, s, { only: id, runner }));
    assert.deepEqual(res.blocked, [{ job: id, reason: 'factory-intake failed twice: timed out after 0.02 minutes' }]);
    assert.ok(await runGone(join(s.dir, 'grandchild.pid')), 'the timed-out tree is gone');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a CLI that cannot run stops the run without touching jobs (#120 AC25)', async () => {
  const r = makeRepo(RUN_REPO);
  try {
    const { id } = createJob(r, '--title', 'No CLI', '--no-setup');
    const jobJson = join(r.root, 'factory', 'jobs', id, 'job.json');
    const before = readFileSync(jobJson, 'utf8');
    const roots = runRoots(r);
    const run = async (change: Rec, extra?: Partial<FakeRunOptions>, adapt = (a: FakeAdapter): FakeAdapter => a) => {
      const s = runSetup(r, change);
      try {
        const opts = runOpts(r, s, { only: id, ...extra });
        const res = await runFactory({ ...opts, adapter: adapt(opts.adapter) });
        assert.ok(!existsSync(runLock(r)));
        return { res, s, calls: s.calls(), log: s.log(res) };
      } finally { s.cleanup(); }
    };
    const a = await run({}, {}, (adapter) => ({ ...adapter, version: () => ({ file: 'factory-no-such-cli-xyz', args: [] }) }));
    assert.deepEqual(a.res.stopped, { reason: 'cli-error', detail: spawnErrorDetail('factory-no-such-cli-xyz', 'ENOENT', process.platform) });
    assert.deepEqual(a.log.filter((e) => e.event === 'command'), []);
    const b = await run({ version: { exit: 4 } });
    assert.equal(present(b.res.stopped).reason, 'cli-error');
    assert.ok(present(present(b.res.stopped).detail).endsWith('version command exited 4'), present(present(b.res.stopped).detail));
    assert.equal(readFileSync(jobJson, 'utf8'), before);
    const c = await run({ 'factory-intake': [{ exit: 3, stderr: `not signed in: ${r.root}/cfg` }] });
    assert.deepEqual([c.res.stopped, c.res.blocked], [{ reason: 'cli-error', detail: 'not signed in: <root>/cfg' }, []]);
    assert.equal(readFileSync(jobJson, 'utf8'), before, 'the job is still at intake with its blockedReason unchanged');
    assert.ok(!c.log.some((e) => e.event === 'command' && e.argv[0] === 'block'));
    const s = runSetup(r, { version: { hang: true } });
    try {
      const before2 = readFileSync(jobJson, 'utf8');
      const res = await runFactory(runOpts(r, s, { only: id, versionTimeoutMs: 5000 }));
      assert.deepEqual(res.stopped, { reason: 'cli-error', detail: outsideLine(`the CLI "${process.execPath}" version command timed out`, roots) });
      assert.equal(readFileSync(jobJson, 'utf8'), before2);
      assert.deepEqual(s.calls().filter((x) => !x.argv.includes('--version')), []);
      assert.ok(await runGone(join(s.dir, 'grandchild.pid')));
    } finally { s.cleanup(); }
  } finally { r.cleanup(); }
});

test('headless run: one live headless run per checkout, and queue reports it (#120 AC26)', async () => {
  const r = makeRepo(RUN_REPO);
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  const s = runSetup(r, { 'factory-intake': [{ ...RUN_PLAN['factory-intake'][0], copyLock: true, final: 'RESULT: blocked reason="enough"' }] });
  try {
    const { id } = createJob(r, '--title', 'Locked', '--no-setup');
    mkdirSync(join(r.root, '.factory'), { recursive: true });
    const held = JSON.stringify({ pid: sleeper.pid, at: '2026-12-13T10:00:00.000Z', children: [] });
    writeFileSync(runLock(r), held);
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.deepEqual(res, { ended: [], blocked: [], stopped: { reason: 'lock-held', detail: `Another headless run (pid ${sleeper.pid}, since 2026-12-13T10:00:00.000Z) holds .factory/runner.lock.` }, log: null });
    assert.equal(readFileSync(runLock(r), 'utf8'), held);
    assert.deepEqual(s.calls(), []);
    assert.deepEqual(JSON.parse(r.job('queue').out).runner, { pid: sleeper.pid, since: '2026-12-13T10:00:00.000Z' });
    writeFileSync(runLock(r), JSON.stringify({ pid: 2 ** 30, at: 'x', children: [sleeper.pid] }));
    assert.equal(present((await runFactory(runOpts(r, s, { only: id }))).stopped).detail, `Agents of an earlier headless run are still running: ${sleeper.pid}. Stop them or wait, then run again.`);
    writeFileSync(runLock(r), '{');
    const ran = await runFactory(runOpts(r, s, { only: id }));
    assert.equal(ran.stopped, null);
    const seen = readFileSync(join(s.dir, 'lock-seen.json'), 'utf8');
    const agentPid = s.calls().find((c) => c.argv.includes('factory-intake')).pid;
    assert.deepEqual(runnerLockState(seen, (pid: number) => pid === process.pid || alive(pid)), { state: 'held', pid: process.pid, since: JSON.parse(seen).at, children: [agentPid] });
    assert.ok(!existsSync(runLock(r)));
    assert.ok(!Object.hasOwn(JSON.parse(r.job('queue').out), 'runner'));
  } finally { sleeper.kill(); s.cleanup(); r.cleanup(); }
});

test('headless run: a lock that cannot be rewritten does not stop the run (#120 AC26)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ ...RUN_PLAN['factory-intake'][0], blockLock: true, final: 'RESULT: blocked reason="enough"' }] });
  try {
    const { id } = createJob(r, '--title', 'Lock in use', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.deepEqual([res.stopped, res.blocked], [null, [{ job: id, reason: 'enough' }]]);
    const log = s.log(res);
    assert.equal(log.at(-1).event, 'run-end');
    const skips = log.filter((e) => e.event === 'skip' && e.who === 'lock');
    assert.ok(skips.length > 0);
    for (const e of skips) assert.match(e.why, /^could not rewrite \.factory\/runner\.lock \([A-Z]+\)$/);
    assert.deepEqual(readdirSync(join(r.root, '.factory')).filter((f) => f.endsWith('.tmp')), []);
  } finally { rmSync(runLock(r), { recursive: true, force: true }); s.cleanup(); r.cleanup(); }
});

test('headless run: a stop waits for running job script calls, and force does not (#120 AC27)', async () => {
  const r = makeRepo(RUN_REPO);
  try {
    const hung = runSetup(r, { 'factory-intake': [{ hang: true }] });
    try {
      const { id } = createJob(r, '--title', 'Aborted', '--no-setup');
      const signal = new AbortController();
      const done = runFactory(runOpts(r, hung, { only: id, signal: signal.signal }));
      await runWaitFor(join(hung.dir, 'grandchild.pid'));
      signal.abort();
      assert.deepEqual((await done).stopped, { reason: 'aborted', detail: null });
      assert.ok(await runGone(join(hung.dir, 'grandchild.pid')));
      assert.deepEqual([r.state(id).stage, existsSync(runLock(r))], ['intake', false]);
    } finally { hung.cleanup(); }
    for (const forced of [false, true]) {
      const s = runSetup(r, {}, { usage: { started: 'usage-started', sleepMs: 1500, done: 'usage-done' } });
      try {
        const { id } = createJob(r, '--title', `Stopped ${forced}`, '--no-setup');
        const [signal, force] = [new AbortController(), new AbortController()];
        const done = runFactory(runWrapped(r, s, { only: id, signal: signal.signal, force: force.signal }));
        await runWaitFor(join(s.dir, 'usage-started'));
        signal.abort();
        if (forced) force.abort();
        const res = await done;
        assert.equal(present(res.stopped).reason, 'aborted');
        assert.ok(!existsSync(runLock(r)));
        if (forced) {
          await new Promise((wait) => setTimeout(wait, 3000));
          assert.ok(!existsSync(join(s.dir, 'usage-done')), 'force kills the running usage call');
        } else {
          assert.ok(existsSync(join(s.dir, 'usage-done')), 'a stop waits for the running usage call');
          assert.equal(s.wrapped().at(-1)[0], 'usage');
          assert.equal(r.state(id).stage, 'intake');
        }
      } finally { s.cleanup(); }
    }
  } finally { r.cleanup(); }
});

test('headless run: the run log blanks roots and keeps a tail of a failed run (#120 AC28)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ final: `${'x'.repeat(5000)}\n${r.root}` }] });
  try {
    const { id } = createJob(r, '--title', 'Tails', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    const ends = s.log(res).filter((e) => e.event === 'agent-end');
    assert.equal(ends.length, 2);
    for (const e of ends) assert.ok([...e.tail].length === 2000 && e.tail.endsWith('<root>'), e.tail.slice(-20));
    const text = readFileSync(join(r.root, present(res.log)), 'utf8');
    for (const form of [r.root, r.root.replaceAll('\\', '/'), JSON.stringify(r.root).slice(1, -1)]) assert.ok(!text.includes(form), form);
    assert.ok(s.log(res).every((e) => typeof e.at === 'string' && typeof e.event === 'string'));
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a rate limit or outage waits and reruns the same agent, without counting a failure (#127)', async () => {
  const r = makeRepo(RUN_REPO);
  const outage = (stderr: string) => ({ exit: 1, stderr });
  const s = runSetup(r, {
    'factory-intake': [outage('API Error: 429 rate limit reached'), outage('API Error: 529 Overloaded'), RUN_PLAN['factory-intake'][0]],
    'factory-spec': [{ final: 'RESULT: blocked reason="stop here"' }],
  });
  try {
    const { id } = createJob(r, '--title', 'Outage', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id, outageUnitMs: 5 }));
    assert.deepEqual([res.stopped, res.blocked], [null, [{ job: id, reason: 'stop here' }]]);
    const intake = s.calls().filter((c) => c.argv.includes('factory-intake'));
    assert.equal(intake.length, 3, 'two waits, then the agent ran');
    assert.equal(intake[2].stdin, intake[0].stdin, 'the rerun is the same prompt, with no failure added');
    const log = s.log(res);
    assert.deepEqual(log.filter((e) => e.event === 'backoff').map((e) => [e.who, e.waits, e.ms]), [['factory-intake', 1, 5], ['factory-intake', 2, 10]]);
    assert.equal(log.filter((e) => e.event === 'retry').length, 0, 'an outage is not the agent\'s failure');
    const state = JSON.parse(readFileSync(join(r.root, '.factory', 'runner-state.json'), 'utf8'));
    assert.equal(state.outage, 0, 'a run that went through clears the outage count');
    assert.deepEqual(state.lastRun.stopped, null);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: an outage past its waits stops the run, and queue says why (#127)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ exit: 1, stderr: 'Error: connect ECONNREFUSED' }] });
  try {
    const { id } = createJob(r, '--title', 'Long outage', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id, outageUnitMs: 1 }));
    assert.deepEqual(res.stopped, { reason: 'outage', detail: `the service stayed unavailable through ${OUTAGE_MAX_WAITS} waits: Error: connect ECONNREFUSED` });
    assert.equal(s.calls().filter((c) => c.argv.includes('factory-intake')).length, OUTAGE_MAX_WAITS + 1);
    assert.deepEqual(res.blocked, [], 'no job is blocked for the service\'s outage');
    assert.equal(r.state(id).stage, 'intake');
    const q = JSON.parse(r.job('queue').out);
    assert.deepEqual(q.lastHeadlessRun.stopped, res.stopped);
    assert.equal(JSON.parse(readFileSync(join(r.root, '.factory', 'runner-state.json'), 'utf8')).outage, 0, 'the next run starts its waits afresh');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a worker limited by stage or model stops the job at the step it may not take, and its steps name it (#140)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ final: 'RESULT: blocked reason="stop here"' }] });
  try {
    const { id } = createJob(r, '--title', 'Permitted', '--no-setup');
    let opts = runOpts(r, s, { only: id });
    let res = await runFactory({ ...opts, env: { ...opts.env, FACTORY_ALLOWED_STAGES: 'review,approve' } });
    assert.deepEqual(res.ended, [{ job: id, stage: 'intake', waitingFor: 'worker', reason: 'this worker may not run the intake stage' }]);
    res = await runFactory({ ...opts, env: { ...opts.env, FACTORY_ALLOWED_MODELS: 'some-other-model' } });
    assert.match(present(present(res.ended[0]).reason), /^this worker may not use the model \S+$/);
    assert.equal(s.calls().filter((c) => c.argv.includes('factory-intake')).length, 0, 'no agent ran');
    assert.equal(r.state(id).stage, 'intake', 'the job waits for a worker that may take it');
    opts = runOpts(r, s, { only: id });
    res = await runFactory({ ...opts, env: { ...opts.env, FACTORY_WORKER: 'worker-b', FACTORY_ALLOWED_STAGES: 'intake' } });
    assert.deepEqual(res.blocked, [{ job: id, reason: 'stop here' }]);
    assert.equal(present(r.state(id).history.at(-1)).by, 'worker-b', 'the job record names the worker that moved it');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: an adapter that asks for a prompt file gets one, removed after the run (#125)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ final: 'RESULT: blocked reason="read the file"' }] });
  try {
    const { id } = createJob(r, '--title', 'Prompt file', '--no-setup');
    const opts = runOpts(r, s, { only: id });
    const fake = opts.adapter;
    // The fake CLI as a CLI that reads no stdin: the prompt goes in a file, as the grok adapter asks.
    const adapter = { ...fake, invocation: (req: AgentRequest) => { const inv = fake.invocation(req); return { ...inv, args: [...inv.args, '--prompt-file', '{promptFile}'], stdin: undefined, promptFile: `FILE:${req.prompt}` }; } };
    const res = await runFactory({ ...opts, adapter });
    assert.deepEqual(res.blocked, [{ job: id, reason: 'read the file' }]);
    const call = s.calls().find((c) => c.argv.includes('factory-intake'));
    assert.ok(call.stdin.startsWith(`FILE:Job ${id}.`), call.stdin);
    const path = call.argv[call.argv.indexOf('--prompt-file') + 1];
    assert.ok(path.startsWith(join(r.root, '.factory', 'runs', 'prompt-')), path);
    assert.ok(!existsSync(path), 'the prompt file is removed when the run ends');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: an adapter that cannot read its agent file stops the run (#121 to #125)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r);
  try {
    const { id } = createJob(r, '--title', 'No agent file', '--no-setup');
    const opts = runOpts(r, s, { only: id });
    const adapter = { ...opts.adapter, invocation: () => ({ file: process.execPath, args: [], problem: 'cannot read the agent file for factory-intake (ENOENT)' }) };
    const res = await runFactory({ ...opts, adapter });
    assert.deepEqual([res.stopped, res.blocked], [{ reason: 'cli-error', detail: 'cannot read the agent file for factory-intake (ENOENT)' }, []]);
    assert.equal(r.state(id).stage, 'intake');
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a stage on another CLI runs there with its own model, and the job records it (#126)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-spec': [{ final: 'RESULT: blocked reason="enough"' }] });
  try {
    const { id } = createJob(r, '--title', 'Two CLIs', '--no-setup');
    const opts = runOpts(r, s, { only: id });
    const runner = { ...runnerChoice({}).runner, stages: { intake: { adapter: 'codex' as const, model: 'gpt-6.2-sol' } } };
    const opened: [string, string | null][] = [];
    // The second CLI is the same fake under another name; the job's usage must carry that name and model.
    const openAdapter = (name: AdapterName, o: { command: string | null }) => { opened.push([name, o.command]); return { ...runFakeAdapter(s.plan), name: `fake-${name}` }; };
    const res = await runFactory({ ...opts, runner, openAdapter });
    assert.deepEqual(res.blocked, [{ job: id, reason: 'enough' }]);
    assert.deepEqual(opened, [['codex', null]]);
    const intake = s.calls().find((c) => c.argv.includes('factory-intake'));
    assert.equal(intake.argv[intake.argv.indexOf('--model') + 1], 'gpt-6.2-sol');
    const spec = s.calls().find((c) => c.argv.includes('factory-spec'));
    assert.equal(spec.argv[spec.argv.indexOf('--model') + 1], 'opus', 'a stage without an entry keeps its slot');
    assert.equal(s.calls().filter((c) => c.argv.includes('--version')).length, 2, 'both CLIs answered their version');
    const starts = s.log(res).filter((e) => e.event === 'agent-start').map((e) => [e.who, e.cli, e.model]);
    assert.deepEqual(starts, [['factory-intake', 'fake-codex', 'gpt-6.2-sol'], ['factory-spec', 'fake-cli', 'opus']]);
    assert.deepEqual(r.state(id).usage.map((u) => [u.stage, present(u.identity).cli]), [['intake', 'fake-codex'], ['spec', 'fake-cli']]);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a restarted run keeps its failure counts (#127)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-intake': [{ final: 'no result line' }] });
  try {
    const { id } = createJob(r, '--title', 'Restarted', '--no-setup');
    const { step } = JSON.parse(r.job('next', id, '--json').out);
    // An earlier run, since killed, had already counted one failure of this task.
    mkdirSync(join(r.root, '.factory'), { recursive: true });
    const failures = { [failureKey(id, step, 'factory-intake')]: { n: 1, at: new Date().toISOString() } };
    writeFileSync(join(r.root, '.factory', 'runner-state.json'), JSON.stringify({ failures, outage: 0, lastRun: null }));
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.equal(s.calls().filter((c) => c.argv.includes('factory-intake')).length, 1, 'no fresh tries after the restart');
    assert.deepEqual(res.blocked.map((b) => b.job), [id]);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: run.mjs refuses bad settings and arguments, and the issue path (#120 AC29)', async () => {
  const r = makeRepo({ ...RUN_REPO, runner: { permissionMode: 'bypassPermissions' } });
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  const RUN = resolve(dirname(JOB), 'run.mjs');
  const env: NodeJS.ProcessEnv = { ...process.env, FACTORY_ROOT: r.root, FACTORY_NO_GH: '1' };
  delete env.NODE_TEST_CONTEXT;
  const run = (...args: string[]) => spawnSync(process.execPath, [RUN, ...args], { cwd: r.root, encoding: 'utf8', env });
  const usage = 'Usage: node factory/bin/run.mjs [--watch | <job id> | <issue number>]';
  const s = runSetup(r);
  try {
    const refused = run();
    assert.equal(refused.status, 1);
    assert.ok(refused.stderr.includes('ERROR: runner.permissionMode cannot be bypassPermissions'), refused.stderr);
    for (const args of [['--bogus'], ['a', 'b'], ['--watch', '12']]) {
      const out = run(...args);
      assert.deepEqual([out.status, out.stdout.includes(usage) || out.stderr.includes(usage)], [2, true], args.join(' '));
    }
    const help = run('--help');
    assert.deepEqual([help.status, help.stdout.trim()], [0, usage]);
    writeFileSync(join(r.root, 'factory', 'factory.config.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(r.root, 'factory', 'factory.config.json'), 'utf8')), runner: {} }));
    mkdirSync(join(r.root, '.factory'), { recursive: true });
    writeFileSync(runLock(r), JSON.stringify({ pid: sleeper.pid, at: 'then', children: [] }));
    const locked = run();
    assert.equal(locked.status, 2);
    assert.ok(locked.stderr.includes('Stopped: lock-held: Another headless run (pid'), locked.stderr);
    rmSync(runLock(r));
    const res = await runFactory(runOpts(r, s, { issue: 7 }));
    assert.equal(present(res.stopped).reason, 'job-script');
    assert.ok(present(present(res.stopped).detail).startsWith('ERROR: '), present(present(res.stopped).detail));
    assert.deepEqual([res.ended, existsSync(runLock(r))], [[], false]);
    const pkg = JSON.parse(readFileSync(resolve(dirname(JOB), '../../package.json'), 'utf8'));
    assert.equal(pkg.scripts.factory, 'node factory/bin/run.mjs');
  } finally { sleeper.kill(); s.cleanup(); r.cleanup(); }
});

test('headless run: the other stops and branches (#120 AC36)', async () => {
  const r = makeRepo(RUN_REPO);
  const oneRun = async (title: string | null, plan: Rec, wrapper: Rec | null, extra: Partial<FakeRunOptions> = {}, adapt = (a: FakeAdapter): FakeAdapter => a) => {
    const s = runSetup(r, plan, wrapper);
    const { id } = title ? createJob(r, '--title', title, '--no-setup') : { id: null };
    const swap = JSON.parse(JSON.stringify(wrapper ?? {}).replaceAll('<ID>', String(id)));
    writeFileSync(join(s.dir, 'wrapper.json'), JSON.stringify(swap));
    const opts = runWrapped(r, s, { ...(id && { only: id }), ...extra });
    const res = await runFactory({ ...opts, adapter: adapt(opts.adapter) });
    assert.ok(!existsSync(runLock(r)), String(title));
    const out = { id, res, log: s.log(res), wrapped: s.wrapped(), calls: s.calls() };
    s.cleanup();
    return out;
  };
  try {
    const blocked = { 'factory-intake': [{ final: 'RESULT: blocked reason="x"' }] };
    let o = await oneRun('Block fails', blocked, { block: { exit: 1, stderr: 'ERROR: no' } });
    assert.deepEqual(o.res.stopped, { reason: 'block-failed', detail: 'ERROR: no' });

    const task = (name: string) => ({ agent: `factory-reviewer-${name}`, model: 'sonnet', reviewer: name, range: null, usageStage: 'review', prompt: 'P', followUp: { command: 'verdict', args: ['<ID>', name], result: 'review' } });
    const review = JSON.stringify({ id: '<ID>', stage: 'intake', round: 1, step: { job: '<ID>', stage: 'review', round: 1, specRound: 1, jobDir: 'j', worktree: 'w', kind: 'agents', parallel: true, tasks: [task('code'), task('qa')], continueRun: null, freshReason: null } });
    const both = { 'factory-reviewer-code': [{ final: 'RESULT: blocked reason="x"' }], 'factory-reviewer-qa': [{ final: 'RESULT: blocked reason="x"' }] };
    o = await oneRun('Two blocks', both, { next: { exit: 0, stdout: review, times: 1 } });
    assert.deepEqual([o.res.stopped, o.res.ended, o.res.blocked], [null, [], [{ job: o.id, reason: 'x' }]]);
    assert.deepEqual([r.state(present(o.id)).stage, r.state(present(o.id)).blockedReason], ['needs-human', 'x']);
    assert.equal(o.wrapped.filter((a) => a[0] === 'block').length, 1);
    const skips = o.log.filter((e) => e.event === 'skip');
    assert.equal(skips.length, 1);
    assert.ok(['factory-reviewer-code', 'factory-reviewer-qa'].includes(skips[0].who));

    o = await oneRun('Next fails', {}, { next: { exit: 1, stderr: 'ERROR: broken' } });
    assert.deepEqual([o.res.stopped, o.calls.filter((c) => !c.argv.includes('--version'))], [{ reason: 'job-script', detail: 'ERROR: broken' }, []]);
    o = await oneRun('Next garbled', {}, { next: { exit: 0, stdout: 'not json' } });
    assert.deepEqual([o.res.stopped, o.calls.filter((c) => !c.argv.includes('--version'))], [{ reason: 'job-script', detail: 'next printed no JSON' }, []]);

    const human = JSON.stringify({ id: '<ID>', stage: 'approve', round: 1, step: { job: '<ID>', stage: 'approve', round: 1, specRound: 1, jobDir: 'j', worktree: 'w', kind: 'command', command: { name: 'approve-human', args: ['<ID>'] }, why: 'interrupted', hostChecks: null } });
    o = await oneRun('Refused', {}, { next: { exit: 0, stdout: human } });
    assert.deepEqual(o.res.stopped, { reason: 'refused-command', detail: 'the runner may not run approve-human' });
    assert.ok(!o.wrapped.some((a) => a[0] === 'approve-human'));

    o = await oneRun('Boom', {}, null, {}, (a) => ({ ...a, invocation: () => { throw new Error('boom'); } }));
    assert.deepEqual([o.res.stopped, r.state(present(o.id)).stage], [{ reason: 'internal', detail: 'boom' }, 'intake']);

    o = await oneRun('Usage fails', blocked, { usage: { exit: 1 } });
    assert.equal(o.res.stopped, null);
    assert.ok(o.log.some((e) => e.event === 'command' && e.argv[0] === 'usage' && e.code === 1));
    assert.notEqual(r.state(present(o.id)).stage, 'intake');

    const t = transcripts();
    try {
      const file = t.write('s1/subagents/agent-r1.jsonl', [tline('m1', { model: 'claude-sonnet-5-5' })]);
      o = await oneRun('Transcript', blocked, null, {}, (a) => ({ ...a, transcripts: () => [file] }));
      const intake = r.state(present(o.id)).usage.filter((u) => u.stage === 'intake');
      assert.deepEqual(intake.map((u) => u.source), ['transcript']);
    } finally { t.cleanup(); }
  } finally { r.cleanup(); }
});

test('headless run: a refused startNow entry is skipped once (#120 AC36)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, {}, { queue: { addStartNow: 'node x approve-human 1' } });
  try {
    const res = await runFactory(runWrapped(r, s));
    assert.deepEqual([res.stopped, res.ended, res.blocked], [null, [], []]);
    const log = s.log(res);
    assert.equal(log.filter((e) => e.event === 'skip').length, 1);
    assert.equal(log.filter((e) => e.event === 'command' && e.argv[0] === 'queue').length, 2);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: the whole queue, two jobs at once (#120 AC39)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r);
  writeFileSync(s.plan, JSON.stringify({ 'factory-intake': [{ files: { '{jobDir}/intake.md': '# Intake\n' }, final: 'RESULT: decision=reject reason="dup"' }] }));
  try {
    const a = createJob(r, '--title', 'First', '--no-setup').id;
    const b = createJob(r, '--title', 'Second', '--no-setup').id;
    const res = await runFactory(runOpts(r, s));
    const [x, y] = [a, b].sort();
    assert.deepEqual([res.stopped, res.blocked], [null, []]);
    assert.deepEqual([...res.ended].sort((p, q) => p.job.localeCompare(q.job)), [x, y].map((job) => ({ job, stage: 'rejected', waitingFor: null, reason: null })));
    assert.deepEqual([r.state(a).stage, r.state(b).stage], ['rejected', 'rejected']);
    const log = s.log(res);
    for (const id of [a, b]) assert.equal(log.filter((e) => e.event === 'agent-start' && e.job === id && e.who === 'factory-intake').length, 1);
    assert.ok(log.filter((e) => e.event === 'command' && e.argv[0] === 'queue').length >= 2);
  } finally { s.cleanup(); r.cleanup(); }
});

test('headless run: a failed gate sends the job back to the builder, restarted without a retry (#120 AC42)', async () => {
  const r = makeRepo(RUN_REPO);
  const s = runSetup(r, { 'factory-builder': [{ files: { '{jobDir}/pr.md': '<PR>', '{jobDir}/build-{round}.md': '<BUILD>' }, final: 'RESULT: built' }, RUN_PLAN['factory-builder'][0]] });
  try {
    const { id } = createJob(r, '--title', 'Gate twice', '--no-setup');
    const res = await runFactory(runOpts(r, s, { only: id }));
    assert.deepEqual([res.stopped, res.blocked, res.ended.map((e) => [e.stage, e.waitingFor])], [null, [], [['needs-human', 'approval']]]);
    const log = s.log(res);
    assert.equal(log.filter((e) => e.event === 'agent-start' && e.who === 'factory-builder').length, 2);
    assert.equal(log.filter((e) => e.event === 'retry').length, 0);
    const builds = s.calls().filter((c) => c.argv.includes('factory-builder'));
    assert.equal(builds[1].stdin, builds[0].stdin);
    assert.ok(!builds[0].stdin.includes('Your last run failed'));
    assert.ok(r.state(id).history.some((h) => h.stage === 'build' && h.note === 'gate failed (1)'));
  } finally { s.cleanup(); r.cleanup(); }
});

// ---------------------------------------------------------------- the backlog planner (#385)

const PLANNER_FT = {
  next: 200,
  tickets: [
    { id: 20, title: 'Epic A', body: 'Big thing A', url: null, open: true, labels: ['priority:P2'], comments: [] },
    { id: 21, title: 'Epic B', body: 'Big thing B', url: null, open: true, labels: ['priority:P1'], comments: [] },
    { id: 22, title: 'Shelved', body: '', url: null, open: true, labels: ['priority:P1', 'factory:shelved'], comments: [] },
    { id: 23, title: 'Blocked', body: 'Depends on #20', url: null, open: true, labels: ['priority:P1'], comments: [] },
    { id: 24, title: 'Unprioritised', body: '', url: null, open: true, labels: [], comments: [] },
  ],
  calls: [],
};
const RANKING_AB = '{"ranking":[{"issue":20,"reason":"A first"},{"issue":21,"reason":"B second"}]}';
const OFFER = { offer: 'node factory/bin/job.mjs plan' };
const PICK_RULE = "#21 (priority:P1) is picked over the planner's first choice #20 (priority:P2): a higher priority always wins";
const LINE_FEED = String.fromCharCode(10);
const plannerHandoffFor = (id: string) => renderPlannerHandoff({ run: id, dir: `.factory/plans/${id}`, model: 'fable' }, { self: 'node factory/bin/job.mjs' });

/** A fake-tracker repository holding PLANNER_FT with the planner block given (none: the planner off). */
function plannerRepo(planner: Rec | null = { enabled: true, autoPick: true }) {
  const r = makeRepo(planner === null ? { tracker: { type: 'fake' } } : { tracker: { type: 'fake' }, planner });
  fakeState(r, PLANNER_FT);
  return r;
}
const plansPath = (r: Repo, ...parts: string[]) => join(r.root, '.factory', 'plans', ...parts);
const planRecord = (r: Repo, id = 'P1') => present(readPlanRun(readFileSync(plansPath(r, id, 'plan.json'), 'utf8')), `plan ${id}`);
const callNames = (r: Repo, from = 0) => fakeState(r).calls.slice(from).map((c) => c.method);
const plannerLines = (res: CommandResult) => res.out.trim().split(/\r?\n/);
function openPlan(r: Repo, id = 'P1') {
  const p = r.job('plan');
  assert.equal(p.code, 0, p.out);
  assert.ok(existsSync(plansPath(r, id, 'plan.json')), p.out);
  return p;
}
function applyRanking(r: Repo, ranking: string | null = RANKING_AB, id = 'P1', run = r.job) {
  if (ranking !== null) writeFileSync(plansPath(r, id, 'ranking.json'), ranking);
  return run('plan', 'apply', id, '--no-setup');
}
const comment385 = (r: Repo, issue: string | number, id: string, body: string, role = 'OWNER') => changeTicket(r, issue, (t) => t.comments.push({ id, body, role, author: 'ann', createdAt: new Date().toISOString() }));

test('planner off: queue reads nothing more, and planner config problems are listed (#385 AC18)', () => {
  const r = plannerRepo(null);
  try {
    const q = queueOf(r);
    assert.deepEqual([q.planner, q.plannerProblems], [undefined, undefined]);
    assert.deepEqual(callNames(r), ['readyTickets', 'openTicketIds']);
  } finally { r.cleanup(); }
  const bad = plannerRepo({ enabled: 'yes' });
  try {
    const q = queueOf(bad);
    assert.deepEqual([q.planner, q.plannerProblems], [undefined, ['planner.enabled must be true or false (it is "yes").']]);
    assert.deepEqual(callNames(bad), ['readyTickets', 'openTicketIds']);
    const p = bad.job('plan');
    assert.deepEqual([p.code, plannerLines(p)], [0, ['Planner problem: planner.enabled must be true or false (it is "yes").', 'Nothing to plan: the planner is off (planner.enabled is false).']]);
  } finally { bad.cleanup(); }
});

test('planner: an idle queue offers a run, plan opens it, plan apply picks by priority and creates the job (#385 AC19, AC20)', () => {
  const r = plannerRepo();
  try {
    const q = queueOf(r);
    assert.deepEqual([q.planner, q.startNow], [OFFER, []]);
    assert.deepEqual(callNames(r), ['readyTickets', 'openTicketIds', 'openTickets']);
    const p = openPlan(r);
    assert.deepEqual(plannerLines(p), ['Planning run P1 started with 2 candidates.', ...plannerHandoffFor('P1').split(LINE_FEED)]);
    const run = present(planRecord(r));
    assert.deepEqual([run.state, run.key, run.candidates], ['open', '20:1,21:0', [{ issue: 20, tier: 1 }, { issue: 21, tier: 0 }]]);
    const backlog = readFileSync(plansPath(r, 'P1', 'backlog.md'), 'utf8');
    assert.ok(backlog.includes(['## Roadmap', '', 'None: planner.roadmap is not set.', '', '## Candidates (2)', '', '### #20 Epic A'].join(LINE_FEED)), backlog);
    assert.ok(backlog.endsWith(['- #23 Blocked (priority:P1): waits on #20', '', '1 other open issue has no priority label.', ''].join(LINE_FEED)), backlog);
    assert.deepEqual([existsSync(plansPath(r, 'P1.tmp')), existsSync(plansPath(r, 'plan.lock'))], [false, false]);
    const calls = fakeState(r).calls.length;
    assert.deepEqual(queueOf(r).planner, { run: 'P1', next: plannerHandoffFor('P1') });
    assert.ok(!callNames(r, calls).includes('openTickets'));

    const before = fakeState(r).calls.length;
    const a = applyRanking(r);
    assert.equal(a.code, 0, a.out);
    assert.equal(plannerLines(a)[0], `Planning run P1 picked #21. Code's rule: ${PICK_RULE}.`);
    const job = r.state('21-epic-b');
    assert.deepEqual([job.stage, dig(job.pick, 'plan'), dig(job.pick, 'autoPick'), new Date(str(dig(job.pick, 'at'))).toISOString()], ['intake', 'P1', true, dig(job.pick, 'at')]);
    assert.equal(jobText(r, '21-epic-b', 'issue.md'), ['# Epic B', '', 'Big thing B', ''].join(LINE_FEED));
    assert.ok(!callNames(r, before).includes('ticket'));
    const closed = present(planRecord(r));
    assert.deepEqual([closed.state, closed.pick, closed.job, closed.key, closed.candidates], ['picked', 21, '21-epic-b', '20:1,21:0', run.candidates]);
    assert.deepEqual([existsSync(plansPath(r, 'P1', 'backlog.md')), existsSync(plansPath(r, 'P1', 'apply.lock'))], [false, false]);
    assert.ok(readFileSync(plansPath(r, 'P1', 'plan.md'), 'utf8').startsWith('# Planning run P1'));
    const t21 = fakeTicket(r, 21);
    assert.deepEqual(t21.labels, ['priority:P1', 'factory:running', 'factory']);
    assert.ok(present(t21.comments.at(-1)).body.startsWith('**Factory** (job `21-epic-b`): picked by the backlog planner (planning run P1): #21 ranked 1 of 2 eligible issues, priority:P1.'), present(t21.comments.at(-1)).body);
    assert.deepEqual(fakeTicket(r, 20).labels, ['priority:P2']);
    const next = queueOf(r);
    assert.deepEqual([next.running.map((j) => j.id), next.planner], [['21-epic-b'], undefined]);
  } finally { r.cleanup(); }
});

test('planner: no second pick until the first and every ticket it split into settled (#385 AC21)', () => {
  const r = plannerRepo();
  try {
    openPlan(r);
    assert.equal(applyRanking(r).code, 0);
    assert.equal(r.job('intake', '21-epic-b', '--decision', 'split', '--reason', 'two parts').code, 0);
    r.jobFile('21-epic-b', 'tickets.json', JSON.stringify([
      { key: 'a', title: 'Part a of epic B', body: 'Build part a of epic B and test it end to end with a unit test.', dependsOn: [] },
      { key: 'b', title: 'Part b of epic B', body: 'Build part b of epic B on top of part a and test it end to end.', dependsOn: ['a'] },
    ]));
    const split = r.job('split', '21-epic-b');
    assert.equal(split.code, 0, split.out);
    assert.ok(fakeTicket(r, 202).body.endsWith('Depends on #201'), fakeTicket(r, 202).body);
    assert.equal(r.job('create', '201', '--no-setup').code, 0);
    const part = JSON.parse(r.job('list', '--json').out).find((j: Rec) => j.issue === 201).id;
    assert.equal(r.job('block', part, '--reason', 'wait').code, 0);
    assert.deepEqual(queueOf(r).planner, { pick: { job: '21-epic-b', issue: 21, summary: 'split: 0 of 2 child tickets settled' } });
    const p = r.job('plan');
    assert.deepEqual([p.code, p.out.trim()], [0, 'Nothing to plan: the current pick, job 21-epic-b (#21), is not finished: split: 0 of 2 child tickets settled.']);
    assert.equal(existsSync(plansPath(r, 'P2')), false);
    assert.equal(r.job('reject', part, '--reason', 'no').code, 0);
    assert.deepEqual(queueOf(r).planner, OFFER);
  } finally { r.cleanup(); }
});

test('planner: with autoPick off a pick waits for a person, who approves it on the ticket (#385 AC22, AC38)', () => {
  const r = plannerRepo({ enabled: true, autoPick: false });
  try {
    openPlan(r);
    const a = applyRanking(r);
    assert.equal(a.code, 0, a.out);
    assert.ok(a.out.includes('WAITING ON HUMAN (pick): Picked by planning run P1.'), a.out);
    const reason = 'Picked by planning run P1. Approve to start it, or reject to drop it.';
    const job = r.state('21-epic-b');
    assert.deepEqual([job.stage, job.prevStage, job.waitingFor, job.blockedReason, present(job.history[0]).note], ['needs-human', 'intake', 'pick', reason, reason]);
    assert.deepEqual(fakeTicket(r, 21).labels, ['priority:P1', 'factory:running', 'factory:needs-human', 'factory']);
    assert.ok(present(fakeTicket(r, 21).comments[0]).body.includes('picked up. Waiting for a person before intake.'));
    assert.deepEqual(queueOf(r).planner, { pick: { job: '21-epic-b', issue: 21, summary: 'job 21-epic-b is in needs-human' } });
    comment385(r, 21, 'h1', '/factory approve');
    assert.deepEqual(queueOf(r).fromTracker, [{ job: '21-epic-b', by: 'ann', action: 'approve', ok: true, result: 'Pick approved.' }]);
    const started = r.state('21-epic-b');
    assert.deepEqual([started.stage, started.waitingFor, started.blockedReason], ['intake', null, null]);
    assert.ok(!fakeTicket(r, 21).labels.includes('factory:needs-human'));
  } finally { r.cleanup(); }
  const cmd = plannerRepo({ enabled: true, autoPick: false });
  try {
    openPlan(cmd);
    assert.equal(applyRanking(cmd).code, 0);
    const ok = cmd.job('approve-human', '21-epic-b');
    assert.equal(ok.code, 0, ok.out);
    assert.equal(cmd.state('21-epic-b').stage, 'intake');
    assert.ok(present(fakeTicket(cmd, 21).comments.at(-1)).body.endsWith('pick approved by a human. Starting intake.'));
  } finally { cmd.cleanup(); }
  const fb = plannerRepo({ enabled: true, autoPick: false });
  try {
    openPlan(fb);
    assert.equal(applyRanking(fb).code, 0);
    const out = fb.job('feedback', '21-epic-b', 'only the API part');
    assert.equal(out.code, 0, out.out);
    const job = fb.state('21-epic-b');
    assert.deepEqual([job.stage, job.mistakes], ['intake', []]);
    assert.ok(existsSync(join(fb.root, 'factory', 'jobs', '21-epic-b', 'feedback-1.md')));
  } finally { fb.cleanup(); }
});

test('planner: a trusted reject on the picked issue stops its running job, even after a later factory comment (#385 AC23)', () => {
  const r = plannerRepo();
  try {
    openPlan(r);
    assert.equal(applyRanking(r).code, 0);
    comment385(r, 21, 'v1', '/factory approve');
    assert.equal(queueOf(r).fromTracker, undefined);
    assert.equal(r.state('21-epic-b').stage, 'intake');
    comment385(r, 21, 'v2', '/factory reject not now', 'NONE');
    assert.equal(queueOf(r).fromTracker, undefined);
    comment385(r, 21, 'v3', '/factory reject not now');
    assert.deepEqual(queueOf(r).fromTracker, [{ job: '21-epic-b', by: 'ann', action: 'reject', ok: true, result: 'Rejected.' }]);
    assert.deepEqual([r.state('21-epic-b').stage, r.state('21-epic-b').trackerSeen], ['rejected', 'v3']);
    assert.deepEqual(fakeTicket(r, 21).labels, ['priority:P1']);
  } finally { r.cleanup(); }
  const b = plannerRepo();
  try {
    openPlan(b);
    assert.equal(applyRanking(b).code, 0);
    comment385(b, 21, 'v1', '/factory reject not now');
    assert.equal(b.job('block', '21-epic-b', '--reason', 'wait').code, 0);
    assert.deepEqual(queueOf(b).fromTracker, [{ job: '21-epic-b', by: 'ann', action: 'reject', ok: true, result: 'Rejected.' }]);
    assert.equal(b.state('21-epic-b').stage, 'rejected');
  } finally { b.cleanup(); }
});

test('planner: a run that picked nothing is not offered again until the candidates change (#385 AC24)', () => {
  const r = plannerRepo();
  try {
    openPlan(r);
    const before = fakeState(r).calls.length;
    const a = applyRanking(r, '{"ranking":[{"issue":24,"reason":"no"}]}');
    assert.deepEqual([a.code, a.out.trim()], [0, 'Planning run P1 closed with no pick: the ranking names no eligible issue; not eligible: #24.']);
    const run = present(planRecord(r));
    assert.deepEqual([run.state, run.key, run.candidates, run.pick, run.job], ['none', '20:1,21:0', [{ issue: 20, tier: 1 }, { issue: 21, tier: 0 }], null, null]);
    assert.deepEqual(callNames(r, before), ['openTickets']);
    assert.deepEqual([jobCount(r), existsSync(plansPath(r, 'P1', 'apply.lock'))], [0, false]);
    assert.deepEqual(queueOf(r).planner, { unchanged: 'P1' });
    const forced = r.job('plan');
    assert.equal(plannerLines(forced)[0], 'Planning run P2 started with 2 candidates.');
  } finally { r.cleanup(); }
  const c = plannerRepo();
  try {
    openPlan(c);
    applyRanking(c, '{"ranking":[{"issue":24,"reason":"no"}]}');
    changeTicket(c, 24, (t) => t.labels.push('priority:P3'));
    assert.deepEqual(queueOf(c).planner, OFFER);
    assert.equal(plannerLines(c.job('plan'))[0], 'Planning run P2 started with 3 candidates.');
  } finally { c.cleanup(); }
});

test('planner: a tracker error is one blanked line, and queue never fails on it (#385 AC25 a)', () => {
  const head = 'Could not read open issues: ';
  for (const long of [false, true]) {
    const r = makeRepo({ planner: { enabled: true } });
    try {
      const stub = join(r.root, '.factory', 'gh.cjs');
      mkdirSync(dirname(stub), { recursive: true });
      const err = long ? `${r.root}${LINE_FEED}${'x'.repeat(400)}` : 'boom';
      writeFileSync(stub, [
        'const args = process.argv.slice(2);',
        `if (args.includes('number,title,body,labels,url')) { process.stderr.write(${JSON.stringify(err)}); process.exit(1); }`,
        "if (args[0] === 'issue' && args[1] === 'list') console.log('[]');",
      ].join(LINE_FEED));
      delete r.env.FACTORY_NO_GH;
      r.env.FACTORY_GH = stub;
      const check = (line: string) => {
        if (!long) return assert.equal(line, `${head}boom`);
        assert.ok(line.startsWith(`${head}<root> x`), line);
        assert.ok(!/[\r\n]/.test(line) && !line.includes(r.root), line);
        return assert.ok(line.length - head.length <= 300, line);
      };
      const q = r.job('queue');
      assert.equal(q.code, 0, q.out);
      check(JSON.parse(q.out).planner.warning);
      const p = r.job('plan');
      assert.equal(p.code, 1, p.out);
      assert.ok(p.out.startsWith('ERROR: '), p.out);
      check(p.out.trim().slice('ERROR: '.length));
      assert.deepEqual(readdirSync(plansPath(r)), []);
    } finally { r.cleanup(); }
  }
});

test('planner: a broken tracker at apply closes the run with no pick and no key (#385 AC25 b)', () => {
  const r = plannerRepo();
  try {
    openPlan(r);
    writeFileSync(join(r.root, '.factory', 'fake-tracker.json'), 'not json');
    const a = applyRanking(r);
    assert.equal(a.code, 0, a.out);
    assert.ok(a.out.startsWith("Planning run P1 closed with no pick: could not read open issues: The fake tracker's file <root>"), a.out);
    const run = present(planRecord(r));
    assert.deepEqual([run.state, run.key], ['none', null]);
    assert.ok(present(run.why).startsWith('could not read open issues: ') && !present(run.why).includes(r.root) && !/[\r\n]/.test(present(run.why)), present(run.why));
    assert.equal(jobCount(r), 0);
  } finally { r.cleanup(); }
});

test('planner: an unreadable run folder is skipped and listed before config problems (#385 AC25 c)', () => {
  const line = 'Planning run P7 has no readable plan.json; it is skipped.';
  const seed = (r: Repo) => {
    mkdirSync(plansPath(r, 'P7'), { recursive: true });
    writeFileSync(plansPath(r, 'P7', 'plan.json'), 'x');
    mkdirSync(plansPath(r, 'P8.tmp'));
  };
  const r = plannerRepo();
  try {
    seed(r);
    assert.deepEqual(queueOf(r).plannerProblems, [line]);
    const p = r.job('plan');
    assert.equal(p.code, 0, p.out);
    assert.deepEqual(plannerLines(p).slice(0, 2), [`Planner problem: ${line}`, 'Planning run P8 started with 2 candidates.']);
  } finally { r.cleanup(); }
  const c = plannerRepo({ enabled: true, autoPick: 'true' });
  try {
    seed(c);
    const problems = [line, 'planner.autoPick must be true or false (it is "true").'];
    assert.deepEqual(queueOf(c).plannerProblems, problems);
    assert.deepEqual(plannerLines(c.job('plan')).slice(0, 2), problems.map((x) => `Planner problem: ${x}`));
  } finally { c.cleanup(); }
});

test('planner: a missing, oversized or non-file ranking picks nothing and says why (#385 AC25 d)', () => {
  const r = plannerRepo();
  const planLines = (id: string) => readFileSync(plansPath(r, id, 'plan.md'), 'utf8').split(LINE_FEED);
  try {
    openPlan(r);
    const a = applyRanking(r, null);
    assert.equal(a.out.trim(), 'Planning run P1 closed with no pick: the ranking names no eligible issue.');
    assert.ok(planLines('P1').includes('- ranking.json is missing.'));
    const big = '- ranking.json is larger than 262144 bytes or not a regular file.';
    openPlan(r, 'P2');
    mkdirSync(plansPath(r, 'P2', 'ranking.json'));
    applyRanking(r, null, 'P2');
    assert.ok(planLines('P2').includes(big));
    openPlan(r, 'P3');
    applyRanking(r, ' '.repeat(262145), 'P3');
    assert.ok(planLines('P3').includes(big));
    assert.deepEqual([planRecord(r, 'P2').pick, planRecord(r, 'P3').pick, jobCount(r)], [null, null, 0]);
  } finally { r.cleanup(); }
});

test('planner: refusals, the two locks and repeats (#385 AC26)', () => {
  const usage = 'ERROR: Usage: plan  |  plan apply <run, such as P1> [--no-setup]';
  const r = plannerRepo();
  try {
    for (const args of [['plan', 'apply'], ['plan', 'apply', 'X1'], ['plan', 'foo']]) {
      const res = r.job(...args);
      assert.deepEqual([res.code, res.out.trim()], [1, usage], args.join(' '));
    }
    assert.equal(r.job('plan', 'apply', 'P9').out.trim(), 'ERROR: Planning run P9 has no readable plan.json.');
    mkdirSync(plansPath(r), { recursive: true });
    writeFileSync(plansPath(r, 'plan.lock'), '1');
    const locked = r.job('plan');
    assert.deepEqual([locked.code, locked.out.trim()], [1, 'ERROR: Planning run P1 is being created by another command (.factory/plans/plan.lock). If none is running, delete that file and run plan again.']);
    assert.deepEqual(readdirSync(plansPath(r)), ['plan.lock']);
    rmSync(plansPath(r, 'plan.lock'));
    openPlan(r);
    const again = r.job('plan');
    assert.deepEqual([again.code, plannerLines(again)], [0, ['Planning run P1 is open.', ...plannerHandoffFor('P1').split(LINE_FEED)]]);
    assert.equal(existsSync(plansPath(r, 'P2')), false);
    writeFileSync(plansPath(r, 'P1', 'apply.lock'), '1');
    const busy = applyRanking(r);
    assert.deepEqual([busy.code, busy.out.trim()], [1, 'ERROR: Planning run P1 is being applied by another command (.factory/plans/P1/apply.lock). If none is running, delete that file and run plan apply again.']);
    assert.deepEqual([planRecord(r).state, existsSync(plansPath(r, 'P1', 'apply.lock'))], ['open', true]);
    rmSync(plansPath(r, 'P1', 'apply.lock'));
    const cfgFile = join(r.root, 'factory', 'factory.config.json');
    const saved = readFileSync(cfgFile, 'utf8');
    writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(saved), planner: { enabled: false } }));
    const off = r.job('plan', 'apply', 'P1');
    assert.deepEqual([off.code, off.out.trim()], [1, 'ERROR: The planner is off (planner.enabled is false); planning run P1 stays open.']);
    assert.deepEqual([planRecord(r).state, existsSync(plansPath(r, 'P1', 'apply.lock'))], ['open', false]);
    const nothing = r.job('plan');
    assert.deepEqual([nothing.code, nothing.out.trim()], [0, 'Nothing to plan: the planner is off (planner.enabled is false).']);
    writeFileSync(cfgFile, saved);
    assert.equal(applyRanking(r).code, 0);
    const closed = r.job('plan', 'apply', 'P1');
    assert.deepEqual([closed.code, closed.out.trim()], [1, 'ERROR: Planning run P1 is already closed (picked).']);
  } finally { r.cleanup(); }
  const gh = makeRepo({ planner: { enabled: true } });
  try {
    mkdirSync(plansPath(gh, 'P1'), { recursive: true });
    writeFileSync(plansPath(gh, 'P1', 'plan.json'), JSON.stringify({ version: 1, id: 'P1', createdAt: '2026-12-14T00:00:00.000Z', state: 'open', key: '20:1,21:0', candidates: [{ issue: 20, tier: 1 }, { issue: 21, tier: 0 }], appliedAt: null, pick: null, job: null, why: null }));
    const off = gh.job('plan', 'apply', 'P1');
    assert.deepEqual([off.code, off.out.trim()], [1, 'ERROR: The tracker is off; planning run P1 stays open.']);
    assert.deepEqual([planRecord(gh).state, existsSync(plansPath(gh, 'P1', 'apply.lock'))], ['open', false]);
    const nothing = gh.job('plan');
    assert.deepEqual([nothing.code, nothing.out.trim()], [0, 'Nothing to plan: the tracker is off.']);
  } finally { gh.cleanup(); }
  const shelved = plannerRepo();
  try {
    for (const id of [20, 21]) changeTicket(shelved, id, (t) => t.labels.push('factory:shelved'));
    assert.equal(shelved.job('plan').out.trim(), 'Nothing to plan: no issue is eligible.');
    assert.deepEqual(queueOf(shelved).planner, { eligible: 0 });
  } finally { shelved.cleanup(); }
  const file = plannerRepo();
  try {
    writeFileSync(plansPath(file), 'not a folder');
    // A file at .factory/plans holds no runs: queue still answers, and plan cannot create its lock under it.
    const q = file.job('queue');
    assert.equal(q.code, 0, q.out);
    assert.deepEqual([JSON.parse(q.out).planner, JSON.parse(q.out).plannerProblems], [OFFER, undefined]);
    const p = file.job('plan');
    assert.equal(p.code, 1, p.out);
    assert.match(p.out.trim(), /^ERROR: Could not create \.factory\/plans\/plan\.lock \([A-Za-z]+\)\.$/);
    assert.equal(readFileSync(plansPath(file), 'utf8'), 'not a folder');
  } finally { file.cleanup(); }
});

test('planner: apply reads eligibility and tiers as they are then, among the run\'s candidates only (#385 AC27)', () => {
  const r = plannerRepo();
  try {
    openPlan(r);
    changeTicket(r, 21, (t) => t.labels.push('factory:shelved'));
    assert.equal(applyRanking(r, '{"ranking":[{"issue":21,"reason":"b"},{"issue":20,"reason":"a"}]}').code, 0);
    assert.deepEqual([planRecord(r).job, planRecord(r).why], ['20-epic-a', 'not eligible: #21']);
  } finally { r.cleanup(); }
  const b = plannerRepo();
  try {
    openPlan(b);
    changeTicket(b, 20, (t) => { t.labels = ['priority:P1']; });
    assert.equal(applyRanking(b, '{"ranking":[{"issue":20,"reason":"a"},{"issue":21,"reason":"b"}]}').code, 0);
    const run = present(planRecord(b));
    assert.deepEqual([run.pick, run.why, run.key, run.candidates], [20, '', '20:1,21:0', [{ issue: 20, tier: 1 }, { issue: 21, tier: 0 }]]);
  } finally { b.cleanup(); }
});

test('planner: the pick comment and plan.md hold the agent\'s text only cleaned and blanked (#385 AC28)', () => {
  const pickComment = (r: Repo) => present(fakeTicket(r, 21).comments.at(-1)).body;
  const reasonPart = (body: string) => present(present(body.split("Planner's reason: ")[1]).split('. It starts now.')[0]);
  const r = plannerRepo();
  try {
    changeTicket(r, 21, (t) => { t.title = `Epic${LINE_FEED}B`; });
    openPlan(r);
    const reason = `${r.root}/x${LINE_FEED}see @alice ${'z'.repeat(250)}`;
    assert.equal(applyRanking(r, JSON.stringify({ ranking: [{ issue: 21, reason }] })).code, 0);
    const body = pickComment(r);
    assert.ok(!body.includes(LINE_FEED) && body.includes('see `@alice` ') && !body.includes(r.root), body);
    assert.ok(reasonPart(body).replace('`@alice`', '@alice').length <= 200, body);
    assert.ok(readFileSync(plansPath(r, 'P1', 'plan.md'), 'utf8').includes('| #21 Epic B |'));
  } finally { r.cleanup(); }
  const cut = plannerRepo();
  try {
    openPlan(cut);
    assert.equal(applyRanking(cut, JSON.stringify({ ranking: [{ issue: 21, reason: `${'z'.repeat(190)} ${cut.root}/y` }] })).code, 0);
    assert.equal(reasonPart(pickComment(cut)), `${'z'.repeat(190)} <root>/y`);
  } finally { cut.cleanup(); }
});

test('planner: plan refuses while a run is being applied (#385 AC39)', () => {
  const lockOf = (r: Repo) => writeFileSync(plansPath(r, 'P1', 'apply.lock'), '1');
  const message = 'ERROR: Planning run P1 is being applied by another command (.factory/plans/P1/apply.lock). If none is running, delete that file and run plan again.';
  const r = plannerRepo();
  try {
    openPlan(r);
    assert.equal(applyRanking(r).code, 0);
    lockOf(r);
    const p = r.job('plan');
    assert.deepEqual([p.code, p.out.trim()], [1, message]);
    assert.deepEqual([existsSync(plansPath(r, 'P2')), existsSync(plansPath(r, 'plan.lock')), existsSync(plansPath(r, 'P1', 'apply.lock'))], [false, false, true]);
  } finally { r.cleanup(); }
  const open = plannerRepo();
  try {
    openPlan(open);
    lockOf(open);
    const p = open.job('plan');
    assert.deepEqual([p.code, p.out.trim()], [1, message]);
  } finally { open.cleanup(); }
});

test('planner: a pick whose worktree cannot be made leaves the run picked with no job and no lock (#385 AC40)', () => {
  const r = plannerRepo();
  try {
    openPlan(r);
    r.g('branch', 'factory/21-epic-b');
    const a = applyRanking(r, RANKING_AB, 'P1', r.jobProcess);
    assert.equal(a.code, 1, a.out);
    assert.ok(a.out.split(/\r?\n/).some((l) => l.startsWith('ERROR: Could not create worktree:')), a.out);
    const run = present(planRecord(r));
    assert.deepEqual([run.state, run.pick, run.job], ['picked', 21, null]);
    assert.equal(existsSync(join(r.root, 'factory', 'jobs', '21-epic-b')), false);
    assert.deepEqual([fakeTicket(r, 21).labels, fakeTicket(r, 21).comments], [['priority:P1'], []]);
    assert.equal(existsSync(plansPath(r, 'P1', 'apply.lock')), false);
    assert.deepEqual(queueOf(r).planner, OFFER);
  } finally { r.cleanup(); }
});

test('records: a decision publishes the job\'s stage files, redacted and scanned, on the local records branch; republishing an unchanged record writes nothing (#103)', () => {
  const r = makeRepo({ records: { enabled: true } });
  try {
    const { id } = createJob(r, '--title', 'Records', '--body', 'b');
    const key = ['gh', 'p_', 'abcdefghij'.repeat(4)].join('');
    r.jobFile(id, 'spec.md', `# Spec\nWorks in ${r.root}.\n`);
    r.jobFile(id, 'build-1.md', `token ${key}\n`);
    r.jobFile(id, 'brief-spec.md', 'not published\n');
    const out = r.job('reject', id, '--reason', 'not wanted');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /Record published: the branch factory-records of this repository, at jobs\/\S+\/ \(git show/);
    assert.match(out.out, /1 file\(s\) withheld by the secrets scan: build-1\.md\./);
    const files = r.g('ls-tree', '--name-only', `factory-records:jobs/${id}`).trim().split('\n');
    assert.deepEqual(files.sort(), ['index.md', 'issue.md', 'job.json', 'spec.md']);
    const spec = r.g('show', `factory-records:jobs/${id}/spec.md`);
    assert.ok(!spec.includes(r.root) && spec.includes('<root>'), spec);
    const projected = JSON.parse(r.g('show', `factory-records:jobs/${id}/job.json`));
    assert.equal(projected.recordVersion, 1);
    assert.ok(!('worktree' in projected) && !('usage' in projected));
    assert.match(r.g('show', `factory-records:jobs/${id}/index.md`), /### Withheld[^]*build-1\.md: github-token, line 1/);
    const record = present(r.state(id).record);
    assert.deepEqual([record.pending, record.pushed, record.link, present(record.withheld).map((w) => dig(w, 'name'))], [false, false, null, ['build-1.md']]);
    const tip = r.g('rev-parse', 'factory-records').trim();
    assert.equal(r.job('record', id).code, 0);
    assert.equal(r.g('rev-parse', 'factory-records').trim(), tip, 'an unchanged record writes no commit');
    assert.match(r.job('record', '--pending').out, /No record is pending\./);
    assert.equal(r.g('branch', '--show-current').trim(), 'main', 'the checkout never moved');
  } finally { r.cleanup(); }
});

test('records: off by default, and the record command says so (#103)', () => {
  const r = makeRepo();
  try {
    const { id } = createJob(r, '--title', 'Records off', '--body', 'b');
    const out = r.job('reject', id, '--reason', 'no');
    assert.ok(!out.out.includes('Record'), out.out);
    assert.equal(r.state(id).record, undefined);
    assert.match(r.job('record', id).out, /Job records are off/);
    assert.equal(r.job('record', id).code, 0);
  } finally { r.cleanup(); }
});

test('records: a ticket job with an origin pushes its record to the records branch there, without force (#103)', () => {
  const r = makeRepo({ tracker: { type: 'fake' }, records: { enabled: true } });
  try {
    fakeState(r, FT1);
    const origin = bareOrigin(r);
    const stub = join(origin, 'gh.cjs');
    writeFileSync(stub, "if (process.argv.includes('--body-file')) require('fs').readFileSync(0);\n");
    delete r.env.FACTORY_NO_GH;
    r.env.FACTORY_GH = stub;
    const { id } = createJob(r, '7');
    const out = r.job('reject', id, '--reason', 'not wanted');
    assert.equal(out.code, 0, out.out);
    const record = present(r.state(id).record);
    assert.deepEqual([record.pushed, record.pending], [true, false], out.out);
    const remote = execFileSync('git', ['--git-dir', origin, 'ls-tree', '--name-only', `factory-records:jobs/${id}`], { encoding: 'utf8' });
    assert.ok(remote.split('\n').includes('index.md'), remote);
    assert.equal(execFileSync('git', ['--git-dir', origin, 'rev-parse', 'factory-records'], { encoding: 'utf8' }).trim(), record.commit);
  } finally { r.cleanup(); }
});

test('budget: a job over its cap waits for a human at its next hand-out, approval grants a fresh cap, and a spent day stops new jobs (#149)', () => {
  const r = makeRepo({ budget: { unit: 'usd', job: { default: { low: 1, medium: 1, high: 1 } }, instance: { day: 5 } } });
  try {
    const { id } = createJob(r, '--title', 'Spender', '--body', 'b');
    // 100,000 legacy tokens at the highest rate of the price list (40 USD per million) is 4 USD: over the 1 USD cap.
    assert.equal(r.job('usage', id, '--stage', 'intake', '--tokens', '100000').code, 0);
    const queued = JSON.parse(r.job('queue').out);
    const held = r.state(id);
    assert.deepEqual([held.stage, held.waitingFor, held.prevStage], ['needs-human', 'budget', 'intake']);
    assert.match(present(held.blockedReason), /^Spending cap reached: ~\$4\.00 since the job started against the \$1\.00 cap/);
    assert.ok(queued.needsHuman.some((j: Rec) => j.id === id));
    assert.match(r.job('status', id).out, /budget: ~\$4\.00 of \$1\.00 \(stop\)/);

    const approved = r.job('approve-human', id);
    assert.equal(approved.code, 0, approved.out);
    const resumed = r.state(id);
    assert.deepEqual([resumed.stage, resumed.waitingFor, list(resumed.budgetGrants).length], ['intake', null, 1]);
    assert.match(r.job('status', id).out, /budget: ~\$0\.00 of \$1\.00 \(ok, 1 grant\)/);
    JSON.parse(r.job('queue').out);
    assert.equal(r.state(id).stage, 'intake', 'a fresh cap holds nothing');

    assert.equal(r.job('usage', id, '--stage', 'intake', '--tokens', '30000').code, 0);
    const day = JSON.parse(r.job('queue').out).budget;
    assert.equal(day.state, 'stop');
    assert.deepEqual(JSON.parse(r.job('queue').out).startNow, []);
    const refused = r.job('create', '--title', 'Another', '--body', 'b');
    assert.equal(refused.code, 1);
    assert.match(refused.out, /The day budget of this checkout is spent: ~\$5\.20 of \$5\.00/);
  } finally { r.cleanup(); }
});

// Function contracts (#446): the gate's contract check end to end. The spec's one criterion is AC1.
const SUM_BARE = 'export function sum(a, b) {\n  return a + b;\n}\n';
const sumWith = (tag: string) => `/**\n * Adds two numbers.\n * Requires: a and b are finite numbers.\n * Ensures (${tag}): returns a + b.\n */\n${SUM_BARE}`;
const CONTRACT_PROBLEM = 'Exported functions or classes were added or changed without a valid contract block, or a contract tag names no criterion of spec.md (listed under "Function contracts"). Add the block the function-contracts skill describes; do not remove the export or the tag to get past the check.';
const SUM_MISSING_ROW = '- BLOCKING `contract-missing` in src/sum.mjs:1: function sum has no /** */ doc block';

/** Commits `text` as src/sum.mjs in job `id`'s worktree, making the folder first. */
function commitSum(r: Repo, id: string, text: string) {
  mkdirSync(join(worktreeOf(r.state(id)), 'src'), { recursive: true });
  r.commit(id, 'src/sum.mjs', text);
}

test('contracts: the gate fails an uncontracted export, then an unknown tag, then passes a contracted one (#446 AC13)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add sum');
    specDone(r, id);
    commitSum(r, id, SUM_BARE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    let gate = jobText(r, id, 'gate-1.md');
    assert.ok(present(present(gate.split('## Must fix\n\n')[1]).split('\n\n')[0]).split('\n').includes(`- ${CONTRACT_PROBLEM}`), gate);
    assert.ok(gate.includes(`## Function contracts\n\nMode \`public\`: 1 public declaration checked in changed JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift files.\n\n${SUM_MISSING_ROW}`), gate);
    assert.ok(gate.indexOf('## Acceptance criteria evidence') < gate.indexOf('## Function contracts'));
    assert.equal(r.state(id).stage, 'build');
    assert.ok(jobText(r, id, 'brief-builder.md').includes("## Function contracts\n\nThis project's `contracts` setting is `public`."));

    commitSum(r, id, sumWith('AC7'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('- BLOCKING `contract-unknown-criterion` in src/sum.mjs:4: AC7 is not a criterion of spec.md'), gate);
    assert.ok(!gate.includes('contract-missing'), gate);

    commitSum(r, id, sumWith('AC-1'));
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('- BLOCKING `contract-untested` in src/sum.mjs:6: function sum is new and contracted, but no test file this diff changes names it'));

    mkdirSync(join(worktreeOf(r.state(id)), 'test'), { recursive: true });
    r.commit(id, 'test/sum.test.mjs', "import { sum } from '../src/sum.mjs';\nif (sum(1, 2) !== 3) throw new Error('sum');\n");
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes('## Function contracts\n\nMode `public`: 1 public declaration checked in changed JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ and Swift files.\n\nNo findings.'));
  } finally { r.cleanup(); }
});

test('contracts: off turns the gate check and every brief section off, and a branch cannot turn it off (#446 AC14)', () => {
  const off = makeRepo({ contracts: 'off' });
  try {
    const id = toBuild(off, 'Add sum');
    specDone(off, id);
    commitSum(off, id, SUM_BARE);
    assert.match(off.job('gate', id).out, /Gate PASSED/);
    assert.ok(!jobText(off, id, 'gate-1.md').includes('## Function contracts'));
    for (const brief of ['brief-builder.md', 'brief-spec.md', 'brief-reviewers.md', 'brief.md']) assert.ok(!jobText(off, id, brief).includes('## Function contracts'), brief);
  } finally { off.cleanup(); }
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add sum');
    specDone(r, id);
    const config = JSON.parse(readFileSync(join(r.root, 'factory', 'factory.config.json'), 'utf8'));
    r.commit(id, 'factory/factory.config.json', JSON.stringify({ ...config, contracts: 'off' }));
    commitSum(r, id, SUM_BARE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.ok(jobText(r, id, 'gate-1.md').includes(SUM_MISSING_ROW));
  } finally { r.cleanup(); }
});

test('contracts: the same contract finding twice in a row goes to a human (#446 AC15)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Add sum');
    specDone(r, id);
    commitSum(r, id, SUM_BARE);
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    assert.match(r.job('gate', id).out, /Gate FAILED the same way twice: not converging\./);
    const s = r.state(id);
    assert.equal(s.stage, 'needs-human');
    assert.ok(present(s.blockedReason).includes('scan main contract-missing src/sum.mjs'), present(s.blockedReason));
  } finally { r.cleanup(); }
});

test('contracts: an invalid contracts value stops every job.mjs command (#446 AC2)', () => {
  const r = makeRepo();
  try {
    const path = join(r.root, 'factory', 'factory.config.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), contracts: 'strict' }));
    for (const command of [['status'], ['list']]) {
      const out = r.job(...command);
      assert.deepEqual([out.code, out.out.trim()], [1, 'ERROR: contracts must be one of: off, public, all (it is "strict").'], command.join(' '));
    }
  } finally { r.cleanup(); }
});

test('custom reviewers: a missing rules file stops every command; with it, the reviewer is routed, named in NEXT: and gives its verdict (#483)', () => {
  const r = makeRepo({ routing: { custom: { 'house-rules': { always: true } } } });
  try {
    const refused = r.job('queue');
    assert.equal(refused.code, 1);
    assert.match(refused.out, /routing\.custom names the reviewer "house-rules", but factory\/custom\/reviewers\/house-rules\.md is missing/);
    mkdirSync(join(r.root, 'factory', 'custom', 'reviewers'), { recursive: true });
    mkdirSync(join(r.root, 'factory', 'custom', 'guidelines'), { recursive: true });
    writeFileSync(join(r.root, 'factory', 'custom', 'reviewers', 'house-rules.md'), '# House rules\n\n- Every exported function has a doc comment.\n');
    onMain(r, 'factory/custom/guidelines/spec.md', '# Spec guidelines\n\n- Name the feature flag.\n');
    const id = toBuild(r, 'Add a report', ['--risk', 'low', '--surfaces', 'logic'], 'feature');
    assert.deepEqual(r.state(id).reviewers.map((x) => x.name), ['code', 'qa', 'house-rules']);
    assert.match(jobText(r, id, 'brief-spec.md'), /`factory\/custom\/guidelines\/spec\.md`/);
    assert.doesNotMatch(jobText(r, id, 'brief-builder.md'), /Team guidelines/);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const gate = r.job('gate', id);
    assert.match(gate.out, /Gate PASSED/);
    assert.match(gate.out, /"factory-reviewer-custom" as house-rules \(model sonnet, whole diff\)/);
    passReviews(r, id);
    assert.equal(present(present(r.state(id).verdicts[1])['house-rules']).verdict, 'pass');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- the mutation check (#487)

const MU_HEAD = "const assert = require('node:assert');\nconst test = require('node:test');\nconst ok = require('../lib/ok.js');\n";
const MU_CODE: [string, string] = ['lib/ok.js', 'module.exports = (a, b) => a > 0 && b > 0;\n'];
// Passes on the mutant `a >= 0 && b > 0` too: nothing tries a = 0.
const MU_WEAK: [string, string] = ['test/ok.test.js', `${MU_HEAD}test('both positive', () => assert.equal(ok(1, 1), true));\n`];
const MU_STRONG: [string, string] = ['test/ok.test.js', `${MU_HEAD}test('both positive', () => assert.equal(ok(1, 1), true));\ntest('zero is not positive', () => assert.equal(ok(0, 1), false));\n`];
const muConfig = (mode: string, minRisk = 'low') => ({ regression: { cmd: 'node --test {files}' }, mutation: { mode, minRisk, max: 5 } });

test('mutation check: a mutant the tests miss is listed for the reviewers, the code is put back, and the record counts it (#487)', () => {
  const r = makeRepo(muConfig('flag'));
  try {
    const id = regressionJob(r, [MU_CODE, MU_WEAK], { type: 'chore', main: [] });
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes([
      '## Mutants',
      '',
      '1 of 1 mutant survived: the test files (`test/ok.test.js`) still pass with this change to the code. Add or tighten a test that fails on each, or say in the build note why the change cannot alter behaviour. Reviewers: judge each survivor as a missing test.',
      '',
      '| Where | Change | Result |',
      '|---|---|---|',
      '| `lib/ok.js:1` | `>` to `>=` | survived: no test failed |',
    ].join('\n')), gate);
    assert.deepEqual(present(r.state(id).lastGate).mutation, { rule: 'run', mode: 'flag', killed: 0, survived: 1, stale: 0 });
    const wt = worktreeOf(r.state(id));
    assert.equal(readFileSync(join(wt, 'lib', 'ok.js'), 'utf8'), MU_CODE[1]);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }), '');
  } finally { r.cleanup(); }
});

test('mutation check: in block mode a surviving mutant fails the gate; a test that catches it passes; below minRisk nothing runs (#487)', () => {
  const r = makeRepo(muConfig('block'));
  try {
    const weak = regressionJob(r, [MU_CODE, MU_WEAK], { type: 'chore', main: [] });
    assert.match(r.job('gate', weak).out, /Gate FAILED/);
    assert.ok(jobText(r, weak, 'gate-1.md').includes('- Mutation check: 1 mutant of the added code survived the test files (listed under "Mutants").'));
    assert.equal(r.state(weak).stage, 'build');
    const strong = regressionJob(r, [MU_CODE, MU_STRONG], { type: 'chore', main: [] });
    assert.match(r.job('gate', strong).out, /Gate PASSED/);
    assert.ok(jobText(r, strong, 'gate-1.md').includes('## Mutants\n\nThe mutant was caught by the test files.'));
    assert.deepEqual(present(r.state(strong).lastGate).mutation, { rule: 'run', mode: 'block', killed: 1, survived: 0, stale: 0 });
  } finally { r.cleanup(); }
  const high = makeRepo(muConfig('block', 'high'));
  try {
    const id = regressionJob(high, [MU_CODE, MU_WEAK], { type: 'chore', main: [] });
    assert.match(high.job('gate', id).out, /Gate PASSED/);
    assert.ok(jobText(high, id, 'gate-1.md').includes('## Mutants\n\nMutation check not run: the job is below `mutation.minRisk`.'));
    assert.deepEqual(present(high.state(id).lastGate).mutation, { rule: 'below-risk' });
  } finally { high.cleanup(); }
});

test('shWithin: passes the exit code on, and past its time limit ends the command and every process it started (#487)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'within-'));
  try {
    const node = (code: string) => `"${process.execPath}" -e "${code}"`;
    assert.deepEqual([shWithin(node('process.exit(0)'), dir, 10000).code, shWithin(node('process.exit(3)'), dir, 10000).code], [0, 3]);
    // A loop that writes its own pid: after the limit the call returns 124 and that process is gone.
    const r = shWithin(node("require('fs').writeFileSync('pid.txt', String(process.pid)); setInterval(() => {}, 1000)"), dir, 1500);
    assert.deepEqual([r.code, r.timedOut], [124, true]);
    const pid = Number(readFileSync(join(dir, 'pid.txt'), 'utf8'));
    assert.ok(pid > 0);
    assert.equal(alive(pid), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- acceptance tests (#488)

const AT_TEST: [string, string] = ['test/ok.acceptance.test.js', `${MU_HEAD}test('AC1: zero is not positive', () => assert.equal(ok(0, 1), false));\n`];
const AT_WRONG: [string, string] = ['lib/ok.js', 'module.exports = (a, b) => a >= 0 && b > 0;\n'];
const atConfig = (mode: string) => ({ regression: { cmd: 'node --test {files}' }, acceptance: { mode, minRisk: 'low' } });
const atWrite = (r: Repo, id: string, [path, text]: [string, string]) => {
  const file = join(r.root, 'factory', 'jobs', id, 'acceptance', ...path.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
// A refactor job planned with the acceptance stage, taken through it with AT_TEST, then built with `code` and MU_WEAK.
function acceptanceJob(r: Repo, code: [string, string]) {
  const id = toBuild(r, 'Tighten ok', undefined, 'refactor');
  specDone(r, id);
  assert.equal(r.state(id).stage, 'acceptance');
  atWrite(r, id, AT_TEST);
  assert.equal(r.job('acceptance-done', id).code, 0);
  const wt = worktreeOf(r.state(id));
  writeAt(wt, code[0], code[1]);
  writeAt(wt, present(MU_WEAK[0]), present(MU_WEAK[1]));
  r.commit(id, present(MU_WEAK[0]), present(MU_WEAK[1]));
  return id;
}

test('acceptance tests: the stage runs after the accepted spec, acceptance-done checks and hashes the files, then the build starts (#488)', () => {
  const r = makeRepo(atConfig('flag'));
  try {
    const id = toBuild(r, 'Tighten ok', undefined, 'refactor');
    assert.equal(present(r.state(id).plan).acceptance, true);
    assert.ok(present(r.state(id).plan).stages.includes('acceptance tests'));
    assert.ok(jobText(r, id, 'brief-builder.md').includes('- **Acceptance tests:** on.'));
    const out = specDone(r, id).out;
    assert.equal(r.state(id).stage, 'acceptance');
    assert.match(out, /NEXT: delegate to agent "factory-acceptance"/, out);
    assert.match(out, /then: .* acceptance-done /, out);
    // Nothing written, a file that is not a test, and a path the worktree already has are refused.
    const empty = r.job('acceptance-done', id);
    assert.equal(empty.code, 1);
    assert.match(empty.out, /holds no test file/);
    atWrite(r, id, ['src/notes.txt', 'x\n']);
    assert.match(r.job('acceptance-done', id).out, /`src\/notes.txt` is not a test file/);
    rmSync(join(r.root, 'factory', 'jobs', id, 'acceptance', 'src'), { recursive: true });
    writeAt(worktreeOf(r.state(id)), present(AT_TEST[0]), 'already here\n');
    atWrite(r, id, AT_TEST);
    assert.match(r.job('acceptance-done', id).out, /already exists in the worktree/);
    rmSync(join(worktreeOf(r.state(id)), ...AT_TEST[0].split('/')));
    const done = r.job('acceptance-done', id);
    assert.equal(done.code, 0, done.out);
    assert.match(done.out, /Acceptance tests written: test\/ok\.acceptance\.test\.js\./);
    const { stage, acceptance } = r.state(id);
    assert.equal(stage, 'build');
    assert.deepEqual(dig(acceptance, 'files'), [AT_TEST[0]]);
    assert.match(str(dig(acceptance, 'hashes', AT_TEST[0])), /^[0-9a-f]{64}$/);
  } finally { r.cleanup(); }
});

test('acceptance tests: the gate runs them over the build and takes them away; flag lists a failure, block fails the gate, a dispute or a change is named (#488)', () => {
  const r = makeRepo(atConfig('flag'));
  try {
    const id = acceptanceJob(r, AT_WRONG);
    const out = r.job('gate', id).out;
    assert.match(out, /Gate PASSED/, out);
    const gate = jobText(r, id, 'gate-1.md');
    assert.ok(gate.includes('## Acceptance tests\n\n`test/ok.acceptance.test.js` fails: the build does not do what the spec\'s criteria say'), gate);
    assert.ok(gate.includes('| `test/ok.acceptance.test.js` | fail |'), gate);
    assert.deepEqual(present(r.state(id).lastGate).acceptance, { rule: 'run', mode: 'flag', runs: 1, failed: 1, disputed: 0, changed: 0 });
    const wt = worktreeOf(r.state(id));
    assert.equal(existsSync(join(wt, 'test', 'ok.acceptance.test.js')), false);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }), '');
  } finally { r.cleanup(); }
  const b = makeRepo(atConfig('block'));
  try {
    const wrong = acceptanceJob(b, AT_WRONG);
    assert.match(b.job('gate', wrong).out, /Gate FAILED/);
    assert.ok(jobText(b, wrong, 'gate-1.md').includes('- Acceptance tests: 1 file written from the spec fails on this build (listed under "Acceptance tests").'));
    assert.equal(b.state(wrong).stage, 'build');
    // The builder disputes the test: the gate passes and the reviewers judge it.
    const note = join(b.root, 'factory', 'jobs', wrong, 'build-1.md');
    writeFileSync(note, `${readFileSync(note, 'utf8')}\n## Acceptance disputes\n- \`${AT_TEST[0]}\`: AC1 allows zero.\n`);
    assert.match(b.job('gate', wrong).out, /Gate PASSED/);
    assert.ok(jobText(b, wrong, 'gate-1.md').includes('| `test/ok.acceptance.test.js` | fail, disputed in the build note |'));
    const right = acceptanceJob(b, MU_CODE);
    assert.match(b.job('gate', right).out, /Gate PASSED/);
    assert.ok(jobText(b, right, 'gate-1.md').includes('## Acceptance tests\n\nThe acceptance tests pass.'));
    // Weakening the job folder's copy after it was accepted fails the gate, even though the weakened test passes.
    const weakened = acceptanceJob(b, AT_WRONG);
    atWrite(b, weakened, [AT_TEST[0], `${MU_HEAD}test('AC1: zero is not positive', () => assert.ok(true));\n`]);
    assert.match(b.job('gate', weakened).out, /Gate FAILED/);
    assert.ok(jobText(b, weakened, 'gate-1.md').includes('- Acceptance tests: 1 changed after it was accepted (listed under "Acceptance tests").'));
  } finally { b.cleanup(); }
});

// ---------------------------------------------------------------- claims about another tool (lesson L68, #449)

test('Tool probes: spec-done refuses a claim about how a tool treats an input until a probe row records the command and its output (#449)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Keep diagram semicolons');
    const spec = readFileSync(join(r.root, 'factory', 'jobs', id, 'spec.md'), 'utf8');
    r.jobFile(id, 'spec.md', `${spec}\n## Assumptions\n- The diagram keeps its semicolons, since mermaid accepts a semicolon after a node.\n`);
    const refused = r.job('spec-done', id);
    assert.equal(refused.code, 1);
    assert.match(refused.out, /the Tool probes check \(lesson L68\)/, refused.out);
    assert.ok(jobText(r, id, 'probes-1.md').includes('# Tool probes, spec round 1: FAIL'));
    r.jobFile(id, 'spec.md', `${spec}\n## Tool probes\n| Tool | Command | Output |\n|---|---|---|\n| mermaid | \`node test/tools/mermaid-oracle.mjs --file p.md\` | \`1 diagram: 1 parses, 0 fails, 0 errors\` |\n\n## Assumptions\n- The diagram keeps its semicolons, since mermaid accepts a semicolon after a node.\n`);
    const done = r.job('spec-done', id);
    assert.equal(done.code, 0, done.out);
  } finally { r.cleanup(); }
});

test('Tool probes: grill refuses a spec check that lets a no-answer probe row pass unasked, until it asks a person or cites what answers it (#508)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Keep diagram semicolons', undefined, 'feature');
    const spec = readFileSync(join(r.root, 'factory', 'jobs', id, 'spec.md'), 'utf8');
    r.jobFile(id, 'spec.md', `${spec}\n## Tool probes\n| Tool | Command | Output |\n|---|---|---|\n| mermaid | \`node test/tools/mermaid-oracle.mjs --file p.md\` | no answer: the oracle could not download mermaid |\n\n## Assumptions\n- The diagram keeps its semicolons, since mermaid accepts a semicolon after a node.\n`);
    assert.equal(r.job('spec-done', id).code, 0, 'spec-done accepts a no-answer row');
    const dir = join(r.root, 'factory', 'jobs', id);
    r.jobFile(id, 'grill-1.md', READABLE_GRILL);
    for (const result of ['clear', 'revise']) {
      const out = r.job('grill', id, '--result', result);
      assert.deepEqual([out.code, r.state(id).stage], [1, 'grill'], result);
      assert.ok(out.out.includes('the "## Tool probes" row of spec.md for mermaid says no answer, and grill-1.md neither asks a person about it nor names what answers it.'), out.out);
    }
    assert.deepEqual(refusals(dir), [['grill-refused', 'tool probes'], ['grill-refused', 'tool probes']]);
    r.jobFile(id, 'grill-1.md', READABLE_GRILL.replace('The claim about `src/app.js` holds.', 'mermaid accepts the semicolon: https://mermaid.js.org/syntax/flowchart.html says so.'));
    const done = r.job('grill', id, '--result', 'revise');
    assert.equal(done.code, 0, done.out);
  } finally { r.cleanup(); }
});

test('pull request feedback (#502): people\'s comments on a merged job\'s pull request are recorded once, written to pr-comments.md and send it to the retro', () => {
  const r = makeRepo();
  const h = makeHost(r);
  try {
    const id = toBuild(r, 7);
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    passAllReviews(r, id);
    r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
    assert.equal(r.state(id).stage, 'merged');
    const said = 'Please reuse the formatDate helper instead of a second one.';
    h.host({ view: { state: 'MERGED', comments: [
      { id: 'IC_1', author: { login: 'ann' }, body: said, createdAt: '2026-12-02T00:00:00Z' },
      { id: 'IC_2', author: { login: 'ann' }, body: 'Thanks!', createdAt: '2026-12-02T00:00:00Z' },
      { id: 'IC_3', author: { login: 'helper[bot]' }, body: said, createdAt: '2026-12-02T00:00:00Z' },
    ], reviews: [] } });
    const out = r.job('corrections');
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, new RegExp(`Job ${id}: 1 pull request comment\\(s\\) from people recorded in pr-comments\\.md; it goes back to the retro\\.`), out.out);
    const s = r.state(id);
    assert.deepEqual(s.reviewComments, [{ id: 'IC_1', kind: 'comment', at: '2026-12-02T00:00:00Z' }]);
    assert.deepEqual(present(s.mistakes).filter((m) => m.kind === 'human-review-comment').map((m) => [m.stage, m.detail]), [['review', `comment: ${said}`]]);
    assert.equal(s.learn, 'pending');
    assert.ok(jobText(r, id, 'pr-comments.md').includes(`## 1. Comment, 2026-12-02\n\n> ${said}`));
    assert.doesNotMatch(r.job('corrections').out, /pull request comment/, 'recorded once');
    assert.deepEqual(JSON.parse(r.job('stats').out).reviewComments, { ended: 1, commented: 1, comments: 1 });
  } finally { r.cleanup(); }
});

test('size budget (#510): over growth.budget a growing job goes to a human at approval; under it the approver decides', () => {
  for (const [budget, over] of [[1, true], [1000000, false]]) {
    const r = makeRepo({ growth: { budget } });
    try {
      const id = toBuild(r, 'Grow the repository');
      specDone(r, id);
      r.commit(id, 'a.txt', 'a\n');
      assert.match(r.job('gate', id).out, /Gate PASSED/);
      passAllReviews(r, id);
      const s = r.state(id);
      if (over) {
        assert.equal(s.stage, 'needs-human');
        assert.equal(present(s.approval).decidedBy, 'code');
        assert.equal(present(present(s.approval).escalations).length, 1, JSON.stringify(present(s.approval).escalations));
        assert.match(str(present(present(s.approval).escalations)[0]), /^The merge brings the repository to \d+ lines, over growth\.budget \(1\); this job adds 1 net\. Approve it and raise growth\.budget with the reason, or send it back for a smaller change$/);
      } else {
        assert.equal(s.stage, 'approve');
        r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
        assert.equal(r.state(id).stage, 'merged');
      }
    } finally { r.cleanup(); }
  }
});

// Duplicated code (#504): the gate's duplication check end to end.
const MEAN_BODY = ['  const a = input.trim();', '  const b = a.split(",");', '  const c = b.map(Number);', '  const d = c.filter(Number.isFinite);', '  const e = d.reduce((x, y) => x + y, 0);', '  return e / d.length;'];
const meanFn = (name: string) => [`function ${name}(input) {`, ...MEAN_BODY, '}', `module.exports = { ${name} };`, ''].join('\n');

test('duplication: the gate lists a copied run as a warning and passes; under block it fails; a test file copy is not read (#504)', () => {
  for (const [mode, result] of [['flag', /Gate PASSED/], ['block', /Gate FAILED/]] satisfies [string, RegExp][]) {
    const r = makeRepo({ duplication: { mode, minLines: 6 } });
    try {
      onMain(r, 'stats.js', meanFn('average'));
      const id = toBuild(r, 'Add mean');
      specDone(r, id);
      r.commit(id, 'mean.js', meanFn('mean'));
      assert.match(r.job('gate', id).out, result, mode);
      const gate = jobText(r, id, 'gate-1.md');
      const level = mode === 'block' ? 'BLOCKING' : 'warning';
      assert.ok(gate.includes(`## Duplicated code\n\nMode \`${mode}\`, runs of 6 or more meaningful added lines, against 3 source file(s).\n\n- ${level} \`duplicated-block\` mean.js:2-7 (6 meaningful lines) repeats stats.js:2.`), gate);
      assert.equal(gate.includes('The diff copies code that already exists in the repository'), mode === 'block', gate);
    } finally { r.cleanup(); }
  }
  const r = makeRepo();
  try {
    onMain(r, 'stats.js', meanFn('average'));
    const id = toBuild(r, 'Add a test');
    specDone(r, id);
    mkdirSync(join(worktreeOf(r.state(id)), 'test'), { recursive: true });
    r.commit(id, 'test/mean.test.js', meanFn('mean'));
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    assert.ok(!jobText(r, id, 'gate-1.md').includes('## Duplicated code'), 'a diff that adds to no source file reads nothing');
  } finally { r.cleanup(); }
});
