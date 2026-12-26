// The tracker and code host interfaces (#129): HostError and attempt, the choice of implementation, the GitHub adapters
// run in a child process against a Node script standing in for gh (FACTORY_GH), and the fake tracker on a temp file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeTracker } from '../factory/lib/fake-tracker.mts';
import { HostError, attempt, baseBranchOf, openCodeHost, openTracker } from '../factory/lib/hosts.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import { randomIndex, seededRandom } from './seeded-random.mts';
import { azureCodeHost, azureTracker } from '../factory/lib/azure.mts';
import { gitlabCodeHost, gitlabTracker } from '../factory/lib/gitlab.mts';
import { jiraTracker } from '../factory/lib/jira.mts';
import { untyped } from './untyped.mts';
import {
  DEFAULT_CONFIG,
  adfToText,
  azureConfigProblems,
  azurePullView,
  azureQueries,
  azureReviewThreads,
  azureText,
  decideHostMerge,
  gitlabPullFeedback,
  gitlabPullView,
  gitlabReviewThreads,
  gitlabRole,
  hostChoice,
  pickAzureState,
  pickIssueType,
  pickTransition,
  pullFeedback,
  trustedComment,
} from '../factory/lib/core.mts';
import type { CodeHost, Tracker } from '../factory/lib/hosts.mts';
import type { Env } from '../factory/lib/rest.mts';

const href = (path: string) => new URL(path, import.meta.url).href;
const TRACKER_METHODS = ['readyTickets', 'openTicketIds', 'openTickets', 'ticket', 'ticketStatus', 'comments', 'comment', 'addLabel', 'removeLabel', 'ensureLabel', 'create', 'edit', 'reopen', 'linkPull', 'resolve', 'findBySource', 'assignedToMe'];
const CODE_HOST_METHODS = ['openPull', 'updatePull', 'pull', 'merge', 'watchChecks', 'closePull', 'publishRelease', 'defaultBranch', 'pullFeedback', 'reviewThreads'];
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);

/** `x`, after asserting it is a string. */
function str(x: unknown): string {
  assert.ok(typeof x === 'string', `expected a string, got ${String(x)}`);
  return x;
}
/** `x`, after asserting it is a list. */
function items(x: unknown): unknown[] {
  assert.ok(Array.isArray(x), 'expected a list');
  return x;
}
/** The value at a path of keys and list positions under `v` (read back from JSON or thrown), or undefined as soon as a step is missing. */
function at(v: unknown, ...keys: (string | number)[]): unknown {
  let cur = v;
  for (const key of keys) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, key)) return undefined;
    cur = Reflect.get(cur, key);
  }
  return cur;
}
/** A JSON file the test or its stub wrote, parsed. */
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

