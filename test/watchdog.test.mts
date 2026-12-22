// The headless runner's watchdog rules (#127): which CLI failures are outages, how long to wait, the durable state, and
// whether watch mode passes again. The runner's behaviour with them is in test/job-runner.test.mts ("headless run: ...").
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OUTAGE_MAX_WAITS,
  failureKey,
  outageWaitMs,
  readRunnerState,
  transientCliError,
  watchAgain,
} from '../factory/lib/core.mts';

test('transientCliError knows a rate limit, an overload, a gateway error and the network, and nothing else', () => {
  for (const d of ['API Error: 429 {"type":"rate_limit_error"}', 'Rate limited, try later', 'Claude usage limit reached', 'API Error: 529 Overloaded',
    '502 Bad Gateway', 'Service Unavailable', 'connect ECONNREFUSED 127.0.0.1:443', 'getaddrinfo ENOTFOUND api.anthropic.com', 'socket hang up', 'TypeError: fetch failed',
    '[429] RESOURCE_EXHAUSTED', 'Quota exceeded for quota metric', 'ThrottlingException: Rate exceeded', 'THROTTLING']) {
    assert.equal(transientCliError(d), true, d);
  }
  for (const d of ['not signed in', 'Credit balance is too low', 'the CLI exited 1', 'invalid model name', 'port 4290 in use', '', null, 42]) {
    assert.equal(transientCliError(d), false, String(d));
  }
});

test('outageWaitMs doubles from one unit to 30 and gives up after OUTAGE_MAX_WAITS', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => outageWaitMs(n)), [1, 2, 4, 8, 16, 30, 30].map((m) => m * 60_000));
  assert.equal(outageWaitMs(OUTAGE_MAX_WAITS, 1), 30);
  assert.equal(outageWaitMs(OUTAGE_MAX_WAITS + 1), null);
  for (const bad of [0, -1, 1.5, '2', null]) assert.equal(outageWaitMs(bad), null, String(bad));
  const total = Array.from({ length: OUTAGE_MAX_WAITS }, (_, i) => outageWaitMs(i + 1, 1)).reduce((a: number, b) => a + (b ?? 0), 0);
  assert.ok(total >= 4 * 60 && total <= 6 * 60, `about five hours of minutes in all, got ${total}`);
});

test('readRunnerState keeps fresh counts and the last run, and reads anything broken as empty', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const key = failureKey('7-x', { stage: 'build', round: 2, specRound: 1 }, 'factory-builder');
  assert.equal(key, '["7-x","build",2,1,"factory-builder"]');
  const text = JSON.stringify({
    failures: { [key]: { n: 1, at: '2026-12-14T11:00:00Z' }, old: { n: 1, at: '2026-11-01T00:00:00Z' }, bad: { n: 0, at: '2026-12-14T11:00:00Z' }, worse: 'x' },
    outage: 3,
    lastRun: { at: '2026-12-14T11:30:00Z', stopped: { reason: 'outage', detail: 'API Error: 529' } },
  });
  assert.deepEqual(readRunnerState(text, now), {
    failures: { [key]: { n: 1, at: '2026-12-14T11:00:00Z' } },
    outage: 3,
    lastRun: { at: '2026-12-14T11:30:00Z', stopped: { reason: 'outage', detail: 'API Error: 529' } },
  });
  const empty = { failures: {}, outage: 0, lastRun: null };
  for (const bad of [null, '', 'not json', '[]', '{"outage":-2,"failures":[],"lastRun":{"stopped":1}}']) assert.deepEqual(readRunnerState(bad, now), empty, String(bad));
  assert.deepEqual(readRunnerState('{"lastRun":{"at":"t","stopped":null}}', now).lastRun, { at: 't', stopped: null });
});

test('watchAgain passes again after a dry queue, an outage or a job script failure, and ends on anything a pass would repeat', () => {
  assert.equal(watchAgain(null), 'again');
  for (const reason of ['outage', 'job-script', 'block-failed']) assert.equal(watchAgain({ reason, detail: null }), 'again', reason);
  for (const reason of ['aborted', 'lock-held', 'cli-error', 'refused-command', 'internal', 'new-reason']) assert.equal(watchAgain({ reason, detail: null }), 'end', reason);
  assert.equal(watchAgain('odd'), 'end');
});
