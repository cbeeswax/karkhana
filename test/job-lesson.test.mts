// End-to-end tests of the job program: the lesson command and the memory of mistakes, in factory/cli/job/lesson.mts and lesson-tickets.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dig } from '../factory/lib/core/values.mts';
import {
  CLEAR_GRILL,
  FORMAT_LESSON,
  HUMAN_GRILL,
  PARSE_LESSON,
  PROBED_SPEC,
  READABLE_GRILL,
  UNREADABLE_GRILL,
  WAITS,
  review,
  withLessonRow,
} from './job-fixtures.mts';
import {
  createJob,
  jobText,
  list,
  makeHost,
  makeRepo,
  memoryFiles,
  passAllReviews,
  present,
  reviseSpec,
  specDone,
  storedLesson,
  toBuild,
  unrecorded,
  withEarlier,
} from './job-harness.mts';

test('memory: mistakes are recorded, a lesson is learned, and the next job is briefed with it', () => {
  const r = makeRepo();
  try {
    const first = toBuild(r, 'First job');
    specDone(r, first);
    r.job('gate', first);
    r.commit(first, 'a.txt', 'v1\n');
    r.job('gate', first);
    r.jobFile(first, 'review-1-code.md', review('fail', 'duplicated a helper'));
    r.jobFile(first, 'review-1-qa.md', review('pass', 'ok'));
    r.job('verdict', first, 'code', 'fail', '--summary', 'duplicated the date helper');
    r.job('verdict', first, 'qa', 'pass');
    r.commit(first, 'a.txt', 'v2\n');
    r.job('gate', first);
    passAllReviews(r, first);
    const merged = r.job('approve', first, '--decision', 'merge', '--reason', 'ok');
    assert.match(merged.out, /made 2 mistake\(s\) along the way/);
    assert.match(merged.out, /factory-retro/);
    const s = r.state(first);
    assert.deepEqual(present(s.mistakes).map((m) => m.kind), ['gate-failure', 'review-fail:code']);
    assert.equal(s.learn, 'pending');
    assert.equal(JSON.parse(r.job('queue').out).toLearn[0].id, first);

    assert.match(r.job('lesson', 'add', '--job', first, '--agents', 'builder', '--surfaces', 'logic', '--text', 'Dates are formatted with formatDate in src/lib/format.js; do not add another formatter.').out, /Added lesson L1/);
    assert.equal(r.job('lesson', 'add', '--text', 'too short').code, 1);
    assert.equal(r.job('lesson', 'add', '--agents', 'nobody', '--text', 'A perfectly long lesson about something.').code, 1);
    assert.equal(r.job('learned', first).code, 0);
    assert.equal(r.state(first).learn, 'done');
    assert.match(readFileSync(join(r.root, 'factory', 'LESSONS.md'), 'utf8'), /formatDate/);

    const second = toBuild(r, 'Second job');
    assert.match(readFileSync(join(r.root, 'factory', 'jobs', second, 'brief.md'), 'utf8'), /\*\*Builder\*\*\n- Dates are formatted with formatDate/);
    assert.match(jobText(r, second, 'brief-builder.md'), /\*\*Builder\*\*\n- Dates are formatted with formatDate/);
    assert.doesNotMatch(jobText(r, second, 'brief-reviewers.md'), /formatDate/);

    const other = toBuild(r, 'Docs only job', ['--risk', 'low', '--surfaces', 'docs']);
    assert.doesNotMatch(readFileSync(join(r.root, 'factory', 'jobs', other, 'brief.md'), 'utf8'), /formatDate/, 'lessons are only shown where they apply');

    r.job('lesson', 'seen', 'L1', '--job', second);
    assert.match(r.job('lesson', 'seen', 'L1').out, /gone wrong 3 times\. Advice is not working/);
    assert.equal(JSON.parse(r.job('stats').out).lessonsToPromote[0].id, 'L1');
    assert.match(readFileSync(join(r.root, 'factory', 'LESSONS.md'), 'utf8'), /## Waiting for a check/);
  } finally { r.cleanup(); }
});

test('memory: lesson edit rewords or retags a lesson and keeps its seen count and jobs (#92)', () => {
  const r = makeRepo();
  const memory = () => ['memory/lessons.json', 'LESSONS.md'].map((f) => readFileSync(join(r.root, 'factory', f), 'utf8'));
  const lesson = () => JSON.parse(present(memory()[0]))[0];
  try {
    const first = toBuild(r, 'First job');
    const oldText = 'Dates are formatted with formatDate in src/lib/format.js; do not add another formatter.';
    const newText = 'Format every date with formatDate from src/lib/format.js and never write a second formatter.';
    assert.equal(r.job('lesson', 'add', '--job', first, '--agents', 'builder', '--text', oldText).code, 0);
    assert.equal(r.job('lesson', 'seen', 'L1').code, 0);

    const edited = r.job('lesson', 'edit', 'L1', '--text', newText);
    assert.equal(edited.code, 0);
    assert.match(edited.out, /^Edited lesson L1 \(seen=2 kept\)\.$/m);
    assert.deepEqual([lesson().text, lesson().seen, lesson().jobs], [newText, 2, [first]]);
    assert.ok(present(memory()[1]).includes(newText) && !present(memory()[1]).includes(oldText));
    assert.ok(r.job('lesson', 'list').out.includes(`L1  seen=2  [builder]\n     ${newText}`));

    assert.equal(r.job('lesson', 'edit', 'L1', '--agents', 'spec,grill').code, 0);
    assert.equal(r.job('lesson', 'edit', 'L1', '--surfaces', 'logic,pii').code, 0);
    assert.deepEqual([lesson().agents, lesson().surfaces], [['spec', 'grill'], ['logic', 'pii']]);
    assert.equal(r.job('lesson', 'edit', 'L1', '--surfaces', '').code, 0);
    assert.deepEqual([lesson().surfaces, lesson().text, lesson().seen], [[], newText, 2]);

    const valid = 'A perfectly valid lesson about something else entirely.';
    const usage = 'lesson edit <id> [--text "..."] [--agents <csv>] [--types <csv>] [--surfaces <csv>]';
    const noJob = 'lesson edit does not take --job: an edit is not a sighting (use lesson seen).';
    const needs = (flag: string) => `--${flag} needs a value; give "" to clear it.`;
    const failures = [
      [['L1', '--text'], '--text needs a value.'],
      [['L1', '--types'], needs('types')], [['L1', '--agents'], needs('agents')], [['L1', '--surfaces'], needs('surfaces')],
      [['L1'], 'Nothing to change: give text, agents, types or surfaces.'],
      [['L99', '--text', valid], 'No lesson L99'],
      [['L1', '--text', valid, '--job', first], noJob], [['L1', '--text', valid, '--job', 'nosuch'], noJob], [['L1', '--text', valid, '--job'], noJob],
      [[], usage],
      [['--job', 'x'], usage], [['L1', '--job', '--types'], noJob], [['L1', '--text', '--types'], '--text needs a value.'], [['L99', '--types'], needs('types')],
    ] satisfies [string[], string][];
    const before = memory();
    for (const [args, message] of failures) {
      const out = r.job('lesson', 'edit', ...args);
      assert.notEqual(out.code, 0, args.join(' '));
      assert.ok(out.out.includes(message), `${args.join(' ')}: ${out.out}`);
      assert.deepEqual(memory(), before, `${args.join(' ')} leaves the lesson files alone`);
    }
    assert.ok(r.job('lesson').out.includes(`[--job <job>]\n       ${usage}\n       lesson seen <id>`), 'the edit line sits between add and seen');
  } finally { r.cleanup(); }
});

test('memory: a lesson seen three times waits for a check, and draft, landed and file work without GitHub (#152)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON).code, 0);
    assert.equal(r.job('lesson', 'seen', 'L1').out.trim(), 'Lesson L1 has now gone wrong 2 times.');
    const duplicate = r.job('lesson', 'add', '--text', FORMAT_LESSON);
    assert.equal(duplicate.out.trim(), `That lesson already exists as L1; counted it as happening again.\n${WAITS('L1', 3, 'slop-rule')}`);
    assert.ok(r.job('lesson', 'list').out.includes('L1  seen=3  [builder] surfaces=logic  waiting slop-rule, not filed\n'));
    const md = present(memoryFiles(r)[1]);
    const title = `Turn lesson L1 into a check (slop-rule): ${[...FORMAT_LESSON].slice(0, 60).join('')}...`;
    assert.ok(md.includes(`## Waiting for a check\n\n### ${title}\n\nTicket: not filed yet\n\nA lesson in the factory's memory has gone wrong 3 times`), md);
    const queue = JSON.parse(r.job('queue').out);
    assert.deepEqual(queue.lessonsWithoutTicket, [{ id: 'L1', title }]);
    assert.equal(Object.keys(queue).indexOf('lessonsWithoutTicket'), Object.keys(queue).indexOf('toLearn') + 1);
    const stats = JSON.parse(r.job('stats').out);
    assert.deepEqual([stats.lessonsToPromote, stats.lessonsLanded], [[{ id: 'L1', seen: 3, text: FORMAT_LESSON, state: 'waiting', kind: 'slop-rule', issue: null }], 0]);
    assert.equal(r.job('lesson', 'file').out.trim(), 'GitHub is off or there is no origin: 1 lesson(s) wait for a ticket. Their drafted tickets are in factory/LESSONS.md under "## Waiting for a check".');

    assert.equal(r.job('lesson', 'add', '--text', PARSE_LESSON).code, 0);
    let before = memoryFiles(r);
    const early = r.job('lesson', 'seen', 'L2', '--kind', 'spec-done');
    assert.deepEqual([early.code, early.out.trim()], [1, 'ERROR: Lesson L2 is not waiting for a check (seen 2 of 3). Run it without --kind and --draft.']);
    assert.deepEqual(memoryFiles(r), before, 'a refused sighting saves nothing');
    r.job('lesson', 'seen', 'L2');
    assert.equal(r.job('lesson', 'seen', 'L2').out.trim(), WAITS('L2', 3, 'gate-check'));

    const draft = 'A slop rule whose pattern matches new Intl.DateTimeFormat( outside src/lib/format.js.';
    assert.equal(r.job('lesson', 'draft', 'L1', '--kind', 'gate-check', '--draft', draft).out.trim(), "Lesson L1's draft changed.");
    assert.deepEqual([dig(storedLesson(r, 'L1'), 'promotion', 'kind'), dig(storedLesson(r, 'L1'), 'promotion', 'draft')], ['gate-check', draft]);
    assert.ok(present(memoryFiles(r)[1]).includes(draft));

    const check = 'the formatDate slop rule in factory/factory.config.json';
    assert.equal(r.job('lesson', 'landed', 'L1', '--check', check).out.trim(), `Lesson L1's check landed: ${check}. Jobs planned from now on are no longer held to it; jobs planned while it waited still answer it.`);
    assert.ok(r.job('lesson', 'list').out.includes(`L1  seen=3  [builder] surfaces=logic  landed: ${check}\n`));
    assert.match(present(memoryFiles(r)[1]), new RegExp(`## Checks that landed\\n\\n- \\[L1\\] ${check.replace(/\./g, '\\.')} \\(landed \\d{4}-\\d{2}-\\d{2}\\)`));
    assert.deepEqual([list(JSON.parse(r.job('stats').out).lessonsToPromote).map((l) => dig(l, 'id')), JSON.parse(r.job('stats').out).lessonsLanded], [['L2'], 1]);
    before = memoryFiles(r);
    const landedDraft = r.job('lesson', 'seen', 'L1', '--draft', draft);
    assert.deepEqual([landedDraft.code, landedDraft.out.trim()], [1, `ERROR: Lesson L1's check has landed (${check}); run lesson landed L1 --reopen before changing its draft. Run it without --kind and --draft.`]);
    assert.deepEqual(memoryFiles(r), before);
    assert.equal(r.job('lesson', 'seen', 'L1').out.trim(), `Lesson L1 has gone wrong 4 times, though its check landed (${check}). Say in the retro why the check did not catch it.`);
    assert.equal(dig(storedLesson(r, 'L1'), 'promotion', 'state'), 'landed');
    assert.equal(r.job('lesson', 'landed', 'L1', '--reopen').out.trim(), 'Lesson L1 waits for a check again.');
    assert.ok(r.job('lesson', 'list').out.includes('L1  seen=4  [builder] surfaces=logic  waiting gate-check, not filed\n'));

    for (const id of ['L1', 'L2']) assert.equal(r.job('lesson', 'landed', id, '--check', check).code, 0);
    assert.equal(r.job('lesson', 'file').out.trim(), 'Every lesson waiting for a check has a ticket.');
    assert.equal(JSON.parse(r.job('queue').out).lessonsWithoutTicket, undefined);
  } finally { r.cleanup(); }
});

