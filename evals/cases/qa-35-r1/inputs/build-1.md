# Build, round 1

## What changed
Each `SUPPRESSION_RULES` entry now carries the scope `'code'`, and `scanDiff` skips code-scoped rules on prose files, picked by a fixed constant `PROSE_PATH = /\.(?:md|markdown|rst|adoc)$/i` matched against the path after `unquoteGitPath`. Secrets, `oversized-new-file`, `deleted-test-file` and `diff-too-large` are unchanged and still run on every file. Reproduced first: the new prose tests failed on e998b01 (4 of 7 new tests red), and pass after the fix.

- `factory/lib/core.mjs`: the scope element on the four rules, `PROSE_PATH` and `isProse` (not exported), and the skip in the `scanDiff` loop. No config key added.
- `test/core.test.mjs`: seven tests for AC1 to AC6 and AC11, markers built from pieces at runtime.
- `bench/cases/lowered-bar.mjs`: clean case `clean-readme-mention-suppression`, block case `suppression-in-docs-code`.
- `bench/floor.json`: detected 34, lowered-bar 3, falsePositivesMax 0, replayFindingsMax 3.
- `bench/SCORECARD.md`, `bench/scorecard.json`, `./README.md` headline line: regenerated / updated to match (L9).
- `factory/DESIGN.md`: the "Automated checks" bullet says the suppression rules apply to code files only.

## Acceptance criteria
- AC1: met. Proven by `test/core.test.mjs` ("slop gate: a README line that names a suppression marker passes").
- AC2: met. Proven by `test/core.test.mjs` ("slop gate: suppression rules skip prose files, picked by extension").
- AC3: met. Proven by `test/core.test.mjs` ("slop gate: suppression rules still block in code files, docs/ included").
- AC4: met. Proven by `test/core.test.mjs` ("slop gate: a credential in a README still blocks, even in warn mode").
- AC5: met. Proven by `test/core.test.mjs` ("slop gate: size rules still apply to prose") and the unchanged ("slop gate: deleted tests, oversized files and oversized diffs").
- AC6: met. Proven by `test/core.test.mjs` ("slop gate: a git-quoted prose path is decoded before the extension check").
- AC7: met. Proven by `factory/lib/core.mjs`; DEFAULT_CONFIG.slop is untouched in the diff.
  Verified by hand: read `git diff e998b01 -- factory/lib/core.mjs` and saw the four entries end in `'code'`, `PROSE_PATH` is a module constant and no line in DEFAULT_CONFIG changed.
- AC8: met. Proven by `bench/cases/lowered-bar.mjs` and `bench/scorecard.json` (false positives 0 of 25, detected 34 of 48, replay commits 8, findings 3, byRule diff-too-large 3) and `./README.md` headline line.
- AC9: met. Proven by `bench/floor.json` and `bench/SCORECARD.md`; `node bench/run.mjs --check` exited 0 in the full worktree, where the replay ran.
- AC10: met. Proven by `factory/DESIGN.md`; `npm test` passes.
- AC11: met. Proven by `test/core.test.mjs` ("slop gate: prose path edge cases").

## Reused instead of written
- `unquoteGitPath` (core.mjs) for git-quoted paths, rather than a second decoder.
- `diffOf`, `fakeAws`, `mergeConfig` and the marker-from-pieces pattern already in `test/core.test.mjs`; `pattern('lint-disable')` from `bench/fixture.mjs` for the bench cases.
- No new dependency.

## Self-review
- Kept `isProse` computed once per file, before the per-line loop, and kept the `break` after the first hit, so each line still yields at most one slop finding.
- Collapsed the four per-family marker strings into one `suppressionLines` map shared by the new tests.
- `factory/lib/core.mjs` and `bench/**` are in main's `slop.ignorePaths`, so the rule table lines that name markers do not trip this job's own gate. The README edit is only the headline line, which names no marker (L6). README line ~208 ("All of it is configurable under `slop`") is left as the spec says.

## What a human should look at
- `isProse` decides that a gate rule is skipped for a file. It skips a scan rule, not a human, reviewer or stage, so I did not add it to `probes.anchors`; if you read "skip" more broadly, it belongs there.
- README's "62 small fixtures" sentence next to the headline was already out of step with the case count before this job; I left it alone as out of scope.

## Probes beyond the spec
| Probe | Input | Expected |
|---|---|---|
| zero-width char after extension | `+++ b/a.md` followed by U+200B | hold (code: lint-suppression fires) |
| trailing slash | `+++ b/a.md/` | hold (code) |
| trailing dot | `+++ b/a.md.` | hold (code) |
| prose extension then backup suffix | `+++ b/a.rst.bak` | hold (code) |
| escaped quote hiding a .js suffix | `+++ "b/a.md\".js"` | hold (decoded name ends in .js, rule fires) |
| bare extension as a name | `+++ b/.md` | pass (prose) |
| mixed-case long form | `+++ b/a.MarkDown` | pass (prose) |
