import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

/* Process Setup: each company sets its own flow (steps, approvals, rules, notifications) and the server enforces it.
   The scenarios run in order on one company; each publishes the setup it needs and the last step of each puts the
   default back. Roles: Layla (Owner), Arjun (Finance), Yousuf (Warehouse, Sharjah), Aisha (Sales, Dubai and Abu Dhabi),
   Mariam (HR), and three added here: Omar (Branch Manager, Dubai), Sara (Sales, Sharjah), Nadia (Finance). */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', BM = '', SAL2 = '', FIN2 = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' | 'DELETE' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof send>, status: number, re?: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); if (re) assert.match((r.json() as Row).message, re); return r.json() as Row }
let userIds: Record<string, string> = {}

before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  for (const [email, name, roleId, branches] of [['omar@marwacoast.example', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara@marwacoast.example', 'Sara Nasser', 'sales', ['BR-SHJ']], ['nadia@marwacoast.example', 'Nadia Aziz', 'finance', 'all']] as const) {
    const u = await ok(send('/api/users', { email, name, roleId, branches, password: PW }, OWN))
    userIds[email.split('@')[0]!] = u.id
    await owner.query(`UPDATE app_user SET must_change_pw=false WHERE id=$1`, [u.id])
  }
  for (const u of (await get('/api/users', OWN)).json() as Row[]) userIds[String(u.email).split('@')[0]!] = u.id
  BM = await login(app, 'omar@marwacoast.example'); SAL2 = await login(app, 'sara@marwacoast.example'); FIN2 = await login(app, 'nadia@marwacoast.example')
})
after(async () => teardown?.())

/** Publish a setup for a flow (company level unless a template id is given). */
const publish = async (flow: string, definition: object, note = 'test setup', tpl = `pt-${flow}`) => {
  await ok(send(`/api/process/templates/${tpl}/draft`, { definition }, OWN, 'PUT'))
  return ok(send(`/api/process/templates/${tpl}/publish`, { note }, OWN))
}
const so = (cookie: string, lines: object[], extra: object = {}, wh = 'WH-DXB-MAIN', customerId = 'c5') => ok(send('/api/sales-orders', { customerId, wh, lines, ...extra }, cookie))
const soGet = async (id: string, cookie: string) => (await get(`/api/sales-orders/${id}`, cookie)).json() as Row
const amountRule = (over: number, levels: object[], extra: object = {}) => ({ id: 'r-amount', name: `Orders above AED ${over}`, gate: 'sales_order.confirm', conditions: { amountFrom: over }, levels, ...extra })
const inbox = async (cookie: string, scope = 'mine') => (await get(`/api/approvals?scope=${scope}`, cookie)).json() as Row[]

test('default setup: nothing changes. Documents carry the same actions, no approval, no pinned version; every company has its default templates', async () => {
  const s = await ok(get('/api/process/setup', OWN) as never)
  assert.deepEqual(s.templates.map((t: Row) => [t.id, t.live.versionNo, JSON.stringify(t.live.definition)]), [['pt-books', 1, '{}'], ['pt-crm', 1, '{}'], ['pt-masters', 1, '{}'], ['pt-purchase', 1, '{}'], ['pt-sales', 1, '{}'], ['pt-transfer', 1, '{}']])
  const o = await so(SAL, [{ sku: 'LED-12', qty: 20 }])
  assert.ok(o.actions.includes('confirm')); assert.equal(o.approval, undefined)
  const c = await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL))
  assert.equal(c.status, 'confirmed')
  assert.equal((await owner.query('SELECT process_snapshot_id FROM sales_order WHERE id=$1', [o.id])).rows[0].process_snapshot_id, null)
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM approval_request')).rows[0].n, 0)
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM notification')).rows[0].n, 0)
  // nothing to send for approval
  const o2 = await so(SAL, [{ sku: 'LED-12', qty: 1 }])
  await refused(send('/api/approvals', { docType: 'sales_order', docId: o2.id }, SAL), 409, /does not need approval/)
})

test('who may open and change Process Setup: the Owner changes it, Finance reads it, Sales, Warehouse and HR are refused', async () => {
  assert.equal((await get('/api/process/setup', OWN)).json().canEdit, true)
  assert.equal((await get('/api/process/setup', FIN)).json().canEdit, false)
  for (const c of [SAL, WH, HR]) assert.equal((await get('/api/process/setup', c)).statusCode, 403)
  for (const c of [FIN, SAL, WH, HR, BM]) await refused(send('/api/process/templates/pt-sales/draft', { definition: {} }, c, 'PUT'), 403)
  await refused(send('/api/process/templates/pt-sales/publish', { note: 'try' }, FIN), 403)
  // a setup that makes no sense is refused with words an admin can act on
  await refused(send('/api/process/templates/pt-sales/draft', { definition: { steps: { invoice: 'disabled' } } }, OWN, 'PUT'), 400, /built in/)
  await refused(send('/api/process/templates/pt-sales/draft', { definition: { approvals: [{ id: 'x', name: 'No approver', gate: 'sales_order.confirm', levels: [{ roles: [], users: [] }] }] } }, OWN, 'PUT'), 400, /at least one approver/)
  await refused(send('/api/process/templates/pt-sales/draft', { definition: { approvals: [{ id: 'x', name: 'Ghost', gate: 'sales_order.confirm', levels: [{ roles: ['nobody'] }] }] } }, OWN, 'PUT'), 400, /does not exist/)
  await refused(send('/api/process/templates/pt-sales/draft', { definition: { approvals: [{ id: 'x', name: 'Wrong step', gate: 'purchase_order.confirm', levels: [{ roles: ['finance'] }] }] } }, OWN, 'PUT'), 400)
  // a draft changes nothing until it is published, and publishing needs a note
  await ok(send('/api/process/templates/pt-sales/draft', { definition: { approvals: [amountRule(1, [{ roles: ['finance'] }])] } }, OWN, 'PUT'))
  const o = await so(SAL, [{ sku: 'LED-12', qty: 5 }])
  assert.ok(o.actions.includes('confirm')); assert.equal(o.approval, undefined)
  await refused(send('/api/process/templates/pt-sales/publish', { note: '' }, OWN), 400)
  await ok(send('/api/process/templates/pt-sales/draft', {}, OWN, 'DELETE'))
  await refused(send('/api/process/templates/pt-sales/publish', { note: 'nothing' }, OWN), 409, /nothing to publish/)
})

