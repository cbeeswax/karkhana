# Build, round 1

## What changed
An approved merge whose only blockers on the host are checks that are still running (or checks not yet reported on a head the factory pushed less than `hostWaitMinutes` ago) no longer stops for a human. `decideHostMerge` returns `pending`, the job stays in `approve` with `waitingFor: 'checks'` and `checksWait`, and the new `job.mjs merge <id>` command watches the checks for one slice of at most 8 minutes under a per-job `merge.lock`, reloads the job, and merges through the existing `tryMerge`. A red check, a review blocker, or checks still running `hostWaitMinutes` after the wait began still go to a human.

- `factory/lib/core.mjs`: the `BLOCKED` branch of `decideHostMerge` moved into `blockedByHost` with the AC1 classifier; new `hostWaitSlice`, `hostWaitDeadline`, `waitingOnChecks`, `mergeLockHeld`, the three constants, two `HOST_NEXT_STEP` keys, `hostWaitMinutes`, the anchors; `LINE_BREAKERS` is now exported for the held-lock line.
- `factory/bin/job.mjs`: `commands.merge` with its guard (`mergeRefusal`), `takeMergeLock`/`dropMergeLock`, `enterChecksWait`, `waitFacts`; `transition` clears the wait when a job leaves `approve`; `openPr` records `pr.pushed`; every `decideHostMerge` call gets the clock facts and `cfg`; the verdict comment, the `approve` refusal, the `nextHint` line and the `help` line. `requireStage`'s message now comes from `stageRefusal`, so the guard can return it without failing.
- `factory/lib/env.mjs`: `gh` passes a `timeout` to `execFileSync`.
- `bench/adapter.mjs`, `bench/bench.mjs`, `bench/floor.json`, `bench/cases/host-pending.mjs`: the `host` probe, the `host-pending` class and its seven cases; `bench/SCORECARD.md`, `bench/scorecard.json` and `./README.md` carry the new numbers.
- `test/core.test.mjs`, `test/job.test.mjs`: the Boundary probes rows, AC2 to AC10 and AC30 as unit tests; Tests A to D as lifecycle tests against the stub host, whose `pr view` now takes `views` and whose new `pr checks` can write a file, turn the view, or hang.
- `.claude/skills/factory/SKILL.md`, `factory/DESIGN.md`, `docs/configuration.md`, `docs/how-it-works.md`: the AC27 text.

