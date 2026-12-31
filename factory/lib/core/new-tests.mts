// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// New tests that pass without the change (#695): a bug job's regression test must fail on the base code, but a feature
// job's tests had no such check. The builder writes the code and the tests, so a test that asserts too little, or
// asserts what was already true, reaches the reviewers looking like proof. For a job that is not a bug, the gate runs
// the branch's new tests on the base code, as the regression check does (a second worktree at the merge base, the
// branch's test files laid over it), and lists each new test that passes there. Off by default (`newTests`).
import { DEFAULT_CONFIG } from './config/index.mts';
import { namedTests, regressionPlan, testKey } from './regression.mts';
import { LINE_BREAKERS } from './base.mts';
import { unquoteGitPath } from './paths.mts';
import { isOneOf, isPlain, lookup } from './values.mts';
import type { CheckMode } from './config-types.mts';
import type { RegressionRule } from './regression.mts';
import type { TestResult } from './results.mts';

/** Why the check runs or not: off, a bug job (left to the regression check), a whole-suite command, too many files, or regressionPlan's own rules. */
export type NewTestsRule = 'off' | 'bug' | 'suite-only' | 'too-many' | Exclude<RegressionRule, 'not-bug'>;

/** One test file the check runs: how the branch changed it, its path on the base (`from`, for a modified or renamed file), and the commands that run it. */
export interface NewTestsFile {
  file: string;
  status: 'added' | 'modified';
  from: string | null;
  /** Runs the branch's copy, laid over the base code. */
  cmd: string;
  /** Runs the base's own copy at `from`; null for an added file. */
  baseCmd: string | null;
}

/** What the check does at this gate. `files` is filled only on a `run` plan. */
export interface NewTestsPlan {
  rule: NewTestsRule;
  mode: CheckMode;
  files: NewTestsFile[];
}

/** How a run of the check ended: a plan rule that did not run, a setup that failed, or what the runs showed. */
export type NewTestsVerdictRule = Exclude<NewTestsRule, 'run'> | 'setup-failed' | 'passes-on-base' | 'none-pass' | 'could-not-tell';

/** One new test that passes on the base code: its file and its key (suite path and name). */
export interface NewTestListed {
  file: string;
  test: string;
}

/** The gate record's `newTests` entry: the rule alone when the tests did not run. */
export type NewTestsRecord =
  | { rule: NewTestsVerdictRule }
  | { rule: 'passes-on-base' | 'none-pass' | 'could-not-tell'; mode: CheckMode; base: string | null; files: number; listed: number; undecided: number };

/** The check's verdict. */
export interface NewTestsVerdict {
  pass: boolean;
  rule: NewTestsVerdictRule;
  listed: NewTestListed[];
  undecided: string[];
  /** The files of the listed tests, sorted once each: what the stall brake's signature names. */
  files: string[];
  reason: string | null;
  section: string | null;
  record: NewTestsRecord | null;
}

export const NEW_TESTS_MODES: readonly CheckMode[] = Object.freeze(['off', 'flag', 'block']);
/** The most test files the check runs at one gate: each costs one or two test runs on the base code. */
export const NEW_TESTS_MAX_FILES = 20;
const NEW_TESTS_KEYS: readonly string[] = ['mode'];
export const NEW_TESTS_HEAD = '## New tests that pass without the change';

const oneLine = (v: unknown): string => String(v).replace(LINE_BREAKERS, ' ');

/**
 * What is wrong with the `newTests` key, as sentences.
 * Requires: nothing; any value is read.
 * Ensures: [] when the key is missing or well formed; never throws.
 */
export function newTestsConfigProblems(cfg: unknown): string[] {
  try {
    const n = isPlain(cfg) ? cfg.newTests : undefined;
    if (n === undefined) return [];
    if (!isPlain(n)) return ['newTests must be an object with mode.'];
    const problems = Object.keys(n).filter((k) => !NEW_TESTS_KEYS.includes(k)).map((k) => `newTests.${k} is not a setting: use ${NEW_TESTS_KEYS.join(', ')}.`);
    if (!isOneOf(NEW_TESTS_MODES, n.mode)) problems.push(`newTests.mode must be one of: ${NEW_TESTS_MODES.join(', ')}.`);
    return problems;
  } catch {
    return ['newTests could not be read.'];
  }
}

/** Each path the branch adds, modifies, renames or copies to, with its status and its path on the base. */
function changes(nameStatus: unknown): Map<string, { status: 'added' | 'modified'; from: string | null }> {
  const out = new Map<string, { status: 'added' | 'modified'; from: string | null }>();
  const text = typeof nameStatus === 'string' ? nameStatus : '';
  for (const line of text.split('\n')) {
    const fields = (line.endsWith('\r') ? line.slice(0, -1) : line).split('\t');
    const status = (fields[0] ?? '').charAt(0);
    if (status === 'A' && fields[1]) out.set(unquoteGitPath(fields[1]), { status: 'added', from: null });
    if (status === 'M' && fields[1]) { const p = unquoteGitPath(fields[1]); out.set(p, { status: 'modified', from: p }); }
    // A renamed or copied test file's tests were on the base at its old path.
    if ((status === 'R' || status === 'C') && fields[1] && fields[2]) out.set(unquoteGitPath(fields[2]), { status: 'modified', from: unquoteGitPath(fields[1]) });
  }
  return out;
}

