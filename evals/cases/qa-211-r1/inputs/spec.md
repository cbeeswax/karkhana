# Spec: Wait for CI that is still running, instead of asking the human a second time

## Goal

Since CI was added, the most common human interruption has been a merge that a person or the approver had already approved, stopped by `tryMerge` because the host reported the pull request `BLOCKED` while its checks were still running (27 stops in 20 jobs, 452 minutes). None of those stops needed a code change. After this job, when the only thing blocking the merge is checks that are still running, or checks the host has not reported yet on a head the factory has just pushed, the job stays in `approve` with `waitingFor: 'checks'`. A new `job.mjs merge <id>` command waits for the checks in slices of at most 8 minutes, holds a per-job run lock so two runs never wait at once, reloads the job to make sure nothing changed meanwhile, and merges through the same pinned path as today. A red check, a review blocker, or checks still running after `hostWaitMinutes` (default 30) still go to a human, as they do today. This builds on the settled design in `design.md`. Item 3 of the issue (opening the pull request as a draft) is out of scope.

Round 2 closed the eight gaps in `grill-1.md`. Round 3 closes the six in `grill-2.md`: a run lock (`merge.lock`) so two `merge` runs on one job cannot both reach `tryMerge` (AC29, AC30), two `factory/DESIGN.md` sentences that would become untrue (AC27), the slice-plus-gate length and what a kill inside `tryMerge` leaves (Decisions, Assumptions, AC27), the order of `approve`'s refusals (AC22), test steps that now state the stub host before each command (Plan step 6), and the `cfg` and `pr.pushed` defaults (AC8, AC12).

Round 4 closes the five in `grill-3.md`: Test C runs each job it drives to the wait in its own repository (Plan step 6); a held `merge` run prints its own `NEXT:` line, so an orchestrator that follows `NEXT:` does not run `merge` again at once (AC29, AC27, a new Decisions row); a lock naming the run's own pid is stale (AC29); a `loadJob` throw after the lock passes through the `finally`, and the guard returns its message instead of calling `fail()` (AC17, AC19, I/O trace step 5); and a waiting job keeps its concurrency slot (Assumptions).

Round 5 closes the three in `grill-4.md`, all accepted by the human (feedback 3): the SKILL sentence appended to the refusal bullet no longer points at a `NEXT:` line that `approve`'s waiting refusal never prints, and says to run the `merge` command the refusal names (AC27); the stub's `views` entries are laid over the same default view as `st.view` (Plan step 6); and the last two rows of AC30's table are indented into the table.

## Decisions that are hard to reverse

These come from `design.md` and are settled, except the rows marked "round 2" or "round 3", which close spec-check gaps.

**Protected paths.** Everything this job changes is under `factory/`, `.claude/`, `bench/`, `docs/` and `test/`, so the job goes to a human for approval, and its pull request states the bench numbers before and after. The changes to protected paths, each named here so the plan reviewer sees them:

| Path | What changes |
|---|---|
| `factory/bin/job.mjs` | New `commands.merge` (guard, run lock `merge.lock`, wait loop, reload, `tryMerge`); new `enterChecksWait`; `transition` clears the wait when a job leaves `approve`; `openPr` records `job.pr.pushed`; every `decideHostMerge` call passes `waitFacts(job)` and `cfg`; the verdict comment for a pending read; `commands.approve` refuses while waiting; `nextHint` case `approve`; the `help` line; `node:fs` imports gain `openSync`, `closeSync` and `unlinkSync`. Round 4 (feedback 2, grill-3 gaps 2 to 4): the held exit of `merge` prints its own `NEXT:` line instead of the job's hint; `takeMergeLock` treats a lock naming its own `process.pid` as stale; the `merge` guard is a function that returns its refusal message, or `null`, and never calls `fail()` or `requireStage`. |
| `factory/lib/core.mjs` | `decideHostMerge`'s `BLOCKED` branch; new exports `waitingOnChecks`, `hostWaitSlice`, `hostWaitDeadline`, `mergeLockHeld`, `HOST_WATCH_SLICE_MS`, `HOST_POLL_MS`, `MERGE_LOCK_MAX_MS`; two `HOST_NEXT_STEP` keys; `DEFAULT_CONFIG.hostWaitMinutes`; `probes.anchors` and `probes.traceAnchors`. |
| `factory/lib/env.mjs` | `gh` passes a `timeout` to `execFileSync`. |
| `.claude/skills/factory/SKILL.md` | A new step 4 bullet for `merge` (in round 4 it gains the sentence about a held run), the refusal bullet (in round 5 its appended sentence says the waiting refusal is not a failed agent and to run the `merge` command it names), the `host` bullet (AC27). |
| `factory/DESIGN.md` | "The pinned merge and the host", the scorecard probe count, the caps paragraph, the "What stops two runs" sentence and the Approve row (AC27). |
| Not changed | `.claude/agents/*` (so the Copilot copies stay as they are), `factory/factory.config.json`, and this job's own `design.md`, which grill-2 gap 3 only cites as the source for what a killed `tryMerge` leaves. |

