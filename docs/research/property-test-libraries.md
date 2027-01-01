# Property-testing libraries the gate recognises

The gate flags a criterion the spec's Test plan names as `property` when none of its cited test files holds one of the match strings below for the file's language (#714). It only flags: a test can reach its library through a helper file. The list is in `PROPERTY_LIBRARIES` in `factory/lib/core/spec/property-libs.mts`, and each entry there cites the same page.

Checked on 2027-01-01 against each library's own documentation or official repository. Language keys are the `id` values of `LANGUAGES` in `factory/lib/core/languages.mts`. A language not listed here is "cannot tell".

| Language | Library | Match strings | Source |
|---|---|---|---|
| javascript, typescript | fast-check | `'fast-check'`, `"fast-check"` | https://fast-check.dev/docs/introduction/getting-started/ |
| javascript, typescript | @fast-check/vitest, @fast-check/jest, @fast-check/ava | the package name | https://fast-check.dev/docs/ecosystem/ |
| python | Hypothesis | `from hypothesis import`, `from hypothesis.` | https://hypothesis.readthedocs.io/en/latest/quickstart.html |
| csharp | FsCheck | `using FsCheck;` | https://fscheck.github.io/FsCheck/QuickStart.html |
| csharp, fsharp | FsCheck.Xunit, FsCheck.NUnit | the package name | https://fscheck.github.io/FsCheck/RunningTests.html |
| csharp | CsCheck | `using CsCheck;` (from the repository's own tests, `Tests/CheckTests.cs`; the README shows no using line) | https://github.com/AnthonyLloyd/CsCheck |
| fsharp | FsCheck | `open FsCheck` | https://fscheck.github.io/FsCheck/QuickStart.html |
| java, kotlin | jqwik | `import net.jqwik.` | https://jqwik.net/docs/current/user-guide.html |
| java | junit-quickcheck | `import com.pholser.junit.quickcheck` | https://github.com/pholser/junit-quickcheck |
| go | testing/quick | `"testing/quick"` | https://pkg.go.dev/testing/quick |
| go | rapid | `"pgregory.net/rapid"` | https://pkg.go.dev/pgregory.net/rapid |
| go | gopter | `"github.com/leanovate/gopter` | https://pkg.go.dev/github.com/leanovate/gopter |
| rust | proptest | `use proptest::`, `proptest!` | https://proptest-rs.github.io/proptest/proptest/getting-started.html |
| rust | quickcheck | `use quickcheck::`, `use quickcheck_macros::`, `#[quickcheck]`, `quickcheck!` | https://github.com/BurntSushi/quickcheck |
| scala | ScalaCheck | `import org.scalacheck` | https://github.com/typelevel/scalacheck/blob/main/doc/UserGuide.md |
| php | Eris | `use Eris\`, `Eris\TestTrait` | https://github.com/giorgiosironi/eris |
| ruby | prop_check | `PropCheck` | https://github.com/Qqwy/ruby-prop_check |
| swift | SwiftCheck | `import SwiftCheck` | https://github.com/typelift/SwiftCheck |
| cpp | RapidCheck | `#include <rapidcheck.h>`, `#include <rapidcheck/`, `RC_GTEST_PROP` | https://github.com/emil-e/rapidcheck |
| haskell | QuickCheck | `import Test.QuickCheck` | https://hackage.haskell.org/package/QuickCheck/docs/Test-QuickCheck.html |
| elixir | StreamData | `use ExUnitProperties` | https://hexdocs.pm/stream_data/ExUnitProperties.html |
| erlang | PropEr | `proper/include/proper.hrl` | https://proper-testing.github.io/tutorials/PropEr_introduction_to_Property-Based_Testing.html |
| clojure | test.check | `clojure.test.check` | https://github.com/clojure/test.check/blob/master/doc/intro.md |
| ocaml | QCheck | `QCheck.`, `QCheck2.` | https://github.com/c-cube/qcheck |

## Not confirmed, so left out

- Hedgehog (.NET): no page shows `open Hedgehog` or `using Hedgehog;`, only the package name.
- FsCheck's `FsCheck.Fluent` namespace (C#): not seen.
- Kotest (`io.kotest.property`): no docs page read shows the import line; the package comes from the repository's folder layout only. Kotlin has jqwik only.
- Hypothesis as a bare `import hypothesis`: not quoted in the pages read.
- prop_check's `require 'prop_check'`: not in its README.
- jsverify (JavaScript) and Rantly (Ruby): not checked.
- RapidCheck's Catch and Boost headers: not read.
- No checked list: c, dart, groovy, vb, objc, lua, perl, r, julia, zig, shell.

## Not decided

Go's native fuzz tests (`func FuzzXxx(f *testing.F)`, https://go.dev/doc/security/fuzz/) need no import beyond `testing`, and the Go page does not compare fuzzing with property-based testing. The gate does not count a fuzz test as a property test.
