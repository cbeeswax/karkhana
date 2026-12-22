// Tests of factory/lib/core/team.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  claimHolder,
  claimLine,
  isInstanceName,
  isJobId,
  releaseLine,
  shareDecision,
  teamConfigProblems,
  teamRows,
} from '../factory/lib/core.mts';
import {
  at,
} from './core-shared.mts';


test('team: the earliest live claim holds a ticket, a release frees it, silence makes it stale, and the team block is checked (#135)', () => {
  const at = (h: number): string => new Date(Date.UTC(2026, 11, 14, h)).toISOString();
  const c = (h: number, body: string) => ({ body, createdAt: at(h) });
  const now = Date.parse(at(12));
  assert.equal(claimHolder([], { now }), null);
  assert.equal(claimHolder(null, { now }), null);
  const race = [c(1, 'hello'), c(2, `taking it\n\n${claimLine('alice', 'n1')}`), c(3, claimLine('bob', 'n2'))];
  assert.deepEqual(claimHolder(race, { now }), { instance: 'alice', nonce: 'n1', at: at(2) }, 'the earliest claim wins a race');
  assert.deepEqual(claimHolder([...race, c(4, releaseLine('alice', 'n1'))], { now }), { instance: 'bob', nonce: 'n2', at: at(3) });
  assert.equal(claimHolder([...race, c(4, `${releaseLine('alice', 'n1')}\n${releaseLine('bob', 'n2')}`)], { now }), null);
  assert.equal(claimHolder([c(1, 'quoting: Factory-Claim: x y z')], { now }), null, 'a claim is a whole line');
  assert.equal(claimHolder(race, { now: Date.parse(at(3)) + 73 * 3_600_000 }), null, 'stale after 72 hours of silence');
  assert.equal(claimHolder(race, { now: Date.parse(at(3)) + 2 * 3_600_000, claimHours: 1 }), null);
  assert.equal(claimHolder([{ body: claimLine('a', 'n') }], { now })?.instance, 'a', 'an unreadable time never makes a claim stale');
  assert.deepEqual([isInstanceName('bob-desk.2'), isInstanceName('bob desk'), isInstanceName(''), isInstanceName('x'.repeat(65))], [true, false, false, false]);
  assert.deepEqual(teamConfigProblems({}), []);
  assert.deepEqual(teamConfigProblems({ team: { claim: true, claimHours: 24, assignedOnly: false } }), []);
  assert.deepEqual(teamConfigProblems({ team: [] }), ['team must be an object with claim, claimHours, assignedOnly and share.']);
  assert.deepEqual(teamConfigProblems({ team: { claim: 'yes', claimHours: 0, owner: 'x' } }), [
    'team.claim must be true or false (it is "yes").',
    'team.claimHours must be a whole number of hours from 1 to 720 (it is 0).',
    'team has an unknown key "owner"; it takes claim, claimHours, assignedOnly and share.',
  ]);
});

test('team: which job files are shared, which ids a shared ref may name, and the team list order (#136)', () => {
  const none = () => [];
  assert.deepEqual(shareDecision('spec.md', 'text', none), { share: true });
  assert.deepEqual(shareDecision('gate-1-unit.log', 'x', none), { share: false, reason: 'raw output stays on the machine that ran it' });
  assert.deepEqual(shareDecision('job.json.tmp', 'x', none), { share: false, reason: 'raw output stays on the machine that ran it' });
  assert.deepEqual(shareDecision('../x.md', 'x', none), { share: false, reason: 'not a plain file name' });
  assert.deepEqual(shareDecision('.hidden', 'x', none), { share: false, reason: 'not a plain file name' });
  assert.deepEqual(shareDecision('a.md', 'x', () => [{ rule: 'github-token' }, { rule: 'github-token' }]), { share: false, reason: 'the secrets scan flags it (github-token)' });
  assert.deepEqual(['7-add-a', 'L12-x.r2', '../x', 'a/b', '', '-x', 'a..b'].map(isJobId), [true, true, false, false, false, false, false]);
  const rows = teamRows([
    { id: 'old', job: { stage: 'merged', updatedAt: '2026-12-14T09:00:00Z', title: 'Old', issue: 1 }, shared: { instance: 'a' } },
    { id: 'b', job: { stage: 'build', updatedAt: '2026-12-14T08:00:00Z' }, shared: { instance: 'b' } },
    { id: 'c', job: { stage: 'spec', updatedAt: '2026-12-14T10:00:00Z' }, shared: null },
    { id: 'bad', job: null, shared: null },
  ], ['b']);
  assert.deepEqual(rows.map((r) => [r.id, r.stage, r.instance, r.here]), [['c', 'spec', null, false], ['b', 'build', 'b', true], ['bad', null, null, false], ['old', 'merged', 'a', false]]);
  assert.deepEqual(teamConfigProblems({ team: { share: 1 } }), ['team.share must be true or false (it is 1).']);
});
