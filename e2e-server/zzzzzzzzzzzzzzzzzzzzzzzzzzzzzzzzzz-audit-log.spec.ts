import { test, expect, type Page, type BrowserContext, devices } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Report step 1 (20 Dec): the Audit Log screen on the server. It used to read the offline demo's list, which the server
   never fills, so it always said "No activity yet" though the server records every change and sign-in.
   - The Owner sees an invoice, an item change and sign-ins/sign-outs, newest first, with who, role and reference.
   - Filters (record type, action, user, dates, search) narrow the list on the server; Clear filters brings all back.
   - A document row opens that document's own side panel on the same screen.
   - Finance, Sales, HR and Warehouse cannot open it (no Settings view) and the screen asks the server nothing.
   - iPhone and Android sizes (Chromium with each phone's size and touch) and Arabic. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const rows = (page: Page) => page.locator('main .table-card .dt tbody tr:not(:has(.empty-cell))')
const openLog = async (page: Page) => {
  await page.goto('/#/settings/audit'); await settle(page)
  await expect(page.getByRole('heading', { name: /^(Audit Log|سجل التدقيق)$/ })).toBeVisible()
}

test.beforeEach(() => forgetBranches())

let invNo = ''
test('Owner: the Audit Log shows the server trail, newest first, with who, role and reference', async ({ page }) => {
  await signIn(page, 'layla')
  // its own item, bought into Dubai Main first, so the run never depends on what earlier tests left in stock
  const sku = `AL-REG-${Date.now().toString(36).toUpperCase()}`
  const post = async (path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<{ id: string }> }
  await post('/items', { brand: 'Generic', sku, name: 'Audit log check item', uom: 'PCS', salePrice: '40', reorderLevel: '1' })
  const po = await post('/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 5, unitPrice: 5 }] })
  await post(`/purchase-orders/${po.id}/confirm`, {}); await post(`/purchase-orders/${po.id}/receive`, {})
  const inv = await page.request.post('/api/sales-invoices', { data: { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 1 }] } })
  expect(inv.status(), await inv.text()).toBe(200)
  invNo = (await inv.json()).docNo
  await openLog(page)
  await expect(page.getByText('No activity yet')).toHaveCount(0)
  await expect(rows(page).first()).toBeVisible()
  await expect(page.getByTestId('audit-count')).not.toHaveText(/^0 /)
  const top = rows(page).first()
  await expect(top).toContainText(invNo)
  await expect(top).toContainText('Sales invoice')
  await expect(top).toContainText('Layla')
  await expect(top).toContainText('Owner')
  await shot(page, 'audit-01-owner-desktop')
})

test('Owner: filters narrow the list on the server, and Clear filters brings it all back', async ({ page }) => {
  await signIn(page, 'layla')
  await openLog(page)
  const all = await page.getByTestId('audit-count').textContent()
  await page.getByTestId('audit-entity').selectOption('sales_invoice'); await settle(page)
  for (const r of await rows(page).all()) await expect(r).toContainText('Sales invoice')
  await expect(page.getByTestId('audit-bar-clear')).toBeVisible()
  await shot(page, 'audit-02-filter-type')
  await page.getByTestId('audit-bar-clear').click(); await settle(page)
  await expect(page.getByTestId('audit-bar-clear')).toHaveCount(0)
  await expect(page.getByTestId('audit-count')).toHaveText(all!)
  await page.getByTestId('audit-search').fill(invNo || 'INV'); await page.waitForTimeout(600); await settle(page)
  await expect(rows(page).first()).toContainText(invNo || 'INV')
  await shot(page, 'audit-03-search')
  await page.getByTestId('audit-bar-clear').click()
  await page.getByTestId('audit-from').fill('2099-01-01'); await settle(page)
  await expect(page.getByText('No entries match these filters')).toBeVisible()
  await expect(page.getByTestId('audit-count')).toHaveText(/^0 /)
  await shot(page, 'audit-04-no-match')
})

test('Owner: a document row opens its own side panel on the same screen', async ({ page }) => {
  await signIn(page, 'layla')
  await openLog(page)
  await page.getByTestId('audit-entity').selectOption('sales_invoice'); await settle(page)
  await rows(page).first().click()
  const panel = page.locator('aside.drawer').last()
  await expect(panel).toBeVisible()
  await expect(page).toHaveURL(/#\/settings\/audit/)
  await shot(page, 'audit-05-opens-invoice-panel')
})

test('signing out is recorded and can be found by action and user', async ({ browser }) => {
  let ctx = await browser.newContext(); let page = await ctx.newPage()
  await signIn(page, 'arjun')
  expect((await page.request.post('/api/auth/logout', { data: {} })).status()).toBe(200)
  await ctx.close()
  ctx = await browser.newContext(); page = await ctx.newPage()
  await signIn(page, 'layla')
  await openLog(page)
  await page.getByTestId('audit-action').selectOption('logout'); await settle(page)
  await expect(rows(page).first()).toContainText('Signed out')
  await expect(rows(page).first()).toContainText(/Arjun/)
  await shot(page, 'audit-06-signed-out')
  await ctx.close()
})

for (const who of ['arjun', 'aisha', 'mariam', 'yousuf']) test(`${who} cannot open the Audit Log, and nothing is asked of the server`, async ({ page }) => {
  const asked: string[] = []
  page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/audit')) asked.push(r.url()) })
  await signIn(page, who)
  await page.goto('/#/settings/audit'); await settle(page)
  await expect(page.getByTestId('audit-filters')).toHaveCount(0)
  expect(asked).toEqual([])
  await shot(page, `audit-07-${who}-no-access`)
})

const phone = async (browser: import('@playwright/test').Browser, dev: typeof IPHONE, name: string) => {
  const ctx: BrowserContext = await browser.newContext({ ...dev, timezoneId: 'Asia/Dubai', baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await signIn(page, 'layla')
  await openLog(page)
  await expect(rows(page).first()).toBeVisible()
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(wide, 'the page is no wider than the phone').toBeLessThanOrEqual(1)
  await expect(page.getByTestId('audit-entity')).toBeVisible()
  await shot(page, `audit-08-${name}`)
  await ctx.close()
}
test('iPhone size: the log and its filters fit the screen', async ({ browser }) => phone(browser, IPHONE, 'iphone'))
test('Android size: the log and its filters fit the screen', async ({ browser }) => phone(browser, ANDROID, 'android'))

test('Arabic: the Audit Log reads in Arabic, right to left', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill('layla@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await openLog(page)
  await expect(page.getByTestId('audit-filters')).toContainText('نوع السجل')
  await expect(rows(page).first()).toContainText(/[؀-ۿ]/)
  await shot(page, 'audit-09-arabic')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
