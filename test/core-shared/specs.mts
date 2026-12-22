// Shared fixtures for the core tests: spec, build note and review texts: build evidence, boundary probes, blank code, docs that change, spec scope and substance (split from core-shared.mts, #580).
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  afterGrill,
  checkBuildNote,
  decideSpecScope,
  mergeConfig,
  missingDocImpact,
  missingIoTrace,
  planCallers,
} from '../../factory/lib/core.mts';
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { BuildNoteCheck, SpecScope } from '../../factory/lib/core/grill/index.mts';
import type { SpecRecord } from '../../factory/lib/core/routing/index.mts';
import type { PlanCaller, Probe, SectionChange, TouchedSection } from '../../factory/lib/core/spec/index.mts';
import type { Job } from '../../factory/lib/core/types.mts';
import { REVIEW_LINES } from '../eval-fixtures.mts';
import { wholeConfig } from './base.mts';

export const at = (f: string | number, n: string | number, k: number = 1): string => `Line ${f} (mermaid block ${k}, line ${n}): `;
export const FILES: string[] = ['test/a.test.mjs', 'README.md', 'factory/lib/core.mts', 'docs/guide.md'];
export const note = (...lines: string[]): string => `# Build, round 1\n\n## Acceptance criteria\n${lines.join('\n')}\n`;
export const evidenceOf = (spec: unknown, text: unknown, files: readonly string[] = FILES): BuildNoteCheck => checkBuildNote({ spec, note: text, files, round: 1 });
export const rules = (r: { problems: readonly Probe[] }): string[] => r.problems.map((p) => p.rule);
export const statuses = (r: Pick<BuildNoteCheck, 'rows'>): string[] => r.rows.map((x) => `${x.id}:${x.status}`);
export const criteria = (spec: unknown): string[] => evidenceOf(spec, note()).rows.map((x) => x.id);

export const REVIEW = '# Code review, round 1: PASS\n\n## What I checked\n- the diff and the tests\n\nRESULT: verdict=pass summary="fine"\n';

// ---------------------------------------------------------------- boundary probes (lesson L10, job 48)
// Labels name the rows of job 48's own Boundary probes table; each row is one case.

export const S1 = '- S1: `Tests: <run:n> run, <passed:n> passed`';
export const R1 = '- R1: `passed <= run`';
export const S1_ROWS: string[] = ['S1 missing', 'S1 twice', 'S1 stray', 'run=0', 'run=max', 'passed=0', 'passed=max'];
export const probesSpec = (decls: readonly string[] = [S1], rows: readonly string[] = S1_ROWS, after: string = ''): string => ['# Spec', '', '## Plan', 'Change `afterGrill`.', '', '## Boundary probes', '', ...decls, '',
  '| Probe | Input | Expected |', '|---|---|---|', ...rows.map((r, i) => (r.startsWith('|') ? r : `| ${r} | input ${i} | hold |`)), after].join('\n');
export const BEYOND = (...rows: string[]): string => `## Probes beyond the spec\n\n| Probe | Input | Expected |\n|---|---|---|\n${rows.join('\n')}\n`;
export const NEW_ROW = '| run=-1 | Tests: -1 run | hold |';
export const CORE = 'factory/lib/core.mts';
export const gd = (path: string, lines: readonly string[], { from = path, header = '@@ -1 +1 @@' }: { from?: string; header?: string } = {}): string => [`diff --git a/${from} b/${path}`, `--- a/${from}`, `+++ b/${path}`, header, ...lines, ''].join('\n');
export const md = (...lines: string[]): string => lines.join('\n');
export const PLAN = md('## Plan', '1. Add a check to `tryMerge`.');
export const trace = (spec: unknown, c?: unknown): string[] => rules(missingIoTrace(spec, c));