## Acceptance criteria
- AC1: met. Proven by `test/core.test.mjs` ("decideHostMerge: waiting for running checks, the Boundary probes rows (#211)"), the rows for each classifier step (rollup object, string and null, status read first, state PENDING and EXPECTED, unlisted values, review decisions).
- AC2: met. Proven by `test/core.test.mjs` ("decideHostMerge: the shape of a wait for running checks, and when waiting is off (#211, AC2 to AC7)") for the whole result object, and the "rollup red past the tenth" row in the Boundary probes test.
- AC3: met. Proven by `test/core.test.mjs` ("decideHostMerge: the shape of a wait for running checks, and when waiting is off (#211, AC2 to AC7)"): the pending shape, the newline name `ci test`, the not-reported blocker, and at most 10 names.
- AC4: met. Proven by `test/core.test.mjs` ("decideHostMerge: waiting for running checks, the Boundary probes rows (#211)"): S4 rows, the pushed_head and pushed_at_ms rows, R1 past, and the numeric-text now row.
- AC5: met. Proven by `test/core.test.mjs` ("decideHostMerge: the shape of a wait for running checks, and when waiting is off (#211, AC2 to AC7)") for both slow-check reasons, and the since_ms, now_ms, R2 and S6 twice rows in the Boundary probes test.
- AC6: met. Proven by `test/core.test.mjs` ("decideHostMerge: the shape of a wait for running checks, and when waiting is off (#211, AC2 to AC7)"): both `HOST_NEXT_STEP` strings, the default of 30, and `hostWaitMinutes: 0` giving `host-blocked` with `['slow']`.
- AC7: met. Proven by `test/core.test.mjs` ("decideHostMerge: the shape of a wait for running checks, and when waiting is off (#211, AC2 to AC7)"), which also replaces `Date.now` with a function that throws while it decides; the #37 test ("decideHostMerge: the Boundary probes rows S4 and S9 (#37)") passes unedited.
- AC8: met. Proven by `test/core.test.mjs` ("hostWaitSlice and hostWaitDeadline: one slice of the wait, and when it ends (#211, AC8)"), every example plus `undefined`, `[null]` and a numeric `since`.
- AC9: met. Proven by `test/core.test.mjs` ("hostWaitSlice and hostWaitDeadline: one slice of the wait, and when it ends (#211, AC8)"), its last assertion.
- AC10: met. Proven by `test/core.test.mjs` ("waitingOnChecks: the Boundary probes rows (#211)"), including `null`, `undefined`, `[]` and `'x'`.
- AC11: met. Proven by `test/core.test.mjs` ("decideHostMerge: waiting for running checks, the Boundary probes rows (#211)") and ("waitingOnChecks: the Boundary probes rows (#211)"), one assertion per row of the spec's table.
- AC12: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)"): after the last verdict `pr.pushed.head` equals `lastGate.head` and `pushed.at` parses. The order (before `gh pr edit`, after `gh pr create`) is in `factory/bin/job.mjs` `openPr`.
- AC13: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)"): `hostCheck` is `approve`/`pending`/`host-pending`, the comment ends with the waiting sentence, and no comment says `will refuse`.
- AC14: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)") for the factory entry (stage, `waitingFor`, `prevStage` review, `blockedReason` null, `hostCheck`, the comment, the headline and `NEXT:`), and ("host: a human-approved wait keeps its start, goes to a human on a red or slow check, and retries (#211)") for the human entry (`prevStage` needs-human) and a re-entry that keeps `since` and posts no second comment.
- AC15: met. Proven by `test/job.test.mjs`: a merge ("host: running checks wait in approve and merge once they pass (#211)"), `host-blocked` and `host-slow-checks` ("host: a human-approved wait keeps its start, goes to a human on a red or slow check, and retries (#211)"), `block` ("host: a merge run whose job changed, or that finds another run, merges nothing (#211)"). `reject`, a base check to `build`, a re-gate and the `Merge failed:` catch all leave `approve` through `transition` in `factory/bin/job.mjs`, which is the one place that clears the wait.
- AC16: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)") for the exact line with its deadline, and ("host: a partly present waiting state is an ordinary approve job (#211)") for the `blockers: null` fallback, the approver hint for partial states, and `queue` listing the job under `running`.
- AC17: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)"): the three refusals in order (in `review`, in `approve` before the wait, with GitHub off), each exit 1 with `job.json` byte-identical.
- AC18: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)") for the exact `pr checks` arguments, and ("host: a human-approved wait keeps its start, goes to a human on a red or slow check, and retries (#211)") for a slice of 0 that makes no `pr checks` call.
- AC19: met. Proven by `test/job.test.mjs` ("host: a merge run whose job changed, or that finds another run, merges nothing (#211)"), repository 1: the `since`-changed and `rejected` variants each exit 0 with the headline, `job.json` equal to the written text, no `pr merge`, and no `merge.lock`.
- AC20: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)") for checks that pass, and ("host: a human-approved wait keeps its start, goes to a human on a red or slow check, and retries (#211)") for still pending, a red check then `approve-human`, and the deadline with the exact `blockedReason`.
- AC21: met. Proven by `test/job.test.mjs` ("host: a human-approved wait keeps its start, goes to a human on a red or slow check, and retries (#211)"): the stub hangs 60 s, the run logs `pr checks`, returns in under 20 s and ends in `host-slow-checks`.
- AC22: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)") for both `approve` refusals, and ("host: a partly present waiting state is an ordinary approve job (#211)") for the four partial states and `approve --decision escalate`.
- AC23: met. Proven by `test/job.test.mjs` ("host: running checks wait in approve and merge once they pass (#211)") for `feedback` and `gate`, and ("host: a merge run whose job changed, or that finds another run, merges nothing (#211)") for `block`.
- AC24: met. Verified by hand: ran `node factory/bin/job.mjs help` and saw the `merge <job>` line under `approve-human`, its text starting in the same column as the other entries; the line is in `factory/bin/job.mjs`.
- AC25: met. Proven by `test/core.test.mjs` ("probes.anchors holds every required name once (AC7)") and ("probes.traceAnchors holds every required name once (AC7)").
- AC26: met. Proven by `bench/cases/host-pending.mjs`, `bench/adapter.mjs`, `bench/floor.json` and `bench/SCORECARD.md`. The red run (new cases on the old `decideHostMerge`) exited 1 with "False positives is 3, above the maximum of 0" at 82 of 84 and 3 of 55; the green run exits 0 at 82 of 84 and 0 of 55, which `./README.md` states.
- AC27: met. Proven by `.claude/skills/factory/SKILL.md`, `factory/DESIGN.md`, `docs/configuration.md` and `docs/how-it-works.md`, each holding the AC27 text verbatim.
- AC28: met. Verified by hand: `node factory/bin/checks.mjs` on the worktree printed `PASS npm test`, `npm run bench` exits 0, no file under `.claude/agents/` changed, and `git diff --numstat` against the base, without the two generated bench files, counts about 710 added plus removed lines.
- AC29: met. Proven by `test/job.test.mjs` ("host: a merge run whose job changed, or that finds another run, merges nothing (#211)"), repositories 2 and 3: the live-pid lock gives the held exit with its own `NEXT:` line and changes nothing, a dead pid and `not json` are stale and the run merges, and `merge.lock` is gone after every run. The own-pid rule is in `takeMergeLock` in `factory/bin/job.mjs`; as the spec says, no job test can choose the child's pid.
- AC30: met. Proven by `test/core.test.mjs` ("mergeLockHeld: held only for a live, recent, readable lock (#211)"), every row of the table.

## Reused instead of written
- `tryMerge`, `doMerge`, `waitHost`, `hostMoved`, `recordMerged` and the base check do all the merging; `merge` only waits, reloads and calls `tryMerge`.
- `hostBlockers` still names blockers; its green test and name cleaning became the shared `green` and `checkName`, so the classifier and the names cannot drift apart.
- `requireStage`'s message is now built by `stageRefusal`, which the `merge` guard returns instead of copying the text.
- `node:fs` `openSync(path, 'wx')` is the lock, `process.kill(pid, 0)` the liveness test, `Atomics.wait` the synchronous sleep, and `execFileSync`'s own `timeout` the watch limit. No dependency was added.
- The stub host in `test/job.test.mjs` was extended rather than replaced.

## Self-review
- Collapsed the two `if (first)` lines in `enterChecksWait` into one block, and dropped a `hostMoved` call in `doMerge` that could never fire on a `pending` read.
- Probing found that `rollup.map` skips holes in a sparse array, so `[ , running]` read as only running checks. The classifier now uses `Array.from`, which classifies every slot, and the probe is a test row.
- Left as is: the stub's `pr checks` never prints real `gh --watch` output (the spec's known limit), and `merge` holds a `concurrency` slot while it waits (spec Assumptions).

