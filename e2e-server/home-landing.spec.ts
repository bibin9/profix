import { test, expect, type Page } from '@playwright/test'
import { showAllHome } from './home-open'
import { forgetBranches } from './branch-memory'

/*
 * Home after sign-in (8 Dec request, "like Superfix"): every user lands on Home, with one search box, a KPI board of
 * the numbers their role may see for the branches they may see, and big buttons to the screens they use most.
 * Company Insights, the role dashboards and every report are still one click away. Screenshots go to HOME_DIR when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.HOME_DIR
const shot = async (page: Page, name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png`, fullPage: true }) }
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // earlier tests may have made other companies for this user: these checks read the sample company
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id && me.company.id !== 'marwa') { expect((await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })).ok()).toBe(true); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
}
const kpis = (page: Page) => page.locator('[data-testid^="home-kpi-"]').evaluateAll(es => es.map(e => e.getAttribute('data-testid')!.replace('home-kpi-', '')))
const tiles = (page: Page) => page.locator('[data-testid^="home-go-"]').evaluateAll(es => es.map(e => e.getAttribute('data-testid')!.replace('home-go-', '')))

// a branch picked here is kept for the user (14 Dec); later tests start on the user's default again
test.afterEach(() => forgetBranches())

test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('Owner lands on Home after sign-in: one search, the KPI board and big buttons; each opens its screen, and Company Insights is one click away', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible()
  // one search on the page: the big box, not the top bar's
  await expect(page.getByTestId('home-search')).toBeVisible()
  await expect(page.locator('.topbar .search:not(.search-home)')).toHaveCount(0)
  // four figures first; the whole board for the owner, money first, once opened
  expect(await kpis(page)).toEqual(['sales', 'ar', 'cash', 'low'])
  await showAllHome(page)
  expect(await kpis(page)).toEqual(['sales', 'ar', 'cash', 'low', 'ap', 'value', 'po', 'transit'])
  expect((await tiles(page)).slice(0, 4)).toEqual(['invoices', 'quotations', 'sales-orders', 'receipts'])
  expect((await tiles(page)).length).toBe(12)
  for (const m of ['insights', 'library', 'transactions', 'masters']) await expect(page.getByTestId(`home-more-${m}`)).toBeVisible()
  // the role dashboard is part of Home now (owner's choice 9 Dec), so there is no separate My Dashboard button
  await expect(page.getByTestId('home-more-overview')).toHaveCount(0)
  await expect(page.getByTestId('home-dash')).toBeVisible()
  await shot(page, '01-owner-home-1440')

  // a KPI opens its report, filtered to the branch in the top bar
  await page.getByTestId('branch-select').selectOption({ label: 'Sharjah' })
  // the branch is named once, in the top bar; Home's own scope shows only the warehouse (10 Dec: branch was shown twice)
  await expect(page.getByTestId('branch-select').locator('option:checked')).toHaveText('Sharjah')
  await expect(page.locator('.home-page .scope b')).toHaveCount(0)
  await page.getByTestId('home-kpi-low').click()
  await expect(page).toHaveURL(/#\/reports\/low-stock/)
  await expect(page.locator('.chip', { hasText: 'Branch: Sharjah' })).toBeVisible()
  // the logo goes back to Home
  await page.locator('.tn-logo').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  // a big button opens its screen
  await page.getByTestId('home-go-invoices').click()
  await expect(page).toHaveURL(/#\/sales\/invoices/)
  await page.goBack()
  await expect(page.getByTestId('home-page')).toBeVisible()
  // Company Insights, the owner's old landing page, is still there and still works
  await page.getByTestId('home-more-insights').click()
  await expect(page).toHaveURL(/#\/reports\/insights/)
  await expect(page.getByRole('heading', { name: 'Company Insights' })).toBeVisible()
  await expect(page.getByTestId('ins-sales')).toBeVisible()
  // the Reports menu still lists Company Insights, and its Reports heading opens Home, as each menu's heading opens its home
  await page.locator('nav.topnav .tn-btn', { hasText: 'Reports' }).click()
  await expect(page.locator('.tn-menu .tn-page', { hasText: 'Company Insights' })).toBeVisible()
  await page.locator('.tn-menu .tn-mod', { hasText: 'Reports' }).click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  // the search on Home finds and opens a record
  await page.getByTestId('home-search').fill('LED-12')
  await expect(page.locator('.search-home .search-hit').first()).toBeVisible()
})

test('every role gets its own board and buttons, only for what it may open', async ({ page }) => {
  // Finance: money and stock value, no settings-only screens
  await signIn(page, 'arjun')
  await expect(page.getByTestId('home-page')).toBeVisible()
  expect(await kpis(page)).toEqual(['sales', 'ar', 'ap', 'cash'])
  await showAllHome(page)
  expect(await kpis(page)).toEqual(['sales', 'ar', 'ap', 'cash', 'value', 'po', 'low', 'transit'])
  expect((await tiles(page)).slice(0, 6)).toEqual(['invoices', 'receipts', 'bills', 'supplier-payments', 'bank', 'pnl'])
  await expect(page.getByTestId('home-more-insights')).toBeVisible()
  await shot(page, '02-finance-home-1440')
  await page.getByTestId('home-go-bills').click()
  await expect(page).toHaveURL(/#\/finance\/bills/)
  await page.context().clearCookies()

  // Warehouse (Sharjah only): stock first; no receivables, cash, payables or sales value; no Company Insights
  await signIn(page, 'yousuf')
  await expect(page.getByTestId('home-page')).toBeVisible()
  expect(await kpis(page)).toEqual(['low', 'transit', 'po', 'value', 'so'])
  await expect(page.getByTestId('home-kpi-po')).toContainText('POs to receive')
  await expect(page.getByTestId('home-kpi-so')).toContainText('Orders to deliver')
  expect((await tiles(page)).slice(0, 4)).toEqual(['stock', 'transfers', 'grn', 'items'])
  for (const x of ['receipts', 'bills', 'bank', 'pnl', 'employees']) await expect(page.getByTestId(`home-go-${x}`)).toHaveCount(0)
  await expect(page.getByTestId('home-more-insights')).toHaveCount(0)
  await expect(page.locator('.topbar')).toContainText('Sharjah') // named once, in the top bar (10 Dec)
  await expect(page.locator('.home-page .scope')).toContainText('Sharjah') // his one warehouse, Sharjah's
  await shot(page, '03-warehouse-home-1440')
  await page.getByTestId('home-go-transfers').click()
  await expect(page).toHaveURL(/#\/inventory\/transfers/)
  await page.context().clearCookies()

  // Sales (Dubai and Abu Dhabi): orders, sales and pipeline; no money owed, cash or stock value
  await signIn(page, 'aisha')
  await expect(page.getByTestId('home-page')).toBeVisible()
  expect(await kpis(page)).toEqual(['so', 'sales', 'pipe', 'low', 'transit'])
  expect((await tiles(page)).slice(0, 5)).toEqual(['quotations', 'sales-orders', 'invoices', 'customers', 'pipeline'])
  for (const x of ['bills', 'bank', 'pnl', 'po', 'grn', 'employees', 'payroll']) await expect(page.getByTestId(`home-go-${x}`)).toHaveCount(0)
  await expect(page.getByTestId('home-more-insights')).toHaveCount(0)
  const opts = await page.getByTestId('branch-select').locator('option').allTextContents()
  expect(opts.some(o => o.includes('Sharjah'))).toBe(false)
  await shot(page, '04-sales-home-1440')
  await page.getByTestId('home-go-quotations').click()
  await expect(page).toHaveURL(/#\/sales\/quotations/)
  await page.context().clearCookies()

  // HR: people only
  await signIn(page, 'mariam')
  await expect(page.getByTestId('home-page')).toBeVisible()
  expect(await kpis(page)).toEqual(['headcount', 'docs', 'away'])
  expect(await tiles(page)).toEqual(['employees', 'documents', 'leave', 'payroll', 'approvals'])
  await shot(page, '05-hr-home-1440')
  await page.getByTestId('home-kpi-docs').click()
  await expect(page).toHaveURL(/#\/hr\/documents/)
})

test('a shared link still opens its own screen after sign-in, not Home', async ({ page }) => {
  await page.goto('/#/finance/bills')
  await page.getByTestId('login-email').fill('arjun@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await expect(page).toHaveURL(/#\/finance\/bills/)
  await expect(page.getByTestId('home-page')).toHaveCount(0)
})

test('Home on a phone: fits the screen, two buttons a row, and the Home tab comes back to it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  await expect(page.getByTestId('home-page')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  // both buttons are measured in one step: the charts above them are still loading, and two steps could straddle that
  const [a, b] = await page.evaluate(() => ['home-go-quotations', 'home-go-sales-orders'].map(id => { const r = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width } }))
  expect(Math.abs(a.y - b.y)).toBeLessThan(2)
  expect(b.x).toBeGreaterThan(a.x + a.width - 1)
  await shot(page, '06-sales-home-390')
  await page.getByTestId('home-go-customers').click()
  await expect(page).toHaveURL(/#\/crm\/customers/)
  await page.getByTestId('mtab-home').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  await page.setViewportSize({ width: 360, height: 800 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})
