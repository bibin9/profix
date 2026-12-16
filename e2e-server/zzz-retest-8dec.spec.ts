import { test, expect, type Page } from '@playwright/test'

/* Open findings of the 8 December retest (server build), checked as each role:
   R01 a confirmed sales order is invoiced, delivered, or both together, from the order itself; each role sees only its steps.
   R02 the purchase order lists each goods receipt with its own number and date.
   R03 the General Ledger in Arabic has no English left in its date ranges and columns; Price history is a 44px tap on a phone.
   R04 a missing file is a 404, not the page. Runs last; it makes its own documents. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
/** The top bar's branch follows the user's first branch; pick the one the document belongs to when the user has a choice. */
const pickBranch = async (page: Page, branch?: string) => {
  const b = page.getByRole('combobox', { name: 'Branch' })
  await expect(page.locator('main h1')).toBeVisible()
  if (branch && await b.count() && await b.locator('option', { hasText: branch }).count()) await b.selectOption({ label: branch })
}
const openSO = async (page: Page, docNo: string, branch = 'Dubai') => {
  await page.goto('/#/sales/orders')
  await pickBranch(page, branch)
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(docNo)
}
const openPO = async (page: Page, docNo: string, branch = 'Sharjah') => {
  await page.goto('/#/procurement/orders')
  await pickBranch(page, branch)
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(docNo)
}
type Doc = { id: string; docNo: string }
type SO = Doc & { status: string; lines: { lineNo: number; sku: string; invoiced: string; toInvoice: string }[]; deliveries: { docNo: string; invoiceId: string; lines: { sku: string; qty: string }[] }[] }
const onHand = async (page: Page, sku: string, wh: string) => Number((await apiGet<{ sku: string; wh: string; onHand: string }[]>(page, '/stock')).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)

let so: Doc
const invoicesOf = async (page: Page, soId: string) => (await apiGet<{ invoices: Doc[] }>(page, `/sales-orders/${soId}`)).invoices

/* 9 Dec: the order of a sale is sales order → delivery note → tax invoice → delivery receipt. These R01 checks were written when
   the invoice came first; they now check the same roles in the new order: the warehouse sends the delivery note from the order,
   sales or finance invoice what went out, and the customer's delivery receipt is recorded on the invoice. */
test('R01 sales role: nothing to invoice until the goods go out; then invoices what was delivered and records the delivery receipt', async ({ page }) => {
  await signIn(page, 'layla')
  so = await apiPost<Doc>(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }, { sku: 'SWT-1G', qty: 2 }] })
  await apiPost(page, `/sales-orders/${so.id}/confirm`, {})
  await page.context().clearCookies()
  await signIn(page, 'aisha')
  await openSO(page, so.docNo)
  let dr = drawer(page)
  // sales cannot send goods and nothing has gone out: no invoice, no delivery buttons; the journey says what comes next
  await expect(dr.getByTestId('so-invoice')).toHaveCount(0)
  await expect(dr.getByTestId('so-send-dn')).toHaveCount(0)
  await expect(dr.getByTestId('so-deliver')).toHaveCount(0)
  await expect(dr.getByTestId('so-journey')).toContainText('Next: the delivery note from this order')
  await shot(page, '720-so-sales-before-delivery')
  // the warehouse (here the Owner) sends 1 panel
  await page.context().clearCookies()
  await signIn(page, 'layla')
  const lines = (await apiGet<SO>(page, `/sales-orders/${so.id}`)).lines
  await apiPost(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: lines.find(l => l.sku === 'LED-12')!.lineNo, qty: 1 }] })
  await page.context().clearCookies()
  await signIn(page, 'aisha')
  await openSO(page, so.docNo)
  dr = drawer(page)
  await expect(dr.getByTestId('so-invoice')).toHaveText('Invoice delivered goods')
  await expect(dr.getByTestId('so-send-dn')).toHaveCount(0)
  await expect(dr.getByTestId('so-part-hint')).toContainText('up to what was delivered and not yet invoiced')
  await shot(page, '721-so-sales-invoice-delivered')
  await dr.getByTestId('so-invoice').click()
  await expect(toast(page)).toContainText(new RegExp(`Tax invoice INV-\\d{4}-\\d{5} raised from ${so.docNo}`))
  const o = await apiGet<SO>(page, `/sales-orders/${so.id}`)
  expect(o.status).toBe('partly_invoiced')
  expect(o.lines.find(l => l.sku === 'LED-12')!.invoiced).toBe('1.0000')
  expect(o.lines.find(l => l.sku === 'SWT-1G')!.invoiced).toBe('0.0000')
  // the invoice opens: the journey shows order, delivery note, invoice, and the delivery receipt as the next step
  const inv = drawer(page)
  await expect(inv.getByTestId('journey-receipt')).toBeVisible()
  await inv.getByTestId('inv-drc').click()
  await inv.getByTestId('drc-who').fill('Rashid (site store)')
  await shot(page, '722-invoice-delivery-receipt-form')
  await inv.getByTestId('drc-save').click()
  await expect(toast(page)).toContainText(/Delivery receipt DRC-\d{4}-\d{5} recorded, signed by Rashid \(site store\). Everything delivered is signed for./)
  await expect(drawer(page).getByTestId('inv-drc')).toHaveCount(0)
  await expect(drawer(page).getByTestId('drc-list')).toContainText('Rashid (site store)')
  await shot(page, '723-invoice-delivery-receipt-done')
  await page.keyboard.press('Escape')
  await openSO(page, so.docNo)
  await expect(drawer(page).getByTestId('so-invoice')).toHaveCount(0) // nothing delivered is left to invoice
})