test('approval by amount: an order above the limit waits for Finance with a clear message; the API refuses to confirm it; a small order is untouched', async () => {
  await publish('sales', { approvals: [amountRule(50000, [{ name: 'Finance Manager', roles: ['finance'] }])] }, 'Orders above 50,000 need Finance')
  const small = await so(SAL, [{ sku: 'LED-12', qty: 10 }])
  assert.ok(small.actions.includes('confirm')); assert.equal(small.approval, undefined)
  assert.equal((await ok(send(`/api/sales-orders/${small.id}/confirm`, {}, SAL))).status, 'confirmed')

  const big = await so(SAL, [{ sku: 'STL-100', qty: 200 }]) // 200 × 365 = 73,000 + VAT
  assert.ok(!big.actions.includes('confirm')); assert.ok(big.actions.includes('submit_approval'))
  assert.equal(big.approval.status, 'required')
  // enforced on the server, not only by hiding the button
  const r = await refused(send(`/api/sales-orders/${big.id}/confirm`, {}, SAL), 409, /Send it for approval first/)
  assert.equal(r.error ?? r.code, 'approval_required')
  await refused(send(`/api/sales-orders/${big.id}/confirm`, {}, OWN), 409)
  await refused(send(`/api/sales-orders/${big.id}/deliver`, {}, OWN), 409)
  // the warehouse cannot send a sales order for approval; the maker can, once
  await refused(send('/api/approvals', { docType: 'sales_order', docId: big.id }, WH), 404)
  await ok(send('/api/approvals', { docType: 'sales_order', docId: big.id, note: 'Urgent project order' }, SAL))
  await refused(send('/api/approvals', { docType: 'sales_order', docId: big.id }, SAL), 409, /Waiting for Finance Manager approval/)
  const mine = await soGet(big.id, SAL)
  assert.equal(mine.approval.status, 'pending')
  assert.match(mine.approval.message, /^Waiting for Finance Manager approval – total AED 76,650\.00 is above AED 50,000\.00$/)
  assert.deepEqual(mine.actions.filter((a: string) => ['confirm', 'submit_approval', 'approve', 'reject', 'send_back'].includes(a)), [])
  await refused(send(`/api/sales-orders/${big.id}/confirm`, {}, SAL), 409, /Waiting for Finance Manager approval/)
  // Finance sees Approve, Reject and Send back on the order and in the inbox; Sales and the Warehouse do not
  const fin = await soGet(big.id, FIN)
  for (const a of ['approve', 'reject', 'send_back']) assert.ok(fin.actions.includes(a), a)
  assert.equal(fin.approval.canDecide, true)
  const box = await inbox(FIN)
  assert.equal(box.length, 1); assert.equal(box[0]!.docNo, big.docNo); assert.equal(box[0]!.note, 'Urgent project order'); assert.deepEqual(box[0]!.actions, ['approve', 'reject', 'send_back'])
  assert.equal((await inbox(SAL)).length, 0); assert.equal((await inbox(WH)).length, 0)
  assert.equal((await inbox(SAL, 'sent')).length, 1)
  // the maker cannot approve their own; someone not named cannot approve
  await refused(send(`/api/approvals/${box[0]!.id}/approve`, {}, SAL), 403, /raised yourself/)
  await refused(send(`/api/approvals/${box[0]!.id}/approve`, {}, BM), 403, /not waiting for you/)
  // Finance was told, in the app
  const note = (await get('/api/notifications', FIN)).json() as Row
  assert.ok(note.unread >= 1); assert.match(note.rows[0].title, new RegExp(`${big.docNo} needs your approval`))
  // approve: the maker gets Confirm back, is told, and the order confirms
  await ok(send(`/api/approvals/${box[0]!.id}/approve`, {}, FIN))
  await refused(send(`/api/approvals/${box[0]!.id}/approve`, {}, FIN), 409)
  const done = await soGet(big.id, SAL)
  assert.equal(done.approval.status, 'approved'); assert.match(done.approval.message, /^Approved by Arjun Menon/)
  assert.ok(done.actions.includes('confirm')); assert.ok(!done.actions.includes('submit_approval'))
  assert.match(((await get('/api/notifications', SAL)).json() as Row).rows[0].title, /approved/i)
  assert.equal((await ok(send(`/api/sales-orders/${big.id}/confirm`, {}, SAL))).status, 'confirmed')
  const fin2 = await soGet(big.id, FIN)
  assert.ok(!fin2.actions.includes('approve')); assert.ok(!fin2.actions.includes('confirm'))
  // the audit trail has every step
  const trail = (await owner.query(`SELECT action FROM audit_log WHERE entity='sales_order' AND entity_id=$1 ORDER BY id`, [big.id])).rows.map((x: Row) => x.action)
  for (const a of ['approval_request', 'approve', 'confirm']) assert.ok(trail.includes(a), `${a} in ${trail}`)
})

