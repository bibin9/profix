import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { at, closeBatchList, get, go, KEEPER, kept, KPW, list, makeKeeper, openBatches, openBatchList, openRow, post, shot, signIn, submit, uniq } from './acceptance-helpers'

/* 27 Dec (client: "an item is held in 3 batches: I must be able to select the one about to expire, it must be on top, and it must be
   sold from that batch; the stock kept that way, this many gone from it, this many left in the other"). The batch is chosen
   under the quantity on every form that sells, by the role that uses it, and what left each batch is read back from the stock. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN'
/** glue: batch and expiry; fit: a service; plain: a stock item without batches */
let glue = '', fit = '', cust = '', soNo = ''
const plain = 'LED-12', SOON = `SOON-${n}`, MID = `MID-${n}`, LATE = `LATE-${n}`, GONE = `GONE-${n}`

const left = async (page: Page, wh: string) => Object.fromEntries((await list(page, `/stock/batches?all=1&sku=${glue}&wh=${wh}`)).map(b => [b.batchNo, Number(b.onHand)]))
/** What each batch lost while f ran. */
const taken = async (page: Page, wh: string, f: () => Promise<unknown>) => { const was = await left(page, wh); await f(); const now = await left(page, wh); return Object.fromEntries(Object.keys(was).map(k => [k, was[k]! - (now[k] ?? 0)]).filter(x => x[1])) }
const open = async (page: Page, start: string, id = glue) => { await at(page, `${start}-pick-${id}`).click(); await expect(at(page, 'batch-pick')).toBeVisible(); await expect(at(page, `batch-row-${SOON}`)).toBeVisible() }
const use = async (page: Page, start: string, batch: string, id = glue) => { await open(page, start, id); await at(page, `batch-use-${batch}`).click(); await expect(at(page, 'batch-pick')).toHaveCount(0); await expect(at(page, `${start}-picked-${id}`)).toContainText(batch) }
const newOrder = async (page: Page, wh: string, qty: number) => {
  await go(page, '/#/sales/orders'); await at(page, 'so-new').or(page.getByRole('button', { name: /New sales order/ })).first().click()
  await at(page, 'so-customer').selectOption(cust); await at(page, 'so-wh').selectOption(wh); await addItem(page, glue); await at(page, `qty-${glue}`).fill(String(qty))
}
const order = async (page: Page, wh: string, qty: number, batches?: object[]) => { const o = await post(page, '/sales-orders', { customerId: cust, wh, lines: [{ sku: glue, qty, unitPrice: '20', ...(batches ? { batches } : {}) }] }); await post(page, `/sales-orders/${o.id}/confirm`); return o }

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  const item = async (sku: string, name: string, over: object) => (await post(page, '/items', { sku, brand: 'Generic', name, uom: 'PCS', salePrice: '20', stdCost: '9', ...over })).sku as string
  glue = await item(`GLU-${n}`, `Contact glue 1L ${n}`, { batchTracked: true, hasExpiry: true })
  fit = await item(`FIT-${n}`, `Fitting service ${n}`, { kind: 'service' })
  cust = (await post(page, '/customers', { name: `Batch customer ${n}`, phone: '+971 4 555 0111', city: 'Dubai', creditDays: 30, creditLimit: '0' })).id
  for (const wh of [DXB, SHJ]) await post(page, '/adjustments', { wh, reason: 'found', lines: [{ sku: glue, qty: 105, unitCost: '9', batches: [
    { batchNo: LATE, qty: 60, expiryDate: day(300) }, { batchNo: SOON, qty: 10, expiryDate: day(20) }, { batchNo: MID, qty: 30, expiryDate: day(120) }, { batchNo: GONE, qty: 5, expiryDate: day(-3) }] }] })
  await page.close()
})

