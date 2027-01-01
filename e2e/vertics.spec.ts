import { test, expect, type Page } from '@playwright/test'

// the Report Builder opens step by step since 20 Dec; these checks drive the drag-and-drop layout, so they open that one
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { localStorage.setItem('profix.builder.view', 'design') } catch { /* ignore */ } }) })
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })

test('Sales Reports: pick a report, Summary and Detailed, filter, export to Excel', async ({ page }, info) => {
  await page.goto('/#/reports/sales-reports')
  await expect(page.getByRole('heading', { name: 'Sales Reports', level: 1 })).toBeVisible()
  await page.getByTestId('sr-from').fill('')
  await page.getByTestId('sr-salesman-item').check()
  const table = page.getByTestId('sr-table')
  await page.getByTestId('gr-show').selectOption('sum') // a report opens by line since 1 Jan
  await expect(table.locator('tbody tr.row-hl').first()).toContainText('total')
  await shot(page, `190-sales-reports-summary-${info.project.name}`)
  await page.getByTestId('gr-show').selectOption('line') // since 1 Jan Summary and Detailed are in the Show box
  await expect(table.locator('tbody tr').first()).toContainText('Salesman:')
  await page.getByTestId('sr-code').selectOption('POS')
  await expect(page.getByTestId('sr-count')).toContainText('line')
  await shot(page, `191-sales-reports-detailed-${info.project.name}`)
  const dl = page.waitForEvent('download')
  await page.getByTestId('share-export').click()
  await page.getByTestId('share-export-excel').click()
  expect((await dl).suggestedFilename()).toMatch(/^Salesman-Item-Wise-.*\.xlsx$/)
  // month wise with trend
  await page.getByTestId('sr-trend').check()
  await expect(table.locator('thead')).toContainText('Change on last month')
  await page.getByTestId('sr-month-1').uncheck()
  await shot(page, `192-customer-sales-trend-${info.project.name}`)
})

test('Report builder: two group levels, footer sums and month-wise pivot', async ({ page }) => {
  await page.goto('/#/reports/report-hub')
  await page.getByTestId('hub-search').fill('Customer + Item')
  await page.getByTestId('hub-panel').getByTestId('hub-lib-selling-customer-item-wise').click()
  await page.getByTestId('rb-steps-open').click() // 29 Dec: a library report opens on its figures; Steps changes it
  await expect(page.getByTestId('rb-levels')).toBeVisible()
  await expect(page.getByTestId('rb-table').locator('thead')).toContainText('Item')
  await page.getByTestId('rb-values-remove-qty').click()
  await expect(page.getByTestId('rb-table').locator('thead')).not.toContainText('Qty')
  await page.getByTestId('rb-pivot').check()
  await page.getByTestId('rb-pivot-by').selectOption('brand')
  await page.getByTestId('rb-trend').check()
  await expect(page.getByTestId('rb-table').locator('thead')).toContainText('Monthly average')
})

