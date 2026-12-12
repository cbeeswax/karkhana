# Spec: The privacy reviewer fails a local path leak or an unbounded outside field as major

## Goal
In job 148 the privacy reviewer found two real defects (an error message that printed a full local path holding the user's home-folder name, and transcript fields stored after only a `typeof` check) but filed both under Minor and passed, so a human had to send them back. This job gives the privacy reviewer's instructions one severity rule: those two kinds of finding are `major`, so the review that sees them fails and the builder fixes them in the next round. Only part 2 of issue #212 is built; part 1 (an approver `revise` outcome) was dropped by the human in `feedback-1.md`.

## Decisions that are hard to reverse
Nothing here is hard to reverse: it is one bullet and two sentences in an agent file. The choices a reader would question:

| Choice | Rejected alternative | Why |
|---|---|---|
| The rule lives in `.claude/agents/factory-reviewer-privacy.md` only. | Put it in the shared review contract so every reviewer applies it. | The intake scope is the privacy reviewer alone; the general blocker/major/minor definitions stay as they are. |
| Error messages and anything written to standard error count as an output. | Exempt a path the user typed that is printed back to their own terminal (suggested in intake). | Job 148's leak was exactly that case (`--transcript <path>` echoed on failure), and the orchestrator captures stderr into notes. The exemption would let the motivating defect through. Lesson L46 already says error messages print the base name. |
| "Unbounded" means no check of shape or length before the value is stored or shown; a `typeof` check alone is not a bound. | Leave "unbounded" to the reviewer's judgement. | Job 148's fields had a `typeof` check and the reviewer still judged them Minor. |
| The wording speaks of "the program under review", not "the factory". | Copy the issue's "a file the factory does not write". | The agent file is installed into other projects, where the factory is not the program under review. |
| A test pins the exact new text in the agent file. | No test (the bench cannot measure an agent instruction). | Without a pin, a later edit can drop the rule silently. This follows the existing test that pins `factory-builder.md` text in `test/core.test.mjs`. |

What the rule classifies (every value the reviewer sees reaching one of the listed outputs falls in exactly one row; the first row that matches wins):

| # | The value | Finding |
|---|---|---|
| 1 | Is both a local path (row 2 or 3) and an outside field with no bound (row 7) | One `major` finding that names both cases |
| 2 | An absolute path on the machine the code runs on, under any root (home folder, temp folder, repository checkout, drive letter) | `major` |
| 3 | The name of a home folder on its own | `major` |
| 4 | A base name (`job.json`) or a path relative to the repository | not a finding under this rule |
| 5 | A path written only in tests, fixtures or documentation as an example, which the program never sends to an output | not a finding under this rule |
| 6 | A value read from a file or response the program does not write, checked against a pattern or a maximum length before it is stored or shown | not a finding under this rule |
| 7 | A value read from a file or response the program does not write, stored or shown with no such check (a type check alone counts as no check) | `major` |
| 8 | A value the program writes itself | not a finding under this rule (the rest of the angle still applies) |
| 9 | The reviewer cannot tell from the code whether the value reaches an output | not a finding under this rule; the contract's evidence rule applies (see Assumptions) |

## Acceptance criteria
- [ ] AC1: `.claude/agents/factory-reviewer-privacy.md` holds, directly after the bullet that starts `- **Where it flows.**` and before the bullet that starts `- **Third parties.**`, exactly these lines (four lines: the two inner bullets and the last line are indented by two spaces):

  ```markdown
  - **Local paths and outside fields.** Two findings are `major`, never Minor, in every project and whatever else the change touches:
    - **A local path reaches an output.** An absolute path on the machine the code runs on, under any root, or the name of a home folder (it usually holds the person's user name), reaches text that is shown, kept or sent: an error message or anything else written to standard output or standard error, a log or report file, a stored record, a pull request body, comment or issue, or a prompt sent to a model. A base name (`job.json`) or a path relative to the repository is not a finding, and neither is a path written only in tests, fixtures or documentation as an example.
    - **An outside field is kept or shown unbounded.** A value read from a file or response the program under review does not write itself (a transcript, another tool's JSON, an upload, another service's reply) is stored or shown with no check of its shape and length first. A type check alone, such as `typeof value === 'string'`, is not a bound; a check against a pattern or a maximum length before the value is stored or shown is.
    When one value is both, write one finding that names both.
  ```
- [ ] AC2: In the same file, the line that started `Fail when personal data reaches a place it should not` reads exactly: `Fail when personal data reaches a place it should not, is kept with no way to remove it, or is shared more widely than the feature needs, and fail for either finding under **Local paths and outside fields**. Do not fail a change for lacking a legal document: note what a human should check and move on. You are reviewing the code, not giving legal advice.`
- [ ] AC3: In the same file, the line `If the change turns out not to touch personal data at all, say so in one line and pass.` is gone, and in its place is exactly: `If the change turns out not to touch personal data at all, and neither finding under **Local paths and outside fields** applies, say so in one line and pass.`
- [ ] AC4: No other line of `.claude/agents/factory-reviewer-privacy.md` changes: `git diff` of that file shows only the four added lines of AC1 and the two replaced lines of AC2 and AC3 (6 added, 2 removed).
- [ ] AC5: `.github/agents/factory-reviewer-privacy.agent.md` is regenerated by `node factory/bin/sync-agents.mjs`, never edited by hand, and `node factory/bin/sync-agents.mjs --check` exits 0 (the existing test "the Copilot agent copies are in sync with the Claude agents" in `test/job.test.mjs` passes).
- [ ] AC6: A new test in `test/core.test.mjs`, named `the privacy reviewer fails a local path leak or an unbounded outside field as major (#212)`, reads `.claude/agents/factory-reviewer-privacy.md`, removes carriage returns before matching (as the existing `factory-grill.md answers every earlier item first` test does), and asserts: the file includes the AC1 block as one string (its four lines joined by line feeds); the file includes the AC2 line and the AC3 line; the file does not include the old line quoted in AC3 followed directly by a line feed; and the AC1 block's first line comes after the `- **Where it flows.**` bullet and before the `- **Third parties.**` bullet (by index). Run on the unchanged file, the test fails.
- [ ] AC7: Applied to job 148's privacy review of round 1 (`factory/jobs/148-e8-1-measure-spend-properly-token-kinds/review-1-privacy.md`, which is in the main checkout, not in the job's branch), the new text makes its first Minor item (the transcript path echoed to stderr by `fail`) a `major` under "A local path reaches an output" (decision table row 2) and its second Minor item (`message.id`, `timestamp` and `model` stored after a `typeof` check only) a `major` under "An outside field is kept or shown unbounded" (row 7). The build note states this classification as "Verified by hand", quoting the sentence of AC1 each item matches.
- [ ] AC8: `git diff --name-only <baseRef>...HEAD` lists exactly `.claude/agents/factory-reviewer-privacy.md`, `.github/agents/factory-reviewer-privacy.agent.md` and `test/core.test.mjs`. No file under `factory/lib/`, `factory/bin/` or `bench/` changes, and no scorecard number moves.
- [ ] AC9: `pr.md` (which reaches the public pull request verbatim) says, in its Summary, that only the privacy reviewer's severity rule is built, that the approver `revise` outcome from issue #212 was dropped on the human's decision, and that no bench number moves because the change is a reviewer instruction, which the bench cannot measure. It holds no local path and no user name; the fields it carries and their sources are in the table below.

  | Field in `pr.md` | Source | Local path allowed |
  |---|---|---|
  | What, Why, How | this spec's Goal and Decisions | no |
  | The dropped part 1 | `feedback-1.md` (paraphrased, not quoted with paths) | no |
  | No bench number moves | this criterion | no |
  | Diagrams | the builder, naming the agent file, its copy and the test by repository-relative path | no |

