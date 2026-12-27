import { test, expect, type Page, type Locator } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* Round seven combined regression (15 Dec): where the eight changes meet on one screen.
   - Customer and supplier one page (A) with the documents dropbox (B), opened from "+ New" on a full-width order (H).
   - Item one page, Brand optional since 22 Dec (C), "+ New item" from a purchase order (H), the item goes on the line.
   - Sales order: back-order badges (D) and the tax code column (E) together, new and saved, full width (H).
   - Purchase order: tax codes (E), the new statuses and change after receipt (G), Edit and Print at the top (H);
     a received line keeps its tax code as well as its price and unit.
   - Item Stock Status (D) as each role; the bill from the order with its codes (E).
   - Phone 390 and tablet 768 (touch) for the same screens; HR sees none of them.
   As Owner (layla), Finance (arjun), Warehouse at Sharjah (yousuf), Sales at Dubai (aisha) and HR (mariam). */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, full = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }) }
type Row = Record<string, any>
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
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const api = async <T = Row,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data: data ?? {} })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
const fresh = async (page: Page, hash: string) => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const scan = async (page: Page, sku: string) => {
  await addItem(drawer(page), sku)
  await expect(drawer(page).getByTestId(`qty-${sku}`)).toBeVisible()
}
const openPO = async (page: Page, no: string) => {
  await fresh(page, '/#/procurement/orders')
  await page.getByRole('cell', { name: no, exact: true }).click()
  await expect(drawer(page)).toContainText(no)
}
const fillsWindow = async (page: Page, what: string) => {
  const d = drawer(page)
  await expect(d, what).toHaveClass(/drawer-txn/)
  const w = await d.evaluate(el => [el.getBoundingClientRect().width, window.innerWidth])
  expect(Math.abs(w[0]! - w[1]!), `${what}: ${w[0]} of ${w[1]}`).toBeLessThanOrEqual(1)
}
const noSideScroll = async (page: Page, what: string) => {
  const [sw, vw] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(sw, `${what}: page is ${sw}px wide in a ${vw}px window`).toBeLessThanOrEqual(vw + 2)
}
const pickFirst = async (sel: Locator) => {
  // the list (brands, for one) loads after the form opens: wait for a real choice before picking
  await expect.poll(() => sel.locator('option').evaluateAll(os => os.some(o => { const v = (o as HTMLOptionElement).value; return !!v && v !== '__new__' })), { timeout: 10_000 }).toBe(true)
  const v = await sel.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).find(v => v && v !== '__new__'))
  if (v) await sel.selectOption(v)
  return v
}
const n = String(Date.now()).slice(-5)
const SKU = `R7-${n}`
let po: Row, so: Row
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())
test.afterAll(() => forgetBranches())
// item catalogue (BR-15): a new item needs its brand. A fresh database has none, so add the one this file picks,
// as the other specs do; before, this passed only when an earlier file had added one
test.beforeAll(async ({ playwright }) => {
  const r = await playwright.request.newContext({ baseURL: 'http://localhost:4100' })
  await r.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: 'Profix-e2e-2026' } })
  await r.post('/api/lists/brand', { data: { name: 'E2E Brand' } })
  await r.dispose()
})

test('setup (Owner, API): an item with 3 in stock at Dubai and 0 at Sharjah', async ({ page }) => {
  await signIn(page, 'layla')
  await api(page, 'POST', '/items', { sku: SKU, name: `Round seven lamp ${n}`, uom: 'PCS', brand: 'Philips', category: 'Lighting', salePrice: '40' })
  await api(page, 'POST', '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: SKU, qty: 3, unitCost: 20 }] })
})

test('Owner: on a full-width sales order "+ New customer" is offered (20 Dec); "+ New warehouse" is a popup and the line stays', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: /^New sales order$/ }).click()
  await fillsWindow(page, 'new sales order')
  await expect(page.getByTestId('so-customer').locator('option[value="__new__"]')).toHaveCount(1)
  await page.getByTestId('so-customer').selectOption('c1')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await scan(page, 'LED-12')
  await expect(drawer(page).getByTestId('tax-LED-12')).toHaveValue('SR')
  await page.getByTestId('so-wh').selectOption('__new__')
  const pop = drawer(page)
  await expect(pop).not.toHaveClass(/drawer-txn/)
  await expect(page.locator('[data-under] .drawer.drawer-txn')).toBeVisible()
  await shot(page, 'r7-01-owner-new-warehouse-popup-over-full-width-so')
  await pop.getByTestId('drawer-back').click()
  await expect(drawer(page).getByTestId('qty-LED-12')).toBeVisible()
  await expect(drawer(page).getByTestId('tax-LED-12')).toHaveValue('SR')
  await fillsWindow(page, 'sales order after the popup')
  await shot(page, 'r7-03-owner-so-line-and-tax-code-kept')
})

