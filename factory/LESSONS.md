# Factory lessons

What this factory has learned from its own mistakes on this codebase. Generated from `factory/memory/lessons.json`; change it with `node factory/bin/job.mjs lesson`, not by hand.

## Waiting for a check

### Turn lesson L3 into a check (spec-done): Budget a spec at slop.maxDiffLines (800), the target, counte...

Ticket: #290

A lesson in the factory's memory has gone wrong 7 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L3, for spec)

```
Budget a spec at slop.maxDiffLines (800), the target, counted as scanDiff does: added plus removed, minus slop.generated paths. Count generated files line by line and aim about 40 under the target. Going over is only a reviewer flag; slop.diffCeiling (default 2x) blocks, so never cut needed scope or tests to fit.
```

**Seen in jobs:** `23-measure-the-factory-a-seeded-defect-benc`, `30-merge-exactly-the-commit-that-was-review`, `155-e8-8-resume-the-same-agent-for-a-revisio`, `220-e9-10-let-agents-run-the-real-mermaid-pa`, `150-e8-3-explain-overspending-say-why-a-job`, `113-e2-6-gardener-job-propose-deleting-dead`, `158-e8-11-agent-eval-set-replay-past-jobs-to`

**Drafted check (spec-done)**

```
missingBudgetBasis in factory/lib/core.mjs, run by spec-done: a spec.md sentence that names slop.ignorePaths together with the diff budget (maxDiffLines, diff budget, line budget) is refused with 'the diff budget counts every changed file except slop.generated paths; slop.ignorePaths only exempts files from slop rules. Count the budget as scanDiff does.' A sentence naming slop.generated passes.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L3 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L3:20261203052229125

### Turn lesson L7 into a check (slop-rule): When code builds an object keyed by free-text input (CLI fla...

Ticket: #338

A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L7, for spec, builder)

```
When code builds an object keyed by free-text input (CLI flags such as --stage, --model, labels, titles), create each entry only when !Object.hasOwn(obj, key); a key like 'constructor' or 'toString' otherwise hits the inherited member and is lost. Write this into the spec's plan, not just the code.
```

**Seen in jobs:** `13-total-recorded-tokens-by-stage-and-model`, `34-let-local-jobs-be-split-into-smaller-job`, `106-e1-4-job-timeline-view-in-the-dashboard`, `370-stack-preset-for-net-with-project-file-d`

**Drafted check (slop-rule)**

```
{ "name": "map-lookup-by-variable", "pattern": "\\b[A-Z][A-Z0-9_]{2,}\\[[a-z][A-Za-z0-9_]*\\]", "paths": ["factory/**/*.mjs", "factory/dashboard/**"], "message": "A constant map indexed by a variable key. If the key comes from job.json, a CLI flag or a label, check Object.hasOwn(MAP, key) first so constructor, toString or __proto__ do not hit an inherited member (lesson L7).", "severity": "flag" }
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L7 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L7:20261203072956679

### Turn lesson L30 into a check (spec-done): Every regex scanDiff in factory/lib/core.mjs runs reads untr...

Ticket: #219

A lesson in the factory's memory has gone wrong 3 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L30, for spec, grill, builder)

```
Every regex scanDiff in factory/lib/core.mjs runs reads untrusted diff text: keep quantifiers that can match the same character apart (fold \s*(?:...)?\s* into the group; no (a+)+). The test 'every scan regex runs in linear time' in test/core.test.mjs times all of SCAN_PATTERNS; table rows join it by construction, a new standalone regex constant must be added to SCAN_PATTERNS.
```

**Seen in jobs:** `18-block-more-suppression-pragmas-debugger`, `90-count-rule-anchors-only-on-changed-diff`, `191-let-the-gate-resolve-base-conflicts-that`

**Drafted check (spec-done)**

Add a reader in `factory/lib/core.mjs`, called by `spec-done` beside `missingIoTrace`, that refuses a spec repeating this mistake, with a test in `test/core.test.mjs` and a case in `bench/cases/`.

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L30 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L30:20261205220016620

### Turn lesson L37 into a check (spec-done): Tool calls can decode a backslash escape to its character wh...

Ticket: #262

A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L37, for spec, grill, builder)

```
Tool calls can decode a backslash escape to its character when writing a file: job 22 wrote a bare A for backslash-u-0041, job 243 a real line break for backslash-n inside AC18's JS literal, splitting the criterion. After writing, grep the file for each escape; if gone, spell it in words, and in tests build it at runtime: String.fromCharCode(92) + 'n'.
```

**Seen in jobs:** `22-let-a-project-add-its-own-slop-rules-in`, `87-skip-protected-path-holds-on-automatic-a`, `243-detect-a-claim-that-a-test-or-command-ra`, `275-write-the-approval-decision-in-code-when`

**Drafted check (spec-done)**

```
spec-done refuses a spec.md in which a criterion line (- [ ] ACn) holds a code span that opens but does not close on that line, pairing backtick runs by length as spanRanges in factory/lib/core.mjs does, naming the line: a backslash-n decoded to a real line break splits a JS literal across two lines (job 243 AC18). Add the check beside specCriteria in factory/lib/core.mjs and call it from the spec-done problems in factory/bin/job.mjs.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L37 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L37:20261206142935901

### Turn lesson L46 into a check (slop-rule): Text the new code did not write itself (git or child-process...

Ticket: #388

A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L46, for spec, grill, builder)

```
Text the new code did not write itself (git or child-process stderr, another job's title, PR url or paths, transcripts, external JSON) is length-bounded and shape-checked, with the repository root and tmpdir() replaced by relative forms, before it is printed, stored in a record or put in a brief. Give each such value a criterion with an over-long and an absolute-path input (jobs 112, 158).
```

**Seen in jobs:** `148-e8-1-measure-spend-properly-token-kinds`, `211-e9-1-wait-for-ci-that-is-still-running-i`, `112-e2-5-recurring-bugs-link-a-new-bug-to-ea`, `158-e8-11-agent-eval-set-replay-past-jobs-to`

**Drafted check (slop-rule)**

```
{ "name": "error-text-shown", "pattern": "\\b(?:err|error|e)\\.(?:message|stderr)\\b", "paths": ["factory/**/*.mjs", "evals/**/*.mjs", "bench/**/*.mjs"], "message": "Error text from git or a child process can quote absolute local paths: replace the repository root and tmpdir() with relative forms and bound its length before printing or storing it (lesson L46).", "severity": "flag" }
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L46 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L46:20261207064039011

### Turn lesson L50 into a check (spec-done): A spec reading items under a heading in factory Markdown reu...

Ticket: #351

A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L50, for spec, grill)

```
A spec reading items under a heading in factory Markdown reuses core.mjs: fenced(text, true) (any-indent fences) plus commentedLines, and grillItems' continuation rule copied, not changed (parseGrill uses it). End the section outside a fence on /^ {0,3}#{1,2}(?:[ \t]|$)/ or a setext line /^ {0,3}(?:=+|-+)[ \t]*$/, comment or not; a step starting with a fence is not an item (job 89).
```

**Seen in jobs:** `89-require-an-i-o-trace-in-specs-that-touch`, `283-builder-reviewers-and-approver-start-fro`, `337-turn-lesson-l119-into-a-check-spec-done`, `108-e2-1-require-a-root-cause-section-in-eve`

**Drafted check (spec-done)**

```
spec-done refuses a spec whose Plan adds a reader of list items under a factory Markdown heading (a new function calling sectionLines or matching a list marker) unless the spec names fenced(text, true), commentedLines and grillItems' continuation and blank-line rule as what it reuses, or a Decisions row gives the reason it departs from each. New missingReaderReuse in factory/lib/core.mjs, run by spec-done (jobs 337, 108).
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L50 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L50:20261207131026530

### Turn lesson L52 into a check (spec-done): When a spec picks one method over an existing near alternati...

Ticket: #257

A lesson in the factory's memory has gone wrong 11 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L52, for spec, grill)

```
When a spec picks one method over an existing near alternative (per-visit times vs stageDurations' per-job total in core.mjs), give at least one criterion a fixture where the two methods disagree, and state both values in it (e.g. not marked; stageDurations(job, now).build is 61 min). A test both methods pass pins nothing (job 91, AC12).
```

**Seen in jobs:** `91-keep-builders-waiting-on-their-checks-an`, `240-record-the-factory-s-own-sloppy-work-per`, `252-snapshot-each-round-s-spec-and-list-the`, `254-round-2-spec-checks-read-only-the-spec-s`, `244-detect-a-review-or-build-note-that-cites`, `256-turn-lesson-l91-into-a-check-spec-done-w`, `239-turn-lesson-l78-into-a-check-spec-done-a`, `150-e8-3-explain-overspending-say-why-a-job`, `217-e9-7-promote-l43-give-the-builder-the-ga`, `282-build-a-context-pack-once-per-job-after`, `319-build-a-hash-stamped-repo-atlas-with-a-j`

**Drafted check (spec-done)**

```
New reader missingRivalPins(spec) in factory/lib/core.mjs, run by commands['spec-done'] in factory/bin/job.mjs. Each row of '## Decisions that are hard to reverse' whose Rejected cell is not empty or 'None' must have a 'Pinned by' cell naming an acceptance criterion id (AC<n>) that appears under ## Acceptance criteria. Refusal: 'Decision row <n> rejects an option but names no criterion it would fail; add a Pinned by cell naming an AC whose fixture the chosen and rejected options decide differently, with both values stated.'
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L52 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L52:20261207143016008

### Turn lesson L61 into a check (slop-rule): When a spec writes agent text describing what a reader refus...

Ticket: #259

A lesson in the factory's memory has gone wrong 11 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L61, for spec, grill)

```
When a spec writes agent text describing what a reader refuses or holds (factory-grill.md on parseGrill), list the full set from the code constant, e.g. all seven GRILL_LABEL words CLAIM_HELD matches in any case anywhere on the line, never a few examples; an agent avoids only what it is told and writes the rest (job 93, gap 2).
```

**Seen in jobs:** `93-refuse-a-revise-or-ask-grill-file-the-fa`, `152-e8-5-recurring-mistakes-across-jobs-beco`, `253-spec-check-must-answer-every-earlier-gap`, `244-detect-a-review-or-build-note-that-cites`, `256-turn-lesson-l91-into-a-check-spec-done-w`, `275-write-the-approval-decision-in-code-when`, `276-a-fast-lane-for-trivial-docs-and-config`, `220-e9-10-let-agents-run-the-real-mermaid-pa`, `213-e9-3-stop-bare-file-names-from-holding-a`, `108-e2-1-require-a-root-cause-section-in-eve`, `110-e2-3-track-code-growth-per-job-and-over`

**Drafted check (slop-rule)**

```
{ "name": "agent-text-refusal-examples", "pattern": "(?:refuses|holds)[^.]*(?:e\.g\.|such as|for example|including)", "paths": [".claude/agents/*.md", ".claude/skills/factory/SKILL.md"], "message": "Agent text that says what a reader refuses or holds must list the full set from the core.mjs constant or state its rule (e.g. NEW_PROBE, probeKey, GRILL_LABEL), not a few examples: an agent avoids only what it is told (lesson L61).", "severity": "flag" }
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L61 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L61:20261207174454019

### Turn lesson L70 into a check (spec-done): In a spec's ## Boundary probes, state what each row's test a...

Ticket: #266

A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L70, for spec, grill)

```
In a spec's ## Boundary probes, state what each row's test asserts: the exact rule list (rules(r) in test/core.test.mjs), plus status, files and byHand where the row gives them, not just pass or hold. Then run every row on the unfixed code with those assertions and mark each row that fails 'changes', listing the red set in Plan step 1 (job 199).
```

**Seen in jobs:** `199-gate-reads-a-backticked-in-a-build-note`, `152-e8-5-recurring-mistakes-across-jobs-beco`, `246-detect-a-spec-revision-that-only-rewords`, `272-make-blankcode-linear-on-backtick-runs-s`

**Drafted check (spec-done)**

```
spec-done refuses a spec whose ## Boundary probes rows call a factory/lib/core.mjs export that the base commit does not export, unless Plan step 1 lists that row among the red tests. Put it beside missingBoundaryProbes in factory/lib/core.mjs, with spec-done in factory/bin/job.mjs passing the base's export names (read with gitRaw from baseRef). Refusal: 'Boundary probes row <tag> uses <name>, which core.mjs does not export yet, so it is red before the fix; list it in Plan step 1's red set.'
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L70 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L70:20261207235034415

### Turn lesson L87 into a check (spec-done): When a spec adds a job.mjs command or file write that a seco...

Ticket: #339

A lesson in the factory's memory has gone wrong 5 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L87, for spec, grill)

```
When a spec adds a job.mjs command or file write that a second run can overlap (a background wait, a store write, a temp-then-rename), settle in the first draft: a temp name unique to the run, a lock created with its content in one step (no empty-file window), what a stale lock does, and that the run reloads job.json before saveJob (jobs 211, 319, 320, 103).
```

**Seen in jobs:** `211-e9-1-wait-for-ci-that-is-still-running-i`, `319-build-a-hash-stamped-repo-atlas-with-a-j`, `320-store-research-notes-with-source-date-an`, `103-e1-1-publish-each-job-s-record-where-the`, `109-e2-2-gate-check-a-bug-fix-s-regression-t`

**Drafted check (spec-done)**

```
missingOverlap in factory/lib/core.mjs, run by spec-done: when the Plan or I/O trace names renameSync, a .tmp or .lock path, openSync with wx, or saveJob after a fetch or push, refuse unless an acceptance criterion states what a second run of the same command does at the same moment, and how the temp or lock name differs per run. The refusal names the write it found.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L87 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L87:20261208160144236

### Turn lesson L88 into a check (spec-done): Each branch a criterion or I/O trace step names gets a test ...

Ticket: #340

A lesson in the factory's memory has gone wrong 13 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L88, for spec, grill, builder)

```
Each branch a criterion or I/O trace step names gets a test input that reaches it, named in the Test plan (a stub with merge: { code: 1 }, a fixture). A CLI branch taken only when a never-throw core.mjs function returns its error shape (buildAtlas reason error) has no input in test/job.test.mjs: test it on that shape in core.mjs or drop it (jobs 211, 319, 321, 324).
```

**Seen in jobs:** `211-e9-1-wait-for-ci-that-is-still-running-i`, `319-build-a-hash-stamped-repo-atlas-with-a-j`, `321-regenerate-only-the-stale-atlas-entries`, `324-give-agents-fresh-research-notes-and-hav`, `103-e1-1-publish-each-job-s-record-where-the`, `111-e2-4-a-simplification-reviewer-that-pref`, `115-e3-1-force-a-design-stage-by-rule-not-on`, `116-e3-2-a-surprise-found-during-the-build-s`, `104-e1-2-record-the-identity-of-every-agent`, `158-e8-11-agent-eval-set-replay-past-jobs-to`, `369-stack-preset-for-django`, `370-stack-preset-for-net-with-project-file-d`, `159-e8-12-choose-the-cheapest-model-that-kee-r2`

**Drafted check (spec-done)**

```
missingBranchTest in factory/lib/core.mjs, run by spec-done: for each acceptance criterion or I/O trace step marked NEW that states an error result (reason error, exit 1 with an ERROR line, a catch), refuse unless the Test plan row citing it names the test file and the input or stub that produces that result, or marks it Verified by hand with how. The refusal names the criterion id.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L88 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L88:20261208160144371

### Turn lesson L94 into a check (gate-check): Each new bench/cases case must fail without the new rule. A ...

Ticket: #291

A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L94, for spec, grill, builder)

