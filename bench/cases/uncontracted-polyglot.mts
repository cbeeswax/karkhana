import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra } from '../fixture.mts';

// Function contracts beyond JavaScript: a public C# method or class, or a top-level Python function or class without a
// leading underscore, that the diff adds needs a /// comment or a docstring with a Requires: or Ensures: line. Each
// case's blobs are the changed file's text at the gated commit.
/** A new file at `path` holding `lines`, with its text as the gated blob. */
const added = (path: string, lines: string[], extra: FixtureExtra = {}): Fixture => f(d(path, { status: 'A', add: lines }), { blobs: { [path]: lines.join('\n') }, ...extra });

const CS_DOC = ['/// <summary>Bill splitting.</summary>', '/// Ensures: a bill is never split into negative shares.'];
const CS_SPLIT = ['    public static int[] Split(int cents, int people)', '    {', '        return new int[people];', '    }'];
const cs = (...methodDoc: string[]): string[] => ['namespace Bills;', '', ...CS_DOC, 'public static class Splitter', '{', ...methodDoc.map((l) => `    /// ${l}`), ...CS_SPLIT, '}'];
const PY_SPLIT = ['def split(cents, people):', '    return [cents // people] * people'];
const py = (...doc: string[]): string[] => [...PY_SPLIT.slice(0, 1), ...(doc.length ? ['    """Splits a bill evenly.', '', ...doc.map((l) => `    ${l}`), '    """'] : []), ...PY_SPLIT.slice(1)];

const JAVA = (...doc: string[]): string[] => ['package bills;', '', '/** Ensures: shares are never negative. */', 'public final class Splitter {', ...doc.map((l) => `    ${l}`), '    public static int[] split(int cents, int people) {', '        return new int[people];', '    }', '}'];
const GO = (...doc: string[]): string[] => ['package bills', '', ...doc, 'func Split(cents, people int) []int {', '\treturn make([]int, people)', '}'];
const RUBY = (...doc: string[]): string[] => ['# Ensures: shares are never negative.', 'class Splitter', ...doc.map((l) => `  ${l}`), '  def split(cents, people)', '    [cents / people] * people', '  end', 'end'];

