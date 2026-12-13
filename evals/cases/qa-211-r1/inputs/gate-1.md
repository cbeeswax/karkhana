# Gate, round 1: PASS

Checked against origin/main at eea0027.

Gated commit: fad49a3c2be50573b2afc1730a3010906c1d10ba.

Diff: 16 files, +677 -30.

## Acceptance criteria evidence

| Criterion | Status | Evidence |
|---|---|---|
| AC1 | proven | `test/core.test.mjs` |
| AC2 | proven | `test/core.test.mjs` |
| AC3 | proven | `test/core.test.mjs` |
| AC4 | proven | `test/core.test.mjs` |
| AC5 | proven | `test/core.test.mjs` |
| AC6 | proven | `test/core.test.mjs` |
| AC7 | proven | `test/core.test.mjs` |
| AC8 | proven | `test/core.test.mjs` |
| AC9 | proven | `test/core.test.mjs` |
| AC10 | proven | `test/core.test.mjs` |
| AC11 | proven | `test/core.test.mjs` |
| AC12 | proven | `test/job.test.mjs`, `factory/bin/job.mjs` |
| AC13 | proven | `test/job.test.mjs` |
| AC14 | proven | `test/job.test.mjs` |
| AC15 | proven | `test/job.test.mjs`, `factory/bin/job.mjs` |
| AC16 | proven | `test/job.test.mjs` |
| AC17 | proven | `test/job.test.mjs` |
| AC18 | proven | `test/job.test.mjs` |
| AC19 | proven | `test/job.test.mjs` |
| AC20 | proven | `test/job.test.mjs` |
| AC21 | proven | `test/job.test.mjs` |
| AC22 | proven | `test/job.test.mjs` |
| AC23 | proven | `test/job.test.mjs` |
| AC24 | proven | `factory/bin/job.mjs` |
| AC25 | proven | `test/core.test.mjs` |
| AC26 | proven | `bench/cases/host-pending.mjs`, `bench/adapter.mjs`, `bench/floor.json`, `bench/SCORECARD.md`, `README.md` |
| AC27 | proven | `.claude/skills/factory/SKILL.md`, `factory/DESIGN.md`, `docs/configuration.md`, `docs/how-it-works.md` |
| AC28 | proven | `.claude/agents/` |
| AC29 | proven | `test/job.test.mjs`, `factory/bin/job.mjs` |
| AC30 | proven | `test/core.test.mjs` |

Rule anchors (lesson L10): decideHostMerge, EXPECTED, decideApproval, routing, maxBaseRounds, autoMerge, auditRate, decideBaseCheck from the spec; decideHostMerge, EXPECTED, OPTIONAL_COUNTS, summaryBlock from the diff.

## Checks

- PASS `npm test` (2m 44s). Exit code 0. Tests: 575 run, 575 passed, 0 failed.

## Re-route

Nothing added: the diff touches no surface this job lacks.

## Review panel

Rule: full. Reviewers: code, qa, security, doubt, architecture. Reason: a normal round.
Beyond the conflict: none.
Range for code: whole diff, origin/main...HEAD (first-review).
Range for qa: whole diff, origin/main...HEAD (first-review).
Range for security: whole diff, origin/main...HEAD (first-review).
Range for doubt: whole diff, origin/main...HEAD (first-review).
Range for architecture: whole diff, origin/main...HEAD (first-review).
