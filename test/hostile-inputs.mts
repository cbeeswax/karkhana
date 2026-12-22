// Hostile inputs shared by the linear matcher's tests and the config slop rules' tests (spec of job 22), and the growth
// check that proves a call runs in linear time on them (job 180).
import assert from 'node:assert/strict';

/** One call's wall time in milliseconds. */
export const elapsed = (fn: () => unknown): number => { const started = performance.now(); fn(); return performance.now() - started; };

/**
 * The eight hostile tails at `size` code units each (the first and fourth have one more). `size` must be even.
 * The last one walks every code unit from 0x80 to 0xFFFF, lone surrogates and U+2028 included, once size reaches 65,408.
 */
export function hostileTails(size: number): string[] {
  const run = (unit: (i: number) => number): string => Array.from({ length: size }, (_, i) => String.fromCharCode(unit(i))).join('');
  return [`${' '.repeat(size)}x`, '('.repeat(size), 'a'.repeat(size), `${'a'.repeat(size)}!`,
    'é'.repeat(size), 'éü'.repeat(size / 2), run((i) => 0x4e00 + (i % 5000)), run((i) => 0x80 + (i % 0xff80))];
}
export const HOSTILE_TAILS = hostileTails(100_000);

// For each code unit from ! to ^, a class of everything else, then y: 64 steps.
const escapeInClass = (c: string): string => ('\\[]'.includes(c) ? `\\${c}` : c);
export const CLASS_SHAPE = `${Array.from({ length: 0x5e - 0x21 + 1 }, (_, k) => `[^${escapeInClass(String.fromCharCode(0x21 + k))}]`).join('')}y`;
export const CAP_SHAPES = ['.{62}y', '.{0,31}y', '(?:(?<!x).){31}y', '(?:.*){20}y', '[^y]{62}y', CLASS_SHAPE];
export const CATASTROPHIC = ['(a+)+$', '(a|a)*$', '(\\s*)*x', '.*x', 'a+b', '(a|aa|aaa|b)*c'];

/** Builds the work for one input size, outside the timer, and returns it as a call to time. */
export type MakeWork = (size: number) => () => unknown;

/** How linearGrowth measures: the two sizes, the runs and attempts per check, the limit, the floor and the clock. */
export interface GrowthOptions {
  small?: number;
  big?: number;
  runs?: number;
  attempts?: number;
  limit?: number;
  floor?: number;
  time?: (fn: () => unknown) => number;
}

/** What linearGrowth found: whether it passed, k, the best small and large times, their ratio and the attempts made. */
export interface Growth {
  ok: boolean;
  k: number;
  small: number;
  big: number;
  ratio: number;
  attempts: number;
}

/**
 * Whether the work `make(size)` returns grows linearly from `small` to `big`, measured by the best of `runs` timed
 * calls at each size. With k = big / small, a pass needs one large run within `limit * k` times the small time
 * (floored at `floor` ms); a fail needs every attempt to miss. An attempt whose large time reaches k * k / 2 times the
 * small one reads as quadratic, and the second such attempt stops the retries: work that is really quadratic reads so
 * every time, while one such reading is what a busy machine gives linear work, because the suite runs test files in
 * parallel and a long measurement is interrupted more than a short one (#529). `make` builds its input outside the
 * timer; `time` is injectable so the decision logic can be tested without a clock.
 */
export function linearGrowth(make: MakeWork, { small = 12_500, big = 100_000, runs = 3, attempts = 5, limit = 3, floor = 1, time = elapsed }: GrowthOptions = {}): Growth {
  const k = big / small;
  // Each attempt starts both at Infinity before it reads them.
  let tSmall = Infinity;
  let tBig = Infinity;
  let attempt = 0;
  let quadraticReadings = 0;
  const result = (ok: boolean): Growth => ({ ok, k, small: tSmall, big: tBig, ratio: tBig / Math.max(tSmall, floor), attempts: attempt });
  while (attempt < attempts) {
    attempt += 1;
    const s = make(small);
    const b = make(big);
    s();
    tSmall = Infinity;
    for (let i = 0; i < runs; i++) tSmall = Math.min(tSmall, time(s));
    const base = Math.max(tSmall, floor);
    tBig = Infinity;
    for (let i = 0; i < runs; i++) {
      tBig = Math.min(tBig, time(b));
      if (tBig <= limit * k * base) return result(true);
    }
    if (tBig >= ((k * k) / 2) * base && ++quadraticReadings === 2) break;
  }
  return result(false);
}

/** The failure message for a growth check: the case, the best small and large times, the ratio and its limit, and how many attempts were made when that is known. */
export const growthMessage = (label: string, { small, big, ratio, k, attempts }: Pick<Growth, 'small' | 'big' | 'ratio' | 'k'> & { attempts?: number }, limit = 3): string =>
  `${label}: small ${small} ms, large ${big} ms, ratio ${ratio}, limit ${limit * k}${attempts === undefined ? '' : `, after ${attempts} ${attempts === 1 ? 'attempt' : 'attempts'}`}`;

/** Asserts that the work `make(size)` returns grows linearly, with `options` passed to linearGrowth. */
export function assertLinear(label: string, make: MakeWork, options?: GrowthOptions): void {
  const g = linearGrowth(make, options);
  assert.ok(g.ok, growthMessage(label, g));
}
