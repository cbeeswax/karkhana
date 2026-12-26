// The job tests' harness: each test's own throwaway repository, the job.mjs command runner, and the helpers that drive a job through its stages, stub a code host and keep a fake tracker (split from job.test.mts, #584).
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRIEF_ROLES,
  COMMIT_LOG_FORMAT,
  commitRecords,
} from '../factory/lib/core.mts';
import { FX_SPEC, FX_SRC, lf } from './context-pack-fixtures.mts';
import { runInProcess } from './run-in-process.mts';
import { dig, isPlain, lookup } from '../factory/lib/core/values.mts';
import type { GateCheck, HistoryEntry, Job, JobVerdict, LastGate } from '../factory/lib/core/types.mts';
import {
  BUILD_NOTE,
  CRITERIA,
  FT1,
  CLEAR_GRILL,
  HUMAN_GRILL,
  LENS_ANSWERS,
  PRESCOPED_TICKETS,
  PROBES_BEYOND,
  PR_DESCRIPTION,
  repeatGrill,
  review,
} from './job-fixtures.mts';

export const JOB = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/job.mjs');

// One template repository per config, built the first time a process asks for it and removed when the process ends.
// Each test gets its own copy, so no test ever runs in a template or sees another test's repository.
export const templates = new Map<string, string>();
after(() => { for (const dir of templates.values()) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** The config a test's repository starts with, over the template's checks and approval; `memory` is merged field by field. */
export interface RepoConfig {
  memory?: Record<string, unknown>;
  [key: string]: unknown;
}

/** What one job.mjs command gave: its exit code (null when a signal ended the process) and its stdout, then its stderr. */
export interface CommandResult {
  code: number | null;
  out: string;
}

/** A reviewer as a job stores it: its name, and the model it runs on. */
interface StoredReviewer {
  name: string;
  model?: unknown;
}

/** A record in job.json whose fields a test compares as they are. */
export type Rec = Record<string, unknown>;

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
export interface JobState extends Job {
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
export function list(v: unknown): unknown[] {
  assert.ok(Array.isArray(v), `not a list: ${JSON.stringify(v)}`);
  return v;
}

/** `v` when it is a string; otherwise the test fails. */
export function str(v: unknown): string {
  assert.ok(typeof v === 'string', `not a string: ${JSON.stringify(v)}`);
  return v;
}

/** `v`, when it is neither undefined nor null; otherwise the test fails, naming `what`. */
export function present<T>(v: T, what = 'a value the test reads'): NonNullable<T> {
  assert.ok(v !== undefined && v !== null, `${what} is missing`);
  return v;
}

/** A test's own repository: its root, the env its commands get, and the helpers that run git and job.mjs in it. */
export interface Repo {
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
export function commandEnv(root: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...process.env, FACTORY_ROOT: root, ...env };
  delete merged.NODE_TEST_CONTEXT;
  // A command records the unrecorded runs of the agent session it runs in (#650): a test never reads the transcripts of
  // the session running the tests, only those the repository's own env names.
  if (!Object.hasOwn(env, 'CLAUDE_CODE_SESSION_ID')) delete merged.CLAUDE_CODE_SESSION_ID;
  if (!Object.hasOwn(env, 'CLAUDE_CONFIG_DIR')) merged.CLAUDE_CONFIG_DIR = join(root, '.factory', 'no-claude-config');
  return merged;
}

// Env names whose values a worker takes from the test process, not from its own env copy (test/run-in-process.mts).
const PROCESS_ENV_KEYS = new Set(['HOME', 'USERPROFILE', 'NODE_OPTIONS']);

/**
 * How often and how far apart the harness retries removing a test repository. On Windows a folder stays locked for a
 * moment after a process that ran in it is killed, and the default five tries about 1.5 seconds in all were too few
 * under the full suite (#670). Node waits one step longer on each try, so these wait up to about 42 seconds (#686), and only
 * when a removal fails.
 */
const CLEANUP_RETRIES = 20;
const CLEANUP_RETRY_MS = 200;

/**
 * Whether a job.mjs command runs as its own node process rather than in a worker thread: when `value` (the
 * FACTORY_TEST_OUT_OF_PROCESS switch) is exactly '1', or when the repository's own `env` sets a name a worker cannot
 * honour, in any letter case.
 */
export function useProcessRoute(value: string | undefined, env: NodeJS.ProcessEnv): boolean {
  return value === '1' || Object.keys(env).some((key) => PROCESS_ENV_KEYS.has(key.toUpperCase()));
}

export function makeRepo(config: RepoConfig = {}): Repo {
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
  return { root, env, g, job, jobProcess, state, record, jobFile, commit, cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: CLEANUP_RETRIES, retryDelay: CLEANUP_RETRY_MS }) };
}

/** Runs `create` and returns the new job's id with the output. create prints the id, so no `job list` launch is needed. */
export function createJob(r: Repo, ...args: unknown[]): { id: string; out: string } {
  const created = r.job('create', ...args);
  assert.equal(created.code, 0, created.out);
  const id = /^Created job (\S+) on branch /m.exec(created.out)?.[1];
  assert.ok(id, `create printed no job id:\n${created.out}`);
  return { id, out: created.out };
}

// The ones a spec does not have yet, so a job a re-route gives a new lens reviewer answers it in its next spec round.
const lensSections = (r: Repo, id: string, spec = '') => (r.state(id).reviewers ?? []).map((rv) => lookup(LENS_ANSWERS, rv.name) ?? '').filter((s) => s && !spec.includes(present(s.split('\n')[1]))).join('');

export function toBuild(r: Repo, title?: string | number, intake = ['--risk', 'low', '--surfaces', 'logic'], type = 'chore') {
  const { id } = createJob(r, ...(typeof title === 'number' ? [String(title)] : ['--title', title]), '--no-setup');
  r.jobFile(id, 'intake.md', '# Intake\n');
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', type, ...intake, '--reason', 'fine').code, 0);
  if (r.state(id).stage === 'design') { r.jobFile(id, 'design.md', '# Design\n'); assert.equal(r.job('design-done', id).code, 0); }
  r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}${lensSections(r, id)}`);
  return id;
}

// A spec writer's revision: a new line after spec.md's first, so a later spec check does not see an unchanged spec, and
// a section for each lens reviewer the job gained since (#482).
export function reviseSpec(r: Repo, id: string) {
  const { specRound } = r.state(id);
  const spec = jobText(r, id, 'spec.md');
  const revised = (specRound > 1 ? spec.replace(/^(.*\n)/, `$1Revision ${specRound}.\n`) : spec) + lensSections(r, id, spec);
  if (revised !== spec) r.jobFile(id, 'spec.md', revised);
}

// `text` with an "## Earlier gaps" table answering every earlier item brief-grill.md lists, each `closed` ('yes' or 'no'),
// before its RESULT: line or else at its end; `text` unchanged when the brief lists none (#253).
export function withEarlier(r: Repo, id: string, text: string, closed = 'yes') {
  const ids = [...jobText(r, id, 'brief-grill.md').matchAll(/^### ([QG][1-9]\d*\.[1-9]\d*) \(grill-/gm)].map((m) => m[1]);
  if (!ids.length) return text;
  const table = ['## Earlier gaps', '| Gap | Closed | Where |', '|---|---|---|', ...ids.map((g) => `| ${g} | ${closed} | ${closed === 'yes' ? 'Revision line' : ''} |`), ''].join('\n');
  const at = text.search(/^RESULT: /m);
  return at < 0 ? `${text.replace(/\n*$/, '\n')}\n${table}` : `${text.slice(0, at)}${table}\n${text.slice(at)}`;
}

// The spec is written; pass the spec check so the job moves on.
export function specDone(r: Repo, id: string, result = 'clear') {
  let out: CommandResult = { code: null, out: '' };
  if (r.state(id).stage === 'spec') { reviseSpec(r, id); out = r.job('spec-done', id); assert.equal(out.code, 0); }
  if (r.state(id).stage !== 'grill') return out;
  r.jobFile(id, `grill-${r.state(id).specRound}.md`, withEarlier(r, id, result === 'clear' ? CLEAR_GRILL : HUMAN_GRILL));
  return r.job('grill', id, '--result', result, '--summary', 'checked');
}

// Every reviewer passes; returns the last verdict's output.
export function passReviews(r: Repo, id: string) {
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
export function passAllReviews(r: Repo, id: string) {
  passReviews(r, id);
  if (r.state(id).stage === 'approve') r.jobFile(id, 'decision.md', '# Decision\n');
}

// A job built, gated and reviewed, waiting for `approve`.
export function toApprove(r: Repo, title: string | number, file: string, text: string) {
  const id = toBuild(r, title);
  specDone(r, id);
  r.commit(id, file, text);
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  passAllReviews(r, id);
  return id;
}

// Another job merges first: a commit lands on main in the main checkout. Returns its sha.
export function onMain(r: Repo, file: string, text: string) {
  writeFileSync(join(r.root, file), text);
  r.g('add', '-A');
  r.g('commit', '-q', '-m', `main: ${file}`);
  return r.g('rev-parse', 'HEAD').trim();
}

/** A job's worktree folder; it fails the test for a job with none (a finished job adopted from another instance). */
export function worktreeOf(s: Job): string {
  assert.ok(typeof s.worktree === 'string', `job ${s.id} has no worktree`);
  return s.worktree;
}

export const jobText = (r: Repo, id: string, name: string) => readFileSync(join(r.root, 'factory', 'jobs', id, name), 'utf8');
export const branchHead = (r: Repo, id: string) => r.g('rev-parse', r.state(id).branch).trim();
export const gatedLines = (text: string) => text.split('\n').filter((line) => line.startsWith('Gated commit:'));
export const worktreeHead = (r: Repo, id: string) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktreeOf(r.state(id)), encoding: 'utf8' }).trim();
export const parents = (r: Repo, sha: string) => r.g('rev-list', '--parents', '-n', '1', sha).trim().split(' ').slice(1);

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
  // `threads` answers `api graphql`, the review threads read for a blocked merge (#684); without it gh prints nothing.
  // A list of pages is served by cursor (#693): no `after=` gets the first, `after=<c>` the page after the one whose endCursor is c.
  if (call === 'api graphql' && st.threads !== undefined) {
    const pages = Array.isArray(st.threads) ? st.threads : [st.threads];
    const after = args.find((a) => a.startsWith('after='))?.slice('after='.length);
    let at = after === undefined ? 0 : -1;
    for (let i = 0; i < pages.length && at < 0; i++) if (JSON.stringify(pages[i]).includes(`"endCursor":${JSON.stringify(after)}`)) at = i + 1;
    if (at >= 0) console.log(JSON.stringify(pages[at]));
  }
  // `views` answers the next reads in turn, each over the same default as `view`; `checks` acts once on `pr checks`.
  if (call === 'pr view' && st.views?.length) fs.writeFileSync(file, JSON.stringify({ ...st, views: st.views.slice(1) }));
  if (call === 'pr view') console.log(JSON.stringify({ state: 'OPEN', headRefOid: tip, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', ...(st.views?.length ? st.views[0] : st.view) }));
  if (call === 'pr checks') {
    if (st.checks?.write) fs.writeFileSync(st.checks.write.file, st.checks.write.text);
    if (st.checks?.view !== undefined) fs.writeFileSync(file, JSON.stringify({ ...st, view: st.checks.view, checks: undefined }));
    if (st.checks?.hangMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, st.checks.hangMs);
  }
  if (call === 'pr close' && st.close?.code) { process.stderr.write(st.close.stderr || 'refused'); process.exit(st.close.code); }
  if (call !== 'pr merge') return;
  if (st.merge?.code) { process.stderr.write(st.merge.stderr || 'refused'); process.exit(st.merge.code); }
  if (!st.merge?.queue) fs.writeFileSync(file, JSON.stringify({ ...st, view: { ...st.view, state: 'MERGED', headRefOid: tip } }));
}

/** The stub host behind a repository: its bare origin, the call that sets its state, its log, and a job branch's tip there. */
export interface Host {
  origin: string;
  host: (state?: Rec) => void;
  log: () => string;
  tip: (id: string) => string | undefined;
}

/** Puts a bare origin and the stub host behind the repository: jobs created from issue 7 get a pull request. */
export function makeHost(r: Repo): Host {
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

// A home folder no real machine has, built from pieces in the platform's own spelling (#218).
export const PIECED_HOME = process.platform === 'win32' ? ['C:', 'Users', 'zqxfactoryuser'].join('\\') : ['', 'home', 'zqxfactoryuser'].join('/');
// Each spelling blankRoots covers for a root (as given, all `/`, all `\`), lower-cased.
const rootForms = (p: string) => [p, p.replaceAll('\\', '/'), p.replaceAll('/', '\\')].map((f) => f.toLowerCase());
export const assertNoRoots = (text: string, roots: string[]) => {
  for (const needle of roots.flatMap(rootForms)) assert.ok(!text.toLowerCase().includes(needle), `${needle} in:\n${text}`);
};
// The text a stub-host log holds from the line that starts `call` to the next gh call after it.
export const loggedBody = (log: string, call: string) => {
  const from = log.indexOf(`\n${call}`) + 1;
  assert.ok(from > 0, `${call} was not logged`);
  const next = log.slice(from).search(/\n(?:pr|issue|label|repo) [a-z]+ /);
  return next < 0 ? log.slice(from) : log.slice(from, from + next);
};

export const editJob = (r: Repo, id: string, change: (s: JobState) => void) => { const s = r.state(id); change(s); r.jobFile(id, 'job.json', `${JSON.stringify(s, null, 2)}\n`); };

// Runs a command that must refuse (exit 1) and leave job.json byte for byte as it was; returns its output.
export function refuses(r: Repo, id: string, ...args: string[]) {
  const before = jobText(r, id, 'job.json');
  const out = r.job(...args);
  assert.equal(out.code, 1, out.out);
  assert.equal(jobText(r, id, 'job.json'), before, `${args[0]} left job.json as it was`);
  return out.out;
}

// A refusal of an agent's file changes job.json only by its sloppy-work record (#240 AC13, #241): job.json, from a job
// folder or its text, without the two fields the record touches; the recorded refusals as [kind, detail]; and a job's
// whole record as [kind, stage, round, detail].
export const unrecorded = (dirOrText: string) => {
  const job = JSON.parse(dirOrText.startsWith('{') ? dirOrText : readFileSync(join(dirOrText, 'job.json'), 'utf8'));
  delete job.sloppyWork;
  delete job.updatedAt;
  return job;
};
export const refusals = (dir: string) => list(dig(JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8')), 'sloppyWork')).map((e) => [dig(e, 'kind'), dig(e, 'detail')]);
export const sloppyOf = (r: Repo, id: string) => present(r.state(id).sloppyWork).map((e) => [e.kind, e.stage, e.round, e.detail]);

// Writes `files` (path to text) into the job's worktree and stages them.
export const stage = (r: Repo, id: string, files: Record<string, string>) => {
  const wt = worktreeOf(r.state(id));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(wt, path)), { recursive: true });
    writeFileSync(join(wt, path), text);
  }
  execFileSync('git', ['add', '-A'], { cwd: wt });
  return wt;
};

// A feature job in spec with src/flow.mjs staged in its worktree and spec.md holding `spec` (#282).
export function packJob(r: Repo, title: string, spec = FX_SPEC) {
  const id = toBuild(r, title, undefined, 'feature');
  stage(r, id, { 'src/flow.mjs': FX_SRC });
  r.jobFile(id, 'spec.md', spec);
  return id;
}

export const firstLine = (out: string) => present(out.split('\n')[0]);

/** What `queue` prints, read back: the lists every queue has are checked; the rest is compared as it is. */
interface QueueView extends Rec {
  running: Rec[];
  toLearn: Rec[];
  needsHuman: Rec[];
  startNow: string[];
}
export const queueOf = (r: Repo): QueueView => {
  const q: unknown = JSON.parse(r.job('queue').out);
  assert.ok(isPlain(q), 'queue prints an object');
  const { running, toLearn, needsHuman, startNow } = q;
  assert.ok(Array.isArray(running) && running.every(isPlain) && Array.isArray(toLearn) && toLearn.every(isPlain)
    && Array.isArray(needsHuman) && needsHuman.every(isPlain) && Array.isArray(startNow) && startNow.every((c) => typeof c === 'string'), 'queue prints its lists');
  return { ...q, running, toLearn, needsHuman, startNow };
};
export const jobCount = (r: Repo) => JSON.parse(r.job('list', '--json').out).length;

/** A local job decomposed and split into local tickets. Returns its id. */
export function splitLocally(r: Repo, title: string, tickets: unknown, beforeSplit: (id: string) => void = () => {}) {
  const id = createJob(r, '--title', title, '--no-setup').id;
  assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'separate pieces').code, 0);
  r.jobFile(id, 'tickets.json', JSON.stringify(tickets));
  beforeSplit(id);
  const out = r.job('split', id);
  assert.equal(out.code, 0, out.out);
  return id;
}

/** Drives a job from intake to merged, committing one file. */
export function mergeJob(r: Repo, id: string, file: string) {
  r.jobFile(id, 'intake.md', '# Intake\n');
  assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine').code, 0);
  r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
  specDone(r, id);
  r.commit(id, file, `${file}\n`);
  assert.match(r.job('gate', id).out, /Gate PASSED/);
  passAllReviews(r, id);
  assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'ok').out, /Merged/);
}

/** Asserts a child started at intake exactly as one without a classification always has. */
export function assertStartedAtIntake(r: Repo, id: string) {
  const s = r.state(id);
  assert.equal(s.stage, 'intake');
  assert.deepEqual(s.history, [{ stage: 'intake', at: s.createdAt }]);
  assert.deepEqual([s.type, s.plan, Object.hasOwn(s, 'classifiedBy')], [null, null, false]);
  assert.equal(existsSync(join(r.root, 'factory', 'jobs', id, 'intake.md')), false);
}

/** Issue 7, marked split at intake with PRESCOPED_TICKETS, ready for `split 7-add-a` against the stub host. */
export function trackerToSplit(r: Repo) {
  const h = makeHost(r);
  assert.equal(r.job('create', '7', '--no-setup').code, 0);
  const id = '7-add-a';
  r.jobFile(id, 'tickets.json', JSON.stringify(PRESCOPED_TICKETS));
  assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
  return { h, id };
}

/** A folder of transcript files a test writes, and its removal. */
export interface Transcripts {
  dir: string;
  write: (rel: string, lines: string[], append?: boolean) => string;
  cleanup: () => void;
}
export function transcripts(): Transcripts {
  const dir = mkdtempSync(join(tmpdir(), 'factory-transcripts-'));
  const write = (rel: string, lines: string[], append = false) => {
    const file = join(dir, ...rel.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${lines.join('\n')}\n`, { flag: append ? 'a' : 'w' });
    return file;
  };
  return { dir, write, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export const spendJob = (id: string, lines: number | null, usage: Rec[], o: Rec = {}) => ({ id, type: 'feature', stage: 'merged', round: 1, specRound: 1, gateFailures: 0, baseRounds: 0,
  verdicts: {}, sloppyWork: [], history: [], lastGate: lines === null ? undefined : { stats: { added: lines, removed: 0 } }, usage, ...o });

// Round 1 of the spec check: spec-done, then this grill file recorded as revise; the job goes back to spec for round 2.
export function specRound1(r: Repo, id: string, text = repeatGrill('no')) {
  assert.equal(r.job('spec-done', id).code, 0);
  r.jobFile(id, 'grill-1.md', text);
  assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
  assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 2]);
}

