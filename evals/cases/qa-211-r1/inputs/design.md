# Design: Wait for CI that is still running, instead of asking the human a second time

## Where this lives

No new module. The change extends the two places that already own the host read and the merge.

```
commands.verdict ──openPr──▶ (records job.pr.pushed) ──hostFacts──▶ decideHostMerge(..., 'approve')   [core]
commands.approve ─┐
approve-human  ───┼──▶ tryMerge(job, by) ──hostFacts──▶ decideHostMerge(..., 'merge', wait, cfg)       [core]
commands.merge ───┘        │  next: merge   → doMerge (pinned, --match-head-commit)
   (new)                   │  next: pending → enterChecksWait: stage approve, waitingFor 'checks'   (new)
                           │  next: wait    → waitHost: needs-human / 'host'                        (today)
                           └─ head-moved / base check / recheck: unchanged
```

- `factory/lib/core.mjs` decides. `decideHostMerge` decides whether the host will merge the pinned head. Today any `BLOCKED` becomes `wait`/`host-blocked`, and `hostBlockers` counts a running check the same as a failed one. `HOST_NEXT_STEP` gives the next step for each wait rule. `DEFAULT_CONFIG` holds the caps. `countsAsRunning` says that a job in `approve` holds a concurrency slot.
- `factory/bin/job.mjs` gathers the facts and writes the state. `openPr` pushes. `hostFacts` reads `gh pr view`. `tryMerge` runs the whole pre-merge path: host read, head pin, base check and recheck, a second host read, then `doMerge`. `waitHost` parks the job in `needs-human`/`host`. `nextHint` tells the orchestrator what to run, and `transition` is the only way a stage changes.
- `factory/lib/env.mjs`: `gh`/`ghTry` call `execFileSync` with no timeout today.
- `bench/adapter.mjs` has no seam over the host decision today.
- `.claude/skills/factory/SKILL.md` step 4 and the `host` bullet, `factory/DESIGN.md` ("The pinned merge and the host", and the probe count in "The scorecard"), and `docs/configuration.md` for the new key.

The rules the code relies on today:
- Merges happen only in `doMerge`, only for `job.lastGate.head`, and only through `tryMerge`. `tryMerge` runs only from `commands.approve` after `decideApproval` says merge, or from `approve-human` while the job is in `needs-human` with `prevStage === 'approve'` and `waitingFor` of `approval` or `host`.
- `waitingFor` is set only by `blockJob` (stage `needs-human`) and cleared whenever a job leaves it.
- `decideHostMerge` is pure. It has no clock and no I/O.
- An unreadable host view merges (`view === null` → `merge`). A readable view that blocks waits for a human.

## The design

### 1. The host decision (core.mjs)

```js
/**
 * view: gh pr view JSON or null. pinned: lastGate.head. when: 'approve' | 'merge'.
 * wait: facts job.mjs supplies so the decision stays pure:
 *   now:    number (ms since epoch)
 *   pushed: { head: string, at: string } | null   (job.pr.pushed, the last push openPr made)
 *   since:  string | null                         (job.checksWait?.since: when this wait began; null = not waiting yet)
 */
export function decideHostMerge(view, pinned, when, wait = {}, cfg = DEFAULT_CONFIG)
```

The first three parameters and every current outcome stay the same. Callers that pass no `wait` get today's behaviour, except that a running check now gives `pending`. One branch changes: the `BLOCKED` branch. It now sorts what blocks the merge into three groups:

| Blocker | Kind |
|---|---|
| `reviewDecision` is `REVIEW_REQUIRED` or `CHANGES_REQUESTED` | **red** |
| A CheckRun with `status` `COMPLETED` and a conclusion that is not green (`FAILURE`, `CANCELLED`, `TIMED_OUT`, `ACTION_REQUIRED`, `STARTUP_FAILURE`, `STALE`, anything else) | **red** |
| A StatusContext with `state` `FAILURE` or `ERROR` | **red** |
| A rollup entry with neither a readable `status` nor a readable `state` | **red** (fail closed) |
| A CheckRun with a readable `status` other than `COMPLETED` (`QUEUED`, `IN_PROGRESS`, `WAITING`, `PENDING`, `REQUESTED`) | **running** |
| A StatusContext with `state` `PENDING` or `EXPECTED` | **running** |
| Green (unchanged: `COMPLETED` + `SUCCESS`/`NEUTRAL`/`SKIPPED`, or `state` `SUCCESS`) | ignored |

