// Azure DevOps behind the tracker and code host interfaces (hosts.mjs): Azure Boards work items as tickets, Azure Repos
// pull requests as pull requests, both through REST API 7.1 and the shared REST client (rest.mjs). The account is a
// personal access token, read only from FACTORY_AZURE_TOKEN; FACTORY_AZURE names a Node script that stands in for the
// request, so tests play Azure DevOps on every OS. The factory's labels are work item tags, bodies are written as
// Markdown, a work item moves between states its type's own categories name (pickAzureState), and a pull request with
// its policy evaluations comes back in the shape decideHostMerge reads (azurePullView).
import {
  AZURE_CLOSED_CATEGORIES,
  azurePullView,
  azureQueries,
  azureText,
  pickAzureState,
} from './core.mjs';
import { HostError } from './hosts.mjs';
import { restClient } from './rest.mjs';

export const AZURE_TOKEN = 'FACTORY_AZURE_TOKEN';
const V = 'api-version=7.1';
const COMMENTS_V = 'api-version=7.1-preview.4';
const PATCH = 'application/json-patch+json';
const BATCH = 200;
const PAGES_MAX = 50;
// Azure Repos refuses a pull request description longer than this.
const DESCRIPTION_MAX = 4000;
const FIELDS = ['System.Id', 'System.Title', 'System.Description', 'System.Tags', 'System.State', 'System.WorkItemType'];

/** Azure DevOps's own words from an error answer, on one line, cut short. */
function errorDetail(body) {
  const text = body && typeof body === 'object' && typeof body.message === 'string' ? body.message.replace(/\s+/g, ' ').trim() : '';
  return text ? `: ${text.slice(0, 200)}` : '';
}

/** The connection both adapters share, for a config hostChoice accepted. `env` is read when it is made. */
function connect(cfg, env) {
  const azure = cfg.azure;
  const org = azure.organization.replace(/\/+$/, '');
  const project = encodeURIComponent(azure.project);
  const client = restClient({ name: 'Azure DevOps', base: org, env, user: null, token: AZURE_TOKEN, stub: 'FACTORY_AZURE', detail: errorDetail });
  const quiet = (fn) => { try { return fn(); } catch (e) { if (e instanceof HostError) return null; throw e; } };
  return { azure, org, project, ...client, quiet };
}

const tagsOf = (fields) => String(fields?.['System.Tags'] ?? '').split(';').map((t) => t.trim()).filter(Boolean);
const set = (field, value) => ({ op: 'add', path: `/fields/${field}`, value });
const markdown = (field) => ({ op: 'add', path: `/multilineFieldsFormat/${field}`, value: 'Markdown' });

