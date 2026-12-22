// Tests of the Known gaps check, in factory/lib/core/spec/known-gaps.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_CONFIG,
  knownGapsPath,
  mergeConfig,
  missingKnownGaps,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import type { KnownGapsCheck } from '../factory/lib/core/spec/index.mts';
import {
  md,
  rules,
} from './core-shared.mts';
import { defined, first, mergedConfig } from './core-spec-fixtures.mts';
import type { Lines } from './core-spec-fixtures.mts';

// ---- Known gaps (lesson L119)

// Fixture K of job 337's spec, as lines; kgWith edits a copy (null drops a line, a line feed inside a line adds lines)
// and ends it with one line break. KG_UNCOVERED is K with FIRST cut to `- Streaming large exports.`.
/** A line of K or of the design as a test writes it: null drops it. */
type KgLine = string | null;
const KG_K: Lines<30> = [
  '# Spec: CSV export',
  '',
  '## Acceptance criteria',
  '',
  '- [ ] AC1: Exports rows as CSV.',
  '- [ ] AC2: Quotes fields that contain commas.',
  '- [ ] AC3: `factory/DESIGN.md` gains, under `## Known gaps`, the bullet `- **Exports are not streamed.** A large export is built in memory.`',
  '',
  '## Out of scope',
  '',
  '- Streaming large exports (AC3).',
  '- Excel output. no gap: nobody asked for it and nothing here promises it.',
  '',
  '## Self-check',
  '',
  '| Criterion | Traced through | Excludes |',
  '|---|---|---|',
  '| AC1 | `toCsv` in `src/export.js` | none |',
  '| AC2 | `quote` in `src/export.js` | fields without a comma |',
  '| AC3 | `factory/DESIGN.md` | none |',
  '',
  '## Decision tables',
  '',
  '| Table | Throws | Overlap |',
  '|---|---|---|',
  '| none | the tests classify nothing | does not apply |',
  '',
  '## Assumptions',
  '',
  '- Rows are arrays of strings. no gap: the caller already validates every row it passes in.',
];
const [KG_QUOTED, KG_OUT, KG_FIRST, KG_SECOND, KG_ASSUMPTIONS, KG_THIRD] = [6, 8, 10, 11, 27, 29] as const;
const kgWith = (edit: (lines: Lines<30, KgLine>) => void, eol: string = '\n'): string => { const l: Lines<30, KgLine> = [...KG_K]; edit(l); return [...l.filter((x) => x !== null), ''].join(eol); };
const KG_SPEC = kgWith(() => {});
const KG_UNCOVERED = kgWith((l) => { l[KG_FIRST] = '- Streaming large exports.'; });
const KG_DG_LINES: Lines<5> = ['# Design', '', '## Known gaps', '', '- **Exports are not streamed.** A large export is built in memory.'];
const dgWith = (edit: (lines: Lines<5, KgLine>) => void, eol: string = '\n'): string => { const l: Lines<5, KgLine> = [...KG_DG_LINES]; edit(l); return [...l.filter((x) => x !== null), ''].join(eol); };
const KG_DG = dgWith(() => {});
const KG_ON = { probes: { knownGaps: 'factory/DESIGN.md' } };
const [KG_BS, KG_LF, KG_TAB, KG_CR, KG_NBSP, KG_NEL] = [String.fromCharCode(92), String.fromCharCode(10), String.fromCharCode(9), String.fromCharCode(13), String.fromCharCode(160), String.fromCharCode(133)];
const kgRun = (spec: unknown, design: unknown = KG_DG): KnownGapsCheck => missingKnownGaps({ spec, design }, KG_ON);
const KG_ITEMS: Lines<3> = ['Streaming large exports (AC3).', 'Excel output. no gap: nobody asked for it ...', 'Rows are arrays of strings. no gap: the ...'];
const [KG_FIRST_WORDS, KG_SECOND_WORDS, KG_THIRD_WORDS] = KG_ITEMS;
const KG_SILENT = { items: [], problems: [] };
const KG_REASON = 'nobody asked for it and nothing here promises it.';
const kgSecond = (marker: string, reason: string = KG_REASON): string => kgWith((l) => { l[KG_SECOND] = `- Excel output. ${marker} ${reason}`; });
const kgFirst = (line: string): string => kgWith((l) => { l[KG_FIRST] = line; });
const kgQuoted = (line: string): string => kgWith((l) => { l[KG_QUOTED] = line; });
const kgQuote = (bullet: string): string => kgQuoted(`- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet \`${bullet}\``);
const KG_PREFIX = 'Lesson L119: each limit a spec accepts gets a bullet under "## Known gaps" in factory/DESIGN.md, quoted in an acceptance criterion, or says why it is no gap.';
const KG_FORMAT = 'See "Known gaps" in .claude/agents/factory-spec.md.';
const kgUncovered = (section: string, first: string, path: string = 'factory/DESIGN.md'): string => `The ${section} item "${first}" records a limit with no Known gaps bullet. Cite an acceptance criterion that names ${path}, says Known gaps and quotes the bullet's text in a code span of at least 20 letters, or write no gap: and the reason in at least 20 letters. ${KG_FORMAT}`;
const kgNoReason = (section: string, first: string): string => `The ${section} item "${first}" says no gap: but gives the reason in fewer than 20 letters. Give the reason in at least 20 letters, or cite an acceptance criterion that quotes the limit's Known gaps bullet. ${KG_FORMAT}`;
const kgUnqualified = (section: string, first: string, id: string, lacks: string): string => `The ${section} item "${first}" cites ${id}, which does not ${lacks}. A criterion that records a limit names factory/DESIGN.md, says Known gaps and quotes the bullet's text in a code span of at least 20 letters. ${KG_FORMAT}`;
const [KG_UNC, KG_NR, KG_UQ] = ['known-gaps-uncovered', 'known-gaps-no-reason', 'known-gaps-criterion-unqualified'];

