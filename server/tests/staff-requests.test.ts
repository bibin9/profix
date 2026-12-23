/* Workflow Studio, Phase 3 step 2: expense claims, leave requests and purchase requests under the approval rules. Without a
 * rule each works exactly as before. With one, it waits for the rule's approvals first and then goes on by itself to the approval
 * its module always asked for: Finance, HR or the buyers.
 * Layla (Owner), Arjun (Finance), Mariam and Huda (HR), Yousuf (Warehouse, Sharjah), Omar (Branch Manager, Dubai), Sara (Sales, Sharjah). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { setup, login, PW } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}, ids: Record<string, string> = {}, emp: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const req = (method: Method, url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re); return x.json() as R }
const one = async (sql: string, args: unknown[] = []) => (await owner.query<R>(sql, args)).rows[0] as R
const day = (n: number) => new Date(Date.parse(today()) + n * 86400000).toISOString().slice(0, 10)
/** The first Monday at least n days away, so that dates never fall on a weekend. */
const monday = (n: number, plus = 0) => { let d = n; while (new Date(day(d)).getUTCDay() !== 1) d++; return day(d + plus) }
const save = async (who: string, docType: 'expense_claim' | 'leave', payload: object) => (await ok(req('POST', '/posting-drafts', who, { docType, path: docType === 'leave' ? '/leaves' : '/expense-claims', payload, form: { typed: 1 }, summary: { party: 'x' } }))).draft as R
const submit = (who: string, id: string) => ok(req('POST', `/posting-drafts/${id}/submit`, who, {}))
const see = (who: string, id: string) => ok(req('GET', `/posting-drafts/${id}`, who))
const decide = (who: string, requestId: string, what = 'approve', body: object = {}) => req('POST', `/approvals/${requestId}/${what}`, who, body)
const claimOf = (e: string, amount: string, description = 'Taxi to site') => ({ empId: emp[e], lines: [{ account: '6200', description, amount, withVat: false }] })
const leaveOf = (e: string, from: string, to: string, type = 'Annual', note = '') => ({ empId: emp[e], type, from, to, note })
const mrOf = (qty: number, extra: object = {}) => ({ wh: 'WH-SHJ', neededBy: day(9), purpose: 'Site stock', lines: [{ sku: 'MCB-32', qty }], draft: true, ...extra })
const mr = async (id: string, who = 'layla') => ((await ok(req('GET', '/material-requests', who))).rows as R[]).find(x => x.id === id)!
const told = async (who: string) => (await ok(req('GET', '/notifications', who))).rows as R[]

let live: Record<string, object[]> = {}
async function rules(byFlow: Record<string, object[]>) {
  for (const f of ['purchase', 'books']) {
    if (!live[f]?.length && !byFlow[f]?.length) continue
    await ok(req('PUT', `/process/templates/pt-${f}/draft`, 'layla', { definition: { approvals: byFlow[f] ?? [] } }))
    await ok(req('POST', `/process/templates/pt-${f}/publish`, 'layla', { note: 'test' }))
  }
  live = byFlow
}
const rule = (gate: string, levels: object[], extra: object = {}) => ({ id: `r-${gate.split('.')[0]}`, name: `Check ${gate}`, gate, conditions: {}, levels, ...extra })
const when = (...items: object[]) => ({ when: { join: 'all', items } })
const CLAIM = 'expense_claim.submit', LEAVE = 'leave.submit', MR = 'material_request.submit'

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']], ['huda', 'Huda Saleh', 'hr', 'all'], ['nadia', 'Nadia Aziz', 'finance', 'all']] as const) {
    const r = await ok(req('POST', '/users', 'layla', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
    C[u] = await login(app, `${u}@marwacoast.example`)
  }
  for (const u of (await req('GET', '/users', 'layla')).json() as R[]) ids[String(u.email).split('@')[0]!] = u.id
  const base = { nationality: 'Indian', designation: 'Executive', joinDate: day(-400), basic: '4000', housing: '1000', transport: '500', visaExpiry: day(500), eidNo: '784-1991-1234567-1', eidExpiry: day(500), passportNo: 'P1234567', passportExpiry: day(900), laborCardNo: '10000000000123', payMethod: 'cash', leaveBalance: 10 }
  // Sara signs in and works in Sales, Sharjah; Ravi does not sign in and is on the Dubai site team; Omar and Huda are staff too
  for (const [k, name, department, branchId, user] of [['sara', 'Sara Nasser', 'Sales', 'BR-SHJ', 'sara'], ['ravi', 'Ravi Menon', 'Site', 'BR-DXB', null], ['omar', 'Omar Farouk', 'Site', 'BR-DXB', 'omar'], ['huda', 'Huda Saleh', 'Office', 'BR-DXB', 'huda']] as const)
    emp[k] = (await ok(req('POST', '/employees', 'mariam', { ...base, name, department, branchId, ...(user ? { userId: ids[user] } : {}) }))).id
  await owner.query(`UPDATE app_user SET manager_user_id=$1 WHERE id=$2`, [ids.yousuf, ids.sara])
  await owner.query(`UPDATE branch SET manager_user_id=$1 WHERE id='BR-DXB'`, [ids.omar])
})
after(async () => teardown?.())

