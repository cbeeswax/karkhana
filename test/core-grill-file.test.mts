// Tests of factory/lib/core/grill-file.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  afterGrill,
  earlierGrillItems,
  grillFormatProblems,
  grillItemId,
  mergeConfig,
  parseGrill,
} from '../factory/lib/core.mts';
import {
  ABS,
  AUTO,
  BEYOND,
  CAP,
  DIR,
  EARLIER_NONE,
  EARLIER_QG,
  EARLIER_UNREAD,
  EG_R1,
  EG_R2,
  EG_ROW,
  EG_SECTION,
  FENCE3,
  FILES51,
  FORMAT_HOLDS,
  FORMAT_PASSES,
  FORMAT_PROBES,
  GAPS,
  GRILL1,
  HOSTILE_A,
  HOSTILE_B,
  J2,
  JOB7,
  LOOP_SPEC,
  MAX,
  NAME,
  NEW_ROW,
  NO_G,
  NO_PLAN,
  NO_Q,
  NO_ROW,
  PENDING,
  PROTECTED,
  PROTECTED_HELD,
  QUESTION,
  QUOTE_G1,
  QUOTE_G2,
  QUOTE_Q,
  SEE_Q,
  TEMPLATE,
  ZWSP,
  answer,
  answers,
  blankCodeSequences,
  cfg,
  crlf,
  editGrill1,
  egBody,
  egRows,
  egWith,
  formatOf,
  gapAs,
  gapMarked,
  grillHeld,
  grillOn,
  idsOf,
  loopGrill,
  marker,
  notes,
  rules,
  unreadUnder,
  withoutRecord,
} from './core-shared.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { GrillItem, ParsedGrill } from '../factory/lib/core/grill-file.mts';
import type { GrillOutcome, SpecRecord } from '../factory/lib/core/routing/index.mts';
import type { Job } from '../factory/lib/core/types.mts';
import { isPlain } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

/** Is `x` a whole config, as mergeConfig over a whole config gives one: an object with every key cfg has? */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(cfg).every((key) => Object.hasOwn(x, key));
/** mergeConfig's result, checked to be a whole config: mergeConfig returns unknown, and afterGrill takes a Config. */
const merged = (base: Config, over: unknown): Config => {
  const c = mergeConfig(base, over);
  assert.ok(isConfig(c), 'mergeConfig gives a whole config');
  return c;
};
/** The first item of a parsed grill file, checked to be there. */
const firstItem = (grill: ParsedGrill): GrillItem => {
  const [item] = grill.items;
  assert.ok(item, 'the grill file has an item');
  return item;
};
const gapItem = (body: string): GrillItem => firstItem(parseGrill(`## Gaps the spec writer should close\n- **Gap:** g.\n${body}`));

test('parseGrill never throws and handles a BOM and CRLF', () => {
  const empty = { items: [], stray: 0, unclaimed: 0, sections: { question: 0, gap: 0 }, unread: [], unclosedFence: false };
  for (const t of ['', null, undefined]) assert.deepEqual(parseGrill(t), empty);
  assert.deepEqual(parseGrill(42), { ...empty, unread: ['before its first heading'] });
  assert.deepEqual(parseGrill(`﻿${JOB7.replace(/\n/g, '\r\n')}`), parseGrill(JOB7));
});

test('parseGrill reads items, recommendations, markers and paths from the real file shapes', () => {
  assert.deepEqual(parseGrill(JOB7), {
    items: [
      { section: 'gap', n: 1, recommendation: 'do A.', needsHuman: false, reason: '', repeats: false, builderCanClose: null, paths: [], text: 'do A.', absolute: false, quote: '- **Gap:** one.\n  **Answer:** do A.\n  **Evidence:** `factory/lib/core.mts` line 3.\n  **Repeats:** no\n  **Needs a human:** no', subject: 'one.' },
      { section: 'gap', n: 2, recommendation: 'update ``./README.md`` and `factory/DESIGN.md`.', needsHuman: false, reason: '', repeats: false, builderCanClose: null, paths: ['README.md', 'factory/DESIGN.md'], text: 'update ./README.md and factory/DESIGN.md.', absolute: false, quote: '- **Gap:** docs.\n  **Answer:** update ``./README.md`` and `factory/DESIGN.md`.\n  **Evidence:** conventional default.\n  **Repeats:** no\n  **Needs a human:** no', subject: 'docs.' },
    ],
    stray: 0,
    unclaimed: 0,
    sections: { question: 1, gap: 1 },
    unread: [],
    unclosedFence: false,
  });
  assert.deepEqual(parseGrill(QUESTION).items, [{ section: 'question', n: 1, recommendation: 'A', needsHuman: true, reason: 'scope', repeats: null, builderCanClose: null, paths: ['factory/lib/core.mts'], text: 'A\nA edit factory/lib/core.mts / B leave it', absolute: false, quote: '1. **Which one?**\n   - Why it matters: cost.\n   - Options: A edit factory/lib/core.mts / B leave it\n   - Recommended: A\n   - Needs a human: yes, scope', subject: 'Which one?' }]);
  assert.deepEqual(firstItem(parseGrill(QUESTION.replace('factory/lib/core.mts', '`factory/lib/core.mts`'))).paths, ['factory/lib/core.mts'], 'backticks give the same path');
  assert.equal(gapItem('  **Answer (sensible default):** use 2.\n  **Needs a human:** no\n').recommendation, 'use 2.');
  assert.equal(gapItem('  **Answer** (x): use 3.\n  **Needs a human**: NO\n').needsHuman, false);
  assert.equal(gapItem('  **Answer:**\n  **Needs a human:** no\n').recommendation, null, 'an empty answer is no answer');
  assert.deepEqual(gapItem('  **Answer:** see https://example.com/a/b, `.claude/**`, docs\\x.md. and AC6/AC7.\n').paths, ['.claude/**', 'docs/x.md', 'AC6/AC7']);
});

test('parseGrill: markers are yes, no, or unreadable; conflicts mean a human', () => {
  const marked = (...m: string[]): GrillItem => gapItem(`  **Answer:** a\n${m.map((x) => `  **Needs a human:** ${x}\n`).join('')}`);
  assert.deepEqual([marked('no').needsHuman, marked('yes').needsHuman, marked().needsHuman], [false, true, null]);
  assert.deepEqual([marked('no', 'yes — risk').needsHuman, marked('no', 'yes — risk').reason], [true, 'risk']);
  assert.equal(marked('no', 'maybe').needsHuman, null);
  assert.equal(marked('**no**').needsHuman, null);
  assert.equal(marked('nope').needsHuman, null);
});