test('Masters are grouped as Accounts, Inventory, HR & Payroll and CRM, opening in place; Reports have seven areas with their main reports first and More in this area for the rest', async ({ page }, info) => {
  await page.goto('/#/masters')
  await page.getByTestId('topnav-masters').click()
  const menu = page.locator('.tn-menu')
  for (const g of ['Accounts', 'Inventory', 'HR & Payroll', 'CRM']) await expect(menu.getByRole('button', { name: new RegExp(`^${g}( \\d+)?$`) })).toBeVisible() // a group shows its count ("Accounts 7")
  await expect(menu.getByRole('button', { name: 'Customers', exact: true })).toHaveCount(0)
  // a group opens in place, in the menu, without leaving the page
  await menu.getByRole('button', { name: /^Inventory( \d+)?$/ }).click()
  await expect(menu.getByRole('button', { name: 'Items', exact: true })).toBeVisible()
  await expect(page.getByTestId('masters-home')).toBeVisible()
  await menu.getByRole('button', { name: 'Items', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Items', level: 1 })).toBeVisible()
  // the group page is still there from All Masters
  await page.goto('/#/masters/inventory')
  await expect(page.getByRole('heading', { name: 'Inventory masters', level: 1 })).toBeVisible()
  await expect(page.getByTestId('ms-items')).toBeVisible()
  await expect(page.getByTestId('ms-customers')).toHaveCount(0)
  // reports (UAT review 11 Dec): a Start here row of three dashboards, then seven areas; each lists its main reports, then More in this area
  await page.getByTestId('topnav-insights').click()
  await expect(page.getByTestId('rmenu-start').getByRole('button')).toHaveCount(3)
  await expect(page.locator('.tn-menu [data-testid^="rarea-"]')).toHaveCount(7)
  const rows = page.locator('.tn-menu .tn-grid .tn-page')
  await expect(rows.first()).toContainText('Sales Reports') // the three main reports lead Overview (1 Jan)
  await expect(page.locator('.tn-menu .tn-grid')).toContainText('Report Library')
  await shot(page, `193-reports-menu-${info.project.name}`)
  await page.getByTestId('rarea-sales').click()
  await expect(page.getByTestId('rmore-sales')).toBeVisible()
  await page.locator('.tn-menu').getByRole('button', { name: 'All sales reports', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'All sales reports', level: 1 })).toBeVisible()
  await expect(page.locator('[data-testid^="rg-open-"]')).toHaveCount(6)
  await page.getByTestId('rg-more').click()
  expect(await page.locator('[data-testid^="rg-open-"]').count()).toBeGreaterThan(20)
  await shot(page, `194-sales-reports-group-${info.project.name}`)
})

test('Report builder: drag fields into rows and values, average instead of sum, save it for me only', async ({ page }, info) => {
  await page.goto('/#/reports/report-hub')
  await page.getByTestId('lib-builder').click()
  await page.getByTestId('rb-source').selectOption('sales-items')
  // drag Customer into Rows and Amount into Values
  await page.getByTestId('rb-field-search').fill('Customer')
  await page.locator('.rb-field').filter({ has: page.getByTestId('rb-col-customer') }).dragTo(page.getByTestId('rb-levels'))
  await expect(page.getByTestId('rb-rows-chip-customer')).toBeVisible()
  await page.getByTestId('rb-field-search').fill('Gross')
  await page.locator('.rb-field').filter({ has: page.getByTestId('rb-col-margin') }).dragTo(page.getByTestId('rb-footer'))
  await expect(page.getByTestId('rb-values-chip-margin')).toBeVisible()
  await expect(page.getByTestId('rb-count')).toContainText('groups')
  // a second level by dragging, then a field to sort by
  await page.getByTestId('rb-field-search').fill('Item')
  await page.locator('.rb-field').filter({ has: page.getByTestId('rb-col-item') }).dragTo(page.getByTestId('rb-levels'))
  await expect(page.getByTestId('rb-rows-chip-item')).toBeVisible()
  await page.getByTestId('rb-field-search').fill('Amount')
  await page.locator('.rb-field').filter({ has: page.getByTestId('rb-col-amount') }).dragTo(page.getByTestId('rb-zone-sort'))
  await expect(page.getByTestId('rb-sort-chip-amount')).toBeVisible()
  // average instead of sum
  await page.getByTestId('rb-agg-amount').selectOption('avg')
  await expect(page.getByTestId('rb-table').locator('thead')).toContainText('Amount (average)')
  // a filter by dropping a field
  await page.getByTestId('rb-field-search').fill('Brand')
  await page.locator('.rb-field').filter({ has: page.getByTestId('rb-col-brand') }).dragTo(page.getByTestId('rb-zone-filters'))
  await expect(page.getByTestId('rb-cond-field-0')).toHaveValue('brand')
  await page.getByTestId('rb-cond-field-0').locator('xpath=..').getByRole('button', { name: 'Remove filter' }).click()
  await shot(page, `195-builder-drag-drop-${info.project.name}`)
  await page.getByTestId('rb-save').click()
  await page.getByTestId('rb-name').fill('My customer margins')
  await page.getByTestId('rb-vis-private').check()
  await page.getByTestId('rb-save-confirm').click()
  await page.goto('/#/reports/report-hub')
  await expect(page.getByTestId('hub-private-My customer margins')).toBeVisible()
  // another user does not see it
  await page.getByTestId('user-menu').click()
  await page.getByTestId('as-sales').click()
  await page.goto('/#/reports/report-hub')
  await expect(page.getByTestId('report-hub')).toBeVisible()
  await expect(page.getByTestId('hub-saved-My customer margins')).toHaveCount(0)
})