function withDir<T>(fn: (dir: string) => T): T {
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
function inChild(body: string, { answers = {}, noGh = false }: { answers?: Record<string, unknown[]>; noGh?: boolean } = {}): { value: unknown; log: unknown } {
  return withDir((dir) => {
    const stub = join(dir, 'gh.cjs');
    const state = join(dir, 'state.json');
    writeFileSync(stub, `(${ghStub})();\n`);
    writeFileSync(state, JSON.stringify({ log: [], answers }));
    const code = [
      `import { githubCodeHost, githubTracker } from ${JSON.stringify(href('../factory/lib/github.mts'))};`,
      `import { attempt, openTracker } from ${JSON.stringify(href('../factory/lib/hosts.mts'))};`,
      "const tracker = githubTracker({ label: 'factory' });",
      'const host = githubCodeHost({});',
      'let value;',
      `try { value = (() => { ${body} })(); } catch (e) { value = { threw: { name: e.name, message: e.message, err: e.err } }; }`,
      'console.log(JSON.stringify(value === undefined ? null : value));',
    ].join('\n');
    const env: NodeJS.ProcessEnv = { ...process.env, FACTORY_ROOT: dir, FACTORY_GH: stub, STUB_STATE: state };
    delete env.NODE_TEST_CONTEXT;
    if (noGh) env.FACTORY_NO_GH = '1';
    else delete env.FACTORY_NO_GH;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: dir, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    const value: unknown = JSON.parse(r.stdout.trim().split(/\r?\n/).pop() ?? '');
    const st: unknown = JSON.parse(readFileSync(state, 'utf8'));
    return { value, log: at(st, 'log') };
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
  const members = (o: object) => Object.keys(o).sort();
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
    assert.throws(() => open(jira), (e) => e instanceof Error && e.constructor === Error && e.message === 'tracker.type must be one of: github, fake, jira, gitlab, azure (it is "linear").');
  }
  assert.throws(() => openCodeHost({ codeHost: { type: 'bitbucket' } }), { message: 'codeHost.type must be one of: github, gitlab, azure (it is "bitbucket").' });
});

test('the GitHub tracker maps gh answers to tickets, and its search reads a list (#129 AC7)', () => {
  const list = (out: unknown) => ({ 'issue list': [{ out: JSON.stringify(out) }] });
  const search = "return tracker.findBySource('k1', 'all');";
  assert.deepEqual(inChild(search, { answers: list({}) }).value, { threw: { name: 'Error', message: 'the search did not return a list' } });
  const empty = inChild(search, { answers: list([]) });
  assert.equal(empty.value, null);
  assert.deepEqual(empty.log, [{ args: ['issue', 'list', '--state', 'all', '--search', '"Factory-Source: k1" in:body', '--json', 'number,state', '--limit', '1'], input: null }]);
  assert.deepEqual(inChild(search, { answers: list([{ number: 55, state: 'OPEN' }]) }).value, { id: 55, open: true });

  const ready = inChild('return tracker.readyTickets();', { answers: list([{ number: 3, title: 'T', body: 'B', labels: [{ name: 'factory' }, { name: 'x' }] }]) });
  assert.deepEqual(ready.value, [{ id: 3, title: 'T', body: 'B', labels: ['factory', 'x'] }]);
  assert.deepEqual(at(ready.log, 0, 'args'), ['issue', 'list', '--label', 'factory', '--state', 'open', '--limit', '200', '--json', 'number,title,body,labels']);
  const view = (out: unknown) => ({ 'issue view': [{ out: JSON.stringify(out) }] });
  assert.deepEqual(inChild('return tracker.ticketStatus(7);', { answers: view({ state: 'OPEN', labels: [{ name: 'factory' }] }) }).value, { open: true, labels: ['factory'] });
  const comment = { id: 'IC_1', body: '/factory approve', createdAt: '2026-01-01T00:00:00Z', author: { login: 'ann' }, authorAssociation: 'OWNER' };
  assert.deepEqual(inChild('return tracker.comments(7);', { answers: view({ comments: [comment] }) }).value,
    [{ id: 'IC_1', body: '/factory approve', createdAt: '2026-01-01T00:00:00Z', author: 'ann', role: 'OWNER' }]);
  const bad = inChild('return tracker.ticket(7);', { answers: { 'issue view': [{ out: 'not json' }] } }).value;
  assert.equal(at(bad, 'threw', 'name'), 'SyntaxError');
  const failed = inChild('return tracker.ticket(7);', { answers: { 'issue view': [{ code: 1, stderr: 'no such issue' }] } }).value;
  assert.deepEqual([at(failed, 'threw', 'name'), at(failed, 'threw', 'err')], ['HostError', 'no such issue']);
});

test('the GitHub tracker lists every open issue with its labels and url, and a failing gh throws HostError (#385 AC17)', () => {
  const issue = { number: 21, title: 'Epic B', body: 'Big', labels: [{ name: 'priority:P1' }], url: 'https://example.invalid/o/r/issues/21' };
  const r = inChild('return tracker.openTickets();', { answers: { 'issue list': [{ out: JSON.stringify([issue]) }] } });
  assert.deepEqual(r.value, [{ id: 21, title: 'Epic B', body: 'Big', labels: ['priority:P1'], url: 'https://example.invalid/o/r/issues/21' }]);
  assert.deepEqual(r.log, [{ args: ['issue', 'list', '--state', 'open', '--limit', '1000', '--json', 'number,title,body,labels,url'], input: null }]);
  const failed = inChild('return tracker.openTickets();', { answers: { 'issue list': [{ code: 1, stderr: 'boom' }] } }).value;
  assert.deepEqual([at(failed, 'threw', 'name'), at(failed, 'threw', 'err')], ['HostError', 'boom']);
});

test('the fake tracker lists its open tickets in file order and records the call (#385 AC17)', () => withFake((t, file) => {
  const tickets = t.openTickets();
  assert.deepEqual(tickets, [
    { id: 9, title: 'T9', body: 'b9', labels: ['factory', 'priority:P1'], url: null },
    { id: 7, title: 'T7', body: '', labels: ['factory'], url: null },
  ]);
  tickets[0]?.labels.push('x');
  assert.deepEqual(at(readJson(file), 'tickets', 0, 'labels'), ['factory', 'priority:P1']);
  assert.deepEqual(at(readJson(file), 'calls'), [{ method: 'openTickets', args: [] }]);
}, { tickets: [ticketOf(9, 'b9', true, { labels: ['factory', 'priority:P1'] }), ticketOf(8, '', false), ticketOf(7, '')] }));

test('the GitHub tracker creates a missing label in its colour and adds it again (#129 AC7)', () => {
  const r = inChild("tracker.addLabel(7, 'factory:needs-human'); return null;", { answers: { 'issue edit': [{ code: 1 }, {}] } });
  assert.deepEqual(items(r.log).map((c) => items(at(c, 'args')).join(' ')), [
    'issue edit 7 --add-label factory:needs-human',
    'label create factory:needs-human --color D93F0B',
    'issue edit 7 --add-label factory:needs-human',
  ]);
  const running = inChild("tracker.addLabel(7, 'factory:running'); return null;", { answers: { 'issue edit': [{ code: 1 }, {}] } });
  assert.equal(items(at(running.log, 1, 'args')).join(' '), 'label create factory:running --color FBCA04');
});

test('with FACTORY_NO_GH set, the GitHub adapters run no gh and answer as gh and ghTry did (#129 AC9)', () => {
  const r = inChild([
    'const throws = [() => tracker.readyTickets(), () => tracker.ticket(7), () => host.openPull({ head: \'h\', base: \'b\', title: \'t\', body: \'x\' })].map((f) => { try { f(); return null; } catch (e) { return [e.name, e.message, e.err]; } });',
    "const ignored = [tracker.comment(7, 'x'), tracker.addLabel(7, 'l'), tracker.removeLabel(7, 'l'), tracker.ensureLabel('l'), host.watchChecks(1, { intervalSeconds: 1, timeoutMs: 5 })];",
    "return { enabled: [tracker.enabled, host.enabled, openTracker({ tracker: { type: 'fake' } }).enabled], throws, attempted: attempt(() => tracker.openTicketIds()), ignored: ignored.map((v) => v === undefined), closed: host.closePull(1), pull: host.pull(1) };",
  ].join(' '), { noGh: true });
  assert.deepEqual(r.log, []);
  const disabled = ['HostError', 'GitHub is disabled (FACTORY_NO_GH is set)', 'GitHub disabled'];
  assert.deepEqual(r.value, { enabled: [false, false, true], throws: [disabled, disabled, disabled], attempted: { ok: false, err: 'GitHub disabled' }, ignored: [true, true, true, true, true], closed: { ok: false, err: 'GitHub disabled' }, pull: null });
});

test('the GitHub tracker reads a created ticket id only from an all-digit last segment (#129 AC10)', () => {
  const create = (out: string) => inChild("return tracker.create({ title: 'T', body: 'B', labels: ['a', 'b'] });", { answers: { 'issue create': [{ out }] } });
  const first = create('https://example.invalid/o/r/issues/101');
  assert.deepEqual(first.value, { id: 101, url: 'https://example.invalid/o/r/issues/101' });
  assert.deepEqual(first.log, [{ args: ['issue', 'create', '--title', 'T', '--label', 'a,b', '--body-file', '-'], input: 'B' }]);
  assert.deepEqual(create(`note${LF}https://example.invalid/o/r/issues/102`).value, { id: 102, url: 'https://example.invalid/o/r/issues/102' });
  assert.deepEqual(create('https://example.invalid/o/r/issues/1e3').value, { id: null, url: 'https://example.invalid/o/r/issues/1e3' });
  assert.deepEqual(create('https://example.invalid/o/r/issues/').value, { id: null, url: 'https://example.invalid/o/r/issues/' });
});

// ---------------------------------------------------------------- the fake tracker

const withFake = (fn: (t: Tracker, file: string) => void, state?: unknown) => withDir((dir) => {
  const file = join(dir, 'sub', 'fake-tracker.json');
  if (state !== undefined) { mkdirSync(join(dir, 'sub')); writeFileSync(file, typeof state === 'string' ? state : JSON.stringify(state)); }
  return fn(fakeTracker({ label: 'factory' }, file), file);
});
const ticketOf = (id: number, body: string | null, open = true, more: Record<string, unknown> = {}) => ({ id, title: `T${id}`, body, url: null, open, labels: ['factory'], comments: [], ...more });

test('the fake tracker files, reads, lists and finds its tickets, and records every call (#129 AC17, AC19)', () => withFake((t, file) => {
  const body = `B${LF}Factory-Source: k1`;
  assert.deepEqual(t.create({ title: 'T', body, labels: ['factory'] }), { id: 101, url: null });
  assert.deepEqual(t.ticket(101), { id: 101, title: 'T', body, url: null });
  assert.deepEqual(t.readyTickets(), [{ id: 101, title: 'T', body, labels: ['factory'] }]);
  assert.deepEqual(t.findBySource('k1', 'all'), { id: 101, open: true });
  assert.equal(t.findBySource('k', 'all'), null);
  assert.deepEqual(t.create({ title: 'U', body: '', labels: [] }), { id: 102, url: null });
  const saved = readJson(file);
  assert.equal(at(saved, 'next'), 102);
  assert.deepEqual(at(saved, 'calls'), [
    { method: 'create', args: [{ title: 'T', body, labels: ['factory'] }] },
    { method: 'ticket', args: [101] },
    { method: 'readyTickets', args: [] },
    { method: 'findBySource', args: ['k1', 'all'] },
    { method: 'findBySource', args: ['k', 'all'] },
    { method: 'create', args: [{ title: 'U', body: '', labels: [] }] },
  ]);
  const first = at(saved, 'tickets', 0);
  assert.ok(isPlain(first));
  first.open = false;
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
  const c = t.comments(7)[0];
  assert.ok(c);
  assert.deepEqual({ ...c, createdAt: typeof c.createdAt }, { id: 'c1', body: 'hello', createdAt: 'string', author: null, role: 'NONE' });
  assert.ok(!Number.isNaN(Date.parse(str(c.createdAt))));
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
  const before = at(readJson(file), 'tickets');
  assert.equal(t.comment(99, 'x'), undefined);
  assert.equal(t.addLabel(99, 'x'), undefined);
  assert.equal(t.removeLabel(99, 'x'), undefined);
  const after = readJson(file);
  assert.deepEqual(at(after, 'tickets'), before);
  assert.deepEqual(items(at(after, 'calls')).slice(-3).map((x) => at(x, 'method')), ['comment', 'addLabel', 'removeLabel']);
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
  const message = (file: string, why: string) => `The fake tracker's file ${file} cannot be read: ${why}`;
  const shape = 'it is not { next, tickets, calls }';
  withFake((t, file) => {
    assert.throws(() => t.ticket(7), { message: message(file, shape) });
    assert.throws(() => t.readyTickets(), { message: message(file, shape) });
    const bytes = readFileSync(file, 'utf8');
    assert.equal(t.comment(7, 'x'), undefined);
    assert.equal(readFileSync(file, 'utf8'), bytes);
  }, '{ "next": 100, "tickets": [null], "calls": [] }');
  for (const state of [{ tickets: [{ id: 7, labels: 'factory' }] }, { tickets: [{ id: 7, comments: null }] }, [], { calls: {} }]) {
    withFake((t, file) => assert.throws(() => t.ticket(7), (e) => e instanceof Error && e.constructor === Error && e.message === message(file, shape)), state);
  }
  withFake((t, file) => assert.throws(() => t.create({ title: 'x', body: '', labels: [] }), { message: message(file, shape) }), { next: 'x' });
  withFake((t, file) => assert.throws(() => t.openTicketIds(), (e) => e instanceof Error && e.message.startsWith(message(file, '')) && e.message.length > message(file, '').length), 'not json');
  withDir((dir) => {
    const t = fakeTracker({ label: 'factory' }, dir);
    assert.throws(() => t.readyTickets(), (e) => e instanceof Error && e.message.startsWith(message(dir, '')) && e.message.includes('EISDIR'));
    assert.equal(t.ensureLabel('x'), undefined);
  });
  withFake((t) => assert.deepEqual(t.openTicketIds(), []));
});

// ---------------------------------------------------------------- the collector stops on a type it does not know

test('the collector stops at start when the config names an unknown tracker or code host (#129 AC12)', () => {
  const collector = fileURLToPath(new URL('../factory/bin/collect.mjs', import.meta.url));
  for (const [config, line] of [
    [{ tracker: { type: 'linear' } }, 'ERROR: tracker.type must be one of: github, fake, jira, gitlab, azure (it is "linear").'],
    [{ codeHost: { type: 'bitbucket' } }, 'ERROR: codeHost.type must be one of: github, gitlab, azure (it is "bitbucket").'],
  ]) {
    withDir((dir) => {
      mkdirSync(join(dir, 'factory'));
      writeFileSync(join(dir, 'factory', 'factory.config.json'), JSON.stringify(config));
      const env: NodeJS.ProcessEnv = { ...process.env, FACTORY_ROOT: dir, FACTORY_NO_GH: '1' };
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
  const { auth, contentType, ...req } = JSON.parse(fs.readFileSync(0, 'utf8'));
  st.log.push(contentType === undefined ? req : { ...req, contentType });
  st.auth = { auth };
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
const adf = (...paragraphs: string[]) => ({ type: 'doc', version: 1, content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) });
const issue = (key: string, fields: Record<string, unknown>) => ({ id: '1', key, fields });

/** Runs `use(tracker)` with the stub answering `answers`; returns `{ value, threw, log }`. */
function withJira(answers: unknown[], use: (t: Tracker) => unknown, { env = {}, cfg = JIRA_CFG }: { env?: Env; cfg?: unknown } = {}): { value: unknown; threw: unknown; log: unknown; auth: unknown } {
  return withDir((dir) => {
    const stub = join(dir, 'jira.cjs');
    const state = join(dir, 'state.json');
    writeFileSync(stub, `(${jiraStub})();\n`);
    writeFileSync(state, JSON.stringify({ log: [], answers }));
    const full: Env = { PATH: process.env.PATH, FACTORY_JIRA: stub, STUB_STATE: state, FACTORY_JIRA_EMAIL: PLANTED_EMAIL, FACTORY_JIRA_TOKEN: PLANTED_TOKEN, ...env };
    for (const [k, v] of Object.entries(full)) if (v === undefined) delete full[k];
    let value: unknown;
    let threw: unknown = null;
    try { value = use(jiraTracker(cfg, full)); } catch (e) { threw = e; }
    const st: unknown = JSON.parse(readFileSync(state, 'utf8'));
    return { value, threw, log: at(st, 'log'), auth: at(st, 'auth') };
  });
}

test('jira: readyTickets pages through the JQL search and maps keys, labels and ADF bodies (#374)', () => {
  const first = { status: 200, body: { issues: [issue('PROJ-7', { summary: 'Add a', description: adf('Do the thing.', 'Factory-Source: lesson-L1'), labels: ['factory'] })], nextPageToken: 'p2' } };
  const second = { status: 200, body: { issues: [issue('PROJ-9', { summary: 'Add c', description: null, labels: ['factory', 'factory:running'] })], isLast: true } };
  const r = withJira([first, second], (t) => t.readyTickets());
  assert.equal(r.threw, null);
  assert.deepEqual(r.auth, { auth: { user: 'FACTORY_JIRA_EMAIL', token: 'FACTORY_JIRA_TOKEN' } }, 'the request names the account variables, never their values');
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
  assert.equal(at(custom.log, 0, 'body', 'jql'), '(filter = 10001) AND statusCategory != Done ORDER BY key ASC');
});

test('jira: openTicketIds, ticket and ticketStatus read the issue by key (#374)', () => {
  const ids = withJira([{ status: 200, body: { issues: [issue('PROJ-7', {}), issue('PROJ-9', {})] } }], (t) => t.openTicketIds());
  assert.deepEqual(ids.value, ['PROJ-7', 'PROJ-9']);
  assert.deepEqual(at(ids.log, 0, 'body'), { jql: 'project = "PROJ" AND statusCategory != Done ORDER BY key ASC', fields: [], maxResults: 100 });
  const one = withJira([{ status: 200, body: issue('PROJ-7', { summary: 'Add a', description: adf('Body') }) }], (t) => t.ticket('PROJ-7'));
  assert.deepEqual(one.value, { id: 'PROJ-7', title: 'Add a', body: 'Body', url: `${JIRA_SITE}/browse/PROJ-7` });
  assert.deepEqual(one.log, [{ method: 'GET', url: `${JIRA_SITE}/rest/api/3/issue/PROJ-7?fields=summary,description,labels` }]);
  const status = (key: string) => ({ status: 200, body: issue('PROJ-7', { status: { statusCategory: { key } }, labels: ['factory'] }) });
  assert.deepEqual(withJira([status('indeterminate')], (t) => t.ticketStatus('PROJ-7')).value, { open: true, labels: ['factory'] });
  const done = withJira([status('done')], (t) => t.ticketStatus('PROJ-7'));
  assert.deepEqual(done.value, { open: false, labels: ['factory'] });
  assert.equal(at(done.log, 0, 'url'), `${JIRA_SITE}/rest/api/3/issue/PROJ-7?fields=status,labels`);
});

test('jira: findBySource keeps only a ticket whose body holds the exact Factory-Source line (#374)', () => {
  const near = issue('PROJ-3', { description: adf('Factory-Source: lesson-L10'), status: { statusCategory: { key: 'new' } } });
  const exact = issue('PROJ-4', { description: adf('Text', 'Factory-Source: lesson-L1'), status: { statusCategory: { key: 'done' } } });
  const r = withJira([{ status: 200, body: { issues: [near, exact] } }], (t) => t.findBySource('lesson-L1', 'all'));
  assert.deepEqual(r.value, { id: 'PROJ-4', open: false });
  assert.deepEqual(at(r.log, 0, 'body'), { jql: 'project = "PROJ" AND text ~ "\\"Factory-Source: lesson-L1\\"" ORDER BY key ASC', fields: ['description', 'status'], maxResults: 100 });
  const open = withJira([{ status: 200, body: { issues: [near] } }], (t) => t.findBySource('lesson-L1', 'open'));
  assert.equal(open.value, null);
  assert.ok(str(at(open.log, 0, 'body', 'jql')).includes(' AND statusCategory != Done ORDER BY'));
});

test('jira: a failed request is a HostError that names the status and never the account (#374)', () => {
  const echo = { errorMessages: [`Login failed for ${PLANTED_EMAIL} with ${PLANTED_TOKEN}`] };
  for (const [answer, says] of [
    [{ status: 401, body: echo }, 'HTTP 401'],
    [{ status: 404, body: { errorMessages: ['Issue does not exist'] } }, 'HTTP 404: Issue does not exist'],
    [{ error: 'ECONNREFUSED' }, 'ECONNREFUSED'],
    [{ raw: 'not json' }, 'no readable answer'],
    [{ exit: 3 }, 'the request did not run'],
  ] as const) {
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
  const choice = (jira: unknown) => hostChoice({ tracker: { type: 'jira', ...(jira === undefined ? {} : { jira }) } });
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'PROJ' }), { tracker: 'jira', codeHost: 'github', problems: [] });
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'PROJ', jql: 'project = PROJ AND labels = ready' }).problems, []);
  assert.deepEqual(choice(undefined).problems, ['tracker.jira must be an object with baseUrl and project when tracker.type is jira.']);
  const url = (v: string) => `tracker.jira.baseUrl must be the site's https address, such as https://example.atlassian.net, with no user, password, query or fragment (it is ${v}).`;
  assert.deepEqual(choice({ baseUrl: 'http://example.atlassian.net', project: 'PROJ' }).problems, [url('"http://example.atlassian.net"')]);
  assert.deepEqual(choice({ baseUrl: `https://${PLANTED_EMAIL.replace('@', '%40')}:${PLANTED_TOKEN}@example.atlassian.net`, project: 'PROJ' }).problems, [url('a URL with a user or password')]);
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'proj' }).problems, ['tracker.jira.project must be a Jira project key such as PROJ (it is "proj").']);
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'PROJ', jql: 'labels = x ORDER BY created' }).problems, ['tracker.jira.jql must be null or one line of JQL of at most 1000 characters, without ORDER BY (it is "labels = x ORDER BY created").']);
  assert.deepEqual(choice({ baseUrl: JIRA_SITE, project: 'PROJ', token: 'x' }).problems, ['tracker.jira has an unknown key "token"; it takes baseUrl, project, jql, trusted, transitions, issueType and subtaskType. The account comes from FACTORY_JIRA_EMAIL and FACTORY_JIRA_TOKEN.']);
  assert.throws(() => openTracker({ tracker: { type: 'jira' } }), { message: 'tracker.jira must be an object with baseUrl and project when tracker.type is jira.' });
});

