# [E9.1] Wait for CI that is still running, instead of asking the human a second time

https://github.com/cbeeswax/software-factory/issues/211

From the factory-wide retro of 2026-12-08 (factory/retro-proposals.md, proposal 1).

**Evidence.** Since CI was added (#161, job 99), `tryMerge` stopped 27 times with "The host blocks the merge: Node 20 on ubuntu-latest, ..." (22 times) or "a ruleset or another branch rule" (5 times). This hit 20 jobs: 87, 88, 89, 90, 91, 92, 93, 94, 95, 182, 184, 185, 187, 188, 190, 191, 192, 193, 199 and 207. Each stop came after a human had already approved the merge. The waits totalled 452 minutes (median 7, longest 74 on job 92). Every stop was cleared with no change to the code: 20 ended in "merged by human" on the next `approve-human`, and the rest ended in an ordinary base move. All 5 "ruleset" stops came just after "base moved: merged X and re-checked". The factory had just pushed a merge commit, so `statusCheckRollup` was still empty and `hostBlockers` (core.mjs, about line 671) fell back to its generic text. The checks were pending, not failing. The CI run starts only when `openPr` pushes, and that happens after review, so it is almost never finished when the approver or the human acts.

**Change.**
1. In `decideHostMerge` (core.mjs), return a new outcome, `{ next: 'pending', rule: 'host-pending', blockers }`, when the status is `BLOCKED`, `reviewDecision` asks for nothing, and every check that is not green is still running: a CheckRun with `status` other than `COMPLETED`, or a StatusContext in `PENDING` or `EXPECTED`. An empty rollup on a head the factory pushed less than `hostWaitMinutes` ago also counts as pending. A check that completed red, or a review blocker, stays `host-blocked` and goes to a human as it does today.
2. In job.mjs, a pending result leaves the job in `approve` with `waitingFor: 'checks'`, not `needs-human`. It keeps the human approval it already has. `queue` lists the job as something to advance. A new `job.mjs merge <id>` command runs `gh pr checks <n> --required --watch --fail-fast` (argument array, with a timeout), reads the host again and merges. If the checks are not done after `hostWaitMinutes` (default 30), the job goes to `host` for a human as it does today. Add the new step to SKILL.md step 4.
3. Optional, and it saves more: open the pull request as a draft when the gate passes, so CI runs while the reviews and the approver run. The reviewed head is still pinned through `lastGate.head`, and a moved head is gated again.

**Bench.** Add a host-view case: `BLOCKED` with every non-green check `IN_PROGRESS` gives `pending`. One check with conclusion `FAILURE` gives `host-blocked`. An empty rollup on a new push gives `pending`.

**Expected effect.** About 27 fewer human stops per 20 merged jobs, and the 452 minutes of waiting drop to the time CI actually takes, with no person involved.


Part of #210.