test('R01 owner: sends part on a delivery note, then delivers and invoices the rest in one click; partial delivery receipt; stock and the order follow', async ({ page }) => {
  await signIn(page, 'layla')
  const led0 = await onHand(page, 'LED-12', 'WH-DXB-MAIN'), swt0 = await onHand(page, 'SWT-1G', 'WH-DXB-MAIN')
  await openSO(page, so.docNo)
  const dr = drawer(page)
  await expect(dr.getByTestId('so-send-dn')).toHaveText('Deliver the rest')
  await expect(dr.getByTestId('so-deliver')).toHaveText('Deliver and invoice the rest')
  await expect(dr.getByTestId('so-invoice')).toHaveCount(0) // what went out is invoiced already
  await dr.getByTestId('so-part-SWT-1G').fill('1')
  await shot(page, '724-so-owner-part-delivery')
  await dr.getByTestId('so-dn-part').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/Delivery note DN-\d{4}-\d{5} created. Stock issued from Dubai/)
  // delivered and not invoiced: the invoice is now a next step, with the delivery note for the rest
  await expect(drawer(page).getByTestId('so-invoice')).toHaveText('Invoice delivered goods')
  // UAT 11 Dec: part of the order is still to go out, so the panel says Partly delivered, never Delivered
  await expect(drawer(page).getByTestId('so-invoice-due')).toHaveText('Invoice due for delivered goods')
  await expect(drawer(page).locator('.drawer-head h2')).toContainText('Partly delivered')
  await expect(drawer(page).locator('.drawer-head h2')).not.toContainText('Delivered') // case-sensitive: Partly delivered is fine
  await shot(page, '725-so-owner-delivered-not-invoiced')
  await drawer(page).getByTestId('so-deliver').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/Delivered and invoiced: INV-\d{4}-\d{5} with delivery note DN-\d{4}-\d{5}/)
  const o = await apiGet<SO>(page, `/sales-orders/${so.id}`)
  expect(o.status).toBe('invoiced')
  expect(o.deliveries).toHaveLength(3)
  await expect(drawer(page).getByTestId('so-deliver')).toHaveCount(0)
  await expect(drawer(page).getByTestId('so-send-dn')).toHaveCount(0)
  await expect(drawer(page).getByTestId('so-invoice')).toHaveCount(0)
  await expect(drawer(page).getByText('Deliveries (3)')).toBeVisible()
  // every unit went out once: 2 more LED-12 (1 went earlier) and 2 SWT-1G
  expect(led0 - await onHand(page, 'LED-12', 'WH-DXB-MAIN')).toBe(2)
  expect(swt0 - await onHand(page, 'SWT-1G', 'WH-DXB-MAIN')).toBe(2)
  await shot(page, '726-so-owner-all-done')
  // the last invoice: the customer signs for 1 of the 2 panels; the rest stays waiting and the button stays
  const last = (await invoicesOf(page, so.id)).sort((a, b) => a.docNo < b.docNo ? 1 : -1)[0]!
  await drawer(page).getByRole('button', { name: last.docNo }).first().click()
  const inv = drawer(page)
  await expect(inv).toContainText(last.docNo)
  await inv.getByTestId('inv-drc').click()
  await inv.getByTestId('drc-qty-LED-12').fill('1')
  await inv.getByTestId('drc-who').fill('Store keeper Ali')
  await inv.getByTestId('drc-note').fill('1 panel left on the van')
  await inv.getByTestId('drc-save').click()
  await expect(toast(page)).toContainText(/Still to be signed for: LED-12 \(1 not signed for\)/)
  await expect(drawer(page).getByTestId('drc-wait-LED-12')).toHaveText('1')
  await expect(drawer(page).getByTestId('inv-drc')).toBeVisible()
  await shot(page, '727-invoice-partial-delivery-receipt')
})

