import { test, expect, type Page } from '@playwright/test'

/*
 * Top-10 UAT fixes, batch 2 (11 Dec), "one screen": finish a task from one side panel.
 *  1. New bill, Pay supplier and New receipt open as side panels; the full-page form stays at its address and on F9.
 *  2. The bill form's total follows the line prices as they are typed; no "(demo)" note on the server.
 *  3. A bill's panel lists its lines; the purchase order's steps are shown apart, labelled as the order's.
 *  4. A sales order with an amount due offers Receive payment (Finance only), pre-filled; it goes once nothing is due.
 *  5. Record payment starts at the balance due, warns before an overpayment, and a supplier payment keeps its reference.
 * Finance (arjun) does the money steps; Sales (aisha) checks the button is not offered to her. Data is made through the
 * API as the owner, with a run tag, and a Sharjah (BR-SHJ) bill covers a branch other than the users' usual one.
 * Screenshots go to SHOTS_DIR when set, one per scenario, for the review evidence.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const top = (page: Page) => page.locator('aside.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const closeAll = async (page: Page) => { for (let i = 0; i < 4 && await page.locator('aside.drawer').count(); i++) await page.keyboard.press('Escape') }
// the sign-in page shows before the server has heard of the sign-out: opening the app in between would still be the old user
const signOut = async (page: Page) => { await closeAll(page); const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible(); await heard }
const TAG = String(Date.now() % 1000000)
const today = () => new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10) // Dubai date, as the server

/** A confirmed sales order for Desert Rose Interiors (c4), delivered and invoiced: 2 × LED-12 at 38, so 79.80 with VAT. */
async function invoicedOrder(page: Page) {
  const so = await page.request.post('/api/sales-orders', { data: { customerId: 'c4', wh: 'WH-DXB-MAIN', customerRef: `QA TEST top10 ${TAG}`, lines: [{ sku: 'LED-12', qty: '2', unitPrice: '38' }] } })
  test.skip(!so.ok(), `this data refuses a sales order without a quotation: ${await so.text()}`)
  const o = await so.json() as { id: string; docNo: string }
  expect((await page.request.post(`/api/sales-orders/${o.id}/confirm`, { data: {} })).ok()).toBe(true)
  const inv = await page.request.post(`/api/sales-orders/${o.id}/invoice`, { data: { deliver: true } })
  expect(inv.ok(), await inv.text()).toBe(true)
  const v = await inv.json() as { id: string; docNo: string; total: string }
  return { so: o, inv: v }
}
const openOrder = async (page: Page, docNo: string) => {
  await page.goto('/#/sales/orders')
  // a user with more than one branch (Sales: Abu Dhabi and Dubai) starts on one of them: show the order's branch
  const br = page.getByRole('combobox', { name: 'Branch' })
  await expect(page.locator('.dt tbody tr').first()).toBeVisible() // the list has loaded
  if (!(await page.getByRole('row', { name: new RegExp(docNo) }).first().isVisible().catch(() => false)) && await br.count()) {
    await br.selectOption({ label: 'Dubai' }).catch(() => {})
    await expect(br).toHaveValue(/./)
  }
  await page.getByRole('row', { name: new RegExp(docNo) }).first().getByText(docNo, { exact: true }).click()
  await expect(top(page)).toContainText(docNo)
}

test('1. New bill, Pay supplier and New receipt open as side panels; the full page is still at its address and on F9', async ({ page }) => {
  await signIn(page, 'arjun')
  for (const [list, btn] of [['bills', 'bill-new'], ['supplier-payments', 'pay-new'], ['receipts', 'rcpt-new']] as const) {
    await page.goto(`/#/finance/${list}`)
    await page.getByTestId(btn).click()
    await expect(top(page)).toBeVisible()
    await expect(page.locator('.drawer.drawer-full')).toHaveCount(0) // a panel beside the list, not a new page
    await shot(page, `t10-1-panel-${list}`)
    await closeAll(page)
    // the full-page form is kept, at #/finance/<list>/new
    await page.goto(`/#/finance/${list}/new`)
    await expect(page.locator('.drawer.drawer-full')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`#/finance/${list}$`))
    await shot(page, `t10-1-full-${list}`)
    await closeAll(page)
  }
  // and on the Tally keys
  await page.goto('/#/finance')
  await expect(page.getByRole('heading', { name: 'Finance home' })).toBeVisible() // the page is up before the key is pressed
  await page.keyboard.press('F9')
  await expect(page.locator('.drawer.drawer-full')).toBeVisible()
  await expect(page.getByTestId('bill-save')).toBeVisible()
})

