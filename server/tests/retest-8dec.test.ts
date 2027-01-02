import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { buildApp } from '../src/app.js'
import type { Db } from '../src/db.js'

/* Open findings of the 8 December retest (functional, security and stress), kept as regression tests. Ids follow the report. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = '', WH = '', FIN = ''
before(async () => {
  ({ app, db, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'yousuf', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; WH = c[2]!; FIN = c[3]!
})
after(async () => teardown?.())
type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('R01: a confirmed order is invoiced, part delivered and invoiced together, and the order lists each delivery note', async () => {
  const so = await ok(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }, { sku: 'SWT-1G', qty: 4 }] }, SAL))
  await ok(send(`/api/sales-orders/${so.id}/confirm`, {}, SAL))
  const lines = (await ok(get(`/api/sales-orders/${so.id}`, SAL))).lines as Row[]
  const led = lines.find(l => l.sku === 'LED-12')!.lineNo
  // part: 1 LED-12 delivered and invoiced together, in one step
  const a = await ok(send(`/api/sales-orders/${so.id}/invoice`, { lines: [{ lineNo: led, qty: 1 }], deliver: true }, OWN))
  // the sales role may invoice but not deliver
  assert.equal((await send(`/api/sales-orders/${so.id}/invoice`, { deliver: true }, SAL)).statusCode, 403)
  assert.match(a.delivery.docNo, /^DN-/)
  assert.equal(a.lines.find((l: Row) => l.sku === 'LED-12').toDeliver, '0.0000')
  let o = await ok(get(`/api/sales-orders/${so.id}`, SAL))
  assert.equal(o.status, 'partly_invoiced')
  assert.equal(o.deliveries.length, 1)
  assert.deepEqual(o.deliveries[0].lines, [{ sku: 'LED-12', qty: '1.0000' }])
  assert.equal(o.deliveries[0].invoiceId, a.id)
  // the rest (9 Dec): invoicing before the goods go out is refused; the delivery note goes from the order, then the invoice
  assert.equal((await send(`/api/sales-orders/${so.id}/invoice`, {}, SAL)).statusCode, 409)
  const d = await ok(send(`/api/sales-orders/${so.id}/deliver`, {}, OWN))
  assert.match(d.delivery.docNo, /^DN-/)
  o = await ok(get(`/api/sales-orders/${so.id}`, SAL))
  assert.equal(o.status, 'partly_invoiced'); assert.equal(o.deliveries.length, 2); assert.equal(o.deliveries[1].invoiceId, null)
  const b = await ok(send(`/api/sales-orders/${so.id}/invoice`, {}, SAL))
  assert.equal(b.delivery, undefined)
  o = await ok(get(`/api/sales-orders/${so.id}`, SAL))
  assert.equal(o.status, 'invoiced'); assert.equal(o.deliveries[1].invoiceId, b.id)
  assert.deepEqual(o.deliveries[1].lines.map((l: Row) => `${l.sku} ${Number(l.qty)}`).sort(), ['LED-12 2', 'SWT-1G 4'])
  // the full list (what the screens load) carries the same deliveries
  const full = (await ok(get('/api/sales-orders?full=1', SAL))).find((x: Row) => x.id === so.id)
  assert.equal(full.deliveries.length, 2)
  // nothing left: a third invoice is refused
  assert.equal((await send(`/api/sales-orders/${so.id}/invoice`, { deliver: true }, OWN)).statusCode, 409)
})

test('R01: invoice-and-deliver is one step: short stock refuses both, so no invoice is left without its goods; roles that cannot deliver are refused', async () => {
  // ordered more than the shelf holds: the order is confirmed with a shortage, so the goods cannot all go out
  const b = (await owner.query<{ free: string }>(`SELECT on_hand - reserved AS free FROM stock_balance WHERE company_id='marwa' AND sku='LED-18' AND wh='WH-DXB-MAIN'`)).rows[0]!
  const so = await ok(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: Number(b.free) + 3 }] }, OWN))
  const conf = await ok(send(`/api/sales-orders/${so.id}/confirm`, {}, OWN))
  assert.equal(conf.shortages.length, 1)
  const invsBefore = (await ok(get('/api/sales-invoices', OWN))).length
  const r = await send(`/api/sales-orders/${so.id}/invoice`, { deliver: true }, OWN)
  assert.equal(r.statusCode, 409, r.body)
  assert.equal((await ok(get('/api/sales-invoices', OWN))).length, invsBefore)
  const o = await ok(get(`/api/sales-orders/${so.id}`, OWN))
  assert.equal(o.status, 'confirmed'); assert.equal(Number(o.lines[0].toDeliver), Number(b.free) + 3); assert.equal(Number(o.lines[0].toInvoice), 0); assert.equal(o.deliveries.length, 0)
  // what is on the shelf can still go: part delivered and invoiced together
  const part = await ok(send(`/api/sales-orders/${so.id}/invoice`, { lines: [{ lineNo: o.lines[0].lineNo, qty: 1 }], deliver: true }, OWN))
  assert.match(part.delivery.docNo, /^DN-/)
  // Finance may invoice but not deliver; the storekeeper may do neither
  assert.equal((await send(`/api/sales-orders/${so.id}/invoice`, { deliver: true }, FIN)).statusCode, 403)
  assert.equal((await send(`/api/sales-orders/${so.id}/invoice`, { deliver: true }, WH)).statusCode, 403)
})

test('R02: the purchase order lists each goods receipt with its own number, date and quantity', async () => {
  const po = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '11' }] }, FIN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, FIN))
  const g1 = await ok(send(`/api/purchase-orders/${po.id}/receive`, { date: '2026-12-07', deliveryNote: 'S-1', lines: [{ lineNo: 1, qty: 2 }] }, WH))
  const g2 = await ok(send(`/api/purchase-orders/${po.id}/receive`, { date: '2026-12-08', lines: [{ lineNo: 1, qty: 1 }] }, WH))
  const o = await ok(get(`/api/purchase-orders/${po.id}`, WH))
  assert.deepEqual(o.grns.map((g: Row) => [g.docNo, g.date, g.wh, g.lines]), [
    [g1.receipt.docNo, '2026-12-07', 'WH-SHJ', [{ sku: 'LED-12', qty: '2.0000' }]],
    [g2.receipt.docNo, '2026-12-08', 'WH-SHJ', [{ sku: 'LED-12', qty: '1.0000' }]],
  ])
  assert.equal(o.grns[0].deliveryNote, 'S-1')
  const full = (await ok(get('/api/purchase-orders?full=1', FIN))).find((x: Row) => x.id === po.id)
  assert.equal(full.grns.length, 2)
})

test('R04: a missing file is a 404, never the page; screens and shared screen addresses still work', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'profix-web-'))
  await mkdir(path.join(dir, 'assets'))
  await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>PROfixs</title>')
  await writeFile(path.join(dir, 'assets', 'index-NEW.js'), 'console.log(1)')
  const web = await buildApp(db, { webDir: dir })
  try {
    const old = await web.inject({ method: 'GET', url: '/assets/index-OLD.js' })
    assert.equal(old.statusCode, 404)
    assert.doesNotMatch(String(old.headers['content-type']), /html/)
    assert.equal((await web.inject({ method: 'GET', url: '/favicon-missing.png' })).statusCode, 404)
    const js = await web.inject({ method: 'GET', url: '/assets/index-NEW.js' })
    assert.equal(js.statusCode, 200); assert.match(String(js.headers['content-type']), /javascript/)
    const home = await web.inject({ method: 'GET', url: '/' })
    assert.equal(home.statusCode, 200); assert.match(String(home.headers['content-type']), /html/)
    const shared = await web.inject({ method: 'GET', url: '/finance/bills' })
    assert.equal(shared.statusCode, 302); assert.equal(shared.headers.location, '/#/finance/bills')
    assert.equal((await web.inject({ method: 'GET', url: '/api/nothing-here' })).statusCode, 404)
  } finally { await web.close(); await rm(dir, { recursive: true, force: true }) }
})
