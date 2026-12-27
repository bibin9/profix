import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 27 Dec: attributes that came after the items were made go on the same product family, with new variants beside the
   old ones, and every report by family counts them together. From the category to the family, stock, a sale and the report; as
   the Owner, the warehouse, Sales and Finance; desktop, phone and Arabic. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const ready = async (page: Page) => { await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await page.waitForLoadState('networkidle') }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const send = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBeTruthy(); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const dr = (page: Page) => page.locator('.drawer').last()
const open = async (page: Page, hash: string) => { await page.goto('/#' + hash); await page.reload(); await ready(page) }
/** Nothing in the panel runs off the side of the screen. */
const fits = async (page: Page) => expect(await page.evaluate(() => { const b = document.querySelector('.drawer:last-of-type .drawer-body')!; return b.scrollWidth - b.clientWidth })).toBeLessThanOrEqual(1)
const T = Date.now().toString(36).toUpperCase().slice(-5)
const CAT = `Gel pens ${T}`, FAM = `GP${T}`
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('Owner: the category gets two attributes after the family was made; the family takes them from there, with new variants', async ({ page }) => {
  await signIn(page, 'layla')
  const cat = (await send(page, '/item-categories', { name: CAT })).id
  await send(page, `/item-categories/${cat}/attributes`, { name: 'Ink colour', kind: 'list', options: ['Black', 'Blue', 'Red'] })
  await send(page, '/item-templates', { sku: FAM, name: 'Gel Pen', uom: 'PCS', cost: '1', price: '2.5', catId: cat, spec: {}, attributes: [{ name: 'Ink colour', values: [{ value: 'Black' }, { value: 'Blue' }] }],
    variants: [['Black', 'BLAC'], ['Blue', 'BLUE']].map(([c, k]) => ({ values: { 'Ink colour': c }, sku: `${FAM}-${k}`, name: `Gel Pen ${c}` })) })
  await send(page, `/items/${FAM}-BLAC/opening-stock`, { qty: '50', unitCost: '1', stores: [{ wh: 'WH-DXB-MAIN', qty: '50' }] })
  await open(page, '/inventory/categories')
  await page.getByTestId(`cat-${CAT}`).getByRole('button', { name: CAT, exact: true }).click()
  for (const [name, kind, options] of [['Tip', 'list', 'Fine, Broad'], ['Pack', 'text', '']]) {
    await page.getByTestId('cat-attr-add').click()
    await page.getByTestId('cat-attr-name').fill(name!)
    await page.getByTestId('cat-attr-kind').selectOption(kind!)
    if (options) await page.getByTestId('cat-attr-options').fill(options)
    await page.getByTestId('cat-attr-save').click()
    await expect(page.getByTestId('cat-attrs')).toContainText(name!)
  }
  await expect(page.getByTestId('cat-families')).toContainText(FAM)
  await page.getByTestId('cat-families').scrollIntoViewIfNeeded()
  await shot(page, '01-owner-category-lists-its-families')
  await page.getByTestId(`cat-extend-${FAM}`).click()
  await expect(dr(page).getByTestId('family-extend')).toBeVisible()
  await expect(dr(page).getByTestId('ext-save')).toBeDisabled()
  await dr(page).getByTestId('ext-on-Tip').check()
  await dr(page).getByTestId('ext-val-Tip-Fine').check(); await dr(page).getByTestId('ext-val-Tip-Broad').check()
  await dr(page).getByTestId('ext-on-Pack').check(); await dr(page).getByTestId('ext-values-Pack').fill('Single, Box of 12')
  await shot(page, '02-owner-new-attributes-ticked')
  await dr(page).getByTestId('ext-all-Tip').selectOption('Fine'); await dr(page).getByTestId('ext-all-Pack').selectOption('Single')
  await expect(dr(page).getByTestId(`ext-set-${FAM}-BLUE-Tip`)).toHaveValue('Fine')
  await dr(page).getByTestId('ext-existing').scrollIntoViewIfNeeded()
  await shot(page, '03-owner-old-variants-get-their-values')
  // 2 colours x 2 tips x 2 packs, less the two already there
  const rows = dr(page).getByTestId('variant-preview').locator('tbody tr')
  await expect(rows).toHaveCount(6); await expect(dr(page).getByTestId(/^variant-problem-/)).toHaveCount(0)
  await dr(page).getByTestId('variant-all').uncheck()
  for (const i of [0, 1]) await dr(page).getByTestId(`variant-on-${i}`).check()
  await dr(page).getByTestId('variant-price-0').fill('28')
  await dr(page).getByTestId('variant-preview').scrollIntoViewIfNeeded()
  await shot(page, '04-owner-new-variants-preview')
  const skus = [await dr(page).getByTestId('variant-sku-0').inputValue(), await dr(page).getByTestId('variant-sku-1').inputValue()]
  await dr(page).getByTestId('ext-save').click()
  await expect(page.locator('.toast').last()).toContainText(`2 variants added to ${FAM}`)
  await expect(page.locator('.drawer')).toHaveCount(0)
  const t = await get(page, `/item-templates/${FAM}`)
  expect(t.attributes.map((a: Row) => a.name)).toEqual(['Ink colour', 'Tip', 'Pack']); expect(t.variants).toHaveLength(4)
  expect(t.variants.find((v: Row) => v.sku === `${FAM}-BLAC`)).toMatchObject({ name: 'Gel Pen Black', stock: expect.stringMatching(/^50/), values: { 'Ink colour': 'Black', Tip: 'Fine', Pack: 'Single' } })
  expect(Number(t.variants.find((v: Row) => v.sku === skus[0]).price)).toBe(28)
})

