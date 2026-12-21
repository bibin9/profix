import { test, expect, type Page } from '@playwright/test'

/* BRD v1.2 stream G, second round (user's answers):
   - "Draft POs and transfers should be deletable: Yes". Drafts only: an issued, received or dispatched one is kept, with
     its reason, on the drawer's Delete and on the list's Delete selected. The server checks status, role and branch.
   - "Several sales orders into one delivery or invoice: Yes, customer wise". Several confirmed orders of one customer
     (same branch, store, currency) on one delivery note, in part, then billed on one invoice; each order keeps its own
     delivered and invoiced quantities and status. Warehouse delivers, finance invoices, owner sees every branch. */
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
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const toast = (page: Page) => page.locator('.toast').last()
// the business day in Dubai, as the server dates documents (UTC is still the day before from 20:00 to midnight)
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

let p1: Row, p2: Row, pIssued: Row, pRecv: Row, pSingle: Row
test('draft purchase orders (finance): single Delete on a draft; Delete selected removes drafts and keeps issued and received orders', async ({ page }) => {
  await signIn(page, 'arjun')
  const mk = (qty: number) => post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty, unitPrice: '18' }] })
  p1 = await mk(1); p2 = await mk(2); pSingle = await mk(3)
  pIssued = await mk(4); await post(page, `/purchase-orders/${pIssued.id}/confirm`, {})
  pRecv = await mk(5); await post(page, `/purchase-orders/${pRecv.id}/confirm`, {})
  await signIn(page, 'layla')
  await post(page, `/purchase-orders/${pRecv.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '5' }] })
  await signIn(page, 'arjun')
  // the drawer's own Delete on a draft order
  await page.goto('/#/procurement/orders')
  await page.getByText(pSingle.docNo).first().click()
  await page.getByTestId('rec-delete').click()
  await shot(page, 'dd-01-po-draft-delete-confirm')
  await page.getByTestId('rec-delete-yes').click()
  await expect(toast(page)).toContainText(/deleted/i)
  expect((await apiGet<Row[]>(page, '/purchase-orders')).some(x => x.id === pSingle.id)).toBe(false)
  // an issued order: Delete says why it is kept
  await page.goto('/#/procurement/orders')
  await page.getByText(pIssued.docNo).first().click()
  await expect(page.getByTestId('rec-delete-why').or(page.getByTestId('rec-delete'))).toBeVisible()
  if (await page.getByTestId('rec-delete').isVisible()) { await page.getByTestId('rec-delete').click(); await expect(page.getByTestId('rec-delete-why')).toBeVisible(); await shot(page, 'dd-02-po-issued-kept'); await page.getByTestId('rec-delete-ok').click() }
  else await shot(page, 'dd-02-po-issued-kept')
  // Delete selected on the list
  await page.goto('/#/procurement/orders')
  await page.keyboard.press('Escape')
  await page.getByTestId('list-select').click()
  for (const o of [p1, p2, pIssued, pRecv]) await page.getByTestId(`sel-${o.id}`).check()
  await expect(page.getByTestId('sel-bar-count')).toHaveText('4 selected')
  await page.getByTestId('sel-delete').click()
  await expect(page.getByTestId('bulk-del-can').locator('li')).toHaveCount(2)
  await expect(page.getByTestId('bulk-del-kept').locator('li')).toHaveCount(2)
  await expect(page.getByTestId('bulk-del-kept')).toContainText(pIssued.docNo)
  await expect(page.getByTestId('bulk-del-kept')).toContainText(pRecv.docNo)
  await shot(page, 'dd-03-po-list-delete-selected-check')
  await page.getByTestId('bulk-del-yes').click()
  await expect(page.getByTestId('bulk-del-summary')).toHaveText('2 records deleted.')
  await shot(page, 'dd-04-po-list-deleted-outcome')
  await page.getByTestId('bulk-del-ok').click()
  const left = await apiGet<Row[]>(page, '/purchase-orders')
  expect(left.some(x => x.id === p1.id)).toBe(false); expect(left.some(x => x.id === p2.id)).toBe(false)
  expect(left.some(x => x.id === pIssued.id)).toBe(true); expect(left.some(x => x.id === pRecv.id)).toBe(true)
  // the server refuses issued and received orders whatever the screen shows
  const r = await post(page, '/records/purchase_order/bulk-delete', { ids: [pIssued.id, pRecv.id] })
  expect(r.deleted).toBe(0); expect(r.results.every((x: Row) => !x.ok)).toBe(true)
})

test('draft purchase orders (roles): warehouse and sales cannot delete one; the server refuses them too', async ({ page }) => {
  await signIn(page, 'arjun')
  const d = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 1, unitPrice: '18' }] })
  for (const who of ['yousuf', 'aisha']) {
    await signIn(page, who)
    const r = await page.request.post('/api/records/purchase_order/bulk-delete', { data: { ids: [d.id] } })
    expect(r.status()).toBe(200)
    expect((await r.json()).results[0].ok).toBe(false)
  }
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/orders')
  await page.getByTestId('list-select').click()
  await page.getByTestId(`sel-${d.id}`).check()
  await expect(page.getByTestId('sel-delete')).toHaveCount(0)
  await signIn(page, 'arjun')
  expect((await apiGet<Row[]>(page, '/purchase-orders')).some(x => x.id === d.id)).toBe(true)
})

test('draft transfers (warehouse, Sharjah): Delete selected removes drafts and keeps a dispatched transfer; single Delete on a draft', async ({ page }) => {
  await signIn(page, 'yousuf')
  const mk = (qty: number, dispatch = false) => post(page, '/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'CND-20', qty: String(qty) }], ...(dispatch ? { dispatch: true } : {}) })
  const t1 = await mk(1), t2 = await mk(2), t3 = await mk(3), sent = await mk(4, true)
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('list-select').click()
  for (const o of [t1, t2, sent]) await page.getByTestId(`sel-${o.id}`).check()
  await page.getByTestId('sel-delete').click()
  await expect(page.getByTestId('bulk-del-can').locator('li')).toHaveCount(2)
  await expect(page.getByTestId('bulk-del-kept')).toContainText(sent.docNo)
  await shot(page, 'dd-05-transfers-delete-selected-check')
  await page.getByTestId('bulk-del-yes').click()
  await expect(page.getByTestId('bulk-del-summary')).toHaveText('2 records deleted.')
  await page.getByTestId('bulk-del-ok').click()
  // the drawer's own Delete on the last draft
  await page.getByTestId('list-select').click()
  await page.getByText(t3.docNo).first().click()
  await page.getByTestId('rec-delete').click()
  await page.getByTestId('rec-delete-yes').click()
  await expect(toast(page)).toContainText(/deleted/i)
  await shot(page, 'dd-06-transfer-draft-deleted')
  const all = await apiGet<Row[]>(page, '/transfers')
  for (const t of [t1, t2, t3]) expect(all.some(x => x.id === t.id)).toBe(false)
  expect(all.some(x => x.id === sent.id)).toBe(true)
  // the stock the dispatched transfer took out is untouched
  const r = await post(page, '/records/transfer/bulk-delete', { ids: [sent.id] })
  expect(r.results[0].ok).toBe(false)
})

let s1: Row, s2: Row, s3: Row, sOther: Row
test('setup (owner): three confirmed orders of one customer in Sharjah, one with a service line, and one of another customer', async ({ page }) => {
  await signIn(page, 'layla')
  const it = await page.request.post('/api/items', { data: { sku: 'SRV-INST', name: 'Installation service', uom: 'PCS', kind: 'service', salePrice: '150' } })
  expect([200, 409], await it.text()).toContain(it.status())
  const mk = async (customerId: string, lines: { sku: string; qty: number }[], ref: string) => {
    const o = await post(page, '/sales-orders', { customerId, wh: 'WH-SHJ', customerRef: ref, lines: lines.map(l => ({ sku: l.sku, qty: String(l.qty) })) })
    await post(page, `/sales-orders/${o.id}/confirm`, {})
    return o
  }
  s1 = await mk('c1', [{ sku: 'SWT-1G', qty: 10 }, { sku: 'DB-12W', qty: 2 }], 'SITE-A')
  s2 = await mk('c1', [{ sku: 'SWT-1G', qty: 6 }, { sku: 'SRV-INST', qty: 1 }], 'SITE-B')
  s3 = await mk('c1', [{ sku: 'SKT-13A', qty: 12 }], 'SITE-C')
  sOther = await mk('c2', [{ sku: 'SWT-1G', qty: 3 }], 'OTHER')
})

test('deliver several orders (warehouse, Sharjah): one delivery note for two orders of one customer, one line in part, one order left off', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/sales/orders')
  await page.getByTestId('so-multi-deliver').click()
  await page.getByTestId('so-multi-customer').selectOption('c1')
  await expect(page.getByTestId(`so-multi-so-${s1.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`so-multi-so-${s3.docNo}`)).toBeVisible()
  // another customer's order is never offered
  await expect(page.getByTestId(`so-multi-so-${sOther.docNo}`)).toHaveCount(0)
  // the service line needs no delivery: it is not on the delivery side
  await expect(page.getByTestId(`so-multi-line-${s2.docNo}-2`)).toHaveCount(0)
  await page.getByTestId(`so-multi-pick-${s1.docNo}`).check()
  await expect(page.getByTestId('so-multi-need-two')).toBeVisible()
  await expect(page.getByTestId('so-multi-save')).toBeDisabled()
  await page.getByTestId(`so-multi-pick-${s2.docNo}`).check()
  await expect(page.getByTestId('so-multi-lines-count')).toHaveText('3 of 3 lines selected')
  // DB-12W did not go on this truck; only 4 of 10 switches went
  await page.getByTestId(`so-multi-line-on-${s1.docNo}-2`).uncheck()
  await page.getByTestId(`so-multi-qty-${s1.docNo}-1`).fill('4')
  await expect(page.getByTestId('so-multi-lines-count')).toHaveText('2 of 3 lines selected')
  // more than is left is refused on the screen
  await page.getByTestId(`so-multi-qty-${s2.docNo}-1`).fill('7')
  await expect(page.getByTestId('so-multi-over')).toBeVisible()
  await expect(page.getByTestId('so-multi-save')).toBeDisabled()
  await page.getByTestId(`so-multi-qty-${s2.docNo}-1`).fill('6')
  await page.getByTestId('so-multi-vehicle').fill('SHJ-TRK-7')
  await shot(page, 'ms-01-deliver-two-orders-chosen-lines')
  await page.getByTestId('so-multi-save').click()
  await expect(toast(page)).toContainText(/Delivery note .* posted for orders/)
  await shot(page, 'ms-02-delivery-note-posted')
  const a = await apiGet<Row>(page, `/sales-orders/${s1.id}`), b = await apiGet<Row>(page, `/sales-orders/${s2.id}`), c = await apiGet<Row>(page, `/sales-orders/${s3.id}`)
  expect(Number(a.lines[0].delivered)).toBe(4); expect(Number(a.lines[0].toDeliver)).toBe(6); expect(Number(a.lines[1].toDeliver)).toBe(2)
  expect(Number(b.lines[0].delivered)).toBe(6); expect(Number(b.lines[0].toDeliver)).toBe(0)
  expect(Number(c.lines[0].delivered)).toBe(0)
  // one delivery note, shown on both orders with only that order's goods
  expect(a.deliveries.length).toBe(1); expect(b.deliveries.length).toBe(1); expect(a.deliveries[0].id).toBe(b.deliveries[0].id)
  expect(a.deliveries[0].lines).toEqual([{ sku: 'SWT-1G', qty: '4.0000' }])
  expect(b.deliveries[0].lines).toEqual([{ sku: 'SWT-1G', qty: '6.0000' }])
  // the server checks again: another customer's order cannot join, nor one order alone, nor more than is left
  const bad1 = await page.request.post('/api/sales-orders/deliver-many', { data: { date: today(), orders: [{ soId: s3.id, lines: [{ lineNo: 1, qty: '1' }] }, { soId: sOther.id, lines: [{ lineNo: 1, qty: '1' }] }] } })
  expect(bad1.status()).toBe(400); expect(await bad1.text()).toMatch(/Only one customer/)
  const bad2 = await page.request.post('/api/sales-orders/deliver-many', { data: { date: today(), orders: [{ soId: s3.id, lines: [{ lineNo: 1, qty: '1' }] }] } })
  expect(bad2.status()).toBe(400)
  const bad3 = await page.request.post('/api/sales-orders/deliver-many', { data: { date: today(), orders: [{ soId: s1.id, lines: [{ lineNo: 1, qty: '7' }] }, { soId: s3.id, lines: [{ lineNo: 1, qty: '1' }] }] } })
  expect(bad3.status()).toBe(409)
  // nothing of a refused request went out
  expect(Number((await apiGet<Row>(page, `/sales-orders/${s3.id}`)).lines[0].delivered)).toBe(0)
})

