import { test, expect, type Page, devices } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 28 Dec (client): "they are completely keyboard friendly, they use the mouse very rarely". Every document's lines are filled in
   from the keyboard: pick an item (type, arrows, Enter), the cursor lands on the description, Tab goes to the quantity, Enter
   starts a new line with its item list open, Backspace goes back and clears. The mouse works as before, and a phone too. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const n = String(process.ppid).padStart(5, '0') // one name for the whole run: a failed test starts a new worker
const A = `KBA${n}`, B = `KBB${n}`
const drawer = (page: Page) => page.locator('.drawer').last()
const list = (page: Page) => page.getByTestId('select-search')
const key = (page: Page, k: string) => page.keyboard.press(k)
/** typed at a person's speed: a scanner's leaves the cursor in the item list */
const type = (page: Page, s: string) => page.keyboard.type(s, { delay: 60 })
const on = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? '')
const at = (page: Page, id: string) => expect.poll(() => on(page), { message: `cursor on ${id}` }).toBe(id)
const open = async (page: Page, route: string, button: RegExp) => { await page.goto(route); await page.getByRole('button', { name: button }).first().click(); await expect(drawer(page).getByTestId('line-add-item')).toBeVisible() }

test.describe.configure({ mode: 'default' })
test.beforeEach(() => forgetBranches())

test('setup (owner): two items in stock', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [sku, name] of [[A, `Desk Lamp ${n}`], [B, `Wall Bracket ${n}`]]) {
    const r = await page.request.post('/api/items', { data: { sku, name, uom: 'PCS', salePrice: '10', stdCost: '4', units: [{ uom: 'BOX', factor: 10 }],
      openingStock: { qty: '900', unitCost: '4', stores: [{ wh: 'WH-DXB-MAIN', qty: '500' }, { wh: 'WH-SHJ', qty: '400' }] } } })
    expect(r.status(), await r.text()).toBe(200)
  }
})

