// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import {
  DEFAULT_CONFIG,
  TERMINAL,
} from './config.mts';
import {
  globMatcher,
  isPlain,
} from './paths.mts';
import { sampled } from './review.mjs';
import {
  countable,
  isCount,
  norm,
  within,
} from './memory.mjs';
import {
  fenced,
  sectionLines,
} from './text.mjs';
import { tokens } from './spec-checks.mjs';
import { at } from './context.mjs';
import {
  autoAnswerCount,
  timeOf,
} from './grill.mjs';

// ---------------------------------------------------------------- sloppy work

/*
 * Sloppy work is work an agent handed on that breaks a contract the factory checks in code. Each kind is charged to
 * the stage whose agent did the work, not the stage that noticed it. job.sloppyWork holds one entry per detection:
 * { kind, stage (copied from this table), round, at, detail? (a code-made label) }. It is not job.mistakes.
 */
export const SLOPPY_WORK_KINDS = Object.freeze({
  'spec-repeated': Object.freeze({ stage: 'spec', label: 'an earlier spec check item is still not closed' }),
  'spec-unchanged': Object.freeze({ stage: 'spec', label: 'spec.md unchanged after a failed spec check' }),
  'spec-same-failure': Object.freeze({ stage: 'spec', label: 'Boundary probes failed the same way again' }),
  'spec-reworded': Object.freeze({ stage: 'spec', label: 'spec.md only reworded after a failed spec check' }),
  'spec-checks-refused': Object.freeze({ stage: 'spec', label: 'spec-done refused the spec for a check it failed' }),
  'spec-over-budget': Object.freeze({ stage: 'spec', label: 'spec.md is over the size budget' }),
  'rework-repeated': Object.freeze({ stage: 'build', label: 'review finding marked not fixed' }),
  'rework-unchanged': Object.freeze({ stage: 'build', label: 'review saw the same commit as the last failed round' }),
  'gate-stall': Object.freeze({ stage: 'build', label: 'gate failed the same way twice' }),
  'build-note-missing': Object.freeze({ stage: 'build', label: 'build note missing' }),
  'criteria-section-missing': Object.freeze({ stage: 'build', label: 'build note has no acceptance criteria section' }),
  'criterion-unaccounted': Object.freeze({ stage: 'build', label: 'criterion has no item in the build note' }),
  'cited-file-missing': Object.freeze({ stage: 'build', label: 'build note cites a file that is not committed' }),
  'no-evidence': Object.freeze({ stage: 'build', label: 'criterion has no evidence' }),
  'unknown-criterion': Object.freeze({ stage: 'build', label: 'build note names a criterion the spec does not have' }),
  'probes-beyond-missing': Object.freeze({ stage: 'build', label: 'build note has no new hostile probe' }),
  'spec-missing': Object.freeze({ stage: 'spec', label: 'spec-done found no spec.md' }),
  'spec-no-criteria': Object.freeze({ stage: 'spec', label: 'spec.md has no numbered acceptance criteria' }),
  'grill-missing': Object.freeze({ stage: 'grill', label: 'spec check file missing' }),
  'grill-refused': Object.freeze({ stage: 'grill', label: 'grill refused the spec check file' }),
  'review-missing': Object.freeze({ stage: 'review', label: 'review file missing' }),
  'review-refused': Object.freeze({ stage: 'review', label: 'verdict refused the review file' }),
  'run-claim-unbacked': Object.freeze({ stage: 'build', label: 'build note claims a run the gate record does not show' }),
  'review-run-claim-unbacked': Object.freeze({ stage: 'review', label: 'review claims a run the gate record does not show' }),
  'citation-contradicted': Object.freeze({ stage: 'build', label: 'build note cites a change or test the commit does not have' }),
  'review-citation-contradicted': Object.freeze({ stage: 'review', label: 'review cites a file or line the gated commit does not have' }),
  'rework-untouched': Object.freeze({ stage: 'build', label: 'rework touched no file the failed findings cited' }),
  'grill-reasked': Object.freeze({ stage: 'grill', label: 'spec check raised again an item an earlier round settled' }),
});

// The kinds checkBuildNote's problems may record (detectedSloppy's 'build-note' source): the seven it raises that the
// table owns. Kept by hand: a new checkBuildNote rule that is sloppy work joins both. Any other rule (a later row such
// as 'gate-stall', 'run-claim-unbacked' or 'citation-contradicted') is left out.
export const BUILD_NOTE_SLOPPY_KINDS = Object.freeze([
  'build-note-missing', 'criteria-section-missing', 'criterion-unaccounted', 'cited-file-missing',
  'no-evidence', 'unknown-criterion', 'probes-beyond-missing',
]);

// The rules checkReview can raise, in its order; a verdict refusal records them in its review-refused detail. A test
// reads checkReview's source and fails when a rule there is missing here.
export const REVIEW_SLOPPY_RULES = Object.freeze([
  'heading-without-verdict', 'verdict-contradicts-heading', 'nothing-checked', 'fail-without-findings', 'finding-without-repeats',
]);

// A stored detail: one bounded class with no slash or backslash, so it cannot hold a path, a line break or prose.
const SLOPPY_DETAIL = /^[A-Za-z0-9 ._,:-]{1,80}$/;

/** One job.sloppyWork entry. Throws on a kind the table does not own; `opts` ({ round, at, detail }) is read only when plain. */
export function sloppyEntry(kind, opts) {
  if (!Object.hasOwn(SLOPPY_WORK_KINDS, kind)) throw new Error(`Unknown sloppy-work kind: ${String(kind)}`);
  const o = isPlain(opts) ? opts : {};
  const entry = {
    kind,
    stage: SLOPPY_WORK_KINDS[kind].stage,
    round: Number.isSafeInteger(o.round) ? o.round : null,
    at: typeof o.at === 'string' && o.at !== '' ? o.at : null,
  };
  if (typeof o.detail === 'string' && SLOPPY_DETAIL.test(o.detail)) entry.detail = o.detail;
  return entry;
}

const SPEC_LOOP_KINDS = { repeated: 'spec-repeated', unchanged: 'spec-unchanged', reworded: 'spec-reworded', 'same-failure': 'spec-same-failure' };
const REVIEW_LOOP_KINDS = { repeated: 'rework-repeated', unchanged: 'rework-unchanged' };

const DETECTOR_SOURCES = ['spec-loop', 'review-loop', 'gate', 'build-note', 'run-claims', 'citations', 'rework-scope', 'settled-items'];
const REFUSAL_SOURCES = ['spec-done', 'grill', 'verdict'];
const SPEC_DONE_KINDS = { 'spec-missing': 'spec-missing', 'no-criteria': 'spec-no-criteria' };
// grill's five checks of a spec check file, as the facts key that holds its problems and the name its detail uses.
const GRILL_CHECKS = [['beyond', 'probes beyond'], ['lessonRows', 'lesson rows'], ['earlierGaps', 'earlier gaps'], ['format', 'format'], ['sectionsChecked', 'sections checked'], ['toolProbes', 'tool probes']];

/** The one entry a write-time refusal of an agent's file records (spec-done, grill, verdict), or []. Reads plain facts. */
function refusalSloppy(source, facts) {
  const one = (kind, detail) => [detail === undefined ? { kind } : { kind, detail }];
  if (source === 'spec-done') {
    return typeof facts.rule === 'string' && Object.hasOwn(SPEC_DONE_KINDS, facts.rule) ? one(SPEC_DONE_KINDS[facts.rule]) : [];
  }
  if (source === 'grill') {
    if (facts.missing === true) {
      return one('grill-missing', Number.isSafeInteger(facts.specRound) && facts.specRound >= 1 ? `spec round ${facts.specRound}` : undefined);
    }
    const fired = GRILL_CHECKS.filter(([key]) => Array.isArray(facts[key]) && facts[key].length > 0).map(([, name]) => name);
    return fired.length ? one('grill-refused', fired.join(', ')) : [];
  }
  const reviewer = typeof facts.reviewer === 'string' ? facts.reviewer : '';
  if (facts.missing === true) return one('review-missing', SLOPPY_DETAIL.test(reviewer) ? reviewer : undefined);
  const problems = Array.isArray(facts.problems) ? facts.problems : [];
  const rules = [...new Set(problems.filter((p) => isPlain(p) && REVIEW_SLOPPY_RULES.includes(p.rule)).map((p) => p.rule))];
  if (!rules.length) return [];
  const listed = rules.join(', ');
  // The reviewer is dropped before the rules: a name too long or odd for SLOPPY_DETAIL still leaves the rules.
  return one('review-refused', [reviewer && `${reviewer}: ${listed}`, listed].find((d) => d && SLOPPY_DETAIL.test(d)));
}

/**
 * The one entry for one file's detections, or []: the plain items of `list` with a line of at least 1 that `counts`,
 * as the number of `noun`s, then their lines if they fit, the reviewer first for a review. `kinds` is [build note, review].
 */
function fileSloppy(facts, list, counts, noun, kinds) {
  const review = facts.document === 'review';
  if (!review && facts.document !== 'build-note') return [];
  const lines = Array.isArray(list)
    ? list.filter((x) => isPlain(x) && Number.isSafeInteger(x.line) && x.line >= 1 && counts(x, review)).map((x) => x.line)
    : [];
  if (!lines.length) return [];
  const count = lines.length === 1 ? `1 ${noun}` : `${lines.length} ${noun}s`;
  const where = `${count}, ${lines.length === 1 ? 'line' : 'lines'} ${lines.join(', ')}`;
  const who = review && typeof facts.reviewer === 'string' && facts.reviewer ? `${facts.reviewer}: ` : '';
  const detail = [who && `${who}${where}`, who && `${who}${count}`, where, count].find((d) => d && SLOPPY_DETAIL.test(d));
  return [{ kind: kinds[review ? 1 : 0], detail }];
}

/** The one entry for a file's unbacked run claims (unbackedRunClaims), or []. */
const runClaimSloppy = (facts) => fileSloppy(facts, facts.claims, (c) => c.kind === 'command' || c.kind === 'tests', 'claim',
  ['run-claim-unbacked', 'review-run-claim-unbacked']);

// The rules contradictedCitations gives for a build note and for a review.
const NOTE_CITATION_RULES = ['change-not-in-diff', 'test-not-in-file'];
const REVIEW_CITATION_RULES = ['path-missing', 'line-out-of-range'];

/** The one entry for a file's contradicted citations (contradictedCitations), or []. */
const citationSloppy = (facts) => fileSloppy(facts, facts.contradicted,
  (c, review) => (review ? REVIEW_CITATION_RULES : NOTE_CITATION_RULES).includes(c.rule), 'citation',
  ['citation-contradicted', 'review-citation-contradicted']);

/** The one rework-untouched entry when decideReworkScope's rule is 'untouched', its detail the failed reviewers when they fit, or []. */
function reworkScopeSloppy(facts) {
  if (facts.rule !== 'untouched') return [];
  const detail = Array.isArray(facts.failed) ? facts.failed.filter((f) => typeof f === 'string').join(', ') : '';
  return [SLOPPY_DETAIL.test(detail) ? { kind: 'rework-untouched', detail } : { kind: 'rework-untouched' }];
}

/** One grill-reasked entry per hit of restatedSettledItems whose ids are strings, its detail "<id> restates <earlier id>" when it fits. */
function settledItemsSloppy(facts) {
  if (!Array.isArray(facts.hits)) return [];
  return facts.hits.filter((h) => isPlain(h) && typeof h.id === 'string' && typeof h.restates === 'string').map((h) => {
    const detail = `${h.id} restates ${h.restates}`;
    return SLOPPY_DETAIL.test(detail) ? { kind: 'grill-reasked', detail } : { kind: 'grill-reasked' };
  });
}

