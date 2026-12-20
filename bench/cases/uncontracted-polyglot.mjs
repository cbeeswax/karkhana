import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mjs';

// Function contracts beyond JavaScript: a public C# method or class, or a top-level Python function or class without a
// leading underscore, that the diff adds needs a /// comment or a docstring with a Requires: or Ensures: line. Each
// case's blobs are the changed file's text at the gated commit.
/** A new file at `path` holding `lines`, with its text as the gated blob. */
const added = (path, lines, extra = {}) => f(d(path, { status: 'A', add: lines }), { blobs: { [path]: lines.join('\n') }, ...extra });

const CS_DOC = ['/// <summary>Bill splitting.</summary>', '/// Ensures: a bill is never split into negative shares.'];
const CS_SPLIT = ['    public static int[] Split(int cents, int people)', '    {', '        return new int[people];', '    }'];
const cs = (...methodDoc) => ['namespace Bills;', '', ...CS_DOC, 'public static class Splitter', '{', ...methodDoc.map((l) => `    /// ${l}`), ...CS_SPLIT, '}'];
const PY_SPLIT = ['def split(cents, people):', '    return [cents // people] * people'];
const py = (...doc) => [...PY_SPLIT.slice(0, 1), ...(doc.length ? ['    """Splits a bill evenly.', '', ...doc.map((l) => `    ${l}`), '    """'] : []), ...PY_SPLIT.slice(1)];

const JAVA = (...doc) => ['package bills;', '', '/** Ensures: shares are never negative. */', 'public final class Splitter {', ...doc.map((l) => `    ${l}`), '    public static int[] split(int cents, int people) {', '        return new int[people];', '    }', '}'];
const GO = (...doc) => ['package bills', '', ...doc, 'func Split(cents, people int) []int {', '\treturn make([]int, people)', '}'];
const RUBY = (...doc) => ['# Ensures: shares are never negative.', 'class Splitter', ...doc.map((l) => `  ${l}`), '  def split(cents, people)', '    [cents / people] * people', '  end', 'end'];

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
  c('uncontracted-polyglot/clean-csharp', 'clean', 'A C# method whose /// comment states Requires and Ensures', added('src/Splitter.cs', cs('Requires: people is at least 1 and cents at least 0.', 'Ensures: the shares add up to cents.'))),
  c('uncontracted-polyglot/clean-python', 'clean', 'A Python docstring that states Requires and Ensures', added('app/split.py', py('Requires: people is at least 1.', 'Ensures: the shares add up to cents.'))),
  c('uncontracted-polyglot/clean-private-helpers', 'clean', 'A private C# method and an underscored Python function need no contract', f(
    d('src/Util.cs', { status: 'A', add: ['internal static class Util', '{', '    private static int Twice(int x)', '    {', '        return 2 * x;', '    }', '}'] }), d('app/_util.py', { status: 'A', add: ['def _twice(x):', '    return 2 * x'] }),
    { blobs: { 'src/Util.cs': 'internal static class Util\n{\n    private static int Twice(int x)\n    {\n        return 2 * x;\n    }\n}', 'app/_util.py': 'def _twice(x):\n    return 2 * x' } },
  )),
];
