// The language table and the contract readers for C# and Python.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  LANGUAGES,
  contractFindings,
  contractTestPaths,
  languageName,
  languageOf,
  languageTestGlobs,
  renderContracts,
  renderStrictness,
  strictnessFindings,
  uncheckedLines,
} from '../factory/lib/core.mjs';

/** A diff adding `path` with `lines`. */
const newFile = (path, lines) => [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join('\n');
/** The rule@line list of a new file's contract findings. */
const rules = (path, lines, extra = {}) => contractFindings({ diff: newFile(path, lines), sources: { [path]: lines.join('\n') }, cfg: DEFAULT_CONFIG, ...extra }).findings.map((f) => `${f.rule}@${f.line}`);

test('languages: every row has a unique id and no extension belongs to two rows', () => {
  const ids = LANGUAGES.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length);
  const exts = LANGUAGES.flatMap((l) => l.extensions);
  assert.equal(new Set(exts).size, exts.length);
  for (const l of LANGUAGES) {
    assert.ok([null, 'js', 'csharp', 'python', 'java', 'go', 'ruby'].includes(l.contracts), l.id);
    assert.ok([true, false, null].includes(l.strict), l.id);
  }
  assert.deepEqual(LANGUAGES.filter((l) => l.strict === true).map((l) => l.id), ['javascript', 'typescript', 'csharp', 'python', 'java', 'go', 'ruby']);
});

test('languages: languageOf reads the extension, leaves out type declarations, and never throws', () => {
  assert.equal(languageOf('src/a.ts').id, 'typescript');
  assert.equal(languageOf('src/a.d.ts'), null);
  assert.equal(languageOf('src/Refund.cs').id, 'csharp');
  assert.equal(languageOf('pkg/split.go').id, 'go');
  assert.equal(languageOf('README.md'), null);
  assert.equal(languageOf('"src/odd name.cs"'), null);
  for (const v of [undefined, null, 5, {}, []]) assert.equal(languageOf(v), null);
  assert.equal(languageName('csharp'), 'C#');
  assert.equal(languageName('cobol'), 'cobol');
  assert.ok(languageTestGlobs().includes('**/*_test.go'));
});

test('languages: uncheckedLines names each language once, in table order, and reads any JSON value', () => {
  assert.deepEqual(uncheckedLines({ go: ['a.go', 5], java: ['A.java'], cobol: ['x.cob'], rust: [] }, 'why'), ['Not checked, why: Java (A.java).', 'Not checked, why: Go (a.go).']);
  for (const v of [undefined, null, 'x', [], { go: 'a.go' }]) assert.deepEqual(uncheckedLines(v, 'why'), []);
});

const CS = [
  'namespace Bills;',
  '',
  'public class Refund',
  '{',
  '    public int Total(int a, int b)',
  '    {',
  '        return a + b;',
  '    }',
  '',
  '    /// <summary>Adds.</summary>',
  '    /// Requires: a and b are at least 0.',
  '    /// Ensures: returns a + b.',
  '    [Pure]',
  '    public int Add(int a, int b)',
  '    {',
  '        return a + b; // { not a brace',
  '    }',
  '',
  '    /// Ensures: returns 1.',
  '    public int One(',
  '        int a)',
  '    {',
  '        return 1;',
  '    }',
  '',
  '    /// Ensures: the count of items.',
  '    public int Count()',
  '    {',
  '        return 0;',
  '    }',
  '',
  '    public int Short(int a) => a;',
  '    private int Hidden(int a)',
  '    {',
  '        return a;',
  '    }',
  '    public event Action Changed;',
  '    public interface IThing',
  '    {',
  '    }',
  '}',
];

test('languages: C# public types and methods need a /// contract; private, one-line and event members do not', () => {
  assert.deepEqual(rules('src/Refund.cs', CS), ['contract-missing@3', 'contract-missing@5', 'contract-no-requires@20']);
  const detail = contractFindings({ diff: newFile('src/Refund.cs', CS), sources: { 'src/Refund.cs': CS.join('\n') }, cfg: DEFAULT_CONFIG }).findings[1].detail;
  assert.equal(detail, 'function Total has no /// doc comment');
});

