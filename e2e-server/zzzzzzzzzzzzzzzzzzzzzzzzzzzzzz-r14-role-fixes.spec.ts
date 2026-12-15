import { test, expect, type Page, devices } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Round 14 (15 Dec role review): fixes found by scoring the app as Sales, Finance, HR and Warehouse.
   - No role gets a refused (403) call while the app loads and moves between its screens.
   - A "No access" page shows no Export or WhatsApp; the Owner still has them on the same report.
   - Low Stock: Warehouse sees no Purchase button (it cannot buy); the Owner still sees it, ready to use.
   - HR & Payroll on a phone gets Employees, Leave and Claims on the bottom bar; Sales keeps Stock, Scan and Transfers.
   - Statement tabs on a phone fade at the edge while more lie beyond, keep the chosen tab in view, and the page is no
     wider than the phone. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(400) }

test.beforeEach(() => forgetBranches())

const ROLES: [string, string[]][] = [
  ['layla', ['/#/reports/home', '/#/sales/invoices', '/#/finance/pnl', '/#/inventory/stock', '/#/hr/leave']],
  ['aisha', ['/#/reports/home', '/#/sales/quotations', '/#/masters/customers', '/#/finance/pnl', '/#/procurement/orders']],
  ['arjun', ['/#/reports/home', '/#/finance/receipts', '/#/finance/bills', '/#/finance/trial-balance', '/#/sales/invoices']],
  ['mariam', ['/#/reports/home', '/#/hr/employees', '/#/hr/payroll', '/#/hr/leave', '/#/sales/invoices', '/#/finance/pnl']],
  ['yousuf', ['/#/reports/home', '/#/inventory/stock', '/#/inventory/transfers', '/#/reports/low-stock', '/#/finance/pnl']],
]
for (const [who, routes] of ROLES) test(`no refused calls while ${who} works`, async ({ page }) => {
  const refused: string[] = []
  page.on('response', r => { if (r.status() === 403) refused.push(`${r.request().method()} ${new URL(r.url()).pathname}`) })
  await signIn(page, who)
  for (const route of routes) { await page.goto(route); await settle(page); await expect(page.getByTestId('breadcrumbs')).toBeVisible() }
  expect(refused, refused.join(', ')).toEqual([])
})

test('a No access page has no Export; the Owner keeps it on the same report', async ({ browser }) => {
  for (const who of ['aisha', 'mariam', 'yousuf']) {
    const ctx = await browser.newContext(); const page = await ctx.newPage()
    await signIn(page, who); await page.goto('/#/finance/pnl'); await settle(page)
    await expect(page.getByText('No access', { exact: true })).toBeVisible()
    await expect(page.getByTestId('report-share')).toHaveCount(0)
    await expect(page.getByTestId('share-whatsapp')).toHaveCount(0)
    await expect(page.locator('.share-print-head')).toHaveCount(0)
    await shot(page, `r14-${who}-noaccess-desk`)
    await ctx.close()
  }
  const ctx = await browser.newContext(); const page = await ctx.newPage()
  await signIn(page, 'layla'); await page.goto('/#/finance/pnl'); await settle(page)
  await expect(page.getByTestId('report-share')).toBeVisible()
  await shot(page, 'r14-owner-pnl-desk')
  await ctx.close()
})