for (const [who, route, button, tag] of [
  ['aisha', '/#/sales/quotations', /New quotation/, 'quotation'],
  ['aisha', '/#/sales/orders', /New sales order/, 'sales-order'],
  ['aisha', '/#/sales/invoices', /New invoice/, 'invoice'],
  ['layla', '/#/procurement/orders', /New purchase order/, 'purchase-order'],
  ['yousuf', '/#/inventory/transfers', /New transfer/, 'transfer'],
] as const) test(`${tag} (${who}): item, description, quantity, new line, back and clear, all from the keyboard`, async ({ page }) => {
  await signIn(page, who)
  await open(page, route, button)
  const d = drawer(page)
  await page.getByTestId('line-add-item').last().focus()
  await key(page, 'Enter'); await expect(list(page)).toBeVisible()
  await type(page, `desk lamp ${n}`)
  await shot(page, `${tag}-1-find-item`)
  await key(page, 'Enter')
  await at(page, `desc-${A}`)
  await shot(page, `${tag}-2-description`)
  await type(page, 'White')
  await key(page, 'Tab'); await at(page, `qty-${A}`)
  await type(page, '5'); await expect(d.getByTestId(`qty-${A}`)).toHaveValue('5')
  await key(page, 'Tab'); await at(page, `uom-${A}`)
  await key(page, 'Shift+Tab'); await at(page, `qty-${A}`)
  // Enter: a new line, its list open
  await key(page, 'Enter')
  await expect(d.getByTestId('line-new')).toBeVisible(); await expect(list(page)).toBeVisible()
  await shot(page, `${tag}-3-new-line`)
  await type(page, B); await key(page, 'Enter')
  await at(page, `desc-${B}`); await expect(d.getByTestId('line-new')).toHaveCount(0)
  await key(page, 'Tab'); await type(page, '7')
  await expect(d.getByTestId(`qty-${B}`)).toHaveValue('7')
  await shot(page, `${tag}-4-second-line`)
  // Backspace: clears the quantity, then goes back to the description
  await key(page, 'Backspace'); await expect(d.getByTestId(`qty-${B}`)).toHaveValue('')
  await key(page, 'Backspace'); await at(page, `desc-${B}`)
  await key(page, 'Tab'); await type(page, '7')
  // Enter twice with nothing picked: the lines are done, no item goes in by accident
  await key(page, 'Enter'); await expect(d.getByTestId('line-new')).toBeVisible(); await expect(page.getByTestId('select-search-input')).toBeFocused()
  await key(page, 'Enter'); await expect(d.getByTestId('line-new')).toHaveCount(0)
  await expect(d.locator('tr[data-sku]')).toHaveCount(2)
  expect(await on(page)).not.toBe('BODY')
  // Backspace on the empty new line goes back to the line above
  await d.getByTestId(`qty-${B}`).focus(); await key(page, 'Enter'); await expect(d.getByTestId('line-new')).toBeVisible(); await expect(page.getByTestId('select-search-input')).toBeFocused()
  await key(page, 'Backspace'); await expect(d.getByTestId('line-new')).toHaveCount(0); await expect(list(page)).toHaveCount(0)
  expect(await page.evaluate(() => !!document.activeElement?.closest('tr[data-sku]'))).toBe(true)
  // Enter on an earlier line goes down, as before
  await d.getByTestId(`qty-${A}`).focus(); await key(page, 'Enter'); await at(page, `qty-${B}`)
  // Ctrl+D takes the line off, with Undo
  await key(page, 'Control+d'); await expect(d.locator('tr[data-sku]')).toHaveCount(1); await expect(d.getByTestId('lines-undo')).toBeVisible()
  await at(page, `desc-${A}`)
  await expect(d.getByTestId(`desc-${A}`)).toHaveValue('White')
  // Ctrl+Z straight after brings it back as it was; Shift+Enter goes up a line, and typing replaces what is there
  await key(page, 'Control+z'); await expect(d.getByTestId(`qty-${B}`)).toHaveValue('7'); await at(page, `desc-${B}`)
  await key(page, 'Tab'); await at(page, `qty-${B}`); await key(page, 'Shift+Enter'); await at(page, `qty-${A}`)
  await type(page, '9'); await expect(d.getByTestId(`qty-${A}`)).toHaveValue('9')
  // the last line of all removed: the cursor is in the item list, and Ctrl+Z still brings it back
  await key(page, 'Control+d'); await at(page, `desc-${B}`); await key(page, 'Control+d'); await expect(d.locator('tr[data-sku]')).toHaveCount(0); await at(page, 'line-add-item')
  await key(page, 'Control+z'); await expect(d.locator('tr[data-sku]')).toHaveCount(1); await at(page, `desc-${B}`)
  // further back, a step at a time, and forward again
  await key(page, 'Control+z'); await expect(d.locator('tr[data-sku]')).toHaveCount(2); await expect(d.getByTestId(`qty-${A}`)).toHaveValue('9')
  await key(page, 'Control+z'); await expect(d.getByTestId(`qty-${A}`)).toHaveValue('5')
  await key(page, 'Control+y'); await expect(d.getByTestId(`qty-${A}`)).toHaveValue('9')
  await key(page, 'Control+Shift+Z'); await expect(d.locator('tr[data-sku]')).toHaveCount(1); await expect(d.getByTestId(`qty-${B}`)).toHaveValue('7')
  await shot(page, `${tag}-5-undo-redo`)
})

