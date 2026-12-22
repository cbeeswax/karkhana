// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { LINE_BREAKERS, SHA } from './base.mts';
import { DEFAULT_CONFIG } from './config.mts';
import { matchesAny } from './paths.mts';
import { countable, dig, isObject, isPlain, lookup, stringList } from './values.mts';
import { CRITERION_ITEM, INDENTED, INVISIBLE, LIST_ITEM, RUN_HEADING, SETEXT, fenced, isHeading, letters, normalise, sectionLines, spanRanges, specCriteria, specSections, tokens } from './markdown.mts';
import type { FencedLine, SpanRange, SpecSection, SpecSections } from './markdown.mts';
import { CITATION_LIMITS, documentCitations } from './citations.mts';
import type { DocumentCitation } from './citations.mts';
import { NEW_PROBE, TABLE_SEPARATOR, commentedLines, probeKey, sectionTable, tableCells } from './tables.mts';
import type { CommentableLine, TableRow, TableState } from './tables.mts';
import { parseGrill } from './grill-file.mts';

/** One problem a spec check finds: its rule and what to do about it. */
export interface Probe {
  rule: string;
  message: string;
}

/** What a spec check that reads anchors gives: the anchors that fired and the problems. */
export interface AnchorCheck {
  anchors: string[];
  problems: Probe[];
}

/** What a spec check that reads acceptance criteria gives: the criterion ids and the problems. */
export interface CriteriaCheck {
  criteria: string[];
  problems: Probe[];
}

/** What a spec check that gives only problems gives. */
export interface ProbeCheck {
  problems: Probe[];
}

/** Puts `text` before the first problem's message, so the first of them says why the rest apply. */
function leadWith(problems: Probe[], text: string): void {
  const first = problems[0];
  if (first) problems[0] = { ...first, message: `${text} ${first.message}` };
}

// ---------------------------------------------------------------- boundary probes (lesson L10)

/** An inline code span as codeSpans reads it: where its opening run starts, where its closing run ends, and the text between. */
export interface CodeSpan {
  start: number;
  end: number;
  body: string;
}

/** A line's inline code spans by CommonMark's rule: a closer is a backtick run of exactly the opener's length. */
export function codeSpans(line: string): CodeSpan[] {
  const spans: CodeSpan[] = [];
  const runs = /`+/g;
  for (let m = runs.exec(line); m; m = runs.exec(line)) {
    const closer = new RegExp(`(?<!\`)\`{${m[0].length}}(?!\`)`, 'g');
    closer.lastIndex = m.index + m[0].length;
    const c = closer.exec(line);
    if (!c) continue;
    const span = { start: m.index, end: c.index + c[0].length, body: line.slice(m.index + m[0].length, c.index) };
    spans.push(span);
    runs.lastIndex = span.end;
  }
  return spans;
}

/**
 * The bodies codeSpans gives for `line`, in the same order, in linear time: each backtick run looks up the next run
 * of its length through a forward-only pointer per length, where codeSpans scans the rest of the line per run.
 */
