import { test, expect, type Browser, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

/* Buying what a sales order is short of from the order itself (26 Dec): on a new order in the same Save, on a saved order
   from Buy the shortage, with the best supplier and their last price filled in, and the order and its purchase orders
   naming each other. Walked as the Owner, Finance, a Purchaser, a Branch Manager, Sales, Warehouse and HR, on a desktop
   and a phone. */
const PW = 'Profix-e2e-2026', OWN = 'Own-pass-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.locator('.toast').first().waitFor({ state: 'hidden', timeout: 100 }).catch(() => {}); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const MADE: Record<string, string> = { omar: 'omar.bs@marwacoast.example', priya: 'priya.bs@marwacoast.example' }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(MADE[who] ?? `${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(MADE[who] ? OWN : PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = async <T = Row,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const rows = async (page: Page, path: string) => { const r = await get<Row>(page, path); return (Array.isArray(r) ? r : r.rows) as Row[] }
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const drawer = (page: Page) => page.locator('.drawer').last()
const list = async (page: Page, hash: string, branch = 'All branches') => {
  await page.goto(hash); await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const b = page.getByRole('combobox', { name: 'Branch' })
  if (await b.count() && await b.locator('option', { hasText: branch }).count()) await b.selectOption({ label: branch })
}
const openDoc = async (page: Page, hash: string, no: string, branch?: string) => { await list(page, hash, branch); await page.getByText(no, { exact: true }).first().click(); await expect(drawer(page).getByText(no).first()).toBeVisible() }
const press = async (page: Page, id: string) => { const b = page.getByTestId(id); await expect(b).toHaveCount(1); if (!(await b.isVisible())) await page.getByTestId('foot-more').click(); await b.click() }
/** An issued purchase order, so the supplier has a price for the item. */
const bought = async (page: Page, supplierId: string, wh: string, sku: string, unitPrice: number) => { const p = await post(page, '/purchase-orders', { supplierId, wh, lines: [{ sku, qty: 1, unitPrice }] }); return post(page, `/purchase-orders/${p.id}/confirm`) }
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

const tag = Date.now() % 100000
const A = `BS-A-${tag}`, B = `BS-B-${tag}`, M = `BS-M-${tag}`, SVC = `BS-S-${tag}`
const names: Record<string, string> = {}
let so1: Row, quoteId = '', so2: Row

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())
test.beforeAll(async ({ browser }: { browser: Browser }) => {
  const page = await browser.newPage()
  await signIn(page, 'layla')
  for (const [who, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['priya', 'Priya Nair', 'purchaser', ['BR-DXB', 'BR-SHJ']]] as const) {
    const u = { email: MADE[who]!, name, roleId, branches, password: 'Temp-pass-2026' }
    await post(page, '/users', u); await page.context().clearCookies()
    await post(page, '/auth/login', { email: u.email, password: u.password }); await post(page, '/auth/change-password', { current: u.password, next: OWN })
    await page.context().clearCookies(); await post(page, '/auth/login', { email: 'layla@marwacoast.example', password: PW })
  }
  for (const [sku, name, uom, kind] of [[A, 'Shortage panel light', 'PCS'], [B, 'Shortage driver', 'PCS'], [M, 'Shortage cable', 'MTR'], [SVC, 'Shortage fitting', 'PCS', 'service']] as const) await post(page, '/items', { sku, name, uom, brand: 'Philips', category: 'Lighting', salePrice: '40', ...(kind ? { kind } : {}) })
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: A, qty: 6, unitCost: 20 }] })
  await post(page, '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: A, qty: 3, unitCost: 20 }] })
  for (const s of await rows(page, '/suppliers')) names[s.id] = s.name
  // A was bought from two suppliers; B from one; M never. The orders are for Abu Dhabi, so they are not on their way to the stores below
  await bought(page, 's1', 'WH-AUH-MUS', A, 24); await bought(page, 's2', 'WH-AUH-MUS', A, 18); await bought(page, 's3', 'WH-AUH-MUS', B, 9)
  await page.close()
})

