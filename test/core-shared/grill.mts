// Shared fixtures for the core tests: spec check (grill) files: the template and its rows, format problems, earlier items and gap answers, and the brief order (split from core-shared.mts, #580).
import assert from 'node:assert/strict';
import {
  AUTO_ANSWER_NOTE,
  afterGrill,
  earlierGapAnswers,
  earlierGrillItems,
  grillFormatProblems,
  parseGrill,
  renderBrief,
} from '../../factory/lib/core.mts';
import type { Config } from '../../factory/lib/core/config-types.mts';
import type { ParsedGrill } from '../../factory/lib/core/grill-file.mts';
import type { EarlierGapAnswers, EarlierGrillItem, EarlierGrillItems } from '../../factory/lib/core/grill/index.mts';
import type { Lesson } from '../../factory/lib/core/memory/index.mts';
import type { GrillOutcome } from '../../factory/lib/core/routing/index.mts';
import type { HistoryEntry, Job } from '../../factory/lib/core/types.mts';
import { cfg, withoutRecord } from './base.mts';
import { BEYOND, NEW_ROW } from './specs.mts';
import { briefJob, promoLesson, roleLesson } from './briefs.mts';
import type { BriefLesson } from './briefs.mts';

// Shaped like the real spec check files: a bare "None." for questions, gaps citing paths (job 7's grill-2.md), and the template's question.
export const GAPS = '## Gaps the spec writer should close\n- **Gap:** one.\n  **Answer:** do A.\n  **Evidence:** `factory/lib/core.mts` line 3.\n  **Repeats:** no\n  **Needs a human:** no\n- **Gap:** docs.\n  **Answer:** update ``./README.md`` and `factory/DESIGN.md`.\n  **Evidence:** conventional default.\n  **Repeats:** no\n  **Needs a human:** no\n';
export const JOB7 = `# Spec check, round 2: REVISE\n\n## Verdict\nGaps.\n\n## Questions for a human\nNone.\n\n${GAPS}\n## Claims checked\n- The format line \`**Needs a human:** no\` is quoted in a code span.\n`;
export const QUESTION = '## Questions for a human\n1. **Which one?**\n   - Why it matters: cost.\n   - Options: A edit factory/lib/core.mts / B leave it\n   - Recommended: A\n   - Needs a human: yes, scope\n';

// A grill file in the template's shape (job 51's grill rows), with one gap that `body` fills.
/** The parts of a TEMPLATE grill file a test may replace: the title line, the verdict, the questions, the gap's body and the claims. */
export interface TemplateParts {
  title?: string;
  verdict?: string;
  questions?: string;
  body?: string;
  claims?: string;
}
export const TEMPLATE = ({ title = '# Spec check, round 2: ASK', verdict = 'v.', questions = 'None.\n', body = '  **Answer:** edit `src/app.js`.\n  **Repeats:** no\n  **Needs a human:** no\n', claims = 'c.\n' }: TemplateParts = {}): string =>
  `${title}\n\n## Verdict\n${verdict}\n\n## Questions for a human\n${questions}\n## Gaps the spec writer should close\n- **Gap:** g.\n${body}\n## Claims checked\n${claims}`;
export const FILES51: string[] = ['factory/lib/core.mts', '.claude/agents/factory-grill.md', 'src/app.js', 'src/lib/app.mjs', 'README.md', '.github/CODEOWNERS'];
export const grillHeld =(text: string, files: readonly string[] | null = FILES51, c: Config = cfg): string[] => afterGrill({ risk: 'low', pain: 'low', specRound: 1, history: [] }, 'ask', c, parseGrill(text), [], files).held ?? [];
export const answer = (a: string): string => TEMPLATE({ body: `  **Answer:** ${a}\n  **Repeats:** no\n  **Needs a human:** no\n` });
export const marker = (m: string): string => TEMPLATE({ body: `  **Answer:** a.\n  **Repeats:** no\n  **Needs a human:** ${m}\n` });
export const unreadAt = (label: string): string => `the spec check file has content the factory does not read ${label}`;
export const under = (line: string): string => unreadAt(`under "${line}"`);
export const claim = (line: string, heading: string = 'Claims checked'): string => unreadAt(`under "## ${heading}": "${line}"`);
export const NO_MARKER = 'gap 1 has no readable "Needs a human:" marker';
export const DIR = 'gap 1 names a protected path: factory/';
export const NAME = (n: string): string => `gap 1 names a protected file without its folder: ${n}`;
export const ABS = 'gap 1 names an absolute path';
export const TITLE = '# Spec check, round 2: ASK';

