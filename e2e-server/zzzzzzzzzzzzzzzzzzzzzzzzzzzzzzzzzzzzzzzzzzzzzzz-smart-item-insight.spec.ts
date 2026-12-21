import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 21 Dec: "Smart search suggestions", from the item dropdown and in Find items. While adding an item:
   - Sales screens: stock, the latest buy cost, the last 5 rates to this customer, a suggested rate with its reason and the
     margin (margin and cost only for roles that may see cost); the last 5 suppliers for buyers and finance.
   - Purchase screens: stock, on order, sold in 30 days, days of cover; a suggested quantity for the planning period set in
     Settings (14 days unless changed) and the best supplier, each with its reason, without changing the supplier chosen;
     the last 5 suppliers and the last 5 sales.
   Read only when an item is previewed. Sales staff see no cost, margin or suppliers; the storekeeper's transfer and HR get
   no insight. Each role goes on to save its document. Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-5)
const SKU = `SI${n}`, NAME = `Sirius Bulkhead ${n}`
const picker = (page: Page) => page.getByTestId('item-picker')
const detail = (page: Page) => picker(page).getByTestId('ip-detail')
const search = async (page: Page, text: string) => {
  await picker(page).getByTestId('ip-search').fill(text)
  await expect(picker(page).getByTestId('ip-list')).toHaveAttribute('data-answered', text)
  await expect(picker(page).getByTestId('ip-list')).not.toHaveAttribute('aria-busy', 'true')
}
/** The Add item list, typed into, with the item highlighted: its card shows. */
const dropdownCard = async (page: Page, scope: ReturnType<Page['locator']>) => {
  await scope.getByTestId('line-add-item').last().click()
  await page.getByTestId('select-search-input').fill(`sirius ${n}`)
  await page.getByTestId('select-search').getByRole('option', { name: new RegExp(SKU) }).hover()
  const card = page.getByTestId('record-preview')
  await expect(card.getByTestId('rp-code')).toHaveText(SKU)
  return card
}
const inv: Row[] = []
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup (owner): a bulkhead light, 30 in Dubai Main; ordered from Coralline at 55 and Northgate at 52; 20 sold this month', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: SKU, name: NAME, uom: 'PCS', brand: 'Philips', salePrice: '110', stdCost: '50',
    openingStock: { qty: '30', unitCost: '50', stores: [{ wh: 'WH-DXB-MAIN', qty: '30' }] } })
  for (const [sup, price] of [['s2', '55.00'], ['s3', '52.00']] as const) {
    const po = await post(page, '/purchase-orders', { supplierId: sup, wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: '2', unitPrice: price }] })
    if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`, {})
  }
  inv.push(await post(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: SKU, qty: '2', unitPrice: '95' }] }))
  inv.push(await post(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: SKU, qty: '3', unitPrice: '100', discountPct: '10' }] }))
  inv.push(await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: SKU, qty: '15', unitPrice: '105' }] }))
  // the planning period starts at the default
  expect((await page.request.put('/api/company/planning-days', { data: { days: 14 } })).status()).toBe(200)
})

test('Owner, sales invoice: the dropdown card suggests 90.00 (this customer\'s last rate) with the margin; Find items shows the last rates and suppliers; the invoice posts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  const dr = page.locator('.drawer').last()
  const card = await dropdownCard(page, dr)
  const ii = card.getByTestId('item-insight')
  await expect(ii).toHaveAttribute('data-mode', 'sales')
  await expect(ii.getByTestId('ii-suggested-rate')).toContainText('90.00')
  await expect(ii.getByTestId('ii-suggest')).toContainText(`This customer's last rate, on ${inv[1]!.docNo}.`)
  // margin against the average cost of 50: (90 - 50) / 90 = 44.4%
  await expect(ii.getByTestId('ii-suggest')).toContainText('Estimated margin 44.4%')
  await expect(ii.getByTestId('ii-available')).toContainText('10')
  await expect(ii.getByTestId('ii-latest-cost')).toBeVisible()
  await expect(ii.getByTestId('ii-last-rate')).toContainText('90.00')
  await shot(page, 'si-01-invoice-dropdown-card-suggested-rate')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  // Find items: the same insight above the record, with both tables and links to the documents
  await page.getByTestId('line-find-items').click()
  await search(page, `sirius ${n}`)
  await picker(page).getByTestId(`ip-row-${SKU}`).hover()
  const pane = detail(page).getByTestId('item-insight')
  await expect(pane.getByTestId('ii-sales').locator('tbody tr')).toHaveCount(2)
  await expect(pane.getByTestId(`ii-doc-${inv[1]!.docNo}`)).toHaveAttribute('target', '_blank')
  await expect(pane.getByTestId('ii-sup-s2')).toContainText('55.00')
  await expect(pane.getByTestId('ii-sup-s3')).toContainText('52.00')
  await expect(pane).not.toContainText(inv[2]!.docNo) // the other customer's sale is not this customer's rate
  await shot(page, 'si-02-invoice-find-items-insight')
  // the suggestion is advice only: the line takes the price it always did, and the user decides
  await picker(page).getByTestId(`ip-tick-${SKU}`).check()
  await picker(page).getByTestId(`ip-qty-${SKU}`).fill('2')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(dr.getByTestId(`qty-${SKU}`)).toHaveValue('2')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await shot(page, 'si-03-invoice-posted')
})

