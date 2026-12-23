import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { totals } from '../src/routes/estimates.js'

// Estimates and BOQ on the server: a draft saved whole, then submitted, approved, sent, revised, won or lost.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const L = (id: string, o: object = {}) => ({ id, section: 'Electrical', description: `Line ${id}`, unit: 'No', qty: 10, matPer: 1, matRate: 50, wastage: 0, labourHrs: 1, crew: 'Electrician', equipHrs: 0, equipRate: 0, ...o })
const terms = { overheadPct: 12, contingencyPct: 3, markupPct: 15, supply: 'turnkey', validDays: 30 }

test('the build-up matches the screen: 10 × (50 material + 1 h × 28) = 780 direct; 12% overheads, 3% contingency, 15% markup', () => {
  const t = totals({ lines: [L('a')] as never, supply: 'turnkey', overheadPct: 12, contingencyPct: 3, markupPct: 15 })
  // 780 + 93.60 = 873.60; + 26.21 = 899.81; × 1.15 = 1034.78
  assert.deepEqual(t, { cost: 899.81, sell: 1034.78, marginPct: 13.04 })
})

let est = '', no = ''
test('sales starts an estimate and saves the BOQ; a bid on a line; the draft is saved whole with its version', async () => {
  const e = await ok(send('/api/estimates', { customerId: 'c1', title: 'Warehouse lighting upgrade', trade: 'mep', site: 'Al Quoz', branchId: 'BR-DXB' }, SAL))
  est = e.id; no = e.no
  assert.match(e.no, /^EST-/); assert.equal(e.rev, 0); assert.equal(e.status, 'Draft'); assert.equal(e.overheadPct, 12)
  const s = await ok(send(`/api/estimates/${est}`, { ...terms, markupPct: 30, lines: [L('a', { sku: 'LED-12', qty: 400 }), L('b', { bids: [{ supplierId: 's3', rate: 60 }], subcontract: 's3' })], version: e.version }, SAL, 'PUT'))
  assert.equal(s.lines.length, 2); assert.equal(s.markupPct, 30)
  // an old version is refused (someone else saved)
  assert.equal((await send(`/api/estimates/${est}`, { ...terms, lines: [], version: e.version }, SAL, 'PUT')).statusCode, 409)
  // checks on lines
  for (const bad of [[L('x', { qty: 0 })], [L('x', { description: '' })], [L('x', { matRate: -1 })], [L('x', { sku: 'NOPE' })], [L('x', { bids: [{ supplierId: 'c1', rate: 5 }] })], [L('x', { subcontract: 's3' })]])
    assert.equal((await send(`/api/estimates/${est}`, { ...terms, lines: bad, version: s.version }, SAL, 'PUT')).statusCode, 400, JSON.stringify(bad))
})

test('submit needs a BOQ; Finance approves at a healthy margin; a submitted estimate cannot be edited', async () => {
  const empty = await ok(send('/api/estimates', { customerId: 'c2', title: 'Empty', trade: 'fitout', branchId: 'BR-DXB' }, SAL))
  assert.equal((await send(`/api/estimates/${empty.id}/submit`, {}, SAL)).statusCode, 400)
  const s = await ok(send(`/api/estimates/${est}/submit`, {}, SAL))
  assert.equal(s.status, 'Submitted')
  assert.equal((await send(`/api/estimates/${est}`, { ...terms, lines: [L('a')], version: s.version }, SAL, 'PUT')).statusCode, 409)
  assert.equal((await send(`/api/estimates/${est}/approve`, {}, SAL)).statusCode, 403) // sales prices, finance approves
  const a = await ok(send(`/api/estimates/${est}/approve`, {}, FIN))
  assert.equal(a.status, 'Approved')
  assert.equal((await send(`/api/estimates/${est}/approve`, {}, FIN)).statusCode, 409)
  const stored = (await owner.query(`SELECT margin_pct::float AS m, sell::float AS s FROM estimate WHERE id=$1`, [est])).rows[0]
  assert.ok(stored.m >= 15); assert.ok(stored.s > 0)
})

test('under the 15% minimum only the owner approves', async () => {
  const e = await ok(send('/api/estimates', { customerId: 'c2', title: 'Thin margin', trade: 'mep', branchId: 'BR-DXB' }, SAL))
  const s = await ok(send(`/api/estimates/${e.id}`, { ...terms, markupPct: 5, lines: [L('a')], version: e.version }, SAL, 'PUT'))
  await ok(send(`/api/estimates/${s.id}/submit`, {}, SAL))
  const f = await send(`/api/estimates/${s.id}/approve`, {}, FIN)
  assert.equal(f.statusCode, 403); assert.match(f.json().message, /owner must approve/)
  assert.equal((await ok(send(`/api/estimates/${s.id}/approve`, {}, OWN))).status, 'Approved')
  // lost needs a reason
  assert.equal((await send(`/api/estimates/${s.id}/lose`, {}, SAL)).statusCode, 400)
  assert.equal((await ok(send(`/api/estimates/${s.id}/lose`, { reason: 'Price' }, SAL))).status, 'Lost')
})