test('reject needs a reason; the maker reworks the order and sends it again; send back for revision works the same way; an edit after sending cancels the request', async () => {
  const o = await so(SAL, [{ sku: 'STL-100', qty: 150 }])
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, SAL))
  let req = (await inbox(FIN))[0]!
  await refused(send(`/api/approvals/${req.id}/reject`, { reason: '' }, FIN), 400, /Say why/)
  await ok(send(`/api/approvals/${req.id}/reject`, { reason: 'Price is below our floor for this customer' }, FIN))
  let cur = await soGet(o.id, SAL)
  assert.equal(cur.approval.status, 'rejected'); assert.match(cur.approval.message, /Rejected by Arjun Menon: Price is below our floor/)
  assert.ok(cur.actions.includes('submit_approval')); assert.ok(!cur.actions.includes('confirm'))
  await refused(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL), 409)
  // rework: change the order, send again
  await ok(send(`/api/sales-orders/${o.id}`, { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'STL-100', qty: 160 }], version: cur.version }, SAL, 'PUT'))
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, SAL))
  req = (await inbox(FIN))[0]!
  await refused(send(`/api/approvals/${req.id}/send-back`, {}, FIN), 400, /what should be revised/)
  await ok(send(`/api/approvals/${req.id}/send-back`, { reason: 'Add the customer PO number' }, FIN))
  cur = await soGet(o.id, SAL)
  assert.equal(cur.approval.status, 'sent_back'); assert.match(cur.approval.message, /Sent back for revision by Arjun Menon: Add the customer PO number/)
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, SAL))
  // changed while it waits: the request no longer counts and it must be sent again
  cur = await soGet(o.id, SAL)
  req = (await inbox(FIN))[0]!
  await ok(send(`/api/sales-orders/${o.id}`, { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'STL-100', qty: 170 }], customerRef: 'PO-7781', version: cur.version }, SAL, 'PUT'))
  assert.equal((await inbox(FIN)).length, 0)
  await refused(send(`/api/approvals/${req.id}/approve`, {}, FIN), 409)
  cur = await soGet(o.id, SAL)
  assert.equal(cur.approval.status, 'required'); assert.ok(cur.actions.includes('submit_approval'))
  // an edit that takes it under the limit needs no approval any more
  await ok(send(`/api/sales-orders/${o.id}`, { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'STL-100', qty: 2 }], version: cur.version }, SAL, 'PUT'))
  cur = await soGet(o.id, SAL)
  assert.equal(cur.approval, undefined); assert.ok(cur.actions.includes('confirm'))
  assert.equal((await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL))).status, 'confirmed')
})

test('multi-level approval: Branch Manager first, then Finance and the Owner together (both must approve)', async () => {
  await publish('sales', { approvals: [amountRule(50000, [{ roles: ['branch_manager'] }, { name: 'Finance and Owner', need: 'all', roles: ['finance'], users: [userIds.layla] }])] }, 'Two levels')
  const o = await so(SAL, [{ sku: 'STL-100', qty: 200 }])
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, SAL))
  let cur = await soGet(o.id, SAL)
  assert.match(cur.approval.message, /^Waiting for Branch Manager approval – .* \(level 1 of 2\)$/)
  // level 2 cannot jump the queue
  assert.equal((await inbox(FIN)).length, 0)
  const req = (await inbox(BM))[0]!
  await refused(send(`/api/approvals/${req.id}/approve`, {}, FIN), 403)
  await ok(send(`/api/approvals/${req.id}/approve`, {}, BM))
  cur = await soGet(o.id, SAL)
  assert.match(cur.approval.message, /^Waiting for Finance and Owner approval – .* \(level 2 of 2\)$/)
  assert.equal((await inbox(BM)).length, 0)
  // in parallel: Finance approves, it still waits for the Owner
  await ok(send(`/api/approvals/${req.id}/approve`, {}, FIN))
  assert.equal((await soGet(o.id, SAL)).approval.status, 'pending')
  assert.equal((await inbox(FIN)).length, 0); assert.equal((await inbox(FIN2)).length, 0, 'the role slot is taken once one Finance user approved')
  await refused(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL), 409)
  await ok(send(`/api/approvals/${req.id}/approve`, {}, OWN))
  cur = await soGet(o.id, SAL)
  assert.equal(cur.approval.status, 'approved')
  assert.equal((await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL))).status, 'confirmed')
  const steps = (await inbox(SAL, 'sent')).find(x => x.id === req.id)!.steps
  assert.deepEqual(steps.map((s: Row) => [s.level, s.by, s.decision]), [[1, 'Omar Farouk', 'approved'], [2, 'Arjun Menon', 'approved'], [2, 'Layla Haddad', 'approved']])
})

test('other branches: an approver only sees and decides documents of their own branches', async () => {
  // Omar manages Dubai only; an Abu Dhabi order above the limit cannot be decided by him: it falls to the Owner
  const o = await so(SAL, [{ sku: 'STL-100', qty: 200 }], {}, 'WH-AUH-MUS')
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, SAL))
  assert.equal((await inbox(BM)).length, 0)
  assert.equal((await get(`/api/sales-orders/${o.id}`, BM)).statusCode, 404)
  const req = (await inbox(OWN))[0]!
  assert.equal(req.docNo, o.docNo)
  await refused(send(`/api/approvals/${req.id}/approve`, {}, BM), 404)
  await ok(send(`/api/approvals/${req.id}/reject`, { reason: 'Test over' }, OWN))
  // Sara sells in Sharjah only: she cannot send a Dubai order for approval
  const d = await so(SAL, [{ sku: 'STL-100', qty: 200 }])
  await refused(send('/api/approvals', { docType: 'sales_order', docId: d.id }, SAL2), 404)
})