test('Owner: "+ New item" on a full-width purchase order: one-page form, Brand optional, the item goes on the line with its tax code', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await fillsWindow(page, 'new purchase order')
  // 20 Dec: customers and suppliers have "+ New" on documents again, like items
  await expect(page.getByTestId('po-supplier').locator('option[value="__new__"]')).toHaveCount(1)
  await page.getByTestId('po-supplier').selectOption('s2')
  await scan(page, 'LED-12')
  await page.getByTestId('line-add-item').selectOption('__new__')
  await expect(drawer(page).getByTestId('form-jump')).toBeVisible()
  await drawer(page).getByTestId('item-sku').fill(`R7Q-${n}`)
  await drawer(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Round seven quick ${n}`)
  await expect(drawer(page).locator('.field', { hasText: 'Brand' }).first()).not.toHaveClass(/field-required/)
  await shot(page, 'r7-05-owner-new-item-from-po-brand-optional')
  await pickFirst(drawer(page).getByTestId('item-brand'))
  await drawer(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item R7Q-${n} created`)
  await expect(drawer(page).locator('h2')).toHaveText('New purchase order')
  await expect(drawer(page).getByTestId(`qty-R7Q-${n}`)).toBeVisible()
  // the new line has its tax code from the start
  await expect(drawer(page).getByTestId(`tax-R7Q-${n}`)).toHaveValue('SR')
  await fillsWindow(page, 'purchase order after two popups')
  await shot(page, 'r7-06-owner-po-supplier-and-item-picked-tax-code')
})

test('Sales (Dubai): a new order line beyond stock shows the back-order badges and the tax code; saved, both show on the line', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: /^New sales order$/ }).click()
  await fillsWindow(page, 'new sales order (sales)')
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await scan(page, SKU)
  await page.getByTestId(`qty-${SKU}`).fill('5')
  await page.getByTestId(`amt-${SKU}`).fill('40')
  await expect(page.getByTestId('line-tax-head')).toBeVisible()
  await expect(page.getByTestId(`tax-${SKU}`)).toHaveValue('SR')
  await expect(drawer(page)).toContainText(/Backordered\s*2/)
  await page.getByTestId(`tax-${SKU}`).selectOption('ZR')
  await shot(page, 'r7-07-sales-new-so-badges-and-tax-code')
  await page.getByTestId('so-save').click()
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Sales order SO-\d{4}-\d{5}/)
  const no = (await toast(page).innerText()).match(/SO-\d{4}-\d{5}/)![0]
  so = (await api<Row[]>(page, 'GET', '/sales-orders')).find(o => o.docNo === no)!
  // the saved line: badges and tax code side by side (both changes touched this table)
  await expect(page.getByTestId(`so-backordered-${SKU}`)).toHaveText('Backordered 2')
  await expect(page.getByTestId(`so-tax-${SKU}`)).toHaveText('VAT 0%')
  await expect(page.getByTestId('so-view-vat')).toContainText('0.00')
  await fillsWindow(page, 'saved sales order (sales)')
  const head = drawer(page).locator('.drawer-head')
  await expect(head.getByTestId('so-amend')).toBeVisible()
  await expect(head.getByTestId('so-print')).toBeVisible()
  await shot(page, 'r7-08-sales-saved-so-badges-tax-code-edit-print-top')
  // Edit order: the order's own held stock is free for its own line, so the line still reads Backordered 2 (not 5)
  await expect(head.getByTestId('so-amend')).toBeEnabled()
  await head.getByTestId('so-amend').click()
  await expect(page.getByTestId('so-amend-note')).toBeVisible()
  await expect(drawer(page).getByTestId(`backordered-${SKU}`)).toContainText('Backordered 2')
  await expect(drawer(page).getByTestId(`avail-${SKU}`)).toContainText('3 available')
  await expect(page.getByTestId(`tax-${SKU}`)).toHaveValue('ZR')
  await shot(page, 'r7-08b-sales-edit-order-own-stock-counted')
})

