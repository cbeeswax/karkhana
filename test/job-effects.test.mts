// Decisions apart from effects (#588): a command's decision is a pure function in factory/lib/core/commands/, and the
// command gathers the facts and applies it. These tests hold that line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const jobDir = fileURLToPath(new URL('../factory/cli/job/', import.meta.url));
const commandsDir = fileURLToPath(new URL('../factory/lib/core/commands/', import.meta.url));
const mtsIn = (dir: string): string[] => readdirSync(dir).filter((n) => n.endsWith('.mts')).sort();

// Imports Node loads: `import type` lines are erased before the file runs. The type imports of these folders are
// written on one line (test/job-modules.test.mts, test/modules.test.mts), so a `} from` line ends a value import.
const IMPORT = /^(?:import\s+(?!type\b)[^'"\n]*?from\s+|import\s+|export\s+(?!type\b)[^'"\n]*?from\s+|\}\s*from\s+)'([^'\n]+)'/gm;
/** The specifiers `text` imports at run time. */
const imports = (text: string): string[] => [...new Set([...text.matchAll(IMPORT)].flatMap((m) => (m[1] === undefined ? [] : [m[1]])))];
/** Whether `text` imports node:fs or node:child_process at run time. */
const touchesDirectly = (text: string): boolean => imports(text).some((s) => s === 'node:fs' || s === 'node:child_process');

// The job program's part of the effects layer (#588): the shared helpers that reach the file system or start processes
// themselves, beside factory/lib/env.mts and factory/lib/job-files.mts. No command lives in them, and every other file
// of the folder goes through the effects layer.
const EFFECT_HELPERS = [
  'claims.mts',
  'git.mts',
  'jobs.mts',
  'records.mts',
  'session.mts',
  'shared-jobs.mts',
];

test('the scan finds a value import of node:fs or node:child_process, and not a type import (#588)', () => {
  assert.equal(touchesDirectly("import { existsSync } from 'node:fs';\n"), true);
  assert.equal(touchesDirectly("import {\n  execFileSync,\n  spawnSync,\n} from 'node:child_process';\n"), true);
  assert.equal(touchesDirectly("import * as fs from 'node:fs';\n"), true);
  assert.equal(touchesDirectly("import type { Stats } from 'node:fs';\nimport { join } from 'node:path';\n"), false);
  assert.equal(touchesDirectly("import { gitTry } from '../../lib/env.mts';\n"), false);
});

test('only the effect helpers of factory/cli/job/ import node:fs or node:child_process, and none holds a command (#588)', () => {
  const files = mtsIn(jobDir);
  assert.ok(files.length >= 30, 'the folder is read');
  assert.deepEqual(EFFECT_HELPERS, [...EFFECT_HELPERS].sort(), 'EFFECT_HELPERS is sorted');
  const direct = files.filter((name) => touchesDirectly(readFileSync(jobDir + name, 'utf8')));
  assert.deepEqual(direct, EFFECT_HELPERS, 'a command file reaches the file system and processes through the effects layer');
  for (const name of EFFECT_HELPERS) assert.doesNotMatch(readFileSync(jobDir + name, 'utf8'), /^export const \w+Command\b/m, name + ' holds a command');
});

test('the commands area of the core is pure by construction: nothing from node:, nothing outside factory/lib/core (#588)', () => {
  const files = mtsIn(commandsDir);
  assert.ok(files.includes('index.mts') && files.includes('feedback.mts'), 'the folder is read');
  for (const name of files) {
    const text = readFileSync(commandsDir + name, 'utf8');
    // Type imports too: the area names no module outside the core at all.
    const every = [...text.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+'([^'\n]+)'|^\s*\}\s*from\s+'([^'\n]+)'/gm)].flatMap((m) => [m[1] ?? m[2] ?? '']);
    assert.ok(every.length > 0 || name === 'index.mts', `${name}: the imports are read`);
    for (const spec of every) {
      assert.ok(!spec.startsWith('node:'), `${name} imports ${spec}`);
      assert.ok(spec.startsWith('.'), `${name} imports the package ${spec}`);
      const target = posix.normalize(posix.join('factory/lib/core/commands', spec));
      assert.ok(target.startsWith('factory/lib/core/'), `${name} imports ${spec}, outside factory/lib/core`);
    }
  }
});
