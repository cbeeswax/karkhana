// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
import { LINE_BREAKERS } from './base.mts';
import { DEFAULT_CONFIG } from './config.mts';
import { scanSecrets } from './secrets.mts';
import {
  personalData,
} from './context/index.mts';
import {
  checkReview,
  headingVerdict,
  reviewFindingDetails,
} from './grill.mts';
import { byCodeUnit, countable, dig, isCount, isOneOf, isPlain, isWhole, lookup, own, ownField } from './values.mts';
import { fenced, oneLine } from './markdown.mts';
import { citationPath, textCitations } from './citations.mts';
import { GRILL_TITLE, grillFormatProblems, parseGrill } from './grill-file.mts';
import type { Citation } from './citations.mts';
import type { GrillSection } from './grill-file.mts';

// ---------------------------------------------------------------- the agent eval set (#158)

/** The two stages an eval case can test. */
export type EvalStage = 'grill' | 'review';
/** A planted case hides problems the agent should find; a clean one has none. */
export type EvalKind = 'planted' | 'clean';
/** The verdict an eval case expects: a planted grill case is right with revise or ask. */
export type EvalVerdictWord = 'revise-or-ask' | 'clear' | 'fail' | 'pass';
/** A risk or pain level of an eval case's job. */
export type EvalLevel = 'low' | 'medium' | 'high';

/** One `where` entry of an expected finding: a repository path, and optionally the lines a citation must overlap. */
export interface EvalWhere {
  path: string;
  from?: number;
  to?: number;
}

/** One expected finding of an eval case, as case.json holds it. */
export interface EvalExpected {
  key: string;
  summary: string;
  terms: string[][];
  where?: EvalWhere[];
  section?: GrillSection | 'any';
}

/** An eval case's case.json, format 1, as evalCaseProblems accepts it. */
export interface EvalCase {
  format: 1;
  id: string;
  stage: EvalStage;
  agent: string;
  reviewer?: string;
  kind: EvalKind;
  from: { issue: number; round: number; at: string; note: string };
  base: string;
  tree?: string;
  job: { title: string; type: string; risk: EvalLevel; pain: EvalLevel; surfaces: string[] };
  expected: EvalExpected[];
}

/** What scoreEvalAttempt makes of one agent output against an eval case. */
export interface EvalScore {
  status: 'scored' | 'unreadable' | 'invalid-case';
  verdict: { expected: EvalVerdictWord | null; got: string | null; right: boolean };
  caught: string[];
  missed: string[];
  findings: number;
  unmatched: number;
  falseAlarms: number;
  formatProblems: number;
}

/** One problem evalCaseProblems finds in an eval case folder. */
export interface EvalCaseProblem {
  rule: string;
  message: string;
}

/** The shape of an eval case id, an expected finding's key and an eval run's name. */
export const EVAL_ID = /^[a-z0-9][a-z0-9-]{2,47}$/;
/** The job files an eval case of each stage holds under `inputs/`. */
export const EVAL_INPUTS = Object.freeze({
  grill: Object.freeze({ required: Object.freeze(['issue.md', 'intake.md', 'spec.md']), optional: Object.freeze(['design.md']) }),
  review: Object.freeze({ required: Object.freeze(['issue.md', 'intake.md', 'spec.md', 'build-1.md', 'gate-1.md']), optional: Object.freeze(['design.md']) }),
});
/** The repository files an attempt reads as they are today, laid over the case's base commit. */
export const EVAL_OVERLAY = Object.freeze({ grill: Object.freeze([]), review: Object.freeze(['factory/REVIEW_CONTRACT.md']) });
// The verdict each kind of case expects; a planted grill case is right with revise or ask.
const EVAL_VERDICTS: Readonly<Record<EvalStage, Readonly<Record<EvalKind, EvalVerdictWord>>>> = { grill: { planted: 'revise-or-ask', clean: 'clear' }, review: { planted: 'fail', clean: 'pass' } };
// Words every finding of the output templates holds: the eight GRILL_LABEL words and the REVIEW_CONTRACT.md finding words.
const EVAL_TEMPLATE_WORDS = ['gap', 'answer', 'recommended', 'evidence', 'needs a human', 'repeats', 'why it matters', 'options', 'where', 'fix', 'blocker', 'major', 'minor'];
const EVAL_WORD = /[\p{L}\p{N}]/u;
const EVAL_TERM_EDGE = /[\p{L}\p{N}_]/u;

// The items of a list read from outside, or none when it is not a list.
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
// A safe integer, of any sign.
const isSafeInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

