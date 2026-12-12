# Spec: [E9.7] Promote L43: give the builder the gate's build-note check as a command

## Goal

Three times (jobs 101, 148, 192) a gate round failed only because the build note did not prove every acceptance criterion. Lesson L43 tells the builder to "run checkBuildNote from factory/lib/core.mjs", but no command does that. This job adds `node factory/bin/job.mjs note-check <job>`: it runs the gate's build-note check against the worktree's committed HEAD with exactly the inputs the gate uses (gathered by helpers the gate itself now calls), prints the same `## Acceptance criteria evidence` section the gate would write, exits 1 on any problem, and writes nothing. The builder's last step before handing back becomes running it, and L43 is shortened to point at it and recorded as landed. What the gate accepts or rejects does not change.

## Decisions that are hard to reverse

All settled by `design.md`; copied here. None is expensive to reverse (private functions in one file, one CLI command).

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Where the shared input code lives | Two private helpers in `factory/bin/job.mjs`, `branchView(job)` (the git reads) and `noteEvidence(job, view)` (the job-folder reads plus the one `checkBuildNote` call), both called by `runGate` and by `note-check` | One helper returning `{ spec, noteText, tracked, diff }` with each caller calling `checkBuildNote` itself | Drift can hide in the call too (round, cfg). After this job `factory/bin/job.mjs` holds exactly one `checkBuildNote(` call (AC9). |
| What the command prints | `renderEvidence`'s section, byte for byte what the gate writes | A new flat list of messages | The builder sees what the gate will write; parity is testable by string comparison (AC1, AC2). |
| Fetch before diffing | No fetch, no base merge | Fetch `origin <base>` and merge a moved base like the gate | Read-only, offline, fast, and it never changes the branch. Cost: when the base moved, the gate merges it into the worktree first (I/O trace step 1), so the gate's tracked file list and diff differ from `note-check`'s in two ways: (1) the tracked files gain what the base added and lose what it deleted, so a note citing a file only the base holds fails `note-check` and passes the gate, and a note citing a file the base deleted passes `note-check` and fails the gate (AC13 pins the first); (2) the diff's rule anchors can differ. `note-check` prints no warning for a moved base; the gate still runs its own check and decides (I/O trace steps 5 and 8). |
| Dirty worktree | Counted as a problem, exit 1 (AC6) | Ignore it | `git ls-files` reads the index, so a staged but uncommitted cited file passes the evidence check and still fails the gate. |
| Where the builder runs it | New step 6 of "Before you hand back", after "Commit, then write your notes" | Next to the `pr-preview` line at the end of Output | The command reads HEAD, so it must follow the commit and the note. |
| Bench | No bench case; `pr.md` states that no scorecard number moves and why | A new `bench/cases/` case | No gate decision changes; `bench/adapter.mjs` reaches `checkBuildNote` directly and has no seam over `job.mjs` commands. The parity test (AC1, AC2) is the measurement. This is a reading of the CLAUDE.md bench rule ("a change to the gate ... or briefs") that a human approving the merge should see. |
| L43 recorded as landed in this branch | `lesson landed L43` run in the branch, so the record and the command reach the default branch in one merge | Record it after the merge (intake's wording) | Nobody has to remember a follow-up step; `lessons.json` is tracked. |
| Which `lessons.json` the L43 change starts from | The branch's committed copy (HEAD has L43 with no `promotion` record), changed through the command with `FACTORY_ROOT` set to the worktree (Plan step 6) | The main checkout's copy, which holds uncommitted changes, among them L43's `promotion` record naming ticket #217 | The intake forbids carrying unrelated pending changes into the branch. Cost a human should see: after the merge, the main checkout's uncommitted `lessons.json` must be reconciled with the merged one (keep this branch's L43 `text` and landed state, keep ticket #217 on its record), or a pull into the main checkout stops on the local change. |

## Acceptance criteria

Fixtures. Tests build a job with the existing `toBuild`, `specDone` and `r.commit(id, 'a.txt', 'v1\n')` helpers of `test/job.test.mjs` (stage `build`, round 1, `a.txt` committed in the worktree, `pr.md` written), then overwrite `spec.md` and `build-1.md` in the job folder with these texts, each exactly as written (a trailing newline after the last line):

SPEC_A (`spec.md`):

```
# Spec

## Acceptance criteria
- [ ] AC1: a.txt exists.
```

NOTE_B (`build-1.md`, cites a file that is not committed):

```
# Build, round 1

## Acceptance criteria
- AC1: met. Proven by `./b.txt`.
```

NOTE_A (`build-1.md`, cites the committed file): NOTE_B with `./b.txt` replaced by `./a.txt`.

"stderr ends with X" is checked on `r.job`'s combined output, which ends with the stderr text, and means the line `ERROR: X`.

"The gate's evidence section" means the text of `gate-1.md` from the line `## Acceptance criteria evidence` up to, not including, the next line that starts with `## `, or to the end of the file, with trailing white space removed.

Output of `note-check <job>` (this is the one statement of the format; other criteria cite it): all reads happen first, then stdout gets, in order, (a) the header line `note-check <id>: build-<round>.md against <baseRef>...HEAD (<first 7 characters of the worktree's HEAD sha>)`, (b) only when `git status --porcelain` in the worktree is not empty, the line `Uncommitted changes in the worktree. Commit everything, then run note-check again: the gate reads HEAD and fails a dirty worktree.`, (c) `renderEvidence(evidence, job.round)` for the evidence `noteEvidence` returned, then (d) only when the count n below is 0, the line `No problems: build-<round>.md passes the gate's build-note check.` and exit 0. n is the number of evidence problems plus 1 when line (b) was printed. When n > 0 the command ends with `ERROR: build-<round>.md has <n> problem(s), listed above. Fix them, commit, and run note-check again.` on stderr and exit 1.

- [ ] AC1: Parity on a failing note. With SPEC_A and NOTE_B and no `b.txt` anywhere, `note-check <id>` exits 1; the first line of its output equals `note-check <id>: build-1.md against main...HEAD (<sha7>)`, where `<sha7>` is `worktreeHead(r, id).slice(0, 7)` (the existing test helper) and `<id>` is the job id; its stdout holds the row ``| AC1 | unproven | `b.txt` |`` and the line ``- AC1 cites `b.txt`, which is not a committed file. Commit it, or cite the right path.``; its stderr ends with `build-1.md has 1 problem(s), listed above. Fix them, commit, and run note-check again.` Then `gate <id>` prints `Gate FAILED`, and the gate's evidence section of the new `gate-1.md` is a substring of the earlier `note-check` stdout.
- [ ] AC2: Parity on a passing note. Continuing AC1 (stage `build` again after the failed gate), with NOTE_A in place of NOTE_B, `note-check <id>` exits 0, its stdout holds ``| AC1 | proven | `a.txt` |`` and ends with the line `No problems: build-1.md passes the gate's build-note check.`; then `gate <id>` prints `Gate PASSED`, and the gate's evidence section of the rewritten `gate-1.md` is a substring of that `note-check` stdout.
- [ ] AC3: Writes nothing, in any stage. Continuing AC2 (the job is now in stage `review`), `note-check <id>` exits 0, and afterwards: `job.json` is byte-identical to before the call; the job folder holds the same file names with byte-identical contents (no brief, gate, probes or log file is written or rewritten); `git status --porcelain` in the worktree prints the same as before (empty); the worktree's HEAD sha is unchanged.
- [ ] AC4: Missing build note. With SPEC_A and `build-1.md` deleted from the job folder, `note-check <id>` exits 1; stdout holds `build-1.md is missing, so no criterion is accounted for.` and `- build-1.md is missing. Write it in the format in the builder instructions.`; stderr ends with `build-1.md has 1 problem(s), listed above. Fix them, commit, and run note-check again.`
- [ ] AC5: The spec is at fault. (a) With `spec.md` deleted from the job folder and NOTE_A in place, `note-check <id>` exits 1 and stdout holds `- spec.md is missing from the job folder, so the build has nothing to prove.` (b) With `spec.md` holding exactly `# Spec` and a newline, it exits 1 and stdout holds `- spec.md has no numbered acceptance criteria (a "## Acceptance criteria" section with items AC1, AC2, …), so the build has nothing to prove.` In both, stderr ends with `build-1.md has 1 problem(s), listed above. Fix them, commit, and run note-check again.` (one problem: `checkBuildNote` returns the spec problem alone).
- [ ] AC6: A dirty worktree is a problem even when the evidence passes. With SPEC_A and NOTE_B, write `b.txt` (the text `staged` and a newline) into the worktree and `git add b.txt` without committing. `note-check <id>` stdout holds ``| AC1 | proven | `b.txt` |`` (the index lists `b.txt`, so the evidence check alone passes) and the line `Uncommitted changes in the worktree. Commit everything, then run note-check again: the gate reads HEAD and fails a dirty worktree.`; it does not hold `No problems:`; it exits 1 with stderr ending `build-1.md has 1 problem(s), listed above. Fix them, commit, and run note-check again.` Then run `git reset -q -- b.txt` in the worktree, which leaves `b.txt` on disk and untracked (`git status --porcelain` prints `?? b.txt`); with NOTE_B still in place, `note-check <id>` exits 1 with the dirty line, the row ``| AC1 | unproven | `b.txt` |``, and stderr ending `build-1.md has 2 problem(s), listed above. Fix them, commit, and run note-check again.`
- [ ] AC7: Refusals, decided in this order, each with exit 1 and nothing on stdout. Because `r.job` joins stdout and stderr into one `out`, the tests of (a) and (b) assert that `out` equals exactly the ERROR line followed by one newline, which proves stdout is empty. (a) An id that matches no job (`note-check no-such-job`): `out` is `ERROR: No job matches "no-such-job". Run: node factory/bin/job.mjs list` and a newline (loadJob's existing message). (b) A job whose `worktree` field is missing or empty, or whose worktree directory does not exist (the test removes it with `git worktree remove --force <worktree>` from the repository root): `out` is `ERROR: Job <id> has no worktree, so there is no build to check.` and a newline. (c) A git call that fails in an existing worktree (status, `rev-parse HEAD` or `ls-files`, run through the existing `git` helper) ends through the command runner's existing catch with `ERROR: <git's message>`; this row is stated, not tested. In (a) and (b) `job.json` is byte-identical afterwards.
- [ ] AC8: `node factory/bin/job.mjs help` prints, directly after the `pr-preview <job>` line, the line `  note-check <job>` padded with spaces to column 42 (the column of `What is running` on the `queue` line) followed by `Check build-<round>.md as the gate will, against the worktree's HEAD; exits 1 on any problem`. The last two non-empty help lines are unchanged.
- [ ] AC9: One call site. `factory/bin/job.mjs` contains the text `checkBuildNote(` exactly once (inside `noteEvidence`), and `runGate` no longer contains the text `checkBuildNote(`, `git(['ls-files'` or `'--name-status'`. A test in `test/job.test.mjs` reads the file and asserts the count of `checkBuildNote(` is 1.
- [ ] AC10: The gate does not change. No existing test in `test/` or `bench/` is edited or removed (the diff to those folders only adds lines), and `npm test` (all four `job.test.mjs` shards included) and `npm run bench` pass; `bench/SCORECARD.md`, `bench/scorecard.json` and the README headline line are unchanged by `npm run bench`.
- [ ] AC11: Docs and the builder agent, each line's new text. (a) In `.claude/agents/factory-builder.md`, "Before you hand back" keeps steps 1 to 5 word for word and gains, directly after step 5, the line: ``6. Run `node factory/bin/job.mjs note-check <job id>` and fix every problem it lists (commit again if a fix touches the worktree), until it exits 0. It reads your committed HEAD, so run it after the commit.`` (b) `.github/agents/factory-builder.agent.md` is regenerated with `node factory/bin/sync-agents.mjs` (the existing staleness test passes). (c) In `factory/DESIGN.md`, the automated-checks paragraph's sentence ending ``(`checkBuildNote` in `core.mjs`), and the gate file shows the evidence table to the reviewers.`` is followed directly by the sentence: ``The builder runs the same check before it hands back with `job.mjs note-check <job>`, which reads the spec, the note, the tracked files and the branch diff through the same helpers as the gate (`branchView` and `noteEvidence` in `job.mjs`), prints the same evidence section, exits 1 on any problem or a dirty worktree, and writes nothing.`` No other line of either file changes.
- [ ] AC12: Lesson L43, changed only through the command. In the branch's `factory/memory/lessons.json`, L43's `text` is exactly: `In build-N.md, cite each criterion's evidence as a committed file path (src/x.ts), never a folder, temp path, <worktree> placeholder or URL, or write 'Verified by hand: <how>'; include the 'Probes beyond the spec' table. After committing, run node factory/bin/job.mjs note-check <job> and fix what it lists (jobs 101, 148, 192).`; its `seen` stays 3 and its `jobs` list is unchanged; its promotion is recorded as landed with the check text `node factory/bin/job.mjs note-check <job> (factory/bin/job.mjs), run by the builder before hand-back (.claude/agents/factory-builder.md)`; no other lesson object in the file changes; `factory/LESSONS.md` is the file the command regenerated (the existing LESSONS.md sync test passes).
- [ ] AC13: A moved base is not merged, so note-check and the gate can disagree (the cost the Fetch row under Decisions accepts). On a fresh job built like AC1 (SPEC_A, NOTE_B, `a.txt` committed in the worktree, no `b.txt` in the worktree), commit `b.txt` on main only with the existing helper `onMain(r, 'b.txt', 'b\n')`. Then `note-check <id>` exits 1 and its stdout holds the row ``| AC1 | unproven | `b.txt` |`` (no fetch, no merge: the worktree's index has no `b.txt`); afterwards the worktree's HEAD sha is unchanged and `b.txt` does not exist in the worktree. Then `gate <id>` prints `Gate PASSED`, and the gate's evidence section of `gate-1.md` holds ``| AC1 | proven | `b.txt` |`` (the gate merged main into the branch first, so its `git ls-files` lists `b.txt`). Both values are stated so the test fails if `note-check` starts merging or the gate stops.

## Out of scope

- Any change to what `checkBuildNote`, `checkSpecCriteria` or `renderEvidence` accept, reject or render.
- The gate's other note checks (the run-claim and citation readers): they do not fail the gate and need the checks' results.
- Running `note-check` automatically at build hand-off, or `job.mjs` refusing a hand-off with a bad note.
- `.claude/skills/factory/SKILL.md`, `README.md`, `docs/` and the review contract in `factory/`: none lists the builder's hand-off steps or the `pr-preview`-style commands (grep for `pr-preview` finds none of them), so none changes.
- Fetching, or merging a moved base, before the check.

## Plan

Each task test-first; run the four job shards after tasks 2 and 3 (`node --test test/job.test.mjs test/job-shard-1.test.mjs test/job-shard-2.test.mjs test/job-shard-3.test.mjs`).

1. `test/job.test.mjs`: add the failing tests, placed together after the existing test "the gate fails a build note that does not prove every acceptance criterion with a committed file": one test for AC1, AC2 and AC3 in sequence; one for AC4 and AC5; one for AC6; one for AC7 (a) and (b); one for AC8 (help line); one for AC9 (reads `factory/bin/job.mjs`, counts `checkBuildNote(`); one for AC13 (a fresh job, `onMain`, then `note-check` and `gate`). All of these fail before task 3, the AC13 test at its `note-check` call. Define SPEC_A, NOTE_B and NOTE_A as constants beside them. Adding tests shifts which shard runs each later test; that is expected.
2. `factory/bin/job.mjs`: lift two private helpers out of `runGate`, placed directly above it, each with a one-line doc comment:
   ```js
   /** The branch's diff against job.baseRef at HEAD, its --name-status diff and its tracked files, read in the worktree with the gate's pinned flags. Writes nothing. */
   function branchView(job) // -> { diff, nameStatus, tracked }
   /** checkBuildNote over spec.md and build-<job.round>.md in the job folder, with view's diff and tracked files. Writes nothing. */
   function noteEvidence(job, view) // -> { note, noteText, specProblem, evidence }
   ```
   `branchView` holds exactly today's `pinned` constant, the myers `--src-prefix=a/ --dst-prefix=b/` diff of `${job.baseRef}...HEAD` through `gitTry(...).out`, the `--name-status` diff through `gitTry(...).out`, and `git(['ls-files', '-z'], wt)` split on NUL with empty names dropped, in that order. The comment above today's diff line (`// Trimmed by gitTry: read for findings and anchor names only, never for line positions (L11).`) moves with that line into `branchView`, unchanged, directly above it; `runGate` keeps no copy. `noteEvidence` reads `view.diff` and `view.tracked`, reads `spec.md` and `build-${job.round}.md` from `jobDir(job.id)` (a missing file is `null`, as runGate's `read` does), sets `note` to `build-${job.round}.md`, `specProblem` to `checkSpecCriteria(spec)`, and `evidence` to `checkBuildNote({ spec, note: noteText, files: tracked, round: job.round, diff }, cfg)`. In `runGate`, the three git lines become `const { diff, nameStatus, tracked } = branchView(job);` at the same place (after the gated sha is read, before the scan), and the four lines from `const note =` to the `checkBuildNote` call become `const { note, noteText, specProblem, evidence } = noteEvidence(job, { diff, tracked });` at the same place (after the `pr.md` block). Nothing else in `runGate` moves. Proven by AC9, AC10 and the existing gate tests.
3. `factory/bin/job.mjs`: add `commands['note-check']` directly after `commands['pr-preview']`, following the output statement under Acceptance criteria: `loadJob(_[0])`; refuse per AC7 (b) when `!job.worktree || !existsSync(job.worktree)`; read `git(['status', '--porcelain'], wt)`, `git(['rev-parse', 'HEAD'], wt)`, `branchView(job)` and `noteEvidence(job, view)`; then `say` lines (a) to (d) and `fail` with the count. It calls nothing that saves the job, rewrites its briefs, moves its stage, writes a job-folder file, records sloppy work or checks the stage. Add the help line of AC8 directly after the `pr-preview <job>` line. Proven by AC1 to AC8 and AC13.
4. `.claude/agents/factory-builder.md`: add step 6 (AC11 a); run `node factory/bin/sync-agents.mjs` (AC11 b).
5. `factory/DESIGN.md`: add the sentence of AC11 (c).
6. Lesson L43 (AC12), from the worktree, with the worktree as the factory root so the branch's files change, not the main checkout's, and with GitHub off so no ticket is touched (bash syntax):
   `FACTORY_ROOT="<worktree>" FACTORY_NO_GH=1 node factory/bin/job.mjs lesson edit L43 --text "<AC12 text>"`, then
   `FACTORY_ROOT="<worktree>" FACTORY_NO_GH=1 node factory/bin/job.mjs lesson landed L43 --check "<AC12 check text>"`.
   The AC12 text holds no backtick and no `$`, so double quotes are safe in bash. Commit `factory/memory/lessons.json` and `factory/LESSONS.md`. Never edit either by hand.
7. Run `npm test` and `npm run bench`; commit any regenerated bench files (none expected). In `pr.md`, state that no scorecard number moves and why (the Bench row under Decisions), with the before and after headline numbers.

Budget (L3): about 300 changed lines, well under `slop.maxDiffLines` (800): job.mjs about 50, tests about 150, agent file and its copy 2, DESIGN.md 1, lessons.json and LESSONS.md about 20.

## Tests that change

| Name | Where | Change |
|---|---|---|
| `commands.help` | none | `grep -n "r.job('help')" test/job.test.mjs` finds three tests: the two that split the help into lines (stats/status/last and learn lines) pin lines this job leaves in place (the new line goes after `pr-preview`, not at the end), and the third matches only the `lesson add\|seen\|edit\|draft\|landed\|file\|remove\|list` line, which this job does not touch; none changes |
| `checkBuildNote` | none | `grep -rn "checkBuildNote" test bench/cases` finds only direct calls of the core function, whose output this job leaves alone |

## Test plan

- Integration tests in the job shards (`test/job.test.mjs`) against real throwaway git repositories: AC1 to AC9 and AC13. AC1 and AC2 are the parity proof: the same job folder and HEAD go through `note-check` and then `gate`. AC13 pins where the two are allowed to differ (a moved base).
- AC10: the whole existing suite and the bench, unchanged.
- AC11 (b) and AC12's LESSONS.md: the existing agent-sync and lessons-sync tests. AC11 (a), (c) and AC12's text: a reviewer reads the diff against the quoted lines.
- AC7 (c): stated only; it is the command runner's existing catch.

## Self-check

| Criterion | Traced through | Excludes |
|---|---|---|
| AC1 | `checkBuildNote` (`./b.txt` cites `b.txt`; not in `files`, so `cited-file-missing` and status `unproven`), `renderEvidence` row format, `runGate` writes the same `renderEvidence` output | the gate's checks do not run when the evidence fails, so the evidence section is the last one in `gate-1.md` |
| AC2 | `commands.gate` passes to review; `renderEvidence` row `proven`; `## Checks` follows the evidence section, which the section cut stops at | the note's `## Probes beyond the spec` check fires only on rule anchors; the `a.txt` diff and SPEC_A name none |
| AC3 | `note-check` calls no `saveJob`, `report` or `writeJobFile`; `loadJob` in `factory/lib/env.mjs` only reads | `writeBrief` runs only from `report`, which the command never calls |
| AC4 | `checkBuildNote` returns `build-note-missing` alone when the note is null; `renderEvidence` prints the missing line instead of the table | none |
| AC5 | `checkSpecCriteria` returns the spec problem, and `checkBuildNote` returns it as the only problem with `rows: []` | the rule-anchor line prints only when the spec or diff names an anchor; here none |
| AC6 | `git ls-files -z` reads the index, so a staged `b.txt` is in `files`; `git status --porcelain` lists `A  b.txt` or `?? b.txt` | an untracked file is not in `ls-files`, so the second case adds `cited-file-missing` |
| AC7 | `loadJob` in `factory/lib/env.mjs` throws `No job matches`; the command runner's `try { commands[cmd](...) } catch (e) { fail(...) }` | `git worktree remove --force` deletes the directory, so `existsSync(job.worktree)` is false |
| AC8 | `commands.help` text; the existing test computes the column from the `queue` line (42) | none |
| AC9 | `runGate` today holds the only `checkBuildNote(` call; the import line `checkBuildNote,` has no parenthesis | none |
| AC10 | `npm test`, `npm run bench` | none |
| AC11 | `.claude/agents/factory-builder.md` "Before you hand back" steps 1 to 5; `factory/DESIGN.md` line 22; `node factory/bin/sync-agents.mjs` | none |
| AC12 | `editLessonCommand` keeps `seen` and `jobs`; `lesson landed` calls `changePromotion`; `findRoot` in `factory/lib/env.mjs` honours `FACTORY_ROOT` | `fileLessonTickets` does nothing when `FACTORY_NO_GH` is set |
| AC13 | `commands.gate` merges the moved base when `decideGateBase(facts).next === 'merge'`, before `runGate`, whose `git(['ls-files', '-z'], wt)` then lists `b.txt`; `note-check` calls only `branchView` on the unmerged worktree; the existing test 'gate: a base that moved cleanly is merged first' passes with `onMain(r, 'b.txt', ...)` and no origin | the merge runs only when the base moved without a conflict; `b.txt` touches no file the branch changed, so it merges cleanly |

## I/O trace

The gate flow as it runs today, in call order; steps marked CHANGED or ADDED are this job's.

1. `commands.gate` loads the job (stage gate), computes the base facts and, when the base moved, merges it into the worktree branch before anything below runs; it then calls `runGate(job, 'gate-<round>.md', 'Gate', ...)`. The base check calls `runGate` the same way after merging a moved base. Unchanged. A thrown error goes to the command runner's catch, which prints it and exits 1; the job stays in gate with stage, `waitingFor` and `prevStage` as they were.
2. `runGate` reads `git status --porcelain` in the worktree (dirty list) and `git rev-list --count <baseRef>..HEAD` (commits ahead). Unchanged; reads only.
3. It fetches `origin <base>` in the main checkout when an origin exists (gitTry: a failed fetch is ignored). This is the only network call; it runs before every diff below. Unchanged.
4. It reads the base sha (`rev-parse --verify <baseRef>`, which throws on failure), runs `merge-tree --write-tree HEAD <baseRef>` (exit 1 means a conflict problem), and reads the gated sha (`rev-parse HEAD`). Unchanged.
5. CHANGED: it reads the three-dot myers diff, the `--name-status` diff and `git ls-files -z` in the worktree, now through `branchView(job)`; same commands, same flags, same order, same position (after step 4, before step 6). A failed diff gives empty text (gitTry); a failed `ls-files` throws as in step 1.
6. It scans the diff, reads the branch's config and checks, and renders the findings sections. Unchanged.
7. It reads `pr.md` from the job folder and validates it. Unchanged.
8. CHANGED: it reads `spec.md` and `build-<round>.md` from the job folder and runs the spec and build-note checks, now through `noteEvidence(job, { diff, tracked })`; it then pushes the evidence section and the spec or note problem line exactly as today. Reads only.
9. When there is no problem so far, it runs the checks and writes each failed check's log into the job folder. Unchanged.
10. It writes `gate-<round>.md` into the job folder, then computes the record, the run claims and the citations from the note text and tracked files, and returns. It makes no transition; `commands.gate` then moves the job to review on a pass, stops it for a human on a spec problem, or sends it back to build on a failure, as today. No push happens anywhere in this flow.
11. ADDED, outside the gate: `note-check <job>` loads `job.json`, reads `git status --porcelain` and `rev-parse HEAD` in the worktree, then `branchView(job)` and `noteEvidence(job, view)`, prints, and exits. It never fetches, merges or pushes, writes no file, and leaves stage, `waitingFor` and `prevStage` untouched. Its failures exit 1 through the command runner's catch (AC7). Because it skips step 1's base merge and step 3's fetch, when the base moved its tracked file list (step 5's `ls-files`) lacks what the base added and still holds what the base deleted, and its diff can name other rule anchors than the gate's; AC13 pins the first difference.

## Assumptions

- Design open question 1 (bench): no bench case; `pr.md` states the unchanged numbers and the reason (Decisions, Bench row). Open question 2: `lesson landed L43` is recorded in this branch. Open question 3: a dirty worktree counts as a problem (AC6).
- Spec check round 1, all five recommended answers adopted: the Fetch row and I/O trace step 11 name both effects of skipping the base merge, and AC13 pins the tracked-file one (gap 1); AC1 asserts the header line and AC7 asserts the whole joined output (gap 2); AC6 states the `git reset -q -- b.txt` step (gap 3); Plan step 2 moves the L11 comment into `branchView` (gap 4); the L37 note and the `commands.help` row are corrected (gap 5). No warning line for a moved base is added: the gate still decides.
- `findRoot` in `factory/lib/env.mjs` resolves the main checkout from any worktree, so the design's "through the worktree's own job.mjs" would write the main checkout's `lessons.json`. Plan step 6 sets `FACTORY_ROOT` to the worktree to write the branch's copy, and `FACTORY_NO_GH=1` so `lesson landed` files or edits no ticket. The tracker ticket #217 is closed by the pull request, not by the lesson command.
- L43's new text drops the design's backticks around the command (lessons are plain text, and backticks inside double quotes run a command in bash). Otherwise it is the design's text.
- The success line (d) and the exact ERROR wording are this spec's; the design gave the ERROR text, which is kept word for word.
- `note-check` is accepted in any stage, including terminal ones while the worktree still exists.
- No new regex, no new reader of factory Markdown, no change to a rule that skips a human, a reviewer or a stage, so no Boundary probes section and no `probes.anchors` entry.
- Lessons waiting for a check, met here: L3 (budget in Plan), L30 (no new regex), L37 (the backslash escapes, `'v1\n'` in the Fixtures paragraph and `'b\n'` in AC13, and the escaped pipes in the `commands.help` row of Tests that change, were grepped for after writing and are intact), L41 (AC7's ordered refusals, its git-failure row, and the output statement's count rule for dirty plus problems), L43 (this job), L51 (AC11 gives each changed doc line; Out of scope lists the files grepped), L52 (AC6: index versus HEAD disagree; AC13: note-check versus the gate on a moved base, both values stated), L61 (no agent text describes a reader's refusals), L70 and L94 (no Boundary probes, no bench case), L104 (fixtures written in full above), L106 (new doc comments given in Plan step 2; `runGate`'s comment does not describe input gathering and stays), L107 (the printed list is `renderEvidence`'s, unchanged; the count rule is stated once), L116 (the output format is stated once and cited), L117 (for reviewers, not this spec).