for (const [who, route, button, tag] of [
  ['layla', '/#/finance/bills', 'bill-new', 'purchase-bill'],
  ['layla', '/#/procurement/rfqs', 'rfq-new', 'rfq'],
  ['yousuf', '/#/procurement/requests', 'mr-new', 'material-request'],
  ['aisha', '/#/sales/enquiries', 'enq-new', 'enquiry'],
  ['yousuf', '/#/sales/orders', 'dn-new', 'delivery'],
  ['yousuf', '/#/procurement/receipts', 'grn-new', 'goods-receipt'],
] as const) test(`${tag} (${who}): two items one after the other from the keyboard`, async ({ page }) => {
  await signIn(page, who); await page.goto(route); await page.getByTestId(button).click()
  // a receipt asks first what it is made from
  const alone = page.getByTestId('pick-without-btn'); await expect(alone.or(page.getByTestId('line-add-item')).first()).toBeVisible(); if (await alone.isVisible()) await alone.click()
  await expect(page.getByTestId('line-add-item').last()).toBeVisible()
  // a request for quotation and a material request are written on their list, not in a panel
  const d = page.locator('body')
  await page.getByTestId('line-add-item').last().focus()
  await type(page, A); await key(page, 'Enter'); await at(page, `desc-${A}`)
  await key(page, 'Tab'); await at(page, `qty-${A}`); await type(page, '5'); await key(page, 'Enter')
  await expect(d.getByTestId('line-new')).toBeVisible(); await type(page, B); await key(page, 'Enter'); await at(page, `desc-${B}`)
  await key(page, 'Tab'); await type(page, '7')
  await expect(d.getByTestId(`qty-${A}`)).toHaveValue('5'); await expect(d.getByTestId(`qty-${B}`)).toHaveValue('7')
  await shot(page, `${tag}-two-lines`)
})

test('wrong item picked: Backspace takes it off and opens the list again', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, '/#/sales/orders', /New sales order/)
  const d = drawer(page)
  await page.getByTestId('line-add-item').last().focus()
  await type(page, A); await key(page, 'Enter'); await at(page, `desc-${A}`)
  await key(page, 'Backspace') // an item with no description of its own: nothing to clear
  if (await d.locator('tr[data-sku]').count()) await key(page, 'Backspace')
  await expect(d.locator('tr[data-sku]')).toHaveCount(0); await expect(list(page)).toBeVisible()
  await type(page, B); await key(page, 'Tab') // Tab takes the row found too
  await at(page, `desc-${B}`)
})

test('a scanner: barcodes go in one after another without leaving the item list', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, '/#/sales/orders', /New sales order/)
  await page.getByTestId('line-add-item').last().focus()
  for (const c of [A, B, A]) { await page.keyboard.type(c, { delay: 3 }); await key(page, 'Enter'); await expect(list(page)).toHaveCount(0) }
  await at(page, 'line-add-item')
  await expect(drawer(page).getByTestId(`qty-${A}`)).toHaveValue('2'); await expect(drawer(page).getByTestId(`qty-${B}`)).toHaveValue('1')
})

test('the mouse works as before: click the list, click an item, click a quantity', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, '/#/sales/orders', /New sales order/)
  const d = drawer(page)
  for (const s of [A, B]) {
    await d.getByTestId('line-add-item').click(); await page.getByTestId('select-search-input').fill(s)
    await list(page).locator(`[data-rec-value="${s}"]`).click(); await expect(d.getByTestId(`qty-${s}`)).toBeVisible()
  }
  await d.getByTestId(`qty-${A}`).click(); await d.getByTestId(`qty-${A}`).fill('4')
  await d.getByRole('button', { name: `Remove ${B}` }).click(); await expect(d.locator('tr[data-sku]')).toHaveCount(1)
  await expect(d.getByTestId(`qty-${A}`)).toHaveValue('4')
})

