// End-to-end tests of the job program: the gate's merge of a moved base and the conflicts it resolves, in factory/cli/job/gate-base.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readCommitted, staleProblems } from '../bench/bench.mts';
import { untyped } from './untyped.mts';
import {
  attrHead,
  branchHead,
  jobText,
  makeRepo,
  onMain,
  parents,
  passAllReviews,
  present,
  specDone,
  toBuild,
  worktreeHead,
  worktreeOf,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';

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