/**
 * The sloppy work a detector saw, as [{ kind, detail? }] in input order, duplicates kept. `source` is 'spec-loop' or
 * 'review-loop' (facts.rules from decideLoopStall), 'gate' (facts.rule from decideGateFailure) or 'build-note'
 * (facts.problems from checkBuildNote). The write-time refusals give at most one item: 'spec-done' (facts.rule,
 * 'spec-missing' or checkSpecCriteria's 'no-criteria'), 'grill' (facts.missing and specRound, or the problem lists
 * beyond, lessonRows, earlierGaps and format) and 'verdict' (facts.missing and reviewer, or reviewer and checkReview's problems).
 * 'run-claims' (facts.document 'build-note' or 'review', facts.claims from unbackedRunClaims, facts.reviewer for a review)
 * gives at most one item, run-claim-unbacked or review-run-claim-unbacked, whose detail counts the claims and lists their lines.
 * 'citations' (facts.document 'build-note' or 'review', facts.contradicted from contradictedCitations, facts.reviewer for a review)
 * gives at most one item, citation-contradicted or review-citation-contradicted, whose detail counts the contradicted citations and lists their lines.
 * 'rework-scope' (facts from decideReworkScope) gives at most one item, rework-untouched, when facts.rule is 'untouched', whose detail lists facts.failed.
 * 'settled-items' (facts.hits from restatedSettledItems) gives one grill-reasked item per well-formed hit, whose detail is "<id> restates <earlier id>" when it fits.
 * A rule that is not sloppy work is left out. Every detail passes SLOPPY_DETAIL. Never throws.
 */
export function detectedSloppy(source, facts) {
  try {
    if (![...DETECTOR_SOURCES, ...REFUSAL_SOURCES].includes(source) || !isPlain(facts)) return [];
    if (REFUSAL_SOURCES.includes(source)) return refusalSloppy(source, facts);
    if (source === 'run-claims') return runClaimSloppy(facts);
    if (source === 'citations') return citationSloppy(facts);
    if (source === 'gate') return facts.rule === 'stall' ? [{ kind: 'gate-stall' }] : [];
    if (source === 'rework-scope') return reworkScopeSloppy(facts);
    if (source === 'settled-items') return settledItemsSloppy(facts);
    const list = source === 'build-note' ? facts.problems : facts.rules;
    if (!Array.isArray(list)) return [];
    const withDetail = (kind, detail) => (detail === undefined ? { kind } : { kind, detail });
    if (source === 'build-note') {
      return list.filter((p) => isPlain(p) && typeof p.rule === 'string' && BUILD_NOTE_SLOPPY_KINDS.includes(p.rule))
        .map((p) => withDetail(p.rule, typeof p.criterion === 'string' ? p.criterion : undefined));
    }
    const kinds = source === 'spec-loop' ? SPEC_LOOP_KINDS : REVIEW_LOOP_KINDS;
    let detail;
    if (source === 'spec-loop' && Number.isSafeInteger(facts.specRound) && facts.specRound >= 1) detail = `spec round ${facts.specRound}`;
    const failed = source === 'review-loop' && Array.isArray(facts.failed) ? facts.failed.filter((f) => typeof f === 'string') : [];
    if (failed.length) detail = failed.join(', ');
    return list.filter((r) => typeof r === 'string' && Object.hasOwn(kinds, r)).map((r) => withDetail(kinds[r], detail));
  } catch {
    return [];
  }
}

/** Time spent in each stage, from the job's history of transitions. */
export function stageDurations(job, now = Date.now()) {
  const out = {};
  const h = job.history || [];
  for (let i = 0; i < h.length; i++) {
    const end = i + 1 < h.length ? Date.parse(h[i + 1].at) : (TERMINAL.includes(h[i].stage) ? Date.parse(h[i].at) : now);
    out[h[i].stage] = (out[h[i].stage] || 0) + Math.max(0, end - Date.parse(h[i].at));
  }
  return out;
}

// The `stalled?` mark in `list` and `queue`. Display only: nothing acts on it. It is not the stall
// brake, which is the gate failing the same way twice.
export const STALL_STAGES = ['build', 'gate', 'review'];
export const STALL_FACTOR = 3;
export const STALL_MIN_VISITS = 3;
export const STALL_FLOOR_MS = 10 * 60_000;

const entryTime = (e) => (e !== null && typeof e === 'object' && typeof e.at === 'string' ? Date.parse(e.at) : NaN);

/**
 * Jobs in build, gate or review whose current visit (from their last history entry to `now`) has run
 * past STALL_FACTOR times that stage's typical visit, and past STALL_FLOOR_MS. A visit runs from one
 * history entry to the next; the typical visit is the median of every closed visit to the stage in
 * `jobs`, and a stage with fewer than STALL_MIN_VISITS of them has none. The median, not the mean,
 * so the stalls this catches do not raise the bar. Pure.
 * Returns { [jobId]: { stage, inStageMs, typicalMs } } holding only the stalled jobs.
 */
export function stalledJobs(jobs, now = Date.now()) {
  const out = {};
  if (!Array.isArray(jobs)) return out;
  const valid = jobs.filter((j) => j !== null && typeof j === 'object');
  const visits = new Map(STALL_STAGES.map((s) => [s, []]));
  for (const { history: h } of valid) {
    if (!Array.isArray(h)) continue;
    for (let i = 0; i + 1 < h.length; i++) {
      const length = entryTime(h[i + 1]) - entryTime(h[i]);
      if (length >= 0) visits.get(h[i].stage)?.push(length);
    }
  }
  const typical = new Map();
  for (const [stage, lengths] of visits) {
    if (lengths.length < STALL_MIN_VISITS) continue;
    lengths.sort((a, b) => a - b);
    const mid = lengths.length >> 1;
    typical.set(stage, lengths.length % 2 ? lengths[mid] : (lengths[mid - 1] + lengths[mid]) / 2);
  }
  for (const { id, stage, history: h } of valid) {
    if (typeof id !== 'string' || !id || Object.hasOwn(out, id) || !typical.has(stage) || !Array.isArray(h)) continue;
    const last = h.at(-1);
    const inStageMs = now - entryTime(last);
    const typicalMs = typical.get(stage);
    if (last?.stage !== stage || !(inStageMs > Math.max(STALL_FACTOR * typicalMs, STALL_FLOOR_MS))) continue;
    Object.defineProperty(out, id, { value: { stage, inStageMs, typicalMs }, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

// ---------------------------------------------------------------- usage and cost

// A token count from a transcript or a record: anything that is not a finite number >= 0 reads as 0.
const tokenCount = (n) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : 0);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The shapes a value read from a transcript or its file name must have before it is stored. Anything
// else is not stored: the values are bounded so free text cannot travel into job.json through them.
export const TRANSCRIPT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const MODEL_ID = /^[a-z0-9.-]{1,64}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const isIsoTime = (v) => typeof v === 'string' && ISO_TIME.test(v);
// Who ran an agent: names and a version from flags or a transcript, and the sha256 of the brief it read.
const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,63}$/;
const CLI_NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const CLI_VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,31}$/;
const BRIEF_HASH = /^[0-9a-f]{64}$/;
const fits = (shape, v) => typeof v === 'string' && shape.test(v);
export const ownField = (holder, key) => (isPlain(holder) && Object.hasOwn(holder, key) ? holder[key] : undefined);

// Keys of usage buckets are free text (a stage, a model id), so an entry is created only when the
// object has no own key of that name, and defined rather than assigned: `constructor` must not find
// the prototype's member, and `__proto__` must not set the prototype.
export function own(obj, key, init) {
  if (!Object.hasOwn(obj, key)) Object.defineProperty(obj, key, { value: init(), writable: true, enumerable: true, configurable: true });
  return obj[key];
}

/**
 * Reads token usage out of a harness transcript (one JSON object per line). Only assistant lines
 * with a message id and a usage object count, and only the fields named here are read, so no text
 * of the conversation can reach factory state. A line whose id, model or time is not of a safe shape
 * is skipped, as an unparsable line is. One message id is counted once, with the values of its last
 * line, at the position of its first. Each message also keeps its line's version when it has the CLI-version shape, else null.
 */
export function parseTranscriptUsage(lines) {
  const byId = new Map();
  let usageLines = 0;
  let skipped = 0;
  for (const line of lines || []) {
    if (!String(line).trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { skipped++; continue; }
    const m = entry?.message;
    if (entry?.type !== 'assistant' || !isPlainObject(m) || typeof m.id !== 'string' || !isPlainObject(m.usage)) continue;
    if (m.model === '<synthetic>') { usageLines++; continue; }
    if (!TRANSCRIPT_ID.test(m.id) || typeof m.model !== 'string' || !MODEL_ID.test(m.model) || !isIsoTime(entry.timestamp)) { skipped++; continue; }
    usageLines++;
    const u = m.usage;
    byId.set(m.id, {
      id: m.id, at: entry.timestamp, model: m.model,
      input: tokenCount(u.input_tokens), output: tokenCount(u.output_tokens), cacheRead: tokenCount(u.cache_read_input_tokens), cacheWrite: tokenCount(u.cache_creation_input_tokens),
      cacheWrite1h: tokenCount(isPlainObject(u.cache_creation) ? u.cache_creation.ephemeral_1h_input_tokens : 0),
      fast: u.speed === 'fast', usGeo: u.inference_geo === 'us',
      version: fits(CLI_VERSION, entry.version) ? entry.version : null,
    });
  }
  const counted = (m) => m.input + m.output + m.cacheRead + m.cacheWrite > 0;
  return { messages: [...byId.values()].filter(counted), usageLines, skipped };
}

/** The high-water mark of one transcript: the slice of the newest transcript record with this exact key, across all jobs. */
export function findMark(jobs, session, agent) {
  let best = null;
  for (const j of jobs || []) {
    for (const r of j.usage || []) {
      if (r?.source !== 'transcript' || r.slice?.session !== session || r.slice?.agent !== agent) continue;
      if (!best || String(r.recordedAt) > String(best.recordedAt)) best = r;
    }
  }
  return best && { lastMessageId: best.slice.lastMessageId, lastAt: best.slice.lastAt };
}

/**
 * The messages not recorded yet: those after the mark's message. When that message is gone (the file
 * was rewritten), those newer than its time, flagged as a fallback so the caller warns; when the mark
 * has no usable time either, none, flagged `noTime` so the caller says so. Never the whole file again.
 */
export function sliceAfterMark(messages, mark) {
  if (!mark) return { messages, fallback: false };
  const i = messages.findIndex((m) => m.id === mark.lastMessageId);
  if (i >= 0) return { messages: messages.slice(i + 1), fallback: false };
  if (!isIsoTime(mark.lastAt)) return { messages: [], fallback: true, noTime: true };
  return { messages: messages.filter((m) => m.at > mark.lastAt), fallback: true };
}

/**
 * One usage record per model in the slice, models in first-seen order. Records are built key by key,
 * never by spreading a parsed object, so a new transcript field cannot leak into job.json.
 * The call's `ms` goes on its first record only, so a sum over `ms` counts the run once.
 * Each record carries its own copy of the run's identity (identity), and the slice the time of its first message (firstAt).
 * `context`, what transcriptContext found the slice's tool calls read, goes on the first record only, as `ms` does.
 */
export function usageRecords(messages, { stage, session, agent = null, ms = null, identity = null, context = null, now = new Date().toISOString() }) {
  if (!messages?.length) return [];
  const first = messages[0];
  const last = messages.at(-1);
  // The context size at the run's last message; its output becomes input on the next turn.
  const lastContext = tokenCount(last.input) + tokenCount(last.cacheRead) + tokenCount(last.cacheWrite) + tokenCount(last.output);
  const byModel = new Map();
  for (const m of messages) {
    if (!byModel.has(m.model)) byModel.set(m.model, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, fast: 0, usGeo: 0, messages: 0 });
    const t = byModel.get(m.model);
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'cacheWrite1h']) t[k] += m[k];
    [t.fast, t.usGeo, t.messages] = [t.fast + (m.fast ? 1 : 0), t.usGeo + (m.usGeo ? 1 : 0), t.messages + 1];
  }
  return [...byModel].map(([model, t], i) => ({
    stage, model, source: 'transcript',
    input: t.input, output: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite, cacheWrite1h: t.cacheWrite1h,
    ...(t.fast || t.usGeo ? { premium: { fast: t.fast, usGeo: t.usGeo } } : {}),
    messages: t.messages, run: `${session}:${agent ?? 'main'}:${last.id}`,
    slice: { session, agent, firstMessageId: first.id, lastMessageId: last.id, firstAt: first.at, lastAt: last.at, lastContext },
    identity: readIdentity(identity),
    ms: i === 0 ? ms : null, recordedAt: now,
    ...(i === 0 && isPlainObject(context) && { context: { toolChars: context.toolChars, calls: context.calls, top: context.top.map((t) => ({ key: t.key, chars: t.chars, calls: t.calls })) } }),
  }));
}

