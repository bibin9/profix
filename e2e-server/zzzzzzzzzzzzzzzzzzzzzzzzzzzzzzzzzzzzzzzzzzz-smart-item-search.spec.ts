import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Smart item search (client request, 21 Dec: "make it very easy for users to find the items"). On top of any words in
   any order, codes, barcodes, brand, category and attributes (18 Dec):
   1. A typing mistake: the Add item list and every other searchable list offer the close matches when nothing matches
      as typed, marked as such; Find items (F2) searches the corrected words and says so, with the words to use.
   2. The items used most on this kind of document come first among equal matches, marked "Often used"; an empty Find
      items opens on them.
   3. Each stock item shows what every store the user works in holds, not only the total.
   Each role from the first step to the last: Sales (invoice posted), Warehouse at Sharjah (transfer, Sharjah stores
   only), Owner (purchase order issued), HR (no item search). Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 }) // the books load after sign-in: slower late in a long run
}
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-5)
const QF = `QF${n}`, QS = `QS${n}`
const picker = (page: Page) => page.getByTestId('item-picker')
const search = async (page: Page, text: string) => {
  await picker(page).getByTestId('ip-search').fill(text)
  await expect(picker(page).getByTestId('ip-list')).toHaveAttribute('data-answered', text)
  await expect(picker(page).getByTestId('ip-list')).not.toHaveAttribute('aria-busy', 'true')
}
const choose = async (page: Page, sel: ReturnType<Page['getByTestId']>, typed: string, option: RegExp | string) => {
  await sel.click()
  await page.getByTestId('select-search-input').fill(typed)
  await page.getByTestId('select-search').getByRole('option', { name: option }).first().click()
}
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup (owner): a floodlight in three stores, and a socket moved often at Sharjah', async ({ page }) => {
  await signIn(page, 'layla')
  const post = async (path: string, data: object) => { const x = await page.request.post('/api' + path, { data }); expect(x.status(), `${path}: ${await x.text()}`).toBe(200); return x.json() }
  await post('/items', { sku: QF, name: `Quartzite Floodlight ${n}`, uom: 'PCS', brand: 'Philips', salePrice: '55', stdCost: '30',
    openingStock: { qty: '33', unitCost: '30', stores: [{ wh: 'WH-DXB-MAIN', qty: '20' }, { wh: 'WH-DXB-AQZ', qty: '5' }, { wh: 'WH-SHJ', qty: '8' }] } })
  await post('/items', { sku: QS, name: `Quartzite Socket ${n}`, uom: 'PCS', brand: 'MK', salePrice: '9', stdCost: '4' })
  for (let k = 0; k < 4; k++) await post('/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: QS, qty: 5, unitCost: 4 }] })
})