The outcome:

1. Any **red** blocker gives `{ next: 'wait', rule: 'host-blocked', ... }`, as today. This includes the mixed case, where one check is red and others still run.
2. Otherwise, if waiting is enabled (see `hostWaitMinutes` below) and there is a **running** check, or the rollup has no non-green entry (it is empty or all green) and the head is **freshly pushed**, the decision is pending:
   - If `wait.since` is null, or less than `hostWaitMinutes` has passed since `wait.since`: `{ next: 'pending', rule: 'host-pending', reason, blockers }`. `blockers` names the running checks (at most 10, cleaned the way `hostBlockers` cleans them today). When there are none it is `['checks the host has not reported yet']`.
   - If `hostWaitMinutes` or more has passed since `wait.since`: `{ next: 'wait', rule: 'host-slow-checks', reason: "The host's checks are still running after <n> minutes: <blockers>.", nextStep, blockers }`.
3. Otherwise `host-blocked`, with today's text. "A ruleset or another branch rule" covers an empty or all-green rollup on a head that is not freshly pushed.

**Freshly pushed** means `wait.pushed.head === pinned`, `wait.pushed.at` parses, and `0 <= now - at < hostWaitMinutes`. A missing or unparsable value, another head, or a negative age (the clock went back) is not fresh, and the job goes to a human.

`HOST_NEXT_STEP` gains:
- `'host-pending'`: "Wait: `merge <id>` merges once the checks pass." This is used only in the hint and the comment, never for a human stop.
- `'host-slow-checks'`: "Find out why the checks have not finished; once they pass, approve-human to retry."

`DEFAULT_CONFIG.hostWaitMinutes = 30`. A positive finite number, fractions allowed. It is read through the same `readable`/`under` style used for `maxBaseRounds`. `0`, a negative number, a non-number or a missing value turns waiting off, so a running check gives `host-blocked` as today. Waiting fails toward the human.

The anchors list gains `hostWaitMinutes`, because it decides whether a job skips a human stop. `probes.traceAnchors` gains `commands.merge`.

### 2. The job state (job.mjs)

New and changed fields on `job.json`:

| Field | Type | Written by | Meaning |
|---|---|---|---|
| `pr.pushed` | `{ head: sha, at: ISO }` | `openPr`, after each successful `git push` | The commit the factory last pushed and when. `head` is `rev-parse <branch>` after the push. |
| `waitingFor` | adds `'checks'` | `tryMerge` only | Valid only while `stage === 'approve'`. |
| `checksWait` | `{ by: 'factory' \| 'human', since: ISO }` | `tryMerge` on the first `pending` | Who approved the merge, so `recordMerged` gets the right `by`, and when the wait began. The wait is bounded from `since`. `since` is never reset while the wait lasts, including across a base move. |
| `hostCheck` | `next` may be `'pending'` | the verdict path, `tryMerge`, `commands.merge` | The latest host read, as today. |

One invariant, kept in one place: **`checksWait` exists if and only if `stage === 'approve'` and `waitingFor === 'checks'`.** `transition()` removes `checksWait` and clears a `waitingFor` of `'checks'` whenever the job leaves `approve`. That covers a merge, a re-gate, a return to build, `blockJob`, `reject` and `waitHost`, so no individual path has to remember it.

### 3. The flow

**The verdict path** (`when: 'approve'`): `decideHostMerge(view, head, 'approve', { now, pushed: job.pr.pushed, since: null }, cfg)`. A `pending` result is recorded in `hostCheck` and the comment says "The host's checks are still running; the merge will wait for them." It does not say "The host will refuse the merge". The job goes to `approve` and the approver runs as today. Nothing waits here.

**`tryMerge(job, by)`** keeps every step it has. Both host reads pass `wait = { now, pushed: job.pr.pushed, since: job.checksWait?.since ?? null }`. Where it calls `waitHost` for `next: 'wait'` today, it now also handles `next: 'pending'`:

