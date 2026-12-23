// Tests of the commands area (factory/lib/core/commands/create.mts, #588): what the create command and starting a job
// decide, without a repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideCreate,
  decideCreateIssue,
  decideCreateTicket,
  decideJobDirClaim,
  decideJobStart,
  decideNewJob,
  decideSetupFailed,
  decideStartBase,
  decideStartWorktree,
  decideTicketJob,
  decideWorktreeAdded,
  rerunJobId,
} from '../factory/lib/core.mts';
import type { CreateInput, FlagInput, ListedCommandJob, NewJobInput, PlannedStart, SaidStart, StartRequest, TicketJobInput, TicketJobStart } from '../factory/lib/core/commands/index.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import { dig } from '../factory/lib/core/values.mts';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const AT = '2026-12-22T10:00:00.000Z';
const cfg = DEFAULT_CONFIG;
const USAGE = 'Usage: create <issue-number>  |  create --title "..." [--body "..."]  |  create --parent <job> --ticket <key>';
const RATING = { type: 'feature', risk: 'low', pain: 'low', surfaces: ['logic'] };

/** Runs `decide` on `subject` and checks it did not change `subject`. */
function pure<S, R>(subject: S, decide: (s: S) => R): R {
  const before = structuredClone(subject);
  const r = decide(subject);
  assert.deepEqual(subject, before, 'the input is not changed');
  return r;
}

const createInput = (more: Partial<CreateInput> = {}): CreateInput =>
  ({ words: [], parent: undefined, ticket: undefined, title: undefined, body: undefined, noSetup: undefined, ...more });

/** The start of a decision that starts a job; fails on anything else. */
function startOf(d: { readonly kind: string } & Partial<{ readonly start: StartRequest }>): StartRequest {
  assert.equal(d.kind, 'start', JSON.stringify(d));
  if (d.start === undefined) throw new Error('no start');
  return d.start;
}

test('decideCreate: --parent or --ticket names a local ticket, and both must be text with no other word (#588)', () => {
  assert.deepEqual(pure(createInput({ parent: 'L1-x', ticket: 'api' }), decideCreate), { kind: 'ticket', parent: 'L1-x', key: 'api' });
  const bads: Partial<CreateInput>[] = [{ parent: 'L1-x' }, { ticket: 'api' }, { parent: true, ticket: 'api' }, { parent: 'L1-x', ticket: true }, { parent: 'L1-x', ticket: 'api', words: ['7'] }];
  for (const bad of bads) {
    assert.deepEqual(decideCreate(createInput(bad)), { kind: 'refuse', message: USAGE }, JSON.stringify(bad));
  }
  // The ticket flags win over a title.
  assert.equal(decideCreate(createInput({ parent: 'L1-x', ticket: 'api', title: 'T' })).kind, 'ticket');
});

test('decideCreate: a word must be a ticket id, read next; else --title makes a local job (#588)', () => {
  assert.deepEqual(decideCreate(createInput({ words: ['7'] })), { kind: 'issue', issue: 7 });
  assert.deepEqual(decideCreate(createInput({ words: ['PROJ-12'] })), { kind: 'issue', issue: 'PROJ-12' });
  assert.deepEqual(decideCreate(createInput({ words: ['not an id'], title: 'T' })), { kind: 'refuse', message: USAGE });
  const titles: FlagInput[] = [undefined, true, ''];
  for (const title of titles) assert.deepEqual(decideCreate(createInput({ title })), { kind: 'refuse', message: USAGE }, String(title));
  assert.deepEqual(startOf(decideCreate(createInput({ title: 'Add a', body: 'the body' }))), { issue: null, url: null, title: 'Add a', issueText: '# Add a\n\nthe body', setup: true, planned: null });
  assert.equal(startOf(decideCreate(createInput({ title: 'Add a' }))).issueText, '# Add a\n\n(no description)');
  // A bare --body reads as its text, as a template prints it.
  // --body with no value is refused, not written as the text "true" (#596).
  assert.deepEqual(decideCreate(createInput({ title: 'Add a', body: true })), { kind: 'refuse', message: USAGE });
  assert.equal(startOf(decideCreate(createInput({ title: 'Add a', noSetup: true }))).setup, false);
  // An empty first word is no word.
  assert.equal(startOf(decideCreate(createInput({ words: [''], title: 'Add a' }))).issue, null);
});

