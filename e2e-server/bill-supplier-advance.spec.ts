import { test, expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { completeTax } from './party-helpers'

/* Client, 26 Dec: on New purchase bill › Match a purchase order the supplier is chosen first and only their orders are
   listed; an advance paid on the order is set off by itself, one on account is tagged on the bill; and the item page's
   stock figures add up (Available, On hand, Committed, Back order, In transit, On order), as on the client's sheet. */
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:4100', localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.reportsOpen', value: '1' }] }] } })
test.describe.configure({ mode: 'serial' })
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/bill-supplier-advance'
mkdirSync(SHOTS, { recursive: true })
const n = String(Date.now()).slice(-6), A = `Al Madar Supplies ${n} LLC`, B = `Blue Gulf Trading ${n} LLC`, PART = `PART-${n}`, SHEET = `SHEET-${n}`, SVC = `SVC-${n}`
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string, pw = PW) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(pw); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const t = (page: Page, id: string) => dr(page).getByTestId(id)
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const panel = async (page: Page, spec: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/home`); await expect(dr(page)).toBeVisible({ timeout: 20_000 }) }
const newBill = async (page: Page) => { await page.goto('/#/finance/bills'); await page.reload(); await page.getByTestId('bill-new').click(); await expect(dr(page).getByRole('tab', { name: 'Match a purchase order' })).toBeVisible(); await dr(page).getByRole('tab', { name: 'Match a purchase order' }).click(); await expect(t(page, 'bill-po-supplier')).toBeVisible() }
const shot = async (page: Page, name: string, whole = false) => {
  await page.locator('.toast').first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => undefined)
  const v = page.viewportSize()!
  if (whole) { const h = await dr(page).locator('.drawer-body').evaluate(e => e.scrollHeight); await page.setViewportSize({ width: v.width, height: Math.max(v.height, Math.min(2600, h + 260)) }) }
  await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }); if (whole) await page.setViewportSize(v)
}
const options = (page: Page) => t(page, 'bill-po').locator('option').allInnerTexts()
const left = async (page: Page, id: string) => Number((await get(page, '/supplier-advances')).find((a: Row) => a.id === id).left)
/** Submit the draft just saved. */
const submit = async (page: Page) => { await expect(page.getByTestId('pdraft-view')).toBeVisible(); await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0) }

let a: Row, b: Row, pa1: Row, pa2: Row, pb: Row, pShj: Row, own: Row, acc: Row, shjAdv: Row
const po = async (page: Page, supplierId: string, wh: string, qty: number, recv = qty) => {
  const o = await post(page, '/purchase-orders', { supplierId, wh, lines: [{ sku: 'MCB-32', qty, unitPrice: '25' }] }); await post(page, `/purchase-orders/${o.id}/confirm`, {})
  if (recv) await post(page, `/purchase-orders/${o.id}/receive`, { lines: [{ lineNo: 1, qty: recv }] })
  return (await get(page, `/purchase-orders/${o.id}`)) as Row
}
const pay = (page: Page, x: object) => post(page, '/supplier-advances', { bankAccount: '1110', recoveryPct: 100, ...x })

test('set up: two suppliers with received orders, an advance on an order, one on account, one in Sharjah', async ({ page }) => {
  await signIn(page, 'layla')
  const at = { phone: '+971 4 555 0180', city: 'Dubai', creditDays: 30 }
  a = await post(page, '/suppliers', { name: A, ...at }); b = await post(page, '/suppliers', { name: B, ...at })
  pa1 = await po(page, a.id, 'WH-DXB-MAIN', 40, 30); pa2 = await po(page, a.id, 'WH-DXB-MAIN', 10); pb = await po(page, b.id, 'WH-DXB-MAIN', 8); pShj = await po(page, a.id, 'WH-SHJ', 12)
  own = await pay(page, { partyId: a.id, orderId: pa1.id, amount: '400' }); acc = await pay(page, { partyId: a.id, branchId: 'BR-DXB', amount: '300' })
  shjAdv = await pay(page, { partyId: a.id, orderId: pShj.id, amount: '50' })
})

test('Owner: the supplier is chosen first and lists only their orders; none is listed before', async ({ page }) => {
  await signIn(page, 'layla'); await newBill(page)
  await expect(t(page, 'bill-po')).toBeDisabled(); expect((await options(page)).join()).toBe('Choose the supplier first'); await shot(page, '01-owner-new-bill-supplier-field')
  await t(page, 'bill-po-supplier').selectOption(a.id)
  const list = (await options(page)).join(); for (const p of [pa1, pa2, pShj]) expect(list).toContain(p.docNo); expect(list).not.toContain(pb.docNo)
  await expect(t(page, 'bill-po')).toHaveValue(''); await expect(t(page, 'pending-note-bill')).toContainText('3 orders'); await shot(page, '02-owner-only-this-suppliers-orders')
  // the only order of a supplier is filled in; another supplier clears it
  await t(page, 'bill-po-supplier').selectOption(b.id); await expect(t(page, 'bill-po')).toHaveValue(pb.id)
  await t(page, 'bill-po-supplier').selectOption(a.id); await expect(t(page, 'bill-po')).toHaveValue('')
  // owner 28 Dec: no supplier, no orders listed
  await t(page, 'bill-po-supplier').selectOption(''); await expect(t(page, 'bill-po')).toBeDisabled(); expect((await options(page)).join()).not.toContain(pb.docNo)
  // required, said before anything is saved
  await t(page, 'bill-po-supplier').selectOption(''); await t(page, 'bill-save').click(); await expect(page.locator('.toast').last()).toContainText('Supplier, Purchase order')
})

test('Owner: "+ New supplier" opens on top, comes back chosen, and nothing typed is lost; no order says so', async ({ page }) => {
  await signIn(page, 'layla'); await newBill(page); await t(page, 'bill-ref').fill(`KEEP-${n}`)
  await t(page, 'bill-po-supplier').selectOption('__new__'); await expect(page.locator('.drawer')).toHaveCount(2)
  await t(page, 'party-name').fill(`Fresh Supplier ${n} LLC`); await t(page, 'party-phone').fill('501234567'); await completeTax(dr(page)); await shot(page, '03-owner-new-supplier-popup')
  await t(page, 'party-save').click(); await expect(page.locator('.drawer')).toHaveCount(1)
  await expect(t(page, 'bill-po-supplier').locator('option:checked')).toHaveText(new RegExp(`Fresh Supplier ${n}`, 'i')); await expect(t(page, 'bill-ref')).toHaveValue(`KEEP-${n}`)
  await expect(dr(page)).toContainText('This supplier has no order with goods received and not yet billed.'); await shot(page, '04-owner-supplier-without-orders')
})

test("Finance: part of an order billed: its advance is set off by itself, kept on the draft, posted on Submit", async ({ page }) => {
  await signIn(page, 'arjun'); await newBill(page); await t(page, 'bill-ref').fill(`AM-1-${n}`)
  await t(page, 'bill-po-supplier').selectOption(a.id); await t(page, 'bill-po').selectOption(pa1.id)
  await t(page, 'bill-po-qty-MCB-32').fill('12') // 300 + 15 VAT
  await expect(t(page, `bill-adv-use-${own.docNo}`)).toHaveValue('315.00'); await expect(t(page, 'bill-advances')).toContainText('Set off automatically')
  await expect(t(page, `bill-adv-use-${acc.docNo}`)).toHaveValue(''); await expect(t(page, 'bill-advances')).not.toContainText(shjAdv.docNo)
  await expect(t(page, 'bill-adv-topay')).toContainText('0.00'); await shot(page, '05-finance-order-advance-automatic', true)
  await t(page, 'bill-save').click(); await expect(page.getByTestId('pdraft-view')).toBeVisible(); expect(await left(page, own.id)).toBe(400) // a draft moves nothing
  await submit(page); await expect(t(page, 'bill-advances-used')).toContainText('315.00'); await expect(t(page, 'bill-pay')).toHaveCount(0)
  expect(await left(page, own.id)).toBe(85); await shot(page, '06-finance-bill-shows-advance-set-off', true)
  await t(page, `bill-advance-${own.docNo}`).click(); await expect(dr(page)).toContainText(own.docNo); await shot(page, '07-finance-advance-opened-from-bill')
})

test('Finance: an advance on account is tagged on the bill; too much is refused; the draft keeps it; the balance is paid', async ({ page }) => {
  await signIn(page, 'arjun'); await newBill(page); await t(page, 'bill-ref').fill(`AM-2-${n}`)
  await t(page, 'bill-po-supplier').selectOption(a.id); await t(page, 'bill-po').selectOption(pa1.id); await expect(t(page, 'bill-po-qty-MCB-32')).toHaveValue('18') // 450 + 22.50
  await expect(t(page, `bill-adv-use-${own.docNo}`)).toHaveValue('85.00')
  await t(page, `bill-adv-use-${acc.docNo}`).fill('300.01'); await expect(t(page, 'bill-adv-error')).toContainText('less left'); await t(page, 'bill-save').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0); await shot(page, '08-finance-more-than-left-refused', true)
  await t(page, `bill-adv-use-${acc.docNo}`).fill('200'); await expect(t(page, 'bill-adv-used')).toContainText('285.00'); await expect(t(page, 'bill-adv-topay')).toContainText('187.50'); await shot(page, '09-finance-on-account-advance-tagged', true)
  await t(page, 'bill-save').click(); await expect(page.getByTestId('pdraft-view')).toBeVisible()
  await page.getByTestId('pdraft-edit').click(); await expect(t(page, `bill-adv-use-${acc.docNo}`)).toHaveValue('200'); await expect(t(page, 'bill-po-supplier')).toHaveValue(a.id); await t(page, 'bill-save').click()
  await submit(page); await expect(t(page, 'bill-advances-used').locator('.wh-row')).toHaveCount(2); await expect(t(page, 'bill-advances-used')).toContainText('On account'); await shot(page, '10-finance-bill-both-advances', true)
  expect([await left(page, own.id), await left(page, acc.id)]).toEqual([0, 100])
  // the rest is paid, then the button is gone
  await t(page, 'bill-pay').click(); await expect(t(page, 'pay-amount')).toHaveValue('187.50'); const od = t(page, 'pay-overdraft-ok'); if (await od.count()) await od.check(); await t(page, 'pay-save').click(); await submit(page)
  const bill = (await get(page, '/purchase-bills')).find((x: Row) => x.supplierInvoiceNo === `AM-2-${n}`); await panel(page, { kind: 'bill', id: bill.id }); await expect(t(page, 'bill-advances-used')).toBeVisible(); await expect(t(page, 'bill-pay')).toHaveCount(0); await shot(page, '11-finance-bill-settled')
})

test('Finance: several orders on one bill, an expense and a bill for items without an order show the advances too', async ({ page }) => {
  await signIn(page, 'layla'); const p3 = await po(page, a.id, 'WH-DXB-MAIN', 4)
  await signIn(page, 'arjun'); const own2 = await pay(page, { partyId: a.id, orderId: pa2.id, amount: '60' })
  await newBill(page); await t(page, 'bill-po-supplier').selectOption(a.id); await t(page, 'pending-bill').click(); await expect(t(page, 'bill-multi-supplier')).toHaveValue(a.id); await t(page, 'bill-multi-ref').fill(`AM-3-${n}`)
  for (const p of [pa2, p3]) await t(page, `bill-multi-pick-${p.docNo}`).check()
  await expect(t(page, `bill-adv-use-${own2.docNo}`)).toHaveValue('60.00'); await expect(t(page, 'bill-adv-topay')).toContainText('307.50'); await shot(page, '12-finance-several-orders-advances', true) // 350 + 17.50
  await t(page, 'bill-multi-save').click(); await submit(page); await expect(t(page, 'bill-advances-used')).toContainText('60.00')
  await page.goto('/#/finance/bills'); await page.reload(); await page.getByTestId('bill-new').click()
  await dr(page).getByRole('tab', { name: 'Expense (no PO)' }).click(); await t(page, 'bill-supplier').selectOption(a.id); await t(page, 'bill-ref').fill(`AM-4-${n}`); await t(page, 'bill-net').fill('200')
  await t(page, `bill-adv-use-${acc.docNo}`).fill('40'); await expect(t(page, 'bill-adv-topay')).toContainText('170.00'); await shot(page, '13-finance-expense-bill-advance', true)
  await dr(page).getByRole('tab', { name: 'Items (no PO)' }).click(); await expect(t(page, 'bill-items-supplier')).toHaveValue(a.id); await expect(t(page, 'bill-advances')).toBeVisible(); await shot(page, '14-finance-items-bill-advance', true)
  await dr(page).getByRole('tab', { name: 'Expense (no PO)' }).click(); await t(page, 'bill-save').click(); await submit(page); expect(await left(page, acc.id)).toBe(60)
})

test('A bill clerk who may enter bills but not post in Finance sees the advances and cannot change them', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/roles/billclerk', { name: 'Bill clerk', perms: { finance: ['view', 'create'], procurement: ['view'], inventory: ['view'], crm: ['view'] } }, 'put')
  const start = 'Temp-pass-2026', pw = 'Karama-Bills-2026', email = `clerk${n}@marwacoast.example`
  await post(page, '/users', { email, name: 'Bill Clerk', roleId: 'billclerk', branches: ['BR-SHJ'], password: start })
  await page.context().clearCookies(); await page.request.post('/api/auth/login', { data: { email, password: start } }); await page.request.post('/api/auth/change-password', { data: { current: start, next: pw } })
  await signIn(page, `clerk${n}`, pw); await newBill(page); await t(page, 'bill-po-supplier').selectOption(a.id)
  await expect(t(page, 'bill-po')).toHaveValue(pShj.id); expect((await options(page)).join()).not.toContain(pa1.docNo) // Sharjah's only
  await expect(t(page, `bill-adv-use-${shjAdv.docNo}`)).toBeDisabled(); await expect(t(page, `bill-adv-use-${shjAdv.docNo}`)).toHaveValue('50.00'); await expect(t(page, 'bill-adv-readonly')).toBeVisible()
  await shot(page, '15-clerk-sharjah-read-only-advances', true)
})

test('Warehouse and sales: no New bill button', async ({ page }) => {
  for (const [who, i] of [['yousuf', 16], ['aisha', 17]] as const) { await signIn(page, who); await page.goto('/#/finance/bills'); await page.waitForTimeout(800); await expect(page.getByTestId('bill-new').and(page.locator(':enabled'))).toHaveCount(0); await page.screenshot({ path: `${SHOTS}/${i}-${who}-no-new-bill.png` }) }
})

test('Stock figures: PART1 and the sheet: committed is all that is sold, back order the part stock does not cover, at every location', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [sku, name] of [[PART, 'Part one'], [SHEET, 'Sheet example']]) await post(page, '/items', { sku, name: `${name} ${n}`, uom: 'PCS', category: 'Lighting', stdCost: '20', salePrice: '55', reorderLevel: '5' })
  await post(page, '/items', { sku: SVC, name: `Fitting ${n}`, uom: 'PCS', kind: 'service', salePrice: '150' })
  const buy = async (sku: string, wh: string, qty: number, recv: number) => { const o = await post(page, '/purchase-orders', { supplierId: b.id, wh, lines: [{ sku, qty, unitPrice: '20' }] }); await post(page, `/purchase-orders/${o.id}/confirm`, {}); if (recv) await post(page, `/purchase-orders/${o.id}/receive`, { lines: [{ lineNo: 1, qty: recv }] }) }
  await buy(PART, 'WH-DXB-MAIN', 10, 10); await buy(PART, 'WH-SHJ', 20, 20)
  const sell = async (sku: string, wh: string, qty: number) => { const o = await post(page, '/sales-orders', { customerId: 'c2', wh, lines: [{ sku, qty, unitPrice: '50' }, { sku: SVC, qty: 1, unitPrice: '150' }] }); await post(page, `/sales-orders/${o.id}/confirm`, {}) }
  await sell(PART, 'WH-DXB-MAIN', 30); await sell(SHEET, 'WH-DXB-MAIN', 5)
  const cells = async (wh: string) => Promise.all(['available', 'onhand', 'committed', 'backorder', 'transit', 'onorder'].map(k => t(page, `${k}-${wh}`).innerText()))
  const head = async () => Promise.all(['available', 'onhand', 'reserved', 'backorder', 'transit', 'onorder'].map(async k => Number.parseFloat(await t(page, `item-head-${k}`).innerText())))
  await panel(page, { kind: 'item', sku: PART }); await expect(t(page, 'item-head-backorder')).toHaveText('0 PCS')
  expect(await head()).toEqual([0, 30, 30, 0, 0, 0]); expect(await cells('WH-DXB-MAIN')).toEqual(['0', '10', '30', '20', '—', '—']); expect(await cells('WH-SHJ')).toEqual(['20', '20', '—', '—', '—', '—'])
  expect((await t(page, 'item-stock-total').innerText()).trim().split(/\s+/)).toEqual(['Total', '0', '30', '30', '0', '0', '0']); await expect(t(page, 'item-stock-netted')).toContainText('20 PCS still needs a transfer'); await shot(page, '18-owner-part1-stock-by-location', true)
  await panel(page, { kind: 'item', sku: SHEET }); await expect(t(page, 'item-head-backorder')).toHaveText('5 PCS'); expect(await head()).toEqual([0, 0, 5, 5, 0, 0]); await shot(page, '19-owner-sheet-example-back-order-5', true)
  // goods on the way: on order, then on a transfer from Sharjah
  await buy(SHEET, 'WH-DXB-MAIN', 7, 3); await panel(page, { kind: 'item', sku: SHEET }); await expect(t(page, 'item-head-onorder')).toHaveText('4 PCS'); expect(await head()).toEqual([0, 3, 5, 2, 0, 4]); await shot(page, '20-owner-part-received-on-order', true)
  const trf = await post(page, '/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: PART, qty: 6 }] })
  await page.request.post(`/api/transfers/${trf.id}/submit`, { data: {} }); await page.request.post(`/api/transfers/${trf.id}/approve`, { data: {} }); await post(page, `/transfers/${trf.id}/dispatch`, {})
  await panel(page, { kind: 'item', sku: PART }); await expect(t(page, 'item-head-transit')).toHaveText('6 PCS'); expect(await head()).toEqual([0, 24, 30, 6, 6, 0]); expect(await cells('WH-DXB-MAIN')).toEqual(['0', '10', '30', '20', '6', '—']); await shot(page, '21-owner-transfer-in-transit', true)
  // the matrix says the same
  await page.goto('/#/inventory/stock'); await expect(page.getByTestId(`stock-cell-${PART}-WH-DXB-MAIN`)).toContainText('short by 20', { timeout: 15_000 }); await expect(page.getByTestId(`stock-total-short-${PART}`)).toContainText('short by 6')
  expect(await page.getByTestId(`stock-cell-${PART}-WH-DXB-MAIN`).getAttribute('title')).toBe('On hand 10, committed 30, available 0, back order 20'); await page.getByTestId(`stock-cell-${PART}-WH-DXB-MAIN`).scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/21b-owner-stock-by-location-screen.png` })
})

