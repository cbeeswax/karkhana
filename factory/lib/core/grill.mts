// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { LINE_BREAKERS } from './base.mts';
import { DEFAULT_CONFIG } from './config.mts';
import { matchesAny } from './paths.mts';
import {
  listedEarlierItems,
} from './memory/index.mts';
import {
  TABLE_REASONS,
  namesSomething,
  parseBoundaryProbes,
  probe,
  ruleAnchors,
  specSectionDiff,
  tokensOf,
  touchedSections,
} from './spec/index.mts';
import {
  LESSON_RESULTS,
  missingProbesBeyond,
} from './context/index.mts';
import { ascendingUnique, countable, dig, isOneOf, isPlain, lookup, timeOf } from './values.mts';
import { fenced, itemEvidence, letters, noteItems, sectionLines, specCriteria } from './markdown.mts';
import { autoAnswerCount } from './history.mts';
import { WHERE_LINE, textCitations } from './citations.mts';
import { NEW_PROBE, probeKey, sectionTable, sectionTableRows } from './tables.mts';
import { MARKS, grillFormatProblems, grillItemId, markerValue, parseGrill, repeatsValue } from './grill-file.mts';
import { SCOPE_ERROR, SCOPE_RULES } from './spec-scope.mts';
import { planReviewAhead } from './plan-review.mts';
import type { Citation } from './citations.mts';
import type { Config } from './config-types.mts';
import type { FencedLine } from './markdown.mts';
import type { GrillSection, ParsedGrill } from './grill-file.mts';
import type { Probe, RuleAnchors, SectionChange, TouchedSection } from './spec/index.mts';
import type { ScopeRule } from './spec-scope.mts';
import type { TableRow } from './tables.mts';
import type { Job } from './types.mts';

// ---------------------------------------------------------------- spec check files: lessons and sections

/** A lesson the brief lists as waiting for a check: its id, and its text when it has one. */
interface WaitingLesson {
  id: string;
  text?: unknown;
}

/**
 * What stops grill-<n>.md for the lessons waiting for a check that the job's brief carries: one problem `{ rule, message }`
 * at most per waiting id, in `waiting` order. [] when none is waiting. Never throws; takes its argument whole.
 * arg: { text, file, result: 'clear' | 'revise' | 'ask', waiting: [{ id, text }] }
 */
export function missingLessonRows(arg: unknown): Probe[] {
  if (!isPlain(arg) || !Array.isArray(arg.waiting)) return [];
  const given: readonly unknown[] = arg.waiting;
  const waiting = given.filter((w): w is WaitingLesson => isPlain(w) && typeof w.id === 'string');
  if (!waiting.length) return [];
  const file = typeof arg.file === 'string' ? arg.file : 'the spec check file';
  const rows = sectionTableRows(typeof arg.text === 'string' ? arg.text : '', 'Lessons waiting for a check', 'lesson|result|reason');
  return waiting.flatMap(({ id, text }) => {
    const mine = rows.get(probeKey(id)) || [];
    const [first] = mine;
    if (!first) {
      return [probe('lesson-row-missing', `${file} has no row for lesson ${id} in its "## Lessons waiting for a check" table (header | Lesson | Result | Reason |, then |---|---|---|). Add "| ${id} | met, gap or not applicable | why, in at least 20 letters |". The lesson says: ${typeof text === 'string' ? text : ''}`)];
    }
    if (mine.length > 1) return [probe('lesson-row-repeated', `${file} has ${mine.length} rows for lesson ${id}; give it exactly one.`)];
    const { cells, line } = first;
    const result = probeKey(cells[1] ?? '');
    if (cells.length !== 3 || !isOneOf(LESSON_RESULTS, result) || letters(cells[2] ?? '') < 20) {
      return [probe('lesson-row-unreadable', `The row for lesson ${id} in ${file} cannot be read: Result must be met, gap or not applicable, and Reason needs at least 20 letters. The row is: ${line}`)];
    }
    if (result === 'gap' && arg.result === 'clear') {
      return [probe('lesson-gap-cleared', `${file} says lesson ${id} is a gap, but the result is clear. Record the gap under "## Gaps the spec writer should close" with --result revise, or answer met or not applicable.`)];
    }
    return [];
  });
}

const SPEC_CHECK_FILE = 'the spec check file';
const SECTIONS_HOW = 'Write it as | Section | Checked | Raised |, then |---|---|---|, then one row per spec section this round read (step 11 of .claude/agents/factory-grill.md).';

/**
 * What keeps job.mjs grill from accepting grill-<n>.md for want of a readable "## Sections checked" table, for every
 * result: a list of `{ rule, message }` problems, [] when the table has rows and each has three cells that name
 * something (namesSomething). Messages name the file by `file` only. Pure; never throws, and a throw while reading
 * refuses the file as missing; takes its argument whole.
 * arg: { text, file }
 */
