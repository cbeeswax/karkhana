// The one seam between the benchmark and the factory: the only folder under bench/ whose files import factory code.
// When a later change adds a detection, wire it in here (evaluate.mts); cases and scoring stay as they are.
// This index.mts is the adapter's public interface: bench.mts and the tests import from it, never from a file beside it.
export { BENCH_CONFIG, ROLES, repoConfig, stackConfig } from './config.mts';
export { evaluate } from './evaluate.mts';
export type { Evaluation, Signal } from './evaluate.mts';
export { briefFor, jobAtlasFor, jobNotesFor, projectProfileFor, reviewerReading, specScope, specSectionCount } from './brief.mts';
export type { SpecTexts } from './brief.mts';
export { claimSummary } from './claims.mts';
export type { ClaimSummary } from './claims.mts';
export { lessonRetirement } from './lessons.mts';
export type { LessonRetirement } from './lessons.mts';
export { gateOutput, scanCommit, secretsIn } from './scan.mts';
export type { CommitFinding } from './scan.mts';