test('jira: comments keep only the account id, and comment posts the markdown as ADF (#375)', () => {
  const author = (accountId: string) => ({ accountId, emailAddress: PLANTED_EMAIL, displayName: 'Ann Example' });
  const page = (comments: unknown[], total: number) => ({ status: 200, body: { comments, startAt: 0, total } });
  const c1 = { id: 10001, author: author('5b10ac8d82e05b22cc7d4ef5'), created: '2026-12-14T10:00:00.000+0000', body: adf('/factory approve') };
  const c2 = { id: 10002, author: author('712020:2a6f'), created: 'not a date', body: adf('Looks wrong') };
  const r = withJira([page([c1], 2), page([c2], 2)], (t) => t.comments('PROJ-7'));
  assert.deepEqual(r.value, [
    { id: '10001', body: '/factory approve', createdAt: '2026-12-14T10:00:00.000Z', author: '5b10ac8d82e05b22cc7d4ef5', role: null },
    { id: '10002', body: 'Looks wrong', createdAt: null, author: '712020:2a6f', role: null },
  ]);
  assert.ok(!JSON.stringify(r.value).includes(PLANTED_EMAIL) && !JSON.stringify(r.value).includes('Ann'), 'no email or name is kept');
  assert.deepEqual(items(r.log).map((q) => [at(q, 'method'), at(q, 'url')]), [
    ['GET', `${JIRA_SITE}/rest/api/3/issue/PROJ-7/comment?orderBy=created&maxResults=100&startAt=0`],
    ['GET', `${JIRA_SITE}/rest/api/3/issue/PROJ-7/comment?orderBy=created&maxResults=100&startAt=1`],
  ]);
  const body = ['**Factory** (job `PROJ-7-add-a`): needs a human.', '', '- run `npm test`', '- answer', '', '```sh', 'npm test', '```'].join(LF);
  const posted = withJira([{ status: 201, body: { id: '10003' } }], (t) => t.comment('PROJ-7', body));
  assert.equal(posted.threw, null);
  assert.deepEqual([at(posted.log, 0, 'method'), at(posted.log, 0, 'url')], ['POST', `${JIRA_SITE}/rest/api/3/issue/PROJ-7/comment`]);
  const doc = at(posted.log, 0, 'body', 'body');
  assert.deepEqual([at(doc, 'type'), at(doc, 'version'), items(at(doc, 'content')).map((n) => at(n, 'type'))], ['doc', 1, ['paragraph', 'bulletList', 'codeBlock']]);
  assert.deepEqual(items(at(doc, 'content', 0, 'content')).slice(0, 2), [{ type: 'text', text: 'Factory', marks: [{ type: 'strong' }] }, { type: 'text', text: ' (job ' }]);
  assert.deepEqual(at(doc, 'content', 2), { type: 'codeBlock', attrs: { language: 'sh' }, content: [{ type: 'text', text: 'npm test' }] });
  assert.equal(adfToText(doc), body, 'the factory reads its own comment back as it wrote it');
  const failed = withJira([{ status: 500, body: {} }], (t) => t.comment('PROJ-7', 'x'));
  assert.equal(failed.threw, null, 'a failed comment is not thrown, as with gh');
});