/** A text's normal form for matching: NFKC, lower case, backticks and `*` deleted, outer `_` made spaces, white space collapsed. */
function evalText(s: unknown): string {
  const cps = [...String(s).normalize('NFKC').toLowerCase().replace(/[`*]/g, '')];
  const word = (c: string | undefined): boolean => c !== undefined && EVAL_WORD.test(c);
  return cps.map((c, i) => (c === '_' && !(word(cps[i - 1]) && word(cps[i + 1])) ? ' ' : c)).join('').replace(/\s+/g, ' ').trim();
}

/** The code point at `i`, or '' at or past the end. */
const pointAt = (s: string, i: number): string => { const cp = s.codePointAt(i); return cp === undefined ? '' : String.fromCodePoint(cp); };

/** The code point that ends just before `i`, or ''. */
const pointBefore = (s: string, i: number): string => (i === 0 ? '' : pointAt(s, i >= 2 && /[\udc00-\udfff]/.test(s.charAt(i - 1)) ? i - 2 : i - 1));

/** Does the normalised `term` occur in the normalised `text` with neither a letter, a digit nor `_` on either side? */
function termAt(text: string, term: string): boolean {
  if (!term) return false;
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
    const after = pointAt(text, i + term.length);
    if (!EVAL_TERM_EDGE.test(pointBefore(text, i)) && !EVAL_TERM_EDGE.test(after)) return true;
  }
  return false;
}

/** Does a citation meet a `where` entry: the same path, and overlapping lines when the entry has lines? */
function citationMeets(c: Citation, w: Record<string, unknown>): boolean {
  if (c.path !== w.path) return false;
  if (w.from === undefined && w.to === undefined) return true;
  // A checked case holds whole numbers here; Number() reads anything else as `<=` and `>=` would.
  return c.from !== undefined && c.to !== undefined && c.from <= c.to && c.from <= Number(w.to) && c.to >= Number(w.from);
}

/** One finding of an output as the matcher reads it: its grill section (none on a review), normal-form text and citations. */
interface EvalFinding {
  section?: GrillSection;
  text: string;
  citations: Citation[];
}

/** An expected finding with a string key: the entries scoreEvalAttempt scores. */
type KeyedEntry = Record<string, unknown> & { key: string };
const isKeyed = (e: unknown): e is KeyedEntry => isPlain(e) && typeof e.key === 'string';

/** The test that one expected finding is caught by a finding `{ section, text, citations }`, or null when it is malformed. */
function evalMatcher(e: KeyedEntry, stage: string): ((f: EvalFinding) => boolean) | null {
  const { terms, where, section } = e;
  const group = (g: unknown): g is string[] => Array.isArray(g) && g.length > 0 && g.every((t) => typeof t === 'string');
  if (!Array.isArray(terms) || !terms.length || !terms.every(group)) return null;
  if (where !== undefined && !(Array.isArray(where) && where.every(isPlain))) return null;
  const groups = terms.map((g) => g.map(evalText));
  return (f) => (stage !== 'grill' || section === undefined || section === 'any' || section === f.section)
    && groups.every((g) => g.some((t) => termAt(f.text, t)))
    && (where === undefined || where.some((w) => f.citations.some((c) => citationMeets(c, w))));
}

/** One output's findings as scoreEvalAttempt matches them, with its verdict word and format problem count. */
function evalOutput(stage: string, text: string): { got: string | null; findings: EvalFinding[]; problems: number } {
  if (stage === 'review') {
    const got = headingVerdict(fenced(text));
    const findings = reviewFindingDetails(text).map((f) => ({ text: evalText(f.text), citations: f.citations }));
    return { got, findings, problems: got ? checkReview(text, got).length : 0 };
  }
  const title = fenced(text, true).find((l) => !l.inFence && l.line.startsWith('# '))?.line;
  const grill = parseGrill(text);
  return {
    got: title && GRILL_TITLE.test(title) ? title.slice(title.lastIndexOf(' ') + 1).toLowerCase() : null,
    findings: grill.items.map((it) => ({ section: it.section, text: evalText(it.quote), citations: textCitations(it.quote) })),
    problems: grillFormatProblems(grill).length,
  };
}

/** Scores one agent output against an eval case. An expected finding is caught when one finding holds a term of every
 * group as a whole word (evalText, termAt) and meets one of its `where` entries. Status is `scored`, `unreadable` (no
 * output or no verdict) or `invalid-case`. Never throws. */
export function scoreEvalAttempt(evalCase: unknown, output: unknown): EvalScore {
  const zero = { findings: 0, unmatched: 0, falseAlarms: 0, formatProblems: 0 };
  const invalid: EvalScore = { status: 'invalid-case', verdict: { expected: null, got: null, right: false }, caught: [], missed: [], ...zero };
  try {
    if (!isPlain(evalCase)) return invalid;
    const { stage, kind, expected } = evalCase;
    if (!Array.isArray(expected)) return invalid;
    const wanted = lookup(lookup(EVAL_VERDICTS, stage) ?? {}, kind);
    if (wanted === undefined) return invalid;
    const entries = expected.filter(isKeyed);
    const unreadable: EvalScore = { status: 'unreadable', verdict: { expected: wanted, got: null, right: false }, caught: [], missed: entries.map((e) => e.key), ...zero };
    if (typeof output !== 'string') return unreadable;
    const { got, findings, problems } = evalOutput(String(stage), output);
    if (!got) return unreadable;
    const used = findings.map(() => false);
    const caught: string[] = [];
    const missed: string[] = [];
    for (const e of entries) {
      const caughtBy = evalMatcher(e, String(stage));
      let hit = false;
      findings.forEach((f, i) => { if (caughtBy?.(f)) hit = used[i] = true; });
      (hit ? caught : missed).push(e.key);
    }
    const right = wanted === 'revise-or-ask' ? got === 'revise' || got === 'ask' : got === wanted;
    return {
      status: 'scored', verdict: { expected: wanted, got, right }, caught, missed, findings: findings.length,
      unmatched: kind === 'planted' ? used.filter((u) => !u).length : 0, falseAlarms: kind === 'clean' ? findings.length : 0, formatProblems: problems,
    };
  } catch {
    return invalid;
  }
}

const EVAL_FROM_PROBLEM = 'from must hold issue and round as whole numbers from 1, at as an ISO time such as 2026-12-10T14:36:44.751Z, and a note of 1 to 300 characters';
const EVAL_FIELDS = ['format', 'id', 'stage', 'agent', 'reviewer', 'kind', 'from', 'base', 'tree', 'job', 'expected'];
const LEVELS: readonly EvalLevel[] = ['low', 'medium', 'high'];
const isText = (v: unknown, min: number, max: number): v is string => typeof v === 'string' && v.length >= min && v.length <= max;
const hasKeys = (o: unknown, keys: readonly string[]): o is Record<string, unknown> => isPlain(o) && JSON.stringify(Object.keys(o).sort(byCodeUnit)) === JSON.stringify([...keys].sort(byCodeUnit));
const isIsoAt = (v: unknown): boolean => typeof v === 'string' && !Number.isNaN(new Date(v).getTime()) && new Date(v).toISOString() === v;

/** What is wrong with case.json's fields, each as `<field> <what is wrong>`, in EVAL_FIELDS order, then unknown keys. */
function evalFieldProblems(c: Record<string, unknown>, id: unknown): string[] {
  const grill = c.stage === 'grill';
  const review = c.stage === 'review';
  const absent = (key: string): boolean => !Object.hasOwn(c, key);
  const sha = /^[0-9a-f]{40}$/;
  const { from, job } = c;
  const checks: [string, boolean, string][] = [
    ['id', typeof c.id === 'string' && EVAL_ID.test(c.id) && c.id === id, `id must match EVAL_ID and equal the folder name ${String(id)}`],
    ['stage', grill || review, 'stage must be grill or review'],
    ['agent', grill ? c.agent === 'factory-grill' : !review || c.agent === `factory-reviewer-${String(c.reviewer)}`, 'agent must be factory-grill for a grill case and factory-reviewer-<reviewer> for a review case'],
    ['reviewer', review ? typeof c.reviewer === 'string' && /^[a-z]{2,20}$/.test(c.reviewer) : absent('reviewer'), 'reviewer must be 2 to 20 lower-case letters on a review case and absent on a grill case'],
    ['kind', c.kind === 'planted' || c.kind === 'clean', 'kind must be planted or clean'],
    ['from', hasKeys(from, ['issue', 'round', 'at', 'note']) && [from.issue, from.round].every(countable) && isIsoAt(from.at) && isText(from.note, 1, 300), EVAL_FROM_PROBLEM],
    ['base', typeof c.base === 'string' && sha.test(c.base), 'base must be a commit id of 40 lower-case hex digits'],
    ['tree', review ? typeof c.tree === 'string' && sha.test(c.tree) : absent('tree'), 'tree must be a tree id of 40 lower-case hex digits on a review case and absent on a grill case'],
    ['job', hasKeys(job, ['title', 'type', 'risk', 'pain', 'surfaces']) && isText(job.title, 1, 200) && typeof job.type === 'string' && Object.hasOwn(DEFAULT_CONFIG.playbooks, job.type)
      && isOneOf(LEVELS, job.risk) && isOneOf(LEVELS, job.pain) && Array.isArray(job.surfaces) && job.surfaces.length <= 10 && job.surfaces.every((s: unknown) => typeof s === 'string' && /^[a-z][a-z-]{0,30}$/.test(s)),
    'job must hold title (1 to 200 characters), type (a playbook), risk and pain (low, medium or high) and up to 10 surfaces'],
    ['expected', Array.isArray(c.expected), 'expected must be an array'],
  ];
  const unknown = Object.keys(c).filter((k) => !EVAL_FIELDS.includes(k)).sort(byCodeUnit).map((k) => `${k} is not a field of format 1`);
  return [...checks.filter(([, ok]) => !ok).map(([, , message]) => message), ...unknown];
}

/** What is wrong with one expected finding, each as the text after `expected[<i>] `. */
function expectedProblems(e: unknown, grill: boolean): string[] {
  if (!isPlain(e)) return ['must be an object'];
  const wrong: string[] = [];
  if (Object.keys(e).some((k) => !['key', 'summary', 'terms', 'where', 'section'].includes(k))) wrong.push('may hold only key, summary, terms, where and section');
  if (typeof e.key !== 'string' || !EVAL_ID.test(e.key)) wrong.push('key must match EVAL_ID');
  if (!isText(e.summary, 10, 200)) wrong.push('summary must be 10 to 200 characters');
  const term = (t: unknown): boolean => typeof t === 'string' && isText(evalText(t), 2, 60);
  const terms = Array.isArray(e.terms) && e.terms.length >= 1 && e.terms.length <= 6 && e.terms.every((g: unknown) => Array.isArray(g) && g.length >= 1 && g.length <= 8 && g.every(term));
  if (!terms) wrong.push('terms must be 1 to 6 groups, each of 1 to 8 terms of 2 to 60 characters');
  const line = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= 999999999;
  const entry = (w: unknown): boolean => isPlain(w) && Object.keys(w).every((k) => ['path', 'from', 'to'].includes(k)) && typeof w.path === 'string' && citationPath(w.path)?.path === w.path
    && ((w.from === undefined && w.to === undefined) || (line(w.from) && line(w.to) && w.from <= w.to));
  if (e.where !== undefined && !(Array.isArray(e.where) && e.where.length >= 1 && e.where.length <= 5 && e.where.every(entry))) wrong.push('where must be 1 to 5 entries, each a repository path with a folder and an extension, and optionally from and to lines');
  if (e.section !== undefined && !(grill && isOneOf(['gap', 'question', 'any'], e.section))) wrong.push('section must be gap, question or any, and only on a grill case');
  for (const g of listOf(e.terms)) {
    for (const t of listOf(g)) {
      if (typeof t === 'string' && EVAL_TEMPLATE_WORDS.includes(evalText(t))) wrong.push(`term ${t} is a word of the output template, so every finding holds it`);
    }
  }
  return wrong;
}

/** What is wrong with one eval case folder, `{ id, files }`: its name, and each path under it mapped to its UTF-8 text or
 * null. `[{ rule, message }]` in a fixed order: file contents, case-json (which stops the rest), field, unknown-file,
 * missing-file, kind-expected, expected, duplicate-key, weak-matcher, reference-stale. Never throws. */
export function evalCaseProblems(input: unknown): EvalCaseProblem[] {
  const problems: EvalCaseProblem[] = [];
  const add = (rule: string, message: string): void => { problems.push({ rule, message }); };
  try {
    const id = isPlain(input) ? input.id : undefined;
    const given = isPlain(input) ? input.files : undefined;
    const files: Record<string, unknown> = isPlain(given) ? given : {};
    const paths = Object.keys(files).sort(byCodeUnit);
    for (const p of paths) {
      const text = files[p];
      if (typeof text !== 'string') { add('unreadable-file', `\`${p}\` cannot be read as UTF-8 text.`); continue; }
      const secret = scanSecrets(text)[0];
      if (secret) add('secret', `\`${p}\` line ${secret.line} looks like a credential (${secret.rule}).`);
      const personal = personalData(text);
      if (personal.length) add('personal-data', `\`${p}\` holds personal data (${personal.join(', ')}).`);
    }
    const raw = Object.hasOwn(files, 'case.json') ? files['case.json'] : null;
    const broken = {};
    let c: unknown;
    try { c = typeof raw === 'string' ? JSON.parse(raw) : undefined; } catch { c = broken; }
    const stop = typeof raw !== 'string' ? 'case.json is missing.' : c === broken ? 'case.json is not valid JSON.'
      : !isPlain(c) ? 'case.json is not a JSON object.' : c.format !== 1 ? `case.json has format ${JSON.stringify(c.format)}; this reader reads format 1.` : null;
    // A case.json that is not an object always has a stop message; the second test only tells the type checker so.
    if (stop !== null || !isPlain(c)) { add('case-json', stop ?? 'case.json is not a JSON object.'); return problems; }
    for (const message of evalFieldProblems(c, id)) add('field', `case.json: ${message}.`);
    const stage = c.stage === 'grill' || c.stage === 'review' ? c.stage : null;
    if (stage) {
      const { required, optional } = EVAL_INPUTS[stage];
      const patch = stage === 'review' ? ['change.patch'] : [];
      const allowed = ['case.json', 'reference.md', ...patch, ...[...required, ...optional].map((n) => `inputs/${n}`)];
      for (const p of paths) if (!allowed.includes(p)) add('unknown-file', `\`${p}\` is not a file a ${stage} case may hold.`);
      for (const p of ['reference.md', ...patch, ...required.map((n) => `inputs/${n}`)].sort(byCodeUnit)) if (!Object.hasOwn(files, p)) add('missing-file', `\`${p}\` is missing.`);
    }
    const expected = c.expected;
    if (Array.isArray(expected)) {
      const n = expected.length;
      if ((c.kind === 'planted' && (n < 1 || n > 10)) || (c.kind === 'clean' && n > 0)) add('kind-expected', `case.json: a ${String(c.kind)} case needs ${c.kind === 'planted' ? '1 to 10' : 'no'} expected findings; it has ${n}.`);
      const sound = expected.map((e: unknown, i: number) => {
        const wrong = expectedProblems(e, stage === 'grill');
        for (const w of wrong) add('expected', `case.json: expected[${i}] ${w}.`);
        return !wrong.length;
      });
      const keys = new Set<string>();
      expected.forEach((e: unknown, i: number) => {
        if (!isPlain(e) || typeof e.key !== 'string') return;
        if (keys.has(e.key)) add('duplicate-key', `case.json: expected[${i}] key ${e.key} is used more than once.`);
        keys.add(e.key);
      });
      // A sound entry is a plain object with a list of terms; the isPlain and isArray tests only tell the type checker so.
      expected.forEach((e: unknown, i: number) => {
        if (sound[i] && isPlain(e) && Array.isArray(e.terms) && e.terms.length < 2 && e.where === undefined) add('weak-matcher', `case.json: expected[${i}] (${String(e.key)}) needs at least 2 term groups, or 1 group and a where.`);
      });
    }
    if (problems.length) return problems;
    const s = scoreEvalAttempt(c, files['reference.md']);
    const details = s.status !== 'scored' ? ['unreadable'] : [
      ...(s.verdict.right ? [] : [`verdict ${String(s.verdict.got)} (expected ${String(s.verdict.expected)})`]),
      ...(s.missed.length ? [`missed ${s.missed.join(', ')}`] : []),
      ...(c.kind === 'clean' && s.findings ? [`${s.findings} finding(s) on a clean case`] : []),
      ...(s.formatProblems ? [`${s.formatProblems} format problem(s)`] : []),
    ];
    if (details.length) add('reference-stale', `reference.md no longer scores as the case expects: ${details.join('; ')}.`);
    return problems;
  } catch {
    return problems.length ? problems : [{ rule: 'case-json', message: 'case.json is missing.' }];
  }
}

