// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// Data changes proven only by unit tests (#712): the bugs that live between the code and a service it talks to (a
// column renamed in code and not in the migration, a date stored in one zone and read in another, null where an empty
// list was expected) are not seen by a test that mocks the service. When the job's diff touches a data path (main's
// `surfacePaths.data` and `services.paths`), the gate reads the layers of the tests the build note cites, pooled over
// all criteria, from their paths only (citedLayerOf, #709). When every cited test has a declared layer and none is
// integration, journey or model, it flags the job once, or under `services.mode: block` fails the gate. It reads paths,
// not test bodies: an integration-folder test that mocks the service passes. Not in the kernel: the CLI calls it, and
// the gate run takes only its verdict.
import { LINE_BREAKERS } from '../base.mts';
import { DEFAULT_CONFIG } from '../config/index.mts';
import { criterionTests } from '../evidence.mts';
import { matchesAny } from '../paths.mts';
import { isOneOf, isPlain, stringList } from '../values.mts';
import type { CheckMode } from '../config-types.mts';
import type { DetectedSloppy } from '../spend/index.mts';
import { citedLayerOf } from './cited-layers.mts';
import { serviceRunProblems } from './service-run.mts';
import { serviceMocksProblems } from './services-proof.mts';
import { TEST_PLAN_MODES } from './test-layers.mts';
import type { TestLayer } from './test-layers.mts';

/** The gate file's section head for the check. */
export const DATA_CHANGE_HEAD = '## Data changes';
// The layers that count as run against the real service, as far as a path can say.
const REAL_LAYERS: readonly TestLayer[] = ['integration', 'journey', 'model'];
const SERVICES_KEYS: readonly string[] = ['mode', 'paths', 'run', 'mocks'];
const MAX_SHOWN = 5;
const MAX_RECORDED = 10;
const KEY_MAX = 60;

/** What the check says of the job as a whole. */
export type RealServicesVerdict = 'not-applicable' | 'cannot-tell' | 'proven' | 'unit-only';

/** The gate record's `dataChange` entry: the mode, the verdict and the data paths the diff touched (at most ten). */
export interface RealServicesRecord {
  mode: CheckMode;
  verdict: Exclude<RealServicesVerdict, 'not-applicable'>;
  paths: string[];
}

/** The check's verdict, in the shape the gate run adds to the gate file (decideGateMutation), with the sloppy work it records. */
export interface RealServicesCheck {
  pass: boolean;
  mode: CheckMode;
  verdict: RealServicesVerdict;
  reason: string | null;
  section: string | null;
  record: RealServicesRecord | null;
  /** Every data path the diff touched, in diff order. */
  paths: string[];
  /** `gate-data-change-unit-only` once, under flag, for a unit-only verdict, its detail the count of data paths; else []. */
  sloppy: DetectedSloppy[];
}

const oneLine = (v: unknown): string => String(v).replace(LINE_BREAKERS, ' ');
const listed = (items: readonly string[]): string => items.slice(0, MAX_SHOWN).join(', ') + (items.length > MAX_SHOWN ? `, and ${items.length - MAX_SHOWN} more` : '');
const keyName = (k: string): string => { const one = oneLine(k); return one.length > KEY_MAX ? `${one.slice(0, KEY_MAX)}...` : one; };

/**
 * The check's mode at the gate: cfg.services.mode when it is one of off, flag and block, else the default (flag).
 * Requires: nothing; any value is read.
 * Ensures: one of off, flag and block; never throws.
 */
export function servicesMode(cfg: unknown): CheckMode {
  try {
    const mode = isPlain(cfg) && isPlain(cfg.services) ? cfg.services.mode : undefined;
    return isOneOf(TEST_PLAN_MODES, mode) ? mode : DEFAULT_CONFIG.services.mode;
  } catch {
    return DEFAULT_CONFIG.services.mode;
  }
}

/** The data path patterns: surfacePaths.data (as surfacesFromPaths reads it: its own key, the string entries), then services.paths. */
function dataGlobs(cfg: unknown): string[] {
  const surfaces = isPlain(cfg) && isPlain(cfg.surfacePaths) && Object.hasOwn(cfg.surfacePaths, 'data') ? cfg.surfacePaths.data : undefined;
  const services = isPlain(cfg) && isPlain(cfg.services) ? cfg.services.paths : undefined;
  return [...stringList(surfaces), ...stringList(services)];
}

/**
 * The changed paths, each once in diff order, that match a data pattern with case ignored (as surfacesFromPaths matches
 * a surface) and are not themselves a test file of a declared layer.
 */
function dataPathsTouched(changed: unknown, cfg: unknown): string[] {
  const globs = dataGlobs(cfg);
  return [...new Set(stringList(changed))].filter((p) => matchesAny(p, globs, { ignoreCase: true }) && citedLayerOf(p, cfg).length === 0);
}

/**
 * The check at the gate: when the job's diff touches a data path, the layers of the tests the build note cites, pooled
 * over all criteria and read from their paths only.
 * Requires: input is `{ changed, note, merging }`: changed the paths of the job's diff (both sides of a rename; read as
 * unknown), note the build note's text, merging true for the base check at merge time; cfg is main's config.
 * Ensures: a data path is a changed path matching `surfacePaths.data` or `services.paths` (case ignored) that is not
 * itself a test file of a declared layer. Nothing to show (pass, no section, no record, verdict `not-applicable`) under
 * `services.mode` off, under flag at merge time, and when no data path is touched. Otherwise `proven` when a cited test
 * is in a path declared as integration, journey or model; `cannot-tell` when the note cites no test or a cited test's
 * layer is not declared (one line, not blocking, no sloppy work); `unit-only` for the rest. `pass` is false only under
 * block with `unit-only`, and then `reason` is the "Must fix" line naming at most five data paths; under flag
 * `unit-only` gives one `gate-data-change-unit-only` sloppy item. The record keeps at most ten paths. Pure; never
 * throws: anything unreadable gives nothing to show.
 */