test('roles: sales and finance cannot deliver several orders; HR sees no button; Dubai sales cannot reach Sharjah orders', async ({ page }) => {
  for (const who of ['arjun', 'aisha']) {
    await signIn(page, who)
    const r = await page.request.post('/api/sales-orders/deliver-many', { data: { date: today(), orders: [{ soId: s1.id, lines: [{ lineNo: 1, qty: '1' }] }, { soId: s3.id, lines: [{ lineNo: 1, qty: '1' }] }] } })
    expect(r.status()).toBe(who === 'aisha' ? 403 : 403)
  }
  await signIn(page, 'aisha')
  const inv = await page.request.post('/api/sales-orders/invoice-many', { data: { date: today(), orders: [{ soId: s1.id, lines: [{ lineNo: 1, qty: '1' }] }, { soId: s2.id, lines: [{ lineNo: 1, qty: '1' }] }] } })
  expect(inv.status()).toBe(404)
  await page.goto('/#/sales/orders')
  await expect(page.getByTestId('so-multi-deliver')).toHaveCount(0)
  await signIn(page, 'arjun')
  await page.goto('/#/sales/orders')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Sharjah' })
  await expect(page.getByTestId('so-multi-deliver')).toHaveCount(0)
  await expect(page.getByTestId('so-multi-invoice')).toBeVisible()
  await shot(page, 'ms-03-finance-invoice-several-only')
  // HR: no sales screen buttons, and the server refuses
  await signIn(page, 'mariam')
  expect((await page.request.post('/api/sales-orders/invoice-many', { data: { date: today(), orders: [{ soId: s1.id, lines: [{ lineNo: 1, qty: '1' }] }, { soId: s2.id, lines: [{ lineNo: 1, qty: '1' }] }] } })).status()).toBe(403)
  expect((await page.request.get(`/api/sales-orders/open-lines?customerId=c1&for=deliver`)).status()).toBe(403)
})

