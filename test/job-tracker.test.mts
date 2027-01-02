// End-to-end tests of the job program: trackers and code hosts: team claims, the fake tracker, Jira, GitLab and Azure DevOps, in factory/cli/job/claims.mts and queue.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dig } from '../factory/lib/core/values.mts';
import {
  CRITERIA,
  FT1,
  TICKET_BODY,
  tk,
} from './job-fixtures.mts';
import {
  changeTicket,
  createFrom7,
  createJob,
  fakeRepo,
  fakeState,
  fakeTicket,
  jobText,
  list,
  makeHost,
  makeRepo,
  mergeJob,
  passAllReviews,
  present,
  queueOf,
  specDone,
  str,
} from './job-harness.mts';
import type { Rec, Repo, RepoConfig } from './job-harness.mts';

/** Is a ticket comment one the factory posted, other than a stage's trace entry (#726)? */
const notTrace = (c: { body: string }) => !c.body.includes('): **Trace: ');

test('team: two instances on one tracker never build the same ticket, a finished job releases it, and assignedOnly offers only your tickets (#135)', () => {
  const team = { tracker: { type: 'fake' }, team: { claim: true } };
  const a = makeRepo(team);
  const b = makeRepo(team);
  // Both checkouts read one tracker: copy its state across after each command, as a shared tracker would be.
  const share = (from: Repo, to: Repo) => fakeState(to, fakeState(from));
  try {
    a.env.FACTORY_INSTANCE = 'alice-laptop';
    b.env.FACTORY_INSTANCE = 'bob-desk';
    fakeState(a, { ...FT1, tickets: FT1.tickets.map((x) => ({ ...x, comments: [] })) });
    const id = createFrom7(a);
    assert.deepEqual(present(a.state(id).claim).instance, 'alice-laptop');
    const claim = present(fakeTicket(a, 7).comments.at(-2)).body;
    assert.match(claim, /^\*\*Factory\*\* instance `alice-laptop` takes this ticket\.\n\nFactory-Claim: alice-laptop [0-9a-f]{12}$/);
    share(a, b);
    const refused = b.job('create', '7', '--no-setup');
    assert.equal(refused.code, 1);
    assert.match(refused.out, /Ticket #7 is claimed by the factory instance alice-laptop since \S+\. Run queue again\./);
    assert.ok(!existsSync(join(b.root, 'factory', 'jobs')) || readdirSync(join(b.root, 'factory', 'jobs')).length === 0, 'the refused create writes no job');
    // A bad instance name stops the create before it touches the ticket.
    b.env.FACTORY_INSTANCE = 'bob desk';
    assert.match(b.job('create', '7', '--no-setup').out, /FACTORY_INSTANCE must be 1 to 64 letters, digits/);
    b.env.FACTORY_INSTANCE = 'bob-desk';

    assert.equal(a.job('reject', id, '--reason', 'not now').code, 0);
    assert.match(fakeTicket(a, 7).comments.map((c) => c.body).join('\n'), /Factory-Release: alice-laptop [0-9a-f]{12}/);
    share(a, b);
    const taken = createJob(b, '7', '--no-setup').id;
    assert.equal(present(b.state(taken).claim).instance, 'bob-desk', 'a released ticket can be claimed by another instance');

    // Without FACTORY_INSTANCE an instance names itself once and keeps the name.
    delete a.env.FACTORY_INSTANCE;
    fakeState(a, { ...FT1, me: 'alice', tickets: FT1.tickets.map((x) => ({ ...x, comments: [], ...(x.id === 8 ? { body: '', assignee: 'alice' } : {}) })) });
    writeFileSync(join(a.root, 'factory', 'factory.config.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(a.root, 'factory', 'factory.config.json'), 'utf8')), team: { claim: true, assignedOnly: true } }));
    assert.deepEqual(queueOf(a).pendingIssues, [{ number: 8, title: 'Add b' }], 'only the ticket assigned to this person is offered');
    const own = createJob(a, '8', '--no-setup').id;
    const named = readFileSync(join(a.root, '.factory', 'instance'), 'utf8').trim();
    assert.match(named, /^factory-[0-9a-f]{8}$/);
    assert.equal(present(a.state(own).claim).instance, named);
  } finally { a.cleanup(); b.cleanup(); }
});

test('job.mjs stops before any command when the config names an unknown tracker or code host (#129 AC12)', () => {
  for (const [config, line] of [
    [{ tracker: { type: 'linear' } }, 'ERROR: tracker.type must be one of: github, fake, jira, gitlab, azure (it is "linear").'],
    [{ codeHost: { type: 'bitbucket' } }, 'ERROR: codeHost.type must be one of: github, gitlab, azure (it is "bitbucket").'],
  ] satisfies [RepoConfig, string][]) {
    const r = makeRepo(config);
    try {
      const listed = r.job('list');
      assert.deepEqual([listed.code, listed.out.trim()], [1, line]);
      const jobs = join(r.root, 'factory', 'jobs');
      assert.ok(!existsSync(jobs) || readdirSync(jobs).length === 0, 'no job file is written');
    } finally { r.cleanup(); }
  }
});

test('fake tracker: queue lists ready, blocked and claimed tickets, and create claims one (#129 AC20)', () => {
  const r = fakeRepo();
  try {
    const q = queueOf(r);
    assert.deepEqual(q.pendingIssues, [{ number: 7, title: 'Add a' }]);
    assert.deepEqual(q.blockedByDependencies, [{ number: 8, title: 'Add b', waitingOn: [7] }]);
    assert.deepEqual(q.claimedElsewhere, [{ number: 9, title: 'Add c' }]);
    assert.deepEqual(q.startNow, ['node factory/bin/job.mjs create 7']);
    assert.equal(q.warning, undefined);
    assert.deepEqual(fakeState(r).calls, [{ method: 'readyTickets', args: [] }, { method: 'openTicketIds', args: [] }]);

    const id = createFrom7(r);
    const s = r.state(id);
    assert.deepEqual([s.issue, s.url, s.title], [7, null, 'Add a']);
    assert.ok(jobText(r, id, 'issue.md').startsWith('# Add a\n\n(no description)'));
    const added = fakeState(r).calls.slice(2);
    assert.deepEqual(added.slice(0, 2), [{ method: 'ticket', args: [7] }, { method: 'addLabel', args: [7, 'factory:running'] }]);
    assert.equal(added.length, 3);
    assert.deepEqual([present(added[2]).method, present(added[2]).args[0]], ['comment', 7]);
    assert.ok(str(present(added[2]).args[1]).startsWith('**Factory** (job `7-add-a`): picked up. Starting intake.'), str(present(added[2]).args[1]));
    assert.deepEqual(fakeTicket(r, 7).labels, ['factory', 'factory:running']);

    const before = fakeState(r).calls.length;
    const again = queueOf(r);
    assert.deepEqual(again.pendingIssues, []);
    assert.deepEqual(again.blockedByDependencies, [{ number: 8, title: 'Add b', waitingOn: [7] }]);
    assert.deepEqual(again.claimedElsewhere, [{ number: 9, title: 'Add c' }]);
    assert.ok(!fakeState(r).calls.slice(before).some((c) => c.method === 'ticketStatus'));
  } finally { r.cleanup(); }
});

test('fake tracker: a trusted ticket comment answers a waiting job, an untrusted one does not (#129 AC21)', () => {
  const r = fakeRepo();
  try {
    const id = createFrom7(r);
    assert.equal(r.job('block', id, '--reason', 'Need a decision').code, 0);
    assert.ok(fakeTicket(r, 7).labels.includes('factory:needs-human'));
    assert.ok(present(fakeTicket(r, 7).comments.filter(notTrace).at(-1)).body.startsWith('**Factory** (job `7-add-a`): needs a human. Need a decision'));

    const say = (cid: string, author: string, role: string) => changeTicket(r, 7, (t) => t.comments.push({ id: cid, body: '/factory reject not wanted', createdAt: new Date().toISOString(), author, role }));
    say('u1', 'mallory', 'NONE');
    assert.equal(queueOf(r).fromTracker, undefined);
    assert.equal(r.state(id).stage, 'needs-human');

    say('t1', 'ann', 'OWNER');
    assert.deepEqual(queueOf(r).fromTracker, [{ job: id, by: 'ann', action: 'reject', ok: true, result: 'Rejected.' }]);
    assert.deepEqual([r.state(id).stage, r.state(id).trackerSeen], ['rejected', 't1']);
    const seven = fakeTicket(r, 7);
    assert.deepEqual([seven.labels, seven.open], [[], true]);
    assert.ok(present(seven.comments.filter(notTrace).at(-1)).body.startsWith('**Factory** (job `7-add-a`): rejected. not wanted'), present(seven.comments.filter(notTrace).at(-1)).body);

    changeTicket(r, 7, (t) => { t.labels = ['factory', 'factory:running']; });
    const before = fakeState(r).calls.length;
    const claimed = queueOf(r);
    assert.deepEqual(fakeState(r).calls.slice(before).filter((c) => c.method === 'ticketStatus'), [{ method: 'ticketStatus', args: [7] }]);
    assert.deepEqual(claimed.claimedElsewhere, [{ number: 7, title: 'Add a' }, { number: 9, title: 'Add c' }]);
    assert.deepEqual(claimed.pendingIssues, []);

    changeTicket(r, 7, (t) => { t.labels = ['factory']; });
    assert.deepEqual(queueOf(r).pendingIssues, [{ number: 7, title: 'Add a' }]);
  } finally { r.cleanup(); }
});

test('fake tracker: an intake reject removes the labels and says why (#129 AC22)', () => {
  const r = fakeRepo();
  try {
    const id = createFrom7(r);
    r.jobFile(id, 'intake.md', '# Intake\n');
    const before = fakeState(r).calls.length;
    assert.equal(r.job('intake', id, '--decision', 'reject', '--reason', 'out of scope').code, 0);
    // The calls in order, with the rejection's trace entry (#726), which comes last, left out.
    const added = fakeState(r).calls.slice(before).filter((c) => !(c.method === 'comment' && str(c.args[1]).includes('): **Trace: ')));
    assert.deepEqual(added.map((c) => [c.method, c.args[0], c.method === 'comment' ? '' : c.args[1]]), [
      ['removeLabel', 7, 'factory:running'],
      ['removeLabel', 7, 'factory:needs-human'],
      ['comment', 7, ''],
      ['removeLabel', 7, 'factory'],
    ]);
    assert.ok(str(present(added[2]).args[1]).startsWith('**Factory** (job `7-add-a`): rejected at intake. out of scope'), str(present(added[2]).args[1]));
    assert.deepEqual(fakeTicket(r, 7).labels, []);
  } finally { r.cleanup(); }
});

test('fake tracker: a split files its children on the tracker in dependency order (#129 AC23)', () => {
  const r = fakeRepo();
  try {
    const id = createFrom7(r);
    r.jobFile(id, 'tickets.json', JSON.stringify([tk('api', 'Billing API'), tk('ui', 'Billing page', ['api'])]));
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const state = fakeState(r);
    const [api, ui] = [101, 102].map((n) => present(state.tickets.find((t) => t.id === n), `ticket ${n}`));
    assert.ok(api && ui);
    assert.deepEqual([api.title, api.labels, api.body], ['Billing API', ['factory'], `${TICKET_BODY}\n\n---\nPart of #7.`]);
    assert.equal(ui.title, 'Billing page');
    assert.ok(ui.body.endsWith('Part of #7.\nDepends on #101'), ui.body);
    assert.equal(state.next, 102);
    assert.deepEqual([r.state(id).children, r.state(id).stage], [{ api: 101, ui: 102 }, 'split']);
    assert.deepEqual(fakeTicket(r, 7).labels, []);
    assert.ok(present(fakeTicket(r, 7).comments.filter(notTrace).at(-1)).body.startsWith('**Factory** (job `7-add-a`): too big for one job, so it was split into #101, #102.'));
  } finally { r.cleanup(); }
});

// A Jira-style fake tracker: keys instead of numbers, and one numeric ticket beside them (#373).
const FT_KEYS = {
  next: 100,
  keyPrefix: 'PROJ',
  tickets: [
    { id: 'PROJ-10', title: 'Add d', body: 'Depends on PROJ-7 and #3', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 'PROJ-7', title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 'PROJ-9', title: 'Add c', body: '', url: null, open: true, labels: ['factory'], comments: [] },
    { id: 3, title: 'Old style', body: '', url: null, open: true, labels: ['factory'], comments: [] },
  ],
  calls: [],
};

test('fake tracker: a ticket with a key runs through the lifecycle as a numbered one does (#373)', () => {
  const r = makeRepo({ tracker: { type: 'fake' } });
  try {
    fakeState(r, FT_KEYS);
    const q = queueOf(r);
    // Numbers first, then keys by project and number; PROJ-10 waits on PROJ-7 and #3, both open.
    assert.deepEqual(q.pendingIssues, [{ number: 3, title: 'Old style' }, { number: 'PROJ-7', title: 'Add a' }, { number: 'PROJ-9', title: 'Add c' }]);
    assert.deepEqual(q.blockedByDependencies, [{ number: 'PROJ-10', title: 'Add d', waitingOn: ['PROJ-7', 3] }]);
    assert.ok(q.startNow.includes('node factory/bin/job.mjs create PROJ-7'), JSON.stringify(q.startNow));

    for (const bad of ['proj-7', '0', 'PROJ-', '#PROJ-7', 'PROJ-07']) {
      const refused = r.job('create', bad, '--no-setup');
      assert.equal(refused.code, 1, bad);
      assert.match(refused.out, /Usage: create/, bad);
    }
    const created = r.job('create', 'PROJ-7', '--no-setup');
    assert.equal(created.code, 0, created.out);
    const id = 'PROJ-7-add-a';
    assert.deepEqual([r.state(id).issue, r.state(id).title], ['PROJ-7', 'Add a']);
    assert.equal(JSON.parse(readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8')).issue, 'PROJ-7');
    assert.match(r.job('create', 'PROJ-7', '--no-setup').out, /Job already exists for issue PROJ-7\./);
    const status = r.job('status', 'PROJ-7');
    assert.ok(status.code === 0 && status.out.includes(id), 'a key finds its job as an issue number does');
    assert.deepEqual(present(fakeState(r).tickets.find((t) => t.id === 'PROJ-7')).labels, ['factory', 'factory:running']);

    // A split files keyed children and names them by key.
    r.jobFile(id, 'tickets.json', JSON.stringify([tk('api', 'Billing API'), tk('ui', 'Billing page', ['api'])]));
    assert.equal(r.job('intake', id, '--decision', 'split', '--reason', 'pieces').code, 0);
    const split = r.job('split', id);
    assert.equal(split.code, 0, split.out);
    const state = fakeState(r);
    const ui = present(state.tickets.find((t) => t.id === 'PROJ-102'), 'ticket PROJ-102');
    assert.ok(ui.body.endsWith('Part of PROJ-7.\nDepends on PROJ-101'), ui.body);
    assert.deepEqual(state.tickets.filter((t) => t.parent !== undefined).map((t) => [t.id, t.parent]), [['PROJ-101', 'PROJ-7'], ['PROJ-102', 'PROJ-7']], 'each child is filed under its parent');
    assert.deepEqual(r.state(id).children, { api: 'PROJ-101', ui: 'PROJ-102' });
    assert.ok(present(present(state.tickets.find((t) => t.id === 'PROJ-7')).comments.filter(notTrace).at(-1)).body.includes('split into PROJ-101, PROJ-102.'));

    // A numbered ticket still stores a number.
    const old = r.job('create', '#3', '--no-setup');
    assert.equal(old.code, 0, old.out);
    assert.equal(r.state('3-old-style').issue, 3);
  } finally { r.cleanup(); }
});

// A Jira stand-in for job tests (FACTORY_JIRA): comments come from STUB_COMMENTS, every search finds nothing, and any
// other request gets an empty object. It logs each request to STUB_LOG.
const JIRA_JOB_STUB = `const fs = require('fs');
const req = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(req) + '\\n');
const comments = JSON.parse(fs.readFileSync(process.env.STUB_COMMENTS, 'utf8'));
const body = req.url.includes('/comment?') ? { comments, total: comments.length } : req.url.includes('/search/') ? { issues: [] } : {};
process.stdout.write(JSON.stringify({ status: 200, body }));
`;

test('jira: queue acts on a ticket comment only from a listed account (#375)', () => {
  const r = makeRepo({ tracker: { type: 'fake' } });
  try {
    fakeState(r, { next: 100, keyPrefix: 'PROJ', tickets: [{ id: 'PROJ-7', title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] });
    assert.equal(r.job('create', 'PROJ-7', '--no-setup').code, 0);
    const id = 'PROJ-7-add-a';
    assert.equal(r.job('block', id, '--reason', 'Need a decision').code, 0);
    // The same job, now on Jira: only the config and the environment change.
    const cfgFile = join(r.root, 'factory', 'factory.config.json');
    const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
    const onJira = (trusted: string[] | null) => writeFileSync(cfgFile, JSON.stringify({ ...cfg, tracker: { type: 'jira', jira: { baseUrl: 'https://example.atlassian.net', project: 'PROJ', ...(trusted ? { trusted } : {}) } } }));
    const dir = join(r.root, '.factory');
    writeFileSync(join(dir, 'jira-stub.cjs'), JIRA_JOB_STUB);
    Object.assign(r.env, { FACTORY_JIRA: join(dir, 'jira-stub.cjs'), STUB_LOG: join(dir, 'jira-log.jsonl'), STUB_COMMENTS: join(dir, 'jira-comments.json'), FACTORY_JIRA_EMAIL: 'bot', FACTORY_JIRA_TOKEN: 'secret' });
    const later = new Date(Date.now() + 60_000).toISOString().replace('Z', '+0000');
    const say = (id2: string, accountId: string) => writeFileSync(str(r.env.STUB_COMMENTS), JSON.stringify([{ id: id2, author: { accountId, emailAddress: 'x@example.com' }, created: later, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '/factory reject not wanted' }] }] } }]));

    say('201', 'acc-mallory');
    onJira(['acc-ann']);
    assert.equal(queueOf(r).fromTracker, undefined, 'an unlisted account is ignored');
    onJira(null);
    say('202', 'acc-ann');
    assert.equal(queueOf(r).fromTracker, undefined, 'with no list, nobody is trusted');
    assert.equal(r.state(id).stage, 'needs-human');
    assert.ok(readFileSync(str(r.env.STUB_LOG), 'utf8').includes('/rest/api/3/issue/PROJ-7/comment?'), 'the comments were read');

    onJira(['acc-ann']);
    const [acted] = list(queueOf(r).fromTracker);
    assert.deepEqual([dig(acted, 'job'), dig(acted, 'by'), dig(acted, 'action')], [id, 'acc-ann', 'reject']);
    assert.equal(r.state(id).trackerSeen, '202');
    assert.ok(!JSON.stringify(r.state(id)).includes('x@example.com'), 'no email reaches job state');
  } finally { r.cleanup(); }
});

test('fake tracker: the pull request is linked to the ticket, and the merge closes it; a failing resolve leaves the job merged (#378)', () => {
  for (const failing of [false, true]) {
    const r = makeRepo({ tracker: { type: 'fake' } });
    const h = makeHost(r);
    try {
      fakeState(r, { next: 100, keyPrefix: 'PROJ', tickets: [{ id: 'PROJ-7', title: 'Add a', body: '', url: null, open: true, labels: ['factory'], comments: [] }], calls: [] });
      const { id } = createJob(r, 'PROJ-7', '--no-setup');
      const url = 'https://example.invalid/o/r/pull/7';
      if (!failing) {
        mergeJob(r, id, 'a.txt');
      } else {
        // The ticket disappears from the tracker before the merge, so resolve fails.
        r.jobFile(id, 'intake.md', '# Intake\n');
        assert.equal(r.job('intake', id, '--decision', 'accept', '--type', 'chore', '--risk', 'low', '--surfaces', 'logic', '--reason', 'fine').code, 0);
        r.jobFile(id, 'spec.md', `# Spec\n${CRITERIA}`);
        specDone(r, id);
        r.commit(id, 'a.txt', 'a.txt\n');
        assert.match(r.job('gate', id).out, /Gate PASSED/);
        passAllReviews(r, id);
        const s = fakeState(r);
        fakeState(r, { ...s, tickets: [] });
        const merged = r.job('approve', id, '--decision', 'merge', '--reason', 'ok');
        assert.match(merged.out, /Merged/);
        assert.match(merged.out, /Could not mark the ticket done on ticket PROJ-7: No ticket PROJ-7 in the fake tracker\./);
        assert.equal(r.state(id).stage, 'merged');
        continue;
      }
      assert.equal(r.state(id).stage, 'merged');
      const s = fakeState(r);
      const ticket = present(s.tickets.find((x) => x.id === 'PROJ-7'), 'ticket PROJ-7');
      assert.deepEqual([ticket.open, ticket.pulls], [false, [url]]);
      const linked = s.calls.filter((c) => c.method === 'linkPull');
      assert.deepEqual(linked, [{ method: 'linkPull', args: ['PROJ-7', { url, number: 7, title: 'Add a (PROJ-7)' }] }]);
      assert.deepEqual(s.calls.filter((c) => c.method === 'resolve'), [{ method: 'resolve', args: ['PROJ-7', { url }] }]);
      assert.ok(h.log().includes('Refs PROJ-7'), 'the pull request body refers to the key');
      assert.ok(!/Closes #/.test(h.log()), 'and never says Closes');
    } finally { r.cleanup(); }
  }
});

// Jira for a whole job (#379): one issue PROJ-1 whose status, labels, comments and links live in STUB_JIRA_STATE.
const JIRA_FLOW_STUB = `const fs = require('fs');
const file = process.env.STUB_JIRA_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const req = JSON.parse(fs.readFileSync(0, 'utf8'));
const path = new URL(req.url).pathname;
st.log.push(req.method + ' ' + path);
const category = () => ({ statusCategory: { key: st.done ? 'done' : 'indeterminate' } });
let body = {};
if (req.method === 'GET' && path === '/rest/api/3/issue/PROJ-1') body = { key: 'PROJ-1', fields: { summary: 'Add a', description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Please add a.' }] }] }, labels: st.labels, status: category() } };
if (req.method === 'PUT' && path === '/rest/api/3/issue/PROJ-1') for (const op of req.body.update.labels) st.labels = op.add ? [...new Set([...st.labels, op.add])] : st.labels.filter((l) => l !== op.remove);
if (req.method === 'POST' && path.endsWith('/comment')) st.comments.push(req.body.body);
if (req.method === 'POST' && path.endsWith('/remotelink')) st.links[req.body.globalId] = req.body.object;
if (req.method === 'GET' && path.endsWith('/transitions')) body = { transitions: [{ id: '31', name: 'Done', to: { statusCategory: { key: 'done' } } }] };
if (req.method === 'POST' && path.endsWith('/transitions')) st.done = req.body.transition.id === '31';
if (path.endsWith('/search/jql')) body = { issues: [] };
fs.writeFileSync(file, JSON.stringify(st));
process.stdout.write(JSON.stringify({ status: 200, body }));
`;

test('jira: a ready ticket PROJ-1 goes through to merge, linked to its pull request and transitioned to Done (#379)', () => {
  const r = makeRepo({ tracker: { type: 'jira', jira: { baseUrl: 'https://example.atlassian.net', project: 'PROJ' } } });
  const h = makeHost(r);
  try {
    const dir = join(r.root, '.factory');
    mkdirSync(dir, { recursive: true });
    const state = join(dir, 'jira-state.json');
    writeFileSync(join(dir, 'jira-flow.cjs'), JIRA_FLOW_STUB);
    writeFileSync(state, JSON.stringify({ log: [], labels: ['factory'], comments: [], links: {}, done: false }));
    Object.assign(r.env, { FACTORY_JIRA: join(dir, 'jira-flow.cjs'), STUB_JIRA_STATE: state, FACTORY_JIRA_EMAIL: 'bot', FACTORY_JIRA_TOKEN: 'secret' });
    const { id } = createJob(r, 'PROJ-1', '--no-setup');
    assert.equal(id, 'PROJ-1-add-a');
    assert.ok(readFileSync(join(r.root, 'factory', 'jobs', id, 'issue.md'), 'utf8').includes('Please add a.'));
    let s = JSON.parse(readFileSync(state, 'utf8'));
    assert.deepEqual(s.labels, ['factory', 'factory:running'], 'the ticket is claimed with a Jira label');
    mergeJob(r, id, 'a.txt');
    s = JSON.parse(readFileSync(state, 'utf8'));
    assert.equal(r.state(id).stage, 'merged');
    assert.deepEqual(s.links, { 'factory-pull:https://example.invalid/o/r/pull/7': { url: 'https://example.invalid/o/r/pull/7', title: 'Add a (PROJ-1)' } });
    assert.equal(s.done, true, 'the issue is transitioned to Done');
    assert.ok(!s.labels.includes('factory:running'), 'the running label is gone');
    assert.ok(s.comments.length >= 2 && s.comments.every((c: Rec) => c.type === 'doc'), 'the factory commented in ADF');
    assert.ok(h.log().includes('Refs PROJ-1') && !/Closes #/.test(h.log()));
  } finally { r.cleanup(); }
});

// GitLab for a whole job (#131): issue 7 and merge request 3, whose state lives in STUB_GLAB_STATE. The merge request's
// head is the bare origin's factory branch, and a merge succeeds only at that sha.
const GLAB_FLOW_STUB = `const fs = require('fs');
const { execFileSync } = require('child_process');
const file = process.env.STUB_GLAB_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
const input = fs.readFileSync(0, 'utf8');
const body = input ? JSON.parse(input) : {};
const [method, path] = [args[2], args[3]];
st.log.push(method + ' ' + path);
const tip = execFileSync('git', ['for-each-ref', '--format=%(objectname)', 'refs/heads/factory/'], { cwd: process.env.STUB_GLAB_ORIGIN, encoding: 'utf8' }).trim();
let out = {};
if (path === 'projects/:id/issues/7' && method === 'GET') out = { iid: 7, title: 'Add a', description: 'Please add a.', labels: st.labels, state: st.closed ? 'closed' : 'opened', web_url: 'https://gitlab.example/o/r/-/issues/7' };
if (path === 'projects/:id/issues/7' && method === 'PUT') {
  if (body.add_labels) st.labels = [...new Set([...st.labels, body.add_labels])];
  if (body.remove_labels) st.labels = st.labels.filter((l) => l !== body.remove_labels);
  if (body.state_event === 'close') st.closed = true;
}
if (path.endsWith('/notes') && method === 'POST') st.notes.push(body.body);
if (path.endsWith('/notes') || path.endsWith('/members/all') || path === 'projects/:id/issues') out = [];
if (path === 'projects/:id/merge_requests') { st.mr = body; out = { iid: 3, web_url: 'https://gitlab.example/o/r/-/merge_requests/3' }; }
if (path === 'projects/:id/merge_requests/3' && method === 'GET') out = { iid: 3, state: st.merged ? 'merged' : 'opened', sha: tip, has_conflicts: false, detailed_merge_status: 'mergeable', head_pipeline: { id: 1, status: 'success' } };
if (path === 'projects/:id/merge_requests/3/merge') {
  if (body.sha !== tip) { fs.writeFileSync(file, JSON.stringify(st)); process.stderr.write('glab: 409 SHA does not match HEAD'); process.exit(1); }
  st.merged = true;
  st.mergeBody = body;
}
fs.writeFileSync(file, JSON.stringify(st));
process.stdout.write(JSON.stringify(out));
`;

test('gitlab: issue 7 becomes a reviewed merge request through the factory, merged at the reviewed head (#131)', () => {
  const r = makeRepo({ tracker: { type: 'gitlab' }, codeHost: { type: 'gitlab' } });
  const h = makeHost(r);
  try {
    const dir = join(r.root, '.factory');
    mkdirSync(dir, { recursive: true });
    const state = join(dir, 'glab-state.json');
    writeFileSync(join(dir, 'glab-flow.cjs'), GLAB_FLOW_STUB);
    writeFileSync(state, JSON.stringify({ log: [], labels: ['factory'], notes: [], closed: false, merged: false }));
    delete r.env.FACTORY_NO_GLAB;
    Object.assign(r.env, { FACTORY_GLAB: join(dir, 'glab-flow.cjs'), STUB_GLAB_STATE: state, STUB_GLAB_ORIGIN: h.origin });
    const { id } = createJob(r, '7', '--no-setup');
    assert.equal(id, '7-add-a');
    let s = JSON.parse(readFileSync(state, 'utf8'));
    assert.deepEqual(s.labels, ['factory', 'factory:running'], 'the issue is claimed');
    mergeJob(r, id, 'a.txt');
    s = JSON.parse(readFileSync(state, 'utf8'));
    const job = r.state(id);
    assert.deepEqual([job.stage, present(job.pr).number, present(job.pr).url], ['merged', 3, 'https://gitlab.example/o/r/-/merge_requests/3']);
    assert.deepEqual([s.mr.source_branch, s.mr.target_branch, s.mr.title], [job.branch, 'main', 'Add a (#7)']);
    assert.match(s.mr.description, /Closes #7/);
    assert.deepEqual([s.merged, s.mergeBody.sha, s.mergeBody.squash], [true, present(job.lastGate).head, true], 'merged at the reviewed head');
    assert.equal(s.closed, true, 'resolve closes the issue, since the stub does not act on Closes #7');
    assert.ok(!s.labels.includes('factory:running'));
    assert.ok(s.notes.some((n: string) => n.includes('merged')), 'the factory commented on the issue');
    assert.equal(h.log(), '', 'gh was never called');
  } finally { r.cleanup(); }
});

// Azure DevOps for a whole job (#132): work item 7 and pull request 5, whose state lives in STUB_AZ_STATE. The pull
// request's head is the bare origin's factory branch, and completing it succeeds only at that commit.
const AZURE_FLOW_STUB = `const fs = require('fs');
const { execFileSync } = require('child_process');
const file = process.env.STUB_AZ_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const req = JSON.parse(fs.readFileSync(0, 'utf8'));
const path = new URL(req.url).pathname;
st.log.push(req.method + ' ' + path);
const tip = execFileSync('git', ['for-each-ref', '--format=%(objectname)', 'refs/heads/factory/'], { cwd: process.env.STUB_AZ_ORIGIN, encoding: 'utf8' }).trim();
const item = () => ({ id: 7, fields: { 'System.Title': 'Add a', 'System.Description': '<div>Please add a.</div>', 'System.Tags': st.tags.join('; '), 'System.State': st.state, 'System.WorkItemType': 'Task' }, relations: st.relations });
let body = {};
if (path.endsWith('/workitemtypes')) body = { value: [{ name: 'Task', states: [{ name: 'To Do', category: 'Proposed' }, { name: 'Done', category: 'Completed' }] }] };
if (path.endsWith('/workitems/7') && req.method === 'GET') body = item();
if (path.endsWith('/workitems/7') && req.method === 'PATCH') for (const op of req.body) {
  if (op.path === '/fields/System.Tags') st.tags = op.value.split(';').map((x) => x.trim()).filter(Boolean);
  if (op.path === '/fields/System.State') st.state = op.value;
  if (op.path === '/relations/-') st.relations.push(op.value);
}
if (path.endsWith('/comments') && req.method === 'POST') st.comments.push(req.body.text);
if (path.endsWith('/comments') && req.method === 'GET') body = { comments: [] };
if (path.endsWith('/wiql')) body = { workItems: [] };
if (path.endsWith('/pullrequests') && req.method === 'POST') { st.pr = req.body; body = { pullRequestId: 5, repository: { project: { id: 'p-1' } } }; }
if (path.endsWith('/pullrequests/5') && req.method === 'PATCH' && req.body.status === 'completed') {
  if (req.body.lastMergeSourceCommit.commitId !== tip) { fs.writeFileSync(file, JSON.stringify(st)); process.stdout.write(JSON.stringify({ status: 409, body: { message: 'TF401192: the source branch moved' } })); process.exit(0); }
  st.completed = req.body;
}
if (path.endsWith('/pullrequests/5') && req.method === 'GET') body = { pullRequestId: 5, status: st.completed ? 'completed' : 'active', mergeStatus: 'succeeded', lastMergeSourceCommit: { commitId: tip }, repository: { project: { id: 'p-1' } }, reviewers: [] };
if (path.endsWith('/policy/evaluations')) body = { value: [{ status: 'approved', configuration: { isBlocking: true, isEnabled: true, type: { displayName: 'Build' } } }] };
fs.writeFileSync(file, JSON.stringify(st));
process.stdout.write(JSON.stringify({ status: 200, body }));
`;

test('azure: work item 7 becomes a reviewed Azure Repos pull request, completed at the reviewed head (#132)', () => {
  const r = makeRepo({ tracker: { type: 'azure' }, codeHost: { type: 'azure' }, azure: { organization: 'https://dev.azure.com/acme', project: 'Shop', repository: 'shop' } });
  const h = makeHost(r);
  try {
    const dir = join(r.root, '.factory');
    mkdirSync(dir, { recursive: true });
    const state = join(dir, 'az-state.json');
    writeFileSync(join(dir, 'az-flow.cjs'), AZURE_FLOW_STUB);
    writeFileSync(state, JSON.stringify({ log: [], tags: ['factory'], state: 'To Do', relations: [], comments: [], pr: null, completed: null }));
    Object.assign(r.env, { FACTORY_AZURE: join(dir, 'az-flow.cjs'), STUB_AZ_STATE: state, STUB_AZ_ORIGIN: h.origin, FACTORY_AZURE_TOKEN: 'token' });
    const { id } = createJob(r, '7', '--no-setup');
    assert.equal(id, '7-add-a');
    assert.ok(readFileSync(join(r.root, 'factory', 'jobs', id, 'issue.md'), 'utf8').includes('Please add a.'), 'the HTML description is read as text');
    let s = JSON.parse(readFileSync(state, 'utf8'));
    assert.deepEqual(s.tags, ['factory', 'factory:running'], 'the work item is claimed with a tag');
    mergeJob(r, id, 'a.txt');
    s = JSON.parse(readFileSync(state, 'utf8'));
    const job = r.state(id);
    const url = 'https://dev.azure.com/acme/Shop/_git/shop/pullrequest/5';
    assert.deepEqual([job.stage, present(job.pr).number, present(job.pr).url], ['merged', 5, url]);
    assert.deepEqual([s.pr.sourceRefName, s.pr.targetRefName, s.pr.title], [`refs/heads/${job.branch}`, 'refs/heads/main', 'Add a (#7)']);
    assert.deepEqual([s.completed.lastMergeSourceCommit.commitId, s.completed.completionOptions.mergeStrategy], [present(job.lastGate).head, 'squash'], 'completed at the reviewed head');
    assert.deepEqual(s.relations, [{ rel: 'Hyperlink', url, attributes: { comment: 'Pull request' } }], 'the work item links its pull request');
    assert.equal(s.state, 'Done', 'resolve moves the work item to its Completed state');
    assert.ok(!s.tags.includes('factory:running'));
    assert.ok(s.comments.some((c: string) => c.includes('merged')), 'the factory commented in markdown');
    assert.equal(h.log(), '', 'gh was never called');
  } finally { r.cleanup(); }
});
