import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { at, batchesDone, closeBatchList, drawer, go, KEEPER, kept, KPW, list, makeKeeper, openBatches, openBatchList, post, shot, signIn, submit, uniq, type Row } from './acceptance-helpers'

/* 27 Dec (client: "GRN edit opens as a popup, I want it full screen", and "of 500 items 200 are one batch, 100 another, the rest a
   third, each with its own expiry"): Edit of a receipt or a delivery made from its order fills the screen, and one line takes
   several batches, each with its quantity and dates, on every screen that brings goods in. By the role that does it, and read
   back from the stock. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN'
let paint = '', grout = '', po: Row, po2: Row, multi: Row[], phone: Row, grnNo = ''

const lots = async (page: Page, sku: string, wh: string) => Object.fromEntries((await list(page, `/stock/batches?sku=${sku}&wh=${wh}`)).filter(b => Number(b.onHand)).map(b => [b.batchNo, [Number(b.onHand), b.expiryDate ? String(b.expiryDate).slice(0, 10) : null]]))
const add = async (page: Page, sku: string, qty: number) => { await batchesDone(page); await page.getByTestId('line-add-item').last().selectOption(sku); await at(page, `qty-${sku}`).fill(String(qty)) }
/** One batch of a line: its place (1 is the first), its number, quantity and expiry. */
const part = async (page: Page, start: string, id: string, i: number, batch: string, qty?: number, exp?: string) => {
  const end = i > 1 ? `${id}-${i}` : id
  await at(page, `${start}-batch-${end}`).fill(batch)
  if (qty != null) await at(page, `${start}-lotqty-${end}`).fill(String(qty))
  if (exp) await at(page, `${start}-exp-${end}`).fill(exp)
}
const openPO = async (page: Page, no: string) => { await go(page, '/#/procurement/orders'); await page.getByText(no).first().click(); await expect(drawer(page)).toContainText(no) }
const openGRN = async (page: Page, no: string) => { await go(page, '/#/procurement/receipts'); await page.getByText(no).first().click(); await expect(drawer(page).locator('h2').first()).toContainText(no) }
const edit = async (page: Page, why = 'Batches read wrong') => { await at(page, 'posted-amend').click(); await at(page, 'posted-amend-reason').fill(why); await at(page, 'posted-amend-go').click() }
/** The form fills the screen: a full page with its buttons at the bottom, and no popup on top of the order. */
const full = async (page: Page, form = 'grn-review') => {
  await expect(at(page, form)).toBeVisible(); await expect(page.locator('.modal')).toHaveCount(0)
  const b = (await drawer(page).boundingBox())!, v = page.viewportSize()!, nav = v.width > 800 ? 300 : 0
  expect(b.width, 'as wide as the screen').toBeGreaterThanOrEqual(v.width - nav); expect(b.y + b.height).toBeGreaterThan(v.height - 70)
  await expect(at(page, 'review-post')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThan(2)
}

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  const item = async (sku: string, name: string, over: object) => (await post(page, '/items', { sku, brand: 'Generic', name, uom: 'PCS', salePrice: '18', stdCost: '9', ...over })).sku as string
  paint = await item(`SPL-${n}`, `Emulsion paint ${n}`, { batchTracked: true, hasExpiry: true })
  grout = await item(`SPG-${n}`, `Tile grout ${n}`, { batchTracked: true })
  const order = async (wh: string, lines: object[]) => { const o = await post(page, '/purchase-orders', { supplierId: 's4', wh, lines }); await post(page, `/purchase-orders/${o.id}/confirm`); return o }
  po = await order(SHJ, [{ sku: paint, qty: 500, unitPrice: '9' }, { sku: 'LED-12', qty: 6, unitPrice: '30' }])
  po2 = await order(DXB, [{ sku: paint, qty: 40, unitPrice: '9' }])
  multi = [await order(SHJ, [{ sku: paint, qty: 30, unitPrice: '9' }]), await order(SHJ, [{ sku: grout, qty: 10, unitPrice: '5' }])]
  phone = await order(SHJ, [{ sku: paint, qty: 500, unitPrice: '9' }])
  await page.close()
})

