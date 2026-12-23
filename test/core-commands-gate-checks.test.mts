// Tests of the commands area (factory/lib/core/commands/gate-checks.mts, #588): what the gate decides about the checks
// it runs and its regression, mutation and acceptance checks, without a repository: which check runs next, what the
// checks add to the gate file, and what each test check records.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptanceFileState,
  acceptanceLayOver,
  acceptanceLogName,
  checkLogNames,
  decideGateCheckNext,
  decideGateCheckSections,
  decideGateChecks,
  decideGateRegression,
  decideRegressionCheck,
  decideRegressionRuns,
  decideRegressionTest,
  gateCheckNoResult,
  gateLogUnwritten,
  mutantEdit,
  mutantOutcome,
  mutantTimeLimit,
  readTestResults,
  regressionLayFailed,
  regressionSections,
  renderCheck,
  renderCheckOutput,
} from '../factory/lib/core.mts';
import type { CommandJob, GateCheckInput, GateCheckRun, GateDraft, RegressionInput } from '../factory/lib/core/commands/index.mts';
import type { BranchCheck } from '../factory/lib/core/routing/index.mts';

const HEAD = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const EMPTY: GateDraft = { problems: ['earlier'], sections: ['## Scan'] };
const PROVEN = ['ℹ tests 1', 'ℹ pass 1', 'ℹ fail 0'].join('\n');

/** A run of `cmd` in `set` that passed (code 0) or failed with `code`. */
const ran = (cmd: string, code = 0, set = 'main', name: string | undefined = 'check', out = `out of ${cmd}`): GateCheckRun =>
  ({ name, cmd, set, pass: code === 0, code, ms: 5, out, perTest: readTestResults({ out }), resultsConfigured: false });
const input = (more: Partial<GateCheckInput> = {}): GateCheckInput => ({ mainChecks: [{ name: 'check', cmd: 'node check.js' }], ownChecks: [], results: [], builderRun: null, gated: HEAD, ...more });
const swap = (cmd: string): BranchCheck => ({ name: 'check', cmd, replaces: { name: 'check', cmd: 'node check.js' } });

test('decideGateCheckNext walks main\'s checks, then the branch\'s added ones, and stops when all ran (#588)', () => {
  const own: BranchCheck[] = [{ name: 'own', cmd: 'node own.js' }];
  const step = (results: GateCheckRun[]) => decideGateCheckNext(input({ ownChecks: own, results }));
  assert.deepEqual(step([]), { kind: 'run', set: 'main', check: { name: 'check', cmd: 'node check.js' }, reused: null });
  assert.deepEqual(step([ran('node check.js')]), { kind: 'run', set: 'job', check: own[0], reused: null });
  assert.deepEqual(step([ran('node check.js'), ran('node own.js', 0, 'job', 'own')]), { kind: 'done' });
  assert.deepEqual(decideGateCheckNext(input({ mainChecks: [] })), { kind: 'done' });
});

test('decideGateCheckNext runs a replacement in its main check\'s place, and main\'s too when it proves nothing (#588)', () => {
  const step = (cmd: string, results: GateCheckRun[]) => decideGateCheckNext(input({ ownChecks: [swap(cmd)], results }));
  assert.deepEqual(step('node summary.js', []), { kind: 'run', set: 'job', check: swap('node summary.js'), reused: null });
  assert.deepEqual(step('node summary.js', [ran('node summary.js', 0, 'job', 'check', PROVEN)]), { kind: 'done' }, 'a proven replacement stands in');
  assert.deepEqual(step('node summary.js', [ran('node summary.js', 3, 'job')]), { kind: 'done' }, 'a failed replacement fails the gate anyway');
  assert.equal(step('node vague.js', [ran('node vague.js', 0, 'job', 'check', 'ok')]).kind, 'run', 'an unproven replacement runs main\'s too');
});

test('decideGateCheckNext takes the builder\'s own passing run of the very commit instead of running it (#588)', () => {
  const record = { head: HEAD, clean: true, results: [{ cmd: 'node check.js', pass: true, code: 0, ms: 12, out: PROVEN }] };
  const step = decideGateCheckNext(input({ mainChecks: [{ name: 'check', cmd: 'node check.js', baselineMs: 100 }], builderRun: record }));
  assert.deepEqual(step, { kind: 'run', set: 'main', check: { name: 'check', cmd: 'node check.js', baselineMs: 100 }, reused: {
    name: 'check', cmd: 'node check.js', pass: true, code: 0, ms: 12, out: PROVEN, reused: true, set: 'main', perTest: readTestResults({ out: PROVEN }), resultsConfigured: false, baselineMs: 100,
  } });
  assert.ok(step.kind === 'run' && step.reused && Object.keys(step.reused).join() === 'name,cmd,pass,code,ms,out,reused,set,perTest,resultsConfigured,baselineMs', 'the key order job.json keeps');
  const other = decideGateCheckNext(input({ builderRun: { ...record, head: BASE } }));
  assert.equal(other.kind === 'run' && other.reused, null, 'a run of another commit is not reused');
  const plain = decideGateCheckNext(input({ builderRun: record }));
  assert.equal(plain.kind === 'run' && plain.reused && Object.hasOwn(plain.reused, 'baselineMs'), false, 'no baselineMs when the check has none');
});

