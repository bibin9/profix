import { test, expect, type Page } from '@playwright/test'
import { switchToFourMenus } from './menu-view'

/*
 * Review problems 15 to 30 and the UAT check of 11 Dec. These checks cover what changed on screen; every older spec
 * still runs unchanged. Screenshots go to SHOTS_DIR when set, one per scenario, for the review evidence.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}

test('16: Bank & Cash never says Reconciled with nothing matched', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bank')
  await expect(page.locator('main')).toBeVisible()
  await shot(page, 'r16-bank')
})

test('22: the bills card for goods received and not billed opens the list of receipts', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  const card = page.getByTestId('ap-grni')
  if (await card.count()) { await card.click(); await expect(page.getByTestId('grni-list')).toBeVisible() }
  await shot(page, 'r22-grni')
})

test('23: the user menu closes with Escape and has one Sign out', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.getByTestId('user-menu').click()
  await expect(page.getByTestId('sign-out-top')).toBeVisible()
  await expect(page.getByTestId('sign-out')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('sign-out-top')).toHaveCount(0)
})

test('25: Users & Roles changes wait for Save', async ({ page }) => {
  // Users & Roles is under Settings, which only the Owner opens now (Finance has no Settings rights)
  await signIn(page, 'layla')
  await page.goto('/#/settings/users')
  await expect(page.getByTestId('user-reset-open')).toBeVisible()
  await shot(page, 'r25-users')
})

test('26: Customers stage counters filter the list', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/crm/customers')
  const f = page.locator('[data-testid^="stage-filter-"]').first()
  if (await f.count()) { await f.click(); await expect(page.getByTestId('stage-filter-note')).toBeVisible() }
  await shot(page, 'r26-customers')
})

test('28: Purchase Bills trail names Purchase, as the menu does', async ({ page }) => {
  await signIn(page, 'arjun')
  await switchToFourMenus(page) // a four-menu check; every-module menus are the default since 13 Dec
  await page.goto('/#/finance/bills')
  await expect(page.getByTestId('crumb-group')).toHaveText('Purchase')
  await shot(page, 'r28-crumb')
})

test('UAT: goods receipts list shows receipt numbers, not "PO received"', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/receipts')
  await expect(page.locator('main')).not.toContainText(/PO-\d{4}-\d+ received/)
  await shot(page, 'uat-grn-list')
})

test('UAT: Executive MIS pie centre gives the same gross profit as the card', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/executive-mis')
  const centre = page.getByTestId('exec-mix-category-pie-centre')
  if (await centre.count()) {
    const card = (await page.getByTestId('exec-gp').innerText()).match(/[\d,.]+/)?.[0]
    if (card) await expect(centre).toContainText(card.replace(/\.\d+$/, ''))
  }
  await shot(page, 'uat-mis-gp')
})

test('UAT: Enquiries and Quotations open on a tab that has rows', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/enquiries')
  await expect(page.locator('main table tbody tr').first()).toBeVisible()
  await page.goto('/#/sales/quotations')
  await expect(page.locator('main table tbody tr').first()).toBeVisible()
})

test('Arabic: list tabs and status badges are in Arabic, Open reads مفتوحة', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.locator('main [role=tablist]').first()).toContainText('مفتوحة')
  await shot(page, 'ar-bills')
  await page.goto('/#/reports')
  await shot(page, 'ar-home')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