/** Adds each count of `counts` to the same field of `into`. */
function addCounts<K extends string>(into: Record<NoInfer<K>, number>, counts: Readonly<Record<K, number>>): void {
  for (const key in counts) if (Object.hasOwn(counts, key)) into[key] += counts[key];
}

/** An eval run file as compareEvalRuns, renderEvalResults and evalKeepsQuality read it: format 1, a run name, cases and attempts. */
export type EvalRunFile = Record<string, unknown> & { format: 1; run: string; cases: Record<string, unknown>; attempts: unknown[] };
const isEvalRun = (r: unknown): r is EvalRunFile => isPlain(r) && r.format === 1 && typeof r.run === 'string' && isPlain(r.cases) && Array.isArray(r.attempts);

/** A run's entry for a case id it holds as a plain object (every caller passes such an id); {} otherwise. */
const caseIn = (cases: Record<string, unknown>, id: string): Record<string, unknown> => { const c = cases[id]; return isPlain(c) ? c : {}; };

/** An eval run's totals, as summarizeEvalRun counts them. */
export interface EvalTotals {
  caught: number;
  expected: number;
  falseAlarms: number;
  cleanAttempts: number;
  verdictsRight: number;
  verdicts: number;
  scored: number;
  unreadable: number;
  unprepared: number;
  notRun: number;
}

/** The expected findings caught on the attempts of one number `k` (any value a run file holds there). */
export interface EvalAttemptNumbers {
  k: unknown;
  caught: number;
  expected: number;
  falseAlarms: number;
}

/** One case's numbers in a run: how often each expected key was caught. */
export interface EvalCaseNumbers {
  attempts: number;
  caught: Record<string, number>;
  falseAlarms: number;
  verdictsRight: number;
  unreadable: number;
}