test('Sales: the batches of an item, the one that expires first on top; the order is sold from the one chosen', async ({ page }) => {
  await signIn(page, 'aisha'); await newOrder(page, DXB, 8); await addItem(page, plain); await addItem(page, fit)
  // without a choice the nearest expiry goes, and the button says so; an item without batches and a service have no button
  await expect(at(page, `line-picked-${glue}`)).toContainText(SOON); await expect(at(page, `line-pick-${glue}`)).toHaveAttribute('title', /Nearest expiry first/)
  await expect(at(page, `line-pick-${plain}`)).toHaveCount(0); await expect(at(page, `line-pick-${fit}`)).toHaveCount(0)
  await at(page, `line-pick-${glue}`).scrollIntoViewIfNeeded(); await shot(page, '01-sales-order-line')
  await open(page, 'line')
  expect(await page.locator('[data-testid^="batch-row-"]').evaluateAll(x => x.map(e => e.getAttribute('data-testid')))).toEqual([SOON, MID, LATE, GONE].map(b => `batch-row-${b}`))
  await expect(at(page, `batch-row-${SOON}`).getByTestId('batch-first')).toBeVisible(); await expect(at(page, `batch-use-${GONE}`)).toHaveCount(0); await shot(page, '02-sales-choose-batch')
  // more than the batch has, or than the line, is refused here
  await at(page, `batch-qty-${SOON}`).fill('11'); await expect(at(page, 'batch-pick-sum')).toContainText('has only 10'); await expect(at(page, 'batch-pick-save')).toBeDisabled()
  await at(page, `batch-qty-${SOON}`).fill('5'); await at(page, `batch-qty-${LATE}`).fill('4'); await expect(at(page, 'batch-pick-sum')).toContainText('1 more than the line'); await expect(at(page, 'batch-pick-save')).toBeDisabled()
  await at(page, `batch-use-${LATE}`).click(); await expect(at(page, `line-picked-${glue}`)).toHaveText(new RegExp(LATE)); await expect(at(page, `line-pick-${glue}`)).toHaveAttribute('data-chosen', '1')
  // the choice follows the quantity
  await at(page, `qty-${glue}`).fill('12'); await expect(at(page, `line-picked-${glue}`)).toHaveCount(1); await shot(page, '03-sales-batch-chosen')
  await at(page, 'so-save').click(); await expect(at(page, 'so-submit')).toBeVisible()
  await expect(at(page, `so-batch-${glue}`)).toContainText(`${LATE} × 12`); await at(page, `so-batch-${glue}`).scrollIntoViewIfNeeded(); await shot(page, '04-sales-order-saved')
  await at(page, 'so-submit').click(); await expect(at(page, 'so-submit')).toHaveCount(0)
  const o = (await list(page, '/sales-orders')).find(x => x.customerId === cust)!; soNo = o.docNo
})

test('Sales: Edit order opens with the batch chosen, and it can be changed', async ({ page }) => {
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/orders', soNo); await at(page, 'so-amend').click()
  await expect(at(page, `line-picked-${glue}`)).toContainText(LATE); await open(page, 'line'); await at(page, `batch-qty-${LATE}`).fill('7'); await at(page, `batch-qty-${MID}`).fill('5')
  await expect(at(page, 'batch-pick-sum')).toContainText('12 of 12'); await shot(page, '05-sales-split-two-batches'); await at(page, 'batch-pick-save').click()
  await expect(at(page, `line-picked-${glue}`)).toHaveText(/2 batches/); await at(page, 'so-amend-save').click(); await openBatchList(page, `so-batch-${glue}`); await expect(at(page, `so-batch-${glue}`)).toHaveCount(2)
})

