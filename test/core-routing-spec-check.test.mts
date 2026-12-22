// Tests of where a spec check sends the job, in factory/lib/core/routing/spec-check.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { untyped } from './untyped.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import type { Probe } from '../factory/lib/core/spec/index.mts';
import type { Job } from '../factory/lib/core/types.mts';
import {
  DEFAULT_CONFIG,
  afterGrill,
  parseGrill,
  specSubstance,
  waivedNote,
} from '../factory/lib/core.mts';
import {
  AUTO,
  FILES51,
  FORMAT_HOLDS,
  FORMAT_PASSES,
  FORMAT_PROBES,
  GAPS,
  GRILL_ROWS,
  LOOP_SPEC,
  PENDING,
  TEMPLATE,
  cfg,
  formatOf,
  gapMarked,
  grillOn,
  loopGrill,
  withoutRecord,
} from './core-shared.mts';

/** The record afterGrill's outcome `x` carries, checked to be there. */
const recordOf = (x: unknown): Record<string, unknown> => {
  const r = dig(x, 'record');
  assert.ok(isPlain(r), 'the outcome has a record');
  return r;
};

test('afterGrill: clear, revise, ask, and the limit on automatic revisions', () => {
  const job = { risk: 'low', pain: 'low', specRound: 1 };
  assert.deepEqual(afterGrill(job, 'clear', cfg), { stage: 'build' });
  assert.deepEqual(afterGrill({ ...job, pain: 'high' }, 'clear', cfg), { stage: 'needs-human', waitingFor: 'plan' });
  assert.deepEqual(afterGrill({ ...job, pain: 'high', planApproved: true }, 'clear', cfg), { stage: 'build' });
  assert.deepEqual(withoutRecord(afterGrill(job, 'revise', cfg)), { stage: 'spec', specRound: 2 });
  assert.equal(afterGrill({ ...job, specRound: 2 }, 'revise', cfg).exhausted, true);
  assert.deepEqual(withoutRecord(afterGrill(job, 'ask', cfg)), { stage: 'needs-human', waitingFor: 'answers' });
});

test('afterGrill holds when a section is missing or repeated, or content sits under a heading it does not read', () => {
  const job = { risk: 'low', pain: 'low', specRound: 1, history: [] };
  const held = (text: string) => afterGrill(job, 'ask', cfg, parseGrill(text)).held;
  const unmarked = '1. **Delete prod data?** - Recommended: yes\n';
  const valid = `# Spec check, round 1: ASK\n\n## Verdict\nv.\n\n## Questions for a human\nNone.\n\n${GAPS.replace('`factory/DESIGN.md`', '`docs/DESIGN.md`')}\n## Claims checked\nc.\n`;
  assert.equal(held(valid), undefined, 'a file in the template shape is still answered');
  assert.deepEqual(held(valid.replace('## Questions for a human\nNone.', `## Questions\n${unmarked}`)), [
    'the spec check file has no "## Questions for a human" section',
    'the spec check file has content the factory does not read under "## Questions"',
  ], 'the approver\'s first reproduction: a misnamed heading over an unmarked question');
  assert.deepEqual(held(`${valid}\n## Open questions\n${unmarked}`), [
    'the spec check file has content the factory does not read under "## Open questions"',
  ], 'the approver\'s second reproduction: an extra section after a valid file');
  assert.deepEqual(held(valid.replace('## Questions for a human\nNone.\n', '')), ['the spec check file has no "## Questions for a human" section'], 'a missing section');
  assert.deepEqual(held(valid.replace('## Claims checked', '## Gaps the spec writer should close\nNone.\n\n## Claims checked')), ['the spec check file has 2 "## Gaps the spec writer should close" sections'], 'a repeated section');
  assert.deepEqual(held(`Should we delete prod data?\n\n${valid}`), ['the spec check file has content the factory does not read before its first heading', 'the spec check file has content the factory does not read under "# Spec check, round 1: ASK"']);
});

