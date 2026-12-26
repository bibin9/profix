import { test, expect, type Page } from '@playwright/test'

/* BRD v1.3 BR-84 to BR-88 (client's list, 15 Dec), replacing the item form in tabs (13 Dec): the item form is one page of
   headed segments in this order: Item information (Part Number, Item Name with the description under it, Barcode, Brand,
   Category, Picture), Unit & Pack (stock unit, packs, UQC), Opening stock, then Tracking and More. A short jump bar stays at
   the top; its buttons keep the old tab test ids. Brand (owner's choice, 22 Dec; it was required on a new stock item) and
   Category are optional for every item. As Owner, Warehouse (Sharjah), Finance and Sales. Screenshots go to
   SHOTS_DIR. */
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/item-one-page'
const n = String(Date.now()).slice(-5)
const NEW = '__new__'
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const shot = async (page: Page, name: string, full = false) => { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }) }
const jump = (page: Page, k: string) => dr(page).getByTestId(`item-form-tab-${k}`)
const segs = async (page: Page) => dr(page).locator('[data-testid^="item-form-tab-"]').evaluateAll(bs => bs.map(b => b.getAttribute('data-tab-for')))
const segOrder = async (page: Page) => dr(page).locator('section.form-seg').evaluateAll(ss => ss.map(s => s.getAttribute('data-seg')))
const field = (page: Page, label: string) => dr(page).locator('.field', { hasText: label }).locator('input').first()
/** The labels of the first segment's first grid, in page order. */
const firstLabels = async (page: Page) => (await dr(page).locator('[data-seg="basic"] .form-grid').first().locator('.field-label').allInnerTexts()).map(s => s.replace(/\s*\*$/, '').trim())
const newItem = async (page: Page) => {
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  await expect(dr(page).getByTestId('item-sku')).toBeVisible()
}
const pickBrand = async (page: Page) => {
  const b = dr(page).getByTestId('item-brand')
  const bv = await b.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).find(v => v && v !== '__new__'))
  if (bv) await b.selectOption(bv)
  else {
    await b.selectOption(NEW)
    await page.getByTestId('item-brand-new-name').fill(`Page Brand ${n}`)
    await page.getByTestId('item-brand-new-save').click()
    await expect(b.locator('option:checked')).toHaveText(`Page Brand ${n}`)
  }
}
const basics = async (page: Page, sku: string, o: { brand?: boolean } = {}) => {
  await dr(page).getByTestId('item-sku').fill(sku)
  await field(page, 'Item name').fill(`One page ${sku}`)
  if (o.brand !== false) await pickBrand(page)
  await field(page, 'Standard cost').fill('10')
  await field(page, 'List price').fill('15')
}

test.describe.configure({ mode: 'serial' })
test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('BR-85/86/87: a new stock item is one page: segments and first-segment fields in the client\'s order', async ({ page }) => {
  await signIn(page, 'layla')
  await newItem(page)
  expect(await segs(page)).toEqual(['basic', 'units', 'opening', 'tracking', 'ledgers', 'more'])
  expect(await segOrder(page)).toEqual(['basic', 'units', 'opening', 'tracking', 'ledgers', 'more'])
  await expect(dr(page).getByTestId('form-jump')).toContainText('Item information')
  await expect(dr(page).getByTestId('form-jump')).toContainText('Unit & Pack')
  expect(await firstLabels(page)).toEqual(['SKU / Part Number', 'Item name', 'Description', 'Barcode (optional)', 'Brand', 'Category', 'Picture'])
  // every segment is on the page at once: no tabs to open
  for (const id of ['item-sku', 'item-uom', 'item-uqc', 'iu-add', 'item-os-total', 'item-batch', 'item-bin', 'item-part']) await expect(dr(page).getByTestId(id)).toBeAttached()
  await expect(dr(page).getByTestId('item-tabs')).toHaveCount(0)
  await shot(page, 'c01-new-item-first-segment')
  await shot(page, 'c02-new-item-whole-page', true)
})

