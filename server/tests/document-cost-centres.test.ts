/* 29 Dec (client): one cost centre for the whole sale, purchase or journal, a line's own where it differs, and the salesman's
   when none is chosen. Each case follows the documents to the ledger and the registers. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, cust = '', aisha = ''
const C: Record<string, string> = {}, T = today(), WH = 'WH-DXB-MAIN'
const call = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: '/api' + url, payload, headers: { cookie: C[who]! } })
const ok = async (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object): Promise<R> => { const x = await call(method, url, who, payload); assert.equal(x.statusCode, 200, `${method} ${url} ${x.body}`); return x.json() }
const q = async (sql: string, a: unknown[] = []) => (await owner.query(sql, a)).rows as R[]
/** What a document posted, by cost centre: the net (debit less credit) of its income or its expense lines. */
const by = async (src: string, type: string) => Object.fromEntries((await q(`SELECT COALESCE(l.cost_centre,'-') AS cc, sum(l.debit-l.credit)::float8 AS v FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  JOIN account a ON a.company_id=l.company_id AND a.code=l.account WHERE j.company_id='marwa' AND j.source_id=$1 AND a.type=$2 GROUP BY 1 HAVING sum(l.debit-l.credit)<>0 ORDER BY 1`, [src, type])).map(r => [r.cc, Math.round(r.v * 100) / 100]))
const L = (sku: string, qty: number, unitPrice: string, costCentre?: string | null) => ({ sku, qty, unitPrice, ...(costCentre !== undefined ? { costCentre } : {}) })
let n = 0
const ref = () => `CC-${++n}`

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [c, nm] of [['EVENT', 'Trade fair'], ['ONLINE', 'Online shop'], ['OLD', 'Closed desk']]) await owner.query(`INSERT INTO list_value (company_id, list, code, name) VALUES ('marwa','cost_centre',$1,$2)`, [c, nm])
  cust = (await ok('POST', '/customers', 'layla', { name: 'Cost Centre Trading', phone: '+971501112244', city: 'Dubai', creditDays: 30, creditLimit: '500000' })).id
  aisha = (await q(`SELECT id FROM app_user WHERE company_id='marwa' AND email='aisha@marwacoast.example'`))[0]!.id
  for (const s of ['CC-A', 'CC-B']) { await ok('POST', '/items', 'layla', { brand: 'Generic', sku: s, name: s, uom: 'PCS', salePrice: '100' }); await ok('POST', '/adjustments', 'layla', { wh: WH, reason: 'found', lines: [{ sku: s, qty: 200, unitCost: '40' }] }); await ok('POST', '/adjustments', 'layla', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: s, qty: 50, unitCost: '40' }] }) }
  await ok('POST', '/items', 'layla', { brand: 'Generic', sku: 'CC-SRV', name: 'Fitting', uom: 'PCS', kind: 'service', salePrice: '50' })
})
after(async () => teardown?.())

const order = async (b: object) => { const o = await ok('POST', '/sales-orders', 'layla', { customerId: cust, wh: 'WH-SHJ', date: T, ...b }); const now = await ok('GET', `/sales-orders/${o.id}`, 'layla'); if (now.status === 'draft') await ok('POST', `/sales-orders/${o.id}/confirm`, 'layla', {}); return o.id as string }

test('a sales order: the header for every line, one line and a service on their own, followed to a part delivery and its invoice', async () => {
  const id = await order({ costCentre: 'EVENT', lines: [L('CC-A', 10, '100'), L('CC-B', 5, '100', 'ONLINE'), L('CC-SRV', 1, '50', 'EVENT')] })
  const so = await ok('GET', `/sales-orders/${id}`, 'layla')
  assert.equal(so.costCentre, 'EVENT'); assert.deepEqual(so.lines.map((l: R) => l.costCentre ?? null), [null, 'ONLINE', null], 'a line that names the document\'s own follows it')
  const dn = await ok('POST', `/sales-orders/${id}/deliver`, 'yousuf', { lines: [{ lineNo: 1, qty: 4 }, { lineNo: 2, qty: 5 }] })
  const note = dn.deliveries?.at(-1)?.id ?? dn.delivery?.id ?? dn.id
  assert.deepEqual(await by(note, 'Expense'), { EVENT: 160, ONLINE: 200 })
  const inv = await ok('POST', `/sales-orders/${id}/invoice`, 'arjun', { date: T })
  const v = await ok('GET', `/sales-invoices/${inv.id}`, 'arjun')
  assert.equal(v.costCentre, 'EVENT')
  assert.deepEqual(await by(inv.id, 'Income'), { EVENT: -450, ONLINE: -500 })
  await ok('POST', `/sales-invoices/${inv.id}/credit-note`, 'arjun', { reason: 'Damaged', lines: [{ lineNo: v.lines.find((l: R) => l.sku === 'CC-B').lineNo, qty: 1, returnQty: 1 }] })
  const cn = (await q(`SELECT id, cost_centre AS cc FROM credit_note WHERE company_id='marwa' AND invoice_id=$1`, [inv.id]))[0]!
  assert.deepEqual(await by(cn.id, 'Income'), { ONLINE: 100 }, 'the credit note takes it back from where the sale went')
})