test('parseGrill: a fence inside an item continues it, and a marker inside a fence does not count', () => {
  const g = parseGrill('## Gaps the spec writer should close\n- **Gap:** g.\n  **Answer:** write this:\n  ````markdown\n  ```\n  inner\n  ```\n\nNeeds a human: no\n  ````\n  **Needs a human:** yes, risk\n');
  assert.equal(g.items.length, 1);
  assert.deepEqual([firstItem(g).needsHuman, g.stray, g.unclosedFence], [true, 0, false]);
  assert.match(firstItem(g).recommendation ?? '', /^write this:\n {2}````markdown[\s\S]*inner/);
  assert.equal(gapItem('  **Answer:** a\n  ```\n  **Needs a human:** no\n  ```\n').needsHuman, null);
});

test('parseGrill reports what it cannot attribute, so the decision can fail closed', () => {
  const allNo = '## Gaps the spec writer should close\n- **Gap:** g\n  **Answer:** a\n  **Repeats:** no\n  **Needs a human:** no\n';
  const misnamed = parseGrill(`## Questions for a human (round 2)\n1. **Q?**\n   - Recommended: A\n   - Needs a human: yes, scope\n\n${allNo}`);
  assert.deepEqual([misnamed.items.length, misnamed.stray], [1, 1]);
  assert.deepEqual(parseGrill('## Questions for a human\n### Question 1\n- Recommended: A\n- Needs a human: yes, risk\n').items, [
    { section: 'question', n: 1, recommendation: 'A', needsHuman: null, reason: '', repeats: null, builderCanClose: null, paths: [], text: 'A', absolute: false, quote: '- Recommended: A', subject: '' },
    { section: 'question', n: 2, recommendation: null, needsHuman: true, reason: 'risk', repeats: null, builderCanClose: null, paths: [], text: '', absolute: false, quote: '- Needs a human: yes, risk', subject: '' },
  ]);
  const column0 = parseGrill('## Gaps the spec writer should close\n- **Gap:** g\n  **Answer:** a\n**Needs a human:** yes, risk\n');
  assert.deepEqual([firstItem(column0).needsHuman, column0.stray], [null, 1]);
  const unclosed = parseGrill(`## Questions for a human\n1. **Q?**\n   - Recommended: A\n   - Needs a human: no\n\`\`\`\n\n${allNo.replace('no\n', 'yes, risk\n')}`);
  assert.deepEqual([unclosed.items.length, unclosed.stray, unclosed.unclosedFence], [1, 0, true]);
});

test('parseGrill counts every line in the two sections that is not an item or a bare "None."', () => {
  const allNo = '## Gaps the spec writer should close\n- **Gap:** g\n  **Answer:** a\n  **Repeats:** no\n  **Needs a human:** no\n';
  const unclaimed = (extra: string): number => parseGrill(`${allNo}${extra}`).unclaimed;
  assert.equal(unclaimed('\nQuestion 2: should we delete all data? Recommended: yes.\n'), 1, 'a paragraph');
  assert.equal(unclaimed('\n### Q2 delete all data?\nRecommended: yes\n'), 2, 'a heading block without a marker');
  assert.equal(unclaimed('\n### Q2 delete all data?\n\n- Recommended: yes\n- Needs a human: no\n'), 1, 'a heading over list items');
  assert.equal(unclaimed('\n| question | answer |\n|---|---|\n| delete? | yes |\n'), 3, 'a table');
  assert.equal(unclaimed('\n```\ndelete everything\n```\n'), 3, 'a fence outside any item');
  assert.equal(parseGrill(`## Questions for a human\nNone. One open point: should we delete all data?\n\n${allNo}`).unclaimed, 1, 'None with prose after it');
  for (const none of ['None', 'None.', 'none.', '**None.**', '  None.  ']) assert.equal(parseGrill(`## Questions for a human\n${none}\n\n${allNo}`).unclaimed, 0, none);
  assert.equal(parseGrill(`${allNo}\n## Claims checked\nAnything goes here.\n`).unclaimed, 0, 'other sections are not counted');
});

test('parseGrill counts the two sections and names every unread heading with content under it', () => {
  const outline = (text: string): Pick<ParsedGrill, 'sections' | 'unread'> => (({ sections, unread }: ParsedGrill) => ({ sections, unread }))(parseGrill(text));
  assert.deepEqual(outline(JOB7), { sections: { question: 1, gap: 1 }, unread: [] }, 'the template headings, a title, and a quote under Claims checked');
  assert.deepEqual(outline(`${JOB7}\n## Questions for a human\nNone.\n`).sections, { question: 2, gap: 1 });
  assert.deepEqual(outline(GAPS).sections, { question: 0, gap: 1 });
  assert.deepEqual(outline(JOB7.replace('## Questions for a human', '## Questions')), { sections: { question: 0, gap: 1 }, unread: ['under "## Questions"'] });
  assert.deepEqual(outline(`${JOB7}\n## Open questions\n\n1. **Delete prod data?**\n`).unread, ['under "## Open questions"']);
  assert.deepEqual(outline(`${JOB7}\n## Notes\n\n`).unread, ['under "## Notes"'], 'an empty unknown heading holds too');
  assert.deepEqual(outline(`${JOB7}\n# Appendix\nmore\n`).unread, ['under "# Appendix"'], 'only the opening "# " heading is a title');
  assert.deepEqual(outline(`Stray question?\n${JOB7}`).unread, ['before its first heading', 'under "# Spec check, round 2: REVISE"']);
  const fencedClaim = ['```', '## Fenced', '```'].map((l) => `under "## Claims checked": "${l}"`);
  assert.deepEqual(outline(`${JOB7}\`\`\`\n## Fenced\n\`\`\`\n`).unread, fencedClaim, 'a heading inside a fence is not a heading, but a fence under Claims checked holds');
  assert.deepEqual(outline(JOB7.replace('## Verdict', '## VERDICT ')).unread, ['under "## VERDICT"'], 'case and trailing space hold');
});