test('delegation: while Arjun is away Nadia decides for him, and the trail says so; escalation: not decided in time goes to the Owner', async () => {
  await publish('sales', { approvals: [amountRule(50000, [{ users: ['arjun'], escalateAfterHours: 4, escalateToRole: 'owner' }])],
    notifications: [{ event: 'approval.requested', approvers: true, channels: ['inapp', 'email'] }, { event: 'approval.escalated', approvers: true, channels: ['inapp'] }, { event: 'approval.approved', maker: true, channels: ['inapp'] }] }, 'Arjun approves, escalates after 4 hours')
  const o = await so(SAL, [{ sku: 'STL-100', qty: 200 }])
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, SAL))
  assert.equal((await inbox(FIN2)).length, 0)
  // only the user or an admin sets a delegate; dates must make sense
  const today = new Date().toISOString().slice(0, 10)
  await refused(send('/api/approvals/delegates', { userId: 'arjun', delegateId: userIds.nadia, from: today, to: today }, SAL), 403)
  await refused(send('/api/approvals/delegates', { delegateId: 'arjun', from: today, to: today }, FIN), 400)
  const yesterday = new Date(Date.now() - 86400000 * 2).toISOString().slice(0, 10), next = new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10)
  const del = await ok(send('/api/approvals/delegates', { delegateId: userIds.nadia, from: yesterday, to: next, note: 'Annual leave' }, FIN))
  await refused(send('/api/approvals/delegates', { delegateId: userIds.omar, from: today, to: today }, FIN), 409, /already a delegate/)
  const box = await inbox(FIN2)
  assert.equal(box.length, 1); assert.equal(box[0]!.actingFor, 'Arjun Menon')
  await ok(send(`/api/approvals/${box[0]!.id}/approve`, {}, FIN2))
  const cur = await soGet(o.id, SAL)
  assert.match(cur.approval.message, /^Approved by Nadia Aziz for Arjun Menon/)
  const step = (await owner.query('SELECT approver_id, acting_for FROM approval_step WHERE request_id=$1', [box[0]!.id])).rows[0]
  assert.equal(step.acting_for, 'arjun'); assert.equal(step.approver_id, userIds.nadia)
  await ok(send(`/api/approvals/delegates/${del.id}/end`, {}, FIN))
  // the email was queued (no mail service is connected, so it waits in the outbox)
  const out = (await get('/api/notifications/outbox', OWN)).json() as Row
  assert.ok((out.rows ?? out).some((m: Row) => /needs your approval/.test(m.subject ?? m.title)))

  // escalation: a second order sits for five hours
  const e = await so(SAL, [{ sku: 'STL-100', qty: 210 }])
  await ok(send('/api/approvals', { docType: 'sales_order', docId: e.id }, SAL))
  assert.equal((await inbox(OWN)).filter(x => x.docNo === e.docNo).length, 0)
  await owner.query(`UPDATE approval_request SET level_started_at = now() - interval '5 hours' WHERE doc_id=$1 AND status='pending'`, [e.id])
  const esc = (await inbox(OWN)).find(x => x.docNo === e.docNo)!
  assert.ok(esc, 'the Owner now has it'); assert.equal(esc.escalated, true)
  assert.match((await soGet(e.id, SAL)).approval.message, /Escalated: not decided in time/)
  assert.ok(((await get('/api/notifications', OWN)).json() as Row).rows.some((n: Row) => n.event === 'approval.escalated'))
  // Arjun can still decide; here the Owner does
  await ok(send(`/api/approvals/${esc.id}/approve`, {}, OWN))
  assert.equal((await ok(send(`/api/sales-orders/${e.id}/confirm`, {}, SAL))).status, 'confirmed')
})