test('Dubai storekeeper: the delivery note opens with the batches of the order; part of it, then the rest', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/orders', soNo); await at(page, 'so-send-dn').click()
  await expect(at(page, `review-picked-${glue}`)).toHaveText(/2 batches/); await expect(at(page, `review-pick-${plain}`)).toHaveCount(0)
  await at(page, `review-qty-${glue}`).fill('9'); await expect(at(page, `review-pick-${glue}`)).toHaveAttribute('title', new RegExp(`${LATE} × 4`)); await shot(page, '06-storekeeper-review')
  await at(page, 'review-post').click(); await kept(page, '07-storekeeper-delivery'); await openBatchList(page, `pdraft-lot-${glue}`); await expect(at(page, `pdraft-lot-${glue}`)).toHaveCount(2); await shot(page, '07b-storekeeper-draft-batches'); await closeBatchList(page)
  // Edit on the draft keeps them
  await at(page, 'pdraft-edit').click(); await expect(at(page, `review-picked-${glue}`)).toHaveText(/2 batches/); await at(page, 'review-post').click(); await kept(page, '07-storekeeper-delivery-again')
  let dn = ''
  expect(await taken(page, DXB, async () => { dn = await submit(page, '08-storekeeper-delivery') })).toEqual({ [MID]: 5, [LATE]: 4 })
  await openRow(page, '/#/sales/delivery-notes', dn); await expect(at(page, 'dn-batch-0-open')).toHaveAttribute('title', new RegExp(`${LATE}.*× 4`)); await at(page, 'dn-lines').scrollIntoViewIfNeeded(); await shot(page, '09-delivery-note-batches')
  // the rest: what is left of the choice comes by itself, and going back to the nearest expiry names that batch
  await openRow(page, '/#/sales/orders', soNo); await at(page, 'so-send-dn').click(); await expect(at(page, `review-picked-${glue}`)).toContainText(LATE)
  await open(page, 'review'); await at(page, 'batch-pick-auto').click(); await expect(at(page, `review-picked-${glue}`)).toContainText(SOON)
  await at(page, 'review-post').click(); await kept(page, '10-storekeeper-rest'); expect(await taken(page, DXB, () => submit(page, '10-storekeeper-rest'))).toEqual({ [SOON]: 3 })
})

test('Owner: deliver and invoice together from the batch about to expire', async ({ page }) => {
  await signIn(page, 'layla'); const o = await order(page, DXB, 3); await openRow(page, '/#/sales/orders', o.docNo); await at(page, 'so-deliver').click()
  await use(page, 'review', LATE); await shot(page, '11-owner-deliver-invoice'); await at(page, 'review-post').click(); await kept(page, '12-owner-deliver-invoice')
  await expect(at(page, `pdraft-lot-${glue}`)).toContainText(LATE); expect(await taken(page, DXB, () => submit(page, '12-owner-deliver-invoice'))).toEqual({ [LATE]: 3 })
  // everything on the order is delivered and billed: no step is left on it
  await openRow(page, '/#/sales/orders', o.docNo); for (const b of ['so-deliver', 'so-send-dn', 'so-invoice']) await expect(at(page, b)).toHaveCount(0)
})

test('Owner and Finance: a direct invoice over two batches; Edit on the posted invoice shows them', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/sales/invoices'); await at(page, 'inv-new').click(); await at(page, 'so-customer').selectOption(cust); await at(page, 'so-wh').selectOption(DXB); await addItem(page, glue); await at(page, `qty-${glue}`).fill('12')
  await expect(at(page, `line-picked-${glue}`)).toHaveText(/2 batches/) // more than the soonest has: the rest from the next
  await use(page, 'line', MID); await shot(page, '13-owner-direct-invoice'); await at(page, 'inv-save').click(); await kept(page, '14-owner-direct-invoice')
  let no = ''; expect(await taken(page, DXB, async () => { no = await submit(page, '14-owner-direct-invoice') })).toEqual({ [MID]: 12 })
  // Finance may not deliver goods, so the invoice that sent them is the Owner's to change, and the screen says why
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/invoices', no); await expect(at(page, 'posted-edit-why')).toContainText('cannot deliver goods'); await expect(at(page, 'posted-amend')).toHaveCount(0)
  await signIn(page, 'layla'); await openRow(page, '/#/sales/invoices', no); await at(page, 'posted-amend').click(); await at(page, 'posted-amend-reason').fill('Wrong batch was sent'); await at(page, 'posted-amend-go').click()
  await expect(at(page, `line-picked-${glue}`)).toContainText(MID); await use(page, 'line', LATE); await at(page, `line-pick-${glue}`).scrollIntoViewIfNeeded(); await shot(page, '15-owner-edit-posted-invoice')
  expect(await taken(page, DXB, async () => { await at(page, 'inv-save').click(); await expect(at(page, 'inv-save')).toHaveCount(0); await expect(at(page, 'posted-amend')).toBeVisible() })).toEqual({ [MID]: -12, [LATE]: 12 })
})

