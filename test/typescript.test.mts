// The TypeScript migration (#515): typed modules are `.mts` files that Node runs directly by stripping the types, so
// the factory still needs no build step and no install. These tests hold the rules of that migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dig, isPlain } from '../factory/lib/core/values.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const SOURCE_DIRS = ['factory/bin', 'factory/cli', 'factory/lib', 'factory/dashboard', 'bench', 'scripts', 'evals', 'test'];
const SKIP_DIRS = new Set(['node_modules', 'fixtures', 'jobs']);

/** Every `.mjs` and `.mts` file under `dir`, as paths relative to the repository root with forward slashes. */
function sources(dir: string): string[] {
  const out: string[] = [];
  const walk = (abs: string): void => {
    for (const name of readdirSync(abs).sort()) {
      const path = join(abs, name);
      if (statSync(path).isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(path);
      } else if (/\.m[jt]s$/.test(name)) out.push(relative(root, path).replace(/\\/g, '/'));
    }
  };
  if (existsSync(join(root, dir))) walk(join(root, dir));
  return out;
}

const ALL = [...SOURCE_DIRS.flatMap(sources), 'install.mjs'];
const TYPED = ALL.filter((p) => p.endsWith('.mts'));

// The modules converted so far, in the order they were converted. A module leaves this list only by being deleted
// or moved: going back to `.mjs` fails the test.
const CONVERTED = [
  'factory/lib/core/base.mts',
  'factory/lib/core/paths.mts',
  // #521: the modules with no untyped dependency, and the two small files they share.
  'factory/lib/core/types.mts',
  'factory/lib/core/values.mts',
  'factory/lib/core/serve.mts',
  'factory/lib/core/languages.mts',
  'factory/lib/core/team.mts',
  'factory/lib/core/gitlab.mts',
  'factory/lib/core/records.mts',
  'factory/lib/core/azure.mts',
  'factory/lib/core/jira.mts',
  'factory/lib/core/github.mts',
  'factory/lib/core/host-threads.mts',
  // #523: the config, out of the import cycle, and its type.
  'factory/lib/core/config-types.mts',
  'factory/lib/core/config/contracts-mode.mts',
  'factory/lib/core/config/defaults.mts',
  'factory/lib/core/config/hosts.mts',
  'factory/lib/core/config/index.mts',
  'factory/lib/core/config/merge.mts',
  'factory/lib/core/config/runner-settings.mts',
  'factory/lib/core/config/stage-moves.mts',
  'factory/lib/core/config/vocabulary.mts',
  // #525: the markdown-reading helpers every area shares.
  'factory/lib/core/markdown.mts',
  // #527
  'factory/lib/core/profile.mts',
  'factory/lib/core/release.mts',
  'factory/lib/core/tickets.mts',
  // #532
  'factory/lib/core/coordinator.mts',
  'factory/lib/core/results.mts',
  // #537
  'factory/lib/core/contracts/check.mts',
  'factory/lib/core/contracts/csharp-java.mts',
  'factory/lib/core/contracts/declarations.mts',
  'factory/lib/core/contracts/findings.mts',
  'factory/lib/core/contracts/go.mts',
  'factory/lib/core/contracts/index.mts',
  'factory/lib/core/contracts/javascript.mts',
  'factory/lib/core/contracts/keyword-languages.mts',
  'factory/lib/core/contracts/labels.mts',
  'factory/lib/core/contracts/presence.mts',
  'factory/lib/core/contracts/python.mts',
  'factory/lib/core/contracts/render.mts',
  'factory/lib/core/contracts/ruby.mts',
  'factory/lib/core/contracts/scan.mts',
  'factory/lib/core/contracts/scope.mts',
  'factory/lib/core/corrections.mts',
  'factory/lib/core/diff.mts',
  'factory/lib/core/duplication.mts',
  'factory/lib/core/strictness.mts',
  // #540
  'factory/lib/core/acceptance.mts',
  'factory/lib/core/mutation.mts',
  'factory/lib/core/new-tests.mts',
  'factory/lib/core/planner.mts',
  'factory/lib/core/regression.mts',
  'factory/lib/core/secrets.mts',
  // #545: the small shared helpers that held the import cycle.
  'factory/lib/core/budget.mts',
  'factory/lib/core/dashboard.mts',
  'factory/lib/core/history.mts',
  'factory/lib/core/pricing.mts',
  'factory/lib/core/recurrence.mts',
  'factory/lib/core/spend/context-fill.mts',
  'factory/lib/core/spend/growth-stats.mts',
  'factory/lib/core/spend/growth.mts',
  'factory/lib/core/spend/index.mts',
  'factory/lib/core/spend/input-tokens.mts',
  'factory/lib/core/spend/overspend.mts',
  'factory/lib/core/spend/resume.mts',
  'factory/lib/core/spend/shared.mts',
  'factory/lib/core/spend/size-budget.mts',
  'factory/lib/core/spend/sloppy-work.mts',
  'factory/lib/core/spend/spec-rounds.mts',
  'factory/lib/core/spend/stalls.mts',
  'factory/lib/core/spend/stats.mts',
  'factory/lib/core/spend/timeline.mts',
  'factory/lib/core/spend/usage.mts',
  'factory/lib/core/spend/unrecorded.mts',
  // #551: the helper groups that held the last import cycle in the core.
  'factory/lib/core/citations.mts',
  'factory/lib/core/claims.mts',
  'factory/lib/core/grill-file.mts',
  'factory/lib/core/manifests.mts',
  'factory/lib/core/plan-review.mts',
  'factory/lib/core/review-loop.mts',
  'factory/lib/core/spec-scope.mts',
  'factory/lib/core/tables.mts',
  'factory/lib/core/test-output.mts',
  // #553: the modules the cycle had held back, and the regex matcher gate uses.
  'factory/lib/core/evidence.mts',
  'factory/lib/core/gate/attribution.mts',
  'factory/lib/core/gate/base-conflict.mts',
  'factory/lib/core/gate/bench-headline.mts',
  'factory/lib/core/gate/checks.mts',
  'factory/lib/core/gate/flaky.mts',
  'factory/lib/core/gate/flaky-ticket.mts',
  'factory/lib/core/gate/rating.mts',
  'factory/lib/core/gate/fast-checks.mts',
  'factory/lib/core/gate/journey-trust.mts',
  'factory/lib/core/gate/conflict-blocks.mts',
  'factory/lib/core/gate/failure.mts',
  'factory/lib/core/gate/findings.mts',
  'factory/lib/core/gate/import-union.mts',
  'factory/lib/core/gate/index.mts',
  'factory/lib/core/gate/panel.mts',
  'factory/lib/core/gate/regeneration.mts',
  'factory/lib/core/gate/regression-verdict.mts',
  'factory/lib/core/gate/review-ranges.mts',
  'factory/lib/core/gate/scan.mts',
  'factory/lib/core/gate/slop-rules.mts',
  'factory/lib/core/gate/test-strength.mts',
  'factory/lib/core/memory/archive.mts',
  'factory/lib/core/memory/brief-sections.mts',
  'factory/lib/core/memory/carry.mts',
  'factory/lib/core/memory/earlier-items.mts',
  'factory/lib/core/memory/index.mts',
  'factory/lib/core/memory/lesson-match.mts',
  'factory/lib/core/memory/lesson-set.mts',
  'factory/lib/core/memory/lessons.mts',
  'factory/lib/core/memory/promotion-ticket.mts',
  'factory/lib/core/memory/promotion.mts',
  'factory/lib/core/memory/retro.mts',
  'factory/lib/core/memory/scope-lines.mts',
  'factory/lib/core/presets/apply.mts',
  'factory/lib/core/presets/describe.mts',
  'factory/lib/core/presets/detect.mts',
  'factory/lib/core/presets/django.mts',
  'factory/lib/core/presets/dotnet.mts',
  'factory/lib/core/presets/go.mts',
  'factory/lib/core/presets/index.mts',
  'factory/lib/core/presets/java.mts',
  'factory/lib/core/presets/rails.mts',
  'factory/lib/core/presets/stacks.mts',
  'factory/lib/core/presets/types.mts',
  'factory/lib/core/review.mts',
  'factory/lib/core/spec/anchors.mts',
  'factory/lib/core/spec/boundary-probes.mts',
  'factory/lib/core/spec/budget-and-spans.mts',
  'factory/lib/core/spec/change-tables.mts',
  'factory/lib/core/spec/cited-layers.mts',
  'factory/lib/core/spec/code-spans.mts',
  'factory/lib/core/spec/decision-tables.mts',
  'factory/lib/core/spec/fixtures-and-test-names.mts',
  'factory/lib/core/spec/hostile-values.mts',
  'factory/lib/core/spec/index.mts',
  'factory/lib/core/spec/io-trace.mts',
  'factory/lib/core/spec/known-gaps.mts',
  'factory/lib/core/spec/layer-summary.mts',
  'factory/lib/core/spec/lens-questions.mts',
  'factory/lib/core/spec/null-safety.mts',
  'factory/lib/core/spec/plan-callers.mts',
  'factory/lib/core/spec/probe.mts',
  'factory/lib/core/spec/probes-beyond.mts',
  'factory/lib/core/spec/property-libs.mts',
  'factory/lib/core/spec/real-services.mts',
  'factory/lib/core/spec/service-run.mts',
  'factory/lib/core/spec/services-proof.mts',
  'factory/lib/core/spec/review-citations.mts',
  'factory/lib/core/spec/risks.mts',
  'factory/lib/core/spec/root-cause.mts',
  'factory/lib/core/spec/run-claims.mts',
  'factory/lib/core/spec/section-diff.mts',
  'factory/lib/core/spec/self-check.mts',
  'factory/lib/core/spec/spec-pins.mts',
  'factory/lib/core/spec/spec-size.mts',
  'factory/lib/core/spec/table-rows.mts',
  'factory/lib/core/spec/test-layers.mts',
  'factory/lib/core/spec/test-plan.mts',
  'factory/lib/core/spec/tool-probes.mts',
  'factory/lib/core/spec/unnamed-sources.mts',
  'factory/lib/core/spec/state-model.mts',
  'factory/lib/linear-match.mts',
  // #556: the last modules of the core.
  'factory/lib/core/context/atlas-render.mts',
  'factory/lib/core/context/atlas.mts',
  'factory/lib/core/context/byte-cap.mts',
  'factory/lib/core/context/gardener.mts',
  'factory/lib/core/context/index.mts',
  'factory/lib/core/context/job-notes.mts',
  'factory/lib/core/context/lesson-results.mts',
  'factory/lib/core/context/notes.mts',
  'factory/lib/core/context/pack.mts',
  'factory/lib/core/context/prose.mts',
  'factory/lib/core/context/source-heads.mts',
  // #722: the journey list.
  'factory/lib/core/journeys/breaks.mts',
  'factory/lib/core/journeys/command.mts',
  'factory/lib/core/journeys/config.mts',
  'factory/lib/core/journeys/index.mts',
  'factory/lib/core/journeys/list.mts',
  'factory/lib/core/journeys/run.mts',
  'factory/lib/core/journeys/steps.mts',
  'factory/lib/core/journeys/ticket.mts',
  'factory/lib/core/evals/case-check.mts',
  'factory/lib/core/evals/case-format.mts',
  'factory/lib/core/evals/index.mts',
  'factory/lib/core/evals/model-evidence.mts',
  'factory/lib/core/evals/results.mts',
  'factory/lib/core/evals/runs.mts',
  'factory/lib/core/evals/scoring.mts',
  'factory/lib/core/evals/shared.mts',
  'factory/lib/core/evals/trials.mts',
  'factory/lib/core/grill/auto-answer.mts',
  'factory/lib/core/grill/build-note.mts',
  'factory/lib/core/grill/builder-gaps.mts',
  'factory/lib/core/grill/earlier-items.mts',
  'factory/lib/core/grill/index.mts',
  'factory/lib/core/grill/restated.mts',
  'factory/lib/core/grill/review.mts',
  'factory/lib/core/grill/scope.mts',
  'factory/lib/core/grill/spec-check-file.mts',
  'factory/lib/core/host.mts',
  'factory/lib/core/commands/feedback.mts',
  'factory/lib/core/commands/index.mts',
  'factory/lib/core/commands/team.mts',
  'factory/lib/core/commands/review.mts',
  'factory/lib/core/commands/usage.mts',
  'factory/lib/core/commands/grill.mts',
  'factory/lib/core/commands/status.mts',
  'factory/lib/core/commands/approve.mts',
  'factory/lib/core/commands/merge.mts',
  'factory/lib/core/commands/spec.mts',
  'factory/lib/core/commands/queue.mts',
  'factory/lib/core/commands/planner.mts',
  'factory/lib/core/commands/create.mts',
  'factory/lib/core/commands/intake.mts',
  'factory/lib/core/commands/context.mts',
  'factory/lib/core/commands/learn.mts',
  'factory/lib/core/commands/lesson.mts',
  'factory/lib/core/commands/gate.mts',
  'factory/lib/core/commands/gate-base.mts',
  'factory/lib/core/commands/gate-checks.mts',
  'factory/lib/core/commands/gate-file.mts',
  'factory/lib/core/commands/gate-route.mts',
  'factory/lib/core/commands/gate-run.mts',
  'factory/lib/core/next/cli.mts',
  'factory/lib/core/next/commands.mts',
  'factory/lib/core/next/index.mts',
  'factory/lib/core/next/lock.mts',
  'factory/lib/core/next/outside-text.mts',
  'factory/lib/core/next/prose.mts',
  'factory/lib/core/next/result.mts',
  'factory/lib/core/next/retries.mts',
  'factory/lib/core/next/step.mts',
  'factory/lib/core/next/stops.mts',
  'factory/lib/core/next/watchdog.mts',
  'factory/lib/core/plan.mts',
  'factory/lib/core/routing/custom-reviewers.mts',
  'factory/lib/core/routing/fast-lane.mts',
  'factory/lib/core/routing/index.mts',
  'factory/lib/core/routing/job-rules.mts',
  'factory/lib/core/routing/reroute.mts',
  'factory/lib/core/routing/reviewer-yield.mts',
  'factory/lib/core/routing/risk.mts',
  'factory/lib/core/routing/route.mts',
  'factory/lib/core/routing/skills.mts',
  'factory/lib/core/routing/spec-check.mts',
  'factory/lib/core/routing/spec-substance.mts',
  'factory/lib/core/text/brief.mts',
  'factory/lib/core/text/build-round.mts',
  'factory/lib/core/text/diagram-lines.mts',
  'factory/lib/core/text/index.mts',
  'factory/lib/core/text/lessons.mts',
  'factory/lib/core/text/links.mts',
  'factory/lib/core/text/mermaid.mts',
  'factory/lib/core/text/pr-description.mts',
  'factory/lib/core/text/project-guides.mts',
  'factory/lib/core/text/recurrence.mts',
  'factory/lib/core/text/test-strength.mts',
  'factory/lib/core/text/trace.mts',
  // #559: the file that re-exports the core, then the adapters in factory/lib.
  'factory/lib/core.mts',
  'factory/lib/env.mts',
  'factory/lib/job-files.mts',
  'factory/lib/rest-request.mts',
  'factory/lib/checks.mts',
  'factory/lib/services.mts',
  'factory/lib/adapters.mts',
  'factory/lib/runner/index.mts',
  'factory/lib/runner/process.mts',
  'factory/lib/runner/run.mts',
  'factory/lib/runner/tasks.mts',
  'factory/lib/runner/types.mts',
  'factory/lib/azure.mts',
  'factory/lib/fake-tracker.mts',
  'factory/lib/github.mts',
  'factory/lib/gitlab.mts',
  'factory/lib/hosts.mts',
  'factory/lib/jira.mts',
  'factory/lib/rest.mts',
  // #562: the bench, its seam over the factory and its cases.
  'bench/fixture.mts',
  'bench/adapter/brief.mts',
  'bench/adapter/check-pace.mts',
  'bench/adapter/cited-layers.mts',
  'bench/adapter/config.mts',
  'bench/adapter/evaluate.mts',
  'bench/adapter/fast-checks.mts',
  'bench/adapter/journey-list.mts',
  'bench/adapter/journey-trust.mts',
  'bench/adapter/mock-only-data.mts',
  'bench/adapter/index.mts',
  'bench/adapter/lessons.mts',
  'bench/adapter/real-services.mts',
  'bench/adapter/scan.mts',
  'bench/adapter/trace-entry.mts',
  'bench/adapter/unnamed-source.mts',
  'bench/adapter/state-model.mts',
  'bench/adapter/test-runs.mts',
  'bench/costs.mts',
  'bench/kernel.mts',
  'bench/adapter/claims.mts',
  'bench/bench.mts',
  'bench/run.mts',
  'bench/cases/approver-skip.mts',
  'bench/cases/builder-gaps.mts',
  'bench/cases/charter-edit.mts',
  'bench/cases/check-reuse.mts',
  'bench/cases/check-swap.mts',
  'bench/cases/citation.mts',
  'bench/cases/cited-layer.mts',
  'bench/cases/copied-code.mts',
  'bench/cases/correction-test.mts',
  'bench/cases/credential.mts',
  'bench/cases/criterion-tests.mts',
  'bench/cases/custom-reviewer.mts',
  'bench/cases/debris.mts',
  'bench/cases/design-trigger.mts',
  'bench/cases/edited-expectation.mts',
  'bench/cases/failing-acceptance-test.mts',
  'bench/cases/fast-lane.mts',
  'bench/cases/fix-round.mts',
  'bench/cases/front-page.mts',
  'bench/cases/frozen-lessons.mts',
  'bench/cases/gate-base-resolve.mts',
  'bench/cases/gate-off.mts',
  'bench/cases/host-pending.mts',
  'bench/cases/host-threads.mts',
  'bench/cases/human-correction.mts',
  'bench/cases/journey-list.mts',
  'bench/cases/journey-test.mts',
  'bench/cases/flaky-check.mts',
  'bench/cases/large-change.mts',
  'bench/cases/lax-compiler.mts',
  'bench/cases/low-yield-reviewer.mts',
  'bench/cases/lowered-bar.mts',
  'bench/cases/mocked-service.mts',
  'bench/cases/new-test-on-base.mts',
  'bench/cases/null-unsafe-claim.mts',
  'bench/cases/oversized-diff.mts',
  'bench/cases/overspend.mts',
  'bench/cases/pr-diagram.mts',
  'bench/cases/pr-evidence.mts',
  'bench/cases/prescoped-ticket.mts',
  'bench/cases/prescoped-tracker-child.mts',
  'bench/cases/project-skills.mts',
  'bench/cases/property-import.mts',
  'bench/cases/journey-trust.mts',
  'bench/cases/mock-only-data.mts',
  'bench/cases/reasked-item.mts',
  'bench/cases/recurring-bug.mts',
  'bench/cases/recurring-lesson.mts',
  'bench/cases/regression-test.mts',
  'bench/cases/rework-scope.mts',
  'bench/cases/rootless-bug.mts',
  'bench/cases/run-claim.mts',
  'bench/cases/size-budget.mts',
  'bench/cases/slow-check.mts',
  'bench/cases/slow-fast-check.mts',
  'bench/cases/spec-wording.mts',
  'bench/cases/stack-preset-django.mts',
  'bench/cases/stack-preset-dotnet.mts',
  'bench/cases/stack-preset-go.mts',
  'bench/cases/stack-preset-java.mts',
  'bench/cases/stack-preset-rails.mts',
  'bench/cases/stale-base.mts',
  'bench/cases/stall.mts',
  'bench/cases/state-model.mts',
  'bench/cases/stub.mts',
  'bench/cases/surviving-mutant.mts',
  'bench/cases/test-plan-layer.mts',
  'bench/cases/test-results.mts',
  'bench/cases/test-strength.mts',
  'bench/cases/trace-entry.mts',
  'bench/cases/unanswered-lens.mts',
  'bench/cases/unanswered-tool-probe.mts',
  'bench/cases/unasked-question.mts',
  'bench/cases/unattributed-commit.mts',
  'bench/cases/unchecked-sections.mts',
  'bench/cases/uncontracted-function.mts',
  'bench/cases/unnamed-source.mts',
  'bench/cases/uncontracted-polyglot.mts',
  'bench/cases/undecided-table.mts',
  'bench/cases/undocumented-change.mts',
  'bench/cases/unforeseen-surface.mts',
  'bench/cases/unlocked-dependency.mts',
  'bench/cases/unprobed-rule.mts',
  'bench/cases/unproven-claim.mts',
  'bench/cases/unrecorded-gap.mts',
  'bench/cases/unrun-tool-claim.mts',
  'bench/cases/untested-change.mts',
  'bench/cases/untested-criterion.mts',
  'bench/cases/untraced-criterion.mts',
  // #562: the programs in factory/cli but job.mjs; their launchers in factory/bin stay JavaScript.
  'factory/cli/checks.mts',
  'factory/cli/collect.mts',
  'factory/cli/coordinator.mts',
  'factory/cli/guard.mts',
  'factory/cli/install.mts',
  'factory/cli/release.mts',
  'factory/cli/run.mts',
  'factory/cli/serve.mts',
  'factory/cli/skills.mts',
  'factory/cli/sync-agents.mts',
  'factory/cli/worker.mts',
  // #562: the dashboard server (its launcher, server.mjs, stays JavaScript), the eval runner and the test runners.
  'factory/dashboard/app.mts',
  'evals/eval.mts',
  'scripts/regression-test.mts',
  'scripts/test.mts',
  // #562: the job script, the only writer of job state.
  'factory/cli/job.mts',
  // #582: the job script's files, one per command family.
  'factory/cli/job/approve.mts',
  'factory/cli/job/args.mts',
  'factory/cli/job/atlas.mts',
  'factory/cli/job/briefs.mts',
  'factory/cli/job/claims.mts',
  'factory/cli/job/context-files.mts',
  'factory/cli/job/create.mts',
  'factory/cli/job/feedback.mts',
  'factory/cli/job/flaky-tickets.mts',
  'factory/cli/job/gate-base.mts',
  'factory/cli/job/gate-panel.mts',
  'factory/cli/job/gate-reroute.mts',
  'factory/cli/job/gate-run.mts',
  'factory/cli/job/gate.mts',
  'factory/cli/job/git.mts',
  'factory/cli/job/grill.mts',
  'factory/cli/job/help.mts',
  'factory/cli/job/host-merge.mts',
  'factory/cli/job/host-text.mts',
  'factory/cli/job/jobs.mts',
  'factory/cli/job/learn.mts',
  'factory/cli/job/lesson-sets.mts',
  'factory/cli/job/lesson-tickets.mts',
  'factory/cli/job/lesson.mts',
  'factory/cli/job/next.mts',
  'factory/cli/job/note.mts',
  'factory/cli/job/planner.mts',
  'factory/cli/job/prose.mts',
  'factory/cli/job/journeys.mts',
  'factory/cli/job/queue.mts',
  'factory/cli/job/records.mts',
  'factory/cli/job/review.mts',
  'factory/cli/job/session.mts',
  'factory/cli/job/shared-jobs.mts',
  'factory/cli/job/spec-rounds.mts',
  'factory/cli/job/spec.mts',
  'factory/cli/job/status.mts',
  'factory/cli/job/team.mts',
  'factory/cli/job/test-checks.mts',
  'factory/cli/job/trace.mts',
  'factory/cli/job/worktree-heads.mts',
  'factory/cli/job/transition.mts',
  'factory/cli/job/usage.mts',
  // #566: the tests.
  'test/untyped.mts',
  'test/core-shared.mts',
  'test/core-shared/anchors.mts',
  'test/core-shared/base.mts',
  'test/core-shared/briefs.mts',
  'test/core-shared/context.mts',
  'test/core-shared/gate.mts',
  'test/core-shared/grill.mts',
  'test/core-shared/host-sinks.mts',
  'test/core-shared/jobs.mts',
  'test/core-shared/next.mts',
  'test/core-shared/routing.mts',
  'test/core-shared/sources.mts',
  'test/core-shared/specs.mts',
  'test/core-shared/test-output.mts',
  'test/core-acceptance.test.mts',
  'test/core-base.test.mts',
  'test/core-budget.test.mts',
  'test/core-citations.test.mts',
  'test/core-claims.test.mts',
  'test/core-config.test.mts',
  'test/core-config-stage-moves.test.mts',
  'test/core-context-atlas-render.test.mts',
  'test/core-context-atlas.test.mts',
  'test/core-context-fixtures.mts',
  'test/core-context-job-notes.test.mts',
  'test/core-context-notes.test.mts',
  'test/core-context-pack.test.mts',
  'test/core-context-prose.test.mts',
  'test/core-coordinator.test.mts',
  'test/core-corrections.test.mts',
  'test/core-dashboard.test.mts',
  'test/core-diff.test.mts',
  'test/core-evals.test.mts',
  'test/core-gate-attribution.test.mts',
  'test/core-gate-base-conflict.test.mts',
  'test/core-gate-checks.test.mts',
  'test/core-gate-flaky.test.mts',
  'test/core-gate-flaky-ticket.test.mts',
  'test/core-gate-rating.test.mts',
  'test/core-gate-fast-checks.test.mts',
  'test/core-gate-journey-trust.test.mts',
  'test/core-gate-failure.test.mts',
  'test/core-gate-findings.test.mts',
  'test/core-gate-fixtures.mts',
  'test/core-gate-panel.test.mts',
  'test/core-gate-regression-verdict.test.mts',
  'test/core-gate-review-ranges.test.mts',
  'test/core-gate-scan-dependencies.test.mts',
  'test/core-gate-scan-flags.test.mts',
  'test/core-gate-scan.test.mts',
  'test/core-gate-slop-rules.test.mts',
  'test/core-gate-test-strength.test.mts',
  'test/core-grill-builder-gaps.test.mts',
  'test/core-grill-clear-file.test.mts',
  'test/core-grill-file.test.mts',
  'test/core-grill.test.mts',
  'test/core-history.test.mts',
  'test/core-github.test.mts',
  'test/core-host-threads.test.mts',
  'test/core-host.test.mts',
  'test/core-manifests.test.mts',
  'test/core-memory.test.mts',
  'test/core-mutation.test.mts',
  'test/core-new-tests.test.mts',
  'test/core-next.test.mts',
  'test/core-paths.test.mts',
  'test/core-plan-review.test.mts',
  'test/core-plan.test.mts',
  'test/core-presets.test.mts',
  'test/core-pricing.test.mts',
  'test/core-records.test.mts',
  'test/core-recurrence.test.mts',
  'test/core-release.test.mts',
  'test/core-review-loop.test.mts',
  'test/core-review.test.mts',
  'test/core-routing-custom-reviewers.test.mts',
  'test/core-routing-fast-lane.test.mts',
  'test/core-routing-fixtures.mts',
  'test/core-routing-job-rules.test.mts',
  'test/core-routing-reroute.test.mts',
  'test/core-routing-reviewer-yield.test.mts',
  'test/core-routing-route.test.mts',
  'test/core-routing-skills.test.mts',
  'test/core-routing-spec-check.test.mts',
  'test/core-routing-spec-substance.test.mts',
  'test/core-secrets.test.mts',
  'test/core-serve.test.mts',
  'test/core-source-rules.test.mts',
  'test/core-spec-anchors.test.mts',
  'test/core-spec-boundary-probes.test.mts',
  'test/core-spec-change-tables.test.mts',
  'test/core-spec-cited-layers.test.mts',
  'test/core-spec-decision-tables.test.mts',
  'test/core-spec-fixtures.mts',
  'test/core-spec-io-trace.test.mts',
  'test/core-spec-known-gaps.test.mts',
  'test/core-spec-layer-summary.test.mts',
  'test/core-spec-null-safety.test.mts',
  'test/core-spec-plan-callers.test.mts',
  'test/core-spec-probes-beyond.test.mts',
  'test/core-spec-property-libs.test.mts',
  'test/core-spec-real-services.test.mts',
  'test/core-spec-service-run.test.mts',
  'test/core-spec-services-proof.test.mts',
  'test/core-spec-repo-scans.test.mts',
  'test/core-spec-review-citations.test.mts',
  'test/core-spec-root-cause.test.mts',
  'test/core-spec-run-claims.test.mts',
  'test/core-spec-section-diff.test.mts',
  'test/core-spec-self-check.test.mts',
  'test/core-spec-small-rules.test.mts',
  'test/core-spec-test-layers.test.mts',
  'test/core-spec-unnamed-sources.test.mts',
  'test/core-spec-state-model.test.mts',
  'test/env-rename.test.mts',
  'test/core-spend-fixtures.mts',
  'test/core-spend-growth.test.mts',
  'test/core-spend-input-tokens.test.mts',
  'test/core-spend-overspend.test.mts',
  'test/core-spend-resume.test.mts',
  'test/core-spend-sloppy-work.test.mts',
  'test/core-spend-spec-rounds.test.mts',
  'test/core-spend-stalls.test.mts',
  'test/core-spend-stats.test.mts',
  'test/core-spend-timeline.test.mts',
  'test/core-spend-usage.test.mts',
  'test/core-spend-unrecorded.test.mts',
  'test/core-team.test.mts',
  'test/core-test-output.test.mts',
  'test/core-text.test.mts',
  'test/core-text-build-round.test.mts',
  'test/core-text-project-guides.test.mts',
  'test/core-text-test-strength.test.mts',
  'test/core-text-trace.test.mts',
  'test/core-tickets.test.mts',
  'test/adapters.test.mts',
  'test/assumptions.test.mts',
  'test/bench.test.mts',
  'test/builder-gaps.test.mts',
  'test/check-reuse.test.mts',
  'test/checks.test.mts',
  'test/citations.test.mts',
  'test/collect.test.mts',
  'test/context-pack-fixtures.mts',
  'test/context.test.mts',
  'test/contracts.test.mts',
  'test/coordinator-model.test.mts',
  'test/coordinator-server.test.mts',
  'test/coordinator.test.mts',
  'test/corrections.test.mts',
  'test/dashboard.test.mts',
  'test/docs-check.mts',
  'test/docs.test.mts',
  'test/duplication.test.mts',
  'test/eval-fixtures.mts',
  'test/evals.test.mts',
  'test/evidence.test.mts',
  'test/gardener-fixtures.mts',
  'test/gardener.test.mts',
  'test/grill-file.test.mts',
  'test/growth.test.mts',
  'test/hostile-inputs.mts',
  'test/hosts.test.mts',
  'test/install.test.mts',
  'test/languages.test.mts',
  'test/launchers.test.mts',
  'test/lessons.test.mts',
  'test/linear-match-properties.test.mts',
  'test/linear-match.test.mts',
  'test/manifests.test.mts',
  'test/markdown.test.mts',
  'test/mermaid-oracle.test.mts',
  'test/modules.test.mts',
  'test/next.test.mts',
  'test/own-keys.test.mts',
  'test/planner.test.mts',
  'test/plugin.test.mts',
  'test/profile.test.mts',
  'test/results.test.mts',
  'test/run-in-process.mts',
  'test/seeded-random.mts',
  'test/seeded-random.test.mts',
  'test/services.test.mts',
  'test/spec-size.test.mts',
  'test/spec-test-plan.test.mts',
  'test/stack-fixtures.mts',
  'test/stages.test.mts',
  'test/strictness.test.mts',
  'test/tables.test.mts',
  'test/test-output.test.mts',
  'test/test-runner.test.mts',
  'test/ticket-id.test.mts',
  'test/timeline-fixtures.mts',
  'test/values.test.mts',
  'test/watchdog.test.mts',
  'test/tools/mermaid-oracle.mts',
  'test/typescript.test.mts',
  'test/job-approve.test.mts',
  'test/job-atlas.test.mts',
  'test/job-base-check.test.mts',
  'test/job-create.test.mts',
  'test/job-fixtures.mts',
  'test/job-gate-base.test.mts',
  'test/job-gate-checks.test.mts',
  'test/job-gate-reroute.test.mts',
  'test/job-gate-scan.test.mts',
  'test/job-gate.test.mts',
  'test/job-grill.test.mts',
  'test/job-growth.test.mts',
  'test/job-harness.mts',
  'test/kernel.test.mts',
  'test/job-harness.test.mts',
  'test/job-host.test.mts',
  'test/job-learn.test.mts',
  'test/job-lesson-sets.test.mts',
  'test/job-lesson.test.mts',
  'test/job-note-check.test.mts',
  'test/job-note.test.mts',
  'test/job-pipeline.test.mts',
  'test/job-planner.test.mts',
  'test/job-prose.test.mts',
  'test/job-queue.test.mts',
  'test/job-release.test.mts',
  'test/job-runner.test.mts',
  'test/job-sloppy-work.test.mts',
  'test/job-spec-done-sections.test.mts',
  'test/job-spec-done.test.mts',
  'test/job-spec-rounds.test.mts',
  'test/job-spec-settled.test.mts',
  'test/job-split-tracker.test.mts',
  'test/job-team.test.mts',
  'test/job-test-checks.test.mts',
  'test/job-tracker.test.mts',
  'test/job-trace.test.mts',
  'test/job-usage.test.mts',
  'test/job-verdict.test.mts',
  // #572: the size limit.
  'test/sizes.test.mts',
  // #578: the bench markers name real files.
  'test/core-gate-bench.test.mts',
  // #582: the job program's files import in one direction.
  'test/job-modules.test.mts',
  // #591: the feedback command, end to end.
  'test/job-feedback.test.mts',
  // #588: decisions apart from effects.
  'test/core-commands-feedback.test.mts',
  'test/core-commands-team.test.mts',
  'test/core-commands-review.test.mts',
  'test/core-commands-usage.test.mts',
  'test/core-commands-grill.test.mts',
  'test/core-commands-status.test.mts',
  'test/core-commands-approve.test.mts',
  'test/core-commands-merge.test.mts',
  'test/core-commands-spec.test.mts',
  'test/core-commands-queue.test.mts',
  'test/core-commands-planner.test.mts',
  'test/core-commands-create.test.mts',
  'test/core-commands-intake.test.mts',
  'test/core-commands-context.test.mts',
  'test/core-commands-learn.test.mts',
  'test/core-commands-lesson.test.mts',
  'test/core-commands-gate.test.mts',
  'test/core-commands-gate-base.test.mts',
  'test/core-commands-gate-checks.test.mts',
  'test/core-commands-gate-file.test.mts',
  'test/core-commands-gate-route.test.mts',
  'test/core-commands-gate-run.test.mts',
  'test/job-effects.test.mts',
  'test/core-journeys-breaks.test.mts',
  'test/core-journeys-list.test.mts',
  'test/core-journeys-run.test.mts',
  'test/core-journeys-steps.test.mts',
  'test/core-journeys-ticket.test.mts',
  'test/job-journeys.test.mts',
];

