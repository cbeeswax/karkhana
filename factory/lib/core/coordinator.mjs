// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// The shared coordinator (E6.5): one service owns the queue, and workers (developer machines, containers) lease
// tickets from it, keep the lease alive with heartbeats, and release it when their run ends. A worker that dies stops
// sending heartbeats; its lease lapses and the next worker to ask gets the ticket, told to resume the job from the
// shared refs (team.share). These functions are the coordinator's whole state machine: they take the state and return
// the new state, and never read a clock or a file.
import { createHash, timingSafeEqual } from 'node:crypto';
import { compareTicketIds } from './tickets.mts';
import { isPlain } from './paths.mts';

export const COORDINATOR_DEFAULTS = { port: 8090, host: '127.0.0.1', leaseSeconds: 300, refreshSeconds: 60, recheckMinutes: 30 };
const TERMINAL_STAGES = ['merged', 'rejected', 'split'];

/** What is wrong with the `coordinator` block (the server's settings and the workers' url). */
export function coordinatorConfigProblems(cfg) {
  const c = isPlain(cfg) ? cfg.coordinator : undefined;
  if (c === undefined) return [];
  if (!isPlain(c)) return ['coordinator must be an object with url, port, host, leaseSeconds, refreshSeconds and recheckMinutes.'];
  const problems = [];
  const range = (key, lo, hi, what) => {
    if (c[key] !== undefined && !(Number.isInteger(c[key]) && c[key] >= lo && c[key] <= hi)) problems.push(`coordinator.${key} must be a whole number of ${what} from ${lo} to ${hi} (it is ${JSON.stringify(c[key])}).`);
  };
  range('port', 1, 65535, 'a port');
  range('leaseSeconds', 5, 3600, 'seconds');
  range('refreshSeconds', 10, 3600, 'seconds');
  range('recheckMinutes', 1, 1440, 'minutes');
  if (c.url !== undefined && !(typeof c.url === 'string' && /^https?:\/\/[^\s/]+(\/\S*)?$/.test(c.url))) problems.push(`coordinator.url must be the coordinator's http or https address (it is ${JSON.stringify(c.url)}).`);
  if (c.host !== undefined && !(typeof c.host === 'string' && /^[A-Za-z0-9.:-]{1,253}$/.test(c.host))) problems.push(`coordinator.host must be a host name or address (it is ${JSON.stringify(c.host)}).`);
  if (c.workers !== undefined) problems.push(...workersProblems(c.workers));
  const known = ['url', 'port', 'host', 'leaseSeconds', 'refreshSeconds', 'recheckMinutes', 'workers'];
  for (const key of Object.keys(c)) if (!known.includes(key)) problems.push(`coordinator has an unknown key ${JSON.stringify(key)}; it takes ${known.join(', ')}.`);
  return problems;
}

/**
 * The coordinator.workers block (E6.6): each worker by name, with tokenSha256 (the SHA-256 of its token, in hex, so the
 * config holds no secret) and, optionally, the stages it may run, the models it may use and the labels a ticket needs
 * for it to take it. Unlisted means any.
 */
function workersProblems(workers) {
  if (!isPlain(workers) || !Object.keys(workers).length) return ['coordinator.workers must map each worker name to { tokenSha256, stages, models, labels }.'];
  const problems = [];
  for (const [name, w] of Object.entries(workers)) {
    const at = `coordinator.workers.${name}`;
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) problems.push(`${at}: a worker name is 1 to 64 letters, digits, ".", "_" or "-".`);
    if (!isPlain(w)) { problems.push(`${at} must be an object with tokenSha256.`); continue; }
    if (!(typeof w.tokenSha256 === 'string' && /^[0-9a-f]{64}$/.test(w.tokenSha256))) problems.push(`${at}.tokenSha256 must be the token's SHA-256 in lower-case hex (64 characters).`);
    for (const key of ['stages', 'models', 'labels']) {
      if (w[key] !== undefined && !(Array.isArray(w[key]) && w[key].length && w[key].every((x) => typeof x === 'string' && x))) problems.push(`${at}.${key} must be a non-empty list of names.`);
    }
    for (const key of Object.keys(w)) if (!['tokenSha256', 'stages', 'models', 'labels'].includes(key)) problems.push(`${at} has an unknown key ${JSON.stringify(key)}; it takes tokenSha256, stages, models and labels.`);
  }
  return problems;
}

