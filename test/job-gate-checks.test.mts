// End-to-end tests of the job program: the gate's checks: a branch's own rules, check timing, one full run per job, fast checks (#718) and check swaps, in factory/cli/job/gate-run.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BUILD_NOTE,
  PROBES_BEYOND,
} from './job-fixtures.mts';
import {
  commandEnv,
  fakeState,
  jobText,
  makeHost,
  makeRepo,
  onMain,
  passAllReviews,
  present,
  specDone,
  toBuild,
  worktreeOf,
} from './job-harness.mts';
import type { Repo } from './job-harness.mts';
import { readCheckRun } from '../factory/lib/checks.mts';

const CHECKS = resolve(dirname(fileURLToPath(import.meta.url)), '../factory/bin/checks.mjs');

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

test('flaky check: a check that fails and then passes on the same commit is named in the gate file, kept in the record and shown by status (#649)', () => {
  const r = makeRepo({ checks: [{ name: 'check', cmd: 'node check.js' }] });
  try {
    const id = toBuild(r, 'Flaky');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const wt = worktreeOf(r.state(id));
    // The check fails its first run and passes after, counting its runs in a file outside the worktree.
    const runs = join(r.root, `runs-${id}.txt`);
    writeFileSync(join(wt, 'check.js'), `const fs = require('fs'); const p = ${JSON.stringify(runs)}; const n = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').length : 0; fs.appendFileSync(p, 'x'); process.exit(n === 0 ? 1 : 0);\n`);
    execFileSync('git', ['commit', '-qam', 'flaky check', '--trailer', `Factory-Job: ${id}`, '--trailer', 'Factory-Stage: build'], { cwd: wt });
    assert.match(r.job('gate', id).out, /Gate FAILED/);
    const failed = present(r.state(id).lastGate);
    assert.equal(Object.hasOwn(failed, 'flaky'), false, 'one failed run is not flaky');
    // The same commit gated again: the check passes, so it is flaky; the gate still passes.
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = present(r.state(id).lastGate);
    assert.equal(gate.head, failed.head);
    assert.deepEqual(gate.flaky, [{ cmd: 'node check.js', set: 'main', failing: null }]);
    assert.match(jobText(r, id, 'gate-1.md'), /\n## Flaky checks\n\n[^\n]+\n\n- `node check\.js`: the failing tests of its failed run could not be read\.\n/);
    assert.match(r.job('status', id).out, /\nflaky: `node check\.js`: failed and passed on commit [0-9a-f]{7}\n/);
  } finally { r.cleanup(); }
});

test('flaky check ticket: a new flaky check files one ticket, a later gate on the same commit files nothing more, and the rating shows an unreadable failure (#658)', () => {
  const r = makeRepo({ tracker: { type: 'fake' }, checks: [{ name: 'check', cmd: 'node check.js' }, { name: 'broken', cmd: 'node broken.js' }] });
  try {
    fakeState(r, { tickets: [], calls: [] });
    const id = toBuild(r, 'Flaky ticket');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    const wt = worktreeOf(r.state(id));
    // check.js fails its first run and passes after; broken.js always fails without saying why, so every gate fails.
    const runs = join(r.root, `runs-${id}.txt`);
    writeFileSync(join(wt, 'check.js'), `const fs = require('fs'); const p = ${JSON.stringify(runs)}; const n = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').length : 0; fs.appendFileSync(p, 'x'); process.exit(n === 0 ? 1 : 0);\n`);
    writeFileSync(join(wt, 'broken.js'), 'process.exit(1);\n');
    execFileSync('git', ['add', '-A'], { cwd: wt });
    execFileSync('git', ['commit', '-qm', 'flaky check', '--trailer', `Factory-Job: ${id}`, '--trailer', 'Factory-Stage: build'], { cwd: wt });
    const tickets = () => fakeState(r).tickets.filter((t) => /^Factory-Source: flaky:[0-9a-f]{16}$/m.test(t.body));
    const first = r.job('gate', id);
    assert.match(first.out, /Gate FAILED/);
    assert.ok(!first.out.includes('flaky check'), first.out);
    assert.equal(tickets().length, 0, 'one failed run is not flaky');
    assert.deepEqual(present(present(r.state(id).lastGate).checks[1]).rating, { speed: 'fast', failure: 'unreadable' });
    assert.match(jobText(r, id, 'gate-1.md'), /\n## Check rating\n\n[^\n]+\n\n- `node check\.js` failed without naming a failing test[^\n]+\n- `node broken\.js` failed without naming/);
    // The same commit gated again: check.js passes, so it is flaky, and one ticket is filed; the gate still fails on broken.js.
    const second = r.job('gate', id);
    assert.match(second.out, /Gate FAILED/);
    assert.match(second.out, /Filed ticket #\d+ for the flaky check `node check\.js`\./);
    const [ticket, ...more] = tickets();
    assert.ok(ticket);
    assert.equal(more.length, 0);
    assert.equal(ticket.title, 'Flaky check `node check.js`');
    assert.ok(ticket.body.includes(`**Commit:** ${present(r.state(id).lastGate).head}`), ticket.body);
    assert.ok(ticket.body.includes(`**Job:** \`${id}\``), ticket.body);
    assert.deepEqual(ticket.labels, ['factory:triage']);
    assert.ok(!jobText(r, id, 'gate-1.md').includes('No tracker is configured'));
    // A third gate on the same commit carries the flaky check forward and files nothing more.
    const third = r.job('gate', id);
    assert.match(third.out, /Gate FAILED/);
    assert.ok(!third.out.includes('flaky check'), third.out);
    assert.equal(tickets().length, 1);
    assert.deepEqual(present(r.state(id).lastGate).flaky, [{ cmd: 'node check.js', set: 'main', failing: null }]);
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

// The checks runner (factory/bin/checks.mjs) in a repository, with its config read from FACTORY_ROOT as job.mjs reads it.
const runChecksMjs = (r: Repo, ...args: string[]) => spawnSync(process.execPath, [CHECKS, ...args], { cwd: r.root, encoding: 'utf8', env: commandEnv(r.root, r.env) });
const SLOW_LINE = /SLOW {2}`check` is marked fast and took \d+ m?s \(limit 1 ms\)\. Take `fast` off it or make it quicker\./;

test('fast checks: checks.mjs --fast runs only the checks marked fast, never records, and a slow one is named; the full run records (#718)', () => {
  // fastCheckMs 1: any real run of the fast check is over it, so the test need not wait.
  const r = makeRepo({ checks: [{ name: 'check', cmd: 'node check.js', fast: true }, { name: 'full', cmd: 'node --version' }], fastCheckMs: 1 });
  const none = makeRepo();
  try {
    const full = runChecksMjs(r, r.root);
    assert.equal(full.status, 0, full.stdout + full.stderr);
    assert.match(full.stdout, /PASS {2}node check\.js/);
    assert.match(full.stdout, /PASS {2}node --version/);
    assert.match(full.stdout, SLOW_LINE, 'the full run names a slow fast check too');
    assert.match(full.stdout, /Recorded for commit [0-9a-f]{12}/);
    const recorded = readCheckRun(r.root);
    assert.ok(recorded !== null);

    for (const args of [['--fast', r.root], [r.root, '--fast']]) {
      const fast = runChecksMjs(r, ...args);
      assert.equal(fast.status, 0, fast.stdout + fast.stderr);
      assert.equal(fast.stdout.split('\n')[0], 'The fast set: 1 check marked fast. The gate runs every check.', args.join(' '));
      assert.match(fast.stdout, /PASS {2}node check\.js/);
      assert.ok(!fast.stdout.includes('node --version'), 'the check not marked fast does not run');
      assert.match(fast.stdout, SLOW_LINE);
      assert.match(fast.stdout, /Not recorded: a fast run\./);
      assert.ok(!fast.stdout.includes('Recorded for commit'));
      assert.deepEqual(readCheckRun(r.root), recorded, "the full run's record is left as it was");
    }

    // A typo is refused before anything runs, so it never silently runs the full set.
    const typo = runChecksMjs(r, '--fats', r.root);
    assert.equal(typo.status, 2, typo.stdout + typo.stderr);
    assert.match(typo.stdout, /^ERROR: unknown option --fats\. Usage: node factory\/bin\/checks\.mjs \[--fast\] \[dir\]/);
    assert.ok(!typo.stdout.includes('PASS'));
    assert.deepEqual(readCheckRun(r.root), recorded);

    // No check marked fast: one line, nothing run, exit 0.
    const empty = runChecksMjs(none, '--fast', none.root);
    assert.equal(empty.status, 0, empty.stdout + empty.stderr);
    assert.equal(empty.stdout.trim(), 'No check is marked fast: add `"fast": true` to the quick entries of `checks` in factory/factory.config.json. Nothing was run.');
    assert.equal(readCheckRun(none.root), null);
  } finally { r.cleanup(); none.cleanup(); }
});

test('fast checks: the gate file names a check main marks fast that took more than fastCheckMs, and the gate still passes (#718)', () => {
  const r = makeRepo({ checks: [{ name: 'check', cmd: 'node check.js', fast: true }], fastCheckMs: 1 });
  try {
    const id = toBuild(r, 'Slow fast check');
    specDone(r, id);
    r.commit(id, 'a.txt', 'a\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const gate = jobText(r, id, 'gate-1.md');
    const lines = sectionLines(gate, '## Fast checks');
    assert.ok(lines !== null, gate);
    assert.equal(lines[0], 'Not blocking. The builder runs the checks marked fast after each task, so each should stay under `fastCheckMs`.');
    assert.equal(lines.length, 2, gate);
    assert.match(present(lines[1]), /^- `check` is marked fast and took \d+ m?s \(limit 1 ms\)\. Take `fast` off it or make it quicker\.$/);
    assert.ok(gate.indexOf('\n## Checks\n') < gate.indexOf('## Fast checks'), 'the section comes after the checks');
    assert.equal(present(present(r.state(id).lastGate).checks[0]).pass, true);
  } finally { r.cleanup(); }
});
