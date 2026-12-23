import test from 'node:test';
import assert from 'node:assert/strict';
import { randomIndex, repeatsAt, seededRandom } from './seeded-random.mts';

test('the seeded source is repeatable, stays in [0, 1) and does not repeat within a million draws', () => {
  const [one, two] = [seededRandom(7), seededRandom(7)];
  const first = Array.from({ length: 50 }, one);
  assert.deepEqual(first, Array.from({ length: 50 }, two));
  assert.notDeepEqual(first, Array.from({ length: 50 }, seededRandom(8)));
  assert.ok(first.every((v) => v >= 0 && v < 1));
  for (const seed of [0, 1, 506, -3, 2 ** 31]) assert.equal(repeatsAt(seededRandom(seed), 1_000_000), null, `seed ${seed}`);
});

test('the source spreads evenly over small ranges, low bits included', () => {
  const random = seededRandom(1);
  for (const below of [2, 3, 16, 27]) {
    const counts = Array.from({ length: below }, () => 0);
    for (let k = 0; k < 20_000 * below; k++) {
      const i = randomIndex(random, below);
      counts[i] = (counts[i] ?? 0) + 1;
    }
    for (const [i, n] of counts.entries()) assert.ok(n > 19_000 && n < 21_000, `${i} of ${below} drawn ${n} times`);
  }
});

test('repeatsAt catches the generator the tests used before: it repeats within 12,000 draws', () => {
  let seed = 1;
  const old = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const at = repeatsAt(old, 1_000_000);
  assert.ok(at !== null && at < 12_000, `repeats at ${at}`);
});
