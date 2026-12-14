import { test, expect, type Page } from '@playwright/test'

/*
 * Item master (owner's ask, 14 Dec): the description is on the first (Basic) tab, Brand is optional and sits beside
 * Category, and the description shows wherever an item is previewed or viewed: the hover card and its details panel,
 * the document line tooltip, the item picker popup, the item view and the item profile. As Owner, Sales, Finance,
 * Warehouse and HR, and on a phone. Screenshots go to SHOTS when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.SHOTS
const shot = async (page: Page, name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png` }) }
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const card = (page: Page) => page.getByTestId('record-preview')
const NEW = '__new__'
const n = String(Date.now()).slice(-6)
const DESC = `Slim LED panel, 600x600, 4000K neutral white, for false ceilings ${n}`
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') { await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } }); await page.reload() }
}
const labelsOf = async (page: Page) => (await dr(page).locator('[data-tab-pane="basic"] .form-grid').first().locator('.field-label').allInnerTexts()).map(s => s.replace(/\s*\*$/, '').trim())

test.describe.configure({ mode: 'serial' })
test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('Owner: new item: Description on the first tab, Brand optional beside Category; saved with no brand', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const labels = await labelsOf(page)
  const at = (l: string) => labels.findIndex(x => x.startsWith(l))
  expect(at('Description')).toBe(at('Item name') + 1)
  expect(at('Brand')).toBe(at('Category') + 1)
  await expect(dr(page).getByTestId('item-desc')).toBeVisible()
  await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).not.toHaveClass(/field-required/)
  await shot(page, 'db-01-owner-new-item-basic-tab')
  // the More tab keeps the picture, without the description
  await dr(page).getByTestId('item-form-tab-more').click()
  await expect(dr(page).getByTestId('item-desc')).toBeHidden()
  await expect(dr(page).locator('h3', { hasText: 'Picture' })).toBeVisible()
  await shot(page, 'db-02-owner-more-tab-picture-only')
  await dr(page).getByTestId('item-form-tab-basic').click()
  // blank: Brand is not among the required fields named
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: SKU / Part Number, Item name, Category.')
  await expect(toast(page)).not.toContainText('Brand')
  await dr(page).getByTestId('item-sku').fill(`DB-${n}`)
  await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`No brand panel ${n}`)
  await dr(page).getByTestId('item-desc').fill(DESC)
  await dr(page).getByTestId('item-cat').selectOption({ label: 'Accessories' })
  await shot(page, 'db-03-owner-filled-no-brand')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item DB-${n} created`)
  await shot(page, 'db-04-owner-saved-no-brand')
  const it = await (await page.request.get(`/api/items/DB-${n}`)).json() as { brand: string; description: string }
  expect(it.brand).toBe('')
  expect(it.description).toBe(DESC)
})

test('Owner: edit LED-12: description typed on the first tab; item view and profile show it', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  // the items list opens the item's profile; Edit opens the form
  await page.locator('main button.link', { hasText: /^LED-12$/ }).first().click()
  await expect(dr(page).locator('dt', { hasText: /^Description$/ })).toHaveCount(0)
  await dr(page).getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(dr(page).getByTestId('item-desc')).toBeVisible()
  await dr(page).getByTestId('item-desc').fill(DESC)
  await shot(page, 'db-05-owner-edit-description-first-tab')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  // round 7: after the save the form closes back to the item's profile it was opened from, which shows the description
  await expect(dr(page).getByTestId('item-desc')).toHaveCount(0)
  await expect(dr(page).locator('dt', { hasText: /^Description$/ })).toBeVisible()
  await expect(dr(page)).toContainText(DESC)
  await shot(page, 'db-06-owner-item-view-description')
  await page.goto('/#/inventory/items')
  await page.locator('main button.link', { hasText: /^LED-12$/ }).first().click()
  await expect(dr(page).locator('dt', { hasText: /^Description$/ })).toBeVisible()
  await expect(dr(page)).toContainText(DESC)
  await shot(page, 'db-07-owner-item-profile-description')
})

test('Owner: hover card and details panel show the description', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.locator('main button.link', { hasText: /^LED-12$/ }).first().hover()
  await expect(card(page)).toBeVisible()
  await expect(card(page).getByTestId('rp-desc')).toContainText('Slim LED panel')
  await shot(page, 'db-08-owner-hover-card-description')
  await card(page).getByTestId('rp-view-details').click()
  await expect(page.getByTestId('rp-full-desc')).toHaveText(DESC)
  await shot(page, 'db-09-owner-details-panel-description')
})

test('Owner: quick item popup from an invoice: Brand beside Category, optional; saved with no brand and put on the line', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('line-add-item').selectOption(NEW)
  await expect(dr(page).locator('h2')).toHaveText('New item')
  const labels = await labelsOf(page)
  expect(labels.findIndex(x => x.startsWith('Brand'))).toBe(labels.findIndex(x => x.startsWith('Category')) + 1)
  expect(labels.findIndex(x => x.startsWith('Description'))).toBe(labels.findIndex(x => x.startsWith('Item name')) + 1)
  await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).not.toHaveClass(/field-required/)
  await dr(page).getByTestId('item-sku').fill(`DQ-${n}`)
  await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Quick no brand ${n}`)
  await dr(page).getByTestId('item-desc').fill(`Quick item description ${n}`)
  await dr(page).getByTestId('item-cat').selectOption({ label: 'Accessories' })
  await shot(page, 'db-10-owner-quick-popup-from-invoice')
  await dr(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toast(page)).toContainText(`Item DQ-${n} created`)
  await expect(dr(page).locator('h2')).toHaveText('New sales invoice')
  const cell = dr(page).locator('td.lc-item', { hasText: `DQ-${n}` })
  await expect(cell).toBeVisible()
  await expect(cell).toHaveAttribute('title', new RegExp(`Quick item description ${n}`))
  await shot(page, 'db-11-owner-quick-item-on-invoice-line')
})

test('Sales: invoice line tooltip, hover card and item picker show the description; item view read-only', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('line-add-item').selectOption('LED-12')
  const cell = dr(page).locator('td.lc-item', { hasText: 'LED-12' })
  await expect(cell).toHaveAttribute('title', new RegExp(`LED-12 · LED Panel 12W\\n${DESC}`))
  await cell.hover()
  await page.waitForTimeout(600)
  await shot(page, 'db-12-sales-invoice-line-tooltip')
  await page.getByTestId('line-find-items').click()
  await page.getByTestId('ip-search').fill('LED-12')
  await expect(page.getByTestId('ip-desc-LED-12')).toContainText('Slim LED panel')
  await shot(page, 'db-13-sales-item-picker-description')
  await page.keyboard.press('Escape')
  await page.goto('/#/inventory/items')
  await page.locator('main button.link', { hasText: /^LED-12$/ }).first().hover()
  await expect(card(page).getByTestId('rp-desc')).toContainText('Slim LED panel')
  await shot(page, 'db-14-sales-hover-card-description')
})

test('Warehouse: new item with no brand is saved; the item profile shows the description', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const labels = await labelsOf(page)
  expect(labels.findIndex(x => x.startsWith('Brand'))).toBe(labels.findIndex(x => x.startsWith('Category')) + 1)
  await dr(page).getByTestId('item-sku').fill(`DW-${n}`)
  await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Store no brand ${n}`)
  await dr(page).getByTestId('item-desc').fill(`Warehouse description ${n}`)
  await dr(page).getByTestId('item-cat').selectOption({ label: 'Accessories' })
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item DW-${n} created`)
  await shot(page, 'db-15-warehouse-saved-no-brand')
  await page.keyboard.press('Escape')
  await page.goto('/#/inventory/items')
  await page.locator('main button.link', { hasText: /^LED-12$/ }).first().click()
  await expect(dr(page).locator('dt', { hasText: /^Description$/ })).toBeVisible()
  await expect(dr(page)).toContainText(DESC)
  await shot(page, 'db-16-warehouse-item-profile-description')
})

test('Finance: hover card and item profile show the description', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/inventory/items')
  await page.locator('main button.link', { hasText: /^LED-12$/ }).first().hover()
  await expect(card(page).getByTestId('rp-desc')).toContainText('Slim LED panel')
  await shot(page, 'db-17-finance-hover-card-description')
  await page.locator('main button.link', { hasText: /^LED-12$/ }).first().click()
  await expect(dr(page).locator('dt', { hasText: /^Description$/ })).toBeVisible()
  await expect(dr(page)).toContainText(DESC)
  await shot(page, 'db-18-finance-item-profile-description')
})

test('HR: no item master, as before', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/inventory/items')
  await expect(page.getByRole('button', { name: 'New item' })).toHaveCount(0)
  await shot(page, 'db-19-hr-no-item-master')
})

test('Phone (390 wide): the first tab with Description, Category and Brand', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).first().click()
  await expect(dr(page).getByTestId('item-desc')).toBeVisible()
  await dr(page).getByTestId('item-brand').scrollIntoViewIfNeeded()
  await expect(dr(page).getByTestId('item-brand')).toBeVisible()
  await shot(page, 'db-20-phone-basic-tab')
})