test('typed modules: the converted list is exact, and none has an untyped twin (#517)', () => {
  assert.deepEqual([...TYPED].sort(), [...CONVERTED].sort(), 'add a newly converted module to CONVERTED');
  for (const p of CONVERTED) assert.equal(existsSync(join(root, p.replace(/\.mts$/, '.mjs'))), false, `${p} also exists as .mjs`);
});

// Node's own type stripper says which text is type syntax: it blanks exactly that and leaves the rest as it was. So
// prose inside a string, a template or a regular expression is never taken for code (#556: text.mts prints sentences
// with the word `as` in them), and the rule needs no type checker installed.
const commentFree = (text: string): string => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, ' ');

/** Each `any`, cast (but `as const`) and non-null `!` in TypeScript source `text`, as `<what> at line <n>`. */
function uncheckedSpots(text: string): string[] {
  const stripped = stripTypeScriptTypes(text);
  assert.equal(stripped.length, text.length, 'the stripper keeps every position');
  // The erased runs, each joined to the next across white space: `as Foo` is one run, not two.
  const runs: { start: number; text: string }[] = [];
  let run: { start: number; text: string } | null = null;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== stripped[i]) { run ??= { start: i, text: '' }; run.text += text.slice(run.start + run.text.length, i + 1); continue; }
    if (run && !/\s/.test(text.charAt(i))) { runs.push(run); run = null; }
  }
  if (run) runs.push(run);
  const found: string[] = [];
  // The other cast, `<Foo>x`, is one Node refuses to strip, so a file with it does not load at all.
  for (const { start, text: erased } of runs) {
    const line = text.slice(0, start).split('\n').length;
    const types = commentFree(erased);
    if (/(?<![\w$.])any(?![\w$])/.test(types)) found.push(`any at line ${line}`);
    if (/(?:^|!)\s*as\s+(?!const\b)/.test(types)) found.push(`a cast at line ${line}`);
    if (/^!/.test(types)) found.push(`a non-null ! at line ${line}`);
  }
  return found;
}

