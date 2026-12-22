// Dependency manifests (factory/lib/core/manifests.mts): the reader that moved there out of the gate (#551), each
// helper read on its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMENT_LINE, MANIFESTS, TOML_KEY, TOML_TABLE, addedDependencies, isDependencyManifest, lower, manifestKind, pep503 } from '../factory/lib/core/manifests.mts';
import { plainPath } from '../factory/lib/core/paths.mts';
import type { DiffLine } from '../factory/lib/core/diff.mts';

test('manifestKind and plainPath: a manifest by its basename, a git-quoted path decoded first', () => {
  assert.equal(plainPath('"b/src/\\303\\251.json"'), 'src/é.json');
  assert.equal(plainPath('b/x'), 'b/x');
  assert.equal(manifestKind('a/b/package.json')?.file, 'package.json');
  assert.equal(manifestKind('"b/sub/Cargo.toml"')?.file, 'Cargo.toml');
  assert.ok(manifestKind('requirements-dev.txt')?.file instanceof RegExp);
  for (const p of ['package.json.bak', 'src/requirements/x.txt', '', null, 7]) assert.equal(manifestKind(p), undefined, String(p));
  assert.equal(isDependencyManifest('go.mod'), true);
  assert.equal(isDependencyManifest('go.sum'), false);
  assert.ok(Object.isFrozen(MANIFESTS) && MANIFESTS.every(Object.isFrozen));
});

test('lower, pep503, the TOML patterns and COMMENT_LINE', () => {
  assert.equal(lower('ReAct'), 'react');
  assert.equal(pep503('Foo__Bar.baz-Qux'), 'foo-bar-baz-qux');
  assert.ok(TOML_TABLE.test('  [dependencies]'));
  assert.equal('serde.workspace = true'.match(TOML_KEY)?.[1], 'serde');
  for (const l of ['// x', '  # x', ' * x', '/* x']) assert.ok(COMMENT_LINE.test(l), l);
  for (const l of ['#[test]', 'x // y', '']) assert.ok(!COMMENT_LINE.test(l), l);
});

test('addedDependencies: names a diff adds, a bump or a peer dependency told apart', () => {
  const file = (path: string, added: DiffLine[], removed: DiffLine[] = [], context: DiffLine[] = []) => ({ path, added, removed, context });
  const npm = '{\n  "dependencies": {\n    "left-pad": "1.0.0",\n    "react": "19.0.0"\n  },\n  "peerDependencies": {\n    "vue": "3"\n  }\n}';
  const added = [{ n: 3, text: '    "left-pad": "1.0.0",' }, { n: 4, text: '    "react": "19.0.0"' }, { n: 7, text: '    "vue": "3"' }];
  assert.deepEqual(addedDependencies(file('package.json', added, [{ n: 3, text: '    "React": "18.0.0"' }]), npm), [
    { name: 'left-pad', line: 3, counts: true },
    { name: 'vue', line: 7, counts: false },
  ]);
  assert.deepEqual(addedDependencies(file('src/a.js', added), npm), []);
  // Without the text, a run of lines is walked from an unknown state: no section header, so nothing.
  assert.deepEqual(addedDependencies(file('package.json', added), null), []);
  const gomod = 'module x\nrequire a.io/b v1.0.0\nreplace a.io/b => ./b\n';
  assert.deepEqual(addedDependencies(file('go.mod', [{ n: 2, text: 'require a.io/b v1.0.0' }]), gomod), [{ name: 'a.io/b', line: 2, counts: false }]);
});