export function spanBodies(line: string): string[] {
  const runs = [...line.matchAll(/`+/g)].map((m) => ({ at: m.index, end: m.index + m[0].length }));
  const byLength = new Map<number, { list: number[]; next: number }>();
  runs.forEach((r, i) => {
    const length = r.end - r.at;
    let same = byLength.get(length);
    if (!same) byLength.set(length, same = { list: [], next: 0 });
    same.list.push(i);
  });
  const bodies: string[] = [];
  for (let i = 0; i < runs.length;) {
    const run = runs[i];
    const same = run && byLength.get(run.end - run.at);
    if (!run || !same) break; // every run has its length's entry
    while (same.next < same.list.length && (same.list[same.next] ?? i) <= i) same.next++;
    const closer = same.list[same.next];
    const closing = closer === undefined ? undefined : runs[closer];
    if (closer === undefined || !closing) { i++; continue; }
    bodies.push(line.slice(run.end, closing.at));
    i = closer + 1;
  }
  return bodies;
}

// ---------------------------------------------------------------- run claims (#243)

/** The first words of a command a gate could run. A code span that starts with one, after a run verb, is a run claim. */
export const RUNNER_WORDS = Object.freeze([
  'node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'python', 'python3', 'pytest', 'go', 'cargo', 'make', 'bash', 'sh',
  'dotnet', 'mvn', 'gradle', 'jest', 'vitest',
]);

/** What in a claim's own unit shows that the run happened: an exit code, test counts, n of m, or quoted output. */
export const RUN_EVIDENCE = Object.freeze([
  /\bexit(?:ed)?(?: with)?(?: code| status)?:? ?-?\d+\b/i,
  /\b\d+ (?:tests?|passed|passing|pass|failed|failing|fail|run|ran|ok)\b/i,
  /\b(?:tests?|pass|passed|fail|failed|ok)(?:[:=] ?| )\d+\b/i,
  /\b\d+(?: of |\/)\d+\b/,
  /\b(?:printed|prints|output|outputs|reported|reports|showed|shows)\b:? ?[`"“]/i,
]);

const RUN_VERBS = new Set(['ran', 'reran', 're-ran', 'executed']);
const OUTCOME_VERBS = new Set(['passes', 'passed', 'pass', 'fails', 'failed', 'fail', 'exited', 'gave', 'printed', 'prints', 'ran']);
const TEST_NOUNS = new Set(['test', 'tests', 'suite']);
// Negators and non-assertive words: either one before a verb in its sentence means the verb claims no run.
const UNASSERTED = new Set(['not', 'never', 'no', 'cannot', 'if', 'unless', 'whether', 'should', 'must', 'will', 'would', 'could', 'can', 'may', 'might', 'shall']);
const unasserts = (w: string): boolean => UNASSERTED.has(w) || w.endsWith("n't") || w.endsWith('n’t');
const RUN_LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

const collapse = (s: string): string => s.trim().split(/\s+/).join(' ');

/** The gate's checks as gateRuns reads them. */
interface GateRuns {
  cmds: Set<string>;
  names: Set<string>;
  firsts: Set<string>;
}

/** One run claim unbackedRunClaims finds: its 1-based line and whether it claims a command or tests ran. */
export interface RunClaim {
  line: number;
  kind: 'command' | 'tests';
}

/** One token of a line read for run claims: a code span's body or a kept word, with its sentence number. */
interface RunToken {
  word?: string;
  span?: string;
  sentence: number;
}

/** A claim's unit (a paragraph, list item or table row): its claims, its lines, and whether a fenced block follows it. */
interface RunUnit {
  claims: RunClaim[];
  lines: string[];
  fence: boolean;
}

/** What the gate's checks back: their collapsed commands, the string names and each command's first word. */
function gateRuns(checks: readonly unknown[]): GateRuns {
  const cmds = new Set<string>();
  const names = new Set<string>();
  const firsts = new Set<string>();
  for (const c of checks) {
    if (!isPlain(c) || typeof c.cmd !== 'string' || !/\S/.test(c.cmd)) continue;
    const cmd = collapse(c.cmd);
    cmds.add(cmd);
    // A split always has a first piece.
    firsts.add(cmd.split(' ')[0] ?? '');
    if (typeof c.name === 'string') names.add(c.name);
  }
  return { cmds, names, firsts };
}

/** A span body's row in the command table: null (no command), 'backed' (the gate ran it) or 'unbacked'. */
function commandRow(body: string, gate: GateRuns): 'backed' | 'unbacked' | null {
  const text = collapse(body);
  if (!text) return null;
  if (gate.cmds.has(text)) return 'backed';
  const w = text.split(' ');
  // A split always has a first piece; the third is read only when there are three.
  const head = w[0] ?? '';
  const viaRunner = ['npm', 'pnpm', 'yarn'].includes(head)
    && ((w.length === 2 && w[1] === 'test' && gate.names.has('test')) || (w.length === 3 && w[1] === 'run' && gate.names.has(w[2] ?? '')));
  if (viaRunner || (head === 'node' && w[1] === 'factory/bin/checks.mjs' && gate.cmds.size > 0)) return 'backed';
  return RUNNER_WORDS.includes(head) || gate.firsts.has(head) ? 'unbacked' : null;
}

/** A line's tokens, left to right: each span `{ span }` and each kept word `{ word }`, with its sentence number. */
function runTokens(line: string, spans: readonly SpanRange[]): RunToken[] {
  const tokens: RunToken[] = [];
  let sentence = 0;
  const words = (from: number, to: number): void => {
    for (const raw of line.slice(from, to).split(/\s+/)) {
      if (!raw) continue;
      const word = raw.toLowerCase().replace(/[^a-z0-9'’-]/g, '');
      if (word) tokens.push({ word, sentence });
      if ('.!?;'.includes(raw.charAt(raw.length - 1))) sentence++;
    }
  };
  let from = 0;
  for (const s of spans) {
    words(from, s.at);
    tokens.push({ span: s.body, sentence });
    from = s.end;
  }
  words(from, line.length);
  return tokens;
}

/** The unbacked claim a line makes before its unit's evidence is read: 'command', 'tests' or null. */
function lineClaim(line: string, spans: readonly SpanRange[], gate: GateRuns): RunClaim['kind'] | null {
  const tokens = runTokens(line, spans);
  const unasserted: boolean[] = []; // whether a negator or non-assertive word sits before each token in its sentence
  let seen = false;
  tokens.forEach((t, i) => {
    if (i && t.sentence !== tokens[i - 1]?.sentence) seen = false;
    unasserted.push(seen);
    if (t.word !== undefined && unasserts(t.word)) seen = true;
  });
  // '' for a span or past either end: no verb, noun or 'was' is empty.
  const word = (i: number): string => tokens[i]?.word ?? '';
  const wasWere = (i: number): boolean => word(i) === 'was' || word(i) === 'were';
  const runVerb = (j: number): boolean => RUN_VERBS.has(word(j)) || (word(j) === 'run' && wasWere(j - 1));
  const outcomeVerb = (k: number): boolean => OUTCOME_VERBS.has(word(k)) || (wasWere(k) && word(k + 1) === 'run');
  const claims = (at: number, verb: (v: number) => boolean, from: number, to: number): boolean => {
    for (let v = Math.max(from, 0); v <= Math.min(to, tokens.length - 1); v++) {
      if (tokens[v]?.sentence === tokens[at]?.sentence && verb(v) && !unasserted[v]) return true;
    }
    return false;
  };
  let commandSpan = false;
  for (const [i, t] of tokens.entries()) {
    if (t.span === undefined) continue;
    const row = commandRow(t.span, gate);
    if (!row) continue;
    commandSpan = true;
    if (row === 'unbacked' && (claims(i, runVerb, i - 4, i - 1) || claims(i, outcomeVerb, i + 1, i + 2))) return 'command';
  }
  if (commandSpan || gate.cmds.size > 0) return null;
  for (let k = 0; k < tokens.length; k++) {
    if (TEST_NOUNS.has(word(k)) && (claims(k, runVerb, k - 4, k - 1) || claims(k, outcomeVerb, k + 1, k + 1))) return 'tests';
  }
  return null;
}

/**
 * The lines of a build note (document 'build-note', every line) or a review ('review', its first `## What I checked`
 * section) that claim a test or command ran when nothing backs the claim: not the gate's checks (`checks`, the gate
 * record's checks array; [] when the gate ran none, null when it stopped before its checks and nothing can be compared),
 * and not the claim's own unit (a paragraph, list item or table row), through RUN_EVIDENCE or a fenced block of output
 * straight after it. Returns [{ line, kind }] in line order, `line` 1-based in the whole text and `kind` 'command' or
 * 'tests', at most one per line. Headings, `RESULT:` lines, fenced and HTML-commented lines are never claims. Linear in
 * the text; never throws.
 */
export function unbackedRunClaims(arg: unknown): RunClaim[] {
  try {
    if (!isPlain(arg) || (arg.document !== 'build-note' && arg.document !== 'review')) return [];
    const review = arg.document === 'review';
    const { text, checks } = arg;
    if (typeof text !== 'string' || !Array.isArray(checks)) return [];
    const gate = gateRuns(checks);
    const all = fenced(text, !review);
    const read = review ? sectionLines(all, 'What I checked') : all;
    const top = read?.[0];
    if (!read || !top) return [];
    const first = all.indexOf(top) + 1;
    const units: RunUnit[] = [];
    let current: RunUnit | null = null; // the unit the next plain line continues
    let attach: RunUnit | null = null; // the unit a fence opening now would belong to
    let comment = false;
    const start = (): RunUnit => {
      const unit: RunUnit = { claims: [], lines: [], fence: false };
      current = attach = unit;
      units.push(unit);
      return unit;
    };
    read.forEach(({ line, inFence, opens }, i) => {
      if (inFence) {
        if (opens && attach) attach.fence = true;
        if (opens) current = attach = null;
        return;
      }
      const spans = spanRanges(line);
      let commented = comment;
      const markers = /<!--|-->/g;
      let s = 0;
      for (let m = markers.exec(line); m; m = markers.exec(line)) {
        let span = spans[s];
        while (span && span.end <= m.index) span = spans[++s];
        if (span && span.at <= m.index) { markers.lastIndex = span.end; continue; }
        comment = m[0] === '<!--';
        commented ||= comment;
      }
      if (commented || RUN_HEADING.test(line) || line.startsWith('RESULT:')) { current = attach = null; return; }
      if (/^\s*$/.test(line)) { current = null; return; }
      const row = /^[ \t]*\|/.test(line);
      const unit = row || RUN_LIST_ITEM.test(line) || !current ? start() : current;
      unit.lines.push(line);
      const kind = lineClaim(line, spans, gate);
      if (kind) unit.claims.push({ line: first + i, kind });
      if (row) current = null;
    });
    const backed = (u: RunUnit): boolean => u.fence || RUN_EVIDENCE.some((re) => re.test(u.lines.join('\n')));
    return units.flatMap((u) => (u.claims.length && !backed(u) ? u.claims : []));
  } catch {
    return [];
  }
}

// A cited path as written, then without a leading a/ or b/ diff prefix.
const pathCandidates = (path: string): string[] => (path.startsWith('a/') || path.startsWith('b/') ? [path, path.slice(2)] : [path]);
const stringSet = (value: unknown): Set<string> | null => (Array.isArray(value) ? new Set(value.filter((s): s is string => typeof s === 'string')) : null);

/** How decideReworkScope judges a rework: 'untouched' is the only sloppy one. */
export type ReworkRule = 'first-review' | 'none-failed' | 'unreadable' | 'unchanged' | 'not-ancestor' | 'touched' | 'no-citations' | 'untouched';

/** One failed reviewer's own mark in decideReworkScope. */
export type ReworkMark = 'unreadable' | 'touched' | 'untouched' | 'no-citations';

/** What decideReworkScope gives. */
export interface ReworkScope {
  rule: ReworkRule;
  failed: string[];
  cited: number;
  byReviewer: Record<string, ReworkMark>;
}

/**
 * Did the rework since the last failed review touch any file that review's failed findings cited? `input` is
 * { previous (job.verdicts[R - 1]), head (the gated commit), texts ({ <reviewer>: review file text }), files (the tree
 * at the failed commit), changed (the paths the branch's own first-parent, non-merge commits changed since then, both
 * rename sides), ancestor (whether the failed commit is an ancestor of head) }. Returns { rule, failed, cited, byReviewer }:
 * rule is 'first-review', 'none-failed', 'unreadable', 'unchanged', 'not-ancestor', 'touched', 'no-citations' or
 * 'untouched' (the only sloppy one); failed the reviewers whose verdict was 'fail', in verdict order; cited the distinct
 * cited paths kept (those the tree or `changed` holds); byReviewer each failed reviewer's own mark. Pure; never throws.
 */
export function decideReworkScope(input: unknown): ReworkScope {
  const quiet = (rule: ReworkRule, failed: string[] = []): ReworkScope => ({ rule, failed, cited: 0, byReviewer: {} });
  try {
    if (!isPlain(input)) return quiet('first-review');
    const previous = input.previous;
    if (!isPlain(previous)) return quiet('first-review');
    const { head, files, changed, ancestor } = input;
    const verdict = (name: string): Record<string, unknown> | null => {
      const v = previous[name];
      return isPlain(v) ? v : null;
    };
    const failed = Object.keys(previous).filter((name) => verdict(name)?.verdict === 'fail');
    if (!failed.length) return quiet('none-failed');
    // failed is not empty, and each of its names holds a plain verdict.
    const commit = verdict(failed[0] ?? '')?.commit;
    const readable = typeof commit === 'string' && SHA.test(commit) && failed.every((name) => verdict(name)?.commit === commit)
      && typeof head === 'string' && SHA.test(head) && Array.isArray(files) && Array.isArray(changed) && typeof ancestor === 'boolean';
    if (!readable) return quiet('unreadable', failed);
    if (commit === head) return quiet('unchanged', failed);
    if (!ancestor) return quiet('not-ancestor', failed);
    // Both are arrays here, so neither set is null.
    const tree = stringSet(files) ?? new Set<string>();
    const touched = stringSet(changed) ?? new Set<string>();
    const texts = isPlain(input.texts) ? input.texts : {};
    const kept = new Set<string>();
    const mark = (name: string): ReworkMark => {
      const text = Object.hasOwn(texts, name) ? texts[name] : undefined;
      if (typeof text !== 'string') return 'unreadable';
      const own: string[] = [];
      for (const c of documentCitations({ document: 'review', text })) {
        const path = pathCandidates(c.path).find((p) => tree.has(p) || touched.has(p));
        if (path !== undefined) own.push(path);
      }
      for (const path of own) kept.add(path);
      if (own.some((p) => touched.has(p))) return 'touched';
      return own.length ? 'untouched' : 'no-citations';
    };
    const marks = failed.map((name): [string, ReworkMark] => [name, mark(name)]);
    const all = marks.map(([, m]) => m);
    const rule = all.includes('touched') ? 'touched'
      : all.includes('unreadable') ? 'unreadable'
        : all.every((m) => m === 'no-citations') ? 'no-citations' : 'untouched';
    return { rule, failed, cited: kept.size, byReviewer: Object.fromEntries(marks) };
  } catch {
    return quiet('unreadable');
  }
}

/** A text's line count: 0 when empty, else its LF count plus one, less one when it ends in LF. */
function lineCount(text: string): number {
  if (text === '') return 0;
  let count = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) count++;
  return text.endsWith('\n') ? count - 1 : count;
}

/**
 * The files whose text at the gated commit judges a document's citations (`files`, the commit's tree): for a review,
 * each cited path with a line, as the tree holds it; for a build note, each file a test name is quoted after. Distinct,
 * in first-citation order, at most CITATION_LIMITS.blobs. Never throws; [] on odd arguments or when `files` is not an array.
 */
export function citationBlobPaths(arg: unknown): string[] {
  try {
    if (!isPlain(arg)) return [];
    const files = stringSet(arg.files);
    if (!files) return [];
    const review = arg.document === 'review';
    const paths = new Set<string>();
    for (const c of documentCitations(arg)) {
      if (paths.size === CITATION_LIMITS.blobs) break;
      const path = review
        ? c.claim === 'path' && c.from !== undefined && pathCandidates(c.path).find((p) => files.has(p))
        : c.claim === 'test' && files.has(c.path) && c.path;
      if (path) paths.add(path);
    }
    return [...paths];
  } catch {
    return [];
  }
}

/** Why the facts contradict a citation. */
export type CitationRule = 'path-missing' | 'line-out-of-range' | 'change-not-in-diff' | 'test-not-in-file';

/** One citation the facts contradict: its 1-based line and the rule. */
export interface ContradictedCitation {
  line: number;
  rule: CitationRule;
}

/** A file's text in `blobs`, with what has been worked out from it so far. */
interface CitedBlob {
  text: string;
  names: Map<string, boolean>;
  count?: number;
  bare?: string;
}

/**
 * The citations of documentCitations that the facts contradict, as [{ line, rule }] in its order, repeats kept.
 * A review: `files` (the gated commit's tree; when not an array nothing is judged) and `changed` (the branch diff's
 * paths, both rename sides) give 'path-missing' for a path neither holds, and a cited line or range not inside the
 * file's text in `blobs` gives 'line-out-of-range'. A build note: a `## What changed` path the `changed` array lacks
 * gives 'change-not-in-diff', and a quoted name the file's text in `blobs` lacks, as written or with backslashes
 * removed, 'test-not-in-file'. A path whose text `blobs` lacks is not judged. Pure; never throws.
 */
export function contradictedCitations(arg: unknown): ContradictedCitation[] {
  try {
    const citations = documentCitations(arg);
    // documentCitations gives none for anything but a plain object.
    if (!citations.length || !isPlain(arg)) return [];
    const review = arg.document === 'review';
    const files = review ? stringSet(arg.files) : null;
    if (review && !files) return [];
    const changed = stringSet(arg.changed) ?? (review ? new Set<string>() : null);
    const blobs = isPlain(arg.blobs) ? arg.blobs : null;
    const known = new Map<string, CitedBlob | null>();
    const blob = (path: string): CitedBlob | null => {
      let b = known.get(path);
      if (b === undefined) {
        const text = blobs && Object.hasOwn(blobs, path) ? blobs[path] : undefined;
        known.set(path, b = typeof text === 'string' ? { text, names: new Map() } : null);
      }
      return b;
    };
    const pathRule = (c: DocumentCitation, paths: string[], tree: Set<string>, diff: Set<string>): CitationRule | null => {
      const held = paths.find((p) => tree.has(p));
      if (held === undefined) return paths.some((p) => diff.has(p)) ? null : 'path-missing';
      // Only a path citation carries a line; citationPath gives `to` whenever it gives `from`.
      if (c.claim !== 'path' || c.from === undefined) return null;
      const b = blob(held);
      if (!b) return null;
      b.count ??= lineCount(b.text);
      const to = c.to ?? c.from;
      return c.from < 1 || c.from > to || to > b.count ? 'line-out-of-range' : null;
    };
    const testRule = (c: Extract<DocumentCitation, { claim: 'test' }>): CitationRule | null => {
      const b = blob(c.path);
      if (!b) return null;
      if (!b.names.has(c.test)) {
        b.bare ??= b.text.replaceAll('\\', '');
        b.names.set(c.test, b.text.includes(c.test) || b.bare.includes(c.test));
      }
      return b.names.get(c.test) ? null : 'test-not-in-file';
    };
    const rule = (c: DocumentCitation): CitationRule | null => {
      const paths = pathCandidates(c.path);
      // A review always has both sets here.
      if (review && files) return pathRule(c, paths, files, changed ?? new Set());
      if (c.claim === 'test') return testRule(c);
      return changed && !paths.some((p) => changed.has(p)) ? 'change-not-in-diff' : null;
    };
    return citations.flatMap((c) => {
      const r = rule(c);
      return r ? [{ line: c.line, rule: r }] : [];
    });
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- the round 2+ spec check's scope (#254)

/** The lines of `lines` left once each line of `other` has matched one equal line, earliest occurrences first. */
function unmatchedLines(lines: readonly string[], other: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const l of other) left.set(l, (left.get(l) ?? 0) + 1);
  return lines.filter((l) => {
    const n = left.get(l) ?? 0;
    if (n) left.set(l, n - 1);
    return !n;
  });
}

const pushAll = (list: string[], more: readonly string[]): void => { for (const x of more) list.push(x); };
const sameLines = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);

/** One section specSectionDiff lists: its key, whether it was added, changed or removed, and how many lines each way. */
export interface SectionChange {
  key: string;
  status: 'added' | 'changed' | 'removed';
  added: number;
  removed: number;
}

/** What specSectionDiff gives. */
export interface SectionDiff {
  changed: SectionChange[];
  fraction: { unmatched: number; larger: number } | null;
  changedLines: string[];
  sections: number;
  problems: string[];
}

/**
 * Which `##`/`###` sections of a spec differ between two texts, and what share of its lines changed:
 * `{ changed, fraction, changedLines, sections, problems }`. Lines are matched as multisets, so the work is linear.
 * `changed` lists `{ key, status, added, removed }` in the current text's order, then the removed sections;
 * `changedLines` holds the lines those entries count, from which touchedSections takes identifiers.
 * `problems` names rules: unreadable, unclosed-fence, duplicate-heading, empty-spec or error. Pure; never throws.
 */
export function specSectionDiff(previous: unknown, current: unknown): SectionDiff {
  const none = (problems: string[]): SectionDiff => ({ changed: [], fraction: null, changedLines: [], sections: 0, problems });
  try {
    const parsed = [previous, current].map((text) => (typeof text === 'string' ? specSections(text) : null));
    const problems = [...new Set(parsed.flatMap((p) => (p ? p.problems : ['unreadable'])))];
    const [before, after] = parsed;
    // An unreadable text is a problem, so both are read past this point.
    if (problems.length || !before || !after) return none(problems);
    const old = new Map(before.sections.map((s) => [s.key, s]));
    const kept = new Set(after.sections.map((s) => s.key));
    const changed: SectionChange[] = [];
    const changedLines: string[] = [];
    const whole = (s: SpecSection): string[] => (s.heading === null ? s.body : [s.heading, ...s.body]);
    for (const s of after.sections) {
      const was = old.get(s.key);
      if (!was) {
        const lines = whole(s);
        changed.push({ key: s.key, status: 'added', added: lines.length, removed: 0 });
        pushAll(changedLines, lines);
      } else if (!sameLines(was.body, s.body)) {
        const added = unmatchedLines(s.body, was.body);
        const removed = unmatchedLines(was.body, s.body);
        changed.push({ key: s.key, status: 'changed', added: added.length, removed: removed.length });
        pushAll(changedLines, added);
        pushAll(changedLines, removed);
      }
    }
    for (const s of before.sections.filter((s) => !kept.has(s.key))) {
      const lines = whole(s);
      changed.push({ key: s.key, status: 'removed', added: 0, removed: lines.length });
      pushAll(changedLines, lines);
    }
    const larger = Math.max(before.lines.length, after.lines.length);
    const shared = after.lines.length - unmatchedLines(after.lines, before.lines).length;
    return { changed, fraction: { unmatched: larger - shared, larger }, changedLines, sections: after.sections.length, problems: [] };
  } catch {
    return none(['error']);
  }
}

// An id such as AC2, S1, Q1.2 or AC9a, standing alone; and the word tokens identifiers and sections are compared in.
const ID_SHAPE = /(?<![\p{L}\p{N}_])[A-Z]{1,3}\d+(?:\.\d+)*[a-z]?(?![\p{L}\p{N}_])/gu;
const WORD_TOKEN = /[\p{L}\p{N}_]+/gu;
const ID_TOKENS = 8;
export const tokensOf = (text: string): string[] => text.toLowerCase().match(WORD_TOKEN) ?? [];

/** One section touchedSections finds: its key and the identifiers that touch it. */
export interface TouchedSection {
  key: string;
  by: string[];
}

/** What touchedSections gives. */
export interface TouchedSections {
  touched: TouchedSection[];
  problems: string[];
}

const allStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((l) => typeof l === 'string');

/**
 * The sections of `current` that specSectionDiff did not list as changed but that name an identifier from its
 * `changedLines` (an inline code span's body, or an id such as AC2): `{ touched, problems }`, touched being
 * `{ key, by }` in the spec's order, `by` in the order the identifiers were found. An identifier matches a run of
 * whole word tokens, ignoring case, so `ac2` never matches inside `ac20`. Pure; never throws.
 */
export function touchedSections(diff: unknown, current: unknown): TouchedSections {
  const none = (problems: string[]): TouchedSections => ({ touched: [], problems });
  try {
    if (!isPlain(diff)) return none(['error']);
    const { changed, changedLines } = diff;
    if (!Array.isArray(changed) || !allStrings(changedLines)) return none(['error']);
    if (typeof current !== 'string') return none(['unreadable']);
    const { sections, problems } = specSections(current);
    if (problems.length) return none(problems);
    const ids = new Map<string, number>();
    const add = (text: string): void => {
      const id = tokensOf(text).slice(0, ID_TOKENS).join(' ');
      if (id && !ids.has(id)) ids.set(id, ids.size);
    };
    for (const line of changedLines) {
      for (const body of spanBodies(line)) add(body);
      for (const m of line.matchAll(ID_SHAPE)) add(m[0]);
    }
    const skip = new Set(changed.filter(isPlain).map((c) => c.key));
    const touched: TouchedSection[] = [];
    for (const s of ids.size ? sections : []) {
      if (skip.has(s.key)) continue;
      const tokens = (s.heading === null ? s.body : [s.heading, ...s.body]).flatMap(tokensOf);
      const by = new Set<string>();
      for (const [i, token] of tokens.entries()) {
        let window = token;
        for (let w = 1; ; w++) {
          if (ids.has(window)) by.add(window);
          if (w === ID_TOKENS || i + w === tokens.length) break;
          window = `${window} ${tokens[i + w]}`;
        }
      }
      if (by.size) touched.push({ key: s.key, by: [...by].sort((a, b) => (ids.get(a) ?? 0) - (ids.get(b) ?? 0)) });
    }
    return { touched, problems: [] };
  } catch {
    return none(['error']);
  }
}

const anchorList = (cfg: unknown): string[] => stringList(dig(cfg, 'probes', 'anchors'));
const traceAnchorList = (cfg: unknown): string[] => stringList(dig(cfg, 'probes', 'traceAnchors'));
const testAnchorList = (cfg: unknown): string[] => stringList(dig(cfg, 'probes', 'testAnchors'));
const docAnchorList = (cfg: unknown): string[] => stringList(dig(cfg, 'probes', 'docAnchors'));
const isIdent = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_$]/.test(c);

/** `[position, anchor]` for each anchor `text` names as a whole name: no identifier character runs into it. */
function anchorHits(text: string, anchors: readonly string[], offset = 0): [number, string][] {
  const at = (a: string): number => {
    for (let i = text.indexOf(a); i >= 0; i = text.indexOf(a, i + 1)) {
      if (!(isIdent(a[0]) && isIdent(text[i - 1])) && !(isIdent(a.at(-1)) && isIdent(text[i + a.length]))) return i;
    }
    return -1;
  };
  return anchors.map((a): [number, string] => [at(a), a]).filter(([i]) => i >= 0).map(([i, a]): [number, string] => [i + offset, a]);
}

const addHits = (found: Set<string>, hits: [number, string][]): void => hits.sort((x, y) => x[0] - y[0]).forEach(([, a]) => found.add(a));

function specAnchors(spec: unknown, anchors: readonly string[]): string[] {
  const found = new Set<string>();
  const lines = fenced(String(spec ?? '').replace(INVISIBLE, ''));
  // A lower-case word (`routing`) counts only as code, so prose about routing does not fire.
  const lower = anchors.filter((a) => /^[a-z]+$/.test(a));
  let exempt = false;
  for (const l of lines) {
    if (!l.inFence && /^#{1,2} /.test(l.line)) exempt = !lines.unclosed && /^## self-check\s*$/i.test(l.line);
    if (exempt) continue;
    const hits = anchorHits(l.line, l.inFence ? anchors : anchors.filter((a) => !lower.includes(a)));
    if (!l.inFence) for (const s of codeSpans(l.line)) hits.push(...anchorHits(s.body, lower, s.start));
    addHits(found, hits);
  }
  return [...found];
}

const DIFF_PATH = /^(?:diff --git a\/(.*) b\/(.*)|--- a\/(.*)|\+\+\+ b\/(.*)|rename (?:from|to) (.*))$/;

/** One file of a diff as diffAnchors reads it: the paths its header names, whether one is quoted, and its hunk lines. */
interface DiffPiece {
  paths: string[];
  quoted: boolean;
  hunk: string[] | null;
}

function diffAnchors(diff: unknown, anchors: readonly string[], text: readonly string[], testPaths: readonly string[]): string[] {
  // The head of a context line that declares a JavaScript function or constant, up to its `(`, `<`, `:` or `=`.
  const DECL = /^ \s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function(?:\s*\*\s*|\s+)[A-Za-z_$][\w$]*\s*[(<]|^ \s*(?:export\s+)?const\s+[A-Za-z_$][\w$]*\s*[:=]/;
  const found = new Set<string>();
  const files: DiffPiece[] = [];
  let file: DiffPiece | null = null;
  for (const line of normalise(diff).replace(INVISIBLE, '').split('\n')) {
    if (line.startsWith('diff --git ') || !file) files.push(file = { paths: [], quoted: false, hunk: null });
    if (!file.hunk && line.startsWith('@@')) file.hunk = [];
    if (file.hunk) file.hunk.push(line);
    else if (/^(?:diff --git|---|\+\+\+|rename from|rename to) .*"/.test(line)) file.quoted = true;
    else file.paths.push(...(line.match(DIFF_PATH)?.slice(1).filter((p): p is string => Boolean(p)) || []));
  }
  for (const f of files) {
    for (const p of f.paths) for (const a of anchors) { const n = a.replace(/^path:/, ''); if (n.includes('.') && (p === n || p.endsWith(`/${n}`))) found.add(a); }
    const prose = f.paths.length && !f.quoted && f.paths.every((p) => /\.md$/i.test(p) || matchesAny(p, testPaths));
    if (prose) continue;
    // A context line (leading space) is read only through its declaration head, so a rule name that merely
    // sits beside the change does not fire; changed lines, `@@` headers and any other line are read whole.
    const read = (line: string): string => (line.startsWith(' ') ? line.match(DECL)?.[0] || '' : line);
    for (const line of f.hunk || []) addHits(found, anchorHits(read(line), text));
  }
  return [...found];
}

/** The rule anchors a spec and a diff name, as ruleAnchors gives them. */
export interface RuleAnchors {
  spec: string[];
  diff: string[];
}

/** The rule anchors (cfg.probes.anchors) a spec and a diff name, each in first-seen order. */
export function ruleAnchors(input: unknown, cfg: unknown = DEFAULT_CONFIG): RuleAnchors {
  const anchors = anchorList(cfg);
  // A `path:<file>` anchor fires only on a changed path; every other anchor fires on text as well.
  const text = anchors.filter((a) => !a.startsWith('path:'));
  const spec = isPlain(input) ? input.spec : undefined;
  const diff = isPlain(input) ? input.diff : undefined;
  return { spec: specAnchors(spec, text), diff: diffAnchors(diff, anchors, text, stringList(dig(cfg, 'slop', 'testPaths'))) };
}

// ---------------------------------------------------------------- Plan callers (#221)

// The declaration grammar planCallers reads is JavaScript's, so the extensions follow the grammar, not the project.
export const SOURCE_EXTENSIONS = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx'];

/** The tracked paths spec-done reads for callers and for the context pack, in input order, each once: JavaScript and TypeScript sources outside test and generated paths. */
export function callerSourcePaths(files: unknown, cfg: unknown = DEFAULT_CONFIG): string[] {
  if (!Array.isArray(files)) return [];
  const skipped = [...stringList(dig(cfg, 'slop', 'testPaths')), ...stringList(dig(cfg, 'slop', 'generated'))];
  const kept = new Set<string>();
  for (const p of files) {
    if (typeof p === 'string' && SOURCE_EXTENSIONS.some((e) => p.endsWith(e)) && !matchesAny(p, skipped)) kept.add(p);
  }
  return [...kept];
}

// A maximal run of identifier characters; one that starts with a digit is not a name.
// A Plan file name run: identifier characters, `.` and `-`; anything else, `/` and `\` included, is a boundary.
export const FILE_RUN = /[\w$.-]+/g;
// A column-0 declaration head: optional export, default and async, then `function` and a name, or const, let or var, a name and `=`.
export const DECLARED = /^(?:export[ \t]+)?(?:default[ \t]+)?(?:async[ \t]+)?(?:function(?:[ \t]*\*[ \t]*|[ \t]+)([A-Za-z_$][\w$]*)|(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*=)/;
// What follows `=` in a function-valued constant: function, async, `(`, or a parameter name and `=>`.
const FUNCTION_VALUE = /^[ \t]*(?:function|async|\(|[A-Za-z_$][\w$]*[ \t]*=>)/;
// A line that keeps the open body going: empty, or starting with white space or a closing bracket.
export const BODY_GOES_ON = /^(?:$|[ \t})\]])/;
const PLAIN_NAME = /^[A-Za-z_$][\w$]*$/;

/** A FILE_RUN match without its trailing dots, so a file name ending a sentence is still that file name. */
export function trimDots(run: string): string {
  let end = run.length;
  while (end > 0 && run[end - 1] === '.') end--;
  return run.slice(0, end);
}

/** The first `## Plan` section's names, in first-seen order, and its file names, read as specAnchors reads a spec. */
function planNames(spec: string): { names: Set<string>; files: Set<string> } {
  const names = new Set<string>();
  const files = new Set<string>();
  for (const { line, inFence } of sectionLines(fenced(spec.replace(INVISIBLE, '')), 'Plan') || []) {
    const spanned = inFence ? null : new Set(spanBodies(line).flatMap((b) => tokens(b).map(([, t]) => t)));
    for (const [, t] of tokens(line)) if (inFence || !/^[a-z]+$/.test(t) || spanned?.has(t)) names.add(t);
    for (const [run] of line.matchAll(FILE_RUN)) {
      const file = trimDots(run);
      if (file) files.add(file);
    }
  }
  return { names, files };
}

/**
 * One source read for callers: the Plan names it declares as functions at top level, and for each anchor it declares
 * at top level, the Plan names that anchor's bodies use (not its own name, not a property read after a single `.`).
 */
function sourceUses(text: string, names: Set<string>, anchors: Set<string>): { declared: Set<string>; uses: Map<string, Set<string>> } {
  const declared = new Set<string>();
  const uses = new Map<string, Set<string>>();
  let open: { name: string; used: Set<string> } | null = null;
  for (const line of normalise(text).split(/[\r\n]/)) {
    const head = line.match(DECLARED);
    if (head) {
      // DECLARED always captures a name in one of its two groups.
      const name = head[1] ?? head[2] ?? '';
      if (names.has(name) && (head[1] || FUNCTION_VALUE.test(line.slice(head[0].length)))) declared.add(name);
      if (anchors.has(name)) {
        let used = uses.get(name);
        if (!used) uses.set(name, used = new Set());
        open = { name, used };
      } else open = null;
    } else if (!BODY_GOES_ON.test(line)) open = null;
    if (!open) continue;
    for (const [at, t] of tokens(line)) {
      if (t !== open.name && names.has(t) && !(line[at - 1] === '.' && line[at - 2] !== '.')) open.used.add(t);
    }
  }
  return { declared, uses };
}

/** One anchor planCallers finds: the Plan functions its body calls, and the source it is in. */
export interface PlanCaller {
  anchor: string;
  calls: string[];
  path: string;
}

/**
 * The anchors (plain names among `anchors`) whose top-level body, in a source whose file name the spec's first
 * `## Plan` names, uses a function that the Plan names and that same source declares at top level. One level only.
 * `input` is `{ spec, sources }`, sources `[{ path, text }]`. Returns `[{ anchor, calls, path }]` in `anchors` order;
 * `calls` in Plan order, `path` the first such source. Pure; never throws; linear in the length of spec and sources.
 */
export function planCallers(input: unknown, anchors: unknown): PlanCaller[] {
  const spec = isPlain(input) && typeof input.spec === 'string' ? input.spec : '';
  const sources: unknown[] = isPlain(input) && Array.isArray(input.sources) ? input.sources : [];
  const wanted = stringList(anchors).filter((a) => PLAIN_NAME.test(a));
  const plan = planNames(spec);
  if (!plan.names.size || !wanted.length) return [];
  const order = new Map([...plan.names].map((n, i) => [n, i]));
  const anchorSet = new Set(wanted);
  const found = new Map<string, PlanCaller>();
  for (const s of sources) {
    if (!isPlain(s) || typeof s.path !== 'string' || typeof s.text !== 'string') continue;
    const path = s.path;
    if (!plan.files.has(path.slice(path.lastIndexOf('/') + 1))) continue;
    const { declared, uses } = sourceUses(s.text, plan.names, anchorSet);
    for (const [anchor, used] of uses) {
      const calls = [...used].filter((n) => declared.has(n));
      if (calls.length && !found.has(anchor)) found.set(anchor, { anchor, calls: calls.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)), path });
    }
  }
  return [...new Set(wanted)].flatMap((a) => {
    const caller = found.get(a);
    return caller ? [caller] : [];
  });
}

export const probe = (rule: string, message: string): Probe => ({ rule, message });
const DECLARATION = /^\s*(?:[-*]|\d+\.)\s+(?:\*\*)?([SR]\d+)(?::\*\*|\*\*:|:)\s*$/;
// Look-alikes, Decision 1 of job 48: (a) an id-like start, (b) a placeholder in a code span, (c) an id-like token and a colon.
const looksLike = (line: string, spans: readonly CodeSpan[]): boolean => /^[^A-Za-z0-9]*(?:\d+[.)][^A-Za-z0-9]*)?[SsRr][ -]?\d/.test(line)
  || spans.some((s) => /<[a-z][a-z0-9_]*(?::n)?>/.test(s.body)) || /(?<![A-Za-z0-9_])[SsRr] ?-?\d+[*_~`)\]]*\s*:/.test(line);
export const EXPECTED = /^(?:pass|hold)(?: \(.*\))?$/i;
// A text placeholder named as a count (n, n2, count, num, total, or ending in _n, _count, _num, _total) must be typed <name:n>.
const COUNT_NAME = /^(?:n\d*|count|num|total)$|_(?:n|count|num|total)$/;
const FORMAT = 'See "Boundary probes" in .claude/agents/factory-spec.md.';

/** One row of the Boundary probes table: its Probe tags, Input and Expected, and whether Input and Expected can be read. */
export interface ProbeRow {
  tags: string[];
  input: string;
  expected: string;
  ok: boolean;
}

/** The Boundary probes table as probeTable reads it. */
export interface ProbeTable {
  rows: ProbeRow[];
  problems: Probe[];
}

/** The `| Probe | Input | Expected |` table in a section's lines: its three-cell rows, and what could not be read. A commented line reads as fenced. */
export function probeTable(all: readonly CommentableLine[]): ProbeTable {
  const rows: ProbeRow[] = [];
  const problems: Probe[] = [];
  const lines = all.map((l) => (l.commented ? { ...l, inFence: true } : l));
  const start = lines.findIndex((l) => !l.inFence && l.line.startsWith('|'));
  const header = lines[start];
  if (start < 0 || !header) return { rows, problems };
  if (tableCells(header.line).join('|').toLowerCase() !== 'probe|input|expected') {
    return { rows, problems: [probe('probe-table-header', `The table's header must be | Probe | Input | Expected |, not ${header.line.trim()}. ${FORMAT}`)] };
  }
  const sep = lines[start + 1];
  if (!sep || sep.inFence || !TABLE_SEPARATOR.test(sep.line)) return { rows, problems };
  for (const l of lines.slice(start + 2)) {
    if (l.inFence || !l.line.startsWith('|')) break;
    const cells = tableCells(l.line);
    const [tags, input, expected] = cells;
    if (cells.length !== 3 || tags === undefined || input === undefined || expected === undefined) { problems.push(probe('probe-row-unreadable', `This row does not have three cells: ${l.line.trim()}. Escape a pipe inside a cell as \\|.`)); continue; }
    if (!input) problems.push(probe('probe-row-input', `This row has no Input: ${l.line.trim()}`));
    if (!EXPECTED.test(expected)) problems.push(probe('probe-row-expected', `This row's Expected must be pass or hold, with an optional note in parentheses: ${l.line.trim()}`));
    rows.push({ tags: tags.replace(/`/g, '').split(',').map((t) => t.trim()), input, expected, ok: Boolean(input) && EXPECTED.test(expected) });
  }
  return { rows, problems };
}

/** A placeholder a shape declares: its name, whether it is a number (<name:n>), and the shape's id. */
export interface Placeholder {
  name: string;
  numeric: boolean;
  shape: string;
}

/** A declared shape (S<n>) or relation (R<n>): its id, its text, its placeholders (a shape's) and the names it uses (a relation's). */
export interface ProbeDeclaration {
  id: string;
  text: string;
  placeholders: Placeholder[];
  names: string[];
}

/** The first "## Boundary probes" section read as data. */
export interface BoundaryProbes {
  sections: number;
  shapes: ProbeDeclaration[];
  relations: ProbeDeclaration[];
  rows: ProbeRow[];
  problems: Probe[];
}

/** The first "## Boundary probes" section read as data, or null when there is none. Never throws. */
export function parseBoundaryProbes(text: unknown): BoundaryProbes | null {
  const all: CommentableLine[] = commentedLines(fenced(text));
  const lines = sectionLines(all, 'Boundary probes');
  if (!lines) return null;
  const sections = all.filter((l) => isHeading(l, 'Boundary probes')).length;
  const problems = sections > 1 ? [probe('probes-twice', `The spec has ${sections} "## Boundary probes" sections; only the first is read. Merge them.`)] : [];
  const ids = new Map<string, ProbeDeclaration>();
  const names = new Map<string, Placeholder>();
  const declare = (id: string, body: string): void => {
    if (ids.has(id)) { problems.push(probe('probe-duplicate-id', `${id} is declared twice. Give each shape and relation its own id.`)); return; }
    const placeholders: Placeholder[] = [];
    for (const [whole, inner = ''] of id[0] === 'S' ? body.matchAll(/<([^<>]*)>/g) : []) {
      const m = inner.match(/^([a-z][a-z0-9_]*)(:n)?$/);
      if (!m) { problems.push(probe('placeholder-unreadable', `${id} has ${whole}; a placeholder is <name> (text) or <name:n> (a number), name in lower case.`)); continue; }
      // Group 1 always takes part in a match.
      const name = m[1] ?? '';
      // Still declared below, so the problem is this one alone.
      if (!m[2] && COUNT_NAME.test(name)) problems.push(probe('placeholder-count-as-text', `${id} has ${whole}, a count typed as text; declare it as <${name}:n>.`));
      if (names.has(name)) problems.push(probe('placeholder-repeated', `The placeholder name "${name}" is used twice. Give each value its own name.`));
      else {
        const p = { name, numeric: Boolean(m[2]), shape: id };
        names.set(p.name, p);
        placeholders.push(p);
      }
    }
    ids.set(id, { id, text: body, placeholders, names: [] });
  };
  for (const l of lines) {
    if (l.line.startsWith('|')) continue;
    const spans = codeSpans(l.line);
    const only = spans.length === 1 ? spans[0] : undefined;
    const m = !l.inFence && only && l.line.slice(0, only.start).match(DECLARATION);
    // DECLARATION always captures the id.
    if (m && only && !l.line.slice(only.end).trim()) declare(m[1] ?? '', only.body.replace(/^ /, '').replace(/ $/, ''));
    else if (looksLike(l.line, spans)) {
      problems.push(probe('probe-declaration-unreadable', `This line looks like a shape or relation but is not one, so it declares nothing: "${l.line.trim()}". Write "- S1: \`<shape>\`" (the id, a colon, one code span, nothing else) outside any fence.`));
    }
  }
  const decls = [...ids.values()];
  const relations = decls.filter((d) => d.id[0] === 'R');
  for (const r of relations) {
    r.names = [...new Set(r.text.match(/[A-Za-z_]\w*/g) || [])];
    if (!/^[\w\s+\-*/=<>!()]*$/.test(r.text) || !r.names.length || r.names.some((n) => !names.has(n))) {
      problems.push(probe('relation-unreadable', `${r.id} \`${r.text}\` must use only declared placeholders, integers and + - * / = < > ! ( ).`));
    } else if (r.names.some((n) => !names.get(n)?.numeric)) problems.push(probe('relation-not-numeric', `${r.id} uses a text placeholder; declare its values as <name:n>.`));
  }
  const table = probeTable(lines);
  return { sections, shapes: decls.filter((d) => d.id[0] === 'S'), relations, rows: table.rows, problems: [...problems, ...table.problems] };
}

