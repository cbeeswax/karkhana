// Tests of the flaky check tickets, in factory/lib/core/gate/flaky-ticket.mts (#658): which flaky checks a gate files,
// the ticket's stable key, title and body, and when nothing is filed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideFlakyTickets,
  flakyTicket,
  flakyTicketFailed,
  flakyTicketFiled,
  flakyTicketFound,
  flakyTicketKey,
} from '../factory/lib/core.mts';

const HEAD = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const cfg = DEFAULT_CONFIG;
const flaky = (cmd: string, failing: string[] | null, set = 'main') => ({ cmd, set, failing });
const record = (list: unknown[], head = HEAD) => ({ head, checks: [], flaky: list });

test('flakyTicketKey: stable from the command and the failing tests, whatever their order; another command or test is another key', () => {
  const key = flakyTicketKey('npm test', ['b', 'a']);
  assert.match(key, /^flaky:[0-9a-f]{16}$/);
  assert.equal(flakyTicketKey('npm test', ['a', 'b']), key);
  assert.equal(flakyTicketKey('npm test', ['a', 'b', 'a']), key);
  assert.notEqual(flakyTicketKey('npm test', ['a']), key);
  assert.notEqual(flakyTicketKey('npm run e2e', ['a', 'b']), key);
  assert.notEqual(flakyTicketKey('npm test', null), key);
  assert.equal(flakyTicketKey('npm test', null), flakyTicketKey('npm test', null));
});

test('flakyTicket: the title names the check and its first failing tests; the body the commit, the job, the tests and the key', () => {
  const t = flakyTicket(flaky('npm test', ['adds', 'subtracts', 'multiplies', 'divides']), HEAD, 'job-1');
  assert.ok(t);
  assert.equal(t.key, flakyTicketKey('npm test', ['adds', 'subtracts', 'multiplies', 'divides']));
  assert.equal(t.title, 'Flaky check `npm test`: adds, subtracts, multiplies, ...');
  assert.ok(t.body.includes(`**Commit:** ${HEAD}`));
  assert.ok(t.body.includes('**Job:** `job-1`'));
  assert.ok(t.body.includes('\n- adds\n- subtracts\n- multiplies\n- divides\n'));
  assert.ok(t.body.includes('\n```\nnpm test\n```\n'));
  assert.ok(t.body.endsWith(`\nFactory-Source: ${t.key}`));
  // Unread failing tests are said so; a long command is cut in the title; backticks in it get a longer fence.
  const unread = flakyTicket(flaky(`node -e "\`${'x'.repeat(80)}"`, null), HEAD, 'job-1');
  assert.ok(unread);
  assert.ok(unread.body.includes("**Failing tests:** the failed run's output did not name them."));
  assert.match(unread.title, /^Flaky check `node -e "`x{50}\.\.\.`$/);
  assert.ok(flakyTicket(flaky('echo ```', null), HEAD, 'j')?.body.includes('\n````\necho ```\n````\n'));
  // Line breaks in a test name never break the body's lines.
  assert.ok(flakyTicket(flaky('t', ['a\nb']), HEAD, 'j')?.body.includes('\n- a b\n'));
});

test('flakyTicket never throws: an entry that cannot be read has no ticket', () => {
  for (const v of [null, undefined, 'x', [], {}, { cmd: 3 }, { cmd: '' }]) assert.equal(flakyTicket(v, HEAD, 'j'), null, JSON.stringify(v));
  assert.ok(flakyTicket({ cmd: 'x', failing: [1, 'a'] }, null, null)?.body.includes('**Commit:** unknown'));
});

test('decideFlakyTickets: each new flaky check is filed once, with the labels a lesson ticket gets', () => {
  const plan = decideFlakyTickets({ record: record([flaky('npm test', ['a']), flaky('npm run e2e', null)]), earlier: [], jobId: 'j', trackerEnabled: true, cfg });
  assert.equal(plan.kind, 'file');
  if (plan.kind !== 'file') return;
  assert.deepEqual(plan.tickets.map((t) => t.cmd), ['npm test', 'npm run e2e']);
  assert.deepEqual(plan.labels, ['factory:triage']);
  // With collect.autoQueue the factory's label is added, as for a lesson ticket.
  const queued = decideFlakyTickets({ record: record([flaky('npm test', ['a'])]), jobId: 'j', trackerEnabled: true, cfg: { ...cfg, collect: { ...cfg.collect, autoQueue: true } } });
  assert.deepEqual(queued.kind === 'file' && queued.labels, ['factory:triage', 'factory']);
  // The same command and tests in two sets is one ticket.
  const twice = decideFlakyTickets({ record: record([flaky('npm test', ['a']), flaky('npm test', ['a'], 'job')]), jobId: 'j', trackerEnabled: true, cfg });
  assert.equal(twice.kind === 'file' && twice.tickets.length, 1);
});

test('decideFlakyTickets: a flaky check an earlier gate on the same commit already named is carried forward, not filed again', () => {
  const now = record([flaky('npm test', ['a'])]);
  assert.deepEqual(decideFlakyTickets({ record: now, earlier: [record([flaky('npm test', ['a'])])], jobId: 'j', trackerEnabled: true, cfg }), { kind: 'none' });
  // An earlier gate on another commit, or naming another check or set, carries nothing.
  for (const earlier of [[record([flaky('npm test', ['a'])], OTHER)], [record([flaky('npm run lint', null)])], [record([flaky('npm test', ['a'], 'job')])], 'x', [null]]) {
    assert.equal(decideFlakyTickets({ record: now, earlier, jobId: 'j', trackerEnabled: true, cfg }).kind, 'file', JSON.stringify(earlier));
  }
});

test('decideFlakyTickets: nothing without a new flaky check; with the tracker off, nothing is filed and the count is given', () => {
  for (const r of [undefined, null, 'x', {}, record([]), record([null, { cmd: 3 }])]) {
    assert.deepEqual(decideFlakyTickets({ record: r, jobId: 'j', trackerEnabled: true, cfg }), { kind: 'none' }, JSON.stringify(r));
  }
  assert.deepEqual(decideFlakyTickets({ record: record([flaky('npm test', ['a'])]), jobId: 'j', trackerEnabled: false, cfg }), { kind: 'off', count: 1 });
});

test('the lines said about a flaky check ticket', () => {
  const t = flakyTicket(flaky('npm test', ['a']), HEAD, 'j');
  assert.ok(t);
  assert.equal(flakyTicketFiled(t, '#12'), 'Filed ticket #12 for the flaky check `npm test`.');
  assert.equal(flakyTicketFound(t, '#12'), 'The flaky check `npm test` already has an open ticket, #12 (found by its Factory-Source line).');
  assert.equal(flakyTicketFailed(t, 'refused'), "Could not file a ticket for the flaky check `npm test`: refused. The gate's result does not change.");
});