// [label, grill text, the held reason it must give (or 'pass'), files, cfg]
/** One row of GRILL_ROWS: label, grill text, the held reason (or 'pass'), the files (null for none, left out for FILES51), and config to lay over the default. */
export type GrillRow = readonly [label: string, text: string, held: string, files?: readonly string[] | null, over?: { approval: Partial<Config['approval']> }];
export const GRILL_ROWS: GrillRow[] = [
  ['S1 missing', TEMPLATE({ body: '  **Answer:** a.\n' }), NO_MARKER],
  ['S1 twice', TEMPLATE({ body: '  **Answer:** a.\n  **Repeats:** no\n  **Needs a human:** no\n  **Repeats:** no\n  **Needs a human:** no\n' }), 'pass'],
  ['S1 stray', marker('no, but ask the owner'), NO_MARKER],
  ['marker any', marker('no'), 'pass'],
  ['marker full stop', marker('No.'), 'pass'],
  ['marker bold value', TEMPLATE({ body: '  **Answer:** a.\n  Needs a human: **no**\n' }), NO_MARKER],
  ['marker blank', marker(''), NO_MARKER],
  ['marker word', marker('nope'), NO_MARKER],
  ['marker continued', TEMPLATE({ body: '  **Answer:** a.\n  **Repeats:** no\n  **Needs a human:** no\n  but check with the owner\n' }), NO_MARKER],
  ['marker yes', marker('yes, scope'), 'gap 1 needs a human: scope'],
  ['marker invisible', marker('n\u200bo'), 'pass'],
  ['marker filler', marker('n\u3164o'), 'pass'],
  ['S2 missing', TEMPLATE({ title: '' }), 'pass'],
  ['S2 twice', TEMPLATE({ title: `${TITLE}\n${TITLE}` }), under(TITLE)],
  ['S2 stray', TEMPLATE({ title: '# Spec check round 2: REVISE' }), under('# Spec check round 2: REVISE')],
  ['round=0', TEMPLATE({ title: '# Spec check, round 0: REVISE' }), under('# Spec check, round 0: REVISE')],
  ['round=max', TEMPLATE({ title: '# Spec check, round 9999: CLEAR' }), 'pass'],
  ['result any', TEMPLATE(), 'pass'],
  ['result lower case', TEMPLATE({ title: '# Spec check, round 2: revise' }), under('# Spec check, round 2: revise')],
  ['result late title', TEMPLATE({ title: `Draft.\n${TITLE}` }), unreadAt('before its first heading')],
  ['result late title, as a heading', TEMPLATE({ title: `Draft.\n${TITLE}` }), under(TITLE)],
  ['result under title', TEMPLATE({ title: `${TITLE}\nShould we drop the production table?` }), under(TITLE)],
  ['result blank under title', TEMPLATE({ title: `${TITLE}\n\n\n` }), 'pass'],
  ['S3 missing', TEMPLATE().replace('## Verdict\nv.\n\n', ''), 'pass'],
  ['S3 twice', TEMPLATE({ claims: 'c.\n\n## Claims checked\nd.\n' }), under('## Claims checked')],
  ['S3 stray', `${TEMPLATE()}\n## Notes\n`, under('## Notes')],
  ['heading any', `${TEMPLATE()}\n${BEYOND(NEW_ROW)}`, 'pass'],
  ['heading indented', TEMPLATE().replace('## Gaps', ' ## Gaps'), under('## Gaps the spec writer should close')],
  ['heading indented, section', TEMPLATE().replace('## Gaps', ' ## Gaps'), 'the spec check file has no "## Gaps the spec writer should close" section'],
  ['heading quoted', TEMPLATE({ claims: 'c.\n> ## Notes\n' }), under('> ## Notes')],
  ['heading no space', TEMPLATE({ claims: 'c.\n##Notes\n' }), under('##Notes')],
  ['heading deeper', TEMPLATE({ claims: 'c.\n### Notes\n' }), under('### Notes')],
  ['heading trailing space', TEMPLATE().replace('## Verdict', '## Verdict '), under('## Verdict')],
  ['heading case', TEMPLATE().replace('## Verdict', '## VERDICT'), under('## VERDICT')],
  ['heading setext dashes', TEMPLATE({ claims: 'Questions\n---------\n' }), under('---------')],
  ['heading setext equals', TEMPLATE({ claims: 'Q\n===\n' }), under('===')],
  ['heading rule after blank', TEMPLATE({ claims: 'c.\n\n---\n' }), 'pass'],
  ['heading hash text', TEMPLATE({ claims: '#43 is related.\n' }), under('#43 is related.')],
  ['S4 missing', TEMPLATE({ claims: '' }), 'pass'],
  ['S4 twice', TEMPLATE({ verdict: 'One sentence.\nAnother sentence.' }), 'pass'],
  ['S4 stray', TEMPLATE({ claims: 'Should we also delete the old jobs?\n' }), claim('Should we also delete the old jobs?')],
  // Lines of the shapes the real grill files use under Verdict and Claims checked (the L8 run read all 422).
  ['claim any', TEMPLATE({ verdict: 'Both answers are in the spec (`a?.b` quoted).', claims: '- `approve` in `factory/lib/core.mts` (about line 277) escalates.\n- Checked: AC4 to AC6 hold; see `**Needs a human:** no`.\n' }), 'pass'],
  ['claim mid question', TEMPLATE({ claims: 'Delete jobs? The spec says no.\n' }), claim('Delete jobs? The spec says no.')],
  ['claim code question', TEMPLATE({ claims: 'It reads `a?.b` here.\n' }), 'pass'],
  ['claim plain label', TEMPLATE({ claims: 'Recommended: delete the old jobs.\n' }), claim('Recommended: delete the old jobs.')],
  ['claim bold label', TEMPLATE({ verdict: 'Fine. **Answer:** yes' }), claim('Fine. **Answer:** yes', 'Verdict')],
  ['claim label in prose', TEMPLATE({ verdict: 'None needs a human: each has an answer.' }), claim('None needs a human: each has an answer.', 'Verdict')],
  ['claim fenced', TEMPLATE({ claims: '```\nx\n```\n' }), claim('x')],
  ['claim full-width question', TEMPLATE({ claims: 'Is it done\uff1f\n' }), claim('Is it done?')],
  ['claim full-width colon', TEMPLATE({ claims: 'Recommended\uff1a drop it.\n' }), claim('Recommended: drop it.')],
  ['claim list item', TEMPLATE({ claims: '- **Claim:** checked. True.\n' }), 'pass'],
  ['S5 missing', TEMPLATE({ body: '  **Repeats:** no\n  **Needs a human:** no\n' }), 'gap 1 has no recommended answer'],
  ['S5 twice', TEMPLATE({ body: '  **Answer:** edit `src/app.js`.\n  **Recommended:** `src/app.js`.\n  **Repeats:** no\n  **Needs a human:** no\n' }), 'pass'],
  ['S5 stray', answer('edit `factory/lib/core.mts`.'), 'gap 1 names a protected path: factory/lib/core.mts'],
  ['answer any', answer('edit `src/app.js`.'), 'pass'],
  ['answer bare name', answer('edit `core.mts`.'), NAME('core.mts')],
  ['answer bare upper', answer('edit CORE.MJS'), 'pass'],
  ['answer bare dotless', answer('edit CODEOWNERS'), NAME('CODEOWNERS')],
  ['answer bare no list', answer('edit `core.mts`.'), 'pass', null],
  ['answer bare unprotected', answer('edit README.md'), 'pass'],
  ['answer drive', answer('C:\\work\\repo\\src\\app.js'), ABS],
  ['answer drive slash', answer('C:/work/src/app.js'), ABS],
  ['answer unc', answer('\\\\server\\share\\app.js'), ABS],
  ['answer rooted protected', answer('/home/me/repo/factory/lib/core.mts'), DIR],
  ['answer prefixed protected', answer('repo/factory/lib/core.mts'), DIR],
  ['answer rooted other', answer('write to /dev/null'), 'pass'],
  ['answer slashes in prose', answer('optional `*`/`_`/backticks'), 'pass'],
  ['answer url', answer('https://example.com/factory/lib/core.mts'), DIR],
  ['answer invisible', answer('`fac\u200btory/lib/core.mts`'), DIR],
  ['answer joiner', answer('fac\u034ftory/lib/core.mts'), DIR],
  ['answer bold path', answer('**factory/lib/core.mts**'), DIR],
  ['answer italic path', answer('*factory/lib/core.mts*'), DIR],
  ['answer upper path', answer('FACTORY/LIB/CORE.MJS'), DIR],
  ['answer partial folder', answer('lib/core.mts'), NAME('core.mts')],
  ['answer agents folder', answer('agents/factory-grill.md'), NAME('factory-grill.md')],
  ['answer name full stop', answer('edit core.mts.'), NAME('core.mts')],
  ['answer dir no list', answer('factory/notes'), DIR, null],
  ['answer clean neighbour', answer('src/lib/app.mjs'), 'pass'],
  ['answer lookalike name', answer('src/mycore.mts or src/core.mts.bak'), 'pass'],
  ['answer lookalike dir', answer('src/oauth/x.js'), 'pass'],
  ['answer option drive', TEMPLATE({ questions: '1. **Which?**\n   - Options: A edit C:\\x\\factory\\lib\\core.mts / B no\n   - Recommended: B\n   - Repeats: no\n   - Needs a human: no\n' }), 'question 1 names an absolute path'],
  ['answer underscore bold path', answer('__factory/lib/core.mts__'), DIR],
  ['answer underscore italic name', answer('_core.mts_'), NAME('core.mts')],
  ['answer underscore italic dir', answer('_factory/notes.md_'), DIR],
  ['answer code-split new file', answer('`factory`/`notes.md`'), DIR],
  ['answer bold-split new file', answer('**factory**/notes.md'), DIR],
  ['answer code-split no list', answer('`factory`/`lib`/`core.mts`'), DIR, null],
  ['answer gap options', TEMPLATE({ body: '  **Answer:** edit `src/app.js`.\n  **Options:** A `factory/lib/core.mts` / B `src/app.js`\n  **Repeats:** no\n  **Needs a human:** no\n' }), DIR],
  ['answer underscore neighbour', answer('src/my_factory/x.js'), 'pass'],
  ['answer dunder file', answer('`__init__.py`'), 'pass'],
  ['answer underscore name', answer('`run_count.mjs`'), NAME('run_count.mjs'), [...FILES51, 'factory/run_count.mjs']],
  ['answer underscore unprotected', answer('src/run_count.js'), 'pass', [...FILES51, 'factory/run_count.mjs']],
  ['answer mid wildcard glob', answer('lib/secret/key.js'), 'gap 1 names a protected path: secret/', null, { approval: { escalatePaths: [...cfg.approval.escalatePaths, 'src/*/secret/**'] } }],
  ['answer lookalike slash', answer('factory\u2215notes.md'), 'pass'],
  // Grill-3's builder notes 1 and 2, taken.
  ['empty dir run, bold', answer('**src/auth2/x.js**'), 'gap 1 names a protected path: src/', null, { approval: { escalatePaths: ['src/auth*/**'] } }],
  ['empty dir run, code-split', answer('`src`/`auth2`/`x.js`'), 'gap 1 names a protected path: src/', null, { approval: { escalatePaths: ['src/auth*/**'] } }],
  ['html code split', answer('<code>factory</code>/notes.md'), DIR, null],
  ['html tag around a path', answer('<span title="factory/notes.md">x</span>'), DIR, null],
];
export const fullWidth = (...codes: number[]): string => `edit ${String.fromCharCode(...codes)}.mts`;

