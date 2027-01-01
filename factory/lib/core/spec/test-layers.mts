// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// The test plan's layers (#704): the spec's `## Test plan` is a table, one row per criterion (a range counts for each
// criterion in it), naming the layer that proves it and why that layer. This reads the table and finds what is wrong
// with it; spec-done flags the problems or refuses the spec on them as `testPlan.mode` says. A spec written before the
// table (free text, or a table without a Layer column) is read as before: only lesson L88's check (missingTestPlan)
// applies to it, and the only new problem it can have is no Test plan section at all.
import { LINE_BREAKERS } from '../base.mts';
import { DEFAULT_CONFIG } from '../config/index.mts';
import { specCriteria } from '../markdown.mts';
import { probeKey, sectionTable, tableCells } from '../tables.mts';
import { isOneOf, isPlain } from '../values.mts';
import type { CheckMode } from '../config-types.mts';
import { probe } from './probe.mts';
import type { Probe } from './probe.mts';
import { namesSomething, threeCells } from './table-rows.mts';
import { planIdsIn } from './test-plan.mts';

// ---------------------------------------------------------------- Test plan layers (#704)

/** The layers a test plan row can name, lowest first. */
export const TEST_LAYERS = Object.freeze(['unit', 'property', 'integration', 'model', 'journey', 'manual'] as const);
export type TestLayer = typeof TEST_LAYERS[number];
export const TEST_PLAN_MODES: readonly CheckMode[] = Object.freeze(['off', 'flag', 'block']);
const TEST_PLAN_KEYS: readonly string[] = ['mode', 'gate', 'paths'];
const TEST_PLAN_HEADER = '| Criterion | Layer | Why |';
const FORMAT = 'See "Test plan" in .claude/agents/factory-spec.md.';
// Words a Layer cell may hold beside layer names: `unit and integration`, `unit tests`. A browser test is a journey.
const FILLERS = new Set(['and', 'or', 'plus', 'test', 'tests']);
const ALIASES: Readonly<Record<string, TestLayer>> = Object.freeze({ browser: 'journey' });
// The longest row text a problem quotes; a longer row is cut, so a hostile spec cannot make a huge refusal.
const QUOTE_MAX = 200;

/** How the spec's Test plan reads: no section, the free-text form from before #704, or the table. */
export type TestPlanForm = 'none' | 'free-text' | 'table';

/** What testPlanLayers reads: the criteria, the form, each criterion's layers (table form only) and the problems. */
export interface TestPlanLayers {
  criteria: string[];
  form: TestPlanForm;
  layers: Record<string, TestLayer[]>;
  problems: Probe[];
}

const quote = (line: string): string => {
  const one = line.replace(LINE_BREAKERS, ' ');
  return one.length > QUOTE_MAX ? `${one.slice(0, QUOTE_MAX)}...` : one;
};

/** The layers a Layer cell names, and the words in it that are neither a layer nor a filler word. */
function cellLayers(cell: string): { known: TestLayer[]; unknown: string[] } {
  const known: TestLayer[] = [];
  const unknown: string[] = [];
  for (const word of probeKey(cell).split(/[^a-z]+/)) {
    if (!word || FILLERS.has(word)) continue;
    const layer = Object.hasOwn(ALIASES, word) ? ALIASES[word] : word;
    if (isOneOf(TEST_LAYERS, layer)) { if (!known.includes(layer)) known.push(layer); } else if (!unknown.includes(word)) unknown.push(word);
  }
  return { known, unknown };
}

// The "two parts working together" reader: a heuristic over a small fixed word list. A criterion says two parts work
// together when it says "end to end", or holds both a verb of reading, writing or calling and a word for something
// outside the code under test (a database, a queue, a file, a service, a command). Words are compared whole.
const JOIN_VERBS = new Set(['read', 'reads', 'reading', 'write', 'writes', 'writing', 'written', 'save', 'saves', 'saved', 'store', 'stores', 'stored', 'load', 'loads', 'loaded', 'send', 'sends', 'sent', 'call', 'calls', 'query', 'queries', 'publish', 'publishes', 'spawn', 'spawns', 'run', 'runs']);
const JOIN_PARTS = new Set(['database', 'db', 'queue', 'file', 'files', 'disk', 'service', 'server', 'api', 'command', 'subprocess', 'process', 'socket', 'network', 'endpoint']);

/**
 * Whether a criterion's own text says two parts work together: "end to end", or a verb of reading, writing or calling
 * with a database, queue, file, service or command. A heuristic over a fixed word list, in linear time.
 * Ensures: false for anything but a string; never throws.
 */
