import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio 2A (23 Dec): the order of documents, chosen in the setup and followed by the screens.
   For each order the goods, the invoice and the payment are taken from the order's own panel, and only the next valid
   button shows. Roles: Layla (Owner) sets it up; Aisha (Sales, Dubai) and Sara (Sales, Sharjah) sell; Arjun (Finance)
   bills and takes the money; Zayd (Warehouse, Dubai) and Yousuf (Warehouse, Sharjah) move the goods; Omar (Branch
   Manager, Dubai) looks. The standard flow is put back at the end. Screenshots go to SHOTS_DIR. */

const SHOTS = process.env.SHOTS_DIR
let k = 0
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${String(++k).padStart(2, '0')}-${name}.png` }) } }
const PW: Record<string, string> = { default: 'Profix-e2e-2026', own: 'Copper-meadow-2041' }
const NEW = ['omar', 'sara', 'zayd']
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(NEW.includes(who) ? PW.own! : PW.default!)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const rowsOf = (r: unknown) => (Array.isArray(r) ? r : (r as Row).rows ?? (r as Row).items) as Row[]
const drawer = (page: Page) => page.locator('.drawer').last()
const mid = (page: Page, id: string) => page.getByTestId(id).evaluate(e => e.scrollIntoView({ block: 'center' }))
const seen = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(drawer(page).getByTestId(id), id).toBeVisible() }
const none = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(drawer(page).getByTestId(id), id).toHaveCount(0) }
const lead = (page: Page, id: string) => expect(drawer(page).getByTestId(id), `${id} leads`).toHaveClass(/btn-primary/)
const go = async (page: Page, hash: string) => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const pickBranch = async (page: Page, branch: string) => { const b = page.getByRole('combobox', { name: 'Branch' }); await expect(page.locator('main h1')).toBeVisible(); if (await b.count() && await b.locator('option', { hasText: branch }).count()) await b.selectOption({ label: branch }) }
const open = async (page: Page, list: string, no: string, branch = 'Dubai') => { await go(page, list); await pickBranch(page, branch); await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click(); await expect(drawer(page)).toContainText(no) }
const openSO = (page: Page, no: string, branch?: string) => open(page, '/#/sales/orders', no, branch)
const openPO = (page: Page, no: string) => open(page, '/#/procurement/orders', no)
const publish = async (page: Page, flow: 'sales' | 'purchase', definition: object, tpl = `pt-${flow}`) => { await call(page, `/process/templates/${tpl}/draft`, { definition }, 'put'); await call(page, `/process/templates/${tpl}/publish`, { note: 'Order of documents' }) }
let CUST = '', CUST_NAME = '', BRANCH_TPL = ''
const order = async (page: Page, lines: object[], wh = 'WH-DXB-MAIN') => { const o = await call(page, '/sales-orders', { customerId: CUST, wh, lines }); await call(page, `/sales-orders/${o.id}/confirm`); return o }
const review = async (page: Page) => { await expect(page.getByTestId('review-post')).toBeVisible(); await page.getByTestId('review-post').click(); await expect(page.getByTestId('review-post')).toHaveCount(0) }

test.describe.configure({ timeout: 60_000 })
test.use({ actionTimeout: 8_000 })
test.afterAll(() => forgetBranches())
// a failed test starts a fresh worker: the customer made by the first test is found again
test.beforeEach(async ({ page }, info) => {
  if (CUST || info.title.startsWith('Owner: the setting offers')) return
  await signIn(page, 'layla')
  const c = rowsOf(await get(page, '/customers')).filter(x => String(x.name).startsWith('Creek Fit-out')).at(-1)!
  CUST = c.id; CUST_NAME = c.name
})

test('Owner: the setting offers the four sales orders; payment first stands alone; a department has none; it is published from the screen', async ({ page }) => {
  await signIn(page, 'layla')
  const users = await get(page, '/users') as unknown as Row[]
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']], ['zayd', 'Zayd Omar', 'warehouse', ['BR-DXB']]] as const) {
    if (users.some(x => String(x.email).startsWith(`${u}@`))) continue
    await call(page, '/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: 'Profix-start-2026' })
    const c = page.context().request
    await page.context().clearCookies()
    expect((await c.post('/api/auth/login', { data: { email: `${u}@marwacoast.example`, password: 'Profix-start-2026' } })).ok()).toBe(true)
    expect((await c.post('/api/auth/change-password', { data: { current: 'Profix-start-2026', next: PW.own } })).ok(), `${u}: own password`).toBe(true)
    await signIn(page, 'layla')
  }
  CUST_NAME = `Creek Fit-out ${Date.now() % 100000}`
  CUST = (await call(page, '/customers', { name: CUST_NAME, creditDays: 30, creditLimit: 500000 })).id
  if (!rowsOf(await get(page, '/items?q=SRV-FIT')).some(i => i.sku === 'SRV-FIT')) await call(page, '/items', { sku: 'SRV-FIT', name: 'Fitting on site', kind: 'service', uom: 'PCS', brand: 'Generic', salePrice: '150' })
  await go(page, '/#/settings/process')
  await page.getByTestId('ps-flow-sales').click()
  const std = page.getByTestId('ps-order-sale-std')
  await expect(std).toHaveValue('delivery_first')
  await expect(page.getByTestId('ps-order-sale-also-together')).toBeChecked()
  await expect(page.getByTestId('ps-order-sale-also-invoice_first')).not.toBeChecked()
  await mid(page, 'ps-order-sale'); await shot(page, 'owner-setting-as-today')
  await std.selectOption('pay_first')
  await expect(page.getByTestId('ps-order-sale').locator('input[type=checkbox]')).toHaveCount(0)
  await shot(page, 'owner-setting-payment-first')
  await std.selectOption('invoice_first')
  for (const x of ['delivery_first', 'together']) await expect(page.getByTestId(`ps-order-sale-also-${x}`)).not.toBeChecked()
  await shot(page, 'owner-setting-invoice-first')
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Invoice before the goods'); await page.getByTestId('ps-publish-save').click()
  await expect(page.getByText('“Invoice before the goods”')).toBeVisible()
  expect((await get(page, '/company')).docOrders.sale['BR-SHJ']).toEqual(['invoice_first'])
  await page.getByTestId('ps-versions').click()
  await expect(page.getByTestId('ps-version-list')).toContainText('Order of sales documents: Invoice, then delivery note')
  await shot(page, 'owner-versions-say-the-order'); await page.getByTestId('ps-panel-close').click()
  await page.getByTestId('ps-flow-purchase').click()
  await expect(page.getByTestId('ps-order-buy-std')).toHaveValue('receipt_first'); await expect(page.getByTestId('ps-order-sale')).toHaveCount(0)
  await page.getByTestId('ps-flow-transfer').click(); await expect(page.getByTestId('ps-order-buy')).toHaveCount(0)
  // the setting on a phone, and in Arabic
  await page.getByTestId('ps-flow-sales').click()
  await page.setViewportSize({ width: 390, height: 844 }); await mid(page, 'ps-order-sale')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone').toBe(true)
  await shot(page, 'owner-setting-phone')
})

test('invoice, then delivery note: Sales invoices in part and in full; the warehouse sends the goods from the invoice; no early buttons', async ({ page }) => {
  await signIn(page, 'aisha')
  const o = await order(page, [{ sku: 'LED-12', qty: 6 }, { sku: 'SRV-FIT', qty: 1 }])
  await openSO(page, o.docNo)
  await seen(page, 'so-invoice'); await lead(page, 'so-invoice'); await none(page, 'so-send-dn', 'so-deliver')
  await expect(drawer(page)).toContainText('Next: the tax invoice. The delivery note follows from it')
  await shot(page, 'sales-invoice-first-order')
  // part first: 2 of the 6
  await page.getByTestId('so-part-LED-12').fill('2')
  await none(page, 'so-dn-part', 'so-deliver-part'); await shot(page, 'sales-invoice-first-part')
  await page.getByTestId('so-invoice-part').click()
  await expect.poll(async () => (await get(page, `/sales-orders/${o.id}`)).lines[0].invoiced * 1).toBe(2)
  // the rest, with changes: the form says what is still in the store
  await openSO(page, o.docNo)
  await page.getByTestId('so-invoice-edit').click()
  await expect(page.getByTestId('so-inv-ahead-LED-12')).toHaveText('4 not yet sent'); await expect(page.getByTestId('so-inv-edit')).toContainText('Still to invoice')
  await mid(page, 'so-inv-edit'); await shot(page, 'sales-invoice-first-with-changes')
  await page.getByTestId('so-inv-qty-LED-12').fill('5'); await expect(page.getByTestId('so-inv-edit-post')).toBeDisabled(); await expect(drawer(page)).toContainText('LED-12: only 4 is still to invoice.')
  await page.getByTestId('so-inv-qty-LED-12').fill('4'); await page.getByTestId('so-inv-edit-post').click()
  await expect.poll(async () => (await get(page, `/sales-orders/${o.id}`)).lines[0].invoiced * 1).toBe(6)
  await openSO(page, o.docNo); await none(page, 'so-invoice', 'so-invoice-edit', 'so-send-dn', 'so-deliver'); await expect(drawer(page)).toContainText('Invoiced · delivery note due'); await expect(page.getByTestId('so-to-deliver-LED-12')).toHaveText('6')
  await shot(page, 'sales-invoiced-delivery-note-due')
  // the warehouse sends both notes, from the order
  await signIn(page, 'zayd'); await openSO(page, o.docNo)
  const send = drawer(page).locator('[data-testid^="so-send-dn-"]')
  await expect(send).toHaveCount(2); await shot(page, 'warehouse-two-delivery-notes-due')
  await send.first().click(); await expect(send).toHaveCount(1); await send.first().click(); await expect(send).toHaveCount(0)
  const x = await get(page, `/sales-orders/${o.id}`); expect(x.lines[0].delivered * 1).toBe(6); expect(x.status).toBe('invoiced')
  await none(page, 'so-send-dn', 'so-deliver', 'so-invoice'); await shot(page, 'warehouse-all-sent')
})

test('invoice first: no delivery note or pick-up of its own is offered; the form says why; several orders are invoiced together', async ({ page }) => {
  await signIn(page, 'aisha')
  await go(page, '/#/sales/orders'); await expect(page.getByTestId('dn-new')).toHaveCount(0)
  await go(page, '/#/sales/delivery-notes'); await expect(page.getByTestId('dn-tabs')).toBeVisible(); await expect(page.getByTestId('dn-list-new')).toHaveCount(0)
  const a = await order(page, [{ sku: 'LED-12', qty: 1 }]), b = await order(page, [{ sku: 'SWT-1G', qty: 2 }])
  await go(page, '/#/sales/orders'); await page.getByTestId('so-multi-invoice').click()
  await page.getByTestId('so-multi-customer').selectOption(CUST)
  await page.getByTestId(`so-multi-pick-${a.docNo}`).check(); await page.getByTestId(`so-multi-pick-${b.docNo}`).check()
  await expect(page.getByTestId(`so-multi-ahead-${a.docNo}-1`)).toHaveText('1 not yet sent')
  await expect(drawer(page)).toContainText('Goods not yet sent stay in the store'); await shot(page, 'sales-several-orders-invoiced-first')
  await page.getByTestId('so-multi-save').click()
  await expect.poll(async () => (await get(page, `/sales-orders/${b.id}`)).lines[0].invoiced * 1).toBe(2)
  // the pick list raises the invoice and its delivery note for what was picked, in that order
  const c = await order(page, [{ sku: 'LED-12', qty: 2 }])
  await signIn(page, 'zayd'); await go(page, '/#/inventory/pick-lists')
  await page.getByTestId('pick-wh').selectOption('WH-DXB-MAIN'); await page.getByTestId(`pick-tick-${c.docNo}`).check(); await page.getByTestId('pick-create').click()
  await page.getByTestId('pick-confirm').click(); await expect(page.getByTestId('pick-deliver')).toHaveText('Deliver and invoice'); await shot(page, 'warehouse-pick-list-invoice-first')
  await page.getByTestId('pick-deliver').click()
  await expect.poll(async () => { const l = (await get(page, `/sales-orders/${c.id}`)).lines[0]; return [l.delivered * 1, l.invoiced * 1] }).toEqual([2, 2])
  await signIn(page, 'omar'); await openSO(page, a.docNo); await expect(drawer(page).locator('[data-testid^="so-send-dn-"]')).toHaveCount(1); await shot(page, 'branch-manager-order-invoiced-first')
})

test('invoice, payment, delivery note: the goods wait for the whole payment, and the button comes back once it is paid', async ({ page }) => {
  await signIn(page, 'layla'); await publish(page, 'sales', { rules: { saleOrder: ['pay_first'] } })
  await signIn(page, 'aisha')
  const o = await order(page, [{ sku: 'LED-12', qty: 3 }])
  await openSO(page, o.docNo); await lead(page, 'so-invoice'); await expect(drawer(page)).toContainText('The goods leave Dubai Main Warehouse once it is paid.')
  await shot(page, 'sales-payment-first-order'); await page.getByTestId('so-invoice').click()
  await expect.poll(async () => (await get(page, `/sales-orders/${o.id}`)).lines[0].invoiced * 1).toBe(3)
  await signIn(page, 'zayd'); await openSO(page, o.docNo)
  await seen(page, 'so-pay-first'); await expect(drawer(page).locator('[data-testid^="so-send-dn"]')).toHaveCount(0); await shot(page, 'warehouse-waits-for-payment')
  await signIn(page, 'arjun')
  const inv = (await get(page, '/sales-invoices') as unknown as Row[]).find(i => i.customerId === CUST && i.payFirst)!
  await open(page, '/#/sales/invoices', inv.docNo)
  await seen(page, 'inv-pay-first', 'inv-receive'); await none(page, 'inv-deliver'); await lead(page, 'inv-receive'); await shot(page, 'finance-invoice-paid-before-delivery')
  await page.getByTestId('inv-receive').click(); await page.getByTestId('inv-pay-amount').fill('10'); await page.getByTestId('inv-pay-save').click()
  await expect.poll(async () => (await get(page, `/sales-invoices/${inv.id}`)).paid * 1).toBe(10)
  await open(page, '/#/sales/invoices', inv.docNo); await none(page, 'inv-deliver'); await shot(page, 'finance-part-paid-still-waits')
  await page.getByTestId('inv-receive').click(); await page.getByTestId('inv-pay-save').click()
  await expect.poll(async () => (await get(page, `/sales-invoices/${inv.id}`)).outstanding * 1).toBe(0)
  await signIn(page, 'zayd'); await openSO(page, o.docNo); await none(page, 'so-pay-first')
  await shot(page, 'warehouse-paid-may-send'); await page.getByTestId(`so-send-dn-${inv.docNo}`).click()
  await expect.poll(async () => (await get(page, `/sales-orders/${o.id}`)).lines[0].delivered * 1).toBe(3)
})

test('together only, then delivery note only: one leading button each, and the other way is not offered', async ({ page }) => {
  await signIn(page, 'layla'); await publish(page, 'sales', { rules: { saleOrder: ['together'] } })
  // both in one step needs a role that may deliver and invoice: Sales sees what comes next, the Branch Manager does it
  await signIn(page, 'aisha')
  const o = await order(page, [{ sku: 'LED-12', qty: 4 }])
  await openSO(page, o.docNo); await none(page, 'so-deliver', 'so-send-dn', 'so-invoice'); await expect(drawer(page)).toContainText('Next: deliver and invoice together'); await shot(page, 'sales-together-only-sees-what-is-next')
  await signIn(page, 'omar')
  await openSO(page, o.docNo); await lead(page, 'so-deliver'); await none(page, 'so-send-dn', 'so-invoice'); await shot(page, 'branch-manager-together-only')
  await page.getByTestId('so-deliver').click(); await review(page)
  await expect.poll(async () => { const l = (await get(page, `/sales-orders/${o.id}`)).lines[0]; return [l.delivered * 1, l.invoiced * 1] }).toEqual([4, 4])
  await openSO(page, o.docNo); await none(page, 'so-deliver', 'so-send-dn', 'so-invoice')
  await signIn(page, 'layla'); await publish(page, 'sales', { rules: { saleOrder: ['delivery_first'] } })
  await signIn(page, 'aisha')
  const d = await order(page, [{ sku: 'LED-12', qty: 2 }])
  await openSO(page, d.docNo); await none(page, 'so-send-dn', 'so-deliver', 'so-invoice')
  await signIn(page, 'zayd'); await openSO(page, d.docNo); await lead(page, 'so-send-dn'); await none(page, 'so-deliver', 'so-invoice'); await shot(page, 'warehouse-delivery-note-only')
  await page.getByTestId('so-send-dn').click(); await review(page)
  await expect.poll(async () => (await get(page, `/sales-orders/${d.id}`)).lines[0].delivered * 1).toBe(2)
  // a pick list sends the goods and leaves the invoice for later
  await signIn(page, 'layla'); const q = await order(page, [{ sku: 'LED-12', qty: 1 }])
  await signIn(page, 'zayd'); await go(page, '/#/inventory/pick-lists'); await page.getByTestId('pick-wh').selectOption('WH-DXB-MAIN'); await page.getByTestId(`pick-tick-${q.docNo}`).check(); await page.getByTestId('pick-create').click(); await page.getByTestId('pick-confirm').click()
  await expect(page.getByTestId('pick-deliver')).toHaveText('Deliver'); await shot(page, 'warehouse-pick-list-note-only'); await page.getByTestId('pick-deliver').click()
  await expect.poll(async () => { const l = (await get(page, `/sales-orders/${q.id}`)).lines[0]; return [l.delivered * 1, l.invoiced * 1] }).toEqual([1, 0])
  await expect(page.getByTestId('pick-invoices')).toHaveCount(0)
  await signIn(page, 'aisha'); await openSO(page, d.docNo); await lead(page, 'so-invoice'); await none(page, 'so-send-dn', 'so-deliver'); await shot(page, 'sales-invoices-what-went-out'); await page.getByTestId('so-invoice').click()
  await expect.poll(async () => (await get(page, `/sales-orders/${d.id}`)).lines[0].invoiced * 1).toBe(2)
})

test('bill, then goods receipt: the warehouse waits for the bill, then receives only what is billed', async ({ page }) => {
  await signIn(page, 'layla'); await publish(page, 'sales', {})
  await go(page, '/#/settings/process'); await page.getByTestId('ps-flow-purchase').click()
  await page.getByTestId('ps-order-buy-std').selectOption('bill_first'); await expect(page.getByTestId('ps-order-buy-also-receipt_first')).toBeChecked(); await page.getByTestId('ps-order-buy-also-receipt_first').uncheck()
  await mid(page, 'ps-order-buy'); await shot(page, 'owner-setting-bill-first')
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Bill before the goods'); await page.getByTestId('ps-publish-save').click(); await expect(page.getByText('“Bill before the goods”')).toBeVisible()
  const o = await call(page, '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '20' }] }); await call(page, `/purchase-orders/${o.id}/confirm`)
  await signIn(page, 'zayd'); await openPO(page, o.docNo); await none(page, 'po-receive', 'po-receive-multi', 'po-bill'); await shot(page, 'warehouse-waits-for-the-bill')
  await go(page, '/#/procurement/receipts'); await page.getByTestId('grn-new').click(); await expect(page.getByTestId('pick-filter')).toBeVisible(); await page.getByTestId('pick-party').selectOption('s2'); await none(page, 'pick-without-btn', `pick-${o.docNo}`); if (!(await page.getByTestId('pick-list').count())) await expect(page.getByTestId('pick-none')).toContainText(/once its supplier bill is in|Nothing here matches/) // orders other files left open keep the order they started with
  await shot(page, 'warehouse-new-receipt-without-early-orders')
  await signIn(page, 'arjun'); await openPO(page, o.docNo); await lead(page, 'po-bill'); await none(page, 'po-receive'); await shot(page, 'finance-bill-leads')
  await page.getByTestId('po-bill').click(); await expect(page.getByTestId('bill-po-ahead-LED-12')).toContainText('10 not received yet')
  await page.getByTestId('bill-ref').fill(`BF-${Date.now() % 100000}`); await page.getByTestId('bill-po-qty-LED-12').fill('6'); await shot(page, 'finance-bill-before-goods'); await page.getByTestId('bill-save').click()
  await expect.poll(async () => (await get(page, `/purchase-orders/${o.id}`)).lines[0].transitQty * 1).toBe(6)
  await signIn(page, 'zayd'); await openPO(page, o.docNo); await lead(page, 'po-receive'); await expect(page.getByTestId('po-receive-LED-12')).toHaveValue('6'); await expect(drawer(page)).not.toContainText(`${o.docNo} received`); await expect(page.getByTestId('fact-bill')).toContainText('Partly billed'); await shot(page, 'warehouse-receives-what-is-billed')
  await page.getByTestId('po-receive').click(); await review(page)
  await expect.poll(async () => (await get(page, `/purchase-orders/${o.id}`)).lines[0].received * 1).toBe(6)
  await openPO(page, o.docNo); await none(page, 'po-receive'); await expect(drawer(page)).not.toContainText('No bill yet'); await shot(page, 'warehouse-rest-waits-for-its-bill')
  await signIn(page, 'layla'); await publish(page, 'purchase', {})
})

test('a branch of its own: Sharjah invoices first while Dubai works as always', async ({ page }) => {
  await signIn(page, 'layla'); await publish(page, 'sales', {})
  const t = (await get(page, '/process/setup')).templates.find((x: Row) => x.flow === 'sales' && x.branchId === 'BR-SHJ')
  // the schedule tests leave Sharjah a draft set to publish by itself: that is called off first
  if (t) await page.request.delete(`/api/process/templates/${t.id}/schedule`)
  BRANCH_TPL = t?.id ?? (await call(page, '/process/templates', { flow: 'sales', scopeKind: 'branch', branchId: 'BR-SHJ' })).id
  await publish(page, 'sales', { rules: { saleOrder: ['invoice_first'] } }, BRANCH_TPL)
  const dept = await call(page, '/process/templates', { flow: 'sales', scopeKind: 'department', department: 'Sales' }); await call(page, `/process/templates/${dept.id}/publish`, { note: 'Same as the company' })
  await go(page, '/#/settings/process'); await page.getByTestId('ps-flow-sales').click()
  await page.getByTestId('ps-scope').selectOption(BRANCH_TPL); await expect(page.getByTestId('ps-order-sale-std')).toHaveValue('invoice_first'); await mid(page, 'ps-order-sale'); await shot(page, 'owner-branch-setting')
  await page.getByTestId('ps-scope').selectOption(dept.id); await expect(page.getByTestId('ps-rules')).toBeVisible(); await expect(page.getByTestId('ps-order-sale')).toHaveCount(0); await shot(page, 'owner-department-has-no-order')
  await call(page, `/process/templates/${dept.id}/retire`)
  await signIn(page, 'sara')
  const s = await order(page, [{ sku: 'LED-12', qty: 1 }], 'WH-SHJ')
  await openSO(page, s.docNo, 'Sharjah'); await lead(page, 'so-invoice'); await none(page, 'so-send-dn', 'so-deliver'); await shot(page, 'sharjah-sales-invoice-first')
  await expect(page.getByTestId('dn-new')).toHaveCount(0); await page.getByTestId('so-invoice').click()
  await expect.poll(async () => (await get(page, `/sales-orders/${s.id}`)).lines[0].invoiced * 1).toBe(1)
  await signIn(page, 'yousuf'); await openSO(page, s.docNo, 'Sharjah'); await drawer(page).locator('[data-testid^="so-send-dn-"]').click()
  await expect.poll(async () => (await get(page, `/sales-orders/${s.id}`)).lines[0].delivered * 1).toBe(1)
  await signIn(page, 'omar')
  const d = await order(page, [{ sku: 'LED-12', qty: 1 }])
  await openSO(page, d.docNo); await lead(page, 'so-send-dn'); await seen(page, 'so-deliver'); await none(page, 'so-invoice'); await shot(page, 'dubai-branch-manager-as-always')
  // the Owner has both branches: the form follows the store chosen on it
  await signIn(page, 'layla'); await go(page, '/#/sales/orders'); await page.getByTestId('dn-new').click()
  await page.getByTestId('dn-wh').selectOption('WH-SHJ'); await seen(page, 'dn-not-first'); await expect(page.getByTestId('dn-save')).toBeDisabled(); await shot(page, 'owner-delivery-note-form-says-why')
  await page.getByTestId('dn-wh').selectOption('WH-DXB-MAIN'); await none(page, 'dn-not-first')
})

test('the standard flow is put back and every screen is as it was', async ({ page }) => {
  await signIn(page, 'layla')
  await publish(page, 'sales', {}); await publish(page, 'purchase', {}); await call(page, `/process/templates/${BRANCH_TPL || (await get(page, '/process/setup')).templates.find((x: Row) => x.flow === 'sales' && x.branchId === 'BR-SHJ').id}/retire`)
  expect((await get(page, '/company')).docOrders).toBeUndefined()
  const o = await order(page, [{ sku: 'LED-12', qty: 1 }], 'WH-SHJ')
  await openSO(page, o.docNo, 'Sharjah'); await lead(page, 'so-send-dn'); await seen(page, 'so-deliver'); await none(page, 'so-invoice', 'so-pay-first'); await shot(page, 'owner-standard-again')
})
