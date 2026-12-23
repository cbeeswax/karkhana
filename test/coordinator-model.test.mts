// The coordinator's lease rules, checked in every order (#533 part 5): three workers and two tickets, every sequence of
// refresh, lease, heartbeat, release, clock tick and expiry that a bounded number of leases allows, walked by a plain
// exhaustive search over factory/lib/core/coordinator.mts. The rules: a ticket is held by at most one live lease; only
// the worker holding a live lease can extend or end it, so a lapsed lease changes nothing; a finished ticket stays
// finished; a lapsed lease goes back to the queue; a queued ticket is leased lowest id first, with its job to resume.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coordinatorState,
  expireLeases,
  heartbeat,
  leaseNext,
  refreshQueue,
  releaseLease,
} from '../factory/lib/core.mts';
import type { CoordinatorState, CoordinatorTicket } from '../factory/lib/core/coordinator.mts';

/** The five moves the search makes; a broken variant replaces one to show the search catches it. */
interface Api {
  refreshQueue: typeof refreshQueue;
  expireLeases: typeof expireLeases;
  leaseNext: typeof leaseNext;
  heartbeat: typeof heartbeat;
  releaseLease: typeof releaseLease;
}

const REAL: Api = { refreshQueue, expireLeases, leaseNext, heartbeat, releaseLease };
const WORKERS = ['w1', 'w2', 'w3'];
const TICKETS = [1, 2];
const KEYS = TICKETS.map(String);
const STAGES = ['merged', 'needs-human', 'build'];
const LEASE_SECONDS = 1;
const TICK = LEASE_SECONDS * 1000;
// A waiting ticket is looked at again after one tick.
const RECHECK_MINUTES = TICK / 60_000;
// The search is finite because at most this many leases are handed out on one path.
const MAX_LEASES = 4;

const ticketOf = (state: CoordinatorState, key: string): CoordinatorTicket => {
  const t = state.tickets[key];
  assert.ok(t, `ticket ${key} is in the state`);
  return t;
};
const live = (t: CoordinatorTicket, now: number): boolean => t.state === 'leased' && typeof t.until === 'number' && t.until > now;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A state as the search tells two apart: every field of both tickets, with times read against the clock. */
function keyOf(state: CoordinatorState, now: number): string {
  return JSON.stringify([state.nextLease, ...KEYS.map((k) => {
    const t = state.tickets[k];
    if (!t) return null;
    const due = t.state === 'waiting' && typeof t.since === 'number' ? now - t.since >= TICK : null;
    return [t.state, t.worker, t.lease, t.state === 'leased' ? live(t, now) : null, due, t.jobId, t.lapsedFrom ?? null, t.stage ?? null, t.lastWorker ?? null];
  })]);
}

/** What is wrong with a state on its own, or null: both tickets there, each lease held by one ticket and one worker. */
function shapeProblem(state: CoordinatorState): string | null {
  if (!same(Object.keys(state.tickets).sort(), KEYS)) return `the tickets are ${Object.keys(state.tickets).join(', ')}`;
  const leases: unknown[] = [];
  for (const k of KEYS) {
    const t = ticketOf(state, k);
    if (t.state === 'leased') {
      if (typeof t.lease !== 'string' || typeof t.until !== 'number' || typeof t.worker !== 'string' || !WORKERS.includes(t.worker)) return `ticket ${k} is leased without a worker, a lease or an end`;
      if (leases.includes(t.lease)) return `lease ${t.lease} holds two tickets`;
      leases.push(t.lease);
    } else {
      if (t.state !== 'queued' && t.state !== 'waiting' && t.state !== 'done') return `ticket ${k} is in state ${String(t.state)}`;
      if (t.worker !== null || t.lease !== null || t.until !== null) return `ticket ${k} is ${t.state} and still carries a worker, a lease or an end`;
    }
  }
  return null;
}

/** What is wrong with one move from `pre` to `post`, whatever the move was: a finished ticket stays finished. */
function moveProblem(pre: CoordinatorState, post: CoordinatorState): string | null {
  const shape = shapeProblem(post);
  if (shape) return shape;
  for (const k of KEYS) if (ticketOf(pre, k).state === 'done' && !same(ticketOf(pre, k), ticketOf(post, k))) return `ticket ${k} was done and changed`;
  return post.nextLease < pre.nextLease ? 'the lease counter went back' : null;
}