test('Owner: a Sharjah purchase order with tax codes reads Pending receipt; Edit order and Print sit together at the top', async ({ page }) => {
  await signIn(page, 'layla')
  po = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', date: today(), expectedDate: '2099-03-01', lines: [{ sku: SKU, qty: '10', unitPrice: '20', taxCode: 'EX' }, { sku: 'LED-18', qty: '5', unitPrice: '29' }] })
  await api(page, 'POST', `/purchase-orders/${po.id}/confirm`)
  await openPO(page, po.docNo)
  await fillsWindow(page, 'saved purchase order')
  await expect(drawer(page).locator('.badge').first()).toHaveText(/Pending receipt/)
  const head = drawer(page).locator('.drawer-head')
  await expect(head.getByTestId('po-amend')).toHaveText(/Edit order/)
  await expect(head.getByTestId('po-print')).toBeVisible()
  await expect(drawer(page).locator('.drawer-foot').getByTestId('po-amend')).toHaveCount(0)
  await expect(drawer(page).locator('.drawer-foot').getByTestId('po-print')).toHaveCount(0)
  await expect(page.getByTestId(`po-tax-${SKU}`)).toHaveText('EXEMPT')
  await shot(page, 'r7-09-owner-po-pending-receipt-edit-print-top-tax')
})

test('Item Stock Status, as each role: the Sharjah order is on order; Sales and Warehouse see their own branches', async ({ page }) => {
  for (const who of ['layla', 'arjun', 'yousuf', 'aisha']) {
    await signIn(page, who)
    await page.goto('/#/reports/stock-status')
    await expect(page.getByRole('heading', { name: 'Item Stock Status', level: 1 })).toBeVisible()
    const b = page.getByRole('combobox', { name: 'Branch' })
    const want = who === 'aisha' ? 'Dubai' : 'All branches'
    if (await b.count() && await b.locator('option', { hasText: want }).count()) await b.selectOption({ label: want })
    const shj = page.getByTestId(`ss-onOrder-${SKU}-WH-SHJ`), dxb = page.getByTestId(`ss-onHand-${SKU}-WH-DXB-MAIN`)
    if (who === 'aisha') { await expect(dxb).toBeVisible(); await expect(shj).toHaveCount(0) }
    else if (who === 'yousuf') { await expect(shj).toContainText('10'); await expect(dxb).toHaveCount(0) }
    else { await expect(shj).toContainText('10'); await expect(dxb).toContainText('3') }
    await shot(page, `r7-10-stock-status-${who}`)
  }
})

test('Warehouse (Sharjah): receives part; Partially received; no Edit order for the warehouse', async ({ page }) => {
  await signIn(page, 'yousuf')
  await openPO(page, po.docNo)
  await drawer(page).getByTestId(`po-receive-${SKU}`).fill('4')
  await drawer(page).getByTestId('po-receive-LED-18').fill('0')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  await openPO(page, po.docNo)
  await expect(drawer(page).locator('.badge').first()).toHaveText(/Partially received/)
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await expect(drawer(page).getByTestId('po-print')).toBeVisible()
  await shot(page, 'r7-11-warehouse-part-received-no-edit')
})

