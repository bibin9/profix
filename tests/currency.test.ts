import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { acceptQuote, buildIndex, createEnquiry, createPO, createSO, deliverSO, invoiceSO, quoteEnquiry, receivePO } from '../src/lib/engine'
import { addJournal, createBillFromPO, createExpenseBill, journalFor, trialBalance } from '../src/lib/accounting'
import { settleForeign } from '../src/lib/fx'
import { rateOn } from '../src/lib/currency'
import { setControls } from '../src/lib/trade'
import { today } from '../src/lib/util'

const MAIN = 'WH-DXB-MAIN'
const balanced = (d: ReturnType<typeof seedData>) => { const tb = trialBalance(buildIndex(d), journalFor(buildIndex(d)), today()); const dr = tb.rows.reduce((s, r) => s + r.debit, 0), cr = tb.rows.reduce((s, r) => s + r.credit, 0); return Math.abs(dr - cr) < 0.05 }
const fresh = () => { const d = seedData(); setControls(d, { creditDays: 'off', creditLimit: 'warn' }, 'u1'); return d }

test('currency: a quotation in USD carries to the sales order and its invoice; the books stay in AED', () => {
  const d = fresh()
  const e = createEnquiry(d, { customerId: 'c1', source: 'Email', subject: 'USD quote', owner: 'Omar', wh: MAIN, lines: [{ sku: 'LED-12', qty: 10, price: 36.725 }] })
  const q = quoteEnquiry(d, e.id, { fx: { currency: 'USD', rate: 3.6725 } })
  assert.deepEqual(q.fx, { currency: 'USD', rate: 3.6725 })
  const so = acceptQuote(d, q.id)
  assert.deepEqual(so.fx, { currency: 'USD', rate: 3.6725 })
  const inv = deliverSO(d, so.id)
  assert.deepEqual(inv.fx, { currency: 'USD', rate: 3.6725 })
  assert.equal(inv.net, 367.25, 'amounts stay in AED')
  assert.equal(Math.round(inv.total / inv.fx!.rate * 100) / 100, 105, 'USD 100 + 5% VAT')
  assert.ok(balanced(d))
})

test('currency: order → invoice → delivery note keeps the order currency; AED chosen for a foreign-currency customer stays AED', () => {
  const d = fresh()
  const so = createSO(d, { customerId: 'c1', wh: MAIN, lines: [{ sku: 'LED-12', qty: 2, price: 40 }], fx: { currency: 'EUR', rate: 4 } })
  assert.equal(invoiceSO(d, so.id).fx?.currency, 'EUR')
  // c11 bills in OMR: nothing chosen keeps the old behaviour (OMR at the invoice date), AED chosen keeps the invoice in AED
  assert.equal(d.customers.find(c => c.id === 'c11')!.currency, 'OMR')
  const old = createSO(d, { customerId: 'c11', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }] })
  assert.equal(deliverSO(d, old.id).fx?.currency, 'OMR')
  const aed = createSO(d, { customerId: 'c11', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }], fx: { currency: 'AED' } })
  assert.equal(aed.inAed, true)
  assert.equal(deliverSO(d, aed.id).fx, undefined)
  // an AED customer with AED chosen: nothing stored, as before
  const plain = createSO(d, { customerId: 'c1', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }], fx: { currency: 'AED', rate: 0 } })
  assert.equal(plain.fx, undefined); assert.equal(plain.inAed, undefined)
})

test('currency: a bad currency or a missing rate is refused', () => {
  const d = fresh()
  assert.throws(() => createSO(d, { customerId: 'c1', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }], fx: { currency: 'XYZ', rate: 2 } }), /not set up/)
  assert.throws(() => createSO(d, { customerId: 'c1', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 40 }], fx: { currency: 'USD', rate: 0 } }), /exchange rate/)
  assert.throws(() => createPO(d, { supplierId: 's2', wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, cost: 20 }], fx: { currency: 'EUR' } }), /exchange rate/)
})

test('currency: a purchase order in EUR, partly received, bills in EUR and is paid in EUR with the exchange difference posted', () => {
  const d = fresh()
  const po = createPO(d, { supplierId: 's2', wh: MAIN, lines: [{ sku: 'LED-12', qty: 10, cost: 40 }], fx: { currency: 'EUR', rate: 4 } })
  receivePO(d, po.id, [{ sku: 'LED-12', qty: 4 }])
  const bill = createBillFromPO(d, po.id, { supplierRef: 'EU-1' })
  assert.deepEqual(bill.fx, { currency: 'EUR', rate: 4 })
  assert.equal(bill.net, 160)
  const pay = settleForeign(d, { kind: 'bill', docId: bill.id, amount: Math.round(bill.total / 4 * 100) / 100, rate: 4.1, bankAccount: '1110', date: today() }, 'u1')
  assert.ok(pay.fx && pay.fx.diff < 0, 'paid at a dearer rate: exchange loss')
  assert.ok(balanced(d))
  // CNY supplier with nothing chosen: bill still takes CNY from the supplier, as before
  const old = createPO(d, { supplierId: 's1', wh: MAIN, lines: [{ sku: 'LED-12', qty: 2, cost: 20 }] })
  receivePO(d, old.id, [{ sku: 'LED-12', qty: 2 }])
  assert.equal(createBillFromPO(d, old.id, { supplierRef: 'CN-OLD' }).fx?.currency, 'CNY')
  const aed = createPO(d, { supplierId: 's1', wh: MAIN, lines: [{ sku: 'LED-12', qty: 2, cost: 20 }], fx: { currency: 'AED' } })
  receivePO(d, aed.id, [{ sku: 'LED-12', qty: 2 }])
  assert.equal(createBillFromPO(d, aed.id, { supplierRef: 'CN-AED' }).fx, undefined)
})

test('currency: expense bill and journal in a foreign currency', () => {
  const d = fresh()
  const b = createExpenseBill(d, { supplierId: 's2', supplierRef: 'GBP-1', account: '6200', net: 480, memo: 'Consultant', fx: { currency: 'GBP', rate: 4.8 } })
  assert.deepEqual(b.fx, { currency: 'GBP', rate: 4.8 })
  assert.equal(createExpenseBill(d, { supplierId: 's1', supplierRef: 'CN-AED-EXP', account: '6200', net: 100, memo: 'Local', fx: { currency: 'AED' } }).fx, undefined)
  assert.equal(createExpenseBill(d, { supplierId: 's1', supplierRef: 'CN-OLD-EXP', account: '6200', net: 100, memo: 'Old' }).fx?.currency, 'CNY')
  // three lines whose AED values round apart: the fils difference goes on the largest line, so the journal balances
  const j = addJournal(d, { date: today(), memo: 'USD accrual', fx: { currency: 'USD', rate: 3.6725 }, lines: [{ account: '6300', debit: 10.01, credit: 0 }, { account: '6200', debit: 10.01, credit: 0 }, { account: '1110', debit: 0, credit: 20.02 }] })
  const dr = j.lines.reduce((s, l) => s + l.debit, 0), cr = j.lines.reduce((s, l) => s + l.credit, 0)
  assert.ok(Math.abs(dr - cr) < 0.001)
  assert.equal(j.fx?.currency, 'USD'); assert.equal(j.fx?.lines[2].credit, 20.02)
  assert.throws(() => addJournal(d, { date: today(), memo: 'x', fx: { currency: 'USD', rate: 3.6725 }, lines: [{ account: '6300', debit: 10, credit: 0 }, { account: '1110', debit: 0, credit: 9 }] }), /USD/)
  assert.ok(balanced(d))
  assert.ok(rateOn(d, 'USD', today()) > 3)
})
