// GitHub behind the tracker and code host interfaces (hosts.mjs): each method issues exactly the gh call the factory
// made before the interfaces existed, so a FACTORY_GH stub logs the same arguments, bodies and order.
import {
  GH_ENABLED,
  gh,
  ghTry,
} from './env.mjs';
import { HostError } from './hosts.mjs';

/** Runs gh, turning a disabled GitHub or a failing gh into a HostError that keeps gh's message and stderr. */
function run(args, opts) {
  if (!GH_ENABLED) throw new HostError('GitHub is disabled (FACTORY_NO_GH is set)', 'GitHub disabled');
  try {
    return gh(args, opts);
  } catch (e) {
    throw new HostError(e.message, String(e.stderr || e.message).trim(), e.stderr);
  }
}

const labelNames = (labels) => (Array.isArray(labels) ? labels.map((l) => l.name) : labels);
const lastLine = (out) => out.split(/\r?\n/).pop();

/** GitHub Issues as the factory's tracker. */
export function githubTracker(cfg) {
  return {
    name: 'github',
    enabled: GH_ENABLED,
    readyTickets: () => JSON.parse(run(['issue', 'list', '--label', cfg.label, '--state', 'open', '--limit', '200', '--json', 'number,title,body,labels']))
      .map((i) => ({ id: i.number, title: i.title, body: i.body, labels: labelNames(i.labels) })),
    openTicketIds: () => JSON.parse(run(['issue', 'list', '--state', 'open', '--limit', '1000', '--json', 'number'])).map((i) => i.number),
    openTickets: () => JSON.parse(run(['issue', 'list', '--state', 'open', '--limit', '1000', '--json', 'number,title,body,labels,url']))
      .map((i) => ({ id: i.number, title: i.title, body: i.body, labels: labelNames(i.labels), url: i.url })),
    ticket: (id) => {
      const t = JSON.parse(run(['issue', 'view', String(id), '--json', 'number,title,body,url']));
      return { id: t.number, title: t.title, body: t.body, url: t.url };
    },
    ticketStatus: (id) => {
      const t = JSON.parse(run(['issue', 'view', String(id), '--json', 'state,labels']));
      return { open: t.state === 'OPEN', labels: labelNames(t.labels) };
    },
    comments: (id) => JSON.parse(run(['issue', 'view', String(id), '--json', 'comments'])).comments
      .map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, author: c.author && c.author.login, role: c.authorAssociation })),
    comment: (id, body) => { ghTry(['issue', 'comment', String(id), '--body', body]); },
    addLabel: (id, name) => {
      if (ghTry(['issue', 'edit', String(id), '--add-label', name]).ok) return;
      ghTry(['label', 'create', name, '--color', name === `${cfg.label}:needs-human` ? 'D93F0B' : 'FBCA04']);
      ghTry(['issue', 'edit', String(id), '--add-label', name]);
    },
    removeLabel: (id, name) => { ghTry(['issue', 'edit', String(id), '--remove-label', name]); },
    ensureLabel: (name) => { ghTry(['label', 'create', name, '--color', 'BFD4F2']); },
    create: ({ title, body, labels }) => {
      const url = lastLine(run(['issue', 'create', '--title', title, '--label', labels.join(','), '--body-file', '-'], { input: body }));
      const last = url.split('/').pop();
      return { id: /^\d+$/.test(last) ? Number(last) : null, url };
    },
    edit: (id, { title, body }) => { run(['issue', 'edit', String(id), '--title', title, '--body-file', '-'], { input: body }); },
    reopen: (id, comment) => { run(['issue', 'reopen', String(id), '--comment', comment]); },
    // The pull request body's Closes #<n> links the issue and closes it on merge, so neither needs a gh call.
    linkPull: () => {},
    resolve: () => {},
    assignedToMe: () => JSON.parse(run(['issue', 'list', '--assignee', '@me', '--state', 'open', '--limit', '1000', '--json', 'number'])).map((i) => i.number),
    findBySource: (key, state) => {
      const found = JSON.parse(run(['issue', 'list', '--state', state, '--search', `"Factory-Source: ${key}" in:body`, '--json', 'number,state', '--limit', '1']));
      if (!Array.isArray(found)) throw new Error('the search did not return a list');
      if (!found.length) return null;
      return { id: found[0]?.number, open: found[0]?.state === 'OPEN' };
    },
  };
}

/** The default branch `gh repo view` names, or null when it names none; a gh that fails or prints no JSON throws a HostError. */
function defaultBranch() {
  const out = run(['repo', 'view', '--json', 'defaultBranchRef'], { timeout: 30_000 });
  let view;
  try { view = JSON.parse(out); } catch { throw new HostError('gh repo view printed no JSON'); }
  return view?.defaultBranchRef?.name ?? null;
}

/**
 * GitHub pull requests as the factory's code host. `merge` merges only the head it is given (--match-head-commit).
 * Ensures (AC4): `defaultBranch()` returns the repository's default branch as gh names it (unchecked), or null, and
 * throws a HostError when gh fails, times out after 30 seconds or prints no JSON.
 */
export function githubCodeHost() {
  return {
    name: 'github',
    enabled: GH_ENABLED,
    openPull: ({ head, base, title, body }) => {
      const url = lastLine(run(['pr', 'create', '--head', head, '--base', base, '--title', title, '--body-file', '-'], { input: body }));
      return { url, number: Number(url.split('/').pop()) };
    },
    updatePull: (number, { body }) => { run(['pr', 'edit', String(number), '--body-file', '-'], { input: body }); },
    pull: (number) => {
      const r = ghTry(['pr', 'view', String(number), '--json', 'state,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup']);
      try { return r.ok ? JSON.parse(r.out) : null; } catch { return null; }
    },
    merge: (number, { method, head, body }) => {
      if (method === 'rebase') run(['pr', 'merge', String(number), '--rebase', '--match-head-commit', head]);
      else run(['pr', 'merge', String(number), `--${method}`, '--match-head-commit', head, '--body-file', '-'], { input: body });
    },
    watchChecks: (number, { intervalSeconds, timeoutMs }) => {
      ghTry(['pr', 'checks', String(number), '--required', '--watch', '--fail-fast', '--interval', String(intervalSeconds)], { timeout: timeoutMs });
    },
    closePull: (number) => { ghTry(['pr', 'close', String(number)]); },
    // What people said on the pull request (#502): its comments and reviews, and its line comments from the REST API
    // (the first 100; an empty list when that call fails). Throws a HostError when gh cannot read the pull request.
    pullFeedback: (number) => {
      const { comments, reviews } = JSON.parse(run(['pr', 'view', String(number), '--json', 'comments,reviews']));
      const r = ghTry(['api', `repos/{owner}/{repo}/pulls/${number}/comments?per_page=100`]);
      let lines = [];
      try { lines = r.ok ? JSON.parse(r.out) : []; } catch { lines = []; }
      return { comments, reviews, lines };
    },
    // A GitHub release on an existing tag; returns its url.
    publishRelease: ({ tag, title, notes }) => ({ url: lastLine(run(['release', 'create', tag, '--verify-tag', '--title', title, '--notes-file', '-'], { input: notes })) }),
    defaultBranch,
  };
}
