// The tracker and code host interfaces (#129): HostError and attempt, the choice of implementation, the GitHub adapters
// run in a child process against a Node script standing in for gh (FACTORY_GH), and the fake tracker on a temp file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeTracker } from '../factory/lib/fake-tracker.mjs';
import { HostError, attempt, openCodeHost, openTracker } from '../factory/lib/hosts.mjs';
import { gitlabCodeHost, gitlabTracker } from '../factory/lib/gitlab.mjs';
import { jiraTracker } from '../factory/lib/jira.mjs';
import {
  adfToText,
  decideHostMerge,
  gitlabPullView,
  gitlabRole,
  hostChoice,
  pickIssueType,
  pickTransition,
  trustedComment,
} from '../factory/lib/core.mjs';

const href = (path) => new URL(path, import.meta.url).href;
const TRACKER_METHODS = ['readyTickets', 'openTicketIds', 'openTickets', 'ticket', 'ticketStatus', 'comments', 'comment', 'addLabel', 'removeLabel', 'ensureLabel', 'create', 'edit', 'reopen', 'linkPull', 'resolve', 'findBySource'];
const CODE_HOST_METHODS = ['openPull', 'updatePull', 'pull', 'merge', 'watchChecks', 'closePull'];
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'factory-hosts-'));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

// The stub gh: logs each call's arguments and stdin, then answers from `answers[<first two args>]`, a list used in
// turn (the last answer repeats): `{ out }` is printed, `{ code, stderr }` fails.
function ghStub() {
  const fs = require('fs');
  const file = process.env.STUB_STATE;
  const args = process.argv.slice(2);
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const input = args.includes('--body-file') ? fs.readFileSync(0, 'utf8') : null;
  st.log.push({ args, input });
  const queue = st.answers[args.slice(0, 2).join(' ')] ?? [];
  const a = (queue.length > 1 ? queue.shift() : queue[0]) ?? {};
  fs.writeFileSync(file, JSON.stringify(st));
  if (a.out !== undefined) process.stdout.write(a.out);
  if (a.code) { process.stderr.write(a.stderr ?? 'failed'); process.exit(a.code); }
}

/**
 * Runs `body` (statements ending in a return) in a child node with `tracker` and `host` the GitHub adapters, `attempt`
 * and `openTracker` in scope, and gh played by ghStub. Returns `{ value, log }`; a throw comes back as `{ threw }`.
 */
function inChild(body, { answers = {}, noGh = false } = {}) {
  return withDir((dir) => {
    const stub = join(dir, 'gh.cjs');
    const state = join(dir, 'state.json');
    writeFileSync(stub, `(${ghStub})();\n`);
    writeFileSync(state, JSON.stringify({ log: [], answers }));
    const code = [
      `import { githubCodeHost, githubTracker } from ${JSON.stringify(href('../factory/lib/github.mjs'))};`,
      `import { attempt, openTracker } from ${JSON.stringify(href('../factory/lib/hosts.mjs'))};`,
      "const tracker = githubTracker({ label: 'factory' });",
      'const host = githubCodeHost({});',
      'let value;',
      `try { value = (() => { ${body} })(); } catch (e) { value = { threw: { name: e.name, message: e.message, err: e.err } }; }`,
      'console.log(JSON.stringify(value === undefined ? null : value));',
    ].join('\n');
    const env = { ...process.env, FACTORY_ROOT: dir, FACTORY_GH: stub, STUB_STATE: state };
    delete env.NODE_TEST_CONTEXT;
    if (noGh) env.FACTORY_NO_GH = '1';
    else delete env.FACTORY_NO_GH;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: dir, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return { value: JSON.parse(r.stdout.trim().split(/\r?\n/).pop()), log: JSON.parse(readFileSync(state, 'utf8')).log };
  });
}

test('HostError keeps its message, short text and stderr, and attempt catches only it (#129 AC5)', () => {
  const e = new HostError('m', 'e', 'raw');
  assert.ok(e instanceof Error);
  assert.deepEqual([e.name, e.message, e.err, e.stderr], ['HostError', 'm', 'e', 'raw']);
  const bare = new HostError('only');
  assert.deepEqual([bare.err, bare.stderr], ['only', undefined]);
  assert.deepEqual(attempt(() => 5), { ok: true, value: 5 });
  assert.deepEqual(attempt(() => { throw new HostError('m', 'e'); }), { ok: false, err: 'e' });
  for (const thrown of [new SyntaxError('x'), new Error('plain')]) {
    assert.throws(() => attempt(() => { throw thrown; }), (caught) => caught === thrown);
  }
});

test('openTracker and openCodeHost give the chosen implementation with exactly the interface methods (#129 AC6)', () => {
  const members = (o) => Object.keys(o).sort();
  const github = openTracker({ label: 'factory' });
  assert.deepEqual(members(github), ['enabled', 'name', ...TRACKER_METHODS].sort());
  assert.deepEqual([github.name, github.enabled], ['github', !process.env.FACTORY_NO_GH]);
  const fake = openTracker({ label: 'factory', tracker: { type: 'fake' } });
  assert.deepEqual(members(fake), ['enabled', 'name', ...TRACKER_METHODS].sort());
  assert.deepEqual([fake.name, fake.enabled], ['fake', true]);
  const host = openCodeHost({});
  assert.deepEqual(members(host), ['enabled', 'name', ...CODE_HOST_METHODS].sort());
  assert.deepEqual([host.name, host.enabled], ['github', !process.env.FACTORY_NO_GH]);
  const jira = { tracker: { type: 'linear' } };
  for (const open of [openTracker, openCodeHost]) {
    assert.throws(() => open(jira), (e) => e.constructor === Error && e.message === 'tracker.type must be one of: github, fake, jira, gitlab (it is "linear").');
  }
  assert.throws(() => openCodeHost({ codeHost: { type: 'bitbucket' } }), { message: 'codeHost.type must be one of: github, gitlab (it is "bitbucket").' });
});

test('the GitHub tracker maps gh answers to tickets, and its search reads a list (#129 AC7)', () => {
  const list = (out) => ({ 'issue list': [{ out: JSON.stringify(out) }] });
  const search = "return tracker.findBySource('k1', 'all');";
  assert.deepEqual(inChild(search, { answers: list({}) }).value, { threw: { name: 'Error', message: 'the search did not return a list' } });
  const empty = inChild(search, { answers: list([]) });
  assert.equal(empty.value, null);
  assert.deepEqual(empty.log, [{ args: ['issue', 'list', '--state', 'all', '--search', '"Factory-Source: k1" in:body', '--json', 'number,state', '--limit', '1'], input: null }]);
  assert.deepEqual(inChild(search, { answers: list([{ number: 55, state: 'OPEN' }]) }).value, { id: 55, open: true });

  const ready = inChild('return tracker.readyTickets();', { answers: list([{ number: 3, title: 'T', body: 'B', labels: [{ name: 'factory' }, { name: 'x' }] }]) });
  assert.deepEqual(ready.value, [{ id: 3, title: 'T', body: 'B', labels: ['factory', 'x'] }]);
  assert.deepEqual(ready.log[0].args, ['issue', 'list', '--label', 'factory', '--state', 'open', '--limit', '200', '--json', 'number,title,body,labels']);
  const view = (out) => ({ 'issue view': [{ out: JSON.stringify(out) }] });
  assert.deepEqual(inChild('return tracker.ticketStatus(7);', { answers: view({ state: 'OPEN', labels: [{ name: 'factory' }] }) }).value, { open: true, labels: ['factory'] });
  const comment = { id: 'IC_1', body: '/factory approve', createdAt: '2026-01-01T00:00:00Z', author: { login: 'ann' }, authorAssociation: 'OWNER' };
  assert.deepEqual(inChild('return tracker.comments(7);', { answers: view({ comments: [comment] }) }).value,
    [{ id: 'IC_1', body: '/factory approve', createdAt: '2026-01-01T00:00:00Z', author: 'ann', role: 'OWNER' }]);
  const bad = inChild('return tracker.ticket(7);', { answers: { 'issue view': [{ out: 'not json' }] } }).value;
  assert.equal(bad.threw.name, 'SyntaxError');
  const failed = inChild('return tracker.ticket(7);', { answers: { 'issue view': [{ code: 1, stderr: 'no such issue' }] } }).value;
  assert.deepEqual([failed.threw.name, failed.threw.err], ['HostError', 'no such issue']);
});