test('send, then revise: the new rev is a draft copy, the old one superseded; win needs the PO and raises a material request for what is short', async () => {
  const sent = await ok(send(`/api/estimates/${est}/send`, {}, SAL))
  assert.equal(sent.status, 'Sent')
  const r = await ok(send(`/api/estimates/${est}/revise`, { note: 'Customer comments' }, SAL))
  assert.equal(r.no, no); assert.equal(r.rev, 1); assert.equal(r.status, 'Draft'); assert.equal(r.parentId, est); assert.equal(r.lines.length, 2)
  assert.equal((await send(`/api/estimates/${est}/revise`, {}, SAL)).statusCode, 409) // superseded
  const all = (await ok(get('/api/estimates', SAL))) as { id: string; status: string }[]
  assert.equal(all.find(x => x.id === est)!.status, 'Superseded')
  await ok(send(`/api/estimates/${r.id}/submit`, {}, SAL)); await ok(send(`/api/estimates/${r.id}/approve`, {}, FIN)); await ok(send(`/api/estimates/${r.id}/send`, {}, SAL))
  assert.equal((await send(`/api/estimates/${r.id}/win`, { customerPo: '', start: '2027-01-10', end: '2027-03-10' }, SAL)).statusCode, 400)
  const w = await ok(send(`/api/estimates/${r.id}/win`, { customerPo: 'LOA-5521', start: '2027-01-10', end: '2027-03-10' }, SAL))
  assert.equal(w.status, 'Won'); assert.equal(w.customerPo, 'LOA-5521'); assert.match(w.mrNo, /^MR-/)
  const mr = (await owner.query(`SELECT l.sku, l.qty::float AS q, m.status, m.branch_id AS br FROM material_request m JOIN material_request_line l ON l.company_id=m.company_id AND l.mr_id=m.id WHERE m.id=$1`, [w.mrId])).rows
  assert.equal(mr.length, 1); assert.equal(mr[0].sku, 'LED-12'); assert.equal(mr[0].status, 'Awaiting approval'); assert.equal(mr[0].br, 'BR-DXB')
  const onHand = Number((await owner.query(`SELECT coalesce(sum(on_hand),0) AS q FROM stock_balance WHERE company_id='marwa' AND sku='LED-12'`)).rows[0].q)
  assert.equal(mr[0].q, Math.max(0, 400 - onHand))
  // the award creates the project: contract value from the price, budget from the cost, a task for each BOQ section, once
  assert.match(w.projectNo, /^PRJ-/)
  const t = totals(r)
  const pr = (await owner.query(`SELECT doc_no AS no, name, billing, contract_value::float AS cv, budget_cost::float AS bc, branch_id AS br, customer_id AS c, status, to_char(start_date,'YYYY-MM-DD') AS s, to_char(end_date,'YYYY-MM-DD') AS e FROM project WHERE id=$1`, [w.projectId])).rows[0]
  assert.deepEqual(pr, { no: w.projectNo, name: 'Warehouse lighting upgrade (LOA-5521)', billing: 'fixed', cv: t.sell, bc: t.cost, br: 'BR-DXB', c: 'c1', status: 'Open', s: '2027-01-10', e: '2027-03-10' })
  const tasks = (await owner.query(`SELECT title, est_hours::float AS h, to_char(due_date,'YYYY-MM-DD') AS due FROM project_task WHERE project_id=$1`, [w.projectId])).rows
  assert.deepEqual(tasks, [{ title: 'Electrical', h: 400, due: '2027-03-10' }]) // the subcontracted line adds no hours of ours
  assert.equal((await send(`/api/estimates/${r.id}/win`, { customerPo: 'X', start: '2027-01-10', end: '2027-03-10' }, SAL)).statusCode, 409)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM project WHERE name LIKE 'Warehouse lighting upgrade%'`)).rows[0].n, 1)
  assert.equal((await send(`/api/estimates/${r.id}/revise`, {}, SAL)).statusCode, 409) // won
})

test('who: finance cannot start one; HR and the warehouse can see; a branch outside the user is refused', async () => {
  assert.equal((await send('/api/estimates', { customerId: 'c1', title: 'x', trade: 'mep' }, FIN)).statusCode, 403)
  assert.equal((await send('/api/estimates', { customerId: 'c1', title: 'x', trade: 'mep', branchId: 'BR-SHJ' }, SAL)).statusCode, 403)
  assert.equal((await send('/api/estimates', { customerId: 's3', title: 'x', trade: 'mep', branchId: 'BR-DXB' }, SAL)).statusCode, 400)
  for (const who of [HR, WH, FIN]) assert.equal((await get('/api/estimates', who)).statusCode, 200)
})
