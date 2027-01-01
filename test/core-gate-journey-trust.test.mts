// Tests of the journey trust check, in factory/lib/core/gate/journey-trust.mts (#719): the framework read from a journey
// file's text, its fixed waits, structural selectors and assertion count, the added files it reads, its config and mode,
// and the gate file section and sloppy work it gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  JOURNEY_PATTERNS,
  JOURNEY_TRUST_LIMITS,
  addedJourneyFiles,
  decideJourneyTrust,
  journeyFileVerdict,
  journeyFramework,
  journeyTrustConfigProblems,
  journeyTrustMode,
  mergeConfig,
  withJourneyTrust,
} from '../factory/lib/core.mts';
import { assertLinear } from './hostile-inputs.mts';

const PW = "import { test, expect } from '@playwright/test';";
const cfg = mergeConfig(DEFAULT_CONFIG, { journeyTests: ['e2e/**'] });
const off = mergeConfig(cfg, { journeyTrust: { mode: 'off' } });
const js = (...lines: string[]): string => `${lines.join('\n')}\n`;
const verdict = (path: string, text: string) => {
  const v = journeyFileVerdict(path, text);
  assert.ok(v, path);
  return v;
};

test('journeyFramework reads the framework from imports and calls, skipping comment lines', () => {
  assert.equal(journeyFramework(js(PW)), 'playwright');
  assert.equal(journeyFramework('from playwright.sync_api import Page, expect\n'), 'playwright');
  assert.equal(journeyFramework('import com.microsoft.playwright.*;\n'), 'playwright');
  assert.equal(journeyFramework('using Microsoft.Playwright;\n'), 'playwright');
  assert.equal(journeyFramework("cy.get('[data-cy=pay]').click();\n"), 'cypress');
  assert.equal(journeyFramework("import { render, screen } from '@testing-library/react';\n"), 'testing-library');
  assert.equal(journeyFramework('await browser.pause(500);\n'), 'webdriverio');
  assert.equal(journeyFramework("import puppeteer from 'puppeteer';\n"), 'puppeteer');
  assert.equal(journeyFramework('import org.openqa.selenium.By;\n'), 'selenium');
  assert.equal(journeyFramework('from selenium.webdriver.common.by import By\n'), 'selenium');
  // A Playwright test taking `test` from a local fixtures file is told by its locator and wait names.
  assert.equal(journeyFramework("import { test } from './fixtures';\nawait page.getByRole('button').click();\n"), 'playwright');
  assert.equal(journeyFramework("// import { test } from '@playwright/test';\nconsole.log(1);\n"), null);
  assert.equal(journeyFramework('package main\n'), null);
  assert.equal(journeyFramework(null), null);
});

test('fixed waits: each framework\'s advised-against call is counted, its allowed form is not', () => {
  const pw = verdict('e2e/a.spec.ts', js(PW, "test('x', async ({ page }) => {", '  await page.waitForTimeout(1000);', '  await expect(page).toHaveURL(/done/);', '  await page.waitForTimeout(500);', '});'));
  assert.deepEqual(pw.fixedWaits, { count: 2, lines: [3, 5] });
  assert.deepEqual(verdict('e2e/a.py', 'from playwright.sync_api import Page, expect\npage.wait_for_timeout(1000)\n').fixedWaits, { count: 1, lines: [2] });
  assert.deepEqual(verdict('e2e/A.cs', 'using Microsoft.Playwright;\nawait page.WaitForTimeoutAsync(1000);\n').fixedWaits, { count: 1, lines: [2] });
  assert.deepEqual(verdict('e2e/a.cy.js', js("cy.get('[data-cy=pay]').click();", 'cy.wait(2000);', 'cy.wait( 5 );')).fixedWaits, { count: 2, lines: [2, 3] });
  // cy.wait('@alias') is the recommended form; a named constant cannot be told from an alias and is not counted.
  assert.deepEqual(verdict('e2e/a.cy.js', js("cy.intercept('/api').as('pay');", "cy.wait('@pay');", "cy.wait(['@a', '@b']);", 'cy.wait(TIMEOUT);')).fixedWaits, { count: 0, lines: [] });
  assert.deepEqual(verdict('e2e/a.e2e.js', js('await browser.pause(3000);', 'await browser.waitUntil(async () => done());')).fixedWaits, { count: 1, lines: [1] });
  assert.deepEqual(verdict('e2e/a.js', js("import puppeteer from 'puppeteer';", 'await page.waitForTimeout(100);')).fixedWaits, { count: 1, lines: [2] });
});