const RATE_KINDS = ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h'];
const validRates = (e) => isPlainObject(e) && RATE_KINDS.every((k) => typeof e[k] === 'number' && Number.isFinite(e[k]) && e[k] >= 0);

/** The cost in USD of one transcript record at its model's per-kind rates (USD per million tokens). A missing rate is unknown, never 0. */
export function priceRecord(record, pricing = {}) {
  if (record?.source !== 'transcript') return { cost: null, reason: 'legacy' };
  const models = pricing?.models;
  const rates = isPlainObject(models) && Object.hasOwn(models, record.model) ? models[record.model] : null;
  if (!validRates(rates)) return { cost: null, reason: 'unpriced-model' };
  const n = (k) => tokenCount(record[k]);
  const write5m = Math.max(0, n('cacheWrite') - n('cacheWrite1h'));
  const cost = n('input') * rates.input + n('output') * rates.output + n('cacheRead') * rates.cacheRead + write5m * rates.cacheWrite5m + n('cacheWrite1h') * rates.cacheWrite1h;
  return { cost: cost / 1e6 };
}

const usageBucket = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, messages: 0, cost: null, unpriced: {}, premiumMessages: 0, legacyTokens: 0, legacyCost: null });

// Legacy records (no `source`, or `--tokens`) hold one number that is not split by kind: it is kept
// apart, and priced only by a top-level flat rate (`pricing.opus: 15`), never mixed into `cost`.
function addToBucket(b, r, pricing) {
  if (r.source !== 'transcript') {
    const tokens = tokenCount(r.tokens);
    b.legacyTokens += tokens;
    const rate = isPlainObject(pricing) && Object.hasOwn(pricing, String(r.model)) ? pricing[r.model] : undefined;
    if (typeof rate === 'number' && Number.isFinite(rate)) b.legacyCost = (b.legacyCost ?? 0) + (tokens / 1e6) * rate;
    return;
  }
  for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'cacheWrite1h', 'messages']) b[k] += tokenCount(r[k]);
  b.premiumMessages += tokenCount(r.premium?.fast) + tokenCount(r.premium?.usGeo);
  const { cost } = priceRecord(r, pricing);
  if (cost !== null) { b.cost = (b.cost ?? 0) + cost; return; }
  const model = r.model || 'unknown';
  b.unpriced[model] = own(b.unpriced, model, () => 0) + tokenCount(r.input) + tokenCount(r.output) + tokenCount(r.cacheRead) + tokenCount(r.cacheWrite);
}

/** Usage records summed into one bucket overall, and one per stage, per model and per CLI (runIdentity), each in first-recorded order. */
export function summarizeUsage(records, pricing = {}) {
  const out = { total: usageBucket(), byStage: {}, byModel: {}, byCli: {} };
  for (const r of records || []) {
    if (!isPlainObject(r)) continue;
    addToBucket(out.total, r, pricing);
    addToBucket(own(out.byStage, r.stage || 'unknown', usageBucket), r, pricing);
    addToBucket(own(out.byModel, r.model || 'unknown', usageBucket), r, pricing);
    addToBucket(own(out.byCli, runIdentity(r).cli, usageBucket), r, pricing);
  }
  return out;
}

// The four identity fields of a stored or given identity object, each of its shape or unknown (null for the hash).
function readIdentity(identity) {
  const name = (shape, key) => (fits(shape, ownField(identity, key)) ? identity[key] : 'unknown');
  return {
    agent: name(AGENT_NAME, 'agent'), cli: name(CLI_NAME, 'cli'), cliVersion: name(CLI_VERSION, 'cliVersion'),
    briefHash: fits(BRIEF_HASH, ownField(identity, 'briefHash')) ? identity.briefHash : null,
  };
}

/**
 * Who ran an agent, from the orchestrator's flags, then the transcript, then `unknown`: a value is used only
 * when it is a string of its field's shape. `cli` has no transcript source. Warns about a flag that was given
 * but not used, and about a valid --agent that differs from a valid transcript agent type. Never throws.
 * input: { flags: { agent, cli, cliVersion }, transcript: { agentType, version } | null, briefHash }.
 */
export function resolveRunIdentity(input) {
  const flags = ownField(input, 'flags');
  const transcript = ownField(input, 'transcript');
  const warnings = [];
  const pick = (shape, key, flag, fromTranscript) => {
    const given = ownField(flags, key);
    if (fits(shape, given)) return given;
    if (given !== undefined) warnings.push(`Warning: the --${flag} value is not of the expected shape; it was not recorded.`);
    const found = fromTranscript === null ? undefined : ownField(transcript, fromTranscript);
    return fits(shape, found) ? found : 'unknown';
  };
  const identity = {
    agent: pick(AGENT_NAME, 'agent', 'agent', 'agentType'),
    cli: pick(CLI_NAME, 'cli', 'cli', null),
    cliVersion: pick(CLI_VERSION, 'cliVersion', 'cli-version', 'version'),
    briefHash: fits(BRIEF_HASH, ownField(input, 'briefHash')) ? input.briefHash : null,
  };
  const flagAgent = ownField(flags, 'agent');
  const agentType = ownField(transcript, 'agentType');
  if (fits(AGENT_NAME, flagAgent) && fits(AGENT_NAME, agentType) && flagAgent !== agentType && flagAgent !== agentType.slice(agentType.lastIndexOf(':') + 1)) {
    warnings.push(`Warning: --agent ${flagAgent} differs from the transcript's agent type ${agentType}; ${flagAgent} was recorded.`);
  }
  return { identity, warnings };
}

// The brief file in a job folder that the agent of each stage reads. Read only through Object.hasOwn.
const STAGE_BRIEFS = {
  intake: 'brief-intake.md', design: 'brief-design.md', spec: 'brief-spec.md', grill: 'brief-grill.md',
  build: 'brief-builder.md', review: 'brief-reviewers.md', approve: 'brief.md', decompose: 'brief.md',
};

/** The brief file the agent of `stage` reads, or null for a stage without one and for any non-string. Never throws. */
export function briefFileFor(stage) {
  return typeof stage === 'string' && Object.hasOwn(STAGE_BRIEFS, stage) ? STAGE_BRIEFS[stage] : null;
}

/**
 * The one reader of a usage record's identity: agent, cli, cliVersion and briefHash from `identity` (unknown,
 * or null for the hash, when absent or not of their shape, as in records written before #104), and the run's
 * start and end from `slice.firstAt` and `slice.lastAt` when they are ISO times, else null. Never throws.
 */
export function runIdentity(record) {
  const slice = ownField(record, 'slice');
  const time = (key) => (isIsoTime(ownField(slice, key)) ? slice[key] : null);
  return { ...readIdentity(ownField(record, 'identity')), startedAt: time('firstAt'), endedAt: time('lastAt') };
}

/**
 * One row per distinct (stage, agent, cli, cliVersion), in first-seen order: the distinct models, and the number
 * of runs (distinct `run` strings of transcript records, plus one per other record). Never throws.
 */
export function runsByStage(records) {
  const rows = new Map();
  for (const r of Array.isArray(records) ? records : []) {
    if (!isPlain(r)) continue;
    const stage = typeof r.stage === 'string' && r.stage ? r.stage : 'unknown';
    const { agent, cli, cliVersion } = runIdentity(r);
    const key = JSON.stringify([stage, agent, cli, cliVersion]);
    if (!rows.has(key)) rows.set(key, { row: { stage, agent, cli, cliVersion, models: [], runs: 0 }, runs: new Set() });
    const { row, runs } = rows.get(key);
    const model = typeof r.model === 'string' && r.model ? r.model : 'unknown';
    if (!row.models.includes(model)) row.models.push(model);
    if (r.source === 'transcript' && typeof r.run === 'string') {
      if (!runs.has(r.run)) { runs.add(r.run); row.runs++; }
    } else row.runs++;
  }
  return [...rows.values()].map(({ row }) => row);
}

// ---------------------------------------------------------------- job timeline

// The fixed agent of each stage that has one. `review` names its reviewers from their verdicts instead.
// Read only through Object.hasOwn, so a stage named `constructor` finds nothing.
const STAGE_AGENTS = {
  intake: 'factory-intake', decompose: 'factory-decompose', design: 'factory-design', spec: 'factory-spec',
  grill: 'factory-grill', build: 'factory-builder', approve: 'factory-approver',
};
// The stage whose last visit a job file belongs to, by its whole name. `feedback-<n>.md` is matched to
// the visit whose note is `human feedback <n>` before these are tried; any other name fits no visit.
const FEEDBACK_FILE = /^feedback-([0-9]+)\.md$/;
const FILE_STAGES = [
  [/^(?:issue|intake)\.md$/, 'intake'],
  [/^decompose\.md$/, 'decompose'],
  [/^design(?:-[0-9]+)?\.md$/, 'design'],
  [/^(?:spec(?:-[0-9]+)?|probes-[0-9]+)\.md$/, 'spec'],
  [/^grill-[0-9]+\.md$/, 'grill'],
  [/^(?:build-[0-9]+|pr)\.md$/, 'build'],
  [/^gate-[0-9]+\.md$/, 'gate'],
  [/^review-[0-9]+-[a-z0-9-]+\.md$/, 'review'],
  [/^(?:decision|base-[0-9]+)\.md$/, 'approve'],
];

const emptyTimeline = () => ({
  id: null, title: null, stage: null, mergedBy: null, round: null, gateFailures: null, filesChanged: null,
  unreadable: true, visits: [], outside: { usage: [], verdicts: [], sloppyWork: [], approval: null, files: [] },
});

/**
 * A job's timeline for the dashboard: one visit per well-formed history item, in history order, with its
 * duration, its stage's agent, and the usage, review verdicts, sloppy work and approval placed on it by
 * time (the last visit of the item's stage started at or before the item's time) and the job files placed
 * on it by name. What fits no visit goes under `outside`, never guessed. `files` is the job folder's file
 * names; `now` (ms) ends an open last visit. No transcript id, run or worktree path is copied out.
 * Never throws: a job that is not a plain object, or one whose reading throws, gives the empty timeline.
 */