/** One agent's numbers in a run. */
export interface EvalAgentNumbers {
  attempts: number;
  caught: number;
  expected: number;
  falseAlarms: number;
  cleanAttempts: number;
  verdictsRight: number;
  unreadable: number;
}

/** What summarizeEvalRun gives: the totals, and the numbers by attempt, case and agent. */
export interface EvalRunSummary extends EvalTotals {
  byAttempt: EvalAttemptNumbers[];
  byCase: Record<string, EvalCaseNumbers>;
  byAgent: Record<string, EvalAgentNumbers>;
}

/** An eval run's numbers from `{ cases, attempts }`: totals, `byAttempt`, `byCase` and `byAgent`. An attempt counts when
 * `scored` or `unreadable`; one for an unknown case, or a repeat of a case and `k`, is skipped. Never throws. */
export function summarizeEvalRun(input: unknown): EvalRunSummary {
  const totals = (): EvalTotals => ({ caught: 0, expected: 0, falseAlarms: 0, cleanAttempts: 0, verdictsRight: 0, verdicts: 0, scored: 0, unreadable: 0, unprepared: 0, notRun: 0 });
  try {
    const givenCases = isPlain(input) ? input.cases : undefined;
    const cases: Record<string, unknown> = isPlain(givenCases) ? givenCases : {};
    const attempts = isPlain(input) ? listOf(input.attempts) : [];
    const out = totals();
    const byK = new Map<unknown, EvalAttemptNumbers>();
    const byCase: Record<string, EvalCaseNumbers> = {};
    const byAgent: Record<string, EvalAgentNumbers> = {};
    const ids = Object.keys(cases).filter((id) => isPlain(cases[id])).sort(byCodeUnit);
    const keysOf = (id: string): string[] => listOf(caseIn(cases, id).expected).filter((k): k is string => typeof k === 'string');
    for (const agent of [...new Set(ids.map((id) => String(caseIn(cases, id).agent)))].sort(byCodeUnit)) {
      own(byAgent, agent, () => ({ attempts: 0, caught: 0, expected: 0, falseAlarms: 0, cleanAttempts: 0, verdictsRight: 0, unreadable: 0 }));
    }
    for (const id of ids) {
      const caught: Record<string, number> = {};
      for (const key of keysOf(id)) own(caught, key, () => 0);
      own(byCase, id, () => ({ attempts: 0, caught, falseAlarms: 0, verdictsRight: 0, unreadable: 0 }));
    }
    const seen = new Set<string>();
    for (const a of attempts) {
      const row = isPlain(a) ? lookup(byCase, a.case) : undefined;
      if (!isPlain(a) || typeof a.case !== 'string' || !row) continue;
      const once = JSON.stringify([a.case, a.k ?? null]);
      if (seen.has(once)) continue;
      seen.add(once);
      if (a.status === 'unprepared' || a.status === 'not-run') out[a.status === 'unprepared' ? 'unprepared' : 'notRun']++;
      if (a.status !== 'scored' && a.status !== 'unreadable') continue;
      const c = caseIn(cases, a.case);
      const keys = keysOf(a.case);
      const hits = keys.filter((k) => Array.isArray(a.caught) && a.caught.includes(k));
      const right = isPlain(a.verdict) && a.verdict.right === true ? 1 : 0;
      const alarms = isCount(a.falseAlarms) && a.falseAlarms > 0 ? a.falseAlarms : 0;
      const clean = c.kind === 'clean' ? 1 : 0;
      const unread = a.status === 'unreadable' ? 1 : 0;
      const found = { caught: hits.length, expected: keys.length, falseAlarms: alarms };
      let byAttempt = byK.get(a.k);
      if (!byAttempt) { byAttempt = { k: a.k, caught: 0, expected: 0, falseAlarms: 0 }; byK.set(a.k, byAttempt); }
      addCounts(byAttempt, found);
      addCounts(out, { ...found, cleanAttempts: clean, verdictsRight: right, verdicts: 1, scored: 1 - unread, unreadable: unread });
      addCounts(row, { attempts: 1, falseAlarms: alarms, verdictsRight: right, unreadable: unread });
      // Every hit is a key keysOf gave when byCase was built, so the entry is there.
      for (const k of hits) row.caught[k] = (row.caught[k] ?? 0) + 1;
      const agentRow = lookup(byAgent, String(c.agent));
      if (agentRow) addCounts(agentRow, { ...found, attempts: 1, cleanAttempts: clean, verdictsRight: right, unreadable: unread });
    }
    return { ...out, byAttempt: [...byK.values()].sort((x, y) => Number(x.k) - Number(y.k)), byCase, byAgent };
  } catch {
    return { ...totals(), byAttempt: [], byCase: {}, byAgent: {} };
  }
}

/** The tokens a run's recorded attempts spent: `{ total, attempts }`. */
export interface EvalTokens {
  total: number;
  attempts: number;
}

/** One run's totals in a comparison, with its run name. */
export type EvalSideTotals = EvalTotals & { run: string };

/** What compareEvalRuns gives: whether the runs compare, why not, and the numbers of each agent and of each run. */
export interface EvalComparison {
  comparable: boolean;
  reasons: string[];
  rows: { agent: string; before: EvalAgentNumbers | null; after: EvalAgentNumbers | null }[];
  totals: { before: EvalSideTotals | null; after: EvalSideTotals | null };
  lessons?: { before: 'on' | 'off'; after: 'on' | 'off' };
  tokens?: { before: EvalTokens; after: EvalTokens };
}

/** Two eval run files side by side, numbers recomputed with summarizeEvalRun. Each side of `totals` also carries its
 * `run` name, for the heading renderEvalComparison writes. Never throws. */
export function compareEvalRuns(before: unknown, after: unknown): EvalComparison {
  const unreadable = (side: string): EvalComparison => ({ comparable: false, reasons: [`the ${side} run is not readable`], rows: [], totals: { before: null, after: null } });
  try {
    if (!isEvalRun(before)) return unreadable('before');
    if (!isEvalRun(after)) return unreadable('after');
    const reasons: string[] = [];
    const hashOf = (r: EvalRunFile, id: string): unknown => { const c = r.cases[id]; return isPlain(c) ? c.hash : undefined; };
    for (const id of [...new Set([...Object.keys(before.cases), ...Object.keys(after.cases)])].sort(byCodeUnit)) {
      const inBoth = [before, after].map((r) => Object.hasOwn(r.cases, id));
      if (!inBoth[0] || !inBoth[1]) reasons.push(`case ${id} is in ${(inBoth[0] ? before : after).run} only`);
      else if (hashOf(before, id) !== hashOf(after, id)) reasons.push(`case ${id} changed between the runs`);
    }
    for (const r of [before, after]) if (r.attemptsPerCase === 1) reasons.push(`${r.run} has 1 attempt per case, so its spread is unknown`);
    const b = summarizeEvalRun({ cases: before.cases, attempts: before.attempts });
    const a = summarizeEvalRun({ cases: after.cases, attempts: after.attempts });
    const side = (s: EvalRunSummary, agent: string): EvalAgentNumbers | null => lookup(s.byAgent, agent) ?? null;
    const rows = [...new Set([...Object.keys(b.byAgent), ...Object.keys(a.byAgent)])].sort(byCodeUnit).map((agent) => ({ agent, before: side(b, agent), after: side(a, agent) }));
    const total = (s: EvalRunSummary, run: string): EvalSideTotals => { const { byAttempt, byCase, byAgent, ...t } = s; return { run, ...t }; };
    // What the briefs carried and what the attempts spent (#489), so a lessons-on run can be set against a lessons-off one.
    const lessons = { before: before.lessons === 'off' ? 'off' as const : 'on' as const, after: after.lessons === 'off' ? 'off' as const : 'on' as const };
    return { comparable: !reasons.length, reasons, rows, totals: { before: total(b, before.run), after: total(a, after.run) }, lessons, tokens: { before: evalTokens(before), after: evalTokens(after) } };
  } catch {
    return unreadable('before');
  }
}