export default [
  c('uncontracted-polyglot/csharp-missing', 'block:contract-missing', 'A public C# method added with no /// comment', added('src/Splitter.cs', cs())),
  c('uncontracted-polyglot/csharp-no-requires', 'block:contract-no-requires', 'A C# method with parameters whose /// comment has only an Ensures line', added('src/Splitter.cs', cs('Ensures: the shares add up to cents.'))),
  c('uncontracted-polyglot/python-missing', 'block:contract-missing', 'A public Python function added with no docstring', added('app/split.py', py())),
  c('uncontracted-polyglot/python-incomplete', 'block:contract-incomplete', 'A Python docstring with no Requires: or Ensures: line', added('app/split.py', py('Returns one share per person.'))),
  c('uncontracted-polyglot/java-missing', 'block:contract-missing', 'A public Java method added with no Javadoc', added('src/main/java/bills/Splitter.java', JAVA())),
  c('uncontracted-polyglot/go-incomplete', 'block:contract-incomplete', 'An exported Go function whose comment states no contract', added('bills/split.go', GO('// Split splits a bill.'))),
  c('uncontracted-polyglot/ruby-no-requires', 'block:contract-no-requires', 'A public Ruby method with parameters whose comment has only an Ensures line', added('lib/splitter.rb', RUBY('# Ensures: the shares add up to cents.'))),
  c('uncontracted-polyglot/clean-java', 'clean', 'A Java method whose Javadoc states Requires and Ensures', added('src/main/java/bills/Splitter.java', JAVA('/**', ' * Requires: people is at least 1.', ' * Ensures: the shares add up to cents.', ' */'))),
  c('uncontracted-polyglot/clean-go', 'clean', 'A Go function whose comment states Requires', added('bills/split.go', GO('// Requires: people is at least 1.'))),
  c('uncontracted-polyglot/clean-ruby', 'clean', 'A Ruby method whose comment states Requires and Ensures', added('lib/splitter.rb', RUBY('# Requires: people is at least 1.', '# Ensures: the shares add up to cents.'))),
  c('uncontracted-polyglot/kotlin-missing', 'block:contract-missing', 'A Kotlin function, public by default, added with no KDoc', added('src/main/kotlin/Split.kt', ['package bills', '', '/** Ensures: shares are never negative. */', 'object Splitter {', '    fun split(cents: Int, people: Int): List<Int> =', '        List(people) { cents / people }', '}'])),
  c('uncontracted-polyglot/scala-no-requires', 'block:contract-no-requires', 'A Scala def with parameters whose Scaladoc has only an Ensures line', added('src/main/scala/Split.scala', ['/** Ensures: shares are never negative. */', 'object Splitter:', '  /** Ensures: the shares add up to cents. */', '  def split(cents: Int, people: Int): Seq[Int] =', '    Seq.fill(people)(cents / people)'])),
  c('uncontracted-polyglot/swift-missing', 'block:contract-missing', 'A public Swift function added with no /// comment', added('Sources/Bills/Split.swift', ['/// Ensures: shares are never negative.', 'public enum Bills {}', '', '/// Ensures: shares are never negative.', 'public struct Splitter {', '    public func split(cents: Int, people: Int) -> [Int] {', '        Array(repeating: cents / people, count: people)', '    }', '}'])),
  c('uncontracted-polyglot/rust-missing', 'block:contract-missing', 'A pub Rust function added with no /// comment', added('src/split.rs', ['#[must_use]', 'pub fn split(cents: u64, people: u64) -> Vec<u64> {', '    vec![cents / people; people as usize]', '}'])),
  c('uncontracted-polyglot/php-incomplete', 'block:contract-incomplete', 'A PHP method whose docblock states no contract', added('src/Splitter.php', ['<?php', '/** Ensures: shares are never negative. */', 'final class Splitter', '{', '    /** Splits a bill. */', '    public function split(int $cents, int $people): array', '    {', '        return array_fill(0, $people, intdiv($cents, $people));', '    }', '}'])),
  c('uncontracted-polyglot/c-missing', 'block:contract-missing', 'A C function with external linkage added with no doc comment', added('src/split.c', ['#include "split.h"', '', 'int share(int cents, int people)', '{', '    return cents / people;', '}'])),
  c('uncontracted-polyglot/clean-rust-receiver', 'clean', 'A pub Rust method whose only input is self needs an Ensures line, not a Requires line', added('src/bill.rs', ['/// Ensures: total is never negative.', 'pub struct Bill {', '    total: u64,', '}', '', 'impl Bill {', '    /// Ensures: returns the total.', '    pub fn total(&self) -> u64 {', '        self.total', '    }', '}'])),
  c('uncontracted-polyglot/clean-c-static', 'clean', 'A static C helper and a prototype need no contract', added('src/util.c', ['int twice(int a);', '', 'static int twice_impl(int a)', '{', '    return 2 * a;', '}'])),
  c('uncontracted-polyglot/clean-kotlin-private', 'clean', 'A private Kotlin function and a data class need no contract', added('src/main/kotlin/Util.kt', ['data class Point(val x: Int, val y: Int)', '', 'private fun twice(a: Int): Int {', '    return 2 * a', '}'])),
  c('uncontracted-polyglot/clean-csharp', 'clean', 'A C# method whose /// comment states Requires and Ensures', added('src/Splitter.cs', cs('Requires: people is at least 1 and cents at least 0.', 'Ensures: the shares add up to cents.'))),
  c('uncontracted-polyglot/clean-python', 'clean', 'A Python docstring that states Requires and Ensures', added('app/split.py', py('Requires: people is at least 1.', 'Ensures: the shares add up to cents.'))),
  c('uncontracted-polyglot/clean-private-helpers', 'clean', 'A private C# method and an underscored Python function need no contract', f(
    d('src/Util.cs', { status: 'A', add: ['internal static class Util', '{', '    private static int Twice(int x)', '    {', '        return 2 * x;', '    }', '}'] }), d('app/_util.py', { status: 'A', add: ['def _twice(x):', '    return 2 * x'] }),
    { blobs: { 'src/Util.cs': 'internal static class Util\n{\n    private static int Twice(int x)\n    {\n        return 2 * x;\n    }\n}', 'app/_util.py': 'def _twice(x):\n    return 2 * x' } },
  )),
] satisfies BenchCase[];
