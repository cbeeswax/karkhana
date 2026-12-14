// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// The factory as a service (E6.3, E6.4): `node factory/bin/serve.mjs` runs a pass (collect, then the headless
// orchestrator) every serve.intervalMinutes, and at once when the tracker or code host calls its webhook. These are
// its decisions: the config check, whether a webhook call is genuine, and how long to wait.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isPlain } from './paths.mjs';

export const SERVE_DEFAULTS = { intervalMinutes: 10, port: 8080, host: '127.0.0.1', collect: true, once: false };
// A webhook storm cannot run passes back to back: the next pass waits at least this long after the last one began.
export const MIN_PASS_GAP_MS = 60_000;

/** What is wrong with the `serve` block: intervalMinutes 1 to 1440, port and dashboardPort 1 to 65535, host a name or address, collect a boolean. */
export function serveConfigProblems(cfg) {
  const s = isPlain(cfg) ? cfg.serve : undefined;
  if (s === undefined) return [];
  if (!isPlain(s)) return ['serve must be an object with intervalMinutes, port, host, collect and dashboardPort.'];
  const problems = [];
  if (s.intervalMinutes !== undefined && !(Number.isInteger(s.intervalMinutes) && s.intervalMinutes >= 1 && s.intervalMinutes <= 1440)) problems.push(`serve.intervalMinutes must be a whole number from 1 to 1440 (it is ${JSON.stringify(s.intervalMinutes)}).`);
  for (const key of ['port', 'dashboardPort']) {
    if (s[key] !== undefined && !(Number.isInteger(s[key]) && s[key] >= 1 && s[key] <= 65535)) problems.push(`serve.${key} must be a port number from 1 to 65535 (it is ${JSON.stringify(s[key])}).`);
  }
  if (s.port !== undefined && s.port === s.dashboardPort) problems.push('serve.port and serve.dashboardPort must differ.');
  if (s.host !== undefined && !(typeof s.host === 'string' && /^[A-Za-z0-9.:-]{1,253}$/.test(s.host))) problems.push(`serve.host must be a host name or address, such as 0.0.0.0 in a container (it is ${JSON.stringify(s.host)}).`);
  if (s.collect !== undefined && typeof s.collect !== 'boolean') problems.push(`serve.collect must be true or false (it is ${JSON.stringify(s.collect)}).`);
  for (const key of Object.keys(s)) if (!['intervalMinutes', 'port', 'host', 'collect', 'dashboardPort'].includes(key)) problems.push(`serve has an unknown key ${JSON.stringify(key)}; it takes intervalMinutes, port, host, collect and dashboardPort.`);
  return problems;
}

const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Is a webhook call genuine? `headers` with lower-case names, `body` the raw bytes or text, `secret` the shared secret
 * (FACTORY_WEBHOOK_SECRET). GitHub signs the body (X-Hub-Signature-256: sha256=<HMAC>); GitLab sends the secret as
 * X-Gitlab-Token; anything else, Azure DevOps service hooks and Jira webhooks included, sends it as
 * `Authorization: Bearer <secret>`. Compared in constant time. With no secret set the webhook is off.
 * Returns `{ ok: true, from }` or `{ ok: false, reason }`.
 */
export function verifyWebhook(headers, body, secret) {
  if (typeof secret !== 'string' || secret.length < 16) return { ok: false, reason: 'the webhook is off: set FACTORY_WEBHOOK_SECRET to at least 16 characters' };
  const h = isPlain(headers) ? headers : {};
  const signature = h['x-hub-signature-256'];
  if (typeof signature === 'string') {
    const want = `sha256=${createHmac('sha256', secret).update(body ?? '').digest('hex')}`;
    return same(signature, want) ? { ok: true, from: 'github' } : { ok: false, reason: 'the GitHub signature does not match' };
  }
  if (typeof h['x-gitlab-token'] === 'string') return same(h['x-gitlab-token'], secret) ? { ok: true, from: 'gitlab' } : { ok: false, reason: 'the GitLab token does not match' };
  const bearer = /^Bearer (.+)$/.exec(String(h.authorization ?? ''))?.[1];
  if (bearer !== undefined) return same(bearer, secret) ? { ok: true, from: 'bearer' } : { ok: false, reason: 'the bearer token does not match' };
  return { ok: false, reason: 'no signature, GitLab token or bearer token' };
}

/**
 * How long the service waits before its next pass, in ms: until `intervalMinutes` after the last pass began, or, when
 * a webhook asked for one since, until MIN_PASS_GAP_MS after it began. Never below 0.
 */
export function nextPassDelay({ lastStart, now, intervalMinutes, woken }) {
  const due = lastStart + (woken ? MIN_PASS_GAP_MS : intervalMinutes * 60_000);
  return Math.max(0, due - now);
}
