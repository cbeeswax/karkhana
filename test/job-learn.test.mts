// End-to-end tests of the job program: corrections, retros, learn and learned in batches, and archived lessons, in factory/cli/job/learn.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import {
  FORMAT_LESSON,
  PARSE_LESSON,
  WAITS,
} from './job-fixtures.mts';
import {
  createJob,
  jobText,
  list,
  loggedBody,
  makeHost,
  makeRepo,
  memoryFiles,
  passAllReviews,
  present,
  queueOf,
  specDone,
  str,
  toApprove,
  toBuild,
} from './job-harness.mts';
import type { Rec, Repo } from './job-harness.mts';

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

test('human corrections (#696): a test draft from a correction waits at once, and learned files its ticket naming the commit and path only', () => {
  const r = makeRepo();
  try {
    const id = toApprove(r, 'Write rules', 'rules.txt', 'alpha rule one\nbeta rule two\ngamma rule three\n');
    assert.match(r.job('approve', id, '--decision', 'merge', '--reason', 'clean').out, /Merged/);
    const later = new Date(Date.now() + 60000).toISOString();
    writeFileSync(join(r.root, 'rules.txt'), 'alpha rule one\nbeta rule TWO\ngamma rule THREE\n');
    r.g('add', '-A');
    execFileSync('git', ['commit', '-q', '-m', 'Fix the rules my way'], { cwd: r.root, env: { ...process.env, GIT_AUTHOR_DATE: later, GIT_COMMITTER_DATE: later } });
    const fix = r.g('rev-parse', 'HEAD').trim();
    assert.equal(r.job('corrections').code, 0);
    assert.equal(r.state(id).learn, 'pending');
    const h = makeHost(r);
    const draft = 'In test/rules.test.mts, "rules are upper case after the first": parse(rules.txt) gives ["one", "TWO", "THREE"].';
    const add = r.job('lesson', 'add', '--job', id, '--agents', 'builder', '--text', FORMAT_LESSON, '--kind', 'test', '--draft', draft);
    assert.equal(add.code, 0, add.out);
    assert.ok(add.out.includes(`Its test draft comes from a person's correction to job ${id}, so it waits for a check now`), add.out);
    assert.ok(add.out.includes(`Ticket filing for lesson(s) waits for learned (job ${id} is waiting to be learned).`), add.out);
    assert.doesNotMatch(h.log(), /issue create/);
    assert.match(r.job('lesson', 'list').out, /^L1 {2}seen=1 {2}\[builder\] {2}waiting test, not filed$/m);
    const learned = r.job('learned', id);
    assert.equal(learned.code, 0, learned.out);
    assert.ok(learned.out.trimEnd().endsWith('Filed ticket #101 for lesson L1.'), learned.out);
    const body = loggedBody(h.log(), 'issue create');
    assert.ok(body.includes(`- commit \`${fix}\` changed \`rules.txt\``), body);
    assert.ok(body.includes('**Drafted check (test)**'), body);
    assert.ok(!body.includes('Fix the rules my way') && !body.includes(r.root), 'no commit message or local path');
    assert.deepEqual(JSON.parse(r.job('stats').out).lessonsToPromote.map((l: Rec) => [l.id, l.kind, l.issue]), [['L1', 'test', 101]]);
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
