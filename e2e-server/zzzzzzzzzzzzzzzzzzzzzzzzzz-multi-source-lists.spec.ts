import { summaryView } from './register-view.ts'
import { test, expect, type Page } from '@playwright/test'

/* One document made from several sources (15 Dec): a bill over several purchase orders, a goods receipt over several orders,
   a delivery note and an invoice over several sales orders, and the returns on them. Each list shows the document once,
   with all its sources, and opens the document itself; the linked-documents panel and the registers count it once. */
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
const drawer = (page: Page) => page.locator('.drawer').last()
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<any> }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const fresh = async (page: Page, hash: string) => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }

const RUN = String(Date.now()).slice(-5), CUST = `Multi Source Trading ${RUN} LLC`, SUP = `Multi Source Supplies ${RUN} LLC`
const S: Row = {}
test.describe.configure({ mode: 'serial' })

test('setup (owner): two orders each way, made into one receipt, one bill, one delivery note and one invoice', async ({ page }) => {
  await signIn(page, 'layla')
  S.cust = await post(page, '/customers', { name: CUST, phone: '+971 6 555 0181', city: 'Sharjah', creditDays: 30, creditLimit: '0' })
  S.sup = await post(page, '/suppliers', { name: SUP, phone: '+971 6 555 0182', city: 'Sharjah', creditDays: 30 })
  const po = async (lines: { sku: string; qty: number; price: string }[]) => {
    const o = await post(page, '/purchase-orders', { supplierId: S.sup.id, wh: 'WH-SHJ', lines: lines.map(l => ({ sku: l.sku, qty: l.qty, unitPrice: l.price })) })
    await post(page, `/purchase-orders/${o.id}/confirm`, {}); return o
  }
  S.p1 = await po([{ sku: 'SWT-1G', qty: 10, price: '12' }])
  S.p2 = await po([{ sku: 'SKT-13A', qty: 8, price: '9' }, { sku: 'DB-12W', qty: 2, price: '140' }])
  S.grn = await post(page, '/goods-receipts', { poIds: [S.p1.id, S.p2.id], deliveryNote: 'MS-DN-1', lines: [{ poId: S.p1.id, lineNo: 1, qty: '10' }, { poId: S.p2.id, lineNo: 1, qty: '8' }, { poId: S.p2.id, lineNo: 2, qty: '2' }] })
  S.bill = await post(page, '/purchase-bills', { supplierId: S.sup.id, supplierInvoiceNo: 'MS-INV-1', date: today(), poIds: [S.p1.id, S.p2.id],
    lines: [{ poId: S.p1.id, poLineNo: 1, qty: '10', unitPrice: '12' }, { poId: S.p2.id, poLineNo: 1, qty: '8', unitPrice: '9' }, { poId: S.p2.id, poLineNo: 2, qty: '2', unitPrice: '140' }] })
  S.prn = await post(page, '/purchase-returns', { poId: S.p2.id, date: today(), reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: '1' }] })
  const so = async (lines: { sku: string; qty: number }[], ref: string) => {
    const o = await post(page, '/sales-orders', { customerId: S.cust.id, wh: 'WH-SHJ', customerRef: ref, lines: lines.map(l => ({ sku: l.sku, qty: String(l.qty) })) })
    await post(page, `/sales-orders/${o.id}/confirm`, {}); return o
  }
  S.s1 = await so([{ sku: 'SWT-1G', qty: 3 }], 'MS-1')
  S.s2 = await so([{ sku: 'SKT-13A', qty: 2 }, { sku: 'DB-12W', qty: 1 }], 'MS-2')
  S.s3 = await so([{ sku: 'SWT-1G', qty: 1 }], 'MS-3')
  S.s4 = await so([{ sku: 'SKT-13A', qty: 1 }], 'MS-4')
  S.dn = await post(page, '/sales-orders/deliver-many', { date: today(), vehicle: '', orders: [{ soId: S.s1.id, lines: [{ lineNo: 1, qty: '3' }] }, { soId: S.s2.id, lines: [{ lineNo: 1, qty: '2' }, { lineNo: 2, qty: '1' }] }] })
  S.inv = await post(page, '/sales-orders/invoice-many', { date: today(), orders: [{ soId: S.s1.id, lines: [{ lineNo: 1, qty: '3' }] }, { soId: S.s2.id, lines: [{ lineNo: 1, qty: '2' }, { lineNo: 2, qty: '1' }] }] })
  // goods not yet sent, delivered and invoiced in one step
  S.inv2 = await post(page, '/sales-orders/invoice-many', { date: today(), deliver: true, vehicle: '', orders: [{ soId: S.s3.id, lines: [{ lineNo: 1, qty: '1' }] }, { soId: S.s4.id, lines: [{ lineNo: 1, qty: '1' }] }] })
  const full = await get(page, `/sales-invoices/${S.inv.id}`)
  S.cn = (await post(page, `/sales-invoices/${S.inv.id}/credit-note`, { reason: 'Wrong colour', lines: [{ lineNo: full.lines[0].lineNo ?? 1, qty: '1', returnQty: '1' }] })).creditNote

})

