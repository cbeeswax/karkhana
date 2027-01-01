// Part of factory/lib/core.mts, split by area. Callers import from core.mts, not from here.
//
// Property tests seen (#714): a criterion the spec's Test plan names as `property` can be cited with an ordinary example
// test, and a test's path alone cannot show it (#709). The gate looks at the text of the cited test files and asks
// whether any imports a property-testing library it knows for the file's language. The list is checked against each
// library's own documentation or official repository (docs/research/property-test-libraries.md keeps the sources); a language
// with no checked list is "cannot tell", never "not seen". It only flags: a property test can reach its library through a
// helper file, so a criterion "not seen" is never a reason to fail the gate. No file system here: the gate command reads
// the files and passes their text. Not in the kernel: the CLI calls it, and the gate run takes only its verdict.
import { LINE_BREAKERS } from '../base.mts';
import { criterionTests } from '../evidence.mts';
import { languageOf } from '../languages.mts';
import { isPlain } from '../values.mts';
import type { DetectedSloppy } from '../spend/index.mts';
import { CITED_LAYERS_HEAD, citedLayersMode } from './cited-layers.mts';
import type { CitedLayersCheck } from './cited-layers.mts';

/** One property-testing library: its name, the substrings that show a file uses it, and the page they were checked on. */
export interface PropertyLibrary {
  name: string;
  match: readonly string[];
  source: string;
}

/** The most of each cited file the gate reads: an import sits near the top, so the first 200 KB is enough. */
export const PROPERTY_LIMITS = Object.freeze({ bytes: 200 * 1024 });

const lib = (name: string, match: readonly string[], source: string): PropertyLibrary => Object.freeze({ name, match: Object.freeze([...match]), source });

// Shared by JavaScript and TypeScript: the quoted module specifier, so the bare word in a comment does not count.
const JS_LIBS = [
  lib('fast-check', ["'fast-check'", '"fast-check"'], 'https://fast-check.dev/docs/introduction/getting-started/'),
  lib('@fast-check/vitest', ['@fast-check/vitest'], 'https://fast-check.dev/docs/ecosystem/'),
  lib('@fast-check/jest', ['@fast-check/jest'], 'https://fast-check.dev/docs/ecosystem/'),
  lib('@fast-check/ava', ['@fast-check/ava'], 'https://fast-check.dev/docs/ecosystem/'),
];
const JQWIK = lib('jqwik', ['import net.jqwik.'], 'https://jqwik.net/docs/current/user-guide.html');
const FSCHECK_RUNNERS = [
  lib('FsCheck.Xunit', ['FsCheck.Xunit'], 'https://fscheck.github.io/FsCheck/RunningTests.html'),
  lib('FsCheck.NUnit', ['FsCheck.NUnit'], 'https://fscheck.github.io/FsCheck/RunningTests.html'),
];

/**
 * The checked property-testing libraries per language id of LANGUAGES. Left out, as no official page shows the text a
 * file would hold: Hedgehog (.NET), FsCheck.Fluent, Kotest's `io.kotest.property` package, a bare `import hypothesis`,
 * `require 'prop_check'`, jsverify, and RapidCheck's Catch and Boost headers. Go's native fuzz tests (`func FuzzXxx(f
 * *testing.F)`) are not counted as property tests: whether they should be is not decided.
 */
