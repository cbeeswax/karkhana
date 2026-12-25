// Tests of the test strength rating, in factory/lib/core/gate/test-strength.mts (#674): how far a project's checks can
// verify a job, from the recent gate records' check figures (checkStats) and the config, with a reason for each problem.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  RECENT_GATE_JOBS,
  STRENGTH_REASONS,
  TOO_SLOW_CHECK_MS,
  checkStats,
  rateTestStrength,
  recentGateJobs,
} from '../factory/lib/core.mts';

/** A config with checks, journey tests and the mutation check on: nothing in it lowers the rating. */
const STRONG_CFG = { ...DEFAULT_CONFIG, checks: ['npm test'], journeyTests: ['e2e/**'], mutation: { mode: 'flag' as const, minRisk: 'medium' as const, max: 5 } };
const rated = { speed: 'fast', failure: null };
const gate = (checks: unknown[], flaky?: unknown) => ({ lastGate: { checks, ...(flaky === undefined ? {} : { flaky }) } });
const run = (over: Record<string, unknown> = {}) => ({ cmd: 'npm test', pass: true, ms: 1000, rating: rated, ...over });
const strengthOf = (jobs: unknown[], cfg: unknown = STRONG_CFG) => rateTestStrength(checkStats(jobs), cfg);

test('rateTestStrength: strong when checks are configured and recorded, fast, readable and steady, with journeys and mutation on', () => {
  assert.deepEqual(strengthOf([gate([run()]), gate([run({ pass: false, rating: { speed: 'fast', failure: 'tests' } })])]), { level: 'strong', reasons: [] });
});

test('rateTestStrength: weak when no check is configured and none is recorded', () => {
  const s = strengthOf([], { ...STRONG_CFG, checks: [] });
  assert.deepEqual(s, { level: 'weak', reasons: [STRENGTH_REASONS.none] });
  // A gate that ran detected checks counts as recorded: the config need not list them.
  assert.equal(strengthOf([gate([run()])], { ...STRONG_CFG, checks: [] }).level, 'strong');
});

test('rateTestStrength: weak when a recent gate found a check flaky', () => {
  assert.deepEqual(strengthOf([gate([run()], [{ cmd: 'npm test', set: 'main', failing: ['a'] }])]), { level: 'weak', reasons: [STRENGTH_REASONS.flaky] });
});

test('rateTestStrength: weak when a check failed without a readable failure', () => {
  assert.deepEqual(strengthOf([gate([run({ pass: false, rating: { speed: 'fast', failure: 'unreadable' } })])]), { level: 'weak', reasons: [STRENGTH_REASONS.unreadable] });
});

test('rateTestStrength: fair when checks are configured but no gate has recorded one', () => {
  assert.deepEqual(strengthOf([]), { level: 'fair', reasons: [STRENGTH_REASONS.unrecorded] });
  assert.deepEqual(strengthOf([{ lastGate: null }, { title: 'no gate yet' }]), { level: 'fair', reasons: [STRENGTH_REASONS.unrecorded] });
});

test('rateTestStrength: fair when no recorded run carries a rating (records from before #658)', () => {
  assert.deepEqual(strengthOf([gate([{ cmd: 'npm test', pass: true, ms: 1000 }])]), { level: 'fair', reasons: [STRENGTH_REASONS.unrated] });
  // One rated run is enough to read the checks by.
  assert.equal(strengthOf([gate([{ cmd: 'npm test', pass: true, ms: 1000 }, run({ cmd: 'npm run lint' })])]).level, 'strong');
});

test('rateTestStrength: fair when a check takes over ten minutes at the median, too slow to run each round', () => {
  const slow = run({ ms: TOO_SLOW_CHECK_MS + 1, rating: { speed: 'too-slow', failure: null } });
  assert.deepEqual(strengthOf([gate([slow])]), { level: 'fair', reasons: [STRENGTH_REASONS.tooSlow] });
  assert.equal(strengthOf([gate([run({ ms: TOO_SLOW_CHECK_MS })])]).level, 'strong', 'exactly ten minutes is not over');
});