test('Owner: two orders on one delivery note, each from its own batch', async ({ page }) => {
  await signIn(page, 'layla'); const a = await order(page, SHJ, 4, [{ batchNo: LATE, qty: 4 }]), b = await order(page, SHJ, 6)
  await go(page, '/#/sales/orders'); await at(page, 'so-multi-deliver').click(); await at(page, 'so-multi-customer').selectOption(cust)
  await at(page, `so-multi-pick-${a.docNo}`).check(); await at(page, `so-multi-pick-${b.docNo}`).check()
  await expect(at(page, `so-multi-picked-${a.docNo}-1`)).toContainText(LATE); await expect(at(page, `so-multi-picked-${b.docNo}-1`)).toContainText(SOON)
  await use(page, 'so-multi', MID, `${b.docNo}-1`); await at(page, 'so-multi-lines').scrollIntoViewIfNeeded(); await shot(page, '16-owner-several-orders')
  await at(page, 'so-multi-save').click(); await kept(page, '17-owner-several-orders'); expect(await taken(page, SHJ, () => submit(page, '17-owner-several-orders'))).toEqual({ [LATE]: 4, [MID]: 6 })
})

test('Sharjah warehouse: a delivery note without an order, from its own store\'s batches', async ({ page }) => {
  await signIn(page, 'yousuf'); await go(page, '/#/sales/orders'); await at(page, 'dn-new').click(); if (await at(page, 'pick-without-btn').isVisible({ timeout: 2000 }).catch(() => false)) await at(page, 'pick-without-btn').click()
  await at(page, 'dn-customer').selectOption(cust); await at(page, 'dn-wh').selectOption(SHJ); await addItem(page, glue); await at(page, `qty-${glue}`).fill('5'); await use(page, 'line', LATE); await shot(page, '18-warehouse-direct-note')
  await at(page, 'dn-save').click(); await kept(page, '19-warehouse-direct-note'); expect(await taken(page, SHJ, () => submit(page, '19-warehouse-direct-note'))).toEqual({ [LATE]: 5 })
})

test('Owner: an invoice whose goods follow, and Edit on its posted delivery note', async ({ page }) => {
  await signIn(page, 'layla'); const v = await post(page, '/sales-invoices', { customerId: cust, wh: SHJ, lines: [{ sku: glue, qty: 5, unitPrice: '20', batches: [{ batchNo: LATE, qty: 5 }] }, { sku: plain, qty: 1, unitPrice: '38' }] })
  await openRow(page, '/#/sales/invoices', v.docNo); await at(page, 'inv-deliver').click(); await expect(at(page, `review-picked-${glue}`)).toContainText(LATE); await expect(at(page, `review-pick-${plain}`)).toHaveCount(0)
  await at(page, `review-qty-${glue}`).fill('3'); await use(page, 'review', MID); await shot(page, '19b-owner-invoice-goods-follow'); await at(page, 'review-post').click(); await kept(page, '19c-owner-invoice-goods-follow')
  let dn = ''; expect(await taken(page, SHJ, async () => { dn = await submit(page, '19c-owner-invoice-goods-follow') })).toEqual({ [MID]: 3 })
  await openRow(page, '/#/sales/delivery-notes', dn); await at(page, 'posted-amend').click(); await at(page, 'posted-amend-reason').fill('Wrong batch was sent'); await at(page, 'posted-amend-go').click()
  await expect(at(page, `review-picked-${glue}`)).toContainText(MID); await expect(at(page, `review-qty-${glue}`)).toHaveValue('3'); await use(page, 'review', LATE); await shot(page, '19d-owner-edit-posted-note')
  expect(await taken(page, SHJ, async () => { await at(page, 'review-post').click(); await expect(at(page, 'review-post')).toHaveCount(0); await expect(at(page, 'dn-lines')).toContainText(LATE) })).toEqual({ [MID]: -3, [LATE]: 3 })
})