test('no rule published: a claim, a leave request and a purchase request work as they always did, and no request is made', async () => {
  const c = await save('mariam', 'expense_claim', claimOf('ravi', '85')); const cs = await submit('mariam', c.id)
  assert.equal(cs.submitted, true); assert.match(cs.docNo, /^EXC-/); assert.equal(cs.result.status, 'Submitted')
  const l = await save('mariam', 'leave', leaveOf('ravi', monday(20), monday(20, 1))); const ls = await submit('mariam', l.id)
  assert.equal(ls.result.status, 'Requested')
  await ok(req('POST', `/leaves/${ls.docId}/cancel`, 'mariam')).catch(() => {}) // still with HR: it cannot be cancelled yet
  await ok(req('POST', `/leaves/${ls.docId}/reject`, 'mariam', { note: 'not now' }))
  const m = await ok(req('POST', '/material-requests', 'yousuf', mrOf(5)))
  assert.deepEqual([m.status, m.actions, m.approval], ['Draft', ['edit', 'submit'], undefined])
  assert.equal((await ok(req('POST', `/material-requests/${m.id}/submit`, 'yousuf'))).status, 'Awaiting approval')
  assert.equal((await ok(req('POST', '/material-requests', 'yousuf', mrOf(5, { draft: false })))).status, 'Awaiting approval')
  assert.equal((await one('SELECT count(*)::int AS n FROM approval_request')).n, 0)
})

test('what a rule may ask: leave has no amount; days, type and the employee’s department are offered only where they mean something', async () => {
  const f = Object.fromEntries((await ok(req('GET', '/process/setup', 'layla'))).catalog.fields.map((x: R) => [x.id, x.docs])) as Record<string, string[]>
  assert.ok(!f.amount!.includes('leave')); assert.ok(f.amount!.includes('expense_claim')); assert.ok(f.amount!.includes('material_request'))
  assert.deepEqual([f.leaveDays, f.leaveType, f.empDepartment], [['leave'], ['leave'], ['expense_claim', 'leave']])
  assert.ok(f.warehouse!.includes('material_request')); assert.ok(!f.party!.includes('expense_claim'))
  const put = (approvals: object[]) => req('PUT', '/process/templates/pt-books/draft', 'layla', { definition: { approvals } })
  await no(put([rule(LEAVE, [{ roles: ['owner'] }], { conditions: { amountFrom: 100 } })]), 400, /has no amount/)
  await no(put([rule(LEAVE, [{ roles: ['owner'] }], when({ field: 'amount', op: 'gt', value: 100 }))]), 400)
  await no(put([rule(CLAIM, [{ roles: ['owner'] }], when({ field: 'leaveDays', op: 'gt', value: 3 }))]), 400)
})

