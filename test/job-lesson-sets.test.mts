// End-to-end tests of the job program: lesson sets, the lessons a job reads, fixed when it is planned, in factory/cli/job/lesson-sets.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  lessonSet,
  waitingLessonsFor,
} from '../factory/lib/core.mts';
import { dig } from '../factory/lib/core/values.mts';
import {
  CLEAR_GRILL,
  FORMAT_LESSON,
  HUMAN_GRILL,
  PARSE_LESSON,
  PRESCOPED_TICKETS,
  READABLE_GRILL,
  withLessonRow,
} from './job-fixtures.mts';
import {
  BRIEF_FILES,
  createJob,
  jobText,
  list,
  makeRepo,
  present,
  setPath,
  specDone,
  splitLocally,
  str,
  toBuild,
  trackerToSplit,
} from './job-harness.mts';
import type { JobState, Repo } from './job-harness.mts';

// ---------------------------------------------------------------- lesson sets: a job's lessons are fixed when it is planned (#280)

const sha256Of = (text: string) => createHash('sha256').update(text).digest('hex');
const memoryPath = (r: Repo) => join(r.root, 'factory', 'memory', 'lessons.json');

const jobJson = (r: Repo, id: string) => readFileSync(join(r.root, 'factory', 'jobs', id, 'job.json'), 'utf8');
const briefFiles = (r: Repo, id: string) => BRIEF_FILES.map((name) => jobText(r, id, name));
const setIds = (r: Repo, id: string) => list(JSON.parse(readFileSync(setPath(r, id), 'utf8')).lessons).map((l) => dig(l, 'id'));
const EDITED_FORMAT = 'Format every date with formatDate from src/lib/format.js and never write a second formatter.';
const GH_LESSON = 'Every gh call passes its arguments as an array, never one string.';
const LANDED_CHECK = 'a spec-done reader in factory/lib/core.mts';
const unreadableSet = (id: string, reason: string) => `Job ${id}'s lesson set, factory/jobs/${id}/lessons.json, cannot be read: ${reason}. Repair it: unless the job already waits on a person, run node factory/bin/job.mjs block ${id}; then run node factory/bin/job.mjs feedback ${id} "<why>" --to intake, which clears the set, and the next intake accept makes a new one.`;
const MEMORY_UNREADABLE = 'ERROR: factory/memory/lessons.json cannot be read, so the job\'s lesson set cannot be made: ';
const MEMORY_NOT_LIST = 'ERROR: factory/memory/lessons.json is not a list of lessons, so the job\'s lesson set cannot be made.';
const withL2Row = (grill: string) => withLessonRow(grill).replace('| L1 | met |', '| L2 | met |');

/** A job created and waiting at intake, with its intake.md written. */
function atIntake(r: Repo, title: string) {
  const id = createJob(r, '--title', title, '--no-setup').id;
  r.jobFile(id, 'intake.md', '# Intake\n');
  return id;
}
const accept = (r: Repo, id: string, type = 'feature', surfaces = 'logic') => r.job('intake', id, '--decision', 'accept', '--type', type, '--risk', 'low', '--surfaces', surfaces, '--reason', 'fine');

/** The job's lesson set is what lessonSet makes of the memory file for these facts, recorded with its digest. */
function assertFrozen(r: Repo, id: string, facts: unknown, ids: string[]) {
  const text = readFileSync(setPath(r, id), 'utf8');
  assert.equal(text, lessonSet(JSON.parse(readFileSync(memoryPath(r), 'utf8')), facts).text);
  assert.deepEqual(setIds(r, id), ids);
  const recorded = present(r.state(id).lessonSet);
  assert.deepEqual(Object.keys(recorded), ['at', 'count', 'sha256']);
  assert.deepEqual([recorded.count, recorded.sha256, new Date(str(recorded.at)).toISOString()], [ids.length, sha256Of(text), recorded.at]);
}

test('lesson set: intake accept copies the lessons that apply into lessons.json, and job.json keeps only the digest (#280 AC10)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--agents', 'spec', '--surfaces', 'docs', '--text', PARSE_LESSON);
    const id = atIntake(r, 'Frozen at accept');
    const out = accept(r, id);
    assert.equal(out.code, 0, out.out);
    assertFrozen(r, id, { type: 'feature', surfaces: ['logic'] }, ['L1']);
    assert.ok(!jobJson(r, id).includes(FORMAT_LESSON) && !jobJson(r, id).includes(PARSE_LESSON));
  } finally { r.cleanup(); }
});

