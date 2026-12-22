// End-to-end tests of the job program: the note command and notes.md, in factory/cli/job/note.mts and context-files.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lf } from './context-pack-fixtures.mts';
import {
  BRIEF_FILES,
  atlasIntake,
  atlasPath,
  atlasRepo,
  createJob,
  jobPath,
  jobText,
  linesOf,
  makeRepo,
  notesDir,
  present,
} from './job-harness.mts';
import type { CommandResult, Rec, Repo, RepoConfig } from './job-harness.mts';

const notesPath = (r: Repo) => join(notesDir(r), 'notes.json');
const lockPath = (r: Repo) => join(notesDir(r), 'notes.json.lock');
const storedNotes = (r: Repo) => JSON.parse(readFileSync(notesPath(r), 'utf8')).notes;
/** The first 10 characters of verifiedAt plus `days` days, as the command prints it. */
const freshUntil = (verifiedAt: string, days = 90) => new Date(Date.parse(verifiedAt) + days * 86_400_000).toISOString().slice(0, 10);
const NOTE_ADD = ['note', 'add', '--topic', 'node/fetch/keepalive', '--fact', 'fetch keeps connections alive by default since Node 19.', '--source', 'https://nodejs.org/api/globals.html#fetch'];
const NOTE_RULE = "Notes stay fresh for 90 days after they were last verified (notes.freshDays); a note's own freshDays overrides it.";
const NOTE_LOCKED = lf("ERROR: Another note command is writing factory/memory/notes.json; run this one again.");
const NOTE_TWO = lf(
  '{', '  "version": 1,', '  "notes": [',
  '    {', '      "id": "N1",', '      "topic": "tool/x",', '      "fact": "The first fact about tool x, recorded long ago.",', '      "source": "docs/x.md",',
  '      "recordedAt": "2000-01-01T00:00:00.000Z",', '      "verifiedAt": "2000-01-01T00:00:00.000Z",', '      "freshDays": null,', '      "job": null', '    },',
  '    {', '      "id": "N2",', '      "topic": "tool/x",', '      "fact": "The second fact about tool x, recorded a day later.",', '      "source": "docs/x.md",',
  '      "recordedAt": "2000-01-02T00:00:00.000Z",', '      "verifiedAt": "2000-01-02T00:00:00.000Z",', '      "freshDays": null,', '      "job": null', '    }',
  '  ]', '}',
);
const writeNotes = (r: Repo, text: string) => { mkdirSync(notesDir(r), { recursive: true }); writeFileSync(notesPath(r), text); };

test('note add, list and show keep a research note in factory/memory/notes.json (#320 AC23)', () => {
  const r = makeRepo();
  try {
    assert.deepEqual(r.job('note', 'list'), { code: 0, out: lf('No research notes yet.') });
    assert.equal(existsSync(notesPath(r)), false);
    const added = r.job(...NOTE_ADD);
    const [note] = storedNotes(r);
    const until = freshUntil(note.verifiedAt);
    assert.deepEqual(added, { code: 0, out: lf(`Added note N1 (fresh until ${until}).`) });
    assert.equal(readFileSync(notesPath(r), 'utf8'), lf(JSON.stringify({ version: 1, notes: storedNotes(r) }, null, 2)));
    assert.equal(storedNotes(r).length, 1);
    assert.equal(note.recordedAt, note.verifiedAt);
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
    assert.deepEqual(r.job('note', 'list'), { code: 0, out: lf(NOTE_RULE, `N1  fresh until ${until}  node/fetch/keepalive  fetch keeps connections alive by default since Node 19.`) });
    for (const ref of ['N1', 'node/fetch/keepalive']) {
      const shown = r.job('note', 'show', ref);
      assert.equal(shown.code, 0);
      const lines = shown.out.split(/\r?\n/);
      assert.equal(lines[0], `N1  fresh until ${until}`);
      assert.equal(lines[2], 'fact: fetch keeps connections alive by default since Node 19.');
      assert.equal(lines[7], 'job: none');
      assert.equal(lines.length, 9);
    }
    assert.deepEqual(r.job('note', 'show', 'nothing/here'), { code: 1, out: lf('ERROR: No research note matches "nothing/here". Run: node factory/bin/job.mjs note list') });
  } finally { r.cleanup(); }
});

