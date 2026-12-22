// End-to-end tests of the job program: intake reject, list, queue and next: next --json, and a fresh or resumed builder or spec run, in factory/cli/job/queue.mts, status.mts and next.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dig } from '../factory/lib/core/values.mts';
import { tline } from './job-fixtures.mts';
import {
  createJob,
  list,
  makeRepo,
  present,
  specDone,
  specRound1,
  toBuild,
  transcripts,
  worktreeOf,
} from './job-harness.mts';
import type { Repo, Transcripts } from './job-harness.mts';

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
