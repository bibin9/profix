import { test, expect, type Page } from '@playwright/test'

/* 29 Dec, Delmon's required reports: the Report Library in sections; from a total to its invoices and to one invoice;
   Top 20 and this year beside last year; VAT transaction details that add up to the return; cancelled invoices; and a
   report by email. As the Owner, Finance, Sales (Dubai and Abu Dhabi), the Sharjah storekeeper and HR, and on a phone. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const post = async (page: Page, url: string, data: object) => { const r = await page.request.post('/api' + url, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
const get = async (page: Page, url: string) => { const r = await page.request.get('/api' + url); expect(r.status(), await r.text()).toBe(200); return r.json() }
const money = (s: string | null) => Number((s ?? '').replace(/[^\d.-]/g, ''))
/** Nothing on the page is wider than the screen. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
const openLib = async (page: Page, cat?: string) => { await page.goto('/#/reports/report-hub'); await expect(page.getByTestId('hub-search')).toBeVisible(); if (cat) await page.getByTestId(`hub-cat-${cat}`).click() }
/** The report of exactly this name, searched for in the library. */
const find = async (page: Page, name: string) => { await openLib(page); await page.getByTestId('hub-search').fill(name); return page.locator('.hub-open:visible').filter({ has: page.locator('b', { hasText: new RegExp(`^${name.replace(/[+]/g, '\\+')}\\s*(Builder|Limited)?$`) }) }) }


test.use({ actionTimeout: 8_000 })

test('setup: invoices in two branches with a service line, one credited in part and one in full', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 4 }] })
  await post(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'One panel cracked', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })
  await post(page, '/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 1 }] })
  const full = await post(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 2 }] })
  await post(page, `/sales-invoices/${full.id}/credit-note`, { reason: 'Order cancelled by the customer', lines: [{ lineNo: 1, qty: '2', returnQty: '2' }] })
})

test('Owner: every area of the library is in sections, and a section button shows only that section', async ({ page }) => {
  await signIn(page, 'layla')
  for (const c of ['executive', 'sales', 'profit', 'purchasing', 'inventory', 'finance']) {
    await openLib(page, c)
    await expect(page.getByTestId('hub-panel').getByTestId(/^hub-section-/).first()).toBeVisible()
    await fits(page)
    await shot(page, `01-library-${c}`)
  }
  await openLib(page, 'sales')
  const panel = page.getByTestId('hub-panel') // the phone's list is on the page too, hidden
  const all = await panel.getByTestId(/^hub-section-/).count()
  expect(all).toBeGreaterThan(5)
  await panel.getByTestId('hub-only-by-customer').click()
  await expect(panel.getByTestId(/^hub-section-/)).toHaveCount(1)
  await shot(page, '02-library-one-section')
  await panel.getByTestId('hub-only-all').click()
  await expect(panel.getByTestId(/^hub-section-/)).toHaveCount(all)
})

test('Owner: a line and the total of a sales report open their invoices, and an invoice opens', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/sales-reports')
  await expect(page.getByTestId('sr-table')).toBeVisible()
  await shot(page, '03-sales-report')
  const total = money(await page.getByTestId('sr-total').textContent())
  await page.getByTestId('sr-total').click()
  await expect(page.getByTestId('drill-panel')).toBeVisible()
  await shot(page, '04-invoices-behind-the-total')
  expect(total).toBeGreaterThan(0)
  const foot = await page.getByTestId('drill-table').locator('tfoot').textContent()
  expect(foot!.replace(/,/g, '')).toContain(String(Math.floor(total)))
  await page.getByTestId('drill-close').click()
  await expect(page.getByTestId('drill-panel')).toHaveCount(0)
  await page.getByTestId('sr-total').click()
  await page.getByTestId('drill-table').locator('tbody tr').first().click()
  await expect(page.locator('.drawer').last()).toBeVisible()
  // the invoice lies over the list, not behind it, and closing it comes back to the list
  expect(await page.locator('.drawer').last().evaluate(d => { const r = d.getBoundingClientRect(); return d.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) })).toBe(true)
  await shot(page, '05-one-invoice-from-the-report')
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(page.getByTestId('drill-panel')).toBeVisible()
  await page.getByTestId('drill-close').click()
  // a line that is one invoice opens it straight away
  await page.getByTestId('sr-table').locator('tbody tr').first().click()
  await expect(page.locator('.drawer').last()).toBeVisible()
  await expect(page.getByTestId('drill-panel')).toHaveCount(0)
})