## What a human should look at
- `takeMergeLock` in `factory/bin/job.mjs`: the own-pid rule and the stale-lock replacement are checked only by reading; two runs racing on one stale lock in the same millisecond are not tested (an accepted limit in the spec).
- AC15's `reject`, base-check-to-`build`, re-gate and `Merge failed:` paths rely on the one rule in `transition` rather than a test each.
- `LINE_BREAKERS` is now exported from `factory/lib/core.mjs` so `job.mjs` can clean the lock's `at`; nothing else changed about it.

## Probes beyond the spec
| Probe | Input | Expected |
|---|---|---|
| a hole in the rollup array | `statusCheckRollup` is `Object.assign([], { 1: running('ci/test') })` | hold (wait host-blocked; Array.from classifies the hole as red) |
| a numeric status | one entry with `status: 1` | hold (wait host-blocked) |
| a padded lower-case review decision | `reviewDecision: ' changes_requested '` beside a running check | hold (wait host-blocked) |
| a 300-character check name | one running check named with 300 x characters | pass (pending; the name is cut to 100) |
| a 64-hex head pushed a second ago | head and pinned both `'b'.repeat(64)`, empty rollup | pass (pending, not reported yet) |
| an RFC 1123 `since` | `since` is `new Date(NOW - 60000).toUTCString()` | pass (pending; a readable time) |
| a megabyte of braces as the lock | `'{'.repeat(1e6)` passed to mergeLockHeld | hold (false) |
| the lock's pid only on the prototype | `{"__proto__":{"pid":5},"at":<now>}` | hold (false) |
| checksWait.by only on the prototype | a job whose `checksWait` is `{"__proto__":{"by":"factory"}}` | hold (waitingOnChecks false) |
