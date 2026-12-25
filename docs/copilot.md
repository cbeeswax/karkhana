# Claude Code, GitHub Copilot and agent skills

## Claude Code and GitHub Copilot

The factory is written once and runs in both.

| Piece | Claude Code | GitHub Copilot |
|---|---|---|
| The `/factory` skill | `.claude/skills/factory` | reads the same folder |
| The function-contracts skill | `.claude/skills/function-contracts` | reads the same folder |
| Stage agents | `.claude/agents/factory-*.md` | `.github/agents/factory-*.agent.md`, generated from the Claude files by `node factory/bin/sync-agents.mjs` |
| Project guidance | `CLAUDE.md` | `AGENTS.md` |
| Agent skills | the project's `.claude/skills`, `.github/skills` or `.agents/skills`, which each brief lists by path | the same folders |
| Job control, gate, dashboard | plain Node scripts | the same scripts |
| Secret guard hook | `.claude/settings.json` | not wired; the gate's scan of the final diff still applies |

The orchestrator instructions say "delegate to agent X" and let each harness do that its own way. Where a harness can run subagents in parallel, reviews run in parallel; where it cannot, they run one after another with the same result. The model names in the config (`fable`, `opus`, `sonnet`) are Claude's; in Copilot they are treated as hints, so set `models` to names your Copilot plan offers if you want per-stage models there.

## Installing and upgrading

Either route in the README's [Quick start](../README.md#quick-start) runs the factory's installer, `install.mjs`. It copies the factory's two skills (factory and function-contracts), the agents (for both Claude Code and Copilot) and the `factory/` folder into your project, adds a section to your `CLAUDE.md` and `AGENTS.md`, adds the ignore rules, installs any agent skills that are missing, registers a Claude Code hook that blocks credentials from being written, and creates the `factory`, `factory:triage`, `factory:running` and `factory:needs-human` labels on GitHub. When it creates `factory/factory.config.json`, it fills it from a [stack preset](configuration.md#stack-presets) if it recognises the project's stack. Run it again to upgrade; it never overwrites your config or lessons.

The Claude Code plugin copies nothing by itself. It adds only the `/factory` skill, and the first `/factory` in a project without the factory asks you, then runs the same installer, so the project ends up identical to one installed from a clone. It then asks you to start a new session, because the agents it copied load only then. The plugin does nothing for GitHub Copilot; use the clone route there.

To upgrade a project installed through the plugin:

1. `/plugin marketplace update karkhana`
2. `/plugin update karkhana@karkhana`
3. Start a new session in the project.
4. Type `/karkhana:factory upgrade`. The plain `/factory` now runs the project's own copy, which cannot find the plugin's installer.

## Agent skills

The stage agents do not invent their own method for writing and judging code. They use two published sets of skills, and the factory installs both:

- [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills): the engineering lifecycle, from spec to ship.
- [mattpocock/skills](https://github.com/mattpocock/skills): test-driven development, deep-module design, domain language, bug diagnosis and review.

| Stage | From addyosmani/agent-skills | From mattpocock/skills |
|---|---|---|
| Design | `api-and-interface-design` | `codebase-design`, `domain-modeling`, `prototype`, `research` |
| Spec | `spec-driven-development`, `planning-and-task-breakdown`, `constraint-driven-development` | `domain-modeling`, `diagnosing-bugs` |
| Spec check | `interview-me`, `doubt-driven-development` | `grilling` |
| Build | `test-driven-development`, `incremental-implementation`, `source-driven-development`, `debugging-and-error-recovery`, `frontend-ui-engineering`, `observability-and-instrumentation`, `ci-cd-and-automation`, `git-workflow-and-versioning` | `tdd`, `codebase-design`, `domain-modeling`, `diagnosing-bugs` |
| Builder's own review, before hand-back | `code-simplification`, `code-review-and-quality`, `constraint-driven-development` | |
| Code and simplification review | `code-review-and-quality`, `code-simplification`, `constraint-driven-development` | `code-review`, `codebase-design` |
| QA review | `test-driven-development`, `browser-testing-with-devtools` | `tdd`, `diagnosing-bugs` |
| Security, privacy, performance, UI, UX and architecture reviews | `security-and-hardening`, `performance-optimization`, `observability-and-instrumentation`, `accessibility-engineering`, `frontend-ui-engineering`, `api-and-interface-design` | `codebase-design`, `domain-modeling` |
| Doubt review and approval | `doubt-driven-development`, `shipping-and-launch` | |
| Retro | `context-engineering` | `writing-for-agents` |
| Redesigning the factory | | `software-factory`, `grilling` |

Three things keep the quality of a change up, beyond the reviewers:

- **The builder reviews its own work first.** Before handing back, it simplifies its diff, reviews it on five axes (correctness, readability, architecture, security, performance), and writes what that pass changed under "Self-review" in its build notes.
- **The quality bar is a contract.** If the project has a `CONSTRAINTS.md` (the `constraint-driven-development` skill writes one), the spec carries it into the acceptance criteria, the builder meets it, and the code reviewer treats any lowered bar as at least a major finding. The gate's scan for suppressions and skipped tests still applies either way.
- **The kind of job picks the skills.** The playbook for a feature, bug, refactor, docs change, chore or spike lists the skills that fit, and the job's brief marks the ones the project has for the stage that should read them.

Each agent also carries its own fallback instructions, so the factory works without the skills.

### The project's own skills and agents

The stage agents use the project's skills and agents, and nothing from the machine's installed skills or plugins: no factory agent has the `Skill` tool. Every brief has a `## Project skills and agents` section that lists each skill under `.claude/skills`, `.github/skills` or `.agents/skills` (a `<name>/SKILL.md`) and each agent file under `.claude/agents`, `.github/agents` or `.agents` whose name does not start with `factory-`, with its description and its absolute path in the main checkout. The ones the job's playbook or the stage agent's own instructions name are marked to read; an agent reads the others when the description covers its work. A name in two folders is listed once, from the first in that order. The factory's own `factory` skill and agents are never listed, a description the secrets scan matches is withheld, and the section lists at most 25 entries.

Where a project skill or agent disagrees with a factory agent's instructions, the project's wins, except where it would lower security, privacy or the quality of the factory's output (the gate and its checks, the review contract, the acceptance criteria, tests written first, function contracts, the slop rules, human approval). An agent that sets a project instruction aside says which and why in its note. The gate, the review verdicts and the approval rules are code and read no skill, so no skill can turn them off. A stage agent cannot hand work to another agent, so it reads a project agent's file as guidance and does not run it.

`node factory/bin/skills.mjs ensure` checks for every skill listed under `skills.sources` in the config and installs the missing ones into `.claude/skills` with the open [`skills`](https://github.com/vercel-labs/skills) installer. The project installer runs it, and so does the orchestrator at the start of each run. Commit the installed skills and everyone on the project has them, in either harness. Set `skills.autoInstall` to `false` to only report what is missing. A skill in your home folder or from the agent-skills plugin still counts as installed here, but no brief lists it: install it into the project to have the stage agents read it.

A few agents also name skills that are neither set's (`review-security`, `humanize-writing` and the like, listed under `skills.optional`). They are used when the project has them and never installed. A test fails if an agent or a playbook names a skill that is in neither list nor a folder of the factory's own .claude/skills, so the agents cannot drift from what the factory installs.
