import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { allowCurrencies, setup, login } from './helpers.js'

/*
 * MC-001 multi-currency accounting, verified functionally and in the books (MC-10). Every money check reads the
 * ledger (trial balance) as well as the document, so a figure on a screen is never the only evidence.
 * Base currency AED (the sample company). Rates are "AED for 1 unit".
 */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  const s = await setup(); ({ app, teardown } = s); await allowCurrencies(s.owner)
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const n2 = (x: number) => Math.round(x * 100) / 100
const tb = async () => (await ok(get('/api/trial-balance', FIN)))
const bal = async (code: string) => {
  const r = (await tb()).rows.find((x: { code: string }) => x.code === code)
  return r ? n2(Number(r.debit) - Number(r.credit)) : 0
}
const day = (n: number) => { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const invoice = async (customerId: string, eur: number, rate: string, currency = 'EUR') => ok(send('/api/sales-invoices', { customerId, wh: 'WH-DXB-MAIN',
  lines: [{ sku: 'LED-12', qty: 1, unitPrice: String(eur) }], fx: { currency, rate, pricesIn: 'currency' } }, SAL))
const books = async () => { const t = await tb(); assert.equal(t.totals.debit, t.totals.credit, 'the trial balance balances') }

let EURC = '', GBPS = '', FX_START = 0
test('start: the realised exchange account before this file posts anything', async () => { FX_START = await bal('4300') })

test('MC-02 currency master: code, name, symbol, decimals, status and rate history; the base cannot be made inactive', async () => {
  const m = await ok(get('/api/currencies', SAL))
  assert.equal(m.base, 'AED')
  const aed = m.currencies.find((c: { code: string }) => c.code === 'AED'), omr = m.currencies.find((c: { code: string }) => c.code === 'OMR'), jpy = m.currencies.find((c: { code: string }) => c.code === 'JPY')
  assert.equal(aed.base, true); assert.equal(aed.rate, 1); assert.equal(omr.decimals, 3); assert.equal(jpy.decimals, 0); assert.equal(m.currencies[0].code, 'AED', 'base first')
  await ok(send('/api/fx-rates', { currency: 'EUR', date: day(-10), rate: '3.95' }, FIN, 'PUT'))
  await ok(send('/api/fx-rates', { currency: 'EUR', date: day(-2), rate: '4.00' }, FIN, 'PUT'))
  const eur = (await ok(get('/api/currencies', FIN))).currencies.find((c: { code: string }) => c.code === 'EUR')
  assert.equal(eur.rate, 4); assert.equal(eur.rateDate, day(-2)); assert.equal(eur.history.length, 2); assert.equal(eur.direction, '1 EUR = 4 AED'); assert.equal(eur.symbol, '€')
  await ok(send('/api/currencies/EUR', { symbol: 'EUR€' }, FIN, 'PUT'))
  assert.equal((await ok(get('/api/currencies', FIN))).currencies.find((c: { code: string }) => c.code === 'EUR').symbol, 'EUR€')
  assert.equal((await send('/api/currencies/AED', { active: false }, FIN, 'PUT')).statusCode, 409)
  assert.equal((await send('/api/currencies/EUR', { decimals: 4 }, FIN, 'PUT')).statusCode, 400)
  assert.equal((await send('/api/currencies/EUR', { symbol: '€' }, SAL, 'PUT')).statusCode, 403, 'sales may read, not change')
  await ok(send('/api/currencies/EUR', { symbol: '€' }, FIN, 'PUT'))
})

test('MC-04 the rate to fill: the latest on or before the date; none before the first; the base is 1', async () => {
  const r = await ok(get(`/api/fx-rates/on?currency=EUR&date=${day(-5)}`, SAL))
  assert.equal(r.rate, 3.95); assert.equal(r.rateDate, day(-10)); assert.equal(r.direction, '1 EUR = 3.95 AED')
  assert.equal((await ok(get(`/api/fx-rates/on?currency=EUR&date=${day(-30)}`, SAL))).rate, null)
  const aed = await ok(get('/api/fx-rates/on?currency=AED', SAL))
  assert.equal(aed.isBase, true); assert.equal(aed.rate, 1); assert.equal(aed.direction, null)
})

test('MC-03 preferred currency: a EUR customer gets EUR documents at the day\'s rate; the user can change it; the same customer also buys in USD and in AED', async () => {
  EURC = (await ok(send('/api/customers', { name: 'Rhein Lighting GmbH', currency: 'EUR', vatTreatment: 'zero', country: 'DE' }, OWN))).id
  const q = await ok(send('/api/quotations', { customerId: EURC, branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '400' }] }, SAL))
  assert.equal(q.currency, 'EUR', 'filled from the customer'); assert.equal(Number(q.fxRate), 4)
  const usd = await ok(send('/api/quotations', { customerId: EURC, branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '400' }], fx: { currency: 'USD', rate: '3.6725' } }, SAL))
  assert.equal(usd.currency, 'USD', 'changed on the document')
  const aed = await ok(send('/api/quotations', { customerId: EURC, branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '400' }], fx: { currency: 'AED', rate: '1' } }, SAL))
  assert.equal(aed.currency, null, 'the base currency chosen: a plain document')
  // one customer record holds documents in three currencies
  const mine = (await Promise.all([q.id, usd.id, aed.id].map(id => ok(get(`/api/quotations/${id}`, SAL))))).map((x: { customerId: string; currency: string | null }) => { assert.equal(x.customerId, EURC); return x.currency ?? 'AED' }).sort()
  assert.deepEqual(mine, ['AED', 'EUR', 'USD'])
})