test('the GitHub tracker lists every open issue with its labels and url, and a failing gh throws HostError (#385 AC17)', () => {
  const issue = { number: 21, title: 'Epic B', body: 'Big', labels: [{ name: 'priority:P1' }], url: 'https://example.invalid/o/r/issues/21' };
  const r = inChild('return tracker.openTickets();', { answers: { 'issue list': [{ out: JSON.stringify([issue]) }] } });
  assert.deepEqual(r.value, [{ id: 21, title: 'Epic B', body: 'Big', labels: ['priority:P1'], url: 'https://example.invalid/o/r/issues/21' }]);
  assert.deepEqual(r.log, [{ args: ['issue', 'list', '--state', 'open', '--limit', '1000', '--json', 'number,title,body,labels,url'], input: null }]);
  const failed = inChild('return tracker.openTickets();', { answers: { 'issue list': [{ code: 1, stderr: 'boom' }] } }).value;
  assert.deepEqual([failed.threw.name, failed.threw.err], ['HostError', 'boom']);
});

test('the fake tracker lists its open tickets in file order and records the call (#385 AC17)', () => withFake((t, file) => {
  const tickets = t.openTickets();
  assert.deepEqual(tickets, [
    { id: 9, title: 'T9', body: 'b9', labels: ['factory', 'priority:P1'], url: null },
    { id: 7, title: 'T7', body: '', labels: ['factory'], url: null },
  ]);
  tickets[0].labels.push('x');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).tickets[0].labels, ['factory', 'priority:P1']);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).calls, [{ method: 'openTickets', args: [] }]);
}, { tickets: [ticketOf(9, 'b9', true, { labels: ['factory', 'priority:P1'] }), ticketOf(8, '', false), ticketOf(7, '')] }));

test('the GitHub tracker creates a missing label in its colour and adds it again (#129 AC7)', () => {
  const r = inChild("tracker.addLabel(7, 'factory:needs-human'); return null;", { answers: { 'issue edit': [{ code: 1 }, {}] } });
  assert.deepEqual(r.log.map((c) => c.args.join(' ')), [
    'issue edit 7 --add-label factory:needs-human',
    'label create factory:needs-human --color D93F0B',
    'issue edit 7 --add-label factory:needs-human',
  ]);
  const running = inChild("tracker.addLabel(7, 'factory:running'); return null;", { answers: { 'issue edit': [{ code: 1 }, {}] } });
  assert.equal(running.log[1].args.join(' '), 'label create factory:running --color FBCA04');
});

test('with FACTORY_NO_GH set, the GitHub adapters run no gh and answer as gh and ghTry did (#129 AC9)', () => {
  const r = inChild([
    'const throws = [() => tracker.readyTickets(), () => tracker.ticket(7), () => host.openPull({ head: \'h\', base: \'b\', title: \'t\', body: \'x\' })].map((f) => { try { f(); return null; } catch (e) { return [e.name, e.message, e.err]; } });',
    "const ignored = [tracker.comment(7, 'x'), tracker.addLabel(7, 'l'), tracker.removeLabel(7, 'l'), tracker.ensureLabel('l'), host.watchChecks(1, { intervalSeconds: 1, timeoutMs: 5 }), host.closePull(1)];",
    "return { enabled: [tracker.enabled, host.enabled, openTracker({ tracker: { type: 'fake' } }).enabled], throws, attempted: attempt(() => tracker.openTicketIds()), ignored: ignored.map((v) => v === undefined), pull: host.pull(1) };",
  ].join(' '), { noGh: true });
  assert.deepEqual(r.log, []);
  const disabled = ['HostError', 'GitHub is disabled (FACTORY_NO_GH is set)', 'GitHub disabled'];
  assert.deepEqual(r.value, { enabled: [false, false, true], throws: [disabled, disabled, disabled], attempted: { ok: false, err: 'GitHub disabled' }, ignored: [true, true, true, true, true, true], pull: null });
});

test('the GitHub tracker reads a created ticket id only from an all-digit last segment (#129 AC10)', () => {
  const create = (out) => inChild("return tracker.create({ title: 'T', body: 'B', labels: ['a', 'b'] });", { answers: { 'issue create': [{ out }] } });
  const first = create('https://example.invalid/o/r/issues/101');
  assert.deepEqual(first.value, { id: 101, url: 'https://example.invalid/o/r/issues/101' });
  assert.deepEqual(first.log, [{ args: ['issue', 'create', '--title', 'T', '--label', 'a,b', '--body-file', '-'], input: 'B' }]);
  assert.deepEqual(create(`note${LF}https://example.invalid/o/r/issues/102`).value, { id: 102, url: 'https://example.invalid/o/r/issues/102' });
  assert.deepEqual(create('https://example.invalid/o/r/issues/1e3').value, { id: null, url: 'https://example.invalid/o/r/issues/1e3' });
  assert.deepEqual(create('https://example.invalid/o/r/issues/').value, { id: null, url: 'https://example.invalid/o/r/issues/' });
});

// ---------------------------------------------------------------- the fake tracker

const withFake = (fn, state) => withDir((dir) => {
  const file = join(dir, 'sub', 'fake-tracker.json');
  if (state !== undefined) { mkdirSync(join(dir, 'sub')); writeFileSync(file, typeof state === 'string' ? state : JSON.stringify(state)); }
  return fn(fakeTracker({ label: 'factory' }, file), file);
});
const ticketOf = (id, body, open = true, more = {}) => ({ id, title: `T${id}`, body, url: null, open, labels: ['factory'], comments: [], ...more });

test('the fake tracker files, reads, lists and finds its tickets, and records every call (#129 AC17, AC19)', () => withFake((t, file) => {
  const body = `B${LF}Factory-Source: k1`;
  assert.deepEqual(t.create({ title: 'T', body, labels: ['factory'] }), { id: 101, url: null });
  assert.deepEqual(t.ticket(101), { id: 101, title: 'T', body, url: null });
  assert.deepEqual(t.readyTickets(), [{ id: 101, title: 'T', body, labels: ['factory'] }]);
  assert.deepEqual(t.findBySource('k1', 'all'), { id: 101, open: true });
  assert.equal(t.findBySource('k', 'all'), null);
  assert.deepEqual(t.create({ title: 'U', body: '', labels: [] }), { id: 102, url: null });
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.next, 102);
  assert.deepEqual(saved.calls, [
    { method: 'create', args: [{ title: 'T', body, labels: ['factory'] }] },
    { method: 'ticket', args: [101] },
    { method: 'readyTickets', args: [] },
    { method: 'findBySource', args: ['k1', 'all'] },
    { method: 'findBySource', args: ['k', 'all'] },
    { method: 'create', args: [{ title: 'U', body: '', labels: [] }] },
  ]);
  saved.tickets[0].open = false;
  writeFileSync(file, JSON.stringify(saved));
  assert.equal(t.findBySource('k1', 'open'), null);
  assert.deepEqual(t.findBySource('k1', 'all'), { id: 101, open: false });
}));

