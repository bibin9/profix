import { test, expect, type Page, type Locator } from '@playwright/test'

/* The audit log on each transaction screen (server build): who created, changed, confirmed, posted, received and paid
   a document, in which role, when and what changed, on the document itself. Each role sees it on the documents it may
   open, and steps from documents it may not open are left out. Runs last: it reuses what the other specs made. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
// the sign-in page shows before the server has heard of the sign-out: opening the app in between would still be the old user
const signOut = async (page: Page) => { await closeAll(page); const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible(); await heard }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const hist = (page: Page) => page.locator('.drawer').last().getByTestId('history')
/** scroll the history into view so the screenshot shows it */
/** client feedback 16 Dec: the history sits in the closed "System information" section at the bottom: open it first */
const openDetails = async (scope: Locator) => { const d = scope.getByTestId('record-details').last(); if (await d.count() && (await d.getAttribute('open')) === null) await d.getByTestId('record-details-toggle').click() }
const showHistory = async (page: Page) => { await openDetails(page.locator('.drawer').last()); await hist(page).scrollIntoViewIfNeeded(); await expect(hist(page)).toBeVisible() }
const openRow = async (page: Page, route: string, docNo: string, branch?: string) => {
  await page.goto(route)
  if (branch) await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: branch })
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click()
  await expect(page.locator('.drawer').last()).toContainText(docNo)
}
type Doc = { id: string; docNo: string }

let so: Doc, inv: Doc, po: Doc, bill: Doc, trf: Doc