test('nothing chosen: the customer\'s, else the salesman\'s own, else the salesman\'s department; no salesman, none', async () => {
  const emp = (await q(`SELECT e.id, e.cost_centre AS cc, d.cost_centre AS dept FROM employee e LEFT JOIN department d ON d.company_id=e.company_id AND d.name=e.department WHERE e.company_id='marwa' AND e.user_id=$1`, [aisha]))[0]!
  const people = await ok('GET', '/salesmen', 'aisha'); assert.equal((people as R[]).find((s: R) => s.id === aisha)!.costCentre, emp.cc ?? emp.dept)
  const sale = (b: object) => ok('POST', '/sales-invoices', 'layla', { customerId: cust, wh: WH, date: T, deliver: true, lines: [L('CC-A', 1, '100')], ...b })
  assert.deepEqual(await by((await sale({ salesmanId: aisha })).id, 'Income'), { [emp.cc ?? emp.dept]: -100 })
  assert.deepEqual(await by((await sale({ salesmanId: null })).id, 'Income'), { '-': -100 })
  await owner.query(`UPDATE employee SET cost_centre='ONLINE' WHERE company_id='marwa' AND id=$1`, [emp.id])
  const own = await sale({ salesmanId: aisha }); assert.deepEqual(await by(own.id, 'Income'), { ONLINE: -100 })
  await owner.query(`UPDATE party SET cost_centre='EVENT' WHERE company_id='marwa' AND id=$1`, [cust])
  assert.deepEqual(await by((await sale({ salesmanId: aisha })).id, 'Income'), { EVENT: -100 })
  const chosen = await sale({ salesmanId: aisha, costCentre: 'SALES' }); assert.deepEqual(await by(chosen.id, 'Income'), { SALES: -100 })
  await owner.query(`UPDATE party SET cost_centre=NULL WHERE company_id='marwa' AND id=$1`, [cust])
  await owner.query(`UPDATE employee SET cost_centre=$2 WHERE company_id='marwa' AND id=$1`, [emp.id, emp.cc])
})

test('changing an order keeps a cost centre left out, takes one cleared off, and refuses one that is not in the master or is switched off', async () => {
  const id = await order({ costCentre: 'OLD', lines: [L('CC-A', 1, '100'), L('CC-B', 1, '100', 'ONLINE')] })
  await owner.query(`UPDATE list_value SET active=false WHERE company_id='marwa' AND list='cost_centre' AND code='OLD'`)
  const amend = async (b: object) => { const cur = await ok('GET', `/sales-orders/${id}`, 'layla'); return call('POST', `/sales-orders/${id}/amend`, 'layla', { version: cur.version, ...b }) }
  assert.equal((await amend({ lines: [L('CC-A', 2, '100'), L('CC-B', 1, '100')] })).statusCode, 200)
  let so = await ok('GET', `/sales-orders/${id}`, 'layla'); assert.equal(so.costCentre, 'OLD'); assert.equal(so.lines[1].costCentre, 'ONLINE')
  assert.equal((await amend({ costCentre: null, lines: [L('CC-A', 2, '100', null), L('CC-B', 1, '100', null)] })).statusCode, 200)
  so = await ok('GET', `/sales-orders/${id}`, 'layla'); assert.equal(so.costCentre ?? null, null); assert.equal(so.lines[1].costCentre ?? null, null)
  for (const bad of ['OLD', 'NOPE']) { const r = await call('POST', '/sales-orders', 'layla', { customerId: cust, wh: WH, date: T, costCentre: bad, lines: [L('CC-A', 1, '100')] }); assert.equal(r.statusCode, 400, bad) }
  assert.equal((await call('POST', '/sales-orders', 'layla', { customerId: cust, wh: WH, date: T, lines: [L('CC-A', 1, '100', 'NOPE')] })).statusCode, 400)
})

