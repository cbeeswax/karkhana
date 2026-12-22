// The shape of the module graph (#514, #523): rules the typed core keeps, checked on the files themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOneOf } from '../factory/lib/core/values.mts';

const dir = fileURLToPath(new URL('../factory/lib/core/', import.meta.url));
/** Every module under the core, as paths from factory/lib/core with forward slashes: `values.mts`, `spec/index.mts`. An area's folder holds its modules (#574). */
function modules(sub = ''): string[] {
  return readdirSync(dir + sub, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? modules(`${sub}${e.name}/`) : /\.m[jt]s$/.test(e.name) ? [`${sub}${e.name}`] : [])).sort();
}
const EVERY = modules();
const TYPED = EVERY.filter((n) => n.endsWith('.mts'));
// Imports Node loads: `import type` lines are erased before the file runs, so they tie no module to another.
const IMPORT = /^(?:import\s+(?!type\b)[^'"\n]*?from\s+|export\s+(?!type\b)[^'"\n]*?from\s+|\}\s*from\s+)'(\.{1,2}\/(?:[\w-]+\/|\.\.\/)*[\w-]+\.m[jt]s)'/gm;
/** The core modules `name` imports at run time, as paths from factory/lib/core; an import that leaves the core is not one of them. */
const runtimeImports = (name: string): string[] => [...new Set([...readFileSync(dir + name, 'utf8').matchAll(IMPORT)].flatMap((m) => {
  if (m[1] === undefined) return [];
  const target = posix.normalize(posix.join(posix.dirname(name), m[1]));
  return target.startsWith('../') ? [] : [target];
}))];
// A multi-line `import type { ... } from` ends in a `} from` line the pattern cannot tell from a value import, so the
// typed core writes type imports on one line; this holds it to that.
const multiLineTypeImport = (name: string): boolean => /^import\s+type\s*\{[^}\n]*\n/m.test(readFileSync(dir + name, 'utf8'));

test('a typed core module imports only typed modules', () => {
  // An untyped import brings its values in unchecked, and is how a typed module joins the cycle the untyped ones form.
  const untyped = TYPED.flatMap((name) => runtimeImports(name).filter((dep) => dep.endsWith('.mjs')).map((dep) => `${name} imports ${dep}`));
  assert.deepEqual(untyped, []);
  assert.deepEqual(TYPED.filter(multiLineTypeImport), [], 'type imports are written on one line');
});

test('the typed core modules import each other in one direction: no cycle', () => {
  const graph = new Map(TYPED.map((name) => [name, runtimeImports(name)]));
  const cycles: string[] = [];
  const done = new Set<string>();
  const visit = (name: string, path: string[]): void => {
    if (path.includes(name)) { cycles.push([...path.slice(path.indexOf(name)), name].join(' > ')); return; }
    if (done.has(name)) return;
    for (const dep of graph.get(name) ?? []) visit(dep, [...path, name]);
    done.add(name);
  };
  for (const name of TYPED) visit(name, []);
  assert.deepEqual<string[]>(cycles, []);
  // The check itself finds a cycle when there is one.
  graph.set('values.mts', ['config/merge.mts']);
  done.clear();
  visit('config/merge.mts', []);
  assert.ok(cycles.some((c) => c.startsWith('config/merge.mts > ') && c.endsWith(' > config/merge.mts')), cycles.join('; '));
});

test('the whole core, typed and untyped modules alike, has no import cycle (#514, #551)', () => {
  // So each untyped module can be typed once the modules it imports are.
  const ALL = EVERY;
  const graph = new Map(ALL.map((name) => [name, runtimeImports(name)]));
  const cycles: string[] = [];
  const done = new Set<string>();
  const visit = (name: string, path: string[]): void => {
    if (path.includes(name)) { cycles.push([...path.slice(path.indexOf(name)), name].join(' > ')); return; }
    if (done.has(name)) return;
    for (const dep of graph.get(name) ?? []) visit(dep, [...path, name]);
    done.add(name);
  };
  for (const name of ALL) visit(name, []);
  assert.deepEqual<string[]>(cycles, []);
  assert.ok([...graph.values()].some((deps) => deps.length), 'the check reads the imports');
  // The check itself finds a cycle when there is one.
  graph.set('values.mts', ['config/merge.mts']);
  done.clear();
  visit('config/merge.mts', []);
  assert.ok(cycles.some((c) => c.startsWith('config/merge.mts > ') && c.endsWith(' > config/merge.mts')), cycles.join('; '));
});

test('the config area depends on leaf modules only, and types-only files hold no code Node would run', () => {
  const area = TYPED.filter((n) => n.startsWith('config/'));
  assert.ok(area.length > 0, 'the config area has files');
  assert.deepEqual([...new Set(area.flatMap(runtimeImports).filter((dep) => !dep.startsWith('config/')))].sort(), ['azure.mts', 'base.mts', 'jira.mts', 'values.mts']);
  assert.deepEqual(runtimeImports('values.mts'), [], 'values.mts imports nothing, so any module may use it');
  for (const name of ['types.mts', 'config-types.mts']) {
    const code = readFileSync(dir + name, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    assert.doesNotMatch(code, /^(?:export\s+)?(?:const|let|var|function|class)\b/m, `${name} declares a value`);
    assert.deepEqual(runtimeImports(name), [], `${name} imports a value`);
  }
});

test('isOneOf: a string in the list, and nothing else', () => {
  const modes = ['off', 'public', 'all'];
  for (const v of modes) assert.equal(isOneOf(modes, v), true, v);
  for (const v of ['OFF', '', 'toString', ['off'], 0, null, undefined, {}]) assert.equal(isOneOf(modes, v), false, String(v));
});