test('Warehouse: 500 received as 200, 100 and 200, each batch with its own expiry; the draft is edited full screen and submitted', async ({ page }) => {
  await signIn(page, 'yousuf'); await openPO(page, po.docNo); await at(page, 'po-receive').click()
  const save = at(page, 'review-post'), gap = at(page, 'review-lot-gap'), sum = at(page, `review-lot-sum-${paint}`)
  await part(page, 'review', paint, 1, `A-${n}`, undefined, day(100)); await expect(gap).toHaveCount(0); await expect(save).toBeEnabled()
  await at(page, `review-lot-add-${paint}`).click()
  await openBatches(page, `review-lotqty-${paint}`); await expect(at(page, `review-lotqty-${paint}`)).toHaveValue('500'); await expect(gap).toContainText('enter the number of batch 2, or remove it'); await expect(save).toBeDisabled(); await shot(page, '01-warehouse-second-batch')
  await at(page, `review-lotqty-${paint}`).fill('200'); await openBatches(page, `review-lotqty-${paint}-2`); await expect(at(page, `review-lotqty-${paint}-2`)).toHaveValue('300') // the last takes the rest
  await part(page, 'review', paint, 2, `a-${n}`, undefined, day(150)); await expect(gap).toContainText(`batch A-${n} is entered twice`)
  await part(page, 'review', paint, 2, `B-${n}`, 100); await expect(gap).toContainText('the batches add up to 300 of 500'); await expect(sum).toHaveText('300 of 500 in batches'); await expect(save).toBeDisabled(); await shot(page, '02-warehouse-200-short')
  await at(page, `review-lot-add-${paint}`).click(); await openBatches(page, `review-lotqty-${paint}-3`); await expect(at(page, `review-lotqty-${paint}-3`)).toHaveValue('200')
  await part(page, 'review', paint, 3, `C-${n}`); await expect(gap).toContainText(`enter the expiry date of batch C-${n}`)
  await part(page, 'review', paint, 3, `C-${n}`, undefined, day(200)); await expect(gap).toHaveCount(0); await expect(sum).toHaveText('500 of 500 in batches'); await shot(page, '03-warehouse-three-batches')
  await at(page, `review-lotqty-${paint}-2`).fill('350'); await expect(gap).toContainText('add up to 550, more than the 500 coming in'); await at(page, `review-lotqty-${paint}-2`).fill('100')
  await save.click(); await kept(page, '04-warehouse-three-batches')
  await openBatchList(page, `pdraft-lot-${paint}`); for (const [i, b, q] of [[0, 'A', 200], [1, 'B', 100], [2, 'C', 200]] as const) { await expect(at(page, `pdraft-lot-${paint}`).nth(i)).toContainText(`${b}-${n}`); await expect(at(page, `pdraft-lot-${paint}`).nth(i)).toContainText(String(q)) }
  await shot(page, '04b-warehouse-draft-batches'); await closeBatchList(page)
  // Edit of the draft fills the screen, with every batch
  await at(page, 'pdraft-edit').click(); await full(page)
  for (const [i, b, q] of [['', 'A', '200'], ['-2', 'B', '100'], ['-3', 'C', '200']] as const) { await openBatches(page, `review-batch-${paint}${i}`); await expect(at(page, `review-batch-${paint}${i}`)).toHaveValue(`${b}-${n}`); await openBatches(page, `review-lotqty-${paint}${i}`); await expect(at(page, `review-lotqty-${paint}${i}`)).toHaveValue(q) }
  await shot(page, '05-warehouse-edit-draft-full-screen')
  // a batch taken off: the last one left takes its quantity
  await at(page, `review-lot-drop-${paint}-2`).click(); await openBatches(page, `review-lotqty-${paint}-2`); await expect(at(page, `review-lotqty-${paint}-2`)).toHaveValue('300'); await expect(gap).toHaveCount(0); await at(page, `review-lot-add-${paint}`).click(); await at(page, `review-lotqty-${paint}-2`).fill('200'); await part(page, 'review', paint, 3, `B-${n}`, 100, day(150))
  await at(page, 'review-post').click(); await kept(page, '06-warehouse-edited'); grnNo = await submit(page, '07-warehouse')
  expect(await lots(page, paint, SHJ)).toEqual({ [`A-${n}`]: [200, day(100)], [`B-${n}`]: [100, day(150)], [`C-${n}`]: [200, day(200)] })
  await openGRN(page, grnNo); await openBatchList(page, `grn-lot-${paint}`); await expect(at(page, `grn-lot-${paint}`).first()).toContainText(`A-${n}`); await shot(page, '08-warehouse-receipt-shows-batches')
})

