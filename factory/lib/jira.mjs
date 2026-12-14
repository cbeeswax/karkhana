// Jira Cloud (REST v3) behind the tracker interface (hosts.mjs). Each request runs jira-request.mjs as a child process
// through execFileSync, so the interface stays synchronous like gh's; FACTORY_JIRA names a Node script that stands in
// for it, so tests play Jira on every OS. The account comes only from FACTORY_JIRA_EMAIL and FACTORY_JIRA_TOKEN, read
// from the environment, and no error message repeats either. This adapter reads tickets and their comments and posts
// comments, sets the factory's labels as Jira labels, reopens through a workflow transition, files and edits tickets
// (a split's children as sub-tasks of their parent), links a ticket to its pull request and finishes it on merge.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  adfToText,
  jiraQueries,
  markdownToAdf,
  pickIssueType,
  pickTransition,
} from './core.mjs';
import { HostError } from './hosts.mjs';

export const JIRA_EMAIL = 'FACTORY_JIRA_EMAIL';
export const JIRA_TOKEN = 'FACTORY_JIRA_TOKEN';
const REQUEST = fileURLToPath(new URL('./jira-request.mjs', import.meta.url));
const PAGE = 100;
const PAGES_MAX = 50;
const DETAIL_MAX = 200;
const SOURCE_FIELDS = ['description', 'status'];
const TICKET_FIELDS = ['summary', 'description', 'labels'];

/** Jira's own words from an error answer: errorMessages and the values of errors, on one line, cut short. */
function errorDetail(body) {
  if (!body || typeof body !== 'object') return '';
  const words = [...(Array.isArray(body.errorMessages) ? body.errorMessages : []), ...Object.values(body.errors && typeof body.errors === 'object' ? body.errors : {})];
  const text = words.filter((w) => typeof w === 'string').join(' ').replace(/\s+/g, ' ').trim();
  return text ? `: ${text.slice(0, DETAIL_MAX)}` : '';
}

