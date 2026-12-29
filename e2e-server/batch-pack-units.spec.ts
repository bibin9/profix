import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { at, batchesDone, closeBatchList, drawer, get, go, KEEPER, kept, KPW, list, makeKeeper, openBatches, openBatchList, openRow, post, shot, signIn, submit, uniq, type Row } from './acceptance-helpers'

/* 28 Dec (client: "why track the batch by pieces only? can we do with the packet or carton also?"): the quantity of a batch is typed
   in cartons, boxes or pieces wherever a batch is named, and shown in packs with the pieces beside it. The stock stays in pieces:
   every step is read back from it. And ("don't jump the fields out of the boxes") each box is measured inside its card. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN', A = `A-${n}`, B = `B-${n}`, PHONE = { width: 390, height: 844 }
let soap = '', po: Row, po2: Row, soNo = '', grn = ''
const lots = async (page: Page, wh: string) => Object.fromEntries((await list(page, `/stock/batches?sku=${soap}&wh=${wh}`)).map(b => [b.batchNo, Number(b.onHand)]))
/** Every box, button and note of the part named sits inside it and inside the screen, none over another, and no text is cut. */
const neat = async (page: Page, id: string, what: string) => { // the popup's buttons stay put while its list scrolls under them, so the list is measured
  const part = id === 'batch-pick' ? at(page, id).locator('.bpick-list') : at(page, id).first()
  const bad = await part.evaluate(root => {
    const out: string[] = [], r = root.getBoundingClientRect(), seen: { n: string; b: DOMRect }[] = []
    for (const e of root.querySelectorAll<HTMLElement>('input, button, small, label > span:not(.qty-mix-wrap), .po-lot-sum')) {
      const b = e.getBoundingClientRect(), nm = e.dataset.testid ?? e.textContent!.slice(0, 30)
      if (!b.width || /-preview$/.test(nm)) continue
      const card = (e.closest('.po-lot-part, .bpick-list li') ?? root).getBoundingClientRect()
      if (b.left < card.left - 0.5 || b.right > card.right + 0.5 || b.top < card.top - 0.5 || b.bottom > card.bottom + 0.5) out.push(`${nm} leaves its card`)
      if (b.left < -0.5 || b.right > innerWidth + 0.5) out.push(`${nm} leaves the screen`)
const text = document.createRange(); text.selectNodeContents(e); const cut = e instanceof HTMLInputElement ? e.scrollWidth - e.clientWidth > 1 : text.getBoundingClientRect().width > b.width + 1 // a link's larger tap area is not its text
      if (cut && getComputedStyle(e).display !== 'inline') out.push(`${nm} is cut`)
      for (const s of seen) if (!e.closest(`[data-testid="${s.n}"]`) && b.left < s.b.right - 1 && b.right > s.b.left + 1 && b.top < s.b.bottom - 1 && b.bottom > s.b.top + 1) out.push(`${nm} lies over ${s.n}`)
      seen.push({ n: nm, b })
    }
    if (r.right > innerWidth + 0.5) out.push('the part leaves the screen')
    return out
  })
  expect(bad, what).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(1)
}
const part = async (page: Page, start: string, i: number, batch: string, qty?: string, exp?: string, id = soap) => {
  const end = i > 1 ? `${id}-${i}` : id
  await at(page, `${start}-batch-${end}`).fill(batch); if (qty) await at(page, `${start}-lotqty-${end}`).fill(qty); if (exp) await at(page, `${start}-exp-${end}`).fill(exp)
}
const add = async (page: Page, qty: string) => { await batchesDone(page); await page.getByTestId('line-add-item').last().selectOption(soap); await typeQty(page, qty) }
/** The line's own quantity, in mixed units. */
const typeQty = async (page: Page, qty: string) => { const u = at(page, `uom-${soap}`); await u.selectOption({ label: 'Mixed units…' }); await at(page, `qty-mix-${soap}`).fill(qty) }

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  soap = (await post(page, '/items', { sku: `SOP-${n}`, brand: 'Generic', name: `Hand soap ${n}`, uom: 'PCS', salePrice: '5', stdCost: '3', batchTracked: true, hasExpiry: true, units: [{ uom: 'BOX', factor: '12' }, { uom: 'CTN', factor: '144' }] })).sku
  const order = async (wh: string, qty: number) => { const o = await post(page, '/purchase-orders', { supplierId: 's4', wh, lines: [{ sku: soap, qty, unitPrice: '3' }] }); await post(page, `/purchase-orders/${o.id}/confirm`); return o }
  po = await order(DXB, 720); po2 = await order(SHJ, 720); await page.close()
})

