import { test, expect, type Page } from '@playwright/test'

/* Client question and requests, 18 Dec:
   1. "I created an item with brand Deli, category Pen › Ball Pen, colour blue and point 0.7. Will 'deli blue pen .7' find it?"
      Find items (F2) did; the Add item list on a document's lines searched only the code, name and barcode. Both now find
      an item by brand, category, attributes, part number and description, and forgive spaces, plurals and units.
   2. "View details" on an item's card did not open the item: it now opens the item in a new tab.
   3. The item on a document's lines is a link that opens the item in a new tab, while the document is being typed and
      once it is saved.
   Each role from the first step to the last: Sales (invoice), Owner (purchase order), Finance (bill), Warehouse at Sharjah
   (transfer), HR (no item search), and a phone. Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-4)
const SKU = `DL${n}-07B`
const RED = `DL${n}-05R`
const choose = async (page: Page, sel: ReturnType<Page['getByTestId']>, typed: string, option: RegExp | string) => {
  await sel.click()
  await page.getByTestId('select-search-input').fill(typed)
  await page.getByTestId('select-search').getByRole('option', { name: option }).first().click()
}
/** Type into the Add item list on the lines; the rows it then offers. */
const addList = async (page: Page, typed: string) => {
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('line-add-item').last().click()
  const box = page.getByTestId('select-search-input')
  await box.fill(typed)
  return page.getByTestId('select-search').getByRole('option')
}
const closeList = async (page: Page) => { await page.keyboard.press('Escape'); await expect(page.getByTestId('select-search')).toBeHidden() }
const card = (page: Page) => page.getByTestId('record-preview')
/** this run's pens only (a database kept from an earlier run has older Deli pens too) */
const mine = (rows: ReturnType<Page['getByRole']>) => rows.filter({ hasText: `DL${n}-` })
test.describe.configure({ mode: 'serial' })

test('setup (owner): Deli pens in Pen › Ball Pen with colour and point, with stock at Dubai and Sharjah', async ({ page }) => {
  await signIn(page, 'layla')
  const r = page.request
  const post = async (path: string, data: object) => { const x = await r.post('/api' + path, { data }); expect(x.status(), `${path}: ${await x.text()}`).toBe(200); return x.json() }
  const pen = (await post('/item-categories', { name: `Pen ${n}` })).id
  const ball = (await post('/item-categories', { name: 'Ball Pen', parentId: pen })).id
  await post(`/item-categories/${ball}/attributes`, { name: 'Colour', kind: 'list', options: ['Blue', 'Red'] })
  await post(`/item-categories/${ball}/attributes`, { name: 'Point', kind: 'text' })
  const stock = { openingStock: { qty: '40', unitCost: '1', stores: [{ wh: 'WH-DXB-MAIN', qty: '20' }, { wh: 'WH-SHJ', qty: '20' }] } }
  await post('/items', { sku: SKU, name: `Gel writer ${n}`, uom: 'PCS', brand: 'Deli', catId: ball, spec: { Colour: 'Blue', Point: '0.7' }, partNumber: `S${n}`, salePrice: '3', stdCost: '1', ...stock })
  await post('/items', { sku: RED, name: `Gel writer ${n} red`, uom: 'PCS', brand: 'Deli', catId: ball, spec: { Colour: 'Red', Point: '0.5' }, salePrice: '3', stdCost: '1', ...stock })
})

