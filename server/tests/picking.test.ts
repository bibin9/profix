import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Pick lists on the server (functionality list, item 3). */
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
const order = async (customerId: string, lines: { sku: string; qty: number }[]) => {
  const o = await send('/api/sales-orders', { customerId, wh: 'WH-SHJ', lines }, OWN)
  assert.equal(o.statusCode, 200, o.body)
  const c = await send(`/api/sales-orders/${o.json().id}/confirm`, {}, OWN)
  assert.equal(c.statusCode, 200, c.body)
  return o.json() as Row
}

let sku = '', other = '', stock = 0, o1: Row, o2: Row, o3: Row, pl: Row
test('orders ready to pick in Sharjah; the storekeeper makes one pick list, stock shared oldest order first', async () => {
  const rows = ((await get('/api/stock?wh=WH-SHJ', OWN)).json() as Row[]).filter(r => Number(r.onHand) - Number(r.reserved ?? 0) >= 4).sort((a, b) => Number(a.onHand) - Number(b.onHand))
  sku = rows[0]!.sku; other = rows.find(r => r.sku !== sku)!.sku
  // empty other orders' claims: everything not reserved is free
  stock = await onHand(sku, 'WH-SHJ')
  o1 = await order('c1', [{ sku, qty: 2 }, { sku: other, qty: 1 }])
  o2 = await order('c2', [{ sku, qty: stock + 5 }]) // more than there is: confirmed short
  o3 = await order('c3', [{ sku: other, qty: 1 }])
  const r = (await get('/api/pick-lists?wh=WH-SHJ', WH)).json()
  const ready = r.ready.map((x: Row) => x.docNo)
  assert.ok([o1.docNo, o2.docNo, o3.docNo].every(n => ready.includes(n)), JSON.stringify(ready))
  // the Dubai salesman sees no Sharjah orders to pick and cannot make a pick list
  assert.equal(((await get('/api/pick-lists?wh=WH-SHJ', SAL)).json().ready as Row[]).length, 0)
  assert.equal((await send('/api/pick-lists', { wh: 'WH-SHJ', soIds: [o1.id] }, SAL)).statusCode, 403)
  assert.equal((await send('/api/pick-lists', { wh: 'WH-SHJ', soIds: [o1.id] }, FIN)).statusCode, 403)
  assert.equal((await send('/api/pick-lists', { wh: 'WH-SHJ', soIds: [] }, WH)).statusCode, 400)
  const c = await send('/api/pick-lists', { wh: 'WH-SHJ', soIds: [o2.id, o1.id] }, WH)
  assert.equal(c.statusCode, 200, c.body); pl = c.json()
  assert.match(pl.docNo, /^PL-/); assert.equal(pl.status, 'Open'); assert.deepEqual(pl.actions, ['confirm', 'cancel'])
  const forSku = pl.lines.filter((l: Row) => l.sku === sku)
  // o1 is older: it gets its 2; o2 gets the rest and is short by what is missing
  const l1 = forSku.find((l: Row) => l.soId === o1.id), l2 = forSku.find((l: Row) => l.soId === o2.id)
  assert.equal(Number(l1.qty), 2); assert.equal(Number(l1.short), 0)
  assert.equal(Number(l2.qty) + Number(l2.short), stock + 5); assert.ok(Number(l2.short) >= 5)
  // the same order cannot go on a second open pick list, or one from another store
  assert.equal((await send('/api/pick-lists', { wh: 'WH-SHJ', soIds: [o1.id] }, WH)).statusCode, 409)
  assert.equal((await send('/api/pick-lists', { wh: 'WH-DXB-MAIN', soIds: [o3.id] }, OWN)).statusCode, 409)
  assert.ok(!((await get('/api/pick-lists?wh=WH-SHJ', WH)).json().ready as Row[]).some(x => x.id === o1.id))
})

