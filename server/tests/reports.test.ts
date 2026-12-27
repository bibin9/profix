import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, any>
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const from = `${today.slice(0, 4)}-01-01`

async function buyAndBill(supplierId: string, sku: string, qty: number, price: string, inv: string) {
  const po = await ok(send('POST', '/api/purchase-orders', { supplierId, wh: 'WH-DXB-MAIN', lines: [{ sku, qty, unitPrice: price }] }, OWN))
  await ok(send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  await ok(send('POST', `/api/purchase-orders/${po.id}/receive`, {}, OWN))
  return ok(send('POST', '/api/purchase-bills', { supplierId, supplierInvoiceNo: inv, poId: po.id, lines: [{ poLineNo: 1, qty }] }, FIN))
}

test('a month of trading: purchases (local, imported, expense), sales in Dubai and Sharjah, an export, a return', async () => {
  const local = await buyAndBill('s2', 'LED-12', 100, '22', 'CCI-501')
  assert.equal(local.vat, '110.00')
  const imp = await buyAndBill('s1', 'FLD-50', 50, '40', 'BW-2026-88') // overseas: reverse charge
  assert.equal(imp.reverseChargeVat, '100.00'); assert.equal(imp.total, '2000.00')
  await ok(send('POST', '/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'LB-77', branchId: 'BR-DXB', lines: [{ account: '6200', description: 'Delivery van hire', unitPrice: '500' }] }, FIN))
  const dxb = await ok(send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10 }] }, OWN))
  assert.deepEqual([dxb.subtotal, dxb.vat], ['380.00', '19.00'])
  await ok(send('POST', `/api/sales-invoices/${dxb.id}/deliver`, {}, OWN))
  await ok(send('POST', `/api/sales-invoices/${dxb.id}/credit-note`, { reason: 'Two panels returned', lines: [{ lineNo: 1, qty: 2, returnQty: 2 }] }, FIN))
  const shj = await ok(send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 2 }] }, OWN))
  assert.deepEqual([shj.subtotal, shj.vat], ['76.00', '3.80'])
  await owner.query(`UPDATE party SET vat_treatment='zero', country='OM' WHERE company_id='marwa' AND id='c11'`)
  const exp = await ok(send('POST', '/api/sales-invoices', { customerId: 'c11', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5 }] }, OWN))
  assert.deepEqual([exp.subtotal, exp.vat], ['190.00', '0.00'])
})

test('Profit & Loss: revenue, cost of sales, gross profit, expenses and the result; by branch too', async () => {
  const pl = await ok(get(`/api/reports/profit-loss?from=${from}&to=${today}`, FIN))
  const sec = Object.fromEntries(pl.sections.map((s: Row) => [s.title, s]))
  assert.equal(sec.Revenue.total, '570.00') // 380 - 76 returned + 76 + 190
  assert.equal(sec['Cost of sales'].total, '176.00') // 8 panels delivered and kept, at 22
  assert.equal(pl.grossProfit, '394.00'); assert.equal(pl.grossMarginPct, 69.1)
  assert.equal(sec.Expenses.total, '500.00'); assert.deepEqual(sec.Expenses.rows.map((r: Row) => r.code), ['6200'])
  assert.equal(pl.netProfit, '-106.00'); assert.equal(pl.result, 'loss')
  // Sharjah alone: one sale, nothing delivered yet.
  const shj = await ok(get(`/api/reports/profit-loss?from=${from}&to=${today}&branch=BR-SHJ`, FIN))
  assert.equal(shj.netProfit, '76.00')
  // Before this year nothing happened.
  assert.equal((await ok(get(`/api/reports/profit-loss?from=2020-01-01&to=2020-12-31`, OWN))).netProfit, '0.00')
})

test('Balance Sheet: assets equal liabilities plus equity, with this year\'s result inside equity', async () => {
  const bs = await ok(get(`/api/reports/balance-sheet?asOf=${today}`, FIN))
  assert.equal(bs.balanced, true, JSON.stringify(bs)); assert.equal(bs.difference, '0.00')
  assert.equal(bs.totalAssets, bs.totalLiabilitiesAndEquity)
  const eq = bs.sections.find((s: Row) => s.title === 'Equity')
  assert.equal(eq.rows.find((r: Row) => r.name === 'Profit for the year to date').amount, '-106.00')
  const liab = bs.sections.find((s: Row) => s.title === 'Liabilities')
  assert.ok(liab.rows.some((r: Row) => r.code === '2100')) // suppliers are owed
  // A branch's own balance sheet need not balance by itself (inter-branch), but is available.
  assert.equal((await get('/api/reports/balance-sheet?branch=BR-SHJ', FIN)).statusCode, 200)
})