## Out of scope
- All of part 1 of issue #212: `--decision revise` on `approve`, any change to `decideApproval`, `decideApprover` or `commands.approve`, the approver's instructions, and the two bench cases the issue names. Dropped by the human in `feedback-1.md`; the approver stays skipped on rule-escalated jobs (#275).
- The same severity rule for the security, code or any other reviewer.
- Any change to `factory/REVIEW_CONTRACT.md`, including its general definitions of blocker, major and minor.
- New lessons or edits to `factory/memory/lessons.json`.
- `factory/DESIGN.md`, `README.md` and `docs/how-it-works.md`: no sentence in them describes the privacy reviewer's severities, so none becomes untrue (`grep -n -i privacy factory/DESIGN.md` finds nothing; the row in `docs/how-it-works.md` line 82 lists the angle's topics, which still hold).
- How the pull request body is assembled, including the automatic closing line for the issue.

## Plan
1. Add the failing test of AC6 to `test/core.test.mjs`, next to the existing test that pins `factory-builder.md` text. Run `node --test --test-name-pattern="privacy reviewer fails" test/core.test.mjs`: it fails.
2. Edit `.claude/agents/factory-reviewer-privacy.md` as AC1, AC2 and AC3 say, touching no other line (AC4). Re-run the test of step 1: it passes.
3. Run `node factory/bin/sync-agents.mjs`, then `node factory/bin/sync-agents.mjs --check` (AC5).
4. Classify job 148's two Minor items against the new text and record it in the build note (AC7).
5. Write `pr.md` as AC9 says, run the full checks, and confirm the changed-file list of AC8.