test('Owner, purchase order: 14 days suggests nothing more; Northgate is the best supplier but Coralline stays chosen; 60 days in Settings suggests 32; the order is issued', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  let dr = page.locator('.drawer').last()
  await page.getByTestId('po-supplier').selectOption('s2')
  const card = await dropdownCard(page, dr)
  const ii = card.getByTestId('item-insight')
  await expect(ii).toHaveAttribute('data-mode', 'purchase')
  // available 30 - 20 sold - 2 just invoiced = 8; on order 4; sold in 30 days 22
  await expect(ii.getByTestId('ii-available')).toContainText('8')
  await expect(ii.getByTestId('ii-inbound')).toContainText('4')
  await expect(ii.getByTestId('ii-sold30')).toContainText('22')
  // 14 days of 22/30 a day = 11, less 8 available and 4 on order: nothing more needed
  await expect(ii.getByTestId('ii-suggested-qty')).toContainText('0')
  await expect(ii.getByTestId('ii-suggest-qty')).toContainText('Planning period 14 days')
  await expect(ii.getByTestId('ii-best')).toContainText('Northgate')
  await expect(ii.getByTestId('ii-best')).toContainText('cost 52.00 (lowest)')
  await expect(ii.getByTestId('ii-best')).toContainText('Your choice of supplier on the order is not changed.')
  await shot(page, 'si-04-po-dropdown-card-14-days')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('po-supplier')).toHaveValue('s2')
  // the Owner changes the planning period in Settings
  for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  const discard = page.getByRole('button', { name: /Discard/ })
  if (await discard.isVisible().catch(() => false)) await discard.click()
  await page.goto('/#/settings/company')
  const days = page.getByTestId('company-planning-days')
  await expect(days).toHaveValue('14')
  await expect(page.getByTestId('company-planning-days-save')).toBeDisabled()
  await days.fill('0')
  await expect(page.getByTestId('company-planning-days-save')).toBeDisabled()
  await days.fill('60')
  await page.getByTestId('company-planning-days-save').click()
  await expect(toast(page)).toContainText('Purchase quantities are now suggested for 60 days of demand.')
  await expect(page.getByTestId('company-planning-days-save')).toBeDisabled()
  await shot(page, 'si-05-settings-planning-days-60')
  // back on a new order: 60 days of 22/30 a day = 44, less 8 and 4 = 32
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  dr = page.locator('.drawer').last()
  await page.getByTestId('po-supplier').selectOption('s2')
  await page.getByTestId('line-find-items').click()
  await search(page, `sirius ${n}`)
  await picker(page).getByTestId(`ip-row-${SKU}`).hover()
  const pane = detail(page).getByTestId('item-insight')
  await expect(pane.getByTestId('ii-suggested-qty')).toContainText('32')
  await expect(pane.getByTestId('ii-suggest-qty')).toContainText('60 days of demand (44) less 8 available and 4 on order.')
  await expect(pane.getByTestId('ii-sales').locator('tbody tr')).toHaveCount(4)
  await expect(pane.getByTestId('ii-sup-s3')).toHaveClass(/ii-is-best/)
  await shot(page, 'si-06-po-find-items-60-days')
  await picker(page).getByTestId(`ip-tick-${SKU}`).check()
  await picker(page).getByTestId(`ip-qty-${SKU}`).fill('32')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(dr.getByTestId(`qty-${SKU}`)).toHaveValue('32')
  await expect(page.getByTestId('po-supplier')).toHaveValue('s2')
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  const confirm = page.getByTestId('buy-confirm-issue')
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5}/)
  await shot(page, 'si-07-po-issued')
  // back to the default for everyone else
  expect((await page.request.put('/api/company/planning-days', { data: { days: 14 } })).status()).toBe(200)
})

