// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// The release station (factory/bin/release.mjs): which merged jobs a release takes, the version it gets, and the notes
// it carries. The record of what was released is git itself: each release is an annotated tag whose message ends in
// one `Factory-Job: <id>` line per job, so the jobs a release took are read back from the tags.
import { ticketRef } from './tickets.mjs';
import { isPlain } from './paths.mjs';

export const RELEASE_TRAILER = 'Factory-Job';
export const BUMPS = ['major', 'minor', 'patch'];
const PREFIX = /^[A-Za-z0-9._/-]{0,20}$/;
const SECTIONS = [['feature', 'Features'], ['bug', 'Fixes'], ['refactor', 'Changes'], ['docs', 'Documentation'], ['chore', 'Chores']];

/** What is wrong with the `release` block: tagPrefix is up to 20 letters, digits, `.`, `_`, `/` or `-`. */
export function releaseConfigProblems(cfg) {
  const release = isPlain(cfg) ? cfg.release : undefined;
  if (release === undefined) return [];
  if (!isPlain(release)) return ['release must be an object.'];
  const problems = [];
  if (release.tagPrefix !== undefined && !(typeof release.tagPrefix === 'string' && PREFIX.test(release.tagPrefix))) {
    problems.push(`release.tagPrefix must be up to 20 letters, digits, ".", "_", "/" or "-", such as "v" (it is ${JSON.stringify(release.tagPrefix)}).`);
  }
  return problems;
}

/** The [major, minor, patch] of a tag that is exactly `<prefix>X.Y.Z`, or null. */
export function parseVersion(tag, prefix = 'v') {
  if (typeof tag !== 'string' || !tag.startsWith(prefix)) return null;
  const m = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(tag.slice(prefix.length));
  return m ? m.slice(1).map(Number) : null;
}

/** Orders two [major, minor, patch] versions. */
const compareVersions = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The highest release among `tags`, as `{ tag, version }`, or null when none is a release tag. */
export function latestRelease(tags, prefix = 'v') {
  let best = null;
  for (const tag of Array.isArray(tags) ? tags : []) {
    const version = parseVersion(tag, prefix);
    if (!version) continue;
    if (!best || compareVersions(version, best.version) > 0) best = { tag, version };
  }
  return best;
}

/** The bump a release takes: `forced` when it is one of BUMPS, else minor when any job is a feature, else patch. */
export function releaseBump(jobs, forced = null) {
  if (BUMPS.includes(forced)) return forced;
  return (Array.isArray(jobs) ? jobs : []).some((j) => j?.type === 'feature') ? 'minor' : 'patch';
}

/** The version after `current` ([x, y, z] or null for a first release, which is 0.1.0, or 1.0.0 for major). */
export function nextVersion(current, bump) {
  if (!current) return bump === 'major' ? '1.0.0' : '0.1.0';
  const [x, y, z] = current;
  if (bump === 'major') return `${x + 1}.0.0`;
  if (bump === 'minor') return `${x}.${y + 1}.0`;
  return `${x}.${y}.${z + 1}`;
}

/** The job ids the release tags' messages name in their `Factory-Job:` lines. */
export function releasedJobIds(messages) {
  const ids = new Set();
  for (const text of Array.isArray(messages) ? messages : []) {
    for (const line of String(text ?? '').split(/\r?\n/)) {
      const m = new RegExp(`^${RELEASE_TRAILER}: (\\S+)$`).exec(line.trim());
      if (m) ids.add(m[1]);
    }
  }
  return ids;
}

/** When a job reached merged (ISO), from its history, or null. */
export function mergedAt(job) {
  const history = Array.isArray(job?.history) ? job.history : [];
  for (let i = history.length - 1; i >= 0; i--) if (history[i]?.stage === 'merged' && typeof history[i].at === 'string') return history[i].at;
  return null;
}

/** The merged jobs no release took yet, oldest merge first. */
export function unreleasedJobs(jobs, released) {
  return (Array.isArray(jobs) ? jobs : [])
    .filter((j) => isPlain(j) && j.stage === 'merged' && typeof j.id === 'string' && !released.has(j.id))
    .sort((a, b) => String(mergedAt(a) ?? '').localeCompare(String(mergedAt(b) ?? '')));
}

/** One job as a line of the notes: its title and ticket, its pull request when it had one, and its job id. */
function noteLine(job) {
  const ticket = job.issue !== null && job.issue !== undefined ? ` (${ticketRef(job.issue)})` : '';
  const pull = typeof job.pr?.url === 'string' ? `[pull request](${job.pr.url}), ` : '';
  return `- ${String(job.title ?? job.id).replace(/\s+/g, ' ').trim()}${ticket}: ${pull}job \`${job.id}\``;
}

/**
 * The release notes for `tag`: the jobs grouped by type (features, fixes, changes, documentation, chores, then any
 * other), each linked to its pull request and named by its job id, then one `Factory-Job:` line per job.
 */