const receive = async (page: Page, no: string) => { await go(page, '/#/procurement/orders'); await page.getByText(no).first().click(); await at(page, 'po-receive').click() }
test('Dubai storekeeper: 5 cartons received as two batches typed in cartons and boxes; a wrong entry is not saved', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await receive(page, po.docNo)
  await at(page, `review-lot-add-${soap}`).click(); await openBatches(page, `review-lotqty-${soap}`); await expect(at(page, `review-lotqty-${soap}`)).toHaveValue('5 CTN')
  await part(page, 'review', 1, A, '2 CTN 3 BOX', day(100)); await openBatches(page, `review-lotqty-${soap}-eq`); await expect(at(page, `review-lotqty-${soap}-eq`)).toHaveText('= 324 PCS')
  // the last batch takes the rest, and says it in packs
  await openBatches(page, `review-lotqty-${soap}-2`); await expect(at(page, `review-lotqty-${soap}-2`)).toHaveValue('2 CTN 9 BOX'); await part(page, 'review', 2, B, undefined, day(30)); await openBatches(page, `review-lot-sum-${soap}`); await expect(at(page, `review-lot-sum-${soap}`)).toHaveText('5 CTN (720 PCS) of 5 CTN (720 PCS) in batches')
  await neat(page, `review-lot-${soap}`, 'two batches'); await shot(page, '01-dubai-receive-in-cartons')
  await at(page, `review-lotqty-${soap}-2`).fill('2 CRATE'); await openBatches(page, `review-lotqty-${soap}-2-eq`); await expect(at(page, `review-lotqty-${soap}-2-eq`)).toHaveText('Not understood'); await expect(at(page, 'review-lot-gap')).toContainText('cannot be read. Write it like 1 CTN 5 PCS'); await expect(at(page, 'review-post')).toBeDisabled(); await neat(page, `review-lot-${soap}`, 'wrong entry'); await shot(page, '02-dubai-not-understood')
  await at(page, `review-lotqty-${soap}-2`).fill('2 ctn'); await expect(at(page, 'review-lot-gap')).toContainText('4 CTN 3 BOX (612 PCS) of 5 CTN (720 PCS)')
  // a bare number is in pieces, and the note says what it makes
  await at(page, `review-lotqty-${soap}-2`).fill('396'); await openBatches(page, `review-lotqty-${soap}-2-eq`); await expect(at(page, `review-lotqty-${soap}-2-eq`)).toHaveText('= 2 CTN 9 BOX'); await expect(at(page, 'review-lot-gap')).toHaveCount(0)
  await at(page, 'review-post').click(); await kept(page, '03-dubai-receipt'); await openBatchList(page, `pdraft-lot-${soap}`); await expect(at(page, `pdraft-lot-${soap}`)).toHaveCount(2); await expect(at(page, 'batch-list')).toContainText('2 CTN 3 BOX (324 PCS)'); await closeBatchList(page)
  await at(page, 'pdraft-edit').click(); await openBatches(page, `review-lotqty-${soap}`); await expect(at(page, `review-lotqty-${soap}`)).toHaveValue('2 CTN 3 BOX'); await neat(page, `review-lot-${soap}`, 'edit'); await at(page, 'review-post').click(); await kept(page, '04-dubai-receipt')
  grn = await submit(page, '05-dubai-receipt'); expect(await lots(page, DXB)).toEqual({ [A]: 324, [B]: 396 })
  await go(page, '/#/procurement/receipts'); await page.getByText(grn).first().click(); await openBatchList(page, `grn-lot-${soap}`); await expect(at(page, `grn-lot-${soap}`)).toHaveCount(2); await expect(at(page, 'batch-list')).toContainText('2 CTN 3 BOX (324 PCS)'); await shot(page, '06-dubai-receipt-posted')
})

