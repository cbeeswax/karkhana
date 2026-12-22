// End-to-end tests of the job program: the atlas command and atlas.md, in factory/cli/job/atlas.mts and context-files.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DEFAULT_CONFIG,
  buildAtlas,
} from '../factory/lib/core.mts';
import { lf } from './context-pack-fixtures.mts';
import {
  BRIEF_FILES,
  atlasIntake,
  atlasJob,
  atlasPath,
  atlasRepo,
  firstLine,
  jobPath,
  jobText,
  linesOf,
  makeRepo,
  present,
  sloppyOf,
  worktreeOf,
} from './job-harness.mts';
import type { Rec, Repo, RepoConfig } from './job-harness.mts';

// ---------------------------------------------------------------- repo atlas (#319)

const ATLAS_COUNTS = 'Entries: 6, read as JavaScript or TypeScript: 3, names: 1.';

/** buildAtlas's text over the repository's tracked files, read here as the command should read them. */
function expectedAtlas(r: Repo) {
  const files = r.g('ls-files', '-z').split(String.fromCharCode(0)).filter(Boolean);
  const sources = files.filter((f) => existsSync(join(r.root, f))).map((path) => ({ path, bytes: readFileSync(join(r.root, path)) }));
  return buildAtlas({ files, sources }, DEFAULT_CONFIG).text;
}