test('a whole sales order without the mouse: customer, items, save and submit', async ({ page }) => {
  await signIn(page, 'aisha'); await page.goto('/#/sales/orders')
  const b = page.getByRole('button', { name: /New sales order/ }).first(); await b.focus(); await key(page, 'Enter')
  const d = drawer(page)
  await expect(d.getByTestId('so-customer')).toBeVisible()
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.drawer-body') && document.activeElement?.matches('input, select, textarea'))).toBe(true)
  await shot(page, 'whole-1-opens-in-first-box')
  for (let i = 0; i < 15 && await on(page) !== 'so-customer'; i++) await key(page, 'Tab')
  await at(page, 'so-customer')
  await key(page, 'ArrowDown'); await expect(list(page)).toBeVisible()
  await key(page, 'ArrowDown'); await key(page, 'Enter')
  await expect(d.getByTestId('so-customer')).not.toHaveValue('')
  const cust = await d.getByTestId('so-customer').inputValue(); expect(cust).not.toBe('__new__')
  for (let i = 0; i < 40 && await on(page) !== 'line-add-item'; i++) await key(page, 'Tab')
  await at(page, 'line-add-item')
  await type(page, A); await key(page, 'Enter'); await at(page, `desc-${A}`)
  await key(page, 'Tab'); await type(page, '3'); await key(page, 'Enter')
  await type(page, B); await key(page, 'Enter'); await at(page, `desc-${B}`); await key(page, 'Tab'); await type(page, '2')
  await shot(page, 'whole-2-filled')
  await key(page, 'Control+a')
  await expect(page.locator('.toast').last()).toContainText(/SO-|saved|draft|confirmed/i)
  await shot(page, 'whole-3-saved')
})

test('journal (layla): Enter adds a line, an empty last line ends the lines, Ctrl+D removes', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/home'); await expect(page.getByTestId('user-menu')).toBeVisible()
  await key(page, 'F7')
  const d = drawer(page); await expect(d.getByTestId('jv-dr-0')).toBeVisible()
  await d.getByTestId('jv-dr-0').focus(); await type(page, '100'); await key(page, 'Enter'); await at(page, 'jv-dr-1')
  await key(page, 'Tab'); await at(page, 'jv-cr-1'); await type(page, '60'); await key(page, 'Enter')
  await expect(d.getByTestId('jv-dr-2')).toBeVisible()
  await expect.poll(() => on(page)).toMatch(/Account line 3/)
  await type(page, 'bank'); await expect(list(page)).toBeVisible(); await shot(page, 'journal-account-by-typing'); await key(page, 'Enter')
  await d.getByTestId('jv-cr-2').focus(); await type(page, '40'); await key(page, 'Backspace'); await key(page, 'Backspace')
  await expect(d.getByTestId('jv-cr-2')).toHaveValue(''); await key(page, 'Backspace'); await at(page, 'jv-dr-2')
  await key(page, 'Control+d'); await expect(d.getByTestId('jv-dr-2')).toHaveCount(0)
})

test('expense claim (layla): line by line', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/hr/claims')
  await page.getByRole('button', { name: /New (expense )?claim/i }).first().click()
  const d = drawer(page); await d.getByTestId('claim-desc-0').focus(); await type(page, 'Taxi'); await key(page, 'Enter')
  await at(page, 'claim-desc-1'); await shot(page, 'claim-new-line')
  await key(page, 'Backspace'); await expect(d.getByTestId('claim-desc-1')).toHaveCount(0)
})

test('Arabic: the same keys, and the new line reads from the right', async ({ page }) => {
  await signIn(page, 'aisha'); await page.goto('/#/sales/orders'); await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.locator('main .btn-primary').first().click()
  await page.getByTestId('line-add-item').last().focus(); await type(page, A); await key(page, 'Enter'); await at(page, `desc-${A}`)
  await key(page, 'Tab'); await at(page, `qty-${A}`); await key(page, 'Enter'); await expect(page.getByTestId('line-new')).toBeVisible()
  await shot(page, 'arabic-new-line')
  await key(page, 'Escape'); await key(page, 'Escape'); await page.getByTestId('discard-yes').click().catch(() => {})
  await page.getByTestId('lang-toggle').click()
})

test('phone: nothing jumps by itself, and Enter goes to Add item as before', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent, baseURL: 'http://localhost:4100' })).newPage()
  await signIn(page, 'aisha'); await open(page, '/#/sales/orders', /New sales order/)
  await shot(page, 'phone-1-open')
  await page.getByTestId('line-add-item').last().tap(); await page.getByTestId('select-search-input').fill(A)
  await shot(page, 'phone-2-list')
  await list(page).locator(`[data-rec-value="${A}"]`).tap(); await expect(page.getByTestId(`qty-${A}`)).toBeVisible()
  expect(await on(page)).not.toBe(`desc-${A}`)
  await page.getByTestId(`qty-${A}`).tap(); await page.getByTestId(`qty-${A}`).fill('6'); await shot(page, 'phone-3-line'); await key(page, 'Enter')
  await at(page, 'line-add-item'); await expect(page.getByTestId('line-new')).toHaveCount(0)
  await page.context().close()
})

