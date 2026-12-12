# Before you trust it with production

Every trigger is an accelerator, and accelerators without brakes produce slop at speed. The factory ships with the brakes on, as the README's [Safe by default](../README.md#safe-by-default) describes.

Open one throttle at a time as the checks and reviews earn your trust. `factory/DESIGN.md` lists every throttle and where it starts.

- **Leave `autoMerge` off at first**, and read what it produces. Turn automation up as it earns it.
- **The gate is only as good as your checks.** With weak tests, the factory will ship code that passes weak tests.
- **Issue text is untrusted input.** Agents are told to treat it as a request and not as instructions, and only issues you label are processed, but do not label an issue you have not read on a public repository.
- **It costs tokens.** A small chore runs about five agents; a high-risk feature touching personal data runs fifteen or more, plus rework. `job.mjs status <job>` shows the time and the recorded cost and tokens per stage, model and CLI, which agent on which models and CLI version ran each stage, and a `passes:` line with the cost of each pass of the spec and build stages when there is more than one; `job.mjs stats` totals them by stage, model, CLI and job across jobs and pools first, fresh and continued passes as `passCost`, so you can see which stage costs most and what a revision round costs.
- **It runs on your machine.** The orchestrator is your agent session and the job files live on your disk; a label change on GitHub does not start work until `/factory run` runs. `factory/DESIGN.md` lists this and the other known gaps.
- **Job files are local.** `factory/jobs/` is not committed. The durable record is the issue comments and the pull request.
- **Not yet exercised:** the Sentry source has not been run against a real account, and the GitHub Copilot path has not been run in Copilot. The Copilot agent files follow GitHub's documented format, but expect to adjust the delegation wording for your Copilot surface on the first run.

## Where the factory stops for a human

A run never waits for a human. It ends, the job is marked `needs-human` (and the ticket `factory:needs-human`), and your reply starts the next run. Reply in the orchestrator session, or on the ticket with a comment that starts with `/factory` (see [The ticket is the conversation](how-it-works.md#the-ticket-is-the-conversation)).

- **Answers to questions.** Before building, when the spec has a question only a person can answer, the spec check ends waiting for your answers. When no open item needs a person, the factory may accept the spec check's own recommended answers itself, a limited number of times per job. A docs job that changes the front page (`README.md` by default) always waits for your answers.
- **Plan approval.** If the work fixes something hard to change later (a schema, a public API), or hits a design trigger (`designTriggers`), a human approves the plan before any code is written, or, when the gate finds a migration or schema file the plan did not cover, before the job builds again. A bug that came back after `recurrence.escalateAt` earlier fixes (2) gets one too. When a plan needs approval (`high-pain`, `always` or `never`) is a setting described in [docs/configuration.md](configuration.md).
- **Merge approval.** Auto-merge is off by default, so a human reads every pull request. With it on, a human is still asked before merging when the job is high risk, touches protected paths, or the approver agent is unsure; when its gate ran no checks; when its gate skipped one of main's checks because the job's config replaced it; when it changes a product charter file; and at random, for one in five jobs that would otherwise auto-merge. A spike is always sent to a human and never auto-merged.
- **Protected paths.** A change to a path on the list of paths that always need a human goes to a human even with auto-merge on. By default the list is `**/migrations/**`, `**/billing/**`, `**/auth/**`, `.github/**`, `factory/**` and `.claude/**`; the last two are the factory itself. The list is a setting described in [docs/configuration.md](configuration.md).
- **Capped loops.** Review rounds, rounds reopened by a base conflict at merge, gate failures and spec revisions each stop at a limit and hand the job to a person. A job whose gate fails the same way twice in a row, or whose spec check or review round repeats the round before it, checks an unchanged spec or commit, or checks a spec changed only in wording, is handed over sooner, as not converging.

## The benchmark

The headline on the README's front page is the head of [bench/SCORECARD.md](../bench/SCORECARD.md): small fixtures, most with one planted problem (a skipped test, a committed key, a stub), the rest near-misses that must not fire, scored against what the gate, the approval rules and the base check do with them today, plus a replay of the gate over this repository's accepted commits and what agents are made to read. `npm run bench` regenerates it. `npm test` fails when the committed scorecard is stale or a number is worse than `bench/floor.json`, so a change to the gate, routing, approval rules or briefs shows its effect in its own diff.

It measures how well the brakes catch bad work and what agents are made to read. It does not measure the quality of the software the factory builds. Real-job numbers (rework rounds, gate failures, sloppy work per stage, gaps per spec round, net lines per merged job, tokens, from `node factory/bin/job.mjs stats`) are a separate measure, and need many jobs to mean anything.