test('blankCode keeps the line length and every position outside a span, on every short line (AC1b, #272)', () => {
  const sequences = blankCodeSequences();
  assert.equal(sequences.length, 37_449);
  for (const seq of sequences) {
    const { items } = parseGrill(`## Gaps the spec writer should close\n- **Gap:** z ${seq}z **Answer:** v\n  **Needs a human:** no`);
    assert.deepEqual([items.length, items[0]?.recommendation], [1, 'v'], JSON.stringify(seq));
  }
});

test('parseGrill reads only a table under the first Probes beyond the spec heading', () => {
  const unread = (extra: string): string[] => parseGrill(`${JOB7}${extra}`).unread;
  const table = BEYOND(NEW_ROW);
  const held = ['under "## Probes beyond the spec"'];
  assert.deepEqual([unread(''), unread(`${table}\n`)], [[], []], 'S10 missing, line any');
  assert.deepEqual(unread(table + table), held, 'S10 twice');
  assert.deepEqual(unread(table.replace('\n\n|', '\nWhat about X?\n|')), held, 'S10 stray');
  assert.deepEqual(unread(`${table}\`\`\`\n| x |\n\`\`\`\n`), held, 'a fence under the heading');
  const [base, withTable] = [parseGrill(JOB7), parseGrill(JOB7 + table)];
  assert.deepEqual([withTable.items, withTable.stray, withTable.unclaimed, withTable.unclosedFence], [base.items, base.stray, base.unclaimed, base.unclosedFence]);
});
const APPROVED: Job = { ...PENDING, planApproved: true };

test('afterGrill waives protected-path holds only while a plan review is ahead (job 87)', () => {
  assert.deepEqual(grillOn(NO_PLAN, PROTECTED), { stage: 'needs-human', waitingFor: 'answers', held: PROTECTED_HELD }, 'PROTECTED_HELD is today\'s list');
  assert.deepEqual(grillOn(PENDING, PROTECTED), { ...AUTO, waived: PROTECTED_HELD });
  assert.deepEqual(grillOn(APPROVED, PROTECTED), { stage: 'needs-human', waitingFor: 'answers', held: PROTECTED_HELD });
  const win = ['C:', 'work', 'repo', 'src', 'app.js'].join(String.fromCharCode(92));
  assert.equal(firstItem(parseGrill(answer(`edit ${win} now.`))).absolute, true);
  for (const job of [PENDING, NO_PLAN, APPROVED]) assert.deepEqual(grillOn(job, answer(`edit ${win} now.`)).held, [ABS], 'an absolute path always holds');
  const both = answer(`edit \`factory/lib/core.mts\` and ${win} now.`);
  assert.deepEqual(grillOn(PENDING, both), { stage: 'needs-human', waitingFor: 'answers', held: [ABS] });
  for (const job of [NO_PLAN, APPROVED]) assert.deepEqual(grillOn(job, both).held, [ABS, ...PROTECTED_HELD]);
  for (const job of [PENDING, NO_PLAN]) {
    assert.deepEqual(grillOn(job, answer('edit `src/app.js`.')), AUTO, 'nothing waived, no waived key');
    // Untyped: a config with only the two caps, which Config refuses.
    assert.deepEqual(untyped(grillOn, job, PROTECTED, FILES51, { maxSpecRounds: 2, maxAutoAnswers: 1 }), AUTO, 'no approval globs, no protected reasons');
  }
});

test('afterGrill: every other hold is the same whether a plan review is ahead or not (job 87)', () => {
  const clean = parseGrill(answer('edit `src/app.js`.'));
  const fixtures: [label: string, grill: string | Partial<ParsedGrill>, extra?: Job, c?: Config][] = [
    ['automatic answers off', clean, {}, merged(cfg, { maxAutoAnswers: 0 })],
    ['cap reached', clean, { history: notes(2) }],
    ['no items', '# nothing\n'],
    ['missing section', TEMPLATE().replace('## Questions for a human\nNone.\n', '')],
    ['repeated section', `${TEMPLATE()}\n## Gaps the spec writer should close\nNone.\n`],
    ['unread content', `${TEMPLATE()}\n## Notes\nx\n`],
    ['unclaimed lines', TEMPLATE({ questions: 'None. Should we delete all data?\n' })],
    ['stray marker', { ...clean, stray: 1 }],
    ['unclosed fence', { ...clean, unclosedFence: true }],
    ['no recommended answer', TEMPLATE({ body: '  **Repeats:** no\n  **Needs a human:** no\n' })],
    ['no readable marker', TEMPLATE({ body: '  **Answer:** a.\n' })],
    ['needs a human', marker('yes, scope')],
  ];
  for (const [label, grill, extra = {}, c = cfg] of fixtures) {
    const [p, n, a] = [PENDING, NO_PLAN, APPROVED].map((job) => grillOn({ ...job, ...extra }, grill, FILES51, c));
    assert.ok(p, label);
    assert.ok(p.held?.length, label);
    assert.deepEqual([n, a], [p, p], label);
    assert.equal('waived' in p, false, label);
  }
  const human = TEMPLATE({ body: '  **Answer:** edit `factory/lib/core.mts`.\n  **Repeats:** no\n  **Needs a human:** yes, scope\n' });
  assert.deepEqual(grillOn(PENDING, human).held, ['gap 1 needs a human: scope']);
  assert.deepEqual(grillOn(NO_PLAN, human).held, [NAME('core.mts'), DIR, 'gap 1 needs a human: scope', 'gap 1 names a protected path: factory/lib/core.mts']);
  assert.deepEqual(grillOn({ ...PENDING, history: notes(2) }, PROTECTED).held, [CAP], 'the cap still holds on its own');
});

test('parseGrill and the template: absolute paths, the normalised text, and the agent file\'s own template pass (#43)', () => {
  assert.deepEqual(gapItem('  **Answer:** see `C:/work/x.js`\n').absolute, true);
  assert.equal(gapItem('  **Answer:** see **Fac\u200btory**/`Notes.md`\n').text, 'see Factory/Notes.md');
  assert.equal(gapItem('  **Answer:** <b>x</b>/y\n').text, '<b>x</b>/y\nx/y');
  const agent = readFileSync(new URL('../.claude/agents/factory-grill.md', import.meta.url), 'utf8');
  const template = agent.replace(/\r\n/g, '\n').match(/^```markdown\n([\s\S]*?)\n```$/m)?.[1]?.replace('<n>: CLEAR | REVISE | ASK', '2: REVISE');
  assert.ok(template, 'factory-grill.md has a template');
  const grill = parseGrill(template);
  assert.deepEqual([grill.unread, grill.items.map((it) => [it.absolute, it.text])], [[], [[false, 'A, because ...\nA ... / B ...'], [false, 'what it should say.']]]);
});

