// Tests of the gate area's bench settings (factory/lib/core/gate/bench-headline.mts) against this repository's files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { BENCH_COMMAND, BENCH_MARKERS, BENCH_OUTPUTS } from '../factory/lib/core/gate/index.mts';

test('every bench marker, output and command names a file in this repository (#578)', () => {
  // The gate takes a checkout for the factory's own repository only when every marker is tracked: a marker that names a
  // moved file would silently turn the bench resolvers off here, and no other test would notice.
  const paths = [...BENCH_MARKERS, ...BENCH_OUTPUTS, BENCH_COMMAND.script];
  assert.equal(paths.length, 8);
  for (const path of paths) assert.equal(existsSync(new URL(`../${path}`, import.meta.url)), true, `${path} exists`);
});
