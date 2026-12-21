import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

/* BR-102 (client, 20 Dec): "Hovering an item should show the last five selling details and the last five purchase
   details, in both sales and purchase screens." The history icon beside a line's rate shows one card with two tables,
   newest first: the last 5 sales (date, document, customer, quantity, rate, discount, net) and the last 5 purchases (the
   bill, or the order while not billed; supplier, quantity, rate, net). The screen's own side starts on this customer or
   supplier with a switch to all; a document number opens it in a new tab. Sales staff get no purchase table. Each role
   goes on to save its document. Screenshots go to SHOTS_DIR when set. */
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
const drawer = (page: Page) => page.locator('.drawer').last()
const n = String(Date.now()).slice(-5)
const SKU = `LF${n}`
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
const inv: Row[] = [], pos: Row[] = []
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup (owner): a lamp bought 6 times from one supplier, sold twice to Desert Rose and once to another customer', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: SKU, name: `Lumen Flood ${n}`, uom: 'PCS', brand: 'Philips', salePrice: '90', stdCost: '50',
    openingStock: { qty: '100', unitCost: '50', stores: [{ wh: 'WH-DXB-MAIN', qty: '100' }] } })
  for (let k = 0; k < 6; k++) {
    const po = await post(page, '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', date: day(-20 + k), lines: [{ sku: SKU, qty: String(10 + k), unitPrice: `${51 + k}.00` }] })
    if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`, {})
    pos.push(po)
  }
  inv.push(await post(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', date: day(-3), lines: [{ sku: SKU, qty: '2', unitPrice: '95' }] }))
  inv.push(await post(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', date: day(-1), lines: [{ sku: SKU, qty: '3', unitPrice: '100', discountPct: '10' }] }))
  inv.push(await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', date: day(-2), lines: [{ sku: SKU, qty: '1', unitPrice: '98' }] }))
})

test('Owner, sales invoice: both tables; this customer has 2 sales and "No more sales"; All shows 3; a document opens in a new tab; the invoice posts', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, SKU)
  await page.getByTestId(`qty-${SKU}`).fill('4')
  await page.getByTestId(`price-hist-${SKU}`).hover()
  const card = page.getByTestId(`price-quick-${SKU}`)
  await expect(card).toBeVisible()
  const sales = card.getByTestId('price-five-sales'), buys = card.getByTestId('price-five-purchase')
  // sales first on a sales screen, this customer: 2 rows, newest first, with the 10% discount
  await expect(sales.locator('tbody tr')).toHaveCount(2)
  await expect(sales.getByTestId('price-quick-latest')).toContainText(inv[1]!.docNo)
  await expect(sales.getByTestId('price-quick-latest')).toContainText('90.00')
  await expect(sales.getByTestId('price-five-sales-end')).toHaveText('No more sales')
  // purchases: the last 5 of 6, newest first
  await expect(buys.locator('tbody tr')).toHaveCount(5)
  await expect(buys.locator('tbody tr').first()).toContainText(pos[5]!.docNo)
  await expect(buys).not.toContainText(pos[0]!.docNo)
  await expect(card.locator('section').first()).toHaveAttribute('data-testid', 'price-five-sales')
  await shot(page, 'l5-01-invoice-both-tables-this-customer')
  // all customers
  await card.getByTestId('price-five-sales-all').click()
  await expect(sales.locator('tbody tr')).toHaveCount(3)
  await expect(sales).toContainText(inv[2]!.docNo)
  await shot(page, 'l5-02-invoice-sales-all-customers')
  // a document number opens that document in a new tab; nothing typed on the line changes
  const href = await sales.getByTestId(`price-five-open-${inv[2]!.docNo}`).getAttribute('href')
  expect(href).toContain(encodeURIComponent(inv[2]!.id))
  await expect(sales.getByTestId(`price-five-open-${inv[2]!.docNo}`)).toHaveAttribute('target', '_blank')
  await page.mouse.move(0, 0)
  await expect(card).toBeHidden()
  await expect(page.getByTestId(`qty-${SKU}`)).toHaveValue('4')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await shot(page, 'l5-03-invoice-posted')
})

test('Owner, purchase order: purchases first, from this supplier; sales of everyone below; the order is issued', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = drawer(page)
  await page.getByTestId('po-supplier').selectOption('s2')
  await addItem(page, SKU)
  await page.getByTestId(`qty-${SKU}`).fill('8')
  await page.getByTestId(`price-hist-${SKU}`).hover()
  const card = page.getByTestId(`price-quick-${SKU}`)
  await expect(card.locator('section').first()).toHaveAttribute('data-testid', 'price-five-purchase')
  const buys = card.getByTestId('price-five-purchase'), sales = card.getByTestId('price-five-sales')
  await expect(buys.getByTestId('price-quick-latest')).toContainText(pos[5]!.docNo)
  await expect(buys.getByTestId('price-quick-latest')).toContainText('56.00')
  await expect(buys.locator('tbody tr')).toHaveCount(5)
  // the invoice just posted is the newest sale now: 4 sales of this lamp to everyone
  await expect(sales.locator('tbody tr')).toHaveCount(4)
  await expect(sales.getByTestId('price-five-sales-end')).toBeVisible()
  await shot(page, 'l5-04-po-purchases-first')
  await page.mouse.move(0, 0)
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  const confirm = page.getByTestId('buy-confirm-issue')
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5}/)
})

test('Sales staff, invoice: only the sales table, no purchase rates (the server refuses them too); the invoice posts', async ({ page }) => {
  await signIn(page, 'aisha')
  expect((await page.request.get(`/api/price-history?side=purchase&sku=${SKU}&scope=all&limit=5&billedOnce=true`)).status()).toBe(403)
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, SKU)
  await page.getByTestId(`qty-${SKU}`).fill('1')
  await page.getByTestId(`price-hist-${SKU}`).hover()
  const card = page.getByTestId(`price-quick-${SKU}`)
  await expect(card.getByTestId('price-five-sales').locator('tbody tr').first()).toBeVisible()
  await expect(card.getByTestId('price-five-purchase')).toHaveCount(0)
  await expect(card.getByTestId('price-quick-no-purchase')).toBeVisible()
  await shot(page, 'l5-05-sales-staff-no-purchases')
  await page.mouse.move(0, 0)
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
})