// Job 87: protected-path holds are waived while a human plan review is still ahead.
export const PENDING: Job = { risk: 'low', pain: 'high', specRound: 1, history: [] };
export const NO_PLAN: Job = { ...PENDING, pain: 'low' };
export const PROTECTED = answer('edit `factory/lib/core.mts`.');
export const PROTECTED_HELD: string[] = [NAME('core.mts'), DIR, 'gap 1 names a protected path: factory/lib/core.mts'];
export const AUTO: Pick<GrillOutcome, 'stage' | 'specRound' | 'autoAnswered'> = { stage: 'spec', specRound: 2, autoAnswered: true };
export const grillOn = (job: Job, text: string | Partial<ParsedGrill> | null, files: readonly string[] | null = FILES51, c: Config = cfg): Omit<GrillOutcome, 'record'> => withoutRecord(afterGrill(job, 'ask', c, typeof text === 'string' ? parseGrill(text) : text, [], files));
export const notes = (k: number): HistoryEntry[] => Array.from({ length: k }, () => ({ stage: 'spec', note: AUTO_ANSWER_NOTE }));
export const CAP = 'the factory has already accepted recommendations 2 time(s) on this job (maxAutoAnswers is 2)';

// ---------------------------------------------------------------- grill format problems (#93)

// The spec check template filled in: a Probes beyond table and the closing RESULT line (job 93's CLEAN).
export const CLEAN_GRILL = '# Spec check, round 1: REVISE\n\n## Verdict\nOne gap, settled by the code.\n\n## Questions for a human\nNone.\n\n'
  + '## Gaps the spec writer should close\n- **Gap:** what an empty list returns.\n  **Answer:** return null.\n  **Repeats:** no\n  **Needs a human:** no\n\n'
  + '## Claims checked\nThe claim about `src/app.js` holds.\n\n## Probes beyond the spec\n\n| Probe | Input | Expected |\n|---|---|---|\n'
  + '| list empty | `first([])` | pass |\n\nRESULT: result=revise summary="one gap"\n';