test('a purchase order carries it to a part bill; the bill can name another for all of it or for one line; an expense bill and a return', async () => {
  const po = await ok('POST', '/purchase-orders', 'layla', { supplierId: 's2', wh: 'WH-SHJ', date: T, costCentre: 'EVENT', lines: [L('CC-A', 10, '40'), L('CC-B', 10, '40', 'ONLINE')] })
  if ((await ok('GET', `/purchase-orders/${po.id}`, 'layla')).status === 'draft') await ok('POST', `/purchase-orders/${po.id}/confirm`, 'layla', {})
  await ok('POST', `/purchase-orders/${po.id}/receive`, 'yousuf', { date: T, lines: [{ lineNo: 1, qty: 10 }, { lineNo: 2, qty: 10 }] })
  const bill = (b: object) => ok('POST', '/purchase-bills', 'arjun', { supplierId: 's2', supplierInvoiceNo: ref(), poId: po.id, date: T, ...b })
  const ccs = async (id: string) => (await ok('GET', `/purchase-bills/${id}/lines`, 'arjun') as R[]).map((l: R) => l.costCentre ?? null)
  // blank on the bill: what the order chose, for the whole bill and for its line
  const a = await bill({ lines: [{ poLineNo: 1, qty: 4, unitPrice: '41' }, { poLineNo: 2, qty: 4, unitPrice: '41' }] })
  const used = async (id: string) => (await q(`SELECT DISTINCT l.cost_centre AS cc FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id WHERE j.company_id='marwa' AND j.source_id=$1 AND l.cost_centre IS NOT NULL ORDER BY 1`, [id])).map(r => r.cc)
  const billed = async (id: string) => (await ok('GET', '/purchase-bills', 'arjun') as R[]).find((x: R) => x.id === id)!.costCentre
  assert.equal(await billed(a.id), 'EVENT'); assert.deepEqual(await ccs(a.id), [null, 'ONLINE'])
  const b = await bill({ costCentre: 'SALES', lines: [{ poLineNo: 1, qty: 2, unitPrice: '41' }, { poLineNo: 2, qty: 2, unitPrice: '41', costCentre: 'ONLINE' }] })
  assert.deepEqual(await ccs(b.id), [null, 'ONLINE'])
  assert.equal(await billed(b.id), 'SALES')
  const rent = await ok('POST', '/purchase-bills', 'arjun', { supplierId: 's4', supplierInvoiceNo: ref(), branchId: 'BR-SHJ', date: T, costCentre: 'EVENT', lines: [{ account: '6100', description: 'Stand', unitPrice: '300' }, { account: '6100', description: 'Web', unitPrice: '200', costCentre: 'ONLINE' }] })
  assert.deepEqual(await by(rent.id, 'Expense'), { EVENT: 300, ONLINE: 200 })
  const back = await ok('POST', '/purchase-returns', 'layla', { supplierId: 's2', wh: WH, reason: 'Surplus', costCentre: 'EVENT', lines: [L('CC-A', 1, '45')] })
  assert.deepEqual(await used(back.id), ['EVENT'])
  assert.equal((await call('POST', '/purchase-orders', 'layla', { supplierId: 's2', wh: WH, date: T, costCentre: 'NOPE', lines: [L('CC-A', 1, '40')] })).statusCode, 400)
})

test('a journal: one for all, split by line, and the same when it repeats', async () => {
  const lines = [{ account: '6100', debit: '300', costCentre: 'EVENT' }, { account: '6100', debit: '200' }, { account: '1110', credit: '500' }]
  const j = await ok('POST', '/journals', 'arjun', { date: T, narration: 'Split rent', branchId: 'BR-DXB', costCentre: 'SALES', lines })
  assert.deepEqual(await by(j.sourceId, 'Expense'), { EVENT: 300, SALES: 200 })
  const r = await ok('POST', '/recurring', 'arjun', { name: 'Split rent', kind: 'journal', frequency: 'Monthly', start: T, branchId: 'BR-DXB', memo: 'Split rent', journal: lines.map(l => ({ debit: '0', credit: '0', ...l })) })
  assert.equal(r.journal[0].costCentre, 'EVENT')
  const run = await ok('POST', `/recurring/${r.id}/run`, 'arjun', { mode: 'due' }); assert.ok(run.made.length)
  assert.deepEqual(await by(run.made[0].docId, 'Expense'), { '-': 200, EVENT: 300 })
  assert.equal((await call('POST', '/recurring', 'arjun', { name: 'X', kind: 'journal', frequency: 'Monthly', start: T, branchId: 'BR-DXB', memo: 'x', journal: [{ account: '6100', debit: '5', credit: '0', costCentre: 'NOPE' }, { account: '1110', debit: '0', credit: '5' }] })).statusCode, 400)
})

