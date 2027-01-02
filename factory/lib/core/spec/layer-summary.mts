// Part of factory/lib/core.mts, split by area: the spec area, whose index.mts lists its public names. Callers import from core.mts, not from here.
//
// Test strength by layer (#725): what the gate already recorded about a job's tests, read back for status and stats.
// It reads only the job record: the last gate's testLayers (#709) and testLayers.property (#714) entries, its
// dataChange (#712) and dataChange.services (#721) entries, its per-check times against the config's fast marks (#718),
// the job's testPlan (#704) and the journey trust flags in its sloppy work (#719, which has no gate record entry).
// It adds no check and changes no gate outcome, so no kernel module imports it. It sits in the spec area beside the
// modules that write the records it reads. Anything not well formed in a record is skipped, never thrown on.
import { decideSlowFastChecks } from '../gate/fast-checks.mts';
import { isCount, isOneOf, isPlain, oneLineText } from '../values.mts';
import { PATH_LAYERS } from './cited-layers.mts';

/** How many job ids a stats list shows before "and N more"; a status list of criteria is capped the same. */
export const LAYER_SUMMARY_IDS = 10;

const CRITERION = /^[A-Za-z0-9._-]{1,40}$/;
const LAYER_VERDICTS = ['matches', 'below-plan', 'cannot-tell'] as const;
const DATA_VERDICTS = ['proven', 'unit-only', 'cannot-tell'] as const;
const SERVICE_VERDICTS = ['with-services', 'no-services', 'services-not-up', 'cannot-tell'] as const;

/** A data change's recorded verdict (#712) and, when the gate recorded one, its services verdict (#721). */
export interface DataChangeSummary {
  verdict: typeof DATA_VERDICTS[number];
  services: { verdict: typeof SERVICE_VERDICTS[number]; files: number; mocked: number; mockOnly: boolean } | null;
}

/** What one job's records say of its tests, by layer. A part the record does not hold is null (or 0 for a count). */
export interface JobLayerSummary {
  id: string;
  /** Whether the job has a last gate record at all. */
  gated: boolean;
  /** From lastGate.testLayers and job.testPlan; null when the gate recorded no well-formed testLayers entry. */
  layers: {
    /** Per layer a test path can show (PATH_LAYERS), the criteria whose cited tests match it, counted under each planned layer. */
    proven: Record<string, number>;
    belowPlan: string[];
    cannotTell: string[];
    /** Criteria the test plan names with no verdict in the record: the build note cited no test for them. */
    uncited: string[];
  } | null;
  /** From lastGate.testLayers.property; null when not recorded. */
  property: { seen: string[]; notSeen: string[]; cannotTell: string[] } | null;
  /** From lastGate.dataChange; null when not recorded. */
  data: DataChangeSummary | null;
  /** The job's sloppy work entries of a `gate-journey-` kind, one per kind and gate round. */
  journeyFlags: number;
  /** The last gate's runs of checks the config marks fast that took over its fastCheckMs (decideSlowFastChecks). */
  slowFastChecks: number;
}

/** A capped list of job ids: the first LAYER_SUMMARY_IDS, and how many more there were. */
export interface CappedIds {
  ids: string[];
  more: number;
}

/** The job summaries of every gated job, totalled for stats. */
export interface LayerTotals {
  /** Jobs with a last gate record. */
  jobs: number;
  /** Gated jobs with no well-formed testLayers entry: gated before #709, with no test plan table, or citing no test. */
  noRecord: number;
  proven: Record<string, number>;
  belowPlan: number;
  cannotTell: number;
  uncited: number;
  property: { seen: number; notSeen: number; cannotTell: number };
  dataChange: { proven: number; unitOnly: number; cannotTell: number; mockOnly: number; services: Record<string, number> };
  unitOnlyJobs: CappedIds;
  mockOnlyJobs: CappedIds;
  journeyFlags: number;
  slowFastChecks: number;
}

/** The criterion ids in `list` that are plain short ids, each once; anything else is skipped. */
const ids = (list: unknown): string[] => (Array.isArray(list) ? [...new Set(list.filter((v): v is string => typeof v === 'string' && CRITERION.test(v)))] : []);

/** A count per layer a test path can show, all 0, in PATH_LAYERS order. */
const zeroLayers = (): Record<string, number> => Object.fromEntries(PATH_LAYERS.map((l) => [l, 0]));