test('note add refuses a second fresh note, a secret and an oversized fact without touching the store (#320 AC24)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job(...NOTE_ADD).code, 0);
    const before = readFileSync(notesPath(r));
    const until = freshUntil(storedNotes(r)[0].verifiedAt);
    const token = 'gh' + 'p_' + 'A'.repeat(36);
    const add = (fact: string) => r.job('note', 'add', '--topic', 'other/topic', '--fact', fact, '--source', 'docs/x.md');
    for (const [out, want] of [
      [r.job('note', 'add', '--topic', 'node/fetch/keepalive', '--fact', 'Another fact about keep-alive in fetch.', '--source', 'docs/x.md'),
        `ERROR: Note N1 on topic node/fetch/keepalive is fresh until ${until}: change it with note update N1, or confirm it with note verify N1.`],
      [add(`The deploy key is ${token} in the old config.`), 'ERROR: The note was not saved: fact: github-token.'],
      [add('a'.repeat(1001)), 'ERROR: The note was not saved: fact is 1001 characters; the cap is 1000.'],
    ] satisfies [CommandResult, string][]) {
      assert.deepEqual(out, { code: 1, out: lf(want) });
      assert.ok(!out.out.includes(token.slice(4)));
      assert.ok(readFileSync(notesPath(r)).equals(before));
      assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
    }
  } finally { r.cleanup(); }
});

test('note update, verify and remove change one note (#320 AC25)', () => {
  const r = makeRepo();
  try {
    assert.equal(r.job(...NOTE_ADD).code, 0);
    const thirty = r.job('note', 'update', 'N1', '--fresh-days', '30');
    const [updated] = storedNotes(r);
    assert.deepEqual(thirty, { code: 0, out: lf(`Updated note N1 (fresh until ${freshUntil(updated.verifiedAt, 30)}).`) });
    assert.equal(updated.freshDays, 30);
    assert.equal(r.job('note', 'update', 'N1', '--fresh-days', 'default').code, 0);
    assert.equal(storedNotes(r)[0].freshDays, null);
    assert.deepEqual(r.job('note', 'update', 'N1', '--fresh-days', 'abc'), { code: 1, out: lf('ERROR: The note was not saved: freshDays must be a whole number from 1 to 3650.') });
    const verified = r.job('note', 'verify', 'N1');
    assert.deepEqual(verified, { code: 0, out: lf(`Verified note N1 (fresh until ${freshUntil(storedNotes(r)[0].verifiedAt)}).`) });
    assert.deepEqual(r.job('note', 'remove', 'N1'), { code: 0, out: lf('Removed note N1. It stays in git history if factory/memory/notes.json was committed with it.') });
    assert.deepEqual(r.job('note', 'list'), { code: 0, out: lf('No research notes yet.') });
    assert.deepEqual(r.job('note', 'remove', 'N1'), { code: 1, out: lf('ERROR: No research note N1.') });
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
  } finally { r.cleanup(); }
});