test('R01 warehouse: the Sharjah storekeeper sends the delivery note from the order, and is offered nothing else', async ({ page }) => {
  await signIn(page, 'layla')
  const o = await apiPost<Doc>(page, '/sales-orders', { customerId: 'c2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1 }] })
  await apiPost(page, `/sales-orders/${o.id}/confirm`, {})
  await page.context().clearCookies()
  await signIn(page, 'yousuf')
  const before = await onHand(page, 'LED-12', 'WH-SHJ')
  await openSO(page, o.docNo, 'Sharjah')
  const dr = drawer(page)
  await expect(dr.getByTestId('so-send-dn')).toHaveText('Create delivery note')
  await expect(dr.getByTestId('so-invoice')).toHaveCount(0)
  await expect(dr.getByTestId('so-deliver')).toHaveCount(0)
  await shot(page, '728-so-warehouse-send-dn')
  await dr.getByTestId('so-send-dn').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/Delivery note DN-\d{4}-\d{5} created/)
  expect(before - await onHand(page, 'LED-12', 'WH-SHJ')).toBe(1)
  await expect(drawer(page).getByTestId('so-send-dn')).toHaveCount(0)
  await expect(drawer(page).getByTestId('so-invoice')).toHaveCount(0) // the storekeeper does not invoice
  await shot(page, '729-so-warehouse-delivered')
})

test('R01 finance: invoices a delivered order from the order; no delivery buttons; HR cannot open orders', async ({ page }) => {
  await signIn(page, 'layla')
  const o = await apiPost<Doc>(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SWT-1G', qty: 1 }] })
  await apiPost(page, `/sales-orders/${o.id}/confirm`, {})
  await apiPost(page, `/sales-orders/${o.id}/deliver`, {})
  await page.context().clearCookies()
  await signIn(page, 'arjun')
  await openSO(page, o.docNo)
  const dr = drawer(page)
  await expect(dr.getByTestId('so-deliver')).toHaveCount(0)
  await expect(dr.getByTestId('so-send-dn')).toHaveCount(0)
  await dr.getByTestId('so-invoice').click()
  await expect(toast(page)).toContainText(/Tax invoice INV-\d{4}-\d{5} raised/)
  expect((await apiGet<SO>(page, `/sales-orders/${o.id}`)).status).toBe('invoiced')
  await shot(page, '730-so-finance-invoiced')
  await page.context().clearCookies()
  await signIn(page, 'mariam')
  expect((await page.request.get(`/api/sales-orders/${o.id}`)).status()).toBe(403)
})

test('R02: the purchase order shows each goods receipt with its own number, date and quantity, for the storekeeper and finance', async ({ page }) => {
  await signIn(page, 'arjun')
  const po = await apiPost<Doc>(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '11' }] })
  await apiPost(page, `/purchase-orders/${po.id}/confirm`, {})
  await page.context().clearCookies()
  await signIn(page, 'yousuf')
  const y = new Date(Date.now() + 4 * 3600e3 - 86400e3).toISOString().slice(0, 10) // yesterday in Dubai
  const g1 = await apiPost<{ receipt: Doc }>(page, `/purchase-orders/${po.id}/receive`, { date: y, deliveryNote: 'SUP-DN-1', lines: [{ lineNo: 1, qty: 2 }] })
  await openPO(page, po.docNo)
  await drawer(page).getByTestId('po-receive-LED-12').fill('1')
  await drawer(page).getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  const grns = drawer(page).getByTestId('po-grns')
  await expect(grns.locator('tbody tr')).toHaveCount(2)
  await expect(grns.getByTestId(`po-grn-${g1.receipt.docNo}`)).toContainText('2 × LED-12')
  await expect(grns.getByTestId(`po-grn-${g1.receipt.docNo}`)).toContainText('SUP-DN-1')
  await expect(grns.locator('tbody tr').nth(1)).toContainText('1 × LED-12')
  const dates = await grns.locator('tbody tr td:nth-child(2)').allInnerTexts()
  expect(dates[0]).not.toBe(dates[1])
  await grns.scrollIntoViewIfNeeded()
  await shot(page, '707-po-grns-warehouse')
  await page.context().clearCookies()
  await signIn(page, 'arjun')
  await openPO(page, po.docNo)
  await expect(drawer(page).getByTestId('po-grns').locator('tbody tr')).toHaveCount(2)
  await drawer(page).getByTestId('po-grns').scrollIntoViewIfNeeded()
  await shot(page, '708-po-grns-finance')
})

