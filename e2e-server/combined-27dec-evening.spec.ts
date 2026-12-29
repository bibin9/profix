import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { at, drawer, go, KEEPER, kept, KPW, list, makeKeeper, onHand, openBatches, openRow, post, shot, signIn, submit, toast, today, uniq, type Row } from './acceptance-helpers'
import { fullDetails } from './party-helpers'

/* Combined regression of the 27 Dec evening releases (PR 226 to 231), taken together on one item: a variant added to a family made
   before, tracked by batch and expiry, sold by the piece, the box and the carton, each with its own barcode and price. It is bought at
   the supplier's last price, received in several batches, corrected with Edit, sold by the carton from a chosen batch at the
   customer's last price, returned, transferred, counted and sold at the till; on a computer and a phone, as the role that does each. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'default', timeout: 180_000 })
test.beforeEach(async ({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })
const n = uniq(), DXB = 'WH-DXB-MAIN', SHJ = 'WH-SHJ', PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const FAM = `GL${n}`, OLD = `${FAM}-CLR`, SKU = `${FAM}-RED`, PC = `${n}001`, BX = `${n}012`, CT = `CT-${n}`, SOON = `SOON-${n}`, LATE = `LATE-${n}`
let sup: Row, cust: Row, po: Row
const scan = async (page: Page, code: string) => { await at(page, 'line-add-item').last().focus(); await page.keyboard.type(code, { delay: 5 }); await page.keyboard.press('Enter'); await expect(at(page, 'select-search')).toHaveCount(0) }
const mix = (page: Page) => at(page, `qty-mix-${SKU}`)
const left = async (page: Page, wh: string) => Object.fromEntries((await list(page, `/stock/batches?sku=${SKU}&wh=${wh}`)).map(b => [b.batchNo, Number(b.onHand)]).filter(x => x[1]))
/** What does not fit: sideways slides, buttons cut, off the screen or on each other, an Edit or Delete outside its place,
    a table outside its card or under the side cards, and the words of a picker or an explanation cut short. */
