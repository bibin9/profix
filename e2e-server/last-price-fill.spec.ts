import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { KEEPER, KPW, drawer, get, go, list, makeKeeper, post, shot, signIn, toast, today, type Row } from './acceptance-helpers'

/* 27 Dec (client): "choose a customer and the price that customer was last sold at fills in by itself; if they want they can
   edit it. The same on a purchase: the price last bought at from that same supplier."
   Every form that starts from a price is opened as the role that uses it, on a computer and a phone. */
test.use({ storageState: { cookies: [], origins: [] }, actionTimeout: 10_000 })
// the run's own number, the same in every worker, so one failing test does not stop the rest
const n = String(process.ppid), A = `LP${n}`, SVC = `LS${n}`, CTN = `LC${n}`
const PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const amt = (page: Page, sku = A) => drawer(page).getByTestId(`amt-${sku}`).last()
const tag = (page: Page, sku = A) => drawer(page).getByTestId(`lp-tag-${sku}`)
const add = (page: Page, sku = A) => addItem(drawer(page), sku)
const pick = async (page: Page, id: string, value: string) => { await page.getByTestId(id).selectOption(value) }
/** The filled-in price and its tag; on a phone also that nothing is cut off or hidden. */
const at = async (page: Page, price: string, sku = A) => { await expect(amt(page, sku)).toHaveValue(price); await expect(tag(page, sku)).toBeVisible() }
const notLast = async (page: Page, price: string, sku = A) => { await expect(amt(page, sku)).toHaveValue(price); await expect(tag(page, sku)).toHaveCount(0) }
const fits = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  const t = (await tag(page).boundingBox())!, cell = (await amt(page).boundingBox())!
  expect(t.x).toBeGreaterThanOrEqual(0); expect(t.x + t.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(t.y).toBeGreaterThanOrEqual(cell.y + cell.height - 1) // under the price, not over it
}
const phoneShot = async (page: Page, name: string) => {
  await page.setViewportSize(PHONE); await amt(page).scrollIntoViewIfNeeded(); await fits(page); await shot(page, `${name}-phone`); await page.setViewportSize(DESK)
}
const supplier = async (page: Page, name: string) => (await list(page, '/suppliers')).find(x => x.name === name)!.id as string
const close = async (page: Page) => { for (let k = 0; k < 6 && await page.locator('.drawer').count(); k++) { await page.keyboard.press('Escape'); const y = page.getByRole('button', { name: /Discard|Leave|Close without/ }); if (await y.count()) await y.first().click() } }

test.beforeEach(async ({ page }) => { forgetBranches(); await page.setViewportSize(DESK) })

test('setup (owner): items, two customers\' past sales, two suppliers\' past purchases', async ({ page, browser }) => {
  await makeKeeper(browser)
  await signIn(page, 'layla')
  const stock = { qty: '900', unitCost: '9', stores: [{ wh: 'WH-DXB-MAIN', qty: '500' }, { wh: 'WH-SHJ', qty: '400' }] }
  await post(page, '/items', { sku: A, name: `Copper Lug ${n}`, uom: 'PCS', salePrice: '20', stdCost: '9', units: [{ uom: 'BOX', factor: '10' }], openingStock: stock })
  await post(page, '/items', { sku: CTN, name: `Cable Tie ${n}`, uom: 'PCS', salePrice: '5', stdCost: '2', units: [{ uom: 'BOX', factor: '10', price: '45' }], openingStock: { ...stock, unitCost: '2' } })
  await post(page, '/items', { sku: SVC, name: `Site Visit ${n}`, uom: 'PCS', kind: 'service', salePrice: '90', stdCost: '40' })
  const inv = (customerId: string, wh: string, lines: object[], more: object = {}) => post(page, '/sales-invoices', { customerId, wh, lines, ...more })
  await inv('c1', 'WH-DXB-MAIN', [{ sku: A, qty: '5', unitPrice: '18' }])
  // 17.50 less 10% is what they paid: 15.75
  await inv('c1', 'WH-DXB-MAIN', [{ sku: A, qty: '2', unitPrice: '17.50', discountPct: '10' }, { sku: SVC, qty: '1', unitPrice: '75' }, { sku: CTN, qty: '20', uom: 'BOX', unitPrice: '4.20' }])
  await inv('c2', 'WH-DXB-MAIN', [{ sku: A, qty: '1', unitPrice: '16.25' }])
  await inv('c4', 'WH-SHJ', [{ sku: A, qty: '1', unitPrice: '14' }])
  const po = async (supplierId: string, wh: string, unitPrice: string, more: object = {}) => { const o = await post(page, '/purchase-orders', { supplierId, wh, lines: [{ sku: A, qty: '10', unitPrice }], ...more }); await post(page, `/purchase-orders/${o.id}/confirm`); return o }
  await po('s3', 'WH-DXB-MAIN', '7.10'); await po('s2', 'WH-DXB-MAIN', '6.60'); await po('s1', 'WH-SHJ', '6.05')
  await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: A, qty: '1', unitPrice: '1.11' }] }) // a draft: not a purchase yet
  const usd = await post(page, '/suppliers', { name: `Osaka Tools ${n}`, currency: 'USD', vatTreatment: 'overseas', country: 'JP' })
  await po(usd.id, 'WH-DXB-MAIN', '2.00', { fx: { currency: 'USD', rate: '3.60', pricesIn: 'currency' } })
  await post(page, '/suppliers', { name: `New Trader ${n}`, phone: '+971 6 555 0102', city: 'Dubai' })
})

