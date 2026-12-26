import { test, expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'

/* 26 Dec (client): "need a search in transactions details inside supplier and customer with date and common field, don't make it
   congested": one search box, the dates and the status over the Transactions of a customer and a supplier. */
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/tx-search'
mkdirSync(SHOTS, { recursive: true })
const n = String(Date.now()).slice(-6), CUST = `Al Noor Interiors ${n} LLC`, SUPP = `Shenzhen Bright ${n} Co.`, A = `PNL-${n}`, B = `CBL-${n}`, SVC = `FIT-${n}`
test.describe.configure({ mode: 'serial' })
let cust = '', supp = '', none = '', inv1 = '', inv2 = '', rct = '', so1 = '', po1 = '', po2 = '', bill1 = '', pay = ''
const day = (back: number) => new Date(Date.now() + 4 * 3600e3 - back * 864e5).toISOString().slice(0, 10)
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill('Profix-e2e-2026'); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const t = (page: Page, id: string) => dr(page).getByTestId(id)
const shot = async (page: Page, name: string) => { await t(page, 'profile-tx').evaluate(e => e.closest('[data-seg]')!.scrollIntoView({ block: 'start' })); await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() }
const open = async (page: Page, type: 'customers' | 'suppliers', id: string) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'party', type, id }))}#/home`); await expect(t(page, 'profile-tx')).toBeVisible({ timeout: 20_000 }) }
const docs = (page: Page) => t(page, 'profile-tx').locator('tbody tr td:nth-child(3) .link')
const find = async (page: Page, q: string, nos: string[]) => { await t(page, 'tx-search').fill(q); await expect(docs(page), q).toHaveText(nos) }
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)

test('set up: a customer and a supplier with several documents on different days', async ({ page }) => {
  await signIn(page, 'layla')
  cust = (await post(page, '/customers', { name: CUST, stage: 'Customer', creditLimit: '900000' })).id
  supp = (await post(page, '/suppliers', { name: SUPP })).id
  none = (await post(page, '/customers', { name: `Bare ${n}` })).id
  for (const [sku, name] of [[A, `Ceiling panel ${n}`], [B, `Copper cable ${n}`]]) await post(page, '/items', { sku, name, uom: 'PCS', category: 'Lighting', stdCost: '20', salePrice: '55' })
  await post(page, '/items', { sku: SVC, name: `Fitting work ${n}`, uom: 'PCS', kind: 'service', salePrice: '150' })
  const order = async (lines: object[], supplierRef = '') => { const po = await post(page, '/purchase-orders', { supplierId: supp, wh: 'WH-DXB-MAIN', supplierRef, lines }), id = po.id ?? po.order?.id
    const o = await (await page.request.get(`/api/purchase-orders/${id}`)).json(); if (o.status === 'draft') await post(page, `/purchase-orders/${id}/confirm`, {}); return { id, no: o.docNo as string } }
  const p1 = await order([{ sku: A, qty: '50', unitPrice: '20' }], `QT-${n}`), p2 = await order([{ sku: B, qty: '40', unitPrice: '31' }]); po1 = p1.no; po2 = p2.no
  await post(page, `/purchase-orders/${p1.id}/receive`, {}); await post(page, `/purchase-orders/${p2.id}/receive`, {})
  const b = await post(page, '/purchase-bills', { supplierId: supp, supplierInvoiceNo: `SUP-${n}`, date: day(0), poId: p1.id, lines: [{ poLineNo: 1, qty: '50', unitPrice: '20' }] }); bill1 = b.docNo
  pay = (await post(page, '/supplier-payments', { supplierId: supp, bankAccount: '1110', amount: '300', date: day(0), reference: `TT-${n}`, allocations: [{ billId: b.id, amount: '300' }] })).docNo
  const i1 = await post(page, '/sales-invoices', { customerId: cust, wh: 'WH-DXB-MAIN', deliver: true, date: day(0), lines: [{ sku: A, qty: '3', unitPrice: '1000' }] }); inv1 = i1.docNo
  inv2 = (await post(page, '/sales-invoices', { customerId: cust, wh: 'WH-DXB-MAIN', deliver: true, date: day(12), lines: [{ sku: SVC, qty: '1', unitPrice: '150' }] })).docNo
  rct = (await post(page, '/customer-receipts', { customerId: cust, bankAccount: '1110', amount: '3150', date: day(0), reference: `CHQ-${n}`, allocations: [{ invoiceId: i1.id, amount: '3150' }] })).docNo
  const so = await post(page, '/sales-orders', { customerId: cust, wh: 'WH-DXB-MAIN', customerRef: `LPO-${n}`, lines: [{ sku: B, qty: '2', unitPrice: '55' }] }); so1 = so.docNo ?? so.order?.docNo
  for (const x of [inv1, inv2, rct, so1, po1, po2, bill1, pay]) expect(x).toBeTruthy()
})