test('confirming a short pick takes it off the latest order; delivering invoices and delivers each order', async () => {
  const total = pl.lines.filter((l: Row) => l.sku === sku).reduce((s: number, l: Row) => s + Number(l.qty), 0)
  assert.equal((await send(`/api/pick-lists/${pl.id}/deliver`, {}, WH)).statusCode, 409) // not picked yet
  assert.equal((await send(`/api/pick-lists/${pl.id}/picked`, { picked: { [sku]: total + 1 } }, WH)).statusCode, 400)
  assert.equal((await send(`/api/pick-lists/${pl.id}/picked`, { picked: { [sku]: 1.5 } }, WH)).statusCode, 400)
  const p = await send(`/api/pick-lists/${pl.id}/picked`, { picked: { [sku]: total - 1 } }, WH)
  assert.equal(p.statusCode, 200, p.body)
  assert.equal(p.json().status, 'Picked'); assert.deepEqual(p.json().actions, ['deliver', 'cancel'])
  const l1 = p.json().lines.find((l: Row) => l.sku === sku && l.soId === o1.id), l2 = p.json().lines.find((l: Row) => l.sku === sku && l.soId === o2.id)
  assert.equal(Number(l1.picked), 2) // the older order keeps its full pick
  assert.equal(Number(l2.picked), Number(l2.qty) - 1)
  const before = await onHand(sku, 'WH-SHJ')
  const d = await send(`/api/pick-lists/${pl.id}/deliver`, {}, WH)
  assert.equal(d.statusCode, 200, d.body)
  assert.equal(d.json().status, 'Delivered'); assert.deepEqual(d.json().actions, [])
  assert.equal(d.json().invoices.length, 2)
  assert.ok(d.json().invoices.every((x: Row) => /^INV-/.test(x.invoiceNo) && /^DN-/.test(x.deliveryNo)))
  assert.equal(await onHand(sku, 'WH-SHJ'), before - (total - 1))
  // the orders are partly invoiced: o2 still has its short quantity to deliver
  const s1 = (await get(`/api/sales-orders/${o1.id}`, OWN)).json(), s2 = (await get(`/api/sales-orders/${o2.id}`, OWN)).json()
  assert.equal(s1.status, 'invoiced'); assert.equal(s2.status, 'partly_invoiced')
  // (9 Dec) the short quantity is still to be delivered; only what went out is invoiced
  assert.ok(Number(s2.lines[0].toDeliver) > 0); assert.equal(Number(s2.lines[0].toInvoice), 0)
  // nothing more can happen to a delivered list
  assert.equal((await send(`/api/pick-lists/${pl.id}/cancel`, {}, WH)).statusCode, 409)
  assert.equal((await send(`/api/pick-lists/${pl.id}/deliver`, {}, WH)).statusCode, 409)
})

test('a cancelled pick list frees its orders; finance cannot deliver; Dubai users do not see Sharjah lists', async () => {
  const c = await send('/api/pick-lists', { wh: 'WH-SHJ', soIds: [o3.id] }, WH)
  assert.equal(c.statusCode, 200, c.body)
  assert.equal((await send(`/api/pick-lists/${c.json().id}/picked`, { picked: { [other]: 0 } }, WH)).statusCode, 409) // nothing picked
  assert.equal((await send(`/api/pick-lists/${c.json().id}/cancel`, {}, FIN)).statusCode, 403)
  const x = await send(`/api/pick-lists/${c.json().id}/cancel`, {}, WH)
  assert.equal(x.statusCode, 200); assert.equal(x.json().status, 'Cancelled'); assert.deepEqual(x.json().actions, [])
  assert.ok(((await get('/api/pick-lists?wh=WH-SHJ', WH)).json().ready as Row[]).some(r => r.id === o3.id))
  assert.equal(((await get('/api/pick-lists', SAL)).json().lists as Row[]).length, 0)
  assert.equal(((await get('/api/pick-lists', OWN)).json().lists as Row[]).length, 2)
})