test('sales: the order shows who created and confirmed it, in which role, with the status before and after', async ({ page }) => {
  await signIn(page, 'aisha')
  const q = await apiPost<Doc>(page, '/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 4 }] })
  so = await apiPost<Doc>(page, `/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' })
  await apiPost(page, `/sales-orders/${so.id}/confirm`, {})
  await openRow(page, '/#/sales/orders', so.docNo, 'Dubai')
  await showHistory(page)
  // created from the quotation, then confirmed: newest on top, with who, the role and the status before and after
  await expect(hist(page)).toContainText(`quotation ${q.docNo}`)
  await expect(hist(page).locator('[data-action="create"]').filter({ hasNotText: q.docNo })).toContainText('Aisha Karim (Sales)')
  const top = hist(page).getByTestId('history-row').first()
  await expect(top).toContainText('Confirmed'); await expect(top).toContainText('Aisha Karim (Sales)')
  await expect(top).toContainText(/Status:\s*draft\s*→\s*confirmed/i)
  await shot(page, '600-history-sales-order-sales')
  // 9 Dec: the goods go out on the delivery note first (the Owner here), then sales invoices them
  await signOut(page)
  await signIn(page, 'layla')
  await apiPost(page, `/sales-orders/${so.id}/deliver`, {})
  await signOut(page)
  await signIn(page, 'aisha')
  inv = await apiPost<Doc>(page, `/sales-orders/${so.id}/invoice`, {})
  await signOut(page)
})

test('finance: the invoice shows it was posted by sales and paid by finance; the receipt opens from the history with its own', async ({ page }) => {
  await signIn(page, 'arjun')
  const r = await apiPost<Doc>(page, '/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: '50', allocations: [{ invoiceId: inv.id, amount: '50' }] })
  await openRow(page, '/#/sales/invoices', inv.docNo)
  await showHistory(page)
  await expect(hist(page).locator('[data-action="post"]').filter({ hasText: 'Aisha Karim (Sales)' })).toHaveCount(1)
  const paid = hist(page).getByTestId('history-row').filter({ hasText: `receipt ${r.docNo}` })
  await expect(paid).toContainText('Arjun Menon (Finance Manager)')
  await expect(paid).toContainText(/Amount:\s*50\.00/)
  await expect(hist(page)).toContainText(`sales order ${so.docNo}`)
  await shot(page, '601-history-invoice-finance')
  await paid.getByTestId('history-doc').click()
  await expect(page.locator('.drawer').last()).toContainText(r.docNo)
  await showHistory(page)
  await expect(hist(page)).toContainText(`invoice ${inv.docNo}`)
  await shot(page, '602-history-receipt-from-invoice')
  await signOut(page)
})

test('owner and warehouse: the PO shows created, confirmed and goods received; the storekeeper does not see the bill steps', async ({ page }) => {
  await signIn(page, 'layla')
  po = await apiPost<Doc>(page, '/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 6, unitPrice: 20 }] })
  await apiPost(page, `/purchase-orders/${po.id}/confirm`, {})
  await signOut(page)
  await signIn(page, 'yousuf')
  await openRow(page, '/#/procurement/orders', po.docNo)
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(page.locator('.toast').last()).toContainText('Goods received')
  await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await showHistory(page)
  await expect(hist(page).getByTestId('history-row').first()).toContainText('Yousuf Rahman (Warehouse Supervisor)')
  await expect(hist(page).locator('[data-action="receive"]')).toHaveCount(1)
  await expect(hist(page).locator('[data-action="create"]')).toContainText('Layla Haddad (Owner)')
  await shot(page, '603-history-po-received-warehouse')
  await signOut(page)
  await signIn(page, 'arjun')
  bill = await apiPost<Doc>(page, '/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `AH-${Date.now() % 100000}`, poId: po.id, lines: [{ poLineNo: 1, qty: 6 }] })
  await openRow(page, '/#/finance/bills', bill.docNo)
  await showHistory(page)
  await expect(hist(page).locator('[data-action="post"]').first()).toContainText('Arjun Menon (Finance Manager)')
  // the order's steps sit in their own group under the bill's ("Steps on the purchase order PO-…"), not mixed in
  await expect(page.locator('.drawer').last().getByTestId('history-apart-purchase_order')).toContainText(po.docNo)
  await expect(page.locator('.drawer').last().getByTestId('history-apart-rows').locator('[data-action="receive"]')).toHaveCount(1)
  await shot(page, '604-history-bill-finance')
  await signOut(page)
  // back as the storekeeper: the PO's history leaves out the bill (no finance rights)
  await signIn(page, 'yousuf')
  await openRow(page, '/#/procurement/orders', po.docNo)
  await showHistory(page)
  await expect(hist(page)).not.toContainText(bill.docNo)
  await shot(page, '605-history-po-no-bill-for-warehouse')
  await signOut(page)
})

test('transfer: dispatched by the owner, received by the Sharjah storekeeper, on the transfer itself', async ({ page }) => {
  await signIn(page, 'layla')
  trf = await apiPost<Doc>(page, '/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', notes: 'Audit history check', lines: [{ sku: 'LED-12', qty: 3 }] })
  await apiPost(page, `/transfers/${trf.id}/dispatch`, {})
  await signOut(page)
  await signIn(page, 'yousuf')
  await openRow(page, '/#/inventory/transfers', trf.docNo)
  await page.getByTestId('transfer-receive').click()
  await expect(page.locator('.toast').last()).toContainText('Received at Sharjah')
  await showHistory(page)
  for (const a of ['create', 'dispatch', 'receive']) await expect(hist(page).locator(`[data-action="${a}"]`)).toHaveCount(1)
  await expect(hist(page).locator('[data-action="receive"]')).toContainText('Yousuf Rahman (Warehouse Supervisor)')
  await expect(hist(page).locator('[data-action="dispatch"]')).toContainText('Layla Haddad (Owner)')
  await shot(page, '606-history-transfer-storekeeper')
  await signOut(page)
})

test('journal and payroll: finance and HR see who posted, prepared, approved and paid', async ({ page }) => {
  await signIn(page, 'arjun')
  const j = await apiPost<{ sourceId: string; docNo: string }>(page, '/journals', { date: new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10), narration: 'Audit history accrual', branchId: 'BR-DXB', lines: [{ account: '6300', debit: '75' }, { account: '1110', credit: '75' }] })
  await page.goto('/#/finance/journal')
  await page.getByRole('row', { name: new RegExp(j.docNo) }).first().click()
  await expect(page.locator('.drawer').last()).toContainText(j.docNo)
  await showHistory(page)
  await expect(hist(page).locator('[data-action="post"]')).toContainText('Arjun Menon (Finance Manager)')
  await shot(page, '607-history-journal-finance')
  await signOut(page)
  await signIn(page, 'mariam')
  const runs = (await apiGet<{ rows: Doc[] }>(page, '/payroll')).rows
  test.skip(!runs.length, 'no payroll run made by the payroll spec')
  await page.goto('/#/hr/payroll')
  await page.getByTestId('pr-list').getByText(runs[0]!.docNo, { exact: true }).click()
  await openDetails(page.getByTestId('pr-panel'))
  const h = page.getByTestId('pr-panel').getByTestId('history')
  await h.scrollIntoViewIfNeeded()
  await expect(h.locator('[data-action="create"]')).toContainText('Mariam Saeed (HR & Payroll Officer)')
  await expect(h.locator('[data-action="approve"]')).toContainText('Arjun Menon (Finance Manager)')
  await shot(page, '608-history-payroll-hr')
  await signOut(page)
})

test('a phone: the history stacks under the document and stays readable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  const one = (await apiGet<Doc[]>(page, '/sales-invoices'))[0]!
  await openRow(page, '/#/sales/invoices', one.docNo)
  await showHistory(page)
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(w).toBeLessThanOrEqual(392)
  await shot(page, '609-history-invoice-phone')
})
