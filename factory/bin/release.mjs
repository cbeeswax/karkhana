#!/usr/bin/env node
// The release station, after merge. `cut` takes every merged job that no release has taken yet, gives the release its
// next version (a feature makes it a minor release, anything else a patch; --bump overrides), writes notes that link
// each job's pull request and name its job id, tags the base branch's tip with an annotated tag carrying the notes,
// pushes the tag, and publishes the release on the code host. It writes no job state: the tags are the record, each
// ending in one `Factory-Job: <id>` line per job it took (releasedJobIds).
//
//   node factory/bin/release.mjs cut [--bump major|minor|patch] [--dry-run]
//   node factory/bin/release.mjs list
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUMPS,
  hostChoice,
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
} from '../lib/env.mjs';
import { attempt, openCodeHost } from '../lib/hosts.mjs';

const say = (msg) => console.log(msg);
const fail = (msg) => { console.error(`ERROR: ${msg}`); process.exit(1); };

const cfg = loadConfig();
const problems = [...hostChoice(cfg).problems, ...releaseConfigProblems(cfg)];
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

function cut(flags) {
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
  const lines = [`Released ${tag} at ${git(['rev-parse', '--short', target])} (${base}) with ${jobs.length} job(s): ${jobs.map((j) => j.id).join(', ')}. Notes: ${file}`];
  if (!hasOrigin) return say(lines.join('\n'));
  const pushed = gitTry(['push', '--quiet', 'origin', `refs/tags/${tag}`]);
  if (!pushed.ok) return say([...lines, `The tag is local: pushing it failed (${pushed.err.split(/\r?\n/)[0]}). Push it with: git push origin ${tag}`].join('\n'));
  lines.push('The tag is pushed.');
  const host = openCodeHost(cfg);
  if (host.enabled) {
    const published = attempt(() => host.publishRelease({ tag, title: tag, notes }));
    lines.push(published.ok ? (published.value?.url ? `Release: ${published.value.url}` : 'The tag is the release on this host.') : `Publishing the release on the host failed: ${published.err}. The tag carries the notes.`);
  }
  say(lines.join('\n'));
}

function list() {
  const tags = releaseTags();
  if (!tags.length) return say('No releases yet.');
  for (const { tag, message } of tags) say(`${tag}: ${releasedJobIds([message]).size} job(s)`);
}

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flags = {};
for (let i = 0; i < rest.length; i++) {
  if (!rest[i].startsWith('--')) fail(`Unexpected argument "${rest[i]}".`);
  const key = rest[i].slice(2);
  flags[key] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
}
if (cmd === 'cut') cut(flags);
else if (cmd === 'list') list();
else say('Usage: release.mjs cut [--bump major|minor|patch] [--dry-run]  |  release.mjs list');
