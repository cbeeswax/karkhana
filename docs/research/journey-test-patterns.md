# Journey test patterns the gate recognises

For each journey test file a job adds (a path matching `journeyTests`), the gate reads the first 200 KB and flags three things the framework's own documentation advises against (#719): a fixed wait, finding elements by page structure with none of the recommended locators, and fewer than two assertion calls. It only flags: a helper file can hold the waits and the assertions. The patterns are in `JOURNEY_PATTERNS` in `factory/lib/core/gate/journey-trust.mts`, and each entry there cites the same page. A line that is a comment line for its language (it starts with `//`, `/*`, `*` or `#` after leading spaces) is not read.

Checked on 2027-01-01 against each framework's or language's own documentation. Language keys are the `id` values of `LANGUAGES` in `factory/lib/core/languages.mts`.

## Frameworks

The first framework whose marker a file holds, in this order. A file with none of them, but calling a Playwright locator or wait by name (`getByRole(`, `get_by_role(`, `GetByRole(` and the rest, or `waitForTimeout(`), is a Playwright file: such a test can take `test` from a local fixtures file.

| Framework | Marker | Source |
|---|---|---|
| Playwright | `'@playwright/test'`, `from playwright.`, `import com.microsoft.playwright`, `using Microsoft.Playwright` | https://playwright.dev/docs/writing-tests, https://playwright.dev/python/docs/intro, https://playwright.dev/java/docs/intro, https://playwright.dev/dotnet/docs/intro |
| Cypress | `cy.get(`, `cy.contains(`, `cy.wait(`, `cy.getByRole(`, `cy.getByText(`, `cy.getByLabelText(` | https://docs.cypress.io/app/core-concepts/best-practices |
| Testing Library | `@testing-library/` | https://testing-library.com/docs/queries/about/ |
| WebdriverIO | `browser.pause(`, `browser.waitUntil(` | https://webdriver.io/docs/api/browser/waitUntil |
| Puppeteer | `'puppeteer'`, `'puppeteer-core'` | https://pptr.dev/guides/getting-started |
| Selenium | `org.openqa.selenium`, `selenium.webdriver`, `WebDriverWait` | https://www.selenium.dev/documentation/webdriver/waits/ |

## Fixed waits

| Where | Call | What the docs say | Source |
|---|---|---|---|
| Playwright | `.waitForTimeout(`, `.wait_for_timeout(`, `.WaitForTimeoutAsync(` | "Never wait for timeout in production. Tests that wait for time are inherently flaky." | https://playwright.dev/docs/api/class-page (and the python, java and dotnet pages) |
| Puppeteer | `.waitForTimeout(` | deprecated in 16.1.1, removed in 22.0.0 | https://github.com/puppeteer/puppeteer/blob/main/packages/puppeteer-core/CHANGELOG.md |
| Cypress | `cy.wait(` with a number as its first argument | Anti-pattern: "Waiting for arbitrary time periods using cy.wait(Number)." | https://docs.cypress.io/api/commands/wait |
| WebdriverIO | `browser.pause(` | "It is recommended to not use this command to wait for an element to show up." | https://webdriver.io/docs/api/browser/pause |
| python | `time.sleep(` | suspends the thread for a number of seconds | https://docs.python.org/3/library/time.html |
| java | `Thread.sleep(` | | https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Thread.html |
| csharp | `Thread.Sleep(`, `Task.Delay(` | | https://learn.microsoft.com/dotnet/api/system.threading.thread.sleep, https://learn.microsoft.com/dotnet/api/system.threading.tasks.task.delay |
| go | `time.Sleep(` | | https://pkg.go.dev/time |
| ruby | `sleep` followed by a space or `(` and a digit | | https://docs.ruby-lang.org/en/master/Kernel.html |
| javascript, typescript | `new Promise((r) => setTimeout(r, ...` and `new Promise(r => setTimeout(r, ...`, one line only | | https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout |

`cy.wait('@alias')` and `cy.wait(['@a', '@b'])` are the recommended form and are never flagged. `cy.wait(TIMEOUT)` with a named constant cannot be told from an alias and is not flagged. A `setTimeout` in any other shape (a mocked delay in a route handler) is not counted. The language's sleep counts in a file of that language whatever its framework.

## Selectors

Judged only in a Playwright, Cypress or Testing Library file, and once per file: a file is flagged when it uses a structural selector and none of the recommended ones.

| Framework | Structural | Recommended | Source |
|---|---|---|---|
| Playwright | `locator(` (or `Locator(`) whose string starts with `css=`, `xpath=`, `//`, `.` or `#`; `page.$(`, `page.$$(` | `getByRole`, `getByLabel`, `getByText`, `getByTestId`, `getByPlaceholder`, `getByAltText`, `getByTitle`, their `get_by_` and `GetBy` forms | https://playwright.dev/docs/locators: "CSS and XPath are not recommended as the DOM can often change leading to non resilient tests." |
| Cypress | `cy.get('...')` other than `[data-...]` or an `@alias` | `[data-cy`, `[data-test` (and `[data-testid`), `cy.contains(`, `cy.getByRole(`, `cy.getByText(`, `cy.getByLabelText(` | https://docs.cypress.io/app/core-concepts/best-practices (its selector table) |
| Testing Library | `querySelector('...')`, `querySelectorAll('...')` other than `[data-...]` | `getBy`, `queryBy`, `findBy` (and `All`) with `Role`, `LabelText`, `PlaceholderText`, `Text`, `DisplayValue`, `AltText`, `Title`, `TestId` | https://testing-library.com/docs/queries/about/: "using this as an escape hatch to query by class or id is not recommended" |

Selenium is "cannot tell": its docs prefer an ID, then "a well-written CSS selector", and it has no role or label locator (https://www.selenium.dev/documentation/test_practices/encouraged/locators/). WebdriverIO and Puppeteer selectors are not judged.

## Assertion calls

Counted on every line that is not a comment line; a file with fewer than two is flagged, with the count. A shape shared by the framework and the language counts once.

| Where | Shapes | Source |
|---|---|---|
| Playwright | `expect(`, `expect.poll(`, `expect.soft(`, `assertThat(` (Java), `Expect(` (.NET) | https://playwright.dev/docs/test-assertions, https://playwright.dev/java/docs/locators, https://playwright.dev/dotnet/docs/locators |
| Cypress | `.should(`, `expect(` | https://docs.cypress.io/api/commands/should, https://docs.cypress.io/app/references/assertions |
| Testing Library | `findBy...(`, `findAllBy...(`, `waitFor(` | https://testing-library.com/docs/queries/about/, https://testing-library.com/docs/dom-testing-library/api-async/ |
| javascript, typescript (any framework) | `expect(` | https://jestjs.io/docs/expect |
| python (any framework) | a line starting with `assert` | https://docs.pytest.org/en/stable/how-to/assert.html |

A file whose framework and language have no shape here (a Selenium or WebdriverIO file in Java, C#, Go or Ruby, say) is "cannot tell" for assertions.

## Not decided from text

- Whether each journey creates its own data: seeding happens in fixtures, hooks, API helpers and setup files, which the text of one file cannot show. The gate file says it is not checked.
- Waits and assertions in a helper or page object file (`await checkout.expectPaid()`): the file looks as if it had none.
- Cypress's implicit assertions (`cy.contains('Paid')` fails when the text is missing) are not counted.

## Not confirmed, so left out

- Cypress Testing Library's `findByRole`: no official Cypress page mentions it, and the package is described as no longer maintained.
- Cypress's chained `.and(`, WebdriverIO's `expect-webdriverio` matchers, and the selectors of WebdriverIO and Puppeteer.
- JUnit `assertEquals` and `assertTrue`, AssertJ and Hamcrest `assertThat` outside Playwright, NUnit and MSTest `Assert.`, xUnit `Assert.Equal`.
- Selenium's JavaScript (`selenium-webdriver`) and .NET (`OpenQA.Selenium`) imports.
- The description of WebdriverIO's `element.waitForDisplayed` (the name is confirmed, the quote is not).