test('Owner: a new order that Sharjah cannot cover, with its purchase orders, in one Save', async ({ page }) => {
  await signIn(page, 'layla'); await list(page, '/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('c4'); await page.getByTestId('so-wh').selectOption('WH-SHJ')
  await addItem(page, A); await page.getByTestId(`qty-${A}`).fill('6')
  await expect(page.getByTestId('short-box')).toHaveCount(0) // covered: nothing to buy, nothing shown
  await page.getByTestId(`qty-${A}`).fill('10')
  await addItem(page, SVC)
  await expect(page.getByTestId('short-box')).toContainText('1 item is short')
  await expect(page.getByTestId('short-table')).toHaveCount(0)
  await addItem(page, B); await page.getByTestId(`qty-${B}`).fill('3'); await addItem(page, M); await page.getByTestId(`qty-${M}`).fill('2.5')
  await page.getByTestId('short-box').scrollIntoViewIfNeeded(); await shot(page, '01-new-order-short-not-ticked')
  await page.getByTestId('short-with-order').check()
  await expect(page.getByTestId(`short-qty-${A}`)).toHaveText('4'); await expect(page.getByTestId(`short-buy-${A}`)).toHaveValue('4')
  await expect(page.getByTestId(`short-${SVC}`)).toHaveCount(0) // a service is never short
  await expect(page.getByTestId(`short-supplier-${B}`)).toHaveValue('s3'); await expect(page.getByTestId(`short-price-${B}`)).toHaveValue('9')
  await expect(page.getByTestId(`advice-${A}`)).toContainText('AED 18'); await expect(page.getByTestId(`advice-none-${M}`)).toBeVisible()
  // never bought: Save says what is missing, and is off
  await expect(page.getByTestId('save-buy-gap')).toContainText(`Choose a supplier for ${M}`); await expect(page.getByTestId('so-save')).toBeDisabled()
  await page.getByTestId('short-table').scrollIntoViewIfNeeded(); await shot(page, '02-new-order-best-supplier-filled-in')
  // another supplier brings their own last price
  await page.getByTestId(`short-supplier-${A}`).selectOption('s1'); await expect(page.getByTestId(`short-price-${A}`)).toHaveValue('24')
  await expect(page.getByTestId(`advice-${A}`)).toContainText(names.s2!)
  await page.getByTestId(`advice-use-${A}`).or(page.getByTestId(`advice-use-low-${A}`)).first().click()
  await expect(page.getByTestId(`short-supplier-${A}`)).toHaveValue('s2'); await expect(page.getByTestId(`short-price-${A}`)).toHaveValue('18')
  // + New supplier in a popup: nothing typed is lost and the new one is chosen
  await page.getByTestId(`short-supplier-${M}`).selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last()
  await pop.getByTestId('party-name').fill(`Shortage Supplies ${tag}`)
  await shot(page, '03-new-supplier-popup')
  await pop.getByTestId('party-phone').fill('501112255'); await pop.getByTestId('party-trn').fill(`1${String(tag).padStart(9, '5')}50003`); await pop.getByTestId('party-licence-expiry').fill('2099-06-30')
  await pop.getByTestId('party-address').fill('Al Quoz 3'); await pop.getByTestId('party-state').selectOption('Dubai'); await pop.getByTestId('party-city').selectOption('Dubai')
  await pop.getByTestId('party-save').click()
  await expect(page.getByTestId(`short-supplier-${M}`).locator('option:checked')).toContainText(`Shortage Supplies ${tag}`)
  await expect(page.getByTestId(`qty-${A}`)).toHaveValue('10'); await expect(page.getByTestId(`short-price-${A}`)).toHaveValue('18')
  await page.getByTestId(`short-price-${M}`).fill('11.25')
  await page.getByTestId('short-expected').fill('2099-02-10')
  await expect(page.getByTestId('short-sum')).toContainText('3 draft purchase orders')
  await page.getByTestId('short-sum').scrollIntoViewIfNeeded(); await shot(page, '04-new-order-ready-to-save')
  await page.getByTestId('so-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Purchase orders PO-.*saved as drafts/)
  so1 = (await rows(page, '/sales-orders?full=1')).find(o => o.customerId === 'c4' && o.lines?.some((l: Row) => l.sku === M))!
  expect(so1).toBeTruthy()
  const b = await get(page, `/back-orders/order/${so1.id}`)
  expect(b.sources.map((s: Row) => s.status)).toEqual(['draft', 'draft', 'draft']); expect(b.actions).toEqual([])
})

test('linked both ways: the order shows what was bought for it, each purchase order shows its sales order', async ({ page }) => {
  await signIn(page, 'layla'); await openDoc(page, '/#/sales/orders', so1.docNo)
  const src = (await get(page, `/back-orders/order/${so1.id}`)).sources as Row[]
  await expect(page.getByTestId('so-sources').locator('tbody tr')).toHaveCount(3)
  await expect(page.getByTestId('so-buy-short')).toHaveCount(0) // all of it is being bought
  await page.getByTestId('so-sources').scrollIntoViewIfNeeded(); await shot(page, '05-order-bought-for-this-order')
  await page.locator('[data-testid$="-linked"]').first().click()
  await expect(page.getByText('Bought for this order').last()).toBeVisible(); await shot(page, '06-order-linked-documents')
  await page.keyboard.press('Escape')
  await openDoc(page, '/#/procurement/orders', src[0]!.docNo)
  await expect(page.getByTestId(`for-order-${so1.docNo}`)).toBeVisible(); await shot(page, '07-purchase-order-names-its-sales-order')
  await page.locator('[data-testid$="-linked"]').first().click()
  await expect(page.locator('body')).toContainText('For sales order'); await shot(page, '08-purchase-order-linked-documents')
  await page.keyboard.press('Escape')
  await page.getByTestId(`for-order-${so1.docNo}`).click()
  await expect(drawer(page).getByText(so1.docNo).first()).toBeVisible()
})

test('Sales: accepts a quotation for more than Dubai has; sees the shortage in the lines but is not offered to buy', async ({ page }) => {
  await signIn(page, 'aisha')
  const q = await post(page, '/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: A, qty: 9 }, { sku: B, qty: 4 }, { sku: SVC, qty: 1 }] })
  quoteId = q.id
  await list(page, '/#/sales/orders'); await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('c1'); await addItem(page, A); await page.getByTestId(`qty-${A}`).fill('20')
  await expect(page.getByTestId(`backordered-${A}`)).toBeVisible(); await expect(page.getByTestId('short-box')).toHaveCount(0)
  await shot(page, '09-sales-new-order-no-buying')
})

test('Owner: the accepted quotation, part declined, becomes the order and its purchase orders in the same Save', async ({ page }) => {
  await signIn(page, 'layla')
  const q = await get(page, `/quotations/${quoteId}`)
  await openDoc(page, '/#/sales/quotations', q.docNo)
  if (await page.getByTestId('quote-submit').count()) { await page.getByTestId('quote-submit').click(); await expect(page.getByTestId('quote-submit')).toHaveCount(0) }
  await page.getByTestId('quote-accept').click()
  await page.getByTestId('qa-dec-1').fill('2'); await page.getByTestId('qa-reason-1').fill('Fewer rooms')
  await page.getByTestId('qa-continue').click()
  await expect(page.getByTestId(`qty-${A}`)).toHaveValue('7')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  // 7 wanted, 3 in Dubai Main: 4 short, not 6; the tick is remembered from the last order
  if (!(await page.getByTestId('short-with-order').isChecked())) await page.getByTestId('short-with-order').check()
  await expect(page.getByTestId(`short-buy-${A}`)).toHaveValue('4'); await expect(page.getByTestId(`short-buy-${B}`)).toHaveValue('4')
  // only part of A now, and B is left for later
  await page.getByTestId(`short-buy-${A}`).fill('1'); await expect(page.getByTestId(`short-less-${A}`)).toContainText('3 will still be short')
  await page.getByTestId(`short-on-${B}`).uncheck()
  await page.getByTestId('short-table').scrollIntoViewIfNeeded(); await shot(page, '10-from-quotation-partial')
  await page.getByTestId('so-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Purchase order PO-.*saved as a draft/)
  so2 = (await rows(page, '/sales-orders?full=1')).find(o => o.quoteId === quoteId || o.fromQuote === quoteId || (o.customerId === 'c1' && o.lines?.some((l: Row) => l.sku === SVC)))!
  expect((await get(page, `/back-orders/order/${so2.id}`)).lines.map((l: Row) => [l.sku, Number(l.toBuy)])).toEqual([[A, 3], [B, 4]])
})

test('Purchaser: buys the rest from the saved order in one popup; the button goes', async ({ page }) => {
  // a purchaser has no sales screens: the order's shortage is on the Back Orders page once the order is submitted
  await signIn(page, 'layla'); await openDoc(page, '/#/sales/orders', so2.docNo)
  await press(page, 'so-buy-short')
  await expect(page.getByTestId('buy-short').getByTestId(`short-buy-${A}`)).toHaveValue('3')
  await expect(page.getByTestId('short-with-order')).toHaveCount(0)
  await shot(page, '11-buy-the-shortage-popup')
  await page.getByTestId(`short-price-${A}`).fill(''); await expect(page.getByTestId('buy-short-gap')).toContainText(`unit cost of ${A}`); await expect(page.getByTestId('buy-short-save')).toBeDisabled()
  await page.getByTestId(`short-price-${A}`).fill('18.5')
  await page.getByTestId(`short-on-${B}`).uncheck()
  await page.getByTestId('buy-short-save').click()
  await expect(page.getByTestId('buy-short')).toHaveCount(0)
  await expect(page.getByTestId('so-sources').locator('tbody tr')).toHaveCount(2)
  await expect(page.getByTestId('so-buy-short')).toHaveCount(1) // B is still short
  await shot(page, '12-order-after-buying-part')
  await press(page, 'so-submit').catch(() => {}); await expect(page.getByTestId('so-submit')).toHaveCount(0)
  await signIn(page, 'priya'); await list(page, '/#/inventory/back-orders')
  const po = page.getByTestId(`bo-po-${so2.docNo}-${B}`)
  await expect(po).toBeVisible(); await po.click()
  await expect(page.getByTestId('bo-supplier')).toHaveValue('s3'); await expect(page.getByTestId('bo-cost')).toHaveValue('9'); await expect(page.getByTestId(`advice-best-${B}`)).toContainText('Best supplier')
  await shot(page, '13-purchaser-back-orders-best-supplier')
  await page.getByTestId('bo-save').click(); await expect(po).toHaveCount(0)
  await signIn(page, 'layla'); await openDoc(page, '/#/sales/orders', so2.docNo)
  await expect(page.getByTestId('so-sources').locator('tbody tr')).toHaveCount(3); await expect(page.getByTestId('so-buy-short')).toHaveCount(0)
})

test('Branch Manager (Dubai) buys from an order; Finance too; Sales, Warehouse and HR are not offered it', async ({ page }) => {
  await signIn(page, 'layla')
  const mk = async (c: string, wh: string) => { const o = await post(page, '/sales-orders', { customerId: c, wh, lines: [{ sku: B, qty: 2 }] }); return post(page, `/sales-orders/${o.id}/confirm`) }
  const d1 = await mk('c1', 'WH-DXB-MAIN'), d2 = await mk('c1', 'WH-DXB-MAIN'), s1 = await mk('c4', 'WH-SHJ')
  await signIn(page, 'aisha'); await openDoc(page, '/#/sales/orders', d1.docNo, 'Dubai'); await page.waitForTimeout(600)
  await expect(page.getByTestId('so-buy-short')).toHaveCount(0); await shot(page, '14-sales-order-no-buy-button')
  await signIn(page, 'yousuf'); await openDoc(page, '/#/sales/orders', s1.docNo, 'Sharjah'); await page.waitForTimeout(600)
  await expect(page.getByTestId('so-buy-short')).toHaveCount(0); await shot(page, '15-warehouse-order-no-buy-button')
  await signIn(page, 'mariam'); expect((await page.request.get(`/api/back-orders/order/${d1.id}`)).status()).toBe(403)
  await signIn(page, 'omar'); await openDoc(page, '/#/sales/orders', d1.docNo, 'Dubai')
  await press(page, 'so-buy-short'); await shot(page, '16-branch-manager-buys'); await page.getByTestId('buy-short-save').click()
  await expect(page.getByTestId('so-sources').locator('tbody tr')).toHaveCount(1); await expect(page.getByTestId('so-buy-short')).toHaveCount(0)
  expect((await page.request.get(`/api/back-orders/order/${s1.id}`)).status()).toBe(404) // Sharjah is not this manager's branch
  await signIn(page, 'arjun'); await openDoc(page, '/#/sales/orders', d2.docNo)
  await press(page, 'so-buy-short'); await page.getByTestId('buy-short-save').click()
  await expect(page.getByTestId('so-sources').locator('tbody tr')).toHaveCount(1); await shot(page, '17-finance-bought')
})

test('the whole way: purchase orders issued and received in Sharjah, the order is held in full and can be delivered', async ({ page }) => {
  await signIn(page, 'layla'); await openDoc(page, '/#/sales/orders', so1.docNo)
  if (await page.getByTestId('so-submit').count()) await press(page, 'so-submit')
  await expect(page.getByTestId('so-submit')).toHaveCount(0)
  for (const s of (await get(page, `/back-orders/order/${so1.id}`)).sources as Row[]) { await post(page, `/purchase-orders/${s.id}/confirm`); await post(page, `/purchase-orders/${s.id}/receive`) }
  await openDoc(page, '/#/sales/orders', so1.docNo)
  await expect(page.getByTestId('so-back-ordered')).toHaveCount(0)
  await expect(page.getByTestId('so-sources').getByText('Pending billing')).toHaveCount(3)
  await page.getByTestId('so-sources').scrollIntoViewIfNeeded(); await shot(page, '18-goods-arrived-still-linked')
  expect((await get(page, `/sales-orders/${so1.id}`)).lines.map((l: Row) => Number(l.backOrdered ?? 0))).toEqual([0, 0, 0, 0])
})

test('phone: the shortage on a new order, the popup and the linked purchase orders fit the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla'); await list(page, '/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('c4'); await page.getByTestId('so-wh').selectOption('WH-SHJ')
  await addItem(page, B); await page.getByTestId(`qty-${B}`).fill('5')
  if (!(await page.getByTestId('short-with-order').isChecked())) await page.getByTestId('short-with-order').check()
  await page.getByTestId('short-box').scrollIntoViewIfNeeded(); await fits(page); await shot(page, '19-phone-new-order')
  await page.getByTestId('short-sum').scrollIntoViewIfNeeded(); await shot(page, '20-phone-new-order-end')
  const o = await post(page, '/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: A, qty: 9 }, { sku: B, qty: 2 }] }); const c = await post(page, `/sales-orders/${o.id}/confirm`)
  await openDoc(page, '/#/sales/orders', c.docNo); await press(page, 'so-buy-short'); await fits(page); await shot(page, '21-phone-popup')
  await page.getByTestId('short-sum').scrollIntoViewIfNeeded(); await shot(page, '22-phone-popup-end')
  await page.getByTestId('buy-short-save').click(); await expect(page.getByTestId('so-sources')).toBeVisible()
  await page.getByTestId('so-sources').scrollIntoViewIfNeeded(); await fits(page); await shot(page, '23-phone-bought-for-this-order')
  const src = (await get(page, `/back-orders/order/${c.id}`)).sources as Row[]
  await openDoc(page, '/#/procurement/orders', src[0]!.docNo); await expect(page.getByTestId('for-orders')).toBeVisible(); await fits(page); await shot(page, '24-phone-purchase-order')
})
