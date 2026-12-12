# Spec: Agents must not leave background shells running when they hand back

## Goal

Four stage agents on the 2026-12-07 run (the builders of #93 round 2 and #189, the spec writers of #199 and #191) finished their work but handed back with a background command still running, so the harness showed them as waiting for hours and the orchestrator had to stop each one by hand. The cause is a missing instruction: no agent file tells an agent to stop or wait for its own background commands before it hands back (only `factory-builder.md` forbids starting tests and `checks.mjs` in the background). This job adds one sentence, word for word the same, to all 18 `.claude/agents/factory-*.md` files, regenerates the Copilot copies, and adds a test that fails, naming the file, when any agent file lacks it. The test is the regression test: it fails on today's tree for all 18 files.

## Decisions that are hard to reverse

None is expensive to reverse; these are the choices a reviewer should see.

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Where the rule lives | The same sentence repeated in each of the 18 agent files, pinned identical by one test | A shared include step in `sync-agents.mjs` | There is no shared section today and each agent file is self-contained; an include mechanism is a design change the intake ruled out of scope. |
| Wording anchor | "Before you hand back with your final `RESULT:` line" | "Before the final `RESULT:` line" alone | Every agent ends with a `RESULT:` line (the nine reviewers through the review contract they are told to read), but "hand back" is the act that strands the shell, and it reads correctly in every harness. |
| Reason given | A consequence: nobody acts on the result or stops it | A claim about what the harness shows ("waiting on 1 shell") | Lesson L54: agent text gives a reason that holds in every harness. |
| Scope of "background command" | Every background command the agent started | Only test runs | The four incidents were not all test runs; the builder's narrower existing rule stays as it is and is consistent with the broader one. |

The exact sentence (one line, no line break, the only backticks are the two around `RESULT:`):

```text
Before you hand back with your final `RESULT:` line, stop or wait for every background command you started, and never hand back while one is still running: once you have handed back, nobody acts on its result or stops it, and it runs on until someone stops it by hand.
```

Call it RULE below. It names no tool, flag or harness feature, as CLAUDE.md requires.

## Acceptance criteria

- [ ] AC1: Each of the 18 files `.claude/agents/factory-*.md` (approver, builder, decompose, design, grill, intake, retro, scout, spec, and the nine `factory-reviewer-*.md`) holds RULE exactly once as a whole line: splitting the file on `/\r?\n/` gives exactly one line equal to RULE. The line before it and the line after it are blank (RULE is its own paragraph). Today 0 of 18 files hold it.
- [ ] AC2: RULE sits where the agent finishes, per file:
  - approver, builder, decompose, design, grill, scout, spec: directly before the file's last line, which starts `Finish with exactly one line`.
  - intake: directly before the line that starts `Then finish with exactly one line`.
  - retro: directly after the paragraph that starts `You run unattended: never ask a question.` (near the top), because retro has three `RESULT:` lines across two modes and a single place before any one of them would cover only that mode.
  - each of the nine reviewers: directly after the paragraph that starts `First read` (the one that sends the reviewer to the review contract), because reviewer files have no `RESULT:` line of their own.
- [ ] AC3: No other line of any agent file changes. `git diff --numstat` against the base shows `2	0` (two lines added, none removed: RULE and one blank line) for each of the 18 `.claude/agents/factory-*.md` files.
- [ ] AC4: The Copilot copies are regenerated with `node factory/bin/sync-agents.mjs`, not by hand: `node factory/bin/sync-agents.mjs --check` exits 0, each of the 18 `.github/agents/factory-*.agent.md` files holds RULE exactly once as a whole line, and each shows `2	0` in `git diff --numstat`. They keep LF line endings (the existing pin in `test/bench.test.mjs` passes).
- [ ] AC5: A new test in `test/core.test.mjs`, placed after the test `skills: every skill an agent or a playbook names is installed by the factory, or declared optional`, named `agents: every stage agent stops or waits for its background commands before it hands back (#223)`:
  - holds RULE as a constant, written in a single-quoted JavaScript string (the backticks are literal characters, no escapes);
  - lists `.claude/agents/` with `readdirSync`, keeps names matching `/^factory-.*\.md$/`, and asserts at least 18 were found (so an empty listing cannot pass);
  - lists `.github/agents/` the same way with `/^factory-.*\.agent\.md$/`, and asserts at least 18 were found;
  - for every listed file counts the lines (split on `/\r?\n/`) equal to RULE, collects the names of files whose count is not exactly 1, and asserts `assert.deepEqual(wrong, [])`, so a failure prints each offending file name;
  - asserts RULE contains none of `run_in_background`, `Bash`, `KillShell`, `TaskStop`, `TaskOutput`, `Monitor`, `SubagentHandback`, `Agent tool` (harness neutrality guard for later edits).
- [ ] AC6: Run on today's tree (before the agent files change), the AC5 test fails and its `wrong` list holds all 36 file names (18 sources and 18 copies). After the change it passes. A file holding RULE twice also fails (count 2), shown by the builder by hand once (add RULE twice to one file in a scratch copy, run the test, see that file named, revert) and recorded in the build note.
- [ ] AC7: The builder's existing paragraphs are untouched: the test `the builder waits for its tests and checks to finish, runs only the tests that cover each task, and never starts them in the background (#91, #228)` in `test/core.test.mjs` passes without being edited, and `factory-builder.md` still does not contain `run_in_background`.
- [ ] AC8: `npm test` passes. No file under `bench/` changes, and the pull request description says why no scorecard number moves: agent instruction text is not the gate, the routing of jobs, the approval rules or the briefs that CLAUDE.md's bench rule covers.

## Out of scope

- A shared include mechanism for agent files.
- The orchestrator's own background commands (`merge`, the dashboard) in `.claude/skills/factory/SKILL.md`: they are deliberate, and the skill is not a stage agent.
- Any code that detects, reports or kills leftover background commands. The harness owns them; the factory can only instruct. The test proves the text is present, not that agents obey it.
- `factory/REVIEW_CONTRACT.md`: the rule goes into the nine reviewer agent files, as the intake scoped, not into the contract.
- `factory/DESIGN.md`, `AGENTS.md`, `CLAUDE.md`, `README.md`: unchanged (see Assumptions).
- Reproducing the four incidents: they are harness behaviour from one run and cannot be replayed from code.

## Plan

1. Write the AC5 test in `test/core.test.mjs` after the `skills: every skill an agent or a playbook names...` test (it already imports `readdirSync` and `readFileSync`). Run `node --test test/core.test.mjs` and see it fail with all 36 names (AC6).
2. Add RULE, plus one blank line, to each of the 18 `.claude/agents/factory-*.md` files at the place AC2 gives. Copy RULE from the test constant so the two cannot drift. Keep each file's existing line endings.
3. Run `node factory/bin/sync-agents.mjs` to regenerate `.github/agents/factory-*.agent.md` (AC4). Do not edit those copies by hand.
4. Check `git diff --numstat`: 36 files at `2	0` plus `test/core.test.mjs` (AC3, AC4). Grep each agent file for the line to confirm the backticks around `RESULT:` survived the write (lesson L37: a tool can rewrite characters when writing a file).
5. Run `node --test test/core.test.mjs` (AC5, AC7), then `npm test` (AC8). Do the twice-check of AC6 by hand on a scratch copy and revert it.
6. In `pr.md`, state that no scorecard number moves and why (AC8), and that the change is under `.claude/` so it goes to a human.

## Tests that change

| Name | Where | Change |
|---|---|---|
| `factory-builder.md` step 1 and step 4 pins | none | `grep -n "agents/factory" test/core.test.mjs test/job.test.mjs test/bench.test.mjs` finds pins on the builder's step 1 and step 4, the grill's template and phrases, and the "Product charter" mentions; RULE changes none of those lines, so no assertion changes. Only the new AC5 test is added. |

## Test plan

- AC1, AC4 (copies hold RULE), AC5, AC6: the new unit test in `test/core.test.mjs`.
- AC4 (sync and line endings): the existing `the Copilot agent copies are in sync with the Claude agents` test in `test/job.test.mjs` and the LF pin in `test/bench.test.mjs`.
- AC7: the existing builder test in `test/core.test.mjs`, unedited.
- AC2, AC3: reviewers read the diff; `git diff --numstat` output in the build note.
- AC6 twice-case and AC8: by hand, recorded in the build note; `npm test` output.

## Self-check

| Criterion | Traced through | Excludes |
|---|---|---|
| AC1 | `ls .claude/agents` lists 18 `factory-*.md` files; `grep -c` of RULE gives 0 in each today | none: the glob has no other files to skip |
| AC2 | `tail` of each file: seven end with `Finish with exactly one line`, intake ends with `Then finish with exactly one line` and a code block, retro has three `RESULT:` lines (lines 31, 38, 78); `grep -n "First read .factory/REVIEW_CONTRACT.md"` matches all nine reviewer files | none |
| AC3 | `git diff --numstat`: inserting RULE and one blank line adds 2 lines and removes 0 | none |
| AC4 | `toCopilot` in `factory/bin/sync-agents.mjs` keeps the body after the frontmatter unchanged and joins with LF, so RULE carries over as one line | `sync-agents.mjs` copies only names starting `factory-` and ending `.md` |
| AC5 | `skillsNamedIn` in `test/core.test.mjs` reads backticked lowercase names in a "## Skills" section; RULE's only code span is upper-case `RESULT:`, so it adds no skill name even where it would sit near that section | the `/^factory-.*\.md$/` filter skips any non-agent file in the folder |
| AC6 | the AC5 test's `wrong` list on the unfixed tree: 18 sources plus 18 copies, none holding RULE | none |
| AC7 | the builder test at about line 9074 of `test/core.test.mjs` pins step 1 and step 4 with `includes`; RULE goes before the last line, after both, and contains no `run_in_background` | none |
| AC8 | the bench rule in `CLAUDE.md` names gate, routing, approval rules and briefs; `renderBriefs` in `factory/lib/core.mjs` does not read agent files | none |

## Assumptions

- The reviewer files' "First read `factory/REVIEW_CONTRACT.md`..." paragraph is the placement anchor; the contract itself ends reviewers with `RESULT: verdict=...`, so "your final `RESULT:` line" is true for reviewers too.
- Retro's placement near the top (AC2) is chosen because a rule placed before one of its three `RESULT:` lines would sit inside one mode only.
- `factory/DESIGN.md` gets no line: the change adds an instruction and makes no existing statement in it false. The intake left this to judgment; this spec settles it as no change.
- The rule is consistent with the builder's existing "Never start a test run or `node factory/bin/checks.mjs` as a background task": that rule forbids starting those in the background at all; RULE covers anything else an agent did start in the background.
- The test sits in `test/core.test.mjs` beside the existing agent-file tests, although that file is mostly pure-logic tests, because the intake put it there and similar agent-text tests already live in it.
- No bench case is added (AC8); the reviewers judge that against CLAUDE.md's bench rule.
