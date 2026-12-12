# Spec check, round 2: CLEAR

## Verdict
All five gaps from round 1 are closed in the spec, each as recommended. The new AC13 and the reworded Fetch row hold up against the code, and the changed sections raise nothing new.

## Sections checked
| Section | Checked | Raised |
|---|---|---|
| ## Decisions that are hard to reverse | the reworded Fetch row, against commands.gate and gateBaseFacts | none |
| ## Acceptance criteria | AC1 header assertion, AC6 reset step, AC7 joined-output rule, new AC13 run through onMain, gateBaseFacts and runGate | none |
| ## Plan | steps 1 to 3 as changed, including the L11 comment move | none |
| ## Tests that change | the commands.help row, re-running its grep | none |
| ## Test plan | the AC13 line | none |
| ## Self-check | the new AC13 row against the code it names | none |
| ## I/O trace | step 11 as changed | none |
| ## Assumptions | the round 1 adoption note and the lesson list | none |
| ## Goal | touched: still matches the changed criteria | none |
| ## Out of scope | touched: still matches the changed criteria | none |

## Earlier gaps
| Gap | Closed | Where |
|---|---|---|
| G1.1 | yes | Decisions Fetch row names both effects; I/O trace step 11; new AC13 states unproven for note-check and proven for the gate |
| G1.2 | yes | AC1 asserts the header line with worktreeHead; AC7 asserts the whole joined output equals the ERROR line and a newline |
| G1.3 | yes | AC6 states git reset -q -- b.txt between its two cases |
| G1.4 | yes | Plan step 2 moves the L11 comment into branchView, unchanged |
| G1.5 | yes | Assumptions L37 note reworded; Tests that change commands.help row lists the third help test |

## Questions for a human
None.

## Gaps the spec writer should close
None.

## Claims checked
- AC13 matches the code. `gateBaseFacts` in `factory/bin/job.mjs` reads `merge-base --is-ancestor` on the local `main` when there is no origin. `commands.gate` then merges the moved base before `runGate`, whose `git ls-files -z` lists `b.txt`. The existing test "gate: a base that moved cleanly is merged first" gets `Gate PASSED` with the same `onMain(r, 'b.txt', 'b\n')` call. Before the gate, `note-check` reads the unmerged index, which has no `b.txt`. So the row it prints is `unproven`, as AC13 states.
- AC1's header uses `main`, and `test/job.test.mjs` line 1556 asserts that a local job's `baseRef` is `main`.
- AC7's exact joined output holds. `fail` prints `ERROR: <msg>` through `console.error`, which adds one newline. The command runner's catch passes `loadJob`'s message through `fail` trimmed. Nothing is written to stdout before either refusal.
- The escapes `'v1\n'` (Fixtures) and `'b\n'` (AC13) are intact in `spec.md`, checked with a fixed-string grep.

## Lessons waiting for a check
| Lesson | Result | Reason |
|---|---|---|
| L3 | met | Plan gives a budget of about 300 changed lines, well under slop.maxDiffLines, with the generated lesson files counted. |
| L30 | met | The plan adds no regex to core.mjs or to the scan patterns; the change is git calls and string output in job.mjs. |
| L37 | met | The backslash escapes in the Fixtures paragraph and AC13 are intact, checked with a fixed-string grep of spec.md. |
| L41 | met | AC7 orders the refusals, gives the git failure row, and the output statement says how a dirty worktree and evidence problems add up. |
| L43 | met | This job turns the lesson into a command, changes the builder step, and records the lesson as landed through the lesson command. |
| L51 | met | AC11 gives the new text of each changed line in the agent and DESIGN.md; Out of scope names the other files grepped. |
| L52 | met | AC6 pins index against HEAD and AC13 pins note-check against the gate on a moved base, each with both values stated. |
| L61 | not applicable | The new agent step describes no reader's refusals; it only says to fix what the command lists. |
| L70 | not applicable | The spec has no Boundary probes section and names no rule anchor, as ruleAnchors on spec.md confirmed in round 1. |
| L94 | not applicable | No bench case is added; the Bench decision row explains why and leaves the call to the human at merge. |
| L104 | met | SPEC_A and NOTE_B are written out in full, NOTE_A is defined as one replacement, and the job comes from named helpers. |
| L106 | met | The two new helpers get their doc comments in Plan step 2, and the L11 comment moves with the diff line it describes. |
| L107 | met | The printed list is renderEvidence's, which does not change; the zero-problem line and the count rule are stated once. |
| L116 | met | The output format is stated once under Acceptance criteria; AC13 and the Fetch row cite each other and agree. |
| L117 | not applicable | This lesson is about the What I checked section of a review, which reviewers write; the spec writes none. |
