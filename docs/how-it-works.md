# How it works

Three pictures: the road every job takes, what happens when something is wrong, and what each agent is given.

![Work comes from a GitHub issue, a Sentry error, an inbox note or a task in chat. A job then passes intake, design, spec, spec check, build, gate, reviews, approve and base check, and ends merged. Agents do intake, design, spec, the spec check, the build, the reviews and the approval; code alone runs the gate and the base check. Design and the spec check run only when the job needs them.](images/the-line.svg)

Work comes in as a GitHub issue with the `factory` label or as a task in chat. Sentry errors and inbox notes are filed as triage tickets first, and become work when a person adds the label. Design and the spec check run only when the job's plan needs them. A request that is too big is split into tickets at intake, and each ticket takes the line by itself.

![The spec check sends gaps back to the spec writer. A failed gate, review findings, and a conflict or failed check at the base check all send the job back to the builder. A person is asked in three places: to answer a question only a person can answer, to approve a plan that is hard to reverse, and to approve a merge when risk, protected paths or a spot-check call for it. Intake or a person can reject a job.](images/back-and-stop.svg)

A person can reject the job at any of the three stops. When `acceptance` is on for the job's risk, a separate agent also writes tests from the spec before the build, and the gate runs them.

![Before an agent starts, the factory writes four files for it: a brief with the plan, its skills and the lessons for its role; a context pack of the code the spec names; the repo atlas of modules, names and callers; and research notes of checked facts. The agent does one stage and only recommends. Code then records the result: an evidence record from every gate round, a job record of every decision, and lessons from mistakes. Lessons return in the briefs of later jobs.](images/reads-and-keeps.svg)

The brief, the context pack, the repo atlas and the research notes are written by code before the agent opens the code. The gate writes the evidence record each round, and every decision publishes a job record.

## What it does

1. **Intake.** An agent reads the issue against the codebase, checks its claims, decides whether it is worth building, narrows the scope or sends an oversized request to be split into tickets, says what kind of job it is, and rates the risk. Code turns that into the job's plan and writes a brief every later agent reads first.

   | Kind of job | How it is handled |
   |---|---|
   | feature | Designed first when it is risky, hard to reverse or hits a design trigger; built test-first in thin slices. |
   | bug | No design stage, unless it hits a design trigger (`designTriggers`) or the same bug was already fixed `recurrence.escalateAt` times (2): then a design stage and a human plan review, and for a recurring bug every brief lists the earlier fixes. Reproduced with a failing test first, fixed at the root cause, nothing else changed. |
   | refactor | Behaviour pinned down by tests before anything moves; an architecture reviewer always looks at it. |
   | docs | Light pipeline, one reviewer; every statement checked against the code. A low-risk one that touches only plain documentation is in the fast lane, and leaves it when the diff touches anything else. A docs job whose intake names `README.md` (or another `frontPage` file) also gets the spec check, and a person answers its questions. |
   | chore | Light pipeline; one thing changed at a time, the full checks prove nothing else moved. A low-risk chore that touches only plain documentation takes the fast lane: one reviewer, `code`, until the diff touches anything else. |
   | spike | Quick experiment to answer a question; never merged without a human. |

2. **Design.** For work that is risky or expensive to reverse, or that hits a configured design trigger (`designTriggers`: by default the `data`, `auth` or `shared-state` surface, or a phrase such as "schema change" in the issue), or for a bug that came back after `recurrence.escalateAt` earlier fixes, an agent works out how the change fits the existing system: boundaries, interfaces, data model, and the alternatives it rejected. A design trigger also asks for the human plan review. When intake marks the job `shared-state` (several actors change the same state and a mistake is costly: payments, locks, retries, sync), the design also carries a `## State model`: the actors, the shared state, numbered rules, the path of a model test that explores every order of the actors' steps with a plain exhaustive search, a rule broken on purpose that the search must catch, and where each rule goes in the code. `design-done` checks the section is complete and the gate checks the model test is in the job (`stateModel`: flag by default).
3. **Spec.** An agent writes acceptance criteria and a task plan. If the work fixes something hard to change later (a schema, a public API), or hits a design trigger (`designTriggers`), a human approves the plan before any code is written, or, when the gate finds a migration or schema file the plan did not cover, before the job builds again. A bug that came back after `recurrence.escalateAt` earlier fixes (2) gets one too. When the job will go to the security, privacy or architecture reviewer, the spec also answers that reviewer's questions (who may call it, what input is untrusted, where personal data goes, which module owns new state), so the gap is found before any code exists.
4. **Spec check.** A second agent grills the spec for gaps before any code is written: decisions it left open, criteria nobody could test, claims about the codebase that are not true. Gaps the code or the issue can settle go back to the spec writer. Questions only a person can answer stop the job and are put to you, each with a recommended answer. From the second round on, the spec check's brief lists each earlier question and gap that still counts, quoted under an id the factory makes (`Q1.2` is question 2 of round 1, `G1.3` gap 3), and the factory keeps the spec each round checked as `spec-<n>.md`. From the second round on, the brief also says which sections of the spec changed since the round before and which unchanged sections name something that changed, and the spec check raises new gaps only there; it reads the whole spec instead when much of it changed (`grill.fullReadAbove`), nothing changed, the design changed, a person gave feedback, or the factory cannot tell.

   When the gaps persist but the spec check marks no item as needing a person, the factory accepts its recommended answers itself (at most `maxAutoAnswers` times per job) instead of stopping, unless the round repeats the one before it (an earlier item the spec check marks `no` in its `## Earlier gaps` table, an unchanged spec, a spec changed only in wording, or the same Boundary-probe failure), which goes to a person as not converging. A docs job that changes a front-page file never gets the factory's own answers: its questions always go to a person.
