# Design: [E9.7] Promote L43: give the builder the gate's build-note check as a command

## Where this lives

- `factory/lib/core.mjs` (unchanged): `checkSpecCriteria(spec)`, `checkBuildNote({ spec, note, files, round, diff }, cfg)` and `renderEvidence(evidence, round)`. Pure; they decide what a build note must hold and render the gate file's `## Acceptance criteria evidence` section. Their rules do not change in this job.
- `factory/bin/job.mjs` (changed): `runGate(job, file, title, opts)` (line 1130) is today the only place that gathers the note's inputs from the job folder and the worktree and calls `checkBuildNote`. It is called by `commands.gate` (line 1611) and by the base check (line 1943). Commands such as `pr-preview` (line 2413) are read-only views over a job.
- `.claude/agents/factory-builder.md` (changed) and its generated copy `.github/agents/factory-builder.agent.md`.
- `factory/DESIGN.md` (changed): the automated-checks paragraph (line 22) that names `checkBuildNote`.
- `factory/memory/lessons.json` / `factory/LESSONS.md` (changed only through `job.mjs lesson`).

```
runGate ───────┐                         ┌── scanDiff / citations (use diff, nameStatus, tracked)
               ├─> branchView(job) ──────┤
note-check ────┘   (diff, nameStatus,    └── noteEvidence(job, view) ──> checkBuildNote (core.mjs)
                    tracked)                   (spec, build-<round>.md)    renderEvidence  (core.mjs)
```

## The design

No new module. Two private helpers are lifted out of `runGate` in `factory/bin/job.mjs`, and one new read-only command calls them.

### Helper 1: the branch as the gate sees it

```js
/** The branch's diff against job.baseRef at HEAD and its tracked files, read with the gate's pinned flags. Writes nothing. */
function branchView(job) // -> { diff: string, nameStatus: string, tracked: string[] }
```

Exactly the three lines `runGate` has today (`pinned = ['--no-color', '--no-ext-diff', '-M']`; the myers `--src-prefix=a/ --dst-prefix=b/` diff of `${job.baseRef}...HEAD` through `gitTry(...).out`; the `--name-status` diff; `git ls-files -z` split on NUL), run in `job.worktree`. It does not fetch and does not run `merge-tree`: `runGate` keeps those steps before its call, in the same order as now.

### Helper 2: the note's evidence

```js
/** checkBuildNote over spec.md and build-<job.round>.md in the job folder, with view's diff and tracked files. Writes nothing. */
function noteEvidence(job, { diff, tracked }) // -> { note: string /* 'build-<round>.md' */, noteText: string|null, specProblem: object|null, evidence: ReturnType<checkBuildNote> }
```

It reads `spec.md` and `build-${job.round}.md` from `jobDir(job.id)` (missing file -> `null`, as `read()` does now), computes `checkSpecCriteria(spec)`, and calls `checkBuildNote({ spec, note: noteText, files: tracked, round: job.round, diff }, cfg)` with the module's `cfg`. The `checkBuildNote` call exists in exactly one place after this change.

`runGate` then reads, in place of today's lines 1146-1150 and 1171-1175:

```js
const { diff, nameStatus, tracked } = branchView(job);
...
const { note, noteText, specProblem, evidence } = noteEvidence(job, { diff, tracked });
```

Everything else in `runGate` (the `pr.md` read, the `problems`/`sections` pushes, `runClaims` and `citations` using `noteText` and `tracked`, the returned object) stays as it is. The gate file, `job.json` and the return value are byte-for-byte what they were for the same inputs.

### The command

```
node factory/bin/job.mjs note-check <job>
```

`commands['note-check'] = ({ _ }) => { ... }`, placed next to `commands['pr-preview']`, and a line in `commands.help`:

```
  note-check <job>                        Check build-<round>.md as the gate will, against the worktree's HEAD; exits 1 on any problem
```

Behaviour:

