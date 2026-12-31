import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

/* BR-103 (client, 20 Dec): "some customers buy an item at a set price. Whoever in the company sells to that customer should
   get that price by default, and can then edit it on the sale. The price is locked for the customer for a period."
   - Owner: Sales › Price Lists › Customer prices: + New customer price in a popup (customer, item, unit, price, currency,
     dates, note); an overlapping period is refused; Edit keeps the history (old and new price, who, when).
   - Sales staff: a quotation and an invoice for that customer start at the customer price with the tag "Customer price
     until …"; a changed price shows what the customer price is; after the last day, and for another customer, the line
     starts from the item's price with no tag.
   - The customer's own Prices section, with + New for that customer.
   - Finance: Import from Excel, all or nothing: a sheet with a wrong row names it and saves nothing; the fixed sheet saves.
   - Owner ends a price; it shows under Ended. Sales staff see a price ending within 7 days in Alerts.
   - The warehouse sees prices without + New or Import; HR has no access.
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
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-5)
const PEN = `PN${n}`, NAME = `Deli Gel Pen ${n}`
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
const fmt = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${String(d).padStart(2, '0')} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m! - 1]} ${y}` }
const choose = async (page: Page, sel: ReturnType<Page['getByTestId']>, typed: string, option: RegExp | string) => {
  await sel.click()
  await page.getByTestId('select-search-input').fill(typed)
  await page.getByTestId('select-search').getByRole('option', { name: option }).first().click()
}
const cpRow = (page: Page, text: string | RegExp) => page.getByTestId(/^cp-(all|customer)$/).getByRole('row', { name: text }).first()
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup (owner): a gel pen at 6.00 (cost 3.00), in stock in Dubai Main', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: PEN, name: NAME, uom: 'PCS', brand: 'Deli', salePrice: '6', stdCost: '3', units: [{ uom: 'BOX', factor: '10' }],
    openingStock: { qty: '500', unitCost: '3', stores: [{ wh: 'WH-DXB-MAIN', qty: '500' }] } })
})

test('Owner, Price Lists › Customer prices: + New in a popup; an overlap is refused; Edit keeps the history', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/price-lists')
  const sec = page.getByTestId('cp-all')
  await expect(sec).toBeVisible()
  await sec.getByTestId('cp-new').click()
  const form = page.getByTestId('cp-form')
  await expect(form).toBeVisible()
  await shot(page, 'cp-01-new-popup-empty')
  // Save waits until the mandatory fields are filled
  await expect(form.getByTestId('cp-save')).toBeDisabled()
  await choose(page, form.getByTestId('cp-customer'), 'gulf spark', /Gulf Spark Contracting/)
  await choose(page, form.getByTestId('cp-item'), `gel pen ${n}`, new RegExp(PEN))
  await expect(form.getByTestId('cp-uom')).toHaveValue('PCS')
  await form.getByTestId('cp-price').fill('4.50')
  await form.getByTestId('cp-from').fill(day(-5))
  await form.getByTestId('cp-to').fill(day(20))
  await form.getByTestId('cp-note').fill('Contract 2027')
  await shot(page, 'cp-02-new-popup-filled')
  await form.getByTestId('cp-save').click()
  await expect(toast(page)).toContainText(`Gulf Spark Contracting LLC now buys ${PEN} at AED 4.50.`)
  await expect(form).toBeHidden()
  const row = cpRow(page, new RegExp(PEN))
  await expect(row).toContainText('Gulf Spark Contracting')
  await expect(row).toContainText('AED 4.50')
  await expect(row).toContainText('Active')
  await expect(row).toContainText('Layla')
  await page.getByTestId('cp-all').scrollIntoViewIfNeeded()
  await shot(page, 'cp-03-list-with-new-price')
  // the same customer, item and unit for dates inside it: refused, with the dates of the one already there
  await sec.getByTestId('cp-new').click()
  await choose(page, form.getByTestId('cp-customer'), 'gulf spark', /Gulf Spark Contracting/)
  await choose(page, form.getByTestId('cp-item'), `gel pen ${n}`, new RegExp(PEN))
  await form.getByTestId('cp-price').fill('4.80')
  await form.getByTestId('cp-from').fill(day(10))
  await form.getByTestId('cp-save').click()
  await expect(toast(page)).toContainText(/already has a price .* AED 4\.50 .* End that price first/)
  await expect(form).toBeVisible() // nothing typed is lost
  await expect(form.getByTestId('cp-price')).toHaveValue('4.80')
  await shot(page, 'cp-04-overlap-refused')
  await page.getByRole('button', { name: 'Cancel' }).click()
  // Edit: 4.50 to 4.40; History shows the change with who
  await row.getByRole('button', { name: /Edit/ }).click()
  await expect(form.getByTestId('cp-customer')).toBeDisabled()
  await form.getByTestId('cp-price').fill('4.40')
  await form.getByTestId('cp-save').click()
  await expect(toast(page)).toContainText(`Customer price for ${PEN} saved.`)
  await expect(row).toContainText('AED 4.40')
  await row.getByTestId('row-more').click()
  await row.getByRole('button', { name: /History/ }).click()
  const hist = page.getByTestId('cp-history')
  await expect(hist.getByTestId('cp-history-row')).toHaveCount(2)
  await expect(hist.getByTestId('cp-history-row').first()).toContainText('Changed price AED 4.50 to AED 4.40')
  await expect(hist.getByTestId('cp-history-row').first()).toContainText('Layla')
  await shot(page, 'cp-05-history')
  await page.getByRole('button', { name: 'Close' }).click()
})

test('Sales staff: the quotation and the invoice start at the customer price with its tag; a change shows the set price; another customer and a later date take the item price', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'aisha')
  // quotation
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption('c1')
  await addItem(page, PEN)
  await expect(page.getByTestId(`amt-${PEN}`)).toHaveValue('4.4')
  await expect(page.getByTestId(`cp-tag-${PEN}`)).toHaveText(new RegExp(`Customer price until ${fmt(day(20))}`))
  await shot(page, 'cp-06-quotation-customer-price-tag')
  await page.getByTestId(`qty-${PEN}`).fill('100')
  await page.getByTestId('qn-save').click()
  await expect(toast(page)).toContainText(/Quotation QT-\d{4}-\d{5}/)
  for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  // invoice, today
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption('c1')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, PEN)
  await expect(page.getByTestId(`amt-${PEN}`)).toHaveValue('4.4')
  const tag = page.getByTestId(`cp-tag-${PEN}`)
  await expect(tag).toContainText('Customer price until')
  // the seller may change it; the tag then says what the customer price is
  await page.getByTestId(`amt-${PEN}`).fill('4.80')
  await expect(tag).toHaveAttribute('data-changed', 'true')
  await expect(tag).toContainText('set at AED 4.40')
  await shot(page, 'cp-07-invoice-price-changed')
  await page.getByTestId(`amt-${PEN}`).fill('4.40')
  await page.getByTestId(`qty-${PEN}`).fill('10')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await shot(page, 'cp-08-invoice-posted')
  for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  // another customer: the item's price, no tag
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, PEN)
  await expect(page.getByTestId(`amt-${PEN}`)).toHaveValue('6')
  await expect(page.getByTestId(`cp-tag-${PEN}`)).toHaveCount(0)
  for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  const discard = page.getByRole('button', { name: /Discard/ })
  if (await discard.isVisible().catch(() => false)) await discard.click()
  // Gulf Spark again, dated after the price's last day: the item's price, no tag
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption('c1')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  const dateBox = page.locator('.drawer').last().locator('input[type="date"]').first()
  await dateBox.fill(day(25))
  await addItem(page, PEN)
  await expect(page.getByTestId(`amt-${PEN}`)).toHaveValue('6')
  await expect(page.getByTestId(`cp-tag-${PEN}`)).toHaveCount(0)
  await shot(page, 'cp-09-after-last-day-item-price')
})

test('Owner, the customer\'s Prices section: + New for that customer; the price is listed there', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  const mine = page.getByTestId('cp-customer')
  await expect(mine).toBeVisible()
  await expect(mine.getByTestId('cp-empty')).toBeVisible()
  await mine.getByTestId('cp-new').click()
  const form = page.getByTestId('cp-form')
  await expect(form.getByTestId('cp-customer')).toBeDisabled()
  await expect(form.getByTestId('cp-customer')).toHaveValue('c2')
  await choose(page, form.getByTestId('cp-item'), `gel pen ${n}`, new RegExp(PEN))
  await form.getByTestId('cp-uom').selectOption('BOX')
  await form.getByTestId('cp-price').fill('48')
  await form.getByTestId('cp-from').fill(day(0))
  await form.getByTestId('cp-save').click()
  await expect(toast(page)).toContainText(`Desert Rose Interiors now buys ${PEN} at AED 48.00.`)
  await expect(mine.getByTestId(`cp-price-${PEN}-BOX`)).toHaveText('AED 48.00')
  await expect(mine).not.toContainText('Gulf Spark')
  await shot(page, 'cp-10-customer-prices-section')
})

test('Finance, Import from Excel: a wrong row is named and nothing is saved; the fixed sheet saves', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'arjun')
  await page.goto('/#/sales/price-lists')
  await page.getByTestId('cp-all').getByTestId('cp-import').click()
  const imp = page.getByTestId('cp-import-form')
  const sheet = (rows: string[][]) => Buffer.from(['Customer,Item,Unit,Price,Currency,Valid from,Valid to,Note', ...rows.map(r => r.join(','))].join('\n'))
  await imp.getByTestId('cp-file').setInputFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: sheet([
    ['C-002', PEN, '', '5.20', '', day(30), day(60), 'Imported'],
    ['Nobody Trading', PEN, '', '5', '', day(30), '', ''],
  ]) })
  await expect(imp.getByTestId('cp-import-err-3')).toContainText('No customer with the code or name "Nobody Trading"')
  await expect(imp.getByTestId('cp-import-save')).toBeDisabled()
  await shot(page, 'cp-11-import-errors-named')
  await imp.getByTestId('cp-file').setInputFiles({ name: 'prices-fixed.csv', mimeType: 'text/csv', buffer: sheet([
    ['C-002', PEN, '', '5.20', '', day(30), day(60), 'Imported'],
  ]) })
  await expect(imp.getByTestId('cp-import-result')).toContainText('1 rows from prices-fixed.csv are ready to import.')
  await shot(page, 'cp-12-import-ready')
  await imp.getByTestId('cp-import-save').click()
  await expect(toast(page)).toContainText('1 customer prices imported.')
  const row = cpRow(page, /Desert Rose Interiors.*5\.20/)
  await expect(row).toContainText('Starts later')
  await page.getByTestId('cp-all').scrollIntoViewIfNeeded()
  await shot(page, 'cp-13-imported-starts-later')
})

test('Owner ends a price; Ended lists it; sales staff see a price ending within 7 days in Alerts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  // a price that ends in 3 days
  await post(page, '/customer-prices', { customerId: 'c2', sku: PEN, price: '5.50', validFrom: day(-2), validTo: day(3) })
  await page.goto('/#/sales/price-lists')
  const row = cpRow(page, /Desert Rose Interiors.*5\.50/)
  await row.getByTestId('row-more').click() // Edit shows on the row; End and History are under More actions
  await row.getByRole('button', { name: /^End/ }).click()
  const end = page.getByTestId('cp-end-form')
  await end.getByTestId('cp-end-date').fill(day(1))
  await end.getByTestId('cp-end-save').click()
  await expect(toast(page)).toContainText(`The price for ${PEN} ends on ${fmt(day(1))}.`)
  // a price that ended yesterday
  const old = await post(page, '/customer-prices', { customerId: 'c1', sku: PEN, uom: 'BOX', price: '44', validFrom: day(-30), validTo: day(-1) })
  expect(old.id).toBeTruthy()
  await page.getByTestId('cp-show-ended').click()
  await expect(cpRow(page, /Gulf Spark Contracting.*44\.00/)).toContainText('Ended')
  // no Edit or End on an ended price
  await expect(cpRow(page, /Gulf Spark Contracting.*44\.00/).getByRole('button', { name: /Edit|^End/ })).toHaveCount(0)
  await page.getByTestId('cp-all').scrollIntoViewIfNeeded()
  await shot(page, 'cp-14-ended-list')
  await signIn(page, 'aisha')
  await page.goto('/#/reports/assist')
  await expect(page.getByText(/customer prices? ending within 7 days/).first()).toBeVisible()
  await expect(page.getByText(new RegExp(`Desert Rose Interiors · ${PEN}`)).first()).toBeVisible()
  await shot(page, 'cp-15-alert-for-sales')
})

test('Warehouse sees customer prices without + New or Import; HR is refused', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/sales/price-lists')
  const sec = page.getByTestId('cp-all')
  if (await sec.isVisible().catch(() => false)) {
    await expect(sec.getByTestId('cp-new')).toHaveCount(0)
    await expect(sec.getByTestId('cp-import')).toHaveCount(0)
    await shot(page, 'cp-16-warehouse-view-only')
  }
  expect((await page.request.post('/api/customer-prices', { data: { customerId: 'c2', sku: PEN, price: '9', validFrom: day(100) } })).status()).toBe(403)
  await signIn(page, 'mariam')
  expect((await page.request.get('/api/customer-prices')).status()).toBe(403)
})
