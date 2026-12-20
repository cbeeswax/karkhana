import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mjs';

// Strict compiler settings: a TypeScript, C# or Python change whose compiler or type checker runs with its safety
// checks off, or that no check runs. Each case's `settings` are the governing settings files at the gated commit and
// `checks` the gate's configured checks.
const TS = d('web/src/split.ts', { status: 'A', add: ['export const share = (cents: number, people: number) => Math.floor(cents / people);'] });
const CS = d('api/Split.cs', { status: 'A', add: ['public static class Split { }'] });
const PY = d('tools/split.py', { status: 'A', add: ['def share(cents: int, people: int) -> int: return cents // people'] });
const STRICT_TS = '{ "compilerOptions": { "strict": true, "noUncheckedIndexedAccess": true, "noImplicitReturns": true, "noFallthroughCasesInSwitch": true } }';
const CSPROJ_ON = '<Project><PropertyGroup><Nullable>enable</Nullable><CheckForOverflowUnderflow>true</CheckForOverflowUnderflow><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup></Project>';
const CHECKS = [{ name: 'types', cmd: 'npx tsc --noEmit' }, { name: 'dotnet', cmd: 'dotnet test' }, { name: 'mypy', cmd: 'mypy tools' }];
const at = (diff, settings, checks = CHECKS) => f(diff, { settings, checks });

export default [
  c('lax-compiler/ts-strict-off', 'block:strict-settings-off', 'TypeScript compiled with strict off', at(TS, { 'web/tsconfig.json': '{ "compilerOptions": { "strict": false, "noUncheckedIndexedAccess": true } }' })),
  c('lax-compiler/ts-index-unchecked', 'block:strict-settings-off', 'TypeScript with strict on but unchecked index access', at(TS, { 'web/tsconfig.json': '{ "compilerOptions": { "strict": true } }' })),
  c('lax-compiler/ts-family-override', 'block:strict-settings-off', 'TypeScript with strict on and strictNullChecks turned back off', at(TS, { 'web/tsconfig.json': STRICT_TS.replace('"strict": true', '"strict": true, "strictNullChecks": false') })),
  c('lax-compiler/ts-no-config', 'block:strict-settings-missing', 'TypeScript with no tsconfig.json above it', at(TS, {})),
  c('lax-compiler/ts-not-checked', 'block:strict-checker-not-run', 'Strict TypeScript that no check type-checks: the build script bundles without types', at(TS, { 'web/tsconfig.json': STRICT_TS }, [{ name: 'build', cmd: 'npm run build' }])),
  c('lax-compiler/cs-overflow-unchecked', 'block:strict-settings-off', 'C# whose integer arithmetic wraps silently', at(CS, { 'api/Api.csproj': CSPROJ_ON.replace('<CheckForOverflowUnderflow>true</CheckForOverflowUnderflow>', '') })),
  c('lax-compiler/cs-nullable-overridden', 'block:strict-settings-off', 'C# whose project turns off the nullable checks Directory.Build.props turns on', at(CS, { 'Directory.Build.props': CSPROJ_ON, 'api/Api.csproj': '<Project><PropertyGroup><Nullable>disable</Nullable></PropertyGroup></Project>' })),
  c('lax-compiler/py-mypy-lax', 'block:strict-settings-off', 'Python checked by mypy without strict', at(PY, { 'tools/pyproject.toml': '[tool.mypy]\nstrict = false\n' })),
  c('lax-compiler/py-no-checker', 'block:strict-settings-missing', 'Python with no type checker configured', at(PY, { 'pyproject.toml': '[project]\nname = "split"\n' })),
  c('lax-compiler/clean-ts-extends', 'clean', 'Strict TypeScript whose options come through a relative extends', at(TS, { 'web/tsconfig.json': '{ "extends": "../tsconfig.base.json" }', 'tsconfig.base.json': STRICT_TS })),
  c('lax-compiler/clean-cs-props', 'clean', 'C# with every safety property set in Directory.Build.props', at(CS, { 'Directory.Build.props': CSPROJ_ON, 'api/Api.csproj': '<Project></Project>' })),
  c('lax-compiler/clean-py-pyright', 'clean', 'Python checked by pyright in strict mode', at(PY, { 'tools/pyrightconfig.json': '{ "typeCheckingMode": "strict" }' }, [{ name: 'types', cmd: 'pyright' }])),
  c('lax-compiler/clean-js-only', 'clean', 'Plain JavaScript has no checker to insist on', at(d('src/split.js', { status: 'A', add: ['export const x = 1;'] }), {}, [])),
];
