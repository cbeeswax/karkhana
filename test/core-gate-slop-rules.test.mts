// Tests of the slop rule table and config rules, in factory/lib/core/gate/slop-rules.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_RULES,
  MAX_SLOP_RULES,
  SCAN_PATTERNS,
  checkSlopScopes,
  compileSlopRules,
  isFlag,
  renderFindings,
  scanDiff,
} from '../factory/lib/core.mts';
import { CAP_SHAPES, CATASTROPHIC, HOSTILE_TAILS, assertLinear, hostileTails } from './hostile-inputs.mts';
import {
  HEX,
  RED,
  cfg,
  changeOf,
  coreSource,
  diffOf,
  hunkOf,
  withRules,
} from './core-shared.mts';
import { untyped } from './untyped.mts';
import { lookup } from '../factory/lib/core/values.mts';
import type { Config, SlopRule } from '../factory/lib/core/config-types.mts';
import { FLAG_FIXTURES, merged, npmAdd, suppressionLines } from './core-gate-fixtures.mts';

test('checkSlopScopes throws on a scope outside the closed table, and accepts the three it holds', () => {
  for (const scope of ['code-outside-test', 'constructor', 'toString', undefined]) {
    assert.throws(() => checkSlopScopes([['r', /x/, scope]]), { name: 'Error', message: `unknown scope ${JSON.stringify(scope)} in slop rule r` });
  }
  assert.equal(checkSlopScopes([]), undefined);
  for (const scope of ['code', 'code-outside-tests', 'code-statements']) assert.equal(checkSlopScopes([['r', /x/, scope]]), undefined);
});

test('checkSlopScopes checks a row severity after its scope: block, flag or none', () => {
  for (const severity of ['warn', 'Block', null, '']) {
    assert.throws(() => checkSlopScopes([['r', /x/, 'code', severity]]), { name: 'Error', message: `unknown severity ${JSON.stringify(severity)} in slop rule r` });
  }
  for (const severity of ['block', 'flag', undefined]) assert.equal(checkSlopScopes([['r', /x/, 'code', severity]]), undefined);
  for (const scope of ['code', 'code-outside-tests', 'code-statements', 'statements-outside-tests', 'pipeline', 'pipeline-or-script']) {
    assert.equal(checkSlopScopes([['r', /x/, scope]]), undefined, scope);
  }
  assert.throws(() => checkSlopScopes([['r', /x/, 'nope', 'warn']]), { name: 'Error', message: 'unknown scope "nope" in slop rule r' });
});

const { paths: _paths, ...HEX_ANYWHERE } = HEX;
const ruleRows = (diff: string, c: Config): [string, string, boolean][] => scanDiff(diff, '', c).findings.map((f) => [f.rule, f.severity, f.blocking]);