test('Owner: Edit of the posted receipt fills the screen; quantities, a batch number and an expiry date are corrected', async ({ page }) => {
  await signIn(page, 'layla'); await openGRN(page, grnNo); await edit(page); await full(page)
  await expect(drawer(page).locator('h2').first()).toContainText(`Edit ${grnNo}`); await openBatches(page, `review-batch-${paint}-3`); await expect(at(page, `review-batch-${paint}-3`)).not.toHaveValue(''); await shot(page, '09-owner-edit-receipt-full-screen')
  await part(page, 'review', paint, 1, `A-${n}`, 150, day(105)); await part(page, 'review', paint, 2, `C2-${n}`, 250)
  await expect(at(page, 'review-lot-gap')).toHaveCount(0); await shot(page, '10-owner-edit-receipt-changed')
  await at(page, 'review-post').click(); await expect(at(page, 'review-post')).toHaveCount(0); await expect(drawer(page).locator('h2').first()).toContainText(grnNo); await shot(page, '11-owner-receipt-after-edit')
  expect(await lots(page, paint, SHJ)).toEqual({ [`A-${n}`]: [150, day(105)], [`C2-${n}`]: [250, day(200)], [`B-${n}`]: [100, day(150)] })
  // Cancel leaves it as it was
  await openGRN(page, grnNo); await edit(page); await full(page); await at(page, 'review-back').click(); await expect(at(page, 'grn-review')).toHaveCount(0)
  expect((await lots(page, paint, SHJ))[`A-${n}`]).toEqual([150, day(105)])
})

test('Dubai storekeeper: part of an order with another item beside it, edited full screen with that item on it', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await openPO(page, po2.docNo); await add(page, grout, 9)
  await at(page, `line-lot-add-${grout}`).click(); await part(page, 'line', grout, 1, `G1-${n}`, 5); await part(page, 'line', grout, 2, `G2-${n}`); await at(page, `line-lot-${grout}`).scrollIntoViewIfNeeded(); await shot(page, '12-dubai-beside-the-order')
  await at(page, 'po-receive').click(); await at(page, `review-qty-${paint}`).fill('25'); await part(page, 'review', paint, 1, `D-${n}`, undefined, day(90))
  await at(page, 'review-extra-lots').scrollIntoViewIfNeeded(); await shot(page, '13-dubai-part-of-order'); await at(page, 'review-post').click(); await kept(page, '14-dubai')
  await at(page, 'pdraft-edit').click(); await full(page); await expect(at(page, `review-qty-${paint}`)).toHaveValue('25')
  await expect(at(page, `qty-${grout}`)).toHaveValue('9'); await openBatches(page, `line-batch-${grout}-2`); await expect(at(page, `line-batch-${grout}-2`)).toHaveValue(`G2-${n}`); await shot(page, '15-dubai-edit-full-screen')
  await at(page, `qty-${grout}`).fill('11'); await openBatches(page, `line-lotqty-${grout}-2`); await expect(at(page, `line-lotqty-${grout}-2`)).toHaveValue('6')
  await at(page, 'review-post').click(); await kept(page, '16-dubai'); const no = await submit(page, '17-dubai')
  expect(await lots(page, grout, DXB)).toEqual({ [`G1-${n}`]: [5, null], [`G2-${n}`]: [6, null] }); expect(await lots(page, paint, DXB)).toEqual({ [`D-${n}`]: [25, day(90)] })
  // and once posted, by the Owner
  await signIn(page, 'layla'); await openGRN(page, no); await edit(page); await full(page); await openBatches(page, `line-batch-${grout}`); await expect(at(page, `line-batch-${grout}`)).not.toHaveValue(''); await shot(page, '18-owner-edit-with-extra-item')
  await at(page, `review-qty-${paint}`).fill('20'); await at(page, 'review-post').click(); await expect(at(page, 'review-post')).toHaveCount(0)
  expect(await lots(page, paint, DXB)).toEqual({ [`D-${n}`]: [20, day(90)] }); expect(await lots(page, grout, DXB)).toEqual({ [`G1-${n}`]: [5, null], [`G2-${n}`]: [6, null] })
})