test('Brand and Category are optional: a stock item saves without them, and a brand can be added later', async ({ page }) => {
  await signIn(page, 'layla')
  await newItem(page)
  for (const l of ['Brand', 'Category']) await expect(dr(page).locator('.field', { hasText: l }).first()).not.toHaveClass(/field-required/)
  await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).toContainText('Optional. From the Brands list')
  await basics(page, `PG-A-${n}`, { brand: false })
  await expect(dr(page).getByTestId('item-brand')).toHaveValue('')
  await expect(dr(page).getByTestId('item-cat')).toHaveValue('')
  await shot(page, 'c03-new-item-no-brand-filled')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item PG-A-${n} created`)
  type It = { brand: string; catId: string | null }
  const it = await (await page.request.get(`/api/items/PG-A-${n}`)).json() as It
  expect(it.brand).toBe('')
  expect(it.catId ?? null).toBeNull()
  await shot(page, 'c04-saved-without-brand-or-category')
  // a brand is picked on it later
  await page.goto('/#/inventory/items')
  await page.getByRole('textbox', { name: 'Filter Items' }).fill(`PG-A-${n}`)
  await page.getByRole('button', { name: `Open PG-A-${n}`, exact: true }).first().click()
  await dr(page).getByRole('button', { name: 'Edit item' }).first().click()
  await pickBrand(page)
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  expect((await (await page.request.get(`/api/items/PG-A-${n}`)).json() as It).brand).not.toBe('')
})

test('BR-86/88: Unit & Pack shows the UQC of the stock unit and each pack; a change is saved on the Unit master', async ({ page }) => {
  await signIn(page, 'layla')
  const before = (await (await page.request.get('/api/uoms')).json() as { code: string; uqc: string }[]).find(u => u.code === 'BOX')?.uqc ?? ''
  await newItem(page)
  await basics(page, `PG-U-${n}`)
  await jump(page, 'units').click()
  await expect(dr(page).locator('[data-seg="units"]')).toBeInViewport()
  await dr(page).getByTestId('iu-add').click()
  await dr(page).getByTestId('iu-uom-0').selectOption('BOX')
  await dr(page).getByTestId('iu-factor-0').fill('12')
  await expect(dr(page).getByTestId('iu-uqc-0')).toHaveValue(before)
  await dr(page).getByTestId('iu-uqc-0').fill(`BX${n.slice(-2)}`)
  await expect(dr(page).getByTestId('item-uqc-note')).toContainText('Saving changes the UQC of BOX in Units of Measure')
  await expect(jump(page, 'units')).toContainText('· 1')
  await shot(page, 'c05-unit-and-pack-uqc')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item PG-U-${n} created`)
  const box = (await (await page.request.get('/api/uoms')).json() as { code: string; uqc: string }[]).find(u => u.code === 'BOX')
  expect(box?.uqc).toBe(`BX${n.slice(-2)}`)
  // Units of Measure shows it
  await page.goto('/#/inventory/units')
  await expect(page.getByTestId('unit-list')).toContainText(`BX${n.slice(-2)}`)
  await shot(page, 'c06-unit-master-shows-uqc')
  // put the UQC back for the scripts after this one
  expect((await page.request.put('/api/uoms/BOX', { data: { uqc: before } })).status()).toBe(200)
})

test('BR-87: Opening stock comes after Unit & Pack; a missing rate brings it into view', async ({ page }) => {
  await signIn(page, 'layla')
  await newItem(page)
  await basics(page, `PG-O-${n}`)
  await dr(page).getByTestId('item-os-total').fill('40')
  await dr(page).getByTestId('item-os-split').click()
  const inputs = page.getByTestId('os-split').locator('input')
  await inputs.nth(0).fill('25')
  await inputs.nth(1).fill('15')
  await page.getByTestId('os-split-ok').click()
  await expect(jump(page, 'opening')).toContainText('40 PCS')
  await jump(page, 'basic').click()
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Enter the opening rate')
  await expect(dr(page).locator('[data-seg="opening"]')).toBeInViewport()
  await shot(page, 'c07-opening-rate-missing-scrolls-to-opening')
  await dr(page).getByTestId('item-os-rate-0').fill('10')
  await dr(page).getByTestId('item-os-rate-1').fill('10')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item PG-O-${n} created. Opening stock of 40 PCS posted.`)
})

test('BR-84: a service and a non-stock item save with no brand; they show no Opening stock or Tracking', async ({ page }) => {
  await signIn(page, 'layla')
  for (const kind of ['service', 'nonstock'] as const) {
    await newItem(page)
    await dr(page).getByTestId('item-kind').selectOption(kind)
    expect(await segs(page)).toEqual(['basic', 'units', 'ledgers', 'more'])
    await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).not.toHaveClass(/field-required/)
    await basics(page, `PG-${kind === 'service' ? 'S' : 'N'}-${n}`, { brand: false })
    if (kind === 'service') await shot(page, 'c08-service-brand-optional')
    await dr(page).getByTestId('item-save').click()
    await expect(toast(page)).toContainText(`Item PG-${kind === 'service' ? 'S' : 'N'}-${n} created`)
  }
})

test('an item with no brand opens and saves; the form says how to find such items', async ({ page }) => {
  await signIn(page, 'layla')
  // an item with no brand
  const sku = `PG-OLD-${n}`
  expect((await page.request.post('/api/items', { data: { sku, name: `Old item ${n}`, uom: 'PCS', kind: 'nonstock' } })).status()).toBe(200)
  const it = await (await page.request.get(`/api/items/${sku}`)).json()
  expect((await page.request.put(`/api/items/${sku}`, { data: { name: it.name, uom: 'PCS', kind: 'stock', version: it.version } })).status()).toBe(200)
  await page.goto('/#/inventory/items')
  await page.getByRole('textbox', { name: 'Filter Items' }).fill(sku)
  await page.getByRole('button', { name: `Open ${sku}`, exact: true }).first().click()
  await dr(page).getByRole('button', { name: 'Edit item' }).first().click()
  await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).not.toHaveClass(/field-required/)
  await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).toContainText('No brand yet')
  expect(await segs(page)).toEqual(['basic', 'units', 'opening', 'tracking', 'ledgers', 'more'])
  await shot(page, 'c09-old-item-no-brand-edit')
  await field(page, 'List price').fill('22')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
})

test('a product family saves with no brand and no category, and so do its variants', async ({ page }) => {
  await signIn(page, 'layla')
  await newItem(page)
  await dr(page).getByTestId('item-mode-variants').check()
  await expect(dr(page).getByTestId('form-jump')).toHaveCount(0)
  for (const l of ['Brand', 'Category']) await expect(dr(page).locator('.field', { hasText: l }).first()).not.toHaveClass(/field-required/)
  await dr(page).getByTestId('item-sku').fill(`PG-F-${n}`)
  await field(page, 'Item name').fill(`Family ${n}`)
  await field(page, 'Standard cost').fill('10')
  await field(page, 'List price').fill('15')
  if (!await dr(page).getByTestId('axis-own-name-0').isVisible()) await dr(page).getByTestId('axis-add').click()
  await dr(page).getByTestId('axis-own-name-0').fill('Shade')
  await dr(page).getByTestId('axis-own-values-0').fill('Red, Blue')
  await dr(page).getByTestId('axis-own-values-0').blur()
  await expect(dr(page).getByTestId('variant-preview').locator('tbody tr')).toHaveCount(2)
  await shot(page, 'c10-family-brand-optional')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Family PG-F-${n} created with 2 variants`)
  const fam = await (await page.request.get(`/api/item-templates/PG-F-${n}`)).json() as { variants: { sku: string }[] }
  expect(fam.variants).toHaveLength(2)
  for (const v of fam.variants) expect((await (await page.request.get(`/api/items/${v.sku}`)).json() as { brand: string }).brand).toBe('')
})