test('R03: in Arabic the General Ledger date ranges and the cost centre column are Arabic too', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/ledger')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const main = page.locator('main')
  await expect(main).toContainText('مركز التكلفة')
  const ranges = await main.getByTestId('dt-date').locator('option').allInnerTexts()
  for (const en of ['All dates', 'Today', 'This week', 'This month', 'Last month', 'This quarter', 'This year']) expect(ranges).not.toContain(en)
  for (const en of ['Cost centre', 'Date range']) await expect(main).not.toContainText(en)
  await expect(main.getByTestId('dt-date')).toHaveAttribute('aria-label', 'نطاق التاريخ')
  await shot(page, '709-ledger-arabic-ranges')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test('R03: on a 390 wide phone Price history is a 44px tap, its text the same size as before', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  // keep the store the form opened with: picking a customer can bring their usual store (UX review 11 Dec, problem 11)
  const shipFrom235 = await page.getByTestId('so-wh').inputValue()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  if (shipFrom235) await page.getByTestId('so-wh').selectOption(shipFrom235)
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  const ph = drawer(page).getByTestId('price-hist-LED-12')
  await ph.scrollIntoViewIfNeeded()
  expect((await ph.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const size = await ph.evaluate(e => getComputedStyle(e).fontSize)
  const near = await drawer(page).getByTestId('last-rate-LED-12').evaluate(e => getComputedStyle(e).fontSize)
  expect(Number.parseFloat(size)).toBeLessThanOrEqual(Number.parseFloat(near) + 0.5)
  await shot(page, '710-phone-price-history-tap')
  await ph.click()
  await expect(page.getByTestId('price-hist')).toBeVisible()
  const cl = page.getByTestId('price-hist-close')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/710b-phone-price-history-open.png` })
  // a long history scrolls inside the popup, so Close stays reachable on a phone
  await cl.scrollIntoViewIfNeeded()
  await expect(cl).toBeInViewport()
  await cl.click()
  await page.keyboard.press('Escape')
  await page.getByTestId('discard-yes').click()
})

test('R04: an old or missing bundle file is a 404, not the page; the app still loads', async ({ page }) => {
  const old = await page.request.get('/assets/index-OLD00000.js')
  expect(old.status()).toBe(404)
  expect(old.headers()['content-type']).not.toMatch(/html/)
  const home = await page.request.get('/')
  expect(home.status()).toBe(200)
  const js = (await home.text()).match(/assets\/index-[\w-]+\.js/)![0]
  expect((await page.request.get('/' + js)).status()).toBe(200)
  expect((await page.request.get('/finance/bills', { maxRedirects: 0 })).status()).toBe(302)
})
