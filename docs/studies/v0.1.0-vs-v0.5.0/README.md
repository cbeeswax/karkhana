# v0.1.0 against v0.5.0 on one spec

On 2026-12-24, after v0.5.0 was released, both versions were given the same job: build a small app from the same 20-line spec, in the same empty repository. This page records what each delivered and what it cost. It is one run per version, so it is an anecdote and not a benchmark.

## Result

| | v0.1.0 | v0.5.0 |
|---|---|---|
| Delivered | 2 of 6 tickets merged (members, expenses, balances) | the whole app, one job |
| Total tokens | 29.8 million | 15.9 million |
| Output tokens | 382,187 | 192,446 |
| Session time | 86 minutes | 36 minutes |
| Stops for a person | 6 | 2 |
| Spec rounds | 5 (ticket 1), 4 (ticket 2) | 2 |
| Judge, checks stated in the spec | 6 of 12 | 12 of 12 |
| Judge, traps the spec leaves unsaid | 11 of 21 | 21 of 21 |
| The app's own tests | 146 of 146 pass | 56 of 56 pass |
| App size, source and tests | 1,368 lines | 1,621 lines |

The v0.1.0 run was stopped by hand after its second ticket merged. Settle, CSV export and the HTTP server were not built, which is why its judge score is low: those checks fail because the feature is missing.

![The v0.5.0 app](v050.png)

![The v0.1.0 app](v010.png)

## Setup

- **Spec:** [`SPEC.md`](SPEC.md). `tab`, a shared-expense tracker: a command line (add-member, add-expense, balances, settle, export), an HTTP API with a bearer token on writes, one JSON file, no dependencies, and "Money must be exact."
- **Project:** an empty Node project with one commit and no git remote. Each version was installed with its own `install.mjs` and default configuration; the only change was `checks`, set to `npm test`.
- **Prompt:** `/factory ` followed by the spec, identical for both.
- **Harness:** headless Claude Code sessions (`claude -p`, permission mode auto), orchestrator model `claude-fable-5-2`. Each version used its own default `models` for the agents.
- **Scripted human:** whenever a job waited for a person, the answer was `/factory approve <job>`: accept the recommended answers, approve the plan, approve the merge. Every such stop is counted.
- **Judge:** [`judge.mjs`](judge.mjs), 33 black-box checks written before either run and shown to neither. Run it with `node judge.mjs <app directory>`. Results: [`judge-v010.json`](judge-v010.json), [`judge-v050.json`](judge-v050.json).
- **Tokens and time:** from each session's own usage record, which covers the orchestrator and the agents it ran. One row per session in [`sessions.json`](sessions.json).

## What went well

- v0.5.0 planned the whole app in two spec rounds and built it as one job. v0.1.0 split it into six tickets to stay under its 800-line diff limit, then took five spec rounds on the first ticket and four on the second.
- v0.5.0's plan settled the traps before any code existed: leftover cents go one each to the first names in the split, an unset token refuses every write, the CSV export neutralises formulas. The app passed all 21 traps.
- All five of v0.5.0's reviewers passed the change in round 1. All five of v0.1.0's reviewers passed its first ticket in round 1; the second ticket's reviews were not read for this page.

## What went wrong

- v0.5.0 merged about 1,590 added lines in one change against its own 800-line target. It reported this to the person approving and went ahead. v0.1.0 held the limit.
- v0.5.0's first gate failed: one acceptance criterion named no test. The builder added one and the second gate passed.
- v0.1.0 wrote a glossary and design records for its decisions. v0.5.0 wrote neither.
- 15.9 million tokens for a 1,600-line app is heavy. 14.6 million of them are cache reads, the same context read again at each step.
- Both versions' first merge failed with "Committer identity unknown", because the machine had no git name or email set. Each session retried with the identity of the repository's other commits.

## What this does not show

- **One run per version.** A second run could differ.
- **One judge check was amended after the first result.** The original check T7 put a comma, a quote and a line break in one description. The v0.5.0 app refuses a line break in a description with a clean error, so the check was split: T7 covers the comma and the quote, and T7b accepts a line break that is either refused cleanly or exported so it reads back. [`judge-original.mjs`](judge-original.mjs) is the judge as first written; under it v0.5.0 scored 19 of 20 traps.
- **Each version lost one builder run to the harness.** A headless session ends when the orchestrator's turn ends, which stops agents still running in the background. This cut off one builder in each version (v0.1.0 session 3, v0.5.0 session 2). Later sessions carried a note to run each agent in the foreground. The tokens of the cut-off runs are in the totals.
- **v0.1.0's total is a little low.** Its tenth session was stopped by hand before it reported usage, and is not counted.
- **Not the same models throughout.** The orchestrator was the same; the agents ran on each version's default models.
