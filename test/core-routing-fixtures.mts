// Helpers that two or more of the core-routing-*.test.mts files share (split from core-routing.test.mts, #580).
import assert from 'node:assert/strict';
import { isPlain } from '../factory/lib/core/values.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import {
  DEFAULT_CONFIG,
  mergeConfig,
} from '../factory/lib/core.mts';

/** Does `x` hold every key of DEFAULT_CONFIG? */
export const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
/** `base` with `over` laid on it by mergeConfig, checked to be a whole config. */
export const merged = (base: Config, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};
