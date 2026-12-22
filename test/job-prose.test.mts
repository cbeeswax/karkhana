// End-to-end tests of the job program: the prose command and the module prose in atlas.md, in factory/cli/job/prose.mts (split from job.test.mts, #584).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  atlasHash,
  atlasProseText,
} from '../factory/lib/core.mts';
import { lf } from './context-pack-fixtures.mts';
import {
  atlasJob,
  atlasRepo,
  jobPath,
  linesOf,
  makeRepo,
  notesDir,
  present,
  worktreeOf,
} from './job-harness.mts';
import type { Rec, Repo } from './job-harness.mts';

// ---------------------------------------------------------------- module prose (#323)

const prosePath = (r: Repo) => join(notesDir(r), 'atlas-prose.json');
const proseLock = (r: Repo) => join(notesDir(r), 'atlas-prose.json.lock');
const storedProse = (r: Repo) => JSON.parse(readFileSync(prosePath(r), 'utf8')).modules;
const PROSE_TOKEN = 'gh' + 'p_' + 'A'.repeat(36);
const PROSE_SET = ['prose', 'set', 'src/a.mjs', '--purpose', 'Defines a.', '--convention', 'One export.', '--convention', 'No imports.'];
const PROSE_USAGE = lf('ERROR: Usage: prose set <path> --purpose "<one line>" [--convention "<one line>"]... [--job <job>]', '       prose remove <path>');
const PROSE_LOCKED = lf('ERROR: Another prose command is writing factory/memory/atlas-prose.json; run this one again.');
const PROSE_UNREADABLE = lf('ERROR: factory/memory/atlas-prose.json cannot be read: not valid JSON. Nothing was changed. Fix the file by hand, or restore it with git checkout factory/memory/atlas-prose.json.');
const PROSE_EISDIR = lf('ERROR: factory/memory/atlas-prose.json cannot be read (EISDIR). Nothing was changed.');
const PROSE_LEFT_OUT = 'Recorded module prose was left out of atlas.md: factory/memory/atlas-prose.json cannot be read';
const writeProse = (r: Repo, text: string) => { mkdirSync(notesDir(r), { recursive: true }); writeFileSync(prosePath(r), text); };
/** The bytes of the store, or null when there is none: what a refused command must leave as it found it. */
const proseBytes = (r: Repo) => (existsSync(prosePath(r)) && lstatSync(prosePath(r)).isFile() ? readFileSync(prosePath(r), 'utf8') : null);
const atlasBlockOf = (r: Repo, id: string, path: string) => {
  const lines = linesOf(readFileSync(jobPath(r, id, 'atlas.md'), 'utf8'));
  const at = lines.indexOf(`## ${path}`);
  const end = lines.findIndex((l, i) => i > at && l.startsWith('## '));
  return lines.slice(at, end < 0 ? undefined : end);
};

test('prose set records a stamped purpose and conventions in factory/memory/atlas-prose.json (#323 AC13)', () => {
  const r = atlasRepo();
  try {
    const out = r.job(...PROSE_SET);
    const sha256 = present(atlasHash(readFileSync(join(r.root, 'src', 'a.mjs'))));
    assert.deepEqual(out, { code: 0, out: lf(`Recorded prose for src/a.mjs (stamped ${sha256.slice(0, 12)}).`) });
    const [record] = storedProse(r);
    assert.ok(Number.isFinite(Date.parse(record.recordedAt)));
    assert.deepEqual(record, { path: 'src/a.mjs', sha256, purpose: 'Defines a.', conventions: ['One export.', 'No imports.'], job: null, recordedAt: record.recordedAt });
    assert.equal(readFileSync(prosePath(r), 'utf8'), atlasProseText([record]));
    assert.deepEqual(readdirSync(notesDir(r)), ['atlas-prose.json']);
  } finally { r.cleanup(); }
});

