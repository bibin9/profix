import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { post, ready, signIn, uniq, type Row } from './acceptance-helpers'

/* 30 Dec: Salesman Reports and Sales Performance showed a 100% margin, because the cost of the goods was not found on the server
   books. The margin now takes the cost off, on the sales whose goods went out, as Sales Profitability does. Each role, desktop and phone. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 120_000 })
const n = uniq(), SKU = `SM-${n}`, SERV = `SMS-${n}`, DXB = 'WH-DXB-MAIN', shj = 'WH-SHJ', PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const SHOTS = process.env.ACC_SHOTS
let one: Row, two: Row, late: Row
const pic = async (page: Page, name: string, phoneAt?: string) => {
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/desktop-${name}.png` }) }
  await page.setViewportSize(PHONE); await page.waitForTimeout(300)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name}: wider than the phone`).toBeLessThanOrEqual(0)
  if (SHOTS) { await page.screenshot({ path: `${SHOTS}/phone-${name}.png` }); if (phoneAt) { await page.getByTestId(phoneAt).scrollIntoViewIfNeeded(); await page.getByTestId(phoneAt).evaluate(e => e.scrollIntoView({ block: 'start' })); await page.waitForTimeout(200); await page.screenshot({ path: `${SHOTS}/phone-${name}-table.png` }) } }
  await page.setViewportSize(DESK)
}
const at = async (page: Page, where: string) => { await page.goto('about:blank'); await page.goto(`/#/${where}`); await ready(page) }
const row = (page: Page, box: string, name: string) => page.getByTestId(box).locator('tbody tr').filter({ hasText: name })
test.beforeEach(() => forgetBranches())

test('set up: goods delivered, goods not delivered, a service, a second branch', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Margin Trading ${n}`, phone: '+971501113344', city: 'Dubai', creditDays: 30, creditLimit: '90000' })
  one = await post(page, '/salesmen', { name: `Rashid ${n}`, code: '', area: 'Deira', branchId: null, phone: '', target: '5000', staff: false })
  two = await post(page, '/salesmen', { name: `Zubair ${n}`, code: '', area: 'Al Quoz', branchId: null, phone: '', target: '0', staff: false })
  await post(page, '/items', { brand: 'Generic', sku: SKU, name: 'Hinge', uom: 'PCS', salePrice: '100' })
  await post(page, '/items', { brand: 'Generic', sku: SERV, name: 'Fixing', uom: 'PCS', kind: 'service', salePrice: '200' })
  for (const wh of [DXB, shj]) await post(page, '/adjustments', { wh, reason: 'found', lines: [{ sku: SKU, qty: 50, unitCost: '60' }] })
  const sell = (salesmanId: string, wh: string, lines: object[], deliver: boolean) => post(page, '/sales-invoices', { customerId: c.id, wh, salesmanId, lines, deliver })
  await sell(one.id, DXB, [{ sku: SKU, qty: 10, unitPrice: '100' }, { sku: SERV, qty: 1, unitPrice: '200' }], true) // 1,200 less 600
  await sell(one.id, shj, [{ sku: SKU, qty: 2, unitPrice: '100' }], true) // Sharjah: 200 less 120
  await sell(one.id, DXB, [{ sku: SKU, qty: 5, unitPrice: '100' }], false) // 500, not delivered
  late = await sell(two.id, DXB, [{ sku: SKU, qty: 3, unitPrice: '100' }], false) // 300, nothing delivered
})

test('owner: Salesman Reports takes the cost off, and a sale not delivered has no margin yet', async ({ page }) => {
  await signIn(page, 'layla'); await at(page, 'sales/salesman-reports')
  // sales 1,900; the 1,400 that went out cost 720: 680, which is 48.6%
  const r = row(page, 'smr-table', one.name); await expect(r).toContainText('1,900.00'); await expect(r).toContainText('680.00'); await expect(r).toContainText('48.6%')
  const z = row(page, 'smr-table', two.name); await expect(z).toContainText('300.00'); await expect(z).toContainText('Not costed yet'); await expect(z).not.toContainText('100.0%')
  await expect(page.getByTestId('smr-margin')).toContainText('not costed yet'); await expect(page.getByTestId('smr-margin')).not.toContainText('100.0%')
  await pic(page, '20-salesman-reports', 'smr-table')
  // the same gross profit as Sales Profitability for this salesman
  await page.getByTestId('smr-salesman').selectOption(one.id); await page.getByTestId('sales-profit').click()
  await expect(page.getByTestId('mis-metrics')).toContainText('680'); await expect(page.getByTestId('mis-metrics')).toContainText('48.6%'); await pic(page, '21-same-in-profitability')
})

test('owner: Sales Performance leaderboard, regions and business types, and Company Insights', async ({ page }) => {
  await signIn(page, 'layla'); await at(page, 'reports/sales-performance'); await page.getByTestId('sp-tab-leaders').click()
  const r = row(page, 'sp-table', one.name); await expect(r).toContainText('680.00'); await expect(r).toContainText('48.6%')
  await expect(row(page, 'sp-table', two.name)).toContainText('Not costed yet'); await expect(page.getByTestId('sp-star-margin')).not.toContainText(two.name); await expect(page.getByTestId('sp-star-margin')).not.toContainText('100')
  await pic(page, '22-leaderboard', 'sp-table')
  for (const t of ['areas', 'customers']) { await page.getByTestId(`sp-tab-${t}`).click(); await expect(page.getByTestId('sp-table')).toContainText('%'); await expect(page.getByTestId('sp-table').locator('tbody')).not.toContainText('NaN'); await pic(page, `23-${t}`, 'sp-table') }
  await at(page, 'reports/insights'); await expect(page.getByTestId('ins-margin')).toBeVisible(); await expect(page.getByTestId('ins-margin')).not.toContainText('NaN'); await pic(page, '24-insights')
})

test('delivering the goods brings the margin in', async ({ page }) => {
  await signIn(page, 'layla'); await post(page, `/sales-invoices/${late.id}/deliver`, { lines: [{ lineNo: 1, qty: 3 }] })
  await at(page, 'sales/salesman-reports'); const z = row(page, 'smr-table', two.name); await expect(z).toContainText('120.00'); await expect(z).toContainText('40.0%')
})

test('arjun (finance) sees the margin; aisha (sales) sees no margin, only that it is restricted; the others as before', async ({ page }) => {
  await signIn(page, 'arjun'); await at(page, 'sales/salesman-reports')
  await expect(row(page, 'smr-table', one.name)).toContainText('48.6%'); await pic(page, '25-arjun-salesman-reports')
  await signIn(page, 'aisha'); await at(page, 'sales/salesman-reports')
  await expect(page.getByTestId('smr-margin')).toContainText('Restricted'); await expect(page.getByTestId('smr-restricted')).toBeVisible(); await expect(page.getByTestId('smr-table').locator('thead')).not.toContainText('Margin %')
  await pic(page, '26-aisha-salesman-reports', 'smr-table')
  await at(page, 'reports/sales-performance')
  await page.waitForTimeout(800); await pic(page, '27-aisha-sales-performance')
  if (await page.getByTestId('sp-tab-leaders').count()) {
    await page.getByTestId('sp-tab-leaders').click(); await expect(page.getByTestId('sp-star-margin')).toContainText('Restricted'); await expect(page.getByTestId('sp-restricted')).toBeVisible()
    for (const t of ['leaders', 'areas', 'customers']) { await page.getByTestId(`sp-tab-${t}`).click(); await expect(page.getByTestId('sp-table').locator('thead')).not.toContainText('Margin %') }
    await page.getByTestId('sp-tab-leaders').click(); await pic(page, '27-aisha-leaderboard', 'sp-table')
  }
  for (const who of ['yousuf', 'mariam']) { await signIn(page, who); await at(page, 'sales/salesman-reports'); await page.waitForTimeout(800); await pic(page, `29-${who}`) }
})

test('Arabic', async ({ page }) => {
  await signIn(page, 'layla')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await at(page, 'sales/salesman-reports'); await expect(page.getByTestId('smr-margin')).toContainText('المحتسبة تكلفتها'); await pic(page, '28-arabic')
})
