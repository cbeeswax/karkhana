// Part of the bench adapter (bench/adapter/), whose index.mts lists its public names: the config cases are judged by.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../../factory/lib/core/config-types.mts';
import {
  DEFAULT_CONFIG,
  LESSON_AGENTS,
  STACK_PRESETS,
  applyPreset,
  mergeConfig,
  stackPreset,
} from '../../factory/lib/core.mts';

export const isPlainObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * Is `x` a whole config, as mergeConfig over DEFAULT_CONFIG gives one: an object with every key DEFAULT_CONFIG has,
 * and an object wherever DEFAULT_CONFIG has a block? What a block holds is the factory's to read.
 */
function isConfig(x: unknown): x is Config {
  return isPlainObject(x) && Object.entries(DEFAULT_CONFIG).every(([key, block]) => Object.hasOwn(x, key) && (!isPlainObject(block) || isPlainObject(x[key])));
}

/** `over` laid on the config `base` with mergeConfig. Throws when the result is not a whole config. */
export function merged(base: unknown, over: unknown): Config {
  const cfg = mergeConfig(base, over);
  if (!isConfig(cfg)) throw new Error('the merged config is missing a block DEFAULT_CONFIG has');
  return cfg;
}

/**
 * Cases are judged as the factory ships, with auto-merge on so a `human` outcome means something, and with the
 * Never throws check (lesson L78), the Docs that change check (lesson L51) and the Known gaps check (lesson L119) on as this repository turns them on: the phrases, names and path its factory/factory.config.json lists
 * (test/bench.test.mts keeps them in step).
 */
export const BENCH_CONFIG: Config = merged(DEFAULT_CONFIG, {
  approval: { autoMerge: true, auditRate: 0 },
  probes: {
    throwClaims: ['never throw', 'does not throw', "doesn't throw", 'must not throw', 'cannot throw', 'nothing throws', 'without throwing'],
    docAnchors: ['job.mjs', 'decideLoopStall', 'decideFastLane'],
    knownGaps: 'factory/DESIGN.md',
  },
});

export const ROLES = LESSON_AGENTS.filter((a) => a !== 'all');

/**
 * The config a fixture is judged by: cfg with the config of the one stack preset its StackFacts match applied, as the
 * installer applies it (#368); cfg itself when no preset or more than one matches.
 */
export function stackConfig(facts: unknown, cfg: Config = BENCH_CONFIG, presets: unknown = STACK_PRESETS): Config {
  const { config } = stackPreset(facts, presets);
  if (config === null) return cfg;
  const applied = applyPreset(cfg, config);
  if (!isConfig(applied)) throw new Error('the preset left the config missing a block DEFAULT_CONFIG has');
  return applied;
}

/** This repository's own config, read from `root` (a worktree, not necessarily the main checkout). */
export function repoConfig(root: string): Config {
  const own: unknown = JSON.parse(readFileSync(join(root, 'factory', 'factory.config.json'), 'utf8'));
  return merged(DEFAULT_CONFIG, own);
}