const load = () => S
const linked = async (page: Page, name: string) => {
  const b = drawer(page).locator('[data-testid$="-linked"]').first()
  await b.click(); const p = page.getByTestId('linked-docs').last(); await expect(p).toBeVisible(); await shot(page, name)
  return p
}
const row = (page: Page, text: string) => page.getByRole('row', { name: new RegExp(text) })
const openRow = async (page: Page, text: string) => { await row(page, text).first().click(); await expect(drawer(page)).toBeVisible() }

test('purchase (owner): a bill over two orders is one row naming both, and every panel and register counts it once', async ({ page }) => {
  const s = load()
  await signIn(page, 'layla')
  await fresh(page, '/#/finance/bills'); await page.getByRole('tab', { name: 'All' }).click()
  await expect(row(page, s.bill.docNo)).toHaveCount(1)
  await expect(row(page, s.bill.docNo)).toContainText(`${s.p1.docNo}, ${s.p2.docNo}`)
  await shot(page, 'ms-01-bills-list-one-row-both-orders')
  // the row opens the bill itself
  await openRow(page, s.bill.docNo); await expect(drawer(page)).toContainText(s.bill.docNo)
  await expect(drawer(page).getByTestId('bill-steps')).toContainText(`${s.p1.docNo}, ${s.p2.docNo}`)
  await expect(drawer(page).getByTestId('bill-orders')).toContainText(s.p2.docNo)
  await shot(page, 'ms-02-bill-panel-both-orders')
  const lb = await linked(page, 'ms-03-bill-linked-documents')
  await expect(lb.getByTestId(`ld-row-${s.p1.docNo}`)).toHaveCount(1); await expect(lb.getByTestId(`ld-row-${s.p2.docNo}`)).toHaveCount(1)
  await expect(lb.getByTestId(`ld-row-${s.grn.docNo}`)).toHaveCount(1)
  await expect(lb.getByTestId(`ld-row-${s.bill.docNo}`)).toHaveCount(1)
  await expect(lb.getByTestId(`ld-row-${s.prn.docNo}`)).toHaveCount(1)
  // the bill opens the second order, whose panel now knows its bill
  await page.keyboard.press('Escape')
  await drawer(page).getByTestId(`bill-order-${s.p2.docNo}`).click()
  await expect(drawer(page)).toContainText(s.p2.docNo)
  await expect(drawer(page).getByTestId('fact-bill')).toContainText(s.bill.docNo)
  await expect(drawer(page).getByTestId('fact-bill')).not.toContainText('Next step')
  await shot(page, 'ms-04-second-order-bill-step-done')
  const l2 = await linked(page, 'ms-05-second-order-linked-documents')
  await expect(l2.getByTestId(`ld-row-${s.bill.docNo}`)).toHaveCount(1)
  await expect(l2.getByTestId(`ld-row-${s.grn.docNo}`)).toHaveCount(1)
  // the first order, unchanged
  await fresh(page, '/#/procurement/orders'); await openRow(page, s.p1.docNo)
  const l1 = await linked(page, 'ms-06-first-order-linked-documents')
  await expect(l1.getByTestId(`ld-row-${s.bill.docNo}`)).toHaveCount(1)
  // purchase returns: one row, no item lines on the list
  await fresh(page, '/#/procurement/returns')
  await expect(row(page, s.prn.docNo)).toHaveCount(1)
  await expect(page.getByRole('columnheader', { name: 'Items' })).toHaveCount(0)
  await shot(page, 'ms-07-purchase-returns-no-lines')
  // the registers: one row each, both orders named
  await fresh(page, '/#/finance/purchase-register'); await summaryView(page) // one row a document
  await expect(row(page, s.bill.docNo)).toHaveCount(1); await expect(row(page, s.bill.docNo)).toContainText(`${s.p1.docNo}, ${s.p2.docNo}`)
  await shot(page, 'ms-08-purchase-register-one-row')
  await fresh(page, '/#/procurement/grn-register'); await summaryView(page) // one row a document
  await expect(row(page, s.grn.docNo)).toHaveCount(1); await expect(row(page, s.grn.docNo)).toContainText(`${s.p1.docNo}, ${s.p2.docNo}`)
  await shot(page, 'ms-09-grn-register-one-row')
  await fresh(page, '/#/finance/payables-ageing'); await shot(page, 'ms-10-payables-ageing')
  // the goods receipt over both orders opens from the bill's linked documents, and its own panel names both orders too
  await fresh(page, '/#/finance/bills'); await page.getByRole('tab', { name: 'All' }).click(); await openRow(page, s.bill.docNo)
  const lb2 = await linked(page, 'ms-03a-bill-linked-documents-again')
  await lb2.getByTestId(`ld-open-${s.grn.docNo}`).click()
  await expect(drawer(page)).toContainText(s.grn.docNo)
  const lg = await linked(page, 'ms-03b-grn-linked-documents')
  await expect(lg.getByTestId(`ld-row-${s.p1.docNo}`)).toHaveCount(1); await expect(lg.getByTestId(`ld-row-${s.p2.docNo}`)).toHaveCount(1)
  await expect(lg.getByTestId(`ld-row-${s.grn.docNo}`)).toHaveCount(1); await expect(lg.getByTestId(`ld-row-${s.bill.docNo}`)).toHaveCount(1)
})