test('2 and 3. Finance bills a Sharjah order: the total follows the price typed, no "(demo)" note; the bill lists its lines and keeps the order\'s steps apart', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await (await page.request.post('/api/purchase-orders', { data: { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: '10', unitPrice: '20' }] } })).json() as { id: string; docNo: string }
  expect((await page.request.post(`/api/purchase-orders/${po.id}/confirm`, { data: {} })).status()).toBe(200)
  expect((await page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: {} })).status()).toBe(200)
  await signOut(page)
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  await page.getByTestId('bill-new').click()
  const dr = top(page)
  await expect(dr).not.toContainText('(demo)')
  await expect(dr).toContainText("VAT is added by each line's tax code")
  const opt = await page.getByTestId('bill-po').locator('option', { hasText: po.docNo }).getAttribute('value')
  await page.getByTestId('bill-po').selectOption(opt!)
  await expect(page.getByTestId('bill-po-total')).toContainText('net AED 200.00')
  // the supplier's price differs: the header total follows as it is typed
  await page.getByTestId('bill-po-price-MCB-32').fill('25')
  await expect(page.getByTestId('bill-po-total')).toContainText('net AED 250.00')
  await expect(page.getByTestId('bill-po-total')).toContainText('262.50')
  await shot(page, 't10-2-live-total')
  // a part quantity follows too
  await page.getByTestId('bill-po-qty-MCB-32').fill('4')
  await expect(page.getByTestId('bill-po-total')).toContainText('net AED 100.00')
  // bill it at the order's price and quantity, so the three-way match passes
  await page.getByTestId('bill-po-qty-MCB-32').fill('10')
  await page.getByTestId('bill-po-price-MCB-32').fill('20')
  await expect(page.getByTestId('bill-po-total')).toContainText('net AED 200.00')
  await page.getByTestId('bill-ref').fill(`QA-T10-${TAG}`)
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill \S+ recorded/)
  await closeAll(page)
  // 3. the bill's panel: its lines, and the order's steps labelled as the order's
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(`QA-T10-${TAG}`) }).first().click()
  await expect(page.getByTestId('bill-lines')).toBeVisible()
  const line = page.getByTestId('bill-line-MCB-32')
  await expect(line).toContainText('10')
  await expect(line).toContainText('200.00')
  await expect(line).toContainText('10.00') // 5% VAT
  await expect(page.getByTestId('bill-lines-total')).toContainText('210.00')
  const apart = page.getByTestId('history-apart-purchase_order')
  await expect(apart).toContainText('Steps on the purchase order')
  await expect(apart).toContainText(po.docNo)
  await shot(page, 't10-3-bill-lines-and-history')
})

test('3 and 5. An expense bill from another branch (Sharjah): lines shown; Pay supplier starts at the balance, a part payment keeps its cheque reference, more than is due asks first', async ({ page }) => {
  await signIn(page, 'layla')
  const ref = `QA-T10-EXP-${TAG}`
  const b = await page.request.post('/api/purchase-bills', { data: { supplierId: 's2', supplierInvoiceNo: ref, branchId: 'BR-SHJ', date: today(), notes: 'QA TEST top10', lines: [{ account: '6200', description: 'QA TEST freight Sharjah', qty: '1', unitPrice: '100.00' }] } })
  expect(b.status(), await b.text()).toBe(200)
  const bill = await b.json() as { id: string; docNo: string; total: string }
  expect(bill.total).toBe('105.00')
  await signOut(page)
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(ref) }).first().click()
  await expect(page.getByTestId('bill-line-6200')).toContainText('100.00')
  await expect(page.getByTestId('bill-lines-total')).toContainText('105.00')
  await page.getByTestId('bill-pay').click()
  // the amount starts at what is open on this bill
  await expect(page.getByTestId('pay-amount')).toHaveValue('105.00')
  // more than is due: a warning with the amount over, and Record waits for the tick
  await page.getByTestId('pay-amount').fill('150')
  await expect(page.getByTestId('pay-excess')).toContainText('45.00')
  await expect(page.getByTestId('pay-save')).toBeDisabled()
  await shot(page, 't10-5-supplier-overpay-warning')
  // a part payment by cheque instead
  await page.getByTestId('pay-amount').fill('40')
  await expect(page.getByTestId('pay-excess')).toHaveCount(0)
  await page.getByTestId('pay-ref').fill(`CHQ ${TAG}`)
  await shot(page, 't10-5-supplier-part-payment')
  // the bank may go overdrawn on this payment: the screen then asks for a tick first (pay-overdraft-ok)
  { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
  await page.getByTestId('pay-save').click()
  await expect(toast(page)).toContainText('Supplier payment')
  const pays = await apiGet<{ reference: string; amount: string }[]>(page, '/supplier-payments')
  const p = pays.find(x => x.reference === `CHQ ${TAG}`)
  expect(p?.amount).toBe('40.00')
  await closeAll(page)
  // the rest is still open on the bill, and the payment shows its reference
  const after = (await apiGet<{ id: string; outstanding: string }[]>(page, '/purchase-bills')).find(x => x.id === bill.id)!
  expect(Number(after.outstanding)).toBeCloseTo(65, 2)
  await page.goto('/#/finance/supplier-payments')
  await page.getByRole('row', { name: new RegExp(`CHQ ${TAG}`) }).first().click()
  await expect(top(page)).toContainText(`CHQ ${TAG}`)
  await shot(page, 't10-5-supplier-payment-reference')
})

