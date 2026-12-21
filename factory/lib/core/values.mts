// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Reading values the factory did not make: config files, replies from a tracker or code host, files on disk. They
// arrive as `unknown`, and these helpers narrow them, so a module never has to cast one.
import { isPlain } from './paths.mts';

/** Is `v` a whole number from `lo` to `hi`? */
export const wholeIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Is `v` a whole number? */
export const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** The value at a path of keys under `v`, or undefined as soon as a step is not a plain object. */
export function dig(v: unknown, ...keys: string[]): unknown {
  let cur = v;
  for (const key of keys) {
    if (!isPlain(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** A table's own entry for a key read from outside, or undefined: a key that is not a string, or a name every object inherits, finds nothing. */
export const lookup = <T,>(table: Readonly<Record<string, T>>, key: unknown): T | undefined => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);
