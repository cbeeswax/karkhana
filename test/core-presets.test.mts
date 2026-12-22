// Tests of the presets area (factory/lib/core/presets/), split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_CONFIG,
  LINE_BREAKERS,
  STACK_FOLLOW_MAX,
  STACK_PRESETS,
  STACK_PROBES,
  STACK_ROOT_GLOBS,
  STACK_ROOT_MAX,
  applyPreset,
  compileSlopRules,
  describePreset,
  globToRegExp,
  matchesAny,
  mergeConfig,
  presetNextStep,
  resultsSetting,
  scanDiff,
  stackPreset,
  stackReads,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import { APP_RB, DJANGO_BARE, DJANGO_LOCK_FACTS, DJANGO_LOCK_LINES, DJANGO_MANAGE, DJANGO_NOTE, DJANGO_PIP, DJANGO_PIPENV, DJANGO_PIPFILE_FACTS, DJANGO_PIPFILE_LINES, DJANGO_POETRY, DJANGO_PYPROJECT_FACTS, DJANGO_PYPROJECT_LINES, DJANGO_REQ_FACTS, DJANGO_REQ_LINES, DJANGO_RULES, DJANGO_STACK_LINES, DJANGO_STEP, DJANGO_TEST_PATHS, DJANGO_UV, DJANGO_UV_CONFIG, DOTNET_CENTRAL, DOTNET_CENTRAL_CONFIG, DOTNET_DATA, DOTNET_DATA_LINES, DOTNET_ESCALATE, DOTNET_GLOBAL_MTP, DOTNET_NOTE, DOTNET_PROJECT, DOTNET_PROPS_LINES, DOTNET_SLNX, DOTNET_SLN_HEAD, DOTNET_SLN_LINES, DOTNET_SOLUTION, DOTNET_SOLUTION_CONFIG, DOTNET_STACK_LINES, DOTNET_STEP, DOTNET_TESTS, DOTNET_UNITY, DOTNET_WEB, DOTNET_WEB_CSPROJ, GEMFILE_FACTS, GO_GOOSE, GO_MIGRATE, GO_MOD, GO_NOTE, GO_PLAIN, GO_PLAIN_MOD, GRADLEW, JAVA_CATALOG, JAVA_FLYWAY_PATHS, JAVA_GRADLE, JAVA_GRADLE_KTS, JAVA_LIQUIBASE_PATHS, JAVA_MAVEN, JAVA_NOTE, JAVA_PLAIN_GRADLE, JAVA_POM, MINI_LINES, MVNW, PLAIN_PYTHON, PROBE_FACTS, PROBE_LINES, PROBE_LOCK, RAILS_BARE, RAILS_ESCALATE, RAILS_FULL, RAILS_FULL_CONFIG, RAILS_MINITEST, RAILS_NOTE, RAILS_STACK_LINES, RAILS_STEP, RUBOCOP_YML, dotnetCsproj, dotnetRegression } from './stack-fixtures.mts';
import {
  BS,
  CR,
  LF,
  NBSP,
  TAB,
  at8,
  check,
  diffOf,
  edited,
  entry,
  facts,
  kind,
  name,
  names,
  out,
  probe,
  split,
  without,
} from './core-shared.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { StackFacts } from '../factory/lib/core/presets/index.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';

/** Facts as a test builds them: StackFacts, or a damaged copy with a value of another type. */
interface Facts { files: Record<string, unknown>; dirs: unknown }
/** Is `x` a whole config, as mergeConfig over a whole config gives one: an object with every key DEFAULT_CONFIG has? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** `base` with `over` laid on it by mergeConfig, checked to be a whole config. */
const merged = (base: unknown, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};
/** The list at a path of keys under `x`, checked to be a list. */
const listAt = (x: unknown, ...keys: string[]): unknown[] => {
  const list = dig(x, ...keys);
  assert.ok(Array.isArray(list), `${keys.join('.')} is a list`);
  return list;
};
/** The list of strings at a path of keys under `x`, checked to be one. */
const stringsAt = (x: unknown, ...keys: string[]): string[] => {
  const list = listAt(x, ...keys);
  assert.ok(list.every((s): s is string => typeof s === 'string'), `${keys.join('.')} is a list of strings`);
  return list;
};
/** The config stackPreset applies for `facts`, checked to be there. */
const appliedConfig = (facts: unknown): Record<string, unknown> => {
  const { config } = stackPreset(facts);
  assert.ok(config, 'a preset applies');
  return config;
};
/** The escalatePaths a preset config adds, [] when it adds none, checked to be strings. */
const escalatePathsOf = (config: unknown): string[] => {
  const paths = dig(config, 'approval', 'escalatePaths') ?? [];
  assert.ok(Array.isArray(paths) && paths.every((p): p is string => typeof p === 'string'), 'escalatePaths is a list of strings');
  return paths;
};
/** The line at `i`, checked to be there. */
const lineAt = (ls: readonly string[], i: number): string => {
  const s = ls[i];
  assert.ok(s !== undefined, `line ${i}`);
  return s;
};


// Every StackFacts fixture each preset must match alone, by preset id; a sibling preset adds its own list (#369 AC8).
const PRESET_FIXTURES = {
  rails: [RAILS_FULL, RAILS_MINITEST, RAILS_BARE, PROBE_FACTS, GEMFILE_FACTS],
  django: [DJANGO_REQ_FACTS, DJANGO_PYPROJECT_FACTS, DJANGO_PIPFILE_FACTS, DJANGO_LOCK_FACTS, DJANGO_UV, DJANGO_POETRY, DJANGO_PIPENV, DJANGO_PIP, DJANGO_BARE],
  dotnet: [DOTNET_SOLUTION, DOTNET_PROJECT, DOTNET_CENTRAL],
  java: [JAVA_MAVEN, JAVA_GRADLE, JAVA_PLAIN_GRADLE],
  go: [GO_GOOSE, GO_MIGRATE, GO_PLAIN],
};