test('Low Stock: Warehouse sees no Purchase button; the Owner still does', async ({ browser }) => {
  // its own low item at Sharjah (Yousuf's branch): 5 on hand against a reorder level of 50, so the run never depends on
  // what earlier tests left in stock
  const sku = `R14-LOW-${Date.now().toString(36).toUpperCase()}`
  let ctx = await browser.newContext(); let page = await ctx.newPage()
  await signIn(page, 'layla')
  const post = async (path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<{ id: string }> }
  await post('/items', { brand: 'Generic', sku, name: 'Round 14 low item', uom: 'PCS', salePrice: '45', reorderLevel: '50' })
  const po = await post('/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku, qty: 5, unitPrice: 5 }] })
  await post(`/purchase-orders/${po.id}/confirm`, {}); await post(`/purchase-orders/${po.id}/receive`, {})
  await ctx.close()
  ctx = await browser.newContext(); page = await ctx.newPage()
  await signIn(page, 'yousuf'); await page.goto('/#/reports/low-stock'); await settle(page)
  await expect(page.locator('tbody tr').filter({ hasText: sku })).toHaveCount(1)
  await expect(page.locator('[data-testid^="low-purchase-"]')).toHaveCount(0)
  await expect(page.locator('tbody').getByRole('button', { name: 'Purchase' })).toHaveCount(0)
  await expect(page.locator('tbody button:disabled')).toHaveCount(0)
  await shot(page, 'r14-warehouse-lowstock-desk')
  await ctx.close()
  ctx = await browser.newContext(); page = await ctx.newPage()
  await signIn(page, 'layla'); await page.goto('/#/reports/low-stock'); await settle(page)
  const buy = page.getByTestId(`low-purchase-${sku}-WH-SHJ`)
  await expect(buy).toBeVisible(); await expect(buy).toBeEnabled()
  await buy.click()
  await expect(page.locator('.drawer').last()).toBeVisible()
  await shot(page, 'r14-owner-lowstock-purchase-desk')
  await ctx.close()
})

test('phone bottom bar: HR gets Employees, Leave and Claims; Sales keeps Stock, Scan and Transfers', async ({ browser }) => {
  let ctx = await browser.newContext(IPHONE); let page = await ctx.newPage()
  await signIn(page, 'mariam'); await page.goto('/#/reports/home'); await settle(page)
  const bar = page.getByTestId('mobile-bar')
  for (const id of ['home', 'employees', 'leave', 'claims', 'menu']) await expect(bar.getByTestId(`mtab-${id}`)).toBeVisible()
  for (const id of ['stock', 'scan', 'transfers']) await expect(bar.getByTestId(`mtab-${id}`)).toHaveCount(0)
  await bar.getByTestId('mtab-leave').click(); await settle(page)
  await expect(page).toHaveURL(/#\/hr\/leave/); await expect(bar.getByTestId('mtab-leave')).toHaveClass(/on/)
  await shot(page, 'r14-hr-phone-leave')
  await bar.getByTestId('mtab-claims').click(); await settle(page); await expect(page).toHaveURL(/#\/hr\/claims/)
  await bar.getByTestId('mtab-employees').click(); await settle(page); await expect(page).toHaveURL(/#\/hr\/employees/)
  await shot(page, 'r14-hr-phone-employees')
  await ctx.close()
  ctx = await browser.newContext(IPHONE); page = await ctx.newPage()
  await signIn(page, 'aisha'); await page.goto('/#/reports/home'); await settle(page)
  for (const id of ['home', 'stock', 'scan', 'transfers', 'menu']) await expect(page.getByTestId(`mtab-${id}`)).toBeVisible()
  await expect(page.getByTestId('mtab-employees')).toHaveCount(0)
  await shot(page, 'r14-sales-phone-home')
  await ctx.close()
})

test('statement tabs on a phone: fade while more lie beyond, chosen tab in view, page no wider than the phone', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE); const page = await ctx.newPage()
  await signIn(page, 'arjun'); await page.goto('/#/finance/financial-statements/pnl'); await settle(page)
  const tabs = page.getByTestId('fs-tabs')
  await expect(tabs).toBeVisible()
  await expect(tabs).toHaveClass(/more-after/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const on = await page.locator('[data-testid="fs-tabs"] button.on').boundingBox()
  expect(on && on.x >= 0 && on.x + on.width <= 390).toBeTruthy()
  await shot(page, 'r14-finance-phone-pnl-tabs')
  await tabs.evaluate(el => { el.scrollLeft = el.scrollWidth })
  await expect(tabs).not.toHaveClass(/more-after/)
  await page.getByTestId('fs-tab-budgets').click(); await settle(page)
  const last = await page.locator('[data-testid="fs-tabs"] button.on').boundingBox()
  expect(last && last.x >= 0 && last.x + last.width <= 391).toBeTruthy()
  await shot(page, 'r14-finance-phone-budget-tab')
  await ctx.close()
})
