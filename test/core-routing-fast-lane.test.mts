// Tests of the fast lane and the surfaces a diff touches, in factory/lib/core/routing/fast-lane.mts (split from core-routing.test.mts, #580).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  decideFastLane,
  mergeConfig,
  surfacesFromPaths,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';
import { merged } from './core-routing-fixtures.mts';
import {
  LANE,
  broken,
  cfg,
  out,
  surfaceNames,
} from './core-shared.mts';

// Re-routing at the gate (#56): the diff's paths map to surfaces, and the surfaces and reviewers intake missed are added.
const SURFACE_KEYS = ['deps', 'data', 'auth', 'infra', 'ui', 'docs'];

test('surfacesFromPaths: the default globs map paths to surfaces in SURFACES order', () => {
  assert.deepEqual(Object.keys(cfg.surfacePaths), SURFACE_KEYS);
  assert.ok(Object.values(cfg.surfacePaths).every((g) => Array.isArray(g) && g.length && g.every((x) => typeof x === 'string')));
  assert.equal(cfg.surfacePaths.deps?.length, 23);
  assert.deepEqual(cfg.surfacePaths.data, ['**/migrations/**', '**/migrate/**', '**/*.sql', '**/schema.prisma', '**/db/schema.*']);
  const files = ['README.md', 'src/app.css', 'Dockerfile', '.github/workflows/ci.yml', 'src/auth/session.js', 'db/migrations/0042.sql', 'a/b/package-lock.json', 'package.json', 'src/core.js'];
  assert.deepEqual(surfacesFromPaths(files), [
    { surface: 'ui', paths: ['src/app.css'] },
    { surface: 'data', paths: ['db/migrations/0042.sql'] },
    { surface: 'auth', paths: ['src/auth/session.js'] },
    { surface: 'infra', paths: ['Dockerfile', '.github/workflows/ci.yml'] },
    { surface: 'deps', paths: ['a/b/package-lock.json', 'package.json'] },
    { surface: 'docs', paths: ['README.md'] },
  ]);
  assert.deepEqual(surfacesFromPaths(['src/core.js']), []);
});

test('surfacesFromPaths: case and backslashes are ignored, a path can touch two surfaces', () => {
  assert.deepEqual(surfaceNames(['PACKAGE.JSON']), ['deps']);
  assert.deepEqual(surfaceNames(['src/Auth/Session.js']), ['auth']);
  assert.deepEqual(surfacesFromPaths(['src\\auth\\session.js']), [{ surface: 'auth', paths: ['src\\auth\\session.js'] }]);
  assert.deepEqual(surfaceNames(['src/auth/login.tsx']), ['ui', 'auth']);
});

test('surfacesFromPaths: bad input never throws and adds nothing it should not', () => {
  for (const files of ['package.json', null, undefined, 42, {}]) assert.deepEqual(surfacesFromPaths(files), [], String(files));
  assert.deepEqual(surfacesFromPaths(['', 42, null, 'package.json', 'package.json']), [{ surface: 'deps', paths: ['package.json'] }]);
  const deps = (surfacePaths: unknown) => surfaceNames(['package.json', 'x.js'], { ...cfg, surfacePaths });
  for (const sp of [undefined, null, ['**/package.json'], 'x']) assert.deepEqual(deps(sp), [], JSON.stringify(sp));
  assert.deepEqual(deps({ deps: '**/package.json' }), []);
  assert.deepEqual(deps({ deps: [42, null, '**/package.json'] }), ['deps']);
  assert.deepEqual(deps({ banana: ['**/package.json'] }), []);
  assert.deepEqual(deps(Object.create({ deps: ['**/package.json'] })), []);
  assert.deepEqual(surfaceNames(['x.js'], mergeConfig(cfg, JSON.parse('{"surfacePaths":{"__proto__":{"auth":["**/x.js"]}}}'))), []);
});

const IN_LANE = { lane: true, rule: 'fast-lane' };
const withLane = (fastLane: unknown) => ({ ...DEFAULT_CONFIG, fastLane });

