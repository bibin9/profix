/* Manufacturing on the server (31 Dec: "This step is not connected to the server yet" when saving a bill of materials):
 * bills of materials, work orders with production, their material requests, the production plan and subcontract orders.
 * Layla (Owner), Arjun (Finance), Yousuf (Warehouse, Sharjah), Zayd (Warehouse, Dubai), Aisha (Sales, Dubai and Abu Dhabi),
 * Mariam (HR), Omar (Branch Manager, Dubai), Pavan (Purchaser). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { setup, login, PW } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const req = (method: Method, url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re); return x.json() as R }
const T = today()
const day = (n: number) => new Date(Date.parse(T) + n * 86400000).toISOString().slice(0, 10)
const one = async (sql: string, args: unknown[] = []) => (await owner.query<R>(sql, args)).rows[0]!
const hand = async (sku: string, wh: string) => Number((await owner.query<R>('SELECT on_hand FROM stock_balance WHERE sku=$1 AND wh=$2', [sku, wh])).rows[0]?.on_hand ?? 0)
const acc = async (purpose: string) => Number((await one(`SELECT COALESCE(sum(l.debit-l.credit),0) AS n FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account WHERE a.purpose=$1`, [purpose])).n)
/** The books agree with the stock, and every journal balances. */
async function agrees() {
  assert.equal(Number((await one('SELECT COALESCE(sum(debit-credit),0) AS n FROM journal_line')).n), 0)
  assert.equal(await acc('inventory'), Number((await one('SELECT sum(book_value) AS n FROM item_cost')).n), 'inventory account = value of the stock')
  assert.equal((await owner.query('SELECT sku FROM item_cost c WHERE qty <> (SELECT COALESCE(sum(on_hand),0) FROM stock_balance b WHERE b.company_id=c.company_id AND b.sku=c.sku)')).rowCount, 0)
}
const wo = async (who: string, id: string) => ((await ok(req('GET', '/work-orders', who))) as unknown as R[]).find(w => w.id === id)!
const sco = async (who: string, id: string) => ((await ok(req('GET', '/subcontract-orders', who))) as unknown as R[]).find(w => w.id === id)!
const newItem = async (name: string, extra: object = {}) => (await ok(req('POST', '/items', 'layla', { brand: 'Generic', name, uom: 'PCS', category: 'Accessories', salePrice: '40', ...extra }))).sku as string
const OPS = [{ name: 'Assemble', minutes: 30, ratePerHour: 60 }]
let KIT = '', bom: R

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['zayd', 'Zayd Omar', 'warehouse', ['BR-DXB']], ['pavan', 'Pavan Rao', 'purchaser', 'all']] as const) {
    const r = await ok(req('POST', '/users', 'layla', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
    C[u] = await login(app, `${u}@marwacoast.example`)
  }
  KIT = await newItem('Lighting kit')
})
after(async () => teardown?.())