const wrong = (page: Page) => page.evaluate(() => {
  const bad: string[] = [], PARTS = '.modal-actions, .modal-body, .drawer-foot, .drawer-strip, .drawer-body, .drawer-head'
  const shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden' }
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('the page slides sideways')
  const el = [...document.querySelectorAll('.modal, .drawer')].filter(shown).at(-1); if (!el) return bad
  if (el.scrollWidth > el.clientWidth + 1) bad.push('the panel slides sideways')
  const btns = [...el.querySelectorAll<HTMLElement>('.btn, .ed-slots button, .drawer-foot button, .drawer-head button')].filter(shown)
  for (const [i, a] of btns.entries()) { const r = a.getBoundingClientRect(), t = (a.textContent || a.getAttribute('aria-label') || '').trim()
    if (r.left < -1 || r.right > innerWidth + 1) bad.push(`off the screen: ${t}`)
    if (a.scrollWidth > a.clientWidth + 2) bad.push(`cut: ${t}`)
    if (/^(Edit|Delete)$/.test(t) && !a.closest('.ed-slots, td, .modal-actions')) bad.push(`out of its place: ${t}`)
    for (const b of btns.slice(i + 1)) { const q = b.getBoundingClientRect()
      if (!a.contains(b) && a.closest(PARTS) === b.closest(PARTS) && r.left < q.right - 2 && q.left < r.right - 2 && r.top < q.bottom - 2 && q.top < r.bottom - 2) bad.push(`${t} lies over ${b.textContent}`) } }
  for (const t of [...el.querySelectorAll('table.dt')].filter(shown)) { const box = t.closest('.paper, .doc-main > *, section.card') ?? el, r = t.getBoundingClientRect(), q = box.getBoundingClientRect()
    const slides = [t, t.parentElement!].some(x => ['auto', 'scroll'].includes(getComputedStyle(x).overflowX))
    if (!slides && (r.right > q.right + 1 || r.left < q.left - 1)) bad.push(`table wider than its card by ${Math.round(Math.max(r.right - q.right, q.left - r.left))}px: ${t.textContent!.slice(0, 40)}`) }
  const pen = document.createElement('canvas').getContext('2d')!
  for (const x of [...el.querySelectorAll<HTMLSelectElement>('.att-kind, .fx-pick select')].filter(shown)) { const c = getComputedStyle(x); pen.font = c.font; const words = x.selectedOptions[0]?.text ?? ''
    const over = pen.measureText(words).width - (x.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - (c.appearance === 'none' ? 0 : 16)); if (over > 1) bad.push(`cut: ${words} (${Math.round(over)}px)`) }
  for (const x of [...el.querySelectorAll<HTMLElement>('.sub-explain')].filter(shown)) if (x.scrollWidth > x.clientWidth + 1) bad.push(`cut: ${x.textContent}`)
  return [...new Set(bad)]
})
/** The form or document as it stands, on a computer and a phone: nothing may be cut, overlap or run off. */
const both = async (page: Page, name: string, focus?: string) => {
  for (const [size, k] of [[DESK, '1440'], [PHONE, '390']] as const) {
    await page.setViewportSize(size); if (focus && /-lot-/.test(focus)) await openBatches(page, focus); if (focus) await at(page, focus).first().scrollIntoViewIfNeeded(); await page.waitForTimeout(150)
    expect.soft(await wrong(page), `${name} ${k}`).toEqual([]); await shot(page, `${name}-${k}`)
  }
  await page.setViewportSize(DESK)
}
const lot = async (page: Page, start: string, id: string, i: number, batch: string, exp: string, qty?: number) => {
  const end = i > 1 ? `${id}-${i}` : id; await at(page, `${start}-batch-${end}`).fill(batch); if (qty != null) await at(page, `${start}-lotqty-${end}`).fill(String(qty)); await at(page, `${start}-exp-${end}`).fill(exp)
}

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  const party = () => ({ ...fullDetails(), country: 'AE', vatStatus: 'registered', vatTreatment: 'standard', tradeLicenceExpiry: '2099-06-30', creditLimit: '0', creditDays: 30 })
  sup = await post(page, '/suppliers', { ...party(), name: `Evening Glue Factory ${n}` }); cust = await post(page, '/customers', { ...party(), name: `Evening Joinery and Fit-out Works ${n}` })
  await post(page, '/item-templates', { sku: FAM, name: `Contact glue ${n}`, uom: 'PCS', cost: '3', price: '5', attributes: [{ name: 'Colour', values: [{ value: 'Clear' }] }], variants: [{ values: { Colour: 'Clear' }, sku: OLD, name: `Contact glue ${n} Clear` }] })
  const set = async (sku: string, over: object) => { const it = await (await page.request.get(`/api/items/${sku}`)).json(); const r = await page.request.put(`/api/items/${sku}`, { data: { ...it, ...over } }); expect(r.status(), await r.text()).toBe(200) }
  await set(OLD, { batchTracked: true, hasExpiry: true })
  await post(page, `/item-templates/${FAM}/extend`, { attributes: [{ name: 'Colour', values: ['Red'] }], variants: [{ values: { Colour: 'Red' }, sku: SKU, name: `Contact glue ${n} Red`, barcode: PC, uom: 'PCS', cost: '3', price: '5' }] })
  const it = await (await page.request.get(`/api/items/${SKU}`)).json(); expect([it.batchTracked, it.hasExpiry]).toEqual([true, true])
  await set(SKU, { units: [{ uom: 'BOX', factor: '12', barcode: BX, price: '55' }, { uom: 'CTN', factor: '144', barcode: CT, price: '600' }] })
  // bought once and sold once before: the last prices
  const old = await post(page, '/purchase-orders', { supplierId: sup.id, wh: DXB, lines: [{ sku: SKU, qty: '144', uom: 'CTN', unitPrice: '2.50' }] }); await post(page, `/purchase-orders/${old.id}/confirm`)
  await post(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku: SKU, qty: 20, unitCost: '3', batches: [{ batchNo: SOON, qty: 20, expiryDate: day(20) }] }] })
  await post(page, '/sales-invoices', { customerId: cust.id, wh: DXB, date: today(), lines: [{ sku: SKU, qty: '1', unitPrice: '4.80' }] })
  po = await post(page, '/purchase-orders', { supplierId: sup.id, wh: DXB, lines: [{ sku: SKU, qty: '288', uom: 'CTN', unitPrice: '2.50' }] }); await post(page, `/purchase-orders/${po.id}/confirm`)
  await page.close()
})