test('grillFormatProblems: a template file is readable, and each kind of format problem gives its message (#93, AC1, AC2)', () => {
  for (const [label, text, want] of FORMAT_HOLDS) assert.deepEqual(formatOf(text), want, label);
});

test('grillFormatProblems: partial input never throws and lacks both sections (#93, AC3)', () => {
  for (const grill of [null, undefined, {}, { items: [] }]) assert.deepEqual(grillFormatProblems(grill), [NO_Q, NO_G], String(grill));
});

test('grillFormatProblems: optional sections, field-like words and content holds are not format problems (#93, AC4)', () => {
  for (const [label, text] of FORMAT_PASSES) assert.deepEqual(formatOf(text), [], label);
});

test('grillFormatProblems: every row of job 93\'s Boundary probes table', () => {
  for (const [label, text, want] of FORMAT_PROBES) {
    const problems = formatOf(text);
    if (want === 'pass') assert.deepEqual(problems, [], label);
    else assert.ok(problems.length > 0, `${label}: no problem`);
  }
});

// ---------------------------------------------------------------- the stall brake for the spec-check and review loops (#151)

const repeatsOf = (...markers: string[]): boolean | null => gapItem(`  **Answer:** a\n${markers.map((m) => `  ${m}\n`).join('')}  **Needs a human:** no\n`).repeats;

test('parseGrill reads each item\'s Repeats: marker to the end of its own line (#151, AC1)', () => {
  const rows: [label: string, markers: string[], want: boolean | null][] = [
    ['no', ['**Repeats:** no'], false],
    ['No.', ['**Repeats:** No.'], false],
    ['yes', ['**Repeats:** yes'], true],
    ['YES', ['**Repeats:** YES'], true],
    ['yes with a note', ['**Repeats:** yes, gap 2 of grill-1.md'], true],
    ['no then yes', ['**Repeats:** no', '**Repeats:** yes'], true],
    ['no twice', ['**Repeats:** no', '**Repeats:** no'], false],
    ['no, maybe', ['**Repeats:** no, maybe'], null],
    ['yesterday', ['**Repeats:** yesterday'], null],
    ['bold value', ['**Repeats:** **no**'], null],
    ['space before the colon', ['Repeats : no'], null],
    ['no marker', [], null],
    ['inline code only', ['`Repeats: yes`'], null],
    ['bold label, colon outside', ['**Repeats**: yes'], true],
    ['plain label', ['Repeats: no'], false],
  ];
  for (const [label, markers, want] of rows) assert.equal(repeatsOf(...markers), want, label);
  const nested = TEMPLATE({ questions: '1. **Which?**\n   - **Recommended:** A\n   - **Repeats:** no\n   - **Needs a human:** no\n', body: '  **Answer:** a.\n  **Repeats:** no\n  **Needs a human:** no\n' });
  const q = firstItem(parseGrill(nested));
  assert.deepEqual([q.section, q.repeats, q.needsHuman], ['question', false, false], 'a bold nested list item');
  assert.deepEqual(grillFormatProblems(parseGrill(nested)), []);
  const oneLine = gapItem('  **Answer:** a\n  **Needs a human:** no **Repeats:** yes\n');
  assert.deepEqual([oneLine.repeats, oneLine.needsHuman], [true, false], 'both markers on one line');
  const reversed = firstItem(parseGrill(nested.replace('   - **Repeats:** no\n   - **Needs a human:** no\n', '   - **Needs a human:** no\n   - **Repeats:** no\n')));
  assert.deepEqual([reversed.repeats, reversed.needsHuman], [false, null], 'Needs a human after Repeats runs into the next list dash');
  assert.ok(parseGrill(TEMPLATE({ verdict: 'repeats: no' })).unread.includes('under "## Verdict": "repeats: no"'), 'a label under Verdict is unread');
});

test('grillFormatProblems names every item marked Repeats: yes, and never throws (#151 AC2, #253 AC7)', () => {
  const unmarked = TEMPLATE({
    questions: '1. **Which?**\n   - Recommended: A\n   - Needs a human: no\n',
    body: '  **Answer:** a.\n  **Repeats:** maybe\n  **Needs a human:** no\n- **Gap:** h.\n  **Answer:** b.\n  **Repeats:** yes, again\n  **Needs a human:** no\n',
  });
  const marked = 'gap 2 is marked "Repeats: yes", but an earlier item that is still open is marked "no" in the "## Earlier gaps" table instead; remove the Repeats: line';
  assert.deepEqual(grillFormatProblems(parseGrill(unmarked)), [marked]);
  assert.deepEqual(grillHeld(unmarked).filter((h) => h.includes('Repeats')), [marked], 'the hold is never looser');
  const sections = ['the spec check file has no "## Questions for a human" section', 'the spec check file has no "## Gaps the spec writer should close" section'];
  // Untyped: { items: 'x' } is not a ParsedGrill.
  for (const g of [null, {}, { items: 'x' }]) assert.deepEqual(untyped(grillFormatProblems, g), sections, JSON.stringify(g));
});

