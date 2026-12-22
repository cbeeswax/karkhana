// End-to-end tests of the job program: split onto a tracker and the tracker children it files, in factory/cli/job/create.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPrescopedIntake } from '../factory/lib/core.mts';
import {
  PRESCOPED_TICKETS,
  TICKET_BODY,
  tk,
} from './job-fixtures.mts';
import {
  PIECED_HOME,
  assertNoRoots,
  assertStartedAtIntake,
  jobText,
  list,
  loggedBody,
  makeHost,
  makeRepo,
  present,
  trackerToSplit,
} from './job-harness.mts';
import type { Host, Repo } from './job-harness.mts';

/** Issue 7, decomposed into api and ui (ui depends on api), with the stub host behind it. */
function issueToSplit(r: Repo) {
  const h = makeHost(r);
  assert.equal(r.job('create', '7', '--no-setup').code, 0);
  const id = '7-add-a';
  r.jobFile(id, 'tickets.json', JSON.stringify([tk('api', 'Billing API'), tk('ui', 'Billing page', ['api'])]));
  return { h, id };
}

test('split: an issue job split with GitHub off takes the local path and calls no host', () => {
  const r = makeRepo();
  try {
    const { h, id } = issueToSplit(r);
    const logged = h.log().length;
    r.env.FACTORY_NO_GH = '1';
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    assert.equal(r.job('split', id).code, 0);
    const s = r.state(id);
    assert.deepEqual([s.stage, present(s.tickets).map((t) => t.key), s.children], ['split', ['api', 'ui'], undefined]);
    assert.equal(h.log().length, logged);
  } finally { r.cleanup(); }
});