// (Written out, not mapped from the codes, so each name is a string and not possibly undefined.)
export const [CR_CHAR, LS_CHAR, PS_CHAR] = [String.fromCharCode(0x0d), String.fromCharCode(0x2028), String.fromCharCode(0x2029)];
export const BT = '`';
export const BLANK_CODE_TOKENS: string[] = [BT, BT.repeat(2), 'a', '<!--', '-->', CR_CHAR, LS_CHAR, PS_CHAR];
/** Every sequence of 0 to 5 tokens from BLANK_CODE_TOKENS: 37,449 of them. */
export function blankCodeSequences(): string[] {
  let level = [''];
  const all = [''];
  for (let n = 1; n <= 5; n++) {
    level = level.flatMap((s) => BLANK_CODE_TOKENS.map((t) => s + t));
    all.push(...level);
  }
  return all;
}
export const BACKSLASH = String.fromCharCode(92);

// ---------------------------------------------------------------- Docs that change (lesson L51, job 215)
// Fixture D of job 215's spec, one array entry per line; labels name the criterion or the Boundary probes row.

export const D_LINES: string[] = [
  '# Spec: fixture',
  '',
  '## Acceptance criteria',
  '- [ ] AC1: spec-done refuses more.',
  '',
  '## Plan',
  "1. Change `commands['spec-done']` in `factory/bin/job.mjs`.",
  '',
  '## Docs that change',
  '',
  '| Name | Where | New text |',
  '|---|---|---|',
  '| `spec-done` | search | `grep -rn "spec-done" README.md docs .claude` |',
  '| `spec-done` | `.claude/skills/factory/SKILL.md` | step 4 names the new check |',
];
// Where D's Plan, section heading, header, separator and rows sit in D_LINES (lines 6, 9, 11, 12, 13 and 14).
export const [DL_PLAN, DL_HEADING, DL_HEADER, DL_SEPARATOR, DL_R13, DL_R14] = [5, 8, 10, 11, 12, 13];
export const DA: { probes: { docAnchors: string[] } } = { probes: { docAnchors: ['job.mjs', 'decideLoopStall', 'decideFastLane'] } };
/** D after `change` edits a copy of its lines in place. */
export const dWith = (change: (lines: string[]) => void): string => { const lines = [...D_LINES]; change(lines); return md(...lines); };
export const D0 = dWith((l) => l.splice(DL_HEADING));
export const docImpact = (spec: unknown, cfg: unknown = DA): string[] => rules(missingDocImpact(spec, cfg));
export const callers = (spec: unknown, sources: unknown, anchors: readonly string[] = ['decideSkip']): PlanCaller[] => planCallers({ spec, sources }, anchors);

export const NOTE_KINDS: string[] = ['build-note-missing', 'criteria-section-missing', 'criterion-unaccounted', 'cited-file-missing', 'no-evidence', 'unknown-criterion', 'probes-beyond-missing'];
// The three write-time refusal sources (#241): AC2 to AC4 and every row of its Boundary probes, as
// [label, source, facts, expected items]. AC6 round-trips every item these give.
export const P: Probe = { rule: 'x', message: 'm' };

// ---------------------------------------------------------------- the round 2+ spec check's scope (#254)