test('sales (owner): an invoice over two orders is one row; its panel names both orders and the delivery note once', async ({ page }) => {
  const s = load()
  await signIn(page, 'layla')
  await fresh(page, '/#/sales/invoices')
  await expect(row(page, s.inv.docNo)).toHaveCount(1)
  await shot(page, 'ms-11-invoices-list-one-row')
  await openRow(page, s.inv.docNo); await expect(drawer(page)).toContainText(s.inv.docNo)
  await expect(drawer(page).getByTestId('fact-orders')).toContainText(`${s.s1.docNo}, ${s.s2.docNo}`)
  await shot(page, 'ms-12-invoice-panel-both-orders')
  const li = await linked(page, 'ms-13-invoice-linked-documents')
  await expect(li.getByTestId(`ld-row-${s.s1.docNo}`)).toHaveCount(1); await expect(li.getByTestId(`ld-row-${s.s2.docNo}`)).toHaveCount(1)
  await expect(li.getByTestId(`ld-row-${s.dn.docNo}`)).toHaveCount(1)
  await expect(li.getByTestId(`ld-row-${s.inv.docNo}`)).toHaveCount(1)
  await expect(li.getByTestId(`ld-row-${s.cn.docNo}`)).toHaveCount(1)
  // delivered and invoiced in one step
  await fresh(page, '/#/sales/invoices'); await openRow(page, s.inv2.docNo)
  const l2 = await linked(page, 'ms-14-invoice-delivered-with-it-linked')
  await expect(l2.getByTestId(`ld-row-${s.s3.docNo}`)).toHaveCount(1); await expect(l2.getByTestId(`ld-row-${s.s4.docNo}`)).toHaveCount(1)
  await expect(l2.locator('[data-testid^="ld-row-DN-"]')).toHaveCount(1)
  // each order on its own still shows its own documents
  await fresh(page, '/#/sales/orders'); await shot(page, 'ms-15-sales-orders')
  await openRow(page, s.s2.docNo)
  const lo = await linked(page, 'ms-16-second-order-linked-documents')
  await expect(lo.getByTestId(`ld-row-${s.s2.docNo}`)).toHaveCount(1); await expect(lo.getByTestId(`ld-row-${s.inv.docNo}`)).toHaveCount(1)
  await fresh(page, '/#/sales/returns'); await expect(row(page, s.cn.docNo)).toHaveCount(1); await shot(page, 'ms-17-sales-returns')
  // packing: one row per delivery note, naming both orders, and the invoice when it came with the delivery
  await fresh(page, '/#/sales/packages')
  await expect(row(page, s.dn.docNo)).toHaveCount(1)
  await expect(row(page, s.dn.docNo)).toContainText(s.inv.docNo)
  await expect(row(page, s.inv2.delivery.docNo)).toContainText(s.inv2.docNo)
  await shot(page, 'ms-18-packing-queue-one-row')
  const q = await get(page, '/packages'); const mine = q.queue.filter((x: Row) => x.deliveryNo === s.dn.docNo)
  expect(mine).toHaveLength(1); expect(mine[0].soNo).toBe(`${s.s1.docNo}, ${s.s2.docNo}`)
  // global search finds the delivery note once, with the invoice that billed both orders
  const hits = await get(page, `/search?q=${encodeURIComponent(s.dn.docNo)}`)
  const dns = hits.groups.find((g: Row) => g.type === 'delivery-notes').hits.filter((h: Row) => h.title === s.dn.docNo)
  expect(dns).toHaveLength(1); expect(dns[0].sub).toContain(s.inv.docNo)
})

