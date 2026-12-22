// Tests of the scan's dependency rules, in factory/lib/core/gate/scan.mts (split from core-gate.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCAN_PATTERNS,
  isFlag,
  renderFindings,
  scanDiff,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import {
  cfg,
  depNames,
  depsOf,
  hunkOf,
  lockRule,
  ruleFindings,
} from './core-shared.mts';
import { merged, npmAdd } from './core-gate-fixtures.mts';

const lockChange = (path: string): string => hunkOf(path, ['+x']);

test('npm: entries added under the four dependency headers are flagged, peerDependencies-only ones do not count', () => {
  for (const header of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    assert.deepEqual(depNames('package.json', [`  "${header}": {`, '+    "left-pad": "^1.3.0",', '+    "@scope/pkg": "1"', '  }']), ['left-pad', '@scope/pkg'], header);
    assert.deepEqual(depNames('package.json', [`+  "${header}": {`, '+    "chalk": "5"', '+  }']), ['chalk'], header);
  }
  assert.deepEqual(depsOf('package.json', ['  "dependencies": {', '+    "a": "1",', '+    "a": "2"']), [{ name: 'a', line: 2, counts: true }]);
  assert.deepEqual(depsOf('package.json', ['  "peerDependencies": {', '+    "react": "18"', '  }']), [{ name: 'react', line: 2, counts: false }]);
  assert.deepEqual(depsOf('package.json', ['  "peerDependencies": {', '+    "react": "18"', '  },', '  "devDependencies": {', '+    "react": "18"', '  }']),
    [{ name: 'react', line: 2, counts: true }]);
  const scan = scanDiff(hunkOf('package.json', ['  "dependencies": {', '+    "left-pad": "1",', '+    "chalk": "5"']), '', cfg);
  assert.deepEqual(scan.findings.map(({ rule, line, detail, severity, blocking }) => ({ rule, line, detail, severity, blocking })), [
    { rule: 'added-dependency', line: 2, detail: 'left-pad', severity: 'flag', blocking: false },
    { rule: 'added-dependency', line: 3, detail: 'chalk', severity: 'flag', blocking: false },
  ]);
  assert.equal(scan.blocking, false);
});

test('npm: other objects, one-line objects, entries after the section and header-less hunks are not reported', () => {
  const file = ['{', '"name": "x",', '"version": "1.0.0",', '"scripts": {', '"test": "node --test"', '},', '"engines": {', '"node": ">=20"', '},',
    '"overrides": {', '"a": "1"', '},', '"resolutions": {', '"b": "1"', '},', '"dependencies": { "c": "1" },', '"dependencies": {', '"d": "1"', '},', '"e": "1"', '}'];
  assert.deepEqual(depNames('package.json', file.map((l) => `+${l}`)), ['d']);
  assert.deepEqual(depNames('package.json', ['+    "left-pad": "^1.3.0",']), []);
  assert.deepEqual(scanDiff(hunkOf('package.json', ['+    "left-pad": "^1.3.0",']), '', cfg, { tracked: ['package.json', 'package-lock.json'] }).findings, []);
});