test('decideFastLane: the rules apply in order and the first failing one names the result (AC1)', () => {
  assert.deepEqual(decideFastLane(LANE), IN_LANE);
  for (const input of [{ ...LANE, type: 'docs' }, { ...LANE, surfaces: [] }, { ...LANE, surfaces: ['docs', 'docs'] }, { type: 'chore', risk: 'low' }]) {
    assert.deepEqual(decideFastLane(input), IN_LANE, JSON.stringify(input));
  }
  const cases: [unknown, Parameters<typeof out>[0]][] = [
    [{ ...LANE, type: 'feature' }, 'type'], [{ ...LANE, type: 'DOCS' }, 'type'],
    [{ ...LANE, risk: 'medium' }, 'risk'], [{ ...LANE, risk: 'LOW' }, 'risk'],
    [{ ...LANE, pain: 'high' }, 'pain'], [{ ...LANE, pain: null }, 'pain'],
    [{ ...LANE, surfaces: ['docs', 'deps'] }, 'surface'], [{ ...LANE, surfaces: ['DOCS'] }, 'surface'],
    [{ type: 'chore', pain: 'low', surfaces: ['docs'] }, 'risk'],
    [{ type: 'feature', risk: 'high', pain: 'high', surfaces: ['ui'] }, 'type'],
    [{ risk: 'low' }, 'type'],
  ];
  for (const [input, rule] of cases) assert.deepEqual(decideFastLane(input), out(rule), JSON.stringify(input));
});

test('decideFastLane: never throws, and reads anything it cannot read as out of the lane (AC2)', () => {
  const bad = [null, [null], 'chore', undefined, { ...LANE, surfaces: 'docs' }, { ...LANE, surfaces: [null] }, { ...LANE, surfaces: null },
    { ...LANE, files: null }, { ...LANE, files: 'README.md' }];
  for (const input of bad) assert.deepEqual(decideFastLane(input), out('invalid'), JSON.stringify(input));
  const throwingSurfaces = { ...DEFAULT_CONFIG, get surfacePaths() { throw new Error('boom'); } };
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md'] }, throwingSurfaces), out('invalid'));
  assert.deepEqual(decideFastLane(LANE, null), out('off'));
  assert.deepEqual(decideFastLane(LANE, [null]), out('off'));
  const throwingLane = { ...DEFAULT_CONFIG, get fastLane() { throw new Error('boom'); } };
  assert.deepEqual(decideFastLane(LANE, throwingLane), out('invalid'));
});

