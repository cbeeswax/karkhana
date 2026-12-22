// Ticket ids that are numbers or keys such as PROJ-123 (#373). The lifecycle on a keyed fake tracker is in
// test/job-tracker.test.mts ("fake tracker: a ticket with a key runs through the lifecycle ...").
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closingLine,
  compareTicketIds,
  filedChild,
  isTicketId,
  parseDependencies,
  pullTitle,
  startArgs,
  ticketId,
  ticketRef,
} from '../factory/lib/core.mts';

test('ticketId reads a number, #number or key, and nothing else (#373)', () => {
  for (const [written, id] of [['12', 12], ['#12', 12], [12, 12], ['PROJ-123', 'PROJ-123'], ['A_B2-3', 'A_B2-3'], ['X-1', 'X-1']]) {
    assert.deepEqual(ticketId(written), id, String(written));
  }
  for (const bad of ['proj-7', 'Proj-7', '0', '012', '-3', 'PROJ-', 'PROJ-0', 'PROJ-07', '#PROJ-7', '1PROJ-2', 'PROJ_7', '', ' 12', '12 ', '1.5', '99999999999999999999', 0, -1, 1.5, null, undefined, {}, ['12']]) {
    assert.equal(ticketId(bad), null, JSON.stringify(bad));
  }
  assert.ok(isTicketId(7) && isTicketId('PROJ-7'));
  assert.ok(!isTicketId('7') && !isTicketId('#7') && !isTicketId(0) && !isTicketId(Number.MAX_SAFE_INTEGER + 1));
});

test('ids are written, sorted and named in pull requests by kind (#373)', () => {
  assert.deepEqual([ticketRef(12), ticketRef('PROJ-123')], ['#12', 'PROJ-123']);
  assert.deepEqual([closingLine(12), closingLine('PROJ-123')], ['Closes #12', 'Refs PROJ-123']);
  assert.deepEqual([pullTitle('Add a', 12), pullTitle('Add a', 'PROJ-123')], ['Add a (#12)', 'Add a (PROJ-123)']);
  assert.ok(!closingLine('PROJ-123').includes('#') && !pullTitle('Add a', 'PROJ-123').includes('#'));
  const mixed = ['PROJ-10', 12, 'ABC-2', 3, 'PROJ-9', 'AB-5'];
  const sorted = [3, 12, 'AB-5', 'ABC-2', 'PROJ-9', 'PROJ-10'];
  assert.deepEqual([...mixed].sort(compareTicketIds), sorted);
  assert.deepEqual([...mixed].reverse().sort(compareTicketIds), sorted, 'the order does not depend on the input order');
});

test('dependencies read keys beside numbers, keys only in their exact case (#373)', () => {
  assert.deepEqual(parseDependencies('Depends on PROJ-12 and #4'), ['PROJ-12', 4]);
  assert.deepEqual(parseDependencies('blocked by: PROJ-3, PROJ-3 & OPS-1'), ['PROJ-3', 'OPS-1']);
  assert.deepEqual(parseDependencies('Depends on #12, #13'), [12, 13], 'numbers read as before');
  assert.deepEqual(parseDependencies('Depends on proj-3'), []);
  assert.deepEqual(parseDependencies('Mentions PROJ-3 but depends on nothing'), []);
});

test("a split's children, and a startNow line, may carry keys (#373)", () => {
  assert.equal(filedChild({ api: 'PROJ-101' }, 'api'), 'PROJ-101');
  assert.equal(filedChild({ api: 'proj-101' }, 'api'), null);
  assert.equal(filedChild({ api: 101 }, 'api'), 101);
  assert.deepEqual(startArgs('node job.mjs create PROJ-7', 'node job.mjs'), ['create', 'PROJ-7']);
  assert.deepEqual(startArgs('node job.mjs create 7', 'node job.mjs'), ['create', '7']);
  assert.equal(startArgs('node job.mjs create proj-7', 'node job.mjs'), null);
  assert.equal(startArgs('node job.mjs create PROJ-7 --x', 'node job.mjs'), null);
});