test('afterGrill stops a round that repeats the last one before the caps and the auto-answer (#151, AC8, AC18, AC19)', () => {
  const three = merged(cfg, { maxSpecRounds: 3 });
  const base: Job = { risk: 'low', pain: 'low', specRound: 2, history: [] };
  const first = (spec: string = LOOP_SPEC): SpecRecord | undefined => afterGrill({ ...base, specRound: 1 }, 'revise', three, loopGrill('revise', gapMarked('no')), [], null, spec).record;
  const round2 = (result: string, items: string, open: string[] = [], spec: string = `${LOOP_SPEC}More.\n`, job: Job = { ...base, specSignatures: [first()] }): GrillOutcome => afterGrill(job, result, three, loopGrill(result, items), [], null, spec, open);
  assert.equal(afterGrill({ ...base, specRound: 1, specSignatures: [] }, 'revise', three, loopGrill('revise', gapMarked('no')), [], null, LOOP_SPEC, ['G1.1']).stall, undefined, 'no earlier record');
  // #253 AC9: the table wins over the marker. A gap marked Repeats: no with G1.1 open stalls ...
  const stalled = round2('revise', gapMarked('no'), ['G1.1']);
  assert.deepEqual(stalled, {
    stage: 'needs-human',
    waitingFor: 'answers',
    stall: { rules: ['repeated'], reason: 'The spec check in round 2 found the same problems as round 1, so the spec is not converging: G1.1 is not closed. See grill-2.md.' },
    record: { ...stalled.record, round: 2, failure: '', repeated: ['G1.1'] },
  });
  // ... and a gap marked Repeats: yes with nothing open goes on, while its format still holds.
  assert.deepEqual(withoutRecord(round2('revise', gapMarked('yes'))), { stage: 'spec', specRound: 3 }, 'the marker is not read');
  assert.ok(grillFormatProblems(loopGrill('revise', gapMarked('yes'))).includes('gap 1 is marked "Repeats: yes", but an earlier item that is still open is marked "no" in the "## Earlier gaps" table instead; remove the Repeats: line'));
  const ask = round2('ask', gapMarked('no'), ['G1.1']);
  assert.deepEqual([ask.stage, ask.autoAnswered, ask.held, ask.stall?.rules], ['needs-human', undefined, undefined, ['repeated']], 'an ask round is not auto-answered');
  const human = round2('ask', gapMarked('no', 'yes, scope'), ['G1.1']);
  assert.deepEqual(Object.keys(human).sort(), ['record', 'stage', 'stall', 'waitingFor'], 'no held list');
  assert.equal(round2('revise', gapMarked('no'), [], LOOP_SPEC.replace(/\n/g, '\r\n')).stall?.rules[0], 'unchanged');
  assert.deepEqual(withoutRecord(round2('revise', gapMarked('no'))), { stage: 'spec', specRound: 3 }, 'a changed spec with no repeat goes on as today');
  for (const specSignatures of [undefined, null, {}, [null]]) assert.equal(round2('revise', gapMarked('no'), ['G1.1'], LOOP_SPEC, { ...base, specSignatures }).stall, undefined, JSON.stringify(specSignatures));
  assert.match(round2('revise', gapMarked('no'), ['G1.1', 'Q1.1']).stall?.reason ?? '', /: G1\.1 and Q1\.1 are not closed\./);
});
const GAP_ONLY = editGrill1((l) => l.splice(6, 4, 'None.'));
const NO_GAPS = editGrill1((l) => l.splice(12, 8, 'None.'));
const TWO_Q = editGrill1((l) => l.splice(10, 0, '- **Question:** which order?', '  **Recommended:** ascending.', '  **Repeats:** no', '  **Needs a human:** no'));
const SECOND_GAPS = `${GRILL1}\n## Gaps the spec writer should close\n- **Gap:** extra.\n  **Answer:** x.\n  **Repeats:** no\n  **Needs a human:** no\n`;
const FENCED_Q = editGrill1((l) => l.splice(6, 4, FENCE3, '- **Question:** fenced?', '  **Needs a human:** no', FENCE3));
const GAPS_FIRST = editGrill1((l) => l.splice(5, 0, ...l.splice(11, 10)));
const CRLF = GRILL1.replace(/\n/g, '\r\n');

test('grillItemId: Q or G, the round and the position, or null for anything unreadable', () => {
  assert.equal(grillItemId({ round: 2, section: 'gap', n: 3 }), 'G2.3');
  assert.equal(grillItemId({ round: 1, section: 'question', n: 1 }), 'Q1.1');
  const ids: [item: unknown, id: string][] = [
    [{ round: MAX, section: 'question', n: 1 }, `Q${MAX}.1`],
    [{ round: 7, section: 'question', n: 1 }, 'Q7.1'],
    [{ round: 1, section: 'question', n: MAX }, `Q1.${MAX}`],
    [{ round: 1, section: 'question', n: 3 }, 'Q1.3'],
    [{ round: MAX, section: 'gap', n: 1 }, `G${MAX}.1`],
    [{ round: 1, section: 'gap', n: MAX }, `G1.${MAX}`],
    [{ round: 1, section: 'gap', n: 2 }, 'G1.2'],
    [Object.create({ round: 1, section: 'gap', n: 1 }), 'G1.1'],
  ];
  for (const [item, id] of ids) assert.equal(grillItemId(item), id, JSON.stringify(item));
  const unreadable = [
    null, undefined, [null], {}, 'G1.1',
    { round: '1', section: 'gap', n: 1 }, { round: 1.5, section: 'gap', n: 1 }, { round: 0, section: 'gap', n: 1 }, { round: 2 ** 53, section: 'gap', n: 1 },
    { round: 1, section: 'Gap', n: 1 }, { round: 1, section: 'gap ', n: 1 }, { round: 1, section: 'gap', n: '1' }, { round: 1, section: 'gap', n: 0 },
    { round: 1, section: 'gap', n: 2 ** 53 }, { round: 1, section: 'Question', n: 1 }, { round: 0, section: 'question', n: 1 },
    { round: 2 ** 53, section: 'question', n: 1 }, { round: 1.5, section: 'question', n: 1 }, { round: '1', section: 'question', n: 1 },
    { round: 1, section: 'question', n: 0 }, { round: 1, section: 'question', n: 2 ** 53 }, { round: 1, section: 'constructor', n: 1 },
    { get round() { throw new Error('x'); }, section: 'gap', n: 1 },
  ];
  unreadable.forEach((item, i) => assert.equal(grillItemId(item), null, `unreadable item ${i}`));
});

test('parseGrill: every item carries its own lines as its quote', () => {
  assert.deepEqual(grillFormatProblems(parseGrill(GRILL1)), []);
  assert.deepEqual(parseGrill(GRILL1).items.map((i) => i.quote), [QUOTE_Q, QUOTE_G1, QUOTE_G2]);
  assert.equal(GRILL1.split('\n').length - 1, 23, 'GRILL1 is 23 lines, each ending in a newline');
  assert.deepEqual(parseGrill(CRLF).items.map((i) => i.quote), [QUOTE_Q, QUOTE_G1, QUOTE_G2]);
  assert.deepEqual(parseGrill(String.fromCharCode(0xfeff) + GRILL1).items.map((i) => i.quote), [QUOTE_Q, QUOTE_G1, QUOTE_G2]);
});

