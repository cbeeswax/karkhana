// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
//
// Criterion evidence that ran: an acceptance criterion the build note proves with tests counts as proven only when
// each test it quotes ran in this gate's checks and passed. The note quotes test names after a cited file, as the
// builder instructions ask: `test/split.test.mjs` ("splits evenly (#12 AC1)"). The per-test results come from
// readTestResults (results.mjs).
import { LINE_BREAKERS } from './base.mjs';
import { DEFAULT_CONFIG } from './config.mjs';
import { languageTestGlobs } from './languages.mjs';
import { globMatcher, isPlain } from './paths.mjs';
import { documentCitations } from './spec-checks.mjs';
import {
  CRITERION_ITEM,
  INDENTED,
  LIST_ITEM,
  fenced,
  itemEvidence,
  noteItems,
  sectionLines,
} from './text.mjs';

const MODES = Object.freeze(['off', 'flag', 'block']);

/**
 * Requires: nothing; any value is read.
 * Ensures: returns cfg.evidence when it is 'off', 'flag' or 'block', else 'flag'.
 */
export function evidenceMode(cfg) {
  const value = isPlain(cfg) ? cfg.evidence : undefined;
  return MODES.includes(value) ? value : 'flag';
}

/**
 * What is wrong with the `evidence` key, for job.mjs's start-up check.
 * Requires: nothing; any value is read.
 * Ensures: returns [] for a missing key or one of the three modes, else one problem naming the value as JSON on one line.
 */
export function evidenceConfigProblems(cfg) {
  const value = isPlain(cfg) ? cfg.evidence : undefined;
  if (value === undefined || MODES.includes(value)) return [];
  return [`evidence must be one of: ${MODES.join(', ')} (it is ${JSON.stringify(value).replace(LINE_BREAKERS, ' ')}).`];
}

// The criterion id each line of the note's Acceptance criteria section belongs to, by 1-based line number, with the
// same item rules as noteItems: an item starts at a column-0 criterion id and goes on over indented lines.
function criterionLines(note) {
  const owner = new Map();
  const lines = fenced(note, true).map((l, i) => ({ ...l, n: i + 1 }));
  let id = null;
  let inItemFence = false;
  for (const { line, inFence, opens, n } of sectionLines(lines, 'Acceptance criteria') || []) {
    if (inItemFence && inFence && !opens) {
      owner.set(n, id);
      continue;
    }
    inItemFence = false;
    if (id && opens && INDENTED.test(line)) {
      inItemFence = true;
      owner.set(n, id);
      continue;
    }
    const m = !inFence && CRITERION_ITEM.exec(line);
    if (m) id = m[1].toUpperCase();
    else if (!(id && !inFence && !LIST_ITEM.test(line) && INDENTED.test(line) && line.trim())) id = null;
    if (id) owner.set(n, id);
  }
  return owner;
}

/**
 * The tests each criterion quotes in the build note.
 * Requires: note is the build note's text, or anything else for none.
 * Ensures: returns a Map from criterion id (upper case) to its quoted tests `[{ path, test }]`, distinct, in the
 * note's order. A name counts only when it is quoted in parentheses straight after a cited file on the criterion's
 * own item lines.
 */
export function criterionTests(note) {
  const tests = new Map();
  if (typeof note !== 'string') return tests;
  const owner = criterionLines(note);
  for (const c of documentCitations({ document: 'build-note', text: note })) {
    if (c.claim !== 'test' || !owner.has(c.line)) continue;
    const id = owner.get(c.line);
    const list = tests.get(id) ?? [];
    if (!list.some((t) => t.path === c.path && t.test === c.test)) list.push({ path: c.path, test: c.test });
    tests.set(id, list);
  }
  return tests;
}

const squash = (s) => String(s).replaceAll('\\', '').replace(/\s+/g, ' ').trim();

// The names one result answers to: its own, its suite path joined, and the classname forms JUnit runners print.
function namesOf(t) {
  const names = new Set([t.name, [...t.path, t.name].join(' > '), [...t.path, t.name].join(' ')]);
  if (t.classname) for (const sep of ['.', '::', ' ', '#']) names.add(`${t.classname}${sep}${t.name}`);
  const bracket = t.name.indexOf('[');
  if (bracket > 0) names.add(t.name.slice(0, bracket));
  return [...names].map(squash);
}

