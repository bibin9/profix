import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Return requests (client feedback 16 Dec, 8.2 to 8.5, first part): Process Setup can make a sales or purchase return a
   request that is approved before anything posts. Roles: Layla (Owner), Arjun (Finance, all branches), Yousuf
   (Warehouse, Sharjah), Aisha (Sales, Dubai and Abu Dhabi). Scenarios run in order on one company; each publishes the
   setup it needs and puts the default back. */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof send>, status: number, re?: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); if (re) assert.match((r.json() as Row).message, re); return r.json() as Row }

before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
  // the default templates are made the first time Process Setup is opened
  await ok(get('/api/process/setup', OWN) as never)
})
after(async () => teardown?.())

const publish = async (flow: string, definition: object, note = 'test setup') => {
  await ok(send(`/api/process/templates/pt-${flow}/draft`, { definition }, OWN, 'PUT'))
  return ok(send(`/api/process/templates/pt-${flow}/publish`, { note }, OWN))
}
const invoice = async (qty = 10, sku = 'LED-12') => ok(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku, qty }] }, OWN))
const stock = async (sku: string, wh: string) => Number((await owner.query('SELECT on_hand FROM stock_balance WHERE sku=$1 AND wh=$2', [sku, wh])).rows[0]?.on_hand ?? 0)
const count = async (table: string) => (await owner.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number
const credit = (invId: string, qty: number, extra: object = {}) => send(`/api/sales-invoices/${invId}/credit-note`, { reason: 'Damaged on arrival', lines: [{ lineNo: 1, qty, returnQty: qty }], ...extra }, FIN)
const req = async (id: string, cookie: string) => ok(get(`/api/return-requests/${id}`, cookie) as never)

test('default setup: a credit note and a purchase return post at once, exactly as before, and no request is made', async () => {
  const inv = await invoice(5)
  const r = await ok(credit(inv.id, 1))
  assert.ok(r.creditNote?.docNo, 'the credit note is posted')
  assert.equal(r.returnRequest, undefined)
  const pr = await ok(send('/api/purchase-returns', { supplierId: 's2', wh: 'WH-DXB-MAIN', reason: 'Wrong item', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '7' }] }, OWN))
  assert.ok(pr.debitNoteNo)
  assert.equal(await count('return_request'), 0)
  // the lists answer empty, and a role without the module is refused
  assert.deepEqual((await get('/api/return-requests?kind=sales', FIN)).json(), [])
  assert.equal((await get('/api/return-requests?kind=purchase', SAL)).statusCode, 403)
})

test('request step mandatory: every sales return is kept as a request; nothing posts until Finance posts it; then the credit note and stock follow', async () => {
  await publish('sales', { steps: { sales_return_request: 'mandatory' } }, 'Returns by request')
  const inv = await invoice(10)
  const before = await stock('LED-12', 'WH-DXB-MAIN')
  const cnBefore = await count('credit_note')
  const r = await ok(credit(inv.id, 3))
  assert.equal(r.returnRequest.status, 'draft')
  assert.match(r.returnRequest.docNo, /^SRR-/)
  assert.match(r.returnRequest.message, /is saved\. Post it/)
  // nothing posted: no credit note, no stock back
  assert.equal(await count('credit_note'), cnBefore)
  assert.equal(await stock('LED-12', 'WH-DXB-MAIN'), before)
  const id = r.returnRequest.id
  // Finance sees Post and Cancel; Sales sees the request but cannot post it; the Warehouse (Sharjah) cannot see a Dubai return
  const f = await req(id, FIN)
  assert.deepEqual(f.actions, ['post', 'cancel'])
  assert.equal(f.approval, undefined)
  assert.equal(f.summary.lines[0].sku, 'LED-12'); assert.equal(Number(f.summary.lines[0].qty), 3)
  assert.deepEqual(f.summary.refs, [inv.docNo])
  assert.deepEqual((await req(id, SAL)).actions, [])
  await refused(send(`/api/return-requests/${id}/post`, {}, SAL), 403)
  assert.equal((await get(`/api/return-requests/${id}`, WH)).statusCode, 404)
  const list = (await get('/api/return-requests?kind=sales', FIN)).json() as Row[]
  assert.equal(list[0]!.docNo, r.returnRequest.docNo)
  // posting: the credit note is issued, the goods come back, and the request shows what it posted
  const done = await ok(send(`/api/return-requests/${id}/post`, {}, FIN))
  assert.equal(done.request.status, 'posted')
  assert.equal(done.request.postedDocs[0].type, 'credit_note')
  assert.deepEqual(done.request.actions, [])
  assert.equal(await count('credit_note'), cnBefore + 1)
  assert.equal(await stock('LED-12', 'WH-DXB-MAIN'), before + 3)
  // posting twice, or cancelling a posted request, is refused
  await refused(send(`/api/return-requests/${id}/post`, {}, FIN), 409, /already posted/)
  await refused(send(`/api/return-requests/${id}/cancel`, { reason: 'too late' }, FIN), 409)
  // a return that would not post is refused when it is raised, not later
  await refused(credit(inv.id, 50), 409)
  await publish('sales', {}, 'Back to default')
})

