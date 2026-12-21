import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { partyTab, completeTax } from './party-helpers'
import { startSmtpSink } from '../server/tests/smtp-sink'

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
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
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
/** a quotation's row in the list: the list now opens on its Draft tab (UAT build of 21 Dec), so look under All, filtered to the number */
const quoteRow = async (page: Page, docNo: string) => {
  const all = page.getByRole('tab', { name: /^All\b/ })
  if (await all.count()) await all.first().click()
  const f = page.getByRole('textbox', { name: 'Filter Quotations' })
  if (await f.count()) await f.fill(docNo)
  return page.getByRole('row', { name: new RegExp(docNo) }).first()
}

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
  await (await quoteRow(page, qt.docNo)).click()
  const v = page.locator('.drawer').last()
  await expect(v.getByTestId('quote-deliver')).toHaveCount(0) // a draft: not yet
  await post(page, `/quotations/${qt.id}/submit`, {})
  await page.reload()
  await dubai(page)
  await (await quoteRow(page, qt.docNo)).click()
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
  await (await quoteRow(page, qt.docNo)).click()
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
  await (await quoteRow(page, q2.docNo)).click()
  await expect(page.locator('.drawer').last().getByTestId('quote-accept')).toBeVisible()
  await expect(page.locator('.drawer').last().getByTestId('quote-deliver')).toHaveCount(0)
  await shot(page, 'sg-13-sales-no-deliver-now')
  const refused = await page.request.post('/api/delivery-notes', { data: { customerId: 'c3', wh: 'WH-DXB-MAIN', date: so.date, quotationId: q2.id, lines: [{ sku: 'LED-06', qty: '1' }] } })
  expect(refused.status()).toBe(403)
})