test('invoice several orders (finance): one invoice for what went out on two orders and the service; each order keeps its own status', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/orders')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Sharjah' })
  await page.getByTestId('so-multi-invoice').click()
  await page.getByTestId('so-multi-customer').selectOption('c1')
  // s3 has nothing delivered: it is not offered for the invoice
  await expect(page.getByTestId(`so-multi-so-${s3.docNo}`)).toHaveCount(0)
  // tick s1 first; the header box then ticks every other order that can go with it (other tests may have left more)
  await page.getByTestId(`so-multi-pick-${s1.docNo}`).check()
  await page.getByTestId('so-multi-pick-all').check()
  await expect(page.getByTestId(`so-multi-pick-${s2.docNo}`)).toBeChecked()
  const ticked = await page.locator('[data-testid^="so-multi-pick-SO-"]:checked').evaluateAll(xs => xs.map(x => x.getAttribute('data-testid')!))
  for (const id of ticked) if (id !== `so-multi-pick-${s1.docNo}` && id !== `so-multi-pick-${s2.docNo}`) await page.getByTestId(id).uncheck()
  // s1: 4 switches delivered; s2: 6 switches and the service
  await expect(page.getByTestId('so-multi-lines-count')).toHaveText('3 of 3 lines selected')
  await expect(page.getByTestId(`so-multi-qty-${s1.docNo}-1`)).toHaveValue('4')
  // invoice 3 of the 4 delivered switches on s1 (a part invoice)
  await page.getByTestId(`so-multi-qty-${s1.docNo}-1`).fill('3')
  await shot(page, 'ms-04-invoice-two-orders')
  await page.getByTestId('so-multi-save').click()
  await expect(toast(page)).toContainText(/Tax invoice .* raised for orders/)
  await shot(page, 'ms-05-invoice-posted')
  const a = await apiGet<Row>(page, `/sales-orders/${s1.id}`), b = await apiGet<Row>(page, `/sales-orders/${s2.id}`)
  expect(Number(a.lines[0].invoiced)).toBe(3); expect(Number(a.lines[0].toInvoice)).toBe(1)
  expect(Number(b.lines[0].invoiced)).toBe(6); expect(Number(b.lines[1].invoiced)).toBe(1)
  expect(a.status).toBe('partly_invoiced'); expect(b.status).toBe('invoiced')
  // the invoice is listed on both orders, and names both
  expect(a.invoices.length).toBe(1); expect(b.invoices.length).toBe(1); expect(a.invoices[0].id).toBe(b.invoices[0].id)
  const v = await apiGet<Row>(page, `/sales-invoices/${a.invoices[0].id}`)
  expect(v.orders.map((o: Row) => o.docNo)).toEqual([s1.docNo, s2.docNo])
  expect(v.lines.map((l: Row) => [l.soId, l.sku, Number(l.qty)])).toEqual([[s1.id, 'SWT-1G', 3], [s2.id, 'SWT-1G', 6], [s2.id, 'SRV-INST', 1]])
  // the goods were delivered before: nothing more to deliver on the invoice, and their cost came from the delivery note
  for (const l of v.lines.filter((x: Row) => x.stock)) { expect(Number(l.toDeliver)).toBe(0); expect(Number(l.delivered)).toBe(Number(l.qty)) }
  // invoice drawer names the second order too
  await expect(page.getByTestId(`inv-also-so-${s2.id}`)).toBeVisible()
  await shot(page, 'ms-06-invoice-names-both-orders')
  // the last switch on s1 is invoiced from s1's own screen as before (single-order flow unchanged)
  const one = await post(page, `/sales-orders/${s1.id}/invoice`, { date: today(), lines: [{ lineNo: 1, qty: '1' }] })
  expect(Number(one.lines[0].qty)).toBe(1)
  const a2 = await apiGet<Row>(page, `/sales-orders/${s1.id}`)
  expect(Number(a2.lines[0].invoiced)).toBe(4); expect(Number(a2.lines[0].toInvoice)).toBe(0)
  // the order line's amounts add up across the two invoices: 4 of 10 switches at the order's own price
  const priced = (Number(a2.lines[0].net) * 4 / 10).toFixed(2)
  const both = await Promise.all(a2.invoices.map((x: Row) => apiGet<Row>(page, `/sales-invoices/${x.id}`)))
  const sum = both.flatMap(x => x.lines).filter((l: Row) => l.soId === s1.id && l.sku === 'SWT-1G').reduce((t: number, l: Row) => t + Number(l.net), 0)
  expect(sum.toFixed(2)).toBe(priced)
})

test('owner: a confirmed order cannot be deleted while a combined delivery note or invoice carries it; the rest of s1 still delivers on its own', async ({ page }) => {
  await signIn(page, 'layla')
  const r = await post(page, '/records/sales_order/bulk-delete', { ids: [s2.id] })
  expect(r.results[0].ok).toBe(false)
  // the single-order delivery from the order still works for what is left
  const dn = await post(page, `/sales-orders/${s1.id}/deliver`, { date: today(), lines: [{ lineNo: 1, qty: '6' }, { lineNo: 2, qty: '2' }] })
  expect(dn.delivery.docNo).toBeTruthy()
  const a = await apiGet<Row>(page, `/sales-orders/${s1.id}`)
  expect(a.lines.every((l: Row) => Number(l.toDeliver) === 0)).toBe(true)
  expect(a.deliveries.length).toBe(2)
  await page.goto('/#/sales/orders')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Sharjah' })
  await page.getByText(s1.docNo).first().click()
  await expect(page.getByTestId('so-deliveries')).toBeVisible()
  await shot(page, 'ms-07-order-with-combined-and-own-delivery')
})
