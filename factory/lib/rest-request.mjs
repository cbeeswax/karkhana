// One REST request, run by rest.mjs as a child process so the tracker and code host interfaces stay synchronous without
// an npm dependency: reads { method, url, body, contentType, auth: { user, token } } as JSON on stdin, where user and
// token name FACTORY_ environment variables (user may be null, as an Azure DevOps token has none), sends it with built-in
// fetch and basic auth from those variables, and prints one JSON line on stdout: { status, body } with body parsed when
// it is JSON, or { error } when no answer came. It never prints the account, and it refuses redirects, so the
// credentials go only to the configured site.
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

// Only the factory's own variables can be named, so a request cannot read any other secret from the environment.
const variable = (name) => (typeof name === 'string' && name.startsWith('FACTORY_') ? process.env[name] ?? '' : '');
const account = Buffer.from(`${variable(req.auth?.user)}:${variable(req.auth?.token)}`).toString('base64');
const headers = { Authorization: `Basic ${account}`, Accept: 'application/json' };
if (req.body !== undefined) headers['Content-Type'] = typeof req.contentType === 'string' ? req.contentType : 'application/json';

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