export function jobTimeline(job, files, pricing, now) {
  try {
    if (!isPlain(job)) return emptyTimeline();
    const text = (v) => (typeof v === 'string' ? v : null);
    const int = (v) => (Number.isSafeInteger(v) ? v : null);
    const history = (Array.isArray(job.history) ? job.history : []).filter((h) => isPlain(h) && typeof h.stage === 'string' && h.stage);
    const starts = history.map((h) => timeOf(h.at));
    const openEnd = Number.isFinite(now) ? now : Date.now();
    const visits = history.map((h, i) => {
      const end = i + 1 < history.length ? starts[i + 1] : TERMINAL.includes(h.stage) ? starts[i] : openEnd;
      return {
        stage: h.stage, at: text(h.at), ms: Number.isFinite(starts[i]) && Number.isFinite(end) ? Math.max(0, end - starts[i]) : null,
        note: text(h.note), agents: Object.hasOwn(STAGE_AGENTS, h.stage) ? [STAGE_AGENTS[h.stage]] : [],
        models: [], usage: null, files: [], verdicts: [], sloppyWork: [], approval: null,
      };
    });
    const outside = { usage: [], verdicts: [], sloppyWork: [], approval: null, files: [] };
    const place = (stage, at) => {
      const t = timeOf(at);
      if (!Number.isFinite(t)) return undefined;
      return visits.findLast((v, i) => v.stage === stage && starts[i] <= t);
    };

    const placedUsage = new Map();
    const unplacedUsage = new Map();
    const group = (map, key, r) => { if (!map.has(key)) map.set(key, []); map.get(key).push(r); };
    for (const r of Array.isArray(job.usage) ? job.usage : []) {
      if (!isPlain(r)) continue;
      const stage = typeof r.stage === 'string' && r.stage.startsWith('review-') ? 'review' : r.stage;
      const visit = place(stage, typeof r.recordedAt === 'string' ? r.recordedAt : r.at);
      if (visit) group(placedUsage, visit, r);
      else group(unplacedUsage, typeof r.stage === 'string' && r.stage ? r.stage : 'unknown', r);
    }
    const summary = (records) => {
      const { total, byModel } = summarizeUsage(records, pricing);
      return { models: Object.keys(byModel), usage: total };
    };
    for (const [visit, records] of placedUsage) Object.assign(visit, summary(records));
    outside.usage = [...unplacedUsage].map(([stage, records]) => ({ stage, ...summary(records) }));

    if (isPlain(job.verdicts)) {
      for (const [key, round] of Object.entries(job.verdicts)) {
        if (!isPlain(round)) continue;
        for (const [reviewer, v] of Object.entries(round)) {
          if (!isPlain(v) || typeof v.verdict !== 'string') continue;
          const item = { round: int(Number(key)), reviewer, verdict: v.verdict, summary: typeof v.summary === 'string' ? v.summary : '' };
          (place('review', v.at)?.verdicts ?? outside.verdicts).push(item);
        }
      }
    }
    for (const visit of visits) {
      if (visit.stage === 'review') visit.agents = [...new Set(visit.verdicts.map((v) => 'factory-reviewer-' + v.reviewer))];
    }

    for (const e of Array.isArray(job.sloppyWork) ? job.sloppyWork : []) {
      if (!isPlain(e) || typeof e.kind !== 'string') continue;
      (place(e.stage, e.at)?.sloppyWork ?? outside.sloppyWork).push({ kind: e.kind, round: int(e.round), detail: text(e.detail) });
    }

    const a = job.approval;
    if (isPlain(a)) {
      const approval = {
        decidedBy: text(a.decidedBy), recommendation: text(a.recommendation), reason: typeof a.reason === 'string' ? a.reason : '',
        escalations: Array.isArray(a.escalations) ? a.escalations.filter((x) => typeof x === 'string') : [],
      };
      const visit = place('approve', a.at);
      if (visit) visit.approval = approval;
      else outside.approval = approval;
    }

    for (const name of Array.isArray(files) ? files : []) {
      if (typeof name !== 'string') continue;
      const feedback = FEEDBACK_FILE.exec(name);
      const stage = FILE_STAGES.find(([pattern]) => pattern.test(name))?.[1];
      const visit = feedback
        ? visits.findLast((v) => v.note === `human feedback ${feedback[1]}`)
        : stage && visits.findLast((v) => v.stage === stage);
      (visit ? visit.files : outside.files).push(name);
    }

    return {
      id: text(job.id), title: text(job.title), stage: text(job.stage), mergedBy: text(job.mergedBy),
      round: int(job.round), gateFailures: int(job.gateFailures), filesChanged: int(job.filesChanged),
      unreadable: false, visits, outside,
    };
  } catch {
    return emptyTimeline();
  }
}

const SPLIT_TEXT = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/;

/**
 * The time in ms of a `stats --split` value: a date `YYYY-MM-DD` (UTC midnight) or a UTC time
 * `YYYY-MM-DDTHH:MM:SSZ`, with optional `.sss` milliseconds. Anything else, including a date that does
 * not exist (2026-02-30, which Date.parse would roll into March) or an offset, gives null. Never throws.
 */
export function splitTime(text) {
  try {
    if (typeof text !== 'string' || !SPLIT_TEXT.test(text)) return null;
    const full = text.length === 10 ? `${text}T00:00:00.000Z` : text.length === 20 ? `${text.slice(0, 19)}.000Z` : text;
    const ms = Date.parse(full);
    return Number.isFinite(ms) && new Date(ms).toISOString() === full ? ms : null;
  } catch {
    return null;
  }
}

const medianOf = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const meanOf = (values) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);

// The Summary of a set of per-job entries: medians and means over the jobs with transcript usage only.
function tokenSummary(rows) {
  const transcript = rows.filter((r) => r.usage === 'transcript');
  const totals = transcript.map((r) => r.inputTokens);
  const shares = transcript.map((r) => r.cacheReadShare).filter((s) => s !== null);
  return {
    jobs: transcript.length,
    noUsage: rows.filter((r) => r.usage === 'none').length,
    legacyOnly: rows.filter((r) => r.usage === 'legacy').length,
    inputTokens: { median: medianOf(totals), mean: meanOf(totals) },
    cacheReadShare: { jobs: shares.length, median: medianOf(shares), mean: meanOf(shares) },
  };
}

// A job's finish time: the `at` of its last plain TERMINAL history entry, or null when there is none or
// that entry's time does not parse. An earlier terminal entry is never used instead.
export function finishedAtOf(history) {
  const last = Array.isArray(history) ? history.findLast((h) => isPlain(h) && TERMINAL.includes(h.stage)) : undefined;
  return last && !Number.isNaN(timeOf(last.at)) ? last.at : null;
}

/**
 * Each job's total input tokens and cache-read share, and the median and mean of both over the set,
 * for `stats`. Total input = input + cacheRead + cacheWrite of the job's transcript records
 * (cacheWrite1h is part of cacheWrite, so it is not added again; output is not input). The share is
 * cacheRead over that total, null when the total is 0. Legacy records hold no split: a job with only
 * legacy records has null numbers and is counted in `legacyOnly`; one with both uses its transcript
 * records and is `partial` when the legacy records hold tokens. With a usable `split` (ms), jobs are
 * also summarised by finish time (the last merged, rejected or split history entry): `before` it,
 * `after` it (on or after), or `unfinished`. Never throws: anything unreadable gives the empty result.
 */
export function inputTokenStats(jobs, split) {
  const empty = { byJob: {}, all: tokenSummary([]), split: null };
  // 8.64e15 ms either side of 1970 is the range a Date can hold, so toISOString cannot throw.
  const usableSplit = typeof split === 'number' && Number.isFinite(split) && Math.abs(split) <= 8.64e15;
  try {
    if (!Array.isArray(jobs)) return empty;
    const byJob = {};
    const all = [];
    const sides = { before: [], after: [], unfinished: 0 };
    for (const job of jobs) {
      if (!isPlain(job)) continue;
      const records = Array.isArray(job.usage) ? job.usage.filter(isPlain) : [];
      const transcript = records.filter((r) => r.source === 'transcript');
      const legacyTokens = records.filter((r) => r.source !== 'transcript').reduce((sum, r) => sum + tokenCount(r.tokens), 0);
      const kind = transcript.length ? 'transcript' : records.length ? 'legacy' : 'none';
      let inputTokens = null;
      let cacheReadShare = null;
      if (kind === 'transcript') {
        const cacheRead = transcript.reduce((sum, r) => sum + tokenCount(r.cacheRead), 0);
        inputTokens = cacheRead + transcript.reduce((sum, r) => sum + tokenCount(r.input) + tokenCount(r.cacheWrite), 0);
        cacheReadShare = inputTokens > 0 ? cacheRead / inputTokens : null;
      }
      const finishedAt = finishedAtOf(job.history);
      const side = !usableSplit || finishedAt === null ? null : timeOf(finishedAt) < split ? 'before' : 'after';
      const row = { usage: kind, inputTokens, cacheReadShare, partial: kind === 'transcript' && legacyTokens > 0, legacyTokens, finishedAt, side };
      Object.assign(own(byJob, String(job.id), () => ({})), row);
      all.push(row);
      if (side) sides[side].push(row);
      else if (usableSplit) sides.unfinished++;
    }
    const at = usableSplit ? new Date(split).toISOString() : null;
    return { byJob, all: tokenSummary(all), split: at && { at, before: tokenSummary(sides.before), after: tokenSummary(sides.after), unfinished: sides.unfinished } };
  } catch {
    return empty;
  }
}

// ---------------------------------------------------------------- continuing a run, and passes

/** The stages whose earlier agent run NEXT: may name to continue: their author's context is what a revision needs. */
export const RESUME_STAGES = ['spec', 'build'];
/** Why resumeDecision gives a fresh agent, in the order its rules are applied. */
export const RESUME_FALLBACKS = ['off', 'stage', 'no-run', 'retry', 'base-moved', 'idle', 'size-unknown', 'too-large'];
/** The text NEXT: shows after `(fresh: ` for each fallback, or null when a fresh agent needs no explaining. */
export const RESUME_REASON_TEXT = Object.freeze({
  off: null,
  stage: null,
  'no-run': null,
  retry: 'the last run of this stage was in this visit, so this is a retry',
  'base-moved': 'the base branch moved since the last run',
  idle: 'the last run ended more than resume.maxIdleMinutes ago, so its cache has likely expired',
  'size-unknown': "the last run's context size was not recorded",
  'too-large': "the last run's context is larger than resume.maxContextTokens",
});

const isLimit = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/**
 * Whether the orchestrator should continue the agent run that did the previous round of `stage`, or delegate fresh.
 * Gives { resume: true, agent, session, contextTokens, idleMs } or { resume: false, reason } with a RESUME_FALLBACKS
 * reason; the rules are applied in that order and the first that matches decides. `opts` is { now, config }, config
 * defaulting to DEFAULT_CONFIG.resume. Never throws: a read that throws gives 'no-run'.
 */
export function resumeDecision(job, stage, opts) {
  const fresh = (reason) => ({ resume: false, reason });
  try {
    if (!isPlain(opts)) return fresh('off');
    const now = typeof opts.now === 'number' ? opts.now : timeOf(opts.now);
    const config = opts.config === undefined ? DEFAULT_CONFIG.resume : opts.config;
    if (!Number.isFinite(now) || !isPlain(config) || config.enabled !== true || !isLimit(config.maxIdleMinutes) || !isLimit(config.maxContextTokens)) return fresh('off');
    if (!RESUME_STAGES.includes(stage)) return fresh('stage');
    // The candidate: the newest transcript run of this stage, a tie going to the later record.
    let slice = null;
    let lastAt = NaN;
    for (const r of isPlain(job) && Array.isArray(job.usage) ? job.usage : []) {
      if (!isPlain(r) || r.source !== 'transcript' || r.stage !== stage || !isPlain(r.slice)) continue;
      const at = timeOf(r.slice.lastAt);
      if (!Number.isNaN(at) && (slice === null || at >= lastAt)) [slice, lastAt] = [r.slice, at];
    }
    const { agent, session } = slice ?? {};
    if (typeof agent !== 'string' || !TRANSCRIPT_ID.test(agent) || typeof session !== 'string' || !TRANSCRIPT_ID.test(session)) return fresh('no-run');
    // A gate failure does not bump job.round, so the start of the current visit is what tells a revision from a retry.
    const visits = Array.isArray(job.history) ? job.history.filter((h) => isPlain(h) && h.stage === stage) : [];
    const visitStart = visits.length ? timeOf(visits.at(-1).at) : NaN;
    if (Number.isNaN(visitStart) || lastAt >= visitStart || lastAt > now) return fresh('retry');
    const reopened = job.reopened;
    if (stage === 'build' && isPlain(reopened) && reopened.round === job.round && typeof reopened.rule === 'string' && reopened.rule.startsWith('base-')) return fresh('base-moved');
    const idleMs = now - lastAt;
    if (idleMs > config.maxIdleMinutes * 60000) return fresh('idle');
    const context = slice.lastContext;
    if (!isLimit(context)) return fresh('size-unknown');
    if (context > config.maxContextTokens) return fresh('too-large');
    return { resume: true, agent, session, contextTokens: context, idleMs };
  } catch {
    return fresh('no-run');
  }
}

const PASS_KINDS = ['first', 'fresh', 'continued'];

/**
 * Transcript records grouped into passes, one per `run` (one delegation of a stage), in the order of their first
 * record. Each pass is a usage bucket summed over its records, with the stage, run, agent, session and recordedAt of
 * its first record, and a kind: 'first' for the first pass of its stage, 'continued' when an earlier pass of the stage
 * has the same session and agent, 'fresh' otherwise. Never throws: a read that throws gives no passes.
 */
export function usagePasses(records, pricing) {
  try {
    if (!Array.isArray(records)) return [];
    const byRun = new Map();
    for (const r of records) {
      if (!isPlain(r) || r.source !== 'transcript' || typeof r.run !== 'string') continue;
      if (!byRun.has(r.run)) {
        const slice = isPlain(r.slice) ? r.slice : {};
        byRun.set(r.run, { stage: r.stage, kind: 'fresh', run: r.run, agent: slice.agent ?? null, session: slice.session ?? null, recordedAt: r.recordedAt ?? null, ...usageBucket() });
      }
      addToBucket(byRun.get(r.run), r, pricing);
    }
    const passes = [...byRun.values()];
    passes.forEach((p, i) => {
      const earlier = passes.slice(0, i).filter((e) => e.stage === p.stage);
      if (!earlier.length) p.kind = 'first';
      else if (p.agent !== null && earlier.some((e) => e.session === p.session && e.agent === p.agent)) p.kind = 'continued';
    });
    return passes;
  } catch {
    return [];
  }
}