// ---------------------------------------------------------------- model trials (#159)

/** The fewest and the most attempts per case a run may have to be one side of a model trial; `start` enforces the most. */
export const EVAL_MIN_ATTEMPTS = 3;
export const EVAL_MAX_ATTEMPTS = 10;
/** Each model slot (a dotted path of `models`) and the agents it drives; `'reviewers'` means every factory-reviewer-* agent. */
export const MODEL_SLOTS = Object.freeze({
  intake: Object.freeze(['factory-intake']),
  decompose: Object.freeze(['factory-decompose']),
  design: Object.freeze(['factory-design']),
  spec: Object.freeze(['factory-spec', 'factory-acceptance']),
  grill: Object.freeze(['factory-grill']),
  builder: Object.freeze(['factory-builder']),
  approver: Object.freeze(['factory-approver', 'factory-retro']),
  'reviewer.low': 'reviewers',
  'reviewer.medium': 'reviewers',
  'reviewer.high': 'reviewers',
});
/** A model slot: a key of MODEL_SLOTS. */
export type ModelSlot = keyof typeof MODEL_SLOTS;
const isModelSlot = (slot: string): slot is ModelSlot => Object.hasOwn(MODEL_SLOTS, slot);
const isValidCount = (n: unknown): n is number => isSafeInt(n) && n >= 1 && n <= EVAL_MAX_ATTEMPTS;
const isTrialCount = (n: unknown): n is number => isSafeInt(n) && n >= EVAL_MIN_ATTEMPTS && n <= EVAL_MAX_ATTEMPTS;
const TRIAL_SIDES = ['baseline', 'candidate'] as const;

/** One run's numbers for one agent in a model trial. */
export interface TrialNumbers {
  caught: number;
  expected: number;
  falseAlarms: number;
  cleanAttempts: number;
  verdictsRight: number;
  verdicts: number;
  unreadable: number;
  caughtByKey: Record<string, number>;
}

/** One side of a model trial: the run's name, the model it was started with, and its numbers for the agent. */
export interface TrialSide {
  run: string;
  model: string | null;
  numbers: TrialNumbers;
}

/** What evalKeepsQuality gives: the outcome and why, the cases both runs share, and each side's numbers. */
export type TrialResult = {
  reasons: string[];
  cases: string[];
  planted: number;
  clean: number;
  attemptsPerCase: number | null;
} & (
  | { outcome: 'not-comparable'; baseline: TrialSide | null; candidate: TrialSide | null }
  | { outcome: 'keeps' | 'loses'; baseline: TrialSide; candidate: TrialSide }
);

/** A counted attempt: a plain record with its case id and a whole k from 1. */
type CountedAttempt = Record<string, unknown> & { case: string; k: number };

/** The ids of a run's cases whose entry is a plain object with this agent, in code-unit order. */
const casesOfAgent = (r: EvalRunFile, agent: unknown): string[] => Object.keys(r.cases).filter((id) => isPlain(r.cases[id]) && caseIn(r.cases, id).agent === agent).sort(byCodeUnit);

/** One readable run's numbers for one agent: summarizeEvalRun over its cases and the attempts within its attemptsPerCase. */
function trialNumbers(r: EvalRunFile, agent: unknown): TrialNumbers {
  const ids = casesOfAgent(r, agent);
  const cases: Record<string, unknown> = {};
  for (const id of ids) own(cases, id, () => r.cases[id]);
  const n = r.attemptsPerCase;
  const attempts = isValidCount(n) ? r.attempts.filter((a) => isPlain(a) && isWhole(a.k) && a.k >= 1 && a.k <= n) : r.attempts;
  const s = summarizeEvalRun({ cases, attempts });
  const caughtByKey: Record<string, number> = {};
  for (const id of ids) {
    const numbers = lookup(s.byCase, id);
    if (caseIn(cases, id).kind !== 'planted' || !numbers) continue;
    const caught = numbers.caught;
    for (const key of Object.keys(caught)) own(caughtByKey, `${id}/${key}`, () => caught[key] ?? 0);
  }
  const { caught, expected, falseAlarms, cleanAttempts, verdictsRight, verdicts, unreadable } = s;
  return { caught, expected, falseAlarms, cleanAttempts, verdictsRight, verdicts, unreadable, caughtByKey };
}

/** A run's counted attempts: the first record of each common case and k (k within a valid attemptsPerCase), when it is
 * scored or unreadable, ordered by case, then k. */
function countedAttempts(r: EvalRunFile, common: readonly string[]): CountedAttempt[] {
  const cap = isValidCount(r.attemptsPerCase) ? r.attemptsPerCase : Infinity;
  const seen = new Set<string>();
  const out: CountedAttempt[] = [];
  const inRange = (a: unknown): a is CountedAttempt => isPlain(a) && typeof a.case === 'string' && common.includes(a.case) && countable(a.k) && a.k <= cap;
  for (const a of r.attempts) {
    if (!inRange(a)) continue;
    const once = JSON.stringify([a.case, a.k]);
    if (seen.has(once)) continue;
    seen.add(once);
    if (a.status === 'scored' || a.status === 'unreadable') out.push(a);
  }
  return out.sort((x, y) => byCodeUnit(x.case, y.case) || x.k - y.k);
}

/** Why two readable runs cannot make a model trial of `agent`: AC6 rules 2 to 7 of #159, in order. */
function trialProblems(runs: readonly [EvalRunFile, EvalRunFile], agent: unknown, common: readonly string[]): string[] {
  const reasons: string[] = [];
  const [b] = runs;
  const started = runs.map((r) => typeof r.model === 'string' && r.model !== '');
  runs.forEach((r, i) => { if (!started[i]) reasons.push(`the ${TRIAL_SIDES[i]} run was not started with --model`); });
  const [bm, cm] = [runs[0].model, runs[1].model];
  if (typeof bm === 'string' && bm !== '' && typeof cm === 'string' && cm !== '') {
    const [bl, cl] = [bm.toLowerCase(), cm.toLowerCase()];
    if (bl.includes(cl) || cl.includes(bl)) reasons.push(`both runs are on model ${oneLine(bm)}`);
  }
  const of = runs.map((r) => casesOfAgent(r, agent));
  const [ofB, ofC] = [of[0] ?? [], of[1] ?? []];
  for (const id of [...new Set([...ofB, ...ofC])].sort(byCodeUnit)) {
    const inRun = [ofB.includes(id), ofC.includes(id)];
    if (!inRun[0] || !inRun[1]) reasons.push(`case ${oneLine(id)} is in the ${TRIAL_SIDES[inRun[0] ? 0 : 1]} only`);
    else if (!common.includes(id)) reasons.push(`case ${oneLine(id)} differs between the runs`);
  }
  if (!common.some((id) => caseIn(b.cases, id).kind === 'planted')) reasons.push('the agent has no planted case in both runs');
  if (!common.some((id) => caseIn(b.cases, id).kind === 'clean')) reasons.push('the agent has no clean case in both runs');
  runs.forEach((r, i) => {
    const n = r.attemptsPerCase;
    if (!(isSafeInt(n) && n >= EVAL_MIN_ATTEMPTS)) reasons.push(`the ${TRIAL_SIDES[i]} run does not have ${EVAL_MIN_ATTEMPTS} or more attempts per case`);
    else if (n > EVAL_MAX_ATTEMPTS) reasons.push(`the ${TRIAL_SIDES[i]} run has more than ${EVAL_MAX_ATTEMPTS} attempts per case`);
  });
  if (isTrialCount(runs[0].attemptsPerCase) && isTrialCount(runs[1].attemptsPerCase) && runs[0].attemptsPerCase !== runs[1].attemptsPerCase) reasons.push('the runs have different numbers of attempts per case');
  const counted = runs.map((r) => countedAttempts(r, common));
  runs.forEach((r, i) => {
    const n = r.attemptsPerCase;
    if (!isValidCount(n)) return;
    const have = new Set((counted[i] ?? []).map((a) => JSON.stringify([a.case, a.k])));
    for (const id of common) {
      for (let k = 1; k <= n; k++) if (!have.has(JSON.stringify([id, k]))) reasons.push(`attempt ${oneLine(id)}.${k} in the ${TRIAL_SIDES[i]} is not scored or unreadable`);
    }
  });
  const all = counted.flat();
  const differs = (list: readonly CountedAttempt[], field: string): boolean => list.some((a) => typeof dig(a.identity, field) !== 'string') || new Set(list.map((a) => dig(a.identity, field))).size > 1;
  if (differs(all, 'agentHash')) reasons.push('the agent file differs between the runs or is not recorded');
  if (differs(all, 'overlayHash')) reasons.push('the overlay differs between the runs or is not recorded');
  if (differs(all, 'cli')) reasons.push('the command-line tool differs between the runs or is not recorded');
  for (const id of common) if (differs(all.filter((a) => a.case === id), 'briefHash')) reasons.push(`the brief of case ${oneLine(id)} differs between the runs or is not recorded`);
  runs.forEach((r, i) => {
    const model = r.model;
    if (typeof model !== 'string') return;
    for (const a of counted[i] ?? []) {
      const m = dig(a.identity, 'model');
      if (typeof m === 'string' && m !== 'unknown' && !m.toLowerCase().includes(model.toLowerCase())) reasons.push(`attempt ${oneLine(a.case)}.${a.k} in the ${TRIAL_SIDES[i]} ran on another model`);
    }
  });
  return reasons;
}