// Round 2: spec-done (after revising spec.md when `revise` is set), then this grill file with this result. A file
// without its own "## Earlier gaps" table gets one closing every earlier item.
export function specRound2(r: Repo, id: string, text: string, result = 'revise', revise = true) {
  if (revise) reviseSpec(r, id);
  assert.equal(r.job('spec-done', id).code, 0);
  r.jobFile(id, 'grill-2.md', text.includes('## Earlier gaps') ? text : withEarlier(r, id, text));
  return r.job('grill', id, '--result', result);
}

export const BRIEF_FILES = ['brief.md', ...BRIEF_ROLES.map((role) => `brief-${role}.md`)];

export const memoryFiles = (r: Repo) => ['memory/lessons.json', 'LESSONS.md'].map((f) => readFileSync(join(r.root, 'factory', f), 'utf8'));
export const storedLesson = (r: Repo, id: string): Rec => {
  const lesson = list(JSON.parse(present(memoryFiles(r)[0]))).find((l) => dig(l, 'id') === id);
  assert.ok(isPlain(lesson), `lesson ${id} is stored`);
  return lesson;
};

export const setPath = (r: Repo, id: string) => join(r.root, 'factory', 'jobs', id, 'lessons.json');

/** A test repository with src/a.mjs and src/b.mjs, which imports and calls it, committed. */
export function atlasRepo(config?: RepoConfig) {
  const r = makeRepo(config);
  mkdirSync(join(r.root, 'src'));
  writeFileSync(join(r.root, 'src', 'a.mjs'), lf('export function a() {}'));
  writeFileSync(join(r.root, 'src', 'b.mjs'), lf("import { a } from './a.mjs';", 'a();'));
  r.g('add', '-A');
  r.g('commit', '-q', '-m', 'atlas sources');
  return r;
}
export const atlasPath = (r: Repo) => join(r.root, '.factory', 'atlas.json');

