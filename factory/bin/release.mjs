#!/usr/bin/env node
// The release station, after merge. `cut` takes every merged job that no release has taken yet, gives the release its
// next version (a feature makes it a minor release, anything else a patch; --bump overrides), writes notes that link
// each job's pull request and name its job id, tags the base branch's tip with an annotated tag carrying the notes,
// pushes the tag, and publishes the release on the code host. It writes no job state: the tags are the record, each
// ending in one `Factory-Job: <id>` line per job it took (releasedJobIds).
//
// The deploy stations follow (`deploy` in the config). With deploy.staging set, `cut` deploys the new release to
// staging and runs its smoke checks, with no human. `promote` is the human gate to production: a person runs it (the
// orchestrator never does on its own), only for a release that passed staging; a failed production check runs the
// rollback to the release before. Every failure files a ticket with the evidence and the jobs the release took. What
// each station runs is kept in .factory/deploys.json (local, like the job folders).
//
//   node factory/bin/release.mjs cut [--bump major|minor|patch] [--dry-run] [--no-deploy]
//   node factory/bin/release.mjs deploy <tag>        deploy a release to staging and check it
//   node factory/bin/release.mjs promote <tag>       a human's approval: deploy a release that passed staging to production
//   node factory/bin/release.mjs list | status
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BUMPS,
  STATIONS,
  blankRoots,
  decidePromotion,
  deployConfigProblems,
  deployFailureTicket,
  hostChoice,
  lastDeployed,
  latestRelease,
  nextVersion,
  parseVersion,
  releaseBump,
  releaseConfigProblems,
  releaseNotes,
  releasedJobIds,
  unreleasedJobs,
} from '../lib/core.mjs';
import {
  ROOT,
  git,
  gitTry,
  listJobs,
  loadConfig,
  sh,
} from '../lib/env.mjs';
import { attempt, openCodeHost, openTracker } from '../lib/hosts.mjs';

const say = (msg) => console.log(msg);
const fail = (msg) => { console.error(`ERROR: ${msg}`); process.exit(1); };

const cfg = loadConfig();
const problems = [...hostChoice(cfg).problems, ...releaseConfigProblems(cfg), ...deployConfigProblems(cfg)];
if (problems.length) fail(problems.join(' '));
const prefix = cfg.release?.tagPrefix ?? 'v';
const hasOrigin = gitTry(['remote', 'get-url', 'origin']).ok;