test('Stock figures for the warehouse (Sharjah) and sales (Dubai, Abu Dhabi): the same figures for their locations', async ({ page }) => {
  await signIn(page, 'yousuf'); await panel(page, { kind: 'item', sku: PART }); await expect(t(page, 'item-head-onhand')).toHaveText('14 PCS'); await expect(t(page, 'item-head-available')).toHaveText('14 PCS'); await expect(t(page, 'onhand-WH-DXB-MAIN')).toHaveCount(0); await shot(page, '22-warehouse-sharjah-part1', true)
  await signIn(page, 'aisha'); await panel(page, { kind: 'item', sku: PART }); await expect(t(page, 'item-head-backorder')).toHaveText('20 PCS'); await expect(t(page, 'item-head-reserved')).toHaveText('30 PCS'); await expect(t(page, 'item-head-available')).toHaveText('0 PCS'); await shot(page, '23-sales-dubai-part1', true)
})

test('Phone: every warehouse shows its six figures and nothing is off the screen', async ({ page }) => {
  await signIn(page, 'layla'); await page.setViewportSize({ width: 390, height: 844 }); await panel(page, { kind: 'item', sku: PART })
  const table = t(page, 'item-stock-table'); await expect(table).toBeVisible()
  const off = await table.evaluate(e => { const r = e.parentElement!.getBoundingClientRect(); return [...e.querySelectorAll('td')].filter(c => { const b = c.getBoundingClientRect(); return b.width > 0 && (b.right > r.right + 1 || b.left < r.left - 1) }).length })
  expect(off).toBe(0)
  await t(page, 'backorder-WH-DXB-MAIN').scrollIntoViewIfNeeded(); await expect(t(page, 'backorder-WH-DXB-MAIN')).toBeInViewport(); await shot(page, '24-owner-phone-stock-by-location')
})
