// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { LINE_BREAKERS } from './base.mts';
import { DEFAULT_CONFIG } from './config.mts';
import {
  isPlain,
  matchesAny,
} from './paths.mts';
import { planReviewAhead } from './routing.mjs';
import {
  readable,
  under,
} from './review.mjs';
import { own } from './spend.mjs';
import {
  ascendingUnique,
  countable,
  listedEarlierItems,
} from './memory.mjs';
import {
  INDENTED,
  LIST_ITEM,
  fenced,
  itemEvidence,
  letters,
  noteItems,
  sectionLines,
  specCriteria,
} from './text.mjs';
import {
  INVISIBLE,
  TABLE_REASONS,
  WHERE_LINE,
  namesSomething,
  parseBoundaryProbes,
  probe,
  ruleAnchors,
  specSectionDiff,
  textCitations,
  tokens,
  tokensOf,
  touchedSections,
} from './spec-checks.mjs';
import {
  LESSON_RESULTS,
  NEW_PROBE,
  at,
  missingProbesBeyond,
  probeKey,
  sectionTable,
  sectionTableRows,
} from './context.mjs';

// ---------------------------------------------------------------- spec check files: lessons and sections

/**
 * What stops grill-<n>.md for the lessons waiting for a check that the job's brief carries: one problem `{ rule, message }`
 * at most per waiting id, in `waiting` order. [] when none is waiting. Never throws; takes its argument whole.
 * arg: { text, file, result: 'clear' | 'revise' | 'ask', waiting: [{ id, text }] }
 */