export function missingSectionsChecked(arg: unknown): Probe[] {
  const missing = (file: string): Probe[] => [probe('sections-checked-missing', `${file} has no "## Sections checked" table outside a code block or HTML comment. ${SECTIONS_HOW}`)];
  try {
    const plain = isPlain(arg);
    const text = plain ? arg.text : undefined;
    const name = plain ? arg.file : undefined;
    const file = typeof name === 'string' ? name : SPEC_CHECK_FILE;
    const { state, line, rows } = sectionTable(typeof text === 'string' ? text : '', 'Sections checked', 'section|checked|raised');
    if (state === 'no-section' || state === 'no-table') return missing(file);
    if (state !== 'ok') {
      return [probe('sections-checked-unreadable', `The "## Sections checked" table in ${file} cannot be read: ${TABLE_REASONS[state](line)}. ${SECTIONS_HOW}`)];
    }
    // sectionTable groups rows by their first cell; every row counts here, in table order.
    const all = [...rows.values()].flat().sort((a, b) => a.at - b.at);
    if (!all.length) return [probe('sections-checked-empty', `The "## Sections checked" table in ${file} has no rows. ${SECTIONS_HOW}`)];
    return all.filter(({ cells }) => cells.length !== 3 || !cells.every(namesSomething)).map(({ line: row }) => probe('sections-checked-row-unreadable',
      `A row of the "## Sections checked" table in ${file} cannot be read: it needs exactly three cells, and Section, Checked and Raised each need a letter or digit and must not be only TBD or a bare <placeholder> (write none in Raised when the section raised nothing). The row is: ${row}`));
  } catch {
    return missing(SPEC_CHECK_FILE);
  }
}

// An earlier item's id as compared (probeKey): `q<round>.<n>` or `g<round>.<n>`, no leading zeros.
const EARLIER_ID = /^([qg])([1-9]\d*)\.([1-9]\d*)$/;

/** How grill-<n>.md answers the earlier items: its problems, and the ids it leaves open and closes, in row order. */
export interface EarlierGapAnswers {
  problems: Probe[];
  open: string[];
  closed: string[];
}

/**
 * How grill-<n>.md answers the earlier spec check items its brief lists, in its "## Earlier gaps" table:
 * `{ problems, open, closed }`. Every listed id (listedEarlierItems) needs exactly one readable row; an id of a round
 * the brief says could not be read is read but not required; any other row is unknown. A `no` row is `open`, and is a
 * problem with `result` exactly 'clear'. `open` and `closed` hold canonical ids in row order, filled even when there
 * are problems. Pure; never throws; takes its argument whole.
 * arg: { text, file, result: 'clear' | 'revise' | 'ask', earlier: earlierGrillItems' result }
 */
export function earlierGapAnswers(arg: unknown): EarlierGapAnswers {
  const empty: EarlierGapAnswers = { problems: [], open: [], closed: [] };
  try {
    if (!isPlain(arg)) return empty;
    const { items, unreadable } = listedEarlierItems(arg.earlier);
    if (!items.length && !unreadable.length) return empty;
    const file = typeof arg.file === 'string' ? arg.file : 'the spec check file';
    const required = items.map((i) => i.id);
    const rows = sectionTableRows(typeof arg.text === 'string' ? arg.text : '', 'Earlier gaps', 'gap|closed|where');
    // Required ids first, in listed order; then each other key in the order of its first row. `id` null is unknown.
    const groups = new Map<string, { id: string | null; rows: TableRow[] }>(required.map((id) => [probeKey(id), { id, rows: [] }]));
    for (const [key, list] of rows) {
      const group = groups.get(key);
      if (group) {
        group.rows = list;
        continue;
      }
      const m = EARLIER_ID.exec(key);
      const round = Number(m?.[2]);
      const n = Number(m?.[3]);
      const accepted = Number.isSafeInteger(round) && Number.isSafeInteger(n) && unreadable.includes(round);
      groups.set(key, { id: m && accepted ? `${(m[1] ?? '').toUpperCase()}${round}.${n}` : null, rows: list });
    }
    const problems: Probe[] = [];
    const answered: Record<'yes' | 'no', { id: string; at: number }[]> = { yes: [], no: [] };
    for (const { id, rows: mine } of groups.values()) {
      if (id === null) {
        problems.push(probe('earlier-gap-row-unknown', `${file} has a row in its "## Earlier gaps" table for an id brief-grill.md does not list: ${mine[0]?.line}. The ids it lists are ${required.join(', ') || 'none'}.`));
        continue;
      }
      // Only a required id can have no rows: an accepted one exists because of its row.
      const [first] = mine;
      if (!first) {
        problems.push(probe('earlier-gap-row-missing', `${file} has no row for ${id} in its "## Earlier gaps" table (header | Gap | Closed | Where |, then |---|---|---|). Add "| ${id} | yes or no | the spec line or section that closes it |": brief-grill.md lists ${id} under "## Earlier spec check items".`));
        continue;
      }
      if (mine.length > 1) {
        problems.push(probe('earlier-gap-row-repeated', `${file} has ${mine.length} rows for ${id} in its "## Earlier gaps" table; give it exactly one.`));
        continue;
      }
      const { cells, line, at } = first;
      const closed = probeKey(cells[1] ?? '');
      if (cells.length !== 3 || (closed !== 'yes' && closed !== 'no') || (closed === 'yes' && !NEW_PROBE.test(probeKey(cells[2] ?? '')))) {
        problems.push(probe('earlier-gap-row-unreadable', `The row for ${id} in ${file} cannot be read: Closed must be yes or no, and a yes needs a Where that names the spec line or section that closes it. The row is: ${line}`));
        continue;
      }
      // A no row stays open with clear too (the spec's Boundary probes row); the problem keeps job.mjs from using it.
      if (closed === 'no' && arg.result === 'clear') {
        problems.push(probe('earlier-gap-open-cleared', `${file} says ${id} is not closed, but the result is clear. Use --result revise (or ask, when it needs a human), or answer yes with the spec line or section that closes it.`));
      }
      answered[closed].push({ id, at });
    }
    const inRowOrder = (list: { id: string; at: number }[]): string[] => list.sort((a, b) => a.at - b.at).map((a) => a.id);
    return { problems, open: inRowOrder(answered.no), closed: inRowOrder(answered.yes) };
  } catch {
    return empty;
  }
}