test('Warehouse: a colour the category does not have yet is added and made without leaving the family', async ({ page }) => {
  await signIn(page, 'yousuf')
  await open(page, '/inventory/variants')
  await page.getByTestId('var-template').selectOption(FAM)
  await page.getByTestId('var-extend').click()
  await dr(page).getByTestId('ext-option-Ink colour').click()
  await dr(page).getByTestId('ext-option-name-Ink colour').fill('blue')
  await expect(dr(page).getByTestId('ext-option-save-Ink colour')).toBeDisabled()
  await dr(page).getByTestId('ext-option-name-Ink colour').fill('Green')
  await dr(page).getByTestId('ext-option-save-Ink colour').click()
  await expect(dr(page).getByTestId('ext-val-Ink colour-Green')).toBeChecked()
  // the combinations with the new colour are ticked; the ones left out before are not
  await expect(dr(page).getByTestId('variant-preview').locator('tbody tr:not(.muted)')).toHaveCount(4)
  // a code already taken is shown, and stops the save
  const first = dr(page).getByTestId('variant-preview').locator('tbody tr:not(.muted)').first().locator('.var-sku input'), was = await first.inputValue()
  await first.fill(`${FAM}-BLAC`)
  await expect(dr(page).getByTestId('ext-wrong')).toBeVisible(); await expect(dr(page).getByTestId('ext-save')).toBeDisabled()
  await first.fill(was)
  await shot(page, '05-warehouse-new-colour-added-here')
  await dr(page).getByTestId('ext-save').click()
  await expect(page.locator('.toast').last()).toContainText('4 variants added')
  await expect(page.getByTestId('var-matrix')).toContainText('Green')
  await expect(page.getByTestId('var-list')).toContainText('Gel Pen Green Broad Box of 12')
  await shot(page, '06-warehouse-one-family-old-and-new')
})

test('Owner: a value given by mistake is put right; closing with something picked asks first', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, '/inventory/variants')
  await page.getByTestId('var-template').selectOption(FAM)
  await page.getByTestId('var-extend').click()
  await expect(dr(page).getByTestId('ext-existing-table')).toHaveCount(0)
  await dr(page).getByTestId('ext-show-all').check()
  // the same combination twice is refused in words
  await dr(page).getByTestId(`ext-set-${FAM}-BLAC-Ink colour`).selectOption('Blue')
  await dr(page).getByTestId('ext-save').click()
  await expect(page.locator('.toast').last()).toContainText('same combination')
  await expect(page.locator('.drawer')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.modal').last()).toBeVisible()
  await shot(page, '07-owner-asked-before-closing')
})

