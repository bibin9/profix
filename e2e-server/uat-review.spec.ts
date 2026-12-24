import { test, expect, type Page } from '@playwright/test'
import { completeTax, partyTab } from './party-helpers'
import { switchToFourMenus } from './menu-view'
import { addItem } from './add-item'
import { pickFirst } from './first-party'

/* The top bar's Quick Create button was removed on the user's request (9 Dec); its choices are under Transactions › Start new. */
const startNew = async (page: Page, name: string) => {
  await page.getByTestId('topnav-transactions').click()
  const open = page.locator('.tn-rail [aria-expanded="true"]')
  if (await open.count()) await open.first().click()
  await page.locator('[data-testid^="taside-qc-"]', { hasText: name }).click()
}


/* The UAT review of 7 December 2026 (F01 to F16): each finding replayed as the tester did it, and its fix checked. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>

test('F01 and F02: a 10% line discount is saved as previewed (71.82) and the invoice is in the ledger reports', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  const dlg = page.getByRole('dialog')
  await dlg.locator('input[type=number]').first().fill('2')
  await dlg.locator('input.amt').first().fill('38')
  await dlg.getByTestId('disc-LED-12').fill('10')
  await expect(dlg).toContainText('71.82')
  await shot(page, 'uat-f01-invoice-preview')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  // F01: saved as previewed, line and header agree
  const list = await apiGet<{ id: string; docNo: string; customerName: string }[]>(page, '/sales-invoices')
  const inv = await apiGet<{ docNo: string; subtotal: string; vat: string; total: string; lines: { unitPrice: string; discount: string; net: string }[] }>(page, `/sales-invoices/${list.find(i => i.customerName === 'Desert Rose Interiors')!.id}`)
  expect(inv).toMatchObject({ subtotal: '68.40', vat: '3.42', total: '71.82' })
  expect(inv.lines[0]).toMatchObject({ unitPrice: '38.0000', discount: '7.60', net: '68.40' })
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().getByRole('cell', { name: inv.docNo, exact: true }).click() // the number, not the row's middle: the customer name there opens the customer panel
  const dr = page.locator('.drawer').last()
  await expect(dr).toContainText('71.82')
  await expect(dr).not.toContainText('69.30')
  await shot(page, 'uat-f01-invoice-saved')
  // F02: the invoice's journal is in the books: receivable, sales and VAT output in the general ledger
  const gl = await apiGet<{ docNo: string; sourceType: string; lines: { account: string; debit: string; credit: string }[] }[]>(page, '/gl')
  const jv = gl.find(j => j.sourceType === 'sales_invoice' && j.lines.some(l => Number(l.debit) === 71.82))!
  expect(jv.lines.map(l => [l.account, Number(l.debit), Number(l.credit)])).toEqual(expect.arrayContaining([['1200', 71.82, 0], ['4000', 0, 68.4], ['2200', 0, 3.42]]))
  await page.goto('/#/finance/trial-balance')
  await expect(page.locator('main')).toContainText('Accounts Receivable')
  await expect(page.locator('main')).toContainText('Opening Balance Equity')
  await shot(page, 'uat-f02-trial-balance')
})

const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }

test('F03 and F04: a quote from Dubai Main becomes an order from Dubai Main, confirmed; a customer with no credit limit is never held', async ({ page }) => {
  await signIn(page, 'layla')
  // a customer with credit limit 0 (no limit), as the tester made
  const name = `QA No Limit ${Date.now() % 100000}`
  const c = await page.request.post('/api/customers', { data: { name, phone: '+971 50 000 0000', city: 'Dubai', creditDays: 30, creditLimit: '0' } })
  expect(c.status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: name })
  await page.getByTestId('qn-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('2')
  await shot(page, 'uat-f03-quote-ship-from-dubai-main')
  await page.getByTestId('qn-save').click()
  await page.getByTestId('quote-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ submitted/)
  const qno = (await page.locator('.drawer').last().locator('h2').innerText()).split(/\s/)[0]!
  const q = (await apiGet<{ id: string; docNo: string }[]>(page, '/quotations')).find(x => x.docNo === qno)!
  expect((await apiGet<{ wh: string }>(page, `/quotations/${q.id}`)).wh).toBe('WH-DXB-MAIN')
  await page.getByTestId('quote-accept').click()
  // 21 Dec: accepting first asks which lines the customer took; every line starts accepted
  await page.getByTestId('qa-continue').click()
  // the order opens as a copy of the quotation to change before it is confirmed (9 Dec)
  await page.getByTestId('so-save').click()
  await expect(page.locator('.toast').last()).toContainText(new RegExp(`${qno} accepted. Sales order SO-\\S+ saved as a draft`))
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Sales order SO-\S+ confirmed/)
  const soNo = (await page.locator('.toast').last().innerText()).match(/Sales order (SO-\S+) confirmed/)![1]!
  const so0 = (await apiGet<{ id: string; docNo: string }[]>(page, '/sales-orders')).find(o => o.docNo === soNo)!
  const so = await apiGet<{ wh: string; status: string }>(page, `/sales-orders/${so0.id}`)
  expect(so).toMatchObject({ wh: 'WH-DXB-MAIN', status: 'confirmed' })
  await expect(page.locator('.drawer').last()).not.toContainText('On credit hold')
  await expect(page.getByTestId('so-hold')).toHaveCount(0)
  await shot(page, 'uat-f03-f04-order-confirmed-dubai-main')
})

test('F04: an order truly over the limit is held, and the Owner sees the release with a reason', async ({ page }) => {
  await signIn(page, 'layla')
  const name = `QA Limit 100 ${Date.now() % 100000}`
  expect((await page.request.post('/api/customers', { data: { name, phone: '+971 50 000 0001', city: 'Dubai', creditDays: 30, creditLimit: '100' } })).status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: name })
  await page.getByTestId('qn-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('10')
  await page.getByTestId('qn-save').click()
  await page.getByTestId('quote-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ submitted/)
  await page.getByTestId('quote-accept').click()
  // 21 Dec: accepting first asks which lines the customer took; every line starts accepted
  await page.getByTestId('qa-continue').click()
  // the order opens as a copy of the quotation to change before it is confirmed (9 Dec)
  await page.getByTestId('so-save').click()
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/saved on credit hold/)
  await expect(page.getByTestId('so-release')).toBeVisible()
  await page.getByTestId('so-release-reason').fill('Customer paid by transfer today')
  await shot(page, 'uat-f04-owner-release-held-order')
  await page.getByTestId('so-release').click()
  await expect(page.locator('.toast').last()).toContainText(/released|confirmed/i)
  await expect(page.getByTestId('so-release')).toHaveCount(0)
})

test('F05 and F06: a bill matched to a Sharjah PO shows the PO as its source and Sharjah as its branch; the receipt no longer counts as unbilled', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await dr.getByRole('combobox').first().selectOption({ label: 'Coralline Cable Industries FZE' })
  await dr.getByRole('combobox').nth(1).selectOption('WH-SHJ')
  await addItem(page, 'LED-12')
  await dr.locator('input[type=number]').first().fill('4')
  await dr.getByRole('button', { name: 'Save', exact: true }).click()
  // Dubai Main holds LED-12, so the order asks first (open-PO and stock-elsewhere warning); the buyer goes ahead
  await page.getByTestId('buy-confirm-issue').click()
  await expect(page.locator('.toast').last()).toContainText(/Purchase order PO-\S+ issued/)
  const po = (await apiGet<{ id: string; docNo: string }[]>(page, '/purchase-orders'))[0]!
  // receive 2 of 4 through the API (the receive screen is covered by the buying flow), then bill from the screen
  const full = await apiGet<{ lines: { lineNo: number; unitPrice: string }[] }>(page, `/purchase-orders/${po.id}`)
  expect((await page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: { lines: [{ lineNo: full.lines[0]!.lineNo, qty: '2' }] } })).status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // the shortcut works once the books have loaded after the reload: press again until the bill form opens
  await expect(async () => { if (!(await page.getByTestId('bill-po').count())) await page.keyboard.press('F9'); await expect(page.getByTestId('bill-po')).toBeVisible({ timeout: 2000 }) }).toPass({ timeout: 20000 })
  await page.getByTestId('bill-po').selectOption(po.id)
  const ref = `QA-PO01-${Date.now() % 100000}`
  await page.getByTestId('bill-ref').fill(ref)
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Bill .+ recorded/)
  const bill = (await apiGet<{ id: string; supplierInvoiceNo: string; total: string; branchId: string; poId: string }[]>(page, '/purchase-bills')).find(b => b.supplierInvoiceNo === ref)!
  // 2 received at the order's price (the supplier's last rate, which other tests may have changed) plus 5% VAT
  expect(bill).toMatchObject({ branchId: 'BR-SHJ', poId: po.id, total: (Math.round(2 * Number(full.lines[0]!.unitPrice) * 1.05 * 100) / 100).toFixed(2) })
  await closeAll(page)
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(ref) }).first().click()
  const bv = page.locator('.drawer').last()
  await expect(bv).toContainText(po.docNo)
  await expect(bv).not.toContainText('Expense bill')
  await expect(bv).toContainText('Sharjah')
  await shot(page, 'uat-f05-bill-source-po-branch-sharjah')
  await closeAll(page)
  // the PO lists its bill
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().click()
  await expect(page.locator('.drawer').last()).toContainText(ref)
  await shot(page, 'uat-f06-po-lists-its-bill')
})

test('F08: a customer pays from the invoice itself, and from Finance > Customer Receipts; both are saved and clear the invoice', async ({ page }) => {
  await signIn(page, 'layla')
  // two invoices for the same customer through the API
  const mk = async () => (await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c4', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: '2', unitPrice: '38', discount: '7.60' }] } })).json()) as { id: string; docNo: string; total: string }
  const a = await mk(), b = await mk()
  expect(a.total).toBe('71.82')
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // 1. from the invoice: the shortcut is connected to the server
  await page.goto('/#/sales/invoices')
  // click the invoice number: the customer's name in the row opens the customer's profile instead
  await page.getByRole('row', { name: new RegExp(a.docNo) }).first().getByText(a.docNo, { exact: true }).click()
  await page.getByTestId('inv-receive').click() // the payment form opens from the one Receive payment button
  await expect(page.getByTestId('inv-pay')).toBeVisible()
  await page.getByTestId('inv-pay-amount').fill('71.82')
  await page.getByTestId('inv-pay-ref').fill('QA TEST shortcut')
  await shot(page, 'uat-f08-pay-from-invoice')
  await page.getByTestId('inv-pay-save').click()
  await expect(page.locator('.toast').last()).toContainText(new RegExp(`Receipt RC\\S+ of AED 71.82 recorded against ${a.docNo}`))
  await expect(page.locator('.toast').last()).not.toContainText('not connected')
  expect(Number((await apiGet<{ id: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.id === a.id)!.outstanding)).toBe(0)
  await expect(page.getByTestId('inv-pay')).toHaveCount(0)
  await closeAll(page)
  // 2. Finance > Customer Receipts > New receipt, the invoice ticked, with a reference
  await page.goto('/#/finance/receipts')
  await page.getByTestId('rcpt-new').click()
  await page.getByTestId('rcpt-customer').selectOption('c4')
  await page.getByTestId(`rcpt-tick-${b.docNo}`).check()
  await page.getByTestId('rcpt-amount').fill('71.82')
  await page.locator('.drawer').last().locator('.field', { hasText: 'Reference' }).locator('input').fill('QA TEST 20261207 receipt')
  await shot(page, 'uat-f08-new-receipt')
  await page.getByTestId('rcpt-save').click()
  await expect(page.locator('.toast').last()).toContainText('recorded against')
  const rc = (await apiGet<{ reference: string; amount: string }[]>(page, '/customer-receipts')).find(r => r.reference === 'QA TEST 20261207 receipt')!
  expect(rc.amount).toBe('71.82')
  expect(Number((await apiGet<{ id: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.id === b.id)!.outstanding)).toBe(0)
  await expect(page.locator('main')).toContainText('QA TEST 20261207 receipt')
  await shot(page, 'uat-f08-receipt-listed')
})

test('F07: the salesman set on the customer is saved, and a new invoice for that customer is tagged with them', async ({ page }) => {
  await signIn(page, 'layla')
  const name = `QA Salesman ${Date.now() % 100000}`
  const c = await (await page.request.post('/api/customers', { data: { name, phone: '+971 50 000 0002', city: 'Dubai', creditDays: 30, creditLimit: '0' } })).json() as { id: string }
  const sm = { id: 'aisha' } // Aisha Karim, the salesman the tester chose
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // set the salesman from the customer master, as the tester did
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: new RegExp(name) }).first().click()
  await page.locator('.drawer').last().getByRole('button', { name: 'Edit details' }).click()
  const ed = page.locator('.drawer').last()
  await partyTab(ed, 'more') // round 3 (13 Dec): the salesman is on the More tab
  await ed.getByTestId('party-salesman').selectOption(sm.id)
  await shot(page, 'uat-f07-customer-salesman')
  await completeTax(ed) // round 3: a customer saved before is completed with what its VAT status needs
  await ed.getByRole('button', { name: /^Save/ }).click()
  await expect(page.locator('.toast').last()).not.toHaveClass(/err/)
  await expect.poll(async () => (await apiGet<{ salesmanId?: string }>(page, `/customers/${c.id}`)).salesmanId).toBe(sm.id)
  await closeAll(page)
  // a new invoice for the customer comes with the salesman, and keeps it when saved
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: name })
  await expect(page.getByTestId('so-salesman')).toHaveValue(sm.id)
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await shot(page, 'uat-f07-invoice-tagged-from-customer')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\S+ raised/)
  const inv = (await apiGet<{ id: string; customerName: string }[]>(page, '/sales-invoices')).find(i => i.customerName === name)!
  expect((await apiGet<{ salesmanId: string }>(page, `/sales-invoices/${inv.id}`)).salesmanId).toBe(sm.id)
})

test('F09: paying a supplier more than the bill asks for the advance, and the payment shows what is unallocated', async ({ page }) => {
  await signIn(page, 'layla')
  const ref = `QA-F09-${Date.now() % 100000}`
  const b = await page.request.post('/api/purchase-bills', { data: { supplierId: 's2', supplierInvoiceNo: ref, branchId: 'BR-DXB', date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), notes: 'QA TEST overpayment', lines: [{ account: '6200', description: 'QA TEST freight', qty: '1', unitPrice: '44.00' }] } })
  expect(b.status()).toBe(200)
  const bill = await b.json() as { id: string; total: string }
  const tot = Number(bill.total), ex = (100 - tot).toFixed(2)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(ref) }).first().click()
  await page.getByTestId('bill-pay').click()
  await page.getByTestId('pay-amount').fill('100')
  await expect(page.getByTestId('pay-excess')).toContainText(ex)
  await expect(page.getByTestId('pay-save')).toBeDisabled()
  await shot(page, 'uat-f09-excess-needs-advance')
  await page.getByTestId('pay-as-advance').check()
  // the bank may go overdrawn on this payment: the screen then asks for a tick first (pay-overdraft-ok)
  { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
  await expect(page.getByTestId('pay-save')).toBeEnabled()
  await page.getByTestId('pay-save').click()
  await expect(page.locator('.toast').last()).toContainText(`${ex} is kept as an advance`)
  // open this payment by its number: in a full run other payments of 100.00 can sit above it
  const payNo = (await page.locator('.toast').last().innerText()).match(/Supplier payment (\S+) recorded/)![1]
  await closeAll(page)
  await page.goto('/#/finance/supplier-payments')
  // click the payment's own number: the middle of the row can be its bill's link, which opens the bill instead
  await page.getByRole('cell', { name: payNo, exact: true }).first().click()
  await expect(page.getByTestId('pay-split')).toContainText(`Allocated AED ${tot.toFixed(2)}`)
  await expect(page.getByTestId('pay-split')).toContainText(`Unallocated AED ${ex}`)
  await shot(page, 'uat-f09-payment-split')
})

test('F11: an empty bill names the fields to fill, never a schema message', async ({ page }) => {
  await signIn(page, 'layla')
  await page.keyboard.press('F9')
  await page.locator('.drawer').last().getByRole('tab', { name: 'Expense (no PO)' }).click()
  await pickFirst(page, 'bill-supplier')
  await page.getByTestId('bill-save').click()
  const t = page.locator('.toast').last()
  await expect(t).toContainText(/Fill in the required fields: .*Supplier invoice no\..*Amount before VAT/)
  await expect(t).not.toContainText(/Too small|expected string/)
  await expect(page.locator('.drawer').last().locator('.field-req').first()).toBeVisible()
  await shot(page, 'uat-f11-bill-required-fields')
})

test('F12 and F13: on a phone the menu closes when a form opens; Escape on a filled invoice asks before discarding', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  // F12: menu > Transactions opens the group and the menu stays; a screen picked from it closes the menu
  await page.getByTestId('mtab-menu').click()
  await expect(page.locator('.mob-sheet')).toBeVisible()
  await page.locator('.mob-sheet').getByTestId('nav-transactions').click()
  await expect(page.locator('.mob-sheet')).toBeVisible()
  await page.locator('.mob-sheet').getByTestId('tnav-home').click()
  await expect(page.locator('.mob-sheet')).toHaveCount(0)
  // menu open, then a new entry form (F9 = new bill): the menu closes and the form is on top
  await page.getByTestId('mtab-menu').click()
  await expect(page.locator('.mob-sheet')).toBeVisible()
  await page.keyboard.press('F9')
  await expect(page.locator('.drawer').last()).toBeVisible()
  await expect(page.locator('.mob-sheet')).toHaveCount(0)
  await shot(page, 'uat-f12-phone-form-not-covered')
  await closeAll(page)
  // F13: a filled invoice: Escape asks; Keep editing keeps the lines; Discard closes
  await page.setViewportSize({ width: 1280, height: 860 })
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  // keep the store the form opened with: picking a customer can bring their usual store (UX review 11 Dec, problem 11)
  const shipFrom308 = await page.getByTestId('so-wh').inputValue()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  if (shipFrom308) await page.getByTestId('so-wh').selectOption(shipFrom308)
  await addItem(page, 'LED-12')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('discard-keep')).toBeVisible()
  await shot(page, 'uat-f13-discard-question')
  await page.getByTestId('discard-keep').click()
  await expect(page.locator('.drawer').last()).toContainText('LED-12')
  await page.keyboard.press('Escape')
  await page.getByTestId('discard-yes').click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  // an empty form still closes at once
  await page.getByTestId('inv-new').click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('discard-keep')).toHaveCount(0)
  await expect(page.locator('.drawer')).toHaveCount(0)
})

test('F14: a link opened while signed out (#/finance/bills or /finance/bills) is where sign-in lands', async ({ page }) => {
  for (const link of ['/#/finance/bills', '/finance/bills']) {
    await page.context().clearCookies()
    await page.goto(link)
    await page.getByTestId('login-email').fill('arjun@marwacoast.example')
    await page.getByTestId('login-password').fill(PW)
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    await expect(page).toHaveURL(/#\/finance\/bills$/)
    await expect(page.locator('main h1').first()).toContainText(/Bills/i)
  }
  await shot(page, 'uat-f14-lands-on-bills')
  // a plain sign-in still opens Reports
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill('arjun@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  // Home has its own address now, so a shared #/reports link can open Reports (UX review 11 Dec, problem 5)
  await expect(page).toHaveURL(/#\/reports\/home$/)
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByTestId('breadcrumbs')).not.toContainText('Reports')
})

test('UX review 11 Dec, problem 5: a shared #/reports link opens the Report Library after sign-in; the trail is built from the real route', async ({ page }) => {
  await page.context().clearCookies()
  await page.goto('/#/reports')
  await page.getByTestId('login-email').fill('arjun@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page).toHaveURL(/#\/reports\/report-hub$/)
  await expect(page.getByTestId('home-page')).toHaveCount(0)
  await expect(page.getByTestId('breadcrumbs')).toContainText('Report Library')
  await shot(page, 'ux5-shared-reports-link-opens-library')
  // Home from the trail: the trail reads Home alone, never "Home › Reports › Home"
  await page.getByTestId('breadcrumbs').getByRole('button', { name: 'Home' }).click()
  await expect(page).toHaveURL(/#\/reports\/home$/)
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByTestId('breadcrumbs')).not.toContainText('Reports')
  await shot(page, 'ux5-home-trail')
  // a report's trail: Home › Reports › the report; Reports opens the Report Library
  await page.goto('/#/reports/mis')
  await expect(page.getByTestId('breadcrumbs')).toContainText('Executive MIS')
  await page.getByTestId('breadcrumbs').getByRole('button', { name: 'Reports' }).click()
  await expect(page).toHaveURL(/#\/reports\/report-hub$/)
})

test('UX review 11 Dec, problem 6: buttons show only as the valid next step', async ({ page }) => {
  await signIn(page, 'layla') // Finance views sales but no longer raises invoices (role: sales view and export)
  // the new invoice: Post is off until there is a customer and a line, and says what is missing
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('inv-save')).toBeDisabled()
  await expect(page.getByTestId('save-missing')).toHaveText('Add a customer and an item line to post the invoice.')
  await shot(page, 'ux6-new-invoice-empty')
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await expect(page.getByTestId('save-missing')).toHaveText('Add an item line to post the invoice.')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  const dlg = page.getByRole('dialog')
  await dlg.locator('input[type=number]').first().fill('1')
  await expect(page.getByTestId('save-missing')).toHaveCount(0)
  await expect(page.getByTestId('inv-save')).toBeEnabled()
  await shot(page, 'ux6-new-invoice-ready')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  // the posted invoice: no greyed Delete, the way to reverse it instead
  const dr = page.locator('.drawer').last()
  // BR-105: for the Owner and Finance the note also names the delivery made with it (Delete with a reason once it is gone)
  await expect(dr.getByTestId('rec-delete-blocked').or(dr.getByTestId('posted-delete-blocked'))).toBeVisible()
  await expect(dr.getByTestId('rec-delete')).toHaveCount(0)
  await expect(dr.getByTestId('posted-delete')).toHaveCount(0)
  await expect(dr.getByTestId('inv-reverse')).toHaveText('Reverse with credit note')
  await shot(page, 'ux6-posted-invoice-reverse')
  await dr.getByTestId('inv-reverse').click()
  await expect(page.locator('.drawer').last()).toContainText(/Return goods on INV-/)
  // the Report Library: no Export or WhatsApp until a report is open
  await page.goto('/#/reports/report-hub')
  await expect(page.getByTestId('report-share')).toHaveCount(0)
  await shot(page, 'ux6-report-library-no-share')
  await page.goto('/#/reports/mis')
  await expect(page.getByTestId('report-share')).toBeVisible()
})

test('UX review 11 Dec, problem 7: an unpaid invoice has one stepper and Receive payment in the footer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await signIn(page, 'layla') // Finance views sales but no longer raises invoices (role: sales view and export)
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByRole('dialog').locator('input[type=number]').first().fill('1')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  const dr = page.locator('.drawer').last()
  // one stepper: the shared chain (UAT 11 Dec) carries the payment step, and no second stepper is drawn
  // a direct invoice (no sales order) shows the same chain as its steps (inv-steps); one from an order shows inv-journey
  await expect(dr.locator('[data-testid="inv-journey"], [data-testid="inv-steps"]').first()).toBeVisible()
  await expect(dr.getByTestId('doc-steps')).toHaveCount(1)
  await expect(dr.getByTestId('journey-paid')).toContainText('open')
  // Receive payment is in the footer, in view without scrolling, and takes you to the form
  await expect(dr.getByTestId('inv-receive')).toBeInViewport()
  await shot(page, 'ux7-unpaid-invoice-footer')
  await dr.getByTestId('inv-receive').click()
  await expect(dr.getByTestId('inv-pay-amount')).toBeFocused()
  await expect(dr.getByTestId('inv-pay-save')).toBeInViewport()
  const box = await dr.getByTestId('inv-pay-save').boundingBox(), body = await dr.locator('.drawer-body').boundingBox()
  expect(box!.x + box!.width).toBeLessThanOrEqual(body!.x + body!.width) // the button no longer runs past the edge
  await shot(page, 'ux7-payment-form')
  await dr.getByTestId('inv-pay-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Receipt \S+ of .* recorded against INV-/)
  // paid: the step is done and its button goes
  await expect(dr.getByTestId('inv-receive')).toHaveCount(0)
  await expect(dr.getByTestId('journey-paid')).toContainText('Settled')
  await shot(page, 'ux7-paid')
})

test('UX review 11 Dec, problem 11: Ship from follows the customer; the item picker shows what the store has', async ({ page }) => {
  await signIn(page, 'layla') // Finance views sales but no longer raises invoices (role: sales view and export)
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  // with All branches and no store picked by hand, a customer with past orders brings their usual store, and says so
  if (await page.getByTestId('so-wh-from').count()) {
    await expect(page.getByTestId('so-wh-from')).toHaveText('Usual store for Desert Rose Interiors')
    await expect(page.getByTestId('so-wh')).not.toHaveValue('')
  }
  await shot(page, 'ux11-ship-from-customer')
  // a store picked by hand stays when the customer changes
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await expect(page.getByTestId('so-wh-from')).toHaveCount(0)
  await page.getByTestId('so-customer').selectOption({ label: 'Al Majaz Electrical Works' })
  await expect(page.getByTestId('so-wh')).toHaveValue('WH-DXB-MAIN')
  // the Add item picker shows what that store has available, as you look
  await expect(page.getByTestId('line-add-item').locator('option[value="LED-12"]')).toHaveText(/^LED-12 · .+ · -?[\d,.]+ available$/)
  await shot(page, 'ux11-item-picker-stock')
})

test('UX review 11 Dec, problem 9: one Needs attention list, one breadcrumb and one branch picker per page', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/home')
  await expect(page.getByTestId('hw-attention')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Needs attention/ })).toHaveCount(1)
  // the list is not cut off by an inner scroll
  const body = page.getByTestId('hw-attention').locator('.hw-body')
  expect(await body.evaluate(e => e.scrollHeight <= e.clientHeight + 1)).toBe(true)
  await shot(page, 'ux9-home-one-attention-list')
  for (const r of ['mis', 'profitability']) {
    await page.goto(`/#/reports/${r}`)
    await expect(page.getByTestId('breadcrumbs')).toBeVisible()
    await expect(page.locator('.mis-crumbs')).toHaveCount(0)
    await expect(page.getByTestId('exec-branch')).toHaveCount(0)
    await expect(page.getByTestId('mis-branch')).toHaveCount(0)
    await expect(page.getByTestId('branch-select')).toBeVisible()
    await shot(page, `ux9-${r}-one-trail-one-branch`)
  }
})

test('UX review 11 Dec, problem 10: Report builder is listed once; header icons carry a label', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla') // Settings and Transfer need rights Finance no longer has
  await page.goto('/#/reports/report-hub')
  await expect(page.getByTestId('lib-builder')).toBeVisible()
  await expect(page.getByTestId('hub-builder')).toHaveCount(0)
  for (const [id, label] of [['settings-btn', 'Settings'], ['notif-btn', 'Alerts'], ['quick-actions', 'Quick actions'], ['find-process', 'Find a process'], ['recent-btn', 'Recent']]) await expect(page.getByTestId(id)).toContainText(label)
  await shot(page, 'ux10-header-labels')
})

test('UX review 11 Dec, problem 12: on a phone an invoice is a compact row, More shows the rest; Home puts the KPIs first', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices')
  const row = page.locator('.dt-rowcards tbody tr').first()
  await expect(row.locator('td[data-card="title"]')).toBeVisible()
  await expect(row.locator('td[data-card="status"]')).toBeVisible()
  await expect(row.locator('td[data-card="party"]')).toBeVisible()
  await expect(row.locator('td[data-card="amount"]')).toBeVisible()
  // the other columns wait behind More, and every one is there with its name when it is opened (UX-012 kept)
  await expect(row.locator('td[data-card="more"]').first()).toBeHidden()
  const short = (await row.boundingBox())!.height
  expect(short).toBeLessThan(125) // 110 before the paid-so-far bar under the status (graphics, 12 Dec) added one short line
  await shot(page, 'ux12-invoices-compact')
  await row.getByTestId('card-more').click()
  await expect(row.locator('td[data-card="more"]').first()).toBeVisible()
  await expect(row.getByTestId('card-more')).toHaveText('Less')
  await shot(page, 'ux12-invoices-more')
  // the row still opens the invoice
  await row.locator('td[data-card="title"]').click()
  await expect(page.locator('.drawer').last()).toBeVisible()
  // Home: a short header, then the KPIs, then the search
  await page.goto('/#/reports/home')
  const kpis = page.getByTestId('home-kpis')
  await expect(kpis).toBeVisible()
  const head = await page.locator('.hd-head').boundingBox()
  expect(head!.height).toBeLessThan(300) // one more line when the user also has quick actions and a warehouse picker (data from earlier specs)
  const search = page.locator('.home-search-wrap')
  if (await search.count()) expect((await kpis.boundingBox())!.y).toBeLessThan((await search.boundingBox())!.y)
  await shot(page, 'ux12-home-phone')
})

test('UX review 11 Dec, problem 13: empty columns start hidden behind Columns; Open stays on every row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await signIn(page, 'layla') // Settings and Transfer need rights Finance no longer has
  await page.goto('/#/inventory/items')
  const cols = page.getByTestId('list-columns')
  await expect(cols).toBeVisible()
  // a column with nothing in any row is listed as empty and left off the table until it is ticked
  await cols.locator('summary').click()
  const emptyOnes = cols.locator('label', { hasText: 'empty' })
  const n = await emptyOnes.count()
  await shot(page, 'ux13-items-columns')
  if (n) {
    const name = (await emptyOnes.first().innerText()).replace(/(mostly )?empty$/, '').trim() // "mostly empty" once a few rows have a value
    await expect(page.locator('.table-card thead th', { hasText: name })).toHaveCount(0)
    await emptyOnes.first().locator('input').check()
    await expect(page.locator('.table-card thead th', { hasText: name })).toHaveCount(1)
    await cols.getByTestId('cols-reset').click()
    await expect(page.locator('.table-card thead th', { hasText: name })).toHaveCount(0)
  }
  await cols.locator('summary').click()
  // the row's Open button shows without hovering; Transfer still shows on hover
  const row = page.locator('tbody tr', { has: page.getByRole('cell', { name: 'LED-12', exact: true }) }).first()
  await page.mouse.move(0, 0)
  await expect(row.getByRole('button', { name: 'Open LED-12' })).toBeVisible()
  await row.hover()
  await expect(row.getByRole('button', { name: 'Transfer LED-12' })).toBeVisible()
  await shot(page, 'ux13-items-key-action')
  // Profitability by item opens on its key columns; the rest are one tick away
  await page.goto('/#/reports/profitability')
  await page.getByTestId('mis-view-item').click()
  const mc = page.getByTestId('mis-table').getByTestId('list-columns')
  if (await mc.count()) {
    expect(await page.getByTestId('mis-table').locator('thead th').count()).toBeLessThan(12)
    await shot(page, 'ux13-profit-by-item')
  }
})

test('UX review 11 Dec, problem 14: one date style for periods, sentence case in Start new, item data checks', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  await signIn(page, 'arjun')
  // Home's period reads like every report: "12 Nov – 11 Dec 2026", the year once
  await page.goto('/#/reports/home')
  await expect(page.getByTestId('home-dates')).toHaveText(/^\d{2} [A-Z][a-z]{2}( \d{4})? – \d{2} [A-Z][a-z]{2} \d{4}$/)
  await shot(page, 'ux14-home-period')
  // Start new in the Transactions menu: "New sales order", not "New Sales Order"
  await switchToFourMenus(page) // the areas are in the four-menu Transactions (every-module menus are the default since 13 Dec)
  await page.getByTestId('topnav-transactions').click()
  await page.getByTestId('tnav-purchase').click()
  await expect(page.getByTestId('taside-new-purchase-order')).toHaveText('New purchase order')
  await shot(page, 'ux14-start-new-sentence-case')
  await page.keyboard.press('Escape')
  // the Items list points at items to check, and changes nothing
  await page.goto('/#/inventory/items')
  const checks = page.getByTestId('item-checks')
  if (await checks.count()) {
    await checks.getByTestId('item-checks-toggle').click()
    await expect(checks.locator('li').first()).toBeVisible()
    await shot(page, 'ux14-item-checks')
  }
})

test('F15: on a phone (390 wide) the invoice controls are 44px touch targets, the header is one line and lines are cards', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  // keep the store the form opened with: picking a customer can bring their usual store (UX review 11 Dec, problem 11)
  const shipFrom591 = await page.getByTestId('so-wh').inputValue()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  if (shipFrom591) await page.getByTestId('so-wh').selectOption(shipFrom591)
  await addItem(page, 'LED-12')
  const dr = page.locator('.drawer').last()
  const h = async (sel: string) => (await dr.locator(sel).first().boundingBox())!.height
  for (const sel of ['[data-testid=so-wh]', '[data-testid=so-salesman]', '[data-testid=qty-LED-12]', '[aria-label="Remove LED-12"]', '[data-testid=inv-save]']) expect(await h(sel), sel).toBeGreaterThanOrEqual(44)
  // the line is a card: no column headings, the line fits the screen without sideways scrolling
  await expect(dr.locator('.line-cards thead')).toBeHidden()
  const row = (await dr.locator('.line-cards tbody tr').first().boundingBox())!
  expect(row.x + row.width).toBeLessThanOrEqual(390)
  // the header is one line
  expect((await dr.locator('.drawer-head h2').boundingBox())!.height).toBeLessThan(34)
  await shot(page, 'uat-f15-phone-invoice')
  await page.keyboard.press('Escape')
  await page.getByTestId('discard-yes').click()
})

test('F16: in Arabic the General Ledger shows its controls, headings and empty state in Arabic', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/ledger')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const main = page.locator('main')
  await expect(main.locator('h1')).toHaveText('دفتر الأستاذ العام')
  for (const ar of ['الحساب', 'الفترة', 'منذ بداية السنة', 'الرصيد الافتتاحي', 'المستند', 'البيان', 'مدين', 'دائن', 'الرصيد']) await expect(main).toContainText(ar)
  for (const en of ['Every posting', 'Period', 'Opening AED', 'Description', 'Year to date']) await expect(main).not.toContainText(en)
  await expect(page.getByText('كل المستندات').first()).toBeVisible()
  await shot(page, 'uat-f16-general-ledger-arabic')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test('8 Dec requests: one export bar (Export menu and Print; no separate PDF, Excel or CSV), Recent records, files attached while entering an invoice', async ({ page }) => {
  await signIn(page, 'layla')
  // export: the trial balance has one Export (Excel, PDF, CSV, HTML in its menu) and Print, and no Export CSV (9 Dec 2026)
  await page.goto('/#/finance/trial-balance')
  await page.getByTestId('share-export').click()
  await expect(page.getByTestId('share-export-menu').getByRole('menuitem')).toHaveText(['Excel', 'PDF', 'CSV', 'HTML'])
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0)
  await shot(page, 'req-export-bar')
  // a new invoice with the customer's LPO attached before saving
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('att-pick-file').setInputFiles({ name: 'LPO-4471.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 QA test LPO') })
  await expect(page.getByTestId('att-pending-row')).toContainText('LPO-4471.pdf')
  await shot(page, 'req-attach-on-new-invoice')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/supporting document attached|Sales invoice/)
  await expect(page.getByTestId('att-row')).toContainText('LPO-4471.pdf')
  const invTitle = (await page.locator('.drawer').last().locator('h2').innerText()).split(/\s/)[0]!
  await closeAll(page)
  // Recent: the invoice and an item, newest first; a click opens it again
  await page.goto('/#/inventory/items')
  await page.getByRole('row', { name: /LED-12/ }).first().click()
  await closeAll(page)
  await page.getByTestId('recent-btn').click()
  const rows = page.getByTestId('recent-row')
  await expect(rows.first()).toContainText('LED-12')
  await expect(rows.first()).toContainText('Item')
  await expect(rows.nth(1)).toContainText(invTitle)
  await expect(rows.nth(1)).toContainText('Sales invoice')
  await shot(page, 'req-recent-menu')
  await rows.nth(1).click()
  await expect(page.locator('.drawer').last()).toContainText(invTitle)
  await closeAll(page)
  await page.getByTestId('recent-btn').click()
  await page.getByTestId('recent-clear').click()
  await expect(page.getByTestId('recent-row')).toHaveCount(0)
})

test('8 Dec requests: profile pages for a customer, a supplier and an item, with Edit, Print and PDF, for the Owner and for Sales', async ({ page }) => {
  await signIn(page, 'layla')
  // realistic history on a fresh database: an invoice for Desert Rose (2 x LED-12, delivered)
  const c2 = await apiGet<{ name: string }>(page, '/customers/c2')
  expect(c2.name).toBe('Desert Rose Interiors')
  expect((await page.request.post('/api/sales-invoices', { data: { customerId: 'c2', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: '2', unitPrice: '38' }] } })).status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const printed = async () => {
    await expect(page.locator('[data-testid="print-frame"][data-doc="profile"]').last()).toBeAttached()
    return page.locator('[data-testid="print-frame"][data-doc="profile"]').last().contentFrame().locator('body').innerText()
  }
  // customer: the detail panel keeps its buttons and adds Profile
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  await expect(page.locator('.drawer').last().getByRole('button', { name: 'Edit details' })).toBeVisible()
  await page.getByTestId('party-profile').click()
  const prof = page.getByTestId('profile')
  await expect(prof).toBeVisible()
  await expect(prof).toContainText('Balance due')
  await expect(prof).toContainText('Credit limit')
  await expect(page.getByTestId('profile-tx').locator('tbody tr').first()).not.toContainText('No transactions')
  await shot(page, 'req-profile-customer')
  // the type filter narrows the list to invoices only
  await page.getByTestId('profile-filter').selectOption('Invoice')
  const types = await page.getByTestId('profile-tx').locator('tbody tr td:nth-child(2)').allInnerTexts()
  expect(types.length).toBeGreaterThan(0)
  expect(new Set(types)).toEqual(new Set(['Invoice']))
  // a row opens its document on top of the profile
  const no = await page.getByTestId('profile-tx').locator('tbody tr').first().locator('td').nth(2).innerText()
  await page.getByTestId('profile-tx').locator('tbody tr').first().click()
  await expect(page.locator('.drawer').last()).toContainText(no)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('profile')).toBeVisible()
  // Print and PDF send the profile sheet to the printer
  await page.getByTestId('profile-print').click()
  expect(await printed()).toContain('Desert Rose Interiors')
  await page.getByTestId('profile-export').click()
  await page.getByTestId('profile-export-pdf').click()
  await expect(page.locator('.toast').last()).toContainText('Save as PDF')
  // Edit opens the customer form
  await page.getByTestId('profile-edit').click()
  await expect(page.locator('.drawer').last()).toContainText('Edit Desert Rose Interiors')
  await shot(page, 'req-profile-customer-edit')
  await closeAll(page)

  // supplier
  await page.goto('/#/masters/suppliers')
  await page.locator('table.dt tbody tr').first().click()
  await page.getByTestId('party-profile').click()
  await expect(page.getByTestId('profile')).toContainText('Payable')
  await expect(page.getByTestId('profile')).toContainText('Open purchase orders')
  await shot(page, 'req-profile-supplier')
  await page.getByTestId('profile-print').click()
  expect(await printed()).toContain('Payable')
  await closeAll(page)

  // item: stock position, movements and the item's own actions
  await page.goto('/#/inventory/items')
  await page.getByRole('row', { name: /LED-12/ }).first().click()
  await page.getByTestId('item-profile').click()
  await expect(page.getByTestId('profile')).toContainText('On hand')
  await expect(page.getByTestId('profile')).toContainText('Stock by warehouse')
  await expect(page.getByTestId('profile-tx').locator('tbody tr').first()).not.toContainText('No transactions')
  await shot(page, 'req-profile-item')
  await page.getByTestId('profile-print').click()
  expect(await printed()).toContain('LED-12')
  await page.getByTestId('profile-edit').click()
  await expect(page.locator('.drawer').last()).toContainText('Edit LED-12')
  await closeAll(page)
  // Recent lists the profile
  await page.getByTestId('recent-btn').click()
  await expect(page.getByTestId('recent-row').filter({ hasText: 'Item profile' }).first()).toContainText('LED-12')
  await page.keyboard.press('Escape')

  // Sales: may edit the customer and raise an invoice, but cannot receive money or change items
  await page.context().clearCookies()
  await signIn(page, 'aisha')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  await page.getByTestId('party-profile').click()
  await expect(page.getByTestId('profile-edit')).toBeEnabled()
  await expect(page.getByTestId('profile-new-invoice')).toBeEnabled()
  const recv = page.getByTestId('profile-receive')
  await expect(recv).toHaveCount(0) // a step the sales role cannot take is not shown (UI gap audit)
  await shot(page, 'req-profile-customer-sales-role')
  await closeAll(page)
  await page.goto('/#/inventory/items')
  await page.getByRole('row', { name: /LED-12/ }).first().click()
  await page.getByTestId('item-profile').click()
  await expect(page.getByTestId('profile-edit')).toHaveCount(0) // sales cannot change items: no Edit (UI gap audit)
  await expect(page.getByTestId('profile-print')).toBeEnabled()
  await shot(page, 'req-profile-item-sales-role')
})

test('8 Dec request: no Low Stock or Transfers shortcut in the top bar; both screens still open from the menus', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.locator('.topbar')).toBeVisible()
  await expect(page.getByTestId('pin-report:low-stock')).toHaveCount(0)
  await expect(page.getByTestId('pin-inventory:transfers')).toHaveCount(0)
  await shot(page, 'req-topbar-no-low-stock-pins')
  // still reachable: the Quick Actions panel lists both screens
  await page.getByTestId('quick-actions').click()
  const panel = page.locator('.qa-panel, [role="dialog"]').last()
  await expect(panel.getByText('Low Stock', { exact: true }).first()).toBeVisible()
  await expect(panel.getByText(/Transfer/).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await page.goto('/#/reports/low-stock')
  await expect(page.locator('h1, h2').filter({ hasText: /Low Stock/i }).first()).toBeVisible()
  await page.goto('/#/inventory/transfers')
  await expect(page.locator('h1, h2').filter({ hasText: /Transfer/i }).first()).toBeVisible()
})

test('8 Dec request: Quick Create offers a sales invoice and a purchase bill, each opening its entry form; Sales sees only the invoice (now under Transactions › Start new, 9 Dec)', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.getByTestId('quick-create')).toHaveCount(0)
  await page.getByTestId('topnav-transactions').click()
  await expect(page.locator('[data-testid^="taside-qc-"]', { hasText: 'Sales Invoice' })).toBeVisible()
  await expect(page.locator('[data-testid^="taside-qc-"]', { hasText: 'Purchase Bill' })).toBeVisible()
  await expect(page.locator('[data-testid^="taside-qc-"]', { hasText: 'Stock Transfer' })).toBeVisible()
  await shot(page, 'req-quick-create-invoice-bill')
  await page.locator('[data-testid^="taside-qc-"]', { hasText: 'Sales Invoice' }).click()
  await expect(page.getByTestId('so-customer')).toBeVisible()
  await closeAll(page)
  await startNew(page, 'Purchase Bill')
  await expect(page.locator('.drawer').last()).toContainText(/bill/i)
  await shot(page, 'req-quick-create-bill-form')
  await closeAll(page)
  await page.context().clearCookies()
  await signIn(page, 'aisha')
  await page.getByTestId('topnav-transactions').click()
  await expect(page.locator('[data-testid^="taside-qc-"]', { hasText: 'Sales Invoice' })).toBeVisible()
  await expect(page.locator('[data-testid^="taside-qc-"]', { hasText: 'Purchase Bill' })).toHaveCount(0)
})

test('8 Dec request: global search on the home page and in the top bar finds masters and documents, grouped, one click to open; Sales sees only its own', async ({ page }) => {
  await signIn(page, 'layla')
  // a bill and an invoice to find (documents the old in-browser search did not cover)
  const ref = `QA-SRCH-${Date.now() % 100000}`
  const b = await page.request.post('/api/purchase-bills', { data: { supplierId: 's2', supplierInvoiceNo: ref, branchId: 'BR-DXB', date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), notes: 'QA TEST search', lines: [{ account: '6200', description: 'QA TEST freight', qty: '1', unitPrice: '50.00' }] } })
  expect(b.status()).toBe(200)
  const bill = await b.json() as { id: string; docNo: string }
  const inv = await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: '1', unitPrice: '38' }] } })).json() as { id: string; docNo: string }
  await page.goto('/#/reports/home')
  // home page: the big box, grouped results
  const home = page.getByTestId('home-search')
  await expect(home).toBeVisible()
  // one search on the home page: the top bar's box steps aside there, and Ctrl+K goes to the big box
  await expect(page.getByTestId('global-search')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(home).toBeFocused()
  await home.fill('LED')
  await expect(page.locator('.search-home .search-group').first()).toBeVisible()
  await expect(page.locator('.search-home .search-group', { hasText: 'Items' })).toBeVisible()
  await shot(page, 'req-search-home-grouped')
  // a supplier's own invoice number finds the bill; one click opens it
  await home.fill(ref)
  await expect(page.locator('.search-home .search-group', { hasText: 'Purchase bills' })).toBeVisible()
  await page.locator('.search-home .search-hit', { hasText: bill.docNo }).click()
  await expect(page.locator('.drawer').last()).toContainText(bill.docNo)
  await shot(page, 'req-search-opens-bill')
  await closeAll(page)
  // top bar, on any other screen: an invoice number
  await page.goto('/#/sales/invoices')
  await page.getByTestId('global-search').fill(inv.docNo)
  await expect(page.locator('.topbar .search-group', { hasText: 'Sales invoices' })).toBeVisible()
  await page.getByTestId('global-search').press('Enter')
  await expect(page.locator('.drawer').last()).toContainText(inv.docNo)
  await closeAll(page)
  // Sales (Dubai and Abu Dhabi): no bills at all, and the Sharjah invoice is not found
  await page.context().clearCookies()
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('global-search').fill(ref)
  await expect(page.locator('.topbar .search-empty')).toContainText('No matches')
  await page.getByTestId('global-search').fill(inv.docNo)
  await expect(page.locator('.topbar .search-empty')).toContainText('No matches')
  await shot(page, 'req-search-sales-role-branch')
})

test('8 Dec request: list pages search, filter by date range, sort by column and page through 50 at a time, keeping their own filters', async ({ page }) => {
  await signIn(page, 'layla')
  // 55 invoices today for one customer, so the list runs past one page
  for (let i = 0; i < 55; i++) expect((await page.request.post('/api/sales-invoices', { data: { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: String(30 + i) }] } })).status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/invoices')
  const rows = page.locator('.table-card table.dt tbody tr')
  await expect(page.getByTestId('grid-pager')).toBeVisible()
  await expect(rows).toHaveCount(50)
  const count = Number((await page.locator('.chips-count').first().innerText()).match(/\d+/)![0])
  expect(count).toBeGreaterThanOrEqual(55)
  await expect(page.getByTestId('grid-page')).toHaveText(`1 / ${Math.ceil(count / 50)}`)
  await shot(page, 'req-grid-page-1')
  await page.getByTestId('grid-next').click()
  await expect(rows).toHaveCount(Math.min(50, count - 50)) // earlier files may have left more than two pages
  await page.getByTestId('grid-prev').click()
  await expect(rows).toHaveCount(50)
  // newest first: the last invoice saved is at the top of page 1
  const todayTxt = await rows.first().locator('td').nth(1).innerText()
  // date range: Today keeps only today's invoices (55 or more); Last month none of them; a custom range of today, the same as Today
  const n = async () => Number((await page.locator('.chips-count').first().innerText()).match(/\d+/)![0])
  await page.getByTestId('grid-date').selectOption('Today')
  await expect.poll(n).toBeGreaterThanOrEqual(55)
  const todayN = await n()
  for (const t of await rows.locator('td:nth-child(2)').allInnerTexts()) expect(t).toBe(todayTxt)
  await page.getByTestId('grid-date').selectOption('Last month')
  await expect.poll(n).toBeLessThan(todayN)
  for (const t of await rows.locator('td:nth-child(2)').allInnerTexts()) expect(t).not.toBe(todayTxt)
  await page.getByTestId('grid-date').selectOption('Custom')
  const d = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10) // today in Dubai, where the screens run
  await page.getByTestId('grid-from').fill(d)
  await page.getByTestId('grid-to').fill(d)
  await expect.poll(n).toBe(todayN)
  await shot(page, 'req-grid-custom-range')
  await page.getByTestId('grid-date').selectOption('All dates')
  // search: the customer's name narrows the list
  const c3 = (await apiGet<{ name: string }>(page, '/customers/c3')).name
  await page.getByTestId('grid-search').fill(c3)
  await expect(rows.first()).toContainText(c3)
  for (const t of await rows.allInnerTexts()) expect(t).toContain(c3)
  // sort by a column header: invoice number ascending then descending
  await page.getByTestId('grid-search').fill('')
  const header = page.locator('.table-card thead th button.th-btn').first()
  await header.click()
  const first = await rows.first().locator('td').first().innerText()
  await header.click()
  const firstDesc = await rows.first().locator('td').first().innerText()
  expect(first.localeCompare(firstDesc, undefined, { numeric: true })).toBeLessThan(0)
  await shot(page, 'req-grid-sorted')
  // other lists have the same tools
  for (const r of ['/#/procurement/orders', '/#/masters/customers', '/#/finance/bills', '/#/finance/receipts']) {
    await page.goto(r)
    await expect(page.getByTestId('grid-search')).toBeVisible()
  }
  await expect(page.getByTestId('grid-date')).toBeVisible()
  await shot(page, 'req-grid-receipts')
})

test('8 Dec design polish: statuses carry an icon as well as colour, cards 12px and controls 8px, no gradient on working screens', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  const green = page.locator('.table-card .badge-green').first()
  await expect(green).toBeVisible()
  await expect(green.locator('svg.badge-ico')).toHaveCount(1)
  await shot(page, 'req-design-polish-status-icons')
  // a blue (open) status stays a plain label
  await page.goto('/#/sales/invoices')
  await expect(page.locator('.table-card')).toBeVisible()
  const blue = page.locator('.table-card .badge-blue').first()
  if (await blue.count()) await expect(blue.locator('svg.badge-ico')).toHaveCount(0)
  const sizes = () => page.evaluate(() => ({
    card: getComputedStyle(document.querySelector('.table-card')!).borderRadius,
    btn: getComputedStyle(document.querySelector('.page-head .btn, .btn')!).borderRadius,
    toolbarPad: getComputedStyle(document.querySelector('.toolbar')!).paddingLeft,
  }))
  // Daylight is the default look since 10 Dec: its cards are 14px (the user's brief: 12 to 16px corners); the company theme keeps 12px
  await page.getByTestId('user-menu').click(); await page.getByTestId('look-daylight').click() // an earlier file may have changed her look
  expect(await sizes()).toEqual({ card: '14px', btn: '8px', toolbarPad: '16px' })
  await page.getByTestId('user-menu').click(); await page.getByTestId('look-company').click()
  expect(await sizes()).toEqual({ card: '12px', btn: '8px', toolbarPad: '16px' })
  await page.getByTestId('user-menu').click(); await page.getByTestId('look-daylight').click()
  await shot(page, 'req-design-polish-invoices')
  await page.goto('/#/reports/home')
  await shot(page, 'req-design-polish-home')
})

test('8 Dec request: customer, supplier and item names link to their profile pages in lists, documents and reports', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c2', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: '1', unitPrice: '38' }] } })).json() as { id: string; docNo: string }
  const ref = `QA-LINK-${Date.now() % 100000}`
  expect((await page.request.post('/api/purchase-bills', { data: { supplierId: 's2', supplierInvoiceNo: ref, branchId: 'BR-DXB', date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), lines: [{ account: '6200', description: 'QA TEST', qty: '1', unitPrice: '20.00' }] } })).status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const profile = page.getByTestId('profile')
  // a list: the customer on an invoice row opens the customer's profile, not the invoice
  await page.goto('/#/sales/invoices')
  const row = page.getByRole('row', { name: new RegExp(inv.docNo) }).first()
  await row.getByTestId('profile-link-customers').click()
  await expect(profile).toContainText('Balance due')
  await expect(page.locator('.drawer')).toHaveCount(1)
  await shot(page, 'req-link-list-to-customer-profile')
  await closeAll(page)
  // a document: the customer in the invoice header and the SKU on its line
  await row.locator('td').first().click()
  const dv = page.locator('.drawer').last()
  await expect(dv).toContainText(inv.docNo)
  await dv.getByTestId('profile-link-customers').first().click()
  await expect(profile).toBeVisible(); await expect(page.locator('.drawer').last()).toContainText('Desert Rose Interiors')
  await page.keyboard.press('Escape')
  // 18 Dec (client): the item on a document line opens its profile in a new tab, so the document stays as it is
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.locator('.drawer').last().getByTestId('item-link').first().click()])
  await tab.waitForLoadState()
  await expect(tab.locator('.drawer').last()).toContainText('LED-12')
  await expect(tab.getByTestId('profile')).toContainText('On hand')
  await shot(tab, 'req-link-invoice-line-to-item-profile')
  await tab.close()
  await expect(page.locator('.drawer').last()).toContainText(inv.docNo)
  await closeAll(page)
  // bills: the supplier
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(ref) }).first().getByTestId('profile-link-suppliers').click()
  await expect(profile).toContainText('Payable')
  await closeAll(page)
  // masters: the customer's name in the customer list
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().getByTestId('profile-link-customers').click()
  await expect(profile).toBeVisible(); await expect(page.locator('.drawer').last()).toContainText('Desert Rose Interiors')
  await closeAll(page)
  // a report: the SKU in stock on hand
  await page.goto('/#/reports/stock-valuation')
  // reports already link the SKU to the item panel (the low-stock transfer starts there); its Profile button is one click on
  await page.locator('.table-card').getByRole('button', { name: 'LED-12', exact: true }).first().click()
  await page.getByTestId('item-profile').click()
  await expect(profile).toContainText('On hand')
  await shot(page, 'req-link-report-to-item-profile')
})

test('8 Dec request: paging, sorting and search on every grid: a report, a master list, and the transactions on a profile; printing keeps every row', async ({ page }) => {
  await signIn(page, 'layla')
  // 30 invoices for one customer: the profile's transactions run to two pages of 25
  for (let i = 0; i < 30; i++) expect((await page.request.post('/api/sales-invoices', { data: { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: '1', unitPrice: String(20 + i) }] } })).status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // a report table: stock on hand lists more than 50 rows; pages of 50, sorting by a header, a search box
  await page.goto('/#/reports/stock-valuation')
  const tc = page.locator('.table-card').last()
  await expect(tc.getByTestId('grid-pager')).toBeVisible()
  await expect(tc.locator('tbody tr')).toHaveCount(50)
  await tc.getByTestId('grid-next').click()
  await expect(tc.getByTestId('grid-page')).toContainText('2 /')
  await tc.getByTestId('dt-search').fill('LED-12')
  for (const t of await tc.locator('tbody tr').allInnerTexts()) expect(t).toContain('LED-12')
  await tc.getByTestId('dt-search').fill('')
  await shot(page, 'req-every-grid-report')
  // printing shows every row, not only the page
  await page.emulateMedia({ media: 'print' })
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
  await expect.poll(() => tc.locator('tbody tr').count()).toBeGreaterThan(50)
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await page.emulateMedia({ media: 'screen' })
  await expect(tc.locator('tbody tr')).toHaveCount(50)
  // a master list: chart of accounts has search and sortable headers
  await page.goto('/#/finance/accounts')
  await page.getByTestId('coa-list').click()
  await expect(page.getByTestId('dt-search').first()).toBeVisible()
  await page.getByTestId('dt-search').first().fill('Inventory')
  for (const t of await page.locator('.table-card tbody tr:not(.group-row)').allInnerTexts()) expect(t.toLowerCase()).toContain('inventory')
  await shot(page, 'req-every-grid-accounts-search')
  await expect(page.locator('thead th.sortable').first()).toBeVisible()
  // the profile's transactions: 25 a page
  await page.goto('/#/masters/customers')
  const c5 = (await apiGet<{ name: string }>(page, '/customers/c5')).name
  await page.getByRole('row', { name: new RegExp(c5) }).first().getByTestId('profile-link-customers').click()
  const tx = page.getByTestId('profile-tx')
  await expect(tx.locator('tbody tr')).toHaveCount(25)
  await page.getByTestId('profile').getByTestId('grid-next').click()
  await expect(tx.locator('tbody tr').first()).toBeVisible()
  await shot(page, 'req-every-grid-profile-page-2')
})