// First, fresh and continued passes of each RESUME_STAGES stage, pooled across jobs. A pass is priced when it has a
// cost and no unpriced tokens; cost sums the priced passes and avgCost is their mean, both null when none is priced.
function passCost(jobs, pricing) {
  const out = Object.fromEntries(RESUME_STAGES.map((s) => [s, Object.fromEntries(PASS_KINDS.map((k) => [k, { passes: 0, cost: null, avgCost: null, unpricedPasses: 0 }]))]));
  for (const job of jobs) {
    for (const p of usagePasses(isPlain(job) ? job.usage : [], pricing)) {
      if (!RESUME_STAGES.includes(p.stage)) continue;
      const b = out[p.stage][p.kind];
      b.passes += 1;
      if (p.cost === null || Object.keys(p.unpriced).length) { b.unpricedPasses += 1; continue; }
      b.cost = (b.cost ?? 0) + p.cost;
      b.avgCost = b.cost / (b.passes - b.unpricedPasses);
    }
  }
  return out;
}

/** Lines added plus removed at the job's last gate, or null before its first gate. */
export function changedLines(job) {
  const s = job?.lastGate?.stats;
  return s && Number.isFinite(s.added) && Number.isFinite(s.removed) ? s.added + s.removed : null;
}

// ---------------------------------------------------------------- overspending: why a job cost more than it should

/**
 * When a job is overspent: its priced cost is more than `factor` times the median cost of the other merged jobs of its
 * type and size band, a band with fewer than `minGroup` of them falling back to the whole type. `bandEdges` are changed
 * lines, an edge belonging to the lower band. explainSpend takes each from its `opts` instead when given a usable one.
 */
export const OVERSPEND = Object.freeze({ factor: 1.5, minGroup: 5, bandEdges: Object.freeze([300, 800]) });
/** The kinds of cause explainSpend lists for an overspent job, in the order it lists them. */
export const OVERSPEND_CAUSES = Object.freeze(['stage', 'spec-rounds', 'rework-rounds', 'gate-failures', 'fresh-passes', 'sloppy-work', 'brief-size', 'input']);

export const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// [low, high] when `edges` is an array of exactly two finite numbers in ascending order, else null. Never throws.
function bandEdgesOf(edges) {
  try {
    if (!Array.isArray(edges) || edges.length !== 2) return null;
    const [low, high] = edges;
    return Number.isFinite(low) && Number.isFinite(high) && low < high ? [low, high] : null;
  } catch {
    return null;
  }
}

/**
 * The size band of a job that changed `lines` lines: 'small' up to edges[0], 'medium' up to edges[1], else 'large';
 * 'unsized' when `lines` is not a finite number. Edges other than two ascending finite numbers are OVERSPEND.bandEdges.
 * Never throws.
 */
export function sizeBand(lines, edges) {
  if (!Number.isFinite(lines)) return 'unsized';
  const [low, high] = bandEdgesOf(edges) ?? OVERSPEND.bandEdges;
  return lines <= low ? 'small' : lines <= high ? 'medium' : 'large';
}

// The rules explainSpend applies and the brief sizes it was given: each usable value of `opts`, else the default. An
// `opts` whose fields cannot be read gives every default.
function spendRules(opts) {
  const rules = { factor: OVERSPEND.factor, minGroup: OVERSPEND.minGroup, bandEdges: [...OVERSPEND.bandEdges] };
  try {
    if (!isPlain(opts)) return { rules, briefs: null };
    const { factor, minGroup, edges, briefBytes } = opts;
    return {
      rules: {
        factor: Number.isFinite(factor) && factor > 0 ? factor : rules.factor,
        minGroup: Number.isSafeInteger(minGroup) && minGroup >= 1 ? minGroup : rules.minGroup,
        bandEdges: bandEdgesOf(edges) ?? rules.bandEdges,
      },
      briefs: isPlain(briefBytes) ? briefBytes : null,
    };
  } catch {
    return { rules, briefs: null };
  }
}

