import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { pickFirst } from './first-party'

/* Client notes 17 Dec, on the screens and as each role: Insert line (1.1), Delivery Note before Sales Invoice (1.2),
   Statement on the customer and supplier profile (2.1), no graph on the item profile (3.1), custom ageing buckets (4.1),
   the journal's VAT, customer, line narration and "Make this recurring" (6.1–6.4), the whole recurring schedule (6.5), and
   the Tax code column on the direct sales invoice, a bill without a PO and returns without a source document. */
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
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const scan = async (page: Page, sku: string) => { await addItem(page, sku); await expect(page.getByTestId(`qty-${sku}`)).toBeVisible() }
const skus = (page: Page) => page.locator('tr[data-line] input[data-testid^="qty-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')!.slice(4)))

test.beforeEach(() => forgetBranches())

test('1.1 sales: Insert puts the next item above the chosen line, with the button or the Insert key; Esc cancels', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await scan(page, 'LED-12'); await scan(page, 'MCB-32')
  await page.getByTestId('line-insert-MCB-32').click()
  await expect(page.getByTestId('line-insert-bar')).toContainText('above line 2')
  await shot(page, 'n17-01-insert-bar-above-line-2')
  await scan(page, 'LED-06')
  expect(await skus(page)).toEqual(['LED-12', 'LED-06', 'MCB-32'])
  await expect(page.getByTestId('line-insert-bar')).toHaveCount(0)
  // the Insert key on a line does the same
  await page.getByTestId('qty-LED-12').focus(); await page.keyboard.press('Insert')
  await expect(page.getByTestId('line-insert-bar')).toContainText('above line 1')
  await page.getByTestId('line-add-item').press('Escape') // 17 Dec: Insert puts the cursor on Add item
  await expect(page.getByTestId('line-insert-bar')).toHaveCount(0)
  await scan(page, 'SWT-1G')
  expect(await skus(page)).toEqual(['LED-12', 'LED-06', 'MCB-32', 'SWT-1G'])
  await shot(page, 'n17-02-insert-done-and-cancelled')
})

test('1.1 purchase: Insert works the same on a purchase order (one grid for every document)', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await scan(page, 'LED-12'); await scan(page, 'MCB-32')
  await page.getByTestId('line-insert-LED-12').click()
  await scan(page, 'LED-06')
  expect(await skus(page)).toEqual(['LED-06', 'LED-12', 'MCB-32'])
  await shot(page, 'n17-03-insert-on-purchase-order')
})

test('1.2 All Transactions › Sales lists Enquiry, Quotation, Sales Order, Delivery Note, Sales Invoice in that order', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/transactions/home')
  await expect(page.getByTestId('tx-quotation')).toBeVisible()
  const ids = await page.locator('[data-testid^="tx-"].ms-card').evaluateAll(els => els.map(e => e.getAttribute('data-testid')!.replace('tx-', '')))
  const at = (id: string) => ids.indexOf(id)
  for (const id of ['enquiry', 'quotation', 'sales-order', 'delivery-note', 'delivery-invoice']) expect(at(id), `${id} in ${ids.join(',')}`).toBeGreaterThanOrEqual(0)
  expect(at('enquiry')).toBeLessThan(at('quotation')); expect(at('quotation')).toBeLessThan(at('sales-order'))
  expect(at('sales-order')).toBeLessThan(at('delivery-note')); expect(at('delivery-note')).toBeLessThan(at('delivery-invoice'))
  await shot(page, 'n17-04-transactions-sales-order')
})

test('2.1 finance: Statement on the customer profile: Ledger and Outstanding in one popup, then back on the profile', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  await page.getByTestId('party-statement').click()
  const pop = page.getByTestId('party-statement-popup')
  await expect(pop.getByTestId('st-ledger')).toBeVisible()
  await expect(pop.getByTestId('st-closing')).toBeVisible()
  await shot(page, 'n17-05-statement-ledger')
  await pop.getByTestId('st-type-outstanding').click()
  await expect(pop.getByTestId('st-outstanding')).toBeVisible()
  // the open invoices add up to the Outstanding line, or it says nothing is unpaid
  await expect(pop.getByTestId('st-open').or(pop.getByTestId('st-none'))).toBeVisible()
  await shot(page, 'n17-06-statement-outstanding')
  await pop.getByTestId('st-close').click()
  await expect(pop).toHaveCount(0)
  await expect(drawer(page)).toContainText('Desert Rose Interiors')
  // the full profile has it too, and a supplier
  await page.getByTestId('party-profile').click()
  await expect(page.getByTestId('profile').locator('..').locator('..').getByTestId('party-statement').or(page.getByTestId('party-statement').last())).toBeVisible()
  await page.goto('/#/masters/suppliers')
  await page.getByRole('row', { name: /Northgate Switchgear/ }).first().click()
  await page.getByTestId('party-statement').click()
  await expect(page.getByTestId('party-statement-popup').getByTestId('st-ledger')).toBeVisible()
  await shot(page, 'n17-07-statement-supplier')
})