test('Sales staff, quotation: the last price of the customer chosen; another customer\'s when changed; a typed price stays; the draft keeps it', async ({ page }) => {
  await signIn(page, 'aisha')
  await go(page, '/#/sales/quotations'); await page.getByTestId('quote-new').click()
  await add(page); await notLast(page, '20')                // no customer yet: the item's own price
  await pick(page, 'qn-customer', 'c1'); await at(page, '15.75'); await expect(drawer(page).getByTestId(`disc-${A}`)).toHaveValue('')
  await add(page, SVC); await at(page, '75', SVC)          // a service too
  await shot(page, '01-quotation-last-price'); await phoneShot(page, '01-quotation-last-price')
  await pick(page, 'qn-customer', 'c2'); await at(page, '16.25'); await notLast(page, '90', SVC)
  await pick(page, 'qn-customer', 'c5'); await notLast(page, '20') // never sold to them
  await pick(page, 'qn-customer', 'c1'); await at(page, '15.75')
  await amt(page).fill('15'); await expect(tag(page)).toHaveCount(0)
  await shot(page, '02-quotation-price-edited')
  await pick(page, 'qn-customer', 'c2'); await expect(amt(page)).toHaveValue('15') // typed: stays
  await page.getByTestId('qn-save').click(); await expect(toast(page)).toContainText(/draft/i)
  const no = /QT-[\w-]+\d/.exec(await toast(page).innerText())![0], q = (await list(page, '/quotations')).find(x => x.docNo === no)!
  expect(Number((await get(page, `/quotations/${q.id}`)).lines[0].unitPrice)).toBe(15)
  await close(page); await go(page, '/#/sales/quotations')
  await page.getByRole('row', { name: new RegExp(q.docNo) }).first().click()
  await page.getByTestId('quote-edit').click(); await expect(amt(page)).toHaveValue('15') // opened again: as saved
})

test('Sales staff, enquiry and deal: the last price too', async ({ page }) => {
  await signIn(page, 'aisha')
  await go(page, '/#/sales/enquiries'); await page.getByTestId('enq-new').click()
  await pick(page, 'enq-customer', 'c1'); await add(page); await at(page, '15.75'); await shot(page, '03-enquiry'); await phoneShot(page, '03-enquiry')
  await close(page)
  await go(page, '/#/crm/pipeline'); await page.getByTestId('new-deal').click()
  await pick(page, 'deal-customer', 'c1'); await add(page); await at(page, '15.75'); await shot(page, '04-deal'); await phoneShot(page, '04-deal')
})