/**
 * How one quoted name fared across the runs: 'passed', 'failed', 'skipped' or 'not-run'.
 * Requires: name is the quoted test name; tests is every per-test result of the gate's checks.
 * Ensures: a name matches a result by its own name, its suite path, a JUnit classname form, or a parametrised name
 * without its `[...]`, after backslashes are dropped and spaces collapsed; it also matches every test inside a suite
 * or parent test of that name. Any failing match gives 'failed', else any passing one 'passed', else any match
 * 'skipped', else 'not-run'.
 */
export function quotedTestStatus(name, tests) {
  const want = squash(name);
  const hits = tests.filter((t) => namesOf(t).includes(want) || t.path.some((p, i) => squash(t.path.slice(0, i + 1).join(' > ')) === want || squash(p) === want));
  if (hits.some((t) => t.status === 'fail')) return 'failed';
  if (hits.some((t) => t.status === 'pass')) return 'passed';
  return hits.length ? 'skipped' : 'not-run';
}

const STATUS_OF = Object.freeze({ failed: 'cited-failed', 'not-run': 'cited-not-run', skipped: 'cited-skipped' });

/**
 * Whether each criterion's quoted tests ran and passed in this gate's checks.
 * Requires: input is `{ spec, note, runs, cfg }`: spec and note the texts checkBuildNote read; runs the gate's check
 * results, each with the `perTest` readTestResults gave; cfg the config, for `evidence` and the test path globs.
 * Ensures: returns `{ mode, rows, findings, readable }`. `readable` is true when at least one run gave per-test
 * results. Each row is `{ id, status, tests }` for a criterion whose note item cites a test file (slop.testPaths or a
 * language's test file names) or quotes a test: status 'ran-passed', 'cited-failed', 'cited-skipped',
 * 'cited-not-run', 'no-test-named' (a test file cited with no name quoted) or 'unverified' (no run gave per-test
 * results), and tests `[{ path, test, status }]`. Every status but 'ran-passed' and 'unverified' is a finding
 * `{ rule, criterion, message }`. Mode 'off' gives no rows. Never throws.
 */
export function criterionEvidence(input) {
  const empty = (mode) => ({ mode, rows: [], findings: [], readable: false });
  const { spec, note, runs, cfg = DEFAULT_CONFIG } = isPlain(input) ? input : {};
  const mode = evidenceMode(cfg);
  try {
    if (mode === 'off' || typeof note !== 'string') return empty(mode);
    const tests = (Array.isArray(runs) ? runs : []).flatMap((r) => (Array.isArray(r?.perTest?.tests) ? r.perTest.tests : []));
    const readable = (Array.isArray(runs) ? runs : []).some((r) => Array.isArray(r?.perTest?.tests));
    const globs = (v) => (Array.isArray(v) ? v.filter((g) => typeof g === 'string') : []);
    const isTestFile = globMatcher([...globs(cfg?.slop?.testPaths ?? DEFAULT_CONFIG.slop.testPaths), ...languageTestGlobs()]);
    const quoted = criterionTests(note);
    const items = noteItems(sectionLines(fenced(note, true), 'Acceptance criteria') || []);
    const rows = [];
    const findings = [];
    for (const id of new Set(items.map((i) => i.id))) {
      const { cites, notMet } = itemEvidence(items.filter((i) => i.id === id));
      const named = quoted.get(id) ?? [];
      if (notMet || (!named.length && !cites.some(isTestFile))) continue;
      if (!named.length) {
        rows.push({ id, status: 'no-test-named', tests: [] });
        findings.push({ rule: 'no-test-named', criterion: id, message: `${id} cites a test file but quotes no test name, so the gate cannot tell which test proves it. Quote each test's name in parentheses after the file, as the file writes it: \`path/to/file\` ("the test name").` });
        continue;
      }
      if (!readable) {
        rows.push({ id, status: 'unverified', tests: named.map((t) => ({ ...t, status: 'unverified' })) });
        continue;
      }
      const judged = named.map((t) => ({ ...t, status: quotedTestStatus(t.test, tests) }));
      const worst = ['failed', 'not-run', 'skipped'].find((s) => judged.some((t) => t.status === s));
      const status = worst ? STATUS_OF[worst] : 'ran-passed';
      rows.push({ id, status, tests: judged });
      if (worst) {
        const bad = judged.filter((t) => t.status === worst).map((t) => `"${t.test}"`).join(', ');
        const why = {
          failed: 'failed in this gate\'s checks',
          'not-run': 'is not among the tests this gate\'s checks ran: it was renamed, never runs, or the name is not quoted exactly as the test file writes it',
          skipped: 'was skipped in this gate\'s checks, so it proves nothing',
        }[worst];
        findings.push({ rule: status, criterion: id, message: `${id} quotes ${bad}, which ${why}. Make the test run and pass, or quote the test that does prove ${id}.` });
      }
    }
    return { mode, rows, findings, readable };
  } catch {
    return empty(mode);
  }
}

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(LINE_BREAKERS, ' ');
const MAX_ROWS_TESTS = 5;