test('decideFastLane: reads its config, and turns the lane off when it cannot (AC3)', () => {
  assert.deepEqual(DEFAULT_CONFIG.fastLane, {
    types: ['docs', 'chore'],
    paths: ['**/*.md', '**/*.mdx', '**/*.rst', '**/*.adoc'],
    exclude: ['.github/**', '**/.*/**', '**/agents/**', '**/commands/**', '**/skills/**', '**/prompts/**', '**/AGENTS.md', '**/AGENTS.override.md',
      '**/CLAUDE.md', '**/GEMINI.md', '**/SKILL.md', '**/*.agent.md', '**/*prompt.md', '**/*.instructions.md'],
  });
  const lane = DEFAULT_CONFIG.fastLane;
  const offs = [
    withLane(undefined), withLane(false), withLane([]),
    withLane({ ...lane, types: [] }), withLane({ ...lane, types: 'chore' }), withLane({ ...lane, paths: '**/*.md' }), withLane({ ...lane, exclude: null }),
    { ...DEFAULT_CONFIG, approval: { ...DEFAULT_CONFIG.approval, escalatePaths: 'factory/**' } },
  ];
  for (const c of offs) assert.deepEqual(decideFastLane(LANE, c), out('off'), JSON.stringify(c.fastLane));
  assert.deepEqual(decideFastLane(LANE, mergeConfig(DEFAULT_CONFIG, { fastLane: undefined })), IN_LANE);
  const noPaths = withLane({ ...lane, paths: [] });
  assert.deepEqual(decideFastLane(LANE, noPaths), IN_LANE);
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md'] }, noPaths), broken('README.md'));
  const docsOnly = merged(DEFAULT_CONFIG, { fastLane: { types: ['docs'] } });
  assert.deepEqual([decideFastLane(LANE, docsOnly), decideFastLane({ ...LANE, type: 'docs' }, docsOnly)], [out('type'), IN_LANE]);
  assert.deepEqual([docsOnly.fastLane.paths, docsOnly.fastLane.exclude], [lane.paths, lane.exclude]);
  assert.deepEqual(decideFastLane(LANE, withLane({ ...lane, types: [42, 'chore'] })), IN_LANE);
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md'] }, withLane({ ...lane, paths: [null, '**/*.md'] })), IN_LANE);
});

test('decideFastLane: the path rule, row by row (AC4)', () => {
  const at = (files: unknown, c?: unknown) => decideFastLane({ ...LANE, files }, c);
  assert.deepEqual(at(['src/b.js', 'README.md', 'src/a.js', 'src/b.js', 42, '']), broken('src/b.js', 'src/a.js'));
  assert.deepEqual(at([]), IN_LANE);
  assert.deepEqual(at(['README.md', 'README.md']), IN_LANE);
  for (const p of ['README.md', 'README.MD', 'docs/guide.md', 'a.mdx']) assert.deepEqual(at([p]), IN_LANE, p);
  const bs = String.fromCharCode(92);
  const notTrivial = [
    'notes.txt', 'docs/build.js', 'README.md ',
    'CLAUDE.md', 'CLAUDE.MD', 'x/prompts/a.md', 'x.agent.md', 'skill.md', '.github/x.md', '.CLAUDE/agents/x.md', 'skills/foo/references/x.md',
    'agents/reviewer.md', 'commands/ship.md', 'AGENTS.override.md', '.windsurf/rules/a.md', '.clinerules/a.md', 'system-prompt.md',
    'packages/web/.cursor/rules/a.md', 'apps/api/.claude/rules/x.md', '.junie/guidelines.md', '.changeset/x.md', 'docs/.vitepress/x.md',
    'docs/writing-a-prompt.md', ['.claude', 'agents', 'x.md'].join(bs),
    'factory/DESIGN.md', 'FACTORY/notes.md', 'src/auth/README.md',
    'DESIGN.md', 'Docs/ADR/1.md',
    'templates/a.md', 'components/README.md',
  ];
  for (const p of notTrivial) assert.deepEqual(at([p]), broken(p), p);
  assert.deepEqual(at(['README.md', 'CLAUDE.md', 'README.md']), broken('CLAUDE.md'));
  assert.deepEqual(at(['src/x.js', 'docs/x.md']), broken('src/x.js'));
  assert.deepEqual(at(['CLAUDE.md'], { ...DEFAULT_CONFIG, charter: [] }), broken('CLAUDE.md'));
  const noExclude = mergeConfig(DEFAULT_CONFIG, { fastLane: { exclude: [] } });
  assert.deepEqual(at(['CLAUDE.md'], noExclude), IN_LANE);
  assert.deepEqual(at(['.claude/agents/x.md'], noExclude), broken('.claude/agents/x.md'));
  assert.deepEqual(at(['factory/x.md'], noExclude), broken('factory/x.md'));
  assert.deepEqual(decideFastLane({ ...LANE, risk: 'medium', files: ['src/a.js'] }), out('risk'));
});

test('decideFastLane: grows linearly with a deep path (AC5)', () => {
  const shapes: [string, string][] = [['a/', 'x.js'], ['a/', 'x.md'], ['a/', 'prompts/x'], ['.a/', 'x.md']];
  for (const [segment, tail] of shapes) {
    assertLinear(`decideFastLane on ${segment}...${tail}`, (n) => { const files = [segment.repeat(n) + tail]; return () => decideFastLane({ ...LANE, files }); });
  }
});

test('decideFastLane: boundary probes', () => {
  const pass = [
    [{ ...LANE, surfaces: ['docs', 'docs'] }], [LANE], [{ ...LANE, type: 'docs' }], [{ type: 'chore', risk: 'low', surfaces: ['docs'] }], [{ ...LANE, surfaces: [] }],
    [{ ...LANE, files: [] }], [{ ...LANE, files: ['README.md', 'README.md'] }], [{ ...LANE, files: ['README.md'] }], [{ ...LANE, files: ['README.MD'] }],
    [{ ...LANE, files: ['docs/guide.md'] }], [{ ...LANE, files: [null, ''] }], [{ ...LANE, files: ['CHANGELOG.md', 'docs/session-notes.md'] }],
    [{ ...LANE, files: ['README.md'] }, withLane({ ...DEFAULT_CONFIG.fastLane, exclude: [42] })],
  ];
  for (const [input, c] of pass) assert.deepEqual(decideFastLane(input, c), IN_LANE, JSON.stringify(input));
  const hold = [
    [null, out('invalid')], [{ ...LANE, surfaces: ['docs', 'logic'] }, out('surface')], [{ ...LANE, type: 'feature' }, out('type')],
    [{ ...LANE, type: 'DOCS' }, out('type')], [{ ...LANE, risk: 'medium' }, out('risk')], [{ ...LANE, risk: 'LOW' }, out('risk')],
    [{ ...LANE, pain: 'high' }, out('pain')], [{ ...LANE, surfaces: ['deps'] }, out('surface')], [{ ...LANE, surfaces: 'docs' }, out('invalid')],
    [{ ...LANE, surfaces: ['DOCS'] }, out('surface')], [{ type: 'chore', pain: 'low', surfaces: ['docs'] }, out('risk')],
    [{ ...LANE, surfaces: ['docs', null] }, out('invalid')],
    [{ ...LANE, files: ['README.md', 'src/index.js'] }, broken('src/index.js')],
    [{ ...LANE, files: ['README.md', 'CLAUDE.md', 'README.md'] }, broken('CLAUDE.md')],
  ];
  for (const [input, expected] of hold) assert.deepEqual(decideFastLane(input), expected, JSON.stringify(input));
  const onePath = ['docs/build.js', 'CLAUDE.md', '.claude/agents/x.md', 'factory/DESIGN.md', 'DESIGN.md', 'templates/a.md', 'factory/factory.config.json',
    'skills/foo/references/x.md', 'agents/reviewer.md', 'AGENTS.override.md', 'system-prompt.md', '.CLAUDE/agents/x.md', 'FACTORY/notes.md', 'README.md ',
    'packages/web/.cursor/rules/a.md', 'apps/api/.claude/rules/x.md', '.junie/guidelines.md', 'docs/writing-a-prompt.md', 'docs/AUTH.md', '.github'];
  for (const p of onePath) assert.deepEqual(decideFastLane({ ...LANE, files: [p] }), broken(p), p);
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md'] }, withLane({ ...DEFAULT_CONFIG.fastLane, paths: [] })), broken('README.md'));
  assert.deepEqual(decideFastLane({ ...LANE, files: ['CLAUDE.md'] }, { ...DEFAULT_CONFIG, charter: [] }), broken('CLAUDE.md'));
});

test('decideFastLane: probes beyond the spec', () => {
  // A path that only looks like prose, names inherited from Object, a path that climbs out of docs, a ./ prefix, a repeated type.
  assert.deepEqual(decideFastLane({ ...LANE, files: ['README.md/evil.js'] }), broken('README.md/evil.js'));
  assert.deepEqual(decideFastLane({ ...LANE, type: 'constructor' }), out('type'));
  assert.deepEqual(decideFastLane({ ...LANE, surfaces: ['toString'] }), out('surface'));
  assert.deepEqual(decideFastLane({ ...LANE, files: ['docs/../src/a.js'] }), broken('docs/../src/a.js'));
  assert.deepEqual(decideFastLane({ ...LANE, files: ['./README.md'] }), broken('./README.md'));
  assert.deepEqual(decideFastLane(LANE, withLane({ ...DEFAULT_CONFIG.fastLane, types: ['chore', 'chore'] })), IN_LANE);
});