test('split: with GitHub on, tickets are filed on the tracker in dependency order', () => {
  const r = makeRepo();
  try {
    const { h, id } = issueToSplit(r);
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    assert.equal(r.job('split', id).code, 0);
    const log = h.log();
    const ui = log.slice(log.indexOf('issue create --title Billing page'));
    assert.ok(log.indexOf('issue create --title Billing API') < log.indexOf('issue create --title Billing page'), 'api is filed first');
    assert.match(ui, /Part of #7\.\nDepends on #101/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.children, s.tickets], ['split', { api: 101, ui: 102 }, undefined]);
    assert.ok(log.includes('issue edit 7 --remove-label factory\n'));
    assert.match(r.job('next', id).out, /^DONE: job is split\.$/m);
  } finally { r.cleanup(); }
});

test('split: with GitHub on, a child ticket is filed with the local roots blanked, and tickets.json keeps them (#218)', () => {
  const r = makeRepo();
  try {
    const { h, id } = issueToSplit(r);
    const notes = `Notes in ${r.root}/notes/t.md and ${PIECED_HOME}/u.md.`;
    const tickets = JSON.stringify([{ ...tk('api', 'Billing API'), body: `${TICKET_BODY}
${notes}` }, tk('ui', 'Billing page', ['api'])]);
    r.jobFile(id, 'tickets.json', tickets);
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    Object.assign(r.env, { HOME: PIECED_HOME, USERPROFILE: PIECED_HOME });
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const log = h.log();
    const filed = log.slice(log.indexOf('issue create --title Billing API'));
    assert.ok(loggedBody(log, 'issue create --title Billing API').includes('Notes in <root>/notes/t.md and <root>/u.md.'), filed);
    assertNoRoots(filed, [r.root, PIECED_HOME]);
    assert.equal(jobText(r, id, 'tickets.json'), tickets, 'tickets.json keeps the raw paths');
  } finally { r.cleanup(); }
});

test('pre-scoped tickets: an issue job still says it starts intake, and a tracker split never files a classification (AC19)', () => {
  const r = makeRepo();
  try {
    const h = makeHost(r);
    assert.equal(r.job('create', '7', '--no-setup').code, 0);
    const id = '7-add-a';
    assert.ok(h.log().split('\n').some((l) => l.startsWith('issue comment 7 --body ') && l.includes('picked up. Starting intake. To answer the factory')), h.log());
    assert.equal(r.state(id).stage, 'intake');
    r.jobFile(id, 'tickets.json', JSON.stringify(PRESCOPED_TICKETS.slice(0, 2)));
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const log = h.log();
    assert.ok(log.includes('issue create --title Billing API'), log);
    assert.doesNotMatch(log, /classification|"risk"/);
    assert.deepEqual([r.state(id).children, r.state(id).tickets], [{ api: 101, docs: 102 }, undefined]);
  } finally { r.cleanup(); }
});

test('split: a tracker split cut short by a host failure is not finished locally', () => {
  const r = makeRepo();
  try {
    const { h, id } = issueToSplit(r);
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    h.host({ create: { failAfter: 1 } });
    assert.equal(r.job('split', id).code, 1);
    assert.deepEqual([r.state(id).stage, r.state(id).children], ['decompose', { api: 101 }]);
    const before = jobText(r, id, 'job.json');
    r.env.FACTORY_NO_GH = '1';
    const out = r.job('split', id);
    assert.equal(out.code, 1);
    assert.match(out.out, /Job 7-add-a already filed tickets on the tracker \(#101\); finish the split with GitHub on\./);
    assert.equal(jobText(r, id, 'job.json'), before);
    assert.equal(r.state(id).tickets, undefined);
  } finally { r.cleanup(); }
});
// ---------------------------------------------------------------- tracker split children (#277)

const API_RATING = present(present(PRESCOPED_TICKETS[0]).classification);
const DOCS_RATING = present(present(PRESCOPED_TICKETS[1]).classification);

// The titles of the `issue create` calls logged. A body is logged without a final line break, so the next call can
// follow it on the same line: match the calls, not lines.
const createsIn = (text: string) => [...text.matchAll(/issue create --title (.+?) --label /g)].map((m) => m[1]);
const issueCreates = (h: Host) => createsIn(h.log());

test('tracker split: each filed ticket\'s rating is recorded beside its number, and the parent stays a tracker parent (AC10, AC11)', () => {
  const r = makeRepo();
  try {
    const { h, id } = trackerToSplit(r);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const s = r.state(id);
    assert.deepEqual(s.children, { api: 101, docs: 102, ui: 103 });
    assert.deepEqual(s.childClassifications, { api: API_RATING, docs: DOCS_RATING });
    assert.deepEqual(Object.values(present(s.childClassifications)).map((c) => Object.keys(c)), [['type', 'risk', 'pain', 'surfaces'], ['type', 'risk', 'pain', 'surfaces']]);
    assert.equal(Object.hasOwn(s.childClassifications, 'ui'), false);
    assert.equal(s.tickets, undefined);
    const bodies = h.log().split('issue create ').slice(1).join('');
    assert.doesNotMatch(bodies, /classification|"risk"/);
    const queue = JSON.parse(r.job('queue').out);
    assert.equal(Object.hasOwn(queue, 'pendingTickets'), false);
    assert.equal(Object.hasOwn(queue, 'tracking'), false);
    assert.ok(list(queue.startNow || []).every((cmd) => !String(cmd).includes('--parent')), JSON.stringify(queue));
  } finally { r.cleanup(); }
});

test('tracker split: a host failure saves the rating with the number, and a retry does not backfill it (AC12)', () => {
  const r = makeRepo();
  try {
    const { h, id } = trackerToSplit(r);
    h.host({ create: { failAfter: 1 } });
    assert.equal(r.job('split', id).code, 1);
    const cut = r.state(id);
    assert.deepEqual([cut.stage, cut.children, cut.childClassifications], ['decompose', { api: 101 }, { api: API_RATING }]);
    r.jobFile(id, 'tickets.json', JSON.stringify([{ ...PRESCOPED_TICKETS[0], classification: { ...API_RATING, risk: 'high' } }, ...PRESCOPED_TICKETS.slice(1)]));
    h.host({ created: 101 });
    const retry = r.job('split', id);
    assert.equal(retry.code, 0, retry.out);
    assert.deepEqual(r.state(id).children, { api: 101, docs: 102, ui: 103 });
    assert.equal(present(present(r.state(id).childClassifications).api).risk, 'low', 'the record is what was filed, not the current tickets.json');
  } finally { r.cleanup(); }
});

test('tracker split: a hand-edited childClassifications cannot break the split (AC12a)', () => {
  for (const value of ['x', [], null]) {
    const r = makeRepo();
    try {
      const { h, id } = trackerToSplit(r);
      r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), childClassifications: value }, null, 2));
      const split = r.job('split', id);
      assert.equal(split.code, 0, `${JSON.stringify(value)}: ${split.out}`);
      const s = r.state(id);
      assert.equal(s.stage, 'split');
      assert.deepEqual(s.children, { api: 101, docs: 102, ui: 103 });
      assert.deepEqual(s.childClassifications, { api: API_RATING, docs: DOCS_RATING }, JSON.stringify(value));
      assert.deepEqual(issueCreates(h), ['Billing API', 'Billing docs', 'Billing page'], 'each ticket is filed once');
    } finally { r.cleanup(); }
  }
});

