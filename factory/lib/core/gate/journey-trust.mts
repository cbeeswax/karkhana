// Part of factory/lib/core.mts, split by area: the gate area, whose index.mts lists its public names. Callers import from core.mts, not from here.
//
// Journey tests that can be trusted (#719): the gate stops a job from editing a listed journey test (#642), and this
// check reads each journey test file the job adds and flags three things the framework's own documentation advises
// against: a fixed wait (sleeping for a set time instead of waiting on a condition), finding elements by page structure
// (CSS or XPath) with none of the recommended locators, and fewer than two assertion calls. Every pattern comes from the
// framework's or the language's own documentation, with its page beside it here and in
// docs/research/journey-test-patterns.md; a framework or language with no checked pattern is "cannot tell", never clean.
// Whether a journey creates its own data is not decided from text. It only flags: a helper file can hold the waits and
// assertions, so a finding is never a reason to fail the gate. No file system here: the gate command reads the files and
// passes their text. Not in the kernel: the CLI calls it, and no kernel module imports it.
import { LINE_BREAKERS } from '../base.mts';
import { languageOf } from '../languages.mts';
import { journeyGlobs, matchesAny, unquoteGitPath } from '../paths.mts';
import { isOneOf, isPlain } from '../values.mts';
import type { DetectedSloppy } from '../spend/index.mts';

/** The modes of `journeyTrust.mode`: `off` reads nothing, `flag` (the default) lists findings and never fails the gate. */
export const JOURNEY_TRUST_MODES = Object.freeze(['off', 'flag'] as const);

/** A `journeyTrust.mode`. */
export type JourneyTrustMode = (typeof JOURNEY_TRUST_MODES)[number];

/** The most the gate reads: the first 200 KB of each added journey file, and at most 50 files per gate run. */
export const JOURNEY_TRUST_LIMITS = Object.freeze({ bytes: 200 * 1024, files: 50 });

/** The frameworks the check recognises from a file's text. */
export type JourneyFramework = 'playwright' | 'cypress' | 'testing-library' | 'webdriverio' | 'puppeteer' | 'selenium';

/** What a pattern shows: a framework, a fixed wait, a structural or a recommended selector, or an assertion call. */
export type JourneyPatternKind = 'framework' | 'fixed-wait' | 'structural' | 'recommended' | 'assertion';

/**
 * One checked pattern: what it shows, where it applies (a framework, or `language` with the language ids of LANGUAGES it
 * applies to), its name as the docs write it, its regex (linear, never global) and the page it was checked on.
 */
export interface JourneyPattern {
  kind: JourneyPatternKind;
  framework: JourneyFramework | 'language';
  languages: readonly string[];
  name: string;
  re: RegExp;
  source: string;
}

const PW = 'https://playwright.dev';
const CY_PRACTICES = 'https://docs.cypress.io/app/core-concepts/best-practices';
const TL_QUERIES = 'https://testing-library.com/docs/queries/about/';
const SELENIUM_WAITS = 'https://www.selenium.dev/documentation/webdriver/waits/';
const JS_IDS = ['javascript', 'typescript'];

const p = (kind: JourneyPatternKind, framework: JourneyFramework | 'language', name: string, re: RegExp, source: string, languages: readonly string[] = []): JourneyPattern =>
  Object.freeze({ kind, framework, languages: Object.freeze([...languages]), name, re, source });