const CITE_HOW = 'Cite a committed file in backticks (`path/to/file`, or `./name` at the root), or write "Verified by hand: <how>".';

/** A build check problem: a rule, its message, and the criterion it is about when it is about one. */
export interface BuildProblem extends Probe {
  criterion?: string;
}

/** How a criterion stands in the build note. */
export type CriterionStatus = 'missing' | 'not-met' | 'unproven' | 'proven' | 'by-hand';

/** One criterion as checkBuildNote reads the build note for it. */
export interface CriterionRow {
  id: string;
  text: string;
  status: CriterionStatus;
  files: string[];
  byHand: string | null;
}

/** What checkBuildNote reads: spec.md and build-<round>.md (null when absent), the committed files, the round and the diff. */
export interface BuildNoteInput {
  spec?: unknown;
  note?: unknown;
  files?: readonly string[];
  round?: unknown;
  diff?: unknown;
}

/** What checkBuildNote gives: the problems, a row per criterion, the rule anchors, and whether the spec has Boundary probes. */
export interface BuildNoteCheck {
  problems: BuildProblem[];
  rows: CriterionRow[];
  anchors: RuleAnchors;
  specProbes: boolean;
}

/** A build has something to prove only when spec.md exists and has a criterion. Null, or the problem that stops the gate. */
export function checkSpecCriteria(spec: unknown): Probe | null {
  if (typeof spec !== 'string') return { rule: 'spec-missing', message: 'spec.md is missing from the job folder, so the build has nothing to prove.' };
  if (!specCriteria(spec).size) return { rule: 'no-criteria', message: 'spec.md has no numbered acceptance criteria (a "## Acceptance criteria" section with items AC1, AC2, …), so the build has nothing to prove.' };
  return null;
}

/**
 * Does the builder's note account for every acceptance criterion with evidence that exists?
 * spec: spec.md text, or null when absent. note: build-<round>.md text, or null when missing.
 * files: the branch's committed files, repository-relative with forward slashes. round: used in messages.
 * diff: the branch's diff, for the rule anchors it names (lesson L10).
 */
export function checkBuildNote({ spec, note, files = [], round, diff = '' }: BuildNoteInput, cfg: unknown = DEFAULT_CONFIG): BuildNoteCheck {
  const text = typeof spec === 'string' ? spec : '';
  const probes = { anchors: ruleAnchors({ spec: text, diff }, cfg), specProbes: parseBoundaryProbes(text) !== null };
  const specProblem = checkSpecCriteria(spec);
  if (specProblem) return { problems: [specProblem], rows: [], ...probes };
  const criteria = specCriteria(spec);
  const ids = [...criteria.keys()];
  const said = (id: string): string => criteria.get(id) ?? '';
  const missingRows = (): CriterionRow[] => ids.map((id) => ({ id, text: said(id), status: 'missing', files: [], byHand: null }));
  if (note === null || note === undefined) {
    return { problems: [{ rule: 'build-note-missing', message: `build-${round}.md is missing. Write it in the format in the builder instructions.` }], rows: missingRows(), ...probes };
  }
  const beyond = missingProbesBeyond({ spec, text: note, file: `build-${round}.md`, diff }, cfg);
  const section = sectionLines(fenced(note, true), 'Acceptance criteria');
  if (!section) {
    return { problems: [{ rule: 'criteria-section-missing', message: `build-${round}.md has no "## Acceptance criteria" section. Add a "## Acceptance criteria" section with one item for each of ${ids.join(', ')}.` }, ...beyond], rows: missingRows(), ...probes };
  }
  const items = noteItems(section);
  const have = new Set(files);
  const exists = (path: string): boolean => (path.endsWith('/') ? files.some((f) => f.startsWith(path)) : have.has(path));
  const problems: BuildProblem[] = [];
  const rows = ids.map((id): CriterionRow => {
    const text = said(id);
    const mine = items.filter((i) => i.id === id);
    if (!mine.length) {
      problems.push({ rule: 'criterion-unaccounted', message: `${id} has no item in the build note. The spec says: "${text.slice(0, 120)}" Give each criterion its own item; "AC7 to AC10" or "AC11, AC12" counts only for the first id.`, criterion: id });
      return { id, text, status: 'missing', files: [], byHand: null };
    }
    const { cites, how, shortHow, notMet } = itemEvidence(mine);
    if (notMet) {
      problems.push({ rule: 'criterion-not-met', message: `${id} is marked not met. Meet it and cite its evidence; the gate does not pass a criterion that is not met.`, criterion: id });
      return { id, text, status: 'not-met', files: cites, byHand: how };
    }
    const absent = cites.filter((p) => !exists(p));
    for (const p of absent) problems.push({ rule: 'cited-file-missing', message: `${id} cites \`${p}\`, which is not a committed file. Commit it, or cite the right path.`, criterion: id });
    const none = !cites.length && !how;
    if (none) problems.push({ rule: 'no-evidence', message: `${id} has no evidence${shortHow ? ': its "Verified by hand" how needs at least 20 letters' : ''}. ${CITE_HOW}`, criterion: id });
    return { id, text, status: absent.length || none ? 'unproven' : cites.length ? 'proven' : 'by-hand', files: cites, byHand: how };
  });
  for (const id of new Set(items.map((i) => i.id))) {
    if (!criteria.has(id)) problems.push({ rule: 'unknown-criterion', message: `${id} in the build note is not a criterion in the spec. The spec's criteria are ${ids.join(', ')}.`, criterion: id });
  }
  return { problems: [...problems, ...beyond], rows, ...probes };
}

