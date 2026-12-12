import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* Raising a purchase order for an item that is already on order, or that another warehouse can spare: the New purchase
   order screen warns from GET /purchase-orders/buy-check, and the material request plan shows what is on order. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', HR = ''
before(async () => {
  let db: Db
  ({ app, db, owner, teardown } = await setup())
  void db
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const check = async (wh: string, skus: string[], cookie: string) => (await ok(get(`/api/purchase-orders/buy-check?wh=${wh}&skus=${skus.join(',')}`, cookie))) as Row[]
const po = async (wh: string, sku: string, qty: number, cookie: string, confirm = true) => {
  const o = await ok(send('/api/purchase-orders', { supplierId: 's3', wh, lines: [{ sku, qty, unitPrice: 5 }] }, cookie))
  if (confirm) await ok(send(`/api/purchase-orders/${o.id}/confirm`, {}, cookie))
  return o as { id: string; docNo: string }
}

test('a second buyer sees the open order another user raised: number, who raised it, supplier, warehouse and what is still to come', async () => {
  const a = await po('WH-SHJ', 'MCB-32', 40, OWN)
  const [c] = await check('WH-SHJ', ['MCB-32'], FIN)
  const mine = c!.openPOs.find((o: Row) => o.docNo === a.docNo)
  assert.ok(mine, 'the order Layla raised is listed for Arjun')
  assert.equal(mine.raisedBy, 'Layla Haddad')
  assert.equal(mine.status, 'open')
  assert.equal(mine.wh, 'WH-SHJ')
  assert.equal(Number(mine.toCome), 40)
  assert.equal(mine.canOpen, true)
  assert.ok(mine.supplierName)
})

test('partial receipt: only what is still to come counts; a fully received, cancelled or closed order drops out', async () => {
  const a = await po('WH-DXB-MAIN', 'SWT-1G', 10, OWN)
  const full = await ok(get(`/api/purchase-orders/${a.id}`, OWN))
  await ok(send(`/api/purchase-orders/${a.id}/receive`, { lines: [{ lineNo: full.lines[0].lineNo, qty: 4 }] }, OWN))
  let row = (await check('WH-DXB-MAIN', ['SWT-1G'], OWN))[0]!.openPOs.find((o: Row) => o.docNo === a.docNo)
  assert.equal(Number(row.toCome), 6)
  assert.equal(row.status, 'partly_received')
  // the rest is not coming: closing it takes it off order
  await ok(send(`/api/purchase-orders/${a.id}/close`, {}, OWN))
  row = (await check('WH-DXB-MAIN', ['SWT-1G'], OWN))[0]!.openPOs.find((o: Row) => o.docNo === a.docNo)
  assert.equal(row, undefined)
  // a cancelled order and a fully received one are not on order either
  const b = await po('WH-DXB-MAIN', 'SWT-1G', 3, OWN)
  await ok(send(`/api/purchase-orders/${b.id}/cancel`, {}, OWN))
  const c = await po('WH-DXB-MAIN', 'SWT-1G', 2, OWN)
  await ok(send(`/api/purchase-orders/${c.id}/receive`, {}, OWN))
  const nos = (await check('WH-DXB-MAIN', ['SWT-1G'], OWN))[0]!.openPOs.map((o: Row) => o.docNo)
  assert.ok(!nos.includes(b.docNo) && !nos.includes(c.docNo), nos.join(','))
})

test('an order still waiting for approval (draft) counts as on order', async () => {
  const d = await po('WH-DXB-MAIN', 'LED-18', 7, OWN, false)
  const row = (await check('WH-DXB-MAIN', ['LED-18'], FIN))[0]!.openPOs.find((o: Row) => o.docNo === d.docNo)
  assert.equal(row.status, 'draft')
  assert.equal(Number(row.toCome), 7)
})

test('stock elsewhere: other warehouses with free stock, after sales reservations and draft transfers, with the part above reorder level', async () => {
  const [c] = await check('WH-SHJ', ['LED-12'], OWN)
  assert.ok(!c!.elsewhere.some((e: Row) => e.wh === 'WH-SHJ'), 'the warehouse being bought for is not listed')
  const dxb = c!.elsewhere.find((e: Row) => e.wh === 'WH-DXB-MAIN')
  assert.ok(dxb, 'Dubai Main holds LED-12')
  const b = (await owner.query<{ free: string; reorder: string }>(`SELECT sb.on_hand - sb.reserved AS free, i.reorder_level AS reorder FROM stock_balance sb JOIN item i ON i.company_id=sb.company_id AND i.sku=sb.sku
    WHERE sb.company_id='marwa' AND sb.sku='LED-12' AND sb.wh='WH-DXB-MAIN'`)).rows[0]!
  const drafts = Number((await owner.query<{ q: string }>(`SELECT coalesce(sum(tl.qty),0) AS q FROM transfer t JOIN transfer_line tl ON tl.company_id=t.company_id AND tl.transfer_id=t.id
    WHERE t.company_id='marwa' AND t.from_wh='WH-DXB-MAIN' AND t.status='draft' AND tl.sku='LED-12'`)).rows[0]!.q)
  assert.equal(Number(dxb.available), Number(b.free) - drafts)
  assert.equal(Number(dxb.spare), Math.max(0, Math.floor(Number(b.free) - drafts - Number(b.reorder))))
  // a draft transfer out of Dubai Main is promised stock: what is available there goes down by it
  const before = Number(dxb.available)
  await ok(send('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-AUH-MUS', lines: [{ sku: 'LED-12', qty: 5 }] }, OWN))
  const after = (await check('WH-SHJ', ['LED-12'], OWN))[0]!.elsewhere.find((e: Row) => e.wh === 'WH-DXB-MAIN')
  assert.equal(Number(after.available), before - 5)
})

test('a new item nobody holds or has ordered: no warning; once ordered, it is on order with no stock elsewhere; an unknown item is left out', async () => {
  await ok(send('/api/items', { brand: 'Generic', sku: 'NEW-DIMMER', name: 'Rotary dimmer 400W', uom: 'PCS', salePrice: '30', reorderLevel: '5' }, OWN))
  let r = await check('WH-DXB-MAIN', ['NEW-DIMMER', 'NO-SUCH-SKU'], FIN)
  assert.deepEqual(r.map(x => x.sku), ['NEW-DIMMER'])
  assert.deepEqual(r[0]!.openPOs, []); assert.deepEqual(r[0]!.elsewhere, [])
  const a = await po('WH-DXB-MAIN', 'NEW-DIMMER', 12, OWN)
  r = await check('WH-SHJ', ['NEW-DIMMER'], FIN)
  assert.deepEqual(r[0]!.openPOs.map((o: Row) => o.docNo), [a.docNo])
  assert.deepEqual(r[0]!.elsewhere, [])
})

test('roles: Sales, Warehouse and HR cannot raise orders, so cannot ask; a branch-limited buyer sees other branches named but not linked', async () => {
  for (const c of [SAL, WH, HR]) assert.equal((await get('/api/purchase-orders/buy-check?wh=WH-DXB-MAIN&skus=LED-12', c)).statusCode, 403)
  // Finance limited to Dubai: asking for a Sharjah warehouse is refused; for Dubai, a Sharjah order is named, not openable
  assert.equal((await send('/api/users', { email: 'rashid.bc@marwacoast.example', name: 'Rashid Hamdan', roleId: 'finance', branches: ['BR-DXB'], password: 'Temp-pass-2026' }, OWN)).statusCode, 200)
  const lr = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'rashid.bc@marwacoast.example', password: 'Temp-pass-2026' } })
  const cookie = String(lr.headers['set-cookie']).split(';')[0]!
  await ok(send('/api/auth/change-password', { current: 'Temp-pass-2026', next: 'Copper-meadow-2041' }, cookie))
  const dubai = String((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'rashid.bc@marwacoast.example', password: 'Copper-meadow-2041' } })).headers['set-cookie']).split(';')[0]!
  assert.equal((await get('/api/purchase-orders/buy-check?wh=WH-SHJ&skus=MCB-32', dubai)).statusCode, 403)
  const shj = await po('WH-SHJ', 'MCB-32', 9, OWN)
  const row = (await check('WH-DXB-MAIN', ['MCB-32'], dubai))[0]!.openPOs.find((o: Row) => o.docNo === shj.docNo)
  assert.equal(row.canOpen, false)
  // and the order itself stays closed to them
  assert.equal((await get(`/api/purchase-orders/${shj.id}`, dubai)).statusCode, 404)
})

