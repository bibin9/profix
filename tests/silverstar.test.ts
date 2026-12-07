import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, balance } from '../src/lib/engine'
import { journalFor, trialBalance, billBalance, createExpenseBill } from '../src/lib/accounting'
import { COUNTRY_PACKS, setCountry, endOfService } from '../src/lib/country'
import { addEntity, interCompanyCharge, entityPack, inLocal } from '../src/lib/group'
import { addSamplePaper, fromSheets, paperFacts, pricePerSheet, pricesFrom, setPaper, sheetKg, toSheets } from '../src/lib/paper'
import { parseQty } from '../src/lib/units'
import { cancelLc, docsReceived, lcs, lcSummary, openLc, repayTr, settleLc, trInterest, trs, LC_ACC } from '../src/lib/lc'
import { connectShop, drift, fetchOrders, importOrder, pushProducts, shopOf, syncStock } from '../src/lib/woo'
import { addDays, today } from '../src/lib/util'

const T = today()
const tb = (d: ReturnType<typeof seedData>) => { const idx = buildIndex(d); const r = trialBalance(idx, journalFor(idx), addDays(T, 400)); return r.rows.reduce((s, x) => s + x.debit - x.credit, 0) }
const acct = (d: ReturnType<typeof seedData>, code: string) => { const idx = buildIndex(d); return journalFor(idx).flatMap(e => e.lines).filter(l => l.account === code).reduce((s, l) => s + l.debit - l.credit, 0) }

test('Qatar pack: QAR, no VAT, 10-digit TIN, three weeks a year gratuity', () => {
  const qa = COUNTRY_PACKS.find(p => p.id === 'qa')!
  assert.equal(qa.currency, 'QAR')
  assert.equal(qa.tax.rate, 0)
  assert.ok(qa.tax.idPattern.test('5012345678') && !qa.tax.idPattern.test('100458270400003'))
  assert.equal(endOfService(10000, 0.5, qa).amount, 0)
  assert.equal(endOfService(9000, 2, qa).amount, Math.round(2 * 21 * 9000 / 30 * 100) / 100)
  const d = seedData()
  setCountry(d, 'qa')
  assert.equal(d.company.currency, 'QAR')
  assert.equal(d.company.vatRate, 0)
  setCountry(d, 'ae')
})

test('Qatar group company: own TIN and currency, cross-border charges carry no VAT, books still balance', () => {
  const d = seedData()
  assert.throws(() => addEntity(d, { name: 'Doha', legalName: 'X', trn: '100458270400099', branches: [], country: 'qa' }, 'u1'), /TIN/)
  const qa = addEntity(d, { name: 'Silver Star Qatar', legalName: 'Silver Star Trading WLL', trn: '5012345678', branches: [], country: 'qa' }, 'u1')
  assert.equal(entityPack(qa).currency, 'QAR')
  const head = d.entities!.find(e => e.head)!
  const ic = interCompanyCharge(d, { fromId: head.id, toId: qa.id, net: 10000, memo: 'Management fee' }, 'u1')
  const inv = d.invoices.find(i => i.id === ic.invoiceId)!, bill = d.bills.find(b => b.id === ic.billId)!
  assert.equal(inv.vat, 0); assert.equal(inv.total, 10000)
  assert.equal(bill.vat, 0); assert.equal(bill.total, 10000); assert.equal(bill.rcm, undefined)
  // a Qatar company charging a UAE one: no VAT on its invoice; the UAE side accounts for reverse charge
  const back = interCompanyCharge(d, { fromId: qa.id, toId: head.id, net: 2000, memo: 'Warehouse recharge' }, 'u1')
  assert.equal(d.invoices.find(i => i.id === back.invoiceId)!.vat, 0)
  assert.equal(d.bills.find(b => b.id === back.billId)!.rcm, 'services')
  // two UAE companies still charge 5%
  const auh = d.entities!.find(e => e.id === 'ent-auh')!
  const local = interCompanyCharge(d, { fromId: head.id, toId: auh.id, net: 1000, memo: 'IT' }, 'u1')
  assert.equal(d.invoices.find(i => i.id === local.invoiceId)!.vat, 50)
  const l = inLocal(d, qa, 10089)
  assert.equal(l.currency, 'QAR'); assert.ok(Math.abs(l.amount - 10000) < 1)
  assert.ok(Math.abs(tb(d)) < 0.05)
})