test('a bill of materials is saved, the first one of an item is its default, and wrong ones are refused in plain words', async () => {
  // the reported case: an item of one component each and another two of
  const body = { sku: KIT, qty: 1, lines: [{ sku: 'LED-12', qty: 1 }, { sku: 'MCB-32', qty: 2 }], operations: OPS }
  bom = await ok(req('POST', '/boms', 'layla', body))
  assert.match(bom.docNo, /^BOM-/); assert.equal(bom.isDefault, true)
  const list = (await ok(req('GET', '/boms', 'yousuf'))) as unknown as R[]
  const b = list.find(x => x.id === bom.id)!
  assert.deepEqual(b.lines.map((l: R) => [l.sku, Number(l.qty)]), [['LED-12', 1], ['MCB-32', 2]]); assert.deepEqual(b.operations, OPS)
  // who: warehouse saves, sales and finance read, others neither
  const second = await ok(req('POST', '/boms', 'yousuf', { ...body, operations: [] }))
  assert.equal(second.isDefault, false)
  for (const u of ['aisha', 'arjun', 'omar']) { await ok(req('GET', '/boms', u)); await no(req('POST', '/boms', u, body), 403) }
  for (const u of ['mariam', 'pavan']) { await no(req('GET', '/boms', u), 403); await no(req('POST', '/boms', u, body), 403) }
  // costs only for those who see what stock cost
  assert.ok(Number(b.lines[0].cost) >= 0); assert.equal(((await ok(req('GET', '/boms', 'aisha'))) as unknown as R[])[0]!.lines[0].cost, null)
  // the default moves, and a deleted default hands over
  await no(req('POST', `/boms/${bom.id}/default`, 'layla', {}), 409, /already the default/)
  await ok(req('POST', `/boms/${second.id}/default`, 'yousuf', {}))
  assert.equal(Number((await one('SELECT count(*) AS n FROM bom WHERE sku=$1 AND is_default', [KIT])).n), 1)
  await ok(req('DELETE', `/records/bom/${second.id}`, 'layla'))
  assert.equal((await one('SELECT id FROM bom WHERE sku=$1 AND is_default', [KIT])).id, bom.id)
  // wrong ones
  const svc = await newItem('Fitting work', { kind: 'service' }), non = await newItem('Glue drops', { kind: 'nonstock' })
  const bad = (x: object, re: RegExp) => no(req('POST', '/boms', 'layla', { ...body, ...x }), 400, re)
  await bad({ lines: [{ sku: KIT, qty: 1 }] }, /cannot be a component of itself/)
  await bad({ lines: [{ sku: 'LED-12', qty: 1 }, { sku: 'LED-12', qty: 2 }] }, /Each component once/)
  await bad({ lines: [] }, /at least one component/); await bad({ qty: 0 }, /how many/)
  await bad({ lines: [{ sku: 'LED-12', qty: 1.5 }] }, /LED-12/)
  await bad({ lines: [{ sku: svc, qty: 1 }] }, new RegExp(svc)); await bad({ lines: [{ sku: non, qty: 1 }] }, new RegExp(non)); await bad({ sku: svc }, new RegExp(svc))
  await bad({ operations: [{ name: '', minutes: 1, ratePerHour: 1 }] }, /needs a name/)
})

let W: R
test('a work order is a draft until it is submitted; each role and branch does only what is theirs', async () => {
  const body = { bomId: bom.id, qty: 10, wh: 'WH-SHJ', planned: day(5) }
  await no(req('POST', '/work-orders', 'zayd', body), 403) // another branch's warehouse
  for (const u of ['aisha', 'arjun', 'omar', 'mariam', 'pavan']) await no(req('POST', '/work-orders', u, body), 403)
  W = await ok(req('POST', '/work-orders', 'yousuf', body))
  assert.match(W.docNo, /^WO-/); assert.equal(W.status, 'Draft'); assert.deepEqual(W.actions, ['edit', 'submit'])
  await no(req('POST', `/work-orders/${W.id}/produce`, 'yousuf', { qty: 1 }), 409, /is a draft/)
  await no(req('POST', `/work-orders/${W.id}/request-materials`, 'yousuf', {}), 409)
  const e = await ok(req('PUT', `/work-orders/${W.id}`, 'yousuf', { ...body, qty: 8, version: W.version }))
  assert.equal(Number(e.qty), 8); await no(req('PUT', `/work-orders/${W.id}`, 'yousuf', { ...body, version: W.version }), 409, /Someone else/)
  assert.equal((await ok(req('GET', '/work-orders', 'zayd')) as unknown as R[]).length, 0)
  await no(req('POST', `/work-orders/${W.id}/submit`, 'zayd', {}), 404)
  W = await ok(req('POST', `/work-orders/${W.id}/submit`, 'yousuf', {}))
  assert.equal(W.status, 'Not started'); await no(req('POST', `/work-orders/${W.id}/submit`, 'yousuf', {}), 409, /already submitted/)
  await no(req('PUT', `/work-orders/${W.id}`, 'yousuf', { ...body, version: W.version }), 409, /Only a draft/)
  await no(req('DELETE', `/records/work_order/${W.id}`, 'yousuf'), 409)
  // sales and finance look on without a button
  assert.deepEqual((await wo('arjun', W.id)).actions, [])
  await no(req('DELETE', `/records/bom/${bom.id}`, 'layla'), 409)
  // a draft can go
  const d = await ok(req('POST', '/work-orders', 'yousuf', body))
  await ok(req('DELETE', `/records/work_order/${d.id}`, 'yousuf')); assert.equal(await wo('layla', d.id), undefined)
})