test('Finance: a direct bill in cartons, split over two batches; the posted bill says both', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/bills'); await at(page, 'bill-new').click(); if (await at(page, 'pick-without-btn').isVisible().catch(() => false)) await at(page, 'pick-without-btn').click()
  await at(page, 'bill-mode-items').click(); await at(page, 'bill-ref').fill(`PK-${n}`); await at(page, 'bill-items-supplier').selectOption('s4'); await at(page, 'bill-wh').selectOption(DXB); await add(page, '2 CTN')
  await at(page, `line-lot-add-${soap}`).click(); await part(page, 'line', 1, `F1-${n}`, '1 CTN 6 BOX', day(200)); await part(page, 'line', 2, `F2-${n}`, undefined, day(210)); await openBatches(page, `line-lotqty-${soap}-2`); await expect(at(page, `line-lotqty-${soap}-2`)).toHaveValue('6 BOX')
  await at(page, `line-lot-${soap}`).scrollIntoViewIfNeeded(); await neat(page, `line-lot-${soap}`, 'bill'); await shot(page, '07-finance-bill'); await at(page, 'bill-save').click(); await kept(page, '08-finance-bill'); const no = await submit(page, '09-finance-bill')
  await openRow(page, '/#/finance/bills', no); await openBatchList(page, `bill-lot-${soap}`); await expect(at(page, `bill-lot-${soap}`)).toHaveCount(2); await expect(at(page, 'batch-list')).toContainText('1 CTN 6 BOX (216 PCS)'); await shot(page, '10-finance-bill-posted')
  const now = await lots(page, DXB); expect([now[`F1-${n}`], now[`F2-${n}`]]).toEqual([216, 72])
})

test('Finance: a sales return in two batches, in boxes and pieces', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/sales/returns'); await at(page, 'srn-new').click(); await at(page, 'pick-without-btn').click(); await at(page, 'ret-party').selectOption('c1'); await at(page, 'ret-wh').selectOption(DXB); await at(page, 'ret-reason').fill('Surplus'); await add(page, '1 BOX 5')
  await at(page, `line-lot-add-${soap}`).click(); await part(page, 'line', 1, `R1-${n}`, '1 box', day(60)); await part(page, 'line', 2, `R2-${n}`, undefined, day(61)); await openBatches(page, `line-lotqty-${soap}-2`); await expect(at(page, `line-lotqty-${soap}-2`)).toHaveValue('5 PCS')
  await neat(page, `line-lot-${soap}`, 'return'); await shot(page, '11-finance-sales-return'); await at(page, 'srn-direct-save').click(); await kept(page, '12-finance-sales-return'); await submit(page, '13-finance-sales-return')
  const now = await lots(page, DXB); expect([now[`R1-${n}`], now[`R2-${n}`]]).toEqual([12, 5])
})