test('the fake tracker labels, comments, edits and reopens, and fails only on a ticket it must read (#129 AC17)', () => withFake((t, file) => {
  t.addLabel(7, 'a');
  t.addLabel(7, 'a');
  t.addLabel(7, 'b');
  t.removeLabel(7, 'factory');
  assert.deepEqual(t.ticketStatus(7), { open: true, labels: ['a', 'b'] });
  t.comment(7, 'hello');
  const [c] = t.comments(7);
  assert.deepEqual({ ...c, createdAt: typeof c.createdAt }, { id: 'c1', body: 'hello', createdAt: 'string', author: null, role: 'NONE' });
  assert.ok(!Number.isNaN(Date.parse(c.createdAt)));
  t.edit(7, { title: 'New', body: 'nb' });
  assert.deepEqual(t.ticket(7), { id: 7, title: 'New', body: 'nb', url: null });
  t.reopen(8, 'again');
  assert.deepEqual([t.ticketStatus(8).open, t.comments(8).map((x) => [x.id, x.body])], [true, [['c1', 'again']]]);
  assert.deepEqual(t.openTicketIds(), [7, 8]);
  assert.deepEqual(t.readyTickets(), [], 'ticket 7 lost the factory label and ticket 8 never had it');
  t.ensureLabel('triage');
  for (const f of [() => t.ticket(99), () => t.ticketStatus(99), () => t.comments(99), () => t.edit(99, { title: 'x', body: 'y' }), () => t.reopen(99, 'c')]) {
    assert.throws(f, (e) => e instanceof HostError && e.message === 'No ticket 99 in the fake tracker.');
  }
  const before = JSON.parse(readFileSync(file, 'utf8')).tickets;
  assert.equal(t.comment(99, 'x'), undefined);
  assert.equal(t.addLabel(99, 'x'), undefined);
  assert.equal(t.removeLabel(99, 'x'), undefined);
  const after = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(after.tickets, before);
  assert.deepEqual(after.calls.slice(-3).map((x) => x.method), ['comment', 'addLabel', 'removeLabel']);
}, { tickets: [ticketOf(7, ''), { id: 8, title: 'T8', body: '', url: null, open: false }] }));

test('the fake tracker finds a source line exactly, by prefix only for a key ending in a colon, and splits only on line feeds (#129 AC19)', () => {
  const ratchet = [ticketOf(5, `x${LF}Factory-Source: ratchet:lint:src/a.js`), ticketOf(6, `x${LF}Factory-Source: ratchet:lint:src/b.js`)];
  withFake((t) => {
    assert.deepEqual(t.findBySource('ratchet:lint:', 'open'), { id: 5, open: true });
    assert.equal(t.findBySource('ratchet:lint', 'all'), null);
    assert.deepEqual(t.findBySource('ratchet:lint:src/b.js', 'all'), { id: 6, open: true });
  }, { tickets: ratchet });
  withFake((t) => assert.equal(t.findBySource('k1', 'all'), null), { tickets: [ticketOf(5, `B${CR}Factory-Source: k1`)] });
  withFake((t) => assert.deepEqual(t.findBySource('k1', 'all'), { id: 5, open: true }), { tickets: [ticketOf(5, `B${CR}${LF}Factory-Source: k1`)] });
  withFake((t) => assert.equal(t.findBySource('k1', 'all'), null), { tickets: [ticketOf(5, null)] });
  withFake((t) => assert.equal(t.ticket(5).title, 'first'), { tickets: [{ ...ticketOf(5, ''), title: 'first' }, { ...ticketOf(5, ''), title: 'second' }] });
});

test('the fake tracker refuses a file it cannot use, and its ignoring methods leave the file alone (#129 AC18)', () => {
  const message = (file, why) => `The fake tracker's file ${file} cannot be read: ${why}`;
  const shape = 'it is not { next, tickets, calls }';
  withFake((t, file) => {
    assert.throws(() => t.ticket(7), { message: message(file, shape) });
    assert.throws(() => t.readyTickets(), { message: message(file, shape) });
    const bytes = readFileSync(file, 'utf8');
    assert.equal(t.comment(7, 'x'), undefined);
    assert.equal(readFileSync(file, 'utf8'), bytes);
  }, '{ "next": 100, "tickets": [null], "calls": [] }');
  for (const state of [{ tickets: [{ id: 7, labels: 'factory' }] }, { tickets: [{ id: 7, comments: null }] }, [], { calls: {} }]) {
    withFake((t, file) => assert.throws(() => t.ticket(7), (e) => e.constructor === Error && e.message === message(file, shape)), state);
  }
  withFake((t, file) => assert.throws(() => t.create({ title: 'x', body: '', labels: [] }), { message: message(file, shape) }), { next: 'x' });
  withFake((t, file) => assert.throws(() => t.openTicketIds(), (e) => e.message.startsWith(message(file, '')) && e.message.length > message(file, '').length), 'not json');
  withDir((dir) => {
    const t = fakeTracker({ label: 'factory' }, dir);
    assert.throws(() => t.readyTickets(), (e) => e.message.startsWith(message(dir, '')) && e.message.includes('EISDIR'));
    assert.equal(t.ensureLabel('x'), undefined);
  });
  withFake((t) => assert.deepEqual(t.openTicketIds(), []));
});

// ---------------------------------------------------------------- the collector stops on a type it does not know

test('the collector stops at start when the config names an unknown tracker or code host (#129 AC12)', () => {
  const collector = fileURLToPath(new URL('../factory/bin/collect.mjs', import.meta.url));
  for (const [config, line] of [
    [{ tracker: { type: 'linear' } }, 'ERROR: tracker.type must be one of: github, fake, jira, gitlab (it is "linear").'],
    [{ codeHost: { type: 'bitbucket' } }, 'ERROR: codeHost.type must be one of: github, gitlab (it is "bitbucket").'],
  ]) {
    withDir((dir) => {
      mkdirSync(join(dir, 'factory'));
      writeFileSync(join(dir, 'factory', 'factory.config.json'), JSON.stringify(config));
      const env = { ...process.env, FACTORY_ROOT: dir, FACTORY_NO_GH: '1' };
      delete env.NODE_TEST_CONTEXT;
      const r = spawnSync(process.execPath, [collector], { cwd: dir, encoding: 'utf8', env });
      assert.deepEqual([r.status, r.stdout, r.stderr.trim()], [1, '', line]);
    });
  }
});

// ---------------------------------------------------------------- Jira (#374): the read side, against a stub transport

// The stub transport: logs each request it reads on stdin, then answers with the next of `answers` (the last repeats).
// An answer is printed as JSON, or `{ raw }` as it is, or `{ exit }` exits with that code.
function jiraStub() {
  const fs = require('fs');
  const file = process.env.STUB_STATE;
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  st.log.push(JSON.parse(fs.readFileSync(0, 'utf8')));
  const a = st.answers.length > 1 ? st.answers.shift() : st.answers[0];
  fs.writeFileSync(file, JSON.stringify(st));
  if (a.exit) process.exit(a.exit);
  process.stdout.write(a.raw ?? JSON.stringify(a));
}

const JIRA_SITE = 'https://example.atlassian.net';
const JIRA_CFG = { label: 'factory', tracker: { type: 'jira', jira: { baseUrl: `${JIRA_SITE}/`, project: 'PROJ' } } };
// Assembled at runtime so no scanner reads them as a credential.
const PLANTED_EMAIL = ['ann', 'example.com'].join('@');
const PLANTED_TOKEN = ['ATATT3x', 'FfGF0', 'planted', 'Zz9'].join('');
const adf = (...paragraphs) => ({ type: 'doc', version: 1, content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) });
const issue = (key, fields) => ({ id: '1', key, fields });

/** Runs `use(tracker)` with the stub answering `answers`; returns `{ value, threw, log }`. */
function withJira(answers, use, { env = {}, cfg = JIRA_CFG } = {}) {
  return withDir((dir) => {
    const stub = join(dir, 'jira.cjs');
    const state = join(dir, 'state.json');
    writeFileSync(stub, `(${jiraStub})();\n`);
    writeFileSync(state, JSON.stringify({ log: [], answers }));
    const full = { PATH: process.env.PATH, FACTORY_JIRA: stub, STUB_STATE: state, FACTORY_JIRA_EMAIL: PLANTED_EMAIL, FACTORY_JIRA_TOKEN: PLANTED_TOKEN, ...env };
    for (const [k, v] of Object.entries(full)) if (v === undefined) delete full[k];
    let value;
    let threw = null;
    try { value = use(jiraTracker(cfg, full)); } catch (e) { threw = e; }
    return { value, threw, log: JSON.parse(readFileSync(state, 'utf8')).log };
  });
}

