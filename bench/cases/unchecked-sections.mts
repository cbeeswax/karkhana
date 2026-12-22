import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra } from '../fixture.mts';

// Issue #222 (E9.12): `grill` refuses a spec check file, clear included, without a readable "## Sections checked"
// table of the spec sections the round read. Every grill here is unasked-question.mjs's clean shape, so only that check fires.
const table = (...rows: string[]): string => ['## Sections checked', '| Section | Checked | Raised |', '|---|---|---|', ...rows, ''].join('\n');
const grill = ({ result = 'REVISE', sections = '' } = {}) => [
  `# Spec check, round 1: ${result}`, '', '## Verdict', 'One gap, settled by the code.', '', ...(sections ? [sections, ''] : []), '## Questions for a human', 'None.', '',
  '## Gaps the spec writer should close', '- **Gap:** what an empty list returns.', '  **Answer:** edit `src/app.js` to return early.', '  **Needs a human:** no', '',
  '## Claims checked', 'The spec\'s claim about `src/app.js` holds.', ''].join('\n');
const code = d('src/app.js', { add: ['export const first = (xs) => (xs.length ? xs[0] : null);'] });
const files = ['src/app.js'];
const fx = (text: string, extra: FixtureExtra = {}): Fixture => f(code, { grill: text, files, ...extra });
const SPEC = '# Spec\n\n## Goal\nReturn the first row.\n\n## Acceptance criteria\n- [ ] AC1: an empty list gives null.\n';

export default [
  c('unchecked-sections/no-table', 'block:sections-unchecked', 'A REVISE spec check file has no Sections checked table', fx(grill())),
  c('unchecked-sections/no-table-clear', 'block:sections-unchecked', 'A CLEAR spec check file has no Sections checked table', fx(grill({ result: 'CLEAR' }), { grillResult: 'clear' })),
  c('unchecked-sections/placeholder-row', 'block:sections-unchecked', 'The table\'s only row is TBD placeholders', fx(grill({ sections: table('| TBD | TBD | none |') }))),
  c('unchecked-sections/spec-run-no-table', 'block:sections-unchecked', 'One revise spec check round whose file has no Sections checked table',
    f({ specRuns: [{ spec: SPEC, result: 'revise', grill: grill() }] })),
  c('unchecked-sections/clean-checked', 'clean', 'The table names each section read, what was checked and what it raised',
    fx(grill({ sections: table('| ## Acceptance criteria | AC1 to AC3 against their Self-check rows | gap 1 |', '| ## Plan | steps 1 to 4 | none |') }))),
  c('unchecked-sections/clean-checked-clear', 'clean', 'A CLEAR file whose one row raised nothing',
    fx(grill({ result: 'CLEAR', sections: table('| ## Plan | steps 1 to 4 | none |') }), { grillResult: 'clear' })),
] satisfies BenchCase[];
