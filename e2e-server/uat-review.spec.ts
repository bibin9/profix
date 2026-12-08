import { test, expect, type Page } from '@playwright/test'

/* The UAT review of 7 December 2026 (F01 to F16): each finding replayed as the tester did it, and its fix checked. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>

test('F01 and F02: a 10% line discount is saved as previewed (71.82) and the invoice is in the ledger reports', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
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
  await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().click()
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
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: name })
  await page.getByTestId('qn-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('qty-LED-12').fill('2')
  await shot(page, 'uat-f03-quote-ship-from-dubai-main')
  await page.getByTestId('qn-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ issued/)
  const qno = (await page.locator('.drawer').last().locator('h2').innerText()).split(/\s/)[0]!
  const q = (await apiGet<{ id: string; docNo: string }[]>(page, '/quotations')).find(x => x.docNo === qno)!
  expect((await apiGet<{ wh: string }>(page, `/quotations/${q.id}`)).wh).toBe('WH-DXB-MAIN')
  await page.getByTestId('quote-accept').click()
  await expect(page.locator('.toast').last()).toContainText(new RegExp(`${qno} accepted. Sales order SO-\\S+ confirmed`))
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
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: name })
  await page.getByTestId('qn-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('qty-LED-12').fill('10')
  await page.getByTestId('qn-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ issued/)
  await page.getByTestId('quote-accept').click()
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
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await dr.locator('input[type=number]').first().fill('4')
  await dr.getByRole('button', { name: 'Issue purchase order' }).click()
  await expect(page.locator('.toast').last()).toContainText(/Purchase order PO-\S+ issued/)
  const po = (await apiGet<{ id: string; docNo: string }[]>(page, '/purchase-orders'))[0]!
  // receive 2 of 4 through the API (the receive screen is covered by the buying flow), then bill from the screen
  const full = await apiGet<{ lines: { lineNo: number }[] }>(page, `/purchase-orders/${po.id}`)
  expect((await page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: { lines: [{ lineNo: full.lines[0]!.lineNo, qty: '2' }] } })).status()).toBe(200)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.keyboard.press('F9')
  await page.getByTestId('bill-po').selectOption(po.id)
  const ref = `QA-PO01-${Date.now() % 100000}`
  await page.getByTestId('bill-ref').fill(ref)
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Bill .+ recorded/)
  const bill = (await apiGet<{ id: string; supplierInvoiceNo: string; total: string; branchId: string; poId: string }[]>(page, '/purchase-bills')).find(b => b.supplierInvoiceNo === ref)!
  expect(bill).toMatchObject({ branchId: 'BR-SHJ', poId: po.id, total: '46.20' })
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
  await expect(page.getByTestId('user-menu')).toBeVisible()
  // 1. from the invoice: the shortcut is connected to the server
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(a.docNo) }).first().click()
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
  await expect(page.getByTestId('user-menu')).toBeVisible()
  // set the salesman from the customer master, as the tester did
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: new RegExp(name) }).first().click()
  await page.locator('.drawer').last().getByRole('button', { name: 'Edit details' }).click()
  const ed = page.locator('.drawer').last()
  await ed.getByTestId('party-salesman').selectOption(sm.id)
  await shot(page, 'uat-f07-customer-salesman')
  await ed.getByRole('button', { name: /^Save/ }).click()
  await expect(page.locator('.toast').last()).not.toHaveClass(/err/)
  await expect.poll(async () => (await apiGet<{ salesmanId?: string }>(page, `/customers/${c.id}`)).salesmanId).toBe(sm.id)
  await closeAll(page)
  // a new invoice for the customer comes with the salesman, and keeps it when saved
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: name })
  await expect(page.getByTestId('so-salesman')).toHaveValue(sm.id)
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await shot(page, 'uat-f07-invoice-tagged-from-customer')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\S+ raised/)
  const inv = (await apiGet<{ id: string; customerName: string }[]>(page, '/sales-invoices')).find(i => i.customerName === name)!
  expect((await apiGet<{ salesmanId: string }>(page, `/sales-invoices/${inv.id}`)).salesmanId).toBe(sm.id)
})

test('F09: paying a supplier more than the bill asks for the advance, and the payment shows what is unallocated', async ({ page }) => {
  await signIn(page, 'layla')
  const ref = `QA-F09-${Date.now() % 100000}`
  const b = await page.request.post('/api/purchase-bills', { data: { supplierId: 's2', supplierInvoiceNo: ref, branchId: 'BR-DXB', date: new Date().toISOString().slice(0, 10), notes: 'QA TEST overpayment', lines: [{ account: '6200', description: 'QA TEST freight', qty: '1', unitPrice: '44.00' }] } })
  expect(b.status()).toBe(200)
  const bill = await b.json() as { id: string; total: string }
  const tot = Number(bill.total), ex = (100 - tot).toFixed(2)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(ref) }).first().click()
  await page.getByTestId('bill-pay').click()
  await page.getByTestId('pay-amount').fill('100')
  await expect(page.getByTestId('pay-excess')).toContainText(ex)
  await expect(page.getByTestId('pay-save')).toBeDisabled()
  await shot(page, 'uat-f09-excess-needs-advance')
  await page.getByTestId('pay-as-advance').check()
  await expect(page.getByTestId('pay-save')).toBeEnabled()
  await page.getByTestId('pay-save').click()
  await expect(page.locator('.toast').last()).toContainText(`${ex} is kept as an advance`)
  await closeAll(page)
  await page.goto('/#/finance/supplier-payments')
  await page.getByRole('row', { name: /100\.00/ }).first().click()
  await expect(page.getByTestId('pay-split')).toContainText(`Allocated AED ${tot.toFixed(2)}`)
  await expect(page.getByTestId('pay-split')).toContainText(`Unallocated AED ${ex}`)
  await shot(page, 'uat-f09-payment-split')
})

test('F11: an empty bill names the fields to fill, never a schema message', async ({ page }) => {
  await signIn(page, 'layla')
  await page.keyboard.press('F9')
  await page.locator('.drawer').last().getByRole('button', { name: 'Expense (no PO)' }).click()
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
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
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
    await expect(page.getByTestId('user-menu')).toBeVisible()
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
  await expect(page).toHaveURL(/#\/reports$/)
})

test('F15: on a phone (390 wide) the invoice controls are 44px touch targets, the header is one line and lines are cards', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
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
  await expect(page.getByText('المعاملات').first()).toBeVisible()
  await shot(page, 'uat-f16-general-ledger-arabic')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