test('discount and margin conditions on the quotation: a deep discount waits for approval before it can become an order; item category too', async () => {
  await publish('sales', { approvals: [
    { id: 'q-disc', name: 'Discount above 15%', gate: 'quotation.convert', conditions: { discountPctAbove: 15 }, levels: [{ roles: ['finance'] }] },
    { id: 'q-margin', name: 'Margin below 10%', gate: 'quotation.convert', conditions: { marginPctBelow: 10 }, levels: [{ roles: ['owner'] }] },
    { id: 'q-cat', name: 'Cables need the Owner', gate: 'quotation.convert', conditions: { itemCategories: ['Cables & Wiring'] }, levels: [{ roles: ['owner'] }] },
  ] }, 'Quotation approvals')
  const quote = (lines: object[]) => ok(send('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines }, SAL))
  const plain = await quote([{ sku: 'LED-12', qty: 10, discountPct: 10 }])
  assert.ok(plain.actions.includes('convert')); assert.equal(plain.approval, undefined)
  const deep = await quote([{ sku: 'LED-12', qty: 10, discountPct: 20 }])
  assert.ok(!deep.actions.includes('convert')); assert.match(deep.approval.message, /discount 20% is above 15%/)
  await refused(send(`/api/quotations/${deep.id}/convert`, {}, SAL), 409)
  const thin = await quote([{ sku: 'LED-12', qty: 10, unitPrice: '23' }]) // cost 22: margin 4.3%
  assert.match(thin.approval.message, /margin 4\.3% is below 10%/); assert.equal(thin.approval.rule, 'Margin below 10%')
  const cable = await quote([{ sku: 'CBL-25', qty: 1 }])
  assert.match(cable.approval.message, /includes Cables & Wiring items/)
  await ok(send('/api/approvals', { docType: 'quotation', docId: deep.id }, SAL))
  const req = (await inbox(FIN)).find(x => x.docNo === deep.docNo)!
  await ok(send(`/api/approvals/${req.id}/approve`, {}, FIN))
  const order = await ok(send(`/api/quotations/${deep.id}/convert`, {}, SAL))
  assert.ok(order.id)
  assert.ok((await soGet(order.id, SAL)).actions.includes('confirm'))
  // a quotation marked lost drops its pending approval
  await ok(send('/api/approvals', { docType: 'quotation', docId: cable.id }, SAL))
  await ok(send(`/api/quotations/${cable.id}/lost`, { reason: 'Customer went elsewhere' }, SAL))
  assert.equal((await inbox(OWN)).filter(x => x.docNo === cable.docNo).length, 0)
})

test('credit limit: block (today), send for approval, or off, as the company chooses', async () => {
  const c = await ok(send('/api/customers', { name: 'Tight Credit Trading', creditLimit: '1000', creditDays: 30 }, OWN))
  const order = () => so(SAL, [{ sku: 'LED-12', qty: 100 }], {}, 'WH-DXB-MAIN', c.id)
  // block: exactly as before Process Setup
  await publish('sales', {}, 'Back to default')
  const a = await order()
  const r = await refused(send(`/api/sales-orders/${a.id}/confirm`, {}, SAL), 409)
  assert.equal(r.error ?? r.code, 'credit_limit')
  // approval: over the limit goes to Finance instead of the hold
  await publish('sales', { rules: { creditLimit: 'approval' } }, 'Credit limit by approval')
  const b = await order()
  assert.match(b.approval.message, /the customer is over their credit limit/); assert.ok(b.actions.includes('submit_approval'))
  await ok(send('/api/approvals', { docType: 'sales_order', docId: b.id }, SAL))
  const req = (await inbox(FIN)).find(x => x.docNo === b.docNo)!
  assert.match(req.message, /^Waiting for Finance approval – the customer is over their credit limit$/)
  await ok(send(`/api/approvals/${req.id}/approve`, {}, FIN))
  assert.equal((await ok(send(`/api/sales-orders/${b.id}/confirm`, {}, SAL))).status, 'confirmed')
  assert.ok((await owner.query(`SELECT 1 FROM audit_log WHERE entity='sales_order' AND entity_id=$1 AND action='credit_release'`, [b.id])).rowCount)
  // within the limit: no approval
  const small = await so(SAL, [{ sku: 'BLB-09', qty: 1 }], {}, 'WH-DXB-MAIN', (await ok(send('/api/customers', { name: 'Fresh Credit LLC', creditLimit: '5000' }, OWN))).id)
  assert.equal(small.approval, undefined)
  // off: no check
  await publish('sales', { rules: { creditLimit: 'off' } }, 'No credit check')
  const d = await order()
  assert.equal((await ok(send(`/api/sales-orders/${d.id}/confirm`, {}, SAL))).status, 'confirmed')
})

test('steps: quotation mandatory with allowed skips (services, small orders); sales order mandatory before invoice; steps switched off refuse new documents', async () => {
  await ok(send('/api/items', { sku: 'SRV-INST', name: 'Installation on site', uom: 'PCS', kind: 'service', salePrice: '150' }, OWN))
  await publish('sales', { steps: { quotation: 'mandatory', sales_order: 'mandatory', enquiry: 'disabled', sales_return: 'disabled', delivery_receipt: 'disabled' },
    skips: [{ step: 'quotation', name: 'Service-only orders', conditions: { serviceOnly: true } }, { step: 'quotation', name: 'Orders up to AED 500', conditions: { amountTo: 500 } }] }, 'Strict sales flow')
  // a stock order with no quotation is refused, with what is allowed
  const r = await refused(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 100 }] }, SAL), 409, /Quotation is mandatory in Workflow Studio/)
  assert.match(r.message, /Service-only orders|Orders up to AED 500/)
  // allowed skips: a service-only order, and a small order
  await so(SAL, [{ sku: 'SRV-INST', qty: 40 }])
  await so(SAL, [{ sku: 'BLB-09', qty: 10 }])
  // through the quotation it works
  const q = await ok(send('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TUB-T8', qty: 30 }] }, SAL))
  const o = await ok(send(`/api/quotations/${q.id}/convert`, {}, SAL))
  await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL))
  // no invoice or delivery note without a sales order
  await refused(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN), 409, /Sales order is mandatory/)
  await refused(send('/api/delivery-notes', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN), 409, /Sales order is mandatory/)
  // steps switched off
  await refused(send('/api/enquiries', { customerId: 'c5', subject: 'Lights for a villa', wh: 'WH-DXB-MAIN' }, SAL), 409, /Enquiry is switched off/)
  const inv = await ok(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true }, OWN))
  assert.ok(!inv.actions.includes('credit_note')); assert.ok(!inv.actions.includes('delivery_receipt'))
  await refused(send(`/api/sales-invoices/${inv.id}/credit-note`, { reason: 'Damaged on arrival', lines: [{ lineNo: 1, qty: 1 }] }, FIN), 409, /switched off/)
  await publish('sales', { steps: { quotation: 'disabled' } }, 'No quotations')
  await refused(send('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL), 409, /Quotation is switched off/)
  await publish('sales', {}, 'Back to default')
  await ok(send('/api/enquiries', { customerId: 'c5', subject: 'Lights for a villa', wh: 'WH-DXB-MAIN' }, SAL))
})

