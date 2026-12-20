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
    assert.ok([null, 'js', 'csharp', 'python'].includes(l.contracts), l.id);
    assert.ok([true, false, null].includes(l.strict), l.id);
  }
  assert.deepEqual(LANGUAGES.filter((l) => l.strict === true).map((l) => l.id), ['typescript', 'csharp', 'python']);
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
  const diff = `${newFile('pkg/split.go', ['package pkg'])}\n${newFile('pkg/split_test.go', ['package pkg'])}\n${newFile('src/A.java', ['class A {}'])}`;
  const r = contractFindings({ diff, sources: {}, cfg: DEFAULT_CONFIG });
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.unchecked, { go: ['pkg/split.go'], java: ['src/A.java'] });
  assert.ok(renderContracts(r).endsWith('\n\nNot checked, no contract rule for this language yet: Java (src/A.java).\nNot checked, no contract rule for this language yet: Go (pkg/split.go).'));
});

test('languages: the strictness section names a compiled language it has no rule for, and plain JavaScript stays silent', () => {
  const s = strictnessFindings({ diff: `${newFile('pkg/split.go', ['package pkg'])}\n${newFile('web/a.js', ['x'])}`, files: {}, checks: [] });
  assert.deepEqual(s.unchecked, { go: ['pkg/split.go'] });
  assert.equal(renderStrictness(s), '## Compiler strictness\n\nNot checked, no strict-compiler rule for this language yet: Go (pkg/split.go).');
  assert.equal(renderStrictness(strictnessFindings({ diff: newFile('web/a.js', ['x']), files: {}, checks: [] })), '');
});
