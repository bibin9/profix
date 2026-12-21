import { test, expect, type Page } from '@playwright/test'

/* Combine pending documents of one party (14 Dec, Phase 1 and 2). After a customer or supplier is chosen on a new
   document, a note offers what is pending for them, and a panel over the form puts some or all of it on one document:
   - several open quotations into one sales order (new sales order);
   - several orders' goods on one delivery note (new delivery note);
   - several orders on one tax invoice, chosen by delivery note too, and goods not yet sent delivered with it in one step
     (new invoice);
   - several purchase orders on one goods receipt (new goods receipt);
   - goods received on several purchase orders on one supplier bill (new bill), each order keeping its billed quantity.
   The note shows only when two or more are pending and the role may make that document, and is gone once they are done.
   Documents of another branch (or currency) are greyed with the reason. Runs last; it makes its own party records. */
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
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<any> }
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const fresh = async (page: Page, hash = '/#/') => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const profileOf = async (page: Page, type: 'customers' | 'suppliers', name: string) => {
  await fresh(page, `/#/masters/${type}`)
  await page.getByRole('row', { name: new RegExp(name) }).first().click()
  await page.getByTestId('party-profile').click()
  await expect(drawer(page).getByTestId('profile')).toBeVisible()
}

const CUST = 'Combine Check Trading LLC', SUP = 'Combine Check Supplies LLC'
let cust: Row, sup: Row
let qa: Row, qb: Row, qShj: Row
let s1: Row, s2: Row, s3: Row, sDxb: Row
let p1: Row, p2: Row, p3: Row, pDxb: Row

test('setup (owner): a customer and a supplier of our own, with quotations, orders and purchase orders in two branches', async ({ page }) => {
  await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: CUST, phone: '+971 6 555 0171', city: 'Sharjah', creditDays: 30, creditLimit: '0' })
  sup = await post(page, '/suppliers', { name: SUP, phone: '+971 6 555 0172', city: 'Sharjah', creditDays: 30 })
  // quotations: two for Dubai (Aisha's branch), one for Sharjah
  qa = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2' }] })
  qb = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SWT-1G', qty: '3' }, { sku: 'SKT-13A', qty: '4' }] })
  qShj = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-SHJ', wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: '1' }] })
  // sales orders: three in Sharjah, one in Dubai
  const so = async (wh: string, lines: { sku: string; qty: number }[], ref: string) => {
    const o = await post(page, '/sales-orders', { customerId: cust.id, wh, customerRef: ref, lines: lines.map(l => ({ sku: l.sku, qty: String(l.qty) })) })
    await post(page, `/sales-orders/${o.id}/confirm`, {})
    return o
  }
  s1 = await so('WH-SHJ', [{ sku: 'SWT-1G', qty: 4 }, { sku: 'DB-12W', qty: 1 }], 'CC-1')
  s2 = await so('WH-SHJ', [{ sku: 'SKT-13A', qty: 3 }], 'CC-2')
  s3 = await so('WH-SHJ', [{ sku: 'SWT-1G', qty: 2 }], 'CC-3')
  sDxb = await so('WH-DXB-MAIN', [{ sku: 'LED-12', qty: 1 }], 'CC-DXB')
  // purchase orders: three for Sharjah, one for Dubai
  const po = async (wh: string, lines: { sku: string; qty: number; price: string; discountPct?: string }[]) => {
    const o = await post(page, '/purchase-orders', { supplierId: sup.id, wh, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, unitPrice: l.price, ...(l.discountPct ? { discountPct: l.discountPct } : {}) })) })
    await post(page, `/purchase-orders/${o.id}/confirm`, {})
    return o
  }
  p1 = await po('WH-SHJ', [{ sku: 'SWT-1G', qty: 10, price: '12' }])
  p2 = await po('WH-SHJ', [{ sku: 'SKT-13A', qty: 8, price: '9', discountPct: '10' }, { sku: 'DB-12W', qty: 2, price: '140' }])
  p3 = await po('WH-SHJ', [{ sku: 'DB-12W', qty: 3, price: '138' }])
  pDxb = await po('WH-DXB-MAIN', [{ sku: 'LED-12', qty: 5, price: '20' }])
})