test('business rules: part delivery and part invoice switched off; mandatory fields; numbering per branch', async () => {
  await publish('sales', { rules: { partialDelivery: false, partialInvoice: false, numbering: 'branch', mandatoryFields: { sales_order: ['customerRef'] } } }, 'Whole deliveries, PO number needed')
  await refused(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10 }] }, SAL), 400, /Customer PO \/ reference is mandatory on a sales order/)
  const o = await so(SAL, [{ sku: 'FLD-50', qty: 10 }, { sku: 'SRV-INST', qty: 1 }], { customerRef: 'PO-4410' })
  assert.match(o.docNo, /^SO-DXB-/)
  const auh = await so(SAL, [{ sku: 'LED-12', qty: 1 }], { customerRef: 'PO-4411' }, 'WH-AUH-MUS')
  assert.match(auh.docNo, /^SO-AUH-/)
  assert.notEqual(o.docNo.split('-').pop(), undefined)
  await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL))
  await refused(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN), 409, /Part delivery is switched off in Workflow Studio/)
  const d = await ok(send(`/api/sales-orders/${o.id}/deliver`, {}, OWN))
  assert.match(d.delivery.docNo, /^DN-DXB-/)
  await refused(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 3 }] }, SAL), 409, /Part invoicing is switched off/)
  const inv = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, SAL))
  assert.match(inv.docNo, /^INV-DXB-/)
  await publish('sales', {}, 'Back to default')
  const back = await so(SAL, [{ sku: 'LED-12', qty: 1 }])
  assert.match(back.docNo, /^SO-\d/)
})

test('scope: a branch has its own setup and the rest of the company keeps the company setup; a department can have its own; retiring it follows the level above again', async () => {
  await publish('sales', { approvals: [amountRule(50000, [{ roles: ['finance'] }])] }, 'Company: above 50,000')
  const t = await ok(send('/api/process/templates', { flow: 'sales', scopeKind: 'branch', branchId: 'BR-AUH' }, OWN))
  await refused(send('/api/process/templates', { flow: 'sales', scopeKind: 'branch', branchId: 'BR-AUH' }, OWN), 409)
  // an unpublished branch draft changes nothing
  let auh = await so(SAL, [{ sku: 'STL-100', qty: 30 }], {}, 'WH-AUH-MUS') // 11,497.50
  assert.equal(auh.approval, undefined)
  await publish('sales', { approvals: [amountRule(10000, [{ name: 'Abu Dhabi manager', roles: ['owner'] }])] }, 'Abu Dhabi: above 10,000', t.id)
  auh = await so(SAL, [{ sku: 'STL-100', qty: 30 }], {}, 'WH-AUH-MUS')
  assert.match(auh.approval.message, /is above AED 10,000\.00/)
  const dxb = await so(SAL, [{ sku: 'STL-100', qty: 30 }])
  assert.equal(dxb.approval, undefined, 'Dubai keeps the company setup')
  // the test panel says the same, and where the answer comes from
  const sim = await ok(send('/api/process/simulate', { flow: 'sales', branchId: 'BR-AUH', amount: 11497.5 }, FIN))
  assert.equal(sim.gates.find((g: Row) => g.step === 'sales_order').needsApproval, true)
  assert.deepEqual(sim.sources.map((s: Row) => s.label), ['Company', 'Branch Abu Dhabi'])
  assert.equal((await ok(send('/api/process/simulate', { flow: 'sales', branchId: 'BR-DXB', amount: 11497.5 }, FIN))).gates.find((g: Row) => g.step === 'sales_order').needsApproval, false)
  // a department: Aisha's department sends everything for approval
  await owner.query(`UPDATE app_user SET department='Projects' WHERE id='aisha'`)
  const dep = await ok(send('/api/process/templates', { flow: 'sales', scopeKind: 'department', department: 'Projects' }, OWN))
  await publish('sales', { approvals: [{ id: 'all', name: 'Every Projects order', gate: 'sales_order.confirm', levels: [{ roles: ['owner'] }] }] }, 'Projects department', dep.id)
  const mine = await so(SAL, [{ sku: 'LED-12', qty: 1 }])
  assert.match(mine.approval.message, /every sales order needs approval/)
  const others = await so(OWN, [{ sku: 'LED-12', qty: 1 }])
  assert.equal(others.approval, undefined)
  // retire both: the company setup applies again
  await ok(send(`/api/process/templates/${dep.id}/retire`, {}, OWN))
  await ok(send(`/api/process/templates/${t.id}/retire`, {}, OWN))
  await refused(send('/api/process/templates/pt-sales/retire', {}, OWN), 409)
  assert.equal((await so(SAL, [{ sku: 'STL-100', qty: 30 }], {}, 'WH-AUH-MUS')).approval, undefined)
  await owner.query(`UPDATE app_user SET department='' WHERE id='aisha'`)
})

