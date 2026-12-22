import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { setup, login, PW } from './helpers.js'

/* Workflow Studio, step 1C: My Tasks. One list of every approval: the documents Workflow Studio holds, and the documents
   with an approval step of their own (material requests, transfer requests, claims, leave, payroll, musters, estimates).
   Each role and branch sees only what it may decide or see, and the modules' own steps still take the decision.
   Layla (Owner), Arjun (Finance), Yousuf (Warehouse, Sharjah), Aisha (Sales, Dubai and Abu Dhabi), Mariam (HR),
   Omar (Branch Manager, Dubai), Hamad (Warehouse, Abu Dhabi), Rana (a role with rights on Transfers only). */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, who: string) => app.inject({ method: 'GET', url, headers: { cookie: C[who]! } })
const send = (url: string, payload: object, who: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie: C[who]! } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const box = async (who: string, b = 'mine') => await ok(get(`/api/approvals/tasks?box=${b}`, who)) as { rows: Row[]; counts: { mine: number; returned: number } }
const find = async (who: string, docNo: string, b = 'mine') => (await box(who, b)).rows.find(r => r.docNo === docNo)
const everyone = ['layla', 'arjun', 'yousuf', 'aisha', 'mariam', 'omar', 'hamad']
/** Who finds the document in To approve. */
const waitsFor = async (docNo: string) => { const out = []; for (const w of everyone) if (await find(w, docNo)) out.push(w); return out }
const T = today(), plus = (n: number) => new Date(Date.parse(T) + n * 86400_000).toISOString().slice(0, 10)