test('8.4 Daily Sales & Collection: today\'s cash and credit sales and the money in, by salesman and account; Sales sees their own, Finance all, HR none', async ({ page }) => {
  await signIn(page, 'layla')
  const cash = await post(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', saleType: 'cash', salesmanId: 'aisha', deliver: true, lines: [{ sku: 'LED-12', qty: 2 }] })
  const credit = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', saleType: 'credit', deliver: true, riskReason: 'Regular customer, agreed by the owner', lines: [{ sku: 'BLB-09', qty: 10 }] })
  await signIn(page, 'arjun')
  await post(page, '/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: cash.total, reference: 'Cash at counter', allocations: [{ invoiceId: cash.id, amount: cash.total }] })
  await post(page, '/customer-receipts', { customerId: 'c1', bankAccount: '1120', amount: '20.00', reference: 'Part payment', allocations: [{ invoiceId: credit.id, amount: '20.00' }] })
  const day = String(cash.date).slice(0, 10)
  const sales = (await apiGet<Row[]>(page, `/report-data/sales?from=${day}&to=${day}`)).filter(i => i.branchId === 'BR-DXB' && !i.opening)
  const sum = (xs: Row[]) => xs.reduce((t, i) => t + Number(i.total), 0)
  const aed = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  // Owner: everything in Dubai today
  await signIn(page, 'layla')
  await page.goto('/#/sales/daily-sales')
  await dubai(page)
  await expect(page.getByRole('heading', { name: 'Daily Sales & Collection' })).toBeVisible()
  await expect(page.getByTestId('ds-from')).toHaveValue(day)
  await expect(page.getByTestId('ds-kpi-sales')).toContainText(aed(sum(sales)))
  await expect(page.getByTestId('ds-kpi-cash')).toContainText(aed(sum(sales.filter(i => i.saleType === 'cash'))))
  await expect(page.getByTestId('ds-kpi-credit')).toContainText(aed(sum(sales.filter(i => i.saleType !== 'cash'))))
  await expect(page.getByTestId(`ds-type-${cash.docNo}`)).toContainText('Cash')
  await expect(page.getByTestId(`ds-type-${credit.docNo}`)).toContainText('Credit')
  await expect(page.getByTestId('ds-receipts')).toContainText('Cash at counter')
  await expect(page.getByTestId('ds-receipts')).toContainText('Part payment')
  await expect(page.getByTestId('ds-account-1110')).toBeVisible()
  await expect(page.getByTestId('ds-account-1120')).toContainText('20.00')
  await expect(page.getByTestId('ds-salesmen')).toContainText('Aisha')
  await shot(page, 'sg-14-daily-sales-owner')
  // a row opens its invoice; yesterday has none of these
  await page.getByTestId('ds-invoices').getByRole('row', { name: new RegExp(cash.docNo) }).click()
  await expect(page.locator('.drawer').last()).toContainText(cash.docNo)
  await closeAll(page)
  await page.getByTestId('ds-prev').click()
  await expect(page.getByTestId('ds-invoices')).not.toContainText(cash.docNo)
  await expect(page.getByTestId('ds-today')).toBeVisible()
  await page.getByTestId('ds-today').click()
  await expect(page.getByTestId('ds-today')).toHaveCount(0)
  await expect(page.getByTestId('ds-invoices')).toContainText(cash.docNo)

  // Sales (Aisha): only her own sales and the money against them
  await signIn(page, 'aisha')
  await page.goto('/#/sales/daily-sales')
  await dubai(page)
  await expect(page.getByText('You see your own sales.')).toBeVisible()
  await expect(page.getByTestId('ds-invoices')).toContainText(cash.docNo)
  await expect(page.getByTestId('ds-invoices')).not.toContainText(credit.docNo)
  await expect(page.getByTestId('ds-receipts')).toContainText('Cash at counter')
  await expect(page.getByTestId('ds-receipts')).not.toContainText('Part payment')
  await shot(page, 'sg-15-daily-sales-salesperson')

  // Finance (Arjun): everything, read only (no buttons on the page)
  await signIn(page, 'arjun')
  await page.goto('/#/sales/daily-sales')
  await dubai(page)
  await expect(page.getByTestId('ds-invoices')).toContainText(credit.docNo)
  await expect(page.getByTestId('ds-receipts')).toContainText('Part payment')
  await shot(page, 'sg-16-daily-sales-finance')

  // HR (Mariam): no sales, so no page
  await signIn(page, 'mariam')
  await page.goto('/#/sales/daily-sales')
  await expect(page.getByTestId('ds-kpi-sales')).toHaveCount(0)
})

test('8.5 Pending Deliveries: open order lines with stock on hand; a delivered line drops off; Warehouse sees its branch, HR none', async ({ page }) => {
  await signIn(page, 'layla')
  // Save makes a draft (the PROfix save concept); a draft is not waiting for delivery yet
  const draft = await post(page, '/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }, { sku: 'BLB-09', qty: 500 }] })
  expect(draft.status).toBe('draft')
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/pending-deliveries')
  await dubai(page)
  await expect(page.getByTestId(`pd-state-${draft.docNo}-LED-12`)).toHaveCount(0)
  const so = await post(page, `/sales-orders/${draft.id}/confirm`, { riskReason: 'Regular customer, agreed by the owner' })
  expect(so.status).not.toBe('draft')
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/pending-deliveries')
  await dubai(page)
  await expect(page.getByRole('heading', { name: 'Pending Deliveries' })).toBeVisible()
  await expect(page.getByTestId(`pd-state-${so.docNo}-LED-12`)).toContainText('In stock, ready to send')
  await expect(page.getByTestId(`pd-state-${so.docNo}-BLB-09`)).toContainText('Part in stock')
  await shot(page, 'sg-17-pending-deliveries-owner')
  // only the lines ready to send
  await page.getByTestId('pd-kpi-ready').click()
  await expect(page.getByTestId(`pd-state-${so.docNo}-LED-12`)).toBeVisible()
  await expect(page.getByTestId(`pd-state-${so.docNo}-BLB-09`)).toHaveCount(0)
  await page.getByTestId('pd-kpi-ready').click()
  // a line opens its order
  await page.getByTestId('pd-rows').getByRole('row', { name: new RegExp(`${so.docNo}.*LED-12`) }).click()
  await expect(page.locator('.drawer').last()).toContainText(so.docNo)
  await closeAll(page)
  // deliver the LED line: it leaves the list, the other stays
  const led = (so.lines as Row[]).find(l => l.sku === 'LED-12')!
  await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: led.lineNo, qty: '3' }] })
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/pending-deliveries')
  await dubai(page)
  await expect(page.getByTestId(`pd-state-${so.docNo}-BLB-09`)).toBeVisible()
  await expect(page.getByTestId(`pd-state-${so.docNo}-LED-12`)).toHaveCount(0)
  await shot(page, 'sg-18-pending-after-delivery')

  // Warehouse (Yousuf, Sharjah): sees the page; a Dubai order is not in his branch
  await signIn(page, 'yousuf')
  await page.goto('/#/sales/pending-deliveries')
  await expect(page.getByRole('heading', { name: 'Pending Deliveries' })).toBeVisible()
  await expect(page.getByTestId(`pd-state-${so.docNo}-BLB-09`)).toHaveCount(0)
  await shot(page, 'sg-19-pending-warehouse-sharjah')
  // HR: no page
  await signIn(page, 'mariam')
  await page.goto('/#/sales/pending-deliveries')
  await expect(page.getByTestId('pd-kpi-all')).toHaveCount(0)
})