test('note checks its arguments in a fixed order before it reads the store (#320 AC26)', () => {
  const r = makeRepo();
  try {
    const usage = lf('ERROR: Usage: note add --topic <topic> --fact "<fact>" --source "<url|command|path>" [--fresh-days <1-3650>] [--job <job>]',
      '       note update <id> [--fact "..."] [--source "..."] [--fresh-days <1-3650|default>]   (at least one)',
      '       note verify <id>   |   note remove <id>   |   note list   |   note show <id|topic>');
    // A store the reader refuses: every argument check below wins over it.
    writeNotes(r, '{');
    for (const [args, out] of [
      [['note'], usage], [['note', 'frob'], usage], [['note', 'list', 'x'], usage], [['note', 'show', '--topic'], usage], [['note', 'update', 'N1'], usage],
      [['note', 'add', 'x', '--topic', 'a/b'], usage], [['note', 'verify'], usage],
      [['note', 'list', '--topic', 'x'], lf('ERROR: note list does not take --topic.')],
      [['note', 'update', 'N1', '--topic', 'x'], lf('ERROR: note update does not take --topic.')],
      [['note', 'add', '--topic'], lf('ERROR: --topic needs a value.')],
      [[...NOTE_ADD, '--job', 'nope'], lf('ERROR: No job matches "nope". Run: node factory/bin/job.mjs list')],
    ] satisfies [string[], string][]) assert.deepEqual(r.job(...args), { code: 1, out }, args.join(' '));
    rmSync(notesPath(r));
    assert.equal(r.job('create', '--title', 'Demo job', '--no-setup').code, 0);
    const [id] = readdirSync(join(r.root, 'factory', 'jobs'));
    assert.equal(r.job(...NOTE_ADD, '--job', id).code, 0);
    assert.equal(storedNotes(r)[0].job, id);
  } finally { r.cleanup(); }
});

test('note never writes a store it cannot read (#320 AC27)', () => {
  const r = makeRepo();
  try {
    writeNotes(r, '{');
    const broken = lf('ERROR: factory/memory/notes.json cannot be read: not valid JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/notes.json.');
    assert.deepEqual(r.job('note', 'list'), { code: 1, out: broken });
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: broken });
    assert.equal(readFileSync(notesPath(r), 'utf8'), '{');
    writeNotes(r, '{"version":2,"notes":[]}');
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: lf('ERROR: factory/memory/notes.json cannot be read: version 2 was written by a newer factory; this one reads version 1. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/notes.json.') });
    assert.equal(readFileSync(notesPath(r), 'utf8'), '{"version":2,"notes":[]}');
    rmSync(notesPath(r));
    mkdirSync(notesPath(r));
    assert.deepEqual(r.job('note', 'list'), { code: 1, out: lf('ERROR: factory/memory/notes.json cannot be read (EISDIR). Nothing was changed.') });
  } finally { r.cleanup(); }
});

test('note add refuses while a live note command holds the lock, and replaces a stale or broken one (#320 AC28)', () => {
  const r = makeRepo();
  try {
    mkdirSync(notesDir(r), { recursive: true });
    const live = JSON.stringify({ pid: process.pid, at: new Date().toISOString() });
    writeFileSync(lockPath(r), live);
    assert.deepEqual(r.jobProcess(...NOTE_ADD), { code: 1, out: NOTE_LOCKED });
    assert.equal(existsSync(notesPath(r)), false);
    assert.equal(readFileSync(lockPath(r), 'utf8'), live);
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json.lock']);
    assert.deepEqual(r.jobProcess('note', 'list'), { code: 0, out: lf('No research notes yet.') });
    for (const lock of [JSON.stringify({ pid: process.pid, at: new Date(Date.now() - 120_000).toISOString() }), 'x']) {
      rmSync(notesPath(r), { force: true });
      writeFileSync(lockPath(r), lock);
      assert.equal(r.jobProcess(...NOTE_ADD).code, 0, lock);
      assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
    }
  } finally { r.cleanup(); }
});

test('in-process runner: the job helper takes the route the switch and the env pick, shown by a lock naming the test process (#390)', () => {
  const r = makeRepo();
  const saved = process.env.FACTORY_TEST_OUT_OF_PROCESS;
  delete process.env.FACTORY_TEST_OUT_OF_PROCESS;
  try {
    mkdirSync(notesDir(r), { recursive: true });
    const plantLiveLock = () => {
      rmSync(notesPath(r), { force: true });
      writeFileSync(lockPath(r), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    };
    plantLiveLock();
    assert.deepEqual(r.jobProcess(...NOTE_ADD), { code: 1, out: NOTE_LOCKED }, 'the process route sees the test process as a live holder');
    plantLiveLock();
    assert.equal(r.job(...NOTE_ADD).code, 0, 'the worker route reads its own pid as stale');
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json']);
    plantLiveLock();
    process.env.FACTORY_TEST_OUT_OF_PROCESS = '1';
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: NOTE_LOCKED }, 'the switch takes the process route');
    delete process.env.FACTORY_TEST_OUT_OF_PROCESS;
    plantLiveLock();
    r.env.HOME = homedir();
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: NOTE_LOCKED }, 'HOME in the env takes the process route');
    delete r.env.HOME;
  } finally {
    if (saved === undefined) delete process.env.FACTORY_TEST_OUT_OF_PROCESS;
    else process.env.FACTORY_TEST_OUT_OF_PROCESS = saved;
    r.cleanup();
  }
});