test('the full manifest text finds a header far above the hunk; a text that disagrees with the diff falls back', () => {
  const body = ['{', '  "dependencies": {', ...Array.from({ length: 20 }, (_, i) => `    "dep${i}": "1.0.0",`), '    "chalk": "^5.0.0",', '    "zed": "1.0.0"', '  }', '}'];
  const diff = hunkOf('package.json', ['     "dep18": "1.0.0",', '     "dep19": "1.0.0",', '+    "chalk": "^5.0.0",', '     "zed": "1.0.0"'], 21);
  const added = (manifests: unknown): unknown[] => ruleFindings('added-dependency', diff, '', cfg, { manifests }).map((f) => [f.detail, f.line]);
  assert.deepEqual(added(undefined), []);
  assert.deepEqual(added({ 'package.json': `${body.join('\n')}\n` }), [['chalk', 23]]);
  assert.deepEqual(added({ 'package.json': `${body.join('\r\n')}\r\n` }), [['chalk', 23]]);
  assert.deepEqual(added({ 'package.json': body.join('\n').replace('chalk', 'other') }), []);
  for (const manifests of [{ 'package.json': null }, { 'package.json': 5 }, { 'package.json': {} }, 'x', 5, null]) assert.deepEqual(added(manifests), []);
  const header = hunkOf('package.json', ['  "dependencies": {', '+    "a": "1"']);
  const fallback = scanDiff(header, '', cfg).findings;
  assert.deepEqual(scanDiff(header, '', cfg, { manifests: { 'package.json': 'nothing like it' } }).findings, fallback);
  const both = [diff, diff.replaceAll('package.json', 'sub/package.json')].join('\n');
  const manifests = Object.create(null);
  manifests['package.json'] = body.join('\n');
  assert.deepEqual(ruleFindings('added-dependency', both, '', cfg, { manifests }).map((f) => f.file), ['package.json']);
  const cargo = ['[dependencies]', ...Array.from({ length: 20 }, (_, i) => `dep${i} = "1"`), 'serde = "1"'];
  const cargoDiff = hunkOf('Cargo.toml', [' dep19 = "1"', '+serde = "1"'], 21);
  assert.deepEqual(ruleFindings('added-dependency', cargoDiff, '', cfg).length, 0);
  assert.deepEqual(ruleFindings('added-dependency', cargoDiff, '', cfg, { manifests: { 'Cargo.toml': cargo.join('\n') } }).map((f) => [f.detail, f.line]), [['serde', 22]]);
});

test('dependency-without-lockfile blocks a manifest whose own tracked lockfile is unchanged', () => {
  const [f] = lockRule(npmAdd('package.json', 'left-pad', 'chalk'), ['package.json', 'package-lock.json']);
  assert.deepEqual(f, { kind: 'slop', rule: 'dependency-without-lockfile', file: 'package.json', line: 2, detail: 'left-pad, chalk added; package-lock.json not changed', severity: 'block', blocking: true });
  assert.equal(scanDiff(npmAdd('package.json', 'left-pad'), '', cfg, { tracked: ['package.json', 'package-lock.json'] }).blocking, true);
  const tracked = ['package.json', 'package-lock.json'];
  assert.deepEqual(lockRule([npmAdd('package.json', 'left-pad'), lockChange('package-lock.json')].join('\n'), tracked), []);
  assert.deepEqual(lockRule(npmAdd('package.json', 'left-pad'), [...tracked, 'bun.lockb'], 'M\tpackage.json\nM\tbun.lockb'), []);
  assert.deepEqual(lockRule(npmAdd('package.json', 'left-pad'), ['package.json']), []);
  assert.deepEqual(lockRule(npmAdd('a/package.json', 'left-pad'), ['a/package.json', 'b/package-lock.json']), []);
  assert.deepEqual(lockRule(hunkOf('package.json', ['  "dependencies": {', '-    "x": "1",', '+    "x": "2",']), tracked), []);
  assert.deepEqual(lockRule(hunkOf('Cargo.toml', [' [dependencies]', '+serde = "1"']), ['Cargo.toml', 'Cargo.lock']).map((x) => [x.severity, x.detail]),
    [['block', 'serde added; Cargo.lock not changed']]);
  assert.deepEqual(lockRule(hunkOf('go.mod', ['+require github.com/a/b v1.2.3']), ['go.mod', 'go.sum']).map((x) => [x.severity, x.detail]),
    [['block', 'github.com/a/b added; go.sum not changed']]);
});