test('fixed waits: the language\'s sleep counts in a file of that language, whatever the framework', () => {
  const one = (path: string, line: string): number => verdict(path, `${line}\n`).fixedWaits.count;
  assert.equal(one('e2e/test_pay.py', 'time.sleep(2)'), 1);
  assert.equal(one('e2e/PayTest.java', 'Thread.sleep(2000);'), 1);
  assert.equal(one('e2e/PayTests.cs', 'Thread.Sleep(2000);'), 1);
  assert.equal(one('e2e/PayTests.cs', 'await Task.Delay(2000);'), 1);
  assert.equal(one('e2e/pay_test.go', 'time.Sleep(2 * time.Second)'), 1);
  assert.equal(one('e2e/pay_spec.rb', 'sleep 2'), 1);
  assert.equal(one('e2e/pay_spec.rb', 'sleep(0.5)'), 1);
  assert.equal(one('e2e/pay.spec.ts', 'await new Promise((r) => setTimeout(r, 500));'), 1);
  assert.equal(one('e2e/pay.spec.js', 'await new Promise(resolve => setTimeout(resolve, 500));'), 1);
  // Another language's sleep, a sleep with no number, and a setTimeout outside that shape are not counted.
  assert.equal(one('e2e/pay.spec.ts', 'time.sleep(2)'), 0);
  assert.equal(one('e2e/pay_spec.rb', 'sleep duration'), 0);
  assert.equal(one('e2e/pay.spec.ts', "await page.route('**/api', (r) => setTimeout(() => r.fulfill(), 500));"), 0);
  assert.equal(one('e2e/pay.feature', 'Thread.sleep(2000);'), 0);
});

test('comment lines are not read: a wait, a selector or an assertion only in a comment counts for nothing', () => {
  const v = verdict('e2e/a.spec.ts', js(PW, '// await page.waitForTimeout(1000);', '  /* page.waitForTimeout(1) */', '   * page.waitForTimeout(2)', "await page.getByRole('button').click();", 'await expect(a).toBeVisible();', 'await expect(b).toBeVisible();'));
  assert.deepEqual(v.fixedWaits, { count: 0, lines: [] });
  assert.equal(v.assertions, 2);
  assert.equal(verdict('e2e/test_a.py', '# time.sleep(2)\nassert a\nassert b\n').fixedWaits.count, 0);
  assert.equal(verdict('e2e/a.spec.ts', js(PW, "await page.getByRole('x').click();", '// expect(a)', 'expect(b).toBe(1);')).assertions, 1);
});

test('at most three line numbers are kept per file', () => {
  const v = verdict('e2e/a.spec.ts', js(PW, ...Array.from({ length: 5 }, () => 'await page.waitForTimeout(1);')));
  assert.deepEqual(v.fixedWaits, { count: 5, lines: [2, 3, 4] });
});

test('structural selectors: flagged only with none of the recommended locators, in Playwright, Cypress and Testing Library files', () => {
  const sel = (path: string, text: string) => verdict(path, text).selectors;
  assert.equal(sel('e2e/a.spec.ts', js(PW, "await page.locator('css=.pay').click();")), 'structural');
  assert.equal(sel('e2e/a.spec.ts', js(PW, "await page.locator('xpath=//button').click();")), 'structural');
  assert.equal(sel('e2e/a.spec.ts', js(PW, "await page.locator('//button').click();", "await page.locator('#pay').click();")), 'structural');
  assert.equal(sel('e2e/a.spec.ts', js(PW, "const b = await page.$('.pay');")), 'structural');
  assert.equal(sel('e2e/a.py', "from playwright.sync_api import Page\npage.locator('.pay').click()\n"), 'structural');
  // Mixed with a recommended locator: not flagged.
  assert.equal(sel('e2e/a.spec.ts', js(PW, "await page.locator('.pay').click();", "await page.getByRole('button', { name: 'Pay' }).click();")), 'ok');
  assert.equal(sel('e2e/a.py', "from playwright.sync_api import Page\npage.locator('.pay').click()\npage.get_by_test_id('total')\n"), 'ok');
  assert.equal(sel('e2e/A.cs', 'using Microsoft.Playwright;\nawait page.Locator(".pay").ClickAsync();\nawait page.GetByLabel("Card").FillAsync("4242");\n'), 'ok');
  assert.equal(sel('e2e/a.spec.ts', js(PW, "await page.getByText('Paid').click();")), 'ok');
  assert.equal(sel('e2e/a.cy.js', js("cy.get('.btn.btn-large').click();", "cy.get('button').click();")), 'structural');
  assert.equal(sel('e2e/a.cy.js', js("cy.get('[data-cy=submit]').click();")), 'ok');
  assert.equal(sel('e2e/a.cy.js', js("cy.get('.btn').click();", "cy.contains('Paid');")), 'ok');
  assert.equal(sel('e2e/a.cy.js', js("cy.get('@pay').its('status');")), 'ok');
  assert.equal(sel('e2e/a.test.js', js("import { render } from '@testing-library/react';", "container.querySelector('.total');")), 'structural');
  assert.equal(sel('e2e/a.test.js', js("import { render, screen } from '@testing-library/react';", "container.querySelector('.total');", "screen.getByRole('button');")), 'ok');
  assert.equal(sel('e2e/a.test.js', js("import { render } from '@testing-library/react';", 'container.querySelector(\'[data-foo="bar"]\');')), 'ok');
});

