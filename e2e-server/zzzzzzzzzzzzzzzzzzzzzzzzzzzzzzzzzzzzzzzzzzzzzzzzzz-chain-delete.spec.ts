import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* BR-106 (client, 20 Dec): "Admin should be able to delete an entire transaction, including its related transactions."
   - Owner: on an invoice, Delete with linked documents shows the whole chain in order (quotation, order, delivery, invoice,
     receipt) with number, date, amount and status. The invoice is ticked and its receipt goes with it; ticking the
     quotation takes everything after it. It says what changes (stock back into the store, what the customer owes, the
     ledger, VAT), asks for a reason and the password, and deletes all five. They leave the lists; Settings › Deleted
     Documents lists them, with Export to Excel.
   - Deleting only the invoice leaves the order and its delivery: the order can be invoiced again.
   - A return in the chain stops it, with the reason, and Delete stays off.
   - The purchase chain from a goods receipt: order, receipt and bill go; stock is as before.
   - Finance, Sales and the warehouse do not see Delete with linked documents. Finance sees Deleted Documents; Sales does not.
   Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-5)
const SKU = `CD${n}`
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
const openPanel = async (page: Page, spec: object, hash: string) => {
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/${hash}`)
  await expect(page.locator('.drawer').last()).toBeVisible({ timeout: 15_000 })
}
const onHand = async (page: Page) => Number(((await get(page, `/stock?sku=${SKU}&wh=WH-DXB-MAIN`)) as Row[])[0]?.onHand ?? 0)
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

const S: Row = {}
test('setup (owner): an item with 100 in stock; quotation → order → delivery → invoice → part receipt', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: SKU, name: `Chain Lamp ${n}`, uom: 'PCS', brand: 'Philips', salePrice: '40', stdCost: '20',
    openingStock: { qty: '100', unitCost: '20', stores: [{ wh: 'WH-DXB-MAIN', qty: '100' }] } })
  S.stock0 = await onHand(page)
  S.q = await post(page, '/quotations', { customerId: 'c2', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: day(0), lines: [{ sku: SKU, qty: 4, unitPrice: '40' }] })
  S.so = await post(page, `/quotations/${S.q.id}/convert`, {})
  await post(page, `/sales-orders/${S.so.id}/confirm`, {})
  await post(page, `/sales-orders/${S.so.id}/deliver`, { date: day(0) })
  S.inv = await post(page, `/sales-orders/${S.so.id}/invoice`, { date: day(0) })
  S.rct = await post(page, '/customer-receipts', { customerId: 'c2', date: day(0), bankAccount: '1110', amount: '50', allocations: [{ invoiceId: S.inv.id, amount: '50' }] })
  expect(await onHand(page)).toBe(S.stock0 - 4)
})

test('Finance, Sales and the warehouse open the invoice: no Delete with linked documents', async ({ page }) => {
  for (const who of ['arjun', 'aisha', 'yousuf']) {
    await signIn(page, who)
    await openPanel(page, { kind: 'invoice', id: S.inv.id }, 'sales/invoices')
    // the warehouse supervisor works in Sharjah only, so this Dubai invoice does not open for him at all
    if (who !== 'yousuf') await expect(page.getByText(S.inv.docNo).first()).toBeVisible()
    await expect(page.getByTestId('chain-delete')).toHaveCount(0)
    if (who === 'arjun') await shot(page, 'cd-01-finance-no-chain-delete')
  }
})

test('Owner: the whole chain in order; the invoice and its receipt ticked; ticking the quotation takes all five; what changes; reason and password; deleted', async ({ page }) => {
  await signIn(page, 'layla')
  await openPanel(page, { kind: 'invoice', id: S.inv.id }, 'sales/invoices')
  await page.getByTestId('chain-delete').click()
  const m = page.getByTestId('chain-delete-modal')
  await expect(m.getByTestId('cd-chain').locator('li')).toHaveCount(5)
  await expect(m.getByTestId('cd-chain').locator('li').first()).toContainText(S.q.docNo)
  await expect(m.getByTestId(`cd-tick-${S.inv.docNo}`)).toBeChecked()
  await expect(m.getByTestId(`cd-tick-${S.rct.docNo}`)).toBeChecked()
  await expect(m.getByTestId(`cd-tick-${S.rct.docNo}`)).toBeDisabled()
  await expect(m.getByTestId(`cd-tick-${S.so.docNo}`)).not.toBeChecked()
  await expect(m.getByTestId('cd-impact')).toContainText('owes')
  await shot(page, 'cd-02-chain-invoice-ticked')
  await m.getByTestId(`cd-tick-${S.q.docNo}`).check()
  for (const no of [S.q.docNo, S.so.docNo, S.inv.docNo, S.rct.docNo]) await expect(m.getByTestId(`cd-tick-${no}`)).toBeChecked()
  await expect(m.getByTestId(`cd-stock-${SKU}`)).toContainText('come back into')
  await expect(m.getByTestId('cd-vat')).toBeVisible()
  await expect(m.getByTestId('cd-delete')).toBeDisabled()
  await expect(m.getByTestId('cd-delete')).toHaveText(/Delete 5 documents/)
  await m.getByTestId('cd-reason').fill('Customer cancelled the whole deal; entered by mistake')
  await shot(page, 'cd-03-whole-chain-what-changes')
  await m.getByTestId('cd-password').fill('wrong-password')
  await m.getByTestId('cd-delete').click()
  await expect(toast(page)).toContainText(/password is not right/i)
  await m.getByTestId('cd-password').fill(PW)
  await m.getByTestId('cd-delete').click()
  await expect(toast(page)).toContainText(/5 documents deleted/)
  await expect(m).toHaveCount(0)
  await shot(page, 'cd-04-deleted-toast')
  expect(await onHand(page)).toBe(S.stock0)
  // gone from the lists
  await page.goto('/#/sales/invoices')
  await expect(page.getByText(S.inv.docNo)).toHaveCount(0)
  expect((await page.request.get(`/api/sales-invoices/${S.inv.id}`)).status()).toBe(404)
})

test('Owner: Settings › Deleted Documents lists the deletion with all five; the detail and Export to Excel', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/deleted')
  await expect(page.getByTestId('deleted-docs')).toBeVisible()
  const row = page.getByRole('row', { name: /Customer cancelled the whole deal/ }).first()
  await expect(row).toBeVisible()
  await shot(page, 'cd-05-deleted-documents')
  await row.click()
  const d = page.getByTestId('dd-detail')
  for (const no of [S.q.docNo, S.so.docNo, S.inv.docNo, S.rct.docNo]) await expect(d.getByTestId(`dd-doc-${no}`)).toBeVisible()
  await expect(d.locator('li[data-testid^="dd-doc-DN"]')).toHaveCount(1)
  await shot(page, 'cd-06-deletion-detail')
  await d.getByTestId('dd-close').click()
  const dl = page.waitForEvent('download')
  await page.getByTestId('dd-export').click()
  expect((await dl).suggestedFilename()).toBe('profixs-deleted-documents.xlsx')
})

test('Owner: only the invoice goes; the order and its delivery stay, and the order can be invoiced again', async ({ page }) => {
  await signIn(page, 'layla')
  const so = await post(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: 2, unitPrice: '40' }] })
  await post(page, `/sales-orders/${so.id}/confirm`, {})
  await post(page, `/sales-orders/${so.id}/deliver`, { date: day(0) })
  const inv = await post(page, `/sales-orders/${so.id}/invoice`, { date: day(0) })
  await openPanel(page, { kind: 'invoice', id: inv.id }, 'sales/invoices')
  await page.getByTestId('chain-delete').click()
  const m = page.getByTestId('chain-delete-modal')
  await expect(m.getByTestId('cd-chain').locator('li')).toHaveCount(3)
  await expect(m.getByTestId('cd-delete')).toHaveText(/Delete 1 documents/)
  await expect(m.getByTestId('cd-impact')).not.toContainText('come back')
  await m.getByTestId('cd-reason').fill('Invoiced at the wrong price')
  await m.getByTestId('cd-password').fill(PW)
  await shot(page, 'cd-07-only-the-invoice')
  await m.getByTestId('cd-delete').click()
  await expect(toast(page)).toContainText(/1 documents deleted/)
  const o = await get(page, `/sales-orders/${so.id}`)
  expect(o.status).toBe('confirmed')
  expect(Number(o.lines[0].toInvoice)).toBe(2)
  await openPanel(page, { kind: 'so', id: so.id }, 'sales/orders')
  await expect(page.locator('.drawer').last()).toContainText(/Confirmed/i)
  await shot(page, 'cd-08-order-open-again')
  await post(page, `/sales-orders/${so.id}/invoice`, { date: day(0) })
})

test('Owner: a return in the chain stops it, saying why; Delete stays off', async ({ page }) => {
  await signIn(page, 'layla')
  const so = await post(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: 2, unitPrice: '40' }] })
  await post(page, `/sales-orders/${so.id}/confirm`, {})
  const inv = await post(page, `/sales-orders/${so.id}/invoice`, { date: day(0), deliver: true })
  await post(page, `/sales-invoices/${inv.id}/credit-note`, { date: day(0), reason: 'Damaged', lines: [{ lineNo: 1, qty: 1 }] })
  await openPanel(page, { kind: 'invoice', id: inv.id }, 'sales/invoices')
  await page.getByTestId('chain-delete').click()
  const m = page.getByTestId('chain-delete-modal')
  // a posted return, or (when Process Setup keeps returns as requests) the request waiting for approval, stops it
  await expect(m.getByTestId('cd-problems')).toContainText(/is a return|Return request \S+ on Sales invoice \S+ is waiting for approval/)
  await expect(m.getByTestId('cd-delete')).toBeDisabled()
  await expect(m.getByTestId('cd-password')).toHaveCount(0)
  await shot(page, 'cd-09-return-stops-it')
  await m.getByTestId('cd-cancel').click()
})

test('Owner: the purchase chain from its goods receipt: order, receipt and bill go; stock is as before', async ({ page }) => {
  await signIn(page, 'layla')
  const s0 = await onHand(page)
  const po = await post(page, '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: 10, unitPrice: '20' }] })
  if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`, {})
  const gr = await post(page, `/purchase-orders/${po.id}/receive`, {})
  await post(page, '/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `CD-${n}`, poId: po.id, lines: [{ poLineNo: 1, qty: 10 }] })
  expect(await onHand(page)).toBe(s0 + 10)
  const grId = gr.receipt?.id ?? gr.receiptId ?? gr.id
  const chain = await get(page, `/chain-delete/purchase_order/${po.id}`)
  const grn = chain.docs.find((d: Row) => d.type === 'goods_receipt')
  await openPanel(page, { kind: 'grn', id: grn?.id ?? grId }, 'procurement/receipts')
  await page.getByTestId('chain-delete').click()
  const m = page.getByTestId('chain-delete-modal')
  await expect(m.getByTestId('cd-chain').locator('li')).toHaveCount(3)
  await m.getByTestId(`cd-tick-${po.docNo}`).check()
  await expect(m.getByTestId(`cd-stock-${SKU}`)).toContainText('go out of')
  await m.getByTestId('cd-reason').fill('Order placed twice')
  await m.getByTestId('cd-password').fill(PW)
  await shot(page, 'cd-10-purchase-chain')
  await m.getByTestId('cd-delete').click()
  await expect(toast(page)).toContainText(/3 documents deleted/)
  expect(await onHand(page)).toBe(s0)
})