test('prose set --job stamps the file as the job worktree holds it (#323 AC14)', () => {
  const r = atlasRepo();
  try {
    const { id } = atlasJob(r);
    const wt = worktreeOf(r.state(id));
    const CRLF = String.fromCharCode(13, 10);
    const crlf = Buffer.from(`export function a() {}${CRLF}export const b = 2;${CRLF}`);
    writeFileSync(join(wt, 'src', 'a.mjs'), crlf);
    const out = r.job('prose', 'set', 'src/a.mjs', '--job', id, '--purpose', 'Defines a.');
    assert.equal(out.code, 0, out.out);
    const [record] = storedProse(r);
    const lfHash = createHash('sha256').update(lf('export function a() {}', 'export const b = 2;')).digest('hex');
    assert.deepEqual([record.job, record.sha256], [id, lfHash]);
    assert.notEqual(record.sha256, createHash('sha256').update(crlf).digest('hex'));
    writeFileSync(join(wt, 'src', 'new.mjs'), lf('export const n = 1;'));
    execFileSync('git', ['add', 'src/new.mjs'], { cwd: wt });
    assert.equal(r.job('prose', 'set', 'src/new.mjs', '--job', id, '--purpose', 'New.').code, 0);
    assert.deepEqual(r.job('prose', 'set', 'src/new.mjs', '--purpose', 'New.'), { code: 1, out: lf('ERROR: The prose was not recorded: the atlas does not hold src/new.mjs.') });
    assert.deepEqual(storedProse(r).map((m: Rec) => [m.path, m.job]), [['src/a.mjs', id], ['src/new.mjs', id]]);
  } finally { r.cleanup(); }
});

test('atlas.md shows current prose, and the other-version line once the file changed (#323 AC15)', () => {
  for (const changed of [false, true]) {
    const r = atlasRepo();
    try {
      assert.equal(r.job(...PROSE_SET).code, 0);
      if (changed) {
        appendFileSync(join(r.root, 'src', 'a.mjs'), lf('export const later = 1;'));
        r.g('commit', '-q', '-am', 'change a');
      }
      assert.equal(r.job('atlas').code, 0);
      const { id } = atlasJob(r);
      const block = atlasBlockOf(r, id, 'src/a.mjs');
      if (changed) {
        assert.ok(block.includes('The recorded purpose and conventions are for another version of this file, so they are not shown.'), block.join('\n'));
        assert.ok(!block.some((l) => l.startsWith('Purpose (recorded by an agent)')));
      } else {
        assert.deepEqual(block.slice(2, 5), ['Purpose (recorded by an agent): Defines a.', '- Convention: One export.', '- Convention: No imports.']);
      }
    } finally { r.cleanup(); }
  }
});

test('prose checks its arguments in order before it reads anything (#323 AC16)', () => {
  const r = atlasRepo();
  try {
    writeProse(r, '{');
    const { id } = atlasJob(r);
    const refusals = [
      [['prose'], PROSE_USAGE],
      [['prose', 'list', 'src/a.mjs'], PROSE_USAGE],
      [['prose', 'set', '--purpose', 'x'], PROSE_USAGE],
      [['prose', 'remove', 'src/a.mjs', 'src/b.mjs'], PROSE_USAGE],
      [['prose', 'set', 'src/a.mjs', '--zz', 'y', '--5', 'x'], lf('ERROR: prose set does not take --zz.')],
      [['prose', 'remove', 'src/a.mjs', '--job', id], lf('ERROR: prose remove does not take --job.')],
      [['prose', 'set', 'src/a.mjs', '--convention', '--purpose', 'x'], lf('ERROR: --convention needs a value.')],
      [['prose', 'set', 'src/a.mjs', '--purpose', 'x', '--purpose', 'y'], lf('ERROR: --purpose may be given once.')],
      [['prose', 'set', 'src/a.mjs', '--purpose', 'x', '--job', id, '--job', id], lf('ERROR: --job may be given once.')],
      [['prose', 'set', 'src/a.mjs', '--convention', 'x'], lf('ERROR: prose set needs --purpose.')],
      [['prose', 'set', 'src/a.mjs', '--purpose', 'x', '--job', 'nope'], lf('ERROR: No job matches "nope". Run: node factory/bin/job.mjs list')],
    ] satisfies [string[], string][];
    for (const [args, out] of refusals) {
      assert.deepEqual(r.job(...args), { code: 1, out }, args.join(' '));
      assert.equal(proseBytes(r), '{');
    }
    rmSync(worktreeOf(r.state(id)), { recursive: true, force: true });
    assert.deepEqual(r.job('prose', 'set', 'src/a.mjs', '--purpose', 'x', '--job', id),
      { code: 1, out: lf(`ERROR: Job ${id} has no worktree; run prose set without --job to describe the main checkout's file.`) });
    rmSync(prosePath(r));
    assert.deepEqual(r.job('prose', 'set', 'src/nope.mjs', '--purpose', 'x'), { code: 1, out: lf('ERROR: The prose was not recorded: the atlas does not hold src/nope.mjs.') });
    const token = r.job('prose', 'set', PROSE_TOKEN, '--purpose', 'x');
    assert.deepEqual(token, { code: 1, out: lf('ERROR: The prose was not recorded: the atlas does not hold the path given.') });
    assert.equal(proseBytes(r), null);
  } finally { r.cleanup(); }
});