test('Owner, customer: number, item, reference, amount, dates and status; clear brings everything back', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'customers', cust)
  await expect(docs(page)).toHaveCount(4); await expect(t(page, 'tx-count')).toHaveCount(0); await expect(t(page, 'tx-from')).toHaveCount(0); await shot(page, '01-customer-search')
  await find(page, inv2, [inv2]); await find(page, '157.5', [inv2]); await find(page, `lpo-${n}`, [so1]); await expect(t(page, 'tx-why')).toHaveText(`Customer PO: LPO-${n}`)
  await find(page, `CHQ-${n}`, [rct]); await find(page, 'fitting', [inv2])
  await find(page, 'copper', [so1]); await expect(t(page, 'tx-why')).toContainText(`Copper cable ${n}`); await expect(t(page, 'tx-count')).toHaveText('1 of 4'); await shot(page, '02-customer-found-by-item')
  // the invoice and the receipt that paid it
  await t(page, 'tx-search').fill(inv1); await expect(docs(page)).toHaveCount(2); await expect(t(page, 'tx-why')).toHaveText(`Against: ${inv1}`)
  await t(page, 'tx-search').fill('no such thing'); await expect(t(page, 'profile-tx')).toContainText('Nothing matches'); await shot(page, '03-customer-nothing-found')
  await t(page, 'tx-clear').click(); await expect(docs(page)).toHaveCount(4); await expect(t(page, 'tx-search')).toHaveValue('')
  await t(page, 'tx-date').selectOption('Today'); await expect(docs(page)).toHaveCount(3)
  await t(page, 'tx-date').selectOption('Custom'); await t(page, 'tx-from').fill(day(13)); await t(page, 'tx-to').fill(day(11)); await expect(docs(page)).toHaveText([inv2]); await shot(page, '04-customer-own-dates')
  // the slider moves the same dates
  await t(page, 'tx-slicer-to').focus(); await page.keyboard.press('End'); await expect(t(page, 'tx-to')).toHaveValue(day(0)); await expect(docs(page)).toHaveCount(4)
  await t(page, 'tx-clear').click(); await t(page, 'tx-status').selectOption('Paid'); await expect(docs(page)).toHaveText([inv1])
  // a status the chosen type does not have is let go
  await t(page, 'profile-filter').selectOption('Receipt'); await expect(docs(page)).toHaveText([rct]); await expect(t(page, 'tx-status')).toHaveValue('')
  // a row still opens its document
  await docs(page).first().click(); await expect(dr(page).locator('h2')).toContainText(rct)
})

