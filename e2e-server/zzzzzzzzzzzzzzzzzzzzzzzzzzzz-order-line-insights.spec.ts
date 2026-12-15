import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 15 Dec (compared with Business Central's sales order lines). Added, nothing removed:
   - Sales order view: To deliver per line; Margin % per line and the order's margin beside the totals, for Owner, Finance
     and Branch Manager only; an item with no cost says "No cost", never 100%.
   - New sales order (and the direct invoice form): a margin flag per line for those roles, and the order's margin under
     the totals; the stock flag also says what other open orders hold there and what is coming in on purchase orders.
   - Purchase order view: Billed per line, with what was received and is still to bill; not shown to the warehouse. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
type Row = Record<string, any>
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const drawer = (page: Page) => page.locator('.drawer').last()
const pickBranch = async (page: Page, branch?: string) => {
  const b = page.getByRole('combobox', { name: 'Branch' })
  await expect(page.locator('main h1')).toBeVisible()
  if (branch && await b.count() && await b.locator('option', { hasText: branch }).count()) await b.selectOption({ label: branch })
}
const openDoc = async (page: Page, list: string, docNo: string, branch: string) => {
  await page.goto(list)
  await pickBranch(page, branch)
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(docNo)
}
const openFlag = async (page: Page, sku: string, flag: string) => {
  const f = page.getByTestId(flag)
  if (!(await f.evaluate(e => getComputedStyle(e.closest('.lflag-wrap') ?? e).visibility !== 'hidden').catch(() => false))) {
    const m = page.getByTestId(`line-flags-${sku}-more`); if (await m.isVisible().catch(() => false) && (await m.getAttribute('aria-expanded')) !== 'true') await m.click()
  }
  await f.click()
}

let so: { id: string; docNo: string }
let po: { id: string; docNo: string }
test.afterAll(() => forgetBranches())

test('Owner: the order shows To deliver after a part delivery, Margin % per line and the order margin; an item with no cost says No cost', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { brand: 'Generic', sku: 'FREE-SAMPLE', name: 'Sample swatch card', uom: 'PCS', salePrice: '5' })
  const r = await post(page, '/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '60' }, { sku: 'MCB-32', qty: 4, unitPrice: '45' }, { sku: 'FREE-SAMPLE', qty: 2, unitPrice: '5' }] })
  so = (r.so ?? r) as { id: string; docNo: string }
  if ((r.so ?? r).status === 'draft') await post(page, `/sales-orders/${so.id}/confirm`, {})
  await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: '6' }] })
  await openDoc(page, '/#/sales/orders', so.docNo, 'Dubai')
  const dr = drawer(page)
  await expect(dr.getByRole('columnheader', { name: 'To deliver' })).toBeVisible()
  await expect(page.getByTestId('so-to-deliver-LED-12')).toHaveText('4')
  await expect(page.getByTestId('so-to-deliver-MCB-32')).toHaveText('4')
  await expect(dr.getByRole('columnheader', { name: 'Margin %' })).toBeVisible()
  await expect(page.getByTestId('so-margin-LED-12')).toHaveText(/^-?\d+\.\d%$/)
  await expect(page.getByTestId('so-margin-FREE-SAMPLE')).toHaveText('No cost')
  await expect(page.getByTestId('so-order-margin')).toContainText(/Margin -?\d+\.\d%/)
  await expect(page.getByTestId('so-order-margin')).toContainText('1 without cost left out')
  // what was there before is still there
  for (const h of ['Ordered', 'Delivered', 'Invoiced', 'Unit price', 'Line total']) await expect(dr.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
  await shot(page, 'oli-01-owner-so-view-to-deliver-and-margin')
})

test('Finance sees the same margin; Sales sees To deliver but no margin, and never asks for cost', async ({ page }) => {
  await signIn(page, 'arjun')
  await openDoc(page, '/#/sales/orders', so.docNo, 'Dubai')
  await expect(page.getByTestId('so-margin-LED-12')).toHaveText(/%$/)
  await expect(page.getByTestId('so-order-margin')).toBeVisible()
  await shot(page, 'oli-02-finance-so-view-margin')
  await signIn(page, 'aisha')
  const asked: string[] = []
  page.on('request', q => { if (q.url().includes('/api/line-costs')) asked.push(q.url()) })
  await openDoc(page, '/#/sales/orders', so.docNo, 'Dubai')
  await expect(page.getByTestId('so-to-deliver-LED-12')).toHaveText('4')
  await expect(drawer(page).getByRole('columnheader', { name: 'Margin %' })).toHaveCount(0)
  await expect(page.getByTestId('so-order-margin')).toHaveCount(0)
  expect(asked).toEqual([])
  expect((await page.request.get('/api/line-costs?skus=LED-12')).status()).toBe(403)
  await shot(page, 'oli-03-sales-so-view-no-margin')
})