test('4. Sales does not get Receive payment on an order with an invoice due (it is Finance\'s step)', async ({ page }) => {
  await signIn(page, 'layla')
  const { so } = await invoicedOrder(page)
  await signOut(page)
  await signIn(page, 'aisha')
  await openOrder(page, so.docNo)
  await expect(page.getByTestId('so-receive')).toHaveCount(0)
  await shot(page, 't10-4-sales-no-receive')
})

test('4 and 5. Finance takes a part payment from the order, the rest from the invoice; the amount starts at the balance, more than due warns; the button goes once paid', async ({ page }) => {
  await signIn(page, 'layla')
  const { so, inv } = await invoicedOrder(page)
  expect(inv.total).toBe('79.80')
  await signOut(page)
  await signIn(page, 'arjun')
  await openOrder(page, so.docNo)
  const btn = page.getByTestId('so-receive')
  await expect(btn).toBeVisible()
  await expect(btn).toContainText('79.80')
  await shot(page, 't10-4-so-receive-button')
  await btn.click()
  // the receipt panel opens over the order: customer, the order's invoice ticked, the amount due filled
  await expect(page.getByTestId('rcpt-customer')).toHaveValue('c4')
  await expect(page.getByTestId(`rcpt-tick-${inv.docNo}`)).toBeChecked()
  await expect(page.getByTestId('rcpt-amount')).toHaveValue('79.80')
  await expect(page.locator('.drawer.drawer-full')).toHaveCount(0)
  // more than due on the order's invoice: say what happens to the extra, and wait for the tick
  await page.getByTestId('rcpt-amount').fill('129.80')
  await expect(page.getByTestId('rcpt-excess')).toContainText("AED 50.00 more than due will go to the customer's advance")
  await expect(page.getByTestId('rcpt-save')).toBeDisabled()
  await page.getByTestId('rcpt-as-advance').check()
  await expect(page.getByTestId('rcpt-save')).toBeEnabled()
  await shot(page, 't10-5-receipt-overpay-warning')
  // part payment: 30 now, with a transfer reference
  await page.getByTestId('rcpt-amount').fill('30')
  await expect(page.getByTestId('rcpt-excess')).toHaveCount(0)
  await page.getByTestId('rcpt-ref').fill(`TRF ${TAG}`)
  await shot(page, 't10-4-so-part-receipt')
  await page.getByTestId('rcpt-save').click()
  await expect(toast(page)).toContainText('recorded against')
  const rc = (await apiGet<{ reference: string; amount: string }[]>(page, '/customer-receipts')).find(r => r.reference === `TRF ${TAG}`)
  expect(rc?.amount).toBe('30.00')
  await closeAll(page)
  // the order now offers the rest
  await openOrder(page, so.docNo)
  await expect(page.getByTestId('so-receive')).toContainText('49.80')
  await closeAll(page)
  // the rest from the invoice itself: the amount starts at the balance, more than that warns
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().getByText(inv.docNo, { exact: true }).click()
  await page.getByTestId('inv-receive').click()
  await expect(page.getByTestId('inv-pay-amount')).toHaveValue('49.80')
  await page.getByTestId('inv-pay-amount').fill('99.80')
  await expect(page.getByTestId('inv-pay-excess')).toContainText("AED 50.00 more than due will go to the customer's advance")
  await expect(page.getByTestId('inv-pay-save')).toBeDisabled()
  await shot(page, 't10-5-invoice-overpay-warning')
  await page.getByTestId('inv-pay-amount').fill('49.80')
  await expect(page.getByTestId('inv-pay-excess')).toHaveCount(0)
  await page.getByTestId('inv-pay-ref').fill(`CHQ-INV ${TAG}`)
  await page.getByTestId('inv-pay-save').click()
  await expect(toast(page)).toContainText(`of AED 49.80 recorded against ${inv.docNo}`)
  expect(Number((await apiGet<{ id: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.id === inv.id)!.outstanding)).toBe(0)
  await closeAll(page)
  // nothing due on the order now: the button is gone
  await openOrder(page, so.docNo)
  await expect(page.getByTestId('so-receive')).toHaveCount(0)
  await shot(page, 't10-4-so-paid-no-button')
})
