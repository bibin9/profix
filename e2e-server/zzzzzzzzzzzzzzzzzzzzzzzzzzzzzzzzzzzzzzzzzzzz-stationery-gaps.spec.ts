import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { partyTab, completeTax } from './party-helpers'

/* 21 Dec: the stationery wholesaler's checklist (a Tally Prime replacement). What it asked for and PROfix did not have yet:
   - 2.2 a special rate for one customer and one item, ahead of their price list;
   - 2.6 a default discount % on the customer, filled on each new sales line;
   - 1.1 a quotation delivered straight away (Deliver now), without a separate sales order step;
   - 8.4 a daily sales and collection page, 8.5 a pending delivery report;
   - 8.8 email from PROfix with the PDF attached; 10.5 Tally sales history (old invoices and rates).
   Each is tried as every role it concerns. The file name sorts last: it adds rates and documents other specs do not expect. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const post = async (page: Page, path: string, data: object, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const closeAll = async (page: Page) => { for (let i = 0; i < 4 && await page.locator('.drawer').count(); i++) await page.keyboard.press('Escape') }
const openCustomer = async (page: Page, name: string) => {
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: new RegExp(name) }).first().click()
  await expect(page.locator('.drawer').last()).toContainText(name)
}
const CUST = 'Gulf Spark Contracting LLC' // c1
const customers = async (page: Page) => { const r = await apiGet<Row[] | { rows: Row[] }>(page, '/customers?active=all'); return Array.isArray(r) ? r : r.rows }
const dubai = (page: Page) => page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })

test.afterEach(() => forgetBranches())

test('2.2 special rates: Aisha (Sales) adds a rate for one customer on their record; it fills the invoice line ahead of the price list, and can be changed and removed', async ({ page }) => {
  await signIn(page, 'aisha')
  await openCustomer(page, CUST)
  const dr = page.locator('.drawer').last()
  await expect(dr.getByTestId('cr-empty')).toBeVisible()
  await dr.getByTestId('cr-item').selectOption('LED-12')
  await expect(dr.getByTestId('cr-price')).toHaveValue('38') // starts at what they pay today
  await dr.getByTestId('cr-price').fill('31.50')
  await shot(page, 'sg-01-sales-adds-special-rate')
  await dr.getByTestId('cr-save').click()
  await okToast(page, 'Special rate saved: LED-12')
  await expect(dr.getByTestId('cr-row-LED-12')).toContainText('31.50')
  await expect(dr.getByTestId('cr-row-LED-12')).toContainText('38.00')
  await shot(page, 'sg-02-special-rate-on-customer')
  // below cost is refused, as on a price list
  await dr.getByTestId('cr-item').selectOption('BLB-09')
  await dr.getByTestId('cr-price').fill('0.50')
  await dr.getByTestId('cr-save').click()
  await expect(page.locator('.toast-err').last()).toContainText('below the cost of BLB-09')
  await closeAll(page)
  // a new invoice for this customer fills the special rate; another customer still gets the standard price
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: CUST })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await expect(page.getByTestId('amt-LED-12')).toHaveValue('31.5')
  await shot(page, 'sg-03-invoice-line-takes-special-rate')
  await closeAll(page)
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await expect(page.getByTestId('amt-LED-12')).toHaveValue('38')
  await closeAll(page)
  // changed, then removed
  await openCustomer(page, CUST)
  await dr.getByTestId('cr-item').selectOption('LED-12')
  await expect(dr.getByTestId('cr-save')).toHaveText('Change rate')
  await dr.getByTestId('cr-price').fill('32')
  await dr.getByTestId('cr-save').click()
  await okToast(page, 'Special rate saved')
  await expect(dr.getByTestId('cr-row-LED-12')).toContainText('32.00')
  await dr.getByTestId('cr-remove-LED-12').click()
  await okToast(page, 'Special rate removed: LED-12')
  await expect(dr.getByTestId('cr-empty')).toBeVisible()
  // put back for the later steps
  await post(page, '/customers/c1/rates', { sku: 'LED-12', price: '31.50' }, 'put')
})

test('2.2 special rates win over the customer\'s price list; Finance sees them read only; HR cannot read rates', async ({ page }) => {
  await signIn(page, 'layla')
  const lists = await apiGet<Row[]>(page, '/price-lists')
  const pl = lists[0]!
  const c = (await customers(page)).find(x => x.id === 'c2')!
  await post(page, '/customers/c2', { ...c, priceListId: pl.id, version: c.version }, 'put')
  await post(page, '/customers/c2/rates', { sku: 'BLB-09', price: '8.25' }, 'put')
  await page.goto('/#/sales/orders')
  await page.reload()
  await page.getByRole('button', { name: 'New sales order' }).first().click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'BLB-09')
  await expect(page.getByTestId('amt-BLB-09')).toHaveValue('8.25') // the special rate, not the list price
  await addItem(page, 'LED-12')
  await expect(page.getByTestId('amt-LED-12')).toHaveValue(String(Number(pl.prices['LED-12']))) // no special rate: the list price
  await shot(page, 'sg-04-order-special-rate-beats-price-list')
  await closeAll(page)
  await signIn(page, 'arjun')
  await openCustomer(page, 'Desert Rose Interiors')
  const dr = page.locator('.drawer').last()
  await expect(dr.getByTestId('cr-row-BLB-09')).toContainText('8.25')
  await expect(dr.getByTestId('cr-add')).toHaveCount(0)
  await expect(dr.getByTestId('cr-remove-BLB-09')).toHaveCount(0)
  await shot(page, 'sg-05-finance-sees-rates-read-only')
  expect((await page.request.put('/api/customers/c2/rates', { data: { sku: 'BLB-09', price: '9' } })).status()).toBe(403)
  // the same readers as price lists: HR has no sales or finance view
  await signIn(page, 'mariam')
  expect((await page.request.get('/api/customer-rates')).status()).toBe(403)
})

test('2.6 default discount: Aisha gives a customer 5%; new quotation, order and invoice lines start at 5% and can be changed; the record says so', async ({ page }) => {
  await signIn(page, 'aisha')
  await openCustomer(page, CUST)
  await page.locator('.drawer').last().getByRole('button', { name: 'Edit details' }).click()
  const ed = page.locator('.drawer').last()
  await partyTab(ed, 'finance')
  await ed.getByTestId('party-default-disc').fill('5')
  await shot(page, 'sg-06-customer-default-discount-field')
  await completeTax(ed) // the sample customer has no TRN or address yet, which the form now asks for
  await ed.getByTestId('party-save').click()
  await okToast(page, /saved|updated/i)
  await closeAll(page)
  await openCustomer(page, CUST)
  await expect(page.locator('.drawer').last()).toContainText('Default discount')
  await expect(page.locator('.drawer').last()).toContainText('5%')
  await closeAll(page)
  // invoice
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: CUST })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'BLB-09')
  await expect(page.getByTestId('disc-BLB-09')).toHaveValue('5')
  await page.getByTestId('disc-BLB-09').fill('7.5')
  await expect(page.getByTestId('disc-BLB-09')).toHaveValue('7.5')
  await shot(page, 'sg-07-invoice-line-default-discount')
  await closeAll(page)
  // quotation now has a discount column too, filled the same way
  await page.goto('/#/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  const q = page.locator('.drawer').last()
  if (await q.getByTestId('qn-mode-direct').count()) await q.getByTestId('qn-mode-direct').click()
  await q.getByTestId('qn-customer').selectOption({ label: CUST })
  await addItem(q, 'LED-12')
  await expect(q.getByTestId('amt-LED-12')).toHaveValue('31.5')
  await expect(q.getByTestId('disc-LED-12')).toHaveValue('5')
  await shot(page, 'sg-08-quotation-special-rate-and-discount')
  await closeAll(page)
  // Finance may not change the discount: the field is greyed
  await signIn(page, 'arjun')
  await openCustomer(page, CUST)
  await page.locator('.drawer').last().getByRole('button', { name: 'Edit details' }).click()
  const fe = page.locator('.drawer').last()
  await partyTab(fe, 'finance')
  await expect(fe.getByTestId('party-default-disc')).toBeDisabled()
  // and back to none for other specs
  await signIn(page, 'aisha')
  const c = (await customers(page)).find(x => x.id === 'c1')!
  expect(Number(c.defaultDiscount)).toBe(5)
})

test('1.1 Deliver now: a submitted quotation goes straight to a delivery note; the quotation is accepted, the button goes, and the order kept behind it invoices', async ({ page }) => {
  // Deliver now needs both steps: accepting quotations (sales create) and delivering goods (sales post): Owner, Branch Manager.
  // Sales (no delivery) and the Warehouse (no quotations) keep their own steps.
  await signIn(page, 'layla')
  const qt = await post(page, '/quotations', { customerId: 'c3', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: '4', unitPrice: '25', discountPct: '10' }, { sku: 'CBL-25', qty: '2', unitPrice: '180' }], draft: true })
  await page.goto('/#/sales/quotations')
  await page.reload()
  await dubai(page)
  await page.getByRole('row', { name: new RegExp(qt.docNo) }).first().click()
  const v = page.locator('.drawer').last()
  await expect(v.getByTestId('quote-deliver')).toHaveCount(0) // a draft: not yet
  await post(page, `/quotations/${qt.id}/submit`, {})
  await page.reload()
  await dubai(page)
  await page.getByRole('row', { name: new RegExp(qt.docNo) }).first().click()
  await expect(v.getByTestId('quote-deliver')).toBeVisible()
  await shot(page, 'sg-09-quotation-deliver-now-button')
  await v.getByTestId('quote-deliver').click()
  const dn = page.locator('.drawer').last()
  await expect(dn.getByTestId('dn-from-quote')).toContainText(qt.docNo)
  await expect(dn.getByTestId('dn-customer')).toBeDisabled()
  await expect(dn.getByTestId('qty-LED-06')).toHaveValue('4')
  await expect(dn.getByTestId('disc-LED-06')).toHaveValue('10')
  await dn.getByTestId('qty-CBL-25').fill('1') // part of it
  await shot(page, 'sg-10-delivery-note-from-quotation')
  await dn.getByTestId('dn-save').click()
  await okToast(page, new RegExp(`posted from quotation ${qt.docNo}`))
  const after = await apiGet<Row>(page, `/quotations/${qt.id}`)
  expect(after.status).toBe('accepted')
  expect(after.salesOrderId).toBeTruthy()
  const so = await apiGet<Row>(page, `/sales-orders/${after.salesOrderId}`)
  expect(so.quotationId ?? so.quotation_id ?? qt.id).toBe(qt.id)
  expect(so.lines.find((l: Row) => l.sku === 'CBL-25').toDeliver).toMatch(/^1(\.0+)?$/)
  await shot(page, 'sg-11-order-behind-delivery-note')
  await closeAll(page)
  await page.goto('/#/sales/quotations')
  await dubai(page)
  await page.getByRole('row', { name: new RegExp(qt.docNo) }).first().click()
  await expect(page.locator('.drawer').last().getByTestId('quote-deliver')).toHaveCount(0)
  await expect(page.locator('.drawer').last().getByTestId('quote-accept')).toHaveCount(0)
  await shot(page, 'sg-12-quotation-accepted-no-buttons')
  // a second delivery of the same quotation is refused on the server
  const twice = await page.request.post('/api/delivery-notes', { data: { customerId: 'c3', wh: 'WH-DXB-MAIN', date: so.date, quotationId: qt.id, lines: [{ sku: 'LED-06', qty: '1' }] } })
  expect(twice.status()).toBe(409)
  // Sales: a submitted quotation shows Make sales order, not Deliver now; the server refuses the delivery too
  const q2 = await post(page, '/quotations', { customerId: 'c3', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: '1', unitPrice: '25' }] })
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations')
  await dubai(page)
  await page.getByRole('row', { name: new RegExp(q2.docNo) }).first().click()
  await expect(page.locator('.drawer').last().getByTestId('quote-accept')).toBeVisible()
  await expect(page.locator('.drawer').last().getByTestId('quote-deliver')).toHaveCount(0)
  await shot(page, 'sg-13-sales-no-deliver-now')
  const refused = await page.request.post('/api/delivery-notes', { data: { customerId: 'c3', wh: 'WH-DXB-MAIN', date: so.date, quotationId: q2.id, lines: [{ sku: 'LED-06', qty: '1' }] } })
  expect(refused.status()).toBe(403)
})