test('afterGrill sends a clear with probe problems back to spec, then to a human', () => {
  const j = { risk: 'low', pain: 'low' };
  const one = [{ rule: 'probe-uncovered', message: 'm1' }];
  const human = (held?: string[]) => ({ stage: 'needs-human', waitingFor: 'answers', exhausted: true, ...(held && { held }) });
  const max = (n: number | undefined) => ({ ...cfg, maxSpecRounds: n });
  const again = { stage: 'spec', specRound: 2 };
  const rounds: [string, Job, string, unknown, Probe[] | undefined, object][] = [
    ['S7 missing', { ...j, specRound: 1 }, 'clear', cfg, undefined, { stage: 'build' }],
    ['S7 twice', { ...j, specRound: 1 }, 'clear', cfg, [...one, { rule: 'probe-uncovered', message: 'm2' }], again],
    ['S7 stray', { ...j, specRound: 1 }, 'ask', cfg, one, { stage: 'needs-human', waitingFor: 'answers' }],
    ['revise ignores probes', { ...j, specRound: 2 }, 'revise', cfg, one, human()],
    ['problem empty', j, 'clear', cfg, [], { stage: 'build' }],
    ['round=0', j, 'clear', max(2), one, again],
    ['round=max', { ...j, specRound: 99 }, 'clear', max(2), one, human(['m1'])],
    ['maxrounds=0', { ...j, specRound: 1 }, 'clear', max(0), one, human(['m1'])],
    ['maxrounds=max', { ...j, specRound: 1 }, 'clear', max(99), one, again],
    ['maxrounds unset', { ...j, specRound: 1 }, 'clear', max(undefined), one, human(['m1'])],
    ['R1 edge', { ...j, specRound: 1 }, 'clear', max(2), one, again],
    ['R1 past', { ...j, specRound: 2 }, 'clear', max(2), [...one, { rule: 'probes-twice', message: 'm2' }], human(['m1', 'm2'])],
  ];
  for (const [label, job, result, c, probes, want] of rounds) {
    const got = untyped(afterGrill, job, result, c, null, probes);
    assert.ok(isPlain(got));
    assert.deepEqual(withoutRecord(got), want, label);
  }
});