test('prose set takes the lock, reads the store, lists the files and reads the module in that order (#323 AC16a)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(notesDir(r), { recursive: true });
    writeFileSync(proseLock(r), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    writeProse(r, '{');
    assert.deepEqual(r.jobProcess('prose', 'set', 'src/nope.mjs', '--purpose', 'x'), { code: 1, out: PROSE_LOCKED });
    rmSync(proseLock(r));
    assert.deepEqual(r.job('prose', 'set', 'src/nope.mjs', '--purpose', 'x'), { code: 1, out: PROSE_UNREADABLE });
    assert.equal(proseBytes(r), '{');
    rmSync(prosePath(r));
    rmSync(join(r.root, 'src', 'a.mjs'));
    assert.deepEqual(r.job('prose', 'set', 'src/a.mjs', '--purpose', 'x'), { code: 1, out: lf('ERROR: src/a.mjs is not a regular file; nothing was recorded.') });
    r.g('checkout', '--', 'src/a.mjs');
    const { id } = atlasJob(r);
    const wt = worktreeOf(r.state(id));
    // Windows hides the .git file, and a hidden file cannot be opened for writing: replace it.
    rmSync(join(wt, '.git'));
    writeFileSync(join(wt, '.git'), 'gitdir: missing\n');
    const broken = r.job('prose', 'set', 'src/a.mjs', '--job', id, '--purpose', 'x');
    assert.equal(broken.code, 1);
    assert.ok(broken.out.startsWith(`ERROR: Could not list the tracked files of job ${id}'s worktree (`), broken.out);
    assert.ok(!broken.out.includes(wt) && !broken.out.includes('fatal'), broken.out);
    assert.equal(proseBytes(r), null);
    assert.deepEqual(readdirSync(notesDir(r)), []);
  } finally { r.cleanup(); }
});

test('prose set refuses bad text by field and rule, never quoting it, and leaves the store alone (#323 AC17)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job(...PROSE_SET).code, 0);
    const before = proseBytes(r);
    const set = (...flags: string[]) => r.job('prose', 'set', 'src/a.mjs', ...flags);
    assert.deepEqual(set('--purpose', 'p'.repeat(201)), { code: 1, out: lf('ERROR: The prose was not recorded: purpose is 201 characters; the cap is 200.') });
    const keyed = set('--purpose', `Key ${PROSE_TOKEN}`);
    assert.deepEqual(keyed, { code: 1, out: lf('ERROR: The prose was not recorded: purpose: github-token.') });
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((c) => ['--convention', c]);
    assert.deepEqual(set('--purpose', 'x', ...six), { code: 1, out: lf('ERROR: The prose was not recorded: there are 6 conventions; at most 5.') });
    assert.equal(proseBytes(r), before);
  } finally { r.cleanup(); }
});