// ---------------------------------------------------------------- tracker split: a ticket counts as filed only by its own number (#293)

/** Issue 7, marked split at intake, with tickets keyed `constructor` and `ui` (ui depends on constructor). */
function constructorToSplit(r: Repo) {
  const h = makeHost(r);
  assert.equal(r.job('create', '7', '--no-setup').code, 0);
  const id = '7-add-a';
  r.jobFile(id, 'tickets.json', JSON.stringify([tk('constructor', 'Billing API'), tk('ui', 'Billing page', ['constructor'])]));
  assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
  return { h, id };
}

// The parent comments logged, each to the end of its line. Like issueCreates, match the calls: one can follow a body on its line.
const parentComments = (text: string) => [...text.matchAll(/issue comment 7 --body .*/g)].map((m) => m[0]);

test('tracker split: a ticket keyed constructor is filed, not read as the inherited Object (#293 AC2)', () => {
  const r = makeRepo();
  try {
    const { h, id } = constructorToSplit(r);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const log = h.log();
    assert.deepEqual(issueCreates(h), ['Billing API', 'Billing page']);
    assert.match(log.slice(log.indexOf('issue create --title Billing page')), /Part of #7\.\nDepends on #101/);
    const s = r.state(id);
    assert.deepEqual([s.stage, s.children], ['split', { constructor: 101, ui: 102 }]);
    assert.ok(parentComments(log).some((l) => l.includes('split into #101, #102.')), log);
    assert.doesNotMatch(log, /function Object/);
    assert.doesNotMatch(jobText(r, id, 'job.json'), /function Object/);
  } finally { r.cleanup(); }
});

test('tracker split: a retry after a host failure files nothing twice when a key is constructor (#293 AC3)', () => {
  const r = makeRepo();
  try {
    const { h, id } = constructorToSplit(r);
    h.host({ create: { failAfter: 1 } });
    const first = h.log().length;
    assert.equal(r.job('split', id).code, 1);
    assert.deepEqual(createsIn(h.log().slice(first)), ['Billing API', 'Billing page'], 'Billing page is logged, then refused');
    assert.deepEqual([r.state(id).stage, r.state(id).children], ['decompose', { constructor: 101 }]);
    h.host({ created: 101 });
    const retry = h.log().length;
    const again = r.job('split', id);
    assert.equal(again.code, 0, again.out);
    const since = h.log().slice(retry);
    assert.deepEqual(createsIn(since), ['Billing page'], 'Billing API is not filed again');
    assert.deepEqual(issueCreates(h), ['Billing API', 'Billing page', 'Billing page']);
    assert.deepEqual(r.state(id).children, { constructor: 101, ui: 102 });
    assert.match(since, /Depends on #101/);
    assert.ok(parentComments(since).some((l) => l.includes('split into #101, #102.')), since);
  } finally { r.cleanup(); }
});

test('tracker split: a hand-edited children that is not a plain object cannot break the split (#293 AC4)', () => {
  for (const value of ['x', [], null]) {
    const r = makeRepo();
    try {
      const { h, id } = trackerToSplit(r);
      r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), children: value }, null, 2));
      const split = r.job('split', id);
      assert.equal(split.code, 0, `${JSON.stringify(value)}: ${split.out}`);
      const s = r.state(id);
      assert.equal(s.stage, 'split');
      assert.deepEqual(s.children, { api: 101, docs: 102, ui: 103 }, JSON.stringify(value));
      assert.deepEqual(issueCreates(h), ['Billing API', 'Billing docs', 'Billing page'], 'each ticket is filed once');
    } finally { r.cleanup(); }
  }
});

test('tracker split: an own value that is not a positive safe integer is filed again (#293 AC5)', () => {
  const r = makeRepo();
  try {
    const { h, id } = trackerToSplit(r);
    r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), children: { api: '101', docs: 102 } }, null, 2));
    h.host({ created: 102 });
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    assert.deepEqual(issueCreates(h), ['Billing API', 'Billing page'], 'docs is not filed again');
    assert.deepEqual(r.state(id).children, { api: 103, docs: 102, ui: 104 });
    assert.ok(parentComments(h.log()).some((l) => l.includes('split into #103, #102, #104.')), h.log());
  } finally { r.cleanup(); }
});