// ---------------------------------------------------------------- repo atlas delivery (#322)

export const jobPath = (r: Repo, id: string, name: string) => join(r.root, 'factory', 'jobs', id, name);
export const linesOf = (text: string) => text.split(/\r?\n/);

/** Creates a job in `r` and returns its id and create's output. */
export function atlasJob(r: Repo) {
  return createJob(r, '--title', 'Atlas delivery', '--no-setup');
}
/** Runs intake on job `id` (accept), as the role-briefs test does. */
export function atlasIntake(r: Repo, id: string) {
  r.jobFile(id, 'intake.md', '# Intake\n');
  return r.job('intake', id, '--decision', 'accept', '--type', 'bug', '--risk', 'low', '--surfaces', 'logic', '--reason', 'ok');
}

// ---------------------------------------------------------------- research notes (#320)

export const notesDir = (r: Repo) => join(r.root, 'factory', 'memory');

// ---------------------------------------------------------------- commit attribution: Factory-Job and Factory-Stage trailers (#105)

export const attrHead = (cwd: string, ref = 'HEAD') => commitRecords(execFileSync('git', ['log', '-1', '-z', `--format=${COMMIT_LOG_FORMAT}`, ref], { cwd, encoding: 'utf8' }))[0];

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
export function fakeState(r: Repo, state?: unknown): FakeTracker {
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
export function fakeRepo() {
  const r = makeRepo({ tracker: { type: 'fake' } });
  fakeState(r, FT1);
  return r;
}

export const fakeTicket = (r: Repo, id: string | number) => present(fakeState(r).tickets.find((t) => t.id === id), `ticket ${id}`);
export const changeTicket = (r: Repo, id: string | number, change: (t: FakeTicket) => void) => {
  const s = fakeState(r);
  change(present(s.tickets.find((t) => t.id === id), `ticket ${id}`));
  fakeState(r, s);
};
export const createFrom7 = (r: Repo) => {
  const created = r.job('create', '7', '--no-setup');
  assert.equal(created.code, 0, created.out);
  return '7-add-a';
};
