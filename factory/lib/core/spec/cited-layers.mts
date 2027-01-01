// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// Cited test layers (#709): since #704 the spec's Test plan names the layer that proves each criterion, and the job
// keeps it as job.testPlan. The gate compares it with the tests the build note cites for each criterion. A cited test's
// layer comes from its file path only, as main's config declares it: a path matching `journeyTests` is a journey test,
// and `testPlan.paths` maps other layers to path patterns. A path no pattern names is "cannot tell", never assumed to be
// a unit test. A folder says where a test lives, not what it is, so only a criterion whose every cited test has a
// declared layer, none of them planned, can be judged below its plan. Not in the kernel: the CLI calls it, and the gate
// run takes only its verdict.
import { LINE_BREAKERS } from '../base.mts';
import { DEFAULT_CONFIG } from '../config/index.mts';
import { criterionTests } from '../evidence.mts';
import { globMatcher, journeyGlobs } from '../paths.mts';
import { isOneOf, isPlain, stringList } from '../values.mts';
import type { CheckMode } from '../config-types.mts';
import type { DetectedSloppy } from '../spend/index.mts';
import { TEST_LAYERS, TEST_PLAN_MODES } from './test-layers.mts';
import type { TestLayer } from './test-layers.mts';

/** The gate file's section head for the check. */
export const CITED_LAYERS_HEAD = '## Test layers';
/** The layers `testPlan.paths` may name: every layer but manual, which no test file can be. */
export const PATH_LAYERS: readonly TestLayer[] = Object.freeze(TEST_LAYERS.filter((l) => l !== 'manual'));
// The planned layers a plan must name for a criterion to be judged below it: the ones a unit test cannot stand in for.
const JUDGED_LAYERS: readonly TestLayer[] = ['integration', 'model', 'journey'];
// For each planned layer, the cited layers that count for it: the layer itself, and a layer that proves more. Any
// automated test counts for unit; a journey runs the parts together, so it counts for integration.
const COUNTS_FOR: Readonly<Record<TestLayer, readonly TestLayer[]>> = Object.freeze({
  unit: PATH_LAYERS,
  property: ['property'],
  integration: ['integration', 'journey'],
  model: ['model'],
  journey: ['journey'],
  manual: [],
});
const MAX_SHOWN = 5;
const MAX_IDS = 10;
const EXAMPLE = '{ "integration": ["test/integration/**"] }';

/** What the check says of one criterion: a cited test is of a planned layer, all are below it, or it cannot tell. */
export type CitedLayerVerdict = 'matches' | 'below-plan' | 'cannot-tell';

/** One cited test with the layers its path declares ([] when no pattern names it). */
export interface CitedLayerTest {
  path: string;
  test: string;
  layers: TestLayer[];
}

/** One criterion the build note cites tests for: its planned layers, its cited tests and the verdict. */
export interface CitedLayerRow {
  id: string;
  planned: TestLayer[];
  tests: CitedLayerTest[];
  verdict: CitedLayerVerdict;
}

/** The gate record's `testLayers` entry: how it ended (`no-paths` when nothing declares a layer), the counts and each criterion's verdict. */
export interface CitedLayersRecord {
  mode: CheckMode;
  rule: 'judged' | 'no-paths' | 'cannot-tell';
  matches: number;
  below: number;
  cannotTell: number;
  verdicts: Record<string, CitedLayerVerdict>;
  /** The criteria planned as `property`, by whether their cited files import a known property-testing library (withPropertySeen, #714). */
  property?: { seen: string[]; notSeen: string[]; cannotTell: string[] };
}

/** The check's verdict, in the shape the gate run adds to the gate file (decideGateMutation), with the sloppy work it records. */
export interface CitedLayersCheck {
  pass: boolean;
  mode: CheckMode;
  reason: string | null;
  section: string | null;
  record: CitedLayersRecord | null;
  rows: CitedLayerRow[];
  /** `gate-test-layer-below-plan` once, under flag, when a criterion is below its plan; else []. */
  sloppy: DetectedSloppy[];
}

const oneLine = (v: unknown): string => String(v).replace(LINE_BREAKERS, ' ');
const cell = (v: unknown): string => oneLine(v).replace(/\|/g, '\\|');
const normalPath = (path: string): string => path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');

/**
 * The test plan check's mode at the gate: cfg.testPlan.gate when it is one of off, flag and block, else the default (flag).
 * Requires: nothing; any value is read.
 * Ensures: one of TEST_PLAN_MODES; never throws.
 */