test('jira: readyTickets pages through the JQL search and maps keys, labels and ADF bodies (#374)', () => {
  const first = { status: 200, body: { issues: [issue('PROJ-7', { summary: 'Add a', description: adf('Do the thing.', 'Factory-Source: lesson-L1'), labels: ['factory'] })], nextPageToken: 'p2' } };
  const second = { status: 200, body: { issues: [issue('PROJ-9', { summary: 'Add c', description: null, labels: ['factory', 'factory:running'] })], isLast: true } };
  const r = withJira([first, second], (t) => t.readyTickets());
  assert.equal(r.threw, null);
  assert.deepEqual(r.value, [
    { id: 'PROJ-7', title: 'Add a', body: `Do the thing.${LF}${LF}Factory-Source: lesson-L1`, labels: ['factory'] },
    { id: 'PROJ-9', title: 'Add c', body: '', labels: ['factory', 'factory:running'] },
  ]);
  const jql = 'project = "PROJ" AND labels = "factory" AND statusCategory != Done ORDER BY key ASC';
  assert.deepEqual(r.log, [
    { method: 'POST', url: `${JIRA_SITE}/rest/api/3/search/jql`, body: { jql, fields: ['summary', 'description', 'labels'], maxResults: 100 } },
    { method: 'POST', url: `${JIRA_SITE}/rest/api/3/search/jql`, body: { jql, fields: ['summary', 'description', 'labels'], maxResults: 100, nextPageToken: 'p2' } },
  ]);
  const custom = withJira([{ status: 200, body: { issues: [] } }], (t) => t.readyTickets(), { cfg: { ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', jql: 'filter = 10001' } } } });
  assert.equal(custom.log[0].body.jql, '(filter = 10001) AND statusCategory != Done ORDER BY key ASC');
});

test('jira: openTicketIds, ticket and ticketStatus read the issue by key (#374)', () => {
  const ids = withJira([{ status: 200, body: { issues: [issue('PROJ-7', {}), issue('PROJ-9', {})] } }], (t) => t.openTicketIds());
  assert.deepEqual(ids.value, ['PROJ-7', 'PROJ-9']);
  assert.deepEqual(ids.log[0].body, { jql: 'project = "PROJ" AND statusCategory != Done ORDER BY key ASC', fields: [], maxResults: 100 });
  const one = withJira([{ status: 200, body: issue('PROJ-7', { summary: 'Add a', description: adf('Body') }) }], (t) => t.ticket('PROJ-7'));
  assert.deepEqual(one.value, { id: 'PROJ-7', title: 'Add a', body: 'Body', url: `${JIRA_SITE}/browse/PROJ-7` });
  assert.deepEqual(one.log, [{ method: 'GET', url: `${JIRA_SITE}/rest/api/3/issue/PROJ-7?fields=summary,description,labels` }]);
  const status = (key) => ({ status: 200, body: issue('PROJ-7', { status: { statusCategory: { key } }, labels: ['factory'] }) });
  assert.deepEqual(withJira([status('indeterminate')], (t) => t.ticketStatus('PROJ-7')).value, { open: true, labels: ['factory'] });
  const done = withJira([status('done')], (t) => t.ticketStatus('PROJ-7'));
  assert.deepEqual(done.value, { open: false, labels: ['factory'] });
  assert.equal(done.log[0].url, `${JIRA_SITE}/rest/api/3/issue/PROJ-7?fields=status,labels`);
});

test('jira: findBySource keeps only a ticket whose body holds the exact Factory-Source line (#374)', () => {
  const near = issue('PROJ-3', { description: adf('Factory-Source: lesson-L10'), status: { statusCategory: { key: 'new' } } });
  const exact = issue('PROJ-4', { description: adf('Text', 'Factory-Source: lesson-L1'), status: { statusCategory: { key: 'done' } } });
  const r = withJira([{ status: 200, body: { issues: [near, exact] } }], (t) => t.findBySource('lesson-L1', 'all'));
  assert.deepEqual(r.value, { id: 'PROJ-4', open: false });
  assert.deepEqual(r.log[0].body, { jql: 'project = "PROJ" AND text ~ "\\"Factory-Source: lesson-L1\\"" ORDER BY key ASC', fields: ['description', 'status'], maxResults: 100 });
  const open = withJira([{ status: 200, body: { issues: [near] } }], (t) => t.findBySource('lesson-L1', 'open'));
  assert.equal(open.value, null);
  assert.ok(open.log[0].body.jql.includes(' AND statusCategory != Done ORDER BY'));
});

test('jira: a failed request is a HostError that names the status and never the account (#374)', () => {
  const echo = { errorMessages: [`Login failed for ${PLANTED_EMAIL} with ${PLANTED_TOKEN}`] };
  for (const [answer, says] of [
    [{ status: 401, body: echo }, 'HTTP 401'],
    [{ status: 404, body: { errorMessages: ['Issue does not exist'] } }, 'HTTP 404: Issue does not exist'],
    [{ error: 'ECONNREFUSED' }, 'ECONNREFUSED'],
    [{ raw: 'not json' }, 'no readable answer'],
    [{ exit: 3 }, 'the request did not run'],
  ]) {
    const r = withJira([answer], (t) => t.ticket('PROJ-7'));
    assert.ok(r.threw instanceof HostError, JSON.stringify(answer));
    for (const text of [r.threw.message, r.threw.err]) {
      assert.ok(text.startsWith('Jira GET /rest/api/3/issue/PROJ-7?fields=summary,description,labels failed: ') && text.includes(says), text);
      assert.ok(!text.includes(PLANTED_EMAIL) && !text.includes(PLANTED_TOKEN), text);
    }
  }
});

test('jira: without the account it is disabled and calls nothing (#374)', () => {
  for (const env of [{ FACTORY_JIRA_EMAIL: undefined }, { FACTORY_JIRA_TOKEN: '' }]) {
    const r = withJira([{ status: 200, body: { issues: [] } }], (t) => [t.enabled, attempt(() => t.readyTickets())], { env });
    assert.deepEqual(r.value, [false, { ok: false, err: 'Jira is not set up: set FACTORY_JIRA_EMAIL and FACTORY_JIRA_TOKEN in the environment' }]);
    assert.deepEqual(r.log, []);
  }
  const r = withJira([{ status: 200, body: {} }], (t) => {
    assert.deepEqual([t.name, t.enabled], ['jira', true]);
    assert.deepEqual(Object.keys(t).sort(), ['enabled', 'name', ...TRACKER_METHODS].sort());
  });
  assert.deepEqual(r.log, [], 'opening the tracker sends nothing');
});

test('jira: hostChoice accepts tracker.type jira only with a usable tracker.jira (#374)', () => {
  const choice = (jira) => hostChoice({ tracker: { type: 'jira', ...(jira === undefined ? {} : { jira }) } });
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'PROJ' }), { tracker: 'jira', codeHost: 'github', problems: [] });
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'PROJ', jql: 'project = PROJ AND labels = ready' }).problems, []);
  assert.deepEqual(choice(undefined).problems, ['tracker.jira must be an object with baseUrl and project when tracker.type is jira.']);
  const url = (v) => `tracker.jira.baseUrl must be the site's https address, such as https://example.atlassian.net, with no user, password, query or fragment (it is ${v}).`;
  assert.deepEqual(choice({ baseUrl: 'http://example.atlassian.net', project: 'PROJ' }).problems, [url('"http://example.atlassian.net"')]);
  assert.deepEqual(choice({ baseUrl: `https://${PLANTED_EMAIL.replace('@', '%40')}:${PLANTED_TOKEN}@example.atlassian.net`, project: 'PROJ' }).problems, [url('a URL with a user or password')]);
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'proj' }).problems, ['tracker.jira.project must be a Jira project key such as PROJ (it is "proj").']);
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'PROJ', jql: 'labels = x ORDER BY created' }).problems, ['tracker.jira.jql must be null or one line of JQL of at most 1000 characters, without ORDER BY (it is "labels = x ORDER BY created").']);
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'PROJ', token: 'x' }).problems, ['tracker.jira has an unknown key "token"; it takes baseUrl, project, jql, trusted, transitions, issueType and subtaskType. The account comes from FACTORY_JIRA_EMAIL and FACTORY_JIRA_TOKEN.']);
  assert.throws(() => openTracker({ tracker: { type: 'jira' } }), { message: 'tracker.jira must be an object with baseUrl and project when tracker.type is jira.' });
});

