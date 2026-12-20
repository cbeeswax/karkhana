// The tracker (where tickets live) and the code host (where pull requests are opened, read and merged): which
// implementation a config chooses, and the one error their methods throw. Adapters live one file per provider.
import { join } from 'node:path';
import {
  hostChoice,
  pickBaseBranch,
} from './core.mjs';
import {
  ROOT,
  gitTry,
} from './env.mjs';
import { azureCodeHost, azureTracker } from './azure.mjs';
import { fakeTracker } from './fake-tracker.mjs';
import { githubCodeHost, githubTracker } from './github.mjs';
import { gitlabCodeHost, gitlabTracker } from './gitlab.mjs';
import { jiraTracker } from './jira.mjs';

/** A tracker or code host call that failed. `err` is the short text a caller shows; `stderr` is the tool's own, when it had one. */
export class HostError extends Error {
  constructor(message, err, stderr) {
    super(message);
    this.name = 'HostError';
    this.err = err === undefined ? message : err;
    this.stderr = stderr;
  }
}

/** `{ ok: true, value }` from `fn()`, or `{ ok: false, err }` when it throws a HostError. Anything else is rethrown. */
export function attempt(fn) {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    if (e instanceof HostError) return { ok: false, err: e.err };
    throw e;
  }
}

/** The name hostChoice accepts for `key`; throws the problems when the config names an implementation that does not exist. */
function chosen(cfg, key) {
  const choice = hostChoice(cfg);
  if (choice.problems.length) throw new Error(choice.problems.join(' '));
  return choice[key];
}

// The tables are Maps built on each call, so a name can never reach an inherited member, and the cycle with the
// adapters (which import HostError from here) is never read at load time.
export function openTracker(cfg) {
  const make = new Map([
    ['github', () => githubTracker(cfg)],
    ['fake', () => fakeTracker(cfg, join(ROOT, '.factory', 'fake-tracker.json'))],
    ['jira', () => jiraTracker(cfg)],
    ['gitlab', () => gitlabTracker(cfg)],
    ['azure', () => azureTracker(cfg)],
  ]);
  return make.get(chosen(cfg, 'tracker'))();
}

export function openCodeHost(cfg) {
  const make = new Map([['github', () => githubCodeHost(cfg)], ['gitlab', () => gitlabCodeHost(cfg)], ['azure', () => azureCodeHost(cfg)]]);
  return make.get(chosen(cfg, 'codeHost'))();
}

/**
 * The branch a job is cut from or a release is tagged on: pickBaseBranch over the `baseBranch` setting, the code host's
 * default branch, origin/HEAD and the current branch. `ask`: whether this command may ask the host (a job from a ticket
 * with an origin, or a release cut with one).
 * Requires (AC5): `cfg` is a loaded config and `host` a code host from openCodeHost (or an object with `enabled` and
 * `defaultBranch`).
 * Ensures (AC5): with `cfg.baseBranch` set, returns it with no host call and no git command; otherwise asks the host only
 * when `ask` and `host.enabled` are true, reads any throw from it as no answer, and drops a host branch origin cannot
 * fetch, so the result is never worse than origin/HEAD, the current branch and `main`. Never throws for the host's sake.
 */
export function baseBranchOf(cfg, host, ask) {
  if (typeof cfg?.baseBranch === 'string' && cfg.baseBranch) return pickBaseBranch({ configured: cfg.baseBranch });
  let answer = null;
  if (ask && host?.enabled) {
    // Any failure, not only a HostError: an adapter bug must never stop a job start or a cut, which today's rule serves.
    try { answer = host.defaultBranch(); } catch { answer = null; }
  }
  const read = (args) => { const r = gitTry(args); return r.ok ? r.out : null; };
  const facts = { host: answer, originHead: read(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']), current: read(['branch', '--show-current']) };
  const pick = pickBaseBranch(facts);
  if (pick.source !== 'host' || gitTry(['fetch', '--quiet', 'origin', pick.branch]).ok) return pick;
  return pickBaseBranch({ ...facts, host: null });
}
