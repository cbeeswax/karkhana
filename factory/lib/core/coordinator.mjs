// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// The shared coordinator (E6.5): one service owns the queue, and workers (developer machines, containers) lease
// tickets from it, keep the lease alive with heartbeats, and release it when their run ends. A worker that dies stops
// sending heartbeats; its lease lapses and the next worker to ask gets the ticket, told to resume the job from the
// shared refs (team.share). These functions are the coordinator's whole state machine: they take the state and return
// the new state, and never read a clock or a file.
import { compareTicketIds } from './tickets.mjs';
import { isPlain } from './paths.mjs';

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
  const known = ['url', 'port', 'host', 'leaseSeconds', 'refreshSeconds', 'recheckMinutes', 'workers'];
  for (const key of Object.keys(c)) if (!known.includes(key)) problems.push(`coordinator has an unknown key ${JSON.stringify(key)}; it takes ${known.join(', ')}.`);
  return problems;
}

/** A coordinator state read from disk, or a fresh one: `{ tickets: { <id>: entry }, nextLease }`. */
export function coordinatorState(value) {
  const tickets = isPlain(value?.tickets) ? Object.fromEntries(Object.entries(value.tickets).filter(([, t]) => isPlain(t))) : {};
  return { tickets, nextLease: Number.isInteger(value?.nextLease) && value.nextLease > 0 ? value.nextLease : 1 };
}

const copy = (state) => ({ tickets: Object.fromEntries(Object.entries(state.tickets).map(([k, t]) => [k, { ...t }])), nextLease: state.nextLease });

/**
 * The queue after a read of the tracker: each ready ticket not known yet is queued. A queued ticket no longer ready
 * (closed, or its label taken off) is dropped; a leased or waiting one is kept, since its worker or a person still owes
 * it something. A finished ticket is never queued again.
 */
export function refreshQueue(state, readyIds, now) {
  const next = copy(state);
  // Keyed by the id as text; each entry keeps the id as the tracker gave it, a number or a key such as PROJ-7.
  const ready = new Set(readyIds.map(String));
  for (const id of readyIds) if (!next.tickets[String(id)]) next.tickets[String(id)] = { id, state: 'queued', since: now, jobId: null, worker: null, lease: null, until: null };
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
