import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { allowCurrencies, setup, login } from './helpers.js'

/* Multi-currency on the server: AED books; documents in other currencies keep their currency and rate;
   receipts and payments in that currency book the realised difference; month-end revaluation is posted and reversed. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  const s = await setup(); ({ app, teardown } = s); await allowCurrencies(s.owner)
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const bal = async (code: string) => {
  const r = (await ok(get('/api/trial-balance', FIN))).rows.find((x: { code: string }) => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}
const day = (n: number) => { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

test('rates: finance sets them, everyone reads them; the base currency has none; sales and HR cannot set one', async () => {
  await ok(send('/api/fx-rates', { currency: 'USD', date: day(-5), rate: '3.6725' }, FIN, 'PUT'))
  await ok(send('/api/fx-rates', { currency: 'EUR', date: day(-5), rate: '4.00' }, FIN, 'PUT'))
  await ok(send('/api/fx-rates', { currency: 'EUR', date: day(-5), rate: '4.05' }, FIN, 'PUT')) // same day: replaced
  const rates = await ok(get('/api/fx-rates', SAL))
  assert.equal(rates.filter((r: { currency: string }) => r.currency === 'EUR').length, 1)
  assert.equal(rates.find((r: { currency: string }) => r.currency === 'EUR').rate, 4.05)
  assert.equal((await send('/api/fx-rates', { currency: 'AED', date: day(0), rate: '1' }, FIN, 'PUT')).statusCode, 409)
  assert.equal((await send('/api/fx-rates', { currency: 'USD', date: day(0), rate: '3.7' }, SAL, 'PUT')).statusCode, 403)
  assert.equal((await send('/api/fx-rates', { currency: 'USD', date: day(0), rate: '3.7' }, HR, 'PUT')).statusCode, 403)
  assert.equal((await send('/api/fx-rates', { currency: 'USD', date: day(0), rate: '0' }, FIN, 'PUT')).statusCode, 400)
})

let inv = '', invTotal = 0
test('sell in USD: quotation, order and the invoice raised from it keep USD and the rate; amounts are in AED; AED documents stay plain', async () => {
  const q = await ok(send('/api/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '36.725' }], fx: { currency: 'USD', rate: '3.6725' } }, SAL))
  assert.equal(q.currency, 'USD'); assert.equal(Number(q.fxRate), 3.6725)
  const so = await ok(send(`/api/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' }, SAL))
  assert.equal(so.currency, 'USD', 'the order carries the quotation currency')
  await ok(send(`/api/sales-orders/${so.id}/confirm`, {}, SAL))
  await ok(send(`/api/sales-orders/${so.id}/deliver`, {}, OWN)) // 9 Dec: the delivery note first
  const v = await ok(send(`/api/sales-orders/${so.id}/invoice`, {}, SAL))
  assert.equal(v.currency, 'USD'); assert.equal(Number(v.fxRate), 3.6725)
  inv = v.id; invTotal = Number(v.total)
  assert.equal(invTotal, 385.61) // 10 × 36.725 = 367.25 + 5% VAT
  const plain = await ok(send('/api/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL))
  assert.equal(plain.currency, null)
  const aedTagged = await ok(send('/api/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }], fx: { currency: 'AED', rate: '1' } }, SAL))
  assert.equal(aedTagged.currency, null, 'AED is the base currency: no tag')
  const rd = (await ok(get('/api/report-data/sales', OWN))).find((x: { id: string }) => x.id === inv)
  assert.equal(rd.currency, 'USD')
})

test('receive the USD invoice in USD: part at a better rate books a gain, the rest at a worse one a loss; the invoice clears exactly', async () => {
  const fx0 = await bal('4300'), bank0 = await bal('1110')
  // the sales role cannot receive money; a normal (AED) invoice cannot use this
  assert.equal((await send('/api/customer-receipts/foreign', { invoiceId: inv, amount: '50', rate: '3.70', bankAccount: '1110' }, SAL)).statusCode, 403)
  const over = await send('/api/customer-receipts/foreign', { invoiceId: inv, amount: '200', rate: '3.70', bankAccount: '1110' }, FIN)
  assert.equal(over.statusCode, 409); assert.match(over.json().message ?? over.body, /USD 105\.00 still open/)
  const r1 = await ok(send('/api/customer-receipts/foreign', { invoiceId: inv, amount: '50', rate: '3.70', bankAccount: '1110', reference: 'TT 1' }, FIN))
  assert.equal(r1.received, '185.00'); assert.equal(r1.allocated, '183.63'); assert.equal(r1.diff, '1.37')
  const r2 = await ok(send('/api/customer-receipts/foreign', { invoiceId: inv, amount: '55', rate: '3.60', bankAccount: '1110' }, FIN))
  assert.equal(r2.allocated, (invTotal - 183.63).toFixed(2), 'the last receipt clears what is left in AED exactly')
  assert.equal(r2.received, '198.00'); assert.equal(Number(r2.diff), Math.round((198 - (invTotal - 183.63)) * 100) / 100)
  const v = await ok(get(`/api/sales-invoices/${inv}`, FIN))
  assert.equal(v.outstanding, '0.00')
  assert.equal(await bal('1110'), Math.round((bank0 + 185 + 198) * 100) / 100)
  // gain is a credit to 4300 (negative balance), the loss a debit
  assert.equal(await bal('4300'), Math.round((fx0 - 1.37 - Number(r2.diff)) * 100) / 100)
  const rc = (await ok(get('/api/customer-receipts', FIN))).find((x: { id: string }) => x.id === r1.id)
  assert.equal(rc.currency, 'USD'); assert.equal(rc.fxAmount, '50.00'); assert.equal(rc.fxDiff, '1.37')
  const again = await send('/api/customer-receipts/foreign', { invoiceId: inv, amount: '1', rate: '3.6', bankAccount: '1110' }, FIN)
  assert.equal(again.statusCode, 409)
})

test('buy in EUR: order and bill keep EUR; paying the bill in EUR at a higher rate books a loss; the storekeeper cannot pay', async () => {
  const po = await ok(send('/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '40.5' }], fx: { currency: 'EUR', rate: '4.05' } }, OWN))
  assert.equal(po.currency, 'EUR')
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  const full = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  await ok(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: full.lines[0].lineNo, qty: '10' }] }, OWN))
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'EU-77', poId: po.id, lines: [{ poLineNo: full.lines[0].lineNo, qty: '10' }] }, FIN))
  const b = (await ok(get('/api/purchase-bills', FIN))).find((x: { id: string }) => x.id === bill.id)
  assert.equal(b.currency, 'EUR', 'the bill takes the order currency'); assert.equal(Number(b.fxRate), 4.05)
  const fx0 = await bal('4300')
  assert.equal((await send('/api/supplier-payments/foreign', { billId: bill.id, amount: '10', rate: '4.10', bankAccount: '1110' }, WH)).statusCode, 403)
  const foreignTotal = Math.round(Number(b.total) / 4.05 * 100) / 100
  const pay = await ok(send('/api/supplier-payments/foreign', { billId: bill.id, amount: foreignTotal.toFixed(2), rate: '4.10', bankAccount: '1110' }, FIN))
  assert.equal(pay.allocated, b.total, 'paying the whole EUR balance clears the bill exactly')
  assert.ok(Number(pay.diff) < 0, 'paid at a higher rate: a loss')
  assert.equal(await bal('4300'), Math.round((fx0 - Number(pay.diff)) * 100) / 100)
  // an expense bill without an order in the currency chosen on it
  const exp = await ok(send('/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'EU-EXP-1', branchId: 'BR-DXB', fx: { currency: 'EUR', rate: '4.05' }, lines: [{ account: '6200', unitPrice: '405' }] }, FIN))
  const e = (await ok(get('/api/purchase-bills', FIN))).find((x: { id: string }) => x.id === exp.id)
  assert.equal(e.currency, 'EUR')
})

test('a journal in USD is converted at the rate; it must balance in USD; rounding stays balanced', async () => {
  const before6200 = await bal('6200')
  const j = await ok(send('/api/journals', { branchId: 'BR-DXB', narration: 'USD accrual', fx: { currency: 'USD', rate: '3.6725' },
    lines: [{ account: '6200', debit: '10.01' }, { account: '6300', debit: '10.01' }, { account: '1110', credit: '20.02' }] }, FIN))
  assert.equal(j.total, '73.52')
  assert.equal(await bal('6200'), Math.round((before6200 + 36.76) * 100) / 100)
  const bad = await send('/api/journals', { branchId: 'BR-DXB', narration: 'x', fx: { currency: 'USD', rate: '3.6725' }, lines: [{ account: '6200', debit: '10' }, { account: '1110', credit: '9' }] }, FIN)
  assert.equal(bad.statusCode, 400); assert.match(bad.body, /USD/)
})

test('month-end revaluation: open foreign balances restated at the rate, posted and reversed the next day; once per date; rate needed first', async () => {
  const v = await ok(send('/api/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '40.5' }], fx: { currency: 'EUR', rate: '4.05' } }, SAL))
  assert.equal(v.currency, 'EUR')
  await ok(send('/api/fx-rates', { currency: 'EUR', date: day(0), rate: '4.25' }, FIN, 'PUT'))
  assert.equal((await send('/api/fx/revalue', { date: day(0) }, SAL)).statusCode, 403)
  const u0 = await bal('4310')
  const r = await ok(send('/api/fx/revalue', { date: day(0) }, FIN))
  assert.ok(r.journal && r.reversal)
  // receivable 85.05 AED = EUR 21.00 → at 4.25 = 89.25: a gain of 4.20 on it (plus the expense bill now owing more)
  assert.notEqual(Number(r.amount), 0)
  assert.equal((await send('/api/fx/revalue', { date: day(0) }, FIN)).statusCode, 409, 'once per date')
  // the reversal the next day leaves 4310 where it was once both are in
  assert.equal(await bal('4310'), u0)
})