test('paper: sheet weight by GSM and size, and every unit converts', () => {
  const art = { gsm: 300, widthCm: 70, lengthCm: 100, sheetsPerReam: 100, reamsPerPallet: 40 }
  assert.equal(sheetKg(art), 0.21)
  const f = paperFacts(art)
  assert.equal(f.reamKg, 21); assert.equal(f.palletKg, 840); assert.equal(f.sheetsPerTonne, 4762)
  assert.equal(toSheets(art, 1, 'MT'), 4762)
  assert.equal(toSheets(art, 2, 'PLT'), 8000)
  assert.deepEqual(fromSheets(art, 4000), { sheets: 4000, reams: 40, kg: 840, tonnes: 0.84, pallets: 1 })
  const a4 = { gsm: 80, widthCm: 21, lengthCm: 29.7, sheetsPerReam: 500 }
  assert.equal(paperFacts(a4).reamKg, 2.495)
  // AED 3,200 a tonne of art board is about AED 0.67 a sheet and AED 67.20 a ream
  const ps = pricePerSheet(art, 3200, 'MT')
  assert.equal(pricesFrom(art, ps).ream, 67.2)
  assert.equal(pricesFrom(art, ps).tonne, 3200)
})

test('paper items: reams and pallets become packs, and "250 kg" on a line turns into sheets', () => {
  const d = seedData()
  const added = addSamplePaper(d, 'u1')
  assert.equal(added.length, 4)
  const it = d.items.find(i => i.sku === 'PAP-ART300')!
  assert.equal(it.uom, 'SHT')
  assert.deepEqual(it.uoms?.map(u => [u.uom, u.factor]), [['REAM', 100], ['PLT', 4000]])
  assert.equal(it.sellUom, 'REAM')
  assert.equal(parseQty(it, '2 ream'), 200)
  assert.equal(parseQty(it, '210 kg'), 1000)
  assert.equal(parseQty(it, '1 plt 5 ream'), 4500)
  assert.equal(parseQty(it, '0.21 MT'), 1000)
  assert.throws(() => parseQty(d.items.find(i => i.sku === 'LED-12')!, '5 kg'), /not kept in KG/)
  assert.ok(balance(d, 'PAP-ART300', d.warehouses[0].id) > 0)
  assert.throws(() => addSamplePaper(d, 'u1'), /already/)
  assert.throws(() => setPaper(d, 'PAP-A4-80', { gsm: 5, widthCm: 21, lengthCm: 29.7, sheetsPerReam: 500 }, 'u1'), /GSM/)
  assert.ok(Math.abs(tb(d)) < 0.05)
})

