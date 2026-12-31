import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { post, ready, signIn, uniq, type Row } from './acceptance-helpers'

/* 31 Dec, the customer's feedback: no profitability on the Sales Register in Report Explorer, which hid the report's own
   buttons. Sales Profitability stands in the Explorer's bar on every sales report and opens the profit there, for the same
   dates and customer. Desktop and phone, as each role. Screenshots to ACC_SHOTS. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 120_000 })
const WH = 'WH-DXB-MAIN', n = uniq(), SKU = `XPR-${n}`, PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }, SHOTS = process.env.ACC_SHOTS
let cust: Row, inv: Row, other: Row, inv2: Row
const REG = 'lib-selling-sales-register-all-documents'
const btn = (page: Page) => page.getByTestId('sales-profit')
const xp = async (page: Page, id: string) => { await page.goto('about:blank'); await page.goto(`/#/reports/report-explorer/${id}`); await ready(page); await expect(page.getByTestId('xp-title')).toBeVisible() }
const pic = async (page: Page, name: string) => {
  if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/desktop-${name}.png` }) }
  await page.setViewportSize(PHONE); await page.waitForTimeout(400)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name}: wider than the phone`).toBeLessThanOrEqual(0)
  if (await btn(page).count()) { const b = (await btn(page).boundingBox())!; expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(390) }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-${name}.png` })
  await page.setViewportSize(DESK)
}
test.beforeEach(() => forgetBranches())

test('set up: two customers invoiced', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { brand: 'Generic', sku: SKU, name: 'Hinge', uom: 'PCS', salePrice: '100' })
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: SKU, qty: 50, unitCost: '60' }] })
  const sell = async (name: string, qty: number) => {
    const c = await post(page, '/customers', { name: `${name} ${n}`, phone: '+971501112244', city: 'Dubai', creditDays: 30, creditLimit: '50000' })
    let o = await post(page, '/sales-orders', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines: [{ sku: SKU, qty, unitPrice: '100' }] }); if (o.status === 'draft') o = await post(page, `/sales-orders/${o.id}/confirm`)
    await post(page, `/sales-orders/${o.id}/deliver`); return [c, await post(page, `/sales-orders/${o.id}/invoice`)] as const
  }
  ;[cust, inv] = await sell('Explorer Trading', 5); [other, inv2] = await sell('Second Trading', 1)
})

test('owner: the Sales Register in Report Explorer leads to its profit on the same page, and Back returns', async ({ page }) => {
  await signIn(page, 'layla'); await xp(page, REG)
  await expect(btn(page)).toHaveCount(1); await expect(btn(page)).toBeVisible(); await expect(page.getByTestId('xp-own')).toContainText('Sales Profitability')
  await pic(page, '01-register-in-explorer')
  await page.getByTestId('reg-tab-all').click(); await expect(btn(page)).toBeVisible(); await page.getByTestId('reg-tab-main').click()
  const from = await page.getByTestId('reg-from').inputValue(), to = await page.getByTestId('reg-to').inputValue()
  await page.getByTestId('reg-party').selectOption(cust.id); await btn(page).click()
  await expect(page).toHaveURL(/report-explorer\/mis-invoice$/)
  const body = page.getByTestId('mis-body-invoice'); await expect(body).toContainText(inv.docNo); await expect(body).not.toContainText(inv2.docNo)
  await expect(page.getByTestId('mis-from')).toHaveValue(from); await expect(page.getByTestId('mis-to')).toHaveValue(to)
  await expect(btn(page)).toHaveCount(0); await expect(page.getByTestId('xp-mis-invoice')).toHaveAttribute('aria-selected', 'true')
  await pic(page, '02-profit-of-one-customer')
  await page.goBack(); await expect(page.getByTestId('sales-register')).toBeVisible(); await expect(btn(page)).toBeVisible()
  // chosen from the folders instead, the profit report opens on everyone
  if (!await page.getByTestId('xp-mis-invoice').isVisible()) await page.getByTestId('xp-folder-profit').click()
  await page.getByTestId('xp-mis-invoice').click(); await expect(page.getByTestId('mis-body-invoice')).toContainText(inv2.docNo)
})

test('owner: the other sales reports have it too; a list of what customers owe and the Purchase Register do not', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [id, view] of [['lib-accounts-sales-register', 'invoice'], ['lib-selling-item-wise', 'item'], ['lib-selling-customer-wise', 'customer'], ['lib-selling-brand-wise', 'brand'], ['lib-selling-salesman-reports', 'salesman']] as const) {
    await xp(page, id); await expect(btn(page)).toBeVisible(); await pic(page, `03-${id.replace(/^lib-(selling|accounts)-/, '')}`)
    await btn(page).click(); await expect(page.getByTestId(`mis-body-${view}`)).toBeVisible()
  }
  for (const id of ['lib-accounts-overdue-invoices', 'lib-accounts-purchase-register-with-discounts-and-returns', 'lib-accounts-purchase-register']) { await xp(page, id); await expect(page.getByTestId('xp-sheet').locator('table').first()).toBeVisible(); await expect(btn(page)).toHaveCount(0) }
})

test('owner: taking Profitability off your own menu does not take the button away', async ({ page }) => {
  await signIn(page, 'layla')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.hiddenPages = ['reports:profitability']; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await page.goto('about:blank'); await page.goto('/#/sales/register'); await ready(page); await expect(btn(page)).toBeVisible(); await pic(page, '04-register-screen')
  await btn(page).click(); await expect(page.getByTestId('mis-body-invoice')).toBeVisible()
  await xp(page, REG); await expect(btn(page)).toBeVisible()
})

for (const [who, sees] of [['arjun', true], ['aisha', false], ['yousuf', false]] as const) test(`${who}: the button ${sees ? 'shows' : 'does not show'} in Report Explorer`, async ({ page }) => {
  await signIn(page, who); await xp(page, REG); await expect(page.getByTestId('reg-table')).toBeVisible()
  await expect(btn(page)).toHaveCount(sees ? 1 : 0); await pic(page, `05-${who}`)
  if (sees) { await btn(page).click(); await expect(page.getByTestId('mis-body-invoice')).toContainText(inv.docNo) }
})

test('Arabic', async ({ page }) => {
  await signIn(page, 'layla')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await xp(page, REG); await expect(btn(page)).toContainText('ربحية المبيعات'); await pic(page, '06-arabic')
})