/** What renderEvidence reads: checkBuildNote's result. */
export interface EvidenceInput {
  problems: readonly Probe[];
  rows: readonly CriterionRow[];
  anchors?: RuleAnchors | null;
  specProbes?: boolean;
}

/** The "## Acceptance criteria evidence" section of gate-<round>.md. */
export function renderEvidence({ problems, rows, anchors, specProbes }: EvidenceInput, round: unknown): string {
  const fired = ([['the spec', anchors?.spec], ['the diff', anchors?.diff]] as const)
    .flatMap(([where, a]): [string, readonly string[]][] => (a?.length ? [[where, a]] : []));
  const probeLine = fired.length ? `Rule anchors (lesson L10): ${fired.map(([where, a]) => `${a.join(', ')} from ${where}`).join('; ')}.${anchors?.diff.length && !specProbes ? ' The spec has no Boundary probes section.' : ''}` : '';
  const cell = (s: unknown): string => String(s).replace(/\|/g, '\\|').replace(LINE_BREAKERS, ' ');
  const evidence = (r: CriterionRow): string => (r.files.length ? r.files.map((f) => `\`${f}\``).join(', ') : r.byHand ? `by hand: ${r.byHand}` : '-');
  const body = problems.some((p) => p.rule === 'build-note-missing') ? [`build-${round}.md is missing, so no criterion is accounted for.`]
    : rows.length ? ['| Criterion | Status | Evidence |\n|---|---|---|', ...rows.map((r) => `| ${cell(r.id)} | ${r.status} | ${cell(evidence(r))} |`)] : [];
  const list = problems.map((p) => `- ${p.message}`).join('\n');
  return ['## Acceptance criteria evidence', ...[body.join('\n'), probeLine, list].filter(Boolean).flatMap((part) => ['', part])].join('\n');
}

/** PASS or FAIL ending a review's first "# " line outside a fence, lower-cased, or null. Trailing white space and `*`
 * are dropped by a loop walking back from the line's end, so the time is linear in the line's length. */
export function headingVerdict(lines: readonly FencedLine[]): string | null {
  const line = lines.find((l) => !l.inFence && l.line.startsWith('# '))?.line;
  if (!line) return null;
  let end = line.length;
  while (end > 0 && /[\s*]/.test(line.charAt(end - 1))) end--;
  return /\b(PASS|FAIL)$/i.exec(line.slice(0, end))?.[1]?.toLowerCase() ?? null;
}

/** What is wrong with recording `verdict` ('pass' or 'fail') for this review file. Empty means it may be recorded. */
export function checkReview(text: unknown, verdict: unknown): Probe[] {
  const lines = fenced(text);
  const problems: Probe[] = [];
  const word = headingVerdict(lines);
  if (!word) problems.push({ rule: 'heading-without-verdict', message: 'The review\'s first "# " heading must end in PASS or FAIL.' });
  else if (word !== verdict) problems.push({ rule: 'verdict-contradicts-heading', message: `The review's heading says ${word.toUpperCase()}, but the verdict being recorded is ${verdict}.` });
  const checked = sectionLines(lines, 'What I checked');
  if (!checked || !checked.some((l) => !l.line.startsWith('RESULT:') && /[A-Za-z]/.test(l.line))) {
    problems.push({ rule: 'nothing-checked', message: 'The review has no "## What I checked" section with anything in it. Say what was read and run.' });
  }
  if (verdict !== 'fail') return problems;
  const findings = reviewFindings(text);
  if (!findings.length) problems.push({ rule: 'fail-without-findings', message: 'A FAIL review needs at least one finding under "## Findings": a "### " heading with a "Repeats:" line.' });
  for (const f of findings) {
    if (f.repeats === null) problems.push({ rule: 'finding-without-repeats', message: `Finding ${f.n} under "## Findings" has no readable "Repeats:" marker (yes or no).` });
  }
  return problems;
}

// A finding's marker line (REVIEW_CONTRACT.md): `- **Repeats:** no`, `**Repeats**: yes, <note>` or `Repeats: no`.
const REPEATS_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*Repeats:\*\*|\*\*Repeats\*\*:|Repeats:)(.*)$/i;

/** One finding as reviewWalk reads it. */
interface WalkedFinding {
  title: string;
  lines: string[];
  values: string[];
  citations: Citation[];
}

/**
 * The one walk of a review's findings: each column-0 `### ` line outside a fence in its first `## Findings` section
 * starts one, which holds its lines (fenced ones included), its `Repeats:` values and its `Where:` citations (both
 * read outside fences only).
 */
