// Fixtures that two or more of the gate area's test files share (split from core-gate.test.mts, #580).
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  mergeConfig,
} from '../factory/lib/core.mts';
import {
  changeOf,
  diffOf,
  hunkOf,
} from './core-shared.mts';
import { isPlain } from '../factory/lib/core/values.mts';
import type { Config } from '../factory/lib/core/config-types.mts';

// core-shared.mts destructures these from arrays, so its types have them possibly undefined: each is narrowed once here.
export const defined = (s: string | undefined): string => {
  assert.ok(s !== undefined);
  return s;
};

// mergeConfig gives unknown; every merge here starts from a whole config, so the result is one.
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
export const merged = (base: Config, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};

// One line per suppression family, each built from pieces so no scanner flags this file.
export const suppressionLines = {
  'lint-suppression': ['// es', 'lint-disable-next-line'].join(''),
  'type-suppression': ['// @ts', '-ignore'].join(''),
  'skipped-test': ['it', '.skip("later", () => {})'].join(''),
  'focused-test': ['it', '.only("x", () => {})'].join(''),
};

// Catch lines are written with @C and assembled here, so no scanner flags this file.
export const withCatch = (line: string): string => line.replace('@C', ['cat', 'ch'].join(''));

// One positive fixture per flag rule.
export const FLAG_FIXTURES = {
  'test-cases-removed': changeOf('test/a.test.js', ["it('a', () => {"]),
  'assertions-removed': changeOf('test/a.test.js', ['assert.ok(x);']),
  'swallowed-error': diffOf('src/a.js', [withCatch('} @C (e) {}')]),
  'snapshot-without-test': changeOf('a.snap', ['a'], ['b']),
};

export const npmAdd = (path: string, ...names: string[]): string => hunkOf(path, [' "dependencies": {', ...names.map((n) => `+    "${n}": "1.0.0",`), ' }']);