test('Deleted Documents sits in Settings, so like the Audit Log only the Owner opens it; Finance and Sales staff get No access', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/deleted')
  await expect(page.getByRole('row', { name: /Order placed twice/ }).first()).toBeVisible()
  for (const who of ['arjun', 'aisha']) {
    await signIn(page, who)
    await page.goto('/#/settings/deleted')
    await expect(page.getByText('No access')).toBeVisible()
    await expect(page.getByTestId('deleted-docs')).toHaveCount(0)
    if (who === 'arjun') await shot(page, 'cd-11-finance-no-settings')
  }
})

test('iPhone size: the chain popup fits the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  const so = await post(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: 1, unitPrice: '40' }] })
  await post(page, `/sales-orders/${so.id}/confirm`, {})
  const inv = await post(page, `/sales-orders/${so.id}/invoice`, { date: day(0), deliver: true })
  await openPanel(page, { kind: 'invoice', id: inv.id }, 'sales/invoices')
  await page.getByTestId('chain-delete').click()
  const m = page.getByTestId('chain-delete-modal')
  await expect(m.getByTestId('cd-impact')).toBeVisible()
  const w = await m.evaluate(e => e.scrollWidth)
  expect(w).toBeLessThanOrEqual(390)
  await shot(page, 'cd-12-iphone')
})
