import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, go, kept, KEEPER, KPW, list, makeKeeper, post, shot, signIn, submit, uniq, type Row } from './acceptance-helpers'

/* 27 Dec (client: "Tracked by batch enter batch number and expiry but couldn't find where to enter batch and expiry date"):
   every screen that brings goods into stock asks for the batch and its expiry under the quantity, before the draft is saved.
   Each step is on the screen, by the role that takes it, Save then Submit, and the batch is read back from the stock. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN'
/** paint: batch and expiry; grout: batch only; fit: a service */
let paint = '', grout = '', fit = '', po: Row, late: Row, two: Row[]

const lots = async (page: Page, sku: string, wh: string) => Object.fromEntries((await list(page, `/stock/batches?sku=${sku}&wh=${wh}`)).map(b => [b.batchNo, [Number(b.onHand), b.expiryDate ? String(b.expiryDate).slice(0, 10) : null]]))
const add = async (page: Page, sku: string, qty: number) => { await page.getByTestId('line-add-item').last().selectOption(sku); await page.getByTestId(`qty-${sku}`).fill(String(qty)) }
const fill = async (page: Page, start: string, id: string, batch: string, exp?: string, mfg?: string) => {
  await page.getByTestId(`${start}-batch-${id}`).fill(batch)
  if (mfg) await page.getByTestId(`${start}-mfg-${id}`).fill(mfg)
  if (exp) await page.getByTestId(`${start}-exp-${id}`).fill(exp)
}
const openPO = async (page: Page, no: string) => { await go(page, '/#/procurement/orders'); await page.getByText(no).first().click(); await expect(drawer(page)).toContainText(no) }

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  const item = async (sku: string, name: string, over: object) => (await post(page, '/items', { sku, brand: 'Generic', name, uom: 'PCS', salePrice: '18', stdCost: '9', ...over })).sku as string
  paint = await item(`PNT-${n}`, `Emulsion paint ${n}`, { batchTracked: true, hasExpiry: true })
  grout = await item(`GRT-${n}`, `Tile grout ${n}`, { batchTracked: true })
  fit = await item(`FIT-${n}`, `Fitting service ${n}`, { kind: 'service' })
  const order = async (lines: object[]) => { const o = await post(page, '/purchase-orders', { supplierId: 's4', wh: SHJ, lines }); await post(page, `/purchase-orders/${o.id}/confirm`); return o }
  po = await order([{ sku: paint, qty: 20, unitPrice: '9' }, { sku: 'LED-12', qty: 6, unitPrice: '30' }])
  late = await order([{ sku: paint, qty: 8, unitPrice: '9' }])
  two = [await order([{ sku: paint, qty: 3, unitPrice: '9' }]), await order([{ sku: grout, qty: 4, unitPrice: '5' }])]
  await page.close()
})

test('Warehouse: a receipt saved without its batch is refused at Submit; Edit opens the popup with the boxes, and it posts', async ({ page }) => {
  await signIn(page, 'yousuf')
  // as it was kept before the popup asked: no batch on it
  const d = (await post(page, '/posting-drafts', { docType: 'grn', path: `/purchase-orders/${late.id}/receive`, payload: { date: day(0), lines: [{ lineNo: 1, qty: '8' }] },
    form: { from: 'po', fromId: late.id, review: { qty: { 1: 8 }, cost: {}, note: 'DN-OLD' }, lots: {}, extra: [] }, summary: { party: 'Supplier', amount: 72, date: day(0), text: late.docNo } })).draft
  await openPO(page, late.docNo); await page.getByTestId('draft-from-grn').click(); await expect(page.getByTestId('pdraft-view')).toHaveAttribute('data-no', d.draftNo)
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-error')).toContainText(`${paint} is tracked by batch: enter the batch number and expiry date.`)
  await expect(page.getByTestId('pdraft-batch-hint')).toContainText('Click Edit to enter the batch'); await shot(page, '01-warehouse-old-draft-refused')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('review-lot-gap')).toContainText('enter its batch number and expiry date'); await expect(page.getByTestId('review-post')).toBeDisabled(); await shot(page, '02-warehouse-edit-asks-batch')
  await fill(page, 'review', paint, `old-${n}`, day(200)); await page.getByTestId('review-post').click()
  await kept(page, '03-warehouse-old-draft'); await expect(page.getByTestId(`pdraft-lot-${paint}`)).toContainText(`Batch OLD-${n}, expires`)
  await expect(page.getByTestId('pdraft-error')).toHaveCount(0); await submit(page, '04-warehouse-old-draft')
  expect((await lots(page, paint, SHJ))[`OLD-${n}`]).toEqual([8, day(200)])
})