before(async () => {
  ({ app, owner, teardown } = await setup() as never)
  for (const u of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['hamad', 'Hamad Saeed', 'warehouse', ['BR-AUH']]] as const) {
    const r = await ok(send('/api/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }, 'layla'))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
    C[u] = await login(app, `${u}@marwacoast.example`)
  }
})
after(async () => teardown?.())

test('a company with no setup: the list works, opens every box, and needs a signed-in user', async () => {
  for (const w of everyone) for (const b of ['mine', 'sent', 'returned', 'done', 'all']) assert.ok(Array.isArray((await box(w, b)).rows), `${w} ${b}`)
  assert.equal((await app.inject({ method: 'GET', url: '/api/approvals/tasks' })).statusCode, 401)
  assert.equal((await get('/api/approvals/tasks?box=other', 'layla')).statusCode, 400)
})

test('material request: those who may approve at that branch see it, never the person who raised it; overdue once its date has passed', async () => {
  await owner.query(`UPDATE uom SET decimals=2 WHERE company_id='marwa' AND code=(SELECT uom FROM item WHERE company_id='marwa' AND sku='CBL-25')`) // cable sold by part of a roll
  const m = await ok(send('/api/material-requests', { wh: 'WH-DXB-MAIN', neededBy: plus(5), purpose: 'Villa 12 wiring', lines: [{ sku: 'CBL-25', qty: 7.5 }] }, 'omar'))
  assert.deepEqual(await waitsFor(m.docNo), ['layla', 'arjun']) // Omar raised it; Yousuf and Hamad are other branches and do not buy
  const r = (await find('arjun', m.docNo))!
  assert.deepEqual([r.source, r.docType, r.status, r.branchName !== '', r.requestedBy, r.overdue], ['module', 'material_request', 'pending', true, 'Omar Farouk', false])
  assert.deepEqual(r.actions, ['approve', 'reject']); assert.ok(r.reasons.includes('Villa 12 wiring'))
  assert.deepEqual((await find('omar', m.docNo, 'sent'))!.actions, [])
  assert.equal(await find('hamad', m.docNo, 'all'), undefined) // another branch
  await owner.query('UPDATE material_request SET needed_by=$2 WHERE id=$1', [m.id, plus(-1)])
  assert.equal((await find('arjun', m.docNo))!.overdue, true)
  const d = await ok(get(`/api/approvals/tasks/material_request/${m.id}`, 'arjun'))
  assert.equal(d.lines[0].qty, '7.5'); assert.equal(d.lines[0].sku, 'CBL-25'); assert.ok(d.facts.some((f: Row) => f.label === 'Purpose' && f.value === 'Villa 12 wiring'))
  assert.equal((await get(`/api/approvals/tasks/material_request/${m.id}`, 'hamad')).statusCode, 404)
  assert.equal((await get(`/api/approvals/tasks/material_request/${m.id}`, 'mariam')).statusCode, 404)
  await ok(send(`/api/material-requests/${m.id}/reject`, { note: 'Use the stock in Sharjah' }, 'arjun'))
  assert.deepEqual(await waitsFor(m.docNo), [])
  assert.equal((await find('arjun', m.docNo, 'done'))!.status, 'rejected')
  const back = (await find('omar', m.docNo, 'sent'))!
  assert.match(back.message, /Rejected by Arjun.*Use the stock in Sharjah/); assert.equal(back.overdue, false)
  assert.equal(await find('layla', m.docNo, 'done'), undefined)
})

test('a draft material request waits for nobody and is in no box until it is submitted', async () => {
  const m = await ok(send('/api/material-requests', { wh: 'WH-DXB-MAIN', neededBy: plus(5), purpose: 'Later', draft: true, lines: [{ sku: 'LED-12', qty: 1 }] }, 'omar'))
  for (const b of ['mine', 'sent', 'all']) for (const w of ['omar', 'arjun', 'layla']) assert.equal(await find(w, m.docNo, b), undefined)
  await ok(send(`/api/material-requests/${m.id}/submit`, {}, 'omar'))
  assert.deepEqual(await waitsFor(m.docNo), ['layla', 'arjun'])
})

test('stock transfer request: only the sending branch decides; approved in part it leaves the list and stays in Done', async () => {
  await ok(send('/api/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'MCB-32', qty: 150, unitCost: 4 }] }, 'layla'))
  const d = await ok(send('/api/transfers/request', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Site order', lines: [{ sku: 'MCB-32', qty: 100 }] }, 'hamad'))
  assert.equal(await find('yousuf', d.docNo), undefined) // still a draft
  const t = await ok(send(`/api/transfers/${d.id}/submit-request`, {}, 'hamad'))
  assert.deepEqual(await waitsFor(t.docNo), ['layla', 'yousuf'])
  assert.match((await find('yousuf', t.docNo))!.reasons[0], /asks for 100 × MCB-32/)
  assert.equal((await find('hamad', t.docNo, 'sent'))!.status, 'pending')
  assert.equal(await find('omar', t.docNo, 'all'), undefined) // neither branch is Dubai
  await ok(send(`/api/transfers/${t.id}/approve`, { lines: [{ lineNo: 1, qty: 80, reason: 'Keep some here' }] }, 'yousuf'))
  assert.deepEqual(await waitsFor(t.docNo), [])
  assert.equal((await find('yousuf', t.docNo, 'done'))!.status, 'approved')
})

test('expense claim: Finance and the Owner decide it; HR who raised it follows it; Sales and Warehouse never see it', async () => {
  const c = await ok(send('/api/expense-claims', { empId: 'e5', lines: [{ account: '6200', description: 'Taxi to customs', amount: '85', withVat: false }] }, 'mariam'))
  assert.deepEqual(await waitsFor(c.no), ['layla', 'arjun'])
  assert.equal((await find('arjun', c.no))!.amount, '85.00')
  assert.equal((await find('mariam', c.no, 'sent'))!.status, 'pending')
  for (const w of ['aisha', 'yousuf']) assert.equal(await find(w, c.no, 'all'), undefined)
  await ok(send(`/api/expense-claims/${c.id}/approve`, {}, 'arjun'))
  assert.deepEqual(await waitsFor(c.no), [])
  assert.equal((await find('arjun', c.no, 'done'))!.status, 'approved')
})

test('leave: HR and the Owner decide it, not Finance, and nobody their own', async () => {
  const l = await ok(send('/api/leaves', { empId: 'e5', type: 'Unpaid', from: plus(20), to: plus(26), note: 'Family matter' }, 'mariam'))
  assert.deepEqual(await waitsFor(l.docNo), ['layla', 'mariam'])
  const d = await ok(get(`/api/approvals/tasks/leave/${l.id}`, 'mariam'))
  assert.ok(d.facts.some((f: Row) => f.label === 'First day' && f.value === plus(20)))
  // Mariam's own leave waits for the Owner only
  const own = (await owner.query(`SELECT e.id FROM employee e JOIN app_user u ON u.id=e.user_id WHERE u.email LIKE 'mariam@%'`)).rows[0]?.id as string
  assert.ok(own, 'the sample links Mariam to an employee')
  const mine = await ok(send('/api/leaves', { empId: own, type: 'Unpaid', from: plus(20), to: plus(22) }, 'mariam'))
  assert.deepEqual(await waitsFor(mine.docNo), ['layla'])
  await ok(send(`/api/leaves/${l.id}/reject`, { note: 'Year-end count' }, 'mariam'))
  assert.equal((await find('mariam', l.docNo, 'done'))!.status, 'rejected')
  assert.equal(await find('mariam', l.docNo, 'returned'), undefined) // a rejected leave is final: a new one is raised
})

test('payroll: Finance and the Owner see it with its total; HR who prepared it follows it; a user of some branches never sees it', async () => {
  const r = await ok(send('/api/payroll', { month: T.slice(0, 7) }, 'mariam'))
  assert.deepEqual(await waitsFor(r.docNo), ['layla', 'arjun'])
  assert.equal((await find('arjun', r.docNo))!.amount, r.totals.net)
  assert.equal(await find('omar', r.docNo, 'all'), undefined)
  assert.equal((await get(`/api/approvals/tasks/payroll/${r.id}`, 'omar')).statusCode, 404)
  const d = await ok(get(`/api/approvals/tasks/payroll/${r.id}`, 'arjun'))
  assert.equal(d.lines.length, r.totals.employees)
  assert.deepEqual((await find('mariam', r.docNo, 'sent'))!.actions, [])
})

test('estimate: under the minimum margin it waits for the Owner alone; at a healthy margin for Projects approvers of that branch', async () => {
  const L = { id: 'a', section: 'Electrical', description: 'Lighting points', unit: 'No', qty: 10, matPer: 1, matRate: 50, wastage: 0, labourHrs: 1, crew: 'Electrician', equipHrs: 0, equipRate: 0 }
  const make = async (markupPct: number, title: string) => {
    const e = await ok(send('/api/estimates', { customerId: 'c1', title, trade: 'mep', branchId: 'BR-DXB' }, 'aisha'))
    const s = await ok(send(`/api/estimates/${e.id}`, { overheadPct: 12, contingencyPct: 3, markupPct, supply: 'turnkey', validDays: 30, lines: [L], version: e.version }, 'aisha', 'PUT'))
    assert.equal(await find('layla', s.no), undefined)
    return ok(send(`/api/estimates/${e.id}/submit`, {}, 'aisha'))
  }
  const thin = await make(5, 'Thin margin'), good = await make(40, 'Good margin')
  assert.deepEqual(await waitsFor(thin.no), ['layla'])
  assert.equal((await find('aisha', thin.no, 'sent'))!.waitingFor, 'Owner')
  assert.deepEqual(await waitsFor(good.no), ['layla', 'arjun', 'omar'])
  const d = await ok(get(`/api/approvals/tasks/estimate/${good.id}`, 'omar'))
  assert.equal(d.lines[0].description, 'Lighting points')
  await ok(send(`/api/estimates/${good.id}/approve`, {}, 'omar'))
  assert.equal((await find('omar', good.no, 'done'))!.status, 'approved')
})

test('site muster: whoever may sign it off sees it with its crew', async () => {
  const pr = await ok(send('/api/projects', { name: 'Marina fit-out', customerId: 'c1', branchId: 'BR-DXB', start: T, end: plus(60), billing: 'fixed', contractValue: '50000', budgetHours: 100, budgetCost: '20000' }, 'layla'))
  const s = await ok(send('/api/musters', { projectId: pr.id, date: T }, 'mariam'))
  if (!s.workers) await ok(send(`/api/musters/${s.id}/workers`, { empId: 'e3' }, 'mariam'))
  assert.deepEqual(await waitsFor(s.no), [])
  await ok(send(`/api/musters/${s.id}/submit`, {}, 'mariam'))
  assert.deepEqual(await waitsFor(s.no), ['layla', 'arjun'])
  assert.deepEqual((await find('arjun', s.no))!.actions, ['approve']) // a muster is not rejected; it is reopened on its own screen
  assert.equal((await ok(get(`/api/approvals/tasks/muster/${s.id}`, 'arjun'))).lines.length, 1)
})

test('Workflow Studio documents sit in the same list; sent back they come to Returned to me until sent again; the older list is unchanged', async () => {
  await ok(get('/api/process/setup', 'layla'))
  await ok(send('/api/process/templates/pt-sales/draft', { definition: { approvals: [{ id: 'r1', name: 'Every order', gate: 'sales_order.confirm', active: true, conditions: {}, levels: [{ roles: ['finance'] }] }] } }, 'layla', 'PUT'))
  await ok(send('/api/process/templates/pt-sales/publish', { note: 'test' }, 'layla'))
  const o = await ok(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }] }, 'aisha'))
  const n0 = (await box('arjun')).counts.mine
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, 'aisha'))
  const a = await box('arjun'), r = a.rows.find(x => x.docNo === o.docNo)!
  assert.equal(a.counts.mine, n0 + 1); assert.equal(a.counts.mine, a.rows.length)
  assert.deepEqual([r.source, r.rule, r.actions], ['workflow', 'Every order', ['approve', 'reject', 'send_back', ...(r.actions.includes('reassign') ? ['reassign'] : [])]])
  assert.ok(((await get('/api/approvals?scope=mine', 'arjun')).json() as Row[]).every(x => x.docType !== 'material_request'))
  await ok(send(`/api/approvals/${r.id}/send-back`, { reason: 'Check the price' }, 'arjun'))
  const back = await box('aisha', 'returned')
  assert.equal(back.counts.returned, 1); assert.equal(back.rows[0]!.docNo, o.docNo); assert.equal(back.rows[0]!.status, 'sent_back'); assert.match(back.rows[0]!.message, /Check the price/)
  assert.equal((await box('arjun', 'returned')).counts.returned, 0)
  assert.equal((await find('arjun', o.docNo, 'done'))!.status, 'sent_back')
  // sent again: it waits once more and is no longer returned
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, 'aisha'))
  assert.equal((await box('aisha', 'returned')).counts.returned, 0)
  const again = (await find('arjun', o.docNo))!
  await ok(send(`/api/approvals/${again.id}/reject`, { reason: 'Customer cancelled' }, 'arjun'))
  assert.equal((await box('aisha', 'returned')).counts.returned, 1)
  await ok(send(`/api/sales-orders/${o.id}/cancel`, { reason: 'Customer cancelled' }, 'aisha'))
  assert.equal((await box('aisha', 'returned')).counts.returned, 0) // nothing left to do on a cancelled order
})

