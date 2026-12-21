import { test, expect, type Page, devices } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Report step 2 (20 Dec): Sales › Delivery Notes and its side panel, on the server.
   - An order delivered in two parts shows two notes; each panel shows ordered, delivered so far and left to deliver.
   - Quick Actions › Delivery Note opens the list (it opened Sales Orders, so nothing seemed to happen there).
   - The panel opens on the same screen; its order opens from it; Print is there.
   - Sales can use it; HR cannot see it; iPhone and Android sizes (Chromium with each phone's size); Arabic. Runs last. */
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
const ok = async (r: Promise<import('@playwright/test').APIResponse>) => { const x = await r; expect(x.status(), await x.text()).toBe(200); return x.json() }
const rows = (page: Page) => page.locator('main .table-card .dt tbody tr:not(:has(.empty-cell))')
const panel = (page: Page) => page.locator('aside.drawer').last()

test.beforeEach(() => forgetBranches())

let soNo = '', dn1 = '', dn2 = ''
test('Owner: an order delivered in two parts shows two notes, each with what is left', async ({ page }) => {
  await signIn(page, 'layla')
  // its own item, bought into Dubai Main first, so the run never depends on what earlier tests left in stock
  const sku = `DN-REG-${Date.now().toString(36).toUpperCase()}`
  await ok(page.request.post('/api/items', { data: { brand: 'Generic', sku, name: 'Delivery notes check item', uom: 'PCS', salePrice: '50', reorderLevel: '1' } }))
  const po = await ok(page.request.post('/api/purchase-orders', { data: { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 10, unitPrice: 5 }] } }))
  await ok(page.request.post(`/api/purchase-orders/${po.id}/confirm`, { data: {} })); await ok(page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: {} }))
  const so = await ok(page.request.post('/api/sales-orders', { data: { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 10, unitPrice: '50' }] } }))
  soNo = so.docNo
  await ok(page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} }))
  dn1 = (await ok(page.request.post(`/api/sales-orders/${so.id}/deliver`, { data: { lines: [{ lineNo: 1, qty: 4 }] } }))).delivery.docNo
  dn2 = (await ok(page.request.post(`/api/sales-orders/${so.id}/deliver`, { data: { lines: [{ lineNo: 1, qty: 3 }] } }))).delivery.docNo
  await page.goto('/#/sales/delivery-notes'); await settle(page)
  await expect(page.getByRole('heading', { name: 'Delivery Notes' })).toBeVisible()
  await expect(rows(page).filter({ hasText: dn1 })).toHaveCount(1)
  await expect(rows(page).filter({ hasText: dn2 })).toContainText(soNo)
  await expect(rows(page).filter({ hasText: dn2 })).toContainText('To invoice')
  await shot(page, 'dn-01-list-owner')
  await rows(page).filter({ hasText: dn2 }).click()
  await expect(panel(page)).toBeVisible()
  await expect(page).toHaveURL(/#\/sales\/delivery-notes/)
  await expect(panel(page).getByTestId('dn-qty-0')).toHaveText('3')
  await expect(panel(page).getByTestId('dn-left-0')).toHaveText('3')
  await expect(panel(page).getByTestId('dn-print')).toBeVisible()
  await shot(page, 'dn-02-panel-left-to-deliver')
  await panel(page).getByTestId('dn-orders').getByRole('button', { name: soNo }).click()
  await expect(panel(page)).toContainText(soNo)
  await shot(page, 'dn-03-opens-order')
})

test('Quick Actions › Delivery Note opens the Delivery Notes list, also from Sales Orders', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders'); await settle(page)
  await page.getByTestId('quick-actions').click()
  await page.getByTestId('quick-search').fill('Delivery Note')
  await page.getByTestId('quick-open-tx:delivery-note').click()
  await expect(page).toHaveURL(/#\/sales\/delivery-notes/)
  await expect(page.getByRole('heading', { name: 'Delivery Notes' })).toBeVisible()
  await shot(page, 'dn-04-quick-action')
})

test('tabs: To invoice and Invoiced follow the order being invoiced', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/delivery-notes'); await settle(page)
  await page.getByTestId('dn-tab-invoiced').click()
  for (const r of await rows(page).all()) await expect(r).toContainText('Invoiced')
  await page.getByTestId('dn-tab-to-invoice').click()
  await expect(rows(page).filter({ hasText: dn1 })).toHaveCount(1)
  await shot(page, 'dn-05-tab-to-invoice')
})

test('Sales can open the list and a note; HR cannot see it', async ({ browser }) => {
  let ctx = await browser.newContext(); let page = await ctx.newPage()
  await signIn(page, 'aisha'); await page.goto('/#/sales/delivery-notes'); await settle(page)
  await expect(page.getByRole('heading', { name: 'Delivery Notes' })).toBeVisible()
  // Aisha works in Abu Dhabi and Dubai and starts in Abu Dhabi: the list follows the branch picked, as every sales list does
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' }); await settle(page)
  await expect(rows(page).filter({ hasText: dn1 })).toHaveCount(1)
  await rows(page).filter({ hasText: dn1 }).click()
  await expect(panel(page).getByTestId('dn-left-0')).toHaveText('3')
  await shot(page, 'dn-06-sales')
  await ctx.close()
  ctx = await browser.newContext(); page = await ctx.newPage()
  const asked: string[] = []; page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/delivery-notes')) asked.push(r.url()) })
  await signIn(page, 'mariam'); await page.goto('/#/sales/delivery-notes'); await settle(page)
  await expect(page.getByTestId('dn-tabs')).toHaveCount(0)
  expect(asked).toEqual([])
  await shot(page, 'dn-07-hr-no-access')
  await ctx.close()
})

for (const [name, dev] of [['iphone', IPHONE], ['android', ANDROID]] as const) test(`${name} size: the list and a note fit the screen`, async ({ browser }) => {
  const ctx = await browser.newContext({ ...dev, timezoneId: 'Asia/Dubai', baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await signIn(page, 'layla'); await page.goto('/#/sales/delivery-notes'); await settle(page)
  await expect(rows(page).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await shot(page, `dn-08-${name}-list`)
  await rows(page).first().click()
  // a phone card opens its More first on a tap; tap the note number to open it
  if (!(await panel(page).isVisible().catch(() => false))) await rows(page).first().locator('td').first().click()
  await expect(panel(page)).toBeVisible()
  await shot(page, `dn-09-${name}-panel`)
  await ctx.close()
})

test('Arabic: the list and the panel read in Arabic, right to left', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill('layla@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.goto('/#/sales/delivery-notes'); await settle(page)
  await expect(page.getByRole('heading', { name: 'إذونات التسليم' })).toBeVisible()
  await rows(page).first().click()
  await expect(panel(page)).toContainText('المتبقي للتسليم')
  await shot(page, 'dn-10-arabic')
  await page.keyboard.press('Escape')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