test('Warehouse: Receive goods asks for batch and expiry in the popup; part of the order, and only for batch items', async ({ page }) => {
  await signIn(page, 'yousuf'); await openPO(page, po.docNo); await page.getByTestId('po-receive').click()
  const save = page.getByTestId('review-post')
  await expect(page.getByTestId(`review-lot-${paint}`)).toBeVisible(); await expect(page.getByTestId('review-lot-LED-12')).toHaveCount(0)
  await expect(save).toBeDisabled(); await shot(page, '05-warehouse-receive-asks-batch')
  // not coming in now: nothing is asked for it
  await page.getByTestId(`review-qty-${paint}`).fill('0'); await expect(page.getByTestId(`review-lot-${paint}`)).toHaveCount(0); await expect(save).toBeEnabled()
  await page.getByTestId(`review-qty-${paint}`).fill('5')
  await fill(page, 'review', paint, `A-${n}`); await expect(page.getByTestId(`review-exp-missing-${paint}`)).toBeVisible(); await expect(save).toBeDisabled()
  await fill(page, 'review', paint, `A-${n}`, day(-5), day(-2)); await expect(page.getByTestId('review-lot-gap')).toContainText('after the made-on date'); await expect(save).toBeDisabled(); await shot(page, '06-warehouse-expiry-before-made')
  await fill(page, 'review', paint, `A-${n}`, day(300), day(-2)); await expect(page.getByTestId('review-lot-gap')).toHaveCount(0); await shot(page, '07-warehouse-receive-filled')
  // the boxes on the order behind hold the same batch
  await page.getByTestId('review-back').click(); await expect(page.getByTestId(`po-batch-${paint}`)).toHaveValue(`A-${n}`)
  await page.getByTestId('po-receive').click(); await expect(page.getByTestId(`review-batch-${paint}`)).toHaveValue(`A-${n}`)
  await page.getByTestId(`review-qty-${paint}`).fill('5'); await save.click(); await kept(page, '08-warehouse-receive')
  // Edit keeps what was typed
  await page.getByTestId('pdraft-edit').click(); await expect(page.getByTestId(`review-exp-${paint}`)).toHaveValue(day(300)); await expect(page.getByTestId(`review-mfg-${paint}`)).toHaveValue(day(-2)); await save.click(); await kept(page, '08-warehouse-receive')
  await submit(page, '09-warehouse-receive')
  expect((await lots(page, paint, SHJ))[`A-${n}`]).toEqual([5, day(300)])
})

test('Owner: the rest of the order comes with another batch item and a service that are not on it', async ({ page }) => {
  await signIn(page, 'layla'); await openPO(page, po.docNo)
  await expect(page.getByTestId(`po-batch-${paint}`)).toHaveValue('') // the last receipt's batch is not carried to this one
  await add(page, grout, 2); await add(page, fit, 1)
  await expect(page.getByTestId(`line-lot-${grout}`)).toBeVisible(); await expect(page.getByTestId(`line-exp-${grout}`)).toHaveCount(0); await expect(page.getByTestId(`line-lot-${fit}`)).toHaveCount(0)
  await expect(page.getByTestId('line-lot-gap')).toContainText(`${grout} is tracked by batch: enter its batch number.`)
  await page.getByTestId('po-receive').click(); await fill(page, 'review', paint, `B-${n}`, day(310))
  await expect(page.getByTestId('review-lot-gap')).toContainText(grout); await expect(page.getByTestId('review-post')).toBeDisabled()
  await page.getByTestId(`review-extra-batch-${grout}`).fill(`G1-${n}`); await expect(page.getByTestId('review-post')).toBeEnabled(); await page.getByTestId('review-extra-lots').scrollIntoViewIfNeeded(); await shot(page, '10-owner-also-delivered-batch')
  await page.getByTestId('review-post').click(); await kept(page, '11-owner-also-delivered'); await submit(page, '12-owner-also-delivered')
  expect((await lots(page, paint, SHJ))[`B-${n}`]).toEqual([15, day(310)]); expect((await lots(page, grout, SHJ))[`G1-${n}`]).toEqual([2, null])
})