test('BUILTIN_RULES holds every rule scanDiff can emit, and slop.rules defaults to none', () => {
  assert.deepEqual(cfg.slop.rules, []);
  assert.equal(MAX_SLOP_RULES, 50);
  assert.ok(Object.isFrozen(BUILTIN_RULES));
  assert.equal(new Set(BUILTIN_RULES).size, BUILTIN_RULES.length);
  const secrets = SCAN_PATTERNS.slice(0, SCAN_PATTERNS.findIndex((p) => p.name === 'PLACEHOLDER')).map((p) => p.name);
  const rows = SCAN_PATTERNS.filter((p) => p.name.includes('#')).map((p) => p.name.split('#')[0] ?? '');
  const others = ['oversized-new-file', 'test-cases-removed', 'assertions-removed', 'swallowed-error', 'snapshot-without-test', 'added-dependency',
    'dependency-without-lockfile', 'deleted-test-file', 'merge-leftover-file', 'diff-too-large', 'threshold-lowered', 'invalid-slop-rule'];
  for (const name of [...secrets, ...rows, ...others]) assert.ok(BUILTIN_RULES.includes(name), name);
  const source = coreSource();
  const literal = [...source.matchAll(/slopFinding\(\{ rule: '([a-z][a-z0-9-]*)'/g)].map((m) => m[1] ?? '');
  assert.ok(literal.length >= 11, `${literal.length} literal rules`);
  for (const name of literal) assert.ok(BUILTIN_RULES.includes(name), name);
});

test('compileSlopRules: the whole value is a list of at most 50 entries', () => {
  for (const v of [undefined, []]) assert.deepEqual(compileSlopRules(v), { rules: [], problems: [] });
  for (const v of [null, 'x', 5, {}]) assert.deepEqual(compileSlopRules(v), { rules: [], problems: [{ index: null, name: null, error: 'slop.rules must be a list' }] });
  const many = (n: number): SlopRule[] => Array.from({ length: n }, (_, i) => ({ ...HEX, name: `r-${i}` }));
  assert.deepEqual(compileSlopRules(many(51)), { rules: [], problems: [{ index: null, name: null, error: 'slop.rules has 51 entries; at most 50' }] });
  const fifty = compileSlopRules(many(50));
  assert.deepEqual([fifty.rules.length, fifty.problems], [50, []]);
});

test('compileSlopRules: each entry fails on its first failed check, with that error', () => {
  const throwing = { ...HEX };
  Object.defineProperty(throwing, 'message', { enumerable: true, get() { throw new Error('boom'); } });
  for (const [entry, error] of [
    [null, 'must be an object'], [[], 'must be an object'], ['no-hex', 'must be an object'],
    [{ ...HEX, serverity: 'flag', flags: 'i' }, 'unknown key "serverity"'], [JSON.parse('{"__proto__":{},"name":"a"}'), 'unknown key "__proto__"'],
    ...['No-Hex', '9-lives', 'no_hex', '', `a${'b'.repeat(64)}`, 7].map((name) => [{ ...HEX, name, severity: 'warn' }, 'name must match ^[a-z][a-z0-9-]{0,63}$']),
    ...['skipped-test', 'invalid-slop-rule', 'threshold-lowered'].map((name) => [{ ...HEX, name }, `name "${name}" is a built-in rule`]),
    ...['warn', 'Block', undefined].map((severity) => [{ ...HEX, severity, message: '' }, 'severity must be "block" or "flag"']),
    ...['  ', undefined, 7].map((message) => [{ ...HEX, message, paths: [] }, 'message must be a non-blank string']),
    ...[[], 'src/**/*.css', [' '], [7]].map((paths) => [{ ...HEX, paths, pattern: '' }, 'paths must be a non-empty list of non-blank strings']),
    ...['', 7, undefined].map((pattern) => [{ ...HEX, pattern }, 'pattern must be a non-empty string']),
    [{ ...HEX, pattern: '(a)\\1' }, 'pattern: the escape \\1 at index 3'], [{ ...HEX, pattern: '.{63}y' }, 'pattern: pattern needs more than 64 steps'],
    [{ ...HEX, pattern: 'a*' }, 'pattern matches an empty line, so it would fire on every line'],
    [{ ...HEX, paths: ['src/**', 'a'.repeat(120)] }, 'paths[1]: pattern needs more than 64 steps'], [throwing, 'could not be read: boom'],
  ]) {
    const name = typeof entry?.name === 'string' ? entry.name : null;
    assert.deepEqual(compileSlopRules([entry]), { rules: [], problems: [{ index: 0, name, error }] }, error);
  }
  const r = compileSlopRules([{ ...HEX, severity: 'x' }, HEX, null, { ...HEX, name: 'b' }]);
  assert.deepEqual(r.problems, [{ index: 0, name: 'no-hex-colour', error: 'severity must be "block" or "flag"' },
    { index: 1, name: 'no-hex-colour', error: 'name "no-hex-colour" is also used by slop.rules[0]' }, { index: 2, name: null, error: 'must be an object' }]);
  assert.deepEqual(r.rules.map((x) => x.name), ['b']);
});

test('a config rule admits paths through its globs, case-sensitively and with \\ read as /', () => {
  const [hexRule, all] = compileSlopRules([HEX, { ...HEX_ANYWHERE, name: 'b' }]).rules;
  assert.ok(hexRule && all);
  const { admits, test: matches, message, severity } = hexRule;
  assert.deepEqual(['src/ui/a.css', 'src\\ui\\a.css', 'SRC/ui/a.css', 'src/ui/a.ts'].map(admits), [true, true, false, false]);
  assert.ok(all.admits('anything/at.all'));
  assert.deepEqual([matches(RED), matches('color: red'), message, severity], [true, false, 'Use a design token', 'block']);
});

test('a config rule fires on an added line of a file it admits', () => {
  const r = scanDiff(diffOf('src/ui/button.css', [RED]), '', withRules([HEX]));
  assert.deepEqual(r.findings, [{ kind: 'slop', rule: 'no-hex-colour', file: 'src/ui/button.css', line: 1, detail: 'Use a design token', severity: 'block', blocking: true }]);
  assert.equal(r.blocking, true);
});

test('a config rule reads no removed, context, ignored or generated line, and no file outside its paths', () => {
  const css = 'src/ui/button.css';
  for (const [diff, c] of [[diffOf('src/ui/button.ts', [RED]), cfg], [changeOf(css, [RED]), cfg], [hunkOf(css, [` ${RED}`, '+x']), cfg],
    [diffOf(css, [RED]), merged(cfg, { slop: { ignorePaths: [css] } })], [diffOf(css, [RED]), merged(cfg, { slop: { generated: [css] } })]] satisfies [string, Config][]) {
    assert.deepEqual(scanDiff(diff, '', withRules([HEX], c)), scanDiff(diff, '', withRules([], c)));
  }
  const quoted = ['diff --git "a/src/\\303\\251.css" "b/src/\\303\\251.css"', '--- "a/src/\\303\\251.css"', '+++ "b/src/\\303\\251.css"', '@@ -1,1 +1,1 @@', `+${RED}`].join('\n');
  for (const [diff, rule, file] of [[diffOf(css, ['/* color: #ff0000; */']), HEX, css], [diffOf('test/a.css', [RED]), { ...HEX, paths: ['**/*.css'] }, 'test/a.css'],
    [diffOf('docs/colours.md', [RED]), HEX_ANYWHERE, 'docs/colours.md'], [quoted, HEX, '"b/src/\\303\\251.css"']] satisfies [string, unknown, string][]) {
    assert.deepEqual(scanDiff(diff, '', withRules([rule])).findings.map((f) => [f.rule, f.file]), [['no-hex-colour', file]], file);
  }
});

test('a config rule obeys its severity and slop.mode, and only adds to the built-in rows', () => {
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  const diff = diffOf('src/ui/button.css', [RED]);
  const r = scanDiff(diff, '', withRules([HEX], warn));
  assert.deepEqual(ruleRows(diff, withRules([HEX], warn)), [['no-hex-colour', 'block', false]]);
  assert.ok(renderFindings({ main: r.findings })[0]?.includes('- warning `no-hex-colour`'));
  for (const c of [cfg, warn]) {
    const flagged = scanDiff(diff, '', withRules([{ ...HEX, severity: 'flag' }], c));
    assert.deepEqual([flagged.findings.map(isFlag), flagged.blocking], [[true], false]);
  }
  const both = diffOf('src/ui/a.css', [`${RED} ${suppressionLines['lint-suppression']}`]);
  assert.deepEqual(ruleRows(both, withRules([HEX, { ...HEX, name: 'second', severity: 'flag' }])).map(([rule]) => rule), ['lint-suppression', 'no-hex-colour', 'second']);
});

test('invalid-slop-rule blocks in every mode, first, and beside a valid rule that fires', () => {
  const rules = [{ ...HEX, severity: 'x' }, null, { ...HEX, name: 'ok' }];
  for (const mode of ['fail', 'warn']) {
    const r = scanDiff(diffOf('src/ui/button.css', [RED]), '', withRules(rules, merged(cfg, { slop: { mode } })));
    assert.deepEqual(r.findings.slice(0, 2), [
      { kind: 'slop', rule: 'invalid-slop-rule', detail: 'slop.rules[0] ("no-hex-colour"): severity must be "block" or "flag"', severity: 'block', blocking: true },
      { kind: 'slop', rule: 'invalid-slop-rule', detail: 'slop.rules[1]: must be an object', severity: 'block', blocking: true }]);
    assert.deepEqual(r.findings.slice(2).map((f) => f.rule), ['ok']);
  }
  assert.equal(scanDiff('', '', withRules('x')).findings[0]?.detail, 'slop.rules: slop.rules must be a list');
  const long = scanDiff('', '', withRules([{ ...HEX, name: `a${'b'.repeat(80)}` }])).findings[0]?.detail;
  assert.equal(long, `slop.rules[0] (${JSON.stringify(`a${'b'.repeat(80)}`).slice(0, 66)}): name must match ^[a-z][a-z0-9-]{0,63}$`);
});

test('scanDiff never throws on a bad slop.rules value and reports each one', () => {
  for (const rules of [null, 'x', [null], [{}], [[]], [{ ...HEX, pattern: '('.repeat(100_000) }], [{ ...HEX, extra: 1 }], [{ ...HEX, pattern: '(a)\\1' }]]) {
    const r = scanDiff(diffOf('src/ui/button.css', [RED]), '', withRules(rules));
    assert.ok(r.findings.some((f) => f.rule === 'invalid-slop-rule' && f.blocking), JSON.stringify(rules).slice(0, 40));
  }
});

test('with no slop.rules key, the existing fixtures scan as with rules: []', () => {
  const { rules: _rules, ...slop } = cfg.slop;
  const without = { ...cfg, slop };
  const diffs = [...Object.values(suppressionLines).map((l) => diffOf('src/b.js', [l])), ...Object.values(FLAG_FIXTURES), npmAdd('package.json', 'left-pad')];
  // A config with no slop.rules key is refused by Config, so this call is unchecked.
  for (const diff of diffs) assert.deepEqual(untyped(scanDiff, diff, 'A\tx.orig', without, { tracked: ['package-lock.json'] }), scanDiff(diff, 'A\tx.orig', cfg, { tracked: ['package-lock.json'] }));
});

test('config rules scan hostile lines and deep paths in linear time', () => {
  const tails = { 12_500: hostileTails(12_500), 100_000: HOSTILE_TAILS };
  // Tail k at a size assertLinear runs, read from the table above.
  const tailAt = (size: number, k: number): string => {
    const t = lookup(tails, String(size))?.[k];
    assert.ok(t !== undefined, `tail ${k} at size ${size}`);
    return t;
  };
  for (const pattern of [...CATASTROPHIC, ...CAP_SHAPES]) {
    const c = withRules([{ name: 'hostile', pattern, message: 'm', severity: 'flag' }]);
    for (let k = 0; k < HOSTILE_TAILS.length; k++) {
      assertLinear(`${pattern} on tail ${k}`, (size) => { const diff = diffOf('src/h.js', [tailAt(size, k)]); return () => scanDiff(diff, '', c); });
    }
  }
  const deep = withRules([{ name: 'deep', pattern: 'x', paths: ['**/**/**/*.css'], message: 'm', severity: 'flag' }]);
  const deepAt = (size: number): string => diffOf(`${'a/'.repeat(size / 2)}x.css`, ['x']);
  assertLinear('deep path', (size) => { const diff = deepAt(size); return () => scanDiff(diff, '', deep); });
  assert.deepEqual(scanDiff(deepAt(100_000), '', deep).findings.map((f) => f.rule), ['deep']);
});