test('Known gaps: missingKnownGaps reads fixture K and passes it (AC1)', () => {
  assert.deepEqual(kgRun(KG_SPEC), { items: KG_ITEMS, problems: [] });
});

test('Known gaps: missingKnownGaps never throws and is silent on anything it cannot read (AC2, AC2a)', () => {
  const throwingSpec = { get spec() { throw new Error('no'); }, design: KG_DG };
  const trap = new Proxy({}, { get() { throw new Error('no'); } });
  const args = [null, [null], undefined, 42, 'x', Symbol(), {}, { spec: KG_UNCOVERED }, throwingSpec, trap];
  args.forEach((arg, i) => {
    assert.deepEqual(missingKnownGaps(arg, KG_ON), KG_SILENT, `argument ${i}`);
    assert.deepEqual(missingKnownGaps(arg), KG_SILENT, `argument ${i}, default config`);
  });
  for (const design of [null, 5]) assert.deepEqual(missingKnownGaps({ spec: KG_UNCOVERED, design }, KG_ON), KG_SILENT, String(design));
  assert.deepEqual(missingKnownGaps({ spec: 5, design: KG_DG }, KG_ON), KG_SILENT);
  const off = [undefined, null, [null], { probes: null }, { probes: [null] }, { get probes() { throw new Error('no'); } },
    DEFAULT_CONFIG, { probes: { knownGaps: '' } }, { probes: { knownGaps: 7 } }, { probes: { knownGaps: '/abs/x.md' } },
    { probes: { knownGaps: 'C:/x.md' } }, { probes: { knownGaps: 'a/../b.md' } }];
  off.forEach((cfg, i) => assert.deepEqual(missingKnownGaps({ spec: KG_UNCOVERED, design: KG_DG }, cfg), KG_SILENT, `config ${i}`));
});

test('Known gaps: knownGapsPath gives a usable relative path, read once, or null (AC2, AC3)', () => {
  assert.equal(knownGapsPath(KG_ON), 'factory/DESIGN.md');
  assert.equal(knownGapsPath({ probes: { knownGaps: 'docs/design.md' } }), 'docs/design.md');
  const changing = () => {
    let reads = 0;
    return { get probes() { reads += 1; return reads === 1 ? { knownGaps: 'factory/DESIGN.md' } : { knownGaps: 5 }; } };
  };
  assert.equal(knownGapsPath(changing()), 'factory/DESIGN.md');
  const nulls = [null, [null], undefined, Symbol(), 10n, DEFAULT_CONFIG, { probes: null },
    { get probes() { throw new Error('no'); } }, { probes: { get knownGaps() { throw new Error('no'); } } }];
  for (const cfg of nulls) assert.equal(knownGapsPath(cfg), null, typeof cfg);
  const paths = ['', 7, '/abs/x.md', 'C:/x.md', 'a/../b.md', `a${KG_BS}..${KG_BS}b.md`, `factory/DESIGN.md${KG_LF}`, `${KG_BS}x.md`, `x${KG_TAB}.md`];
  for (const knownGaps of paths) assert.equal(knownGapsPath({ probes: { knownGaps } }), null, JSON.stringify(knownGaps));
  assert.equal(knownGapsPath(mergeConfig(DEFAULT_CONFIG, KG_ON)), 'factory/DESIGN.md');
});

test('Known gaps: the design document gates the check (AC4)', () => {
  const HEADING = 2;
  const silent = [
    dgWith((l) => { l[HEADING] = null; }),
    dgWith((l) => { l[HEADING] = `\`\`\`${KG_LF}${l[HEADING]}`; l[4] = `${l[4]}${KG_LF}\`\`\``; }),
    dgWith((l) => { l[HEADING] = `<!--${KG_LF}${l[HEADING]}${KG_LF}-->`; }),
    dgWith((l) => { l[HEADING] = '### Known gaps'; }),
    dgWith((l) => { l[HEADING] = '## Known gaps:'; }),
  ];
  for (const design of silent) assert.deepEqual(kgRun(KG_UNCOVERED, design), KG_SILENT, design);
  const held = [
    KG_DG,
    dgWith((l) => { l[HEADING] = '## known gaps'; }),
    md('# Design', '', '## Known gaps'),
    md('## Known gaps', ''),
    dgWith((l) => l.push('', '## Known gaps')),
    dgWith(() => {}, '\r\n'),
    dgWith((l) => { l[HEADING] = `## Known gaps${KG_TAB}`; }),
  ];
  for (const design of held) assert.deepEqual(rules(kgRun(KG_UNCOVERED, design)), [KG_UNC], design);
});

