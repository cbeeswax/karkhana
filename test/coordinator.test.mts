// The coordinator's queue and leases (factory/lib/core/coordinator.mts): ids that name inherited properties, and
// stored entries filed under the wrong key.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coordinatorState,
  coordinatorView,
  heartbeat,
  leaseNext,
  refreshQueue,
  releaseLease,
} from '../factory/lib/core.mts';
import type { TicketLease } from '../factory/lib/core/coordinator.mts';
import { dig } from '../factory/lib/core/values.mts';

test('coordinator: a ticket id that names an inherited property is queued, leased and released like any other (#534)', () => {
  const ids = ['__proto__', 'constructor', 'toString'];
  const before = Object.getOwnPropertyNames(Object.prototype).sort();
  let s = refreshQueue(coordinatorState(null), ids, 0);
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), before, 'Object.prototype gained nothing');
  assert.equal(Object.hasOwn(Object, 'labels'), false, 'the Object function gained nothing');
  assert.deepEqual(coordinatorView(s).map((r) => [r.ticket, r.state]), ids.map((id) => [id, 'queued']));
  // A second refresh finds each one again, and the state survives being written and read as JSON.
  s = coordinatorState(JSON.parse(JSON.stringify(refreshQueue(s, ids.map((id) => ({ id, labels: ['x'] })), 1))));
  assert.deepEqual(coordinatorView(s).map((r) => r.ticket), ids);
  const leased: TicketLease[] = [];
  for (let i = 0; i < ids.length; i++) {
    const got = leaseNext(s, 'w1', 10, 60);
    assert.ok(got.lease, `lease ${i}`);
    s = got.state;
    leased.push(got.lease);
  }
  assert.deepEqual(leased.map((l) => l.ticket), ids);
  for (const l of leased) {
    const beat = heartbeat(s, l.lease, 'w1', 20, 60, 'job-1');
    assert.ok('until' in beat, JSON.stringify(beat));
    assert.equal(beat.until, 20 + 60_000);
    const done = releaseLease(beat.state, l.lease, 'w1', 30, { stage: 'merged', jobId: 'job-1' });
    assert.ok('to' in done, JSON.stringify(done));
    assert.equal(done.to, 'done');
    s = done.state;
  }
  assert.deepEqual(coordinatorView(s).map((r) => [r.ticket, r.state, r.jobId]), ids.map((id) => [id, 'done', 'job-1']));
  assert.deepEqual(Object.getOwnPropertyNames(Object.prototype).sort(), before);
  assert.equal(Reflect.get({}, 'labels'), undefined);
  // A queued one that is no longer ready is dropped.
  const dropped = refreshQueue(refreshQueue(coordinatorState(null), ids, 0), ['constructor'], 1);
  assert.deepEqual(coordinatorView(dropped).map((r) => r.ticket), ['constructor']);
});

test('coordinator: a stored entry that is not filed under its id as text is dropped when the state is read (#534)', () => {
  const s = coordinatorState({ tickets: { 5: { id: 7, state: 'queued' }, 8: { id: 8, state: 'queued' }, 9: { state: 'queued' }, 'PROJ-1': { id: 'PROJ-1', state: 'leased', lease: 'L1', worker: 'w1', until: 99 } }, nextLease: 2 });
  assert.deepEqual(Object.keys(s.tickets), ['8', 'PROJ-1']);
  const got = leaseNext(s, 'w2', 10, 60);
  assert.equal(got.lease?.ticket, 8);
  assert.equal(dig(heartbeat(s, 'L1', 'w1', 10, 60), 'until'), 10 + 60_000);
  assert.equal(dig(releaseLease(s, 'L1', 'w1', 10, { stage: 'needs-human', jobId: 'j' }), 'to'), 'waiting');
  // An entry with no id is not a ticket, even when it is filed under the text of that missing id (from #535).
  for (const [key, entry] of [['undefined', { state: 'queued' }], ['null', { id: null, state: 'queued' }], ['undefined', { id: undefined, state: 'queued' }]] satisfies [string, object][]) {
    const odd = coordinatorState({ tickets: { [key]: entry }, nextLease: 1 });
    assert.deepEqual([Object.keys(odd.tickets), leaseNext(odd, 'w1', 0, 60).lease], [[], null], key);
  }
});