// The size in bytes of job `id`'s brief, or null when `briefs` has no usable own entry for it. Never throws.
function briefSize(briefs, id) {
  try {
    const bytes = briefs !== null && Object.hasOwn(briefs, id) ? briefs[id] : null;
    return isLimit(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

// Everything explainSpend needs of one job, with each field of the job read once, here; later steps read only this.
// `why` is set when the job's usage cannot be judged, and then nothing past it is computed. Throws when a field cannot be read.
function spendSnapshot(job, id, pricing, rules, briefs) {
  const { type, stage, usage, history, round, specRound, gateFailures, baseRounds, verdicts, reopened, sloppyWork, lastGate } = job;
  const records = Array.isArray(usage) ? usage.filter(isPlain) : [];
  const snap = { id, type, stage, why: null };
  if (!records.length) return { ...snap, why: 'no-usage' };
  if (records.some((r) => r.source !== 'transcript')) return { ...snap, why: 'legacy' };
  const { total, byStage } = summarizeUsage(records, pricing);
  if (total.cost === null || Object.keys(total.unpriced).length) return { ...snap, why: 'unpriced' };

  const count = (n) => (isCount(n) ? n : 0);
  const visits = new Map();
  for (const h of Array.isArray(history) ? history.filter(isPlain) : []) visits.set(h.stage, (visits.get(h.stage) ?? 0) + 1);
  const reviewerFails = {};
  for (const roundVerdicts of isPlain(verdicts) ? Object.values(verdicts) : []) {
    if (!isPlain(roundVerdicts)) continue;
    for (const [name, v] of Object.entries(roundVerdicts)) if (isPlain(v) && v.verdict === 'fail') reviewerFails[name] = own(reviewerFails, name, () => 0) + 1;
  }
  const rule = isPlain(reopened) ? reopened.rule : null;
  const sloppy = sloppyTally({ sloppyWork });
  let cacheRead = 0;
  let inputTokens = 0;
  let maxContext = null;
  for (const r of records) {
    const read = tokenCount(r.cacheRead);
    cacheRead += read;
    inputTokens += tokenCount(r.input) + read + tokenCount(r.cacheWrite);
    const context = isPlain(r.slice) ? r.slice.lastContext : null;
    if (isLimit(context)) maxContext = Math.max(maxContext ?? 0, context);
  }
  const passes = usagePasses(records, pricing);
  const resumable = passes.filter((p) => RESUME_STAGES.includes(p.stage));
  return {
    ...snap,
    cost: total.cost,
    band: sizeBand(changedLines({ lastGate }), rules.bandEdges),
    stageCost: new Map(Object.entries(byStage).map(([name, b]) => [name, b.cost ?? 0])),
    visits,
    passes,
    specRound: count(specRound),
    rework: Math.max(0, count(round) - 1),
    gateFailures: count(gateFailures),
    baseRounds: count(baseRounds),
    reviewerFails,
    reopenedRule: typeof rule === 'string' ? rule : null,
    sloppy,
    sloppyTotal: sloppy.reduce((n, row) => n + row.count, 0),
    brief: briefSize(briefs, id),
    inputTokens,
    cacheReadShare: inputTokens > 0 ? cacheRead / inputTokens : null,
    maxContext,
    fresh: resumable.filter((p) => p.kind === 'fresh'),
    continued: resumable.filter((p) => p.kind === 'continued').length,
  };
}

const passKinds = (passes) => Object.fromEntries(PASS_KINDS.map((kind) => [kind, passes.filter((p) => p.kind === kind).length]));
const causeKey = (cause) => (cause.kind === 'stage' ? `stage:${cause.stage}` : cause.kind);

// The causes of overspent job `s`, each of its numbers beside the median of its group's `members`, in OVERSPEND_CAUSES
// order: stage causes first, the largest excess first and a tie by stage name.
function spendCauses(s, members) {
  const norm = (value) => medianOf(members.map(value));
  const causes = [...s.stageCost]
    .map(([stage, cost]) => {
      const median = norm((m) => m.stageCost.get(stage) ?? 0);
      const passes = passKinds(s.passes.filter((p) => p.stage === stage));
      return { kind: 'stage', stage, cost, norm: median, excess: cost - median, visits: s.visits.get(stage) ?? 0, passes };
    })
    .filter((c) => c.cost > c.norm)
    .sort((a, b) => b.excess - a.excess || byCodeUnit(a.stage, b.stage));
  const specNorm = norm((m) => m.specRound);
  if (s.specRound - specNorm >= 1) causes.push({ kind: 'spec-rounds', rounds: s.specRound, norm: specNorm, extra: s.specRound - specNorm });
  const reworkNorm = norm((m) => m.rework);
  if (s.rework - reworkNorm >= 1) {
    causes.push({ kind: 'rework-rounds', rounds: s.rework, norm: reworkNorm, extra: s.rework - reworkNorm, reviewerFails: s.reviewerFails, baseRounds: s.baseRounds, reopenedRule: s.reopenedRule });
  }
  const gateNorm = norm((m) => m.gateFailures);
  if (s.gateFailures - gateNorm >= 1) causes.push({ kind: 'gate-failures', failures: s.gateFailures, norm: gateNorm, extra: s.gateFailures - gateNorm });
  const freshNorm = norm((m) => m.fresh.length);
  if (s.fresh.length - freshNorm >= 1) {
    causes.push({ kind: 'fresh-passes', fresh: s.fresh.length, continued: s.continued, norm: freshNorm, freshCost: s.fresh.reduce((sum, p) => sum + (p.cost ?? 0), 0) });
  }
  const sloppyNorm = norm((m) => m.sloppyTotal);
  if (s.sloppyTotal - sloppyNorm >= 1) causes.push({ kind: 'sloppy-work', total: s.sloppyTotal, norm: sloppyNorm, byKind: s.sloppy });
  const briefNorm = medianOf(members.map((m) => m.brief).filter((b) => b !== null));
  if (s.brief !== null && briefNorm !== null && s.brief > briefNorm) causes.push({ kind: 'brief-size', bytes: s.brief, norm: briefNorm });
  const inputNorm = norm((m) => m.inputTokens);
  if (s.inputTokens > inputNorm) {
    const normShare = medianOf(members.map((m) => m.cacheReadShare).filter((share) => share !== null));
    causes.push({ kind: 'input', inputTokens: s.inputTokens, norm: inputNorm, cacheReadShare: s.cacheReadShare, normShare, maxContext: s.maxContext });
  }
  return causes;
}

// One job's verdict against the `pool` of merged jobs that can be judged.
function spendVerdict(s, pool, rules) {
  const v = { status: 'not-judged', why: s.why, finished: TERMINAL.includes(s.stage), triggers: [], cost: null, group: null, median: null, threshold: null, excess: null, causes: [] };
  if (s.why) return v;
  v.cost = s.cost;
  if (typeof s.type !== 'string' || !s.type) return { ...v, status: 'no-norm', why: 'no-type' };
  const sameType = pool.filter((m) => m !== s && m.type === s.type);
  const sameBand = sameType.filter((m) => m.band === s.band);
  const fallback = sameBand.length < rules.minGroup;
  const members = fallback ? sameType : sameBand;
  v.group = { type: s.type, band: s.band, fallback, jobs: members.length };
  if (members.length < rules.minGroup) return { ...v, status: 'no-norm', why: 'too-few' };
  v.median = medianOf(members.map((m) => m.cost));
  v.threshold = rules.factor * v.median;
  if (!(s.cost > v.threshold)) return { ...v, status: 'within' };
  return { ...v, status: 'overspent', triggers: ['norm'], excess: s.cost - v.median, causes: spendCauses(s, members) };
}

const emptySpendReport = (rules) => ({ rules, byJob: {}, judged: 0, notJudged: { 'no-usage': 0, legacy: 0, unpriced: 0 }, noNorm: { 'no-type': 0, 'too-few': 0 }, overspent: [], ranked: [] });

/**
 * Whether each job cost more than it should, and why. A job is judged when its usage is all transcript records, fully
 * priced; it then has a norm when it has a type and at least OVERSPEND.minGroup merged jobs like it (same type and size
 * band, else same type), and is overspent above OVERSPEND.factor times their median cost, with its causes. Returns
 * { rules, byJob, judged, notJudged, noNorm, overspent, ranked }: overspent lists the finished overspent jobs, and ranked
 * each of their causes with the number of those jobs and their whole excess (which does not add up across causes).
 * `opts` may override factor, minGroup and edges, and gives `briefBytes` by job id. Never throws: anything unreadable
 * gives the empty report, and one job that cannot be read is left out.
 */
export function explainSpend(jobs, pricing, opts) {
  const { rules, briefs } = spendRules(opts);
  try {
    const snaps = [];
    const seen = new Set();
    for (const job of Array.isArray(jobs) ? jobs : []) {
      if (!isPlain(job)) continue;
      try {
        const id = job.id;
        if (typeof id !== 'string' || !id || seen.has(id)) continue;
        seen.add(id);
        snaps.push(spendSnapshot(job, id, pricing, rules, briefs));
      } catch {
        // A job whose fields cannot be read is left out of every verdict and pool.
      }
    }
    const pool = snaps.filter((s) => !s.why && typeof s.type === 'string' && s.type && s.stage === 'merged');
    const report = emptySpendReport(rules);
    for (const s of snaps) {
      const v = own(report.byJob, s.id, () => spendVerdict(s, pool, rules));
      if (v.status === 'not-judged') report.notJudged[v.why] += 1;
      else if (v.status === 'no-norm') report.noNorm[v.why] += 1;
      else report.judged += 1;
      if (v.status === 'overspent' && v.finished) report.overspent.push({ id: s.id, cost: v.cost, median: v.median, excess: v.excess, group: { ...v.group }, causes: v.causes.map(causeKey) });
    }
    report.overspent.sort((a, b) => b.excess - a.excess || byCodeUnit(a.id, b.id));
    const ranked = new Map();
    for (const o of report.overspent) {
      for (const cause of o.causes) {
        if (!ranked.has(cause)) ranked.set(cause, { cause, jobs: 0, excessCost: 0 });
        const row = ranked.get(cause);
        row.jobs += 1;
        row.excessCost += o.excess;
      }
    }
    report.ranked = [...ranked.values()].sort((a, b) => b.jobs - a.jobs || b.excessCost - a.excessCost || byCodeUnit(a.cause, b.cause));
    return report;
  } catch {
    return emptySpendReport(rules);
  }
}

const perLine = (cost, lines) => (cost === null || !lines ? null : cost / lines);

/** Model ids under `pricing.models` whose entry cannot price a record, sorted; `['models']` when the table itself is not an object. */
function pricingErrors(pricing = {}) {
  const models = pricing?.models;
  if (models === undefined) return [];
  if (!isPlainObject(models)) return ['models'];
  return Object.keys(models).filter((id) => !validRates(models[id])).sort();
}

function usageStats(jobs, pricing) {
  const all = summarizeUsage(jobs.flatMap((j) => (Array.isArray(j.usage) ? j.usage : [])), pricing);
  const byJob = {};
  let cost = 0;
  let lines = 0;
  for (const j of jobs) {
    const total = summarizeUsage(j.usage, pricing).total;
    const changed = changedLines(j);
    Object.assign(own(byJob, String(j.id), () => ({})), total, { changedLines: changed, costPerChangedLine: perLine(total.cost, changed) });
    if (total.cost !== null && changed) { cost += total.cost; lines += changed; }
  }
  return {
    usage: { ...all, byJob },
    costPerChangedLine: lines ? cost / lines : null,
    pricing: { source: pricing?.source ?? null, asOf: pricing?.asOf ?? null },
    pricingErrors: pricingErrors(pricing),
  };
}

const SPEC_CHECK_RESULTS = ['clear', 'revise', 'ask'];

/**
 * The job.specCheckRounds record for one accepted spec check, `{ round, result, questions, gaps, reopened, at }`, or
 * null. A clear round counts 0 of each, whatever `grill` and `open` hold. Revise and ask count the questions and gaps
 * among parseGrill's items (`grill.items`) and the string ids of `open` (earlierGapAnswers' open, the earlier items
 * the file marks no). Pure; never throws, and a throw while reading gives null; takes its argument whole.
 * arg: { round, result, grill, open, at }
 */
export function specCheckRecord(arg) {
  try {
    if (!isPlain(arg)) return null;
    const { round, result, grill, open, at } = arg;
    if (!countable(round) || !SPEC_CHECK_RESULTS.includes(result) || typeof at !== 'string') return null;
    if (result === 'clear') return { round, result, questions: 0, gaps: 0, reopened: 0, at };
    const items = isPlain(grill) ? grill.items : undefined;
    const sections = Array.isArray(items) ? items.filter(isPlain).map((it) => it.section) : [];
    const count = (section) => sections.filter((s) => s === section).length;
    const reopened = Array.isArray(open) ? open.filter((id) => typeof id === 'string').length : 0;
    return { round, result, questions: count('question'), gaps: count('gap'), reopened, at };
  } catch {
    return null;
  }
}

const readableSpecCheck = (r) => isPlain(r) && countable(r.round) && SPEC_CHECK_RESULTS.includes(r.result)
  && [r.questions, r.gaps, r.reopened].every((n) => Number.isSafeInteger(n) && n >= 0);

/**
 * How many questions and gaps the spec checks raised, per spec round number, from every job's specCheckRounds:
 * `{ jobs, rounds, byRound: [{ round, rounds, found, newFound, meanFound, meanNewFound }] }`, rounds ascending.
 * `found` sums questions + gaps; `newFound` sums each record's found minus its reopened earlier items, never below 0.
 * Unreadable records are skipped; jobs counts the jobs with a readable one. Never throws: a throw gives no records.
 */
export function gapsPerSpecRound(jobs) {
  const none = () => ({ jobs: 0, rounds: 0, byRound: [] });
  try {
    if (!Array.isArray(jobs)) return none();
    const byRound = new Map();
    let withRecords = 0;
    let rounds = 0;
    for (const job of jobs) {
      if (!isPlain(job)) continue;
      const list = job.specCheckRounds;
      const records = Array.isArray(list) ? list.filter(readableSpecCheck) : [];
      if (records.length) withRecords += 1;
      for (const { round, questions, gaps, reopened } of records) {
        rounds += 1;
        const entry = byRound.get(round) ?? { round, rounds: 0, found: 0, newFound: 0 };
        entry.rounds += 1;
        entry.found += questions + gaps;
        entry.newFound += Math.max(0, questions + gaps - reopened);
        byRound.set(round, entry);
      }
    }
    const entries = [...byRound.values()].sort((a, b) => a.round - b.round);
    return { jobs: withRecords, rounds, byRound: entries.map((e) => ({ ...e, meanFound: e.found / e.rounds, meanNewFound: e.newFound / e.rounds })) };
  } catch {
    return none();
  }
}

/** Aggregate numbers across jobs: the raw material for a factory retro. `growth` is the rules growthStats applies. */
export function computeStats(jobs, pricing = {}, growth = DEFAULT_CONFIG.growth) {
  const stats = { jobs: jobs.length, byStage: {}, merged: 0, rejected: 0, autoMerged: 0, humanMerged: 0, reworkRounds: 0, gateFailures: 0, reviewerFails: {}, blockedReasons: {}, specEscalationsAvoided: 0, avgStageMs: {} };
  const sums = {};
  const counts = {};
  for (const j of jobs) {
    stats.byStage[j.stage] = (stats.byStage[j.stage] || 0) + 1;
    if (j.stage === 'merged') { stats.merged++; if (j.mergedBy === 'human') stats.humanMerged++; else stats.autoMerged++; }
    if (j.stage === 'rejected') stats.rejected++;
    stats.reworkRounds += Math.max(0, (j.round || 1) - 1);
    stats.gateFailures += j.gateFailures || 0;
    for (const round of Object.values(j.verdicts || {})) {
      for (const [name, v] of Object.entries(round)) if (v.verdict === 'fail') stats.reviewerFails[name] = (stats.reviewerFails[name] || 0) + 1;
    }
    for (const h of j.history || []) if (h.stage === 'needs-human' && h.note) stats.blockedReasons[h.note] = (stats.blockedReasons[h.note] || 0) + 1;
    stats.specEscalationsAvoided += autoAnswerCount(j);
    for (const [stage, ms] of Object.entries(stageDurations(j))) { sums[stage] = (sums[stage] || 0) + ms; counts[stage] = (counts[stage] || 0) + 1; }
  }
  for (const s of Object.keys(sums)) stats.avgStageMs[s] = Math.round(sums[s] / counts[s]);
  return { ...stats, ...usageStats(jobs, pricing), passCost: passCost(jobs, pricing), sloppyWork: sloppyRates(jobs), sloppyWorkByMonth: sloppyRatesByMonth(jobs), gapsPerSpecRound: gapsPerSpecRound(jobs), growth: growthStats(jobs, growth) };
}

/**
 * The sloppy-work rate of each stage in SLOPPY_WORK_KINDS, pooled across jobs: { byStage: { <stage>: { occurrences,
 * visits, rate } }, byKind }. Visits are a job's history entries in the stage; occurrences its sloppyWork entries of a
 * table kind charged to it. rate is 0 with no visits. Only kind and stage of an entry are read. Never throws.
 */
export function sloppyRates(jobs) {
  const stages = [...new Set(Object.values(SLOPPY_WORK_KINDS).map((row) => row.stage))];
  const empty = () => ({ byStage: Object.fromEntries(stages.map((s) => [s, { occurrences: 0, visits: 0, rate: 0 }])), byKind: {} });
  const list = (v) => (Array.isArray(v) ? v.filter(isPlain) : []);
  try {
    const { byStage, byKind } = empty();
    for (const job of list(jobs)) {
      for (const h of list(job.history)) if (stages.includes(h.stage)) byStage[h.stage].visits += 1;
      for (const e of list(job.sloppyWork)) {
        if (!Object.hasOwn(SLOPPY_WORK_KINDS, e.kind) || !stages.includes(e.stage)) continue;
        byStage[e.stage].occurrences += 1;
        byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
      }
    }
    for (const s of Object.values(byStage)) s.rate = s.visits > 0 ? s.occurrences / s.visits : 0;
    return { byStage, byKind };
  } catch {
    return empty();
  }
}

export const SLOPPY_MONTHS_MAX = 24;

// The UTC month 'YYYY-MM' of a createdAt job.mjs could have written (exactly its own toISOString()), else null. NaN is
// checked first: new Date(NaN).toISOString() throws.
function creationMonth(createdAt) {
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return null;
  if (new Date(Date.parse(createdAt)).toISOString() !== createdAt || !/^\d{4}-\d{2}-/.test(createdAt)) return null;
  return createdAt.slice(0, 7);
}

/**
 * sloppyRates for each UTC month of job creation (a cohort: the whole job counts in its creation month), as
 * { months: [{ month, jobs, byStage, byKind }], undated, dropped }. Months run oldest first without gaps, at most
 * SLOPPY_MONTHS_MAX of them, ending at the latest job's month. undated counts jobs whose createdAt gives no month,
 * dropped dated jobs older than the window; both still count in the pooled sloppyRates. Never throws: a throw while
 * reading a job gives no months at all.
 */
export function sloppyRatesByMonth(jobs) {
  const none = () => ({ months: [], undated: 0, dropped: 0 });
  try {
    if (!Array.isArray(jobs)) return none();
    // Each field is read once, here, so a getter's throw reaches this catch and sloppyRates sees only snapshots.
    const read = jobs.filter(isPlain).map((job) => ({ month: creationMonth(job.createdAt), snapshot: { history: job.history, sloppyWork: job.sloppyWork } }));
    const dated = read.filter((r) => r.month !== null);
    if (!dated.length) return { months: [], undated: read.length, dropped: 0 };
    const index = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
    const spell = (i) => `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`;
    const indices = dated.map((r) => index(r.month));
    const last = indices.reduce((a, b) => Math.max(a, b));
    const first = Math.max(indices.reduce((a, b) => Math.min(a, b)), last - SLOPPY_MONTHS_MAX + 1);
    const groups = new Map();
    for (let i = first; i <= last; i++) groups.set(spell(i), []);
    let dropped = 0;
    for (const r of dated) {
      if (groups.has(r.month)) groups.get(r.month).push(r.snapshot);
      else dropped += 1;
    }
    const months = [...groups].map(([month, group]) => ({ month, jobs: group.length, ...sloppyRates(group) }));
    return { months, undated: read.length - dated.length, dropped };
  } catch {
    return none();
  }
}

/** A job's sloppy work as [{ kind, stage, count }], one row per table kind it has, in SLOPPY_WORK_KINDS order. Never throws. */
export function sloppyTally(job) {
  try {
    if (!isPlain(job)) return [];
    // sloppyRates owns which entries count, so this tally always agrees with the job's share of the pooled rate.
    const { byKind } = sloppyRates([{ sloppyWork: job.sloppyWork }]);
    return Object.keys(SLOPPY_WORK_KINDS).filter((kind) => Object.hasOwn(byKind, kind))
      .map((kind) => ({ kind, stage: SLOPPY_WORK_KINDS[kind].stage, count: byKind[kind] }));
  } catch {
    return [];
  }
}

const mistakeCount = (job) => (isPlain(job) && Array.isArray(job.mistakes) ? job.mistakes.length : 0);

/**
 * What job.learn becomes when a job reaches the terminal `stage`: 'pending' when it made mistakes or handed on sloppy
 * work, or when it merged cleanly and sampled() picks it at `sampleRate`; otherwise 'none'.
 */
export function learnOnFinish(job, stage, sampleRate) {
  if (!isPlain(job)) return 'none';
  return mistakeCount(job) > 0 || sloppyTally(job).length > 0 || (stage === 'merged' && sampled(job.id, sampleRate)) ? 'pending' : 'none';
}

/** Why a finished job owes a retro, for its hand-off line: counts, table kinds and stages only. Never throws. */
export function retroReason(job) {
  try {
    const made = mistakeCount(job);
    const tally = sloppyTally(job);
    const mistakes = `it made ${made} mistake(s) along the way`;
    if (!tally.length) return made ? mistakes : 'it was picked for a routine retro';
    const total = tally.reduce((n, row) => n + row.count, 0);
    const list = tally.map((row) => `${row.kind} (${row.stage}) x${row.count}`).join(', ');
    return made
      ? `${mistakes}, and handed on ${total} piece(s) of sloppy work: ${list}`
      : `it handed on ${total} piece(s) of sloppy work along the way: ${list}`;
  } catch {
    return 'it was picked for a routine retro';
  }
}

// ---------------------------------------------------------------- code growth: lines against the spec's size estimate (#110)

const DIGITS_ONLY = /^[0-9]+$/;

/**
 * Usable growth rules: each value of `raw` when usable (overFactor a finite number above 1, minExcess a count), else
 * its default. Each value is read in its own try, so a throwing getter costs only that value. Never throws.
 */
export function growthRules(raw) {
  const { overFactor, minExcess } = DEFAULT_CONFIG.growth;
  const rules = { overFactor, minExcess };
  if (!isPlain(raw)) return rules;
  try {
    const v = raw.overFactor;
    if (typeof v === 'number' && Number.isFinite(v) && v > 1) rules.overFactor = v;
  } catch { /* the default stays */ }
  try {
    const v = raw.minExcess;
    if (isCount(v)) rules.minExcess = v;
  } catch { /* the default stays */ }
  return rules;
}

// A column-0 `- Added:` or `* removed :` item of the size estimate; the value is the rest of the line.
const SIZE_ITEM = /^[-*][ \t]+(added|removed)[ \t]*:/i;

/** `s` without spaces and tabs at either end (only those), by index so a long run costs one pass. */
export function trimSpaceTab(s) {
  let from = 0;
  let to = s.length;
  while (from < to && (s[from] === ' ' || s[from] === '\t')) from++;
  while (to > from && (s[to - 1] === ' ' || s[to - 1] === '\t')) to--;
  return s.slice(from, to);
}

/**
 * The spec's size estimate, from its first `## Size estimate` section outside a code fence: exactly one `Added:` and
 * one `Removed:` item, each a whole number in digits only. `{ estimate: { added, removed } | null, problem }`, where
 * problem names the first rule broken (null when read). Never throws.
 */
export function readSizeEstimate(spec) {
  const none = (problem) => ({ estimate: null, problem });
  if (typeof spec !== 'string') return none('not text');
  const section = sectionLines(fenced(spec), 'Size estimate');
  if (!section) return none('no ## Size estimate section');
  const values = { added: [], removed: [] };
  for (const { line, inFence } of section) {
    const m = inFence ? null : SIZE_ITEM.exec(line);
    if (m) values[m[1].toLowerCase()].push(trimSpaceTab(line.slice(m[0].length)));
  }
  const estimate = {};
  for (const [key, label] of [['added', 'Added'], ['removed', 'Removed']]) {
    const found = values[key];
    if (!found.length) return none(`no ${label}: item`);
    if (found.length > 1) return none(`more than one ${label}: item`);
    const n = Number(found[0]);
    if (!DIGITS_ONLY.test(found[0]) || !Number.isSafeInteger(n)) return none(`the ${label}: value is not a whole number of lines`);
    estimate[key] = n;
  }
  return { estimate, problem: null };
}

/**
 * The size of a tree from `git diff --numstat -z --no-renames <empty tree> <commit>`: `{ files, lines, binary }`, the
 * files matching the generated globs (cfg.slop.generated when a list of strings, else the default) left out. A text
 * file counts its added column as its lines; a binary one (`-` in both columns) counts as a file with no lines. Null
 * when the text is not a string or any record is malformed. Never throws: a throw anywhere gives null.
 */
export function repoSizeFrom(numstatZ, cfg = DEFAULT_CONFIG) {
  try {
    if (typeof numstatZ !== 'string') return null;
    const own = isPlain(cfg) && isPlain(cfg.slop) ? cfg.slop.generated : undefined;
    const generated = globMatcher(Array.isArray(own) && own.every((g) => typeof g === 'string') ? own : DEFAULT_CONFIG.slop.generated);
    const records = numstatZ.split('\0');
    if (records.at(-1) === '') records.pop();
    const size = { files: 0, lines: 0, binary: 0 };
    for (const record of records) {
      const a = record.indexOf('\t');
      const b = a < 0 ? -1 : record.indexOf('\t', a + 1);
      if (b < 0) return null;
      const [added, removed, path] = [record.slice(0, a), record.slice(a + 1, b), record.slice(b + 1)];
      const binary = added === '-' && removed === '-';
      if (!path || !(binary || (DIGITS_ONLY.test(added) && DIGITS_ONLY.test(removed)))) return null;
      if (generated(path)) continue;
      size.files += 1;
      if (binary) size.binary += 1;
      else size.lines += Number(added);
    }
    return size;
  } catch {
    return null;
  }
}

/**
 * One job's growth against its spec's size estimate: `{ estimate, actual, verdict, factor, excess }`. The actual is the
 * last gate's count (none on a conflict record); the verdict is 'no-actual', 'no-estimate', 'over' or 'within', in that
 * order. Over: at least rules.minExcess added lines past the estimate and more than rules.overFactor times it. Advisory:
 * nothing the factory decides reads it. Never throws: a throwing read gives the no-actual result with no estimate.
 */
export function growthOf(job, rules) {
  const result = (estimate, actual, verdict, factor = null, excess = null) => ({ estimate, actual, verdict, factor, excess });
  try {
    if (!isPlain(job)) return result(null, null, 'no-actual');
    const [e, gate] = [job.estimate, job.lastGate];
    let estimate = null;
    if (isPlain(e)) {
      const [added, removed] = [e.added, e.removed];
      if (isCount(added) && isCount(removed)) estimate = { added, removed };
    }
    let actual = null;
    const stats = isPlain(gate) && gate.conflict !== true ? gate.stats : undefined;
    if (isPlain(stats)) {
      const [added, removed] = [stats.added, stats.removed];
      if (isCount(added) && isCount(removed)) actual = { added, removed, net: added - removed };
    }
    if (!actual) return result(estimate, null, 'no-actual');
    if (!estimate) return result(null, actual, 'no-estimate');
    const { overFactor, minExcess } = growthRules(rules);
    const excess = actual.added - estimate.added;
    const factor = estimate.added > 0 ? actual.added / estimate.added : null;
    const over = excess >= minExcess && actual.added > overFactor * estimate.added;
    return result(estimate, actual, over ? 'over' : 'within', factor, excess);
  } catch {
    return result(null, null, 'no-actual');
  }
}

// ---------------------------------------------------------------- a size budget at approval (#510)

/** cfg.growth.budget when it is a whole number of 1 or more, else null (the budget is off). Never throws. */
export function sizeBudget(cfg) {
  try {
    const budget = isPlain(cfg) && isPlain(cfg.growth) ? cfg.growth.budget : null;
    return Number.isSafeInteger(budget) && budget >= 1 ? budget : null;
  } catch {
    return null;
  }
}

/**
 * The problems of cfg.growth.budget, for the config check: [] when it is absent, null or a whole number of 1 or more;
 * one string otherwise. Never throws.
 */
export function growthConfigProblems(cfg) {
  try {
    if (!isPlain(cfg) || !isPlain(cfg.growth) || cfg.growth.budget === undefined || cfg.growth.budget === null) return [];
    return sizeBudget(cfg) === null ? [`growth.budget must be null or a whole number of lines, 1 or more (it is ${JSON.stringify(cfg.growth.budget)}).`] : [];
  } catch {
    return ['growth.budget cannot be read.'];
  }
}

/**
 * Why growth.budget sends a job to a human at approval, or null (#510). `size` is repoSizeFrom's count of the tree at
 * the job's gated head. Null when the budget is off, when the job adds no net lines by its last gate's count (shrinking
 * is always welcome), or when the size is within the budget. A budget that is on with no usable size gives a reason,
 * so an unmeasured repository fails closed. Pure; never throws.
 */
export function sizeBudgetReason({ job, size } = {}, cfg = DEFAULT_CONFIG) {
  const budget = sizeBudget(cfg);
  if (budget === null) return null;
  try {
    const net = growthOf(job, null).actual?.net ?? null;
    if (net !== null && net <= 0) return null;
    const lines = isPlain(size) && isCount(size.lines) ? size.lines : null;
    if (lines === null) return `The repository's size at this job's head could not be measured, so growth.budget (${budget} lines) was not checked`;
    if (lines <= budget) return null;
    const adds = net === null ? 'its net lines could not be read' : `this job adds ${net} net`;
    return `The merge brings the repository to ${lines} lines, over growth.budget (${budget}); ${adds}. Approve it and raise growth.budget with the reason, or send it back for a smaller change`;
  } catch {
    return `growth.budget (${budget} lines) could not be checked`;
  }
}

/** One job's `growth:` line for `job.mjs status`, from growthOf; ` so far` until the job is merged. Never throws. */
export function growthStatus(job, rules) {
  const { estimate, actual, verdict, factor, excess } = growthOf(job, rules);
  const planned = estimate ? `+${estimate.added} -${estimate.removed}` : '';
  if (!actual) return estimate ? `growth: no gate count yet, estimate ${planned}` : 'growth: no gate count yet, no size estimate';
  let soFar = ' so far';
  try {
    if (isPlain(job) && job.stage === 'merged') soFar = '';
  } catch { /* an unreadable stage is not merged */ }
  const net = actual.net >= 0 ? `+${actual.net}` : String(actual.net);
  const counted = `growth: +${actual.added} -${actual.removed} (net ${net})${soFar}`;
  if (!estimate) return `${counted}, no size estimate`;
  const against = `${counted} against an estimate of ${planned}`;
  if (verdict === 'within') return `${against}: within`;
  return `${against}: over, ${factor === null ? '' : `${factor.toFixed(1)}x, `}${excess} lines past it`;
}

// A time job.mjs could have written: exactly its own toISOString().
const isOwnTime = (at) => creationMonth(at) !== null;

/** `{ at, lines, files }` of a usable job.repoSize, else null. */
function usableRepoSize(size) {
  if (!isPlain(size)) return null;
  const { commit, files, lines, binary, at } = size;
  return typeof commit === 'string' && isCount(files) && isCount(lines) && isCount(binary) && isOwnTime(at) ? { at, lines, files } : null;
}

/** When a job merged: the `at` of its last merged history entry, else its repoSize's `at`, each only when an ISO time; else null. */
function mergeTime({ history, repoSize }) {
  let entry = null;
  for (const h of Array.isArray(history) ? history : []) if (isPlain(h) && h.stage === 'merged') entry = h;
  if (entry && isOwnTime(entry.at)) return entry.at;
  return isPlain(repoSize) && isOwnTime(repoSize.at) ? repoSize.at : null;
}

/**
 * Code growth over the merged jobs: totals of their last gates' counts, netPerJob over the measured ones, the jobs over
 * their estimate (newest merge first), the repository's size at the first and last measured merge, and per UTC month of
 * merge (at most SLOPPY_MONTHS_MAX, no gaps) the jobs' net beside the repository's own growth since the nearest earlier
 * measured month. undated and dropped count merged jobs with no merge time, or older than the window; both still count
 * in every total. Never throws: a throw while reading a job gives the empty result.
 */
export function growthStats(jobs, rules) {
  const empty = () => ({ merged: 0, measured: 0, estimated: 0, added: 0, removed: 0, net: 0, netPerJob: null, over: [], repo: { first: null, last: null }, byMonth: [], undated: 0, dropped: 0 });
  try {
    if (!Array.isArray(jobs)) return empty();
    // Each field is read once, here, so a getter's throw reaches this catch and everything after works on snapshots.
    const snapshots = jobs.filter(isPlain).map((job) => ({ id: job.id, stage: job.stage, history: job.history, estimate: job.estimate, lastGate: job.lastGate, repoSize: job.repoSize }));
    const merged = snapshots.filter((s) => s.stage === 'merged')
      .map((s) => ({ id: s.id, growth: growthOf(s, rules), at: mergeTime(s), size: usableRepoSize(s.repoSize) }));
    const sum = (list) => {
      const measured = list.filter((m) => m.growth.actual);
      const net = measured.reduce((n, m) => n + m.growth.actual.net, 0);
      return { measured: measured.length, net, netPerJob: measured.length ? net / measured.length : null };
    };
    const total = sum(merged);
    const actuals = merged.filter((m) => m.growth.actual).map((m) => m.growth.actual);
    const newestFirst = (a, b) => (a.at === null) - (b.at === null) || (a.at === null || a.at === b.at ? 0 : a.at < b.at ? 1 : -1);
    const over = merged.filter((m) => m.growth.verdict === 'over').sort(newestFirst)
      .map(({ id, growth: { estimate, actual, factor, excess } }) => ({ id, estimate, actual, factor, excess }));
    const sizes = merged.filter((m) => m.size).map((m) => m.size).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const stats = {
      merged: merged.length,
      measured: total.measured,
      estimated: merged.filter((m) => m.growth.estimate).length,
      added: actuals.reduce((n, a) => n + a.added, 0),
      removed: actuals.reduce((n, a) => n + a.removed, 0),
      net: total.net,
      netPerJob: total.netPerJob,
      over,
      repo: { first: sizes[0] ?? null, last: sizes.at(-1) ?? null },
      byMonth: [],
      undated: merged.filter((m) => m.at === null).length,
      dropped: 0,
    };
    const dated = merged.filter((m) => m.at !== null);
    if (!dated.length) return stats;
    const index = (at) => Number(at.slice(0, 4)) * 12 + Number(at.slice(5, 7)) - 1;
    const spell = (i) => `${String(Math.floor(i / 12)).padStart(4, '0')}-${String((i % 12) + 1).padStart(2, '0')}`;
    const indices = dated.map((m) => index(m.at));
    const last = indices.reduce((a, b) => Math.max(a, b));
    const first = Math.max(indices.reduce((a, b) => Math.min(a, b)), last - SLOPPY_MONTHS_MAX + 1);
    const groups = new Map();
    for (let i = first; i <= last; i++) groups.set(spell(i), []);
    for (const m of dated) {
      const group = groups.get(m.at.slice(0, 7));
      if (group) group.push(m);
      else stats.dropped += 1;
    }
    stats.byMonth = [...groups].map(([month, group]) => {
      // The month's last measurement: the latest `at`, and of equal ones the later in input order.
      const latest = group.reduce((best, m) => (m.size && (!best || m.size.at >= best.at) ? m.size : best), null);
      return { month, merged: group.length, ...sum(group), repoLines: latest ? latest.lines : null, repoDelta: null, outsideNet: null };
    });
    // Each measured month against the nearest earlier measured one; outsideNet is the growth no merged job's net explains.
    let before = -1;
    stats.byMonth.forEach((entry, i) => {
      if (entry.repoLines === null) return;
      if (before >= 0) {
        entry.repoDelta = entry.repoLines - stats.byMonth[before].repoLines;
        entry.outsideNet = entry.repoDelta - stats.byMonth.slice(before + 1, i + 1).reduce((n, e) => n + e.net, 0);
      }
      before = i;
    });
    return stats;
  } catch {
    return empty();
  }
}


// ---------------------------------------------------------------- what fills an agent's context (#472)

/** How many keys one run's context record keeps, and how many the report shows per stage. */
export const CONTEXT_TOP = 12;
const CONTEXT_KEY = /^[A-Za-z0-9._/:()@+ -]{1,160}$/;

// A path with forward slashes, for matching.
const slashed = (p) => String(p).replaceAll('\\', '/');

// A shell command's kind: the first word after any leading `cd <dir> &&`, with git's subcommand, node's script file
// name or flag, and npm's script.
function shellKind(command) {
  let cmd = String(command).trim();
  for (let i = 0; i < 4; i++) {
    const m = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/.exec(cmd);
    if (!m) break;
    cmd = cmd.slice(m[0].length);
  }
  const words = cmd.split(/\s+/).filter(Boolean);
  const first = (words[0] ?? '').split('/').pop();
  if (!first) return 'shell';
  if (first === 'git' && words[1]) return `shell:git ${words[1]}`;
  if (first === 'npm' && words[1]) return `shell:npm ${words[1] === 'run' && words[2] ? `run ${words[2]}` : words[1]}`;
  if (first === 'node' && words[1]) return `shell:node ${words[1].startsWith('-') ? words[1] : slashed(words[1]).split('/').pop()}`;
  return `shell:${first}`;
}

/**
 * The kind of one tool call, for the context report: what it read or ran, never what came back.
 * Requires: name is the tool's name and input its input; roots the absolute folders of the checkout. Anything is read
 * safely.
 * Ensures: returns a short key. A file in a job folder is `job:<file name>` with round numbers as N (`job:gate-N.md`);
 * a file in a job's worktree or under a root is `repo:<path inside it>`; any other path is `outside`. A read of part
 * of a file adds ` (part)`. A shell command is `shell:<first word>` (`shell:git diff`, `shell:node job.mjs`,
 * `shell:npm test`); a grep or glob is `search`; any other tool `tool:<name>`. A key that is not of a safe shape
 * becomes `other`, so no text of a command or path beyond its kind reaches job state.
 */
export function contextKey(name, input, roots = []) {
  try {
    const args = isPlainObject(input) ? input : {};
    let key;
    if (name === 'Read' || name === 'NotebookRead') {
      const p = slashed(args.file_path ?? args.notebook_path ?? '');
      const job = /\/factory\/jobs\/[^/]+\/([^/]+)$/.exec(p);
      const tree = /\/\.factory\/worktrees\/[^/]+\/(.+)$/.exec(p);
      const root = (Array.isArray(roots) ? roots : []).map((r) => slashed(r).replace(/\/$/, '')).find((r) => r && p.toLowerCase().startsWith(`${r.toLowerCase()}/`));
      if (job) key = `job:${job[1].replace(/-\d+(?=[-.])/g, '-N')}`;
      else if (tree) key = `repo:${tree[1]}`;
      else if (root) key = `repo:${p.slice(root.length + 1)}`;
      else key = 'outside';
      if (args.offset !== undefined || args.limit !== undefined || args.pages !== undefined) key += ' (part)';
    } else if (name === 'Bash' || name === 'PowerShell') key = shellKind(args.command ?? '');
    else if (name === 'Grep' || name === 'Glob') key = 'search';
    else key = `tool:${String(name)}`;
    return CONTEXT_KEY.test(key) ? key : 'other';
  } catch {
    return 'other';
  }
}

// The size of one tool result as the model reads it: its text, and an image's encoded data.
function resultSize(content) {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  let n = 0;
  for (const b of content) {
    if (typeof b?.text === 'string') n += b.text.length;
    else if (typeof b?.source?.data === 'string') n += b.source.data.length;
  }
  return n;
}

/**
 * What filled the context of one slice of a transcript: the characters of each tool result, by the kind of call that
 * asked for it (contextKey). Only results of tool calls made in the slice's messages count.
 * Requires: lines the transcript's lines; ids the message ids of the slice (a Set or a list); roots as contextKey.
 * Ensures: returns `{ toolChars, calls, top }`: the characters of every counted result, how many calls, and the
 * CONTEXT_TOP largest kinds as `[{ key, chars, calls }]`, largest first, ties by key. Never throws.
 */
export function transcriptContext(lines, ids, roots = []) {
  const want = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : []);
  const uses = new Map();
  const totals = new Map();
  let toolChars = 0;
  let calls = 0;
  for (const line of Array.isArray(lines) ? lines : []) {
    if (typeof line !== 'string' || !line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    if (entry.type === 'assistant' && want.has(entry.message.id)) {
      for (const b of content) if (b?.type === 'tool_use' && typeof b.id === 'string') uses.set(b.id, contextKey(b.name, b.input, roots));
    } else if (entry.type === 'user') {
      for (const b of content) {
        if (b?.type !== 'tool_result' || !uses.has(b.tool_use_id)) continue;
        const key = uses.get(b.tool_use_id);
        uses.delete(b.tool_use_id);
        const chars = resultSize(b.content);
        const t = totals.get(key) ?? { key, chars: 0, calls: 0 };
        t.chars += chars;
        t.calls += 1;
        totals.set(key, t);
        toolChars += chars;
        calls += 1;
      }
    }
  }
  const top = [...totals.values()].sort((a, b) => b.chars - a.chars || (a.key < b.key ? -1 : 1)).slice(0, CONTEXT_TOP);
  return { toolChars, calls, top };
}

/**
 * The context report across jobs: for each stage, what its agents' tool calls read into context.
 * Requires: jobs as listJobs gives them; each usage record may carry `context` (transcriptContext's, on the first
 * record of a run).
 * Ensures: returns `{ runs, toolChars, byStage }`: the runs measured, their tool-result characters, and per stage
 * `{ runs, toolChars, top: [{ key, chars, calls, share }] }`, share of the stage's characters to three places, the
 * CONTEXT_TOP largest kinds. A record whose context is not of that shape is left out. Never throws.
 */
export function contextReport(jobs) {
  const byStage = {};
  let runs = 0;
  let toolChars = 0;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    for (const r of Array.isArray(job?.usage) ? job.usage : []) {
      const c = r?.context;
      if (!isPlainObject(c) || !Number.isSafeInteger(c.toolChars) || c.toolChars < 0 || !Array.isArray(c.top) || typeof r.stage !== 'string') continue;
      const s = Object.hasOwn(byStage, r.stage) ? byStage[r.stage] : (byStage[r.stage] = { runs: 0, toolChars: 0, keys: new Map() });
      s.runs += 1;
      s.toolChars += c.toolChars;
      runs += 1;
      toolChars += c.toolChars;
      for (const t of c.top) {
        if (!isPlainObject(t) || typeof t.key !== 'string' || !CONTEXT_KEY.test(t.key) || !Number.isSafeInteger(t.chars) || !Number.isSafeInteger(t.calls)) continue;
        const k = s.keys.get(t.key) ?? { key: t.key, chars: 0, calls: 0 };
        k.chars += t.chars;
        k.calls += t.calls;
        s.keys.set(t.key, k);
      }
    }
  }
  const out = {};
  for (const stage of Object.keys(byStage).sort()) {
    const s = byStage[stage];
    const top = [...s.keys.values()].sort((a, b) => b.chars - a.chars || (a.key < b.key ? -1 : 1)).slice(0, CONTEXT_TOP)
      .map((k) => ({ ...k, share: s.toolChars ? Math.round((1000 * k.chars) / s.toolChars) / 1000 : 0 }));
    out[stage] = { runs: s.runs, toolChars: s.toolChars, top };
  }
  return { runs, toolChars, byStage: out };
}