test('Known gaps: what an item is (AC5)', () => {
  const both = (line: string): string => kgWith((l) => { l[KG_FIRST] = line; l[KG_SECOND] = null; });
  const cases: [string, string, string[], number][] = [
    ['indented and nested lines continue', kgFirst(`- Streaming large exports.${KG_LF}  is left out (AC3).${KG_LF}  - a nested point`), [], 3],
    ['an unindented line continues', kgFirst(`- Streaming large exports${KG_LF}is left out (AC3).`), [], 3],
    ['two paragraphs', both(`Streaming is left out.${KG_LF}${KG_LF}Excel too.`), [KG_UNC, KG_UNC], 3],
    ['a plus sign is no marker', kgFirst('+ Streaming large exports.'), [KG_UNC], 3],
    ['a level three heading', kgFirst(`### Limits${KG_LF}- Streaming large exports (AC3).`), [], 3],
    ['a numbered item', kgWith((l) => { l[KG_SECOND] = '1. Excel output.'; }), [KG_UNC], 3],
    ['None: is an item', both('None: nothing.'), [KG_UNC], 2],
  ];
  for (const [label, spec, expected, count] of cases) {
    const r = kgRun(spec);
    assert.deepEqual([rules(r), r.items.length], [expected, count], label);
  }
  assert.deepEqual(kgRun(kgFirst('+ Streaming large exports.')).items[0], '+ Streaming large exports.');
  assert.deepEqual(kgRun(kgFirst('### Limits' + KG_LF + KG_K[KG_FIRST])), kgRun(KG_SPEC));
  const fence = kgRun(kgFirst(`\`\`\`${KG_LF}Streaming is left out.${KG_LF}\`\`\``));
  assert.deepEqual([rules(fence), fence.items.length], [[KG_UNC], 3]);
  assert.ok(first(fence.items).startsWith('```'), first(fence.items));
  for (const line of ['<!-- - Streaming large exports. -->', '- Streaming large exports. <!-- x -->']) {
    assert.deepEqual(kgRun(kgFirst(line)), { items: [KG_SECOND_WORDS, KG_THIRD_WORDS], problems: [] }, line);
  }
  for (const line of ['- None.', `  - None.`, 'None.', '**None.**', '- **None.**', '* none', '1. None', '---', '- ', '-']) {
    assert.deepEqual(kgRun(both(line)), { items: [KG_THIRD_WORDS], problems: [] }, line);
  }
  const tabbed = kgRun(kgFirst(`${KG_K[KG_FIRST]}${KG_LF}-${KG_TAB}Excel output.`));
  assert.deepEqual([tabbed.items, rules(tabbed)], [[KG_FIRST_WORDS, 'Excel output.', KG_SECOND_WORDS, KG_THIRD_WORDS], [KG_UNC]]);
  const spaces = kgRun(kgFirst(`${KG_K[KG_FIRST]}${KG_LF}  ${KG_LF}Excel too.`));
  assert.deepEqual([spaces.items, rules(spaces)], [[KG_FIRST_WORDS, 'Excel too.', KG_SECOND_WORDS, KG_THIRD_WORDS], [KG_UNC]]);
  const nel = kgRun(kgFirst(`${KG_K[KG_FIRST]}${KG_LF}${KG_NEL}${KG_LF}(AC1) too.`));
  assert.deepEqual(nel.items.length, 3, 'a line of U+0085 is not blank, so the next line continues the item');
  assert.deepEqual(kgRun(kgFirst(`${KG_K[KG_FIRST]}${KG_LF}${KG_K[KG_FIRST]}`)).items, [KG_FIRST_WORDS, ...KG_ITEMS]);
  assert.deepEqual(kgRun(md('# Spec', '', '## Acceptance criteria', '', '- [ ] AC1: x.', '')), KG_SILENT);
});