test('Two orders choose the same batch: the second is told, and Submit never sends another batch in its place', async ({ page }) => {
  await signIn(page, 'layla'); const have = (await left(page, SHJ))[SOON]!, a = await order(page, SHJ, have, [{ batchNo: SOON, qty: have }]), b = await order(page, SHJ, 2, [{ batchNo: SOON, qty: 2 }])
  await post(page, `/sales-orders/${a.id}/deliver`, { date: day(0) })
  await signIn(page, 'yousuf'); await openRow(page, '/#/sales/orders', b.docNo); await at(page, 'so-send-dn').click()
  await expect(at(page, `review-pick-gone-${glue}`)).toContainText(SOON); await shot(page, '20-warehouse-batch-used-up')
  await at(page, `review-pick-${glue}`).click(); await at(page, `batch-use-${MID}`).click()
  await expect(at(page, `review-pick-gone-${glue}`)).toHaveCount(0); await at(page, 'review-post').click(); await kept(page, '21-warehouse-other-batch'); expect(await taken(page, SHJ, () => submit(page, '21-warehouse-other-batch'))).toEqual({ [MID]: 2 })
})

test('Point of sale: the cashier picks the batch on the bill', async ({ page }) => {
  await signIn(page, 'layla'); const f = (await get(page, '/company')).features ?? { industries: ['trading', 'contracting'] }
  // the till is a retail screen: switched on as the Owner does
  expect((await page.request.put('/api/company/features', { data: { ...f, industries: [...new Set([...f.industries, 'retail'])] } })).status()).toBe(200)
  const t = await post(page, '/pos/terminals', { name: `Till ${n}`, wh: DXB }); await post(page, '/pos/shifts', { terminalId: t.id, float: '100' })
  await go(page, '/#/sales/pos'); const tills = page.getByLabel('Till', { exact: true }); if (await tills.isVisible().catch(() => false)) await tills.selectOption(t.id)
  await at(page, 'pos-scan').fill(glue); await at(page, `pos-tile-${glue}`).click(); await expect(at(page, `pos-picked-${glue}`)).toContainText(SOON); await use(page, 'pos', LATE)
  // the batch must not push the bill past its box, on a desktop or a phone
  const inBox = async () => expect(await page.locator('.pos-bill').evaluate(b => b.querySelector('table')!.getBoundingClientRect().right - b.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
  await inBox(); await shot(page, '22-point-of-sale')
  await page.setViewportSize({ width: 390, height: 844 }); await at(page, 'pos-cart').scrollIntoViewIfNeeded(); await shot(page, '22b-phone-point-of-sale'); await inBox(); await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Exact cash' }).click(); expect(await taken(page, DXB, async () => { await at(page, 'pos-charge').click(); await expect(at(page, 'pos-cart')).toHaveCount(0) })).toEqual({ [LATE]: 1 })
})

test('Pick list names the batch chosen on the order', async ({ page }) => {
  await signIn(page, 'layla'); const o = await order(page, DXB, 5, [{ batchNo: LATE, qty: 3 }, { batchNo: MID, qty: 2 }]), b = await order(page, DXB, 2, [{ batchNo: LATE, qty: 2 }])
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/pick-lists'); await at(page, 'pick-wh').selectOption(DXB); await at(page, `pick-tick-${o.docNo}`).check(); await at(page, `pick-tick-${b.docNo}`).check(); await at(page, 'pick-create').click()
  await expect(page.getByText(`${LATE} × 5, ${MID} × 2`).first()).toBeVisible(); await page.getByText(`${LATE} × 5, ${MID} × 2`).first().scrollIntoViewIfNeeded(); await shot(page, '23-storekeeper-pick-list')
})

test('Stock batch by batch: how much came in, was sold and is left', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/batches'); await page.getByPlaceholder(/Filter this list/).first().fill(glue)
  const row = (b: string) => at(page, 'lot-table').getByRole('row', { name: new RegExp(b) }).first()
  const b = Object.fromEntries((await list(page, `/stock/batches?all=1&sku=${glue}&wh=${DXB}`)).map(x => [x.batchNo, x]))
  await expect(row(SOON)).toContainText(String(Number(b[SOON]!.sold))); await expect(row(SOON)).toContainText(String(Number(b[SOON]!.onHand))); await expect(row(SOON)).toContainText('Expiring soon'); await expect(row(GONE)).toContainText('Expired')
  await shot(page, '24-storekeeper-stock-by-batch')
  await signIn(page, 'layla'); const rest = (await left(page, SHJ))[SOON]!; if (rest) { const x = await order(page, SHJ, rest); await post(page, `/sales-orders/${x.id}/deliver`, { date: day(0) }) }
  await signIn(page, 'yousuf'); await go(page, '/#/inventory/batches'); await at(page, 'lot-tab-finished').click(); await page.getByPlaceholder(/Filter this list/).first().fill(glue); await expect(row(SOON)).toContainText('Finished'); await shot(page, '25-warehouse-finished-batches')
  await signIn(page, 'aisha'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: glue }))}`); await expect(at(page, `item-lot-${SOON}`).first()).toBeVisible(); await at(page, 'item-lots').scrollIntoViewIfNeeded(); await shot(page, '26-sales-item-batches')
})

test('Phone: the order, the popup, the delivery and the stock by batch fit the screen; and in Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'aisha')
  const fits = async (what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(0)
  await newOrder(page, DXB, 6); await at(page, `line-pick-${glue}`).scrollIntoViewIfNeeded(); await fits('order'); await shot(page, '27-phone-order-line')
  await open(page, 'line'); await fits('popup'); await shot(page, '28-phone-choose-batch')
  for (const b of [SOON, MID, LATE]) { const x = (await at(page, `batch-use-${b}`).boundingBox())!; expect(x.x + x.width).toBeLessThanOrEqual(390); expect(x.height).toBeGreaterThanOrEqual(40) }
  await at(page, `batch-use-${LATE}`).click(); await at(page, `line-pick-${glue}`).scrollIntoViewIfNeeded(); await shot(page, '29-phone-batch-chosen')
  await signIn(page, 'layla'); const o = await order(page, DXB, 4, [{ batchNo: LATE, qty: 4 }]); await signIn(page, KEEPER, KPW)
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'so', id: o.id }))}`); await at(page, 'so-send-dn').click(); await at(page, `review-pick-${glue}`).scrollIntoViewIfNeeded(); await fits('review'); await shot(page, '30-phone-delivery')
  await go(page, '/#/inventory/batches'); await expect(at(page, 'lot-table')).toBeVisible(); await fits('batches'); await shot(page, '31-phone-stock-by-batch'); await page.getByPlaceholder(/Filter this list/).first().fill(glue); await at(page, 'lot-table').scrollIntoViewIfNeeded(); await page.mouse.wheel(0, 500); await shot(page, '31b-phone-stock-by-batch-list')
  await signIn(page, 'aisha'); await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }); await newOrderAr(page); await open(page, 'line'); await expect(at(page, 'batch-pick')).toContainText('تنتهي أولاً'); await fits('Arabic popup'); await shot(page, '32-phone-arabic')
})
const newOrderAr = async (page: Page) => { await go(page, '/#/sales/orders'); await page.getByRole('button', { name: 'أمر بيع جديد' }).first().click(); await at(page, 'so-customer').selectOption(cust); await at(page, 'so-wh').selectOption(DXB); await addItem(page, glue); await at(page, `qty-${glue}`).fill('6') }
