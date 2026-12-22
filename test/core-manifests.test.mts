// Tests of factory/lib/core/manifests.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isDependencyManifest,
  scanDiff,
} from '../factory/lib/core.mts';
import {
  cfg,
  depNames,
  depsOf,
  hunkOf,
  lockRule,
} from './core-shared.mts';


test('a name on a removed line cancels the same name added: a bump, a move, another case, PEP 503 spelling', () => {
  assert.deepEqual(depNames('package.json', ['  "dependencies": {', '-    "lodash": "^4.17.20",', '+    "lodash": "^4.17.21",', '  }']), []);
  assert.deepEqual(depNames('package.json', ['  "devDependencies": {', '-    "x": "1"', '  },', '  "dependencies": {', '+    "x": "1"', '  }']), []);
  assert.deepEqual(depNames('package.json', ['  "dependencies": {', '-    "Lodash": "1",', '+    "lodash": "1",']), []);
  assert.deepEqual(depNames('requirements.txt', ['-Foo_Bar==1', '+foo.bar==2']), []);
  assert.deepEqual(depNames('pyproject.toml', [' [tool.poetry.dependencies]', '-Foo_Bar = "1"', '+foo-bar = "2"']), []);
});

test('cargo: dependency tables and dotted keys are flagged; other tables, comments and quoted keys are not', () => {
  for (const header of ['[dependencies]', '[dev-dependencies]', '[build-dependencies]', "[target.'cfg(unix)'.dependencies]", '[target.x86_64-pc-windows-msvc.dev-dependencies]']) {
    assert.deepEqual(depNames('Cargo.toml', [` ${header}`, '+serde = "1"']), ['serde'], header);
  }
  assert.deepEqual(depNames('Cargo.toml', [' [dependencies]', '+serde.workspace = true']), ['serde']);
  assert.deepEqual(depNames('Cargo.toml', ['+[dependencies.serde]', '+version = "1"']), ['serde']);
  assert.deepEqual(depNames('Cargo.toml', [' [dependencies.serde]', '+version = "1"']), []);
  for (const header of ['[package]', '[features]', '[workspace.dependencies]', '[patch.crates-io]', '[[bin]]']) {
    assert.deepEqual(depNames('Cargo.toml', [` ${header}`, '+version = "1"']), [], header);
  }
  assert.deepEqual(depNames('Cargo.toml', [' [dependencies]', '+# serde = "1"', '+tokio = "1"', '+"quoted" = "1"']), ['tokio']);
  assert.deepEqual(depNames('Cargo.toml', [' [dependencies]', '+a = "1"', '+[features]', '+b = []']), ['a']);
});

test('go: requires are flagged in any state and inside require blocks; other directives are not', () => {
  assert.deepEqual(depNames('go.mod', ['+require github.com/a/b v1.2.3', '+require github.com/c/d v1.0.0 // indirect', ' require (', '+\tgithub.com/e/f v0.1.0', ' )']),
    ['github.com/a/b', 'github.com/c/d', 'github.com/e/f']);
  const never = ['module x', 'go 1.22', 'toolchain go1.22.1', 'replace a => b v1.0.0', 'replace (', '\tgithub.com/g/h v1.0.0 => github.com/i/h v1.0.1', ')',
    'exclude github.com/j/k v1.0.0', '// require x v1.0.0', 'require (', ')', 'github.com/l/m v1.0.0'];
  assert.deepEqual(depNames('go.mod', never.map((l) => `+${l}`)), []);
  assert.deepEqual(depNames('go.mod', ['+\tgithub.com/n/o v1.0.0', ' )']), []);
});

test('go: a module replaced by a local path is flagged but does not count; other replaces leave it counting', () => {
  const req = '+require example.com/x v1.0.0';
  const countsWith = (...lines: string[]) => depsOf('go.mod', lines).map((d) => d.counts);
  for (const replace of ['replace example.com/x => ../x', 'replace example.com/x v1.0.0 => ./x', 'replace example.com/x => /abs/x', 'replace Example.com/X => ../x']) {
    assert.deepEqual(countsWith(req, `+${replace}`), [false], replace);
    assert.deepEqual(countsWith(` ${replace}`, req), [false], replace);
  }
  assert.deepEqual(countsWith(req, '+replace (', '+\texample.com/x => ../x', '+)'), [false]);
  for (const other of ['+replace example.com/x => github.com/fork/x v1.2.3', '+// replace example.com/x => ../x', '+replace example.com/y => ../y', '-replace example.com/x => ../x']) {
    assert.deepEqual(countsWith(req, other), [true], other);
  }
});

test('requirements: package lines are flagged, options and URLs are not, and the kind never blocks', () => {
  const lines = ['requests', 'flask==2.31.0', 'Django[bcrypt]>=2', 'numpy  # pinned', 'name @ https://example.org/x.whl',
    '', '# pandas', '-r other.txt', '--index-url https://x', '-e .', 'git+https://github.com/a/b', './local/pkg'].map((l) => `+${l}`);
  for (const path of ['requirements.txt', 'requirements-dev.txt', 'docs/requirements.txt']) {
    assert.deepEqual(depNames(path, lines), ['requests', 'flask', 'Django', 'numpy', 'name'], path);
    assert.deepEqual(lockRule(hunkOf(path, lines), [path, 'poetry.lock', 'requirements.lock']), [], path);
  }
  assert.equal(isDependencyManifest('requirements/base.txt'), false);
  assert.deepEqual(scanDiff(hunkOf('requirements/base.txt', lines), '', cfg).findings, []);
});

test('pyproject: project, optional and Poetry dependencies are flagged; python, build requires and one-line arrays are not', () => {
  const file = ['[project]', 'name = "demo"', 'dependencies = [', '  "httpx>=0.27",', ']', '"after"', 'other = ["a"]', '[project.optional-dependencies]', 'test = [', '  "pytest",', ']',
    '[tool.poetry.dependencies]', 'python = "^3.11"', 'rich = "^13"', '[tool.poetry.group.dev.dependencies]', 'ruff = "^0.4"', '[build-system]', 'requires = [', '  "setuptools",', ']'];
  assert.deepEqual(depNames('pyproject.toml', file.map((l) => `+${l}`)), ['httpx', 'pytest', 'rich', 'ruff']);
  assert.deepEqual(depNames('pyproject.toml', [' [project]', '+dependencies = ["a"]']), []);
  const poetry = hunkOf('pyproject.toml', [' [tool.poetry.dependencies]', '+rich = "^13"']);
  assert.deepEqual(lockRule(poetry, ['pyproject.toml', 'poetry.lock']).map((f) => f.severity), ['block']);
});
