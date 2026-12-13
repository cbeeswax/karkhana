# QA review, round 1: FAIL

## Verdict
The feature works when I drive it, and the unit tests in core are thorough: they assert exact results, row by row. One path AC14 requires has no test. When `gh pr merge` is refused and the read that follows is `pending`, `doMerge` enters the wait. Deleting that line leaves every test green.

## Findings
### [major] AC14's `doMerge` path (merge refused, then a `pending` read) has no test
- **Where:** factory/bin/job.mjs:1396 (`if (h.next === 'pending') return enterChecksWait(job, by, h);` in `doMerge`), test/job.test.mjs (Tests A to D)
- **Evidence:** AC14 says: "When `tryMerge`'s decision after the base check, **or `doMerge`'s read after a refused `gh pr merge`**, is `pending`, the job enters the wait". The I/O trace (step 11) marks this branch NEW. None of the new job tests sets `merge: { code: ... }` on the stub, so the branch never runs. I copied the tracked tree to a scratch directory and replaced that line with a comment. Then I ran `node --test --test-name-pattern="^host"` over `test/job.test.mjs` and `test/job-shard-1..3.test.mjs`: 8 passed, 0 failed. Without the branch, a refused merge with checks still running falls to `waitHost(... 'host-refused')`, which sends the job to `needs-human`. That is the interruption this issue exists to remove, and no test would notice it coming back. The behaviour itself is correct on the unmutated code. My scratch test used `h.host({ view: RUNNING, views: [{}], merge: { code: 1, stderr: 'Required status check is in progress' } })` and then `approve <id> --decision merge`. It ended in `approve` with `waitingFor: 'checks'`, `checksWait.by: 'factory'` and `hostCheck.rule: 'host-pending'`.
- **Fix:** add that step to a #211 job test (for example Test A or a new one). The stub's one clean read (`views: [{}]`) lets `tryMerge` reach `gh pr merge`, the merge is refused, and the next read is `RUNNING`. Assert the stage is `approve`, `waitingFor` is `'checks'`, `checksWait.by` is set, the rule is `host-pending` and not `host-refused`, and there is one entry comment.
- **Repeats:** no

## Minor (does not affect the verdict)
- AC15: `reject`, a base check that sends the job to `build`, a re-gate, and the `Merge failed:` catch are not tested one by one. Each relies on the single rule in `transition`, which the `block`, merge, `host-blocked` and `host-slow-checks` steps do exercise. I checked `reject` with a scratch test: stage `rejected`, `waitingFor: null`, no `checksWait`, and a later `merge` refuses with the `requireStage` message.
- AC18: the 15 s spacing between host reads (`HOST_POLL_MS` and the sleep) is not tested. Every test loop ends after one read, as the spec intends. If the sleep were removed, a `gh pr checks` that returns at once (for example "no required checks") would poll the host as fast as it can, and no test would fail.
- AC20, "the deadline passed... a later `approve-human` starts a new wait with a new `since`": the assertion compares against the first wait's `since`, not the backdated one. It is still proven indirectly, because the next `editJob` would throw if there were no `checksWait`.
- AC16: `queue` showing the `merge` hint for a job that really is waiting is not asserted. Test D checks `queue` only for the partial states. `queue` calls the same `nextHint` that `next` is tested through.
- AC12: the order (record the push before `gh pr edit`) is checked only by reading `openPr`. It is correct.

## What I checked
- Gate record: `gate-1.md` starts `# Gate, round 1: PASS` and has exactly one `Gated commit: fad49a3c2be50573b2afc1730a3010906c1d10ba.` line, which matches `git rev-parse HEAD` in the worktree. `git status --porcelain --untracked-files=no` prints nothing. There is one `## Checks` line, and under it `- PASS npm test ... Tests: 575 run, 575 passed, 0 failed.` The record holds, so I relied on it and did not re-run the suite. The gate file has no flags and no replaced checks.
- I read the brief, spec.md (every AC, the Plan, the Boundary probes, the I/O trace), build-1.md, and the whole diff `git diff origin/main...HEAD`: core.mjs, job.mjs, env.mjs, the bench adapter and cases, test/core.test.mjs and test/job.test.mjs.
- Walking the criteria: AC1 to AC11 and AC30 are tested at the unit level with exact `next`/`rule`/`blockers`/`reason` assertions, including the full Boundary probes table, a clock that throws for AC7, and every AC30 row. AC12, AC13, AC14 (the `tryMerge` path), AC16, AC17, AC19 to AC23 and AC29 are tested in Tests A to D against real throwaway repositories and the stub host. AC21 is tested through a 60 s hang that must return in under 20 s. AC26 has seven cases, and the README and SCORECARD read `82 of 84; false positives: 0 of 55`. No existing test was removed or loosened, and the #37 host test is unedited.
- Exercising the build, in a scratch copy of the tracked files, with tests added to the copy only:
  - refused merge, then a pending read: the job enters the wait (correct)
  - `reject` on a waiting job, then `merge`: the wait is cleared, and `merge` exits 1 with the `requireStage` message
  - `merge nope` and `merge` with no id: exit 1, "No job matches"
  - `hostWaitMinutes: 0` set in config while a job waits: no `pr checks`, the job goes to `needs-human`/`host-blocked`
  - a lock with a live pid that is 61 minutes old: treated as stale, and the run merges and leaves no lock
- Mutation: with the `doMerge` pending branch removed, all 8 `host` job tests still pass (the finding above).
- Read `takeMergeLock` and `dropMergeLock` for the own-pid rule (present in `alive`), the `finally` scope, and the held exit's own `NEXT:` line. Read `ghTry`, which passes `opts` through to `gh`'s `timeout`.