export const CLAIM_LINE = 'The claim about `src/app.js` holds.\n';
export const GAPS_SECTION = '## Gaps the spec writer should close\n- **Gap:** what an empty list returns.\n  **Answer:** return null.\n  **Repeats:** no\n  **Needs a human:** no\n';
export const MARKER_LINE = '  **Needs a human:** no\n';
export const RESULT_LINE = 'RESULT: result=revise summary="one gap"\n';
export const QUESTIONS = '## Questions for a human\nNone.\n';
export const swap = (from: string, to: string, text: string = CLEAN_GRILL): string => {
  assert.ok(text.includes(from), `fixture has ${JSON.stringify(from)}`);
  return text.replace(from, to);
};
export const formatOf = (text: string): string[] => grillFormatProblems(parseGrill(text));
export const NO_Q = 'the spec check file has no "## Questions for a human" section';
export const NO_G = 'the spec check file has no "## Gaps the spec writer should close" section';
export const UNCLAIMED = (n: number): string => `the spec check file has ${n} line(s) in its questions or gaps that are not part of an item or a bare "None."`;
export const STRAY = (n: number): string => `the spec check file has ${n} "Needs a human:" marker(s) outside the questions and gaps it can read`;
export const TWO = (name: string): string => `the spec check file has 2 "## ${name}" sections`;
export const FENCE = 'the spec check file has a code fence that never closes';
export const UNREADABLE_CLAIM = 'Accepted limit, not a gap: old jobs keep their files.';
export const UNREADABLE_GRILL = swap(CLAIM_LINE, `${UNREADABLE_CLAIM}\n`);
export const AFTER_ITEM = (line: string): string => swap(MARKER_LINE, `${MARKER_LINE}\n${line}\n`);