test('Owner: every new ready-made report opens and shows a table', async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, 'layla')
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const names = ['Overdue Invoices', 'Salesman Outstanding', 'Customer Payment History', 'Customer Advance Payments', 'Overdue Purchase Bills', 'Supplier Payment History', 'Supplier Advance Payments', 'Cash and Bank Book',
    'Quotation Report', 'Pending Orders by Salesman', 'Credit Note Report', 'Daily Purchases', 'Brand-wise Purchases', 'Supplier-wise Purchase History', 'Purchase Price Comparison', 'Purchase Return Report',
    'Out of Stock Items', 'Brand-wise Stock', 'Stock Transfers', 'Stock Adjustments', 'Damaged and Expired Stock', 'Top 20 Customers by Sales', 'Top 20 Items by Sales', 'Best Profit-Making Items', 'Customer Sales Growth',
    'Brand-wise Sales Performance', 'Monthly Sales Comparison', 'Year-on-Year Comparison', 'Purchases vs Sales', 'Receivables vs Payables Summary', 'Total Inventory Investment', 'Dead Stock Value']
  for (const [i, n] of names.entries()) {
    await (await find(page, n)).first().click()
    await expect(page.getByTestId('hub-search'), n).toHaveCount(0)
    await expect(page.locator('main table, main .empty').first(), n).toBeVisible()
    await expect(page.locator('main'), n).toContainText(n)
    // on its figures, not on the setup steps
    await expect(page.getByTestId('rb-steps'), n).toHaveCount(0)
    await fits(page)
    await shot(page, `r${String(i + 1).padStart(2, '0')}-${n.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`)
  }
  expect(errors).toEqual([])
})

test('Finance: VAT transaction details add up to the VAT return, by tab, and open the document', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/vat-transactions')
  await expect(page.getByTestId('vt-table')).toBeVisible()
  await shot(page, '06-vat-summary')
  const from = await page.getByTestId('vt-from').inputValue(), to = await page.getByTestId('vt-to').inputValue()
  const ret = await get(page, `/reports/vat-return?from=${from}&to=${to}`), { rows } = await get(page, `/reports/vat-transactions?from=${from}&to=${to}`)
  const vat = (side: string) => (rows as { side: string; vat: string }[]).filter(r => r.side === side).reduce((s, r) => s + Number(r.vat), 0)
  expect(vat('output')).toBeCloseTo(Number(ret.box12), 2); expect(vat('input')).toBeCloseTo(Number(ret.box13), 2)
  const tabs = page.getByTestId(/^vt-tab-/)
  for (let i = 0; i < await tabs.count(); i++) { await tabs.nth(i).click(); await expect(page.getByTestId('vt-table')).toBeVisible(); await fits(page) }
  await page.getByTestId('vt-tab-output').click()
  await shot(page, '07-vat-output')
  await page.getByTestId('vt-table').locator('tbody tr').first().click()
  await expect(page.locator('.drawer').last()).toBeVisible()
})

test('Finance: the invoice credited in full is under Cancelled Invoices, the part credit is not', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/cancelled-invoices')
  await expect(page.getByTestId('ci-table')).toContainText('Order cancelled by the customer')
  await expect(page.getByTestId('ci-table')).not.toContainText('One panel cracked')
  await shot(page, '08-cancelled-invoices')
})

test('Owner: a report by email attaches the Excel file and the PDF', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/sales-reports')
  await expect(page.getByTestId('sr-table')).toBeVisible()
  await page.getByTestId('share-email').click()
  await expect(page.getByTestId('email-with-excel')).toBeChecked()
  await expect(page.getByTestId('email-with-pdf')).toBeChecked()
  await shot(page, '09-email-a-report')
})