/** Azure Boards work items as the factory's tracker. Ticket ids are work item ids. */
export function azureTracker(cfg, env = process.env) {
  const { azure, org, project, enabled, call, fail, quiet } = connect(cfg, env);
  const itemPath = (id) => `/${project}/_apis/wit/workitems/${encodeURIComponent(String(id))}`;
  const urlOf = (id) => `${org}/${project}/_workitems/edit/${id}`;

  // The project's work item types with their states, read once per tracker.
  let types = null;
  const typeList = () => {
    if (types === null) types = call('GET', `/${project}/_apis/wit/workitemtypes?${V}`)?.value ?? [];
    return Array.isArray(types) ? types : [];
  };
  const statesOf = (type) => typeList().find((t) => t?.name === type)?.states ?? [];
  const closedStates = () => [...new Set(typeList().flatMap((t) => (Array.isArray(t?.states) ? t.states : [])).filter((s) => AZURE_CLOSED_CATEGORIES.includes(s?.category)).map((s) => s.name))];
  const isOpen = (fields) => !AZURE_CLOSED_CATEGORIES.includes(statesOf(fields?.['System.WorkItemType']).find((s) => s?.name === fields?.['System.State'])?.category);
  const queries = () => azureQueries(cfg.label, closedStates());

  /** The work items a WIQL query finds, with their fields, read 200 at a time. */
  function query(wiql) {
    const found = call('POST', `/${project}/_apis/wit/wiql?${V}`, { query: wiql });
    if (!found || !Array.isArray(found.workItems)) fail('Azure DevOps query failed: the answer has no work item list');
    const ids = found.workItems.map((w) => w.id).filter(Number.isInteger);
    const items = [];
    for (let i = 0; i < ids.length; i += BATCH) {
      items.push(...(call('POST', `/${project}/_apis/wit/workitemsbatch?${V}`, { ids: ids.slice(i, i + BATCH), fields: FIELDS })?.value ?? []));
    }
    return items;
  }
  const ticketOf = (item) => {
    const f = item.fields ?? {};
    return { id: item.id, title: f['System.Title'] ?? '', body: azureText(f['System.Description'], item.multilineFieldsFormat?.['System.Description'] ?? null), labels: tagsOf(f), url: urlOf(item.id) };
  };
  const item = (id, expand = '') => call('GET', `${itemPath(id)}?${V}${expand}`);
  const patch = (id, ops) => call('PATCH', `${itemPath(id)}?${V}`, ops, PATCH);
  /** Moves the work item to the state azure.states names, or the first of `category` for its type. */
  function moveTo(id, which, category) {
    const fields = item(id)?.fields ?? {};
    const pick = pickAzureState(statesOf(fields['System.WorkItemType']), { name: azure.states?.[which] ?? null, category });
    if (pick.problem) fail(`Azure DevOps work item ${id}: ${pick.problem}`);
    patch(id, [set('System.State', pick.name)]);
  }
  /** Rewrites the tags with `change` applied; as with gh, a failure is not thrown. */
  const retag = (id, change) => quiet(() => patch(id, [set('System.Tags', change(tagsOf(item(id)?.fields)).join('; '))]));

  const tracker = {
    name: 'azure',
    enabled,
    readyTickets: () => query(queries().ready).map((i) => { const t = ticketOf(i); return { id: t.id, title: t.title, body: t.body, labels: t.labels }; }),
    openTicketIds: () => call('POST', `/${project}/_apis/wit/wiql?${V}`, { query: queries().open })?.workItems?.map((w) => w.id) ?? [],
    openTickets: () => query(queries().open).map(ticketOf),
    ticket: (id) => { const t = ticketOf(item(id)); return { id: t.id, title: t.title, body: t.body, url: t.url }; },
    ticketStatus: (id) => { const f = item(id)?.fields ?? {}; return { open: isOpen(f), labels: tagsOf(f) }; },
    // Each comment's author is only its user id: trust needs no more (trustedComment), and no name or email is kept.
    // Azure DevOps has no author association, so role is null. Pages by continuation token, oldest first.
    comments: (id) => {
      const out = [];
      let token = null;
      for (let page = 0; page < PAGES_MAX; page++) {
        const body = call('GET', `${itemPath(id)}/comments?${COMMENTS_V}&order=asc&$top=200${token ? `&continuationToken=${encodeURIComponent(token)}` : ''}`);
        const list = body && Array.isArray(body.comments) ? body.comments : fail('Azure DevOps comments failed: the answer has no comments list');
        for (const c of list) {
          if (c.isDeleted === true) continue;
          const when = Date.parse(c.createdDate);
          out.push({ id: String(c.id), body: azureText(c.text, c.format ?? null), createdAt: Number.isNaN(when) ? null : new Date(when).toISOString(), author: typeof c.createdBy?.id === 'string' ? c.createdBy.id : null, role: null });
        }
        token = body.continuationToken;
        if (!token) break;
      }
      return out;
    },
    // As gh's comment, a failure is not thrown: a comment is a courtesy, and the job goes on without it.
    comment: (id, body) => { quiet(() => call('POST', `${itemPath(id)}/comments?format=markdown&${COMMENTS_V}`, { text: body })); },
    addLabel: (id, name) => { retag(id, (tags) => (tags.includes(name) ? tags : [...tags, name])); },
    removeLabel: (id, name) => { retag(id, (tags) => tags.filter((t) => t !== name)); },
    // A tag exists once a work item carries it: there is nothing to create.
    ensureLabel: () => {},
    // A split's child is a child of its parent work item (a Hierarchy link); the type is azure.workItemType, or Task.
    create: ({ title, body, labels, parent }) => {
      const type = encodeURIComponent(azure.workItemType ?? 'Task');
      const ops = [set('System.Title', title), set('System.Description', body), markdown('System.Description'), set('System.Tags', labels.join('; '))];
      if (parent !== undefined && parent !== null) ops.push({ op: 'add', path: '/relations/-', value: { rel: 'System.LinkTypes.Hierarchy-Reverse', url: `${org}/_apis/wit/workItems/${encodeURIComponent(String(parent))}` } });
      const made = call('POST', `/${project}/_apis/wit/workitems/$${type}?${V}`, ops, PATCH);
      if (!made || !Number.isInteger(made.id)) fail('Azure DevOps create failed: the answer has no work item id');
      return { id: made.id, url: urlOf(made.id) };
    },
    edit: (id, { title, body }) => { patch(id, [set('System.Title', title), set('System.Description', body), markdown('System.Description')]); },
    reopen: (id, comment) => {
      moveTo(id, 'reopen', 'Proposed');
      tracker.comment(id, comment);
    },
    // A Hyperlink relation to the pull request, added once per url.
    linkPull: (id, { url }) => {
      const relations = item(id, '&$expand=relations')?.relations;
      if (Array.isArray(relations) && relations.some((r) => r?.rel === 'Hyperlink' && r.url === url)) return;
      patch(id, [{ op: 'add', path: '/relations/-', value: { rel: 'Hyperlink', url, attributes: { comment: 'Pull request' } } }]);
    },
    // Into azure.states.done, or the first Completed state of the item's type; a closed work item is left alone.
    resolve: (id) => {
      if (!tracker.ticketStatus(id).open) return;
      moveTo(id, 'done', 'Completed');
    },
    assignedToMe: () => call('POST', `/${project}/_apis/wit/wiql?${V}`, { query: queries().mine })?.workItems?.map((w) => w.id) ?? [],
    findBySource: (key, state) => {
      const line = `Factory-Source: ${key}`;
      const hit = query(queries().source(key, state)).find((i) => ticketOf(i).body.split('\n').some((l) => l.trim() === line));
      return hit ? { id: hit.id, open: isOpen(hit.fields) } : null;
    },
  };
  return tracker;
}