test('Admin: Edit order after receipt: the received line keeps its price, unit and tax code; the other line can change its code (Finance no longer may: 15 Dec 4.9)', async ({ page }) => {
  await signIn(page, 'arjun')
  await openPO(page, po.docNo)
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await signIn(page, 'layla')
  await openPO(page, po.docNo)
  await drawer(page).locator('.drawer-head').getByTestId('po-amend').click()
  const d = drawer(page)
  await expect(d.getByTestId('po-amend-note')).toContainText('after goods came in')
  await fillsWindow(page, 'change after receipt')
  await expect(d.getByTestId(`amt-${SKU}`)).toBeDisabled()
  await expect(d.getByTestId(`tax-${SKU}`)).toBeDisabled()
  await expect(d.getByTestId(`tax-${SKU}`)).toHaveValue('EX')
  await expect(d.getByTestId('tax-LED-18')).toBeEnabled()
  await expect(d.getByTestId(`line-lock-${SKU}`)).toContainText('tax code stay')
  await d.getByTestId('tax-LED-18').selectOption('ZR')
  await d.getByTestId(`qty-${SKU}`).fill('12')
  await shot(page, 'r7-12-finance-change-after-receipt-tax-locked-on-received-line')
  await page.getByTestId('po-amend-save').click()
  // the order being changed is not "already on order" for itself; stock in other stores may still be mentioned
  const covered = page.getByTestId('buy-confirm-issue')
  if (await covered.isVisible({ timeout: 2000 }).catch(() => false)) {
    await expect(page.getByTestId('buy-confirm-body')).not.toContainText(po.docNo)
    await expect(covered).toHaveText('Save the changes anyway')
    await expect(page.getByTestId('buy-confirm-body')).toContainText('save the changes to this purchase order')
    await shot(page, 'r7-12b-finance-change-warning-not-about-itself')
    await covered.click()
  }
  await expect(toast(page)).toContainText(`Purchase order ${po.docNo} changed.`)
  const p = await api(page, 'GET', `/purchase-orders/${po.id}`)
  expect(p.lines.map((l: Row) => [l.sku, Number(l.qty), l.taxCode])).toEqual([[SKU, 12, 'EX'], ['LED-18', 5, 'ZR']])
  // the server refuses a tax code change on the received line, whatever the screen sends
  const r = await page.request.post(`/api/purchase-orders/${po.id}/amend`, { data: { supplierId: 's2', wh: 'WH-SHJ', date: today(), expectedDate: '2099-03-01', version: p.version, lines: [{ sku: SKU, qty: '12', unitPrice: '20', taxCode: 'SR' }, { sku: 'LED-18', qty: '5', unitPrice: '29', taxCode: 'ZR' }] } })
  expect(r.status()).toBe(400)
  expect(await r.text()).toContain('tax code cannot change')
  await shot(page, 'r7-13-finance-po-changed')
})

test('Finance: receive the rest, bill from the order: the codes come across; Closed (billed); Edit order gone', async ({ page }) => {
  await signIn(page, 'layla')
  await api(page, 'POST', `/purchase-orders/${po.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '8' }, { lineNo: 2, qty: '5' }] })
  await signIn(page, 'arjun')
  await openPO(page, po.docNo)
  await expect(drawer(page).locator('.badge').first()).toHaveText(/Pending billing/)
  await expect(drawer(page).getByTestId('po-bill')).toBeVisible()
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0) // Admin only once goods are in (15 Dec 4.9)
  await shot(page, 'r7-14-finance-pending-billing-next-step-bill')
  await page.goto('/#/finance/bills')
  await page.getByTestId('bill-new').click()
  const val = await page.getByTestId('bill-po').locator('option', { hasText: po.docNo }).getAttribute('value')
  await page.getByTestId('bill-po').selectOption(val!)
  await expect(page.getByTestId(`bill-po-tax-${SKU}`)).toHaveValue('EX')
  await expect(page.getByTestId('bill-po-tax-LED-18')).toHaveValue('ZR')
  await shot(page, 'r7-15-finance-bill-from-po-codes-carried')
  await api(page, 'POST', '/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `R7-${n}`, poId: po.id, date: today(), lines: [{ poLineNo: 1, qty: '12' }, { poLineNo: 2, qty: '5' }] })
  await openPO(page, po.docNo)
  await expect(drawer(page).locator('.badge').first()).toHaveText(/Closed \(billed\)/)
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await expect(drawer(page).getByTestId('po-bill')).toHaveCount(0)
  await expect(drawer(page).getByTestId('po-print')).toBeVisible()
  await shot(page, 'r7-16-finance-closed-billed-only-print')
})

test('Owner: a new customer and a new item from the masters: one page with the documents dropbox', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  await page.getByRole('button', { name: /New customer/ }).click()
  await expect(drawer(page).getByTestId('party-jump-basic')).toBeVisible()
  await expect(drawer(page).locator('.att-drop').first()).toBeAttached()
  await shot(page, 'r7-17-owner-customer-one-page-dropbox', true)
  await page.keyboard.press('Escape')
  const yes = page.getByTestId('discard-yes')
  if (await yes.isVisible({ timeout: 500 }).catch(() => false)) await yes.click()
  await page.goto('/#/masters/suppliers')
  await page.getByRole('button', { name: /New supplier/ }).click()
  await expect(drawer(page).getByTestId('party-jump-basic')).toBeVisible()
  await expect(drawer(page).locator('.att-drop').first()).toBeAttached()
  await drawer(page).locator('.att-drop').first().scrollIntoViewIfNeeded()
  await shot(page, 'r7-17b-owner-supplier-one-page-dropbox')
  await page.keyboard.press('Escape')
  if (await yes.isVisible({ timeout: 500 }).catch(() => false)) await yes.click()
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  await expect(drawer(page).getByTestId('form-jump')).toBeVisible()
  await expect(drawer(page).locator('.att-drop').first()).toBeAttached()
  // 16 Dec: the client asked for every screen at full width, the new-item form included
  await expect(drawer(page)).toHaveClass(/drawer-txn/)
  await drawer(page).locator('.att-drop').first().scrollIntoViewIfNeeded()
  await shot(page, 'r7-18-owner-item-one-page-dropbox')
  // a file picked on the new item goes up when the item is saved
  await drawer(page).getByTestId('item-sku').fill(`R7D-${n}`)
  await drawer(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Round seven data sheet ${n}`)
  await pickFirst(drawer(page).getByTestId('item-brand'))
  await drawer(page).getByTestId('att-pick-file').setInputFiles({ name: `datasheet-${n}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n% r7\n%%EOF`) })
  await expect(drawer(page).getByTestId('att-pending-row').filter({ hasText: `datasheet-${n}.pdf` })).toBeVisible()
  await drawer(page).getByTestId('item-save').click()
  await expect(page.locator('.toast').filter({ hasText: `Item R7D-${n} created` })).toBeVisible() // the document's own message may already be under it
  // the file goes up just after the item is saved
  await expect.poll(async () => (await api<Row[]>(page, 'GET', `/attachments?docType=item&docId=R7D-${n}`)).map(f => f.fileName), { timeout: 15_000 }).toContain(`datasheet-${n}.pdf`)
  await page.goto('/#/inventory/items'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // filtered to this item: after a long run the list has more items than it shows at once
  await page.getByRole('textbox', { name: 'Filter Items' }).fill(`R7D-${n}`)
  await page.getByText(`R7D-${n}`, { exact: true }).first().click()
  await expect(drawer(page)).toContainText(`datasheet-${n}.pdf`)
  await shot(page, 'r7-18b-owner-saved-item-lists-its-data-sheet', true)
})

