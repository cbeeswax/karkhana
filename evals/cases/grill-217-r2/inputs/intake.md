# Intake: [E9.7] Promote L43: give the builder the gate's build-note check as a command

**Decision:** accept
**Type:** feature
**Risk:** medium
**Pain:** low
**Surfaces:** logic, docs

## Summary
Add `node factory/bin/job.mjs note-check <id>`, a read-only command that runs `checkBuildNote` on `build-<round>.md` with the same inputs the gate uses, prints the problems and exits 1 when there are any. The builder's last step becomes running it, and lesson L43 is shortened to point at it. L43 has gone wrong three times (jobs 101, 148, 192) because it tells the builder to run a function no command exposes; each miss cost a gate round and a builder round.

## Scope
- In:
  - `note-check <id>` in `factory/bin/job.mjs`: reads `spec.md` and `build-<job.round>.md` from the job folder, the tracked files (`git ls-files -z`) and the branch diff (`<baseRef>...HEAD`, same pinned flags as the gate) from the job's worktree, and calls `checkBuildNote(..., cfg)`. Prints each problem (and the spec problem from `checkSpecCriteria` when the spec itself is at fault, as the gate does), exits 1 on any, 0 on none. Writes no job state and no file.
  - The inputs must be gathered by one shared helper that `runGate` also calls, so the two cannot drift. This is a small refactor inside `runGate` (about lines 1145-1178); the gate's behaviour must not change.
  - Usage text for the command, and tests in the `job.test.mjs` shards: clean note exits 0; a note the gate would fail exits 1 with the same problems the gate file lists; `job.json` is byte-identical afterwards.
  - `.claude/agents/factory-builder.md`: a step after "Commit, then write your notes" (or next to the existing `pr-preview` line at the end of Output) saying to run `job.mjs note-check <job id>` and fix what it lists. Then `node factory/bin/sync-agents.mjs` for the Copilot copy.
  - `factory/DESIGN.md`: name the command where `checkBuildNote` is described.
  - L43: shorten with `node factory/bin/job.mjs lesson edit L43 --text "..."`, and record the check with `lesson landed L43 --check "..."` once it is on the default branch. Never by hand in `lessons.json`.
- Out:
  - Any change to what `checkBuildNote` accepts or rejects. The rules stay as they are.
  - The other gate-only note checks (`unbackedRunClaims`, `contradictedCitations`): they do not fail the gate and need the checks' results. Not asked for.
  - Running `note-check` automatically from `job.mjs` at build hand-off. The issue asks for a command the builder runs; a write-time refusal would be a different, larger decision.

## Where it lands
- `factory/bin/job.mjs`: new `commands['note-check']` (next to `commands['pr-preview']`, line 2413), a shared input helper lifted out of `runGate` (line 1130 on), the usage list (about line 2687).
- `test/job.test.mjs` or one of `test/job-shard-1..3.test.mjs`.
- `.claude/agents/factory-builder.md` (the "Before you report" steps at lines 76-80, or line 177), and the generated `.github/agents/factory-builder.agent.md`.
- `factory/DESIGN.md` (line 22, the automated-checks paragraph).
- `factory/memory/lessons.json` and `factory/LESSONS.md`, through the `lesson` command only.

## What I confirmed
- `checkBuildNote` (`factory/lib/core.mjs:6633`) is called only from `runGate` (`factory/bin/job.mjs:1175`), tests and `bench/adapter.mjs`. No `note-check` command exists. The issue says "about line 749"; the call is at line 1175 now, the rest of the description holds.
- L43's text does say "run checkBuildNote from factory/lib/core.mjs on your note, as the gate does", and `factory/LESSONS.md` lists it as promoted (3 occurrences, jobs 101, 148, 192) with no check landed. The builder agent has no step for it; it only has `pr-preview` for `pr.md`.
- `lesson edit <id> --text` exists, so L43 can be shortened without hand-editing.
- Not confirmed: `factory/retro-proposals.md` is not in the worktree, so I could not read proposal 7 itself, and I did not open the gate files of jobs 101, 148 and 192. The lesson record names the same three jobs.

## Risks and open questions
- Drift is the whole risk: if `note-check` builds its inputs separately from `runGate`, it will pass notes the gate fails and the command is worse than nothing. One helper, used by both, with a test that compares the two results on the same job.
- The refactor touches `runGate`. A mistake there changes every job's gate. Keep it to moving the lines that compute `diff`, `tracked`, `spec`, `noteText` and the `checkBuildNote` call; run all four job shards.
- `runGate` fetches origin before it diffs. `note-check` should not need the network; it may then see an older `baseRef` than the gate will. That only changes the diff's anchor detection (probes), and is acceptable, but the spec should say which it does.
- The builder writes its note after committing, and the gate also fails on a dirty worktree. `note-check` reads HEAD, so the step must come after the commit; say so in the agent file.
- The tracker ticket in `LESSONS.md` drafts a `slop-rule` check for L43. This job replaces that draft with a command; `lesson landed` (or `lesson draft --kind`) should say so, or the lesson stays "waiting for a check".
- `lessons.json` is uncommitted-modified in the main checkout. The lesson edit must go through the command and must not carry unrelated pending changes into this branch.
- CLAUDE.md asks any change to the gate, routing, approval rules or briefs to move a scorecard number or add a bench case. The gate's decisions do not change here, but the brief does (L43's text). The builder should state in `pr.md` why no number moves, or add a case, and run `npm run bench`.
- Paths under `factory/` and `.claude/` change, so the merge goes to a human regardless of the review outcome.
