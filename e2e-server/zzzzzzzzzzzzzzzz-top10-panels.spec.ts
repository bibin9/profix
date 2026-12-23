import { test, expect, type Page, type Locator } from '@playwright/test'

/*
 * UAT 11 Dec, top 10 fixes, batch 1 (side panels and status texts), on the server build at 1440 × 900, each as the role that
 * does the work: aisha (sales) on a part-delivered sales order, yousuf (Sharjah warehouse) on a purchase order and a received
 * transfer, arjun (finance) on a part-paid supplier bill and the postings.
 *   1  the line tables fit their panel: no column under a side card, no sideways scroll
 *   2  the purchase bills list shows Status without sideways scrolling, its figures on one row
 *   3  the sales order footer stays on one row, extra steps under More
 *   4  one stepper per chain: Quotation, Order, Delivery, Invoice, Payment / Order, Receipt, Bill, Payment / Dispatched, In transit, Received
 *   5a a part-delivered order says Partly delivered; 5b the delete note gives the true reason; 5c no false "No finance postings
 *      yet"; 5d the message after invoicing names the invoice and says the goods were delivered; 5e a part-paid bill says Partly paid
 * The documents are made here (as the Owner, through the API) so the checks do not depend on the seed's state.
 * Screenshots go to SHOTS_DIR when set, one per scenario.
 */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const drawer = (page: Page) => page.locator('.drawer').last()
// 16 Dec: finance postings and history sit in the closed "Ledger entries and system information" section: open it first
const openDetails = async (scope: Locator) => { const d = scope.getByTestId('record-details').last(); if ((await d.getAttribute('open')) === null) await d.getByTestId('record-details-toggle').click() }
const toast = (page: Page) => page.locator('.toast').last()
const pickBranch = async (page: Page, branch?: string) => {
  const b = page.getByRole('combobox', { name: 'Branch' })
  await expect(page.locator('main h1')).toBeVisible()
  if (branch && await b.count() && await b.locator('option', { hasText: branch }).count()) await b.selectOption({ label: branch })
}
const openRow = async (page: Page, route: string, docNo: string, branch: string) => {
  await page.goto(route)
  await pickBranch(page, branch)
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(docNo)
}
type Doc = { id: string; docNo: string }

/** 1: the table ends inside the panel, no side card overlaps it, and nothing around it scrolls sideways. */
const expectFits = async (table: Locator) => {
  await expect(table).toBeVisible()
  const r = await table.evaluate(el => {
    const t = el.getBoundingClientRect()
    const body = el.closest('.drawer-body') as HTMLElement
    const b = body.getBoundingClientRect()
    const cards = [...body.querySelectorAll('.doc-aside > *')].map(c => c.getBoundingClientRect()).filter(c => c.width > 0 && c.height > 0)
    const overlap = cards.some(c => c.left < t.right - 1 && c.right > t.left + 1 && c.top < t.bottom - 1 && c.bottom > t.top + 1)
    let scroll = 0
    for (let p: HTMLElement | null = el as HTMLElement; p && p !== body.parentElement; p = p.parentElement) scroll = Math.max(scroll, p.scrollWidth - p.clientWidth)
    return { past: Math.round(t.right - b.right), overlap, scroll }
  })
  expect(r.past, 'the table runs past the panel').toBeLessThanOrEqual(1)
  expect(r.overlap, 'a side card sits over the table').toBe(false)
  expect(r.scroll, 'the table scrolls sideways').toBeLessThanOrEqual(1)
}
/** 4: the step names of a stepper, in order. */
// the step names alone: since round 9 the current step also says " · this one" inside the same label
const stepNames = async (stepper: Locator) => (await stepper.locator('li .ds-text b').allInnerTexts()).map(s => s.replace(/ · .*$/, ''))
/** 3: every visible footer button sits on one row. */
const footerOneRow = async (page: Page) => {
  // client feedback 16 Dec: on a saved document the next-step buttons are a row at the top (drawer-next)
  const nextRow = drawer(page).getByTestId('drawer-next')
  const tops = await (await nextRow.count() ? nextRow : drawer(page).locator('.drawer-foot-row')).evaluate(el => [...el.querySelectorAll('button')]
    .filter(b => b.offsetParent !== null && !b.closest('[hidden]')).map(b => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2)))
  expect(tops.length).toBeGreaterThan(0)
  expect(Math.max(...tops) - Math.min(...tops), 'the footer wraps onto a second row').toBeLessThanOrEqual(6)
}
/** 5b: the reason the server gives for not deleting, as this user (null when the role may not delete it at all). */
const deleteWhy = async (page: Page, type: string, id: string) => {
  const r = await page.request.get(`/api/records/${type}/${id}/dependents`)
  return r.ok() ? ((await r.json()) as { reason: string | null }).reason : null
}

let so: Doc, po: Doc, trf: Doc, bill: Doc

test.describe.configure({ mode: 'serial' })

