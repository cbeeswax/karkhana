// Fixtures and helpers that two or more of the core-spec-*.test.mts files share (split from core-spec-checks.test.mts, #580).
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  mergeConfig,
} from '../factory/lib/core.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import { isPlain } from '../factory/lib/core/values.mts';

/** Whether `x` is a whole config, as mergeConfig gives: an object holding every key of DEFAULT_CONFIG. */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));

/** DEFAULT_CONFIG merged with `over`, failing the test unless mergeConfig gives a whole config. */
export function mergedConfig(over: unknown): Config {
  const c = mergeConfig(DEFAULT_CONFIG, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
}

/** `rows` as they are: a table literal written in a for-of head, typed by its row type `R`. */
export function table<R>(rows: R[]): R[] {
  return rows;
}

/** `x`, failing the test when it is undefined or null, as reading a field of it would have. */
export function defined<T>(x: T | undefined | null): T {
  assert.ok(x !== undefined && x !== null, 'expected a value');
  return x;
}

/** Element `i` of `xs`, failing the test when there is none. */
export function nth<T>(xs: readonly T[], i: number): T {
  return defined(xs[i]);
}

/** The first element of `xs`, failing the test when there is none. */
export function first<T>(xs: readonly T[]): T {
  return nth(xs, 0);
}

/** The match of `re` in `text`, failing the test when `re` does not match. */
export function matchOf(text: string, re: RegExp): RegExpMatchArray {
  const m = text.match(re);
  assert.ok(m, `${re} does not match ${text}`);
  return m;
}

export const TICKS = '`'.repeat(3);

export const NO_SECTION = ['trace-missing', 'trace-anchor-missing'];

/** A fixture of exactly `N` lines, so a constant index into it reads a string. */
export type Lines<N extends number, T = string, R extends T[] = []> = R['length'] extends N ? R : Lines<N, T, [...R, T]>;
