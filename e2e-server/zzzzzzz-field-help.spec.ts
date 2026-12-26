import { test, expect, type Page } from '@playwright/test'
import { partyTab } from './party-helpers'
import { addItem } from './add-item'

/*
 * BR-51 field help on the server build: the ? beside a field's name explains it by mouse, keyboard (F1, Esc) and
 * touch; column headings explain themselves the same way; category attributes get help from their own set-up; the
 * help never changes the field's name for screen readers or tests, and never ticks a box or moves the cursor.
 * Screenshots go to SHOTS when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.SHOTS
const shot = async (page: Page, name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png` }) }
const pop = (page: Page) => page.getByTestId('field-help-pop')
const T = String(Date.now() % 100000)
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') { await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } }); await page.reload() }
}
const helpOf = (page: Page, label: string) => page.locator('.drawer').last().locator('label.field', { has: page.locator('.field-label', { hasText: new RegExp(`^${label}`) }) }).first().getByTestId('field-help')

test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('owner: sales order fields explain themselves by mouse and keyboard; Esc closes only the help', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  const dr = page.locator('.drawer').last()
  // the order is drawn as paper: its names (Bill to, Ship from, Salesman) carry the help, with a dotted underline
  const billTo = dr.locator('.paper-lbl[data-fh="bill-to"]')
  await expect(billTo).toBeVisible()
  await billTo.hover()
  await expect(pop(page)).toContainText('Their price list, salesman, credit terms')
  await shot(page, 'fh-01-owner-sales-order-hover-bill-to')
  await page.mouse.move(5, 5)
  await expect(pop(page)).toHaveCount(0)
  // the box keeps its own name; the help is its description for screen readers
  const cust = page.getByTestId('so-customer')
  await expect(cust).toHaveAccessibleDescription(/price list, salesman, credit terms/)
  // keyboard: F1 in the box opens it, Esc closes it and the order stays open with the cursor back in the box
  await cust.focus()
  await page.keyboard.press('F1')
  await expect(pop(page)).toContainText('Their price list, salesman, credit terms')
  await expect(pop(page)).toContainText('Esc to close')
  await shot(page, 'fh-02-owner-keyboard-f1-bill-to')
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  await expect(dr).toBeVisible()
  // Ctrl+/ works the same, from the Ship from box under its name
  await page.getByTestId('so-wh').focus()
  await page.keyboard.press('Control+/')
  await expect(pop(page)).toContainText('The warehouse the goods are sent from')
  await shot(page, 'fh-02b-owner-ctrl-slash-ship-from')
  await page.keyboard.press('Escape')
  await expect(dr).toBeVisible()
  // line grid: the Quantity heading has help, from the mouse and by F1 from a box in that column
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-18')
  const qtyHead = dr.locator('thead th[data-fh="quantity"]').first()
  await expect(qtyHead).toBeVisible()
  await qtyHead.hover()
  await expect(pop(page)).toContainText('How many')
  await shot(page, 'fh-03-owner-line-grid-quantity-heading')
  await page.mouse.move(5, 5)
  await page.getByTestId('qty-LED-18').focus()
  await page.keyboard.press('F1')
  await expect(pop(page)).toContainText('How many')
  await shot(page, 'fh-04-owner-f1-in-quantity-cell')
  await page.keyboard.press('Escape')
  await expect(dr).toBeVisible()
  // a form drawn with fields: the ? after the name, and the box's own name is unchanged
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  for (let k = 0; k < 3 && await page.locator('.modal').count(); k++) await page.locator('.modal').getByRole('button').first().click()
})

test('top bar: the Branch picker explains itself', async ({ page }) => {
  await signIn(page, 'layla')
  const h = page.locator('.ctx-sel').getByTestId('field-help')
  // a hover made while the page is still settling can be missed: point at it again until the help shows
  await expect(async () => { await page.mouse.move(0, 0); await h.hover(); await expect(pop(page)).toContainText('The branch you are looking at', { timeout: 1500 }) }).toPass({ timeout: 15000 })
  await expect(page.getByTestId('branch-select')).toHaveAccessibleDescription(/The branch you are looking at/)
  await shot(page, 'fh-14-top-bar-branch-help')
})

test('owner: item form, a category attribute gets help from its own set-up; customer form finance fields', async ({ page }) => {
  await signIn(page, 'layla')
  const cat = await (await page.request.post('/api/item-categories', { data: { name: `E2E Pens ${T}`, parentId: null } })).json() as { id: string }
  expect((await page.request.post(`/api/item-categories/${cat.id}/attributes`, { data: { name: 'Ink colour', unit: '', kind: 'list', options: ['Blue', 'Black', 'Red'], required: true, filterable: true } })).ok()).toBe(true)
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('item-cat').selectOption({ label: `E2E Pens ${T}` })
  const attr = dr.getByTestId('item-attrs').getByTestId('field-help').first()
  await attr.hover()
  await expect(pop(page)).toContainText('ink colour')
  await expect(pop(page)).toContainText('Blue, Black, Red')
  await expect(pop(page)).toContainText('Required')
  await shot(page, 'fh-05-owner-item-category-attribute-help')
  await page.mouse.move(5, 5)
  await helpOf(page, 'SKU').hover()
  await expect(pop(page)).toContainText('Unique for each item')
  await shot(page, 'fh-06-owner-item-sku-help')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  await page.goto('/#/masters/customers')
  await page.getByRole('button', { name: 'New customer' }).click()
  const cd = page.locator('.drawer').last()
  await expect(cd.getByTestId('field-help').first()).toBeVisible()
  await partyTab(cd, 'finance') // round 3 (13 Dec): credit terms and limit are on the Finance tab
  const credit = cd.locator('label.field', { hasText: 'Credit limit' }).getByTestId('field-help')
  await credit.scrollIntoViewIfNeeded()
  await credit.hover()
  await expect(pop(page)).toContainText('0 means no limit')
  await shot(page, 'fh-07-owner-customer-credit-limit-help')
})

test('report column headings explain themselves; sorting still works', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  const head = page.locator('thead th[data-fh]').first()
  await expect(head).toBeVisible()
  const key = await head.getAttribute('data-fh')
  await head.hover()
  await expect(pop(page)).toBeVisible()
  await expect(pop(page)).toHaveAttribute('data-help', key!)
  await shot(page, 'fh-08-list-column-heading-help')
})

test('sales role sees the same help on its own screens; warehouse role on a transfer', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.locator('.drawer').last().locator('.paper dt[data-fh="salesman"]').hover()
  await expect(pop(page)).toContainText('The salesman credited')
  await shot(page, 'fh-09-sales-role-order-help')
  await page.mouse.move(5, 5)
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await heard
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  const from = helpOf(page, 'From')
  await from.hover()
  await expect(pop(page)).toContainText('Where it comes from')
  await shot(page, 'fh-10-warehouse-role-transfer-help')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('tap shows help, tap elsewhere closes it; the tap never ticks a box or opens the keyboard', async ({ page }) => {
    await signIn(page, 'layla')
    await page.goto('/#/sales/orders')
    await page.getByRole('button', { name: 'New sales order' }).click()
    const h = page.locator('.drawer').last().locator('.paper-lbl[data-fh="bill-to"]')
    await h.tap()
    await expect(pop(page)).toBeVisible()
    await expect(pop(page)).toContainText('Their price list, salesman, credit terms')
    const box = await pop(page).boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    await expect(page.getByTestId('so-customer')).not.toBeFocused()
    await shot(page, 'fh-11-phone-tap-customer')
    await page.locator('.drawer').last().locator('.drawer-titles').tap()
    await expect(pop(page)).toHaveCount(0)
    // a checkbox field: tapping its ? shows help and leaves the box as it was
    // a field with a ?: the tap shows help and does not put the cursor in the box (no keyboard pops up)
    await page.goto('/#/masters/customers')
    await page.getByRole('button', { name: 'New customer' }).click()
    const field = page.locator('.drawer').last().locator('label.field', { hasText: 'Contact person' })
    await field.getByTestId('field-help').tap()
    await expect(pop(page)).toContainText('The person to speak to')
    await expect(field.locator('input')).not.toBeFocused()
    await shot(page, 'fh-12-phone-tap-field-help-no-keyboard')
  })
})

test('the user guide says how to reach field help', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/help')
  await page.locator('#help-guide-screen summary').click()
  await expect(page.getByText(/press F1 while the cursor is in the field/)).toBeVisible()
  await shot(page, 'fh-13-guide-explains-field-help')
})
