/* Workflow Studio, Phase 3 step 4: tasks, and next documents prepared as drafts, that PROfixs makes by itself. Once for a document, never for
 * what happened before it was published, never anything posted, never in the way of the document itself; seen only by those it is for.
 * Layla (Owner), Arjun (Finance), Aisha (Sales, Dubai and Abu Dhabi), Yousuf (Warehouse, Sharjah), Mariam (HR), Omar (Branch Manager, Dubai),
 * Zayd (Sales, every branch), Wael (Warehouse, Dubai). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js' // first: it starts the whole app, whose parts need each other
import { today } from '../src/stock.js'
import { runActions } from '../src/process/actions.js'

let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>, company = ''
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}, ids: Record<string, string> = {}, T = today()
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re) }
const one = async (sql: string, args: unknown[] = []) => (await owner.query<R>(sql, args)).rows[0] as R
const auto = (id: string, on: string, extra: object = {}) => ({ id, on, title: `Do ${id}`, ...extra })
const save = (flow: string, automations: object[], tpl = `pt-${flow}`) => req('PUT', `/process/templates/${tpl}/draft`, 'layla', { definition: { automations } })
const publish = async (flow: string, automations: object[], tpl = `pt-${flow}`) => { await ok(save(flow, automations, tpl)); await ok(req('POST', `/process/templates/${tpl}/publish`, 'layla', { note: 'test' })) }
const run = () => runActions(db, company)
const todo = async (who: string, box = 'open') => (await ok(req('GET', `/approvals/todo?box=${box}`, who))).rows as R[]
const mine = async (who: string, docNo: string, box = 'open') => (await todo(who, box)).filter(t => t.docNo === docNo)
const made = async (docId: string) => (await owner.query<R>('SELECT * FROM workflow_task WHERE doc_id=$1 ORDER BY action_id', [docId])).rows as R[]
const order = async (extra: object = {}, confirm = true, who = 'layla') => {
  const so = await ok(req('POST', '/sales-orders', who, { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 5, unitPrice: '60' }], ...extra }))
  if (confirm && so.status === 'draft') await ok(req('POST', `/sales-orders/${so.id}/confirm`, who, {}))
  return so
}
const counts = async () => one(`SELECT (SELECT count(*)::int FROM delivery_note) AS dn, (SELECT count(*)::int FROM sales_invoice) AS inv, (SELECT count(*)::int FROM journal) AS jv, (SELECT count(*)::int FROM posting_draft) AS drafts`)

before(async () => {
  ({ app, db, owner, teardown } = await setup())
  for (const t of ['audit_log', 'sales_invoice', 'purchase_bill']) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`)
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['zayd', 'Zayd Khan', 'sales', 'all'], ['wael', 'Wael Saad', 'warehouse', ['BR-DXB']]] as const) {
    const r = await ok(req('POST', '/users', 'layla', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id]); C[u] = await login(app, `${u}@marwacoast.example`)
  }
  for (const u of (await req('GET', '/users', 'layla')).json() as R[]) ids[String(u.email).split('@')[0]!] = u.id
  company = (await one(`SELECT company_id FROM app_user WHERE email='layla@marwacoast.example'`)).company_id
  await ok(req('GET', '/process/setup', 'layla'))
})
after(async () => teardown?.())

test('nothing set: nothing is made', async () => {
  const so = await order()
  assert.deepEqual(await run(), { made: 0, failed: 0, moved: 0 }); assert.deepEqual(await made(so.id), [])
  assert.deepEqual(await todo('layla'), [])
})

test('the list of what can be chosen, and what is refused when saved', async () => {
  const s = await ok(req('GET', '/process/setup', 'layla'))
  assert.equal(s.catalog.triggers.length, 27)
  const who = { roles: ['finance'] }
  await no(save('sales', [auto('a', 'nothing', who)]), 400, /choose when/)
  await no(save('sales', [auto('a', 'payment')]), 400, /who gets/)
  await no(save('sales', [auto('a', 'payment', who), auto('a', 'invoice', who)]), 400, /same id/)
  await no(save('sales', [auto('a', 'payment', { ...who, act: 'draft' })]), 400, /cannot prepare/)
  await no(save('sales', [auto('a', 'invoice', { ...who, amountFrom: 10 })]), 400, /no total/)
  await no(save('transfer', [auto('a', 'receive', { ...who, partyIds: ['c1'] })]), 400, /no customer/)
  await no(save('sales', [auto('a', 'payment', { roles: ['nobody'] })]), 400, /roles does not exist/)
  await no(save('sales', [auto('a', 'payment', { ...who, branchIds: ['BR-X'] })]), 400, /branches does not exist/)
  await no(save('sales', [auto('a', 'payment', { ...who, partyIds: ['zz'] })]), 400, /customers or suppliers does not exist/)
  await no(save('sales', [auto('a', 'payment', { ...who, sql: '1' })]), 400)
  await no(save('sales', [auto('a', 'payment', { ...who, days: -1 })]), 400); await no(save('sales', [{ ...auto('a', 'payment', who), title: 'x' }]), 400, /3 characters/)
  await no(save('masters', [auto('a', 'payment', who)]), 400, /choose when/)
  await no(req('PUT', '/process/templates/pt-sales/draft', 'arjun', { definition: { automations: [] } }), 403)
  const d = await ok(req('POST', '/process/templates', 'layla', { flow: 'sales', scopeKind: 'department', department: 'Projects' }))
  await no(save('sales', [auto('a', 'payment', who)], d.id), 400, /not for a department/)
})

test('a task as soon as it happens: once, for the person and the role, with a date, and nothing for what was there before', async () => {
  const old = await order()
  await publish('sales', [auto('pack', 'delivery_note', { roles: ['warehouse'], maker: true, due: 2 })])
  const so = await order({}, true, 'aisha')
  assert.equal((await made(so.id)).length, 0, 'only when PROfixs looks')
  assert.equal((await run()).made, 1); assert.equal((await run()).made, 0)
  assert.deepEqual(await made(old.id), [])
  const [a] = await mine('aisha', so.docNo), [w] = await mine('wael', so.docNo)
  assert.ok(a && w); assert.equal(a.title, 'Do pack'); assert.equal(a.opens, true); assert.match(a.who, /Aisha.*Warehouse/)
  assert.equal(a.dueOn, new Date(Date.parse(T) + 2 * 864e5).toISOString().slice(0, 10)); assert.equal(a.overdue, false)
  // a warehouse user of another branch, and people it is not for
  for (const u of ['yousuf', 'arjun', 'mariam', 'layla', 'omar', 'zayd']) assert.deepEqual(await mine(u, so.docNo), [], u)
  const bell = (await ok(req('GET', '/notifications', 'wael'))).rows as R[]
  assert.ok(bell.some(b => b.event === 'task.made' && b.title === 'To do: Do pack' && b.body.includes(so.docNo)))
  assert.equal((await one(`SELECT count(*)::int AS n FROM notification WHERE event='task.made' AND doc_no=$1`, [so.docNo])).n, 2)
  // done by one of them: it is gone for both, and says who and why
  await no(req('POST', `/approvals/todo/${a.id}/done`, 'arjun', {}), 403); await no(req('POST', `/approvals/todo/${a.id}/done`, 'yousuf', {}), 404)
  await ok(req('POST', `/approvals/todo/${a.id}/done`, 'wael', { note: 'Packed on two pallets' }))
  await no(req('POST', `/approvals/todo/${a.id}/done`, 'aisha', {}), 409, /already done/)
  assert.deepEqual(await mine('aisha', so.docNo), [])
  const [z] = await mine('aisha', so.docNo, 'closed'); assert.equal(z!.note, 'Packed on two pallets'); assert.equal(z!.closedBy, 'Wael Saad')
  assert.equal((await run()).made, 0, 'not made again')
})

test('it closes by itself when the document moves on, unless it is to stay', async () => {
  await publish('sales', [auto('go', 'delivery_note', { users: [ids.wael] }), auto('stay', 'delivery_note', { users: [ids.wael], stays: true })])
  const so = await order(); await run()
  assert.equal((await mine('wael', so.docNo)).length, 2)
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, 'layla', { date: T, lines: [{ lineNo: 1, qty: 2 }] }))
  assert.equal((await mine('wael', so.docNo)).length, 2, 'part of it is still to go')
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, 'layla', { date: T }))
  const left = await mine('wael', so.docNo); assert.deepEqual(left.map(t => t.title), ['Do stay'])
  assert.equal((await mine('wael', so.docNo, 'closed'))[0]!.status, 'moved')
  await no(req('POST', `/approvals/todo/${(await made(so.id)).find(t => t.action_id === 'go')!.id}/done`, 'wael', {}), 409, /moved on/)
})

test('after so many days, a total from an amount, one branch, one customer', async () => {
  await publish('sales', [auto('late', 'payment', { roles: ['finance'], days: 7, amountFrom: 1000, branchIds: ['BR-DXB'], partyIds: ['c1'] })])
  const inv = async (qty: number, extra: object = {}) => ok(req('POST', '/sales-invoices', 'layla', { customerId: 'c1', wh: 'WH-DXB-MAIN', date: T, lines: [{ sku: 'MCB-32', qty, unitPrice: '60' }], ...extra }))
  const big = await inv(20), small = await inv(1), other = await inv(20, { customerId: 'c2' }), away = await inv(20, { wh: 'WH-SHJ' })
  const ages = (d: number) => owner.query(`UPDATE sales_invoice SET posted_at = now() - $2 * interval '1 day' WHERE id = ANY($1)`, [[big.id, small.id, other.id, away.id], d])
  await ages(6); assert.equal((await run()).made, 0)
  // reached before it was published: left alone; reached since: made, although the invoice is older than the setup
  await ages(8); assert.equal((await run()).made, 0, 'its seventh day was yesterday, before the setup')
  await owner.query(`UPDATE workflow_action SET since = now() - interval '2 days'`)
  assert.equal((await run()).made, 1)
  assert.equal((await made(big.id)).length, 1); for (const x of [small, other, away]) assert.deepEqual(await made(x.id), [])
  assert.equal((await mine('arjun', big.docNo)).length, 1)
})

test('a delivery note is prepared as a draft: nothing moves until someone submits it, and the task closes then', async () => {
  await ok(req('POST', '/items', 'layla', { brand: 'Generic', sku: 'SRV-INST', name: 'Installation', uom: 'PCS', kind: 'service', salePrice: '100' }))
  await publish('sales', [auto('dn', 'delivery_note', { act: 'draft', roles: ['warehouse'] })])
  const was = await counts(), so = await order({ lines: [{ sku: 'MCB-32', qty: 5, unitPrice: '60' }, { sku: 'SRV-INST', qty: 1, unitPrice: '100' }] })
  await run()
  const [t] = await mine('wael', so.docNo), now = await counts()
  assert.ok(t?.draftId, JSON.stringify(t)); assert.deepEqual([now.dn, now.jv, now.drafts], [was.dn, was.jv, was.drafts + 1])
  const d = await ok(req('GET', `/posting-drafts/${t!.draftId}`, 'wael'))
  assert.equal(d.docType, 'delivery'); assert.deepEqual(d.payload.lines, [{ lineNo: 1, qty: '5.0000' }]); assert.equal(d.amount, '300.00'); assert.equal(d.createdByName, 'Wael Saad'); assert.deepEqual(d.actions, ['edit', 'submit', 'delete'])
  await ok(req('POST', `/posting-drafts/${t!.draftId}/submit`, 'wael', {}))
  assert.equal((await counts()).dn, was.dn + 1); assert.deepEqual(await mine('wael', so.docNo), [])
  // a draft someone saved first is used, not doubled
  const s2 = await order(), own = await ok(req('POST', '/posting-drafts', 'layla', { docType: 'delivery', path: `/sales-orders/${s2.id}/deliver`, payload: { date: T, lines: [{ lineNo: 1, qty: '2' }] }, form: {}, summary: { party: '', text: '' } }))
  await run(); assert.equal((await made(s2.id))[0]!.draft_id, own.draft.id)
})

test('an invoice is prepared from the delivery note, for what it sent only; not for someone who may not invoice', async () => {
  await publish('sales', [auto('inv', 'invoice', { act: 'draft', roles: ['finance'] })])
  const so = await order({ lines: [{ sku: 'MCB-32', qty: 6, unitPrice: '60' }] })
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, 'layla', { date: T, lines: [{ lineNo: 1, qty: 2 }] })); await run()
  const dn = await one('SELECT id, doc_no FROM delivery_note WHERE so_id=$1', [so.id]), [t] = await mine('arjun', dn.doc_no)
  assert.ok(t?.draftId, JSON.stringify(await made(dn.id)))
  const d = await ok(req('GET', `/posting-drafts/${t!.draftId}`, 'arjun'))
  assert.equal(d.payload.deliveryId, dn.id); assert.equal(d.amount, '126.00'); assert.deepEqual(d.form.inv.qty, { 1: '2' })
  const r = await ok(req('POST', `/posting-drafts/${t!.draftId}/submit`, 'arjun', {})); assert.ok(r.docNo)
  assert.equal(Number((await one('SELECT total FROM sales_invoice WHERE id=$1', [r.docId])).total), 126)
  assert.deepEqual(await mine('arjun', dn.doc_no), [])
  await publish('sales', [auto('inv2', 'invoice', { act: 'draft', roles: ['warehouse'] })])
  await ok(req('POST', `/sales-orders/${so.id}/deliver`, 'layla', { date: T, lines: [{ lineNo: 1, qty: 1 }] })); await run()
  const dn2 = await one('SELECT id, doc_no FROM delivery_note WHERE so_id=$1 AND id<>$2', [so.id, dn.id]), [w] = await mine('wael', dn2.doc_no)
  assert.equal(w!.draftId, null); assert.match(w!.draftNote, /nobody chosen here may make this invoice/)
})

test('one that cannot be made says why, does not stop the others, and is tried again', async () => {
  await publish('sales', [auto('nobody', 'sales_order', { users: [ids.yousuf] }), auto('fine', 'sales_order', { positions: ['branch_manager'], maker: true })])
  const so = await order({}, false); const r = await run()
  assert.deepEqual([r.made, r.failed], [1, 1]); assert.equal((await run()).failed, 0)
  const l = await ok(req('GET', '/process/actions?flow=sales', 'layla')); assert.equal(l.counts.failed, 1, JSON.stringify(l.rows.filter((x: R) => x.status === 'failed')))
  assert.equal(l.rows[0].status, 'failed'); assert.match(l.rows[0].problem, /nobody to give it to/)
  await no(req('POST', `/process/actions/${l.rows[0].id}/retry`, 'arjun', {}), 403); await no(req('GET', '/process/actions?flow=sales', 'aisha'), 403)
  assert.equal((await ok(req('POST', `/process/actions/${l.rows[0].id}/retry`, 'layla', {}))).status, 'failed')
  await publish('sales', [auto('nobody', 'sales_order', { users: [ids.omar] })])
  assert.equal((await ok(req('POST', `/process/actions/${l.rows[0].id}/retry`, 'layla', {}))).status, 'open')
  assert.equal((await mine('omar', so.docNo)).length, 1)
  await no(req('POST', `/process/actions/${l.rows[0].id}/retry`, 'layla', {}), 409)
  // whoever keeps the setup may close one that is stuck with someone
  await ok(req('POST', `/approvals/todo/${l.rows[0].id}/done`, 'layla', { note: 'Not needed' }))
})

test('a branch with its own list follows that one, the others the company', async () => {
  await publish('sales', [auto('all', 'sales_order', { roles: ['owner'] })])
  const b = await ok(req('POST', '/process/templates', 'layla', { flow: 'sales', scopeKind: 'branch', branchId: 'BR-SHJ' }))
  await publish('sales', [auto('shj', 'sales_order', { roles: ['owner'] })], b.id)
  const dxb = await order({}, false), shj = await order({ wh: 'WH-SHJ' }, false); await run()
  assert.deepEqual([(await made(dxb.id)).map(t => t.action_id), (await made(shj.id)).map(t => t.action_id)], [['all'], ['shj']])
  await ok(req('POST', `/process/templates/${b.id}/retire`, 'layla', {}))
  const again = await order({ wh: 'WH-SHJ' }, false); await run()
  assert.deepEqual((await made(again.id)).map(t => t.action_id), ['all'])
  // switched off: nothing new, what was asked stays
  await publish('sales', [auto('all', 'sales_order', { roles: ['owner'], active: false })])
  const off = await order({}, false); await run(); assert.deepEqual(await made(off.id), []); assert.equal((await mine('layla', dxb.docNo)).length, 1)
})

test('buying, transfers and claims; two looks at the same time make one', async () => {
  await publish('purchase', [auto('po', 'purchase_order', { maker: true }), auto('goods', 'goods_receipt', { roles: ['warehouse'] })])
  await publish('transfer', [auto('send', 'dispatch', { roles: ['warehouse'] })])
  await publish('books', [auto('claim', 'expense_claim', { roles: ['finance'], amountFrom: 1 })])
  const po = await ok(req('POST', '/purchase-orders', 'layla', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 5, unitCost: '20', unitPrice: '20' }] }))
  const tr = await ok(req('POST', '/transfers', 'layla', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 1 }] }))
  const emp = (await one(`SELECT id FROM employee WHERE branch_id='BR-DXB' LIMIT 1`)).id
  const cl = await ok(req('POST', '/expense-claims', 'mariam', { empId: emp, branchId: 'BR-DXB', date: T, lines: [{ description: 'Taxi', account: (await one(`SELECT code FROM account WHERE type='Expense' AND purpose IS NULL AND active LIMIT 1`)).code, amount: '50', vat: '0', date: T }] }))
  await Promise.all([run(), run(), run()])
  assert.equal((await made(po.id)).length, 1); assert.equal((await mine('layla', po.docNo)).length, 1)
  assert.equal((await mine('yousuf', tr.docNo)).length, 1); assert.deepEqual(await mine('wael', tr.docNo), [])
  assert.equal((await made(cl.id)).length, 1)
  assert.equal((await one('SELECT count(*)::int AS n FROM notification WHERE event=$1 AND doc_no=$2', ['task.made', po.docNo])).n, 1)
  await ok(req('POST', `/purchase-orders/${po.id}/confirm`, 'layla', {})); await run()
  assert.deepEqual((await made(po.id)).map(t => [t.action_id, t.status]), [['goods', 'open'], ['po', 'moved']])
})

test('kept with its version, in the file, and off the paper of a company without any', async () => {
  const s = await ok(req('GET', '/process/setup', 'layla')), t = (s.templates as R[]).find(x => x.id === 'pt-purchase')!
  assert.equal(t.live.definition.automations.length, 2); assert.equal('automations' in s.catalog.flows[0].defaults, false)
  const f = await ok(req('GET', `/process/templates/pt-purchase/versions/${t.live.id}/file`, 'layla')); assert.ok(f.names.role.warehouse)
  const back = await ok(req('POST', '/process/templates/pt-purchase/read-file', 'layla', { file: f, choose: {} })); assert.equal(back.definition.automations.length, 2)
})