test('Sales, invoice: "deli blue pen .7" in the Add item list finds the pen; other ways of typing too; the line links to the item in a new tab; saved, the line still does', async ({ page, context }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await choose(page, page.getByTestId('so-customer'), 'desert', 'Desert Rose Interiors')
  await choose(page, page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/)
  // the client's words: brand, colour, category and point, none of them in the item's name
  let rows = await addList(page, 'deli blue pen .7')
  await expect(mine(rows)).toHaveCount(1)
  await expect(mine(rows).first()).toContainText(`${SKU} · Gel writer ${n}`)
  await shot(page, 'as-01-sales-add-item-deli-blue-pen-07')
  // any order, any case, no spaces, plural, a unit after the number, the part number
  for (const typed of ['.7 PEN deli BLUE', 'deli ballpen 0.7mm', 'deli pens blue', `s${n}`]) {
    await page.getByTestId('select-search-input').fill(typed)
    await expect(mine(rows), typed).toHaveCount(1)
    await expect(mine(rows).first(), typed).toContainText(SKU)
  }
  await page.getByTestId('select-search-input').fill('deli ballpen 0.7mm')
  await shot(page, 'as-02-sales-add-item-ballpen-07mm')
  // a different colour or point finds the other pen only; a wrong one finds nothing
  await page.getByTestId('select-search-input').fill('deli red 0.5mm')
  await expect(mine(rows)).toHaveCount(1); await expect(mine(rows).first()).toContainText(RED)
  await page.getByTestId('select-search-input').fill('deli green pen')
  await expect(mine(rows)).toHaveCount(0)
  await page.getByTestId('select-search-input').fill(`deli blue pen .7 ${n}`)
  await page.getByTestId('select-search-input').press('Enter')
  const dr = page.locator('.drawer').last()
  await expect(dr.getByTestId(`qty-${SKU}`)).toBeVisible()
  // the item on the line is a link that opens the item in a new tab; the invoice stays as it is
  const link = dr.locator('.line-table tbody tr').filter({ hasText: SKU }).getByTestId('item-link')
  await expect(link).toHaveAttribute('target', '_blank')
  await shot(page, 'as-03-sales-line-item-link')
  const [tab] = await Promise.all([context.waitForEvent('page'), link.click()])
  await tab.waitForLoadState()
  await expect(tab.locator('.drawer').last()).toContainText(SKU)
  await expect(tab.locator('.drawer').last()).toContainText(`Gel writer ${n}`)
  await shot(tab, 'as-04-sales-item-opened-in-new-tab')
  await tab.close()
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText('Desert Rose Interiors')
  await expect(dr.getByTestId(`qty-${SKU}`)).toBeVisible()
  // Find items (F2) finds it the same way
  await page.getByTestId('line-find-items').click()
  const picker = page.getByTestId('item-picker')
  await picker.getByTestId('ip-search').fill('deli ballpen 0.7mm')
  await expect(picker.getByTestId('ip-list')).toHaveAttribute('data-answered', 'deli ballpen 0.7mm')
  await expect(picker.getByTestId(`ip-row-${SKU}`)).toBeVisible()
  await expect(picker.getByTestId(`ip-row-${RED}`)).toHaveCount(0)
  await shot(page, 'as-05-sales-find-items-ballpen-07mm')
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  // saved: the line on the saved invoice links to the item in a new tab too
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  const no = (await toast(page).textContent())!.match(/INV-\d{4}-\d{5}/)![0]
  // the saved invoice opens after saving
  const view = page.locator('.drawer').last()
  await expect(view).toContainText(no)
  const saved = view.getByTestId('item-link').filter({ hasText: SKU }).first()
  await expect(saved).toHaveAttribute('target', '_blank')
  await shot(page, 'as-06-sales-saved-invoice-item-link')
  const [tab2] = await Promise.all([context.waitForEvent('page'), saved.click()])
  await tab2.waitForLoadState()
  await expect(tab2.locator('.drawer').last()).toContainText(SKU)
  await tab2.close()
  await expect(view).toContainText(no)
})

