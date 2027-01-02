import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { pickFirst } from './first-party'

/* Round 16, the user's bug of 16 Dec: on a new purchase bill (Items, no PO) the quantity box took 232,222,222,222 and
   the line showed AED 868,511,106,540.00, with Save bill still on. Now, on every document with lines:
   - the screen puts a red note under a quantity over 9,999,999, a price over 99,999,999.99, or a line that comes to more
     than 99,999,999.99, and Save (or Post, Create…) waits, with the cursor on that box; nothing is saved;
   - a line of a million or more only gets an amber note to check it, and can still be saved;
   - the server refuses the same lines by itself (400, in plain words), whoever sends them, for bills, quotations, sales
     orders, invoices, purchase orders and transfers; ordinary lines still save as before.
   Roles: Finance (purchase bill), Sales (quotation and sales order), Owner (purchase order and invoice), Warehouse (transfer). */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const drawer = (page: Page) => page.locator('.drawer').last()
const list = async <T,>(page: Page, path: string) => { const r = await page.request.get(`/api${path}`); expect(r.ok(), await r.text()).toBe(true); const j = await r.json(); return (Array.isArray(j) ? j : j.rows ?? j.items ?? []) as T[] }
const BIG = '232222222222'

test.beforeEach(async ({ page }) => { await forgetBranches(page) })

test('Finance, purchase bill (Items, no PO): the user\'s quantity is stopped on screen and nothing is saved; a normal bill still saves', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/home'); await page.waitForLoadState('networkidle')
  const billsBefore = (await list<{ id: string }>(page, '/purchase-bills')).length
  await page.keyboard.press('F9')
  await page.getByTestId('bill-mode-items').click()
  await pickFirst(page, 'bill-items-supplier')
  await page.getByTestId('bill-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('line-add-item').selectOption('LED-12')
  await page.getByTestId('amt-LED-12').fill('3.74')
  await page.getByTestId('qty-LED-12').fill(BIG)
  const qty = page.getByTestId('qty-LED-12')
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  const err = drawer(page).getByTestId('line-limit-error')
  await expect(err).toHaveText('Too large. One line can hold at most 9,999,999.')
  // the note is read out with the box
  const described = await qty.evaluate(b => (b.getAttribute('aria-describedby') ?? '').split(/\s+/).map(id => document.getElementById(id)?.textContent ?? ''))
  expect(described).toContain('Too large. One line can hold at most 9,999,999.')
  const ref = `R16-${Date.now() % 100000}`
  await page.getByTestId('bill-ref').fill(ref)
  await shot(page, 'r16-after-bill-qty-too-large')
  await page.getByTestId('bill-save').click()
  await expect(qty).toBeFocused()
  await page.waitForTimeout(600)
  expect((await list<{ id: string }>(page, '/purchase-bills')).length, 'nothing saved').toBe(billsBefore)
  // a quantity under the limit but a line over it: 9,999,999 x 20 = 199,999,980
  await qty.fill('9999999'); await page.getByTestId('amt-LED-12').fill('20')
  await expect(err).toContainText('This line comes to 199,999,980.00, more than the 99,999,999.99 one line can hold.')
  await page.getByTestId('bill-save').click()
  await expect(qty).toBeFocused()
  // a large but possible line: an amber note only
  await qty.fill('400000'); await page.getByTestId('amt-LED-12').fill('3.74')
  await expect(drawer(page).getByTestId('line-limit-error')).toHaveCount(0)
  await expect(drawer(page).getByTestId('line-limit-check')).toContainText('This line comes to 1,496,000.00. Check the quantity and price before you save.')
  await expect(qty).not.toHaveAttribute('aria-invalid', 'true')
  await shot(page, 'r16-after-bill-large-line-note')
  // an ordinary line: no note, and the bill saves as before
  await qty.fill('6'); await page.getByTestId('amt-LED-12').fill('7.25')
  await expect(drawer(page).locator('.line-limit-note')).toHaveCount(0)
  await expect(page.getByTestId('bill-items-total')).toContainText('43.50')
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Bill .+ recorded/)
  expect((await list<{ id: string }>(page, '/purchase-bills')).length).toBe(billsBefore + 1)
})

test('Sales, quotation: the same note and hold on the shared line editor; an ordinary quotation still issues', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations'); await page.waitForLoadState('networkidle')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await addItem(page, 'LED-12')
  const qty = page.getByTestId('qty-LED-12')
  await qty.fill(BIG)
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  await expect(drawer(page).getByTestId('line-limit-error')).toBeVisible()
  await shot(page, 'r16-after-quotation-qty-too-large')
  const before = (await list<{ id: string }>(page, '/quotations')).length
  await page.getByTestId('qn-save').click()
  await expect(qty).toBeFocused()
  await page.waitForTimeout(600)
  expect((await list<{ id: string }>(page, '/quotations')).length, 'nothing issued').toBe(before)
  await qty.fill('5')
  await expect(drawer(page).getByTestId('line-limit-error')).toHaveCount(0)
  await page.getByTestId('qn-save').click()
  await page.getByTestId('quote-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ submitted/)
})