export const PROPERTY_LIBRARIES: Readonly<Record<string, readonly PropertyLibrary[]>> = Object.freeze({
  javascript: JS_LIBS,
  typescript: JS_LIBS,
  python: [lib('Hypothesis', ['from hypothesis import', 'from hypothesis.'], 'https://hypothesis.readthedocs.io/en/latest/quickstart.html')],
  csharp: [
    lib('FsCheck', ['using FsCheck;'], 'https://fscheck.github.io/FsCheck/QuickStart.html'),
    ...FSCHECK_RUNNERS,
    // The README shows no using line; this one is from the official repository's own tests (Tests/CheckTests.cs).
    lib('CsCheck', ['using CsCheck;'], 'https://github.com/AnthonyLloyd/CsCheck'),
  ],
  fsharp: [lib('FsCheck', ['open FsCheck'], 'https://fscheck.github.io/FsCheck/QuickStart.html'), ...FSCHECK_RUNNERS],
  java: [JQWIK, lib('junit-quickcheck', ['import com.pholser.junit.quickcheck'], 'https://github.com/pholser/junit-quickcheck')],
  kotlin: [JQWIK],
  go: [
    lib('testing/quick', ['"testing/quick"'], 'https://pkg.go.dev/testing/quick'),
    lib('rapid', ['"pgregory.net/rapid"'], 'https://pkg.go.dev/pgregory.net/rapid'),
    lib('gopter', ['"github.com/leanovate/gopter'], 'https://pkg.go.dev/github.com/leanovate/gopter'),
  ],
  rust: [
    lib('proptest', ['use proptest::', 'proptest!'], 'https://proptest-rs.github.io/proptest/proptest/getting-started.html'),
    lib('quickcheck', ['use quickcheck::', 'use quickcheck_macros::', '#[quickcheck]', 'quickcheck!'], 'https://github.com/BurntSushi/quickcheck'),
  ],
  scala: [lib('ScalaCheck', ['import org.scalacheck'], 'https://github.com/typelevel/scalacheck/blob/main/doc/UserGuide.md')],
  php: [lib('Eris', ['use Eris\\', 'Eris\\TestTrait'], 'https://github.com/giorgiosironi/eris')],
  ruby: [lib('prop_check', ['PropCheck'], 'https://github.com/Qqwy/ruby-prop_check')],
  swift: [lib('SwiftCheck', ['import SwiftCheck'], 'https://github.com/typelift/SwiftCheck')],
  cpp: [lib('RapidCheck', ['#include <rapidcheck.h>', '#include <rapidcheck/', 'RC_GTEST_PROP'], 'https://github.com/emil-e/rapidcheck')],
  haskell: [lib('QuickCheck', ['import Test.QuickCheck'], 'https://hackage.haskell.org/package/QuickCheck/docs/Test-QuickCheck.html')],
  elixir: [lib('StreamData', ['use ExUnitProperties'], 'https://hexdocs.pm/stream_data/ExUnitProperties.html')],
  erlang: [lib('PropEr', ['proper/include/proper.hrl'], 'https://proper-testing.github.io/tutorials/PropEr_introduction_to_Property-Based_Testing.html')],
  clojure: [lib('test.check', ['clojure.test.check'], 'https://github.com/clojure/test.check/blob/master/doc/intro.md')],
  ocaml: [lib('QCheck', ['QCheck.', 'QCheck2.'], 'https://github.com/c-cube/qcheck')],
});

/** What the check says of a cited file or a criterion: a known library is imported, none is, or it cannot tell. */
export type PropertySeenVerdict = 'seen' | 'not-seen' | 'cannot-tell';

/** One criterion planned as `property`: its cited files with each one's verdict, and its own verdict. */
export interface PropertySeenRow {
  id: string;
  files: { path: string; verdict: PropertySeenVerdict }[];
  verdict: PropertySeenVerdict;
}

/** The gate record's `testLayers.property` entry: the criteria planned as `property`, by verdict. */
export interface PropertySeenRecord {
  seen: string[];
  notSeen: string[];
  cannotTell: string[];
}

/** The check's verdict: the rows, the gate file lines for criteria not seen, the record and the sloppy work. */
export interface PropertySeenCheck {
  rows: PropertySeenRow[];
  lines: string[];
  record: PropertySeenRecord | null;
  /** `gate-property-not-seen` once, with the criterion ids, when a criterion is not seen; else []. */
  sloppy: DetectedSloppy[];
}

const MAX_IDS = 5;
const oneLine = (v: unknown): string => String(v).replace(LINE_BREAKERS, ' ');

/**
 * One cited file's verdict from its path and text.
 * Requires: nothing; any value is read (text null or a non-string for a file that could not be read).
 * Ensures: `seen` when the file's language has a list and the text holds one of its match strings; `not-seen` when it
 * has a list and the text holds none; `cannot-tell` for an unreadable file, a path no language row knows, and a language
 * with no list. Pure; never throws.
 */
export function propertyFileVerdict(path: unknown, text: unknown): PropertySeenVerdict {
  const id = languageOf(path)?.id;
  const libs = id !== undefined && Object.hasOwn(PROPERTY_LIBRARIES, id) ? PROPERTY_LIBRARIES[id] : undefined;
  if (!libs || typeof text !== 'string') return 'cannot-tell';
  return libs.some((l) => l.match.some((m) => text.includes(m))) ? 'seen' : 'not-seen';
}

/** Is criterion `id` planned as `property` in a job.testPlan record's layers? */
function plannedProperty(layers: Record<string, unknown>, id: string): boolean {
  const list: unknown = Object.hasOwn(layers, id) ? layers[id] : undefined;
  return Array.isArray(list) && list.includes('property');
}

/** The criteria planned as `property` with the paths the note cites for each, each path once; [] when there is nothing to look at. */
function plannedCitations(input: unknown): { id: string; paths: string[] }[] {
  if (!isPlain(input)) return [];
  const plan = input.record;
  if (!isPlain(plan) || plan.form !== 'table' || !isPlain(plan.layers)) return [];
  const layers = plan.layers;
  const out: { id: string; paths: string[] }[] = [];
  for (const [id, quoted] of criterionTests(input.note)) {
    if (quoted.length && plannedProperty(layers, id)) out.push({ id, paths: [...new Set(quoted.map((q) => q.path))] });
  }
  return out;
}

