// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// Services behind a data change's proof (#721): decideRealServices (#712) reads a cited test's layer from its path, and
// withServices (#713) starts the services main's config declares around the checks. This module ties the two for a job
// whose diff touches a data path: were main's declared services up, every one ready, while the checks that hold the
// cited integration tests ran, and did those checks pass? The gate knows the services were up around the check
// commands, not that a given test file talked to them. A project may also list plain strings in `services.mocks` that
// mark a mock of a service it controls; a data-path job whose every cited integration test file holds one is flagged
// "mock only". Plain substring match, no pattern from config is compiled. A mock in a helper file is not seen. It only
// flags: it never fails the gate under any mode. No file system here: the gate command reads the files and passes their
// text. Not in the kernel: the CLI calls it, and the gate record takes its entry through withServicesProof.
import { LINE_BREAKERS } from '../base.mts';
import { criterionTests } from '../evidence.mts';
import { isCount, isOneOf, isPlain, stringList } from '../values.mts';
import type { DetectedSloppy } from '../spend/index.mts';
import { citedLayerOf } from './cited-layers.mts';
import { serviceRunPlan } from './service-run.mts';
import type { RealServicesCheck } from './real-services.mts';
import type { TestLayer } from './test-layers.mts';

/** The bounds: the first 200 KB of each cited file is read; `services.mocks` holds at most 20 strings of 1 to 80 characters. */
export const SERVICES_PROOF_LIMITS = Object.freeze({ bytes: 200 * 1024, mocks: 20, mockChars: 80 });

/** Whether the cited integration tests ran with main's declared services up, as far as the gate can tell. */
export type ServicesProofVerdict = 'with-services' | 'no-services' | 'services-not-up' | 'cannot-tell';
const VERDICTS: readonly ServicesProofVerdict[] = ['with-services', 'no-services', 'services-not-up', 'cannot-tell'];

/** The gate record's `dataChange.services` entry: the verdict, how many cited integration test files there were, and how many hold a mock pattern. */
export interface ServicesProofRecord {
  verdict: ServicesProofVerdict;
  mocked: number;
  files: number;
}

/** The check's verdict: the gate file lines it adds under "Data changes", the record entry and the sloppy work. */
export interface ServicesProofCheck {
  record: ServicesProofRecord | null;
  lines: string[];
  /** `gate-data-mock-only` once, its detail the count of mocked files, when every cited integration test file is mocked; else []. */
  sloppy: DetectedSloppy[];
}

// The layers decideRealServices counts as run against the real service, as far as a path can say.
const REAL_LAYERS: readonly TestLayer[] = ['integration', 'journey', 'model'];
const MAX_SHOWN = 5;
const oneLine = (v: unknown): string => String(v).replace(LINE_BREAKERS, ' ');
const listed = (items: readonly string[]): string => items.slice(0, MAX_SHOWN).map(oneLine).join(', ') + (items.length > MAX_SHOWN ? `, and ${items.length - MAX_SHOWN} more` : '');
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * What is wrong with `services.mocks`, as sentences.
 * Requires: nothing; any value is read.
 * Ensures: [] when mocks is undefined or a list of at most 20 strings, each 1 to 80 characters with no line break;
 * otherwise one sentence naming the rule. Never throws.
 */
export function serviceMocksProblems(mocks: unknown): string[] {
  if (mocks === undefined) return [];
  const L = SERVICES_PROOF_LIMITS;
  if (!Array.isArray(mocks)) return [`services.mocks must be a list of at most ${L.mocks} plain strings that mark a mock of a service, each 1 to ${L.mockChars} characters.`];
  const list: readonly unknown[] = mocks;
  const problems: string[] = [];
  if (list.length > L.mocks) problems.push(`services.mocks lists ${list.length} patterns: at most ${L.mocks}.`);
  const bad = list.filter((m) => typeof m !== 'string' || m.length < 1 || m.length > L.mockChars || new RegExp(LINE_BREAKERS.source).test(m)).length;
  if (bad) problems.push(`services.mocks holds ${plural(bad, 'entry', 'entries')} that ${bad === 1 ? 'is' : 'are'} not a plain string of 1 to ${L.mockChars} characters on one line.`);
  return problems;
}

