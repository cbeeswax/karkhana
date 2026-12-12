# Intake: [E9.13] Agents must not leave background shells running when they hand back

**Decision:** accept
**Type:** bug
**Risk:** low
**Pain:** low
**Surfaces:** logic, docs

## Summary
Add one harness-neutral rule to every stage agent: before handing back, stop or wait for every background command the agent started, and never hand back with one running. A test pins the rule in all 18 `factory-*.md` agent files. It is worth building because a finished stage that leaves a shell running looks stuck to the human and has to be stopped by hand.

## Scope
- In: the same sentence, word for word, in each of the 18 files in `.claude/agents/factory-*.md`; the regenerated Copilot copies from `node factory/bin/sync-agents.mjs`; one test that reads every `factory-*.md` agent file and fails, naming the file, when the rule is missing.
- In: wording that fits agents with no `RESULT:` line. The ticket says "before the final `RESULT:` line", but the nine `factory-reviewer-*.md` files contain no `RESULT:` line at all (they write a review file). The rule should say "before you hand back" (or name both), so it reads correctly in all 18.
- Out: a shared include mechanism for agent files. The ticket says "through the shared section if there is one"; there is none. Each agent file is self-contained and `sync-agents.mjs` only strips frontmatter. Building an include step is a separate design decision, so the rule is repeated in each file and the test keeps the copies identical.
- Out: the orchestrator's own background commands (`merge`, the dashboard in `.claude/skills/factory/SKILL.md`). Those are deliberate and are not stage agents.
- Out: any code that detects or kills leftover shells. The harness owns that; the factory can only instruct.
- Mixed kind: this is an instruction change (prose), but it is classed as a bug because the intended behaviour of a stage is to end cleanly and it does not.

## Where it lands
- `.claude/agents/factory-*.md` (18 files: approver, builder, decompose, design, grill, intake, retro, scout, spec, and nine reviewers).
- `.github/agents/factory-*.agent.md` (18 generated copies; never edited by hand).
- `test/core.test.mjs`: a new test beside the existing all-agents loop at about line 607 (`skills: every skill an agent or a playbook names...`), which already lists `.claude/agents/` with `readdirSync`.
- Possibly `factory/DESIGN.md`, one line, if the builder judges the rule belongs among the brakes or known gaps. `AGENTS.md` and `CLAUDE.md` need no change.

## Risks and open questions
- Confirmed: there is no shared section in the agent files; only `factory-builder.md` mentions background tasks today (lines 67 and 80, for test runs and `checks.mjs` only); the reviewers have no `RESULT:` line; `sync-agents.mjs --check` and an existing test fail when the Copilot copies are stale.
- Not confirmed: the four incidents themselves (#93, #189, #199, #191). They are harness behaviour from the 2026-12-07 run and cannot be reproduced from the code.
- `test/core.test.mjs` line 9075 pins the whole text of the builder's step 1, including its sentence about background tasks. The new rule must be added without changing that paragraph, or that test must change with it.
- The new rule must not contradict the builder's existing "never start a test run or `checks.mjs` as a background task". The new rule is broader (any background command) and the two should read as consistent.
- Harness neutrality: say "background command" or "background task", not a tool name.
- `test/bench.test.mjs` (line 409) pins `.github/agents/factory-*.agent.md` to LF line endings; generate the copies with the script so that holds.
- The scorecard rule in `CLAUDE.md` covers the gate, routing, approval rules and briefs. Agent instruction text is none of those, so no bench case or scorecard move is required; the builder should state that in the pull request description.
- The change is under `.claude/`, a protected path, so it goes to a human for approval whatever the risk rating.
- The rule is an instruction, not an enforcement. An agent can still ignore it; the test only proves the text is present.