test('decideGateChecks adds main\'s failed checks as problems and a log for every failed check, main\'s first (#588)', () => {
  const own: BranchCheck[] = [{ name: 'own', cmd: 'node own.js' }];
  const results = [ran('node check.js', 2), ran('node own.js', 1, 'job', 'own')];
  const r = decideGateChecks(EMPTY, { ...input({ ownChecks: own, results }), stem: 'gate-1' });
  assert.deepEqual(r.draft, { problems: ['earlier', 'Check `node check.js` failed with exit code 2.'], sections: ['## Scan'] });
  assert.deepEqual(r.checks, { results: [results[0]], pass: false, none: false });
  assert.deepEqual(r.ownChecks, { results: [results[1]], pass: false });
  assert.deepEqual([r.listed, r.ownListed, r.skipped, r.replaced, r.listedFailed], [[results[0]], [results[1]], [], [], 1]);
  const names = checkLogNames('gate-1', results);
  assert.deepEqual(r.logs, [{ name: names[0], content: 'out of node check.js' }, { name: names[1], content: 'out of node own.js' }]);
  assert.deepEqual(EMPTY, { problems: ['earlier'], sections: ['## Scan'] }, 'the draft given is not changed');
});

test('decideGateChecks lists a replacement that stood in, with main\'s check skipped and no problem of main\'s (#588)', () => {
  const results = [ran('node summary.js', 3, 'job')];
  const r = decideGateChecks(EMPTY, { ...input({ ownChecks: [swap('node summary.js')], results }), stem: 'gate-1' });
  assert.deepEqual(r.checks, { results: [], pass: true, none: false });
  assert.deepEqual(r.skipped, [{ name: 'check', cmd: 'node check.js', set: 'main', rule: 'replaced-failed', replacedBy: 'node summary.js' }]);
  assert.deepEqual([r.listed, r.ownListed, r.failed], [results, [], results]);
  assert.equal(r.replaced.length, 1);
  assert.deepEqual(r.draft.problems, ['earlier'], 'the branch\'s own rules report the failure');
  const none = decideGateChecks(EMPTY, { ...input({ mainChecks: [] }), stem: 'gate-1' });
  assert.deepEqual([none.checks, none.logs], [{ results: [], pass: true, none: true }, []]);
});

test('decideGateCheckSections writes the checks, their failed outputs at the logs\' places, the replacements and the branch\'s own (#588)', () => {
  const own: BranchCheck[] = [{ name: 'own', cmd: 'node own.js' }];
  const main = ran('node check.js', 2);
  const mine = ran('node own.js', 1, 'job', 'own');
  const checks = decideGateChecks(EMPTY, { ...input({ ownChecks: own, results: [main, mine] }), stem: 'gate-1' });
  const d = decideGateCheckSections(checks, ['/jobs/a.log', '/jobs/b.log']);
  assert.deepEqual(d, { problems: checks.draft.problems, sections: [
    '## Scan',
    `## Checks\n\n${renderCheck(main)}`,
    renderCheckOutput(main, '/jobs/a.log'),
    `## Checks (this job's config)\n\n${renderCheck(mine)}`,
    renderCheckOutput(mine, '/jobs/b.log'),
  ] });
  const swapped = decideGateChecks(EMPTY, { ...input({ ownChecks: [swap('node summary.js')], results: [ran('node summary.js', 3, 'job')] }), stem: 'gate-1' });
  const s = decideGateCheckSections(swapped, ['/jobs/c.log']).sections;
  assert.equal(s.length, 4);
  assert.ok(String(s[3]).startsWith("## Checks replaced by this job's config\n\n- SKIPPED `node check.js`"), String(s[3]));
  const none = decideGateCheckSections(decideGateChecks(EMPTY, { ...input({ mainChecks: [] }), stem: 'gate-1' }), []);
  assert.deepEqual(none.sections, ['## Scan', '## Checks\n\nWARNING: no checks are configured and none were detected. Add `checks` to factory/factory.config.json.']);
});