test('Owner: a figure above the list still shows every document behind it, and the print says what it was narrowed to', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'customers', cust)
  await t(page, 'tx-search').fill('copper'); await expect(docs(page)).toHaveCount(1)
  await t(page, 'party-fin-balance').click(); await expect(t(page, 'tx-search')).toHaveValue(''); await expect(docs(page)).toHaveText([inv2]); await expect(t(page, 'tx-clear')).toBeInViewport(); await shot(page, '13-figure-opens-its-documents')
  await t(page, 'tx-clear').click(); await expect(docs(page)).toHaveCount(4)
  await t(page, 'tx-search').fill('copper'); await t(page, 'profile-print').click()
  const body = page.locator('[data-testid="print-frame"][data-doc="profile"]').last().contentFrame().locator('body')
  await expect(body).toContainText('Transactions: "copper"'); await expect(body.locator('tbody tr')).toHaveCount(1)
})

test('Owner, supplier: supplier invoice, order, item and payment reference', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'suppliers', supp); await expect(docs(page)).toHaveCount(4)
  await find(page, `sup-${n}`, [bill1]); await expect(t(page, 'tx-why')).toHaveText(`Supplier invoice: SUP-${n}`); await find(page, `tt-${n}`, [pay]); await find(page, `qt-${n}`, [po1])
  await find(page, 'copper', [po2])
  await t(page, 'tx-search').fill('ceiling'); await expect(docs(page)).toHaveCount(2); await shot(page, '05-supplier-found-by-item')
  await t(page, 'profile-filter').selectOption('Bill'); await expect(docs(page)).toHaveText([bill1])
})

test('a customer with nothing yet has no search to fill', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'customers', none); await expect(t(page, 'tx-find')).toHaveCount(0); await expect(t(page, 'profile-tx')).toContainText('No transactions yet.')
})

for (const [who, role] of [['arjun', 'finance'], ['aisha', 'sales'], ['yousuf', 'warehouse']] as const) test(`${role}: searches what the role may see, on a computer and a phone`, async ({ page }) => {
  await signIn(page, who)
  for (const [type, id] of [['customers', cust], ['suppliers', supp]] as const) {
    await page.setViewportSize({ width: 1440, height: 900 }); await open(page, type, id)
    const all = await docs(page).allInnerTexts()
    if (role === 'warehouse') await page.screenshot({ path: `${SHOTS}/06-${role}-${type}.png` })
    if (!all.length) { await expect(t(page, 'tx-find')).toHaveCount(0); continue }
    await find(page, all[0]!, (await t(page, 'tx-search').fill(all[0]!), await docs(page).allInnerTexts())); expect(await docs(page).allInnerTexts()).toContain(all[0])
    await shot(page, `06-${role}-${type}`)
    await page.setViewportSize({ width: 390, height: 844 }); expect(await fits(page)).toBe(true); await shot(page, `06-${role}-${type}-phone`)
  }
})

