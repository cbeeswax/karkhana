// Tests of factory/lib/core/spec/property-libs.mts: the gate flags a criterion planned as a property test whose cited
// test files import no property-testing library known for their language (#714).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CITED_LAYERS_HEAD,
  DEFAULT_CONFIG,
  LANGUAGES,
  PROPERTY_LIBRARIES,
  PROPERTY_LIMITS,
  decideCitedLayers,
  decidePropertySeen,
  propertyCitedFiles,
  propertyFileVerdict,
  withPropertySeen,
} from '../factory/lib/core.mts';

// One file per language with a list: a path, a text that imports a listed library, and an ordinary test that does not.
const PER_LANGUAGE: Record<string, [string, string, string]> = {
  javascript: ['test/sum.test.js', "import fc from 'fast-check';\ntest('sum', () => fc.assert(fc.property(fc.integer(), (n) => n + 0 === n)));", "import test from 'node:test';\ntest('sum', () => {});"],
  typescript: ['test/sum.test.ts', "import { test, fc } from '@fast-check/vitest';\ntest.prop([fc.integer()])('sum', (n) => n + 0 === n);", "import { test } from 'vitest';\n// fast-check is not used here\ntest('sum', () => {});"],
  python: ['tests/test_sum.py', 'from hypothesis import given, strategies as st\n@given(st.integers())\ndef test_sum(n): assert n + 0 == n', 'import pytest\ndef test_sum(): assert 1 + 0 == 1'],
  csharp: ['tests/SumTests.cs', 'using FsCheck;\nusing FsCheck.Xunit;\npublic class SumTests { [Property] public bool Zero(int n) => n + 0 == n; }', 'using Xunit;\npublic class SumTests { [Fact] public void Zero() {} }'],
  fsharp: ['tests/SumTests.fs', 'module SumTests\nopen FsCheck\nlet ``zero`` (n: int) = n + 0 = n', 'module SumTests\nopen Xunit\n[<Fact>] let ``zero`` () = ()'],
  java: ['src/test/java/SumTest.java', 'import net.jqwik.api.*;\nclass SumTest { @Property boolean zero(@ForAll int n) { return n + 0 == n; } }', 'import org.junit.jupiter.api.Test;\nclass SumTest { @Test void zero() {} }'],
  kotlin: ['src/test/kotlin/SumTest.kt', 'import net.jqwik.api.*\nclass SumTest { @Property fun zero(@ForAll n: Int) = n + 0 == n }', 'import kotlin.test.Test\nclass SumTest { @Test fun zero() {} }'],
  go: ['sum_test.go', 'package sum\nimport (\n\t"testing"\n\t"pgregory.net/rapid"\n)\nfunc TestZero(t *testing.T) { rapid.Check(t, func(t *rapid.T) {}) }', 'package sum\nimport "testing"\nfunc TestZero(t *testing.T) {}'],
  rust: ['tests/sum.rs', 'use proptest::prelude::*;\nproptest! { #[test] fn zero(n in 0i32..100) { prop_assert_eq!(n + 0, n); } }', '#[test]\nfn zero() { assert_eq!(1 + 0, 1); }'],
  scala: ['src/test/scala/SumSpec.scala', 'import org.scalacheck.Prop.forAll\nobject SumSpec { val zero = forAll { (n: Int) => n + 0 == n } }', 'import munit.FunSuite\nclass SumSpec extends FunSuite { test("zero") {} }'],
  php: ['tests/SumTest.php', '<?php\nuse Eris\\Generators;\nclass SumTest extends TestCase { use \\Eris\\TestTrait; }', '<?php\nuse PHPUnit\\Framework\\TestCase;\nclass SumTest extends TestCase {}'],
  ruby: ['spec/sum_spec.rb', "G = PropCheck::Generators\nPropCheck.forall(G.integer) { |n| n + 0 == n }", "require 'rspec'\ndescribe 'sum' do it('adds') { } end"],
  swift: ['Tests/SumTests.swift', 'import SwiftCheck\nimport XCTest\nclass SumTests: XCTestCase {}', 'import XCTest\nclass SumTests: XCTestCase {}'],
  cpp: ['test/sum_test.cpp', '#include <rapidcheck/gtest.h>\nRC_GTEST_PROP(Sum, Zero, (int n)) { RC_ASSERT(n + 0 == n); }', '#include <gtest/gtest.h>\nTEST(Sum, Zero) {}'],
  haskell: ['test/Spec.hs', 'import Test.QuickCheck\nprop_zero n = n + 0 == (n :: Int)', 'import Test.Hspec\nmain = hspec $ pure ()'],
  elixir: ['test/sum_test.exs', 'defmodule SumTest do\n  use ExUnit.Case\n  use ExUnitProperties\nend', 'defmodule SumTest do\n  use ExUnit.Case\nend'],
  erlang: ['test/sum_tests.erl', '-module(sum_tests).\n-include_lib("proper/include/proper.hrl").', '-module(sum_tests).\n-include_lib("eunit/include/eunit.hrl").'],
  clojure: ['test/sum_test.clj', "(ns sum-test (:require [clojure.test.check :as tc] [clojure.test.check.generators :as gen]))", '(ns sum-test (:require [clojure.test :refer :all]))'],
  ocaml: ['test/test_sum.ml', 'let t = QCheck.Test.make ~count:1000 ~name:"zero" QCheck.int (fun n -> n + 0 = n)', 'let () = Alcotest.run "sum" []'],
};