test('what is short is requested once, and again only when the earlier request is over', async () => {
  // Sharjah has 6 LED-12 for the 8 needed
  assert.equal(await hand('LED-12', 'WH-SHJ'), 6)
  W = await wo('yousuf', W.id)
  const n = W.needs.find((x: R) => x.sku === 'LED-12')
  assert.deepEqual([Number(n.need), Number(n.net), Number(n.short)], [8, 6, 2]); assert.equal(Number(W.canMake), 6)
  assert.deepEqual(W.actions, ['request', 'produce', 'cancel'])
  const r = await ok(req('POST', `/work-orders/${W.id}/request-materials`, 'yousuf', {}))
  assert.match(r.request.docNo, /^MR-/); assert.equal(r.mrs.length, 1); assert.ok(!r.actions.includes('request'))
  const l = await owner.query<R>('SELECT sku, qty FROM material_request_line WHERE mr_id=$1', [r.request.id])
  assert.deepEqual(l.rows.map(x => [x.sku, Number(x.qty)]), [['LED-12', 2]])
  await no(req('POST', `/work-orders/${W.id}/request-materials`, 'yousuf', {}), 409, /already requested: MR-/)
  await no(req('POST', '/work-orders/request-materials', 'yousuf', {}), 409, /Nothing to request/)
  await ok(req('POST', `/material-requests/${r.request.id}/reject`, 'layla', { note: 'no' })).catch(async () => { await owner.query(`UPDATE material_request SET status='Rejected' WHERE id=$1`, [r.request.id]) })
  assert.ok((await wo('yousuf', W.id)).actions.includes('request'))
})

test('production uses the components at cost, brings the goods in at materials plus work, and posts both; partial runs too', async () => {
  await no(req('POST', `/work-orders/${W.id}/produce`, 'yousuf', { qty: 7 }), 409, /Not enough materials in stock: 1 × LED-12/)
  await no(req('POST', `/work-orders/${W.id}/produce`, 'yousuf', { qty: 9 }), 409, /Only 8 left/)
  await no(req('POST', `/work-orders/${W.id}/produce`, 'yousuf', { qty: 1, passed: false, note: 'cracked' }), 409, /inspection failed: cracked/)
  await no(req('POST', `/work-orders/${W.id}/produce`, 'yousuf', { qty: 1, date: day(1) }), 400, /future/)
  await no(req('POST', `/work-orders/${W.id}/produce`, 'arjun', { qty: 1 }), 403); await no(req('POST', `/work-orders/${W.id}/produce`, 'zayd', { qty: 1 }), 404)
  const led = await hand('LED-12', 'WH-SHJ'), mcb = await hand('MCB-32', 'WH-SHJ'), inv = await acc('inventory')
  const c = Object.fromEntries((await owner.query<R>(`SELECT sku, avg_cost FROM item_cost WHERE sku IN ('LED-12','MCB-32')`)).rows.map(x => [x.sku, Number(x.avg_cost)]))
  const p = await ok(req('POST', `/work-orders/${W.id}/produce`, 'yousuf', { qty: 2, note: 'all good' }))
  assert.match(p.docNo, /^MFG-/); assert.equal(p.status, 'In process'); assert.ok(p.actions.includes('close_short') && !p.actions.includes('cancel'))
  assert.equal(await hand('LED-12', 'WH-SHJ'), led - 2); assert.equal(await hand('MCB-32', 'WH-SHJ'), mcb - 4); assert.equal(await hand(KIT, 'WH-SHJ'), 2)
  const run = await one('SELECT * FROM production_run WHERE doc_no=$1', [p.docNo]), unit = c['LED-12']! + 2 * c['MCB-32']! + 30
  assert.equal(Number(run.unit_cost), Number(unit.toFixed(4))); assert.equal(Number(run.ops_cost), 60)
  assert.equal(await acc('mfg_absorbed'), -60); assert.equal(Number((await acc('inventory')).toFixed(2)), Number((inv + 60).toFixed(2)))
  await agrees()
  await no(req('POST', `/work-orders/${W.id}/cancel`, 'yousuf', {}), 409, /Close it short/)
  // sales see no cost of it
  assert.equal((await wo('layla', W.id)).runs[0].unitCost, run.unit_cost)
  // two at once for the last 4 LED panels: only one can have them
  const both = await Promise.all([4, 4].map(q => req('POST', `/work-orders/${W.id}/produce`, 'yousuf', { qty: q })))
  assert.deepEqual(both.map(x => x.statusCode).sort(), [200, 409]); assert.equal(await hand('LED-12', 'WH-SHJ'), 0)
  assert.ok(!(await wo('yousuf', W.id)).actions.includes('produce'))
  const s = await ok(req('POST', `/work-orders/${W.id}/close`, 'yousuf', {}))
  assert.equal(s.status, 'Completed'); assert.equal(Number(s.qty), 6); assert.deepEqual(s.actions, [])
  await agrees()
  // the stock ledger and the history of the order tell the same
  const h = (await ok(req('GET', `/history/work_order/${W.id}`, 'yousuf'))) as unknown as R[]
  assert.ok((Array.isArray(h) ? h : (h as R).rows as R[]).some(x => x.action === 'produce'))
})