test('approval rule by amount: a big return waits for the Owner; Finance cannot approve its own; posting is refused until approved; a small return posts at once', async () => {
  await publish('sales', { approvals: [{ id: 'r-ret', name: 'Returns above AED 100', gate: 'sales_return.post', conditions: { amountFrom: 100 }, levels: [{ name: 'Owner', roles: ['owner'] }] }] }, 'Big returns need the Owner')
  const inv = await invoice(20)
  // small: no request, the credit note posts as before
  const small = await ok(credit(inv.id, 1))
  assert.ok(small.creditNote?.docNo); assert.equal(small.returnRequest, undefined)
  // big: a request, sent for approval at once
  const big = await ok(credit(inv.id, 10))
  assert.equal(big.returnRequest.status, 'pending')
  assert.match(big.returnRequest.message, /sent for approval\. Waiting for Owner approval/)
  const id = big.returnRequest.id
  const f = await req(id, FIN)
  assert.equal(f.approval.status, 'pending')
  assert.deepEqual(f.actions, ['cancel', 'withdraw'])
  await refused(send(`/api/return-requests/${id}/post`, {}, FIN), 409, /Waiting for Owner approval/)
  // the Owner sees it in the approvals inbox and decides
  const box = (await get('/api/approvals?scope=mine', OWN)).json() as Row[]
  const row = box.find(b => b.docId === id)!
  assert.equal(row.docType, 'sales_return'); assert.equal(row.doc, 'Sales return request')
  assert.equal((await get('/api/approvals?scope=mine', FIN)).json().length, 0)
  await refused(send(`/api/approvals/${row.id}/approve`, {}, FIN), 403)
  const o = await req(id, OWN)
  for (const a of ['approve', 'reject', 'send_back']) assert.ok(o.actions.includes(a), a)
  await ok(send(`/api/approvals/${row.id}/approve`, {}, OWN))
  const after = await req(id, FIN)
  assert.equal(after.approval.status, 'approved')
  assert.deepEqual(after.actions, ['post', 'cancel'])
  const done = await ok(send(`/api/return-requests/${id}/post`, {}, FIN))
  assert.equal(done.request.status, 'posted')
  await publish('sales', {}, 'Back to default')
})

test('warranty case and rejection: a rule on warranty cases holds only those; a rejected request cannot post and can be cancelled', async () => {
  await publish('sales', { approvals: [{ id: 'r-war', name: 'Warranty returns', gate: 'sales_return.post', conditions: { warrantyCase: true }, levels: [{ name: 'Owner', roles: ['owner'] }] }] }, 'Warranty returns need the Owner')
  const inv = await invoice(10)
  const plain = await ok(credit(inv.id, 1))
  assert.ok(plain.creditNote?.docNo, 'not a warranty case: posts at once')
  const war = await ok(credit(inv.id, 2, { warranty: true }))
  assert.equal(war.returnRequest.status, 'pending')
  assert.match(war.returnRequest.message, /warranty case/)
  const id = war.returnRequest.id
  assert.equal((await req(id, FIN)).warranty, true)
  const row = ((await get('/api/approvals?scope=mine', OWN)).json() as Row[]).find(b => b.docId === id)!
  await refused(send(`/api/approvals/${row.id}/reject`, { reason: '' }, OWN), 400)
  await ok(send(`/api/approvals/${row.id}/reject`, { reason: 'Not under warranty: bought 3 years ago' }, OWN))
  const f = await req(id, FIN)
  assert.equal(f.approval.status, 'rejected')
  assert.ok(!f.actions.includes('post'))
  await refused(send(`/api/return-requests/${id}/post`, {}, FIN), 409)
  // cancel needs a reason; then nothing is left to do
  await refused(send(`/api/return-requests/${id}/cancel`, { reason: '' }, FIN), 400)
  const c = await ok(send(`/api/return-requests/${id}/cancel`, { reason: 'Customer told, goods sent back to them' }, FIN))
  assert.equal(c.status, 'cancelled'); assert.deepEqual(c.actions, [])
  await publish('sales', {}, 'Back to default')
})