// [label, grill text, the exact problems]: AC2's kinds, one per row, on a real file.
export const FORMAT_HOLDS: [label: string, text: string, problems: string[]][] = [
  ['S1 missing', swap(`${QUESTIONS}\n`, ''), [NO_Q]],
  ['S2 twice', swap(GAPS_SECTION, `${GAPS_SECTION}\n## Gaps the spec writer should close\nNone.\n`), [TWO('Gaps the spec writer should close')]],
  ['gap section-copy', swap(GAPS_SECTION, `${GAPS_SECTION}\n${GAPS_SECTION}`), [TWO('Gaps the spec writer should close'), STRAY(1)]],
  ['claim verdict-heading-gone', swap('## Verdict\n', ''), [unreadAt('under "# Spec check, round 1: REVISE"')]],
  ['claim claims-heading-gone', swap('## Claims checked\n', ''), [UNCLAIMED(1)]],
  ['S4 stray', UNREADABLE_GRILL, [claim(UNREADABLE_CLAIM)]],
  ['claim evidence', swap(CLAIM_LINE, 'Evidence: the code agrees.\n'), [claim('Evidence: the code agrees.')]],
  ['S8 stray', AFTER_ITEM('**Needs a human:** no'), [UNCLAIMED(1), STRAY(1)]],
  ['S7 stray', swap(MARKER_LINE, `${MARKER_LINE}  ~~~\n  x\n`), [FENCE]],
  ['nothing but a word', 'checked\n', [NO_Q, NO_G, unreadAt('before its first heading')]],
];

