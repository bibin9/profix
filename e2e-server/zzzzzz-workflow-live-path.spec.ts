import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, live path (23 Dec): "View progress" on every document of a sale, a purchase and a stock transfer. What is
   done, by whom; who it waits for; what is left and who does it next. As each role, in parts, over branches, with approvals.
   A document a user may not open is counted and not named. The panel follows what is done on the document under it. */
const PW = 'Profix-e2e-2026', OWN_PW = 'Copper-meadow-2041'
/** Users this file makes: a branch manager, and an auditor whose role may only look at Settings. */
const MADE: Record<string, string> = { omar: 'omar.wf@marwacoast.example', salma: 'salma.wf@marwacoast.example' }
const mail = (who: string) => MADE[who] ?? `${who}@marwacoast.example`, pw = (who: string) => MADE[who] ? OWN_PW : PW
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
interface Doc { id: string; docNo: string; approval?: { status: string; message: string; rule: string; sides?: { who: string; done: boolean }[] }; actions: string[] }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(mail(who)); await page.getByTestId('login-password').fill(pw(who)); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: pw(who) } })).status()).toBe(200) }
const call = async <T,>(page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() as Promise<T> }
const publishApi = async (page: Page, definition: object, tpl = 'pt-sales') => { await page.request.get('/api/process/setup'); await call(page, `/process/templates/${tpl}/draft`, { definition }, 'put'); await call(page, `/process/templates/${tpl}/publish`, { note: 'browser test' }) }
const order = (page: Page, qty: number, wh = 'WH-DXB-MAIN') => call<Doc>(page, '/sales-orders', { customerId: CUST, wh, lines: [{ sku: 'LED-18', qty }] })
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Who the branch manager of every branch is; nobody puts it back as the sample has it. */
const managers = async (page: Page, who: string | null, only = ['BR-DXB', 'BR-AUH', 'BR-SHJ']) => {
  const id = who && ((await (await page.request.get('/api/users')).json()) as { id: string; email: string }[]).find(u => u.email === mail(who))!.id
  await call(page, '/process/people', { branches: only.map(b => ({ id: b, managerId: id })) }, 'put')
}
let CUST = ''


test.use({ actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())
const lv = (x: object) => ({ name: '', need: 'any', roles: [], users: [], ...x }), BM = lv({ positions: ['branch_manager'], escalateAfterHours: 5, escalateToRole: 'owner' }), FIN = lv({ roles: ['finance'] })
const rule = (gate: string, name: string, levels: object[], amountFrom = 500) => ({ id: gate, name, gate, active: true, conditions: { amountFrom }, separate: true, levels })
type Row = Record<string, string>
const get = async (page: Page, path: string) => (await (await page.request.get('/api' + path)).json()) as Row
const me = async (page: Page, who: string) => { await as(page, who) }
/** Open a document from its list, then its progress. */
const openDoc = async (page: Page, list: string, no: string) => {
  await page.goto('/#/' + list); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const b = page.getByTestId('branch-select'); if (await b.isVisible()) { const all = await b.locator('option', { hasText: 'All branches' }).count(); await b.selectOption({ label: all ? 'All branches' : 'Dubai' }) }
  const f = page.getByPlaceholder(/Filter this list|Search/).first(); if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.locator('tr', { hasText: no }).first().locator('td').first().click(); await expect(page.locator('aside.drawer').last()).toContainText(no)
}
// a document opened from the panel lies over the first one, whose own panel stays open under it: look at the top one
const look = async (page: Page) => { await page.locator('aside.drawer').last().getByText('View progress', { exact: true }).click(); await expect(page.locator('aside.drawer').last().getByTestId('lp-head')).toBeVisible() }
const st = (page: Page, id: string) => page.getByTestId(`lp-step-${id}`)
const is = (page: Page, want: Record<string, string>) => Promise.all(Object.entries(want).map(([id, s]) => expect(st(page, id), id).toHaveAttribute('data-state', s)))

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage()
  await as(page, 'layla')
  for (const [who, name, roleId] of [['omar', 'Omar Farouk', 'branch_manager']] as const) {
    if (((await (await page.request.get('/api/users')).json()) as { email: string }[]).some(u => u.email === mail(who))) continue
    await call(page, '/users', { email: mail(who), name, roleId, branches: ['BR-DXB'], password: 'Temp-pass-2026' })
    await page.context().clearCookies()
    expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: 'Temp-pass-2026' } })).status()).toBe(200)
    await call(page, '/auth/change-password', { current: 'Temp-pass-2026', next: OWN_PW }); await as(page, 'layla')
  }
  CUST = (await call<{ id: string }>(page, '/customers', { name: `Harbour Trading ${Date.now() % 100000}`, creditLimit: 500000 })).id
  await managers(page, 'omar'); await publishApi(page, {}); await publishApi(page, {}, 'pt-purchase'); await publishApi(page, {}, 'pt-transfer'); await page.close()
})
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await as(page, 'layla'); for (const f of ['sales', 'purchase', 'transfer']) await publishApi(page, {}, `pt-${f}`); await page.close() })