/* 26 Dec (client): "keep the design the same for all the screens": an item's movements and orders have the same search. */
test('item: movements and orders are searched the same way, by the owner and the warehouse, on a computer and a phone', async ({ page }) => {
  const rows = (id: string) => t(page, id).locator('tbody tr:has(.link)')
  const item = async (sku: string) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku }))}#/home`); await expect(t(page, 'profile-tx')).toBeVisible({ timeout: 20_000 }) }
  const snap = async (name: string) => { await t(page, 'tx-find').evaluate(e => e.closest('section')!.scrollIntoView({ block: innerWidth < 500 ? 'start' : 'center' })); await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
  await signIn(page, 'layla'); await item(A)
  await expect(rows('profile-tx')).toHaveCount(2); await expect(t(page, 'tx-warehouse')).toBeVisible(); await snap('20-item-movements')
  await t(page, 'tx-search').fill('noor'); await expect(rows('profile-tx')).toHaveCount(1); await expect(t(page, 'tx-why')).toHaveText(CUST); await snap('21-item-movements-by-customer')
  await t(page, 'tx-search').fill('bright'); await expect(rows('profile-tx')).toHaveCount(1); await expect(t(page, 'profile-tx')).toContainText('+50')
  await t(page, 'tx-clear').click(); await t(page, 'tx-warehouse').selectOption({ index: 1 }); await expect(rows('profile-tx')).toHaveCount(2)
  await t(page, 'item-tab-buys').click(); await expect(rows('item-buys')).toHaveCount(1); await t(page, 'tx-search').fill(`qt-${n}`); await expect(rows('item-buys')).toHaveCount(1); await expect(t(page, 'tx-why')).toHaveText(`Supplier reference: QT-${n}`)
  await t(page, 'tx-date').selectOption('Last month'); await expect(t(page, 'item-buys')).toContainText('Nothing matches'); await snap('22-item-purchase-orders-none')
  await item(B); await t(page, 'item-tab-sales').click(); await t(page, 'tx-search').fill(`lpo-${n}`); await expect(rows('item-sales')).toHaveCount(1); await snap('23-item-sales-orders')
  await rows('item-sales').locator('.link').first().click(); await expect(dr(page).locator('h2')).toContainText(so1)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const who of ['layla', 'yousuf']) {
    await signIn(page, who); await item(who === 'layla' ? B : 'LED-12'); const ys = await dr(page).locator('.item-acts button').evaluateAll(b => b.map(x => Math.round(x.getBoundingClientRect().top))); expect(new Set(ys).size, 'the three tabs on one line').toBe(1)
    expect(await fits(page)).toBe(true); await snap(`24-item-phone-${who}`)
    const no = (await rows('profile-tx').first().locator('.link').innerText()).trim(); await t(page, 'tx-search').fill(no); expect(await rows('profile-tx').count()).toBeGreaterThan(0)
    if (await t(page, 'item-tab-sales').count()) { await t(page, 'item-tab-sales').click(); expect(await fits(page)).toBe(true); if (await t(page, 'tx-find').count()) await snap(`25-item-sales-phone-${who}`) }
  }
})

test('phone: search on its own line, dates and status side by side, nothing cut off; Arabic and dark too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'layla'); await open(page, 'customers', cust)
  const box = async (id: string) => (await t(page, id).boundingBox())!
  const s = await t(page, 'tx-find').locator('.list-search').boundingBox(), d = await box('tx-date'), st = await box('tx-status')
  expect(s!.y + s!.height).toBeLessThanOrEqual(d.y); expect(Math.abs(d.y - st.y)).toBeLessThan(2); expect(Math.abs(d.width - st.width)).toBeLessThan(2); expect(d.height).toBeGreaterThanOrEqual(44)
  await shot(page, '07-phone-customer')
  await t(page, 'tx-search').fill('copper')
  // the document number stays on one line, with what it was found by under it
  const no = (await docs(page).first().boundingBox())!, why = await box('tx-why'); expect(no.height).toBeLessThan(30); expect(why.y).toBeGreaterThanOrEqual(no.y + no.height - 2); await shot(page, '08-phone-found-by-item')
  await t(page, 'tx-clear').click(); await t(page, 'tx-date').selectOption('Custom'); await t(page, 'tx-from').fill(day(13)); await t(page, 'tx-to').fill(day(0))
  const f = await box('tx-from'), to = await box('tx-to'); expect(Math.abs(f.y - to.y)).toBeLessThan(2); expect(f.x + f.width).toBeLessThanOrEqual(to.x); expect(await fits(page)).toBe(true); await shot(page, '09-phone-own-dates')
  await page.setViewportSize({ width: 768, height: 1024 }); expect(await fits(page)).toBe(true); await shot(page, '10-tablet')
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)!); if (v && typeof v === 'object' && 'currentUser' in v) localStorage.setItem(k, JSON.stringify({ ...v, lang: 'ar', dark: true })) } catch { /* not settings */ } } })
  for (const [w, h, name] of [[1440, 900, '11-arabic-dark'], [390, 844, '12-arabic-dark-phone']] as const) { await page.setViewportSize({ width: w, height: h }); await open(page, 'customers', cust); await t(page, 'tx-date').selectOption('Custom'); expect(await fits(page)).toBe(true); await shot(page, name) }
})
