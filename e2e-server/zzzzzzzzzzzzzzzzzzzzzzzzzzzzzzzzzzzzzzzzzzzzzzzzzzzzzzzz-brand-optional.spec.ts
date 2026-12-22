import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Brand is optional on every item (owner's choice, 22 Dec; changes BRD v1.3 BR-84). An item with no brand is made from the
   short "+ New" popup on each document that offers it, and the document keeps what was typed and gets the item on its line.
   It then goes through buying and selling with part quantities and to another branch, and the reports show it as "No brand".
   As Owner, Warehouse (Sharjah), Sales, Finance and HR, and on a phone. Screenshots go to SHOTS_DIR when set. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-5)
const SKU = `NB${n}`
const onHand = async (page: Page, wh: string) => Number(((await get(page, `/stock?sku=${SKU}&wh=${wh}`)) as Row[])[0]?.onHand ?? 0)

test.describe.configure({ mode: 'serial' })
test.beforeEach(async ({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })

const DOCS: [string, string, string, string][] = [
  ['quotation', 'sales/quotations', 'New quotation', 'customer'], ['order', 'sales/orders', 'New sales order', 'customer'], ['invoice', 'sales/invoices', 'New sales invoice', 'customer'],
  ['purchase order', 'procurement/orders', 'New purchase order', 'supplier'],
]
test('Owner: an item with no brand from the short popup on each document: the document stays and the item goes on its line', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [k, hash, title] of DOCS) {
    const sku = `${SKU}-${k.replace(/[^a-z]/g, '').slice(0, 4).toUpperCase()}`
    await page.goto(`/#/${hash}`)
    await (k === 'invoice' ? page.getByTestId('inv-new') : page.locator('main').getByRole('button', { name: title }).first()).click({ timeout: 10_000 })
    await expect(dr(page).locator('h2')).toHaveText(title)
    // something typed first, to see it is still there afterwards
    const note = dr(page).locator('textarea').first()
    const typed = await note.count() > 0 && await note.isVisible()
    if (typed) await note.fill(`Typed before the item ${n}`)
    await dr(page).getByTestId('line-add-item').last().selectOption('__new__')
    await expect(dr(page).getByTestId('item-sku')).toBeVisible()
    if (await dr(page).getByTestId('quick-less').isVisible()) await dr(page).getByTestId('quick-less').click()
    await expect(dr(page).getByTestId('quick-item')).toBeVisible()
    await dr(page).getByTestId('item-sku').fill(sku)
    await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Unbranded ${k} ${n}`)
    await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).not.toHaveClass(/field-required/)
    await expect(dr(page).getByTestId('item-brand').locator('option[value="__new__"]')).toHaveCount(1)
    await shot(page, `bo-01-${k.replace(' ', '-')}-popup-no-brand`)
    await dr(page).getByTestId('item-save').click()
    await expect(toast(page)).toContainText(`Item ${sku} created`)
    await expect(dr(page).locator('h2')).toHaveText(title)
    await expect(dr(page).getByTestId(`qty-${sku}`)).toBeVisible()
    if (typed) await expect(dr(page).locator('textarea').first()).toHaveValue(`Typed before the item ${n}`)
    expect((await get(page, `/items/${sku}`)).brand).toBe('')
    await shot(page, `bo-02-${k.replace(' ', '-')}-item-on-line`)
  }
})

test('Owner: bought, part received, billed, moved to Sharjah, quoted, part delivered, invoiced and paid with no brand', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: SKU, name: `Unbranded cable tie ${n}`, uom: 'PCS', salePrice: '5', stdCost: '2' })
  const po = await post(page, '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: 100, unitPrice: '2' }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {})
  await post(page, '/goods-receipts', { poId: po.id, deliveryNote: `NB-${n}`, lines: [{ lineNo: 1, qty: '60' }] })
  expect(await onHand(page, 'WH-DXB-MAIN')).toBe(60)
  await post(page, '/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `NB-${n}`, poId: po.id, lines: [{ poLineNo: 1, qty: 60 }] })
  const q = await post(page, '/quotations', { customerId: 'c2', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: 20, unitPrice: '5' }] })
  const so = await post(page, `/quotations/${q.id}/convert`, {})
  await post(page, `/sales-orders/${so.id}/confirm`, {})
  await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 8 }] })
  expect(await onHand(page, 'WH-DXB-MAIN')).toBe(52)
  const inv = await post(page, `/sales-orders/${so.id}/invoice`, {})
  await post(page, '/customer-receipts', { customerId: 'c2', bankAccount: '1110', amount: '10', allocations: [{ invoiceId: inv.id, amount: '10' }] })
  await post(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'Returned unused', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] })
  expect(await onHand(page, 'WH-DXB-MAIN')).toBe(53)
  // moved to Sharjah, where the storekeeper receives it, and sold there
  const trf = await post(page, '/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: SKU, qty: '10' }] })
  await post(page, `/transfers/${trf.id}/dispatch`, {})
  await signIn(page, 'yousuf')
  await post(page, `/transfers/${trf.id}/receive`, {})
  await signIn(page, 'layla')
  expect(await onHand(page, 'WH-DXB-MAIN')).toBe(43)
  await post(page, '/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: SKU, qty: 3, unitPrice: '5' }] })
  expect(await onHand(page, 'WH-SHJ')).toBe(7)
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'invoice', id: inv.id }))}#/sales/invoices`)
  await expect(dr(page)).toContainText(SKU)
  await shot(page, 'bo-03-invoice-with-unbranded-item')
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'po', id: po.id }))}#/procurement/orders`)
  await expect(dr(page)).toContainText(SKU)
  await shot(page, 'bo-04-po-with-unbranded-item')
})