export function missingLessonRows(arg) {
  if (!isPlain(arg) || !Array.isArray(arg.waiting)) return [];
  const waiting = arg.waiting.filter((w) => isPlain(w) && typeof w.id === 'string');
  if (!waiting.length) return [];
  const file = typeof arg.file === 'string' ? arg.file : 'the spec check file';
  const rows = sectionTableRows(typeof arg.text === 'string' ? arg.text : '', 'Lessons waiting for a check', 'lesson|result|reason');
  return waiting.flatMap(({ id, text }) => {
    const mine = rows.get(probeKey(id)) || [];
    if (!mine.length) {
      return [probe('lesson-row-missing', `${file} has no row for lesson ${id} in its "## Lessons waiting for a check" table (header | Lesson | Result | Reason |, then |---|---|---|). Add "| ${id} | met, gap or not applicable | why, in at least 20 letters |". The lesson says: ${typeof text === 'string' ? text : ''}`)];
    }
    if (mine.length > 1) return [probe('lesson-row-repeated', `${file} has ${mine.length} rows for lesson ${id}; give it exactly one.`)];
    const [{ cells, line }] = mine;
    const result = probeKey(cells[1] ?? '');
    if (cells.length !== 3 || !LESSON_RESULTS.includes(result) || letters(cells[2] ?? '') < 20) {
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
export function missingSectionsChecked(arg) {
  const missing = (file) => [probe('sections-checked-missing', `${file} has no "## Sections checked" table outside a code block or HTML comment. ${SECTIONS_HOW}`)];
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

/**
 * How grill-<n>.md answers the earlier spec check items its brief lists, in its "## Earlier gaps" table:
 * `{ problems, open, closed }`. Every listed id (listedEarlierItems) needs exactly one readable row; an id of a round
 * the brief says could not be read is read but not required; any other row is unknown. A `no` row is `open`, and is a
 * problem with `result` exactly 'clear'. `open` and `closed` hold canonical ids in row order, filled even when there
 * are problems. Pure; never throws; takes its argument whole.
 * arg: { text, file, result: 'clear' | 'revise' | 'ask', earlier: earlierGrillItems' result }
 */
export function earlierGapAnswers(arg) {
  const empty = { problems: [], open: [], closed: [] };
  try {
    if (!isPlain(arg)) return empty;
    const { items, unreadable } = listedEarlierItems(arg.earlier);
    if (!items.length && !unreadable.length) return empty;
    const file = typeof arg.file === 'string' ? arg.file : 'the spec check file';
    const required = items.map((i) => i.id);
    const rows = sectionTableRows(typeof arg.text === 'string' ? arg.text : '', 'Earlier gaps', 'gap|closed|where');
    // Required ids first, in listed order; then each other key in the order of its first row. `id` null is unknown.
    const groups = new Map(required.map((id) => [probeKey(id), { id, rows: [] }]));
    for (const [key, list] of rows) {
      if (groups.has(key)) {
        groups.get(key).rows = list;
        continue;
      }
      const [, letter, round, n] = EARLIER_ID.exec(key)?.map((v, i) => (i > 1 ? Number(v) : v)) || [];
      const accepted = Number.isSafeInteger(round) && Number.isSafeInteger(n) && unreadable.includes(round);
      groups.set(key, { id: accepted ? `${letter.toUpperCase()}${round}.${n}` : null, rows: list });
    }
    const problems = [];
    const answered = { yes: [], no: [] };
    for (const { id, rows: mine } of groups.values()) {
      if (id === null) {
        problems.push(probe('earlier-gap-row-unknown', `${file} has a row in its "## Earlier gaps" table for an id brief-grill.md does not list: ${mine[0].line}. The ids it lists are ${required.join(', ') || 'none'}.`));
        continue;
      }
      // Only a required id can have no rows: an accepted one exists because of its row.
      if (!mine.length) {
        problems.push(probe('earlier-gap-row-missing', `${file} has no row for ${id} in its "## Earlier gaps" table (header | Gap | Closed | Where |, then |---|---|---|). Add "| ${id} | yes or no | the spec line or section that closes it |": brief-grill.md lists ${id} under "## Earlier spec check items".`));
        continue;
      }
      if (mine.length > 1) {
        problems.push(probe('earlier-gap-row-repeated', `${file} has ${mine.length} rows for ${id} in its "## Earlier gaps" table; give it exactly one.`));
        continue;
      }
      const [{ cells, line, at }] = mine;
      const closed = probeKey(cells[1] ?? '');
      if (cells.length !== 3 || (closed !== 'yes' && closed !== 'no') || (closed === 'yes' && !NEW_PROBE.test(probeKey(cells[2])))) {
        problems.push(probe('earlier-gap-row-unreadable', `The row for ${id} in ${file} cannot be read: Closed must be yes or no, and a yes needs a Where that names the spec line or section that closes it. The row is: ${line}`));
        continue;
      }
      // A no row stays open with clear too (the spec's Boundary probes row); the problem keeps job.mjs from using it.
      if (closed === 'no' && arg.result === 'clear') {
        problems.push(probe('earlier-gap-open-cleared', `${file} says ${id} is not closed, but the result is clear. Use --result revise (or ask, when it needs a human), or answer yes with the spec line or section that closes it.`));
      }
      answered[closed].push({ id, at });
    }
    const inRowOrder = (list) => list.sort((a, b) => a.at - b.at).map((a) => a.id);
    return { problems, open: inRowOrder(answered.no), closed: inRowOrder(answered.yes) };
  } catch {
    return empty;
  }
}

const CITE_HOW = 'Cite a committed file in backticks (`path/to/file`, or `./name` at the root), or write "Verified by hand: <how>".';

/** A build has something to prove only when spec.md exists and has a criterion. Null, or the problem that stops the gate. */
export function checkSpecCriteria(spec) {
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
export function checkBuildNote({ spec, note, files = [], round, diff = '' }, cfg = DEFAULT_CONFIG) {
  const text = typeof spec === 'string' ? spec : '';
  const probes = { anchors: ruleAnchors({ spec: text, diff }, cfg), specProbes: parseBoundaryProbes(text) !== null };
  const specProblem = checkSpecCriteria(spec);
  if (specProblem) return { problems: [specProblem], rows: [], ...probes };
  const criteria = specCriteria(spec);
  const ids = [...criteria.keys()];
  const missingRows = () => ids.map((id) => ({ id, text: criteria.get(id), status: 'missing', files: [], byHand: null }));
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
  const exists = (path) => (path.endsWith('/') ? files.some((f) => f.startsWith(path)) : have.has(path));
  const problems = [];
  const rows = ids.map((id) => {
    const text = criteria.get(id);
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

/** The "## Acceptance criteria evidence" section of gate-<round>.md. */
export function renderEvidence({ problems, rows, anchors, specProbes }, round) {
  const fired = [['the spec', anchors?.spec], ['the diff', anchors?.diff]].filter(([, a]) => a?.length);
  const probeLine = fired.length ? `Rule anchors (lesson L10): ${fired.map(([where, a]) => `${a.join(', ')} from ${where}`).join('; ')}.${anchors.diff.length && !specProbes ? ' The spec has no Boundary probes section.' : ''}` : '';
  const cell = (s) => String(s).replace(/\|/g, '\\|').replace(LINE_BREAKERS, ' ');
  const evidence = (r) => (r.files.length ? r.files.map((f) => `\`${f}\``).join(', ') : r.byHand ? `by hand: ${r.byHand}` : '-');
  const body = problems.some((p) => p.rule === 'build-note-missing') ? [`build-${round}.md is missing, so no criterion is accounted for.`]
    : rows.length ? ['| Criterion | Status | Evidence |\n|---|---|---|', ...rows.map((r) => `| ${cell(r.id)} | ${r.status} | ${cell(evidence(r))} |`)] : [];
  const list = problems.map((p) => `- ${p.message}`).join('\n');
  return ['## Acceptance criteria evidence', ...[body.join('\n'), probeLine, list].filter(Boolean).flatMap((part) => ['', part])].join('\n');
}

/** PASS or FAIL ending a review's first "# " line outside a fence, lower-cased, or null. Trailing white space and `*`
 * are dropped by a loop walking back from the line's end, so the time is linear in the line's length. */
export function headingVerdict(lines) {
  const line = lines.find((l) => !l.inFence && l.line.startsWith('# '))?.line;
  let end = line?.length ?? 0;
  while (end > 0 && /[\s*]/.test(line[end - 1])) end--;
  return line ? (/\b(PASS|FAIL)$/i.exec(line.slice(0, end))?.[1].toLowerCase() ?? null) : null;
}

/** What is wrong with recording `verdict` ('pass' or 'fail') for this review file. Empty means it may be recorded. */
export function checkReview(text, verdict) {
  const lines = fenced(text);
  const problems = [];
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

/**
 * The one walk of a review's findings: each column-0 `### ` line outside a fence in its first `## Findings` section
 * starts one, which holds its lines (fenced ones included), its `Repeats:` values and its `Where:` citations (both
 * read outside fences only).
 */
function reviewWalk(text) {
  const found = [];
  for (const { line, inFence } of sectionLines(fenced(text), 'Findings') || []) {
    if (!inFence && line.startsWith('### ')) found.push({ title: line.slice(4).trim(), lines: [], values: [], citations: [] });
    const f = found.at(-1);
    if (!f) continue;
    f.lines.push(line);
    if (inFence) continue;
    const repeats = REPEATS_LINE.exec(line);
    if (repeats) f.values.push(markerValue(repeats[1]));
    const where = WHERE_LINE.exec(line);
    if (where) for (const c of textCitations(where[1])) f.citations.push(c);
  }
  return found;
}

/**
 * The findings of a review file (reviewWalk), numbered from 1, with what each one's `Repeats:` marker lines say
 * (repeatsValue). Pure; never throws.
 */
export function reviewFindings(text) {
  return reviewWalk(text).map((f, i) => ({ n: i + 1, repeats: repeatsValue(f.values) }));
}

/** Each finding of a review file (reviewWalk), with reviewFindings' `n`: `title` (the `### ` line's text, trimmed), `text` (its
 * lines, trailing blank ones dropped, joined with LF) and `citations` (from its `Where:` lines outside fences). Never throws. */
export function reviewFindingDetails(text) {
  try {
    if (typeof text !== 'string') return [];
    return reviewWalk(text).map((f, i) => {
      let end = f.lines.length;
      while (end > 0 && !f.lines[end - 1].trim()) end--;
      return { n: i + 1, title: f.title, text: f.lines.slice(0, end).join('\n'), citations: f.citations };
    });
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- the spec check's recommended answers

/** The history note left each time the factory accepts the spec check's recommended answers itself. */
export const AUTO_ANSWER_NOTE = 'factory accepted the recommended answers';

const GRILL_SECTIONS = [['question', 'Questions for a human'], ['gap', 'Gaps the spec writer should close']];
const GRILL_LABEL = '(Gap|Answer|Recommended|Evidence|Needs a human|Builder can close|Repeats|Why it matters|Options)';
const PAREN = '(?: \\([^)]*\\))?';
// `**Label:**`, `**Label (x):**`, `**Label**:` or `**Label** (x):` anywhere; `Label:` only at the start of a line or list item.
const BOLD_LABEL = new RegExp(`\\*\\*${GRILL_LABEL}(?:${PAREN}:\\*\\*|\\*\\*${PAREN}:)`, 'gi');
const PLAIN_LABEL = new RegExp(`^[ \\t]*(?:(?:[-*]|\\d+\\.) )?${GRILL_LABEL}${PAREN}:`, 'i');
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/g;
/**
 * Inline code spans become spaces of the same length, so a quoted label or marker is none and positions stay put.
 * A span pairs a backtick run with the next run of its length, unless a line terminator comes before the body's last
 * character; a run that opens no span is kept and the next run is tried. Linear in the line's length: each run's
 * partner comes from one backward pass, and the line is searched for terminators at most once.
 */
export function blankCode(line) {
  const runs = [...line.matchAll(/`+/g)].map((m) => ({ at: m.index, end: m.index + m[0].length }));
  const partner = [];
  const latest = new Map();
  for (let i = runs.length - 1; i >= 0; i--) {
    const length = runs[i].end - runs[i].at;
    partner[i] = latest.get(length);
    latest.set(length, i);
  }
  let out = '';
  let kept = 0;
  let terminator = -1;
  for (let i = 0; i < runs.length;) {
    const [open, c] = [runs[i], partner[i]];
    if (c !== undefined && terminator < open.end) {
      LINE_TERMINATOR.lastIndex = open.end;
      terminator = LINE_TERMINATOR.test(line) ? LINE_TERMINATOR.lastIndex - 1 : Infinity;
    }
    if (c === undefined || runs[c].at > terminator + 1) { i++; continue; }
    out += line.slice(kept, open.at) + ' '.repeat(runs[c].end - open.at);
    kept = runs[c].end;
    i = c + 1;
  }
  return out + line.slice(kept);
}

/** The field labels on one line: where each starts (`at`), where its value starts (`from`), and its name in lower case. */
function grillLabels(line) {
  const blank = blankCode(line);
  const plain = blank.match(PLAIN_LABEL);
  const found = plain ? [{ at: 0, from: plain[0].length, name: plain[1] }] : [];
  for (const m of blank.matchAll(BOLD_LABEL)) found.push({ at: m.index, from: m.index + m[0].length, name: m[1] });
  return found.map((f) => ({ ...f, name: f.name.toLowerCase() }));
}

/** A section's items, each its lines: a column-0 list item, then blank or indented lines, and any fence it opens. */
function grillItems(section) {
  const items = [];
  let item = null;
  for (const l of section) {
    if (!l.inFence && LIST_ITEM.test(l.line)) items.push(item = [l]);
    else if (item && (l.inFence ? !l.opens || INDENTED.test(l.line) : !l.line.trim() || INDENTED.test(l.line))) item.push(l);
    else item = null;
  }
  return items;
}

/**
 * Path-like tokens (they contain a slash, and are not part of a URL; globs are kept), the text normalised
 * for the containment rule, and whether it names an absolute path.
 */
function grillPaths(text) {
  const paths = [];
  for (const m of text.matchAll(/[A-Za-z0-9_.\-*?\/\\~@+]+/g)) {
    if (!/[/\\]/.test(m[0]) || (m[0].startsWith('//') && text[m.index - 1] === ':')) continue;
    const p = m[0].replace(/\\/g, '/').replace(/\.+$/, '').replace(/^(?:\.?\/)+/, '');
    if (p && !paths.includes(p)) paths.push(p);
  }
  // The text as autoAnswerHeld searches it, case kept (it lower-cases a copy for protected directories). With HTML tags in it, both readings, so removing a tag never hides a path.
  const plain = text.normalize('NFKC').replace(INVISIBLE, '').replace(/\\/g, '/');
  const untagged = plain.replace(/<[^<>]*>/g, '');
  return { paths, text: (untagged === plain ? plain : `${plain}\n${untagged}`).replace(MARKS, ''), absolute: ABSOLUTE_PATH.test(text) };
}
// Markdown code and emphasis marks, removed from the text and from each protected name and directory.
const MARKS = /[`*_~]/g;
// A drive letter (`C:\`, `C:/`) or a UNC start (`\\server`).
const ABSOLUTE_PATH = /(?<![A-Za-z0-9])[A-Za-z]:[\\/]|(?<!\\)\\\\[A-Za-z0-9]/;

/**
 * What an item's or a finding's `Repeats:` marker says, from all its values (each with its leading `*` run removed
 * and trimmed): true when any says yes, false when there is one and every one says no, otherwise null (unreadable).
 */
function repeatsValue(values) {
  if (values.some((v) => /^yes\b/i.test(v))) return true;
  return values.length && values.every((v) => /^no\.?$/i.test(v)) ? false : null;
}
const markerValue = (v) => v.replace(/^\*+/, '').trim();

function grillItem(section, n, lines) {
  const text = lines.map((l) => l.line).join('\n');
  const marks = [];
  let offset = 0;
  for (const l of lines) {
    const eol = offset + l.line.length;
    if (!l.inFence) for (const f of grillLabels(l.line)) marks.push({ ...f, at: offset + f.at, from: offset + f.from, eol });
    offset += l.line.length + 1;
  }
  // A value runs to the next label; a Repeats value also stops at the end of its own line, so it never spans lines.
  const end = (m, next) => Math.min(next?.at ?? text.length, m.name === 'repeats' ? m.eol : text.length);
  const fields = marks.map((m, i) => ({ name: m.name, value: text.slice(m.from, end(m, marks[i + 1])).trim() }));
  const values = (...names) => fields.filter((f) => names.includes(f.name)).map((f) => f.value);
  const recommendation = values('answer', 'recommended').filter(Boolean).join('\n') || null;
  const markers = values('needs a human').map((v) => v.replace(/^\*+/, ''));
  const yes = markers.find((v) => /^yes\b/i.test(v));
  const needsHuman = yes !== undefined ? true : markers.length && markers.every((v) => /^no\.?$/i.test(v)) ? false : null;
  const reason = yes === undefined ? '' : yes.slice(3).replace(/^[\s,:;.\-–—]+/, '');
  const repeats = repeatsValue(values('repeats').map(markerValue));
  // A gap's "Builder can close:" marker (#399): yes when closing it changes no interface, data shape or decision, so the
  // builder can close it while building instead of the job taking another spec round. Read like Repeats: true, false or null.
  const builderCanClose = repeatsValue(values('builder can close').map(markerValue));
  const { paths, text: named, absolute } = grillPaths([recommendation || '', ...values('options')].join('\n'));
  // What the item raises, as restatedSettledItems compares it: a question's first line up to its first label, a gap's
  // first Gap value. Code spans keep their words; marks' offsets are valid on the unblanked line, as blankCode keeps positions.
  const first = lines[0].line;
  const asked = section === 'question' ? first.slice(0, marks.find((m) => m.at < first.length)?.at ?? first.length).replace(LIST_ITEM, '') : values('gap')[0] ?? '';
  const subject = asked.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
  return { section, n, recommendation, needsHuman, reason, repeats, builderCanClose, paths, text: named, absolute, quote: text.trimEnd(), subject };
}

// The one thing a section may hold besides its items: a line saying it has none.
const NONE_LINE = /^\s*(?:\*\*)?none\.?(?:\*\*)?\s*$/i;
// The `##` headings of the spec check's output template (factory-grill.md), in lower case.
const GRILL_HEADINGS = ['verdict', ...GRILL_SECTIONS.map(([, name]) => name.toLowerCase()), 'claims checked'];
// The only heading lines a grill file may have: the title as its first line, and the template's `## ` headings exactly.
export const GRILL_TITLE = /^# Spec check, round [1-9]\d*: (?:CLEAR|REVISE|ASK)$/;
const GRILL_HEADING = /^## (?:Verdict|Questions for a human|Gaps the spec writer should close|Claims checked|Probes beyond the spec|Lessons waiting for a check|Earlier gaps|Sections checked)$/;
// The four sections read as a table only. Each keeps its own count: only its first occurrence is read.
const PROBES_TABLE = 'probes beyond the spec';
const LESSONS_TABLE = 'lessons waiting for a check';
const EARLIER_TABLE = 'earlier gaps';
const SECTIONS_TABLE = 'sections checked';
const HEADING_LIKE = /^[ \t>]*#/;
export const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
// Under Verdict and Claims checked (code spans blanked): a question mark, or a field label anywhere.
const CLAIM_HELD = new RegExp(`\\?|${GRILL_LABEL}${PAREN}(?:\\*\\*)?:`, 'i');
// The spec check's closing line (factory-grill.md), the only line grillOutline skips, and only as the file's last non-blank line.
const GRILL_RESULT = /^RESULT: result=(?:clear|revise|ask) summary=".*"$/;

/**
 * Is this line part of the table its section is read as? Under "## Probes beyond the spec" every pipe line outside a
 * fence is; under "## Lessons waiting for a check", "## Earlier gaps" and "## Sections checked" only the first run of
 * consecutive ones, as missingLessonRows, earlierGapAnswers and missingSectionsChecked read them.
 * Updates `current.run` ('before', 'open', 'ended'), so it is called for every line of the section, blank ones too.
 */
function readAsTable(current, l) {
  const pipe = !l.inFence && l.line.startsWith('|');
  if (current.table === PROBES_TABLE) return pipe;
  if (![LESSONS_TABLE, EARLIER_TABLE, SECTIONS_TABLE].includes(current.table)) return false;
  if (pipe && current.run !== 'ended') current.run = 'open';
  else if (current.run === 'open') current.run = 'ended';
  return pipe && current.run === 'open';
}

/**
 * How often each of the two sections appears, and every heading the factory does not read that has
 * content under it. A file may open with one `# ` title; text before any heading is reported too.
 * A heading line off the template is unread even with nothing under it, and so is a line under
 * Verdict or Claims checked that is fenced or holds a `?` or a field label outside inline code.
 * The file's last non-blank line is skipped when it is outside a fence, matches GRILL_RESULT exactly,
 * and does not name the Needs a human marker outside inline code.
 */
function grillOutline(lines) {
  const last = lines.findLast((l) => l.line.trim());
  const closing = last && !last.inFence && GRILL_RESULT.test(last.line) && !/needs a human/i.test(blankCode(last.line)) ? last : null;
  const sections = Object.fromEntries(GRILL_SECTIONS.map(([section]) => [section, 0]));
  const unread = [];
  let current = { label: 'before its first heading', known: false };
  let seen = false;
  const tables = { [PROBES_TABLE]: 0, [LESSONS_TABLE]: 0, [EARLIER_TABLE]: 0, [SECTIONS_TABLE]: 0 };
  let prev = null;
  const once = new Set();
  // Is this line (outside a fence) one the template does not have? `once` collects the Verdict and Claims checked headings seen.
  const offTemplate = (line, afterText) => {
    if (!HEADING_LIKE.test(line)) return SETEXT.test(line) && afterText;
    if (!seen && GRILL_TITLE.test(line)) return false;
    const free = /^## (Verdict|Claims checked)$/.exec(line)?.[1];
    if (free && once.has(free)) return true;
    if (free) once.add(free);
    return !GRILL_HEADING.test(line);
  };
  for (const l of lines) {
    if (l === closing) continue;
    const afterText = Boolean(prev && !prev.inFence && prev.line.trim());
    prev = l;
    if (!l.inFence && offTemplate(l.line, afterText)) {
      current = { label: `under "${l.line.trim()}"`, known: false };
      if (!unread.includes(current.label)) unread.push(current.label);
      seen = true;
      continue;
    }
    const heading = !l.inFence && /^#{1,2} /.test(l.line);
    if (heading) {
      const name = l.line.match(/^## (.*?)\s*$/)?.[1].toLowerCase();
      const section = GRILL_SECTIONS.find(([, n]) => n.toLowerCase() === name)?.[0];
      if (section) sections[section]++;
      // The first "## Probes beyond the spec", "## Lessons waiting for a check", "## Earlier gaps" and "## Sections checked" are read as
      // a table only (lesson L10); anything else under them is unread.
      const table = Object.hasOwn(tables, name) && ++tables[name] === 1 ? name : null;
      current = { label: `under "${l.line.trim()}"`, known: GRILL_HEADINGS.includes(name), table, run: 'before', claims: name === 'verdict' || name === 'claims checked' };
    } else if (current.claims && (l.inFence || CLAIM_HELD.test(blankCode(l.line)))) unread.push(`${current.label}: "${l.line.trim()}"`);
    else if (!readAsTable(current, l) && l.line.trim() && !current.known && !unread.includes(current.label)) unread.push(current.label);
    seen ||= Boolean(l.line.trim());
  }
  return { sections, unread };
}

/**
 * grill-<n>.md read as the items the factory may answer. Never throws. Whatever it cannot read gives
 * fewer items, a `stray` marker, `unclaimed` lines (anything in the two sections that is not an item or a
 * bare "None."), a section count other than one, an `unread` heading with content under it, or
 * `unclosedFence`, and each of those is a format problem (grillFormatProblems).
 */
export function parseGrill(text) {
  const lines = fenced(String(text ?? '').normalize('NFKC').replace(INVISIBLE, ''), true);
  const owned = new Set();
  const items = [];
  let unclaimed = 0;
  for (const [section, name] of GRILL_SECTIONS) {
    const body = sectionLines(lines, name) || [];
    grillItems(body).forEach((item, i) => {
      for (const l of item) owned.add(l);
      items.push(grillItem(section, i + 1, item));
    });
    unclaimed += body.filter((l) => !owned.has(l) && l.line.trim() && !NONE_LINE.test(l.line)).length;
  }
  const stray = lines.filter((l) => !l.inFence && !owned.has(l) && grillLabels(l.line).some((f) => f.name === 'needs a human')).length;
  return { items, stray, unclaimed, ...grillOutline(lines), unclosedFence: lines.unclosed };
}

/**
 * The id the factory gives a grill item: `Q<round>.<n>` for question n under "Questions for a human",
 * `G<round>.<n>` for gap n under "Gaps the spec writer should close". Null when any part is unreadable. Pure; never throws.
 */
export function grillItemId(item) {
  try {
    if (!isPlain(item)) return null;
    const { round, section, n } = item;
    const letter = section === 'question' ? 'Q' : section === 'gap' ? 'G' : null;
    return letter && countable(round) && countable(n) ? `${letter}${round}.${n}` : null;
  } catch {
    return null;
  }
}

/**
 * The spec rounds whose grill file still counts as earlier: the round of every job.specSignatures record below
 * job.specRound, deduplicated and ascending. The stall brake reads the same records, so the two always agree.
 * Pure; never throws; [] for anything unreadable.
 */
export function countedSpecRounds(job) {
  try {
    if (!isPlain(job) || !countable(job.specRound) || !Array.isArray(job.specSignatures)) return [];
    const below = job.specRound;
    return ascendingUnique(job.specSignatures.filter(isPlain).map((s) => s.round).filter((r) => countable(r) && r < below));
  } catch {
    return [];
  }
}

/**
 * Every item of every round countedSpecRounds(job) names, with its id. `texts` maps a round to its grill-<r>.md text
 * (own keys only); a counted round without a string goes in `unreadable`. Pure; never throws.
 */
export function earlierGrillItems(job, texts) {
  try {
    const rounds = countedSpecRounds(job);
    const items = [];
    const unreadable = [];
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
const REASK_SHARE = [4, 5];
// A criterion id an item's subject names, standing alone, in any case.
const CRITERION_ID = /(?<![\p{L}\p{N}_])AC\d+[a-z]?(?![\p{L}\p{N}_])/giu;
const SETTLED_HOWS = ['accepted', 'answered'];

/** shared / union of two distinct-token sets when they restate each other, else 0. */
function restateScore(a, b) {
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
const criterionLines = (spec) => (typeof spec === 'string'
  ? new Map([...specCriteria(spec)].map(([id, line]) => [id, line.replace(/\s+/g, ' ').trim()]))
  : null);

/** The subject as compared: its distinct word tokens and the criterion ids it names. */
const subjectOf = (subject) => ({ tokens: new Set(tokensOf(subject)), ids: [...subject.matchAll(CRITERION_ID)].map((m) => m[0].toUpperCase()) });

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
export function restatedSettledItems(arg) {
  try {
    if (!isPlain(arg)) return [];
    const { round, text, settled, earlier, specs, spec, open } = arg;
    if (!Number.isSafeInteger(round) || round < 2) return [];
    // Each settled round below this one, as 'accepted' when any of its records is.
    const how = new Map();
    for (const record of Array.isArray(settled) ? settled : []) {
      if (!isPlain(record)) continue;
      const { round: r, how: h } = record;
      if (Number.isSafeInteger(r) && r >= 1 && r < round && SETTLED_HOWS.includes(h) && how.get(r) !== 'accepted') how.set(r, h);
    }
    const own = (map, r) => (isPlain(map) && Object.hasOwn(map, r) ? map[r] : undefined);
    // Every snapshot is read once, before any matching, so a throw anywhere gives [] whatever the subjects name.
    const rounds = [...how.keys()].sort((a, b) => a - b).map((r) => ({ r, grill: own(earlier, r), spec: own(specs, r) }));
    const openIds = Array.isArray(open) ? open.filter((o) => typeof o === 'string') : [];
    if (typeof text !== 'string') return [];
    const now = criterionLines(spec);
    const candidates = [];
    for (const { r, grill, spec: then } of rounds) {
      if (typeof grill !== 'string') continue;
      const lines = criterionLines(then);
      for (const { section, n, subject } of parseGrill(grill).items) {
        const id = grillItemId({ round: r, section, n });
        if (openIds.includes(id) || (how.get(r) === 'answered' && section !== 'question')) continue;
        candidates.push({ id, lines, ...subjectOf(subject) });
      }
    }
    // Unchanged when no id is named, or each named id has the same first line then and now (absent from both counts).
    const unchanged = (ids, then) => !ids.length || (then !== null && now !== null && ids.every((id) => then.get(id) === now.get(id)));
    const hits = [];
    for (const { section, n, subject } of parseGrill(text).items) {
      const mine = subjectOf(subject);
      let best = null;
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

// Every reason decideSpecScope gives for a full read, in the order it lists them.
export const SCOPE_RULES = ['no-snapshot', 'unreadable', 'empty-spec', 'unclosed-fence', 'duplicate-heading', 'unchanged', 'over-threshold', 'config', 'design-changed', 'human-feedback', 'error'];
export const SCOPE_ERROR = 'The factory could not work out what changed.';
const HUMAN_FEEDBACK_KINDS = ['human-answer', 'human-correction'];
export const timeOf = (at) => (typeof at === 'string' ? Date.parse(at) : NaN);

/**
 * Whether a human gave feedback since the previous spec check began: 'gave', 'unknown' when the history or the
 * mistakes cannot tell, or null. Every feedback records a human mistake; accepting the recommendations records none.
 */
function feedbackSince(history, mistakes) {
  const grills = Array.isArray(history) ? history.filter((h) => isPlain(h) && h.stage === 'grill') : [];
  const start = grills.length >= 2 ? timeOf(grills.at(-2).at) : NaN;
  let unknown = Number.isNaN(start) || !(mistakes === undefined || Array.isArray(mistakes));
  for (const m of Array.isArray(mistakes) ? mistakes : []) {
    if (!isPlain(m) || !HUMAN_FEEDBACK_KINDS.includes(m.kind)) continue;
    const at = timeOf(m.at);
    if (Number.isNaN(at)) unknown = true;
    else if (at >= start) return 'gave';
  }
  return unknown ? 'unknown' : null;
}

/**
 * How much of the spec a round 2+ spec check reads: `{ round, since, read, reasons, fraction, threshold, changed,
 * touched }`, read being 'sections' (only the changed and touched sections) or 'full' with every reason found.
 * input: `{ job, previous, current, designBefore, designNow }`, each text a string, null when its file does not
 * exist, or anything else when it could not be read (spec-<since>.md, spec.md, design-<since>.md, design.md).
 * Null when the job is not in stage grill from spec round 2. Pure; never throws: a throw is a full read.
 */
export function decideSpecScope(input, cfg = DEFAULT_CONFIG) {
  let job;
  let round;
  try {
    if (!isPlain(input)) return null;
    job = input.job;
    if (!isPlain(job) || job.stage !== 'grill') return null;
    round = job.specRound;
    if (!Number.isSafeInteger(round) || round < 2) return null;
  } catch {
    return null;
  }
  const since = round - 1;
  const full = (reasons) => ({ round, since, read: 'full', reasons, fraction: null, threshold: null, changed: [], touched: [] });
  try {
    const { previous, current, designBefore, designNow } = input;
    const { history, mistakes } = job;
    const raw = cfg?.grill?.fullReadAbove;
    const threshold = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1 ? raw : null;
    const found = new Map();
    const textOrNull = (t) => typeof t === 'string' || t === null;
    if (previous === null) found.set('no-snapshot', `\`spec-${since}.md\`, the spec as round ${since} checked it, is missing, so the factory cannot tell what changed.`);
    const unread = [[textOrNull(previous), `spec-${since}.md`], [typeof current === 'string', 'spec.md'], [textOrNull(designBefore), `design-${since}.md`], [textOrNull(designNow), 'design.md']]
      .filter(([ok]) => !ok).map(([, name]) => `\`${name}\``);
    if (unread.length) found.set('unreadable', `The factory could not read ${unread.join(', ')}.`);
    const diff = typeof previous === 'string' && typeof current === 'string' ? specSectionDiff(previous, current) : null;
    const copy = `The spec or its round-${since} copy`;
    const parseDetails = {
      'empty-spec': `${copy} has no text.`,
      'unclosed-fence': `${copy} has a code fence that never closes, so its sections cannot be told apart.`,
      'duplicate-heading': `${copy} has two sections under the same heading, so they cannot be told apart.`,
    };
    for (const p of diff?.problems ?? []) if (Object.hasOwn(parseDetails, p)) found.set(p, parseDetails[p]);
    const read = diff && !diff.problems.length;
    const touched = read ? touchedSections(diff, current) : null;
    if (diff?.problems.includes('error') || touched?.problems.length) found.set('error', SCOPE_ERROR);
    if (read && !diff.changed.length) found.set('unchanged', `No section changed since round ${since}: the spec is the same, or only its sections moved.`);
    if (read && threshold === 0) found.set('over-threshold', '`grill.fullReadAbove` is 0, so the whole spec is always read.');
    else if (read && threshold !== null && diff.fraction.unmatched / diff.fraction.larger > threshold) {
      found.set('over-threshold', `${diff.fraction.unmatched} of ${diff.fraction.larger} lines changed, more than \`grill.fullReadAbove\` (${threshold}) of the spec.`);
    }
    if (threshold === null) found.set('config', '`grill.fullReadAbove` is not a number from 0 to 1, so the factory cannot tell how much change is too much.');
    if (textOrNull(designBefore) && textOrNull(designNow)) {
      const flat = (t) => t.replace(/\s+/g, ' ').trim();
      if (designBefore === null && designNow !== null) found.set('design-changed', `\`design.md\` has no copy from round ${since} to compare (the round may predate design copies), so it counts as changed.`);
      else if (designBefore !== null && designNow === null) found.set('design-changed', `\`design.md\` was removed since round ${since}.`);
      else if (designBefore !== null && flat(designBefore) !== flat(designNow)) found.set('design-changed', `\`design.md\` changed since round ${since}.`);
    }
    const feedback = feedbackSince(history, mistakes);
    if (feedback === 'gave') found.set('human-feedback', `A human gave feedback since round ${since}'s spec check began.`);
    if (feedback === 'unknown') found.set('human-feedback', `The factory could not tell whether a human gave feedback since round ${since}'s spec check began.`);
    const reasons = SCOPE_RULES.filter((rule) => found.has(rule)).map((rule) => ({ rule, detail: found.get(rule) }));
    const narrow = !reasons.length;
    return {
      round, since, read: narrow ? 'sections' : 'full', reasons, fraction: read ? diff.fraction : null, threshold,
      changed: narrow ? diff.changed : [], touched: narrow ? touched.touched : [],
    };
  } catch {
    return full([{ rule: 'error', detail: SCOPE_ERROR }]);
  }
}

/**
 * The format problems in a parsed grill file (parseGrill's result): what keeps the factory from reading it at
 * all, as opposed to what it read and must still put to a human. Empty means readable. Pure; never throws.
 * autoAnswerHeld holds on every one of these, so refusing them at write time is never stricter than the hold.
 */
export function grillFormatProblems(grill) {
  const problems = [];
  for (const [section, name] of GRILL_SECTIONS) {
    const n = grill?.sections?.[section] ?? 0;
    if (n === 0) problems.push(`the spec check file has no "## ${name}" section`);
    else if (n > 1) problems.push(`the spec check file has ${n} "## ${name}" sections`);
  }
  for (const label of grill?.unread || []) problems.push(`the spec check file has content the factory does not read ${label}`);
  if (grill?.unclaimed > 0) problems.push(`the spec check file has ${grill.unclaimed} line(s) in its questions or gaps that are not part of an item or a bare "None."`);
  if (grill?.stray > 0) problems.push(`the spec check file has ${grill.stray} "Needs a human:" marker(s) outside the questions and gaps it can read`);
  if (grill?.unclosedFence === true) problems.push('the spec check file has a code fence that never closes');
  // Whether an earlier item is still open is said once, in the "## Earlier gaps" table; a Repeats: yes would say it twice.
  for (const it of Array.isArray(grill?.items) ? grill.items : []) {
    if (it?.repeats === true) problems.push(`${it.section} ${it.n} is marked "Repeats: yes", but an earlier item that is still open is marked "no" in the "## Earlier gaps" table instead; remove the Repeats: line`);
  }
  return problems;
}

/**
 * builder-gaps.md (#399): the gaps of spec check round `round` that the builder closes while building, each with its id
 * (G<round>.<n>) and the item's text as the spec check wrote it. Pure; never throws.
 */
export function renderBuilderGaps(grill, round) {
  const items = Array.isArray(grill?.items) ? grill.items.filter((it) => it?.section === 'gap') : [];
  const lines = [
    '# Gaps the builder closes',
    '',
    `The spec check (grill-${round}.md) found only gaps that change no interface, data shape or decision, so the job went to build instead of another spec round. Close each one while you build, as its recommendation says. In your build note, name each gap's id and say how you closed it, or why you recorded it as a known gap instead.`,
  ];
  for (const it of items) lines.push('', `## G${round}.${it.n}`, '', String(it.quote ?? '').trim());
  return `${lines.join('\n')}\n`;
}

/** How many times the factory has accepted the recommended answers on this job, from its history. */
export function autoAnswerCount(job) {
  return (job.history || []).filter((h) => h.note === AUTO_ANSWER_NOTE).length;
}

/**
 * Why the factory may not accept this spec check's recommendations itself: `held`, empty when it may. A protected path
 * does not hold while a plan review is ahead (a human reads the plan before the job builds); it goes to `waived` instead.
 * A job whose stored plan.frontPage lists a front-page file always holds, even while a plan review is ahead.
 */
export function autoAnswerHeld(job, cfg, grill, files = null) {
  const held = [];
  const waived = [];
  const frontPage = isPlain(job.plan) && Array.isArray(job.plan.frontPage) ? job.plan.frontPage.filter((p) => typeof p === 'string' && p) : [];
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
  const everyCopy = new Map();
  for (const f of Array.isArray(files) ? files : []) {
    const name = f.split('/').pop();
    everyCopy.set(name, (everyCopy.get(name) ?? true) && matchesAny(f, globs));
  }
  const guarded = new Map([...everyCopy].filter(([, all]) => all).map(([n]) => [n.replace(MARKS, ''), n]).filter(([k]) => k));
  // A protected directory is the last non-empty run of wildcard-free segments before a glob's last one:
  // `src/*/secret/**` gives `secret/`, `src/auth*/**` gives `src/`, and `**/*.pem` gives none.
  const dirOf = (glob) => glob.split('/').slice(0, -1).join('/').split(/(?:^|\/)[^/]*[*?[\]{}][^/]*(?:\/|$)/).filter(Boolean).at(-1) ?? '';
  const dirs = new Set(globs.map((g) => dirOf(g).toLowerCase().replace(MARKS, '')).filter(Boolean).map((d) => `${d}/`));
  // A protected name or directory counts only where no name character comes before it.
  const named = (key, after = '') => new RegExp(`(?<![A-Za-z0-9_.-])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${after}`);
  for (const it of items) {
    const label = `${it.section} ${it.n}`;
    const text = it.text || '';
    const folded = text.toLowerCase();
    if (it.absolute) held.push(`${label} names an absolute path`);
    // A full stop after the name still counts (`edit core.mjs.`); a longer name (`core.mjs.bak`) does not.
    for (const [key, name] of guarded) if (named(key, String.raw`(?!\.?[A-Za-z0-9_-])`).test(text)) guard.push(`${label} names a protected file without its folder: ${name}`);
    for (const dir of dirs) if (named(dir).test(folded)) guard.push(`${label} names a protected path: ${dir}`);
    if (it.recommendation == null) held.push(`${label} has no recommended answer`);
    if (it.needsHuman !== true && it.needsHuman !== false) held.push(`${label} has no readable "Needs a human:" marker`);
    if (it.needsHuman === true) held.push(`${label} needs a human: ${it.reason || 'no reason given'}`);
    for (const p of it.paths || []) if (matchesAny(p, globs) || matchesAny(`${p}/`, globs)) guard.push(`${label} names a protected path: ${p}`);
  }
  return { held, waived };
}