test('a sale in parts: Sales, Finance and the Owner see the same steps from the order and the invoice; receipts are only counted for Sales', async ({ page }) => {
  await me(page, 'layla'); await publishApi(page, {}); await me(page, 'aisha'); const o = await order(page, 10)
  await signIn(page, 'aisha'); await openDoc(page, 'sales/orders', o.docNo); await look(page)
  await is(page, { quotation: 'passed', sales_order: 'now', delivery_note: 'later', invoice: 'later', payment: 'later' }); await expect(page.getByTestId('lp-head')).toHaveText('Next: Sales order.'); await expect(page.getByTestId('lp-who-sales_order')).toContainText('Aisha Karim'); await shot(page, '2f-01-new-order-sales')
  // confirmed on the document underneath: the open panel follows
  await page.getByTestId('live-path-close').click(); await call(page, `/sales-orders/${o.id}/confirm`)
  await me(page, 'layla'); await call(page, `/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] })
  await me(page, 'arjun'); const r = await call<Row & { invoice?: Row }>(page, `/sales-orders/${o.id}/invoice`), inv = (r.invoice ?? r) as Row
  await signIn(page, 'aisha'); await openDoc(page, 'sales/orders', o.docNo); await look(page)
  await is(page, { sales_order: 'done', delivery_note: 'part', invoice: 'part', payment: 'now' }); await expect(page.getByTestId('lp-left-delivery_note')).toHaveText('6 units still to deliver'); await expect(page.getByTestId('lp-who-delivery_note')).not.toContainText('Aisha'); await expect(st(page, 'delivery_note')).toContainText('Layla Haddad'); await shot(page, '2f-02-partly-delivered-sales')
  await page.getByTestId(`lp-open-${inv.docNo}`).click(); await expect(page.locator('aside.drawer').last()).toContainText(inv.docNo!); await look(page); await expect(page.getByTestId(`lp-doc-${inv.docNo}`).last()).toContainText('this document')
  await me(page, 'arjun'); await call(page, '/customer-receipts', { customerId: CUST, bankAccount: '1110', amount: String((await get(page, `/sales-invoices/${inv.id}`)).total), allocations: [{ invoiceId: inv.id, amount: String((await get(page, `/sales-invoices/${inv.id}`)).total) }] })
  await signIn(page, 'aisha'); await openDoc(page, 'sales/invoices', inv.docNo!); await look(page); await expect(page.getByTestId('lp-hidden-payment')).toHaveText('1 document you cannot open'); await shot(page, '2f-03-invoice-receipt-counted-sales')
  await signIn(page, 'arjun'); await openDoc(page, 'sales/invoices', inv.docNo!); await look(page); await expect(page.getByTestId('lp-hidden-payment')).toHaveCount(0); await is(page, { payment: 'part' }); await expect(st(page, 'payment')).toContainText('Arjun Menon'); await shot(page, '2f-04-invoice-finance')
  await me(page, 'layla'); await call(page, `/sales-orders/${o.id}/deliver`); await me(page, 'arjun'); const r2 = await call<Row & { invoice?: Row }>(page, `/sales-orders/${o.id}/invoice`), inv2 = (r2.invoice ?? r2) as Row, tot = String((await get(page, `/sales-invoices/${inv2.id}`)).total)
  await call(page, '/customer-receipts', { customerId: CUST, bankAccount: '1110', amount: tot, allocations: [{ invoiceId: inv2.id, amount: tot }] })
  await signIn(page, 'layla'); await openDoc(page, 'sales/orders', o.docNo); await look(page); await is(page, { delivery_note: 'done', invoice: 'done', payment: 'done' }); await expect(page.getByTestId('lp-head')).toHaveText('Everything is done.'); await shot(page, '2f-05-all-done-owner')
})

test('approvals on the order: who approved, who is waited for, sent back and sent again; the open panel follows the document', async ({ page }) => {
  await me(page, 'layla'); await managers(page, 'omar', ['BR-DXB']); await publishApi(page, { approvals: [rule('sales_order.confirm', 'Large orders', [BM, FIN])] })
  await me(page, 'aisha'); const o = await order(page, 20)
  await signIn(page, 'aisha'); await openDoc(page, 'sales/orders', o.docNo); await look(page); await expect(page.getByTestId('lp-expects-sales_order')).toContainText('Large orders'); await shot(page, '2f-06-will-need-approval')
  await call(page, '/approvals', { docType: 'sales_order', docId: o.id })
  await signIn(page, 'omar'); await openDoc(page, 'sales/orders', o.docNo); await look(page); await is(page, { sales_order: 'waiting' }); await expect(page.getByTestId('lp-head')).toContainText('Sales order waits for approval by'); await expect(page.getByTestId('lp-level-1')).toHaveAttribute('data-state', 'waiting'); await expect(page.getByTestId('lp-level-1')).toContainText('to be decided by'); await expect(page.getByTestId('lp-level-2')).toHaveAttribute('data-state', 'later'); await shot(page, '2f-07-waiting-for-branch-manager')
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.getByTestId('proc-approve').click(); await expect(page.getByTestId('lp-level-1')).toHaveAttribute('data-state', 'done'); await expect(page.getByTestId('lp-level-1')).toContainText('Approved by Omar Farouk'); await expect(page.getByTestId('lp-level-2')).toHaveAttribute('data-state', 'waiting'); await shot(page, '2f-08-approved-panel-follows')
  await me(page, 'arjun'); const req = ((await (await page.request.get('/api/approvals?scope=mine')).json()) as Row[]).find(x => x.docNo === o.docNo)!; await call(page, `/approvals/${req.id}/send-back`, { reason: 'Please check the delivery date' })
  await signIn(page, 'aisha'); await openDoc(page, 'sales/orders', o.docNo); await look(page); await expect(page.getByTestId(`lp-approval-${o.docNo}`)).toHaveAttribute('data-status', 'sent_back'); await expect(page.getByTestId('lp-level-2')).toContainText('Please check the delivery date'); await is(page, { sales_order: 'now' }); await shot(page, '2f-09-sent-back')
  await call(page, '/approvals', { docType: 'sales_order', docId: o.id }); await openDoc(page, 'sales/orders', o.docNo); await look(page); await expect(page.getByTestId(`lp-approval-${o.docNo}`)).toHaveCount(2); await is(page, { sales_order: 'waiting' })
})

test('a purchase: request, supplier quotes, order, receipt in parts, bill, payment; the warehouse sees bills counted', async ({ page }) => {
  await me(page, 'layla'); await publishApi(page, {}, 'pt-purchase'); const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
  const mr = await call<Row>(page, '/material-requests', { wh: 'WH-SHJ', neededBy: day(6), purpose: 'Site stock', lines: [{ sku: 'LED-12', qty: 10 }] })
  await signIn(page, 'layla'); await page.goto('/#/procurement/requests'); await page.reload(); await page.locator('tr', { hasText: mr.docNo! }).first().click(); await page.getByTestId('mr-progress').click(); await is(page, { material_request: 'waiting', purchase_order: 'later' }); await expect(page.getByTestId('lp-head')).toContainText('waits for approval by'); await expect(page.getByTestId('lp-head')).not.toContainText('Yousuf'); await expect(st(page, 'material_request')).toContainText(mr.docNo!); await shot(page, '2f-10-purchase-request')
  await page.getByTestId('mr-approve').click(); await is(page, { material_request: 'done' }); await expect(page.getByTestId('lp-level-1')).toContainText('Approved by Layla Haddad')
  const q = (await call<{ rfq: Row }>(page, `/material-requests/${mr.id}/rfq`, { supplierIds: ['s1', 's2'] })).rfq
  await page.goto('/#/procurement/rfqs'); await page.reload(); await page.locator('tr', { hasText: q.docNo! }).first().click(); await page.getByTestId('rfq-progress').click(); await is(page, { material_request: 'done', rfq: 'now', purchase_order: 'later' }); await expect(st(page, 'material_request')).toContainText(mr.docNo!); await shot(page, '2f-11-supplier-quotes')
  for (const s of ['s1', 's2']) await call(page, `/rfqs/${q.id}/offers`, { supplierId: s, sku: 'LED-12', price: s === 's1' ? '19' : '21', leadDays: 5 })
  const won = (await call<{ po: Row }>(page, `/rfqs/${q.id}/award`, { supplierId: 's1', reason: '' })).po
  await openDoc(page, 'procurement/orders', won.docNo!); await look(page); await is(page, { material_request: 'done', rfq: 'done', purchase_order: 'now' }); await expect(st(page, 'rfq')).toContainText(q.docNo!); await shot(page, '2f-11b-order-from-quotes')
  const p = await call<Row>(page, '/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '20' }] }); await call(page, `/purchase-orders/${p.id}/confirm`)
  await me(page, 'yousuf'); await call(page, `/purchase-orders/${p.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }); await me(page, 'arjun'); const b = await call<Row>(page, '/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `LP-${Date.now()}`, poId: p.id, lines: [{ poLineNo: 1, qty: 4 }] })
  await signIn(page, 'yousuf'); await openDoc(page, 'procurement/orders', p.docNo!); await look(page); await is(page, { purchase_order: 'done', goods_receipt: 'part', bill: 'part', payment: 'now' }); await expect(page.getByTestId('lp-left-goods_receipt')).toHaveText('6 units still to receive'); await expect(page.getByTestId('lp-hidden-bill')).toHaveText('1 document you cannot open'); await expect(page.getByTestId('live-path')).not.toContainText(b.docNo!); await shot(page, '2f-12-purchase-order-warehouse')
  const grn = await st(page, 'goods_receipt').locator('[data-testid^="lp-open-"]').innerText(); await page.getByTestId(`lp-open-${grn}`).click(); await expect(page.locator('aside.drawer').last()).toContainText(grn); await look(page); await expect(page.getByTestId(`lp-doc-${grn}`).last()).toContainText('this document'); await shot(page, '2f-13-goods-receipt-warehouse')
  await signIn(page, 'arjun'); await openDoc(page, 'finance/bills', b.docNo!); await look(page); await expect(page.getByTestId(`lp-doc-${b.docNo}`)).toContainText('this document'); await is(page, { payment: 'now' }); await expect(page.getByTestId('lp-who-payment')).toContainText(/Arjun Menon|and \d+ more$/); await shot(page, '2f-14-bill-finance')
})

test('a transfer between branches: dispatched, on the way, received', async ({ page }) => {
  await me(page, 'yousuf'); const t = await call<Row>(page, '/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }] })
  await signIn(page, 'yousuf'); await openDoc(page, 'inventory/transfers', t.docNo!); await look(page); await is(page, { transfer: 'done', dispatch: 'now', receive: 'later' }); await shot(page, '2f-15-transfer-ready')
  await call(page, `/transfers/${t.id}/dispatch`); await openDoc(page, 'inventory/transfers', t.docNo!); await look(page); await is(page, { dispatch: 'done', receive: 'now' }); await expect(page.getByTestId('lp-left-receive')).toHaveText('3 units still to receive'); await shot(page, '2f-16-transfer-on-the-way')
  await me(page, 'layla'); await call(page, `/transfers/${t.id}/receive`); await signIn(page, 'layla'); await openDoc(page, 'inventory/transfers', t.docNo!); await look(page); await expect(page.getByTestId('lp-head')).toHaveText('Everything is done.')
})

test('quotation, services, a cancelled order and the invoice-first order; HR has no such document', async ({ page }) => {
  await me(page, 'layla'); await publishApi(page, { rules: { saleOrder: ['invoice_first'] } }); const sku = `SRV-${Date.now() % 100000}`; await call(page, '/items', { brand: 'Generic', sku, name: 'Fitting on site', uom: 'PCS', kind: 'service', salePrice: '100' })
  await me(page, 'aisha'); const q = await call<Row>(page, '/quotations', { customerId: CUST, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validUntil: '2027-12-31', lines: [{ sku: 'LED-18', qty: 5 }] }), s = await call<Row>(page, '/sales-orders', { customerId: CUST, wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 2 }] }), c = await order(page, 1), f = await order(page, 5)
  await call(page, `/sales-orders/${s.id}/confirm`); await call(page, `/sales-orders/${c.id}/cancel`); await call(page, `/sales-orders/${f.id}/confirm`)
  await signIn(page, 'aisha'); await openDoc(page, 'sales/quotations', q.docNo!); await look(page); await is(page, { quotation: 'now', sales_order: 'later' }); await shot(page, '2f-17-quotation')
  const e = await call<Row>(page, '/enquiries', { subject: 'Panels for the lobby', customerId: CUST, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 5 }] }); await openDoc(page, 'sales/enquiries', e.docNo!); await look(page); await expect(st(page, 'enquiry')).toContainText(e.docNo!); await is(page, { quotation: 'now' }); await shot(page, '2f-17b-enquiry')
  await openDoc(page, 'sales/orders', s.docNo!); await look(page); await is(page, { delivery_note: 'not_needed', invoice: 'now' }); await shot(page, '2f-18-services')
  await openDoc(page, 'sales/orders', c.docNo); await look(page); await is(page, { sales_order: 'stopped', invoice: 'passed', payment: 'passed' }); await expect(page.getByTestId('lp-head')).toHaveText('This process has stopped.'); await shot(page, '2f-19-cancelled')
  await openDoc(page, 'sales/orders', f.docNo); await look(page); await is(page, { invoice: 'now', delivery_note: 'later' }); expect((await page.locator('.lp-steps > li').evaluateAll(l => l.map(x => x.getAttribute('data-testid')!.slice(8)))).filter(x => ['delivery_note', 'invoice', 'payment'].includes(x))).toEqual(['invoice', 'delivery_note', 'payment']); await expect(page.getByTestId('lp-setup')).toContainText('Company, version'); await shot(page, '2f-20-invoice-first')
  await me(page, 'mariam'); expect((await page.request.get(`/api/process/progress/sales_order/${f.id}`)).status()).toBe(403)
  await me(page, 'yousuf'); expect((await page.request.get(`/api/process/progress/sales_order/${f.id}`)).status(), 'a Dubai order, for Sharjah').toBe(404)
  await me(page, 'layla'); await publishApi(page, {})
})