test('decideGateCheckSections adds the pace line for a check far over its baseline (#588)', () => {
  const slow: GateCheckRun = { ...ran('node check.js'), ms: 5000, baselineMs: 100 };
  const s = decideGateCheckSections(decideGateChecks(EMPTY, { ...input({ results: [slow] }), stem: 'gate-1' }), []).sections;
  assert.equal(s.length, 3);
  assert.match(String(s[2]), /node check\.js/);
});

test('gateLogUnwritten and gateCheckNoResult name no local path (#588)', () => {
  assert.equal(gateLogUnwritten('gate-1-main-check.log', 'EISDIR'), 'Could not write gate-1-main-check.log in the job folder (EISDIR).');
  assert.equal(gateLogUnwritten('x.log', undefined), 'Could not write x.log in the job folder (error).');
  assert.equal(gateCheckNoResult('npm test'), 'The check `npm test` gave no result.');
});

test('decideGateRegression adds the failing check\'s reason and its sections (#588)', () => {
  const pass = decideGateRegression(EMPTY, { decision: { pass: true, rule: 'not-bug', reason: null, section: null }, sections: [] });
  assert.deepEqual(pass, EMPTY);
  const fail = decideGateRegression(EMPTY, { decision: { pass: false, rule: 'no-test', reason: 'Regression check (no-test): x', section: 's' }, sections: ['## Regression test\n\ns'] });
  assert.deepEqual(fail, { problems: ['earlier', 'Regression check (no-test): x'], sections: ['## Scan', '## Regression test\n\ns'] });
});

test('decideRegressionRuns runs the branch first, and the base only after a branch run that passed (#588)', () => {
  const plan = { rule: 'run' as const, files: ['test/a.test.js'], cmd: 'node --test {files}' };
  assert.equal(decideRegressionRuns(plan, null), 'branch');
  assert.equal(decideRegressionRuns(plan, { code: 0 }), 'base');
  assert.equal(decideRegressionRuns(plan, { code: 1 }), 'none');
  assert.equal(decideRegressionRuns({ ...plan, rule: 'no-test' }, null), 'none');
});

const job = (more: Record<string, unknown> = {}): CommandJob & { baseRef: string } => ({ id: 'j-1', stage: 'gate', branch: 'factory/j-1', round: 1, specRound: 1, baseRef: 'main', ...more });
const PLAN = { rule: 'run' as const, files: ['test/add.test.js'], cmd: 'node --test {files}' };
const run = (code: number, out = `exit ${code}`) => ({ code, out, ms: 7, perTest: readTestResults({ out }) });
const regression = (more: Partial<RegressionInput>) => {
  const i: RegressionInput = { plan: PLAN, branchRun: null, mergeBase: null, baseRun: null, baseSha: BASE, roots: [], stem: 'gate-1', ...more };
  return { i, out: decideRegressionCheck(job(), i) };
};

test('decideRegressionCheck logs the branch run that fails it, and the base run that passes it (#588)', () => {
  const branch = regression({ branchRun: run(1) });
  assert.equal(branch.out.decision.rule, 'fails-on-branch');
  assert.deepEqual(branch.out.log, { name: 'gate-1-regression-branch.log', content: 'exit 1', cmd: 'node --test {files}' });
  assert.deepEqual(branch.out.record, { rule: 'fails-on-branch', files: ['test/add.test.js'], base: null, branch: { code: 1, ms: 7 }, baseRun: null });
  assert.deepEqual(branch.out.sections, [branch.out.decision.section]);
  const base = regression({ branchRun: run(0), mergeBase: HEAD, baseRun: run(0) });
  assert.equal(base.out.decision.rule, 'passes-on-base');
  assert.equal(base.out.log?.name, 'gate-1-regression-base.log');
  assert.deepEqual(base.out.record, { rule: 'passes-on-base', files: ['test/add.test.js'], base: HEAD, branch: { code: 0, ms: 7 }, baseRun: { code: 0, ms: 7 } });
  // decideRegressionTest names the merge base, or the gate's base when there is none.
  assert.deepEqual(base.out.decision, decideRegressionTest({ plan: PLAN, branch: run(0), base: run(0), baseRef: 'main', baseSha: HEAD, roots: [] }));
  assert.deepEqual(branch.out.decision, decideRegressionTest({ plan: PLAN, branch: run(1), base: null, baseRef: 'main', baseSha: BASE, roots: [] }));
});