test('languages: a change inside a C# method body checks that method, not the class around it', () => {
  const text = ['public class Refund', '{', '    /// Requires: a is at least 0.', '    public int Id(int a)', '    {', '        return a;', '    }', '}'];
  const diff = ['diff --git a/src/R.cs b/src/R.cs', '--- a/src/R.cs', '+++ b/src/R.cs', '@@ -5,0 +6,1 @@', '+        return a;'].join('\n');
  const r = contractFindings({ diff, sources: { 'src/R.cs': text.join('\n') }, cfg: DEFAULT_CONFIG });
  assert.deepEqual(r.findings, []);
  assert.equal(r.checked, 1);
});

const PY = [
  'import math',
  '',
  'def split(total, people):',
  '    return total // people',
  '',
  'def documented(total):',
  '    """Splits.',
  '',
  '    Requires: total is at least 0.',
  '    Ensures: returns total.',
  '    """',
  '    return total',
  '',
  'def one_line_doc(total):',
  '    """Requires: total is at least 0."""',
  '    return total',
  '',
  '@cache',
  'def counted():',
  "    '''Returns a count.'''",
  '    return 1',
  '',
  'class Bill:',
  '    """A bill.',
  '',
  '    Ensures: total is never negative.',
  '    """',
  '    def __init__(self):',
  '        pass',
  '',
  'def _private(x):',
  '    return x',
  '',
  'def helper(x): return x',
  '',
  'def wrapped(',
  '    total,',
  '):',
  '    return total',
];

test('languages: Python public top-level functions and classes need a docstring contract', () => {
  assert.deepEqual(rules('app/split.py', PY), ['contract-missing@3', 'contract-incomplete@19', 'contract-missing@36']);
});

test('languages: Python and C# test files are not sources, and they count as tests for contract-untested', () => {
  const tested = ['def split(total):', '    """Requires: total is at least 0."""', '    return total'];
  const testFile = 'app/split_test.py';
  const diff = `${newFile('app/split.py', tested)}\n${newFile(testFile, ['from app.split import split', 'assert split(1) == 1'])}`;
  assert.deepEqual(contractTestPaths(diff, DEFAULT_CONFIG), [testFile]);
  const base = { diff, sources: { 'app/split.py': tested.join('\n') }, cfg: DEFAULT_CONFIG };
  assert.deepEqual(contractFindings({ ...base, tests: { [testFile]: 'assert split(1) == 1' } }).findings, []);
  assert.deepEqual(contractFindings({ ...base, tests: { [testFile]: 'assert splitter(1) == 1' } }).findings.map((f) => f.rule), ['contract-untested']);
});

test('languages: a language with no contract reader is reported as not checked, never as a finding', () => {
  const diff = `${newFile('src/lib.rs', ['fn a() {}'])}\n${newFile('src/lib_test.rs', ['x'])}\n${newFile('web/a.php', ['<?php'])}`;
  const r = contractFindings({ diff, sources: {}, cfg: DEFAULT_CONFIG });
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.unchecked, { rust: ['src/lib.rs', 'src/lib_test.rs'], php: ['web/a.php'] });
  assert.ok(renderContracts(r).endsWith('\n\nNot checked, no contract rule for this language yet: Rust (src/lib.rs, src/lib_test.rs).\nNot checked, no contract rule for this language yet: PHP (web/a.php).'));
});

