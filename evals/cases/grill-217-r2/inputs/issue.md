# [E9.7] Promote L43: give the builder the gate's build-note check as a command

https://github.com/cbeeswax/software-factory/issues/217

From the factory-wide retro of 2026-12-08 (factory/retro-proposals.md, proposal 7).

**Evidence.** In jobs 101, 148 and 192, round 1 of the gate failed only because the build note "does not prove every acceptance criterion". L43 tells the builder to "run checkBuildNote from factory/lib/core.mjs", but no command does that. The builder would have to put together the spec, the tracked files and the diff the way `runGate` does (job.mjs, about line 749). Each failure cost a gate round and a builder round.

**Change.** Add `node factory/bin/job.mjs note-check <id>`. It runs `checkBuildNote` with exactly the inputs `runGate` uses, against the worktree's HEAD, prints the problems, and exits 1 when there are any. It writes no job state. The last step in `factory-builder.md` becomes "run `job.mjs note-check <id>` and fix what it lists". Then shorten L43 to point at the command.

**Expected effect.** No gate round is spent on a note problem.


Part of #210.

---
Factory-Source: lesson:L43:20261207060549858