test('Dubai storekeeper: a goods receipt without an order', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await go(page, '/#/procurement/receipts'); await page.getByTestId('grn-new').click(); await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('grn-supplier').selectOption('s4'); await page.getByTestId('grn-wh').selectOption(DXB); await add(page, paint, 12); await add(page, fit, 1)
  await expect(page.getByTestId('grn-save')).toBeDisabled(); await expect(page.getByTestId('line-lot-gap')).toContainText(paint); await shot(page, '13-dubai-receipt-asks-batch')
  await fill(page, 'line', paint, `D-${n}`, day(250), day(-9)); await expect(page.getByTestId('line-lot-gap')).toHaveCount(0); await shot(page, '14-dubai-receipt-filled')
  await page.getByTestId('grn-save').click(); await kept(page, '15-dubai-receipt'); await submit(page, '16-dubai-receipt')
  expect((await lots(page, paint, DXB))[`D-${n}`]).toEqual([12, day(250)])
})

test('Warehouse: two orders on one receipt', async ({ page }) => {
  await signIn(page, 'yousuf'); await go(page, '/#/procurement/receipts'); await page.getByTestId('grn-new').click(); await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('grn-multi-supplier').selectOption('s4'); for (const o of two) await page.getByTestId(`grn-multi-pick-${o.docNo}`).check()
  await expect(page.getByTestId('grn-multi-save')).toBeDisabled(); await expect(page.getByTestId('grn-multi-lot-gap')).toBeVisible()
  await fill(page, 'grn-multi', `${two[0]!.docNo}-1`, `M-${n}`, day(220), day(-4)); await expect(page.getByTestId('grn-multi-lot-gap')).toContainText(`${grout} on ${two[1]!.docNo}`)
  await fill(page, 'grn-multi', `${two[1]!.docNo}-1`, `MG-${n}`); await page.getByTestId('grn-multi-lines').scrollIntoViewIfNeeded(); await shot(page, '17-warehouse-two-orders')
  await page.getByTestId('grn-multi-save').click(); await kept(page, '18-warehouse-two-orders'); await submit(page, '19-warehouse-two-orders')
  expect((await lots(page, paint, SHJ))[`M-${n}`]).toEqual([3, day(220)]); expect((await lots(page, grout, SHJ))[`MG-${n}`]).toEqual([4, null])
})

test('Finance: a purchase bill that brings the goods in itself', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/bills'); await page.getByRole('button', { name: /New (purchase|supplier)? ?bill|Record/i }).first().click()
  if (await page.getByTestId('pick-without-btn').isVisible().catch(() => false)) await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('bill-mode-items').click(); await page.getByTestId('bill-ref').fill(`INV-${n}`); await page.getByTestId('bill-items-supplier').selectOption('s4'); await page.getByTestId('bill-wh').selectOption(DXB)
  await add(page, paint, 7); await expect(page.getByTestId('bill-save')).toBeDisabled(); await expect(page.getByTestId('line-lot-gap')).toBeVisible(); await page.getByTestId(`line-lot-${paint}`).scrollIntoViewIfNeeded(); await shot(page, '20-finance-bill-asks-batch')
  await fill(page, 'line', paint, `F-${n}`, day(180)); await shot(page, '21-finance-bill-filled'); await page.getByTestId('bill-save').click(); await kept(page, '22-finance-bill'); await submit(page, '23-finance-bill')
  expect((await lots(page, paint, DXB))[`F-${n}`]).toEqual([7, day(180)])
})

test('Finance: items on the supplier\'s invoice that are not on the order', async ({ page }) => {
  await signIn(page, 'arjun'); await openPO(page, late.docNo); await page.getByTestId('po-bill').click(); await page.getByTestId('bill-ref').fill(`INV2-${n}`)
  await add(page, grout, 3); await expect(page.getByTestId('bill-save')).toBeDisabled(); await fill(page, 'line', grout, `X-${n}`); await page.getByTestId(`line-lot-${grout}`).scrollIntoViewIfNeeded(); await shot(page, '24-finance-bill-extra-item')
  await page.getByTestId('bill-save').click(); await kept(page, '25-finance-bill-extra'); await submit(page, '26-finance-bill-extra')
  expect((await lots(page, grout, SHJ))[`X-${n}`]).toEqual([3, null])
})