function reviewWalk(text: unknown): WalkedFinding[] {
  const found: WalkedFinding[] = [];
  for (const { line, inFence } of sectionLines(fenced(text), 'Findings') || []) {
    if (!inFence && line.startsWith('### ')) found.push({ title: line.slice(4).trim(), lines: [], values: [], citations: [] });
    const f = found.at(-1);
    if (!f) continue;
    f.lines.push(line);
    if (inFence) continue;
    const repeats = REPEATS_LINE.exec(line);
    if (repeats) f.values.push(markerValue(repeats[1] ?? ''));
    const where = WHERE_LINE.exec(line);
    if (where) for (const c of textCitations(where[1] ?? '')) f.citations.push(c);
  }
  return found;
}

/** One finding of a review: its number from 1 and what its `Repeats:` marker lines say. */
export interface ReviewFinding {
  n: number;
  repeats: boolean | null;
}

/** One finding of a review in full: its number, title, text and citations. */
export interface ReviewFindingDetail {
  n: number;
  title: string;
  text: string;
  citations: Citation[];
}

/**
 * The findings of a review file (reviewWalk), numbered from 1, with what each one's `Repeats:` marker lines say
 * (repeatsValue). Pure; never throws.
 */
export function reviewFindings(text: unknown): ReviewFinding[] {
  return reviewWalk(text).map((f, i) => ({ n: i + 1, repeats: repeatsValue(f.values) }));
}

/** Each finding of a review file (reviewWalk), with reviewFindings' `n`: `title` (the `### ` line's text, trimmed), `text` (its
 * lines, trailing blank ones dropped, joined with LF) and `citations` (from its `Where:` lines outside fences). Never throws. */