/** Does a candidate eval run keep the quality of a baseline run for one agent? A model trial (#159): `not-comparable`
 * unless the runs were started on two models over the same cases with 3 to 10 scored attempts each and the same agent
 * file, overlay, command-line tool and briefs; otherwise `keeps` when the candidate catches every expected key at least
 * as often, raises no more false alarms, gets no fewer verdicts right and has no more unreadable attempts. Never throws. */
export function evalKeepsQuality(baseline: unknown, candidate: unknown, agent: unknown): TrialResult {
  const blank = { cases: [], planted: 0, clean: 0, attemptsPerCase: null, baseline: null, candidate: null };
  try {
    const sideOf = (r: unknown): TrialSide | null => (isEvalRun(r) ? { run: r.run, model: typeof r.model === 'string' ? r.model : null, numbers: trialNumbers(r, agent) } : null);
    const bs = sideOf(baseline);
    const cs = sideOf(candidate);
    const sides = { baseline: bs, candidate: cs };
    // A side is null exactly when its run is not readable; the isEvalRun tests only tell the type checker so.
    if (!bs || !cs || !isEvalRun(baseline) || !isEvalRun(candidate)) {
      return { outcome: 'not-comparable', reasons: TRIAL_SIDES.filter((_, i) => ![bs, cs][i]).map((side) => `the ${side} run is not readable`), ...blank, ...sides };
    }
    const [b, c] = [baseline, candidate];
    const theirs = casesOfAgent(c, agent);
    const common = casesOfAgent(b, agent).filter((id) => {
      const [x, y] = [caseIn(b.cases, id), caseIn(c.cases, id)];
      return theirs.includes(id) && typeof x.hash === 'string' && x.hash === y.hash && x.kind === y.kind;
    });
    const n = isValidCount(b.attemptsPerCase) && b.attemptsPerCase === c.attemptsPerCase ? b.attemptsPerCase : null;
    const shape = {
      cases: common, planted: common.filter((id) => caseIn(b.cases, id).kind === 'planted').length, clean: common.filter((id) => caseIn(b.cases, id).kind === 'clean').length,
      attemptsPerCase: n,
    };
    const problems = trialProblems([b, c], agent, common);
    if (problems.length) return { outcome: 'not-comparable', reasons: problems, ...shape, ...sides };
    const [x, y] = [bs.numbers, cs.numbers];
    const reasons: string[] = [];
    for (const [key, had] of Object.entries(x.caughtByKey)) {
      const got = lookup(y.caughtByKey, key) ?? 0;
      if (got < had) reasons.push(`caught ${oneLine(key)} in ${got} of ${String(n)} attempts, the baseline in ${had}`);
    }
    if (y.falseAlarms > x.falseAlarms) reasons.push(`raised ${y.falseAlarms} false alarm(s), the baseline ${x.falseAlarms}`);
    if (y.verdictsRight < x.verdictsRight) reasons.push(`got ${y.verdictsRight} verdict(s) right, the baseline ${x.verdictsRight}`);
    if (y.unreadable > x.unreadable) reasons.push(`had ${y.unreadable} unreadable attempt(s), the baseline ${x.unreadable}`);
    return { outcome: reasons.length ? 'loses' : 'keeps', reasons, ...shape, baseline: bs, candidate: cs };
  } catch {
    return { outcome: 'not-comparable', reasons: ['the runs could not be read'], ...blank };
  }
}

/** The run names a `modelEvidence` record points to, de-duplicated, in code-unit order. Never throws. */
export function modelEvidenceRuns(evidence: unknown): string[] {
  try {
    if (!isPlain(evidence)) return [];
    const names = new Set<string>();
    for (const slot of Object.keys(evidence)) {
      const entries = evidence[slot];
      if (!Object.hasOwn(MODEL_SLOTS, slot) || !isPlain(entries)) continue;
      for (const agent of Object.keys(entries)) {
        for (const side of TRIAL_SIDES) {
          const name = ownField(entries[agent], side);
          if (typeof name === 'string' && EVAL_ID.test(name)) names.add(name);
        }
      }
    }
    return [...names].sort(byCodeUnit);
  } catch {
    return [];
  }
}

/** A slot's model read from `models`: a string or null. */
function slotModel(models: unknown, slot: string): string | null {
  const v = slot.startsWith('reviewer.') ? ownField(ownField(models, 'reviewer'), slot.slice('reviewer.'.length)) : ownField(models, slot);
  return typeof v === 'string' ? v : null;
}

/** Whether a model trial supports the slot's model, and why. */
interface TrialSupport {
  supports: boolean;
  why: string;
}

/** A model trial's `supports` and `why`, from its result and the slot's model `M`. */
function trialSupport(result: TrialResult, M: string | null): TrialSupport {
  if (result.outcome === 'not-comparable') return { supports: false, why: `not comparable: ${result.reasons.join('; ')}` };
  const [bm, cm] = [result.baseline.model, result.candidate.model];
  const keeps = result.outcome === 'keeps';
  if (M === bm) return { supports: true, why: `on the baseline model; ${oneLine(String(cm))} ${keeps ? 'also kept' : 'lost'} quality` };
  if (M === cm) return { supports: keeps, why: `${oneLine(String(cm))} ${keeps ? 'kept' : 'lost'} quality against ${oneLine(String(bm))}` };
  return { supports: false, why: `the slot's model ${M === null ? '-' : oneLine(M)} is neither run's model` };
}

/** One model trial recorded for a slot, with its result. */
export type ModelTrial = { agent: string; baseline: string; candidate: string; result: TrialResult } & TrialSupport;

/** How well a slot's model is backed by model trials. */
export type ModelSlotStatus = 'backed' | 'partly-backed' | 'untried' | 'no-eval' | 'unsupported';