test('Warehouse, stock transfer: a quantity over the limit is held on screen', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers'); await page.waitForLoadState('networkidle')
  await page.getByTestId('new-transfer').click()
  await addItem(page, 'LED-12')
  const qty = page.getByTestId('qty-LED-12')
  await qty.fill('10000000')
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  await expect(drawer(page).getByTestId('line-limit-error')).toHaveText('Too large. One line can hold at most 9,999,999.')
  await shot(page, 'r16-after-transfer-qty-too-large')
  const before = (await list<{ id: string }>(page, '/transfers')).length
  await drawer(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(qty).toBeFocused()
  await page.waitForTimeout(600)
  expect((await list<{ id: string }>(page, '/transfers')).length).toBe(before)
})

test('the server refuses the same lines by itself, in every role that can send them; ordinary lines still save', async ({ page }) => {
  const post = async (path: string, data: unknown) => { const r = await page.request.post(`/api${path}`, { data }); return { status: r.status(), text: await r.text() } }
  // Owner: purchase order and invoice
  await signIn(page, 'layla')
  const sup = (await list<{ id: string; active?: boolean }>(page, '/suppliers'))[0]!
  const cus = (await list<{ id: string; name: string }>(page, '/customers')).find(c => /Blue Dhow/.test(c.name)) ?? (await list<{ id: string }>(page, '/customers'))[0]!
  let r = await post('/purchase-orders', { supplierId: sup.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: BIG, unitPrice: '3.74' }] })
  expect(r.status, r.text).toBe(400); expect(r.text).toMatch(/Quantity is too large: one line can hold at most 9,999,999/)
  r = await post('/purchase-orders', { supplierId: sup.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '9999999', unitPrice: '20' }] })
  expect(r.status, r.text).toBe(400); expect(r.text).toMatch(/A line comes to 199,999,980/)
  r = await post('/sales-invoices', { customerId: cus.id, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: BIG }] })
  expect(r.status, r.text).toBe(400); expect(r.text).toMatch(/too large/)
  // Finance: the purchase bill from the screenshot, sent straight to the server
  await signIn(page, 'arjun')
  r = await post('/purchase-bills', { supplierId: sup.id, supplierInvoiceNo: `R16-API-${Date.now() % 100000}`, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: BIG, unitPrice: '3.74' }, { sku: 'LED-12', qty: '1', unitPrice: '1200' }] })
  expect(r.status, r.text).toBe(400); expect(r.text).toMatch(/Quantity is too large/)
  // Sales: quotation and sales order
  await signIn(page, 'aisha')
  r = await post('/quotations', { customerId: cus.id, lines: [{ sku: 'LED-12', qty: BIG }] })
  expect(r.status, r.text).toBe(400); expect(r.text).toMatch(/too large/)
  r = await post('/sales-orders', { customerId: cus.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '9999999', unitPrice: '50' }] })
  expect(r.status, r.text).toBe(400); expect(r.text).toMatch(/A line comes to|too large/)
  // Warehouse: transfer
  await signIn(page, 'yousuf')
  r = await post('/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '10000000' }] })
  expect(r.status, r.text).toBe(400); expect(r.text).toMatch(/too large/)
})

test('the server stops at 9,999,999 exactly, as the screen does: a part above it is refused on every document', async ({ page }) => {
  const over = [{ sku: 'LED-12', qty: '9999999.5', unitPrice: '1' }]
  const refused = async (path: string, data: unknown) => { const r = await page.request.post(`/api${path}`, { data }); expect(r.status(), path).toBe(400); expect(await r.text(), path).toMatch(/uantity is too large: one line can hold at most 9,999,999/) }
  await signIn(page, 'layla')
  const sup = (await list<{ id: string }>(page, '/suppliers'))[0]!, cus = (await list<{ id: string }>(page, '/customers'))[0]!
  await refused('/purchase-orders', { supplierId: sup.id, wh: 'WH-DXB-MAIN', lines: over })
  await refused('/sales-invoices', { customerId: cus.id, wh: 'WH-DXB-MAIN', deliver: true, lines: over })
  await signIn(page, 'arjun')
  await refused('/purchase-bills', { supplierId: sup.id, supplierInvoiceNo: 'R16-PART', wh: 'WH-DXB-MAIN', lines: over })
  await signIn(page, 'aisha')
  await refused('/quotations', { customerId: cus.id, lines: over })
  await refused('/sales-orders', { customerId: cus.id, wh: 'WH-DXB-MAIN', lines: over })
  await signIn(page, 'yousuf')
  await refused('/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: over })
})
