// End-to-end tests of the job program: the gate: failures and the stall brake, check output and logs, quality bars and the build note, in factory/cli/job/gate.mts and gate-run.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { review } from './job-fixtures.mts';
import {
  branchHead,
  gatedLines,
  jobText,
  makeRepo,
  onMain,
  present,
  sloppyOf,
  specDone,
  toBuild,
  worktreeHead,
  worktreeOf,
} from './job-harness.mts';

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
    for (const c of present(r.state(id).lastGate).checks) assert.deepEqual(Object.keys(c), ['name', 'cmd', 'set', 'pass', 'code', 'ms', 'tests', 'rating']);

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
