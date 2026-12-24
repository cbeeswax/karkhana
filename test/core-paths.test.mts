// Tests of factory/lib/core/paths.mts, split out of core.test.mjs (#566).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  changedPaths,
  charterFiles,
  charterGlobs,
  decideApproval,
  frontPageFiles,
  frontPageGlobs,
  globToRegExp,
  journeyGlobs,
  matchesAny,
  mergeConfig,
  slugify,
} from '../factory/lib/core.mts';
import {
  BS,
  addedNames,
  cfg,
  names,
  noAudit,
  reroute,
} from './core-shared.mts';
import type { Config } from '../factory/lib/core/config-types.mts';
import type { Reroute } from '../factory/lib/core/routing/index.mts';
import { dig, isPlain } from '../factory/lib/core/values.mts';
import { untyped } from './untyped.mts';

/** mergeConfig returns unknown; these tests pass its result as a config, so it is checked to be a whole one first. */
const isConfig = (x: unknown): x is Config => isPlain(x) && Object.keys(DEFAULT_CONFIG).every((key) => Object.hasOwn(x, key));
const merged = (base: Config, over: unknown): Config => {
  const m = mergeConfig(base, over);
  assert.ok(isConfig(m), 'mergeConfig gives a whole config');
  return m;
};


test('slugify makes short, safe ids', () => {
  assert.equal(slugify('Add Dark Mode!! (v2)'), 'add-dark-mode-v2');
  assert.equal(slugify(''), 'job');
  assert.ok(slugify('x'.repeat(100)).length <= 40);
});

test('globs', () => {
  assert.ok(globToRegExp('**/migrations/**').test('db/migrations/001.sql'));
  assert.ok(globToRegExp('**/migrations/**').test('migrations/001.sql'));
  assert.ok(globToRegExp('factory/**').test('factory/bin/job.mjs'));
  assert.ok(!globToRegExp('factory/**').test('src/factory.js'));
  assert.ok(globToRegExp('**/*.test.*').test('src/a/b.test.ts'));
  assert.ok(!globToRegExp('*.js').test('src/a.js'));
});

test('charter: the default list and which root paths it matches', () => {
  const defaults = ['PRODUCT.md', 'DESIGN.md', 'CONSTRAINTS.md', 'GLOSSARY.md', 'CONTEXT.md', 'docs/adr/**'];
  assert.deepEqual(DEFAULT_CONFIG.charter, defaults);
  const yes = ['PRODUCT.md', 'DESIGN.md', 'CONSTRAINTS.md', 'GLOSSARY.md', 'CONTEXT.md', 'docs/adr/0001-x.md', 'docs/adr/old/x.md'];
  const no = ['factory/DESIGN.md', 'src/widgets/DESIGN.md', 'src/docs/adr/x.md', 'PRODUCT.md.bak', 'MY-PRODUCT.md', 'README.md', 'src/a.js'];
  assert.deepEqual(charterFiles([...no, ...yes]), yes);
  assert.deepEqual(charterFiles(['product.md', 'Design.md', 'DOCS/ADR/x.md']), ['product.md', 'Design.md', 'DOCS/ADR/x.md'], 'case-insensitive, original spelling');
  assert.deepEqual(charterFiles(['docs\\adr\\x.md']), ['docs\\adr\\x.md'], 'backslashes read as /');
  assert.deepEqual(charterFiles(['PRODUCT.md', 'a.js', 'PRODUCT.md']), ['PRODUCT.md']);
  assert.deepEqual(charterFiles([7, null, 'PRODUCT.md']), ['PRODUCT.md']);
  for (const p of ['PRODUCT.md', null, undefined, {}]) assert.deepEqual(charterFiles(p), [], String(p));
});