test('on a phone, in Arabic and in dark: nothing is cut off; Esc closes the panel and leaves the document', async ({ page }) => {
  await me(page, 'layla'); await managers(page, 'omar', ['BR-DXB']); await publishApi(page, { approvals: [rule('sales_order.confirm', 'Large orders', [BM, FIN])] }); await me(page, 'aisha'); const o = await order(page, 20); await call(page, '/approvals', { docType: 'sales_order', docId: o.id })
  await signIn(page, 'layla'); await openDoc(page, 'sales/orders', o.docNo); await look(page); await page.keyboard.press('Escape'); await expect(page.getByTestId('live-path')).toHaveCount(0); await expect(page.locator('aside.drawer').last()).toContainText(o.docNo)
  for (const w of [360, 390]) { await page.setViewportSize({ width: w, height: 1100 }); await look(page); expect(await wide(page)).toBeLessThanOrEqual(0); expect(await page.locator('.side-panel-body').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0); await shot(page, `2f-21-phone-${w}`); await page.getByTestId('live-path-close').click() }
  await page.setViewportSize({ width: 1280, height: 1000 }); await page.goto('/'); await page.reload(); await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click()
  await page.goto('/#/sales/orders'); await page.reload(); await page.locator('tr', { hasText: o.docNo }).first().locator('td').first().click(); await page.locator('aside.drawer').last().getByText('عرض التقدم').click(); await expect(page.getByTestId('lp-head')).toContainText('بانتظار موافقة'); await shot(page, '2f-22-arabic-dark')
  await me(page, 'layla'); await publishApi(page, {})
})