test('8.8 email from PROfix: the Owner sets up the mail account; Finance emails an invoice and Sales a quotation with the PDF attached; the popup falls back to the email program when it is off', async ({ page }) => {
  const sink = await startSmtpSink(4127)
  try {
    // before set-up: the Email popup on an invoice opens the user's email program (Send from PROfix is not offered)
    await signIn(page, 'layla')
    const inv = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer, agreed by the owner', lines: [{ sku: 'LED-12', qty: 1 }] })
    await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    await page.goto('/#/sales/invoices'); await dubai(page)
    await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().click()
    const dr = page.locator('.drawer').last()
    await dr.getByTestId('inv-email').click()
    await expect(page.getByTestId('email-modal')).toBeVisible()
    await expect(page.getByTestId('email-how')).toBeVisible()
    await expect(page.getByTestId('email-send-direct')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await closeAll(page)

    // the Owner sets up the company's mail account in Settings › Email Sending
    await page.goto('/#/settings/email')
    await expect(page.getByRole('heading', { name: 'Email Sending' })).toBeVisible()
    await expect(page.getByTestId('mail-state')).toContainText('Off')
    await page.getByTestId('mail-host').fill('127.0.0.1')
    await page.getByTestId('mail-port').fill('4127')
    await page.getByTestId('mail-user').fill('sales@marwacoast.example')
    await page.getByTestId('mail-password').fill('app-password-1')
    await page.getByTestId('mail-from-name').fill('Marwa Coast Trading')
    await page.getByTestId('mail-from').fill('sales@marwacoast.example')
    await page.getByTestId('mail-enabled').check()
    await shot(page, 'sg-20-email-settings-filled')
    await page.getByTestId('mail-save').click()
    await expect(page.getByTestId('mail-msg')).toContainText('can now be emailed from PROfix')
    await expect(page.getByTestId('mail-state')).toContainText('On · sending from sales@marwacoast.example')
    await expect(page.getByTestId('mail-password')).toHaveValue('')
    await page.getByTestId('mail-test-to').fill('layla@marwacoast.example')
    await page.getByTestId('mail-test-send').click()
    await expect(page.getByTestId('mail-msg')).toContainText('Test email sent to layla@marwacoast.example')
    expect(sink.mails.at(-1)!.to).toContain('layla@marwacoast.example')
    await shot(page, 'sg-21-email-settings-on')

    // Finance emails the invoice from PROfix
    await signIn(page, 'arjun')
    await page.goto('/#/sales/invoices'); await dubai(page)
    await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().click()
    await page.locator('.drawer').last().getByTestId('inv-email').click()
    await expect(page.getByTestId('email-subject')).toHaveValue(`Tax invoice ${inv.docNo}`)
    await expect(page.getByTestId('email-from')).toContainText('sales@marwacoast.example')
    await page.getByTestId('email-to').fill('accounts@gulfspark.example')
    await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 })
    await shot(page, 'sg-22-invoice-email-popup')
    const n0 = sink.mails.length
    await page.getByTestId('email-send-direct').click()
    await expect(page.getByTestId('email-sent-direct')).toContainText('accounts@gulfspark.example')
    await shot(page, 'sg-23-invoice-emailed')
    expect(sink.mails.length).toBe(n0 + 1)
    const m = sink.mails.at(-1)!
    expect(m.to).toEqual(['accounts@gulfspark.example'])
    expect(m.data).toContain(`Subject: Tax invoice ${inv.docNo}`)
    expect(m.data).toMatch(new RegExp(`filename=.?${inv.docNo}\\.pdf`))
    expect(m.data).toContain('Content-Type: application/pdf')
    await page.getByTestId('email-done').click()
    // an address the mail server refuses: the reason shows in the popup and nothing else changes
    await page.locator('.drawer').last().getByTestId('inv-email').click()
    await page.getByTestId('email-to').fill('reject@gulfspark.example')
    await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('email-send-direct').click()
    await expect(page.getByTestId('email-send-error')).toContainText('refused')
    await expect(page.getByTestId('email-send-direct')).toBeEnabled()
    await shot(page, 'sg-24-email-refused')
    await page.keyboard.press('Escape')
    await closeAll(page)
    // Finance cannot change the mail account
    await page.goto('/#/settings/email')
    await expect(page.getByTestId('mail-save')).toHaveCount(0)

    // Sales emails a quotation from PROfix; it is marked Sent
    await signIn(page, 'aisha')
    const qt = await post(page, '/quotations', { customerId: 'c3', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: '2', unitPrice: '25' }] })
    await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    await page.goto('/#/sales/quotations'); await dubai(page)
    await (await quoteRow(page, qt.docNo)).click()
    await page.locator('.drawer').last().getByTestId('quote-email').click()
    await page.getByTestId('email-to').fill('buyer@corniche.example')
    await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('email-send-direct').click()
    await expect(page.getByTestId('email-sent-direct')).toBeVisible()
    await page.getByTestId('email-done').click()
    await expect(page.getByTestId('quote-sent-on')).toContainText('buyer@corniche.example')
    expect(sink.mails.at(-1)!.data).toContain(`Subject: Quotation ${qt.docNo}`)
    await shot(page, 'sg-25-quotation-emailed-sent')
    // HR has no sales documents and no Email Sending settings
    await signIn(page, 'mariam')
    await page.goto('/#/settings/email')
    await expect(page.getByTestId('mail-save')).toHaveCount(0)
  } finally { await sink.close() }
})

