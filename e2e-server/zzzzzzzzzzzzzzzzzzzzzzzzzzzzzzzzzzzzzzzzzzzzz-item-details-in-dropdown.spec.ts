import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 21 Dec: "This item user don't want to go to find item and check from the dropdown itself they want to see
   everything like view screen or mouse over kind". While choosing an item:
   1. The Add item list: pointing at an item shows its card (as before); moving with the arrow keys now shows it too,
      without Ctrl+I first.
   2. Find items (F2), on a wide screen: a pane beside the results shows the whole record (picture, stock in each store,
      prices, history) of the item under the mouse or the arrow keys. On a narrower screen an (i) beside each name.
   What each role sees follows the card's rules: cost only for buyers and finance. Each role goes on to save its document.
   Screenshots go to SHOTS_DIR when set. */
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
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-5)
const VA = `VA${n}`, VB = `VB${n}`
const picker = (page: Page) => page.getByTestId('item-picker')
const detail = (page: Page) => picker(page).getByTestId('ip-detail')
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

test('setup (owner): two lamps with prices, cost and stock in two stores', async ({ page }) => {
  await signIn(page, 'layla')
  const post = async (path: string, data: object) => { const x = await page.request.post('/api' + path, { data }); expect(x.status(), `${path}: ${await x.text()}`).toBe(200); return x.json() }
  await post('/items', { sku: VA, name: `Vireo Pendant Lamp ${n}`, uom: 'PCS', brand: 'Philips', salePrice: '120', stdCost: '70', description: 'Brushed brass pendant, E27, 2 m cable',
    openingStock: { qty: '18', unitCost: '70', stores: [{ wh: 'WH-DXB-MAIN', qty: '12' }, { wh: 'WH-SHJ', qty: '6' }] } })
  await post('/items', { sku: VB, name: `Vireo Wall Lamp ${n}`, uom: 'PCS', brand: 'Osram', salePrice: '85', stdCost: '40',
    openingStock: { qty: '9', unitCost: '40', stores: [{ wh: 'WH-SHJ', qty: '9' }] } })
})

test('Sales, invoice: the Add item list shows the card on hover and with the arrows; Find items shows the whole record beside the results; no cost; the invoice posts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await choose(page, page.getByTestId('so-customer'), 'desert rose', /Desert Rose Interiors/)
  await choose(page, page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/)
  const dr = page.locator('.drawer').last()
  // the Add item list: arrows show the card of the highlighted item, no Ctrl+I needed
  await dr.getByTestId('line-add-item').last().click()
  await page.getByTestId('select-search-input').fill(`vireo ${n}`)
  await page.getByTestId('select-search-input').press('ArrowDown')
  const card = page.getByTestId('record-preview')
  await expect(card).toBeVisible()
  await expect(card.getByTestId('rp-name')).toContainText(`Vireo`)
  const first = await card.getByTestId('rp-code').textContent()
  await page.getByTestId('select-search-input').press('ArrowUp')
  await expect(card.getByTestId('rp-code')).not.toHaveText(first ?? '')
  await shot(page, 'idd-01-add-item-arrows-show-card')
  // pointing at a row shows its card
  await page.getByTestId('select-search').getByRole('option', { name: new RegExp(VA) }).hover()
  await expect(card.getByTestId('rp-code')).toHaveText(VA)
  await expect(card.getByTestId('pv-price')).toContainText('120')
  await expect(card.getByTestId('pv-cost')).toHaveCount(0)
  await shot(page, 'idd-02-add-item-hover-card')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  // Find items: the pane beside the results
  await page.getByTestId('line-find-items').click()
  await search(page, `vireo ${n}`)
  await expect(detail(page)).toBeVisible()
  await picker(page).getByTestId(`ip-row-${VA}`).hover()
  const rec = detail(page).getByTestId('ip-detail-rec')
  await expect(rec).toHaveAttribute('data-rec-id', VA)
  await expect(rec).toContainText('Brushed brass pendant')
  await expect(rec.getByTestId('ip-detail-rec-pricing')).toContainText('120')
  await expect(rec.getByTestId('ip-detail-rec-pricing')).not.toContainText('Standard cost')
  await expect(rec.getByTestId('ip-detail-rec-inventory')).toContainText('Dubai Main Warehouse')
  // only the stores of the branches she works in (Dubai), as the card has always shown
  await expect(rec.getByTestId('ip-detail-rec-inventory')).not.toContainText('Sharjah')
  await shot(page, 'idd-03-find-items-pane-on-hover')
  await picker(page).getByTestId(`ip-row-${VB}`).hover()
  await expect(rec).toHaveAttribute('data-rec-id', VB)
  await shot(page, 'idd-04-find-items-pane-follows-mouse')
  // the arrow keys move the pane too
  await picker(page).getByTestId(`ip-row-${VA}`).focus()
  await expect(rec).toHaveAttribute('data-rec-id', VA)
  // and nothing about choosing changed
  await picker(page).getByTestId(`ip-tick-${VA}`).check()
  await picker(page).getByTestId(`ip-qty-${VA}`).fill('2')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(picker(page)).toBeHidden()
  await expect(dr.getByTestId(`qty-${VA}`)).toHaveValue('2')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await shot(page, 'idd-05-invoice-posted')
})

test('Owner, purchase order: the pane shows cost to a buyer; the order is issued', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await choose(page, dr.getByRole('combobox').first(), 'coral', 'Coralline Cable Industries FZE')
  await page.getByTestId('line-find-items').click()
  await search(page, `vireo wall ${n}`)
  const rec = detail(page).getByTestId('ip-detail-rec')
  await expect(rec).toHaveAttribute('data-rec-id', VB)
  await expect(rec.getByTestId('ip-detail-rec-pricing')).toContainText('Standard cost')
  await expect(rec.getByTestId('ip-detail-rec-pricing')).toContainText('40')
  await shot(page, 'idd-06-po-pane-with-cost')
  await picker(page).getByTestId(`ip-tick-${VB}`).check()
  await picker(page).getByTestId(`ip-qty-${VB}`).fill('10')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(dr.getByTestId(`qty-${VB}`)).toHaveValue('10')
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  const confirm = page.getByTestId('buy-confirm-issue')
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5}/)
})

test('Warehouse, Sharjah transfer on a tablet-wide screen: no pane, the (i) beside a name shows the card; the line is added', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 820 })
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  await page.getByTestId('line-find-items').click()
  await search(page, `vireo ${n}`)
  await expect(detail(page)).toHaveCount(0)
  await picker(page).getByTestId(`ip-info-${VB}`).click()
  const card = page.getByTestId('record-preview')
  await expect(card.getByTestId('rp-code')).toHaveText(VB)
  await expect(card.getByTestId('pv-avail')).toContainText('9')
  await expect(card.getByTestId('pv-cost')).toHaveCount(0)
  // the (i) does not tick the item
  await expect(picker(page).getByTestId(`ip-tick-${VB}`)).not.toBeChecked()
  await shot(page, 'idd-07-tablet-info-card')
  await page.keyboard.press('Escape')
  await picker(page).getByTestId(`ip-tick-${VB}`).check()
  await picker(page).getByTestId(`ip-qty-${VB}`).fill('3')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(page.getByTestId(`qty-${VB}`)).toHaveValue('3')
  await shot(page, 'idd-08-transfer-line-added')
})
