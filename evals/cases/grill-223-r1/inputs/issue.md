# [E9.13] Agents must not leave background shells running when they hand back

https://github.com/cbeeswax/software-factory/issues/223

From the orchestrator's report on the 2026-12-07 run.

## Problem

Four agents finished their stage but left a background shell running: the builders of #93 (round 2) and #189, and the spec writers of #199 and #191. The harness kept showing them as "waiting on 1 shell" for hours, so finished work looked stuck to the human, and the orchestrator had to stop each one by hand.

## What to build

- Add one rule to every agent file, through the shared section if there is one: before the final `RESULT:` line, stop or wait for every background command you started. Never hand back with one running.
- Keep the rule harness-neutral, as CLAUDE.md requires.
- Run `node factory/bin/sync-agents.mjs`.

## Acceptance

- A test checks that every `factory-*.md` agent file carries the rule.


Part of #210.