test('languages: the strictness section names a language it has no rule for, and JavaScript that is not type-checked', () => {
  const s = strictnessFindings({ diff: `${newFile('src/lib.rs', ['fn a() {}'])}\n${newFile('web/a.js', ['x'])}`, files: {}, checks: [] });
  assert.deepEqual(s.findings, []);
  assert.deepEqual(s.unchecked, { javascript: ['web/a.js'], rust: ['src/lib.rs'] });
  assert.equal(renderStrictness(s), '## Compiler strictness\n\nNot checked, JavaScript is not type-checked: web/a.js. Set "checkJs": true and "strict": true in a jsconfig.json or tsconfig.json, and run tsc in a check.\nNot checked, no strict-compiler rule for this language yet: Rust (src/lib.rs).');
});

const JAVA = [
  'package bills;',
  '',
  'public class Bill {',
  '    public int total(int a) {',
  '        return a;',
  '    }',
  '',
  '    /**',
  '     * Ensures: returns 1.',
  '     */',
  '    @Override',
  '    public int one(int a) {',
  '        return 1;',
  '    }',
  '',
  '    /**',
  '     * Requires: a is not null.',
  '     */',
  '    @Deprecated @SuppressWarnings("x") public static <T> List<T> wrap(T a) {',
  '        return List.of(a);',
  '    }',
  '    public abstract int size();',
  '    private int hidden(int a) {',
  '        return a;',
  '    }',
  '    public int x = compute(1);',
  '    public interface Shape {',
  '    }',
  '}',
];

test('languages: Java public classes and methods need a Javadoc contract, past annotations', () => {
  assert.deepEqual(rules('src/main/java/Bill.java', JAVA), ['contract-missing@3', 'contract-missing@4', 'contract-no-requires@12']);
});

const GO = [
  'package pkg',
  '',
  'func Split(a int) int {',
  '\treturn a',
  '}',
  '',
  '// Requires: a is at least 0.',
  'func (b *Bill) Total(a int) int {',
  '\treturn a',
  '}',
  '',
  '// Ensures: N is never negative.',
  'type Bill struct {',
  '\tN int',
  '}',
  'func helper(a int) int {',
  '\treturn a',
  '}',
  'type ID string',
  '// Count counts.',
  'func Count() int {',
  '\ts := "}"',
  '\treturn len(s)',
  '}',
  'func Map[T any](xs []T) []T {',
  '\treturn xs',
  '}',
];

test('languages: Go exported functions, methods and types need a // contract; unexported and one-line ones do not', () => {
  assert.deepEqual(rules('pkg/split.go', GO), ['contract-missing@3', 'contract-incomplete@21', 'contract-missing@25']);
});

const RUBY = [
  '# frozen_string_literal: true',
  '',
  'class Bill',
  '  def total(a)',
  '    a',
  '  end',
  '',
  '  # Ensures: returns 1.',
  '  def one a',
  '    1',
  '  end',
  '',
  '  def short = 1',
  '  def size; 0; end',
  '  def self.build',
  '    new',
  '  end',
  '',
  '  private def secret(a)',
  '    a',
  '  end',
  '',
  '  private',
  '',
  '  def hidden(a)',
  '    a',
  '  end',
  'end',
  '',
  '# Requires: nothing.',
  'module Bills::Util',
  '  # Requires: x is an Integer.',
  '  def self.twice(x)',
  '    2 * x',
  '  end',
  'end',
];

test('languages: Ruby classes, modules and public methods need a # contract; private and one-line methods do not', () => {
  assert.deepEqual(rules('lib/bill.rb', RUBY), ['contract-missing@3', 'contract-missing@4', 'contract-no-requires@9', 'contract-missing@15']);
});

/** The rendered strictness section for a diff, settings and check commands. */
const section = (diff, files, cmds = []) => renderStrictness(strictnessFindings({ diff, files, checks: cmds.map((cmd) => ({ name: 'c', cmd })), cfg: DEFAULT_CONFIG }));
const rows = (text) => text.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.replace(/ in .*/, ''));

