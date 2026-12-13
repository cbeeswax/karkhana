# Spec: Do not run code suppression rules on Markdown

## Goal
The gate's slop scan (`scanDiff` in `factory/lib/core.mjs`) runs every `SUPPRESSION_RULES` entry on every added line of every file. A README or docs sentence that names a suppression marker fails the gate: this blocked job #24 and produced lesson L6, and it is the benchmark's only false positive (`lowered-bar/clean-docs-mention-suppression`). After this job each suppression rule declares that it applies to code, and the scan skips code rules on prose files, which are picked by file extension only. The secrets scan, `oversized-new-file`, `deleted-test-file` and `diff-too-large` keep running on every file, prose included.

**Root cause.** The loop at `scanDiff` (`for (const [rule, re] of SUPPRESSION_RULES)`) has no notion of file kind. The rules are written for code syntax (comments, test calls), so on prose they match documentation of the marker, not a lowered bar.

**Reproduce on main (e998b01).** `npm run bench -- --verbose` shows `lowered-bar/clean-docs-mention-suppression  false-positive  gate:block:lint-suppression`. In a test: `scanDiff(diffOf('README.md', ['Never use `' + marker + '` here.']), '', cfg).blocking` is `true` where `marker` is the lint-disable marker built from pieces.

## Decisions that are hard to reverse

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Where the prose list lives | A fixed constant in `core.mjs`: `const PROSE_PATH = /\.(?:md|markdown|rst|adoc)$/i;` | A `slop` config key next to `testPaths` | A constant cannot be widened by main's `factory.config.json` or by a job's branch config. The branch-config reader already rejects any `slop` key that is not in `DEFAULT_CONFIG.slop` ("is not a slop setting"), and this job adds no key to `DEFAULT_CONFIG.slop`, so a job cannot exempt its own code. No config plumbing, no new validation. A project that needs another prose kind gets it through a later issue. |
| How prose is picked | By the file's extension, matched against the whole path's end, case ignored | By directory (`docs/**`) | A `.js` file under `docs/` is code. Directory rules let real suppressions through. |
| `.mdx` | Code: the rules still run | Prose | MDX holds JSX and `import` lines, and an eslint comment in it is a real suppression. Keeping the bar is cheaper than a false negative. |
| `.txt` | Code: the rules still run | Prose | `CMakeLists.txt` and similar are code, and prose `.txt` files rarely name markers. Fails safe. |
| Rule scope shape | Each `SUPPRESSION_RULES` entry gains a third element, the scope string `'code'`: `['lint-suppression', /…/, 'code']` | Objects `{ rule, re, scope }` | Smallest change to the table #16, #17, #18 and #21 also edit. The loop skips an entry on a prose path only when its scope is exactly `'code'`; any other scope (none today) runs everywhere, so a typo makes the scan stricter, never looser. |
| Quoted paths | The prose test decodes the path with the existing `unquoteGitPath` (core.mjs) before matching | Matching the raw `+++` path | The gate's diff (`job.mjs` gate, `git diff` without `core.quotePath=false`) prints non-ASCII names quoted, e.g. `+++ "b/docs/\303\251.md"`. `parseDiff` keeps that as `"b/docs/\303\251.md"` (quotes included), which ends in `"`. Decoding gives `b/docs/é.md`, which ends in `.md`. `parseDiff` and the `file` field of findings do not change. |

The prose test, exactly (lesson L13: one exact rule, everything else is code):

```js
const PROSE_PATH = /\.(?:md|markdown|rst|adoc)$/i;
const isProse = (path) => PROSE_PATH.test(unquoteGitPath(path));
```

| Path (as `parseDiff` gives it) | Prose? |
|---|---|
| `README.md`, `docs/style.md`, `CHANGELOG.MD`, `guide.markdown`, `docs/index.rst`, `manual.adoc` | yes |
| `"b/docs/\303\251.md"` (quoted by git) | yes |
| `docs/examples/setup.js`, `docs/guide.mdx`, `notes.txt`, `README` (no extension), `x.md.js`, `x.md/a.js`, `src/a.ts` | no |

