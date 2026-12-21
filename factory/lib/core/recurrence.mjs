// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { LINE_BREAKERS } from './base.mts';
import { DEFAULT_CONFIG } from './config.mts';
import { isPlain } from './paths.mts';
import { changedPaths } from './routing.mjs';
import {
  own,
  trimSpaceTab,
} from './spend.mjs';
import { countable } from './memory.mjs';
import { at } from './context.mjs';

// ---------------------------------------------------------------- recurring bugs (#112)

const SOURCE_LABEL = 'Factory-Source:';
// LINE_BREAKERS without its global flag, so test() keeps no lastIndex between calls.
const LINE_BREAKER = new RegExp(LINE_BREAKERS.source);
const RECURRENCE_KEY_MAX = 200;
export const RECURRENCE_PATHS_SHOWN = 20;
const RECURRENCE_RELATED_MAX = 5;
const MERGED_PATHS_KEPT = 300;
const RECURRENCE_TITLE_MAX = 200;
const RECURRENCE_URL_MAX = 300;
const RECURRENCE_PATH_MAX = 300;
// An issue number a recurrence reads: a safe integer from 1.
const recurrenceIssue = (v) => (countable(v) ? v : null);
// A Factory-Source key a recurrence reads: what sourceKeyOf can return.
const recurrenceKey = (v) => (typeof v === 'string' && v.length >= 1 && v.length <= RECURRENCE_KEY_MAX && !LINE_BREAKER.test(v) && trimSpaceTab(v) === v ? v : null);
// Titles, pull request urls and paths come from other jobs and are replayed into later briefs, so each is bounded:
// a title cut to 200 characters (never half a surrogate pair), an https url of at most 300 without spaces or a user
// part, and only the paths of at most 300 characters.
export const recurrenceTitle = (v) => (typeof v === 'string' ? v.slice(0, RECURRENCE_TITLE_MAX).toWellFormed() : '');
const HTTPS_URL = /^https:\/\/[^\s@]+$/;
export const recurrenceUrl = (v) => (typeof v === 'string' && v.length <= RECURRENCE_URL_MAX && HTTPS_URL.test(v) ? v : null);
export const recurrencePaths = (v) => v.filter((s) => typeof s === 'string' && s.length <= RECURRENCE_PATH_MAX);

/**
 * The Factory-Source key a collected issue carries (collect.mjs writes `Factory-Source: <key>` as the body's last line), or
 * null. A line qualifies when it starts at its first character with exactly the label and its value, spaces and tabs
 * removed at both ends, is 1 to 200 characters with no LINE_BREAKERS character; the last qualifying line wins. Lines
 * are split at CRLF, LF and a lone CR only. Never throws.
 */
export function sourceKeyOf(issueText) {
  if (typeof issueText !== 'string') return null;
  let key = null;
  for (const line of issueText.split(/\r\n|\n|\r/)) {
    if (!line.startsWith(SOURCE_LABEL)) continue;
    const value = recurrenceKey(trimSpaceTab(line.slice(SOURCE_LABEL.length)));
    if (value !== null) key = value;
  }
  return key;
}

/**
 * Usable recurrence rules: escalateAt a safe integer of 0 or more (0 never escalates), commonFileJobs one of 1 or more,
 * each else its default. Each value is read in its own try, and the whole body in one, since isPlain throws on a
 * revoked Proxy. Never throws.
 */
export function recurrenceRules(raw) {
  const defaults = () => ({ ...DEFAULT_CONFIG.recurrence });
  try {
    const rules = defaults();
    if (!isPlain(raw)) return rules;
    try {
      const v = raw.escalateAt;
      if (Number.isSafeInteger(v) && v >= 0) rules.escalateAt = v;
    } catch { /* the default stays */ }
    try {
      const v = raw.commonFileJobs;
      if (Number.isSafeInteger(v) && v >= 1) rules.commonFileJobs = v;
    } catch { /* the default stays */ }
    return rules;
  } catch {
    return defaults();
  }
}

