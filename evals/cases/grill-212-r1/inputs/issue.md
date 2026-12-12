# [E9.2] Let the approver send fixable must-fix items back to the builder

https://github.com/cbeeswax/software-factory/issues/212

From the factory-wide retro of 2026-12-08 (factory/retro-proposals.md, proposal 2).

**Evidence.** The approver can only answer `merge` or `escalate` (`commands.approve`). Of the 10 escalations it made since job 86, the human's reply in 3 was just to apply the approver's own list. Job 101: "Fix the four must-fix points in decision.md". Job 148: "Fix the six must-fix items in decision.md". Job 187: "Do both one-line fixes from decision.md". In job 148, the privacy reviewer had already found the stderr path leak and the unbounded transcript ids (`review-1-privacy.md`, lines 10 and 11) but filed them under Minor, and it passed.

**Change.**
1. Add `--decision revise` to `approve`. It requires a `## Must fix` section in `decision.md` with at least one `- ` item. While rounds remain under `maxRounds`, `decideApproval` returns `{ next: 'build' }`. job.mjs writes the items to `feedback-<n>.md` (the same shape `acceptRecommendations` uses) and sends the job back to the builder. When no rounds remain, the job goes to a human. A protected path or a high risk still sends the final merge to a human.
2. In the privacy reviewer's instructions, a local path or home-folder name reaching any output, and an unbounded field read from a file the factory does not write, are `major`, not Minor. This matches lessons L46 and L26.

**Bench.** A case where the approver answers `revise` with two must-fix items and round 1 of 3: it routes to build. The same case at round 3 routes to a human.

**Expected effect.** About 3 in 10 approver escalations no longer need a human, and privacy findings like job 148's fail the review that sees them.


Part of #210.