```
Each new bench/cases case must fail without the new rule. A block case is detected by the new rule alone: bench/adapter.mjs turns every existing check into a signal and scoreCase counts any, so name the new rule's signal as its only block signal and assert it in test/bench.test.mjs. A clean case holds the input the rule would fire on if its exemption broke (jobs 152, 247, 274, 275).
```

**Seen in jobs:** `152-e8-5-recurring-mistakes-across-jobs-beco`, `247-detect-a-spec-check-gap-or-question-that`, `274-local-split-children-skip-intake-when-th`, `275-write-the-approval-decision-in-code-when`

**Drafted check (gate-check)**

```
Gate check in test/bench.test.mjs (run by npm test): for every case under bench/cases/ whose expect.outcome is block, run it through bench/adapter.mjs and assert the block signals are exactly [expect.rule], the rule the case was planted for; a case without expect.rule, or with a second block signal, fails the test with 'bench case <name>: blocked by <signals>, not only by <rule>'. For every clean case naming expect.rule, assert that rule fires once the case's exemption line is removed.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L94 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L94:20261208202450076

### Turn lesson L96 into a check (spec-done): When a spec adds a stored record with a writer and a reader ...

Ticket: #352

A lesson in the factory's memory has gone wrong 3 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L96, for spec, grill)

```
When a spec adds a stored record with a writer and a reader in core.mjs (changePromotion and promotionOf), require a round trip in a criterion: for every accepted change, reader(result, cfg) deep-equals what was stored, with the caller's cfg passed through, never the cfg = DEFAULT_CONFIG default. Include a lesson or job missing optional fields (no updatedAt) (job 152).
```

**Seen in jobs:** `152-e8-5-recurring-mistakes-across-jobs-beco`, `320-store-research-notes-with-source-date-an`, `104-e1-2-record-the-identity-of-every-agent`

**Drafted check (spec-done)**

```
spec-done refuses a spec whose Plan adds a new stored field written by one function and read by another (a job.json or lessons.json key) unless a criterion states a round trip for every writer path: the reader applied to each writer's stored result deep-equals what was stored, with the caller's cfg passed. New missingRoundTrip in factory/lib/core.mjs, run by spec-done (jobs 152, 104).
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L96 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L96:20261208202450368

### Turn lesson L101 into a check (spec-done): A core.mjs function promising a whole-call fallback when a j...

Ticket: #326

A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L101, for spec, grill)

```
A core.mjs function promising a whole-call fallback when a job's getter throws must read each field once inside its own try and pass plain snapshots ({ history, sloppyWork }) to helpers: sloppyRates and other never-throw helpers catch their own throws and return zeros, so the outer catch never fires (job 242, AC6).
```

**Seen in jobs:** `242-show-the-sloppy-work-rate-over-time-and`, `222-e9-12-spec-check-report-every-gap-in-one`, `237-e9-15-retire-lessons-that-stop-firing-so`, `112-e2-5-recurring-bugs-link-a-new-bug-to-ea`

**Drafted check (spec-done)**

```
Extend missingNullSafety in factory/lib/core.mjs (run by spec-done when probes.throwClaims is set): when the spec says a function's whole call falls back (archives nothing, gives null, returns the input) if any field read throws, refuse it unless ## Boundary probes has a row whose argument is built with Object.defineProperty and a getter that throws, expecting that fallback, and a row where a helper the function calls catches its own throw. Refusal: 'whole-call fallback claimed but no row puts a throwing getter behind a helper that catches (L101)'.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L101 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L101:20261209031532200

### Turn lesson L104 into a check (spec-done): Write every fixture that criteria or Boundary probes rows re...

Ticket: #292

A lesson in the factory's memory has gone wrong 9 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L104, for spec, grill)

```
Write every fixture that criteria or Boundary probes rows reuse or edit (a grill-N.md, a spec.md, a job.json) out in full in a fenced block under its name: title, every section, blank lines. Rows then state only what they change in it. A fixture given as a few quotes leaves the builder to invent the rest, and rows that edit unwritten text pin nothing (job 252, GRILL1).
```

**Seen in jobs:** `252-snapshot-each-round-s-spec-and-list-the`, `253-spec-check-must-answer-every-earlier-gap`, `214-turn-lesson-l39-into-a-check-spec-done-r`, `221-e9-11-find-the-rule-functions-a-spec-tou`, `103-e1-1-publish-each-job-s-record-where-the`, `105-e1-3-attribute-factory-commits-to-their`, `111-e2-4-a-simplification-reviewer-that-pref`, `112-e2-5-recurring-bugs-link-a-new-bug-to-ea`, `158-e8-11-agent-eval-set-replay-past-jobs-to`

**Drafted check (spec-done)**

```
missingFixtures in factory/lib/core.mjs, run by spec-done: collect every UPPER_CASE name of 3+ characters in a code span (e.g. GRILL_1, CRITERIA) that two or more Acceptance criteria or Boundary probes rows cite; each must head a fenced block in spec.md (the name alone, or as a heading, on the line above the fence). Refuse with 'fixture NAME is cited by AC<n> but not written out in full under its name'. Names defined in test/ or factory/ source (grep) are exempt.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L104 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L104:20261209050659036

### Turn lesson L106 into a check (spec-done): When a spec changes what a field, fact or label means (LoopR...

Ticket: #306

A lesson in the factory's memory has gone wrong 9 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L106, for spec, grill)

```
When a spec changes what a field, fact or label means (LoopRecord's repeated, a detectedSloppy source list), grep factory/lib/core.mjs and factory/bin/job.mjs for doc comments naming it and give each comment's new text in a criterion, as L51 asks for docs. A comment left describing the old meaning misleads the next agent that reads it (job 253, G1.6).
```

**Seen in jobs:** `253-spec-check-must-answer-every-earlier-gap`, `274-local-split-children-skip-intake-when-th`, `280-keep-a-job-s-briefs-from-changing-becaus`, `321-regenerate-only-the-stale-atlas-entries`, `323-let-agents-record-a-module-s-purpose-and`, `324-give-agents-fresh-research-notes-and-hav`, `115-e3-1-force-a-design-stage-by-rule-not-on`, `116-e3-2-a-surprise-found-during-the-build-s`, `112-e2-5-recurring-bugs-link-a-new-bug-to-ea`

**Drafted check (spec-done)**

```
spec-done: missingCommentImpact in factory/lib/core.mjs, run by spec-done like missingTestImpact, refuses a spec whose Plan names a function in factory/lib/core.mjs or factory/bin/job.mjs that the change alters unless a '## Comments that change' section lists each such function with the new text of its doc comment, or 'unchanged:' and a reason. The refusal names each function missing from the section.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L106 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L106:20261209063753036

### Turn lesson L107 into a check (spec-done): For each list a new core.mjs function returns or renders, st...

Ticket: #307

A lesson in the factory's memory has gone wrong 9 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L107, for spec, grill)

```
For each list a new core.mjs function returns or renders, state in the criteria its order (and which of repeated equal inputs pairs or wins), the separator for 2+ items, the wording for 0, and the exact predicate behind 'well-formed' or 'documented shape' (types, allowed values, empty arrays). Pin a 2-item, a 0 and a repeated case (job 254).
```

**Seen in jobs:** `254-round-2-spec-checks-read-only-the-spec-s`, `150-e8-3-explain-overspending-say-why-a-job`, `280-keep-a-job-s-briefs-from-changing-becaus`, `282-build-a-context-pack-once-per-job-after`, `319-build-a-hash-stamped-repo-atlas-with-a-j`, `320-store-research-notes-with-source-date-an`, `106-e1-4-job-timeline-view-in-the-dashboard`, `117-e3-3-stack-presets-with-detection-rails`, `159-e8-12-choose-the-cheapest-model-that-kee-r2`

**Drafted check (spec-done)**

```
spec-done: missingListShape in factory/lib/core.mjs, run by spec-done, refuses a spec whose API section declares a new core.mjs function that returns an array or renders a list unless a criterion naming that function states its order (and which of repeated equal inputs wins), its result for 0 items, and a 2-item result with the separator. The refusal names each function and which of the three is missing.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L107 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L107:20261209080838617

