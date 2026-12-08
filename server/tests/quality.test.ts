import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Quality inspections and non-conformance reports on the server (functionality list, item 3). */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const onHand = async (sku: string, wh: string) => Number(((await get(`/api/stock?sku=${sku}&wh=${wh}`, OWN)).json() as Row[])[0]?.onHand ?? 0)
const receive = async (wh: string, sku: string, qty: number) => {
  const po = (await send('/api/purchase-orders', { supplierId: 's1', wh, lines: [{ sku, qty, unitPrice: '20' }] }, FIN)).json().id
  assert.equal((await send(`/api/purchase-orders/${po}/confirm`, {}, FIN)).statusCode, 200)
  const r = await send(`/api/purchase-orders/${po}/receive`, {}, OWN)
  assert.equal(r.statusCode, 200, r.body)
  return po as string
}

let shjReceipt: Row
test('receipts waiting for inspection, by the user\'s branches; a lighting lot is inspected, partly rejected, and an NCR opens', async () => {
  await receive('WH-SHJ', 'LED-12', 40)
  await receive('WH-DXB-MAIN', 'LED-18', 10)
  const all = (await get('/api/quality', OWN)).json()
  assert.ok(all.waiting.some((w: Row) => w.sku === 'LED-12' && w.wh === 'WH-SHJ'))
  assert.ok(all.waiting.some((w: Row) => w.sku === 'LED-18' && w.wh === 'WH-DXB-MAIN'))
  const mine = (await get('/api/quality', WH)).json()
  assert.ok(mine.waiting.every((w: Row) => w.wh === 'WH-SHJ')); assert.equal(mine.canInspect, true)
  assert.equal((await get('/api/quality', SAL)).json().canInspect, false)
  shjReceipt = mine.waiting.find((w: Row) => w.sku === 'LED-12')
  const base = { type: 'Incoming', receiptId: shjReceipt.receiptId, sku: 'LED-12' }
  // sales and finance cannot inspect; a reading is needed; a failed reading needs rejected units
  assert.equal((await send('/api/quality/inspections', { ...base, readings: {} }, SAL)).statusCode, 403)
  assert.equal((await send('/api/quality/inspections', { ...base, readings: {} }, FIN)).statusCode, 403)
  const noRead = await send('/api/quality/inspections', { ...base, readings: { 'Power draw': 99 } }, WH)
  assert.equal(noRead.statusCode, 400); assert.match(noRead.json().message, /Light output/)
  const failNoRej = await send('/api/quality/inspections', { ...base, readings: { 'Light output': 82, 'Power draw': 99, 'Light-up test': true, Housing: true } }, WH)
  assert.equal(failNoRej.statusCode, 400); assert.match(failNoRej.json().message, /Light output/)
  assert.equal((await send('/api/quality/inspections', { ...base, readings: { 'Light output': 82, 'Power draw': 99, 'Light-up test': true, Housing: true }, rejectedQty: 41 }, WH)).statusCode, 400)
  const r = await send('/api/quality/inspections', { ...base, readings: { 'Light output': 82, 'Power draw': 99, 'Light-up test': true, Housing: true }, rejectedQty: 4, note: '4 panels dim' }, WH)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().result, 'Partly accepted'); assert.equal(r.json().sample, 13); assert.match(r.json().ncrNo, /^NCR-/)
  // the same receipt line cannot be inspected twice, and it no longer waits
  assert.equal((await send('/api/quality/inspections', { ...base, readings: { 'Light output': 95, 'Power draw': 99, 'Light-up test': true, Housing: true } }, WH)).statusCode, 409)
  const after = (await get('/api/quality', WH)).json()
  assert.ok(!after.waiting.some((w: Row) => w.receiptId === shjReceipt.receiptId))
  const n = after.ncrs.find((x: Row) => x.docNo === r.json().ncrNo)
  assert.equal(n.status, 'Open'); assert.equal(n.severity, 'Minor'); assert.equal(Number(n.qty), 4); assert.match(n.problem, /Light output 82 % of rated \(min 90\)\. 4 panels dim/)
  assert.deepEqual(n.actions, ['decide'])
  // Dubai users do not see the Sharjah inspection or NCR
  assert.equal((await get('/api/quality', SAL)).json().ncrs.length, 0)
})

