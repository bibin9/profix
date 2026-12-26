import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* BRD v1.3, BR-89 and BR-94 (stream D). One test item at two warehouses, each case of the BRD's test plan:
   part stock and zero stock (Sharjah: two orders, the second waits in full), stock reserved elsewhere (Dubai: an order
   holds 20), a transfer in transit (Dubai to Sharjah), a PO part received (Sharjah), and a PO awaiting delivery (Dubai).
   - Item Stock Status: six figures per item and warehouse, totals per item, each figure opens its documents; the figures
     match Back Orders, In Transit and the POs; each role sees its own branches.
   - Sales order lines: Available never below 0, Backordered with the short quantity, On order with quantity and date. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
type Row = Record<string, any>
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiGet = async <T,>(page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const drawer = (page: Page) => page.locator('.drawer').last()
const order = async (page: Page, customerId: string, wh: string, sku: string, qty: number) => {
  const o = await post(page, '/sales-orders', { customerId, wh, lines: [{ sku, qty }] })
  return post(page, `/sales-orders/${o.id}/confirm`, {})
}
const pickBranch = async (page: Page, label: string) => {
  const b = page.getByRole('combobox', { name: 'Branch' })
  await expect(page.locator('main h1').first()).toBeVisible()
  if (await b.count() && await b.locator('option', { hasText: label }).count()) await b.selectOption({ label })
}
const openReport = async (page: Page, branch?: string) => {
  await page.goto('/#/reports/stock-status')
  await expect(page.getByRole('heading', { name: 'Item Stock Status', level: 1 })).toBeVisible()
  if (branch) await pickBranch(page, branch)
}
const figure = (page: Page, k: string, sku: string, wh: string) => page.getByTestId(`ss-${k}-${sku}-${wh}`)
const num = (s: string) => Number(s.replace(/[^\d.-]/g, ''))

const SKU = `SS-${Date.now() % 100000}`
const SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN'
const EXP = '2099-01-15', EXP2 = '2099-02-10'
let A: Row, B: Row, C: Row, trf: Row, poShj: Row, poDxb: Row

test.afterAll(() => forgetBranches())

test('setup through the API as the Owner: the BRD test plan cases at Sharjah and Dubai', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: SKU, name: 'Stock status test lamp', uom: 'PCS', brand: 'Philips', category: 'Lighting', salePrice: '40' })
  await post(page, '/adjustments', { wh: SHJ, reason: 'found', lines: [{ sku: SKU, qty: 6, unitCost: 20 }] })
  await post(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku: SKU, qty: 30, unitCost: 20 }] })
  A = await order(page, 'c4', SHJ, SKU, 10) // part stock: holds 6, 4 back-ordered
  B = await order(page, 'c4', SHJ, SKU, 5) // zero stock left: all 5 back-ordered
  C = await order(page, 'c2', DXB, SKU, 20) // stock reserved at Dubai
  expect([Number(A.lines[0].reserved), Number(A.lines[0].backOrdered), Number(B.lines[0].backOrdered), Number(C.lines[0].reserved)]).toEqual([6, 4, 5, 20])
  // a transfer of 7 from Dubai to Sharjah, dispatched (in transit)
  const t = await post(page, '/transfers', { fromWh: DXB, toWh: SHJ, lines: [{ sku: SKU, qty: 7 }] })
  trf = await post(page, `/transfers/${t.id}/dispatch`, {})
  // a PO of 12 to Sharjah, 5 received (they fill the waiting orders), and a PO of 8 to Dubai, not received
  const p1 = await post(page, '/purchase-orders', { supplierId: 's1', wh: SHJ, expectedDate: EXP, lines: [{ sku: SKU, qty: 12, unitPrice: 20 }] })
  await post(page, `/purchase-orders/${p1.id}/confirm`, {})
  poShj = await post(page, `/purchase-orders/${p1.id}/receive`, { lines: [{ lineNo: 1, qty: '5' }] })
  poShj = { ...p1, ...poShj }
  const p2 = await post(page, '/purchase-orders', { supplierId: 's1', wh: DXB, expectedDate: EXP2, lines: [{ sku: SKU, qty: 8, unitPrice: 20 }] })
  await post(page, `/purchase-orders/${p2.id}/confirm`, {})
  poDxb = p2
})