test('Finance: a purchase order takes cartons and a box at the last price of the supplier', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await at(page, 'po-supplier').selectOption(sup.id); await scan(page, CT); await expect(at(page, `lp-tag-${SKU}`)).toBeVisible(); await expect(at(page, `amt-${SKU}`)).toHaveValue('360')
  await both(page, '01-finance-po', `qty-${SKU}`); await scan(page, BX); await expect(mix(page)).toHaveValue('1 CTN 1 BOX'); await both(page, '02-finance-po-mixed', `qty-mix-${SKU}`)
})

test('Dubai storekeeper: two cartons received in two batches, the draft edited full screen, then submitted; the bill follows', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/procurement/orders', po.docNo); await at(page, 'po-receive').click()
  await at(page, `review-lot-add-${SKU}`).click(); await lot(page, 'review', SKU, 1, `N1-${n}`, day(100), 144); await lot(page, 'review', SKU, 2, LATE, day(300)); await expect(at(page, 'review-lot-gap')).toHaveCount(0)
  await both(page, '03-keeper-receive', `review-lot-${SKU}`)
  await at(page, 'review-post').click(); await kept(page, '04-keeper-receive'); await both(page, '05-keeper-receive-draft')
  await at(page, 'pdraft-edit').click(); await both(page, '06-keeper-receive-edit', `review-lot-${SKU}`); await at(page, 'review-post').click(); await kept(page, '07'); await submit(page, '07')
  expect(await left(page, DXB)).toMatchObject({ [`N1-${n}`]: 144, [LATE]: 144 })
  await signIn(page, 'arjun'); await openRow(page, '/#/procurement/orders', po.docNo); await at(page, 'po-bill').click(); await both(page, '08-finance-bill')
})

test('Sales: a carton and a box at the customer price, from a chosen batch; kept through Edit; delivered, invoiced, and the next order starts there', async ({ page }) => {
  await signIn(page, 'layla'); await post(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku: SKU, qty: 300, unitCost: '3', batches: [{ batchNo: `S-${n}`, qty: 300, expiryDate: day(200) }] }] })
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New sales order/ }).first().click()
  await at(page, 'so-customer').selectOption(cust.id); await at(page, 'so-wh').selectOption(DXB)
  await scan(page, PC); await expect(at(page, `amt-${SKU}`)).toHaveValue('4.8'); await expect(at(page, `lp-tag-${SKU}`)).toBeVisible(); await both(page, '09-sales-piece', `line-pick-${SKU}`)
  await at(page, `uom-${SKU}`).selectOption('CTN'); await expect(at(page, `amt-${SKU}`)).toHaveValue('600'); await expect(at(page, `lp-tag-${SKU}`)).toHaveCount(0)
  await at(page, `qty-${SKU}`).fill('1'); await scan(page, BX); await expect(mix(page)).toHaveValue('1 CTN 1 BOX')
  await both(page, '10-sales-mixed', `line-pick-${SKU}`)
  await at(page, `line-pick-${SKU}`).click(); await both(page, '11-sales-choose-batch'); await at(page, `batch-use-S-${n}`).click(); await expect(at(page, `line-picked-${SKU}`)).toContainText(`S-${n}`)
  await at(page, 'so-save').click(); await expect(at(page, 'so-submit')).toBeVisible(); await expect(at(page, `so-batch-${SKU}`)).toContainText(`S-${n} × 1 CTN 1 BOX (156 PCS)`); await both(page, '12-sales-order-draft', `so-batch-${SKU}`)
  await at(page, 'so-amend').click(); await expect(mix(page)).toHaveValue('1 CTN 1 BOX'); await expect(at(page, `line-picked-${SKU}`)).toContainText(`S-${n}`); await at(page, 'so-amend-save').click(); await at(page, 'so-submit').click(); await expect(at(page, 'so-submit')).toHaveCount(0)
  const o = (await list(page, '/sales-orders')).find(x => x.customerId === cust.id)!
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/orders', o.docNo); await at(page, 'so-send-dn').click(); await expect(at(page, `review-picked-${SKU}`)).toContainText(`S-${n}`); await both(page, '13-keeper-deliver', `review-pick-${SKU}`)
  const was = (await left(page, DXB))[`S-${n}`]!; await at(page, 'review-post').click(); await kept(page, '14-keeper-deliver'); const dn = await submit(page, '14-keeper-deliver'); expect(was - ((await left(page, DXB))[`S-${n}`] ?? 0)).toBe(156)
  await openRow(page, '/#/sales/delivery-notes', dn); await both(page, '15-delivery-note', 'dn-lines')
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/orders', o.docNo); await expect(at(page, 'so-send-dn')).toHaveCount(0); await at(page, 'so-invoice').click(); await both(page, '16-finance-invoice')
})