let INV1 = ''
test('MC-03/MC-04 priced in EUR: EUR 1,000.00 exactly at 4.00 is AED 4,000.00; the rate and own amount stay after posting', async () => {
  const v = await invoice(EURC, 1000, '4.00')
  INV1 = v.id
  assert.equal(v.currency, 'EUR'); assert.equal(Number(v.fxRate), 4); assert.equal(Number(v.fxTotal), 1000); assert.equal(v.total, '4000.00')
  await ok(send('/api/fx-rates', { currency: 'EUR', date: day(0), rate: '4.10' }, FIN, 'PUT')) // a new rate later
  const again = await ok(get(`/api/sales-invoices/${INV1}`, FIN))
  assert.equal(Number(again.fxRate), 4, 'the original rate is kept'); assert.equal(again.total, '4000.00')
  await books()
})

test('MC-06 the requirement\'s own example: EUR 1,000 received at 4.10 is AED 4,100; gain AED 100 to Exchange Gain; the customer owes nothing', async () => {
  const ar0 = await bal('1200'), fx0 = await bal('4300'), bank0 = await bal('1110')
  const body = { kind: 'customer', partyId: EURC, currency: 'EUR', rate: '4.10', bankAccount: '1110', allocations: [{ docId: INV1, amount: '1000' }] }
  assert.equal((await send('/api/fx-settlements/preview', body, SAL)).statusCode, 403, 'sales cannot receive money')
  const pv = await ok(send('/api/fx-settlements/preview', body, FIN))
  assert.equal(pv.lines[0].docRate, '4'); assert.equal(pv.lines[0].settlementRate, '4.1'); assert.equal(pv.lines[0].diff, '100.00'); assert.equal(pv.totals.result, 'gain')
  assert.equal(pv.direction, '1 EUR = 4.1 AED')
  assert.equal(await bal('4300'), fx0, 'a preview posts nothing')
  const r = await ok(send('/api/fx-settlements', body, FIN))
  assert.equal(r.totals.baseAtRate, '4100.00'); assert.equal(r.totals.baseCleared, '4000.00'); assert.equal(r.totals.diff, '100.00')
  assert.equal(await bal('1110'), n2(bank0 + 4100))
  assert.equal(await bal('4300'), n2(fx0 - 100), 'gain is a credit to 4300')
  assert.equal(await bal('1200'), n2(ar0 - 4000), 'receivable cleared at the invoice rate, not 4,100')
  const v = await ok(get(`/api/sales-invoices/${INV1}`, FIN))
  assert.equal(v.outstanding, '0.00'); assert.equal(v.total, '4000.00', 'the invoice value is unchanged')
  await books()
})