test('Finance: a sales return without an invoice; a purchase return asks for no batch', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/sales/returns'); await page.getByTestId('srn-new').click(); await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('ret-party').selectOption('c1'); await page.getByTestId('ret-wh').selectOption(DXB); await page.getByTestId('ret-reason').fill('Surplus tins returned')
  await add(page, paint, 2); await expect(page.getByTestId('srn-direct-save')).toBeDisabled(); await fill(page, 'line', paint, `R-${n}`, day(60)); await shot(page, '27-finance-sales-return')
  await page.getByTestId('srn-direct-save').click(); await kept(page, '28-finance-sales-return'); await submit(page, '29-finance-sales-return')
  expect((await lots(page, paint, DXB))[`R-${n}`]).toEqual([2, day(60)])
  await signIn(page, 'layla'); await go(page, '/#/procurement/returns'); await page.getByTestId('prn-direct').click(); await add(page, paint, 1); await expect(page.getByTestId(`line-lot-${paint}`)).toHaveCount(0)
})

test('Dubai storekeeper: a material receipt asks; a material issue does not', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/entries'); await page.getByTestId('ste-new-receipt').click()
  await page.getByTestId('ste-wh').selectOption(DXB); await page.getByTestId('ste-reason').fill('Free samples'); await add(page, paint, 4)
  await expect(page.getByTestId('ste-save')).toBeDisabled(); await fill(page, 'line', paint, `S-${n}`, day(100)); await shot(page, '30-dubai-material-receipt')
  await page.getByTestId('ste-save').click(); await kept(page, '31-dubai-material-receipt'); await submit(page, '32-dubai-material-receipt')
  expect((await lots(page, paint, DXB))[`S-${n}`]).toEqual([4, day(100)])
  await go(page, '/#/inventory/entries'); await page.getByTestId('ste-new-issue').click(); await add(page, paint, 1)
  await expect(page.getByTestId(`line-lot-${paint}`)).toHaveCount(0); await expect(page.getByTestId('ste-save')).toBeEnabled()
})

test('Dubai storekeeper: a count with more than the system holds asks for the batch; a short one does not', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/count'); await page.getByTestId('count-wh').selectOption(DXB)
  await page.getByPlaceholder('SKU, name or barcode').fill(paint)
  const held = Object.values(await lots(page, paint, DXB)).reduce((s, b) => s + Number(b[0]), 0), c = page.getByTestId(`count-${paint}`), save = page.getByTestId('count-post')
  await c.fill(String(held - 1)); await expect(page.getByTestId(`count-lot-${paint}`)).toHaveCount(0); await expect(save).toBeEnabled()
  await c.fill(String(held + 3)); await expect(save).toBeDisabled(); await expect(page.getByTestId('count-lot-gap')).toBeVisible(); await shot(page, '33-dubai-count-asks-batch')
  await fill(page, 'count', paint, `C-${n}`, day(140)); await shot(page, '34-dubai-count-filled'); await save.click(); await kept(page, '35-dubai-count'); await expect(page.getByTestId(`pdraft-lot-${paint}`)).toContainText(`C-${n}`)
  await page.getByTestId('pdraft-edit').click(); await expect(page.getByTestId('count-save')).toBeEnabled(); await page.getByTestId('count-save').click(); await kept(page, '35-dubai-count')
  await submit(page, '36-dubai-count')
  expect((await lots(page, paint, DXB))[`C-${n}`]).toEqual([3, day(140)])
})