test('Owner: a carton invoiced directly becomes the last price of a carton; Edit keeps its unit, price and batch', async ({ page }) => {
  await signIn(page, 'layla'); await post(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku: SKU, qty: 300, unitCost: '3', batches: [{ batchNo: `T-${n}`, qty: 300, expiryDate: day(250) }] }] })
  await go(page, '/#/sales/invoices'); await at(page, 'inv-new').click(); await at(page, 'so-customer').selectOption(cust.id); await at(page, 'so-wh').selectOption(DXB); await scan(page, CT); await at(page, `amt-${SKU}`).fill('590')
  await at(page, `line-pick-${SKU}`).click(); await at(page, `batch-use-T-${n}`).click(); await both(page, '17-owner-invoice', `line-pick-${SKU}`)
  await at(page, 'inv-save').click(); await kept(page, '18-owner-invoice'); const no = await submit(page, '18-owner-invoice')
  await openRow(page, '/#/sales/invoices', no); await both(page, '19-owner-invoice-posted'); await at(page, 'posted-amend').click(); await at(page, 'posted-amend-reason').fill('One more carton'); await at(page, 'posted-amend-go').click()
  await expect(at(page, `uom-${SKU}`)).toHaveValue('CTN'); await expect(at(page, `amt-${SKU}`)).toHaveValue('590'); await expect(at(page, `line-picked-${SKU}`)).toContainText(`T-${n}`); await both(page, '20-owner-invoice-edit', `line-pick-${SKU}`)
  const was = (await left(page, DXB))[`T-${n}`]!; await at(page, `qty-${SKU}`).fill('2'); await at(page, 'inv-save').click(); await expect(at(page, 'inv-save')).toHaveCount(0); expect(was - (await left(page, DXB))[`T-${n}`]!).toBe(144)
  await go(page, '/#/sales/invoices'); await at(page, 'inv-new').click(); await at(page, 'so-customer').selectOption(cust.id); await scan(page, CT); await expect(at(page, `amt-${SKU}`)).toHaveValue('590'); await expect(at(page, `lp-tag-${SKU}`)).toBeVisible()
})

test('Returns: a carton back from the customer in two batches, and one sent back to the supplier', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/sales/returns'); await at(page, 'srn-new').click(); await at(page, 'pick-without-btn').click(); await at(page, 'ret-party').selectOption(cust.id); await at(page, 'ret-wh').selectOption(DXB); await at(page, 'ret-reason').fill('Surplus'); await scan(page, CT)
  await at(page, `line-lot-add-${SKU}`).click(); await lot(page, 'line', SKU, 1, `R1-${n}`, day(60), 100); await lot(page, 'line', SKU, 2, `R2-${n}`, day(61)); await both(page, '21-finance-sales-return', `line-lot-${SKU}`)
  await at(page, 'srn-direct-save').click(); await kept(page, '22-finance-sales-return'); await submit(page, '22-finance-sales-return'); expect(await left(page, DXB)).toMatchObject({ [`R1-${n}`]: 100, [`R2-${n}`]: 44 })
  await signIn(page, 'layla'); await go(page, '/#/procurement/returns'); await at(page, 'prn-new').click(); if (await at(page, 'pick-without-btn').count()) await at(page, 'pick-without-btn').click(); await at(page, 'ret-party').selectOption(sup.id); await scan(page, BX); await both(page, '23-owner-purchase-return', `qty-${SKU}`)
})