export const SCOPE_PREV = '# Spec: Fixture\n\n## Goal\nMake the widget.\n\n## Acceptance criteria\n- [ ] AC1: the widget exists.\n- [ ] AC2: the widget is blue.\n\n## Plan\n1. Build it (AC1, AC2).\n\n## Notes\nMentions `widget.mjs` only.\n';
export const SCOPE_CUR = SCOPE_PREV.replace('is blue.', 'is red.');
export const SCOPE_EDGE = SCOPE_CUR.replace('Make the widget.', 'Make the gadget.').replace('the widget exists', 'the gadget exists').replace('`widget.mjs`', '`gadget.mjs`');
export const SCOPE_PAST = SCOPE_EDGE.replace('# Spec: Fixture', '# Spec: Fixture 2');
export const SCOPE_JOB = {
  stage: 'grill',
  specRound: 2,
  history: [
    { stage: 'intake', at: '2026-01-01T00:00:00.000Z' },
    { stage: 'spec', at: '2026-01-01T00:30:00.000Z' },
    { stage: 'grill', at: '2026-01-01T01:00:00.000Z' },
    { stage: 'spec', at: '2026-01-01T02:00:00.000Z', note: 'spec has gaps: see grill-1.md' },
    { stage: 'grill', at: '2026-01-01T03:00:00.000Z' },
  ],
  mistakes: [{ stage: 'spec', kind: 'spec-gap', detail: 'grill-1.md', round: 1, at: '2026-01-01T01:30:00.000Z' }],
} satisfies Job;
export const SCOPE_INPUT = { job: SCOPE_JOB, previous: SCOPE_PREV, current: SCOPE_CUR, designBefore: null, designNow: null };
export const SCOPE_BASE: SpecScope = {
  round: 2, since: 1, read: 'sections', reasons: [],
  fraction: { unmatched: 1, larger: 10 }, threshold: 0.4,
  changed: [{ key: '## Acceptance criteria', status: 'changed', added: 1, removed: 1 }],
  touched: [{ key: '## Plan', by: ['ac2'] }],
};
export const REP_PREV = SCOPE_PREV.replace('Mentions `widget.mjs` only.', 'X AC1.');
export const REP_CUR = SCOPE_PREV.replace('Mentions `widget.mjs` only.', 'X AC1.\nY AC3.\nX AC1.');
export const SUB_PREV = '# Spec\n\n## AC7 cases\nText.\n\n## Plan\nCovers AC7.\n';
export const SUB_CUR = '# Spec\n\n## AC7 cases\nText.\n\n### Sub\nOne.\n\n## Plan\nCovers AC7.\n';
export const DUP_PREV = SCOPE_PREV + '\n### Sub\nOne.\n';
export const DUP_CUR = SCOPE_CUR + '\n### Sub\nOne.\n\n## Notes > ### Sub\nTwo.\n';
export const CASE_CUR = '### Case\nOne.\n\n## (before the first heading) > ### Case\nTwo.\n';
export const FORGED = SCOPE_CUR + '\n## (before the first heading)\nForged.\n';
export const PREV_MIX = SCOPE_PREV.replace('Mentions `widget.mjs` only.', 'Mentions aa, bb, cc, dd, ee and AC2.');
export const CUR_MIX = PREV_MIX.replace('- [ ] AC2: the widget is blue.', '- [ ] AC2: red `aa` ``bb`` ```cc``` ``dd` ee`.');
export const AC_CHANGED: SectionChange = { key: '## Acceptance criteria', status: 'changed', added: 1, removed: 1 };
export const PLAN_AC2: TouchedSection = { key: '## Plan', by: ['ac2'] };
export const withNotes = (text: string, line: string): string => text.replace('Mentions `widget.mjs` only.', line);
export const atEndOfNotes = (text: string, lines: string): string => text.replace('Mentions `widget.mjs` only.\n', `Mentions \`widget.mjs\` only.\n${lines}`);
export const changedOf = (key: string, status: SectionChange['status'], added: number, removed: number): SectionChange => ({ key, status, added, removed });
export const scopeOf = (change: Record<string, unknown>, cfg?: unknown): SpecScope | null => decideSpecScope({ ...SCOPE_INPUT, ...change }, cfg);
export const rulesOf = (scope: SpecScope): string[] => scope.reasons.map((r) => r.rule);
export const detailOf = (scope: SpecScope, rule: string): string | undefined => scope.reasons.find((r) => r.rule === rule)?.detail;
// `fullReadAbove` is unknown: the tests give damaged values too, which decideSpecScope reports under the config rule.
export const thresholdCfg = (fullReadAbove: unknown): Config => wholeConfig(mergeConfig(DEFAULT_CONFIG, { grill: { fullReadAbove } }));
export const throwingOn = (name: string): object => Object.defineProperty({}, name, { get() { throw new Error('boom'); }, enumerable: true });

// ---------------------------------------------------------------- spec substance and the reworded stall rule (#246)

