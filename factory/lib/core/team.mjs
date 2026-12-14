// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Team mode, step A (E6.1): several people each run a factory on one repository, and two instances must never build the
// same ticket. With team.claim on, an instance claims a ticket with a comment holding `Factory-Claim: <instance>
// <nonce>` before it starts a job, reads the comments back, and keeps the ticket only when its claim is the earliest
// live one; it posts `Factory-Release: <instance> <nonce>` when the job ends. A claim whose ticket has had no comment
// at all for team.claimHours is stale (its instance is gone), and the next claim wins.
import { isPlain } from './paths.mjs';

const CLAIM = /^Factory-Claim: (\S+) (\S+)$/;
const RELEASE = /^Factory-Release: (\S+) (\S+)$/;
// An instance name: letters, digits, '.', '_' or '-', so it reads as one word in a claim line.
const INSTANCE = /^[A-Za-z0-9._-]{1,64}$/;
export const DEFAULT_CLAIM_HOURS = 72;

/** What is wrong with the `team` block: claim, assignedOnly and share are booleans, claimHours a whole number from 1 to 720. */
export function teamConfigProblems(cfg) {
  const team = isPlain(cfg) ? cfg.team : undefined;
  if (team === undefined) return [];
  if (!isPlain(team)) return ['team must be an object with claim, claimHours, assignedOnly and share.'];
  const problems = [];
  for (const key of ['claim', 'assignedOnly', 'share']) {
    if (team[key] !== undefined && typeof team[key] !== 'boolean') problems.push(`team.${key} must be true or false (it is ${JSON.stringify(team[key])}).`);
  }
  if (team.claimHours !== undefined && !(Number.isInteger(team.claimHours) && team.claimHours >= 1 && team.claimHours <= 720)) {
    problems.push(`team.claimHours must be a whole number of hours from 1 to 720 (it is ${JSON.stringify(team.claimHours)}).`);
  }
  for (const key of Object.keys(team)) if (!['claim', 'claimHours', 'assignedOnly', 'share'].includes(key)) problems.push(`team has an unknown key ${JSON.stringify(key)}; it takes claim, claimHours, assignedOnly and share.`);
  return problems;
}

/** Is this a usable instance name? FACTORY_INSTANCE must be one; the factory makes one otherwise. */
export const isInstanceName = (s) => typeof s === 'string' && INSTANCE.test(s);

export const claimLine = (instance, nonce) => `Factory-Claim: ${instance} ${nonce}`;
export const releaseLine = (instance, nonce) => `Factory-Release: ${instance} ${nonce}`;

/**
 * Who holds a ticket, from its comments in the tracker's order (oldest first): the earliest claim no release names,
 * as `{ instance, nonce, at }`, or null. Every claim is stale, and the holder null, when the newest comment is older
 * than claimHours at `now` (ms); a comment whose time cannot be read never makes a claim stale.
 */
export function claimHolder(comments, { now, claimHours = DEFAULT_CLAIM_HOURS } = {}) {
  const list = Array.isArray(comments) ? comments.filter(isPlain) : [];
  const claims = [];
  const released = new Set();
  for (const c of list) {
    for (const line of String(c.body ?? '').split(/\r?\n/)) {
      const claim = CLAIM.exec(line.trim());
      if (claim) claims.push({ instance: claim[1], nonce: claim[2], at: c.createdAt ?? null });
      const release = RELEASE.exec(line.trim());
      if (release) released.add(release[2]);
    }
  }
  const live = claims.filter((c) => !released.has(c.nonce));
  if (!live.length) return null;
  const newest = Math.max(...list.map((c) => Date.parse(c.createdAt)).filter(Number.isFinite));
  if (Number.isFinite(newest) && Number.isFinite(now) && now - newest > claimHours * 3_600_000) return null;
  return live[0];
}

// ---------------------------------------------------------------- shared job state (E6.2)

// Where a shared job lives on the remote: its folder as one commit, and its branch's work.
export const SHARE_REF = 'refs/factory/jobs/';
export const WORK_REF = 'refs/factory/work/';
// A job id as job.mjs makes them: the only names a shared ref may carry, so a ref name can never climb out of jobs/.
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
export const isJobId = (s) => typeof s === 'string' && JOB_ID.test(s) && !s.includes('..');

/**
 * Whether one file of a job folder is shared, given its text with the local roots already blanked: logs (the gate's
 * raw check output) and temporary files never are, nor is a file the secrets scan flags, nor a name that is not a
 * plain file name. Returns `{ share: true }` or `{ share: false, reason }`.
 */
export function shareDecision(name, text, scan) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return { share: false, reason: 'not a plain file name' };
  if (/\.(log|tmp)$/.test(name)) return { share: false, reason: 'raw output stays on the machine that ran it' };
  const hits = scan(text);
  if (hits.length) return { share: false, reason: `the secrets scan flags it (${[...new Set(hits.map((h) => h.rule))].join(', ')})` };
  return { share: true };
}

/**
 * The team's jobs, one row each, from the shared records (`{ id, job, shared }`, `shared` being who shared it and
 * when) and this checkout's own job ids: running ones first, then by last update, newest first. A record whose job.json
 * cannot be read is listed with a null stage, so a bad record is seen rather than hidden.
 */
export function teamRows(records, localIds) {
  const local = new Set(localIds);
  const rows = records.map(({ id, job, shared }) => ({
    id,
    stage: typeof job?.stage === 'string' ? job.stage : null,
    title: typeof job?.title === 'string' ? job.title : null,
    issue: job?.issue ?? null,
    instance: typeof shared?.instance === 'string' ? shared.instance : null,
    updatedAt: typeof job?.updatedAt === 'string' ? job.updatedAt : null,
    here: local.has(id),
  }));
  const done = (r) => ['merged', 'rejected', 'split'].includes(r.stage);
  return rows.sort((a, b) => Number(done(a)) - Number(done(b)) || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.id.localeCompare(b.id));
}