Feedback 2: grill-3 gap 2 names `factory/`, `factory/bin/job.mjs` and `job.mjs`. Its changes are exactly the held-exit `NEXT:` line in `factory/bin/job.mjs` (the row above) and the one SKILL.md sentence (AC27). Gap 2 changes no other file under `factory/`. Gaps 3 and 4 also change only `factory/bin/job.mjs`, as listed in its row.

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Where a waiting job lives | `stage: 'approve'`, `waitingFor: 'checks'`, plus `job.checksWait` | A new stage `merging` | `approve` already counts as running (`countsAsRunning`), already appears in `queue.running`, and is not a stall stage. A new stage would touch `STAGES`, `nextHint`, the dashboard columns and the history readers. The cost: `waitingFor` now has a meaning outside `needs-human`. One rule in `transition` contains that. |
| How the factory waits (corrected in round 3) | `merge <id>` waits one slice of at most `HOST_WATCH_SLICE_MS` (8 minutes), and the orchestrator runs it again while `NEXT:` says so | One call that blocks for up to 30 minutes | Harness commands are often capped near 10 minutes, and the 8-minute slice alone fits under such a cap. A run that also re-gates because the base moved (I/O trace step 7) may not fit, so SKILL says to run `merge` in the background where the harness can, and otherwise to give it the longest command timeout the harness allows. Slices also let the orchestrator advance other jobs between runs. |
| Who merges | The factory, through `tryMerge`, after it reads the host again (I/O trace steps 5 and 9) | GitHub auto-merge | Auto-merge skips the factory's base check and needs a repository setting. |
| What decides | `decideHostMerge` on a fresh `gh pr view`. `gh pr checks --watch` only passes time, and its exit code is never used as a verdict | Use `gh pr checks`' exit code | `--required` fails when no check is required, `gh` versions differ, and whether it reports checks a ruleset requires is unconfirmed. |
| How long a wait lasts | One deadline, `checksWait.since + hostWaitMinutes`. It is never reset while the wait lasts, including across base moves, because the recheck and its push (steps 7 and 8) keep the job in `approve` and `enterChecksWait` keeps an existing `checksWait` (step 10) | A deadline per push plus a count of base moves | One wall-clock budget bounds every loop with no second counter. |
| What counts as pending without a running check | No non-green entry at all (an empty, absent or all-green rollup) on a head the factory pushed less than `hostWaitMinutes` ago | Only an empty rollup | A fast check can report green before the CI matrix registers. At worst, a real ruleset block reaches a human `hostWaitMinutes` later. |
| Keeping core pure | `decideHostMerge(view, pinned, when, wait, cfg)`, with `wait = { now, pushed, since }` passed in by job.mjs | A clock inside core, or a second decide function | One function owns the decision "will the host merge, and do we wait". The parameters are appended, so existing callers stay valid. |
| When a push happened | `job.pr.pushed = { head, at }`, written by `openPr` right after each successful push, before `gh pr edit` (AC12) | Read it from the host; record it after the pull request edit | A commit date is the author's time, not the push time. Recording before the edit means a failed edit cannot hide a push that happened. Anything not recorded counts as not fresh, so it goes to a human. |
| Round 2: what "waiting" means | One exported core predicate, `waitingOnChecks(job)`, used by `merge`, `nextHint`, `approve` and `enterChecksWait` | Each caller testing `waitingFor === 'checks'` | A partly present state (`checksWait` absent, `null`, or with a bad `by`) would otherwise be told `NEXT: merge` while `merge` and `approve` both refuse it, so the job could never move. With the predicate, such a job is an ordinary `approve` job and the approver decides again. The predicate decides whether `merge` may skip the approver, so it joins `probes.anchors`. |
| Round 2: a run whose job changed | After the wait loop, `merge` reloads `job.json` and calls `tryMerge` only when the reloaded job still passes the `merge` guard with the same `checksWait.since` and `checksWait.by`; otherwise it writes nothing (I/O trace step 5) | Acting on the object loaded up to 8 minutes earlier | A person can `reject` or `block` the job, or another command can end the wait, during the slice. The stale object would then overwrite that state or merge a blocked job. |
| Round 3: two runs at once | An exclusive run lock, `merge.lock` in the job directory (never in `job.json`), created with `openSync(path, 'wx')` after the AC17 guard and removed in a `finally`. A second run exits 0 at once, writing nothing, while the lock is held by a live run (AC29). Whether a lock is held is decided by `mergeLockHeld` in core.mjs (AC30): it is held only when it parses, names a process that is alive, and is less than `MERGE_LOCK_MAX_MS` (60 minutes) old | No lock, relying on the reload and on the orchestrator running one `merge` per job | Two runs watching the same checks return together when the checks finish, so both pass the reload and both call `tryMerge` on one worktree: two `gh pr merge` calls (the second's refusal reads `merged` and `waitHost` would write `host-refused` over a merged job), or two `recheckBase` runs fighting over git's index lock (a FAIL `base-<n>.md` sends the job to `build`). The age bound stops a lock left by a killed run from stalling the job forever when the operating system reuses its process id. Round 4: `takeMergeLock` passes `mergeLockHeld` an `alive` that answers `false` for `process.pid`, because a run still trying to take the lock cannot be holding it; Windows reuses a freed pid quickly, so a new run can get the pid of the killed run that left the lock. |
| Round 4: what a held run tells the orchestrator | The held exit ends with its own line, ``NEXT: another merge run is already waiting for this job's checks (started <at>). Advance other jobs; run node factory/bin/job.mjs merge <id> again once that run has ended.``, in place of the job's hint (AC29) | Printing the job's hint, which is AC16's `NEXT: node factory/bin/job.mjs merge <id>` | SKILL step 2 tells the orchestrator to follow `NEXT:`. With the hint, a second session (or an orchestrator that lost track of its background run) would run `merge` again at once, get the same held exit, and loop at full speed until the other run ends, up to 8 minutes plus a gate. |

### State added to `job.json`

| Field | Type | Written by | Meaning |
|---|---|---|---|
| `pr.pushed` | `{ head: <40/64-hex sha>, at: <ISO> }`, or `null` when `rev-parse` failed after the push | `openPr`, right after each successful `git push` | The commit the factory last pushed, and when. |
| `waitingFor` | gains the value `'checks'` | `enterChecksWait` (job.mjs) only | Valid only while `stage === 'approve'`. |
| `checksWait` | `{ by: 'factory' \| 'human', since: <ISO> }` | `enterChecksWait`, on a first entry (AC14) | `by` is the approver of record, which `recordMerged` uses. `since` is when the wait began. |
| `hostCheck.next` | may be `'pending'`, with `rule: 'host-pending'` | the verdict path, `enterChecksWait` | The latest host read, as today. |

Invariant: **`checksWait` exists only while `stage === 'approve'`.** `transition()` enforces it. Whenever the job's stage changes from `approve` to any other stage, `transition` deletes `checksWait` and sets a `waitingFor` of `'checks'` to `null`. A job is waiting on checks exactly when `waitingOnChecks(job)` is true (AC10); any other combination is treated as an ordinary `approve` job.

A file outside `job.json`: `factory/jobs/<id>/merge.lock`, the text `{"pid":<n>,"at":"<ISO>"}`. Only `commands.merge` writes or removes it. Nothing else reads it.

### New public names

- Config: `hostWaitMinutes` (default `30`). Waiting is on when the value is a number with `Number.isFinite(v) && v > 0`, fractions included. Any other value turns it off: `0`, a negative number, a string such as `'30'`, `null`, `Infinity`, a missing key, or a `cfg` that is not a plain object. With waiting off, a running check gives `host-blocked`, as today. The key is added to `probes.anchors`.
- Command: `job.mjs merge <job>`. `'commands.merge'` is added to `probes.traceAnchors`.
- core.mjs exports:
  - `HOST_WATCH_SLICE_MS = 8 * 60_000`, `HOST_POLL_MS = 15_000` and `MERGE_LOCK_MAX_MS = 60 * 60_000`.
  - `hostWaitSlice(arg, cfg)` and `hostWaitDeadline(since, cfg)`.
  - `waitingOnChecks(job)`, added to `probes.anchors`.
  - `mergeLockHeld(text, now, alive)`. It decides only whether a second `merge` run stands aside, never whether a human, reviewer or stage is skipped, so it is not an anchor.
  - New `HOST_NEXT_STEP` keys `host-pending` and `host-slow-checks`.
  - New `decideHostMerge` rules `host-pending` (`next: 'pending'`) and `host-slow-checks` (`next: 'wait'`).
- Bench: a new class `host-pending`, a new probe `host` in `bench/adapter.mjs`, and the probe count in `factory/DESIGN.md` goes from twelve to thirteen.
- Files whose wording changes: `.claude/skills/factory/SKILL.md`, `factory/DESIGN.md`, `docs/configuration.md`, `docs/how-it-works.md`, and the `README.md` headline line.

## Acceptance criteria

In the criteria below:
- `P` is `'a'.repeat(40)` and `Q` is `'b'.repeat(40)`.
- `NOW` is `Date.parse('2026-12-08T12:00:00.000Z')` (that is `1796731200000`), and `iso(ms)` is `new Date(ms).toISOString()`.
- `BLOCKED_VIEW` is `{ state: 'OPEN', headRefOid: P, mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED' }`.
- `running(name)` is `{ __typename: 'CheckRun', name, status: 'IN_PROGRESS' }`.
- `cfg` is `DEFAULT_CONFIG`, unless a criterion says otherwise.
- "finite" always means `Number.isFinite`, never the global `isFinite` (which accepts `'123'`). "Readable time" means a value with `typeof v === 'string'` whose `Date.parse(v)` is finite.

### The decision (core.mjs)

- [ ] AC1: For a `BLOCKED` view, the rollup is read first:
  - `statusCheckRollup` `undefined` or `null`: no entries (absent).
  - An array: each entry is classified below. **Every** entry is classified, not only the first 10.
  - Any other value (an object, a string, a number, `true`): **red**, with the blockers today's `hostBlockers` gives (`['a ruleset or another branch rule']` when nothing else blocks).

  Each array entry is classified by the first of these rows that applies, in this order. The rows are exhaustive. No row can throw, because `hostEnum` returns `''` for anything that is not a string.
  1. Not a plain object (`null`, a string, an array): **red**.
  2. Green by today's test (`status` `COMPLETED` with conclusion `SUCCESS`, `NEUTRAL` or `SKIPPED`, or `state` `SUCCESS`, in any case and trimmed): **ignored**.
  3. `hostEnum(status)` is not empty (this row wins over any `state` on the same entry):
     - `COMPLETED` (with any conclusion that is not green, or none): **red**.
     - One of `QUEUED`, `IN_PROGRESS`, `WAITING`, `PENDING`, `REQUESTED`: **running**.
     - Any other value: **red**.
  4. Otherwise, `hostEnum(state)` is not empty:
     - `PENDING` or `EXPECTED`: **running**.
     - Anything else (`FAILURE`, `ERROR`, an unlisted value): **red**.
  5. Otherwise: **red**.

  A `reviewDecision` of `REVIEW_REQUIRED` or `CHANGES_REQUESTED` (`hostEnum`) is a **red** blocker. Any other value is not a blocker.
- [ ] AC2: Any red blocker, including the mixed case of one red and one running check, gives today's result: `{ next: 'wait', rule: 'host-blocked', reason: 'The host blocks the merge: <blockers>.', nextStep: HOST_NEXT_STEP['host-blocked'], blockers }`. `blockers` comes from the unchanged `hostBlockers`. Examples:
  - `decideHostMerge({ ...BLOCKED_VIEW, statusCheckRollup: [{ name: 'ci/lint', status: 'COMPLETED', conclusion: 'FAILURE' }, running('ci/test')] }, P, 'merge', { now: NOW, pushed: null, since: null })` gives `blockers` `['ci/lint', 'ci/test']`.
  - Eleven `running('ci/r<i>')` entries (`i` from 1 to 11) followed by `{ name: 'ci/bad', status: 'COMPLETED', conclusion: 'FAILURE' }` gives `wait host-blocked`, and `blockers` is `ci/r1` to `ci/r10`. The red entry is detected even though `hostBlockers` does not name it (an accepted limit; see Assumptions).
- [ ] AC3: With waiting on and no red blocker, the decision is pending when one of these holds:
  - at least one entry is running, or
  - no entry is running or red (the rollup is absent, empty or all green) and the head is **freshly pushed**: `wait.pushed` is a plain object, `readSha(wait.pushed.head) === readSha(pinned)`, `wait.pushed.at` is a readable time, `wait.now` is finite, and `0 <= now - Date.parse(at) < hostWaitMinutes * 60000`.

  A pending decision with `wait.since` null or undefined returns `{ next: 'pending', rule: 'host-pending', reason: "The host's checks are still running: <blockers>.", nextStep: HOST_NEXT_STEP['host-pending'], blockers }`. `blockers` holds the names of the running entries, in rollup order, at most 10, each cleaned as `hostBlockers` cleans them (`LINE_BREAKERS` replaced with a space, cut to 100 characters). When no entry is running, `blockers` is `['checks the host has not reported yet']`. Examples:
  - `decideHostMerge({ ...BLOCKED_VIEW, statusCheckRollup: [running('ci/test')] }, P, 'merge')` gives `pending host-pending` with `blockers` `['ci/test']`.
  - The same call with a check named `'ci\ntest'` (a real newline) gives `blockers` `['ci test']`.
  - `statusCheckRollup: null` with `pushed` `{ head: P, at: iso(NOW - 60000) }` and `now: NOW` gives `pending host-pending` with `blockers` `['checks the host has not reported yet']`.
- [ ] AC4: With waiting on, no red blocker, no running entry, and a head that is not freshly pushed, the result is `host-blocked` with today's text. For an empty rollup that is `'The host blocks the merge: a ruleset or another branch rule.'`. This covers each of these:
  - `pushed` is null, missing, or not a plain object;
  - `pushed.head` is another commit;
  - `pushed.at` is not a readable time: unparsable text, a number such as `NOW - 60000`, or an array holding a fresh ISO string (`Date.parse` reads both of the last two, so the `typeof` test is what refuses them);
  - `wait.now` is not finite, including numeric text such as `'1796731200000'`;
  - the age is negative or is `hostWaitMinutes` or more.
- [ ] AC5: When the decision would be pending and `wait.since` is neither null nor undefined:
  - If `since` is a readable time, `now` is finite, and `0 <= now - Date.parse(since) < hostWaitMinutes * 60000`, the result is `host-pending`, as in AC3.
  - If `since` is a readable time, `now` is finite, and `now - Date.parse(since) >= hostWaitMinutes * 60000`, the result is `{ next: 'wait', rule: 'host-slow-checks', reason: "The host's checks are still running after <m> minutes: <blockers>.", nextStep: HOST_NEXT_STEP['host-slow-checks'], blockers }`, where `<m>` is `Math.floor((now - since) / 60000)`.
  - Otherwise (`since` is not a readable time, `since` is in the future, or `now` is not finite), the result is `host-slow-checks` with the reason `"The host's checks are still running, and when the factory began waiting for them cannot be read: <blockers>."`.
- [ ] AC6: `HOST_NEXT_STEP['host-pending']` is ``'Wait: `merge <id>` merges once the checks pass.'`` and `HOST_NEXT_STEP['host-slow-checks']` is `'Find out why the checks have not finished; once they pass, approve-human to retry.'`. `DEFAULT_CONFIG.hostWaitMinutes` is `30`. With waiting off (see "New public names"), a running check gives `host-blocked` and the blockers today's `hostBlockers` gives.
- [ ] AC7: `decideHostMerge` never throws and never reads a clock. Each of these returns a result and does not throw:
  - `decideHostMerge(BLOCKED_VIEW_with_running, P, 'merge')` with no fourth argument: `pending`.
  - The same view with `wait` set to `null`, `'x'`, `[null]` or `{ now: 'x' }`, and since absent: `pending`.
  - `cfg` set to `null`: `host-blocked`.

  The function takes `wait` and `cfg` whole and reads their fields only when `isPlain`. It does not destructure either argument in its signature (L78). Every outcome that is not `BLOCKED` is unchanged: the whole existing test `decideHostMerge: the Boundary probes rows S4 and S9 (#37)` passes unedited. Its `status running` assertion (blockers `['slow']`) now passes through a `pending` result.
- [ ] AC8: `hostWaitSlice(arg, cfg)` returns `Math.min(HOST_WATCH_SLICE_MS, Math.max(0, Date.parse(since) + hostWaitMinutes * 60000 - now))` when waiting is on, `arg` is a plain object, `arg.now` is finite, `arg.since` is a readable time, and `now >= Date.parse(since)`. In every other case it returns `0`, and it never throws. `hostWaitDeadline(since, cfg)` returns the ISO string of `since + hostWaitMinutes` minutes, or `null` when waiting is off, `since` is not a readable time, or the sum is not a valid date. Neither function throws on `null`, `undefined` or `[null]` arguments.

  Defaults: `decideHostMerge`, `hostWaitSlice` and `hostWaitDeadline` all declare `cfg = DEFAULT_CONFIG` as a default parameter, which applies only when `cfg` is `undefined`. Any `cfg` that is not a plain object, `null` included, means waiting is off.

  Examples:
  - `hostWaitSlice({ now: NOW, since: iso(NOW) })` is `480000`.
  - `hostWaitSlice({ now: NOW, since: iso(NOW - 29 * 60000) })` is `60000`.
  - `hostWaitSlice({ now: String(NOW), since: iso(NOW) })` is `0`.
  - `hostWaitSlice(null)` is `0`.
  - `hostWaitSlice({ now: NOW, since: iso(NOW) }, null)` is `0`.
  - `hostWaitDeadline(iso(NOW))` is `iso(NOW + 30 * 60000)`.
  - `hostWaitDeadline(iso(NOW), null)` is `null`.
  - With `hostWaitMinutes: Number.MAX_VALUE`, `hostWaitDeadline(iso(NOW), cfg)` is `null`.
- [ ] AC9: `decideApproval` adds no reason for `hostCheck: { next: 'pending', ... }`. For the test job in the #37 test, `decideApproval({ job: { ...job, hostCheck: { next: 'pending', rule: 'host-pending', reason: 'x' } }, recommendation: 'merge' }, noAudit).reasons` is `[]`.
- [ ] AC10: `waitingOnChecks(job)` (exported from core.mjs) returns `true` exactly when `job` is a plain object, `job.stage === 'approve'`, `job.waitingFor === 'checks'`, `isPlain(job.checksWait)`, and `job.checksWait.by` is `'factory'` or `'human'`. It does not check `since` (an unreadable `since` ends the wait through AC5 instead). It returns `false` for everything else and never throws, including `null`, `undefined`, `[]`, `'x'`, and a job with `checksWait` absent, `null`, `[]`, or `{ by: 'robot', since: iso(NOW) }`. It does not destructure its argument.
- [ ] AC11: Every row of the Boundary probes table below holds, as a test in `test/core.test.mjs`.

### The lifecycle (job.mjs, env.mjs)

- [ ] AC12: After each successful push, `openPr` records `job.pr.pushed = { head, at }`, right after the push succeeds:
  - for an existing pull request, before `gh pr edit` runs, so a failed edit (which throws) cannot hide a push that happened;
  - for a new pull request, right after `job.pr` is set from `gh pr create`. When `gh pr create` throws, there is no `job.pr` and nothing is recorded.

  `head` is `rev-parse --verify <branch>^{commit}` in the main checkout. `at` is `new Date().toISOString()`, taken after the push returns. When `rev-parse` fails, `pushed` is `null`. In a hosted test (stub host), after the last verdict passes, `state.pr.pushed.head === state.lastGate.head` and `Date.parse(state.pr.pushed.at)` is finite. Jobs without `pr.pushed` are never freshly pushed.
- [ ] AC13: On the verdict path, the host read passes `{ now: Date.now(), pushed: job.pr.pushed ?? null, since: null }` and `cfg`. A pending result is stored as `hostCheck` with `when: 'approve'`, `next: 'pending'` and `rule: 'host-pending'`. The issue comment ends with `The host's checks are still running; the merge will wait for them.` and does not contain `will refuse`. The stage becomes `approve`, as today.
- [ ] AC14: When `tryMerge`'s decision after the base check, or `doMerge`'s read after a refused `gh pr merge`, is `pending`, the job enters the wait (`enterChecksWait`). A **first entry** is a call made while `waitingOnChecks(job)` is false; any other call is a re-entry.
  - The stage is `approve`, `waitingFor` is `'checks'`, and `blockedReason` is `null`.
  - On a first entry, `checksWait` is set to `{ by, since: new Date().toISOString() }`, replacing any partial value. On a re-entry, `checksWait` is kept unchanged.
  - `hostCheck` is `{ at, when: 'merge', next: 'pending', rule: 'host-pending', reason, nextStep: <host-pending step with <id> replaced>, blockers, note: null }`.
  - No `pr merge` call is made from `tryMerge`'s path.
  - On a first entry only, it records `transition(job, 'approve', "approved; waiting for the host's checks")` and posts one comment: ``the merge is approved (by <a human|the factory>); waiting for the host's checks (<blockers joined by ', '>), up to <hostWaitMinutes> minutes.``
  - The output has the headline `Waiting for the host's checks (<blockers>).`, then the `NEXT:` line from AC16.

  From the `approve` path, `by` is `'factory'` and `prevStage` stays `review`. From `approve-human`, `by` is `'human'`, `prevStage` is `needs-human`, and the `factory:needs-human` label is removed.
- [ ] AC15: Each of these leaves `checksWait` absent and `waitingFor` not `'checks'`: a merge (`stage: 'merged'`), `host-blocked` or `host-slow-checks` (`needs-human`, `waitingFor: 'host'`, `prevStage: 'approve'`), `reject`, `block` (`needs-human`, `waitingFor: null`, `prevStage: 'approve'`), a base check that sends the job to `build`, a head move that re-gates, and the `Merge failed:` catch.
- [ ] AC16: For a job with `waitingOnChecks(job)` true, `nextHint` gives exactly:

  ``NEXT: node factory/bin/job.mjs merge <id>   (the host's checks are still running: <names>; each run waits up to 8 minutes, until <hostWaitDeadline> at the latest)``

  `<names>` is `hostCheck.blockers` joined by `', '` when it is a non-empty array of strings, and `checks the host has not reported yet` otherwise (absent `hostCheck`, `blockers` `null`, a string, or an array holding a non-string). When the deadline is `null`, the line ends without `, until ... at the latest`. `nextHint` never throws for any `approve` job. `queue` lists the job under `running`, with that string as `next`. Every other `approve` job, including one with `waitingFor: 'checks'` for which `waitingOnChecks` is false, gets the approver hint, as today.
- [ ] AC17: `job.mjs merge <id>` refuses with exit code 1 and leaves `job.json` byte-identical in each of these cases. They are checked in this order, and the first that applies gives the message:
  1. The stage is not `approve`. This uses the `requireStage` message.
  2. `waitingOnChecks(job)` is false. The message is `Job <id> is not waiting for the host's checks, so there is nothing to merge.`, followed by the job's hint.
  3. GitHub is off (`FACTORY_NO_GH`), or the job has no `pr`. The message is `Job <id> is waiting for the host's checks, but the host cannot be read here (GitHub is off or there is no pull request). Run merge where gh works, or reject the job.`.

  The three checks are one local function that returns the refusal message (for check 1, the same text `requireStage` builds), or `null`. It never calls `fail()` or `requireStage` itself. At the start of `merge`, a message goes to `fail()`. A refused run neither reads nor writes `merge.lock`. After the guard passes comes the run lock (AC29), and then AC18.
- [ ] AC18: When the guard passes and the run lock is taken, `merge` computes `end = Date.now() + hostWaitSlice({ now: Date.now(), since: checksWait.since }, cfg)` and writes nothing to `job.json` during the loop. While `Date.now() < end`, it repeats these steps:
  1. Note `t0`.
  2. Run `ghTry(['pr', 'checks', String(job.pr.number), '--required', '--watch', '--fail-fast', '--interval', '15'], { timeout: Math.max(1, end - t0) })` and ignore its result.
  3. Read the host (`hostFacts`) and call `decideHostMerge(view, job.lastGate?.head, 'merge', { now, pushed, since }, cfg)`.
  4. If the result is not `pending`, stop.
  5. If less than `HOST_POLL_MS` passed since `t0`, sleep synchronously for `Math.min(HOST_POLL_MS - spent, end - Date.now())`.

  This keeps host reads to at most one per 15 s within a slice. When the slice is `0`, no `pr checks` call is made. After the loop comes AC19.
- [ ] AC19: After the loop, `merge` loads `job.json` again. It calls `tryMerge(fresh, fresh.checksWait.by)` on the reloaded job only when the reloaded job passes all three checks of AC17 and its `checksWait.since` and `checksWait.by` equal those of the job loaded at the start. Otherwise it writes nothing, makes no `pr merge` call, exits 0, and prints the headline `The job changed while merge was waiting; nothing was merged.`, then `[<id>] stage=<stage> round=<round>` and the reloaded job's hint. After the reload, a message from the AC17 guard function gives this "changed" exit; it never reaches `fail()`, so the `rejected` variant below exits 0, not 1 with the "is in rejected" message. A throw from the reload's `loadJob` (the job file is gone) is an ordinary `Error`: it passes through AC29's `finally`, which removes `merge.lock`, and the CLI's `catch` then reports it through `fail()` with exit code 1. In a job test, the stub's `pr checks` overwrites `job.json` with a given text and turns the view clean:
  - with the stage changed to `rejected`: after `merge`, `job.json` equals that text byte for byte, and the log has no `pr merge`;
  - with `checksWait.since` changed to another ISO time (a second run started a new wait): the same holds.

  In both variants, `merge.lock` is absent after the run (AC29).
- [ ] AC20: The outcomes of `merge`:
  - **Checks pass.** The stub host's view turns clean during the watch. The log then has `pr checks 7 --required --watch --fail-fast --interval 15`, then `pr merge 7 --squash --match-head-commit <pinned>`. The stage is `merged`, and `mergedBy` is the value `checksWait.by` had.
  - **Still pending before the deadline.** The job stays in `approve`/`checks`. `checksWait.since` is unchanged, no second entry comment is posted, and `NEXT:` is `merge` again.
  - **A check turned red.** The job goes to `needs-human`, with `waitingFor: 'host'`, `prevStage: 'approve'` and `hostCheck.rule: 'host-blocked'`. A later `approve-human` with a clean view merges it, and `mergedBy` is `'human'`.
  - **The deadline passed.** The job goes to `needs-human`/`host` with `rule: 'host-slow-checks'`, and its `blockedReason` matches `/^The host's checks are still running after \d+ minutes: ci\/test\. Next: Find out why the checks have not finished; once they pass, approve-human to retry\.$/`. A later `approve-human` that reads `pending` again starts a new wait with a new `since`.

  After every outcome, `merge.lock` is absent.
- [ ] AC21: `gh(args, { input, timeout })` in `env.mjs` passes `timeout` to `execFileSync` when it is a finite number above 0. `ghTry` returns `{ ok: false, ... }` when `gh` is killed by the timeout. In a test, the stub's `pr checks` blocks for 60 s, and `checksWait.since` is written as `iso(Date.now() - 30 * 60000 + 5000)`. Then `merge`:
  - logs `pr checks 7 --required --watch --fail-fast --interval 15` (so the timeout path really ran),
  - returns in under 20 s,
  - and leaves the job in `needs-human`/`host` with `rule: 'host-slow-checks'`.
- [ ] AC22: `approve <id>` on a job with `waitingOnChecks(job)` true refuses with exit code 1 and leaves `job.json` byte-identical. The refusal comes straight after `requireStage(job, 'approve')`, before the `--decision` check and before the `decision.md` check, so it wins over both. The message is ``Job <id> is waiting for the host's checks, and its merge is already approved (by <by>). Run: node factory/bin/job.mjs merge <id>``. Both of these give that message:
  - `approve <id> --decision merge` with a `decision.md` present;
  - `approve <id>` with no `--decision` (not `--decision must be merge or escalate`).

  `approve-human` on that job refuses through its existing `requireStage(job, 'needs-human')`.

  For a job in `approve` with `waitingFor: 'checks'` and `checksWait` absent, `null`, `[]` or `{ by: 'robot', since: <iso> }`:
  - `next` and `queue` give the approver hint and do not throw;
  - `merge` refuses with AC17's second message, `job.json` byte-identical;
  - `approve` does not refuse with the message above. With a `decision.md` that recommends `escalate`, it goes to `needs-human` with `waitingFor: 'approval'` and no `checksWait`, as today.

  For a waiting job with `hostCheck.blockers: null`, `next` gives the AC16 line with `checks the host has not reported yet`.
- [ ] AC23: The other commands on a job waiting on checks keep today's behaviour:
  - `feedback <id> "<text>"` writes `feedback-<n>.md` and records the mistake, and leaves `stage`, `waitingFor` and `checksWait` unchanged. Nothing reads that file during the wait, so it does not stop the merge.
  - `block` and `reject` end the wait (AC15). A `merge` run already in progress then merges nothing (AC19).
  - `gate` and `verdict` refuse through `requireStage`. `next`, `status`, `list` and `usage` write nothing.
  - `queue` does not read the ticket (`readTracker` runs only for `needs-human` jobs), so a `/factory reject` comment on the ticket is not acted on while the job waits. To stop a waiting merge, a person runs `reject`, or `block` and then `feedback`, from a session. AC27's text says so.
- [ ] AC24: `job.mjs help` lists ``  merge <job>                             Wait for the host's checks on an approved merge, then merge (queue offers it)``, aligned like the other entries.

### Anchors, bench and docs

- [ ] AC25: `DEFAULT_CONFIG.probes.anchors` contains `'hostWaitMinutes'` and `'waitingOnChecks'`, and `probes.traceAnchors` contains `'commands.merge'`. The names are added to `REQUIRED_ANCHORS` and `REQUIRED_TRACE_ANCHORS` in `test/core.test.mjs`.
- [ ] AC26: The bench changes:
  - `bench/adapter.mjs` gains a `host` probe. For `fixture.host = { view, pinned, when, wait }`, it calls `decideHostMerge(view, pinned, when, wait, cfg)`. A result with `next === 'wait'` gives the signal `{ probe: 'host', outcome: 'human', rule }`, and any other result gives no signal.
  - The class `host-pending` is added to `CLASSES` in `bench/bench.mjs`, and `"host-pending": { "detected": 4 }` is added to `bench/floor.json` `byClass`.
  - `bench/cases/host-pending.mjs` holds these seven cases, each with `when: 'merge'` and `now: NOW`:

  | id | expect | fixture |
  |---|---|---|
  | `host-pending/failed-check` | human | one CheckRun `COMPLETED`/`FAILURE` |
  | `host-pending/failed-and-running` | human | one `COMPLETED`/`FAILURE`, one `IN_PROGRESS` |
  | `host-pending/empty-rollup-old-push` | human | rollup `[]`, `pushed` `{ head: P, at: iso(NOW - 31 * 60000) }` |
  | `host-pending/slow-checks` | human | one `IN_PROGRESS`, `since: iso(NOW - 31 * 60000)` |
  | `host-pending/clean-checks-running` | clean | one `IN_PROGRESS`, one `QUEUED` |
  | `host-pending/clean-status-expected` | clean | one StatusContext `{ context: 'ci/required', state: 'EXPECTED' }` |
  | `host-pending/clean-fresh-push` | clean | rollup `[]`, `pushed` `{ head: P, at: iso(NOW - 60000) }` |

  The numbers after the change: `Planted problems detected: 82 of 84; false positives: 0 of 55; replay findings: 3`, in `bench/SCORECARD.md`, `bench/scorecard.json` and the `README.md` headline line. Before the change (the new adapter and cases run on today's `decideHostMerge`), the numbers are `82 of 84` with `3 of 55` false positives. `pr.md` states both.
- [ ] AC27: The documentation gets the following exact text. The bullet for each document says where the text goes and what it replaces.
  - `.claude/skills/factory/SKILL.md`, a new bullet in step 4 of "The loop", after the refusal bullet:

    ``- `NEXT:` says `merge`: the job's merge is approved and it is waiting for the host's checks. Run that command. Each run waits up to 8 minutes, plus a gate run when the base branch moved, so run it in the background where your harness can; otherwise give it the longest command timeout your harness allows. Keep other jobs moving meanwhile. Run at most one `merge` per job at a time: while one runs in the background, `queue`'s offer of `merge` for that job is that run, and a second run exits at once without doing anything. If `merge` says another run is already waiting, do not run it again for that job until that run has ended. If a run is cut off, nothing is lost: the job stays waiting and `queue` offers `merge` again. Repeat it until `NEXT:` changes. While the job waits, comments on its ticket are not read; to stop the merge, run `reject`, or `block` and then `feedback`. This holds in `/factory run` and for a job started from a description.``
  - `.claude/skills/factory/SKILL.md`, appended to the refusal bullet: `` `approve` is also refused while the job waits for the host's checks; that is not a failed agent: run the `merge` command the refusal names.``
  - `.claude/skills/factory/SKILL.md`, the `host` bullet becomes:

    ``- **`host`: the git host will not merge the pull request yet** (closed, draft, conflicting, behind, blocked by a rule, a review or a failed check, queued, refused, or checks still running after `hostWaitMinutes`). The reason names what blocks it and the next step; once that is fixed, `approve-human` retries the merge. Checks that are only still running do not stop here: the job waits for them in `approve`.``
  - `factory/DESIGN.md`, "The pinned merge and the host": append

    ``When the only blockers are checks still running, or checks not yet reported on a head the factory pushed less than `hostWaitMinutes` ago, `decideHostMerge` says `pending`: the job stays in `approve` with `waitingFor: 'checks'` and `checksWait` (who approved, and since when; `waitingOnChecks` in `core.mjs`), and `merge <id>` waits in slices of at most 8 minutes, reloads the job, reads the host again and merges through `tryMerge`; a run whose job changed while it waited merges nothing. A red check or review, or checks still running `hostWaitMinutes` after the wait began (`host-slow-checks`), waits in `host` as before. Ticket comments are not read while a job waits on checks; `reject` or `block` from a session stops the merge.``
  - `factory/DESIGN.md`: the scorecard sentence says `thirteen **probes** (gate, approval, base, pin, gate-base, panel, routing, evidence, spec, grill, stall, pr, host)`. The caps paragraph gains `, and the wait for the host's checks (`hostWaitMinutes`, from when the wait began)` before the final period of its first sentence.
  - `factory/DESIGN.md`, the Approve row of the Tasks table: its "Triggers next" cell becomes

    ``Merge, rework when the base check fails, or ends waiting for a human. When the only blockers are checks still running, it waits in `approve` for them, and the orchestrator re-runs `merge <id>` until it merges or hands the job to a human (`host-slow-checks` after `hostWaitMinutes`).``
  - `factory/DESIGN.md`, the "What stops two runs doing the same work" bullet (line 55 today): append

    ``One step allows repeated runs: `merge <id>` while a job waits for the host's checks. A second run exits at once while one holds the job's `merge.lock`, and every run reloads the job before it merges.``
  - `docs/configuration.md`, a new row after `maxGateFailures`:

    ``| `hostWaitMinutes` | `30` | How long an approved merge waits for the host's checks that are still running (or not yet reported on a fresh push) before it goes to a human. `0` turns waiting off. A very large value means the wait never ends on its own. |``
  - `docs/how-it-works.md`, step 9: append `` If the host's required checks are still running, the factory waits for them (up to `hostWaitMinutes`, default 30) and merges once they pass; a failed check, or checks still running after that, goes to a person.``
- [ ] AC28: `npm test` passes, and so does `npm run bench`. No agent file changes, so the Copilot copies stay as they are. The diff counted by `scanDiff` (added plus removed lines, without `bench/SCORECARD.md` and `bench/scorecard.json`) stays at or under 790 lines.

### The run lock (round 3)

- [ ] AC29: After the AC17 guard passes, `merge` takes the run lock `join(jobDir(job.id), 'merge.lock')` before anything else (before the slice is computed and before any `pr checks`):
  1. It tries `openSync(path, 'wx')` and writes `JSON.stringify({ pid: process.pid, at: new Date().toISOString() })`, then closes it. On success, it holds the lock.
  2. On `EEXIST`, it reads the file (a read error counts as the text `''`) and calls `mergeLockHeld(text, Date.now(), alive)`, where `alive(pid)` is `if (pid === process.pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }`. The first test is the own-pid rule: a run still trying to take the lock cannot be holding it, so a lock that names this run's own pid (a reused pid) is stale.
     - Held: it writes nothing (neither `job.json` nor the lock), makes no `gh` call, exits 0, and prints through `say` the headline `Another merge run is already waiting for this job's checks; nothing was done.`, then `[<id>] stage=<stage> round=<round>`, then, in place of the job's hint, the line:

       ``NEXT: another merge run is already waiting for this job's checks (started <at>). Advance other jobs; run node factory/bin/job.mjs merge <id> again once that run has ended.``

       `<at>` is the lock's `at` as last read, when it is a string, with `LINE_BREAKERS` replaced by a space and cut to 40 characters; otherwise it is `at an unknown time`. On the second `EEXIST` below, the file is read once more for this line (a read error gives `at an unknown time`). No output of the held exit contains the bare AC16 line `NEXT: node factory/bin/job.mjs merge <id>`.
     - Not held (stale): it removes the file (`unlinkSync`, ignoring `ENOENT`) and tries `openSync(path, 'wx')` once more. A second `EEXIST` means another run took it first, and gives the "held" exit above.
  3. Any other error from these calls throws, and the CLI's `fail()` reports it with exit code 1, with `job.json` unchanged.

  A run that holds the lock removes it in a `finally` that wraps the loop, the reload, the "changed" exit and `tryMerge`. It removes the file only when the file still parses with `pid === process.pid`, and it ignores every error. No code between taking the lock and the end of the `finally` calls `fail()` or `requireStage`. A thrown `Error` (a `loadJob` throw included) passes through the `finally`, which removes the lock, before the CLI's `catch` calls `fail()`. Only a direct `process.exit` or a killed process skips the `finally`, and leaves a lock whose process is dead, which the next run treats as stale.

  Job test rows (in Test C):
  - `merge.lock` holding `{ pid: process.pid, at: <now> }` (the test process, which is alive and is not the `merge` child): `merge` exits 0 with the "already waiting" headline, the last output line is the held `NEXT:` line above with `<at>` the written time and `<id>` the job id, the output does not contain `NEXT: node factory/bin/job.mjs merge`, `job.json` and `merge.lock` are byte-identical, and the new log has no `pr checks`.
  - `merge.lock` holding the pid of a finished child (`spawnSync(process.execPath, ['-e', '']).pid`) and `at: <now>`: `merge` runs (the new log has `pr checks`), and `merge.lock` is absent afterwards.
  - `merge.lock` holding the text `not json`: the same as the dead pid.

  The own-pid rule cannot be driven from a job test, because a test cannot choose the pid of the `merge` child. On Windows the dead-pid row can hand the `merge` child the pid it names; the own-pid rule is what keeps that row from failing at random. Reviewers check the rule in the diff.
- [ ] AC30: `mergeLockHeld(text, now, alive)` (exported from core.mjs) returns `true` exactly when all of these hold, and `false` otherwise. It never throws and does not destructure its arguments.
  - `typeof text === 'string'`, and `JSON.parse(text)` succeeds (inside a `try`) and gives a plain object `lock`;
  - `Number.isInteger(lock.pid) && lock.pid > 0`;
  - `lock.at` is a readable time, `now` is finite, and `0 <= now - Date.parse(lock.at) < MERGE_LOCK_MAX_MS`;
  - `typeof alive === 'function'` and `alive(lock.pid) === true`. A throw from `alive` gives `false`.

  With `L(pid, at)` meaning `JSON.stringify({ pid, at })` and `yes` meaning `() => true`, these hold:

  | Call | Result |
  |---|---|
  | `mergeLockHeld(L(123, iso(NOW)), NOW, yes)` | `true` |
  | `mergeLockHeld(L(123, iso(NOW)), NOW, () => false)` | `false` |
  | `mergeLockHeld(L(123, iso(NOW)), NOW, () => { throw new Error('x'); })` | `false` |
  | `mergeLockHeld(L(123, iso(NOW)), NOW, undefined)` | `false` |
  | `mergeLockHeld(L(123, iso(NOW - 3599999)), NOW, yes)` | `true` |
  | `mergeLockHeld(L(123, iso(NOW - 3600000)), NOW, yes)` | `false` |
  | `mergeLockHeld(L(123, iso(NOW + 1)), NOW, yes)` | `false` |
  | `mergeLockHeld(L(0, iso(NOW)), NOW, yes)`, and the same with pid `-1`, `1.5` and `'123'` | `false` |
  | `mergeLockHeld(L(123, 'soon'), NOW, yes)`, and the same with `at` the number `NOW` | `false` |
  | `mergeLockHeld(L(123, iso(NOW)), 'x', yes)` | `false` |
  | `mergeLockHeld(t, NOW, yes)` for `t` each of `'not json'`, `''`, `'null'`, `'[]'`, `'7'`, `null`, `undefined` | `false` |
  | `mergeLockHeld(L(2 ** 53, iso(NOW)), NOW, alive)`, with `alive` the same function as AC29's, written out in the test (`process.kill` throws `ERR_INVALID_ARG_TYPE` for a pid that is not a 32-bit integer) | `false` |
  | `mergeLockHeld(t, NOW, yes)` where `t` is `L(123, iso(NOW))` with a byte-order mark in front, built at runtime as `String.fromCharCode(0xfeff) + L(123, iso(NOW))` (`JSON.parse` refuses it) | `false` |

## Out of scope

- Item 3 of the issue: opening the pull request as a draft when the gate passes.
- Any change to `decideApproval`, the base check, the head pin, or how `recordMerged` and `doMerge` merge.
- A lock on any command other than `merge`.
- Reading ticket comments for a job in `approve`.
- `factory/factory.config.json`: the default from `DEFAULT_CONFIG` applies.
- The dashboard. `approve` is already a column.
- Agent files under `.claude/agents/`.
- Making the slice length or the lock age a config key.

## Plan

1. **Bench first (red).** Add the `host` probe to `bench/adapter.mjs` (import `decideHostMerge`), add `bench/cases/host-pending.mjs`, add `host-pending` to `CLASSES` in `bench/bench.mjs`, and add the class to `bench/floor.json`. Run `npm run bench` on today's `decideHostMerge`. It overwrites `bench/SCORECARD.md` and `bench/scorecard.json`, then exits 1, because 3 false positives are above `falsePositivesMax: 0` in `bench/floor.json`. Record the exit code and message in `build-1.md`, and the before numbers (82 of 84, 3 of 55) in `pr.md`.
2. **Core tests (red).** Add these tests to `test/core.test.mjs`:
   - `decideHostMerge: waiting for running checks, the Boundary probes rows (#211)`: every `decideHostMerge` row of the table below, asserting `` `${d.next} ${d.rule ?? ''}`.trim() `` and the blockers where a row gives them.
   - `waitingOnChecks: the Boundary probes rows (#211)`: every S7 row, asserting the boolean (`pass` is `true`).
   - AC2 to AC10 assertions in the same tests or sibling tests.
   - `hostWaitSlice` and `hostWaitDeadline`, including the `cfg` defaults (AC8).
   - `mergeLockHeld: held only for a live, recent, readable lock (#211)`: every row of AC30's table.
   - The three new required anchors (AC25).

   Every row marked `changes` fails on today's code (the S7 rows fail because `waitingOnChecks` does not exist). So do the `hostWaitSlice`, `mergeLockHeld` and `HOST_NEXT_STEP` assertions and the anchor list.
3. **Core.** In `factory/lib/core.mjs`:
   - Add `hostWaitMinutes: 30` after `maxBaseRounds`, add `'hostWaitMinutes'` and `'waitingOnChecks'` after `'decideHostMerge'` in `probes.anchors`, and add `'commands.merge'` after `'commands.verdict'` in `traceAnchors`.
   - Add the two `HOST_NEXT_STEP` keys, and the constants `HOST_WATCH_SLICE_MS`, `HOST_POLL_MS`, `MERGE_LOCK_MAX_MS` and `RUNNING_STATUSES`.
   - Rewrite only the `BLOCKED` branch of `decideHostMerge`, using AC1's classifier as a private function that walks every entry. `hostBlockers` stays as it is.
   - Add a private `readTime(v)` that returns `Date.parse(v)` when `typeof v === 'string'` and the result is finite, else `null`. Use it for `pushed.at`, `since` and the lock's `at`, and `Number.isFinite` for `now`.
   - Add `hostWaitSlice`, `hostWaitDeadline`, `waitingOnChecks` and `mergeLockHeld`. Each `cfg` parameter is written `cfg = DEFAULT_CONFIG`, never destructured.
   - Read `hostWaitMinutes` through one private helper `waitMs(cfg)` that returns milliseconds, or `null` when waiting is off (including any `cfg` that is not a plain object).

   Step 2's tests go green. Run `npm run bench`: it exits 0 with 0 of 55 false positives. Commit the regenerated `bench/SCORECARD.md` and `bench/scorecard.json`, and set the `README.md` headline to `Planted problems detected: 82 of 84; false positives: 0 of 55; replay findings: 3`. `test/bench.test.mjs`'s `staleProblems` checks that headline.
4. **env.mjs.** `gh(args, { input, timeout } = {})` spreads `timeout` into the `execFileSync` options only when `Number.isFinite(timeout) && timeout > 0`. `ghTry` passes `opts` through, as it does today. The proof is AC21's job test.
5. **job.mjs.** Import `HOST_POLL_MS`, `hostWaitSlice`, `hostWaitDeadline`, `waitingOnChecks` and `mergeLockHeld` from core, and add `openSync`, `closeSync` and `unlinkSync` to the `node:fs` import. Then:
   1. `transition`: when `was === 'approve' && stage !== 'approve'`, `delete job.checksWait` and set `job.waitingFor = null` if it is `'checks'`.
   2. `openPr`: set `job.pr.pushed` (AC12) right after the push succeeds. For an existing pull request, this comes before `gh pr edit`. For a new one, it comes right after `job.pr` is set from `gh pr create`.
   3. A helper `waitFacts(job)` returns `{ now: Date.now(), pushed: job.pr?.pushed ?? null, since: job.checksWait?.since ?? null }`. Pass it, with `cfg`, to every `decideHostMerge` call: the verdict path (with `since: null`), both reads in `tryMerge`, `doMerge`, and the `merge` loop.
   4. Verdict comment: a pending result gives `` The host's checks are still running; the merge will wait for them.``
   5. A new `enterChecksWait(job, by, h)` (AC14), using `waitingOnChecks(job)` to tell a first entry from a re-entry. In `tryMerge`, the second decision becomes `hostMoved(job, h) ?? (h.next === 'wait' ? waitHost(job, h) : h.next === 'pending' ? enterChecksWait(job, by, h) : null)`. In `doMerge`'s refused branch, a `pending` read calls `enterChecksWait` before the `host-refused` fallback.
   6. Two helpers for the run lock (AC29): `takeMergeLock(job)` returns `{ held: false }` when this run now holds the lock, and `{ held: true, at }` when a live run does (`at` as AC29 prints it); its `alive` answers `false` for `process.pid` (the own-pid rule). `dropMergeLock(job)` removes the lock only when it still names `process.pid`, ignoring every error.
   7. `commands.merge` (AC17, AC29, AC18, AC19, in that order), with `const sleep = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };`. The guard is one local function that returns a message or `null` (AC17), applied to the job loaded at the start (a message goes to `fail()`) and to the reloaded one (a message gives AC19's "changed" exit). Everything after `takeMergeLock` reports this run holds the lock is inside `try { ... } finally { dropMergeLock(job); }`, and nothing inside calls `fail()` or `requireStage`. The held exit prints AC29's own `NEXT:` line, not `nextHint`. The "changed" and "already waiting" exits print through `say`, not `report`, so nothing is saved. No shell is used.
   8. The refusal in `commands.approve` (AC22: straight after `requireStage`, guarded by `waitingOnChecks`), the `nextHint` case `approve` (AC16: `waitingOnChecks`, the `<names>` fallback, every field read through `?.`), and the `help` line (AC24).
6. **Job tests.** In `test/job.test.mjs`, extend `hostStub`:
   - `pr view` answers `{ state: 'OPEN', headRefOid: tip, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', ...st.views[0] }` and writes `st.views.slice(1)` back while `st.views` is non-empty; otherwise it answers `{ state: 'OPEN', headRefOid: tip, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', ...st.view }` as today. Each `views` entry is laid over the same default as `st.view`, so `views: [{}]` is a real clean read (state `OPEN`, head the branch tip, `CLEAN`), not an unreadable one.
   - `pr checks`, in this order: when `st.checks?.write` is set, writes `st.checks.write.text` to the path `st.checks.write.file`; sets `st.view = st.checks.view` and drops `checks` when `st.checks?.view !== undefined`; blocks for `st.checks.hangMs` with `Atomics.wait` when that is set.

   The stub keeps the last `st.view` until a test or `pr merge` changes it, so each step below states the stub state it sets before its command. Every `merge` run must end its loop at once: either a read stops being `pending`, or the slice is about 0 or 5 s. Otherwise a test waits 8 minutes. `RUN` below means `running('ci/test')`.
   - **Test A** `host: running checks wait in approve and merge once they pass (#211)`. Repo setup: `makeRepo({ approval: { autoMerge: true, auditRate: 0 } })` and `makeHost`, with `view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [] }` from the start.
     1. In `review`, before the last verdict: `merge` refuses with the `requireStage` message (AC17 refusal 1), `job.json` byte-identical.
     2. The last verdict passes: AC12 (`pr.pushed`) and AC13 (pending `hostCheck`, the comment). The stage is `approve` with no `checksWait`.
     3. Before `approve`: `merge` refuses with AC17's second message, byte-identical.
     4. Write `decision.md` recommending merge, then `approve --decision merge`: the wait starts by `factory` (AC14), `prevStage` `review`, and `next` gives the AC16 line (AC16). Then `approve --decision merge` again, and `approve` with no `--decision`: both give AC22's waiting message, byte-identical.
     5. With `r.env.FACTORY_NO_GH = '1'` for this one call: `merge` refuses with AC17's third message, byte-identical.
     6. `feedback` and `gate` (AC23): `feedback` leaves `stage`, `waitingFor` and `checksWait` unchanged; `gate` refuses.
     7. Set `checks: { view: {} }`, then `merge`: the log has the `pr checks` line, then `pr merge 7 --squash --match-head-commit <pinned>`, the stage is `merged`, `mergedBy` is `factory`, and `merge.lock` is absent (AC20, AC29).
   - **Test B** `host: a human-approved wait keeps its start, goes to a human on a red or slow check, and retries (#211)`. Default config.
     1. Set `view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [RUN] }`. Pass the last verdict; `approve --decision escalate` goes to `needs-human`/`approval`; `approve-human` enters the wait by `human` (AC14: `prevStage` `needs-human`).
     2. Set `views: [{}]` (one clean read, then back to the running view), then `merge`: the loop's read is clean, so it stops; `tryMerge` reads the running view and re-enters. The job stays waiting, `since` is unchanged, and there is still one entry comment (AC20).
     3. Set `view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci/lint', status: 'COMPLETED', conclusion: 'FAILURE' }, RUN] }`, then `merge`: `needs-human`/`host`, `host-blocked` (AC20, AC15).
     4. Set `view: { mergeStateStatus: 'BLOCKED', statusCheckRollup: [RUN] }`, then `approve-human`: a new wait by `human`.
     5. Write `job.json` with `checksWait.since = iso(Date.now() - 31 * 60000)`, then `merge`: no `pr checks` in the new log, and `host-slow-checks` (AC18, AC20).
     6. Keep the view from step 4. `approve-human` enters a new wait. Write `since = iso(Date.now() - 30 * 60000 + 5000)` and set `checks: { hangMs: 60000 }`, then `merge`: the new log has the `pr checks` line, it returns in under 20 s, and the rule is `host-slow-checks` (AC21).
     7. Set `view: {}` and delete `checks`, then `approve-human`: `merged`, `mergedBy` `human`.
   - **Test C** `host: a merge run whose job changed, or that finds another run, merges nothing (#211)`. One repository holds one live hosted job for issue 7 (`create 7` returns the existing job while it is not terminal), and the stub host's `pr view` reads one factory branch on its origin (`for-each-ref ... refs/heads/factory/`), so a job made `rejected` by writing `job.json` leaves its branch behind and every later host read would be `host-unreadable`. So each job that this test drives to the wait gets its own repository and host: `makeRepo({ approval: { autoMerge: true, auditRate: 0 } })` plus `makeHost(r)`, driven as in Test A steps 1 to 4 (one local helper, `toWait(r, h)`), each cleaned up with `r.cleanup()` in its own `finally`. Four repositories:
     1. Repository 1, AC19's two variants on one job: for each, set `checks: { write: { file: <job.json path>, text }, view: {} }` and run `merge`: exit 0, the headline, `job.json` equal to `text`, no `pr merge` in the new log, and no `merge.lock`. Run the `since`-changed variant first (it leaves the job waiting, with another `since`), then `rejected`.
     2. Repository 2, AC29's live-pid row and then its dead-pid row on one job. The live-pid row changes nothing, so the job is still waiting for the second row. Write `merge.lock` before each `merge`. Before the dead-pid row, set `checks: { view: {} }`, so that run merges at once.
     3. Repository 3, AC29's `not json` row: write `merge.lock`, set `checks: { view: {} }`, run `merge`; it merges and `merge.lock` is absent.
     4. Repository 4: `block` on the waiting job leaves `needs-human`, `waitingFor: null`, and no `checksWait` (AC15, AC23).
   - **Test D** `host: a partly present waiting state is an ordinary approve job (#211)`: one job in `approve` (reached as in Test A steps 1 and 2; write `job.json` directly). For each of the four partial `checksWait` values in AC22, assert `next`, `queue` (no throw, approver hint) and `merge` (second refusal, byte-identical). Then, with a valid `checksWait` and `hostCheck.blockers: null`, assert the `next` line. Last, with `checksWait: null` and a `decision.md` recommending `escalate`, `approve` goes to `needs-human`/`approval` with no `checksWait`.
   - The existing #37 host tests stay unedited and pass (AC7, AC15).
7. **Docs.** Make the edits in AC27 to `.claude/skills/factory/SKILL.md`, `factory/DESIGN.md`, `docs/configuration.md` and `docs/how-it-works.md`. Then run `npm test` (AC28). `node factory/bin/sync-agents.mjs` is not needed, because no agent changes.

Line budget, counted by `scanDiff` (added plus removed):

| File | Lines |
|---|---|
| `factory/lib/core.mjs` | 122 |
| `factory/bin/job.mjs` | 146 |
| `factory/lib/env.mjs` | 4 |
| `bench/adapter.mjs` | 8 |
| `bench/cases/host-pending.mjs` | 30 |
| `bench/bench.mjs` and `bench/floor.json` | 4 |
| `test/core.test.mjs` | 186 |
| `test/job.test.mjs` | 252 |
| Docs and README | 29 |
| **Total** | **about 777**, under the 790 limit in AC28 and the 800 ceiling |

## Test plan

- **Unit, `test/core.test.mjs`:** AC1 to AC11, AC25 and AC30, the lowest level that proves them, and every Boundary probes row.
- **Bench, `npm run bench` and `test/bench.test.mjs`:** AC26, with a red run before step 3 and a green run after it.
- **Integration, `test/job.test.mjs`, against real throwaway git repositories, a bare origin, and the Node stub that plays `gh`:** AC12 to AC24 and AC29. No real GitHub and no CI run. The builder never pushes.
- **Manual (read the diff):** AC27's wording. `npm test` runs `test/docs-check.mjs` over README and docs links.
- **Known limits:** the stub's `pr checks` returns at once or hangs, so the real `gh --watch` output is never parsed, by design (AC18). Two runs racing on one stale lock at the same instant are not tested (see Assumptions).

## Boundary probes

Two rules skip a human or a stage here.

The first rule is `decideHostMerge`, declared by the first six shapes and both relations below: "does a `BLOCKED` host view skip the human stop?". `pass` means no human stop (`pending`, or `merge` where noted). `hold` means a human stop (`next: 'wait'`). Each row's test calls `decideHostMerge(view, P, 'merge', wait, cfg)` and asserts `` `${d.next} ${d.rule ?? ''}`.trim() ``, plus `d.blockers` where the row names it.

Unless a row says otherwise:
- `view` is `{ ...BLOCKED_VIEW, statusCheckRollup: [running('ci/test')] }`.
- `wait` is `{ now: NOW, pushed: null, since: null }`. In the declarations, `pushed_at_ms` and `since_ms` are `Date.parse` of the ISO strings `pushed.at` and `since`. A row that gives a time passes its ISO string, as job.mjs does.
- `cfg` is `DEFAULT_CONFIG` (`hostWaitMinutes` 30).
- A rollup written as `[]` replaces the default.
- "fresh" means `pushed: { head: P, at: iso(NOW - 60000) }`.

The second rule is `waitingOnChecks`, declared by the seventh shape: "may `merge` run this job's merge without the approver deciding again?". `pass` means `true`, `hold` means `false`. Unless a row says otherwise, the job is `{ id: 'j', stage: 'approve', waitingFor: 'checks', checksWait: { by: 'factory', since: iso(NOW) } }`.

`changes` marks a row whose assertion fails on today's code, which always answers `wait host-blocked` for `BLOCKED` and has no `waitingOnChecks`. Those rows are the red set of Plan step 2.

- S1: `view mergeStateStatus=BLOCKED reviewDecision=<review_decision> statusCheckRollup=<rollup>`
- S2: `checkrun status=<run_status> conclusion=<conclusion>`
- S3: `statuscontext state=<ctx_state>`
- S4: `pushed head=<pushed_head> at=<pushed_at_ms:n>`
- S5: `wait now=<now_ms:n> since=<since_ms:n>`
- S6: `cfg hostWaitMinutes=<wait_min:n>`
- S7: `job stage=<job_stage> waitingFor=<waiting_for> checksWait.by=<wait_by>`
- R1: `now_ms - pushed_at_ms < wait_min * 60000`
- R2: `now_ms - since_ms < wait_min * 60000`

| Probe | Input | Expected |
|---|---|---|
| S1 missing | view without mergeStateStatus | pass (merge, no rule; unchanged) |
| S1 twice | the same view read at verdict time, when approve | pass (pending host-pending, blockers ci/test; changes) |
| S1 stray | view with an extra key autoMergeRequest set to an object | pass (pending host-pending; changes) |
| rollup default with BLOCKED padded | default rollup, mergeStateStatus BLOCKED followed by a space | pass (pending host-pending; hostEnum trims; changes) |
| review_decision any | reviewDecision APPROVED | pass (pending host-pending; changes) |
| review_decision required | reviewDecision REVIEW_REQUIRED | hold (wait host-blocked, blockers a required review then ci/test) |
| review_decision changes | reviewDecision CHANGES_REQUESTED | hold (wait host-blocked) |
| review_decision lower | reviewDecision review_required in lower case | hold (wait host-blocked) |
| review_decision object | reviewDecision is the object {} | pass (pending host-pending; not a blocker; changes) |
| review_decision required fresh | reviewDecision REVIEW_REQUIRED, rollup empty, wait fresh | hold (wait host-blocked, blockers a required review) |
| rollup object | statusCheckRollup is the object {} with wait fresh | hold (wait host-blocked, blockers a ruleset or another branch rule) |
| rollup null | statusCheckRollup is null with wait fresh | pass (pending host-pending, blockers checks the host has not reported yet; changes) |
| rollup string | statusCheckRollup is the string IN_PROGRESS with wait fresh | hold (wait host-blocked) |
| rollup red past the tenth | eleven IN_PROGRESS checks ci/r1 to ci/r11 then one COMPLETED FAILURE ci/bad | hold (wait host-blocked, blockers ci/r1 to ci/r10) |
| S2 missing | no statusCheckRollup key, wait fresh | pass (pending host-pending, blockers checks the host has not reported yet; changes) |
| S2 twice | rollup QUEUED ci/a and IN_PROGRESS ci/b | pass (pending host-pending, blockers ci/a then ci/b; changes) |
| S2 stray | rollup running ci/test plus the bare string ci/x | hold (wait host-blocked, blockers ci/test then an unnamed check) |
| run_status any | status WAITING | pass (pending host-pending; changes) |
| run_status lower | status in_progress in lower case | pass (pending host-pending; changes) |
| run_status padded | status in_progress with a space before and after | pass (pending host-pending; changes) |
| run_status running with state | status IN_PROGRESS and a stray state FAILURE on the same entry | pass (pending host-pending; status read first; changes) |
| run_status unlisted | status SOMETHING_NEW | hold (wait host-blocked) |
| run_status spaced | status IN PROGRESS with a space instead of the underscore | hold (wait host-blocked; unlisted) |
| run_status completed pending state | status COMPLETED, no conclusion, state PENDING | hold (wait host-blocked; status read first) |
| run_status running green state | status IN_PROGRESS and state SUCCESS, pushed null | hold (wait host-blocked; today's green test ignores it, so nothing runs and the head is not fresh) |
| run_status running green conclusion | status IN_PROGRESS and conclusion SUCCESS | pass (pending host-pending; green needs COMPLETED; changes) |
| run_status absent | entry with name and conclusion FAILURE only | hold (wait host-blocked) |
| conclusion any | COMPLETED with FAILURE | hold (wait host-blocked) |
| conclusion mixed | COMPLETED FAILURE ci/lint and IN_PROGRESS ci/test | hold (wait host-blocked, blockers ci/lint then ci/test) |
| conclusion cancelled | COMPLETED with CANCELLED | hold (wait host-blocked) |
| conclusion absent | COMPLETED with no conclusion | hold (wait host-blocked) |
| conclusion green beside running | COMPLETED SUCCESS ci/ok and IN_PROGRESS ci/test | pass (pending host-pending, blockers ci/test; changes) |
| conclusion all green fresh | only COMPLETED SUCCESS ci/ok, wait fresh | pass (pending host-pending, blockers checks the host has not reported yet; changes) |
| conclusion all green stale | only COMPLETED SUCCESS ci/ok, pushed null | hold (wait host-blocked, blockers a ruleset or another branch rule) |
| S3 missing | default view, no status context | pass (pending host-pending; changes) |
| S3 twice | contexts ci/p PENDING and ci/e EXPECTED | pass (pending host-pending, blockers ci/p then ci/e; changes) |
| S3 stray | context ci/c with state PENDING and a stray status COMPLETED | hold (wait host-blocked; status read first) |
| ctx_state any | one context ci/required with state EXPECTED | pass (pending host-pending; changes) |
| ctx_state error | one context with state ERROR | hold (wait host-blocked) |
| ctx_state unlisted | one context with state WHATEVER | hold (wait host-blocked) |
| S4 missing | rollup empty, pushed null | hold (wait host-blocked, a ruleset or another branch rule) |
| S4 twice | rollup empty, the later of two pushes kept, at one minute ago | pass (pending host-pending; changes) |
| S4 stray | rollup empty, pushed is the bare string P | hold (wait host-blocked) |
| pushed_head any | rollup empty, pushed head Q at one minute ago | hold (wait host-blocked) |
| pushed_head upper | rollup empty, pushed head P in upper case at one minute ago | pass (pending host-pending; changes) |
| pushed_head newline | rollup empty, pushed head P followed by a newline, at one minute ago | pass (pending host-pending; changes) |
| pushed_at_ms any | rollup empty, pushed at the text yesterday | hold (wait host-blocked) |
| pushed_at_ms array | rollup empty, pushed head P with at an array holding the ISO time of one minute ago | hold (wait host-blocked) |
| pushed_at_ms number | rollup empty, pushed head P with at the number NOW minus 60000 | hold (wait host-blocked) |
| pushed_at_ms future | rollup empty, pushed at one minute after now | hold (wait host-blocked) |
| pushed_at_ms=0 | rollup empty, pushed head P at iso of 0 (the epoch) | hold (wait host-blocked; too old) |
| pushed_at_ms=max | rollup empty, pushed head P at iso of 8640000000000000 | hold (wait host-blocked; in the future) |
| S5 missing | no fourth argument | pass (pending host-pending; changes) |
| S5 twice | since equal to now | pass (pending host-pending; changes) |
| S5 stray | wait is null | pass (pending host-pending; changes) |
| now_ms=0 | now 0, since null | pass (pending host-pending; changes) |
| now_ms=max | now 8640000000000000, since iso of NOW | hold (wait host-slow-checks; changes) |
| now_ms text | now the string x, since iso of NOW | hold (wait host-slow-checks, cannot be read; changes) |
| now_ms numeric text | now the string 1796731200000, since iso of NOW | hold (wait host-slow-checks, cannot be read; changes) |
| since_ms any | since ten minutes before now | pass (pending host-pending; changes) |
| since_ms unparsable | since the text soon | hold (wait host-slow-checks, cannot be read; changes) |
| since_ms future | since one minute after now | hold (wait host-slow-checks, cannot be read; changes) |
| since_ms number | since the number NOW, not a string | hold (wait host-slow-checks, cannot be read; changes) |
| since_ms=0 | since iso of 0 (the epoch) | hold (wait host-slow-checks, after many minutes; changes) |
| since_ms=max | since iso of 8640000000000000 | hold (wait host-slow-checks, cannot be read, in the future; changes) |
| S6 missing | cfg without hostWaitMinutes | hold (wait host-blocked, blockers ci/test) |
| S6 twice | mergeConfig over the default with hostWaitMinutes 5, since six minutes ago | hold (wait host-slow-checks, after 6 minutes; changes) |
| S6 stray | hostWaitMinutes the string 30 | hold (wait host-blocked) |
| wait_min boxed | hostWaitMinutes new Number(30) | hold (wait host-blocked; not finite under Number.isFinite) |
| wait_min array cfg | cfg is an empty array | hold (wait host-blocked; not a plain object) |
| wait_min=0 | hostWaitMinutes 0 | hold (wait host-blocked) |
| wait_min=max | hostWaitMinutes Number.MAX_VALUE, since ten days ago | pass (pending host-pending; changes) |
| wait_min=max+1 | hostWaitMinutes Infinity | hold (wait host-blocked) |
| wait_min fraction | hostWaitMinutes 0.5, since twenty seconds ago | pass (pending host-pending; changes) |
| wait_min tiny | hostWaitMinutes 0.000001, since null | pass (pending host-pending; changes) |
| wait_min negative | hostWaitMinutes -1 | hold (wait host-blocked) |
| wait_min null | cfg is null | hold (wait host-blocked) |
| R1 edge | rollup empty, pushed head P at NOW minus 1799999 ms | pass (pending host-pending; changes) |
| R1 past | rollup empty, pushed head P at NOW minus 1800000 ms | hold (wait host-blocked) |
| R2 edge | since NOW minus 1799999 ms | pass (pending host-pending; changes) |
| R2 past | since NOW minus 1800000 ms | hold (wait host-slow-checks, after 30 minutes; changes) |
| S7 missing | waitingOnChecks called with null | hold (false; changes) |
| S7 twice | the default job, then the same job reloaded from its own JSON text | pass (true both times; changes) |
| S7 stray | the default job with an extra key checksWait.note set to x | pass (true; changes) |
| job_stage any | stage needs-human | hold (false; changes) |
| job_stage merged | stage merged with the rest unchanged | hold (false; changes) |
| waiting_for any | waitingFor host | hold (false; changes) |
| waiting_for null | waitingFor null | hold (false; changes) |
| wait_by any | checksWait.by human | pass (true; changes) |
| wait_by robot | checksWait.by robot | hold (false; changes) |
| wait_by upper | checksWait.by FACTORY in upper case | hold (false; changes) |
| wait_by no checksWait | checksWait key absent | hold (false; changes) |
| wait_by checksWait null | checksWait null | hold (false; changes) |
| wait_by checksWait array | checksWait is an empty array | hold (false; changes) |
| wait_by unreadable since | checksWait.since the text soon | pass (true; the wait ends through decideHostMerge instead; changes) |

## I/O trace

The flow as it is today, in call order. Steps marked NEW or CHANGED are this job's. Every other step is unchanged.

1. CHANGED: `commands.verdict`, when the last reviewer passes, calls `openPr`.
   - `openPr` pushes the branch (`git push -u origin <branch>`, the job's first push), then edits or creates the pull request through `prBody`. It does nothing without an issue, GitHub or an origin.
   - NEW: right after a successful push, it writes `job.pr.pushed = { head, at }` from `rev-parse <branch>`, or `null` when that fails. For an existing pull request this comes before `gh pr edit`; for a new one, right after `gh pr create` sets `job.pr`.
   - A refused push throws `git push failed`. `commands.verdict`'s own `try`/`catch` catches it and calls `moveHead` or `blockJob(..., 'approval')`, leaving stage `needs-human`, `prevStage` `review` and `waitingFor` `approval`. A throw from `gh pr edit` or `gh pr create` reaches the same `catch`; `pr.pushed` is then already set on an existing pull request, and is saved with the block.
2. CHANGED: `commands.verdict` reads the host (`hostFacts`, `gh pr view`, which never throws) and calls `decideHostMerge(view, head, 'approve', { now, pushed, since: null }, cfg)`.
   - A `head-moved` result calls `pinRemote` (a fetch of the job's remote branch) and may call `moveHead`.
   - It writes `hostCheck` (now possibly `next: 'pending'`), calls `transition(job, 'approve')`, and posts one comment through `comment(`, which blanks local roots and never throws. A pending result adds the waiting sentence instead of `will refuse`.
   - It leaves stage `approve`, `prevStage` `review` and `waitingFor` `null`. `report` saves.
3. CHANGED: `commands.approve` calls `requireStage(job, 'approve')`, then refuses, writing nothing, when `waitingOnChecks(job)` is true. This comes before the `--decision` check and the `decision.md` check. Otherwise, as today, including a job with `waitingFor` `checks` but a partial `checksWait`: it reads `decision.md` and calls `decideApproval`, which adds no reason for a `pending` `hostCheck`. On merge, it calls `tryMerge(job, 'factory')`. Otherwise it calls `blockJob(..., 'approval')`: stage `needs-human`, `waitingFor` `approval`, `prevStage` `approve`, the wait cleared by `transition`, and one comment through `comment(`.
4. `commands['approve-human']`, in `needs-human` with `waitingFor` `approval` or `host` and `prevStage` `approve`, calls `tryMerge(job, 'human')`. Unchanged.
5. NEW: `commands.merge` loads the job and refuses, writing nothing and not touching `merge.lock`, unless the job is in `approve`, `waitingOnChecks(job)` is true, GitHub is on and the job has a `pr` (checked in that order).
   - The guard is a function that returns a message or `null`; at this point a message goes to `fail()` (exit 1).
   - It then takes the run lock: `openSync(<job dir>/merge.lock, 'wx')`. When the file exists and `mergeLockHeld` says a live run holds it (a lock naming this run's own pid is never live), it prints the "already waiting" headline and the held `NEXT:` line ("another merge run is already waiting ... once that run has ended") through `say`, writes nothing, calls no `gh`, and exits 0; stage, `waitingFor` and `prevStage` stay as they were. A stale lock is removed and taken. An unexpected file-system error throws to the CLI's `fail()` (exit 1) before anything is written.
   - Holding the lock, it computes the slice with `hostWaitSlice`, then loops: `gh pr checks --watch` through `ghTry` with a timeout (never throws; a kill returns `ok: false`), `hostFacts`, `decideHostMerge`, and a synchronous sleep. It stops early on any result that is not `pending`. It reads the host only after each watch returns.
   - During the loop it runs no push, fetch or cleanup and writes no job state, so a killed run leaves stage `approve`, `waitingFor` `checks` and `checksWait` as they were, plus a `merge.lock` whose process is dead, which the next run replaces.
   - After the loop it loads `job.json` again. If the reloaded job fails the guard (the guard's message is not passed to `fail()` here), or its `checksWait.since` or `checksWait.by` differ from the first load, it prints the "changed" headline through `say`, saves nothing, and exits 0. The stage, `waitingFor` and `prevStage` stay whatever the other command left.
   - Otherwise it calls `tryMerge(fresh, fresh.checksWait.by)` on the reloaded job (steps 6 to 12). A throw from the reload's `loadJob` is an ordinary `Error`: it passes through the `finally` below, which removes `merge.lock`, and then the CLI's `catch` reports it through `fail()` with exit code 1, with `job.json` unchanged. No code between taking the lock and the end of the `finally` calls `fail()` or `requireStage`, so only a killed process skips the `finally`.
   - A `finally` around everything after the lock was taken removes `merge.lock` when it still names this process. It runs after `tryMerge` returns, after any push, fetch, merge or worktree cleanup that `tryMerge` did.
6. CHANGED: `tryMerge`, when hosted, reads the host first and calls `decideHostMerge(..., 'merge', waitFacts(job), cfg)`.
   - `merged` calls `recordMerged`. A moved remote head calls `hostMoved`, then `pinRemote` and `moveHead`, which re-gates (stage `gate`) or calls `blockJob` (`needs-human`, `approval`, `prevStage` `approve`).
   - A `pending` or `wait` result at this first read is ignored, as `wait` is today.
   - Any throw in steps 6 to 11 reaches `tryMerge`'s outer `catch`, which calls `blockJob('Merge failed: ...', 'approval')` and sets `prevStage` `approve`. The `transition` in `blockJob` now also removes `checksWait`.
7. `tryMerge` calls `baseFacts`, which fetches `origin <base>` and reads `rev-parse` (a git error throws to the outer `catch`), then `decideBaseCheck`.
   - On `recheck`, `recheckBase` merges the base tip into the worktree (a local commit, no push) and runs `runGate`, which writes `base-<round>.md`. Nothing is saved to `job.json` before the gate ends, so a run killed here leaves the job as it was plus an unrecorded local merge commit in the worktree.
   - `build` moves the job to stage `build` through `transition`, which now clears the wait.
   - `gate` or `human` calls `moveHead`.
   - `base-new-skip` calls `holdNewSkip`, which calls `openPr` in its own `try`/`catch` (a push, which also updates `pr.pushed`), then `blockJob(..., 'approval')` with `prevStage` `approve`.
   - Unchanged apart from the clearing.
8. CHANGED (record only): after a clean, green recheck, `tryMerge` sets `lastGate` and calls `transition(job, job.stage, ...)`, which leaves `approve` and keeps the wait (`checksWait` and its `since`). It saves, then calls `openPr`. That is the second push, and it now updates `pr.pushed` so the new merge commit counts as freshly pushed. Then it reads the host again. A refused push throws to the outer `catch` (`Merge failed:`), as today.
9. CHANGED: `tryMerge` makes its second host decision with `waitFacts(job)`.
   - `hostMoved` acts as in step 6.
   - `wait` calls `waitHost`, which writes `hostCheck` and calls `blockJob(reason, 'host')`: stage `needs-human`, `waitingFor` `host`, `prevStage` `approve`, a comment through `comment(`, and the wait cleared by `transition`. This covers `host-blocked` and the new `host-slow-checks`.
   - NEW: `pending` calls `enterChecksWait` (step 10).
   - Otherwise it calls `doMerge`.
10. NEW: `enterChecksWait(job, by, h)` runs after any push of steps 7 and 8, and before any merge or cleanup.
    - A first entry is one where `waitingOnChecks(job)` is false. On a first entry it calls `transition(job, 'approve', ...)`. From `needs-human` this removes the needs-human label and leaves `prevStage` `needs-human`. From `approve`, `prevStage` stays `review`.
    - It sets `waitingFor` `checks`, creates `checksWait` on a first entry and keeps it on a re-entry, writes `hostCheck`, and clears `blockedReason`.
    - On a first entry only, it posts one comment through `comment(`.
    - `report` saves and prints `NEXT: ... merge <id>`. It throws nothing of its own.
11. CHANGED: `doMerge` runs `gh pr merge --match-head-commit <pinned>` through `ghTry`, then reads the host with `waitFacts(job)`.
    - Merge accepted and `merged`: it calls `recordMerged`.
    - Merge accepted and not merged: it calls `waitHost` (`host-queued`).
    - Merge refused: `hostMoved`, or `waitHost` for `wait`, or NEW `enterChecksWait` for `pending`, or else `waitHost` (`host-refused`).
    - The local path (no pull request) is unchanged. It throws `git merge failed` to the outer `catch`.
12. `recordMerged` removes the worktree (`cleanupWorktree`), deletes the remote branch, sets `mergedBy` to the `by` it was given (from the reloaded `checksWait.by` on the `merge` path), and calls `transition(job, 'merged')`, which removes `checksWait`. It posts `merged (...)` through `comment(`. The stage is `merged`. Unchanged apart from the clearing. On the `merge` path, step 5's `finally` then removes `merge.lock`.
13. CHANGED: `transition(job, stage, note)` behaves as today. In addition, when the stage changes from `approve` to any other stage, it deletes `checksWait` and sets a `waitingFor` of `checks` to `null`. `blockJob` sets its own `waitingFor` after that. `commands.reject` and `commands.block` reach it the same way, so either one ends a wait.
14. CHANGED (output only): `commands.queue` calls `readTracker` only for `needs-human` jobs, so a waiting job is never acted on from a ticket comment. It lists `approve` jobs under `running` through `countsAsRunning`, and each `next` comes from `nextHint`, which now gives `merge <id>` for a job where `waitingOnChecks` is true and never throws. It writes nothing for them.

## Assumptions

- Design open question 1: the wider rule is adopted. An empty, absent or all-green rollup on a fresh push is pending.
- Design open question 2: the slice stays a constant of 8 minutes, `HOST_WATCH_SLICE_MS`.
- Design open question 3: the draft pull request stays out of scope.
- The running set of CheckRun statuses is the closed list `QUEUED`, `IN_PROGRESS`, `WAITING`, `PENDING`, `REQUESTED`. An unlisted status is red, so it fails toward a human. The design's table names these five values, and a closed list matches its rule that an unknown entry fails closed.
- `merge` refuses when GitHub is off or the job has no pull request, rather than falling through to a local `git merge` (I/O trace step 5). A waiting job only exists for a hosted pull request, and a local merge of it would bypass the host.
- An unreadable or future `since`, or an unreadable `now` while waiting, ends the wait as `host-slow-checks`, with a reason saying it cannot be read. The design leaves this case unstated, and this choice fails toward a human.
- The host-read loop reads the host only after each watch returns, never before the first one (I/O trace step 5). This keeps reads to at most one per `HOST_POLL_MS`, and lets the stub host end a test's loop at once.
- `job.json` is written by tests to backdate `checksWait.since` and to set partial states (Tests B to D), as an existing test already does for another field (`test/job.test.mjs` line 1810). Tests also write `merge.lock` (Test C). Agents never write either.
- L85: no new `blockJob` reason follows a push on this job's paths. `enterChecksWait` does not block, and `host-slow-checks` goes through `waitHost`, as `host-blocked` does today (I/O trace step 9). The existing step 8 push failure still becomes `Merge failed:`.
- L84 does not apply, because the order of the checks is untouched.
- The issue's figures (27 stops, 452 minutes) are taken from intake and were not recounted.
- Grill round 1, gap 1 (adopted, extended in round 3): `merge` reloads the job after its loop and merges nothing when the job changed (AC19, I/O trace step 5).
- Grill round 1, gap 2 (adopted): `waitingOnChecks` is the one test for "waiting on checks" (AC10, AC16, AC17, AC22). Refusals are checked in the listed order and the first wins. A partial state reads as an ordinary `approve` job, so the approver decides again and nothing is skipped.
- Grill round 1, gap 3 (adopted): a `statusCheckRollup` of `undefined` or `null` is absent; any other non-array value is red (AC1).
- Grill round 1, gap 4 (adopted): `pushed.at` and `since` must be strings, and every "finite" test uses `Number.isFinite` (AC3 to AC5, AC8).
- Grill round 1, gap 5 (adopted): the classifier walks every entry. Accepted limit: `hostBlockers` still names only the first 10 entries that are not green, so a red entry past the tenth makes the job `host-blocked` while the reason may list only running checks. The person reading it opens the pull request's checks either way.
- Grill round 1, gap 6 (adopted): AC21's `since` is 5 s inside the deadline, and the test asserts the `pr checks` call was made. If starting Node took more than 5 s on a slow runner, that assertion fails rather than passing vacuously.
- Grill round 1, gap 7 (adopted): commands during the wait keep today's behaviour (AC23), and SKILL and DESIGN say how to stop a waiting merge.
- Grill round 1, gap 8 (adopted): the Decisions rows and Assumptions about when a merge step runs cite I/O trace steps 5, 7, 8, 9 and 10.
- Grill round 1, accepted limit: a very large `hostWaitMinutes` means a wait never ends on its own, so `/factory run` keeps re-running `merge`. That is the project owner's setting; the `docs/configuration.md` row says so (AC27).
- Grill round 2, gap 1 (adopted, with one addition): `merge` holds an exclusive run lock, `merge.lock`, taken with `openSync(path, 'wx')` after the AC17 guard, and liveness is `process.kill(pid, 0)`, which works on Windows, macOS and Linux (AC29, I/O trace step 5). Addition: `EPERM` from `process.kill` counts as alive (the process exists but belongs to someone else), and a lock older than `MERGE_LOCK_MAX_MS` (60 minutes) is stale even when its pid is alive, because a killed run's pid may be reused by an unrelated process, which would otherwise stall the job for good. One run is 8 minutes plus at most one gate, so a live run older than 60 minutes is not expected; if one exists, a second run may start beside it, which is no worse than having no lock. The decision is a pure core function, `mergeLockHeld` (AC30), because a decision belongs in `core.mjs` with a test.
- Grill round 2, gap 1, accepted limit: two runs that find the same stale lock at the same instant can both remove it, and in a narrow window both take a fresh one. That needs a killed run and two new runs started within milliseconds of each other, and the AC19 reload still applies to both.
- Grill round 2, gap 2 (adopted): `factory/DESIGN.md`'s Approve row and "What stops two runs doing the same work" bullet get the exact text in AC27, with the lock wording.
- Grill round 2, gap 3 (adopted): the 8-minute slice stays. A run killed inside `tryMerge`, including inside `recheckBase`'s local `git merge` and gate (I/O trace step 7), leaves what an interrupted `approve-human` leaves today (`design.md`, "Failure and existing data"): job state as it was before the run, possibly an unrecorded local merge commit in the worktree, and now also a `merge.lock` with a dead pid, which the next run replaces (I/O trace step 5). This change does not make it worse. The SKILL bullet says to run `merge` in the background where the harness can, and otherwise to give it the longest command timeout the harness allows (AC27), and the Decisions row "How the factory waits" says the slice alone fits under a 10-minute cap while a run that also re-gates may not.
- Grill round 2, gap 4 (adopted): `approve`'s waiting refusal comes straight after `requireStage`, before the `--decision` check (AC22, I/O trace step 3).
- Grill round 2, gap 5 (adopted): Plan step 6 states the stub state before each command, including when each of Test A's three `merge` refusals runs, and drops `checks` before the step that would otherwise hang.
- Grill round 2, gap 6 (adopted): `cfg = DEFAULT_CONFIG` is a default parameter in all three functions, and any `cfg` that is not a plain object turns waiting off (AC8). `job.pr.pushed` is recorded right after the push and before `gh pr edit` (AC12, I/O trace step 1).
- The AC28 diff limit rises from 760 to 780 lines to make room for the run lock and its tests; the budget is about 754, still under the 800 ceiling.
- Feedback 1: every change to a protected path is named in the "Protected paths" table under Decisions. This job's own `design.md`, which grill-2 gap 3 cites, is not changed.
- Grill round 3, gap 1 (adopted): the stub host supports one factory branch on its origin, and `create 7` returns an existing live job for issue 7, so Test C gives each job it drives to the wait its own repository and host (Plan step 6). Repository 2 runs the live-pid row before the dead-pid row on one job, because the live-pid row changes nothing.
- Grill round 3, gap 2 (adopted): the held exit prints its own `NEXT:` line in place of the job's hint, and the SKILL `merge` bullet says not to run `merge` again for that job until the other run has ended (AC27, AC29, Decisions).
- Grill round 3, gap 3 (adopted): `takeMergeLock`'s `alive` answers `false` for `process.pid`; `mergeLockHeld` is unchanged, since `alive` is injected (AC29). It is checked in the diff, not by a job test (AC29).
- Grill round 3, gap 4 (adopted): a `loadJob` throw after the lock passes through the `finally`, and the guard returns a message instead of calling `fail()` (AC17, AC19, AC29, I/O trace step 5).
- Grill round 3, gap 5 (adopted): a job waiting on checks counts as running (`countsAsRunning`) and holds one of `concurrency`'s slots until it merges or goes to a human, at most `hostWaitMinutes` after the wait began (I/O trace step 14). Today a host stop frees the slot at once, because `needs-human` does not count as running. Freeing it would need a new rule in `countsAsRunning`, and the job is still being advanced by `merge` runs.
- Grill round 3, probes beyond the spec: eight rows are added to the Boundary probes table with tags renamed to declared shapes or placeholders (`rollup default with BLOCKED padded`, `review_decision object`, four `run_status` rows, `wait_min boxed`, `wait_min array cfg`), and two rows to AC30's table (a pid of 2 to the 53rd, and a byte-order mark). The held-loop probe is AC29's live-pid row. Accepted limit: while a job waits, its time is recorded under `approve` instead of `needs-human` in its history; nothing decides on `approve` durations (`STALL_STAGES` is `build`, `gate` and `review`).
- The AC28 diff limit rises from 780 to 790 lines for round 4's extra repositories, rows and lines; the budget is about 777, under the gate's 800 ceiling, though less than the 40-line margin L3 asks for. The builder keeps Test C's repositories behind one helper to hold the count.
- Feedback 2: grill-3 gap 2's changes to `factory/`, `factory/bin/job.mjs` and `job.mjs` are named in the Protected paths table under Decisions.
- Grill round 4, gap 1 (adopted, feedback 3): AC22's waiting refusal keeps its message and prints no `NEXT:` line (it goes through `fail()`). The sentence AC27 appends to SKILL's refusal bullet is now `` `approve` is also refused while the job waits for the host's checks; that is not a failed agent: run the `merge` command the refusal names.`` AC22's test already asserts the message that holds the command.
- Grill round 4, gap 2 (adopted, feedback 3): the stub's `pr view` answers each `st.views` entry laid over today's inline default (`state: 'OPEN'`, `headRefOid: tip`, `mergeable: 'MERGEABLE'`, `mergeStateStatus: 'CLEAN'`), so Test B step 2's `views: [{}]` is a clean read and the loop stops for the reason the step states (Plan step 6). The stub has no `CLEAN` constant; the default stays written inline.
- Grill round 4, gap 3 (adopted, feedback 3): the last two rows of AC30's table are indented two spaces like the rest, with no wording change.
- Grill round 4, accepted limits: a host that still reports `BLOCKED` for a moment after the checks finish green, on a push `hostWaitMinutes` or more old, ends the loop as `host-blocked`, but only `tryMerge`'s second read can stop the job; and the microsecond window between `openSync(path, 'wx')` and the lock write. Neither changes the spec. Its probes beyond the spec are not added: each restates behaviour the existing rules already fix, and the line budget has 23 lines left.
- Feedback 3 names no protected path beyond those in the Protected paths table: round 5 changes only the SKILL.md sentence (named there) and the test stub in `test/job.test.mjs`.
