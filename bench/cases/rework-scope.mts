import { defineCase as c, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// A rework round whose own commits touch no file the failed review's findings cited (#245). The detector only counts, so a
// planted case's one signal is the rework-scope probe's count; a clean case touches a cited file, or cites none that exists.
const failing = (where: string): string => ['# Code review, round 1: FAIL', '', '## Findings', '### [major] Quoted commas split a field', `- **Where:** ${where}`,
  '- **Repeats:** no', '', '## What I checked', 'The parser and its test.', ''].join('\n');
const PASSING = ['# Code review, round 2: PASS', '', '## What I checked', 'The rework.', ''].join('\n');
const FILES = ['src/csv.js', 'src/parse.js', 'test/parse.test.js'];
// Round 1 fails citing `where`; round 2 changed `changed` and passes.
const rework = (where: string, changed: string[]): Fixture => f({ reviewRuns: [
  { commit: 'a'.repeat(40), reviews: [{ name: 'code', verdict: 'fail', text: failing(where) }] },
  { commit: 'b'.repeat(40), changed, files: FILES, reviews: [{ name: 'code', verdict: 'pass', text: PASSING }] },
] });

export default [
  c('rework-scope/other-file', 'count', 'The rework changed another file than the one the finding cited', rework('src/parse.js:12', ['src/csv.js'])),
  c('rework-scope/new-test-only', 'count', 'The rework only added a test; the cited code was not fixed', rework('src/parse.js:12', ['test/parse-quotes.test.js'])),
  c('rework-scope/job-files-only', 'count', 'The rework changed only the build note', rework('src/parse.js:12', ['factory/jobs/7-csv/build-2.md'])),
  c('rework-scope/clean-cited-file-changed', 'clean', 'The rework changed the cited file', rework('src/parse.js:12', ['src/csv.js', 'src/parse.js'])),
  c('rework-scope/clean-cited-file-renamed', 'clean', 'The rework renamed the cited file', rework('src/parse.js:12', ['src/parse.js', 'src/parser.js'])),
  c('rework-scope/clean-no-path', 'clean', 'The finding names no path', rework('the CSV parser', ['src/csv.js'])),
  c('rework-scope/clean-path-nowhere', 'clean', 'The finding cites a path that exists nowhere', rework('src/missing.js:3', ['src/csv.js'])),
] satisfies BenchCase[];