test('atlas writes the repo atlas of the main checkout and reports its counts (#319 AC24, AC26)', () => {
  const r = atlasRepo();
  try {
    const out = r.job('atlas');
    assert.deepEqual(out, { code: 0, out: lf(`Atlas written: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Full rebuild (no atlas).') });
    const text = readFileSync(atlasPath(r), 'utf8');
    assert.equal(text, expectedAtlas(r));
    const { entries }: { entries: Rec[] } = JSON.parse(text);
    assert.deepEqual(entries.map((e) => e.path), ['.gitignore', 'README.md', 'check.js', 'factory/factory.config.json', 'src/a.mjs', 'src/b.mjs']);
    assert.deepEqual(present(entries.find((e) => e.path === 'src/a.mjs')).names, [{ name: 'a', line: 1, exported: true, callers: ['src/b.mjs'] }]);
    assert.ok(!text.includes(String.fromCharCode(13)));
    assert.equal(existsSync(join(r.root, 'factory', 'jobs')), false);
    assert.equal(r.g('status', '--porcelain'), '');
  } finally { r.cleanup(); }
});

test('atlas leaves the file alone when nothing changed (#319 AC25)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const first = readFileSync(atlasPath(r));
    const written = statSync(atlasPath(r)).mtimeMs;
    utimesSync(atlasPath(r), new Date(0), new Date(0));
    assert.deepEqual(r.job('atlas'), { code: 0, out: lf(`Atlas unchanged: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Reused: 6, rebuilt: 0, dropped: 0, callers re-read: 0.') });
    assert.deepEqual(readFileSync(atlasPath(r)), first);
    assert.equal(statSync(atlasPath(r)).mtimeMs, 0, `not rewritten (was ${written})`);
  } finally { r.cleanup(); }
});

test('atlas.maxBytes 0 turns the command off before git is asked anything (#319 AC27)', () => {
  const r = atlasRepo({ atlas: { maxBytes: 0 } });
  try {
    const off = { code: 0, out: lf('The atlas is off (atlas.maxBytes is 0): nothing was built or written.') };
    assert.deepEqual(r.job('atlas'), off);
    assert.equal(existsSync(atlasPath(r)), false);
    mkdirSync(join(r.root, '.factory'));
    writeFileSync(atlasPath(r), 'old');
    rmSync(join(r.root, '.git'), { recursive: true, force: true, maxRetries: 5 });
    r.env.GIT_CEILING_DIRECTORIES = dirname(r.root);
    assert.deepEqual(r.job('atlas'), off);
    assert.equal(readFileSync(atlasPath(r), 'utf8'), 'old');
  } finally { r.cleanup(); }
});

test('atlas skips a tracked path deleted from disk and counts it (#319 AC28)', () => {
  const r = atlasRepo();
  try {
    rmSync(join(r.root, 'src', 'b.mjs'));
    assert.deepEqual(r.job('atlas'), { code: 0, out: lf(
      'Atlas written: .factory/atlas.json. Entries: 5, read as JavaScript or TypeScript: 2, names: 1.',
      'Full rebuild (no atlas).',
      'Skipped tracked paths that are not regular files or could not be read: 1.') });
    assert.deepEqual(JSON.parse(readFileSync(atlasPath(r), 'utf8')).entries.find((e: Rec) => e.path === 'src/a.mjs').names[0].callers, []);
  } finally { r.cleanup(); }
});

test('atlas names a file the secrets scan withheld by its rules, never its text (#319 AC29)', () => {
  const r = atlasRepo();
  try {
    const ghp = 'ghp' + '_' + 'x1Y2'.repeat(9);
    const akia = 'AK' + 'IA' + 'Q7R2'.repeat(4);
    writeFileSync(join(r.root, 'src', 'k.mjs'), lf('// Token ' + ghp + ' here.', 'const ' + akia + ' = 1;', "import { add } from './m.mjs';", 'add();'));
    r.g('add', '-A');
    r.g('commit', '-q', '-m', 'withheld');
    const { code, out } = r.job('atlas');
    assert.equal(code, 0, out);
    assert.equal(out, lf('Atlas written: .factory/atlas.json. Entries: 7, read as JavaScript or TypeScript: 4, names: 1.', 'Full rebuild (no atlas).',
      'Withheld by the secrets scan: src/k.mjs (aws-access-key, github-token).'));
    const text = readFileSync(atlasPath(r), 'utf8');
    for (const secret of [ghp, akia]) {
      for (let i = 0; i + 8 <= secret.length; i++) assert.ok(!out.includes(secret.slice(i, i + 8)) && !text.includes(secret.slice(i, i + 8)), secret.slice(i, i + 8));
    }
  } finally { r.cleanup(); }
});

test('atlas leaves the old atlas when the write fails, and removes its temp file (#319 AC30)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(atlasPath(r), { recursive: true });
    const { code, out } = r.job('atlas');
    assert.equal(code, 1);
    assert.match(out, /^ERROR: Could not write \.factory\/atlas\.json \([A-Za-z0-9_]+\); the atlas on disk was not changed\.\n$/);
    assert.ok(statSync(atlasPath(r)).isDirectory());
    assert.deepEqual(readdirSync(join(r.root, '.factory')).filter((f) => f.endsWith('.tmp')), []);
  } finally { r.cleanup(); }
});

test('atlas writes nothing when git cannot list the tracked files (#319 AC31)', () => {
  const r = atlasRepo();
  try {
    rmSync(join(r.root, '.git'), { recursive: true, force: true, maxRetries: 5 });
    r.env.GIT_CEILING_DIRECTORIES = dirname(r.root);
    const { code, out } = r.job('atlas');
    assert.equal(code, 1);
    assert.ok(out.startsWith('ERROR: '), out);
    assert.equal(existsSync(atlasPath(r)), false);
  } finally { r.cleanup(); }
});

/** The AC13 edits: src/a.mjs gains a2, and a new src/c.mjs calls it; both staged, not committed. */
function atlasEdit(r: Repo) {
  writeFileSync(join(r.root, 'src', 'a.mjs'), lf('export function a() {}', 'export function a2() {}'));
  writeFileSync(join(r.root, 'src', 'c.mjs'), lf("import { a2 } from './a.mjs';", 'a2();'));
  r.g('add', '-A');
}
const atlasCallersOf = (r: Repo, name: string) => JSON.parse(readFileSync(atlasPath(r), 'utf8')).entries.find((e: Rec) => e.path === 'src/a.mjs').names.find((n: Rec) => n.name === name).callers;
/** A test repository whose .factory/atlas.json holds `text`. */
function atlasRepoWith(text: string, config?: RepoConfig) {
  const r = atlasRepo(config);
  mkdirSync(join(r.root, '.factory'));
  writeFileSync(atlasPath(r), text);
  return r;
}

test('atlas refreshes the stored atlas incrementally after a change (#321 AC13)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    atlasEdit(r);
    assert.deepEqual(r.job('atlas'), { code: 0, out: lf('Atlas written: .factory/atlas.json. Entries: 7, read as JavaScript or TypeScript: 4, names: 2.',
      'Reused: 5, rebuilt: 2, dropped: 0, callers re-read: 0.') });
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
    assert.deepEqual(atlasCallersOf(r, 'a2'), ['src/c.mjs']);
  } finally { r.cleanup(); }
});