test('sales (Dubai): a new sales order offers the open quotations and makes one order from two of them', async ({ page }) => {
  await signIn(page, 'aisha')
  await profileOf(page, 'customers', CUST)
  // the customer's own screen offers it too, only for what is pending
  await expect(drawer(page).getByTestId('pending-quotes-party')).toBeVisible()
  await expect(drawer(page).getByTestId('pending-bill-party')).toHaveCount(0)
  await shot(page, 'cp-01-sales-customer-screen-pending-buttons')
  await drawer(page).getByTestId('start-so').click()
  const note = drawer(page).getByTestId('pending-note-quotes')
  await expect(note).toBeVisible()
  await expect(note).toContainText('2 open quotations')
  await shot(page, 'cp-02-sales-new-order-offers-quotations')
  await note.getByTestId('pending-quotes').click()
  // the Sharjah quotation is not in Aisha's branches: only the two Dubai ones show
  await expect(drawer(page).getByTestId(`quote-multi-q-${qShj.docNo}`)).toHaveCount(0)
  await drawer(page).getByTestId('quote-multi-pick-all').check()
  await expect(drawer(page).getByTestId(`quote-multi-pick-${qa.docNo}`)).toBeChecked()
  await expect(drawer(page).getByTestId(`quote-multi-pick-${qb.docNo}`)).toBeChecked()
  await drawer(page).getByTestId('quote-multi-ref').fill('CC-QUOTES')
  await shot(page, 'cp-03-sales-two-quotations-ticked')
  await drawer(page).getByTestId('quote-multi-save').click()
  await expect(toast(page)).toContainText('made from quotations')
  // the form closed with the panel; the new order is open
  await expect(page.locator('.drawer')).toHaveCount(1)
  await shot(page, 'cp-04-sales-order-from-two-quotations')
  const a = await get(page, `/quotations/${qa.id}`), b = await get(page, `/quotations/${qb.id}`)
  expect(a.status).toBe('accepted'); expect(b.status).toBe('accepted')
  expect(a.salesOrderId).toBeTruthy(); expect(b.salesOrderId).toBe(a.salesOrderId)
  const o = await get(page, `/sales-orders/${a.salesOrderId}`)
  expect(o.lines.map((l: Row) => [l.sku, Number(l.qty)])).toEqual([['LED-12', 2], ['SWT-1G', 3], ['SKT-13A', 4]])
  expect(o.customerRef).toBe('CC-QUOTES')
  // confirmed like an order from one quotation (stock reserved), not left on credit hold for a customer within its limit
  expect(o.status).toBe('confirmed')
  await expect(toast(page)).toContainText('Confirmed.')
  // nothing left to combine in Dubai: the note is gone
  await profileOf(page, 'customers', CUST)
  await expect(drawer(page).getByTestId('pending-quotes-party')).toHaveCount(0)
  await drawer(page).getByTestId('start-so').click()
  await expect(drawer(page).getByTestId('pending-note-quotes')).toHaveCount(0)
})

test('server: quotations of two customers, or of two branches, do not go on one order', async ({ page }) => {
  await signIn(page, 'layla')
  const other = await post(page, '/quotations', { customerId: 'c1', branchId: 'BR-SHJ', wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: '1' }] })
  const r1 = await page.request.post('/api/quotations/convert-many', { data: { ids: [qShj.id, other.id] } })
  expect(r1.status()).toBe(400); expect(await r1.text()).toContain('one customer')
  const qd = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1' }] })
  const r2 = await page.request.post('/api/quotations/convert-many', { data: { ids: [qShj.id, qd.id] } })
  expect(r2.status()).toBe(400); expect(await r2.text()).toContain('another branch')
  // an accepted quotation cannot go again
  const r3 = await page.request.post('/api/quotations/convert-many', { data: { ids: [qa.id, qd.id] } })
  expect(r3.status()).toBe(409)
  await post(page, `/quotations/${qd.id}/lost`, { reason: 'Test clean-up' })
  await post(page, `/quotations/${other.id}/lost`, { reason: 'Test clean-up' })
})

test('warehouse (Sharjah): a new delivery note offers the pending orders and sends two of them on one note, one in part', async ({ page }) => {
  await signIn(page, 'yousuf')
  // the warehouse role has no customer list: it starts a delivery note from the Sales Orders page
  await fresh(page, '/#/sales/orders')
  await page.getByTestId('dn-new').click()
  await drawer(page).getByTestId('dn-customer').selectOption(cust.id)
  const note = drawer(page).getByTestId('pending-note-deliver')
  await expect(note).toContainText('3 orders')
  await note.getByTestId('pending-deliver').click()
  // the Dubai order is not in Yousuf's branch
  await expect(drawer(page).getByTestId(`so-multi-so-${sDxb.docNo}`)).toHaveCount(0)
  await drawer(page).getByTestId(`so-multi-pick-${s1.docNo}`).check()
  await drawer(page).getByTestId(`so-multi-pick-${s2.docNo}`).check()
  // s1: 3 of the 4 switches, and the distribution board; s2 in full
  await drawer(page).getByTestId(`so-multi-qty-${s1.docNo}-1`).fill('3')
  await shot(page, 'cp-05-warehouse-deliver-two-orders-from-new-note')
  await drawer(page).getByTestId('so-multi-save').click()
  await expect(toast(page)).toContainText('Delivery note')
  await expect(page.locator('.drawer')).toHaveCount(1)
  const o1 = await get(page, `/sales-orders/${s1.id}`), o2 = await get(page, `/sales-orders/${s2.id}`)
  expect(o1.lines.map((l: Row) => Number(l.delivered))).toEqual([3, 1])
  expect(o2.lines.map((l: Row) => Number(l.delivered))).toEqual([3])
})

