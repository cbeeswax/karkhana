# Intake: [E9.2] Make the privacy reviewer treat leaked local paths and unbounded outside fields as major

**Decision:** accept
**Type:** feature
**Risk:** low
**Pain:** low
**Surfaces:** logic, pii

## Summary
Narrowed by the human's answer in `feedback-1.md` (option C) to part 2 of the ticket only. The privacy reviewer's instructions gain a severity rule: a local path or home-folder name reaching an output, and an unbounded field read from a file the program does not write, are `major` findings, not Minor. In job 148 the privacy reviewer found exactly these two defects, filed them under Minor and passed, and a human had to send them back later; with the rule, the review that sees them fails.

## What I confirmed
- `.claude/agents/factory-reviewer-privacy.md` has no such rule. Its only stated severity is line 24 (a table or cache the deletion path does not know about is major). Its fail rule on line 28 speaks of "personal data reaches a place it should not" and does not name local paths or home-folder names.
- `factory/REVIEW_CONTRACT.md` lines 47 to 50: only blocker and major findings fail a review; Minor "does not affect the verdict". So moving these two findings to major is what makes the review fail.
- Job 148's `review-1-privacy.md` lists the stderr path and the unbounded transcript fields under Minor with a PASS (checked in the first intake pass).
- Lessons L26 and L46 exist in `factory/memory/lessons.json` and say what the ticket says. They go to spec, grill and builder, not to the privacy reviewer, so the reviewer has no source for this rule today.
- Part 1 of the ticket is not implemented: no `revise` in `factory/lib/core.mjs` or `factory/bin/job.mjs`. It stays unimplemented by the human's decision.

## Scope
- In:
  - One severity rule in `.claude/agents/factory-reviewer-privacy.md`, covering both cases: (a) a local path or home-folder name reaching an output, (b) an unbounded field read from a file the program does not write being stored or shown.
  - The generated Copilot copy `.github/agents/factory-reviewer-privacy.agent.md`, through `node factory/bin/sync-agents.mjs`, never by hand.
  - `factory/DESIGN.md` only if a sentence in it becomes untrue.
- Out:
  - The whole of part 1: `--decision revise` on `approve`, any change to `decideApproval`, `decideApprover`, `commands.approve`, the approver's instructions, and the two bench cases the ticket names for it. Cut by the human in `feedback-1.md`; #275's skip of the approver on rule-escalated jobs stays as it is.
  - The same severity rule for other reviewers (security, code).
  - Any change to `factory/REVIEW_CONTRACT.md`'s general definitions of blocker, major and minor.
  - New lessons or edits to `factory/memory/lessons.json`.

The mixed kind: this is an instruction change, not code, but it changes what a reviewer fails, so it is a behaviour change and not `docs`.

## Where it lands
- `.claude/agents/factory-reviewer-privacy.md` (the "Your angle" list, or next to the fail rule on line 28).
- `.github/agents/factory-reviewer-privacy.agent.md` (generated).
- `test/`: nothing pins the privacy reviewer's wording today; the stale-copy test will fail until `sync-agents.mjs` is run.
- No change expected in `factory/lib/core.mjs`, `factory/bin/job.mjs` or `bench/`.

## Risks and open questions
- **The agent file is installed into other projects.** The ticket's wording "a file the factory does not write" only makes sense in this repository. The rule must be worded for any project the reviewer is run on (a file the program under review does not write: transcripts, external JSON, uploads), and must not assume one harness.
- **"Any output" is too wide if taken literally.** A command that prints back a path the user just gave it is not a leak. The spec should say which outputs count (text that leaves the machine or is stored or posted: pull request bodies, comments, logs, error messages, reports, prompts sent to a model) and that a basename is fine, in line with L46. A rule that is too wide buys a failed round on good work, which `REVIEW_CONTRACT.md` line 50 warns against.
- **"Unbounded" needs a definition the reviewer can apply**: no check of shape or length before the value is stored or shown (L46's wording).
- **It cannot be measured by the bench.** The rule is an agent instruction, not a decision in `core.mjs`, so no scorecard number moves. A reviewer instruction is not the gate, routing, approval rules or a brief, so I read the bench rule in `CLAUDE.md` as not applying; the pull request should say so plainly instead of claiming a number. The spec should decide whether a test pins the presence of the rule in the agent file.
- **Protected path.** The change is under `.claude/`, so it goes to a human for approval whatever the risk rating.
- **The ticket's title no longer describes the job.** The pull request title and description should name the privacy rule and say that part 1 was dropped on the human's decision, so issue #212 is not closed as if `revise` had shipped.