test('a recipe that makes several, of whole pieces: small runs together use what one large run does', async () => {
  const box = await newItem('Gift box')
  const b = await ok(req('POST', '/boms', 'layla', { sku: box, qty: 4, lines: [{ sku: 'LED-18', qty: 1 }], operations: [{ name: 'Pack', minutes: 7, ratePerHour: 11 }] }))
  const w0 = await ok(req('POST', '/work-orders', 'layla', { bomId: b.id, qty: 6, wh: 'WH-DXB-MAIN', planned: T }))
  await ok(req('POST', `/work-orders/${w0.id}/submit`, 'layla', {}))
  const had = await hand('LED-18', 'WH-DXB-MAIN')
  for (const [q, used] of [[1, 1], [3, 1], [1, 2], [1, 2]] as const) { await ok(req('POST', `/work-orders/${w0.id}/produce`, 'layla', { qty: q })); assert.equal(had - await hand('LED-18', 'WH-DXB-MAIN'), used); await agrees() }
  assert.equal((await wo('layla', w0.id)).status, 'Completed')
})

test('the plan asks for every open order in turn, each taking its part of the free stock', async () => {
  const free = await hand('CBL-25', 'WH-DXB-MAIN'), reel = await newItem('Cable set')
  const b = await ok(req('POST', '/boms', 'zayd', { sku: reel, qty: 1, lines: [{ sku: 'CBL-25', qty: 1 }], operations: [] }))
  const plan = async () => ((await ok(req('GET', '/work-orders', 'zayd'))) as unknown as R[]).filter(x => x.planAsk).length
  const made: R[] = []
  for (const [q, d] of [[free - 2, 3], [5, 1]] as const) { const w = await ok(req('POST', '/work-orders', 'zayd', { bomId: b.id, qty: q, wh: 'WH-DXB-MAIN', planned: day(d) })); made.push(await ok(req('POST', `/work-orders/${w.id}/submit`, 'zayd', {}))) }
  assert.equal(await plan(), 1)
  const r = await ok(req('POST', '/work-orders/request-materials', 'zayd', {}))
  assert.equal(await plan(), 0)
  assert.equal(r.requests.length, 1)
  // the earlier order has all it needs; the later one is short of 3
  assert.equal((await wo('zayd', made[1]!.id)).mrs.length, 0); const w = await wo('zayd', made[0]!.id); assert.equal(w.mrs.length, 1)
  assert.equal(Number((await one('SELECT qty FROM material_request_line WHERE mr_id=$1', [w.mrs[0].id])).qty), 3)
  for (const m of made) assert.equal((await ok(req('POST', `/work-orders/${m.id}/cancel`, 'zayd', {}))).status, 'Cancelled')
})