/** A Probe tag read against the declarations: an id and a word (`S1 missing`), or a placeholder and a value (`n=0`). */
interface ProbeTag {
  key: string;
  id?: string;
  word?: string;
  name?: string;
  numeric?: boolean;
  group: string | null;
}

/** One Probe tag read against the declarations, or null when it is unknown. `group` marks tags one row cannot hold together. */
function readTag(tag: string, holders: Map<string, Placeholder>, kinds: Map<string, readonly string[]>): ProbeTag | null {
  const id = tag.match(/^([SR]\d+) (\w+)$/);
  // Both groups always take part in a match.
  if (id) {
    const [, which = '', word = ''] = id;
    return kinds.get(which)?.includes(word) ? { key: tag, id: which, word, group: which } : null;
  }
  const m = tag.match(/^([a-z][a-z0-9_]*)(?:=(.*\S.*)| (.+))$/);
  const name = m?.[1];
  if (!m || name === undefined || !holders.has(name)) return null;
  // One of the two value groups always takes part in a match.
  const value = (m[2] ?? m[3] ?? '').trim();
  // A text placeholder given a number-like value counts as numeric for coverage (a digit anywhere, or a first word starting with max).
  const numeric = /[0-9]/.test(value) || /^max/i.test(value);
  return { key: m[2] === undefined ? name : tag, name, numeric, group: m[2] === '0' || m[2] === 'max' ? `${name}=` : null };
}

function probeCoverage({ shapes, relations, rows }: BoundaryProbes): Probe[] {
  const problems: Probe[] = [];
  const holders = new Map(shapes.flatMap((s) => s.placeholders.map((p): [string, Placeholder] => [p.name, p])));
  const kinds = new Map<string, readonly string[]>([...shapes.map((s): [string, string[]] => [s.id, ['missing', 'twice', 'stray']]), ...relations.map((r): [string, string[]] => [r.id, ['edge', 'past']])]);
  const covered = new Set<string>();
  const numberLike = new Set<string>();
  for (const row of rows) {
    const tags = row.tags.map((t) => readTag(t, holders, kinds));
    tags.forEach((t, i) => t || problems.push(probe('probe-tag-unknown', `The tag "${row.tags[i]}" names no declared shape, relation or placeholder in a form the table allows. ${FORMAT}`)));
    if (!row.ok) continue;
    const known = tags.filter((t): t is ProbeTag => t !== null);
    const missing = new Set(known.filter((t) => t.word === 'missing').map((t) => t.id));
    for (const t of known) {
      // One input cannot be both ends, both sides of a relation, or two structural cases; a missing line has no values.
      if ((t.group && known.filter((o) => o.group === t.group).length > 1) || (t.name && missing.has(holders.get(t.name)?.shape))) continue;
      covered.add(t.key).add(t.name ?? t.key);
      // Only a placeholder tag is numeric.
      if (t.numeric && t.name !== undefined) numberLike.add(t.name);
    }
  }
  if (!shapes.length) problems.push(probe('probe-no-shape', `The section declares no shape. Declare each allowed input line as "- S1: \`<shape>\`". ${FORMAT}`));
  if (!rows.length) problems.push(probe('probe-table-empty', `The section has no | Probe | Input | Expected | table with rows. ${FORMAT}`));
  const need = [...kinds].flatMap(([id, words]) => words.map((w) => `${id} ${w}`));
  for (const p of holders.values()) need.push(p.name, ...(p.numeric || numberLike.has(p.name) ? [`${p.name}=0`, `${p.name}=max`] : []));
  for (const key of need) if (!covered.has(key)) problems.push(probe('probe-uncovered', `No row of the Boundary probes table covers \`${key}\`. Add a row tagged with it.`));
  return problems;
}

/** What missingBoundaryProbes gives: the anchors that fired, the problems, and the Plan callers among them. */
export interface BoundaryProbeCheck extends AnchorCheck {
  via: PlanCaller[];
}

/**
 * What stops this spec at spec-done: nothing when no anchor fires and it has no Boundary probes section.
 * An anchor fires when the spec names it outside Self-check, or when planCallers finds it using a function the Plan names in a file the Plan names; via lists those.
 */
export function missingBoundaryProbes(spec: unknown, cfg: unknown = DEFAULT_CONFIG, sources: unknown = []): BoundaryProbeCheck {
  const named = ruleAnchors({ spec }, cfg).spec;
  const already = new Set(named);
  const text = anchorList(cfg).filter((a) => !a.startsWith('path:'));
  const via = planCallers({ spec, sources }, text).filter((v) => !already.has(v.anchor));
  const anchors = [...named, ...via.map((v) => v.anchor)];
  const parsed = parseBoundaryProbes(spec);
  const problems: Probe[] = parsed ? [...parsed.problems, ...probeCoverage(parsed)]
    : anchors.length ? [probe('probes-missing', `Add a "## Boundary probes" section that declares the rule's allowed inputs and probes each of them. ${FORMAT}`)] : [];
  if (problems.length && anchors.length) {
    const reasons = via.map((v) => `${v.calls.join(', ')}, which ${v.anchor} uses in ${v.path}`).join('; ');
    const why = !via.length ? `the spec names ${named.join(', ')}, which decide`
      : named.length ? `the spec names ${named.join(', ')}, and its Plan names ${reasons}; these decide`
        : `the spec's Plan names ${reasons}; these decide`;
    leadWith(problems, `Lesson L10: ${why} whether a job skips a human, a review or a stage.`);
  }
  return { anchors, problems, via };
}

