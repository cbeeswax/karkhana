// The one seeded random source for tests. A test that draws random inputs must draw the same ones on every machine,
// and must not silently draw the same few again: the generator this replaces multiplied past 2^53, lost its low bits
// and repeated after 10,466 draws (#624).

/**
 * A repeatable source of numbers in [0, 1) (mulberry32): the same seed gives the same sequence everywhere, and the
 * sequence does not repeat for 2^32 draws. Every step stays inside 32-bit integers, so no bits are lost.
 */
export function seededRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random whole number from 0 up to, not including, `below`. */
export const randomIndex = (random: () => number, below: number): number => Math.floor(random() * below);

/**
 * The draw at which `random` starts to repeat itself, or null when it does not within `draws`. Three draws in a row
 * that were seen before, in the same order, mean the sequence is in a cycle: a sound source repeats one such triple
 * by chance about once in 2^96 pairs.
 */
export function repeatsAt(random: () => number, draws: number): number | null {
  const seen = new Set<string>();
  let [a, b] = [random(), random()];
  for (let k = 2; k < draws; k++) {
    const c = random();
    const triple = `${a} ${b} ${c}`;
    if (seen.has(triple)) return k;
    seen.add(triple);
    [a, b] = [b, c];
  }
  return null;
}