/** Waits `ms` without a busy loop, so the adapter can poll synchronously. */
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Azure Repos pull requests as the factory's code host. `merge` completes only at the head it is given.
 * Ensures (AC4): `defaultBranch()` returns the repository's `defaultBranch` without its `refs/heads/` (unchecked), or
 * null when the field is missing or is not under `refs/heads/`, and throws a HostError when the request fails.
 */
export function azureCodeHost(cfg, env = process.env) {
  const { azure, org, project, enabled, call, quiet } = connect(cfg, env);
  const repo = encodeURIComponent(azure.repository);
  const pullPath = (number) => `/${project}/_apis/git/repositories/${repo}/pullrequests/${encodeURIComponent(String(number))}?${V}`;
  const CUT = `\n\n(cut: Azure Repos keeps ${DESCRIPTION_MAX} characters)`;
  const cut = (body) => (body.length > DESCRIPTION_MAX ? `${body.slice(0, DESCRIPTION_MAX - CUT.length)}${CUT}` : body);
  const read = (number) => {
    const pr = call('GET', pullPath(number));
    const projectId = pr?.repository?.project?.id;
    const artifact = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${projectId}/${number}`);
    const evaluations = call('GET', `/${project}/_apis/policy/evaluations?artifactId=${artifact}&api-version=7.1-preview.1`)?.value ?? [];
    return azurePullView(pr, evaluations);
  };
  const STRATEGY = { squash: 'squash', merge: 'noFastForward', rebase: 'rebase' };
  const host = {
    name: 'azure',
    enabled,
    openPull: ({ head, base, title, body }) => {
      const pr = call('POST', `/${project}/_apis/git/repositories/${repo}/pullrequests?${V}`, { sourceRefName: `refs/heads/${head}`, targetRefName: `refs/heads/${base}`, title, description: cut(body) });
      return { url: `${org}/${project}/_git/${repo}/pullrequest/${pr.pullRequestId}`, number: pr.pullRequestId };
    },
    updatePull: (number, { body }) => { call('PATCH', pullPath(number), { description: cut(body) }); },
    pull: (number) => quiet(() => read(number)),
    // Completing is asynchronous on Azure Repos: wait up to 30 seconds for it, so a merge that lands at once is
    // recorded at once; one still running is read later, as a queued merge on GitHub is.
    merge: (number, { method, head, body }) => {
      call('PATCH', pullPath(number), {
        status: 'completed',
        lastMergeSourceCommit: { commitId: head },
        completionOptions: { mergeStrategy: (Object.hasOwn(STRATEGY, method) ? STRATEGY[method] : undefined) ?? 'squash', mergeCommitMessage: body, deleteSourceBranch: false, transitionWorkItems: false },
      });
      const end = Date.now() + 30_000;
      while (Date.now() < end && host.pull(number)?.state === 'OPEN') pause(2000);
    },
    // Polls the blocking policies until none is still queued or running, as gh pr checks --watch does.
    watchChecks: (number, { intervalSeconds, timeoutMs }) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        const checks = host.pull(number)?.statusCheckRollup ?? [];
        if (!checks.some((c) => c.status === 'IN_PROGRESS')) return;
        pause(Math.min(intervalSeconds * 1000, Math.max(0, end - Date.now())));
      }
    },
    closePull: (number) => { quiet(() => call('PATCH', pullPath(number), { status: 'abandoned' })); },
    // People's comments on a pull request (#502) are not read on Azure DevOps yet: null, which the scan reads as nothing.
    pullFeedback: () => null,
    // Azure Repos has no releases: the annotated tag, which carries the notes, is the release.
    publishRelease: () => ({ url: null }),
    defaultBranch: () => {
      const ref = call('GET', `/${project}/_apis/git/repositories/${repo}?${V}`)?.defaultBranch;
      return typeof ref === 'string' && ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
    },
  };
  return host;
}