test('memory: every refusal of the new lesson flags and actions leaves the memory alone (#152)', () => {
  const r = makeRepo();
  try {
    const jobId = createJob(r, '--title', 'A job to name', '--no-setup').id;
    r.job('lesson', 'add', '--agents', 'builder', '--text', FORMAT_LESSON);
    r.job('lesson', 'seen', 'L1');
    r.job('lesson', 'seen', 'L1');
    r.job('lesson', 'add', '--text', PARSE_LESSON);
    r.job('lesson', 'add', '--text', 'Run the whole suite before handing back, never only one file of it.');
    for (let i = 0; i < 2; i++) r.job('lesson', 'seen', 'L3');
    const landedCheck = 'missingIoTrace in factory/lib/core.mts';
    assert.equal(r.job('lesson', 'landed', 'L3', '--check', landedCheck).code, 0);
    const usage = 'lesson draft <id> [--kind <k>] [--draft "<the check>"]   |   lesson landed <id> --check "<what and where>" | --reopen   |   lesson file';
    const kindMsg = (id: string) => `Lesson ${id}'s check kind must be one of slop-rule, spec-done, gate-check, test.`;
    const draftMsg = (id: string) => `Lesson ${id}'s draft must be 20 to 1500 characters.`;
    const noJob = 'No job matches "nosuch". Run: node factory/bin/job.mjs list';
    const check = 'a check that is long enough';
    const longDraft = 'A slop rule that matches a second date formatter.';
    const failures = [
      [['add', '--text', 'Another lesson that is long enough.', '--kind'], '--kind needs a value.'],
      [['add', '--text', 'Another lesson that is long enough.', '--draft'], '--draft needs a value.'],
      [['seen', 'L1', '--kind'], '--kind needs a value.'], [['seen', 'L1', '--draft'], '--draft needs a value.'],
      [['draft', 'L1', '--kind'], '--kind needs a value.'], [['draft', 'L1', '--draft'], '--draft needs a value.'],
      [['landed', 'L1', '--check'], '--check needs a value.'], [['landed', 'L1', '--check', '--reopen'], '--check needs a value.'],
      [['seen', 'L1', '--kind', ''], kindMsg('L1')], [['seen', 'L1', '--draft', ''], draftMsg('L1')],
      [['landed', 'L1', '--reopen'], 'Lesson L1 is not landed, so there is nothing to reopen.'],
      [['landed', 'L1', '--check', check, '--reopen'], usage], [['landed', 'L1'], usage], [['draft', 'L1'], usage],
      [['draft', 'L99', '--kind', 'gate-check'], 'No lesson L99'], [['landed', 'L99', '--check', check], 'No lesson L99'],
      ...['add', 'seen', 'draft', 'file', 'list', 'remove'].map((a): [string[], string] => [[a, 'L1', '--job', 'nosuch'], noJob]),
      [['landed', 'L1', '--check', check, '--job', 'nosuch'], noJob],
      [['seen', 'L2', '--kind', 'bogus'], kindMsg('L2')],
      [['draft', 'L3', '--draft', 'short'], draftMsg('L3')],
      [['landed', 'L1', '--check', 'short', '--reopen'], usage],
      [['draft', 'L99', '--kind', 'bogus'], 'No lesson L99'],
      [['draft', 'L2', '--kind'], '--kind needs a value.'],
      [['seen', 'L99', '--job', 'nosuch'], noJob], [['seen', 'L99', '--kind'], '--kind needs a value.'],
      [['seen', 'L2', '--kind', 'spec-done'], 'Lesson L2 is not waiting for a check (seen 2 of 3). Run it without --kind and --draft.'],
      [['seen', 'L3', '--draft', longDraft], `Lesson L3's check has landed (${landedCheck}); run lesson landed L3 --reopen before changing its draft. Run it without --kind and --draft.`],
      [['add', '--text', 'A brand new lesson that is long enough.', '--kind', 'spec-done'], 'Lesson L4 is not waiting for a check (seen 1 of 3). Run it without --kind and --draft.'],
    ] satisfies [string[], string][];
    const before = memoryFiles(r);
    for (const [args, message] of failures) {
      const out = r.job('lesson', ...args);
      assert.equal(out.code, 1, `${args.join(' ')}: ${out.out}`);
      assert.ok(out.out.includes(message), `${args.join(' ')}: ${out.out}`);
      assert.deepEqual(memoryFiles(r), before, `${args.join(' ')} leaves the lesson files alone`);
    }
    for (const args of [['list', '--job', jobId], ['list', '--job'], ['file', 'L1', '--job', jobId], ['file', '--job'], ['draft', 'L1', '--kind', 'gate-check', '--job', jobId], ['seen', 'L2', '--check', check], ['landed', 'L1', '--check', check, '--job']]) {
      const out = r.job('lesson', ...args);
      assert.equal(out.code, 0, `${args.join(' ')} ignores the extra flag: ${out.out}`);
    }
    const help = r.job('lesson').out;
    assert.ok(help.includes('[--surfaces <csv>] [--kind <k>] [--draft "<the check>"] [--job <job>]\n'), help);
    assert.ok(help.includes(`lesson seen <id> [--job <job>] [--kind <k>] [--draft "<the check>"]   |   lesson remove <id>   |   lesson list\n       ${usage}`), help);
    assert.match(r.job('help').out, /lesson add\|seen\|edit\|draft\|landed\|file\|remove\|list/);
  } finally { r.cleanup(); }
});

