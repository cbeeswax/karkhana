// Tests of factory/lib/core/serve.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  MIN_PASS_GAP_MS,
  nextPassDelay,
  serveConfigProblems,
  verifyWebhook,
} from '../factory/lib/core.mts';
import type { WebhookVerdict } from '../factory/lib/core/serve.mts';
import {
  sig,
} from './core-shared.mts';


test('serve: the config check, which webhook calls are genuine, and when the next pass starts (#137)', () => {
  assert.deepEqual(serveConfigProblems({}), []);
  assert.deepEqual(serveConfigProblems({ serve: { intervalMinutes: 15, port: 8080, host: '0.0.0.0', collect: false, dashboardPort: 8081 } }), []);
  assert.deepEqual(serveConfigProblems({ serve: { intervalMinutes: 0, port: 70000, host: 'a b', collect: 'no', dashboardPort: 8080, cron: '*' } }), [
    'serve.intervalMinutes must be a whole number from 1 to 1440 (it is 0).',
    'serve.port must be a port number from 1 to 65535 (it is 70000).',
    'serve.host must be a host name or address, such as 0.0.0.0 in a container (it is "a b").',
    'serve.collect must be true or false (it is "no").',
    'serve has an unknown key "cron"; it takes intervalMinutes, port, host, collect and dashboardPort.',
  ]);
  assert.deepEqual(serveConfigProblems({ serve: { port: 9000, dashboardPort: 9000 } }), ['serve.port and serve.dashboardPort must differ.']);
  const secret = 'x'.repeat(24);
  const body = Buffer.from('{"a":1}');
  const sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  assert.deepEqual(verifyWebhook({ 'x-hub-signature-256': sig }, body, secret), { ok: true, from: 'github' });
  assert.deepEqual(verifyWebhook({ 'x-hub-signature-256': sig }, Buffer.from('{"a":2}'), secret), { ok: false, reason: 'the GitHub signature does not match' });
  assert.deepEqual(verifyWebhook({ 'x-hub-signature-256': 'sha256=short' }, body, secret).ok, false, 'a signature of another length is refused, not thrown on');
  assert.deepEqual(verifyWebhook({ 'x-gitlab-token': secret }, body, secret), { ok: true, from: 'gitlab' });
  assert.deepEqual(verifyWebhook({ authorization: `Bearer ${secret}` }, body, secret), { ok: true, from: 'bearer' });
  assert.deepEqual(verifyWebhook({ authorization: 'Basic abc' }, body, secret), { ok: false, reason: 'no signature, GitLab token or bearer token' });
  const reasonOf = (v: WebhookVerdict): string => (v.ok ? '' : v.reason);
  for (const weak of [undefined, '', 'short']) assert.match(reasonOf(verifyWebhook({ authorization: `Bearer ${weak}` }, body, weak)), /^the webhook is off/);
  assert.equal(nextPassDelay({ lastStart: 0, now: 1000, intervalMinutes: 10, woken: false }), 600_000 - 1000);
  assert.equal(nextPassDelay({ lastStart: 0, now: 1000, intervalMinutes: 10, woken: true }), MIN_PASS_GAP_MS - 1000);
  assert.equal(nextPassDelay({ lastStart: 0, now: 700_000, intervalMinutes: 10, woken: false }), 0, 'a pass that ran past the interval starts the next at once');
});