/**
 * The cited test files the check needs the text of: each path the build note cites for a criterion planned as
 * `property`, once.
 * Requires: input is `{ record, note }` as decidePropertySeen takes it; cfg is main's config.
 * Ensures: [] under `testPlan.gate` off, at merge time (`merging` true), and when no such criterion is cited; paths as
 * the note writes them, in note order. Pure; never throws.
 */
export function propertyCitedFiles(input: unknown, cfg: unknown): string[] {
  try {
    if (citedLayersMode(cfg) === 'off' || (isPlain(input) && input.merging === true)) return [];
    return [...new Set(plannedCitations(input).flatMap((c) => c.paths))];
  } catch {
    return [];
  }
}

/** The stored detail for the sloppy record: the criterion ids, at most MAX_IDS, in the characters a detail may hold. */
function detailOf(ids: readonly string[]): string {
  const shown = ids.slice(0, MAX_IDS).map((id) => id.replace(/[^A-Za-z0-9._:-]/g, '-'));
  const text = shown.join(', ') + (ids.length > MAX_IDS ? `, and ${ids.length - MAX_IDS} more` : '');
  return text.slice(0, 80).replace(/[ ,]+$/, '');
}

/**
 * The check at the gate: for each criterion the spec's Test plan names as `property`, whether its cited test files
 * import a property-testing library known for their language.
 * Requires: input is `{ record, note, texts, merging }`: record is job.testPlan as the job keeps it, note the build
 * note's text, texts each cited path's text (a string) or null when it could not be read (a path left out counts as
 * unreadable), merging true for the base check at merge time; cfg is main's config.
 * Ensures: nothing (no rows, lines, record or sloppy work) under `testPlan.gate` off, at merge time, for a job without a
 * table-form test plan, and when no criterion planned as `property` quotes a test. Otherwise one row per such criterion:
 * `seen` when any cited file matches, `not-seen` when every cited file was read, is in a language with a list and none
 * matches, `cannot-tell` for the rest. One line per criterion not seen and one `gate-property-not-seen` sloppy item
 * naming them. It never fails the gate, under any mode. Pure; never throws.
 */
export function decidePropertySeen(input: unknown, cfg: unknown): PropertySeenCheck {
  const none: PropertySeenCheck = { rows: [], lines: [], record: null, sloppy: [] };
  try {
    if (citedLayersMode(cfg) === 'off' || !isPlain(input) || input.merging === true) return none;
    const texts = isPlain(input.texts) ? input.texts : {};
    const textOf = (path: string): unknown => (Object.hasOwn(texts, path) ? texts[path] : null);
    const rows: PropertySeenRow[] = plannedCitations(input).map(({ id, paths }) => {
      const files = paths.map((path) => ({ path, verdict: propertyFileVerdict(path, textOf(path)) }));
      const verdict: PropertySeenVerdict = files.some((f) => f.verdict === 'seen') ? 'seen'
        : files.length && files.every((f) => f.verdict === 'not-seen') ? 'not-seen' : 'cannot-tell';
      return { id, files, verdict };
    });
    if (!rows.length) return none;
    const ids = (v: PropertySeenVerdict): string[] => rows.filter((r) => r.verdict === v).map((r) => r.id);
    const notSeen = ids('not-seen');
    const lines = notSeen.length ? [
      ...notSeen.map((id) => `${oneLine(id)} is planned as a property test; none of its cited test files imports a property-testing library the factory knows for its language.`),
      'Not blocking under any testPlan.gate mode: a property test can reach its library through a helper file. Reviewers: judge each one.',
    ] : [];
    return {
      rows, lines,
      record: { seen: ids('seen'), notSeen, cannotTell: ids('cannot-tell') },
      sloppy: notSeen.length ? [{ kind: 'gate-property-not-seen', detail: detailOf(notSeen) }] : [],
    };
  } catch {
    return none;
  }
}

/**
 * The cited layers check with the property check added: its lines under the "Test layers" section (the section starts
 * with them when the layers check had none), its record as `property` in the layers record, its sloppy work after the
 * layers check's.
 * Requires: layers is decideCitedLayers' verdict and property decidePropertySeen's, for the same gate run.
 * Ensures: `layers` itself when the property check has no rows; `pass`, `reason` and `rows` are never changed, so the
 * property check cannot fail the gate. Pure; never throws.
 */
export function withPropertySeen(layers: CitedLayersCheck, property: PropertySeenCheck): CitedLayersCheck {
  if (!property.rows.length) return layers;
  const section = property.lines.length ? `${layers.section ?? CITED_LAYERS_HEAD}\n\n${property.lines.join('\n')}` : layers.section;
  const record = layers.record && property.record ? { ...layers.record, property: property.record } : layers.record;
  return { ...layers, section, record, sloppy: [...layers.sloppy, ...property.sloppy] };
}
