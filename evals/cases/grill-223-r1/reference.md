# Spec check, round 1: REVISE

## Verdict
The spec is close to buildable: every placement anchor, count and test pin it names checks out against the code. Two small gaps remain, both closable without a human: the last clause of RULE states a harness behaviour that lesson L54 says agent text must not rely on, and AC6's by-hand check uses a scratch copy the test can never read.

## Questions for a human
None.

## Gaps the spec writer should close
- **Gap:** RULE's closing clause, "and it runs on until someone stops it by hand", is a claim about what the harness does with a leftover background command, not a consequence that holds in every harness. Some harnesses may end an agent's background commands when it hands back. Lesson L54 asks agent text to give "a reason that holds in every harness: state the consequence ... rather than a claim about what the harness reports", and the spec's own Decisions row "Reason given" says RULE follows L54. The clause contradicts that row.
  **Answer:** End RULE on a consequence that is true wherever the agent runs, for example: "Before you hand back with your final `RESULT:` line, stop or wait for every background command you started, and never hand back while one is still running: once you have handed back, nobody acts on its result, and nobody is left to stop it." Change the RULE text block, the AC5 constant (which is copied from it) and nothing else. The test's harness-neutrality guard list stays as it is.
  **Evidence:** lesson L54 in `brief-grill.md`; the spec's Decisions row "Reason given"; the issue asks for the rule to be "harness-neutral, as CLAUDE.md requires".
  **Needs a human:** no
- **Gap:** AC6 says to show the twice-case by adding RULE twice "to one file in a scratch copy, run the test". The AC5 test reads `.claude/agents/` and `.github/agents/` relative to `import.meta.url` of `test/core.test.mjs` (the same way the existing skills test builds `new URL('../.claude/agents/', import.meta.url)`), so a copy outside the worktree is never read and the check cannot show what AC6 says it shows.
  **Answer:** AC6 and Plan step 5 should say: in the worktree, add a second copy of RULE to one source file (for example `.claude/agents/factory-scout.md`), run `node --test test/core.test.mjs`, see that file's name in the `wrong` list, then restore the file with `git checkout -- .claude/agents/factory-scout.md` before the sync step or after it, and record the output in the build note. Nothing of the trial is committed.
  **Evidence:** `test/core.test.mjs` line 611 reads the agents folder through `new URL('../.claude/agents/', import.meta.url)`; the spec's AC5 lists the folders the same way.
  **Needs a human:** no

## Claims checked
- 18 agent files: `ls .claude/agents` in the worktree lists exactly the 18 the spec names. None mentions background commands except `factory-builder.md` lines 67 and 80.
- AC2 anchors: approver, builder, decompose, design, grill, scout and spec each have exactly one line starting `Finish with exactly one line`, and it is the last line of the file. Intake has `Then finish with exactly one line` at line 69 with a blank line before it. Retro has `You run unattended: never ask a question.` as a one-line paragraph at line 12 and `RESULT:` on lines 31, 38 and 78, as the Self-check row says. All nine reviewer files have `First read` followed by `factory/REVIEW_CONTRACT.md` at line 10, followed by a blank line and `## Your angle`.
- The reviewers' final `RESULT:` line: `factory/REVIEW_CONTRACT.md` line 85 holds `RESULT: verdict=<pass|fail> summary="<one line>"`, so the wording "your final `RESULT:` line" is accurate for reviewers.
- No test pins the anchor lines: a grep of `test/`, `bench/` and `factory/` for `Finish with exactly one line`, `Then finish with`, `You run unattended` and the `First read` line finds nothing. Neither of the grill template tests (`test/core.test.mjs` lines 7429 and 11037) is affected, since their regex takes the fenced markdown block and RULE goes after it. The builder pin at line 9074 uses `includes` on step 1 and step 4 and `!includes('run_in_background')`, and RULE contains neither.
- `skillsNamedIn` reads only lower-case backticked names inside a "## Skills" section. RULE's one code span is `RESULT:`, and in retro it goes before the `## Skills` heading anyway.
- `toCopilot` in `factory/bin/sync-agents.mjs` normalises CRLF to LF and keeps the body unchanged, and `.gitattributes` pins `.github/agents/factory-*.agent.md` to LF (`test/bench.test.mjs` line 409). The source files are LF in the index and CRLF in the working tree through `core.autocrlf=true`, so `git diff --numstat` shows `2	0` whichever line ending the builder writes, as long as it matches the file's.
- The fast-lane `exclude` list in `factory/lib/core.mjs` (line 78) covers `**/agents/**`. No slop or scan rule targets agent prose, so RULE trips no gate rule.
- Builder note: the `/^factory-.*\.md$/` filter in AC5 matches the copies' `.agent.md` names too, so the two listings must stay separate (one per folder, each with its own regex), as AC5 already says.

## Lessons waiting for a check
| Lesson | Result | Reason |
|---|---|---|
| L26 | not applicable | The spec posts nothing to a split ticket, and the only PR body content is the reason no scorecard number moves, which names no local path. |
| L30 | not applicable | The spec adds no regex to scanDiff or SCAN_PATTERNS; the only regexes are file-name filters in a test. |
| L37 | met | RULE holds no backslash escape, only two literal backticks, and Plan step 4 asks the builder to grep the files after writing to confirm they survived. |
| L41 | not applicable | The spec has no decision table classifying inputs; it inserts one fixed sentence into a fixed list of files. |
| L43 | met | The spec asks for the by-hand check and the numstat output in the build note, and it adds no Evidence cell that cites a folder or a temp path. |
| L52 | not applicable | The spec does not choose one computing method over a near alternative; it adds a text line and a presence test. |
| L61 | not applicable | RULE describes no reader that refuses or holds input, so there is no constant whose full set must be listed. |
| L70 | not applicable | The spec has no Boundary probes section and touches no probes anchor or core.mjs rule. |
| L94 | not applicable | No bench case is added, and AC8 explains why under the bench rule in CLAUDE.md. |