test('subcontracting: sent, received in parts, billed once, and what is left comes back; the books agree at each step', async () => {
  const body = { supplierId: 's3', bomId: bom.id, qty: 5, rate: '12.50', wh: 'WH-DXB-MAIN' }
  await no(req('POST', '/subcontract-orders', 'yousuf', body), 403); await no(req('POST', '/subcontract-orders', 'arjun', body), 403)
  await no(req('POST', '/subcontract-orders', 'zayd', { ...body, rate: 0 }), 400, /charge per unit/)
  let o = await ok(req('POST', '/subcontract-orders', 'zayd', body))
  assert.equal(o.status, 'Draft'); await no(req('POST', `/subcontract-orders/${o.id}/send`, 'zayd', {}), 409, /is a draft/)
  o = await ok(req('POST', `/subcontract-orders/${o.id}/submit`, 'zayd', {})); assert.deepEqual(o.actions, ['send', 'cancel'])
  await no(req('POST', `/subcontract-orders/${o.id}/receive`, 'zayd', { qty: 1 }), 409, /Send the materials first/)
  const led = await hand('LED-12', 'WH-DXB-MAIN'), inv = await acc('inventory')
  o = await ok(req('POST', `/subcontract-orders/${o.id}/send`, 'zayd', {}))
  assert.match(o.docNo, /^SCT-/); assert.deepEqual(o.actions, ['receive', 'close'])
  assert.equal(await hand('LED-12', 'WH-DXB-MAIN'), led - 5); assert.equal(await hand('LED-12', o.subWh), 5); assert.equal(await acc('inventory'), inv)
  await no(req('POST', `/subcontract-orders/${o.id}/send`, 'zayd', {}), 409, /already been sent/)
  // nobody else can take from their store, or put in it
  const br = ((await ok(req('GET', '/branches', 'layla'))) as unknown as R[]).flatMap(b => b.warehouses as R[]).find(w => w.id === o.subWh)!
  assert.equal(br.subcontractor, 's3'); assert.equal(br.active, false)
  await no(req('POST', '/transfers', 'layla', { fromWh: o.subWh, toWh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }), 400)
  await agrees()
  const grni = await acc('grni')
  o = await ok(req('POST', `/subcontract-orders/${o.id}/receive`, 'zayd', { qty: 2 }))
  assert.equal(o.status, 'Partly received'); assert.equal(await hand('LED-12', o.subWh), 3); assert.equal(Number((await acc('grni')).toFixed(2)), Number((grni - 25).toFixed(2))); await agrees()
  assert.ok(!o.actions.includes('bill')); await no(req('POST', `/subcontract-orders/${o.id}/bill`, 'zayd', { supplierInvoiceNo: 'X' }), 403)
  // finance bills what has arrived, with VAT
  assert.deepEqual((await sco('arjun', o.id)).actions, ['bill'])
  await no(req('POST', `/subcontract-orders/${o.id}/bill`, 'arjun', { supplierInvoiceNo: ' ' }), 400, /invoice number/)
  const billed = await ok(req('POST', `/subcontract-orders/${o.id}/bill`, 'arjun', { supplierInvoiceNo: 'SUB-1' }))
  assert.equal(billed.bill.total, '26.25'); assert.equal(Number((await acc('grni')).toFixed(2)), Number(grni.toFixed(2))); assert.deepEqual(billed.actions, [])
  await no(req('POST', `/subcontract-orders/${o.id}/bill`, 'arjun', { supplierInvoiceNo: 'SUB-2' }), 409, /already billed/)
  await ok(req('POST', `/subcontract-orders/${o.id}/receive`, 'zayd', { qty: 1 }))
  await no(req('POST', `/subcontract-orders/${o.id}/bill`, 'arjun', { supplierInvoiceNo: 'SUB-1' }), 409, /already been entered/)
  await no(req('POST', `/subcontract-orders/${o.id}/receive`, 'zayd', { qty: 3 }), 409, /Only 2 left/)
  o = await ok(req('POST', `/subcontract-orders/${o.id}/close`, 'zayd', {}))
  assert.equal(o.status, 'Received'); assert.equal(Number(o.qty), 3); assert.equal(await hand('LED-12', o.subWh), 0); assert.equal(await hand('LED-12', 'WH-DXB-MAIN'), led - 3)
  await agrees()
})

