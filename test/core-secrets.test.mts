// Tests of factory/lib/core/secrets.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blankRoots,
  jobNotes,
  personalData,
  scanSecrets,
} from '../factory/lib/core.mts';
import {
  NF_TEXT,
  NF_WITHHELD_LIST,
  NOTES_FIXTURE,
  NOTES_JOB,
  fakeAws,
  nfWith,
  out,
} from './core-shared.mts';


test('blankRoots: Windows and POSIX roots in either slash form or case', () => {
  const cases: [string[], string, string][] = [
    [['C:\\Users\\Ann\\proj'], 'see C:\\Users\\Ann\\proj\\x.txt', 'see <root>\\x.txt'],
    [['C:\\Users\\Ann\\proj'], 'see C:/Users/Ann/proj/x.txt', 'see <root>/x.txt'],
    [['C:\\Users\\Ann\\proj'], 'see c:\\users\\ann\\PROJ\\x.txt', 'see <root>\\x.txt'],
    [['C:\\Users\\Ann\\proj'], 'see C:/USERS/ann/proj/x.txt', 'see <root>/x.txt'],
    [['/home/ann/proj'], 'see /home/ann/proj/x.txt', 'see <root>/x.txt'],
    [['/home/ann/proj'], 'see \\home\\ann\\proj\\x.txt', 'see <root>\\x.txt'],
    [['/home/ann/proj'], 'see /HOME/Ann/proj/x.txt', 'see <root>/x.txt'],
  ];
  for (const [roots, input, expected] of cases) {
    const out = blankRoots(input, roots);
    assert.equal(out, expected, input);
    assert.doesNotMatch(out, /ann/i);
  }
});

test('blankRoots: nested roots go longest first, and unusable roots are ignored', () => {
  const roots = ['/home/ann', '/home/ann/proj/.factory/worktrees/9-x', '/home/ann/proj'];
  assert.equal(blankRoots('a /home/ann/proj/.factory/worktrees/9-x/f b /home/ann/proj/g c /home/ann/h', roots), 'a <root>/f b <root>/g c <root>/h');
  assert.equal(blankRoots('x /a/b y', [undefined, null, 42, '', '/']), 'x /a/b y');
  assert.equal(blankRoots('', ['/home/ann']), '');
});
const fakeGh = `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`;

test('scanSecrets finds credentials and never returns them', () => {
  const hits = scanSecrets(`const ok = 1;\nconst key = "${fakeAws}";\nconst t = "${fakeGh}";`);
  assert.deepEqual(hits.map((h) => [h.rule, h.line]), [['aws-access-key', 2], ['github-token', 3]]);
  assert.ok(!JSON.stringify(hits).includes(fakeAws));
  assert.equal(scanSecrets(`password = "${'hunter2hunter2hunter2'}"`).length, 1);
});

test('scanSecrets ignores placeholders and environment lookups', () => {
  assert.equal(scanSecrets('api_key = "your-api-key-goes-here"').length, 0);
  assert.equal(scanSecrets('const apiKey = process.env.API_KEY;').length, 0);
  assert.equal(scanSecrets('password: "${DB_PASSWORD_FROM_ENV}"').length, 0);
});
const NF_CTRL = String.fromCharCode(1);
const NF_PEM = `${'-'.repeat(5)}BEGIN RSA${String.fromCharCode(10)}PRIVATE KEY${'-'.repeat(5)}`;
const NF_HOME = `see${NF_CTRL}/home/bob/x for the file`;

test('research notes delivery: the whole rendered text passes both scans, or nothing is written (#324 AC6)', () => {
  const lists = { shown: ['N2', 'N1'], stale: ['N3'], withheld: NF_WITHHELD_LIST, dropped: [], limit: 8000 };
  assert.deepEqual(jobNotes(nfWith('N1', { fact: NF_PEM }), NOTES_JOB), { text: null, reason: 'secret', ...lists, secrets: ['private-key'] });
  // The per-note check reads the field as stored and finds nothing.
  assert.deepEqual(personalData(NF_HOME), []);
  assert.deepEqual(jobNotes(nfWith('N1', { fact: NF_HOME }), NOTES_JOB), { text: null, reason: 'secret', ...lists, secrets: ['home-path'] });
  assert.deepEqual(jobNotes(nfWith('N3', { topic: `x${NF_CTRL}/home/bob` }), NOTES_JOB), { text: null, reason: 'secret', ...lists, secrets: ['home-path'] });
  const two = NOTES_FIXTURE.map((n) => (n.id === 'N1' ? { ...n, fact: NF_PEM } : n.id === 'N2' ? { ...n, fact: NF_HOME } : n));
  assert.deepEqual(jobNotes(two, NOTES_JOB), { text: null, reason: 'secret', ...lists, secrets: ['private-key', 'home-path'] });
  assert.deepEqual(scanSecrets(NF_TEXT), []);
  assert.deepEqual(personalData(NF_TEXT), []);
});
