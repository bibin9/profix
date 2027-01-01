import { test, expect, type Page } from '@playwright/test'

/* Category and brand reports (BRD v1.2, BR-30 and BR-31), from the first step to the last, as each role. A stationery
   catalogue (a pen family in three colours kept in pieces, paper kept in another unit) is stocked in Dubai and Sharjah, sold
   in both and partly returned. The Owner reads sales by category, drills to the items (pieces and the other unit never
   added together), to one item's invoice and credit note, and opens the invoice; groups by subcategory, attribute and
   brand, filters by brand and attribute value; reads profitability, stock availability, variant valuation, the family
   summary, fast and slow movers and customer purchases, and exports. Finance sees cost; Sales sees its own branches and no
   cost or profit; the Sharjah storekeeper sees Sharjah stock with its value; HR cannot open it. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const post = async (page: Page, url: string, data: object) => { const r = await page.request.post('/api' + url, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
const T = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10)
let UNIT2 = ''
const table = (page: Page) => page.getByTestId('cr-table')
const rowOf = (page: Page, text: string | RegExp) => table(page).locator('tbody tr').filter({ hasText: text }).first()
/** The group row whose first cell is exactly `name`: other test files make categories such as "Stationery 604952". */
const groupRow = (page: Page, name: string) => table(page).locator('tbody tr').filter({ has: page.locator('td:first-child', { hasText: new RegExp(`^\\s*${name}\\s*$`) }) }).first()
const open = async (page: Page) => {
  await page.goto('/#/reports/category-brand')
  await expect(page.getByTestId('cat-reports')).toBeVisible()
  await expect(page.getByTestId('cr-count')).not.toContainText('Reading')
}
test.describe.configure({ mode: 'serial' })

/** Choose the option whose visible text, trimmed, is exactly `text` (category options are indented). */
async function pick(page: Page, testId: string, text: string) {
  const sel = page.getByTestId(testId)
  const value = await sel.evaluate((el, t) => [...(el as HTMLSelectElement).options].find(o => o.text.trim() === t)?.value ?? '', text)
  expect(value, `option ${text} in ${testId}`).not.toBe('')
  await sel.selectOption(value)
}

test('Owner: a stationery catalogue stocked and sold in two branches (set up through the screens\' own server calls)', async ({ page }) => {
  await signIn(page, 'layla')
  const stat = (await post(page, '/item-categories', { name: 'Stationery' })).id
  const pen = (await post(page, '/item-categories', { name: 'Pen', parentId: stat })).id
  const ball = (await post(page, '/item-categories', { name: 'Ball Pen', parentId: pen })).id
  const paper = (await post(page, '/item-categories', { name: 'Paper', parentId: stat })).id
  await post(page, `/item-categories/${pen}/attributes`, { name: 'Ink colour', kind: 'list', options: ['Black', 'Blue', 'Red'] })
  UNIT2 = ((await (await page.request.get('/api/uoms')).json()) as { code: string }[]).map(u => u.code).find(u => u !== 'PCS')!
  await post(page, '/item-templates', { sku: 'CB-BP', name: 'Office Ball Pen', uom: 'PCS', cost: '2', price: '5', brand: 'Faber Castell', catId: ball, spec: {},
    attributes: [{ name: 'Ink colour', values: [{ value: 'Black' }, { value: 'Blue' }, { value: 'Red' }] }],
    variants: [['Black', 'BK'], ['Blue', 'BL'], ['Red', 'RD']].map(([c, k]) => ({ values: { 'Ink colour': c }, sku: `CB-BP-${k}`, name: `Office Ball Pen ${c}` })) })
  await post(page, '/items', { sku: 'CB-A4', name: 'Copier Paper A4', uom: UNIT2, brand: 'Double A', catId: paper, cost: '10', price: '18' })
  for (const sku of ['CB-BP-BK', 'CB-BP-BL', 'CB-BP-RD', 'CB-A4'])
    await post(page, `/items/${sku}/opening-stock`, { qty: '50', unitCost: sku === 'CB-A4' ? '10' : '2', stores: [{ wh: 'WH-DXB-MAIN', qty: '40' }, { wh: 'WH-SHJ', qty: '10' }] })
  const inv = await post(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'CB-BP-BL', qty: 10, unitPrice: '5' }, { sku: 'CB-BP-RD', qty: 5, unitPrice: '5', discount: '2.5' }, { sku: 'CB-A4', qty: 3, unitPrice: '18' }] })
  await post(page, '/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'CB-BP-BL', qty: 2, unitPrice: '5' }] })
  await post(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'Returned unused', lines: [{ lineNo: 1, qty: 2, returnQty: 2 }] })
  // the report sits with the other sales reports and in the Report Library
  await page.goto('/#/reports/sales')
  await expect(page.getByTestId('rg-open-Category & Brand Reports')).toBeVisible()
  await shot(page, 'cbr-01-listed-with-sales-reports')
  await page.getByTestId('rg-open-Category & Brand Reports').click()
  await expect(page.getByTestId('cat-reports')).toBeVisible()
})