/** What a merge records about the files it changed: their count, and the first 300 paths (decideRecurrence reads them). */
export function filesRecord(files) {
  return { filesChanged: files.length, changedPaths: files.slice(0, MERGED_PATHS_KEPT) };
}

/** The `at` of the last history entry at `stage`, or null. May throw on a hostile getter; the caller catches. */
function lastAtStage(history, stage) {
  let at = null;
  if (!Array.isArray(history)) return at;
  for (const h of history) if (isPlain(h) && h.stage === stage && typeof h.at === 'string') at = h.at;
  return at;
}

/** One job record read once into what decideRecurrence uses, its title, url and paths bounded, or null when it is not a plain object or a read throws. */
function recurrenceRecord(job) {
  try {
    if (!isPlain(job)) return null;
    const { id, title, type, issue, sourceKey, stage, pr, changedPaths, history, children, parent } = job;
    const plainPr = isPlain(pr);
    const number = plainPr ? pr.number : null;
    const url = plainPr ? pr.url : null;
    return {
      id, stage,
      title: recurrenceTitle(title),
      type: typeof type === 'string' ? type : null,
      issue: recurrenceIssue(issue),
      key: recurrenceKey(sourceKey),
      pr: recurrenceIssue(number),
      prUrl: recurrenceUrl(url),
      changedPaths: Array.isArray(changedPaths) ? recurrencePaths(changedPaths) : null,
      at: lastAtStage(history, stage),
      children: isPlain(children) ? Object.values(children).filter((v) => recurrenceIssue(v) !== null) : [],
      parent: typeof parent === 'string' ? parent : null,
    };
  } catch {
    return null;
  }
}

/** Sorts by `at`, ascending or descending, with a null `at` last; the sort is stable, so equal values keep jobs order. */
const byAt = (descending) => (a, b) => {
  if (a.at === b.at) return 0;
  if (a.at === null) return 1;
  if (b.at === null) return -1;
  return (a.at < b.at) === descending ? 1 : -1;
};

const unreadableRecurrence = (at) => ({ at, status: 'unreadable', count: 0, escalated: false, fixes: [], attempts: [], related: [] });

/**
 * Has this bug been fixed before? `subject` is { id, type, issue, sourceKey, files } of the job being planned; `jobs` are
 * the job records of this machine. Null unless the subject is a bug. A record is linked when it shares a valid issue
 * number or Factory-Source key with the subject or with another linked record (followed until nothing changes), or is a
 * child of a linked split (its issue among the split's `children`, or its `parent` the split's id). Linked records at
 * `merged` are fixes, at `rejected` or `split` attempts, oldest first; merged records that are not linked but share a
 * file with the subject are related, newest first, at most 5, minus files at least commonFileJobs merged records
 * changed. It escalates at recurrenceRules' escalateAt fixes (0 never). Every input is read once into a snapshot, each
 * in its own try: a subject that cannot be read gives null, a cfg the defaults, a record is skipped, and a `jobs` that
 * is not an array or cannot be copied gives the unreadable record. The first record of each id is the one read, and
 * the subject's own id is left out. Never throws.
 */