test('New sales order: Owner sees a margin flag per line and the order margin; the stock flag says what other orders hold and what is coming on POs', async ({ page }) => {
  await signIn(page, 'layla')
  const p = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 30, unitPrice: 20 }] })
  await post(page, `/purchase-orders/${p.id}/confirm`, {})
  await page.goto('/#/sales/orders')
  await pickBranch(page, 'Dubai')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('qty-LED-12').fill('3')
  await expect(page.getByTestId('margin-flag-LED-12')).toContainText(/Margin -?\d+\.\d%/)
  await expect(page.getByTestId('so-form-margin')).toContainText(/Margin -?\d+\.\d%/)
  await openFlag(page, 'LED-12', 'avail-LED-12')
  await expect(page.getByTestId('held-LED-12')).toContainText(/held for open sales orders/i)
  await expect(page.getByTestId('coming-LED-12')).toContainText(p.docNo)
  await shot(page, 'oli-04-owner-new-so-stock-flag-held-and-coming')
  await openFlag(page, 'LED-12', 'margin-flag-LED-12')
  await expect(page.getByTestId('margin-LED-12')).toContainText('Cost')
  await shot(page, 'oli-05-owner-new-so-margin-flag')
  // a discount lowers the margin shown
  const before = await page.getByTestId('so-form-margin').innerText()
  await page.getByTestId('so-discount').fill('20')
  await expect(page.getByTestId('so-form-margin')).not.toHaveText(before)
  await page.getByRole('button', { name: 'Cancel' }).last().click()
  const leave = page.getByRole('button', { name: /Discard|Leave|Yes/ }).last()
  if (await leave.isVisible().catch(() => false)) await leave.click()
})

test('New sales order as Sales: held and coming show, no margin flag or order margin', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await pickBranch(page, 'Dubai')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await openFlag(page, 'LED-12', 'avail-LED-12')
  await expect(page.getByTestId('held-LED-12')).toBeVisible()
  await expect(page.getByTestId('coming-LED-12')).toContainText(/coming (in )?on purchase orders/i)
  await expect(page.getByTestId('coming-LED-12')).not.toContainText('PO-')
  await expect(page.getByTestId('margin-flag-LED-12')).toHaveCount(0)
  await expect(page.getByTestId('so-form-margin')).toHaveCount(0)
  await shot(page, 'oli-06-sales-new-so-no-margin')
})

test('Purchase order: Billed per line with what is still to bill; Finance sees it, the Sharjah warehouse does not', async ({ page }) => {
  await signIn(page, 'layla')
  po = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: 5 }, { sku: 'LED-12', qty: 4, unitPrice: 20 }] }) as { id: string; docNo: string }
  await post(page, `/purchase-orders/${po.id}/confirm`, {})
  await post(page, `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: '6' }] })
  await post(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `OLI-${Date.now() % 100000}`, poId: po.id, lines: [{ poLineNo: 1, qty: '4' }] })
  await openDoc(page, '/#/procurement/orders', po.docNo, 'Sharjah')
  const dr = drawer(page)
  await expect(dr.getByRole('columnheader', { name: 'Billed' })).toBeVisible()
  await expect(page.getByTestId('po-billed-MCB-32')).toContainText('4')
  await expect(page.getByTestId('po-billed-MCB-32')).toContainText('2 to bill')
  await expect(page.getByTestId('po-billed-LED-12')).toHaveText('0')
  for (const h of ['Ordered', 'Received', 'Remaining', 'Unit cost', 'Line value']) await expect(dr.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
  await shot(page, 'oli-07-owner-po-view-billed')
  await signIn(page, 'arjun')
  await openDoc(page, '/#/procurement/orders', po.docNo, 'Sharjah')
  await expect(page.getByTestId('po-billed-MCB-32')).toContainText('2 to bill')
  await shot(page, 'oli-08-finance-po-view-billed')
  await signIn(page, 'yousuf')
  await openDoc(page, '/#/procurement/orders', po.docNo, 'Sharjah')
  await expect(drawer(page).getByRole('columnheader', { name: 'Billed' })).toHaveCount(0)
  await expect(drawer(page).getByRole('columnheader', { name: 'Remaining' })).toBeVisible()
  await shot(page, 'oli-09-warehouse-po-view-no-billed')
})

test('On a phone the order keeps To deliver and margin readable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  so ??= ((await (await page.request.get('/api/sales-orders')).json()) as Row[]).filter(o => o.customerId === 'c2').sort((a, b) => b.docNo.localeCompare(a.docNo))[0] as { id: string; docNo: string }
  await openDoc(page, '/#/sales/orders', so.docNo, 'Dubai')
  await expect(page.getByTestId('so-to-deliver-LED-12')).toBeVisible()
  await page.getByTestId('so-margin-LED-12').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('so-margin-LED-12')).toBeVisible()
  await shot(page, 'oli-10-phone-so-view')
})