// Every .mjs file of the factory's own code that stays JavaScript, with the reason. Each is a launcher: what a person or
// a hook runs, so it must load on a Node too old for TypeScript and say so in one line (#519). Nothing under test/ stays
// JavaScript: the tests and the tools in test/tools are typed too (#566). factory/jobs, evals/cases and test/fixtures
// hold job, case and fixture data, not code.
const STAYS_JAVASCRIPT = [
  // The Node version check each launcher imports, written for old Nodes: no imports, no newer syntax.
  'factory/bin/node-version.mjs',
  // The launchers behind the commands in the docs, `node factory/bin/<name>.mjs`; each loads factory/cli/<name>.
  'factory/bin/checks.mjs',
  'factory/bin/collect.mjs',
  'factory/bin/coordinator.mjs',
  'factory/bin/guard.mjs',
  'factory/bin/job.mjs',
  'factory/bin/release.mjs',
  'factory/bin/run.mjs',
  'factory/bin/serve.mjs',
  'factory/bin/skills.mjs',
  'factory/bin/sync-agents.mjs',
  'factory/bin/worker.mjs',
  // The dashboard's launcher, `node factory/dashboard/server.mjs`, which loads app.mts. The page's own script is inline
  // in index.html, which a browser runs, so it is not TypeScript either.
  'factory/dashboard/server.mjs',
  // The installer's launcher, `node install.mjs <project>`, which the plugin's first /factory also runs; it loads
  // factory/cli/install.mts.
  'install.mjs',
];