export function decideRecurrence(subject, jobs, cfg = DEFAULT_CONFIG, at = null) {
  const when = typeof at === 'string' ? at : null;
  try {
    let self;
    try {
      if (!isPlain(subject)) return null;
      const { id, type, issue, sourceKey, files } = subject;
      self = { id, type, issue, sourceKey, files: Array.isArray(files) ? recurrencePaths(files) : [] };
    } catch {
      return null;
    }
    if (self.type !== 'bug') return null;
    let rules;
    try {
      rules = recurrenceRules(isPlain(cfg) ? cfg.recurrence : undefined);
    } catch {
      rules = recurrenceRules(undefined);
    }
    let list;
    try {
      if (!Array.isArray(jobs)) return unreadableRecurrence(when);
      list = Array.from(jobs);
    } catch {
      return unreadableRecurrence(when);
    }
    const selfId = typeof self.id === 'string' ? self.id : null;
    const ids = new Set();
    const records = [];
    for (const job of list) {
      const r = recurrenceRecord(job);
      if (!r || typeof r.id !== 'string' || r.id === selfId || ids.has(r.id)) continue;
      ids.add(r.id);
      records.push(r);
    }
    // The closure: issues, keys and linked split ids grow until no record links.
    const selfIssue = recurrenceIssue(self.issue);
    const selfKey = recurrenceKey(self.sourceKey);
    const issues = new Set(selfIssue === null ? [] : [selfIssue]);
    const keys = new Set(selfKey === null ? [] : [selfKey]);
    const splits = new Set();
    const childIssues = new Set();
    const linked = new Set();
    for (let grew = true; grew;) {
      grew = false;
      for (const r of records) {
        if (linked.has(r) || !(issues.has(r.issue) || keys.has(r.key) || splits.has(r.parent))) continue;
        linked.add(r);
        grew = true;
        if (r.issue !== null) issues.add(r.issue);
        if (r.key !== null) keys.add(r.key);
        if (r.stage !== 'split') continue;
        splits.add(r.id);
        for (const c of r.children) { issues.add(c); childIssues.add(c); }
      }
    }
    // How many of the subject and the linked records hold each issue and key, for the link words.
    const issueHolders = new Map();
    const keyHolders = new Map();
    const tally = (map, v) => { if (v !== null) map.set(v, (map.get(v) ?? 0) + 1); };
    for (const r of [{ issue: selfIssue, key: selfKey }, ...linked]) { tally(issueHolders, r.issue); tally(keyHolders, r.key); }
    const linkOf = (r) => [
      ...(issueHolders.get(r.issue) >= 2 ? ['issue'] : []),
      ...(keyHolders.get(r.key) >= 2 ? ['source'] : []),
      ...(childIssues.has(r.issue) || splits.has(r.parent) ? ['parent'] : []),
    ];
    const entry = (r, link, paths) => ({ id: r.id, title: r.title, type: r.type, issue: r.issue, pr: r.pr, prUrl: r.prUrl, outcome: r.stage, at: r.at, link, paths });
    const own = (r) => entry(r, linkOf(r), r.changedPaths ? r.changedPaths.slice(0, RECURRENCE_PATHS_SHOWN) : null);
    const ordered = records.filter((r) => linked.has(r));
    const fixes = ordered.filter((r) => r.stage === 'merged').map(own).sort(byAt(false));
    const attempts = ordered.filter((r) => r.stage === 'rejected' || r.stage === 'split').map(own).sort(byAt(false));
    // Related: merged records sharing a file that fewer than commonFileJobs merged records changed, compared lower-cased.
    const merged = records.filter((r) => r.stage === 'merged' && r.changedPaths);
    const lowered = new Map(merged.map((r) => [r, new Set(r.changedPaths.map((p) => p.toLowerCase()))]));
    const counts = new Map();
    for (const set of lowered.values()) for (const p of set) counts.set(p, (counts.get(p) ?? 0) + 1);
    const related = [];
    for (const r of merged) {
      if (linked.has(r)) continue;
      const paths = self.files.filter((p) => lowered.get(r).has(p.toLowerCase()) && counts.get(p.toLowerCase()) < rules.commonFileJobs);
      if (paths.length) related.push(entry(r, ['files'], paths.slice(0, RECURRENCE_PATHS_SHOWN)));
    }
    const count = fixes.length;
    return {
      at: when, status: 'checked', count, escalated: rules.escalateAt > 0 && count >= rules.escalateAt,
      fixes, attempts, related: related.sort(byAt(true)).slice(0, RECURRENCE_RELATED_MAX),
    };
  } catch {
    return unreadableRecurrence(when);
  }
}