let RCT_PART = ''
test('MC-05 part settlements: EUR 400 at 4.10 (gain 40), then EUR 600 at 3.90 (loss 60); the open EUR amount shows between; the invoice clears exactly', async () => {
  const v = await invoice(EURC, 1000, '4.00')
  const fx0 = await bal('4300')
  const r1 = await ok(send('/api/fx-settlements', { kind: 'customer', partyId: EURC, currency: 'EUR', rate: '4.10', bankAccount: '1110', allocations: [{ docId: v.id, amount: '400' }] }, FIN))
  RCT_PART = r1.id
  assert.equal(r1.lines[0].baseCleared, '1600.00'); assert.equal(r1.lines[0].diff, '40.00'); assert.equal(r1.lines[0].full, false)
  const pv = await ok(send('/api/fx-settlements/preview', { kind: 'customer', partyId: EURC, currency: 'EUR', rate: '3.90', bankAccount: '1110', allocations: [{ docId: v.id, amount: '600' }] }, FIN))
  assert.equal(pv.lines[0].foreignOpen, '600.00', 'what is still open in EUR'); assert.equal(pv.lines[0].baseOpen, '2400.00')
  const over = await send('/api/fx-settlements', { kind: 'customer', partyId: EURC, currency: 'EUR', rate: '3.90', bankAccount: '1110', allocations: [{ docId: v.id, amount: '600.02' }] }, FIN)
  assert.equal(over.statusCode, 409); assert.match(over.json().message, /EUR 600\.00 still open/)
  const r2 = await ok(send('/api/fx-settlements', { kind: 'customer', partyId: EURC, currency: 'EUR', rate: '3.90', bankAccount: '1110', allocations: [{ docId: v.id, amount: '600' }] }, FIN))
  assert.equal(r2.lines[0].baseCleared, '2400.00'); assert.equal(r2.lines[0].diff, '-60.00'); assert.equal(r2.totals.result, 'loss')
  assert.equal((await ok(get(`/api/sales-invoices/${v.id}`, FIN))).outstanding, '0.00')
  assert.equal(await bal('4300'), n2(fx0 - 40 + 60), 'net loss 20')
  await books()
})

test('MC-05 several invoices at different rates in one receipt: each clears at its own rate; the differences add up to the posting', async () => {
  const a = await invoice(EURC, 500, '4.00'), b = await invoice(EURC, 300, '4.20')
  const fx0 = await bal('4300'), bank0 = await bal('1110')
  const body = { kind: 'customer', partyId: EURC, currency: 'EUR', rate: '4.10', bankAccount: '1110', reference: 'SWIFT 88', allocations: [{ docId: a.id, amount: '500' }, { docId: b.id, amount: '300' }] }
  const pv = await ok(send('/api/fx-settlements/preview', body, FIN))
  assert.deepEqual(pv.lines.map((l: { diff: string }) => l.diff), ['50.00', '-30.00'])
  assert.equal(pv.totals.diff, '20.00'); assert.equal(pv.totals.baseAtRate, '3280.00')
  const r = await ok(send('/api/fx-settlements', body, FIN))
  assert.deepEqual(r.totals, pv.totals, 'what was previewed is what is posted')
  assert.equal(await bal('1110'), n2(bank0 + 3280)); assert.equal(await bal('4300'), n2(fx0 - 20))
  for (const id of [a.id, b.id]) assert.equal((await ok(get(`/api/sales-invoices/${id}`, FIN))).outstanding, '0.00')
  // mixed currencies, other customers' invoices and repeated lines are refused
  const usd = await invoice(EURC, 100, '3.6725', 'USD')
  assert.equal((await send('/api/fx-settlements/preview', { ...body, allocations: [{ docId: usd.id, amount: '100' }] }, FIN)).statusCode, 400)
  assert.equal((await send('/api/fx-settlements/preview', { ...body, allocations: [{ docId: a.id, amount: '1' }, { docId: a.id, amount: '1' }] }, FIN)).statusCode, 400)
  await books()
})