export function reviewFindingDetails(text: unknown): ReviewFindingDetail[] {
  try {
    if (typeof text !== 'string') return [];
    return reviewWalk(text).map((f, i) => {
      let end = f.lines.length;
      while (end > 0 && !f.lines[end - 1]?.trim()) end--;
      return { n: i + 1, title: f.title, text: f.lines.slice(0, end).join('\n'), citations: f.citations };
    });
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- the spec check's recommended answers

/**
 * The spec rounds whose grill file still counts as earlier: the round of every job.specSignatures record below
 * job.specRound, deduplicated and ascending. The stall brake reads the same records, so the two always agree.
 * Pure; never throws; [] for anything unreadable.
 */
export function countedSpecRounds(job: unknown): number[] {
  try {
    if (!isPlain(job) || !countable(job.specRound) || !Array.isArray(job.specSignatures)) return [];
    const below = job.specRound;
    const records: readonly unknown[] = job.specSignatures;
    return ascendingUnique(records.filter(isPlain).map((s) => s.round).filter((r): r is number => countable(r) && r < below));
  } catch {
    return [];
  }
}

/** One item of an earlier round's grill file, with its id and where it came from. */
export interface EarlierGrillItem {
  id: string | null;
  round: number;
  file: string;
  section: GrillSection;
  n: number;
  quote: string;
  needsHuman: boolean | null;
  repeats: boolean | null;
}

/** What earlierGrillItems gives: the counted rounds, their items, and the rounds whose file could not be read. */
export interface EarlierGrillItems {
  rounds: number[];
  items: EarlierGrillItem[];
  unreadable: number[];
}

/**
 * Every item of every round countedSpecRounds(job) names, with its id. `texts` maps a round to its grill-<r>.md text
 * (own keys only); a counted round without a string goes in `unreadable`. Pure; never throws.
 */
export function earlierGrillItems(job: unknown, texts: unknown): EarlierGrillItems {
  try {
    const rounds = countedSpecRounds(job);
    const items: EarlierGrillItem[] = [];
    const unreadable: number[] = [];
    for (const round of rounds) {
      const text = isPlain(texts) && Object.hasOwn(texts, round) ? texts[round] : null;
      if (typeof text !== 'string') {
        unreadable.push(round);
        continue;
      }
      for (const { section, n, quote, needsHuman, repeats } of parseGrill(text).items) {
        items.push({ id: grillItemId({ round, section, n }), round, file: `grill-${round}.md`, section, n, quote, needsHuman, repeats });
      }
    }
    return { rounds, items, unreadable };
  } catch {
    return { rounds: [], items: [], unreadable: [] };
  }
}

// Two subjects restate each other when both have REASK_MIN_TOKENS or more distinct word tokens and share at least
// REASK_SHARE[0] / REASK_SHARE[1] of their union (compared in integers), or both have fewer and the same set.
const REASK_MIN_TOKENS = 4;
const REASK_SHARE = [4, 5] as const;
// A criterion id an item's subject names, standing alone, in any case.
const CRITERION_ID = /(?<![\p{L}\p{N}_])AC\d+[a-z]?(?![\p{L}\p{N}_])/giu;
const SETTLED_HOWS = ['accepted', 'answered'] as const;

/** shared / union of two distinct-token sets when they restate each other, else 0. */
function restateScore(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  const union = a.size + b.size - shared;
  if (!union) return 0;
  const big = a.size >= REASK_MIN_TOKENS && b.size >= REASK_MIN_TOKENS;
  const small = a.size < REASK_MIN_TOKENS && b.size < REASK_MIN_TOKENS;
  const match = big ? REASK_SHARE[1] * shared >= REASK_SHARE[0] * union : small && shared === union;
  return match ? shared / union : 0;
}

/** Each criterion's first line, whitespace runs collapsed; null for a spec that is not a string. */
const criterionLines = (spec: unknown): Map<string, string> | null => (typeof spec === 'string'
  ? new Map([...specCriteria(spec)].map(([id, line]) => [id, line.replace(/\s+/g, ' ').trim()]))
  : null);

/** A subject as compared: its distinct word tokens and the criterion ids it names. */
interface Subject {
  tokens: Set<string>;
  ids: string[];
}

/** The subject as compared: its distinct word tokens and the criterion ids it names. */
const subjectOf = (subject: string): Subject => ({ tokens: new Set(tokensOf(subject)), ids: [...subject.matchAll(CRITERION_ID)].map((m) => m[0].toUpperCase()) });

/** An item of this round that restates an item an earlier settled round closed, and how closely. */
export interface RestatedItem {
  id: string | null;
  restates: string | null;
  score: number;
}

/**
 * The items of the spec check file `text` (spec round `round`) that restate an item an earlier settled round closed:
 * `[{ id, restates, score }]` in parseGrill item order, at most one per new item, `score` being shared / union.
 * input: `{ round, text, settled, earlier, specs, spec, open }`: `settled` is job.settledSpecRounds (`{ round, how }`
 * records; 'accepted' settles every item of its round, 'answered' only its questions); `earlier` and `specs` map a
 * round to its grill-<r>.md and spec-<r>.md text (own keys only); `spec` is spec.md now; `open` the ids the
 * "## Earlier gaps" table marks no, which are never compared. An item naming a criterion whose first line changed
 * since its round, or that cannot be compared, is not counted. Best score wins, then the earliest round, then item
 * order. Pure; never throws: anything unreadable, or any throw, gives [].
 */
export function restatedSettledItems(arg: unknown): RestatedItem[] {
  try {
    if (!isPlain(arg)) return [];
    const { round, text, settled, earlier, specs, spec, open } = arg;
    if (typeof round !== 'number' || !Number.isSafeInteger(round) || round < 2) return [];
    // Each settled round below this one, as 'accepted' when any of its records is.
    const how = new Map<number, typeof SETTLED_HOWS[number]>();
    const records: readonly unknown[] = Array.isArray(settled) ? settled : [];
    for (const record of records) {
      if (!isPlain(record)) continue;
      const { round: r, how: h } = record;
      if (typeof r === 'number' && Number.isSafeInteger(r) && r >= 1 && r < round && isOneOf(SETTLED_HOWS, h) && how.get(r) !== 'accepted') how.set(r, h);
    }
    const own = (map: unknown, r: number): unknown => (isPlain(map) && Object.hasOwn(map, r) ? map[r] : undefined);
    // Every snapshot is read once, before any matching, so a throw anywhere gives [] whatever the subjects name.
    const rounds = [...how.keys()].sort((a, b) => a - b).map((r) => ({ r, grill: own(earlier, r), spec: own(specs, r) }));
    const given: readonly unknown[] = Array.isArray(open) ? open : [];
    const openIds = given.filter((o): o is string => typeof o === 'string');
    if (typeof text !== 'string') return [];
    const now = criterionLines(spec);
    const candidates: (Subject & { id: string | null; lines: Map<string, string> | null })[] = [];
    for (const { r, grill, spec: then } of rounds) {
      if (typeof grill !== 'string') continue;
      const lines = criterionLines(then);
      for (const { section, n, subject } of parseGrill(grill).items) {
        const id = grillItemId({ round: r, section, n });
        if ((id !== null && openIds.includes(id)) || (how.get(r) === 'answered' && section !== 'question')) continue;
        candidates.push({ id, lines, ...subjectOf(subject) });
      }
    }
    // Unchanged when no id is named, or each named id has the same first line then and now (absent from both counts).
    const unchanged = (ids: readonly string[], then: Map<string, string> | null): boolean => !ids.length || (then !== null && now !== null && ids.every((id) => then.get(id) === now.get(id)));
    const hits: RestatedItem[] = [];
    for (const { section, n, subject } of parseGrill(text).items) {
      const mine = subjectOf(subject);
      let best: { restates: string | null; score: number } | null = null;
      for (const c of candidates) {
        const score = restateScore(mine.tokens, c.tokens);
        if (score > (best?.score ?? 0) && unchanged([...mine.ids, ...c.ids], c.lines)) best = { restates: c.id, score };
      }
      if (best) hits.push({ id: grillItemId({ round, section, n }), ...best });
    }
    return hits;
  } catch {
    return [];
  }
}

const HUMAN_FEEDBACK_KINDS = ['human-answer', 'human-correction'] as const;

/**
 * Whether a human gave feedback since the previous spec check began: 'gave', 'unknown' when the history or the
 * mistakes cannot tell, or null. Every feedback records a human mistake; accepting the recommendations records none.
 */
function feedbackSince(history: unknown, mistakes: unknown): 'gave' | 'unknown' | null {
  const entries: readonly unknown[] = Array.isArray(history) ? history : [];
  const grills = entries.filter((h): h is Record<string, unknown> => isPlain(h) && h.stage === 'grill');
  const start = grills.length >= 2 ? timeOf(grills.at(-2)?.at) : NaN;
  let unknown = Number.isNaN(start) || !(mistakes === undefined || Array.isArray(mistakes));
  const recorded: readonly unknown[] = Array.isArray(mistakes) ? mistakes : [];
  for (const m of recorded) {
    if (!isPlain(m) || !isOneOf(HUMAN_FEEDBACK_KINDS, m.kind)) continue;
    const at = timeOf(m.at);
    if (Number.isNaN(at)) unknown = true;
    else if (at >= start) return 'gave';
  }
  return unknown ? 'unknown' : null;
}

/** One reason decideSpecScope reads the whole spec: its rule and what it found. */
export interface ScopeReason {
  rule: ScopeRule;
  detail: string;
}

/** How much of the spec a round 2+ spec check reads, and why. */
export interface SpecScope {
  round: number;
  since: number;
  read: 'sections' | 'full';
  reasons: ScopeReason[];
  fraction: { unmatched: number; larger: number } | null;
  threshold: number | null;
  changed: SectionChange[];
  touched: TouchedSection[];
}

/**
 * How much of the spec a round 2+ spec check reads: `{ round, since, read, reasons, fraction, threshold, changed,
 * touched }`, read being 'sections' (only the changed and touched sections) or 'full' with every reason found.
 * input: `{ job, previous, current, designBefore, designNow }`, each text a string, null when its file does not
 * exist, or anything else when it could not be read (spec-<since>.md, spec.md, design-<since>.md, design.md).
 * Null when the job is not in stage grill from spec round 2. Pure; never throws: a throw is a full read.
 */
export function decideSpecScope(input: unknown, cfg: unknown = DEFAULT_CONFIG): SpecScope | null {
  let job: Record<string, unknown>;
  let round: number;
  try {
    if (!isPlain(input)) return null;
    const given = input.job;
    if (!isPlain(given) || given.stage !== 'grill') return null;
    job = given;
    const r = job.specRound;
    if (typeof r !== 'number' || !Number.isSafeInteger(r) || r < 2) return null;
    round = r;
  } catch {
    return null;
  }
  const since = round - 1;
  const full = (reasons: ScopeReason[]): SpecScope => ({ round, since, read: 'full', reasons, fraction: null, threshold: null, changed: [], touched: [] });
  try {
    const { previous, current, designBefore, designNow } = input;
    const { history, mistakes } = job;
    const raw = dig(cfg, 'grill', 'fullReadAbove');
    const threshold = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1 ? raw : null;
    const found = new Map<ScopeRule, string>();
    const textOrNull = (t: unknown): t is string | null => typeof t === 'string' || t === null;
    if (previous === null) found.set('no-snapshot', `\`spec-${since}.md\`, the spec as round ${since} checked it, is missing, so the factory cannot tell what changed.`);
    const unread = ([[textOrNull(previous), `spec-${since}.md`], [typeof current === 'string', 'spec.md'], [textOrNull(designBefore), `design-${since}.md`], [textOrNull(designNow), 'design.md']] as const)
      .filter(([ok]) => !ok).map(([, name]) => `\`${name}\``);
    if (unread.length) found.set('unreadable', `The factory could not read ${unread.join(', ')}.`);
    const diff = typeof previous === 'string' && typeof current === 'string' ? specSectionDiff(previous, current) : null;
    const copy = `The spec or its round-${since} copy`;
    const parseDetails: Readonly<Record<string, string>> = {
      'empty-spec': `${copy} has no text.`,
      'unclosed-fence': `${copy} has a code fence that never closes, so its sections cannot be told apart.`,
      'duplicate-heading': `${copy} has two sections under the same heading, so they cannot be told apart.`,
    };
    for (const p of diff?.problems ?? []) {
      const detail = lookup(parseDetails, p);
      if (detail !== undefined && isOneOf(SCOPE_RULES, p)) found.set(p, detail);
    }
    const read = diff !== null && !diff.problems.length ? diff : null;
    const touched = read ? touchedSections(read, current) : null;
    if (diff?.problems.includes('error') || touched?.problems.length) found.set('error', SCOPE_ERROR);
    if (read && !read.changed.length) found.set('unchanged', `No section changed since round ${since}: the spec is the same, or only its sections moved.`);
    if (read && threshold === 0) found.set('over-threshold', '`grill.fullReadAbove` is 0, so the whole spec is always read.');
    else if (read?.fraction && threshold !== null && read.fraction.unmatched / read.fraction.larger > threshold) {
      found.set('over-threshold', `${read.fraction.unmatched} of ${read.fraction.larger} lines changed, more than \`grill.fullReadAbove\` (${threshold}) of the spec.`);
    }
    if (threshold === null) found.set('config', '`grill.fullReadAbove` is not a number from 0 to 1, so the factory cannot tell how much change is too much.');
    if (textOrNull(designBefore) && textOrNull(designNow)) {
      const flat = (t: string): string => t.replace(/\s+/g, ' ').trim();
      if (designBefore === null && designNow !== null) found.set('design-changed', `\`design.md\` has no copy from round ${since} to compare (the round may predate design copies), so it counts as changed.`);
      else if (designBefore !== null && designNow === null) found.set('design-changed', `\`design.md\` was removed since round ${since}.`);
      else if (designBefore !== null && designNow !== null && flat(designBefore) !== flat(designNow)) found.set('design-changed', `\`design.md\` changed since round ${since}.`);
    }
    const feedback = feedbackSince(history, mistakes);
    if (feedback === 'gave') found.set('human-feedback', `A human gave feedback since round ${since}'s spec check began.`);
    if (feedback === 'unknown') found.set('human-feedback', `The factory could not tell whether a human gave feedback since round ${since}'s spec check began.`);
    const reasons = SCOPE_RULES.flatMap((rule): ScopeReason[] => {
      const detail = found.get(rule);
      return detail === undefined ? [] : [{ rule, detail }];
    });
    // With no reason the spec and its copy were both read and every section parsed, so `read` and `touched` are set.
    if (!reasons.length && read && touched) {
      return { round, since, read: 'sections', reasons, fraction: read.fraction, threshold, changed: read.changed, touched: touched.touched };
    }
    return { round, since, read: 'full', reasons, fraction: read ? read.fraction : null, threshold, changed: [], touched: [] };
  } catch {
    return full([{ rule: 'error', detail: SCOPE_ERROR }]);
  }
}

/**
 * builder-gaps.md (#399): the gaps of spec check round `round` that the builder closes while building, each with its id
 * (G<round>.<n>) and the item's text as the spec check wrote it. Pure; never throws.
 */
export function renderBuilderGaps(grill: unknown, round: unknown): string {
  const all: readonly unknown[] = isPlain(grill) && Array.isArray(grill.items) ? grill.items : [];
  const items = all.filter((it): it is Record<string, unknown> => isPlain(it) && it.section === 'gap');
  const lines = [
    '# Gaps the builder closes',
    '',
    `The spec check (grill-${round}.md) found only gaps that change no interface, data shape or decision, so the job went to build instead of another spec round. Close each one while you build, as its recommendation says. In your build note, name each gap's id and say how you closed it, or why you recorded it as a known gap instead.`,
  ];
  for (const it of items) lines.push('', `## G${round}.${it.n}`, '', String(it.quote ?? '').trim());
  return `${lines.join('\n')}\n`;
}

/** Why the factory may not accept a spec check's recommendations itself, and the protected-path reasons it waived. */
export interface AutoAnswerHold {
  held: string[];
  waived: string[];
}

/**
 * Why the factory may not accept this spec check's recommendations itself: `held`, empty when it may. A protected path
 * does not hold while a plan review is ahead (a human reads the plan before the job builds); it goes to `waived` instead.
 * A job whose stored plan.frontPage lists a front-page file always holds, even while a plan review is ahead.
 */
export function autoAnswerHeld(job: Job, cfg: Config, grill: Partial<ParsedGrill>, files: readonly string[] | null = null): AutoAnswerHold {
  const held: string[] = [];
  const waived: string[] = [];
  const plan = job.plan;
  const stored: readonly unknown[] = isPlain(plan) && Array.isArray(plan.frontPage) ? plan.frontPage : [];
  const frontPage = stored.filter((p): p is string => typeof p === 'string' && p !== '');
  if (frontPage.length) held.push(`this docs job changes the front page (${frontPage.join(', ')}), so a human answers its spec check`);
  const guard = planReviewAhead(job, cfg) ? waived : held;
  const max = cfg.maxAutoAnswers;
  const done = autoAnswerCount(job);
  if (!(max > 0)) held.push('automatic answers are off (maxAutoAnswers is 0)');
  else if (done >= max) held.push(`the factory has already accepted recommendations ${done} time(s) on this job (maxAutoAnswers is ${max})`);
  const items = grill.items || [];
  if (!items.length) held.push('the spec check file has no questions or gaps the factory can read');
  held.push(...grillFormatProblems(grill));
  const globs = cfg.approval?.escalatePaths || [];
  // A file name without its folder is protected only when every tracked file of that exact name (case kept) is.
  const everyCopy = new Map<string, boolean>();
  for (const f of Array.isArray(files) ? files : []) {
    const name = f.split('/').at(-1) ?? '';
    everyCopy.set(name, (everyCopy.get(name) ?? true) && matchesAny(f, globs));
  }
  const guarded = new Map([...everyCopy].filter(([, all]) => all).map(([n]): [string, string] => [n.replace(MARKS, ''), n]).filter(([k]) => k));
  // A protected directory is the last non-empty run of wildcard-free segments before a glob's last one:
  // `src/*/secret/**` gives `secret/`, `src/auth*/**` gives `src/`, and `**/*.pem` gives none.
  const dirOf = (glob: string): string => glob.split('/').slice(0, -1).join('/').split(/(?:^|\/)[^/]*[*?[\]{}][^/]*(?:\/|$)/).filter(Boolean).at(-1) ?? '';
  const dirs = new Set(globs.map((g) => dirOf(g).toLowerCase().replace(MARKS, '')).filter(Boolean).map((d) => `${d}/`));
  // A protected name or directory counts only where no name character comes before it.
  const named = (key: string, after = ''): RegExp => new RegExp(`(?<![A-Za-z0-9_.-])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${after}`);
  for (const it of items) {
    const label = `${it.section} ${it.n}`;
    const text = it.text || '';
    const folded = text.toLowerCase();
    if (it.absolute) held.push(`${label} names an absolute path`);
    // A full stop after the name still counts (`edit core.mts.`); a longer name (`core.mts.bak`) does not.
    for (const [key, name] of guarded) if (named(key, String.raw`(?!\.?[A-Za-z0-9_-])`).test(text)) guard.push(`${label} names a protected file without its folder: ${name}`);
    for (const dir of dirs) if (named(dir).test(folded)) guard.push(`${label} names a protected path: ${dir}`);
    if (it.recommendation == null) held.push(`${label} has no recommended answer`);
    if (it.needsHuman !== true && it.needsHuman !== false) held.push(`${label} has no readable "Needs a human:" marker`);
    if (it.needsHuman === true) held.push(`${label} needs a human: ${it.reason || 'no reason given'}`);
    for (const p of it.paths || []) if (matchesAny(p, globs) || matchesAny(`${p}/`, globs)) guard.push(`${label} names a protected path: ${p}`);
  }
  return { held, waived };
}