test('Owner: sales by category, drill to the items (units never added together), to one item\'s documents, and open the invoice', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page)
  await expect(page.getByTestId('cr-sales')).toBeChecked()
  const stat = groupRow(page, 'Stationery')
  await expect(stat).toContainText('15 PCS')
  await expect(stat).toContainText(`3 ${UNIT2}`)
  await shot(page, 'cbr-02-sales-by-category')
  await stat.click()
  await expect(page.getByTestId('cr-trail-group')).toHaveText('Stationery')
  await expect(table(page).locator('tbody tr')).toHaveCount(3)
  await expect(table(page).locator('tfoot')).toContainText(`15 PCS`)
  await expect(table(page).locator('tfoot')).toContainText(`3 ${UNIT2}`)
  await shot(page, 'cbr-03-items-of-stationery-units-apart')
  await rowOf(page, 'CB-BP-BL').click()
  await expect(page.getByTestId('cr-trail-item')).toContainText('CB-BP-BL')
  const docs = page.getByTestId('cr-docs')
  await expect(docs.locator('tbody tr')).toHaveCount(3)
  await expect(docs).toContainText('Credit note')
  await expect(page.getByTestId('cr-item-stock')).toContainText('Dubai')
  await shot(page, 'cbr-04-item-documents-and-stock')
  await docs.locator('tbody tr').filter({ hasText: 'Invoice' }).first().click()
  await expect(page.locator('.drawer').last()).toContainText('CB-BP-BL')
  await shot(page, 'cbr-05-invoice-opened-on-top')
  await page.keyboard.press('Escape')
  await page.getByTestId('cr-trail-all').click()
  await expect(groupRow(page, 'Stationery')).toBeVisible()
})

test('Owner: group by subcategory, attribute and brand; filter by category, brand and attribute value; branch and warehouse', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page)
  await page.getByTestId('cr-category').selectOption({ label: '  Pen' })
  await page.getByTestId('cr-by').selectOption('subcategory')
  await expect(rowOf(page, 'Stationery › Pen › Ball Pen')).toContainText('15 PCS')
  await expect(table(page).locator('tbody tr')).toHaveCount(1)
  await shot(page, 'cbr-06-pen-subtree-by-subcategory')
  await page.getByTestId('cr-by').selectOption('attribute')
  await page.getByTestId('cr-attr').selectOption('Ink colour')
  await expect(rowOf(page, 'Blue')).toContainText('10 PCS')
  await expect(rowOf(page, 'Red')).toContainText('5 PCS')
  await shot(page, 'cbr-07-by-ink-colour')
  await page.getByTestId('cr-bar-clear').click()
  await page.getByTestId('cr-by').selectOption('brand')
  await page.getByTestId('cr-attr-name').selectOption('Ink colour')
  await page.getByTestId('cr-attr-value').selectOption('Red')
  await expect(table(page).locator('tbody tr')).toHaveCount(1)
  await expect(rowOf(page, 'Faber Castell')).toContainText('5 PCS')
  await shot(page, 'cbr-08-brand-filtered-to-red-ink')
  await page.getByTestId('cr-bar-clear').click()
  await page.getByTestId('cr-by').selectOption('item')
  await pick(page, 'cr-branch', 'Sharjah')
  await expect(rowOf(page, 'CB-BP-BL')).toContainText('2')
  await expect(table(page).locator('tbody tr').filter({ hasText: 'CB-A4' })).toHaveCount(0)
  await shot(page, 'cbr-09-sharjah-branch-only')
})