test('structural selectors: Selenium, WebdriverIO, Puppeteer and unknown files are cannot tell', () => {
  // Selenium's docs prefer an ID and then CSS, and it has no role or label locator, so a CSS-only file is not judged.
  assert.equal(verdict('e2e/PayTest.java', 'import org.openqa.selenium.By;\ndriver.findElement(By.cssSelector(".pay")).click();\n').selectors, 'cannot-tell');
  assert.equal(verdict('e2e/a.e2e.js', "await browser.pause(1);\nawait $('.pay').click();\n").selectors, 'cannot-tell');
  assert.equal(verdict('e2e/a.js', "import puppeteer from 'puppeteer';\nawait page.$('.pay');\n").selectors, 'cannot-tell');
  assert.equal(verdict('e2e/a.js', "document.querySelector('.pay');\n").selectors, 'cannot-tell');
});

test('assertions: 0, 1 and 2 calls counted in the shapes checked for the framework and the language', () => {
  const count = (path: string, text: string) => verdict(path, text).assertions;
  assert.equal(count('e2e/a.spec.ts', js(PW, "await page.getByRole('button').click();")), 0);
  assert.equal(count('e2e/a.spec.ts', js(PW, 'await expect(page).toHaveURL(/done/);')), 1);
  assert.equal(count('e2e/a.spec.ts', js(PW, 'await expect(a).toBeVisible(); await expect.poll(() => n).toBe(1);')), 2);
  assert.equal(count('e2e/a.spec.ts', js(PW, 'expect.soft(a).toBe(1);', 'x.expect(b);')), 1);
  assert.equal(count('e2e/PayTest.java', 'import com.microsoft.playwright.*;\nassertThat(page.getByText("Paid")).isVisible();\nassertThat(total).hasText("4");\n'), 2);
  assert.equal(count('e2e/PayTests.cs', 'using Microsoft.Playwright;\nawait Expect(page.GetByText("Paid")).ToBeVisibleAsync();\n'), 1);
  assert.equal(count('e2e/test_pay.py', 'from playwright.sync_api import Page, expect\nexpect(page.get_by_text("Paid")).to_be_visible()\nassert page.url.endswith("/done")\n'), 2);
  assert.equal(count('e2e/a.cy.js', js("cy.get('[data-cy=total]').should('have.text', '4');", "cy.contains('Paid').should('be.visible');")), 2);
  assert.equal(count('e2e/a.cy.js', js("cy.get('[data-cy=total]').then(($el) => { expect($el).to.be.visible; });")), 1);
  assert.equal(count('e2e/a.test.js', js("import { screen, waitFor } from '@testing-library/react';", "await screen.findByRole('alert');", 'await waitFor(() => expect(a).toBe(1));')), 3);
  // Unknown framework: the language's own shape where one is checked (expect( in JavaScript, assert in Python).
  assert.equal(count('e2e/pay.test.js', js('expect(a).toBe(1);', 'expect(b).toBe(2);')), 2);
  assert.equal(count('e2e/test_pay.py', 'assert a\n'), 1);
  // No shape checked for the framework or the language: cannot tell.
  assert.equal(count('e2e/PayTest.java', 'import org.openqa.selenium.By;\nassertEquals(1, 1);\n'), null);
  assert.equal(count('e2e/pay_test.go', 'package e2e\n'), null);
  assert.equal(count('e2e/a.feature', 'Then I see it\n'), null);
});