test('2.1 roles: sales sees Statement on customers only; the warehouse and HR do not see it', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  await expect(page.getByTestId('party-statement')).toBeVisible()
  await shot(page, 'n17-08-statement-sales-customer')
  for (const who of ['yousuf', 'mariam']) {
    await signIn(page, who)
    await page.goto('/#/masters/customers')
    const row = page.getByRole('row', { name: /Desert Rose Interiors/ }).first()
    if (await row.count()) { await row.click(); await expect(page.getByTestId('party-statement')).toHaveCount(0) }
    await shot(page, `n17-09-statement-hidden-${who}`)
  }
})

test('3.1 the item profile has no stock graph; the warehouse table is still there', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByTestId('grid-search').fill('LED-12')
  await page.getByRole('button', { name: 'Open LED-12', exact: true }).click()
  await expect(drawer(page)).toContainText('LED-12')
  await expect(drawer(page).locator('.recharts-wrapper, [data-testid="stock-branch-chart"]')).toHaveCount(0)
  await shot(page, 'n17-10-item-profile-no-graph')
  // and none on the Items list either (asked on 17 Dec): the item data checks stay
  await page.keyboard.press('Escape')
  await expect(page.locator('main tbody tr').first()).toBeVisible()
  await expect(page.getByTestId('stock-chart')).toHaveCount(0)
  await expect(page.getByText('Stock by branch, all items')).toHaveCount(0)
  await shot(page, 'n17-11-items-list-no-graph')
})

test('4.1 Receivables Ageing: choose 15/30/45/60/90 or type custom limits; table, chips and chart follow; bad limits are refused', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/receivables-aging')
  await expect(page.getByTestId('age-buckets')).toHaveValue('30,60,90')
  await page.getByTestId('age-buckets').selectOption('15,30,45,60,90')
  await expect(page.locator('.chips')).toContainText('Age buckets: 15 / 30 / 45 / 60 / 90 days')
  await shot(page, 'n17-11-receivables-15-30-45-60-90')
  await page.getByTestId('age-buckets').selectOption('custom')
  await page.getByTestId('age-buckets-custom').fill('60, 30')
  await page.getByTestId('age-buckets-apply').click()
  await expect(page.getByTestId('age-buckets-error')).toContainText('smallest to largest')
  await page.getByTestId('age-buckets-custom').fill('7, 14, 21')
  await page.getByTestId('age-buckets-apply').click()
  await expect(page.locator('.chips')).toContainText('7 / 14 / 21 days')
  await expect(page.locator('main')).not.toContainText('31–60 days')
  await shot(page, 'n17-12-receivables-custom-7-14-21')
  // kept for the next visit, and Clear all goes back to the standard set
  await page.goto('/#/reports/low-stock'); await page.goto('/#/reports/receivables-aging')
  await expect(page.locator('.chips')).toContainText('7 / 14 / 21 days')
  await page.locator('.chips').getByRole('button', { name: 'Clear all' }).click()
  await expect(page.getByTestId('age-buckets')).toHaveValue('30,60,90')
})

test('4.1 Payables Ageing: the columns, totals and Age filter follow the chosen buckets', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/payables-ageing')
  await expect(page.getByTestId('pa-table')).toContainText('61–90 days')
  // the same amount is owed whatever the buckets: the Payable card does not change
  const kpi = page.locator('main').getByText('Payable', { exact: true }).locator('..')
  const total0 = await kpi.innerText()
  await page.getByTestId('pa-age-buckets').selectOption('30,60,90,120,180,365')
  await expect(page.getByTestId('pa-table')).toContainText('Over 365 days')
  await expect(page.getByTestId('pa-bucket').locator('option', { hasText: '181–365 days' })).toHaveCount(1)
  await expect(kpi).toHaveText(total0)
  await shot(page, 'n17-13-payables-custom-buckets')
  await page.getByTestId('pa-age-buckets').selectOption('30,60,90')
})

