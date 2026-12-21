// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Human corrections (#469): a person changing lines a factory job added, soon after it merged, is the plainest sign of
// what the factory got wrong on this project. job.mjs reads git; these functions judge what it read.
import { DEFAULT_CONFIG } from './config.mjs';
import { parseDiff } from './gate.mjs';
import { isPlain } from './paths.mts';

const DAY_MS = 24 * 60 * 60 * 1000;
// A line with fewer non-space characters than this (a brace, `});`, `end`) proves nothing when it matches.
const MIN_CHARS = 4;
// A commit that takes out this share or more of the job's lines undoes the job: a revert, not a correction.
const REVERT_SHARE = 0.9;
const REVERT_SUBJECT = /^Revert "/;
// A commit is about the job when at least this share of the lines it changed are the job's, and at least MIN_LINES of
// them: a feature or a refactor that passes through two of the job's lines among hundreds is not a correction. Set on
// this repository's own history (#469): every commit under 0.25 was a later feature or a move.
const MIN_FOCUS = 0.5;
const MIN_LINES = 2;

/**
 * How many days after a merge a person's change still counts as a correction of the job.
 * Requires: cfg anything.
 * Ensures: cfg.learning.correctionWindowDays when it is a safe integer of 0 or more, else DEFAULT_CONFIG's (14); 0 turns
 * the scan off. Never throws.
 */
export function correctionWindowDays(cfg) {
  const v = isPlain(cfg) && isPlain(cfg.learning) ? cfg.learning.correctionWindowDays : undefined;
  return Number.isSafeInteger(v) && v >= 0 ? v : DEFAULT_CONFIG.learning.correctionWindowDays;
}

/**
 * The problems of cfg.learning, for the config check.
 * Ensures: [] when cfg is not a plain object, learning is undefined, or learning is a plain object whose
 * correctionWindowDays is absent or a safe integer of 0 or more and whose ignoreAuthors is absent or a list of strings;
 * else one string per problem. Never throws.
 */
export function learningConfigProblems(cfg) {
  if (!isPlain(cfg) || cfg.learning === undefined) return [];
  if (!isPlain(cfg.learning)) return ['learning must be an object.'];
  const v = cfg.learning.correctionWindowDays;
  const problems = v === undefined || (Number.isSafeInteger(v) && v >= 0) ? [] : [`learning.correctionWindowDays must be a whole number of days, 0 or more (it is ${JSON.stringify(v)}).`];
  const a = cfg.learning.ignoreAuthors;
  if (a !== undefined && !(Array.isArray(a) && a.every((x) => typeof x === 'string'))) problems.push('learning.ignoreAuthors must be a list of account names.');
  return problems;
}

// The line as compared: trimmed, and only when it holds enough to mean something.
const meaningful = (text) => {
  const t = typeof text === 'string' ? text.trim() : '';
  return t.replace(/\s/g, '').length >= MIN_CHARS ? t : null;
};

/**
 * The lines a job added, by file, as the correction scan compares them.
 * Requires: diff the job's diff, base...head, as git writes it.
 * Ensures: returns a plain object mapping each path to the distinct trimmed added lines with at least four non-space
 * characters, in first-seen order; a file with none is left out. A non-string diff gives {}. Never throws.
 */
export function jobAddedLines(diff) {
  const out = {};
  if (typeof diff !== 'string') return out;
  try {
    for (const file of parseDiff(diff)) {
      const lines = [...new Set(file.added.map((a) => meaningful(a.text)).filter(Boolean))];
      if (lines.length) out[file.path] = lines;
    }
  } catch { /* a diff parseDiff cannot read adds nothing */ }
  return out;
}