test('lesson set: intake accept refuses with the job unchanged when the memory cannot be read or the set cannot be written (#280 AC11)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    const memory = readFileSync(memoryPath(r), 'utf8');
    const id = atIntake(r, 'Refused at accept');
    const before = jobJson(r, id);
    const refused = (check: (out: string) => void) => {
      const out = accept(r, id);
      assert.equal(out.code, 1, out.out);
      check(out.out.trim());
      assert.ok(!out.out.includes(r.root), `no absolute path: ${out.out}`);
      assert.equal(jobJson(r, id), before);
      assert.equal(r.state(id).stage, 'intake');
    };
    writeFileSync(memoryPath(r), '{');
    refused((out) => assert.ok(out.startsWith(MEMORY_UNREADABLE) && out.length > MEMORY_UNREADABLE.length, out));
    rmSync(memoryPath(r));
    mkdirSync(memoryPath(r));
    refused((out) => assert.match(out, new RegExp(`^${MEMORY_UNREADABLE.replace(/[.']/g, '\\$&')}E[A-Z]+$`)));
    rmSync(memoryPath(r), { recursive: true });
    for (const broken of ['{}', 'null']) {
      writeFileSync(memoryPath(r), broken);
      refused((out) => assert.equal(out, MEMORY_NOT_LIST));
    }
    assert.equal(existsSync(setPath(r, id)), false, 'a refused memory writes no lesson set');
    writeFileSync(memoryPath(r), memory);
    mkdirSync(setPath(r, id));
    refused((out) => assert.match(out, new RegExp(`^ERROR: Could not write lessons\\.json in factory/jobs/${id}: E[A-Z]+\\.$`)));
  } finally { r.cleanup(); }
});

test('lesson set: a pre-scoped ticket and a tracker child are frozen at create, and a broken memory claims nothing (#280 AC12)', () => {
  const r = makeRepo();
  const host = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--agents', 'spec', '--surfaces', 'docs', '--text', PARSE_LESSON);
    const memory = readFileSync(memoryPath(r), 'utf8');
    const parent = splitLocally(r, 'Rebuild billing', PRESCOPED_TICKETS);
    const jobsDir = join(r.root, 'factory', 'jobs');
    const folders = readdirSync(jobsDir);
    const worktrees = r.g('worktree', 'list');
    writeFileSync(memoryPath(r), '{');
    const broken = r.job('create', '--parent', parent, '--ticket', 'api', '--no-setup');
    assert.equal(broken.code, 1, broken.out);
    assert.ok(broken.out.trim().startsWith(MEMORY_UNREADABLE), broken.out);
    assert.deepEqual([readdirSync(jobsDir), r.g('worktree', 'list')], [folders, worktrees], 'nothing claimed');
    writeFileSync(memoryPath(r), memory);
    const child = createJob(r, '--parent', parent, '--ticket', 'api', '--no-setup').id;
    assert.equal(r.state(child).stage, 'spec');
    assertFrozen(r, child, { type: 'bug', surfaces: ['logic'] }, ['L1']);

    const { h, id } = trackerToSplit(host);
    assert.equal(host.job('split', id).code, 0);
    host.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    h.host({ issue: { title: 'Billing API', body: '', url: 'https://example.invalid/o/r/issues/101' } });
    assert.equal(host.job('create', '101', '--no-setup').code, 0);
    assertFrozen(host, '101-billing-api', { type: 'bug', surfaces: ['logic'] }, ['L1']);
  } finally { r.cleanup(); host.cleanup(); }
});