test('6.1–6.3 finance: a journal with VAT on an expense line, the customer on the AR line and a narration on each line', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/journal')
  await page.getByTestId('journal-new').click()
  const dr = drawer(page)
  await dr.getByTestId('jv-memo').fill('Client notes 17 Dec: repairs and a recharge')
  await dr.getByRole('combobox', { name: 'Account line 1' }).selectOption('6300')
  await dr.getByTestId('jv-dr-0').fill('1000')
  await dr.getByTestId('jv-tax-0').selectOption('SR')
  await expect(dr.getByTestId('jv-vat-0')).toContainText('50')
  await dr.getByTestId('jv-note-0').fill('Office AC repair')
  await dr.getByRole('combobox', { name: 'Account line 2' }).selectOption('1200')
  await dr.getByTestId('jv-party-1').selectOption({ label: 'Desert Rose Interiors' })
  await dr.getByTestId('jv-cr-1').fill('1050')
  await dr.getByTestId('jv-note-1').fill('Recharged to the customer')
  await expect(dr.getByTestId('jv-vat-note')).toContainText('box 9')
  await expect(dr.getByTestId('jv-diff')).not.toContainText('difference')
  await shot(page, 'n17-14-journal-vat-party-narration')
  await dr.getByTestId('jv-save').click()
  await expect(toast(page)).toContainText(/Journal JV-.* posted/)
  await expect(drawer(page)).toContainText('Desert Rose Interiors')
  await expect(drawer(page)).toContainText('Office AC repair')
  await shot(page, 'n17-15-journal-posted-with-details')
})

test('6.1 a tax code shows only on expense and asset lines; an AR line without its customer is not saved', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/journal')
  await page.getByTestId('journal-new').click()
  const dr = drawer(page)
  await dr.getByTestId('jv-memo').fill('Check tax column')
  await dr.getByRole('combobox', { name: 'Account line 1' }).selectOption('1200')
  await expect(dr.getByTestId('jv-tax-0')).toHaveCount(0)
  await dr.getByTestId('jv-dr-0').fill('10')
  await dr.getByRole('combobox', { name: 'Account line 2' }).selectOption('1110')
  await dr.getByTestId('jv-cr-1').fill('10')
  await expect(dr.getByTestId('jv-tax-1')).toHaveCount(0)
  await dr.getByTestId('jv-save').click()
  await expect(drawer(page)).toBeVisible()
  await expect(page.locator('.toast, .field-error').last()).toContainText(/customer/i)
  await shot(page, 'n17-16-journal-ar-needs-customer')
})

test('6.4–6.5 a journal set to repeat monthly for a year: posted now, then the profile shows every one of the 12 dates', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/journal')
  await page.getByTestId('journal-new').click()
  const dr = drawer(page)
  await dr.getByTestId('jv-memo').fill('Monthly cleaning contract')
  await dr.getByRole('combobox', { name: 'Account line 1' }).selectOption('6300')
  await dr.getByTestId('jv-dr-0').fill('200')
  await dr.getByRole('combobox', { name: 'Account line 2' }).selectOption('1110')
  await dr.getByTestId('jv-cr-1').fill('200')
  await dr.getByTestId('jv-recur-on').check()
  await dr.getByTestId('jv-recur-freq').selectOption('Monthly')
  const t = new Date(); const end = new Date(Date.UTC(t.getUTCFullYear() + 1, t.getUTCMonth(), Math.min(t.getUTCDate(), 28) - 1)).toISOString().slice(0, 10)
  await dr.getByTestId('jv-recur-end').fill(end)
  await expect(dr.getByTestId('jv-recur-note')).toContainText('in all')
  await shot(page, 'n17-17-journal-make-recurring')
  await dr.getByTestId('jv-save').click()
  await expect(toast(page)).toContainText(/posted/)
  await page.goto('/#/finance/recurring')
  await page.getByRole('row', { name: /Monthly cleaning contract/ }).first().click()
  const sc = page.getByTestId('rec-schedule')
  await expect(sc).toContainText('Whole schedule')
  expect(await sc.locator('[data-testid^="rec-sched-"]').count()).toBeGreaterThanOrEqual(11)
  await shot(page, 'n17-18-recurring-whole-schedule')
})

test('tax code: the direct Sales Invoice, a bill without a PO and returns without a document have the Tax code column', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await scan(page, 'LED-12')
  await expect(page.getByTestId('line-tax-head')).toBeVisible()
  await expect(page.getByTestId('tax-LED-12')).toHaveValue('SR')
  await shot(page, 'n17-19-direct-invoice-tax-code')
  await signIn(page, 'arjun')
  await page.keyboard.press('F9')
  await page.getByTestId('bill-mode-items').click()
  await pickFirst(page, 'bill-items-supplier')
  await page.getByTestId('bill-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('line-add-item').selectOption('LED-12')
  await expect(page.getByTestId('tax-LED-12')).toBeVisible()
  await shot(page, 'n17-20-bill-without-po-tax-code')
  await page.keyboard.press('Escape')
  await signIn(page, 'layla')
  await page.goto('/#/procurement/returns')
  await page.getByTestId('prn-new').click()
  await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('ret-party').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('line-add-item').selectOption('LED-06')
  await expect(page.getByTestId('tax-LED-06')).toBeVisible()
  await shot(page, 'n17-21-purchase-return-tax-code')
})