test('sales (aisha): a part-delivered order fits 1440, says Partly delivered, one stepper and footer row, true delete and postings notes; the invoice message is true', async ({ page }) => {
  await signIn(page, 'layla')
  so = await apiPost<Doc>(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }, { sku: 'SWT-1G', qty: 2 }] })
  await apiPost(page, `/sales-orders/${so.id}/confirm`, {})
  const lines = (await apiGet<{ lines: { lineNo: number; sku: string }[] }>(page, `/sales-orders/${so.id}`)).lines
  const dn = await apiPost<{ delivery: Doc }>(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: lines.find(l => l.sku === 'LED-12')!.lineNo, qty: 1 }] })

  await signIn(page, 'aisha')
  await openRow(page, '/#/sales/orders', so.docNo, 'Dubai')
  const dr = drawer(page)
  // 5a: one of three panels went out: Partly delivered, never Delivered; the amber note only says an invoice is due
  await expect(dr.locator('.drawer-head h2')).toContainText(/Part(ial)?ly delivered/)
  await expect(dr.locator('.drawer-head h2')).not.toContainText('Delivered')
  await expect(dr.getByTestId('so-invoice-due')).toHaveText('Invoice due for delivered goods')
  // 4: one stepper, the sales chain's five steps
  await expect(dr.getByTestId('doc-steps')).toHaveCount(1)
  expect(await stepNames(dr.getByTestId('so-journey'))).toEqual(['Quotation', 'Order', 'Delivery', 'Invoice', 'Payment'])
  // 1: the line table, This time column included, clear of the Shipping card
  await expect(dr.getByTestId('so-lines').locator('thead')).toContainText('This time')
  await expectFits(dr.getByTestId('so-lines'))
  // 3: the footer on one row; every step still reachable
  await footerOneRow(page)
  await expect(dr.getByTestId('so-invoice')).toBeVisible()
  // 5c: the postings sit on the delivery note; never "No finance postings yet"
  await expect(dr).not.toContainText('No finance postings yet')
  await expect(dr.getByTestId('postings-where')).toContainText(dn.delivery.docNo)
  // 5b: a delivered order says what went out and how to undo it, not that stock is held
  const why = await deleteWhy(page, 'sales_order', so.id)
  if (why != null) { expect(why).toContain('Goods have gone out on its delivery notes'); expect(why).not.toContain('stock is held') }
  if (await dr.getByTestId('rec-delete-why').count()) await expect(dr.getByTestId('rec-delete-why')).toContainText('Goods have gone out')
  await shot(page, 't10-01-so-part-delivered-aisha')
  // 5d: invoice what went out; the message names the invoice and says the goods were delivered, not "stock stays reserved"
  await dr.getByTestId('so-invoice').click()
  await expect(toast(page)).toContainText(new RegExp(`Tax invoice INV-\\S+ raised from ${so.docNo} for AED`))
  await expect(toast(page)).toContainText('It bills goods that were already delivered.')
  await expect(toast(page)).toContainText('The rest of the order is still to deliver.')
  await expect(toast(page)).not.toContainText('Stock stays reserved')
  await shot(page, 't10-02-so-invoiced-message-aisha')
})

test('finance (arjun): the part-delivered order shows the journals of its delivery note and invoice', async ({ page }) => {
  await signIn(page, 'arjun')
  await openRow(page, '/#/sales/orders', so.docNo, 'Dubai')
  const dr = drawer(page)
  await expect(dr).not.toContainText('No finance postings yet')
  await expect(dr.getByTestId('postings-where')).toContainText(/DN-/)
  await expect(dr.getByTestId('postings-where')).toContainText(/INV-/)
  await openDetails(dr)
  await expect(dr.getByTestId('server-postings').first()).toBeVisible()
  await expectFits(dr.getByTestId('so-lines'))
  await shot(page, 't10-03-so-postings-arjun')
})

test('warehouse (yousuf): the purchase order fits 1440 with Receive now, one purchase stepper; after receiving, the true delete and postings notes', async ({ page }) => {
  await signIn(page, 'layla')
  po = await apiPost<Doc>(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: '6', unitPrice: '10' }, { sku: 'LED-12', qty: '2', unitPrice: '40' }] })
  await apiPost(page, `/purchase-orders/${po.id}/confirm`, {})

  await signIn(page, 'yousuf')
  await openRow(page, '/#/procurement/orders', po.docNo, 'Sharjah')
  const dr = drawer(page)
  expect(await stepNames(dr.getByTestId('po-steps'))).toEqual(['Order', 'Receipt', 'Bill', 'Payment'])
  await expect(dr.getByTestId('doc-steps')).toHaveCount(1)
  await expect(dr.getByTestId('po-lines').locator('thead')).toContainText('Receive now')
  await expectFits(dr.getByTestId('po-lines'))
  await footerOneRow(page)
  await shot(page, 't10-04-po-receive-yousuf')
  await dr.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/GRN-|received/i)
  await expect(dr).not.toContainText('No finance postings yet')
  await expect(dr.getByTestId('postings-where')).toContainText(/GRN-/)
  const why = await deleteWhy(page, 'purchase_order', po.id)
  if (why != null) expect(why).toContain('Goods were received against it')
  await expectFits(dr.getByTestId('po-lines'))
  await shot(page, 't10-05-po-received-yousuf')
})

