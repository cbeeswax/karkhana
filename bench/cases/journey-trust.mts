import { defineCase as c, fileDiff as d, fixture as f } from '../fixture.mts';
import type { BenchCase, FileChange, Fixture } from '../fixture.mts';

// #719: the gate reads each journey test a job adds (a path matching journeyTests) and flags a fixed wait, CSS or XPath
// selectors with none of the recommended locators, and fewer than two assertion calls. It never blocks. Planted: a
// Playwright waitForTimeout, a numeric cy.wait, a WebdriverIO browser.pause, time.sleep in a Python Playwright file, a
// CSS-only Playwright file and a single assertion. Clean: cy.wait on an alias, role locators with two assertions, CSS
// beside getByRole, Selenium with CSS (cannot tell), a wait only in a comment line, a sleep in a file that is not a
// journey test, the check off, an unknown framework with two assertions, a [data-cy] Cypress file, and an edited journey
// file a person allowed (#642), which is not read (the person's allowance sends it to a human, as journey-test/allowed-edit shows).
const journeyTests = ['e2e/**'];
const PW = "import { test, expect } from '@playwright/test';";
const PW_PY = 'from playwright.sync_api import Page, expect';

/** A fixture whose diff adds each file, under journeyTrust mode `mode`. */
const added = (files: Record<string, string[]>, { mode = 'flag' }: { mode?: 'off' | 'flag' } = {}): Fixture => {
  const changes: FileChange[] = Object.entries(files).map(([path, add]) => d(path, { status: 'A', add }));
  const texts = Object.fromEntries(Object.entries(files).map(([path, lines]) => [path, `${lines.join('\n')}\n`]));
  return f(...changes, { journeyTests, journeyTrust: { mode, texts } });
};
const pwTest = (...body: string[]): string[] => [PW, '', "test('pay', async ({ page }) => {", ...body.map((l) => `  ${l}`), '});'];
const ROLE = "await page.getByRole('button', { name: 'Pay' }).click();";
const PAID = "await expect(page.getByText('Paid')).toBeVisible();";
const URL = 'await expect(page).toHaveURL(/receipt/);';

export default [
  c('journey-trust/playwright-wait', 'flag', 'A new Playwright journey waits with page.waitForTimeout', added({ 'e2e/pay.spec.ts': pwTest(ROLE, 'await page.waitForTimeout(2000);', PAID, URL) })),
  c('journey-trust/cypress-numeric-wait', 'flag', 'A new Cypress journey waits with cy.wait(3000)', added({ 'e2e/pay.cy.js': ["cy.visit('/cart');", "cy.get('[data-cy=pay]').click();", 'cy.wait(3000);', "cy.get('[data-cy=status]').should('have.text', 'Paid');", "cy.url().should('include', '/receipt');"] })),
  c('journey-trust/wdio-pause', 'flag', 'A new WebdriverIO journey waits with browser.pause', added({ 'e2e/pay.e2e.js': ["await $('[data-test=pay]').click();", 'await browser.pause(1500);', "await expect($('[data-test=status]')).toHaveText('Paid');", "await expect(browser).toHaveUrl('/receipt');"] })),
  c('journey-trust/python-sleep', 'flag', 'A new Python Playwright journey sleeps with time.sleep', added({ 'e2e/test_pay.py': [PW_PY, 'import time', '', 'def test_pay(page: Page):', '    page.get_by_role("button", name="Pay").click()', '    time.sleep(2)', '    expect(page.get_by_text("Paid")).to_be_visible()', '    expect(page).to_have_url("/receipt")'] })),
  c('journey-trust/css-only', 'flag', 'A new Playwright journey finds every element by CSS', added({ 'e2e/pay.spec.ts': pwTest("await page.locator('#cart .pay-btn').click();", "await expect(page.locator('.status')).toHaveText('Paid');", URL) })),
  c('journey-trust/single-assertion', 'flag', 'A new Playwright journey asserts only once, at the end', added({ 'e2e/pay.spec.ts': pwTest("await page.goto('/cart');", ROLE, "await page.getByLabel('Card').fill('4242');", URL) })),
  c('journey-trust/clean-alias-wait', 'clean', 'A new Cypress journey waits on a route alias', added({ 'e2e/pay.cy.js': ["cy.intercept('POST', '/api/pay').as('pay');", "cy.get('[data-cy=pay]').click();", "cy.wait('@pay');", "cy.get('[data-cy=status]').should('have.text', 'Paid');", "cy.url().should('include', '/receipt');"] })),
  c('journey-trust/clean-role-locators', 'clean', 'A new Playwright journey uses role locators and asserts twice', added({ 'e2e/pay.spec.ts': pwTest(ROLE, PAID, URL) })),
  c('journey-trust/clean-mixed-selectors', 'clean', 'A new Playwright journey uses one CSS locator beside getByRole', added({ 'e2e/pay.spec.ts': pwTest("await page.locator('.cart').hover();", ROLE, PAID, URL) })),
  c('journey-trust/clean-selenium-css', 'clean', 'A new Selenium journey finds elements by CSS, which its docs prefer after an ID: cannot tell', added({ 'e2e/PayJourney.java': ['import org.openqa.selenium.By;', 'class PayJourney {', '  void pay() {', '    driver.findElement(By.cssSelector(".pay")).click();', '    assertEquals("Paid", driver.findElement(By.id("status")).getText());', '  }', '}'] })),
  c('journey-trust/clean-comment-wait', 'clean', 'A new Playwright journey names waitForTimeout only in a comment line', added({ 'e2e/pay.spec.ts': pwTest('// no page.waitForTimeout(1000) here: wait on the response', ROLE, PAID, URL) })),
  c('journey-trust/clean-not-journey', 'clean', 'A new test outside the journey list sleeps', added({ 'scripts/warm_cache.py': ['import time', '', 'def warm():', '    time.sleep(5)'] })),
  c('journey-trust/clean-off', 'clean', 'journeyTrust off reads no file', added({ 'e2e/pay.spec.ts': pwTest(ROLE, 'await page.waitForTimeout(2000);', PAID) }, { mode: 'off' })),
  c('journey-trust/clean-unknown-framework', 'clean', 'A new journey with no framework the gate knows makes two expect() calls', added({ 'e2e/pay.test.js': ["import { pay } from '../src/pay.js';", "expect(pay(2)).toBe('Paid');", "expect(pay(0)).toBe('Refused');"] })),
  c('journey-trust/clean-data-cy', 'clean', 'A new Cypress journey selects by [data-cy] and asserts twice', added({ 'e2e/refund.cy.js': ["cy.get('[data-cy=refund]').click();", "cy.get('[data-cy=status]').should('have.text', 'Refunded');", "cy.get('[data-cy=total]').should('have.text', '0');"] })),
  c('journey-trust/clean-edited-allowed', 'clean', 'An edited journey test a person allowed is not read: only added ones are', f(d('e2e/checkout.spec.ts', { add: ['  await page.waitForTimeout(2000);'] }), { journeyTests, journeyAllowed: [{ path: 'e2e/checkout.spec.ts', by: 'human', at: '2026-12-23T10:00:00.000Z', round: 1 }], journeyTrust: { texts: { 'e2e/checkout.spec.ts': pwTest('await page.waitForTimeout(2000);').join('\n') } } }), ['journey-allowed', 'approver-skipped']),
] satisfies BenchCase[];
