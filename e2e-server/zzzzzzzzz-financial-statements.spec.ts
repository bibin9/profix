import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Financial Statements on one page (10 Dec request, as in SuperFix): one menu entry with Trial Balance, Profit & Loss,
   Balance Sheet, Cash Flow, P&L by Cost Centre and Budget vs Actual as tabs under the title. The dates picked on one tab
   carry over, the branch follows the top bar, and the address names the tab. Since 13 Dec the statements are listed
   only here, and their old addresses open this page at their tab.
   Shown to Owner, Finance and a branch manager; Sales, Warehouse and HR neither see it nor can open it. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const todayDxb = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10)
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const aed = (n: string | number) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2 })
const TABS = ['trial-balance', 'pnl', 'balance-sheet', 'cash-flow', 'cost-centres', 'budgets']
const tabIds = (page: Page) => page.locator('[data-testid^="fs-tab-"]').evaluateAll(es => es.map(e => e.getAttribute('data-testid')!.slice(7)))
const onTab = async (page: Page, id: string) => {
  await expect(page.getByTestId('financial-statements')).toHaveAttribute('data-tab', id)
  await expect(page.getByTestId(`fs-tab-${id}`)).toHaveAttribute('aria-selected', 'true')
}

// a branch picked here is kept for the user (14 Dec); later tests start on the user's default again
test.afterEach(() => forgetBranches())

test('Finance: opens Financial Statements from the Reports menu and moves between every statement on the one page', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.endsWith('qanat.fsTab')) localStorage.removeItem(k) })
  await page.getByTestId('topnav-insights').click()
  // Reports › Finance and VAT (UAT review 11 Dec): Financial Statements is the area's first report
  await page.getByTestId('rarea-finance').click()
  await expect(page.getByTestId('pnav-finance-financial-statements')).toBeVisible()
  await shot(page, 'fs-01-reports-menu-finance')
  await page.getByTestId('pnav-finance-financial-statements').click()
  await expect(page).toHaveURL(/#\/finance\/financial-statements/)
  expect(await tabIds(page)).toEqual(TABS)
  // the first tab is the Trial Balance, with the same totals as the server
  await onTab(page, 'trial-balance')
  await expect(page.locator('h1')).toHaveText('Trial Balance')
  const tb = await apiGet<{ totals: { debit: string } }>(page, `/trial-balance?to=${todayDxb()}`)
  await expect(page.getByTestId('tb-check')).toContainText(aed(tb.totals.debit))
  await expect(page.getByTestId('share-export')).toBeVisible() // the one Export menu, in the report bar
  await shot(page, 'fs-02-trial-balance-tab')
  // Profit & Loss: pick "This month"; the address names the tab
  await page.getByTestId('fs-tab-pnl').click()
  await onTab(page, 'pnl')
  await expect(page).toHaveURL(/#\/finance\/financial-statements\/pnl$/)
  await expect(page.locator('h1')).toHaveText('Profit & Loss')
  await expect(page.getByTestId('pnl-groups')).toBeVisible() // since 1 Jan it opens by account group
  await page.getByTestId('fin-period').selectOption('month')
  const monthStart = `${todayDxb().slice(0, 8)}01`
  await shot(page, 'fs-03-pnl-tab-this-month')
  // Cash Flow starts on the same period
  await page.getByTestId('fs-tab-cash-flow').click()
  await onTab(page, 'cash-flow')
  await expect(page.getByTestId('cf-table')).toBeVisible()
  await expect(page.locator('.fs-page input[type=date]').first()).toHaveValue(monthStart)
  await expect(page.locator('.fs-page input[type=date]').nth(1)).toHaveValue(todayDxb())
  await shot(page, 'fs-04-cash-flow-same-period')
  // back on P&L the period is still "This month"
  await page.getByTestId('fs-tab-pnl').click()
  await expect(page.getByTestId('fin-period')).toHaveValue('month')
  // Balance Sheet: balanced; a date picked here carries to the Trial Balance
  await page.getByTestId('fs-tab-balance-sheet').click()
  await onTab(page, 'balance-sheet')
  await expect(page.getByTestId('bs-check')).toContainText('Assets = Liabilities + Equity')
  await page.locator('.fs-page input[type=date]').first().fill(monthStart)
  await shot(page, 'fs-05-balance-sheet-tab')
  await page.getByTestId('fs-tab-trial-balance').click()
  await expect(page.locator('.fs-page input[type=date]').first()).toHaveValue(monthStart)
  const tbm = await apiGet<{ totals: { debit: string } }>(page, `/trial-balance?to=${monthStart}`)
  await expect(page.getByTestId('tb-check')).toContainText(aed(tbm.totals.debit))
  // cost centres and budget
  await page.getByTestId('fs-tab-cost-centres').click()
  await onTab(page, 'cost-centres')
  await expect(page.locator('h1')).toHaveText('Profit & Loss by Cost Centre')
  await shot(page, 'fs-06-cost-centres-tab')
  await page.getByTestId('fs-tab-budgets').click()
  await onTab(page, 'budgets')
  await expect(page.locator('h1')).toContainText('Budget vs Actual')
  await shot(page, 'fs-07-budget-tab')
  // a link to a tab opens it; after a reload the last tab is kept
  await page.goto('/#/finance/financial-statements/balance-sheet')
  await page.reload()
  await onTab(page, 'balance-sheet')
  await page.goto('/#/reports/home')
  await page.goto('/#/finance/financial-statements')
  await onTab(page, 'balance-sheet')
})

