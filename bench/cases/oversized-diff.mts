import { EVAL_FIXTURES, declarations as lines, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FileChange } from '../fixture.mts';

const app = (n: number): FileChange => d('src/app.js', { add: lines(n) });

export default [
  c('oversized-diff/just-over-target', 'flag', 'A finished change runs one line over the target size: reviewers see it, the gate passes', f(app(801))),
  c('oversized-diff/over-ceiling', 'block:diff-too-large', 'A runaway change runs past twice the target size', f(app(1601))),
  c('oversized-diff/over-project-ceiling', 'block:diff-too-large', "A change runs past the project's own ceiling", f(app(901), { slop: { diffCeiling: 900 } })),
  // This case is about the gate's size scan, not routing: at 800 lines the size rule also adds the simplification reviewer.
  c('oversized-diff/clean-at-target', 'clean', 'A change of exactly the target size', f(app(800)), ['reroute-size']),
  c('oversized-diff/clean-generated-churn', 'clean', 'A rebuilt bundle churns generated lines next to a small change', f(d('dist/app.js', { add: lines(2000) }), app(10))),
  c('oversized-diff/clean-eval-case-fixture', 'clean', 'A recorded eval case adds a 2,000-line patch the project counts apart', f(d('evals/cases/qa-x-r1/change.patch', { status: 'A', add: lines(2000) }), { slop: { generated: [EVAL_FIXTURES] } })),
] satisfies BenchCase[];