test('Dubai storekeeper: a transfer, an entry and a count that scans packs of a batch item', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/count'); await at(page, 'count-wh').selectOption(DXB); const s = at(page, 'count-scan'); await s.click()
  for (let i = 0; i < 9; i++) { await page.keyboard.type(CT); await page.keyboard.press('Enter') }
  await page.keyboard.type(BX); await page.keyboard.press('Enter'); await expect(at(page, `count-${SKU}`)).toHaveValue('9 CTN 1 BOX')
  await openBatches(page, `count-batch-${SKU}`); await expect(at(page, `count-batch-${SKU}`)).toBeVisible(); await at(page, `count-lot-add-${SKU}`).click(); await both(page, '24-keeper-count', `count-lot-${SKU}`)
  await go(page, '/#/inventory/transfers'); await page.getByRole('button', { name: /^New / }).first().click(); await scan(page, BX); await both(page, '25-keeper-transfer', `qty-${SKU}`)
  await go(page, '/#/inventory/entries'); await at(page, 'ste-new-receipt').click(); await scan(page, BX); await both(page, '26-keeper-material-receipt', `line-lot-${SKU}`)
  await go(page, '/#/inventory/batches'); await page.getByPlaceholder(/Filter this list/).first().fill(SKU); await both(page, '27-keeper-batches', 'lot-table')
})

test('Sales at the till: a carton and a piece from a chosen batch', async ({ page }) => {
  await signIn(page, 'layla'); const f = (await (await page.request.get('/api/company')).json()).features ?? { industries: ['trading', 'contracting'] }
  expect((await page.request.put('/api/company/features', { data: { ...f, industries: [...new Set([...f.industries, 'retail'])] } })).status()).toBe(200)
  await post(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku: SKU, qty: 300, unitCost: '3', batches: [{ batchNo: `P-${n}`, qty: 300, expiryDate: day(150) }] }] })
  const t = await post(page, '/pos/terminals', { name: `Till ${n}`, wh: DXB }); await post(page, '/pos/shifts', { terminalId: t.id, float: '100' })
  await signIn(page, 'aisha'); await go(page, '/#/sales/pos'); const tills = page.getByLabel('Till', { exact: true }); if (await tills.isVisible().catch(() => false)) await tills.selectOption(t.id)
  const s = at(page, 'pos-scan'); for (const c of [CT, PC]) { await s.fill(c); await s.press('Enter') }
  await expect(at(page, `pos-packs-${SKU}`)).toHaveText('1 CTN 1 PCS'); await at(page, `pos-pick-${SKU}`).click(); await at(page, `batch-use-P-${n}`).click(); await both(page, '28-sales-till', `pos-pick-${SKU}`)
  await page.getByRole('button', { name: 'Exact cash' }).click(); const was = (await left(page, DXB))[`P-${n}`]!; await at(page, 'pos-charge').click(); await expect(at(page, 'pos-cart')).toHaveCount(0); expect(was - (await left(page, DXB))[`P-${n}`]!).toBe(145)
})

test('Owner: the item page and its family', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: SKU }))}`); await expect(at(page, 'item-lots')).toBeVisible(); await both(page, '29-owner-item', 'item-lots')
  await go(page, '/#/inventory/variants'); await both(page, '30-owner-variants')
})

test('A batch item deleted from its own page: the page closes without an error', async ({ page }) => {
  await signIn(page, 'layla'); const sku = `DEL-${n}`; await post(page, '/items', { sku, name: `Never used ${n}`, uom: 'PCS', salePrice: '5', stdCost: '2', batchTracked: true, hasExpiry: true })
  await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku }))}`); await expect(drawer(page)).toContainText(sku); await shot(page, '31-owner-delete-item')
  await drawer(page).getByRole('button', { name: 'Delete', exact: true }).click(); await page.waitForTimeout(400); await shot(page, '32-owner-delete-item-ask')
  await page.locator('.modal').last().getByRole('button', { name: /Delete/ }).last().click(); await page.waitForTimeout(1500); await shot(page, '33-owner-item-deleted')
  await expect(at(page, 'user-menu')).toBeVisible(); expect((await page.request.get(`/api/items/${sku}`)).status()).toBe(404)
})