test('lesson set: another job\'s lesson commands change none of a planned job\'s briefs, and a job planned later gets them (#280 AC13, AC14)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--agents', 'spec', '--surfaces', 'logic', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L2');
    r.job('lesson', 'seen', 'L2');
    const id = toBuild(r, 'Frozen', undefined, 'feature');
    assert.equal(r.state(id).stage, 'spec');
    const files = () => [...briefFiles(r, id), readFileSync(setPath(r, id), 'utf8')];
    const before = files();
    const recorded = r.state(id).lessonSet;
    assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', GH_LESSON).code, 0);
    assert.equal(r.job('lesson', 'seen', 'L1').code, 0);
    assert.equal(r.job('lesson', 'edit', 'L1', '--text', EDITED_FORMAT).code, 0);
    assert.equal(r.job('lesson', 'landed', 'L2', '--check', LANDED_CHECK).code, 0);
    assert.equal(r.job('spec-done', id).code, 0);
    assert.equal(r.state(id).stage, 'grill');
    assert.deepEqual(files(), before);
    assert.deepEqual(r.state(id).lessonSet, recorded);
    assert.equal(r.job('brief', id).out, `${jobText(r, id, 'brief.md')}\n`);
    assert.equal(r.job('brief', id, '--role', 'grill').out, `${jobText(r, id, 'brief-grill.md')}\n`);

    const later = toBuild(r, 'Later', undefined, 'feature');
    const builder = jobText(r, later, 'brief-builder.md');
    assert.ok(builder.includes(GH_LESSON) && builder.includes(`${EDITED_FORMAT} (this has gone wrong 2 times)`), builder);
    assert.ok(!jobText(r, later, 'brief-grill.md').includes('## Lessons waiting for a check'));
    const first = jobText(r, id, 'brief-builder.md');
    assert.ok(!first.includes(GH_LESSON) && !first.includes(EDITED_FORMAT), first);
  } finally { r.cleanup(); }
});

test('lesson set: grill demands the rows its brief lists, from the set, not the live memory (#280 AC15)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    r.job('lesson', 'add', '--agents', 'spec', '--surfaces', 'logic', '--text', PARSE_LESSON);
    r.job('lesson', 'seen', 'L2');
    r.job('lesson', 'seen', 'L2');
    const id = toBuild(r, 'Agreeing check', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.job('lesson', 'seen', 'L1');
    r.job('lesson', 'seen', 'L1');
    assert.equal(r.job('lesson', 'landed', 'L2', '--check', LANDED_CHECK).code, 0);
    const brief = jobText(r, id, 'brief-grill.md');
    const waiting = brief.slice(brief.indexOf('## Lessons waiting for a check'));
    assert.ok(brief.includes('## Lessons waiting for a check') && waiting.includes('- [L2] ') && !waiting.includes('- [L1] '), brief);
    const job = r.state(id);
    assert.deepEqual(waitingLessonsFor(job, JSON.parse(readFileSync(memoryPath(r), 'utf8'))).map((l) => l.id), ['L1']);
    assert.deepEqual(waitingLessonsFor(job, JSON.parse(readFileSync(setPath(r, id), 'utf8')).lessons).map((l) => l.id), ['L2']);
    r.jobFile(id, 'grill-1.md', CLEAR_GRILL);
    const held = r.job('grill', id, '--result', 'clear');
    assert.equal(held.code, 1, held.out);
    assert.ok(held.out.includes('grill-1.md has no row for lesson L2 in its "## Lessons waiting for a check" table') && !held.out.includes('lesson L1'), held.out);
    r.jobFile(id, 'grill-1.md', withL2Row(CLEAR_GRILL));
    const passed = r.job('grill', id, '--result', 'clear');
    assert.equal(passed.code, 0, passed.out);
  } finally { r.cleanup(); }
});