test('Known gaps: the KEY of an item and the no gap: opt-out (AC6)', () => {
  for (const marker of ['No Gap:', '**no gap:**', `no${KG_NBSP}gap:`, `no${KG_TAB}gap:`, `no${KG_CR}gap:`, `no${KG_NEL}gap:`, 'snag no gap:']) {
    assert.deepEqual(rules(kgRun(kgSecond(marker))), [], JSON.stringify(marker));
  }
  assert.deepEqual(rules(kgRun(kgSecond('no gap:', 'abcde fghij klmno pqrst'))), []);
  for (const reason of ['abcde fghij klmno pqrs', '1234567890 1234567890 12']) assert.deepEqual(rules(kgRun(kgSecond('no gap:', reason))), [KG_NR], reason);
  for (const marker of ['no gap :', 'no-gap:', 'no gaps:', 'nogap:', 'snagno gap:']) assert.deepEqual(rules(kgRun(kgSecond(marker))), [KG_UNC], marker);
  assert.deepEqual(rules(kgRun(kgFirst(`- Streaming large exports, covered by AC3${KG_LF}which quotes the bullet.`))), []);
});

test('Known gaps: an item cites a criterion as a whole run, and the criterion must qualify (AC7)', () => {
  const citing = (id: string): string[] => rules(kgRun(kgFirst(`- Streaming large exports (${id}).`)));
  for (const id of ['ac3', 'AC1, AC3']) assert.deepEqual(citing(id), [], id);
  for (const id of ['AC3a', 'AC30', 'AC9']) assert.deepEqual(citing(id), [KG_UNC], id);
  assert.deepEqual(citing('AC1'), [KG_UQ]);
  assert.deepEqual(citing('AC2'), [KG_UQ]);
  const quoted = KG_K[KG_QUOTED];
  const unqualified = [
    quoted.replace('factory/DESIGN.md', 'factory/design.md'),
    quoted.replace('Known gaps', 'Known_gaps'),
    quoted.replace('`- **Exports are not streamed.** A large export is built in memory.`', '`abcde fghij klmno pqrs`'),
    `- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet:${KG_LF}  \`\`\`${KG_LF}  \`- **Exports are not streamed.** A large export is built in memory.\`${KG_LF}  \`\`\``,
    `- [ ] AC3: nothing here.${KG_LF}${quoted}`,
  ];
  for (const line of unqualified) assert.deepEqual(rules(kgRun(kgQuoted(line))), [KG_UQ], line);
  const passing = [
    `- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet${KG_LF}  \`- **Exports are not streamed.** A large export is built in memory.\``,
    quoted.replace('`- **Exports are not streamed.** A large export is built in memory.`', '`` - **Exports` are not streamed.** A large export is built in memory. ``'),
    `<!-- - [ ] AC3: x -->${KG_LF}${quoted}`,
    `- [ ] AC3: \`factory/DESIGN.md\` gains, under the Known${KG_LF}  gaps heading, the bullet \`- **Exports are not streamed.** A large export is built in memory.\``,
  ];
  for (const line of passing) assert.deepEqual(rules(kgRun(kgQuoted(line))), [], line);
  const renamed = kgWith((l) => { l[KG_QUOTED] = quoted.replace('AC3', 'AC16a'); l[KG_FIRST] = '- Streaming large exports (AC16a).'; });
  assert.deepEqual(rules(kgRun(renamed)), []);
  assert.deepEqual(rules(kgRun(kgQuoted(`${quoted} <!-- note -->`))), [KG_UNC]);
  assert.deepEqual(rules(kgRun(kgQuoted(quoted.replace('- [ ]', `-${KG_TAB}[ ]`)))), [KG_UNC]);
  assert.deepEqual(rules(kgRun(kgWith((l) => { l[KG_QUOTED] = null; }))), [KG_UNC]);
});

test('Known gaps: one verdict per item, in order, and its first words (AC8)', () => {
  const words = (line: string): string | undefined => kgRun(kgFirst(line)).items[0];
  assert.equal(words('- one two three four five six seven eight nine ten.'), 'one two three four five six seven eight ...');
  assert.equal(words('- one two three four five six seven eight.'), 'one two three four five six seven eight.');
  assert.equal(words(`- Streaming${KG_NEL}large exports.`), 'Streaming large exports.');
  assert.deepEqual(rules(kgRun(kgWith((l) => { l[KG_SECOND] = '- Excel output. no gap: not asked. (AC1)'; }))), [KG_NR]);
  const order = kgRun(kgWith((l) => { l[KG_FIRST] = '- Streaming large exports (AC1).'; l[KG_SECOND] = '- Excel output. no gap: not asked.'; l[KG_THIRD] = '- Rows are arrays of strings.'; }));
  assert.deepEqual(rules(order), [KG_UQ, KG_NR, KG_UNC]);
});

