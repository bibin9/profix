/**
 * 26 Dec: goods written off on a transfer leave the item's quantity and stock value. The loss was posted, but the item went on
 * counting the goods, so its value and average stayed too high and the stock check on Home never agreed with the ledger again.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
// the screens' own code, loaded as it is (its imports follow the browser build, not the server's)
const { buildIndex, avgCostAsOf } = await import(new URL('../../src/lib/engine.ts', import.meta.url).href) as { buildIndex: (d: unknown) => unknown; avgCostAsOf: (i: unknown, sku: string, asOf: string) => number }
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, OWN = '', FIN = '', WH = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  ;[OWN, FIN, WH] = await Promise.all(['layla', 'arjun', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
})
after(async () => teardown?.())
const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) })
const post = async (url: string, payload: object, c = OWN) => { const r = await call('POST', url, c, payload); assert.equal(r.statusCode, 200, `${url} ${r.body}`); return r.json() as Row }
const get = async (url: string, c = OWN) => { const r = await call('GET', url, c); assert.equal(r.statusCode, 200, r.body); return r.json() }
const cost = async (sku: string) => { const r = (await owner.query<Row>('SELECT qty, avg_cost, book_value FROM item_cost WHERE company_id=$1 AND sku=$2', ['marwa', sku])).rows[0]!; return { qty: Number(r.qty), avg: Number(r.avg_cost), book: Number(r.book_value) } }
const stockCheck = async () => ((await get('/home/data-checks', FIN)).checks as Row[]).find(c => c.id === 'stock')!
const agrees = async (why: string) => { const c = await stockCheck(); assert.equal(c.ok, true, `${why}: ${JSON.stringify(c)}`); assert.equal(c.books, c.ledger) }
/** the average the screens work out from the moves and value changes the server sends */
const screenAvg = async (sku: string, valuation = 'average') => {
  const kinds: Row = { opening: 'OPENING', receipt: 'RECEIPT', issue: 'ISSUE', adjust_in: 'ADJUST_IN', adjust_out: 'ADJUST_OUT', transfer_out: 'TRANSFER_OUT', transfer_in: 'TRANSFER_IN' }
  const moves = (await owner.query<Row>(`SELECT id, sku, wh, kind, qty_in - qty_out AS qty, unit_cost, to_char(move_date,'YYYY-MM-DD') AS date, doc_type, doc_id FROM stock_move WHERE company_id='marwa' AND sku=$1 ORDER BY id`, [sku])).rows
  const adj = (await get('/stock-cost-adjustments', FIN) as Row[]).filter(a => a.sku === sku)
  const blank = new Proxy({} as Row, { get: (t, k) => t[k as string] ?? [] })
  Object.assign(blank, { company: { valuation }, items: [{ sku, cost: 0 }],
    movements: moves.map((m, i) => ({ id: String(m.id), srvId: Number(m.id), seq: i, sku, wh: m.wh, kind: kinds[m.kind], qty: Number(m.qty), unitCost: Number(m.unit_cost), date: m.date, docType: m.doc_type, docId: m.doc_id })),
    costAdjustments: adj.map(a => ({ date: a.date, sku, amount: Number(a.amount), qty: Number(a.qty), afterMoveId: Number(a.afterMoveId), source: a.sourceType, docNo: a.docNo })) })
  return avgCostAsOf(buildIndex(blank), sku, '2099-01-01')
}
const item = async (sku: string, more: object = {}) => post('/items', { brand: 'Generic', sku, name: `Write-off ${sku}`, uom: 'PCS', kind: 'stock', salePrice: '30', ...more })
const stockUp = (sku: string, qty: number, unitCost: number) => post('/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku, qty, unitCost }] })
const send = async (sku: string, qty: number) => { const t = await post('/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku, qty }] }); await post(`/transfers/${t.id}/dispatch`, {}); return t }
const short = (id: string, got: number, lost: number) => post(`/transfers/${id}/receive`, { lines: [{ lineNo: 1, qty: got, short: lost, shortReason: 'Broken on the road' }] }, WH)

test('sent 10, 7 arrive, 3 are short: 2 written off leave quantity and value, 1 goes back; the stock check agrees at every step', async () => {
  await item('WO-1'); await stockUp('WO-1', 20, 10); await agrees('before')
  const t = await send('WO-1', 10)
  await agrees('on the way')
  await short(t.id, 7, 3); await agrees('short')
  assert.deepEqual(await cost('WO-1'), { qty: 20, avg: 10, book: 200 })
  await post(`/transfers/${t.id}/write-off`, { reason: 'Broken', lines: [{ lineNo: 1, qty: 2 }] }, FIN)
  assert.deepEqual(await cost('WO-1'), { qty: 18, avg: 10, book: 180 }); await agrees('written off')
  await post(`/transfers/${t.id}/return`, { reason: 'Back', lines: [{ lineNo: 1, qty: 1 }] })
  assert.deepEqual(await cost('WO-1'), { qty: 18, avg: 10, book: 180 }); await agrees('returned')
  // the next purchase is averaged over what is really held: (18 x 10 + 18 x 20) / 36
  await stockUp('WO-1', 18, 20)
  assert.equal((await cost('WO-1')).avg, 15); assert.equal(await screenAvg('WO-1'), 15)
})

test('bought dearer while they were on the road: the goods leave at the value they were sent at, the rest keeps its own', async () => {
  await item('WO-2'); await stockUp('WO-2', 10, 10)
  const t = await send('WO-2', 4); await stockUp('WO-2', 10, 20); await short(t.id, 2, 2)
  await post(`/transfers/${t.id}/write-off`, { reason: 'Broken' }, FIN)
  const c = await cost('WO-2')
  assert.equal(c.qty, 18); assert.equal(c.book, 280); assert.ok(Math.abs(c.qty * c.avg - c.book) < 0.01)
  assert.ok(Math.abs((await screenAvg('WO-2')) - c.avg) < 0.0001); await agrees('dearer')
  // the last units take everything out: nothing is left in the books
  await post('/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'WO-2', qty: 2 }] }).then(async b => { await post(`/transfers/${b.id}/dispatch`, {}); await post(`/transfers/${b.id}/receive`, {}) })
  await post('/adjustments', { wh: 'WH-DXB-MAIN', reason: 'damage', notes: 'Fire', lines: [{ sku: 'WO-2', qty: -18 }] })
  assert.deepEqual([(await cost('WO-2')).qty, (await cost('WO-2')).book], [0, 0]); await agrees('empty')
})

test('all of it lost, and a numbered item: the units are written off, not on the way for good', async () => {
  await item('WO-3', { serialTracked: true, serialPrefix: 'WOX' }); await stockUp('WO-3', 3, 100)
  const t = await send('WO-3', 3); await short(t.id, 1, 2)
  await post(`/transfers/${t.id}/write-off`, { reason: 'Stolen', lines: [{ lineNo: 1, qty: 1 }] }, FIN)
  const s = async () => (await get('/serials?sku=WO-3')).rows.map((r: Row) => r.status).sort()
  assert.deepEqual(await s(), ['in_stock', 'in_transit', 'out'])
  await post(`/transfers/${t.id}/write-off`, { reason: 'Stolen' }, FIN)
  assert.deepEqual(await s(), ['in_stock', 'out', 'out']); assert.equal((await cost('WO-3')).book, 100); await agrees('numbered')
  assert.equal((await call('POST', `/transfers/${t.id}/write-off`, FIN, { reason: 'Again' })).statusCode, 409)
})

test('what was written off before this change is taken off once by the migration, and the screens follow', async () => {
  // as it stood: the goods still counted in the item, no value change recorded
  const was = { a: await cost('WO-1'), b: await cost('WO-3') }
  await owner.query(`UPDATE item_cost c SET avg_cost = round((c.qty*c.avg_cost + w.v)/(c.qty + w.q), 4), qty = c.qty + w.q, book_value = c.book_value + w.v
    FROM (SELECT sku, sum(written_off_qty) q, sum(written_off_value) v FROM transfer_line WHERE company_id='marwa' GROUP BY sku HAVING sum(written_off_qty) > 0) w WHERE c.company_id='marwa' AND c.sku=w.sku`)
  await owner.query('TRUNCATE item_cost_adjust')
  await owner.query(`UPDATE item_serial SET status='in_transit', out_kind=NULL, transit_doc=out_doc_id WHERE sku='WO-3' AND status='out'`)
  assert.equal((await stockCheck()).ok, false)
  const sql = readFileSync(new URL('../migrations/300_transfer_write_off_value.sql', import.meta.url), 'utf8').replace(/ALTER TABLE item_cost_adjust[^;]*;/g, '')
  await owner.query(sql)
  await agrees('after the migration')
  const a = await cost('WO-1'), b = await cost('WO-3')
  assert.deepEqual([a.qty, a.book], [was.a.qty, was.a.book]); assert.deepEqual(b, was.b)
  assert.ok(Math.abs((await screenAvg('WO-1')) - a.avg) < 0.001)
  assert.deepEqual((await get('/serials?sku=WO-3')).rows.map((r: Row) => r.status).sort(), ['in_stock', 'out', 'out'])
})

test('FIFO: the oldest lots go, and the open lots still add up to the item\'s value', async () => {
  await owner.query(`UPDATE company SET valuation='fifo' WHERE id='marwa'`)
  const lots = async (sku: string) => Number((await owner.query<Row>(`SELECT round(sum(qty_left*unit_cost),2) AS v FROM cost_layer WHERE company_id='marwa' AND sku=$1`, [sku])).rows[0]!.v)
  await item('WO-F'); await stockUp('WO-F', 10, 10); await stockUp('WO-F', 10, 20)
  const t = await send('WO-F', 5); await short(t.id, 3, 2)
  await post(`/transfers/${t.id}/write-off`, { reason: 'Broken' }, FIN)
  const c = await cost('WO-F')
  assert.equal(c.qty, 18); assert.ok(Math.abs((await lots('WO-F')) - c.book) < 0.02, `${await lots('WO-F')} ${c.book}`)
  assert.ok(Math.abs((await screenAvg('WO-F', 'fifo')) - c.avg) < 0.001, `${await screenAvg('WO-F', 'fifo')} ${c.avg}`); await agrees('fifo')
})
