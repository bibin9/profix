import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { allowCurrencies, setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* Base currency (9 Dec): chosen when a company is created; everything is booked in it; another currency may still be
   used on a document; bank accounts may be kept in other currencies and only take money in their own currency;
   the base currency locks after the first posting. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup()); await allowCurrencies(owner)
  const c = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const day = (n: number) => { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

let USDCO = ''
test('a new company is created with the base currency chosen; its banks, parties and the Currencies list follow it', async () => {
  // existing companies keep AED
  const marwa = await ok(get('/api/company', OWN))
  assert.equal(marwa.baseCurrency, 'AED'); assert.equal(marwa.baseCurrencyLocked, true)
  const body = { name: 'Gulf Dollar Trading', baseCurrency: 'usd', owner: { name: 'Sami Nasser', email: 'sami@gulfdollar.example', password: 'Dollar-books-2026' }, branch: { code: 'JAF', name: 'JAFZA', city: 'Jebel Ali' } }
  assert.equal((await send('/api/companies', { ...body, baseCurrency: 'US' }, OWN)).statusCode, 400, 'a currency is a 3-letter code')
  assert.equal((await send('/api/companies', body, FIN)).statusCode, 403, 'only an Owner adds a company')
  const r = await ok(send('/api/companies', body, OWN))
  assert.equal(r.baseCurrency, 'USD')
  USDCO = await login(app, 'sami@gulfdollar.example', 'Dollar-books-2026')
  const me = await ok(get('/api/auth/me', USDCO))
  assert.equal(me.company.base_currency, 'USD')
  const co = await ok(get('/api/company', USDCO))
  assert.equal(co.baseCurrency, 'USD'); assert.equal(co.baseCurrencyLocked, false, 'nothing posted yet')
  const banks = await ok(get('/api/bank-accounts', USDCO))
  assert.ok(banks.length >= 1); assert.ok(banks.every((b: { currency: string }) => b.currency === 'USD'), 'the starting bank is in USD')
  const nb = await ok(send('/api/bank-accounts', { bankName: 'Citibank', accountNo: '880011' }, USDCO))
  assert.equal(nb.currency, 'USD', 'a new bank defaults to the base currency'); assert.equal(nb.balanceFx, null)
  const cust = await ok(send('/api/customers', { name: 'Harbour Marine Supplies' }, USDCO))
  assert.equal(cust.currency, 'USD', 'a new customer defaults to the base currency')
  const vals = await ok(get('/api/list-values', USDCO))
  assert.ok(vals.some((v: { list: string; code: string }) => v.list === 'currency' && v.code === 'USD'))
  // the base currency has no rate; AED, now a foreign currency, has one
  assert.equal((await send('/api/fx-rates', { currency: 'USD', date: day(-1), rate: '1' }, USDCO, 'PUT')).statusCode, 409)
  await ok(send('/api/fx-rates', { currency: 'AED', date: day(-1), rate: '0.272294' }, USDCO, 'PUT'))
  // the first company is untouched
  assert.equal((await ok(get('/api/company', OWN))).baseCurrency, 'AED')
})

test('the base currency can change until the first posting, then it is locked (the database refuses too)', async () => {
  const s = await ok(send('/api/company/base-currency', { currency: 'EUR' }, USDCO, 'PUT'))
  assert.equal(s.baseCurrency, 'EUR')
  assert.ok((await ok(get('/api/bank-accounts', USDCO))).every((b: { currency: string }) => b.currency === 'EUR'), 'banks follow before anything is posted')
  assert.equal((await ok(get('/api/customers', USDCO))).rows?.[0]?.currency ?? 'EUR', 'EUR')
  await ok(send('/api/company/base-currency', { currency: 'USD' }, USDCO, 'PUT'))
  // only the settings right may change it
  assert.equal((await send('/api/company/base-currency', { currency: 'GBP' }, FIN, 'PUT')).statusCode, 403)
  // a sale: a service item, invoiced in the base currency, posts to the ledger
  await ok(send('/api/lists/item_category', { name: 'Services' }, USDCO))
  const it = await ok(send('/api/items', { name: 'Hull survey', uom: 'PCS', category: 'Services', salePrice: '500', kind: 'service' }, USDCO))
  const cust = (await ok(get('/api/customers', USDCO)))
  const cid = (cust.rows ?? cust)[0].id
  const inv = await ok(send('/api/sales-invoices', { customerId: cid, wh: 'WH-JAF-MAIN', lines: [{ sku: it.sku, qty: 1, unitPrice: '500' }] }, USDCO))
  assert.equal(inv.currency, null, 'an invoice in the base currency carries no foreign tag')
  assert.equal(Number(inv.total), 525)
  // the same sale in AED is converted to USD at the rate
  const aed = await ok(send('/api/sales-invoices', { customerId: cid, wh: 'WH-JAF-MAIN', lines: [{ sku: it.sku, qty: 1, unitPrice: '136.15' }], fx: { currency: 'AED', rate: '0.272294' } }, USDCO))
  assert.equal(aed.currency, 'AED'); assert.equal(Number(aed.fxRate), 0.272294)
  const co = await ok(get('/api/company', USDCO))
  assert.equal(co.baseCurrencyLocked, true)
  const r = await send('/api/company/base-currency', { currency: 'AED' }, USDCO, 'PUT')
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /locked/)
  await assert.rejects(owner.query(`UPDATE company SET base_currency='AED' WHERE id='gulf-dollar-trading'`), /cannot change after the first posting/)
})