test('rateTestStrength: fair when no journey tests are listed, or the mutation check is off', () => {
  assert.deepEqual(strengthOf([gate([run()])], { ...STRONG_CFG, journeyTests: [] }), { level: 'fair', reasons: [STRENGTH_REASONS.noJourneys] });
  assert.deepEqual(strengthOf([gate([run()])], { ...STRONG_CFG, mutation: { ...STRONG_CFG.mutation, mode: 'off' } }), { level: 'fair', reasons: [STRENGTH_REASONS.mutationOff] });
  assert.equal(strengthOf([gate([run()])], { ...STRONG_CFG, mutation: { ...STRONG_CFG.mutation, mode: 'block' } }).level, 'strong');
  // The default config lists no journeys and has the mutation check off.
  assert.deepEqual(strengthOf([gate([run()])], DEFAULT_CONFIG).reasons, [STRENGTH_REASONS.noJourneys, STRENGTH_REASONS.mutationOff]);
});

test('rateTestStrength: a weak reason outranks fair ones, and weak reasons come first', () => {
  const s = strengthOf([gate([run({ pass: false, rating: { speed: 'too-slow', failure: 'unreadable' }, ms: TOO_SLOW_CHECK_MS * 2 })], [{ cmd: 'npm test' }])], DEFAULT_CONFIG);
  assert.deepEqual(s, { level: 'weak', reasons: [STRENGTH_REASONS.flaky, STRENGTH_REASONS.unreadable, STRENGTH_REASONS.tooSlow, STRENGTH_REASONS.noJourneys, STRENGTH_REASONS.mutationOff] });
});

test('rateTestStrength: missing or unreadable data is a reason, never a throw', () => {
  for (const stats of [undefined, null, 'x', 3, {}, [null, 'x', { cmd: 4 }]]) {
    assert.deepEqual(rateTestStrength(stats, STRONG_CFG), { level: 'fair', reasons: [STRENGTH_REASONS.unrecorded] }, String(stats));
  }
  for (const cfg of [undefined, null, 'x', [], { checks: 'npm test', journeyTests: 'e2e', mutation: 'on' }]) {
    const s = rateTestStrength([], cfg);
    assert.equal(s.level, 'weak', String(cfg));
    assert.deepEqual(s.reasons, [STRENGTH_REASONS.none, STRENGTH_REASONS.noJourneys, STRENGTH_REASONS.mutationOff]);
  }
  // A figure that is not a number counts as nothing.
  assert.equal(rateTestStrength([{ cmd: 'x', runs: 1, medianMs: 'slow', failures: 'a', unreadable: null, flaky: NaN, unrated: 0 }], STRONG_CFG).level, 'strong');
});

test('rateTestStrength: every reason is a short fixed sentence', () => {
  for (const r of Object.values(STRENGTH_REASONS)) {
    assert.match(r, /^[A-Z][^\n]*\.$/);
    assert.ok(r.length <= 120, r);
  }
});

test('recentGateJobs: the jobs with a gate record, most recently updated first, at most RECENT_GATE_JOBS', () => {
  assert.equal(RECENT_GATE_JOBS, 20);
  const jobs = [
    { id: 'old', updatedAt: '2026-01-01T00:00:00.000Z', lastGate: { checks: [] } },
    { id: 'none', updatedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'new', updatedAt: '2026-06-01T00:00:00.000Z', lastGate: { checks: [] } },
    { id: 'undated', lastGate: { checks: [] } },
    null,
    'x',
  ];
  const ids = (list: unknown[]) => list.map((j) => (typeof j === 'object' && j !== null && 'id' in j ? j.id : null));
  assert.deepEqual(ids(recentGateJobs(jobs)), ['new', 'old', 'undated']);
  assert.deepEqual(ids(recentGateJobs(jobs, 1)), ['new']);
  assert.deepEqual(recentGateJobs('not a list'), []);
  const many = Array.from({ length: 30 }, (_, i) => ({ id: i, updatedAt: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`, lastGate: {} }));
  assert.equal(recentGateJobs(many).length, 20);
  assert.deepEqual(ids(recentGateJobs(many)).slice(0, 2), [29, 28]);
});