const listed = (id: string, more: Record<string, unknown> = {}): ListedCommandJob => ({ id, ...more });

test('decideCreateIssue: an unfinished job for the ticket is reported; a finished one or none reads the ticket (#588)', () => {
  const live = listed('7-a', { issue: 7, stage: 'build' });
  const jobs = [listed('7-old', { issue: 7, stage: 'merged' }), live, listed('8-b', { issue: 8, stage: 'build' })];
  assert.deepEqual(pure(jobs, (j) => decideCreateIssue(7, { jobs: j })), { kind: 'exists', job: live, message: 'Job already exists for issue #7.' });
  assert.deepEqual(decideCreateIssue(9, { jobs }), { kind: 'read-ticket' });
  assert.deepEqual(decideCreateIssue(7, { jobs: [listed('7-old', { issue: 7, stage: 'rejected' })] }), { kind: 'read-ticket' });
  // The same id as text is another ticket.
  assert.deepEqual(decideCreateIssue('7', { jobs }), { kind: 'read-ticket' });
});

const ticketInput = (more: Partial<CreateTicketInputShape> = {}) => ({ ticket: { title: 'Fix it', body: 'the body', url: 'https://x/7' }, jobs: [], noSetup: undefined, cfg, now: NOW, ...more });
type CreateTicketInputShape = { ticket: { title: unknown; body: unknown; url: unknown }; jobs: ListedCommandJob[]; noSetup: true | string | undefined; cfg: Config; now: number };

/** A split job that filed `key` as ticket 7, with a rating when one is given. */
const splitParent = (rating?: unknown) => listed('3-big', { stage: 'split', issue: 3, title: 'Big', children: { api: 7 }, ...(rating === undefined ? {} : { childClassifications: { api: rating } }) });

test('decideCreateTicket: an ordinary ticket runs intake with its url in the issue text, saying nothing (#588)', () => {
  const d = pure(ticketInput(), (i) => decideCreateTicket(7, i));
  assert.deepEqual(d, { say: null, then: { kind: 'start', start: { issue: 7, url: 'https://x/7', title: 'Fix it', issueText: '# Fix it\n\nhttps://x/7\n\nthe body', setup: true, planned: null } } });
  const bare = decideCreateTicket(7, ticketInput({ ticket: { title: 'Fix it', body: null, url: null }, noSetup: true }));
  assert.deepEqual(bare.then, { kind: 'start', start: { issue: 7, url: null, title: 'Fix it', issueText: '# Fix it\n\n(no description)', setup: false, planned: null } });
});

test('decideCreateTicket: a ticket with no title is refused, after saying why it runs intake (#588)', () => {
  for (const title of [null, '', 5]) assert.deepEqual(decideCreateTicket(7, ticketInput({ ticket: { title, body: 'b', url: null } })), { say: null, then: { kind: 'refuse', message: USAGE } });
  const d = decideCreateTicket(7, ticketInput({ ticket: { title: '', body: 'b', url: null }, jobs: [splitParent()] }));
  assert.deepEqual(d, { say: 'Issue #7 starts at intake: Job 3-big recorded no classification for ticket "api".', then: { kind: 'refuse', message: USAGE } });
});

