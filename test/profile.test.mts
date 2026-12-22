// The project profile (#470): profile.md, worked out once per job from the files tracked at the base and its recent
// commit subjects, so agents do not rediscover the layout by listing folders (factory/lib/core/profile.mts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  PROFILE_POINTER,
  profileLimit,
  projectProfile,
  renderBrief,
} from '../factory/lib/core.mts';

const f = (path: string, bytes = 100) => ({ path, bytes });
const FILES = [
  f('src/split-rows.js'), f('src/join-rows.js'), f('src/csv-quote.js'), f('src/index.js', 90000),
  f('test/split-rows.test.js'), f('test/join-rows.test.js'), f('test/csv-quote.test.js'),
  f('tools/build_site.py'), f('tools/test_build_site.py'), f('tools/make_docs.py'),
  f('eslint.config.js'), f('.prettierrc'), f('package-lock.json', 500000), f('README.md'),
];
const SUBJECTS = ['feat(csv): quote fields', 'fix: empty rows', 'Add a README', 'chore: bump'];
const CFG = { ...DEFAULT_CONFIG, checks: [{ name: 'test', cmd: 'npm test' }, { name: 'bad', cmd: 'a`b' }] };

test('profileLimit reads profile.maxBytes, 0 turns it off, anything else falls back to 3000', () => {
  assert.deepEqual(DEFAULT_CONFIG.profile, { maxBytes: 3000 });
  assert.equal(profileLimit({ profile: { maxBytes: 0 } }), 0);
  assert.equal(profileLimit({ profile: { maxBytes: 500 } }), 500);
  for (const cfg of [undefined, null, {}, { profile: 5 }, { profile: { maxBytes: -1 } }, { profile: { maxBytes: 1.5 } }]) assert.equal(profileLimit(cfg), 3000, JSON.stringify(cfg));
});

test('projectProfile states languages, tests, checks, file names, tool settings, commit style and large files', () => {
  const { text, reason } = projectProfile({ files: FILES, subjects: SUBJECTS }, CFG);
  assert.equal(reason, null);
  assert.ok(text !== null);
  assert.match(text, /^# Project profile\n/);
  assert.match(text, /## Languages\n\nJavaScript 73%, Python 27% of 11 source files\./);
  assert.match(text, /## Tests\n\n4 test files\.\n- Named `x\.test\.js` \(3\), as `test\/csv-quote\.test\.js`\.\n- Named `test_x\.py` \(1\), as `tools\/test_build_site\.py`\.\n- Most live in `test\/` \(3\), `tools\/` \(1\)\./);
  assert.match(text, /## Checks the gate runs\n\n- test: `npm test`\n\n/, 'a command holding a backtick is left out');
  assert.match(text, /- `src\/`: kebab-case \(3 of 3 names with more than one word\)/);
  assert.match(text, /- `tools\/`: snake_case \(3 of 3 names with more than one word\)/);
  assert.match(text, /## Lint, format and type settings\n\nESLint, Prettier\./);
  assert.match(text, /## Commit subjects\n\nConventional Commits \(`type\(scope\): summary`\): 3 of the last 4 use a type prefix; the median subject is \d+ characters\./);
  assert.match(text, /## Large files\n\nSearch these or read them in parts; do not read them whole\.\n\n- `src\/index\.js` \(90 KB\)\n$/);
  assert.doesNotMatch(text, /package-lock/, 'generated files count nowhere');
  assert.equal(projectProfile({ files: [...FILES].reverse(), subjects: SUBJECTS }, CFG).text, text, 'input order does not matter');
});

test('projectProfile: off, empty, cut to the limit, and any value of an input', () => {
  assert.deepEqual(projectProfile({ files: FILES }, { ...CFG, profile: { maxBytes: 0 } }), { text: null, reason: 'off' });
  assert.deepEqual(projectProfile({ files: [] }, CFG), { text: null, reason: 'empty' });
  for (const v of [undefined, null, 5, 'x', [null, { path: 3 }, { path: '"q"', bytes: 1 }, { path: 'a.js', bytes: -1 }]]) assert.deepEqual(projectProfile({ files: v, subjects: v }, CFG), { text: null, reason: 'empty' });
  assert.equal(projectProfile(undefined, CFG).reason, 'empty');
  const cut = projectProfile({ files: FILES, subjects: SUBJECTS }, { ...CFG, profile: { maxBytes: 400 } }).text;
  assert.ok(cut !== null);
  assert.ok(Buffer.byteLength(cut) <= 400, `${Buffer.byteLength(cut)} bytes`);
  assert.match(cut, /\n\(Cut to profile\.maxBytes, 400 bytes\.\)\n$/);
  const plain = projectProfile({ files: [f('a.js')], subjects: ['Add a thing', 'Fix it'] }, DEFAULT_CONFIG).text;
  assert.ok(plain !== null);
  assert.match(plain, /No test files found\./);
  assert.match(plain, /plain sentences, no type prefix: 0 of the last 2/);
  assert.match(plain, /## Checks the gate runs\n\nNone configured\./);
  assert.doesNotMatch(plain, /## Large files/);
});

test('renderBrief adds the fixed Project profile pointer only when profile.md is there, before the atlas', () => {
  const job = { id: '1-a', title: 'A', type: 'feature', risk: 'low', pain: 'low', surfaces: [] };
  const without = renderBrief(job, [], DEFAULT_CONFIG);
  const withIt = renderBrief(job, [], DEFAULT_CONFIG, [], null, null, null, true, false, true);
  assert.doesNotMatch(without, /## Project profile/);
  assert.ok(withIt.includes(PROFILE_POINTER.join('\n')));
  assert.ok(withIt.indexOf('## Project profile') < withIt.indexOf('## Repo atlas'));
  assert.equal(renderBrief(job, [], DEFAULT_CONFIG, [], null, null, null, false, false, 'yes'), without, 'only true adds it');
});