/** One slot of the model evidence report. */
export interface ModelSlotReport {
  slot: ModelSlot;
  model: string | null;
  agents: string[];
  measured: string[];
  status: ModelSlotStatus;
  trials: ModelTrial[];
}

/** What modelEvidenceReport gives. */
export interface ModelEvidenceReport {
  ok: boolean;
  problems: string[];
  slots: ModelSlotReport[];
  unslotted: string[];
}

/** Every model slot with its model, the agents it drives, the model trials recorded for it in `modelEvidence` and its
 * status (backed, partly-backed, untried, no-eval or unsupported), plus the record's problems. Input:
 * `{ models, evidence, runs, agents, caseAgents }`. Never throws. */
export function modelEvidenceReport(input: unknown): ModelEvidenceReport {
  try {
    if (!isPlain(input)) return { ok: false, problems: ['the report input is not an object'], slots: [], unslotted: [] };
    const plainField = (key: string): Record<string, unknown> => { const v = ownField(input, key); return isPlain(v) ? v : {}; };
    const strings = (key: string): string[] => listOf(ownField(input, key)).filter((s): s is string => typeof s === 'string');
    const models = plainField('models');
    const runs = plainField('runs');
    const agents = [...new Set(strings('agents'))].sort(byCodeUnit);
    const caseAgents = strings('caseAgents');
    const drives = (slot: ModelSlot): string[] => { const d = MODEL_SLOTS[slot]; return d === 'reviewers' ? agents.filter((a) => a.startsWith('factory-reviewer-')) : [...d]; };
    const problems: string[] = [];
    const raw = ownField(input, 'evidence');
    if (raw !== undefined && !isPlain(raw)) problems.push('modelEvidence must be an object');
    const evidence = isPlain(raw) ? raw : {};
    const entriesOf: Record<string, { agent: string; baseline: string; candidate: string }[]> = {};
    for (const slot of Object.keys(evidence).sort(byCodeUnit)) {
      const at = `modelEvidence.${oneLine(slot)}`;
      if (!isModelSlot(slot)) { problems.push(`${at} is not a model slot`); continue; }
      const entries = evidence[slot];
      if (!isPlain(entries)) { problems.push(`${at} must be an object`); continue; }
      for (const agent of Object.keys(entries).sort(byCodeUnit)) {
        const where = `${at}.${oneLine(agent)}`;
        const e = entries[agent];
        const bad = TRIAL_SIDES.find((side) => { const v = ownField(e, side); return !(typeof v === 'string' && EVAL_ID.test(v)); });
        const [baseline, candidate] = [ownField(e, 'baseline'), ownField(e, 'candidate')];
        const problem = !drives(slot).includes(agent) ? `${where}: ${oneLine(slot)} does not drive this agent`
          : !hasKeys(e, TRIAL_SIDES) ? `${where} must hold exactly baseline and candidate`
            : bad ? `${where}.${bad} must be a run name`
              : baseline === candidate ? `${where}: baseline and candidate must be different runs` : null;
        if (problem) problems.push(problem);
        // With no problem both sides are run names; the typeof tests only tell the type checker so.
        else if (typeof baseline === 'string' && typeof candidate === 'string') own(entriesOf, slot, () => []).push({ agent, baseline, candidate });
      }
    }
    const run = (name: string): unknown => (Object.hasOwn(runs, name) ? runs[name] : null);
    const slots = Object.keys(MODEL_SLOTS).filter(isModelSlot).map((slot): ModelSlotReport => {
      const model = slotModel(models, slot);
      const driven = drives(slot);
      const measured = driven.filter((a) => caseAgents.includes(a));
      const trials = (lookup(entriesOf, slot) ?? []).map(({ agent, baseline, candidate }): ModelTrial => {
        const result = evalKeepsQuality(run(baseline), run(candidate), agent);
        return { agent, baseline, candidate, result, ...trialSupport(result, model) };
      });
      const supported = new Set(trials.filter((t) => t.supports).map((t) => t.agent));
      const unbacked = driven.some((a) => !supported.has(a));
      // A supporting trial is never not-comparable, so its candidate side is there.
      const onCandidate = trials.some((t) => t.supports && t.result.candidate?.model === model);
      const status = trials.some((t) => !t.supports) || (onCandidate && unbacked) ? 'unsupported'
        : driven.length && !unbacked ? 'backed'
          : supported.size ? 'partly-backed'
            : measured.length ? 'untried' : 'no-eval';
      return { slot, model, agents: driven, measured, status, trials };
    });
    const onSlot = new Set(slots.flatMap((s) => s.agents));
    const unslotted = agents.filter((a) => !onSlot.has(a) && !a.startsWith('factory-reviewer-'));
    return { ok: !problems.length && !slots.some((s) => s.status === 'unsupported'), problems, slots, unslotted };
  } catch {
    return { ok: false, problems: ['the model evidence could not be read'], slots: [], unslotted: [] };
  }
}

/** A trial of a report as trialText reads it: an object with a result object that, unless not comparable, holds both
 * sides' numbers and a list of cases. */
type ReportTrial = Record<string, unknown> & { result: Record<string, unknown> };
const isReportTrial = (t: unknown): t is ReportTrial => isPlain(t) && isPlain(t.result)
  && (t.result.outcome === 'not-comparable' || (isPlain(dig(t.result, 'baseline', 'numbers')) && isPlain(dig(t.result, 'candidate', 'numbers')) && Array.isArray(t.result.cases)));

/** One model trial of the report as the text of an Evidence cell. */
function trialText(t: ReportTrial): string {
  const r = t.result;
  const [agent, baseline, candidate, why] = [t.agent, t.baseline, t.candidate, t.why].map(String);
  if (r.outcome === 'not-comparable') return `${agent}: ${baseline} to ${candidate}, ${why}`;
  const num = (side: string, key: string): string => String(dig(r, side, 'numbers', key));
  const [b, c] = [(key: string): string => num('baseline', key), (key: string): string => num('candidate', key)];
  return `${agent}: ${baseline} (${String(dig(r, 'baseline', 'model'))}) to ${candidate} (${String(dig(r, 'candidate', 'model'))}), ${r.outcome === 'keeps' ? 'keeps' : 'loses'} quality: `
    + `caught ${b('caught')} to ${c('caught')} of ${b('expected')}, false alarms ${b('falseAlarms')} to ${c('falseAlarms')}, verdicts right ${b('verdictsRight')} to ${c('verdictsRight')} of ${b('verdicts')}, `
    + `unreadable ${b('unreadable')} to ${c('unreadable')}; ${listOf(r.cases).length} cases (${String(r.planted)} planted, ${String(r.clean)} clean), ${String(r.attemptsPerCase)} attempts each; ${why}`;
}

/** modelEvidenceReport's result as the Markdown `node evals/eval.mts models` prints; '' for anything else. Never throws. */
export function renderModelEvidence(report: unknown): string {
  try {
    if (!isPlain(report)) return '';
    const { slots, problems, unslotted } = report;
    if (!Array.isArray(slots) || !Array.isArray(problems) || !Array.isArray(unslotted)) return '';
    const evidence = (s: Record<string, unknown>): string => {
      const trials = listOf(s.trials);
      // A trial trialText cannot read makes the whole report unreadable: the catch below returns ''.
      if (!trials.every(isReportTrial)) throw new Error('unreadable trial');
      const agents = listOf(s.agents);
      const measured = listOf(s.measured);
      if (!trials.length) return measured.length ? `no trial; eval cases for ${measured.join(', ')}` : 'no eval';
      const supported = new Set(trials.filter((t) => t.supports === true).map((t) => t.agent));
      const missing = agents.filter((a) => !supported.has(a)).length;
      return [...trials.map(trialText), ...(supported.size && missing ? [`no supporting trial for ${missing} of ${agents.length} agents`] : [])].join(' / ');
    };
    const rows = slots.filter(isPlain).map((s) => evalRow([s.slot, typeof s.model === 'string' ? s.model : '-', s.status, evidence(s)]));
    const problemLines = problems.length ? ['Problems in modelEvidence:', ...problems.map((p: unknown) => `- ${oneLine(String(p))}`), ''] : [];
    const unslottedText = unslotted.length ? unslotted.map((a: unknown) => oneLine(String(a))).join(', ') : 'none';
    return `${['## Model evidence', '', '| Stage | Model | Status | Evidence |', '|---|---|---|---|', ...rows, '', ...problemLines, `Agents on no slot: ${unslottedText}.`].join('\n')}\n`;
  } catch {
    return '';
  }
}