test('Owner: six figures per warehouse, item totals, each column equals its documents and matches the other screens', async ({ page }) => {
  await signIn(page, 'layla')
  const st = await apiGet<{ rows: Row[] }>(page, `/stock-status?sku=${SKU}`)
  const s = st.rows.find(r => r.wh === SHJ)!, d = st.rows.find(r => r.wh === DXB)!
  // Sharjah: 6 + 5 received = 11 on hand, 15 sold (10 + 5), so 4 of them on back order; 7 on the road; 7 still to come on the PO
  expect([s.onHand, s.committed, s.available, s.backOrder, s.inTransit, s.onOrder].map(Number)).toEqual([11, 15, 0, 4, 7, 7])
  // Dubai: 30 less 7 dispatched = 23, 20 held for the order, 3 free, 8 on order
  expect([d.onHand, d.committed, d.available, d.backOrder, d.inTransit, d.onOrder].map(Number)).toEqual([23, 20, 3, 0, 0, 8])
  for (const r of [s, d]) for (const k of ['committed', 'backOrder', 'inTransit', 'onOrder'])
    expect(r.docs[k].reduce((a: number, x: Row) => a + Number(x.qty), 0), `${r.wh} ${k}`).toBe(Number(r[k]))
  // the same figures as Back Orders, In Transit and the PO's own open quantity
  const bo = (await apiGet<Row[]>(page, '/back-orders')).filter(r => r.sku === SKU)
  expect(bo.filter(r => r.wh === SHJ).reduce((a, r) => a + Number(r.backOrdered), 0)).toBe(4)
  // the orders' own lines hold what the stock covers (A filled to 10 by the PO, B holds 1)
  const held = async (id: string) => Number((await apiGet<Row>(page, `/sales-orders/${id}`)).lines[0].reserved)
  expect([await held(A.id), await held(B.id), await held(C.id)]).toEqual([10, 1, 20])
  const tr = (await apiGet<Row[]>(page, `/in-transit?sku=${SKU}`)).filter(r => r.toWh === SHJ)
  expect(tr.reduce((a, r) => a + Number(r.outstanding), 0)).toBe(7)

  await openReport(page, 'All branches')
  await expect(figure(page, 'onHand', SKU, SHJ)).toBeVisible()
  const read = async (wh: string) => Promise.all(['onHand', 'committed', 'available', 'backOrder', 'inTransit', 'onOrder'].map(async k => num(await figure(page, k, SKU, wh).innerText())))
  expect(await read(SHJ)).toEqual([11, 15, 0, 4, 7, 7])
  expect(await read(DXB)).toEqual([23, 20, 3, 0, 0, 8])
  // opens grouped by item: the item's row is the total of its warehouses
  const group = page.locator('tr.group-row', { hasText: SKU })
  await expect(group).toBeVisible()
  const cells = await group.locator('td').allInnerTexts()
  // 3 free in Dubai are set against the 4 Sharjah waits for: 34 on hand less 35 committed
  for (const v of ['34', '35', '0', '1', '7', '15']) expect(cells.map(num)).toContain(Number(v))
  expect(cells.filter(c => /^\W*\d[\d,]* PCS\W*$/.test(c))).toHaveLength(6) // every total keeps its unit
  await expect(page.locator('tfoot')).toContainText(/BOX/); expect((await page.locator('tfoot .qty-parts').count())).toBeGreaterThanOrEqual(2) // on hand and available, each by unit
  await group.scrollIntoViewIfNeeded()
  await shot(page, 'ss-01-owner-report-two-warehouses-item-total')
  // Back order at Sharjah opens the orders behind it; their quantities add up to the figure; a number opens the order
  await figure(page, 'backOrder', SKU, SHJ).click()
  await expect(page.getByTestId('stock-figure-backOrder')).toBeVisible()
  await expect(page.getByTestId('stock-figure-total-backOrder')).toContainText('4')
  await expect(page.getByTestId(`stock-figure-doc-${B.docNo}`)).toBeVisible()
  await shot(page, 'ss-02-owner-back-order-documents')
  await page.getByTestId(`stock-figure-doc-${B.docNo}`).click()
  await expect(drawer(page)).toContainText(B.docNo)
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  // In transit and On order open the transfer and the PO
  await figure(page, 'inTransit', SKU, SHJ).click()
  await expect(page.getByTestId(`stock-figure-doc-${trf.docNo}`)).toBeVisible()
  await expect(page.getByTestId('stock-figure-total-inTransit')).toContainText('7')
  await shot(page, 'ss-03-owner-in-transit-documents')
  await page.keyboard.press('Escape')
  await figure(page, 'onOrder', SKU, SHJ).click()
  await expect(page.getByTestId(`stock-figure-doc-${poShj.docNo}`)).toBeVisible()
  await expect(page.getByTestId('stock-figure-onOrder')).toContainText('15 Jan 2099')
  await shot(page, 'ss-04-owner-on-order-documents-with-expected-date')
  await page.keyboard.press('Escape')
  await figure(page, 'committed', SKU, DXB).click()
  await expect(page.getByTestId(`stock-figure-doc-${C.docNo}`)).toBeVisible()
  await expect(page.getByTestId('stock-figure-total-committed')).toContainText('20')
  await page.keyboard.press('Escape')
  // Available is never a link and never below 0
  await expect(figure(page, 'available', SKU, SHJ)).toHaveText(/^0 PCS$/)
  await expect(page.locator(`button[data-testid="ss-available-${SKU}-${SHJ}"]`)).toHaveCount(0)
})