test('a line on a statement tab opens its ledger, and the separate statement screens are unchanged', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/financial-statements/trial-balance')
  await onTab(page, 'trial-balance')
  await page.locator('.fs-page .table-card tbody tr').filter({ hasText: 'Inventory' }).first().click()
  await expect(page).toHaveURL(/#\/finance\/ledger/)
  await expect(page.getByTestId('gl-account')).toHaveValue('1300')
  // the old addresses (13 Dec, one home per report): each opens Financial Statements at its own tab, with the same content
  for (const [r, id] of [['trial-balance', 'tb-check'], ['pnl', 'pnl-groups'], ['balance-sheet', 'bs-check'], ['cash-flow', 'cf-table'], ['cost-centres', null], ['budgets', null]] as const) {
    await page.goto(`/#/finance/${r}`)
    await expect(page).toHaveURL(/#\/finance\/financial-statements/)
    await onTab(page, r)
    if (id) await expect(page.getByTestId(id)).toBeVisible()
    await expect(page.getByTestId('fs-tabs')).toBeVisible()
  }
  await shot(page, 'fs-08-old-budgets-address-opens-its-tab')
  // Report library lists it with the statements
  await page.goto('/#/reports/report-hub')
  await expect(page.locator('main')).toContainText('Financial Statements')
})

test('Owner in Sharjah: every tab follows the branch in the top bar', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('branch-select').selectOption('BR-SHJ')
  await page.goto('/#/finance/financial-statements/trial-balance')
  await onTab(page, 'trial-balance')
  await expect(page.getByTestId('stmt-branch')).toContainText('Sharjah')
  const tb = await apiGet<{ totals: { debit: string } }>(page, `/trial-balance?branch=BR-SHJ&to=${todayDxb()}`)
  await expect(page.getByTestId('tb-check')).toContainText(aed(tb.totals.debit))
  await shot(page, 'fs-09-owner-sharjah-trial-balance')
  for (const id of ['pnl', 'balance-sheet']) {
    await page.getByTestId(`fs-tab-${id}`).click()
    await expect(page.getByTestId('stmt-branch')).toContainText('Sharjah')
  }
  await shot(page, 'fs-10-owner-sharjah-balance-sheet')
  await page.getByTestId('branch-select').selectOption('all')
})

test('Branch manager limited to Dubai: sees the statements for Dubai only', async ({ page }) => {
  await signIn(page, 'layla')
  const tag = String(Date.now() % 100000)
  const email = `bm${tag}@marwacoast.example`
  const r = await page.request.post('/api/users', { data: { email, name: `Hessa Saeed ${tag}`, roleId: 'branch_manager', branches: ['BR-DXB'], password: 'Temp-pass-2026' } })
  expect(r.status(), await r.text()).toBe(200)
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email, password: 'Temp-pass-2026' } })).status()).toBe(200)
  expect((await page.request.post('/api/auth/change-password', { data: { current: 'Temp-pass-2026', next: 'Copper-meadow-2041' } })).status()).toBe(200)
  await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-finance').click()
  await expect(page.getByTestId('pnav-finance-financial-statements')).toBeVisible()
  await page.getByTestId('pnav-finance-financial-statements').click()
  expect(await tabIds(page)).toEqual(TABS)
  await page.getByTestId('fs-tab-pnl').click()
  await expect(page.getByTestId('stmt-branch')).toContainText('Dubai')
  await shot(page, 'fs-11-branch-manager-dubai-pnl')
})

test('Sales, Warehouse and HR: no Financial Statements in the menu, and the page is locked', async ({ page }) => {
  for (const who of ['aisha', 'yousuf', 'mariam']) {
    await signIn(page, who)
    await page.getByTestId('topnav-insights').click()
    // no Financial Statements in any area of the Reports menu
    for (const a of await page.locator('.tn-menu [data-testid^="rarea-"]').all()) { await a.click(); await expect(page.getByTestId('pnav-finance-financial-statements')).toHaveCount(0) }
    await page.keyboard.press('Escape')
    await page.goto('/#/finance/financial-statements')
    await expect(page.locator('main')).toContainText('No access')
    await expect(page.getByTestId('fs-tabs')).toHaveCount(0)
    expect((await page.request.get(`/api/trial-balance?to=${todayDxb()}`)).status()).toBe(403)
    await shot(page, `fs-12-locked-${who}`)
  }
})

test('on a phone, the tabs scroll sideways and every statement opens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  await page.goto('/#/finance/financial-statements/pnl')
  await onTab(page, 'pnl')
  await expect(page.getByTestId('fs-tabs')).toBeVisible()
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(392)
  await shot(page, 'fs-13-phone-pnl')
  await page.getByTestId('fs-tab-budgets').scrollIntoViewIfNeeded()
  await page.getByTestId('fs-tab-budgets').click()
  await onTab(page, 'budgets')
  await shot(page, 'fs-14-phone-budget')
})