const evalCell = (s: unknown): string => String(s).replace(/\|/g, '\\|').replace(LINE_BREAKERS, ' ');
const evalRow = (cells: readonly unknown[]): string => `| ${cells.map(evalCell).join(' | ')} |`;
/** Caught, false alarms and verdicts right of one byAgent entry or totals record, as table cells; '-' for none. */
const evalCells = (s: unknown): string[] => (isPlain(s)
  ? [`${String(s.caught)} of ${String(s.expected)}`, `${String(s.falseAlarms)} on ${String(s.cleanAttempts)}`, `${String(s.verdictsRight)} of ${String(Object.hasOwn(s, 'attempts') ? s.attempts : s.verdicts)}`]
  : ['-', '-', '-']);

/** One readable run's section of evals/RESULTS.md. */
function evalRunLines(r: EvalRunFile): string[] {
  const s = summarizeEvalRun({ cases: r.cases, attempts: r.attempts });
  const by = s.byAttempt.length ? s.byAttempt.map((x) => x.caught).join(', ') : 'none';
  const headline = `Caught ${s.caught} of ${s.expected} (by attempt: ${by}); false alarms ${s.falseAlarms} on ${s.cleanAttempts} clean attempt${s.cleanAttempts === 1 ? '' : 's'}; verdicts right ${s.verdictsRight} of ${s.verdicts}; ${s.unreadable} unreadable, ${s.unprepared} unprepared, ${s.notRun} not run.`;
  const model = typeof r.model === 'string' ? r.model : 'as configured';
  const runner = `${String(r.head).slice(0, 12)}${r.dirty === true ? ' with uncommitted changes' : ''}`;
  const caseRow = (id: string, e: EvalCaseNumbers): string => {
    const c = caseIn(r.cases, id);
    const caught = c.kind === 'clean' ? '-' : Object.entries(e.caught).map(([k, n]) => `${k} ${n}/${e.attempts}`).join(', ');
    return evalRow([id, c.stage, c.kind, caught, e.falseAlarms, `${e.verdictsRight} of ${e.attempts}`]);
  };
  return [`## ${evalCell(r.run)}`, '', headline, '', evalCell(`Model: ${model}. Attempts per case: ${String(r.attemptsPerCase)}. Runner: ${runner}. Finished: ${String(r.finishedAt)}.`), '',
    '| Agent | Caught | False alarms | Verdicts right | Unreadable |', '|---|---|---|---|---|',
    ...Object.entries(s.byAgent).map(([agent, n]) => evalRow([agent, ...evalCells(n), n.unreadable])), '',
    '| Case | Stage | Kind | Caught by key | False alarms | Verdicts right |', '|---|---|---|---|---|---|',
    ...Object.entries(s.byCase).map(([id, e]) => caseRow(id, e)), ''];
}

/** The whole text of evals/RESULTS.md for these run files (null for one that is not valid JSON), newest first. Never throws. */
export function renderEvalResults(runs: unknown): string {
  const head = ['# Agent eval results', '', 'Generated by `node evals/eval.mts` from `evals/runs/*.json`; do not edit it by hand. How to run an eval: `docs/production.md`, "The agent eval set".', ''];
  try {
    const list = listOf(runs);
    const readable = list.filter(isEvalRun).sort((a, b) => byCodeUnit(String(b.startedAt), String(a.startedAt)) || byCodeUnit(a.run, b.run));
    const skipped = list.length - readable.length;
    const lines = [...head, ...(readable.length ? readable.flatMap(evalRunLines) : ['No runs yet.', '']), ...(skipped ? [`Skipped ${skipped} unreadable run file(s).`] : [])];
    return `${lines.join('\n').trimEnd()}\n`;
  } catch {
    return `${[...head, 'No runs yet.'].join('\n')}\n`;
  }
}

/** compareEvalRuns' result as Markdown for a pull request description; '' for anything else. Never throws. */
/** The tokens an eval run's recorded attempts spent: `{ total, attempts }`, over the attempts whose tokens.total is a whole number. */
function evalTokens(run: EvalRunFile): EvalTokens {
  let total = 0;
  let attempts = 0;
  for (const a of run.attempts) {
    const t = dig(a, 'tokens', 'total');
    if (isCount(t)) { total += t; attempts++; }
  }
  return { total, attempts };
}

export function renderEvalComparison(comparison: unknown): string {
  try {
    if (!isPlain(comparison)) return '';
    const { reasons, rows, totals } = comparison;
    if (!Array.isArray(reasons) || !Array.isArray(rows) || !isPlain(totals)) return '';
    const { before, after } = totals;
    const name = (t: unknown): string => (isPlain(t) && typeof t.run === 'string' ? t.run : '-');
    const pair = (b: unknown, a: unknown): unknown[] => { const [x, y] = [evalCells(b), evalCells(a)]; return [x[0], y[0], x[1], y[1], x[2], y[2]]; };
    const verdict = comparison.comparable === true ? 'Comparable: the same cases with the same contents, and at least 2 attempts per case in each run.'
      : `Not comparable: ${reasons.join('; ')}.`;
    return [`## Agent eval: ${evalCell(name(before))} to ${evalCell(name(after))}`, '', evalCell(verdict), '',
      '| Agent | Caught before | Caught after | False alarms before | False alarms after | Verdicts right before | Verdicts right after |',
      '|---|---|---|---|---|---|---|', evalRow(['(all)', ...pair(before, after)]),
      ...rows.filter(isPlain).map((r) => evalRow([r.agent, ...pair(r.before, r.after)])), '', ...evalCostLines(comparison)].join('\n');
  } catch {
    return '';
  }
}


/**
 * The lines renderEvalComparison adds after its table (#489): what each run's briefs carried, when either run left
 * lessons out, and the tokens each run's recorded attempts spent, when either recorded any. [] otherwise. Never throws.
 */
function evalCostLines(comparison: Record<string, unknown>): string[] {
  try {
    const lines: string[] = [];
    const l = isPlain(comparison.lessons) ? comparison.lessons : null;
    if (l && (l.before === 'off' || l.after === 'off')) lines.push(`Lessons in the briefs: ${l.before === 'off' ? 'off' : 'on'} before, ${l.after === 'off' ? 'off' : 'on'} after.`);
    const t = isPlain(comparison.tokens) ? comparison.tokens : null;
    const side = (s: unknown): EvalTokens => (isPlain(s) && isSafeInt(s.total) && isSafeInt(s.attempts) ? { total: s.total, attempts: s.attempts } : { total: 0, attempts: 0 });
    if (t && (side(t.before).attempts || side(t.after).attempts)) {
      const each = (s: EvalTokens): string => (s.attempts ? `${s.total} over ${s.attempts} attempt${s.attempts === 1 ? '' : 's'} (${Math.round(s.total / s.attempts)} each)` : 'none recorded');
      lines.push(`Tokens: ${each(side(t.before))} before; ${each(side(t.after))} after.`);
    }
    return lines.length ? [...lines, ''] : [];
  } catch {
    return [];
  }
}
