// Tests of decideReworkScope, in factory/lib/core/spec/review-citations.mts (split from core-spec-checks.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideReworkScope,
  detectedSloppy,
  sloppyEntry,
} from '../factory/lib/core.mts';
import { assertLinear, hostileTails } from './hostile-inputs.mts';
import type { MakeWork } from './hostile-inputs.mts';
import type { ReworkRule, ReworkScope } from '../factory/lib/core/spec/index.mts';
import type { DetectedSloppy } from '../factory/lib/core/spend/index.mts';
import { untyped } from './untyped.mts';
import { nth } from './core-spec-fixtures.mts';

// ---------------------------------------------------------------- a rework that touched no cited file (#245)

{
  const NL = String.fromCharCode(10);
  const BS = String.fromCharCode(92);
  const FENCE = '`'.repeat(3);
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const C = 'c'.repeat(40);
  // A failed review whose one finding holds `lines` from line 5 on, in REVIEW_CONTRACT.md's shape.
  const FAIL = (...lines: string[]): string => ['# Code review, round 1: FAIL', '', '## Findings', '### [major] Quoted commas split a field', ...lines,
    '- **Repeats:** no', '', '## What I checked', 'The parser and its test.', ''].join(NL);
  const WHERE = (path: string): string => '- **Where:** ' + path;
  const TREE = ['README.md', 'src/csv.js', 'src/parse.js', 'test/parse.test.js'];
  const FAILED = (commit: unknown = A) => ({ verdict: 'fail', at: 'T', summary: '', commit, repeated: [] });
  const PASSED = { verdict: 'pass', at: 'T', summary: '', commit: A };
  const SCOPE = {
    previous: { code: FAILED(), qa: PASSED },
    head: B,
    texts: { code: FAIL(WHERE('src/parse.js:12')) },
    files: TREE,
    changed: ['src/csv.js'],
    ancestor: true,
  };
  const scope = (over: object = {}): [ReworkRule, DetectedSloppy[]] => { const d = decideReworkScope({ ...SCOPE, ...over }); return [d.rule, detectedSloppy('rework-scope', d)]; };
  const held = (detail?: string): [string, unknown[]] => ['untouched', [detail === undefined ? { kind: 'rework-untouched' } : { kind: 'rework-untouched', detail }]];
  const quiet = (rule: string): [string, unknown[]] => [rule, []];
  const BOTH = { code: FAILED(), qa: FAILED() };
  const decided = (rule: string, failed: string[], cited: number = 0, byReviewer: Record<string, string> = {}) => ({ rule, failed, cited, byReviewer });

  test('decideReworkScope: rules in order (#245 AC1)', () => {
    assert.deepEqual(decideReworkScope(SCOPE), decided('untouched', ['code'], 1, { code: 'untouched' }));
    for (const input of [undefined, null, [null], 'x', 7, { ...SCOPE, previous: null }, { ...SCOPE, previous: [FAILED()] }]) {
      assert.deepEqual(decideReworkScope(input), decided('first-review', []), JSON.stringify(input));
    }
    assert.deepEqual(untyped(decideReworkScope), decided('first-review', []));
    assert.deepEqual(decideReworkScope({ ...SCOPE, previous: { code: 'fail', qa: PASSED } }), decided('none-failed', []));
    assert.deepEqual(decideReworkScope({ ...SCOPE, previous: { code: { ...FAILED(), verdict: 'FAIL' } } }), decided('none-failed', []));
    assert.deepEqual(decideReworkScope({ ...SCOPE, get previous() { throw new Error('boom'); } }), decided('unreadable', []));
    assert.deepEqual(decideReworkScope({ ...SCOPE, get changed() { throw new Error('boom'); } }), decided('unreadable', []));
    for (const over of [{ head: 'abc' }, { files: 'x' }, { changed: undefined }, { ancestor: 1 }, { previous: { code: FAILED(null) } }]) {
      assert.deepEqual(decideReworkScope({ ...SCOPE, ...over }), decided('unreadable', ['code']), JSON.stringify(over));
    }
    assert.deepEqual(decideReworkScope({ ...SCOPE, head: A }), decided('unchanged', ['code']));
    assert.deepEqual(decideReworkScope({ ...SCOPE, head: A, ancestor: false }), decided('unchanged', ['code']));
    assert.deepEqual(decideReworkScope({ ...SCOPE, ancestor: false }), decided('not-ancestor', ['code']));
    assert.deepEqual(decideReworkScope({ ...SCOPE, ancestor: false, texts: null }), decided('not-ancestor', ['code']));
  });

  test('decideReworkScope: marks per failed reviewer (#245 AC2)', () => {
    const both = (texts: unknown, previous: unknown = BOTH): ReworkScope => decideReworkScope({ ...SCOPE, previous, texts });
    assert.deepEqual(both({ code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/csv.js:3')) }),
      decided('touched', ['code', 'qa'], 2, { code: 'untouched', qa: 'touched' }));
    assert.deepEqual(both({ code: FAIL(WHERE('src/parse.js:12')), qa: null }),
      decided('unreadable', ['code', 'qa'], 1, { code: 'untouched', qa: 'unreadable' }));
    assert.equal(both({ code: null, qa: FAIL(WHERE('src/csv.js:3')) }).rule, 'touched');
    assert.deepEqual(both({ code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/parse.js:12'), WHERE('test/parse.test.js:4')) }),
      decided('untouched', ['code', 'qa'], 2, { code: 'untouched', qa: 'untouched' }));
    assert.deepEqual(both({ code: FAIL(), qa: FAIL(WHERE('the parser')) }),
      decided('no-citations', ['code', 'qa'], 0, { code: 'no-citations', qa: 'no-citations' }));
    assert.deepEqual(both({ code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/csv.js:3')) }, { code: FAILED(), qa: PASSED }),
      decided('untouched', ['code'], 1, { code: 'untouched' }));
    for (const texts of [null, 'x', [FAIL(WHERE('src/parse.js:12'))]]) {
      assert.deepEqual(decideReworkScope({ ...SCOPE, texts }), decided('unreadable', ['code'], 0, { code: 'unreadable' }), JSON.stringify(texts));
    }
    const named = decideReworkScope({ ...SCOPE, previous: { constructor: FAILED() }, texts: { constructor: FAIL(WHERE('src/parse.js:12')) } });
    assert.deepEqual(named, decided('untouched', ['constructor'], 1, { constructor: 'untouched' }));
    assert.ok(Object.hasOwn(named.byReviewer, 'constructor'));
    assert.deepEqual(decideReworkScope({ ...SCOPE, texts: { ...Object.create({ code: FAIL(WHERE('src/parse.js:12')) }) } }).rule, 'unreadable',
      'an inherited text is not read');
  });

  test('decideReworkScope: first-parent changes, not a two-dot diff (#245 AC3)', () => {
    assert.deepEqual(scope({ changed: ['src/csv.js'] }), held('code'));
    assert.deepEqual(scope({ changed: ['src/csv.js', 'src/parse.js'] }), quiet('touched'));
  });

  test('detectedSloppy rework-scope: at most one rework-untouched entry (#245 AC5)', () => {
    assert.deepEqual(scope(), held('code'));
    const twoInput = { ...SCOPE, previous: BOTH, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('test/parse.test.js:4')) } };
    const slashInput = { ...SCOPE, previous: { 'a/b': FAILED() }, texts: { 'a/b': FAIL(WHERE('src/parse.js:12')) } };
    const two = detectedSloppy('rework-scope', decideReworkScope(twoInput));
    const slash = detectedSloppy('rework-scope', decideReworkScope(slashInput));
    assert.deepEqual(two, held('code, qa')[1]);
    assert.deepEqual(slash, held()[1]);
    assert.deepEqual(detectedSloppy('rework-scope', { rule: 'untouched', failed: ['code', 7] }), held('code')[1]);
    const thirty = Array.from({ length: 30 }, (_, i) => `reviewer${String(i).padStart(2, '0')}`);
    assert.deepEqual(detectedSloppy('rework-scope', { rule: 'untouched', failed: thirty }), held()[1]);
    for (const facts of [{ rule: 'untouched' }, { rule: 'untouched', failed: 'code' }, { rule: 'untouched', failed: [] }]) {
      assert.deepEqual(detectedSloppy('rework-scope', facts), held()[1], JSON.stringify(facts));
    }
    const throwing = { rule: 'untouched', get failed() { throw new Error('boom'); } };
    for (const facts of [null, [null], 'x', {}, { rule: 'touched', failed: ['code'] }, { rules: ['unchanged'] }, throwing]) {
      assert.deepEqual(detectedSloppy('rework-scope', facts), [], String(facts));
    }
    for (const rule of ['first-review', 'none-failed', 'unreadable', 'unchanged', 'not-ancestor', 'touched', 'no-citations']) {
      assert.deepEqual(detectedSloppy('rework-scope', { rule, failed: ['code'] }), [], rule);
    }
    assert.deepEqual(detectedSloppy('review-loop', { rule: 'untouched', failed: ['code'] }), []);
    assert.deepEqual(detectedSloppy('build-note', { problems: [{ rule: 'rework-untouched' }] }), []);
    for (const [found] of [scope()[1], two, slash]) {
      assert.ok(found);
      const entry = sloppyEntry(found.kind, { round: 2, at: 'T', detail: found.detail });
      assert.deepEqual([entry.kind, entry.stage, entry.detail], [found.kind, 'build', found.detail]);
      assert.equal(Object.hasOwn(entry, 'detail'), Object.hasOwn(found, 'detail'));
    }
  });

  test('decideReworkScope grows linearly (#245 AC7)', () => {
    const call = (over: object) => (): ReworkScope => decideReworkScope({ ...SCOPE, ...over });
    const names = (size: number, make: (i: number) => string): string[] => Array.from({ length: size }, (_, i) => make(i));
    const shapes: Record<string, MakeWork> = {
      g1: (size) => {
        const paths = names(size, (i) => `src/f${i}.js`);
        return call({ texts: { code: FAIL(...paths.map(WHERE)) }, files: paths });
      },
      g2: (size) => call({ texts: { code: FAIL(WHERE(names(size, (i) => `src/f${i}.js`).join(' '))) } }),
      g3: (size) => call({ files: names(size, (i) => `src/f${i}.js`), changed: names(size, (i) => `lib/g${i}.js`) }),
      g4: (size) => {
        const reviewers = names(size, (i) => `r${i}`);
        return call({ previous: Object.fromEntries(reviewers.map((r) => [r, FAILED()])),
          texts: Object.fromEntries(reviewers.map((r) => [r, WHERE('src/parse.js:12')])) });
      },
      g6: (size) => call({ texts: { code: FAIL(WHERE('a/'.repeat(size) + 'x.js')) } }),
    };
    for (const [label, make] of Object.entries(shapes)) assertLinear(label, make);
    for (let t = 0; t < 8; t++) assertLinear(`g5 tail ${t}`, (size) => call({ texts: { code: FAIL(WHERE(nth(hostileTails(size), t))) } }));
  });

  test('decideReworkScope is an anchor, straight before documentCitations (#245 AC8)', () => {
    const { anchors } = DEFAULT_CONFIG.probes;
    assert.equal(anchors[anchors.indexOf('documentCitations') - 1], 'decideReworkScope');
    assert.equal(anchors.filter((a) => a === 'decideReworkScope').length, 1);
  });

  test('decideReworkScope: every row of the spec\'s Boundary probes table (#245)', () => {
    const where = (...paths: string[]) => ({ texts: { code: FAIL(...paths.map(WHERE)) } });
    const rows: [string, object, [string, unknown[]]][] = [
      ['S1 missing', { texts: { code: FAIL() } }, quiet('no-citations')],
      ['S1 twice', where('src/parse.js:12', 'src/parse.js:12'), held('code')],
      ['S1 stray', where('src/parse.js:12, called from src/csv.js'), quiet('touched')],
      ['path any', where('test/parse.test.js:4'), held('code')],
      ['path diff-prefix', where('b/src/csv.js:3'), quiet('touched')],
      ['path code-span', where('`src/csv.js:3`'), quiet('touched')],
      ['path nowhere', where('src/missing.js:3'), quiet('no-citations')],
      ['path new-file', { ...where('test/csv.test.js'), changed: ['test/csv.test.js'] }, quiet('touched')],
      ['path job-folder', { ...where('factory/jobs/7-csv/build-1.md:1'), changed: ['factory/jobs/7-csv/build-1.md'] }, quiet('no-citations')],
      ['path case-differs', where('SRC/CSV.JS:3'), quiet('no-citations')],
      ['path backslash', where('src' + BS + 'csv.js:3'), quiet('touched')],
      ['path dot-slash', { ...where('./README.md'), changed: ['README.md'] }, quiet('touched')],
      ['path absolute', where('C:/w/src/csv.js'), quiet('no-citations')],
      ['path prose', where('the CSV parser'), quiet('no-citations')],
      ['path fenced', { texts: { code: FAIL(FENCE, WHERE('src/parse.js:12'), FENCE) } }, quiet('no-citations')],
      ['line=0', where('src/parse.js:0'), held('code')],
      ['line=max', where('src/parse.js:999999999'), held('code')],
      ['line=max+1', where('src/parse.js:1000000000'), quiet('no-citations')],
      ['S2 missing', { previous: { qa: PASSED } }, quiet('none-failed')],
      ['S2 twice', { previous: BOTH, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('test/parse.test.js:4')) } }, held('code, qa')],
      ['S2 stray', { previous: { code: { ...FAILED(), repeated: [1], note: 'x' }, qa: PASSED } }, held('code')],
      ['reviewer one-touched', { previous: BOTH, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/csv.js:3')) } }, quiet('touched')],
      ['reviewer any', { previous: { security: FAILED() }, texts: { security: FAIL(WHERE('src/parse.js:12')) } }, held('security')],
      ['reviewer slash', { previous: { 'a/b': FAILED() }, texts: { 'a/b': FAIL(WHERE('src/parse.js:12')) } }, held()],
      ['reviewer proto', {
        previous: JSON.parse('{"__proto__": {"verdict": "fail", "commit": "' + A + '"}}'),
        texts: JSON.parse('{"__proto__": ' + JSON.stringify(FAIL(WHERE('src/parse.js:12'))) + '}'),
      }, held('__proto__')],
      ['reviewer text-missing', { texts: {} }, quiet('unreadable')],
      ['reviewer text-null-touched', { previous: BOTH, texts: { code: null, qa: FAIL(WHERE('src/csv.js:3')) } }, quiet('touched')],
      ['reviewer passing-cited', { texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/csv.js:3')) } }, held('code')],
      ['commit any', { previous: { code: FAILED(C) } }, held('code')],
      ['commit long-form', { previous: { code: FAILED('d'.repeat(64)) } }, held('code')],
      ['commit same-as-head', { previous: { code: FAILED(B) } }, quiet('unchanged')],
      ['commit short', { previous: { code: FAILED('abc1234') } }, quiet('unreadable')],
      ['commit upper-case', { previous: { code: FAILED('A'.repeat(40)) } }, quiet('unreadable')],
      ['commit differs', { previous: { code: FAILED(A), qa: FAILED(C) }, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL(WHERE('src/parse.js:12')) } }, quiet('unreadable')],
      ['commit absent', { previous: { code: { verdict: 'fail' } } }, quiet('unreadable')],
      ['commit head-unreadable', { head: null }, quiet('unreadable')],
      ['commit rewritten', { ancestor: false }, quiet('not-ancestor')],
      ['commit ancestry-unknown', { ancestor: null }, quiet('unreadable')],
      ['S3 missing', { changed: [] }, held('code')],
      ['S3 twice', { changed: ['src/parse.js', 'src/parse.js'] }, quiet('touched')],
      ['S3 stray', { changed: ['src/csv.js', 'src/parse.js', 'README.md'] }, quiet('touched')],
      ['changed any', { changed: ['docs/csv.md'] }, held('code')],
      ['changed job-file', { changed: ['factory/jobs/7-csv/build-2.md'] }, held('code')],
      ['changed renamed', { changed: ['src/parse.js', 'src/parser.js'] }, quiet('touched')],
      ['changed unreadable', { changed: null }, quiet('unreadable')],
      ['changed tree-unreadable', { files: null }, quiet('unreadable')],
      ['changed tree-odd-items', { files: ['src/parse.js', 7, null] }, held('code')],
      ['changed line-suffix', { changed: ['src/parse.js:12'] }, held('code')],
      ['path prefix-once', where('a/b/src/parse.js:12'), quiet('no-citations')],
      ['path lower-label', { texts: { code: FAIL('- where: src/parse.js:12') } }, held('code')],
      ['path reversed-range', where('src/parse.js:12-3'), held('code')],
      ['reviewer one-cites-nothing', { previous: BOTH, texts: { code: FAIL(WHERE('src/parse.js:12')), qa: FAIL() } }, held('code, qa')],
      ['reviewer text-boxed', { texts: { code: new String(FAIL(WHERE('src/parse.js:12'))) } }, quiet('unreadable')],
      ['commit head-upper-case', { head: 'B'.repeat(40) }, quiet('unreadable')],
    ];
    for (const [name, over, want] of rows) assert.deepEqual(scope(over), want, name);
  });

  test('decideReworkScope: probes beyond the spec (#245)', () => {
    const rows: [string, object, [string, unknown[]]][] = [
      ['a getter on one text throws', { texts: { get code() { throw new Error('boom'); } } }, quiet('unreadable')],
      ['head is the failed commit upper-cased', { head: A.toUpperCase() }, quiet('unreadable')],
      ['changed holds an odd item beside the cited path', { changed: [null, 7, 'src/parse.js'] }, quiet('touched')],
      ['a Where line only in What I checked', { texts: { code: FAIL() + WHERE('src/parse.js:12') } }, quiet('no-citations')],
      ['a Where line above any finding', { texts: { code: ['## Findings', WHERE('src/parse.js:12'), '### [major] x', ''].join(NL) } }, quiet('no-citations')],
      ['CRLF line endings', { texts: { code: FAIL(WHERE('src/parse.js:12')).split(NL).join(String.fromCharCode(13) + NL) } }, held('code')],
      ['a diff prefix cited and the bare path changed', { texts: { code: FAIL(WHERE('a/src/parse.js:12')) }, changed: ['src/parse.js'] }, quiet('touched')],
    ];
    for (const [name, over, want] of rows) assert.deepEqual(scope(over), want, name);
  });
}