test('languages: Java needs -Xlint:all and -Werror in its build, at any level above, and a check that compiles it', () => {
  const java = newFile('svc/src/main/java/A.java', ['class A {}']);
  assert.deepEqual(rows(section(java, {})), ['- BLOCKING `strict-settings-missing`', '- BLOCKING `strict-checker-not-run`']);
  assert.deepEqual(rows(section(java, { 'pom.xml': '<project><!-- -Xlint:all -Werror --></project>' }, ['mvn -q verify'])), ['- BLOCKING `strict-settings-off`']);
  assert.match(section(java, { 'pom.xml': '<arg>-Xlint:all</arg><arg>-Werror</arg>', 'svc/pom.xml': '<project/>' }, ['./mvnw test']), /Strict settings are on/);
  assert.match(section(java, { 'build.gradle.kts': 'options.compilerArgs.addAll(listOf("-Xlint:all"))\n<failOnWarning>true</failOnWarning>' }, ['./gradlew build']), /Strict settings are on/);
  assert.deepEqual(rows(section(java, { 'build.gradle': '// "-Xlint:all", "-Werror"\noptions.compilerArgs << "-Xlint"' }, ['gradle check'])), ['- BLOCKING `strict-settings-off`']);
});

test('languages: Go needs a check that runs go vet, staticcheck or golangci-lint', () => {
  const go = newFile('pkg/a.go', ['package pkg']);
  assert.deepEqual(rows(section(go, {}, ['go test ./...'])), ['- BLOCKING `strict-checker-not-run`']);
  for (const cmd of ['go vet ./...', 'staticcheck ./...', 'golangci-lint run']) assert.match(section(go, {}, [cmd]), /Strict settings are on/, cmd);
});

test('languages: Ruby needs Sorbet with a strict sigil, or Steep with strict diagnostics, and a check that runs it', () => {
  const rb = newFile('lib/a.rb', ['x']);
  assert.deepEqual(rows(section(rb, {})), ['- BLOCKING `strict-settings-missing`', '- BLOCKING `strict-checker-not-run`']);
  const sorbet = { 'sorbet/config': '--dir .' };
  assert.match(section(rb, { ...sorbet, 'lib/a.rb': '# typed: true\nclass A; end' }, ['bundle exec srb tc']), /its sigil is typed: true/);
  assert.match(section(rb, { ...sorbet, 'lib/a.rb': 'class A; end' }, ['srb tc']), /its sigil is missing/);
  assert.match(section(rb, { ...sorbet, 'lib/a.rb': '# typed: strict\nclass A; end' }, ['srb tc']), /Strict settings are on/);
  assert.deepEqual(rows(section(rb, sorbet, ['srb tc'])), ['- warning `strict-settings-unverified`']);
  assert.deepEqual(rows(section(rb, { Steepfile: 'target :app do\nend' }, ['steep check'])), ['- BLOCKING `strict-settings-off`']);
  assert.match(section(rb, { Steepfile: 'target :app do\n  configure_code_diagnostics(D::Ruby.strict)\nend' }, ['bundle exec steep check']), /Strict settings are on/);
});

test('languages: JavaScript is judged like TypeScript once a jsconfig.json or tsconfig.json turns checkJs on', () => {
  const js = newFile('src/a.mjs', ['x']);
  const on = { strict: true, noUncheckedIndexedAccess: true, noImplicitReturns: true, noFallthroughCasesInSwitch: true };
  assert.match(section(js, { 'tsconfig.json': JSON.stringify({ compilerOptions: on }) }), /^## Compiler strictness\n\nNot checked, JavaScript is not type-checked: src\/a\.mjs\./);
  assert.deepEqual(rows(section(js, { 'jsconfig.json': '{ "compilerOptions": { "checkJs": true } }' }, ['npm test'])), ['- BLOCKING `strict-settings-off`', '- BLOCKING `strict-checker-not-run`']);
  assert.match(section(js, { 'jsconfig.json': JSON.stringify({ compilerOptions: { ...on, checkJs: true } }) }, ['tsc --noEmit']), /Mode `block`, for the JavaScript files this diff changes\.\n\nStrict settings are on/);
});