test('jira: comments keep only the account id, and comment posts the markdown as ADF (#375)', () => {
  const author = (accountId) => ({ accountId, emailAddress: PLANTED_EMAIL, displayName: 'Ann Example' });
  const page = (comments, total) => ({ status: 200, body: { comments, startAt: 0, total } });
  const c1 = { id: 10001, author: author('5b10ac8d82e05b22cc7d4ef5'), created: '2026-12-14T10:00:00.000+0000', body: adf('/factory approve') };
  const c2 = { id: 10002, author: author('712020:2a6f'), created: 'not a date', body: adf('Looks wrong') };
  const r = withJira([page([c1], 2), page([c2], 2)], (t) => t.comments('PROJ-7'));
  assert.deepEqual(r.value, [
    { id: '10001', body: '/factory approve', createdAt: '2026-12-14T10:00:00.000Z', author: '5b10ac8d82e05b22cc7d4ef5', role: null },
    { id: '10002', body: 'Looks wrong', createdAt: null, author: '712020:2a6f', role: null },
  ]);
  assert.ok(!JSON.stringify(r.value).includes(PLANTED_EMAIL) && !JSON.stringify(r.value).includes('Ann'), 'no email or name is kept');
  assert.deepEqual(r.log.map((q) => [q.method, q.url]), [
    ['GET', `${JIRA_SITE}/rest/api/3/issue/PROJ-7/comment?orderBy=created&maxResults=100&startAt=0`],
    ['GET', `${JIRA_SITE}/rest/api/3/issue/PROJ-7/comment?orderBy=created&maxResults=100&startAt=1`],
  ]);
  const body = ['**Factory** (job `PROJ-7-add-a`): needs a human.', '', '- run `npm test`', '- answer', '', '```sh', 'npm test', '```'].join(LF);
  const posted = withJira([{ status: 201, body: { id: '10003' } }], (t) => t.comment('PROJ-7', body));
  assert.equal(posted.threw, null);
  assert.deepEqual([posted.log[0].method, posted.log[0].url], ['POST', `${JIRA_SITE}/rest/api/3/issue/PROJ-7/comment`]);
  const doc = posted.log[0].body.body;
  assert.deepEqual([doc.type, doc.version, doc.content.map((n) => n.type)], ['doc', 1, ['paragraph', 'bulletList', 'codeBlock']]);
  assert.deepEqual(doc.content[0].content.slice(0, 2), [{ type: 'text', text: 'Factory', marks: [{ type: 'strong' }] }, { type: 'text', text: ' (job ' }]);
  assert.deepEqual(doc.content[2], { type: 'codeBlock', attrs: { language: 'sh' }, content: [{ type: 'text', text: 'npm test' }] });
  assert.equal(adfToText(doc), body, 'the factory reads its own comment back as it wrote it');
  const failed = withJira([{ status: 500, body: {} }], (t) => t.comment('PROJ-7', 'x'));
  assert.equal(failed.threw, null, 'a failed comment is not thrown, as with gh');
});

