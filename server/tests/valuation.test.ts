import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { createCompany } from '../src/company.js'
import { today } from '../src/stock.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
before(async () => ({ app, owner, teardown } = await setup()))
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const year = Number(today().slice(0, 4))
const jan1 = `${year}-01-01`, lastDec = `${year - 1}-12-15`, lastNov = `${year - 1}-11-10`
const PW = 'Valuation-2026'

/** A company of its own with one stock item, signed in as its Owner. */
async function company(id: string) {
  await createCompany(owner, { id, name: `${id} Trading`, owner: { name: 'Owner', email: `owner@${id}.example`, password: PW },
    branches: [{ code: 'DXB', name: 'Dubai', city: 'Dubai', warehouses: [{ code: 'DXB-MAIN', name: 'Dubai main' }] }] })
  const c = await login(app, `owner@${id}.example`, PW)
  const r = await send('POST', '/api/items', { sku: 'CBL-25', name: 'Cable 2.5mm', uom: 'PCS' }, c)
  assert.equal(r.statusCode, 200, r.body)
  return c
}
const adjust = (c: string, date: string, lines: { qty: number; unitCost?: string }[], reason = 'found') =>
  send('POST', '/api/adjustments', { date, wh: 'WH-DXB-MAIN', reason: lines[0]!.qty < 0 ? 'damage' : reason, lines: lines.map(l => ({ sku: 'CBL-25', ...l })) }, c)
const lastOut = async (cid: string) => (await owner.query(`SELECT unit_cost, value FROM stock_move WHERE company_id=$1 AND qty_out > 0 ORDER BY id DESC LIMIT 1`, [cid])).rows[0]
const avg = async (cid: string) => Number((await owner.query(`SELECT avg_cost FROM item_cost WHERE company_id=$1 AND sku='CBL-25'`, [cid])).rows[0].avg_cost)

test('the method is a company setting; before any stock moves it changes freely; only the Owner may change it', async () => {
  const c = await company('fifo-co')
  assert.equal((await get('/api/company', c)).json().valuation, 'average')
  assert.equal((await send('PUT', '/api/company/valuation', { method: 'average' }, c)).statusCode, 400)
  const r = await send('PUT', '/api/company/valuation', { method: 'fifo' }, c)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().valuation, 'fifo'); assert.equal(r.json().valuationFrom, null)
  // the sample company's sales role may not
  const sales = await login(app, 'aisha@marwacoast.example')
  assert.equal((await send('PUT', '/api/company/valuation', { method: 'fifo' }, sales)).statusCode, 403)
})

test('FIFO: stock leaving takes the cost of the oldest lots; the same moves under average cost differ', async () => {
  const f = await login(app, 'owner@fifo-co.example', PW)
  const a = await company('avg-co')
  for (const c of [f, a]) {
    assert.equal((await adjust(c, lastNov, [{ qty: 10, unitCost: '10' }])).statusCode, 200)
    assert.equal((await adjust(c, lastDec, [{ qty: 10, unitCost: '20' }])).statusCode, 200)
    assert.equal((await adjust(c, today(), [{ qty: -15 }])).statusCode, 200)
  }
  // FIFO: 10 at 10 and 5 at 20 = 200; what is left (5) is worth 20 each
  assert.equal(Number((await lastOut('fifo-co')).value), 200)
  assert.equal(await avg('fifo-co'), 20)
  // weighted average: 15 at 15 = 225; what is left is worth 15 each
  assert.equal(Number((await lastOut('avg-co')).value), 225)
  assert.equal(await avg('avg-co'), 15)
  // the stock value in the books matches what is left: 5 × 20 under FIFO
  const layers = (await owner.query(`SELECT sum(qty_left * unit_cost) AS v FROM cost_layer WHERE company_id='fifo-co'`)).rows[0]
  assert.equal(Number(layers.v), 100)
})

test('once stock has moved: only from 1 January of a year with no movements yet; earlier dates are then closed', async () => {
  const a = await login(app, 'owner@avg-co.example', PW)
  // it moved this year (today), so this year is too late
  let r = await send('PUT', '/api/company/valuation', { method: 'fifo' }, a)
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /start of a financial year/)
  assert.equal((await send('PUT', '/api/company/valuation', { method: 'fifo', from: `${year}-03-01` }, a)).statusCode, 400)
  assert.equal((await send('PUT', '/api/company/valuation', { method: 'fifo', from: `${year + 1}-01-01` }, a)).statusCode, 400)
  r = await send('PUT', '/api/company/valuation', { method: 'fifo', from: jan1 }, a)
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /has moved on or after/)

  // a company whose stock last moved last year changes from 1 January
  const b = await company('switch-co')
  assert.equal((await adjust(b, lastNov, [{ qty: 10, unitCost: '10' }])).statusCode, 200)
  assert.equal((await adjust(b, lastDec, [{ qty: 10, unitCost: '20' }])).statusCode, 200)
  r = await send('PUT', '/api/company/valuation', { method: 'fifo', from: jan1 }, b)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().valuationFrom, jan1)
  // what was held becomes one lot at the average (15)
  const l = (await owner.query(`SELECT qty_left, unit_cost FROM cost_layer WHERE company_id='switch-co'`)).rows
  assert.equal(l.length, 1); assert.equal(Number(l[0].qty_left), 20); assert.equal(Number(l[0].unit_cost), 15)
  // last year is closed for stock now
  r = await adjust(b, lastDec, [{ qty: 1, unitCost: '30' }])
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /closed/)
  // new lots this year; stock leaving takes the old lot first
  assert.equal((await adjust(b, today(), [{ qty: 5, unitCost: '30' }])).statusCode, 200)
  assert.equal((await adjust(b, today(), [{ qty: -22 }])).statusCode, 200)
  assert.equal(Number((await lastOut('switch-co')).value), 20 * 15 + 2 * 30)
  assert.equal(await avg('switch-co'), 30)
  // the change is audited
  const au = (await owner.query(`SELECT after FROM audit_log WHERE company_id='switch-co' AND entity='company' AND action='update'`)).rows
  assert.ok(au.some(x => x.after.valuation === 'fifo'))
})

test('FIFO landed cost: freight on goods still held raises the cost of the newest lots held', async () => {
  const { withCompany } = await import('../src/db.js')
  const { addCostToLayers } = await import('../src/stock.js')
  const { default: Decimal } = await import('decimal.js')
  // fifo-co holds 5 left of the 20-each lot; 50 of freight on them makes them 30 each
  const after = await withCompany(owner, 'fifo-co', tx => addCostToLayers(tx, 'fifo-co', 'CBL-25', new Decimal(50), new Decimal(5)))
  assert.equal(after.toNumber(), 30)
  assert.equal(await avg('fifo-co'), 30)
})