/** A Jira project's issues as the factory's tracker, for a config hostChoice accepted. `env` is read on each call. */
export function jiraTracker(cfg, env = process.env) {
  const jira = cfg.tracker.jira;
  const base = jira.baseUrl.replace(/\/+$/, '');
  const queries = jiraQueries(jira, cfg.label);
  const enabled = Boolean(env[JIRA_EMAIL] && env[JIRA_TOKEN]);
  // Belt and braces: whatever comes back is cleaned of the account before it reaches a message.
  const secrets = [env[JIRA_EMAIL], env[JIRA_TOKEN]].filter((s) => typeof s === 'string' && s);
  const clean = (s) => secrets.reduce((text, secret) => text.split(secret).join('[redacted]'), String(s));
  const fail = (text) => { const msg = clean(text); throw new HostError(msg, msg); };

  /** One request: the parsed body of a 2xx answer, else a HostError naming the method, path and status. */
  function call(method, path, body) {
    if (!enabled) fail(`Jira is not set up: set ${JIRA_EMAIL} and ${JIRA_TOKEN} in the environment`);
    const what = `Jira ${method} ${path}`;
    let out;
    try {
      out = execFileSync(process.execPath, [env.FACTORY_JIRA || REQUEST], { input: JSON.stringify({ method, url: `${base}${path}`, body }), encoding: 'utf8', env, timeout: 60_000, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      fail(`${what} failed: the request did not run (${e.code ?? `exit ${e.status}`})`);
    }
    let res;
    try { res = JSON.parse(out); } catch { fail(`${what} failed: no readable answer`); }
    if (res && typeof res.error === 'string') fail(`${what} failed: ${res.error}`);
    if (!res || !Number.isInteger(res.status)) fail(`${what} failed: no readable answer`);
    if (res.status < 200 || res.status > 299) fail(`${what} failed: HTTP ${res.status}${errorDetail(res.body)}`);
    return res.body;
  }

  /** Every issue a JQL query finds, page by page (the /search/jql endpoint pages by token), up to 50 pages. */
  function search(jql, fields) {
    const issues = [];
    let nextPageToken;
    for (let page = 0; page < PAGES_MAX; page++) {
      const body = call('POST', '/rest/api/3/search/jql', { jql, fields, maxResults: PAGE, ...(nextPageToken ? { nextPageToken } : {}) });
      if (!body || !Array.isArray(body.issues)) fail('Jira search failed: the answer has no issues list');
      issues.push(...body.issues);
      nextPageToken = body.nextPageToken;
      if (!nextPageToken || body.isLast === true) break;
    }
    return issues;
  }

  const fieldsOf = (issue) => (issue.fields && typeof issue.fields === 'object' ? issue.fields : {});
  const open = (issue) => fieldsOf(issue).status?.statusCategory?.key !== 'done';
  const labels = (issue) => (Array.isArray(fieldsOf(issue).labels) ? fieldsOf(issue).labels : []);
  const ticket = (issue) => ({ id: issue.key, title: fieldsOf(issue).summary ?? '', body: adfToText(fieldsOf(issue).description), labels: labels(issue), url: `${base}/browse/${issue.key}` });
  const keyPath = (id) => `/rest/api/3/issue/${encodeURIComponent(String(id))}`;
  const issuePath = (id, fields) => `${keyPath(id)}?fields=${fields.join(',')}`;

  const quiet = (fn) => { try { fn(); } catch (e) { if (!(e instanceof HostError)) throw e; } };
  /** Sends the transition pickTransition chooses from those the issue offers now; throws a HostError when none fits. */
  function transition(id, want) {
    const offered = call('GET', `${keyPath(id)}/transitions`);
    const pick = pickTransition(offered?.transitions, want);
    if (pick.problem) fail(`Jira ${id}: ${pick.problem}`);
    call('POST', `${keyPath(id)}/transitions`, { transition: { id: pick.id } });
  }

  // The project's issue types, read once per tracker and only when a ticket is filed.
  let types = null;
  const issueTypes = () => {
    if (types === null) types = call('GET', `/rest/api/3/issue/createmeta/${encodeURIComponent(jira.project)}/issuetypes`)?.issueTypes ?? [];
    return types;
  };

  const tracker = {
    name: 'jira',
    enabled,
    readyTickets: () => search(queries.ready, TICKET_FIELDS).map((i) => { const t = ticket(i); return { id: t.id, title: t.title, body: t.body, labels: t.labels }; }),
    openTicketIds: () => search(queries.open, []).map((i) => i.key),
    openTickets: () => search(queries.open, TICKET_FIELDS).map(ticket),
    ticket: (id) => { const t = ticket(call('GET', issuePath(id, TICKET_FIELDS))); return { id: t.id, title: t.title, body: t.body, url: t.url }; },
    ticketStatus: (id) => { const i = call('GET', issuePath(id, ['status', 'labels'])); return { open: open(i), labels: labels(i) }; },
    // Each comment's author is only its account id: trust needs no more (trustedComment), and no email or name is kept.
    // Jira has no author association, so role is null. Pages by startAt, oldest first, up to 50 pages.
    comments: (id) => {
      const out = [];
      for (let page = 0; page < PAGES_MAX; page++) {
        const body = call('GET', `${keyPath(id)}/comment?orderBy=created&maxResults=${PAGE}&startAt=${out.length}`);
        const list = body && Array.isArray(body.comments) ? body.comments : fail('Jira comments failed: the answer has no comments list');
        for (const c of list) {
          const when = Date.parse(c.created);
          out.push({ id: String(c.id), body: adfToText(c.body), createdAt: Number.isNaN(when) ? null : new Date(when).toISOString(), author: typeof c.author?.accountId === 'string' ? c.author.accountId : null, role: null });
        }
        if (!list.length || out.length >= (Number.isInteger(body.total) ? body.total : 0)) break;
      }
      return out;
    },
    // As gh's comment, a failure is not thrown: a comment is a courtesy, and the job goes on without it.
    comment: (id, body) => {
      try {
        call('POST', `${keyPath(id)}/comment`, { body: markdownToAdf(body) });
      } catch (e) {
        if (!(e instanceof HostError)) throw e;
      }
    },
    // The factory's labels are Jira labels, changed in place; as with gh, a failure is not thrown.
    addLabel: (id, name) => quiet(() => call('PUT', keyPath(id), { update: { labels: [{ add: name }] } })),
    removeLabel: (id, name) => quiet(() => call('PUT', keyPath(id), { update: { labels: [{ remove: name }] } })),
    // A Jira label exists once an issue carries it: there is nothing to create.
    ensureLabel: () => {},
    // Back to an open status through the workflow transition tracker.jira.transitions.reopen names (or, with none
    // named, the first that leads outside Done), then the comment. A missing transition throws, naming what is available.
    reopen: (id, comment) => {
      transition(id, { name: jira.transitions?.reopen ?? null, toDone: false });
      tracker.comment(id, comment);
    },
    // A ticket with a parent (a split's child) is a sub-task of it; any other (a lesson's ticket) a plain issue. The
    // issue type comes from tracker.jira.issueType or subtaskType, or else from the project's own list (pickIssueType).
    create: ({ title, body, labels, parent }) => {
      const subtask = parent !== undefined && parent !== null;
      const type = pickIssueType(issueTypes(), { name: subtask ? jira.subtaskType ?? null : jira.issueType ?? null, subtask });
      if (type.problem) fail(`Jira create failed: ${type.problem}`);
      const fields = { project: { key: jira.project }, summary: title, description: markdownToAdf(body), labels: [...labels], issuetype: { id: type.id }, ...(subtask ? { parent: { key: String(parent) } } : {}) };
      const made = call('POST', '/rest/api/3/issue', { fields });
      if (!made || typeof made.key !== 'string') fail('Jira create failed: the answer has no issue key');
      return { id: made.key, url: `${base}/browse/${made.key}` };
    },
    edit: (id, { title, body }) => { call('PUT', keyPath(id), { fields: { summary: title, description: markdownToAdf(body) } }); },
    // A remote link to the pull request. Its globalId is derived from the url, so linking twice updates one link.
    linkPull: (id, { url, title }) => {
      call('POST', `${keyPath(id)}/remotelink`, { globalId: `factory-pull:${url}`, object: { url, title: title ?? url } });
    },
    // Into Done through tracker.jira.transitions.done (or the first transition into Done); a ticket already done is left alone.
    resolve: (id) => {
      if (!tracker.ticketStatus(id).open) return;
      transition(id, { name: jira.transitions?.done ?? null, toDone: true });
    },
    findBySource: (key, state) => {
      const line = `Factory-Source: ${key}`;
      const hit = search(queries.source(key, state), SOURCE_FIELDS).find((i) => adfToText(fieldsOf(i).description).split('\n').some((l) => l.trim() === line));
      return hit ? { id: hit.key, open: open(hit) } : null;
    },
  };
  return tracker;
}