/** The base branch, as job.mjs finds it: baseBranch, else origin's HEAD, else the current branch. */
function baseBranch() {
  if (cfg.baseBranch) return cfg.baseBranch;
  const head = gitTry(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (head.ok) return head.out.replace(/^origin\//, '');
  return git(['branch', '--show-current']) || 'main';
}

/** Every release tag with its message, origin's fetched first when there is one: `[{ tag, message }]`. */
function releaseTags() {
  if (hasOrigin) gitTry(['fetch', '--quiet', 'origin', '--tags']);
  const out = gitTry(['for-each-ref', 'refs/tags', '--format=%(refname:short)%01%(contents)%02']).out ?? '';
  return out.split('\x02').map((entry) => entry.replace(/^\s+/, '')).filter(Boolean)
    .map((entry) => { const [tag, message = ''] = entry.split('\x01'); return { tag, message }; })
    .filter((r) => parseVersion(r.tag, prefix));
}

async function cut(flags) {
  if (flags.bump !== undefined && !BUMPS.includes(flags.bump)) fail(`--bump must be one of: ${BUMPS.join(', ')}.`);
  const tags = releaseTags();
  const jobs = unreleasedJobs(listJobs(), releasedJobIds(tags.map((t) => t.message)));
  if (!jobs.length) return say('Nothing to release: every merged job is in a release.');
  const latest = latestRelease(tags.map((t) => t.tag), prefix);
  const tag = `${prefix}${nextVersion(latest?.version ?? null, releaseBump(jobs, flags.bump ?? null))}`;
  if (gitTry(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]).ok) fail(`The tag ${tag} already exists but is not a release this factory can read; remove it or pass --bump.`);
  const notes = releaseNotes({ tag, date: new Date().toISOString().slice(0, 10), jobs });
  if (flags['dry-run']) return say(`Would release ${tag} with ${jobs.length} job(s):\n\n${notes}`);

  const base = baseBranch();
  if (hasOrigin && !gitTry(['fetch', '--quiet', 'origin', base]).ok) fail(`Could not fetch ${base} from origin, so the release would not include what the host merged.`);
  const target = hasOrigin ? `origin/${base}` : base;
  const dir = join(ROOT, '.factory', 'releases');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${tag.replace(/\//g, '_')}.md`);
  writeFileSync(file, notes);
  git(['tag', '-a', tag, '--cleanup=verbatim', '-F', file, target]);
  say(`Released ${tag} at ${git(['rev-parse', '--short', target])} (${base}) with ${jobs.length} job(s): ${jobs.map((j) => j.id).join(', ')}. Notes: ${file}`);
  if (hasOrigin) publish(tag, notes);
  if (cfg.deploy?.staging && !flags['no-deploy']) return station(tag, 'staging');
}

/** Pushes the tag and publishes the release on the code host; a failure is said, and the local tag stays. */
function publish(tag, notes) {
  const pushed = gitTry(['push', '--quiet', 'origin', `refs/tags/${tag}`]);
  if (!pushed.ok) return say(`The tag is local: pushing it failed (${pushed.err.split(/\r?\n/)[0]}). Push it with: git push origin ${tag}`);
  say('The tag is pushed.');
  const host = openCodeHost(cfg);
  if (!host.enabled) return;
  const published = attempt(() => host.publishRelease({ tag, title: tag, notes }));
  say(published.ok ? (published.value?.url ? `Release: ${published.value.url}` : 'The tag is the release on this host.') : `Publishing the release on the host failed: ${published.err}. The tag carries the notes.`);
}

// ---------------------------------------------------------------- deploy stations

const DEPLOYS = join(ROOT, '.factory', 'deploys.json');
const readLog = () => (existsSync(DEPLOYS) ? JSON.parse(readFileSync(DEPLOYS, 'utf8')) : []);
function record(entry) {
  mkdirSync(join(ROOT, '.factory'), { recursive: true });
  writeFileSync(DEPLOYS, `${JSON.stringify([...readLog(), { ...entry, at: new Date().toISOString() }], null, 2)}\n`);
}
/** Output as it may leave the machine: the checkout, temp and home folders blanked to <root>. */
const outward = (text) => blankRoots(String(text ?? ''), [ROOT, tmpdir(), homedir()]);
/** Runs a station's command with the release in FACTORY_RELEASE_TAG (and more variables in `extra`). */
function runCommand(cmd, vars) {
  const saved = { ...process.env };
  Object.assign(process.env, vars);
  try { return sh(cmd, ROOT); } finally { for (const k of Object.keys(vars)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}
/** One smoke check: a url must answer 2xx, a cmd exit 0, within its attempts. `{ ok, out }`. */
async function smoke(check, vars) {
  const attempts = check.attempts ?? 3;
  let out = '';
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((done) => setTimeout(done, (check.waitSeconds ?? 5) * 1000));
    if (check.cmd) {
      const r = runCommand(check.cmd, vars);
      out = r.out;
      if (r.code === 0) return { ok: true, out };
      continue;
    }
    try {
      const res = await fetch(check.url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
      out = `GET ${check.url}: HTTP ${res.status}`;
      if (res.status >= 200 && res.status <= 299) return { ok: true, out };
    } catch (e) {
      out = `GET ${check.url}: ${e?.cause?.code ?? e?.name ?? 'failed'}`;
    }
  }
  return { ok: false, out: `${out}\n(after ${attempts} attempt(s))` };
}

/** The job ids a release tag took, read from its message. */
const jobsOf = (tag) => [...releasedJobIds([gitTry(['tag', '-l', '--format=%(contents)', tag]).out ?? ''])];

/**
 * Deploys `tag` to a station and runs its smoke checks. On production, `previous` is the release a failure rolls back
 * to. Records the outcome, files a ticket on failure, and exits 1 then.
 */
async function station(tag, name, previous = null) {
  const s = cfg.deploy[name];
  const vars = { FACTORY_RELEASE_TAG: tag, FACTORY_DEPLOY_STATION: name };
  say(`Deploying ${tag} to ${name}.`);
  let failure = null;
  const ran = runCommand(s.deploy, vars);
  if (ran.code !== 0) failure = { step: 'deploy', evidence: ran.out };
  for (const [i, check] of (failure ? [] : s.smoke ?? []).entries()) {
    const label = `smoke check ${check.name ?? i + 1}`;
    const result = await smoke(check, vars);
    if (!result.ok) { failure = { step: label, evidence: result.out }; break; }
    say(`${label}: passed.`);
  }
  if (!failure) {
    record({ tag, station: name, ok: true });
    return say(`${tag} is on ${name} and passed its checks.`);
  }
  let rollback = null;
  if (s.rollback) {
    const back = runCommand(s.rollback, { FACTORY_RELEASE_TAG: previous ?? '', FACTORY_FAILED_TAG: tag, FACTORY_DEPLOY_STATION: name });
    rollback = { ran: true, ok: back.code === 0, to: previous };
    say(back.code === 0 ? `Rolled ${name} back to ${previous ?? 'the release before'}.` : `The rollback on ${name} failed too (exit ${back.code}).`);
  }
  record({ tag, station: name, ok: false, step: failure.step, ...(rollback && { rolledBack: rollback.ok }) });
  const ticket = deployFailureTicket({ tag, station: name, step: failure.step, evidence: outward(failure.evidence), rollback, jobs: jobsOf(tag) });
  const tracker = openTracker(cfg);
  const filed = tracker.enabled ? attempt(() => tracker.create({ ...ticket, labels: [cfg.collect?.label ?? 'factory:triage'] })) : { ok: false, err: 'the tracker is off' };
  say(`${ticket.title}. ${filed.ok ? `Filed ${filed.value?.url ?? `ticket ${filed.value?.id}`}.` : `No ticket was filed (${filed.err}):\n${ticket.body}`}`);
  process.exitCode = 1;
}

/** A release tag this factory made, or exit with why not. */
function releaseTag(tag) {
  if (typeof tag !== 'string' || !parseVersion(tag, prefix) || !gitTry(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]).ok) fail(`${tag ?? 'A tag'} is not a release tag here. Run: node factory/bin/release.mjs list`);
  return tag;
}

async function deploy(tag) {
  if (!cfg.deploy?.staging) fail('No staging station is set up: add deploy.staging to factory/factory.config.json.');
  await station(releaseTag(tag), 'staging');
}

async function promote(tag) {
  if (!cfg.deploy?.production) fail('No production station is set up: add deploy.production to factory/factory.config.json.');
  const decision = decidePromotion(releaseTag(tag), readLog(), { staging: Boolean(cfg.deploy.staging) });
  if (decision.problem) fail(decision.problem);
  await station(tag, 'production', decision.previous);
}

function status() {
  const log = readLog();
  for (const name of STATIONS) if (cfg.deploy?.[name]) say(`${name}: ${lastDeployed(log, name) ?? 'nothing deployed yet'}`);
  if (!cfg.deploy) say('No deploy stations are set up.');
}

function list() {
  const tags = releaseTags();
  if (!tags.length) return say('No releases yet.');
  for (const { tag, message } of tags) say(`${tag}: ${releasedJobIds([message]).size} job(s)`);
}

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flags = {};
const positional = [];
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith('--')) { positional.push(rest[i]); continue; }
  const key = rest[i].slice(2);
  flags[key] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
}
if (cmd === 'cut') await cut(flags);
else if (cmd === 'deploy') await deploy(positional[0]);
else if (cmd === 'promote') await promote(positional[0]);
else if (cmd === 'list') list();
else if (cmd === 'status') status();
else say('Usage: release.mjs cut [--bump major|minor|patch] [--dry-run] [--no-deploy]  |  deploy <tag>  |  promote <tag>  |  list  |  status');