5. **Acceptance tests (off by default).** For a feature, bug or refactor at or above `acceptance.minRisk`, a separate agent writes one test per acceptance criterion from the spec and the interface, before any code exists (#488). When the job adds or changes an interface, the design agent first writes it as stubs that compile and commits them, so the tests call real names and fail only on behaviour. The tests go in the job folder, not the branch, and the factory records each file's hash. The builder may read them as its target, but never commits or edits them.

6. **Build.** An agent implements the spec test-first in its own git worktree, so several jobs run in parallel without touching each other or your checkout.

   When a job comes back to the spec writer or the builder for another round, the factory tells the orchestrator to continue the agent run that did the last round instead of starting a fresh one, when that run ended at most `resume.maxIdleMinutes` ago (so its prompt cache is likely still warm) and its context is no larger than `resume.maxContextTokens`. A continued run reads only what is new and re-reads each file before editing it. Anything else, or a harness that cannot continue a run, gets a fresh agent. `job.mjs status` shows the cost of each pass of the spec and build stages, and `job.mjs stats` pools them as `passCost`.
7. **Gate.** No agent involved. A script runs your real checks (lint, types, tests, build) and scans the diff for committed credentials, suppressed lint rules, skipped or deleted tests, oversized files and runaway diffs, and flags a diff over its target size for the reviewers. With contracts on (the default), it also fails a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class the diff adds or changes without a contract. With `strictCompiler` on (the default), it fails TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift (or JavaScript under `checkJs`) the diff changes when the compiler's or type checker's safety settings are off or no check runs the checker. With `duplication` on (the default, as a warning), it flags a run of six or more lines the diff copies from elsewhere in the repository, naming both places for the reviewers. A failing build goes straight back to the builder and never reaches a reviewer. It also fails a build with a commit the job added that does not end in this job's `Factory-Job: <id>` and `Factory-Stage: <stage>` trailers.

   A failed check shows its first 40 and last 80 lines in the gate file, with the number of lines left out between them, and its full output is saved to a log in the job folder that the gate file names.

   A check whose `checks` entry carries `baselineMs` and that took more than twice it is named under `## Check timing` in the gate file; that section never fails the gate ([Configuration](configuration.md#checks)).
   The gate also rates each check for an agent: a run over one minute is slow and one over ten minutes too slow to run more than once, and a failure that names no failing test, no expected and actual value and no file and line is unreadable. Those are listed under `## Check rating`, which never fails the gate either; `job.mjs status <job>` prints them on a `checks:` line, and `job.mjs stats` gives each check command's runs, median time, failures, unreadable failures and flaky count under `checks`. From what the gate recorded about the tests, `status <job>` also prints a `test layers:` line (the criteria proven at each layer of the spec's Test plan, those below plan or with no cited test, planned property tests not seen, the data change verdict, journey trust flags and slow fast checks), and `job.mjs stats` totals it under `testLayers` with the data-path jobs proven only by unit tests.
   A check that failed and passed on the same commit is flaky: the job goes to a human, and the factory files one tracker ticket for that check and its failing tests, never a second while one is open. With no tracker configured nothing is filed, and the gate file says so.
   Under each check the gate shows how many tests it read from the run and how each ended, from `node --test` output or from the JUnit XML files the check's `results` setting names ([Configuration](configuration.md#checks)).
   For each criterion the build note proves with tests, the gate looks up every quoted test name among those tests, and lists any that did not run, failed or were skipped under `## Acceptance criteria tests`; they fail the build unless `evidence` is set to `flag` or `off` ([Configuration](configuration.md)).
   Each gate round also writes `evidence-<round>.json` to the job folder: what proves each criterion, which quoted tests ran and how they ended, each check's per-test counts, and the regression verdict. The pull request's `### Evidence` section is built from it, not from anything the builder wrote, and ends by naming every criterion not proven by a test that ran and passed, so the human who ships it sees that first.

   For a bug job, the gate also runs the test files the branch added or changed on the base code, where they must fail, and on the branch, where they must pass, with the command the config names as `regression.cmd` ([Configuration](configuration.md)). For runners that take no list of files (`dotnet test`, Maven, Gradle, `go test`), the command runs the whole suite on both sides and the gate compares the tests one by one. A test that also passes on the old code fails the gate. When the gate can read each run's tests (`node --test` output, or the JUnit XML `regression.results` names), it names the tests that reproduce the bug, and warns when the old code failed only because a test never ran there, such as a test file that imports what the fix adds. Until a project sets the command, the gate file says the check did not run.

   For a job with acceptance tests, the gate lays them over the worktree, runs them through `regression.cmd` (one run per file when it takes `{files}`), and takes them away again. A failing one is listed under `## Acceptance tests`: for the reviewers under `flag`, a gate failure under `block`. A test the build note disputes under `## Acceptance disputes` is left to the reviewers, and a file whose bytes no longer match the hash recorded when it was written is named as changed.

   When everything so far passed and `mutation.mode` is on for the job's risk, the gate checks that the tests would fail on wrong code (#487). It makes up to five mutants of the lines the build added: a comparison flipped (`===` to `!==`, `>=` to `>`), `&&` swapped with `||`, `true` with `false`. Comments, strings and test files are left alone. It runs the branch's test files on each mutant through `regression.cmd` and puts the file back byte for byte. A mutant no test catches is listed under `## Mutants`: for the reviewers under `flag`, a gate failure under `block`. The check costs test runs, not tokens, and is off by default.

![The gate is code, with no agent. First, before the checks: the worktree is clean and merges with the base, the diff is scanned for slop and secrets, pr.md has its sections, the build note cites committed evidence, changed public functions have contracts, and strict compiler settings are on. A problem here skips the checks. Second, the checks: the project checks run, per-test results are read, a bug job needs a regression test that fails on the base and passes on the branch, each quoted criterion test must have run and passed, acceptance tests and the mutation check run when they are on. Third, the record: commit trailers are checked and gate-N.md and evidence-N.json are written. With no problems the job goes to the reviewers; with any problem it goes back to the builder.](images/gate-steps.svg)

The gate, step by step. When a step before the checks finds a problem, the checks are skipped so the builder hears about it at once.

8. **Reviews.** Reviewers are chosen per job and run in parallel:

   | Reviewer | Runs when | Looks for |
   |---|---|---|
   | code | always | correctness, fit with the codebase, code that should not exist |
   | qa | always | whether each acceptance criterion is met and properly tested |
   | security | medium or high risk, or the job touches auth, data, APIs, infrastructure or dependencies | what an attacker could now do |
   | privacy | the job touches personal data or stored data | what the system does with people's data: collection, logs, third parties, retention, deletion |
   | ux and ui | the job touches the interface | flows, states and wording; design consistency and accessibility |
   | architecture | refactors, high risk, or hard-to-reverse designs | boundaries, dependencies, invariants, whether the build follows the design |
   | performance | intake flagged a hot path or cost that grows with data | regressions at realistic scale, measured where possible |
   | simplification | the gate counts at least `routing.simplification.minLines` changed lines (600 by default), unless the job stays in the fast lane | code that could be deleted, or reused from what the repository already has, instead of added |
   | doubt | high risk | takes every claim the builder made and tries to prove it false |

   Any failure sends the job back to the builder for another round, up to a limit, or to you sooner when a round fails the same way as the one before it (a finding its reviewer marks as not fixed, or the same commit reviewed again).

   From round 2 on, every reviewer still runs, but a reviewer that gave a verdict in an earlier round is told to read only the change since the commit it last reviewed: it checks its earlier findings were fixed, reads that change in full, and opens the whole diff wherever the change touches code it passed.

   A reviewer new to the job, and any case the factory cannot prove safe (a rewritten history, a merge in between, a git error, a job from before this rule), reads the whole diff. The gate file records each reviewer's range.
9. **Approve.** When a rule already needs a human (auto-merge off, a spike, high risk, protected paths, a charter edit, changed files that cannot be listed, a gate that ran no checks or skipped one of main's, a host that will refuse the merge), the factory sends the job to a person without running the approver, and writes `decision.md` itself. Otherwise an agent recommends merge or escalate, and a random spot-check can still force a human review.

   Before any merge, the factory's or a human's, the base check runs: if the base branch moved since the gate, the factory merges it into the job's branch and runs the whole gate again. A clean, green result merges without another review, unless the re-run skipped one of main's checks that the approved gate ran, which goes to a human; a conflict or a failed check goes back to the builder.
10. **Merge.** Once the base check passes, the pull request is merged, the worktree is removed, and the issue is closed with the full history in its comments. If the host's required checks are still running, the factory waits for them (up to `hostWaitMinutes`, default 30) and merges once they pass; a failed check, or checks still running after that, goes to a person.
11. **Learn.** If anything went wrong on the way, the job waits to be learned from. Once `memory.retroBatch` jobs are waiting (10 by default), a retro agent works out the causes across them and records lessons. See [How it learns](learning.md).

`/factory collect` turns production errors, inbox notes and the other configured sources (commands, a ratchet list, the gardener) into new issues, which closes the loop.

### Work that is too big

When intake finds a request is several pieces of work, a decompose agent splits it into two to twelve tickets, each buildable and reviewable by itself, and records which depend on which.

The factory files them in order with "Depends on #n" lines. A ticket is not started until the tickets it depends on are closed, and tickets with no dependencies between them are built in parallel. You can write "Depends on #12" in any ticket yourself and get the same ordering. A filed ticket the decompose agent rated starts its job at design or spec, skipping intake, when it is created in the checkout that split it; the rating comes from the parent job's record, never from the issue.

A local job (one started from a description, or any job with the tracker off) is split without the tracker: its tickets stay on the job, and `queue` offers each as a local child job once the tickets it depends on have merged and no running job names one of its files. The parent reads `TRACKING:` until every ticket is merged, rejected or dropped; a rejected ticket drops the tickets that depend on it. A ticket the decompose agent rated (type, risk, pain and surfaces) starts its child job at design or spec, skipping intake.

### The ticket is the conversation

The ticket tracker is where people talk to the factory. Each ticket shows what the factory is doing through labels (`factory:running`, `factory:needs-human`) and comments from every stage. When a job is waiting on you, reply on the ticket with a comment that starts with `/factory`:

- `/factory approve` approves the plan, the recommended answers, the merge, or a pick the backlog planner made, whichever it is waiting for.
- `/factory reject <why>` drops the job.
- `/factory <anything else>` is taken as your answer or feedback.

While a job the backlog planner picked is running, a `/factory reject <why>` on its issue also stops it.

On GitHub and GitLab, only comments from the project's owner, members and collaborators count; Jira and Azure DevOps comments carry no role, so only the accounts listed in `tracker.jira.trusted` or `azure.trusted` count ([Configuration](configuration.md)). The next `/factory run` picks them up. You can also just answer in the session.

The `factory:running` label is also what keeps two factories, on two machines, from building the same ticket. Two people starting the same ticket at the same moment can still both win that race; turn on `team.claim`, and each instance claims a ticket with a comment first and keeps it only when its claim is the earliest.

## Commands

| Command | What happens |
|---|---|
| `/factory run` | Processes every open issue labelled `factory`, three at a time by default. |
| `/factory run 12` | Processes only issue 12. |
| `/factory plan` | Ranks the open issues you gave a priority label and picks one, which the factory finishes, with every ticket it splits into, before it plans again. Needs `planner.enabled`. |
| `/factory add a copy button to code blocks` | Builds one feature from your description, with no GitHub issue. Merges locally. |
| `/factory status` | Shows every job and its stage. |
| `/factory approve 12` | You approve a plan, the recommended answers, a merge, or a planner pick that was waiting on you. |
| `/factory grill 12` | The factory walks you through the open questions on a spec, one round at a time. |
| `/factory 12: use a separate table instead` | Your feedback is recorded and the job resumes. |
| `/factory collect` | Files new issues from the configured sources. |
| `/factory scan` | Looks over recent changes for places the codebase is drifting, and files refactoring candidates for you to choose from. |
| `/factory journeys` | Proposes the project's critical journeys for you to check, then builds one journey test at a time as an ordinary job, and runs the whole journey suite with one command, `journeys run`, before each journey passes; with `journeys.breaks` set, `journeys break` then disables each journey's feature once and reports any journey whose suite still passes (see [Critical journeys](#critical-journeys)). You run `journeys check` and `journeys answer` yourself. |
| `/factory design` | Grills you about a change to the factory itself, in the vocabulary of the `software-factory` skill, and updates `factory/DESIGN.md`. |
| `/factory skills` | Checks that the agent skills are installed, and installs any that are missing. |
| `/factory lessons` | Shows what the factory has learned. |
| `/factory learn` | Runs the retro now over the finished jobs waiting to be learned (oldest first, at most the larger of `memory.retroBatch` and 15), without waiting for `memory.retroBatch` of them. |
| `/factory retro` | Reviews the factory as a whole and proposes changes to it, including checks for lessons that keep recurring. |
| `/factory dashboard` | Opens the live dashboard at http://127.0.0.1:4317: an overview for the last 30 days, pages for the pipeline, jobs, costs and quality, and a settings page that edits the config. Click a job, or open `http://127.0.0.1:4317/#job=<job id>`, for its timeline: each stage visit in order with its agent, models, duration, tokens, cost, job files and the reason recorded for it. |

The session where you type `/factory run` is the orchestrator. If it dies, type `/factory run` again: job state is on disk, and each job resumes from its current stage. Work an agent had in flight at that moment is redone.

To run the queue with no chat window, start the headless orchestrator: `node factory/bin/run.mjs` (in this repository `npm run factory`), or `node factory/bin/run.mjs 12` for one issue or job. It does what `/factory run` does, except planning runs, starting each agent as a fresh Claude Code process (`claude -p`) with `--permission-mode auto`, and stops when every job is merged, rejected, split or waiting for you. It never approves, answers or gives feedback, and it leaves retros to `/factory learn`. Press Ctrl+C once to stop it after the job script commands already running have finished, or again a second or more later to stop at once (on Windows, Ctrl+C always stops it at once). Each run writes a log to `.factory/runs/`. Only one runs per checkout at a time; while one runs, a chat session leaves the jobs alone.

To keep it running unattended, run `node factory/bin/run.mjs --watch`: after each pass over the queue it waits 10 minutes and passes again, and it keeps going after an outage that outlasted its waits or a failed job script call; it ends only when you stop it, another run holds the lock, or the CLI cannot run. A rate limit or an outage makes it wait and retry, from 1 minute up to 30, for about five hours. Its retry counts and why it last stopped survive a restart, in `.factory/runner-state.json`, and `queue` shows that last stop under `lastHeadlessRun`. To have it come back after a reboot, start it from your system's scheduler (Task Scheduler, launchd or a systemd unit). Or combine it with your harness's own scheduling, for example `/loop 30m /factory run` in Claude Code or a scheduled `node factory/bin/run.mjs`.

To run the factory as a service with no developer machine, use `node factory/bin/serve.mjs`. Each pass fast-forwards the checkout, runs the collector, then runs the whole queue. Passes come every `serve.intervalMinutes`, and sooner when your tracker or code host calls `POST /webhook` with `FACTORY_WEBHOOK_SECRET`. `GET /health` reports how the last pass went. To run it in a container, use `factory/docker/Dockerfile`:

1. Build it with `docker build -f factory/docker/Dockerfile -t factory .`.
2. Run it with the repository URL and the service account's `GH_TOKEN` and `ANTHROPIC_API_KEY` as environment variables.
3. Give it a volume for `/work`, so the checkout, the job records and the memory survive a restart.

The Dockerfile's header has the full command.

To run the same service from CI instead, copy a template from `factory/ci/` (GitHub Actions, GitLab CI or Azure Pipelines). Each CI run is one pass (`serve.mjs --once`) as a fixed `FACTORY_INSTANCE`. Turn `team.share` on: a CI run starts from a fresh clone, and the pass restores the jobs the last run shared before it does anything else. Runner minutes are billed, so pick the schedule to match how busy the queue is.

For many machines working one backlog, run a coordinator, `node factory/bin/coordinator.mjs`, where every worker can reach it. Then run `node factory/bin/worker.mjs` on each machine or container. Give each worker its own `FACTORY_INSTANCE`, and give them all the coordinator's URL and `FACTORY_COORDINATOR_TOKEN`. The coordinator hands each worker the oldest queued ticket, and adding a worker adds capacity. If a worker stops sending heartbeats, its ticket goes to the next worker, which resumes the job from where it was last shared.

### Releases and deploys

Merged jobs are released with `node factory/bin/release.mjs cut`. It takes every merged job no release has taken yet, picks the next version (a feature makes a minor release, anything else a patch; `--bump` overrides), writes notes that link each job's pull request, and tags and publishes the release. The tags are its only record.

With `deploy.staging` set, `cut` also deploys the release to staging and runs its smoke checks. Production is always a person's call: `release.mjs promote <tag>` deploys a release that passed staging, and a failed production check rolls back to the release before. `release.mjs watch <tag>` then watches production's health and files each new error as a bug ticket naming the job whose files its stack trace touches. Every failure files a ticket with the evidence ([Configuration](configuration.md)).

### Critical journeys

A project with no journey suite builds one in the order the testing article gives (#722): a list of the critical journeys, the ones a failure of would wake someone at night, each with one to five ways it can fail; a person checks the list; the hardest journey is built first; the rest follow one at a time. `node factory/bin/job.mjs journeys` keeps the list in `factory/memory/journeys.json` (committed) and is its only writer:

- `/factory journeys` with no list delegates to the `factory-journeys` agent, which reads the project (README, routes, pages, CLI commands, `journeyTests` and existing end-to-end tests), proposes the critical journeys, normally 3 to 8, with the hardest marked first, and stores them with `journeys propose`. It never runs a person's step.
- `journeys propose --file <json file>` stores a proposed list, a JSON list (or `{ "journeys": [...] }`) of at most 30 journeys, each `{ "id", "title", "why", "failures"[, "first"] }`: a kebab-case id of at most 40 characters, one-line texts of at most 120, 200 and 160 characters, no secret and no personal data. A refusal names the journey, the field and the rule, never the text. Once a person checked the list it is refused unless `--again`, which keeps each passing journey still listed.
- `journeys show` prints the list by status and a `NEXT:` line; `journeys next` names the one journey to build now.
- `journeys check [--drop <id>]... [--first <id>]` is **a person's step, never the orchestrator's**, like `approve-human`: every proposed journey is accepted but the dropped ones, and `--first` names the hardest, built first. Nothing is built before it.
- `journeys start <id>` marks the journey `next` names as building; only one builds at a time.
- `journeys brief` prints the building journey's ticket: a `TITLE:` line, a `BODY:` with the ways it can fail and the article's criteria for a journey test (it asserts at more than one point, each listed failure fails it, it seeds its own data, waits for a condition rather than a fixed time, finds elements by role, label or test id, runs with the project's journey command (or its test command when none is set), sits under a `journeyTests` pattern, and changes no application behaviour), and a `NEXT:` line. The orchestrator starts an ordinary job from it with `create --title --body`, so the test goes through every stage, the gate and the reviewers. If the new test fails and the application looks wrong, the job stops as blocked instead of changing the application.
- `journeys run` runs the journey suite with one command, `journeys.command` in `factory/factory.config.json` (see [configuration](configuration.md)), the article's "make the hardest one pass with one command". It runs in the main checkout the way a check's command runs, with the declared services up, and is stopped after `journeys.timeoutMs`. It prints `Journey suite passed in <n> s on <commit>.` or, after the last 80 lines of its output, `Journey suite failed in <n> s on <commit>; its output is above.` (exit 1), then a `NEXT:` line, and stores the run in the list: when, on which commit, whether it passed, how long, and whether tracked files had uncommitted changes. Only the last run is kept. A run changes no journey, so it works while one is building or disputed; it is refused before a person checked the list, and with no command configured.
- `journeys pass <id> --test <path>` records the building journey's test. The file must be in the checkout and match a `journeyTests` pattern, as the gate reads them; otherwise the command prints the line to add to `factory/factory.config.json` and changes nothing. It never edits the config itself. With `journeys.command` set, it also needs the last run to have passed on the current commit with no uncommitted change, or it says to run `journeys run` again; with none set, it says no run was checked.
- `journeys dispute <id> --reason "<one line>"` says the building journey's new test fails. The question, is the test wrong or the app, then waits for a person, and nothing else changes until a person answers with `journeys answer <id> --wrong test|app [--note "<one line>"]`, also **a person's step, never the orchestrator's**.
- `journeys break [<id>]` breaks each passing journey on purpose once (or the one named), the article's "break the feature on purpose and see the test fail" (#723). `journeys.breaks` in the config says how: `"env"` runs `journeys.command` with `FACTORY_BREAK_JOURNEY` (the journey's id) and `FACTORY_BREAK_JOURNEY_TEST` (its test's path) set, for a suite or app that disables that journey's feature itself; `"commands"` also runs `journeys.break` before the suite and `journeys.restore` after it, with the same variables. It needs a passing run on the current commit with a clean tree, so a failure means the break and nothing else. For each journey it prints `Breaking journey <id> (2 of 5)...`, and at the end `<id>: caught (the suite failed with the feature disabled)`, `<id>: STILL PASSES with its feature disabled; its test does not check the feature` or `<id>: cannot tell (<why>)`, a summary and a `NEXT:` line that, for a journey that still passes, says to start a job that strengthens its test. It exits 1 unless every journey was caught. It records only the last break on each journey, and `journeys show` names it. If a restore fails or leaves tracked files changed, it stops at once, says the checkout may still hold the break, and never resets the tree itself: look with `git status`. It changes no journey's status, and no gate, route or approval reads it.

A passing run shows that the command passed on that commit, not that it ran the new journey's test or that the test checks anything; the reviewers and the gate's journey checks judge the test itself, and `journeys break` shows whether the suite fails without the feature, though not which test failed.

### Other agent CLIs

The headless orchestrator can start agents with another CLI: set `runner.adapter` in `factory/factory.config.json`, and set `models` to model names that CLI accepts. Each adapter was built from its CLI's documentation, not from a run, so try one job with it before you leave it unattended.

| `runner.adapter` | CLI | How it gets the agent | Tokens recorded | What the permission mode does |
|---|---|---|---|---|
| `claude-code` | `claude` | by name, `--agent` | yes, from its transcripts | passed on as it is |
| `copilot` | GitHub Copilot CLI, `copilot` | by name, from the generated `.github/agents/` | no: its JSON output is not documented | `auto`: assisted approval; `acceptEdits`: file writes; `dontAsk`: nothing more |
| `gemini` | Gemini CLI, `gemini` | its instructions and the task on stdin | yes, per model | `auto` and `acceptEdits`: file edits only, so shell commands, the tests among them, are refused; `dontAsk`: nothing |
| `codex` | OpenAI Codex CLI, `codex exec` | its instructions and the task on stdin; it also reads `AGENTS.md` | yes | `auto` and `acceptEdits`: the `workspace-write` sandbox (no network); `dontAsk`: read-only |
| `kiro` | Kiro CLI, `kiro-cli` (it replaced the Amazon Q Developer CLI) | its instructions and the task on stdin | no: its JSON success events are not documented | `auto`: every tool is trusted, as Kiro has no reviewed mode; the others: no tool, so the agent can only read |
| `grok` | xAI's Grok Build, `grok` | its instructions and the task in a prompt file the run writes under `.factory/runs/` | yes | passed on as it is |

To run one stage on another CLI, name it in `runner.stages`, for example `"stages": { "review": { "adapter": "codex", "model": "gpt-6.2-sol" } }` to build with Claude Code and review with Codex; `"reviewerFamily": "different"` then keeps every reviewer off the builder's model family. Each CLI the run uses must answer its version command before any job starts.

A run that records no tokens still shows in the job's history, with no cost. A rate limit or an outage is recognised from the words of each CLI's error, as for Claude Code.

## What makes this more than a prompt

**Code decides, agents recommend.** `factory/bin/job.mjs` is the only thing that writes job state. An agent cannot move a job forward by saying it is done:

- the intake decision (`intake.md`), the spec file and the approver's decision (`decision.md`) have to exist;
- the gate has to pass;
- the builder's note has to cite committed evidence for every acceptance criterion;
- each reviewer's written findings have to exist and agree with its verdict before that verdict is accepted;
- and commands run out of order are refused.

A gate that ran no checks never auto-merges.

**A gate agents cannot talk their way past.** The cheapest way for an agent to get a green build is to lower the bar. The gate fails the build for a new `eslint-disable`, `@ts-ignore`, `# noqa`, `.skip(`, `.only(`, a deleted test file, a credential, uncommitted files, a commit without the job's `Factory-Job` and `Factory-Stage` trailers, a merge conflict with the base branch, a new file over 500 lines, or a diff over 1,600 lines (twice the 800-line target; a diff between the two goes to the reviewers as a flag).
- It also blocks:
  - Java's `@SuppressWarnings` and rubocop disable comments (`lint-suppression`);
  - TypeScript's expect-error directive (`type-suppression`, allowed under `slop.testPaths`);
  - Rust's `#[ignore]` attribute at the start of a line (`skipped-test`);
  - istanbul, c8 and Python no-cover markers (`coverage-exclusion`);
  - a JavaScript line that is only a `debugger` statement and Rust's `dbg!` macro (`debugger-statement`, which ignores comment lines);
  - an added or renamed-in file ending in `.orig`, `.rej` or `.bak` (`merge-leftover-file`);
  - for a `bug` job, a regression test that also passes on the base code, or no regression test at all (`passes-on-base`, `no-test`; once `regression.cmd` is set).
- `stub-marker` catches a function shipped as a stub: Rust's `todo!()` and `unimplemented!()`, C#'s `NotImplementedException`, and a statement that throws or raises with a message ending "not implemented" or "not yet implemented"; it skips test paths and comment lines.
- `gate-bypass` catches a switch that turns the gate off, and runs only on fixed lists of paths in `core.mts`:
  - in CI files (GitHub Actions, GitLab, CircleCI, Azure Pipelines, Bitbucket, Jenkins), a step allowed to fail (`continue-on-error: true` and its spellings);
  - in CI files plus scripts and git hooks (shell and PowerShell scripts, `package.json`, Makefiles, Husky and other hook folders), git's `--no-verify` flag (not on a line that names cargo, which has its own flag of that name) and the bracketed skip-CI commit markers.
- `dependency-without-lockfile` reads dependency manifests (`package.json`, `Cargo.toml`, `go.mod`, `pyproject.toml`): when one gains a dependency while a lockfile of its ecosystem is tracked and not in the diff, it:
  - blocks if that lockfile is in the manifest's own directory;
  - flags if one is only in a parent directory, which may be a workspace root or a separate project (`go.mod` never looks in a parent: its `go.sum` sits beside it).
- What can be right with the lockfile unchanged does not count: a `peerDependencies` entry, a go module replaced by a local path, and a `yarn.lock` alone (a change to it still satisfies the rule).
- The gate passes it the tracked files and each changed manifest's committed text, so an entry inserted far below its section header is seen; without a tracked file list it is silent.
- The suppression and test-skip rules apply to code files only: prose files (`.md`, `.markdown`, `.rst`, `.adoc`) may name them, and every other check still runs on every file. The mode, the size limits and the ignored, generated and test paths are configurable under `slop` in the config; the markers and the list of prose extensions are fixed.
- A project adds its own patterns as `slop.rules` ([Project slop rules](configuration.md#project-slop-rules)), and an entry the gate cannot use is an `invalid-slop-rule` finding, which blocks even in `warn` mode.
- Each finding has a severity. A block fails the gate unless `slop.mode` is `warn`, a project-wide switch that only reports block findings.
- A flag is a per-rule severity for a pattern too noisy to fail a build on: it never fails the gate in either mode, and the gate file lists it under `## Flags for reviewers`, which the reviewers of each round must answer one by one. The base check before a merge lists flags the same way, but they never hold the merge and no reviewer is asked to answer them there.
- Credentials always block.
- With `contracts` on (the default), a public JavaScript, TypeScript, C#, Python, Java, Kotlin, Scala, Go, Rust, Ruby, PHP, C, C++ or Swift function or class the diff adds or changes needs a doc comment with a `Requires:` or `Ensures:` line, one that takes parameters needs a `Requires:` line, one it adds must be named in a test file it changes, and a contract tag such as `(AC3)` must name a criterion of the job's spec. The gate file lists each miss under `## Function contracts` ([configuration](configuration.md)).
- With `duplication` on (the default `flag`), a run of `minLines` (6) or more meaningful added lines that already exists in another tracked source file, or elsewhere in the same file, is listed under "Duplicated code" with both places. Lines are compared trimmed with whitespace collapsed; blank, brace-only, comment-only, import and bare-name lines are skipped; test, generated and ignored files are left out. `block` fails the gate instead.
- With `strictCompiler` on (the default), TypeScript the diff changes needs `"strict": true` (none of its checks turned back off) and `"noUncheckedIndexedAccess"`, `"noImplicitReturns"` and `"noFallthroughCasesInSwitch"` in its `tsconfig.json`, C# needs `Nullable`, `CheckForOverflowUnderflow` and `TreatWarningsAsErrors` on, Python needs mypy or pyright in strict mode, Java needs `-Xlint:all` and `-Werror`, Ruby needs Sorbet at `typed: strict` or strict Steep, Go needs `go vet` or a linter, Kotlin, Scala, C, C++ and Swift need warnings as errors, Rust needs release overflow checks and `cargo clippy -D warnings`, PHP needs `strict_types` and PHPStan or Psalm at their strictest, JavaScript is held to the TypeScript rules once `checkJs` is on, and a configured check must run that checker. The gate file lists each miss under `## Compiler strictness` ([configuration](configuration.md)).
- With `journeyTests` set (off by default), a diff that changes, deletes or renames a listed journey test fails the gate with `journey-test-edited`, in either `slop.mode`. A file the job adds is no edit. Only a person allows one path for one job, with `feedback <job> "<why>" --allow-journey <path>`, and such a job always goes to a human at approval. The gate reads paths only: it does not judge whether a journey asserts enough.
- Ten rules flag. Four of them flag one case each and block the rest: `stub-marker` flags Python's `raise NotImplementedError`, which is also how an abstract method is written, `gate-bypass` flags the skip-CI markers, which release bots use, `dependency-without-lockfile` flags a lockfile found only in a parent directory, and `diff-too-large` flags a diff over `slop.maxDiffLines` and blocks one over `slop.diffCeiling` (twice `slop.maxDiffLines` unless set).
- Six only flag:
  - `test-cases-removed` (a test file that still exists loses more test cases than it gains);
  - `assertions-removed` (the same count over assertions, when no case was lost);
  - `unlisted-test-edit` (a test file that existed before the job loses an assertion line, edited or removed, and the spec's `## Tests that change` section does not list it: a build that cannot meet a test can change what the test expects instead; silent when the job has no spec, and when the file is already flagged as losing assertions);
  - `swallowed-error` (an added catch block with an empty body, or a Python except whose body is only pass; a body holding a comment that explains why is not flagged);
  - `snapshot-without-test` (a snapshot file changes while no test file does);
  - `added-dependency` (one flag per dependency a manifest or a `requirements*.txt` file gains, so a reviewer checks that the package is real and needed).

The gate runs again at merge time when the base branch moved after it ran (the base check), so two green jobs cannot merge into a red base unchecked.

**Gaps are found before code, not after.** The spec check costs one agent. A gap found in review costs a rebuild and a second round of every reviewer.

**Review matched to risk.** A copy change gets two reviewers on a faster model. A high-risk change to personal data gets security, privacy and doubt reviewers on the strongest model.

The routing is one function in `factory/lib/core.mts`, and the gate corrects it from the files the build actually changed: a build that touches a dependency manifest, an auth module or a stylesheet gains the reviewers for it, and a build of at least `routing.simplification.minLines` changed lines (600 by default) gains the simplification reviewer. A build that adds a migration or schema file its plan did not cover goes back to design and spec, and a human approves the plan before it builds again.

**Your own reviewers and rules.** A team adds a reviewer for its own rules (an API style guide, a compliance rule set) with a rules file in `factory/custom/reviewers/<name>.md` and a trigger in `routing.custom`: always, from a risk level, for some areas of code, or for some kinds of job. It is routed, re-routed by the gate and counted like a built-in reviewer. Rules for one stage go in `factory/custom/guidelines/<stage>.md`, and that stage's brief points its agent at them. Upgrades never touch `factory/custom/`.

**Reviewers that never catch anything.** Each reviewer costs a full read of the diff. The factory counts, per project, how often each reviewer failed a build (`job.mjs stats`, `reviewerYield`). On a low- or medium-risk job, intake leaves out a built-in reviewer that gave at least 40 verdicts here and failed at most 1% of them, unless it is code, security or privacy, or the job falls in the quarter sampled to keep its record current (`routing.yield`). On this repository's own history that leaves out about one reviewer run in ten without losing a fail any of them gave.

**Humans where judgement matters.** A human is asked at three points, each for a reason:

- before building, when the spec has a question only a person can answer, the plan includes a decision that is expensive to reverse, the job hits a design trigger (`designTriggers`), or a bug came back after earlier fixes that did not hold;
- before merging, when the job is high risk, touches protected paths (`migrations`, `billing`, `auth`, `.github`, and the factory itself), or the approver agent is unsure;
- at random, for one in five jobs that would otherwise auto-merge, so that you keep reading a sample of what ships. Set `approval.auditRate` to change this, or `approval.autoMerge` to `false` to approve everything yourself.

**Every pull request reads the same way.** The description is written for someone who has not seen the code, in a fixed order the gate enforces:

1. **Summary** in plain words, as three separate parts: what changes, why, and how.
2. **Component diagram**, colour coded: green for newly added, amber for changed, grey for not changed.
3. **Sequence diagram** of the main flow.
4. **Tests**: what was tested at a high level, followed by the checks the factory actually ran and their results.

The builder writes it, the factory applies the same colours and legend to every diagram, a build without it does not pass the gate, and the reviewers check that it matches the code, as does the approver when it runs. The risk, review history, builder notes, design and spec follow underneath, folded away.

**Everything is written down.** Each job keeps its issue, intake, spec, build notes, gate results, every review, the approval decision and your feedback as Markdown in `factory/jobs/<id>/`, and posts its progress as comments on the GitHub issue. The pull request says plainly that agents wrote it and points at what a human should look at. Every commit the factory makes on a job's branch, and the commit that lands on the base branch, ends in `Factory-Job: <id>` and `Factory-Stage: <stage>` trailers, so `git blame` leads from a line to its commit, and the commit to `factory/jobs/<id>/`.