// ------------------------------------------------ stack presets (#117): a new install recognises a Rails project
{
const lines = (...ls: string[]) => ls.join(LF) + LF;
const TODAY_STEP = [
  '  1. Open factory/factory.config.json and set "checks" to the commands that prove a build is good',
  '     (lint, typecheck, tests, build). With none set, the factory guesses from package.json and similar.',
];
const NONE = { stack: null, matched: [], config: null };
const yes = (id: string) => ({ id, name: id, note: '', probes: ['x'], detect: () => true, config: () => ({ setup: [id] }) });
const withFiles = (facts: Facts, files: Record<string, unknown>, dirs = facts.dirs): Facts => ({ files: { ...facts.files, ...files }, dirs });
const without = (facts: Facts, key: string): Facts => { const files = { ...facts.files }; delete files[key]; return { files, dirs: facts.dirs }; };
const readTemplate = (): unknown => JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
const hasBreaker = (s: string) => new RegExp(LINE_BREAKERS.source).test(s);

test('stack presets: the Rails entry, its probes and the probe union are frozen (#117 AC1)', () => {
  assert.equal(STACK_PRESETS.length, 5);
  const [rails, django, dotnet, java, go] = STACK_PRESETS;
  assert.ok(rails && django && dotnet && java && go);
  assert.deepEqual([rails.id, rails.name, rails.note], ['rails', 'Ruby on Rails', RAILS_NOTE]);
  assert.deepEqual(rails.probes, ['Gemfile', 'Gemfile.lock', 'config/application.rb', 'config/database.yml', '.rubocop.yml', 'packwerk.yml', 'test']);
  assert.deepEqual([typeof rails.detect, typeof rails.config], ['function', 'function']);
  assert.deepEqual([django.id, django.name, django.note], ['django', 'Django', DJANGO_NOTE]);
  assert.deepEqual(django.probes, ['manage.py', 'pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'Pipfile', 'poetry.lock', 'uv.lock', 'ruff.toml', '.ruff.toml']);
  assert.deepEqual([typeof django.detect, typeof django.config], ['function', 'function']);
  assert.deepEqual([dotnet.id, dotnet.name, dotnet.note], ['dotnet', '.NET', DOTNET_NOTE]);
  assert.deepEqual(dotnet.probes, ['global.json', 'Directory.Packages.props', 'Directory.Build.props', 'ProjectSettings/ProjectVersion.txt']);
  assert.deepEqual(dotnet.rootGlobs, ['*.sln', '*.slnx', '*.slnf', '*.*proj']);
  assert.deepEqual([typeof dotnet.follow, typeof dotnet.detect, typeof dotnet.config], ['function', 'function', 'function']);
  for (const p of [rails, django, java, go]) assert.ok(!Object.hasOwn(p, 'rootGlobs') && !Object.hasOwn(p, 'follow'), p.id);
  assert.deepEqual([java.id, java.name, java.note], ['java', 'Java', JAVA_NOTE]);
  assert.deepEqual(java.probes, ['pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'gradle/libs.versions.toml', 'mvnw', 'gradlew']);
  assert.deepEqual([go.id, go.name, go.note], ['go', 'Go', GO_NOTE]);
  assert.deepEqual(go.probes, ['go.mod', '.golangci.yml', '.golangci.yaml', '.golangci.toml', '.golangci.json', 'sqlc.yaml', 'sqlc.yml', 'sqlc.json', 'atlas.hcl']);
  assert.deepEqual(STACK_PROBES, [...rails.probes, ...django.probes, ...dotnet.probes, ...java.probes, ...go.probes]);
  assert.equal(STACK_PROBES.length, 37);
  assert.deepEqual(STACK_ROOT_GLOBS, dotnet.rootGlobs);
  assert.deepEqual([STACK_ROOT_MAX, STACK_FOLLOW_MAX], [32, 64]);
  for (const v of [STACK_PRESETS, rails, rails.probes, django, django.probes, dotnet, dotnet.probes, dotnet.rootGlobs, java, java.probes, go, go.probes, STACK_PROBES, STACK_ROOT_GLOBS]) assert.ok(Object.isFrozen(v));
});

test('stack presets: Rails detection holds every Boundary probes row (#117 AC2)', () => {
  const lock = (edit: (ls: string[]) => unknown) => { const ls = [...PROBE_LINES]; edit(ls); return { ...PROBE_FACTS, files: { ...PROBE_FACTS.files, 'Gemfile.lock': lines(...ls) } }; };
  const at4 = (text: string) => lock((ls) => { ls[3] = '    ' + text; });
  const gemfile = (edit: (ls: string[]) => unknown) => { const ls = ['source "https://rubygems.org"', 'gem "rails", "~> 7.1"']; edit(ls); return withFiles(GEMFILE_FACTS, { 'Gemfile': lines(...ls) }); };
  const line2 = (text: string) => gemfile((ls) => { ls[1] = text; });
  const minusLine4 = lines(...PROBE_LINES.filter((_, i) => i !== 3));
  const rows: [string, unknown, boolean][] = [
    ['S1 missing', lock((ls) => ls.splice(3, 1)), false],
    ['S1 twice', lock((ls) => ls.splice(3, 0, lineAt(ls, 3))), true],
    ['S1 stray', lock((ls) => { ls[3] = '      rails (7.1.3)'; }), false],
    ['gem moved', lock((ls) => ls.push(...ls.splice(3, 1))), true],
    ['gem any', at4('railties (7.1.3)'), true],
    ['gem prefix', at4('rails-html-sanitizer (1.6.0)'), false],
    ['gem case', at4('Rails (7.1.3)'), false],
    ['gem no-space', at4('rails(7.1.3)'), false],
    ['version any', at4('rails (8.0.0.beta1)'), true],
    ['version platform', at4('rails (7.1.3-x86_64-linux)'), true],
    ['version crlf', withFiles(PROBE_FACTS, { 'Gemfile.lock': PROBE_LOCK.split(LF).join(CR + LF) }), true],
    ['version lone-cr', withFiles(PROBE_FACTS, { 'Gemfile.lock': PROBE_LOCK.split(LF).join(CR) }), false],
    ['S2 missing', gemfile((ls) => ls.splice(1, 1)), false],
    ['S2 twice', gemfile((ls) => ls.push(lineAt(ls, 1))), true],
    ['S2 stray', line2('# gem "rails", "~> 7.1"'), false],
    ['name any', line2("gem 'railties'"), true],
    ['name prefix', line2('gem "rails-controller-testing"'), false],
    ['name lock-wins', withFiles(GEMFILE_FACTS, { 'Gemfile.lock': minusLine4 }), false],
    ['name indented', line2(TAB + '  gem "rails"'), true],
    ['name paren', line2('gem("rails")'), false],
    ['name nbsp', line2('gem' + NBSP + '"rails"'), false],
    ['rest any', line2('gem "rails", github: "rails/rails"'), true],
    ['rest empty', line2('gem "rails"'), true],
    ['S3 missing', without(PROBE_FACTS, 'config/application.rb'), false],
    ['S3 twice', { files: PROBE_FACTS.files, dirs: ['config/application.rb'] }, true],
    ['S3 stray rename', { files: { 'test/dummy/config/application.rb': APP_RB, 'Gemfile.lock': PROBE_LOCK }, dirs: [] }, false],
    ['S3 stray dirs only', { files: { 'Gemfile.lock': PROBE_LOCK }, dirs: ['config/application.rb'] }, false],
  ];
  for (const [probe, facts, pass] of rows) {
    const r = stackPreset(facts);
    if (pass) assert.deepEqual([r.stack?.id, r.matched], ['rails', ['rails']], probe);
    else assert.deepEqual(r, NONE, probe);
  }
});

test('stack presets: the lock decides over the Gemfile, and rubocop needs .rubocop.yml (#117 AC3)', () => {
  const pinA = withFiles(GEMFILE_FACTS, { 'Gemfile.lock': lines(...PROBE_LINES.filter((_, i) => i !== 3)) });
  assert.deepEqual(stackPreset(pinA), NONE);
  const lockB = (...extra: string[]) => lines(...MINI_LINES.slice(0, 5), '    rubocop (1.60.0)', ...extra, ...MINI_LINES.slice(5));
  const pinB = withFiles(RAILS_BARE, { 'Gemfile': 'gem "rails"' + LF + 'gem "rubocop-shopify"' + LF, 'Gemfile.lock': lockB(), '.rubocop.yml': RUBOCOP_YML });
  assert.deepEqual(appliedConfig(pinB).checks, [{ name: 'rubocop', cmd: 'bundle exec rubocop' }]);
  const pinC = withFiles(without(RAILS_MINITEST, 'Gemfile.lock'), { 'Gemfile': RAILS_MINITEST.files.Gemfile + '  gem "rubocop-rails-omakase", require: false' + LF, '.rubocop.yml': RUBOCOP_YML });
  assert.deepEqual(appliedConfig(pinC).checks, [{ name: 'rubocop', cmd: 'bundle exec rubocop' }, { name: 'test', cmd: 'bundle exec rails test' }]);
  const bare = { approval: { escalatePaths: RAILS_ESCALATE }, setup: ['bundle install'] };
  assert.deepEqual(stackPreset(without(pinB, '.rubocop.yml')).config, bare);
  assert.deepEqual(stackPreset(withFiles(without(pinB, '.rubocop.yml'), { 'Gemfile.lock': lockB('    standard (1.33.0)') })).config, bare);
});

test('stack presets: the Rails config for a full app, a minitest app and a bare app (#117 AC4 to AC6)', () => {
  assert.deepEqual(stackPreset(RAILS_FULL).config, RAILS_FULL_CONFIG);
  assert.deepEqual(appliedConfig(without(RAILS_FULL, '.rubocop.yml')).checks, RAILS_FULL_CONFIG.checks.slice(1));
  assert.deepEqual(stackPreset(RAILS_MINITEST).config, {
    approval: { escalatePaths: RAILS_ESCALATE },
    setup: ['bundle install', 'bundle exec rails db:test:prepare'],
    checks: [{ name: 'test', cmd: 'bundle exec rails test' }],
    regression: { cmd: 'bundle exec rails test {files}', paths: ['test/**/*_test.rb'] },
  });
  assert.deepEqual(stackPreset(RAILS_BARE).config, { approval: { escalatePaths: RAILS_ESCALATE }, setup: ['bundle install'] });
  assert.deepEqual(listAt(appliedConfig(without(RAILS_FULL, 'packwerk.yml')), 'checks').map((c) => dig(c, 'name')), ['rubocop', 'rspec']);
  assert.deepEqual(appliedConfig(without(RAILS_MINITEST, 'config/database.yml')).setup, ['bundle install']);
});

test('stack presets: stackPreset returns the stack, the matched ids and a copy of the config (#117 AC7)', () => {
  const r = stackPreset(RAILS_FULL);
  assert.deepEqual(r, { stack: { id: 'rails', name: 'Ruby on Rails', note: RAILS_NOTE }, matched: ['rails'], config: RAILS_FULL_CONFIG });
  listAt(r.config, 'checks').push({ name: 'x', cmd: 'y' });
  assert.deepEqual(stackPreset(RAILS_FULL).config, RAILS_FULL_CONFIG);
});

test('stack presets: several matches apply none, and a broken entry is skipped (#117 AC8)', () => {
  const rails = STACK_PRESETS[0];
  assert.deepEqual(stackPreset({}, [yes('a'), yes('b')]), { stack: null, matched: ['a', 'b'], config: null });
  assert.deepEqual(stackPreset({}, [yes('a'), yes('a')]), { stack: null, matched: ['a', 'a'], config: null });
  for (const odd of [{ ...yes('t'), detect: () => 1 }, { get id() { throw new Error('x'); } }, { ...yes('boom'), detect() { throw new Error('boom'); } }, null, 'x', [], { ...yes('n'), id: 5 }, { ...yes('n'), name: null }, { ...yes('n'), detect: true }]) {
    const r = stackPreset(RAILS_FULL, [odd, rails]);
    assert.deepEqual([r.stack?.id, r.matched], ['rails', ['rails']]);
  }
  const configs: [string, unknown][] = [['c', () => ({ setup: [() => 1] })], ['d', 'x'], ['t', () => { throw new Error('t'); }], ['n', () => null], ['l', () => []]];
  for (const [id, config] of configs) {
    assert.deepEqual(stackPreset({}, [{ ...yes(id), config }]), { stack: null, matched: [id], config: null }, id);
  }
  const e = { stack: { id: 'e', name: 'e', note: '' }, matched: ['e'], config: { setup: ['e'] } };
  assert.deepEqual(stackPreset({}, [{ ...yes('e'), probes: 'x' }]), e);
  assert.deepEqual(stackPreset({}, [{ ...yes('e'), probes: ['x', 5] }]), e);
  assert.deepEqual(stackPreset({}, [{ ...yes('e'), note: 7 }]), e);
});

test('stack presets: stackPreset never throws (#117 AC9)', () => {
  for (const facts of [null, [null], Symbol(), { get files() { throw new Error('x'); } }, undefined, 5, 'x']) assert.deepEqual(stackPreset(facts), NONE);
  for (const presets of [null, [null], 'x', {}, [Symbol()]]) assert.deepEqual(stackPreset(RAILS_FULL, presets), NONE);
});

test('stack presets: only probe paths are read from the facts (#117 AC10)', () => {
  const seen: unknown[] = [];
  const spy = { ...yes('s'), probes: ['a', 'b'], detect: (facts: unknown) => { seen.push(facts); return true; } };
  stackPreset({ files: { a: 'A', b: 5, c: 'C', 'test/dummy/config/application.rb': 'x' }, dirs: ['b', 'c', 7, 'a'] }, [spy]);
  assert.deepEqual(seen, [{ files: { a: 'A' }, dirs: ['b', 'a'] }]);
  seen.length = 0;
  stackPreset({ files: { a: 'A' }, dirs: 'a' }, [spy]);
  assert.deepEqual(seen, [{ files: { a: 'A' }, dirs: [] }]);
  assert.deepEqual(stackPreset(withFiles(without(RAILS_FULL, 'config/application.rb'), { 'test/dummy/config/application.rb': APP_RB })), NONE);
  assert.deepEqual(stackPreset(withFiles(RAILS_FULL, { 'config/application.rb': 1 })), NONE);
});

test('stack presets: detection grows linearly with the Gemfile and the lock (#117 AC11)', () => {
  const gemfile = (text: string) => ({ files: { 'config/application.rb': APP_RB, 'Gemfile': text }, dirs: [] });
  const shapes: [string, (size: number) => { files: Record<string, string>; dirs: string[] }][] = [
    ['one long white-space run', (size) => gemfile(Array.from({ length: size }, (_, i) => (i % 2 ? TAB : ' ')).join('') + 'gem' + TAB + LF)],
    ['many short gem lines', (size) => gemfile(Array.from({ length: Math.floor(size / 4) }, () => '  ' + TAB + 'gem' + TAB).join(LF) + LF)],
    ['many four-space lock lines', (size) => ({ files: { 'config/application.rb': APP_RB, 'Gemfile.lock': ('    ' + LF).repeat(size) }, dirs: [] })],
  ];
  for (const [label, make] of shapes) {
    assert.ok(Object.values(make(1000).files).join('').length <= 8 * 1000, label);
    assertLinear(label, (size) => { const facts = make(size); return () => stackPreset(facts); });
  }
});

test('stack presets: applyPreset appends to lists, merges objects and replaces the rest (#117 AC12)', () => {
  assert.deepEqual(applyPreset({ setup: null }, { setup: ['a'] }), { setup: ['a'] });
  assert.deepEqual(applyPreset({}, { regression: { cmd: 'c {files}', paths: ['p'] } }), { regression: { cmd: 'c {files}', paths: ['p'] } });
  assert.deepEqual(applyPreset({}, { approval: { escalatePaths: ['x/**'] } }, { approval: { autoMerge: false, escalatePaths: ['d/**'] } }), { approval: { escalatePaths: ['d/**', 'x/**'] } });
  assert.deepEqual(applyPreset({ checks: { a: 1 } }, { checks: ['x'] }).checks, ['x']);
  assert.deepEqual(applyPreset({ checks: [{ cmd: 'c', name: 'n' }] }, { checks: [{ name: 'n', cmd: 'c' }, { cmd: 'c', name: 'n' }] }).checks, [{ cmd: 'c', name: 'n' }, { name: 'n', cmd: 'c' }]);
  assert.deepEqual(applyPreset({ a: 1, b: [1] }, { a: 2, c: 3 }), { a: 2, b: [1], c: 3 });
  assert.deepEqual(applyPreset('x', { a: 1 }), { a: 1 });
  const template = readTemplate();
  const config = stackPreset(RAILS_FULL).config;
  assert.deepEqual(dig(applyPreset(template, config), 'approval', 'escalatePaths'), [...listAt(template, 'approval', 'escalatePaths'), ...RAILS_ESCALATE]);
  assert.equal(listAt(template, 'approval', 'escalatePaths').length, 6);
  assert.deepEqual(dig(mergeConfig(template, config), 'approval', 'escalatePaths'), RAILS_ESCALATE);
});

test('stack presets: applyPreset is idempotent, never mutates and keeps a __proto__ key own (#117 AC13)', () => {
  const template = readTemplate();
  for (const facts of [RAILS_FULL, RAILS_MINITEST, RAILS_BARE]) {
    const config = stackPreset(facts).config;
    const [t, c] = [JSON.stringify(template), JSON.stringify(config)];
    const once = applyPreset(template, config);
    assert.deepEqual(applyPreset(once, config), once);
    const pushAll = (v: unknown): void => { if (Array.isArray(v)) { v.push('z'); v.forEach(pushAll); } else if (v && typeof v === 'object') Object.values(v).forEach(pushAll); };
    pushAll(once);
    assert.deepEqual([JSON.stringify(template), JSON.stringify(config)], [t, c]);
  }
  const copy = applyPreset(template, null);
  assert.deepEqual(copy, template);
  listAt(copy, 'checks').push('z');
  assert.notDeepEqual(copy.checks, dig(template, 'checks'));
  const r = applyPreset({}, JSON.parse('{"__proto__": {"x": 1}}'));
  assert.ok(Object.hasOwn(r, '__proto__'));
  assert.deepEqual(Object.getOwnPropertyDescriptor(r, '__proto__')?.value, { x: 1 });
  assert.equal(Object.getPrototypeOf(r), Object.prototype);
});

test('stack presets: describePreset prints the applied, found and none forms (#117 AC14)', () => {
  assert.deepEqual(describePreset(stackPreset(RAILS_FULL)), RAILS_STACK_LINES);
  assert.deepEqual(describePreset({ stack: null, matched: ['a', 'b'], config: null }), ['Stack: found a, b; no preset applied']);
  assert.deepEqual(describePreset(stackPreset({}, [yes('a'), yes('a')])), ['Stack: found a, a; no preset applied']);
  assert.deepEqual(describePreset({ stack: { name: 'n' }, matched: ['n'], config: { setup: ['s', 's'] } }), ['Stack: n (preset applied)', '  setup: s', '  setup: s']);
  assert.deepEqual(describePreset({ stack: { name: 'n' }, matched: ['a', 'b'], config: null }), ['Stack: n (preset applied)']);
  for (const v of [null, [null], { get stack() { throw new Error('x'); } }, undefined, Symbol(), { stack: null, matched: [] }, { matched: [5] }]) {
    assert.deepEqual(describePreset(v), ['Stack: none detected']);
  }
  const config = { checks: [{ name: 'x', cmd: 'a' + String.fromCharCode(10) + 'b' }, null, { name: 'y' }], regression: { cmd: 'r', paths: [] }, slop: { rules: [{ name: 'q' }, { severity: 'flag' }] }, approval: { escalatePaths: [] } };
  assert.deepEqual(describePreset({ stack: { name: 'n' }, config }), ['Stack: n (preset applied)', '  check x: a b', '  regression: r', '  slop rule q']);
});

test('stack presets: every preset only adds plain config the factory can read (#117 AC15)', () => {
  const template = readTemplate();
  const ids = STACK_PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  const prefixes = (before: unknown, after: unknown, path: string) => {
    assert.ok(isPlain(before) && isPlain(after), path);
    for (const [k, v] of Object.entries(before)) {
      if (Array.isArray(v)) assert.deepEqual(listAt(after, k).slice(0, v.length), v, `${path}.${k}`);
      else if (v && typeof v === 'object') prefixes(v, after[k], `${path}.${k}`);
    }
  };
  for (const preset of STACK_PRESETS) {
    assert.match(preset.id, /^[a-z][a-z0-9-]*$/);
    for (const s of [preset.name, preset.note]) assert.ok(typeof s === 'string' && !hasBreaker(s));
    for (const p of preset.probes) assert.ok(!p.startsWith('/') && !p.includes(String.fromCharCode(92)) && !p.split('/').includes('..') && !p.split('/').includes(''), p);
    for (const facts of [RAILS_FULL, RAILS_MINITEST, RAILS_BARE, { files: {}, dirs: [] }, ...PRESET_FIXTURES.django, PLAIN_PYTHON, ...PRESET_FIXTURES.dotnet, DOTNET_UNITY, ...PRESET_FIXTURES.java, ...PRESET_FIXTURES.go]) {
      const config = preset.config(facts);
      assert.deepEqual(JSON.parse(JSON.stringify(config)), config);
      assert.ok(Object.keys(config).every((k) => ['approval', 'setup', 'checks', 'regression', 'slop'].includes(k)));
      assert.deepEqual(compileSlopRules(config.slop?.rules).problems, []);
      if (config.regression) {
        assert.ok(config.regression.cmd.split('{files}').length <= 2, 'a regression command holds {files} at most once (#467)');
        assert.ok(config.regression.paths.length > 0 && config.regression.paths.every((p) => typeof p === 'string' && p));
      }
      if (config.regression?.results !== undefined) assert.deepEqual(dig(resultsSetting(config.regression.results), 'error'), undefined);
      for (const check of config.checks ?? []) {
        assert.ok([['name', 'cmd'], ['name', 'cmd', 'results']].some((keys) => JSON.stringify(Object.keys(check)) === JSON.stringify(keys)), Object.keys(check).join());
        assert.ok(check.name && check.cmd && typeof check.name === 'string' && typeof check.cmd === 'string');
        if (check.results !== undefined) assert.deepEqual(dig(resultsSetting(check.results), 'error'), undefined);
      }
      prefixes(template, applyPreset(template, config), 'template');
    }
  }
  const migration = (p: string) => matchesAny(p, RAILS_ESCALATE);
  assert.ok(['db/migrate/x.rb', 'db/animals_migrate/x.rb', 'db/schema.rb', 'db/animals_schema.rb'].every(migration));
});

test('stack presets: presetNextStep prints the review step for an applied preset, else the default step (#117 AC36)', () => {
  assert.deepEqual(presetNextStep(stackPreset(RAILS_FULL)), RAILS_STEP);
  const one = ['  1. Review what the e preset added to factory/factory.config.json, listed under Stack above, and change anything that does not fit.'];
  assert.deepEqual(presetNextStep({ stack: { id: 'e', name: 'e', note: '' }, matched: ['e'], config: {} }), one);
  assert.deepEqual(presetNextStep({ stack: { id: 'e', name: 'e', note: '  ' }, matched: ['e'], config: {} }), one);
  const split = presetNextStep({ stack: { name: 'n', note: 'a' + String.fromCharCode(10) + 'b' }, matched: ['a', 'b'], config: null });
  assert.deepEqual(split.length, 2);
  assert.equal(split[1], '     a b');
  for (const v of [null, [null], Symbol(), undefined, { stack: null, matched: ['a', 'b'], config: null }, { get stack() { throw new Error('x'); } }, { stack: { get name() { throw new Error('x'); } } }, { stack: { name: Symbol() }, matched: [], config: null }]) {
    assert.deepEqual(presetNextStep(v), TODAY_STEP);
  }
  assert.equal(presetNextStep({ stack: { name: 'n', note: LF + CR }, matched: ['n'], config: null }).length, 1);
  presetNextStep(null).push('x');
  assert.deepEqual(presetNextStep(null), TODAY_STEP);
  const thrown = presetNextStep({ get stack() { throw new Error('x'); } });
  thrown.push('x');
  assert.deepEqual(presetNextStep({ get stack() { throw new Error('x'); } }), TODAY_STEP);
});
}

// ------------------------------------------------ stack presets (#369): a new install recognises a Django project
{
const lines = (...ls: string[]) => ls.join(LF) + LF;
const NONE = { stack: null, matched: [], config: null };
const withFiles = (facts: Facts, files: Record<string, unknown>, dirs = facts.dirs): Facts => ({ files: { ...facts.files, ...files }, dirs });
const without = (facts: Facts, key: string): Facts => { const files = { ...facts.files }; delete files[key]; return { files, dirs: facts.dirs }; };
const readTemplate = (): unknown => JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
const MANAGE_TEST = 'python manage.py test --noinput';
const RUFF_BASE = { files: { 'manage.py': DJANGO_MANAGE, 'pyproject.toml': lines('[project]', 'dependencies = [', '    "django",', ']') }, dirs: [] };

test('stack presets: Django detection holds every Boundary probes row (#369 AC2)', () => {
  /** An edit of a file's lines. */
  type Edit = (ls: string[]) => unknown;
  const edited = (facts: Facts, path: string, base: readonly string[], edit: Edit) => { const ls = [...base]; edit(ls); return withFiles(facts, { [path]: lines(...ls) }); };
  const req = (edit: Edit) => edited(DJANGO_REQ_FACTS, 'requirements.txt', DJANGO_REQ_LINES, edit);
  const py = (edit: Edit) => edited(DJANGO_PYPROJECT_FACTS, 'pyproject.toml', DJANGO_PYPROJECT_LINES, edit);
  const pip = (edit: Edit) => edited(DJANGO_PIPFILE_FACTS, 'Pipfile', DJANGO_PIPFILE_LINES, edit);
  const lock = (edit: Edit) => edited(DJANGO_LOCK_FACTS, 'uv.lock', DJANGO_LOCK_LINES, edit);
  const line2 = (text: string) => req((ls) => { ls[1] = text; });
  const entry = (text: string) => py((ls) => { ls[3] = text; });
  const key = (text: string) => pip((ls) => { ls[4] = text; });
  const locked = (text: string) => lock((ls) => { ls[3] = text; });
  const reqText = DJANGO_REQ_FACTS.files['requirements.txt'];
  const lockText = DJANGO_LOCK_FACTS.files['uv.lock'];
  const manageOnly = (files: Record<string, string>) => ({ files: { 'manage.py': DJANGO_MANAGE, ...files }, dirs: [] });
  const rows: [string, unknown, boolean][] = [
    ['S1 missing', without(DJANGO_REQ_FACTS, 'manage.py'), false],
    ['S1 twice', { files: DJANGO_REQ_FACTS.files, dirs: ['manage.py'] }, true],
    ['S1 stray rename', { files: { 'src/manage.py': DJANGO_MANAGE, 'requirements.txt': reqText }, dirs: [] }, false],
    ['S1 stray dirs only', { files: { 'requirements.txt': reqText }, dirs: ['manage.py'] }, false],
    ['S2 missing', req((ls) => ls.splice(1, 1)), false],
    ['S2 twice', req((ls) => ls.push(lineAt(ls, 1))), true],
    ['S2 stray', line2('# Django==5.1.4'), false],
    ['req any', line2('django==5.1.4'), true],
    ['req extras', line2('Django[argon2]>=5.1'), true],
    ['req prefix', line2('django-environ==0.11.2'), false],
    ['req trailing', line2('django_'), false],
    ['req indented', line2('  Django==5.1.4'), true],
    ['req nbsp', line2(NBSP + 'Django==5.1.4'), true],
    ['req devfile', manageOnly({ 'requirements-dev.txt': reqText }), true],
    ['req otherfile', manageOnly({ 'requirements/base.txt': reqText }), false],
    ['req crlf', withFiles(DJANGO_REQ_FACTS, { 'requirements.txt': reqText.split(LF).join(CR + LF) }), true],
    ['req lonecr', withFiles(DJANGO_REQ_FACTS, { 'requirements.txt': reqText.split(LF).join(CR) }), false],
    ['req option', line2('-r django.txt'), false],
    ['spec any', line2('Django>=5.1,<6'), true],
    ['spec empty', line2('Django'), true],
    ['spec url', line2('Django @ https://example.invalid/django.tar.gz'), true],
    ['S3 missing', py((ls) => ls.splice(3, 1)), false],
    ['S3 twice', py((ls) => ls.splice(3, 0, lineAt(ls, 3))), true],
    ['S3 stray', py((ls) => { ls[0] = '[tool.isort]'; }), false],
    ['entry any', entry('    "Django[argon2]>=5.1",'), true],
    ['entry single', entry("    'django>=5.1',"), true],
    ['entry prefix', entry('    "django-ninja>=1.3",'), false],
    ['entry oneline', py((ls) => ls.splice(2, 4, 'dependencies = ["django>=5.1", "requests"]')), false],
    ['entry poetry', withFiles(DJANGO_PYPROJECT_FACTS, { 'pyproject.toml': lines('[tool.poetry.dependencies]', 'python = "^3.12"', 'Django = "^5.1"') }), true],
    ['entry group', withFiles(DJANGO_PYPROJECT_FACTS, { 'pyproject.toml': lines('[project]', 'name = "shop"', '', '[dependency-groups]', 'web = [', '    "django>=5.1",', ']') }), false],
    ['tail any', entry('    "django"'), true],
    ['S4 missing', pip((ls) => ls.splice(4, 1)), false],
    ['S4 twice', pip((ls) => ls.push(lineAt(ls, 4))), true],
    ['S4 stray', pip((ls) => { ls[3] = '[requires]'; }), false],
    ['key any', key('Django = ">=5.1"'), true],
    ['key quoted', key('"django" = "*"'), false],
    ['key prefix', key('django-cors-headers = "*"'), false],
    ['key dev', pip((ls) => { ls.splice(4, 1); ls.push('django = "*"'); }), true],
    ['key comment', key('# django = "*"'), false],
    ['value any', key('django = {version = ">=5.1", extras = ["argon2"]}'), true],
    ['S5 missing', lock((ls) => ls.splice(3, 1)), false],
    ['S5 twice', lock((ls) => ls.push(lineAt(ls, 3))), true],
    ['S5 stray', lock((ls) => { ls[3] = 'name = "shop"'; ls[6] = '    { name = "django" },'; }), false],
    ['locked any', locked('name = "Django"'), true],
    ['locked prefix', locked('name = "django-stubs"'), false],
    ['locked indented', locked('  name = "django"'), false],
    ['locked tight', locked('name="django"'), false],
    ['locked poetry', manageOnly({ 'poetry.lock': lockText }), true],
    ['locked crlf', withFiles(DJANGO_LOCK_FACTS, { 'uv.lock': lockText.split(LF).join(CR + LF) }), true],
  ];
  assert.equal(rows.length, 49);
  for (const [probe, facts, pass] of rows) {
    const r = stackPreset(facts);
    if (pass) assert.deepEqual([r.stack?.id, r.matched], ['django', ['django']], probe);
    else assert.deepEqual(r, NONE, probe);
  }
  assert.equal(stackPreset(withFiles(DJANGO_REQ_FACTS, { 'manage.py': '' })).stack?.id, 'django');
  assert.deepEqual(stackPreset(PLAIN_PYTHON), NONE);
  assert.deepEqual(stackPreset(withFiles(PLAIN_PYTHON, { 'manage.py': DJANGO_MANAGE })), NONE);
});

test('stack presets: any probed file is evidence of a Django dependency, the lock included (#369 AC3)', () => {
  assert.deepEqual(appliedConfig(DJANGO_UV).checks, DJANGO_UV_CONFIG.checks);
  assert.deepEqual(appliedConfig(without(DJANGO_UV, 'uv.lock')).checks, [{ name: 'ruff', cmd: 'ruff check' }, { name: 'test', cmd: MANAGE_TEST }]);
  const lockWithoutDjango = lines('version = 1', '', '[[package]]', 'name = "asgiref"', 'version = "3.8.1"');
  assert.deepEqual(stackPreset(withFiles(DJANGO_PYPROJECT_FACTS, { 'uv.lock': lockWithoutDjango })).matched, ['django']);
});

test('stack presets: the Django installer is the first the files show (#369 AC4)', () => {
  assert.deepEqual(appliedConfig(withFiles(DJANGO_UV, { 'requirements.txt': lines('Django') })).setup, ['uv sync --locked']);
  assert.deepEqual(appliedConfig({ files: { 'manage.py': DJANGO_MANAGE, 'requirements-dev.txt': lines('Django') }, dirs: [] }).setup, ['python -m pip install -r requirements-dev.txt']);
  assert.ok(!Object.hasOwn(appliedConfig(DJANGO_BARE), 'setup'));
});

test('the Django ruff check follows ruff.toml and [tool.ruff] tables, not [tool.ruffle] (#369 AC5)', () => {
  const testOnly = [{ name: 'test', cmd: MANAGE_TEST }];
  const withRuff = [{ name: 'ruff', cmd: 'ruff check' }, ...testOnly];
  const appended = (line: string) => withFiles(RUFF_BASE, { 'pyproject.toml': RUFF_BASE.files['pyproject.toml'] + line + LF });
  assert.deepEqual(appliedConfig(RUFF_BASE).checks, testOnly);
  assert.deepEqual(appliedConfig(withFiles(RUFF_BASE, { 'ruff.toml': '' })).checks, withRuff);
  assert.deepEqual(appliedConfig(appended('[tool.ruff.lint]')).checks, withRuff);
  assert.deepEqual(appliedConfig(appended('[tool.ruffle]')).checks, testOnly);
});

test('stack presets: the Django config for each installer (#369 AC5, AC6)', () => {
  const slop = { rules: DJANGO_RULES };
  assert.deepEqual(stackPreset(DJANGO_UV).config, DJANGO_UV_CONFIG);
  assert.deepEqual(stackPreset(DJANGO_POETRY).config, { setup: ['poetry install --no-root'], checks: [{ name: 'pytest', cmd: 'poetry run pytest --junitxml=.factory/pytest-junit.xml', results: '.factory/pytest-junit.xml' }], regression: { cmd: 'poetry run pytest {files} --junitxml=.factory/regression-junit.xml', paths: DJANGO_TEST_PATHS, results: '.factory/regression-junit.xml' }, slop });
  assert.deepEqual(stackPreset(DJANGO_PIPENV).config, { setup: ['pipenv sync --dev'], checks: [{ name: 'ruff', cmd: 'pipenv run ruff check' }, { name: 'test', cmd: 'pipenv run python manage.py test --noinput' }], slop });
  assert.deepEqual(stackPreset(DJANGO_PIP).config, { setup: ['python -m pip install -r requirements.txt -r requirements-dev.txt'], checks: [{ name: 'ruff', cmd: 'python -m ruff check' }, { name: 'pytest', cmd: 'python -m pytest --junitxml=.factory/pytest-junit.xml', results: '.factory/pytest-junit.xml' }], regression: { cmd: 'python -m pytest {files} --junitxml=.factory/regression-junit.xml', paths: DJANGO_TEST_PATHS, results: '.factory/regression-junit.xml' }, slop });
  assert.deepEqual(stackPreset(DJANGO_BARE).config, { checks: [{ name: 'ruff', cmd: 'ruff check' }, { name: 'test', cmd: MANAGE_TEST }], slop });
  assert.deepEqual(stackPreset(DJANGO_UV), { stack: { id: 'django', name: 'Django', note: DJANGO_NOTE }, matched: ['django'], config: DJANGO_UV_CONFIG });
  for (const facts of [DJANGO_UV, DJANGO_POETRY, DJANGO_PIPENV, DJANGO_PIP, DJANGO_BARE]) assert.ok(!Object.hasOwn(appliedConfig(facts), 'approval'));
});

test('stack presets: the Django migration rules flag raw SQL, no transaction and a state split (#369 AC7)', () => {
  assert.deepEqual(compileSlopRules(DJANGO_RULES).problems, []);
  const config = merged(DEFAULT_CONFIG, { slop: { rules: DJANGO_RULES } });
  const fired = (line: string, path = 'shop/migrations/0002_x.py') => scanDiff(diffOf(path, [line], { isNew: true }), '', config).findings
    .filter((f) => f.rule.startsWith('django-')).map((f) => [f.rule, f.severity, f.blocking]);
  const flag = (...names: string[]) => names.map((name) => [`django-migration-${name}`, 'flag', false]);
  assert.deepEqual(fired('migrations.RunSQL("x")'), flag('raw-sql'));
  for (const line of ['atomic = False', 'atomic=False', '    atomic  =  False,']) assert.deepEqual(fired(line), flag('non-atomic'), line);
  assert.deepEqual(fired('migrations.SeparateDatabaseAndState('), flag('state-split'));
  assert.deepEqual(fired('        migrations.SeparateDatabaseAndState(database_operations=[migrations.RunSQL("DROP TABLE shop_legacy")]),'), flag('raw-sql', 'state-split'));
  for (const line of ['RunSQL ("x")', 'XRunSQL(', 'atomic = Falsey', 'nonatomic = False', 'atomic = false']) assert.deepEqual(fired(line), [], line);
  assert.deepEqual(fired('migrations.RunSQL("x")', 'shop/management/commands/backfill.py'), []);
  assert.deepEqual(fired('migrations.RunSQL("x")', 'shop/migrations/sub/x.py'), []);
});

test('stack presets: detection stays strict across presets (#369 AC8)', () => {
  for (const [id, fixtures] of Object.entries(PRESET_FIXTURES)) {
    for (const facts of fixtures) assert.deepEqual(stackPreset(facts).matched, [id], JSON.stringify(Object.keys(facts.files)));
  }
  assert.deepEqual(stackPreset(PLAIN_PYTHON), NONE);
  const both = stackPreset({ files: { ...RAILS_BARE.files, ...DJANGO_REQ_FACTS.files }, dirs: [] });
  assert.deepEqual(both, { stack: null, matched: ['rails', 'django'], config: null });
  assert.deepEqual(describePreset(both), ['Stack: found rails, django; no preset applied']);
  assert.deepEqual(stackPreset({ files: { ...RAILS_BARE.files, 'Tools.csproj': DOTNET_WEB_CSPROJ }, dirs: [] }), { stack: null, matched: ['rails', 'dotnet'], config: null });
  assert.deepEqual(stackPreset({ files: { ...DJANGO_REQ_FACTS.files, 'Shop.sln': DOTNET_SOLUTION.files['Shop.sln'] }, dirs: [] }).matched, ['django', 'dotnet']);
  assert.deepEqual(stackPreset({ files: { ...RAILS_BARE.files, ...JAVA_MAVEN.files }, dirs: [] }).matched, ['rails', 'java']);
  // A Rails or Django project that carries a go.mod for a tool matches two presets, so neither applies.
  assert.deepEqual(stackPreset({ files: { ...RAILS_BARE.files, ...GO_PLAIN.files }, dirs: [] }), { stack: null, matched: ['rails', 'go'], config: null });
  assert.deepEqual(stackPreset({ files: { ...DJANGO_REQ_FACTS.files, ...GO_PLAIN.files }, dirs: [] }).matched, ['django', 'go']);
});

test('stack presets: Go is detected by a go.mod with a module line, and by nothing else (#372)', () => {
  const go = STACK_PRESETS.find((p) => p.id === 'go');
  assert.ok(go);
  for (const mod of [GO_PLAIN_MOD, GO_MOD, '// tools' + LF + 'module tools' + CR + LF]) assert.ok(go.detect({ files: { 'go.mod': mod }, dirs: [] }), mod);
  const others: Record<string, string>[] = [{}, { 'go.mod': '' }, { 'go.mod': 'go 1.23' + LF }, { 'go.mod': '// module x' + LF }, { 'go.sum': 'x' }, { 'tools/go.mod': GO_PLAIN_MOD }, { '.golangci.yml': 'x' }];
  for (const files of others) {
    assert.equal(go.detect({ files, dirs: [] }), false, JSON.stringify(files));
  }
});

test('stack presets: Go checks vet and test, and golangci-lint only with its config at the root (#372)', () => {
  const checks = (files: Record<string, string>) => listAt(appliedConfig({ files, dirs: [] }), 'checks').map((c) => dig(c, 'cmd'));
  assert.deepEqual(checks(GO_PLAIN.files), ['go vet ./...', 'go test ./...']);
  for (const name of ['.golangci.yml', '.golangci.yaml', '.golangci.toml', '.golangci.json']) assert.deepEqual(checks({ ...GO_PLAIN.files, [name]: 'x' }), ['go vet ./...', 'golangci-lint run', 'go test ./...'], name);
  for (const facts of PRESET_FIXTURES.go) {
    const config = appliedConfig(facts);
    assert.ok(!Object.hasOwn(config, 'setup'), 'go test fetches modules itself');
    assert.deepEqual(config.regression, { cmd: 'go test -json ./...', paths: ['**/*_test.go'] }, 'go test runs packages, not files, so the regression check runs every package (#467)');
  }
});

test('stack presets: Go escalates only the migration paths the default misses, for the tools the module uses (#372)', () => {
  const escalate = (files: Record<string, string>) => escalatePathsOf(appliedConfig({ files: { 'go.mod': GO_PLAIN_MOD, ...files }, dirs: [] }));
  const mod = (...ls: string[]) => ({ 'go.mod': ['module x', '', ...ls].join(LF) + LF });
  assert.deepEqual(escalate({}), []);
  assert.deepEqual(escalate(GO_GOOSE.files), ['**/migration/**']);
  assert.deepEqual(escalate(GO_MIGRATE.files), ['**/*.up.sql', '**/*.down.sql', '**/migration/**']);
  assert.deepEqual(escalate(mod('require ariga.io/atlas v0.28.0')), ['**/schema.hcl', '**/*.schema.hcl', '**/schema.sql']);
  assert.deepEqual(escalate({ 'atlas.hcl': 'env "dev" {}' }), ['**/schema.hcl', '**/*.schema.hcl', '**/schema.sql']);
  assert.deepEqual(escalate({ 'sqlc.yaml': 'version: "2"' }), ['**/schema.sql', '**/schema/*.sql']);
  assert.deepEqual(escalate(mod('tool github.com/sqlc-dev/sqlc/cmd/sqlc')), ['**/schema.sql', '**/schema/*.sql'], 'a Go 1.24 tool directive');
  assert.deepEqual(escalate(mod('tool (', '	github.com/pressly/goose/v3/cmd/goose', ')', 'require github.com/golang-migrate/migrate/v4 v4.18.1')), ['**/*.up.sql', '**/*.down.sql', '**/migration/**']);
  // A commented requirement, a lookalike module and a mention outside a directive do not count.
  assert.deepEqual(escalate(mod('// require github.com/pressly/goose/v3 v3.22.1')), []);
  assert.deepEqual(escalate(mod('require github.com/pressly/goosebumps v1.0.0')), []);
  assert.deepEqual(escalate(mod('replace github.com/pressly/goose/v3 => ../goose')), []);
  const hit = (path: string, globs: string[]) => globs.some((g) => globToRegExp(g).test(path));
  const migrate = escalate(GO_MIGRATE.files);
  assert.ok(hit('db/1700000000_add_note.up.sql', migrate) && hit('internal/store/migration/0002_note.sql', migrate));
  assert.ok(!hit('db/queries/orders.sql', migrate));
});

test('stack presets: Java is detected by a Maven or Gradle build file at the root, and by nothing else (#371)', () => {
  const java = STACK_PRESETS.find((p) => p.id === 'java');
  assert.ok(java);
  for (const name of ['pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']) assert.ok(java.detect({ files: { [name]: 'x' + LF }, dirs: [] }), name);
  const others: Record<string, string>[] = [{}, { mvnw: MVNW }, { gradlew: GRADLEW }, { 'gradle/libs.versions.toml': JAVA_CATALOG }, { 'src/Main.java': 'class Main {}' }, { 'app/build.gradle': 'x' }];
  for (const files of others) {
    assert.equal(java.detect({ files, dirs: [] }), false, JSON.stringify(Object.keys(files)));
  }
});

test('stack presets: the Java check follows the build tool and its wrapper (#371)', () => {
  const checks = (files: Record<string, string>) => dig(appliedConfig({ files, dirs: [] }), 'checks') ?? null;
  const pom = JAVA_POM;
  const gradle = JAVA_GRADLE_KTS;
  assert.deepEqual(checks({ 'pom.xml': pom, mvnw: MVNW }), [{ name: 'test', cmd: './mvnw -B test' }]);
  assert.deepEqual(checks({ 'pom.xml': pom }), [{ name: 'test', cmd: 'mvn -B test' }]);
  assert.deepEqual(checks({ 'build.gradle.kts': gradle, gradlew: GRADLEW }), [{ name: 'test', cmd: './gradlew test' }]);
  assert.deepEqual(checks({ 'settings.gradle': 'x' }), [{ name: 'test', cmd: 'gradle test' }]);
  // Both builds at the root: the wrapper decides, and with both wrappers or neither the preset sets no check.
  assert.deepEqual(checks({ 'pom.xml': pom, 'build.gradle': gradle, gradlew: GRADLEW }), [{ name: 'test', cmd: './gradlew test' }]);
  assert.deepEqual(checks({ 'pom.xml': pom, 'build.gradle': gradle, mvnw: MVNW }), [{ name: 'test', cmd: './mvnw -B test' }]);
  assert.equal(checks({ 'pom.xml': pom, 'build.gradle': gradle }), null);
  assert.equal(checks({ 'pom.xml': pom, 'build.gradle': gradle, mvnw: MVNW, gradlew: GRADLEW }), null);
  for (const facts of PRESET_FIXTURES.java) {
    const config = appliedConfig(facts);
    assert.ok(!Object.hasOwn(config, 'setup'), 'Maven and Gradle need no separate setup');
    if (config.checks) {
      const cmd = dig(listAt(config, 'checks')[0], 'cmd');
      assert.ok(typeof cmd === 'string', 'the check has a command');
      assert.deepEqual(config.regression, { cmd, paths: ['**/src/test/**'], results: cmd.includes('gradle') ? 'build/test-results/test' : 'target/surefire-reports' }, 'the whole suite, read from the JUnit XML the build writes by default (#467)');
    } else assert.ok(!Object.hasOwn(config, 'regression'));
  }
});

test('stack presets: Java escalates Flyway and Liquibase migrations only when a build file names the tool (#371)', () => {
  const escalate = (files: Record<string, string>) => escalatePathsOf(appliedConfig({ files, dirs: [] }));
  assert.deepEqual(escalate(JAVA_MAVEN.files), JAVA_FLYWAY_PATHS);
  assert.deepEqual(escalate(JAVA_GRADLE.files), JAVA_LIQUIBASE_PATHS);
  assert.deepEqual(escalate(JAVA_PLAIN_GRADLE.files), JAVA_FLYWAY_PATHS, 'the version catalog names Flyway');
  assert.deepEqual(escalate({ 'pom.xml': JAVA_POM.replace('</dependencies>', '<dependency><groupId>org.liquibase</groupId></dependency></dependencies>') }), [...JAVA_FLYWAY_PATHS, ...JAVA_LIQUIBASE_PATHS]);
  assert.deepEqual(escalate({ 'build.gradle': 'plugins { id "java" }' + LF }), []);
  assert.deepEqual(escalate({ 'build.gradle': 'x', 'docs/flyway.md': 'org.flywaydb' }), [], 'only build files count');
  const matches = (path: string) => JAVA_FLYWAY_PATHS.some((g) => globToRegExp(g).test(path));
  assert.ok(matches('src/main/resources/db/migration/V2__add_note.sql'));
  assert.ok(matches('orders/src/main/resources/db/migration/V2__add_note.sql'), 'a module of a multi-module build');
  assert.ok(!matches('src/main/resources/db/migrations/V2__add_note.sql'));
  assert.ok(!matches('src/main/java/db/Migration.java'));
});

test('stack presets: the installer lines for a Django project name no escalation (#369 AC9)', () => {
  assert.deepEqual(describePreset(stackPreset(DJANGO_UV)), DJANGO_STACK_LINES);
  assert.deepEqual(presetNextStep(stackPreset(DJANGO_UV)), DJANGO_STEP);
  assert.ok(DJANGO_STACK_LINES.every((l) => !l.includes('escalate')));
});

test('stack presets: the default escalation already covers Django migrations (#369 AC10)', () => {
  const template = readTemplate();
  assert.deepEqual(dig(applyPreset(template, DJANGO_UV_CONFIG), 'approval', 'escalatePaths'), dig(template, 'approval', 'escalatePaths'));
  assert.equal(listAt(template, 'approval', 'escalatePaths').length, 6);
  assert.equal(listAt(template, 'approval', 'escalatePaths')[0], '**/migrations/**');
  assert.ok(matchesAny('shop/migrations/0002_backfill_order_totals.py', stringsAt(template, 'approval', 'escalatePaths')));
});

test('stack presets: Django detection and config grow linearly with each probed file (#369 AC11)', () => {
  const half = (size: number) => Math.floor(size / 2);
  const shapes: [string, string, (size: number) => string][] = [
    ['a long requirement name', 'requirements.txt', (size) => 'a'.repeat(size) + LF],
    ['many packages headers', 'Pipfile', (size) => ('[packages]' + LF).repeat(Math.floor(size / 11))],
    ['one long white-space run in a Pipfile', 'Pipfile', (size) => '[packages]' + LF + (' ' + TAB).repeat(half(size)) + 'x' + LF],
    ['a long dashed poetry key', 'pyproject.toml', (size) => '[tool.poetry.dependencies]' + LF + 'a-'.repeat(half(size)) + LF],
    ['many open lock names', 'uv.lock', (size) => ('name = "x' + LF).repeat(Math.floor(size / 10))],
    ['many open ruff tables', 'pyproject.toml', (size) => ('[tool.ruf' + LF).repeat(Math.floor(size / 10))],
  ];
  for (const [label, path, make] of shapes) {
    assert.ok(make(1000).length <= 8 * 1000, label);
    assertLinear(label, (size) => { const facts = { files: { 'manage.py': DJANGO_MANAGE, [path]: make(size) }, dirs: [] }; return () => stackPreset(facts); });
    // With Django required, config runs too, so the ruff table pattern reads the hostile text as well.
    assertLinear(`${label}, detected`, (size) => { const facts = { files: { 'manage.py': DJANGO_MANAGE, 'requirements-dev.txt': lines('Django'), [path]: make(size) }, dirs: [] }; return () => stackPreset(facts); });
  }
});
}

// ------------------------------------------------ stack presets (#370): a new install recognises a .NET project
{
const BS = String.fromCharCode(92);
const lines = (...ls: string[]) => ls.join(LF) + LF;
const NONE = { stack: null, matched: [], config: null };
const withFiles = (facts: Facts, files: Record<string, unknown>): Facts => ({ files: { ...facts.files, ...files }, dirs: facts.dirs });
const without = (facts: Facts, key: string): Facts => { const files = { ...facts.files }; delete files[key]; return { files, dirs: facts.dirs }; };
const readTemplate = (): unknown => JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
const configOf = (facts: unknown) => appliedConfig(facts);
const RAILS_ROOT = ['Gemfile', 'Gemfile.lock', 'Rakefile', 'README.md', 'config.ru'];
/** A preset that only follows: it names root .sln files and lists what `follow` returns. */
const follower = (id: string, follow: unknown) => ({ id, name: id, probes: [], rootGlobs: ['*.sln'], follow, detect: () => false });
const ESCALATE = { escalatePaths: ['**/Migrations/**'] };
/** Asserts a Boundary probes row: pass adds the escalation, hold detects .NET without it. */
const expectRow = (label: string, facts: unknown, expected: string) => {
  const r = stackPreset(facts);
  if (expected === 'pass') assert.deepEqual(r.config?.approval, ESCALATE, label);
  else {
    assert.deepEqual(r.matched, ['dotnet'], label);
    assert.ok(r.config, label);
    assert.equal(Object.hasOwn(r.config, 'approval'), false, label);
  }
};

test('stack presets: a followed path is kept only when it is a safe relative path (#370 AC2)', () => {
  const spy = (paths: unknown) => follower('spy', () => paths);
  const paths = ['ok/My Project/A.csproj', 'x', 'a'.repeat(260), 'a'.repeat(261), '', '/abs.csproj', 'a//b.csproj', 'a/./b.csproj', 'a/../b.csproj', '..', 'C:/x.csproj', 'a' + BS + 'b.csproj', 'a' + LF + 'b', 'a' + TAB + 'b', 'a' + String.fromCharCode(0x2028) + 'b', 7, null];
  assert.deepEqual(stackReads(['a.sln'], { files: {}, dirs: [] }, [spy(paths)]), ['ok/My Project/A.csproj', 'x', 'a'.repeat(260)]);
  const controls = [127, 133, 8233, 0].map((code) => 'a' + String.fromCharCode(code) + 'b');
  assert.deepEqual(stackReads(['a.sln'], { files: {}, dirs: [] }, [spy([...controls, 'a/', '.'])]), []);
});

test('stack presets: round one is the probes, then the sorted root names a rootGlobs glob matches (#370 AC3)', () => {
  const names = ['Shop.sln', 'README.md', 'b.CSPROJ', 'a.fsproj', 'notes.slnf', 'x.sln.bak', 'a/b.sln', 5, 'Shop.sln', 'x.dcproj', 'y.projx'];
  assert.deepEqual(stackReads(names, null), [...STACK_PROBES, 'Shop.sln', 'a.fsproj', 'b.CSPROJ', 'notes.slnf', 'x.dcproj']);
  const many = Array.from({ length: 40 }, (_, i) => `p${String(i).padStart(2, '0')}.csproj`);
  assert.deepEqual(stackReads([...many].reverse(), null), [...STACK_PROBES, ...many.slice(0, 32)]);
  assert.deepEqual(stackReads(RAILS_ROOT, null), [...STACK_PROBES]);
  for (const facts of [undefined, [], 'x', Symbol()]) assert.deepEqual(stackReads(['Shop.sln'], facts), [...STACK_PROBES, 'Shop.sln']);
  for (const rootGlobs of [5, '*.sln', ['a/*.sln', '', 7]]) {
    assert.deepEqual(stackReads(['a.sln'], null, [{ id: 's', name: 's', probes: ['p'], rootGlobs, detect: () => false }]), ['p'], String(rootGlobs));
  }
  const both = { id: 's', name: 's', probes: ['p.sln'], rootGlobs: ['*.sln', '*.json'], detect: () => false };
  assert.deepEqual(stackReads(['global.json', 'p.sln'], null, [both]), ['p.sln', 'global.json']);
});

test('stack presets: round two is what each follow lists from a frozen snapshot, once and capped (#370 AC4)', () => {
  assert.deepEqual(stackReads(['Shop.sln'], { files: { 'Shop.sln': DOTNET_SOLUTION.files['Shop.sln'] }, dirs: [] }), [DOTNET_WEB, DOTNET_DATA, DOTNET_TESTS]);
  assert.deepEqual(stackReads(RAILS_ROOT, RAILS_FULL), []);
  const EMPTY = { files: {}, dirs: [] };
  const boom = follower('boom', () => { throw new Error('x'); });
  const two = follower('two', () => ['b/x', 'a/x', 'b/x', 'Shop.sln', 5]);
  const three = follower('three', () => Array.from({ length: 70 }, (_, i) => `c/${i}`));
  assert.deepEqual(stackReads(['Shop.sln'], EMPTY, [boom, two, three]), ['b/x', 'a/x', ...Array.from({ length: 62 }, (_, i) => `c/${i}`)]);
  for (const out of ['x', { 0: 'x' }]) assert.deepEqual(stackReads(['Shop.sln'], EMPTY, [follower('odd', () => out)]), []);
  const sawExtra: boolean[] = [];
  const writer = follower('writer', (f: { files: Record<string, unknown> }) => { f.files.extra = 'x'; return ['w/x']; });
  const reader = follower('reader', (f: StackFacts) => { sawExtra.push(Object.hasOwn(f.files, 'extra')); return ['r/x']; });
  assert.deepEqual(stackReads(['Shop.sln'], { files: { 'Shop.sln': 'S' }, dirs: [] }, [writer, reader]), ['r/x']);
  assert.deepEqual(sawExtra, [false]);
  const trap = ['ok', 'x'];
  Object.defineProperty(trap, 1, { get() { throw new Error('x'); } });
  assert.deepEqual(stackReads(['Shop.sln'], EMPTY, [follower('bad', () => trap), follower('two', () => ['b/x'])]), ['b/x']);
  let snapshot: unknown;
  stackReads([], { files: { a: 'A', b: 5 }, dirs: ['d', 7] }, [follower('s', (f: unknown) => { snapshot = f; return []; })]);
  assert.deepEqual(snapshot, { files: { a: 'A' }, dirs: ['d'] });
  assert.ok([snapshot, dig(snapshot, 'files'), dig(snapshot, 'dirs')].every((v) => Object.isFrozen(v)));
});

test('stack presets: stackReads never throws (#370 AC5)', () => {
  assert.deepEqual(stackReads(null, null), [...STACK_PROBES]);
  assert.deepEqual(stackReads([null], [null]), [...STACK_PROBES]);
  assert.deepEqual(stackReads(Symbol(), Symbol()), [...STACK_PROBES]);
  assert.deepEqual(stackReads(['a.sln'], null, null), []);
  assert.deepEqual(stackReads(['a.sln'], null, [null]), []);
  assert.deepEqual(stackReads(['Shop.sln'], { get files() { throw new Error('x'); } }), []);
  assert.deepEqual(stackReads(['a.sln'], null, [{ get id() { throw new Error('x'); } }]), []);
  assert.deepEqual(stackReads(new Proxy([], { get() { throw new Error('x'); } }), null), []);
});

test('stack presets: stackPreset passes detect and config only the paths stackReads names (#370 AC6)', () => {
  const calls: string[][] = [];
  const seen: unknown[] = [];
  const spy = { id: 's', name: 's', probes: ['a'], rootGlobs: ['*.x'], follow: (f: StackFacts) => { calls.push(Object.keys(f.files)); return ['d/1', 'd/2']; }, detect: (f: StackFacts) => { seen.push(f); return true; }, config: () => ({}) };
  stackPreset({ files: { a: 'A', 'b.x': 'B', 'c.y': 'C', 'd/1': 'D1', 'd/3': 'D3', 'e/f.x': 'E' }, dirs: [] }, [spy]);
  assert.deepEqual(calls, [['a', 'b.x']]);
  assert.deepEqual(seen, [{ files: { a: 'A', 'b.x': 'B', 'd/1': 'D1' }, dirs: [] }]);
  seen.length = 0;
  const own: boolean[] = [];
  stackPreset(JSON.parse('{"files":{"__proto__":"P"},"dirs":[]}'), [{ ...spy, rootGlobs: ['*'], follow: (f: StackFacts) => { own.push(Object.hasOwn(f.files, '__proto__')); return []; } }]);
  const seenFiles = dig(seen[0], 'files');
  assert.ok(isPlain(seenFiles));
  assert.ok(Object.hasOwn(seenFiles, '__proto__'));
  assert.equal(Object.getPrototypeOf(seenFiles), Object.prototype);
  assert.deepEqual(own, [true]);
  const dirsSeen: string[][] = [];
  stackPreset({ files: {}, dirs: ['a'] }, [{ id: 's', name: 's', probes: ['a'], rootGlobs: ['*.x'], follow: (f: StackFacts) => { dirsSeen.push([...f.dirs]); return []; }, detect: () => true, config: () => ({}) }]);
  assert.deepEqual(dirsSeen, [['a']]);
  assert.deepEqual(stackPreset(null), NONE);
  assert.deepEqual(stackPreset([null]), NONE);
});

test('stack presets: .NET is detected by a root solution or project, and never in a Unity project (#370 AC7)', () => {
  const detected = [DOTNET_SOLUTION, DOTNET_PROJECT, DOTNET_CENTRAL, { files: { 'API.CSPROJ': DOTNET_PROJECT.files['Api.csproj'] }, dirs: [] }, { files: { 'Lib.fsproj': dotnetCsproj('Microsoft.NET.Sdk') }, dirs: [] }];
  for (const facts of detected) assert.deepEqual(stackPreset(facts).matched, ['dotnet'], Object.keys(facts.files).join());
  const missed = [DOTNET_UNITY, { files: { 'Shop.sln': 'not a solution' + LF }, dirs: [] }, { files: { 'Shop.slnf': '{}' }, dirs: [] }, { files: { 'src/Api/Api.csproj': dotnetCsproj('Microsoft.NET.Sdk') }, dirs: [] }, { files: { 'Api.csproj': '' }, dirs: [] }];
  for (const facts of missed) assert.deepEqual(stackPreset(facts), NONE, Object.keys(facts.files).join());
  const unity = stackPreset(without(DOTNET_UNITY, 'ProjectSettings/ProjectVersion.txt'));
  assert.deepEqual(unity.matched, ['dotnet']);
  assert.deepEqual(unity.config, { setup: ['dotnet restore Game.sln'], checks: [{ name: 'build', cmd: 'dotnet build Game.sln' }] });
  assert.deepEqual(configOf({ files: { 'Shop.slnx': lines('<Solution>', '</Solution>') }, dirs: [] }), { setup: ['dotnet restore'], checks: [{ name: 'build', cmd: 'dotnet build' }] });
});

test('stack presets: the .NET follow lists the projects of each root solution (#370 AC8)', () => {
  assert.deepEqual(stackReads(['Shop.slnx'], { files: { 'Shop.slnx': DOTNET_SLNX }, dirs: [] }), [DOTNET_WEB, DOTNET_DATA, DOTNET_TESTS]);
  assert.deepEqual(stackReads(['Game.sln', 'Assembly-CSharp.csproj'], DOTNET_UNITY), []);
});

test('stack presets: .NET test evidence and EF Core ids come from package elements (#370 AC9)', () => {
  const api = (id: string) => ({ files: { 'Api.csproj': dotnetCsproj('Microsoft.NET.Sdk', `    <PackageReference Include="${id}" />`) }, dirs: [] });
  for (const id of ['Microsoft.NET.Test.Sdk', 'MSTest.Sdk', 'xunit.v3', 'TUnit', 'Microsoft.Testing.Platform']) assert.deepEqual(configOf(api(id)).checks, [{ name: 'test', cmd: 'dotnet test' }], id);
  assert.deepEqual(configOf(api('xunit')).checks, [{ name: 'build', cmd: 'dotnet build' }]);
  const sdk = (value: string) => dig(listAt(configOf({ files: { 'Api.csproj': lines(`<Project Sdk="${value}">`, '</Project>') }, dirs: [] }), 'checks')[0], 'name');
  assert.deepEqual(['MSTest.Sdk/3.6.4', 'Microsoft.NET.Sdk; mstest.sdk', 'Microsoft.NET.Sdk'].map(sdk), ['test', 'test', 'build']);
  // Where prefix matching and matching EntityFrameworkCore anywhere in an id disagree (lesson L52).
  const props = DOTNET_PROPS_LINES.filter((_, i) => i !== 5);
  const facts = withFiles(DOTNET_CENTRAL, { 'Directory.Packages.props': lines(...props) });
  assert.ok(Object.values(facts.files).some((text) => typeof text === 'string' && text.includes('Include="Npgsql.EntityFrameworkCore.PostgreSQL"')));
  assert.equal(Object.hasOwn(configOf(facts), 'approval'), false);
});

test('stack presets: the .NET EF Core escalation holds every Boundary probes row (#370)', () => {
  /** An edit of a file's lines. */
  type Edit = (ls: string[]) => unknown;
  const LINE6 = lineAt(DOTNET_DATA_LINES, 5);
  const data = (edit: Edit, extra: Record<string, string> = {}) => { const ls = [...DOTNET_DATA_LINES]; edit(ls); return withFiles(DOTNET_SOLUTION, { [DOTNET_DATA]: lines(...ls), ...extra }); };
  const include = (value: string) => data((ls) => { ls[5] = LINE6.replace('"Microsoft.EntityFrameworkCore.SqlServer"', value); });
  const at6 = (text: string) => data((ls) => { ls[5] = text; });
  const moved = (facts: Facts, to: string) => { const files = { ...facts.files }; const text = files[DOTNET_DATA]; delete files[DOTNET_DATA]; files[to] = text; return { files, dirs: [] }; };
  const solution = (edit: Edit, to?: string) => { const ls = [...DOTNET_SLN_LINES]; edit(ls); const facts = withFiles(DOTNET_SOLUTION, { 'Shop.sln': lines(...ls) }); return to ? moved(facts, to) : facts; };
  const win = (path: string) => path.split('/').join(BS);
  const G62 = '{6D3A1C52-1E0B-4F5E-9C1D-2A1B3C4D5E62}';
  const CSHARP = '{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}';
  /** The fields of a solution's Project line a row changes. */
  interface SlnFields { kind?: string; label?: string; path?: string; guid?: string }
  const slnLine = ({ kind = CSHARP, label = 'Shop.Data', path = win(DOTNET_DATA), guid = G62 }: SlnFields = {}) => `Project("${kind}") = "${label}", "${path}", "${guid}"`;
  const at8 = (fields: SlnFields, to?: string) => solution((ls) => { ls[7] = slnLine(fields); }, to);
  const slnText = (map: (text: string) => string) => withFiles(DOTNET_SOLUTION, { 'Shop.sln': map(DOTNET_SOLUTION.files['Shop.sln']) });
  const central = (edit: Edit) => { const ls = [...DOTNET_PROPS_LINES]; edit(ls); return withFiles(DOTNET_CENTRAL, { 'Directory.Packages.props': lines(...ls) }); };
  const EFX = 'Microsoft.EntityFrameworkCore.SqlServer';
  const rows: [string, unknown, string][] = [
    ['S1 missing', data((ls) => ls.splice(5, 1)), 'hold'],
    ['S1 twice', data((ls) => ls.splice(6, 0, lineAt(ls, 5))), 'pass'],
    ['S1 stray comment', at6('    <!-- ' + LINE6.trim() + ' -->'), 'hold'],
    ['S1 stray unlisted', moved(DOTNET_SOLUTION, 'src/Shop.Data/Other.csproj'), 'hold'],
    ['pkg any', include('"Microsoft.EntityFrameworkCore"'), 'pass'],
    ['pkg case', include('"microsoft.entityframeworkcore.design"'), 'pass'],
    ['pkg prefix', include('"Microsoft.EntityFrameworkCoreX"'), 'hold'],
    ['pkg provider', include('"Npgsql.EntityFrameworkCore.PostgreSQL"'), 'hold'],
    ['pkg list', include('"Dapper;Microsoft.EntityFrameworkCore.Tools"'), 'pass'],
    ['pkg spaces', include(`" ${EFX} "`), 'pass'],
    ['pkg legacy', include('"EntityFramework"'), 'hold'],
    ['pkg buildprops', data((ls) => ls.splice(5, 1), { 'Directory.Build.props': lines('<Project>', '  <ItemGroup>', '    <PackageReference Include="Microsoft.EntityFrameworkCore.Design" />', '  </ItemGroup>', '</Project>') }), 'pass'],
    ['pkg root', { files: { 'Api.csproj': lines(...DOTNET_DATA_LINES) }, dirs: [] }, 'pass'],
    ['attrs any', at6(`    <PackageReference Include="${EFX}"/>`), 'pass'],
    ['attrs order', at6(`    <PackageReference Version="8.0.11" Include="${EFX}" />`), 'pass'],
    ['attrs single', at6(`    <PackageReference Include='${EFX}' />`), 'pass'],
    ['attrs update', at6(`    <PackageReference Update="${EFX}" />`), 'hold'],
    ['attrs element', at6(`    <PackageReferences Include="${EFX}" Version="8.0.11" />`), 'hold'],
    ['attrs lower', at6(`    <packagereference Include="${EFX}" Version="8.0.11" />`), 'hold'],
    ['attrs multiline', data((ls) => ls.splice(5, 1, '    <PackageReference', `      Include="${EFX}" Version="8.0.11" />`)), 'pass'],
    ['attrs nbsp', at6(`    <PackageReference${NBSP}Include="${EFX}" />`), 'pass'],
    ['S2 missing', solution((ls) => ls.splice(7, 2)), 'hold'],
    ['S2 twice', solution((ls) => ls.splice(9, 0, lineAt(ls, 7), lineAt(ls, 8))), 'pass'],
    ['S2 stray', solution((ls) => { ls[7] = '# ' + ls[7]; }), 'hold'],
    ['kind any', at8({ kind: '{9A19103F-16F7-4668-BE54-9A1E7A4F7556}' }), 'pass'],
    ['label any', at8({ label: 'Data' }), 'pass'],
    ['path any', at8({ path: DOTNET_DATA }), 'pass'],
    ['path dotslash', at8({ path: '.' + BS + win(DOTNET_DATA) }), 'pass'],
    ['path parent', at8({ path: win('../Shop.Data/Shop.Data.csproj') }, '../Shop.Data/Shop.Data.csproj'), 'hold'],
    ['path case', at8({ path: win('src/Shop.Data/Shop.Data.CSPROJ') }, 'src/Shop.Data/Shop.Data.CSPROJ'), 'pass'],
    ['path lettercase', at8({ path: win('src/shop.data/Shop.Data.csproj') }), 'hold'],
    ['path vb', at8({ path: win('src/Shop.Data/Shop.Data.vbproj') }, 'src/Shop.Data/Shop.Data.vbproj'), 'hold'],
    ['path absolute', at8({ path: win('C:/Shop.Data/Shop.Data.csproj') }, 'C:/Shop.Data/Shop.Data.csproj'), 'hold'],
    ['path folder', solution((ls) => { ls[7] = `Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "src", "src", "${G62}"`; }), 'hold'],
    ['path crlf', slnText((text) => text.split(LF).join(CR + LF)), 'pass'],
    ['path lonecr', slnText((text) => text.split(LF).join(CR)), 'hold'],
    ['path bom', slnText((text) => String.fromCharCode(0xfeff) + text), 'pass'],
    ['guid any', at8({ guid: '{00000000-0000-0000-0000-000000000000}' }), 'pass'],
    ['S3 missing', central((ls) => ls.splice(5, 1)), 'hold'],
    ['S3 twice', central((ls) => ls.splice(6, 0, lineAt(ls, 5))), 'pass'],
    ['S3 stray', central((ls) => { ls[5] = '    <PackageReference Include="Microsoft.EntityFrameworkCore.Design" />'; }), 'hold'],
    ['central any', central((ls) => { ls[5] = lineAt(ls, 5).replace('"Microsoft.EntityFrameworkCore.Design"', '"Microsoft.EntityFrameworkCore"'); }), 'pass'],
    ['central prefix', central((ls) => { ls[5] = lineAt(ls, 5).replace('"Microsoft.EntityFrameworkCore.Design"', '"Microsoft.EntityFrameworkCore2"'); }), 'hold'],
    ['more any', central((ls) => { ls[5] = lineAt(ls, 5).replace(' />', ` Condition="'$(TargetFramework)' == 'net9.0'" />`); }), 'pass'],
  ];
  assert.equal(rows.length, 44);
  for (const [label, facts, expected] of rows) expectRow(label, facts, expected);
  // Probes beyond the spec's table (build-1.md).
  const beyond: [string, unknown, string][] = [
    ['an unclosed comment hides the rest', data((ls) => { ls[4] = '  <!-- <ItemGroup>'; }), 'hold'],
    ['IncludeAssets is not Include', at6(`    <PackageReference IncludeAssets="${EFX}" />`), 'hold'],
    ['two leading dot-slashes', at8({ path: '.' + BS + '.' + BS + win(DOTNET_DATA) }), 'pass'],
    ['a stream name after the path', at8({ path: win(DOTNET_DATA) + ':s' }), 'hold'],
    ['a space after the extension', at8({ path: win(DOTNET_DATA) + ' ' }), 'hold'],
    ['a lone root .slnf beside the solution', withFiles(DOTNET_SOLUTION, { 'Shop.slnf': '{}' }), 'pass'],
    ['an EF id only in a ProjectReference', at6(`    <ProjectReference Include="${EFX}" />`), 'hold'],
  ];
  for (const [label, facts, expected] of beyond) expectRow(label, facts, expected);
});

test('stack presets: the .NET target and the form of its commands (#370 AC10)', () => {
  const TOOLS = { 'Tools.csproj': DOTNET_WEB_CSPROJ };
  const named = (name: string) => { const { 'Shop.sln': text, ...rest } = DOTNET_SOLUTION.files; return { files: { [name]: text, ...rest }, dirs: [] }; };
  // An MTP runner (--solution, --project) gets no regression check: its TRX report needs an extension (#467).
  const solutionNamed = (cmd: string) => ({ approval: { escalatePaths: DOTNET_ESCALATE }, setup: ['dotnet restore Shop.sln'], checks: [{ name: 'test', cmd }], ...(!cmd.includes(' --') && { regression: dotnetRegression(cmd) }) });
  const b = withFiles(DOTNET_SOLUTION, TOOLS);
  assert.deepEqual(configOf(DOTNET_SOLUTION), DOTNET_SOLUTION_CONFIG);
  assert.deepEqual(configOf(b), solutionNamed('dotnet test Shop.sln'));
  assert.deepEqual(configOf(withFiles(b, { 'global.json': DOTNET_GLOBAL_MTP })), solutionNamed('dotnet test --solution Shop.sln'));
  const d = { files: { 'Api.csproj': lines('<Project Sdk="MSTest.Sdk/3.6.4">', '</Project>'), 'Notes.sln': lines('notes'), 'global.json': DOTNET_GLOBAL_MTP }, dirs: [] };
  assert.deepEqual(configOf(d), { setup: ['dotnet restore Api.csproj'], checks: [{ name: 'test', cmd: 'dotnet test --project Api.csproj' }] });
  const empty = lines(...DOTNET_SLN_HEAD, 'Global', 'EndGlobal');
  const e = stackPreset({ files: { 'A.sln': empty, 'B.sln': empty }, dirs: [] });
  assert.deepEqual(e.config, {});
  assert.deepEqual(describePreset(e), ['Stack: .NET (preset applied)']);
  assert.deepEqual(presetNextStep(e), DOTNET_STEP);
  assert.deepEqual(configOf(withFiles(named('My Shop.sln'), TOOLS)), { approval: { escalatePaths: DOTNET_ESCALATE } });
  assert.deepEqual(configOf(named('My Shop.sln')), DOTNET_SOLUTION_CONFIG);
  assert.deepEqual(configOf(withFiles(named('-x.sln'), TOOLS)), { approval: { escalatePaths: DOTNET_ESCALATE } });
  assert.deepEqual(configOf(withFiles(b, { 'global.json': '{ "test": { "Runner" : "microsoft.testing.platform" } }' })), solutionNamed('dotnet test --solution Shop.sln'));
  assert.deepEqual(configOf({ files: { 'A.csproj': dotnetCsproj('x'), 'B.fsproj': dotnetCsproj('x') }, dirs: [] }), {});
  assert.deepEqual(configOf(withFiles(DOTNET_SOLUTION, { 'docker-compose.dcproj': lines('<Project ToolsVersion="15.0">', '</Project>') })), solutionNamed('dotnet test Shop.sln'));
});

test('stack presets: the .NET config, its installer lines and its next step (#370 AC11)', () => {
  const r = stackPreset(DOTNET_SOLUTION);
  assert.deepEqual(r, { stack: { id: 'dotnet', name: '.NET', note: DOTNET_NOTE }, matched: ['dotnet'], config: DOTNET_SOLUTION_CONFIG });
  assert.deepEqual(Object.keys(r.config), ['approval', 'setup', 'checks', 'regression']);
  assert.deepEqual(configOf(DOTNET_PROJECT), { setup: ['dotnet restore'], checks: [{ name: 'build', cmd: 'dotnet build' }] });
  assert.deepEqual(configOf(DOTNET_CENTRAL), DOTNET_CENTRAL_CONFIG);
  assert.deepEqual(describePreset(r), DOTNET_STACK_LINES);
  assert.deepEqual(presetNextStep(r), DOTNET_STEP);
});

test('stack presets: the .NET escalation matches Migrations with a capital M only (#370 AC12)', () => {
  const template = readTemplate();
  const path = 'src/Shop.Data/Migrations/20240101000000_AddOrderNote.cs';
  const applied = stringsAt(applyPreset(template, DOTNET_SOLUTION_CONFIG), 'approval', 'escalatePaths');
  assert.equal(matchesAny(path, stringsAt(template, 'approval', 'escalatePaths')), false);
  assert.equal(matchesAny(path, applied), true);
  assert.equal(matchesAny('Migrations/x.cs', DOTNET_ESCALATE), true);
  assert.equal(matchesAny('src/Shop.Data/migrations/x.cs', DOTNET_ESCALATE), false);
  assert.deepEqual(applied, [...listAt(template, 'approval', 'escalatePaths'), '**/Migrations/**']);
});

test('stack presets: .NET detection, following and config grow linearly with each file (#370 AC13)', () => {
  const half = (size: number) => ' '.repeat(Math.floor(size / 2));
  const head = DOTNET_SLN_HEAD.join(LF) + LF;
  const shapes: [string, string, (size: number) => string][] = [
    ['many open Project lines', 'Shop.sln', (size) => head + 'Project("'.repeat(Math.floor(size / 9))],
    ['one long unclosed project path', 'Shop.sln', (size) => head + 'Project("{x}") = "a", "' + 'a'.repeat(size)],
    ['many open slnx Project tags', 'Shop.slnx', (size) => '<Solution>' + '<Project '.repeat(Math.floor(size / 9)) + '>'],
    ['many open PackageReference tags', 'Api.csproj', (size) => '<Project>' + '<PackageReference '.repeat(Math.floor(size / 18)) + '>'],
    ['many unclosed comments', 'Api.csproj', (size) => '<Project>' + '<!--'.repeat(Math.floor(size / 4))],
    ['long white space around an Include', 'Api.csproj', (size) => '<Project><PackageReference' + half(size) + 'Include' + half(size) + '='],
  ];
  for (const [label, path, make] of shapes) {
    assert.ok(make(1000).length <= 8 * 1000, label);
    assertLinear(label, (size) => { const facts = { files: { [path]: make(size) }, dirs: [] }; return () => stackPreset(facts); });
  }
  const runner = (size: number) => '"runner"' + half(size) + ':' + half(size);
  assert.ok(runner(1000).length <= 8 * 1000);
  assertLinear('long white space around the runner', (size) => { const facts = withFiles(DOTNET_PROJECT, { 'global.json': runner(size) }); return () => stackPreset(facts); });
});
}
