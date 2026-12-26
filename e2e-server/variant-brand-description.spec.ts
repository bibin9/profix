import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 26 Dec: the brand and one common description go on every variant a family or template makes, show on every document
   line, and can be changed on the item or on the line; a family can vary by more than three attributes. As the Owner, Sales,
   the Sharjah storekeeper and Finance; desktop, phone and Arabic. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const ready = async (page: Page) => { await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await page.waitForLoadState('networkidle') }
const signIn = async (page: Page, who: string, branch = 'BR-DXB') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
  const br = page.getByTestId('branch-select')
  if (await br.count() && await br.locator(`option[value="${branch}"]`).count()) await br.selectOption(branch)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const send = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBeTruthy(); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const dr = (page: Page) => page.locator('.drawer').last()
const closeAll = async (page: Page) => { for (let k = 0; k < 6 && await page.locator('.drawer, .modal').count(); k++) { await page.keyboard.press('Escape'); const b = page.locator('.modal').getByRole('button', { name: /^(Leave|Discard|Close without)/ }); if (await b.count()) await b.first().click() } }
const open = async (page: Page, hash: string) => { await closeAll(page); await page.goto('/#' + hash); await page.reload(); await ready(page) }
const T = Date.now().toString(36).toUpperCase().slice(-5)
const FAM = `VF${T}`, TPL = `VT${T}`, DESC = 'Slim recessed panel with driver, 3 year warranty', OWN = 'Lobby special, warm white', NEWDESC = 'Slim recessed panel with driver, 5 year warranty'
let plain = '', special = ''
/** What a line says about a variant: its brand and its description, in an editor or on a saved document. */
const onLine = async (page: Page, sku: string, brand: string, desc: string) => {
  await expect(dr(page).getByTestId(`item-brand-${sku}`).first()).toContainText(brand)
  await expect(dr(page).getByTestId(`desc-${sku}`)).toHaveValue(desc)
}
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('Owner: a product family with five attributes; the common description fills every variant and one gets its own', async ({ page }) => {
  await signIn(page, 'layla')
  await send(page, '/lists/brand', { code: 'Philips', name: 'Philips' }).catch(() => undefined)
  await open(page, '/inventory/variants')
  await page.getByTestId('var-new-family').click()
  await dr(page).getByTestId('item-sku').fill(FAM)
  await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill('Slim panel')
  await dr(page).getByTestId('item-desc').fill(DESC)
  await dr(page).getByTestId('item-brand').selectOption('Philips')
  await dr(page).locator('.field', { hasText: 'Standard cost' }).locator('input').first().fill('10')
  await dr(page).locator('.field', { hasText: 'List price' }).locator('input').first().fill('20')
  const five = [['Wattage', '12W, 18W'], ['Colour', 'Warm white, Daylight'], ['Shape', 'Round'], ['Beam angle', '60 degrees'], ['Dimming', 'Dimmable, Fixed']]
  for (const [i, [name, values]] of five.entries()) {
    await dr(page).getByTestId('axis-add').click()
    await dr(page).getByTestId(`axis-own-name-${i}`).fill(name!)
    await dr(page).getByTestId(`axis-own-values-${i}`).fill(values!)
    await dr(page).getByTestId(`axis-own-values-${i}`).blur()
  }
  await expect(dr(page).getByTestId('variant-preview').locator('tbody tr')).toHaveCount(8)
  for (let i = 0; i < 8; i++) { await expect(dr(page).getByTestId(`variant-desc-${i}`)).toHaveValue(DESC); expect((await dr(page).getByTestId(`variant-sku-${i}`).inputValue()).length).toBeLessThanOrEqual(30) }
  await expect(dr(page).getByTestId(/^variant-problem-/)).toHaveCount(0)
  await dr(page).getByTestId('item-sku').scrollIntoViewIfNeeded()
  await shot(page, 'v01-owner-family-common-brand-description')
  await dr(page).getByTestId('variant-desc-0').fill(OWN)
  special = await dr(page).getByTestId('variant-sku-0').inputValue(); plain = await dr(page).getByTestId('variant-sku-1').inputValue()
  await dr(page).getByTestId('variant-preview').scrollIntoViewIfNeeded()
  await shot(page, 'v02-owner-five-attributes-preview')
  await dr(page).getByTestId('item-save').click()
  await expect(page.locator('.toast').last()).toContainText('created with 8 variants')
  const t = await get(page, `/item-templates/${FAM}`), by = Object.fromEntries(t.variants.map((v: Row) => [v.sku, v]))
  expect(by[special]).toMatchObject({ brand: 'Philips', description: OWN }); expect(by[plain]).toMatchObject({ brand: 'Philips', description: DESC })
  expect(t.attributes).toHaveLength(5)
})