test('dependency-without-lockfile: own-directory blocks, parent-directory flags, and what never fires it', () => {
  const x = 'packages/x/package.json';
  const goReq = (path: string, ...more: string[]): string => hunkOf(path, ['+require example.com/x v1.0.0', ...more]);
  const none: unknown[] = [];
  const block = (detail: string): unknown[] => [['block', detail]];
  const flag = (lock: string): unknown[] => [['flag', `left-pad added; ${lock} not changed (lockfile in a parent directory)`]];
  const rows: [string, string[], unknown[]][] = [
    [npmAdd(x, 'left-pad'), [x, 'packages/x/package-lock.json'], block('left-pad added; packages/x/package-lock.json not changed')],
    [npmAdd(x, 'left-pad'), [x, 'package-lock.json'], flag('package-lock.json')],
    [npmAdd(x, 'left-pad'), [x, 'pnpm-lock.yaml'], flag('pnpm-lock.yaml')],
    [[npmAdd(x, 'left-pad'), lockChange('package-lock.json')].join('\n'), [x, 'packages/x/package-lock.json', 'package-lock.json'], none],
    [[npmAdd(x, 'left-pad'), lockChange('packages/x/package-lock.json')].join('\n'), [x, 'packages/x/package-lock.json', 'package-lock.json'], none],
    [npmAdd(x, 'left-pad'), [x, 'packages/xy/package-lock.json'], none],
    [npmAdd('package.json', 'left-pad'), ['package.json', 'yarn.lock'], none],
    [[npmAdd('package.json', 'left-pad'), lockChange('yarn.lock')].join('\n'), ['package.json', 'yarn.lock', 'package-lock.json'], none],
    [npmAdd('package.json', 'left-pad'), ['package.json', 'yarn.lock', 'package-lock.json'], block('left-pad added; package-lock.json not changed')],
    [npmAdd(x, 'left-pad'), [x, 'packages/x/yarn.lock', 'package-lock.json'], flag('package-lock.json')],
    [hunkOf('package.json', ['  "peerDependencies": {', '+    "react": "18"']), ['package.json', 'package-lock.json'], none],
    [hunkOf('package.json', ['  "peerDependencies": {', '+    "react": "18"', '  },', '  "devDependencies": {', '+    "react": "18"']), ['package.json', 'package-lock.json'],
      block('react added; package-lock.json not changed')],
    [hunkOf('package.json', ['  "peerDependencies": {', '+    "react": "18"', '  },', '  "dependencies": {', '+    "left-pad": "1"']), ['package.json', 'package-lock.json'],
      block('left-pad added; package-lock.json not changed')],
    [[goReq('tools/go.mod'), lockChange('go.sum')].join('\n'), ['tools/go.mod', 'go.sum', 'tools/go.sum'], block('example.com/x added; tools/go.sum not changed')],
    [goReq('tools/go.mod'), ['tools/go.mod', 'go.sum'], none],
    [goReq('go.mod', '+replace example.com/x => ../x'), ['go.mod', 'go.sum'], none],
    [goReq('go.mod', '+replace example.com/x => github.com/fork/x v1.2.3'), ['go.mod', 'go.sum'], block('example.com/x added; go.sum not changed')],
    [hunkOf('crates/a/Cargo.toml', [' [dependencies]', '+left-pad = "1"']), ['crates/a/Cargo.toml', 'Cargo.lock'], flag('Cargo.lock')],
  ];
  for (const [diff, tracked, expected] of rows) {
    assert.deepEqual(lockRule(diff, tracked).map((f) => [f.severity, f.detail]), expected, `${tracked.join(', ')}`);
  }
  const row12 = rows[12];
  assert.ok(row12);
  const peerFirst = lockRule(row12[0], row12[1]);
  assert.equal(peerFirst[0]?.line, 5);
  const parent = scanDiff(npmAdd(x, 'left-pad'), '', cfg, { tracked: [x, 'package-lock.json'] });
  assert.equal(parent.blocking, false);
  const flags = renderFindings({ main: parent.findings }).join('\n');
  assert.ok(flags.includes('## Flags for reviewers') && flags.includes('`dependency-without-lockfile` in packages/x/package.json:2'), flags);
  assert.ok(!flags.includes('## Slop and secrets scan'), flags);
});