const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Who is calling (E6.6): with coordinator.workers set, the named worker must send its own token, whose SHA-256 matches
 * its entry; without it, every worker sends the shared token. Returns `{ ok: true, permissions }` (null permissions
 * meaning any) or `{ ok: false, reason }`.
 */
export function workerAuth({ workers, shared }, worker, bearer) {
  if (typeof bearer !== 'string' || !bearer) return { ok: false, reason: 'a bearer token is needed' };
  if (workers === undefined) return sameText(bearer, shared ?? '') ? { ok: true, permissions: null } : { ok: false, reason: 'the token does not match' };
  const w = isPlain(workers) && typeof worker === 'string' && Object.hasOwn(workers, worker) ? workers[worker] : null;
  if (!w) return { ok: false, reason: `no worker ${JSON.stringify(worker)} is configured` };
  const hash = createHash('sha256').update(bearer).digest('hex');
  if (!sameText(hash, w.tokenSha256)) return { ok: false, reason: `the token is not ${worker}'s` };
  const permissions = Object.fromEntries(['stages', 'models', 'labels'].filter((k) => Array.isArray(w[k])).map((k) => [k, [...w[k]]]));
  return { ok: true, permissions: Object.keys(permissions).length ? permissions : null };
}

/** May a worker with these permissions take this queued ticket? Its stage (intake when new) and its labels decide. */
export function ticketAllowed(permissions, ticket) {
  if (!permissions) return true;
  if (permissions.stages && !permissions.stages.includes(ticket.stage ?? 'intake')) return false;
  if (permissions.labels && !(Array.isArray(ticket.labels) && ticket.labels.some((l) => permissions.labels.includes(l)))) return false;
  return true;
}

/**
 * May this worker take a step of a job (the headless orchestrator asks before each step)? `stage` the step's stage,
 * `model` the model an agent would run on (null for a command). Returns null, or the reason it may not.
 */
export function stepRefusal(permissions, { stage, model = null }) {
  if (!permissions) return null;
  if (permissions.stages && !permissions.stages.includes(stage)) return `this worker may not run the ${stage} stage`;
  if (model !== null && permissions.models && !permissions.models.includes(model)) return `this worker may not use the model ${model}`;
  return null;
}

/** The permissions a worker hands its runs, from FACTORY_ALLOWED_STAGES and FACTORY_ALLOWED_MODELS (comma lists); null when neither is set. */
export function permissionsFromEnv(env) {
  const list = (v) => (typeof v === 'string' && v.trim() ? v.split(',').map((x) => x.trim()).filter(Boolean) : null);
  const stages = list(env?.FACTORY_ALLOWED_STAGES);
  const models = list(env?.FACTORY_ALLOWED_MODELS);
  return stages || models ? { ...(stages ? { stages } : {}), ...(models ? { models } : {}) } : null;
}

/** A coordinator state read from disk, or a fresh one: `{ tickets: { <id>: entry }, nextLease }`. */
export function coordinatorState(value) {
  const entries = isPlain(value?.tickets)
    ? Object.entries(value.tickets).filter(([key, t]) => isPlain(t) && Object.hasOwn(t, 'id') && t.id !== undefined && t.id !== null && String(t.id) === key)
    : [];
  return { tickets: Object.fromEntries(entries), nextLease: Number.isInteger(value?.nextLease) && value.nextLease > 0 ? value.nextLease : 1 };
}

const copy = (state) => ({ tickets: Object.fromEntries(Object.entries(state.tickets).map(([k, t]) => [k, { ...t }])), nextLease: state.nextLease });

/**
 * The queue after a read of the tracker: each ready ticket not known yet is queued. A queued ticket no longer ready
 * (closed, or its label taken off) is dropped; a leased or waiting one is kept, since its worker or a person still owes
 * it something. A finished ticket is never queued again.
 */