test('BR-85: quick + New item from a purchase order: same order, Brand optional, picture, and the item goes on the line', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('line-add-item').selectOption(NEW)
  // from a document the full one-page form opens first (as the tabs did); Required fields only gives the short popup
  await expect(dr(page).getByTestId('form-jump')).toBeVisible()
  expect(await firstLabels(page)).toEqual(['SKU / Part Number', 'Item name', 'Description', 'Barcode (optional)', 'Brand', 'Category', 'Picture'])
  await dr(page).getByTestId('quick-less').click()
  await expect(dr(page).getByTestId('quick-item')).toBeVisible()
  const labels = (await dr(page).getByTestId('quick-item').locator('.field-label').allInnerTexts()).map(s => s.replace(/\s*\*$/, '').trim())
  expect(labels.slice(0, 6)).toEqual(['SKU / Part Number', 'Item name', 'Barcode (optional)', 'Brand', 'Category', 'Picture'])
  await expect(dr(page).getByTestId('item-picture')).toBeVisible()
  await dr(page).getByTestId('item-sku').fill(`PG-Q-${n}`)
  await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Quick ${n}`)
  await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).not.toHaveClass(/field-required/)
  await shot(page, 'c11-quick-popup-brand-optional')
  // More details opens the one-page form and keeps what was typed
  await dr(page).getByTestId('quick-more').click()
  await expect(dr(page).getByTestId('form-jump')).toBeVisible()
  await expect(dr(page).getByTestId('item-sku')).toHaveValue(`PG-Q-${n}`)
  await shot(page, 'c12-quick-more-details-one-page')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item PG-Q-${n} created`)
  await expect(dr(page).locator('h2')).toHaveText('New purchase order')
  await shot(page, 'c13-po-keeps-new-item')
})

test('item import brings in a new row with no brand as well as one with a brand', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/import')
  await page.getByTestId('imp-kind-items').click()
  await page.locator('details.imp-paste summary').click()
  await page.getByTestId('imp-paste').fill(`SKU\tItem name\tBrand\nIMP-NB-${n}\tImported no brand\t\nIMP-B-${n}\tImported with brand\tPhilips`)
  await page.getByTestId('imp-paste-read').click()
  await expect(page.getByTestId('imp-rows')).toContainText(`IMP-NB-${n}`)
  await expect(page.getByTestId('imp-counts')).toContainText('0 with errors')
  await shot(page, 'c16-import-row-without-brand-ready', true)
  await page.getByTestId('imp-run').click()
  await expect(toast(page)).toContainText('2 added')
  expect((await page.request.get(`/api/items/IMP-B-${n}`)).status()).toBe(200)
  expect((await (await page.request.get(`/api/items/IMP-NB-${n}`)).json() as { brand: string }).brand).toBe('')
})

test('roles: Warehouse (Sharjah) gets the one-page form and saves with no brand; Sales cannot create items', async ({ page }) => {
  await signIn(page, 'yousuf')
  await newItem(page)
  await expect(dr(page).getByTestId('form-jump')).toBeVisible()
  await basics(page, `PG-W-${n}`, { brand: false })
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item PG-W-${n} created`)
  await shot(page, 'c14-warehouse-sharjah-created')
  await signIn(page, 'aisha')
  await page.goto('/#/inventory/items')
  await expect(page.getByRole('button', { name: 'New item' })).toHaveCount(0)
  await shot(page, 'c15-sales-no-new-item')
})