test('an expense claim above the limit waits for the employee’s own manager, then goes to Finance by itself', async () => {
  await rules({ books: [rule(CLAIM, [{ positions: ['reporting_manager'] }], { conditions: { amountFrom: 500 } })] })
  // up to the limit: straight to Finance
  assert.equal((await submit('mariam', (await save('mariam', 'expense_claim', claimOf('sara', '500'))).id)).submitted, true)
  const d = await save('mariam', 'expense_claim', claimOf('sara', '750')), s = await submit('mariam', d.id)
  assert.equal(s.submitted, false); assert.match(s.waiting, /Reporting manager \(Yousuf/); assert.match(s.waiting, /AED 750/)
  assert.equal((await one(`SELECT count(*)::int AS n FROM expense_claim WHERE total=750`)).n, 0) // nothing is made while it waits
  const rq = s.draft.approval.requestId as string
  await no(req('POST', '/expense-claims', 'mariam', claimOf('sara', '750')), 409, /approval/i) // no way round it
  // not HR who typed it, not Finance, not Sara herself: only her manager
  for (const who of ['mariam', 'arjun', 'huda']) await no(decide(who, rq), 403)
  await no(decide('sara', rq), 403, /own request/)
  const t = (await ok(req('GET', '/approvals/tasks', 'yousuf'))).rows as R[]
  assert.deepEqual(t.filter(x => x.docId === d.id).map(x => [x.source, x.party]), [['workflow', 'Sara Nasser']])
  const r = await ok(decide('yousuf', rq))
  assert.equal(r.status, 'approved'); assert.match(r.next, /Expense claim EXC-\S+ now waits for Finance/)
  const c = await one(`SELECT id, status, created_by, doc_no FROM expense_claim WHERE total=750`)
  assert.deepEqual([c.status, c.created_by], ['Submitted', ids.mariam])
  assert.deepEqual(await one(`SELECT status, submitted_doc_no AS no FROM posting_draft WHERE id=$1`, [d.id]), { status: 'submitted', no: c.doc_no })
  assert.equal((await one(`SELECT count(*)::int AS n FROM journal WHERE source_id=$1`, [c.id])).n, 0) // Finance has not approved it yet
  assert.ok((await told('mariam')).some(n => n.event === 'approval.approved' && /now waits for Finance/.test(n.body)))
  await no(req('POST', `/posting-drafts/${d.id}/submit`, 'mariam', {}), 409, /already submitted/)
  assert.equal((await ok(req('POST', `/expense-claims/${c.id}/approve`, 'arjun'))).status, 'Approved')
})

test('an approver who may also give the module’s approval gives both in one press, and it posts once', async () => {
  await rules({ books: [rule(CLAIM, [{ roles: ['finance'] }])] })
  const d = await save('mariam', 'expense_claim', claimOf('ravi', '321')), s = await submit('mariam', d.id)
  const r = await ok(decide('arjun', s.draft.approval.requestId))
  assert.match(r.next, /now fully approved/)
  const c = await one(`SELECT id, status, decided_by FROM expense_claim WHERE total=321`)
  assert.deepEqual([c.status, c.decided_by], ['Approved', ids.arjun])
  assert.equal((await one(`SELECT count(*)::int AS n FROM journal WHERE source_id=$1`, [c.id])).n, 1)
  await no(decide('arjun', s.draft.approval.requestId), 409)
})

test('no manager set: the head of the employee’s department, then the branch manager; never the employee themselves', async () => {
  await rules({ books: [rule(LEAVE, [{ positions: ['reporting_manager'] }])] })
  // Ravi has no user: his branch manager is Omar
  const a = await submit('mariam', (await save('mariam', 'leave', leaveOf('ravi', monday(30), monday(30, 2)))).id)
  assert.match(a.waiting, /Reporting manager \(Omar/)
  await ok(decide('omar', a.draft.approval.requestId, 'send-back', { reason: 'Other dates please' }))
  // a head of department is set: the head comes first
  await owner.query(`INSERT INTO department_head (company_id, department, user_id) SELECT company_id, 'site', id FROM app_user WHERE id=$1`, [ids.aisha])
  assert.match((await submit('mariam', a.draft.id)).waiting, /Reporting manager \(Aisha/)
  await owner.query('DELETE FROM department_head')
  // Omar's own leave: he manages his branch, so it goes to the Owner and he cannot approve it, not even for someone who is away
  const o = await submit('mariam', (await save('mariam', 'leave', leaveOf('omar', monday(30), monday(30, 2)))).id)
  assert.match(o.waiting, /not set: the Owner decides/)
  await no(decide('omar', o.draft.approval.requestId), 403, /own request/)
  await no(req('POST', `/approvals/${o.draft.approval.requestId}/reassign`, 'layla', { userId: ids.omar, reason: 'try' }), 400, /asked for this/)
  // the Owner may also give HR's approval: approved in one press and taken off the balance once
  assert.match((await ok(decide('layla', o.draft.approval.requestId))).next, /fully approved/)
  assert.equal(Number((await one('SELECT leave_balance AS b FROM employee WHERE id=$1', [emp.omar])).b), 7)
})

test('leave by its length, its type and the employee’s department; HR can approve many together only where the rule allows it', async () => {
  await rules({ books: [rule(LEAVE, [{ roles: ['branch_manager'] }], { ...when({ field: 'leaveDays', op: 'gt', value: 3 }, { field: 'leaveType', op: 'in', values: ['Annual', 'Unpaid'] }, { field: 'empDepartment', op: 'in', values: ['Site'] }), bulk: true })] })
  const go = async (e: string, from: string, to: string, type?: string, note?: string) => submit('huda', (await save('huda', 'leave', leaveOf(e, from, to, type, note))).id)
  assert.equal((await go('ravi', monday(40), monday(40, 2))).submitted, true) // three days
  assert.equal((await go('ravi', monday(48), monday(48, 4), 'Sick', 'Certificate 12')).submitted, true)
  assert.equal((await go('huda', monday(48), monday(48, 4))).submitted, true) // the office, not the site
  // Friday to Wednesday over a weekend is four working days
  const w = await go('ravi', monday(56, 4), monday(56, 9)); assert.equal(w.submitted, false); assert.match(w.waiting, /working days of leave 4 days is above 3 days/)
  assert.match(w.waiting, /type of leave Annual/); assert.doesNotMatch(w.waiting, /AED/)
  const row = ((await ok(req('GET', '/approvals/tasks', 'omar'))).rows as R[]).find(x => x.docId === w.draft.id)!
  assert.deepEqual([row.amount, row.bulk], [null, true])
  const many = await ok(req('POST', '/approvals/approve-many', 'omar', { ids: [w.draft.approval.requestId] }))
  assert.equal(many.approved, 1)
  assert.equal((await one(`SELECT status FROM leave_request WHERE from_date=$1`, [monday(56, 4)])).status, 'Requested') // HR still decides
})

test('what changed in the meantime stops it: the reason is told, nothing is made, and it can be submitted again', async () => {
  await rules({ books: [rule(LEAVE, [{ roles: ['branch_manager'] }])] })
  const s = await submit('huda', (await save('huda', 'leave', leaveOf('ravi', monday(70), monday(70, 1)))).id)
  // the same days are booked by another way while it waits
  await owner.query(`INSERT INTO leave_request (company_id, id, doc_no, emp_id, type, from_date, to_date, days, status) VALUES ('marwa','x1','LV-X1',$1,'Annual',$2,$2,1,'Approved')`, [emp.ravi, monday(70)])
  const r = await ok(decide('omar', s.draft.approval.requestId))
  assert.equal(r.status, 'approved'); assert.match(r.next, /could not go on by itself: Ravi Menon already has leave LV-X1/)
  const d = await see('huda', s.draft.id)
  assert.deepEqual([d.status, d.approval.status, d.actions.includes('submit')], ['draft', 'approved', true]); assert.match(d.lastError, /LV-X1/)
  await owner.query(`DELETE FROM leave_request WHERE id='x1'`)
  assert.equal((await submit('huda', s.draft.id)).submitted, true) // approved already: it is not sent a second time
  // the sender has left the company
  const t = await submit('huda', (await save('huda', 'leave', leaveOf('ravi', monday(80), monday(80, 1)))).id)
  await owner.query('UPDATE app_user SET active=false WHERE id=$1', [ids.huda])
  assert.match((await ok(decide('omar', t.draft.approval.requestId))).next, /can no longer sign in/)
  await owner.query('UPDATE app_user SET active=true WHERE id=$1', [ids.huda])
})

test('a refused leave is not made; changed and sent again, it is; a deleted draft takes its request with it', async () => {
  const s = await submit('huda', (await save('huda', 'leave', leaveOf('ravi', monday(90), monday(90, 4)))).id)
  await no(decide('omar', s.draft.approval.requestId, 'reject'), 400)
  await ok(decide('omar', s.draft.approval.requestId, 'reject', { reason: 'Too busy' }))
  assert.equal((await one(`SELECT count(*)::int AS n FROM leave_request WHERE from_date=$1`, [monday(90)])).n, 0)
  const again = await submit('huda', s.draft.id)
  await no(req('DELETE', `/posting-drafts/${s.draft.id}`, 'huda'), 409)
  await ok(req('POST', `/approvals/${again.draft.approval.requestId}/withdraw`, 'huda'))
  await ok(req('DELETE', `/posting-drafts/${s.draft.id}`, 'huda'))
})

test('a purchase request above a value: Submit sends it for approval, its value is not told to a role that sees no cost, then the buyers get it', async () => {
  await rules({ purchase: [rule(MR, [{ roles: ['branch_manager'] }], { conditions: { amountFrom: 100 } })] })
  await owner.query(`UPDATE branch SET manager_user_id=NULL`)
  await owner.query(`INSERT INTO user_branch (company_id, user_id, branch_id) SELECT company_id, id, 'BR-SHJ' FROM app_user WHERE id=$1`, [ids.omar])
  const small = await ok(req('POST', '/material-requests', 'yousuf', mrOf(1)))
  assert.equal((await ok(req('POST', `/material-requests/${small.id}/submit`, 'yousuf'))).status, 'Awaiting approval')
  const m = await ok(req('POST', '/material-requests', 'yousuf', mrOf(900)))
  assert.deepEqual([m.actions, m.approval.status], [['edit', 'submit'], 'required']); assert.match(m.approval.message, /value is above/); assert.doesNotMatch(m.approval.message, /AED [\d,.]+ is/)
  const s = await ok(req('POST', `/material-requests/${m.id}/submit`, 'yousuf'))
  assert.deepEqual([s.status, s.approval.status], ['Draft', 'pending']); assert.ok(!s.actions.includes('submit')); assert.ok(s.actions.includes('withdraw'))
  await no(req('POST', `/material-requests/${m.id}/submit`, 'yousuf'), 409)
  await no(req('POST', `/material-requests/${m.id}/approve`, 'arjun'), 409) // the buyers' own approval does not go round the rule
  await no(decide('yousuf', s.approval.requestId), 403); await no(decide('arjun', s.approval.requestId), 403)
  assert.ok((await told('omar')).every(n => !/AED [\d,.]+ is/.test(n.body)))
  // the one request by itself: for whoever lists requests and whoever decides it, in its branch only
  assert.equal((await ok(req('GET', `/approvals/purchase-requests/${m.id}`, 'yousuf'))).approval.status, 'pending')
  assert.ok((await ok(req('GET', `/approvals/purchase-requests/${m.id}`, 'omar'))).actions.includes('approve'))
  await no(req('GET', `/approvals/purchase-requests/${m.id}`, 'aisha'), 404); await no(req('GET', `/approvals/purchase-requests/${m.id}`, 'huda'), 403)
  const r = await ok(decide('omar', s.approval.requestId))
  const after = await mr(m.id)
  if (/fully approved/.test(r.next)) assert.equal(after.status, 'Approved'); else { assert.match(r.next, /now waits for the buyers/); assert.equal(after.status, 'Awaiting approval') }
  assert.equal(after.requestedBy, ids.yousuf)
})

test('a purchase request changed while it waits must be sent again, and one made without a draft is held too', async () => {
  const m = await ok(req('POST', '/material-requests', 'yousuf', mrOf(800))), s = await ok(req('POST', `/material-requests/${m.id}/submit`, 'yousuf'))
  const e = await ok(req('PUT', `/material-requests/${m.id}`, 'yousuf', { ...mrOf(801), draft: undefined, version: s.version }))
  assert.equal(e.approval.status, 'required'); await no(decide('omar', s.approval.requestId), 409)
  // changed to a small one: nothing to approve any more
  const f = await ok(req('PUT', `/material-requests/${m.id}`, 'yousuf', { ...mrOf(1), draft: undefined, version: e.version }))
  assert.equal(f.approval, undefined); assert.equal((await ok(req('POST', `/material-requests/${m.id}/submit`, 'yousuf'))).status, 'Awaiting approval')
  const direct = await ok(req('POST', '/material-requests', 'yousuf', mrOf(700, { draft: false })))
  assert.deepEqual([direct.status, direct.approval.status], ['Draft', 'pending'])
  // the date has passed when it is approved: told, and nothing moves
  await owner.query(`UPDATE material_request SET needed_by=$2 WHERE id=$1`, [direct.id, day(-1)])
  assert.match((await ok(decide('omar', direct.approval.requestId))).next, /needed-by date has passed/)
  assert.deepEqual([(await mr(direct.id)).status, (await mr(direct.id)).approval.status], ['Draft', 'approved'])
})

test('the draft step switched off: saving a purchase request sends it for approval at once', async () => {
  await ok(req('PUT', '/process/templates/pt-purchase/draft', 'layla', { definition: { approvals: [rule(MR, [{ roles: ['branch_manager'] }])], rules: { draft: { material_request: false } } } }))
  await ok(req('POST', '/process/templates/pt-purchase/publish', 'layla', { note: 'no drafts' }))
  const m = await ok(req('POST', '/material-requests', 'yousuf', mrOf(2)))
  assert.deepEqual([m.status, m.approval.status], ['Draft', 'pending'])
  await rules({})
})

test('Where work waits and the test panel know them', async () => {
  const b = await ok(req('GET', '/process/times?flow=books&days=30', 'layla')) as R
  const by = Object.fromEntries((b.steps as R[]).map(s => [s.id, s]))
  assert.ok(by.expense_claim.count >= 2); assert.ok(by.expense_claim.now.count >= 1); assert.ok(by.expense_paid.now.count >= 1); assert.ok(by.leave.now.count >= 1)
  assert.ok((b.approvals as R[]).some(a => a.doc === 'Leave request' && a.count >= 3))
  assert.ok(((await ok(req('GET', '/process/times?flow=purchase&days=30', 'layla'))).approvals as R[]).some(a => a.doc === 'Purchase request'))
  await rules({ books: [rule(LEAVE, [{ positions: ['reporting_manager'] }], when({ field: 'leaveDays', op: 'gte', value: 5 }))] })
  const sim = async (x: object) => ((await ok(req('POST', '/process/simulate', 'layla', { flow: 'books', branchId: 'BR-DXB', makerId: ids.mariam, ...x }))).gates as R[]).find(g => g.step === 'leave')!
  assert.equal((await sim({ leaveDays: 4 })).needsApproval, false)
  assert.equal((await sim({ leaveDays: 5, empDepartment: 'Site' })).needsApproval, true)
  await rules({})
})