test('scanDiff without a tracked list gives the dependency flags and never the lockfile rule', () => {
  const diff = npmAdd('package.json', 'left-pad');
  const expected = scanDiff(diff, '', cfg).findings;
  assert.deepEqual(expected.map((f) => f.rule), ['added-dependency']);
  for (const opts of [undefined, null, {}, { tracked: 'x' }, 5]) assert.deepEqual(scanDiff(diff, '', cfg, opts).findings, expected);
});

test('the dependency rules skip test, ignored and generated paths, and files that are not manifests', () => {
  const tracked = (path: string): string[] => [path, path.replace('package.json', 'package-lock.json')];
  const c = merged(cfg, { slop: { ignorePaths: ['vendor/**'], generated: ['gen/**'] } });
  for (const path of ['test/fixtures/package.json', 'vendor/package.json', 'gen/package.json', 'src/package.json.js', 'bench/cases/x.mjs', 'README.md']) {
    const rules = scanDiff(npmAdd(path, 'left-pad'), '', c, { tracked: tracked(path) }).findings.map((f) => f.rule);
    assert.ok(!rules.includes('added-dependency') && !rules.includes('dependency-without-lockfile'), `${path}: ${rules}`);
  }
});

test('in warn mode the lockfile block does not block; the dependency flags never block', () => {
  const warn = merged(cfg, { slop: { mode: 'warn' } });
  const own = scanDiff(npmAdd('package.json', 'left-pad'), '', warn, { tracked: ['package.json', 'package-lock.json'] });
  assert.deepEqual(own.findings.map((f) => [f.rule, f.severity, f.blocking]), [['added-dependency', 'flag', false], ['dependency-without-lockfile', 'block', false]]);
  assert.equal(own.blocking, false);
  for (const c of [cfg, warn]) {
    const up = scanDiff(npmAdd('a/package.json', 'left-pad'), '', c, { tracked: ['a/package.json', 'package-lock.json'] });
    assert.equal(up.findings.length, 2);
    assert.ok(up.findings.every(isFlag));
  }
});

test('the manifest regexes are in SCAN_PATTERNS, and the dependency rules scan hostile input in linear time', () => {
  for (const name of ['NPM_SECTION', 'NPM_ENTRY', 'CARGO_TABLE', 'TOML_KEY', 'GO_REQUIRE', 'GO_LOCAL_REPLACE', 'REQUIREMENTS_FILE', 'REQUIREMENT', 'POETRY_TABLE', 'PY_ARRAY_ENTRY']) {
    assert.ok(SCAN_PATTERNS.some((p) => p.name === name), name);
  }
  // The tail and the tracked list grow together: size / 10 nested lockfiles plus the root one.
  const trackedAt = (size: number): string[] => [...Array.from({ length: size / 10 }, (_, i) => `src/m${i}/package-lock.json`), 'package-lock.json'];
  const cases: [string, (tail: string) => string[]][] = [
    ['package.json', (tail) => ['  "dependencies": {', `+  "a"${tail}`, `+"${tail}`]],
    ['Cargo.toml', (tail) => [' [dependencies]', `+serde${tail}`, `+[${tail}`]],
    ['go.mod', (tail) => [' require (', `+replace${tail}`, `+require${tail}`, `+github.com/a/b${tail}`]],
    ['requirements.txt', (tail) => [' requests', `+requests${tail}`]],
  ];
  for (const [path, linesOf] of cases) {
    assertLinear(path, (size) => {
      const [diff, tracked] = [hunkOf(path, linesOf(`${' '.repeat(size)}x`)), trackedAt(size)];
      return () => scanDiff(diff, '', cfg, { tracked });
    });
  }
  const deepAt = (size: number): string => hunkOf(`${'a/'.repeat(size / 2)}package.json`, ['+  "dependencies": {', '+    "left-pad": "1"']);
  assertLinear('deep path', (size) => { const [diff, tracked] = [deepAt(size), trackedAt(size)]; return () => lockRule(diff, tracked); });
  const found = lockRule(deepAt(100_000), trackedAt(100_000));
  assert.deepEqual(found.map((f) => [f.severity, f.detail]), [['flag', 'left-pad added; package-lock.json not changed (lockfile in a parent directory)']]);
});