/**
 * Which later commits corrected a merged job's lines.
 * Requires: added as jobAddedLines gives it; commits the base branch's commits after the merge, oldest first, each
 * `{ sha, at, subject, factoryJob, diff }`, factoryJob the commit's Factory-Job trailer or null; factoryRefs the issue
 * and pull request numbers of the factory's own jobs (a Set or a list), for commits made before jobs carried trailers.
 * Ensures: returns `{ corrections, skipped }`. A commit with a Factory-Job trailer (the job's own landing commit, another
 * job, a follow-up job), or whose subject names one of factoryRefs as `(#N)`, is skipped as 'factory'. Otherwise its
 * removed lines are compared, trimmed, with the job's added lines of the same path; a removed line the same commit adds
 * back in any file is a move, not a change, and does not count. A commit that changes none is left out of both lists.
 * focus is the share of the lines the commit changed (moves left out, each path and trimmed text once) that are the
 * job's, to three places; a commit under 0.5, or changing fewer than two of the job's lines, is skipped as 'incidental'. A commit whose subject starts with
 * `Revert "`, or that removes at least 90% of the job's lines, is skipped as 'revert'. Every other is a correction
 * `{ sha, at, files, lines, focus }`: the paths it touched among the job's, in diff order, and how many of the job's lines it
 * removed or rewrote. Commits keep their order. Any malformed commit is left out. Never throws.
 */