test('charter: an invalid list falls back to the default, [] turns it off, a project list replaces it', () => {
  for (const charter of [undefined, null, 'PRODUCT.md', ['VISION.md', 7], [''], ['VISION.md', null]]) {
    assert.deepEqual(charterGlobs({ charter }), DEFAULT_CONFIG.charter, JSON.stringify(charter));
    assert.deepEqual(charterFiles(['PRODUCT.md'], { charter }), ['PRODUCT.md'], JSON.stringify(charter));
  }
  assert.deepEqual(charterFiles(['PRODUCT.md'], { charter: [] }), []);
  const vision = merged(DEFAULT_CONFIG, { charter: ['VISION.md'] });
  assert.deepEqual(charterFiles(['VISION.md', 'PRODUCT.md'], vision), ['VISION.md']);
  assert.equal(globToRegExp('PRODUCT.md').flags, '', 'the shared matcher stays case-sensitive');
  assert.deepEqual(decideApproval({ job: { id: 'j1', risk: 'low', lastGate: { none: false } }, recommendation: 'merge', files: ['FACTORY/x.js'] }, noAudit), { merge: true, reasons: [] });
});

test('front page: the default list and frontPageGlobs falls back on an invalid value (AC1)', () => {
  assert.deepEqual(DEFAULT_CONFIG.frontPage, ['README.md']);
  const keys = Object.keys(DEFAULT_CONFIG);
  assert.equal(keys[keys.indexOf('charter') + 1], 'frontPage');
  assert.deepEqual(frontPageGlobs(), ['README.md']);
  assert.deepEqual(frontPageGlobs({ frontPage: ['docs/index.md'] }), ['docs/index.md']);
  assert.deepEqual(frontPageGlobs({ frontPage: [] }), []);
  for (const c of [null, [null], { frontPage: 'README.md' }, { frontPage: ['README.md', 7] }, { frontPage: [''] }, { frontPage: null }]) {
    assert.deepEqual(untyped(frontPageGlobs, c), ['README.md'], JSON.stringify(c));
  }
});

test('front page: frontPageFiles matches root globs case-insensitively and never throws (AC2)', () => {
  assert.deepEqual(frontPageFiles(['README.md', 'docs/README.md', 'readme.md', 'README.md', 'README.MD']), ['README.md', 'readme.md', 'README.MD']);
  assert.deepEqual(frontPageFiles(['docs/guide.md']), []);
  assert.deepEqual(frontPageFiles([]), []);
  for (const p of [null, [null], 'README.md']) assert.deepEqual(frontPageFiles(p), [], JSON.stringify(p));
  assert.deepEqual(frontPageFiles(['README.md'], null), ['README.md']);
  assert.deepEqual(untyped(frontPageFiles, ['README.md'], [null]), ['README.md']);
  assert.deepEqual(frontPageFiles(['README.md'], { frontPage: [] }), []);
  assert.deepEqual(frontPageFiles(['./README.md', 'README.md ']), []);
  const BS = String.fromCharCode(92);
  assert.deepEqual(frontPageFiles(['docs' + BS + 'index.md'], { frontPage: ['docs/index.md'] }), ['docs' + BS + 'index.md']);
  for (const v of [undefined, null, true, 0, 'x', [], {}, [null], [{}], { frontPage: [{}] }, { frontPage: { a: 1 } }]) {
    assert.doesNotThrow(() => untyped(frontPageGlobs, v), JSON.stringify(v));
    assert.doesNotThrow(() => untyped(frontPageFiles, v, v), JSON.stringify(v));
    assert.doesNotThrow(() => untyped(frontPageFiles, ['README.md'], v), JSON.stringify(v));
  }
});

test('glob helpers: case is ignored only when asked, so every existing caller matches as before', () => {
  assert.equal(matchesAny('src/Auth/x.js', ['**/auth/**']), false);
  assert.equal(matchesAny('src/Auth/x.js', ['**/auth/**'], { ignoreCase: true }), true);
  assert.equal(globToRegExp('**/auth/**').flags, '');
  assert.equal(globToRegExp('**/auth/**', { ignoreCase: true }).flags, 'i');
});