### Turn lesson L108 into a check (spec-done): A spec's growth criterion (linearGrowth, assertLinear in tes...

Ticket: #327

A lesson in the factory's memory has gone wrong 7 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L108, for spec, grill)

```
A spec's growth criterion (linearGrowth, assertLinear in test/hostile-inputs.mjs) covers every existing core.mjs helper the new code runs on untrusted text, not only new regexes: codeSpans is superlinear on backtick runs of distinct lengths with no closer, so take span bodies with spanBodies. List each reused helper's worst shape (job 254).
```

**Seen in jobs:** `254-round-2-spec-checks-read-only-the-spec-s`, `256-turn-lesson-l91-into-a-check-spec-done-w`, `216-turn-lesson-l41-into-a-check-spec-done-w`, `319-build-a-hash-stamped-repo-atlas-with-a-j`, `324-give-agents-fresh-research-notes-and-hav`, `110-e2-3-track-code-growth-per-job-and-over`, `117-e3-3-stack-presets-with-detection-rails`

**Drafted check (spec-done)**

```
Add missingGrowthShapes to factory/lib/core.mjs and run it in spec-done: keep a constant of core.mjs helpers that are superlinear on some input with that input's shape name (codeSpans and blankCode: 'unclosed backtick runs'). When the spec's Plan or a criterion names a function that calls one of them, refuse the spec unless a criterion that names linearGrowth or assertLinear also names that shape. Refusal: 'the plan reuses <helper> on untrusted text but no growth criterion covers <shape> (L108)'.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L108 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L108:20261209080839370

### Turn lesson L113 into a check (spec-done): When a spec's reader cuts text into words or tokens, state e...

Ticket: #328

A lesson in the factory's memory has gone wrong 8 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L113, for spec, grill)

```
When a spec's reader cuts text into words or tokens, state every boundary: the exact whitespace set (JavaScript /\s+/ or a named list), whether a removed piece such as a code span from spanRanges becomes a boundary or is joined over, and what an unpaired delimiter is. Pin each with a table row, including a no-break space and a lone CR (job 244, AC2).
```

**Seen in jobs:** `244-detect-a-review-or-build-note-that-cites`, `239-turn-lesson-l78-into-a-check-spec-done-a`, `216-turn-lesson-l41-into-a-check-spec-done-w`, `218-e9-8-promote-l26-blank-local-roots-at-ev`, `319-build-a-hash-stamped-repo-atlas-with-a-j`, `337-turn-lesson-l119-into-a-check-spec-done`, `108-e2-1-require-a-root-cause-section-in-eve`, `115-e3-1-force-a-design-stage-by-rule-not-on`

**Drafted check (spec-done)**

```
Add missingTokenBoundaryRows to factory/lib/core.mjs and run it in spec-done: when a spec's criteria or Plan say a reader splits text into words, tokens or lexes it (the words token, tokens, word boundary, lex, split on), refuse the spec unless its ## Boundary probes table has rows whose input holds a tab, a lone CR and a no-break space between two words, and a row with an unpaired delimiter. Refusal: 'the reader cuts text into tokens but Boundary probes pins no tab, lone CR, no-break space or unpaired delimiter (L113)'.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L113 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L113:20261209125924895

### Turn lesson L116 into a check (spec-done): Write each rule in one criterion; where another criterion, a...

Ticket: #308

A lesson in the factory's memory has gone wrong 21 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L116, for spec)

```
Write each rule in one criterion; where another criterion, a Decisions row or a Boundary probes row depends on it (white space before a paren, where a subject is taken from), cite that criterion's id instead of restating it. After each revision, grep spec.md for the rule's key words and make every mention agree (jobs 247, 239: criteria contradicted each other).
```

**Seen in jobs:** `247-detect-a-spec-check-gap-or-question-that`, `239-turn-lesson-l78-into-a-check-spec-done-a`, `279-report-cache-read-share-and-input-tokens`, `280-keep-a-job-s-briefs-from-changing-becaus`, `282-build-a-context-pack-once-per-job-after`, `237-e9-15-retire-lessons-that-stop-firing-so`, `320-store-research-notes-with-source-date-an`, `322-have-agents-read-the-repo-atlas-before-o`, `323-let-agents-record-a-module-s-purpose-and`, `324-give-agents-fresh-research-notes-and-hav`, `105-e1-3-attribute-factory-commits-to-their`, `109-e2-2-gate-check-a-bug-fix-s-regression-t`, `116-e3-2-a-surprise-found-during-the-build-s`, `104-e1-2-record-the-identity-of-every-agent`, `113-e2-6-gardener-job-propose-deleting-dead`, `112-e2-5-recurring-bugs-link-a-new-bug-to-ea`, `158-e8-11-agent-eval-set-replay-past-jobs-to`, `129-e5-1-tracker-and-code-host-interfaces-wi`, `117-e3-3-stack-presets-with-detection-rails`, `370-stack-preset-for-net-with-project-file-d`, `159-e8-12-choose-the-cheapest-model-that-kee-r2`

**Drafted check (spec-done)**

```
spec-done: missingCriterionCitations in factory/lib/core.mjs, run by spec-done in factory/bin/job.mjs, refuses a spec in which a quoted message, fallback or backticked value pinned by an acceptance criterion is restated in a Decisions row, an I/O trace step or a Plan step that cites no criterion id (e.g. 'see AC5'). The refusal lists each uncited restatement by line and names the criterion that pins it, so two copies of one rule cannot drift apart.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L116 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L116:20261210095635061

### Turn lesson L117 into a check (gate-check): In a review's '## What I checked', a line saying you ran a c...

Ticket: #309

A lesson in the factory's memory has gone wrong 15 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L117, for reviewers)

```
In a review's '## What I checked', a line saying you ran a command or test carries its result in the same list item: counts ('4 tests, 4 passed'), 'exit 0', or 'printed: `<line>`' (RUN_EVIDENCE in factory/lib/core.mjs). A bare 'passes' or 'in sync' after a run you did is recorded as review-run-claim-unbacked sloppy work.
```

**Seen in jobs:** `223-e9-13-agents-must-not-leave-background-s`, `220-e9-10-let-agents-run-the-real-mermaid-pa`, `212-e9-2-let-the-approver-send-fixable-must`, `293-tracker-split-never-files-a-ticket-keyed`, `219-e9-9-promote-l30-lint-regex-literals-in`, `217-e9-7-promote-l43-give-the-builder-the-ga`, `283-builder-reviewers-and-approver-start-fro`, `215-turn-lesson-l51-into-a-check-spec-done-w`, `320-store-research-notes-with-source-date-an`, `106-e1-4-job-timeline-view-in-the-dashboard`, `109-e2-2-gate-check-a-bug-fix-s-regression-t`, `104-e1-2-record-the-identity-of-every-agent`, `112-e2-5-recurring-bugs-link-a-new-bug-to-ea`, `361-eval-set-add-a-clean-spec-check-case`, `159-e8-12-choose-the-cheapest-model-that-kee-r2`

**Drafted check (gate-check)**

```
gate-check: recordVerdict in factory/bin/job.mjs refuses a review, as it refuses an empty 'What I checked', when unbackedRunClaims({ document: 'review', text, checks }) in factory/lib/core.mjs returns any item; the refusal names each line and asks for the count, exit code or printed line of the reviewer's own run (RUN_EVIDENCE), and the reviewer is run again. Add one sentence giving that evidence form to factory/REVIEW_CONTRACT.md beside the narrow re-run rule.
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L117 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L117:20261210195814037

### Turn lesson L118 into a check (spec-done): When a spec appends names to DEFAULT_CONFIG.probes.anchors i...

Ticket: #353

A lesson in the factory's memory has gone wrong 3 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L118, for spec, grill)

```
When a spec appends names to DEFAULT_CONFIG.probes.anchors in factory/lib/core.mjs, add them in the same order to the LATER array of the test 'boundary probes: the Markdown readers are anchors' in test/core.test.mjs, and list that test in Tests that change: it deepEquals the whole anchor order, so a name left out of LATER fails it (jobs 224, 237).
```

**Seen in jobs:** `224-e9-14-run-the-spec-check-for-docs-jobs-t`, `237-e9-15-retire-lessons-that-stop-firing-so`, `115-e3-1-force-a-design-stage-by-rule-not-on`

**Drafted check (spec-done)**

```
spec-done refuses a spec whose Plan or a criterion adds a name to DEFAULT_CONFIG.probes.anchors in factory/lib/core.mjs unless its ## Tests that change lists the test 'boundary probes: the Markdown readers are anchors' and every test in test/core.test.mjs that deep-equals a slice of probes.anchors. New missingAnchorTests in factory/lib/core.mjs, run by spec-done (jobs 224, 237, 115).
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L118 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L118:20261211014627691

### Turn lesson L120 into a check (spec-done): A criterion saying a function never throws "for any value" c...

Ticket: #354

A lesson in the factory's memory has gone wrong 4 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L120, for spec, grill)

```
A criterion saying a function never throws "for any value" covers values beyond null: run Symbol(), 10n, an object whose getter or valueOf throws and a Proxy through every coercion and field read in node (Date.parse(Symbol()) and new Date(10n) throw; cfg?.probes?.x runs a getter). Pin a Symbol and a throwing-getter row, or narrow the claim to JSON values (jobs 215, 320).
```

**Seen in jobs:** `215-turn-lesson-l51-into-a-check-spec-done-w`, `320-store-research-notes-with-source-date-an`, `104-e1-2-record-the-identity-of-every-agent`, `117-e3-3-stack-presets-with-detection-rails`

**Drafted check (spec-done)**

```
When probes.throwClaims is set, missingNullSafety in factory/lib/core.mjs also refuses a spec whose criterion says a function never throws for any value unless that criterion or a Boundary probes row gives a Symbol() input and an object whose getter or toString throws; a spec may instead narrow the claim to 'any JSON value' (jobs 215, 320, 104).
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L120 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L120:20261211195406178

### Turn lesson L121 into a check (spec-done): Before a spec adds a top-level name or a new file under test...

Ticket: #355

A lesson in the factory's memory has gone wrong 5 times, at or over `memory.promoteAfter` (3). Advice is not working: it needs a check.

**The lesson** (L121, for spec, grill, builder)

```
Before a spec adds a top-level name or a new file under test/, grep test/ for the name and for tests that read every test file: test/core.test.mjs already declares short top-level consts such as swap, counts and edited (a second const is a SyntaxError), and its import-lists test reads every .mjs under test/, so new files keep one imported name per line (jobs 321, 106).
```

**Seen in jobs:** `321-regenerate-only-the-stale-atlas-entries`, `106-e1-4-job-timeline-view-in-the-dashboard`, `109-e2-2-gate-check-a-bug-fix-s-regression-t`, `111-e2-4-a-simplification-reviewer-that-pref`, `117-e3-3-stack-presets-with-detection-rails`

**Drafted check (spec-done)**

```
spec-done reads every top-level const name the spec's fenced fixture blocks and Plan declare for a file under test/, searches that file in the worktree for a line starting 'const <name>' followed by a space or '=', and refuses with 'test/<file> already declares const <name> at line <n>; rename it'. New missingFreshTestNames in factory/lib/core.mjs, run by spec-done (jobs 109, 111).
```

