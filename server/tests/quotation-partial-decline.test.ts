import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 21 Dec (client: "can the customer decline partially? one line accepted, one declined, 10 accepted 5 declined"): on
   accepting, lines are declined in full or in part with a reason. The order carries only what was accepted; the
   quotation keeps what was declined; the declined lines are lost sales, by reason. */

let app: FastifyInstance, teardown: () => Promise<void>
let SAL = '', HR = '', WH = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['aisha', 'mariam', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  SAL = c[0]!; HR = c[1]!; WH = c[2]!
})
after(async () => teardown?.())

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as Row }
const quote = async () => {
  const q = await ok(req('POST', '/api/quotations', SAL, { customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 15, price: 40 }, { sku: 'MCB-32', qty: 4, price: 25 }, { sku: 'TUB-T8', qty: 6, price: 12 }] }))
  assert.equal(q.status, 'ready')
  return q
}
const lineNo = (q: Row, sku: string) => (q.lines as Row[]).find(l => l.sku === sku)!.lineNo as number

test('10 of 15 accepted, a whole line declined: the order has the accepted quantities; the quotation keeps the declines', async () => {
  const q = await quote()
  const so = await ok(req('POST', `/api/quotations/${q.id}/convert`, SAL, { declines: [
    { lineNo: lineNo(q, 'LED-12'), qty: 5, reason: 'Customer has stock' }, { lineNo: lineNo(q, 'MCB-32'), qty: 4, reason: 'Price too high' }] }))
  const lines = so.lines as Row[]
  assert.equal(lines.length, 2)
  assert.equal(Number(lines.find(l => l.sku === 'LED-12')!.qty), 10)
  assert.equal(Number(lines.find(l => l.sku === 'TUB-T8')!.qty), 6)
  assert.equal(lines.find(l => l.sku === 'MCB-32'), undefined)
  // the order's net is the quoted net of what was accepted: 10/15 of the LED line and the whole tube line
  const net = (sku: string) => Number((q.lines as Row[]).find(l => l.sku === sku)!.net)
  assert.equal(lines.reduce((a, l) => a + Number(l.net), 0).toFixed(2), (net('LED-12') * 10 / 15 + net('TUB-T8')).toFixed(2))
  const after = await ok(req('GET', `/api/quotations/${q.id}`, SAL))
  assert.equal(after.status, 'accepted')
  const d = after.declines as Row[]
  assert.equal(d.length, 2)
  assert.deepEqual(d.map(x => [x.sku, Number(x.qty), Number(x.value).toFixed(2), x.reason]), [['LED-12', 5, (net('LED-12') * 5 / 15).toFixed(2), 'Customer has stock'], ['MCB-32', 4, net('MCB-32').toFixed(2), 'Price too high']])
  const rep = await ok(req('GET', '/api/quotations/declined', SAL))
  assert.ok((rep.rows as Row[]).some(r => r.docNo === q.docNo && r.sku === 'MCB-32'))
  assert.ok((rep.byReason as Row[]).some(r => r.reason === 'Price too high' && Number(r.value) >= net('MCB-32')))
})

test('refused: more than quoted, a line not on it, no reason, every line in full; nothing is accepted', async () => {
  const q = await quote()
  const bad = async (declines: object[], msg: RegExp) => { const r = await req('POST', `/api/quotations/${q.id}/convert`, SAL, { declines }); assert.equal(r.statusCode, 400, r.body); assert.match(r.body, msg) }
  await bad([{ lineNo: lineNo(q, 'LED-12'), qty: 16, reason: 'too many' }], /more than quoted/)
  await bad([{ lineNo: 99, qty: 1, reason: 'not there' }], /not on this quotation/)
  await bad([{ lineNo: lineNo(q, 'LED-12'), qty: 1, reason: '' }], /Say why/)
  await bad((q.lines as Row[]).map(l => ({ lineNo: l.lineNo, qty: Number(l.qty), reason: 'Bought elsewhere' })), /Mark the quotation as lost/)
  assert.equal((await ok(req('GET', `/api/quotations/${q.id}`, SAL))).status, 'ready')
})

test('no declines: the order copies the quotation as before', async () => {
  const q = await quote()
  const so = await ok(req('POST', `/api/quotations/${q.id}/convert`, SAL, {}))
  assert.equal((so.lines as Row[]).length, 3)
  assert.deepEqual((await ok(req('GET', `/api/quotations/${q.id}`, SAL))).declines, [])
})

test('roles: HR cannot see the declined report; the Sharjah storekeeper cannot accept', async () => {
  assert.equal((await req('GET', '/api/quotations/declined', HR)).statusCode, 403)
  const q = await quote()
  assert.ok([403, 404].includes((await req('POST', `/api/quotations/${q.id}/convert`, WH, { declines: [] })).statusCode))
})
