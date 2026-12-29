/* Workflow Studio, Phase 3: where work waits. How long documents really wait at each step and approval, what waits now, the
   comparison with the time before, the suggestions, and who may see what. The clock is moved by changing the recorded times. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js' // first: it starts the whole app, whose parts need each other
import { today } from '../src/stock.js'
import { figure } from '../src/process/times.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const T = today()
const times = (who: string, q = 'flow=sales') => ok(req('GET', `/process/times?${q}`, who))
const step = async (id: string, q?: string, who = 'layla') => ((await times(who, q)).steps as R[]).find(s => s.id === id)
const publish = async (flow: string, definition: object) => { await ok(req('PUT', `/process/templates/pt-${flow}/draft`, 'layla', { definition })); await ok(req('POST', `/process/templates/pt-${flow}/publish`, 'layla', { note: 'test' })) }
/** Set when something was recorded, so many hours ago. */
const auditAt = (entity: string, id: string, action: string, hoursAgo: number) => owner.query(`UPDATE audit_log SET at = now() - $4 * interval '1 hour' WHERE entity=$1 AND entity_id=$2 AND action=$3`, [entity, id, action, hoursAgo])
const at = (table: string, id: string, col: string, hoursAgo: number) => owner.query(`UPDATE ${table} SET ${col} = now() - $2 * interval '1 hour' WHERE id=$1`, [id, hoursAgo])
const near = (a: number, b: number, what = '') => assert.ok(Math.abs(a - b) < 0.1, `${what}: ${a}, not ${b}`)
const order = async (qty = 5, extra: object = {}) => {
  const so = await ok(req('POST', '/sales-orders', 'layla', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty, unitPrice: '60' }], ...extra }))
  if (so.status === 'draft') await ok(req('POST', `/sales-orders/${so.id}/confirm`, 'layla', {}))
  return so
}
before(async () => {
  ({ app, owner, teardown } = await setup())
  // the append-only guards are lifted so that the test can move the clock; the app itself never can
  for (const t of ['audit_log', 'approval_step', 'sales_invoice', 'delivery_note', 'goods_receipt', 'purchase_bill', 'process_version', 'customer_receipt', 'supplier_payment']) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`)
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  await ok(req('GET', '/process/setup', 'layla'))
})
after(async () => teardown?.())

test('the usual time is the middle one, so one forgotten document does not change it', () => {
  assert.deepEqual(figure([]), { count: 0, usual: null, longest: null })
  assert.deepEqual(figure([5, 1, 900]), { count: 3, usual: 5, longest: 900 })
  assert.deepEqual(figure([4, 2]), { count: 2, usual: 3, longest: 4 })
})

test('who may see it: whoever opens Workflow Studio; a branch that is not theirs is refused; odd questions are refused', async () => {
  assert.equal((await req('GET', '/process/times?flow=sales', 'yousuf')).statusCode, 403)
  assert.equal((await req('GET', '/process/times?flow=sales', 'aisha')).statusCode, 403)
  assert.equal((await app.inject({ method: 'GET', url: '/api/process/times?flow=sales' })).statusCode, 401)
  for (const q of ['flow=other', 'flow=sales&days=7', 'flow=sales&days=abc']) assert.equal((await req('GET', `/process/times?${q}`, 'layla')).statusCode, 400, q)
  for (const f of ['sales', 'purchase', 'transfer', 'books']) await times('arjun', `flow=${f}`)
  // a Finance user of one branch: its figures only
  await owner.query(`UPDATE app_user SET all_branches=false WHERE id=(SELECT id FROM app_user WHERE email='arjun@marwacoast.example')`)
  await owner.query(`INSERT INTO user_branch (company_id, user_id, branch_id) SELECT company_id, id, 'BR-SHJ' FROM app_user WHERE email='arjun@marwacoast.example' ON CONFLICT DO NOTHING`)
  await owner.query(`DELETE FROM user_branch WHERE branch_id <> 'BR-SHJ' AND user_id=(SELECT id FROM app_user WHERE email='arjun@marwacoast.example')`)
  C.arjun = await login(app, 'arjun@marwacoast.example')
  assert.equal((await req('GET', '/process/times?flow=sales&branchId=BR-DXB', 'arjun')).statusCode, 403)
  const so = await order(), docs = async (who: string) => (await step('delivery_note', undefined, who))!.now.docs.map((d: R) => d.no)
  await auditAt('sales_order', so.id, 'confirm', 5000)
  assert.ok((await docs('layla')).includes(so.docNo)); assert.equal((await docs('arjun')).includes(so.docNo), false)
  await owner.query(`UPDATE app_user SET all_branches=true WHERE email='arjun@marwacoast.example'`); C.arjun = await login(app, 'arjun@marwacoast.example')
  assert.ok((await docs('arjun')).includes(so.docNo))
  await ok(req('POST', `/sales-orders/${so.id}/cancel`, 'layla', {}))
})

test('a sale step by step: confirm, deliver in part, invoice, pay', async () => {
  const b = Object.fromEntries((await times('layla')).steps.map((s: R) => [s.id, s])) as Record<string, R>
  const so = await order(10)
  await auditAt('sales_order', so.id, 'create', 100); await auditAt('sales_order', so.id, 'confirm', 90)
  let d = (await step('delivery_note'))!
  assert.equal(d.now.count, b.delivery_note!.now.count + 1); near(d.now.docs.find((x: R) => x.no === so.docNo).hours, 90, 'waits to go out')
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, 'layla', { date: T, vehicle: '', lines: [{ lineNo: 1, qty: 4 }] }))
  const dn = (await owner.query<{ id: string; doc_no: string }>('SELECT id, doc_no FROM delivery_note WHERE so_id=$1', [so.id])).rows[0]!
  await at('delivery_note', dn.id, 'posted_at', 60)
  d = (await step('delivery_note'))!
  assert.equal(d.count, b.delivery_note!.count + 1, 'the first delivery ends the wait'); near(d.slow.find((x: R) => x.no === so.docNo).hours, 30)
  assert.ok(d.now.docs.some((x: R) => x.no === so.docNo), 'and the rest of the goods still waits')
  let i = (await step('invoice'))!
  near(i.now.docs.find((x: R) => x.no === dn.doc_no).hours, 60, 'delivered, not invoiced')
  await ok(req('POST', `/sales-orders/${so.id}/invoice`, 'layla', { date: T, delivered: true, lines: [{ lineNo: 1, qty: 4 }] }))
  const inv = (await owner.query<{ id: string; doc_no: string; total: string }>('SELECT id, doc_no, total FROM sales_invoice WHERE so_id=$1', [so.id])).rows[0]!
  await at('sales_invoice', inv.id, 'posted_at', 40)
  i = (await step('invoice'))!
  assert.equal(i.now.docs.some((x: R) => x.no === dn.doc_no), false); near(i.slow.find((x: R) => x.no === dn.doc_no).hours, 20)
  assert.ok((await step('payment'))!.now.count >= 1)
  await ok(req('POST', '/customer-receipts', 'layla', { customerId: 'c1', date: T, bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] }))
  const pay = (await step('payment'))!
  assert.equal(pay.count, b.payment!.count + 1); near(pay.slow.find((x: R) => x.no === inv.doc_no).hours, 40); assert.equal(pay.whose, 'customer')
  const c = (await step('sales_order'))!; assert.equal(c.count, b.sales_order!.count + 1 )
})

test('approvals: the wait, each person from when it reached them, what came back, and one that waits now', async () => {
  await publish('sales', { approvals: [{ id: 'r-big', name: 'Large orders', gate: 'sales_order.confirm', conditions: { amountFrom: 1000 }, levels: [{ roles: ['finance'] }, { roles: ['owner'] }] }] })
  const send = async () => { const so = await ok(req('POST', '/sales-orders', 'aisha', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 20, unitPrice: '60' }] })); const r = await req('POST', '/approvals', 'aisha', { docType: 'sales_order', docId: so.id }); assert.equal(r.statusCode, 200, r.body); return (await owner.query<{ id: string }>(`SELECT id FROM approval_request WHERE doc_id=$1`, [so.id])).rows[0]!.id }
  const decide = async (id: string, sent: number, first: number, second: number, how = 'approve') => {
    await ok(req('POST', `/approvals/${id}/approve`, 'arjun', {})); await ok(req('POST', `/approvals/${id}/${how}`, 'layla', how === 'approve' ? {} : { reason: 'Price is missing' }))
    await at('approval_request', id, 'requested_at', sent); await owner.query(`UPDATE approval_step SET at = now() - (CASE level_no WHEN 1 THEN $2 ELSE $3 END)::numeric * interval '1 hour' WHERE request_id=$1`, [id, first, second]); await at('approval_request', id, 'decided_at', second)
  }
  await decide(await send(), 30, 28, 10); await decide(await send(), 30, 29, 9); await decide(await send(), 40, 37, 17, 'send-back')
  const open = await send(); await at('approval_request', open, 'requested_at', 12)
  const a = ((await times('layla')).approvals as R[]).find(x => x.ruleId === 'r-big')!
  assert.deepEqual([a.count, a.approved, a.sentBack, a.rejected, a.step, a.now.count], [3, 2, 1, 0, 'sales_order', 1])
  near(a.usual, 21); near(a.longest, 23); near(a.now.oldest, 12)
  const p = Object.fromEntries((a.people as R[]).map(x => [x.name.split(' ')[0], x.usual])); near(p.Arjun, 2); near(p.Layla, 20)
  await ok(req('POST', `/approvals/${open}/approve`, 'arjun', {})); await ok(req('POST', `/approvals/${open}/approve`, 'layla', {}))
})

test('suggestions follow the figures and the rule in force, and go away once the setting is changed', async () => {
  await owner.query(`UPDATE approval_request SET status='approved' WHERE rule->>'id'='r-big'`)
  const ids = (await owner.query<{ id: string }>(`SELECT id FROM approval_request WHERE rule->>'id'='r-big' ORDER BY id`)).rows.map(r => r.id)
  const kinds = async () => ((await times('layla')).tips as R[]).filter(t => t.name === 'Large orders').map(t => t.kind)
  assert.deepEqual(await kinds(), [], 'four approvals are too few to say anything')
  const copy = (k: number) => owner.query(`INSERT INTO approval_request (company_id,id,doc_type,doc_id,doc_no,doc_version,gate,branch_id,amount,rule,status,requested_by,requested_at,decided_at) SELECT company_id, 'cp-'||$2||'-'||g, doc_type, 'cp-'||$2||'-'||g, 'SO-T'||g, 1, gate, branch_id, 5000, rule, 'approved', requested_by, now() - interval '20 hours', now() - interval '8 hours' FROM approval_request, generate_series(1,$3::int) g WHERE id=$1`, [ids[0], String(k), k])
  await copy(2); assert.deepEqual(await kinds(), ['reminder'])
  await copy(6); assert.deepEqual(await kinds(), ['limit'], 'twelve, every one approved as it was')
  // a higher amount is worked out from what was approved: 1,200 four times and 5,000 eight times, asked from 1,000
  const higher = async () => ((await times('layla')).tips as R[]).find(t => t.kind === 'limit')
  assert.equal((await higher())!.ruleId, 'r-big'); assert.deepEqual((await higher())!.limit, { from: 1000, to: 5000, saved: 12 })
  await owner.query(`UPDATE approval_request SET amount=13870 WHERE id LIKE 'cp-%'`); assert.deepEqual((await higher())!.limit, { from: 1000, to: 13000, saved: 4 }, 'a round amount, not above the middle one')
  await owner.query(`UPDATE approval_request SET amount=1000 WHERE id LIKE 'cp-%'`); assert.equal((await higher())!.limit, undefined, 'none stood above the amount it asks from: nothing to propose')
  await owner.query(`UPDATE approval_request SET status='sent_back' WHERE id IN ('cp-6-1','cp-6-2','cp-6-3')`); assert.deepEqual(await kinds(), ['returned', 'reminder'])
  const lv = (r: string) => ({ roles: [r], remindAfterHours: 4 })
  await publish('sales', { approvals: [{ id: 'r-big', name: 'Large orders', gate: 'sales_order.confirm', conditions: { amountFrom: 1000 }, levels: [lv('finance'), lv('owner')] }] }); assert.deepEqual(await kinds(), ['returned'])
  await publish('sales', {}); assert.deepEqual(await kinds(), [], 'the rule is no longer in use')
})

test('before and after a new version: only waits that lie on one side of the change', async () => {
  const v = (await owner.query<{ id: string }>(`SELECT id FROM process_version WHERE template_id='pt-sales' AND status='published'`)).rows[0]!.id
  await at('process_version', v, 'published_at', 100)
  await owner.query(`UPDATE approval_request SET requested_at = now() - interval '400 hours', decided_at = now() - interval '390 hours' WHERE rule->>'id'='r-big'`)
  const put = (id: string, s: number, e: number) => owner.query(`UPDATE approval_request SET requested_at = now() - $2 * interval '1 hour', decided_at = now() - $3 * interval '1 hour' WHERE id=$1`, [id, s, e])
  await put('cp-6-1', 180, 150); await put('cp-6-2', 90, 85); await put('cp-6-3', 120, 80); await put('cp-6-4', 210, 190)
  const r = await times('layla', `flow=sales&since=${v}`), a = (r.approvals as R[]).find(x => x.ruleId === 'r-big')!
  assert.deepEqual([a.count, a.before.count], [1, 1], 'sent before and decided after belongs to neither'); near(a.usual, 5); near(a.before.usual, 30)
  assert.ok((r.versions as R[]).some(x => x.id === v)); assert.equal((r.versions as R[]).some(x => x.versionNo === 1 && !x.branch), false)
})

test('buying: order, goods, bill and payment; a bill entered for part leaves the rest waiting', async () => {
  const po = await ok(req('POST', '/purchase-orders', 'layla', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }] }))
  if (po.status === 'draft') await ok(req('POST', `/purchase-orders/${po.id}/confirm`, 'layla', {}))
  await at('purchase_order', po.id, 'created_at', 200); await auditAt('purchase_order', po.id, 'confirm', 190)
  await ok(req('POST', `/purchase-orders/${po.id}/receive`, 'layla', { lines: [{ lineNo: 1, qty: 10 }] }))
  const g = (await owner.query<{ id: string; doc_no: string }>('SELECT id, doc_no FROM goods_receipt WHERE po_id=$1', [po.id])).rows[0]!; await at('goods_receipt', g.id, 'posted_at', 90)
  const q = 'flow=purchase'
  near((await step('goods_receipt', q))!.slow.find((x: R) => x.no === po.docNo).hours, 100)
  near((await step('bill', q))!.now.docs.find((x: R) => x.no === g.doc_no).hours, 90)
  const bill = (qty: number, no: string) => ok(req('POST', '/purchase-bills', 'layla', { supplierId: 's3', supplierInvoiceNo: no, date: T, poId: po.id, lines: [{ poLineNo: 1, qty }] }))
  await bill(6, 'W-1'); let b = (await step('bill', q))!
  assert.ok(b.now.docs.some((x: R) => x.no === g.doc_no), 'four are still to be billed'); assert.ok(b.slow.some((x: R) => x.no === g.doc_no))
  await bill(4, 'W-2'); b = (await step('bill', q))!; assert.equal(b.now.docs.some((x: R) => x.no === g.doc_no), false)
  assert.equal((await step('payment', q))!.whose, 'terms')
  // goods in two deliveries: the bill for the first leaves only the second waiting
  const p2 = await ok(req('POST', '/purchase-orders', 'layla', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }] }))
  if (p2.status === 'draft') await ok(req('POST', `/purchase-orders/${p2.id}/confirm`, 'layla', {}))
  for (const qty of [6, 4]) await ok(req('POST', `/purchase-orders/${p2.id}/receive`, 'layla', { lines: [{ lineNo: 1, qty }] }))
  const two = (await owner.query<{ id: string; doc_no: string }>('SELECT id, doc_no FROM goods_receipt WHERE po_id=$1 ORDER BY posted_at', [p2.id])).rows
  await at('goods_receipt', two[0]!.id, 'posted_at', 50); await at('goods_receipt', two[1]!.id, 'posted_at', 20)
  await ok(req('POST', '/purchase-bills', 'layla', { supplierId: 's3', supplierInvoiceNo: 'W-3', date: T, poId: p2.id, lines: [{ poLineNo: 1, qty: 6 }] })); b = (await step('bill', q))!
  assert.deepEqual(two.map(g => b.now.docs.some((x: R) => x.no === g.doc_no)), [false, true]); assert.deepEqual(two.map(g => b.slow.some((x: R) => x.no === g.doc_no)), [true, false])
})

test('working hours: the company’s own steps count only the hours it is at work, a customer’s every hour', async () => {
  const day = { from: '09:00', to: '18:00' }
  await owner.query(`INSERT INTO work_calendar (company_id, branch_id, active, hours) VALUES ('marwa','',true,$1) ON CONFLICT (company_id, branch_id) DO UPDATE SET active=true, hours=EXCLUDED.hours`, [JSON.stringify(Array(7).fill(day))])
  const so = await order(1), r0 = await times('layla'); assert.equal(r0.working, true)
  await auditAt('sales_order', so.id, 'confirm', 240) // ten whole days
  const s = (await step('delivery_note'))!; assert.equal(s.day, 9); near(s.now.docs.find((x: R) => x.no === so.docNo).hours, 90)
  assert.equal((await step('payment'))!.day, 24)
})

test('stock transfers: until they are sent and until they are received', async () => {
  const t = await ok(req('POST', '/transfers', 'layla', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', date: T, lines: [{ sku: 'MCB-32', qty: 2 }] })), q = 'flow=transfer'
  assert.ok((await step('dispatch', q))!.now.docs.some((x: R) => x.no === t.docNo))
  await ok(req('POST', `/transfers/${t.id}/dispatch`, 'layla', {}))
  assert.equal((await step('dispatch', q))!.now.docs.some((x: R) => x.no === t.docNo), false); assert.ok((await step('receive', q))!.now.docs.some((x: R) => x.no === t.docNo))
  await ok(req('POST', `/transfers/${t.id}/receive`, 'layla', { lines: [{ lineNo: 1, qty: 2 }] })); const s = (await step('receive', q))!
  assert.equal(s.now.docs.some((x: R) => x.no === t.docNo), false); assert.ok(s.count >= 1)
})