/** Main's mock patterns: the well-formed strings of cfg.services.mocks, at most 20. */
function mockPatterns(cfg: unknown): string[] {
  const raw = isPlain(cfg) && isPlain(cfg.services) ? cfg.services.mocks : undefined;
  return stringList(raw).filter((m) => m.length >= 1 && m.length <= SERVICES_PROOF_LIMITS.mockChars).slice(0, SERVICES_PROOF_LIMITS.mocks);
}

/** Does the check apply: a data change verdict other than not-applicable with a record, and not the base check at merge time? */
function applies(input: unknown): input is Record<string, unknown> & { dataChange: Record<string, unknown> } {
  return isPlain(input) && input.merging !== true && isPlain(input.dataChange) && input.dataChange.verdict !== 'not-applicable' && isPlain(input.dataChange.record);
}

/** The cited test paths whose declared layer is integration, journey or model, each once, in note order. */
function realCited(note: unknown, cfg: unknown): string[] {
  const cited = [...new Set([...criterionTests(note).values()].flat().map((t) => t.path))];
  return cited.filter((path) => citedLayerOf(path, cfg).some((l) => REAL_LAYERS.includes(l)));
}

/**
 * The cited test files the check needs the text of: each cited path declared as integration, journey or model, once.
 * Requires: input is `{ dataChange, note, merging }` as decideServicesProof takes it; cfg is main's config.
 * Ensures: [] when the check does not apply (decideServicesProof) and when main declares no mock pattern; paths as the
 * note writes them, in note order. Pure; never throws.
 */
export function servicesProofFiles(input: unknown, cfg: unknown): string[] {
  try {
    if (!applies(input) || !mockPatterns(cfg).length) return [];
    return realCited(input.note, cfg);
  } catch {
    return [];
  }
}

/**
 * For a job whose data change check (#712) applies, whether its cited integration tests ran with main's declared
 * services up, and whether every one of their files holds a mock pattern of main's `services.mocks`.
 * Requires: input is `{ dataChange, note, run, checksPassed, texts, merging }`: dataChange is decideRealServices'
 * verdict for this gate run, note the build note's text, run the services run the checks ran inside (withServices) or
 * null when they did not run inside one, checksPassed true when main's checks ran and all passed, texts each cited
 * path's text or null when it could not be read (a path left out counts as unreadable), merging true for the base check
 * at merge time; cfg is main's config.
 * Ensures: nothing (no record, lines or sloppy work) when the data change verdict is not-applicable or has no record
 * (so also under services.mode off), and at merge time. Otherwise, over the cited tests declared as integration,
 * journey or model: `no-services` when main declares no `services.run`; `services-not-up` when it declares some and
 * the run is missing, a service failed, or a declared service is not among the ready ones; `cannot-tell` when no cited
 * test is of those layers, or main's checks did not all pass; `with-services` for the rest. A file is mocked when its
 * text holds one of the patterns as a plain substring; when there is at least one such file and every one is mocked,
 * a "mock only" line and one `gate-data-mock-only` item whose detail counts the files. It never fails the gate. Pure;
 * never throws.
 */
