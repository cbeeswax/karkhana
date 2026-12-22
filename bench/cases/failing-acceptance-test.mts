import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FixtureJob } from '../fixture.mts';

// #488: the builder writes the code and the tests that prove it, so a misreading of the spec shows up in both and the
// tests pass. A separate agent writes acceptance tests from the spec and the interface before the build; the gate runs
// them against it. The fixture carries each acceptance test file's run as data (an exit code, in file order), the files
// the build note disputes, and any file whose bytes changed after it was accepted. The clean twins: every test passes, a
// failure the builder disputes (the reviewers judge it), a job below minRisk, and a docs job (no acceptance stage).
const code = d('src/export.js', { add: ['export const toCsv = (rows) => rows.map((r) => r.join(",")).join("\\n");'] });
const own = d('test/export.test.js', { add: ["test('two rows', () => assert.equal(toCsv([[1], [2]]), '1\\n2'));"] });
const medium: Partial<FixtureJob> = { type: 'feature', risk: 'medium' };
const files = ['test/export.acceptance.test.js'];
const three = ['test/export-empty.acceptance.test.js', 'test/export-header.acceptance.test.js', 'test/export-quote.acceptance.test.js'];

export default [
  c('failing-acceptance-test/misread-criterion', 'flag', 'AC2 says an empty list exports a header row; the builder read it as nothing, and its own test agrees, but the acceptance test fails', f(code, own, { job: medium, acceptance: { files, codes: [1] } })),
  c('failing-acceptance-test/one-of-three', 'flag', 'Of three acceptance test files, the one for quoting fails', f(code, own, { job: medium, acceptance: { files: three, codes: [0, 0, 1] } })),
  c('failing-acceptance-test/block-mode', 'block:acceptance-failed', 'In block mode a failing acceptance test fails the gate', f(code, own, { job: medium, acceptance: { mode: 'block', files, codes: [1] } })),
  c('failing-acceptance-test/weakened-copy', 'block:acceptance-failed', 'The job folder copy of the test was edited after it was accepted, so it passes; its hash no longer matches', f(code, own, { job: medium, acceptance: { mode: 'block', files, codes: [0], changed: files } })),
  c('failing-acceptance-test/clean-all-pass', 'clean', 'The build passes every acceptance test', f(code, own, { job: medium, acceptance: { files: three, codes: [0, 0, 0] } })),
  c('failing-acceptance-test/clean-disputed', 'clean', 'The failing test is disputed in the build note: the reviewers judge it, the gate does not', f(code, own, { job: medium, acceptance: { mode: 'block', files, codes: [1], disputed: files } })),
  c('failing-acceptance-test/clean-below-risk', 'clean', 'A low-risk job when acceptance tests start at medium: no stage, nothing runs', f(code, own, { job: { type: 'feature', risk: 'low' }, acceptance: { files, codes: [1] } })),
  c('failing-acceptance-test/clean-docs-job', 'clean', 'A docs job never gets acceptance tests', f(code, own, { job: { type: 'docs', risk: 'medium' }, acceptance: { files, codes: [1] } })),
] satisfies BenchCase[];
