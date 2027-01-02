// End-to-end tests of the job program: create, intake and split with local tickets, pre-scoped tickets and recurring bugs, in factory/cli/job/create.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  planReviewReason,
  renderPrescopedIntake,
} from '../factory/lib/core.mts';
import { dig } from '../factory/lib/core/values.mts';
import {
  CRITERIA,
  PRESCOPED_TICKETS,
  ROOT_CAUSE,
  TICKET_BODY,
  tk,
} from './job-fixtures.mts';
import {
  assertStartedAtIntake,
  createJob,
  jobCount,
  jobText,
  list,
  makeHost,
  makeRepo,
  mergeJob,
  present,
  queueOf,
  specDone,
  splitLocally,
  str,
  worktreeOf,
} from './job-harness.mts';
import type { Rec, Repo } from './job-harness.mts';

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

const BILLING_TICKETS = [tk('api', 'Billing API'), tk('ui', 'Billing page', ['api']), tk('docs', 'Billing docs')];

/** Starts the child job for one ticket, as queue's startNow would. Returns its id. */
function startTicket(r: Repo, parent: string, key: string) {
  const out = r.job('create', '--parent', parent, '--ticket', key, '--no-setup');
  assert.equal(out.code, 0, out.out);
  return present(present(out.out.match(/Created job (\S+) on/))[1]);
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

test("project skills and agents: create lists the project's own, with absolute paths, and never the factory's (#673)", () => {
  const r = makeRepo();
  try {
    const put = (rel: string, text: string): void => {
      mkdirSync(join(r.root, rel, '..'), { recursive: true });
      writeFileSync(join(r.root, rel), text);
    };
    put('.github/skills/house-style/SKILL.md', '---\nname: house-style\ndescription: How this shop writes code.\n---\n# House style\n');
    put('.claude/skills/tdd/SKILL.md', '---\nname: tdd\ndescription: Test first.\n---\n');
    put('.agents/skills/tdd/SKILL.md', '---\nname: tdd\ndescription: Another copy.\n---\n');
    put('.claude/agents/api-guide.md', '---\nname: api-guide\ndescription: Reviews our API shapes.\n---\n');
    put('.claude/agents/factory-extra.md', '---\nname: factory-extra\ndescription: Not listed.\n---\n');
    const id = createJob(r, '--title', 'Add a thing', '--no-setup').id;
    for (const name of ['brief.md', 'brief-builder.md', 'brief-intake.md']) {
      const brief = jobText(r, id, name);
      const at = brief.indexOf('## Project skills and agents');
      assert.ok(at > 0, name);
      const section = brief.slice(at, brief.indexOf('\n## ', at + 1));
      assert.ok(section.includes(`- \`house-style\` (skill): How this shop writes code. File: \`${join(r.root, '.github', 'skills', 'house-style', 'SKILL.md')}\``), section);
      assert.ok(section.includes(`- \`tdd\` (skill; also in \`.agents/skills\`, not listed again): Test first. File: \`${join(r.root, '.claude', 'skills', 'tdd', 'SKILL.md')}\``), section);
      assert.ok(section.includes(`- \`api-guide\` (agent): Reviews our API shapes. File: \`${join(r.root, '.claude', 'agents', 'api-guide.md')}\``), section);
      assert.doesNotMatch(section, /factory-extra|Another copy|\`factory\` \(skill/, name);
    }
  } finally { r.cleanup(); }
});

// A state model for a design with shared state (#724): intake names the shared-state surface, which is a design
// trigger, and design-done reads design.md's `## State model`: flag accepts, prints and records once; block refuses;
// a complete section is silent and recorded for the gate; a job intake did not mark is never checked.
const STATE_MODEL = ['## State model', '', 'Actors: the webhook and the retry job.', 'Shared state: the order status.', 'Rules:', '- R1: An order is charged at most once.',
  'Model test: `test/order.model.test.js`', 'Broken on purpose:', '- R1: drop the status check; the search finds two charges.', 'In the code:', '- R1: an assertion before the charge.', ''].join('\n');
test('state model (#724): intake names shared-state, the design stage runs, and design-done checks the State model by mode', () => {
  const toDesign = (r: Repo, title: string, surfaces = 'logic,shared-state') => {
    const id = createJob(r, '--title', title, '--no-setup').id;
    r.jobFile(id, 'intake.md', '# Intake\n');
    const out = r.job('intake', id, '--decision', 'accept', '--type', 'feature', '--risk', 'low', '--surfaces', surfaces, '--reason', 'fine');
    assert.equal(out.code, 0, out.out);
    return id;
  };
  const r = makeRepo();
  try {
    const id = toDesign(r, 'Charge orders once');
    const s = r.state(id);
    assert.deepEqual([s.stage, s.surfaces, present(s.plan).designTriggers], ['design', ['logic', 'shared-state'], [{ kind: 'surface', match: 'shared-state', by: 'classification' }]]);
    r.jobFile(id, 'design.md', `# Design\n\n${STATE_MODEL.replace('Broken on purpose:\n- R1: drop the status check; the search finds two charges.\n', '')}`);
    const out = r.job('design-done', id);
    assert.equal(out.code, 0, out.out);
    assert.ok(out.out.includes('Design written.\nState model: 1 problem (stateModel.mode flag), recorded as sloppy work. Intake named the shared-state surface, so the design needs a complete `## State model` section:\n- Broken on purpose is missing or empty.\n'), out.out);
    const after = r.state(id);
    assert.equal(after.stage, 'spec');
    assert.deepEqual(after.stateModel, { test: 'test/order.model.test.js', rules: 1 });
    assert.deepEqual((after.sloppyWork ?? []).filter((e) => e.kind === 'design-state-model-missing').map((e) => [e.stage, e.detail]), [['design', '1 problem']]);

    const done = toDesign(r, 'Lease the lock');
    r.jobFile(done, 'design.md', `# Design\n\n${STATE_MODEL}`);
    const quiet = r.job('design-done', done);
    assert.equal(quiet.code, 0, quiet.out);
    assert.doesNotMatch(quiet.out, /State model:/);
    assert.deepEqual([r.state(done).stateModel, (r.state(done).sloppyWork ?? []).length], [{ test: 'test/order.model.test.js', rules: 1 }, 0]);
    assert.ok(r.job('status', done).out.includes('\nstate model: test/order.model.test.js, 1 rule\n'));

    // Not marked: no section is fine, nothing is recorded.
    const plain = toDesign(r, 'Rename the page', 'data');
    r.jobFile(plain, 'design.md', '# Design\n');
    const unmarked = r.job('design-done', plain);
    assert.equal(unmarked.code, 0, unmarked.out);
    assert.doesNotMatch(unmarked.out, /State model:/);
    assert.equal(Object.hasOwn(r.state(plain), 'stateModel'), false);
  } finally { r.cleanup(); }
  const b = makeRepo({ stateModel: { mode: 'block' } });
  try {
    const id = toDesign(b, 'Retry the sync');
    b.jobFile(id, 'design.md', '# Design\n\n## The design\n\nA queue.\n');
    const out = b.job('design-done', id);
    assert.notEqual(out.code, 0, out.out);
    assert.ok(out.out.includes('design.md does not pass the State model check (stateModel.mode block).') && out.out.includes('- design.md has no `## State model` section.'), out.out);
    assert.equal(b.state(id).stage, 'design');
    b.jobFile(id, 'design.md', `# Design\n\n${STATE_MODEL}`);
    assert.equal(b.job('design-done', id).code, 0);
    assert.equal(b.state(id).stage, 'spec');
  } finally { b.cleanup(); }
});
