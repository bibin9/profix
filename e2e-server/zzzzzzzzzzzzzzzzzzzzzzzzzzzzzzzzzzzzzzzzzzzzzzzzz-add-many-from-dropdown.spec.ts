import { test, expect, devices, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 21 Dec ("still it's not coming the way I want", a phone screenshot of Add item): the smart item picker works in the
   Add item list itself, on a phone too. Each item has a tick box and an (i); the (i) opens the item's preview under its row
   (the selling or buying insight for the document's party, then stock, prices and unit); ticked items go in together with
   "Add N items". A tap on a row with nothing ticked still adds that one item at once, as before; with items ticked it ticks.
   Keyboard: Ctrl+Space or Insert ticks, Ctrl+I opens the preview, Ctrl+Enter adds. Screenshots go to SHOTS_DIR when set. */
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
const RED = `QM${n}R`, BLUE = `QM${n}B`, BLACK = `QM${n}K`
const WORD = `quillmark ${n}`
const sheet = (page: Page) => page.getByTestId('select-search')
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup (owner): three markers, 20 of each in Dubai Main; Desert Rose bought the red one at 12.00', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [sku, colour] of [[RED, 'Red'], [BLUE, 'Blue'], [BLACK, 'Black']] as const)
    await post(page, '/items', { sku, name: `Quillmark ${n} Marker ${colour}`, uom: 'PCS', brand: 'Deli', salePrice: '15', stdCost: '6',
      openingStock: { qty: '20', unitCost: '6', stores: [{ wh: 'WH-DXB-MAIN', qty: '20' }] } })
  await post(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: RED, qty: '2', unitPrice: '12' }] })
})

test.describe('on a phone', () => {
  const { defaultBrowserType: _b, ...iphone } = devices['iPhone 13']
  test.use(iphone)
  test('Sales: in the Add item sheet, (i) shows the red marker\'s last rate to this customer and its stock; two ticked go in with Add 2 items; a tap with none ticked adds one; the invoice saves', async ({ page }) => {
    await signIn(page, 'aisha')
    await page.goto('/#/sales/invoices')
    await page.getByTestId('inv-new').click()
    const dr = page.locator('.drawer').last()
    await page.getByTestId('so-customer').selectOption('c2')
    await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
    await dr.getByTestId('line-add-item').tap()
    await expect(sheet(page)).toHaveClass(/ss-sheet/)
    await page.getByTestId('select-search-input').fill(WORD)
    await expect(sheet(page).getByTestId('ss-multi-hint')).toBeVisible()
    await expect(sheet(page).getByTestId('ss-add-many')).toHaveCount(0) // only once something is ticked
    await shot(page, 'am-01-phone-sheet-ticks-and-i')
    await sheet(page).getByTestId(`ss-info-${RED}`).tap()
    const pv = sheet(page).getByTestId(`ss-preview-${RED}`)
    await expect(pv.getByTestId('item-insight')).toHaveAttribute('data-mode', 'sales')
    await expect(pv.getByTestId('ii-last-rate')).toContainText('12.00')
    await expect(pv.getByTestId('ii-available')).toContainText('18')
    await expect(pv.getByTestId(`ss-summary-${RED}`)).toBeVisible()
    await expect(pv.getByTestId('ii-latest-cost')).toHaveCount(0) // sales staff see no cost
    await shot(page, 'am-02-phone-preview-in-the-list')
    await sheet(page).getByTestId(`ss-info-${RED}`).tap()
    await expect(pv).toHaveCount(0)
    await sheet(page).getByTestId(`ss-tick-${RED}`).tap()
    // with one ticked, a tap on another row ticks it instead of adding it alone
    await sheet(page).getByRole('option', { name: new RegExp(BLUE) }).tap()
    await expect(sheet(page).getByTestId(`ss-tick-${BLUE}`)).toHaveAttribute('aria-checked', 'true')
    await expect(sheet(page).getByTestId('ss-multi-count')).toHaveText('2 items selected')
    await expect(sheet(page).getByTestId('ss-add-many')).toHaveText('Add 2 items')
    await shot(page, 'am-03-phone-two-ticked')
    await sheet(page).getByTestId('ss-add-many').tap()
    await expect(sheet(page)).toHaveCount(0)
    await expect(toast(page)).toContainText('2 items added')
    await expect(dr.getByTestId(`qty-${RED}`)).toHaveValue('1')
    await expect(dr.getByTestId(`qty-${BLUE}`)).toHaveValue('1')
    // nothing ticked: a tap on a row adds that one item at once, as before
    await dr.getByTestId('line-add-item').tap()
    await page.getByTestId('select-search-input').fill(WORD)
    await sheet(page).getByRole('option', { name: new RegExp(BLACK) }).tap()
    await expect(sheet(page)).toHaveCount(0)
    await expect(dr.getByTestId(`qty-${BLACK}`)).toHaveValue('1')
    await shot(page, 'am-04-phone-three-lines')
    await dr.getByTestId('inv-save').tap()
    await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
    await expect(toast(page)).not.toHaveClass(/err/)
    await shot(page, 'am-05-phone-invoice-saved')
  })
})