test('reports show it as "No brand": sales by brand, stock valuation with the Brand filter, and a brand put on later moves it', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/category-brand')
  await expect(page.getByTestId('cr-count')).not.toContainText('Reading')
  await page.getByTestId('cr-by').selectOption('brand')
  const none = page.getByTestId('cr-table').locator('tbody tr', { hasText: 'No brand' }).first()
  await expect(none).toBeVisible()
  await shot(page, 'bo-05-sales-by-brand-no-brand')
  await page.goto('/#/reports/stock-valuation')
  await page.getByTestId('rf-brand').selectOption('No brand')
  await expect(page.locator('main')).toContainText(SKU)
  await shot(page, 'bo-06-stock-valuation-no-brand')
  await post(page, '/lists/brand', { name: `Later ${n}` })
  await page.goto('/#/inventory/items')
  await page.getByRole('textbox', { name: 'Filter Items' }).fill(SKU)
  await page.getByRole('button', { name: `Open ${SKU}`, exact: true }).first().click()
  await dr(page).getByRole('button', { name: 'Edit item' }).first().click()
  await expect(dr(page).locator('.field', { hasText: 'Brand' }).first()).toContainText('Optional. No brand yet')
  await dr(page).getByTestId('item-brand').selectOption({ label: `Later ${n}` })
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  await page.goto('/#/reports/stock-valuation')
  await page.getByTestId('rf-brand').selectOption(`Later ${n}`)
  await expect(page.locator('main')).toContainText(SKU)
  await shot(page, 'bo-07-brand-added-later')
})

test('Warehouse (Sharjah) saves an item with no brand; Sales, Finance and HR cannot create items, on the screen or the server', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  await dr(page).getByTestId('item-sku').fill(`${SKU}-W`)
  await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Warehouse unbranded ${n}`)
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item ${SKU}-W created`)
  await shot(page, 'bo-08-warehouse-sharjah-saved')
  for (const who of ['aisha', 'arjun', 'mariam']) {
    await signIn(page, who)
    await page.goto('/#/inventory/items')
    await page.waitForTimeout(600)
    await expect(page.getByRole('button', { name: 'New item' })).toHaveCount(0)
    expect((await page.request.post('/api/items', { data: { sku: `${SKU}-X`, name: 'No', uom: 'PCS' } })).status()).toBe(403)
    await shot(page, `bo-09-${who}-no-new-item`)
  }
})

test('phone width: a new item saves with no brand; the hint reads Optional in Arabic too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  await dr(page).getByTestId('item-sku').fill(`${SKU}-P`)
  await dr(page).locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Phone unbranded ${n}`)
  await dr(page).getByTestId('item-brand').scrollIntoViewIfNeeded()
  await shot(page, 'bo-10-phone-brand-optional')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item ${SKU}-P created`)
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/#/inventory/items')
  await page.reload()
  await page.locator('main button.btn-primary, main .btn.primary').first().click()
  await expect(dr(page).getByText('اختياري. من قائمة العلامات التجارية؛ + جديد يضيف واحدة')).toBeVisible()
  await shot(page, 'bo-11-arabic-brand-optional')
})
