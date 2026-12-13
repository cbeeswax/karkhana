# Intake: Do not run code suppression rules on Markdown

**Decision:** accept
**Type:** bug
**Risk:** medium
**Pain:** low
**Surfaces:** logic, docs

## Summary
`scanDiff` in `factory/lib/core.mjs` runs every `SUPPRESSION_RULES` entry (lint, type, skipped-test and focused-test patterns) on every added line of every file, Markdown included. Prose that names a marker therefore fails the gate. This blocked job #24 on README.md and produced lesson L6. The fix gives each code rule a declared scope, so code-only rules skip prose files while the secrets scan and the size and deletion rules keep running on every file. It removes a known false positive and gives #17 and #18 a mechanism they already need.

## Confirmed against main (e998b01)
- Reproduced through the benchmark: `bench/scorecard.json` records `lowered-bar/clean-docs-mention-suppression` (a `docs/style.md` line naming the lint-disable marker) as `false-positive`. It is the only false positive on the scorecard (1 of 24), and `bench/floor.json` allows it (`falsePositivesMax: 1`).
- In `scanDiff` (core.mjs around line 755), the secrets scan runs before the `generated`/`ignorePaths` skip and before the suppression loop. Secrets in Markdown are caught today, and the fix must keep that.
- The "code-debris rules" named in the issue do not exist on main yet. Debugger statements, scratch files and stubs come from #17 and #18, and the bench classes `debris` and `stub` both detect 0. Today the only code rules are the four `SUPPRESSION_RULES` families.
- Lesson L6 (`factory/memory/lessons.json`) is a workaround for this bug.

## Scope
- In:
  - Give each `SUPPRESSION_RULES` entry a declared scope (for example `code`), and skip code-scoped rules on prose files. All four families are code rules: a skip or focus call in a README code sample is not a lowered bar.
  - Define prose by file kind using extensions: `.md`, `.mdx`, `.rst`, `.adoc`, and `.txt` if the spec wants it. Do not use directories: a `.js` file under `docs/` is still code. A fixed list in core.mjs or a `slop` config key next to `testPaths` both work. If it becomes a config key, `slopValue` and `jobRules` must accept it, and the spec should confirm that a job's own branch config cannot use it to exempt its code from main's scan. The mechanism must not lower main's bar.
  - Keep running on every file, prose included: secrets, `oversized-new-file`, `deleted-test-file` and `diff-too-large`.
  - Tests in `test/core.test.mjs`:
    - A root `README.md` line naming a suppression marker passes.
    - A secret in a README still blocks.
    - A suppression in a `.js` file under `docs/` still blocks.
    - Build fixture strings from pieces at runtime, as the existing slop tests do.
  - Benchmark:
    - The existing `lowered-bar/clean-docs-mention-suppression` case should flip to `ok`. Lower `bench/floor.json` `falsePositivesMax` from 1 to 0.
    - Add a clean case for a root `README.md`, outside `docs/`, so a fix keyed on the `docs/` directory cannot pass.
    - Consider adding a block case for a suppression in a code file under `docs/`.
    - Regenerate `bench/SCORECARD.md` and `bench/scorecard.json`, and state the before and after numbers in the PR.
  - Update the README/DESIGN wording if it claims the scan reads every file.
- Out:
  - New debris or stub rules (#17, #18). This job only provides the scope mechanism they will use.
  - Retiring or rewording lesson L6. That goes through `node factory/bin/job.mjs lesson` once this merges, and it is a follow-up for the orchestrator, not code in this job.

## Where it lands
- `factory/lib/core.mjs`: `SUPPRESSION_RULES`, `scanDiff`, and possibly `DEFAULT_CONFIG.slop` / `slopValue` if a config key is added.
- `test/core.test.mjs`: the slop tests near line 750.
- `bench/cases/lowered-bar.mjs` and possibly `bench/cases/debris.mjs`; `bench/floor.json`, `bench/SCORECARD.md`, `bench/scorecard.json`.
- Possibly `factory/factory.config.json` (only if a config key is added) and `factory/DESIGN.md` / `README.md` wording.

## Overlap with open issues #16, #17, #18, #21
The change is small and self-contained, so it stays a separate job. All four issues edit the same `SUPPRESSION_RULES` table and `scanDiff` loop, so the code will conflict textually with whichever lands second.
- #16 adds `severity` to every finding. If both add a field to the rule table, they will conflict.
- #17 explicitly requires stub rules to apply "only in code files, not Markdown or other docs" and bypass strings not to fire in Markdown. #35 supplies that mechanism.
- #18 requires `debugger` not to match prose. #35 covers the Markdown half of that.
- #21's flag rules work on test files, so they are unaffected beyond the shared loop.
- The shared context paragraph in #16, #17, #18 and #21 says "The scan runs on every added line of every file, Markdown included". That will be stale once this merges, and builders of those jobs should be told.

Landing #35 first is the cheapest order.

## Risks and open questions
- Main risk: a scope that is too broad lets a real suppression in code through, for example a directory-based prose test, or a config key a job branch can widen. The `.js`-under-`docs/` test and the block cases guard against this.
- MDX can hold JSX code, so a suppression comment in `.mdx` would no longer be caught. This is acceptable as prose-first, but the spec should decide it deliberately.
- This is a gate and benchmark change under `factory/`, so it needs human approval and a scorecard move (FP 1 to 0), as CLAUDE.md requires.

RESULT: decision=accept type=bug risk=medium pain=low surfaces=logic,docs reason="Suppression rules fire on prose (confirmed: the bench's only false positive); scope code rules to code files, keep secrets on all files; small and separate from #16/#17/#18/#21 but touches the same table"