test('finance: the invoice panel lists the delivery notes; finance cannot deliver with an invoice', async ({ page }) => {
  await signIn(page, 'arjun')
  // finance raises no invoice from the customer's screen (no sales rights); it invoices several orders from Sales Orders
  await fresh(page, '/#/sales/orders')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Sharjah' })
  await page.getByTestId('so-multi-invoice').click()
  await drawer(page).getByTestId('so-multi-customer').selectOption(cust.id)
  await expect(drawer(page).getByTestId(`so-multi-so-${s1.docNo}`)).toBeVisible()
  // finance cannot deliver goods: no "also deliver" choice, and an order with nothing delivered is not offered
  await expect(drawer(page).getByTestId('so-multi-with-goods')).toHaveCount(0)
  await expect(drawer(page).getByTestId(`so-multi-so-${s3.docNo}`)).toHaveCount(0)
  await expect(drawer(page).getByTestId(`so-multi-dns-${s1.docNo}`)).toContainText('DN-')
  await shot(page, 'cp-06a-finance-invoice-panel-delivery-notes')
  // the server refuses a finance user who asks to deliver with the invoice
  const r = await page.request.post('/api/sales-orders/invoice-many', { data: { date: today(), deliver: true, orders: [{ soId: s1.id, lines: [{ lineNo: 1, qty: '1' }] }, { soId: s3.id, lines: [{ lineNo: 1, qty: '1' }] }] } })
  expect(r.status()).toBe(403)
})

test('owner: a new invoice offers the orders by delivery note and bills what went out on two orders', async ({ page }) => {
  await signIn(page, 'layla')
  await profileOf(page, 'customers', CUST)
  await drawer(page).getByTestId('start-invoice').click()
  const note = drawer(page).getByTestId('pending-note-invoice')
  await expect(note).toBeVisible()
  await note.getByTestId('pending-invoice').click()
  // without the goods choice, an order with nothing delivered is not offered
  await expect(drawer(page).getByTestId('so-multi-with-goods')).not.toBeChecked()
  await expect(drawer(page).getByTestId(`so-multi-so-${s3.docNo}`)).toHaveCount(0)
  // the delivery note behind each order shows
  await expect(drawer(page).getByTestId(`so-multi-dns-${s1.docNo}`)).toContainText('DN-')
  await drawer(page).getByTestId(`so-multi-pick-${s1.docNo}`).check()
  await drawer(page).getByTestId('so-multi-pick-all').check()
  await expect(drawer(page).getByTestId(`so-multi-pick-${s2.docNo}`)).toBeChecked()
  await shot(page, 'cp-06-owner-invoice-by-delivery-note')
  await drawer(page).getByTestId('so-multi-save').click()
  await expect(toast(page)).toContainText('Tax invoice')
  const o1 = await get(page, `/sales-orders/${s1.id}`), o2 = await get(page, `/sales-orders/${s2.id}`)
  expect(o1.lines.map((l: Row) => Number(l.invoiced))).toEqual([3, 1])
  expect(o2.status).toBe('invoiced')
  await shot(page, 'cp-07-owner-invoice-for-two-orders')
})