test('Sales staff, sales order: last price, saved as a draft and submitted at that price', async ({ page }) => {
  await signIn(page, 'aisha')
  await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New sales order|New order/ }).first().click()
  await pick(page, 'so-customer', 'c1'); await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN'); await add(page); await at(page, '15.75')
  await expect(page.getByTestId(`last-rate-flag-${A}`)).toContainText('15.75') // the flag and the price agree
  await add(page, CTN)
  await shot(page, '05-sales-order'); await phoneShot(page, '05-sales-order')
  await page.getByTestId('so-save').click(); await expect(toast(page)).toContainText(/draft/i)
  const o = (await list(page, '/sales-orders')).find(x => x.customerId === 'c1' && x.status === 'draft')!
  await close(page); await go(page, '/#/sales/orders')
  await page.getByRole('row', { name: new RegExp(o.docNo) }).first().click()
  await page.getByTestId('so-submit').click()
  await expect.poll(async () => (await get(page, `/sales-orders/${o.id}`)).status).not.toBe('draft')
  expect(Number((await get(page, `/sales-orders/${o.id}`)).lines.find((l: Row) => l.sku === A).unitPrice)).toBe(15.75)
})

test('Sales staff, direct invoice: last price by unit; an agreed customer price comes first; a standing discount is not taken twice', async ({ page }) => {
  await signIn(page, 'aisha')
  await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click()
  await pick(page, 'so-customer', 'c1'); await add(page); await at(page, '15.75')
  await add(page, CTN); await drawer(page).getByTestId(`uom-${CTN}`).selectOption('BOX'); await at(page, '42', CTN) // the box they bought at 42
  await drawer(page).getByTestId(`uom-${CTN}`).selectOption('PCS'); await notLast(page, '5', CTN)                 // pieces have their own price
  await drawer(page).getByTestId(`uom-${A}`).selectOption('BOX'); await at(page, '157.5')
  await shot(page, '06-invoice-units'); await phoneShot(page, '06-invoice-units')
  await close(page)
  // the owner agrees a price with c1 for a period: that one fills in, not the last price
  await signIn(page, 'layla')
  const cp = await post(page, '/customer-prices', { customerId: 'c1', sku: A, price: '13.33', validFrom: today() })
  const c2 = await get(page, '/customers/c2'); const r = await page.request.put('/api/customers/c2', { data: { ...c2, defaultDiscount: '5' } }); expect(r.ok(), await r.text()).toBe(true)
  await signIn(page, 'aisha')
  await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click()
  await pick(page, 'so-customer', 'c1'); await add(page); await expect(amt(page)).toHaveValue('13.33'); await expect(page.getByTestId(`cp-tag-${A}`)).toBeVisible(); await expect(tag(page)).toHaveCount(0)
  await shot(page, '07-invoice-agreed-price-first')
  await pick(page, 'so-customer', 'c2'); await at(page, '16.25'); await expect(drawer(page).getByTestId(`disc-${A}`)).toHaveValue('')
  await add(page, SVC); await expect(drawer(page).getByTestId(`disc-${SVC}`)).toHaveValue('5') // never sold to them: standard price less 5%
  await shot(page, '08-invoice-standing-discount')
  await signIn(page, 'layla'); await post(page, `/customer-prices/${cp.id}/end`, { version: cp.version ?? 1 })
})

test('Storekeepers: delivery note and goods receipt without an order; Sharjah sees only Sharjah\'s last price', async ({ page }) => {
  await signIn(page, KEEPER, KPW)
  await go(page, '/#/procurement/receipts'); await page.getByTestId('grn-new').click()
  if (await page.getByTestId('pick-without-btn').count()) await page.getByTestId('pick-without-btn').click()
  await pick(page, 'grn-supplier', 's3'); await add(page); await at(page, '7.1'); await shot(page, '09-goods-receipt'); await phoneShot(page, '09-goods-receipt')
  await pick(page, 'grn-supplier', 's2'); await at(page, '6.6')
  await close(page)
  await signIn(page, 'yousuf')
  await go(page, '/#/procurement/receipts'); await page.getByTestId('grn-new').click()
  if (await page.getByTestId('pick-without-btn').count()) await page.getByTestId('pick-without-btn').click()
  await pick(page, 'grn-supplier', 's3'); await add(page); await expect(tag(page)).toHaveCount(0); await expect(amt(page)).not.toHaveValue('7.1') // bought in Dubai: not theirs to see
  await pick(page, 'grn-supplier', 's1'); await at(page, '6.05'); await shot(page, '10-goods-receipt-sharjah')
  await close(page)
  await go(page, '/#/sales/orders')
  if (await page.getByTestId('dn-new').count()) {
    await page.getByTestId('dn-new').click(); await pick(page, 'dn-customer', 'c4'); await add(page); await at(page, '14'); await shot(page, '11-delivery-note'); await phoneShot(page, '11-delivery-note')
  }
})

