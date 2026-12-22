// Tests of factory/lib/core/coordinator.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  coordinatorConfigProblems,
  coordinatorState,
  coordinatorView,
  expireLeases,
  heartbeat,
  leaseNext,
  permissionsFromEnv,
  refreshQueue,
  releaseLease,
  stepRefusal,
  ticketAllowed,
  workerAuth,
} from '../factory/lib/core.mts';


test('coordinator: leases go oldest ticket first, heartbeats keep them, a lapse requeues to resume, and a release ends them by stage (#139)', () => {
  let s = refreshQueue(coordinatorState(null), [10, 7, 'PROJ-2'], 0);
  assert.deepEqual(coordinatorView(s).map((r) => [r.ticket, r.state]), [[7, 'queued'], [10, 'queued'], ['PROJ-2', 'queued']]);
  let r = leaseNext(s, 'a', 0, 60);
  assert.deepEqual(r.lease, { lease: 'L1', ticket: 7, jobId: null, until: 60_000 });
  s = r.state;
  assert.deepEqual(heartbeat(s, 'L1', 'b', 1000, 60), { error: 'lease L1 belongs to another worker' });
  assert.deepEqual(heartbeat(s, 'L9', 'a', 1000, 60), { error: 'lease L9 is not live: it lapsed or was released' });
  const beat = heartbeat(s, 'L1', 'a', 30_000, 60, '7-add-a');
  assert.ok('state' in beat);
  s = beat.state;
  assert.equal(s.tickets['7']?.until, 90_000);
  // A ticket no longer ready leaves the queue unless someone holds it.
  s = refreshQueue(s, [7, 'PROJ-2'], 40_000);
  assert.deepEqual(coordinatorView(s).map((x) => x.ticket), [7, 'PROJ-2']);
  assert.equal(expireLeases(s, 89_999).tickets['7']?.state, 'leased');
  s = expireLeases(s, 90_000);
  assert.deepEqual([s.tickets['7']?.state, s.tickets['7']?.lapsedFrom, s.tickets['7']?.jobId], ['queued', 'a', '7-add-a']);
  r = leaseNext(s, 'b', 91_000, 60);
  assert.deepEqual(r.lease, { lease: 'L2', ticket: 7, jobId: '7-add-a', until: 151_000 }, 'the next lease resumes the job');
  s = r.state;
  assert.deepEqual(releaseLease(s, 'L1', 'a', 92_000, { stage: 'merged' }), { error: 'lease L1 is not live: it lapsed or was released' }, 'a dead worker cannot release a lease it lost');
  const held = s;
  const ended = (stage: unknown) => {
    const out = releaseLease(held, 'L2', 'b', 92_000, { stage, jobId: '7-add-a' });
    assert.ok('to' in out);
    return out;
  };
  assert.deepEqual([ended('merged').to, ended('rejected').to, ended('needs-human').to, ended('build').to, ended(null).to], ['done', 'done', 'waiting', 'queued', 'queued']);
  s = ended('needs-human').state;
  assert.equal(expireLeases(s, 92_000 + 29 * 60_000, 30).tickets['7']?.state, 'waiting');
  assert.equal(expireLeases(s, 92_000 + 30 * 60_000, 30).tickets['7']?.state, 'queued', 'a waiting ticket is looked at again for a reply');
  s = ended('merged').state;
  assert.equal(refreshQueue(s, [7], 100_000).tickets['7']?.state, 'done', 'a finished ticket is not queued again');
  assert.deepEqual(leaseNext(s, 'b', 0, 60, (x) => x.id !== 'PROJ-2').lease, null, 'allow can refuse every queued ticket');
  assert.deepEqual(coordinatorState({ tickets: { 1: 'x', 2: { id: 2 } }, nextLease: -1 }), { tickets: { 2: { id: 2 } }, nextLease: 1 });
  assert.deepEqual(coordinatorConfigProblems({ coordinator: { url: 'http://hub:8090', leaseSeconds: 300 } }), []);
  assert.deepEqual(coordinatorConfigProblems({ coordinator: { url: 'ftp://x', leaseSeconds: 1, queue: [] } }), [
    'coordinator.leaseSeconds must be a whole number of seconds from 5 to 3600 (it is 1).',
    'coordinator.url must be the coordinator\'s http or https address (it is "ftp://x").',
    'coordinator has an unknown key "queue"; it takes url, port, host, leaseSeconds, refreshSeconds, recheckMinutes, workers.',
  ]);
});

