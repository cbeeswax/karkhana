// Shared fixtures for the core tests: node --test output and the run claims a gate check backs (split from core-shared.mts, #580).
import { unbackedRunClaims } from '../../factory/lib/core.mts';
import type { RunClaim } from '../../factory/lib/core/spec/index.mts';
import type { GateCheck } from '../../factory/lib/core/types.mts';

// node --test output captured on Node 26.13.1 (stdout then stderr, as `sh` returns it), trimmed; paths shortened.
export const RUN1 = String.raw`✔ passes (0.4ms)
✔ b ok (0.3ms)
✖ fails plainly (0.6ms)
✖ name with - dash # hash (0.1ms)
▶ suite
  ✖ inner bad (0.1ms)
✖ suite (0.2ms)
﹣ skipped (0.1ms) # SKIP
⚠ todo throws (0.1ms) # TODO
Error: load fail
Node.js v26.13.1
✖ t\c.test.mjs (642.7ms)
ℹ tests 9
ℹ suites 1
ℹ pass 3
ℹ fail 4
ℹ cancelled 0
ℹ skipped 1
ℹ todo 1
ℹ duration_ms 1903.2

✖ failing tests:

test at t\a.test.mjs:3:1
✖ fails plainly (0.6ms)
  Error: boom
      at TestContext.<anonymous> (file:///x/t/a.test.mjs:3:37)

test at t\a.test.mjs:4:1
✖ name with - dash # hash (0.1ms)
  Error: x
      at TestContext.<anonymous> (file:///x/t/a.test.mjs:4:47)

test at t\a.test.mjs:5:27
✖ inner bad (0.1ms)
  Error: y
      at TestContext.<anonymous> (file:///x/t/a.test.mjs:5:59)

test at t\a.test.mjs:7:1
⚠ todo throws (0.1ms) # TODO
  Error: z

test at t\c.test.mjs:1:1
✖ t\c.test.mjs (642.7ms)
  'test failed'`;

export const RUN3 = String.raw`✔ b ok (0.4ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 656.5`;

// A test that times out counts as cancelled, not failed.
export const RUN5 = String.raw`✖ slow (60.6ms)
✔ ok1 (0.4ms)
✔ ok2 (0.1ms)
ℹ tests 3
ℹ suites 0
ℹ pass 2
ℹ fail 0
ℹ cancelled 1
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 967.5

✖ failing tests:

test at v\f.test.mjs:2:1
✖ slow (60.6ms)
  'test timed out after 50ms'`;

// ---------------------------------------------------------------- run claims (#243)

/** A gate check as the run-claim fixtures write it: with its name and the test counts it read (null for none). */
export type RunCheck = GateCheck & { name: string; tests: unknown };
export const RUN_CHECKS: RunCheck[] = [{ name: 'test', cmd: 'npm test', set: 'main', pass: true, code: 0, ms: 5, tests: null }];
export const claimsIn = (text: unknown, checks: unknown = RUN_CHECKS, document: string = 'build-note'): RunClaim[] => unbackedRunClaims({ document, text, checks });
