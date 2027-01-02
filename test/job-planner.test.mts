// End-to-end tests of the job program: the backlog planner and the plan command, in factory/cli/job/planner.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  readPlanRun,
  renderPlannerHandoff,
} from '../factory/lib/core.mts';
import { dig } from '../factory/lib/core/values.mts';
import {
  changeTicket,
  fakeState,
  fakeTicket,
  jobCount,
  jobText,
  makeRepo,
  present,
  queueOf,
  str,
} from './job-harness.mts';
import type { CommandResult, Rec, Repo } from './job-harness.mts';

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
    // The last comment but the stage's trace entry (#726).
    assert.ok(present(fakeTicket(cmd, 21).comments.filter((c) => !c.body.includes('): **Trace: ')).at(-1)).body.endsWith('pick approved by a human. Starting intake.'));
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
