// The shape of the job program (#582): factory/cli/job.mts runs a command, and the files of factory/cli/job/ hold the
// commands and what they share. They import each other in one direction, checked on the files themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../factory/cli/job/', import.meta.url));
const FILES = readdirSync(dir).filter((n) => n.endsWith('.mts')).sort();
// Imports Node loads: `import type` lines are erased before the file runs, so they tie no file to another.
const IMPORT = /^(?:import\s+(?!type\b)[^'"\n]*?from\s+|export\s+(?!type\b)[^'"\n]*?from\s+|\}\s*from\s+)'\.\/([\w-]+\.mts)'/gm;
const siblings = (name: string): string[] => [...new Set([...readFileSync(dir + name, 'utf8').matchAll(IMPORT)].flatMap((m) => (m[1] === undefined ? [] : [m[1]])))];

/** The import cycles in a graph of file name to the files it imports, each as `a > b > a`. */
function cyclesIn(graph: Map<string, string[]>): string[] {
  const cycles: string[] = [];
  const done = new Set<string>();
  const visit = (name: string, path: string[]): void => {
    if (path.includes(name)) { cycles.push([...path.slice(path.indexOf(name)), name].join(' > ')); return; }
    if (done.has(name)) return;
    for (const dep of graph.get(name) ?? []) visit(dep, [...path, name]);
    done.add(name);
  };
  for (const name of graph.keys()) visit(name, []);
  return cycles;
}

test('the files of the job program import each other in one direction: no cycle (#582)', () => {
  const graph = new Map(FILES.map((name) => [name, siblings(name)]));
  assert.ok(FILES.length >= 30, 'the folder is read');
  assert.ok([...graph.values()].some((deps) => deps.length), 'the imports are read');
  assert.deepEqual(cyclesIn(graph), []);
  // The check itself finds a cycle when there is one.
  assert.deepEqual(cyclesIn(new Map([['a.mts', ['b.mts']], ['b.mts', ['a.mts']]])), ['a.mts > b.mts > a.mts']);
  // A multi-line `import type { ... } from` ends in a `} from` line the pattern cannot tell from a value import.
  assert.deepEqual(FILES.filter((name) => /^import\s+type\s*\{[^}\n]*\n/m.test(readFileSync(dir + name, 'utf8'))), [], 'type imports are written on one line');
});

test('the session is the bottom of the job program, and nothing in the folder imports the dispatcher (#582)', () => {
  // session.mts reads the config and opens the tracker and the code host as it loads; a file it imported from the
  // folder would run before that, and could read a config that has not been checked.
  assert.deepEqual(siblings('session.mts').filter((dep) => dep !== 'args.mts'), []);
  for (const name of FILES) assert.doesNotMatch(readFileSync(dir + name, 'utf8'), /from '\.\.\/job\.mts'/, name);
  // job.mts holds no command: it fills the table and runs one.
  const dispatcher = readFileSync(new URL('../factory/cli/job.mts', import.meta.url), 'utf8');
  assert.ok(dispatcher.split(/\r?\n/).length <= 150, 'job.mts stays a dispatcher');
  assert.doesNotMatch(dispatcher, /^(?:async )?function /m);
});