// Fixtures are built from lines, so no escape sequence is written (lesson L37).
export const LF = String.fromCharCode(10);
export const CR = String.fromCharCode(13);
export const TAB = String.fromCharCode(9);
export const NBSP = String.fromCharCode(0xa0);
export const specOf = (lines: readonly string[]): string => `${lines.join(LF)}${LF}`;
/** `text` with `from` replaced by `to`; fails when `from` is not there, so a fixture edit never passes silently. */
export const edited = (text: string, from: string, to: string): string => {
  assert.ok(text.includes(from), `fixture edit: ${JSON.stringify(from)} is not in the text`);
  return text.replace(from, to);
};

export const S_GOAL = 'Return the first row of a list, or null when it is empty.';
export const S_AC1 = '- [ ] AC1: `first([])` returns `null`.';
export const S_AC2 = '- [ ] AC2: `first([3, 4])` returns 3, and the file `src/First.mjs` exports it.';
export const S_AC2_MORE = '  It never reads past the first row.';
export const S_AC3 = '- [ ] AC3: when the list holds "null", it returns "null".';
export const S_ROW_S1 = '| S1 missing | `first()` | hold |';
export const S_ROW_LIST = '| list any | `first([0])` | pass |';
export const S_DEC_EMPTY = '| Empty list | `null` | throw |';
export const S_DEC_FILE = '| Missing file | exit 2 | exit 1 |';
export const S_STEP1 = '1. Write the tests for AC2 in `test/first.test.mjs`.';
export const S_STEP2 = '2. Write `src/First.mjs`.';
export const S_PROBES_HEAD = '| Probe | Input | Expected |';
export const S_PLAN: string[] = ['## Plan', S_STEP1, S_STEP2, ''];
export const S_FENCE: string[] = ['~~~sh', 'node --test', '~~~'];

export const SPEC_BASE = specOf([
  '# Spec: First row', '',
  '## Goal', S_GOAL, '',
  '## Decisions that are hard to reverse', '| Decision | Chosen | Rejected |', '|---|---|---|', S_DEC_EMPTY, S_DEC_FILE, '',
  '## Acceptance criteria', S_AC1, S_AC2, S_AC2_MORE, S_AC3, '',
  '## Boundary probes', '- S1: `first(<list>)`', '', S_PROBES_HEAD, '|---|---|---|', S_ROW_S1, S_ROW_LIST, '',
  ...S_PLAN,
  '## Assumptions', 'The tests run with:', '', ...S_FENCE,
]);
export const SPEC_REWORDED = specOf([
  '# SPEC: first row', '',
  '## Goal', 'Return the FIRST row of a list; or null', 'when it is empty!', '',
  '## Decisions that are hard to reverse', '| Decision | Chosen | Rejected |', '|:--|:--|:--|', S_DEC_FILE, '| empty list | `null` | Throw |', '',
  '## Acceptance Criteria', '- [x] AC2: `first([3, 4])` Returns 3; and the file `src/First.mjs` exports it.', S_AC2_MORE,
  '- [ ] **AC1**: when the list holds "null", it returns "null"', '* AC3 - `first([])` returns `null`.', '',
  '## Boundary probes', '- S1: `first(<list>)`', '', S_PROBES_HEAD, '|---|---|---|', '| list any | `first([0])` | Pass |', S_ROW_S1, '',
  '## Plan', '1) Write the tests for AC2 in `test/first.test.mjs`.', '2) Write `src/First.mjs`.', '',
  '## Assumptions', 'The tests run with:', '', ...S_FENCE,
]);

export const firstRecord = (spec: unknown): SpecRecord | undefined => afterGrill({ specRound: 1, specSignatures: [] }, 'revise', DEFAULT_CONFIG, null, [], null, spec, []).record;

export const reviewWith = (change: (lines: string[]) => void): string => { const l = [...REVIEW_LINES]; change(l); return l.join('\n'); };

// Each Boundary probes row of #158: [label, change to REVIEW_LINES, caught, findings].
export const BS = String.fromCharCode(92);
export const at8 = (where: string): ((lines: string[]) => void) => (l) => { l[7] = where; };