test('warehouse (yousuf): a dispatched transfer fits 1440 with Receive, one transfer stepper; once received, the true delete reason', async ({ page }) => {
  await signIn(page, 'layla')
  trf = await apiPost<Doc>(page, '/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: '2' }] })
  await apiPost(page, `/transfers/${trf.id}/dispatch`, {})

  await signIn(page, 'yousuf')
  await openRow(page, '/#/inventory/transfers', trf.docNo, 'Sharjah')
  const dr = drawer(page)
  expect(await stepNames(dr.getByTestId('transfer-steps'))).toEqual(['Dispatched', 'In transit', 'Received'])
  await expect(dr.getByTestId('doc-steps')).toHaveCount(1)
  await expect(dr.getByTestId('transfer-lines').locator('thead')).toContainText('Receive')
  await expectFits(dr.getByTestId('transfer-lines'))
  await expect(dr).not.toContainText('No finance postings yet')
  await shot(page, 't10-06-transfer-in-transit-yousuf')
  await dr.getByTestId('transfer-receive').click()
  await expect(dr.locator('.drawer-head h2')).toContainText('Received')
  await expect(dr.getByTestId('transfer-receive')).toHaveCount(0)
  await expect(dr).not.toContainText('No finance postings yet')
  // 5b: received, so not "stock held" nor "on the move": the goods are at the other store
  const why = await deleteWhy(page, 'transfer', trf.id)
  if (why != null) { expect(why).toContain('received at the other store'); expect(why).not.toMatch(/stock is held|on the move/) }
  if (await dr.getByTestId('rec-delete-why').count()) await expect(dr.getByTestId('rec-delete-why')).toContainText('received at the other store')
  await shot(page, 't10-07-transfer-received-yousuf')
  // the Owner sees the same reason on the panel
  await signIn(page, 'layla')
  expect(await deleteWhy(page, 'transfer', trf.id)).toContain('received at the other store')
})

test('finance (arjun): a part-paid bill says Partly paid in the list, on the bill and on its order; the bills list fits 1440 with Status in view', async ({ page }) => {
  await signIn(page, 'arjun')
  const ref = `T10-${Date.now() % 1000000}`
  bill = await apiPost<Doc>(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: ref, poId: po.id, lines: [{ poLineNo: 1, qty: '6' }] })
  const total = Number((await apiGet<{ id: string; total: string }[]>(page, '/purchase-bills')).find(b => b.id === bill.id)!.total)
  await apiPost(page, '/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '20', allocations: [{ billId: bill.id, amount: '20' }] })
  expect(total).toBeGreaterThan(20)

  await page.goto('/#/finance/bills')
  await pickBranch(page, 'Sharjah')
  // 2: Status in view without scrolling sideways; the figures on one row
  const table = page.getByTestId('bills-table').locator('table.dt')
  await expect(table.locator('thead')).toContainText('Status')
  expect(await table.evaluate(el => { let s = 0; for (let p: HTMLElement | null = el as HTMLElement; p && p.tagName !== 'MAIN'; p = p.parentElement) s = Math.max(s, p.scrollWidth - p.clientWidth); return s })).toBeLessThanOrEqual(1)
  const statusTh = table.locator('thead th', { hasText: 'Status' })
  expect((await statusTh.boundingBox())!.x + (await statusTh.boundingBox())!.width).toBeLessThanOrEqual(1440)
  const tops = await page.getByTestId('ap-stats').evaluate(el => [...el.children].map(c => Math.round((c as HTMLElement).getBoundingClientRect().top)))
  expect(new Set(tops).size, 'the figures wrap onto a second row').toBe(1)
  // 5e: Partly paid, not Open
  const row = page.getByRole('row', { name: new RegExp(ref) }).first()
  await expect(row).toContainText(/Partly paid/)
  await shot(page, 't10-08-bills-list-partly-paid-arjun')
  await row.locator('td').first().click()
  await expect(drawer(page).locator('.drawer-head h2')).toContainText('Partly paid')
  expect(await stepNames(drawer(page).getByTestId('bill-steps'))).toEqual(['Order', 'Receipt', 'Bill', 'Payment'])
  await shot(page, 't10-09-bill-partly-paid-arjun')
  // its order says the same, and shows the journals of its receipt, bill and payment
  await openRow(page, '/#/procurement/orders', po.docNo, 'Sharjah')
  await expect(drawer(page).getByTestId('po-bill-status')).toHaveText(/Partly paid/)
  await expect(drawer(page)).not.toContainText('No finance postings yet')
  await openDetails(drawer(page))
  await expect(drawer(page).getByTestId('server-postings').first()).toBeVisible()
  await shot(page, 't10-10-po-bill-partly-paid-arjun')
})