test('Owner, purchase order on a desktop: keyboard ticks (Ctrl+Space, Insert), Ctrl+I opens the buying preview, Ctrl+Enter adds; Select all shown adds to lines already there; the order is issued', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await page.getByTestId('po-supplier').selectOption('s2')
  await dr.getByTestId('line-add-item').click()
  const box = page.getByTestId('select-search-input')
  await box.fill(WORD)
  await expect(sheet(page)).not.toHaveClass(/ss-sheet/)
  const first = await sheet(page).locator('[role="option"][data-active="true"]').getAttribute('data-rec-value')
  await box.press('Control+ ')
  await box.press('ArrowDown')
  await box.press('Insert')
  await expect(sheet(page).getByTestId('ss-multi-count')).toHaveText('2 items selected')
  await box.press('Control+i')
  const second = await sheet(page).locator('[role="option"][data-active="true"]').getAttribute('data-rec-value')
  const pv = sheet(page).getByTestId(`ss-preview-${second}`)
  await expect(pv.getByTestId('item-insight')).toHaveAttribute('data-mode', 'purchase')
  await expect(pv.getByTestId('ii-sold30')).toBeVisible()
  await shot(page, 'am-06-desktop-po-keyboard-preview')
  await box.press('Control+Enter')
  await expect(sheet(page)).toHaveCount(0)
  await expect(dr.getByTestId(`qty-${first}`)).toHaveValue('1')
  await expect(dr.getByTestId(`qty-${second}`)).toHaveValue('1')
  await dr.getByTestId('line-add-item').click()
  await page.getByTestId('select-search-input').fill(WORD)
  await sheet(page).getByTestId('ss-select-all').click()
  await expect(sheet(page).getByTestId('ss-add-many')).toHaveText('Add 3 items')
  await shot(page, 'am-07-desktop-select-all-shown')
  await sheet(page).getByTestId('ss-add-many').click()
  for (const s of [RED, BLUE, BLACK]) await expect(dr.getByTestId(`qty-${s}`)).toHaveValue(s === first || s === second ? '2' : '1')
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  const confirm = page.getByTestId('buy-confirm-issue')
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5}/)
  await shot(page, 'am-08-po-issued')
})

test('Warehouse, Sharjah transfer: ticks and (i) too, with the item\'s details but no selling or buying insight; HR has no document lines', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('line-add-item').click()
  await page.getByTestId('select-search-input').fill(WORD)
  await sheet(page).getByTestId(`ss-info-${BLUE}`).click()
  const pv = sheet(page).getByTestId(`ss-preview-${BLUE}`)
  await expect(pv.getByTestId(`ss-summary-${BLUE}`)).toBeVisible()
  await expect(pv.getByTestId('item-insight')).toHaveCount(0)
  await sheet(page).getByTestId(`ss-tick-${BLUE}`).click()
  await sheet(page).getByTestId(`ss-tick-${BLACK}`).click()
  await shot(page, 'am-09-warehouse-transfer')
  await sheet(page).getByTestId('ss-add-many').click()
  await expect(dr.getByTestId(`qty-${BLUE}`)).toBeVisible()
  await expect(dr.getByTestId(`qty-${BLACK}`)).toBeVisible()
  await signIn(page, 'mariam')
  await page.goto('/#/sales/invoices')
  await expect(page.getByTestId('inv-new')).toHaveCount(0)
})

test('Other dropdowns are as before: the customer list on an invoice has no tick boxes or Add button', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').click()
  await expect(sheet(page)).toBeVisible()
  await expect(sheet(page).getByTestId('ss-multi-bar')).toHaveCount(0)
  await expect(sheet(page).locator('.ss-tick')).toHaveCount(0)
  await page.getByTestId('select-search-input').fill('desert')
  await page.getByTestId('select-search-input').press('Enter')
  await expect(page.getByTestId('so-customer')).toHaveValue('c2')
})