test('finance (all branches): the same one row, and both orders in the bill and invoice panels', async ({ page }) => {
  const s = load()
  await signIn(page, 'arjun')
  await fresh(page, '/#/finance/bills'); await page.getByRole('tab', { name: 'All' }).click()
  await expect(row(page, s.bill.docNo)).toHaveCount(1); await expect(row(page, s.bill.docNo)).toContainText(`${s.p1.docNo}, ${s.p2.docNo}`)
  await openRow(page, s.bill.docNo)
  const lb = await linked(page, 'ms-19-finance-bill-linked-documents')
  await expect(lb.getByTestId(`ld-row-${s.p2.docNo}`)).toHaveCount(1)
  await fresh(page, '/#/sales/invoices'); await expect(row(page, s.inv.docNo)).toHaveCount(1)
  await openRow(page, s.inv.docNo)
  const li = await linked(page, 'ms-20-finance-invoice-linked-documents')
  await expect(li.getByTestId(`ld-row-${s.s2.docNo}`)).toHaveCount(1)
})

test('warehouse (Sharjah): both orders read alike, one return row, one packing row', async ({ page }) => {
  const s = load()
  await signIn(page, 'yousuf')
  // the warehouse does not see bills: a fully billed order reads Billed, not Next step, on both orders of the bill
  for (const po of [s.p1, s.p2]) {
    await fresh(page, '/#/procurement/orders'); await openRow(page, po.docNo)
    await expect(drawer(page).getByTestId('fact-bill')).toContainText('Billed')
    await expect(drawer(page).getByTestId('fact-bill')).not.toContainText('Next step')
  }
  await shot(page, 'ms-21a-warehouse-order-billed-step')
  await linked(page, 'ms-21-warehouse-second-order-linked')
  await fresh(page, '/#/procurement/returns'); await expect(row(page, s.prn.docNo)).toHaveCount(1); await shot(page, 'ms-22-warehouse-purchase-returns')
  await fresh(page, '/#/sales/packages'); await expect(row(page, s.dn.docNo)).toHaveCount(1); await shot(page, 'ms-23-warehouse-packing-queue')
})

const heads = (page: Page) => page.locator('main .dt thead').first()
// 15 Dec: no list spells out its item lines; a Lines count and other fields take the width
const noItemLines = async (page: Page, hash: string, want: string[], name: string) => {
  await fresh(page, hash)
  for (const h of want) await expect(heads(page)).toContainText(h)
  await expect(heads(page)).not.toContainText('Items')
  await expect(heads(page)).not.toContainText('To deliver')
  await expect(page.locator('main .dt tbody').first()).not.toContainText('×')
  await shot(page, name)
}

