import { test, expect, devices, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 21 Dec ("instead of the exact item, can we search with category: it shows all the items under that category with
   cost, price, attributes, warehouse etc."): typing a category's name in Add item offers the category itself above the
   items. A tap on it opens Find items on that category as a table: one row per item, a column per attribute, the selling
   price, the cost (only for roles that may see buying prices) and the stock in each store. Ticks and quantities there
   add many lines at once. Exact item search stays as it was. Find items offers the same table once a category is chosen.
   Phone and desktop; Sales on an invoice, Owner on a purchase order, Warehouse on a transfer. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-5)
const CAT = `Whiteboard Markers ${n}`
const RED = `WM${n}R`, BLUE = `WM${n}B`, BLACK = `WM${n}K`
const sheet = (page: Page) => page.getByTestId('select-search')
const picker = (page: Page) => page.getByTestId('item-picker')
let catId = ''
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

/** Type the category name in Add item, take the category row, and wait for its table. */
const openCategory = async (page: Page, dr: ReturnType<Page['locator']>, typed: string, tap = false) => {
  const add = dr.getByTestId('line-add-item')
  if (tap) await add.tap(); else await add.click()
  await page.getByTestId('select-search-input').fill(typed)
  const row = sheet(page).getByTestId(`ss-cat-${catId}`)
  await expect(row).toContainText(CAT)
  await expect(row).toContainText('3 items')
  // the exact items are still listed under it
  await expect(sheet(page).getByRole('option', { name: new RegExp(RED) })).toBeVisible()
  return row
}

test('setup (owner): a whiteboard marker category with three colours, stock in two Dubai stores', async ({ page }) => {
  await signIn(page, 'layla')
  catId = (await post(page, '/item-categories', { name: CAT })).id
  for (const [sku, colour, main, aqz] of [[RED, 'Red', 20, 5], [BLUE, 'Blue', 12, 0], [BLACK, 'Black', 30, 8]] as const) {
    const stores = [{ wh: 'WH-DXB-MAIN', qty: String(main) }, ...(aqz ? [{ wh: 'WH-DXB-AQZ', qty: String(aqz) }] : [])]
    await post(page, '/items', { sku, name: `Edding ${n} Whiteboard Marker ${colour}`, uom: 'PCS', brand: 'Edding', catId, spec: { Colour: colour, Tip: 'Bullet' },
      salePrice: '9.5', stdCost: '4.25', openingStock: { qty: String(main + aqz), unitCost: '4.25', stores } })
  }
  // a second category with the same brand, so a search for the brand has two categories to choose from
  const perm = (await post(page, '/item-categories', { name: `Permanent Markers ${n}` })).id
  await post(page, '/items', { sku: `PM${n}K`, name: `Edding ${n} Permanent Marker Black`, uom: 'PCS', brand: 'Edding', catId: perm, salePrice: '7', stdCost: '3' })
})

test.describe('on a phone', () => {
  const { defaultBrowserType: _b, ...iphone } = devices['iPhone 13']
  test.use(iphone)
  test('Sales, invoice: "whiteboard" in Add item offers the category; its table shows colour, tip, price and stock per store but no cost; two ticked with quantities go in; the invoice saves', async ({ page }) => {
    await signIn(page, 'aisha')
    await page.goto('/#/sales/invoices')
    await page.getByTestId('inv-new').click()
    const dr = page.locator('.drawer').last()
    await page.getByTestId('so-customer').selectOption('c2')
    await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
    // a word from the middle of the name finds it too
    const row = await openCategory(page, dr, `markers ${n}`, true)
    await shot(page, 'cs-01-phone-category-in-add-item')
    await row.tap()
    await expect(sheet(page)).toHaveCount(0)
    const tb = picker(page).getByTestId('ip-cat-table')
    await expect(tb).toBeVisible()
    await expect(picker(page).getByTestId('ip-view-table')).toHaveAttribute('aria-pressed', 'true')
    for (const s of [RED, BLUE, BLACK]) await expect(tb.getByTestId(`ip-ct-row-${s}`)).toBeVisible()
    await expect(tb.locator('thead')).toContainText('Colour')
    await expect(tb.locator('thead')).toContainText('Tip')
    await expect(tb.getByTestId(`ip-ct-row-${RED}`)).toContainText('Red')
    await expect(tb.getByTestId(`ip-ct-price-${RED}`)).toContainText('9.50')
    await expect(tb.getByTestId('ip-ct-cost-head')).toHaveCount(0) // sales staff see no cost
    await expect(tb.getByTestId(`ip-ct-stock-${RED}-WH-DXB-MAIN`)).toHaveText('20')
    await expect(tb.getByTestId(`ip-ct-stock-${RED}-WH-DXB-AQZ`)).toHaveText('5')
    await expect(tb.getByTestId(`ip-ct-stock-${BLUE}-WH-DXB-AQZ`)).toHaveText('0')
    await shot(page, 'cs-02-phone-category-table-sales')
    await tb.getByTestId(`ip-ct-tick-${RED}`).tap()
    await tb.getByTestId(`ip-ct-tick-${BLACK}`).tap()
    await tb.getByTestId(`ip-ct-qty-${BLACK}`).fill('3')
    await expect(picker(page).getByTestId('ip-add-selected')).toContainText('(2)')
    await shot(page, 'cs-03-phone-two-ticked')
    await picker(page).getByTestId('ip-add-selected').tap()
    await expect(picker(page)).toHaveCount(0)
    await expect(dr.getByTestId(`qty-${RED}`)).toHaveValue('1')
    await expect(dr.getByTestId(`qty-${BLACK}`)).toHaveValue('3')
    await expect(dr.getByTestId(`qty-${BLUE}`)).toHaveCount(0)
    await dr.getByTestId('inv-save').tap()
    await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
    await expect(toast(page)).not.toHaveClass(/err/)
    await shot(page, 'cs-04-phone-invoice-saved')
  })
})

test('Owner, purchase order on a desktop: the category table shows the cost too; the exact item can still be picked from the same list; the order is issued', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await page.getByTestId('po-supplier').selectOption('s2')
  // exact item search as before: a tap on the blue marker adds it alone
  await openCategory(page, dr, 'whiteboard')
  await sheet(page).getByRole('option', { name: new RegExp(BLUE) }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(dr.getByTestId(`qty-${BLUE}`)).toHaveValue('1')
  const row = await openCategory(page, dr, CAT.toLowerCase())
  await row.click()
  const tb = picker(page).getByTestId('ip-cat-table')
  await expect(tb.getByTestId('ip-ct-cost-head')).toBeVisible()
  await expect(tb.getByTestId(`ip-ct-cost-${RED}`)).toContainText('4.25')
  await expect(tb.getByTestId(`ip-ct-price-${RED}`)).toContainText('9.50')
  await shot(page, 'cs-05-desktop-po-category-table-with-cost')
  // List shows the same items as the usual list; back to the table
  await picker(page).getByTestId('ip-view-list').click()
  await expect(picker(page).getByTestId('ip-cat-table')).toHaveCount(0)
  await expect(picker(page).getByTestId('ip-list')).toContainText(RED)
  await picker(page).getByTestId('ip-view-table').click()
  await tb.getByTestId(`ip-ct-tick-${RED}`).click()
  await tb.getByTestId(`ip-ct-qty-${RED}`).fill('24')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(dr.getByTestId(`qty-${RED}`)).toHaveValue('24')
  await expect(dr.getByTestId(`qty-${BLUE}`)).toHaveValue('1')
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  const confirm = page.getByTestId('buy-confirm-issue')
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5}/)
  await shot(page, 'cs-06-po-issued')
})