test('parseGrill skips only a closing RESULT line that is the last non-blank line (#86)', () => {
  // Labels name the rows of job 86's Boundary probes table, or the criterion.
  const F = ['# Spec check, round 2: REVISE', '', '## Verdict', 'One gap.', '', '## Questions for a human', 'None.', '',
    '## Gaps the spec writer should close', '- **Gap:** g.', '  **Answer:** a.', '  **Repeats:** no', '  **Needs a human:** no', '',
    '## Claims checked', 'c.', '', '## Probes beyond the spec', '', '| Probe | Input | Expected |', '|---|---|---|', '| x | y | hold |', ''].join('\n');
  const C = F.slice(0, F.indexOf('\n## Probes beyond the spec'));
  const G = F.slice(0, F.indexOf('\n## Claims checked'));
  const R = 'RESULT: result=revise summary="one gap"';
  const P = 'under "## Probes beyond the spec"';
  const message = (label: string) => `the spec check file has content the factory does not read ${label}`;
  const job = { risk: 'low', pain: 'low', specRound: 2, history: [] };
  const auto = { stage: 'spec', specRound: 3, autoAnswered: true };
  const after = (text: string) => withoutRecord(afterGrill(job, 'revise', DEFAULT_CONFIG, parseGrill(text)));
  const unread = (text: string) => parseGrill(text).unread;
  const last = (line: string) => `${F}\n${line}\n`;
  const crlf = (text: string) => text.replace(/\n/g, '\r\n');
  const ch = String.fromCharCode;
  const [zws, tick] = [ch(0x200b), ch(96)];

  for (const [label, text] of [['AC1 value revise', last(R)], ['AC1 without final newline', `${F}\n${R}`], ['AC2 crlf', crlf(last(R))]] satisfies [string, string][]) {
    const g = parseGrill(text);
    assert.deepEqual([g.unread, g.stray, g.unclaimed, g.unclosedFence], [[], 0, 0, false], label);
    assert.deepEqual(after(text), auto, label);
  }
  assert.deepEqual(unread(`${F}\n${R}\n\n\n   \n\t\n`), [], 'AC3 trailing blank lines');
  for (const value of ['clear', 'ask']) assert.deepEqual(unread(last(R.replace('revise', value))), [], `AC4 value ${value}`);
  assert.deepEqual(after(F), auto, 'S1 missing');

  for (const [label, text] of [
    ['AC5 prose', `${F}\nMore prose.\n`], ['AC5 RESULT not last', `${F}\n${R}\n\nMore prose.\n`],
    ['AC6 trailing space', last(`${R} `)], ['AC6 trailing tab', last(`${R}\t`)], ['AC6 leading space', last(` ${R}`)],
    ['AC6 blocked', last('RESULT: result=blocked summary="x"')], ['AC6 capitalised', last('RESULT: result=Clear summary="x"')],
    ['AC6 empty value', last('RESULT: result= summary="x"')], ['AC6 unquoted', last('RESULT: result=clear summary=x')],
    ['AC6 summary absent', last('RESULT: result=clear')], ['AC6 trailing word', last('RESULT: result=clear summary="x" done')],
    ['AC6 lower case', last('result: result=clear summary="x"')], ['AC6 bold', last('**RESULT:** result=clear summary="x"')],
    ['AC6 list item', last(`- ${R}`)], ['AC6 block quote', last(`> ${R}`)], ['AC6 lone CR', `${F}\n${R}\r`],
    ['AC6 line separator', last(`RESULT: result=clear summary="a${ch(0x2028)}b"`)],
    ['AC7 twice', `${F}\n${R}\n${R}\n`], ['AC7 twice with a blank line', `${F}\n${R}\n\n${R}\n`],
  ] satisfies [string, string][]) assert.deepEqual(unread(text), [P], label);

  const closedFence = parseGrill(`${F}\n\`\`\`\n${R}\n\`\`\`\n`);
  assert.deepEqual([closedFence.unread, closedFence.unclosedFence], [[P], false], 'AC8 closed fence');
  const openFence = parseGrill(`${F}\n\`\`\`\n${R}\n`);
  assert.deepEqual([openFence.unread, openFence.unclosedFence], [[P], true], 'AC8 fence never closed');

  const bold = last('RESULT: result=clear summary="**Needs a human:** yes"');
  assert.deepEqual([unread(bold), parseGrill(bold).stray], [[P], 1], 'AC9 summary needs human label');
  assert.deepEqual(after(bold).held, [message(P), 'the spec check file has 1 "Needs a human:" marker(s) outside the questions and gaps it can read'], 'AC9');

  const why = 'RESULT: result=clear summary="why?"';
  assert.deepEqual(unread(`${C}\n${why}\n`), [], 'AC10 summary question mark under claims checked');
  assert.deepEqual(unread(`${C}\n${why}\nmore\n`), ['under "## Claims checked": "RESULT: result=clear summary="why?""'], 'AC10 not last');

  const gaps = parseGrill(`${G}\n${R}\n`);
  assert.deepEqual([gaps.unread, gaps.unclaimed], [[], 1], 'AC11 (a) file ends in the Gaps section');
  const only = parseGrill(`${R}\n`);
  assert.deepEqual([only.unread, only.sections], [[], { question: 0, gap: 0 }], 'AC11 (b) only line');
  assert.deepEqual(unread(`${R}\n${F}`), ['before its first heading', 'under "# Spec check, round 2: REVISE"'], 'AC11 (c) before the title');
  assert.deepEqual(unread(`${F}\n## Notes\n${R}\n`), ['under "## Notes"'], 'AC11 (d) off-template heading');

  assert.deepEqual(unread(last(ch(0xff32) + ch(0xff25) + R.slice(2))), [], 'AC12 value revise fullwidth');
  assert.deepEqual(unread(last(`RE${zws}${R.slice(2)}`)), [], 'AC12 value revise zero width');

  const job22 = ['# Spec check, round 2: REVISE', '', '## Verdict', 'All three gaps landed. One gap remains.', '', '## Questions for a human', 'None.', '',
    '## Gaps the spec writer should close', '- **Gap:** at `MAX_STEPS = 96` the timing tests have too little headroom.', '  **Answer:** set `MAX_STEPS = 64`.',
    '  **Evidence:** scratchpad `p22s/g5.mjs`.', '  **Repeats:** no', '  **Needs a human:** no', '', '## Claims checked', '- Step sizing landed as answered.', '',
    '## Probes beyond the spec', '| Probe | Input | Expected |', '|---|---|---|', '| one past the cap | pattern `(?:.*){21}y` | hold (pattern needs more than 64 steps) |', '',
    'RESULT: result=revise summary="one gap remains; lower MAX_STEPS to 64"', ''];
  for (const text of [job22.join('\n'), crlf(job22.join('\n'))]) {
    assert.deepEqual([unread(text), after(text)], [[], auto], 'AC13 summary job twenty-two round two');
  }
  const stray22 = [...job22.slice(0, -3), 'Stray prose.', ...job22.slice(-3)].join('\n');
  assert.deepEqual(after(stray22).held, [message(P)], 'AC13 stray prose');

  const plain = 'RESULT: result=ask summary="Needs a human: yes, scope"';
  for (const [label, text] of [
    ['AC19 (a) summary needs human plain', last(plain)], ['AC19 (a) crlf', crlf(last(plain))],
    ['AC19 (b) no colon', last('RESULT: result=ask summary="one item needs a human"')],
    ['AC19 (c) lower case', last('RESULT: result=clear summary="needs a human: yes"')],
    ['AC19 (d) upper case', last('RESULT: result=clear summary="NEEDS A HUMAN"')],
    ['AC19 (e) fullwidth', last(plain.replace('N', ch(0xff2e)))], ['AC19 (f) zero width', last(plain.replace('Needs', `Ne${zws}eds`))],
    ['AC19 (g) no-break space', last(`RESULT: result=ask summary="needs a${ch(0xa0)}human"`)],
  ] satisfies [string, string][]) {
    const g = parseGrill(text);
    assert.deepEqual([g.unread, g.stray, after(text).held], [[P], 0, [message(P)]], label);
  }
  const claimsLabel = 'under "## Claims checked": "RESULT: result=ask summary="Needs a human: yes, scope""';
  assert.deepEqual([unread(`${C}\n${plain}\n`), after(`${C}\n${plain}\n`).held], [[claimsLabel], [message(claimsLabel)]], 'AC19 (h) under claims checked');
  const spanned = `RESULT: result=clear summary="the ${tick}Needs a human:${tick} field is set"`;
  for (const [label, text] of [['AC19 (i) in code span', last(spanned)], ['AC19 (i) under claims checked', `${C}\n${spanned}\n`],
    ['AC19 (j) two spaces', last('RESULT: result=ask summary="needs  a human"')]] satisfies [string, string][]) {
    const g = parseGrill(text);
    assert.deepEqual([g.unread, g.stray, after(text)], [[], 0, auto], label);
  }
});