test('Owner: a library report is narrowed by date and by name above its figures, and its steps are one click away', async ({ page }) => {
  await signIn(page, 'layla')
  await (await find(page, 'Top 20 Items by Sales')).first().click()
  await expect(page.getByTestId('rb-read')).toBeVisible()
  await expect(page.getByTestId('rb-count')).toContainText('3 records')
  await page.getByTestId('rb-r-customer').fill('gulf')
  await expect(page.getByTestId('rb-count')).toContainText('1 record')
  await shot(page, '13-library-report-filtered')
  await page.getByTestId('rb-r-customer').fill('')
  await page.getByTestId('rb-r-brand').fill('no such brand')
  await expect(page.getByTestId('rb-count')).toContainText('0 records')
  await page.getByTestId('rb-r-brand').fill('')
  await page.getByTestId('rb-r-to').fill('2020-01-01')
  await expect(page.getByTestId('rb-count')).toContainText('0 records')
  await page.reload()
  await expect(page.getByTestId('rb-read')).toBeVisible() // still the report after a refresh
  await page.getByTestId('rb-steps-open').click()
  await expect(page.getByTestId('rb-steps')).toBeVisible()
  await expect(page.getByTestId('rb-read')).toHaveCount(0)
})

// found on UAT, 29 Dec: the total line of a customer in Customer + Item Wise opened a list of 0 documents
test('Owner: in every two-level sales report, a line and a total line open their invoices', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page, 'layla')
  // two invoices of one customer, each with two items: the customer's total line covers both
  for (const qty of [2, 4]) await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty }, { sku: 'SWT-1G', qty: 1 }] })
  await page.reload()
  await page.goto('/#/reports/sales-reports')
  await page.locator('.sr-list label').filter({ hasText: /^\s*Customer \+ Item Wise\s*$/ }).click()
  await page.getByTestId('sr-table').locator('tbody tr').filter({ hasText: / total/ }).first().click()
  await expect(page.getByTestId('drill-count')).toContainText(/^([2-9]|\d\d+) /)
  await shot(page, '14-customer-total-line')
  await page.getByTestId('drill-close').click()
  for (const name of ['Customer + Item Wise', 'Salesman + Item Wise', 'Customer Type + Category Wise', 'Business Type + Customer Wise', 'Customer Slab Wise (ABC)', 'Customer Wise', 'Item Wise', 'Brand Wise', 'Customer Month Wise']) {
    await page.locator('.sr-list label').filter({ hasText: new RegExp(`^\\s*${name.replace(/[+()]/g, '\\$&')}\\s*$`) }).click()
    // since 1 Jan a click on an open group folds it (its total line opens the invoices), so the lines that open something are read
    const rows = page.getByTestId('sr-table').locator('tbody tr:not(.gr-opened)'), n = await rows.count()
    expect(n, name).toBeGreaterThan(0)
    for (const i of [...new Set([0, 1, n - 1])].filter(x => x < n)) {
      await rows.nth(i).locator('td').last().click()
      const panel = page.getByTestId('drill-panel'), doc = page.locator('.drawer')
      await expect(panel.or(doc).first(), `${name}, row ${i + 1} of ${n}`).toBeVisible()
      if (await panel.count()) {
        await expect(page.getByTestId('drill-count'), `${name}, line ${i + 1}`).not.toContainText(/^0 /)
        if (name === 'Customer + Item Wise') await shot(page, `14-customer-item-line-${i + 1}`)
        await page.getByTestId('drill-close').click(); await expect(panel).toHaveCount(0)
      } else { await page.keyboard.press('Escape'); await expect(doc).toHaveCount(0) }
    }
  }
})