/**
 * What the check does at this gate.
 * Requires: input is `{ type, nameStatus, merging }`: the job's type, the branch's `git diff --name-status`, and true
 * for the base check at merge time; cfg is main's config.
 * Ensures: `off` unless `newTests.mode` is flag or block and well formed (and, at merge time, block: flags reach no
 * reviewer there); `bug` for a bug job; regressionPlan's rule when it would not run; `suite-only` for a command without
 * `{files}`; `too-many` past NEW_TESTS_MAX_FILES files; otherwise `run`, with one entry per test file regressionPlan
 * picks, sorted, each with the command for its own path and, unless it was added, for its path on the base. Never throws.
 */
export function newTestsPlan(input: unknown, cfg: unknown = DEFAULT_CONFIG): NewTestsPlan {
  const plan = (rule: NewTestsRule, mode: CheckMode = 'off', files: NewTestsFile[] = []): NewTestsPlan => ({ rule, mode, files });
  try {
    const n = isPlain(cfg) && isPlain(cfg.newTests) ? cfg.newTests : null;
    const mode = n ? n.mode : 'off';
    if (!n || newTestsConfigProblems(cfg).length || !isOneOf(NEW_TESTS_MODES, mode) || mode === 'off') return plan('off');
    const facts = isPlain(input) ? input : {};
    if (facts.merging === true && mode === 'flag') return plan('off');
    if (facts.type === 'bug') return plan('bug', mode);
    const picked = regressionPlan({ type: 'bug', nameStatus: facts.nameStatus }, cfg);
    if (picked.rule === 'not-bug') return plan('config-invalid', mode);
    if (picked.rule !== 'run') return plan(picked.rule, mode);
    if (picked.mode === 'suite') return plan('suite-only', mode);
    if (picked.files.length > NEW_TESTS_MAX_FILES) return plan('too-many', mode);
    const cmd = isPlain(cfg) && isPlain(cfg.regression) && typeof cfg.regression.cmd === 'string' ? cfg.regression.cmd : '';
    const withFile = (f: string): string => cmd.split('{files}').join(f);
    const known = changes(facts.nameStatus);
    const files = picked.files.map((file): NewTestsFile => {
      const c = known.get(file) ?? { status: 'added', from: null };
      // A path on the base that a shell cannot take safely is not run: its tests count as added.
      const from = c.from !== null && regressionPlan({ type: 'bug', nameStatus: `A\t${c.from}` }, cfg).rule === 'run' ? c.from : null;
      return from === null ? { file, status: 'added', from: null, cmd: withFile(file), baseCmd: null } : { file, status: 'modified', from, cmd: withFile(file), baseCmd: withFile(from) };
    });
    return plan('run', mode, files);
  } catch {
    return plan('config-invalid');
  }
}

const TEST_STATUSES = ['pass', 'fail', 'skip'] as const;
/** One run's tests when every one is a test result as readTestResults gives it, else null: no per-test results. */
function testsOf(run: unknown): TestResult[] | null {
  const tests = isPlain(run) ? run.tests : undefined;
  if (!Array.isArray(tests)) return null;
  const out: TestResult[] = [];
  for (const t of tests) {
    if (!isPlain(t) || typeof t.name !== 'string' || !Array.isArray(t.path) || !isOneOf(TEST_STATUSES, t.status)) return null;
    const path = t.path.filter((p): p is string => typeof p === 'string');
    if (path.length !== t.path.length) return null;
    out.push({ name: t.name, path, status: t.status });
  }
  return out;
}

const NOT_RUN: Readonly<Record<string, string>> = {
  'not-configured': 'Not checked: `regression.cmd` is not set in factory/factory.config.json on the base branch, so the gate has no command to run the new tests on the base code with.',
  'config-invalid': 'Not checked: `regression` in factory/factory.config.json on the base branch is not valid, so the gate has no command to run the new tests on the base code with.',
  'unsafe-path': 'Not checked: a test file\'s path cannot be passed to a shell command safely.',
  'suite-only': 'Could not tell: `regression.cmd` runs the whole suite (it has no `{files}`), so a test cannot be matched to the file it is in. Not blocking.',
  'too-many': `Not checked: the branch adds or changes more than ${NEW_TESTS_MAX_FILES} test files, and each costs a test run on the base code.`,
  'setup-failed': 'Not checked: a setup command failed on the base code, so the new tests were not run there.',
};