export function findCorrections(added, commits, factoryRefs = []) {
  const refs = new Set([...(factoryRefs instanceof Set ? factoryRefs : Array.isArray(factoryRefs) ? factoryRefs : [])].filter(Number.isSafeInteger));
  const corrections = [];
  const skipped = [];
  const own = isPlain(added) ? added : {};
  const total = Object.values(own).reduce((n, lines) => n + (Array.isArray(lines) ? lines.length : 0), 0);
  if (!total) return { corrections, skipped };
  const sets = new Map(Object.entries(own).filter(([, l]) => Array.isArray(l)).map(([path, lines]) => [path, new Set(lines)]));
  for (const c of Array.isArray(commits) ? commits : []) {
    if (!isPlain(c) || typeof c.sha !== 'string' || !/^[0-9a-f]{7,64}$/.test(c.sha)) continue;
    const named = typeof c.subject === 'string' ? [...c.subject.matchAll(/\(#(\d{1,9})\)/g)].some((m) => refs.has(Number(m[1]))) : false;
    if ((typeof c.factoryJob === 'string' && c.factoryJob.trim()) || named) { skipped.push({ sha: c.sha, why: 'factory' }); continue; }
    let files;
    try { files = typeof c.diff === 'string' ? parseDiff(c.diff) : []; } catch { continue; }
    const readded = new Set(files.flatMap((f) => f.added.map((a) => meaningful(a.text)).filter(Boolean)));
    const touched = [];
    let lines = 0;
    // Every line the commit changed, moves left out: the share that is the job's says whether the commit is about the job.
    const changed = new Set(files.flatMap((f) => f.removed.map((r) => meaningful(r.text)).filter((t) => t && !readded.has(t)).map((t) => `${f.path}\0${t}`))).size;
    for (const f of files) {
      const mine = sets.get(f.path);
      if (!mine) continue;
      const hit = new Set(f.removed.map((r) => meaningful(r.text)).filter((t) => t && mine.has(t) && !readded.has(t)));
      if (hit.size) { touched.push(f.path); lines += hit.size; }
    }
    if (!lines) continue;
    if ((typeof c.subject === 'string' && REVERT_SUBJECT.test(c.subject)) || lines >= REVERT_SHARE * total) { skipped.push({ sha: c.sha, why: 'revert' }); continue; }
    const focus = changed ? Math.round((1000 * lines) / changed) / 1000 : 0;
    if (focus < MIN_FOCUS || lines < MIN_LINES) { skipped.push({ sha: c.sha, why: 'incidental' }); continue; }
    corrections.push({ sha: c.sha, at: typeof c.at === 'string' ? c.at : null, files: touched.slice(0, 20), lines, focus });
  }
  return { corrections, skipped };
}

/**
 * Whether a merged job is still inside the correction window, and the window's end.
 * Requires: job a job record; now an ISO time; cfg the config.
 * Ensures: `{ open, since, until }`: since the time of the job's last transition to merged, until since plus the window;
 * open is true when the window is not 0, the job is merged, has a gated base and head, and now is before until.
 * Otherwise open is false (since and until null when no merge time is read). Never throws.
 */
export function correctionScope(job, now, cfg) {
  const days = correctionWindowDays(cfg);
  const merged = isPlain(job) && job.stage === 'merged' && Array.isArray(job.history) ? job.history.findLast((h) => isPlain(h) && h.stage === 'merged') : null;
  const since = merged && typeof merged.at === 'string' && Number.isFinite(Date.parse(merged.at)) ? merged.at : null;
  if (!since) return { open: false, since: null, until: null };
  const until = new Date(Date.parse(since) + days * DAY_MS).toISOString();
  const gated = isPlain(job.lastGate) && typeof job.lastGate.base === 'string' && typeof job.lastGate.head === 'string';
  return { open: days > 0 && gated && Date.parse(now) < Date.parse(until), since, until };
}

/**
 * Corrections across jobs, for job.mjs stats.
 * Ensures: `{ merged, corrected, commits, lines }`: merged jobs, those with at least one recorded correction, and the
 * recorded corrections and lines over all of them. A malformed record counts as none. Never throws.
 */
export function correctionStats(jobs) {
  let merged = 0, corrected = 0, commits = 0, lines = 0;
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (!isPlain(j) || j.stage !== 'merged') continue;
    merged += 1;
    const list = Array.isArray(j.corrections) ? j.corrections.filter((c) => isPlain(c) && Number.isSafeInteger(c.lines)) : [];
    if (list.length) corrected += 1;
    commits += list.length;
    lines += list.reduce((n, c) => n + c.lines, 0);
  }
  return { merged, corrected, commits, lines };
}

// ---------------------------------------------------------------- what people say on factory pull requests (#502)

// A comment with fewer non-space characters than this ("LGTM", "Tracked by #463.") carries no lesson.
const MIN_FEEDBACK_CHARS = 20;
// Accounts that review automatically: their comments are a tool's output, not a person's judgement.
const BOT_LOGIN = /\[bot\]$/i;
const FEEDBACK_KINDS = ['comment', 'review', 'line'];

/**
 * The window in which people's comments on a job's pull request are read: from the job's merge or rejection for
 * learning.correctionWindowDays (the same window as human corrections). `open` only for a merged or rejected job with
 * a pull request number, inside the window, with a window above 0.
 * Requires: job, now (an ISO time) and cfg anything. Ensures: `{ open, since, until }`; never throws.
 */
export function reviewCommentScope(job, now, cfg) {
  const shut = { open: false, since: null, until: null };
  try {
    if (!isPlain(job) || (job.stage !== 'merged' && job.stage !== 'rejected') || !Number.isSafeInteger(job.pr?.number)) return shut;
    const ended = Array.isArray(job.history) ? job.history.findLast((h) => isPlain(h) && h.stage === job.stage) : null;
    const since = ended && typeof ended.at === 'string' && Number.isFinite(Date.parse(ended.at)) ? ended.at : null;
    if (!since) return shut;
    const days = correctionWindowDays(cfg);
    const until = new Date(Date.parse(since) + days * DAY_MS).toISOString();
    return { open: days > 0 && Date.parse(now) < Date.parse(until), since, until };
  } catch {
    return shut;
  }
}

/**
 * People's feedback on a pull request, from what the code host returned: `raw` is `{ comments, reviews, lines }` as
 * GitHub gives them (`gh pr view --json comments,reviews`, and the pull request's line comments from its REST API).
 * Keeps a comment, a review's text or a line comment when its author is not a bot (a login ending in `[bot]`, a REST
 * user of type Bot, or a login in cfg.learning.ignoreAuthors), it holds at least 20 non-space characters, and it is
 * not a `/factory` command. Gives `[{ id, kind, state, path, line, at, text }]` oldest first, each id once; authors
 * are left out, since the lesson is in what was said.
 * Requires: raw and cfg anything. Ensures: never throws; `[]` for anything it cannot read.
 */
export function pullFeedback(raw, cfg = DEFAULT_CONFIG) {
  try {
    if (!isPlain(raw)) return [];
    const ignore = new Set((isPlain(cfg?.learning) && Array.isArray(cfg.learning.ignoreAuthors) ? cfg.learning.ignoreAuthors : DEFAULT_CONFIG.learning.ignoreAuthors).filter((a) => typeof a === 'string').map((a) => a.toLowerCase()));
    const list = (v) => (Array.isArray(v) ? v.filter(isPlain) : []);
    const person = (who) => {
      const login = isPlain(who) && typeof who.login === 'string' ? who.login : '';
      return Boolean(login) && !BOT_LOGIN.test(login) && who.type !== 'Bot' && !ignore.has(login.toLowerCase());
    };
    const entries = [
      ...list(raw.comments).map((c) => ({ id: c.id, kind: 'comment', state: null, path: null, line: null, at: c.createdAt, text: c.body, who: c.author })),
      ...list(raw.reviews).map((r) => ({ id: r.id, kind: 'review', state: typeof r.state === 'string' ? r.state : null, path: null, line: null, at: r.submittedAt, text: r.body, who: r.author })),
      ...list(raw.lines).map((l) => ({ id: l.id, kind: 'line', state: null, path: typeof l.path === 'string' ? l.path : null, line: Number.isSafeInteger(l.line) ? l.line : null, at: l.created_at, text: l.body, who: l.user })),
    ];
    const seen = new Set();
    const kept = [];
    for (const e of entries) {
      const id = typeof e.id === 'string' || Number.isSafeInteger(e.id) ? String(e.id) : null;
      const text = typeof e.text === 'string' ? e.text.trim() : '';
      if (!id || seen.has(`${e.kind}:${id}`) || !person(e.who) || text.replace(/\s/g, '').length < MIN_FEEDBACK_CHARS || /^\/factory\b/i.test(text)) continue;
      seen.add(`${e.kind}:${id}`);
      const { who, ...rest } = e;
      kept.push({ ...rest, id, at: typeof e.at === 'string' ? e.at : null, text });
    }
    return kept.sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
  } catch {
    return [];
  }
}

/**
 * pr-comments.md: every piece of feedback pullFeedback kept, oldest first, each under a heading that says what it is
 * (a comment, a review and its state, or a line comment and its place), with its text quoted.
 * Requires: entries anything. Ensures: a string ending in one line break; never throws.
 */
export function renderPullFeedback(entries) {
  try {
    const list = Array.isArray(entries) ? entries.filter((e) => isPlain(e) && FEEDBACK_KINDS.includes(e.kind) && typeof e.text === 'string') : [];
    const head = (e) => {
      if (e.kind === 'review') return `Review${e.state ? ` (${String(e.state).toLowerCase().replaceAll('_', ' ')})` : ''}`;
      if (e.kind === 'line') return `Line comment${e.path ? ` on \`${e.path}${e.line ? `:${e.line}` : ''}\`` : ''}`;
      return 'Comment';
    };
    const blocks = list.map((e, i) => `## ${i + 1}. ${head(e)}${e.at ? `, ${e.at.slice(0, 10)}` : ''}\n\n${e.text.split(/\r?\n/).map((l) => `> ${l}`).join('\n')}`);
    return `# What people said on the pull request\n\nRead by \`job.mjs corrections\` after the job ended. Each is a person's judgement of the factory's work: find what the factory missed.\n\n${blocks.join('\n\n') || 'None.'}\n`;
  } catch {
    return '# What people said on the pull request\n\nNone.\n';
  }
}

/**
 * Pull request feedback across jobs, for job.mjs stats: `{ ended, commented, comments }`: merged or rejected jobs with a
 * pull request, those with at least one recorded comment, and the recorded comments. Never throws.
 */
export function reviewCommentStats(jobs) {
  let ended = 0, commented = 0, comments = 0;
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (!isPlain(j) || (j.stage !== 'merged' && j.stage !== 'rejected') || !isPlain(j.pr)) continue;
    ended += 1;
    const list = Array.isArray(j.reviewComments) ? j.reviewComments.filter((c) => isPlain(c) && typeof c.id === 'string') : [];
    if (list.length) commented += 1;
    comments += list.length;
  }
  return { ended, commented, comments };
}