test('trustedComment: on Jira only listed account ids, and nothing when none are listed (#375)', () => {
  const jira = (trusted: unknown) => ({ tracker: { type: 'jira', trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'], jira: { baseUrl: JIRA_SITE, project: 'PROJ', ...(trusted === undefined ? {} : { trusted }) } } });
  const ann = { author: '5b10ac8d82e05b22cc7d4ef5', role: null };
  assert.equal(trustedComment(ann, jira(['5b10ac8d82e05b22cc7d4ef5'])), true);
  for (const cfg of [jira(undefined), jira([]), jira(['712020:2a6f'])]) assert.equal(trustedComment(ann, cfg), false);
  assert.equal(trustedComment({ author: null, role: 'OWNER' }, jira(['x'])), false, 'a role means nothing on Jira');
  const gh = { tracker: { type: 'github', trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'] } };
  assert.deepEqual([trustedComment({ role: 'MEMBER' }, gh), trustedComment({ role: 'NONE' }, gh), trustedComment({ role: 'MEMBER' }, { tracker: { trusted: [] } })], [true, false, false]);
  for (const odd of [[null, gh], [ann, null], [ann, {}], ['x', gh]] as const) assert.equal(trustedComment(odd[0], odd[1]), false);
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
  const cfg = (transitions: unknown) => ({ ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', ...(transitions ? { transitions } : {}) } } });
  const r = withJira([TRANSITIONS, { status: 204, body: null }, { status: 201, body: {} }], (t) => t.reopen('PROJ-7', 'Again'), { cfg: cfg({ reopen: 'reopen issue' }) });
  assert.equal(r.threw, null);
  assert.deepEqual(items(r.log).map((q) => [at(q, 'method'), str(at(q, 'url')).slice(JIRA_SITE.length), at(q, 'body') ?? null]), [
    ['GET', '/rest/api/3/issue/PROJ-7/transitions', null],
    ['POST', '/rest/api/3/issue/PROJ-7/transitions', { transition: { id: '21' } }],
    ['POST', '/rest/api/3/issue/PROJ-7/comment', { body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Again' }] }] } }],
  ]);
  const unnamed = withJira([TRANSITIONS, { status: 204, body: null }], (t) => t.reopen('PROJ-7', 'x'), { cfg: cfg(null) });
  assert.deepEqual(at(unnamed.log, 1, 'body'), { transition: { id: '11' } }, 'with no name, the first transition out of Done');
  const missing = withJira([TRANSITIONS], (t) => t.reopen('PROJ-7', 'x'), { cfg: cfg({ reopen: 'Back to work' }) });
  assert.ok(missing.threw instanceof HostError);
  assert.equal(missing.threw.err, 'Jira PROJ-7: No Jira transition named "Back to work" is available for this issue (available: "Start progress", "Reopen issue", "Done").');
  assert.equal(items(missing.log).length, 1, 'nothing is sent when no transition fits');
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
  assert.deepEqual(items(r.log).map((q) => [at(q, 'method'), str(at(q, 'url')).slice(JIRA_SITE.length)]), [
    ['GET', '/rest/api/3/issue/createmeta/PROJ/issuetypes'],
    ['POST', '/rest/api/3/issue'],
    ['POST', '/rest/api/3/issue'],
  ], 'the issue types are read once');
  const [sub, plain] = [at(r.log, 1, 'body', 'fields'), at(r.log, 2, 'body', 'fields')];
  assert.deepEqual([at(sub, 'project'), at(sub, 'summary'), at(sub, 'labels'), at(sub, 'issuetype'), at(sub, 'parent')], [{ key: 'PROJ' }, 'Billing page', ['factory'], { id: '10003' }, { key: 'PROJ-7' }]);
  assert.equal(adfToText(at(sub, 'description')), ['Do it.', '', '---', '', 'Part of PROJ-7.', 'Depends on PROJ-101'].join(LF), 'the body reads back with its dependencies in key syntax; the rule stands apart');
  assert.ok(isPlain(plain));
  assert.deepEqual([plain.issuetype, Object.hasOwn(plain, 'parent')], [{ id: '10002' }, false]);

  const named = withJira([ISSUE_TYPES, { status: 201, body: { key: 'PROJ-104' } }], (t) => t.create({ title: 'x', body: '', labels: [] }), { cfg: { ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', issueType: 'story' } } } });
  assert.deepEqual(at(named.log, 1, 'body', 'fields', 'issuetype'), { id: '10001' });
  const none = withJira([ISSUE_TYPES], (t) => t.create({ title: 'x', body: '', labels: [] }), { cfg: { ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', issueType: 'Bug' } } } });
  assert.equal(at(none.threw, 'err'), 'Jira create failed: The Jira project has no issue type named "Bug" (available: "Story", "Task").');
  assert.equal(items(none.log).length, 1, 'nothing is filed without a type');

  const edited = withJira([{ status: 204, body: null }], (t) => t.edit('PROJ-103', { title: 'New title', body: 'New **body**' }));
  assert.deepEqual(edited.log, [{ method: 'PUT', url: `${JIRA_SITE}/rest/api/3/issue/PROJ-103`, body: { fields: { summary: 'New title', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'New ' }, { type: 'text', text: 'body', marks: [{ type: 'strong' }] }] }] } } } }]);
  assert.ok(str(at(withJira([{ status: 400, body: { errors: { summary: 'Field required' } } }], (t) => t.edit('PROJ-1', { title: '', body: '' })).threw, 'err')).endsWith('HTTP 400: Field required'));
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
  const s = readJson(file);
  assert.deepEqual([at(s, 'tickets', 0, 'pulls'), at(s, 'tickets', 0, 'open')], [[url], false]);
  assert.deepEqual(items(at(s, 'calls')).map((c) => at(c, 'method')), ['linkPull', 'linkPull', 'resolve']);
  assert.deepEqual(at(s, 'calls', 2, 'args'), [7, { url }]);
  assert.equal(attempt(() => t.resolve(8, { url })).ok, false, 'an unknown ticket fails');
}, { next: 100, tickets: [ticketOf(7, '')], calls: [] }));

test('jira: linkPull adds one remote link per url, and resolve sends the done transition unless the ticket is done (#379)', () => {
  const url = 'https://github.com/o/r/pull/7';
  const link = withJira([{ status: 201, body: { id: 1 } }], (t) => { t.linkPull('PROJ-7', { url, number: 7, title: 'Add a (PROJ-7)' }); t.linkPull('PROJ-7', { url, number: 7, title: 'Add a (PROJ-7)' }); });
  const sent = { method: 'POST', url: `${JIRA_SITE}/rest/api/3/issue/PROJ-7/remotelink`, body: { globalId: `factory-pull:${url}`, object: { url, title: 'Add a (PROJ-7)' } } };
  assert.deepEqual(link.log, [sent, sent], 'the same globalId both times, so Jira keeps one link');
  const status = (key: string) => ({ status: 200, body: issue('PROJ-7', { status: { statusCategory: { key } }, labels: [] }) });
  const cfg = { ...JIRA_CFG, tracker: { type: 'jira', jira: { baseUrl: JIRA_SITE, project: 'PROJ', transitions: { done: 'done' } } } };
  const r = withJira([status('indeterminate'), TRANSITIONS, { status: 204, body: null }], (t) => t.resolve('PROJ-7', { url }), { cfg });
  assert.equal(r.threw, null);
  assert.deepEqual(items(r.log).map((q) => [at(q, 'method'), str(at(q, 'url')).slice(JIRA_SITE.length), at(q, 'body') ?? null]), [
    ['GET', '/rest/api/3/issue/PROJ-7?fields=status,labels', null],
    ['GET', '/rest/api/3/issue/PROJ-7/transitions', null],
    ['POST', '/rest/api/3/issue/PROJ-7/transitions', { transition: { id: '31' } }],
  ]);
  assert.equal(items(withJira([status('done')], (t) => t.resolve('PROJ-7', { url })).log).length, 1, 'a done ticket is left alone');
  const missing = withJira([status('new'), { status: 200, body: { transitions: [TRANSITIONS.body.transitions[0]] } }], (t) => t.resolve('PROJ-7', { url }));
  assert.equal(at(missing.threw, 'err'), 'Jira PROJ-7: No Jira transition to a status in the Done category is available for this issue (available: "Start progress").');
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
  let deep: Record<string, unknown> = { type: 'text', text: 'bottom' };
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
function withGlab(answers: unknown[], use: (t: Tracker, h: CodeHost) => unknown, cfg: unknown = { label: 'factory' }): { value: unknown; threw: unknown; log: unknown } {
  return withDir((dir) => {
    const stub = join(dir, 'glab.cjs');
    const state = join(dir, 'state.json');
    writeFileSync(stub, `(${glabStub})();\n`);
    writeFileSync(state, JSON.stringify({ log: [], answers }));
    const saved = { FACTORY_GLAB: process.env.FACTORY_GLAB, STUB_GLAB_STATE: process.env.STUB_GLAB_STATE, FACTORY_NO_GLAB: process.env.FACTORY_NO_GLAB };
    Object.assign(process.env, { FACTORY_GLAB: stub, STUB_GLAB_STATE: state });
    delete process.env.FACTORY_NO_GLAB;
    let value: unknown;
    let threw: unknown = null;
    try { value = use(gitlabTracker(cfg), gitlabCodeHost()); } catch (e) { threw = e; } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    const st: unknown = JSON.parse(readFileSync(state, 'utf8'));
    return { value, threw, log: at(st, 'log') };
  });
}
const glabIssue = (iid: number, more: Record<string, unknown> = {}) => ({ iid, title: `T${iid}`, description: 'Do it.', labels: ['factory'], state: 'opened', web_url: `https://gitlab.example/o/r/-/issues/${iid}`, ...more });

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
  assert.equal(r.threw, null, String(at(r.threw, 'stack')));
  const [ready, one, notes, filed, , , , , found] = items(r.value);
  assert.deepEqual(ready, [{ id: 7, title: 'T7', body: 'Do it.', labels: ['factory'] }, { id: 9, title: 'T9', body: '', labels: ['factory', 'factory:running'] }]);
  assert.deepEqual(one, { id: 7, title: 'T7', body: 'Do it.', url: 'https://gitlab.example/o/r/-/issues/7' });
  assert.deepEqual(items(notes).map((c) => [at(c, 'id'), at(c, 'author'), at(c, 'role')]), [[2, 'ann', 'MEMBER'], [3, 'bob', 'NONE'], [4, 'eve', 'NONE']], 'system notes are dropped; only members count');
  assert.deepEqual(items(notes).map((c) => trustedComment(c, { tracker: { trusted: ['OWNER', 'MEMBER', 'COLLABORATOR'] } })), [true, false, false]);
  assert.deepEqual(filed, { id: 12, url: 'https://gitlab.example/o/r/-/issues/12' });
  assert.deepEqual(found, { id: 6, open: false }, 'only an exact source line counts');
  assert.deepEqual(items(r.log).map((c) => [items(at(c, 'args')).slice(0, 4).join(' '), at(c, 'body')]), [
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
  assert.deepEqual(items(at(r.log, 0, 'args')).slice(4), ['-f', 'state=opened', '-f', 'per_page=100', '-f', 'labels=factory', '--paginate']);
  assert.deepEqual(items(at(r.log, 11, 'args')).slice(4), ['-f', 'search=Factory-Source: lesson-L1', '-f', 'in=description', '-f', 'state=all', '-f', 'per_page=100']);
  const failed = withGlab([{ code: 1, stderr: 'glab: 404 Not Found (HTTP 404)\nmore' }, { code: 1 }], (t) => [attempt(() => t.ticket(8)), t.comment(8, 'x')]);
  assert.deepEqual(failed.value, [{ ok: false, err: 'glab: 404 Not Found (HTTP 404)' }, undefined], 'a failed comment is swallowed, as on GitHub');
});

test('gitlab: the code host opens, reads, merges at the pinned head, watches the pipeline and closes merge requests (#131)', () => {
  const sha = 'a'.repeat(40);
  const mr = (more?: Record<string, unknown>) => ({ iid: 4, state: 'opened', sha, draft: false, has_conflicts: false, detailed_merge_status: 'mergeable', web_url: 'https://gitlab.example/o/r/-/merge_requests/4', ...more });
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
  assert.equal(r.threw, null, String(at(r.threw, 'stack')));
  const [opened, , view, , , , unread] = items(r.value);
  assert.deepEqual(opened, { url: 'https://gitlab.example/o/r/-/merge_requests/4', number: 4 });
  assert.deepEqual(view, { state: 'OPEN', headRefOid: sha, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: '', statusCheckRollup: [{ name: 'pipeline 9', status: 'IN_PROGRESS' }] });
  assert.equal(unread, null, 'a failed read is null, as gh pr view is');
  assert.deepEqual(items(r.log).map((c) => [items(at(c, 'args')).slice(0, 4).join(' '), at(c, 'body')]), [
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
  assert.deepEqual(at(refused.log, 0, 'body'), { sha, should_remove_source_branch: false, squash: false, merge_commit_message: 'm' });
});

test('gitlabPullView maps a merge request onto the merge rules, and an unknown status waits for a person (#131)', () => {
  const sha = 'b'.repeat(40);
  const decide = (mr: Record<string, unknown>) => decideHostMerge(gitlabPullView({ state: 'opened', sha, has_conflicts: false, ...mr }), sha, 'merge', { now: Date.now(), since: null }).next;
  assert.equal(decide({ detailed_merge_status: 'mergeable', head_pipeline: { status: 'success' } }), 'merge');
  assert.equal(decide({ detailed_merge_status: 'checking' }), 'merge');
  assert.equal(decide({ detailed_merge_status: 'ci_still_running', head_pipeline: { id: 3, status: 'pending' } }), 'pending');
  for (const detail of ['not_approved', 'requested_changes', 'discussions_not_resolved', 'ci_must_pass', 'something_new']) assert.equal(decide({ detailed_merge_status: detail }), 'wait', detail);
  assert.equal(decide({ detailed_merge_status: 'ci_must_pass', head_pipeline: { status: 'failed' } }), 'wait');
  assert.equal(decide({ detailed_merge_status: 'ci_must_pass', head_pipeline: { status: 'manual' } }), 'wait', 'a manual pipeline needs a person');
  const rule = (mr: Record<string, unknown>) => dig(decideHostMerge(gitlabPullView({ state: 'opened', sha, ...mr }), sha, 'merge', {}), 'rule');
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

// A merge request's notes as GitLab returns them (#506): a system note, a general note, a discussion reply, diff notes
// on a new line, on a removed line and on an image, the last by a project access token's bot user.
const NOTES = [
  { id: 1, type: null, system: true, body: 'added 1 commit', author: { username: 'ann' }, created_at: '2026-01-01T00:00:00Z' },
  { id: 2, type: null, system: false, body: 'Please reuse formatDate from utils here.', author: { username: 'ann' }, created_at: '2026-01-02T00:00:00Z' },
  { id: 3, type: 'DiscussionNote', system: false, body: 'Why is the retry count three and not five?', author: { username: 'bob' }, created_at: '2026-01-03T00:00:00Z' },
  { id: 4, type: 'DiffNote', system: false, body: 'This should throw instead of returning null.', author: { username: 'ann' }, created_at: '2026-01-04T00:00:00Z', position: { new_path: 'src/a.js', old_path: 'src/a.js', new_line: 12, old_line: null, position_type: 'text' } },
  { id: 5, type: 'DiffNote', system: false, body: 'Removing this line breaks the CLI help text.', author: { username: 'bob' }, created_at: '2026-01-05T00:00:00Z', position: { new_path: 'src/b.js', old_path: 'src/b.js', new_line: null, old_line: 7, position_type: 'text' } },
  { id: 6, type: 'DiffNote', system: false, body: 'This image is the wrong size for the docs page.', author: { username: 'project_42_bot_0123456789abcdef0123456789abcdef' }, created_at: '2026-01-06T00:00:00Z', position: { new_path: 'docs/x.png', old_path: 'docs/x.png', new_line: null, old_line: null, position_type: 'image' } },
] as const;
const EMPTY_FEEDBACK = { comments: [], reviews: [], lines: [] };

test('gitlabPullFeedback shapes merge request notes as GitHub comments and line comments, leaving out system notes (#506)', () => {
  const [, n2, n3, n4, n5, n6] = NOTES;
  assert.deepStrictEqual(gitlabPullFeedback(NOTES), {
    comments: [
      { id: 2, body: n2.body, createdAt: n2.created_at, author: { login: 'ann', type: 'User' } },
      { id: 3, body: n3.body, createdAt: n3.created_at, author: { login: 'bob', type: 'User' } },
    ],
    reviews: [],
    lines: [
      { id: 4, body: n4.body, created_at: n4.created_at, path: 'src/a.js', line: 12, user: { login: 'ann', type: 'User' } },
      { id: 5, body: n5.body, created_at: n5.created_at, path: 'src/b.js', line: 7, user: { login: 'bob', type: 'User' } },
      { id: 6, body: n6.body, created_at: n6.created_at, path: 'docs/x.png', line: null, user: { login: n6.author.username, type: 'Bot' } },
    ],
  });
  assert.deepStrictEqual(gitlabPullFeedback([]), EMPTY_FEEDBACK);
  assert.deepStrictEqual(gitlabPullFeedback([n4, n5]).lines.map((l) => l.id), [4, 5], 'two of one kind keep input order');
});

test('gitlabPullFeedback knows only an access token bot user as a bot, and an author with no user name is null (#506)', () => {
  const typeOf = (author: unknown) => gitlabPullFeedback([{ id: 1, body: 'b', created_at: 't', author }]).comments[0]?.author;
  for (const bot of ['project_42_bot_0123456789abcdef0123456789abcdef', 'group_3_bot_0123456789abcdef0123456789abcdef1', 'project_7_bot', 'PROJECT_7_BOT2']) assert.equal(typeOf({ username: bot })?.type, 'Bot', bot);
  for (const user of ['project_bot', 'ann', 'project_7_botany', 'project_7_bot_']) assert.equal(typeOf({ username: user })?.type, 'User', user);
  for (const none of [{ username: '' }, 'ann', undefined, null, { username: 5 }]) assert.equal(typeOf(none), null, JSON.stringify(none));
});

test('gitlabPullFeedback never throws: junk gives empty lists, a system diff note is left out, a bad position gives null (#506)', () => {
  for (const junk of [null, [null], 'x', {}, [5, 'x', [], true], undefined, 0, -1, NaN]) assert.deepStrictEqual(gitlabPullFeedback(junk), EMPTY_FEEDBACK, String(junk));
  assert.deepStrictEqual(gitlabPullFeedback([{ id: 8, type: 'DiffNote', system: true, body: 'b', created_at: 't', author: { username: 'ann' }, position: { new_path: 'a.js', new_line: 1 } }]), EMPTY_FEEDBACK);
  const note = (position: unknown) => [{ id: 9, type: 'DiffNote', body: 'b', created_at: 't', author: { username: 'ann' }, position }];
  assert.deepStrictEqual(gitlabPullFeedback(note('x')).lines, [{ id: 9, body: 'b', created_at: 't', path: null, line: null, user: { login: 'ann', type: 'User' } }]);
  assert.deepStrictEqual(gitlabPullFeedback(note({ new_path: 5, old_path: 'c.js', new_line: '12', old_line: 4 })).lines.map((l) => [l.path, l.line]), [['c.js', 4]]);
  assert.deepStrictEqual(gitlabPullFeedback(note({ new_line: Number.MAX_SAFE_INTEGER + 1, old_line: 0 })).lines.map((l) => l.line), [0], 'only a safe integer is a line');
  // A path goes into pr-comments.md inside backticks and into a recorded mistake, so one that could break either is not a path.
  const pathOf = (position: unknown) => gitlabPullFeedback(note(position)).lines[0]?.path;
  assert.equal(pathOf({ new_path: 'a'.repeat(300) }), 'a'.repeat(300), 'a path of 300 characters is kept');
  for (const bad of ['a'.repeat(301), 'a\nb.js', 'a\rb.js', 'a\tb.js', 'a\u0000b.js', 'a\u007fb.js', 'a`b.js', '']) {
    assert.equal(pathOf({ new_path: bad }), null, JSON.stringify(bad));
    assert.equal(pathOf({ new_path: bad, old_path: 'c.js' }), 'c.js', `the old side stands in for ${JSON.stringify(bad)}`);
  }
  // 1000 seeded random notes built from the fields GitLab sends and odd values in their place.
  const random = seededRandom(506);
  const pick = <T,>(values: readonly T[]) => values[randomIndex(random, values.length)];
  const odd = [null, undefined, '', 'x', 0, -1, NaN, 1.5, true, [], {}, [null]];
  for (let i = 0; i < 1000; i += 1) {
    const n = { id: pick([i, ...odd]), type: pick(['DiffNote', 'DiscussionNote', ...odd]), system: pick([true, false, ...odd]), body: pick(['text', ...odd]), created_at: pick(['t', ...odd]), author: pick([{ username: 'ann' }, { username: pick(odd) }, ...odd]), position: pick([{ new_path: pick(['a', ...odd]), old_path: pick(['b', ...odd]), new_line: pick([1, ...odd]), old_line: pick([2, ...odd]) }, ...odd]) };
    const out = gitlabPullFeedback(pick([[n], [n, n], n]));
    assert.deepStrictEqual(out.reviews, []);
    assert.ok(out.comments.length + out.lines.length <= 2, 'never more entries than notes');
    for (const l of out.lines) assert.ok(l.line === null || Number.isSafeInteger(l.line));
  }
});

test('gitlab notes pass through the unchanged pullFeedback filter: people kept, the token bot and system note left out (#506)', () => {
  const kept = pullFeedback(gitlabPullFeedback(NOTES), DEFAULT_CONFIG);
  assert.deepStrictEqual(kept.map((e) => [e.id, e.kind]), [['2', 'comment'], ['3', 'comment'], ['4', 'line'], ['5', 'line']]);
  assert.deepStrictEqual(kept.filter((e) => e.kind === 'line').map((e) => [e.path, e.line]), [['src/a.js', 12], ['src/b.js', 7]]);
});

test('gitlab: the code host reads a merge request\'s notes as pull request feedback (#506)', () => {
  const r = withGlab([{ out: NOTES }], (_, host) => host.pullFeedback(12));
  assert.equal(r.threw, null, String(at(r.threw, 'stack')));
  assert.deepStrictEqual(r.value, gitlabPullFeedback(NOTES));
  assert.deepStrictEqual(items(r.log).map((c) => at(c, 'args')), [['api', '-X', 'GET', 'projects/:id/merge_requests/12/notes', '-f', 'sort=asc', '-f', 'order_by=created_at', '-f', 'per_page=100', '--paginate']]);
  const failed = withGlab([{ code: 1, stderr: 'glab: 404 Not Found (HTTP 404)' + LF + 'more' }], (_, host) => host.pullFeedback(12));
  assert.ok(failed.threw instanceof HostError);
  assert.equal(failed.threw.err, 'glab: 404 Not Found (HTTP 404)');
  const off = withGlab([{ out: NOTES }], (_, host) => { process.env.FACTORY_NO_GLAB = '1'; return host.pullFeedback(12); });
  assert.ok(off.threw instanceof HostError);
  assert.deepStrictEqual(off.log, []);
  assert.equal(azureCodeHost(AZ_CFG, {}).pullFeedback(12), null, 'Azure DevOps still answers none');
});

// ---------------------------------------------------------------- Azure DevOps, through a stub request

const AZ_ORG = 'https://dev.azure.com/acme';
const AZ_CFG = { label: 'factory', tracker: { type: 'azure' }, codeHost: { type: 'azure' }, azure: { organization: `${AZ_ORG}/`, project: 'Shop App', repository: 'shop' } };
const AZ_TYPES = { status: 200, body: { value: [
  { name: 'Task', states: [{ name: 'To Do', category: 'Proposed' }, { name: 'Doing', category: 'InProgress' }, { name: 'Done', category: 'Completed' }, { name: 'Removed', category: 'Removed' }] },
  { name: 'Bug', states: [{ name: 'New', category: 'Proposed' }, { name: 'Closed', category: 'Completed' }] },
] } };
const azItem = (id: number, more: Record<string, unknown> = {}) => ({ id, fields: { 'System.Title': `T${id}`, 'System.Description': 'Do it.', 'System.Tags': 'factory', 'System.State': 'To Do', 'System.WorkItemType': 'Task', ...more } });
const AZ_PLANTED = ['pat', 'x'.repeat(20)].join('-');

/** Runs use(tracker, codeHost) against the stub request (the Jira stub, which plays any REST service). */
function withAzure(answers: unknown[], use: (t: Tracker, h: CodeHost) => unknown, cfg: unknown = AZ_CFG): { value: unknown; threw: unknown; log: unknown; auth: unknown } {
  return withDir((dir) => {
    const stub = join(dir, 'azure.cjs');
    const state = join(dir, 'state.json');
    writeFileSync(stub, `(${jiraStub})();\n`);
    writeFileSync(state, JSON.stringify({ log: [], answers }));
    const env: Env = { PATH: process.env.PATH, FACTORY_AZURE: stub, STUB_STATE: state, FACTORY_AZURE_TOKEN: AZ_PLANTED };
    let value: unknown;
    let threw: unknown = null;
    try { value = use(azureTracker(cfg, env), azureCodeHost(cfg, env)); } catch (e) { threw = e; }
    const st: unknown = JSON.parse(readFileSync(state, 'utf8'));
    return { value, threw, log: at(st, 'log'), auth: at(st, 'auth') };
  });
}
const azPath = (q: unknown) => str(at(q, 'url')).slice(AZ_ORG.length);

test('azure: the tracker queries work items by tag and open state, trusts listed user ids, and files, tags, reopens, links and resolves (#132)', () => {
  const ann = '6f1c7b5e-0d2a-4c3b-9e8f-1a2b3c4d5e6f';
  const cfg = { ...AZ_CFG, azure: { ...AZ_CFG.azure, trusted: [ann.toUpperCase()] } };
  const r = withAzure([
    AZ_TYPES,
    { status: 200, body: { workItems: [{ id: 7 }, { id: 9 }] } },
    { status: 200, body: { value: [azItem(7), azItem(9, { 'System.Description': '<div>Line one</div><div>Depends on #7 &amp; more</div>', 'System.Tags': 'factory; factory:running' })] } },
    { status: 200, body: { comments: [
      { id: 1, text: '/factory approve', format: 'markdown', createdBy: { id: ann, uniqueName: 'ann@example.com' }, createdDate: '2026-01-01T00:00:00Z' },
      { id: 2, text: '<p>/factory approve</p>', createdBy: { id: 'other' }, createdDate: '2026-01-02T00:00:00Z' },
      { id: 3, text: 'gone', isDeleted: true, createdBy: { id: ann } },
    ], continuationToken: null } },
    { status: 200, body: { id: 12 } },
    { status: 200, body: azItem(7) },
    { status: 200, body: {} },
    { status: 200, body: azItem(7, { 'System.State': 'Done' }) },
    { status: 200, body: {} },
    { status: 200, body: {} },
    { status: 200, body: { ...azItem(7), relations: [] } },
    { status: 200, body: {} },
    { status: 200, body: { ...azItem(7), relations: [{ rel: 'Hyperlink', url: 'https://pr/1' }] } },
    { status: 200, body: azItem(7, { 'System.State': 'Doing' }) },
    { status: 200, body: azItem(7, { 'System.State': 'Doing' }) },
    { status: 200, body: {} },
    { status: 200, body: azItem(7, { 'System.State': 'Done' }) },
  ], (t) => [
    t.readyTickets(),
    t.comments(7),
    t.create({ title: 'Child', body: 'B', labels: ['factory'], parent: 7 }),
    t.addLabel(7, 'factory:running'),
    t.reopen(7, 'again'),
    t.linkPull(7, { url: 'https://pr/1' }),
    t.linkPull(7, { url: 'https://pr/1' }),
    untyped(t.resolve, 7, {}),
    untyped(t.resolve, 7, {}),
  ], cfg);
  assert.equal(r.threw, null, String(at(r.threw, 'stack')));
  assert.deepEqual(r.auth, { auth: { user: null, token: 'FACTORY_AZURE_TOKEN' } });
  assert.deepEqual([at(r.log, 4, 'contentType'), at(r.log, 6, 'contentType'), at(r.log, 1, 'contentType')], ['application/json-patch+json', 'application/json-patch+json', undefined], 'work item writes are JSON patches');
  const [ready, notes, filed] = items(r.value);
  assert.deepEqual(ready, [
    { id: 7, title: 'T7', body: 'Do it.', labels: ['factory'] },
    { id: 9, title: 'T9', body: `Line one${LF}Depends on #7 & more`, labels: ['factory', 'factory:running'] },
  ]);
  assert.deepEqual(items(notes).map((n) => [at(n, 'id'), at(n, 'body'), at(n, 'author'), at(n, 'role')]), [['1', '/factory approve', ann, null], ['2', '/factory approve', 'other', null]], 'a deleted comment is dropped, and no name or email is kept');
  assert.deepEqual(items(notes).map((n) => trustedComment(n, cfg)), [true, false], 'only a listed user id is trusted');
  assert.deepEqual(filed, { id: 12, url: `${AZ_ORG}/Shop%20App/_workitems/edit/12` });
  const wiql = at(r.log, 1, 'body', 'query');
  assert.equal(wiql, "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Tags] CONTAINS 'factory' AND [System.State] NOT IN ('Done', 'Removed', 'Closed') ORDER BY [System.Id] ASC");
  assert.deepEqual(items(r.log).map((q) => `${String(at(q, 'method'))} ${azPath(q)}`), [
    'GET /Shop%20App/_apis/wit/workitemtypes?api-version=7.1',
    'POST /Shop%20App/_apis/wit/wiql?api-version=7.1',
    'POST /Shop%20App/_apis/wit/workitemsbatch?api-version=7.1',
    'GET /Shop%20App/_apis/wit/workitems/7/comments?api-version=7.1-preview.4&order=asc&$top=200',
    'POST /Shop%20App/_apis/wit/workitems/$Task?api-version=7.1',
    'GET /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
    'PATCH /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
    'GET /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
    'PATCH /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
    'POST /Shop%20App/_apis/wit/workitems/7/comments?format=markdown&api-version=7.1-preview.4',
    'GET /Shop%20App/_apis/wit/workitems/7?api-version=7.1&$expand=relations',
    'PATCH /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
    'GET /Shop%20App/_apis/wit/workitems/7?api-version=7.1&$expand=relations',
    'GET /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
    'GET /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
    'PATCH /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
    'GET /Shop%20App/_apis/wit/workitems/7?api-version=7.1',
  ], 'the second link and the second resolve only read');
  assert.deepEqual(at(r.log, 4, 'body'), [
    { op: 'add', path: '/fields/System.Title', value: 'Child' },
    { op: 'add', path: '/fields/System.Description', value: 'B' },
    { op: 'add', path: '/multilineFieldsFormat/System.Description', value: 'Markdown' },
    { op: 'add', path: '/fields/System.Tags', value: 'factory' },
    { op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Hierarchy-Reverse', url: `${AZ_ORG}/_apis/wit/workItems/7` } },
  ]);
  assert.deepEqual(at(r.log, 6, 'body'), [{ op: 'add', path: '/fields/System.Tags', value: 'factory; factory:running' }]);
  assert.deepEqual(at(r.log, 8, 'body'), [{ op: 'add', path: '/fields/System.State', value: 'To Do' }], 'reopen takes the first Proposed state');
  assert.deepEqual(at(r.log, 11, 'body'), [{ op: 'add', path: '/relations/-', value: { rel: 'Hyperlink', url: 'https://pr/1', attributes: { comment: 'Pull request' } } }]);
  assert.deepEqual(at(r.log, 15, 'body'), [{ op: 'add', path: '/fields/System.State', value: 'Done' }], 'resolve takes the first Completed state');

  const off = withAzure([], (t) => attempt(() => t.ticket(1)), AZ_CFG);
  assert.equal(at(off.value, 'ok'), false);
  const bare = azureTracker(AZ_CFG, { PATH: process.env.PATH });
  assert.equal(bare.enabled, false);
  assert.equal(dig(attempt(() => bare.ticket(1)), 'err'), 'Azure DevOps is not set up: set FACTORY_AZURE_TOKEN in the environment');
  const failed = withAzure([{ status: 404, body: { message: `TF401232: Work item 8 does not exist. ${AZ_PLANTED}` } }], (t) => attempt(() => t.ticket(8)));
  assert.equal(at(failed.value, 'err'), 'Azure DevOps GET /Shop%20App/_apis/wit/workitems/8?api-version=7.1 failed: HTTP 404: TF401232: Work item 8 does not exist. [redacted]');
});

test('azure: the code host opens, reads with its policies, completes at the pinned head and abandons pull requests (#132)', () => {
  const sha = 'd'.repeat(40);
  const pr = (more?: Record<string, unknown>) => ({ pullRequestId: 5, status: 'active', mergeStatus: 'succeeded', isDraft: false, lastMergeSourceCommit: { commitId: sha }, repository: { project: { id: 'p-1' } }, reviewers: [], ...more });
  const build = (status: string) => ({ status, configuration: { isBlocking: true, isEnabled: true, type: { displayName: 'Build' } }, context: { buildDefinitionName: 'ci' } });
  const long = 'x'.repeat(5000);
  const r = withAzure([
    { status: 201, body: pr() },
    { status: 200, body: pr() },
    { status: 200, body: pr() },
    { status: 200, body: { value: [build('running')] } },
    { status: 200, body: {} },
    { status: 200, body: pr({ status: 'completed' }) },
    { status: 200, body: { value: [] } },
    { status: 200, body: {} },
  ], (_, h) => [
    h.openPull({ head: 'factory/x', base: 'main', title: 'Add a (#7)', body: long }),
    h.updatePull(5, { body: 'new' }),
    h.pull(5),
    h.merge(5, { method: 'squash', head: sha, body: 'msg' }),
    h.closePull(5),
  ]);
  assert.equal(r.threw, null, String(at(r.threw, 'stack')));
  const [opened, , view] = items(r.value);
  assert.deepEqual(opened, { url: `${AZ_ORG}/Shop%20App/_git/shop/pullrequest/5`, number: 5 });
  assert.deepEqual(view, { state: 'OPEN', headRefOid: sha, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: '', statusCheckRollup: [{ name: 'ci', status: 'IN_PROGRESS' }] });
  assert.deepEqual(items(r.log).map((q) => `${String(at(q, 'method'))} ${azPath(q)}`), [
    'POST /Shop%20App/_apis/git/repositories/shop/pullrequests?api-version=7.1',
    'PATCH /Shop%20App/_apis/git/repositories/shop/pullrequests/5?api-version=7.1',
    'GET /Shop%20App/_apis/git/repositories/shop/pullrequests/5?api-version=7.1',
    `GET /Shop%20App/_apis/policy/evaluations?artifactId=${encodeURIComponent('vstfs:///CodeReview/CodeReviewId/p-1/5')}&api-version=7.1-preview.1`,
    'PATCH /Shop%20App/_apis/git/repositories/shop/pullrequests/5?api-version=7.1',
    'GET /Shop%20App/_apis/git/repositories/shop/pullrequests/5?api-version=7.1',
    `GET /Shop%20App/_apis/policy/evaluations?artifactId=${encodeURIComponent('vstfs:///CodeReview/CodeReviewId/p-1/5')}&api-version=7.1-preview.1`,
    'PATCH /Shop%20App/_apis/git/repositories/shop/pullrequests/5?api-version=7.1',
  ]);
  const sent = at(r.log, 0, 'body');
  assert.deepEqual([at(sent, 'sourceRefName'), at(sent, 'targetRefName'), str(at(sent, 'description')).length], ['refs/heads/factory/x', 'refs/heads/main', 4000]);
  assert.ok(str(at(sent, 'description')).endsWith('(cut: Azure Repos keeps 4000 characters)'));
  assert.deepEqual(at(r.log, 4, 'body'), { status: 'completed', lastMergeSourceCommit: { commitId: sha }, completionOptions: { mergeStrategy: 'squash', mergeCommitMessage: 'msg', deleteSourceBranch: false, transitionWorkItems: false } });
  assert.deepEqual(at(r.log, 7, 'body'), { status: 'abandoned' });
  const refused = withAzure([{ status: 409, body: { message: 'TF401181: The pull request cannot be completed.' } }], (_, h) => attempt(() => h.merge(5, { method: 'merge', head: sha, body: 'm' })));
  assert.match(str(at(refused.value, 'err')), /HTTP 409: TF401181/);
  assert.equal(at(refused.log, 0, 'body', 'completionOptions', 'mergeStrategy'), 'noFastForward');
  assert.equal(withAzure([{ status: 500, body: null }], (_, h) => h.pull(5)).value, null, 'a failed read is null, as gh pr view is');
});

test('azurePullView maps a pull request and its blocking policies onto the merge rules (#132)', () => {
  const sha = 'e'.repeat(40);
  const policy = (type: string, status: string, more: Record<string, unknown> = {}) => ({ status, configuration: { isBlocking: true, isEnabled: true, type: { displayName: type } }, ...more });
  const decide = (pr: Record<string, unknown>, evals: unknown[] = []) => decideHostMerge(azurePullView({ status: 'active', lastMergeSourceCommit: { commitId: sha }, mergeStatus: 'succeeded', ...pr }, evals), sha, 'merge', { now: Date.now(), since: null });
  assert.equal(decide({}).next, 'merge');
  assert.equal(decide({}, [policy('Build', 'approved'), policy('Minimum number of reviewers', 'approved')]).next, 'merge');
  assert.equal(decide({}, [policy('Build', 'queued')]).next, 'pending');
  assert.equal(dig(decide({}, [policy('Build', 'rejected')]), 'rule'), 'host-blocked');
  assert.deepEqual(dig(decide({}, [policy('Minimum number of reviewers', 'queued')]), 'blockers'), ['a required review']);
  assert.deepEqual(dig(decide({ reviewers: [{ vote: -10 }] }), 'blockers'), ['changes requested by a reviewer']);
  assert.equal(dig(decide({}, [policy('Comment requirements', 'rejected')]), 'rule'), 'host-blocked');
  assert.equal(decide({}, [policy('Build', 'rejected', { configuration: { isBlocking: false, isEnabled: true, type: { displayName: 'Build' } } })]).next, 'merge', 'an optional policy does not block');
  assert.equal(decide({ mergeStatus: 'queued' }).next, 'merge', 'still working out mergeability reads as UNKNOWN');
  assert.equal(dig(decide({ mergeStatus: 'failure' }), 'rule'), 'host-blocked');
  assert.equal(dig(decide({ isDraft: true }), 'rule'), 'host-draft');
  assert.equal(dig(decide({ mergeStatus: 'conflicts' }), 'rule'), 'host-conflict');
  assert.equal(dig(decide({ status: 'abandoned' }), 'rule'), 'host-closed');
  assert.equal(dig(decide({ status: 'completed' }), 'merged'), true);
  assert.equal(decide({ lastMergeSourceCommit: { commitId: 'f'.repeat(40) } }).next, 'head-moved');
  for (const odd of [null, [], 'x']) assert.equal(azurePullView(odd, []), null);
});

test('azure: config check, WIQL, HTML text and state picking (#132)', () => {
  assert.deepEqual(azureConfigProblems({ azure: { organization: 'https://dev.azure.com/acme', project: 'Shop' } }), []);
  assert.deepEqual(azureConfigProblems({ azure: { organization: 'https://dev.azure.com/acme', project: 'Shop' } }, { codeHost: true }), ['azure.repository must be the repository\'s name when codeHost.type is azure (it is null).']);
  assert.deepEqual(azureConfigProblems({}), ['azure must be an object with organization and project when tracker.type or codeHost.type is azure.']);
  const userUrl = ['https://me:', 'secret@dev.azure.com/acme'].join('');
  assert.deepEqual(azureConfigProblems({ azure: { organization: userUrl, project: 'S', trusted: ['ann'], states: { done: 5 }, colour: 1 } }), [
    'azure.organization must be the organization\'s https address, such as https://dev.azure.com/acme, with no user, password, query or fragment (it is a URL with a user or password).',
    'azure.trusted must be a list of Azure DevOps user ids, such as ["6f1c7b5e-0d2a-4c3b-9e8f-1a2b3c4d5e6f"] (it is ["ann"]).',
    'azure.states must be an object with reopen and done, each null or a state name of at most 100 characters (it is {"done":5}).',
    'azure has an unknown key "colour"; it takes organization, project, repository, trusted, workItemType, states. The account comes from FACTORY_AZURE_TOKEN.',
  ]);
  assert.deepEqual(hostChoice({ codeHost: { type: 'azure' } }).problems, ['azure must be an object with organization and project when tracker.type or codeHost.type is azure.']);
  assert.equal(azureQueries("it's", []).ready, "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Tags] CONTAINS 'it''s' ORDER BY [System.Id] ASC");
  assert.equal(azureQueries('factory', ['Done']).source('lesson-L1', 'all'), "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Description] CONTAINS WORDS 'lesson-L1' ORDER BY [System.Id] ASC");
  assert.equal(azureText('<p>A &lt;b&gt; &#65;&#x42;</p><ul><li>one</li><li>two</li></ul><br/>end'), `A <b> AB${LF}- one${LF}- two${LF}${LF}end`);
  assert.equal(azureText('Paths under <root> stay.\r\nFactory-Source: k'), `Paths under <root> stay.${LF}Factory-Source: k`, 'markdown is kept as written');
  assert.equal(azureText('<p>x</p>', 'markdown'), '<p>x</p>');
  assert.equal(azureText(null), '');
  const states = AZ_TYPES.body.value[0]?.states;
  assert.deepEqual(pickAzureState(states, { name: null, category: 'Completed' }), { name: 'Done' });
  assert.deepEqual(pickAzureState(states, { name: 'doing', category: 'Completed' }), { name: 'Doing' });
  assert.deepEqual(pickAzureState([], { name: null, category: 'Proposed' }), { problem: 'The work item type has no state in the Proposed category (available: none).' });
  assert.deepEqual(pickAzureState(states, { name: 'Shipped' }), { problem: 'The work item type has no state named "Shipped" (available: "To Do", "Doing", "Done", "Removed").' });
});

test('rest-request sends basic auth only from FACTORY_ variables, with the content type asked for, and refuses redirects (#132)', async () => {
  const { createServer } = await import('node:http');
  const seen: { method: string | undefined; auth: string | undefined; type: string | null; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, auth: req.headers.authorization, type: req.headers['content-type'] ?? null, body });
      if (req.url === '/away') { res.writeHead(302, { Location: 'http://127.0.0.1:1/' }); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', () => done()); });
  const address = server.address();
  assert.ok(address !== null && typeof address === 'object');
  const site = `http://127.0.0.1:${address.port}`;
  const script = fileURLToPath(new URL('../factory/lib/rest-request.mts', import.meta.url));
  const run = (req: Record<string, unknown>) => new Promise<unknown>((done) => {
    const child = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, FACTORY_AZURE_TOKEN: AZ_PLANTED, OTHER_SECRET: 'nope' } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.on('close', () => done(JSON.parse(out)));
    child.stdin.end(JSON.stringify(req));
  });
  try {
    assert.deepEqual(await run({ method: 'PATCH', url: `${site}/x`, body: [{ op: 'add' }], contentType: 'application/json-patch+json', auth: { user: null, token: 'FACTORY_AZURE_TOKEN' } }), { status: 200, body: { ok: true } });
    assert.deepEqual(await run({ method: 'GET', url: `${site}/y`, auth: { user: 'OTHER_SECRET', token: 'FACTORY_AZURE_TOKEN' } }), { status: 200, body: { ok: true } });
    assert.ok(at(await run({ method: 'GET', url: `${site}/away`, auth: { token: 'FACTORY_AZURE_TOKEN' } }), 'error'));
    const basic = (s: string) => `Basic ${Buffer.from(s).toString('base64')}`;
    assert.deepEqual(seen.map((s) => [s.method, s.auth, s.type]), [
      ['PATCH', basic(`:${AZ_PLANTED}`), 'application/json-patch+json'],
      ['GET', basic(`:${AZ_PLANTED}`), null],
      ['GET', basic(`:${AZ_PLANTED}`), null],
    ], 'a variable outside FACTORY_ reads as empty');
    assert.equal(seen[0]?.body, '[{"op":"add"}]');
  } finally { server.close(); }
});

test('publishRelease: GitLab files a release on the tag, and Azure DevOps keeps the tag as the release (#142)', () => {
  const g = withGlab([{ out: { tag_name: 'v1.0.0', _links: { self: 'https://gitlab.example/o/r/-/releases/v1.0.0' } } }], (_, host) => host.publishRelease({ tag: 'v1.0.0', title: 'v1.0.0', notes: 'N' }));
  assert.deepEqual(g.value, { url: 'https://gitlab.example/o/r/-/releases/v1.0.0' });
  assert.deepEqual([items(at(g.log, 0, 'args')).slice(0, 4).join(' '), at(g.log, 0, 'body')], ['api -X POST projects/:id/releases', { tag_name: 'v1.0.0', name: 'v1.0.0', description: 'N' }]);
  const a = withAzure([], (_, host) => host.publishRelease({ tag: 'v1.0.0', title: 'v1.0.0', notes: 'N' }));
  assert.deepEqual([a.value, a.log], [{ url: null }, []]);
});

// ---------------------------------------------------------------- the base branch (#445)

test('defaultBranch: GitHub, GitLab and Azure DevOps name their default branch, null when they name none, and fail as a HostError (#445 AC4)', () => {
  const gh = (answer: unknown) => inChild('return attempt(() => host.defaultBranch());', { answers: { 'repo view': [answer] } });
  const named = gh({ out: '{"defaultBranchRef":{"name":"main"}}' });
  assert.deepEqual(named.value, { ok: true, value: 'main' });
  assert.deepEqual(items(named.log).map((c) => at(c, 'args')), [['repo', 'view', '--json', 'defaultBranchRef']]);
  assert.deepEqual(gh({ out: '{"defaultBranchRef":null}' }).value, { ok: true, value: null });
  assert.equal(at(inChild('return host.defaultBranch();', { answers: { 'repo view': [{ out: 'oops' }] } }).value, 'threw', 'name'), 'HostError');
  assert.equal(at(inChild('return host.defaultBranch();', { answers: { 'repo view': [{ out: '' }] } }).value, 'threw', 'name'), 'HostError', 'an empty answer is no JSON');
  assert.deepEqual(gh({ code: 1, stderr: 'HTTP 404' }).value, { ok: false, err: 'HTTP 404' });

  const lab = withGlab([{ out: { default_branch: 'trunk' } }], (_, h) => h.defaultBranch());
  assert.equal(lab.value, 'trunk');
  assert.deepEqual(items(at(lab.log, 0, 'args')).slice(0, 4), ['api', '-X', 'GET', 'projects/:id']);
  assert.equal(withGlab([{ out: { default_branch: null } }], (_, h) => h.defaultBranch()).value, null);
  assert.ok(withGlab([{ code: 1 }], (_, h) => h.defaultBranch()).threw instanceof HostError);

  const az = withAzure([{ status: 200, body: { defaultBranch: 'refs/heads/main' } }], (_, h) => h.defaultBranch());
  assert.equal(az.value, 'main');
  assert.ok(str(at(az.log, 0, 'url')).endsWith('/Shop%20App/_apis/git/repositories/shop?api-version=7.1'), String(at(az.log, 0, 'url')));
  assert.equal(withAzure([{ status: 200, body: {} }], (_, h) => h.defaultBranch()).value, null);
  assert.equal(withAzure([{ status: 200, body: { defaultBranch: 'main' } }], (_, h) => h.defaultBranch()).value, null);
  assert.ok(withAzure([{ status: 404, body: { message: 'TF401019: no such repository' } }], (_, h) => h.defaultBranch()).threw instanceof HostError);
});

test('baseBranchOf: the setting wins without asking, a failing host is no answer, and the host is asked only when it may be (#445 AC5)', () => {
  const host = (defaultBranch: () => string) => {
    const calls: string[] = [];
    return { calls, h: { enabled: true, defaultBranch: () => { calls.push('called'); return defaultBranch(); } } };
  };
  const set = host(() => 'trunk');
  assert.deepEqual(baseBranchOf({ baseBranch: 'dev' }, set.h, true), { branch: 'dev', source: 'config', note: null });
  assert.deepEqual(set.calls, []);
  // Reads this checkout's own refs, read-only; only the source is pinned, since the branch depends on the checkout.
  const broken = host(() => { throw new TypeError('adapter bug'); });
  assert.notEqual(baseBranchOf({}, broken.h, true).source, 'host');
  assert.deepEqual(broken.calls, ['called']);
  const quiet = host(() => 'trunk');
  baseBranchOf({}, quiet.h, false);
  baseBranchOf({}, { ...quiet.h, enabled: false }, true);
  assert.deepEqual(quiet.calls, []);
});

test('the two copies of baseBranch are gone: job.mjs and release.mjs both take baseBranchOf (#445 AC10)', () => {
  // job.mjs is factory/cli/job.mts and the files of factory/cli/job/ it is split into (#582).
  const job = ['../factory/cli/job.mts', ...readdirSync(new URL('../factory/cli/job/', import.meta.url)).filter((n) => n.endsWith('.mts')).sort().map((n) => `../factory/cli/job/${n}`)];
  for (const [file, paths] of [['../factory/cli/job.mts', job], ['../factory/cli/release.mts', ['../factory/cli/release.mts']]] as const) {
    const lines = paths.flatMap((p) => readFileSync(new URL(p, import.meta.url), 'utf8').split(/\r?\n/));
    assert.ok(!lines.some((l) => l.startsWith('function baseBranch(') || l.startsWith('export function baseBranch(')), `${file} declares baseBranch`);
    assert.ok(lines.some((l) => /^import \{[^}]*\bbaseBranchOf\b[^}]*\} from '(?:\.\.\/)+lib\/hosts\.mts';$/.test(l)), `${file} imports baseBranchOf`);
  }
});

test('the GitHub code host reads a pull request\'s comments, reviews and first 100 line comments; a failed line read is none (#502)', () => {
  const comments = [{ id: 'IC_1', body: 'Please reuse formatDate.', author: { login: 'ann' } }];
  const reviews = [{ id: 'PRR_1', body: 'Needs a test.', state: 'CHANGES_REQUESTED', author: { login: 'bob' } }];
  const lines = [{ id: 9, body: 'Throw here.', path: 'a.js', line: 3, user: { login: 'ann', type: 'User' } }];
  const ok = inChild('return host.pullFeedback(12);', { answers: { 'pr view': [{ out: JSON.stringify({ comments, reviews }) }], 'api repos/{owner}/{repo}/pulls/12/comments?per_page=100': [{ out: JSON.stringify(lines) }] } });
  assert.deepEqual(ok.value, { comments, reviews, lines });
  assert.deepEqual(items(ok.log).map((l) => at(l, 'args')), [['pr', 'view', '12', '--json', 'comments,reviews'], ['api', 'repos/{owner}/{repo}/pulls/12/comments?per_page=100']]);
  const noLines = inChild('return host.pullFeedback(12);', { answers: { 'pr view': [{ out: JSON.stringify({ comments, reviews }) }], 'api repos/{owner}/{repo}/pulls/12/comments?per_page=100': [{ code: 1, stderr: 'HTTP 404' }] } });
  assert.deepEqual(noLines.value, { comments, reviews, lines: [] });
  const failed = inChild('return host.pullFeedback(12);', { answers: { 'pr view': [{ code: 1, stderr: 'no pull request' }] } }).value;
  assert.deepEqual([at(failed, 'threw', 'name'), at(failed, 'threw', 'err')], ['HostError', 'no pull request']);
});

test('azure: a merge method of __proto__, constructor or toString falls back to squash and reaches no prototype (#541)', () => {
  const names = (o: object) => Object.getOwnPropertyNames(o).sort();
  const proto = names(Object.prototype);
  const object = names(Object);
  const sha = 'e'.repeat(40);
  const done = { pullRequestId: 5, status: 'completed', mergeStatus: 'succeeded', lastMergeSourceCommit: { commitId: sha }, repository: { project: { id: 'p-1' } }, reviewers: [] };
  for (const method of ['__proto__', 'constructor', 'toString']) {
    const r = withAzure([{ status: 200, body: {} }, { status: 200, body: done }, { status: 200, body: { value: [] } }], (_, h) => h.merge(5, { method, head: sha, body: 'm' }));
    assert.deepEqual(names(Object.prototype), proto);
    assert.deepEqual(names(Object), object);
    assert.equal(r.threw, null, String(at(r.threw, 'stack')));
    assert.deepEqual(at(r.log, 0, 'body', 'completionOptions'), { mergeStrategy: 'squash', mergeCommitMessage: 'm', deleteSourceBranch: false, transitionWorkItems: false }, method);
  }
});

// ---------------------------------------------------------------- review threads on every host (#684)

const DISCUSSIONS = [
  { id: 'd1', individual_note: false, notes: [
    { id: 1, type: 'DiffNote', body: 'Rename this.', created_at: '2026-12-25T10:00:00Z', author: { username: 'ann', name: 'Ann Example' }, system: false, resolvable: true, resolved: false, position: { new_path: 'src/a.ts', new_line: 3 } },
    { id: 2, type: 'DiffNote', body: 'Done.', author: { username: 'bob' }, resolvable: true, resolved: true },
  ] },
  { id: 'd2', notes: [{ id: 3, type: 'DiscussionNote', body: 'Looks fine.', author: { username: 'project_7_bot_' + 'a'.repeat(32), name: 'Bot\nName' }, resolvable: true, resolved: true }] },
  { id: 'd3', individual_note: true, notes: [{ id: 4, body: 'A plain comment.', author: { username: 'ann' }, resolvable: false }] },
  { id: 'd4', notes: [{ id: 5, body: 'added 1 commit', system: true, resolvable: true, resolved: false }] },
  { id: 'd5', notes: [{ id: 6, type: 'DiffNote', body: 'x', author: null, resolvable: true, position: { old_path: 'old.ts', old_line: 8 } }] },
  { id: '', notes: [] }, { id: 'd6', notes: 'x' }, { id: 'd7', notes: ['x', { id: 7, resolvable: true }] }, null,
];

test('gitlabReviewThreads keeps resolvable discussions, resolved only when every resolvable note is, and authors are apps named by username (#684, #693)', () => {
  assert.deepStrictEqual(gitlabReviewThreads(DISCUSSIONS), [
    { id: 'd1', author: { login: 'ann', name: 'Ann Example', kind: 'app' }, path: 'src/a.ts', line: 3, outdated: false, resolved: false, canResolve: true, text: 'Rename this.', at: '2026-12-25T10:00:00Z' },
    { id: 'd2', author: { login: 'project_7_bot_' + 'a'.repeat(32), name: null, kind: 'app' }, path: null, line: null, outdated: false, resolved: true, canResolve: true, text: 'Looks fine.', at: null },
    { id: 'd5', author: { login: null, name: null, kind: 'app' }, path: 'old.ts', line: 8, outdated: false, resolved: false, canResolve: true, text: 'x', at: null },
  ]);
  for (const odd of [null, 'x', {}, 7]) assert.equal(gitlabReviewThreads(odd), null);
  assert.deepStrictEqual(gitlabReviewThreads([]), []);
});

test('gitlabPullView maps discussions_not_resolved to a block the reason names as unresolved conversations (#684)', () => {
  const sha = 'd'.repeat(40);
  const view = gitlabPullView({ state: 'opened', sha, detailed_merge_status: 'discussions_not_resolved' });
  assert.deepStrictEqual([view?.mergeStateStatus, view?.threadsBlock], ['BLOCKED', true]);
  assert.equal(dig(decideHostMerge(view, sha, 'merge', {}), 'reason'), 'The host blocks the merge: unresolved conversations.');
  const read = { ...view, reviewThreads: gitlabReviewThreads(DISCUSSIONS) };
  assert.equal(dig(decideHostMerge(read, sha, 'merge', {}), 'reason'), 'The host blocks the merge: 2 unresolved conversations (src/a.ts:3, old.ts:8).');
  assert.equal(gitlabPullView({ state: 'opened', sha, detailed_merge_status: 'not_approved' })?.threadsBlock, undefined);
});

const AZ_THREADS = { value: [
  { id: 11, status: 'active', threadContext: { filePath: '/src/a.ts', rightFileStart: { line: 4, offset: 1 } }, comments: [{ id: 1, content: 'Rename this.', publishedDate: '2026-12-25T10:00:00Z', commentType: 'text', author: { id: '6ba7b810-9dad-11d1-80b4-00c04fd430c8', displayName: 'GitHub Copilot', uniqueName: 'copilot@example.invalid' } }] },
  { id: 12, status: 'fixed', threadContext: { filePath: '/src/b.ts', leftFileStart: { line: 2 } }, comments: [{ content: 'Old line.', commentType: 'text', author: { id: 'ann', displayName: 'Ann' } }] },
  { id: 13, status: 'pending', threadContext: null, comments: [{ content: 'General.', commentType: 'text', author: {} }] },
  { id: 14, comments: [{ content: 'Ann voted 10', commentType: 'system' }], properties: { CodeReviewThreadType: { $value: 'VoteUpdate' } } },
  { id: 15, status: 'active', comments: [{ content: 'Pushed.', commentType: 'system' }] },
  { id: 16, status: 'active', isDeleted: true, comments: [{ content: 'gone', commentType: 'text' }] },
  { id: 18, status: 'active', comments: [{ content: 'No id.', commentType: 'text', author: { displayName: 'Ann Example', uniqueName: 'ann@example.invalid' } }] },
  { id: 17, status: 'active', comments: [] }, { status: 'active', comments: [{ commentType: 'text' }] }, 'x',
] };

test('azureReviewThreads drops system and deleted threads; active and pending are unresolved; authors are apps known by identity id (#684, #693)', () => {
  assert.deepStrictEqual(azureReviewThreads(AZ_THREADS), [
    { id: '11', author: { login: '6ba7b810-9dad-11d1-80b4-00c04fd430c8', name: 'GitHub Copilot', kind: 'app' }, path: 'src/a.ts', line: 4, outdated: false, resolved: false, canResolve: false, text: 'Rename this.', at: '2026-12-25T10:00:00Z' },
    { id: '12', author: { login: null, name: 'Ann', kind: 'app' }, path: 'src/b.ts', line: 2, outdated: false, resolved: true, canResolve: false, text: 'Old line.', at: null },
    { id: '13', author: { login: null, name: null, kind: 'app' }, path: null, line: null, outdated: false, resolved: false, canResolve: false, text: 'General.', at: null },
    { id: '18', author: { login: null, name: 'Ann Example', kind: 'app' }, path: null, line: null, outdated: false, resolved: false, canResolve: false, text: 'No id.', at: null },
  ]);
  const json = JSON.stringify(azureReviewThreads(AZ_THREADS));
  assert.ok(!json.includes('example.invalid'), 'uniqueName, a sign-in name, is never read');
  for (const odd of [null, [], { value: 'x' }, 'x']) assert.equal(azureReviewThreads(odd), null);
});

test('every code host reads review threads: the call each makes, and a failure thrown as a HostError (#684)', () => {
  const nodes = [{ id: 'T1', isResolved: false, path: 'a.ts', line: 1, comments: { nodes: [{ body: 'b', author: { login: 'ann', __typename: 'User' } }] } }];
  const ok = inChild('return host.reviewThreads(12);', { answers: { 'api graphql': [{ out: threadsPage(nodes, false) }] } });
  assert.deepEqual(at(ok.value, 0, 'id'), 'T1');
  const args = items(at(ok.log, 0, 'args'));
  assert.deepEqual(args.slice(0, 8), ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-F', 'number=12']);
  assert.match(str(args[9]), /^query=query\(\$owner: String!, \$name: String!, \$number: Int!, \$after: String\) .*reviewThreads\(first: 100, after: \$after\) \{ pageInfo \{ hasNextPage endCursor \}/);
  assert.equal(args.length, 10, 'the first page sends no cursor');
  assert.equal(inChild('return host.reviewThreads(12);', { answers: { 'api graphql': [{ out: 'not json' }] } }).value, null);
  const failed = inChild('return host.reviewThreads(12);', { answers: { 'api graphql': [{ code: 1, stderr: 'HTTP 401' }] } }).value;
  assert.deepEqual([at(failed, 'threw', 'name'), at(failed, 'threw', 'err')], ['HostError', 'HTTP 401']);

  const lab = withGlab([{ out: DISCUSSIONS }], (_, host) => host.reviewThreads(12));
  assert.deepStrictEqual(lab.value, gitlabReviewThreads(DISCUSSIONS));
  assert.deepStrictEqual(items(lab.log).map((c) => at(c, 'args')), [['api', '-X', 'GET', 'projects/:id/merge_requests/12/discussions', '-f', 'per_page=100', '--paginate']]);
  assert.ok(withGlab([{ code: 1, stderr: 'glab: 404 Not Found (HTTP 404)' }], (_, host) => host.reviewThreads(12)).threw instanceof HostError);

  const az = withAzure([{ status: 200, body: AZ_THREADS }], (_, h) => h.reviewThreads(5));
  assert.deepStrictEqual(az.value, azureReviewThreads(AZ_THREADS));
  assert.ok(azPath(at(az.log, 0)).endsWith('/Shop%20App/_apis/git/repositories/shop/pullRequests/5/threads?api-version=7.1'), azPath(at(az.log, 0)));
  assert.ok(withAzure([{ status: 404, body: { message: 'TF401180: no such pull request' } }], (_, h) => h.reviewThreads(5)).threw instanceof HostError);
});

/** One page of GitHub's review threads answer, as gh prints it. */
const threadsPage = (nodes: unknown[], hasNextPage: boolean, endCursor: unknown = null): string => JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage, endCursor }, nodes } } } } });
const ghThread = (id: string) => ({ id, isResolved: false, path: 'a.ts', line: 1, comments: { nodes: [{ body: 'b', author: { login: 'ann', __typename: 'User' } }] } });

test('GitHub reads review threads page by page, the cursor as a variable, and reads as null rather than a short list (#693)', () => {
  const two = inChild('return host.reviewThreads(12);', { answers: { 'api graphql': [{ out: threadsPage([ghThread('T1'), ghThread('T2')], true, 'Y3Vyc29yOjE=') }, { out: threadsPage([ghThread('T3')], false) }] } });
  assert.deepEqual(items(two.value).map((t) => at(t, 'id')), ['T1', 'T2', 'T3']);
  const calls = items(two.log).map((c) => items(at(c, 'args')));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]?.slice(10), ['-f', 'after=Y3Vyc29yOjE=']);
  assert.ok(!str(calls[1]?.[9]).includes('Y3Vyc29y'), 'the cursor never goes into the query text');

  // The stub repeats its last answer: a pull request that always has another page stops at the cap of 10 pages.
  const capped = inChild('return host.reviewThreads(12);', { answers: { 'api graphql': [{ out: threadsPage([ghThread('T1')], true, 'next') }] } });
  assert.equal(capped.value, null);
  assert.equal(items(capped.log).length, 10);

  const failing = inChild('return host.reviewThreads(12);', { answers: { 'api graphql': [{ out: threadsPage([ghThread('T1')], true, 'c1') }, { code: 1, stderr: 'HTTP 502' }] } });
  assert.equal(failing.value, null, 'a failing second page reads as null');
  const unreadable = inChild('return host.reviewThreads(12);', { answers: { 'api graphql': [{ out: threadsPage([ghThread('T1')], true, 'c1') }, { out: 'not json' }] } });
  assert.equal(unreadable.value, null);
  for (const odd of [threadsPage([ghThread('T1')], true, ''), threadsPage([ghThread('T1')], true, null), JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } })]) {
    const r = inChild('return host.reviewThreads(12);', { answers: { 'api graphql': [{ out: odd }] } });
    assert.equal(r.value, null, odd);
    assert.equal(items(r.log).length, 1);
  }
});
