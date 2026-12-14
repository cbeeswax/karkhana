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

/** What is wrong with the `team` block: claim and assignedOnly are booleans, claimHours a whole number from 1 to 720. */
export function teamConfigProblems(cfg) {
  const team = isPlain(cfg) ? cfg.team : undefined;
  if (team === undefined) return [];
  if (!isPlain(team)) return ['team must be an object with claim, claimHours and assignedOnly.'];
  const problems = [];
  for (const key of ['claim', 'assignedOnly']) {
    if (team[key] !== undefined && typeof team[key] !== 'boolean') problems.push(`team.${key} must be true or false (it is ${JSON.stringify(team[key])}).`);
  }
  if (team.claimHours !== undefined && !(Number.isInteger(team.claimHours) && team.claimHours >= 1 && team.claimHours <= 720)) {
    problems.push(`team.claimHours must be a whole number of hours from 1 to 720 (it is ${JSON.stringify(team.claimHours)}).`);
  }
  for (const key of Object.keys(team)) if (!['claim', 'claimHours', 'assignedOnly'].includes(key)) problems.push(`team has an unknown key ${JSON.stringify(key)}; it takes claim, claimHours and assignedOnly.`);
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