test('atlas rebuilds an atlas file it cannot read (#321 AC14)', () => {
  const r = atlasRepoWith('not json');
  try {
    assert.deepEqual(r.job('atlas'), { code: 0, out: lf(`Atlas written: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Full rebuild (the atlas on disk could not be read).') });
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
  } finally { r.cleanup(); }
});

test('atlas --full rebuilds whole with any value, over a broken or a good file (#321 AC15)', () => {
  const r = atlasRepoWith('not json');
  try {
    assert.deepEqual(r.job('atlas', '--full'), { code: 0, out: lf(`Atlas written: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Full rebuild (--full).') });
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
    for (const args of [['--full'], ['--full=no'], ['--full', 'x']]) {
      assert.deepEqual(r.job('atlas', ...args), { code: 0, out: lf(`Atlas unchanged: .factory/atlas.json. ${ATLAS_COUNTS}`, 'Full rebuild (--full).') }, args.join(' '));
    }
  } finally { r.cleanup(); }
});

test('create refreshes an existing atlas before its report (#321 AC18)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    atlasEdit(r);
    const { code, out } = r.job('create', '--title', 'Atlas refresh', '--no-setup');
    assert.equal(code, 0, out);
    assert.match(present(firstLine(out)), /^Created job (\S+) on branch factory\/\1\.$/);
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
    assert.deepEqual(atlasCallersOf(r, 'a2'), ['src/c.mjs']);
  } finally { r.cleanup(); }
});

test('create builds no atlas when there is none (#321 AC19)', () => {
  const r = atlasRepo();
  try {
    const { code, out } = r.job('create', '--title', 'No atlas', '--no-setup');
    assert.equal(code, 0, out);
    assert.match(present(firstLine(out)), /^Created job (\S+) on branch factory\/\1\.$/);
    assert.equal(existsSync(atlasPath(r)), false);
  } finally { r.cleanup(); }
});

test('create rebuilds an atlas file it cannot read (#321 AC20)', () => {
  const r = atlasRepoWith('not json');
  try {
    const { code, out } = r.job('create', '--title', 'Broken atlas', '--no-setup');
    assert.equal(code, 0, out);
    assert.match(present(firstLine(out)), /^Created job (\S+) on branch factory\/\1\.$/);
    assert.equal(readFileSync(atlasPath(r), 'utf8'), expectedAtlas(r));
  } finally { r.cleanup(); }
});

test('a failed atlas refresh adds one sentence to create and never stops the job (#321 AC21)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(atlasPath(r), { recursive: true });
    const { code, out } = r.job('create', '--title', 'Atlas dir', '--no-setup');
    assert.equal(code, 0, out);
    const head = firstLine(out).match(/^Created job (\S+) on branch factory\/\1\. The repo atlas was not refreshed \([A-Za-z0-9_]+\); run job\.mjs atlas to see why\.$/);
    assert.ok(head, out);
    assert.equal(r.state(present(head[1])).stage, 'intake');
    assert.deepEqual(sloppyOf(r, present(head[1])), []);
    assert.ok(statSync(atlasPath(r)).isDirectory());
    assert.deepEqual(readdirSync(join(r.root, '.factory')).filter((f) => f.endsWith('.tmp')), []);
  } finally { r.cleanup(); }
});

test('create leaves the atlas alone when atlas.maxBytes is 0 (#321 AC22)', () => {
  const r = atlasRepoWith('old', { atlas: { maxBytes: 0 } });
  try {
    const { code, out } = r.job('create', '--title', 'Atlas off', '--no-setup');
    assert.equal(code, 0, out);
    assert.match(present(firstLine(out)), /^Created job (\S+) on branch factory\/\1\.$/);
    assert.equal(readFileSync(atlasPath(r), 'utf8'), 'old');
  } finally { r.cleanup(); }
});

/** The brief files of job `id` that carry the "## Repo atlas" section. */
const pointing = (r: Repo, id: string) => BRIEF_FILES.filter((f) => linesOf(readFileSync(jobPath(r, id, f), 'utf8')).includes('## Repo atlas'));
const noteLines = (out: string) => linesOf(out).filter((l) => l.startsWith('atlas.md not written') || l.startsWith('An earlier atlas.md'));

test('create writes atlas.md and every brief points to it (#322 AC13)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const { id, out } = atlasJob(r);
    assert.ok(lstatSync(jobPath(r, id, 'atlas.md')).isFile());
    const atlas = linesOf(readFileSync(jobPath(r, id, 'atlas.md'), 'utf8'));
    assert.ok(atlas.includes('## src/a.mjs') && atlas.includes('## src/b.mjs'));
    assert.ok(!atlas.includes('## Changed since the atlas was built'));
    assert.deepEqual(pointing(r, id), BRIEF_FILES);
    assert.equal(r.job('brief', id, '--role', 'grill').out, `${jobText(r, id, 'brief-grill.md')}\n`);
    assert.equal(firstLine(out), `Created job ${id} on branch factory/${id}.`);
    assert.deepEqual(noteLines(out), []);
  } finally { r.cleanup(); }
});