test('Owner: invoices and bills are narrowed by item and by brand', async ({ page }) => {
  await signIn(page, 'layla')
  await (await find(page, 'Overdue Invoices')).first().click()
  await expect(page.getByTestId('rb-r-items')).toBeVisible(); await expect(page.getByTestId('rb-r-brands')).toBeVisible()
  await (await find(page, 'Year-on-Year Comparison')).first().click()
  const count = page.getByTestId('rb-count')
  await expect(count).not.toContainText(/^0 /)
  await page.getByTestId('rb-r-items').fill('no such item'); await expect(count).toContainText('0 records')
  await page.getByTestId('rb-r-items').fill('led panel'); await expect(count).not.toContainText(/^0 /)
  await shot(page, '15-invoices-of-one-item')
  const bills = await get(page, '/purchase-bills')
  expect(bills.every((b: { skus: string[] }) => Array.isArray(b.skus))).toBe(true)
  for (const [name, item, brand] of [['Supplier-wise Purchase History', 'item', 'brand'], ['Daily Purchases', 'items', 'brands']]) {
    await (await find(page, name)).first().click()
    for (const k of ['supplier', item, brand]) await expect(page.getByTestId(`rb-r-${k}`), `${name}: ${k}`).toBeVisible()
  }
  await shot(page, '16-bills-by-supplier-item-brand')
  for (const [name, k] of [['Quotation Report', 'items'], ['Customer Credit Balance', 'name'], ['Credit Note Report', 'brands'], ['Purchase Return Report', 'brands']] as const) {
    await (await find(page, name)).first().click(); await expect(page.getByTestId(`rb-r-${k}`), name).toBeVisible() }
})

test('Every report that can be downloaded gives an Excel and a PDF file', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [url, kind] of [['/#/reports/sales-reports', 'sales'], ['/#/finance/vat-transactions', 'vat'], ['/#/finance/cancelled-invoices', 'cancelled'], ['/#/reports/profitability', 'profit'], ['/#/finance/balances', 'balances'], ['/#/inventory/stock', 'stock']] as const) {
    await page.goto(url); await expect(page.getByTestId('share-export')).toBeVisible(); await page.waitForTimeout(500)
    await page.getByTestId('share-export').click()
    if (kind === 'sales') await shot(page, '17-export-excel-pdf')
    await expect(page.getByRole('menuitem', { name: /PDF/ })).toBeVisible()
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /Excel/ }).click()])
    expect(d.suggestedFilename(), kind).toMatch(/\.xlsx$/)
  }
})

test('Home and the Sales dashboard, left open, show what someone else posts without a refresh', async ({ page, browser }) => {
  test.setTimeout(240_000)
  await signIn(page, 'layla')
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, timezoneId: 'Asia/Dubai' }), other = await ctx.newPage()
  await signIn(other, 'aisha')
  for (const [url, box] of [['/#/reports/home', '[data-testid=home-kpis]'], ['/#/sales/home', 'main']] as const) {
    await page.goto(url); await expect(page.locator(box)).toBeVisible(); await page.waitForTimeout(1500)
    const was = await page.locator(box).innerText()
    await shot(page, `18-live${url.replace(/\W+/g, '-')}-before`)
    await post(other, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 3 }] })
    await expect.poll(() => page.locator(box).innerText(), { timeout: 80_000, intervals: [2000] }).not.toBe(was)
    await shot(page, `18-live${url.replace(/\W+/g, '-')}-after`)
  }
  await ctx.close()
})

test('Owner: Top N and Compare with in the report builder', async ({ page }) => {
  await signIn(page, 'layla')
  await (await find(page, 'Year-on-Year Comparison')).first().click()
  await expect(page.getByTestId('rb-compare-chip')).toBeVisible()
  await expect(page.locator('main')).toContainText('Same period last year')
  await (await find(page, 'Top 20 Customers by Sales')).first().click()
  await expect(page.getByTestId('rb-top-chip')).toBeVisible()
})

for (const [who, role, can, cannot] of [
  ['arjun', 'Finance', ['Cash and Bank Book', 'VAT Transaction Details'], []],
  ['aisha', 'Sales', ['Quotation Report', 'Top 20 Customers by Sales'], ['VAT Transaction Details', 'Best Profit-Making Items', 'Cash and Bank Book']],
  ['yousuf', 'Sharjah storekeeper', ['Stock Transfers'], ['VAT Transaction Details', 'Cash and Bank Book']],
  ['mariam', 'HR', [], ['VAT Transaction Details', 'Top 20 Customers by Sales', 'Stock Transfers', 'Cash and Bank Book']],
] as [string, string, string[], string[]][]) test(`${role}: offered only the reports the role may open`, async ({ page }) => {
  await signIn(page, who)
  await page.goto('/#/reports/report-hub')
  await page.waitForTimeout(1500)
  await shot(page, `10-library-as-${role.toLowerCase().replace(/ /g, '-')}`)
  if (!await page.getByTestId('hub-search').count()) { expect(can).toEqual([]); return }
  for (const n of cannot) await expect(await find(page, n), `${role} is not offered ${n}`).toHaveCount(0)
  for (const n of can) {
    await (await find(page, n)).first().click()
    await expect(page.locator('main table, main .empty').first(), n).toBeVisible()
    await expect(page.locator('main')).toContainText(n)
  }
})