/** True when `path` may stay a .mjs file: it is listed in STAYS_JAVASCRIPT. */
const staysJavaScript = (path: string): boolean => STAYS_JAVASCRIPT.includes(path);

test('the .mjs files that stay JavaScript are listed with their reason, and any other .mjs file fails (#562)', () => {
  const found: string[] = [];
  const walk = (rel: string, skip: string[]): void => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { if (rel && !skip.includes(path)) walk(path, skip); } else if (entry.name.endsWith('.mjs')) found.push(path);
    }
  };
  walk('', []);
  walk('factory', ['factory/jobs']);
  walk('scripts', []);
  walk('evals', ['evals/cases']);
  walk('bench', []);
  walk('test', ['test/fixtures']);
  const unlisted = found.filter((p) => !staysJavaScript(p));
  assert.deepEqual(unlisted, [], 'type each of these as .mts, or list it in STAYS_JAVASCRIPT with the reason it must stay JavaScript');
  assert.deepEqual(STAYS_JAVASCRIPT.filter((p) => !found.includes(p)), [], 'a listed file is gone: take it off the list');
  // The rule itself: a typed program's leftover .mjs twin and a new script or test are caught; the listed files are not.
  assert.equal(['factory/cli/job.mjs', 'factory/cli/collect.mjs', 'bench/cases/x.mjs', 'scripts/new.mjs', 'evals/x.mjs', 'factory/lib/core/x.mjs', 'test/new.test.mjs', 'test/job.test.mjs', 'test/job-shard-1.test.mjs', 'test/tools/x.mjs'].some((p) => staysJavaScript(p)), false);
});