export function citedLayersMode(cfg: unknown): CheckMode {
  try {
    const mode = isPlain(cfg) && isPlain(cfg.testPlan) ? cfg.testPlan.gate : undefined;
    return isOneOf(TEST_PLAN_MODES, mode) ? mode : DEFAULT_CONFIG.testPlan.gate;
  } catch {
    return DEFAULT_CONFIG.testPlan.gate;
  }
}

/** The declared path patterns per layer: journeyTests for journey, then testPlan.paths; a value that is no list names nothing. */
function declaredGlobs(cfg: unknown): Map<TestLayer, string[]> {
  const out = new Map<TestLayer, string[]>();
  const add = (layer: TestLayer, globs: string[]): void => { if (globs.length) out.set(layer, [...(out.get(layer) ?? []), ...globs]); };
  add('journey', journeyGlobs(cfg));
  const paths = isPlain(cfg) && isPlain(cfg.testPlan) ? cfg.testPlan.paths : undefined;
  if (isPlain(paths)) for (const layer of PATH_LAYERS) if (Object.hasOwn(paths, layer)) add(layer, stringList(paths[layer]));
  return out;
}

/** A reader of a path's declared layers, with each layer's patterns compiled once. */
function layerReader(cfg: unknown): { declared: boolean; layersOf: (path: string) => TestLayer[] } {
  const matchers = [...declaredGlobs(cfg)].map(([layer, globs]) => ({ layer, match: globMatcher(globs) }));
  return { declared: matchers.length > 0, layersOf: (path) => { const p = normalPath(path); return PATH_LAYERS.filter((l) => matchers.some((m) => m.layer === l && m.match(p))); } };
}

/**
 * The layers a test file's path declares, from main's config: journey when it matches `journeyTests`, and each layer of
 * `testPlan.paths` whose patterns it matches. Backslashes read as slashes and a leading `./` is dropped.
 * Requires: cfg is main's config; any value is read.
 * Ensures: the layers in TEST_LAYERS order, each once; [] ("cannot tell") for a path no pattern names, for anything but
 * a string, and never `unit` by default; pure; never throws.
 */
export function citedLayerOf(path: unknown, cfg: unknown): TestLayer[] {
  try {
    return typeof path === 'string' ? layerReader(cfg).layersOf(path) : [];
  } catch {
    return [];
  }
}

/** The planned layers a job.testPlan record gives criterion `id`: the known layers of its own entry, each once. */
function plannedOf(layers: Record<string, unknown>, id: string): TestLayer[] {
  const list: unknown = Object.hasOwn(layers, id) ? layers[id] : undefined;
  if (!Array.isArray(list)) return [];
  const out: TestLayer[] = [];
  for (const l of list) if (isOneOf(TEST_LAYERS, l) && !out.includes(l)) out.push(l);
  return out;
}

/** One criterion's verdict: matches when a cited test counts for a planned layer; below-plan only when fully decided. */
function verdictOf(planned: readonly TestLayer[], tests: readonly CitedLayerTest[]): CitedLayerVerdict {
  if (tests.some((t) => t.layers.some((l) => planned.some((p) => COUNTS_FOR[p].includes(l))))) return 'matches';
  const judged = planned.length > 0 && !planned.includes('manual') && planned.some((p) => JUDGED_LAYERS.includes(p));
  return judged && tests.length > 0 && tests.every((t) => t.layers.length > 0) ? 'below-plan' : 'cannot-tell';
}

const testsCell = (tests: readonly CitedLayerTest[]): string => {
  const shown = tests.slice(0, MAX_SHOWN).map((t) => `"${cell(t.test)}" in ${cell(t.path)} (${t.layers.length ? t.layers.join(', ') : 'cannot tell'})`);
  return shown.join('; ') + (tests.length > MAX_SHOWN ? `; and ${tests.length - MAX_SHOWN} more` : '');
};

/**
 * The check at the gate: the layers of the tests the build note cites for each criterion against the layers the spec's
 * Test plan named for it (job.testPlan).
 * Requires: input is `{ record, note, merging }`: record is job.testPlan as the job keeps it (read as unknown), note the
 * build note's text, merging true for the base check at merge time; cfg is main's config.
 * Ensures: nothing to show (pass, no section, no record) under `testPlan.gate` off, under flag at merge time, for a job
 * without a table-form test plan, and when no criterion quotes a test. Otherwise one row per criterion with quoted
 * tests: `matches` when a cited test's declared layer counts for a planned layer (the layer itself, any automated test
 * for unit, a journey for integration); `below-plan` only when every cited test has a declared layer, none counts, and
 * the plan names integration, model or journey without manual; `cannot-tell` for the rest. When no path is declared,
 * or no row can be told, the section is one line and nothing is recorded as sloppy. `pass` is false only under block
 * with a criterion below its plan, and then `reason` is the "Must fix" line; under flag such a criterion gives one
 * `gate-test-layer-below-plan` sloppy item. Pure; never throws: anything unreadable gives nothing to show.
 */
