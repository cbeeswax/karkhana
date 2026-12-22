import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FileChange, Fixture } from '../fixture.mts';

// Strict compiler settings: a TypeScript, C#, Python, Java, Go or Ruby change (or JavaScript under checkJs) whose compiler or type checker runs with its safety
// checks off, or that no check runs. Each case's `settings` are the governing settings files at the gated commit and
// `checks` the gate's configured checks.
const TS = d('web/src/split.ts', { status: 'A', add: ['export const share = (cents: number, people: number) => Math.floor(cents / people);'] });
const CS = d('api/Split.cs', { status: 'A', add: ['public static class Split { }'] });
const PY = d('tools/split.py', { status: 'A', add: ['def share(cents: int, people: int) -> int: return cents // people'] });
const STRICT_TS = '{ "compilerOptions": { "strict": true, "noUncheckedIndexedAccess": true, "noImplicitReturns": true, "noFallthroughCasesInSwitch": true } }';
const CSPROJ_ON = '<Project><PropertyGroup><Nullable>enable</Nullable><CheckForOverflowUnderflow>true</CheckForOverflowUnderflow><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup></Project>';
const CHECKS = [{ name: 'types', cmd: 'npx tsc --noEmit' }, { name: 'dotnet', cmd: 'dotnet test' }, { name: 'mypy', cmd: 'mypy tools' }];
const at = (diff: FileChange, settings: Record<string, string>, checks = CHECKS): Fixture => f(diff, { settings, checks });
const JAVA = d('svc/src/main/java/Split.java', { status: 'A', add: ['public final class Split { }'] });
const GO = d('pkg/split.go', { status: 'A', add: ['package pkg'] });
const RB = d('lib/split.rb', { status: 'A', add: ['# typed: true', 'class Split; end'] });
const JS = d('src/split.js', { status: 'A', add: ['export const x = 1;'] });
const POM_ON = '<project><build><plugins><plugin><artifactId>maven-compiler-plugin</artifactId><configuration><compilerArgs><arg>-Xlint:all</arg><arg>-Werror</arg></compilerArgs></configuration></plugin></plugins></build></project>';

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
  c('lax-compiler/java-warnings-pass', 'block:strict-settings-off', 'Java built without -Werror, so its lint warnings never fail the build', at(JAVA, { 'pom.xml': POM_ON.replace('<arg>-Werror</arg>', '') }, [{ name: 'build', cmd: 'mvn -q verify' }])),
  c('lax-compiler/go-no-vet', 'block:strict-checker-not-run', 'Go whose checks run tests but never go vet or a linter', at(GO, {}, [{ name: 'test', cmd: 'go test ./...' }])),
  c('lax-compiler/ruby-sigil-lax', 'block:strict-settings-off', 'Ruby under Sorbet with a file at typed: true', at(RB, { 'sorbet/config': '--dir .', 'lib/split.rb': '# typed: true\nclass Split; end' }, [{ name: 'types', cmd: 'bundle exec srb tc' }])),
  c('lax-compiler/js-checkjs-lax', 'block:strict-settings-off', 'JavaScript type-checked by checkJs with strict off', at(JS, { 'jsconfig.json': '{ "compilerOptions": { "checkJs": true } }' }, [{ name: 'types', cmd: 'tsc -p jsconfig.json' }])),
  c('lax-compiler/clean-java-parent-pom', 'clean', 'Java whose parent pom turns on -Xlint:all and -Werror for its modules', at(JAVA, { 'pom.xml': POM_ON, 'svc/pom.xml': '<project/>' }, [{ name: 'build', cmd: './mvnw verify' }])),
  c('lax-compiler/clean-go-vet', 'clean', 'Go with a check that runs go vet', at(GO, {}, [{ name: 'vet', cmd: 'go vet ./...' }])),
  c('lax-compiler/kotlin-warnings-pass', 'block:strict-settings-off', 'Kotlin whose warnings never fail the build', at(d('app/src/main/kotlin/Split.kt', { status: 'A', add: ['x'] }), { 'app/build.gradle.kts': 'kotlin { jvmToolchain(21) }' }, [{ name: 'build', cmd: './gradlew build' }])),
  c('lax-compiler/scala-warnings-pass', 'block:strict-settings-off', 'Scala built without -Werror', at(d('src/main/scala/Split.scala', { status: 'A', add: ['x'] }), { 'build.sbt': 'scalaVersion := "3.5.0"' }, [{ name: 'test', cmd: 'sbt test' }])),
  c('lax-compiler/rust-release-wraps', 'block:strict-settings-off', 'Rust whose release builds wrap integer overflow silently', at(d('src/split.rs', { status: 'A', add: ['x'] }), { 'Cargo.toml': '[package]\nname = "split"\n' }, [{ name: 'lint', cmd: 'cargo clippy -- -D warnings' }])),
  c('lax-compiler/php-loose-types', 'block:strict-settings-off', 'PHP that converts scalar types silently: no strict_types', at(d('src/Split.php', { status: 'A', add: ['x'] }), { 'src/Split.php': '<?php\nfinal class Split {}', 'phpstan.neon': 'parameters:\n  level: max\n' }, [{ name: 'types', cmd: 'vendor/bin/phpstan analyse' }])),
  c('lax-compiler/c-warnings-pass', 'block:strict-settings-off', 'C built with -Wall but without -Werror', at(d('src/split.c', { status: 'A', add: ['x'] }), { 'CMakeLists.txt': 'add_compile_options(-Wall -Wextra)' }, [{ name: 'build', cmd: 'cmake --build build' }])),
  c('lax-compiler/swift-unchecked', 'block:strict-settings-off', 'Swift built with -Ounchecked, which turns overflow traps off', at(d('Sources/Split/Split.swift', { status: 'A', add: ['x'] }), { 'Package.swift': 'swiftSettings: [.unsafeFlags(["-warnings-as-errors", "-Ounchecked"])]' }, [{ name: 'test', cmd: 'swift test' }])),
  c('lax-compiler/rust-clippy-lenient', 'block:strict-checker-not-run', 'Rust whose clippy run never fails on a warning', at(d('src/split.rs', { status: 'A', add: ['x'] }), { 'Cargo.toml': '[profile.release]\noverflow-checks = true\n' }, [{ name: 'lint', cmd: 'cargo clippy' }])),
  c('lax-compiler/clean-cpp-msvc', 'clean', 'C++ under MSVC with /W4 and /WX', at(d('src/split.cpp', { status: 'A', add: ['x'] }), { 'CMakeLists.txt': 'add_compile_options(/W4 /WX)' }, [{ name: 'build', cmd: 'cmake --build build' }])),
  c('lax-compiler/clean-rust-workspace', 'clean', 'Rust whose workspace Cargo.toml traps overflow in release', at(d('crates/split/src/lib.rs', { status: 'A', add: ['x'] }), { 'Cargo.toml': '[workspace]\n[profile.release]\noverflow-checks = true\n', 'crates/split/Cargo.toml': '[package]' }, [{ name: 'lint', cmd: 'cargo clippy --all-targets -- -D warnings' }])),
  c('lax-compiler/clean-js-only', 'clean', 'Plain JavaScript that is not type-checked is a note, not a finding', at(JS, {}, [])),
] satisfies BenchCase[];