test('earlierGrillItems: ids from each counted round, in file order, questions first', () => {
  const first = earlierGrillItems(J2, { 1: GRILL1 });
  assert.deepEqual(first.rounds, [1]);
  assert.deepEqual(first.unreadable, []);
  assert.deepEqual(first.items[0], { id: 'Q1.1', round: 1, file: 'grill-1.md', section: 'question', n: 1, quote: QUOTE_Q, needsHuman: false, repeats: false });
  const ids: [text: string, expected: string[]][] = [
    [GRILL1, ['Q1.1', 'G1.1', 'G1.2']],
    [GAP_ONLY, ['G1.1', 'G1.2']],
    [NO_GAPS, ['Q1.1']],
    [TWO_Q, ['Q1.1', 'Q1.2', 'G1.1', 'G1.2']],
    [SEE_Q, ['Q1.1', 'G1.1', 'G1.2']],
    [SECOND_GAPS, ['Q1.1', 'G1.1', 'G1.2']],
    [FENCED_Q, ['G1.1', 'G1.2']],
    [GAPS_FIRST, ['Q1.1', 'G1.1', 'G1.2']],
    [CRLF, ['Q1.1', 'G1.1', 'G1.2']],
    [HOSTILE_A, ['Q1.1', 'G1.1', 'G1.2']],
    [HOSTILE_B, ['Q1.1', 'G1.1']],
    [String.fromCharCode(0xfeff) + GRILL1, ['Q1.1', 'G1.1', 'G1.2']],
  ];
  for (const [text, expected] of ids) assert.deepEqual(idsOf({ 1: text }), expected, text);
  const crlf = earlierGrillItems(J2, { 1: CRLF }).items.map((i) => i.quote);
  assert.deepEqual(crlf, [QUOTE_Q, QUOTE_G1, QUOTE_G2]);
  assert.ok(crlf.every((q) => !q.includes('\r')));
  assert.deepEqual(grillFormatProblems(parseGrill(HOSTILE_A)), []);
  assert.deepEqual(idsOf({ 1: GRILL1, 3: GRILL1 }), ['Q1.1', 'G1.1', 'G1.2'], 'a round that does not count is ignored');
});
const egHeading = (heading: string): string => egWith(EG_SECTION.replace('## Earlier gaps', heading));
const egMarker = (...markers: string[]): string => EG_R2.replace('  **Answer:** its only row.\n', `  **Answer:** its only row.\n${markers.map((m) => `  **Repeats:** ${m}\n`).join('')}`);
const MARKER_MESSAGE = 'gap 1 is marked "Repeats: yes", but an earlier item that is still open is marked "no" in the "## Earlier gaps" table instead; remove the Repeats: line';
const FULL_G11 = `${String.fromCharCode(0xff27)}${String.fromCharCode(0xff11)}.${String.fromCharCode(0xff11)}`;
const closedAs = (cell: string): string => egRows(`| G1.1 | ${cell} | AC1 |`);
const whereAs = (cell: string, closed: string = 'yes'): string => egRows(`| G1.1 | ${closed} | ${cell} |`);
const MISSING_UNKNOWN = ['earlier-gap-row-missing', 'earlier-gap-row-unknown'];

