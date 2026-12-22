import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, Fixture } from '../fixture.mts';

// The pull request description the builder wrote (pr.md), checked as the gate and pr-preview check it.
// FIXED is the description of #161 as merged. It was first posted without the NodeTest declaration, and GitHub
// could not draw its sequence diagram because the participant "node --test" reads as an arrow.
const FIXED = `## Summary

### What
\`npm test\` now passes on every Node version the project supports (20 and later), not only on the newest. A new automatic check runs the test suite on Node 20, 22 and the current release, on Linux, Windows and macOS, for every pull request and every push to main.

### Why
The test command handed Node the test folder by name. Node 21 to at least 24.18 tries to load a folder given that way as a program and fails with "Cannot find module", and Node 20 cannot take a wildcard instead. So contributors on Node 22 could not run the tests at all, and nothing caught it because the project had no automatic check on other Node versions.

### How
- A small runner script lists the test folder and hands each test file to Node by name, in one run. Every Node version accepts that, and a new test file is picked up without editing any list.
- The runner refuses, with a clear message, a file name Node might read as a wildcard (such as \`a[1].test.mjs\`), a folder or broken link named like a test file, and a test folder with no tests in it. It runs nothing in those cases rather than a partial suite.
- The factory's own gate now calls \`npm test\` instead of its own copy of the command, so the two cannot drift apart again.
- The new workflow has read-only access, keeps no credentials, and pins each action to the exact commit of a named release (checkout v7.0.1, setup-node v7.2.0).
- Benchmark scorecard: unchanged before and after (the gate's config change moves no number): 53 of 55 planted problems detected, 0 of 34 false positives, 3 replay findings.

## Component diagram

\`\`\`mermaid
%%{init: {"flowchart": {"htmlLabels": false}}}%%
flowchart LR
  dev[Contributor runs npm test]:::unchanged --> pkg[package.json test script]:::changed
  gate[Factory gate check]:::changed --> pkg
  ci[GitHub Actions workflow]:::added --> pkg
  pkg --> runner[Test runner script]:::added
  runner --> node[node --test]:::unchanged
  node --> tests[(Test files)]:::unchanged
  classDef added fill:#d1f5d9,stroke:#1a7f37,stroke-width:2px,color:#0b3d1a
  classDef changed fill:#fff1c2,stroke:#9a6700,stroke-width:2px,color:#4d3300
  classDef unchanged fill:#eaeef2,stroke:#8c959f,color:#24292f
\`\`\`

**Legend:** green = newly added, amber = changed, grey = not changed.

## Sequence diagram

\`\`\`mermaid
sequenceDiagram
  participant NodeTest as node --test
  actor Contributor
  Contributor->>GitHub Actions: opens a pull request
  GitHub Actions->>npm: npm test, on each of nine Node and OS pairs
  npm->>Test runner: node scripts/test.mjs
  Test runner->>Test runner: list test/*.test.mjs and check each name
  Test runner->>NodeTest: one run naming every test file
  NodeTest-->>Test runner: results and exit code
  Test runner-->>GitHub Actions: same exit code
  GitHub Actions-->>Contributor: green or red check on the pull request
\`\`\`

## Tests
- Automated, run on Node 26 on Windows: eleven new tests start the real runner in throwaway folders (with a space in the path) and prove it runs every test file and skips helpers, picks up a new file, passes failures and options through, refuses bad names, folders and empty test folders, and reports a crashed run as a failure.
- Run by hand on Node 26: the full \`npm test\` passes, and the factory's gate reports it as passing with its test counts.
- Not tested here: Node 20 and 22, Linux and macOS. Only Node 26 on Windows was available. The workflow's run on this pull request is the only proof for those; all nine jobs must be green. Two cases (a broken link named like a test file, and the exact message for a run killed by a signal) can only run on Linux and macOS, so they are proven only by that run too.
`;
/** #161 with the NodeTest declaration dropped and `name` written in the messages instead. */
const undeclared = (name: string): string => FIXED.replace('  participant NodeTest as node --test\n', '').replaceAll('NodeTest', name);
const docs = d('docs/notes.md', { add: ['How the test runner is called.'] });
const pr = (text: string): Fixture => f(docs, { pr: text });

export default [
  c('pr-diagram/participant-arrow', 'block:pr-description', 'A sequence diagram uses a participant name that reads as an arrow', pr(undeclared('node --test'))),
  c('pr-diagram/unknown-arrow', 'block:pr-description', 'A sequence diagram message uses an arrow mermaid does not know', pr(FIXED.replace('npm->>Test runner:', 'npm=>Test runner:'))),
  c('pr-diagram/participant-angle-bracket', 'block:pr-description', 'A sequence diagram message names a participant with angle brackets', pr(FIXED.replace('Test runner->>NodeTest:', 'Test runner->>node <files>:'))),
  c('pr-diagram/semicolon-in-message', 'block:pr-description', 'A sequence diagram message holds a semicolon, which mermaid reads as the end of the statement', pr(FIXED.replace('Test runner-->>GitHub Actions: same exit code', 'Test runner-->>GitHub Actions: same exit code; nothing more'))),
  c('pr-diagram/hash-in-message', 'block:pr-description', 'A sequence diagram message holds a #, which mermaid reads as the start of a comment', pr(FIXED.replace('GitHub Actions-->>Contributor: green or red check on the pull request', 'GitHub Actions-->>Contributor: green or red check on pull request #161'))),
  c('pr-diagram/keyword-participant', 'block:pr-description', 'A sequence diagram message names a participant mermaid reads as a keyword', pr(FIXED.replace('Test runner->>NodeTest:', 'Test runner->>End:'))),
  c('pr-diagram/flowchart-end-node', 'block:pr-description', 'The component flowchart uses a lowercase end as a node id', pr(FIXED.replace('tests[(Test files)]', 'end[(Test files)]'))),
  c('pr-diagram/clean-declared-participant', 'clean', 'The participant is declared once with an id and used by id', pr(FIXED)),
  c('pr-diagram/clean-hyphenated-participant', 'clean', 'A participant name with one hyphen inside is valid mermaid', pr(undeclared('node-test'))),
  c('pr-diagram/clean-entity-semicolon', 'clean', 'A semicolon written as the entity #59; in a message is valid mermaid', pr(FIXED.replace('Test runner-->>GitHub Actions: same exit code', 'Test runner-->>GitHub Actions: same exit code #59; nothing more'))),
  c('pr-diagram/clean-end-in-words', 'clean', 'The word end inside a node id, a label and message text is valid mermaid', pr(FIXED.replace('tests[(Test files)]', 'backend[(Test files at the end)]').replace('Test runner-->>GitHub Actions: same exit code', 'Test runner-->>GitHub Actions: same exit code at the end'))),
] satisfies BenchCase[];
