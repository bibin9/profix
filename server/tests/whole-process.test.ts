import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

/* Workflow Studio 2E: a whole process walked through, for a sample or a saved document. It writes nothing. */

const H = 3600_000
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', BM = '', SAL2 = '', FIN2 = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof send>, status: number, re?: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); if (re) assert.match((r.json() as Row).message, re) }
const ids: Record<string, string> = {}

before(async () => {
  ({ app, db, owner, teardown } = await setup() as never)
  void db
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']], ['nadia', 'Nadia Aziz', 'finance', 'all']] as const) {
    const r = await ok(send('/api/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }, OWN))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
  }
  for (const u of (await get('/api/users', OWN)).json() as Row[]) ids[String(u.email).split('@')[0]!] = u.id;
  [BM, SAL2, FIN2] = await Promise.all(['omar', 'sara', 'nadia'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
  await ok(get('/api/process/setup', OWN) as never)
})
after(async () => { await teardown?.() })

const publish = async (definition: object, flow = 'sales') => { await ok(send(`/api/process/templates/pt-${flow}/draft`, { definition }, OWN, 'PUT')); await ok(send(`/api/process/templates/pt-${flow}/publish`, { note: 'test setup' }, OWN)) }
const rule = (gate: string, levels: object[], conditions: object = {}) => ({ id: gate, name: `Rule ${gate}`, gate, conditions, levels })
const sim = (b: object, c = OWN) => ok(send('/api/process/simulate', { flow: 'sales', branchId: 'BR-DXB', amount: 9000, ...b }, c))
const ids_ = (w: Row, ...states: string[]) => w.steps.filter((s: Row) => states.includes(s.state)).map((s: Row) => s.id)
const step = (w: Row, id: string) => w.steps.find((s: Row) => s.id === id) as Row
const people = (b: object) => ok(send('/api/process/people', b, OWN, 'PUT'))

test('the standard sale: every document in order, who can do it, what it moves; nothing is asked and nothing is written', async () => {
  const count = async () => (await owner.query('SELECT (SELECT count(*) FROM approval_request) AS a, (SELECT count(*) FROM notification) AS n, (SELECT count(*) FROM audit_log) AS l, (SELECT count(*) FROM posting_draft) AS d, (SELECT count(*) FROM process_snapshot) AS s')).rows[0]
  const before = await count(), { walk } = await sim({})
  assert.deepEqual(ids_(walk, 'runs', 'optional'), ['enquiry', 'quotation', 'sales_order', 'delivery_note', 'invoice', 'delivery_receipt', 'payment']); assert.deepEqual(ids_(walk, 'aside'), ['sales_return', 'sales_return_request'])
  assert.equal(walk.order, 'delivery_first'); assert.deepEqual(walk.orders, ['delivery_first', 'together']); assert.equal(walk.approvals, 0); assert.equal(walk.problems, 0)
  assert.ok(step(walk, 'sales_order').who.includes('Aisha Karim')); assert.ok(!step(walk, 'sales_order').who.includes('Arjun Menon')); assert.ok(step(walk, 'payment').who.includes('Arjun Menon')); assert.ok(!step(walk, 'payment').who.includes('Aisha Karim'))
  assert.match(step(walk, 'delivery_note').moves, /leave stock/); assert.match(step(walk, 'invoice').moves, /income and the VAT/)
  assert.deepEqual(await count(), before)
  for (const [flow, first, last] of [['purchase', 'material_request', 'purchase_return_request'], ['transfer', 'transfer', 'receive'], ['books', 'journal', 'payroll']]) { const w = (await sim({ flow })).walk; assert.equal(w.steps[0].id, first); assert.equal(w.steps.at(-1).id, last); assert.equal(w.problems, 0, flow) }
})

test('the order of documents changes the way: each of the six, and only those the setup allows', async () => {
  const main = (w: Row) => w.steps.map((s: Row) => s.id).filter((x: string) => ['delivery_note', 'invoice', 'payment', 'goods_receipt', 'bill'].includes(x))
  await publish({ rules: { saleOrder: ['invoice_first', 'delivery_first'] } })
  let w = (await sim({})).walk; assert.deepEqual(main(w), ['invoice', 'delivery_note', 'payment']); assert.match(step(w, 'invoice').moves, /stay reserved/)
  w = (await sim({ order: 'delivery_first' })).walk; assert.deepEqual(main(w), ['delivery_note', 'invoice', 'payment'])
  w = (await sim({ order: 'pay_first' })).walk; assert.equal(w.order, 'invoice_first', 'not allowed here: the standard one')
  await publish({ rules: { saleOrder: ['pay_first'] } }); assert.deepEqual(main((await sim({})).walk), ['invoice', 'payment', 'delivery_note'])
  await publish({ rules: { saleOrder: ['together'] } }); w = (await sim({})).walk; assert.equal(step(w, 'invoice').joined, true)
  w = (await sim({ serviceOnly: true })).walk; assert.equal(step(w, 'delivery_note').state, 'not_needed'); assert.equal(step(w, 'invoice').joined, false)
  await publish({ rules: { buyOrder: ['bill_first'] } }, 'purchase'); w = (await sim({ flow: 'purchase' })).walk; assert.deepEqual(main(w), ['bill', 'goods_receipt', 'payment']); assert.match(step(w, 'bill').moves, /Goods in Transit/)
  await publish({}, 'purchase')
})

test('approvals on several documents: the people, by when, what must be filled, who is told, what is off', async () => {
  await people({ branches: [{ id: 'BR-DXB', managerId: ids.omar }] })
  await publish({ steps: { enquiry: 'disabled', quotation: 'mandatory' }, skips: [{ step: 'quotation', name: 'Small sales', conditions: { amountTo: 1000 } }], rules: { mandatoryFields: { sales_order: ['customerRef'] }, draft: { invoice: false } },
    approvals: [rule('quotation.convert', [{ positions: ['branch_manager'], remindAfterHours: 2, escalateAfterHours: 5, escalateToRole: 'owner' }]), rule('invoice.post', [{ roles: ['finance'] }, { roles: ['owner'], with: true }], { amountFrom: 5000 })],
    notifications: [{ event: 'invoice.posted', roles: ['finance'], maker: true, channels: ['inapp'] }] })
  let { walk: w } = await sim({ makerId: ids.aisha })
  assert.equal(step(w, 'enquiry').state, 'off'); assert.deepEqual(step(w, 'enquiry').who, []); assert.equal(step(w, 'quotation').state, 'runs'); assert.equal(w.approvals, 2); assert.equal(w.problems, 0)
  const [q] = step(w, 'quotation').levels; assert.deepEqual(q.people, ['Omar Farouk']); assert.ok(Math.abs(Date.parse(q.lateAt) - Date.now() - 5 * H) < 60_000); assert.ok(Math.abs(Date.parse(q.remindAt) - Date.now() - 2 * H) < 60_000)
  assert.deepEqual(step(w, 'invoice').levels.map((l: Row) => l.people.sort()), [['Arjun Menon', 'Nadia Aziz'], ['Layla Haddad']]); assert.deepEqual(step(w, 'invoice').told, ['the person who raised it', 'Finance Manager'])
  assert.deepEqual(step(w, 'sales_order').fields, ['Customer PO / reference']); assert.equal(step(w, 'invoice').draft, false); assert.equal(step(w, 'sales_order').draft, true)
  w = (await sim({ amount: 900 })).walk; assert.equal(step(w, 'quotation').state, 'skipped'); assert.equal(step(w, 'quotation').why, 'Small sales'); assert.deepEqual(step(w, 'invoice').levels, [])
})

test('what would go wrong is named: a position nobody fills, a sender approving their own, a branch nobody works in', async () => {
  await publish({ approvals: [rule('sales_order.confirm', [{ positions: ['branch_manager'] }])] })
  let w = (await sim({ branchId: 'BR-SHJ', makerId: ids.sara })).walk
  assert.equal(w.problems, 1); assert.match(step(w, 'sales_order').problems[0], /goes to the Owner, because nobody else/); assert.deepEqual(step(w, 'sales_order').levels[0].people, ['Layla Haddad'])
  w = (await sim({ branchId: 'BR-SHJ' })).walk; assert.equal(w.problems, 1, 'also without a sender')
  await publish({ approvals: [rule('sales_order.confirm', [{ roles: ['owner'] }])] }); w = (await sim({ makerId: ids.layla })).walk; assert.match(step(w, 'sales_order').problems[0], /Layla Haddad would approve their own document/)
  await publish({ approvals: [rule('sales_order.confirm', [{ positions: ['reporting_manager'] }])] }); w = (await sim({})).walk; assert.equal(w.problems, 0, 'known only once the sender is chosen'); w = (await sim({ makerId: ids.aisha })).walk; assert.equal(w.problems, 1)
  await publish({ rules: { creditLimit: 'approval' } }); const r = await sim({ overCreditLimit: true, makerId: ids.aisha }); assert.deepEqual(r.walk.steps.find((s: Row) => s.id === 'sales_order').levels[0].people.sort(), ['Arjun Menon', 'Layla Haddad', 'Nadia Aziz'])
})

test('a saved document: its own amount, lines, branch and sender; only for those who may open it', async () => {
  await publish({ approvals: [rule('sales_order.confirm', [{ roles: ['finance'] }], { discountPctAbove: 5 })] })
  const so = await ok(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 20, discountPct: 10 }] }, SAL2))
  const r = await sim({ docNo: so.docNo.toLowerCase(), amount: 1 }); assert.equal(r.doc.docNo, so.docNo); assert.equal(r.doc.maker, 'Sara Nasser'); assert.match(r.doc.branch, /Sharjah/); assert.ok(Number(r.doc.amount) > 1)
  assert.equal(r.gates.find((g: Row) => g.step === 'sales_order').needsApproval, true); assert.match(r.gates.find((g: Row) => g.step === 'sales_order').reasons[0], /discount/)
  await refused(send('/api/process/simulate', { flow: 'sales', branchId: 'BR-DXB', docNo: 'SO-NONE' }, OWN), 404, /SO-NONE/); await refused(send('/api/process/simulate', { flow: 'purchase', branchId: 'BR-DXB', docNo: so.docNo }, OWN), 404)
  for (const [c, status] of [[SAL, 403], [WH, 403], [HR, 403], [BM, 404]] as const) await refused(send('/api/process/simulate', { flow: 'sales', branchId: 'BR-DXB', docNo: so.docNo }, c), status) // the manager of Dubai may test, but not see Sharjah's document
  const t = await ok(send('/api/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', from: 'WH-SHJ', to: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, WH)); const x = await sim({ flow: 'transfer', docNo: t.docNo }); assert.equal(x.doc.doc, 'Stock transfer')
  void FIN; void FIN2
})
