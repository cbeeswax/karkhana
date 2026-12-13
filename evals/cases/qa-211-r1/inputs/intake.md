# Intake: [E9.1] Wait for CI that is still running, instead of asking the human a second time

**Decision:** accept
**Type:** feature
**Risk:** high
**Pain:** high
**Surfaces:** logic, api, infra, docs

## Summary
When the host reports a pull request as `BLOCKED` only because its checks are still running, the factory will wait for them and then merge, and will no longer park the job in `needs-human` (`host`) for a second `approve-human`. `decideHostMerge` gets a `pending` outcome, job.mjs gets a waiting state and a `merge` command, and a bench case pins the decision. It is worth building because the job records show this stop is the most common human interruption since CI was added, and none of those stops needed a change to the code.

## Scope
- In:
  - Item 1 of the issue: `decideHostMerge` (core.mjs) returns `{ next: 'pending', rule: 'host-pending', blockers }` when the status is `BLOCKED`, `reviewDecision` asks for nothing, and every check that is not green is still running (a CheckRun whose `status` is not `COMPLETED`, or a StatusContext in `PENDING` or `EXPECTED`). An empty rollup on a head the factory pushed less than `hostWaitMinutes` ago also counts. A check that completed red, or a review blocker, stays `host-blocked`.
  - Item 2: in job.mjs a pending result leaves the job in `approve` with `waitingFor: 'checks'` and keeps the approval it already has. `queue` and `next` show it as something to advance. A new `job.mjs merge <id>` command waits for the required checks (`gh pr checks <n> --required --watch --fail-fast`, argument array, with a timeout), reads the host again and merges through the existing pinned path. When the checks are not done after `hostWaitMinutes` (new config key, default 30) the job goes to `host` as today.
  - The bench case from the issue (three host views), the adapter seam it needs, and the regenerated `bench/SCORECARD.md` and `bench/scorecard.json`.
  - `SKILL.md` step 4 and the `host` bullet, `factory/DESIGN.md` ("The pinned merge and the host"), and `CLAUDE.md`/`AGENTS.md` if the config key or command is listed there.
- Out:
  - Item 3 (open the pull request as a draft when the gate passes, so CI runs during review). The issue marks it optional. It can ship separately, and it changes more than the wait: when the pull request is created, the `host-draft` rule, a new "mark ready" step, and CI runs spent on changes that then fail review. It needs its own ticket.
  - Any change to what counts as approval (`decideApproval`), to the base check, or to the head pin.
  - The mixed case (one check red while others still run) stays `host-blocked`, as the issue says.

## Where it lands
- `factory/lib/core.mjs`: `decideHostMerge` and `hostBlockers` (about lines 757 to 799), `HOST_NEXT_STEP`, `DEFAULT_CONFIG` (`hostWaitMinutes`) and its validation. Both lists near lines 158 and 254 that name decision functions and commands may need the new names.
- `factory/bin/job.mjs`: `tryMerge` (1403), `doMerge` (1338), `waitHost` (1318), the verdict path's host read (1227 to 1238), `nextHint` case `approve` (270), `commands.approve` (1452), `commands['approve-human']` (1485), `commands.queue` (332), `openPr` (1190, to record when a head was pushed), and the new `commands.merge`.
- `factory/lib/env.mjs`: only if `ghTry` needs a timeout option.
- `test/core.test.mjs` (the `decideHostMerge` tests at 719), `test/job.test.mjs` (lifecycle).
- `bench/cases/<new>.mjs`, `bench/adapter.mjs` (it has no host-merge seam today), `bench/SCORECARD.md`, `bench/scorecard.json`, possibly `bench/floor.json`.
- `.claude/skills/factory/SKILL.md`, `factory/DESIGN.md`. No agent file needs to change, so the Copilot copies should stay as they are.

## What I confirmed
- The mechanism is as described. `hostBlockers` treats every check that is not green as a blocker, whether it failed or is still running, and returns "a ruleset or another branch rule" for an empty rollup. `decideHostMerge` turns any `BLOCKED` status into `wait`/`host-blocked`, and `waitHost` blocks the job with `waitingFor: 'host'`.
- `tryMerge` pushes a merge commit (`openPr`) after a base re-check and reads the host straight away, which explains the empty-rollup stops.
- CI starts only on `pull_request` (`.github/workflows/test.yml`), and `openPr` first runs when the reviews pass, so the checks are rarely finished at approval time.
- The job records agree with the evidence: 21 `job.json` files contain "The host blocks the merge", most naming the CI matrix jobs and the rest the generic ruleset text. I did not recount the 27 stops or the 452 minutes.
- `factory/retro-proposals.md` exists in the main checkout (untracked) and proposal 1 matches the issue. It is not in the worktree.
- Could not confirm: that every one of those stops was pending and none was a real failure, and how the branch rule is configured (the classic protection API answers "Branch not protected", so the block comes from a ruleset).

## Risks and open questions
These are for the spec to settle; none blocks intake.
- **Approval bypass.** `merge <id>` must refuse unless the job is in `approve` with `waitingFor: 'checks'`, set only by `tryMerge` after `decideApproval` or a human said merge. Otherwise it is a way to merge a job in `approve` that nobody approved, including changes to protected paths. In the same state, `approve` must refuse and `next` must not send the job to the approver again.
- **Who merged.** The waiting state has to keep whether the factory or a human approved, so `recordMerged` gets the right `by`.
- **The wait must re-decide, never assume.** After the watch ends, the host is read again and the whole of `tryMerge` applies (head pin, base check, `--match-head-commit`). A base that moved during the wait pushes a new merge commit and starts CI again; the spec must bound that loop with `hostWaitMinutes` or a count.
- **A 30-minute blocking command.** Orchestrating harnesses often cap one command at about 10 minutes. The spec should decide whether `merge` waits in one call or in bounded slices that the orchestrator repeats, and what a killed `merge` leaves behind (the job must still be resumable from `queue`).
- **`gh pr checks --required`.** It fails when the pull request has no required checks, and exits 8 while checks are pending. Confirm it reports checks required by a ruleset, and handle an old `gh` without `--required` or `--fail-fast`. A failed or timed-out watch should fall back to the host read, not throw.
- **Empty rollup age.** Nothing records when a head was pushed today. The time must be stored by job.mjs and passed into `decideHostMerge`, which stays pure (no clock inside core.mjs). An empty rollup on a repository whose block is a real ruleset, not CI, must still reach a human after the wait.
- **Verdict-time read.** The `when: 'approve'` read writes "The host will refuse the merge" into the ticket comment; a pending result should not say that.
- **Concurrency.** A job waiting on checks holds a slot for up to `hostWaitMinutes`.
- **Protected paths.** Everything here is under `factory/` and `.claude/`, so the job goes to a human for approval, and the pull request must state the bench numbers before and after.
- High pain because the new job state, the `merge` command, the `host-pending` outcome and the config key are a contract that the skill, the dashboard and installed projects will depend on.