// Shared assertion shapes: a bare call, not a method of something else (`x.expect(` is not one).
const EXPECT = /(?<![\w.$])expect\(/;
const EXPECT_JEST = p('assertion', 'language', 'expect(', EXPECT, 'https://jestjs.io/docs/expect', JS_IDS);

/**
 * Every checked pattern. Left out, as no official page was checked for them: Cypress Testing Library's `findByRole`, the
 * chained Cypress `.and(`, WebdriverIO's and Puppeteer's selector and assertion shapes, JUnit, AssertJ, Hamcrest, NUnit,
 * MSTest and xUnit assertions, and Selenium's JavaScript and .NET imports. Selenium's selectors are never judged: its
 * docs prefer an ID, then CSS, and it has no role or label locator.
 */
export const JOURNEY_PATTERNS: readonly JourneyPattern[] = Object.freeze([
  // Frameworks, from the imports each one's docs show (and, for Playwright, last of all, its locator and wait names).
  p('framework', 'playwright', "import from '@playwright/test'", /['"]@playwright\/test['"]/, `${PW}/docs/writing-tests`),
  p('framework', 'playwright', 'from playwright.sync_api import', /\bfrom playwright\./, `${PW}/python/docs/intro`),
  p('framework', 'playwright', 'import com.microsoft.playwright', /\bimport com\.microsoft\.playwright/, `${PW}/java/docs/intro`),
  p('framework', 'playwright', 'using Microsoft.Playwright', /\busing Microsoft\.Playwright/, `${PW}/dotnet/docs/intro`),
  p('framework', 'cypress', 'cy.get, cy.contains, cy.wait, cy.getByRole', /\bcy\.(?:get|contains|wait|getByRole|getByText|getByLabelText)\(/, CY_PRACTICES),
  p('framework', 'testing-library', '@testing-library/', /@testing-library\//, TL_QUERIES),
  p('framework', 'webdriverio', 'browser.pause, browser.waitUntil', /\bbrowser\.(?:pause|waitUntil)\(/, 'https://webdriver.io/docs/api/browser/waitUntil'),
  p('framework', 'puppeteer', "import from 'puppeteer'", /['"]puppeteer(?:-core)?['"]/, 'https://pptr.dev/guides/getting-started'),
  p('framework', 'selenium', 'org.openqa.selenium, selenium.webdriver, WebDriverWait', /\borg\.openqa\.selenium|\bselenium\.webdriver|\bWebDriverWait\b/, SELENIUM_WAITS),
  // Fixed waits the framework's docs advise against.
  p('fixed-wait', 'playwright', 'page.waitForTimeout', /\.waitForTimeout\(/, `${PW}/docs/api/class-page`),
  p('fixed-wait', 'playwright', 'page.wait_for_timeout', /\.wait_for_timeout\(/, `${PW}/python/docs/api/class-page`),
  p('fixed-wait', 'playwright', 'page.WaitForTimeoutAsync', /\.WaitForTimeoutAsync\(/, `${PW}/dotnet/docs/api/class-page`),
  p('fixed-wait', 'puppeteer', 'page.waitForTimeout', /\.waitForTimeout\(/, 'https://github.com/puppeteer/puppeteer/blob/main/packages/puppeteer-core/CHANGELOG.md'),
  // A number only: cy.wait('@alias') is the recommended form, and a named constant cannot be told apart from an alias.
  p('fixed-wait', 'cypress', 'cy.wait(<number>)', /\bcy\.wait\(\s*\d/, 'https://docs.cypress.io/api/commands/wait'),
  p('fixed-wait', 'webdriverio', 'browser.pause', /\bbrowser\.pause\(/, 'https://webdriver.io/docs/api/browser/pause'),
  // The language's own sleep, in a file of that language whatever its framework.
  p('fixed-wait', 'language', 'time.sleep', /\btime\.sleep\(/, 'https://docs.python.org/3/library/time.html', ['python']),
  p('fixed-wait', 'language', 'Thread.sleep', /\bThread\.sleep\(/, 'https://docs.oracle.com/en/java/javase/21/docs/api/java.base/java/lang/Thread.html', ['java']),
  p('fixed-wait', 'language', 'Thread.Sleep', /\bThread\.Sleep\(/, 'https://learn.microsoft.com/dotnet/api/system.threading.thread.sleep', ['csharp']),
  p('fixed-wait', 'language', 'Task.Delay', /\bTask\.Delay\(/, 'https://learn.microsoft.com/dotnet/api/system.threading.tasks.task.delay', ['csharp']),
  p('fixed-wait', 'language', 'time.Sleep', /\btime\.Sleep\(/, 'https://pkg.go.dev/time', ['go']),
  p('fixed-wait', 'language', 'sleep <number>', /(?<![\w.:])sleep[\s(]\d/, 'https://docs.ruby-lang.org/en/master/Kernel.html', ['ruby']),
  // Only the one-line shape `new Promise((r) => setTimeout(r, n))`: a setTimeout elsewhere (a mocked delay) is not a wait.
  p('fixed-wait', 'language', 'new Promise(r => setTimeout(r, n))', /\bnew Promise\(\(?\w+\)?\s?=>\s?setTimeout\(/, 'https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout', JS_IDS),
  // Selectors: structural ones, and the locators each framework recommends.
  p('structural', 'playwright', "locator('css=...'), locator('xpath=...'), locator('//...'), locator('.x'), locator('#x')", /\.[Ll]ocator\(\s*['"`](?:css=|xpath=|\/\/|[.#])/, `${PW}/docs/locators`),
  p('structural', 'playwright', 'page.$, page.$$', /\bpage\.\$\$?\(/, `${PW}/docs/locators`),
  p('recommended', 'playwright', 'getByRole, getByLabel, getByText, getByTestId, getByPlaceholder, getByAltText, getByTitle', /(?:getBy|GetBy)(?:Role|Label|Text|TestId|Placeholder|AltText|Title)\(|get_by_(?:role|label|text|test_id|placeholder|alt_text|title)\(/, `${PW}/docs/locators`),
  // cy.get('@alias') reads an alias, not the page.
  p('structural', 'cypress', "cy.get('<selector>') other than [data-*]", /\bcy\.get\(\s*['"`](?!\[data-|@)/, CY_PRACTICES),
  p('recommended', 'cypress', '[data-cy], [data-test], [data-testid], cy.contains, cy.getByRole, cy.getByText, cy.getByLabelText', /\[data-(?:cy|test)|\bcy\.(?:contains|getByRole|getByText|getByLabelText)\(/, CY_PRACTICES),
  p('structural', 'testing-library', "querySelector('<selector>') other than [data-*]", /\.querySelector(?:All)?\(\s*['"`](?!\[data-)/, TL_QUERIES),
  p('recommended', 'testing-library', 'ByRole, ByLabelText, ByPlaceholderText, ByText, ByDisplayValue, ByAltText, ByTitle, ByTestId', /(?:get|query|find)(?:All)?By(?:Role|LabelText|PlaceholderText|Text|DisplayValue|AltText|Title|TestId)\(/, TL_QUERIES),
  // Assertion calls.
  p('assertion', 'playwright', 'expect(', EXPECT, `${PW}/docs/test-assertions`),
  p('assertion', 'playwright', 'expect.poll(, expect.soft(', /(?<![\w.$])expect\.(?:poll|soft)\(/, `${PW}/docs/test-assertions`),
  p('assertion', 'playwright', 'assertThat(', /(?<![\w.$])assertThat\(/, `${PW}/java/docs/locators`),
  p('assertion', 'playwright', 'Expect(', /(?<![\w.$])Expect\(/, `${PW}/dotnet/docs/locators`),
  p('assertion', 'cypress', '.should(', /\.should\(/, 'https://docs.cypress.io/api/commands/should'),
  p('assertion', 'cypress', 'expect(', EXPECT, 'https://docs.cypress.io/app/references/assertions'),
  p('assertion', 'testing-library', 'findBy...(', /(?<![\w$])find(?:All)?By[A-Z]\w*\(/, TL_QUERIES),
  p('assertion', 'testing-library', 'waitFor(', /(?<![\w.$])waitFor\(/, 'https://testing-library.com/docs/dom-testing-library/api-async/'),
  EXPECT_JEST,
  p('assertion', 'language', 'assert', /^\s*assert\s/, 'https://docs.pytest.org/en/stable/how-to/assert.html', ['python']),
]);

// The order frameworks are tried in: an import first; Playwright's own method names last, for a file that takes `test`
// from a local fixtures file (a Testing Library file also has getByRole, so it is tried before).
const FRAMEWORK_ORDER: readonly JourneyFramework[] = ['playwright', 'cypress', 'testing-library', 'webdriverio', 'puppeteer', 'selenium'];
const PLAYWRIGHT_NAMES = /(?:getBy|GetBy)(?:Role|Label|Text|TestId|Placeholder|AltText|Title)\(|get_by_\w+\(|\.(?:waitForTimeout|wait_for_timeout|WaitForTimeoutAsync)\(/;
const SELECTOR_FRAMEWORKS: readonly JourneyFramework[] = ['playwright', 'cypress', 'testing-library'];
const ASSERTING_FRAMEWORKS: readonly JourneyFramework[] = ['playwright', 'cypress', 'testing-library'];
const FRAMEWORK_NAMES: Readonly<Record<JourneyFramework, string>> = Object.freeze({
  playwright: 'Playwright', cypress: 'Cypress', 'testing-library': 'Testing Library', webdriverio: 'WebdriverIO', puppeteer: 'Puppeteer', selenium: 'Selenium',
});
const MAX_LINES = 3;

const of = (kind: JourneyPatternKind, framework: JourneyFramework | 'language'): JourneyPattern[] =>
  JOURNEY_PATTERNS.filter((x) => x.kind === kind && x.framework === framework);
const forLanguage = (kind: JourneyPatternKind, language: string | undefined): JourneyPattern[] =>
  JOURNEY_PATTERNS.filter((x) => x.kind === kind && x.framework === 'language' && language !== undefined && x.languages.includes(language));

/** A file's lines with their numbers from 1, leaving out each line that is a comment line for its language. */
function codeLines(text: string): { n: number; line: string }[] {
  return text.split('\n').map((line, i) => ({ n: i + 1, line })).filter(({ line }) => !/^\s*(?:\/\/|\/\*|\*|#)/.test(line));
}

// A global copy of each pattern, for counting: `re` itself keeps no state.
const GLOBAL = new Map(JOURNEY_PATTERNS.map((x) => [x.re, new RegExp(x.re.source, 'g')]));
/** How many times `re` matches in `line`. */
const countIn = (re: RegExp, line: string): number => line.match(GLOBAL.get(re) ?? new RegExp(re.source, 'g'))?.length ?? 0;

/**
 * The framework a journey file uses, read from its text.
 * Requires: nothing; any value is read.
 * Ensures: the first framework of FRAMEWORK_ORDER one of whose `framework` patterns matches a line that is not a comment
 * line; else `playwright` when such a line calls a Playwright locator or wait by name; else null (a non-string too).
 * Pure; never throws.
 */
export function journeyFramework(text: unknown): JourneyFramework | null {
  if (typeof text !== 'string') return null;
  const lines = codeLines(text).map((l) => l.line);
  const found = FRAMEWORK_ORDER.find((fw) => of('framework', fw).some((x) => lines.some((line) => x.re.test(line))));
  return found ?? (lines.some((line) => PLAYWRIGHT_NAMES.test(line)) ? 'playwright' : null);
}

/**
 * What the check finds in one journey file: its framework (null when none is recognised), its fixed waits (how many
 * lines hold one, and the first MAX_LINES line numbers), whether its selectors are structural only, and how many
 * assertion calls it makes (null when no shape is checked for its framework and language).
 */
export interface JourneyFileVerdict {
  path: string;
  framework: JourneyFramework | null;
  fixedWaits: { count: number; lines: number[] };
  selectors: 'structural' | 'ok' | 'cannot-tell';
  assertions: number | null;
}

/**
 * One journey file's verdict from its path and text.
 * Requires: nothing; any value is read.
 * Ensures: null for a text that is not a string. Otherwise, on lines that are not comment lines: the fixed waits of its
 * framework and of its language (from the path) counted by line; selectors `structural` for a Playwright, Cypress or
 * Testing Library file with a structural selector and no recommended one, `ok` for such a file otherwise, and
 * `cannot-tell` for any other file; assertions the number of assertion calls in the shapes checked for its framework and
 * its language, or null when neither has one. Pure; never throws.
 */
export function journeyFileVerdict(path: unknown, text: unknown): JourneyFileVerdict | null {
  if (typeof text !== 'string') return null;
  const framework = journeyFramework(text);
  const language = languageOf(path)?.id;
  const lines = codeLines(text);
  const waits = [...(framework ? of('fixed-wait', framework) : []), ...forLanguage('fixed-wait', language)];
  const waitLines = lines.filter(({ line }) => waits.some((x) => x.re.test(line))).map(({ n }) => n);
  const uses = (kind: JourneyPatternKind, fw: JourneyFramework): boolean => of(kind, fw).some((x) => lines.some(({ line }) => x.re.test(line)));
  const selectors = framework && SELECTOR_FRAMEWORKS.includes(framework)
    ? (uses('structural', framework) && !uses('recommended', framework) ? 'structural' : 'ok')
    : 'cannot-tell';
  // One shape shared by the framework and the language (expect() in a JavaScript Playwright file) counts once.
  const shapes = [...new Set([...(framework && ASSERTING_FRAMEWORKS.includes(framework) ? of('assertion', framework) : []), ...forLanguage('assertion', language)].map((x) => x.re))];
  const assertions = shapes.length ? lines.reduce((sum, { line }) => sum + shapes.reduce((s, re) => s + countIn(re, line), 0), 0) : null;
  return { path: typeof path === 'string' ? path : String(path), framework, fixedWaits: { count: waitLines.length, lines: waitLines.slice(0, MAX_LINES) }, selectors, assertions };
}

/**
 * The mode of the journey trust check.
 * Requires: nothing; any value is read.
 * Ensures: cfg.journeyTrust.mode when it is one of JOURNEY_TRUST_MODES, else `flag`; never throws.
 */
export function journeyTrustMode(cfg: unknown): JourneyTrustMode {
  const block = isPlain(cfg) ? cfg.journeyTrust : undefined;
  const mode = isPlain(block) ? block.mode : undefined;
  return isOneOf(JOURNEY_TRUST_MODES, mode) ? mode : 'flag';
}

/**
 * What is wrong with the `journeyTrust` key, as sentences, for job.mjs's start-up check.
 * Requires: nothing; any value is read.
 * Ensures: [] for a missing key or an object holding at most `mode`, which is off or flag; else one problem per fault;
 * never throws.
 */
export function journeyTrustConfigProblems(cfg: unknown): string[] {
  const block = isPlain(cfg) ? cfg.journeyTrust : undefined;
  if (block === undefined) return [];
  if (!isPlain(block)) return ['journeyTrust must be an object with mode.'];
  const problems = Object.keys(block).filter((k) => k !== 'mode').map((k) => `journeyTrust.${k.replace(LINE_BREAKERS, ' ').slice(0, 40)} is not a setting: use mode.`);
  if (block.mode !== undefined && !isOneOf(JOURNEY_TRUST_MODES, block.mode)) problems.push(`journeyTrust.mode must be one of: ${JOURNEY_TRUST_MODES.join(', ')}.`);
  return problems;
}

/**
 * The journey test files a job adds: each A row of `nameStatus` whose path matches main's `journeyTests` patterns.
 * Requires: nameStatus is `git diff --name-status` output (any value is read); cfg is main's config.
 * Ensures: [] under `journeyTrust.mode` off, at merge time (`merging` true), with no pattern, and for a name-status that
 * is not a string; else each such path once, in row order, at most JOURNEY_TRUST_LIMITS.files. An edited, renamed or
 * copied journey file is not listed (#642 blocks the edit). Pure; never throws.
 */
export function addedJourneyFiles(nameStatus: unknown, cfg: unknown, merging = false): string[] {
  const globs = journeyGlobs(cfg);
  if (journeyTrustMode(cfg) === 'off' || merging || !globs.length || typeof nameStatus !== 'string') return [];
  const out = new Set<string>();
  for (const row of nameStatus.split('\n')) {
    const [status, col] = row.replace(/\r$/, '').split('\t');
    const path = status === 'A' && col ? unquoteGitPath(col) : '';
    if (path && matchesAny(path, globs)) out.add(path);
  }
  return [...out].slice(0, JOURNEY_TRUST_LIMITS.files);
}

/** The counts the check keeps: files read, files it could not read, and files with each finding. */
export interface JourneyTrustRecord {
  files: number;
  unreadable: number;
  fixedWait: number;
  structuralSelector: number;
  singleAssertion: number;
}

/** The check's verdict: each read file's verdict, the gate file section (null when nothing is flagged), the record and the sloppy work. */
export interface JourneyTrustCheck {
  files: JourneyFileVerdict[];
  section: string | null;
  record: JourneyTrustRecord | null;
  /** One item per finding kind with at least one file, its detail the count of files; else []. */
  sloppy: DetectedSloppy[];
}

/** The heading of the gate file's journey trust section. */
export const JOURNEY_TRUST_HEAD = '## Journey tests';

const oneLine = (v: string): string => v.replace(LINE_BREAKERS, ' ');
const files = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'}`;

/** The gate file lines for one verdict: one per finding. */
function findingLines(v: JourneyFileVerdict): string[] {
  const where = `\`${oneLine(v.path)}\`${v.framework ? ` (${FRAMEWORK_NAMES[v.framework]})` : ''}`;
  const out: string[] = [];
  if (v.fixedWaits.count) {
    const more = v.fixedWaits.count > v.fixedWaits.lines.length ? ', and more' : '';
    out.push(`- ${where}: ${v.fixedWaits.count} fixed ${v.fixedWaits.count === 1 ? 'wait' : 'waits'} (line ${v.fixedWaits.lines.join(', ')}${more}). Wait on a condition instead: an element, a response or a web-first assertion.`);
  }
  if (v.selectors === 'structural') out.push(`- ${where}: finds elements by CSS or XPath only, with no role, label, text or test id locator.`);
  if (v.assertions !== null && v.assertions < 2) out.push(`- ${where}: ${v.assertions} assertion ${v.assertions === 1 ? 'call' : 'calls'} seen in this file. A journey should check the outcome at more than one point.`);
  return out;
}

/**
 * The journey trust check at the gate: each added journey file's verdict, the section and the sloppy work.
 * Requires: input is `{ texts, merging }`: texts maps each path addedJourneyFiles gave to its text (a string) or null when
 * it could not be read; merging true for the base check at merge time; cfg is main's config.
 * Ensures: nothing (no files, section, record or sloppy work) under `journeyTrust.mode` off, at merge time, and with no
 * path. Otherwise a record of the counts, and when any file has a finding a section under JOURNEY_TRUST_HEAD with one
 * line per finding and a closing line, and one sloppy item per finding kind (`gate-journey-fixed-wait`,
 * `gate-journey-structural-selector`, `gate-journey-single-assertion`) whose detail counts the files. It never fails the
 * gate. Pure; never throws.
 */
export function decideJourneyTrust(input: unknown, cfg: unknown): JourneyTrustCheck {
  const none: JourneyTrustCheck = { files: [], section: null, record: null, sloppy: [] };
  try {
    if (journeyTrustMode(cfg) === 'off' || !isPlain(input) || input.merging === true || !isPlain(input.texts)) return none;
    const entries = Object.entries(input.texts).slice(0, JOURNEY_TRUST_LIMITS.files);
    if (!entries.length) return none;
    const verdicts = entries.flatMap(([path, text]) => journeyFileVerdict(path, text) ?? []);
    const count = (hit: (v: JourneyFileVerdict) => boolean): number => verdicts.filter(hit).length;
    const record: JourneyTrustRecord = {
      files: verdicts.length,
      unreadable: entries.length - verdicts.length,
      fixedWait: count((v) => v.fixedWaits.count > 0),
      structuralSelector: count((v) => v.selectors === 'structural'),
      singleAssertion: count((v) => v.assertions !== null && v.assertions < 2),
    };
    const lines = verdicts.flatMap(findingLines);
    const section = lines.length ? [
      JOURNEY_TRUST_HEAD, '',
      ...lines, '',
      'Not blocking (journeyTrust.mode: flag): a helper file can hold the waits and the assertions. Reviewers: judge each one.',
      'Whether each journey creates its own data is not checked.',
    ].join('\n') : null;
    const kinds: [DetectedSloppy['kind'], number][] = [
      ['gate-journey-fixed-wait', record.fixedWait],
      ['gate-journey-structural-selector', record.structuralSelector],
      ['gate-journey-single-assertion', record.singleAssertion],
    ];
    const sloppy: DetectedSloppy[] = kinds.filter(([, n]) => n > 0).map(([kind, n]) => ({ kind, detail: files(n) }));
    return { files: verdicts, section, record, sloppy };
  } catch {
    return none;
  }
}

/**
 * A gate draft with the journey trust section added after its sections.
 * Requires: draft is a gate draft; check is decideJourneyTrust's verdict.
 * Ensures: `draft` itself when the check has no section; problems are never changed, so it cannot fail the gate. Pure.
 */
export function withJourneyTrust<D extends { readonly sections: readonly string[] }>(draft: D, check: JourneyTrustCheck): D {
  return check.section ? { ...draft, sections: [...draft.sections, check.section] } : draft;
}