export function releaseNotes({ tag, date, jobs }) {
  const lines = [`# ${tag} (${date})`, ''];
  const known = SECTIONS.map(([type]) => type);
  const groups = [...SECTIONS, ['other', 'Other']];
  for (const [type, heading] of groups) {
    const taken = jobs.filter((j) => (type === 'other' ? !known.includes(j.type) : j.type === type));
    if (!taken.length) continue;
    lines.push(`## ${heading}`, '', ...taken.map(noteLine), '');
  }
  lines.push(...jobs.map((j) => `${RELEASE_TRAILER}: ${j.id}`));
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------- deploy stations (E7.2, E7.3)

export const STATIONS = ['staging', 'production'];
const EVIDENCE_LINES = 60;

/** One station's problems: a deploy command, smoke checks each with exactly one url or cmd, and for production a rollback. */
function stationProblems(name, s) {
  const at = `deploy.${name}`;
  if (!isPlain(s)) return [`${at} must be an object with deploy and smoke.`];
  const problems = [];
  const command = (v) => typeof v === 'string' && v.trim() !== '';
  if (!command(s.deploy)) problems.push(`${at}.deploy must be the command that deploys the release (it gets the tag in FACTORY_RELEASE_TAG).`);
  if (s.smoke !== undefined) {
    const ok = Array.isArray(s.smoke) && s.smoke.every((c) => isPlain(c)
      && (c.name === undefined || (typeof c.name === 'string' && c.name.trim()))
      && ((typeof c.url === 'string' && /^https?:\/\/\S+$/.test(c.url)) !== (command(c.cmd)))
      && Object.keys(c).every((k) => ['name', 'url', 'cmd', 'attempts', 'waitSeconds'].includes(k))
      && (c.attempts === undefined || (Number.isInteger(c.attempts) && c.attempts >= 1 && c.attempts <= 20))
      && (c.waitSeconds === undefined || (Number.isInteger(c.waitSeconds) && c.waitSeconds >= 0 && c.waitSeconds <= 300)));
    if (!ok) problems.push(`${at}.smoke must be a list of checks, each with a name and exactly one of url (an http or https address that must answer 2xx) or cmd (a command that must exit 0), and optionally attempts (1 to 20) and waitSeconds (0 to 300).`);
  }
  if (name === 'production' && !command(s.rollback)) problems.push(`${at}.rollback must be the command that puts the previous release back (it gets that tag in FACTORY_RELEASE_TAG and the failed one in FACTORY_FAILED_TAG).`);
  if (name === 'staging' && s.rollback !== undefined && !command(s.rollback)) problems.push(`${at}.rollback must be a command when it is set.`);
  return problems;
}

/** What is wrong with the `deploy` block: optional; staging and production, each a station. */
export function deployConfigProblems(cfg) {
  const deploy = isPlain(cfg) ? cfg.deploy : undefined;
  if (deploy === undefined) return [];
  if (!isPlain(deploy)) return ['deploy must be an object with staging and production.'];
  const problems = [];
  for (const key of Object.keys(deploy)) if (!STATIONS.includes(key)) problems.push(`deploy has an unknown key ${JSON.stringify(key)}; it takes staging and production.`);
  for (const name of STATIONS) if (deploy[name] !== undefined) problems.push(...stationProblems(name, deploy[name]));
  return problems;
}

/** The release last deployed to `station` and passing its checks, from the deploy log, or null. */
export function lastDeployed(log, station) {
  const entries = Array.isArray(log) ? log : [];
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i]?.station === station && entries[i].ok === true) return entries[i].tag;
  return null;
}

/**
 * May `tag` be promoted to production? Only when it passed staging (when staging is set up) and is not already what
 * production runs. `{ ok: true, previous }`, previous being production's release now (the rollback target), or
 * `{ problem }`.
 */
export function decidePromotion(tag, log, { staging }) {
  const entries = Array.isArray(log) ? log : [];
  if (staging && !entries.some((e) => e?.station === 'staging' && e.tag === tag && e.ok === true)) {
    return { problem: `${tag} has not passed staging. Deploy it there first: node factory/bin/release.mjs deploy ${tag}` };
  }
  const previous = lastDeployed(entries, 'production');
  if (previous === tag) return { problem: `${tag} is already in production.` };
  return { ok: true, previous };
}

/**
 * The ticket a failed deploy files: what failed and where, the evidence (the last lines of the failing step's output),
 * what the rollback did, and the jobs the release took, so the cause is traceable. Factory-Source keeps it to one
 * ticket per release and station.
 */
export function deployFailureTicket({ tag, station, step, evidence, rollback = null, jobs = [] }) {
  const tail = String(evidence ?? '').replace(/\r\n/g, '\n').trimEnd().split('\n').slice(-EVIDENCE_LINES).join('\n');
  const fence = '`'.repeat(Math.max(3, ...[...tail.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  const lines = [
    `The release ${tag} failed on ${station} at ${step}.`, '',
    `## Evidence (the last ${EVIDENCE_LINES} lines of ${step})`, '', fence, tail || '(no output)', fence, '',
  ];
  if (rollback) lines.push('## Rollback', '', rollback.ran ? (rollback.ok ? `Rolled back to ${rollback.to ?? 'the release before'}.` : `The rollback to ${rollback.to ?? 'the release before'} failed too: production needs a person now.`) : 'No rollback ran.', '');
  if (jobs.length) lines.push('## Jobs in this release', '', ...jobs.map((id) => `- \`${id}\``), '');
  lines.push(`Factory-Source: deploy-${station}-${tag}`);
  return { title: `Deploy of ${tag} to ${station} failed at ${step}`, body: lines.join('\n') };
}
