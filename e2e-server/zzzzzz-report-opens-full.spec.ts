import { test, expect, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'

/*
 * 31 Dec, the client: any report opens on the whole window, with only its dates at the top. A Filters button beside the
 * dates opens the rest, the list of other reports steps aside, and one button brings the menus back. The older scripts
 * open reports with everything in view (profix.e2e.reportsOpen); these open them as a person does.
 */
const SHOTS = process.env.SHOTS_DIR, PW = 'Profix-e2e-2026'
const PHONE = { width: 390, height: 844 }
test.use({ storageState: { cookies: [], origins: [] }, deviceScaleFactor: 2 })
test.beforeAll(async ({ browser }) => { await seedGridDocs(browser) })
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string, lang = 'en') => {
  await page.addInitScript(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).ok()).toBe(true)
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })
}
const html = (page: Page) => page.locator('html')
const fits = async (page: Page, what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${what}: runs off the side`).toBeLessThanOrEqual(1)
/** What stands behind the Filters button and can be seen now. */
const behind = (page: Page) => page.locator('.rf-btn').first().evaluate(b => { let n = 0; for (let e = b.nextElementSibling; e; e = e.nextElementSibling) if (!e.matches('.rf-break, .toolbar-spacer') && (e as HTMLElement).offsetParent) n++; return n })

const REPORTS = ['reports/stock-valuation', 'reports/ledger', 'reports/receivables-aging', 'reports/sales-margin', 'reports/low-stock', 'reports/procurement-status', 'reports/sales-reports', 'reports/sales-performance',
  'reports/category-brand', 'reports/profitability', 'reports/crm-leads', 'sales/register', 'sales/daily-sales', 'sales/cash-collection', 'sales/pending-deliveries', 'sales/last-rates', 'procurement/register', 'procurement/grn-register', 'procurement/last-rates', 'finance/purchase-register',
  'finance/statements', 'finance/ledger', 'finance/trial-balance', 'finance/pnl', 'finance/balance-sheet', 'finance/payables-ageing', 'finance/payables-due', 'finance/monthly-ageing', 'finance/cost-centres',
  'finance/cancelled-invoices', 'finance/vat-transactions', 'finance/cash-vat']
for (const phone of [false, true]) for (const who of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) test(`every report opens on the whole window with only its dates: ${who}${phone ? ' on a phone, in Arabic' : ''}`, async ({ page }) => {
  test.setTimeout(240_000)
  if (phone) await page.setViewportSize(PHONE)
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)))
  await signIn(page, who, phone ? 'ar' : 'en')
  const opened: string[] = []
  for (const r of REPORTS) {
    await page.goto(`/#/${r}`)
    // a report this role may not open says so, or shows another screen, with the menus
    if (!await page.getByTestId('full-view-exit').waitFor({ timeout: 3_500 }).then(() => true, () => false)) { await expect(html(page)).not.toHaveClass(/full-view/); continue }
    opened.push(r)
    await expect(page.locator('.topbar, .topnav').first()).toBeHidden()
    await page.waitForTimeout(250)
    const btn = page.locator('.rf-btn:visible').first()
    if (await btn.count()) {
      await expect(btn).toHaveAttribute('aria-expanded', 'false')
      expect(await behind(page), `${r}: only the dates stand open`).toBe(0)
      await fits(page, r)
      await btn.click()
      expect(await behind(page), `${r}: the button opens the rest`).toBeGreaterThan(0)
      await fits(page, `${r} with its filters`)
      await btn.click()
      expect(await behind(page), `${r}: and closes it`).toBe(0)
    } else await fits(page, r)
  }
  test.info().annotations.push({ type: 'opened', description: `${who}: ${opened.join(', ')}` })
  if (who === 'layla') expect(opened).toEqual(REPORTS)
  if (who === 'arjun') expect(opened).toEqual(expect.arrayContaining(['finance/trial-balance', 'finance/statements', 'finance/ledger']))
  // leaving the reports brings the menus back
  await page.goto('/#/reports/home')
  await expect(html(page)).not.toHaveClass(/full-view/)
  await expect(page.getByTestId('user-menu')).toBeVisible()
  expect(errors).toEqual([])
})

for (const phone of [false, true]) test(`Sales Register${phone ? ' on a phone' : ''}: a filter stays set while closed, the button counts it, and it prints`, async ({ page }) => {
  const at = phone ? 'phone' : 'desk'
  if (phone) await page.setViewportSize(PHONE)
  await signIn(page, 'layla'); await page.goto('/#/sales/register')
  const btn = page.getByTestId('reg-bar-filters'), rows = page.locator('main table tbody tr:visible')
  await expect(btn).toHaveText('Filters')
  await expect.poll(() => rows.count()).toBeGreaterThan(1)
  const all = await rows.count()
  await shot(page, `full-register-${at}-1-closed`)
  await btn.click(); await shot(page, `full-register-${at}-2-open`)
  const branch = page.getByTestId('reg-bar').locator('select').filter({ has: page.locator('option', { hasText: 'Sharjah' }) }).first()
  await branch.selectOption({ label: (await branch.locator('option', { hasText: 'Sharjah' }).first().textContent())! })
  await expect(btn).toHaveText('Filters (1)')
  await btn.click()
  await expect(branch).toBeHidden()
  await expect(btn).toHaveText('Filters (1)')
  await expect.poll(() => rows.count()).toBeLessThan(all)
  await shot(page, `full-register-${at}-3-counted`)
  // the printed page still names the filter that is closed on the screen
  await page.getByTestId('share-preview').click()
  await expect(page.frameLocator('[data-testid=xp-paper]').locator('body')).toContainText('Sharjah')
  await page.keyboard.press('Escape')
  await btn.click(); await expect(branch.locator('option:checked')).toContainText('Sharjah')
  // the menus come back for as long as this report is open, and the next report opens full again
  await page.getByTestId('full-view-exit').click()
  await expect(html(page)).not.toHaveClass(/full-view/)
  await expect(btn).toHaveText('Filters (1)')
  await shot(page, `full-register-${at}-4-menus`)
  await page.goto('/#/procurement/register')
  await expect(html(page)).toHaveClass(/full-view/)
  await expect(page.getByTestId('full-view-exit')).toContainText('Show the menus')
})