/**
 * The gate file's `## Acceptance criteria tests` section, or null when there is nothing to show.
 * Requires: result is what criterionEvidence returned.
 * Ensures: null in mode 'off' or with no rows; otherwise a table of each criterion, its status and its quoted tests
 * (at most five shown), a line saying whether findings block, and one bullet per finding.
 */
export function renderCriterionEvidence(result) {
  if (!isPlain(result) || result.mode === 'off' || !Array.isArray(result.rows) || !result.rows.length) return null;
  const testsCell = (r) => {
    if (!r.tests.length) return '-';
    const shown = r.tests.slice(0, MAX_ROWS_TESTS).map((t) => `"${cell(t.test)}" ${t.status}`);
    return shown.join('; ') + (r.tests.length > MAX_ROWS_TESTS ? `; and ${r.tests.length - MAX_ROWS_TESTS} more` : '');
  };
  const table = ['| Criterion | Status | Quoted tests |', '|---|---|---|', ...result.rows.map((r) => `| ${cell(r.id)} | ${r.status} | ${testsCell(r)} |`)];
  const lead = result.readable
    ? 'Each quoted test is looked up among the tests this gate\'s checks ran.'
    : 'No check printed results the gate can read per test, so no quoted test could be looked up (unverified). Give the test check a `results` setting, or run node --test (Configuration: checks).';
  const how = result.findings.length
    ? (result.mode === 'block' ? 'These block the gate (evidence: block):' : 'Warnings, not blocking (evidence: flag):')
    : '';
  return ['## Acceptance criteria tests', '', lead, '', table.join('\n'), ...(how ? ['', how, '', result.findings.map((f) => `- ${f.message}`).join('\n')] : [])].join('\n');
}

// ---------------------------------------------------------------- the regression check, test by test

// A test's key across two checkouts: its suite path and name, with each checkout's own folder taken out of the path
// (older node --test names a file's tests after the file's absolute path).
function testKey(t, roots) {
  const strip = (p) => {
    let s = String(p).replaceAll('\\', '/');
    for (const root of roots) {
      const r = root.replaceAll('\\', '/').replace(/\/$/, '');
      if (r && s.toLowerCase().startsWith(`${r.toLowerCase()}/`)) s = s.slice(r.length + 1);
    }
    return s;
  };
  return [...t.path.map(strip), t.name].join(' > ');
}

const MAX_NAMED = 10;

/**
 * Which tests reproduce the bug: those that pass on the branch and fail on the base code.
 * Requires: input is `{ branch, base, roots }`: branch and base the per-test results of the regression command's two
 * runs (readTestResults), roots the two checkouts' folders.
 * Ensures: returns `{ judged: false }` unless both runs gave per-test results; otherwise `{ judged: true, reproduced,
 * missing }`, `reproduced` the keys (suite path and name) of the tests that passed on the branch and failed on the
 * base, `missing` those that passed on the branch and are not among the base's results at all, each sorted.
 */
export function regressionByTest(input) {
  const { branch, base, roots = [] } = isPlain(input) ? input : {};
  if (!Array.isArray(branch?.tests) || !Array.isArray(base?.tests)) return { judged: false };
  const folders = (Array.isArray(roots) ? roots : []).filter((r) => typeof r === 'string' && r);
  const onBase = new Map();
  for (const t of base.tests) {
    const key = testKey(t, folders);
    if (onBase.get(key) !== 'fail') onBase.set(key, t.status);
  }
  const reproduced = new Set();
  const missing = new Set();
  for (const t of branch.tests.filter((x) => x.status === 'pass')) {
    const key = testKey(t, folders);
    if (onBase.get(key) === 'fail') reproduced.add(key);
    else if (!onBase.has(key)) missing.add(key);
  }
  return { judged: true, reproduced: [...reproduced].sort(), missing: [...missing].sort() };
}

/**
 * The names of a list of tests for one line of the gate file: each quoted, at most ten, then how many more.
 * Requires: keys is a list of strings.
 * Ensures: returns the quoted names joined by commas, with `and N more` when there are over ten.
 */
export function namedTests(keys) {
  const shown = keys.slice(0, MAX_NAMED).map((k) => `"${String(k).replace(LINE_BREAKERS, ' ')}"`).join(', ');
  return keys.length > MAX_NAMED ? `${shown} and ${keys.length - MAX_NAMED} more` : shown;
}