test('trustedComment: on Jira only listed account ids, and nothing when none are listed (#375)', () => {
  const jira = (trusted) => ({ tracker: { type: 'jira', trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'], jira: { baseUrl: JIRA_SITE, project: 'PROJ', ...(trusted === undefined ? {} : { trusted }) } } });
  const ann = { author: '5b10ac8d82e05b22cc7d4ef5', role: null };
  assert.equal(trustedComment(ann, jira(['5b10ac8d82e05b22cc7d4ef5'])), true);
  for (const cfg of [jira(undefined), jira([]), jira(['712020:2a6f'])]) assert.equal(trustedComment(ann, cfg), false);
  assert.equal(trustedComment({ author: null, role: 'OWNER' }, jira(['x'])), false, 'a role means nothing on Jira');
  const gh = { tracker: { type: 'github', trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'] } };
  assert.deepEqual([trustedComment({ role: 'MEMBER' }, gh), trustedComment({ role: 'NONE' }, gh), trustedComment({ role: 'MEMBER' }, { tracker: { trusted: [] } })], [true, false, false]);
  for (const odd of [[null, gh], [ann, null], [ann, {}], ['x', gh]]) assert.equal(trustedComment(...odd), false);
  assert.deepEqual(hostChoice({ tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', trusted: ['ok', 'not ok'] } } }).problems, ['tracker.jira.trusted must be a list of Jira account ids, such as ["5b10ac8d82e05b22cc7d4ef5"] (it is ["ok","not ok"]).']);
});

const TRANSITIONS = { status: 200, body: { transitions: [
  { id: '11', name: 'Start progress', to: { statusCategory: { key: 'indeterminate' } } },
  { id: '21', name: 'Reopen issue', to: { statusCategory: { key: 'new' } } },
  { id: '31', name: 'Done', to: { statusCategory: { key: 'done' } } },
] } };

test('jira: labels are Jira labels changed in place, and ensureLabel does nothing (#376)', () => {
  const r = withJira([{ status: 204, body: null }], (t) => { t.addLabel('PROJ-7', 'factory:running'); t.removeLabel('PROJ-7', 'factory'); t.ensureLabel('factory:needs-human'); });
  assert.equal(r.threw, null);
  assert.deepEqual(r.log, [
    { method: 'PUT', url: `${JIRA_SITE}/rest/api/3/issue/PROJ-7`, body: { update: { labels: [{ add: 'factory:running' }] } } },
    { method: 'PUT', url: `${JIRA_SITE}/rest/api/3/issue/PROJ-7`, body: { update: { labels: [{ remove: 'factory' }] } } },
  ]);
  assert.equal(withJira([{ status: 400, body: {} }], (t) => t.addLabel('PROJ-7', 'x')).threw, null, 'a failed label change is not thrown, as with gh');
});

test('jira: reopen sends the configured transition, then the comment, and names what is available when it is missing (#376)', () => {
  const cfg = (transitions) => ({ ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', ...(transitions ? { transitions } : {}) } } });
  const r = withJira([TRANSITIONS, { status: 204, body: null }, { status: 201, body: {} }], (t) => t.reopen('PROJ-7', 'Again'), { cfg: cfg({ reopen: 'reopen issue' }) });
  assert.equal(r.threw, null);
  assert.deepEqual(r.log.map((q) => [q.method, q.url.slice(JIRA_SITE.length), q.body ?? null]), [
    ['GET', '/rest/api/3/issue/PROJ-7/transitions', null],
    ['POST', '/rest/api/3/issue/PROJ-7/transitions', { transition: { id: '21' } }],
    ['POST', '/rest/api/3/issue/PROJ-7/comment', { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Again' }] }] } }],
  ]);
  const unnamed = withJira([TRANSITIONS, { status: 204, body: null }], (t) => t.reopen('PROJ-7', 'x'), { cfg: cfg(null) });
  assert.deepEqual(unnamed.log[1].body, { transition: { id: '11' } }, 'with no name, the first transition out of Done');
  const missing = withJira([TRANSITIONS], (t) => t.reopen('PROJ-7', 'x'), { cfg: cfg({ reopen: 'Back to work' }) });
  assert.ok(missing.threw instanceof HostError);
  assert.equal(missing.threw.err, 'Jira PROJ-7: No Jira transition named "Back to work" is available for this issue (available: "Start progress", "Reopen issue", "Done").');
  assert.equal(missing.log.length, 1, 'nothing is sent when no transition fits');
  assert.deepEqual(hostChoice({ tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', transitions: { reopen: 'Reopen', done: null } } } }).problems, []);
  assert.deepEqual(hostChoice({ tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', transitions: { close: 'Done' } } } }).problems, ['tracker.jira.transitions must be an object with reopen and done, each null or a transition name of at most 100 characters (it is {"close":"Done"}).']);
});

test('pickTransition matches a name exactly first, then ignoring case, else by target category (#376)', () => {
  const offered = TRANSITIONS.body.transitions;
  assert.deepEqual(pickTransition(offered, { name: 'Done' }), { id: '31', name: 'Done' });
  assert.deepEqual(pickTransition(offered, { name: '  done ' }), { id: '31', name: 'Done' });
  const twins = [{ id: 1, name: 'done', to: {} }, { id: 2, name: 'Done', to: {} }];
  assert.deepEqual(pickTransition(twins, { name: 'Done' }), { id: '2', name: 'Done' }, 'an exact match wins over a case match');
  assert.deepEqual(pickTransition(offered, { toDone: true }), { id: '31', name: 'Done' });
  assert.deepEqual(pickTransition(offered, {}), { id: '11', name: 'Start progress' });
  assert.deepEqual(pickTransition(offered, { name: 'Close' }), { problem: 'No Jira transition named "Close" is available for this issue (available: "Start progress", "Reopen issue", "Done").' });
  for (const none of [[], null, 'x', [null, { id: {}, name: 'x' }]]) {
    assert.deepEqual(pickTransition(none, { toDone: true }), { problem: 'No Jira transition to a status in the Done category is available for this issue (available: none).' }, JSON.stringify(none));
  }
  assert.deepEqual(pickTransition([{ id: '5', name: 'Odd' }], { toDone: false }), { problem: 'No Jira transition to a status outside the Done category is available for this issue (available: "Odd").' }, 'a transition with no target category is never guessed');
});

const ISSUE_TYPES = { status: 200, body: { issueTypes: [
  { id: '10001', name: 'Story', subtask: false },
  { id: '10002', name: 'Task', subtask: false },
  { id: '10003', name: 'Sub-task', subtask: true },
] } };

test('jira: create files a split child as a sub-task of its parent and anything else as a Task, and edit rewrites both (#377)', () => {
  const body = ['Do it.', '', '---', 'Part of PROJ-7.', 'Depends on PROJ-101'].join(LF);
  const r = withJira([ISSUE_TYPES, { status: 201, body: { id: '20001', key: 'PROJ-102' } }, { status: 201, body: { id: '20002', key: 'PROJ-103' } }], (t) => [
    t.create({ title: 'Billing page', body, labels: ['factory'], parent: 'PROJ-7' }),
    t.create({ title: 'Lesson L1: add a check', body: 'Factory-Source: lesson-L1', labels: ['factory:collected'] }),
  ]);
  assert.equal(r.threw, null);
  assert.deepEqual(r.value, [{ id: 'PROJ-102', url: `${JIRA_SITE}/browse/PROJ-102` }, { id: 'PROJ-103', url: `${JIRA_SITE}/browse/PROJ-103` }]);
  assert.deepEqual(r.log.map((q) => [q.method, q.url.slice(JIRA_SITE.length)]), [
    ['GET', '/rest/api/3/issue/createmeta/PROJ/issuetypes'],
    ['POST', '/rest/api/3/issue'],
    ['POST', '/rest/api/3/issue'],
  ], 'the issue types are read once');
  const [sub, plain] = [r.log[1].body.fields, r.log[2].body.fields];
  assert.deepEqual([sub.project, sub.summary, sub.labels, sub.issuetype, sub.parent], [{ key: 'PROJ' }, 'Billing page', ['factory'], { id: '10003' }, { key: 'PROJ-7' }]);
  assert.equal(adfToText(sub.description), ['Do it.', '', '---', '', 'Part of PROJ-7.', 'Depends on PROJ-101'].join(LF), 'the body reads back with its dependencies in key syntax; the rule stands apart');
  assert.deepEqual([plain.issuetype, Object.hasOwn(plain, 'parent')], [{ id: '10002' }, false]);

  const named = withJira([ISSUE_TYPES, { status: 201, body: { key: 'PROJ-104' } }], (t) => t.create({ title: 'x', body: '', labels: [] }), { cfg: { ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', issueType: 'story' } } } });
  assert.deepEqual(named.log[1].body.fields.issuetype, { id: '10001' });
  const none = withJira([ISSUE_TYPES], (t) => t.create({ title: 'x', body: '', labels: [] }), { cfg: { ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', issueType: 'Bug' } } } });
  assert.equal(none.threw.err, 'Jira create failed: The Jira project has no issue type named "Bug" (available: "Story", "Task").');
  assert.equal(none.log.length, 1, 'nothing is filed without a type');

  const edited = withJira([{ status: 204, body: null }], (t) => t.edit('PROJ-103', { title: 'New title', body: 'New **body**' }));
  assert.deepEqual(edited.log, [{ method: 'PUT', url: `${JIRA_SITE}/rest/api/3/issue/PROJ-103`, body: { fields: { summary: 'New title', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'New ' }, { type: 'text', text: 'body', marks: [{ type: 'strong' }] }] }] } } } }]);
  assert.ok(withJira([{ status: 400, body: { errors: { summary: 'Field required' } } }], (t) => t.edit('PROJ-1', { title: '', body: '' })).threw.err.endsWith('HTTP 400: Field required'));
});

test('pickIssueType takes a named type, else the first sub-task type or Task (#377)', () => {
  const types = ISSUE_TYPES.body.issueTypes;
  assert.deepEqual(pickIssueType(types, { subtask: true }), { id: '10003', name: 'Sub-task' });
  assert.deepEqual(pickIssueType(types, {}), { id: '10002', name: 'Task' });
  assert.deepEqual(pickIssueType(types.filter((t) => t.name !== 'Task'), {}), { id: '10001', name: 'Story' });
  assert.deepEqual(pickIssueType(types, { name: 'SUB-TASK', subtask: true }), { id: '10003', name: 'Sub-task' });
  assert.deepEqual(pickIssueType(types, { name: 'Sub-task' }), { problem: 'The Jira project has no issue type named "Sub-task" (available: "Story", "Task").' }, 'a sub-task type never files a plain ticket');
  for (const odd of [[], null, [{ id: 7, name: 'Task' }]]) assert.deepEqual(pickIssueType(odd, { subtask: true }), { problem: 'The Jira project has no sub-task type (available: none).' });
  assert.deepEqual(hostChoice({ tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', issueType: '', subtaskType: 'Subtask' } } }).problems, ['tracker.jira.issueType must be null or an issue type name of at most 100 characters (it is "").']);
});

test('the fake tracker keeps a linked pull request once and closes the ticket on resolve (#378)', () => withFake((t, file) => {
  const url = 'https://example.invalid/o/r/pull/7';
  t.linkPull(7, { url, number: 7, title: 'Add a (#7)' });
  t.linkPull(7, { url, number: 7, title: 'Add a (#7)' });
  t.resolve(7, { url });
  const s = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([s.tickets[0].pulls, s.tickets[0].open], [[url], false]);
  assert.deepEqual(s.calls.map((c) => c.method), ['linkPull', 'linkPull', 'resolve']);
  assert.deepEqual(s.calls[2].args, [7, { url }]);
  assert.equal(attempt(() => t.resolve(8, { url })).ok, false, 'an unknown ticket fails');
}, { next: 100, tickets: [ticketOf(7, '')], calls: [] }));

test('jira: linkPull adds one remote link per url, and resolve sends the done transition unless the ticket is done (#379)', () => {
  const url = 'https://github.com/o/r/pull/7';
  const link = withJira([{ status: 201, body: { id: 1 } }], (t) => { t.linkPull('PROJ-7', { url, number: 7, title: 'Add a (PROJ-7)' }); t.linkPull('PROJ-7', { url, number: 7, title: 'Add a (PROJ-7)' }); });
  const sent = { method: 'POST', url: `${JIRA_SITE}/rest/api/3/issue/PROJ-7/remotelink`, body: { globalId: `factory-pull:${url}`, object: { url, title: 'Add a (PROJ-7)' } } };
  assert.deepEqual(link.log, [sent, sent], 'the same globalId both times, so Jira keeps one link');
  const status = (key) => ({ status: 200, body: issue('PROJ-7', { status: { statusCategory: { key } }, labels: [] }) });
  const cfg = { ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', transitions: { done: 'done' } } } };
  const r = withJira([status('indeterminate'), TRANSITIONS, { status: 204, body: null }], (t) => t.resolve('PROJ-7', { url }), { cfg });
  assert.equal(r.threw, null);
  assert.deepEqual(r.log.map((q) => [q.method, q.url.slice(JIRA_SITE.length), q.body ?? null]), [
    ['GET', '/rest/api/3/issue/PROJ-7?fields=status,labels', null],
    ['GET', '/rest/api/3/issue/PROJ-7/transitions', null],
    ['POST', '/rest/api/3/issue/PROJ-7/transitions', { transition: { id: '31' } }],
  ]);
  assert.equal(withJira([status('done')], (t) => t.resolve('PROJ-7', { url })).log.length, 1, 'a done ticket is left alone');
  const missing = withJira([status('new'), { status: 200, body: { transitions: [TRANSITIONS.body.transitions[0]] } }], (t) => t.resolve('PROJ-7', { url }));
  assert.equal(missing.threw.err, 'Jira PROJ-7: No Jira transition to a status in the Done category is available for this issue (available: "Start progress").');
});

test('adfToText keeps the words and lines of an ADF description, and never throws (#374)', () => {
  const doc = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Goal' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Ask ' }, { type: 'mention', attrs: { text: '@ann' } }, { type: 'hardBreak' }, { type: 'text', text: 'then go', marks: [{ type: 'strong' }] }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] }] },
    { type: 'orderedList', attrs: { order: 3 }, content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'three' }] }] }] },
    { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'x()' }] },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'quoted' }] }] },
    { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'm' } }] },
    { type: 'rule' },
    { type: 'paragraph', content: [{ type: 'text', text: 'Factory-Source: lesson-L1' }] },
  ] };
  assert.equal(adfToText(doc), ['## Goal', '', `Ask @ann${LF}**then go**`, '', '- one', '- two', '', '3. three', '', '```js', 'x()', '```', '', '> quoted', '', '---', '', 'Factory-Source: lesson-L1'].join(LF));
  assert.equal(adfToText('h1. wiki text'), 'h1. wiki text');
  for (const odd of [null, undefined, 7, [], { type: 'doc', content: 'x' }, { type: 'doc', content: [null, 5, { type: 'text' }] }]) assert.equal(adfToText(odd), '', JSON.stringify(odd));
  let deep = { type: 'text', text: 'bottom' };
  for (let i = 0; i < 10000; i++) deep = { type: 'paragraph', content: [deep] };
  assert.equal(typeof adfToText({ type: 'doc', content: [deep] }), 'string');
});