test('note add reports a lock it cannot take and changes nothing (#320 AC37)', () => {
  const r = makeRepo();
  try {
    mkdirSync(lockPath(r), { recursive: true });
    assert.deepEqual(r.job(...NOTE_ADD), { code: 1, out: lf('ERROR: Could not take factory/memory/notes.json.lock (EISDIR); nothing was changed.') });
    assert.equal(existsSync(notesPath(r)), false);
    assert.ok(statSync(lockPath(r)).isDirectory());
    assert.deepEqual(readdirSync(notesDir(r)), ['notes.json.lock']);
  } finally { r.cleanup(); }
});

test('note show prints every note on a topic, freshest first, a blank line apart (#320 AC38)', () => {
  const r = makeRepo();
  try {
    writeNotes(r, NOTE_TWO);
    const note = (id: string, day: number, stale: string, which: string) => [
      `${id}  stale since ${stale}`, 'topic: tool/x', `fact: The ${which}`, 'source: docs/x.md',
      `recorded: 2000-01-0${day}T00:00:00.000Z`, `verified: 2000-01-0${day}T00:00:00.000Z`, 'fresh for: 90 days after verified (notes.freshDays)', 'job: none',
    ];
    assert.deepEqual(r.job('note', 'show', 'tool/x'), { code: 0, out: lf(
      ...note('N2', 2, '2000-04-01', 'second fact about tool x, recorded a day later.'), '',
      ...note('N1', 1, '2000-03-31', 'first fact about tool x, recorded long ago.'),
    ) });
  } finally { r.cleanup(); }
});

test('help lists the note command after atlas (#320 AC29)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/).filter(Boolean);
    const at = lines.findIndex((l) => l.startsWith('  atlas '));
    assert.equal(lines[at + 1], `${'  note add|update|verify|remove|list|show'.padEnd(42)}Research notes: facts from outside sources, with their source and when they were last verified`);
    assert.ok(present(lines.at(-2)).startsWith('  status <job> '));
    assert.equal(lines.at(-1), '  next <job> [--json] | status [job] | list');
  } finally { r.cleanup(); }
});

// ---------------------------------------------------------------- research notes delivery (#324)

// Verified at the test's start is fresh and in 2000 is stale under any run date.
const NOTES_NOW = new Date().toISOString();
const NOTES_OLD = '2000-01-01T00:00:00.000Z';
const NOTES_BRIEFS = ['brief.md', 'brief-design.md', 'brief-spec.md', 'brief-grill.md', 'brief-builder.md'];
const deliveredNote = (id: string, topic: string, verifiedAt: string, fact = `A fact about ${topic} that a later job can reuse.`) => ({ id, topic, fact, source: 'https://example.com/docs', recordedAt: verifiedAt, verifiedAt, freshDays: null, job: null });
const notesStore = (...notes: Rec[]) => lf(JSON.stringify({ version: 1, notes }, null, 2));
const FRESH_X = deliveredNote('N1', 'tool/x', NOTES_NOW);
const STALE_Y = deliveredNote('N2', 'tool/y', NOTES_OLD);
/** The brief files of job `id` that carry the "## Research notes" section. */
const notesPointing = (r: Repo, id: string) => BRIEF_FILES.filter((f) => linesOf(readFileSync(jobPath(r, id, f), 'utf8')).includes('## Research notes'));
const notesReport = (out: string) => linesOf(out).filter((l) => l.startsWith('notes.md not written') || l.startsWith('An earlier notes.md') || l.startsWith('Research notes withheld'));
const notesMd = (r: Repo, id: string) => linesOf(readFileSync(jobPath(r, id, 'notes.md'), 'utf8'));
/** Creates a job in `r` and returns its id and create's output. */
function notesJob(r: Repo, ...extra: string[]) {
  return createJob(r, '--title', 'Notes delivery', ...extra, '--no-setup');
}

