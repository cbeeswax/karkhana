import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// Lesson L68: before a spec claims how another tool treats an input (mermaid accepts, GitHub renders, YAML treats),
// run the real tool and record the command and its output in a "## Tool probes" table. Job 184 read mermaid's grammar
// instead of running it and took 4 human rounds. Each planted case claims a tool's behaviour with no probe row, or a
// row without its output; the clean twins probe the claim, mark it "no answer" for a person, name the tool only inside
// a code span, or name it with no claim. The base spec is undecided-table.mjs's clean one, so no other check fires.
const LF = String.fromCharCode(10);
const HEAD = ['# Spec: CSV export', '', '## Acceptance criteria', '', '- [ ] AC1: Exports rows as CSV.', '- [ ] AC2: Quotes fields that contain commas.', ''];
const SELF_CHECK = ['## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |', '| AC2 | `quote` in `src/export.js` | fields without a comma |'];
const TABLES = ['', '## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the export maps every row the same way | does not apply |'];
const PROBES = (...rows: string[]): string[] => ['', '## Tool probes', '', '| Tool | Command | Output |', '|---|---|---|', ...rows];
const spec = (assumptions: string[], probes: string[] = []): string => [...HEAD, ...SELF_CHECK, ...TABLES, ...probes, '', '## Assumptions', '', ...assumptions, ''].join(LF);
const build = ['# Build, round 1', '', '## Acceptance criteria', '- AC1: met. Proven by `test/export.test.js`.', '- AC2: met. Proven by `test/export.test.js`.', ''].join(LF);
const code = d('src/export.js', { add: ["export const toCsv = (rows) => rows.map((r) => r.join(',')).join('\\n');"] });
const test = d('test/export.test.js', { status: 'A', add: ["test('exports csv', () => assert.equal(toCsv([[1, 2]]), '1,2'));"] });
const specced = (text: string): Fixture => f(code, test, { spec: text, build, files: ['src/export.js', 'test/export.test.js'] });
const MERMAID = '- The README diagram keeps its semicolons, since mermaid accepts a semicolon after a node.';
const RAN = '| mermaid | `node test/tools/mermaid-oracle.mjs --file probes.md` | `1 diagram: 1 parses, 0 fails, 0 errors` |';

export default [
  c('unrun-tool-claim/mermaid-accepts', 'block:tool-claim-unrun', 'Job 184: an Assumption says mermaid accepts a semicolon after a node, with no probe', specced(spec([MERMAID]))),
  c('unrun-tool-claim/github-renders', 'block:tool-claim-unrun', 'An Assumption says GitHub renders a quoted comma as plain text, unprobed', specced(spec(['- The exported file previews cleanly, as GitHub renders a quoted comma as plain text.']))),
  c('unrun-tool-claim/yaml-treats', 'block:tool-claim-unrun', 'An Assumption says YAML treats an unquoted on as a string, which YAML 1.1 parsers do not', specced(spec(['- The config key stays unquoted, since YAML treats on as a plain string.']))),
  c('unrun-tool-claim/command-without-output', 'block:tool-claim-unrun', 'A Tool probes row gives the command but not the output it printed', specced(spec([MERMAID], PROBES('| mermaid | `node test/tools/mermaid-oracle.mjs --file probes.md` | it parses |')))),
  c('unrun-tool-claim/clean-probed', 'clean', 'The same claim with a Tool probes row holding the command and its output', specced(spec([MERMAID], PROBES(RAN)))),
  c('unrun-tool-claim/clean-no-answer', 'clean', 'The tool could not be run: the row says no answer, and the spec check asks a person', specced(spec([MERMAID], PROBES('| mermaid | `node test/tools/mermaid-oracle.mjs --file probes.md` | no answer: the oracle could not download mermaid |')))),
  c('unrun-tool-claim/clean-code-span', 'clean', 'A command that names the tool sits in a code span: `git rev-parse HEAD` gives the commit', specced(spec(['- The record keeps the commit that `git rev-parse HEAD` gives.']))),
  c('unrun-tool-claim/clean-no-claim', 'clean', 'The tool is named, but nothing is claimed about how it treats an input', specced(spec(['- The export runs after git has fetched the base branch.']))),
] satisfies BenchCase[];