test('a second order for the same item is still allowed: the check warns, it does not refuse', async () => {
  await po('WH-SHJ', 'MCB-32', 5, OWN)
  const again = await po('WH-SHJ', 'MCB-32', 5, FIN)
  assert.match(again.docNo, /^PO-/)
})

test('material request plan: what is already on order for the requesting warehouse is shown beside the plan; the plan itself is unchanged', async () => {
  const mr = await ok(send('/api/material-requests', { wh: 'WH-SHJ', neededBy: new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10), purpose: 'Site stock for the fit-out', lines: [{ sku: 'MCB-32', qty: 30 }] }, WH))
  const approved = await ok(send(`/api/material-requests/${mr.id}/approve`, { note: '' }, OWN))
  const p = approved.plan.find((x: Row) => x.sku === 'MCB-32')
  const coming = (await check('WH-SHJ', ['MCB-32'], OWN))[0]!.openPOs.filter((o: Row) => o.wh === 'WH-SHJ')
  assert.equal(Number(p.onOrder), coming.reduce((s: number, o: Row) => s + Number(o.toCome), 0))
  assert.deepEqual(p.onOrderPOs, coming.map((o: Row) => o.docNo))
  assert.ok(Number(p.onOrder) > 0)
  // the transfer and buy split is worked out as before
  assert.equal(Number(p.transfer) + Number(p.buy), Number(p.need))
})

test('the purchase order shows who raised it', async () => {
  const a = await po('WH-DXB-MAIN', 'LED-12', 1, FIN)
  const o = await ok(get(`/api/purchase-orders/${a.id}`, OWN))
  const fin = (await owner.query<{ id: string }>(`SELECT id FROM app_user WHERE company_id='marwa' AND lower(email)='arjun@marwacoast.example'`)).rows[0]!.id
  assert.equal(o.createdBy, fin)
})
