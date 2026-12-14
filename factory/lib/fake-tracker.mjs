// A tracker kept in one JSON file, `{ next, tickets, calls, keyPrefix? }`, for tests and for trying the factory without a
// tracker. With a keyPrefix such as "PROJ" it files tickets with keys (PROJ-101), as Jira does, instead of numbers.
// Every call reads the file afresh and writes it back whole, with the call appended to `calls`. It holds no lock, so it
// serves one process at a time.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { HostError } from './hosts.mjs';

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const absentOr = (v, ok) => v === undefined || ok(v);
const isTicket = (t) => isPlain(t) && absentOr(t.labels, Array.isArray) && absentOr(t.comments, Array.isArray);
const isState = (s) => isPlain(s) && absentOr(s.next, (n) => typeof n === 'number')
  && absentOr(s.keyPrefix, (k) => typeof k === 'string' && /^[A-Z][A-Z0-9_]*$/.test(k))
  && absentOr(s.calls, Array.isArray) && absentOr(s.tickets, (t) => Array.isArray(t) && t.every(isTicket));

/** The state in `file`, with absent parts filled in; a missing file is an empty tracker. Throws when the file cannot be used. */
function load(file) {
  const unusable = (why) => new Error(`The fake tracker's file ${file} cannot be read: ${why}`);
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { next: 100, tickets: [], calls: [] };
    throw unusable(e.message);
  }
  let state;
  try {
    state = JSON.parse(text);
  } catch (e) {
    throw unusable(e.message);
  }
  if (!isState(state)) throw unusable('it is not { next, tickets, calls }');
  const tickets = (state.tickets ?? []).map((t) => ({ ...t, labels: t.labels ?? [], comments: t.comments ?? [] }));
  return { ...state, next: state.next ?? 100, tickets, calls: state.calls ?? [] };
}

function save(file, state) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(tmp, file);
}

/** Whether `body` has a line equal to the source line for `key`, or, for a key ending in `:`, a line starting with it. */
function holdsSource(body, key) {
  const line = `Factory-Source: ${key}`;
  return (typeof body === 'string' ? body : '').split(/\r?\n/).some((l) => l === line || (key.endsWith(':') && l.startsWith(line)));
}

/** The fake tracker over `file`. Tickets are an array matched by id with ===; with two of one id, the first is used. */
export function fakeTracker(cfg, file) {
  /** Reads the state, applies `apply`, records the call and writes the state back. An ignoring call never throws on the file. */
  const call = (method, args, apply, ignores = false) => {
    let state;
    try {
      state = load(file);
    } catch (e) {
      if (ignores) return undefined;
      throw e;
    }
    const value = apply(state);
    state.calls.push({ method, args: JSON.parse(JSON.stringify(args)) });
    save(file, state);
    return value;
  };
  const find = (state, id) => state.tickets.find((t) => t.id === id);
  const need = (state, id) => {
    const t = find(state, id);
    if (!t) throw new HostError(`No ticket ${id} in the fake tracker.`);
    return t;
  };
  const addComment = (t, body) => {
    t.comments.push({ id: `c${t.comments.length + 1}`, body, createdAt: new Date().toISOString(), author: null, role: 'NONE' });
  };
  return {
    name: 'fake',
    enabled: true,
    readyTickets: () => call('readyTickets', [], (s) => s.tickets.filter((t) => t.open === true && t.labels.includes(cfg.label))
      .map((t) => ({ id: t.id, title: t.title, body: t.body, labels: [...t.labels] }))),
    openTicketIds: () => call('openTicketIds', [], (s) => s.tickets.filter((t) => t.open === true).map((t) => t.id)),
    openTickets: () => call('openTickets', [], (s) => s.tickets.filter((t) => t.open === true)
      .map((t) => ({ id: t.id, title: t.title, body: t.body, labels: [...t.labels], url: t.url }))),
    ticket: (id) => call('ticket', [id], (s) => {
      const t = need(s, id);
      return { id: t.id, title: t.title, body: t.body, url: t.url };
    }),
    ticketStatus: (id) => call('ticketStatus', [id], (s) => {
      const t = need(s, id);
      return { open: t.open === true, labels: [...t.labels] };
    }),
    comments: (id) => call('comments', [id], (s) => need(s, id).comments
      .map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, author: c.author, role: c.role }))),
    comment: (id, body) => {
      call('comment', [id, body], (s) => { const t = find(s, id); if (t) addComment(t, body); }, true);
    },
    addLabel: (id, name) => {
      call('addLabel', [id, name], (s) => { const t = find(s, id); if (t && !t.labels.includes(name)) t.labels.push(name); }, true);
    },
    removeLabel: (id, name) => {
      call('removeLabel', [id, name], (s) => { const t = find(s, id); if (t) t.labels = t.labels.filter((l) => l !== name); }, true);
    },
    ensureLabel: (name) => { call('ensureLabel', [name], () => undefined, true); },
    // A parent (a split's child) is recorded on the ticket and in the call, and only when given, so other calls log as before.
    create: ({ title, body, labels, parent }) => call('create', [{ title, body, labels, ...(parent === undefined ? {} : { parent }) }], (s) => {
      s.next += 1;
      const id = s.keyPrefix === undefined ? s.next : `${s.keyPrefix}-${s.next}`;
      s.tickets.push({ id, title, body, url: null, open: true, labels: [...labels], comments: [], ...(parent === undefined ? {} : { parent }) });
      return { id, url: null };
    }),
    edit: (id, { title, body }) => {
      call('edit', [id, { title, body }], (s) => Object.assign(need(s, id), { title, body }));
    },
    reopen: (id, comment) => {
      call('reopen', [id, comment], (s) => { const t = need(s, id); t.open = true; addComment(t, comment); });
    },
    // The pull request is kept on the ticket once per url; resolve closes the ticket, as a merge closes a GitHub issue.
    linkPull: (id, { url, number, title }) => {
      call('linkPull', [id, { url, number, title }], (s) => { const t = need(s, id); t.pulls = [...new Set([...(Array.isArray(t.pulls) ? t.pulls : []), url])]; });
    },
    resolve: (id, { url }) => {
      call('resolve', [id, { url }], (s) => { need(s, id).open = false; });
    },
    // The tickets assigned to state.me, the person this fake tracker plays.
    assignedToMe: () => call('assignedToMe', [], (s) => s.tickets.filter((t) => t.open === true && s.me !== undefined && t.assignee === s.me).map((t) => t.id)),
    findBySource: (key, state) => call('findBySource', [key, state], (s) => {
      const t = s.tickets.find((x) => (state !== 'open' || x.open === true) && holdsSource(x.body, key));
      return t ? { id: t.id, open: t.open === true } : null;
    }),
  };
}