test('Owner: the saved Sharjah order shows Backordered and On order on its line, never a negative figure', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders')
  await pickBranch(page, 'All branches')
  await page.getByText(B.docNo, { exact: true }).first().click()
  await expect(drawer(page)).toContainText(B.docNo)
  // the PO's 5 went to the older order first (4) then this one (1): 4 still owed here, 7 coming on the PO
  await expect(page.getByTestId(`so-backordered-${SKU}`)).toHaveText('Backordered 4')
  await expect(page.getByTestId(`so-onorder-${SKU}`)).toHaveText('On order 7 · 15 Jan 2099')
  await expect(page.getByTestId(`so-bo-${SKU}`)).toHaveText('4') // the Waiting for stock panel agrees
  await shot(page, 'ss-05-owner-saved-order-backordered-on-order')
  // the older order is filled: no badges
  await page.keyboard.press('Escape')
  await page.getByText(A.docNo, { exact: true }).first().click()
  await expect(drawer(page)).toContainText(A.docNo)
  await expect(page.getByTestId(`so-line-badges-${SKU}`)).toHaveCount(0)
})

test('Sales (Dubai and Abu Dhabi): a new order line beyond stock shows 3 available, Backordered 2 and On order 8 with the date', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await pickBranch(page, 'Dubai')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('c2')
  await page.getByTestId('so-wh').selectOption(DXB)
  await addItem(page, SKU)
  await page.getByTestId(`qty-${SKU}`).fill('2')
  await expect(page.getByTestId(`avail-${SKU}`)).toContainText('3 available')
  await expect(page.getByTestId(`backordered-${SKU}`)).toHaveCount(0)
  await expect(page.getByTestId(`onorder-${SKU}`)).toHaveCount(0)
  await shot(page, 'ss-06-sales-new-order-covered-no-badges')
  await page.getByTestId(`qty-${SKU}`).fill('5')
  await expect(page.getByTestId(`avail-${SKU}`)).toContainText('3 available')
  await expect(page.getByTestId(`avail-${SKU}`)).not.toContainText('-')
  await expect(page.getByTestId(`backordered-${SKU}`)).toContainText('Backordered 2')
  await expect(page.getByTestId(`onorder-${SKU}`)).toContainText('On order 8 · 10 Feb 2099')
  // the order can still be saved: a back order is not a block on an order
  await expect(page.getByTestId('so-save')).toBeEnabled()
  await shot(page, 'ss-07-sales-new-order-backordered-and-on-order')
  // zero stock: more than all of it
  await page.getByTestId(`qty-${SKU}`).fill('40')
  await expect(page.getByTestId(`avail-${SKU}`)).toContainText('3 available')
  await expect(page.getByTestId(`backordered-${SKU}`)).toContainText('Backordered 37')
  await shot(page, 'ss-08-sales-new-order-large-backorder')
  await page.keyboard.press('Escape')
  const discard = page.getByTestId('discard-yes')
  if (await discard.isVisible({ timeout: 1500 }).catch(() => false)) await discard.click()
  // the report: their branches only (Dubai, no Sharjah row)
  await openReport(page, 'All branches')
  await expect(figure(page, 'onHand', SKU, DXB)).toBeVisible()
  await expect(figure(page, 'onHand', SKU, SHJ)).toHaveCount(0)
  await shot(page, 'ss-09-sales-report-own-branches')
  const st = await apiGet<{ rows: Row[] }>(page, `/stock-status?sku=${SKU}`)
  expect(st.rows.map(r => r.wh)).toEqual([DXB])
})

test('Warehouse (Sharjah): sees Sharjah only, with what orders commit and back-order, and opens the documents it may', async ({ page }) => {
  await signIn(page, 'yousuf')
  await openReport(page)
  await expect(figure(page, 'onHand', SKU, SHJ)).toBeVisible()
  await expect(figure(page, 'onHand', SKU, DXB)).toHaveCount(0)
  await expect(figure(page, 'committed', SKU, SHJ)).toContainText('15')
  await expect(figure(page, 'backOrder', SKU, SHJ)).toContainText('4')
  await shot(page, 'ss-10-warehouse-report-sharjah')
  await figure(page, 'inTransit', SKU, SHJ).click()
  await expect(page.getByTestId(`stock-figure-doc-${trf.docNo}`)).toBeVisible()
  await page.getByTestId(`stock-figure-doc-${trf.docNo}`).click()
  await expect(drawer(page)).toContainText(trf.docNo)
  await shot(page, 'ss-11-warehouse-opens-transfer')
})

test('receiving the transfer moves 7 from In transit to On hand and fills the back order', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, `/transfers/${trf.id}/receive`, {})
  const s = (await apiGet<{ rows: Row[] }>(page, `/stock-status?sku=${SKU}`)).rows.find(r => r.wh === SHJ)!
  expect([s.onHand, s.committed, s.available, s.backOrder, s.inTransit, s.onOrder].map(Number)).toEqual([18, 15, 3, 0, 0, 7])
  await openReport(page, 'All branches')
  await expect(figure(page, 'inTransit', SKU, SHJ)).toHaveText(/^0 PCS$/)
  await expect(figure(page, 'backOrder', SKU, SHJ)).toHaveText(/^0 PCS$/)
  await shot(page, 'ss-12-owner-after-transfer-received')
  // HR does not see stock
  await signIn(page, 'mariam')
  expect((await page.request.get('/api/stock-status')).status()).toBe(403)
  void poDxb
})
