import { test, expect, type Page } from '@playwright/test'
import { midMonth } from './mid-month'

test.beforeEach(midMonth)

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })

test('Sales Performance: targets, leaderboard, regions, customer types and customer base', async ({ page }, info) => {
  await page.goto('/#/reports/sales-performance')
  await expect(page.getByRole('heading', { name: 'Sales Performance', level: 1 })).toBeVisible()
  // targets: change one, copy forward
  await expect(page.getByTestId('sp-table').locator('tbody tr').first()).toBeVisible()
  await expect(page.getByTestId('sp-target-grid')).toContainText('Team')
  await shot(page, `230-sales-targets-${info.project.name}`)
  // leaderboard
  await page.getByTestId('sp-tab-leaders').click()
  await expect(page.getByTestId('sp-star-top')).not.toContainText('—')
  await expect(page.getByTestId('sp-table').locator('thead')).toContainText('New customers')
  await shot(page, `231-salesman-leaderboard-${info.project.name}`)
  // regions and areas with the top salesman in each
  await page.getByTestId('sp-tab-areas').click()
  await expect(page.getByTestId('sp-area-leaders')).toContainText('Dubai')
  await expect(page.getByTestId('sp-area-matrix')).toBeVisible()
  await page.getByTestId('sp-period').selectOption('90')
  await shot(page, `232-sales-by-region-${info.project.name}`)
  await page.getByTestId('sp-level-area').click()
  await expect(page.getByTestId('sp-table')).toContainText('Mussafah, Abu Dhabi')
  // customer types and what they buy
  await page.getByTestId('sp-tab-customers').click()
  await expect(page.getByTestId('sp-bt-top')).not.toContainText('—')
  await expect(page.getByTestId('sp-table')).toContainText('Contractor')
  await expect(page.getByTestId('sp-type-matrix')).toContainText('Lighting')
  await shot(page, `233-sales-by-business-type-${info.project.name}`)
  await page.getByTestId('sp-mcol-item').click()
  await expect(page.getByTestId('sp-type-matrix')).toContainText('All other')
  await page.getByTestId('sp-dim').selectOption('customerType')
  await expect(page.getByTestId('sp-table')).toContainText('Key account')
  // customer base: new and slipping customers
  await page.getByTestId('sp-tab-base').click()
  await page.getByTestId('sp-period').selectOption('30')
  await page.getByTestId('sp-base-slipping').click()
  await expect(page.getByTestId('sp-table').locator('tbody tr').first()).toContainText('Slipping')
  await page.getByTestId('sp-status-all').click()
  await shot(page, `234-customer-base-${info.project.name}`)
  // change a target, copy a month forward
  await page.getByTestId('sp-tab-targets').click()
  const cell = page.getByTestId('sp-target-grid').locator('input[type=number]').nth(6)
  await cell.fill('400000'); await cell.press('Enter')
  await expect(page.getByTestId('sp-target-grid').locator('input[type=number]').nth(6)).toHaveValue('400000')
  await page.getByTestId('sp-copy').click()
  await expect(page.locator('.toast').last()).toContainText('Copied')
  // open it in the report builder
  await page.getByTestId('sp-tab-areas').click()
  await page.getByTestId('sp-builder').click()
  await expect(page).toHaveURL(/reports\/builder/)
  await expect(page.getByTestId('rb-table')).toContainText('Customer area')
})

test('Sales Reports lists the target, region and customer type reports', async ({ page }) => {
  await page.goto('/#/reports/sales-reports')
  await page.getByTestId('sr-target').check()
  await expect(page.getByTestId('sr-table')).toContainText('Salesman:')
  await page.getByTestId('sr-region-salesman').check(); await page.getByTestId('gr-show').selectOption('sum') // by line first (1 Jan)
  await expect(page.getByTestId('sr-table')).toContainText('Northern Emirates')
  await page.getByTestId('sr-customer-type-category').check(); await page.getByTestId('gr-show').selectOption('sum')
  await expect(page.getByTestId('sr-table')).toContainText('Key account')
})