test('Warehouse: two orders on one receipt, a line of it in two batches; Edit fills the screen', async ({ page }) => {
  await signIn(page, 'yousuf'); await go(page, '/#/procurement/receipts'); await at(page, 'grn-new').click(); await at(page, 'pick-multi-btn').click()
  await at(page, 'grn-multi-supplier').selectOption('s4'); for (const o of multi) await at(page, `grn-multi-pick-${o.docNo}`).check()
  const a = `${multi[0]!.docNo}-1`, b = `${multi[1]!.docNo}-1`
  await at(page, `grn-multi-lot-add-${a}`).click(); await part(page, 'grn-multi', a, 1, `M1-${n}`, 10, day(60)); await part(page, 'grn-multi', a, 2, `M2-${n}`, undefined, day(70)); await part(page, 'grn-multi', b, 1, `M3-${n}`)
  await at(page, 'grn-multi-lines').scrollIntoViewIfNeeded(); expect(await at(page, 'grn-multi-lines').evaluate(t => t.getBoundingClientRect().right), 'no column runs off the screen').toBeLessThanOrEqual(1440); await shot(page, '19-warehouse-two-orders'); await at(page, 'grn-multi-save').click(); await kept(page, '20-warehouse-two-orders'); const no = await submit(page, '21-warehouse-two-orders')
  const now = await lots(page, paint, SHJ); expect([now[`M1-${n}`], now[`M2-${n}`]]).toEqual([[10, day(60)], [20, day(70)]])
  await signIn(page, 'layla'); await openGRN(page, no); await edit(page); await openBatches(page, `grn-multi-batch-${a}-2`); await expect(at(page, `grn-multi-batch-${a}-2`)).toHaveValue(`M2-${n}`); await batchesDone(page); await expect(page.locator('.modal')).toHaveCount(0); await shot(page, '22-owner-edit-two-orders')
  await at(page, `grn-multi-lotqty-${a}`).fill('12'); await at(page, `grn-multi-lotqty-${a}-2`).fill('18'); await at(page, 'grn-multi-save').click(); await expect(at(page, 'grn-multi-save')).toHaveCount(0)
  const then = await lots(page, paint, SHJ); expect([then[`M1-${n}`], then[`M2-${n}`]]).toEqual([[12, day(60)], [18, day(70)]])
})

test('Finance: several batches on a purchase bill and a sales return', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/bills'); await page.getByRole('button', { name: /New (purchase|supplier)? ?bill|Record/i }).first().click()
  if (await at(page, 'pick-without-btn').isVisible().catch(() => false)) await at(page, 'pick-without-btn').click()
  await at(page, 'bill-mode-items').click(); await at(page, 'bill-ref').fill(`SPLIT-${n}`); await at(page, 'bill-items-supplier').selectOption('s4'); await at(page, 'bill-wh').selectOption(DXB); await add(page, paint, 7)
  await at(page, `line-lot-add-${paint}`).click(); await part(page, 'line', paint, 1, `F1-${n}`, 3, day(180)); await part(page, 'line', paint, 2, `F2-${n}`, undefined, day(190)); await at(page, `line-lot-${paint}`).scrollIntoViewIfNeeded(); await shot(page, '23-finance-bill')
  await at(page, 'bill-save').click(); await kept(page, '24-finance-bill'); await submit(page, '25-finance-bill')
  await go(page, '/#/sales/returns'); await at(page, 'srn-new').click(); await at(page, 'pick-without-btn').click(); await at(page, 'ret-party').selectOption('c1'); await at(page, 'ret-wh').selectOption(DXB); await at(page, 'ret-reason').fill('Surplus tins'); await add(page, paint, 5)
  await at(page, `line-lot-add-${paint}`).click(); await part(page, 'line', paint, 1, `R1-${n}`, 4, day(60)); await part(page, 'line', paint, 2, `R2-${n}`, undefined, day(61)); await shot(page, '26-finance-sales-return')
  await at(page, 'srn-direct-save').click(); await kept(page, '27-finance-sales-return'); await submit(page, '28-finance-sales-return')
  const now = await lots(page, paint, DXB); expect(['F1', 'F2', 'R1', 'R2'].map(b => now[`${b}-${n}`]![0])).toEqual([3, 4, 4, 1])
})