/** The other tickets are as they were. */
const othersKept = (pre: CoordinatorState, post: CoordinatorState, key: string): boolean => KEYS.every((k) => k === key || same(ticketOf(pre, k), ticketOf(post, k)));

interface Found { states: number; moves: number; problem: string | null }

/** Walks every reachable state of `api` breadth first, checking each move; stops at the first problem, with the moves that led to it. */
function explore(api: Api): Found {
  const start = api.refreshQueue(coordinatorState(null), TICKETS, 0);
  const seen = new Map<string, string>([[keyOf(start, 0), 'start']]);
  let frontier: { state: CoordinatorState; now: number }[] = [{ state: start, now: 0 }];
  let moves = 0;
  while (frontier.length) {
    const next: { state: CoordinatorState; now: number }[] = [];
    for (const { state, now } of frontier) {
      const path = seen.get(keyOf(state, now)) ?? '';
      const fail = (move: string, problem: string): Found => ({ states: seen.size, moves, problem: `${problem}, after: ${path}, ${move}` });
      const visit = (move: string, post: CoordinatorState, at: number): string | null => {
        moves += 1;
        const problem = moveProblem(state, post);
        if (problem) return problem;
        const key = keyOf(post, at);
        if (!seen.has(key)) { seen.set(key, `${path}, ${move}`); next.push({ state: post, now: at }); }
        return null;
      };
      const steps: [string, () => string | null][] = [];

      steps.push(['tick', () => visit('tick', state, now + TICK)]);
      steps.push(['refresh', () => {
        const post = api.refreshQueue(state, TICKETS, now);
        return visit('refresh', post, now) ?? (KEYS.every((k) => same(ticketOf(state, k), ticketOf(post, k))) ? null : 'a refresh with the same tickets changed one');
      }]);
      steps.push(['expire', () => {
        const post = api.expireLeases(state, now, RECHECK_MINUTES);
        for (const k of KEYS) {
          const before = ticketOf(state, k);
          const after = post.tickets[k];
          const lapsed = before.state === 'leased' && !live(before, now);
          const due = before.state === 'waiting' && typeof before.since === 'number' && now - before.since >= TICK;
          if (lapsed && !(after?.state === 'queued' && after.lapsedFrom === before.worker && after.lease === null)) return `ticket ${k}'s lease ran out and it was not queued again for another worker`;
          if (due && after?.state !== 'queued') return `ticket ${k} waited its time and was not queued again`;
          if (!lapsed && !due && !same(before, after)) return `expiry changed ticket ${k}, which had nothing run out`;
        }
        return visit('expire', post, now);
      }]);
      for (const w of WORKERS) {
        if (state.nextLease <= MAX_LEASES) steps.push([`${w} leases`, () => {
          const r = api.leaseNext(state, w, now, LEASE_SECONDS);
          const queued = KEYS.filter((k) => ticketOf(state, k).state === 'queued');
          const first = queued[0];
          if (first === undefined) return r.lease === null && r.state === state ? null : 'a lease was given with nothing queued';
          if (!r.lease) return 'no lease was given with a ticket queued';
          const before = ticketOf(state, first);
          const after = r.state.tickets[first];
          if (String(r.lease.ticket) !== first) return `the lease went to ticket ${String(r.lease.ticket)}, not the lowest queued, ${first}`;
          if (r.lease.lease !== `L${state.nextLease}` || r.state.nextLease !== state.nextLease + 1) return `lease ${r.lease.lease} is not a new one`;
          if (!(after?.state === 'leased' && after.worker === w && after.lease === r.lease.lease && after.until === now + TICK)) return `ticket ${first} is not leased to ${w} for one lease time`;
          if (r.lease.jobId !== before.jobId) return 'the lease does not carry the job to resume';
          return othersKept(state, r.state, first) ? visit(`${w} leases`, r.state, now) : 'a lease changed another ticket';
        }]);
        for (let n = 1; n < state.nextLease; n++) {
          const lease = `L${n}`;
          const held = KEYS.find((k) => { const t = ticketOf(state, k); return t.state === 'leased' && t.lease === lease && t.worker === w; });
          steps.push([`${w} heartbeats ${lease}`, () => {
            const r = api.heartbeat(state, lease, w, now, LEASE_SECONDS, 'job');
            if (held === undefined) return 'error' in r ? null : `${w} extended ${lease}, which it does not hold`;
            if ('error' in r) return `${w} could not extend ${lease}, which it holds`;
            const after = ticketOf(r.state, held);
            if (!(after.state === 'leased' && after.worker === w && after.lease === lease && after.until === now + TICK && r.until === now + TICK && after.jobId === 'job')) return `the heartbeat did not extend ${lease} by one lease time`;
            return othersKept(state, r.state, held) ? visit(`${w} heartbeats ${lease}`, r.state, now) : 'a heartbeat changed another ticket';
          }]);
          for (const stage of STAGES) steps.push([`${w} releases ${lease} at ${stage}`, () => {
            const r = api.releaseLease(state, lease, w, now, { stage, jobId: 'job' });
            if (held === undefined) return 'error' in r ? null : `${w} ended ${lease}, which it does not hold`;
            if ('error' in r) return `${w} could not end ${lease}, which it holds`;
            const to = stage === 'merged' ? 'done' : stage === 'needs-human' ? 'waiting' : 'queued';
            const after = ticketOf(r.state, held);
            if (r.to !== to || after.state !== to || after.lastWorker !== w || after.jobId !== 'job') return `a release at ${stage} left the ticket ${String(after.state)}`;
            return othersKept(state, r.state, held) ? visit(`${w} releases ${lease} at ${stage}`, r.state, now) : 'a release changed another ticket';
          }]);
        }
      }
      for (const [move, step] of steps) {
        const problem = step();
        if (problem) return fail(move, problem);
      }
    }
    frontier = next;
  }
  return { states: seen.size, moves, problem: null };
}