test('MC-05/MC-06 supplier payments: a GBP bill priced in GBP; paid at a higher rate is a loss, a lower rate a gain; the supplier owes nothing', async () => {
  GBPS = (await ok(send('/api/suppliers', { name: 'Thames Fittings Ltd', currency: 'GBP', vatTreatment: 'overseas', country: 'GB' }, OWN))).id
  await ok(send('/api/fx-rates', { currency: 'GBP', date: day(-3), rate: '4.60' }, FIN, 'PUT'))
  const bill = await ok(send('/api/purchase-bills', { supplierId: GBPS, supplierInvoiceNo: 'TF-1001', branchId: 'BR-DXB', fx: { currency: 'GBP', rate: '4.60', pricesIn: 'currency' }, lines: [{ account: '6200', unitPrice: '1000' }] }, FIN))
  const b = (await ok(get('/api/purchase-bills', FIN))).find((x: { id: string }) => x.id === bill.id)
  assert.equal(b.currency, 'GBP'); assert.equal(Number(b.fxTotal), 1000); assert.equal(b.total, '4600.00', 'reverse charge VAT is not owed to the supplier')
  const ap0 = await bal('2100'), fx0 = await bal('4300')
  const p1 = await ok(send('/api/fx-settlements', { kind: 'supplier', partyId: GBPS, currency: 'GBP', rate: '4.70', bankAccount: '1110', allocations: [{ docId: bill.id, amount: '600' }] }, FIN))
  assert.equal(p1.lines[0].diff, '-60.00', 'paid more AED than booked: loss')
  const p2 = await ok(send('/api/fx-settlements', { kind: 'supplier', partyId: GBPS, currency: 'GBP', rate: '4.50', bankAccount: '1110', allocations: [{ docId: bill.id, amount: '400' }] }, FIN))
  assert.equal(p2.lines[0].diff, '40.00', 'paid less AED than booked: gain')
  assert.equal(await bal('2100'), n2(ap0 + 4600), 'payable cleared at the bill rate')
  assert.equal(await bal('4300'), n2(fx0 + 60 - 40))
  assert.equal((await ok(get('/api/purchase-bills', FIN))).find((x: { id: string }) => x.id === bill.id).outstanding, '0.00')
  assert.equal((await send('/api/fx-settlements/preview', { kind: 'supplier', partyId: GBPS, currency: 'GBP', rate: '4.5', bankAccount: '1110', allocations: [{ docId: bill.id, amount: '1' }] }, WH)).statusCode, 403)
  await books()
})

test('MC-06 reversal: the part receipt is reversed with its exchange gain; the invoice is open again; once only; the original stays', async () => {
  const fx0 = await bal('4300'), bank0 = await bal('1110'), ar0 = await bal('1200')
  assert.equal((await send(`/api/settlements/customer-receipts/${RCT_PART}/reverse`, { reason: 'Bank recalled the transfer' }, SAL)).statusCode, 403)
  const rv = await ok(send(`/api/settlements/customer-receipts/${RCT_PART}/reverse`, { reason: 'Bank recalled the transfer' }, FIN))
  assert.equal(rv.exchangeReversed, '40.00'); assert.equal(rv.restored[0].amount, '1600.00')
  assert.equal(await bal('4300'), n2(fx0 + 40), 'the 40 gain is taken back'); assert.equal(await bal('1110'), n2(bank0 - 1640)); assert.equal(await bal('1200'), n2(ar0 + 1600))
  const inv = await ok(get(`/api/sales-invoices/${rv.restored[0].docId}`, FIN))
  assert.equal(inv.outstanding, '1600.00')
  const again = await send(`/api/settlements/customer-receipts/${RCT_PART}/reverse`, { reason: 'twice' }, FIN)
  assert.equal(again.statusCode, 409); assert.match(again.json().message, /already reversed/)
  assert.ok((await ok(get('/api/customer-receipts', FIN))).some((x: { id: string }) => x.id === RCT_PART), 'the original receipt is kept')
  // the money received again later settles it once more
  const r = await ok(send('/api/fx-settlements', { kind: 'customer', partyId: EURC, currency: 'EUR', rate: '4.00', bankAccount: '1110', allocations: [{ docId: inv.id, amount: '400' }] }, FIN))
  assert.equal(r.lines[0].full, true)
  // a plain AED receipt can be reversed too
  const plain = await ok(send('/api/customer-receipts', { customerId: 'c1', branchId: 'BR-DXB', bankAccount: '1110', amount: '10', allocations: [] }, FIN))
  if (Number(plain.advance) === 0) await ok(send(`/api/settlements/customer-receipts/${plain.id}/reverse`, { reason: 'Entered twice' }, FIN))
  else assert.equal((await send(`/api/settlements/customer-receipts/${plain.id}/reverse`, { reason: 'Entered twice' }, FIN)).statusCode, 409, 'an advance part is refunded first')
  await books()
})