/**
 * The check's verdict: which new tests pass on the base code with the branch's test files laid over it.
 * Requires: input is `{ plan, runs, setupFailed, baseRef, baseSha, roots }`: plan from newTestsPlan; runs one per plan
 * file, `{ file, base, laid }`, `base` the per-test results (readTestResults) of the base's own copy of a modified file
 * on the base code and `laid` those of the branch's copy laid over it; setupFailed true when the base's setup failed;
 * roots the base checkout's folders, taken out of test names.
 * Ensures: a test is new when its file was added, or when the base's own copy of its file did not run a test of the
 * same key; a new test that passed on the base is listed. A file without per-test results on a run it needs is
 * undecided, never listed. `pass` is false only under block with a test listed, and then `reason` is the "Must fix"
 * line. `section` is the gate file's section (null when off, for a bug job and with no test file), `record` the gate
 * record's `newTests` entry (null likewise). Never throws: anything unreadable gives the `off` verdict.
 */
export function decideNewTests(input: unknown): NewTestsVerdict {
  const off: NewTestsVerdict = { pass: true, rule: 'off', listed: [], undecided: [], files: [], reason: null, section: null, record: null };
  try {
    if (!isPlain(input) || !isPlain(input.plan)) return off;
    const plan = input.plan;
    const rule: unknown = plan.rule;
    if (rule === 'off' || rule === 'bug' || rule === 'no-test') return { ...off, rule };
    const mode = plan.mode;
    if (!isOneOf(NEW_TESTS_MODES, mode) || mode === 'off') return off;
    const say = (r: NewTestsVerdictRule): NewTestsVerdict => ({ ...off, rule: r, section: `${NEW_TESTS_HEAD}\n\n${lookup(NOT_RUN, r) ?? 'Not checked.'}`, record: { rule: r } });
    if (rule === 'not-configured' || rule === 'config-invalid' || rule === 'unsafe-path' || rule === 'suite-only' || rule === 'too-many') return say(rule);
    if (rule !== 'run' || !Array.isArray(plan.files)) return off;
    if (input.setupFailed === true) return say('setup-failed');
    const roots = Array.isArray(input.roots) ? input.roots.filter((r): r is string => typeof r === 'string' && r !== '') : [];
    const runs: unknown[] = Array.isArray(input.runs) ? input.runs : [];
    const listed: NewTestListed[] = [];
    const undecided: string[] = [];
    const planned = plan.files.filter(isPlain);
    planned.forEach((f, i) => {
      const file = typeof f.file === 'string' ? f.file : '';
      const run = runs[i];
      const laid = testsOf(isPlain(run) ? run.laid : null);
      const base = f.status === 'modified' ? testsOf(isPlain(run) ? run.base : null) : [];
      if (!file || laid === null || base === null) { if (file) undecided.push(file); return; }
      const old = new Set(base.map((t) => testKey(t, roots)));
      const passing = new Set(laid.filter((t) => t.status === 'pass').map((t) => testKey(t, roots)).filter((k) => !old.has(k)));
      for (const test of [...passing].sort()) listed.push({ file, test });
    });
    const files = [...new Set(listed.map((l) => l.file))].sort();
    const verdict: NewTestsVerdictRule = listed.length ? 'passes-on-base' : undecided.length === planned.length ? 'could-not-tell' : 'none-pass';
    const baseRef = typeof input.baseRef === 'string' && input.baseRef ? oneLine(input.baseRef) : 'the base';
    const baseSha = typeof input.baseSha === 'string' && input.baseSha ? input.baseSha : null;
    const at = `${baseRef} at ${baseSha ? oneLine(baseSha.slice(0, 7)) : 'an unknown commit'}`;
    const blocking = mode === 'block' && listed.length > 0;
    const parts: string[] = [];
    if (verdict === 'passes-on-base') {
      parts.push(`${blocking ? 'FAIL: ' : ''}These new tests pass on ${at}, the code before the change, with the branch's test files laid over it. A test that passes without the change does not show that the change works: make it fail without the change. A test that pins behaviour which must stay the same passes there for a fair reason; say so in the build note.${blocking ? '' : ' Reviewers: judge each one. Not blocking.'}`);
      parts.push('', ...files.map((file) => `- \`${oneLine(file)}\`: ${namedTests(listed.filter((l) => l.file === file).map((l) => l.test))}`));
    } else if (verdict === 'none-pass') parts.push(`PASS: no new test passes on ${at} without the change.`);
    else parts.push(`Could not tell: the runs on ${at} gave no per-test results, so a new test cannot be told apart from an old one. Not blocking.`);
    if (verdict !== 'could-not-tell' && undecided.length) parts.push('', `Could not tell for ${undecided.map((f) => `\`${oneLine(f)}\``).join(', ')}: a run gave no per-test results.`);
    const reason = blocking ? `New tests (passes-on-base): ${listed.length} new test${listed.length === 1 ? '' : 's'} in ${files.map((f) => `\`${oneLine(f)}\``).join(', ')} ${listed.length === 1 ? 'passes' : 'pass'} on ${at} without the change (listed under "New tests that pass without the change"). Make each one fail without the change.` : null;
    return {
      pass: !blocking, rule: verdict, listed, undecided, files, reason,
      section: [NEW_TESTS_HEAD, '', ...parts].join('\n'),
      record: { rule: verdict, mode, base: baseSha, files: planned.length, listed: listed.length, undecided: undecided.length },
    };
  } catch {
    return off;
  }
}