for (const phone of [false, true]) test(`the list of reports steps aside and comes back${phone ? ' on a phone' : ''}`, async ({ page }) => {
  const at = phone ? 'phone' : 'desk'
  if (phone) await page.setViewportSize(PHONE)
  await signIn(page, 'layla')
  await page.goto('/#/reports/sales-reports')
  await expect(page.getByTestId('sr-list-open')).toBeVisible()
  await expect(page.getByTestId('sr-table')).toBeVisible()
  await expect(page.getByTestId('sr-group').first()).toBeHidden()
  await shot(page, `full-sales-reports-${at}-1`)
  await page.getByTestId('sr-list-open').click()
  await expect(page.getByTestId('sr-group').first()).toBeVisible()
  await shot(page, `full-sales-reports-${at}-2-list`)
  await page.locator('.sr-list label').filter({ hasText: /^\s*Customer \+ Item Wise\s*$/ }).click()
  await expect(page.getByTestId('sr-group').first()).toBeHidden()
  await expect(page.locator('main')).toContainText('Customer + Item Wise')
  await fits(page, 'sales reports')
  await page.goto('/#/finance/statements')
  await expect(page.getByTestId('soa-list-open')).toBeVisible()
  await page.getByTestId('soa-list-open').click()
  await expect(page.getByTestId('soa-list-open')).toHaveCount(0)
  await fits(page, 'statements with the open balances')
  await page.goto('/#/reports/profitability')
  await expect(page.getByTestId('mis-bar-filters')).toBeVisible()
  await shot(page, `full-profitability-${at}-1`)
  if (!phone) {
    await page.getByTestId('mis-views-open').click()
    await expect(page.getByTestId('mis-views-open')).toHaveCount(0)
  }
  await shot(page, `full-profitability-${at}-2-list`)
})

for (const phone of [false, true]) test(`Report Explorer: a picked report takes the window, and Reports brings the folders back${phone ? ' on a phone' : ''}`, async ({ page }) => {
  const at = phone ? 'phone' : 'desk'
  if (phone) await page.setViewportSize(PHONE)
  await signIn(page, 'layla')
  await page.goto('/#/reports/report-explorer')
  await expect(page.getByTestId('xp-side')).toBeVisible()
  await expect(html(page)).not.toHaveClass(/full-view/)
  await shot(page, `full-explorer-${at}-1-folders`)
  await page.getByTestId('xp-search').fill('receivable')
  await page.getByTestId('xp-lib-accounts-accounts-receivable').click()
  await expect(page.getByTestId('xp-side')).toHaveCount(0)
  await expect(html(page)).toHaveClass(/full-view/)
  await expect(page.locator('.xp-sheet').getByRole('table').first()).toBeVisible({ timeout: 20_000 })
  await shot(page, `full-explorer-${at}-2-report`)
  await fits(page, 'explorer')
  // every button above the report can be reached
  const over = await page.locator('.xp-acts').evaluate(e => [...e.querySelectorAll('button')].filter(b => (b as HTMLElement).offsetParent && (b.getBoundingClientRect().right > innerWidth + 1 || b.getBoundingClientRect().left < -1)).map(b => b.textContent))
  expect(over).toEqual([])
  await page.getByTestId('xp-show').click()
  await expect(page.getByTestId('xp-side')).toBeVisible()
  await shot(page, `full-explorer-${at}-3-folders-back`)
})

test('working screens and dashboards keep their menus; a report made in the builder opens full', async ({ page }) => {
  await signIn(page, 'layla')
  for (const r of ['sales/invoices', 'inventory/stock', 'finance/home', 'finance/bank', 'reports/home', 'reports/mis', 'reports/report-hub', 'crm/home']) {
    await page.goto(`/#/${r}`); await expect(page.getByTestId('user-menu')).toBeVisible(); await page.waitForTimeout(400)
    await expect(html(page), r).not.toHaveClass(/full-view/)
  }
  await page.goto('/#/reports/builder')
  await page.getByTestId('rs-name').fill('Invoices full')
  await page.getByTestId('rs-go').click()
  await expect(page.getByTestId('rb-steps')).toBeVisible()
  await expect(html(page)).not.toHaveClass(/full-view/)
  await page.getByTestId('rb-run').click()
  await expect(page.getByTestId('rb-table')).toBeVisible()
  await expect(html(page)).toHaveClass(/full-view/)
  await shot(page, 'full-builder-desk')
})