test('Sales, invoice: a misspelt customer and item are offered as close matches; Find items corrects the words and shows each store; the invoice posts', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  // a customer typed with a slip: the close match is offered and marked as such
  await page.getByTestId('so-customer').click()
  await page.getByTestId('select-search-input').fill('desert rsoe')
  await expect(page.getByTestId('select-search-close')).toContainText('No exact match for “desert rsoe”')
  await shot(page, 'sis-01-customer-close-match')
  await page.getByTestId('select-search').getByRole('option', { name: /Desert Rose Interiors/ }).first().click()
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText('Desert Rose Interiors')
  await choose(page, page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/)
  // the Add item list: two slips in the item's words
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('line-add-item').last().click()
  await page.getByTestId('select-search-input').fill(`quartzte flodlight ${n}`)
  await expect(page.getByTestId('select-search-close')).toBeVisible()
  const opt = page.getByTestId('select-search').getByRole('option', { name: new RegExp(QF) })
  await expect(opt).toHaveCount(1)
  await shot(page, 'sis-02-add-item-close-match')
  await opt.click()
  await expect(dr.getByTestId(`qty-${QF}`)).toBeVisible()
  // typed exactly, the list is as before: no close-match line
  await dr.getByTestId('line-add-item').last().click()
  await page.getByTestId('select-search-input').fill(`quartzite floodlight ${n}`)
  await expect(page.getByTestId('select-search').getByRole('option', { name: new RegExp(QF) })).toHaveCount(1)
  await expect(page.getByTestId('select-search-close')).toHaveCount(0)
  await page.keyboard.press('Escape')
  // Find items: the corrected words are searched, and said; each store's stock beside the item
  await page.getByTestId('line-find-items').click()
  // the server keeps the words it corrects with for a minute, so an item made just now may need that long when an earlier file searched
  await expect(async () => {
    await search(page, QF)
    await search(page, `quartzte ${n}`)
    await expect(picker(page).getByTestId('ip-corrected')).toContainText(`“quartzite ${n}”`, { timeout: 1000 })
  }).toPass({ timeout: 75_000, intervals: [5000] })
  await expect(picker(page).getByTestId(`ip-row-${QF}`)).toBeVisible()
  await expect(picker(page).getByTestId(`ip-stock-${QF}`)).toContainText('20 PCS in this store')
  await expect(picker(page).getByTestId(`ip-bywh-${QF}`)).toContainText('Dubai Al Quoz Store 5')
  await expect(picker(page).getByTestId(`ip-bywh-${QF}`)).toContainText('Dubai Main Warehouse 20')
  await shot(page, 'sis-03-find-items-corrected-and-stores')
  // the words to search instead, in one click
  await picker(page).getByTestId('ip-use-corrected').click()
  await expect(picker(page).getByTestId('ip-search')).toHaveValue(`quartzite ${n}`)
  await expect(picker(page).getByTestId('ip-list')).toHaveAttribute('data-answered', `quartzite ${n}`)
  await expect(picker(page).getByTestId('ip-corrected')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(picker(page)).toBeHidden()
  // the invoice posts with the item found
  await dr.getByTestId(`qty-${QF}`).fill('2')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await shot(page, 'sis-04-invoice-posted')
})

test('Warehouse, Sharjah transfer: an empty Find items opens most used first; the socket moved often leads, marked; only Sharjah stores are shown', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  await page.getByTestId('line-find-items').click()
  await expect(picker(page)).toBeVisible()
  await expect(picker(page).getByTestId('ip-most-used')).toBeVisible()
  await search(page, `quartzite ${n}`)
  const rows = picker(page).locator('[data-testid^="ip-row-"]')
  await expect(rows.first()).toHaveAttribute('data-testid', `ip-row-${QS}`)
  await expect(picker(page).getByTestId(`ip-often-${QS}`)).toHaveText('Often used')
  await expect(picker(page).getByTestId(`ip-row-${QF}`)).not.toContainText('Dubai')
  await shot(page, 'sis-05-transfer-most-used-first-sharjah-only')
  await picker(page).getByTestId(`ip-tick-${QS}`).check()
  await picker(page).getByTestId(`ip-qty-${QS}`).fill('3')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(page.getByTestId(`qty-${QS}`)).toHaveValue('3')
  await shot(page, 'sis-06-transfer-line-added')
})

test('Owner, purchase order: a slip in Find items is corrected and the order is issued; HR has no item search', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await choose(page, dr.getByRole('combobox').first(), 'coral', 'Coralline Cable Industries FZE')
  await page.getByTestId('line-find-items').click()
  await search(page, `quartzite sokcet ${n}`)
  await expect(picker(page).getByTestId('ip-corrected')).toContainText(`“quartzite socket ${n}”`)
  await expect(picker(page).getByTestId(`ip-row-${QS}`)).toBeVisible()
  await expect(picker(page).getByTestId(`ip-bywh-${QS}`)).toContainText('Sharjah Branch Warehouse 20')
  await shot(page, 'sis-07-po-corrected')
  await picker(page).getByTestId(`ip-tick-${QS}`).check()
  await picker(page).getByTestId(`ip-qty-${QS}`).fill('40')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(dr.getByTestId(`qty-${QS}`)).toHaveValue('40')
  await dr.getByRole('button', { name: 'Save', exact: true }).click()
  const confirm = page.getByTestId('buy-confirm-issue')
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5}/)
  await shot(page, 'sis-08-po-saved')
  // HR does not search items
  await page.context().clearCookies()
  await signIn(page, 'mariam')
  const r = await page.request.get(`/api/item-search?s=${encodeURIComponent(JSON.stringify({ q: 'quartzte', ctx: 'sell' }))}`)
  expect(r.status()).toBe(403)
})
