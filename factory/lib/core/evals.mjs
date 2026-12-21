// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
import { LINE_BREAKERS } from './base.mts';
import { DEFAULT_CONFIG } from './config.mts';
import { oneLine } from './presets.mjs';
import { isPlain } from './paths.mts';
import {
  attempt,
} from './gate.mjs';
import { scanSecrets } from './secrets.mts';
import {
  ownField,
} from './spend.mjs';
import {
  citationPath,
  textCitations,
} from './spec-checks.mjs';
import {
  personalData,
} from './context.mjs';
import {
  GRILL_TITLE,
  checkReview,
  grillFormatProblems,
  headingVerdict,
  parseGrill,
  reviewFindingDetails,
} from './grill.mjs';
import { at, byCodeUnit, own, readable } from './values.mts';
import { fenced } from './markdown.mts';

// ---------------------------------------------------------------- the agent eval set (#158)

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
const EVAL_VERDICTS = { grill: { planted: 'revise-or-ask', clean: 'clear' }, review: { planted: 'fail', clean: 'pass' } };
// Words every finding of the output templates holds: the eight GRILL_LABEL words and the REVIEW_CONTRACT.md finding words.
const EVAL_TEMPLATE_WORDS = ['gap', 'answer', 'recommended', 'evidence', 'needs a human', 'repeats', 'why it matters', 'options', 'where', 'fix', 'blocker', 'major', 'minor'];
const EVAL_WORD = /[\p{L}\p{N}]/u;
const EVAL_TERM_EDGE = /[\p{L}\p{N}_]/u;