test('coordinator: worker tokens, permissions by stage, model and label, and the workers block (#140)', () => {
  const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
  const workers = { a: { tokenSha256: sha('token-of-a'), stages: ['review'], models: ['sonnet'] }, b: { tokenSha256: sha('token-of-b') } };
  assert.deepEqual(workerAuth({ workers, shared: 'ignored' }, 'a', 'token-of-a'), { ok: true, permissions: { stages: ['review'], models: ['sonnet'] } });
  assert.deepEqual(workerAuth({ workers }, 'b', 'token-of-b'), { ok: true, permissions: null });
  assert.deepEqual(workerAuth({ workers }, 'a', 'token-of-b'), { ok: false, reason: "the token is not a's" });
  assert.deepEqual(workerAuth({ workers }, 'c', 'token-of-a'), { ok: false, reason: 'no worker "c" is configured' });
  assert.deepEqual(workerAuth({ workers }, 'toString', 'x'), { ok: false, reason: 'no worker "toString" is configured' });
  assert.deepEqual(workerAuth({ workers }, 'a', undefined), { ok: false, reason: 'a bearer token is needed' });
  assert.deepEqual(workerAuth({ shared: 'shared-secret' }, 'anyone', 'shared-secret'), { ok: true, permissions: null });
  assert.deepEqual(workerAuth({ shared: 'shared-secret' }, 'anyone', 'shared-secreT'), { ok: false, reason: 'the token does not match' });
  assert.equal(ticketAllowed(null, { stage: 'build' }), true);
  assert.equal(ticketAllowed({ stages: ['intake'] }, {}), true, 'a new ticket is at intake');
  assert.equal(ticketAllowed({ stages: ['intake'] }, { stage: 'review' }), false);
  assert.equal(ticketAllowed({ labels: ['docs'] }, { labels: ['factory', 'docs'] }), true);
  assert.equal(ticketAllowed({ labels: ['docs'] }, { labels: ['factory'] }), false);
  assert.equal(stepRefusal(null, { stage: 'build', model: 'x' }), null);
  assert.equal(stepRefusal({ stages: ['review'] }, { stage: 'gate' }), 'this worker may not run the gate stage');
  assert.equal(stepRefusal({ models: ['sonnet'] }, { stage: 'build', model: 'opus' }), 'this worker may not use the model opus');
  assert.equal(stepRefusal({ models: ['sonnet'] }, { stage: 'gate' }), null, 'a command uses no model');
  assert.deepEqual(permissionsFromEnv({ FACTORY_ALLOWED_STAGES: ' review, approve ', FACTORY_ALLOWED_MODELS: '' }), { stages: ['review', 'approve'] });
  assert.equal(permissionsFromEnv({}), null);
  assert.deepEqual(coordinatorConfigProblems({ coordinator: { workers } }), []);
  assert.deepEqual(coordinatorConfigProblems({ coordinator: { workers: { 'bad name': { tokenSha256: 'abc', stages: [], role: 'x' } } } }), [
    'coordinator.workers.bad name: a worker name is 1 to 64 letters, digits, ".", "_" or "-".',
    "coordinator.workers.bad name.tokenSha256 must be the token's SHA-256 in lower-case hex (64 characters).",
    'coordinator.workers.bad name.stages must be a non-empty list of names.',
    'coordinator.workers.bad name has an unknown key "role"; it takes tokenSha256, stages, models and labels.',
  ]);
  assert.deepEqual(coordinatorConfigProblems({ coordinator: { workers: {} } }), ['coordinator.workers must map each worker name to { tokenSha256, stages, models, labels }.']);
});
