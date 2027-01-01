import { summaryView } from './register-view.ts'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { get, post, ready, signIn, uniq, type Row } from './acceptance-helpers'

/* 30 Dec, the user's ask: the Sales Register opens on sales invoices and returns, the Purchase Register on bills and returns,
   with a small All button below for every document; and Sales Profitability opens from the register and the sales reports.
   Desktop and phone, as each role. Screenshots to ACC_SHOTS. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 120_000 })
const WH = 'WH-DXB-MAIN', n = uniq(), SKU = `RV-${n}`, SERV = `RVS-${n}`, PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const SHOTS = process.env.ACC_SHOTS
let cust: Row, other: Row, inv: Row, crn: Row, so: Row, bill: Row, prn: Row, po: Row
const pic = async (page: Page, name: string) => {
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/desktop-${name}.png` }) }
  await page.setViewportSize(PHONE); await page.waitForTimeout(300)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name}: wider than the phone`).toBeLessThanOrEqual(0)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-${name}.png` })
  await page.setViewportSize(DESK)
}
const at = async (page: Page, where: string) => { await page.goto('about:blank'); await page.goto(`/#/${where}`); await ready(page) }
const table = (page: Page) => page.getByTestId('reg-table')
const pills = (page: Page, side: string) => page.getByTestId(`${side}-reg-tabs`).getByRole('tab').allInnerTexts()
const num = (s: string) => Number(s.replace(/[^0-9.-]/g, ''))
test.beforeEach(() => forgetBranches())

test('set up: 10 sold and part returned, an order not invoiced, a service, 20 bought and part returned', async ({ page }) => {
  await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: `Opening View Trading ${n}`, phone: '+971501112244', city: 'Dubai', creditDays: 30, creditLimit: '50000' })
  other = await post(page, '/customers', { name: `Other Trading ${n}`, phone: '+971501112255', city: 'Dubai', creditDays: 30, creditLimit: '50000' })
  await post(page, '/items', { brand: 'Generic', sku: SKU, name: 'Bracket', uom: 'PCS', salePrice: '100' })
  await post(page, '/items', { brand: 'Generic', sku: SERV, name: 'Fitting', uom: 'PCS', kind: 'service', salePrice: '25' })
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: SKU, qty: 50, unitCost: '60' }] })
  const order = async (c: Row, lines: object[]) => { let o = await post(page, '/sales-orders', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines }); if (o.status === 'draft') o = await post(page, `/sales-orders/${o.id}/confirm`); return o }
  so = await order(cust, [{ sku: SKU, qty: 10, unitPrice: '100' }, { sku: SERV, qty: 1, unitPrice: '25' }])
  await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 6 }] }); inv = await post(page, `/sales-orders/${so.id}/invoice`)
  crn = await post(page, '/credit-notes', { customerId: cust.id, invoiceId: inv.id, wh: WH, reason: 'Surplus', lines: [{ sku: SKU, qty: 2, unitPrice: '100', returnQty: 2 }] })
  const o2 = await order(other, [{ sku: SKU, qty: 1, unitPrice: '90' }]); await post(page, `/sales-orders/${o2.id}/deliver`); await post(page, `/sales-orders/${o2.id}/invoice`)
  po = await post(page, '/purchase-orders', { supplierId: 's3', wh: WH, lines: [{ sku: SKU, qty: 20, unitPrice: '60' }] }); if (po.status === 'draft') po = await post(page, `/purchase-orders/${po.id}/confirm`)
  await post(page, `/purchase-orders/${po.id}/receive`, {})
  bill = await post(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `RV-${n}`, poId: po.id, lines: [{ poLineNo: 1, qty: 20 }] })
  prn = await post(page, '/purchase-returns', { poId: po.id, reason: 'Wrong size', lines: [{ lineNo: 1, qty: 3 }] })
})

test('owner: the Sales Register opens on invoices and returns; All lists the rest and each type; the menu opens the usual view again', async ({ page }) => {
  await signIn(page, 'layla'); await at(page, 'sales/register')
  await expect(page.getByTestId('reg-lines').last()).toContainText('RV-') // by line first (1 Jan)
  await summaryView(page); await expect(page.getByTestId('reg-tab-main')).toHaveAttribute('aria-selected', 'true')
  expect(await pills(page, 'sales')).toEqual(['Sales invoices and returns', 'All'])
  await expect(table(page)).toContainText(inv.docNo); await expect(table(page)).toContainText(crn.docNo)
  expect(await table(page).locator('tbody').getByTestId('reg-doc-link').allInnerTexts()).not.toContain(so.docNo)
  await page.getByTestId('reg-party').selectOption(cust.id)
  await expect.poll(async () => (await table(page).locator('tbody').getByTestId('reg-doc-link').allInnerTexts()).sort()).toEqual([crn.docNo, inv.docNo].sort())
  // the figures at the top are the invoice less the return
  const r = await get(page, `/registers/sales?from=2026-01-01&to=2030-01-01&partyId=${cust.id}&type=sales_invoice,credit_note`)
  const net = r.rows.reduce((a: number, x: Row) => a + Number(x.net), 0)
  expect(r.rows.length).toBe(2); expect(net).toBeCloseTo(Number(inv.subtotal) - 200, 2)
  expect(num(await page.getByTestId('reg-kpis').locator('.kpi').nth(1).locator('.kpi-value').innerText())).toBeCloseTo(net, 0)
  // All stands beside the first button, in the one slim line of the heading (1 Jan)
  const a = (await page.getByTestId('reg-tab-main').boundingBox())!, b = (await page.getByTestId('reg-tab-all').boundingBox())!
  expect(b.x).toBeGreaterThanOrEqual(a.x + a.width); expect(Math.abs(b.y - a.y)).toBeLessThan(4)
  await page.getByTestId('reg-party').selectOption(''); await pic(page, '01-sales-register-opens')
  await page.getByTestId('reg-lines').click(); await expect(page.getByTestId('reg-lines').last()).toContainText('RV-'); await pic(page, '02-sales-by-line'); await page.getByTestId('reg-summary').click()
  await page.getByTestId('reg-tab-all').click(); await expect(table(page)).toContainText(so.docNo)
  expect(await pills(page, 'sales')).toEqual(['Sales invoices and returns', 'All', 'Enquiries', 'Quotations', 'Sales orders', 'Delivery notes', 'Sales invoices', 'Sales returns / credit notes', 'Customer receipts', 'Customer advances'])
  await pic(page, '03-sales-all')
  for (const t of ['enquiry', 'quotation', 'sales_order', 'delivery_note', 'sales_invoice', 'credit_note', 'customer_receipt', 'customer_deposit']) { await page.getByTestId(`reg-tab-${t}`).click(); await expect(page.getByTestId('sales-register')).toHaveAttribute('data-tab', t); await expect(table(page)).toBeVisible() }
  // refresh keeps the type; the address without one opens the usual view, whatever was used last
  await page.reload(); await ready(page); await expect(page.getByTestId('sales-register')).toHaveAttribute('data-tab', 'customer_deposit')
  await page.evaluate(() => { location.hash = '#/sales/register' }); await expect(page.getByTestId('sales-register')).toHaveAttribute('data-tab', 'main')
  await at(page, 'sales/register'); await expect(page.getByTestId('sales-register')).toHaveAttribute('data-tab', 'main')
})

test('owner: the Purchase Register opens on bills and returns; All, each type and the old addresses still work', async ({ page }) => {
  await signIn(page, 'layla'); await at(page, 'procurement/register'); await summaryView(page)
  expect(await pills(page, 'purchase')).toEqual(['Purchase bills and returns', 'All'])
  await expect(page.getByTestId('sales-profit')).toHaveCount(0)
  await expect(table(page)).toContainText(bill.docNo); await expect(table(page)).toContainText(prn.docNo)
  expect((await table(page).locator('tbody').getByTestId('reg-doc-link').allInnerTexts())).not.toContain(po.docNo)
  await pic(page, '04-purchase-register-opens')
  await page.getByTestId('reg-tab-all').click(); await expect(table(page).getByText(po.docNo, { exact: true }).first()).toBeVisible(); await pic(page, '05-purchase-all')
  for (const t of ['material_request', 'rfq', 'purchase_order', 'goods_receipt', 'purchase_bill', 'purchase_return', 'landed_voucher', 'supplier_payment', 'supplier_advance']) { await page.getByTestId(`reg-tab-${t}`).click(); await expect(page.locator('.fs-page')).toHaveAttribute('data-tab', t) }
  for (const [old, tab] of [['procurement/grn-register', 'goods_receipt'], ['finance/purchase-register', 'purchase_bill']] as const) {
    await at(page, old); await expect(page.locator('.fs-page')).toHaveAttribute('data-tab', tab); await page.waitForTimeout(400); await expect(page.locator('.fs-page')).toHaveAttribute('data-tab', tab)
  }
  await at(page, 'procurement/register'); await expect(page.locator('.fs-page')).toHaveAttribute('data-tab', 'main')
})

test('owner: Sales Profitability splits four ways, and the other sales reports open it', async ({ page }) => {
  await signIn(page, 'layla'); await at(page, 'sales/register')
  const from = await page.getByTestId('reg-from').inputValue(), to = await page.getByTestId('reg-to').inputValue()
  // 31 Dec, the user's answer: the register shows the profit itself, so its button is gone; the other sales reports keep theirs
  await expect(page.getByTestId('sales-profit')).toHaveCount(0)
  await at(page, 'reports/profitability'); await page.getByTestId('mis-from').fill(from); await page.getByTestId('mis-to').fill(to); await page.getByTestId('mis-view-invoice').click()
  await expect(page.getByTestId('mis-body-invoice')).toBeVisible()
  // 6 delivered at 100 less 2 returned, and the service: sales 425, goods cost 4 at 60 = 240, profit 185
  const body = page.getByTestId('mis-body-invoice'); await expect(body).toContainText(inv.docNo)
  console.log('METRICS', (await page.getByTestId('mis-metrics').innerText()).replace(/\s+/g, ' '), 'INV', inv.subtotal)
  await pic(page, '06-profit-by-invoice')
  for (const v of ['item', 'customer', 'salesman']) { await page.getByTestId(`mis-view-${v}`).click(); await expect(page.getByTestId(`mis-body-${v}`)).toBeVisible(); await expect(page.getByTestId('mis-metrics')).toBeVisible(); await pic(page, `07-profit-by-${v}`) }
  for (const [r, v] of [['reports/sales-reports', 'invoice'], ['reports/sales-performance', 'salesman'], ['sales/salesman-reports', 'salesman']] as const) {
    await at(page, r); await expect(page.getByTestId('sales-profit')).toBeVisible(); await pic(page, `08-button-${r.split('/')[1]}`)
    await page.getByTestId('sales-profit').click(); await expect(page.getByTestId(`mis-body-${v}`)).toBeVisible()
  }
})

for (const [who, main, purchase] of [['arjun', true, true], ['aisha', true, false], ['yousuf', false, true]] as const) {
  test(`${who}: the register opens on what this role may see, and profit shows only with cost`, async ({ page }) => {
    await signIn(page, who); await at(page, 'sales/register'); await summaryView(page)
    await expect(page.getByTestId('sales-register')).toHaveAttribute('data-tab', main ? 'main' : 'all')
    await expect(page.getByTestId('reg-tab-main')).toHaveCount(main ? 1 : 0)
    await expect(table(page)).toBeVisible()
    await expect(page.getByTestId('sales-profit')).toHaveCount(0); await expect(page.getByTestId('reg-kpi-profit')).toHaveCount(who === 'arjun' ? 1 : 0)
    await pic(page, `09-${who}-sales-register`)
    if (purchase) { await at(page, 'procurement/register'); await expect(page.locator('.fs-page')).toHaveAttribute('data-tab', main ? 'main' : 'all'); await pic(page, `10-${who}-purchase-register`) }
  })
}

test('mariam (HR) has neither register; Arabic', async ({ page }) => {
  await signIn(page, 'mariam'); await at(page, 'sales/register'); await expect(page.getByTestId('sales-reg-tabs')).toHaveCount(0)
  await signIn(page, 'layla')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await at(page, 'sales/register'); await expect(page.getByTestId('reg-tab-main')).toHaveText('فواتير المبيعات والمرتجعات'); await summaryView(page); await expect(table(page)).toContainText('إجمالي الربح')
  await pic(page, '11-arabic')
})