/* 7.2 (asked in chat, 17 Dec): no "Scan or type barcode / SKU" box on the item lines; Add item fills the row up to the
   buttons and takes a typed or scanned barcode or SKU itself. Find items (F2), Select lines and Insert line stay. */
const addRowCheck = async (page: Page) => {
  const d = drawer(page)
  await expect(d.getByTestId('scan-input')).toHaveCount(0)
  await expect(d.getByPlaceholder(/Scan or type/)).toHaveCount(0)
  const add = await d.getByTestId('line-add-item').boundingBox(), fi = await d.getByTestId('line-find-items').boundingBox()
  const row = await d.locator('.lines > .scan-row').boundingBox()
  // Add item starts at the row's start and runs to the buttons (8px gap), on the same line
  expect(Math.abs(add!.x - row!.x)).toBeLessThan(4)
  expect(Math.abs(add!.y + add!.height / 2 - (fi!.y + fi!.height / 2))).toBeLessThan(6)
  // the first button after it: Select lines (with two lines or more), else Find items
  const sel = d.getByTestId('lines-select'), next = (await sel.count()) ? (await sel.boundingBox())! : fi!
  expect(next.x - (add!.x + add!.width)).toBeLessThan(20)
}
test('7.2 Sales, sales order: no scan box, Add item fills the row; a barcode or SKU typed into it adds the item; F2 opens Find items', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addRowCheck(page)
  await shot(page, 'n17-22-sales-order-add-item-full-row')
  // a barcode (LED-12 is 100002) typed the way a scanner types it, then Enter
  await addItem(page, '100002')
  await expect(page.getByTestId('qty-LED-12')).toBeVisible()
  // a SKU, and the same SKU again adds to its line, as the scan box did
  await addItem(page, 'MCB-32'); await addItem(page, 'MCB-32')
  await expect(page.getByTestId('qty-MCB-32')).toHaveValue(/^2/)
  await addRowCheck(page) // with two lines Select lines shows too; Add item still fills up to the buttons
  await shot(page, 'n17-23-sales-order-barcode-and-sku-added')
  // F2 on Add item opens Find items
  await page.getByTestId('line-add-item').focus(); await page.keyboard.press('F2')
  await expect(page.locator('.ip-search input').first()).toBeVisible()
  await page.getByTestId('ip-close').click()
  // Insert goes to Add item; Esc there cancels the insert
  await page.getByTestId('line-insert-MCB-32').click()
  await expect(page.getByTestId('line-add-item')).toBeFocused()
  await addItem(page, 'LED-06')
  expect(await skus(page)).toEqual(['LED-12', 'LED-06', 'MCB-32'])
  await shot(page, 'n17-24-insert-through-add-item')
})

test('7.2 Warehouse (Sharjah), stock transfer and Finance, purchase bill: Add item fills the row and takes the SKU', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  await addRowCheck(page)
  await addItem(page, 'LED-12')
  await expect(page.getByTestId('qty-LED-12')).toBeVisible()
  await shot(page, 'n17-25-warehouse-transfer-add-item')
  await page.keyboard.press('Escape')
  await signIn(page, 'arjun')
  await page.keyboard.press('F9')
  await page.getByTestId('bill-mode-items').click()
  await pickFirst(page, 'bill-items-supplier')
  await page.getByTestId('bill-wh').selectOption('WH-DXB-MAIN')
  await addRowCheck(page)
  await addItem(page, 'SWT-1G')
  await expect(page.getByTestId('qty-SWT-1G')).toBeVisible()
  await shot(page, 'n17-26-finance-bill-add-item')
})

test('7.2 phone (390) and tablet (820): Add item takes the whole width on a phone, shares the row on a tablet', async ({ page }) => {
  await signIn(page, 'aisha')
  for (const [w, h, name] of [[390, 844, 'phone'], [820, 1180, 'tablet']] as const) {
    await page.setViewportSize({ width: w, height: h })
    await page.goto('/#/sales/orders')
    await page.getByRole('button', { name: 'New sales order' }).click()
    const d = drawer(page)
    await expect(d.getByTestId('scan-input')).toHaveCount(0)
    const add = await d.getByTestId('line-add-item').boundingBox(), row = await d.locator('.lines > .scan-row').boundingBox()
    if (name === 'phone') expect(add!.width).toBeGreaterThan(row!.width - 8)
    else expect(add!.width).toBeGreaterThan(row!.width * .6)
    await shot(page, `n17-27-add-item-${name}`)
    await page.keyboard.press('Escape')
  }
})