// Not format problems: each is CLEAN with one change (AC4), and content holds stay with afterGrill.
export const FORMAT_PASSES: [label: string, text: string][] = [
  ['S7 missing', CLEAN_GRILL],
  ['S3 missing', swap('# Spec check, round 1: REVISE\n\n', '')],
  ['claim verdict-section-gone', swap('## Verdict\nOne gap, settled by the code.\n\n', '')],
  ['claim claims-section-gone', swap(`## Claims checked\n${CLAIM_LINE}\n`, '')],
  ['S4 missing', swap(CLAIM_LINE, '')],
  ['claim any', swap(CLAIM_LINE, 'Accepted limit (not a gap): old jobs keep their files.\n')],
  ['claim colon-word', swap(CLAIM_LINE, 'Note: the claim holds.\n')],
  ['claim code', swap(CLAIM_LINE, '`a?b` is matched as text.\n')],
  ['marker any', swap(MARKER_LINE, '  **Needs a human:** yes, scope\n')],
  ['S8 missing', swap(MARKER_LINE, '')],
  ['answer missing', swap('  **Answer:** return null.\n', '')],
  ['answer protected', swap('return null.', 'edit `factory/lib/core.mts`.')],
  ['answer absolute', swap('return null.', 'edit `C:\\work\\x.js`.')],
  ['gap empty-section', swap(GAPS_SECTION, '## Gaps the spec writer should close\n')],
];

// The rest of the spec's Boundary probes table: pass means no format problem, hold means at least one.
export const FORMAT_PROBES: [label: string, text: string, expected: 'pass' | 'hold'][] = [
  ['S1 twice', swap(QUESTIONS, `${QUESTIONS}${QUESTIONS}`), 'hold'],
  ['S1 stray', swap('## Questions for a human\n', '## Questions for a human \n'), 'hold'],
  ['round crlf', CLEAN_GRILL.replace(/\n/g, '\r\n'), 'pass'],
  ['S2 missing', swap(`${GAPS_SECTION}\n`, ''), 'hold'],
  ['S2 stray', swap('## Gaps the spec writer should close\n', '### Gaps the spec writer should close\n'), 'hold'],
  ['S3 twice', swap('# Spec check, round 1: REVISE\n', '# Spec check, round 1: REVISE\n# Spec check, round 1: REVISE\n'), 'hold'],
  ['S3 stray', `Notes first.\n${CLEAN_GRILL}`, 'hold'],
  ['round bom', `\uFEFF${CLEAN_GRILL}`, 'pass'],
  ['round=0', swap('round 1: REVISE', 'round 0: REVISE'), 'hold'],
  ['round=max', swap('round 1: REVISE', 'round 9999: REVISE'), 'pass'],
  ['verdict any', swap('round 1: REVISE', 'round 1: ASK'), 'pass'],
  ['verdict lower', swap('round 1: REVISE', 'round 1: revise'), 'hold'],
  ['S4 twice', swap(CLAIM_LINE, `${CLAIM_LINE}Another claim holds.\n`), 'pass'],
  ['claim question', swap(CLAIM_LINE, 'Should we also delete the old jobs?\n'), 'hold'],
  ['claim verdict', swap('One gap, settled by the code.', '**Recommended:** revise.'), 'hold'],
  ['claim midsentence', swap(CLAIM_LINE, 'This is no real gap: it holds.\n'), 'hold'],
  ['claim url', swap(CLAIM_LINE, 'See https://example.com/a?b for it.\n'), 'hold'],
  ['S5 missing', swap(RESULT_LINE, ''), 'pass'],
  ['S5 twice', swap(RESULT_LINE, `${RESULT_LINE}${RESULT_LINE}`), 'hold'],
  ['S5 stray', swap(RESULT_LINE, `${RESULT_LINE}Done.\n`), 'hold'],
  ['summary trailing', swap(RESULT_LINE, 'RESULT: result=revise summary="one gap" \n'), 'hold'],
  ['result under-claims', CLEAN_GRILL.slice(0, CLEAN_GRILL.indexOf('## Probes beyond the spec')) + RESULT_LINE + RESULT_LINE, 'pass'],
  ['result any', swap('result=revise', 'result=ask'), 'pass'],
  ['result other', swap('result=revise', 'result=maybe'), 'hold'],
  ['summary any', swap('summary="one gap"', 'summary=""'), 'pass'],
  ['summary marker', swap('summary="one gap"', 'summary="Needs a human: no"'), 'hold'],
  ['S6 missing', swap(GAPS_SECTION, '## Gaps the spec writer should close\nNone.\n'), 'pass'],
  ['S6 twice', swap(GAPS_SECTION, `${GAPS_SECTION}- **Gap:** a second.\n  **Answer:** a.\n  **Repeats:** no\n  **Needs a human:** no\n`), 'pass'],
  ['S6 stray', AFTER_ITEM('Also check the docs.'), 'hold'],
  ['gap any', swap('what an empty list returns.', 'anything at all'), 'pass'],
  ['S7 twice', swap(MARKER_LINE, `${MARKER_LINE}  ~~~\n  x\n  ~~~\n`), 'pass'],
  ['S8 twice', swap(MARKER_LINE, `${MARKER_LINE}  **Needs a human:** yes, scope\n`), 'pass'],
  ['marker loose', swap(MARKER_LINE, '  **Needs a human:** no, but ask the owner\n'), 'pass'],
];

