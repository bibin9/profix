import { test, expect, type Page } from '@playwright/test'

/*
 * Top-10 fixes, batch 4 (UAT review 11 Dec): the Reports menu and the Report Library share seven areas with a Start here
 * row; the two "Sales reports" entries have different names and both open; Financial Statements sits under Finance and
 * VAT; old report addresses still open the same screens; Masters and Transactions list each area once and Item is
 * started from Masters; Enquiries opens on a tab that has records; Users & Roles asks before saving. Nothing here saves
 * data: the Users & Roles check cancels its change. Screenshots go to SHOTS_DIR when set, one per scenario.
 */
const SHOTS = process.env.SHOTS_DIR
// a full-page shot resizes the window for a moment, which closes an open menu, so a shot of an open menu takes the window only
const shot = async (page: Page, name: string, fullPage = true) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const menu = (page: Page) => page.locator('.tn-menu')
const AREAS: [string, string][] = [['overview', 'Overview'], ['sales', 'Sales and customers'], ['profit', 'Profit'], ['purchasing', 'Purchasing'],
  ['stock', 'Stock'], ['finance', 'Finance and VAT'], ['hr', 'HR and Projects']]

test('Reports menu: seven areas, each with its most-used reports and More in this area, under a Start here row of three dashboards', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.getByTestId('topnav-insights').click()
  await expect(menu(page)).toBeVisible()
  // Start here: Executive MIS, Profitability, My dashboards
  const start = page.getByTestId('rmenu-start')
  await expect(start).toBeVisible()
  for (const p of ['mis', 'profitability', 'my-dashboards']) await expect(page.getByTestId(`rstart-${p}`)).toBeVisible()
  // the seven areas, in this order, one name each
  const names = await menu(page).locator('[data-testid^="rarea-"]').allInnerTexts()
  expect(names.map(n => n.replace(/\d+\s*$/, '').trim())).toEqual(AREAS.map(a => a[1]))
  for (const [id] of AREAS) {
    await page.getByTestId(`rarea-${id}`).click()
    const pane = page.getByTestId(`rpane-${id}`)
    await expect(pane).toBeVisible()
    const n = await pane.locator('[data-testid^="pnav-"]').count()
    expect(n).toBeGreaterThanOrEqual(3)
    // Stock lists seven: Category & Brand Reports joined it (14 Dec, the user's pick), then Item Stock Status (BR-89, 15 Dec)
    // Sales and customers and Purchasing list six: their register (BR-111) was pinned at the top (21 Dec, the user's ask)
    // Purchasing lists seven since Purchase Reports joined it (1 Jan)
    expect(n).toBeLessThanOrEqual(id === 'stock' || id === 'purchasing' || id === 'overview' ? 7 : id === 'sales' ? 6 : 5)
    await expect(page.getByTestId(`rmore-${id}`)).toBeVisible()
  }
  await shot(page, 't10-01-reports-menu-areas', false)
  // More in this area opens that area's Library tab, with the same name
  await page.getByTestId('rarea-purchasing').click()
  await page.getByTestId('rmore-purchasing').click()
  await expect(page).toHaveURL(/#\/reports\/report-hub/)
  await expect(page.getByTestId('hub-cat-purchasing')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('hub-cat-purchasing')).toContainText('Purchasing')
  await shot(page, 't10-02-library-purchasing')
})

