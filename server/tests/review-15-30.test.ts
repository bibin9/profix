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