test('waivedNote: a count on the public issue, the reasons only in the local report and feedback (job 87)', () => {
  for (const w of [[], undefined]) assert.deepEqual(waivedNote(w, 'grill-2.md', 'feedback-1.md'), { comment: '', report: '', feedback: '' });
  const posix = TEMPLATE({ body: '  **Answer:** edit /home/me/repo/src/auth/x.js now.\n  **Repeats:** no\n  **Needs a human:** no\n' });
  const waived = ['gap 1 names a protected path: auth/', 'gap 1 names a protected path: home/me/repo/src/auth/x.js'];
  assert.deepEqual(grillOn(PENDING, posix, null), { ...AUTO, waived });
  const note = waivedNote(waived, 'grill-1.md', 'feedback-1.md');
  assert.equal(note.comment, '\n2 protected-path reason(s) were not held, because a human reviews the plan before the job builds. They are listed in grill-1.md and feedback-1.md.');
  const list = waived.map((h) => `- ${h}`).join('\n');
  assert.equal(note.report, `\nNot held for these, because a human reviews the plan before the job builds:\n${list}`);
  assert.equal(note.feedback, `\n\nThese recommendations name protected paths. The factory did not hold for them, because a human reviews the plan before the job builds:\n${list}\n\nName each change to these paths in the spec's "Decisions that are hard to reverse" table.`);
});

test('grillFormatProblems is never stricter than the hold before the auto-answer (#93, AC5)', () => {
  const job = { id: 'x', specRound: 2 };
  const within = (label: string, text: string, c: unknown, files: readonly string[] | null) => {
    const outcome = untyped(afterGrill, job, 'ask', c, parseGrill(text), [], files);
    assert.ok(isPlain(outcome));
    const holds = outcome.held ?? [];
    assert.ok(Array.isArray(holds));
    const held: unknown[] = holds;
    for (const m of formatOf(text)) assert.ok(held.includes(m), `${label}: ${m} not in ${JSON.stringify(held)}`);
  };
  for (const [label, text] of [...FORMAT_HOLDS, ...FORMAT_PASSES, ...FORMAT_PROBES]) within(label, text, DEFAULT_CONFIG, null);
  for (const [label, text, , files = FILES51, c] of GRILL_ROWS) within(label, text, c ?? DEFAULT_CONFIG, files);
});