test('an unreadable store stops prose and leaves prose out of atlas.md with one line (#323 AC18)', () => {
  const r = atlasRepo();
  try {
    writeProse(r, '{');
    assert.deepEqual(r.job(...PROSE_SET), { code: 1, out: PROSE_UNREADABLE });
    assert.deepEqual(r.job('prose', 'remove', 'src/a.mjs'), { code: 1, out: PROSE_UNREADABLE });
    assert.equal(proseBytes(r), '{');
    const absent = atlasJob(r);
    assert.ok(!linesOf(absent.out).some((l) => l.includes(PROSE_LEFT_OUT)), absent.out);
    assert.equal(r.job('atlas').code, 0);
    const { id, out } = atlasJob(r);
    assert.ok(linesOf(out).includes(`${PROSE_LEFT_OUT} (not valid JSON).`), out);
    assert.ok(atlasBlockOf(r, id, 'src/a.mjs').length > 0);
    assert.ok(!readFileSync(jobPath(r, id, 'atlas.md'), 'utf8').includes('recorded'));
    rmSync(prosePath(r));
    mkdirSync(prosePath(r));
    assert.deepEqual(r.job(...PROSE_SET), { code: 1, out: PROSE_EISDIR });
    assert.deepEqual(r.job('prose', 'remove', 'src/a.mjs'), { code: 1, out: PROSE_EISDIR });
    assert.ok(linesOf(atlasJob(r).out).includes(`${PROSE_LEFT_OUT} (EISDIR).`));
    rmSync(prosePath(r), { recursive: true });
    assert.ok(!atlasJob(r).out.includes(PROSE_LEFT_OUT));
  } finally { r.cleanup(); }
  const off = atlasRepo({ atlas: { maxBytes: 0 } });
  try {
    writeProse(off, '{');
    assert.ok(!atlasJob(off).out.includes(PROSE_LEFT_OUT));
  } finally { off.cleanup(); }
});

test('prose set refuses while a live prose command holds the lock, and replaces a stale or broken one (#323 AC19)', () => {
  const r = atlasRepo();
  try {
    mkdirSync(notesDir(r), { recursive: true });
    const live = JSON.stringify({ pid: process.pid, at: new Date().toISOString() });
    writeFileSync(proseLock(r), live);
    assert.deepEqual(r.jobProcess(...PROSE_SET), { code: 1, out: PROSE_LOCKED });
    assert.equal(readFileSync(proseLock(r), 'utf8'), live);
    assert.deepEqual(readdirSync(notesDir(r)), ['atlas-prose.json.lock']);
    for (const lock of [JSON.stringify({ pid: process.pid, at: new Date(Date.now() - 120_000).toISOString() }), 'x']) {
      rmSync(prosePath(r), { force: true });
      writeFileSync(proseLock(r), lock);
      assert.equal(r.jobProcess(...PROSE_SET).code, 0, lock);
      assert.deepEqual(readdirSync(notesDir(r)), ['atlas-prose.json']);
    }
    rmSync(prosePath(r));
    mkdirSync(proseLock(r));
    assert.deepEqual(r.job(...PROSE_SET), { code: 1, out: lf('ERROR: Could not take factory/memory/atlas-prose.json.lock (EISDIR); nothing was changed.') });
    assert.deepEqual(readdirSync(notesDir(r)), ['atlas-prose.json.lock']);
  } finally { r.cleanup(); }
});

test('prose remove drops a record, and refuses one that is not there (#323 AC20)', () => {
  const r = atlasRepo();
  try {
    assert.equal(r.job(...PROSE_SET).code, 0);
    assert.deepEqual(r.job('prose', 'remove', 'src/a.mjs'),
      { code: 0, out: lf('Removed the prose for src/a.mjs. It stays in git history if factory/memory/atlas-prose.json was committed with it.') });
    assert.equal(proseBytes(r), atlasProseText([]));
    assert.deepEqual(r.job('prose', 'remove', 'src/a.mjs'), { code: 1, out: lf('ERROR: No module prose for src/a.mjs.') });
    assert.equal(proseBytes(r), atlasProseText([]));
  } finally { r.cleanup(); }
});

test('help lists the prose command after note (#323 AC21)', () => {
  const r = makeRepo();
  try {
    const lines = r.job('help').out.split(/\r?\n/);
    const at = lines.findIndex((l) => l.startsWith('  note add|'));
    assert.equal(lines[at + 1], `${'  prose set|remove'.padEnd(42)}Module prose: a purpose line and conventions for one atlas module, stamped with its file's hash`);
    assert.ok(present(lines[at + 2]).startsWith('  stats [--split <date>]'));
  } finally { r.cleanup(); }
});