test('Sales: View details on the item card in the Add item list opens the item in a new tab, and the invoice stays', async ({ page, context }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await choose(page, page.getByTestId('so-customer'), 'desert', 'Desert Rose Interiors')
  const rows = await addList(page, 'deli blue pen .7')
  await mine(rows).first().hover()
  await expect(card(page)).toBeVisible()
  await expect(card(page).getByTestId('rp-code')).toHaveText(SKU)
  const view = card(page).getByTestId('rp-view-details')
  await expect(view).toHaveAttribute('target', '_blank')
  await shot(page, 'as-07-sales-card-view-details')
  const [tab] = await Promise.all([context.waitForEvent('page'), view.click()])
  await tab.waitForLoadState()
  await expect(tab.locator('.drawer').last()).toContainText(SKU)
  await shot(tab, 'as-08-sales-view-details-new-tab')
  await tab.close()
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText('Desert Rose Interiors')
})

test('Owner, purchase order: the Add item list finds by brand, plural and point; the line links to the item', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await choose(page, dr.getByRole('combobox').first(), 'coral', 'Coralline Cable Industries FZE')
  const rows = await addList(page, 'deli pens 0.7')
  await expect(mine(rows)).toHaveCount(1); await expect(mine(rows).first()).toContainText(SKU)
  await shot(page, 'as-09-owner-po-add-item')
  await mine(rows).first().click()
  await expect(dr.getByTestId(`qty-${SKU}`)).toBeVisible()
  await expect(dr.locator('.line-table tbody tr').filter({ hasText: SKU }).getByTestId('item-link')).toHaveAttribute('target', '_blank')
  await shot(page, 'as-10-owner-po-line-link')
})

test('Finance, bill with items: the Add item list finds the pen by its category', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  await page.getByRole('button', { name: /New bill|Record supplier bill|New purchase bill/ }).first().click()
  const dr = page.locator('.drawer').last()
  const items = dr.getByRole('tab', { name: /Items|Goods/ }).or(dr.getByRole('radio', { name: /Items|Goods/ })).or(dr.getByRole('button', { name: /^Items$|With items|Goods/ }))
  if (await items.count()) await items.first().click()
  const rows = await addList(page, 'ball pen deli blue')
  await expect(mine(rows)).toHaveCount(1); await expect(mine(rows).first()).toContainText(SKU)
  await shot(page, 'as-11-finance-bill-add-item')
  await closeList(page)
})

test('Warehouse (Sharjah), transfer: finds the pen by brand and point; the line links to the item in a new tab', async ({ page, context }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  const rows = await addList(page, 'deli 0.7mm')
  await expect(mine(rows)).toHaveCount(1); await expect(mine(rows).first()).toContainText(SKU)
  await shot(page, 'as-12-warehouse-transfer-add-item')
  await mine(rows).first().click()
  const dr = page.locator('.drawer').last()
  const link = dr.locator('.line-table tbody tr').filter({ hasText: SKU }).getByTestId('item-link')
  await expect(link).toHaveAttribute('target', '_blank')
  const [tab] = await Promise.all([context.waitForEvent('page'), link.click()])
  await tab.waitForLoadState()
  await expect(tab.locator('.drawer').last()).toContainText(SKU)
  await shot(tab, 'as-13-warehouse-item-new-tab')
  await tab.close()
})

test('HR: no item search (cannot pick items for documents)', async ({ page }) => {
  await signIn(page, 'mariam')
  const r = await page.request.get(`/api/item-search?s=${encodeURIComponent(JSON.stringify({ q: 'deli blue pen .7', ctx: 'sell' }))}`)
  expect(r.status()).toBe(403)
})

test('Phone 390: "deli blue pen .7" in the Add item list on an invoice', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', storageState: { cookies: [], origins: [{ origin: 'http://localhost:4100', localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.reportsOpen', value: '1' }, { name: 'profix.e2e.submitDrafts', value: '1' }] }] } })
  const page = await ctx.newPage()
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  const rows = await addList(page, 'deli blue pen .7')
  await expect(mine(rows)).toHaveCount(1); await expect(mine(rows).first()).toContainText(SKU)
  await shot(page, 'as-14-phone-add-item')
  await ctx.close()
})