test('Finance, purchase order: the last price of the supplier chosen; changed with the supplier; a typed price stays; Save then the draft keeps it', async ({ page }) => {
  await signIn(page, 'arjun')
  await go(page, '/#/procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await add(page); const std = await amt(page).inputValue()
  await pick(page, 'po-supplier', 's3'); await at(page, '7.1')        // the draft at 1.11 does not count
  await add(page, CTN); await notLast(page, '2', CTN)
  await shot(page, '12-purchase-order'); await phoneShot(page, '12-purchase-order')
  await pick(page, 'po-supplier', 's2'); await at(page, '6.6')
  await pick(page, 'po-supplier', (await supplier(page, `New Trader ${n}`))); await notLast(page, std) // never bought from them
  await pick(page, 'po-supplier', 's3'); await at(page, '7.1')
  await amt(page).fill('6.9'); await pick(page, 'po-supplier', 's2'); await expect(amt(page)).toHaveValue('6.9')
  await shot(page, '13-purchase-order-price-edited')
  await page.getByTestId('po-issue').click()
  await page.getByTestId('buy-confirm-issue').click() // more of it is on order already
  await expect(toast(page)).toContainText(/draft/i)
  const o = (await list(page, '/purchase-orders')).find(x => x.supplierId === 's2' && x.status === 'draft')!
  expect((await get(page, `/purchase-orders/${o.id}`)).lines.map((l: Row) => [l.sku, Number(l.unitPrice)])).toEqual([[A, 6.9], [CTN, 2]])
  await close(page); await go(page, '/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(o.docNo) }).first().click()
  await page.getByTestId('po-amend').click(); await expect(amt(page)).toHaveValue('6.9')
})

test('Finance, foreign supplier: the same figure in their currency', async ({ page }) => {
  await signIn(page, 'arjun')
  await go(page, '/#/procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await pick(page, 'po-supplier', await supplier(page, `Osaka Tools ${n}`)); await add(page); await at(page, '2'); await shot(page, '14-purchase-order-usd')
})

test('Finance, bill with items: the last price; a new bill at another price becomes the last one', async ({ page }) => {
  await signIn(page, 'arjun')
  const bill = async () => { await go(page, '/#/finance/bills'); await page.getByTestId('bill-new').click(); await page.getByTestId('bill-mode-items').or(page.getByRole('tab', { name: 'Items (no PO)' })).first().click() }
  await bill(); await pick(page, 'bill-items-supplier', 's3'); await add(page); await at(page, '7.1')
  await shot(page, '15-bill'); await phoneShot(page, '15-bill')
  await close(page)
  await signIn(page, 'layla'); await post(page, '/goods-receipts', { supplierId: 's3', wh: 'WH-DXB-MAIN', deliveryNote: `N-${n}`, lines: [{ sku: A, qty: '3', unitCost: '7.45' }] }); await signIn(page, 'arjun')
  await bill(); await pick(page, 'bill-items-supplier', 's3'); await add(page); await at(page, '7.45')
})

test('Owner: returns without a document start at the last price too', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [url, id, party, price, name] of [['/#/procurement/returns', 'prn-new', 's2', '6.6', '16-purchase-return'], ['/#/sales/returns', 'srn-new', 'c1', '15.75', '17-sales-return']] as const) {
    await go(page, url); await page.getByTestId(id).click(); if (await page.getByTestId('pick-without-btn').count()) await page.getByTestId('pick-without-btn').click()
    await pick(page, 'ret-party', party); await add(page); await at(page, price); await shot(page, name); await phoneShot(page, name); await close(page)
  }
})