test('Known gaps: the messages, the prefix on the first only, and one knownGapsPath call (AC9)', () => {
  assert.deepEqual(kgRun(KG_UNCOVERED).problems, [{ rule: KG_UNC, message: `${KG_PREFIX} ${kgUncovered('Out of scope', 'Streaming large exports.')}` }]);
  const changing = () => {
    let reads = 0;
    return { get probes() { reads += 1; return reads === 1 ? { knownGaps: 'factory/DESIGN.md' } : { knownGaps: 5 }; } };
  };
  assert.deepEqual(missingKnownGaps({ spec: KG_UNCOVERED, design: KG_DG }, changing()), kgRun(KG_UNCOVERED));
  assert.deepEqual(missingKnownGaps({ spec: KG_SPEC, design: KG_DG }, changing()).problems, []);
  const lacks = (line: string): string => first(kgRun(kgQuoted(line)).problems).message;
  const all = "name factory/DESIGN.md, say Known gaps and quote the bullet's text in a code span of at least 20 letters";
  assert.equal(lacks('- [ ] AC3: a bullet.'), `${KG_PREFIX} ${kgUnqualified('Out of scope', KG_FIRST_WORDS, 'AC3', all)}`);
  assert.equal(lacks('- [ ] AC3: `factory/DESIGN.md` gains a bullet under Known gaps.'), `${KG_PREFIX} ${kgUnqualified('Out of scope', KG_FIRST_WORDS, 'AC3', "quote the bullet's text in a code span of at least 20 letters")}`);
  assert.equal(lacks('- [ ] AC3: `factory/DESIGN.md` gains a bullet.'), `${KG_PREFIX} ${kgUnqualified('Out of scope', KG_FIRST_WORDS, 'AC3', "say Known gaps and quote the bullet's text in a code span of at least 20 letters")}`);
  const two = kgRun(kgWith((l) => { l[KG_FIRST] = '- Streaming large exports.'; l[KG_THIRD] = '- Rows are arrays of strings.'; }));
  assert.deepEqual(two.problems.map((p) => p.message), [`${KG_PREFIX} ${kgUncovered('Out of scope', 'Streaming large exports.')}`, kgUncovered('Assumptions', 'Rows are arrays of strings.')]);
  const short = kgRun(kgSecond('no gap:', 'not asked.'));
  assert.equal(first(short.problems).message, `${KG_PREFIX} ${kgNoReason('Out of scope', 'Excel output. no gap: not asked.')}`);
  const other = missingKnownGaps({ spec: KG_UNCOVERED, design: KG_DG }, { probes: { knownGaps: 'docs/design.md' } });
  assert.equal(first(other.problems).message, `${KG_PREFIX.replace('factory/DESIGN.md', 'docs/design.md')} ${kgUncovered('Out of scope', 'Streaming large exports.', 'docs/design.md')}`);
});

test('Known gaps: each item needs its own cover, and no gap: is not a substring test (AC10)', () => {
  assert.deepEqual(rules(kgRun(KG_UNCOVERED)), [KG_UNC]);
  assert.deepEqual(rules(kgRun(kgSecond('no gaps:'))), [KG_UNC]);
});

test('Known gaps: missingKnownGaps runs in linear time (AC11)', () => {
  const head = KG_K.slice(0, KG_FIRST);
  const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));
  const shapes: Record<string, (size: number) => string> = {
    'FIRST repeated': (size) => md(...head, fill(`${KG_K[KG_FIRST]}${KG_LF}`, size)),
    'one unqualified criterion per item': (size) => {
      const ids = Array.from({ length: Math.ceil(size / 40) }, (_, i) => i + 1);
      return md('## Acceptance criteria', ...ids.map((i) => `- [ ] AC${i}: x.`), '', '## Out of scope', '', ...ids.map((i) => `- x (AC${i}).`));
    },
    'no gap: repeated': (size) => md(...head, `- ${fill('no gap: ', size)}`),
    'backtick runs of growing length': (size) => {
      const runs = [];
      for (let k = 1, total = 0; total < size; total += k + 1, k++) runs.push(`${'`'.repeat(k)}a`);
      return md(...KG_K.slice(0, KG_QUOTED), `${KG_K[KG_QUOTED]} ${runs.join('')}`, ...KG_K.slice(KG_QUOTED + 1));
    },
    'an unclosed comment': (size) => md(...head, '<!--', fill(`${KG_K[KG_FIRST]}${KG_LF}`, size)),
    'an unclosed fence': (size) => md(...head, '```', fill(`Streaming large exports.${KG_LF}`, size)),
    'word repeated': (size) => md(...head, `- ${fill('word ', size)}`),
    'AC1 repeated': (size) => md(...head, `- ${fill('AC1 ', size)}`),
    'indented criterion lines': (size) => md(...KG_K.slice(0, KG_QUOTED + 1), fill(`  more text${KG_LF}`, size), ...KG_K.slice(KG_QUOTED + 1)),
    'paragraphs': (size) => md(...head, fill(`Streaming.${KG_LF}${KG_LF}`, size)),
  };
  for (const [label, make] of Object.entries(shapes)) assertLinear(`Known gaps: ${label}`, (size) => { const spec = make(size); return () => kgRun(spec); });
});