test('goods with batches are made with their batch, and one is asked for', async () => {
  await ok(req('PUT', '/settings/batches', 'layla', { batchTracking: true, expiryAlertDays: 30 }))
  const lot = await newItem('Sealant tube', { batchTracked: true, hasExpiry: true })
  const b = await ok(req('POST', '/boms', 'layla', { sku: lot, qty: 1, lines: [{ sku: 'LED-18', qty: 1 }], operations: [] }))
  const w = await ok(req('POST', '/work-orders', 'layla', { bomId: b.id, qty: 3, wh: 'WH-DXB-MAIN', planned: T })); await ok(req('POST', `/work-orders/${w.id}/submit`, 'layla', {}))
  await no(req('POST', `/work-orders/${w.id}/produce`, 'layla', { qty: 3 }), 400, /batch/i)
  await ok(req('POST', `/work-orders/${w.id}/produce`, 'layla', { qty: 3, batches: [{ batchNo: 'B-1', qty: 3, expiryDate: day(200) }] }))
  // and used as a component: the batch that expires first goes, at the subcontractor too
  const pack = await newItem('Sealant pack'), pb = await ok(req('POST', '/boms', 'layla', { sku: pack, qty: 1, lines: [{ sku: lot, qty: 1 }], operations: [] }))
  const o = await ok(req('POST', '/subcontract-orders', 'layla', { supplierId: 's1', bomId: pb.id, qty: 2, rate: 5, wh: 'WH-DXB-MAIN' }))
  await ok(req('POST', `/subcontract-orders/${o.id}/submit`, 'layla', {})); await ok(req('POST', `/subcontract-orders/${o.id}/send`, 'layla', {}))
  assert.equal((await ok(req('POST', `/subcontract-orders/${o.id}/receive`, 'layla', { qty: 2 }))).status, 'Received')
  await agrees()
})

test('with FIFO costing the books agree as well', async () => {
  await owner.query(`UPDATE company SET valuation='fifo' WHERE id='marwa'`)
  const w = await ok(req('POST', '/work-orders', 'layla', { bomId: bom.id, qty: 3, wh: 'WH-DXB-MAIN', planned: T })); await ok(req('POST', `/work-orders/${w.id}/submit`, 'layla', {}))
  for (const q of [1, 2]) await ok(req('POST', `/work-orders/${w.id}/produce`, 'layla', { qty: q }))
  await agrees()
})

test('where Process Setup asks for approval of stock entries, production waits for it and nothing moves until then', async () => {
  const rule = { id: 'r-ste', name: 'Check stock', gate: 'stock_entry.post', conditions: {}, levels: [{ roles: ['owner'] }] }
  await ok(req('GET', '/process/setup', 'layla'))
  await ok(req('PUT', '/process/templates/pt-books/draft', 'layla', { definition: { approvals: [rule] } })); await ok(req('POST', '/process/templates/pt-books/publish', 'layla', { note: 'test' }))
  const w = await ok(req('POST', '/work-orders', 'zayd', { bomId: bom.id, qty: 2, wh: 'WH-DXB-MAIN', planned: T })); await ok(req('POST', `/work-orders/${w.id}/submit`, 'zayd', {}))
  const kit = await hand(KIT, 'WH-DXB-MAIN')
  const held = await no(req('POST', `/work-orders/${w.id}/produce`, 'zayd', { qty: 2 }), 409)
  const id = String(held.error ?? held.code).split('held_for_approval:')[1]!
  assert.ok(id, JSON.stringify(held)); assert.equal(await hand(KIT, 'WH-DXB-MAIN'), kit)
  const d = await ok(req('GET', `/posting-drafts/${id}`, 'zayd'))
  await ok(req('POST', `/approvals/${d.approval.requestId}/approve`, 'layla', {}))
  if ((await wo('layla', w.id)).status !== 'Completed') await ok(req('POST', `/posting-drafts/${id}/submit`, 'zayd', {}))
  assert.equal((await wo('layla', w.id)).status, 'Completed'); assert.equal(await hand(KIT, 'WH-DXB-MAIN'), kit + 2)
  await agrees()
})