// ---------------------------------------------------------------- I/O trace (lesson L14)

// A numbered step whose text does not start with a fence opener, and a line that ends the section (with SETEXT).
const ITEM = /^ {0,3}\d{1,9}[.)][ \t]+(?!\x60{3}|~{3})\S/;
const END_HEADING = /^ {0,3}#{1,2}(?:[ \t]|$)/;
const TRACE_FORMAT = 'See "I/O trace" in .claude/agents/factory-spec.md.';

/** One numbered step of the `## I/O trace` section: its number as written, its line's 0-based index, and its lines. */
export interface IoTraceStep {
  number: string;
  line: number;
  lines: string[];
}

/**
 * The steps of the spec's first `## I/O trace` section, as missingIoTrace and contextPack read them: null without the
 * section, else `[{ number, line, lines }]`, number the digits as written, line the 0-based index of the step line,
 * lines the step's lines outside fences and comments.
 */
export function ioTraceSteps(text: unknown): IoTraceStep[] | null {
  // Any-indent fences, as parseGrill reads; a commented line reads as fenced, except when deciding where the section ends.
  const raw: CommentableLine[] = commentedLines(fenced(typeof text === 'string' ? text.replace(INVISIBLE, '') : '', true));
  const lines = raw.map((l) => (l.commented ? { ...l, inFence: true, opens: false } : l));
  const start = lines.findIndex((l) => isHeading(l, 'I/O trace'));
  if (start < 0) return null;
  // Fails closed: any line CommonMark could read as a level 1 or 2 heading ends the section, a comment on it or not.
  const end = raw.findIndex((l, i) => i > start && !l.inFence && (END_HEADING.test(l.line) || SETEXT.test(l.line)));
  const steps: IoTraceStep[] = [];
  let inItem = false;
  for (let i = start + 1; i < (end < 0 ? lines.length : end); i++) {
    const l = lines[i];
    if (!l) break;
    const item = !l.inFence && ITEM.test(l.line);
    // ITEM starts with digits.
    if (item) steps.push({ number: /\d+/.exec(l.line)?.[0] ?? '', line: i, lines: [] });
    // grillItems' continuation rule; only lines outside a fence and a comment add their text.
    inItem = item || (inItem && (l.inFence ? !l.opens || INDENTED.test(l.line) : !l.line.trim() || INDENTED.test(l.line)));
    // inItem holds only once a step has been pushed.
    if (inItem && !l.inFence) steps.at(-1)?.lines.push(l.line);
  }
  return steps;
}

/**
 * What stops this spec at spec-done for lesson L14: nothing when no trace anchor (cfg.probes.traceAnchors) fires.
 * A trace anchor fires when the spec names it outside Self-check; the Plan caller rule does not apply.
 */
export function missingIoTrace(spec: unknown, cfg: unknown = DEFAULT_CONFIG): AnchorCheck {
  const text = typeof spec === 'string' ? spec.replace(INVISIBLE, '') : '';
  const anchors = specAnchors(text, traceAnchorList(cfg));
  if (!anchors.length) return { anchors, problems: [] };
  const steps = ioTraceSteps(text);
  const traced = new Set<string>();
  for (const line of (steps || []).flatMap((s) => s.lines)) for (const [, a] of anchorHits(line, anchors)) traced.add(a);
  const numbered = Boolean(steps?.length);
  const problems: Probe[] = !steps ? [probe('trace-missing', `Add a "## I/O trace" section: a numbered list, one step per call of the current flow. ${TRACE_FORMAT}`)]
    : numbered ? [] : [probe('trace-not-numbered', `The "## I/O trace" section has no numbered step. Start each step with a number and a full stop, such as "1. ", at the start of a line, outside any code block or comment. ${TRACE_FORMAT}`)];
  for (const a of anchors) {
    if (!traced.has(a)) problems.push(probe('trace-anchor-missing', `No numbered step of the "## I/O trace" section names \`${a}\`. Add one saying what it reads and writes, what its failure throws, who catches it, and the stage and waitingFor it leaves.`));
  }
  leadWith(problems, `Lesson L14: the spec names ${anchors.join(', ')}, which are steps of the job.mjs merge and gate flow.`);
  return { anchors, problems };
}

// ---------------------------------------------------------------- Self-check (lesson L39)

const SELF_CHECK_FORMAT = 'See "Self-check" in .claude/agents/factory-spec.md.';
const SELF_CHECK_HEADER = '| Criterion | Traced through | Excludes |';
/** Why sectionTable could not read a section's table, for each state but 'ok' and 'no-section'. */
export const TABLE_REASONS: Record<Exclude<TableState, 'ok' | 'no-section'>, (line: string | null) => string> = {
  'no-table': () => 'it has no table outside a code block or HTML comment',
  header: (line) => `its first table line is ${line}`,
  separator: () => 'the line under its header is not a three-cell separator',
};
// A cell passes when, as compared (probeKey), it holds a letter or digit and is not a bare <placeholder> or TBD.
export const namesSomething = (cell: string): boolean => NEW_PROBE.test(probeKey(cell));

/** A row's cells when it has exactly three. */
function threeCells(cells: readonly string[]): [string, string, string] | null {
  const [a, b, c] = cells;
  return cells.length === 3 && a !== undefined && b !== undefined && c !== undefined ? [a, b, c] : null;
}

/** Why one criterion's rows in the Self-check table cannot stand, or null when its single row is readable. */
function selfCheckRowProblem(id: string, mine: readonly TableRow[]): Probe | null {
  const row = mine[0];
  if (!row) return probe('self-check-row-missing', `${id} has no Self-check row; trace its fixture and expected values through the rules it cites before handing off (lesson L39).`);
  if (mine.length > 1) return probe('self-check-row-repeated', `${id} has ${mine.length} rows in the "## Self-check" table; give it exactly one.`);
  const { cells, line } = row;
  const three = threeCells(cells);
  if (three && spanBodies(three[1]).some(namesSomething) && namesSomething(three[2])) return null;
  return probe('self-check-row-unreadable', `The Self-check row for ${id} cannot be read: it needs exactly three cells, a Traced through cell with a code span naming the function, file, command, config key or spec rule its fixture and expected values were traced through, and an Excludes cell saying what a loop, filter or guard on that path skips, or none. Escape a pipe inside a cell as \\|. The row is: ${line}`);
}

/** What stops this spec at spec-done for lesson L39: one readable "## Self-check" row per acceptance criterion. Pure; never throws; takes its argument whole. */
export function missingSelfCheck(spec: unknown): CriteriaCheck {
  if (typeof spec !== 'string') return { criteria: [], problems: [] };
  const criteria = [...specCriteria(spec).keys()];
  if (!criteria.length) return { criteria, problems: [] };
  const { state, line, rows } = sectionTable(spec, 'Self-check', 'criterion|traced through|excludes');
  if (state === 'no-section') {
    return { criteria, problems: [probe('self-check-missing', `Add a "## Self-check" section: a table with the header ${SELF_CHECK_HEADER}, then |---|---|---|, and one row for each acceptance criterion (${criteria.join(', ')}) that names, in a code span, what its fixture and expected values were traced through (lesson L39). ${SELF_CHECK_FORMAT}`)] };
  }
  if (state !== 'ok') {
    return { criteria, problems: [probe('self-check-table-unreadable', `The "## Self-check" section needs a table with the header ${SELF_CHECK_HEADER}, then a three-cell separator such as |---|---|---|, but ${TABLE_REASONS[state](line)}. ${SELF_CHECK_FORMAT}`)] };
  }
  const owed = new Set(criteria.map(probeKey));
  const problems = criteria.map((id) => selfCheckRowProblem(id, rows.get(probeKey(id)) || [])).filter((p): p is Probe => p !== null);
  const unknown = [...rows].filter(([key]) => !owed.has(key)).flatMap(([, list]) => list).sort((a, b) => a.at - b.at);
  for (const row of unknown) {
    problems.push(probe('self-check-row-unknown', `The Self-check row ${row.line} names no acceptance criterion of this spec. Give each criterion its own row, with its id alone in the Criterion cell.`));
  }
  return { criteria, problems };
}

// ---------------------------------------------------------------- Test plan (lesson L88)

// A criterion id, or a range of them (`AC1 to AC9`, `AC1-AC9`, `AC1–9`), as a Test plan line names it.
const PLAN_ID = /(?<![A-Za-z0-9])AC(\d+)([a-z]?)(?:\s*(?:-|–|—|to|through)\s*(?:AC)?(\d+)[a-z]?)?(?![A-Za-z0-9])/gi;

/** The criterion ids a `## Test plan` section names, alone or inside a range, upper-cased as specCriteria keys them. */
function testPlanIds(lines: readonly FencedLine[], criteria: readonly string[]): Set<string> {
  const named = new Set<string>();
  for (const { line } of lines) {
    for (const [, from, suffix, to] of line.matchAll(PLAN_ID)) {
      if (to === undefined) { named.add(`AC${from}${suffix}`.toUpperCase()); continue; }
      // A range names every criterion whose number lies in it, AC3a included in AC1 to AC9.
      for (const id of criteria) {
        const n = Number(/^AC(\d+)/i.exec(id)?.[1]);
        if (n >= Number(from) && n <= Number(to)) named.add(id);
      }
    }
  }
  return named;
}

/**
 * What stops this spec at spec-done for lesson L88: every acceptance criterion is named in the spec's `## Test plan`, so
 * each one has a test that proves it. Only a spec that has a Test plan section is checked; one without it passes here.
 * Pure; never throws.
 */
export function missingTestPlan(spec: unknown): CriteriaCheck {
  const criteria = typeof spec === 'string' ? [...specCriteria(spec).keys()] : [];
  const lines = typeof spec === 'string' ? sectionLines(fenced(spec), 'Test plan') : null;
  if (!criteria.length || !lines) return { criteria, problems: [] };
  const named = testPlanIds(lines, criteria);
  const missing = criteria.filter((id) => !named.has(id));
  return {
    criteria,
    problems: missing.map((id) => probe('test-plan-criterion-missing', `${id} is not named in the "## Test plan" section. Name the test that proves it, with an input that reaches each branch it names (lesson L88). A range such as AC1 to AC9 counts for each criterion in it.`)),
  };
}

// ---------------------------------------------------------------- Tests that change (lesson L91)

const TESTS_FORMAT = 'See "Tests that change" in .claude/agents/factory-spec.md.';
const TESTS_HEADER = '| Name | Where | Change |';
// A Where cell that reads as the word none once compared (probeKey): **None.**, `none`, n_o_n_e.
const NONE_WHERE = new Set(['none', 'none.']);
const spanNamesSomething = (cell: string): boolean => spanBodies(cell).some(namesSomething);

/** The names of `list` the lines of the first `## Plan` section name, in list order; a lower-case-only name counts outside a fence only in a code span. */
function planTestAnchors(text: string, list: readonly string[]): string[] {
  const found = new Set<string>();
  const lower = list.filter((a) => /^[a-z]+$/.test(a));
  const other = list.filter((a) => !/^[a-z]+$/.test(a));
  for (const l of sectionLines(fenced(text), 'Plan') || []) {
    const hits = anchorHits(l.line, l.inFence ? list : other);
    if (!l.inFence) for (const body of spanBodies(l.line)) hits.push(...anchorHits(body, lower));
    for (const [, a] of hits) found.add(a);
  }
  return [...new Set(list)].filter((a) => found.has(a));
}

/** The qualifying Name span bodies of a Tests that change row, or null when the row cannot be read. */
function testsChangeRowNames(cells: readonly string[]): string[] | null {
  const three = threeCells(cells);
  if (!three) return null;
  const [name, where, change] = three;
  const names = spanBodies(name).filter(namesSomething);
  const readable = NONE_WHERE.has(probeKey(where)) ? spanNamesSomething(change) : spanNamesSomething(where) && namesSomething(change);
  return names.length && readable ? names : null;
}

/** What stops this spec at spec-done for lesson L91: nothing when the first ## Plan section names no test anchor (cfg.probes.testAnchors). Pure; never throws; takes its arguments whole. */
export function missingTestImpact(spec: unknown, cfg: unknown = DEFAULT_CONFIG): AnchorCheck {
  const text = typeof spec === 'string' ? spec.replace(INVISIBLE, '') : '';
  const anchors = planTestAnchors(text, testAnchorList(cfg));
  if (!anchors.length) return { anchors, problems: [] };
  const problems: Probe[] = [];
  const covered = new Set<string>();
  const { state, line, rows } = sectionTable(text, 'Tests that change', 'name|where|change');
  if (state === 'no-section') {
    problems.push(probe('tests-change-missing', `Add a "## Tests that change" section: a table with the header ${TESTS_HEADER}, then |---|---|---|, and for each name the Plan changes, one row per test or bench line that asserts on it (a file in a code span, then its new expected value), or one row with Where none and the search you ran in a code span. ${TESTS_FORMAT}`));
  } else if (state !== 'ok') {
    problems.push(probe('tests-change-table-unreadable', `The "## Tests that change" section needs a table with the header ${TESTS_HEADER}, then a three-cell separator such as |---|---|---|, but ${TABLE_REASONS[state](line)}. ${TESTS_FORMAT}`));
  }
  for (const row of [...rows.values()].flat().sort((a, b) => a.at - b.at)) {
    const names = testsChangeRowNames(row.cells);
    if (names) for (const body of names) for (const [, a] of anchorHits(body, anchors)) covered.add(a);
    else problems.push(probe('tests-change-row-unreadable', `The Tests that change row ${row.line} cannot be read: it needs exactly three cells, a Name cell with a code span naming what changes, a Where cell holding a file in a code span or the word none, and a Change cell holding the new expected value, or on a none row the search you ran in a code span. Escape a pipe inside a cell as \\|. ${TESTS_FORMAT}`));
  }
  for (const a of anchors) {
    if (!covered.has(a)) problems.push(probe('tests-change-row-missing', `Plan changes ${a} but ## Tests that change lists no assertion on it; grep test/ and bench/cases/ for deepEqual and fixtures on ${a} and give each line its new value. ${TESTS_FORMAT}`));
  }
  leadWith(problems, `Lesson L91: the Plan changes ${anchors.join(', ')}, whose whole value or order tests pin.`);
  return { anchors, problems };
}

// ---------------------------------------------------------------- Never throws (lesson L78)