test('create writes notes.md with the fresh notes and points the four role briefs and brief.md to it (#324 AC17)', () => {
  const r = makeRepo();
  try {
    writeNotes(r, notesStore(FRESH_X, STALE_Y));
    const { id, out } = notesJob(r);
    assert.ok(lstatSync(jobPath(r, id, 'notes.md')).isFile());
    const notes = notesMd(r, id);
    assert.ok(notes.includes('## N1 `tool/x`'));
    assert.ok(notes.includes(`Fact: ${FRESH_X.fact}`));
    assert.ok(notes.includes('## Stale, not shown'));
    assert.ok(notes.includes('- N2 `tool/y`'));
    assert.ok(!notes.join('\n').includes(STALE_Y.fact));
    assert.deepEqual(notesPointing(r, id), NOTES_BRIEFS);
    for (const role of ['spec', 'grill']) assert.equal(r.job('brief', id, '--role', role).out, `${jobText(r, id, `brief-${role}.md`)}\n`, role);
    assert.ok(!linesOf(r.job('brief', id, '--role', 'intake').out).includes('## Research notes'));
    assert.ok(linesOf(r.job('brief', id).out).includes('## Research notes'));
    assert.deepEqual(notesReport(out), []);
  } finally { r.cleanup(); }
});

test('notes.md ranks the notes whose topic words are in the title and issue first (#324 AC18)', () => {
  const r = makeRepo();
  try {
    const dayEarlier = new Date(Date.parse(NOTES_NOW) - 86_400_000).toISOString();
    writeNotes(r, notesStore(deliveredNote('N1', 'git/log', NOTES_NOW), deliveredNote('N2', 'mermaid/edge-text', dayEarlier)));
    const id = createJob(r, '--title', 'Diagram fix', '--body', 'The mermaid edge text is cut', '--no-setup').id;
    const notes = notesMd(r, id);
    const [n2, n1] = [notes.indexOf('## N2 `mermaid/edge-text`'), notes.indexOf('## N1 `git/log`')];
    assert.ok(n2 > 0 && n1 > n2, notes.join('\n'));
  } finally { r.cleanup(); }
});

test('no store, only stale notes, or notes.maxBytes 0 give no notes.md, no section and no line (#324 AC19)', () => {
  for (const [config, store] of [[undefined, null], [undefined, notesStore(STALE_Y)], [{ notes: { maxBytes: 0 } }, notesStore(FRESH_X)]] satisfies [RepoConfig | undefined, string | null][]) {
    const r = makeRepo(config);
    try {
      if (store) writeNotes(r, store);
      const { id, out } = notesJob(r);
      assert.equal(existsSync(jobPath(r, id, 'notes.md')), false);
      assert.deepEqual(notesPointing(r, id), []);
      assert.deepEqual(notesReport(out), []);
    } finally { r.cleanup(); }
  }
});

test('deleting the store removes notes.md and the section on the next command (#324 AC20)', () => {
  const r = makeRepo();
  try {
    writeNotes(r, notesStore(FRESH_X, STALE_Y));
    const { id } = notesJob(r);
    assert.ok(existsSync(jobPath(r, id, 'notes.md')));
    rmSync(notesPath(r));
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    assert.equal(existsSync(jobPath(r, id, 'notes.md')), false);
    assert.deepEqual(notesPointing(r, id), []);
    assert.deepEqual(notesReport(intake.out), []);
  } finally { r.cleanup(); }
});

