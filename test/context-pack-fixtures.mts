// The context pack fixtures (#282) that the core tests and the job tests (test/job-*.test.mts) share: a source, a spec naming it,
// and the whole context.md contextPack gives for them. Each whole text ends with one line feed.

export const lf = (...lines: string[]): string => `${lines.join('\n')}\n`;

export const FX_SRC = lf('// Says hello.', 'export function greet(name) {', "  return 'hi ' + name;", '}', '', 'export function main() {', "  return greet('x');", '}');

export const FX_SPEC = lf('# Spec', '', '## Plan', '', '1. Change `greet` in `src/flow.mjs`; `nowhere` stays.', '', '## Acceptance criteria',
  '- [ ] AC1: the file exists.', '', '## Self-check', '', '| Criterion | Traced through | Excludes |', '|---|---|---|', '| AC1 | `a.txt` | none |',
  '', '## Decision tables', '', '| Table | Throws | Overlap |', '|---|---|---|', '| none | the tests classify nothing | does not apply |');

export const PACK_BUILT = "Built by `job.mjs spec-done` from spec.md and the job's worktree when the spec was accepted. This is not the repository's CONTEXT.md charter. It holds only what the spec names in inline code: look in the worktree for anything else, and for everything under Not found and Left out.";
export const PACK_NOT_FOUND = 'Named in the spec, but neither declared at column 0 with `function`, `class`, `const`, `let` or `var` (or assigned as `a.b =`) in a JavaScript or TypeScript source, nor a tracked file (it may be a type, a config key, a property, a local name or a typo):';
export const CAP_LINE = 'Size cap: 40000 bytes (`contextPack.maxBytes`).';
export const DEFAULT_CAP_LINE = 'Size cap: 40000 bytes (the default: `contextPack.maxBytes` is not a whole number of 0 or more).';

/** The pack's first lines, up to and including its Size cap line. */
export const packHeader = (cap = CAP_LINE): string[] => ['# Context pack', '', PACK_BUILT, '', cap];

export const FX_PACK = lf(...packHeader(), '', '## I/O trace', '', 'The spec has no I/O trace.', '', '## Definitions', '',
  '### `greet` (src/flow.mjs:2)', '', '```', '// Says hello.', 'export function greet(name) {', "  return 'hi ' + name;", '}', '```', '',
  '## Callers', '', '### Callers of `greet`', '', "- src/flow.mjs:7 in `main`: return greet('x');", '', '## Files', '', '- `src/flow.mjs`', '',
  '## Not found', '', PACK_NOT_FOUND, '', '- `nowhere`', '- `a.txt`');

export const emptyPack = (cap = CAP_LINE): string => lf(...packHeader(cap), '', '## I/O trace', '', 'The spec has no I/O trace.', '', '## Definitions', '', 'None.', '',
  '## Callers', '', 'None.', '', '## Files', '', 'None.', '', '## Not found', '', 'None.');
export const EMPTY_PACK = emptyPack();
