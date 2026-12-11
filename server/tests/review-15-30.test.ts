/* Second UAT review (11 Dec), problems 15 to 30: the server side of each fix. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, string>

test('15: each bill says what it pays for; goods bought on a bill post to Inventory, an expense bill to its expense account', async () => {
  const exp = await send('POST', '/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'R15-EXP', branchId: 'BR-DXB', lines: [{ account: '6200', description: 'Freight', unitPrice: '100' }] }, FIN)
  assert.equal(exp.statusCode, 200, exp.body)
  const goods = await send('POST', '/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'R15-GDS', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '10' }] }, FIN)
  assert.equal(goods.statusCode, 200, goods.body)
  const mixed = await send('POST', '/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'R15-MIX', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '10' }, { account: '6200', description: 'Delivery', unitPrice: '5' }] }, FIN)
  assert.equal(mixed.statusCode, 200, mixed.body)
  const list = (await get('/api/purchase-bills', FIN)).json() as Row[]
  const src = (no: string) => list.find(b => b.supplierInvoiceNo === no)?.source
  assert.equal(src('R15-EXP'), 'expense')
  assert.equal(src('R15-GDS'), 'goods')
  assert.equal(src('R15-MIX'), 'mixed')
  // the postings follow the lines: stock for goods, the expense account for an expense
  const acc = async (id: string) => ((await get(`/api/journals?sourceId=${id}`, FIN)).json() as Row[]).filter(l => Number(l.debit) > 0).map(l => l.account)
  assert.ok((await acc(exp.json().id)).includes('6200'))
  assert.ok(!(await acc(exp.json().id)).includes('1300'))
  assert.ok((await acc(goods.json().id)).includes('1300'))
})

test('17: a transfer\'s dispatch and receipt both post under the transfer, so its panel can show goods in transit', async () => {
  const t = await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 4 }] }, OWN)
  assert.equal(t.statusCode, 200, t.body)
  const id = t.json().id
  assert.equal(((await get(`/api/journals?sourceId=${id}`, FIN)).json() as Row[]).length, 0) // a draft posts nothing
  assert.equal((await send('POST', `/api/transfers/${id}/dispatch`, {}, OWN)).statusCode, 200)
  const afterDispatch = (await get(`/api/journals?sourceId=${id}`, FIN)).json() as Row[]
  assert.ok(afterDispatch.some(l => l.sourceType === 'transfer_dispatch' && Number(l.debit) > 0), 'dispatch posts Dr goods in transit')
  assert.equal((await send('POST', `/api/transfers/${id}/receive`, {}, OWN)).statusCode, 200)
  const all = (await get(`/api/journals?sourceId=${id}`, FIN)).json() as Row[]
  assert.deepEqual([...new Set(all.map(l => l.sourceType))].sort(), ['transfer_dispatch', 'transfer_receipt'])
  // Dubai to Sharjah is between two branches: the receipt posts one journal in each branch (UAT 11 Dec, money figures),
  // so no journal carries an Inter-branch debit and credit that cancel out; each journal is shown under its own heading
  assert.equal(new Set(all.map(l => l.docNo)).size, 3)
})