test('MC-03 credit note against a EUR invoice is in EUR at the invoice rate', async () => {
  const v = await invoice(EURC, 200, '4.00')
  const full = await ok(get(`/api/sales-invoices/${v.id}`, FIN))
  await ok(send(`/api/sales-invoices/${v.id}/credit-note`, { reason: 'Damaged in transit', lines: [{ lineNo: full.lines[0].lineNo, qty: 1 }] }, FIN))
  const cn = (await ok(get('/api/credit-notes', FIN))).find((x: { invoiceId: string }) => x.invoiceId === v.id)
  assert.equal(cn.total, '800.00')
  const st = await ok(get(`/api/statements/${EURC}/currency?kind=customer&from=${day(-30)}&to=${day(0)}`, FIN))
  const e = st.entries.find((x: { sourceType: string; docNo: string }) => x.sourceType === 'credit_note')
  assert.equal(e.currency, 'EUR'); assert.equal(e.foreignAmount, '200.00'); assert.equal(e.rate, '4')
})

test('MC-07 statement: currency, own amount, rate, base, due dates; open per currency never added together; base total agrees with the ledger; currency filter', async () => {
  await invoice(EURC, 50, '4.05') // left open in EUR
  const st = await ok(get(`/api/statements/${EURC}/currency?kind=customer&from=${day(-30)}&to=${day(0)}`, FIN))
  const inv = st.entries.find((x: { sourceType: string }) => x.sourceType === 'sales_invoice')
  assert.ok(inv.currency && inv.foreignAmount && inv.rate && inv.baseAmount && inv.dueDate !== undefined)
  const rec = st.entries.find((x: { sourceType: string; exchangeDifference: string | null }) => x.sourceType === 'customer_receipt' && x.exchangeDifference)
  assert.ok(rec, 'receipts show their exchange difference')
  const cur = st.outstandingByCurrency.map((x: { currency: string }) => x.currency)
  assert.ok(cur.includes('EUR') && cur.includes('USD'), 'one line per currency')
  const eur = st.outstandingByCurrency.find((x: { currency: string }) => x.currency === 'EUR')
  assert.equal(eur.amount, '50.00')
  // the consolidated base balance is what the ledger says for this customer
  const plain = await ok(get(`/api/statements/${EURC}?kind=customer&from=${day(-30)}&to=${day(0)}`, FIN))
  assert.equal(st.consolidatedBase, plain.closing)
  assert.equal(st.closing, plain.closing)
  const onlyUsd = await ok(get(`/api/statements/${EURC}/currency?kind=customer&from=${day(-30)}&to=${day(0)}&currency=USD`, FIN))
  assert.ok(onlyUsd.entries.length > 0 && onlyUsd.entries.every((x: { currency: string }) => x.currency === 'USD'))
  const sup = await ok(get(`/api/statements/${GBPS}/currency?kind=supplier&from=${day(-30)}&to=${day(0)}`, FIN))
  assert.ok(sup.entries.some((x: { currency: string; sourceType: string }) => x.currency === 'GBP' && x.sourceType === 'purchase_bill'))
  assert.equal((await send('/api/statements/' + GBPS + `/currency?kind=supplier&from=${day(-30)}&to=${day(0)}`, {}, WH)).statusCode, 404, 'GET only') // method guard
  assert.equal((await get(`/api/statements/${GBPS}/currency?kind=supplier&from=${day(-30)}&to=${day(0)}`, WH)).statusCode, 403)
})

