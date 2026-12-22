import { SECTIONS_CHECKED, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra } from '../fixture.mts';

// Issue #280: a job's lessons are fixed when it is planned. `grill` checks the waiting lessons of the job's lesson set
// (readLessonSet, then waitingLessonsFor), not the live memory, and refuses a set whose text no longer matches its sha256.
// `frozen.memory` is the memory when the job was planned; `memory` is the live memory. Every grill is recurring-lesson.mjs's clean shape.
const grill = (lessons = '') => [
  '# Spec check, round 1: REVISE', '', '## Verdict', 'One gap, settled by the code.', '', SECTIONS_CHECKED, '## Questions for a human', 'None.', '',
  '## Gaps the spec writer should close', '- **Gap:** what an empty list returns.', '  **Answer:** edit `src/app.js` to return early.', '  **Repeats:** no', '  **Needs a human:** no', '',
  '## Claims checked', 'The spec\'s claim about `src/app.js` holds.', '', ...(lessons ? [lessons, ''] : [])].join('\n');
const table = ['## Lessons waiting for a check', '| Lesson | Result | Reason |', '|---|---|---|', '| L7 | met | the spec returns null for an empty list, as the lesson asks |'].join('\n');
const code = d('src/app.js', { add: ['export const first = (xs) => (xs.length ? xs[0] : null);'] });
const files = ['src/app.js'];
const T = '2026-01-01T00:00:00.000Z';
const lesson = (seen: number, extra = {}) => ({ id: 'L7', text: 'An empty list returns null, never undefined, and the spec says so.', agents: ['spec'], types: [], surfaces: ['logic'], jobs: ['1-a'], seen, createdAt: T, updatedAt: T, ...extra });
const WAITING = lesson(3);
const LANDED = lesson(3, { promotion: { state: 'landed', kind: 'spec-done', draft: null, issue: null, filedAt: null, check: 'a spec-done reader in factory/lib/core.mts', landedAt: T, since: T } });
const fx = (text: string, extra?: FixtureExtra): Fixture => f(code, { grill: text, files, ...extra });

export default [
  c('frozen-lessons/landed-after-plan', 'block:lesson-set-unanswered', 'L7 waited when the job was planned and has landed since; the spec check has no row for it', fx(grill(), { frozen: { memory: [WAITING] }, memory: [LANDED] })),
  c('frozen-lessons/planned-after', 'block:lesson-set-unanswered', 'The job was planned after L7 started waiting; the spec check has no row for it', fx(grill(), { frozen: { memory: [WAITING] }, memory: [WAITING] })),
  c('frozen-lessons/edited-set', 'block:lesson-set-unreadable', 'L7 was removed from the job\'s lessons.json by hand, so the file no longer matches its sha256', fx(grill(), { frozen: { memory: [WAITING], drop: 'L7' }, memory: [WAITING] })),
  c('frozen-lessons/no-set', 'block:lesson-unanswered', 'A job planned before lesson sets existed, with L7 waiting in the live memory and no row', fx(grill(), { memory: [WAITING] })),
  c('frozen-lessons/answered', 'clean', 'L7 waits in the lesson set and the spec check answers it', fx(grill(table), { frozen: { memory: [WAITING] }, memory: [LANDED] })),
  c('frozen-lessons/recorded-after-plan', 'clean', 'L7 started waiting after the job was planned, so this job need not answer it', fx(grill(), { frozen: { memory: [lesson(2)] }, memory: [WAITING] })),
] satisfies BenchCase[];
