# Configuration

Everything is in `factory/factory.config.json`.

| Setting | Default | Meaning |
|---|---|---|
| `label` | `factory` | Issues with this label are picked up. |
| `concurrency` | `3` | Jobs running at once. Jobs waiting on a human do not count. |
| `maxRounds` | `3` | Review rounds before a job is handed to a human, or sooner, when a round repeats the round before it (a review finding marked `Repeats: yes`, or an unchanged reviewed commit). Rounds opened by a base conflict at merge do not count; `maxBaseRounds` caps those. |
| `maxBaseRounds` | `3` | Rounds opened because the base branch moved and conflicts at merge, before the next such conflict goes to a human. `0` sends every one to a human. |
| `maxGateFailures` | `5` | Failed gates before a job is handed to a human, or sooner, when two failures in a row are the same. |
| `hostWaitMinutes` | `30` | How long an approved merge waits for the host's checks that are still running (or not yet reported on a fresh push) before it goes to a human. `0` turns waiting off. A very large value means the wait never ends on its own. |
| `planReview` | `high-pain` | When a human approves the plan: `high-pain`, `always` or `never`. A job that hits a `designTriggers` entry gets a plan review too, unless this is `never`. A change can add a plan review to a job whose spec is not yet accepted, but never cancels one the job's plan holds. A bug job escalated by `recurrence.escalateAt` gets one even under `never`. A job the gate sends back to design (`routing.redesign.surfaces`) gets a plan review whatever this says. |
| `specReview` | `true` | Run the spec check before building. `false` turns it off for every job, front-page docs jobs included. |
| `maxSpecRounds` | `2` | Times the spec writer may revise on its own before the open gaps go to a human, or sooner, when a round repeats the round before it (an earlier spec check item marked `no` in the `## Earlier gaps` table, an unchanged spec, a spec changed only in wording, or the same Boundary-probe failure). |
| `maxAutoAnswers` | `2` | Times per job the factory may accept the spec check's recommended answers itself when no item needs a human. It never does so for a docs job that changes a `frontPage` file. `0` turns this off. |
| `grill.fullReadAbove` | `0.4` | From spec round 2 on, the spec check reads only the spec sections that changed and those that name what changed, unless more than this share of the spec's lines changed (lines not found in the other version, over the longer version's non-blank lines), which sends it back to reading the whole spec. `0` always reads the whole spec; `1` never reads it whole for size alone. A value that is not a number from 0 to 1 reads the whole spec. |
| `resume.enabled` | `true` | When a job comes back to the spec writer or the builder, `NEXT:` names the earlier agent run to continue instead of a fresh agent, when the two limits below allow it. Any value other than `true` always starts a fresh agent. |
| `resume.maxIdleMinutes` | `4` | A run whose last message is older than this is not continued: its prompt cache (5 minutes) has likely expired, and continuing it would cost more than a fresh agent. A value that is not a number of 0 or more turns continuing off. |
| `resume.maxContextTokens` | `120000` | A run whose context at its last message was larger than this is not continued. A value that is not a number of 0 or more turns continuing off. |
| `contextPack.maxBytes` | `40000` | When `spec-done` accepts a spec, it writes `context.md` in the job folder for the spec check, the builder, the reviewers and the approver: the definitions, callers, I/O trace locations and files the spec names. This caps its size in UTF-8 bytes; what the cap leaves out is listed under Left out. `0` turns the pack off. A value that is not a whole number of 0 or more uses the default, and the pack says so. |
| `atlas.maxBytes` | `40000` | The size cap, in UTF-8 bytes, of the repo atlas as `renderAtlas` renders it; what the cap leaves out is listed under Left out. `0` turns the atlas off: `job.mjs atlas` builds and writes nothing, `create` does not refresh it, and no job gets `atlas.md` or a `## Repo atlas` brief section. A value that is not a whole number of 0 or more uses the default, and the rendered atlas says so. |
| `notes.freshDays` | `90` | How many days a research note stays fresh after it was last verified (`job.mjs note`). A note's own `freshDays` (1 to 3650) overrides it. A value that is not a whole number from 1 to 3650 uses 90, and `note list` says so. Stale notes are kept and listed as stale. |
| `notes.maxBytes` | `8000` | The size cap, in UTF-8 bytes, of the fresh notes each job's `notes.md` shows; fresh notes the cap leaves out are listed under Left out. `0` turns delivery off: the store is not read, and no job gets `notes.md` or a `## Research notes` brief section. A value that is not a whole number of 0 or more uses the default, and `notes.md` says so. |
| `probes.anchors` | see `factory/lib/core.mjs` (`afterGrill`, `decideApproval`, `REVIEW_CONTRACT.md`, ...) | Names of the functions, config keys and files that decide whether a job skips a human, a reviewer or a stage, and of the Markdown readers those decisions read. A spec (outside Self-check) or diff that names one, or a spec whose first `## Plan` names a function and its file where one of them uses that function, needs a `## Boundary probes` section and a probe beyond it (lesson L10). Hand-maintained; `[]` turns the check off. |
| `probes.traceAnchors` | see `factory/lib/core.mjs` (`tryMerge`, `blockJob`, `comment(`, ...) | Names of the steps of `job.mjs`'s merge and gate flow. A spec that names one outside Self-check needs a `## I/O trace` section whose numbered steps name each of them (lesson L14); `spec-done` refuses it until then. `[]` opts a project out. |
| `probes.testAnchors` | see `factory/lib/core.mjs` (`probes.anchors`, `parseGrill`, `SLOPPY_WORK_KINDS`, ...) | Names of the functions, constants and config lists whose whole value or order tests assert. A spec whose first `## Plan` section names one needs a `## Tests that change` section with a readable row naming each: each test or bench line that changes and its new value, or `none` and the search that was run (lesson L91); `spec-done` refuses it until then. A project's list replaces the default; `[]` opts a project out. |
| `probes.throwClaims` | `[]` | Phrases that say a function never throws, matched in any letter case at the start of a word, between a line's code spans. A spec line outside the exempt sections that holds one ties the functions it names in code spans in call form; `spec-done` refuses until the acceptance criteria call each with `null` and with `[null]` and no signature the spec writes for it destructures a parameter (lesson L78). Off by default and meant for JavaScript or TypeScript projects, since `null` and `[null]` are JavaScript inputs: a project opts in by listing phrases, as this repository does with `['never throw', 'does not throw', "doesn't throw", 'must not throw', 'cannot throw', 'nothing throws', 'without throwing']`. |
| `probes.docAnchors` | `[]` | Names whose behaviour the project's documentation describes line by line: a command file, or a function whose result a command refuses on or writes. A spec whose first `## Plan` section names one (a whole name; a lower-case-only one only in a code span) needs a `## Docs that change` section: a Name, Where and New text table, every row readable, with at least one row whose Where is `search` and whose New text holds the search that was run in a code span, and a row for each documentation line that changes, its file in a code span and its new text (lesson L51); `spec-done` refuses it until then. Off by default: a project opts in by listing names, as this repository does with `['job.mjs', 'decideLoopStall', 'decideFastLane']`. Hand-maintained: a name joins when a spec check finds a documentation line a spec missed for it. |
| `probes.knownGaps` | `null` | The path, relative to the repository root, of the document whose `## Known gaps` section records the limits a spec accepts. When it names a regular file in the job's worktree with that heading outside a code block or HTML comment, every item of a spec's first `## Out of scope` and `## Assumptions` sections must cite an acceptance criterion that names the file, says Known gaps and quotes the new bullet's text in a code span of at least 20 letters, or say `no gap:` and why in at least 20 letters (lesson L119); `spec-done` refuses it until then. `null`, an empty or non-string value, an absolute path, a `..` segment or a control character turns the check off, and so, silently, does a missing file or heading. Off by default, and `install.mjs` leaves it out of a new project's config, since every installed project receives a copy of the factory's own `factory/DESIGN.md`; this repository sets `"factory/DESIGN.md"`. |
| `playbooks` | see `core.mjs` | Per kind of job: whether it is designed and spec-checked, how the builder approaches it, which skills fit. |
| `routing` | see `core.mjs` | Which reviewers run for which risk levels, kinds of job and areas of code. |
| `routing.simplification.minLines` | `600` | The changed lines (added plus removed, `slop.generated` paths left out, as the gate file's `Diff:` line counts them) at which the gate adds the `simplification` reviewer, who asks whether the change could be smaller. A job still in the fast lane after the gate never gets it, and a job that has it keeps it. `null`, or any value that is not a whole number from 0, turns it off; a config without the key gets the default. |
| `routing.redesign.surfaces` | `['data']` | The surfaces that send a job back to design when the gate finds its diff adds one the job did not have: the job goes through design, spec (with the spec check when `specReview` is on) and a human plan review, whatever `planReview` says, before it builds again, keeping the code on its branch and its review round. A surface the job already has never does, so each sends a job back at most once. `[]` turns it off; a value that is not a list, and names that are not surfaces, are ignored. |
| `surfacePaths` | see `core.mjs` | Globs per surface (`deps`, `data`, `auth`, `infra`, `ui`, `docs`), case ignored. When a job is planned, the surfaces its expected files map to also feed the `designTriggers` `surfaces` trigger. When the diff touches a surface intake did not flag, the gate adds it and the reviewers it routes, and says so under `## Re-route` in the gate file. A project's list replaces the default for that surface. |
| `fastLane` | `types: ['docs', 'chore']`; `paths`: `**/*.md`, `**/*.mdx`, `**/*.rst`, `**/*.adoc`; `exclude`: anything inside a hidden folder, and agent and instruction files (see `core.mjs`) | Which jobs skip the design stage (unless a `designTriggers` entry fires or their bug recurred, `recurrence.escalateAt`) and the spec check and get one reviewer, `code`: a type in `types`, rated risk `low` and pain `low`, with no surface but `docs`. A docs job whose expected files include a `frontPage` file keeps the lane but still gets the spec check. At the gate each changed path must match `paths`, match none of `exclude`, `approval.escalatePaths` or the charter, and map to no surface but `docs`. Any other path takes the job out of the lane as the `logic` surface, and the gate adds the reviewers that then route. Risk and pain are fixed in code. `types: []` turns the lane off, and so does a `fastLane` that is not an object or a `types`, `paths` or `exclude` that is not a list. By default no configuration file is trivial, because a config file changes behaviour; a project can add a config file's glob to `paths`, but a protected path, a charter file or a path another surface claims (such as `package.json`) never is. |
| `charter` | `PRODUCT.md`, `DESIGN.md`, `CONSTRAINTS.md`, `GLOSSARY.md`, `CONTEXT.md`, `docs/adr/**` | Root files that form the [product charter](#product-charter), case ignored. `[]` turns it off. |
| `frontPage` | `README.md` | Root globs for the project's front-page files, case ignored. A docs job whose expected files (the paths in intake's `## Where it lands`, or the issue's when the intake has no such section) include one gets the spec check, even in the fast lane, and every question or gap that check leaves for the factory waits for a human instead of being answered with its recommendations. `specReview: false` still turns the spec check off. `[]` turns the rule off; a value that is not a list of non-empty strings falls back to the default. |
| `designTriggers` | `paths: []`; `surfaces: ['data', 'auth']`; `keywords`: `schema change`, `schema changes`, `schema migration`, `schema migrations`, `database schema`, `database migration`, `database migrations`, `alter table`, `drop table`, `drop column`, `add column`, `rename column` | Rules that give a job the design stage and a human plan review whatever intake rated it, in the fast lane too and for a type whose playbook has no design stage. `paths`: globs, case ignored, against the job's expected files (the paths in intake's `## Where it lands`, or the issue's). `surfaces`: a surface intake flagged, or one the expected files map to through `surfacePaths`. `keywords`: phrases matched as whole words, case and punctuation ignored, in the issue's title and body. `planReview: never` keeps the plan review off but not the design stage. The brief's `Design forced by:` line and the accept comment name what fired. `[]` turns one list off; a list that is not a list of non-empty strings, a surface not in the list of surfaces, or a keyword with no letter or digit, falls back to the default. On upgrade the defaults apply at once: a low-risk job on the `data` or `auth` surface now stops for a design and a plan review. |
| `memory.maxLessonsInBrief` | `12` | How many lessons each brief carries, after keeping only its reader's. |
| `memory.promoteAfter` | `3` | Sightings at which a lesson waits for a check: the factory files a ticket for it under `collect.label`, and the spec check must answer it on every job whose brief carries it; a job carries the lessons fixed when it was planned, so one planned after `job.mjs lesson landed` records the check no longer does. A value that is not a whole number of 1 or more reads as 3. |
| `skills.autoInstall` | `true` | Install missing agent skills automatically. |
| `skills.sources` | see file | Which skills the factory expects, and the repository each comes from. |
| `skills.optional` | see file | Skills some agents name and use when present, which the factory never installs. |
| `checks` | auto-detected | Commands the gate runs in the job's worktree. A new install fills them from a [stack preset](#stack-presets) when it recognises the project's stack. See [Recommended checks](#recommended-checks) for external tools worth adding. Each entry may carry `baselineMs`; see [Checks](#checks). |
| `setup` | auto-detected | Commands that prepare a fresh worktree, such as `npm ci`. For a bug job they also run in the regression check's base worktree at every gate (`regression.cmd`). A new install fills it from a [stack preset](#stack-presets) when it recognises the project's stack. |
| `regression.cmd` | `null` | For bug jobs: a shell command that runs only the test files put in place of `{files}` (exactly once), such as `node --test {files}` or `python -m pytest {files}`. The gate runs it on the branch, where it must pass, and on the base code with the branch's test files laid over it, where it must fail. Paths are given with forward slashes, and every `/`-separated part of a path must be non-empty, hold only ASCII letters, digits, `.`, `_` and `-`, not start with `-`, and not be `.` or `..`. `null` turns the check off, and the gate file says it did not run. Read from the main branch only. A new install fills it from a [stack preset](#stack-presets) when it recognises the project's stack. |
| `regression.paths` | `null` | Globs that pick the regression test files from the paths a bug job adds or changes; `null` uses `slop.testPaths`. Only these files are run and laid over the base. A [stack preset](#stack-presets) sets it together with `regression.cmd`. |
| `models` | see file | Model per stage, and per risk level for reviewers. |
| `modelEvidence` | none | This repository only: for each model slot (a dotted path of `models`, such as `reviewer.high`) and agent, the model trial behind its model, as `{ "baseline": "<run>", "candidate": "<run>" }` naming run files in `evals/runs/`. `node evals/eval.mjs models` checks it, and `npm test` runs that. `install.mjs` leaves it out of a new project's config. |
| `approval.autoMerge` | `false` | Allow merges with no human. Off until you trust the checks and reviews. |
| `tracker.commandPrefix` | `/factory` | What a ticket comment must start with to be read as an answer to the factory. |
| `tracker.trusted` | owner, members, collaborators | Whose ticket comments the factory acts on, by GitHub author association. Not used on Jira: see `tracker.jira.trusted`. |
| `tracker.type` | `github` | Which ticket tracker the factory talks to: `github` (GitHub Issues through `gh`), `jira` (Jira Cloud, which needs `tracker.jira`; the factory queues, reads, comments on, labels, reopens and files Jira tickets, a split's children as sub-tasks of their parent, links each pull request to its ticket and moves the ticket to Done when the pull request merges) or `fake` (a tracker kept in `.factory/fake-tracker.json`, for tests and for trying the factory without a tracker, one process at a time). Run `fake` with `FACTORY_NO_GH` set: with GitHub on, pull requests name the fake ticket's number as if it were a GitHub issue. Set `"keyPrefix": "PROJ"` in that file and the fake tracker files tickets with keys such as `PROJ-101`, as Jira does. A ticket id is a positive number or such a key: `job.mjs create PROJ-7` starts a job for a key, `Depends on PROJ-12` names one, and a pull request for a keyed ticket says `Refs PROJ-7` instead of `Closes #<n>`. Any other value stops `job.mjs` and the collector with an error naming the key. |
| `tracker.jira.baseUrl` | none | With `tracker.type` `jira`: the site's https address, such as `https://example.atlassian.net`, with no user, password, query or fragment. The account is never in the config: set `FACTORY_JIRA_EMAIL` (the Atlassian account's email) and `FACTORY_JIRA_TOKEN` (an API token from id.atlassian.com) in the environment. Without them the tracker is off and every call says so; no error message repeats either value. |
| `tracker.jira.project` | none | With `tracker.type` `jira`: the project key, such as `PROJ`. Ready tickets are its issues with the factory label in a status outside the Done category, oldest key first. |
| `tracker.jira.trusted` | none | With `tracker.type` `jira`: the Jira account ids whose `/factory` comments the factory acts on, such as `["5b10ac8d82e05b22cc7d4ef5"]` (an account id is in the person's profile URL). Jira comments carry no role, so with no list no comment is trusted and nobody can approve or steer a job from a Jira ticket. The factory keeps only a comment's account id, never an email or name. |
| `tracker.jira.transitions` | `{}` | With `tracker.type` `jira`: the workflow transitions the factory sends, by name: `reopen` (to reopen a ticket) and `done` (to finish one on merge), each matched against the issue's available transitions ignoring letter case. Left out or `null`, the factory takes the first transition that leads outside the Done status category to reopen, and the first into it to finish. A name the issue does not offer stops with an error that lists the transitions it does. The factory's labels (`factory`, `factory:running`, `factory:needs-human`) are ordinary Jira labels. |
| `tracker.jira.issueType` | `null` | With `tracker.type` `jira`: the issue type of a ticket the factory files without a parent, such as a lesson's ticket. `null` takes `Task`, or the project's first type that is not a sub-task. |
| `tracker.jira.subtaskType` | `null` | With `tracker.type` `jira`: the issue type of a split's child, filed as a sub-task of the split ticket. `null` takes the project's first sub-task type, whatever it is called (`Subtask`, `Sub-task`). |
| `tracker.jira.jql` | `null` | With `tracker.type` `jira`: one line of JQL that replaces `project = "<project>" AND labels = "<label>"` as the filter for ready tickets, such as `filter = 10001`. The factory adds `AND statusCategory != Done ORDER BY key ASC`, so it may not sort. |
| `codeHost.type` | `github` | Which code host opens, reads and merges pull requests: only `github` for now. `FACTORY_NO_GH` turns off GitHub as both tracker and code host. Any other value stops `job.mjs` and the collector with an error naming the key. |
| `memory.sampleCleanJobs` | `0.1` | Share of cleanly merged jobs that still get a retro. |
| `memory.retroBatch` | `10` | Finished jobs waiting to be learned before the factory offers one retro over all of them; `/factory learn` offers it sooner. One retro covers at most the larger of this and 15 jobs, oldest first; the rest wait for the next. A value that is not a whole number of 1 or more reads as 10. |
| `memory.retireAfterJobs` | `30` | Counted jobs after which `job.mjs learned` archives a lesson no job sighted: it stays in `factory/memory/lessons.json`, is listed under "Archived" in `factory/LESSONS.md`, and is left out of the briefs of jobs planned from then on. A counted job is a finished job in this checkout's `factory/jobs/`, merged or learned and not waiting to be learned, that the lesson applies to by type and surfaces. Lessons waiting for a check and lessons whose check landed are never archived. A value that is not a whole number of 1 or more reads as 30. |
| `approval.auditRate` | `0.2` | Share of auto-mergeable jobs sent to a human anyway. |
| `approval.escalateRisk` | `["high"]` | Risk levels that always need a human. |
| `approval.escalatePaths` | see file | Paths that always need a human. A [stack preset](#stack-presets) adds its own after these, such as `db/migrate/**` for Rails. |
| `slop.rules` | `[]` | The project's own slop rules: see [Project slop rules](#project-slop-rules). A [stack preset](#stack-presets) may add rules, such as Rails' `strong-migrations-bypass`. |
| `slop.mode` | `fail` | `fail` blocks on slop findings of severity block; `warn` only reports them. Flags never block in either mode, and credentials always block. |
| `slop.maxDiffLines` | `800` | The target size of a job's diff, in changed lines: added plus removed, where `slop.generated` paths do not count and `slop.ignorePaths` do. A diff over it is a `diff-too-large` flag for the reviewers; it does not fail the gate. |
| `slop.diffCeiling` | `null` | The hard limit on a job's diff, counted the same way: a diff over it is a blocking `diff-too-large`. In `factory/factory.config.json` on the main branch, `null` or any value that is not a whole number from 0 to 9007199254740991 means twice `slop.maxDiffLines`; in a job's own branch config such a value fails the gate as `job-config-invalid`. Before this setting existed, a diff over `slop.maxDiffLines` failed the gate; set `slop.diffCeiling` to the same number to keep that. |
| `growth.overFactor` | `2` | A job is reported as over its spec's size estimate when it added more than this many times the lines the estimate planned, and at least `growth.minExcess` more. A value that is not a number above 1 is read as the default. The report is advisory: nothing the factory decides reads it. |
| `growth.minExcess` | `150` | The fewest lines past its estimate a job must add to be reported as over it, so a small job is not flagged for a small excess. A value that is not a whole number of 0 or more is read as the default. |
| `runner.adapter` | `claude-code` | The CLI adapter the headless orchestrator starts agents with: `claude-code`, `copilot` (GitHub Copilot CLI), `gemini` (Gemini CLI), `codex` (OpenAI Codex CLI), `kiro` (Kiro CLI, formerly Amazon Q Developer CLI) or `grok` (xAI's Grok Build). Set `models` to names that CLI accepts. See "Other agent CLIs" in [how-it-works.md](how-it-works.md). |
| `runner.command` | `null` | The CLI to run; null runs the adapter's own command from PATH (`claude`, `copilot`, `gemini`, `codex`, `kiro-cli` or `grok`). On Windows it must be an `.exe`: a `.cmd` or `.bat` CLI is refused. |
| `runner.permissionMode` | `auto` | The permission mode of every headless agent run: `auto`, `acceptEdits` or `dontAsk`. `bypassPermissions` is refused. |
| `runner.timeoutMinutes` | `{ "default": 45, "build": 120 }` | Minutes one agent run may take, by stage (`default` for the rest); past it the run's process tree is killed and the run counts as failed. |
| `runner.maxBudgetUsd` | `null` | A spending cap in dollars per agent run, passed as `--max-budget-usd`; null sets none. |
| `runner.stages` | `{}` | A stage the headless orchestrator runs on another CLI or model: `intake`, `decompose`, `design`, `spec`, `grill`, `build`, `review` or `approve`, each `{ "adapter": ..., "model": ..., "command": ... }`, any of the three. For example `{ "review": { "adapter": "codex", "model": "gpt-6.2-sol" } }` builds with Claude Code and reviews with Codex. Each run records its CLI and model, which `job.mjs status` shows per stage. A chat session ignores it. |
| `runner.reviewerFamily` | `any` | `different` refuses to start a headless run when a reviewer model is in the builder's model family (Claude, OpenAI, Gemini or Grok, read from the model's name) or names no family the factory knows, so reviewers judge a build with eyes trained differently. `any` checks nothing: with one CLI, every stage is one family. |
| `planner.enabled` | `false` | Turns on the backlog planner: an idle `queue` offers a planning run, and `job.mjs plan` runs one. This repository turns it on; `install.mjs` leaves the `planner` block out of a new project's config. |
| `planner.autoPick` | `false` | When `true`, a pick starts at intake at once; otherwise it waits as `needs-human` for `/factory approve`. Only the boolean `true` turns it on. |
| `planner.priorityLabels` | `["priority:P1", "priority:P2", "priority:P3"]` | Labels that make an open issue a candidate, highest first: 1 to 9 distinct names of 1 to 50 characters, compared exactly. A higher one always ranks first. |
| `planner.skipLabels` | `["factory:shelved", "wontfix"]` | Labels that keep an issue out of every plan, at most 20. Issues labelled `factory` or `factory:*` are left out too. |
| `planner.roadmap` | `null` | The roadmap issue's number: the planner reads its body, and it is never picked. This repository sets 146. |
| `planner.maxBytes` | `60000` | The size cap of `backlog.md` in UTF-8 bytes, 0 to 200000: past it, issue bodies are left out, the highest-numbered candidate first. |
| `recurrence.escalateAt` | `2` | A bug job whose bug was already fixed this many times (earlier merged jobs with the same issue number or the same `Factory-Source:` key, or the merged jobs of a linked split's children) gets a design stage and a human plan review, whatever its risk, pain, lane or `planReview`. `0` turns this off; the earlier fixes still reach the briefs. A value that is not a whole number of 0 or more is read as the default. |
| `recurrence.commonFileJobs` | `5` | A file that at least this many earlier merged jobs changed is left out when a bug's brief lists earlier jobs that changed the same files. Those jobs are never counted as fixes. A value that is not a whole number of 1 or more is read as the default. |
| `collect.sources` | inbox | Where new work comes from (below). |
| `pricing` | published rates | `models`: dollars per million tokens for each model id, by kind (`input`, `output`, `cacheRead`, `cacheWrite5m`, `cacheWrite1h`), with the `source` and `asOf` date they were copied from; set one model to override it. A top-level number (`"opus": 15`) prices only legacy single-number records. Used by `job.mjs status`, `job.mjs stats` and the dashboard. |

## Checks

`checks` in `factory/factory.config.json` holds the commands that prove a build is good. The gate runs each in the job's worktree, and a non-zero exit fails it. With none set, the factory guesses them from `package.json` and similar files. A new install of a Rails, Django, .NET, Java or Go project gets them from the [stack preset](#stack-presets). For example:

```json
"checks": [
  { "name": "lint", "cmd": "npm run lint" },
  { "name": "types", "cmd": "npm run typecheck" },
  { "name": "test", "cmd": "npm test" },
  { "name": "build", "cmd": "npm run build" }
]
```

An entry may also carry `baselineMs`: the check's expected time on the machine that runs the gate, in milliseconds, a whole number above 0. When a run takes more than twice that, the gate file names the check under `## Check timing`. That section never fails the gate. A value that is not a whole number above 0 is shown there as ignored, except `null`, which counts as not set.

A job's branch may change `checks` in its own `factory/factory.config.json`. Its checks run on top of main's, with one exception: a branch check replaces one of main's checks when it is the only branch check with that check's `name`, exactly one of main's checks has that `name`, and no branch check keeps main's `cmd`. The gate runs the replacement where main's check would run and skips main's check only when the replacement failed (the gate fails anyway) or printed a full passing node --test summary; otherwise both run. The gate file lists every skip, reviewers check that the replacement covers main's tests, and a skip always sends the job to a human before it merges, with the number of tests the replacement ran. A branch entry may carry `baselineMs` too, which counts only on its own added or replacing checks, since a branch entry with one of main's commands is dropped. A branch `baselineMs` that is not a whole number above 0 fails the job's own rules.

[Recommended checks](#recommended-checks) lists external tools worth adding.

## Stack presets

When `install.mjs` creates `factory/factory.config.json` (never when one exists), it reads a few files at the project root (and, for .NET, the project files a root solution lists) and, when exactly one stack preset matches, adds that preset's settings to the new config. The result is ordinary config: edit it like any other. The installer prints the stack it found and every line it added. When two presets match it applies neither and says which matched. Today there are five presets, Ruby on Rails, Django, .NET, Java and Go.

A preset only adds. A list (`approval.escalatePaths`, `checks`, `setup`, `slop.rules`) keeps every entry it had and gains the preset's entries that are not already in it; settings inside an object are merged one by one; any other value is replaced.

**Ruby on Rails** is detected when `config/application.rb` exists at the root and the project uses the `rails` or `railties` gem. A gem counts as used when `Gemfile.lock` lists it as a resolved gem (a line of four spaces, the name, a space and `(`), or, only when there is no `Gemfile.lock`, when the `Gemfile` has an uncommented `gem "name"` line. A Rails app in a subfolder is not detected.

| Setting | Added | Only when |
|---|---|---|
| `approval.escalatePaths` | `db/migrate/**`, `db/*_migrate/**`, `db/schema.rb`, `db/*_schema.rb`, `db/structure.sql`, `db/*_structure.sql` | always |
| `setup` | `bundle install` | always |
| `setup` | `bundle exec rails db:test:prepare` | a test check is added and `config/database.yml` exists |
| `checks` | `rubocop`: `bundle exec rubocop` | the project uses `rubocop`, `rubocop-rails` or `rubocop-rails-omakase` and has `.rubocop.yml` |
| `checks` | `packwerk`: `bundle exec packwerk check` | the project uses `packwerk` and has `packwerk.yml` |
| `checks` | `rspec`: `bundle exec rspec` | the project uses `rspec-core` or `rspec-rails` |
| `checks` | `test`: `bundle exec rails test` | no rspec, and a `test` folder exists |
| `regression` | `bundle exec rspec {files}` on `spec/**/*_spec.rb` | the rspec check was added |
| `regression` | `bundle exec rails test {files}` on `test/**/*_test.rb` | the `test` check was added |
| `slop.rules` | `strong-migrations-bypass`: a `flag` on an added line holding `safety_assured` under the migration folders | the project uses `strong_migrations` |

Every command runs through `bundle exec`, so each job's worktree needs Ruby and Bundler, and the test checks need the database `config/database.yml` names to be reachable from it (checks inherit the environment, so a database URL in an environment variable works). With a server database such as PostgreSQL every job's worktree uses the same test database, so set `concurrency` to 1 or name the database from an environment variable. strong_migrations gets no check of its own: it acts only while a migration runs, and migrations already go to a human. Rails views (`app/views/**/*.erb`) do not reach the UI reviewer unless you add `app/views/**` to `surfacePaths.ui`.

**Django** is detected when `manage.py` exists at the root and the project depends on `django`. A package counts as a dependency when one of these root files names it, compared in lower case with each run of `-`, `_` and `.` read as one `-`: `requirements.txt` or `requirements-dev.txt` (an uncommented requirement line), `pyproject.toml` (an entry of a multi-line `dependencies` array under `[project]` or of an array under `[project.optional-dependencies]`, or a key of a `[tool.poetry.dependencies]`, `[tool.poetry.dev-dependencies]` or `[tool.poetry.group.<name>.dependencies]` table), `Pipfile` (a bare key under `[packages]` or `[dev-packages]`), or `poetry.lock` or `uv.lock` (a line that is exactly `name = "<package>"`). Any of these files counts, so a dev dependency only the lock file lists is seen. A Django project in a subfolder is not detected.

Commands run through the installer the files show, the first that applies: `uv.lock` means uv, `poetry.lock` Poetry, `Pipfile` Pipenv, and `requirements.txt` or `requirements-dev.txt` pip. With none of them, commands run with `python`.

| Setting | Added | Only when |
|---|---|---|
| `setup` | `uv sync --locked`, `poetry install --no-root`, `pipenv sync --dev`, or `python -m pip install` with `-r requirements.txt` and `-r requirements-dev.txt` for each that exists | the files show an installer |
| `checks` | `ruff`: `ruff check` through the installer (`uv run --locked ruff check`, `poetry run ruff check`, `pipenv run ruff check`, else `python -m ruff check`) | the project depends on `ruff` |
| `checks` | `ruff`: `ruff check` | no `ruff` dependency, but `ruff.toml`, `.ruff.toml` or a `[tool.ruff]` table in `pyproject.toml` |
| `checks` | `pytest`: `pytest` through the installer (`uv run --locked pytest`, `poetry run pytest`, `pipenv run pytest`, else `python -m pytest`) | the project depends on `pytest` or `pytest-django` |
| `checks` | `test`: `python manage.py test --noinput`, after `uv run --locked`, `poetry run` or `pipenv run` with those installers | no pytest |
| `regression` | the pytest command with `{files}` on `**/test_*.py`, `**/*_test.py`, `**/tests.py` | the `pytest` check was added |
| `slop.rules` | `django-migration-raw-sql` (`RunSQL(`), `django-migration-non-atomic` (`atomic = False`) and `django-migration-state-split` (`SeparateDatabaseAndState(`): each a `flag` on an added line of a `.py` file directly inside a `migrations` folder | always |
| `approval.escalatePaths` | nothing | the default `**/migrations/**` already sends every app's migrations to a human |

Each job's worktree needs Python and the installer, and the test checks need the database the Django settings name to be reachable from it (checks inherit the environment). With pip the setup installs into whichever Python is active, so run the factory inside a virtual environment. The setup installs only what the installer installs by default, so a package listed only in `[project.optional-dependencies]`, in an optional Poetry group or, with pip, in `pyproject.toml` is missing when the checks run, and a pytest or ruff dependency listed only in a file the preset does not read, such as `requirements-test.txt`, is not seen, so the project gets Django's test runner or no ruff check. Django and pytest-django create one test database for every worktree, and `--noinput` lets one run drop another's, so with a server database set `concurrency` to 1 or name the test database from an environment variable. Without pytest there is no regression command, because Django's test runner takes module names, not file paths. Django's default test module `tests.py` is not a test file to the slop scan unless you add `**/tests.py` to `slop.testPaths`.

**.NET** is detected when the root holds a solution file (a `.sln` whose text holds `Microsoft Visual Studio Solution File, Format Version`, or a `.slnx` whose text holds `<Solution`) or a project file (a `.csproj` or `.fsproj` whose text holds `<Project`), with file extensions compared in any letter case, and there is no `ProjectSettings/ProjectVersion.txt`, which marks a Unity project whose generated files the dotnet CLI cannot test. Besides those root files the preset reads `global.json`, `Directory.Build.props`, `Directory.Packages.props` and every `.csproj` or `.fsproj` a root solution lists (at most 64), so a project in a subfolder counts when the root solution lists it. A solution or project file only in a subfolder is not detected.

EF Core counts as used when a `PackageReference` in one of those project files or in `Directory.Build.props`, or a `PackageVersion` in `Directory.Packages.props`, has an `Include` of `Microsoft.EntityFrameworkCore` or one starting with `Microsoft.EntityFrameworkCore.`, in any letter case; commented-out elements do not count. The `Microsoft.EntityFrameworkCore.Design` package that `dotnet ef migrations add` needs is enough; a third-party provider such as `Npgsql.EntityFrameworkCore.PostgreSQL` alone is not. Tests count as present when such an element names `Microsoft.NET.Test.Sdk`, `MSTest.Sdk`, `xunit.v3`, `TUnit` or `Microsoft.Testing.Platform`, or a project file's `Project` element has an `Sdk` of `MSTest.Sdk`.

Commands act on a target: the root's one solution or, with no solution, its one project. When the target is the root's only solution, solution filter or MSBuild project file (any `.sln`, `.slnx` or `.slnf`, or any file whose extension ends in `proj`, such as `docker-compose.dcproj`), the commands name nothing and the dotnet CLI finds it; otherwise they name it, and only when its name holds just ASCII letters, digits, `.`, `_` and `-` and does not start with `-`. When `global.json` sets the test runner to `Microsoft.Testing.Platform`, `dotnet test` names a solution with `--solution` and a project with `--project`.

| Setting | Added | Only when |
|---|---|---|
| `approval.escalatePaths` | `**/Migrations/**`: EF Core writes its migrations into `Migrations`, with a capital M, which the default `**/migrations/**` does not match, because paths match with case | the project uses EF Core |
| `setup` | `dotnet restore`, or `dotnet restore <target>` | there is a target |
| `checks` | `test`: `dotnet test` or `dotnet test <target>`, or with Microsoft.Testing.Platform `dotnet test --solution <target>` or `dotnet test --project <target>` | there is a target and tests |
| `checks` | `build`: `dotnet build` or `dotnet build <target>` | there is a target and no tests |
| `regression` | nothing | `dotnet test` takes a project, solution, folder or built test assembly, never source files, so nothing fits `{files}` |

With no target (several solutions at the root, or no solution and several projects) the preset adds no commands, so set `checks` and `setup` by hand; it still adds the escalation when the project uses EF Core. Each job's worktree needs the .NET SDK and workloads the project asks for (the SDK version `global.json` pins), access to every NuGet feed it restores from, and the databases or services its integration tests reach. The preset adds no `dotnet format --verify-no-changes` check, because an `.editorconfig` does not show the code is formatted; add it to `checks` yourself when it passes today. .NET test files are not test files to the slop scan unless you add globs such as `**/*.Tests/**` to `slop.testPaths`.

**Java** is detected when the root holds a Maven build (`pom.xml`) or a Gradle build (`build.gradle`, `build.gradle.kts`, `settings.gradle` or `settings.gradle.kts`). A Java file alone, or a build only in a subfolder, does not count. When the root holds both a Maven and a Gradle build, the one whose wrapper (`mvnw` or `gradlew`) is at the root is the project's tool; with both wrappers or neither, the preset cannot tell which one the team runs and adds no check. Flyway or Liquibase counts as used when a root build file (`pom.xml`, a Gradle build or settings file, or the version catalog `gradle/libs.versions.toml`) names its group, `org.flywaydb` or `org.liquibase`, which every Flyway or Liquibase dependency and plugin id carries.

| Setting | Added | Only when |
|---|---|---|
| `approval.escalatePaths` | `src/main/resources/db/migration/**` and `**/db/migration/**`: Flyway reads `classpath:db/migration` by default, a singular folder the default `**/migrations/**` does not match; the second glob covers each module of a multi-module build | a build file names Flyway |
| `approval.escalatePaths` | `src/main/resources/db/changelog/**` and `**/db/changelog/**`, where Liquibase changelogs live by convention | a build file names Liquibase |
| `checks` | `test`: `./gradlew test` with the Gradle wrapper, else `gradle test`; `./mvnw -B test` with the Maven wrapper, else `mvn -B test` | the tool is known |
| `setup` | nothing | Maven and Gradle download dependencies as part of the test run |
| `regression` | nothing | both select tests by class name (`--tests`, `-Dtest=`), never by source file, so nothing fits `{files}` |

The test task runs the unit tests, not the packaging and integration-test phases `verify` or `check` add; change the check if the project relies on those. On Windows, where the wrapper is `gradlew.bat` or `mvnw.cmd`, change `./gradlew` or `./mvnw` to the `.bat` or `.cmd` form. Each job's worktree needs a JDK, network access the first time it downloads the dependencies, and any database the tests use reachable from it.

**Go** is detected when `go.mod` at the root has a `module` line. A Go module only in a subfolder does not count. A Rails, Django or other project that also carries a root `go.mod` (for a tool, say) matches two presets, so the installer applies neither, says which matched and writes the default config. A migration tool counts as used when `go.mod` names its module in a `require` or `tool` directive (commented lines and `replace` do not count); atlas also counts with `atlas.hcl` at the root, and sqlc with `sqlc.yaml`, `sqlc.yml` or `sqlc.json`.

| Setting | Added | Only when |
|---|---|---|
| `checks` | `vet`: `go vet ./...`; `test`: `go test ./...` | always |
| `checks` | `golangci-lint`: `golangci-lint run`, between the two | `.golangci.yml`, `.golangci.yaml`, `.golangci.toml` or `.golangci.json` is at the root |
| `approval.escalatePaths` | `**/*.up.sql`, `**/*.down.sql` and `**/migration/**` | the module uses golang-migrate (`github.com/golang-migrate/migrate`) |
| `approval.escalatePaths` | `**/migration/**` | the module uses goose (`github.com/pressly/goose`) |
| `approval.escalatePaths` | `**/schema.hcl`, `**/*.schema.hcl` and `**/schema.sql` | the module uses atlas (`ariga.io/atlas` or `atlas.hcl`) |
| `approval.escalatePaths` | `**/schema.sql` and `**/schema/*.sql` | the module uses sqlc (`github.com/sqlc-dev/sqlc` or a sqlc config) |
| `setup` | nothing | `go test` downloads the modules it needs |
| `regression` | nothing | `go test` runs packages; given files, it builds only those files as one package, so nothing fits `{files}` |

The default `**/migrations/**` already sends a folder named `migrations` to a human, where these tools' migrations usually live, so the preset adds only what it misses: golang-migrate's up and down files elsewhere, a singular `migration` folder, and the schema files atlas and sqlc read. Each job's worktree needs the Go version `go.mod` names (or a toolchain allowed to download it), network access the first time it downloads the modules, `golangci-lint` when that check is set, and any database the tests use reachable from it.

## Project slop rules

A project adds its own checks to the gate under `slop.rules` in `factory/factory.config.json`, up to 50 of them:

```json
{ "name": "no-hex-colour", "pattern": "#[0-9a-fA-F]{3,8}\\b", "paths": ["src/**/*.css"], "message": "Use a design token, not a hard-coded colour", "severity": "block" }
```

- Every key but `paths` is required, and no other key is allowed. `name` matches `^[a-z][a-z0-9-]{0,63}$` and may not repeat a built-in rule's name. `severity` is `block` or `flag`. `paths` is a list of globs, matched case-sensitively; without it the rule reads every file.
- A rule reads every added line of the files it admits, comments, test files and prose included. It never reads removed or context lines, or `ignorePaths` and `generated` files.
- `pattern` is a JavaScript regular expression from a subset that runs in linear time: literals, `.`, classes (`[a-z]`, `[^"]`), `\d \D \w \W \s \S \t \n \r`, an escaped punctuation character, `^`, `$`, `\b`, `\B`, groups `(...)` and `(?:...)`, `|`, the quantifiers `* + ? {m} {m,} {m,n}` (lazy or not), and lookarounds `(?=x) (?!x) (?<=x) (?<!x)` around one character. No flags, backreferences or other escapes: write `[Cc]` for case.
- A pattern is at most 500 characters and 64 steps: a character or assertion is one, `x{m,n}` costs `m` copies of `x` plus `n - m` copies each one more, `x*` costs `x` plus 2, and each `|` costs 2. A pattern that matches an empty line is refused.
- An entry the gate cannot use is an `invalid-slop-rule` finding, which blocks even in `warn` mode.
- A job's branch config may add rules too; they add to main's, which always run.

## Product charter

A project's charter is the set of files that say what the product is and how it must be built: by default `PRODUCT.md`, `DESIGN.md`, `CONSTRAINTS.md`, `GLOSSARY.md` and `CONTEXT.md` at the repository root and everything under `docs/adr/`, matched without case. `charter` in the config changes the list; `[]` turns it off. Only root paths match, so the factory's own `factory/DESIGN.md` is not a charter file.

- Every job brief lists the charter files on the base branch as binding. The spec writer, builder, code and UI reviewers and approver read them and report a contradiction instead of making one.
- A change to a charter file, renaming one away included, always goes to a human, even with auto-merge on.
- The factory neither runs nor depends on a design linter. A project that keeps a `DESIGN.md` can add `npx -p @google/design.md designmd lint DESIGN.md` (exit 1 on errors) to its own `checks` in `factory/factory.config.json`, as the Design tokens row under [Recommended checks](#recommended-checks) shows; `designmd diff A B` exits 1 on a regression.

## Recommended checks

The gate's built-in scan reads only the diff. It does not look for secrets buried in earlier commits, lint your code, find unused or duplicated code, audit your dependencies or validate design tokens. These external tools cover that ground. The factory does not install or run any of them: you install the ones you want, add them to `checks` in `factory/factory.config.json`, and the gate runs them like any other check. A non-zero exit fails the gate.

| Concern | Command | What it fails on |
|---|---|---|
| Secrets in history | `gitleaks git --log-opts="<base>..HEAD"` | Secrets in the commits the change adds. |
| Lint | `npx @biomejs/biome ci --changed --since=<base>` | Lint and format problems in the files the change touches, including ones those files already had. |
| Unused code, duplication, cycles (JS and TS only; pin the version, for example `npx fallow@<version> audit ...`) | `npx fallow audit --base <base>` | Findings the change introduces. Existing findings do not fail it. |
| Duplication in any language | `npx jscpd . --baseline-from-ref <base> --fail-on-new-clones 0` | Clones that are not in `<base>`. Leave `threshold` out of the jscpd config, or old clones fail it too. |
| Vulnerable dependencies | `osv-scanner scan source -r .` | Every known-vulnerable dependency in the whole tree, new or not. It has no mode limited to the change. |
| Design tokens | `npx -p @google/design.md designmd lint DESIGN.md` | Errors anywhere in the file, not only the lines the change touched. `DESIGN.md` here is your project's own design-token file in the [`@google/design.md`](https://github.com/google-labs-code/design.md) format, not `factory/DESIGN.md`. |

`<base>` stands for the job's base branch or ref. The gate does not fill it in: it runs each command exactly as written, so write your own ref into the command, for example `origin/main`. That ref must exist in the job's worktree, which it does for a remote branch the worktree's repository has fetched.

Each command runs through the platform shell (`cmd.exe` on Windows, `/bin/sh` elsewhere), so it must work in both. Inside the JSON config, escape the inner double quotes as `\"`:

```json
"checks": [
  { "name": "test", "cmd": "npm test" },
  { "name": "secrets", "cmd": "gitleaks git --log-opts=\"origin/main..HEAD\"" },
  { "name": "lint", "cmd": "npx @biomejs/biome ci --changed --since=origin/main" },
  { "name": "duplication", "cmd": "npx jscpd . --baseline-from-ref origin/main --fail-on-new-clones 0" },
  { "name": "dependencies", "cmd": "osv-scanner scan source -r ." }
]
```

## Sources of work

```json
"collect": {
  "label": "factory:triage",
  "autoQueue": false,
  "sources": [
    { "type": "sentry", "org": "acme", "project": "web", "minEvents": 5 },
    { "type": "inbox", "dir": "factory/inbox" },
    { "type": "command", "name": "posthog", "cmd": "node scripts/posthog-errors.mjs" }
  ]
}
```

- **sentry** reads unresolved issues from the Sentry API. Set `SENTRY_AUTH_TOKEN` in your environment.
- **inbox** turns each Markdown file in a folder into an issue.
- **command** runs anything that prints a JSON array of `{ "key", "title", "body" }`. Use it for PostHog, support tickets, a metrics threshold, or any other system.
- **ratchet** migrates the codebase to a stricter check one file at a time. Turn the new rule on with the failing files on an exception list, then add `{ "type": "ratchet", "name": "strict-types", "listFile": "lint-exceptions.txt", "check": "npm run lint:strict" }`. Each collection files one ticket for the next file on the list, and nothing while one is still open, so review stays cheap and the check only ever gets stricter.
- **gardener** proposes deleting dead code: a JavaScript or TypeScript file that nothing imports, names or uses, or the top-level names of one file that no code file uses, tests included. Add `{ "type": "gardener", "keep": ["factory/bin/**", "factory/lib/**", "factory/dashboard/**"] }`: those three folders are the factory's own copies, replaced on upgrade, so never propose them; the factory's own repository keeps `["bench/cases/**"]` instead. `keep` lists globs of paths never proposed, such as files loaded by listing a folder or a library's public entry points. Each collection files at most one proposal, and nothing while a gardener ticket is open; a proposal closed without merging is not filed again while its path, or for a names proposal its path and set of names, stays the same. Promote these by hand, and leave `autoQueue` off. `--dry-run` lists the proposals in filing order, up to `maxPerRun`, without asking GitHub which were filed or declined. A proposal whose text the secrets scan matches is never filed, and every collection reports it as an error, naming its path unless the path holds the match, until the path is in `keep` or the secret is gone.

Collected issues are labelled `factory:triage`, not `factory`, so a person chooses what gets built. Each one carries a `Factory-Source:` line that stops the same problem being filed twice. If a problem is reported again after its ticket was closed, the collector reopens that ticket. Set `autoQueue` to `true` only when you trust a source enough to let it start work on its own.