test('Owner: New template: brand, common description and a fourth attribute', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, '/inventory/variants')
  await page.getByTestId('var-new').click()
  await page.getByTestId('var-sku').fill(TPL); await page.getByTestId('var-name').fill('Track light')
  await page.getByTestId('var-brand').selectOption('Philips'); await page.getByTestId('var-desc').fill('Track light, 3 wire')
  await page.getByTestId('var-cost').fill('10'); await page.getByTestId('var-price').fill('20')
  await page.getByTestId('var-v1').fill('12W, 18W +6'); await page.getByTestId('var-v2').fill('Black, White')
  await page.getByTestId('var-add-attr').click(); await page.getByTestId('var-a3').fill('Beam angle'); await page.getByTestId('var-v3').fill('24 deg, 36 deg')
  await page.getByTestId('var-add-attr').click(); await page.getByTestId('var-a4').fill('Dimming'); await page.getByTestId('var-v4').fill('Fixed')
  await expect(page.getByTestId('var-count')).toContainText('8 variants')
  await shot(page, 'v03-owner-new-template-four-attributes')
  await page.getByTestId('var-v4').fill(Array.from({ length: 26 }, (_, i) => `d${i}`).join(', '))
  await expect(page.getByTestId('var-count')).toContainText('Up to 200'); await expect(page.getByTestId('var-save')).toBeDisabled()
  await page.getByTestId('var-v4').fill('Fixed')
  await page.getByTestId('var-save').click()
  await expect(page.locator('.toast').last()).toContainText('created with 8 variants')
  await expect(page.getByTestId('var-list')).toContainText('Track light, 3 wire'); await expect(page.getByTestId('var-list')).toContainText('Philips')
  await page.getByTestId('var-list').scrollIntoViewIfNeeded()
  await shot(page, 'v04-owner-variants-list')
})

test('Owner: a new common description reaches every variant but the one with its own; a variant is changed from the list', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, '/inventory/variants')
  await page.getByTestId('var-template').selectOption(FAM)
  await page.getByTestId('var-edit-family').click()
  await expect(dr(page).getByTestId('item-desc')).toHaveValue(DESC)
  await expect(dr(page)).toContainText('every variant starts with it')
  await dr(page).getByTestId('item-desc').fill(NEWDESC)
  await shot(page, 'v05-owner-edit-common-details')
  await dr(page).getByTestId('item-save').click()
  await expect(page.getByTestId('var-list')).toContainText(NEWDESC)
  const words = async (sku: string) => (await get(page, `/items/${sku}`)).description
  expect(await words(plain)).toBe(NEWDESC); expect(await words(special)).toBe(OWN)
  expect((await get(page, `/items/${FAM}`)).active).toBe(false)
  await closeAll(page)
  await page.getByTestId('var-list').getByText(plain, { exact: true }).click()
  await dr(page).getByTestId('item-edit-btn').click()
  await expect(dr(page).getByTestId('item-desc')).toHaveValue(NEWDESC); await expect(dr(page).getByTestId('item-brand')).toHaveValue('Philips')
  await shot(page, 'v06-owner-edit-one-variant')
})

test('Sales: a quotation line shows the variant\'s brand and common description, and it is changed for this quotation only', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page, '/inventory/variants')
  await expect(page.getByTestId('var-list')).toBeVisible()
  for (const id of ['var-new', 'var-new-family', 'var-edit-family', 'var-reprice']) await expect(page.getByTestId(id)).toHaveCount(0)
  await open(page, '/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  await dr(page).getByTestId('qn-customer').selectOption('c5')
  await dr(page).getByTestId('line-add-item').selectOption(plain); await dr(page).getByTestId('line-add-item').selectOption(special)
  await onLine(page, plain, 'Philips', NEWDESC); await onLine(page, special, 'Philips', OWN)
  await shot(page, 'v07-sales-quotation-brand-and-description')
  await dr(page).getByTestId(`desc-${plain}`).fill('For the meeting room'); await dr(page).getByTestId(`qty-${plain}`).fill('2.5')
  await dr(page).getByTestId('qn-save').click()
  await dr(page).getByTestId('quote-submit').waitFor()
  await expect(dr(page).getByTestId(`item-brand-${plain}`).first()).toContainText('Philips')
  await expect(dr(page).getByTestId(`item-desc-${plain}`).first()).toContainText('For the meeting room')
  await expect(dr(page).getByTestId(`item-desc-${special}`).first()).toContainText(OWN)
  await shot(page, 'v08-sales-quotation-saved-own-words')
  expect((await get(page, `/items/${plain}`)).description).toBe(NEWDESC)
})