test('owner: one invoice bills and delivers in one step, taking goods not yet sent on two orders', async ({ page }) => {
  await signIn(page, 'layla')
  const before = await get(page, `/sales-orders/${s3.id}`)
  expect(Number(before.lines[0].delivered)).toBe(0)
  await profileOf(page, 'customers', CUST)
  await drawer(page).getByTestId('start-invoice').click()
  await drawer(page).getByTestId('pending-invoice').click()
  await drawer(page).getByTestId('so-multi-with-goods').check()
  // with the goods, s3 (nothing sent yet) is offered; the Dubai order is greyed with the reason once Sharjah is ticked
  await drawer(page).getByTestId(`so-multi-pick-${s1.docNo}`).check()
  await expect(drawer(page).getByTestId(`so-multi-off-${sDxb.docNo}`)).toContainText('another branch')
  await drawer(page).getByTestId(`so-multi-pick-${s3.docNo}`).check()
  // s1 line 1: 1 switch not yet sent; s1 line 2 is invoiced already; s3: 2 switches not yet sent
  await expect(drawer(page).getByTestId(`so-multi-undelivered-${s3.docNo}-1`)).toContainText('2')
  await expect(drawer(page).getByTestId(`so-multi-qty-${s1.docNo}-1`)).toHaveValue('1')
  await expect(drawer(page).getByTestId(`so-multi-qty-${s3.docNo}-1`)).toHaveValue('2')
  await shot(page, 'cp-08-owner-invoice-with-goods-not-yet-sent')
  await drawer(page).getByTestId('so-multi-save').click()
  await expect(toast(page)).toContainText('the goods went out on DN-')
  const o1 = await get(page, `/sales-orders/${s1.id}`), o3 = await get(page, `/sales-orders/${s3.id}`)
  expect(o1.status).toBe('invoiced'); expect(o3.status).toBe('invoiced')
  expect(Number(o3.lines[0].delivered)).toBe(2)
  expect(Number(o1.lines[0].delivered)).toBe(4)
  await shot(page, 'cp-09-owner-invoice-delivered-in-one-step')
  // the order made from the two quotations is confirmed, so it is an ordinary open order: it is delivered and invoiced
  // on its own here, end to end, which leaves only sDxb pending in Dubai
  const qSo = (await get(page, `/quotations/${qa.id}`)).salesOrderId
  const qInv = await post(page, `/sales-orders/${qSo}/invoice`, { date: today(), deliver: true })
  expect(qInv.docNo).toBeTruthy()
  expect((await get(page, `/sales-orders/${qSo}`)).status).toBe('invoiced')
  // nothing left to invoice in Sharjah, and one order in Dubai: nothing to combine, so no note
  await profileOf(page, 'customers', CUST)
  await drawer(page).getByTestId('start-invoice').click()
  await expect(drawer(page).getByTestId('pending-note-invoice')).toHaveCount(0)
})

test('warehouse (Sharjah): a new goods receipt offers the open orders and receives three on one receipt', async ({ page }) => {
  await signIn(page, 'yousuf')
  // the warehouse role has no supplier list: New goods receipt, then receive without choosing one order
  await fresh(page, '/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await drawer(page).getByTestId('pick-without-btn').click()
  await drawer(page).getByTestId('grn-supplier').selectOption(sup.id)
  const note = drawer(page).getByTestId('pending-note-receive')
  await expect(note).toContainText('3 open orders')
  await note.getByTestId('pending-receive').click()
  await drawer(page).getByTestId(`grn-multi-pick-${p1.docNo}`).check()
  await drawer(page).getByTestId('grn-multi-pick-all').check()
  await expect(drawer(page).getByTestId(`grn-multi-pick-${p3.docNo}`)).toBeChecked()
  // p3 comes in part: 2 of 3
  await drawer(page).getByTestId(`grn-multi-qty-${p3.docNo}-1`).fill('2')
  await shot(page, 'cp-10-warehouse-receive-three-orders-from-new-receipt')
  await drawer(page).getByTestId('grn-multi-save').click()
  await expect(toast(page)).toContainText('Goods received')
  await expect(page.locator('.drawer')).toHaveCount(1)
})

test('owner: receives the Dubai order, so a received order of another branch is pending too', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, `/purchase-orders/${pDxb.id}/receive`, { date: today() })
})