// ---------------------------------------------------------------- GitLab, through a stub glab

// glab, played by a Node script: it logs each call's arguments and stdin, and prints the next answer in turn
// ({ out } printed as JSON, or { code, stderr } to fail).
function glabStub() {
  const fs = require('fs');
  const file = process.env.STUB_GLAB_STATE;
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const input = fs.readFileSync(0, 'utf8');
  st.log.push({ args: process.argv.slice(2), body: input ? JSON.parse(input) : null });
  const answer = st.answers.shift() ?? { out: null };
  fs.writeFileSync(file, JSON.stringify(st));
  if (answer.code) { process.stderr.write(answer.stderr ?? 'glab: 404 Not Found'); process.exit(answer.code); }
  if (answer.out !== null) process.stdout.write(JSON.stringify(answer.out));
}

/** Runs use(tracker, codeHost) against the stub glab with these answers; returns { value, threw, log }. */
function withGlab(answers, use, cfg = { label: 'factory' }) {
  return withDir((dir) => {
    const stub = join(dir, 'glab.cjs');
    const state = join(dir, 'state.json');
    writeFileSync(stub, `(${glabStub})();\n`);
    writeFileSync(state, JSON.stringify({ log: [], answers }));
    const saved = { FACTORY_GLAB: process.env.FACTORY_GLAB, STUB_GLAB_STATE: process.env.STUB_GLAB_STATE, FACTORY_NO_GLAB: process.env.FACTORY_NO_GLAB };
    Object.assign(process.env, { FACTORY_GLAB: stub, STUB_GLAB_STATE: state });
    delete process.env.FACTORY_NO_GLAB;
    let value;
    let threw = null;
    try { value = use(gitlabTracker(cfg), gitlabCodeHost(cfg)); } catch (e) { threw = e; } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    return { value, threw, log: JSON.parse(readFileSync(state, 'utf8')).log };
  });
}
const glabIssue = (iid, more = {}) => ({ iid, title: `T${iid}`, description: 'Do it.', labels: ['factory'], state: 'opened', web_url: `https://gitlab.example/o/r/-/issues/${iid}`, ...more });