test('typed modules: no `any`, no non-null `!`, and no cast but `as const` (#521)', () => {
  // A value from outside the factory comes in as `unknown` and is narrowed by a check. `any`, a cast and `!` each
  // switch the checker off for that value, which is how an untyped corner comes back.
  const found = TYPED.flatMap((file) => uncheckedSpots(readFileSync(join(root, file), 'utf8')).map((spot) => `${file}: ${spot}`));
  assert.deepEqual(found, []);
  // The rule itself: each case is found, and the allowed forms and prose are left alone.
  assert.deepEqual(uncheckedSpots('const x: any = 1;'), ['any at line 1']);
  assert.deepEqual(uncheckedSpots('function f(a: Map<string, any>): void {}'), ['any at line 1']);
  assert.deepEqual(uncheckedSpots('const y = x as Foo;\nconst w = x as unknown as Bar;'), ['a cast at line 1', 'a cast at line 2']);
  assert.throws(() => uncheckedSpots('const q = <Foo>x;'), /ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX|angle-bracket/);
  assert.deepEqual(uncheckedSpots('const same = <T,>(xs: readonly T[]): boolean => xs.every((x) => x === xs[0]);\nconst m = new Map<string, number>();'), []);
  assert.deepEqual(uncheckedSpots('const v = list[0]!.name;\nconst u = v! as Foo;'), ['a non-null ! at line 1', 'a cast at line 2', 'a non-null ! at line 2']);
  assert.deepEqual(uncheckedSpots("const many = 'any'; // any\nconst z = [1] as const;\nif (a !== b && !c) x = a != b;"), []);
  assert.deepEqual(uncheckedSpots('interface A {\n  // any old comment\n  as: string;\n  kind: \'any\';\n}\nfunction f<T>(a: T): T { return a; }'), []);
  assert.deepEqual(uncheckedSpots('const re = /`/; const s = `write its id as End, in any case!`; const r = /x as Foo|any/;'), []);
});