test('Find items: choosing the category under filters offers the table view as well', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('line-find-items').click()
  await expect(picker(page)).toBeVisible()
  await expect(picker(page).getByTestId('ip-view-table')).toHaveCount(0) // only once a category is chosen
  await picker(page).getByTestId('ip-search').fill(`edding ${n}`)
  await expect(picker(page).getByTestId('ip-list')).toHaveAttribute('data-answered', `edding ${n}`)
  await picker(page).getByTestId(`ip-f-cat-${catId}`).check()
  await picker(page).getByTestId('ip-view-table').click()
  await expect(picker(page).getByTestId(`ip-ct-row-${BLACK}`)).toBeVisible()
  await expect(picker(page).getByTestId(`ip-ct-row-PM${n}K`)).toHaveCount(0) // only the chosen category
  await expect(picker(page).getByTestId(`ip-ct-stock-${BLACK}-WH-DXB-AQZ`)).toHaveText('8')
  await shot(page, 'cs-07-find-items-category-table')
})

test('Warehouse, Sharjah transfer: the category table, with the cost only as the role allows; the lines are added', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  const dr = page.locator('.drawer').last()
  const row = await openCategory(page, dr, 'whiteboard')
  await row.click()
  const tb = picker(page).getByTestId('ip-cat-table')
  await expect(tb).toBeVisible()
  // the cost shows exactly when the server gives this role the stock cost (stores staff who may export stock see it)
  const it = await (await page.request.get(`/api/items/${BLUE}`)).json() as Row
  await expect(tb.getByTestId('ip-ct-cost-head')).toHaveCount(it.stdCost == null ? 0 : 1)
  await tb.getByTestId(`ip-ct-tick-${BLUE}`).click()
  await tb.getByTestId(`ip-ct-tick-${BLACK}`).click()
  await shot(page, 'cs-08-warehouse-transfer-category')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(dr.getByTestId(`qty-${BLUE}`)).toBeVisible()
  await expect(dr.getByTestId(`qty-${BLACK}`)).toBeVisible()
})

test('Other dropdowns are as before: the customer list offers no categories', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').click()
  await page.getByTestId('select-search-input').fill('whiteboard')
  await expect(sheet(page).locator('.ss-cat')).toHaveCount(0)
})