test('decideCreateTicket: a recorded child of a split starts planned from its parent\'s rating (#588)', () => {
  const jobs = [splitParent(RATING)];
  const d: SaidStart = pure(jobs, (j) => decideCreateTicket(7, ticketInput({ jobs: j })));
  assert.equal(d.say, null);
  const start = startOf(d.then);
  const planned: PlannedStart | null = start.planned;
  assert.ok(planned);
  assert.equal(planned.stage, 'spec');
  assert.equal(planned.note, 'intake skipped: ticket "api" was pre-scoped by job 3-big');
  assert.equal(planned.fields.type, 'feature');
  assert.equal(dig(planned.fields, 'classifiedBy'), 'decompose');
  assert.match(planned.intakeText, /^# Intake: Fix it\n/);
  assert.match(planned.intakeText, /This job is issue #7, ticket "api" of job 3-big \(Big\), filed from issue #3\./);
  // An invalid recorded rating says its problems and runs intake.
  const bad = decideCreateTicket(7, ticketInput({ jobs: [splitParent({ ...RATING, risk: 'huge' })] }));
  assert.match(String(bad.say), /^Issue #7 starts at intake: /);
  assert.equal(startOf(bad.then).planned, null);
});

/** A local split parent with tickets api, ui (on api) and docs (on ui). */
const PARENT: ListedCommandJob = listed('L1-big', {
  stage: 'split', title: 'Big',
  tickets: [
    { key: 'api', title: 'Build the api', body: 'The api body.', dependsOn: [] },
    { key: 'ui', title: 'Build the ui', body: 'The ui body.', dependsOn: ['api'], classification: RATING },
    { key: 'docs', title: 'Write docs', body: 'The docs body.', dependsOn: ['ui'] },
  ],
});
const child = (id: string, ticket: string, stage: string) => listed(id, { parent: 'L1-big', ticket, stage, createdAt: AT });
const ticketJob = (key: string, jobs: ListedCommandJob[] = [], more: Partial<TicketJobInput> = {}): TicketJobStart =>
  pure({ parent: PARENT, jobs }, (s) => decideTicketJob(s.parent, { key, jobs: s.jobs, noSetup: undefined, cfg, now: NOW, ...more }));

test('decideTicketJob refuses a job that is not a local split, and a ticket it does not have (#588)', () => {
  assert.deepEqual(decideTicketJob(listed('L2-x', { stage: 'build' }), { key: 'api', jobs: [], noSetup: undefined, cfg, now: NOW }), { kind: 'refuse', message: 'Job L2-x is not split into local tickets.' });
  assert.deepEqual(ticketJob('nope'), { kind: 'refuse', message: 'Job L1-big has no ticket "nope". Its tickets: api, ui, docs.' });
});

test('decideTicketJob: a ticket that has a job says so, with a note on a rejected one, before the job\'s hint (#588)', () => {
  const running = child('L2-api', 'api', 'build');
  assert.deepEqual(ticketJob('api', [running]), { kind: 'say-hinted', lead: 'Job already exists for ticket "api": L2-api (stage build).\n', child: running });
  const rejected = child('L2-api', 'api', 'rejected');
  assert.deepEqual(ticketJob('api', [rejected]), { kind: 'say-hinted', lead: 'Job already exists for ticket "api": L2-api (stage rejected). A rejected ticket is not retried; start a new job with create --title if it is still wanted.\n', child: rejected });
});

test('decideTicketJob refuses a ticket that waits on another, or was dropped with one (#588)', () => {
  assert.deepEqual(ticketJob('ui'), { kind: 'refuse', message: 'Ticket "ui" cannot start yet: it waits on api (not started).' });
  assert.deepEqual(ticketJob('ui', [child('L2-api', 'api', 'build')]), { kind: 'refuse', message: 'Ticket "ui" cannot start yet: it waits on api (L2-api, build).' });
  assert.deepEqual(ticketJob('docs', [child('L2-api', 'api', 'rejected')]), { kind: 'refuse', message: 'Ticket "docs" will not start: it depends on "ui", which was dropped.' });
  assert.deepEqual(ticketJob('ui', [child('L2-api', 'api', 'rejected')]), { kind: 'refuse', message: 'Ticket "ui" will not start: it depends on "api", which was rejected.' });
});

test('decideTicketJob: a ready ticket without a rating runs intake, with its parent and dependencies recorded (#588)', () => {
  assert.deepEqual(ticketJob('api', [], { noSetup: true }), {
    kind: 'start', say: null,
    then: { kind: 'start', start: { issue: null, url: null, title: 'Build the api', setup: false, planned: null, issueText: '# Build the api\n\nThe api body.\n\n---\nPart of job L1-big (Big), ticket "api".', extra: { parent: 'L1-big', ticket: 'api', dependsOn: [] } } },
  });
});

test('decideTicketJob: a rated ticket is planned now, and an unusable rating says why it runs intake (#588)', () => {
  const merged = child('L2-api', 'api', 'merged');
  const d = ticketJob('ui', [merged]);
  assert.equal(d.kind, 'start');
  if (d.kind !== 'start') return;
  assert.equal(d.say, null);
  const start = startOf(d.then);
  assert.deepEqual(start.extra, { parent: 'L1-big', ticket: 'ui', dependsOn: ['L2-api'] });
  assert.equal(start.planned?.note, 'intake skipped: ticket "ui" was pre-scoped by job L1-big');
  assert.equal(start.planned?.stage, 'spec');
  assert.match(String(start.planned?.intakeText), /This job is ticket "ui" of job L1-big \(Big\)\./);
  const badParent = listed('L1-big', { ...PARENT, tickets: [{ key: 'api', title: 'Build the api', body: 'b', dependsOn: [], classification: { ...RATING, pain: 'none' } }] });
  const bad = decideTicketJob(badParent, { key: 'api', jobs: [], noSetup: undefined, cfg, now: NOW });
  assert.equal(bad.kind, 'start');
  if (bad.kind === 'start') {
    assert.match(String(bad.say), /^Ticket "api" starts at intake: /);
    assert.equal(startOf(bad.then).planned, null);
  }
});

test('decideJobStart: the instance cap stops a start; a ticket claims and may ask origin, a local job counts ids (#588)', () => {
  const base = { title: 'Add a thing', planned: null, jobs: [], codeHostEnabled: true, cfg, now: NOW };
  assert.deepEqual(pure(base, (b) => decideJobStart({ ...b, issue: 7 })), { kind: 'start', freeze: null, claim: 7, id: { kind: 'issue', base: '7-add-a-thing' }, asksOrigin: true });
  assert.deepEqual(decideJobStart({ ...base, issue: 7, codeHostEnabled: false }), { kind: 'start', freeze: null, claim: 7, id: { kind: 'issue', base: '7-add-a-thing' }, asksOrigin: false });
  assert.deepEqual(decideJobStart({ ...base, issue: null }), { kind: 'start', freeze: null, claim: null, id: { kind: 'local', slug: 'add-a-thing' }, asksOrigin: false });
  const fields = startOf(decideCreateTicket(7, ticketInput({ jobs: [splitParent(RATING)] })).then).planned;
  assert.ok(fields);
  const planned = decideJobStart({ ...base, issue: null, planned: fields });
  assert.equal(planned.kind === 'start' && planned.freeze, fields.fields);
  const capped = { ...cfg, budget: { ...cfg.budget, instance: { ...cfg.budget.instance, day: 1 } } };
  const spent = [{ id: 'x', stage: 'build', usage: [{ source: 'transcript', model: 'claude-opus-5-5', input: 0, output: 1e6, stage: 'build', recordedAt: AT }] }];
  const stop = decideJobStart({ ...base, issue: 7, jobs: spent, cfg: capped });
  assert.equal(stop.kind, 'refuse', JSON.stringify(stop));
  assert.match(stop.kind === 'refuse' ? stop.message : '', /^The day budget of this checkout is spent: /);
  assert.equal(rerunJobId('7-a', 2), '7-a-r2');
});

test('decideJobDirClaim and decideWorktreeAdded: what a failed directory or worktree releases (#588)', () => {
  assert.deepEqual(decideJobDirClaim({ id: '7-a', error: null, holdsClaim: true }), { kind: 'claimed' });
  assert.deepEqual(decideJobDirClaim({ id: '7-a', error: 'EEXIST', holdsClaim: true }), { kind: 'refuse', removeDir: false, release: true, message: 'Job 7-a is being created by another command. Run queue again.' });
  assert.deepEqual(decideJobDirClaim({ id: '7-a', error: 'EACCES', holdsClaim: false }), { kind: 'refuse', removeDir: false, release: false, message: 'Could not claim the job directory for 7-a: EACCES' });
  assert.deepEqual(decideWorktreeAdded({ ok: true, err: '', holdsClaim: true }), { kind: 'made' });
  assert.deepEqual(decideWorktreeAdded({ ok: false, err: 'fatal: x', holdsClaim: true }), { kind: 'refuse', removeDir: true, release: true, message: 'Could not create worktree: fatal: x' });
  assert.deepEqual(decideWorktreeAdded({ ok: false, err: 'fatal: x', holdsClaim: false }), { kind: 'refuse', removeDir: true, release: false, message: 'Could not create worktree: fatal: x' });
});

test('decideStartBase and decideStartWorktree: a job with origin fetches, verifies and merges into origin/<base> (#588)', () => {
  assert.deepEqual(decideStartBase({ remote: true, base: 'main' }), { kind: 'remote', fetch: ['fetch', 'origin', 'main'], verify: ['rev-parse', '--verify', '--quiet', 'origin/main'] });
  assert.deepEqual(decideStartBase({ remote: false, base: 'main' }), { kind: 'local' });
  assert.deepEqual(decideStartWorktree({ id: '7-a', base: 'main', verified: true, worktree: '/w/7-a' }), { branch: 'factory/7-a', baseRef: 'origin/main', add: ['worktree', 'add', '-b', 'factory/7-a', '/w/7-a', 'origin/main'] });
  assert.deepEqual(decideStartWorktree({ id: '7-a', base: 'main', verified: false, worktree: '/w/7-a' }).baseRef, 'main');
});

const newJobInput = (more: Partial<NewJobInput> = {}): NewJobInput => ({
  id: '7-a', issue: 7, url: 'https://x/7', title: 'A', issueText: '# A\n\nFactory-Source: k1\n', setup: true, planned: null, extra: {}, wait: null,
  branch: 'factory/7-a', base: 'main', baseRef: 'origin/main', worktree: '/w/7-a', claim: null, worker: {}, labels: { running: 'factory:running', human: 'factory:needs-human' },
  pickNote: null, cfg, now: NOW, ...more,
});

test('decideNewJob: a job in intake, its fields in job.json order, its files, labels, comment and report (#588)', () => {
  const d = pure(newJobInput(), decideNewJob);
  assert.deepEqual(Object.keys(d.job), ['id', 'issue', 'url', 'title', 'source', 'sourceKey', 'branch', 'base', 'baseRef', 'worktree', 'stage', 'prevStage', 'waitingFor', 'round', 'baseRounds', 'specRound', 'risk', 'pain', 'surfaces', 'reviewers', 'type', 'plan', 'mistakes', 'learn', 'verdicts', 'gateFailures', 'gateSignatures', 'specSignatures', 'settledSpecRounds', 'specCheckRounds', 'reviewSignatures', 'sloppyWork', 'usage', 'pr', 'attribution', 'createdAt', 'updatedAt', 'history']);
  assert.equal(d.job.stage, 'intake');
  assert.equal(d.job.source, 'issue');
  assert.equal(d.job.sourceKey, 'k1');
  assert.equal(d.job.prevStage, null);
  assert.deepEqual(d.job.history, [{ stage: 'intake', at: AT }]);
  assert.equal(d.job.createdAt, AT);
  assert.deepEqual(d.files, [{ name: 'issue.md', content: '# A\n\nFactory-Source: k1\n' }]);
  assert.deepEqual(d.setup, { kind: 'detect' });
  assert.deepEqual(d.labels, ['factory:running']);
  assert.equal(d.comment, 'picked up. Starting intake. To answer the factory while it waits on you, comment here starting with `/factory`: `/factory approve`, `/factory reject <why>`, or `/factory <your answer or feedback>`.');
  assert.deepEqual(d.report, { lead: 'Created job 7-a on branch factory/7-a.', tail: '' });
});

test('decideNewJob: a url that is not text leaves no key; a local job; setup off or configured; a picked base\'s note (#588)', () => {
  const local = decideNewJob(newJobInput({ issue: null, url: 5, setup: false, pickNote: 'Base main.' }));
  assert.equal(local.job.url, undefined);
  assert.equal(local.job.source, 'local');
  assert.deepEqual(local.setup, { kind: 'none' });
  assert.deepEqual(local.report.tail, '\nBase main.');
  assert.equal(decideNewJob(newJobInput({ url: null })).job.url, null);
  assert.deepEqual(decideNewJob(newJobInput({ cfg: { ...cfg, setup: ['npm ci'] } })).setup, { kind: 'run', commands: ['npm ci'] });
  assert.deepEqual(decideNewJob(newJobInput({ cfg: { ...cfg, setup: [] } })).setup, { kind: 'run', commands: [] });
});

test('decideNewJob: a pick waiting for a person, a planned ticket, the extra fields, the worker and the claim (#588)', () => {
  const wait = decideNewJob(newJobInput({ wait: { waitingFor: 'pick', reason: 'Picked by run p1.' }, extra: { pick: { plan: 'p1' } }, worker: { by: 'w1' }, claim: { instance: 'i', nonce: 'n' } }));
  assert.equal(wait.job.stage, 'needs-human');
  assert.equal(wait.job.prevStage, 'intake');
  assert.equal(wait.job.waitingFor, 'pick');
  assert.equal(wait.job.blockedReason, 'Picked by run p1.');
  const keys = Object.keys(wait.job);
  assert.equal(keys[keys.indexOf('waitingFor') + 1], 'blockedReason');
  assert.deepEqual(keys.slice(-3), ['history', 'pick', 'claim']);
  assert.deepEqual(wait.job.history, [{ stage: 'needs-human', at: AT, note: 'Picked by run p1.', by: 'w1' }]);
  assert.deepEqual(wait.labels, ['factory:running', 'factory:needs-human']);
  assert.match(wait.comment, /^picked up\. Waiting for a person before intake\. /);
  const planned = startOf(decideCreateTicket(7, ticketInput({ jobs: [splitParent(RATING)] })).then).planned;
  assert.ok(planned);
  const p = decideNewJob(newJobInput({ planned }));
  assert.equal(p.job.stage, 'spec');
  assert.deepEqual(p.job.history, [{ stage: 'spec', at: AT, note: planned.note }]);
  assert.equal(p.job.classifiedBy, 'decompose');
  assert.equal(p.job.type, 'feature');
  assert.deepEqual(p.files.map((f) => f.name), ['issue.md', 'intake.md']);
  assert.match(p.comment, /Starting spec\./);
});

test('decideSetupFailed names each failed command with its output, and nothing when all passed (#588)', () => {
  assert.equal(decideSetupFailed([]), null);
  assert.equal(decideSetupFailed([{ cmd: 'npm ci', code: 0, outTail: 'ok' }]), null);
  assert.deepEqual(decideSetupFailed([{ cmd: 'a', code: 1, outTail: 'x' }, { cmd: 'b', code: 0, outTail: '' }, { cmd: 'c', code: 2, outTail: 'y' }]), {
    name: 'setup-failed.md', content: '## `a` exited 1\n\n```\nx\n```\n\n## `c` exited 2\n\n```\ny\n```',
  });
});