export function refreshQueue(state, readyTickets, now) {
  const next = copy(state);
  // Each ready ticket is an id or { id, labels }. Keyed by the id as text; each entry keeps the id as the tracker gave
  // it, a number or a key such as PROJ-7, and its labels as last read (for coordinator.workers.<name>.labels).
  const given = readyTickets.map((t) => (isPlain(t) ? { id: t.id, labels: Array.isArray(t.labels) ? [...t.labels] : [] } : { id: t, labels: [] }));
  const ready = new Set(given.map((t) => String(t.id)));
  for (const { id, labels } of given) {
    const key = String(id);
    if (!Object.hasOwn(next.tickets, key)) {
      Object.defineProperty(next.tickets, key, {
        value: { id, state: 'queued', since: now, jobId: null, worker: null, lease: null, until: null, labels },
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else next.tickets[key].labels = labels;
  }
  for (const [id, t] of Object.entries(next.tickets)) if (t.state === 'queued' && !ready.has(id)) delete next.tickets[id];
  return next;
}

/**
 * Leases whose time ran out go back to the queue, marked with the worker that lost them (lapsedFrom), so the next lease
 * says to resume the job rather than start it. A ticket waiting on a person is queued again after recheckMinutes,
 * so a worker looks for the person's reply on the ticket.
 */
export function expireLeases(state, now, recheckMinutes = COORDINATOR_DEFAULTS.recheckMinutes) {
  const next = copy(state);
  for (const t of Object.values(next.tickets)) {
    if (t.state === 'leased' && t.until <= now) Object.assign(t, { state: 'queued', since: now, lapsedFrom: t.worker, worker: null, lease: null, until: null });
    else if (t.state === 'waiting' && now - t.since >= recheckMinutes * 60_000) Object.assign(t, { state: 'queued', since: now });
  }
  return next;
}

/**
 * Leases the oldest queued ticket (by ticket id) to `worker`, or nothing when none is queued or `allow` refuses them
 * all. Returns `{ state, lease }`, lease being `{ lease, ticket, jobId, until }` or null; jobId set means resume it.
 */
export function leaseNext(state, worker, now, leaseSeconds, allow = () => true) {
  const queued = Object.values(state.tickets).filter((t) => t.state === 'queued' && allow(t)).sort((a, b) => compareTicketIds(a.id, b.id));
  if (!queued.length) return { state, lease: null };
  const next = copy(state);
  const t = next.tickets[String(queued[0].id)];
  const lease = `L${next.nextLease}`;
  next.nextLease += 1;
  Object.assign(t, { state: 'leased', worker, lease, until: now + leaseSeconds * 1000, since: now });
  delete t.lapsedFrom;
  return { state: next, lease: { lease, ticket: t.id, jobId: t.jobId, until: t.until } };
}

/** The ticket a lease holds, when `worker` holds it; otherwise an error saying why. */
function held(state, lease, worker) {
  const t = Object.values(state.tickets).find((x) => x.lease === lease);
  if (!t || t.state !== 'leased') return { error: `lease ${lease} is not live: it lapsed or was released` };
  if (t.worker !== worker) return { error: `lease ${lease} belongs to another worker` };
  return { ticket: t };
}

/** A heartbeat: extends the lease by leaseSeconds and records the job's id once known. Returns `{ state, until }` or `{ error }`. */
export function heartbeat(state, lease, worker, now, leaseSeconds, jobId = null) {
  const found = held(state, lease, worker);
  if (found.error) return found;
  const next = copy(state);
  const t = next.tickets[String(found.ticket.id)];
  t.until = now + leaseSeconds * 1000;
  if (jobId) t.jobId = jobId;
  return { state: next, until: t.until };
}

/**
 * A worker ends its run on a lease: a finished job's ticket is done; one waiting on a person waits (and is rechecked
 * later); any other stage means the run stopped partway (an outage, a limit), and the ticket is queued again to resume.
 */
export function releaseLease(state, lease, worker, now, { stage, jobId }) {
  const found = held(state, lease, worker);
  if (found.error) return found;
  const next = copy(state);
  const t = next.tickets[String(found.ticket.id)];
  const to = TERMINAL_STAGES.includes(stage) ? 'done' : stage === 'needs-human' ? 'waiting' : 'queued';
  Object.assign(t, { state: to, since: now, worker: null, lease: null, until: null, stage: typeof stage === 'string' ? stage : null, jobId: jobId || t.jobId, lastWorker: worker });
  return { state: next, to };
}

/** The queue as the status endpoint shows it: one row per ticket, by ticket id. */
export function coordinatorView(state) {
  return Object.values(state.tickets).sort((a, b) => compareTicketIds(a.id, b.id))
    .map((t) => ({ ticket: t.id, state: t.state, jobId: t.jobId, worker: t.worker, until: t.until, stage: t.stage ?? null, lastWorker: t.lastWorker ?? null }));
}
