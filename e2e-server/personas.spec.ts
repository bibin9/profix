import { test, expect, type Page } from '@playwright/test'
import { completeTax, partyTab } from './party-helpers'
import { addItem } from './add-item'
import { pickFirst } from './first-party'

// item catalogue (BR-15): a new item needs its brand; the brand these scripts pick is added once, before they run
test.beforeAll(async ({ playwright }) => {
  const r = await playwright.request.newContext({ baseURL: 'http://localhost:4100' })
  await r.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: 'Profix-e2e-2026' } })
  await r.post('/api/lists/brand', { data: { name: 'E2E Brand' } })
  await r.dispose()
})

/*
 * Persona walk-throughs on the server build (real API and PostgreSQL): a day in the life of a UAE trading company,
 * as the trader who buys and sells, the salesman, the accounts manager and the owner. Every check reads back from
 * the server. Screenshots go to PERSONA_DIR when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.PERSONA_DIR
const seq: Record<string, number> = {}
const ORDER: Record<string, number> = { trader: 1, salesman: 2, accounts: 3, owner: 4 }
// numbered per persona (1 trader, 2 salesman, 3 accounts, 4 owner), so the files sort in the order of the day
const shot = async (page: Page, who: string, name: string) => { seq[who] = (seq[who] ?? 0) + 1; if (DIR) await page.screenshot({ path: `${DIR}/${ORDER[who]}-${who}-${String(seq[who]).padStart(2, '0')}-${name}.png` }) }
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer, .modal').count(); k++) await page.keyboard.press('Escape') }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const toast = (page: Page) => page.locator('.toast').last()
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const me = await apiGet<{ company?: { id: string } }>(page, '/auth/me')
  if (me.company?.id !== 'marwa') { expect((await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })).ok()).toBe(true); await page.reload() }
}
// the sign-in page shows before the server has heard of the sign-out: opening the app in between would still be the old user
async function signOut(page: Page) { await closeAll(page); const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible(); await heard }
const onHand = async (page: Page, sku: string, wh: string) => Number((await apiGet<{ sku: string; wh: string; onHand: string }[]>(page, '/stock')).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
const T = String(Date.now() % 100000)
const NEW_SKU = `FLD-30-${T}`, SVC_SKU = `INST-${T}`

test.beforeEach(async ({ page }) => { page.on('pageerror', e => console.log('PAGEERROR', e.message)) })

test('UAE trader: sets up a new floodlight and an installation service, orders 20 into Dubai, receives 12 then 8, bills and pays half, sells stock plus service, and cannot oversell Sharjah', async ({ page }) => {
  await signIn(page, 'layla')
  await shot(page, 'trader', 'home')
  // a new stock item, with part number and a brand added from the dropdown
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  let dr = page.locator('.drawer').last()
  await dr.getByPlaceholder('e.g. LED-24').fill(NEW_SKU)
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').fill('LED Floodlight 30W IP66')
  // round 3: a new item starts with no stock category chosen
  await dr.getByTestId('item-cat').selectOption({ label: 'Lighting › Indoor Lighting' }); await dr.getByTestId('item-brand').selectOption({ label: 'E2E Brand' })
  // the maker's code is a search alias, on the More tab (BRD v1.2 BR-12; tabs 13 Dec)
  await dr.getByTestId('item-form-tab-more').click()
  await dr.getByTestId('item-part').fill('FL-30-IP66')
  await dr.getByTestId('item-form-tab-basic').click()
  await dr.locator('.field', { hasText: 'Standard cost' }).locator('input').first().fill('42')
  await dr.locator('.field', { hasText: 'List price' }).locator('input').first().fill('69')
  await shot(page, 'trader', 'new-stock-item')
  await dr.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toast(page)).toContainText(`Item ${NEW_SKU} created`)
  await closeAll(page)
  // a service: no stock, no reorder level, no opening stock
  await page.getByRole('button', { name: 'New item' }).click()
  dr = page.locator('.drawer').last()
  await dr.getByPlaceholder('e.g. LED-24').fill(SVC_SKU)
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').fill('Floodlight installation (per point)')
  await dr.getByTestId('item-kind').selectOption('service')
  await expect(dr.locator('.field', { hasText: 'Reorder level' })).toHaveCount(0)
  await expect(dr.getByTestId('item-os-total')).toHaveCount(0)
  await dr.locator('.field', { hasText: 'List price' }).locator('input').first().fill('120')
  await shot(page, 'trader', 'new-service-item')
  await dr.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toast(page)).toContainText(`Item ${SVC_SKU} created`)
  expect((await apiGet<{ kind: string }>(page, `/items/${SVC_SKU}`)).kind).toBe('service')
  await closeAll(page)

  // purchase order for 20 into Dubai Main
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  dr = page.locator('.drawer').last()
  await dr.getByRole('combobox').first().selectOption({ label: 'Coralline Cable Industries FZE' })
  await dr.getByRole('combobox').nth(1).selectOption('WH-DXB-MAIN')
  await addItem(page, NEW_SKU)
  await dr.locator('input[type=number]').first().fill('20')
  await shot(page, 'trader', 'purchase-order')
  // a new item nobody holds or has ordered: no warning, so the order is issued straight away
  await dr.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5} issued/)
  const po = (await apiGet<{ id: string; docNo: string; status: string }[]>(page, '/purchase-orders'))[0]!
  await closeAll(page)
  // partial receipt: 12 of 20; the receive key stays for the 8 left
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().click()
  await page.getByTestId(`po-receive-${NEW_SKU}`).fill('12')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received into Dubai Main Warehouse')
  expect(await onHand(page, NEW_SKU, 'WH-DXB-MAIN')).toBe(12)
  await expect(page.getByTestId('po-receive')).toBeVisible()
  await shot(page, 'trader', 'po-partly-received')
  await expect(page.getByTestId(`po-receive-${NEW_SKU}`)).toHaveValue('8')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect.poll(() => onHand(page, NEW_SKU, 'WH-DXB-MAIN')).toBe(20)
  await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await shot(page, 'trader', 'po-fully-received')
  await closeAll(page)

  // the supplier's bill against the order, then half paid
  await page.keyboard.press('F9')
  const opt = await page.getByTestId('bill-po').locator('option', { hasText: po.docNo }).getAttribute('value')
  await page.getByTestId('bill-po').selectOption(opt!)
  const ref = `CC-${T}`
  await page.getByTestId('bill-ref').fill(ref)
  await shot(page, 'trader', 'bill-from-po')
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .+ recorded/)
  const bill = (await apiGet<{ id: string; supplierInvoiceNo: string; total: string; outstanding: string }[]>(page, '/purchase-bills')).find(b => b.supplierInvoiceNo === ref)!
  expect(Number(bill.total)).toBe(882) // 20 x 42 + 5% VAT
  await closeAll(page)
  await page.keyboard.press('F5')
  await page.getByTestId('pay-supplier').selectOption({ label: 'Coralline Cable Industries FZE' })
  await page.getByTestId('pay-amount').fill('441')
  // the overdraft guard (round two) asks before a payment takes the bank below zero: the persona pays anyway
  const odOk = page.getByTestId('pay-overdraft-ok')
  if (await odOk.isVisible({ timeout: 1500 }).catch(() => false)) await odOk.check()
  await shot(page, 'trader', 'part-payment')
  // the bank may go overdrawn on this payment: the screen then asks for a tick first (pay-overdraft-ok)
  { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
  await page.getByTestId('pay-save').click()
  await expect(toast(page)).toContainText(/Supplier payment .+ recorded/)
  const paidBill = (await apiGet<{ id: string; outstanding: string }[]>(page, '/purchase-bills')).find(b => b.id === bill.id)!
  expect(Number(paidBill.outstanding)).toBeGreaterThan(0)
  await closeAll(page)

  // sell 5 floodlights and 5 installation points: only the floodlights leave the store
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Gulf Spark Contracting LLC' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  for (const sku of [NEW_SKU, SVC_SKU]) { await addItem(page, sku) }
  await page.getByTestId(`qty-${NEW_SKU}`).fill('5')
  await page.getByTestId(`qty-${SVC_SKU}`).fill('5')
  await shot(page, 'trader', 'invoice-stock-and-service')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  expect(await onHand(page, NEW_SKU, 'WH-DXB-MAIN')).toBe(15)
  const inv = (await apiGet<{ docNo: string; total: string; customerName: string }[]>(page, '/sales-invoices')).find(i => i.customerName === 'Gulf Spark Contracting LLC')!
  expect(Number(inv.total)).toBe(992.25) // (5 x 69 + 5 x 120) + 5% VAT
  await shot(page, 'trader', 'invoice-raised')
  await closeAll(page)

  // the service line says it is not kept in stock, not "short for delivery"
  // (checked on the screenshot above, and here on a fresh form)
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Al Majaz Electrical Works' })
  await page.getByTestId('so-wh').selectOption('WH-SHJ')
  for (const sku of [NEW_SKU, SVC_SKU]) { await addItem(page, sku) }
  await expect(page.getByTestId(`nostock-${SVC_SKU}`)).toContainText('Service: not kept in stock')
  await page.getByTestId(`qty-${NEW_SKU}`).fill('2')
  await expect(page.locator('.so-checks').first()).toContainText('short for delivery')
  // bill and deliver from Sharjah with no stock there: round 2, Post waits and says why (the server would refuse it), so
  // no invoice is left behind; the service line does not count
  const before = (await apiGet<unknown[]>(page, '/sales-invoices')).length
  await expect(page.getByTestId('inv-save')).toBeDisabled()
  await expect(page.getByTestId('save-short')).toContainText('Not enough stock in')
  await expect(page.getByTestId('save-short')).toContainText(NEW_SKU)
  await expect(page.getByTestId('save-short')).not.toContainText(SVC_SKU)
  await shot(page, 'trader', 'sharjah-short-refused')
  expect((await apiGet<unknown[]>(page, '/sales-invoices')).length).toBe(before)
  await closeAll(page)
  // other branch: Sharjah has none of the new floodlight. An invoice can be raised (goods to follow), but the delivery
  // is refused until stock is there, so Sharjah never goes below zero
  expect(await onHand(page, NEW_SKU, 'WH-SHJ')).toBe(0)
  const shj = await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: NEW_SKU, qty: 2 }] } })).json() as { id: string; docNo: string; delivered: boolean }
  expect((await apiGet<{ id: string; delivered: boolean }[]>(page, '/sales-invoices')).find(i => i.id === shj.id)!.delivered).toBe(false)
  const dl = await page.request.post(`/api/sales-invoices/${shj.id}/deliver`, { data: {} })
  expect(dl.status()).toBeGreaterThanOrEqual(400)
  console.log('Sharjah delivery refused:', (await dl.json()).message)
  expect(await onHand(page, NEW_SKU, 'WH-SHJ')).toBe(0)
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(shj.docNo) }).first().click()
  // its next step is the delivery note; nothing has gone out, so there is nothing to return
  await expect(page.getByTestId('inv-deliver')).toBeVisible()
  await expect(page.getByTestId('inv-return')).toHaveCount(0)
  await shot(page, 'trader', 'sharjah-invoice-awaiting-stock')
  await page.getByTestId('inv-deliver').click()
  await expect(toast(page)).toContainText('Not enough stock')
  await closeAll(page)
  // stock screen: the new item in Dubai, the service nowhere
  const st = await apiGet<{ sku: string }[]>(page, '/stock')
  expect(st.some(r => r.sku === SVC_SKU)).toBe(false)
  await page.goto('/#/inventory/stock')
  await shot(page, 'trader', 'stock-on-hand')
})

test('UAE salesman: adds a new customer from the order popup with a credit limit, the order over the limit goes on credit hold; quotes an enquiry, the customer accepts into an order; cannot take money or see finance', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await shot(page, 'salesman', 'home')
  // a walk-in contractor: set up in Masters › Customers (BRD BR-07: the order only picks customers), then picked on the order
  const cust = `Jumeirah Lights Trading ${T}`
  await page.goto('/#/masters/customers')
  await page.getByRole('button', { name: /New customer/ }).first().click()
  const full = page.locator('.drawer').last()
  await full.locator('.field', { hasText: 'Company name' }).locator('input').fill(cust)
  await full.getByTestId('party-phone').fill('+971 50 555 0199')
  await full.locator('.field', { hasText: 'Contact person' }).locator('input').fill('Sana Iqbal')
  await completeTax(full) // round 3 (13 Dec): a UAE company that is VAT registered gives its TRN and address
  await partyTab(full, 'finance') // round 3: credit terms and limit are on the Finance tab
  await full.locator('.field', { hasText: 'Credit terms' }).locator('input').fill('30')
  await page.getByTestId('party-credit-limit').fill('1000')
  await shot(page, 'salesman', 'new-customer-popup')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toast(page)).toContainText('New customer created')
  await page.keyboard.press('Escape')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  // 20 Dec: Sales may create customers, so the order offers "+ New customer" again
  await expect(page.getByTestId('so-customer').locator('option[value="__new__"]')).toHaveCount(1)
  const list = await apiGet<unknown>(page, `/customers?active=all&q=${encodeURIComponent(cust)}`)
  const rows = (Array.isArray(list) ? list : (list as { rows: unknown[] }).rows) as { id: string; name: string; creditLimit: string }[]
  const c = rows.find(x => x.name === cust)!
  expect(Number(c.creditLimit)).toBe(1000)
  await page.getByTestId('so-customer').selectOption(c.id)
  await expect(page.getByTestId('so-customer')).toHaveValue(c.id)
  // 50 panels at 49 = AED 2,572.50 with VAT: over the 1,000 limit
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-18')
  await page.getByTestId('qty-LED-18').fill('50')
  await shot(page, 'salesman', 'order-over-credit-limit')
  await page.getByTestId('so-save').click()
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/credit hold/i)
  const so = (await apiGet<{ customerId: string; status: string; docNo: string }[]>(page, '/sales-orders')).find(o => o.customerId === c.id)!
  expect(so.status).toBe('draft')
  await expect(page.getByTestId('so-hold')).toBeVisible()
  await expect(page.getByTestId('so-hold-wait')).toBeVisible()
  await expect(page.getByTestId('so-release')).toHaveCount(0)
  await shot(page, 'salesman', 'order-on-credit-hold')
  await closeAll(page)

  // an enquiry from Desert Rose, quoted, accepted into an order
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await page.getByTestId('enq-customer').selectOption('c2')
  await page.getByTestId('enq-subject').fill(`Show-room relighting ${T}`)
  await addItem(page, 'LED-12')
  await page.getByTestId('enq-save').click()
  await page.getByTestId('enq-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Enquiry ENQ-.+ submitted/)
  await page.getByTestId('enq-quote').click()
  // the quotation opens as a copy of the enquiry to change before it is issued (9 Dec)
  await page.getByTestId('qn-save').click()
  await expect(toast(page)).toContainText(/Quotation QT-\S+ saved as a draft from ENQ-/)
  await page.getByTestId('quote-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ submitted, valid until/)
  await expect(page.getByTestId('enq-quote')).toHaveCount(0)
  await shot(page, 'salesman', 'enquiry-quoted')
  await closeAll(page)
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: 'Desert Rose Interiors' })
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('8')
  await page.getByTestId('qn-save').click()
  await page.getByTestId('quote-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Quotation QT-\S+ submitted, valid until/)
  await shot(page, 'salesman', 'quotation-issued')
  await page.getByTestId('quote-accept').click()
  // 21 Dec: accepting first asks which lines the customer took; every line starts accepted
  await page.getByTestId('qa-continue').click()
  // the order opens as a copy of the quotation to change before it is confirmed (9 Dec)
  await page.getByTestId('so-save').click()
  await expect(toast(page)).toContainText(/accepted. Sales order SO-\S+ saved as a draft with the quoted lines/)
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Sales order SO-\S+ confirmed/)
  await expect(page.getByTestId('quote-accept')).toHaveCount(0)
  await shot(page, 'salesman', 'quotation-accepted-order')
  await closeAll(page)
  // money and finance are not the salesman's: F6 refused, finance screens locked, the server refuses too
  await page.keyboard.press('F6')
  await expect(toast(page)).toContainText('may not')
  await page.goto('/#/finance/trial-balance')
  await expect(page.locator('main')).toContainText('No access')
  expect((await page.request.post('/api/customer-receipts', { data: { customerId: 'c2', amount: '10', bankAccount: '1110' } })).status()).toBe(403)
  await shot(page, 'salesman', 'finance-locked')
})

test('UAE accounts manager: receives part of an invoice, pays the rest of a bill, books an expense bill to Sharjah, accrues rent to a cost centre, takes one item back on a credit note; the books balance and VAT, cost centre and ageing screens fill', async ({ page }) => {
  await signIn(page, 'arjun')
  await shot(page, 'accounts', 'home')
  // part receipt from Gulf Spark against the trader's invoice
  const invs = await apiGet<{ id: string; docNo: string; customerName: string; outstanding: string }[]>(page, '/sales-invoices')
  const inv = invs.find(i => i.customerName === 'Gulf Spark Contracting LLC' && Number(i.outstanding) > 900)!
  await page.keyboard.press('F6')
  await page.getByTestId('rcpt-customer').selectOption({ label: 'Gulf Spark Contracting LLC' })
  await page.getByTestId(`rcpt-tick-${inv.docNo}`).check()
  await page.getByTestId('rcpt-amount').fill('500')
  await shot(page, 'accounts', 'part-receipt')
  await page.getByTestId('rcpt-save').click()
  await expect(toast(page)).toContainText('recorded against')
  const after = (await apiGet<{ id: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.id === inv.id)!
  expect(Number(after.outstanding)).toBeCloseTo(Number(inv.outstanding) - 500, 2)
  await closeAll(page)
  // the rest of Coralline's bill
  const bill = (await apiGet<{ supplierInvoiceNo: string; outstanding: string }[]>(page, '/purchase-bills')).find(b => b.supplierInvoiceNo === `CC-${T}`)
  if (bill && Number(bill.outstanding) > 0) {
    await page.keyboard.press('F5')
    await page.getByTestId('pay-supplier').selectOption({ label: 'Coralline Cable Industries FZE' })
    await page.getByTestId('pay-amount').fill(bill.outstanding)
    const odOk = page.getByTestId('pay-overdraft-ok')
    if (await odOk.isVisible({ timeout: 1500 }).catch(() => false)) await odOk.check()
    await page.getByTestId('pay-save').click()
    await expect(toast(page)).toContainText(/Supplier payment .+ recorded/)
    await closeAll(page)
  }
  // an expense bill with no PO, to Sharjah
  await page.keyboard.press('F9')
  await page.getByRole('tab', { name: 'Expense (no PO)' }).click()
  await pickFirst(page, 'bill-supplier')
  let dr = page.locator('.drawer').last()
  await dr.locator('.field', { hasText: 'Amount before VAT' }).locator('input').fill('1200')
  await dr.locator('.field', { hasText: 'Description' }).locator('input').fill('Sharjah warehouse electricity, November')
  await page.getByTestId('bill-ref').fill(`SEWA-${T}`)
  await page.getByTestId('bill-branch').selectOption({ label: 'Sharjah' })
  await shot(page, 'accounts', 'expense-bill-sharjah')
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .+ recorded/)
  await closeAll(page)
  // rent accrual on the Dubai cost centre
  await page.goto('/#/finance/journal')
  await page.getByTestId('journal-new').click()
  dr = page.locator('.drawer').last()
  await dr.getByTestId('jv-memo').fill(`Accrued showroom rent December ${T}`)
  await dr.getByTestId('jv-cc').selectOption('DXB')
  await dr.getByRole('combobox', { name: 'Account line 1' }).selectOption('6100')
  await dr.getByTestId('jv-dr-0').fill('8000')
  await dr.getByRole('combobox', { name: 'Account line 2' }).selectOption('2300')
  await dr.getByTestId('jv-cr-1').fill('8000')
  await shot(page, 'accounts', 'rent-accrual-journal')
  await dr.getByTestId('jv-save').click()
  await expect(toast(page)).toContainText(/Journal JV-.* posted/)
  await closeAll(page)
  // one floodlight back on a credit note
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().getByRole('cell', { name: inv.docNo, exact: true }).click() // the number, not the row's middle: the customer name there opens the customer panel
  await page.getByTestId('inv-return').click()
  // the floodlight made by the trader (its code carries the run's tag)
  const qtyBox = page.getByRole('spinbutton', { name: /Return quantity for FLD-30-/ })
  const fld = (await qtyBox.getAttribute('aria-label'))!.replace('Return quantity for ', '')
  const dxbBefore = await onHand(page, fld, 'WH-DXB-MAIN')
  await qtyBox.fill('1')
  await page.getByTestId('srn-reason').fill('Wrong beam angle')
  await shot(page, 'accounts', 'credit-note-one-item')
  await page.getByTestId('srn-save').click()
  await expect(toast(page)).toContainText(/Credit note CN-\S+ issued/)
  expect(await onHand(page, fld, 'WH-DXB-MAIN')).toBe(dxbBefore + 1)
  await closeAll(page)
  // the salesman's order on credit hold: released here with a reason, and the release key goes
  const held = (await apiGet<{ id: string; docNo: string; status: string; customerName?: string }[]>(page, '/sales-orders')).find(o => o.status === 'draft')
  if (held) {
    await page.goto('/#/sales/orders')
    await page.getByRole('row', { name: new RegExp(held.docNo) }).first().click()
    await expect(page.getByTestId('so-hold')).toBeVisible()
    await page.getByTestId('so-release-reason').fill('Post-dated cheque for AED 3,000 received')
    await shot(page, 'accounts', 'release-credit-hold')
    await page.getByTestId('so-release').click()
    await expect(toast(page)).toContainText(`Credit hold released on ${held.docNo}`)
    await expect(page.getByTestId('so-release')).toHaveCount(0)
    expect((await apiGet<{ id: string; status: string }[]>(page, '/sales-orders')).find(o => o.id === held.id)!.status).toBe('confirmed')
    await closeAll(page)
  }
  // the books: trial balance agrees, balance sheet balances
  const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const tb = await apiGet<{ totals: { debit: string; credit: string } }>(page, `/trial-balance?to=${t}`)
  expect(tb.totals.debit).toBe(tb.totals.credit)
  await page.goto('/#/finance/trial-balance')
  await expect(page.getByTestId('tb-check')).toContainText('Debits equal credits')
  await shot(page, 'accounts', 'trial-balance')
  await page.goto('/#/finance/balance-sheet')
  await expect(page.getByTestId('bs-check')).toContainText('Assets = Liabilities')
  await shot(page, 'accounts', 'balance-sheet')
  await page.goto('/#/finance/pnl')
  await expect(page.locator('main')).toContainText('Net profit')
  await shot(page, 'accounts', 'profit-and-loss')
  // the VAT return is the server's: box 1 by emirate, reverse charge in boxes 3 and 10, and the ledger agrees
  const q = Math.floor((Number(t.slice(5, 7)) - 1) / 3)
  const qFrom = `${t.slice(0, 4)}-${String(q * 3 + 1).padStart(2, '0')}-01`, qTo = new Date(Date.UTC(Number(t.slice(0, 4)), q * 3 + 3, 0)).toISOString().slice(0, 10)
  const vr = await apiGet<{ box8: { vat: string }; box11: { vat: string }; box10: { amount: string }; ledger: { agrees: boolean } }>(page, `/reports/vat-return?from=${qFrom}&to=${qTo}`)
  expect(vr.ledger.agrees).toBe(true)
  await page.goto('/#/finance/vat')
  await expect(page.getByTestId('vat-ledger')).toContainText('the VAT accounts in the ledger agree')
  await expect(page.getByTestId('vat-out')).toContainText(Number(vr.box8.vat).toLocaleString('en-US', { minimumFractionDigits: 2 }))
  await expect(page.getByTestId('vat-in')).toContainText(Number(vr.box11.vat).toLocaleString('en-US', { minimumFractionDigits: 2 }))
  await shot(page, 'accounts', 'vat-return')
  await page.goto('/#/finance/cost-centre-master')
  await expect(page.getByTestId('cc-report')).toContainText('DXB')
  await shot(page, 'accounts', 'cost-centre-report')
  await page.goto('/#/finance/balances')
  await expect(page.locator('main')).toContainText('Gulf Spark Contracting LLC')
  await shot(page, 'accounts', 'customer-balances')
})

test('Owner of the trading company: sees the day on the home screen, adds a salesman user from a popup, checks the audit trail, the approvals and the group companies, and reads profit, stock and sales reports', async ({ page }) => {
  await signIn(page, 'layla')
  // the home screen counts today's invoices as sales (a direct invoice has no sales order on the server);
  // since 8 Dec the owner lands on Home, and Company Insights is one click from it
  await expect(page.getByTestId('home-kpi-sales')).not.toContainText('AED -')
  await expect(page.getByTestId('home-kpi-sales')).not.toContainText(/(^|[^0-9])0 deliveries/)
  await shot(page, 'owner', 'home')
  await page.getByTestId('home-more-insights').click()
  await expect(page.getByTestId('ins-sales')).not.toContainText('AED -')
  await expect(page.getByTestId('ins-sales')).not.toContainText(/(^|[^0-9])0 deliveries/)
  await shot(page, 'owner', 'insights')
  // a new salesman for Abu Dhabi
  await page.goto('/#/settings/users')
  await page.getByRole('button', { name: 'Add user' }).click()
  await page.getByTestId('user-add-name').fill(`Rahul Menon ${T}`)
  await page.getByTestId('user-add-email').fill(`rahul${T}@marwacoast.example`)
  await page.getByTestId('user-add-role').selectOption({ label: 'Sales' })
  await page.getByTestId('user-add-branch').selectOption({ label: 'Abu Dhabi' })
  await page.getByTestId('user-add-password').fill('Start-pass-2026')
  await shot(page, 'owner', 'add-salesman-user')
  await page.getByTestId('user-add-save').click()
  await expect(toast(page)).toContainText(`User Rahul Menon ${T} added`)
  const u = (await apiGet<{ email: string; roleId: string; branches: string[] }[]>(page, '/users')).find(x => x.email === `rahul${T}@marwacoast.example`)!
  expect(u.roleId).toBe('sales'); expect(u.branches).toEqual(['BR-AUH'])
  // who did what today
  await page.goto('/#/settings/audit')
  await expect(page.locator('main')).toContainText(/Arjun|Aisha|Layla/)
  await shot(page, 'owner', 'audit-trail')
  await page.goto('/#/reports/approvals')
  await expect(page.locator('main')).toBeVisible()
  await page.goto('/#/transactions/approvals')
  await shot(page, 'owner', 'approvals')
  // group companies: balances with the sister companies
  await page.goto('/#/finance/group')
  await expect(page.getByRole('heading', { name: 'Group Companies', exact: true })).toBeVisible()
  await shot(page, 'owner', 'group-companies')
  // reports
  await page.goto('/#/finance/pnl')
  await expect(page.locator('main')).toContainText('Net profit')
  await shot(page, 'owner', 'profit-and-loss')
  await page.goto('/#/reports/sales-reports')
  await expect(page.locator('main')).toBeVisible()
  await shot(page, 'owner', 'sales-reports')
  await page.goto('/#/inventory/stock')
  await expect(page.locator('main')).toContainText(NEW_SKU.split('-').slice(0, 2).join('-'))
  await shot(page, 'owner', 'stock')
  // the new salesman signs in to Abu Dhabi only
  await signOut(page)
  await page.getByTestId('login-email').fill(`rahul${T}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Start-pass-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu').or(page.getByText(/new password|change your password/i)).first()).toBeVisible()
  await shot(page, 'owner', 'new-salesman-first-sign-in')
})