const cfgOf = (gate = 'flag') => ({ ...DEFAULT_CONFIG, testPlan: { ...DEFAULT_CONFIG.testPlan, gate } });
const planOf = (layers: Record<string, unknown>) => ({ mode: 'flag', form: 'table', layers, problems: [], specRound: 1 });
const note = (...items: string[]): string => ['# Build, round 1', '', '## Acceptance criteria', ...items, ''].join('\n');
const item = (id: string, ...paths: string[]): string => `- ${id}: met. Proven by ${paths.map((p, i) => `\`${p}\` ("${id} test ${i + 1}")`).join(' and ')}.`;
const PROP = "import fc from 'fast-check';\n";
const PLAIN = "import test from 'node:test';\n";

test('PROPERTY_LIBRARIES: every key is a language id, every library names match strings and an https source', () => {
  const ids = new Set(LANGUAGES.map((l) => l.id));
  assert.deepEqual(Object.keys(PROPERTY_LIBRARIES).sort(), Object.keys(PER_LANGUAGE).sort());
  for (const [id, libs] of Object.entries(PROPERTY_LIBRARIES)) {
    assert.ok(ids.has(id), id);
    assert.ok(libs.length > 0, id);
    for (const l of libs) {
      assert.ok(l.name && l.match.length && l.match.every((m) => m.length >= 5), `${id} ${l.name}: match strings are specific`);
      assert.match(l.source, /^https:\/\//, `${id} ${l.name}`);
    }
  }
  assert.equal(PROPERTY_LIMITS.bytes, 200 * 1024);
  assert.deepEqual(PROPERTY_LIBRARIES.kotlin?.map((l) => l.name), ['jqwik'], 'Kotest is left out until its import is seen in its docs');
  assert.equal(Object.values(PROPERTY_LIBRARIES).flat().some((l) => /hedgehog/i.test(l.name)), false, 'Hedgehog is left out');
});

test('propertyFileVerdict: per language, a file importing a listed library is seen and an ordinary test is not', () => {
  for (const [id, [path, withLib, without]] of Object.entries(PER_LANGUAGE)) {
    assert.equal(propertyFileVerdict(path, withLib), 'seen', `${id} with a library`);
    assert.equal(propertyFileVerdict(path, without), 'not-seen', `${id} without one`);
  }
});

test('propertyFileVerdict: the libraries beside the first in each list, and text that only looks like one', () => {
  const seen: [string, string][] = [
    ['a.test.js', 'const fc = require("fast-check");'], ['a.test.js', "import { testProp } from '@fast-check/ava';"],
    ['a.test.ts', "import { test, fc } from '@fast-check/jest';"], ['test_a.py', 'from hypothesis.strategies import lists'],
    ['ATests.cs', 'using CsCheck;'], ['ATests.cs', 'using FsCheck.Xunit;'], ['ATests.fs', 'open FsCheck.NUnit'],
    ['ATest.java', 'import com.pholser.junit.quickcheck.Property;'], ['a_test.go', 'import "testing/quick"'],
    ['a_test.go', 'import "github.com/leanovate/gopter/gen"'], ['a.rs', 'use quickcheck_macros::quickcheck;\n#[quickcheck]\nfn f() {}'],
    ['a_test.cc', '#include <rapidcheck.h>'], ['a.ml', 'QCheck2.Test.make'],
  ];
  for (const [path, text] of seen) assert.equal(propertyFileVerdict(path, text), 'seen', `${path}: ${text}`);
  const notSeen: [string, string][] = [
    ['a.test.js', '// we could use fast-check here'], ['test_a.py', 'import hypothesis_helpers'], ['a_test.go', 'func FuzzSum(f *testing.F) {}'],
    ['ATest.kt', 'import io.kotest.property.checkAll'], ['ATests.cs', 'using Hedgehog;'],
  ];
  for (const [path, text] of notSeen) assert.equal(propertyFileVerdict(path, text), 'not-seen', `${path}: ${text}`);
});

test('propertyFileVerdict: cannot tell for an unreadable file, a language with no list and an unknown extension', () => {
  assert.equal(propertyFileVerdict('test/a.test.js', null), 'cannot-tell');
  assert.equal(propertyFileVerdict('test/a.test.js', undefined), 'cannot-tell');
  assert.equal(propertyFileVerdict('test/a.test.js', 42), 'cannot-tell');
  for (const path of ['test/a_test.dart', 'test/a_test.c', 'spec/a.groovy', 'test/a.bats', 'test/a.txt', 'Makefile', 'types/a.d.ts']) {
    assert.equal(propertyFileVerdict(path, PROP), 'cannot-tell', path);
  }
  for (const v of [null, 42, {}, ['a.test.js']]) assert.equal(propertyFileVerdict(v, PROP), 'cannot-tell');
});

test('decidePropertySeen: seen, not-seen and cannot-tell per criterion planned as property, and nothing for other criteria', () => {
  const texts = { 'test/a.test.js': PROP, 'test/b.test.js': PLAIN, 'test/c.test.js': PLAIN, 'test/d_test.dart': 'import "package:glados/glados.dart";' };
  const text = note(item('AC1', 'test/b.test.js', 'test/a.test.js'), item('AC2', 'test/b.test.js', 'test/c.test.js'), item('AC3', 'test/b.test.js', 'test/d_test.dart'), item('AC4', 'test/b.test.js', 'test/missing.test.js'), item('AC5', 'test/b.test.js'));
  const layers = { AC1: ['property'], AC2: ['unit', 'property'], AC3: ['property'], AC4: ['property'], AC5: ['unit'] };
  const d = decidePropertySeen({ record: planOf(layers), note: text, texts }, cfgOf());
  assert.deepEqual(d.rows.map((r) => [r.id, r.verdict]), [['AC1', 'seen'], ['AC2', 'not-seen'], ['AC3', 'cannot-tell'], ['AC4', 'cannot-tell']]);
  assert.deepEqual(d.record, { seen: ['AC1'], notSeen: ['AC2'], cannotTell: ['AC3', 'AC4'] });
  assert.deepEqual(d.lines, [
    'AC2 is planned as a property test; none of its cited test files imports a property-testing library the factory knows for its language.',
    'Not blocking under any testPlan.gate mode: a property test can reach its library through a helper file. Reviewers: judge each one.',
  ]);
  assert.deepEqual(d.sloppy, [{ kind: 'gate-property-not-seen', detail: 'AC2' }]);
  assert.deepEqual(propertyCitedFiles({ record: planOf(layers), note: text }, cfgOf()), ['test/b.test.js', 'test/a.test.js', 'test/c.test.js', 'test/d_test.dart', 'test/missing.test.js']);
});

test('decidePropertySeen: nothing under off, at merge time, without a table plan, or with no property criterion cited', () => {
  const text = note(item('AC1', 'test/b.test.js'));
  const texts = { 'test/b.test.js': PLAIN };
  const empty = { rows: [], lines: [], record: null, sloppy: [] };
  assert.deepEqual(decidePropertySeen({ record: planOf({ AC1: ['property'] }), note: text, texts }, cfgOf('off')), empty);
  assert.deepEqual(decidePropertySeen({ record: planOf({ AC1: ['property'] }), note: text, texts, merging: true }, cfgOf('block')), empty);
  assert.deepEqual(decidePropertySeen({ record: { ...planOf({ AC1: ['property'] }), form: 'free-text' }, note: text, texts }, cfgOf()), empty);
  assert.deepEqual(decidePropertySeen({ record: planOf({ AC2: ['property'] }), note: text, texts }, cfgOf()), empty);
  assert.deepEqual(decidePropertySeen({ record: planOf({ AC1: ['property'] }), note: '- AC1: met. Verified by hand.', texts }, cfgOf()), empty);
  for (const v of [null, 42, {}, { record: 'x' }]) assert.deepEqual(decidePropertySeen(v, cfgOf()), empty);
  assert.deepEqual(propertyCitedFiles({ record: planOf({ AC1: ['property'] }), note: text }, cfgOf('off')), []);
  assert.deepEqual(propertyCitedFiles({ record: planOf({ AC1: ['property'] }), note: text, merging: true }, cfgOf()), []);
  assert.deepEqual(decidePropertySeen({ record: planOf({ AC1: ['property'] }), note: text }, cfgOf()).rows.map((r) => r.verdict), ['cannot-tell'], 'no texts: unreadable');
});

test('decidePropertySeen: flags under block too and never fails; the detail is the ids in the characters a detail may hold', () => {
  const ids = ['AC1', 'AC2', 'AC3', 'AC4', 'AC5', 'AC6', 'AC7'];
  const text = note(...ids.map((id) => item(id, 'test/b.test.js')));
  const d = decidePropertySeen({ record: planOf(Object.fromEntries(ids.map((id) => [id, ['property']]))), note: text, texts: { 'test/b.test.js': PLAIN } }, cfgOf('block'));
  assert.equal(d.rows.length, 7);
  assert.deepEqual(d.sloppy, [{ kind: 'gate-property-not-seen', detail: 'AC1, AC2, AC3, AC4, AC5, and 2 more' }]);
  for (const s of d.sloppy) assert.match(s.detail ?? '', /^[A-Za-z0-9 ._,:-]{1,80}$/);
});

test('withPropertySeen: adds the lines under Test layers and the record beside the layers verdicts, and never changes pass', () => {
  const cfg = { ...cfgOf('block'), testPlan: { ...cfgOf('block').testPlan, paths: { unit: ['test/**'] } } };
  const input = { record: planOf({ AC1: ['property'] }), note: note(item('AC1', 'test/b.test.js')) };
  const layers = decideCitedLayers(input, cfg);
  const merged = withPropertySeen(layers, decidePropertySeen({ ...input, texts: { 'test/b.test.js': PLAIN } }, cfg));
  assert.equal(merged.pass, true);
  assert.equal(merged.reason, null);
  assert.ok(merged.section?.startsWith(`${CITED_LAYERS_HEAD}\n\n`));
  assert.ok(merged.section?.includes('\n\nAC1 is planned as a property test;'), merged.section ?? '');
  assert.deepEqual(merged.record?.property, { seen: [], notSeen: ['AC1'], cannotTell: [] });
  assert.deepEqual(merged.sloppy.map((s) => s.kind), ['gate-property-not-seen']);
  const seen = withPropertySeen(layers, decidePropertySeen({ ...input, texts: { 'test/b.test.js': PROP } }, cfg));
  assert.equal(seen.section, layers.section, 'a seen criterion adds no line');
  assert.deepEqual(seen.record?.property, { seen: ['AC1'], notSeen: [], cannotTell: [] });
  assert.equal(withPropertySeen(layers, { rows: [], lines: [], record: null, sloppy: [] }), layers);
  const bare = { pass: true, mode: 'flag' as const, reason: null, section: null, record: null, rows: [], sloppy: [] };
  const lines = decidePropertySeen({ ...input, texts: { 'test/b.test.js': PLAIN } }, cfg);
  assert.ok(withPropertySeen(bare, lines).section?.startsWith(`${CITED_LAYERS_HEAD}\n\nAC1 is planned`));
});