export const LOOP_SPEC = '# Spec\n\n## Goal\nDo a thing.\n\n## Acceptance criteria\n- [ ] AC1: it works.\n';
export const loopGrill = (result: string, items: string): ParsedGrill => parseGrill(TEMPLATE({ title: `# Spec check, round 2: ${result.toUpperCase()}`, body: items }));
export const gapMarked = (repeats: string, human: string = 'no'): string => `  **Answer:** a.\n  **Repeats:** ${repeats}\n  **Needs a human:** ${human}\n`;

// Earlier spec check items (#252): every item of an earlier round that still counts, under an id the factory makes,
// quoted in the round 2+ spec check brief.
export const GRILL1_LINES: string[] = [
  '# Spec check, round 1: REVISE', '', '## Verdict', 'The spec leaves two cases open.', '',
  '## Questions for a human', '- **Question:** which name?', '  **Recommended:** keep it.', '  **Repeats:** no', '  **Needs a human:** no', '',
  '## Gaps the spec writer should close', '- **Gap:** the empty case.', '  **Answer:** return [].', '  **Repeats:** no', '  **Needs a human:** no',
  '- **Gap:** the error message.', '  **Answer:** name the file.', '  **Repeats:** no', '  **Needs a human:** no', '',
  '## Claims checked', 'The reader never throws.',
];
export const grillText = (lines: readonly string[]): string => lines.map((l) => `${l}\n`).join('');
// GRILL1 with `edit` applied to a copy of its lines (indexes are line numbers minus one).
export const editGrill1 = (edit: (lines: string[]) => void): string => {
  const lines = [...GRILL1_LINES];
  edit(lines);
  return grillText(lines);
};
export const GRILL1 = grillText(GRILL1_LINES);
export const FENCE3 = '`'.repeat(3);
export const SEE_Q = editGrill1((l) => { l[6] = (l[6] ?? '').replace('which name?', 'which name, see Q1.9?'); });
export const HOSTILE_A = editGrill1((l) => l.splice(13, 0, `  ${FENCE3}`, '## Verdict', '---', `  ${FENCE3}`));
export const HOSTILE_B = editGrill1((l) => l.splice(13, 0, `  ${FENCE3}`));
export const QUOTE_Q = '- **Question:** which name?\n  **Recommended:** keep it.\n  **Repeats:** no\n  **Needs a human:** no';
export const QUOTE_G1 = '- **Gap:** the empty case.\n  **Answer:** return [].\n  **Repeats:** no\n  **Needs a human:** no';
export const QUOTE_G2 = '- **Gap:** the error message.\n  **Answer:** name the file.\n  **Repeats:** no\n  **Needs a human:** no';
export const J2 = { specRound: 2, specSignatures: [{ round: 1 }] } satisfies Job;
export const J3 = { ...briefJob, specRound: 3, specSignatures: [{ round: 1 }, { round: 2 }] } satisfies Job;
export const idsOf = (texts: unknown): (string | null)[] => earlierGrillItems(J2, texts).items.map((i) => i.id);
export const grillBrief = (earlier: unknown, role: string | null = 'grill', job: Job = J3): string => renderBrief(job, [], cfg, [], role, earlier);
export const g11 = (): EarlierGrillItem => {
  const item = earlierGrillItems(J2, { 1: GRILL1 }).items[1];
  assert.ok(item, 'GRILL1 has a second item');
  return item;
};