Line budget (lesson L3, counted as the gate counts: added plus removed): agent file 8, generated copy 8, test about 12; about 28 of the 800-line target.

## Tests that change
| Name | Where | Change |
|---|---|---|
| `factory-reviewer-privacy.md` | none | `grep -rn "reviewer-privacy" test bench/cases` finds nothing, so no existing line changes; the only existing test that reads the file is the Copilot sync test in `test/job.test.mjs`, which passes once step 3 runs |

## Test plan
- Unit (`test/core.test.mjs`): AC1, AC2, AC3 and the placement part of AC6, through the new test.
- Existing test (`test/job.test.mjs`, Copilot sync): AC5.
- By hand, recorded in the build note: AC4 (`git diff --stat` and the diff of the agent file), AC7 (classification of job 148's items), AC8 (`git diff --name-only`), AC9 (reading `pr.md`).
- The bench cannot measure this rule; nothing in `bench/` runs.

## Self-check
| Criterion | Traced through | Excludes |
|---|---|---|
| AC1 | `.claude/agents/factory-reviewer-privacy.md` lines 21 (Where it flows) and 22 (Third parties) are adjacent today, so the block goes between them | none |
| AC2 | `.claude/agents/factory-reviewer-privacy.md` line 28 holds the old fail sentence word for word up to "feature needs" | none |
| AC3 | `.claude/agents/factory-reviewer-privacy.md` line 30 holds the old pass sentence; the new test checks its absence followed by a line feed, since the new sentence shares its start | none |
| AC4 | `git diff` on the agent file: 4 + 1 + 1 added, 1 + 1 removed | none |
| AC5 | `factory/bin/sync-agents.mjs --check`, run by the test in `test/job.test.mjs` | the model and tools front-matter lines, which the copy drops |
| AC6 | `readFileSync` plus carriage-return removal, as the `factory-grill.md` test near the end of `test/core.test.mjs` does | none |
| AC7 | job 148 `review-1-privacy.md` Minor items 1 and 2, against decision table rows 2 and 7 | Minor item 3 (ids taken from the transcript file name), which this criterion does not classify |
| AC8 | `git diff --name-only` against `baseRef` from `job.json` | none |
| AC9 | builder instructions in `.claude/agents/factory-builder.md`: `pr.md` becomes the top of the pull request; the spec is also folded into the body, so this spec holds no local path | the automatic issue line the factory appends, which the builder does not write |

## Assumptions
- Decision table row 9 (cannot tell whether a value reaches an output): the agent text adds nothing for it. `factory/REVIEW_CONTRACT.md` already says a finding needs evidence, so a reviewer that cannot show the path reaching an output lists it under Minor with what to check. This keeps the rule from failing good work on a hunch.
- Job 148's third Minor item (session and agent ids taken from the transcript's file name) is a value from outside the program, but it is a file name, not a field read from the file. The new text does not settle it, and AC7 does not classify it.
- The factory appends `Closes #212` to the pull request body on its own, so merging this closes issue #212 although part 1 is not built. Changing that is out of scope; `pr.md` says part 1 was dropped, and if the human wants it later it needs a new ticket. The builder cannot open tickets.
- Lesson L51 (docs naming a changed refusal) does not apply: no `job.mjs` command's refusals or outputs change. `.claude/agents/factory-approver.md` line 33 ("No reviewer passed while listing something in Minor that is not minor") stays true and unchanged.
- The bench rule in `CLAUDE.md` covers the gate, the approval rules and the briefs; a reviewer instruction is none of these, so no bench case is added and the pull request says so (AC9).
- Lessons L30, L41, L52, L61, L70, L94 and L104 were checked: no scan regex, no code decision table, no near alternative method, no reader constant, no Boundary probes, no bench case and no reused fixture are in this job. The privacy rule's own classification is written as an exhaustive table (L41) in Decisions.
- Lesson L37: the spec writes no backslash escapes; the test removes carriage returns with a regular expression written in the test file, as the existing test does.
