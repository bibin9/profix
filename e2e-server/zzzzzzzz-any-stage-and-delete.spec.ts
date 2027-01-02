import { test, expect, type Page } from '@playwright/test'
import { addItem as typeItem } from './add-item'
import { forgetBranches } from './branch-memory'

/** UAT 11 Dec: a sales order's footer shows at most three steps; the others sit under More, still on the page */
async function stepInView(page: Page, id: string) {
  const b = page.getByTestId(id)
  await expect(b).toHaveCount(1)
  if (!(await b.isVisible())) await page.getByTestId('foot-more').click()
  await expect(b).toBeVisible()
  return b
}

/* Start at any stage, edit items freely when converting, and Delete on every screen (9 Dec).
   Purchase: a goods receipt without a purchase order (warehouse, other branch), a receipt on an order with an item the
   order did not have (owner), billing receipt lines in part at another price (finance), a purchase return without an
   order. Sales: a quotation's order changed before it is confirmed (line removed, item added, quantity changed) with the
   quotation left as it was, the order's invoice with a new rate, a line left out and a service added, a sales return
   without an invoice (stock and non-stock). Delete: a record nothing uses goes; one that something uses names the
   blocker; a posted document names its ledger entry and its undo step; roles without the right see no Delete.
   Runs last; it makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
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
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
const addItem = async (page: Page, sku: string, qty?: number, amount?: number) => {
  await typeItem(drawer(page), sku)
  if (qty !== undefined) await drawer(page).getByTestId(`qty-${sku}`).last().fill(String(qty))
  if (amount !== undefined) await drawer(page).getByTestId(`amt-${sku}`).last().fill(String(amount))
}
const api = async <T,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
// records made through the API after sign-in: load the books again before opening the screen
const fresh = async (page: Page, hash: string, branch?: string) => {
  await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  if (branch) await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: branch })
}
type Grn = { id: string; docNo: string; poId: string | null; branchId: string; lines: { sku: string; lineNo: number | null; poLineNo: number | null; qty: string; billed: string; toBill: string }[] }

test.describe.configure({ mode: 'serial' })

// each test signs in as a fresh user would: on their own default branch, whatever an earlier spec file picked last
test.beforeEach(() => forgetBranches())

test('setup: a service item for the non-stock cases (owner)', async ({ page }) => {
  await signIn(page, 'layla')
  const r = await page.request.post('/api/items', { data: { sku: 'SRV-FIT', name: 'Fitting service', uom: 'PCS', kind: 'service', stdCost: '40', salePrice: '90' } })
  expect([200, 201, 409]).toContain(r.status())
})

test('warehouse, Sharjah: goods received without a purchase order, stock and a service, into its own branch only', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await expect(page.getByTestId('pick-without')).toBeVisible()
  await shot(page, 'as-01-grn-pick-or-without')
  await page.getByTestId('pick-without-btn').click()
  await expect(drawer(page)).toContainText('New goods receipt without a purchase order')
  // only stores in the user's branch are offered
  await expect(page.getByTestId('grn-wh').locator('option')).toHaveText(['Sharjah Branch Warehouse'])
  await page.getByTestId('grn-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('grn-dn').fill('NSW-DN-501')
  await addItem(page, 'SWT-1G', 12, 7.5)
  await addItem(page, 'SRV-FIT', 2, 40)
  await shot(page, 'as-02-grn-without-po-form')
  await page.getByTestId('grn-save').click()
  await expect(toast(page)).toContainText(/Goods received into Sharjah Branch Warehouse \(GRN-\S+\)/)
  const grnNo = (await toast(page).innerText()).match(/GRN-\S+?(?=\))/)?.[0] ?? 'GRN-'
  await expect(drawer(page)).toContainText('None: received without an order')
  await expect(page.getByTestId('grn-lines')).toContainText('SWT-1G')
  await expect(page.getByTestId('grn-lines')).toContainText('Not on an order')
  // the warehouse role does not bill: no bill form
  await expect(page.getByTestId('grn-bill')).toHaveCount(0)
  // posted: Delete is offered disabled with the journal entry named and the undo step
  await expect(page.getByTestId('rec-delete-blocked')).toContainText(/purchase return/i)
  await shot(page, 'as-03-grn-without-po-posted')
  // and it is listed with the other receipts
  await closeAll(page)
  // (UAT 15 Dec: the list no longer shows a Lines column; the receipt is found by its number, and by its item in the list search)
  await expect(page.locator('table')).toContainText(grnNo)
  await page.getByTestId('grid-search').fill('SWT-1G')
  await expect(page.locator('table')).toContainText(grnNo)
  await page.getByTestId('grid-search').fill('')
  // the server refuses a store in another branch
  const r = await page.request.post('/api/goods-receipts', { data: { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SWT-1G', qty: 1, unitCost: '7' }] } })
  expect(r.status()).toBe(403)
})

test('owner: an order received in part with an item the order did not have; the order itself is unchanged', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await api<{ id: string; docNo: string }>(page, 'POST', '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 10, unitPrice: '15' }, { sku: 'BLB-09', qty: 4, unitPrice: '5' }] })
  await api(page, 'POST', `/purchase-orders/${po.id}/confirm`, {})
  await fresh(page, '/#/procurement/orders')
  await page.getByRole('cell', { name: po.docNo, exact: true }).click()
  await expect(drawer(page)).toContainText(po.docNo)
  await page.getByTestId('po-receive-LED-06').fill('6')
  await page.getByTestId('po-receive-BLB-09').fill('0')
  await expect(page.getByTestId('po-extra-note')).toBeVisible()
  await addItem(page, 'TUB-T8', 3, 12)
  await shot(page, 'as-04-po-receive-partial-plus-extra')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/1 item\(s\) not on the order came in on the same receipt; the order itself is unchanged/)
  const o = await api<{ status: string; lines: { sku: string; qty: string; received: string; toReceive: string }[]; grns: { id: string; docNo: string }[] }>(page, 'GET', `/purchase-orders/${po.id}`)
  expect(o.status).toBe('partly_received')
  expect(o.lines.map(l => [l.sku, Number(l.qty), Number(l.received), Number(l.toReceive)])).toEqual([['LED-06', 10, 6, 4], ['BLB-09', 4, 0, 4]])
  await expect(page.getByTestId('po-grns')).toContainText('TUB-T8')
  await shot(page, 'as-05-po-after-receipt-order-unchanged')
  // the receipt opens on its own, with the extra line to bill from there
  await page.getByTestId('po-grns').getByRole('button', { name: o.grns[0]!.docNo }).click()
  await expect(page.getByTestId('grn-lines')).toContainText('Order line')
  await expect(page.getByTestId('grn-lines')).toContainText('Not on an order')
  await shot(page, 'as-06-grn-on-order-with-extra-line')
})

test('finance: bill a receipt without an order in part, at another price; over-billing refused; what is left stays right', async ({ page }) => {
  await signIn(page, 'arjun')
  const grns = await api<Grn[]>(page, 'GET', '/goods-receipts?standalone=1')
  const g = grns.find(x => x.lines.some(l => l.sku === 'SWT-1G'))!
  expect(g.branchId).toBe('BR-SHJ')
  await page.goto('/#/procurement/receipts')
  await page.getByRole('cell', { name: g.docNo, exact: true }).click()
  await expect(page.getByTestId('grn-bill')).toBeVisible()
  await page.getByTestId('grn-bill-qty-SWT-1G').fill('10')
  await page.getByTestId('grn-bill-price-SWT-1G').fill('8')
  await page.getByTestId('grn-bill-ref').fill('NSW-INV-9001')
  await shot(page, 'as-07-bill-receipt-lines-partly')
  await page.getByTestId('grn-bill-post').click()
  await expect(toast(page)).toContainText(/Bill BILL-\S+ posted/)
  const after = await api<Grn>(page, 'GET', `/goods-receipts/${g.id}`)
  expect(after.lines.map(l => [l.sku, Number(l.billed), Number(l.toBill)])).toEqual([['SWT-1G', 10, 2], ['SRV-FIT', 2, 0]])
  await expect(page.getByTestId('grn-bill')).toContainText('SWT-1G')
  await expect(page.getByTestId('grn-bill')).not.toContainText('SRV-FIT')
  await shot(page, 'as-08-receipt-after-part-bill')
  // more than is left to bill is refused by the server
  const r = await page.request.post('/api/purchase-bills', { data: { supplierId: 's3', supplierInvoiceNo: 'NSW-INV-9002', lines: [{ receiptId: g.id, receiptLineNo: 1, qty: '3', unitPrice: '8' }] } })
  expect(r.status()).toBe(409)
  expect(await r.text()).toContain('only 2')
})

test('owner: a purchase return without an order raises a debit note held with the supplier', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/returns')
  await page.getByTestId('prn-new').click()
  await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('ret-party').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('ret-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('ret-reason').fill('Two panels arrived cracked')
  await addItem(page, 'LED-06', 2, 15)
  await shot(page, 'as-09-purchase-return-without-po-form')
  await page.getByTestId('prn-direct-save').click()
  await expect(toast(page)).toContainText(/Return PRN-\S+ posted with debit note DBN-\S+\. AED\s?31\.50 is held with the supplier/)
  await expect(page.getByTestId('rec-delete-blocked')).toBeVisible()
  await shot(page, 'as-10-purchase-return-without-po-posted')
})

test('sales: an order from a quotation changed before it is confirmed; the quotation stays as quoted', async ({ page }) => {
  await signIn(page, 'aisha')
  const q = await api<{ id: string; docNo: string }>(page, 'POST', '/quotations', { customerId: 'c2', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '38' }, { sku: 'LED-18', qty: 5, unitPrice: '49' }] })
  await fresh(page, '/#/sales/quotations', 'Dubai')
  await page.getByRole('tab', { name: /^Ready to send/ }).click() // the list opens on Draft when there are drafts to finish
  await page.getByRole('cell', { name: q.docNo, exact: true }).click()
  await page.getByTestId('quote-accept').click()
  // 21 Dec: accepting first asks which lines the customer took; every line starts accepted
  await page.getByTestId('qa-continue').click()
  await expect(page.getByTestId('so-from-quote')).toBeVisible()
  // change a quantity, take a line out, add an item that was not quoted
  await drawer(page).getByTestId('qty-LED-12').fill('8')
  await drawer(page).getByRole('row', { name: /LED-18/ }).getByRole('button', { name: /Remove/ }).click()
  await addItem(page, 'SRV-FIT', 1, 90)
  await shot(page, 'as-11-order-from-quote-edited')
  await page.getByTestId('so-save').click()
  await expect(toast(page)).toContainText(new RegExp(`${q.docNo} accepted. Sales order SO-\\S+ saved as a draft with the quoted lines, as you changed them. The quotation itself is unchanged.`))
  await page.getByTestId('so-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Sales order SO-\S+ confirmed/)
  const qd = await api<{ status: string; lines: { sku: string; qty: string }[] }>(page, 'GET', `/quotations/${q.id}`)
  expect(qd.status).toBe('accepted')
  expect(qd.lines.map(l => [l.sku, Number(l.qty)])).toEqual([['LED-12', 10], ['LED-18', 5]])
  const soNo = (await toast(page).innerText()).match(/(SO-[\w-]+)/)![1]!
  const so = (await api<{ id: string; docNo: string }[]>(page, 'GET', '/sales-orders')).find(o => o.docNo === soNo)!
  const sd = await api<{ lines: { sku: string; qty: string }[] }>(page, 'GET', `/sales-orders/${so.id}`)
  expect(sd.lines.map(l => [l.sku, Number(l.qty)]).sort()).toEqual([['LED-12', 8], ['SRV-FIT', 1]])
  await shot(page, 'as-12-order-confirmed-quote-unchanged')
})

test('sales: the order invoice with a new rate, a line left out and a service added; pending stays right', async ({ page }) => {
  await signIn(page, 'aisha')
  const so = await api<{ id: string; docNo: string }>(page, 'POST', '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '38' }, { sku: 'LED-18', qty: 4, unitPrice: '49' }] })
  await api(page, 'POST', `/sales-orders/${so.id}/confirm`, {})
  // the warehouse (owner here, Dubai) sends part of it. Goods come in first without an order, so the delivery does not
  // depend on stock that earlier tests in the full run may have used up (combined regression, 9 Dec)
  await signIn(page, 'layla')
  // other open orders in the full run hold stock back (reserved), so bring in what they hold as well (10 Dec)
  const held = async (sku: string) => Math.max(0, Math.ceil(Number((await api<{ reserved: string }[]>(page, 'GET', `/stock?wh=WH-DXB-MAIN&sku=${sku}`))[0]?.reserved ?? 0)))
  await api(page, 'POST', '/goods-receipts', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 6 + await held('LED-12'), unitCost: '20' }, { sku: 'LED-18', qty: 4 + await held('LED-18'), unitCost: '25' }] })
  await api(page, 'POST', `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: '6' }, { lineNo: 2, qty: '4' }] })
  await signIn(page, 'aisha')
  await fresh(page, '/#/sales/orders', 'Dubai')
  await page.getByRole('cell', { name: so.docNo, exact: true }).click()
  await stepInView(page, 'so-invoice-edit')
  await page.getByTestId('so-invoice-edit').click()
  await page.getByTestId('so-inv-qty-LED-12').fill('5')
  await page.getByTestId('so-inv-price-LED-12').fill('36')
  await page.getByTestId('so-inv-desc-LED-12').fill('LED panel 12W, site A')
  await page.getByTestId('so-inv-remove-LED-18').click()
  await addItem(page, 'SRV-FIT', 2, 90)
  await shot(page, 'as-13-invoice-from-order-with-changes')
  await page.getByTestId('so-inv-edit-post').click()
  await expect(toast(page)).toContainText(/Tax invoice INV-\S+ raised from SO-\S+ with your changes\. The order is unchanged\./)
  const o = await api<{ status: string; lines: { sku: string; qty: string; unitPrice: string; invoiced: string; toInvoice: string; toDeliver: string }[] }>(page, 'GET', `/sales-orders/${so.id}`)
  expect(o.lines.map(l => [l.sku, Number(l.qty), Number(l.unitPrice), Number(l.invoiced), Number(l.toInvoice), Number(l.toDeliver)]))
    .toEqual([['LED-12', 10, 38, 5, 1, 4], ['LED-18', 4, 49, 0, 4, 0]])
  await shot(page, 'as-14-invoice-with-changes-posted')
})

test('finance: a sales return without an invoice, stock and a service, in another branch', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/returns')
  await page.getByTestId('srn-new').click()
  await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('ret-party').selectOption({ label: 'Mussafah Industrial Services' })
  await page.getByTestId('ret-wh').selectOption('WH-AUH-MUS')
  await page.getByTestId('ret-reason').fill('Surplus from the Mussafah site returned')
  await addItem(page, 'CBL-25', 2, 60)
  await addItem(page, 'SRV-FIT', 1, 90)
  await shot(page, 'as-15-sales-return-without-invoice-form')
  await page.getByTestId('srn-direct-save').click()
  await expect(toast(page)).toContainText(/Goods received back. Credit note CN-\S+ issued; AED\s?220\.50 is held as the customer's credit/)
  await expect(drawer(page)).toContainText('None: returned without an invoice')
  await shot(page, 'as-16-sales-return-without-invoice-posted')
  // the sales role sees no way to issue one (credit notes are Finance's)
  await signIn(page, 'aisha')
  await page.goto('/#/sales/returns')
  await expect(page.getByTestId('srn-new')).toHaveCount(0)
})

test('delete: a customer nothing uses goes; one with documents names them; a draft order goes; posted names its ledger entry', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await api<{ id: string }>(page, 'POST', '/customers', { name: 'Delete Me Trading' })
  await fresh(page, '/#/crm/customers')
  await page.getByRole('cell', { name: 'Delete Me Trading', exact: true }).click()
  await expect(page.getByTestId('rec-delete')).toBeVisible()
  await shot(page, 'as-17-customer-no-dependents-delete-offered')
  await page.getByTestId('rec-delete').click()
  await shot(page, 'as-18-customer-delete-confirm')
  await page.getByTestId('rec-delete-yes').click()
  await expect(toast(page)).toContainText(/deleted/)
  expect((await page.request.get(`/api/records/customer/${c.id}/dependents`)).status()).toBe(404)
  // a customer with invoices: Delete disabled, the blockers named
  await closeAll(page)
  await page.getByRole('cell', { name: 'Gulf Spark Contracting LLC', exact: true }).click()
  // the first few blockers are named, then "and N more": in a full run receipts and credit notes may come first (combined regression, 9 Dec)
  // round 6: with more than two linked records the note gives the reason and the count, and Show list opens every one of them
  const blocked = page.getByTestId('rec-delete-blocked')
  await expect(blocked).toContainText(/Can't delete: Used by other records\./)
  if (await page.getByTestId('rec-delete-list').count()) {
    await expect(blocked).toContainText(/It has \d+ linked records\./)
    await page.getByTestId('rec-delete-list').click()
    await expect(page.getByTestId('rec-delete-list-body')).toContainText(/Sales invoice|Sales order|Credit note|Customer receipt|Delivery note/)
    await page.getByTestId('rec-delete-list-close').click()
  } else await expect(blocked).toContainText(/Used by (Sales invoice|Sales order|Credit note|Customer receipt|Delivery note)/)
  await shot(page, 'as-19-customer-with-dependents-blocked')
  // a draft order goes; once confirmed it cannot
  await closeAll(page)
  const so = await api<{ id: string; docNo: string }>(page, 'POST', '/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '38' }] })
  const dep = await api<{ deletable: boolean }>(page, 'GET', `/records/sales_order/${so.id}/dependents`)
  expect(dep.deletable).toBe(true)
  await fresh(page, '/#/sales/orders')
  await page.getByRole('cell', { name: so.docNo, exact: true }).click()
  await page.getByTestId('rec-delete').click()
  await page.getByTestId('rec-delete-yes').click()
  await expect(toast(page)).toContainText(/deleted/)
  await shot(page, 'as-20-draft-order-deleted')
  // a posted invoice: never deleted, the ledger entry and the credit note step named
  const inv = (await api<{ id: string; docNo: string }[]>(page, 'GET', '/sales-invoices'))[0]!
  const d = await api<{ deletable: boolean; reason: string; blockers: { label: string }[] }>(page, 'GET', `/records/sales_invoice/${inv.id}/dependents`)
  expect(d.deletable).toBe(false)
  expect(d.reason).toMatch(/credit note/i)
  expect(d.blockers.map(b => b.label)).toContain('Ledger entry')
})

test('delete: roles without the right see no Delete on masters', async ({ page }) => {
  await signIn(page, 'yousuf')
  const r = await page.request.get('/api/records/customer/c4/dependents')
  expect(r.ok()).toBeTruthy()
  expect((await r.json()).allowed).toBe(false)
  expect((await page.request.delete('/api/records/customer/c4')).status()).toBe(403)
  await signIn(page, 'mariam')
  expect((await page.request.delete('/api/records/item/LED-12')).status()).toBe(403)
})
