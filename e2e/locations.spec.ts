import { test, expect, type Page } from '@playwright/test'

// Deactivating, reactivating and deleting branches and warehouses on Branches & Warehouses.
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const as = (page: Page, user: string) => page.addInitScript(u => { try { sessionStorage.setItem('qanat.auth', u) } catch { /* ignore */ } }, user)
const open = async (page: Page) => { await page.goto('/#/branches/locations'); await expect(page.getByRole('heading', { name: 'Branches & Warehouses' })).toBeVisible() }
const whOptions = (page: Page) => page.locator('.drawer select').first().locator('option').allTextContents()

test('owner: a warehouse with stock lists what blocks it, and has no Delete', async ({ page }, info) => {
  test.skip(info.project.name !== '1440x900')
  await as(page, 'u1'); await open(page)
  await expect(page.getByTestId('wh-deactivate-SHJ')).toBeVisible()
  await expect(page.getByTestId('wh-delete-SHJ')).toHaveCount(0)
  await shot(page, 'loc-01-owner-page')
  await page.getByTestId('wh-deactivate-SHJ').click()
  await expect(page.getByTestId('loc-blockers')).toContainText('Stock on hand')
  await expect(page.getByTestId('loc-confirm')).toHaveCount(0)
  await shot(page, 'loc-02-warehouse-blocked-by-stock')
})

test('owner: a branch lists its active warehouses and only-here users as blockers', async ({ page }, info) => {
  test.skip(info.project.name !== '1440x900')
  await as(page, 'u1'); await open(page)
  await page.getByTestId('br-deactivate-SHJ').click()
  await expect(page.getByTestId('loc-blockers')).toContainText('Sharjah Branch Warehouse is still active')
  await expect(page.getByTestId('loc-blockers')).toContainText('Yousuf Rahman works only in this branch')
  await expect(page.getByTestId('loc-confirm')).toHaveCount(0)
  await shot(page, 'loc-03-branch-blocked')
})

test('owner: new warehouse, deactivate, hidden from new documents, reactivate, delete', async ({ page }, info) => {
  test.skip(info.project.name !== '1440x900')
  await as(page, 'u1'); await open(page)
  await page.getByRole('button', { name: 'New warehouse' }).click()
  const dr = page.locator('.drawer').last()
  await dr.locator('input').nth(0).fill('DXB-SPARE')
  await dr.locator('input').nth(1).fill('Dubai Spare Store')
  await dr.getByRole('button', { name: 'Create warehouse' }).click()
  await expect(page.getByTestId('wh-row-DXB-SPARE')).toBeVisible()
  await expect(page.getByTestId('wh-delete-DXB-SPARE')).toBeVisible()
  await shot(page, 'loc-04-new-warehouse-delete-offered')

  await page.getByTestId('wh-deactivate-DXB-SPARE').click()
  await expect(page.getByTestId('loc-blockers')).toHaveCount(0)
  await shot(page, 'loc-05-deactivate-confirm')
  await page.getByTestId('loc-confirm').click()
  const row = page.getByTestId('wh-row-DXB-SPARE')
  await expect(row).toContainText('Inactive')
  await expect(page.getByTestId('wh-deactivate-DXB-SPARE')).toHaveCount(0)
  await expect(page.getByTestId('wh-reactivate-DXB-SPARE')).toBeVisible()
  await shot(page, 'loc-06-warehouse-inactive')

  // not offered on a new purchase order or transfer, still in the top-bar filter marked inactive
  await page.goto('/#/procurement/orders')
  await page.evaluate(() => { location.hash = '#/procurement/orders' })
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await expect(page.locator('.drawer').last()).toBeVisible()
  const poWh = await page.locator('.drawer').last().locator('select').filter({ has: page.locator('option', { hasText: 'Dubai Main Warehouse' }) }).first().locator('option').allTextContents()
  expect(poWh).toContain('Dubai Main Warehouse')
  expect(poWh).not.toContain('Dubai Spare Store')
  await shot(page, 'loc-07-po-dropdown-no-inactive')
  await expect(page.getByTestId('warehouse-select').locator('option', { hasText: 'Dubai Spare Store (inactive)' })).toHaveCount(1)

  await open(page)
  await page.getByTestId('wh-reactivate-DXB-SPARE').click()
  await expect(page.getByTestId('wh-row-DXB-SPARE')).not.toContainText('Inactive')
  await expect(page.getByTestId('wh-deactivate-DXB-SPARE')).toBeVisible()
  await page.getByTestId('wh-delete-DXB-SPARE').click()
  await shot(page, 'loc-08-delete-confirm')
  await page.getByTestId('loc-confirm').click()
  await expect(page.getByTestId('wh-row-DXB-SPARE')).toHaveCount(0)
  await shot(page, 'loc-09-deleted')
})

test('finance and warehouse roles see the page without any of the buttons', async ({ page }, info) => {
  test.skip(info.project.name !== '1440x900')
  await as(page, 'u1'); await page.goto('/')
  for (const name of ['finance', 'warehouse'] as const) {
    await page.getByTestId('user-menu').click(); await page.getByTestId('as-' + name).click()
    await open(page)
    await expect(page.locator('[data-testid^="wh-deactivate-"]')).toHaveCount(0)
    await expect(page.locator('[data-testid^="br-deactivate-"]')).toHaveCount(0)
    await expect(page.locator('[data-testid^="wh-delete-"]')).toHaveCount(0)
    await shot(page, `loc-10-${name}-no-buttons`)
  }
})

test('sales role cannot open the page', async ({ page }, info) => {
  test.skip(info.project.name !== '1440x900')
  await as(page, 'u1'); await page.goto('/')
  await page.getByTestId('user-menu').click(); await page.getByTestId('as-sales').click()
  await page.goto('/#/branches/locations')
  await expect(page.getByRole('heading', { name: 'Branches & Warehouses' })).toHaveCount(0)
  await expect(page.locator('[data-testid^="wh-deactivate-"]')).toHaveCount(0)
  await shot(page, 'loc-11-sales-refused')
})
void whOptions