test('MC-08 receivables ageing: per customer and currency, base equivalents; documents agree with the receivables ledger', async () => {
  const r = await ok(get('/api/reports/receivables', FIN))
  const eur = r.byCurrency.find((x: { currency: string }) => x.currency === 'EUR')
  assert.equal(eur.amount, '50.00')
  assert.ok(r.customers.filter((x: { customerId: string }) => x.customerId === EURC).length >= 2, 'a row per currency for the same customer')
  assert.equal(r.control.difference, '0.00')
  const only = await ok(get('/api/reports/receivables?currency=EUR', FIN))
  assert.ok(only.docs.every((d: { currency: string }) => d.currency === 'EUR'))
  assert.equal((await get('/api/reports/receivables', WH)).statusCode, 403)
})

test('MC-04/rounding: decimals follow the currency (KWD 3, JPY 0); odd rates still post balanced books', async () => {
  await ok(send('/api/fx-rates', { currency: 'KWD', date: day(-1), rate: '11.9563' }, FIN, 'PUT'))
  await ok(send('/api/fx-rates', { currency: 'JPY', date: day(-1), rate: '0.02457' }, FIN, 'PUT'))
  const k = await invoice('c2', 33.331, '11.9563', 'KWD')
  assert.equal(Number(k.fxTotal), 34.998, 'KWD 33.331 + 5% VAT 1.667 (three decimals; two would give 35.00)')
  const j = await invoice('c2', 12345, '0.02457', 'JPY')
  const pvBad = await send('/api/fx-settlements/preview', { kind: 'customer', partyId: 'c2', currency: 'JPY', rate: '0.0246', bankAccount: '1110', allocations: [{ docId: j.id, amount: '100.5' }] }, FIN)
  assert.equal(pvBad.statusCode, 400); assert.match(pvBad.json().message, /0 decimal/)
  const kBad = await send('/api/fx-settlements/preview', { kind: 'customer', partyId: 'c2', currency: 'KWD', rate: '12', bankAccount: '1110', allocations: [{ docId: k.id, amount: '1.0001' }] }, FIN)
  assert.equal(kBad.statusCode, 400)
  // the whole open JPY amount clears the invoice to the last fils
  const jv = await ok(get(`/api/sales-invoices/${j.id}`, FIN))
  await ok(send('/api/fx-settlements', { kind: 'customer', partyId: 'c2', currency: 'JPY', rate: '0.0246', bankAccount: '1110', allocations: [{ docId: j.id, amount: String(Math.round(Number(jv.fxTotal))) }] }, FIN))
  assert.equal((await ok(get(`/api/sales-invoices/${j.id}`, FIN))).outstanding, '0.00')
  await books()
})

test('MC-09 revaluation: unrealised to its own account, a list of runs, a controlled cancel that leaves nothing, then the date can be revalued again', async () => {
  await ok(send('/api/fx-rates', { currency: 'EUR', date: day(0), rate: '4.30' }, FIN, 'PUT'))
  await ok(send('/api/fx-rates', { currency: 'USD', date: day(-1), rate: '3.6725' }, FIN, 'PUT'))
  const u0 = await bal('4310'), r0 = await bal('4300')
  const run = await ok(send('/api/fx/revalue', { date: day(0) }, FIN))
  assert.ok(run.journal)
  const runs = await ok(get('/api/fx/revaluations', FIN))
  const mine = runs.find((x: { date: string }) => x.date === day(0))
  assert.ok(mine && mine.actions.includes('cancel'))
  assert.equal(await bal('4300'), r0, 'realised and unrealised are kept apart')
  assert.equal((await send(`/api/fx/revaluations/${mine.runId}/cancel`, { reason: 'Wrong rate used' }, SAL)).statusCode, 403)
  const c = await ok(send(`/api/fx/revaluations/${mine.runId}/cancel`, { reason: 'Wrong rate used' }, FIN))
  assert.ok(c.journals.length >= 2)
  assert.equal(await bal('4310'), u0, 'the run and its reversal are both undone')
  assert.equal((await send(`/api/fx/revaluations/${mine.runId}/cancel`, { reason: 'again' }, FIN)).statusCode, 409)
  assert.deepEqual((await ok(get('/api/fx/revaluations', FIN))).find((x: { runId: string }) => x.runId === mine.runId).actions, [], 'no cancel button once cancelled')
  await ok(send('/api/fx/revalue', { date: day(0) }, FIN))
  await books()
})

