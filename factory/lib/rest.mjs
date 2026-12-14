// The REST client of the adapters that speak HTTP themselves (Jira, Azure DevOps). Each request runs rest-request.mjs
// as a child process through execFileSync, so the interfaces stay synchronous like gh's; a stub variable (FACTORY_JIRA,
// FACTORY_AZURE) names a Node script that stands in for it, so tests play the service on every OS. The account is read
// only from the environment variables the adapter names, and no message repeats it.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HostError } from './hosts.mjs';

const REQUEST = fileURLToPath(new URL('./rest-request.mjs', import.meta.url));

/**
 * A client for `base`: `{ enabled, call, fail }`. name: the service, in messages. user and token: the environment
 * variables of the account (user null for a token alone). stub: the variable naming a stand-in script. detail(body):
 * the service's own words from an error answer, as ': ...' or ''.
 */
export function restClient({ name, base, env, user, token, stub, detail }) {
  const vars = [user, token].filter(Boolean);
  const enabled = vars.every((v) => Boolean(env[v]));
  // Belt and braces: whatever comes back is cleaned of the account before it reaches a message.
  const secrets = vars.map((v) => env[v]).filter((s) => typeof s === 'string' && s);
  const clean = (s) => secrets.reduce((text, secret) => text.split(secret).join('[redacted]'), String(s));
  const fail = (text) => { const msg = clean(text); throw new HostError(msg, msg); };

  /** One request: the parsed body of a 2xx answer, else a HostError naming the method, path and status. */
  function call(method, path, body, contentType) {
    if (!enabled) fail(`${name} is not set up: set ${vars.join(' and ')} in the environment`);
    const what = `${name} ${method} ${path}`;
    const input = JSON.stringify({ method, url: `${base}${path}`, body, contentType, auth: { user: user ?? null, token } });
    let out;
    try {
      out = execFileSync(process.execPath, [env[stub] || REQUEST], { input, encoding: 'utf8', env, timeout: 60_000, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      fail(`${what} failed: the request did not run (${e.code ?? `exit ${e.status}`})`);
    }
    let res;
    try { res = JSON.parse(out); } catch { fail(`${what} failed: no readable answer`); }
    if (res && typeof res.error === 'string') fail(`${what} failed: ${res.error}`);
    if (!res || !Number.isInteger(res.status)) fail(`${what} failed: no readable answer`);
    if (res.status < 200 || res.status > 299) fail(`${what} failed: HTTP ${res.status}${detail(res.body)}`);
    return res.body;
  }

  return { enabled, call, fail };
}
