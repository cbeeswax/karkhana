import { declarations as lines, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FileChange } from '../fixture.mts';

// The gate adds the simplification reviewer when the diff reaches routing.simplification.minLines changed lines (#111).
const app = (n: number): FileChange => d('src/app.js', { add: lines(n) });
const guide = (n: number): FileChange => d('docs/guide.md', { add: Array.from({ length: n }, (_, i) => `Step ${i} of the guide.`) });

export default [
  c('large-change/at-threshold', 'reviewer:simplification', 'A change of exactly the size that brings the simplification reviewer', f(app(600))),
  c('large-change/over-target', 'reviewer:simplification', 'A change over the target size, which the gate also flags', f(app(801))),
  c('large-change/project-threshold', 'reviewer:simplification', "A change over the project's own lower threshold", f(app(250), { routing: { simplification: { minLines: 200 } } })),
  c('large-change/clean-under-threshold', 'clean', 'A change one line under the threshold', f(app(599))),
  c('large-change/clean-generated-churn', 'clean', 'A rebuilt bundle churns generated lines next to a small change', f(d('dist/app.js', { add: lines(2000) }), app(10))),
  c('large-change/clean-fast-lane-docs', 'clean', 'A long docs change that stays in the fast lane', f(guide(700), { job: { type: 'docs', surfaces: ['docs'] } })),
] satisfies BenchCase[];