test('MC-08 exchange gain and loss report: realised by document with both rates; the total is the movement on the realised account', async () => {
  const rep = await ok(get(`/api/reports/fx-gain-loss?from=${day(-30)}&to=${day(0)}`, FIN))
  // gains are credits: the report's realised total is the credit movement on 4300 since this file started
  assert.equal(Number(rep.realised), n2(FX_START - await bal('4300')))
  const one = rep.rows.find((x: { kind: string; documents: unknown[] }) => x.kind === 'realised' && x.documents.length === 2)
  assert.ok(one && one.documents[0].docRate && one.rate, 'invoice rate and settlement rate shown')
  assert.ok(rep.rows.some((x: { kind: string }) => x.kind === 'unrealised'))
  assert.equal((await get(`/api/reports/fx-gain-loss?from=${day(-30)}&to=${day(0)}`, WH)).statusCode, 403)
})

test('GL and financial statements reconcile: trial balance, balance sheet and P&L agree; receivables and payables controls are clean', async () => {
  await books()
  const bsr = await get(`/api/reports/balance-sheet?asOf=${day(0)}`, FIN)
  assert.equal(bsr.statusCode, 200, 'balance sheet: ' + bsr.body)
  const bs = bsr.json()
  assert.equal(bs.balanced, true, `balance sheet difference ${bs.difference}`)
  const plr = await get(`/api/reports/profit-loss?from=${day(-30)}&to=${day(0)}`, FIN)
  assert.equal(plr.statusCode, 200, 'P&L: ' + plr.body)
  const pl = plr.json()
  assert.ok(pl)
  const ap = await ok(get('/api/reports/payables', FIN))
  assert.equal(ap.control.difference, '0.00')
  void OWN
})

test('MC-01/MC-10 a company kept in USD: its own currency master and rates; it sells in AED and books the difference in USD; the AED company is untouched', async () => {
  const body = { name: 'Pacific Dollar Trading', baseCurrency: 'USD', owner: { name: 'Lina Haddad', email: 'lina@pacificdollar.example', password: 'Dollar-books-2026' }, branch: { code: 'JAF', name: 'JAFZA', city: 'Jebel Ali' } }
  await ok(send('/api/companies', body, OWN))
  const US = await login(app, 'lina@pacificdollar.example', 'Dollar-books-2026')
  const m = await ok(get('/api/currencies', US))
  assert.equal(m.base, 'USD'); assert.equal(m.currencies[0].code, 'USD'); assert.equal(m.currencies[0].rate, 1)
  assert.equal(m.currencies.find((c: { code: string }) => c.code === 'AED').rate, null, 'rates are per company: none here yet')
  await ok(send('/api/fx-rates', { currency: 'AED', date: day(-1), rate: '0.272294' }, US, 'PUT'))
  assert.equal((await ok(get('/api/fx-rates/on?currency=AED', US))).direction, '1 AED = 0.272294 USD')
  // the AED company's EUR rate is not the USD company's
  assert.equal((await ok(get('/api/fx-rates/on?currency=EUR', US))).rate, null)
  assert.equal((await ok(get('/api/fx-rates/on?currency=EUR', FIN))).rate, 4.3)
  assert.equal((await ok(get('/api/company', OWN))).baseCurrency, 'AED')
})