test('Dubai storekeeper: several batches without an order, on a material receipt and on a count', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await go(page, '/#/procurement/receipts'); await at(page, 'grn-new').click(); await at(page, 'pick-without-btn').click(); await at(page, 'grn-supplier').selectOption('s4'); await at(page, 'grn-wh').selectOption(DXB); await add(page, paint, 12)
  await at(page, `line-lot-add-${paint}`).click(); await part(page, 'line', paint, 1, `N1-${n}`, 5, day(250)); await part(page, 'line', paint, 2, `N2-${n}`, undefined, day(260)); await shot(page, '29-dubai-without-order')
  await at(page, 'grn-save').click(); await kept(page, '30-dubai-without-order'); await submit(page, '31-dubai-without-order')
  await go(page, '/#/inventory/entries'); await at(page, 'ste-new-receipt').click(); await at(page, 'ste-wh').selectOption(DXB); await at(page, 'ste-reason').fill('Free samples'); await add(page, paint, 4)
  await at(page, `line-lot-add-${paint}`).click(); await part(page, 'line', paint, 1, `S1-${n}`, 1, day(100)); await part(page, 'line', paint, 2, `S2-${n}`, undefined, day(110)); await shot(page, '32-dubai-material-receipt')
  await at(page, 'ste-save').click(); await kept(page, '33-dubai-material-receipt'); await submit(page, '34-dubai-material-receipt')
  const held = Object.values(await lots(page, paint, DXB)).reduce((s, b) => s + Number(b[0]), 0)
  await go(page, '/#/inventory/count'); await at(page, 'count-wh').selectOption(DXB); await page.getByPlaceholder('SKU, name or barcode').fill(paint); await at(page, `count-${paint}`).fill(String(held + 6))
  await at(page, `count-lot-add-${paint}`).click(); await part(page, 'count', paint, 1, `K1-${n}`, 2, day(140)); await part(page, 'count', paint, 2, `K2-${n}`, undefined, day(141)); await shot(page, '35-dubai-count')
  await at(page, 'count-post').click(); await kept(page, '36-dubai-count'); await submit(page, '37-dubai-count')
  const now = await lots(page, paint, DXB); expect(['N1', 'N2', 'S1', 'S2', 'K1', 'K2'].map(b => now[`${b}-${n}`]![0])).toEqual([5, 7, 1, 3, 2, 4])
})