test('Owner: profitability, stock availability, variant valuation, family summary, movers and customer purchases; export', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page)
  await page.getByTestId('cr-profit').check()
  await expect(page.getByTestId('cr-kpi-profit')).toBeVisible()
  await expect(table(page).locator('thead')).toContainText('Gross profit')
  await shot(page, 'cbr-10-profitability-by-category')
  await page.getByTestId('cr-stock').check()
  await page.getByTestId('cr-by').selectOption('family')
  await expect(rowOf(page, 'Office Ball Pen (CB-BP)')).toContainText('135 PCS')
  await shot(page, 'cbr-11-stock-by-family')
  await page.getByTestId('cr-valuation').check()
  await rowOf(page, 'Office Ball Pen (CB-BP)').click()
  await expect(rowOf(page, 'CB-BP-BK')).toContainText('Ink colour: Black')
  await shot(page, 'cbr-12-variant-valuation')
  await page.getByTestId('cr-families').check()
  await expect(rowOf(page, 'Office Ball Pen (CB-BP)')).toBeVisible()
  await shot(page, 'cbr-13-family-summary')
  await page.getByTestId('cr-movers').check()
  // fast and slow are shares of the sales in view: look at the stationery catalogue alone, so other specs' sales
  // in the same company (a long run) do not change which of its items are fast
  await pick(page, 'cr-category', 'Stationery')
  await expect(page.getByTestId('cr-count')).not.toContainText('Reading')
  await expect(rowOf(page, 'CB-BP-BK')).toContainText('Not moving')
  await expect(rowOf(page, 'CB-A4')).toContainText('Fast')
  await shot(page, 'cbr-14-fast-and-slow-movers')
  await page.getByTestId('cr-customers').check()
  await page.getByTestId('cr-by').selectOption('brand')
  await expect(table(page).locator('tbody tr').filter({ hasText: 'Double A' })).toHaveCount(1)
  await shot(page, 'cbr-15-customer-purchases-by-brand')
  const dl = page.waitForEvent('download')
  // one Export button: the report's CSV is in the Export menu with Excel, PDF and HTML
  await page.getByTestId('share-export').click()
  await page.getByTestId('share-export-csv').click()
  expect((await dl).suggestedFilename()).toMatch(/^Customer-purchase-analysis-.*\.csv$/)
  await expect(page.getByTestId('share-print')).toBeVisible()
})

test('Finance: cost and margin by brand', async ({ page }) => {
  await signIn(page, 'arjun')
  await open(page)
  await page.getByTestId('cr-profit').check()
  await page.getByTestId('cr-by').selectOption('brand')
  await expect(rowOf(page, 'Faber Castell')).toBeVisible()
  await expect(table(page).locator('thead')).toContainText('Cost of goods')
  await shot(page, 'cbr-16-finance-profit-by-brand')
})

test('Sales: its own branches only, no cost, no profitability or valuation report', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page)
  await expect(page.getByTestId('cr-profit')).toHaveCount(0)
  await expect(page.getByTestId('cr-valuation')).toHaveCount(0)
  await page.getByTestId('cr-by').selectOption('item')
  // the stationery catalogue alone: other specs' items in the same company (a long run) can push it off the first page
  await pick(page, 'cr-category', 'Stationery')
  await expect(page.getByTestId('cr-count')).not.toContainText('Reading')
  await expect(rowOf(page, 'CB-BP-BL')).toContainText('8')
  await expect(page.getByTestId('cr-kpi-profit')).toHaveCount(0)
  await expect(table(page).locator('thead')).not.toContainText('Cost')
  await shot(page, 'cbr-17-sales-no-cost-own-branches')
  await page.getByTestId('cr-stock').check()
  await expect(table(page).locator('thead')).not.toContainText('Stock value')
  await shot(page, 'cbr-18-sales-stock-no-value')
})

test('Warehouse (Sharjah): Sharjah stock and its value', async ({ page }) => {
  await signIn(page, 'yousuf')
  await open(page)
  await page.getByTestId('cr-valuation').check()
  await page.getByTestId('cr-by').selectOption('item')
  await pick(page, 'cr-category', 'Stationery')
  await expect(page.getByTestId('cr-count')).not.toContainText('Reading')
  await expect(rowOf(page, 'CB-BP-BK')).toContainText('10')
  await expect(page.getByTestId('cr-branch')).toHaveCount(0)
  await shot(page, 'cbr-19-warehouse-sharjah-valuation')
})

test('HR cannot open the report', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/reports/category-brand')
  await expect(page.getByText('Not for your role')).toBeVisible()
  await shot(page, 'cbr-20-hr-not-for-role')
})