const NULL_FORMAT = 'See "Never throws" in .claude/agents/factory-spec.md.';
const NULL_EXEMPT = /^## (?:out of scope|assumptions|self-check|i\/o trace|boundary probes)\s*$/i;
const CRITERIA_HEADING = /^## acceptance criteria\s*$/i;
const BARE_NAME = /^[A-Za-z_$][\w$]*$/;
// A span body in call form: optional export and async words, then `function name (` or a dotted `name(`.
const CALL_FORM = /^(?:(?:export|async)\s+)*(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_$][\w$]*)\()/;
const ARRAY_NULL = /\[\s*null\s*\]/g;
const PLAIN_NULL = /(?<![\w$])null(?![\w$])/g;
const FUNCTION_DECLARATION = /(?<![\w$])function\s+([A-Za-z_$][\w$]*)\s*\(/g;
const OPENER_OF: Readonly<Record<string, string>> = { ')': '(', '}': '{', ']': '[' };
const isSpace = (c: string | undefined): boolean => c !== undefined && /\s/.test(c);

/** The lower-case phrases of cfg.probes.throwClaims, each white-space run read as one space; empty ones dropped. */
const throwClaimList = (cfg: unknown): string[] => stringList(dig(cfg, 'probes', 'throwClaims')).map((p) => p.trim().replace(/\s+/g, ' ').toLowerCase()).filter(Boolean);

/** Does `stretch` hold one of `phrases` at its start or after a character that cannot be part of a name? */
function holdsClaim(stretch: string, phrases: readonly string[]): boolean {
  const text = stretch.replace(/\s+/g, ' ').toLowerCase();
  return phrases.some((p) => {
    for (let i = text.indexOf(p); i >= 0; i = text.indexOf(p, i + 1)) if (!isIdent(text[i - 1])) return true;
    return false;
  });
}

/** `line` with each code span spanRanges pairs replaced by spaces, so positions stay. */
const blankSpans = (line: string, spans: readonly SpanRange[]): string => {
  let out = '';
  let at = 0;
  for (const s of spans) { out += line.slice(at, s.at) + ' '.repeat(s.end - s.at); at = s.end; }
  return out + line.slice(at);
};

/** Where a `(` opens a parameter list: the name before it, whether `function` comes before that, and where the signature starts. */
interface ListOpener {
  name: string;
  fn: boolean;
  from: number;
}

/** The name a `(` at `i` of `code` opens a parameter list for, with where its signature text starts; null for a bracket. */
function listOpener(code: string, i: number): ListOpener | null {
  let end = i;
  while (isSpace(code[end - 1])) end--;
  let start = end;
  while (isIdent(code[start - 1])) start--;
  if (start === end) return null;
  let before = start;
  while (isSpace(code[before - 1])) before--;
  const fn = before < start && before >= 8 && code.slice(before - 8, before) === 'function' && !isIdent(code[before - 9]);
  if (end < i && !fn) return null;
  return { name: code.slice(start, end), fn, from: fn ? before - 8 : start };
}

/** An open parameter list in readSignatures, and what has been read of it so far. */
interface ParamList extends ListOpener {
  paramStart: boolean;
  closed?: boolean;
  patternDefault?: boolean;
  destructures?: boolean;
}

/** An open bracket in readSignatures: a parameter list, a destructuring pattern in one, or any other bracket. */
interface Frame {
  bracket: string;
  pattern?: boolean;
  list?: ParamList;
}

/**
 * Reads one piece of code (a span body or a fence line) for the names it writes in call form and for its signatures
 * that destructure a parameter, as positions: `found(name, from, to)` for each, in the order their lists close.
 * One left-to-right bracket stack; a closer that does not match the innermost opener is skipped.
 */
function readSignatures(code: string, calledAs: Set<string>, found: (name: string, from: number, to: number) => void): void {
  const stack: Frame[] = [];
  for (let i = 0; i < code.length; i++) {
    const c = code.charAt(i);
    const list = stack.at(-1)?.list ?? null;
    if (list && !isSpace(c)) {
      if (list.closed) {
        list.closed = false;
        if (c === '=' && code[i + 1] !== '=' && code[i + 1] !== '>') list.patternDefault = true;
      }
      if (list.paramStart) {
        list.paramStart = false;
        if (c === '{' || c === '[') { list.destructures = true; stack.push({ bracket: c, pattern: true }); continue; }
      }
      if (c === ',') { list.paramStart = true; continue; }
    }
    const opener = lookup(OPENER_OF, c);
    if (c === '(') {
      const head = listOpener(code, i);
      if (head) calledAs.add(head.name);
      stack.push(head ? { bracket: c, list: { ...head, paramStart: true } } : { bracket: c });
    } else if (c === '{' || c === '[') stack.push({ bracket: c });
    else if (opener && stack.at(-1)?.bracket === opener) {
      const frame = stack.pop();
      // A pattern is pushed straight onto its parameter list, so that list is on top again once the pattern closes.
      const top = stack.at(-1);
      if (frame?.pattern && top?.list) top.list.closed = true;
      const closing = frame?.list;
      if (closing && closing.destructures && (closing.fn || closing.patternDefault)) found(closing.name, closing.from, i + 1);
    }
  }
}

/** Each `name(` in `code` (a whole name) with whether a plain `null`, and whether a `[null]`, comes after it. */
function nullCalls(code: string, nulls: Set<string>, arrays: Set<string>): void {
  const ranges = [...code.matchAll(ARRAY_NULL)].map((m): [number, number] => [m.index, m.index + m[0].length]);
  let lastPlain = -1;
  let r = 0;
  for (const m of code.matchAll(PLAIN_NULL)) {
    let range = ranges[r];
    while (range && range[1] <= m.index) range = ranges[++r];
    if (!(range && range[0] <= m.index)) lastPlain = m.index;
  }
  const lastArray = ranges.at(-1)?.[0] ?? -1;
  // Whole runs of name characters, so a long run is matched once rather than from each of its positions. A run that
  // starts with a digit is no tied name, since tied names start as a name does.
  for (const m of code.matchAll(/[\w$]+/g)) {
    if (code[m.index + m[0].length] !== '(') continue;
    if (lastPlain > m.index) nulls.add(m[0]);
    if (lastArray > m.index) arrays.add(m[0]);
  }
}

/** A name a never-throws claim may be tied to: `bare` when a code span holds the name alone, not in call form. */
interface ClaimCandidate {
  name: string;
  bare: boolean;
}

/** What stops this spec at spec-done for lesson L78: nothing when no claim phrase (cfg.probes.throwClaims, empty by default) is tied to a function. Pure; never throws; takes its arguments whole. */
export function missingNullSafety(spec: unknown, cfg: unknown = DEFAULT_CONFIG): AnchorCheck {
  const phrases = throwClaimList(cfg);
  if (typeof spec !== 'string' || !phrases.length) return { anchors: [], problems: [] };
  const lines = fenced(spec.replace(INVISIBLE, ''));
  const candidates: ClaimCandidate[] = [];
  const calledAs = new Set<string>();
  const signatures = new Map<string, { piece: number; from: number; text: () => string }>();
  const nulls = new Set<string>();
  const arrays = new Set<string>();
  let comment = false;
  let exempt = false;
  let criteria = 'before';
  let block: { claim: boolean; names: ClaimCandidate[] } | null = null;
  let piece = 0;
  for (const l of lines) {
    const spans = l.inFence ? [] : spanRanges(l.line);
    if (!l.inFence) {
      let covered: boolean = comment;
      for (const m of blankSpans(l.line, spans).matchAll(/<!--|-->/g)) if (m[0] === '<!--') comment = covered = true; else comment = false;
      if (covered) continue;
      if (/^#{1,2} /.test(l.line)) {
        exempt = !lines.unclosed && NULL_EXEMPT.test(l.line);
        criteria = criteria === 'before' && CRITERIA_HEADING.test(l.line) ? 'in' : criteria === 'in' ? 'after' : criteria;
      }
    }
    if (block && (!l.inFence || l.opens)) { if (block.claim) candidates.push(...block.names); block = null; }
    if (exempt) continue;
    const codes = l.inFence ? [l.line] : spans.map((s) => s.body);
    for (const code of codes) {
      piece++;
      // The first signature in the spec: earlier pieces first, then the earlier start within a piece.
      readSignatures(code, calledAs, (name, from, to) => {
        const seen = signatures.get(name);
        if (!seen || (seen.piece === piece && from < seen.from)) signatures.set(name, { piece, from, text: () => code.slice(from, to) });
      });
      if (criteria === 'in') nullCalls(code, nulls, arrays);
    }
    if (l.inFence) {
      block ??= { claim: false, names: [] };
      block.claim ||= holdsClaim(l.line, phrases);
      // FUNCTION_DECLARATION always captures the name.
      for (const m of l.line.matchAll(FUNCTION_DECLARATION)) block.names.push({ name: m[1] ?? '', bare: false });
      continue;
    }
    const stretches: string[] = [];
    let at = 0;
    for (const s of spans) { stretches.push(l.line.slice(at, s.at)); at = s.end; }
    stretches.push(l.line.slice(at));
    if (!stretches.some((s) => holdsClaim(s, phrases))) continue;
    for (const s of spans) {
      const body = s.body.trim();
      const call = body.match(CALL_FORM);
      // CALL_FORM always captures the name in one of its two groups.
      if (call) candidates.push({ name: call[1] ?? call[2] ?? '', bare: false });
      else if (BARE_NAME.test(body)) candidates.push({ name: body, bare: true });
    }
  }
  if (block?.claim) candidates.push(...block.names);
  const anchors = [...new Set(candidates.filter((c) => !c.bare || calledAs.has(c.name)).map((c) => c.name))];
  const problems: Probe[] = [];
  const nullRules: [string, Set<string>, string][] = [['null-call-missing', nulls, 'null'], ['null-array-call-missing', arrays, '[null]']];
  for (const name of anchors) {
    const signature = signatures.get(name);
    if (signature) {
      problems.push(probe('destructured-signature', `The signature \`${signature.text()}\` destructures a parameter of ${name}: a default applies only to undefined, so \`${name}(null)\` throws a TypeError. Take the argument whole and read its fields only when it is a plain object. ${NULL_FORMAT}`));
    }
    for (const [rule, set, arg] of nullRules) {
      if (!set.has(name)) problems.push(probe(rule, `No code span or code block line of the acceptance criteria holds \`${name}(\` with ${arg} after it. Add \`${name}(${arg})\`, or ${arg} inside the argument it takes whole, to a criterion with the result it gives. ${NULL_FORMAT}`));
    }
  }
  leadWith(problems, `Lesson L78: the spec says each of ${anchors.join(', ')} never throws.`);
  return { anchors, problems };
}

// ---------------------------------------------------------------- Docs that change (lesson L51)

const DOCS_FORMAT = 'See "Docs that change" in .claude/agents/factory-spec.md.';
const DOCS_HEADER = '| Name | Where | New text |';
// A Where cell that reads as the word search once compared (probeKey): **Search.**, `search`, s_e_a_r_c_h.
const SEARCH_WHERE = new Set(['search', 'search.']);

/** What a Docs that change row is: 'search', 'line', or null when it cannot be read. */
function docsChangeRow(cells: readonly string[]): 'search' | 'line' | null {
  const three = threeCells(cells);
  if (!three || !spanNamesSomething(three[0])) return null;
  const [, where, newText] = three;
  if (SEARCH_WHERE.has(probeKey(where))) return spanNamesSomething(newText) ? 'search' : null;
  return spanNamesSomething(where) && namesSomething(newText) ? 'line' : null;
}

/** What stops this spec at spec-done for lesson L51: nothing when the first ## Plan section names no doc anchor (cfg.probes.docAnchors, empty by default). Pure; takes its arguments whole; safe for any spec and any cfg that JSON.parse can give. */
export function missingDocImpact(spec: unknown, cfg: unknown = DEFAULT_CONFIG): AnchorCheck {
  const text = typeof spec === 'string' ? spec.replace(INVISIBLE, '') : '';
  const anchors = planTestAnchors(text, docAnchorList(cfg));
  if (!anchors.length) return { anchors, problems: [] };
  const problems: Probe[] = [];
  const { state, line, rows } = sectionTable(text, 'Docs that change', 'name|where|new text');
  if (state === 'no-section') {
    problems.push(probe('docs-change-missing', `Add a "## Docs that change" section: a table with the header ${DOCS_HEADER}, then |---|---|---|, one row with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes, and one row per documentation line that changes (its file in a code span, then the line's new text). ${DOCS_FORMAT}`));
  } else if (state !== 'ok') {
    problems.push(probe('docs-change-table-unreadable', `The "## Docs that change" section needs a table with the header ${DOCS_HEADER}, then a three-cell separator such as |---|---|---|, but ${TABLE_REASONS[state](line)}. ${DOCS_FORMAT}`));
  } else {
    let searched = false;
    for (const row of [...rows.values()].flat().sort((a, b) => a.at - b.at)) {
      const kind = docsChangeRow(row.cells);
      if (kind === 'search') searched = true;
      else if (!kind) problems.push(probe('docs-change-row-unreadable', `The Docs that change row ${row.line} cannot be read: it needs exactly three cells, a Name cell with a code span naming the command, key or behaviour whose description changes, a Where cell holding the word search or a file in a code span, and a New text cell holding, on a search row, the search you ran in a code span, or else the line's new text or why it keeps its text. Escape a pipe inside a cell as \\|. ${DOCS_FORMAT}`));
    }
    if (!searched) problems.push(probe('docs-change-search-missing', `The "## Docs that change" table has no readable search row. Add one with Where search and, in a code span in New text, the search you ran over the documentation for what the Plan changes. ${DOCS_FORMAT}`));
  }
  leadWith(problems, `Lesson L51: the Plan names ${anchors.join(', ')}, whose behaviour the documentation describes line by line.`);
  return { anchors, problems };
}

// ---------------------------------------------------------------- Decision tables (lesson L41)

const DECISION_FORMAT = 'See "Decision tables" in .claude/agents/factory-spec.md.';
const DECISION_HEADER = '| Table | Throws | Overlap |';
const DECISION_LESSON = 'Lesson L41: a spec that classifies inputs says what happens when the classifying call throws and which row wins when two apply.';
// A cell, as compared (probeKey), that opts out: the three words, then a reason holding a letter or digit.
const DOES_NOT_APPLY = /^does not apply(?![\p{L}\p{N}]).*[\p{L}\p{N}]/u;
const DECISION_WORDS = /[\p{L}\p{N}]+/gu;

/** Does a Throws or Overlap cell cite one of `owed` (criterion ids as compared) as a whole word, or opt out with a reason? */
function decisionAnswered(cell: string, owed: Set<string>): boolean {
  const key = probeKey(cell);
  return DOES_NOT_APPLY.test(key) || [...key.matchAll(DECISION_WORDS)].some((m) => owed.has(m[0]));
}

/** The problems of one Decision tables row: one unreadable problem, or one per unanswered cell. */
function decisionRowProblems({ cells, line }: TableRow, owed: Set<string>, rowCount: number): Probe[] {
  const three = threeCells(cells);
  const none = three !== null && NONE_WHERE.has(probeKey(three[0]));
  if (!three || !namesSomething(three[0]) || (none && rowCount > 1)) {
    return [probe('decision-tables-row-unreadable', `The Decision tables row ${line} cannot be read: it needs exactly three cells and a Table cell naming the decision table or classifier, and a none row must be the table's only row. Escape a pipe inside a cell as \\|. ${DECISION_FORMAT}`)];
  }
  const answers = (cell: string): boolean => (none ? namesSomething(cell) : decisionAnswered(cell, owed));
  const problems: Probe[] = [];
  if (!answers(three[1])) problems.push(probe('decision-tables-throws-unanswered', `The Decision tables row ${line} does not answer Throws: cite the acceptance criterion of this spec that pins what happens when the classifying call throws, or write does not apply and the reason; on a none row, give the reason nothing is classified. ${DECISION_FORMAT}`));
  if (!answers(three[2])) problems.push(probe('decision-tables-overlap-unanswered', `The Decision tables row ${line} does not answer Overlap: cite the acceptance criterion of this spec that pins which row or message wins when two apply to one input, or write does not apply and the reason. ${DECISION_FORMAT}`));
  return problems;
}

/** What stops this spec at spec-done for lesson L41: one readable "## Decision tables" section in every spec with acceptance criteria. Pure; never throws; takes its argument whole. */
export function missingDecisionTables(spec: unknown): CriteriaCheck {
  if (typeof spec !== 'string') return { criteria: [], problems: [] };
  const criteria = [...specCriteria(spec).keys()];
  if (!criteria.length) return { criteria, problems: [] };
  const { state, line, rows } = sectionTable(spec, 'Decision tables', 'table|throws|overlap');
  const table = [...rows.values()].flat().sort((a, b) => a.at - b.at);
  const owed = new Set(criteria.map(probeKey));
  let problems: Probe[];
  if (state === 'no-section') {
    problems = [probe('decision-tables-missing', `Add a "## Decision tables" section: a table with the header ${DECISION_HEADER}, then |---|---|---|, and one row per decision table or classifier in the spec, citing in Throws the acceptance criterion that pins what happens when the classifying call throws and in Overlap the one that pins which row wins when two apply, or writing does not apply and the reason. A spec that classifies nothing has the one row | none | <why nothing is classified> | does not apply |. ${DECISION_FORMAT}`)];
  } else if (state !== 'ok') {
    problems = [probe('decision-tables-table-unreadable', `The "## Decision tables" section needs a table with the header ${DECISION_HEADER}, then a three-cell separator such as |---|---|---|, but ${TABLE_REASONS[state](line)}. ${DECISION_FORMAT}`)];
  } else if (!table.length) {
    problems = [probe('decision-tables-empty', `The "## Decision tables" table has no rows. Add one row per decision table or classifier, or the one row | none | <why nothing is classified> | does not apply |. ${DECISION_FORMAT}`)];
  } else {
    problems = table.flatMap((row) => decisionRowProblems(row, owed, table.length));
  }
  leadWith(problems, DECISION_LESSON);
  return { criteria, problems };
}

// ---------------------------------------------------------------- Known gaps (lesson L119)

const KNOWN_GAPS_FORMAT = 'See "Known gaps" in .claude/agents/factory-spec.md.';
const KNOWN_GAPS_SECTIONS = ['Out of scope', 'Assumptions'];
// In an item's KEY: the opt-out, with no letter or digit directly before it.
const NO_GAP = /(?<![\p{L}\p{N}])no gap:/u;
// In a criterion's KEY: the two words, with no letter or digit on either side.
const KNOWN_GAPS_WORDS = /(?<![\p{L}\p{N}])known gaps(?![\p{L}\p{N}])/u;
// A heading at level three to six, which ends a paragraph and closes the open item.
const SUB_HEADING = /^#{3,6}(?:[ \t]|$)/;
const KG_CONTROL = new RegExp(LINE_BREAKERS.source);
const WORD_RUN = /[\p{L}\p{N}]+/gu;
// The item reader's list marker: `-`, `*`, or digits and a full stop, then a space or a tab.
const KG_MARKER = /^(?:[-*]|\d+\.)[ \t]/;
const KG_QUOTE = "quote the bullet's text in a code span of at least 20 letters";
const FIRST_WORDS = 8;

/** SPACED: each LINE_BREAKERS character becomes one space, so none of them joins two words. */
const kgSpaced = (text: string): string => text.replace(LINE_BREAKERS, ' ');
/** KEY: the SPACED text as a probe Input is compared. */
const kgKey = (text: string): string => probeKey(kgSpaced(text));
/** BARE: the SPACED text without its leading white space, its leading list marker and the spaces after that. */
const kgBare = (text: string): string => kgSpaced(text).trimStart().replace(/^(?:[-*]|\d+\.) +/, '');

/** A relative path with no control character and no `..` segment. */
const usablePath = (path: unknown): path is string => typeof path === 'string' && path !== '' && !KG_CONTROL.test(path) && !/^[\\/]/.test(path)
  && !/^[A-Za-z]:/.test(path) && !path.split(/[\\/]/).includes('..');

/** The document whose "## Known gaps" section records a spec's limits: cfg.probes.knownGaps when it is a usable path, else null. Pure; never throws; reads each field once. */
export function knownGapsPath(cfg: unknown): string | null {
  try {
    if (!isPlain(cfg)) return null;
    const probes = cfg.probes;
    if (!isPlain(probes)) return null;
    const path = probes.knownGaps;
    return usablePath(path) ? path : null;
  } catch {
    return null;
  }
}

/** A line as the Known gaps check reads it: a commented line reads as fenced, and `at` is its place in the text. */
interface KnownGapsLine extends CommentableLine {
  at: number;
}

/** One Out of scope or Assumptions item: where it starts, its section, and its text. */
interface GapItem {
  at: number;
  section: string;
  text: string;
}

/** The lines as sectionTable reads them, each with its place `at`; a commented line reads as fenced and keeps `commented`. */
function knownGapsLines(text: string): KnownGapsLine[] {
  // commentedLines sets `commented` on every line, true or false.
  const marked: CommentableLine[] = commentedLines(fenced(text.normalize('NFKC').replace(INVISIBLE, ''), true));
  return marked.map((l, at) => ({ ...l, at, inFence: l.inFence || l.commented === true }));
}

/** The items of one section's lines (lesson L119): `{ at, section, text }`, dropping those that are none or name nothing. */
function knownGapsItems(body: readonly KnownGapsLine[], section: string): GapItem[] {
  const items: { at: number; lines: string[] }[] = [];
  let item: { at: number; lines: string[] } | null = null;
  let blank = false;
  const open = (l: KnownGapsLine): { at: number; lines: string[] } => {
    const made = { at: l.at, lines: [l.line] };
    items.push(made);
    return made;
  };
  for (const l of body) {
    if (l.commented) continue;
    if (l.inFence) {
      if (item) item.lines.push(l.line); else item = open(l);
    } else if (!l.line.trim() || SUB_HEADING.test(l.line)) {
      blank = true;
      if (SUB_HEADING.test(l.line)) item = null;
      continue;
    } else if (KG_MARKER.test(l.line)) {
      item = open(l);
    } else if (item && (INDENTED.test(l.line) || !blank)) {
      item.lines.push(l.line);
    } else {
      item = open(l);
    }
    blank = false;
  }
  return items.map(({ at, lines }) => ({ at, section, text: lines.join('\n') })).filter(({ text }) => {
    const key = probeKey(kgBare(text));
    return !NONE_WHERE.has(key) && /[\p{L}\p{N}]/u.test(key);
  });
}

/** The spec's criteria for the Known gaps check: id (upper case) to its read lines; the first criterion with an id wins. */
function knownGapsCriteria(lines: readonly KnownGapsLine[]): Map<string, KnownGapsLine[]> {
  const criteria = new Map<string, KnownGapsLine[]>();
  let current: KnownGapsLine[] | null = null;
  for (const l of sectionLines(lines, 'Acceptance criteria') || []) {
    if (l.commented) continue;
    const m = !l.inFence && l.line.match(CRITERION_ITEM);
    if (m) {
      // A later criterion with a kept id is read, so its lines end nothing, but it is never stored.
      current = [l];
      // CRITERION_ITEM always captures the id.
      const id = (m[1] ?? '').toUpperCase();
      if (!criteria.has(id)) criteria.set(id, current);
    } else if (current && (l.inFence || !l.line.trim() || INDENTED.test(l.line))) {
      current.push(l);
    } else {
      current = null;
    }
  }
  return criteria;
}

/** What a criterion lacks to record a limit: the path, the words Known gaps, a quote of at least 20 letters. */
function criterionLacks(lines: readonly KnownGapsLine[], path: string): string[] {
  const lacks: string[] = [];
  if (!lines.some((l) => l.line.includes(path))) lacks.push(`name ${path}`);
  if (!KNOWN_GAPS_WORDS.test(kgKey(lines.map((l) => l.line).join('\n')))) lacks.push('say Known gaps');
  if (!lines.some((l) => !l.inFence && spanBodies(l.line).some((b) => b.trim() !== path && letters(b) >= 20))) lacks.push(KG_QUOTE);
  return lacks;
}

/** An item's first eight words, from its BARE text, with ` ...` when there were more. */
function firstWords(text: string): string {
  const words = kgBare(text).trim().split(/\s+/);
  return words.slice(0, FIRST_WORDS).join(' ') + (words.length > FIRST_WORDS ? ' ...' : '');
}

const andList = (parts: readonly string[]): string | undefined => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);