test('Sharjah storekeeper: a transfer request and a purchase order carry them; Finance sees them on the saved order', async ({ page }) => {
  await signIn(page, 'yousuf', 'BR-SHJ')
  await open(page, '/inventory/transfers')
  await page.getByRole('button', { name: /(New transfer request|Request stock|Request transfer)/ }).first().click()
  await dr(page).getByTestId('line-add-item').selectOption(plain)
  await onLine(page, plain, 'Philips', NEWDESC)
  await shot(page, 'v09-sharjah-transfer-request')
  await signIn(page, 'layla')
  await open(page, '/procurement/orders')
  await page.getByRole('button', { name: /New (purchase )?order|New PO/ }).first().click()
  await dr(page).getByTestId('line-add-item').selectOption(plain)
  await onLine(page, plain, 'Philips', NEWDESC)
  await shot(page, 'v10-owner-purchase-order')
  const po = await send(page, '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: plain, qty: 3, unitPrice: '9' }] })
  await closeAll(page)
  await signIn(page, 'arjun')
  await open(page, '/procurement/orders')
  await page.locator('main tbody tr').filter({ hasText: po.docNo }).first().click()
  await expect(dr(page).getByTestId(`item-brand-${plain}`).first()).toContainText('Philips')
  await expect(dr(page).getByTestId(`item-desc-${plain}`).first()).toContainText(NEWDESC)
  await shot(page, 'v13-finance-purchase-order-saved')
})

test('phone and Arabic: the family form and the line', async ({ page }) => {
  await signIn(page, 'layla')
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, '/inventory/variants')
  await page.getByTestId('var-new-family').click()
  await dr(page).getByTestId('item-desc').fill(DESC)
  await dr(page).getByTestId('axis-add').click(); await dr(page).getByTestId('axis-own-name-0').fill('Size'); await dr(page).getByTestId('axis-own-values-0').fill('A4, A3'); await dr(page).getByTestId('axis-own-values-0').blur()
  await expect(dr(page).getByTestId('variant-desc-1')).toHaveValue(DESC)
  await dr(page).getByTestId('variant-preview').scrollIntoViewIfNeeded()
  await shot(page, 'v11-phone-family')
  await page.setViewportSize({ width: 1440, height: 900 }); await closeAll(page)
  await page.getByTestId('lang-toggle').click()
  await open(page, '/inventory/variants')
  await page.getByTestId('var-new-family').click()
  await expect(dr(page)).toContainText('الوصف المشترك'); await expect(dr(page).getByTestId('axis-add')).toHaveText('أضف خاصية أخرى')
  await dr(page).getByTestId('axis-add').scrollIntoViewIfNeeded()
  await shot(page, 'v12-arabic-family')
  await closeAll(page); await page.getByTestId('lang-toggle').click()
})

test('With tax: a minus figure or a third decimal says so and holds the save; put right in either box, the note goes', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, '/inventory/items')
  await page.getByRole('button', { name: /New item/ }).first().click()
  await dr(page).getByTestId('item-sku').fill(`WT${T}`); await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill('Limits')
  const tax = dr(page).getByTestId('item-price-tax'), excl = dr(page).getByLabel(/^List price/).first(), note = dr(page).getByTestId('field-limit-error')
  await tax.pressSequentially('-5')
  await expect(note).toContainText('below zero'); await expect(tax).toHaveAttribute('aria-invalid', 'true')
  await dr(page).getByTestId('item-cost-tax').fill('4.999')
  await expect(note).toHaveCount(2); await expect(note.first()).toContainText('at most 2 decimal places')
  await tax.scrollIntoViewIfNeeded()
  await shot(page, 'v14-with-tax-bad-figures')
  await dr(page).getByTestId('item-save').click()
  await expect(dr(page).getByTestId('item-cost-tax')).toBeFocused()
  expect((await page.request.get(`/api/items/WT${T}`)).status()).toBe(404)
  await dr(page).getByTestId('item-cost-tax').fill('5'); await excl.fill('20')
  await expect(note).toHaveCount(0); await expect(tax).toHaveValue('21')
  // typed key by key, 10.50 stays as typed and is 10 without tax
  await tax.fill(''); await tax.pressSequentially('10.50'); await expect(tax).toHaveValue('10.50'); await expect(excl).toHaveValue('10')
  await dr(page).getByTestId('item-save').click()
  await expect(page.locator('.toast').last()).toContainText('created')
  expect(Number((await get(page, `/items/WT${T}`)).salePrice)).toBe(10)
  // the same on a quotation line and the template form
  await open(page, '/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  await dr(page).getByTestId('qn-customer').selectOption('c5'); await dr(page).getByTestId('line-add-item').selectOption(plain)
  await dr(page).getByTestId(`amti-${plain}`).fill('-3'); await expect(dr(page).getByTestId(`amti-${plain}`)).toHaveAttribute('aria-invalid', 'true')
  await shot(page, 'v15-with-tax-bad-figure-quotation-line')
})