/** What an EG_PROBES row expects besides the rules: the open and closed ids, the format problems, and how the last message ends. */
interface EgWant {
  open?: string[];
  closed?: string[];
  format?: string[];
  ends?: string;
}
/** One EG_PROBES row: label, grill text, the fields laid over answers' argument, the rules, and what else it expects. */
type EgProbe = [label: string, text: string, over: Record<string, unknown>, rules: string[], want?: EgWant];
// Every row of the spec's Boundary probes table: [label, text, overrides, rules, { open, closed, format, ends }].
const EG_PROBES: EgProbe[] = [
  ['S1 missing', egWith(''), {}, ['earlier-gap-row-missing']],
  ['S1 missing, clear', egWith(''), { result: 'clear' }, ['earlier-gap-row-missing']],
  ['S1 missing, round 1', egWith(''), { earlier: EARLIER_NONE }, []],
  ['S1 missing, after a human resume', egWith(''), { earlier: earlierGrillItems({ specRound: 3, specSignatures: [] }, { 1: EG_R1, 2: EG_R2 }) }, []],
  ['S1 missing, round 1 had no items', egWith(''), { earlier: earlierGrillItems(J2, { 1: EG_R1.replace(/- \*\*Gap:\*\*[\s\S]*?\n\n/, 'None.\n\n') }) }, []],
  ['S1 missing, round 1 unreadable', egWith(''), { earlier: EARLIER_UNREAD }, []],
  ['S1 twice', egBody('## Earlier gaps', '| Gap | Closed | Where |', '|---|---|---|', '', '## Earlier gaps', '| Gap | Closed | Where |', '|---|---|---|', EG_ROW), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earlier gaps')] }],
  ['S1 twice, clear', egBody('## Earlier gaps', '| Gap | Closed | Where |', '|---|---|---|', '', '## Earlier gaps', '| Gap | Closed | Where |', '|---|---|---|', EG_ROW), { result: 'clear' }, ['earlier-gap-row-missing']],
  ['S1 stray: trailing colon', egHeading('## Earlier gaps:'), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earlier gaps:')] }],
  ['S1 stray: singular', egHeading('## Earlier gap'), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earlier gap')] }],
  ['S1 stray: two spaces', egHeading('##  Earlier gaps'), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('##  Earlier gaps')] }],
  ['S1 stray: level 3', egHeading('### Earlier gaps'), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('### Earlier gaps')] }],
  ['S1 stray: capital G', egHeading('## Earlier Gaps'), {}, [], { closed: ['G1.1'], format: [unreadUnder('## Earlier Gaps')] }],
  ['S1 stray: capital G, clear', egHeading('## Earlier Gaps'), { result: 'clear' }, [], { closed: ['G1.1'] }],
  ['S1 stray: trailing space', egHeading('## Earlier gaps '), {}, [], { format: [unreadUnder('## Earlier gaps')] }],
  ['S1 stray: trailing space, clear', egHeading('## Earlier gaps '), { result: 'clear' }, []],
  ['S1 stray: zero-width space after the space', egHeading(`## Earlier ${ZWSP}gaps`), {}, [], { closed: ['G1.1'] }],
  ['S1 stray: zero-width space for the space', egHeading(`## Earlier${ZWSP}gaps`), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earliergaps')] }],
  ['S1 missing: the table under the lessons heading, clear', egHeading('## Lessons waiting for a check'), { result: 'clear' }, ['earlier-gap-row-missing']],
  ['S1 stray: before Verdict', egWith('').replace('REVISE\n\n', `REVISE\n\n${EG_SECTION}`), {}, []],
  ['S1 stray: CR LF', EG_R2.replace(/\n/g, '\r\n'), {}, [], { closed: ['G1.1'] }],
  ['S2 missing', egBody('## Earlier gaps', '|---|---|---|', EG_ROW), {}, ['earlier-gap-row-missing']],
  ['S2 twice', egRows('| Gap | Closed | Where |', EG_ROW), {}, ['earlier-gap-row-unknown']],
  ['S2 stray: Why', egBody('## Earlier gaps', '| Gap | Closed | Why |', '|---|---|---|', EG_ROW), {}, ['earlier-gap-row-missing']],
  ['S2 stray: bold header', egBody('## Earlier gaps', '| **Gap** | Closed | Where |', '|---|---|---|', EG_ROW), {}, ['earlier-gap-row-missing']],
  ['S2 stray: upper case', egBody('## Earlier gaps', '| GAP | CLOSED | WHERE |', '|---|---|---|', EG_ROW), {}, []],
  ['S2 stray: prose first', egBody('## Earlier gaps', 'Each earlier item:', '| Gap | Closed | Where |', '|---|---|---|', EG_ROW), {}, [], { format: [unreadUnder('## Earlier gaps')] }],
  ['S3 missing', egBody('## Earlier gaps', '| Gap | Closed | Where |', EG_ROW), {}, ['earlier-gap-row-missing']],
  ['S3 twice', egRows('|---|---|---|', EG_ROW), {}, ['earlier-gap-row-unknown']],
  ['S3 stray: two cells', egBody('## Earlier gaps', '| Gap | Closed | Where |', '|---|---|', EG_ROW), {}, ['earlier-gap-row-missing']],
  ['S3 stray: alignment colons', egBody('## Earlier gaps', '| Gap | Closed | Where |', '|:--|:-:|--:|', EG_ROW), {}, []],
  ['S4 missing', egRows(), {}, ['earlier-gap-row-missing']],
  ['S4 twice: two yes rows', egRows('| G1.1 | yes | AC1 |', '| G1.1 | yes | AC1 |'), {}, ['earlier-gap-row-repeated'], { closed: [] }],
  ['S4 twice: yes and no', egRows('| G1.1 | yes | AC1 |', NO_ROW), {}, ['earlier-gap-row-repeated'], { open: [], closed: [] }],
  ['S4 twice: a four-cell row', egRows(EG_ROW, '| G1.1 | yes | AC1 | extra |'), {}, ['earlier-gap-row-repeated']],
  ['S4 twice: a second table', egRows(EG_ROW, '', '| Gap | Closed | Where |', '|---|---|---|', NO_ROW), {}, [], { open: [], format: [unreadUnder('## Earlier gaps')] }],
  ['S4 stray: HTML comment', egBody('## Earlier gaps', '<!--', '| Gap | Closed | Where |', '|---|---|---|', EG_ROW, '-->'), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earlier gaps')] }],
  ['S4 stray: HTML comment, clear', egBody('## Earlier gaps', '<!--', '| Gap | Closed | Where |', '|---|---|---|', EG_ROW, '-->'), { result: 'clear' }, ['earlier-gap-row-missing']],
  ['S4 stray: code fence', egBody('## Earlier gaps', '```', '| Gap | Closed | Where |', '|---|---|---|', EG_ROW, '```'), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earlier gaps')] }],
  ['S4 stray: indented row', egRows(` ${EG_ROW}`), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earlier gaps')] }],
  ['S4 stray: blank before the row', egRows('', EG_ROW), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earlier gaps')] }],
  ['S4 stray: blank before the row, clear', egRows('', EG_ROW), { result: 'clear' }, ['earlier-gap-row-missing']],
  ['S4 stray: blockquote', egRows('> | G1.1 | yes | AC1 |'), {}, ['earlier-gap-row-missing'], { format: [unreadUnder('## Earlier gaps')] }],
  ['S4 stray: four cells', egRows('| G1.1 | yes | AC1 | extra |'), {}, ['earlier-gap-row-unreadable']],
  ['S4 stray: an empty fourth cell', egRows('| G1.1 | yes | AC1 | |'), {}, ['earlier-gap-row-unreadable']],
  ['S4 stray: one cell', egRows('| G1.1 |'), {}, ['earlier-gap-row-unreadable']],
  ['S4 stray: two cells, clear', egRows('| G1.1 | no |'), { result: 'clear' }, ['earlier-gap-row-unreadable']],
  ['S4 stray: no closing pipe', egRows('| G1.1 | yes | AC1'), {}, [], { closed: ['G1.1'] }],
  ['S4 stray: tabs', egRows('|\tG1.1\t|\tyes\t|\tAC1\t|'), {}, [], { closed: ['G1.1'] }],
  ['S4 stray: prose under the row', egRows(EG_ROW, 'More to say.'), {}, [], { format: [unreadUnder('## Earlier gaps')] }],
  ['S4 stray: a bare pipe', egRows('|'), {}, MISSING_UNKNOWN],
  ['gap any: lower case', gapAs('g1.1'), {}, [], { closed: ['G1.1'] }],
  ['gap any: bold', gapAs('**G1.1**'), {}, []],
  ['gap any: code', gapAs('`G1.1`'), {}, []],
  ['gap any: underscore', gapAs('G_1.1'), {}, []],
  ['gap any: fullwidth', gapAs(FULL_G11), {}, []],
  ['gap any: brackets', gapAs('[G1.1]'), {}, MISSING_UNKNOWN],
  ['gap any: round zero', gapAs('G01.1'), {}, MISSING_UNKNOWN],
  ['gap any: n zero', gapAs('G1.01'), {}, MISSING_UNKNOWN],
  ['gap any: full stop', gapAs('G1.1.'), {}, MISSING_UNKNOWN],
  ['gap any: space', gapAs('G 1.1'), {}, MISSING_UNKNOWN],
  ['gap any: G9.9', gapAs('G9.9'), {}, MISSING_UNKNOWN, { ends: 'The ids it lists are G1.1.' }],
  ['gap any: strikethrough', gapAs('~~G1.1~~'), {}, [], { closed: ['G1.1'] }],
  ['gap any: Q1.1', gapAs('Q1.1'), {}, MISSING_UNKNOWN],
  ['gap any: the current round', gapAs('G2.1'), {}, MISSING_UNKNOWN],
  ['gap any: two ids in one row', gapAs('G1.1, Q1.1'), { earlier: EARLIER_QG }, ['earlier-gap-row-missing', 'earlier-gap-row-missing', 'earlier-gap-row-unknown']],
  ['gap any: both answered', egRows('| G1.1 | yes | AC1 |', '| Q1.1 | no | |'), { earlier: EARLIER_QG }, [], { open: ['Q1.1'], closed: ['G1.1'] }],
  ['gap any: unreadable round, yes', EG_R2, { earlier: EARLIER_UNREAD }, [], { closed: ['G1.1'] }],
  ['gap any: unreadable round, no', egRows('| g1.1 | no | |'), { earlier: EARLIER_UNREAD }, [], { open: ['G1.1'] }],
  ['gap any: unreadable round, another round', gapAs('G3.1'), { earlier: EARLIER_UNREAD }, ['earlier-gap-row-unknown'], { ends: 'The ids it lists are none.' }],
  ['gap any: unreadable round, twice', egRows(EG_ROW, EG_ROW), { earlier: EARLIER_UNREAD }, ['earlier-gap-row-repeated']],
  ['gap any: an id grillItemId disagrees with', egWith(''), { earlier: { rounds: [1], items: [{ id: 'G1.1', round: 1, section: 'gap', n: 2, quote: 'q' }], unreadable: [] } }, []],
  ['closed any: Yes', closedAs('Yes'), {}, []],
  ['closed any: YES', closedAs('YES'), {}, []],
  ['closed any: bold no', closedAs('**no**'), {}, [], { open: ['G1.1'] }],
  ...['y', 'closed', 'yes, AC3', 'yes.', 'no.', ''].map((c): EgProbe => [`closed any: ${JSON.stringify(c)}`, closedAs(c), {}, ['earlier-gap-row-unreadable']]),
  ...['', '-', '—', 'TBD', '<where>', 'TBD.', '...'].map((w): EgProbe => [`where any: ${JSON.stringify(w)}`, whereAs(w), {}, ['earlier-gap-row-unreadable']]),
  ['where any: a digit', whereAs('7'), {}, [], { closed: ['G1.1'] }],
  ['where any: an escaped pipe', whereAs('a \\| b'), {}, []],
  ['where any: empty with no', whereAs('', 'no'), {}, [], { open: ['G1.1'] }],
  ['outcome any: no, clear', egRows(NO_ROW), { result: 'clear' }, ['earlier-gap-open-cleared'], { open: ['G1.1'] }],
  ['outcome any: no, ask', egRows(NO_ROW), { result: 'ask' }, [], { open: ['G1.1'] }],
  ['outcome any: yes, clear', EG_R2, { result: 'clear' }, [], { closed: ['G1.1'] }],
  ['S5 missing', egRows(NO_ROW), { result: undefined }, [], { open: ['G1.1'] }],
  ['S5 twice', egRows(NO_ROW), { result: ['clear', 'clear'] }, [], { open: ['G1.1'] }],
  ['S5 stray', egRows(NO_ROW), { result: 'CLEAR' }, [], { open: ['G1.1'] }],
  ['S6 missing', EG_R2, {}, []],
  ['S6 twice', egMarker('no', 'no'), {}, []],
  ['S6 stray: maybe', egMarker('maybe'), {}, []],
  ['S6 stray: yes, clear', egMarker('yes'), { result: 'clear' }, []],
  ['marker any: yes', egMarker('yes'), {}, [], { format: [MARKER_MESSAGE] }],
  ['marker any: yes with a note', egMarker('yes, same as G1.1'), {}, [], { format: [MARKER_MESSAGE] }],
  ['marker any: YES', egMarker('YES'), {}, [], { format: [MARKER_MESSAGE] }],
  ['marker any: no then yes', egMarker('no', 'yes'), {}, [], { format: [MARKER_MESSAGE] }],
  ['marker any: no', egMarker('no'), {}, []],
];

test('earlierGapAnswers and the grill format: every row of the Boundary probes table (#253 AC5)', () => {
  for (const [label, text, over, rules, want = {}] of EG_PROBES) {
    const got = answers(text, over);
    assert.deepEqual(got.problems.map((p) => p.rule), rules, label);
    if (want.open) assert.deepEqual(got.open, want.open, `${label}: open`);
    if (want.closed) assert.deepEqual(got.closed, want.closed, `${label}: closed`);
    if (want.ends) assert.ok(got.problems.at(-1)?.message.endsWith(want.ends), `${label}: ${got.problems.at(-1)?.message}`);
    const result = Object.hasOwn(over, 'result') ? over.result : 'revise';
    if (result === 'clear') continue;
    const format = grillFormatProblems(parseGrill(text)).map((p) => p.replace(/^the spec check file has /, ''));
    assert.deepEqual(format, want.format || [], `${label}: format`);
  }
  const both = answers(gapAs('G1.1, Q1.1'), { earlier: EARLIER_QG }).problems.map((p) => p.message);
  assert.ok(both[0]?.includes('no row for Q1.1') && both[1]?.includes('no row for G1.1'), 'the listed order: questions before gaps');
});

test('the grill file reads "## Earlier gaps" as a table only (#253 AC6)', () => {
  assert.deepEqual(grillFormatProblems(parseGrill(EG_R2)), []);
  assert.deepEqual(parseGrill(EG_R2).items.map((i) => i.quote.split('\n')[0]), ['- **Gap:** what a list of one returns.']);
});