test('Sales staff, invoice: the suggested rate without cost, margin or suppliers; purchase insight is refused; the invoice posts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'aisha')
  expect((await page.request.get(`/api/item-insight?sku=${SKU}&mode=purchase`)).status()).toBe(403)
  expect((await page.request.put('/api/company/planning-days', { data: { days: 30 } })).status()).toBe(403)
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  const dr = page.locator('.drawer').last()
  const card = await dropdownCard(page, dr)
  const ii = card.getByTestId('item-insight')
  // the Owner's invoice just before took the item's price, 110.00: that is now this customer's last rate
  await expect(ii.getByTestId('ii-suggested-rate')).toContainText('110.00')
  await expect(ii.getByTestId('ii-suggest')).toContainText("This customer's last rate, on INV-")
  await expect(ii).not.toContainText('Estimated margin')
  await expect(ii.getByTestId('ii-latest-cost')).toHaveCount(0)
  await expect(ii.getByTestId('ii-suppliers')).toHaveCount(0)
  await shot(page, 'si-08-sales-staff-no-cost')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByTestId('line-find-items').click()
  await search(page, `sirius ${n}`)
  await picker(page).getByTestId(`ip-row-${SKU}`).hover()
  const pane = detail(page).getByTestId('item-insight')
  await expect(pane.getByTestId('ii-sales').locator('tbody tr').first()).toBeVisible()
  await expect(pane.getByTestId('ii-suppliers')).toHaveCount(0)
  await expect(pane).not.toContainText('Estimated margin')
  await shot(page, 'si-09-sales-staff-find-items')
  await picker(page).getByTestId(`ip-tick-${SKU}`).check()
  await picker(page).getByTestId(`ip-qty-${SKU}`).fill('1')
  await picker(page).getByTestId('ip-add-selected').click()
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
})

test('Warehouse, Sharjah transfer: Find items shows the record without any selling or buying insight; HR is refused', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  await page.getByTestId('line-find-items').click()
  await search(page, `sirius ${n}`)
  await picker(page).getByTestId(`ip-row-${SKU}`).hover()
  await expect(detail(page).getByTestId('ip-detail-rec')).toHaveAttribute('data-rec-id', SKU)
  await expect(page.getByTestId('item-insight')).toHaveCount(0)
  await shot(page, 'si-10-warehouse-transfer-no-insight')
  await signIn(page, 'mariam')
  for (const mode of ['sales', 'purchase']) expect((await page.request.get(`/api/item-insight?sku=${SKU}&mode=${mode}`)).status()).toBe(403)
})