1. `loadJob(_[0])`. If the job has no `worktree` or it does not exist on disk, `fail("Job <id> has no worktree, so there is no build to check.")` (exit 1).
2. Dirty worktree (`git status --porcelain` non-empty): one problem line, `Uncommitted changes in the worktree. Commit everything, then run note-check again: the gate reads HEAD and fails a dirty worktree.` This is counted as a problem (exit 1) because `git ls-files` reads the index, so a staged-but-uncommitted cited file would otherwise pass here and still fail the gate.
3. `view = branchView(job)`, `{ evidence } = noteEvidence(job, view)`.
4. Prints to stdout, via `say`: a first line `note-check <id>: build-<round>.md against <baseRef>...HEAD (<HEAD sha, 7 chars>)`, then the dirty-worktree line if any, then `renderEvidence(evidence, job.round)`: the same `## Acceptance criteria evidence` section, table, rule-anchor line and problem list the gate writes into `gate-<round>.md`. When the spec itself has no criteria or is missing, `checkBuildNote` already returns `checkSpecCriteria`'s problem as its only problem, so it is printed there; no separate spec branch is needed.
5. Exit: if `evidence.problems.length > 0` or the worktree is dirty, `fail("build-<round>.md has <n> problem(s), listed above. Fix them, commit, and run note-check again.")` (exit 1); otherwise exit 0 after the report.

It writes no file, no `job.json`, makes no `transition`, takes no network call, and is accepted in any stage (a human can run it on a blocked job too). It does not refuse when there are no commits ahead: the evidence check is still meaningful, and "nothing was built" is the gate's call.

### Builder agent

In `.claude/agents/factory-builder.md`, "Before you hand back" step 5 ("Commit, then write your notes.") becomes two steps:

5. Commit, then write your notes.
6. Run `node factory/bin/job.mjs note-check <job id>` and fix every problem it lists (commit again if a fix touches the worktree), until it exits 0. It reads your committed HEAD, so run it after the commit.

Then `node factory/bin/sync-agents.mjs`.

### DESIGN.md

In the automated-checks paragraph, after "(`checkBuildNote` in `core.mjs`)", add that the builder runs the same check before handing back with `job.mjs note-check <job>`, which gathers its inputs through the same helpers as the gate and writes nothing.

### L43

Through the worktree's own `node factory/bin/job.mjs lesson edit L43 --text "..."` (so the change lands in this branch's `lessons.json`, not the main checkout's uncommitted one). Proposed text, keeping the two parts the command does not cover:

> In build-N.md, cite each criterion's evidence as a committed file path (src/x.ts), never a folder, temp path, <worktree> placeholder or URL, or write 'Verified by hand: <how>'; include the 'Probes beyond the spec' table. After committing, run `node factory/bin/job.mjs note-check <job>` and fix what it lists (jobs 101, 148, 192).

Then, in the same branch, `lesson landed L43 --check "node factory/bin/job.mjs note-check <job> (factory/bin/job.mjs), run by the builder before hand-back (.claude/agents/factory-builder.md)"`. Recording it on the branch is correct timing: the check reaches the default branch in the same merge as the record. `factory/LESSONS.md` regenerates from it.

## Decisions