test('Sales: the batches of an order chosen in cartons, over two batches', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await at(page, 'so-new').or(page.getByRole('button', { name: /New sales order/ })).first().click()
  await at(page, 'so-customer').selectOption('c1'); await at(page, 'so-wh').selectOption(DXB); await addItem(page, soap); await typeQty(page, '2 CTN 1 BOX')
  await at(page, `line-pick-${soap}`).click(); await expect(at(page, `batch-has-${B}`)).toHaveText('2 CTN 9 BOX (396 PCS) in stock'); await expect(at(page, `batch-qty-${B}`)).toHaveValue('2 CTN 1 BOX')
  await at(page, `batch-qty-${B}`).fill('1 CTN'); await at(page, `batch-qty-${A}`).fill('3 CTN'); await expect(at(page, 'batch-pick-sum')).toContainText('has only 2 CTN 3 BOX (324 PCS) in stock'); await expect(at(page, 'batch-pick-save')).toBeDisabled()
  await at(page, `batch-qty-${A}`).fill('1 CRATE'); await expect(at(page, 'batch-pick-sum')).toContainText('cannot be read'); await expect(at(page, 'batch-pick-save')).toBeDisabled()
  await at(page, `batch-qty-${A}`).fill('1 CTN 1 BOX'); await expect(at(page, 'batch-pick-sum')).toHaveText('2 CTN 1 BOX (300 PCS) of 2 CTN 1 BOX (300 PCS) chosen'); await neat(page, 'batch-pick', 'popup'); await shot(page, '14-sales-choose-in-cartons')
  await at(page, 'batch-pick-save').click(); await expect(at(page, `line-pick-${soap}`)).toHaveAttribute('title', new RegExp(`${A} × 1 CTN 1 BOX`)); await at(page, `line-pick-${soap}`).scrollIntoViewIfNeeded(); await shot(page, '15-sales-order-line')
  await at(page, 'so-save').click(); await openBatchList(page, `so-batch-${soap}`); await expect(at(page, `so-batch-${soap}`).filter({ hasText: A })).toContainText('1 CTN 1 BOX (156 PCS)'); await shot(page, '16-sales-order-saved'); await closeBatchList(page); soNo = /SO-\d{4}-\d+/.exec(await drawer(page).innerText())![0]
  await at(page, 'so-submit').click(); await expect(at(page, 'so-submit')).toHaveCount(0)
})

test('Dubai storekeeper: the pick list says cartons and pieces, what was picked is typed in cartons, and it is delivered', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/pick-lists'); await at(page, 'pick-wh').selectOption(DXB); await at(page, `pick-tick-${soNo}`).check(); await at(page, 'pick-create').click()
  const t = at(page, 'pick-lines'), box = at(page, `pick-qty-${soap}`); await expect(t).toContainText(`${B} × 1 CTN (144 PCS)`); await expect(t).toContainText(`${A} × 1 CTN 1 BOX (156 PCS)`); await expect(t).toContainText(`${soNo} × 2 CTN 1 BOX`)
  await expect(box).toHaveValue('2 CTN 1 BOX'); await box.fill('2 CTNS'); await expect(at(page, 'pick-confirm')).toBeDisabled(); await box.fill('2 CTN 1 BOX'); await expect(at(page, `pick-qty-${soap}-eq`)).toHaveText('= 300 PCS'); await t.scrollIntoViewIfNeeded(); await shot(page, '17-dubai-pick-list')
  await at(page, 'pick-print').click(); const sheet = page.frameLocator('[data-testid=print-frame]').locator('table'); await expect(sheet).toContainText(`${A} × 1 CTN 1 BOX (156 PCS)`); await expect(sheet).toContainText('2 CTN 1 BOX (300 PCS)')
  const html = await page.getByTestId('print-frame').evaluate(f => (f as HTMLIFrameElement).contentDocument!.documentElement.outerHTML), paper = await page.context().newPage(); await paper.setContent(html); await shot(paper, '18-dubai-pick-sheet'); await paper.close()
  await go(page, '/#/inventory/pick-lists'); await at(page, 'pick-wh').selectOption(DXB)
  await at(page, 'pick-list').getByRole('row').nth(1).click(); await at(page, 'pick-confirm').click(); await expect(at(page, 'pick-confirm')).toHaveCount(0)
})