test('Edit of a delivery made from its order fills the screen too, as a draft and once posted', async ({ page }) => {
  await signIn(page, 'layla')
  const so = await post(page, '/sales-orders', { customerId: 'c1', wh: DXB, date: day(0), lines: [{ sku: paint, qty: '6', unitPrice: '18' }] }); await post(page, `/sales-orders/${so.id}/confirm`)
  await go(page, '/#/sales/orders'); await page.getByText(so.docNo).first().click(); await at(page, 'so-deliver').click(); await expect(at(page, 'dn-review')).toBeVisible(); await at(page, `review-qty-${paint}`).fill('4'); await at(page, 'review-post').click(); await kept(page, '38-delivery')
  await at(page, 'pdraft-edit').click(); await full(page, 'dn-review'); await expect(at(page, `review-qty-${paint}`)).toHaveValue('4'); await shot(page, '39-delivery-edit-full-screen'); await at(page, `review-qty-${paint}`).fill('3')
  await at(page, 'review-post').click(); await kept(page, '40-delivery'); const no = await submit(page, '41-delivery') // the note goes with its tax invoice
  await expect(drawer(page).locator('h2').first()).toContainText(no); await edit(page)
  // posted, it is the invoice that is edited: its own form, as before
  await expect(drawer(page).locator('h2').first()).toContainText(`Edit ${no}`); await expect(page.locator('.modal')).toHaveCount(0); await shot(page, '42-delivery-posted-edit')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const boxes = async (page: Page, start: string, id: string, parts: number, name: string) => {
    for (let i = 1; i <= parts; i++) for (const w of ['batch', 'lotqty', 'mfg', 'exp']) {
      const l = at(page, `${start}-${w}-${id}${i > 1 ? `-${i}` : ''}`); await l.scrollIntoViewIfNeeded(); const b = (await l.boundingBox())!
      expect(b.x, `${w} ${i}`).toBeGreaterThanOrEqual(0); expect(b.x + b.width, `${w} ${i}`).toBeLessThanOrEqual(390.5); expect(b.width, `${w} ${i}`).toBeGreaterThanOrEqual(124)
      expect(await l.evaluate((e: HTMLInputElement) => e.scrollWidth - e.clientWidth), `${w} ${i} shows all it holds`).toBeLessThanOrEqual(1)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await page.mouse.move(2, 2); await at(page, `${start}-lot-${id}`).evaluate(e => e.scrollIntoView({ block: 'start' })); await shot(page, name)
  }
  test('Warehouse: three batches received, then Edit full screen', async ({ page }) => {
    await signIn(page, 'yousuf'); await openPO(page, phone.docNo); await at(page, 'po-receive').click()
    for (const i of [1, 2]) { await at(page, `review-lot-add-${paint}`).click(); await openBatches(page, `review-batch-${paint}-${i + 1}`); await expect(at(page, `review-batch-${paint}-${i + 1}`)).toBeVisible() }
    await part(page, 'review', paint, 1, `P1-${n}`, 200, day(100)); await part(page, 'review', paint, 2, `P2-${n}`, 100, day(150)); await part(page, 'review', paint, 3, `P3-${n}`, undefined, day(200))
    await boxes(page, 'review', paint, 3, 'p01-warehouse-three-batches'); await at(page, 'review-post').click(); await kept(page, 'p02-warehouse'); await at(page, 'pdraft-edit').click(); await full(page); await shot(page, 'p03-warehouse-edit-top')
    await boxes(page, 'review', paint, 3, 'p04-warehouse-edit-full-screen'); await at(page, 'review-post').click(); await kept(page, 'p05-warehouse'); const no = await submit(page, 'p06-warehouse')
    await openGRN(page, no); await openBatchList(page, `grn-lot-${paint}`); expect((await at(page, `grn-lot-${paint}`).first().boundingBox())!.width, 'a batch has a row of its own').toBeGreaterThan(250); await shot(page, 'p07-warehouse-receipt')
    await signIn(page, 'layla'); await openGRN(page, no); await edit(page); await full(page); await boxes(page, 'review', paint, 3, 'p08-owner-edit-posted')
  })
  test('Dubai storekeeper and Finance: receipt without an order, count and bill', async ({ page }) => {
    await signIn(page, KEEPER, KPW); await go(page, '/#/procurement/receipts'); await at(page, 'grn-new').click(); await at(page, 'pick-without-btn').click(); await add(page, paint, 12); await at(page, `line-lot-add-${paint}`).click(); await boxes(page, 'line', paint, 2, 'p09-dubai-without-order')
    await go(page, '/#/inventory/count'); await at(page, 'count-wh').selectOption(DXB); await page.getByPlaceholder('SKU, name or barcode').fill(paint); await at(page, `count-${paint}`).fill('9999'); await at(page, `count-lot-add-${paint}`).click(); await boxes(page, 'count', paint, 2, 'p10-dubai-count')
    await signIn(page, 'arjun'); await openPO(page, phone.docNo); await at(page, 'po-bill').click(); await add(page, paint, 2); await at(page, `line-lot-add-${paint}`).click(); await boxes(page, 'line', paint, 2, 'p11-finance-bill')
  })
  test('Owner, in Arabic', async ({ page }) => {
    await signIn(page, 'layla'); await page.evaluate(() => localStorage.setItem('profix.lang', 'ar')); await go(page, '/#/procurement/receipts')
    if (await page.locator('html').getAttribute('dir') !== 'rtl') await at(page, 'lang-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await at(page, 'grn-new').click(); await at(page, 'pick-without-btn').click(); await add(page, paint, 12); await at(page, `line-lot-add-${paint}`).click()
    await expect(at(page, `line-lot-add-${paint}`)).toContainText('إضافة دفعة أخرى'); await boxes(page, 'line', paint, 2, 'p12-owner-arabic')
  })
})