| Decision | Chosen | Alternative | Why | Cost to reverse |
|---|---|---|---|---|
| Where the shared input code lives | Two private helpers in `job.mjs` (`branchView`, `noteEvidence`), both called by `runGate` and `note-check` | One helper that returns only `{ spec, noteText, tracked, diff }`, with each caller calling `checkBuildNote` itself | The drift risk is not only in the inputs but in the call (round, cfg). Sharing the call too leaves one `checkBuildNote` call site. Splitting the git reads from the note reads lets `runGate` keep using `diff`, `nameStatus` and `tracked` for the scan and citations without reading git twice | Low: private functions in one file |
| What the command prints | `renderEvidence`'s section, the gate file's own text | A new flat list of `problem.message` lines | The builder sees exactly what the gate would write, table included, so "same problems the gate lists" is testable by string comparison and no second renderer can drift | Low |
| Fetch before diffing | No fetch | Fetch `origin <base>` like `runGate` | Read-only, offline, fast. Without a fetch the three-dot diff's merge base can be older, which only changes the diff's added lines when the base moved and the gate merges it first; that affects rule-anchor detection only, and the gate still runs its own check | Low |
| Dirty worktree | A problem, exit 1 | Ignore it (intake's literal scope: only `checkBuildNote` problems) | `ls-files` reads the index, so a staged, uncommitted cited file would pass here and fail the gate; the command exists to predict the gate | Low |
| Where the builder runs it | New step 6 after "Commit, then write your notes" | Next to the `pr-preview` line at the end of Output | The step must follow the commit and the note; "Before you hand back" is the ordered list the builder walks | Low |
| Automatic run at hand-off | Not done (intake: out of scope) | `job.mjs` refusing a build hand-off with a bad note | Not asked for; a refusal changes the state machine | n/a |

## What must stay true

- `runGate` behaviour is unchanged: same git commands with the same flags in the same order relative to the fetch and merge-tree, same gate file text, same `job.json` fields, same return value, for both callers (gate and base check). All four `job.test.mjs` shards must pass unchanged.
- `checkBuildNote`, `checkSpecCriteria` and `renderEvidence` do not change.
- `job.mjs` stays the only writer of job state; `note-check` writes nothing anywhere (no `job.json`, no job-folder file, no worktree file, no lessons).
- Exactly one `checkBuildNote` call site in `factory/bin/job.mjs` after the change (a test or reviewer can grep for it).
- New: for the same job folder and worktree HEAD (with the base not moved), `note-check`'s evidence section equals the `## Acceptance criteria evidence` section of the `gate-<round>.md` the gate writes, and its exit code is 1 exactly when that section lists a problem (or the worktree is dirty).
- Git calls use `execFileSync` argument arrays through the existing `git`/`gitTry` helpers (Windows, macOS, Linux).
- Lesson changes go only through `job.mjs lesson`; `.github/agents/factory-builder.agent.md` only through `sync-agents.mjs`.

## Failure and existing data

- Unknown job id: `loadJob` fails as every other command does.
- No worktree, or a deleted one: exit 1 with a one-line message; nothing is read or written.
- `spec.md` missing or without criteria: printed as the one problem (as in the gate), exit 1.
- `build-<round>.md` missing: printed as `build-note-missing`, exit 1. This is the expected result if the builder runs it before writing the note.
- `baseRef` unknown locally: `gitTry` returns empty output, as in the gate; the diff is empty, so only rule anchors from the diff are lost. The note's citations are still checked against `tracked`.
- Existing jobs and data: nothing migrates. Jobs already past build are unaffected; jobs in build pick up the new builder step on their next builder run. Gate files already written are not touched.
- L43's new text reaches only briefs rendered after the merge; jobs already planned keep their frozen lesson set and still answer L43 in their spec check, as `lesson landed` says.

## Bench rule

`runGate`'s decisions and records do not change, so no gate number can move; L43's text changes the builder brief. Running `npm run bench` should leave `bench/SCORECARD.md` and `bench/scorecard.json` unchanged (commit them if they regenerate). The builder states in `pr.md` that no scorecard number moves and why: the change adds a read-only command and moves code inside `runGate` without changing any outcome, and the brief change is a lesson's wording, which no bench probe measures. Adding a bench case is not proposed because `bench/adapter.mjs` reaches `checkBuildNote` directly and has no seam over `job.mjs` commands; the parity test in the job shards is what pins this change.

## Open questions

1. Does the CLAUDE.md bench rule ("a change to the gate ... or briefs must move a scorecard number or add a case") require a bench case here? I would choose no: state the unchanged before/after numbers in `pr.md` with the reason above. The parity test in `job.test.mjs` is the measurement that matters for this change.
2. Should `lesson landed L43` be recorded in this branch, or after merge as the intake says ("once it is on the default branch")? I would record it in this branch: `lessons.json` is tracked, so the record and the check reach the default branch in the same merge, and nobody has to remember a follow-up step.
3. Should a dirty worktree count as a problem (exit 1)? I would choose yes, for the index-versus-HEAD reason above; it is a one-line addition outside `checkBuildNote` and changes no gate rule.