test('journeyFileVerdict reads nothing from a value that is not text', () => {
  assert.equal(journeyFileVerdict('e2e/a.spec.ts', null), null);
  assert.equal(journeyFileVerdict('e2e/a.spec.ts', 42), null);
  assert.deepEqual(verdict('e2e/a.spec.ts', ''), { path: 'e2e/a.spec.ts', framework: null, fixedWaits: { count: 0, lines: [] }, selectors: 'cannot-tell', assertions: 0 });
});

test('the mode: flag by default, off when set; the config problems name each fault', () => {
  assert.equal(journeyTrustMode(DEFAULT_CONFIG), 'flag');
  assert.equal(journeyTrustMode({}), 'flag');
  assert.equal(journeyTrustMode(off), 'off');
  assert.equal(journeyTrustMode({ journeyTrust: { mode: 'block' } }), 'flag');
  assert.deepEqual(journeyTrustConfigProblems(DEFAULT_CONFIG), []);
  assert.deepEqual(journeyTrustConfigProblems({}), []);
  assert.deepEqual(journeyTrustConfigProblems({ journeyTrust: {} }), []);
  assert.deepEqual(journeyTrustConfigProblems({ journeyTrust: 'flag' }), ['journeyTrust must be an object with mode.']);
  assert.deepEqual(journeyTrustConfigProblems({ journeyTrust: { mode: 'block' } }), ['journeyTrust.mode must be one of: off, flag.']);
  assert.deepEqual(journeyTrustConfigProblems({ journeyTrust: { mode: 'off', paths: [] } }), ['journeyTrust.paths is not a setting: use mode.']);
  assert.deepEqual(journeyTrustConfigProblems(null), []);
});

test('addedJourneyFiles lists the added journey files only: not an edit, a rename, a copy or another path', () => {
  const rows = ['A\te2e/pay.spec.ts', 'M\te2e/cart.spec.ts', 'R100\te2e/old.spec.ts\te2e/new.spec.ts', 'C100\te2e/a.spec.ts\te2e/b.spec.ts', 'A\tsrc/pay.ts', 'A\t"e2e/caf\\303\\251.spec.ts"', 'A\te2e/pay.spec.ts', ''].join('\n');
  assert.deepEqual(addedJourneyFiles(rows, cfg), ['e2e/pay.spec.ts', 'e2e/café.spec.ts']);
  assert.deepEqual(addedJourneyFiles('A\te2e/pay.spec.ts\r\n', cfg), ['e2e/pay.spec.ts']);
  assert.deepEqual(addedJourneyFiles(rows, off), []);
  assert.deepEqual(addedJourneyFiles(rows, cfg, true), []);
  assert.deepEqual(addedJourneyFiles(rows, DEFAULT_CONFIG), []);
  assert.deepEqual(addedJourneyFiles(null, cfg), []);
  const many = Array.from({ length: 60 }, (_, i) => `A\te2e/j${i}.spec.ts`).join('\n');
  assert.equal(addedJourneyFiles(many, cfg).length, JOURNEY_TRUST_LIMITS.files);
});

const WAIT_ONCE = js(PW, "test('pay', async ({ page }) => {", "  await page.getByRole('button', { name: 'Pay' }).click();", '  await page.waitForTimeout(1000);', "  await expect(page.getByText('Paid')).toBeVisible();", '});');
const CLEAN = js(PW, "test('pay', async ({ page }) => {", "  await page.getByRole('button', { name: 'Pay' }).click();", "  await expect(page.getByText('Paid')).toBeVisible();", '  await expect(page).toHaveURL(/receipt/);', '});');