test('gitlab: the tracker reads issues by iid, takes comment trust from project membership, and files, labels, reopens and resolves (#131)', () => {
  const r = withGlab([
    { out: [glabIssue(7), glabIssue(9, { description: null, labels: ['factory', 'factory:running'] })] },
    { out: glabIssue(7) },
    { out: [
      { id: 1, body: 'added ~factory label', system: true, author: { username: 'ann' }, created_at: 't0' },
      { id: 2, body: '/factory approve', system: false, author: { username: 'ann' }, created_at: 't1' },
      { id: 3, body: '/factory approve', system: false, author: { username: 'bob' }, created_at: 't2' },
      { id: 4, body: '/factory approve', system: false, author: { username: 'eve' }, created_at: 't3' },
    ] },
    { out: [{ username: 'ann', access_level: 40 }, { username: 'bob', access_level: 20 }] },
    { out: { iid: 12, web_url: 'https://gitlab.example/o/r/-/issues/12' } },
    { out: {} },
    { out: {} },
    { out: {} },
    { out: glabIssue(7) },
    { out: {} },
    { out: glabIssue(7, { state: 'closed' }) },
    { out: [glabIssue(5, { description: 'x\nFactory-Source: lesson-L1-extra' }), glabIssue(6, { description: 'x\nFactory-Source: lesson-L1', state: 'closed' })] },
  ], (t) => [
    t.readyTickets(),
    t.ticket(7),
    t.comments(7),
    t.create({ title: 'Lesson', body: 'B', labels: ['factory', 'factory:collected'], parent: 3 }),
    t.addLabel(7, 'factory:running'),
    t.reopen(7, 'again'),
    t.resolve(7, { url: 'u' }),
    t.resolve(7, { url: 'u' }),
    t.findBySource('lesson-L1', 'all'),
  ]);
  assert.equal(r.threw, null, String(r.threw?.stack));
  const [ready, one, notes, filed, , , , , found] = r.value;
  assert.deepEqual(ready, [{ id: 7, title: 'T7', body: 'Do it.', labels: ['factory'] }, { id: 9, title: 'T9', body: '', labels: ['factory', 'factory:running'] }]);
  assert.deepEqual(one, { id: 7, title: 'T7', body: 'Do it.', url: 'https://gitlab.example/o/r/-/issues/7' });
  assert.deepEqual(notes.map((c) => [c.id, c.author, c.role]), [[2, 'ann', 'MEMBER'], [3, 'bob', 'NONE'], [4, 'eve', 'NONE']], 'system notes are dropped; only members count');
  assert.deepEqual(notes.map((c) => trustedComment(c, { tracker: { trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'] } })), [true, false, false]);
  assert.deepEqual(filed, { id: 12, url: 'https://gitlab.example/o/r/-/issues/12' });
  assert.deepEqual(found, { id: 6, open: false }, 'only an exact source line counts');
  assert.deepEqual(r.log.map((c) => [c.args.slice(0, 4).join(' '), c.body]), [
    ['api -X GET projects/:id/issues', null],
    ['api -X GET projects/:id/issues/7', null],
    ['api -X GET projects/:id/issues/7/notes', null],
    ['api -X GET projects/:id/members/all', null],
    ['api -X POST projects/:id/issues', { title: 'Lesson', description: 'B', labels: 'factory,factory:collected' }],
    ['api -X PUT projects/:id/issues/7', { add_labels: 'factory:running' }],
    ['api -X PUT projects/:id/issues/7', { state_event: 'reopen' }],
    ['api -X POST projects/:id/issues/7/notes', { body: 'again' }],
    ['api -X GET projects/:id/issues/7', null],
    ['api -X PUT projects/:id/issues/7', { state_event: 'close' }],
    ['api -X GET projects/:id/issues/7', null],
    ['api -X GET projects/:id/issues', null],
  ], 'a resolve of a closed issue only reads it');
  assert.deepEqual(r.log[0].args.slice(4), ['-f', 'state=opened', '-f', 'per_page=100', '-f', 'labels=factory', '--paginate']);
  assert.deepEqual(r.log[11].args.slice(4), ['-f', 'search=Factory-Source: lesson-L1', '-f', 'in=description', '-f', 'state=all', '-f', 'per_page=100']);
  const failed = withGlab([{ code: 1, stderr: 'glab: 404 Not Found (HTTP 404)\nmore' }, { code: 1 }], (t) => [attempt(() => t.ticket(8)), t.comment(8, 'x')]);
  assert.deepEqual(failed.value, [{ ok: false, err: 'glab: 404 Not Found (HTTP 404)' }, undefined], 'a failed comment is swallowed, as on GitHub');
});

test('gitlab: the code host opens, reads, merges at the pinned head, watches the pipeline and closes merge requests (#131)', () => {
  const sha = 'a'.repeat(40);
  const mr = (more) => ({ iid: 4, state: 'opened', sha, draft: false, has_conflicts: false, detailed_merge_status: 'mergeable', web_url: 'https://gitlab.example/o/r/-/merge_requests/4', ...more });
  const r = withGlab([
    { out: mr() },
    { out: {} },
    { out: mr({ detailed_merge_status: 'ci_still_running', head_pipeline: { id: 9, status: 'running' } }) },
    { out: {} },
    { out: {} },
    { out: mr({ head_pipeline: { id: 9, status: 'running' } }) },
    { out: mr({ head_pipeline: { id: 9, status: 'success' } }) },
    { code: 1 },
  ], (_, h) => [
    h.openPull({ head: 'factory/x', base: 'main', title: 'Add a (#7)', body: 'Closes #7' }),
    h.updatePull(4, { body: 'new' }),
    h.pull(4),
    h.merge(4, { method: 'squash', head: sha, body: 'msg' }),
    h.merge(4, { method: 'rebase', head: sha, body: 'msg' }),
    h.watchChecks(4, { intervalSeconds: 0, timeoutMs: 60_000 }),
    h.pull(4),
  ]);
  assert.equal(r.threw, null, String(r.threw?.stack));
  const [opened, , view, , , , unread] = r.value;
  assert.deepEqual(opened, { url: 'https://gitlab.example/o/r/-/merge_requests/4', number: 4 });
  assert.deepEqual(view, { state: 'OPEN', headRefOid: sha, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: '', statusCheckRollup: [{ name: 'pipeline 9', status: 'IN_PROGRESS' }] });
  assert.equal(unread, null, 'a failed read is null, as gh pr view is');
  assert.deepEqual(r.log.map((c) => [c.args.slice(0, 4).join(' '), c.body]), [
    ['api -X POST projects/:id/merge_requests', { source_branch: 'factory/x', target_branch: 'main', title: 'Add a (#7)', description: 'Closes #7' }],
    ['api -X PUT projects/:id/merge_requests/4', { description: 'new' }],
    ['api -X GET projects/:id/merge_requests/4', null],
    ['api -X PUT projects/:id/merge_requests/4/merge', { sha, should_remove_source_branch: false, squash: true, squash_commit_message: 'msg' }],
    ['api -X PUT projects/:id/merge_requests/4/merge', { sha, should_remove_source_branch: false }],
    ['api -X GET projects/:id/merge_requests/4', null],
    ['api -X GET projects/:id/merge_requests/4', null],
    ['api -X GET projects/:id/merge_requests/4', null],
  ], 'watchChecks polls until the pipeline stops running');
  const refused = withGlab([{ code: 1, stderr: 'glab: 405 Method Not Allowed' }], (_, h) => attempt(() => h.merge(4, { method: 'merge', head: sha, body: 'm' })));
  assert.deepEqual(refused.value, { ok: false, err: 'glab: 405 Method Not Allowed' });
  assert.deepEqual(refused.log[0].body, { sha, should_remove_source_branch: false, squash: false, merge_commit_message: 'm' });
});

test('gitlabPullView maps a merge request onto the merge rules, and an unknown status waits for a person (#131)', () => {
  const sha = 'b'.repeat(40);
  const decide = (mr) => decideHostMerge(gitlabPullView({ state: 'opened', sha, has_conflicts: false, ...mr }), sha, 'merge', { now: Date.now(), since: null }).next;
  assert.equal(decide({ detailed_merge_status: 'mergeable', head_pipeline: { status: 'success' } }), 'merge');
  assert.equal(decide({ detailed_merge_status: 'checking' }), 'merge');
  assert.equal(decide({ detailed_merge_status: 'ci_still_running', head_pipeline: { id: 3, status: 'pending' } }), 'pending');
  for (const detail of ['not_approved', 'requested_changes', 'discussions_not_resolved', 'ci_must_pass', 'something_new']) assert.equal(decide({ detailed_merge_status: detail }), 'wait', detail);
  assert.equal(decide({ detailed_merge_status: 'ci_must_pass', head_pipeline: { status: 'failed' } }), 'wait');
  assert.equal(decide({ detailed_merge_status: 'ci_must_pass', head_pipeline: { status: 'manual' } }), 'wait', 'a manual pipeline needs a person');
  const rule = (mr) => decideHostMerge(gitlabPullView({ state: 'opened', sha, ...mr }), sha, 'merge', {}).rule;
  assert.equal(rule({ draft: true, detailed_merge_status: 'draft_status' }), 'host-draft');
  assert.equal(rule({ has_conflicts: true, detailed_merge_status: 'conflict' }), 'host-conflict');
  assert.equal(rule({ detailed_merge_status: 'need_rebase' }), 'host-behind');
  assert.equal(rule({ state: 'closed' }), 'host-closed');
  assert.deepEqual(decideHostMerge(gitlabPullView({ state: 'merged', sha }), sha, 'merge', {}), { next: 'merge', merged: true, note: 'already merged' });
  assert.equal(decideHostMerge(gitlabPullView({ state: 'opened', sha: 'c'.repeat(40), detailed_merge_status: 'mergeable' }), sha, 'merge', {}).next, 'head-moved');
  assert.equal(rule({ state: 'weird' }), 'host-unreadable');
  for (const odd of [null, [], 'x']) assert.equal(gitlabPullView(odd), null);
  assert.deepEqual([50, 40, 30, 20, undefined, '50'].map(gitlabRole), ['OWNER', 'MEMBER', 'COLLABORATOR', 'NONE', 'NONE', 'NONE']);
});
