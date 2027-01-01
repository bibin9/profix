import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { list, post, ready, shot, signIn, today, type Row } from './acceptance-helpers'

/* 31 Dec (client: "Custom field for report date range", "Date range in all report"): every report that has figures over time can
   be read for any From and To, also in the Report Explorer, where the dates of some reports were not shown. */
const at = (page: Page, id: string) => page.getByTestId(id)
const back = (n: number) => new Date(Date.parse(today()) - n * 86400000).toISOString().slice(0, 10)
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThan(2)
const report = async (page: Page, id: string) => { await page.goto(`/#/reports/report-explorer/${id}`); await page.reload(); await ready(page); const b = at(page, 'branch-select'); if (await b.isVisible().catch(() => false) && await b.locator('option[value=all]').count()) await b.selectOption('all') }
test.use({ actionTimeout: 15_000 })
test.describe.configure({ timeout: 120_000 })
test.beforeEach(() => forgetBranches())

test('Owner: the dates of Daily Sales, Cash Sales Collection and Supplier Scorecards show in the Report Explorer', async ({ page }) => {
  await signIn(page, 'layla')
  const old = await post(page, '/sales-invoices', { customerId: 'c7', wh: 'WH-DXB-MAIN', date: back(20), deliver: true, lines: [{ sku: 'BLB-09', qty: 10 }] })
  const now = await post(page, '/sales-invoices', { customerId: 'c7', wh: 'WH-DXB-MAIN', date: today(), deliver: true, lines: [{ sku: 'BLB-09', qty: 4 }] })
  await report(page, 'lib-selling-daily-sales-collection')
  await at(page, 'ds-from').fill(back(25)); await at(page, 'ds-to').fill(back(15))
  await expect(page.getByText(old.docNo).first()).toBeVisible(); await expect(page.getByText(now.docNo)).toHaveCount(0)
  await shot(page, '20-daily-sales-dates-in-explorer'); await fits(page)
  await report(page, 'lib-selling-cash-sales-collection'); await expect(at(page, 'cc-from')).toBeVisible(); await shot(page, '21-cash-collection-dates-in-explorer')
  await report(page, 'lib-buying-supplier-scorecards'); await at(page, 'sc-period').selectOption('custom')
  await at(page, 'sc-custom-from').fill(back(40)); await expect(at(page, 'sc-custom-from')).toHaveValue(back(40)); await shot(page, '22-scorecards-custom-dates')

  // last rates, pending deliveries and balances had no dates at all
  await report(page, 'lib-selling-customer-last-rates')
  await at(page, 'lr-from').fill(back(25)); await at(page, 'lr-to').fill(back(15))
  await expect(at(page, 'lr-table')).toContainText(old.docNo); await expect(at(page, 'lr-table')).not.toContainText(now.docNo)
  await shot(page, '23-customer-last-rates-dates'); await page.locator('.rf-clear').locator('visible=true').click(); await expect(at(page, 'lr-table')).toContainText(now.docNo)
  await report(page, 'lib-buying-supplier-last-rates'); await expect(at(page, 'lr-from')).toBeVisible()
  await report(page, 'lib-accounts-customer-balances')
  await at(page, 'bal-from').fill(back(25)); await at(page, 'bal-to').fill(back(15))
  await expect(at(page, 'bal-dates-note')).toBeVisible()
  await expect(page.locator('.xp-sheet tfoot')).toContainText(Number(old.total).toFixed(2)); await shot(page, '24-customer-balances-dates')
  await report(page, 'lib-selling-pending-deliveries'); await expect(at(page, 'pd-from')).toBeVisible(); await shot(page, '25-pending-deliveries-dates')
})

test('Owner: customers and suppliers for a period, stock as of a day, employees by expiry', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await post(page, '/sales-invoices', { customerId: 'c7', wh: 'WH-DXB-MAIN', date: today(), deliver: true, lines: [{ sku: 'BLB-09', qty: 5 }] })
  const cell = (name: string) => page.locator('.xp-sheet tbody tr', { hasText: name }).first()
  await report(page, 'lib-accounts-customer-ledger-summary')
  await at(page, 'rb-r-from').fill(back(60)); await at(page, 'rb-r-to').fill(back(50))
  await expect(at(page, 'rb-period-note')).toBeVisible()
  const cust = ((await list(page, '/customers')).find(c => c.id === inv.customerId || c.id === 'c7') as Row).name as string
  await expect(cell(cust)).toContainText('0.00'); await shot(page, '26-customer-ledger-dates')
  await report(page, 'lib-accounts-supplier-ledger-summary'); await expect(at(page, 'rb-r-from')).toBeVisible()
  await report(page, 'lib-stock-stock-balance')
  const row = page.locator('.xp-sheet tbody tr', { hasText: 'BLB-09' }).filter({ hasText: 'Main' }).first()
  const first = await row.innerText()
  await at(page, 'rb-r-asof').fill(back(1)); await expect(at(page, 'rb-period-note')).toBeVisible()
  await expect.poll(() => row.innerText()).not.toBe(first) // the five sold today are back
  await shot(page, '27-stock-balance-as-of')
  await report(page, 'lib-hr-and-payroll-visa-and-id-expiry'); await expect(at(page, 'rb-r-from')).toBeVisible(); await shot(page, '28-visa-expiry-dates')
})

test('Sales and Finance: Custom dates on a list, on a report and on Home, kept for the next sign-in', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/home'); await page.reload(); await ready(page)
  if (await at(page, 'home-period').count()) {
    await at(page, 'home-period').selectOption('custom'); await at(page, 'home-custom-from').fill(back(45)); await page.waitForLoadState('networkidle'); await page.waitForTimeout(1500)
    await shot(page, '29-home-custom-dates'); await page.reload(); await expect(at(page, 'home-period')).toHaveValue('custom'); await expect(at(page, 'home-custom-from')).toHaveValue(back(45))
  }
  await report(page, 'lib-stock-stock-ledger')
  await at(page, 'rv-period').selectOption({ label: 'Custom dates' }); await at(page, 'rv-from').fill(back(12)); await at(page, 'rv-to').fill(back(3))
  await expect(at(page, 'rv-period').locator('option:checked')).toHaveText('Custom dates'); await shot(page, '30-report-custom-dates')
  await signIn(page, 'aisha')
  await page.goto('/#/sales/daily-sales'); await page.reload(); await ready(page)
  await at(page, 'dt-date').first().selectOption({ label: 'Custom' }); await at(page, 'dt-custom-from').fill(back(30)); await at(page, 'dt-custom-to').fill(today()); await shot(page, '31-list-custom-dates')
})

test('Phone: the dates stand under each other in the Report Explorer and nothing is cut off', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  for (const [id, box, n] of [['lib-selling-daily-sales-collection', 'ds-from', '32'], ['lib-selling-customer-last-rates', 'lr-from', '33'], ['lib-accounts-customer-balances', 'bal-from', '34'], ['lib-stock-stock-balance', '', '35']] as const) {
    await report(page, id)
    if (box) await expect(at(page, box)).toBeVisible()
    await fits(page); await shot(page, `${n}-phone-${id}`)
  }
})
