// Shared fixtures for the core tests: the default config and the helpers every other fixture builds on (split from core-shared.mts, #580).
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  mergeConfig,
} from '../../factory/lib/core.mts';
import type { Config } from '../../factory/lib/core/config-types.mts';
import { isPlain } from '../../factory/lib/core/values.mts';

/** Is `x` a whole config, as mergeConfig over a whole config gives one: an object with every key DEFAULT_CONFIG has? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** `x`, checked to be a whole config: mergeConfig returns unknown, and the fixtures below need a Config. */
export function wholeConfig(x: unknown): Config {
  assert.ok(isConfig(x), 'mergeConfig gives a whole config');
  return x;
}

export const cfg: Config = DEFAULT_CONFIG;
export const noAudit: Config = wholeConfig(mergeConfig(cfg, { approval: { auditRate: 0, autoMerge: true } }));

// An afterGrill or afterReviews result without the stall brake's record, for assertions about where the job goes.
export const withoutRecord = <T extends { record?: unknown }>({ record, ...rest }: T): Omit<T, 'record'> => rest;