test('Stock and sales of an old and a new variant count in one family, and by the new attribute', async ({ page }) => {
  await signIn(page, 'layla')
  const t = await get(page, `/item-templates/${FAM}`), neu = t.variants.find((v: Row) => v.values['Ink colour'] === 'Green' && v.values.Tip === 'Broad').sku
  await send(page, `/items/${neu}/opening-stock`, { qty: '20', unitCost: '1', stores: [{ wh: 'WH-DXB-MAIN', qty: '20' }] })
  await send(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: `${FAM}-BLAC`, qty: 10, unitPrice: '2.5' }, { sku: neu, qty: 4, unitPrice: '2.5' }] })
  await open(page, '/reports/category-brand')
  await page.getByTestId('cr-by').selectOption('family')
  const row = page.getByTestId('cr-table').locator('tbody tr', { hasText: FAM })
  await expect(row).toHaveCount(1); await expect(row).toContainText('35.00')
  await shot(page, '08-owner-report-by-family')
  await page.getByTestId('cr-by').selectOption('attribute'); await page.getByTestId('cr-attr').selectOption('Tip')
  await expect(page.getByTestId('cr-table').locator('tbody tr', { hasText: 'Broad' })).toContainText('10.00')
  await expect(page.getByTestId('cr-table').locator('tbody tr', { hasText: 'Fine' })).toContainText('25.00')
  await shot(page, '09-owner-report-by-new-attribute')
})

test('Sales and Finance see the family, and no button to add to it', async ({ page }) => {
  for (const who of ['aisha', 'arjun']) {
    await signIn(page, who)
    await open(page, '/inventory/variants')
    await page.getByTestId('var-template').selectOption(FAM)
    await expect(page.getByTestId('var-list')).toContainText('Green'); await expect(page.getByTestId('var-extend')).toHaveCount(0)
    expect((await page.request.post(`/api/item-templates/${FAM}/extend`, { data: { attributes: [{ name: 'Tip', values: ['Fine'] }] } })).status()).toBe(403)
    await shot(page, `10-${who}-no-button`)
  }
})

test('Phone and Arabic: everything fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await send(page, '/item-templates', { sku: `${FAM}P`, name: 'Gel Pen Slim', uom: 'PCS', cost: '1', price: '2', catId: (await get(page, `/items/${FAM}-BLAC`)).catId, spec: {}, attributes: [{ name: 'Ink colour', values: [{ value: 'Black' }] }], variants: [{ values: { 'Ink colour': 'Black' }, sku: `${FAM}P-BLAC`, name: 'Gel Pen Slim Black' }] })
  await open(page, '/inventory/variants')
  await page.getByTestId('var-template').selectOption(`${FAM}P`)
  await page.getByTestId('var-extend').scrollIntoViewIfNeeded()
  await shot(page, '11-phone-button')
  await page.getByTestId('var-extend').click()
  await dr(page).getByTestId('ext-on-Tip').check(); await dr(page).getByTestId('ext-val-Tip-Fine').check(); await dr(page).getByTestId('ext-val-Tip-Broad').check()
  await fits(page); await shot(page, '12-phone-attributes')
  await dr(page).getByTestId(`ext-set-${FAM}P-BLAC-Tip`).selectOption('Fine')
  await dr(page).getByTestId('ext-existing').scrollIntoViewIfNeeded(); await fits(page); await shot(page, '13-phone-old-variants')
  await dr(page).getByTestId('variant-row-0').scrollIntoViewIfNeeded(); await shot(page, '14-phone-new-variant')
  await dr(page).getByTestId('ext-save').click()
  await expect(page.locator('.toast').last()).toContainText('added to')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await open(page, '/inventory/variants')
  await page.getByTestId('var-template').selectOption(`${FAM}P`)
  await page.getByTestId('var-extend').click()
  await dr(page).getByTestId('ext-val-Ink colour-Red').check()
  await fits(page); await shot(page, '15-arabic')
  expect(await dr(page).getByTestId('family-extend').innerText()).not.toMatch(/New attributes|Everything here|made so far/)
})