export function decideRealServices(input: unknown, cfg: unknown): RealServicesCheck {
  const mode = servicesMode(cfg);
  const none: RealServicesCheck = { pass: true, mode, verdict: 'not-applicable', reason: null, section: null, record: null, paths: [], sloppy: [] };
  try {
    if (mode === 'off' || !isPlain(input)) return none;
    if (input.merging === true && mode === 'flag') return none;
    const paths = dataPathsTouched(input.changed, cfg);
    if (!paths.length) return none;
    const cited = [...new Set([...criterionTests(input.note).values()].flat().map((t) => t.path))];
    const tests = cited.map((path) => ({ path, layers: citedLayerOf(path, cfg) }));
    const shownPaths = listed(paths.map(oneLine));
    const base = { mode, paths, reason: null, pass: true, sloppy: [] };
    const record = (verdict: RealServicesRecord['verdict']): RealServicesRecord => ({ mode, verdict, paths: paths.slice(0, MAX_RECORDED) });
    const real = tests.filter((t) => t.layers.some((l) => REAL_LAYERS.includes(l)));
    if (real.length) {
      const line = `PASS: the diff changes data paths (${shownPaths}), and the build note cites a test in a path declared as integration, journey or model (${listed(real.map((t) => oneLine(t.path)))}). The gate reads paths, not test bodies.`;
      return { ...base, verdict: 'proven', section: `${DATA_CHANGE_HEAD}\n\n${line}`, record: record('proven') };
    }
    const undeclared = tests.filter((t) => !t.layers.length);
    if (!tests.length || undeclared.length) {
      const why = !tests.length ? 'the build note quotes no test' : `no layer is declared for ${listed(undeclared.map((t) => oneLine(t.path)))} (testPlan.paths, journeyTests)`;
      const line = `Could not tell whether a test runs against the real service: the diff changes data paths (${shownPaths}), but ${why}. Not blocking.`;
      return { ...base, verdict: 'cannot-tell', section: `${DATA_CHANGE_HEAD}\n\n${line}`, record: record('cannot-tell') };
    }
    const blocking = mode === 'block';
    const lead = `The diff changes data paths (${shownPaths}), and every test the build note cites is in a path declared as another layer: ${listed(tests.map((t) => `${oneLine(t.path)} (${t.layers.join(', ')})`))}. The gate reads paths, not test bodies: "unit only" means no cited test is in a path declared as integration, journey or model.`;
    const advice = 'Cite an integration test that runs against the real service, or say in the build note why none can be written.';
    const verdictLine = blocking ? 'This blocks the gate (services.mode: block).' : 'Warning, not blocking (services.mode: flag). Reviewers: judge whether a test runs against the real service.';
    return {
      ...base, verdict: 'unit-only', pass: !blocking,
      reason: blocking ? `Data changes (unit-only): ${shownPaths} changed, and no cited test is in a path declared as integration, journey or model (listed under "Data changes"). ${advice}` : null,
      section: [DATA_CHANGE_HEAD, '', lead, '', verdictLine, advice].join('\n'),
      record: record('unit-only'),
      // A stored detail cannot hold a path (sloppy-work.mts), so it counts them; the gate file names them.
      sloppy: blocking ? [] : [{ kind: 'gate-data-change-unit-only', detail: `${paths.length} data ${paths.length === 1 ? 'path' : 'paths'}` }],
    };
  } catch {
    return none;
  }
}

/**
 * What is wrong with the `services` key, as sentences: an unknown setting (only mode, paths, run and mocks are), a mode
 * that is not off, flag or block, paths that are not a list of non-empty path patterns, what serviceRunProblems finds in
 * run and what serviceMocksProblems finds in mocks (#721).
 * Requires: nothing; any value is read.
 * Ensures: [] when the key is missing or well formed (mode, paths, run and mocks may be left out); never throws.
 */
export function servicesConfigProblems(cfg: unknown): string[] {
  try {
    const s = isPlain(cfg) ? cfg.services : undefined;
    if (s === undefined) return [];
    if (!isPlain(s)) return ['services must be an object with mode, paths, run and mocks.'];
    const problems = Object.keys(s).filter((k) => !SERVICES_KEYS.includes(k)).map((k) => `services.${keyName(k)} is not a setting: use ${SERVICES_KEYS.join(', ')}.`);
    if (s.mode !== undefined && !isOneOf(TEST_PLAN_MODES, s.mode)) problems.push(`services.mode must be one of: ${TEST_PLAN_MODES.join(', ')}.`);
    const paths: unknown = s.paths;
    if (paths !== undefined && !(Array.isArray(paths) && paths.every((g) => typeof g === 'string' && g !== ''))) problems.push('services.paths must be a list of path patterns, each a non-empty string.');
    return [...problems, ...serviceRunProblems(s.run), ...serviceMocksProblems(s.mocks)];
  } catch {
    return ['services could not be read.'];
  }
}