test('the registers show and filter it, with the salesman, for those who may see them', async () => {
  const reg = (side: string, who: string, x = '') => ok('GET', `/registers/${side}?from=${T}&to=${T}${x}`, who)
  const all = await reg('sales', 'arjun', '&type=sales_invoice'), event = await reg('sales', 'arjun', '&type=sales_invoice&cc=EVENT')
  assert.ok(event.rows.length && event.rows.length < all.rows.length); assert.ok(event.rows.every((r: R) => /Trade fair/.test(r.costCentre)))
  assert.ok(all.centres.some((c: R) => c.id === 'ONLINE' && c.name === 'Online shop'))
  const both = await reg('sales', 'aisha', `&type=sales_invoice&cc=EVENT&person=${aisha}`); assert.ok(both.rows.every((r: R) => r.personId === aisha))
  assert.ok((await reg('sales', 'arjun', '&type=sales_invoice&cc=-')).rows.every((r: R) => !r.costCentre))
  assert.ok((await reg('purchase', 'arjun', '&cc=EVENT')).rows.some((r: R) => r.type === 'purchase_order'))
})

test('the registers by line show each line\'s own cost centre, and a goods receipt has its order\'s', async () => {
  const lines = async (side: string, type: string, x = '') => (await ok('GET', `/registers/${side}?from=${T}&to=${T}&type=${type}&detail=1${x}`, 'layla')).lines as R[]
  const id = await order({ costCentre: 'EVENT', lines: [L('CC-A', 2, '100'), L('CC-B', 1, '100', 'ONLINE'), L('CC-SRV', 1, '50')] })
  await ok('POST', `/sales-orders/${id}/deliver`, 'yousuf', { lines: [{ lineNo: 1, qty: 1 }, { lineNo: 2, qty: 1 }] })
  const inv = await ok('POST', `/sales-orders/${id}/invoice`, 'arjun', { date: T })
  const cc = (ls: R[], doc: string) => Object.fromEntries(ls.filter(l => l.id === doc).map(l => [l.sku, l.costCentre]))
  assert.deepEqual(cc(await lines('sales', 'sales_order'), id), { 'CC-A': 'Trade fair', 'CC-B': 'Online shop', 'CC-SRV': 'Trade fair' })
  const got = cc(await lines('sales', 'sales_invoice'), inv.id); assert.equal(got['CC-B'], 'Online shop'); assert.equal(got['CC-A'], 'Trade fair')
  // filtered by a cost centre: only its lines, though the document has both
  assert.deepEqual(Object.keys(cc(await lines('sales', 'sales_order', '&cc=ONLINE'), id)), ['CC-B'])
  assert.ok((await lines('sales', 'delivery_note', '&cc=ONLINE')).every(l => l.costCentre === 'Online shop'))
  // nothing chosen on the sale: a line without any stays blank and does not take its neighbour's item default
  await owner.query(`UPDATE item SET cost_centre='ONLINE' WHERE company_id='marwa' AND sku='CC-B'`); await owner.query(`UPDATE party SET cost_centre=NULL WHERE company_id='marwa' AND id=$1`, [cust])
  const bare = await ok('POST', '/sales-invoices', 'layla', { customerId: cust, wh: WH, date: T, deliver: true, salesmanId: null, lines: [L('CC-A', 1, '100'), L('CC-B', 1, '100')] })
  assert.deepEqual(cc(await lines('sales', 'sales_invoice'), bare.id), { 'CC-A': '', 'CC-B': 'Online shop' })
  await owner.query(`UPDATE item SET cost_centre=NULL WHERE company_id='marwa' AND sku='CC-B'`)
  // a goods receipt of an order for a cost centre is found by it
  const reg = await ok('GET', `/registers/purchase?from=${T}&to=${T}&detail=1&cc=EVENT`, 'layla'), grns = reg.rows.filter((r: R) => r.type === 'goods_receipt')
  assert.ok(grns.length, 'a receipt under Trade fair'); assert.ok(reg.lines.some((l: R) => l.type === 'goods_receipt' && l.costCentre === 'Trade fair')); assert.ok(reg.lines.every((l: R) => l.costCentre !== 'Online shop'))
})