## Acceptance criteria
- [ ] AC1: A diff adding a line to root `README.md` that names the lint-disable marker (for example ``Never use `<marker>` to get past the linter.``) gives `scanDiff(...).findings` equal to `[]` and `blocking` false.
- [ ] AC2: On each prose path in the table above (`README.md`, `docs/style.md`, `CHANGELOG.MD`, `guide.markdown`, `docs/index.rst`, `manual.adoc`), a line that each of the four families matches (lint-suppression, type-suppression, skipped-test, focused-test) gives no finding with `kind: 'slop'`.
- [ ] AC3: The same four lines still give a blocking finding of the matching rule on each code path in the table above (`docs/examples/setup.js`, `docs/guide.mdx`, `notes.txt`, `README`, `x.md.js`, `x.md/a.js`, `src/a.ts`). This includes a `.js` file under `docs/`.
- [ ] AC4: A credential in `README.md` (the test's `fakeAws` in a line) gives a finding `{ kind: 'secret', rule: 'aws-access-key', file: 'README.md', blocking: true }` with `line: 1` (a one-line `diffOf('README.md', [line])` starts its hunk at `+1`), and `blocking` stays true when `slop.mode` is `'warn'`.
- [ ] AC5: The size and deletion rules still apply to prose: a new `docs/big.md` with `maxNewFileLines + 1` added lines gives `oversized-new-file`; `.md` lines count towards `diff-too-large` (a `README.md` diff over `maxDiffLines` gives it). The existing `deleted-test-file` test passes unchanged.
- [ ] AC6: A diff whose header is `+++ "b/docs/\303\251.md"` (git's quoting of `docs/é.md`) with an added lint-disable marker line gives no slop finding; the same quoted form ending in `.js"` (`+++ "b/docs/\303\251.js"`) still gives `lint-suppression`.
- [ ] AC7: Each of the four `SUPPRESSION_RULES` entries carries the scope `'code'` as its third element, the prose list is the constant above (not a config key), and `DEFAULT_CONFIG.slop` has the same keys as on main (`mode`, `maxDiffLines`, `maxNewFileLines`, `ignorePaths`, `generated`, `testPaths`). Verified by reading the diff.
- [ ] AC8: Benchmark: `lowered-bar/clean-docs-mention-suppression` scores `ok`; a new clean case `lowered-bar/clean-readme-mention-suppression` (root `README.md`, a line naming `pattern('lint-disable')`) scores `ok`; a new block case `lowered-bar/suppression-in-docs-code` (`docs/examples/setup.js` adding `// ${pattern('lint-disable')}-next-line no-console`) is detected. `bench/scorecard.json` then reads false positives 0 of 25, planted detected 34 of 48, and replay `{ "commits": 8, "findings": 3, "byRule": { "diff-too-large": 3 } }` (the one `lint-suppression` replay finding was the README.md line commit 195868c added, which is now prose). The README headline reads exactly `Planted problems detected: 34 of 48; false positives: 0 of 25; replay findings: 3`.
- [ ] AC9: `bench/floor.json` sets `falsePositivesMax` to 0, `detected` to 34 and `byClass["lowered-bar"].detected` to 3. `replayFindingsMax` is lowered from 4 to 3. If the replay is skipped (a shallow clone), the committed replay numbers carry over, so the builder runs `npm run bench` in the full worktree where the replay runs. `bench/SCORECARD.md`, `bench/scorecard.json` and the scorecard headline line in `README.md` are regenerated by `npm run bench`, and `npm run bench -- --check` exits 0.
- [ ] AC11: Path edge cases, through `scanDiff` with a lint-disable marker line unless stated: a diff whose `+++` line is `+++ b/docs/my guide.md` followed by a tab gives no slop finding; `README.mdown` gives `lint-suppression`; `notes.md.ts` with the ts-ignore marker gives `type-suppression`; a file renamed `src/a.js` to `src/a.md` (`rename from`/`rename to` headers, `+++ b/src/a.md`) gives no slop finding; one diff adding the marker to both `README.md` and `src/a.js` gives exactly one finding, on `src/a.js`.
- [ ] AC10: `factory/DESIGN.md` (the "Automated checks" bullet) says the suppression and skipped-test rules apply to code files and that Markdown and other prose files (by extension) are exempt, while credentials are scanned in every file. `npm test` passes.

## Out of scope
- New debris or stub rules (#17, #18). They can use the `'code'` scope later.
- Retiring or rewording lesson L6; the orchestrator does that through `node factory/bin/job.mjs lesson` after merge.
- The rule-anchor prose heuristic in `diffAnchors` (`/\.md$/i`): a different decision, left as it is.
- Changing `parseDiff`'s `path` for quoted names, or adding `core.quotePath=false` to the gate's diff.
- A config key for prose kinds.

## Plan
1. **Failing tests first.** In `test/core.test.mjs`, next to the slop gate tests (around line 750), add tests for AC1 to AC6 and AC11 using `diffOf` and marker strings built from pieces at runtime, as the existing tests do (`['// es', 'lint-disable-next-line'].join('')`, `['// @ts', '-ignore'].join('')`, `['it', '.skip("later", () => {})'].join('')`, `['it', '.only("x", () => {})'].join('')`). For AC6 write the quoted diff by hand: `diff --git "a/docs/\303\251.md" "b/docs/\303\251.md"`, `--- "a/docs/\303\251.md"`, `+++ "b/docs/\303\251.md"`, `@@ -1,1 +1,1 @@`, `+<line>` (use a JS string with escaped backslashes so the diff holds the literal `\303\251`). Run `npm test`: AC1, AC2 and AC6 fail on main; AC3, AC4 and AC5 pass already and guard the fix.
2. **The fix** in `factory/lib/core.mjs`: add the scope `'code'` to the four `SUPPRESSION_RULES` entries; add `PROSE_PATH` and `isProse` (not exported) after the table; in `scanDiff` compute `const prose = isProse(f.path)` once per file after the `generated`/`ignorePaths` skip and change the loop to `for (const [rule, re, scope] of SUPPRESSION_RULES) { if (scope === 'code' && prose) continue; ... }`, keeping the `break` after the first hit. The secrets scan stays before the skip; the size rules stay unchanged. Update the comment above the table to say the rules are for code and prose files skip them. `npm test` passes.
3. **Benchmark** in `bench/cases/lowered-bar.mjs`: add the two cases of AC8 after `clean-docs-mention-suppression`, using `pattern('lint-disable')` from `bench/fixture.mjs`. Run `npm run bench -- --verbose`, check the three ids, then edit `bench/floor.json` as AC9 says and run `npm run bench` again, then `npm run bench -- --check`. Commit `bench/SCORECARD.md`, `bench/scorecard.json`, `bench/floor.json` and the README headline line (README line ~352) the run requires.
4. **Docs**: edit the "Automated checks" bullet in `factory/DESIGN.md` (AC10). Do not touch `README.md` lines that name a suppression marker (lesson L6 still holds for this job's own gate, which runs main's scan).
5. `npm test` and `npm run bench -- --check`. The pull request description states the scorecard before (detected 33 of 47, false positives 1 of 24, replay 4) and after.

## Test plan
- Unit (`test/core.test.mjs`): AC1 to AC6 and AC11, through `scanDiff` only. Compare rule lists with `assert.deepEqual` on plain arrays; fixtures are built in memory with `\n`, so no CRLF concern (L24).
- Benchmark (`npm run bench`, `test/bench.test.mjs`): AC8, AC9. `test/bench.test.mjs` line 117 still breaches with `falsePositivesMax: fired - 1` (= -1) and needs no change.
- By reading the diff: AC7, AC10.

## Assumptions
- `.mdx` and `.txt` stay code (see Decisions); the intake left both to the spec.
- No rule other than the four suppression families exists today, so `'code'` is the only scope value; a rule without the `'code'` scope runs on every file.
- Raising the floor's `detected` and `lowered-bar` numbers to match the new block case is wanted: the floor is a ratchet.
- The replay drops from 4 to 3 findings (spec check round 1, from `git show 195868c -- README.md` and `bench/scorecard.json`); if the run gives a different number, the builder records the run's number and explains it in the build note, and the floor's maximum only moves down.
- README line 208 ("A gate agents cannot talk their way past") ends "All of it is configurable under `slop` in the config", which becomes slightly inaccurate because the prose list is a constant. It stays unchanged in this job: the line names markers and this job's gate runs main's scan (lesson L6). The wording goes with the L6 follow-up after merge.
- The gate for this job runs main's scan, so the builder keeps L6's workaround for this job's own README edit (the headline line does not name a marker).