/** The layers part: the testLayers record's verdicts, with the test plan's layers for what each matching criterion proves. */
function layersOf(lastGate: Record<string, unknown>, testPlan: unknown): JobLayerSummary['layers'] {
  const rec = lastGate.testLayers;
  if (!isPlain(rec) || !isPlain(rec.verdicts)) return null;
  const planned = isPlain(testPlan) && isPlain(testPlan.layers) ? testPlan.layers : {};
  const proven = zeroLayers();
  const belowPlan: string[] = [];
  const cannotTell: string[] = [];
  for (const [id, verdict] of Object.entries(rec.verdicts)) {
    if (!CRITERION.test(id) || !isOneOf(LAYER_VERDICTS, verdict)) continue;
    if (verdict === 'below-plan') belowPlan.push(id);
    else if (verdict === 'cannot-tell') cannotTell.push(id);
    else for (const layer of ids(Object.hasOwn(planned, id) ? planned[id] : [])) if (Object.hasOwn(proven, layer)) proven[layer] = (proven[layer] ?? 0) + 1;
  }
  const verdicts = rec.verdicts;
  const uncited = Object.keys(planned).filter((id) => CRITERION.test(id) && !Object.hasOwn(verdicts, id));
  return { proven, belowPlan, cannotTell, uncited };
}

/** The property part: lastGate.testLayers.property's three lists, or null when it is not an object. */
function propertyOf(lastGate: Record<string, unknown>): JobLayerSummary['property'] {
  const rec = lastGate.testLayers;
  const p = isPlain(rec) ? rec.property : undefined;
  if (!isPlain(p)) return null;
  return { seen: ids(p.seen), notSeen: ids(p.notSeen), cannotTell: ids(p.cannotTell) };
}

/** The data part: lastGate.dataChange's verdict and its services entry; a services entry that cannot be read is null. */
function dataOf(lastGate: Record<string, unknown>): DataChangeSummary | null {
  const d = lastGate.dataChange;
  if (!isPlain(d) || !isOneOf(DATA_VERDICTS, d.verdict)) return null;
  const s = d.services;
  const services = isPlain(s) && isOneOf(SERVICE_VERDICTS, s.verdict) && isCount(s.files) && isCount(s.mocked) && s.mocked <= s.files
    ? { verdict: s.verdict, files: s.files, mocked: s.mocked, mockOnly: s.files > 0 && s.mocked === s.files }
    : null;
  return { verdict: d.verdict, services };
}

/**
 * What one job's records say of its tests by layer, for status.
 * Requires: nothing; `job` is read as a job.json value and `cfg` as the config whose `checks` marks fast checks.
 * Ensures: `layers` from a lastGate.testLayers object with a `verdicts` object: each criterion id (letters, digits,
 * `.`, `_`, `-`, at most 40) with a known verdict is counted, a `matches` one under each layer job.testPlan.layers names
 * for it that a test path can show; `uncited` lists the plan's criteria the verdicts leave out. `property` from
 * testLayers.property, `data` from lastGate.dataChange with a known verdict (its `services` only with a known verdict
 * and whole counts, mocked at most files; mock only when every one of at least one file is mocked). `journeyFlags`
 * counts job.sloppyWork objects whose kind starts `gate-journey-`; `slowFastChecks` is decideSlowFastChecks over
 * lastGate.checks. A part with no record is null or 0; `id` is '' when the job has no short one-line id; a value that
 * throws when read gives the empty, ungated summary.
 * Throws: never.
 */
export function jobLayerSummary(job: unknown, cfg: unknown): JobLayerSummary {
  const empty: JobLayerSummary = { id: '', gated: false, layers: null, property: null, data: null, journeyFlags: 0, slowFastChecks: 0 };
  try {
    const j = isPlain(job) ? job : {};
    const id = oneLineText(j.id, 200) ?? '';
    const sloppy: readonly unknown[] = Array.isArray(j.sloppyWork) ? j.sloppyWork : [];
    const journeyFlags = sloppy.filter((e) => isPlain(e) && typeof e.kind === 'string' && e.kind.startsWith('gate-journey-')).length;
    const gate = j.lastGate;
    if (!isPlain(gate)) return { ...empty, id, journeyFlags };
    const slowFastChecks = Array.isArray(gate.checks) ? decideSlowFastChecks(gate.checks, cfg).slow.length : 0;
    return { id, gated: true, layers: layersOf(gate, j.testPlan), property: propertyOf(gate), data: dataOf(gate), journeyFlags, slowFastChecks };
  } catch {
    // A value no job.json can hold (a throwing getter) is not a job record.
    return empty;
  }
}

/** `list` cut to LAYER_SUMMARY_IDS, with how many were left out. */
const capped = (list: readonly string[]): CappedIds => ({ ids: list.slice(0, LAYER_SUMMARY_IDS), more: Math.max(0, list.length - LAYER_SUMMARY_IDS) });