test('return to supplier raises a purchase return; a closed NCR needs the verification', async () => {
  const n = ((await get('/api/quality', WH)).json().ncrs as Row[])[0]!
  const before = await onHand('LED-12', 'WH-SHJ')
  assert.equal((await send(`/api/quality/ncrs/${n.id}/close`, { verification: 'checked' }, WH)).statusCode, 409) // no decision yet
  assert.equal((await send(`/api/quality/ncrs/${n.id}/decide`, { disposition: 'Return to supplier', rootCause: '', action: 'x' }, WH)).statusCode, 400)
  const d = await send(`/api/quality/ncrs/${n.id}/decide`, { disposition: 'Return to supplier', rootCause: 'Supplier batch below spec', action: 'Supplier to test light output before dispatch' }, WH)
  assert.equal(d.statusCode, 200, d.body); assert.match(d.json().outDocNo, /^PRN-/)
  assert.equal(await onHand('LED-12', 'WH-SHJ'), before - 4)
  const again = (await get('/api/quality', WH)).json().ncrs.find((x: Row) => x.id === n.id)
  assert.equal(again.status, 'Action taken'); assert.deepEqual(again.actions, ['close'])
  assert.equal((await send(`/api/quality/ncrs/${n.id}/decide`, { disposition: 'Scrap', rootCause: 'a', action: 'b' }, WH)).statusCode, 409)
  assert.equal((await send(`/api/quality/ncrs/${n.id}/close`, { verification: '' }, WH)).statusCode, 400)
  const c = await send(`/api/quality/ncrs/${n.id}/close`, { verification: 'Next delivery tested: all above 95%' }, WH)
  assert.equal(c.statusCode, 200, c.body)
  const closed = (await get('/api/quality', WH)).json().ncrs.find((x: Row) => x.id === n.id)
  assert.equal(closed.status, 'Closed'); assert.deepEqual(closed.actions, [])
})

test('an outgoing inspection with every unit rejected is a major NCR; scrap writes the stock off', async () => {
  const r = await send('/api/quality/inspections', { type: 'Outgoing', sku: 'MCB-32', wh: 'WH-SHJ', lotQty: 2, refNo: 'Customer complaint', readings: { 'Trip test': false, 'Terminals and casing': true, 'Rating label': true }, rejectedQty: 2 }, WH)
  assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().result, 'Rejected')
  const n = ((await get('/api/quality', WH)).json().ncrs as Row[]).find(x => x.docNo === r.json().ncrNo)!
  assert.equal(n.severity, 'Major')
  // another branch's store is refused
  assert.equal((await send('/api/quality/inspections', { type: 'Outgoing', sku: 'MCB-32', wh: 'WH-DXB-MAIN', lotQty: 2, readings: { 'Trip test': true, 'Terminals and casing': true, 'Rating label': true } }, WH)).statusCode, 403)
  const before = await onHand('MCB-32', 'WH-SHJ')
  const d = await send(`/api/quality/ncrs/${n.id}/decide`, { disposition: 'Scrap', rootCause: 'Damaged in storage', action: 'Racking padded' }, WH)
  assert.equal(d.statusCode, 200, d.body); assert.match(d.json().outDocNo, /^ADJ-/)
  assert.equal(await onHand('MCB-32', 'WH-SHJ'), before - 2)
  // an outgoing NCR has no purchase order to return to
  const r2 = await send('/api/quality/inspections', { type: 'In-process', sku: 'MCB-32', wh: 'WH-SHJ', lotQty: 1, readings: { 'Trip test': false, 'Terminals and casing': true, 'Rating label': true }, rejectedQty: 1 }, WH)
  const n2 = ((await get('/api/quality', WH)).json().ncrs as Row[]).find(x => x.docNo === r2.json().ncrNo)!
  assert.equal((await send(`/api/quality/ncrs/${n2.id}/decide`, { disposition: 'Return to supplier', rootCause: 'a', action: 'b' }, WH)).statusCode, 409)
  assert.equal((await send(`/api/quality/ncrs/${n2.id}/decide`, { disposition: 'Rework', rootCause: 'Loose terminal', action: 'Re-torqued' }, WH)).statusCode, 200)
})