test('lesson set: one that cannot be read stops brief and grill, never falls back to the live memory, and is repaired through intake (#280 AC16)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', FORMAT_LESSON);
    const breakings = [
      ['deleted', 'the file is missing or cannot be read', (id) => rmSync(setPath(r, id))],
      ['a directory', 'the file is missing or cannot be read', (id) => { rmSync(setPath(r, id)); mkdirSync(setPath(r, id)); }],
      ['a record removed', 'its bytes do not match the sha256 job.json recorded', (id) => {
        const set = JSON.parse(readFileSync(setPath(r, id), 'utf8'));
        writeFileSync(setPath(r, id), `${JSON.stringify({ ...set, lessons: set.lessons.slice(1) }, null, 2)}\n`);
      }],
      ['an empty list', 'it is not a lesson set as job.mjs writes one', (id) => {
        writeFileSync(setPath(r, id), '[]');
        r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), lessonSet: { ...present(r.state(id).lessonSet), count: 0, sha256: sha256Of('[]') } }, null, 2));
      }],
      ['a string record', 'job.json\'s lessonSet is not the record job.mjs writes', (id) => r.jobFile(id, 'job.json', JSON.stringify({ ...r.state(id), lessonSet: 'x' }, null, 2))],
    ] satisfies [string, string, (id: string) => void][];
    for (const [name, reason, breakIt] of breakings) {
      const id = toBuild(r, `Broken set ${name}`, undefined, 'feature');
      assert.equal(r.job('spec-done', id).code, 0);
      r.jobFile(id, 'grill-1.md', HUMAN_GRILL);
      breakIt(id);
      const message = `ERROR: ${unreadableSet(id, reason)}`;
      const before = jobJson(r, id);
      const briefs = briefFiles(r, id);
      for (const args of [['brief', id], ['grill', id, '--result', 'clear']]) {
        const out = r.job(...args);
        assert.deepEqual([out.code, out.out.trim()], [1, message], `${name}: ${args[0]}`);
        assert.equal(jobJson(r, id), before, `${name}: ${args[0]} records nothing`);
      }
      const blocked = r.job('block', id, '--reason', 'x');
      assert.equal(blocked.code, 0, blocked.out);
      assert.ok(blocked.out.includes(`\nBriefs not rewritten. ${unreadableSet(id, reason)}\n[${id}] stage=`), `${name}: ${blocked.out}`);
      assert.deepEqual(briefFiles(r, id), briefs, `${name}: the briefs stay`);
      const lesson = `A lesson recorded while ${name} broke the set.`;
      assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', lesson).code, 0);
      const resumed = r.job('feedback', id, 'redo', '--to', 'intake');
      assert.equal(resumed.code, 0, resumed.out);
      assert.deepEqual([r.state(id).lessonSet, r.state(id).stage], [null, 'intake']);
      assert.ok(jobText(r, id, 'brief-builder.md').includes(lesson), `${name}: briefs from the live memory`);
      const resumedJson = jobJson(r, id);
      const accepted = accept(r, id);
      if (name === 'a directory') {
        // The directory is still there, so the next accept cannot write the new set and changes nothing.
        assert.equal(accepted.code, 1, accepted.out);
        assert.match(accepted.out.trim(), new RegExp(`^ERROR: Could not write lessons\\.json in factory/jobs/${id}: E[A-Z]+\\.$`));
        assert.deepEqual([jobJson(r, id), r.state(id).stage], [resumedJson, 'intake']);
        continue;
      }
      assert.equal(accepted.code, 0, `${name}: ${accepted.out}`);
      const text = readFileSync(setPath(r, id), 'utf8');
      assert.deepEqual([present(r.state(id).lessonSet).sha256, present(r.state(id).lessonSet).count], [sha256Of(text), JSON.parse(text).lessons.length]);
    }
    const finished = toBuild(r, 'Rejected with no set file', undefined, 'feature');
    rmSync(setPath(r, finished));
    const rejected = r.job('reject', finished, '--reason', 'x');
    assert.equal(rejected.code, 0, rejected.out);
    assert.ok(!rejected.out.includes('Briefs not rewritten.'), rejected.out);
  } finally { r.cleanup(); }
});

test('lesson set: queue writes the missing briefs of every job but one whose set cannot be read (#280 AC17)', () => {
  const r = makeRepo();
  try {
    const good = toBuild(r, 'Good set', undefined, 'feature');
    const broken = toBuild(r, 'Broken set', undefined, 'feature');
    for (const id of [good, broken]) rmSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md'));
    rmSync(setPath(r, broken));
    const q = r.job('queue');
    assert.equal(q.code, 0, q.out);
    assert.deepEqual([good, broken].map((id) => existsSync(join(r.root, 'factory', 'jobs', id, 'brief-builder.md'))), [true, false]);
  } finally { r.cleanup(); }
});