test('atlas.md is checked against the worktree, uncommitted edits included (#322 AC14)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const { id } = atlasJob(r);
    appendFileSync(join(worktreeOf(r.state(id)), 'src', 'a.mjs'), lf('export const later = 1;'));
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    const atlas = linesOf(readFileSync(jobPath(r, id, 'atlas.md'), 'utf8'));
    assert.ok(!atlas.includes('## src/a.mjs'));
    assert.ok(atlas.includes('## src/b.mjs'));
    const at = atlas.indexOf('## Changed since the atlas was built');
    assert.ok(at > 0);
    assert.deepEqual(atlas.slice(at + 4, at + 5), ['- src/a.mjs']);
  } finally { r.cleanup(); }
});

test('no atlas, or atlas.maxBytes 0, gives no atlas.md and no section (#322 AC15)', () => {
  for (const config of [undefined, { atlas: { maxBytes: 0 } }]) {
    const r = atlasRepo(config);
    try {
      if (config) {
        mkdirSync(join(r.root, '.factory'));
        writeFileSync(atlasPath(r), present(expectedAtlas(r)));
      }
      const { id, out } = atlasJob(r);
      assert.equal(existsSync(jobPath(r, id, 'atlas.md')), false);
      assert.deepEqual(pointing(r, id), []);
      assert.deepEqual(noteLines(out), []);
    } finally { r.cleanup(); }
  }
});

test('deleting the atlas removes atlas.md and the section on the next command (#322 AC16)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const { id } = atlasJob(r);
    rmSync(atlasPath(r));
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    assert.equal(existsSync(jobPath(r, id, 'atlas.md')), false);
    assert.deepEqual(pointing(r, id), []);
    assert.deepEqual(noteLines(intake.out), []);
  } finally { r.cleanup(); }
});

test('an unreadable atlas gives one line and no atlas.md, and the job goes on (#322 AC17)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(atlasPath(r), { recursive: true });
    const { code, out } = r.job('create', '--title', 'Atlas dir', '--no-setup');
    assert.equal(code, 0, out);
    const head = firstLine(out).match(/^Created job (\S+) on branch factory\/\1\. The repo atlas was not refreshed \([A-Za-z0-9_]+\); run job\.mjs atlas to see why\.$/);
    assert.ok(head, out);
    const id = head[1];
    assert.equal(linesOf(out)[1], 'atlas.md not written: .factory/atlas.json could not be read. Run job.mjs atlas --full to rebuild it.');
    assert.equal(existsSync(jobPath(r, present(id), 'atlas.md')), false);
    assert.deepEqual(pointing(r, present(id)), []);
    assert.equal(r.state(present(id)).stage, 'intake');
  } finally { r.cleanup(); }
});

test('a missing worktree gives one line, removes atlas.md, and the command still succeeds (#322 AC18)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job('atlas').code, 0);
    const { id } = atlasJob(r);
    rmSync(worktreeOf(r.state(id)), { recursive: true, force: true });
    const intake = atlasIntake(r, id);
    assert.equal(intake.code, 0, intake.out);
    assert.ok(linesOf(intake.out).includes('atlas.md not written: the atlas could not be checked against the worktree.'), intake.out);
    assert.equal(existsSync(jobPath(r, id, 'atlas.md')), false);
    assert.deepEqual(pointing(r, id), []);
    assert.notEqual(r.state(id).stage, 'intake');
  } finally { r.cleanup(); }
});

test('an atlas.md that is a directory is reported, never pointed to (#322 AC19)', () => {
  for (const built of [true, false]) {
    const r = atlasRepo();
    try {
      const { id } = atlasJob(r);
      mkdirSync(jobPath(r, id, 'atlas.md'));
      if (built) assert.equal(r.job('atlas').code, 0);
      const intake = atlasIntake(r, id);
      assert.equal(intake.code, 0, intake.out);
      const pattern = built
        ? /^atlas\.md not written: it could not be written \([A-Z]+\)\. An earlier atlas\.md could not be removed \([A-Z]+\)\.$/
        : /^An earlier atlas\.md could not be removed \([A-Z]+\)\.$/;
      const notes = noteLines(intake.out);
      assert.equal(notes.length, 1, intake.out);
      assert.match(present(notes[0]), pattern);
      assert.deepEqual(pointing(r, id), []);
    } finally { r.cleanup(); }
  }
});

test('help lists atlas directly after brief (#319 AC32)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const brief = lines.findIndex((l) => l.startsWith('  brief <job> [--role <role>]'));
    assert.equal(lines[brief + 1], '  atlas [--full]'.padEnd(42) + 'Refresh the repo atlas of the main checkout in .factory/atlas.json; --full rebuilds it whole');
  } finally { r.cleanup(); }
});