export function decideServicesProof(input: unknown, cfg: unknown): ServicesProofCheck {
  const none: ServicesProofCheck = { record: null, lines: [], sloppy: [] };
  try {
    if (!applies(input)) return none;
    const files = realCited(input.note, cfg);
    const patterns = mockPatterns(cfg);
    const texts = isPlain(input.texts) ? input.texts : {};
    const mockedFiles = patterns.length ? files.filter((path) => {
      const text: unknown = Object.hasOwn(texts, path) ? texts[path] : null;
      return typeof text === 'string' && patterns.some((p) => text.includes(p));
    }) : [];
    const declaredRaw = isPlain(cfg) && isPlain(cfg.services) ? cfg.services.run : undefined;
    const declared = Array.isArray(declaredRaw) && declaredRaw.length > 0;
    const planned = serviceRunPlan(cfg).start.map((s) => s.name);
    const run = isPlain(input.run) ? input.run : null;
    const ready = run && Array.isArray(run.ready) ? run.ready.filter(isPlain).map((r) => String(r.name)) : [];
    const notUp = planned.filter((n) => !ready.includes(n));
    let verdict: ServicesProofVerdict;
    let line: string;
    if (!declared) {
      verdict = 'no-services';
      line = "Services: main's config declares no `services.run`, so the gate started none; whether a cited test reached a real service is not known.";
    } else if (!run || run.failed || !planned.length || notUp.length) {
      verdict = 'services-not-up';
      line = `Services: \`services.run\` declares services, but ${notUp.length ? listed(notUp) : 'they'} did not get ready, so the cited tests did not run with them up.`;
    } else if (!files.length) {
      verdict = 'cannot-tell';
      line = 'Services: could not tell whether a cited test ran with the services up: no cited test is in a path declared as integration, journey or model.';
    } else if (input.checksPassed !== true) {
      verdict = 'cannot-tell';
      line = `Services: ${listed(planned)} ${planned.length === 1 ? 'was' : 'were'} up around the checks, but the checks did not all pass, so the gate cannot tell whether the cited integration tests ran with them.`;
    } else {
      verdict = 'with-services';
      line = `Services: the checks ran and passed with every service in \`services.run\` up (${listed(planned)}), so the cited integration tests (${listed(files)}) ran with them up as far as the gate can tell. It knows the services were up around the check commands, not that a test used them.`;
    }
    const mockOnly = files.length > 0 && mockedFiles.length === files.length;
    const lines = [line];
    if (mockOnly) {
      lines.push(`Mock only: every cited integration test file (${listed(mockedFiles)}) holds a mock pattern from \`services.mocks\`. Warning, not blocking under any services.mode. Reviewers: judge whether the data change is proven against the real service.`);
    }
    return {
      record: { verdict, mocked: mockedFiles.length, files: files.length },
      lines,
      // A stored detail cannot hold a path (sloppy-work.mts), so it counts the files; the gate file names them.
      sloppy: mockOnly ? [{ kind: 'gate-data-mock-only', detail: plural(mockedFiles.length, 'mocked test file', 'mocked test files') }] : [],
    };
  } catch {
    return none;
  }
}

/**
 * The data change check with the services check added: its lines under the "Data changes" section, its entry in the
 * record as `services`, and its sloppy work after the data change check's.
 * Requires: dataChange is decideRealServices' verdict and proof decideServicesProof's, for the same gate run.
 * Ensures: `dataChange` itself when the proof has no record; `pass` and `reason` are never changed, so the services
 * check cannot fail the gate. Pure; never throws.
 */
export function withServicesProof(dataChange: RealServicesCheck, proof: ServicesProofCheck): RealServicesCheck {
  if (!proof.record) return dataChange;
  const section = dataChange.section === null ? null : `${dataChange.section}\n\n${proof.lines.join('\n')}`;
  const record = dataChange.record ? { ...dataChange.record, services: proof.record } : dataChange.record;
  return { ...dataChange, section, record, sloppy: [...dataChange.sloppy, ...proof.sloppy] };
}

/**
 * The `data services:` line of status: the services verdict the job's last gate recorded for its data change, the
 * cited integration test files and how many hold a mock pattern.
 * Requires: nothing; lastGate is read as a job's lastGate record.
 * Ensures: null without a well-formed `dataChange.services` entry; otherwise one line such as
 * "data services: with-services, 2 cited integration test files, 2 mocked (mock only)". Pure; never throws.
 */
export function servicesProofLine(lastGate: unknown): string | null {
  try {
    const s = isPlain(lastGate) && isPlain(lastGate.dataChange) ? lastGate.dataChange.services : undefined;
    if (!isPlain(s) || !isOneOf(VERDICTS, s.verdict) || !isCount(s.files) || !isCount(s.mocked)) return null;
    const mocked = s.mocked ? `, ${s.mocked} mocked${s.mocked === s.files ? ' (mock only)' : ''}` : '';
    return `data services: ${s.verdict}, ${plural(s.files, 'cited integration test file', 'cited integration test files')}${mocked}`;
  } catch {
    return null;
  }
}