test('setup changed while documents are in progress: a document keeps the version it started with; versions are kept and can be restored', async () => {
  await publish('sales', { approvals: [amountRule(50000, [{ roles: ['finance'] }])] }, 'v: above 50,000')
  const old = await so(SAL, [{ sku: 'CBL-25', qty: 60 }]) // 14,490: no approval under this version
  const waiting = await so(SAL, [{ sku: 'STL-100', qty: 200 }])
  await ok(send('/api/approvals', { docType: 'sales_order', docId: waiting.id }, SAL))
  // the company tightens the rule and changes the approver
  await publish('sales', { approvals: [amountRule(10000, [{ roles: ['owner'] }])], rules: { partialDelivery: false } }, 'v: above 10,000, Owner approves')
  // the order in progress is not caught by the new rule, and the one waiting still waits for Finance
  const cur = await soGet(old.id, SAL)
  assert.equal(cur.approval, undefined); assert.ok(cur.actions.includes('confirm'))
  await ok(send(`/api/sales-orders/${old.id}/confirm`, {}, SAL))
  await ok(send(`/api/sales-orders/${old.id}/deliver`, { lines: [{ lineNo: 1, qty: 10 }] }, OWN)) // part delivery was allowed when it started
  const req = (await inbox(FIN)).find(x => x.docNo === waiting.docNo)!
  assert.ok(req, 'still with Finance'); assert.equal((await inbox(OWN)).filter(x => x.docNo === waiting.docNo && x.actions.length).length, 0)
  await ok(send(`/api/approvals/${req.id}/approve`, {}, FIN))
  await ok(send(`/api/sales-orders/${waiting.id}/confirm`, {}, SAL))
  // a new order follows the new version
  const fresh = await so(SAL, [{ sku: 'STL-100', qty: 100 }])
  assert.match(fresh.approval.message, /is above AED 10,000\.00/)
  // every version is kept with who published it and why; the published one cannot be altered
  const tpl = ((await get('/api/process/setup', OWN)).json() as Row).templates.find((t: Row) => t.id === 'pt-sales')
  assert.ok(tpl.versions.length >= 10); assert.equal(tpl.versions[0].status, 'published'); assert.equal(tpl.versions[0].publishedBy, 'Layla Haddad'); assert.equal(tpl.versions[0].note, 'v: above 10,000, Owner approves')
  await assert.rejects(owner.query(`UPDATE process_version SET definition='{}'::jsonb WHERE id=$1`, [tpl.live.id]), /published/i)
  // an earlier version can be read, to compare it: by whoever may open the setup, of this template only, and nothing is written
  const prev = tpl.versions.find((v: Row) => v.note === 'v: above 50,000'), at = `/api/process/templates/pt-sales/versions/${prev.id}`, audits = async () => (await owner.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n, was = await audits()
  assert.equal(((await get(at, OWN)).json() as Row).definition.approvals[0].conditions.amountFrom, 50000); assert.equal((await get(at, FIN)).statusCode, 200)
  for (const c of [SAL, WH, HR]) assert.equal((await get(at, c)).statusCode, 403)
  assert.equal((await get(`/api/process/templates/pt-purchase/versions/${prev.id}`, OWN)).statusCode, 404); assert.equal((await get('/api/process/templates/pt-sales/versions/nope', OWN)).statusCode, 404); assert.equal(await audits(), was)
  // restore version 1 (the default) into the draft and publish it
  const v1 = tpl.versions.find((v: Row) => v.versionNo === 1)
  await ok(send('/api/process/templates/pt-sales/restore', { versionId: v1.id }, OWN))
  await ok(send('/api/process/templates/pt-sales/publish', { note: 'Back to the default' }, OWN))
  assert.equal((await so(SAL, [{ sku: 'STL-100', qty: 100 }])).approval, undefined)
  // each publish is in the audit log with before and after
  const logs = (await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity='process_version' AND action='publish'`)).rows[0].n
  assert.ok(logs >= 10)
})

test('purchase: order approval by amount, RFQ mandatory, receipts in part switched off, returns switched off', async () => {
  await publish('purchase', { approvals: [{ id: 'po', name: 'Purchase orders above AED 20,000', gate: 'purchase_order.confirm', conditions: { amountFrom: 20000 }, levels: [{ name: 'Finance Manager', roles: ['finance'] }] }], rules: { partialReceipt: false }, steps: { purchase_return: 'disabled' } }, 'Purchase controls')
  const po = (qty: number, extra: object = {}) => ok(send('/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'STL-100', qty, unitPrice: '240' }], ...extra }, OWN))
  const small = await po(10)
  assert.ok(small.actions.includes('confirm')); assert.equal(small.approval, undefined)
  await ok(send(`/api/purchase-orders/${small.id}/confirm`, {}, OWN))
  await refused(send(`/api/purchase-orders/${small.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN), 409, /Part receipt is switched off/)
  const rec = await ok(send(`/api/purchase-orders/${small.id}/receive`, {}, OWN))
  assert.ok(!rec.actions.includes('return'))
  await refused(send('/api/purchase-returns', { poId: small.id, reason: 'Wrong item sent', lines: [{ lineNo: 1, qty: 1 }] }, OWN), 409, /Purchase return is switched off/)
  const big = await po(100) // 24,000
  assert.ok(!big.actions.includes('confirm')); assert.ok(big.actions.includes('submit_approval'))
  await refused(send(`/api/purchase-orders/${big.id}/confirm`, {}, OWN), 409)
  await ok(send('/api/approvals', { docType: 'purchase_order', docId: big.id }, OWN))
  assert.match((await get(`/api/purchase-orders/${big.id}`, OWN)).json().approval.message, /^Waiting for Finance Manager approval – total AED 24,000\.00 is above AED 20,000\.00$/)
  // the Owner raised it: the Owner may still approve their own (there is no one above), but here Finance does
  const req = (await inbox(FIN)).find(x => x.docNo === big.docNo)!
  await ok(send(`/api/approvals/${req.id}/approve`, {}, FIN))
  assert.equal((await ok(send(`/api/purchase-orders/${big.id}/confirm`, {}, OWN))).status, 'open')
  // RFQ mandatory: a purchase order typed in directly is refused
  await publish('purchase', { steps: { rfq: 'mandatory' } }, 'Quotes first')
  await refused(send('/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '22' }] }, OWN), 409, /Supplier quotes \(RFQ\) is mandatory/)
  await publish('purchase', {}, 'Back to default')
  await po(1)
})

test('stock transfer: dispatch above a value waits for approval; the receiving side is unaffected', async () => {
  await publish('transfer', { approvals: [{ id: 'tr', name: 'Every transfer of cables', gate: 'transfer.dispatch', conditions: { itemCategories: ['Cables & Wiring'] }, levels: [{ roles: ['owner'] }] }] }, 'Cables are checked')
  const tr = (sku: string) => ok(send('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku, qty: 2 }] }, BM))
  const leds = await tr('LED-12')
  assert.ok(leds.actions.includes('dispatch')); assert.equal(leds.approval, undefined)
  const cab = await tr('CBL-25')
  assert.ok(!cab.actions.includes('dispatch')); assert.ok(cab.actions.includes('submit_approval'))
  await refused(send(`/api/transfers/${cab.id}/dispatch`, {}, BM), 409)
  await ok(send('/api/approvals', { docType: 'transfer', docId: cab.id }, BM))
  const req = (await inbox(OWN)).find(x => x.docNo === cab.docNo)!
  await ok(send(`/api/approvals/${req.id}/approve`, {}, OWN))
  const sent = await ok(send(`/api/transfers/${cab.id}/dispatch`, {}, BM))
  assert.equal(sent.status, 'dispatched')
  await publish('transfer', {}, 'Back to default')
})

test('two companies: one with approvals and one without. The second company is untouched by the first one\'s setup and cannot see it', async () => {
  await publish('sales', { approvals: [{ id: 'all', name: 'Every order', gate: 'sales_order.confirm', levels: [{ roles: ['finance'] }] }] }, 'Marwa: every order is approved')
  await ok(send('/api/companies', { name: 'Marwa Coast Electricals', trn: '100000000000099', owner: { name: 'Zed Haddad', email: 'zed@marwaelectric.example', password: 'Electric-2026' }, branch: { code: 'ajm', name: 'Ajman', city: 'Ajman' } }, OWN))
  const Z = await login(app, 'zed@marwaelectric.example', 'Electric-2026')
  // its own default templates, nothing of the first company's
  const s = (await get('/api/process/setup', Z)).json() as Row
  assert.deepEqual(s.templates.map((t: Row) => JSON.stringify(t.live.definition)), ['{}', '{}', '{}', '{}', '{}', '{}'])
  assert.equal((await send('/api/process/templates/pt-sales/publish', { note: 'nothing' }, Z)).statusCode, 409)
  const wh = ((await get('/api/branches', Z)).json() as Row[])[0]!.warehouses[0]
  const cust = await ok(send('/api/customers', { name: 'Ajman Lights LLC' }, Z))
  await ok(send('/api/items', { sku: 'SRV-CALL', name: 'Call-out visit', uom: 'PCS', kind: 'service', salePrice: '250' }, Z))
  const o = await ok(send('/api/sales-orders', { customerId: cust.id, wh: wh.id, lines: [{ sku: 'SRV-CALL', qty: 400 }] }, Z))
  assert.equal(o.approval, undefined); assert.ok(o.actions.includes('confirm'))
  assert.equal((await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, Z))).status, 'confirmed')
  assert.equal(((await get('/api/approvals?scope=all', Z)).json() as Row[]).length, 0)
  // meanwhile the first company's orders do wait, and its requests cannot be reached from the second company
  const m = await so(SAL, [{ sku: 'BLB-09', qty: 1 }])
  assert.equal(m.approval.status, 'required')
  await ok(send('/api/approvals', { docType: 'sales_order', docId: m.id }, SAL))
  const req = (await inbox(FIN)).find(x => x.docNo === m.docNo)!
  assert.equal((await send(`/api/approvals/${req.id}/approve`, {}, Z)).statusCode, 404)
  assert.equal((await send('/api/approvals', { docType: 'sales_order', docId: m.id }, Z)).statusCode, 404)
  await ok(send(`/api/approvals/${req.id}/approve`, {}, FIN))
  await publish('sales', {}, 'Back to default')
})

test('cash sales may skip the sales order when the company allows it; notifications go to the roles chosen, are read once, and never to another branch\'s users', async () => {
  await publish('sales', { steps: { sales_order: 'mandatory' }, skips: [{ step: 'sales_order', name: 'Cash counter sales', conditions: { cashSale: true } }],
    notifications: [{ event: 'sales_order.confirmed', roles: ['warehouse', 'branch_manager'], channels: ['inapp'] }, { event: 'invoice.posted', roles: ['finance'], channels: ['inapp', 'email'] }] }, 'Counter sales, and tell the stores')
  const cash = ((await get('/api/accounts', OWN)).json() as Row[]).find(a => /cash/i.test(a.name) && a.type === 'asset')
  await refused(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'BLB-09', qty: 2 }] }, OWN), 409, /Sales order is mandatory.*Cash counter sales/)
  const inv = await send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', saleType: 'cash', ...(cash ? { bankAccount: cash.code } : {}), lines: [{ sku: 'BLB-09', qty: 2 }] }, OWN)
  assert.equal(inv.statusCode, 200, inv.body)
  await owner.query(`UPDATE notification SET read_at=now() WHERE read_at IS NULL`)
  const o = await so(SAL, [{ sku: 'BLB-09', qty: 3 }])
  await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL))
  // Omar (Branch Manager, Dubai) is told; Yousuf (Warehouse, Sharjah only) is not: the order is not in his branch
  const omar = (await get('/api/notifications', BM)).json() as Row
  assert.equal(omar.unread, 1); assert.match(omar.rows[0].title, new RegExp(o.docNo))
  assert.equal(((await get('/api/notifications', WH)).json() as Row).unread, 0)
  await ok(send('/api/notifications/read', {}, BM))
  assert.equal(((await get('/api/notifications', BM)).json() as Row).unread, 0)
  // the outbox is for administrators
  assert.equal((await get('/api/notifications/outbox', SAL)).statusCode, 403)
  const out = (await get('/api/notifications/outbox', OWN)).json() as Row
  assert.equal(out.mailService, false); assert.ok(out.rows.some((m: Row) => /arjun@/.test(m.to)))
  await publish('sales', {}, 'Back to default')
})