test('Sales (Dubai and Abu Dhabi): a drill shows no Sharjah invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/reports/sales-reports')
  await page.getByTestId('sr-total').click()
  await expect(page.getByTestId('drill-table')).toBeVisible()
  await expect(page.getByTestId('drill-table')).not.toContainText('SHJ')
  await shot(page, '11-sales-role-drill')
})

/** On a phone the filters open above the rows (1 Jan): shut again before the rows are used. */
const shut = async (page: Page) => { const b = page.locator('.rf-btn[aria-expanded=true]').locator('visible=true').first(); if (await b.count()) await b.click() }
test('Phone: the library, a report, its invoices, VAT and cancelled invoices fit the screen', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: test.info().project.use.baseURL, timezoneId: 'Asia/Dubai' })
  const page = await ctx.newPage()
  await signIn(page, 'layla')
  await page.goto('/#/reports/report-hub'); await expect(page.getByTestId('hub-accordion')).toBeVisible(); await fits(page); await shot(page, 'p1-library')
  await page.getByTestId('hub-accordion').locator('summary', { hasText: 'Sales and customers' }).click(); await fits(page); await shot(page, 'p2-library-sales')
  await page.goto('/#/reports/sales-reports'); await expect(page.getByTestId('sr-total')).toBeVisible(); await fits(page); await shot(page, 'p3-sales-report')
  await shut(page); await page.getByTestId('sr-total').click(); await expect(page.getByTestId('drill-panel')).toBeVisible(); await fits(page); await shot(page, 'p4-invoices-behind-the-total')
  await page.getByTestId('drill-close').click()
  await page.getByTestId('share-email').click(); await expect(page.getByTestId('email-with-pdf')).toBeVisible(); await fits(page); await shot(page, 'p5-email')
  await page.goto('/#/finance/vat-transactions'); await page.reload(); await expect(page.getByTestId('vt-table')).toBeVisible(); await fits(page); await shot(page, 'p6-vat')
  await page.goto('/#/finance/cancelled-invoices'); await expect(page.getByTestId('ci-table')).toBeVisible(); await fits(page); await shot(page, 'p7-cancelled')
  await (await find(page, 'Year-on-Year Comparison')).first().click()
  await page.getByTestId('rb-bar-filters').click(); await expect(page.getByTestId('rb-compare-chip')).toBeInViewport(); await fits(page); await shot(page, 'p8-year-on-year')
  if (!await page.getByTestId('rb-r-items').isVisible()) await page.getByTestId('rb-bar-filters').click(); await expect(page.getByTestId('rb-r-from')).toBeVisible(); await expect(page.getByTestId('rb-r-items')).toBeVisible(); await fits(page); await shot(page, 'p9-filters')
  await page.goto('/#/reports/sales-reports'); await expect(page.getByTestId('sr-total')).toBeVisible(); await shut(page); await page.locator('.sr-list label').filter({ hasText: /^\s*Customer \+ Item Wise\s*$/ }).click()
  await shut(page); await page.getByTestId('sr-table').locator('tbody tr').filter({ hasText: / total/ }).first().click(); await expect(page.getByTestId('drill-count')).not.toContainText(/^0 /); await fits(page); await shot(page, 'p10-customer-total-line')
  await ctx.close()
})

test('Arabic: the library and its sections read in Arabic', async ({ page }) => {
  await signIn(page, 'layla')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }); await page.reload()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await openLib(page, 'sales')
  await expect(page.getByTestId('hub-panel')).toContainText('حسب العميل')
  await shot(page, '12-library-arabic')
})