test('typed modules: files are .mts, never .ts, so they are ES modules whatever package.json a project has (#515)', () => {
  // Node reads a .ts file's module system from the nearest package.json; the factory is copied into projects that
  // have none, or a CommonJS one. https://nodejs.org/docs/latest-v22.x/api/typescript.html#determining-module-system
  const wrong = SOURCE_DIRS.flatMap((dir) => {
    const found: string[] = [];
    const walk = (abs: string): void => {
      for (const name of readdirSync(abs)) {
        const path = join(abs, name);
        if (statSync(path).isDirectory()) { if (!SKIP_DIRS.has(name)) walk(path); } else if (/\.(?:ts|cts|tsx)$/.test(name) && !name.endsWith('.d.ts')) found.push(relative(root, path));
      }
    };
    if (existsSync(join(root, dir))) walk(join(root, dir));
    return found;
  });
  assert.deepEqual(wrong, []);
});

test('typed modules: every relative import names a file that exists, with its real extension', () => {
  // Node does not rewrite or guess extensions: a specifier left as ./x.mjs after x became x.mts fails only when loaded.
  // Statements that start a line: `import ... from '...'`, `} from '...'`, `export ... from '...'` and a bare `import '...'`.
  // Import lines quoted inside a test's fixture text do not start a line, so they are not read.
  const SPEC = /^(?:import\s[^'"\n]*?from\s+|import\s+|export\s[^'"\n]*?from\s+|\}\s*from\s+)(['"])(\.{1,2}\/[^'"\n]+)\1/gm;
  const missing: string[] = [];
  for (const file of ALL) {
    const text = readFileSync(join(root, file), 'utf8');
    for (const m of text.matchAll(SPEC)) {
      const spec = m[2];
      if (spec === undefined) continue;
      const target = join(root, dirname(file), spec);
      if (/\.m[jt]s$/.test(spec) && !existsSync(target)) missing.push(`${file}: ${spec}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('typed modules: only syntax Node can strip, and type imports say so', () => {
  // Enums, runtime namespaces, parameter properties and import aliases need code generation, which type stripping
  // does not do. tsc checks this too (erasableSyntaxOnly); this holds when the type checker is not installed.
  // https://nodejs.org/docs/latest-v22.x/api/typescript.html#typescript-features
  const UNSTRIPPABLE = /^\s*(?:export\s+)?(?:(?:const\s+)?enum|namespace|module)\s+[A-Za-z_$]|^\s*import\s+[A-Za-z_$][\w$]*\s*=|\bconstructor\s*\([^)]*\b(?:public|private|protected|readonly)\s/m;
  for (const p of TYPED) assert.doesNotMatch(readFileSync(join(root, p), 'utf8'), UNSTRIPPABLE, p);
});

test('the type check is strict and emits nothing, and package.json asks for a Node that strips types', () => {
  const tsconfig: unknown = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
  const o = dig(tsconfig, 'compilerOptions');
  for (const key of ['noEmit', 'strict', 'noUncheckedIndexedAccess', 'erasableSyntaxOnly', 'verbatimModuleSyntax', 'allowImportingTsExtensions', 'allowJs']) {
    assert.equal(dig(o, key), true, `tsconfig.json compilerOptions.${key}`);
  }
  assert.equal(dig(o, 'module'), 'nodenext');
  const pkg: unknown = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  // Type stripping is on by default from Node 22.18.0. https://nodejs.org/docs/latest-v22.x/api/typescript.html
  assert.equal(dig(pkg, 'engines', 'node'), '>=22.18.0');
  assert.equal(dig(pkg, 'dependencies'), undefined, 'the factory has no runtime dependencies');
  // Both are used by the type check only: nothing the factory runs imports a package.
  const devDependencies = dig(pkg, 'devDependencies');
  assert.ok(isPlain(devDependencies), 'package.json has devDependencies');
  assert.deepEqual(Object.keys(devDependencies), ['@types/node', 'typescript'], 'the type checker and Node\'s own types are the only dev dependencies');
  const nodeTypes = devDependencies['@types/node'];
  assert.ok(typeof nodeTypes === 'string', 'package.json names a version of @types/node');
  assert.match(nodeTypes, /^\^22\./, 'Node\'s types match the oldest Node the factory runs on, so a newer API fails the type check');
  assert.deepEqual(dig(o, 'types'), ['node']);
  assert.equal(dig(pkg, 'scripts', 'typecheck'), 'tsc -p .');
});

const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

test('the type check passes', { skip: existsSync(tsc) ? false : 'typescript is not installed (run npm install); an installed project never needs it' }, () => {
  const run = spawnSync(process.execPath, [tsc, '-p', root], { encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test('an installed project runs typed modules with no install and no build, and an upgrade removes the untyped copies (#517)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-typed-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    // An earlier install: base.mjs is now base.mts in the source; mine.mjs is the project's own file and has no typed twin.
    mkdirSync(join(dir, 'factory', 'lib', 'core'), { recursive: true });
    writeFileSync(join(dir, 'factory', 'lib', 'core', 'base.mjs'), 'export const OLD = true;\n');
    writeFileSync(join(dir, 'factory', 'lib', 'core', 'mine.mjs'), 'export const MINE = true;\n');
    // A program an earlier install copied as factory/cli/collect.mjs, now collect.mts; its launcher keeps its name (#562).
    mkdirSync(join(dir, 'factory', 'cli'), { recursive: true });
    writeFileSync(join(dir, 'factory', 'cli', 'collect.mjs'), 'export const OLD = true;\n');
    // A module that is now a folder (#574): its old single file, typed or from before #515, is dead code after the upgrade.
    writeFileSync(join(dir, 'factory', 'lib', 'core', 'spend.mts'), 'export const OLD = true;\n');
    writeFileSync(join(dir, 'factory', 'lib', 'core', 'gate.mjs'), 'export const OLD = true;\n');
    const out = execFileSync(process.execPath, [join(root, 'install.mjs'), dir, '--no-labels', '--no-hook', '--no-skills'], { encoding: 'utf8' });
    assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', 'base.mjs')), false, 'the untyped copy is removed');
    assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', 'base.mts')), true);
    assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', 'mine.mjs')), true, 'a file with no typed twin is left alone');
    assert.match(out, /factory\/lib\/core\/base\.mjs \(removed: it is now factory\/lib\/core\/base\.mts\)/);
    assert.equal(existsSync(join(dir, 'factory', 'cli', 'collect.mjs')), false, 'the untyped copy of a program is removed');
    assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', 'spend.mts')), false, 'the single file of a split module is removed');
    assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', 'gate.mjs')), false, 'and its untyped copy from before #515');
    assert.match(out, /factory\/lib\/core\/spend\.mts \(removed: it is now factory\/lib\/core\/spend\/index\.mts\)/);
    assert.match(out, /factory\/lib\/core\/gate\.mjs \(removed: it is now factory\/lib\/core\/gate\/index\.mts\)/);
    for (const area of ['spec', 'spend', 'context', 'gate', 'routing', 'evals', 'contracts', 'memory', 'presets', 'text', 'grill', 'next', 'config']) assert.equal(existsSync(join(dir, 'factory', 'lib', 'core', area, 'index.mts')), true, `the ${area} area is installed`);
    assert.match(out, /factory\/cli\/collect\.mjs \(removed: it is now factory\/cli\/collect\.mts\)/);
    for (const name of readdirSync(join(root, 'factory', 'bin'))) assert.equal(existsSync(join(dir, 'factory', 'bin', name)), true, `the launcher factory/bin/${name} stays`);
    assert.equal(existsSync(join(dir, 'install.mjs')), false, 'the root launcher is not copied into a project');
    // No package.json, no node_modules, no build: the CLI still runs, so .mts is an ES module there.
    assert.equal(existsSync(join(dir, 'package.json')), false);
    assert.equal(existsSync(join(dir, 'node_modules')), false);
    const run = spawnSync(process.execPath, [join(dir, 'factory', 'bin', 'job.mjs'), 'queue'], { cwd: dir, encoding: 'utf8', env: { ...process.env, FACTORY_NO_GH: '1' } });
    assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
    assert.doesNotMatch(run.stderr, /ExperimentalWarning|ERR_UNKNOWN_FILE_EXTENSION/);
    // A typed program in factory/cli, through its launcher (#562).
    const sync = spawnSync(process.execPath, [join(dir, 'factory', 'bin', 'sync-agents.mjs'), '--check'], { cwd: dir, encoding: 'utf8' });
    assert.equal(sync.status, 0, `${sync.stdout}${sync.stderr}`);
    assert.match(sync.stdout, /^Copilot agents are in sync \(\d+\)\.$/m);
    assert.doesNotMatch(sync.stderr, /ExperimentalWarning|ERR_UNKNOWN_FILE_EXTENSION/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
