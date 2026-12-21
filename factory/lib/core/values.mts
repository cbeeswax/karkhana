// Part of factory/lib/core.mjs, split by area. Callers import from core.mjs, not from here.
// Reading values the factory did not make: config files, replies from a tracker or code host, files on disk. They
// arrive as `unknown`, and these helpers narrow them, so a module never has to cast one. This file imports nothing,
// so any module may use it.
/** Is `x` a plain object: not null, not an array? */
export const isPlain = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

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

/** Is `v` one of the strings in `list`? Narrows it to the list's own type. */
export const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && list.some((x) => x === v);