for (const [label, w, h] of [['phone', 390, 844], ['tablet', 768, 1024]] as const) {
  test(`${label} (touch): sales order with badges and tax code, purchase order, stock status and the customer form fit the screen`, async ({ browser }) => {
    test.setTimeout(180_000)
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: label === 'phone', timezoneId: 'Asia/Dubai' })
    const page = await ctx.newPage()
    await signIn(page, 'layla')
    await fresh(page, '/#/sales/orders')
    const b = page.getByRole('combobox', { name: 'Branch' })
    if (await b.count() && await b.locator('option', { hasText: 'All branches' }).count()) await b.selectOption({ label: 'All branches' })
    await page.getByText(so.docNo, { exact: true }).first().click()
    await expect(drawer(page)).toContainText(so.docNo)
    await expect(page.getByTestId(`so-backordered-${SKU}`)).toBeVisible()
    await expect(page.getByTestId(`so-tax-${SKU}`)).toHaveText('VAT 0%')
    await noSideScroll(page, `${label} saved sales order`)
    await shot(page, `r7-19-${label}-so-badges-tax`)
    await openPO(page, po.docNo)
    await expect(page.getByTestId('po-print')).toBeVisible()
    await noSideScroll(page, `${label} purchase order`)
    await shot(page, `r7-20-${label}-po`)
    await fresh(page, '/#/reports/stock-status')
    await expect(page.getByRole('heading', { name: 'Item Stock Status', level: 1 })).toBeVisible()
    await noSideScroll(page, `${label} stock status`)
    await shot(page, `r7-21-${label}-stock-status`)
    await fresh(page, '/#/masters/customers')
    await page.getByRole('button', { name: /New customer/ }).click()
    await expect(drawer(page).getByTestId('party-name')).toBeVisible()
    await noSideScroll(page, `${label} new customer`)
    await shot(page, `r7-22-${label}-new-customer`)
    await ctx.close()
  })
}

test('HR: no sales orders, purchase orders or stock status', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/procurement/orders')
  await expect(page.getByRole('cell', { name: po.docNo, exact: true })).toHaveCount(0)
  await page.goto('/#/sales/orders')
  await expect(page.getByRole('cell', { name: so.docNo, exact: true })).toHaveCount(0)
  const r = await page.request.get(`/api/stock-status?sku=${SKU}`)
  expect([401, 403]).toContain(r.status())
  await shot(page, 'r7-23-hr-no-orders')
})