test('lists (owner and warehouse): no list shows item lines; a Lines count and other fields take their place', async ({ page }) => {
  const s = load()
  await signIn(page, 'layla')
  // a transfer sent and received, a material request, a damage write-off and an order ready to pick, so no list is empty
  const tr = await post(page, '/transfers', { date: today(), fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'SWT-1G', qty: '2' }, { sku: 'SKT-13A', qty: '1' }], dispatch: true })
  await post(page, `/transfers/${tr.id}/receive`, { date: today() })
  const mr = await post(page, '/material-requests', { wh: 'WH-SHJ', neededBy: today(), purpose: `Site job ${RUN}`, lines: [{ sku: 'SWT-1G', qty: '4' }, { sku: 'DB-12W', qty: '1' }] })
  const dmg = await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'damage', purpose: 'damage', date: today(), notes: `Dropped ${RUN}`, damageType: 'Breakage', lines: [{ sku: 'SWT-1G', qty: '-1' }] })
  const pk = await post(page, '/sales-orders', { customerId: s.cust.id, wh: 'WH-SHJ', customerRef: 'MS-5', lines: [{ sku: 'SWT-1G', qty: '1' }, { sku: 'SKT-13A', qty: '1' }] })
  await post(page, `/sales-orders/${pk.id}/confirm`, {})
  await noItemLines(page, '/#/sales/packages', ['Delivery', 'Invoice', 'Orders', 'Lines'], 'ms-30-owner-packing-queue')
  // the delivery over two orders names both under Orders, and its invoice under Invoice
  const r = row(page, s.dn.docNo)
  await expect(r).toHaveCount(1)
  await expect(r).toContainText(s.s1.docNo); await expect(r).toContainText(s.s2.docNo)
  await noItemLines(page, '/#/inventory/transfers', ['Lines', 'Dispatched', 'Received', 'In transit'], 'ms-31-owner-transfers')
  await expect(row(page, tr.docNo)).toContainText('2')
  await noItemLines(page, '/#/procurement/requests', ['Lines', 'Requested by'], 'ms-32-owner-material-requests')
  await page.getByRole('tab', { name: 'All' }).click()
  await expect(row(page, mr.docNo)).toHaveCount(1)
  await noItemLines(page, '/#/inventory/damage', ['Lines', 'Details', 'Value'], 'ms-33-owner-damage')
  await expect(row(page, dmg.docNo)).toHaveCount(1)
  await fresh(page, '/#/inventory/pick-lists')
  await page.getByTestId('pick-wh').selectOption({ label: 'Sharjah Branch Warehouse' })
  const pickRow = page.getByTestId('pick-ready-list').getByRole('row', { name: new RegExp(pk.docNo) })
  await expect(pickRow).toHaveCount(1)
  await expect(pickRow).toContainText('2')
  await expect(page.getByTestId('pick-ready-list').locator('thead')).toContainText('Lines')
  await expect(page.getByTestId('pick-ready-list')).not.toContainText('×')
  await shot(page, 'ms-34-owner-pick-ready')
  await noItemLines(page, '/#/procurement/returns', ['Return'], 'ms-35-owner-purchase-returns')
  // search still finds a row by an item code that is no longer shown
  await fresh(page, '/#/sales/packages')
  await page.getByTestId('pkg-queue').getByTestId('dt-search').fill('DB-12W')
  await expect(row(page, s.dn.docNo)).toHaveCount(1)
  await shot(page, 'ms-36-owner-packing-search-by-item')
  await signIn(page, 'yousuf')
  await noItemLines(page, '/#/sales/packages', ['Orders', 'Lines'], 'ms-37-warehouse-packing-queue')
  await expect(row(page, s.dn.docNo)).toContainText(s.s2.docNo)
  await noItemLines(page, '/#/inventory/transfers', ['Lines', 'Received'], 'ms-38-warehouse-transfers')
  await fresh(page, '/#/inventory/pick-lists')
  await page.getByTestId('pick-wh').selectOption({ label: 'Sharjah Branch Warehouse' })
  await expect(page.getByTestId('pick-ready-list').getByRole('row', { name: new RegExp(pk.docNo) })).toHaveCount(1)
  await expect(page.getByTestId('pick-ready-list')).not.toContainText('×')
  await shot(page, 'ms-39-warehouse-pick-ready')
})

test('sales (Dubai only): the Sharjah bill, invoice and delivery are not listed', async ({ page }) => {
  const s = load()
  await signIn(page, 'aisha')
  await fresh(page, '/#/sales/invoices'); await expect(row(page, s.inv.docNo)).toHaveCount(0); await shot(page, 'ms-24-dubai-sales-invoices')
  await fresh(page, '/#/sales/packages'); await expect(row(page, s.dn.docNo)).toHaveCount(0)
})