/** The one problem of an item, or null when it is covered. `qualify(id)` gives what a criterion lacks, cached. */
function knownGapsProblem({ section, text }: GapItem, ids: Map<string, string>, qualify: (id: string) => string[], path: string): Probe | null {
  const key = kgKey(text);
  const opt = NO_GAP.exec(key);
  if (opt && letters(key.slice(opt.index + opt[0].length)) >= 20) return null;
  let first: string | null = null;
  for (const [run] of key.matchAll(WORD_RUN)) {
    const id = ids.get(run);
    if (id === undefined) continue;
    if (!qualify(id).length) return null;
    first = first ?? id;
  }
  const item = `The ${section} item "${firstWords(text)}"`;
  if (opt) return probe('known-gaps-no-reason', `${item} says no gap: but gives the reason in fewer than 20 letters. Give the reason in at least 20 letters, or cite an acceptance criterion that quotes the limit's Known gaps bullet. ${KNOWN_GAPS_FORMAT}`);
  if (first) return probe('known-gaps-criterion-unqualified', `${item} cites ${first}, which does not ${andList(qualify(first))}. A criterion that records a limit names ${path}, says Known gaps and quotes the bullet's text in a code span of at least 20 letters. ${KNOWN_GAPS_FORMAT}`);
  return probe('known-gaps-uncovered', `${item} records a limit with no Known gaps bullet. Cite an acceptance criterion that names ${path}, says Known gaps and quotes the bullet's text in a code span of at least 20 letters, or write no gap: and the reason in at least 20 letters. ${KNOWN_GAPS_FORMAT}`);
}

/** What missingKnownGaps gives: the first words of each item, and the problems. */
export interface KnownGapsCheck {
  items: string[];
  problems: Probe[];
}

/**
 * What stops this spec at spec-done for lesson L119: nothing unless knownGapsPath(cfg) is a path and arg.design, that
 * file's text, has a ## Known gaps heading. Pure; never throws (a throw while reading gives the silent result); takes its arguments whole.
 * arg: { spec, design }. Returns `{ items, problems }`: the first words of each Out of scope and Assumptions item, and one problem at most per item.
 */
export function missingKnownGaps(arg: unknown, cfg: unknown = DEFAULT_CONFIG): KnownGapsCheck {
  try {
    const path = knownGapsPath(cfg);
    if (path === null || !isPlain(arg)) return { items: [], problems: [] };
    const spec = arg.spec;
    const design = arg.design;
    if (typeof spec !== 'string' || typeof design !== 'string' || !sectionLines(knownGapsLines(design), 'Known gaps')) return { items: [], problems: [] };
    const lines = knownGapsLines(spec);
    const items = KNOWN_GAPS_SECTIONS.flatMap((name) => knownGapsItems(sectionLines(lines, name) || [], name)).sort((a, b) => a.at - b.at);
    const criteria = knownGapsCriteria(lines);
    const ids = new Map([...criteria.keys()].map((id) => [probeKey(id), id]));
    const lacks = new Map<string, string[]>();
    // Each id comes from criteria, so its lines are always there.
    const qualify = (id: string): string[] => {
      let found = lacks.get(id);
      if (!found) lacks.set(id, found = criterionLacks(criteria.get(id) ?? [], path));
      return found;
    };
    const problems = items.map((item) => knownGapsProblem(item, ids, qualify, path)).filter((p): p is Probe => p !== null);
    leadWith(problems, `Lesson L119: each limit a spec accepts gets a bullet under "## Known gaps" in ${path}, quoted in an acceptance criterion, or says why it is no gap.`);
    return { items: items.map((item) => firstWords(item.text)), problems };
  } catch {
    return { items: [], problems: [] };
  }
}
// ---------------------------------------------------------------- Root cause (#108)

const ROOT_CAUSE_LABELS = ['Reproduction', 'Cause', 'Why the fix removes it'];
// An item's text, as compared (probeKey) and without one trailing full stop, that says nothing.
const ROOT_CAUSE_PLACEHOLDERS = new Set(['tbd', 'todo', 'n/a', 'none', 'unknown', 'same', 'see above']);
const ROOT_CAUSE_WHY = 'A bug spec names the cause of the bug and why the planned change removes it, not only the symptom.';
const ROOT_CAUSE_SHAPE = 'The section holds three column-0 list items, each once and each saying something: "- Reproduction: <how the bug was reproduced>", "- Cause: <why it happens, in the code>" and "- Why the fix removes it: <why the planned change removes that cause>".';
const ROOT_CAUSE_FORMAT = 'See "Root cause" in .claude/agents/factory-spec.md.';

/** Does an item, the text pieces of its lines, say nothing: no letter or digit, a bare placeholder, or filler? */
function rootCauseEmpty(pieces: readonly string[]): boolean {
  const key = probeKey(pieces.join(' '));
  return !NEW_PROBE.test(key) || ROOT_CAUSE_PLACEHOLDERS.has(key.replace(/\.$/, ''));
}

/**
 * The labelled items of a spec's first "## <heading>" section (#108, #482): null when the spec has no such section,
 * else a Map from each of labels to its items, each item the text pieces of its lines. A label line is a column-0 `-`
 * or `*`, spaces or tabs, then the label (any letter case) between optional bold marks, and a colon. Read as
 * sectionTable reads a spec: a commented line counts as fenced, so it is neither a heading nor a label line; a fence's
 * opening line and a commented line are skipped.
 */
function labelledItems(spec: string, heading: string, labels: readonly string[]): Map<string, string[][]> | null {
  const pattern = new RegExp(`^[-*][ \\t]+(?:\\*\\*)?(${labels.join('|')})(?:\\*\\*)?:(?:\\*\\*)?`, 'i');
  const byKey = new Map(labels.map((label) => [label.toLowerCase(), label]));
  const marked: CommentableLine[] = commentedLines(fenced(spec.normalize('NFKC').replace(INVISIBLE, ''), true));
  const lines = marked.map((l) => (l.commented ? { ...l, inFence: true } : l));
  const body = sectionLines(lines, heading);
  if (!body) return null;
  const items = new Map(labels.map((label): [string, string[][]] => [label, []]));
  let open: string[] | null = null;
  for (const l of body) {
    if (l.opens || l.commented) continue;
    const label = l.inFence ? null : l.line.match(pattern);
    if (label) {
      open = [l.line.slice(label[0].length)];
      // The pattern matches only one of labels, in any letter case, so its own list is always there.
      items.get(byKey.get((label[1] ?? '').toLowerCase()) ?? '')?.push(open);
    } else if (!l.inFence && LIST_ITEM.test(l.line)) open = null;
    else open?.push(l.line);
  }
  return items;
}

/** The problems of one labelled section's items: a label missing, given twice or saying nothing, each under its rule prefix. */
function labelProblems(items: Map<string, string[][]>, heading: string, rule: string, format: string, shape: string): Probe[] {
  return [...items].flatMap(([label, found]) => {
    const [only] = found;
    if (!only) return [probe(`${rule}-part-missing`, `The "## ${heading}" section has no "- ${label}:" item. ${shape} ${format}`)];
    if (found.length > 1) return [probe(`${rule}-part-twice`, `The "## ${heading}" section has ${found.length} "- ${label}:" items; give it exactly one. ${format}`)];
    if (rootCauseEmpty(only)) return [probe(`${rule}-part-empty`, `The "- ${label}:" item of the "## ${heading}" section says nothing: write what it asks for, not an empty text, a bare <placeholder> or one of TBD, TODO, n/a, none, unknown, same or see above. ${format}`)];
    return [];
  });
}

/** What stops a bug spec at spec-done (#108): a readable "## Root cause" section with its Reproduction, Cause and Why the fix removes it items, once each and not empty. Nothing for any type but 'bug'. Pure; takes its arguments whole. */
export function missingRootCause(spec: unknown, type: unknown): ProbeCheck {
  if (type !== 'bug') return { problems: [] };
  const missing = { problems: [probe('root-cause-missing', `${ROOT_CAUSE_WHY} Add a "## Root cause" section. ${ROOT_CAUSE_SHAPE} ${ROOT_CAUSE_FORMAT}`)] };
  if (typeof spec !== 'string') return missing;
  const items = labelledItems(spec, 'Root cause', ROOT_CAUSE_LABELS);
  if (!items) return missing;
  const problems = labelProblems(items, 'Root cause', 'root-cause', ROOT_CAUSE_FORMAT, ROOT_CAUSE_SHAPE);
  leadWith(problems, ROOT_CAUSE_WHY);
  return { problems };
}

// ---------------------------------------------------------------- Lens questions (#482)

/**
 * The questions a spec answers for each reviewer lens that looks at a job, before it is built (#482): the section's
 * heading, its labels, and why the lens asks. A job routed to one of these reviewers (job.reviewers) has its spec
 * answer them, so a gap the reviewer would find after the build is found at the spec. Fixed text, in this order.
 */
export const LENS_QUESTIONS = Object.freeze({
  security: Object.freeze({
    heading: 'Security lens',
    labels: Object.freeze(['Who may call it', 'Untrusted input', 'Secrets']),
    asks: Object.freeze([
      'who may call or trigger what this job adds or changes, and what stops anyone else',
      'which input comes from outside the program (a user, a request, a file, another service) and how the plan checks it',
      'which credentials, tokens or keys it reads, stores or logs, and how they stay out of logs, errors and the repository',
    ]),
  }),
  privacy: Object.freeze({
    heading: 'Privacy lens',
    labels: Object.freeze(['Personal data', 'Where it goes', 'How long it is kept']),
    asks: Object.freeze([
      'which personal data it reads or stores (names, emails, addresses, identifiers, anything that points to a person)',
      'where that data goes: logs, error messages, files, other services, analytics',
      'how long it is kept and how it is deleted',
    ]),
  }),
  architecture: Object.freeze({
    heading: 'Architecture lens',
    labels: Object.freeze(['Boundary crossed', 'Owner of new state', 'Dependency direction']),
    asks: Object.freeze([
      'which module or service boundary the change crosses, and through which interface',
      'which module owns each piece of new state, and who else may write it',
      'which new dependencies it adds between modules, and that they point the way the codebase already does',
    ]),
  }),
});

/** A reviewer lens a spec answers questions for: a key of LENS_QUESTIONS. */
export type Lens = keyof typeof LENS_QUESTIONS;

const isLens = (name: string): name is Lens => Object.hasOwn(LENS_QUESTIONS, name);

/** The lenses (keys of LENS_QUESTIONS) a job's reviewers include, in LENS_QUESTIONS order; [] for anything else. Each reviewer is a name or a { name } entry. */
export function specLenses(reviewers: unknown): Lens[] {
  if (!Array.isArray(reviewers)) return [];
  const names = new Set(reviewers.map((r: unknown) => (typeof r === 'string' ? r : isPlain(r) ? r.name : null)));
  return Object.keys(LENS_QUESTIONS).filter((lens): lens is Lens => isLens(lens) && names.has(lens));
}

const LENS_WHY = 'This job goes to the {lens} reviewer, so its spec answers that lens\'s questions before the build, where a gap costs least.';
const LENS_FORMAT = 'See "Lens questions" in .claude/agents/factory-spec.md.';
const lensShape = ({ heading, labels }: { heading: string; labels: readonly string[] }): string => `The "## ${heading}" section holds ${labels.length} column-0 list items, each once and each saying something: ${labels.map((l) => `"- ${l}: ..."`).join(', ')}. Where one does not apply, say why in a sentence; a bare "none" or "n/a" says nothing.`;

/**
 * What stops a spec at spec-done when its job goes to the security, privacy or architecture reviewer (#482): for each
 * such lens (specLenses), a readable "## <Lens> lens" section with every label of LENS_QUESTIONS once and not empty, read
 * as missingRootCause reads its section. Nothing when no such reviewer looks at the job. Code checks the shape only;
 * the spec check judges the answers. Pure; never throws.
 */
export function missingLensAnswers(spec: unknown, reviewers: unknown): ProbeCheck {
  try {
    const problems = specLenses(reviewers).flatMap((lens) => {
      const q = LENS_QUESTIONS[lens];
      const why = LENS_WHY.replace('{lens}', lens);
      const items = typeof spec === 'string' ? labelledItems(spec, q.heading, q.labels) : null;
      if (!items) return [probe(`${lens}-lens-missing`, `${why} Add a "## ${q.heading}" section. ${lensShape(q)} ${LENS_FORMAT}`)];
      const found = labelProblems(items, q.heading, `${lens}-lens`, LENS_FORMAT, lensShape(q));
      leadWith(found, why);
      return found;
    });
    return { problems };
  } catch {
    return { problems: [] };
  }
}


// ---------------------------------------------------------------- budget basis (lesson L3) and closed spans (lesson L37)

