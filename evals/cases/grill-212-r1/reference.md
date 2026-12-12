# Spec check, round 1: REVISE

## Verdict
The spec is sound and its claims about the agent file, the tests and job 148 hold against the code. One gap remains: the table of what reaches the public pull request body (lesson L26) covers only part of `pr.md` and leaves out the build note, which the factory also posts verbatim.

## Questions for a human
None.

## Gaps the spec writer should close
- **Gap:** AC9's field table does not cover the whole pull request body. It lists What, Why, How and Diagrams of `pr.md`, but not its `## Summary` and `## Tests` sections (both required by `PR_SECTIONS` in `factory/lib/core.mjs`), and it leaves out the other text the factory posts verbatim: `build-<round>.md` is folded into the body as "Builder notes", and `design.md` and the spec are folded too. The build note is where this job's by-hand evidence goes (AC4 `git diff --stat`, AC7 classification, AC8 `git diff --name-only`), so a builder pasting command output or a worktree path into it puts a local path in a public body, which is the very defect this job makes the privacy reviewer fail.
  **Answer:** Extend the AC9 table to one row per part of the posted body: each of the seven `PR_SECTIONS` headings of `pr.md` (Summary, What, Why, How, Component diagram, Sequence diagram, Tests) with its source, plus rows for the folded `build-<round>.md` (source: the builder's evidence for AC4, AC7, AC8; paths repository-relative only, command output quoted without absolute paths, job 148's review cited as `factory/jobs/148-e8-1-measure-spend-properly-token-kinds/review-1-privacy.md`) and the folded spec (this file, already path-free). Every row says "Local path allowed: no". Add to AC7 or the Test plan that the build note holds no absolute path or home-folder name.
  **Evidence:** `factory/bin/job.mjs` around line 1628 assembles the body as `finishPrDescription(read('pr.md'))`, checks and reviews, then `fold('Builder notes', ...)` reading `build-<round>.md`, `fold('Design', ...)` and `fold('Spec', spec)`; `factory/lib/core.mjs` line 4267 defines `PR_SECTIONS` as Summary, What, Why, How, Component diagram, Sequence diagram, Tests. Lesson L26 asks for every field of the PR body with its source in one table.
  **Needs a human:** no

## Claims checked
- `.claude/agents/factory-reviewer-privacy.md` in the worktree: line 21 is the `- **Where it flows.**` bullet and line 22 the `- **Third parties.**` bullet, adjacent as the AC1 self-check row says. Line 28 holds the old fail sentence word for word, and line 30 the old pass sentence, as AC2 and AC3 quote them. Held.
- The old AC2 and AC3 lines are not substrings of their replacements (the new AC2 line replaces the full stop after "feature needs" with a comma; the new AC3 line inserts a clause after "at all"), so the AC6 absence check and the AC4 diff count of 6 added and 2 removed are consistent. Held.
- `grep -rn "reviewer-privacy" test bench/cases factory/bin factory/lib` finds nothing, so the `## Tests that change` row of none is right; `test/job.test.mjs` line 2786 is the Copilot sync test, and `factory/bin/sync-agents.mjs` supports `--check`. Held.
- The carriage-return removal the AC6 test copies is in the `factory-grill.md answers every earlier item first` test (`test/core.test.mjs` line 11056); the builder-text pin test is at line 9091. Held.
- Job 148 `review-1-privacy.md` (main checkout) is `PASS` with `Findings` empty and three Minor items: the transcript path echoed to stderr by `fail`, `message.id`, `timestamp` and `model` stored after a `typeof string` check only, and ids from the transcript file name. AC7's classification of items 1 and 2 under rows 2 and 7 matches the text, and item 3 is correctly left out. Held.
- `.claude/agents/factory-approver.md` holds "No reviewer passed while listing something in "Minor" that is not minor." and stays true. `factory/DESIGN.md` and `README.md` have no line describing the privacy reviewer's severities. Lesson L51 does not apply because no `job.mjs` command changes. Held.
- The spec names `decideApproval` and `decideApprover` only under `## Out of scope`, which `specAnchors` in `factory/lib/core.mjs` exempts, so no Boundary probes are required and step 7 does not apply.
- The spec holds no backslash at all (`grep -nF` for a backslash finds nothing), so lesson L37 has nothing to lose.
- Note for the builder: in the AC1 block, the last line ("When one value is both ...") is indented two spaces after a nested bullet, so a CommonMark renderer reads it as a lazy continuation of the second inner bullet. Agents read the raw text, where its meaning is clear; the spec fixes the text exactly, so write it as given.
- Note for the builder: the privacy reviewer runs only on jobs intake flags as touching personal or stored data, so a path leak in a job without that surface is not reached by this rule. The issue asks only for the instruction, and the spec keeps that scope.
- Accepted limit (not a gap): merging closes issue #212 through the factory's automatic closing line although part 1 is not built. The spec records this as an assumption and `pr.md` says part 1 was dropped; the human approves the pull request anyway because the change is under `.claude/`, and reopening an issue is cheap.

## Lessons waiting for a check
| Lesson | Result | Reason |
|---|---|---|
| L3 | met | The Plan budgets about 28 changed lines counted as added plus removed, including the generated Copilot copy, far under the 800 line target. |
| L26 | gap | The AC9 table lists only some pr.md sections and omits the folded build note, which carries by-hand evidence into the public body verbatim. |
| L30 | not applicable | No scan regex in factory/lib/core.mjs is added or changed; the job touches an agent file and one test only. |
| L37 | met | The spec contains no backslash escapes, and the test removes carriage returns with a regular expression written in the test file. |
| L41 | met | The decision table in Decisions is ordered with first match wins, has a row for both cases at once and a row for when the reviewer cannot tell. |
| L43 | met | AC7 asks the build note to record the classification as Verified by hand, quoting the matching sentence, rather than citing a folder or temp path. |
| L51 | not applicable | No job.mjs command changes what it refuses or writes; the spec checked the approver, design and readme lines that mention reviewers. |
| L52 | not applicable | The spec picks no method over a near alternative in code; it changes reviewer wording, which no fixture of two methods can separate. |
| L61 | not applicable | The new agent text describes what the privacy reviewer fails, not what a code reader refuses, so there is no code constant to list in full. |
| L70 | not applicable | The spec has no Boundary probes section and names no skip anchor outside its exempt Out of scope section. |
| L94 | not applicable | No bench case is added; the spec explains the bench cannot measure a reviewer instruction and the pull request says so. |
| L104 | not applicable | No criterion reuses or edits a fixture; AC7 reads an existing review file in the main checkout and the test reads the real agent file. |