test('Owner: the order is delivered from the batches chosen; the note, the stock by batch and the item say cartons and pieces', async ({ page }) => {
  await signIn(page, 'layla'); const before = await lots(page, DXB)
  await go(page, '/#/inventory/pick-lists'); await at(page, 'pick-wh').selectOption(DXB); await at(page, 'pick-list').getByRole('row').nth(1).click(); await at(page, 'pick-deliver').click(); await expect.poll(async () => (await lots(page, DXB))[A]).toBe(before[A]! - 156); expect((await lots(page, DXB))[B]).toBe(before[B]! - 144)
  const dn = (await list(page, '/delivery-notes'))[0]!; await openRow(page, '/#/sales/delivery-notes', dn.docNo); await expect(at(page, 'dn-batch-0-open')).toHaveAttribute('title', /× 1 CTN 1 BOX \(156 PCS\)/); await at(page, 'dn-lines').scrollIntoViewIfNeeded(); await shot(page, '19-owner-delivery-note')
  await go(page, '/#/inventory/batches'); await page.getByPlaceholder(/Filter this list/).first().fill(soap); const row = at(page, 'lot-table').getByRole('row', { name: new RegExp(A) }).first(); await expect(row).toContainText('168'); await expect(row).toContainText('1 CTN 2 BOX'); await shot(page, '20-owner-batches-and-expiry')
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: soap }))}`); await expect(at(page, `item-lot-${A}`)).toContainText('1 CTN 2 BOX'); await at(page, 'item-lots').scrollIntoViewIfNeeded(); await shot(page, '21-owner-item-batches')
  for (const a of ['/alerts', '/smart-alerts']) { const said = JSON.stringify(await get(page, a)); expect(said, a).toContain(B); expect(said, a).toContain('1 CTN 9 BOX (252 PCS) in') }
})

test('Warehouse: material receipt, count and opening stock take cartons for each batch', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/entries'); await at(page, 'ste-new-receipt').click(); await at(page, 'ste-wh').selectOption(DXB); await at(page, 'ste-reason').fill('Free samples'); await add(page, '1 CTN')
  await at(page, `line-lot-add-${soap}`).click(); await part(page, 'line', 1, `S1-${n}`, '4 BOX', day(100)); await part(page, 'line', 2, `S2-${n}`, undefined, day(110)); await openBatches(page, `line-lotqty-${soap}-2`); await expect(at(page, `line-lotqty-${soap}-2`)).toHaveValue('8 BOX'); await neat(page, `line-lot-${soap}`, 'material receipt'); await shot(page, '22-dubai-material-receipt'); await at(page, 'ste-save').click(); await kept(page, '23-dubai-material-receipt'); await submit(page, '24-dubai-material-receipt')
  const held = Object.values(await lots(page, DXB)).reduce((s, q) => s + q, 0)
  await go(page, '/#/inventory/count'); await at(page, 'count-wh').selectOption(DXB); await page.getByPlaceholder('SKU, name or barcode').fill(soap); await at(page, `count-${soap}`).fill(String(held + 30))
  await at(page, `count-lot-add-${soap}`).click(); await part(page, 'count', 1, `K1-${n}`, '2 BOX', day(140)); await part(page, 'count', 2, `K2-${n}`, undefined, day(141)); await openBatches(page, `count-lotqty-${soap}-2`); await expect(at(page, `count-lotqty-${soap}-2`)).toHaveValue('6 PCS'); await neat(page, `count-lot-${soap}`, 'count'); await shot(page, '25-dubai-count')
  await at(page, 'count-post').click(); await kept(page, '26-dubai-count'); await submit(page, '27-dubai-count'); await expect(drawer(page).locator('table').first()).toContainText('AED 90.00'); await openBatchList(page, `ste-lot-${soap}`); for (const b of [`K1-${n}`, '2 BOX (24 PCS)', `K2-${n}`, '6 PCS']) await expect(at(page, 'batch-list')).toContainText(b) // both batches of the line, and what the two are worth
  const now = await lots(page, DXB); expect(['S1', 'S2', 'K1', 'K2'].map(b => now[`${b}-${n}`])).toEqual([48, 96, 24, 6])
})

test('Owner: opening stock of a batch, on its own page and on the item form, in cartons', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/inventory/opening-stock'); await page.getByTestId('os-add').selectOption(soap); await page.getByTestId('os-wh-0').selectOption(SHJ)
  await at(page, 'os-batch-0').fill(`O1-${n}`); await at(page, 'os-exp-0').fill(day(300)); await at(page, 'os-cost-0').fill('3'); await at(page, 'os-qty-0').fill('1 CTN 2 BOX'); await expect(at(page, 'os-qty-0-eq')).toHaveText('= 168 PCS'); await expect(at(page, 'os-value-0')).toHaveValue('504'); await shot(page, '28-owner-opening-stock'); await neat(page, 'os-lines', 'opening stock')
  await at(page, 'os-post').click(); await expect.poll(async () => (await lots(page, SHJ))[`O1-${n}`]).toBe(168)
  const sku2 = (await post(page, '/items', { sku: `SHM-${n}`, brand: 'Generic', name: `Shampoo ${n}`, uom: 'PCS', salePrice: '9', stdCost: '4', batchTracked: true, hasExpiry: true, units: [{ uom: 'BOX', factor: '12' }, { uom: 'CTN', factor: '144' }] })).sku
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: sku2 }))}`); await drawer(page).getByRole('button', { name: 'Edit item' }).click(); await at(page, 'item-form-tab-opening').click()
  await at(page, 'item-os-wh-0').selectOption(DXB); await at(page, 'item-os-batch-0').fill(`I1-${n}`); await at(page, 'item-os-exp-0').fill(day(200)); await at(page, 'item-os-qty-0').fill('2 CRATE'); await expect(at(page, 'item-os-qty-0-eq')).toHaveText('Not understood'); await at(page, 'item-os-qty-0').fill('2 CTN 1 BOX'); await expect(at(page, 'item-os-qty-0-eq')).toHaveText('= 300 PCS')
  await at(page, 'item-os-rate-0').fill('4'); await neat(page, 'item-os', 'item form'); await at(page, 'item-os-qty-0').scrollIntoViewIfNeeded(); await shot(page, '29-owner-item-opening-stock'); await at(page, 'item-save').click(); await expect.poll(async () => (await list(page, `/stock/batches?sku=${sku2}&wh=${DXB}`)).map(b => Number(b.onHand))).toEqual([300])
})

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true })
  test('Sharjah storekeeper receives in cartons; Sales chooses in cartons; the lists fit', async ({ page }) => {
    await signIn(page, 'yousuf'); await receive(page, po2.docNo); await at(page, `review-lot-add-${soap}`).click(); await part(page, 'review', 1, `P1-${n}`, '2 CTN 3 BOX 5', day(100)); await part(page, 'review', 2, `P2-${n}`, undefined, day(150)); await openBatches(page, `review-lotqty-${soap}-2`); await expect(at(page, `review-lotqty-${soap}-2`)).toHaveValue('2 CTN 8 BOX 7 PCS')
    await neat(page, `review-lot-${soap}`, 'phone receive'); await page.mouse.move(2, 2); await at(page, `review-lot-${soap}`).evaluate(e => e.scrollIntoView({ block: 'start' })); await shot(page, 'p01-sharjah-receive'); await at(page, 'review-post').click(); await kept(page, 'p02-sharjah'); await openBatchList(page, `pdraft-lot-${soap}`); await shot(page, 'p03-sharjah-draft'); await closeBatchList(page); await submit(page, 'p04-sharjah')
    expect((await lots(page, SHJ))[`P1-${n}`]).toBe(329)
    await go(page, '/#/inventory/batches'); await page.getByPlaceholder(/Filter this list/).first().fill(soap); await at(page, 'lot-table').scrollIntoViewIfNeeded(); await page.mouse.wheel(0, 500); await shot(page, 'p05-sharjah-batches')
    await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await at(page, 'so-new').or(page.getByRole('button', { name: /New sales order/ })).first().click(); await at(page, 'so-customer').selectOption('c1'); await at(page, 'so-wh').selectOption(DXB); await addItem(page, soap); await typeQty(page, '1 CTN 2 BOX')
    await at(page, `line-pick-${soap}`).click(); await at(page, `batch-qty-${B}`).fill('1 CTN'); await at(page, `batch-qty-${A}`).fill('2 BOX'); await neat(page, 'batch-pick', 'phone popup'); await shot(page, 'p06-sales-choose'); await at(page, 'batch-pick-save').click(); await at(page, `line-pick-${soap}`).scrollIntoViewIfNeeded(); await shot(page, 'p07-sales-line')
  })
  test('the pick list, the count and opening stock fit too', async ({ page }) => {
    await signIn(page, 'layla'); await go(page, '/#/inventory/count'); await at(page, 'count-wh').selectOption(SHJ); await page.getByPlaceholder('SKU, name or barcode').fill(soap); await at(page, `count-${soap}`).fill('9999'); await at(page, `count-lot-add-${soap}`).click(); await part(page, 'count', 1, 'Z1', '2 CTN 3 BOX', day(90)); await neat(page, `count-lot-${soap}`, 'phone count'); await shot(page, 'p09-owner-count')
    await go(page, '/#/inventory/opening-stock'); await at(page, 'os-add').selectOption(soap); await at(page, 'os-qty-0').fill('1 CTN 2 BOX'); await neat(page, 'os-lines', 'phone opening stock'); await shot(page, 'p10-owner-opening-stock')
    await go(page, '/#/inventory/pick-lists'); await at(page, 'pick-wh').selectOption(DXB); await at(page, 'pick-list').locator('tbody tr').first().click(); await expect(at(page, 'pick-lines')).toBeVisible(); await at(page, 'pick-lines').scrollIntoViewIfNeeded(); await neat(page, 'pick-lines', 'phone pick list'); await shot(page, 'p11-owner-pick-list')
    const c = await post(page, '/sales-orders', { customerId: 'c1', wh: DXB, lines: [{ sku: soap, qty: 156, unitPrice: '5' }] }); await post(page, `/sales-orders/${c.id}/confirm`); await go(page, '/#/inventory/pick-lists'); await page.reload(); await at(page, 'pick-wh').selectOption(DXB); await at(page, `pick-tick-${c.docNo}`).check(); await at(page, 'pick-create').click()
    await expect(at(page, `pick-qty-${soap}`)).toHaveValue('1 CTN 1 BOX'); await at(page, 'pick-lines').evaluate(e => e.scrollIntoView({ block: 'center' })); await neat(page, 'pick-lines', 'phone open pick list'); await shot(page, 'p13-owner-pick-open')
    const sku3 = (await post(page, '/items', { sku: `CRM-${n}`, brand: 'Generic', name: `Cream ${n}`, uom: 'PCS', salePrice: '9', stdCost: '4', batchTracked: true, hasExpiry: true, units: [{ uom: 'BOX', factor: '12' }, { uom: 'CTN', factor: '144' }] })).sku
    await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: sku3 }))}`); await drawer(page).getByRole('button', { name: 'Edit item' }).click(); await at(page, 'item-form-tab-opening').click(); await at(page, 'item-os-qty-0').fill('2 CTN 1 BOX'); await neat(page, 'item-os', 'phone item form'); await at(page, 'item-os').scrollIntoViewIfNeeded(); await shot(page, 'p12-owner-item-opening')
  })
  test('in Arabic', async ({ page }) => {
    await signIn(page, 'layla'); await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
    await go(page, '/#/procurement/receipts'); await page.getByText(grn).first().click(); await openBatchList(page, `grn-lot-${soap}`); await expect(at(page, 'batch-list')).toContainText('2 CTN 3 BOX (324 PCS)'); await shot(page, 'p08-arabic-receipt')
  })
})