```
enterChecksWait(job, by, h):
  if job.stage !== 'approve': transition(job, 'approve', "approved; waiting for the host's checks")   // from needs-human, after approve-human
  job.blockedReason = null; job.waitingFor = 'checks'
  job.checksWait ??= { by, since: now }        // since kept if already waiting
  job.hostCheck = { ..., when: 'merge', next: 'pending', rule: 'host-pending', blockers }
  comment once, on entry: "<who> approved the merge; waiting for the host's checks (<blockers>), up to <n> minutes."
```

`doMerge`: when `gh pr merge` is refused and the fresh read says `pending` (a race between the read and the merge), it enters the wait in the same way instead of `host-refused`.

**`commands.merge <id>`** (new) is the only way forward from the wait:

1. Refuse unless `stage === 'approve'`, `waitingFor === 'checks'` and `checksWait.by` is `'factory'` or `'human'`. The refusal names the state the job is in. This is the approval guard: the state can only be reached through `tryMerge`, and `tryMerge` runs only after an approval.
2. Wait one bounded slice: `min(HOST_WATCH_SLICE_MS, deadline - now)`, where `HOST_WATCH_SLICE_MS` = 8 minutes (an exported core constant) and `deadline = since + hostWaitMinutes`. During the slice, wait on the host and re-read it with `hostFacts` + `decideHostMerge`. Stop early once the decision is anything other than `pending`. How it waits:
   - `gh pr checks <n> --required --watch --fail-fast --interval 15`, run through `ghTry` with a `timeout` equal to what is left of the slice. Its exit code and output are **never** a verdict. It only passes time until something changes.
   - If the watch returns in less than one interval (an old `gh` without the flags, "no required checks reported", a network error) and the host still reads `pending`, the command falls back to a plain synchronous sleep of 15 s between host reads for the rest of the slice. It never reads the host more than once per 15 s.
3. Then call `tryMerge(job, job.checksWait.by)`. This is the whole path again: host read, head pin, base check and recheck, a second host read, and `doMerge` with `--match-head-commit`. Its outcomes:
   - merged: `recordMerged(job, by)`, and the job leaves `approve`.
   - still `pending` before the deadline: the job stays in `approve`/`checks`, and the report says how many minutes are left. `NEXT:` is `merge` again.
   - deadline passed: `host-slow-checks` → `waitHost` → `needs-human`/`host`, as today. `approve-human` retries from there.
   - red, moved head, base conflict, base-new-skip: unchanged paths.

**`commands.approve`** refuses while `waitingFor === 'checks'`. The approver has already decided, so running it again would only spend tokens or change `by`. **`approve-human`** already refuses outside `needs-human`. **`feedback`** while waiting only records the file, as it does in any active stage. **`reject`** works and `transition` clears the wait.

**`nextHint` case `approve`**: when `waitingFor === 'checks'` it gives
`NEXT: <SELF> merge <id>   (the host's checks are still running: <blockers>; each run waits up to 8 minutes, until <deadline> at the latest)`.
Otherwise it gives the approver hint as today. `queue` lists the job under `running` with that `next`, because `countsAsRunning` is true for `approve`. That is how the orchestrator advances it. No new `queue` field is needed.

**env.mjs**: `gh(args, { input, timeout })` passes `timeout` (and `killSignal`) to `execFileSync`. `ghTry` returns `{ ok: false, err }` when gh is killed, as with any other failure.

**SKILL.md** step 4 gets a new bullet: when `NEXT:` says `merge`, run it in the foreground with a command timeout of at least 10 minutes, or in the background where the harness can, and keep other jobs moving meanwhile. Repeat it until `NEXT:` changes. The `host` bullet gains `host-slow-checks`.

### 4. The bench

A new probe, `host`, in `bench/adapter.mjs`: `fixture.host = { view, pinned, when, wait }` → `decideHostMerge(...)`. It gives a `{ probe: 'host', outcome: 'human', rule }` signal when `next === 'wait'`, and nothing for `merge` or `pending`. A new case file `bench/cases/host-pending.mjs`:

- planted (human): one check `COMPLETED`/`FAILURE` → `host-blocked`
- planted (human): one red check and one `IN_PROGRESS` → `host-blocked`
- planted (human): an empty rollup on a push older than `hostWaitMinutes` → `host-blocked`
- planted (human): running checks with `since` past the deadline → `host-slow-checks`
- clean: every non-green check `IN_PROGRESS` / `QUEUED` → no signal
- clean: StatusContext `EXPECTED` → no signal
- clean: an empty rollup on the pinned head pushed 1 minute ago → no signal

On today's code the clean cases fire, because today returns `host-blocked`. That is the "before" number for the pull request. `DESIGN.md`'s probe count goes from twelve to thirteen.

## Decisions

| Decision | Chosen | Alternative | Why | Cost to reverse |
|---|---|---|---|---|
| Where the waiting job lives | `stage: 'approve'` + `waitingFor: 'checks'` + `checksWait` | A new stage `merging` | It is what the issue and intake name. `approve` already counts as running, already shows in `queue.running`, and is not a stall stage. A new stage touches `TERMINAL`/stage lists, `nextHint`, the dashboard and the history readers. The cost: `waitingFor` now has a meaning outside `needs-human`, which the one `transition` rule contains. | High: the state is a contract that the skill, the dashboard and installed jobs read. |
| How the factory waits | `merge <id>` waits in bounded slices of at most 8 minutes and the orchestrator re-runs it | One `merge` call blocks for the whole `hostWaitMinutes` (30 min) | Harness commands are usually capped near 10 minutes (Claude Code's maximum is 600000 ms). A killed 30-minute call is safe but wastes the wait and looks like a failure. Slices also let the orchestrator advance other jobs between runs. | Low: a constant and a hint. |
| Who merges once checks pass | The factory, with its own re-read and `tryMerge` | GitHub auto-merge (`gh pr merge --auto --match-head-commit`) | Auto-merge needs a repository setting, and once enabled it merges even if the base moves, without the factory's base check, which intake puts out of scope to change. The factory would still have to poll to record the merge (today's `host-queued` path is a human stop). | Medium. |
| The wait primitive | `gh pr checks --required --watch --fail-fast` as a timer only, with a plain 15 s poll of `hostFacts` as fallback; the decision always comes from `decideHostMerge` | Trust `gh pr checks`' exit code (0 pass, 1 fail, 8 pending) as the verdict | `--required` fails with no required checks, `gh` versions differ, and whether it reports ruleset-required checks is unconfirmed. One decision function reading one view keeps the pinned-head and review rules in one place. | Low. |
| How the wait is bounded | One deadline, `checksWait.since + hostWaitMinutes`, never reset, including across base moves that push a new merge commit | A deadline per push, plus a count of base moves | A single wall-clock budget bounds every loop, including base moves, with no second counter. The cost: a base that moves often can use up the 30 minutes and send the job to a human. That is today's behaviour, so it is no worse. | Low. |
| What counts as pending without a running check | No non-green entry at all (empty **or** all green) on a head the factory pushed less than `hostWaitMinutes` ago | Only an empty rollup (the issue's literal words) | Right after a push, a fast check can report green before the CI matrix registers, so the rollup reads all green yet still `BLOCKED`. The worst case of the wider rule is the same as the empty case: a real ruleset block reaches a human after `hostWaitMinutes`. See Open questions. | Low. |
| Keeping core pure | `decideHostMerge(view, pinned, when, wait, cfg)` with `now`, `pushed` and `since` passed in | A separate `decideChecksWait` for the deadline | One function owns "will the host merge, and do we wait": the bench probes it in one place and job.mjs has one call shape. Appending parameters keeps existing callers and tests valid. | Medium: the signature is imported by bench and tests. |
| When the push time is recorded | `job.pr.pushed = { head, at }` in `openPr` | Read the push time from the host (the commit date or the PR timeline) | A commit date is the author's time, not the push time. A timeline read costs another API call and its own failure mode. The local record is exact for pushes the factory made, and anything else is treated as not fresh, which goes to a human. | Low. |

## What must stay true

- Nothing merges except `job.lastGate.head`, through `doMerge`, after `tryMerge`'s full path: head pin, base check, host read, `--match-head-commit`. `merge <id>` adds no path to `doMerge` that skips `tryMerge`.
- `merge <id>` acts only on a job in `approve` with `waitingFor === 'checks'` and a `checksWait.by`, a state that only `tryMerge` writes, and `tryMerge` runs only after `decideApproval` said merge or a human ran `approve-human`. Protected-path jobs still need the human first. The wait never stands in for that approval.
- `checksWait.by` is the approver of record, and `recordMerged` uses it.
- `checksWait` exists if and only if `stage === 'approve'` and `waitingFor === 'checks'`. `transition` enforces it.
- `decideHostMerge` stays pure: no clock, no I/O. `now` comes from job.mjs.
- A red check, a review blocker, or the mixed red-and-running case always goes to a human (`host-blocked`). So do unreadable config, an unknown rollup entry, and an unknown push time. Waiting is only ever a delay before today's human stop.
- No wait lasts more than `hostWaitMinutes` from `since`. No single `merge` call lasts more than about 8 minutes plus one `tryMerge`. Each `merge` call reads the host at most once per 15 s.
- Only job.mjs writes `job.json`. No agent file changes, so the Copilot copies stay as they are.
- Every child process uses `execFileSync`/`spawnSync` with argument arrays. The sleep is synchronous Node and needs no shell, so it works on Windows, macOS and Linux.
- Check order and every other gate behaviour are untouched (L84 does not apply).

## Failure and existing data

- **`merge` is killed mid-slice** (harness timeout, Ctrl-C): nothing has been written yet, because the state changes only after `tryMerge` decides. The job is still in `approve`/`checks`, and `queue` shows `merge` again. If it is killed inside `tryMerge`'s recheck, it leaves what an interrupted `approve-human` leaves today.
- **gh is missing or old, or `--required` fails:** the watch returns at once and the 15 s poll takes over. If `gh pr view` fails, `hostFacts` returns null and the decision is `merge`, as today: `gh pr merge --match-head-commit` is then the real check, and a refusal goes to `host-refused` or the wait.
- **The checks never finish** (a runner is stuck, or the required check never starts): `host-slow-checks` after `hostWaitMinutes` sends the job to a human, which is today's stop, only later.
- **A check goes red during the wait:** the next read gives `host-blocked` and the job goes to a human at once.
- **The base moves during the wait:** `tryMerge` merges the base, regates, pushes (updating `pr.pushed`) and goes back to pending. The deadline does not move.
- **The head moves during the wait:** `hostMoved` → re-gate or a human, as today, and `transition` clears the wait.
- **A slot is held:** a waiting job counts against `concurrency` for up to `hostWaitMinutes`. That is accepted, and it is bounded.
- **Existing jobs:**
  - Jobs in `needs-human`/`host` today keep working: `approve-human` → `tryMerge` may now enter the wait instead of stopping again.
  - Jobs without `pr.pushed` (every job opened before this change) never count as freshly pushed. An empty rollup stays `host-blocked`, but a running check still gives `pending`.
  - Old `hostCheck` records are untouched.
  - Projects without `hostWaitMinutes` in their config get the default of 30. One that sets `0` keeps today's behaviour.
- **GitHub off or local merge:** `tryMerge` never reads the host, so nothing changes.

## Open questions

1. **Does an all-green but `BLOCKED` rollup on a fresh push count as pending, or only an empty one?** The issue says "empty". I would choose the wider rule (no non-green entry), because a fast check can go green before the matrix registers. The cost is a delay of at most `hostWaitMinutes` before a real ruleset block reaches a human. A human may prefer the literal reading.
2. **Slice length.** I chose a fixed 8 minutes, because it is under the common 10-minute command cap. Making it a config key would let a harness with a longer cap wait in fewer calls. I would keep it a constant until a harness needs otherwise.
3. **Item 3 of the issue (open the pull request as a draft at gate pass)** stays out of scope, as intake decided. The design leaves room for it. Opening the pull request earlier only makes `pr.pushed` older and the checks likelier to have finished. A "mark ready" step would come before `tryMerge` and would not change the wait.

RESULT: designed