test('a role with rights on one screen only sees that screen’s requests and nothing of the others', async () => {
  await owner.query(`INSERT INTO role (company_id, id, name, description, perms) VALUES ('marwa','trf_clerk','Transfers clerk','', $1)`, [JSON.stringify({ reports: ['view'], 'inventory:transfers': ['view', 'create', 'post'] })])
  const u = await ok(send('/api/users', { email: 'rana@marwacoast.example', name: 'Rana Aziz', roleId: 'trf_clerk', branches: ['BR-SHJ'], password: PW }, 'layla'))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [u.id])
  C.rana = await login(app, 'rana@marwacoast.example')
  const d = await ok(send('/api/transfers/request', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'More', lines: [{ sku: 'MCB-32', qty: 5 }] }, 'hamad'))
  await ok(send(`/api/transfers/${d.id}/submit-request`, {}, 'hamad'))
  assert.ok(await find('rana', d.docNo))
  assert.ok((await box('rana', 'all')).rows.every(r => r.docType === 'transfer_request' || r.source === 'workflow'))
  // a role that may only look at transfers cannot decide one
  await owner.query(`UPDATE role SET perms=$1 WHERE company_id='marwa' AND id='trf_clerk'`, [JSON.stringify({ reports: ['view'], 'inventory:transfers': ['view'], 'procurement:orders': ['view', 'create'] })])
  assert.equal((await box('rana')).rows.length, 0)
  assert.ok((await box('rana', 'all')).rows.every(r => r.docType !== 'material_request'))
})