test('several invoices in one return, and a return without an invoice, go through the request the same way', async () => {
  await publish('sales', { steps: { sales_return_request: 'mandatory' } }, 'Returns by request')
  const a = await invoice(4), b = await invoice(4)
  const cn = await count('credit_note')
  const many = await ok(send('/api/credit-notes/many', { customerId: 'c5', reason: 'Wrong colour', invoices: [{ invoiceId: a.id, lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] }, { invoiceId: b.id, lines: [{ lineNo: 1, qty: 2, returnQty: 2 }] }] }, FIN))
  assert.equal(many.returnRequest.status, 'draft')
  assert.equal((await req(many.returnRequest.id, FIN)).summary.refs.length, 2)
  const direct = await ok(send('/api/credit-notes', { customerId: 'c5', wh: 'WH-DXB-MAIN', reason: 'Goods from before the system', lines: [{ sku: 'LED-12', qty: 1, unitPrice: 10 }] }, FIN))
  assert.equal(direct.returnRequest.status, 'draft')
  assert.equal(await count('credit_note'), cn)
  const p1 = await ok(send(`/api/return-requests/${many.returnRequest.id}/post`, {}, FIN))
  assert.equal(p1.request.postedDocs.length, 2)
  await ok(send(`/api/return-requests/${direct.returnRequest.id}/post`, {}, FIN))
  assert.equal(await count('credit_note'), cn + 3)
  await publish('sales', {}, 'Back to default')
})

test('purchase returns: the request step and approval work the same; the Warehouse sees only its branch; Sales cannot see purchase requests', async () => {
  await publish('purchase', { steps: { purchase_return_request: 'mandatory' }, approvals: [{ id: 'r-pr', name: 'Purchase returns above AED 50', gate: 'purchase_return.post', conditions: { amountFrom: 50 }, levels: [{ name: 'Finance', roles: ['finance'] }] }] }, 'Purchase returns by request')
  const before = await stock('LED-12', 'WH-DXB-MAIN')
  const prs = await count('purchase_return')
  // small: a request, no approval needed, posted by the owner
  const small = await ok(send('/api/purchase-returns', { supplierId: 's2', wh: 'WH-DXB-MAIN', reason: 'Wrong item', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '7' }] }, OWN))
  assert.equal(small.returnRequest.status, 'draft'); assert.match(small.returnRequest.docNo, /^PRR-/)
  assert.equal(await stock('LED-12', 'WH-DXB-MAIN'), before)
  // big: waits for Finance
  const big = await ok(send('/api/purchase-returns', { supplierId: 's2', wh: 'WH-DXB-MAIN', reason: 'Damaged batch', lines: [{ sku: 'LED-12', qty: '10', unitPrice: '7' }] }, OWN))
  assert.equal(big.returnRequest.status, 'pending')
  assert.equal((await get(`/api/return-requests/${big.returnRequest.id}`, WH)).statusCode, 404)
  assert.equal((await get('/api/return-requests?kind=purchase', SAL)).statusCode, 403)
  await refused(send(`/api/return-requests/${big.returnRequest.id}/post`, {}, OWN), 409, /Waiting for Finance approval/)
  const row = ((await get('/api/approvals?scope=mine', FIN)).json() as Row[]).find(b => b.docId === big.returnRequest.id)!
  assert.equal(row.doc, 'Purchase return request')
  await ok(send(`/api/approvals/${row.id}/approve`, {}, FIN))
  await ok(send(`/api/return-requests/${small.returnRequest.id}/post`, {}, OWN))
  await ok(send(`/api/return-requests/${big.returnRequest.id}/post`, {}, OWN))
  assert.equal(await count('purchase_return'), prs + 2)
  assert.equal(await stock('LED-12', 'WH-DXB-MAIN'), before - 11)
  // the history of the request shows who raised, approved and posted it
  const h = (await get(`/api/history/return_request/${big.returnRequest.id}`, OWN)).json() as Row[]
  const acts = h.map(x => x.action)
  for (const a of ['create', 'approval_request', 'approve', 'post']) assert.ok(acts.includes(a), `${a} in ${acts.join(',')}`)
  await publish('purchase', {}, 'Back to default')
})
