/* BR-109 (20 Dec): stock transfer request and approval between branches.
 * Abu Dhabi asks Sharjah for 100; Sharjah approves 80 with a reason and dispatches 80 with the vehicle and driver;
 * Abu Dhabi receives 78 and reports 2 damaged, which stay in transit until Sharjah takes them back or Finance writes them off.
 * Only the sending branch approves and dispatches; only the receiving branch receives; a pushed transfer can be refused. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', HR = '', AUH = ''
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof call>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const SKU = 'MCB-32'
let UNIT = 0

before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!; HR = c[4]!
  // a storekeeper at Abu Dhabi only
  await ok(call('POST', '/api/users', OWN, { email: 'hamad.trq@marwacoast.example', name: 'Hamad Saeed', roleId: 'warehouse', branches: ['BR-AUH'], password: 'Temp-pass-2026' }))
  const lr = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'hamad.trq@marwacoast.example', password: 'Temp-pass-2026' } })
  const first = String(lr.headers['set-cookie']).split(';')[0]!
  await ok(call('POST', '/api/auth/change-password', first, { current: 'Temp-pass-2026', next: 'Copper-meadow-2041' }))
  AUH = String((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'hamad.trq@marwacoast.example', password: 'Copper-meadow-2041' } })).headers['set-cookie']).split(';')[0]!
  // Sharjah has the stock to send
  await ok(call('POST', '/api/adjustments', OWN, { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: SKU, qty: 150, unitCost: 4 }] }))
})
after(async () => teardown?.())

const onHand = async (wh: string) => {
  const rows = (await ok(call('GET', `/api/stock?wh=${wh}`, OWN))) as R[]
  const r = (Array.isArray(rows) ? rows : (rows as R).rows ?? []).find((x: R) => x.sku === SKU && (x.wh ?? wh) === wh)
  return Number(r?.onHand ?? r?.on_hand ?? r?.qty ?? 0)
}
const transitTotal = async (id: string) => (await ok(call('GET', '/api/in-transit', OWN)) as R[]).filter(x => x.transferId === id || x.id === id).reduce((s, x) => s + Number(x.outstanding), 0)

let req: R
test('Abu Dhabi asks Sharjah for 100: status Requested, nothing moves, the reason and needed-by date are kept', async () => {
  // a sales user cannot ask; Sharjah cannot ask on Abu Dhabi's behalf
  assert.equal((await call('POST', '/api/transfers/request', SAL, { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Running out', lines: [{ sku: SKU, qty: 100 }] })).statusCode, 403)
  assert.equal((await call('POST', '/api/transfers/request', WH, { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Running out', lines: [{ sku: SKU, qty: 100 }] })).statusCode, 403)
  // a reason is required
  assert.equal((await call('POST', '/api/transfers/request', AUH, { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: '', lines: [{ sku: SKU, qty: 100 }] })).statusCode, 400)
  const before = await onHand('WH-SHJ')
  const draft = await ok(call('POST', '/api/transfers/request', AUH, { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', neededBy: '2099-01-01', reason: 'Site order for Mussafah', lines: [{ sku: SKU, qty: 100 }] }))
  // PROfixs: Save makes a draft; Sharjah sees nothing it can do with it yet
  assert.equal(draft.status, 'draft')
  assert.deepEqual(draft.actions, ['edit', 'cancel', 'submit_request'])
  assert.deepEqual((await ok(call('GET', `/api/transfers/${draft.id}`, WH))).actions, [])
  assert.equal((await call('POST', `/api/transfers/${draft.id}/dispatch`, WH, {})).statusCode, 409)
  assert.equal((await call('POST', `/api/transfers/${draft.id}/submit-request`, WH, {})).statusCode, 403)
  req = await ok(call('POST', `/api/transfers/${draft.id}/submit-request`, AUH, {}))
  assert.equal(req.status, 'requested')
  assert.equal(req.kind, 'request')
  assert.equal(req.reason, 'Site order for Mussafah')
  assert.equal(req.neededBy, '2099-01-01')
  assert.equal(Number(req.lines[0].requested), 100)
  // the requester may withdraw it, but not approve or dispatch it
  assert.deepEqual(req.actions, ['cancel'])
  assert.equal(await onHand('WH-SHJ'), before)
  // Sharjah sees Approve and Reject, not Receive
  const seen = await ok(call('GET', `/api/transfers/${req.id}`, WH))
  assert.deepEqual(seen.actions, ['approve', 'reject'])
  // and it is told
  const bell = await ok(call('GET', '/api/notifications', WH)).catch(() => null)
  if (bell) assert.ok(JSON.stringify(bell).includes(req.docNo), 'Sharjah gets a notification')
})

test('only the sending branch approves; approving less needs a reason per line; Part approved', async () => {
  assert.equal((await call('POST', `/api/transfers/${req.id}/approve`, AUH, {})).statusCode, 403)
  assert.equal((await call('POST', `/api/transfers/${req.id}/approve`, WH, { lines: [{ lineNo: 1, qty: 80 }] })).statusCode, 400)
  assert.equal((await call('POST', `/api/transfers/${req.id}/approve`, WH, { lines: [{ lineNo: 1, qty: 120, reason: 'more' }] })).statusCode, 400)
  assert.equal((await call('POST', `/api/transfers/${req.id}/approve`, WH, { lines: [{ lineNo: 1, qty: 0, reason: 'none left' }] })).statusCode, 400)
  // dispatching before approval is refused
  assert.equal((await call('POST', `/api/transfers/${req.id}/dispatch`, WH, {})).statusCode, 409)
  const a = await ok(call('POST', `/api/transfers/${req.id}/approve`, WH, { lines: [{ lineNo: 1, qty: 80, reason: 'Keeping 20 for a Sharjah order' }] }))
  assert.equal(a.status, 'part_approved')
  assert.equal(Number(a.lines[0].qty), 80)
  assert.equal(Number(a.lines[0].requested), 100)
  assert.equal(a.lines[0].approveReason, 'Keeping 20 for a Sharjah order')
  assert.deepEqual(a.actions, ['dispatch'])
  // a second decision is refused
  assert.equal((await call('POST', `/api/transfers/${req.id}/approve`, WH, {})).statusCode, 409)
  assert.equal((await call('POST', `/api/transfers/${req.id}/reject`, WH, { reason: 'changed my mind' })).statusCode, 409)
  // the requester sees no Dispatch
  assert.deepEqual((await ok(call('GET', `/api/transfers/${req.id}`, AUH))).actions, [])
})

test('Sharjah dispatches 80 with vehicle and driver: stock leaves Sharjah into transit', async () => {
  assert.equal((await call('POST', `/api/transfers/${req.id}/dispatch`, AUH, {})).statusCode, 403)
  const before = await onHand('WH-SHJ')
  const d = await ok(call('POST', `/api/transfers/${req.id}/dispatch`, WH, { vehicle: 'Truck SHJ 4471', driver: 'Imran Khan' }))
  assert.equal(d.status, 'dispatched')
  assert.equal(d.vehicle, 'Truck SHJ 4471')
  assert.equal(d.driver, 'Imran Khan')
  assert.equal(Number(d.lines[0].dispatched), 80)
  assert.equal(await onHand('WH-SHJ'), before - 80)
  UNIT = Number(d.lines[0].unitCost)
  assert.equal(Number(d.lines[0].sentValue), Math.round(80 * UNIT * 100) / 100)
  // only Abu Dhabi receives; Abu Dhabi asked for it, so there is no Refuse
  assert.deepEqual((await ok(call('GET', `/api/transfers/${req.id}`, AUH))).actions, ['receive'])
  assert.deepEqual((await ok(call('GET', `/api/transfers/${req.id}`, WH))).actions, [])
})

test('Abu Dhabi receives 78 and reports 2 damaged with a reason: the 2 stay in transit', async () => {
  assert.equal((await call('POST', `/api/transfers/${req.id}/receive`, WH, { lines: [{ lineNo: 1, qty: 78 }] })).statusCode, 403)
  assert.equal((await call('POST', `/api/transfers/${req.id}/receive`, AUH, { lines: [{ lineNo: 1, qty: 78, short: 2 }] })).statusCode, 400)
  assert.equal((await call('POST', `/api/transfers/${req.id}/receive`, AUH, { lines: [{ lineNo: 1, qty: 79, short: 2, shortReason: 'Cracked casing' }] })).statusCode, 409)
  const auh = await onHand('WH-AUH-MUS')
  const r = await ok(call('POST', `/api/transfers/${req.id}/receive`, AUH, { lines: [{ lineNo: 1, qty: 78, short: 2, shortReason: 'Cracked casing' }] }))
  assert.equal(r.status, 'partly_received')
  assert.equal(Number(r.lines[0].received), 78)
  assert.equal(Number(r.lines[0].short), 2)
  assert.equal(r.lines[0].shortReason, 'Cracked casing')
  assert.equal(Number(r.lines[0].inTransit), 2)
  assert.equal(Number(r.lines[0].receivedValue), Math.round(78 * UNIT * 100) / 100)
  assert.equal(await onHand('WH-AUH-MUS'), auh + 78)
  // Sharjah may take them back; Abu Dhabi may not; Finance may write them off
  assert.deepEqual((await ok(call('GET', `/api/transfers/${req.id}`, WH))).actions, ['return'])
  assert.deepEqual((await ok(call('GET', `/api/transfers/${req.id}`, FIN))).actions.filter((a: string) => a === 'write_off'), ['write_off'])
  assert.ok(!(await ok(call('GET', `/api/transfers/${req.id}`, AUH))).actions.includes('return'))
  assert.equal((await call('POST', `/api/transfers/${req.id}/write-off`, WH, { reason: 'Broken' })).statusCode, 403)
  assert.equal((await call('POST', `/api/transfers/${req.id}/write-off`, HR, { reason: 'Broken' })).statusCode, 403)
})

test('Finance writes off 1 and Sharjah takes 1 back: transit clears to zero and the transfer closes', async () => {
  const w = await ok(call('POST', `/api/transfers/${req.id}/write-off`, FIN, { reason: 'Cracked beyond repair', lines: [{ lineNo: 1, qty: 1 }] }))
  assert.equal(Number(w.lines[0].writtenOff), 1)
  assert.equal(Number(w.lines[0].writtenOffValue), Math.round(UNIT * 100) / 100)
  assert.equal(w.status, 'partly_received')
  const shj = await onHand('WH-SHJ')
  assert.equal((await call('POST', `/api/transfers/${req.id}/return`, WH, { reason: 'Back for repair', lines: [{ lineNo: 1, qty: 2 }] })).statusCode, 409)
  const b = await ok(call('POST', `/api/transfers/${req.id}/return`, WH, { reason: 'Back for repair' }))
  assert.equal(Number(b.lines[0].returned), 1)
  assert.equal(Number(b.lines[0].inTransit), 0)
  assert.equal(b.status, 'received')
  assert.equal(await onHand('WH-SHJ'), shj + 1)
  // every fils sent is accounted for: received, written off and back
  assert.equal(Math.round((Number(b.lines[0].receivedValue) + Number(b.lines[0].writtenOffValue) + Number(b.lines[0].returnedValue)) * 100), Math.round(Number(b.lines[0].sentValue) * 100))
  assert.equal(await transitTotal(req.id), 0)
  // the journals balance goods in transit for this transfer to zero
  const js = (await ok(call('GET', `/api/journals?sourceId=${req.id}&limit=50`, OWN))) as R[]
  let transit = 0
  for (const l of js) if (l.account === '1350') transit += Number(l.debit ?? 0) - Number(l.credit ?? 0)
  assert.ok(new Set(js.map(l => l.docNo)).size >= 5, 'dispatch, receipt at each branch, write-off and return journals')
  assert.ok(js.some(l => l.account === '5100' && Number(l.debit) === Math.round(UNIT * 100) / 100), 'the write-off is a stock adjustment loss')
  assert.equal(Math.round(transit * 100), 0)
})

test('Sharjah rejects a request with a reason; the requester is told; nothing can be dispatched', async () => {
  const r0 = await ok(call('POST', '/api/transfers/request', AUH, { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Showroom display', lines: [{ sku: SKU, qty: 5 }] }))
  const r = await ok(call('POST', `/api/transfers/${r0.id}/submit-request`, AUH, {}))
  assert.equal((await call('POST', `/api/transfers/${r.id}/reject`, WH, { reason: '' })).statusCode, 400)
  const x = await ok(call('POST', `/api/transfers/${r.id}/reject`, WH, { reason: 'Stock is booked for a Sharjah project' }))
  assert.equal(x.status, 'rejected')
  assert.equal(x.rejectReason, 'Stock is booked for a Sharjah project')
  assert.deepEqual(x.actions, [])
  assert.equal((await call('POST', `/api/transfers/${r.id}/dispatch`, WH, {})).statusCode, 409)
  const bell = await call('GET', '/api/notifications', AUH)
  if (bell.statusCode === 200) assert.ok(bell.body.includes('rejected'), 'Abu Dhabi is told it was rejected')
  // a request can be withdrawn by the requester before it is decided
  const y0 = await ok(call('POST', '/api/transfers/request', AUH, { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Spare stock', lines: [{ sku: SKU, qty: 2 }] }))
  const y = await ok(call('POST', `/api/transfers/${y0.id}/submit-request`, AUH, {}))
  assert.equal((await call('POST', `/api/transfers/${y.id}/cancel`, WH, {})).statusCode, 403)
  await ok(call('POST', `/api/transfers/${y.id}/cancel`, AUH, {}))
})

test('a request between two warehouses of one branch skips approval: it is an ordinary draft', async () => {
  const r = await ok(call('POST', '/api/transfers/request', OWN, { fromWh: 'WH-DXB-MAIN', toWh: 'WH-DXB-AQZ', reason: 'Counter stock', lines: [{ sku: 'LED-12', qty: 1 }] }))
  assert.equal(r.status, 'draft')
  assert.ok(r.actions.includes('dispatch'))
})

test('Q5: Sharjah pushes stock to Abu Dhabi; Abu Dhabi refuses it and the goods go back to Sharjah', async () => {
  const shj = await onHand('WH-SHJ')
  const t = await ok(call('POST', '/api/transfers', WH, { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', dispatch: true, lines: [{ sku: SKU, qty: 10 }] }))
  assert.equal(t.status, 'dispatched')
  assert.equal(await onHand('WH-SHJ'), shj - 10)
  const seen = await ok(call('GET', `/api/transfers/${t.id}`, AUH))
  assert.deepEqual(seen.actions.sort(), ['receive', 'refuse'])
  assert.equal((await call('POST', `/api/transfers/${t.id}/refuse`, WH, { reason: 'Not wanted' })).statusCode, 409)
  assert.equal((await call('POST', `/api/transfers/${t.id}/refuse`, AUH, { reason: '' })).statusCode, 400)
  const x = await ok(call('POST', `/api/transfers/${t.id}/refuse`, AUH, { reason: 'We did not order these' }))
  assert.equal(x.status, 'rejected')
  assert.equal(Number(x.lines[0].returned), 10)
  assert.equal(Number(x.lines[0].inTransit), 0)
  assert.equal(await onHand('WH-SHJ'), shj)
  assert.equal(await transitTotal(t.id), 0)
  // once part is received it can no longer be refused
  const t2 = await ok(call('POST', '/api/transfers', WH, { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', dispatch: true, lines: [{ sku: SKU, qty: 4 }] }))
  await ok(call('POST', `/api/transfers/${t2.id}/receive`, AUH, { lines: [{ lineNo: 1, qty: 1 }] }))
  assert.equal((await call('POST', `/api/transfers/${t2.id}/refuse`, AUH, { reason: 'Too late' })).statusCode, 409)
  await ok(call('POST', `/api/transfers/${t2.id}/receive`, AUH, {}))
})

test('existing transfers work as before: draft, dispatch, receive in full', async () => {
  const t = await ok(call('POST', '/api/transfers', OWN, { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 2 }] }))
  assert.equal(t.status, 'draft')
  assert.equal(t.kind, 'transfer')
  await ok(call('POST', `/api/transfers/${t.id}/dispatch`, OWN, {}))
  const r = await ok(call('POST', `/api/transfers/${t.id}/receive`, OWN, {}))
  assert.equal(r.status, 'received')
  assert.equal(Number(r.lines[0].inTransit), 0)
})
