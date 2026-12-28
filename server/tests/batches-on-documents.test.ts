import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

// 28 Dec (client: the posted purchase bill did not say which batches it brought in): a bill, a sales return, a purchase return
// and a transfer give the batches of each line, as a goods receipt does.
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', sku = ''
const DXB = 'WH-DXB-MAIN', SHJ = 'WH-SHJ'
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const get = (url: string, cookie = OWN) => app.inject({ method: 'GET', url: `/api${url}`, headers: { cookie } })
const send = async (method: 'POST' | 'PUT', url: string, payload: object = {}, cookie = OWN) => { const r = await app.inject({ method, url: `/api${url}`, payload, headers: { cookie } }); assert.equal(r.statusCode, 200, `${url} ${r.body}`); return r.json() as Row }
const lots = (l: Row) => (l.batches as Row[] | undefined)?.map(b => [b.batchNo, Number(b.qty), b.expiryDate])
const lot = (batchNo: string, qty: number, exp: number) => ({ batchNo, qty, expiryDate: day(exp) })
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!
  await send('PUT', '/settings/batches', { batchTracking: true })
  sku = (await send('POST', '/items', { brand: 'Generic', name: 'Contact cement 1L', uom: 'PCS', category: 'Accessories', salePrice: '18', stdCost: '9', batchTracked: true, hasExpiry: true })).sku
})
after(async () => teardown?.())

test('a direct bill gives each line its own batches, also for the same item twice, and none for other items', async () => {
  const b = await send('POST', '/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'LOTS-1', wh: DXB, lines: [
    { sku, qty: 30, unitPrice: '9', batches: [lot('A1', 10, 90), lot('A2', 20, 120)] }, { sku: 'LED-12', qty: 2, unitPrice: '30' }, { sku, qty: 5, unitPrice: '8', batches: [lot('A3', 5, 60)] }] }, FIN)
  const ls = (await get(`/purchase-bills/${b.id}/lines`, FIN)).json() as Row[]
  assert.deepEqual(ls.map(lots), [[['A1', 10, day(90)], ['A2', 20, day(120)]], undefined, [['A3', 5, day(60)]]])
  assert.equal((await get(`/purchase-bills/${b.id}/lines`, SAL)).statusCode, 403)
})

test('a bill of an order leaves the batches to its goods receipt', async () => {
  const po = await send('POST', '/purchase-orders', { supplierId: 's4', wh: DXB, lines: [{ sku, qty: 8, unitPrice: '9' }] }, FIN)
  await send('POST', `/purchase-orders/${po.id}/confirm`, {}, FIN)
  await send('POST', `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 8, batches: [lot('G1', 8, 30)] }] })
  const b = await send('POST', '/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'LOTS-2', poId: po.id, lines: [{ poLineNo: 1, qty: 8 }] }, FIN)
  assert.equal(((await get(`/purchase-bills/${b.id}/lines`, FIN)).json() as Row[])[0]!.batches, undefined)
  // sent back to the supplier: the batches that left, the soonest to expire first
  const r = await send('POST', '/purchase-returns', { poId: po.id, reason: 'Damaged tins', lines: [{ lineNo: 1, qty: 3 }] })
  const list = (await get('/purchase-returns')).json() as Row[], mine = list.find(x => x.poId === po.id)!
  assert.ok(r); assert.deepEqual(lots(mine.lines[0]), [['G1', 3, day(30)]])
  assert.deepEqual((await get(`/purchase-returns/${mine.id}`)).json(), mine)
})

test('a sales return gives the batches that came back; a transfer those it sent, once dispatched', async () => {
  const c = await send('POST', '/credit-notes', { customerId: 'c1', wh: DXB, reason: 'Surplus', lines: [{ sku, qty: 5, unitPrice: '18', returnQty: 5, returnBatches: [lot('R1', 4, 60), lot('R2', 1, 61)] }] }, FIN)
  const n = ((await get('/credit-notes')).json() as Row[]).find(x => x.id === c.id)!
  assert.deepEqual(lots(n.lines[0]), [['R1', 4, day(60)], ['R2', 1, day(61)]])
  const t = await send('POST', '/transfers', { fromWh: DXB, toWh: SHJ, lines: [{ sku, qty: 7 }, { sku: 'LED-12', qty: 1 }] })
  assert.equal((await get(`/transfers/${t.id}`)).json().lines[0].batches, null)
  await send('POST', `/transfers/${t.id}/dispatch`)
  const one = (await get(`/transfers/${t.id}`)).json() as Row
  assert.deepEqual(lots(one.lines[0]), [['G1', 5, day(30)], ['A3', 2, day(60)]]); assert.equal(one.lines[1].batches, null)
  assert.deepEqual(((await get('/transfers?full=1')).json() as Row[]).find(x => x.id === t.id)!.lines, one.lines)
})