test('letters of credit: margin and charges on opening, settled by trust receipt, repaid with interest; books balance', () => {
  const d = seedData()
  // the sample has one open LC and one trust receipt
  assert.equal(lcs(d).length, 2)
  assert.equal(trs(d).length, 1)
  assert.ok(Math.abs(tb(d)) < 0.05)
  const marginBefore = acct(d, LC_ACC.margin)
  const sup = d.suppliers.find(s => s.id === 's1')!
  const lc = openLc(d, { supplierId: sup.id, bankAccount: '1110', bankRef: 'TEST/LC/1', currency: 'USD', amountFx: 10000, rate: 3.6725, marginPct: 20, charges: 500, terms: 'sight', lastShipment: addDays(T, 10), expiry: addDays(T, 20) }, 'u1')
  assert.equal(lc.amount, 36725); assert.equal(lc.margin, 7345)
  assert.equal(Math.round((acct(d, LC_ACC.margin) - marginBefore) * 100) / 100, 7345)
  assert.throws(() => openLc(d, { supplierId: sup.id, bankAccount: '1110', bankRef: 'test/lc/1', currency: 'AED', amountFx: 1, rate: 1, marginPct: 0, charges: 0, terms: 'sight', lastShipment: addDays(T, 1), expiry: addDays(T, 2) }, 'u1'), /already recorded/)
  const bill = createExpenseBill(d, { supplierId: sup.id, supplierRef: 'MILL-INV-77', account: '6200', net: 30000, memo: 'Paper import' })
  assert.throws(() => settleLc(d, lc.id, { billId: bill.id, mode: 'tr' }, 'u1'), /documents/)
  docsReceived(d, lc.id, {}, 'u1')
  const { tr } = settleLc(d, lc.id, { billId: bill.id, mode: 'tr', trDays: 90, trRatePct: 6 }, 'u1')
  assert.equal(billBalance(bill), 0)
  assert.ok(tr)
  assert.equal(tr!.amount, Math.round((bill.total - 7345) * 100) / 100)
  const loan = acct(d, LC_ACC.tr)
  assert.ok(loan < 0, 'the trust receipt is a liability')
  repayTr(d, tr!.id, { date: addDays(T, 60) }, 'u1')
  assert.equal(tr!.interest, trInterest(tr!, 60))
  assert.ok(Math.abs(tb(d)) < 0.05)
  assert.equal(Math.round((acct(d, LC_ACC.tr) - loan) * 100) / 100, tr!.amount)
  // cancelling an unused LC returns the margin
  const lc2 = openLc(d, { supplierId: sup.id, bankAccount: '1110', bankRef: 'TEST/LC/2', currency: 'AED', amountFx: 5000, rate: 1, marginPct: 10, charges: 0, terms: 'sight', lastShipment: addDays(T, 5), expiry: addDays(T, 9) }, 'u1')
  const m = acct(d, LC_ACC.margin)
  cancelLc(d, lc2.id, 'Order cancelled', 'u1')
  assert.equal(Math.round((m - acct(d, LC_ACC.margin)) * 100) / 100, 500)
  assert.ok(lcSummary(d).openCount >= 1)
  assert.ok(Math.abs(tb(d)) < 0.05)
})

test('WooCommerce: connect, publish, stock drift, orders become sales orders', () => {
  const d = seedData()
  assert.ok(shopOf(d), 'the sample company has a demo shop')
  assert.ok(drift(d).some(r => r.changed), 'the sample shop needs a push')
  assert.ok(syncStock(d, 'u1') >= 1)
  assert.equal(drift(d).filter(r => r.changed).length, 0)
  assert.throws(() => connectShop(d, { url: 'http://shop.example.com', consumerKey: 'ck_12345678', consumerSecret: 'cs_12345678', warehouse: d.warehouses[0].id }, 'u1'), /https/)
  assert.throws(() => connectShop(d, { url: 'https://shop.example.com', consumerKey: 'abc', consumerSecret: 'cs_12345678', warehouse: d.warehouses[0].id }, 'u1'), /ck_/)
  const extra = d.items.find(i => !shopOf(d)!.products.some(p => p.sku === i.sku) && !i.hasVariants && i.price > 0)!
  assert.equal(pushProducts(d, [extra.sku], 'u1'), 1)
  const before = d.salesOrders.length, custs = d.customers.length
  const o = shopOf(d)!.orders.find(x => x.status === 'processing')!
  const so = importOrder(d, o.id, 'u1')
  assert.equal(d.salesOrders.length, before + 1)
  assert.equal(so.lines.length, o.lines.length)
  assert.ok(d.customers.length >= custs)
  assert.throws(() => importOrder(d, o.id, 'u1'), /already/)
  shopOf(d)!.autoImport = true
  const made = fetchOrders(d, 'u1', 1)
  assert.equal(made[0].status, 'imported')
})