export function twoPartsTogether(text: unknown): boolean {
  if (typeof text !== 'string') return false;
  const words = text.toLowerCase().split(/[^a-z]+/);
  let verb = false;
  let part = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? '';
    if (w === 'end' && words[i + 1] === 'to' && words[i + 2] === 'end') return true;
    if (JOIN_VERBS.has(w)) verb = true;
    if (JOIN_PARTS.has(w)) part = true;
  }
  return verb && part;
}

/** Whether the first table line of the section has a Layer column: the table form, whatever else its header says. */
const hasLayerColumn = (line: string | null): boolean => line !== null && tableCells(line).some((c) => { const k = probeKey(c); return k === 'layer' || k === 'layers'; });

/**
 * The spec's Test plan as layers: for each acceptance criterion the layers its rows name, and the problems. Problems:
 * no Test plan section (when the spec has criteria); and, only once the section holds a table with a Layer column, an
 * unreadable header or row, a row that names no criterion of the spec, a criterion in no row, a Layer cell with a word
 * that is no layer or with no layer, a row with no reason, a criterion proven only by `manual`, and a criterion whose
 * own text says two parts work together (twoPartsTogether) proven only by `unit`. Several rows for one criterion add up.
 * Ensures: criteria [], form 'none', no problems for anything but a string; pure; never throws.
 */
export function testPlanLayers(spec: unknown): TestPlanLayers {
  const empty = (form: TestPlanForm, criteria: string[] = [], problems: Probe[] = []): TestPlanLayers => ({ criteria, form, layers: {}, problems });
  if (typeof spec !== 'string') return empty('none');
  const texts = specCriteria(spec);
  const criteria = [...texts.keys()];
  const { state, line, rows } = sectionTable(spec, 'Test plan', 'criterion|layer|why');
  if (state === 'no-section') {
    return empty('none', criteria, criteria.length ? [probe('test-plan-missing', `Add a "## Test plan" section: a table with the header ${TEST_PLAN_HEADER}, then |---|---|---|, and one row for each acceptance criterion (${criteria.join(', ')}) naming the layer that proves it and why that layer. ${FORMAT}`)] : []);
  }
  if (state === 'no-table' || (state === 'header' && !hasLayerColumn(line))) return empty('free-text', criteria);
  if (state !== 'ok') {
    const why = state === 'header' ? `its first table line is ${quote(line ?? '')}` : 'the line under its header is not a three-cell separator';
    return empty('table', criteria, [probe('test-plan-table-unreadable', `The "## Test plan" table needs the header ${TEST_PLAN_HEADER}, then a three-cell separator such as |---|---|---|, but ${why}. ${FORMAT}`)]);
  }
  const problems: Probe[] = [];
  const found = new Map<string, TestLayer[]>();
  const inRow = new Set<string>();
  for (const row of [...rows.values()].flat().sort((a, b) => a.at - b.at)) {
    const three = threeCells(row.cells);
    if (!three) { problems.push(probe('test-plan-row-unreadable', `The Test plan row ${quote(row.line)} needs exactly three cells: the criterion or range, the layer, and why that layer. Escape a pipe inside a cell as \\|.`)); continue; }
    const ids = [...planIdsIn(three[0], criteria)].filter((id) => texts.has(id));
    if (!ids.length) { problems.push(probe('test-plan-row-unknown', `The Test plan row ${quote(row.line)} names no acceptance criterion of this spec. Put a criterion id (AC3) or a range (AC1 to AC4) in its Criterion cell.`)); continue; }
    const { known, unknown } = cellLayers(three[1]);
    if (unknown.length) problems.push(probe('test-plan-layer-unknown', `The Test plan row ${quote(row.line)} names ${unknown.map((w) => `"${quote(w)}"`).join(', ')}, which is no layer. Name one or more of ${TEST_LAYERS.join(', ')} (a browser test is a journey).`));
    else if (!known.length) problems.push(probe('test-plan-layer-unknown', `The Test plan row ${quote(row.line)} names no layer. Name one or more of ${TEST_LAYERS.join(', ')}.`));
    if (!namesSomething(three[2])) problems.push(probe('test-plan-reason-missing', `The Test plan row ${quote(row.line)} gives no reason: say in its Why cell why that layer proves the criterion.`));
    for (const id of ids) {
      inRow.add(id);
      const list = found.get(id) ?? [];
      for (const layer of known) if (!list.includes(layer)) list.push(layer);
      found.set(id, list);
    }
  }
  for (const id of criteria) {
    const list = found.get(id) ?? [];
    if (!inRow.has(id)) problems.push(probe('test-plan-row-missing', `${id} is in no row of the "## Test plan" table. Give it a row, or put it in a range, naming the layer that proves it. ${FORMAT}`));
    else if (list.length === 1 && list[0] === 'manual') problems.push(probe('test-plan-manual-only', `${id} is proven only by a manual check. Name a layer a test runs in (${TEST_LAYERS.filter((l) => l !== 'manual').join(', ')}) beside it, or say in the criterion why no test can prove it and split off what one can.`));
    else if (list.length === 1 && list[0] === 'unit' && twoPartsTogether(texts.get(id))) problems.push(probe('test-plan-unit-only', `${id} says two parts work together (it reads or writes a database, queue, file, service or command, or runs end to end), but only a unit test proves it. Prove it with an integration test, or a journey, that runs the parts together.`));
  }
  const layers: Record<string, TestLayer[]> = {};
  for (const id of criteria) { const list = found.get(id); if (list?.length) layers[id] = list; }
  return { criteria, form: 'table', layers, problems };
}