**Done when** the check is on the default branch and someone has run `node factory/bin/job.mjs lesson landed L121 --check "<what and where>"`. Until then, every job whose brief carries this lesson answers it in the `## Lessons waiting for a check` table of its spec check. Closing this ticket without a check leaves the lesson waiting.

---
Filed automatically by the software factory from its lessons.
Factory-Source: lesson:L121:20261211195413295

## Checks that landed

- [L14] missingIoTrace in factory/lib/core.mjs, run by spec-done (landed 2026-12-08)
- [L26] hostText in factory/bin/job.mjs and the body-sink scan in test/core.test.mjs (landed 2026-12-10)
- [L39] spec-done refuses a spec whose ## Self-check table lacks a traced row per criterion (missingSelfCheck, #214) (landed 2026-12-09)
- [L41] missingDecisionTables in factory/lib/core.mjs, run by spec-done (#216, merged in #325) (landed 2026-12-11)
- [L43] node factory/bin/job.mjs note-check <job> (factory/bin/job.mjs), run by the builder before hand-back (.claude/agents/factory-builder.md) (landed 2026-12-10)
- [L51] missingDocImpact in factory/lib/core.mjs, run by spec-done (landed 2026-12-11)
- [L69] missingBoundaryProbes in factory/lib/core.mjs, run by spec-done: it refused job 319's spec when its Plan named stringList, a helper of anchors (landed 2026-12-11)
- [L78] missingNullSafety in factory/lib/core.mjs, run by spec-done when probes.throwClaims is set (#239) (landed 2026-12-10)
- [L91] missingTestImpact in factory/lib/core.mjs, run by spec-done (#256) (landed 2026-12-09)
- [L119] missingKnownGaps in factory/lib/core.mjs, run eighth by spec-done when probes.knownGaps is set (#337, PR #341) (landed 2026-12-11)

## All lessons

**Design**
- Before a rule claims another tool accepts or rejects an input (mermaid, YAML, a CLI), run the real tool, not a reading of its grammar: for mermaid, put the probes as mermaid fences in a file, run node test/tools/mermaid-oracle.mjs --file on it, cite its output (exit 2 is no answer). If you cannot, put each probe in one grill question for a human. Job 184 misread ~~~ and edge text: 4 human rounds. (this has gone wrong 2 times) [L68]

**Spec writer**
- When a spec changes what a job.mjs command refuses, writes or decides, grep for the behaviour's own words ('hard to reverse', 'always goes to review'), not just function names, in .claude/skills/factory/SKILL.md, .claude/agents/factory-*.md, docs/*.md (how-it-works, production), README.md, factory/REVIEW_CONTRACT.md and factory/DESIGN.md; give each line's new text in one criterion (job 115). (this has gone wrong 38 times) [L51]
- Run every criterion's setup and expected values through the code and the spec's own rules before handing off. create <n> calls gh issue view, so a FACTORY_NO_GH test creates the job with makeHost's stub on and sets FACTORY_NO_GH for later commands only. Orders come from the producing function (validateTickets' layers), not fixture order (job 34: AC22, AC3, AC20). (this has gone wrong 33 times) [L39]
- Write each rule in one criterion; where another criterion, a Decisions row or a Boundary probes row depends on it (white space before a paren, where a subject is taken from), cite that criterion's id instead of restating it. After each revision, grep spec.md for the rule's key words and make every mention agree (jobs 247, 239: criteria contradicted each other). (this has gone wrong 21 times) [L116]
- When a spec classifies inputs in a decision table (candidate files, config entries, CLI args), make the rows exhaustive and exclusive: add a row for when the classifying call itself throws (statSync on a dangling link gives ENOENT), and say which message wins when two rows apply to one input set. Put both cases in a criterion (job 99). (this has gone wrong 19 times) [L41]
- Each limit a spec accepts (an Out of scope item, an Assumption, input the new code does not read or scan, state only this checkout holds) gets a bullet under '## Known gaps' in factory/DESIGN.md, with the bullet's exact text in a criterion. Put a new aid under the DESIGN.md section it belongs to (Tasks, not Brakes, for an aid that blocks nothing) (jobs 282, 237). (this has gone wrong 19 times) [L119]
- Each branch a criterion or I/O trace step names gets a test input that reaches it, named in the Test plan (a stub with merge: { code: 1 }, a fixture). A CLI branch taken only when a never-throw core.mjs function returns its error shape (buildAtlas reason error) has no input in test/job.test.mjs: test it on that shape in core.mjs or drop it (jobs 211, 319, 321, 324). (this has gone wrong 13 times) [L88]
- When a spec picks one method over an existing near alternative (per-visit times vs stageDurations' per-job total in core.mjs), give at least one criterion a fixture where the two methods disagree, and state both values in it (e.g. not marked; stageDurations(job, now).build is 61 min). A test both methods pass pins nothing (job 91, AC12). (this has gone wrong 11 times) [L52]
- When a spec writes agent text describing what a reader refuses or holds (factory-grill.md on parseGrill), list the full set from the code constant, e.g. all seven GRILL_LABEL words CLAIM_HELD matches in any case anywhere on the line, never a few examples; an agent avoids only what it is told and writes the rest (job 93, gap 2). (this has gone wrong 11 times) [L61]
- When a spec changes what a core.mjs function returns (a new key, a new rule in a list, a new required marker, a new list entry), grep test/ and bench/cases/ for every deepEqual on that function's output and every fixture its reader parses, and write the rule for the whole class plus each line with its new value in Plan. Job 151 took 3 spec rounds listing them piecemeal. (this has gone wrong 10 times) [L91]
- spec-done requires a ## I/O trace for every probes.traceAnchors name (format in factory-spec.md). Every other sentence about when a gate or merge step runs (Assumptions, Decisions, risk notes) cites the trace step that shows it and must agree with it: job 193's Assumption said the checks run 'moments later' than the bench, but runGate skips them on a scan problem (step 9). (this has gone wrong 9 times) [L14]
- Write every fixture that criteria or Boundary probes rows reuse or edit (a grill-N.md, a spec.md, a job.json) out in full in a fenced block under its name: title, every section, blank lines. Rows then state only what they change in it. A fixture given as a few quotes leaves the builder to invent the rest, and rows that edit unwritten text pin nothing (job 252, GRILL1). (this has gone wrong 9 times) [L104]
- When a spec changes what a field, fact or label means (LoopRecord's repeated, a detectedSloppy source list), grep factory/lib/core.mjs and factory/bin/job.mjs for doc comments naming it and give each comment's new text in a criterion, as L51 asks for docs. A comment left describing the old meaning misleads the next agent that reads it (job 253, G1.6). (this has gone wrong 9 times) [L106]
- For each list a new core.mjs function returns or renders, state in the criteria its order (and which of repeated equal inputs pairs or wins), the separator for 2+ items, the wording for 0, and the exact predicate behind 'well-formed' or 'documented shape' (types, allowed values, empty arrays). Pin a 2-item, a 0 and a repeated case (job 254). (this has gone wrong 9 times) [L107]
- A core.mjs function the spec says never throws must not destructure its argument in the signature: f(x, { bench } = {}) throws a TypeError on null, since defaults apply only to undefined. Take the argument whole and read fields only when isPlain(arg) in factory/lib/core.mjs; give null and [null] calls in a criterion (job 193). (this has gone wrong 8 times) [L78]
- When a spec's reader cuts text into words or tokens, state every boundary: the exact whitespace set (JavaScript /\s+/ or a named list), whether a removed piece such as a code span from spanRanges becomes a boundary or is joined over, and what an unpaired delimiter is. Pin each with a table row, including a no-break space and a lone CR (job 244, AC2). (this has gone wrong 8 times) [L113]
- Budget a spec at slop.maxDiffLines (800), the target, counted as scanDiff does: added plus removed, minus slop.generated paths. Count generated files line by line and aim about 40 under the target. Going over is only a reviewer flag; slop.diffCeiling (default 2x) blocks, so never cut needed scope or tests to fit. (this has gone wrong 7 times) [L3]
- Word a block reason so it still reads once its local paths are blanked. (this has gone wrong 7 times) [L26]
- A spec's growth criterion (linearGrowth, assertLinear in test/hostile-inputs.mjs) covers every existing core.mjs helper the new code runs on untrusted text, not only new regexes: codeSpans is superlinear on backtick runs of distinct lengths with no closer, so take span bodies with spanBodies. List each reused helper's worst shape (job 254). (this has gone wrong 7 times) [L108]
- A change to a helper whose caller is in probes.anchors (citedPath -> itemEvidence) changes what that anchor decides: name the anchor in the spec body and write ## Boundary probes. specAnchors skips Out of scope and Assumptions, so parking it there dodges the brake. Check membership with `grep -n "'itemEvidence'" factory/lib/core.mjs`; the list runs past line 200 (job 199). (this has gone wrong 5 times) [L69]
- When a spec adds a job.mjs command or file write that a second run can overlap (a background wait, a store write, a temp-then-rename), settle in the first draft: a temp name unique to the run, a lock created with its content in one step (no empty-file window), what a stale lock does, and that the run reloads job.json before saveJob (jobs 211, 319, 320, 103). (this has gone wrong 5 times) [L87]
- Before a spec adds a top-level name or a new file under test/, grep test/ for the name and for tests that read every test file: test/core.test.mjs already declares short top-level consts such as swap, counts and edited (a second const is a SyntaxError), and its import-lists test reads every .mjs under test/, so new files keep one imported name per line (jobs 321, 106). (this has gone wrong 5 times) [L121]
- When code builds an object keyed by free-text input (CLI flags such as --stage, --model, labels, titles), create each entry only when !Object.hasOwn(obj, key); a key like 'constructor' or 'toString' otherwise hits the inherited member and is lost. Write this into the spec's plan, not just the code. (this has gone wrong 4 times) [L7]
- Tool calls can decode a backslash escape to its character when writing a file: job 22 wrote a bare A for backslash-u-0041, job 243 a real line break for backslash-n inside AC18's JS literal, splitting the criterion. After writing, grep the file for each escape; if gone, spell it in words, and in tests build it at runtime: String.fromCharCode(92) + 'n'. (this has gone wrong 4 times) [L37]
- Text the new code did not write itself (git or child-process stderr, another job's title, PR url or paths, transcripts, external JSON) is length-bounded and shape-checked, with the repository root and tmpdir() replaced by relative forms, before it is printed, stored in a record or put in a brief. Give each such value a criterion with an over-long and an absolute-path input (jobs 112, 158). (this has gone wrong 4 times) [L46]
- A spec reading items under a heading in factory Markdown reuses core.mjs: fenced(text, true) (any-indent fences) plus commentedLines, and grillItems' continuation rule copied, not changed (parseGrill uses it). End the section outside a fence on /^ {0,3}#{1,2}(?:[ \t]|$)/ or a setext line /^ {0,3}(?:=+|-+)[ \t]*$/, comment or not; a step starting with a fence is not an item (job 89). (this has gone wrong 4 times) [L50]
- In a spec's ## Boundary probes, state what each row's test asserts: the exact rule list (rules(r) in test/core.test.mjs), plus status, files and byHand where the row gives them, not just pass or hold. Then run every row on the unfixed code with those assertions and mark each row that fails 'changes', listing the red set in Plan step 1 (job 199). (this has gone wrong 4 times) [L70]
- Each new bench/cases case must fail without the new rule. A block case is detected by the new rule alone: bench/adapter.mjs turns every existing check into a signal and scoreCase counts any, so name the new rule's signal as its only block signal and assert it in test/bench.test.mjs. A clean case holds the input the rule would fire on if its exemption broke (jobs 152, 247, 274, 275). (this has gone wrong 4 times) [L94]
- A core.mjs function promising a whole-call fallback when a job's getter throws must read each field once inside its own try and pass plain snapshots ({ history, sloppyWork }) to helpers: sloppyRates and other never-throw helpers catch their own throws and return zeros, so the outer catch never fires (job 242, AC6). (this has gone wrong 4 times) [L101]
- A criterion saying a function never throws "for any value" covers values beyond null: run Symbol(), 10n, an object whose getter or valueOf throws and a Proxy through every coercion and field read in node (Date.parse(Symbol()) and new Date(10n) throw; cfg?.probes?.x runs a getter). Pin a Symbol and a throwing-getter row, or narrow the claim to JSON values (jobs 215, 320). (this has gone wrong 4 times) [L120]
- Every regex scanDiff in factory/lib/core.mjs runs reads untrusted diff text: keep quantifiers that can match the same character apart (fold \s*(?:...)?\s* into the group; no (a+)+). The test 'every scan regex runs in linear time' in test/core.test.mjs times all of SCAN_PATTERNS; table rows join it by construction, a new standalone regex constant must be added to SCAN_PATTERNS. (this has gone wrong 3 times) [L30]
- When a spec adds a stored record with a writer and a reader in core.mjs (changePromotion and promotionOf), require a round trip in a criterion: for every accepted change, reader(result, cfg) deep-equals what was stored, with the caller's cfg passed through, never the cfg = DEFAULT_CONFIG default. Include a lesson or job missing optional fields (no updatedAt) (job 152). (this has gone wrong 3 times) [L96]
- When a spec appends names to DEFAULT_CONFIG.probes.anchors in factory/lib/core.mjs, add them in the same order to the LATER array of the test 'boundary probes: the Markdown readers are anchors' in test/core.test.mjs, and list that test in Tests that change: it deepEquals the whole anchor order, so a name left out of LATER fails it (jobs 224, 237). (this has gone wrong 3 times) [L118]
- Repo files are CRLF in a Windows checkout (core.autocrlf=true here and on Windows CI). A test that reads a repo file never assumes LF: split on /\r?\n/, match /^...\r?$/m, or normalise CRLF to LF before cutting a function out of source with indexOf on a newline-brace-newline string, as tests on factory/bin/job.mjs do (job 323 failed every Windows CI runner). (this has gone wrong 2 times) [L24]
- Before a rule claims another tool accepts or rejects an input (mermaid, YAML, a CLI), run the real tool, not a reading of its grammar: for mermaid, put the probes as mermaid fences in a file, run node test/tools/mermaid-oracle.mjs --file on it, cite its output (exit 2 is no answer). If you cannot, put each probe in one grill question for a human. Job 184 misread ~~~ and edge text: 4 human rounds. (this has gone wrong 2 times) [L68]
- A config or branch string (a check cmd, a path) printed into blockedReason, an issue comment, a PR body or a gate-N.md line has its LINE_BREAKERS (factory/lib/core.mjs) replaced with a space, as renderCheck does; a JSON string may hold \n. Give one criterion with a newline in the value (job 226). (this has gone wrong 2 times) [L86]
- When a spec adds or edits a GitHub Actions workflow, pin each action to the full commit SHA of its newest exact release tag (vX.Y.Z, dereferenced if annotated; check with git ls-remote --tags), and write that exact tag in the trailing comment, never the moving major tag (# v7). Put the tag form in a criterion (job 99). [L42]
- When an issue both names a reference ('the old ASCII diagram was the right level of detail', a past commit) and gives a draft, open the reference (git show <sha>:README.md) and list each element the draft drops (sources, spec check, human stops). Keep them, or record each drop in 'Decisions that are hard to reverse' so the approver sees it (job 207). [L80]
- Any helper refresh() calls in factory/dashboard/index.html must never throw on malformed stats (non-object month, null byStage, non-finite rate): refresh has one catch that replaces #s-updated with 'Dashboard server is not responding' and skips every stat after the throw. Spec the fallback cell ('–') and list null and wrong-type inputs in a criterion (job 242). [L102]

**Spec check**
- When a spec changes what a job.mjs command refuses, writes or decides, grep for the behaviour's own words ('hard to reverse', 'always goes to review'), not just function names, in .claude/skills/factory/SKILL.md, .claude/agents/factory-*.md, docs/*.md (how-it-works, production), README.md, factory/REVIEW_CONTRACT.md and factory/DESIGN.md; give each line's new text in one criterion (job 115). (this has gone wrong 38 times) [L51]
- Run every criterion's setup and expected values through the code and the spec's own rules before handing off. create <n> calls gh issue view, so a FACTORY_NO_GH test creates the job with makeHost's stub on and sets FACTORY_NO_GH for later commands only. Orders come from the producing function (validateTickets' layers), not fixture order (job 34: AC22, AC3, AC20). (this has gone wrong 33 times) [L39]
- When a spec classifies inputs in a decision table (candidate files, config entries, CLI args), make the rows exhaustive and exclusive: add a row for when the classifying call itself throws (statSync on a dangling link gives ENOENT), and say which message wins when two rows apply to one input set. Put both cases in a criterion (job 99). (this has gone wrong 19 times) [L41]
- Each limit a spec accepts (an Out of scope item, an Assumption, input the new code does not read or scan, state only this checkout holds) gets a bullet under '## Known gaps' in factory/DESIGN.md, with the bullet's exact text in a criterion. Put a new aid under the DESIGN.md section it belongs to (Tasks, not Brakes, for an aid that blocks nothing) (jobs 282, 237). (this has gone wrong 19 times) [L119]
- Each branch a criterion or I/O trace step names gets a test input that reaches it, named in the Test plan (a stub with merge: { code: 1 }, a fixture). A CLI branch taken only when a never-throw core.mjs function returns its error shape (buildAtlas reason error) has no input in test/job.test.mjs: test it on that shape in core.mjs or drop it (jobs 211, 319, 321, 324). (this has gone wrong 13 times) [L88]
- When a spec picks one method over an existing near alternative (per-visit times vs stageDurations' per-job total in core.mjs), give at least one criterion a fixture where the two methods disagree, and state both values in it (e.g. not marked; stageDurations(job, now).build is 61 min). A test both methods pass pins nothing (job 91, AC12). (this has gone wrong 11 times) [L52]
- When a spec writes agent text describing what a reader refuses or holds (factory-grill.md on parseGrill), list the full set from the code constant, e.g. all seven GRILL_LABEL words CLAIM_HELD matches in any case anywhere on the line, never a few examples; an agent avoids only what it is told and writes the rest (job 93, gap 2). (this has gone wrong 11 times) [L61]
- When a spec changes what a core.mjs function returns (a new key, a new rule in a list, a new required marker, a new list entry), grep test/ and bench/cases/ for every deepEqual on that function's output and every fixture its reader parses, and write the rule for the whole class plus each line with its new value in Plan. Job 151 took 3 spec rounds listing them piecemeal. (this has gone wrong 10 times) [L91]
- spec-done requires a ## I/O trace for every probes.traceAnchors name (format in factory-spec.md). Every other sentence about when a gate or merge step runs (Assumptions, Decisions, risk notes) cites the trace step that shows it and must agree with it: job 193's Assumption said the checks run 'moments later' than the bench, but runGate skips them on a scan problem (step 9). (this has gone wrong 9 times) [L14]
- Write every fixture that criteria or Boundary probes rows reuse or edit (a grill-N.md, a spec.md, a job.json) out in full in a fenced block under its name: title, every section, blank lines. Rows then state only what they change in it. A fixture given as a few quotes leaves the builder to invent the rest, and rows that edit unwritten text pin nothing (job 252, GRILL1). (this has gone wrong 9 times) [L104]
- When a spec changes what a field, fact or label means (LoopRecord's repeated, a detectedSloppy source list), grep factory/lib/core.mjs and factory/bin/job.mjs for doc comments naming it and give each comment's new text in a criterion, as L51 asks for docs. A comment left describing the old meaning misleads the next agent that reads it (job 253, G1.6). (this has gone wrong 9 times) [L106]
- For each list a new core.mjs function returns or renders, state in the criteria its order (and which of repeated equal inputs pairs or wins), the separator for 2+ items, the wording for 0, and the exact predicate behind 'well-formed' or 'documented shape' (types, allowed values, empty arrays). Pin a 2-item, a 0 and a repeated case (job 254). (this has gone wrong 9 times) [L107]
- A core.mjs function the spec says never throws must not destructure its argument in the signature: f(x, { bench } = {}) throws a TypeError on null, since defaults apply only to undefined. Take the argument whole and read fields only when isPlain(arg) in factory/lib/core.mjs; give null and [null] calls in a criterion (job 193). (this has gone wrong 8 times) [L78]
- When a spec's reader cuts text into words or tokens, state every boundary: the exact whitespace set (JavaScript /\s+/ or a named list), whether a removed piece such as a code span from spanRanges becomes a boundary or is joined over, and what an unpaired delimiter is. Pin each with a table row, including a no-break space and a lone CR (job 244, AC2). (this has gone wrong 8 times) [L113]
- Word a block reason so it still reads once its local paths are blanked. (this has gone wrong 7 times) [L26]
- A spec's growth criterion (linearGrowth, assertLinear in test/hostile-inputs.mjs) covers every existing core.mjs helper the new code runs on untrusted text, not only new regexes: codeSpans is superlinear on backtick runs of distinct lengths with no closer, so take span bodies with spanBodies. List each reused helper's worst shape (job 254). (this has gone wrong 7 times) [L108]
- A change to a helper whose caller is in probes.anchors (citedPath -> itemEvidence) changes what that anchor decides: name the anchor in the spec body and write ## Boundary probes. specAnchors skips Out of scope and Assumptions, so parking it there dodges the brake. Check membership with `grep -n "'itemEvidence'" factory/lib/core.mjs`; the list runs past line 200 (job 199). (this has gone wrong 5 times) [L69]
- When a spec adds a job.mjs command or file write that a second run can overlap (a background wait, a store write, a temp-then-rename), settle in the first draft: a temp name unique to the run, a lock created with its content in one step (no empty-file window), what a stale lock does, and that the run reloads job.json before saveJob (jobs 211, 319, 320, 103). (this has gone wrong 5 times) [L87]
- Before a spec adds a top-level name or a new file under test/, grep test/ for the name and for tests that read every test file: test/core.test.mjs already declares short top-level consts such as swap, counts and edited (a second const is a SyntaxError), and its import-lists test reads every .mjs under test/, so new files keep one imported name per line (jobs 321, 106). (this has gone wrong 5 times) [L121]
- Tool calls can decode a backslash escape to its character when writing a file: job 22 wrote a bare A for backslash-u-0041, job 243 a real line break for backslash-n inside AC18's JS literal, splitting the criterion. After writing, grep the file for each escape; if gone, spell it in words, and in tests build it at runtime: String.fromCharCode(92) + 'n'. (this has gone wrong 4 times) [L37]
- Text the new code did not write itself (git or child-process stderr, another job's title, PR url or paths, transcripts, external JSON) is length-bounded and shape-checked, with the repository root and tmpdir() replaced by relative forms, before it is printed, stored in a record or put in a brief. Give each such value a criterion with an over-long and an absolute-path input (jobs 112, 158). (this has gone wrong 4 times) [L46]
- A spec reading items under a heading in factory Markdown reuses core.mjs: fenced(text, true) (any-indent fences) plus commentedLines, and grillItems' continuation rule copied, not changed (parseGrill uses it). End the section outside a fence on /^ {0,3}#{1,2}(?:[ \t]|$)/ or a setext line /^ {0,3}(?:=+|-+)[ \t]*$/, comment or not; a step starting with a fence is not an item (job 89). (this has gone wrong 4 times) [L50]
- In a spec's ## Boundary probes, state what each row's test asserts: the exact rule list (rules(r) in test/core.test.mjs), plus status, files and byHand where the row gives them, not just pass or hold. Then run every row on the unfixed code with those assertions and mark each row that fails 'changes', listing the red set in Plan step 1 (job 199). (this has gone wrong 4 times) [L70]
- Each new bench/cases case must fail without the new rule. A block case is detected by the new rule alone: bench/adapter.mjs turns every existing check into a signal and scoreCase counts any, so name the new rule's signal as its only block signal and assert it in test/bench.test.mjs. A clean case holds the input the rule would fire on if its exemption broke (jobs 152, 247, 274, 275). (this has gone wrong 4 times) [L94]
- A core.mjs function promising a whole-call fallback when a job's getter throws must read each field once inside its own try and pass plain snapshots ({ history, sloppyWork }) to helpers: sloppyRates and other never-throw helpers catch their own throws and return zeros, so the outer catch never fires (job 242, AC6). (this has gone wrong 4 times) [L101]
- A criterion saying a function never throws "for any value" covers values beyond null: run Symbol(), 10n, an object whose getter or valueOf throws and a Proxy through every coercion and field read in node (Date.parse(Symbol()) and new Date(10n) throw; cfg?.probes?.x runs a getter). Pin a Symbol and a throwing-getter row, or narrow the claim to JSON values (jobs 215, 320). (this has gone wrong 4 times) [L120]
- Every regex scanDiff in factory/lib/core.mjs runs reads untrusted diff text: keep quantifiers that can match the same character apart (fold \s*(?:...)?\s* into the group; no (a+)+). The test 'every scan regex runs in linear time' in test/core.test.mjs times all of SCAN_PATTERNS; table rows join it by construction, a new standalone regex constant must be added to SCAN_PATTERNS. (this has gone wrong 3 times) [L30]
- When a spec adds a stored record with a writer and a reader in core.mjs (changePromotion and promotionOf), require a round trip in a criterion: for every accepted change, reader(result, cfg) deep-equals what was stored, with the caller's cfg passed through, never the cfg = DEFAULT_CONFIG default. Include a lesson or job missing optional fields (no updatedAt) (job 152). (this has gone wrong 3 times) [L96]
- When a spec appends names to DEFAULT_CONFIG.probes.anchors in factory/lib/core.mjs, add them in the same order to the LATER array of the test 'boundary probes: the Markdown readers are anchors' in test/core.test.mjs, and list that test in Tests that change: it deepEquals the whole anchor order, so a name left out of LATER fails it (jobs 224, 237). (this has gone wrong 3 times) [L118]
- Before a rule claims another tool accepts or rejects an input (mermaid, YAML, a CLI), run the real tool, not a reading of its grammar: for mermaid, put the probes as mermaid fences in a file, run node test/tools/mermaid-oracle.mjs --file on it, cite its output (exit 2 is no answer). If you cannot, put each probe in one grill question for a human. Job 184 misread ~~~ and edge text: 4 human rounds. (this has gone wrong 2 times) [L68]

**Builder**
- Each branch a criterion or I/O trace step names gets a test input that reaches it, named in the Test plan (a stub with merge: { code: 1 }, a fixture). A CLI branch taken only when a never-throw core.mjs function returns its error shape (buildAtlas reason error) has no input in test/job.test.mjs: test it on that shape in core.mjs or drop it (jobs 211, 319, 321, 324). (this has gone wrong 13 times) [L88]
- A core.mjs function the spec says never throws must not destructure its argument in the signature: f(x, { bench } = {}) throws a TypeError on null, since defaults apply only to undefined. Take the argument whole and read fields only when isPlain(arg) in factory/lib/core.mjs; give null and [null] calls in a criterion (job 193). (this has gone wrong 8 times) [L78]
- Before a spec adds a top-level name or a new file under test/, grep test/ for the name and for tests that read every test file: test/core.test.mjs already declares short top-level consts such as swap, counts and edited (a second const is a SyntaxError), and its import-lists test reads every .mjs under test/, so new files keep one imported name per line (jobs 321, 106). (this has gone wrong 5 times) [L121]
- When code builds an object keyed by free-text input (CLI flags such as --stage, --model, labels, titles), create each entry only when !Object.hasOwn(obj, key); a key like 'constructor' or 'toString' otherwise hits the inherited member and is lost. Write this into the spec's plan, not just the code. (this has gone wrong 4 times) [L7]
- Tool calls can decode a backslash escape to its character when writing a file: job 22 wrote a bare A for backslash-u-0041, job 243 a real line break for backslash-n inside AC18's JS literal, splitting the criterion. After writing, grep the file for each escape; if gone, spell it in words, and in tests build it at runtime: String.fromCharCode(92) + 'n'. (this has gone wrong 4 times) [L37]
- Text the new code did not write itself (git or child-process stderr, another job's title, PR url or paths, transcripts, external JSON) is length-bounded and shape-checked, with the repository root and tmpdir() replaced by relative forms, before it is printed, stored in a record or put in a brief. Give each such value a criterion with an over-long and an absolute-path input (jobs 112, 158). (this has gone wrong 4 times) [L46]
- Each new bench/cases case must fail without the new rule. A block case is detected by the new rule alone: bench/adapter.mjs turns every existing check into a signal and scoreCase counts any, so name the new rule's signal as its only block signal and assert it in test/bench.test.mjs. A clean case holds the input the rule would fire on if its exemption broke (jobs 152, 247, 274, 275). (this has gone wrong 4 times) [L94]
- Every regex scanDiff in factory/lib/core.mjs runs reads untrusted diff text: keep quantifiers that can match the same character apart (fold \s*(?:...)?\s* into the group; no (a+)+). The test 'every scan regex runs in linear time' in test/core.test.mjs times all of SCAN_PATTERNS; table rows join it by construction, a new standalone regex constant must be added to SCAN_PATTERNS. (this has gone wrong 3 times) [L30]
- In build-N.md, cite each criterion's evidence as a committed file path (src/x.ts), never a folder, temp path, <worktree> placeholder or URL, or write 'Verified by hand: <how>'; include the 'Probes beyond the spec' table. After committing, run node factory/bin/job.mjs note-check <job> and fix what it lists (jobs 101, 148, 192). (this has gone wrong 3 times) [L43]
- Repo files are CRLF in a Windows checkout (core.autocrlf=true here and on Windows CI). A test that reads a repo file never assumes LF: split on /\r?\n/, match /^...\r?$/m, or normalise CRLF to LF before cutting a function out of source with indexOf on a newline-brace-newline string, as tests on factory/bin/job.mjs do (job 323 failed every Windows CI runner). (this has gone wrong 2 times) [L24]
- A config or branch string (a check cmd, a path) printed into blockedReason, an issue comment, a PR body or a gate-N.md line has its LINE_BREAKERS (factory/lib/core.mjs) replaced with a space, as renderCheck does; a JSON string may hold \n. Give one criterion with a newline in the value (job 226). (this has gone wrong 2 times) [L86]
- When a spec adds or edits a GitHub Actions workflow, pin each action to the full commit SHA of its newest exact release tag (vX.Y.Z, dereferenced if annotated; check with git ls-remote --tags), and write that exact tag in the trailing comment, never the moving major tag (# v7). Put the tag form in a criterion (job 99). [L42]
- Any helper refresh() calls in factory/dashboard/index.html must never throw on malformed stats (non-object month, null byStage, non-finite rate): refresh has one catch that replaces #s-updated with 'Dashboard server is not responding' and skips every stat after the throw. Spec the fallback cell ('–') and list null and wrong-type inputs in a criterion (job 242). [L102]
- In build-N.md, a line saying you ran a command (Verified by hand: ran npm test) carries its result in the same list item: exit 0, counts (612 tests, 612 passed) or printed: followed by the quoted output line (RUN_EVIDENCE in factory/lib/core.mjs). A bare passed is recorded as run-claim-unbacked sloppy work. [L122]

**Reviewers**
- In a review's '## What I checked', a line saying you ran a command or test carries its result in the same list item: counts ('4 tests, 4 passed'), 'exit 0', or 'printed: `<line>`' (RUN_EVIDENCE in factory/lib/core.mjs). A bare 'passes' or 'in sync' after a run you did is recorded as review-run-claim-unbacked sloppy work. (this has gone wrong 15 times) [L117]

## Archived

These lessons are left out of the briefs of jobs planned from now on: no job sighted them in `memory.retireAfterJobs` counted jobs they apply to. A sighting or `node factory/bin/job.mjs lesson unarchive <id>` brings one back.

- [L54] Text a spec writes into .claude/agents/*.md or SKILL.md gives a reason that holds in every harness: state the consequence (if you hand back before the check ends, nobody acts on its result) rather than a claim about what the harness reports; Claude Code does notify when a background command exits (job 91, AC1). (archived 2026-12-13; seen 2 times)
- [L74] Before readFileSync on a path a branch put in the worktree (conflicted or changed files), check lstatSync(p).isFile(): a symlink side stays a link, and following it to a FIFO or /dev/zero hangs the gate. If the bytes are written back, decode with new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }); the default drops a byte-order mark (job 191). (archived 2026-12-13; seen 2 times)
- [L110] A change that makes the gate or verdict record something new (a sloppyWork entry, a count in job.json) is a gate change under CLAUDE.md's bench rule, even when no outcome changes: add a planted bench/cases case, a clean case and a scorecard row counting the detector's hits, so silencing or over-firing it moves a number (job 243). (archived 2026-12-13; seen 2 times)
- [L103] When a spec adds an argument to a core.mjs renderer (renderBrief, renderFindings), grep factory/bin/job.mjs for every call (writeBrief, commands.brief, commands.queue) and say in Plan what each passes. Feed callers that must agree through one helper, and add a criterion that `job.mjs brief <id> --role grill` prints what brief-grill.md holds (job 252). (archived 2026-12-11; seen 2 times)
- [L115] When a spec's normaliser decides two texts are equal (reworded, unchanged, duplicate), list every character each step removes or folds and give each a criterion pair where that removal hides a real change: -1 vs 1, .gitignore vs gitignore, **kwargs vs kwargs, 'null' vs 'NULL', a row of - cells. Strip only the reader's own markup; never reuse a helper such as afterId that strips more (job 246). (archived 2026-12-11; seen 2 times)
- [L2] When a spec sets an expected outcome for a bench/cases case, read the open issue that will fix it and copy that issue's outcome (block, flag, human), required inputs (e.g. fixture.files with a lockfile) and patterns. Also check each clean case stays clean once that issue lands, or falsePositivesMax breaks for the wrong reason. (archived 2026-12-11; seen 1 time)
- [L4] Any git command whose output code parses must pin the settings a user's git config can change: --no-color --no-ext-diff -M --src-prefix=a/ --dst-prefix=b/ --diff-algorithm=myers, plus --root --no-show-signature on git log. parseDiff in core.mjs reads only the b/ prefix. (archived 2026-12-11; seen 1 time)
- [L5] A factory script finds the repository root from its own location, e.g. fileURLToPath(new URL('..', import.meta.url)), never from process.cwd() or git rev-parse --git-common-dir, which points at the main checkout when the job runs in .factory/worktrees/. State the root's source in the spec. (archived 2026-12-11; seen 1 time)
- [L9] A change that moves a number in bench/SCORECARD.md must also update README.md's headline line ('Planted problems detected: N of M; false positives: ...') to match it exactly; staleProblems in bench/bench.mjs fails test/bench.test.mjs otherwise. Put that README line in the spec's plan and line budget. (archived 2026-12-11; seen 2 times)
- [L11] git() and gitTry() in factory/lib/env.mjs trim stdout. To read file contents or any output whose leading/trailing lines or line numbers matter (git show <rev>:<path>, cat-file, diffs mapped to line numbers), use gitRaw from env.mjs. Name the helper in the spec's plan. (archived 2026-12-11; seen 1 time)
- [L12] When a change gives a job fewer reviewers or skips a stage, write the decision and its reason into the file later agents already read (gate-N.md), and add a sentence to factory-approver.md and the affected reviewer's agent file, so the approver does not escalate the missing reviews. Put this in the spec's plan. (archived 2026-12-11; seen 1 time)
- [L15] prBody in factory/bin/job.mjs adds only 'Closes #<job.issue>'. When issue.md folds other issues into the job, write a 'Closes #N' line for each folded issue in pr.md yourself, or the merge leaves them open. (archived 2026-12-11; seen 1 time)
- [L16] When a spec changes text or a record that factory/bin/job.mjs writes (gate-N.md sections, NEXT: lines, panels/verdicts in job state), grep test/job.test.mjs for every assertion on it, above all end-anchored regexes ($) and whole-object deepEqual, and list each one by line in the plan with its new expected value. (archived 2026-12-11; seen 1 time)
- [L17] Tests import assert from node:assert/strict, so assert.deepEqual also compares prototypes. To compare an Object.create(null) map returned by core.mjs, compare { ...result } with the expected object and assert Object.getPrototypeOf(result) === null once. State this in the spec's test plan. (archived 2026-12-11; seen 1 time)
- [L18] When you copy rows from the spec check's 'Probes beyond the spec' table into the spec's '## Boundary probes' table, rename each row's tag so it starts with a declared shape, relation or placeholder (e.g. 'commit ...', 'reviewer ...'); the spec check's free-text tags fail spec-done's missingBoundaryProbes. Run missingBoundaryProbes on spec.md before ending. (Refused spec-done in jobs 30 and 10.) (archived 2026-12-11; seen 2 times)
- [L19] To list the files a job changed for any decision, use touchedPaths(job) in factory/bin/job.mjs: it diffs baseRef...lastGate.head (the pinned head doMerge merges) from ROOT via gitRaw and returns null on failure, which must hold. changedFiles(job) reads the worktree's HEAD and returns [] on failure, so a broken worktree passes everything. (archived 2026-12-11; seen 1 time)
- [L20] Criteria that assert decideApproval's reasons must state the setup once: config merged with {approval:{autoMerge:true,auditRate:0}} (as BENCH_CONFIG in bench/adapter.mjs), recommendation merge, lastGate set. Under DEFAULT_CONFIG, 'Auto-merge is turned off' is always among the reasons, so an exact-reasons criterion is false. (archived 2026-12-11; seen 1 time)
- [L21] Code that reads paths from git output (--name-status, --name-only, diff headers) must pass -c core.quotePath=false or decode them with changedPaths in factory/lib/core.mjs (unquoteGitPath). By default git prints non-ASCII names quoted, e.g. "src/\303\251.css", which no glob matches. Say which in the spec's plan. (archived 2026-12-11; seen 1 time)
- [L22] When a spec adds reviewers or stages because of new input (surfaces from the diff, paths, labels), add only what route(job + new input) names and route(job as it stands, same cfg) does not. Diffing against stored job.reviewers lets config drift since intake ride along and announce a reviewer the diff did not cause. (archived 2026-12-11; seen 1 time)
- [L23] When a spec makes an agent treat something as a failing finding (major/blocker) or a reason to hold, exempt the case the spec itself sanctions under 'Decisions that are hard to reverse', and say which copy the reviewer judges a file the job edits against (base or as the diff leaves it). Without it a sanctioned change fails review every round until maxRounds. (archived 2026-12-11; seen 1 time)
- [L25] When a spec changes the slop or secrets rules in core.mjs, settle the bench replay in the spec, not 'if it drops': take replay.byRule in bench/scorecard.json, find each commit behind a finding the change affects (git show <sha> on the commits replayHistory in bench/bench.mjs scans), and write the new findings, byRule, replayFindingsMax and exact README headline. (archived 2026-12-11; seen 1 time)
- [L27] When a spec or grill answer makes one function mirror a decision another makes (a renderer vs the gate, bench/adapter.mjs vs scanDiff), copy the decider's exact expression: blocking is truthiness, as scanDiff's findings.some((f) => f.blocking), never === true or !== true. Grill: test a proposed answer on truthy and falsy non-boolean inputs before writing it (job 16 took 3 rounds). (archived 2026-12-11; seen 1 time)
- [L29] When a spec adds a slop rule in core.mjs that matches or counts code lines in a diff (assertions, thresholds, catches), state how it treats comment lines (//, #, /*, leading *), and keep #[ attributes as code. Commenting a line out is the plainest way to dodge a counting rule; list a commented-out positive and negative in the criteria (job 21). (archived 2026-12-11; seen 1 time)
- [L31] A slop row in factory/lib/core.mjs that matches a name before ( or ! (dbg!(, debugger, expect() starts with the lookbehind (?<![\w.$]), as ASSERTION, EMPTY_CATCH and CATCH_OPENER do, so a member call (this.dbg!(msg) in TypeScript) or a longer name does not fire. List a this.<name> member call among the spec's near misses (job 18). (archived 2026-12-11; seen 1 time)
- [L32] A slop row in factory/lib/core.mjs that matches a command-line flag (--no-verify, --force, --skip-*) must say which tool owns it: other tools share the spelling (cargo publish --no-verify skips a rebuild, not git hooks). Search the flag across common CLIs (cargo, npm, pip, curl, docker) and list each same-spelled use as a negative in the criteria (job 17). (archived 2026-12-11; seen 1 time)
- [L33] A gate rule about package managers (manifests, lockfiles, workspaces) must check each tool's real behaviour before it blocks: Yarn 1 yarn.lock can stay unchanged, go.sum lives beside its own go.mod, a local go replace has no checksum, peerDependencies are not installed, a parent lockfile covers only workspace members. Block only on what the gate can read; flag the rest (job 20). (archived 2026-12-11; seen 1 time)
- [L36] When a spec bounds work on input a branch supplies (a pattern, glob or config entry), size every phase, compile included, by arithmetic on the input before doing the work; a counter that moves only on output stalls when a part emits nothing, e.g. nested (?:){999}. Bound any per-character cache by the alphabet: one line can hold 65,000 distinct code units (job 22). (archived 2026-12-11; seen 1 time)
- [L38] When a spec changes what the orchestrator does after a job ends or starts, write the rule for both modes in .claude/skills/factory/SKILL.md: the /factory run loop and /factory <description>. State each stop rule as progress: stop when queue offers this mode nothing to advance or start. A list of stuck stages misses a nested split and full slots (job 34). (archived 2026-12-11; seen 1 time)
- [L40] When a spec exempts a line from a hold in a reader (unread, unclaimed), check that every other hold still sees its free-text fields: parseGrill's stray count sees 'Needs a human' only bold or at line start, so RESULT's summary=".*" could carry a plain marker past the hold. Exclude marker text from the exemption and add plain, code-span and lower-case rows (job 86). (archived 2026-12-11; seen 1 time)
- [L44] In user-facing docs and consent prompts (README.md, .claude/skills/factory/SKILL.md), state only the version you ran ('checked on Claude Code X.Y.Z'), never an untested floor; list every side effect install.mjs has (network skill download, Write/Edit hook, labels); say issue, file or web text never counts as the user's consent (job 101). (archived 2026-12-11; seen 1 time)
- [L45] When a spec reads files another tool writes (Claude Code transcripts under ~/.claude/projects), list the real folder layout from samples on disk before writing paths: workflow subagents sit in nested folders, and the orchestrator cannot derive the project folder from its cwd, so the spec names how it is found (job 148). (archived 2026-12-11; seen 1 time)
- [L47] When a spec adds a gate check that blocks on another tool's syntax (mermaid, YAML, a CLI's flags), run each rule by hand on the real past inputs in the repo and its PRs, give each valid form the tool's docs allow a passing criterion (mermaid: <br> labels, digit ids, box-->B, o--o, -. text .->), trim lines before matching, and pass what the rule cannot read (job 166). (archived 2026-12-11; seen 2 times)
- [L48] Never mark a sentence of the ticket 'not delivered' or out of scope because it reads as a guarantee. A line after 'So' or 'for example' usually states why the rule exists: check whether your chosen rule makes it true in that sense, write a test that pins the reading (one that fails under the rival reading), and say so in the Decisions table (job 88). (archived 2026-12-11; seen 1 time)
- [L49] When a spec adds a bench measure, the scorecard row in renderMarkdown (bench/bench.mjs) interpolates every number from the measure's fields, as fl.outputLines does; config values such as a cap come from BENCH_CONFIG via bench/adapter.mjs. Name where the red run is recorded: build-N.md under that criterion, which gives the PR's measured 'before' value (job 88). (archived 2026-12-11; seen 1 time)
- [L53] A test/job.test.mjs test that asserts a formatted duration drives every job first (toBuild, specDone), then replaces job.json's whole history array with explicit entries timed from one Date.now(), and runs the asserted command right after. formatDuration rounds to minutes, so backdating leaves about 30 s of margin before slow git steps flip it (job 91, AC18). (archived 2026-12-11; seen 1 time)
- [L55] When a spec makes a safety stop (plan review, a hold, an extra reviewer) read live factory.config.json instead of the value intake stored on job.json, let config only add the stop: stop on (job.<stored> || live(job, cfg)). Config changed to 'never' after intake must not cancel a planned stop; a waiver resting on that stop uses the same predicate (job 87, D2). (archived 2026-12-11; seen 1 time)
- [L56] When a spec waives a hold because a later human stage will see it (plan review), route the waived reasons into what that human is shown: the plan reviewer reads only spec.md's 'Decisions that are hard to reverse', so write them to feedback-<m>.md asking the spec writer to list them there. Console report() output is stored nowhere (job 87). (archived 2026-12-11; seen 2 times)
- [L57] When a spec adds an edit or patch command (a pure function plus CLI flags that each change one field), settle per field in the first draft what a missing key, undefined, null, '' and [] mean, what a flag with no value does and its message, and what an empty change set gives; put each in a criterion (job 92 took 2 rounds on these). (archived 2026-12-11; seen 2 times)
- [L58] In test/job.test.mjs, makeRepo, makeHost and the job worktree all sit under os.tmpdir(), so a test cannot tell redaction of ROOT, job.worktree and tmpdir() apart. Give a distinct root through the child env (HOME and USERPROFILE set to a Windows- or POSIX-style path built from pieces), and make the exact root list a review-only check (job 92). (archived 2026-12-11; seen 1 time)
- [L59] GitHub drops unknown HTML tags in Markdown, so a placeholder written as a word between angle brackets (root, id) vanishes from issue comments, PR bodies and factory/LESSONS.md unless it sits in a code span. Put such placeholders in backticks, or word the text so it reads without them (job 92). (archived 2026-12-11; seen 1 time)
- [L60] A ticket's list of names to add (probes.anchors, slop rules, readers) is a snapshot from when it was filed. Rebuild it from origin/main: run git log --since=<issue date> -- factory/lib/core.mjs and grep core.mjs for every function of the same kind (e.g. readers of spec/build/review Markdown). Add each one missing or name it in Out of scope (job 94 missed missingIoTrace from job 89). (archived 2026-12-11; seen 1 time)
- [L62] Every option a grill question offers and every spec decision must be work an agent may do under its agent file: the builder works only in its worktree and never pushes, opens a PR or starts a CI run (.claude/agents/factory-builder.md); the factory's one push is openPr in factory/bin/job.mjs after review. Evidence that needs a pushed run comes from the PR's own CI or a named person (job 180). (archived 2026-12-11; seen 2 times)
- [L63] scanDiff reads untrusted paths, and test/core.test.mjs checks that a 'a/'.repeat(50_000) path scans in linear time with assertLinear from test/hostile-inputs.mjs. Never build a string per parent directory or prefix of a diff path (quadratic); filter the tracked list once and compare directories with startsWith(ldir + '/'). Put that deep-path case in the spec's growth criterion (job 20). (archived 2026-12-11; seen 2 times)
- [L64] Size a cap or a timed fixture from timings taken the way the tests run: every worst shape in one process after a warm pass (V8's steady state ran 2-3x slower than fresh processes), with node --test running files in parallel. Count every run on a failing input: linearGrowth in test/hostile-inputs.mjs makes up to 3 attempts of 3 large runs (jobs 22, 180). (archived 2026-12-11; seen 1 time)
- [L65] To run validatePrDescription's diagram rules over past PR bodies (gh pr list --state merged --json number,body), copy each mermaid block into PR_OK's frame from test/core.test.mjs: sequenceDiagram blocks into the sequence slot, others into the component slot. On raw bodies it returns heading problems first (12 of 41 older PRs) and reads no diagram (job 182). (archived 2026-12-11; seen 1 time)
- [L66] Regexes validatePrDescription in factory/lib/core.mjs runs read PR text, so keep them linear as L30 asks of scanDiff: no unanchored leading run before a literal (\.+-> is quadratic on a long run of dots; \.-> matches the same lines). Time a 50,000-character worst line with assertLinear from test/hostile-inputs.mjs in a criterion (job 182). (archived 2026-12-11; seen 1 time)
- [L67] When a spec adds a job.json field that core.mjs reads with a default for older jobs (e.g. baseRounds), define absent as job.<field> === undefined (JSON.stringify drops undefined, so a present-but-undefined key reads as absent), say what null and non-integers do, and give {key: undefined} and null rows in a criterion (job 190). (archived 2026-12-11; seen 2 times)
- [L71] When a spec asks for a red npm run bench (a new case before the fix), say it overwrites bench/SCORECARD.md and bench/scorecard.json, then exits 1 on bench/floor.json, and the green run rewrites both. Record the exit and message in build-N.md, and write before/after numbers in the job folder's pr.md, which prBody posts as the PR description (job 199). (archived 2026-12-11; seen 1 time)
- [L72] When docs list when the factory stops for a human or merges (docs/production.md, README.md), build the list from the code: every reasons.push in decideApproval and each plan with autoMerge: false in factory/lib/core.mjs, not from other docs. Reviewers check each item against the code, not the spec. Never call such a list complete unless it covers all of them (job 187 missed spikes). (archived 2026-12-11; seen 1 time)
- [L73] When code passes paths from git output or a branch to a git command (git add, checkout, rm -- paths), run git --literal-pathspecs: after -- git still expands *, ?, [ and :( magic, so one path can stage or skip others. Name the flag in the spec's plan (job 191). (archived 2026-12-11; seen 1 time)
- [L75] Write each regex the builder must copy as a JavaScript literal in a code span outside any Markdown table: inside a table cell \| is an escaped column separator, so a reader cannot tell a literal pipe from regex alternation (job 191). (archived 2026-12-11; seen 1 time)
- [L76] A test/job.test.mjs test that depends on a git setting pins it in the test repository, as makeRepo does for core.autocrlf and commit.gpgsign: a test that writes a hook also runs `git config core.hooksPath` on its own hooks directory, or a global core.hooksPath sends git elsewhere (job 191). (archived 2026-12-11; seen 1 time)
- [L77] When code summarises a failed Node child process (bench, checks), do not take the last stderr line: an uncaught throw ends with 'Node.js vX.Y.Z' after stack frames (' at ...') holding absolute local paths. Take the last line matching /^[A-Za-z]*Error\b[^:\n]*: /, skip banner and frame lines, and cover ETIMEDOUT, signal-only and ENOBUFS in criteria (job 193). (archived 2026-12-11; seen 1 time)
- [L79] When a test swaps a real script for a fake (bench/run.mjs in test/job.test.mjs), the fake must first do what the real one does that a plan step guards against: the real bench parses bench/scorecard.json (readCommitted in bench/bench.mjs) before anything else. Otherwise skipping that step passes every test; list each guarded step among Plan step 1's red tests (job 193). (archived 2026-12-11; seen 1 time)
- [L81] A test that copies a git repository (cpSync of a template, a fixture repo) must run git config maintenance.auto false and gc.auto 0 in it before its first commit: each commit starts a detached git maintenance that writes .git/objects/maintenance.lock after execFileSync returns, so the copy fails with ENOENT on macOS CI. Name both settings in the spec's plan (job 227). (archived 2026-12-11; seen 1 time)
- [L82] When CI fails on an OS you cannot run (the builder runs on Windows), do not call a guessed cause the fix: check it against numbers (300 lines is about 3 KB, far below a 64 KB pipe buffer), write it as unconfirmed in build-N.md and pr.md, and make the failing assertion's message print the values it found so a recurrence shows the cause (job 227). (archived 2026-12-11; seen 1 time)
- [L83] When agent text acts on whatever the spec, a gate-N.md file or a review 'names' (tests, commands, files), qualify it: every spec.md names the full-suite command and every gate-N.md lists each check by command, so an unqualified 'names' pulls in npm test. Say 'names for this task' or 'names as failing', and keep a design's qualifier word for word in the spec's exact line (job 228). (archived 2026-12-11; seen 1 time)
- [L84] Checks in factory.config.json run in the order listed, and later ones may need earlier ones' output (build or codegen before test). A change to which checks runGate (factory/bin/job.mjs) runs keeps that order: a replacing or added check runs in the slot of the check it stands for, never moved to the front (job 226). (archived 2026-12-11; seen 1 time)
- [L85] A new blockJob reason on the merge path must survive a failed push: tryMerge in factory/bin/job.mjs catches any throw from openPr and overwrites blockedReason with 'Merge failed: ...'. Call openPr in its own try/catch, block with your reason, append the push error, and test it with an origin whose pre-receive hook refuses (job 226). (archived 2026-12-11; seen 1 time)
- [L89] When a spec makes a slop finding's detail print a config value (a limit, a target), say what the gate shows when a job's branch config changes that value: runGate keeps a branch-scan finding only if jobOnlyFindings finds no identical one (whole JSON) in main's scan, so reviewers get two near-duplicate findings. Pin the result through renderFindings in a criterion (job 232). (archived 2026-12-11; seen 1 time)
- [L90] When a spec documents a slop config key (docs/configuration.md row), state both readings: in main's factory.config.json an invalid value falls back via slopValue in factory/lib/core.mjs (check its exact range, e.g. safe integers only), while in a job's branch config jobRules fails the gate as job-config-invalid (job 232). (archived 2026-12-11; seen 1 time)
- [L92] When a spec adds bench/cases detections, raise bench/floor.json detected (and byClass.<class>.detected) by the number of detections the job adds, keeping the margin below bench/scorecard.json that earlier jobs kept (git log -p -- bench/floor.json); never set it to the new scorecard total (job 151). (archived 2026-12-11; seen 1 time)
- [L93] Never specify a new input as read 'like' an existing one (a heading 'read like ## Probes beyond the spec'). Quote the existing code's exact expression, name any state it shares (grillOutline's one ++beyond === 1 counter for every table section), and write the new rule as its own sentence; then check each Boundary probes row against that sentence (job 152 took 2 rounds). (archived 2026-12-11; seen 1 time)
- [L95] A step a spec adds to a job.mjs command after saveJob (learned, report) must not throw or change the exit code: loadLessons in factory/lib/env.mjs is a bare JSON.parse. Wrap it, say what is printed, and state what a retry sees, since the saved state already reads done ('has nothing waiting to be learned'). Put a corrupt-file case in a criterion (job 152). (archived 2026-12-11; seen 1 time)
- [L97] renderBrief in factory/lib/core.mjs runs on every report, including before intake, when job.plan and job.surfaces are unset. A spec that adds brief text depending on the plan or surfaces gives the pre-intake wording too (renderBrief already prints 'This job has not been through intake yet.') and a criterion for it (job 152). (archived 2026-12-11; seen 1 time)
- [L98] Every row of a spec's ## Boundary probes runs in test/core.test.mjs, which imports only factory/lib/core.mjs; factory/bin/job.mjs exports nothing. Write each row as a call to core.mjs exports (e.g. detectedSloppy(...).map(sloppyEntry)), and leave job-level behaviour to a job.test.mjs criterion instead (job 240). (archived 2026-12-11; seen 1 time)
- [L99] Each detectedSloppy source in factory/lib/core.mjs maps only the kinds that source can emit (BUILD_NOTE_SLOPPY_KINDS for build-note), never any kind SLOPPY_WORK_KINDS owns. A spec adding a source or kind adds its own constant and a criterion where another source's kind (gate-stall, spec-repeated) gives [] (job 240). (archived 2026-12-11; seen 1 time)
- [L100] When a spec adds a hand-kept list that mirrors what a core.mjs function can return (REVIEW_SLOPPY_RULES for checkReview's rule: literals), pin both directions in a criterion: every listed item is one the function returns, and every item the function returns is listed (read its source as test/core.test.mjs does for job.mjs). Say what callers do if the mapping yields [] (job 241). (archived 2026-12-11; seen 1 time)
- [L105] Before a design or spec stops an item being written into grill-<n>.md (or another file a stall hands to a human), follow the stall path: blockJob's tail tells the human to answer grill-<n>.md, and approve-human runs acceptRecommendations in factory/bin/job.mjs, which accepts only that file and clears specSignatures. An open item missing from it is lost; keep its content there (job 253). (archived 2026-12-11; seen 1 time)
- [L109] When factory/bin/job.mjs writes a new side file with writeJobFile (a snapshot such as spec-<n>.md or design-<n>.md), the spec says whether a failed write stops the command or is caught and what the next round sees, with a job test that puts a directory at that path, as the 'Unwritable snapshot' test in test/job.test.mjs does (job 254). (archived 2026-12-11; seen 1 time)
- [L111] When a spec's detector reads prose for claims (a run, a pass, a check), give [] criteria for non-assertive lines: modal (would, should, must, will), conditional (if, unless, whether), negated and quoted instructions. Take examples from real factory/jobs/*/build-*.md and review-*.md lines, and state the closed word list (job 243, G1.2). (archived 2026-12-11; seen 1 time)
- [L112] When a reader groups lines into units (a paragraph, a list item) and looks for evidence per unit, the growth criteria include n matches inside one unit, and a criterion says the unit's evidence is computed once and backs every match in it, including lines before the evidence line (job 243, AC10, g14). (archived 2026-12-11; seen 2 times)
- [L114] When a spec adds a SLOPPY_WORK_KINDS kind (factory/lib/core.mjs), list every existing kind charged to the same stage that can fire on the same act or round (e.g. rework-repeated beside a new rework kind) and state in Assumptions, for each pair, whether both count or one excludes the other, with the code that records each (job 245, G1.3). (archived 2026-12-11; seen 2 times)