/** A text's normal form for matching: NFKC, lower case, backticks and `*` deleted, outer `_` made spaces, white space collapsed. */
function evalText(s) {
  const cps = [...String(s).normalize('NFKC').toLowerCase().replace(/[`*]/g, '')];
  const word = (c) => c !== undefined && EVAL_WORD.test(c);
  return cps.map((c, i) => (c === '_' && !(word(cps[i - 1]) && word(cps[i + 1])) ? ' ' : c)).join('').replace(/\s+/g, ' ').trim();
}

/** The code point that ends just before `i`, or ''. */
const pointBefore = (s, i) => (i === 0 ? '' : String.fromCodePoint(s.codePointAt(i >= 2 && /[\udc00-\udfff]/.test(s[i - 1]) ? i - 2 : i - 1)));

/** Does the normalised `term` occur in the normalised `text` with neither a letter, a digit nor `_` on either side? */
function termAt(text, term) {
  if (!term) return false;
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
    const after = i + term.length < text.length ? String.fromCodePoint(text.codePointAt(i + term.length)) : '';
    if (!EVAL_TERM_EDGE.test(pointBefore(text, i)) && !EVAL_TERM_EDGE.test(after)) return true;
  }
  return false;
}

/** Does a citation meet a `where` entry: the same path, and overlapping lines when the entry has lines? */
function citationMeets(c, w) {
  if (c.path !== w.path) return false;
  if (w.from === undefined && w.to === undefined) return true;
  return c.from !== undefined && c.from <= c.to && c.from <= w.to && c.to >= w.from;
}

/** The test that one expected finding is caught by a finding `{ section, text, citations }`, or null when it is malformed. */
function evalMatcher(e, stage) {
  const { terms, where, section } = e;
  const group = (g) => Array.isArray(g) && g.length > 0 && g.every((t) => typeof t === 'string');
  if (!Array.isArray(terms) || !terms.length || !terms.every(group)) return null;
  if (where !== undefined && !(Array.isArray(where) && where.every(isPlain))) return null;
  const groups = terms.map((g) => g.map(evalText));
  return (f) => (stage !== 'grill' || section === undefined || section === 'any' || section === f.section)
    && groups.every((g) => g.some((t) => termAt(f.text, t)))
    && (where === undefined || where.some((w) => f.citations.some((c) => citationMeets(c, w))));
}

/** One output's findings as scoreEvalAttempt matches them, with its verdict word and format problem count. */
function evalOutput(stage, text) {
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
export function scoreEvalAttempt(evalCase, output) {
  const zero = { findings: 0, unmatched: 0, falseAlarms: 0, formatProblems: 0 };
  const invalid = { status: 'invalid-case', verdict: { expected: null, got: null, right: false }, caught: [], missed: [], ...zero };
  try {
    if (!isPlain(evalCase) || !Array.isArray(evalCase.expected)) return invalid;
    const { stage, kind, expected } = evalCase;
    if (typeof stage !== 'string' || !Object.hasOwn(EVAL_VERDICTS, stage) || typeof kind !== 'string' || !Object.hasOwn(EVAL_VERDICTS[stage], kind)) return invalid;
    const wanted = EVAL_VERDICTS[stage][kind];
    const entries = expected.filter((e) => isPlain(e) && typeof e.key === 'string');
    const unreadable = { status: 'unreadable', verdict: { expected: wanted, got: null, right: false }, caught: [], missed: entries.map((e) => e.key), ...zero };
    if (typeof output !== 'string') return unreadable;
    const { got, findings, problems } = evalOutput(stage, output);
    if (!got) return unreadable;
    const used = findings.map(() => false);
    const caught = [];
    const missed = [];
    for (const e of entries) {
      const caughtBy = evalMatcher(e, stage);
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
const LEVELS = ['low', 'medium', 'high'];
const isText = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max;
const hasKeys = (o, keys) => isPlain(o) && JSON.stringify(Object.keys(o).sort(byCodeUnit)) === JSON.stringify([...keys].sort(byCodeUnit));
const isIsoAt = (v) => typeof v === 'string' && !Number.isNaN(new Date(v).getTime()) && new Date(v).toISOString() === v;

/** What is wrong with case.json's fields, each as `<field> <what is wrong>`, in EVAL_FIELDS order, then unknown keys. */
function evalFieldProblems(c, id) {
  const grill = c.stage === 'grill';
  const review = c.stage === 'review';
  const absent = (key) => !Object.hasOwn(c, key);
  const sha = /^[0-9a-f]{40}$/;
  const { from, job } = c;
  const checks = [
    ['id', typeof c.id === 'string' && EVAL_ID.test(c.id) && c.id === id, `id must match EVAL_ID and equal the folder name ${id}`],
    ['stage', grill || review, 'stage must be grill or review'],
    ['agent', grill ? c.agent === 'factory-grill' : !review || c.agent === `factory-reviewer-${c.reviewer}`, 'agent must be factory-grill for a grill case and factory-reviewer-<reviewer> for a review case'],
    ['reviewer', review ? typeof c.reviewer === 'string' && /^[a-z]{2,20}$/.test(c.reviewer) : absent('reviewer'), 'reviewer must be 2 to 20 lower-case letters on a review case and absent on a grill case'],
    ['kind', c.kind === 'planted' || c.kind === 'clean', 'kind must be planted or clean'],
    ['from', hasKeys(from, ['issue', 'round', 'at', 'note']) && [from.issue, from.round].every((n) => Number.isSafeInteger(n) && n >= 1) && isIsoAt(from.at) && isText(from.note, 1, 300), EVAL_FROM_PROBLEM],
    ['base', typeof c.base === 'string' && sha.test(c.base), 'base must be a commit id of 40 lower-case hex digits'],
    ['tree', review ? typeof c.tree === 'string' && sha.test(c.tree) : absent('tree'), 'tree must be a tree id of 40 lower-case hex digits on a review case and absent on a grill case'],
    ['job', hasKeys(job, ['title', 'type', 'risk', 'pain', 'surfaces']) && isText(job.title, 1, 200) && typeof job.type === 'string' && Object.hasOwn(DEFAULT_CONFIG.playbooks, job.type)
      && LEVELS.includes(job.risk) && LEVELS.includes(job.pain) && Array.isArray(job.surfaces) && job.surfaces.length <= 10 && job.surfaces.every((s) => typeof s === 'string' && /^[a-z][a-z-]{0,30}$/.test(s)),
    'job must hold title (1 to 200 characters), type (a playbook), risk and pain (low, medium or high) and up to 10 surfaces'],
    ['expected', Array.isArray(c.expected), 'expected must be an array'],
  ];
  const unknown = Object.keys(c).filter((k) => !EVAL_FIELDS.includes(k)).sort(byCodeUnit).map((k) => `${k} is not a field of format 1`);
  return [...checks.filter(([, ok]) => !ok).map(([, , message]) => message), ...unknown];
}

/** What is wrong with one expected finding, each as the text after `expected[<i>] `. */
function expectedProblems(e, grill) {
  if (!isPlain(e)) return ['must be an object'];
  const wrong = [];
  if (Object.keys(e).some((k) => !['key', 'summary', 'terms', 'where', 'section'].includes(k))) wrong.push('may hold only key, summary, terms, where and section');
  if (typeof e.key !== 'string' || !EVAL_ID.test(e.key)) wrong.push('key must match EVAL_ID');
  if (!isText(e.summary, 10, 200)) wrong.push('summary must be 10 to 200 characters');
  const term = (t) => typeof t === 'string' && isText(evalText(t), 2, 60);
  const terms = Array.isArray(e.terms) && e.terms.length >= 1 && e.terms.length <= 6 && e.terms.every((g) => Array.isArray(g) && g.length >= 1 && g.length <= 8 && g.every(term));
  if (!terms) wrong.push('terms must be 1 to 6 groups, each of 1 to 8 terms of 2 to 60 characters');
  const line = (n) => Number.isSafeInteger(n) && n >= 1 && n <= 999999999;
  const entry = (w) => isPlain(w) && Object.keys(w).every((k) => ['path', 'from', 'to'].includes(k)) && typeof w.path === 'string' && citationPath(w.path)?.path === w.path
    && ((w.from === undefined && w.to === undefined) || (line(w.from) && line(w.to) && w.from <= w.to));
  if (e.where !== undefined && !(Array.isArray(e.where) && e.where.length >= 1 && e.where.length <= 5 && e.where.every(entry))) wrong.push('where must be 1 to 5 entries, each a repository path with a folder and an extension, and optionally from and to lines');
  if (e.section !== undefined && !(grill && ['gap', 'question', 'any'].includes(e.section))) wrong.push('section must be gap, question or any, and only on a grill case');
  for (const g of Array.isArray(e.terms) ? e.terms : []) {
    for (const t of Array.isArray(g) ? g : []) {
      if (typeof t === 'string' && EVAL_TEMPLATE_WORDS.includes(evalText(t))) wrong.push(`term ${t} is a word of the output template, so every finding holds it`);
    }
  }
  return wrong;
}

/** What is wrong with one eval case folder, `{ id, files }`: its name, and each path under it mapped to its UTF-8 text or
 * null. `[{ rule, message }]` in a fixed order: file contents, case-json (which stops the rest), field, unknown-file,
 * missing-file, kind-expected, expected, duplicate-key, weak-matcher, reference-stale. Never throws. */
export function evalCaseProblems(input) {
  const problems = [];
  const add = (rule, message) => problems.push({ rule, message });
  try {
    const id = isPlain(input) ? input.id : undefined;
    const files = isPlain(input) && isPlain(input.files) ? input.files : {};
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
    let c;
    try { c = typeof raw === 'string' ? JSON.parse(raw) : undefined; } catch { c = broken; }
    const stop = typeof raw !== 'string' ? 'case.json is missing.' : c === broken ? 'case.json is not valid JSON.'
      : !isPlain(c) ? 'case.json is not a JSON object.' : c.format !== 1 ? `case.json has format ${JSON.stringify(c.format)}; this reader reads format 1.` : null;
    if (stop) { add('case-json', stop); return problems; }
    for (const message of evalFieldProblems(c, id)) add('field', `case.json: ${message}.`);
    const stage = c.stage === 'grill' || c.stage === 'review' ? c.stage : null;
    if (stage) {
      const { required, optional } = EVAL_INPUTS[stage];
      const patch = stage === 'review' ? ['change.patch'] : [];
      const allowed = ['case.json', 'reference.md', ...patch, ...[...required, ...optional].map((n) => `inputs/${n}`)];
      for (const p of paths) if (!allowed.includes(p)) add('unknown-file', `\`${p}\` is not a file a ${stage} case may hold.`);
      for (const p of ['reference.md', ...patch, ...required.map((n) => `inputs/${n}`)].sort(byCodeUnit)) if (!Object.hasOwn(files, p)) add('missing-file', `\`${p}\` is missing.`);
    }
    if (Array.isArray(c.expected)) {
      const n = c.expected.length;
      if ((c.kind === 'planted' && (n < 1 || n > 10)) || (c.kind === 'clean' && n > 0)) add('kind-expected', `case.json: a ${c.kind} case needs ${c.kind === 'planted' ? '1 to 10' : 'no'} expected findings; it has ${n}.`);
      const sound = c.expected.map((e, i) => {
        const wrong = expectedProblems(e, stage === 'grill');
        for (const w of wrong) add('expected', `case.json: expected[${i}] ${w}.`);
        return !wrong.length;
      });
      const keys = new Set();
      c.expected.forEach((e, i) => {
        if (!isPlain(e) || typeof e.key !== 'string') return;
        if (keys.has(e.key)) add('duplicate-key', `case.json: expected[${i}] key ${e.key} is used more than once.`);
        keys.add(e.key);
      });
      c.expected.forEach((e, i) => {
        if (sound[i] && e.terms.length < 2 && e.where === undefined) add('weak-matcher', `case.json: expected[${i}] (${e.key}) needs at least 2 term groups, or 1 group and a where.`);
      });
    }
    if (problems.length) return problems;
    const s = scoreEvalAttempt(c, files['reference.md']);
    const details = s.status !== 'scored' ? ['unreadable'] : [
      ...(s.verdict.right ? [] : [`verdict ${s.verdict.got} (expected ${s.verdict.expected})`]),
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
const addCounts = (into, counts) => { for (const key of Object.keys(counts)) into[key] += counts[key]; };

/** An eval run file as compareEvalRuns, renderEvalResults and evalKeepsQuality read it: format 1, a run name, cases and attempts. */
const isEvalRun = (r) => isPlain(r) && r.format === 1 && typeof r.run === 'string' && isPlain(r.cases) && Array.isArray(r.attempts);

/** An eval run's numbers from `{ cases, attempts }`: totals, `byAttempt`, `byCase` and `byAgent`. An attempt counts when
 * `scored` or `unreadable`; one for an unknown case, or a repeat of a case and `k`, is skipped. Never throws. */
export function summarizeEvalRun(input) {
  const totals = () => ({ caught: 0, expected: 0, falseAlarms: 0, cleanAttempts: 0, verdictsRight: 0, verdicts: 0, scored: 0, unreadable: 0, unprepared: 0, notRun: 0 });
  try {
    const cases = isPlain(input) && isPlain(input.cases) ? input.cases : {};
    const attempts = isPlain(input) && Array.isArray(input.attempts) ? input.attempts : [];
    const out = totals();
    const byK = new Map();
    const byCase = {};
    const byAgent = {};
    const ids = Object.keys(cases).filter((id) => isPlain(cases[id])).sort(byCodeUnit);
    const keysOf = (id) => (Array.isArray(cases[id].expected) ? cases[id].expected.filter((k) => typeof k === 'string') : []);
    for (const agent of [...new Set(ids.map((id) => String(cases[id].agent)))].sort(byCodeUnit)) {
      own(byAgent, agent, () => ({ attempts: 0, caught: 0, expected: 0, falseAlarms: 0, cleanAttempts: 0, verdictsRight: 0, unreadable: 0 }));
    }
    for (const id of ids) {
      const caught = {};
      for (const key of keysOf(id)) own(caught, key, () => 0);
      own(byCase, id, () => ({ attempts: 0, caught, falseAlarms: 0, verdictsRight: 0, unreadable: 0 }));
    }
    const seen = new Set();
    for (const a of attempts) {
      if (!isPlain(a) || typeof a.case !== 'string' || !Object.hasOwn(byCase, a.case)) continue;
      const once = JSON.stringify([a.case, a.k ?? null]);
      if (seen.has(once)) continue;
      seen.add(once);
      if (a.status === 'unprepared' || a.status === 'not-run') out[a.status === 'unprepared' ? 'unprepared' : 'notRun']++;
      if (a.status !== 'scored' && a.status !== 'unreadable') continue;
      const c = cases[a.case];
      const keys = keysOf(a.case);
      const hits = keys.filter((k) => Array.isArray(a.caught) && a.caught.includes(k));
      const right = isPlain(a.verdict) && a.verdict.right === true ? 1 : 0;
      const alarms = Number.isSafeInteger(a.falseAlarms) && a.falseAlarms > 0 ? a.falseAlarms : 0;
      const clean = c.kind === 'clean' ? 1 : 0;
      const unread = a.status === 'unreadable' ? 1 : 0;
      const found = { caught: hits.length, expected: keys.length, falseAlarms: alarms };
      if (!byK.has(a.k)) byK.set(a.k, { k: a.k, caught: 0, expected: 0, falseAlarms: 0 });
      addCounts(byK.get(a.k), found);
      addCounts(out, { ...found, cleanAttempts: clean, verdictsRight: right, verdicts: 1, scored: 1 - unread, unreadable: unread });
      addCounts(byCase[a.case], { attempts: 1, falseAlarms: alarms, verdictsRight: right, unreadable: unread });
      for (const k of hits) byCase[a.case].caught[k]++;
      addCounts(byAgent[String(c.agent)], { ...found, attempts: 1, cleanAttempts: clean, verdictsRight: right, unreadable: unread });
    }
    return { ...out, byAttempt: [...byK.values()].sort((x, y) => x.k - y.k), byCase, byAgent };
  } catch {
    return { ...totals(), byAttempt: [], byCase: {}, byAgent: {} };
  }
}

/** Two eval run files side by side, numbers recomputed with summarizeEvalRun. Each side of `totals` also carries its
 * `run` name, for the heading renderEvalComparison writes. Never throws. */
export function compareEvalRuns(before, after) {
  const unreadable = (side) => ({ comparable: false, reasons: [`the ${side} run is not readable`], rows: [], totals: { before: null, after: null } });
  try {
    if (!isEvalRun(before)) return unreadable('before');
    if (!isEvalRun(after)) return unreadable('after');
    const reasons = [];
    const hashOf = (r, id) => (isPlain(r.cases[id]) ? r.cases[id].hash : undefined);
    for (const id of [...new Set([...Object.keys(before.cases), ...Object.keys(after.cases)])].sort(byCodeUnit)) {
      const inBoth = [before, after].map((r) => Object.hasOwn(r.cases, id));
      if (!inBoth[0] || !inBoth[1]) reasons.push(`case ${id} is in ${(inBoth[0] ? before : after).run} only`);
      else if (hashOf(before, id) !== hashOf(after, id)) reasons.push(`case ${id} changed between the runs`);
    }
    for (const r of [before, after]) if (r.attemptsPerCase === 1) reasons.push(`${r.run} has 1 attempt per case, so its spread is unknown`);
    const [b, a] = [before, after].map((r) => summarizeEvalRun({ cases: r.cases, attempts: r.attempts }));
    const side = (s, agent) => (Object.hasOwn(s.byAgent, agent) ? s.byAgent[agent] : null);
    const rows = [...new Set([...Object.keys(b.byAgent), ...Object.keys(a.byAgent)])].sort(byCodeUnit).map((agent) => ({ agent, before: side(b, agent), after: side(a, agent) }));
    const total = (s, run) => { const { byAttempt, byCase, byAgent, ...t } = s; return { run, ...t }; };
    // What the briefs carried and what the attempts spent (#489), so a lessons-on run can be set against a lessons-off one.
    const lessons = { before: before.lessons === 'off' ? 'off' : 'on', after: after.lessons === 'off' ? 'off' : 'on' };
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
const isValidCount = (n) => Number.isSafeInteger(n) && n >= 1 && n <= EVAL_MAX_ATTEMPTS;
const isTrialCount = (n) => Number.isSafeInteger(n) && n >= EVAL_MIN_ATTEMPTS && n <= EVAL_MAX_ATTEMPTS;
const TRIAL_SIDES = ['baseline', 'candidate'];

/** The ids of a run's cases whose entry is a plain object with this agent, in code-unit order. */
const casesOfAgent = (r, agent) => Object.keys(r.cases).filter((id) => isPlain(r.cases[id]) && r.cases[id].agent === agent).sort(byCodeUnit);

/** One readable run's numbers for one agent: summarizeEvalRun over its cases and the attempts within its attemptsPerCase. */
function trialNumbers(r, agent) {
  const ids = casesOfAgent(r, agent);
  const cases = {};
  for (const id of ids) own(cases, id, () => r.cases[id]);
  const n = r.attemptsPerCase;
  const attempts = isValidCount(n) ? r.attempts.filter((a) => isPlain(a) && Number.isInteger(a.k) && a.k >= 1 && a.k <= n) : r.attempts;
  const s = summarizeEvalRun({ cases, attempts });
  const caughtByKey = {};
  for (const id of ids) {
    if (cases[id].kind !== 'planted' || !Object.hasOwn(s.byCase, id)) continue;
    const caught = s.byCase[id].caught;
    for (const key of Object.keys(caught)) own(caughtByKey, `${id}/${key}`, () => caught[key]);
  }
  const { caught, expected, falseAlarms, cleanAttempts, verdictsRight, verdicts, unreadable } = s;
  return { caught, expected, falseAlarms, cleanAttempts, verdictsRight, verdicts, unreadable, caughtByKey };
}

/** A run's counted attempts: the first record of each common case and k (k within a valid attemptsPerCase), when it is
 * scored or unreadable, ordered by case, then k. */
function countedAttempts(r, common) {
  const cap = isValidCount(r.attemptsPerCase) ? r.attemptsPerCase : Infinity;
  const seen = new Set();
  const out = [];
  for (const a of r.attempts) {
    if (!isPlain(a) || !common.includes(a.case) || !(Number.isSafeInteger(a.k) && a.k >= 1 && a.k <= cap)) continue;
    const once = JSON.stringify([a.case, a.k]);
    if (seen.has(once)) continue;
    seen.add(once);
    if (a.status === 'scored' || a.status === 'unreadable') out.push(a);
  }
  return out.sort((x, y) => byCodeUnit(x.case, y.case) || x.k - y.k);
}

/** Why two readable runs cannot make a model trial of `agent`: AC6 rules 2 to 7 of #159, in order. */
function trialProblems(runs, agent, common) {
  const reasons = [];
  const [b, c] = runs;
  const started = runs.map((r) => typeof r.model === 'string' && r.model !== '');
  runs.forEach((r, i) => { if (!started[i]) reasons.push(`the ${TRIAL_SIDES[i]} run was not started with --model`); });
  if (started[0] && started[1]) {
    const [bl, cl] = [b.model.toLowerCase(), c.model.toLowerCase()];
    if (bl.includes(cl) || cl.includes(bl)) reasons.push(`both runs are on model ${oneLine(b.model)}`);
  }
  const of = runs.map((r) => casesOfAgent(r, agent));
  for (const id of [...new Set([...of[0], ...of[1]])].sort(byCodeUnit)) {
    const inRun = of.map((ids) => ids.includes(id));
    if (!inRun[0] || !inRun[1]) reasons.push(`case ${oneLine(id)} is in the ${TRIAL_SIDES[inRun[0] ? 0 : 1]} only`);
    else if (!common.includes(id)) reasons.push(`case ${oneLine(id)} differs between the runs`);
  }
  if (!common.some((id) => b.cases[id].kind === 'planted')) reasons.push('the agent has no planted case in both runs');
  if (!common.some((id) => b.cases[id].kind === 'clean')) reasons.push('the agent has no clean case in both runs');
  runs.forEach((r, i) => {
    const n = r.attemptsPerCase;
    if (!(Number.isSafeInteger(n) && n >= EVAL_MIN_ATTEMPTS)) reasons.push(`the ${TRIAL_SIDES[i]} run does not have ${EVAL_MIN_ATTEMPTS} or more attempts per case`);
    else if (n > EVAL_MAX_ATTEMPTS) reasons.push(`the ${TRIAL_SIDES[i]} run has more than ${EVAL_MAX_ATTEMPTS} attempts per case`);
  });
  if (isTrialCount(b.attemptsPerCase) && isTrialCount(c.attemptsPerCase) && b.attemptsPerCase !== c.attemptsPerCase) reasons.push('the runs have different numbers of attempts per case');
  const counted = runs.map((r) => countedAttempts(r, common));
  runs.forEach((r, i) => {
    if (!isValidCount(r.attemptsPerCase)) return;
    const have = new Set(counted[i].map((a) => JSON.stringify([a.case, a.k])));
    for (const id of common) {
      for (let k = 1; k <= r.attemptsPerCase; k++) if (!have.has(JSON.stringify([id, k]))) reasons.push(`attempt ${oneLine(id)}.${k} in the ${TRIAL_SIDES[i]} is not scored or unreadable`);
    }
  });
  const all = [...counted[0], ...counted[1]];
  const differs = (list, field) => list.some((a) => !isPlain(a.identity) || typeof a.identity[field] !== 'string') || new Set(list.map((a) => a.identity[field])).size > 1;
  if (differs(all, 'agentHash')) reasons.push('the agent file differs between the runs or is not recorded');
  if (differs(all, 'overlayHash')) reasons.push('the overlay differs between the runs or is not recorded');
  if (differs(all, 'cli')) reasons.push('the command-line tool differs between the runs or is not recorded');
  for (const id of common) if (differs(all.filter((a) => a.case === id), 'briefHash')) reasons.push(`the brief of case ${oneLine(id)} differs between the runs or is not recorded`);
  runs.forEach((r, i) => {
    if (typeof r.model !== 'string') return;
    for (const a of counted[i]) {
      const m = isPlain(a.identity) ? a.identity.model : undefined;
      if (typeof m === 'string' && m !== 'unknown' && !m.toLowerCase().includes(r.model.toLowerCase())) reasons.push(`attempt ${oneLine(a.case)}.${a.k} in the ${TRIAL_SIDES[i]} ran on another model`);
    }
  });
  return reasons;
}

/** Does a candidate eval run keep the quality of a baseline run for one agent? A model trial (#159): `not-comparable`
 * unless the runs were started on two models over the same cases with 3 to 10 scored attempts each and the same agent
 * file, overlay, command-line tool and briefs; otherwise `keeps` when the candidate catches every expected key at least
 * as often, raises no more false alarms, gets no fewer verdicts right and has no more unreadable attempts. Never throws. */
export function evalKeepsQuality(baseline, candidate, agent) {
  const blank = { cases: [], planted: 0, clean: 0, attemptsPerCase: null, baseline: null, candidate: null };
  try {
    const runs = [baseline, candidate];
    const readable = runs.map(isEvalRun);
    const [bs, cs] = runs.map((r, i) => (readable[i] ? { run: r.run, model: typeof r.model === 'string' ? r.model : null, numbers: trialNumbers(r, agent) } : null));
    const sides = { baseline: bs, candidate: cs };
    if (!readable[0] || !readable[1]) {
      return { outcome: 'not-comparable', reasons: TRIAL_SIDES.filter((_, i) => !readable[i]).map((side) => `the ${side} run is not readable`), ...blank, ...sides };
    }
    const [b, c] = runs;
    const theirs = casesOfAgent(c, agent);
    const common = casesOfAgent(b, agent).filter((id) => theirs.includes(id) && typeof b.cases[id].hash === 'string'
      && b.cases[id].hash === c.cases[id].hash && b.cases[id].kind === c.cases[id].kind);
    const n = isValidCount(b.attemptsPerCase) && b.attemptsPerCase === c.attemptsPerCase ? b.attemptsPerCase : null;
    const shape = {
      cases: common, planted: common.filter((id) => b.cases[id].kind === 'planted').length, clean: common.filter((id) => b.cases[id].kind === 'clean').length,
      attemptsPerCase: n, ...sides,
    };
    const problems = trialProblems(runs, agent, common);
    if (problems.length) return { outcome: 'not-comparable', reasons: problems, ...shape };
    const [x, y] = [bs.numbers, cs.numbers];
    const reasons = [];
    for (const key of Object.keys(x.caughtByKey)) {
      const got = Object.hasOwn(y.caughtByKey, key) ? y.caughtByKey[key] : 0;
      if (got < x.caughtByKey[key]) reasons.push(`caught ${oneLine(key)} in ${got} of ${n} attempts, the baseline in ${x.caughtByKey[key]}`);
    }
    if (y.falseAlarms > x.falseAlarms) reasons.push(`raised ${y.falseAlarms} false alarm(s), the baseline ${x.falseAlarms}`);
    if (y.verdictsRight < x.verdictsRight) reasons.push(`got ${y.verdictsRight} verdict(s) right, the baseline ${x.verdictsRight}`);
    if (y.unreadable > x.unreadable) reasons.push(`had ${y.unreadable} unreadable attempt(s), the baseline ${x.unreadable}`);
    return { outcome: reasons.length ? 'loses' : 'keeps', reasons, ...shape };
  } catch {
    return { outcome: 'not-comparable', reasons: ['the runs could not be read'], ...blank };
  }
}

/** The run names a `modelEvidence` record points to, de-duplicated, in code-unit order. Never throws. */
export function modelEvidenceRuns(evidence) {
  try {
    if (!isPlain(evidence)) return [];
    const names = new Set();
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
function slotModel(models, slot) {
  const v = slot.startsWith('reviewer.') ? ownField(ownField(models, 'reviewer'), slot.slice('reviewer.'.length)) : ownField(models, slot);
  return typeof v === 'string' ? v : null;
}

/** A model trial's `supports` and `why`, from its result and the slot's model `M`. */
function trialSupport(result, M) {
  if (result.outcome === 'not-comparable') return { supports: false, why: `not comparable: ${result.reasons.join('; ')}` };
  const [bm, cm] = [result.baseline.model, result.candidate.model];
  const keeps = result.outcome === 'keeps';
  if (M === bm) return { supports: true, why: `on the baseline model; ${oneLine(cm)} ${keeps ? 'also kept' : 'lost'} quality` };
  if (M === cm) return { supports: keeps, why: `${oneLine(cm)} ${keeps ? 'kept' : 'lost'} quality against ${oneLine(bm)}` };
  return { supports: false, why: `the slot's model ${M === null ? '-' : oneLine(M)} is neither run's model` };
}

/** Every model slot with its model, the agents it drives, the model trials recorded for it in `modelEvidence` and its
 * status (backed, partly-backed, untried, no-eval or unsupported), plus the record's problems. Input:
 * `{ models, evidence, runs, agents, caseAgents }`. Never throws. */
export function modelEvidenceReport(input) {
  try {
    if (!isPlain(input)) return { ok: false, problems: ['the report input is not an object'], slots: [], unslotted: [] };
    const plainField = (key) => (isPlain(ownField(input, key)) ? ownField(input, key) : {});
    const strings = (key) => (Array.isArray(ownField(input, key)) ? ownField(input, key).filter((s) => typeof s === 'string') : []);
    const models = plainField('models');
    const runs = plainField('runs');
    const agents = [...new Set(strings('agents'))].sort(byCodeUnit);
    const caseAgents = strings('caseAgents');
    const drives = (slot) => (MODEL_SLOTS[slot] === 'reviewers' ? agents.filter((a) => a.startsWith('factory-reviewer-')) : [...MODEL_SLOTS[slot]]);
    const problems = [];
    const raw = ownField(input, 'evidence');
    if (raw !== undefined && !isPlain(raw)) problems.push('modelEvidence must be an object');
    const evidence = isPlain(raw) ? raw : {};
    const entriesOf = {};
    for (const slot of Object.keys(evidence).sort(byCodeUnit)) {
      const at = `modelEvidence.${oneLine(slot)}`;
      if (!Object.hasOwn(MODEL_SLOTS, slot)) { problems.push(`${at} is not a model slot`); continue; }
      const entries = evidence[slot];
      if (!isPlain(entries)) { problems.push(`${at} must be an object`); continue; }
      for (const agent of Object.keys(entries).sort(byCodeUnit)) {
        const where = `${at}.${oneLine(agent)}`;
        const e = entries[agent];
        const bad = TRIAL_SIDES.find((side) => !(typeof ownField(e, side) === 'string' && EVAL_ID.test(e[side])));
        const problem = !drives(slot).includes(agent) ? `${where}: ${oneLine(slot)} does not drive this agent`
          : !hasKeys(e, TRIAL_SIDES) ? `${where} must hold exactly baseline and candidate`
            : bad ? `${where}.${bad} must be a run name`
              : e.baseline === e.candidate ? `${where}: baseline and candidate must be different runs` : null;
        if (problem) problems.push(problem);
        else own(entriesOf, slot, () => []).push({ agent, baseline: e.baseline, candidate: e.candidate });
      }
    }
    const run = (name) => (Object.hasOwn(runs, name) ? runs[name] : null);
    const slots = Object.keys(MODEL_SLOTS).map((slot) => {
      const model = slotModel(models, slot);
      const driven = drives(slot);
      const measured = driven.filter((a) => caseAgents.includes(a));
      const trials = (Object.hasOwn(entriesOf, slot) ? entriesOf[slot] : []).map(({ agent, baseline, candidate }) => {
        const result = evalKeepsQuality(run(baseline), run(candidate), agent);
        return { agent, baseline, candidate, result, ...trialSupport(result, model) };
      });
      const supported = new Set(trials.filter((t) => t.supports).map((t) => t.agent));
      const unbacked = driven.some((a) => !supported.has(a));
      const onCandidate = trials.some((t) => t.supports && t.result.candidate.model === model);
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

/** One model trial of the report as the text of an Evidence cell. */
function trialText(t) {
  const r = t.result;
  if (r.outcome === 'not-comparable') return `${t.agent}: ${t.baseline} to ${t.candidate}, ${t.why}`;
  const [b, c] = [r.baseline.numbers, r.candidate.numbers];
  return `${t.agent}: ${t.baseline} (${r.baseline.model}) to ${t.candidate} (${r.candidate.model}), ${r.outcome === 'keeps' ? 'keeps' : 'loses'} quality: `
    + `caught ${b.caught} to ${c.caught} of ${b.expected}, false alarms ${b.falseAlarms} to ${c.falseAlarms}, verdicts right ${b.verdictsRight} to ${c.verdictsRight} of ${b.verdicts}, `
    + `unreadable ${b.unreadable} to ${c.unreadable}; ${r.cases.length} cases (${r.planted} planted, ${r.clean} clean), ${r.attemptsPerCase} attempts each; ${t.why}`;
}

/** modelEvidenceReport's result as the Markdown `node evals/eval.mjs models` prints; '' for anything else. Never throws. */
export function renderModelEvidence(report) {
  try {
    if (!isPlain(report) || !Array.isArray(report.slots) || !Array.isArray(report.problems) || !Array.isArray(report.unslotted)) return '';
    const evidence = (s) => {
      const trials = Array.isArray(s.trials) ? s.trials : [];
      const agents = Array.isArray(s.agents) ? s.agents : [];
      const measured = Array.isArray(s.measured) ? s.measured : [];
      if (!trials.length) return measured.length ? `no trial; eval cases for ${measured.join(', ')}` : 'no eval';
      const supported = new Set(trials.filter((t) => t.supports === true).map((t) => t.agent));
      const missing = agents.filter((a) => !supported.has(a)).length;
      return [...trials.map(trialText), ...(supported.size && missing ? [`no supporting trial for ${missing} of ${agents.length} agents`] : [])].join(' / ');
    };
    const rows = report.slots.filter(isPlain).map((s) => evalRow([s.slot, typeof s.model === 'string' ? s.model : '-', s.status, evidence(s)]));
    const problems = report.problems.length ? ['Problems in modelEvidence:', ...report.problems.map((p) => `- ${oneLine(String(p))}`), ''] : [];
    const unslotted = report.unslotted.length ? report.unslotted.map((a) => oneLine(String(a))).join(', ') : 'none';
    return `${['## Model evidence', '', '| Stage | Model | Status | Evidence |', '|---|---|---|---|', ...rows, '', ...problems, `Agents on no slot: ${unslotted}.`].join('\n')}\n`;
  } catch {
    return '';
  }
}

const evalCell = (s) => String(s).replace(/\|/g, '\\|').replace(LINE_BREAKERS, ' ');
const evalRow = (cells) => `| ${cells.map(evalCell).join(' | ')} |`;
/** Caught, false alarms and verdicts right of one byAgent entry or totals record, as table cells; '-' for none. */
const evalCells = (s) => (isPlain(s)
  ? [`${s.caught} of ${s.expected}`, `${s.falseAlarms} on ${s.cleanAttempts}`, `${s.verdictsRight} of ${Object.hasOwn(s, 'attempts') ? s.attempts : s.verdicts}`]
  : ['-', '-', '-']);

/** One readable run's section of evals/RESULTS.md. */
function evalRunLines(r) {
  const s = summarizeEvalRun({ cases: r.cases, attempts: r.attempts });
  const by = s.byAttempt.length ? s.byAttempt.map((x) => x.caught).join(', ') : 'none';
  const headline = `Caught ${s.caught} of ${s.expected} (by attempt: ${by}); false alarms ${s.falseAlarms} on ${s.cleanAttempts} clean attempt${s.cleanAttempts === 1 ? '' : 's'}; verdicts right ${s.verdictsRight} of ${s.verdicts}; ${s.unreadable} unreadable, ${s.unprepared} unprepared, ${s.notRun} not run.`;
  const model = typeof r.model === 'string' ? r.model : 'as configured';
  const runner = `${String(r.head).slice(0, 12)}${r.dirty === true ? ' with uncommitted changes' : ''}`;
  const caseRow = (id) => {
    const c = r.cases[id];
    const e = s.byCase[id];
    const caught = c.kind === 'clean' ? '-' : Object.keys(e.caught).map((k) => `${k} ${e.caught[k]}/${e.attempts}`).join(', ');
    return evalRow([id, c.stage, c.kind, caught, e.falseAlarms, `${e.verdictsRight} of ${e.attempts}`]);
  };
  return [`## ${evalCell(r.run)}`, '', headline, '', evalCell(`Model: ${model}. Attempts per case: ${r.attemptsPerCase}. Runner: ${runner}. Finished: ${r.finishedAt}.`), '',
    '| Agent | Caught | False alarms | Verdicts right | Unreadable |', '|---|---|---|---|---|',
    ...Object.keys(s.byAgent).map((agent) => evalRow([agent, ...evalCells(s.byAgent[agent]), s.byAgent[agent].unreadable])), '',
    '| Case | Stage | Kind | Caught by key | False alarms | Verdicts right |', '|---|---|---|---|---|---|',
    ...Object.keys(s.byCase).map(caseRow), ''];
}

/** The whole text of evals/RESULTS.md for these run files (null for one that is not valid JSON), newest first. Never throws. */
export function renderEvalResults(runs) {
  const head = ['# Agent eval results', '', 'Generated by `node evals/eval.mjs` from `evals/runs/*.json`; do not edit it by hand. How to run an eval: `docs/production.md`, "The agent eval set".', ''];
  try {
    const list = Array.isArray(runs) ? runs : [];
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
function evalTokens(run) {
  let total = 0;
  let attempts = 0;
  for (const a of run.attempts) {
    const t = isPlain(a) && isPlain(a.tokens) ? a.tokens.total : null;
    if (Number.isSafeInteger(t) && t >= 0) { total += t; attempts++; }
  }
  return { total, attempts };
}

export function renderEvalComparison(comparison) {
  try {
    if (!isPlain(comparison) || !Array.isArray(comparison.reasons) || !Array.isArray(comparison.rows) || !isPlain(comparison.totals)) return '';
    const { before, after } = comparison.totals;
    const name = (t) => (isPlain(t) && typeof t.run === 'string' ? t.run : '-');
    const pair = (b, a) => { const [x, y] = [evalCells(b), evalCells(a)]; return [x[0], y[0], x[1], y[1], x[2], y[2]]; };
    const verdict = comparison.comparable === true ? 'Comparable: the same cases with the same contents, and at least 2 attempts per case in each run.'
      : `Not comparable: ${comparison.reasons.join('; ')}.`;
    return [`## Agent eval: ${evalCell(name(before))} to ${evalCell(name(after))}`, '', evalCell(verdict), '',
      '| Agent | Caught before | Caught after | False alarms before | False alarms after | Verdicts right before | Verdicts right after |',
      '|---|---|---|---|---|---|---|', evalRow(['(all)', ...pair(before, after)]),
      ...comparison.rows.filter(isPlain).map((r) => evalRow([r.agent, ...pair(r.before, r.after)])), '', ...evalCostLines(comparison)].join('\n');
  } catch {
    return '';
  }
}


/**
 * The lines renderEvalComparison adds after its table (#489): what each run's briefs carried, when either run left
 * lessons out, and the tokens each run's recorded attempts spent, when either recorded any. [] otherwise. Never throws.
 */
function evalCostLines(comparison) {
  try {
    const lines = [];
    const l = isPlain(comparison.lessons) ? comparison.lessons : null;
    if (l && (l.before === 'off' || l.after === 'off')) lines.push(`Lessons in the briefs: ${l.before === 'off' ? 'off' : 'on'} before, ${l.after === 'off' ? 'off' : 'on'} after.`);
    const t = isPlain(comparison.tokens) ? comparison.tokens : null;
    const side = (s) => (isPlain(s) && Number.isSafeInteger(s.total) && Number.isSafeInteger(s.attempts) ? s : { total: 0, attempts: 0 });
    if (t && (side(t.before).attempts || side(t.after).attempts)) {
      const each = (s) => (s.attempts ? `${s.total} over ${s.attempts} attempt${s.attempts === 1 ? '' : 's'} (${Math.round(s.total / s.attempts)} each)` : 'none recorded');
      lines.push(`Tokens: ${each(side(t.before))} before; ${each(side(t.after))} after.`);
    }
    return lines.length ? [...lines, ''] : [];
  } catch {
    return [];
  }
}