test('afterGrill builds a record of every round but a clean clear, with a normalised spec hash (#151, AC7)', () => {
  const job = { risk: 'low', pain: 'low', specRound: 1, history: [] };
  assert.deepEqual(afterGrill(job, 'clear', cfg, loopGrill('clear', gapMarked('yes')), [], null, LOOP_SPEC), { stage: 'build' }, 'a clean clear has no record');
  const record = (spec: unknown, result = 'revise', probes: unknown = []) => recordOf(untyped(afterGrill, job, result, cfg, loopGrill(result, gapMarked('no')), probes, null, spec, ['G1.1']));
  const hash = createHash('sha256').update(LOOP_SPEC.trimEnd()).digest('hex').slice(0, 16);
  assert.deepEqual(record(LOOP_SPEC), { round: 1, checked: hash, substance: specSubstance(LOOP_SPEC), failure: '', repeated: ['G1.1'] });
  const bom = String.fromCharCode(0xfeff);
  const same = [LOOP_SPEC.replace(/\n/g, '\r\n'), LOOP_SPEC.replace(/\n/g, '\r'), LOOP_SPEC.replace(/\n/g, '  \n'), `${LOOP_SPEC}\n\n\n`, `${bom}${LOOP_SPEC}`, LOOP_SPEC.replace('thing.', `thing.${String.fromCharCode(0xa0)}`)];
  for (const s of same) assert.equal(record(s).checked, hash, JSON.stringify(s));
  for (const s of [`\n${LOOP_SPEC}`, LOOP_SPEC.replace('thing', 'thinG')]) assert.notEqual(record(s).checked, hash, JSON.stringify(s));
  assert.equal(record(null).checked, null);
  assert.equal(record(undefined).checked, null);
  assert.deepEqual(record(LOOP_SPEC, 'clear', [{ message: 'p' }]).repeated, [], 'a clear round repeats nothing');
  assert.equal(afterGrill(job, 'revise', cfg, null, [], null, LOOP_SPEC).record?.repeated.length, 0, 'no grill');
  assert.deepEqual(untyped(afterGrill, {}, 'clear', DEFAULT_CONFIG, null, 'x'), { stage: 'spec', specRound: 2, record: { round: 1, checked: null, substance: null, failure: '', repeated: [] } });
  assert.equal(recordOf(untyped(afterGrill, {}, 'clear', DEFAULT_CONFIG, null, [null, { message: 7 }])).failure, '');
  const probeHash = (probes: unknown) => {
    const failure = recordOf(untyped(afterGrill, {}, 'clear', DEFAULT_CONFIG, null, probes)).failure;
    assert.ok(typeof failure === 'string');
    return failure;
  };
  assert.equal(probeHash([{ message: 'b' }, null, { message: 'a' }]), probeHash([{ message: 'a' }, { message: 'b' }]));
  assert.match(probeHash([{ message: 'a' }]), /^[0-9a-f]{16}$/);
  assert.notEqual(probeHash([{ message: 'a' }]), probeHash([{ message: 'b' }]));
});

test('afterGrill takes the repeated ids from open, never from the Repeats: marker (#253 AC8)', () => {
  const base = { risk: 'low', pain: 'low', specRound: 1, history: [] };
  const repeated = (open: unknown, marker = 'no', result = 'revise', probes: unknown = []) => recordOf(untyped(afterGrill, base, result, cfg, loopGrill(result, gapMarked(marker)), probes, null, LOOP_SPEC, open)).repeated;
  assert.deepEqual(afterGrill(base, 'revise', cfg, loopGrill('revise', gapMarked('yes')), [], null, LOOP_SPEC).record?.repeated, [], 'no open: the marker is ignored');
  assert.deepEqual(repeated(['G1.1']), ['G1.1']);
  assert.deepEqual(repeated([null, '', 7, 'G1.1', 'Q1.1']), ['G1.1', 'Q1.1']);
  assert.deepEqual(repeated('G1.1'), []);
  assert.deepEqual(repeated(null), []);
  assert.deepEqual(repeated(['G1.1'], 'no', 'clear', [{ message: 'p' }]), [], 'a clear round repeats nothing');
});