test('a bank kept in a foreign currency: opening balance in its currency at a rate, balance in both currencies, only its own currency in and out', async () => {
  assert.equal((await send('/api/bank-accounts', { bankName: 'Mashreq USD', accountNo: '019100900', currency: 'USD', openingBalance: '1000' }, FIN)).statusCode, 400, 'a rate is needed for a foreign opening balance')
  const usd = await ok(send('/api/bank-accounts', { bankName: 'Mashreq USD', accountNo: '019100900', currency: 'USD', openingBalance: '1000', openingRate: '3.6725' }, FIN))
  assert.equal(usd.currency, 'USD'); assert.equal(Number(usd.balance), 3672.5); assert.equal(Number(usd.balanceFx), 1000)
  // a normal (AED) receipt cannot go into the USD bank
  const r = await send('/api/customer-receipts', { customerId: 'c1', date: day(0), bankAccount: usd.account, amount: '100' }, FIN)
  assert.equal(r.statusCode, 409, r.body); assert.match(r.json().message, /kept in USD/)
  // nor a manual AED journal
  const j = await send('/api/journals', { narration: 'Bank charges', branchId: 'BR-DXB', lines: [{ account: '6300', debit: '10' }, { account: usd.account, credit: '10' }] }, FIN)
  assert.equal(j.statusCode, 409, j.body)
  // a USD invoice, received in USD into the USD bank: the bank grows by the USD amount, the books in AED at the day's rate
  await ok(send('/api/fx-rates', { currency: 'USD', date: day(-1), rate: '3.6725' }, FIN, 'PUT'))
  const v = await ok(send('/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '36.725' }], fx: { currency: 'USD', rate: '3.6725' } }, OWN))
  assert.equal(v.currency, 'USD')
  const rc = await ok(send('/api/customer-receipts/foreign', { invoiceId: v.id, amount: '10', rate: '3.70', bankAccount: usd.account }, FIN))
  assert.equal(rc.received, '37.00')
  // an EUR receipt cannot go into the USD bank
  const e = await ok(send('/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }], fx: { currency: 'EUR', rate: '4.00' } }, OWN))
  assert.equal((await send('/api/customer-receipts/foreign', { invoiceId: e.id, amount: '5', rate: '4.00', bankAccount: usd.account }, FIN)).statusCode, 409)
  const after = (await ok(get('/api/bank-accounts', FIN))).find((b: { id: string }) => b.id === usd.id)
  assert.equal(Number(after.balanceFx), 1010); assert.equal(Number(after.balance), 3709.5)
  assert.equal(after.baseCurrency, 'AED')
  // with postings, its currency stays
  const ch = await send(`/api/bank-accounts/${usd.id}`, { ...after, currency: 'EUR', version: after.version }, FIN, 'PUT')
  assert.equal(ch.statusCode, 409, ch.body)
  // the sales role still cannot see bank accounts
  assert.equal((await get('/api/bank-accounts', SAL)).statusCode, 403)
})