test('decideRegressionCheck records a reproduced bug and a failed base setup, with no log (#588)', () => {
  const reproduced = regression({ branchRun: run(0), mergeBase: HEAD, baseRun: run(1) });
  assert.equal(reproduced.out.decision.rule, 'reproduced');
  assert.equal(reproduced.out.log, null);
  const setup = regression({ branchRun: run(0), mergeBase: HEAD, baseRun: { setupFailed: { cmd: 'npm ci', code: 3 } } });
  assert.equal(setup.out.decision.rule, 'base-setup-failed');
  assert.deepEqual(setup.out.record, { rule: 'base-setup-failed', files: ['test/add.test.js'], base: HEAD, branch: { code: 0, ms: 7 }, baseRun: { setupFailed: { cmd: 'npm ci', code: 3 } } });
});

test('decideRegressionCheck records nothing for a job that is not a bug, and the rule of one with no test (#588)', () => {
  const notBug = regression({ plan: { rule: 'not-bug', files: [], cmd: null } });
  assert.deepEqual([notBug.out.record, notBug.out.log, notBug.out.sections], [null, null, []]);
  const noTest = regression({ plan: { rule: 'no-test', files: [], cmd: 'node --test {files}' } });
  assert.deepEqual(noTest.out.record, { rule: 'no-test', files: [], base: null, branch: null, baseRun: null });
});

test('regressionSections adds the failing run\'s output once its log is written (#588)', () => {
  const { out } = regression({ branchRun: run(1) });
  assert.deepEqual(regressionSections(out, '/jobs/gate-1-regression-branch.log'), [...out.sections, renderCheckOutput({ cmd: 'node --test {files}', out: 'exit 1' }, '/jobs/gate-1-regression-branch.log')]);
  assert.deepEqual(regressionSections(out, null), out.sections);
  const reproduced = regression({ branchRun: run(0), mergeBase: HEAD, baseRun: run(1) }).out;
  assert.deepEqual(regressionSections(reproduced, '/x'), reproduced.sections);
});

test('regressionLayFailed names the base and the error code, no local path (#588)', () => {
  assert.equal(regressionLayFailed(job(), HEAD, 'ENOTDIR'), 'Could not lay the branch\'s test files over main at aaaaaaa for the regression check (ENOTDIR).');
  assert.equal(regressionLayFailed(job(), HEAD, ''), 'Could not lay the branch\'s test files over main at aaaaaaa for the regression check (error).');
});

test('the mutation check gives each mutant ten times the clean run, at least 30 seconds, and kills it on any failing exit (#588)', () => {
  assert.equal(mutantTimeLimit(100), 30000);
  assert.equal(mutantTimeLimit(5000), 50000);
  assert.equal(mutantOutcome(0), 'survived');
  for (const code of [1, 124, -1]) assert.equal(mutantOutcome(code), 'killed');
});

test('mutantEdit mutates the line in the file\'s own line endings, and finds a changed or unreadable file stale (#588)', () => {
  const m = { file: 'lib/ok.js', line: 2, text: 'return a > 0;', at: 9, from: '>', to: '>=' };
  assert.deepEqual(mutantEdit('x\nreturn a > 0;\n', m), { kind: 'write', text: 'x\nreturn a >= 0;\n' });
  assert.deepEqual(mutantEdit('x\r\nreturn a > 0;\r\n', m), { kind: 'write', text: 'x\r\nreturn a >= 0;\r\n' });
  assert.deepEqual(mutantEdit('x\nreturn b;\n', m), { kind: 'stale' });
  assert.deepEqual(mutantEdit(null, m), { kind: 'stale' });
});

test('the acceptance check compares hashes, lays files only over a regular file or nothing inside the worktree, and names its logs (#588)', () => {
  assert.equal(acceptanceFileState(null, 'h'), 'missing');
  assert.equal(acceptanceFileState('h', 'h'), 'ok');
  assert.equal(acceptanceFileState('h', 'g'), 'changed');
  assert.equal(acceptanceLayOver({ inside: false, bytes: true, stat: 'missing' }), 'refuse');
  assert.equal(acceptanceLayOver({ inside: true, bytes: false, stat: 'missing' }), 'refuse');
  assert.equal(acceptanceLayOver({ inside: true, bytes: true, stat: 'file' }), 'replace');
  assert.equal(acceptanceLayOver({ inside: true, bytes: true, stat: 'missing' }), 'create');
  assert.equal(acceptanceLayOver({ inside: true, bytes: true, stat: 'other' }), 'refuse');
  assert.equal(acceptanceLayOver({ inside: true, bytes: true, stat: 'error' }), 'refuse');
  assert.equal(acceptanceLogName('gate-2', 3), 'gate-2-acceptance-3.log');
});