test('a store that cannot be read gives one line and no notes.md, and the job goes on (#324 AC21)', () => {
  for (const [make, pattern] of [
    [(r) => writeNotes(r, '{'), /^notes\.md not written: factory\/memory\/notes\.json cannot be read: not valid JSON\.$/],
    [(r) => { mkdirSync(notesPath(r), { recursive: true }); }, /^notes\.md not written: factory\/memory\/notes\.json cannot be read \([A-Z]+\)\.$/],
  ] satisfies [(r: Repo) => void, RegExp][]) {
    const r = makeRepo();
    try {
      make(r);
      const { id, out } = notesJob(r);
      const lines = notesReport(out);
      assert.equal(lines.length, 1, out);
      assert.match(present(lines[0]), pattern);
      assert.equal(existsSync(jobPath(r, id, 'notes.md')), false);
      assert.deepEqual(notesPointing(r, id), []);
      assert.equal(r.state(id).stage, 'intake');
    } finally { r.cleanup(); }
  }
});

test('a notes.md that is a directory is reported, never pointed to (#324 AC22)', () => {
  for (const stored of [true, false]) {
    const r = makeRepo();
    try {
      const { id } = notesJob(r);
      mkdirSync(jobPath(r, id, 'notes.md'));
      if (stored) writeNotes(r, notesStore(FRESH_X));
      const intake = atlasIntake(r, id);
      assert.equal(intake.code, 0, intake.out);
      const pattern = stored
        ? /^notes\.md not written: it could not be written \([A-Z]+\)\. An earlier notes\.md could not be removed \([A-Z]+\)\.$/
        : /^An earlier notes\.md could not be removed \([A-Z]+\)\.$/;
      const lines = notesReport(intake.out);
      assert.equal(lines.length, 1, intake.out);
      assert.match(present(lines[0]), pattern);
      assert.deepEqual(notesPointing(r, id), []);
    } finally { r.cleanup(); }
  }
});

test('a fresh note holding a token is withheld by rule and named in the report, never quoted (#324 AC23)', () => {
  const r = makeRepo();
  try {
    const token = 'gh' + 'p_' + 'A'.repeat(36);
    writeNotes(r, notesStore(FRESH_X, deliveredNote('N2', 'tool/z', NOTES_NOW, `The token ${token} opens the API.`)));
    const { id, out } = notesJob(r);
    assert.ok(linesOf(out).includes('Research notes withheld from notes.md by the secrets scan or the personal-data check: N2 (github-token).'), out);
    const notes = notesMd(r, id);
    assert.ok(notes.includes('## N1 `tool/x`'));
    assert.ok(!out.includes(token));
    assert.ok(!notes.join('\n').includes(token));
  } finally { r.cleanup(); }
});

test('a note recorded mid-job reaches the next command (#324 AC24)', () => {
  const r = makeRepo();
  try {
    const { id } = notesJob(r);
    assert.equal(existsSync(jobPath(r, id, 'notes.md')), false);
    assert.equal(r.job(...NOTE_ADD).code, 0);
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    assert.ok(notesMd(r, id).includes('## N1 `node/fetch/keepalive`'));
    assert.deepEqual(notesPointing(r, id), NOTES_BRIEFS);
  } finally { r.cleanup(); }
});

test('the report prints the atlas line, then the notes line, before the stage line (#324 AC25)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(atlasPath(r), { recursive: true });
    writeNotes(r, '{');
    const { code, out } = r.job('create', '--title', 'Notes order', '--no-setup');
    assert.equal(code, 0, out);
    const lines = linesOf(out);
    assert.equal(lines[1], 'atlas.md not written: .factory/atlas.json could not be read. Run job.mjs atlas --full to rebuild it.');
    assert.equal(lines[2], 'notes.md not written: factory/memory/notes.json cannot be read: not valid JSON.');
    assert.match(present(lines[3]), /^\[\S+\] stage=intake round=1$/);
  } finally { r.cleanup(); }
});