test('VAT return (VAT 201): box 1 by emirate, zero-rated, reverse charge, expenses, and the net; agrees with the ledger', async () => {
  const v = await ok(get(`/api/reports/vat-return?from=${from}&to=${today}`, FIN))
  const e = Object.fromEntries(v.box1.map((x: Row) => [x.emirate, [x.amount, x.vat]]))
  assert.deepEqual(e.DU, ['304.00', '15.20']) // 380 less the 76 credit note
  assert.deepEqual(e.SH, ['76.00', '3.80'])
  assert.deepEqual(e.AZ, ['0.00', '0.00'])
  assert.deepEqual(v.box3, { amount: '2000.00', vat: '100.00' })
  assert.deepEqual(v.box4, { amount: '190.00' })
  assert.deepEqual(v.box8, { amount: '2570.00', vat: '119.00' })
  assert.deepEqual(v.box9, { amount: '2700.00', vat: '135.00' })
  assert.deepEqual(v.box10, { amount: '2000.00', vat: '100.00' })
  assert.deepEqual([v.box12, v.box13, v.box14, v.result], ['119.00', '235.00', '-116.00', 'refundable'])
  assert.equal(v.ledger.agrees, true, JSON.stringify(v)); assert.deepEqual(v.warnings, [])
  assert.equal((await get(`/api/reports/vat-return?from=${today}&to=${from}`, FIN)).statusCode, from === today ? 200 : 400)
})

// UAT 26 Dec: a figure on the return opens the documents behind it
test('VAT return: the documents behind every box add up to the box, and only the user who may see the return can read them', async () => {
  const v = await ok(get(`/api/reports/vat-return?from=${from}&to=${today}`, FIN))
  const docs = async (q: string) => (await ok(get(`/api/reports/vat-return/documents?from=${from}&to=${today}&${q}`, FIN))).documents as { docNo: string; doc: string; amount: string; vat: string }[]
  const sum = (d: { amount: string; vat: string }[], k: 'amount' | 'vat') => (d.reduce((s, x) => s + Math.round(Number(x[k]) * 100), 0) / 100).toFixed(2)
  for (const e of v.box1 as Row[]) {
    const d = await docs(`box=1&emirate=${e.emirate}`)
    assert.deepEqual([sum(d, 'amount'), sum(d, 'vat')], [e.amount, e.vat], `box 1 ${e.emirate}`)
  }
  assert.deepEqual([...new Set((await docs('box=1&emirate=DU')).map(d => d.doc))].sort(), ['credit-note', 'invoice'], 'a credit note is listed and taken off')
  for (const b of ['3', '9', '10']) { const d = await docs(`box=${b}`); assert.deepEqual([sum(d, 'amount'), sum(d, 'vat')], [v[`box${b}`].amount, v[`box${b}`].vat], `box ${b}`); assert.ok(d.every(x => x.docNo)) }
  assert.equal(sum(await docs('box=4'), 'amount'), v.box4.amount)
  assert.equal((await get(`/api/reports/vat-return/documents?from=${from}&to=${today}&box=99`, FIN)).statusCode, 400)
  for (const c of [SAL, WH, HR]) assert.equal((await get(`/api/reports/vat-return/documents?from=${from}&to=${today}&box=9`, c)).statusCode, 403)
})

test('only finance sees financial statements; a user limited to some branches must pick one, and cannot run the VAT return', async () => {
  for (const c of [SAL, WH, HR]) {
    assert.equal((await get('/api/reports/profit-loss', c)).statusCode, 403)
    assert.equal((await get('/api/reports/balance-sheet', c)).statusCode, 403)
    assert.equal((await get(`/api/reports/vat-return?from=${from}&to=${today}`, c)).statusCode, 403)
  }
  // Give the finance role to a user who only has Sharjah.
  await owner.query(`UPDATE app_user SET role_id='finance' WHERE company_id='marwa' AND email='yousuf@marwacoast.example'`)
  assert.equal((await get('/api/reports/profit-loss', WH)).statusCode, 400)
  assert.equal((await get('/api/reports/profit-loss?branch=BR-DXB', WH)).statusCode, 403)
  assert.equal((await get('/api/reports/profit-loss?branch=BR-SHJ', WH)).statusCode, 200)
  assert.equal((await get(`/api/reports/vat-return?from=${from}&to=${today}`, WH)).statusCode, 403)
  assert.equal((await get(`/api/reports/vat-return/documents?from=${from}&to=${today}&box=9`, WH)).statusCode, 403)
})
