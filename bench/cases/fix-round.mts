import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// What a build round's builder reads first (#652). A fix round (after a failed gate, a failed review, a human's
// feedback or a moved base) is told to read the file that says what failed first, and the spec's other sections only
// where the failure or the change reaches, which is counted. A first build reads its inputs as before and counts nothing.
const at = '2026-12-24T10:00:00.000Z';
const step = (stage: string, note?: string): { stage: string; at: string; note?: string } => ({ stage, at, ...(note ? { note } : {}) });
const FIRST = [step('intake'), step('spec'), step('grill'), step('build')];
const build = (round: number, ...history: { stage: string; at: string; note?: string }[]): Fixture => f({ builderBrief: true, job: { stage: 'build', round, baseRef: 'origin/main', history } });

export default [
  c('fix-round/after-gate', 'count', 'A round-2 build after a failed gate reads gate-2.md first and the spec by section', build(2, ...FIRST, step('gate'), step('review'), step('build', 'rework after review: code'), step('gate'), step('build', 'gate failed (1)'))),
  c('fix-round/after-review', 'count', 'A build after a failed review reads the failed review files first and the spec by section', build(2, ...FIRST, step('gate'), step('review'), step('build', 'rework after review: code'))),
  c('fix-round/after-feedback', 'count', "A build after a human's feedback reads that feedback file first and the spec by section", build(1, ...FIRST, step('gate'), step('needs-human', 'stall'), step('build', 'human feedback 2'))),
  c('fix-round/after-base-moved', 'count', 'A build after the base moved reads the base check file first and the spec by section', build(2, ...FIRST, step('gate'), step('review'), step('approve'), step('build', 'base moved: see base-1.md'))),
  c('fix-round/clean-first-build', 'clean', 'A round-1 build reads its inputs as before: no fix-round instruction', build(1, ...FIRST)),
  c('fix-round/clean-plan-approved', 'clean', 'A first build that waited for a plan approval is still a first build', build(1, step('intake'), step('spec'), step('needs-human', 'plan'), step('build', 'plan approved by human'))),
  c('fix-round/clean-redesign', 'clean', 'A rebuild against a changed spec reads the spec whole: no fix-round instruction', build(1, ...FIRST, step('gate'), step('design', 're-route: architecture'), step('spec'), step('build'))),
] satisfies BenchCase[];