export function decideCitedLayers(input: unknown, cfg: unknown): CitedLayersCheck {
  const mode = citedLayersMode(cfg);
  const none: CitedLayersCheck = { pass: true, mode, reason: null, section: null, record: null, rows: [], sloppy: [] };
  try {
    if (mode === 'off' || !isPlain(input)) return none;
    if (input.merging === true && mode === 'flag') return none;
    const plan = input.record;
    if (!isPlain(plan) || plan.form !== 'table' || !isPlain(plan.layers)) return none;
    const layers = plan.layers;
    const reader = layerReader(cfg);
    const rows: CitedLayerRow[] = [];
    for (const [id, quoted] of criterionTests(input.note)) {
      if (!quoted.length) continue;
      const planned = plannedOf(layers, id);
      const tests = quoted.map((q) => ({ path: q.path, test: q.test, layers: reader.layersOf(q.path) }));
      rows.push({ id, planned, tests, verdict: verdictOf(planned, tests) });
    }
    if (!rows.length) return none;
    const ids = (v: CitedLayerVerdict): string[] => rows.filter((r) => r.verdict === v).map((r) => r.id);
    const below = ids('below-plan');
    const count = { matches: ids('matches').length, below: below.length, cannotTell: ids('cannot-tell').length };
    const verdicts = Object.fromEntries(rows.map((r) => [r.id, r.verdict]));
    if (!reader.declared) {
      const line = `Could not tell any cited test's layer: main's config declares no test paths. Set testPlan.paths in factory/factory.config.json on the base branch, a layer name to path patterns, for example ${EXAMPLE}, or list journeyTests. Not blocking.`;
      return { ...none, rows, section: `${CITED_LAYERS_HEAD}\n\n${line}`, record: { mode, rule: 'no-paths', ...count, verdicts } };
    }
    if (count.cannotTell === rows.length) {
      const line = 'Could not tell for any criterion whether its cited tests are of the planned layer: no cited file matches testPlan.paths or journeyTests, or the plan names manual or no layer a path can show. Not blocking.';
      return { ...none, rows, section: `${CITED_LAYERS_HEAD}\n\n${line}`, record: { mode, rule: 'cannot-tell', ...count, verdicts } };
    }
    const blocking = mode === 'block' && below.length > 0;
    const lead = 'Each cited test\'s layer is read from its path, as testPlan.paths and journeyTests in main\'s config declare it. A folder says where a test lives, not what it is: a path no pattern names is "cannot tell", never a guess, and reviewers judge whether a test in a folder is of that layer.';
    const table = ['| Criterion | Planned | Cited tests | Verdict |', '|---|---|---|---|', ...rows.map((r) => `| ${cell(r.id)} | ${r.planned.length ? r.planned.join(', ') : '-'} | ${testsCell(r.tests)} | ${r.verdict} |`)];
    const findings = rows.filter((r) => r.verdict === 'below-plan').map((r) => `- ${cell(r.id)}: the plan names ${r.planned.join(', ')}, but every cited test is of another layer (${[...new Set(r.tests.flatMap((t) => t.layers))].join(', ')}). Cite a test of the planned layer, or a stronger one, or say in the build note why none can be written.`);
    const verdictLine = !below.length ? 'PASS: no criterion is proven only by tests of a layer below its plan.'
      : blocking ? 'These block the gate (testPlan.gate: block):' : 'Warnings, not blocking (testPlan.gate: flag). Reviewers: judge each one.';
    const shownIds = below.slice(0, MAX_IDS).map(cell).join(', ') + (below.length > MAX_IDS ? `, and ${below.length - MAX_IDS} more` : '');
    const reason = blocking ? `Test layers (below-plan): ${shownIds} ${below.length === 1 ? 'is' : 'are'} proven only by tests of a layer the spec's Test plan does not name for ${below.length === 1 ? 'it' : 'them'} (listed under "Test layers"). Cite a test of the planned layer; do not move a test to another folder to pass.` : null;
    return {
      pass: !blocking, mode, reason, rows,
      section: [CITED_LAYERS_HEAD, '', lead, '', ...table, '', verdictLine, ...findings].join('\n'),
      record: { mode, rule: 'judged', ...count, verdicts },
      sloppy: mode === 'flag' && below.length ? [{ kind: 'gate-test-layer-below-plan', detail: shownIds }] : [],
    };
  } catch {
    return none;
  }
}