/** What is wrong with `testPlan.paths` (#709): it maps a layer a test file can be (not manual) to a list of non-empty path patterns. */
function pathsProblems(paths: unknown): string[] {
  if (!isPlain(paths)) return ['testPlan.paths must be an object: a layer name to a list of path patterns.'];
  const layers = TEST_LAYERS.filter((l) => l !== 'manual');
  const problems: string[] = [];
  for (const [key, globs] of Object.entries(paths)) {
    if (!isOneOf(layers, key)) problems.push(`testPlan.paths.${quote(key)} is not a layer a test file can be: use ${layers.join(', ')}.`);
    else if (!Array.isArray(globs) || !globs.every((g) => typeof g === 'string' && g !== '')) problems.push(`testPlan.paths.${key} must be a list of path patterns, each a non-empty string.`);
  }
  return problems;
}

/**
 * What is wrong with the `testPlan` key, as sentences: an unknown setting, a mode or gate mode that is not off, flag or
 * block, and a `paths` that is not a layer name to a list of non-empty path patterns.
 * Ensures: [] when the key is missing or well formed (gate and paths may be left out); never throws.
 */
export function testPlanConfigProblems(cfg: unknown): string[] {
  try {
    const t = isPlain(cfg) ? cfg.testPlan : undefined;
    if (t === undefined) return [];
    if (!isPlain(t)) return ['testPlan must be an object with mode.'];
    const problems = Object.keys(t).filter((k) => !TEST_PLAN_KEYS.includes(k)).map((k) => `testPlan.${quote(k)} is not a setting: use ${TEST_PLAN_KEYS.join(', ')}.`);
    if (!isOneOf(TEST_PLAN_MODES, t.mode)) problems.push(`testPlan.mode must be one of: ${TEST_PLAN_MODES.join(', ')}.`);
    if (t.gate !== undefined && !isOneOf(TEST_PLAN_MODES, t.gate)) problems.push(`testPlan.gate must be one of: ${TEST_PLAN_MODES.join(', ')}.`);
    if (t.paths !== undefined) problems.push(...pathsProblems(t.paths));
    return problems;
  } catch {
    return ['testPlan could not be read.'];
  }
}

/** The test plan check's mode: cfg.testPlan.mode when it is one of TEST_PLAN_MODES, else the default (flag). Never throws. */
export function testPlanMode(cfg: unknown): CheckMode {
  try {
    const mode = isPlain(cfg) && isPlain(cfg.testPlan) ? cfg.testPlan.mode : undefined;
    return isOneOf(TEST_PLAN_MODES, mode) ? mode : DEFAULT_CONFIG.testPlan.mode;
  } catch {
    return DEFAULT_CONFIG.testPlan.mode;
  }
}

/** What the job keeps of an accepted spec's Test plan: the mode, the form, each criterion's layers and the problem rules. */
export interface TestPlanRecord {
  mode: CheckMode;
  form: TestPlanForm;
  layers: Record<string, TestLayer[]>;
  problems: string[];
}

/** The test plan check at spec-done: the mode, the problems it raises (none under off), and what the job keeps (null under off or without criteria). */
export interface TestPlanVerdict {
  mode: CheckMode;
  problems: Probe[];
  record: TestPlanRecord | null;
}

/**
 * The test plan check as spec-done runs it: off reads nothing; flag and block read the spec (testPlanLayers) and give
 * its problems, which spec-done flags or refuses on, and the record the job keeps.
 * Ensures: no problems and a null record under off or for a spec without criteria; pure; never throws.
 */
export function testPlanVerdict(spec: unknown, cfg: unknown): TestPlanVerdict {
  const mode = testPlanMode(cfg);
  if (mode === 'off') return { mode, problems: [], record: null };
  const read = testPlanLayers(spec);
  if (!read.criteria.length) return { mode, problems: [], record: null };
  return { mode, problems: read.problems, record: { mode, form: read.form, layers: read.layers, problems: [...new Set(read.problems.map((p) => p.rule))] } };
}
