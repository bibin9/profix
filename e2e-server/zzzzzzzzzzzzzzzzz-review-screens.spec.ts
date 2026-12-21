import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/*
 * UAT review, batch 6 (screens and consistency), 11 Dec. Each check signs in as the role that does that work:
 * Layla (Owner) for Settings, Aisha (Sales), Yousuf (Warehouse), Arjun (Finance) and Mariam (HR).
 * Nothing here saves data: forms are opened and closed with Escape. Screenshots go to SHOTS_DIR when set.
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
const top = (page: Page) => page.locator('aside.drawer, .modal').last()
const ARABIC = /[؀-ۿ]/

test('review 1: Purchase naming and a breadcrumb that follows the menu', async ({ page }) => {
  await signIn(page, 'layla')
  // a master screen: Home › Masters › Inventory › Items, as in the menu
  await page.goto('/#/inventory/items')
  await expect(page.getByTestId('crumb-master-group')).toHaveText('Inventory')
  await shot(page, 'rs-01-items-crumb')
  // the report says Purchase, like the menu
  await page.goto('/#/reports/procurement-status')
  await expect(page.getByTestId('breadcrumbs')).toContainText('Purchase Status')
  await expect(page.getByTestId('breadcrumbs')).not.toContainText('Procurement')
  await shot(page, 'rs-01-purchase-status')
})

test('review 2: a page that does not exist says so and offers a way back', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/home')
  await page.goto('/#/sales/no-such-page')
  await expect(page.getByTestId('not-found')).toBeVisible()
  await expect(page.getByTestId('breadcrumbs')).toContainText('Page not found')
  await expect(page.getByTestId('breadcrumbs')).not.toContainText('Reports')
  await shot(page, 'rs-02-not-found')
  await page.getByTestId('not-found-home').click()
  await expect(page).toHaveURL(/#\/reports\/home$/)
})

test('review 3: the header Settings opens the Settings menu, and Data tools hold the danger zone (Owner)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.getByTestId('settings-btn').click()
  await expect(page.getByTestId('pnav-settings-company')).toBeVisible()
  await expect(page.getByTestId('pnav-settings-danger')).toBeVisible()
  await shot(page, 'rs-03-settings-menu')
  // the menu can close once when the person's saved display settings arrive just after sign-in: open it again if so
  await expect(async () => {
    if (!await page.getByTestId('pnav-settings-company').isVisible()) await page.getByTestId('settings-btn').click()
    await page.getByTestId('pnav-settings-company').click({ timeout: 2_000 })
    await expect(page.getByTestId('danger-zone-link')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await expect(page.getByTestId('danger-zone-link')).toBeVisible()
  await expect(page.getByTestId('danger-zone')).toHaveCount(0)
  await page.goto('/#/settings/danger')
  await expect(page.getByTestId('danger-zone')).toBeVisible()
  await shot(page, 'rs-03-danger-zone')
})

test('review 3: other roles cannot open Data tools', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/settings/danger')
  // other roles now get the standard No access screen for Settings
  await expect(page.getByText(/Only the Owner can open Data tools|No access/).first()).toBeVisible()
  await expect(page.getByTestId('danger-zone')).toHaveCount(0)
  await shot(page, 'rs-03-hr-locked')
})

test('review 4 and 5: the transfers list counts lines instead of listing items; goods receipts lead with the GRN', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  // 15 Dec: item lines came out of every list so the grid has room for other fields; the drawer still lists every item
  const thead = page.locator('main .dt thead')
  // Dispatched and Received start hidden while every listed transfer leaves them empty (empty columns rule), so only Lines is certain
  await expect(thead).toContainText('Lines')
  await expect(page.locator('main .dt tbody .item-line')).toHaveCount(0)
  await shot(page, 'rs-04-transfer-list')
  await page.goto('/#/procurement/receipts')
  const heads = page.locator('main .dt thead th')
  await expect(heads.first()).toContainText('GRN')
  await expect(page.locator('main .dt thead')).toContainText('PO')
  // review 7: one New button
  await expect(page.getByTestId('grn-new')).toHaveCount(1)
  await expect(page.getByTestId('grn-direct')).toHaveCount(0)
  await page.getByTestId('grn-new').click()
  await expect(page.getByTestId('pick-without-btn')).toBeVisible()
  await shot(page, 'rs-05-grn-new')
  await page.keyboard.press('Escape')
})

test('review 6 and 7: a new quotation shows live totals; one New button on Quotations', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations')
  await expect(page.getByRole('button', { name: 'New enquiry' })).toHaveCount(0)
  await page.getByTestId('quote-new').click()
  // totals show as soon as there is a line (a direct quote here, so the check does not depend on an open enquiry)
  await top(page).getByTestId('qn-mode-direct').click()
  await top(page).getByTestId('qn-customer').selectOption({ label: 'Desert Rose Interiors' })
  await addItem(top(page), 'LED-12')
  await expect(top(page).getByTestId('qn-totals')).toBeVisible()
  await expect(top(page).getByTestId('qn-totals')).toContainText('Total')
  await shot(page, 'rs-06-quote-totals')
  await page.keyboard.press('Escape')
  // an unsaved entry asks before it is thrown away: discard it
  const discard = page.getByRole('button', { name: 'Discard' })
  if (await discard.isVisible().catch(() => false)) await discard.click()
  await expect(page.locator('aside.drawer')).toHaveCount(0)
  // a sent quotation: the button says what it does
  await page.getByRole('tab', { name: /Sent/ }).first().click().catch(() => {})
  const row = page.locator('main .dt tbody tr').first()
  if (await row.count() && !(await row.locator('.empty-cell').count())) {
    await row.click()
    const accept = page.getByTestId('quote-accept')
    if (await accept.count()) { await expect(accept).toHaveText(/Make sales order/); await shot(page, 'rs-06-make-sales-order') }
  }
})

test('review 8: Items keeps row actions in reach and no inner scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await expect(page.locator('main .list-flow')).toHaveCount(1)
  const more = page.locator('main .row-more').first()
  if (await more.count()) await expect(more).toBeVisible()
  await shot(page, 'rs-08-items')
})

test('review 10: Executive MIS cards sit four to a row on a computer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'arjun')
  await page.goto('/#/reports/mis') // Executive MIS lives at reports/mis
  const grid = page.locator('.mis-metrics').first()
  await expect(grid).toBeVisible()
  const cols = await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  expect(cols).toBe(4)
  await shot(page, 'rs-10-mis-1440')
  await page.setViewportSize({ width: 900, height: 900 })
  expect(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(2)
})

test('review 11: Home has one breadcrumb, one branch control and one Needs attention list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/reports/home')
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByTestId('breadcrumbs')).toHaveCount(1)
  await expect(page.getByTestId('hw-attention')).toHaveCount(1)
  await expect(page.getByRole('heading', { name: /Needs attention/ })).toHaveCount(1)
  await expect(page.getByTestId('branch-select')).toHaveCount(1)
  // stock still in transit now sits in this one list, when there is any (it used to be only on the old Overview list)
  const transit = page.getByTestId('hw-att-transit')
  if (await transit.count()) await expect(transit).toContainText('in transit')
  await shot(page, 'rs-11-home')
})

test('review 12: Home reads in Arabic, date and months included', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/reports/home')
  await expect(page.getByTestId('home-page')).toBeVisible()
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const refreshed = page.getByTestId('home-refreshed')
  await expect(refreshed).toContainText(ARABIC)
  await expect(refreshed).not.toContainText(/Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/)
  await expect(page.locator('.hello-role')).toContainText(ARABIC)
  const toggle = page.getByTestId('hw-trend-table')
  if (await toggle.count()) {
    await toggle.click()
    const cell = page.getByTestId('hw-trend-tbl').locator('tbody tr td, tbody tr th').first()
    if (await cell.count()) await expect(cell).toContainText(ARABIC)
  }
  await shot(page, 'rs-12-home-arabic')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test('review 13: an empty Payroll lets HR add employees in a popup', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/payroll')
  await expect(page.getByTestId('pr-list')).toBeVisible()
  const empty = page.getByTestId('pr-empty')
  test.skip(!(await empty.count()), 'this data already has payroll runs')
  await expect(page.getByTestId('pr-add-employees')).toBeVisible()
  await page.getByTestId('pr-add-employees').click()
  await expect(page.getByTestId('pr-new-emp')).toBeVisible()
  await shot(page, 'rs-13-payroll-add-employees')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('pr-new-emp')).toHaveCount(0)
})

test('review 13: Start new entries read in sentence case', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'aisha')
  await page.getByTestId('topnav-transactions').click()
  // with no area open the menu shows the Start new choices (taside-qc-*, top-10 batch 4); an open area lists taside-new-*
  const rows = page.locator('[data-testid^="taside-new-"], [data-testid^="taside-qc-"]')
  for (const txt of await rows.allInnerTexts()) {
    const words = txt.trim().split(/\s+/)
    if (words[0] !== 'New') continue
    for (const w of words.slice(1)) if (!/^[A-Z0-9()&]{2,}$/.test(w)) expect(w[0], `"${txt}" mixes case`).toBe(w[0].toLowerCase())
  }
  await shot(page, 'rs-13-start-new')
})