test('Help lists the keys', async ({ page }) => {
  await signIn(page, 'aisha'); await page.goto('/#/sales/orders'); await page.getByTestId('help-btn').click()
  await expect(page.getByTestId('help-line-keys')).toContainText('Ctrl+D'); await page.getByTestId('help-line-keys').scrollIntoViewIfNeeded(); await shot(page, 'help-keys')
})

test('journal (layla): Ctrl+Z and Ctrl+Y on its lines too, and a removed line comes back', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/home'); await expect(page.getByTestId('user-menu')).toBeVisible()
  await key(page, 'F7')
  const dr = (i: number) => drawer(page).getByTestId(`jv-dr-${i}`)
  await dr(0).focus(); await type(page, '250'); await key(page, 'Enter'); await at(page, 'jv-dr-1'); await key(page, 'Enter')
  await dr(1).focus(); await type(page, '75'); await expect(dr(1)).toHaveValue('75'); await key(page, 'Control+z'); await expect(dr(1)).toHaveValue(''); await expect(dr(0)).toHaveValue('250')
  await key(page, 'Control+y'); await expect(dr(1)).toHaveValue('75')
  await drawer(page).locator('[data-grid-add]').first().click(); await expect(dr(2)).toBeVisible()
  await dr(0).focus(); await key(page, 'Control+d'); await expect(dr(2)).toHaveCount(0); await expect(dr(0)).toHaveValue('75')
  await key(page, 'Control+z'); await expect(dr(2)).toBeVisible(); await expect(dr(0)).toHaveValue('250')
})

test('the user manual has the keys, and how to edit, delete, undo and redo', async ({ page }) => {
  await signIn(page, 'aisha'); await page.goto('/#/reports/help')
  await page.getByPlaceholder(/Search the manual/).fill('Ctrl+Y')
  await expect(page.locator('#help-guide-keys')).toContainText('Ctrl+D'); await expect(page.getByTestId('manual-flow-keyboard-entry')).toContainText('Undo and redo')
  await page.getByTestId('manual-flow-keyboard-entry').scrollIntoViewIfNeeded(); await shot(page, 'manual-workflow')
  await page.locator('#help-guide-keys').scrollIntoViewIfNeeded(); await shot(page, 'manual-keys')
})

test('Insert, Ctrl+H and Alt+O: an item above the line, the price history and the item itself', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, '/#/sales/orders', /New sales order/)
  const d = drawer(page)
  await page.getByTestId('line-add-item').last().focus()
  await type(page, A); await key(page, 'Enter'); await at(page, `desc-${A}`)
  await key(page, 'Insert'); await at(page, 'line-add-item'); await type(page, B); await key(page, 'Enter'); await at(page, `desc-${B}`)
  expect(await d.locator('tr[data-sku]').evaluateAll(r => r.map(x => (x as HTMLElement).dataset.sku))).toEqual([B, A])
  await expect(d.getByTestId(`price-hist-${B}`)).toBeVisible()
  await key(page, 'Control+h'); await expect(d.getByTestId(`price-hist-${B}`)).toHaveAttribute('aria-expanded', 'true')
  await shot(page, 'price-history-by-key'); await key(page, 'Escape'); await at(page, `desc-${B}`)
  await d.getByTestId(`qty-${A}`).focus(); const [tab] = await Promise.all([page.waitForEvent('popup'), key(page, 'Alt+o')])
  await expect(tab.getByText(`Desk Lamp ${n}`).first()).toBeVisible(); await tab.close()
  await expect(d.locator('tr[data-sku]')).toHaveCount(2) // the order is still there
})