test('Known gaps: probes.knownGaps is off by default, its own last key, and this repository turns it on (AC12)', () => {
  assert.equal(DEFAULT_CONFIG.probes.knownGaps, null);
  const own = mergedConfig({ probes: { knownGaps: 'x.md' } }).probes;
  for (const key of ['anchors', 'traceAnchors', 'testAnchors', 'throwClaims', 'docAnchors'] as const) assert.deepEqual(own[key], DEFAULT_CONFIG.probes[key], key);
  assert.equal(own.knownGaps, 'x.md');
  assert.deepEqual(DEFAULT_CONFIG.probes.anchors.slice(-18, -7), ['archiveLessons', 'missingKnownGaps', 'knownGapsPath', 'missingRootCause', 'missingLensAnswers', 'designTriggers', 'decideDesignTriggers', 'decideRecurrence', 'escalateAt', 'reviewFindingDetails', 'scoreEvalAttempt']);
  for (const name of ['missingKnownGaps', 'knownGapsPath']) assert.equal(DEFAULT_CONFIG.probes.anchors.filter((a) => a === name).length, 1, name);
  const repo = JSON.parse(readFileSync(new URL('../factory/factory.config.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(repo.probes).at(-1), 'knownGaps');
  assert.equal(knownGapsPath(mergeConfig(DEFAULT_CONFIG, repo)), 'factory/DESIGN.md');
});

// Each Boundary probes row of job 337: [label, spec, rules, items (when the row gives them), design].
const KG_UNC_FIRST = '- Streaming large exports.';
const KG_PROBES: [string, string, string[], string[]?, string?][] = [
  ['S1 missing', kgWith((l) => { l[KG_OUT] = null; }), [], [KG_THIRD_WORDS]],
  ['S1 twice', kgWith((l) => l.push('', '## Out of scope', '', '- Anything else.')), [], KG_ITEMS],
  ['S1 stray (upper case)', kgWith((l) => { l[KG_OUT] = '## OUT OF SCOPE'; l[KG_FIRST] = KG_UNC_FIRST; }), [KG_UNC]],
  ['S1 stray (colon)', kgWith((l) => { l[KG_OUT] = '## Out of scope:'; l[KG_FIRST] = KG_UNC_FIRST; }), []],
  ['S1 stray (level three)', kgWith((l) => { l[KG_OUT] = '### Out of scope'; l[KG_FIRST] = KG_UNC_FIRST; }), []],
  ['S1 stray (CRLF)', kgWith(() => {}, '\r\n'), [], KG_ITEMS],
  ['S1 stray (comment)', kgWith((l) => { l[KG_OUT] = `<!--${KG_LF}## Out of scope`; l[KG_FIRST] = KG_UNC_FIRST; l[KG_SECOND] += `${KG_LF}-->`; }), [], [KG_THIRD_WORDS]],
  ['S1 stray (fence)', kgWith((l) => { l[KG_OUT] = `\`\`\`${KG_LF}## Out of scope`; l[KG_FIRST] = KG_UNC_FIRST; l[KG_SECOND] += `${KG_LF}\`\`\``; }), [], [KG_THIRD_WORDS]],
  ['S2 missing', kgWith((l) => { l[KG_ASSUMPTIONS - 1] = l[KG_ASSUMPTIONS] = l[KG_ASSUMPTIONS + 1] = l[KG_THIRD] = null; }), [], [KG_FIRST_WORDS, KG_SECOND_WORDS]],
  ['S2 twice', kgWith((l) => l.push('', '## Assumptions', '', '- Anything else.')), [], KG_ITEMS],
  ['S2 stray (prose)', kgWith((l) => { l[KG_THIRD] = 'Rows are arrays of strings.'; }), [KG_UNC]],
  ['S2 stray (first)', kgWith((l) => { l[KG_OUT] = `## Assumptions${KG_LF}${KG_LF}- Rows are arrays.${KG_LF}${KG_LF}## Out of scope`; l[KG_ASSUMPTIONS - 1] = l[KG_ASSUMPTIONS] = l[KG_ASSUMPTIONS + 1] = l[KG_THIRD] = null; }), [KG_UNC], ['Rows are arrays.', KG_FIRST_WORDS, KG_SECOND_WORDS]],
  ['S3 missing', kgWith((l) => { l[KG_FIRST] = null; }), [], [KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 twice', kgFirst(`${KG_K[KG_FIRST]}${KG_LF}${KG_K[KG_FIRST]}`), [], [KG_FIRST_WORDS, ...KG_ITEMS]],
  ['S3 stray (plus)', kgFirst('+ Streaming large exports (AC3).'), []],
  ['S3 stray (lazy line)', kgFirst(`- Streaming large exports${KG_LF}is left out (AC3).`), []],
  ['S3 stray (indented after a blank)', kgFirst(`${KG_UNC_FIRST}${KG_LF}${KG_LF}  (AC3) covers it.`), []],
  ['S3 stray (paragraphs)', kgWith((l) => { l[KG_FIRST] = `Streaming is left out.${KG_LF}${KG_LF}Excel too.`; l[KG_SECOND] = null; }), [KG_UNC, KG_UNC]],
  ['S3 stray (None.)', kgWith((l) => { l[KG_FIRST] = 'None.'; l[KG_SECOND] = null; }), [], [KG_THIRD_WORDS]],
  ['S3 stray (bold None.)', kgWith((l) => { l[KG_FIRST] = '**None.**'; l[KG_SECOND] = null; }), []],
  ['S3 stray (None: nothing.)', kgWith((l) => { l[KG_FIRST] = 'None: nothing.'; l[KG_SECOND] = null; }), [KG_UNC]],
  ['S3 stray (rule line)', kgFirst(`---${KG_LF}${KG_K[KG_FIRST]}`), []],
  ['S3 stray (level three)', kgFirst(`### Limits${KG_LF}${KG_K[KG_FIRST]}`), []],
  ['S3 stray (commented)', kgFirst('<!-- - Streaming large exports. -->'), [], [KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 stray (fenced)', kgFirst(`\`\`\`${KG_LF}Streaming is left out.${KG_LF}\`\`\``), [KG_UNC]],
  ['S3 stray (trailing comment)', kgFirst('- Streaming large exports. <!-- x -->'), [], [KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 stray (- None.)', kgWith((l) => { l[KG_FIRST] = '- None.'; l[KG_SECOND] = null; }), [], [KG_THIRD_WORDS]],
  ['S3 stray (tab marker)', kgFirst(`${KG_K[KG_FIRST]}${KG_LF}-${KG_TAB}Excel output.`), [KG_UNC], [KG_FIRST_WORDS, 'Excel output.', KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 stray (covered by)', kgFirst(`- Streaming large exports, covered by AC3${KG_LF}which quotes the bullet.`), []],
  ['S3 stray (line of spaces)', kgFirst(`${KG_K[KG_FIRST]}${KG_LF}  ${KG_LF}Excel too.`), [KG_UNC], [KG_FIRST_WORDS, 'Excel too.', KG_SECOND_WORDS, KG_THIRD_WORDS]],
  ['S3 stray (indented - None.)', kgWith((l) => { l[KG_FIRST] = '  - None.'; l[KG_SECOND] = null; }), [], [KG_THIRD_WORDS]],
  ['limit any', kgFirst('- Anything at all (AC3).'), []],
  ['id lower', kgFirst('- Streaming large exports (ac3).'), []],
  ['id suffix', kgFirst('- Streaming large exports (AC3a).'), [KG_UNC]],
  ['id longer', kgFirst('- Streaming large exports (AC30).'), [KG_UNC]],
  ['id unknown', kgFirst('- Streaming large exports (AC9).'), [KG_UNC]],
  ['id two', kgFirst('- Streaming large exports (AC1, AC3).'), []],
  ['S4 missing', kgWith((l) => { l[KG_SECOND] = null; }), [], [KG_FIRST_WORDS, KG_THIRD_WORDS]],
  ['S4 twice', kgWith((l) => { l[KG_SECOND] = `${l[KG_SECOND]}${KG_LF}${l[KG_SECOND]}`; }), []],
  ['S4 stray (space before colon)', kgSecond('no gap :'), [KG_UNC]],
  ['S4 stray (title case)', kgSecond('No Gap:'), []],
  ['S4 stray (bold)', kgSecond('**no gap:**'), []],
  ['S4 stray (hyphen)', kgSecond('no-gap:'), [KG_UNC]],
  ['S4 stray (plural)', kgSecond('no gaps:'), [KG_UNC]],
  ['S4 stray (joined)', kgSecond('nogap:'), [KG_UNC]],
  ['S4 stray (no-break space)', kgSecond(`no${KG_NBSP}gap:`), []],
  ['S4 stray (tab)', kgSecond(`no${KG_TAB}gap:`), []],
  ['S4 stray (carriage return)', kgSecond(`no${KG_CR}gap:`), []],
  ['S4 stray (U+0085)', kgSecond(`no${KG_NEL}gap:`), []],
  ['S4 stray (short reason and a citation)', kgWith((l) => { l[KG_SECOND] = '- Excel output. no gap: not asked. (AC1)'; }), [KG_NR]],
  ['other any', kgWith((l) => { l[KG_SECOND] = `- Anything. no gap: ${KG_REASON}`; }), []],
  ['reason digits', kgSecond('no gap:', '1234567890 1234567890 12'), [KG_NR]],
  ['reason edge', kgSecond('no gap:', 'abcde fghij klmno pqrst'), []],
  ['reason past', kgSecond('no gap:', 'abcde fghij klmno pqrs'), [KG_NR]],
  ['S5 missing', kgWith((l) => { l[KG_QUOTED] = null; }), [KG_UNC]],
  ['S5 twice', kgQuoted(`- [ ] AC3: nothing here.${KG_LF}${KG_K[KG_QUOTED]}`), [KG_UQ]],
  ['S5 stray (path case)', kgQuoted(KG_K[KG_QUOTED].replace('factory/DESIGN.md', 'factory/design.md')), [KG_UQ]],
  ['S5 stray (Known_gaps)', kgQuoted(KG_K[KG_QUOTED].replace('Known gaps', 'Known_gaps')), [KG_UQ]],
  ['S5 stray (quote fenced)', kgQuoted(`- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet:${KG_LF}  \`\`\`${KG_LF}  \`- **Exports are not streamed.** A large export is built in memory.\`${KG_LF}  \`\`\``), [KG_UQ]],
  ['S5 stray (quote indented)', kgQuoted(`- [ ] AC3: \`factory/DESIGN.md\` gains, under \`## Known gaps\`, the bullet${KG_LF}  \`- **Exports are not streamed.** A large export is built in memory.\``), []],
  ['S5 stray (double backticks)', kgQuote('` - **Exports` are not streamed.** A large export is built in memory. `'), []],
  ['S5 stray (commented criterion before)', kgQuoted(`<!-- - [ ] AC3: x -->${KG_LF}${KG_K[KG_QUOTED]}`), []],
  ['S5 stray (cut)', kgQuoted('- [ ] AC3: a bullet.'), [KG_UQ]],
  ['S5 stray (split)', kgQuoted(`- [ ] AC3: \`factory/DESIGN.md\` gains, under the Known${KG_LF}  gaps heading, the bullet \`- **Exports are not streamed.** A large export is built in memory.\``), []],
  ['S5 stray (trailing comment)', kgQuoted(`${KG_K[KG_QUOTED]} <!-- note -->`), [KG_UNC]],
  ['S5 stray (tab after the marker)', kgQuoted(KG_K[KG_QUOTED].replace('- [ ]', `-${KG_TAB}[ ]`)), [KG_UNC]],
  ['cid suffix', kgWith((l) => { l[KG_QUOTED] = defined(l[KG_QUOTED]).replace('AC3', 'AC16a'); l[KG_FIRST] = '- Streaming large exports (AC16a).'; }), []],
  ['bullet any', kgQuote('- anything with twenty letters here'), []],
  ['bullet edge', kgQuote('abcde fghij klmno pqrst'), []],
  ['bullet past', kgQuote('abcde fghij klmno pqrs'), [KG_UQ]],
  ['id same', KG_SPEC, [], KG_ITEMS],
  ['id other criterion', kgFirst('- Streaming large exports (AC2).'), [KG_UQ]],
  ['S6 missing', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = null; })],
  ['S6 twice', KG_UNCOVERED, [KG_UNC], undefined, dgWith((l) => l.push('', '## Known gaps'))],
  ['S6 stray (lower case)', KG_UNCOVERED, [KG_UNC], undefined, dgWith((l) => { l[2] = '## known gaps'; })],
  ['S6 stray (fence)', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = `\`\`\`${KG_LF}## Known gaps`; l[4] += `${KG_LF}\`\`\``; })],
  ['S6 stray (comment)', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = `<!--${KG_LF}## Known gaps${KG_LF}-->`; })],
  ['S6 stray (level three)', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = '### Known gaps'; })],
  ['S6 stray (colon)', KG_UNCOVERED, [], [], dgWith((l) => { l[2] = '## Known gaps:'; })],
  ['S6 stray (tab)', KG_UNCOVERED, [KG_UNC], undefined, dgWith((l) => { l[2] = `## Known gaps${KG_TAB}`; })],
  ['S6 stray (heading alone)', KG_UNCOVERED, [KG_UNC], undefined, '## Known gaps\n'],
];

test('Known gaps: every Boundary probes row of job 337', () => {
  for (const [label, spec, expected, items, design = KG_DG] of KG_PROBES) {
    const result = kgRun(spec, design);
    assert.deepEqual(rules(result), expected, label);
    if (items) assert.deepEqual(result.items, items, label);
  }
});

// Probes beyond the spec's table, for the build note.
test('Known gaps: hostile inputs beyond the spec hold or stay silent', () => {
  assert.deepEqual(rules(kgRun(kgFirst('- Streaming large exports (ＡＣ３).'))), [], 'fullwidth AC3 reads as AC3 after NFKC');
  assert.deepEqual(rules(kgRun(kgFirst(`- Streaming large exports (AC${String.fromCharCode(0x200b)}3).`))), [], 'a zero-width space inside the id is removed');
  assert.deepEqual(rules(kgRun(kgFirst('- Streaming large exports (AC3ı).'))), [KG_UNC], 'a dotless i is no suffix letter');
  assert.deepEqual(rules(kgRun(kgFirst('- Streaming large exports (`AC3`).'))), [], 'a backticked id still cites');
  assert.deepEqual(rules(kgRun(kgSecond('no gap:', 'ééééé ééééé ééééé ééééé ééééé'))), [KG_NR], 'non-ASCII letters do not count');
  assert.deepEqual(kgRun(KG_UNCOVERED, `${String.fromCharCode(0xfeff)}${KG_DG}`).problems.length, 1, 'a byte-order mark before the design');
  assert.deepEqual(missingKnownGaps({ spec: KG_UNCOVERED, design: KG_DG }, { probes: { knownGaps: 'constructor' } }).problems.length, 1, 'any relative name is a path');
});
