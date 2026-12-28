import { test, expect, type Page, devices } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 28 Dec (client, on an iPhone): "While I'm trying to enter here from phone it's going to search text box". In Find items, a
   digit typed in the quantity box beside an item jumped to the search box: the row took every key as the start of a new search.
   Here every key is pressed one by one, as a person types (fill() sets the value without a key, so older tests never met it):
   - phone, every document that has Find items, each as the role that raises it: the quantity stays in its box, the cursor stays
     there, the search stays as it was, and the document gets the quantity typed.
   - computer: the same, with a decimal, Enter in the box (it used to take the item out again), the unit list and the − / + buttons by
     keyboard. Typing on the row itself still starts a search, and Ctrl+Enter still adds.
   - lists: Enter on a row's own button does that button's work only; it does not open the row as well. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const n = String(Date.now()).slice(-5)
const SKU = `KEY${n}`
const drawer = (page: Page) => page.locator('.drawer').last()
const findItem = async (page: Page) => {
  await drawer(page).getByTestId('line-find-items').click()
  await page.getByTestId('ip-search').fill(SKU)
  await expect(page.getByTestId('ip-list')).toHaveAttribute('data-answered', SKU)
}

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup (owner): an item sold by the piece and the box, in two stores', async ({ page }) => {
  await signIn(page, 'layla')
  const r = await page.request.post('/api/items', { data: { sku: SKU, name: `Keyboard Test Lamp ${n}`, uom: 'PCS', salePrice: '10', stdCost: '4', units: [{ uom: 'BOX', factor: 10 }],
    openingStock: { qty: '900', unitCost: '4', stores: [{ wh: 'WH-DXB-MAIN', qty: '500' }, { wh: 'WH-SHJ', qty: '400' }] } } })
  expect(r.status(), await r.text()).toBe(200)
})

for (const [who, route, button, tag] of [
  ['aisha', '/#/sales/quotations', /New quotation/, 'quotation'],
  ['aisha', '/#/sales/orders', /New sales order/, 'sales-order'],
  ['aisha', '/#/sales/invoices', /New invoice/, 'invoice'],
  ['layla', '/#/procurement/orders', /New purchase order/, 'purchase-order'],
  ['yousuf', '/#/inventory/transfers', /New transfer/, 'transfer'],
] as const) test(`phone, ${tag} (${who}): the quantity is typed in its own box`, async ({ browser }) => {
  const ctx = await browser.newContext({ ...IPHONE, timezoneId: 'Asia/Dubai' })
  const page = await ctx.newPage()
  await signIn(page, who)
  await page.goto(route)
  await page.getByRole('button', { name: button }).first().click()
  await findItem(page)
  await page.getByTestId(`ip-add1-${SKU}`).tap()
  const qty = page.getByTestId(`ip-qty-${SKU}`)
  await qty.tap()
  await qty.selectText()
  await page.keyboard.press('2')
  await page.keyboard.press('5')
  await shot(page, `keys-phone-${tag}`)
  await expect(page.getByTestId('ip-search')).toHaveValue(SKU)
  await expect(qty).toBeFocused()
  await expect(qty).toHaveValue('25')
  await page.getByTestId('ip-add-selected').tap()
  await expect(drawer(page).getByTestId(`qty-${SKU}`)).toHaveValue('25')
  await ctx.close()
})

test('computer, invoice (aisha): decimals, Enter, the unit list and the buttons keep the item; the row still searches', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await findItem(page)
  await page.getByTestId(`ip-tick-${SKU}`).check()
  const qty = page.getByTestId(`ip-qty-${SKU}`), find = page.getByTestId('ip-search')
  await qty.click(); await qty.selectText()
  await page.keyboard.type('12.05')
  await expect(qty).toHaveValue('12.05')
  await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace')
  await expect(qty).toHaveValue('12')
  // Enter in the box keeps the item
  await page.keyboard.press('Enter')
  await expect(qty).toHaveValue('12')
  await shot(page, 'keys-computer-list')
  // the unit list by keyboard
  const uom = page.getByTestId(`ip-uom-${SKU}`)
  await uom.focus(); await page.keyboard.press('b')
  await expect(find).toHaveValue(SKU)
  await expect(uom).toBeFocused()
  await uom.selectOption('BOX')
  // Space on + adds one, and does not take the item out
  // (the − / + buttons show on a narrow window only)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId(`ip-inc-${SKU}`).focus(); await page.keyboard.press('Space')
  await expect(qty).toHaveValue('13')
  await page.keyboard.press('Enter')
  await expect(qty).toHaveValue('14')
  await page.setViewportSize({ width: 1440, height: 900 })
  // on the row itself a letter still starts a new search, and Ctrl+Enter still adds
  await page.getByTestId(`ip-row-${SKU}`).focus(); await page.keyboard.press('k')
  await expect(find).toBeFocused()
  await find.fill(SKU)
  await expect(page.getByTestId('ip-list')).toHaveAttribute('data-answered', SKU)
  await qty.click(); await page.keyboard.press('Control+Enter')
  await expect(page.getByTestId('item-picker')).toHaveCount(0)
  await expect(drawer(page).getByTestId(`qty-${SKU}`)).toHaveValue('14')
  await expect(drawer(page).getByTestId(`uom-${SKU}`)).toHaveValue('BOX')
})

test('computer, lists (layla): Enter on a row button does not also open the row', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  const more = page.getByTestId('row-more').first()
  await expect(more).toBeVisible()
  await more.focus(); await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.drawer')).toHaveCount(0)
  // the row itself still opens with Enter
  await page.locator('tr.clickable').first().focus(); await page.keyboard.press('Enter')
  await expect(page.locator('.drawer').first()).toBeVisible()
})
