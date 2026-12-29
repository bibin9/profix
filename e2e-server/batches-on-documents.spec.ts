import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { at, batchesDone, closeBatchList, drawer, go, KEEPER, kept, KPW, makeKeeper, openBatches, openBatchList, post, shot, signIn, submit, uniq, type Row } from './acceptance-helpers'

/* 28 Dec (client: a posted purchase bill did not say which batches it brought in): the batches show under the quantity of each
   line of a posted bill, sales return, purchase return and transfer, as on a goods receipt. By the roles that open them. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 120_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const said = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('Sept', 'Sep')
const SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN'
let paint = '', grout = '', wide = '', billNo = '', srn: Row, prn: Row, trf: Row, plain: Row
const long: [string, string][] = [], LONG = `LOT-2026-JEBELALI-EXTRALONG-${n}`.slice(0, 40)
const lot = (b: string, qty: number, exp?: string) => ({ batchNo: `${b}-${n}`, qty, ...(exp ? { expiryDate: exp } : {}) })
const add = async (page: Page, sku: string, qty: number) => { await batchesDone(page); await page.getByTestId('line-add-item').last().selectOption(sku); await at(page, `qty-${sku}`).fill(String(qty)) }
const part = async (page: Page, i: number, batch: string, qty?: number, exp?: string) => {
  const end = i > 1 ? `${paint}-${i}` : paint
  await at(page, `line-batch-${end}`).fill(batch)
  if (qty != null) await at(page, `line-lotqty-${end}`).fill(String(qty))
  if (exp) await at(page, `line-exp-${end}`).fill(exp)
}
/** What the line's button lists, nearest expiry first. */
const lists = async (page: Page, id: string, says: (string | RegExp)[]) => { await openBatchList(page, id); await expect(page.getByTestId(id)).toHaveText(says); await shot(page, `${id.split('-')[0]}-${test.info().title.split(':')[0]!.replace(/\W+/g, '-')}-list`); await closeBatchList(page) }
const openBill = async (page: Page) => { await go(page, '/#/finance/bills'); await page.getByText(billNo).first().click(); await expect(drawer(page).locator('h2').first()).toContainText(billNo) }
const panel = async (page: Page, kind: string, id: string) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind, id }))}`); await expect(drawer(page)).toBeVisible() }
/** Several batches are one button on the line (29 Dec); one batch is a row of text. Either sits inside the screen and its cell. */
const tidy = async (page: Page, id: string, count: number) => {
  const rows = at(page, count > 1 ? `${id}-open` : id); if (count > 1) await expect(rows).toHaveText(new RegExp(`^\\W*${count}\\W* (batches|دفعات)$`)); count = 1; await expect(rows).toHaveCount(1); await rows.first().scrollIntoViewIfNeeded(); let last = 0
  for (let i = 0; i < count; i++) {
    const b = (await rows.nth(i).boundingBox())!, w = page.viewportSize()!.width
    expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(w + 0.5); expect(b.y).toBeGreaterThanOrEqual(last - 0.5); last = b.y + b.height
    expect(await rows.nth(i).evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    // the text stays inside its own cell, and the cell inside its table and the panel (28 Dec: nothing jumps out of its box)
    expect(await rows.nth(i).evaluate(e => {
      const r = document.createRange(); r.selectNodeContents(e); const t = r.getBoundingClientRect(), out: string[] = []
      for (const [name, box] of [['cell', e.closest('td')], ['table', e.closest('table')], ['card', e.closest('section')]] as const) {
        const q = box?.getBoundingClientRect(); if (q && (t.left < q.left - 1 || t.right > q.right + 1 || t.top < q.top - 1 || t.bottom > q.bottom + 1)) out.push(name)
      }
      // the whole table keeps inside its card, unless it has a scroll box of its own
      const tab = e.closest('table')!, card = tab.closest('section')!.getBoundingClientRect(), w = tab.getBoundingClientRect()
      if (!tab.closest('.dt-scroll') && (w.left < card.left - 1 || w.right > card.right + 1)) out.push(`table is ${Math.round(w.width)} wide in a card of ${Math.round(card.width)}`)
      const sc = tab.closest('.dt-scroll'), b = (sc ?? tab).getBoundingClientRect()
      if (b.left < -1 || b.right > window.innerWidth + 1) out.push('table runs off the screen')
      // a transfer and a goods receipt have nine columns: on a tablet they may scroll inside their card
      if (sc && sc.scrollWidth > sc.clientWidth + 1 && !/transfer|grn/.test(tab.dataset.testid ?? '')) out.push(`needs ${sc.scrollWidth}, has ${sc.clientWidth}`)
      return out
    }), 'batch text outside its box').toEqual([])
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
}

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  const item = async (sku: string, name: string, over: object) => (await post(page, '/items', { sku, brand: 'Generic', name, uom: 'PCS', salePrice: '18', stdCost: '9', batchTracked: true, ...over })).sku as string
  paint = await item(`BOD-${n}`, `Emulsion paint ${n}`, { hasExpiry: true }); grout = await item(`BOG-${n}`, `Tile grout ${n}`, {})
  await post(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku: paint, qty: 20, unitCost: '9', batches: [lot('T1', 5, day(40)), lot('T2', 15, day(80))] }] })
  srn = await post(page, '/credit-notes', { customerId: 'c1', wh: DXB, reason: 'Surplus tins', lines: [{ sku: paint, qty: 5, unitPrice: '18', returnQty: 5, returnBatches: [lot('R1', 4, day(200)), lot('R2', 1, day(210))] }] })
  prn = await post(page, '/purchase-returns', { supplierId: 's4', wh: DXB, reason: 'Damaged tins', lines: [{ sku: paint, qty: 7, unitPrice: '9' }] })
  trf = await post(page, '/transfers', { fromWh: DXB, toWh: SHJ, lines: [{ sku: paint, qty: 6 }] }); await post(page, `/transfers/${trf.id}/dispatch`)
  plain = await post(page, '/purchase-bills', { supplierId: 's4', supplierInvoiceNo: `ONE-${n}`, wh: DXB, lines: [{ sku: grout, qty: 3, unitPrice: '5', batches: [lot('G1', 3)] }, { sku: 'LED-12', qty: 1, unitPrice: '30' }] })
  // the longest batch numbers a supplier prints, in two batches, on all four documents
  wide = await item(`BOW-${n}`, `Waterproofing membrane self-adhesive, torch-applied, mineral finish ${n}`, { hasExpiry: true, units: [{ uom: 'BOX', factor: '12' }, { uom: 'CTN', factor: '144' }] }) // sold in packs too: "6 CTN 11 BOX 4 PCS (1,000 PCS)" makes the longest line
  const two = [{ batchNo: `${LONG}A`, qty: 1200, expiryDate: day(300) }, { batchNo: `${LONG}B`, qty: 800, expiryDate: day(310) }]
  const wb = await post(page, '/purchase-bills', { supplierId: 's4', supplierInvoiceNo: `WIDE-${n}`, wh: DXB, lines: [{ sku: wide, qty: 2000, unitPrice: '9', batches: two }] })
  const ws = await post(page, '/credit-notes', { customerId: 'c1', wh: DXB, reason: 'Surplus', lines: [{ sku: wide, qty: 2000, unitPrice: '18', returnQty: 2000, returnBatches: two }] })
  const wp = await post(page, '/purchase-returns', { supplierId: 's4', wh: DXB, reason: 'Damaged', lines: [{ sku: wide, qty: 2500, unitPrice: '9' }] })
  const wt = await post(page, '/transfers', { fromWh: DXB, toWh: SHJ, lines: [{ sku: wide, qty: 1400 }] }); await post(page, `/transfers/${wt.id}/dispatch`)
  const wg = await post(page, '/goods-receipts', { supplierId: 's4', wh: DXB, deliveryNote: `WG-${n}`, lines: [{ sku: wide, qty: 2000, unitCost: '9', batches: two }] })
  long.push(['grn', wg.id], ['bill', wb.id], ['srn', ws.id], ['prn', wp.id], ['transfer', wt.id])
  await page.close()
})

test('Finance: a direct bill entered in two batches, submitted, shows both under its quantity; also after an edit', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/bills'); await at(page, 'bill-new').click()
  if (await at(page, 'pick-without-btn').isVisible().catch(() => false)) await at(page, 'pick-without-btn').click()
  await at(page, 'bill-mode-items').click(); await at(page, 'bill-ref').fill(`BOD-${n}`); await at(page, 'bill-items-supplier').selectOption('s4'); await at(page, 'bill-wh').selectOption(DXB); await add(page, paint, 7); await add(page, 'LED-12', 2)
  await at(page, `line-lot-add-${paint}`).click(); await part(page, 1, `F1-${n}`, 3, day(180)); await part(page, 2, `F2-${n}`, undefined, day(190)); await shot(page, '01-finance-bill-form')
  await at(page, 'bill-save').click(); await kept(page, '02-finance-bill'); billNo = await submit(page, '03-finance-bill')
  await openBill(page); await tidy(page, `bill-lot-${paint}`, 2)
  await lists(page, `bill-lot-${paint}`, [`F1-${n}Expires firstExpires ${said(day(180))}3`, `F2-${n}Expires ${said(day(190))}4`])
  await expect(at(page, 'bill-lot-LED-12')).toHaveCount(0); await shot(page, '04-finance-posted-bill')
  await at(page, 'posted-amend').click(); await at(page, 'posted-amend-reason').fill('Batch read wrong'); await at(page, 'posted-amend-go').click()
  await openBatches(page, `line-batch-${paint}-2`); await expect(at(page, `line-batch-${paint}-2`)).toHaveValue(`F2-${n}`); await at(page, `line-batch-${paint}-2`).fill(`F3-${n}`); await at(page, 'bill-save').click(); await expect(at(page, 'bill-save')).toHaveCount(0)
  await openBill(page); await lists(page, `bill-lot-${paint}`, [/F1-.*3$/, /F3-.*4$/]); await shot(page, '05-finance-bill-after-edit')
  await panel(page, 'bill', plain.id); await expect(at(page, `bill-lot-${grout}`)).toHaveText(`Batch G1-${n}`); await shot(page, '06-finance-one-batch-no-expiry')
})

test('Owner: the bill, the sales return, the purchase return and the transfer', async ({ page }) => {
  await signIn(page, 'layla'); await openBill(page); await tidy(page, `bill-lot-${paint}`, 2)
  await panel(page, 'srn', srn.id); await tidy(page, `srn-lot-${paint}`, 2); await lists(page, `srn-lot-${paint}`, [/R1-.*4$/, /R2-.*1$/]); await shot(page, '07-owner-sales-return')
  await panel(page, 'prn', prn.id); await tidy(page, `prn-lot-${paint}`, 2); await lists(page, `prn-lot-${paint}`, [/T1-.*5$/, /T2-.*2$/]); await shot(page, '08-owner-purchase-return')
  await panel(page, 'transfer', trf.id); await tidy(page, `transfer-lot-${paint}`, 1); await expect(at(page, `transfer-lot-${paint}`)).toContainText(`T2-${n}`); await shot(page, '09-owner-transfer')
})

test('Storekeepers of the two branches see the batches on the transfer; Sales on the sales return', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await panel(page, 'transfer', trf.id); await tidy(page, `transfer-lot-${paint}`, 1); await shot(page, '10-dubai-transfer')
  await signIn(page, 'yousuf'); await panel(page, 'transfer', trf.id); await tidy(page, `transfer-lot-${paint}`, 1); await shot(page, '11-sharjah-transfer')
  await signIn(page, 'aisha'); await panel(page, 'srn', srn.id); await tidy(page, `srn-lot-${paint}`, 2); await shot(page, '12-sales-return')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const four = async (page: Page, name: string) => {
    for (const [kind, id, key, count] of [['bill', '', 'bill', 2], ['srn', srn.id, 'srn', 2], ['prn', prn.id, 'prn', 2], ['transfer', trf.id, 'transfer', 1]] as const) {
      if (id) await panel(page, kind, id); else await openBill(page)
      await tidy(page, `${key}-lot-${paint}`, count); if (count > 1) await openBatchList(page, `${key}-lot-${paint}`); expect((await at(page, `${key}-lot-${paint}`).first().boundingBox())!.width, 'a batch has a row of its own').toBeGreaterThan(200)
      await at(page, `${key}-lot-${paint}`).first().evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, `${name}-${key}`); if (count > 1) await closeBatchList(page)
    }
  }
  test('Owner', async ({ page }) => { await signIn(page, 'layla'); await four(page, 'p1-owner') })
  test('Owner, in Arabic', async ({ page }) => {
    await signIn(page, 'layla'); await page.evaluate(() => localStorage.setItem('profix.lang', 'ar')); await go(page, '/#/finance/bills')
    if (await page.locator('html').getAttribute('dir') !== 'rtl') await at(page, 'lang-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await four(page, 'p2-arabic')
  })
})

for (const [name, size] of [['desktop', { width: 1366, height: 768 }], ['tablet', { width: 820, height: 1180 }], ['phone', { width: 360, height: 740 }]] as const) test(`Very long batch numbers stay in their boxes on a ${name}`, async ({ page }) => {
  await page.setViewportSize(size); await signIn(page, 'layla')
  for (const [kind, id] of long) {
    await panel(page, kind, id); const id0 = `${kind}-lot-${wide}`, many = kind !== 'transfer'
    await tidy(page, id0, many ? 2 : 1)
    // no table on the document is wider than the card it is in, nor off the screen
    expect(await drawer(page).locator('section.card table').evaluateAll(ts => ts.filter(t => { const box = (t.closest('.dt-scroll') ?? t).getBoundingClientRect(), c = t.closest('section.card')!.getBoundingClientRect(); return box.width > 0 && (box.right > c.right + 1 || box.left < c.left - 1 || c.right > innerWidth + 1) }).map(t => t.dataset.testid ?? t.textContent!.slice(0, 40)))).toEqual([])
    await at(page, many ? `${id0}-open` : id0).first().evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, `L-${name}-${kind}`)
    if (!many) continue
    // in the list behind the button a very long number breaks inside its row
    await openBatchList(page, id0); const rows = at(page, id0); await expect(rows).toHaveCount(2); await expect(rows.first()).toContainText(/CTN .*PCS\)/)
    expect(await at(page, 'batch-list').evaluate(e => [e, ...e.querySelectorAll('.modal-body, li, li *')].filter(x => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== 'inline').map(x => x.textContent!.slice(0, 40)))).toEqual([])
    await shot(page, `L-${name}-${kind}-list`); await closeBatchList(page)
  }
})