test('coordinator: the lease rules hold in every order of lease, heartbeat, release, tick and expiry for three workers and two tickets (#533)', () => {
  const found = explore(REAL);
  assert.equal(found.problem, null);
  // The search is not empty: it reaches both tickets done, a lapse, and a resume, among thousands of states.
  assert.ok(found.states > 1000 && found.moves > found.states, `${found.states} states, ${found.moves} moves`);
});

test('coordinator: the search catches each lease rule when it is broken on purpose (#533)', () => {
  const holder = (state: CoordinatorState, lease: unknown): unknown => Object.values(state.tickets).find((t) => t.state === 'leased' && t.lease === lease)?.worker;
  const broken: [string, Api, RegExp][] = [
    ['any worker may end a lease', { ...REAL, releaseLease: (state, lease, worker, now, how) => releaseLease(state, lease, holder(state, lease) ?? worker, now, how) }, /ended L\d+, which it does not hold/],
    ['any worker may extend a lease', { ...REAL, heartbeat: (state, lease, worker, now, seconds, jobId) => heartbeat(state, lease, holder(state, lease) ?? worker, now, seconds, jobId) }, /extended L\d+, which it does not hold/],
    ['a lease never runs out', { ...REAL, expireLeases: (state) => state }, /lease ran out and it was not queued again/],
    ['a lapsed lease keeps its name on the ticket', {
      ...REAL,
      expireLeases: (state, now, recheck) => {
        const post = expireLeases(state, now, recheck);
        for (const [k, t] of Object.entries(post.tickets)) if (t.lapsedFrom !== undefined && state.tickets[k]?.state === 'leased') t.lease = state.tickets[k]?.lease;
        return post;
      },
    }, /not queued again for another worker|still carries a worker, a lease or an end/],
    ['a finished ticket is leased again', {
      ...REAL,
      leaseNext: (state, worker, now, seconds) => {
        const reopened = coordinatorState(JSON.parse(JSON.stringify(state)));
        for (const t of Object.values(reopened.tickets)) if (t.state === 'done') t.state = 'queued';
        return leaseNext(reopened, worker, now, seconds);
      },
    }, /was done and changed|with nothing queued|not the lowest queued/],
    ['lease names are used twice', { ...REAL, leaseNext: (state, worker, now, seconds) => leaseNext({ ...state, nextLease: 1 }, worker, now, seconds) }, /is not a new one|holds two tickets/],
    ['a lease skips the job to resume', { ...REAL, leaseNext: (state, worker, now, seconds) => { const r = leaseNext(state, worker, now, seconds); return r.lease ? { state: r.state, lease: { ...r.lease, jobId: null } } : r; } }, /does not carry the job to resume/],
  ];
  for (const [name, api, problem] of broken) {
    const found = explore(api);
    assert.match(found.problem ?? 'no problem found', problem, name);
  }
});