test('changedPaths: every path column of --name-status, once each, git quoting undone', () => {
  assert.deepEqual(changedPaths('M\ta.js\nR100\tsrc/auth/s.js\tsrc/core/s.js\nA\ta.js'), ['a.js', 'src/auth/s.js', 'src/core/s.js']);
  assert.deepEqual(changedPaths('M\tpackage.json\r\n\r\n\nD\tb.js\r\n'), ['package.json', 'b.js']);
  for (const x of [null, undefined, 42, ['M\ta.js']]) assert.deepEqual(changedPaths(x), []);
  assert.deepEqual(changedPaths('M\t"src/\\303\\251.css"'), ['src/é.css']);
  assert.deepEqual(changedPaths('M\t"a\\"b.css"\nM\t"t\\tn\\nb\\\\s"'), ['a"b.css', 't\tn\nb\\s']);
  assert.deepEqual(changedPaths('M\t"package.json\nM\t package.json \nM\t"'), ['"package.json', ' package.json ', '"']);
});

test('decideReroute: boundary probes beyond the spec table', () => {
  const pass = (d: Reroute, names: string[]) => assert.deepEqual(addedNames(d), names);
  pass(reroute(['package.json', 'package.json']), ['security']);
  assert.deepEqual(reroute(['package.json', 'package.json']).added.surfaces, [{ name: 'deps', paths: ['package.json'] }]);
  for (const files of [[], 'package.json', ['package.json.bak', 'src/authority.txt'], [''], [42, null], ['pkg/.github/workflows/ci.yml'], [' package.json']]) pass(reroute(files), []);
  for (const files of [['PACKAGE.JSON'], ['src\\auth\\session.js'], ['a/b/package.json'], ['./package.json'], ['node_modules/left-pad/package.json']]) pass(reroute(files), ['security']);
  for (const ns of ['R100\tsrc/auth/s.js\tsrc/core/s.js', 'D\tpackage.json', 'M\tpackage.json\r\n']) pass(reroute(changedPaths(ns)), ['security']);
  for (const ns of ['M\t"src/\\303\\251.css"', 'M\t"a\\"b.css"']) pass(reroute(changedPaths(ns)), ['ux', 'ui']);
  pass(reroute(changedPaths('M\t"package.json')), []);
  const opus = reroute(['package.json'], { reviewers: [{ name: 'code', model: 'opus' }, { name: 'qa', model: 'sonnet' }] });
  assert.deepEqual(opus.reviewers.map((r) => dig(r, 'model')), ['opus', 'sonnet', 'sonnet']);
  const sp = (surfacePaths: Config['surfacePaths']): Config => ({ ...cfg, surfacePaths });
  // A config whose surfacePaths is undefined is what the Config type refuses, so it is built through untyped.
  const noSurfacePaths = untyped(sp, undefined);
  assert.ok(isConfig(noSurfacePaths));
  pass(reroute(['package.json'], {}, noSurfacePaths), []);
  pass(reroute(['package.json'], {}, sp({ deps: ['**/package.json', '**/package.json'] })), ['security']);
  pass(reroute(['bench/run.js'], {}, merged(cfg, { surfacePaths: { perf: ['**/bench/**'] } })), ['performance']);
  pass(reroute(['manifest.txt'], {}, merged(cfg, { surfacePaths: { deps: ['**/manifest.txt'] } })), ['security']);
});

test('journeyGlobs: the non-empty string entries of journeyTests, [] for anything else (#642)', () => {
  assert.deepEqual(DEFAULT_CONFIG.journeyTests, []);
  assert.deepEqual(journeyGlobs(DEFAULT_CONFIG), []);
  assert.deepEqual(journeyGlobs({ journeyTests: ['e2e/**', '', 3, null, 'a.ts'] }), ['e2e/**', 'a.ts']);
  for (const c of [null, undefined, 7, 'x', [], {}, { journeyTests: 'e2e/**' }, { journeyTests: { a: 'b' } }]) assert.deepEqual(journeyGlobs(c), [], JSON.stringify(c));
});