test('host: a lesson that starts waiting for a check gets one ticket, found again by its Factory-Source line, with local roots blanked (#152)', () => {
  const r = makeRepo();
  const h = makeHost(r);
  // A logged body has no newline at its end, so the next call can follow it on the same line.
  const calls = (name: string) => [...h.log().matchAll(new RegExp(`${name} [^\\n]*`, 'g'))].map((m) => m[0]);
  const creates = () => calls('issue create');
  const titleOf = (line: string) => line.slice('issue create --title '.length, line.indexOf(' --label '));
  try {
    const user = 'zqxfactoryuser';
    const home = process.platform === 'win32' ? ['C:', 'Users', user].join('\\') : ['', 'home', user].join('/');
    Object.assign(r.env, { HOME: home, USERPROFILE: home });
    const forms = [home, home.replaceAll('\\', '/'), home.replaceAll('/', '\\')].map((f) => f.toLowerCase());
    r.job('lesson', 'add', '--agents', 'builder', '--text', `Agent notes live in ${home}/notes/x.md and are never committed.`);
    r.job('lesson', 'seen', 'L1');
    assert.equal(creates().length, 0, 'nothing is filed below the threshold');
    const third = r.job('lesson', 'seen', 'L1');
    assert.equal(third.code, 0);
    assert.ok(third.out.includes('Filed ticket #101 for lesson L1.'), third.out);
    const log = h.log();
    assert.equal(creates().length, 1);
    assert.ok(present(creates()[0]).endsWith(' --label factory:triage --body-file -'), creates()[0]);
    assert.match(log, /\n---\nFiled automatically by the software factory from its lessons\.\nFactory-Source: lesson:L1:\d{17}\n$/);
    const posted = log.slice(log.indexOf('issue create '));
    for (const f of forms) assert.ok(!posted.toLowerCase().includes(f), f);
    assert.ok(titleOf(present(creates()[0])).includes('<root>/notes/x.md') && posted.includes('\nAgent notes live in <root>/notes/x.md and are never committed.\n'), posted);
    assert.equal(dig(storedLesson(r, 'L1'), 'promotion', 'issue'), 101);
    assert.equal(r.job('lesson', 'seen', 'L1').code, 0);
    assert.equal(h.log(), log, 'a fourth sighting files and searches nothing');

    h.host({ issues: [{ number: 55, state: 'OPEN' }] });
    r.job('lesson', 'add', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L2');
    assert.ok(r.job('lesson', 'seen', 'L2').out.includes("Lesson L2's ticket is #55 (found by its Factory-Source line)."));
    assert.equal(creates().length, 1, 'found, so not filed again');
    assert.equal(dig(storedLesson(r, 'L2'), 'promotion', 'issue'), 55);

    h.host({ create: { failAfter: 0 } });
    r.job('lesson', 'add', '--text', `${'a'.repeat(49)}${home}/notes/y.md`);
    r.job('lesson', 'seen', 'L3');
    const refused = r.job('lesson', 'seen', 'L3');
    assert.equal(refused.code, 0, 'a failed filing never fails the sighting');
    assert.ok(refused.out.includes('Could not file a ticket for lesson L3: refused. It is tried again on the next lesson command or learned.'), refused.out);
    assert.deepEqual([storedLesson(r, 'L3').seen, storedLesson(r, 'L3').promotion], [3, undefined]);
    h.host();
    assert.ok(r.job('lesson', 'file').out.includes('Filed ticket #101 for lesson L3.'));
    const straddle = titleOf(present(creates().at(-1)));
    assert.ok(straddle.includes('<root>') && !/zqx|users|\/home/i.test(straddle), straddle);

    const edits = () => calls('issue edit');
    assert.equal(r.job('lesson', 'draft', 'L1', '--kind', 'spec-done').code, 0);
    assert.equal(edits().length, 1);
    assert.ok(present(edits()[0]).startsWith('issue edit 101 --title Turn lesson L1 into a check (spec-done): ') && present(edits()[0]).endsWith(' --body-file -'), edits()[0]);
    assert.ok(!h.log().slice(h.log().indexOf('issue edit ')).toLowerCase().includes(present(forms[0])));
    h.host({ edit: { code: 1 } });
    const editFailed = r.job('lesson', 'draft', 'L1', '--kind', 'gate-check');
    assert.equal(editFailed.code, 0, 'a failed ticket update never fails the command');
    assert.ok(editFailed.out.includes('Could not update ticket #101 for lesson L1: edit refused.'), editFailed.out);
    assert.equal(dig(storedLesson(r, 'L1'), 'promotion', 'kind'), 'gate-check', 'the draft is saved before the ticket is updated');

    // A search the factory cannot read files nothing and keeps the lesson unfiled.
    r.job('lesson', 'add', '--text', 'Every gh call passes its arguments as an array, never one string.');
    r.job('lesson', 'seen', 'L4');
    const filedBefore = calls('issue create').length;
    for (const [i, issues] of ['not a list', [{ number: 0 }], [{ number: '7' }]].entries()) {
      h.host({ issues });
      const out = i === 0 ? r.job('lesson', 'seen', 'L4') : r.job('lesson', 'file');
      assert.equal(out.code, 0);
      assert.match(out.out, /^Could not file a ticket for lesson L4: .+\. It is tried again on the next lesson command or learned\.$/m, JSON.stringify(issues));
    }
    assert.deepEqual([storedLesson(r, 'L4').seen, storedLesson(r, 'L4').promotion], [3, undefined]);
    assert.equal(calls('issue create').length, filedBefore, 'nothing was filed for L4');
    assert.equal(r.job('lesson', 'remove', 'L1').out.trim(), 'Removed lesson L1. Its ticket #101 stays open; close it if the check is no longer wanted.');
  } finally { r.cleanup(); }
});

test('spec check: grill holds a job whose brief carries a lesson waiting for a check until the file answers it (#152)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'seen', 'L1');
    r.job('lesson', 'seen', 'L1');
    const id = toBuild(r, 'Held by a lesson', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    const brief = jobText(r, id, 'brief-grill.md');
    assert.ok(brief.includes('## Lessons waiting for a check') && brief.includes('- [L1] '), brief);
    const dir = join(r.root, 'factory', 'jobs', id);
    const state = () => readFileSync(join(dir, 'job.json'), 'utf8');
    const before = state();
    const lessonsFile = join(r.root, 'factory', 'memory', 'lessons.json');
    const memory = readFileSync(lessonsFile, 'utf8');
    // A held call refuses, changes job.json only by its record, and records `detail` as one grill-refused entry (or nothing).
    const held = (args: string[], message: string, not: string | null = null, detail?: string) => {
      const recorded = JSON.parse(state()).sloppyWork.length;
      const g = r.job('grill', id, ...args);
      assert.deepEqual([g.code, unrecorded(state())], [1, unrecorded(before)], `${args.join(' ')}: refused, job.json unchanged: ${g.out}`);
      const added = list(JSON.parse(state()).sloppyWork).slice(recorded).map((e) => [dig(e, 'kind'), dig(e, 'stage'), dig(e, 'detail')]);
      assert.deepEqual(added, detail === undefined ? [] : [['grill-refused', 'grill', detail]], `${args.join(' ')}: recorded`);
      assert.ok(g.out.includes(message), `${args.join(' ')}: ${g.out}`);
      if (not) assert.ok(!g.out.includes(not), `${args.join(' ')}: ${g.out}`);
      return g.out;
    };

    r.jobFile(id, 'grill-1.md', CLEAR_GRILL);
    held(['--result', 'clear'], 'grill-1.md has no row for lesson L1 in its "## Lessons waiting for a check" table', null, 'lesson rows');
    r.jobFile(id, 'grill-1.md', withLessonRow(HUMAN_GRILL));
    held([], '--result must be clear, revise or ask');
    held(['--result', 'CLEAR'], '--result must be clear, revise or ask');
    // The memory refusals for a job without a lesson set moved to the #280 test of jobs without a set: this job has one.
    writeFileSync(lessonsFile, '{}');
    held([], '--result must be clear, revise or ask', 'not a list of lessons');
    writeFileSync(lessonsFile, memory);

    // The three parts of one refusal, in order: probes beyond the spec, lesson rows, then the format block.
    const spec = jobText(r, id, 'spec.md');
    r.jobFile(id, 'spec.md', PROBED_SPEC);
    r.jobFile(id, 'grill-1.md', UNREADABLE_GRILL.slice(0, UNREADABLE_GRILL.indexOf('## Probes beyond the spec')));
    const out = held(['--result', 'revise'], 'no row for lesson L1', null, 'probes beyond, lesson rows, format');
    const at = ['needs a "## Probes beyond the spec" section', 'grill-1.md has no row for lesson L1', 'is not in the format the factory reads', `- the spec check file has content the factory does not read under "## Claims checked"`].map((s) => out.indexOf(s));
    assert.ok(at.every((i, n) => i > (n ? present(at[n - 1]) : -1)), `${at}: ${out}`);
    r.jobFile(id, 'spec.md', spec);

    // --result given twice: parseArgs keeps the last, so a gap row passes as revise.
    r.jobFile(id, 'grill-1.md', withLessonRow(READABLE_GRILL, 'gap'));
    const twice = r.job('grill', id, '--result', 'clear', '--result', 'revise');
    assert.equal(twice.code, 0, twice.out);
    assert.deepEqual([r.state(id).stage, r.state(id).specRound], ['spec', 2]);
    reviseSpec(r, id);
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-2.md', withEarlier(r, id, withLessonRow(CLEAR_GRILL)));
    const passed = r.job('grill', id, '--result', 'clear');
    assert.equal(passed.code, 0, passed.out);
    assert.notEqual(r.state(id).stage, 'grill');
    assert.deepEqual(present(r.state(id).sloppyWork).map((e) => e.detail), ['lesson rows', 'probes beyond, lesson rows, format'], 'the accepted calls add nothing');
  } finally { r.cleanup(); }
});

test('memory: a lessons.json that is not JSON is named, with how to repair it, and nothing is written (#596)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', 'Dates are formatted with formatDate; do not add another formatter.').code, 0);
    const file = join(r.root, 'factory', 'memory', 'lessons.json');
    writeFileSync(file, '{');
    const said = 'ERROR: factory/memory/lessons.json cannot be read: not valid JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/lessons.json.\n';
    for (const args of [['lesson', 'list'], ['lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', 'Another perfectly long lesson about something.'], ['lesson', 'edit', 'L1', '--text', 'A reworded and perfectly long lesson about something.'], ['lesson', 'unarchive', 'L1'], ['stats']]) {
      const out = r.job(...args);
      assert.deepEqual({ code: out.code, out: out.out.replaceAll('\r\n', '\n') }, { code: 1, out: said }, args.join(' '));
    }
    assert.equal(readFileSync(file, 'utf8'), '{');
  } finally { r.cleanup(); }
});
