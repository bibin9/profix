import { test, expect, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { forgetBranches } from './branch-memory'
import { at, closeBatchList, drawer, go, KEEPER, KPW, list, makeKeeper, openBatches, openBatchList, post, shot, signIn, uniq, type Row } from './acceptance-helpers'

/* Combined check of 28 Dec, morning: batches in cartons, boxes and pieces, batches on posted documents, and WhatsApp PDFs on
   every document, together. Each document is opened by the roles of its branch on a computer and on a phone: the batches say
   cartons and pieces, the buttons fit their row, and the PDF of that very document is made. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ timeout: 240_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN'
let soap = '', po: Row, grn: Row, bill: Row, srn: Row, prn: Row, trf: Row, dn: Row, pick: Row
const A = `CA-${n}`, B = `CB-${n}`
const two = (a: number, b: number) => [{ batchNo: A, qty: a, expiryDate: day(100) }, { batchNo: B, qty: b, expiryDate: day(40) }]

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla'); const risk = { riskReason: 'Agreed with the owner' }
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  soap = (await post(page, '/items', { sku: `CMB-${n}`, brand: 'Generic', name: `Dish soap ${n}`, uom: 'PCS', salePrice: '5', stdCost: '3', batchTracked: true, hasExpiry: true, units: [{ uom: 'BOX', factor: '12' }, { uom: 'CTN', factor: '144' }] })).sku
  po = await post(page, '/purchase-orders', { supplierId: 's4', wh: DXB, lines: [{ sku: soap, qty: 720, unitPrice: '3' }] }); await post(page, `/purchase-orders/${po.id}/confirm`)
  grn = await post(page, '/goods-receipts', { supplierId: 's4', wh: DXB, deliveryNote: `CG-${n}`, lines: [{ sku: soap, qty: 720, unitCost: '3', batches: two(324, 396) }] })
  bill = await post(page, '/purchase-bills', { supplierId: 's4', supplierInvoiceNo: `CB-${n}`, wh: DXB, lines: [{ sku: soap, qty: 720, unitPrice: '3', batches: two(324, 396) }] })
  srn = await post(page, '/credit-notes', { customerId: 'c1', wh: DXB, reason: 'Surplus', lines: [{ sku: soap, qty: 156, unitPrice: '5', returnQty: 156, returnBatches: two(150, 6) }] })
  prn = await post(page, '/purchase-returns', { supplierId: 's4', wh: DXB, reason: 'Damaged', lines: [{ sku: soap, qty: 600, unitPrice: '3' }] })
  trf = await post(page, '/transfers', { fromWh: DXB, toWh: SHJ, reason: 'Branch stock', vehicle: 'Truck 4471', driver: 'Imran Khan', lines: [{ sku: soap, qty: 300 }] }); await post(page, `/transfers/${trf.id}/dispatch`, { vehicle: 'Truck 4471', driver: 'Imran Khan' })
  const order = async (qty: number) => { const r = await post(page, '/sales-orders', { customerId: 'c1', wh: DXB, ...risk, lines: [{ sku: soap, qty, unitPrice: '5' }] }), s = r.so ?? r; await page.request.post(`/api/sales-orders/${s.id}/confirm`, { data: {} }); return s as Row }
  dn = (await post(page, `/sales-orders/${(await order(29)).id}/deliver`)).delivery
  pick = await post(page, '/pick-lists', { wh: DXB, soIds: [(await order(300)).id] })
  await page.close()
})

/** wa.me is outside the test network: answered with a blank page. */
const noWhatsApp = (page: Page) => page.context().route(/https:\/\/(wa\.me|web\.whatsapp\.com)\//, r => r.fulfill({ body: 'WhatsApp', contentType: 'text/html' }))
const panel = async (page: Page, kind: string, id: string) => { await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind, id }))}`); await expect(drawer(page)).toBeVisible({ timeout: 20_000 }) }
const unfold = async (page: Page, id: string) => { const b = at(page, id).last(); await expect(b).toBeAttached(); if (!await b.isVisible()) await at(page, 'foot-more').or(at(page, 'drawer-foot-more')).filter({ visible: true }).first().click(); return b }
/** Nothing on the page or in the part leaves its box, is cut, or lies over its neighbour. */
const neat = async (page: Page, box: Locator, what: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), what).toBeLessThanOrEqual(1)
  expect(await box.evaluate(el => {
    const b = el.getBoundingClientRect(), out: string[] = [], say = (x: Element) => x.getAttribute('data-testid') ?? (x.textContent ?? '').trim().slice(0, 30)
    const parts = [...el.querySelectorAll('button, input, select, textarea, .packs-said, .lot-said')].filter(x => x.getBoundingClientRect().width > 0 && !x.closest('.dt-scroll, .table-wrap, .card-del, .drawer-foot, .ed-bar') || x.matches('.packs-said, .lot-said'))
    for (const x of parts) { const r = x.getBoundingClientRect(); if (r.left < b.left - 1 || r.right > b.right + 1) out.push(`${say(x)} is outside`); if (x.scrollWidth > x.clientWidth + 1 && x.tagName === 'BUTTON' && !x.classList.contains('link') && !/-preview$/.test(say(x)) /* the eye's larger tap area is not its picture */) out.push(`${say(x)} is cut`) }
    // on a phone a saved document scrolls under its title, which stays: what has gone behind the title does not lie over its buttons
    const head = (x: Element) => !!x.closest('.drawer-head') && getComputedStyle(x.closest('.drawer-head')!).position === 'sticky'
    parts.forEach((x, i) => parts.slice(i + 1).forEach(y => { if (x.contains(y) || y.contains(x) || head(x) !== head(y)) return; const p = x.getBoundingClientRect(), q = y.getBoundingClientRect(); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2) out.push(`${say(x)} lies over ${say(y)}`) }))
    return out
  }), what).toEqual([])
}
/** WhatsApp from the button named: the popup fits its box, and a real PDF named after the document comes with it. Returns the file's name. */
const pdfOf = async (page: Page, button: string, name: string, popup = 'wa-modal') => {
  const b = await unfold(page, button); await b.scrollIntoViewIfNeeded(); await b.click()
  const m = at(page, popup); await expect(m).toBeVisible(); await expect(m.getByTestId('wa-send')).toBeEnabled({ timeout: 40_000 })
  if (popup === 'wa-modal') { await expect(m.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 30_000 }); await m.getByTestId('wa-to').fill('+971 50 123 4567') } else await m.getByTestId('wa-attach').uncheck()
  await neat(page, popup === 'wa-modal' ? page.locator('.wa-modal') : page.locator('.modal').last(), name); await shot(page, `${name}-whatsapp`)
  const [dl] = await Promise.all([page.waitForEvent('download'), m.getByTestId('wa-send').click()])
  expect(dl.suggestedFilename()).toMatch(/\.pdf$/); const path = await dl.path(), bytes = readFileSync(path); expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4'); expect(bytes.length).toBeGreaterThan(8_000)
  if (process.env.ACC_SHOTS) execFileSync('pdftoppm', ['-png', '-r', '80', '-f', '1', '-l', '1', '-singlefile', path, `${process.env.ACC_SHOTS}/${name}-pdf`])
  if (popup === 'wa-modal') { await m.getByTestId('wa-close').click(); await expect(m).toHaveCount(0) }
  return dl.suggestedFilename()
}
const viewer = async (page: Page, preview: string, name: string) => { await (await unfold(page, preview)).click(); await expect(at(page, 'doc-view')).toBeVisible(); await neat(page, page.locator('.doc-bar'), `${name} viewer`); await shot(page, `${name}-viewer`); const file = await pdfOf(page, 'doc-wa', name); await at(page, 'doc-close').click(); return file }
/** The line's button names every batch; its panel lists them. */
const lots = async (page: Page, id: string, says: RegExp[], name: string) => { const b = at(page, `${id}-open`); await expect(b).toHaveText(`${says.length} batches`); for (const s of says) await expect(b).toHaveAttribute('title', new RegExp(s.source.replace(/\$$/, ''))); await b.evaluate(e => e.scrollIntoView({ block: 'center' })); await neat(page, drawer(page), name); await shot(page, name); await openBatchList(page, id); await expect(at(page, id)).toHaveCount(says.length); await neat(page, at(page, 'batch-list'), `${name} batches`); await shot(page, `${name}-batches`); await closeBatchList(page) }
const P = (b: string, s: string) => new RegExp(`${b}.*× ${s.replace(/[()]/g, '\\$&')}$`)

for (const phone of [false, true]) test.describe(phone ? 'phone' : 'desktop', () => {
  const w = phone ? 'phone' : 'desktop'
  test.use({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 } })

  test(`${w}: Finance, bill, returns and receipt: batches in cartons, and each as a PDF`, async ({ page }) => {
    await signIn(page, 'arjun'); await noWhatsApp(page)
    await panel(page, 'bill', bill.id); await lots(page, `bill-lot-${soap}`, [P(A, '2 CTN 3 BOX (324 PCS)'), P(B, '2 CTN 9 BOX (396 PCS)')], `${w}-01-finance-bill`); expect(await viewer(page, 'bill-print', `${w}-01-finance-bill`)).toContain(bill.docNo)
    await panel(page, 'srn', srn.id); await lots(page, `srn-lot-${soap}`, [P(A, '1 CTN 6 PCS (150 PCS)'), P(B, '6 PCS')], `${w}-02-finance-sales-return`); expect(await pdfOf(page, 'srn-wa', `${w}-02-finance-sales-return`)).toContain(srn.docNo)
    await panel(page, 'prn', prn.id); await expect(at(page, `prn-lot-${soap}`)).toHaveCount(1); await neat(page, drawer(page), 'purchase return'); await shot(page, `${w}-03-finance-purchase-return`); expect(await viewer(page, 'prn-print', `${w}-03-finance-purchase-return`), 'its paper is the debit note').toMatch(/^DBN-/)
    await panel(page, 'grn', grn.id); await at(page, 'bill-advances').scrollIntoViewIfNeeded(); await shot(page, `${w}-04-finance-advance`); await lots(page, `grn-lot-${soap}`, [P(A, '2 CTN 3 BOX (324 PCS)'), P(B, '2 CTN 9 BOX (396 PCS)')], `${w}-04-finance-goods-receipt`); expect(await viewer(page, 'grn-print', `${w}-04-finance-goods-receipt`)).toContain(grn.docNo)
  })

  test(`${w}: Sales, the delivery note and the sales return`, async ({ page }) => {
    await signIn(page, 'aisha'); await noWhatsApp(page)
    await go(page, '/#/sales/delivery-notes'); await page.getByRole('row', { name: new RegExp(dn.docNo) }).first().locator('td').first().click(); await expect(at(page, 'dn-lines')).toContainText('2 BOX 5 PCS (29 PCS)'); await at(page, 'dn-lines').scrollIntoViewIfNeeded(); await neat(page, drawer(page), 'delivery note'); await shot(page, `${w}-05-sales-delivery-note`)
    expect(await pdfOf(page, 'dn-wa', `${w}-05-sales-delivery-note`)).toContain(dn.docNo)
    await panel(page, 'srn', srn.id); await expect(at(page, `srn-lot-${soap}-open`)).toHaveText('2 batches')
  })

  for (const [who, pw, store] of [[KEEPER, KPW, 'dubai'], ['yousuf', undefined, 'sharjah']] as const) test(`${w}: ${store} storekeeper, the transfer between the branches`, async ({ page }) => {
    await signIn(page, who, pw); await noWhatsApp(page)
    await panel(page, 'transfer', trf.id); await lots(page, `transfer-lot-${soap}`, [P(B, '1 CTN 4 BOX 6 PCS (198 PCS)'), P(A, '8 BOX 6 PCS (102 PCS)')], `${w}-06-${store}-transfer-lines`); await neat(page, drawer(page), 'transfer'); await shot(page, `${w}-06-${store}-transfer`)
    expect(await pdfOf(page, 'trq-wa', `${w}-06-${store}-transfer`)).toContain(trf.docNo)
  })

  test(`${w}: Dubai storekeeper, the pick list and its PDF say the batches in cartons`, async ({ page }) => {
    await signIn(page, KEEPER, KPW); await noWhatsApp(page); await go(page, '/#/inventory/pick-lists'); await at(page, 'pick-wh').selectOption(DXB); await page.locator('main tbody tr', { hasText: pick.docNo }).first().click()
    await expect(at(page, 'pick-lines')).toContainText(A); await expect(at(page, `pick-qty-${soap}`)).toHaveValue('2 CTN 1 BOX'); await at(page, 'pick-wa').scrollIntoViewIfNeeded(); await neat(page, page.locator('main'), 'pick list'); await shot(page, `${w}-07-dubai-pick-list`)
    expect(await pdfOf(page, 'pick-wa', `${w}-07-dubai-pick-list`)).toContain(pick.docNo)
  })

  test(`${w}: Owner, Batches & Expiry goes to WhatsApp and Excel with its quantities still numbers`, async ({ page }) => {
    await signIn(page, 'layla'); await noWhatsApp(page); await go(page, '/#/inventory/batches'); await page.getByPlaceholder(/Filter this list/).first().fill(soap)
    await expect(at(page, 'lot-table').getByRole('row', { name: new RegExp(A) }).first()).toContainText('CTN'); await shot(page, `${w}-08-owner-batches`)
    const left = (await list(page, `/stock/batches?sku=${soap}&wh=${DXB}`)).map(b => Number(b.onHand)); expect(left.length).toBeGreaterThan(0)
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(400); await at(page, 'share-export').click(); const [dl] = await Promise.all([page.waitForEvent('download'), at(page, 'share-export-csv').click()])
    const row = readFileSync(await dl.path(), 'utf8').split('\r\n').filter(l => l.includes(A)); expect(row).toHaveLength(1); expect(row[0]!.split(',').slice(6, 10), 'came in, sold, other out, left: numbers of their own').toEqual([expect.stringMatching(/^\d+$/), expect.stringMatching(/^\d+$/), expect.stringMatching(/^\d+$/), expect.stringMatching(/^\d+$/)])
    await pdfOf(page, 'share-whatsapp', `${w}-08-owner-batches`, 'report-wa-popup')
  })
})

test('HR opens none of them', async ({ page }) => {
  await signIn(page, 'mariam')
  for (const p of [`/purchase-bills/${bill.id}`, `/transfers/${trf.id}`, `/stock/batches?sku=${soap}&wh=${DXB}`]) expect((await page.request.get('/api' + p)).status(), p).toBeGreaterThanOrEqual(400)
})