test('Sales: receives nothing, so is asked for nothing', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/procurement/receipts'); await expect(page.getByTestId('grn-new')).toHaveCount(0)
  expect((await page.request.post(`/api/purchase-orders/${late.id}/receive`, { data: {} })).status()).toBe(403)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  let ph: Row
  const fits = async (page: Page, l: Locator, what: string, min: number) => {
    await l.scrollIntoViewIfNeeded(); const b = (await l.boundingBox())!
    expect(b.x, `${what} starts on the screen`).toBeGreaterThanOrEqual(0); expect(b.x + b.width, `${what} ends on the screen`).toBeLessThanOrEqual(390.5); expect(b.width, `${what} is wide enough`).toBeGreaterThanOrEqual(min)
  }
  const boxes = async (page: Page, start: string, name: string) => {
    for (const w of ['batch', 'mfg', 'exp']) await fits(page, page.getByTestId(`${start}-${w}-${paint}`), w, 150)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await page.mouse.move(2, 2); await expect(page.locator('.rp-card, .rec-preview')).toHaveCount(0)
    await page.getByTestId(`${start}-lot-${paint}`).scrollIntoViewIfNeeded(); await shot(page, name)
  }
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage(); await signIn(page, 'layla')
    ph = await post(page, '/purchase-orders', { supplierId: 's4', wh: SHJ, lines: [{ sku: paint, qty: 6, unitPrice: '9' }] }); await post(page, `/purchase-orders/${ph.id}/confirm`); await page.close()
  })
  test('Warehouse: the receive popup, saved and submitted', async ({ page }) => {
    await signIn(page, 'yousuf'); await openPO(page, ph.docNo); await page.getByTestId('po-receive').click(); await boxes(page, 'review', 'p01-warehouse-receive-asks')
    await fits(page, page.getByTestId('review-lot-gap'), 'message', 150); await fill(page, 'review', paint, `P-${n}`, day(90)); await boxes(page, 'review', 'p02-warehouse-receive-filled')
    await page.getByTestId('review-post').click(); await kept(page, 'p03-warehouse-receive'); await page.getByTestId(`pdraft-lot-${paint}`).scrollIntoViewIfNeeded(); await shot(page, 'p04-warehouse-draft-batch'); await submit(page, 'p05-warehouse-receive')
    expect((await lots(page, paint, SHJ))[`P-${n}`]).toEqual([6, day(90)])
  })
  test('Dubai storekeeper: receipt without an order, material receipt and count', async ({ page }) => {
    await signIn(page, KEEPER, KPW); await go(page, '/#/procurement/receipts'); await page.getByTestId('grn-new').click(); await page.getByTestId('pick-without-btn').click(); await add(page, paint, 2); await boxes(page, 'line', 'p06-dubai-receipt-without-order')
    await go(page, '/#/inventory/entries'); await page.getByTestId('ste-new-receipt').click(); await add(page, paint, 2); await boxes(page, 'line', 'p07-dubai-material-receipt')
    await go(page, '/#/inventory/count'); await page.getByTestId('count-wh').selectOption(DXB); await page.getByPlaceholder('SKU, name or barcode').fill(paint); await page.getByTestId(`count-${paint}`).fill('9999'); await boxes(page, 'count', 'p08-dubai-count')
    expect(await page.locator('.line-table').evaluate(t => t.scrollWidth - t.clientWidth), 'the count sheet does not run sideways').toBeLessThanOrEqual(1)
    await fill(page, 'count', paint, `Z-${n}`, day(80)); await page.getByTestId('count-post').click(); await kept(page, 'p12-dubai-count'); await page.getByTestId(`pdraft-lot-${paint}`).scrollIntoViewIfNeeded(); await shot(page, 'p13-dubai-count-draft-lines'); await page.getByTestId('pdraft-delete').click(); await page.getByTestId('pdraft-delete-yes').click()
  })
  test('Finance: bill with items and sales return', async ({ page }) => {
    await signIn(page, 'arjun'); await openPO(page, ph.docNo); await page.getByTestId('po-bill').click(); await add(page, paint, 2); await boxes(page, 'line', 'p09-finance-bill')
    await go(page, '/#/sales/returns'); await page.getByTestId('srn-new').click(); await page.getByTestId('pick-without-btn').click(); await add(page, paint, 2); await boxes(page, 'line', 'p10-finance-sales-return')
  })
  test('Owner, in Arabic: the message and the boxes', async ({ page }) => {
    await signIn(page, 'layla'); await page.evaluate(() => localStorage.setItem('profix.lang', 'ar')); await go(page, '/#/procurement/receipts')
    if (await page.locator('html').getAttribute('dir') !== 'rtl') await page.getByTestId('lang-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await page.getByTestId('grn-new').click(); await page.getByTestId('pick-without-btn').click(); await add(page, paint, 2)
    await expect(page.getByTestId('line-lot-gap')).toContainText('يُتابع بالدفعات'); await boxes(page, 'line', 'p11-owner-arabic')
  })
})