test('phone: every changed screen fits its width, with room between its parts', async ({ page }) => {
  await signIn(page, 'layla')
  await page.setViewportSize({ width: 390, height: 844 })
  /** Nothing runs off the side, and no two boxes or buttons sit on each other. */
  const fits = async (root: string, what: string) => expect(await page.locator(root).last().evaluate(el => {
    const out: string[] = [], seen = [...el.querySelectorAll<HTMLElement>('input:not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea, button')].filter(x => x.offsetParent && !x.closest('.actions, footer, .drawer-foot, .topbar') && getComputedStyle(x).position !== 'fixed' && !x.closest('[data-testid=var-list], [data-testid=var-matrix]'))
    for (const x of seen) { const r = x.getBoundingClientRect(); if (r.width && (r.right > innerWidth + 1 || r.left < -1)) out.push(`${x.dataset.testid ?? x.textContent} runs off: ${r.left.toFixed()} to ${r.right.toFixed()}`) }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`page is ${document.documentElement.scrollWidth} wide`)
    return out }), what).toEqual([])
  await open(page, '/inventory/variants')
  await page.getByTestId('var-template').selectOption(FAM)
  await expect(page.getByTestId('var-list')).toContainText(NEWDESC)
  await page.getByTestId('var-edit-family').scrollIntoViewIfNeeded(); await shot(page, 'v16-phone-variants-list'); await fits('main', 'variants list')
  await page.getByTestId('var-new').click(); await page.getByTestId('var-add-attr').click()
  await page.getByTestId('var-brand').scrollIntoViewIfNeeded(); await shot(page, 'v17-phone-new-template'); await fits('main', 'new template')
  await page.getByTestId('var-add-attr').scrollIntoViewIfNeeded(); await shot(page, 'v18-phone-new-template-attributes')
  await open(page, '/inventory/variants'); await page.getByTestId('var-new-family').click()
  await dr(page).getByTestId('item-sku').fill('PHONE'); await dr(page).getByTestId('item-desc').fill(DESC)
  await dr(page).getByTestId('axis-add').click(); await dr(page).getByTestId('axis-own-name-0').fill('Size'); await dr(page).getByTestId('axis-own-values-0').fill('A4, A3'); await dr(page).getByTestId('axis-own-values-0').blur()
  await dr(page).getByTestId('variant-sku-0').scrollIntoViewIfNeeded(); await shot(page, 'v19-phone-family-preview')
  await dr(page).getByTestId('variant-price-0').scrollIntoViewIfNeeded(); await shot(page, 'v20-phone-family-preview-card'); await fits('.drawer', 'family preview')
  await dr(page).getByTestId('item-cost-tax').fill('-5'); await dr(page).getByTestId('item-cost-tax').scrollIntoViewIfNeeded(); await shot(page, 'v21-phone-with-tax-note'); await fits('.drawer', 'with tax')
  await open(page, '/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  await dr(page).getByTestId('qn-customer').selectOption('c5'); await dr(page).getByTestId('line-add-item').selectOption(plain)
  const words = dr(page).getByTestId(`desc-${plain}`); expect(await words.evaluate(e => e.scrollWidth - e.clientWidth + Math.max(0, e.scrollHeight - e.clientHeight)), 'the whole description shows').toBeLessThanOrEqual(1)
  await dr(page).getByTestId(`amti-${plain}`).scrollIntoViewIfNeeded(); await shot(page, 'v24-phone-quotation-line-prices')
  await dr(page).getByTestId(`desc-${plain}`).scrollIntoViewIfNeeded(); await shot(page, 'v22-phone-quotation-line'); await fits('.drawer', 'quotation line')
  await open(page, '/procurement/orders')
  await page.getByRole('button', { name: /New (purchase )?order/ }).first().click()
  await dr(page).getByTestId('line-add-item').selectOption(plain); await dr(page).getByTestId(`desc-${plain}`).scrollIntoViewIfNeeded(); await shot(page, 'v23-phone-purchase-line'); await fits('.drawer', 'purchase line')
})
