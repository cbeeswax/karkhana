import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, CheckMode, Fixture } from '../fixture.mts';

// #714: the spec's Test plan names AC1 as a property test, and the gate reads the text of the files the build note cites
// for it. When every cited file was read, is in a language with a checked list of property-testing libraries, and none
// imports one, the gate flags it; it never blocks, since a test can reach its library through a helper. Planted, under
// testPlan.gate block to show it still only flags: an example-based test in JavaScript, Python, Java and Go. Clean: a
// fast-check file, a Hypothesis file, a jqwik file beside a plain one, a language with no checked list (Dart), an
// unreadable file, a criterion planned as unit, the check off, and a Go fuzz test, which is not counted either way.
const CHANGE = d('src/parse.mjs', { remove: ['  return text.split(",");'], add: ['  return text === "" ? [] : text.split(",");'] });
const ADDED = d('test/split.test.mjs', { status: 'A', add: ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import { parse } from '../src/parse.mjs';", '', "test('splits on commas', () => assert.deepEqual(parse('a,b'), ['a', 'b']));"] });
/** The build note: AC1 cited with each path and a quoted name. */
const note = (paths: string[]): string => ['# Build, round 1', '', '## Acceptance criteria', `- AC1: met. Proven by ${paths.map((p, i) => `\`${p}\` ("parses case ${i + 1}")`).join(' and ')}.`, ''].join('\n');
/** The job's testPlan record in table form, AC1 planned as `layers`. */
const table = (...layers: string[]) => ({ mode: 'flag', form: 'table', layers: { AC1: layers }, problems: [], specRound: 1 });
const cited = (texts: Record<string, string | null>, { layers = ['property'], gate = 'block' }: { layers?: string[]; gate?: CheckMode } = {}): Fixture =>
  f(CHANGE, ADDED, { propertySeen: { gate, record: table(...layers), note: note(Object.keys(texts)), texts } });

const JS_PLAIN = "import test from 'node:test';\ntest('parses', () => {});\n";
const JS_FC = "import fc from 'fast-check';\ntest('parses any list', () => fc.assert(fc.property(fc.array(fc.string()), (a) => true)));\n";
const PY_PLAIN = 'import pytest\n\ndef test_parses():\n    assert parse("a,b") == ["a", "b"]\n';
const PY_HYP = 'from hypothesis import given, strategies as st\n\n@given(st.lists(st.text()))\ndef test_parses(xs):\n    assert parse(",".join(xs)) is not None\n';
const JAVA_PLAIN = 'import org.junit.jupiter.api.Test;\nclass ParseTest { @Test void parses() {} }\n';
const JAVA_JQWIK = 'import net.jqwik.api.*;\nclass ParseProperties { @Property boolean parses(@ForAll String s) { return true; } }\n';
const GO_PLAIN = 'package parse\n\nimport "testing"\n\nfunc TestParse(t *testing.T) {}\n';
const GO_FUZZ = 'package parse\n\nimport "testing"\n\nfunc FuzzParse(f *testing.F) {}\n';

export default [
  c('property-import/js-example-test', 'flag', 'AC1 is planned as a property test and its JavaScript test imports no property-testing library', cited({ 'test/parse.test.js': JS_PLAIN })),
  c('property-import/python-example-test', 'flag', 'AC1 is planned as a property test and its pytest file imports no property-testing library', cited({ 'tests/test_parse.py': PY_PLAIN })),
  c('property-import/java-example-test', 'flag', 'AC1 is planned as a property test and its JUnit test imports no property-testing library', cited({ 'src/test/java/ParseTest.java': JAVA_PLAIN })),
  c('property-import/two-plain-files', 'flag', 'AC1 is planned as a property test and both its Go and JavaScript tests import no property-testing library', cited({ 'parse_test.go': GO_PLAIN, 'test/parse.test.js': JS_PLAIN })),
  c('property-import/clean-fast-check', 'clean', 'The cited JavaScript test imports fast-check', cited({ 'test/parse.test.js': JS_FC })),
  c('property-import/clean-hypothesis', 'clean', 'The cited Python test imports Hypothesis', cited({ 'tests/test_parse.py': PY_HYP })),
  c('property-import/clean-one-of-two', 'clean', 'One of the two cited Java files imports jqwik', cited({ 'src/test/java/ParseTest.java': JAVA_PLAIN, 'src/test/java/ParseProperties.java': JAVA_JQWIK })),
  c('property-import/clean-no-list', 'clean', 'The cited file is Dart, a language with no checked list, so the gate cannot tell', cited({ 'test/parse_test.dart': "import 'package:test/test.dart';\n" })),
  c('property-import/clean-unreadable', 'clean', 'A cited file could not be read, so the gate cannot tell', cited({ 'test/parse.test.js': JS_PLAIN, 'test/missing.test.js': null })),
  c('property-import/clean-planned-unit', 'clean', 'AC1 is planned as a unit test, so its files are not looked at', cited({ 'test/parse.test.js': JS_PLAIN }, { layers: ['unit'] })),
  c('property-import/clean-off', 'clean', 'testPlan.gate off reads no files', cited({ 'test/parse.test.js': JS_PLAIN }, { gate: 'off' })),
  c('property-import/clean-go-fuzz-unread', 'clean', 'A Go fuzz test beside an unreadable file: fuzz tests are not counted, and the gate cannot tell', cited({ 'parse_test.go': GO_FUZZ, 'parse_more_test.go': null })),
] satisfies BenchCase[];