// The `## ` lines outside any fence, read with CommonMark's backtick fence rules.
export function headingsOutsideFences(text: string): string[] {
  const headings: string[] = [];
  let open = 0;
  for (const line of text.split('\n')) {
    if (open) {
      const close = line.match(/^ {0,3}(`{3,})$/);
      if (close && (close[1] ?? '').length >= open) open = 0;
      continue;
    }
    const opener = line.match(/^ {0,3}(`{3,})/);
    if (opener) open = (opener[1] ?? '').length;
    else if (line.startsWith('## ')) headings.push(line);
  }
  return headings;
}

// ---------------------------------------------------------------- the spec check answers every earlier item (#253)

export const EG_R1 = '# Spec check, round 1: REVISE\n\n## Verdict\nOne gap.\n\n## Questions for a human\nNone.\n\n'
  + '## Gaps the spec writer should close\n- **Gap:** what an empty list returns.\n  **Answer:** return null.\n  **Needs a human:** no\n\n'
  + '## Claims checked\nThe claim about `src/app.js` holds.\n';
export const EG_R1_QG = EG_R1.replace('## Questions for a human\nNone.\n', '## Questions for a human\n1. **Which row comes first?**\n   - Recommended: the oldest.\n   - Needs a human: no\n');
export const EG_ROW = '| G1.1 | yes | AC1 now says an empty list gives null |';
export const EG_SECTION = `## Earlier gaps\n| Gap | Closed | Where |\n|---|---|---|\n${EG_ROW}\n\n`;
export const EG_R2 = '# Spec check, round 2: REVISE\n\n## Verdict\nOne new gap.\n\n' + EG_SECTION + '## Questions for a human\nNone.\n\n'
  + '## Gaps the spec writer should close\n- **Gap:** what a list of one returns.\n  **Answer:** its only row.\n  **Needs a human:** no\n\n'
  + '## Claims checked\nThe claim about `src/app.js` holds.\n';
export const EARLIER_G: EarlierGrillItems = earlierGrillItems(J2, { 1: EG_R1 });
export const EARLIER_QG: EarlierGrillItems = earlierGrillItems(J2, { 1: EG_R1_QG });
export const EARLIER_UNREAD: EarlierGrillItems = earlierGrillItems(J2, {});
export const EARLIER_NONE: EarlierGrillItems = earlierGrillItems({ specRound: 1, specSignatures: [] }, {});

export const answers = (text: unknown, over: Record<string, unknown> = {}): EarlierGapAnswers => earlierGapAnswers({ text, file: 'grill-2.md', result: 'revise', earlier: EARLIER_G, ...over });
// EG_R2 with its "## Earlier gaps" section replaced by `section` (which brings its own trailing blank line).
export const egWith = (section: string): string => EG_R2.replace(EG_SECTION, section);
export const egBody = (...lines: string[]): string => egWith(`${lines.join('\n')}\n\n`);
export const egRows = (...rows: string[]): string => egBody('## Earlier gaps', '| Gap | Closed | Where |', '|---|---|---|', ...rows);
export const NO_ROW = '| G1.1 | no | |';
export const gapAs = (cell: string): string => egRows(`| ${cell} | yes | AC1 |`);

// ---------------------------------------------------------------- brief order: what stays the same in a job comes first (#281)

export const ORDER_JOB = briefJob satisfies Job;
export const ORDER_WAITING: Lesson = promoLesson({ agents: ['all'] });
export const ORDER_LESSONS: BriefLesson[] = [ORDER_WAITING, roleLesson('L2', ['all'])];
export const ORDER_CHARTER: string[] = ['PRODUCT.md'];
/** The earlier items fixture of the brief-order tests: each item only with the fields renderBrief quotes. */
export type OrderEarlier = { rounds: number[]; items: Pick<EarlierGrillItem, 'id' | 'round' | 'section' | 'n' | 'quote'>[]; unreadable: number[] };
export const ORDER_EARLIER: OrderEarlier = { rounds: [1], items: [{ id: 'G1.1', round: 1, section: 'gap', n: 1, quote: QUOTE_G1 }], unreadable: [] };
export const orderBrief = (lessons: readonly unknown[], role: string | null, earlier: unknown = null, scope: unknown = null): string => renderBrief(ORDER_JOB, lessons, cfg, ORDER_CHARTER, role, earlier, scope);
