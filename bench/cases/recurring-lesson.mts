import { SECTIONS_CHECKED, clearFile, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra } from '../fixture.mts';

// Issue #152: a lesson seen memory.promoteAfter times waits for a check, and until the check lands, `grill` refuses
// a spec check, clear included, without one readable row for it in the "## Lessons waiting for a check" table.
// Every grill here is the clean shape of unasked-question.mjs (one gap with a recommendation), so no other probe fires.
const grill = (lessons = '') => [
  '# Spec check, round 1: REVISE', '', '## Verdict', 'One gap, settled by the code.', '', SECTIONS_CHECKED, '## Questions for a human', 'None.', '',
  '## Gaps the spec writer should close', '- **Gap:** what an empty list returns.', '  **Answer:** edit `src/app.js` to return early.', '  **Repeats:** no', '  **Needs a human:** no', '',
  '## Claims checked', 'The spec\'s claim about `src/app.js` holds.', '', ...(lessons ? [lessons, ''] : [])].join('\n');
const table = (result = 'met', reason = 'the spec returns null for an empty list, as the lesson asks') => ['## Lessons waiting for a check', '| Lesson | Result | Reason |', '|---|---|---|', `| L7 | ${result} | ${reason} |`].join('\n');
const code = d('src/app.js', { add: ['export const first = (xs) => (xs.length ? xs[0] : null);'] });
const files = ['src/app.js'];
const waiting = [{ id: 'L7', text: 'An empty list returns null, never undefined, and the spec says so.' }];
const fx = (text: string, extra: FixtureExtra = {}): Fixture => f(code, { grill: text, files, waiting, ...extra });

export default [
  c('recurring-lesson/no-row', 'block:lesson-unanswered', 'A lesson waits for a check and the spec check has no row for it', fx(grill())),
  c('recurring-lesson/commented-row', 'block:lesson-unanswered', 'The only row sits inside an HTML comment, and the result is clear', fx(clearFile(grill(table().replace('| Lesson', '<!--\n| Lesson') + '\n-->')), { grillResult: 'clear' })),
  c('recurring-lesson/gap-cleared', 'block:lesson-unanswered', 'The row says gap, but the result is clear', fx(clearFile(grill(table('gap'))), { grillResult: 'clear' })),
  c('recurring-lesson/short-reason', 'block:lesson-unanswered', 'The row gives a two-letter reason', fx(grill(table('met', 'ok')))),
  c('recurring-lesson/answered', 'clean', 'The waiting lesson has a met row with a reason', fx(grill(table()))),
  c('recurring-lesson/nothing-waiting', 'clean', 'No lesson waits, and the file has no lessons section', fx(grill(), { waiting: [] })),
] satisfies BenchCase[];