const BUDGET_WORDS = /\b(?:maxDiffLines|diff budget|line budget)\b/i;
const IGNORE_PATHS = /\b(?:slop\.)?ignorePaths\b/;
// Words that leave files out of a count. A line that also names slop.generated states the real basis, and passes.
const LEAVES_OUT = /\b(?:do(?:es)? not count|do(?:es)?n['’]t count|not count(?:ed|ing)|left out|leaves? out|excluded?|minus)\b/i;

/**
 * What stops a spec for lesson L3: a line outside code blocks that names the diff budget and slop.ignorePaths, says files
 * are left out of a count, and does not name slop.generated. The budget counts every changed file except slop.generated
 * paths; ignorePaths only exempts files from slop rules.
 * Pure; never throws.
 */
export function missingBudgetBasis(spec: unknown): ProbeCheck {
  if (typeof spec !== 'string') return { problems: [] };
  const lines = fenced(spec, true);
  const problems = lines.flatMap((l, i) => (!l.inFence && IGNORE_PATHS.test(l.line) && BUDGET_WORDS.test(l.line) && LEAVES_OUT.test(l.line) && !/\bgenerated\b/.test(l.line)
    ? [probe('budget-basis', `Line ${i + 1} counts the diff budget with slop.ignorePaths: the diff budget counts every changed file except slop.generated paths; slop.ignorePaths only exempts files from slop rules. Count the budget as scanDiff does.`)]
    : []));
  return { problems };
}

/**
 * What stops a spec for lesson L37: a criterion line (`- [ ] AC<n>`) with a backtick run that no run of the same length
 * closes on that line, paired as spanRanges pairs them. A tool call can decode a backslash-n to a real line break and
 * split a code literal across two lines. Pure; never throws.
 */
export function missingClosedSpans(spec: unknown): ProbeCheck {
  if (typeof spec !== 'string') return { problems: [] };
  const problems: Probe[] = [];
  spec.split(/\r?\n/).forEach((text, i) => {
    const id = /^\s*[-*] \[[ xX]\] (AC\d+)\b/.exec(text)?.[1];
    if (!id) return;
    // A run inside a span (a single backtick within a double-backtick span) is text, not an opener.
    const spans = spanRanges(text);
    const loose = [...text.matchAll(/`+/g)].some((m) => !spans.some((s) => m.index >= s.at && m.index < s.end));
    if (loose) problems.push(probe('criterion-span-unclosed', `${id} (line ${i + 1}) opens a code span it does not close on the same line: a literal line break may have split it. Keep each code span on one line; write a line break inside code as \\n.`));
  });
  return { problems };
}

// ---------------------------------------------------------------- fixtures written out (lesson L104) and fresh test names (lesson L121)

// A fixture name: upper case, digits and underscores, at least three characters, with a digit or an underscore or at
// least five characters, so short words such as JSON or HTTP in a code span are not taken for fixtures.
const FIXTURE_NAME = /^[A-Z][A-Z0-9_]{2,}$/;
const fixtureLike = (name: string): boolean => FIXTURE_NAME.test(name) && !/^AC\d+$/.test(name) && (/[\d_]/.test(name) || name.length >= 5) && !FIXTURE_WORDS.has(name);
const FIXTURE_WORDS = new Set(['RESULT', 'README', 'LICENSE', 'CHANGELOG', 'AGENTS', 'CLAUDE', 'LESSONS', 'DESIGN', 'CONTEXT', 'CONSTRAINTS', 'NEXT', 'TRACKING', 'DONE', 'BLOCKED', 'FAILED', 'PASSED', 'SKIPPED', 'RAN_BOTH', 'TODO', 'FIXME']);

/** A unit of a spec section that cites names: its id (a criterion's, or what it is) and its text. */
interface CitingUnit {
  id: string;
  text: string;
}

/**
 * What stops a spec for lesson L104: a fixture that two or more units (an acceptance criterion, with its continuation
 * lines, or a Boundary probes row) cite by name in a code span, but that no fenced block in the spec writes out. A block
 * is a fixture's when the last non-blank line above its fence is the name alone, as a heading, in bold or a code span,
 * or followed by a colon. `defined(name)` says whether the repository already defines the name (a test constant, say),
 * which exempts it. Pure apart from `defined`; never throws.
 */
export function missingFixtures(spec: unknown, defined: (name: string) => unknown = () => false): ProbeCheck {
  if (typeof spec !== 'string') return { problems: [] };
  const lines = fenced(spec, true);
  const written = new Set<string>();
  lines.forEach((l, i) => {
    if (!l.opens) return;
    let j = i - 1;
    while (j >= 0 && !lines[j]?.line.trim()) j--;
    const above = lines[j];
    if (j < 0 || !above || above.inFence) return;
    const head = above.line.replace(/^#+\s*/, '').replace(/[*`:]/g, '').trim();
    if (FIXTURE_NAME.test(head)) written.add(head);
  });
  // Each citing unit: an acceptance criterion (its item and the lines up to the next item) or one Boundary probes row.
  const units: CitingUnit[] = [];
  let unit: CitingUnit | null = null;
  let section = '';
  for (const l of lines) {
    if (l.inFence) continue;
    const heading = /^##\s+(.*?)\s*$/.exec(l.line);
    // Group 1 always takes part in a match.
    if (heading) { section = (heading[1] ?? '').toLowerCase(); unit = null; continue; }
    if (section === 'acceptance criteria') {
      const id = CRITERION_ITEM.exec(l.line)?.[1];
      if (id) units.push(unit = { id: id.toUpperCase(), text: l.line });
      else if (unit) unit.text += `\n${l.line}`;
    } else if (section === 'boundary probes' && l.line.trimStart().startsWith('|')) {
      units.push({ id: 'a Boundary probes row', text: l.line });
    }
  }
  const citers = new Map<string, string[]>();
  for (const u of units) {
    for (const s of spanRanges(u.text.replace(/\n/g, ' '))) {
      const name = s.body.trim();
      if (!fixtureLike(name)) continue;
      let ids = citers.get(name);
      if (!ids) citers.set(name, ids = []);
      if (!ids.includes(u.id)) ids.push(u.id);
    }
  }
  const problems: Probe[] = [];
  for (const [name, ids] of citers) {
    if (ids.length < 2 || written.has(name)) continue;
    let known = false;
    try { known = Boolean(defined(name)); } catch { /* an unreadable repository exempts nothing */ }
    if (!known) problems.push(probe('fixture-not-written', `Fixture ${name} is cited by ${ids.join(', ')} but not written out in full under its name: put the name alone on the line above a fenced block holding the whole fixture (title, every section, blank lines), and let the rows state only what they change in it.`));
  }
  return { problems };
}

/**
 * What stops a spec for lesson L121: a top-level `const` a fenced block of the spec declares that a test file the spec
 * names already declares, which would be a SyntaxError. `files` is [{ path, text }] of the test files the spec names
 * (paths under test/). A block line identical to the file's own line is a quote of existing code, not a new name.
 * Pure; never throws.
 */
export function missingFreshTestNames(spec: unknown, files: unknown = []): ProbeCheck {
  if (typeof spec !== 'string' || !Array.isArray(files)) return { problems: [] };
  const declared = new Map<string, string>();
  for (const l of fenced(spec, true)) {
    const name = l.inFence && !l.opens ? /^const ([A-Za-z_$][\w$]*)\s*=/.exec(l.line)?.[1] : null;
    if (name && !declared.has(name)) declared.set(name, l.line.trim());
  }
  const problems: Probe[] = [];
  const list: unknown[] = files;
  for (const f of list) {
    if (!isObject(f)) continue;
    const path = f.path;
    if (typeof path !== 'string') continue;
    const text = f.text;
    if (typeof text !== 'string') continue;
    text.split(/\r?\n/).forEach((line, i) => {
      const name = /^const ([A-Za-z_$][\w$]*)[ =]/.exec(line)?.[1];
      if (name && declared.has(name) && declared.get(name) !== line.trim()) {
        problems.push(probe('test-name-taken', `${path} already declares const ${name} at line ${i + 1}; rename the spec's ${name}, since a second top-level const is a SyntaxError.`));
      }
    });
  }
  return { problems };
}

/**
 * The files a spec's first "## Tests that change" section names (#486): each code span in it, outside code blocks and
 * HTML comments, that reads as a relative file path (a slash or a dot, no spaces), with a trailing `:line` or
 * `:from-to` dropped, each once, in order. [] for anything but a string, or a spec without the section.
 */
export function testImpactFiles(spec: unknown): string[] {
  if (typeof spec !== 'string') return [];
  const marked: CommentableLine[] = commentedLines(fenced(spec.normalize('NFKC').replace(INVISIBLE, ''), true));
  const lines = marked.map((l) => (l.commented ? { ...l, inFence: true } : l));
  const body = sectionLines(lines, 'Tests that change');
  if (!body) return [];
  const paths = body.filter((l) => !l.inFence).flatMap((l) => codeSpans(l.line))
    .map((span) => span.body.trim().replace(/:\d+(?:-\d+)?$/, '').replace(/^\.\//, ''))
    .filter((p) => p && !/\s/.test(p) && /[/.]/.test(p));
  return [...new Set(paths)];
}

/** The test files a spec names (`test/...` paths ending in .mjs, .js, .cjs or .ts), each once, in order. */
export function specTestPaths(spec: unknown): string[] {
  if (typeof spec !== 'string') return [];
  return [...new Set([...spec.matchAll(/(?<![\w./-])test\/[\w./-]+\.(?:mjs|cjs|js|ts)\b/g)].map((m) => m[0]))];
}

// ---------------------------------------------------------------- risks a Plan names (lessons L87, L113, L96)

/** The text of the spec's named `## ` sections outside code blocks, joined; '' when none is there. */
function sectionsText(lines: readonly FencedLine[], names: readonly string[]): string {
  const out: string[] = [];
  let keep = false;
  for (const l of lines) {
    const heading = !l.inFence && /^##\s+(.*?)\s*$/.exec(l.line);
    // Group 1 always takes part in a match.
    if (heading) { keep = names.includes((heading[1] ?? '').toLowerCase()); continue; }
    if (keep && !l.inFence) out.push(l.line);
  }
  return out.join('\n');
}

/** What a risk's `answered` reads: the acceptance criteria's text and the Boundary probes section's text. */
interface RiskFacts {
  criteria: string;
  probes: string;
}

/** One risk a Plan can name: what raises it, what answers it, and the message when nothing does. */
interface Risk {
  lesson: string;
  rule: string;
  where: string[];
  found: (text: string) => string | undefined;
  answered: (facts: RiskFacts, hit: string) => boolean;
  message: (words: string) => string;
}

// Each risk: what in the Plan (or the criteria, or the I/O trace) raises it, and what the spec must then state. `found`
// gives the words that raised it, for the message; `answered` reads the criteria and the Boundary probes rows.
const RISKS: Risk[] = [
  {
    lesson: 'L87', rule: 'overlap-unstated', where: ['plan', 'i/o trace'],
    found: (text) => text.match(/\brenameSync\b|\.tmp\b|\.lock\b|\bopenSync\([^)]*['"]wx['"]/)?.[0],
    answered: ({ criteria }) => /\b(?:second run|two runs|same moment|at the same time|concurrent(?:ly)?|at once)\b/i.test(criteria) && /\b(?:pid|process id|unique|per run|differs?|random)\b/i.test(criteria),
    message: (w) => `The Plan writes through ${w}, but no acceptance criterion says what a second run of the same command does at the same moment and how its temporary or lock name differs per run (for example, with the process id).`,
  },
  {
    lesson: 'L113', rule: 'token-rows-missing', where: ['plan', 'acceptance criteria'],
    // Words that say a reader cuts text up, not a token in the sense of a credential.
    found: (text) => text.match(/\b(?:tokeni[sz](?:es?|er|ing)|word boundar(?:y|ies)|lex(?:es|er|ing)|split(?:s|ting)? (?:it |the text |each line )?(?:in)?to (?:words|tokens))\b/i)?.[0],
    answered: ({ probes }) => [/\\t|\btab\b/i, /\\r(?!\\n)|\blone CR\b|\bcarriage return\b/i, /\\u00a0|no-break space|\bNBSP\b/i, /\bunpaired\b|\bunclosed\b|\bunbalanced\b/i].every((re) => re.test(probes)),
    message: (w) => `The spec's reader cuts text into words or tokens ("${w}"), so its ## Boundary probes needs rows whose input holds a tab, a lone CR and a no-break space between two words, and a row with an unpaired delimiter.`,
  },
  {
    lesson: 'L96', rule: 'round-trip-missing', where: ['plan'],
    found: (text) => text.match(/\b(?:job|lessons)\.json\b[^\n]*\b(?:new|adds?|stores?)\b[^\n]*\b(?:field|key)\b|\b(?:new|adds?|stores?)\b[^\n]*\b(?:field|key)\b[^\n]*\b(?:job|lessons)\.json\b/i)?.[0],
    answered: ({ criteria }) => /\bround[- ]trip\b/i.test(criteria),
    message: () => 'The Plan adds a stored field to job.json or lessons.json: a criterion must state the round trip for every writer path (the reader applied to what each writer stored deep-equals what was stored, with the caller\'s cfg passed).',
  },
];

/**
 * What stops a spec for the risks its Plan names: a write through a temporary or lock file with no criterion for a second
 * run at the same moment (L87), a reader that cuts text into tokens with no Boundary probes rows for odd whitespace and an
 * unpaired delimiter (L113), and a new stored field with no round-trip criterion (L96). Pure; never throws.
 */
export function missingRiskCriteria(spec: unknown): ProbeCheck {
  if (typeof spec !== 'string') return { problems: [] };
  const lines = fenced(spec, true);
  const facts = { criteria: sectionsText(lines, ['acceptance criteria']), probes: sectionsText(lines, ['boundary probes']) };
  const problems: Probe[] = [];
  for (const risk of RISKS) {
    const hit = risk.found(sectionsText(lines, risk.where));
    if (hit && !risk.answered(facts, hit)) problems.push(probe(risk.rule, `Lesson ${risk.lesson}: ${risk.message(hit)}`));
  }
  return { problems };
}

// ---------------------------------------------------------------- hostile values behind a never-throws claim (lessons L120, L101)

const ANY_VALUE = /\bany (?:value|input|argument)\b/i;
const THROWING_GETTER = /\b(?:getter|get\(\)|toString|valueOf)\b[^|\n]*\bthrow/i;
// A whole-call fallback promised when a read inside the call throws.
const WHOLE_FALLBACK = /\b(?:if|when) (?:a(?:ny)?|one) (?:field|property|key|getter)(?: read)? throws\b/i;

/**
 * What stops a spec for lessons L120 and L101, when probes.throwClaims is set: a criterion that a function never throws
 * for any value with no Symbol() input and no throwing getter or toString in it or in ## Boundary probes (a criterion
 * may narrow the claim to any JSON value instead), and a whole-call fallback promised when a field read throws with no
 * Boundary probes row built with Object.defineProperty and a throwing getter, and no row where a helper catches its own
 * throw. Pure; never throws.
 */
export function missingHostileValues(spec: unknown, cfg: unknown = DEFAULT_CONFIG): ProbeCheck {
  const phrases = throwClaimList(cfg);
  if (typeof spec !== 'string' || !phrases.length) return { problems: [] };
  const lines = fenced(spec, true);
  const probesText = sectionsText(lines, ['boundary probes']);
  const problems: Probe[] = [];
  const items: CitingUnit[] = [];
  let item: CitingUnit | null = null;
  let inCriteria = false;
  for (const l of lines) {
    if (l.inFence) continue;
    const heading = /^##\s+(.*?)\s*$/.exec(l.line);
    // Group 1 always takes part in a match.
    if (heading) { inCriteria = (heading[1] ?? '').toLowerCase() === 'acceptance criteria'; item = null; continue; }
    if (!inCriteria) continue;
    const id = CRITERION_ITEM.exec(l.line)?.[1];
    if (id) items.push(item = { id: id.toUpperCase(), text: l.line });
    else if (item) item.text += ` ${l.line}`;
  }
  for (const c of items) {
    const claim = holdsClaim(c.text.toLowerCase(), phrases) && ANY_VALUE.test(c.text) && !/\bany JSON value\b/i.test(c.text);
    const where = `${c.text}\n${probesText}`;
    if (claim && !(/\bSymbol\(/.test(where) && THROWING_GETTER.test(where))) {
      problems.push(probe('any-value-unprobed', `Lesson L120: ${c.id} says a function never throws for any value, but neither it nor ## Boundary probes gives a Symbol() input and an object whose getter or toString throws. Add both, or narrow the claim to any JSON value.`));
    }
  }
  const claimed = sectionsText(lines, ['acceptance criteria', 'plan']);
  if (WHOLE_FALLBACK.test(claimed) && !(/\bdefineProperty\b/.test(probesText) && THROWING_GETTER.test(probesText) && /\bcatch(?:es)?\b/i.test(probesText))) {
    problems.push(probe('fallback-unprobed', 'Lesson L101: whole-call fallback claimed but no ## Boundary probes row puts a throwing getter (built with Object.defineProperty) behind a helper that catches: add a row expecting the fallback, and a row where a helper the function calls catches its own throw.'));
  }
  return { problems };
}

// ---------------------------------------------------------------- what a spec pins (lessons L52, L116, L107, L106, L50, L70)

const CRITERION_ID = /\bAC\d+[a-z]?\b/;

/** The units of the spec's named `## ` section outside code blocks: list items and table rows with their continuation lines. */
function sectionUnits(lines: readonly FencedLine[], name: string): { text: string }[] {
  const units: { text: string }[] = [];
  let unit: { text: string } | null = null;
  let keep = false;
  for (const l of lines) {
    if (l.inFence) continue;
    const heading = /^##\s+(.*?)\s*$/.exec(l.line);
    // Group 1 always takes part in a match.
    if (heading) { keep = (heading[1] ?? '').toLowerCase() === name; unit = null; continue; }
    if (!keep) continue;
    if (!l.line.trim()) { unit = null; continue; }
    if (/^\s*(?:[-*]|\d+[.)])\s|^\s*\|/.test(l.line) || !unit) units.push(unit = { text: l.line });
    else unit.text += ` ${l.line.trim()}`;
  }
  return units;
}

const isSeparator = (row: string): boolean => /^\s*\|[\s|:-]+\|?\s*$/.test(row);
// A meaning change: the Plan or a criterion says what a field, fact or label now means, counts or holds.
const MEANING_CHANGE = /\b(?:now (?:means|counts|holds|lists|includes|covers)|(?:changes?|redefines?) (?:the |its )?(?:meaning|semantics)|no longer (?:means|counts|holds|lists|includes|covers))\b/i;
const LIST_RETURN = /`([A-Za-z_$][\w$]*)\([^`]*\)`[^.\n]*\b(?:returns?|renders?|gives) (?:an? )?(?:array|list)\b/gi;

/**
 * What stops a spec for six habits of a spec that pins its rules (each a rule of its own):
 * - L52 `rival-unpinned`: a "## Decisions that are hard to reverse" row whose Chosen and Rejected cells both call a
 *   function in a code span (one method over another) cites no criterion that tells the two methods apart.
 * - L116 `restated-uncited`: a quoted message of 30 or more characters a criterion pins, restated in a Plan step, a
 *   Decisions row or an I/O trace step that cites no criterion.
 * - L107 `list-shape-missing`: a function the Plan or a criterion says returns or renders a list, with no criterion
 *   naming it that states the order, the result for no items, and two items with their separator.
 * - L106 `comment-impact-missing`: a Plan or criterion that changes what something means, with no criterion naming the
 *   doc comment that must change.
 * - L50 `reader-reuse-missing`: a Plan that reads items under a Markdown heading (sectionLines, list items under a
 *   heading) without naming fenced(text, true), commentedLines and grillItems as what it reuses or departs from.
 * - L70 `red-probe-unlisted`: a Boundary probes row that calls a function the Plan adds and the base does not export
 *   (`baseExports`, a Set; null skips the rule), when Plan step 1 does not list it among the red tests.
 * Pure; never throws.
 */
export function missingSpecPins(spec: unknown, baseExports: unknown = null): ProbeCheck {
  if (typeof spec !== 'string') return { problems: [] };
  const lines = fenced(spec, true);
  const criteria = sectionUnits(lines, 'acceptance criteria').filter((u) => CRITERION_ID.test(u.text));
  const plan = sectionUnits(lines, 'plan');
  const decisions = sectionUnits(lines, 'decisions that are hard to reverse');
  const planText = plan.map((u) => u.text).join('\n');
  const claimed = `${planText}\n${criteria.map((u) => u.text).join('\n')}`;
  const problems: Probe[] = [];

  const rows = decisions.filter((u) => u.text.trimStart().startsWith('|'));
  const top = rows[0];
  const head = top ? tableCells(top.text).map((c) => c.toLowerCase()) : [];
  const rejected = head.findIndex((c) => c.startsWith('rejected'));
  const chosen = head.findIndex((c) => c.startsWith('chosen') || c.startsWith('choice'));
  // A method picked over a method: both cells call a function in a code span.
  const calls = (cell = ''): boolean => /`[A-Za-z_$][\w$.]*\([^`]*\)`/.test(cell);
  if (rejected >= 0 && chosen >= 0) {
    rows.slice(1).filter((r) => !isSeparator(r.text)).forEach((r, i) => {
      const cells = tableCells(r.text);
      const cell = cells[rejected] ?? '';
      if (calls(cell) && calls(cells[chosen]) && !CRITERION_ID.test(r.text)) {
        problems.push(probe('rival-unpinned', `Lesson L52: Decisions row ${i + 1} rejects ${cell.slice(0, 60)} but names no criterion it would fail: cite an AC whose fixture the chosen and rejected methods decide differently, with both values stated.`));
      }
    });
  }

  const pinned = new Map<string, string>();
  // Each criterion holds an id, and group 1 always takes part in a match.
  for (const c of criteria) for (const m of c.text.matchAll(/"([^"]{30,})"/g)) pinned.set(m[1] ?? '', c.text.match(CRITERION_ID)?.[0] ?? '');
  const restating: [string, { text: string }[]][] = [['Plan', plan], ['Decisions', decisions], ['I/O trace', sectionUnits(lines, 'i/o trace')]];
  for (const [section, units] of restating) {
    for (const u of units) {
      if (CRITERION_ID.test(u.text)) continue;
      const hit = [...pinned].find(([value]) => u.text.includes(value));
      if (hit) problems.push(probe('restated-uncited', `Lesson L116: a ${section} line restates "${hit[0].slice(0, 50)}", which ${hit[1]} pins, without citing it: cite ${hit[1]} instead, so the two cannot drift apart.`));
    }
  }

  const shapes: [RegExp, string][] = [[/\border\b|\bsorted\b|\bfirst\b/i, 'its order'], [/\bempty\b|\bno items\b|\b0 items\b|\[\]/i, 'its result for no items'], [/\btwo\b|\b2 items\b|\bseparat/i, 'two items with the separator']];
  // Group 1 always takes part in a match.
  for (const name of new Set([...claimed.matchAll(LIST_RETURN)].map((m) => m[1] ?? ''))) {
    const said = criteria.filter((c) => c.text.includes(name)).map((c) => c.text).join(' ');
    const missing = shapes.filter(([re]) => !re.test(said)).map(([, what]) => what);
    if (missing.length) problems.push(probe('list-shape-missing', `Lesson L107: ${name} returns or renders a list, but no criterion naming it states ${missing.join(', ')}.`));
  }

  const meaning = claimed.match(MEANING_CHANGE);
  if (meaning && !criteria.some((c) => /\bcomment\b/i.test(c.text))) {
    problems.push(probe('comment-impact-missing', `Lesson L106: the spec changes what something means ("${meaning[0]}"): grep the code for doc comments naming it and give each one's new text in a criterion.`));
  }

  if (/\bsectionLines\b|\b(?:list )?items under (?:the |a |its |each )?(?:`?#|heading)/i.test(planText) && !['fenced(', 'commentedLines', 'grillItems'].every((n) => spec.includes(n))) {
    problems.push(probe('reader-reuse-missing', 'Lesson L50: the Plan reads items under a Markdown heading: name fenced(text, true), commentedLines and grillItems\' continuation and blank-line rule as what it reuses, or say in a Decisions row why it departs from each.'));
  }

  if (baseExports instanceof Set) {
    const stepOne = plan.find((u) => /^\s*1[.)]\s/.test(u.text))?.text ?? '';
    // Group 1 always takes part in a match.
    const planned = new Set([...planText.matchAll(/\b([A-Za-z_$][\w$]*)\(/g)].map((m) => m[1] ?? ''));
    for (const row of sectionUnits(lines, 'boundary probes').filter((u) => u.text.trimStart().startsWith('|') && !isSeparator(u.text))) {
      for (const name of new Set([...row.text.matchAll(/\b([A-Za-z_$][\w$]*)\(/g)].map((m) => m[1] ?? ''))) {
        if (planned.has(name) && !baseExports.has(name) && !stepOne.includes(name)) {
          problems.push(probe('red-probe-unlisted', `Lesson L70: a Boundary probes row uses ${name}, which the base does not export yet, so it is red before the fix; list it in Plan step 1's red set.`));
        }
      }
    }
  }
  return { problems };
}

/** The names a core.mts source exports: `export function|const|class <name>` and each name of an `export { ... }` list. */
export function exportedNames(source: unknown): Set<string> | null {
  if (typeof source !== 'string') return null;
  // Group 1 always takes part in a match, and a split always has a last piece.
  const names = new Set([...source.matchAll(/^export (?:async )?(?:function\*?|const|let|class) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1] ?? ''));
  for (const block of source.matchAll(/^export \{([^}]*)\}/gm)) for (const n of (block[1] ?? '').split(',')) if (n.trim()) names.add(n.trim().split(/\s+as\s+/).pop() ?? '');
  return names;
}

// ---------------------------------------------------------------- spec size (#471)

const SIZE_KEYS = ['budget', 'ceiling'] as const;

/** The spec size limits, in bytes of UTF-8. */
export interface SpecSizeLimits {
  budget: number;
  ceiling: number;
}

/**
 * The spec size limits of the config, in bytes of UTF-8.
 * Requires: cfg anything.
 * Ensures: returns `{ budget, ceiling }`: cfg.specSize's own positive safe integers, else DEFAULT_CONFIG's (32000 and
 * 64000); a ceiling below the budget is raised to it. Never throws.
 */
export function specSizeLimits(cfg: unknown): SpecSizeLimits {
  const own: Record<string, unknown> = isPlain(cfg) && isPlain(cfg.specSize) ? cfg.specSize : {};
  // countable: a positive safe integer.
  const read = (k: typeof SIZE_KEYS[number]): number => {
    const v = own[k];
    return countable(v) ? v : DEFAULT_CONFIG.specSize[k];
  };
  const budget = read('budget');
  return { budget, ceiling: Math.max(budget, read('ceiling')) };
}

/**
 * The problems of cfg.specSize, for the config check.
 * Ensures: [] when cfg is not a plain object, specSize is undefined, or it is a plain object whose budget and ceiling
 * are each absent or a positive safe integer with the ceiling not below the budget; else one string per problem.
 * Never throws.
 */
export function specSizeConfigProblems(cfg: unknown): string[] {
  if (!isPlain(cfg) || cfg.specSize === undefined) return [];
  const size = cfg.specSize;
  if (!isPlain(size)) return ['specSize must be an object with budget and ceiling in bytes.'];
  const problems = SIZE_KEYS.filter((k) => size[k] !== undefined && !countable(size[k]))
    .map((k) => `specSize.${k} must be a positive whole number of bytes (it is ${JSON.stringify(size[k]).replace(LINE_BREAKERS, ' ')}).`);
  const { budget, ceiling } = size;
  if (!problems.length && typeof budget === 'number' && typeof ceiling === 'number' && Number.isSafeInteger(budget) && Number.isSafeInteger(ceiling) && ceiling < budget) problems.push(`specSize.ceiling (${ceiling}) must not be below specSize.budget (${budget}).`);
  return problems;
}

/** One `## ` section of a spec and its size in bytes of UTF-8. */
export interface SpecSizeSection {
  title: string;
  bytes: number;
}

/** What specSize gives. */
export interface SpecSize extends SpecSizeLimits {
  bytes: number;
  over: boolean;
  sections: SpecSizeSection[];
  problems: Probe[];
}

/**
 * How big a spec is against the size limits, and where its bytes are, for spec-done (#471). Every later stage reads the
 * spec whole, so its size is paid again by the spec check, the builder and each reviewer.
 * Requires: spec the text of spec.md; cfg the config.
 * Ensures: returns `{ bytes, budget, ceiling, over, sections, problems }`. bytes counts UTF-8. over is true when bytes
 * exceed the budget. sections lists each `## ` section (text before the first is `(top)`) as `{ title, bytes }`, largest
 * first, ties in document order. problems holds one `spec-over-ceiling` probe when bytes exceed the ceiling, naming
 * the largest sections, else none. A non-string spec gives bytes 0 and no problems. Never throws.
 */
export function specSize(spec: unknown, cfg: unknown): SpecSize {
  const { budget, ceiling } = specSizeLimits(cfg);
  if (typeof spec !== 'string') return { bytes: 0, budget, ceiling, over: false, sections: [], problems: [] };
  const sections: (SpecSizeSection & { at: number })[] = [];
  let current = { title: '(top)', bytes: 0, at: 0 };
  for (const l of fenced(spec, true)) {
    const m = !l.inFence && /^## +(.+?)\s*$/.exec(l.line);
    if (m) {
      sections.push(current);
      // Group 1 always takes part in a match.
      current = { title: m[1] ?? '', bytes: 0, at: sections.length };
    }
    current.bytes += Buffer.byteLength(l.line, 'utf8') + 1;
  }
  sections.push(current);
  const bytes = Buffer.byteLength(spec, 'utf8');
  const ranked = sections.filter((s) => s.bytes > 0).sort((a, b) => b.bytes - a.bytes || a.at - b.at).map(({ title, bytes: n }) => ({ title, bytes: n }));
  const largest = ranked.slice(0, 3).map((s) => `${s.title} ${s.bytes}`).join(', ');
  const problems = bytes > ceiling
    ? [probe('spec-over-ceiling', `spec.md is ${bytes} bytes, over the ${ceiling}-byte ceiling (specSize.ceiling; the budget is ${budget}). Every later stage reads it whole. Cut it: state each criterion and decision once, do not restate the issue, the design or code the context pack shows, and keep probes and tables to the rows a criterion needs. Largest sections: ${largest}.`)]
    : [];
  return { bytes, budget, ceiling, over: bytes > budget, sections: ranked, problems };
}

// ---------------------------------------------------------------- claims about another tool (lesson L68)

const TOOL_CLAIM_SECTIONS = ['acceptance criteria', 'decisions that are hard to reverse', 'assumptions'];
const TOOL_PROBES = 'tool probes';
// The verbs of a claim about what a tool does with an input. Not after a hyphen, so `git rev-parse` is no claim.
const TOOL_VERB = '(?<![-\\w])(?:accepts?|rejects?|parses?|renders?|treats?)(?![-\\w])';
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The tool names of cfg.probes.tools, lower-cased and each once; the default list when the setting is missing. */
export function toolProbeNames(cfg: unknown = DEFAULT_CONFIG): string[] {
  try {
    const probes = dig(cfg, 'probes');
    const raw = isPlain(probes) && Object.hasOwn(probes, 'tools') ? probes.tools : DEFAULT_CONFIG.probes.tools;
    return [...new Set(stringList(raw).map((t) => t.trim().toLowerCase()).filter(Boolean))];
  } catch {
    return [];
  }
}

/**
 * What stops a spec for lesson L68: a criterion, a "## Decisions that are hard to reverse" row or an Assumption that
 * claims how another tool treats an input ("mermaid accepts ...", "GitHub renders ...": a name from probes.tools, then
 * accepts, rejects, parses, renders or treats within the same sentence, outside code spans) needs a row in a
 * "## Tool probes" table that names the tool and holds the command that was run in a code span, and its output in a
 * second code span or the words "no answer" (the tool could not be run, so the spec check asks a person). One problem
 * per tool, rule `tool-claim-unrun`. Requires: nothing. Ensures: never throws; `[]` problems for a spec without claims.
 */
export function missingToolProbes(spec: unknown, cfg: unknown = DEFAULT_CONFIG): ProbeCheck {
  try {
    if (typeof spec !== 'string') return { problems: [] };
    const tools = toolProbeNames(cfg);
    if (!tools.length) return { problems: [] };
    const lines = fenced(spec, true);
    const claimText = TOOL_CLAIM_SECTIONS.flatMap((s) => sectionUnits(lines, s)).map((u) => u.text.replace(/`[^`\n]*`/g, ' ')).join('\n');
    const rows = sectionUnits(lines, TOOL_PROBES).filter((u) => u.text.trimStart().startsWith('|') && !isSeparator(u.text));
    const probed = (tool: string): boolean => rows.slice(1).some((r) => {
      const spans = r.text.match(/`[^`\n]+`/g) ?? [];
      return r.text.toLowerCase().includes(tool) && spans.length >= 1 && (spans.length >= 2 || /\bno answer\b/i.test(r.text));
    });
    const problems: Probe[] = [];
    for (const tool of tools) {
      const claim = new RegExp(`(?<![\\w-])${escapeRe(tool)}(?![\\w-])[^.\\n|]{0,50}?${TOOL_VERB}`, 'i').exec(claimText);
      if (!claim || probed(tool)) continue;
      problems.push(probe('tool-claim-unrun', `Lesson L68: the spec claims how ${tool} treats an input ("${claim[0].replace(/\s+/g, ' ').trim().slice(0, 70)}") without running it. Run the real tool on each input the claim covers and add a row to a "## Tool probes" table (| Tool | Command | Output |) naming ${tool}, with the command in a code span and its output in another; if it cannot be run, write "no answer" in the Output cell so the spec check asks a person.`));
    }
    return { problems };
  } catch {
    return { problems: [] };
  }
}

// A research note id (factory/memory/notes.json) or an http(s) source, as a spec check cites what answers a probe.
const NOTE_ID = /(?<![\w-])N([1-9]\d*)(?![\w-])/g;
const SOURCE_URL = /\bhttps?:\/\/[^\s)`<>|]+/i;

/**
 * What keeps job.mjs grill from accepting a spec check that let a "## Tool probes" row of spec.md whose Output says
 * `no answer` pass with nobody asked (#508, lesson L68). For each such row's tool, grill-<n>.md needs a question under
 * "## Questions for a human" whose Needs a human marker is yes and that names the tool, or a line under
 * "## Claims checked" that names the tool and cites what answers it: a research note id (`N<n>`, one of `noteIds`
 * when that is a list) or an http(s) source. One problem per tool, rule `tool-probe-unanswered`; messages name the
 * file by `file` only. Pure; never throws; [] when the spec has no such row.
 * arg: { spec, text, file, noteIds }
 */
export function unansweredToolProbes(arg: unknown): Probe[] {
  try {
    if (!isPlain(arg) || typeof arg.spec !== 'string') return [];
    const file = typeof arg.file === 'string' ? arg.file : 'the spec check file';
    const text = typeof arg.text === 'string' ? arg.text : '';
    const known = Array.isArray(arg.noteIds) ? new Set(arg.noteIds.filter((id: unknown): id is string => typeof id === 'string')) : null;
    const rows = sectionUnits(fenced(arg.spec, true), TOOL_PROBES).filter((u) => u.text.trimStart().startsWith('|') && !isSeparator(u.text)).slice(1);
    const tools: string[] = [];
    for (const r of rows) {
      // The first cell names the tool and the last holds the output; a pipe inside the command only adds cells between.
      const cells = r.text.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      // At least three cells, so the first and the last are there.
      if (cells.length < 3 || !/\bno answer\b/i.test(cells[cells.length - 1] ?? '')) continue;
      const tool = (cells[0] ?? '').replace(/[`*]/g, '').trim().toLowerCase();
      if (tool && !tools.includes(tool)) tools.push(tool);
    }
    if (!tools.length) return [];
    const names = (s: string, tool: string): boolean => new RegExp(`(?<![\\w-])${escapeRe(tool)}(?![\\w-])`, 'i').test(s);
    const asked = parseGrill(text).items.filter((i) => i.section === 'question' && i.needsHuman === true);
    const claims = sectionUnits(fenced(text, true), 'claims checked').map((u) => u.text);
    const cites = (line: string): boolean => SOURCE_URL.test(line) || [...line.matchAll(NOTE_ID)].some((m) => !known || known.has(`N${m[1]}`));
    return tools.filter((tool) => !asked.some((i) => names(i.quote, tool)) && !claims.some((c) => names(c, tool) && cites(c)))
      .map((tool) => probe('tool-probe-unanswered', `Lesson L68: the "## Tool probes" row of spec.md for ${tool} says no answer, and ${file} neither asks a person about it nor names what answers it. Put the row's command in one question under "## Questions for a human" with **Needs a human:** yes, or, when a research note or a source settles the claim, add a line under "## Claims checked" that names ${tool} and that note's id (N<n>) or the source's URL.`));
  } catch {
    return [];
  }
}