const twoOrders = async (page: Page) => {
  const p = [], s = []
  for (const qty of ['144', '156']) { const o = await post(page, '/purchase-orders', { supplierId: sup.id, wh: SHJ, lines: [{ sku: SKU, qty, uom: 'CTN', unitPrice: '2.50' }] }); await post(page, `/purchase-orders/${o.id}/confirm`); p.push(o) }
  await post(page, '/adjustments', { wh: SHJ, reason: 'found', lines: [{ sku: SKU, qty: 600, unitCost: '3', batches: [{ batchNo: `H-${uniq()}`, qty: 600, expiryDate: day(90) }] }] })
  for (const qty of ['144', '156']) { const o = await post(page, '/sales-orders', { customerId: cust.id, wh: SHJ, lines: [{ sku: SKU, qty, unitPrice: '4.20' }] }); await post(page, `/sales-orders/${o.id}/confirm`); s.push(o) }
  return { p, s }
}
test('Sharjah warehouse: two orders on one receipt and one delivery, counted in cartons', async ({ page }) => {
  await signIn(page, 'layla'); const { p, s } = await twoOrders(page)
  await signIn(page, 'yousuf'); await go(page, '/#/procurement/receipts'); await at(page, 'grn-new').click(); await at(page, 'pick-multi-btn').click(); await at(page, 'grn-multi-supplier').selectOption(sup.id); for (const o of p) await at(page, `grn-multi-pick-${o.docNo}`).check()
  await expect(at(page, 'grn-multi-lines')).toContainText('1 CTN 1 BOX'); await at(page, `grn-multi-lot-add-${p[0]!.docNo}-1`).click(); await both(page, '34-sharjah-two-receipts', 'grn-multi-lines')
  await go(page, '/#/sales/orders'); await at(page, 'so-multi-deliver').click(); await at(page, 'so-multi-customer').selectOption(cust.id); for (const o of s) await at(page, `so-multi-pick-${o.docNo}`).check()
  await expect(at(page, 'so-multi-lines')).toContainText('1 CTN 1 BOX'); await both(page, '35-sharjah-two-deliveries', 'so-multi-lines')
})

for (const [look, p] of [['larger', { textSize: 'larger' }], ['classic', { look: 'classic', textSize: 'larger' }], ['arabic', { lang: 'ar' }]] as [string, Row][]) test(`the forms of the evening in ${look}, on a computer and a phone`, async ({ page }) => {
  await signIn(page, 'layla'); const mine = await post(page, '/purchase-orders', { supplierId: sup.id, wh: DXB, lines: [{ sku: SKU, qty: '156', uom: 'CTN', unitPrice: '2.50' }] }); await post(page, `/purchase-orders/${mine.id}/confirm`)
  await post(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku: SKU, qty: 200, unitCost: '3', batches: [{ batchNo: `L${look}-${n}`, qty: 200, expiryDate: day(90) }] }] })
  await page.evaluate(x => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...x })), p)
  await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'po', id: mine.id }))}#/home`); await at(page, 'po-receive').click(); await at(page, `review-lot-add-${SKU}`).click(); await both(page, `40-${look}-receive`, `review-lot-${SKU}`)
  await go(page, '/#/sales/invoices'); await at(page, 'inv-new').click(); await at(page, 'so-customer').selectOption(cust.id); await at(page, 'so-wh').selectOption(DXB); await scan(page, CT); await both(page, `41-${look}-invoice`, `line-pick-${SKU}`)
  await at(page, `line-pick-${SKU}`).click(); await both(page, `42-${look}-batch`); await at(page, 'batch-pick-cancel').click()
  await go(page, '/#/inventory/count'); await at(page, 'count-wh').selectOption(DXB); await at(page, 'count-scan').fill(SKU); await at(page, `count-${SKU}`).fill('99 CTN'); await at(page, `count-lot-add-${SKU}`).click(); await both(page, `43-${look}-count`, `count-lot-${SKU}`)
  await go(page, '/#/inventory/variants'); await at(page, 'var-extend').or(page.getByRole('button', { name: /Add attributes or variants/ })).first().click(); await expect(at(page, 'family-extend')).toBeVisible(); await both(page, `44-${look}-family`)
  await go(page, '/#/inventory/batches'); await both(page, `45-${look}-batches`, 'lot-table')
})
