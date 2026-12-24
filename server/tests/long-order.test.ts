import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { withCompany } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Performance test 24 Dec: a long sales order is checked, saved and confirmed in a few round trips to the database, not a
   few for every line, with the same result as before. */
let asked = 0
const query = pg.Client.prototype.query as (...a: unknown[]) => unknown
pg.Client.prototype.query = function (this: pg.Client, ...a: unknown[]) { asked++; return query.apply(this, a) } as typeof pg.Client.prototype.query
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>, cookie = ''
before(async () => { ({ app, db, owner, teardown } = await setup()); cookie = await login(app, 'layla@marwacoast.example') })
after(() => teardown())
const post = (url: string, payload: object = {}) => app.inject({ method: 'POST', url: `/api${url}`, headers: { cookie }, payload })
const get = async (url: string) => (await app.inject({ url: `/api${url}`, headers: { cookie } })).json()

test('200 lines: every line keeps its own price, stock, back order and total, in the order given', async () => {
  const cust = (await get('/customers?active=all&limit=5')).rows[0]
  await owner.query(`UPDATE party SET credit_limit=0 WHERE company_id='marwa' AND id=$1`, [cust.id])
  await owner.query(`INSERT INTO item (company_id, sku, name, uom, kind, sale_price, tax_code) SELECT 'marwa', 'LONG-'||lpad(g::text,3,'0'), 'Long order item '||g, 'PCS', CASE WHEN g % 10 = 0 THEN 'service' ELSE 'stock' END, g, CASE WHEN g % 7 = 0 THEN 'ZR' ELSE 'SR' END FROM generate_series(1,200) g`)
  await owner.query(`INSERT INTO stock_balance (company_id, sku, wh, on_hand) SELECT 'marwa', 'LONG-'||lpad(g::text,3,'0'), 'WH-DXB-MAIN', g % 4 FROM generate_series(1,200) g WHERE g % 3 = 0 AND g % 10 <> 0 ON CONFLICT DO NOTHING`)
  // given in the opposite order of their codes
  const n = Array.from({ length: 200 }, (_, i) => 200 - i), sku = (g: number) => `LONG-${String(g).padStart(3, '0')}`
  asked = 0
  const made = await post('/sales-orders', { customerId: cust.id, wh: 'WH-DXB-MAIN', lines: n.map(g => ({ sku: sku(g), qty: '3', ...(g % 5 ? {} : { unitPrice: '2.50', discount: '0.50' }) })) })
  assert.equal(made.statusCode, 200, made.body)
  const o = made.json()
  assert.deepEqual(o.lines.map((l: { sku: string }) => l.sku), n.map(sku))
  const net = n.reduce((s, g) => s + (g % 5 ? 3 * g : 7), 0), vat = n.reduce((s, g) => s + (g % 7 ? Math.round((g % 5 ? 3 * g : 7) * 5 + 1e-9) / 100 : 0), 0)
  assert.equal(Number(o.subtotal), net); assert.equal(Number(o.vat).toFixed(2), vat.toFixed(2)); assert.equal(Number(o.total).toFixed(2), (net + vat).toFixed(2))
  const done = await post(`/sales-orders/${o.id}/confirm`)
  assert.equal(done.statusCode, 200, done.body)
  const used = asked
  const rows = await withCompany(db, 'marwa', async tx => (await tx.query(`SELECT l.sku, l.line_no, l.reserved_qty::float AS held, l.back_ordered_qty::float AS back, b.reserved::float AS reserved FROM sales_line l LEFT JOIN stock_balance b ON b.company_id=l.company_id AND b.sku=l.sku AND b.wh='WH-DXB-MAIN' WHERE l.company_id='marwa' AND l.doc_kind='so' AND l.doc_id=$1 ORDER BY l.line_no`, [o.id])).rows)
  for (const [i, g] of n.entries()) {
    const free = g % 10 === 0 ? 0 : g % 3 === 0 ? g % 4 : 0
    assert.deepEqual(rows[i], { sku: sku(g), line_no: i + 1, held: free, back: g % 10 === 0 ? 0 : 3 - free, reserved: g % 10 === 0 ? null : free }, sku(g))
  }
  assert.equal(done.json().shortages.length, rows.filter(r => r.back > 0).length)
  assert.deepEqual(done.json().shortages, [...done.json().shortages].sort(), 'told in the order of the item codes, as before')
  assert.ok(used < 150, `${used} questions to the database`)
})

test('the first line that is wrong is named, as before', async () => {
  const cust = (await get('/customers?active=all&limit=5')).rows[0]
  const order = (lines: object[]) => post('/sales-orders', { customerId: cust.id, wh: 'WH-DXB-MAIN', lines })
  const why = async (lines: object[]) => { const r = await order(lines); return `${r.statusCode} ${r.json().message}` }
  assert.match(await why([{ sku: 'LONG-001', qty: '1' }, { sku: 'NOPE-1', qty: '1' }, { sku: 'NOPE-2', qty: '1' }]), /^404 .*NOPE-1/)
  assert.match(await why([{ sku: 'LONG-001', qty: '1' }, { sku: 'LONG-001', qty: '2' }]), /^400 LONG-001 is listed twice/)
  assert.match(await why([{ sku: 'LONG-001', qty: '1', discount: '5' }]), /^400 LONG-001: the discount is more/)
  await owner.query(`UPDATE item SET active=false WHERE company_id='marwa' AND sku='LONG-002'`)
  assert.match(await why([{ sku: 'LONG-002', qty: '1' }]), /^400 LONG-002 is inactive/)
  await owner.query(`UPDATE item SET min_price=50 WHERE company_id='marwa' AND sku='LONG-003'`)
  assert.match(await why([{ sku: 'LONG-003', qty: '1', unitPrice: '10' }]), /^409 LONG-003 cannot be sold below AED 50.00/)
})