test('lesson set: a job without one reads the live memory as before, and grill refuses a broken memory (#280 AC18)', () => {
  const r = makeRepo();
  try {
    for (const [name, clear] of [['no key', (s) => { delete s.lessonSet; return s; }], ['null', (s) => ({ ...s, lessonSet: null })]] satisfies [string, (s: JobState) => unknown][]) {
      const id = toBuild(r, `Live ${name}`, undefined, 'feature');
      r.jobFile(id, 'job.json', JSON.stringify(clear(r.state(id)), null, 2));
      const lesson = `A lesson recorded after a job with ${name} was planned.`;
      assert.equal(r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', lesson).code, 0);
      assert.equal(r.job('spec-done', id).code, 0);
      assert.ok(jobText(r, id, 'brief-builder.md').includes(lesson), name);
      r.jobFile(id, 'grill-1.md', HUMAN_GRILL);
      const memory = readFileSync(memoryPath(r), 'utf8');
      const before = jobJson(r, id);
      for (const [broken, expected] of [['{}', 'ERROR: factory/memory/lessons.json is not a list of lessons, so the lessons waiting for a check cannot be read.'], ['null', 'ERROR: factory/memory/lessons.json is not a list of lessons, so the lessons waiting for a check cannot be read.'], ['{', 'ERROR: factory/memory/lessons.json cannot be read: not valid JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/lessons.json.']] satisfies [string, string][]) {
        writeFileSync(memoryPath(r), broken);
        const g = r.job('grill', id, '--result', 'clear');
        assert.equal(g.code, 1, g.out);
        assert.ok(g.out.includes(present(expected)), `${name}, ${broken}: ${g.out}`);
        assert.equal(jobJson(r, id), before, `${name}, ${broken}: job.json unchanged`);
      }
      writeFileSync(memoryPath(r), memory);
    }
  } finally { r.cleanup(); }
});

test('lesson set: a gate re-route adds the lessons for the new surfaces, and a set it cannot read is recorded, not fatal (#280 AC19)', () => {
  const r = makeRepo();
  try {
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'docs', '--text', FORMAT_LESSON);
    const id = toBuild(r, 'Write notes');
    const broken = toBuild(r, 'Write more notes');
    assert.equal(present(r.state(id).lessonSet).count, 0);
    r.job('lesson', 'add', '--agents', 'builder', '--surfaces', 'logic', '--text', PARSE_LESSON);
    specDone(r, id);
    r.commit(id, 'notes.md', 'notes\n');
    assert.match(r.job('gate', id).out, /Gate PASSED/);
    const s = r.state(id);
    assert.deepEqual(Object.keys(present(present(s.reroutes)[0])), ['round', 'at', 'gated', 'surfaces', 'reviewers', 'lessons']);
    assert.deepEqual(present(s.reroutes).map(({ at, ...rest }) => rest), [{ round: 1, gated: present(s.lastGate).head, surfaces: [{ name: 'docs', paths: ['notes.md'] }], reviewers: [], lessons: ['L1', 'L2'] }]);
    assert.deepEqual(setIds(r, id), ['L1', 'L2']);
    assert.deepEqual([present(s.lessonSet).count, present(s.lessonSet).sha256], [2, sha256Of(readFileSync(setPath(r, id), 'utf8'))]);
    const builder = jobText(r, id, 'brief-builder.md');
    assert.ok(builder.includes(FORMAT_LESSON) && builder.includes(PARSE_LESSON), builder);

    specDone(r, broken);
    r.commit(broken, 'notes.md', 'notes\n');
    rmSync(setPath(r, broken));
    mkdirSync(setPath(r, broken));
    assert.match(r.job('gate', broken).out, /Gate PASSED/);
    const b = r.state(broken);
    assert.equal(b.stage, 'review');
    assert.equal(present(present(b.reroutes)[0]).lessonsProblem, unreadableSet(broken, 'the file is missing or cannot be read'));
    assert.equal(Object.hasOwn(present(present(b.reroutes)[0]), 'lessons'), false);
  } finally { r.cleanup(); }
});

test('memory: learned saves the job and warns, with exit 0, when lessons.json cannot be read (#152)', () => {
  const r = makeRepo();
  try {
    const id = toBuild(r, 'Learned with broken memory', undefined, 'feature');
    assert.equal(r.job('spec-done', id).code, 0);
    r.jobFile(id, 'grill-1.md', READABLE_GRILL);
    assert.equal(r.job('grill', id, '--result', 'revise').code, 0);
    assert.equal(r.job('reject', id, '--reason', 'not needed').code, 0);
    assert.equal(r.state(id).learn, 'pending');
    mkdirSync(join(r.root, 'factory', 'memory'), { recursive: true });
    writeFileSync(join(r.root, 'factory', 'memory', 'lessons.json'), '{');
    const out = r.job('learned', id);
    assert.equal(out.code, 0, out.out);
    assert.match(out.out, /^Could not read factory\/memory\/lessons\.json, so no lesson tickets were filed: .+\.$/m);
    assert.equal(r.state(id).learn, 'done');
    const queue = r.job('queue');
    assert.equal(queue.code, 0, 'queue tolerates a memory it cannot read');
    assert.equal(JSON.parse(queue.out).lessonsWithoutTicket, undefined);
  } finally { r.cleanup(); }
});
