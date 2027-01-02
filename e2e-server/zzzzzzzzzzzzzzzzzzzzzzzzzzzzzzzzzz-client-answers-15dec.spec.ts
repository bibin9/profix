import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* Client answers of 15 Dec, built (16 Dec feedback 2.2, 2.3, 2.4, 3.3; 15 Dec 3.1, 4.2, 4.8, 4.9).
   - Receive goods and Deliver open a review popup filled from the order; the document posts from the popup (2.2).
   - Only an Admin (the Owner, or a role with every right) edits a received order or changes the receipt cost (2.3).
   - An import is billed before it arrives: the bill goes to Goods in Transit and the Stock in Transit report shows it;
     the receipt clears it. A posted receipt offers Add landed cost (2.4).
   - Tax codes read VAT 5%, VAT 0%, VAT-RCM IMPORT, UNREG (3.3); quotation lines carry a tax code (15 Dec 4.2).
   As the Owner, Finance, the Sharjah storekeeper and Sales, at Dubai and Sharjah. Makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async <T = Row,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
const openPanel = async (page: Page, spec: object, hash: string) => {
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}${hash}`)
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await expect(drawer(page)).toBeVisible()
}
const review = (page: Page) => page.getByTestId('grn-review')

let local: { id: string; docNo: string }
let imp: { id: string; docNo: string }
let so: { id: string; docNo: string }

test('owner: tax codes read VAT 5%, VAT 0%, VAT-RCM IMPORT and UNREG (3.3)', async ({ page }) => {
  await signIn(page, 'layla')
  const codes = await api<Row[]>(page, 'GET', '/tax-codes')
  const name = (c: string) => codes.find(x => x.code === c)?.name
  expect([name('SR'), name('ZR'), name('RC'), name('UNREG')]).toEqual(['VAT 5%', 'VAT 0%', 'VAT-RCM IMPORT', 'UNREG'])
  // a local supplier's order line offers the new names, VAT 5% first by default
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption({ value: 's2' })
  await addItem(page, 'MCB-32')
  await expect(page.getByTestId('tax-MCB-32')).toHaveValue('SR')
  const choices = await page.getByTestId('tax-MCB-32').locator('option').allInnerTexts()
  expect(choices).toEqual(expect.arrayContaining(['VAT 5%', 'VAT 0%', 'UNREG']))
  expect(choices).not.toContain('VAT-RCM IMPORT')
  await shot(page, '01-owner-po-local-tax-names')
  await page.keyboard.press('Escape')
})

test('storekeeper (Sharjah): Receive goods opens a review filled from the order; part of it is posted from the popup; no cost box, no Edit order (2.2, 2.3)', async ({ page }) => {
  await signIn(page, 'layla')
  local = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: '10', unitPrice: '10' }] })
  await api(page, 'POST', `/purchase-orders/${local.id}/confirm`)
  await signIn(page, 'yousuf')
  await openPanel(page, { kind: 'po', id: local.id }, '#/procurement/orders')
  await drawer(page).getByTestId('po-receive').click()
  await expect(review(page)).toBeVisible()
  await expect(review(page).getByTestId('review-row-MCB-32')).toContainText('10')
  await expect(page.getByTestId('review-qty-MCB-32')).toHaveValue('10')
  await expect(page.getByTestId('review-cost-MCB-32')).toHaveCount(0) // not an Admin: the order's cost, not a box
  await page.getByTestId('review-qty-MCB-32').fill('4')
  await expect(page.getByTestId('review-total')).toContainText('40.00')
  await page.getByTestId('review-dn').fill('DN-SHJ-77')
  await shot(page, '02-storekeeper-grn-review-part')
  // Cancel leaves the order as it was
  await page.getByTestId('review-back').click()
  await expect(review(page)).toHaveCount(0)
  expect((await api(page, 'GET', `/purchase-orders/${local.id}`)).lines[0].received).toMatch(/^0/)
  await drawer(page).getByTestId('po-receive').click()
  await page.getByTestId('review-qty-MCB-32').fill('4')
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/received|Goods/i)
  await expect(review(page)).toHaveCount(0)
  expect(Number((await api(page, 'GET', `/purchase-orders/${local.id}`)).lines[0].received)).toBe(4)
  // the rest is still due: Receive goods stays; Edit order is for an Admin only
  await expect(drawer(page).getByTestId('po-receive')).toBeVisible()
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await shot(page, '03-storekeeper-po-part-received-no-edit')
  // the server refuses a cost from a non-Admin too
  const r = await page.request.post(`/api/purchase-orders/${local.id}/receive`, { data: { lines: [{ lineNo: 1, qty: '1', unitCost: '12' }] } })
  expect(r.status(), await r.text()).toBe(403)
  expect(await r.text()).toMatch(/only an Admin can change the cost/)
})

test('finance: a received order shows no Edit order; the server refuses the change (2.3)', async ({ page }) => {
  await signIn(page, 'arjun')
  await openPanel(page, { kind: 'po', id: local.id }, '#/procurement/orders')
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await shot(page, '04-finance-po-received-no-edit')
  const po = await api(page, 'GET', `/purchase-orders/${local.id}`)
  const r = await page.request.post(`/api/purchase-orders/${local.id}/amend`, { data: { supplierId: 's2', wh: 'WH-SHJ', version: po.version, lines: [{ sku: 'MCB-32', qty: '12', unitPrice: '10' }] } })
  expect(r.status()).toBe(403)
  expect(await r.text()).toMatch(/only an Admin/)
})

test('owner (Admin): Edit order shows on a received order; the receipt review has a cost box; the rest comes in at 12 (2.3)', async ({ page }) => {
  await signIn(page, 'layla')
  await openPanel(page, { kind: 'po', id: local.id }, '#/procurement/orders')
  await expect(drawer(page).getByTestId('po-amend')).toBeVisible()
  await drawer(page).getByTestId('po-receive').click()
  await expect(page.getByTestId('review-cost-MCB-32')).toBeVisible()
  await expect(page.getByTestId('review-cost-note')).toBeVisible()
  await expect(page.getByTestId('review-qty-MCB-32')).toHaveValue('6')
  await page.getByTestId('review-cost-MCB-32').fill('12')
  await expect(page.getByTestId('review-total')).toContainText('72.00')
  await shot(page, '05-owner-grn-review-cost-box')
  await page.getByTestId('review-post').click()
  await expect(review(page)).toHaveCount(0)
  // fully received: Receive goods is gone; Record supplier bill is the next step
  await expect(drawer(page).getByTestId('po-receive')).toHaveCount(0)
  await expect(drawer(page).getByTestId('po-bill')).toBeVisible()
  await shot(page, '06-owner-po-received-next-bill')
})

test('owner: a posted goods receipt offers Add landed cost, which opens over it (2.4)', async ({ page }) => {
  await signIn(page, 'layla')
  const grns = await api<Row[]>(page, 'GET', '/goods-receipts')
  const g = grns.find(x => x.poId === local.id)!
  await openPanel(page, { kind: 'grn', id: g.id }, '#/procurement/receipts')
  await expect(drawer(page).getByTestId('grn-landed-cost')).toBeVisible()
  await shot(page, '07-owner-grn-add-landed-cost')
  await drawer(page).getByTestId('grn-landed-cost').click()
  await expect(drawer(page)).toContainText(g.docNo)
  await shot(page, '08-owner-landed-cost-from-grn')
  await page.keyboard.press('Escape')
})

test('finance: an import is billed before it arrives; the bill goes to Goods in Transit and the report shows it (2.4)', async ({ page }) => {
  await signIn(page, 'layla')
  imp = await api(page, 'POST', '/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: '10', unitPrice: '20' }] })
  await api(page, 'POST', `/purchase-orders/${imp.id}/confirm`)
  await signIn(page, 'arjun')
  await openPanel(page, { kind: 'po', id: imp.id }, '#/procurement/orders')
  // nothing received, yet Record supplier bill is offered for the import
  await expect(drawer(page).getByTestId('po-bill')).toBeVisible()
  await shot(page, '09-finance-import-po-bill-before-arrival')
  await drawer(page).getByTestId('po-bill').click()
  await expect(page.getByTestId('bill-po-ahead-LED-18')).toBeVisible()
  await expect(page.getByTestId('bill-po-qty-LED-18')).toHaveValue('10')
  await page.getByTestId('bill-ref').fill(`BW-${Date.now() % 100000}`)
  await shot(page, '10-finance-bill-import-goods-in-transit')
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill|bill/)
  const po = await api(page, 'GET', `/purchase-orders/${imp.id}`)
  expect(Number(po.lines[0].transitQty)).toBe(10)
  // the Stock in Transit report lists it as billed, not received
  await page.goto('/#/reports/in-transit')
  await expect(page.getByTestId(`transit-po-${imp.docNo}`)).toBeVisible()
  await expect(page.locator('main')).toContainText('Billed, not received')
  await shot(page, '11-finance-in-transit-report-import')
})

test('owner: receiving the import clears it from Goods in Transit; the review says it comes in at the billed cost (2.4)', async ({ page }) => {
  await signIn(page, 'layla')
  await openPanel(page, { kind: 'po', id: imp.id }, '#/procurement/orders')
  await drawer(page).getByTestId('po-receive').click()
  await expect(page.getByTestId('review-transit-LED-18')).toBeVisible()
  await shot(page, '12-owner-import-receipt-review-transit')
  await page.getByTestId('review-post').click()
  await expect(review(page)).toHaveCount(0)
  expect(Number((await api(page, 'GET', `/purchase-orders/${imp.id}`)).lines[0].transitQty)).toBe(0)
  // fully received and billed: no Receive goods, no Record supplier bill
  await expect(drawer(page).getByTestId('po-receive')).toHaveCount(0)
  await expect(drawer(page).getByTestId('po-bill')).toHaveCount(0)
  await page.goto('/#/reports/in-transit')
  await expect(page.getByTestId(`transit-po-${imp.docNo}`)).toHaveCount(0)
  await shot(page, '13-owner-in-transit-cleared')
})

test('storekeeper (Sharjah): the delivery note opens a review filled from the order; part is posted from the popup (2.2)', async ({ page }) => {
  await signIn(page, 'layla')
  so = await api(page, 'POST', '/sales-orders', { customerId: 'c2', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: '6', unitPrice: '25' }] })
  await api(page, 'POST', `/sales-orders/${so.id}/confirm`)
  await signIn(page, 'yousuf')
  await openPanel(page, { kind: 'so', id: so.id }, '#/sales/orders')
  await drawer(page).getByTestId('so-send-dn').click()
  await expect(page.getByTestId('dn-review')).toBeVisible()
  await expect(page.getByTestId('review-qty-MCB-32')).toHaveValue('6')
  await expect(page.getByTestId('review-cost-MCB-32')).toHaveCount(0)
  await page.getByTestId('review-qty-MCB-32').fill('2')
  await shot(page, '14-storekeeper-dn-review-part')
  await page.getByTestId('review-post').click()
  await expect(page.getByTestId('dn-review')).toHaveCount(0)
  const s = await api(page, 'GET', `/sales-orders/${so.id}`)
  expect(Number(s.lines[0].delivered)).toBe(2)
  await expect(drawer(page).getByTestId('so-send-dn')).toBeVisible() // 4 still to go
  await shot(page, '15-storekeeper-so-part-delivered')
})

test('owner: Deliver and invoice opens the same review; the rest goes out with its invoice; the buttons go (2.2)', async ({ page }) => {
  await signIn(page, 'layla')
  await openPanel(page, { kind: 'so', id: so.id }, '#/sales/orders')
  await drawer(page).getByTestId('so-deliver').click()
  await expect(page.getByTestId('dn-review')).toBeVisible()
  await expect(page.getByTestId('review-qty-MCB-32')).toHaveValue('4')
  await shot(page, '16-owner-deliver-invoice-review')
  await page.getByTestId('review-post').click()
  await expect(page.getByTestId('dn-review')).toHaveCount(0)
  await expect(drawer(page).getByTestId('so-deliver')).toHaveCount(0)
  await expect(drawer(page).getByTestId('so-send-dn')).toHaveCount(0)
  await shot(page, '17-owner-so-delivered-invoiced')
})

test('sales: a quotation line carries a tax code, kept and shown on the quotation (15 Dec 4.2)', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ value: 'c2' })
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('3')
  await expect(page.getByTestId('tax-LED-12')).toHaveValue('SR')
  await page.getByTestId('tax-LED-12').selectOption('ZR')
  await shot(page, '18-sales-quote-new-tax-code')
  await page.getByTestId('qn-save').click()
  await page.getByTestId('quote-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Quotation QT-\S+ submitted/)
  await expect(page.getByTestId('quote-tax-LED-12')).toHaveText('VAT 0%')
  await shot(page, '19-sales-quote-tax-code-shown')
})
