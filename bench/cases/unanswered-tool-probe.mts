import { SECTIONS_CHECKED, clearFile, defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture, FixtureExtra } from '../fixture.mts';

// Issue #508: a "## Tool probes" row whose Output says no answer is a claim about a tool nobody could run. `grill`
// refuses a spec check file, clear included, that neither asks a person about it nor names a research note or source
// that answers it. Job 506's GitLab probe got 401 and its spec check cited note N25. The spec is unrun-tool-claim.mjs's
// clean-no-answer one and the grill unasked-question.mjs's clean shape, so only this check fires.
const LF = String.fromCharCode(10);
const SPEC = ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', '',
  '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |',
  '', '## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the export maps every row the same way | does not apply |',
  '', '## Tool probes', '', '| Tool | Command | Output |', '|---|---|---|', '| mermaid | `node test/tools/mermaid-oracle.mjs --file probes.md` | no answer: the oracle could not download mermaid |',
  '', '## Assumptions', '', '- The README diagram keeps its semicolons, since mermaid accepts a semicolon after a node.', ''].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const QUESTION = ['1. **Does mermaid accept a semicolon after a node?** Run `node test/tools/mermaid-oracle.mjs --file probes.md` where mermaid can be downloaded.',
  '   - Recommended: Keep the semicolons.', '   - Needs a human: yes, the oracle could not run here'].join(LF);
const grill = ({ result = 'REVISE', question = 'None.', claims = 'The spec\'s claim about `src/export.js` holds.' } = {}) => [
  `# Spec check, round 1: ${result}`, '', '## Verdict', 'One gap, settled by the code.', '', SECTIONS_CHECKED, '## Questions for a human', question, '',
  '## Gaps the spec writer should close', '- **Gap:** what an empty list returns.', '  **Answer:** edit `src/export.js` to return early.', '  **Repeats:** no', '  **Needs a human:** no', '',
  '## Claims checked', claims, ''].join(LF);
const fx = (text: string, extra: FixtureExtra = {}): Fixture => f(code, test, { spec: SPEC, build, grill: text, files: ['src/export.js', 'test/export.test.js'], ...extra });

export default [
  c('unanswered-tool-probe/nothing', 'block:tool-probe-unanswered', 'Job 506\'s shape without its note: the no-answer row is passed with nobody asked and nothing cited', fx(grill())),
  c('unanswered-tool-probe/clear', 'block:tool-probe-unanswered', 'A CLEAR spec check passes the same row unasked', fx(clearFile(grill()), { grillResult: 'clear' })),
  c('unanswered-tool-probe/uncited', 'block:tool-probe-unanswered', 'Claims checked names mermaid but cites no note or source', fx(grill({ claims: '- mermaid accepts the semicolon, as the spec says.' }))),
  c('unanswered-tool-probe/unknown-note', 'block:tool-probe-unanswered', 'Claims checked cites a research note the store does not hold', fx(grill({ claims: '- mermaid accepts the semicolon: note N40.' }), { noteIds: ['N1', 'N25'] })),
  c('unanswered-tool-probe/asked', 'human', 'The row becomes one question for a person, so the job waits for one', fx(grill({ question: QUESTION }))),
  c('unanswered-tool-probe/clean-note', 'clean', 'Job 506: Claims checked names the tool and the research note that answers it', fx(grill({ claims: '- mermaid accepts the semicolon: note N25 read it from the grammar.' }), { noteIds: ['N1', 'N25'] })),
  c('unanswered-tool-probe/clean-source', 'clean', 'Claims checked names the tool and a source URL that answers it', fx(grill({ claims: '- mermaid accepts the semicolon: https://mermaid.js.org/syntax/flowchart.html.' }))),
] satisfies BenchCase[];