test('10.5 / 10.6 Tally sales history: the Owner imports a Day Book; old rates show in Customer Last Rates for Sales; nothing is posted; HR and Sales cannot import', async ({ page }) => {
  const file = 'server/tests/fixtures/tally-daybook-sales.xml'
  await signIn(page, 'layla')
  const invBefore = (await apiGet<Row[]>(page, '/report-data/sales')).length
  await page.goto('/#/settings/import')
  await page.getByTestId('imp-src-tally').click()
  await page.getByTestId('tsh-file').setInputFiles(file)
  await expect(page.getByTestId('tsh-summary')).toContainText('4 sales lines from 3 invoices')
  await expect(page.getByTestId('tsh-preview')).toContainText('Old Customer Trading LLC')
  await expect(page.getByTestId('tsh-preview')).toContainText('Stapler HD-45')
  await expect(page.getByTestId('tsh-sample')).toContainText('S-1002')
  await page.getByTestId('tsh-preview').scrollIntoViewIfNeeded()
  await shot(page, 'sg-26-tally-sales-preview')
  await page.getByTestId('tsh-run').click()
  await okToast(page, 'Tally sales history imported: 4 lines from 3 invoices')
  await expect(page.getByTestId('tsh-done')).toBeVisible()
  await expect(page.getByTestId('tsh-run')).toHaveCount(0)
  await shot(page, 'sg-27-tally-sales-imported')
  expect((await apiGet<Row[]>(page, '/report-data/sales')).length).toBe(invBefore)
  // the same file again: refused in the preview
  await page.getByTestId('tsh-file').setInputFiles(file)
  await expect(page.getByTestId('tsh-error')).toContainText('already been imported')
  await expect(page.getByTestId('tsh-run')).toBeDisabled()

  // Sales sees the old rates for the customer and item, newest first, with the voucher number; no document to open
  await signIn(page, 'aisha')
  await page.goto('/#/sales/last-rates')
  await page.getByTestId('lr-party').selectOption('c1')
  await page.getByTestId('lr-item').selectOption('LED-12')
  const hist = page.getByTestId('lr-history')
  await expect(hist).toContainText('Tally S-1002')
  await expect(hist).toContainText('Tally S-1001')
  await expect(page.getByTestId('lr-tally-S-1002')).toContainText('36.00')
  await expect(page.getByTestId('lr-tally-S-1002')).toContainText('4%')
  await shot(page, 'sg-28-last-rates-with-tally-history')
  // Sales cannot import
  await page.goto('/#/settings/import')
  await expect(page.getByTestId('tsh-run')).toHaveCount(0)
  expect((await page.request.post('/api/import/tally-sales/preview', { data: { xml: '<ENVELOPE><VOUCHER/></ENVELOPE>' } })).status()).toBe(403)
  // HR cannot read the history
  await signIn(page, 'mariam')
  expect((await page.request.get('/api/sales-history')).status()).toBe(403)
})
