// One Jira REST request, run by jira.mjs as a child process so the tracker interface stays synchronous without an npm
// dependency: reads { method, url, body } as JSON on stdin, sends it with built-in fetch and the account in
// FACTORY_JIRA_EMAIL and FACTORY_JIRA_TOKEN (basic auth, as Jira Cloud API tokens use), and prints one JSON line on
// stdout: { status, body } with body parsed when it is JSON, or { error } when no answer came. It never prints the
// account, and it refuses redirects, so the credentials go only to the configured site.
import { readFileSync } from 'node:fs';

const TIMEOUT_MS = 30_000;
const BODY_MAX = 2000;

const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

let req;
try {
  req = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  print({ error: 'the request was not JSON' });
  process.exit(0);
}

const account = Buffer.from(`${process.env.FACTORY_JIRA_EMAIL ?? ''}:${process.env.FACTORY_JIRA_TOKEN ?? ''}`).toString('base64');
const headers = { Authorization: `Basic ${account}`, Accept: 'application/json' };
if (req.body !== undefined) headers['Content-Type'] = 'application/json';

try {
  const res = await fetch(req.url, {
    method: req.method,
    headers,
    body: req.body === undefined ? undefined : JSON.stringify(req.body),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text.slice(0, BODY_MAX); }
  print({ status: res.status, body });
} catch (e) {
  // Only a code or a name: a network error's message can repeat the URL, and nothing here may repeat a header.
  print({ error: String(e?.cause?.code ?? (e?.name === 'TimeoutError' ? 'timed out' : 'network error')) });
}