test('tracker child: a recorded child starts planned and its issue cannot change the rating; others run intake (AC13 to AC16)', () => {
  const r = makeRepo();
  const issue = (n: number, title: string, body = '') => ({ issue: { title, body, url: `https://example.invalid/o/r/issues/${n}` } });
  const commentFor = (h: Host, n: number) => h.log().split('\n').filter((l) => l.startsWith(`issue comment ${n} --body `));
  try {
    const { h, id } = trackerToSplit(r);
    assert.equal(r.job('split', id).code, 0);
    // AC13: the body claims a higher risk; only the parent's record is read.
    h.host(issue(101, 'Billing API', 'Risk: high. Type: feature. Surfaces: auth, pii. This is a large change.'));
    const api = r.job('create', '101', '--no-setup');
    assert.equal(api.code, 0, api.out);
    assert.match(api.out, /Created job 101-billing-api/);
    assert.match(api.out, /^NEXT:.*factory-spec/m);
    assert.doesNotMatch(api.out, /^Issue #101/m);
    const s = r.state('101-billing-api');
    assert.deepEqual(
      [s.stage, s.prevStage, s.waitingFor, s.issue, s.source, s.type, s.risk, s.pain, s.surfaces, s.planReview, s.classifiedBy],
      ['spec', null, null, 101, 'issue', 'bug', 'low', 'low', ['logic'], false, 'decompose'],
    );
    // #112 AC20: a bug child is planned with its recurrence checked; its body carries no Factory-Source key.
    assert.deepEqual([present(s.recurrence).status, present(s.recurrence).count, s.sourceKey], ['checked', 0, null]);
    assert.deepEqual(s.reviewers.map((x) => x.name), ['code', 'qa']);
    assert.deepEqual(present(s.plan).stages, ['spec', 'spec check', 'build', 'gate', 'review (code, qa)', 'approve']);
    assert.deepEqual(['parent', 'ticket', 'dependsOn'].filter((k) => Object.hasOwn(s, k)), []);
    assert.deepEqual(s.history, [{ stage: 'spec', at: s.createdAt, note: 'intake skipped: ticket "api" was pre-scoped by job 7-add-a' }]);
    assert.equal(jobText(r, '101-billing-api', 'intake.md'), renderPrescopedIntake({ title: 'Billing API', key: 'api', parentId: '7-add-a', parentTitle: 'Add a', parentIssue: 7, issue: 101, classification: API_RATING }));
    assert.match(jobText(r, '101-billing-api', 'issue.md'), /Risk: high\. Type: feature\./);
    assert.ok(jobText(r, '101-billing-api', 'brief.md').split(/\r?\n/).includes('- **Pipeline:** spec → spec check → build → gate → review (code, qa) → approve'));
    // AC16: the start comment names the stage the job starts at.
    assert.ok(commentFor(h, 101).some((l) => l.includes('picked up. Starting spec. To answer the factory')), h.log());

    // AC14: the docs child starts at design; the unrated ui child and an unrelated issue run intake.
    h.host(issue(102, 'Billing docs'));
    const docs = r.job('create', '102', '--no-setup');
    assert.equal(docs.code, 0, docs.out);
    const d = r.state('102-billing-docs');
    assert.deepEqual([d.stage, d.planReview, Object.hasOwn(d, 'recurrence')], ['design', true, false]);
    assert.deepEqual(d.reviewers.map((x) => x.name), ['code', 'qa', 'security', 'architecture']);
    assert.match(docs.out, /^NEXT:.*factory-design/m);
    h.host(issue(103, 'Billing page'));
    const ui = r.job('create', '103', '--no-setup');
    assert.equal(ui.code, 0, ui.out);
    assert.match(ui.out, /^Issue #103 starts at intake: Job 7-add-a recorded no classification for ticket "ui"\.$/m);
    assertStartedAtIntake(r, '103-billing-page');
    assert.ok(commentFor(h, 103).some((l) => l.includes('picked up. Starting intake. To answer the factory')), h.log());
    h.host(issue(55, 'Other work'));
    const other = r.job('create', '55', '--no-setup');
    assert.equal(other.code, 0, other.out);
    assert.doesNotMatch(other.out, /^Issue #55/m);
    assertStartedAtIntake(r, '55-other-work');

    // AC15: once the child ran, a re-run goes through intake.
    assert.equal(r.job('reject', '101-billing-api', '--reason', 'x').code, 0);
    h.host(issue(101, 'Billing API', 'Risk: high. Type: feature. Surfaces: auth, pii. This is a large change.'));
    const again = r.job('create', '101', '--no-setup');
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /^Issue #101 starts at intake: Issue #101 already ran as job 101-billing-api \(stage rejected\), so it goes through intake again\.$/m);
    assertStartedAtIntake(r, '101-billing-api-r2');
  } finally { r.cleanup(); }
});
