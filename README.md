<p align="center"><img src="assets/karkhana-logo.png" alt="Karkhana, the software factory" width="360"></p>

# Karkhana

Karkhana is a software factory: it turns labelled tickets (GitHub, GitLab, Jira or Azure DevOps) into reviewed pull requests, in Claude Code or GitHub Copilot.

[![License: Unlicense](https://img.shields.io/badge/license-Unlicense-blue.svg)](LICENSE) [![Benchmark: scorecard](https://img.shields.io/badge/benchmark-scorecard-blue.svg)](bench/SCORECARD.md)

## What it is

An agentic software factory: tickets go in, and reviewed pull requests come out. Specialist agents do the work, from intake and spec to build and review. A small deterministic program, not an agent, decides what happens next at every step. A person is asked only when the stakes call for it.

## How it works

![GitHub issues, Sentry errors, inbox notes or any command go through intake, design, spec, build, GATE, reviews, approve and base check to merged. The spec check sends gaps back; fails go back to the builder. A human can reject, answers questions, approves the plan, and approves merges on risk, protected paths or a spot-check. The gate shows which tests ran; mistakes become lessons.](docs/images/factory-line.svg)

Design and the spec check run only when a job's plan needs them; the full flowchart is in [How it works](docs/how-it-works.md).

- **Intake** reads the issue against the codebase, decides whether it is worth building, rates the risk and picks the job's plan; a request that is too big is split into tickets. [More](docs/how-it-works.md#what-it-does)
- **Design, spec and spec check** work out how the change fits, write testable acceptance criteria, and grill the spec for gaps before any code is written. [More](docs/how-it-works.md#what-it-does)
- **Build and gate**: an agent builds test-first in its own worktree, then a script with no agent runs your checks, scans the diff for lowered bars and credentials, and checks function contracts and strict compiler settings. Optional: spec-first acceptance tests, mutation checks. [More](docs/how-it-works.md#what-makes-this-more-than-a-prompt)
- **Reviews and approve**: reviewers matched to the job's risk read the diff in parallel, and an approver recommends merge or a person, unless a rule already needs a person. [More](docs/how-it-works.md#what-it-does)
- **Base check and merge**: before any merge, the job's branch is checked again against the latest base branch. [More](docs/how-it-works.md#what-it-does)
- **The human stops and learn**: a person answers open questions, approves plans that are hard to reverse or hit a design trigger and approves merges; whatever went wrong becomes a lesson in the briefs of later jobs. [More](docs/how-it-works.md#what-it-does)

## Quick start

In Claude Code, add the plugin:

```text
/plugin marketplace add cbeeswax/karkhana
/plugin install karkhana@karkhana
```

Then start a new Claude Code session (or run `/reload-plugins`), open your project and type `/factory`. Newer Claude Code versions also take both in one step, `/plugin install karkhana --marketplace cbeeswax/karkhana` (checked on Claude Code 2.1.337).

Or clone it and run the installer, `install.mjs`, which is the route for GitHub Copilot. The plugin runs the same installer on your first `/factory`, after asking you.

```bash
git clone https://github.com/cbeeswax/karkhana.git
node karkhana/install.mjs /path/to/your/project
```

You need [Claude Code](https://claude.com/claude-code) or GitHub Copilot (the CLI, or agent mode in VS Code); Node.js 22.18 or newer (22.20 or newer for automatic skill installation); git 2.38 or newer; and, for ticket and pull request features, the GitHub CLI `gh` logged in (or `glab` for GitLab; Jira and Azure DevOps need only a token, see [Configuration](docs/configuration.md)). There are no npm dependencies.

The installer copies the skill, the agents for both harnesses and the `factory/` folder, adds a section to `CLAUDE.md` and `AGENTS.md`, adds ignore rules, downloads missing agent skills over the network, adds a Claude Code hook on Write and Edit that blocks credentials, and creates the GitHub labels `factory`, `factory:triage`, `factory:running` and `factory:needs-human` ([details](docs/copilot.md#installing-and-upgrading)).

When the project has no config yet, the installer also recognises a Ruby on Rails, Django, .NET, Java or Go project and fills its config from a stack preset: for Rails, migrations and the schema go to a human, and rubocop, packwerk and the test suite become checks when the project uses them.

For Django, ruff and the test suite become checks, and a migration that runs raw SQL, runs outside a transaction or changes the database and model state apart is flagged; for .NET, EF Core migrations go to a human, and the restore becomes setup and the test suite, or else the build, a check.

For Java, Flyway and Liquibase migrations go to a human and the Maven or Gradle test task becomes a check; for Go, go vet and go test (and golangci-lint when configured) become checks, and the migration files its tools write outside a migrations folder go to a human ([details](docs/configuration.md#stack-presets)).

Then:

1. Set `checks` in `factory/factory.config.json` to the commands that prove a build is good ([Checks](docs/configuration.md#checks)). A project a [stack preset](docs/configuration.md#stack-presets) recognises starts with them filled: review them instead.
2. Commit the new files.
3. Add the `factory` label to an issue. Only labelled issues are picked up, unless you turn on the backlog planner (`planner.enabled`), which labels one eligible issue at a time.
4. Start Claude Code or GitHub Copilot in the project and type `/factory run`.

## Safe by default

- **A human reads every pull request.** `approval.autoMerge` is `false` until you turn it on.
- **Sources do not start work.** Tickets filed by the collector wait under `factory:triage` until a person adds the `factory` label.
- **Spending is capped.** A new install limits each job, each day and each month in weighted tokens and agent runs; a job at its cap waits for a person.
- **Every loop is capped.** Review rounds, rounds reopened by a base conflict at merge, gate failures and spec revisions each stop at a limit and hand the job to a person.

The main points where the factory stops for a human are in [docs/production.md](docs/production.md#where-the-factory-stops-for-a-human).

## Commands

| Command | What happens |
|---|---|
| `/factory run` | Processes every open issue labelled `factory`, three at a time by default. |
| `/factory add a copy button to code blocks` | Builds one feature from your description, with no GitHub issue. Merges locally. |
| `/factory status` | Shows every job and its stage. |
| `/factory approve 12` | You approve a plan, the recommended answers, a merge, or a planner pick that was waiting on you. |
| `/factory retro` | Reviews the factory as a whole and proposes changes to it. |
| `/factory lessons` | Shows what the factory has learned. |
| `/factory dashboard` | Opens the live dashboard at http://127.0.0.1:4317: an overview for the last 30 days, pages for the pipeline, jobs, costs and quality, and a settings page that edits the config. Click a job, or open `http://127.0.0.1:4317/#job=<job id>`, for its timeline: each stage visit in order with its agent, models, duration, tokens, cost, job files and the reason recorded for it. |
| `/factory upgrade` | Re-runs the installer to upgrade the project; in a project installed through the plugin, type `/karkhana:factory upgrade`. |

The full table of commands, how to keep the factory running unattended, and how to run it with no chat window (`node factory/bin/run.mjs`) are in [docs/how-it-works.md](docs/how-it-works.md#commands).

## Documentation

- [How it works](docs/how-it-works.md): the stages, the kinds of job, the reviewers, splitting big work, talking to the factory on the ticket, every command, running it as a service or a team, and releases and deploys.
- [How it learns](docs/learning.md): how mistakes become lessons in later briefs, how to teach it one yourself, and research notes kept with their source and date, and module prose kept with its file's hash.
- [Claude Code, GitHub Copilot and agent skills](docs/copilot.md): installing and upgrading, what each harness reads, and which skills each stage uses.
- [Configuration](docs/configuration.md): every setting with its default, checks, project slop rules, the product charter and sources of work.
- [Before you trust it with production](docs/production.md): what to leave off at first, costs, known gaps, where it stops for a human, and the benchmark.
- [Where the design comes from](docs/design-sources.md): the talks and skills behind each idea, and where each lives here.
- [Automatic deployment: research](docs/deployment-research.md): how the main platforms deploy from a merge, what the factory should own and what it should leave to them, with sources. The basis for the deployment epic.
- [v0.1.0 against v0.5.0 on one spec](docs/studies/v0.1.0-vs-v0.5.0/README.md): the same app built by both versions, with tokens, time, stops for a person and a hidden judge's scores.
- [factory/DESIGN.md](factory/DESIGN.md): the design in the vocabulary of the `software-factory` skill; read it before changing how the factory works.

## Benchmark

Planted problems detected: 356 of 358; false positives: 0 of 288; replay findings: 1

It scores how well the gate, the approval rules and the base check catch planted problems and leave clean work alone, not the quality of the software the factory builds. The full results are in [bench/SCORECARD.md](bench/SCORECARD.md), and what it measures in [docs/production.md](docs/production.md#the-benchmark).

The agents are measured apart from the code: [evals/RESULTS.md](evals/RESULTS.md) holds the agent eval runs, which score the spec check and the reviewers on cases cut from past jobs, and [docs/production.md](docs/production.md#the-agent-eval-set) says how to run one.

## Contributing and development

Run `npm test` before you finish, and `npm run bench` when you change the gate, routing, approval rules or briefs. How the repository is laid out and the rules for working in it are in [CLAUDE.md](CLAUDE.md), and the same for Copilot and other agents in [AGENTS.md](AGENTS.md).

## License

Public domain. No copyright is claimed: anyone may use, copy, change and distribute this for any purpose, with no conditions. See [LICENSE](LICENSE) (the Unlicense).