test('the two Sales entries have different names and both open their own page', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-sales').click()
  const pane = page.getByTestId('rpane-sales')
  await expect(pane.getByTestId('pnav-reports-sales-reports')).toContainText('Sales Reports')
  // the area's page of every report sits on the right, under In this area, as in Masters (13 Dec)
  await expect(page.getByTestId('tn-aside').getByTestId('rgroup-sales')).toContainText('All sales reports')
  await pane.getByTestId('pnav-reports-sales-reports').click()
  await expect(page).toHaveURL(/#\/reports\/sales-reports$/)
  await expect(page.locator('main h1').first()).toContainText('Sales Reports')
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-sales').click()
  await page.getByTestId('rgroup-sales').click()
  await expect(page).toHaveURL(/#\/reports\/sales$/)
  await expect(page.getByTestId('report-group')).toBeVisible()
  await expect(page.locator('main h1').first()).toContainText('All sales reports')
  // the renamed report reads "Salesman by month"
  await page.goto('/#/reports/sales-reports')
  await expect(page.locator('main')).not.toContainText('Sales Man Month Wise')
  await shot(page, 't10-03-sales-group')
})

test('Financial Statements is under Finance and VAT and opens', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-finance').click()
  await expect(page.getByTestId('rarea-finance')).toContainText('Finance and VAT')
  await page.getByTestId('rpane-finance').getByTestId('pnav-finance-financial-statements').click()
  await expect(page).toHaveURL(/#\/finance\/financial-statements/)
  await shot(page, 't10-04-financial-statements')
})

test('old report addresses still open the same screens', async ({ page }) => {
  await signIn(page, 'layla')
  // the old Library address goes to the Report Library
  await page.goto('/#/reports/library')
  await expect(page.getByTestId('hub-cat-executive')).toBeVisible()
  // the Library tabs are the menu's seven areas, under the same names
  for (const [c, [, name]] of (['executive', 'sales', 'profit', 'purchasing', 'inventory', 'finance', 'hr'] as const).map((c, i) => [c, AREAS[i]] as const)) await expect(page.getByTestId(`hub-cat-${c}`)).toContainText(name)
  // an old saved Projects tab opens on HR and Projects
  await page.evaluate(() => sessionStorage.setItem('qanat.reportHubCat', 'projects'))
  await page.goto('/#/reports/report-hub')
  await page.reload()
  await expect(page.getByTestId('hub-cat-hr')).toHaveAttribute('aria-selected', 'true')
  // group pages, single reports and dashboards keep their addresses
  for (const [url, sel] of [['/#/reports/sales', 'report-group'], ['/#/reports/inventory', 'report-group'], ['/#/reports/finance', 'report-group']] as const) {
    await page.goto(url)
    await expect(page.getByTestId(sel)).toBeVisible()
  }
  for (const url of ['/#/reports/sales-reports', '/#/reports/sales-margin', '/#/reports/stock-valuation', '/#/reports/mis', '/#/reports/profitability', '/#/reports/my-dashboards', '/#/finance/financial-statements']) {
    await page.goto(url)
    await expect(page.locator('main')).not.toBeEmpty()
    await expect(page.locator('main')).not.toContainText('No access')
  }
  await shot(page, 't10-05-old-urls')
})

test('Masters and Transactions list each area once; Item is started from Masters, not Transactions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.getByTestId('topnav-transactions').click()
  await expect(menu(page).locator('[data-testid$="-card"]')).toHaveCount(0)
  await expect(page.getByTestId('tn-idle')).toContainText('Start new')
  await expect(page.getByTestId('taside-qc-item')).toHaveCount(0)
  await shot(page, 't10-06-transactions-menu', false)
  await page.keyboard.press('Escape')
  await page.getByTestId('topnav-masters').click()
  await expect(page.getByTestId('mnew-item')).toBeVisible()
  await shot(page, 't10-07-masters-start-new', false)
  await page.getByTestId('mnew-item').click()
  await expect(menu(page)).toHaveCount(0)
  await expect(page.locator('.drawer').last()).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Enquiries opens on a tab that has records', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/enquiries')
  const tab = page.locator('main [role=tab][aria-selected=true]').first()
  await expect(tab).toBeVisible()
  await expect(page.locator('main table tbody tr').first()).toBeVisible()
  await expect(page.locator('main table')).not.toContainText(/No (enquiries|records|rows) here/i)
  // a tab picked by hand stays picked, even when it is empty
  await page.locator('main [role=tab]', { hasText: 'All' }).first().click()
  await expect(page.locator('main [role=tab][aria-selected=true]').first()).toContainText('All')
  await shot(page, 't10-08-enquiries-tab')
})

test('Users & Roles edits a user in a popup that names the change before Save, and Cancel keeps nothing; Sales cannot open it', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/users')
  await expect(page.getByTestId('users-table')).toBeVisible()
  // retest 11 Dec: rows are read-only, each with Edit; no Save on the list itself
  await expect(page.locator('[data-testid^="user-save-"]')).toHaveCount(0)
  // emails show in full
  const email = page.locator('[data-testid^="user-email-"]').first()
  expect(await email.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await expect(email).toHaveAttribute('title', /@/)
  // change Aisha's role in the popup: Save waits until something changes, then the popup names the change
  await page.getByRole('button', { name: 'Edit Aisha Karim' }).click()
  const dlg = page.getByRole('alertdialog')
  const save = page.locator('[data-testid^="user-save-"]')
  await expect(save).toBeDisabled()
  await page.getByRole('combobox', { name: 'Role for Aisha Karim' }).selectOption({ label: 'Finance Manager' })
  await expect(dlg).toContainText("Change Aisha Karim's role from Sales to Finance Manager?")
  await expect(page.getByTestId('user-confirm-role')).toContainText('Role: Sales to Finance Manager')
  await expect(save).toBeEnabled()
  await shot(page, 't10-09-users-confirm')
  // Cancel closes the popup and keeps nothing
  await page.locator('[data-testid^="user-cancel-"]').click()
  await expect(dlg).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit Aisha Karim' }).click()
  await expect(page.getByRole('combobox', { name: 'Role for Aisha Karim' })).toHaveValue('sales')
  await page.locator('[data-testid^="user-cancel-"]').click()
  // Sales may not open Users & Roles
  await signIn(page, 'aisha')
  await page.goto('/#/settings/users')
  await expect(page.getByTestId('users-table')).toHaveCount(0)
  await expect(page.locator('[data-testid^="user-save-"]')).toHaveCount(0)
  await shot(page, 't10-10-sales-no-users')
})
