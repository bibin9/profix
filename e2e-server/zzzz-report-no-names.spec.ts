import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { post, ready, signIn, uniq } from './acceptance-helpers'

/* 31 Dec, the user's screenshot ("why there is a blank mentioned"): Sales invoice items by Salesman › Item had a group called
   (blank): the invoices with no salesman. Every grouped report now names such a row after its field. ACC_SHOTS. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 110_000 })
const n = uniq(), SHOTS = process.env.ACC_SHOTS, PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const table = (page: Page) => page.getByTestId('rb-table')
const pic = async (page: Page, name: string, at?: Locator) => {
  for (const [k, v] of [['desktop', DESK], ['phone', PHONE]] as const) {
    await page.setViewportSize(v); await page.waitForTimeout(400)
    if (at) await at.evaluate(el => el.scrollIntoView({ block: 'center' }))
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${k} ${name}`).toBeLessThanOrEqual(0)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${k}-${name}.png` })
  }
  await page.setViewportSize(DESK)
}
const build = async (page: Page, spec: object) => {
  await page.goto('about:blank'); await page.goto('/#/reports/report-hub'); await ready(page)
  await page.evaluate(s => { sessionStorage.setItem('qanat.builder', s); sessionStorage.setItem('qanat.builder.ready', '1') }, JSON.stringify({ id: '', name: '', conds: [], chart: 'none', groupBy: '', ...spec }))
  await page.goto('/#/reports/builder'); await expect(table(page)).toBeVisible()
}
const OLD = /\(blank\)|Not tagged|\(none\)/
test.beforeEach(() => forgetBranches())

test('set up: sales with no salesman, customer type, brand or category', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Plain Trading ${n}`, phone: '+971501112255', city: 'Dubai', creditDays: 60, creditLimit: '500000' })
  await post(page, '/items', { sku: `NN-${n}`, name: `Plain item ${n}`, uom: 'PCS', salePrice: '10' })
  await post(page, '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: `NN-${n}`, qty: 100, unitCost: '6' }] })
  for (const qty of [2, 4]) await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', deliver: true, salesmanId: null, lines: [{ sku: `NN-${n}`, qty, unitPrice: '10' }] })
})

const COLS = ['invoice', 'date', 'customer', 'sku', 'item', 'qty', 'amount']
for (const who of ['layla', 'arjun', 'aisha']) test(`${who}: sales items by salesman, then item: "No salesman", and a click finds its invoices`, async ({ page }) => {
  await signIn(page, who)
  await build(page, { source: 'sales-items', columns: COLS, groupBy: 'salesman', thenBy: ['item'] })
  const row = table(page).locator('tbody tr').filter({ hasText: 'No salesman' }).filter({ hasText: `Plain item ${n}` })
  await expect(row).toBeVisible(); await expect(table(page)).toContainText('No salesman total'); await expect(table(page)).not.toContainText(OLD)
  await pic(page, `${who}-salesman-item`, row)
  await row.click(); await expect(page.getByTestId('drill-count')).toContainText(/^2 /); await expect(page.getByTestId('drill-panel')).toContainText('No salesman')
  await page.getByTestId('drill-close').click()
  // one level: a click on the group filters the report by it, and the filter says so
  await build(page, { source: 'sales-items', columns: [...COLS, 'customerType'], groupBy: 'customerType' })
  await table(page).locator('tbody tr').filter({ hasText: 'No customer type' }).click()
  await expect(page.locator('.chips').filter({ hasText: 'No customer type' })).toBeVisible(); await expect(table(page)).toContainText(`Plain Trading ${n}`)
  await pic(page, `${who}-filtered`, page.locator('.chips').filter({ hasText: 'No customer type' }))
})
test('owner: month wise by brand, and salesman by category, with the records behind them', async ({ page }) => {
  await signIn(page, 'layla')
  await build(page, { source: 'sales-items', columns: COLS, matrix: { rows: 'salesman', cols: 'category', measure: 'amount' } })
  await expect(table(page).locator('thead')).toContainText('No category'); await expect(table(page)).not.toContainText(OLD)
  await table(page).locator('tbody tr').filter({ hasText: 'No salesman' }).click(); await expect(page.getByTestId('drill-count')).not.toContainText(/^0 /); await page.getByTestId('drill-close').click()
  await build(page, { source: 'sales-items', columns: COLS, pivot: { measure: 'amount', by: 'brand' } })
  await table(page).locator('tbody tr').filter({ hasText: 'No brand' }).click(); await expect(page.getByTestId('drill-count')).not.toContainText(/^0 /)
})
test('owner, Arabic: the same words in Arabic, and the click still works', async ({ page }) => {
  await signIn(page, 'layla'); await page.getByTestId('lang-toggle').click()
  await build(page, { source: 'sales-items', columns: COLS, groupBy: 'salesman', thenBy: ['item'] })
  const row = table(page).locator('tbody tr').filter({ hasText: 'بدون مندوب مبيعات' }).filter({ hasText: `Plain item ${n}` })
  await expect(row).toBeVisible(); await expect(table(page)).not.toContainText('No salesman'); await expect(table(page)).toContainText('إجمالي بدون مندوب مبيعات'); await pic(page, 'arabic-salesman-item', row)
  await row.click(); await expect(page.getByTestId('drill-count')).toContainText('مستندان'); await page.getByTestId('drill-close').click()
  // the language changed while the report is open: the names follow
  await page.getByTestId('lang-toggle').click(); await expect(table(page)).toContainText('No salesman total')
})
/** Every other screen that groups: none of the old words is left. */
const SCREENS: [string, string, string[]][] = [
  ['layla', 'every branch', ['reports/sales-performance', 'reports/sales-reports', 'sales/salesman-reports', 'sales/cash-collection', 'sales/daily-sales', 'reports/overview', 'reports/mis', 'home/dashboard', 'crm/reports', 'finance/cost-centres']],
  ['arjun', 'finance', ['sales/salesman-reports', 'reports/profitability', 'finance/cost-centres', 'sales/daily-sales']],
  ['yousuf', 'warehouse, Sharjah', ['reports/overview', 'inventory/stock', 'home/dashboard']],
  ['aisha', 'sales', ['reports/sales-performance', 'sales/salesman-reports', 'crm/reports']],
]
for (const [who, what, urls] of SCREENS) test(`${who} (${what}): no screen shows (blank), Not tagged or Not set as a group`, async ({ page }) => {
  await signIn(page, who)
  for (const u of urls) {
    await page.goto('about:blank'); await page.goto(`/#/${u}`); await ready(page); await page.waitForTimeout(900)
    const main = page.locator('main').first(), words = await main.innerText()
    expect(words, u).not.toMatch(OLD)
    const cells = await main.locator('td, th, .recharts-cartesian-axis-tick').allTextContents()
    expect(cells.filter(c => /^(Not set|Not assigned|Unassigned)$/.test(c.trim())), u).toEqual([])
    await pic(page, `${who}-${u.replace('/', '-')}`)
  }
})