test('finance: a new bill offers the received orders and bills two of them on one bill, in part and at another price', async ({ page }) => {
  await signIn(page, 'arjun')
  await profileOf(page, 'suppliers', SUP)
  await expect(drawer(page).getByTestId('pending-bill-party')).toBeVisible()
  await drawer(page).getByTestId('start-bill').click()
  const note = drawer(page).getByTestId('pending-note-bill')
  await expect(note).toContainText('4 orders')
  await shot(page, 'cp-11-finance-new-bill-offers-received-orders')
  await note.getByTestId('pending-bill').click()
  await drawer(page).getByTestId(`bill-multi-pick-${p1.docNo}`).check()
  // the Dubai order is greyed with the reason
  await expect(drawer(page).getByTestId(`bill-multi-off-${pDxb.docNo}`)).toContainText('another branch')
  await drawer(page).getByTestId(`bill-multi-pick-${p2.docNo}`).check()
  // p1: 6 of 10 switches; p2: the sockets in full (order discount carried), the boards at the supplier's 135
  await drawer(page).getByTestId(`bill-multi-qty-${p1.docNo}-1`).fill('6')
  await drawer(page).getByTestId(`bill-multi-price-${p2.docNo}-2`).fill('135')
  await expect(drawer(page).getByTestId('bill-multi-save')).toBeDisabled()
  await drawer(page).getByTestId('bill-multi-ref').fill('CCS-INV-77')
  // net: 6 × 12 = 72; 8 × 9 less 10% = 64.80; 2 × 135 = 270 → 406.80
  await expect(drawer(page).getByTestId('bill-multi-net')).toContainText('406.80')
  await shot(page, 'cp-12-finance-bill-two-orders')
  await drawer(page).getByTestId('bill-multi-save').click()
  await expect(toast(page)).toContainText('posted for orders')
  await expect(page.locator('.drawer')).toHaveCount(1)
  await shot(page, 'cp-13-finance-bill-for-two-orders')
  const a = await get(page, `/purchase-orders/${p1.id}`), b = await get(page, `/purchase-orders/${p2.id}`)
  expect(a.lines.map((l: Row) => Number(l.billed))).toEqual([6])
  expect(b.lines.map((l: Row) => Number(l.billed))).toEqual([8, 2])
  const bills = (await get(page, `/purchase-bills?supplierId=${sup.id}`)) as Row[]
  const bill = bills.find(x => x.supplierInvoiceNo === 'CCS-INV-77')!
  expect(Number(bill.subtotal)).toBeCloseTo(406.8, 2)
  expect(Number(bill.vat)).toBeCloseTo(20.34, 2)
  expect([...bill.poIds].sort()).toEqual([p1.id, p2.id].sort())
  // the bill shows on both orders' screens
  await fresh(page, '/#/procurement/orders')
  await page.getByRole('cell', { name: p2.docNo, exact: true }).first().click()
  await expect(drawer(page)).toContainText(bill.docNo)
  await shot(page, 'cp-14-second-order-lists-the-bill')
  // the purchase register names both orders on the bill and still agrees with the ledger
  const reg = await get(page, `/reports/purchase-register?from=${today()}&to=${today()}`)
  {
    const row = reg.rows.find((r: Row) => r.docNo === bill.docNo)
    expect(row.poNo).toContain(p1.docNo); expect(row.poNo).toContain(p2.docNo)
    expect(reg.control.difference).toBe('0.00')
  }
  // server: an order of another branch does not go on the bill
  const r = await page.request.post('/api/purchase-bills', { data: { supplierId: sup.id, supplierInvoiceNo: 'CCS-INV-78', date: today(), poIds: [p3.id, pDxb.id],
    lines: [{ poId: p3.id, poLineNo: 1, qty: '1', unitPrice: '138' }, { poId: pDxb.id, poLineNo: 1, qty: '1', unitPrice: '20' }] } })
  expect(r.status()).toBe(400); expect(await r.text()).toContain('another branch')
  // a return on the second order after billing (procurement posts it, here the Owner): the debit note is priced at
  // what was billed (9 less 10%) and set off against this bill, which heads with the first order
  await signIn(page, 'layla')
  const ret = await post(page, '/purchase-returns', { poId: p2.id, date: today(), reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: '1' }] })
  expect(Number(ret.net)).toBeCloseTo(8.1, 2)
  const after = ((await get(page, `/purchase-bills?supplierId=${sup.id}`)) as Row[]).find(x => x.id === bill.id)!
  expect(Number(after.outstanding)).toBeCloseTo(Number(bill.total) - 8.51, 2)
})

test('roles: HR sees no combine buttons; sales sees no bill or receipt note; a single pending order shows no note', async ({ page }) => {
  await signIn(page, 'mariam')
  const ok = await page.request.get(`/api/sales-orders/open-lines?customerId=${cust.id}&for=invoice`)
  expect([403, 401]).toContain(ok.status())
  await signIn(page, 'aisha')
  await profileOf(page, 'suppliers', SUP).catch(() => {})
  await expect(page.getByTestId('pending-bill-party')).toHaveCount(0)
  await expect(page.getByTestId('pending-receive-party')).toHaveCount(0)
  // in Dubai only one order of the customer is pending (sDxb): nothing to combine, so no invoice note
  await profileOf(page, 'customers', CUST)
  await drawer(page).getByTestId('start-invoice').click()
  await expect(drawer(page).getByTestId('pending-note-invoice')).toHaveCount(0)
  await shot(page, 'cp-15-sales-one-pending-order-no-note')
})