/**
 * The summaries of every gated job, totalled for stats.
 * Requires: nothing; `jobs` is read as a list of job.json values and `cfg` as the config.
 * Ensures: only jobs with a lastGate object count; `noRecord` is those without a testLayers summary; each count is the
 * sum of jobLayerSummary's parts (criteria for layers and property, jobs for data verdicts and mock only, flags and
 * slow runs as counted); `unitOnlyJobs` and `mockOnlyJobs` list job ids in input order, at most LAYER_SUMMARY_IDS, with
 * how many more. Anything but an array counts as no jobs.
 * Throws: never.
 */
export function layerTotals(jobs: unknown, cfg: unknown): LayerTotals {
  const list: readonly unknown[] = Array.isArray(jobs) ? jobs : [];
  const all = list.map((job) => jobLayerSummary(job, cfg)).filter((s) => s.gated);
  const proven = zeroLayers();
  const services: Record<string, number> = Object.fromEntries(SERVICE_VERDICTS.map((v) => [v, 0]));
  const property = { seen: 0, notSeen: 0, cannotTell: 0 };
  const dataChange = { proven: 0, unitOnly: 0, cannotTell: 0, mockOnly: 0, services };
  const unitOnly: string[] = [];
  const mockOnly: string[] = [];
  let [belowPlan, cannotTell, uncited, journeyFlags, slowFastChecks] = [0, 0, 0, 0, 0];
  for (const s of all) {
    if (s.layers) {
      for (const [layer, n] of Object.entries(s.layers.proven)) proven[layer] = (proven[layer] ?? 0) + n;
      belowPlan += s.layers.belowPlan.length;
      cannotTell += s.layers.cannotTell.length;
      uncited += s.layers.uncited.length;
    }
    if (s.property) {
      property.seen += s.property.seen.length;
      property.notSeen += s.property.notSeen.length;
      property.cannotTell += s.property.cannotTell.length;
    }
    if (s.data) {
      if (s.data.verdict === 'proven') dataChange.proven += 1;
      else if (s.data.verdict === 'unit-only') { dataChange.unitOnly += 1; if (s.id) unitOnly.push(s.id); }
      else dataChange.cannotTell += 1;
      if (s.data.services) {
        services[s.data.services.verdict] = (services[s.data.services.verdict] ?? 0) + 1;
        if (s.data.services.mockOnly) { dataChange.mockOnly += 1; if (s.id) mockOnly.push(s.id); }
      }
    }
    journeyFlags += s.journeyFlags;
    slowFastChecks += s.slowFastChecks;
  }
  return {
    jobs: all.length, noRecord: all.filter((s) => !s.layers).length, proven, belowPlan, cannotTell, uncited, property, dataChange,
    unitOnlyJobs: capped(unitOnly), mockOnlyJobs: capped(mockOnly), journeyFlags, slowFastChecks,
  };
}

/** `list` joined by commas, at most LAYER_SUMMARY_IDS, then "and N more". */
const shown = (list: readonly string[]): string => {
  const c = capped(list);
  return `${c.ids.join(', ')}${c.more ? ` and ${c.more} more` : ''}`;
};

/** `n` with the word, singular for 1. */
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * The `test layers:` line of status: what one job's records say of its tests by layer.
 * Requires: summary is what jobLayerSummary gave.
 * Ensures: null when no part has anything to show; otherwise `test layers: ` and, joined by `; `, in this order, each
 * part that has something: "proven <layer> <n>, ..." (the layers with a count, or "proven none"), "below plan <ids>",
 * "cannot tell <ids>", "no cited test <ids>", "property not seen <ids>", "data change <verdict>", "<n> journey trust
 * flag(s)", "<n> slow fast check(s)". Id lists stop at LAYER_SUMMARY_IDS with "and N more". The services verdict is
 * left to the `data services:` line (servicesProofLine), so it is not said twice.
 * Throws: never.
 */
export function layerSummaryLine(summary: JobLayerSummary): string | null {
  const parts: string[] = [];
  const l = summary.layers;
  if (l) {
    const proven = Object.entries(l.proven).filter(([, n]) => n > 0).map(([layer, n]) => `${layer} ${n}`);
    parts.push(proven.length ? `proven ${proven.join(', ')}` : 'proven none');
    if (l.belowPlan.length) parts.push(`below plan ${shown(l.belowPlan)}`);
    if (l.cannotTell.length) parts.push(`cannot tell ${shown(l.cannotTell)}`);
    if (l.uncited.length) parts.push(`no cited test ${shown(l.uncited)}`);
  }
  if (summary.property?.notSeen.length) parts.push(`property not seen ${shown(summary.property.notSeen)}`);
  if (summary.data) parts.push(`data change ${summary.data.verdict}`);
  if (summary.journeyFlags) parts.push(plural(summary.journeyFlags, 'journey trust flag', 'journey trust flags'));
  if (summary.slowFastChecks) parts.push(plural(summary.slowFastChecks, 'slow fast check', 'slow fast checks'));
  return parts.length ? `test layers: ${parts.join('; ')}` : null;
}