test('decideJourneyTrust: lines per finding, a closing line, the record and one sloppy item per kind with a count detail', () => {
  const d = decideJourneyTrust({ texts: { 'e2e/pay.spec.ts': WAIT_ONCE, 'e2e/ok.spec.ts': CLEAN, 'e2e/css.spec.ts': js(PW, "await page.locator('.pay').click();", 'await expect(a).toBeVisible();', 'await expect(b).toBeVisible();'), 'e2e/gone.spec.ts': null } }, cfg);
  assert.deepEqual(d.record, { files: 3, unreadable: 1, fixedWait: 1, structuralSelector: 1, singleAssertion: 1 });
  assert.equal(d.section, [
    '## Journey tests',
    '',
    '- `e2e/pay.spec.ts` (Playwright): 1 fixed wait (line 4). Wait on a condition instead: an element, a response or a web-first assertion.',
    '- `e2e/pay.spec.ts` (Playwright): 1 assertion call seen in this file. A journey should check the outcome at more than one point.',
    '- `e2e/css.spec.ts` (Playwright): finds elements by CSS or XPath only, with no role, label, text or test id locator.',
    '',
    'Not blocking (journeyTrust.mode: flag): a helper file can hold the waits and the assertions. Reviewers: judge each one.',
    'Whether each journey creates its own data is not checked.',
  ].join('\n'));
  assert.deepEqual(d.sloppy, [
    { kind: 'gate-journey-fixed-wait', detail: '1 file' },
    { kind: 'gate-journey-structural-selector', detail: '1 file' },
    { kind: 'gate-journey-single-assertion', detail: '1 file' },
  ]);
  for (const s of d.sloppy) assert.match(s.detail ?? '', /^[A-Za-z0-9 ._,:-]{1,80}$/);
  const two = decideJourneyTrust({ texts: { 'e2e/a.spec.ts': WAIT_ONCE, 'e2e/b.spec.ts': WAIT_ONCE } }, cfg);
  assert.deepEqual(two.sloppy.map((s) => s.detail), ['2 files', '2 files']);
});

test('decideJourneyTrust: nothing for a clean file, under off, at merge time and with no file', () => {
  const clean = decideJourneyTrust({ texts: { 'e2e/ok.spec.ts': CLEAN } }, cfg);
  assert.deepEqual([clean.section, clean.sloppy, clean.record], [null, [], { files: 1, unreadable: 0, fixedWait: 0, structuralSelector: 0, singleAssertion: 0 }]);
  const none = { files: [], section: null, record: null, sloppy: [] };
  assert.deepEqual(decideJourneyTrust({ texts: { 'e2e/pay.spec.ts': WAIT_ONCE } }, off), none);
  assert.deepEqual(decideJourneyTrust({ texts: { 'e2e/pay.spec.ts': WAIT_ONCE }, merging: true }, cfg), none);
  assert.deepEqual(decideJourneyTrust({ texts: {} }, cfg), none);
  assert.deepEqual(decideJourneyTrust(null, cfg), none);
  const zero = decideJourneyTrust({ texts: { 'e2e/z.spec.ts': js(PW, "await page.getByRole('x').click();") } }, cfg);
  assert.ok(present(zero.section).includes('0 assertion calls seen in this file.'));
});

test('withJourneyTrust adds the section after the draft\'s sections and never touches its problems', () => {
  const draft = { problems: ['p'], sections: ['## A'] };
  const d = decideJourneyTrust({ texts: { 'e2e/pay.spec.ts': WAIT_ONCE } }, cfg);
  assert.deepEqual(withJourneyTrust(draft, d), { problems: ['p'], sections: ['## A', present(d.section)] });
  assert.equal(withJourneyTrust(draft, decideJourneyTrust({ texts: { 'e2e/ok.spec.ts': CLEAN } }, cfg)), draft);
});

test('every pattern has an https source, a name and a regex that is neither global nor sticky', () => {
  assert.ok(Object.isFrozen(JOURNEY_PATTERNS));
  for (const p of JOURNEY_PATTERNS) {
    assert.match(p.source, /^https:\/\/[^\s]+$/, p.name);
    assert.ok(p.name.length > 0);
    assert.ok(!p.re.global && !p.re.sticky, p.name);
    assert.equal(p.framework === 'language', p.languages.length > 0, p.name);
  }
});

test('every pattern runs in linear time on hostile input', () => {
  const tails = (size: number): string[] => [' '.repeat(size), '('.repeat(size), 'a'.repeat(size), `cy.wait(${' '.repeat(size)}`, `new Promise((${'a'.repeat(size)}`];
  for (const p of JOURNEY_PATTERNS) {
    for (let k = 0; k < 5; k++) assertLinear(`${p.name} tail ${k}`, (size) => { const line = `x ${tails(size)[k]}`; return () => p.re.test(line); });
  }
  assertLinear('journeyFileVerdict on one long line', (size) => { const text = `${PW}\n${'page.locator( '.repeat(size / 14)}`; return () => journeyFileVerdict('e2e/a.spec.ts', text); });
});

/** The value, checked to be a string. */
function present(v: string | null): string {
  assert.ok(typeof v === 'string', 'a section');
  return v;
}
