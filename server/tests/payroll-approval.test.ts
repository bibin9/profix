/* Workflow Studio, Phase 3 step 2: payroll under the approval rules. HR prepares the month as before; where a rule holds it, HR sends
 * it for approval, and only then may Finance approve it. Nobody without every branch approves it, and an approver without the HR
 * screens sees the totals, never what one person earns.
 * Layla (Owner), Arjun and Nadia (Finance), Mariam (HR), Zayd (Sales, every branch), Omar (Branch Manager, Dubai), Yousuf (Warehouse, Sharjah). */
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
const month = today().slice(0, 7)
const run = (who: string, id: string) => ok(req('GET', `/payroll/${id}`, who))
const prepare = (who = 'mariam') => ok(req('POST', '/payroll', who, { month }))
const discard = (id: string) => ok(req('POST', `/payroll/${id}/discard`, 'mariam'))
const send = (who: string, id: string) => req('POST', '/approvals', who, { docType: 'payroll', docId: id })
const decide = (who: string, requestId: string, what = 'approve', body: object = {}) => req('POST', `/approvals/${requestId}/${what}`, who, body)
const box = async (who: string, b = 'mine') => ((await ok(req('GET', `/approvals/tasks?box=${b}`, who))).rows as R[]).filter(r => r.docType === 'payroll')
const told = async (who: string) => (await ok(req('GET', '/notifications', who))).rows as R[]
const rule = (levels: object[], extra: object = {}) => ({ id: 'r-pay', name: 'Payroll check', gate: 'payroll.submit', conditions: {}, levels, ...extra })
const draft = (approvals: object[]) => req('PUT', '/process/templates/pt-books/draft', 'layla', { definition: { approvals } })
const publish = async (approvals: object[]) => { await ok(draft(approvals)); await ok(req('POST', '/process/templates/pt-books/publish', 'layla', { note: 'test' })) }
const journals = async (id: string) => (await one('SELECT count(*)::int AS n FROM journal WHERE source_id=$1', [id])).n as number
const user = (u: string) => ({ name: '', need: 'any', users: [ids[u]] })

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['nadia', 'Nadia Aziz', 'finance', 'all'], ['zayd', 'Zayd Khan', 'sales', 'all']] as const) {
    const r = await ok(req('POST', '/users', 'layla', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id]); C[u] = await login(app, `${u}@marwacoast.example`)
  }
  for (const u of (await req('GET', '/users', 'layla')).json() as R[]) ids[String(u.email).split('@')[0]!] = u.id
  const base = { nationality: 'Indian', designation: 'Executive', department: 'Site', joinDate: day(-400), housing: '1000', transport: '500', visaExpiry: day(500), eidNo: '784-1991-1234567-1', eidExpiry: day(500), passportNo: 'P1234567', passportExpiry: day(900), laborCardNo: '10000000000123', payMethod: 'cash' }
  for (const [k, name, branchId, basic] of [['ravi', 'Ravi Menon', 'BR-DXB', '4000'], ['sara', 'Sara Nasser', 'BR-SHJ', '6000']] as const) emp[k] = (await ok(req('POST', '/employees', 'mariam', { ...base, name, branchId, basic }))).id
})
test('the setup is there', async () => { await ok(req('GET', '/process/setup', 'layla')) })
after(async () => teardown?.())

test('no rule: HR prepares, Finance approves, as before; no request is made', async () => {
  const r = await prepare()
  assert.deepEqual([r.status, r.actions, r.approval, r.approvalActions], ['Draft', ['recalc', 'discard'], undefined, undefined])
  assert.deepEqual((await run('arjun', r.id)).actions, ['approve']); assert.equal((await box('arjun')).length, 1)
  await no(send('mariam', r.id), 409, /does not need approval/)
  await discard(r.id)
  assert.equal((await one('SELECT count(*)::int AS n FROM approval_request')).n, 0)
})

test('what a payroll rule may not hold: a branch, a branch manager, approving many at once', async () => {
  await no(draft([rule([user('layla')], { conditions: { branchIds: ['BR-DXB'] } })]), 400, /covers every branch/)
  await no(draft([rule([user('layla')], { when: { join: 'all', items: [{ field: 'branch', op: 'in', values: ['BR-DXB'] }] } })]), 400, /cannot be used/)
  await no(draft([rule([{ name: '', need: 'any', positions: ['branch_manager'] }])]), 400, /no branch manager/)
  await no(draft([rule([user('layla')], { bulk: true })]), 400, /one by one/)
})

test('a rule: Finance cannot approve before it is sent and approved; the approver without HR screens sees totals only', async () => {
  await publish([rule([user('zayd')])])
  const r = await prepare()
  assert.deepEqual([r.actions, r.approval.status, r.approvalActions], [['recalc', 'discard'], 'required', ['submit_approval']])
  // not sent yet: Finance has no button, no task, and is refused
  const f = await run('arjun', r.id); assert.deepEqual([f.actions, f.approvalActions], [[], []]); assert.equal((await box('arjun')).length, 0)
  await no(req('POST', `/payroll/${r.id}/approve`, 'arjun'), 409, /Zayd Khan/); assert.equal(await journals(r.id), 0)
  await no(send('arjun', r.id), 403); await no(send('yousuf', r.id), 404); await no(send('omar', r.id), 404)
  await ok(send('mariam', r.id)); await no(send('mariam', r.id), 409)
  assert.deepEqual((await run('mariam', r.id)).approvalActions, ['withdraw'])
  const [t] = await box('zayd'); assert.equal((await box('zayd')).length, 1)
  assert.deepEqual([t!.source, t!.docNo, t!.branchName, t!.actions, Number(t!.amount)], ['workflow', r.docNo, 'All branches', ['approve', 'reject', 'send_back'], Number(r.totals.net)])
  await no(req('GET', `/payroll/${r.id}`, 'zayd'), 403)
  const d = await ok(req('GET', `/approvals/tasks/payroll/${r.id}`, 'zayd'))
  assert.equal(d.facts.find((x: R) => x.label === 'Net to pay').value, r.totals.net); assert.deepEqual([d.lines, d.cols], [[], []])
  assert.ok(!JSON.stringify(d).includes('Ravi')); assert.ok((await ok(req('GET', `/approvals/tasks/payroll/${r.id}`, 'arjun'))).lines.length >= 2)
  for (const w of ['omar', 'yousuf']) { await no(req('GET', `/approvals/tasks/payroll/${r.id}`, w), 404); assert.equal((await box(w, 'all')).length, 0) }
  // what it is worth is not written in a message
  const m = (await told('zayd')).find(x => String(x.title).includes(r.docNo))!; assert.ok(m && !/AED|\d,\d{3}/.test(`${m.title} ${m.body}`), m.body)
  await no(req('POST', `/payroll/${r.id}/approve`, 'nadia'), 409); await no(decide('arjun', t!.id), 403)
  const a = await ok(decide('zayd', t!.id)); assert.match(a.next, /now waits for Finance to approve it/); assert.equal(await journals(r.id), 0)
  const g = await run('arjun', r.id); assert.deepEqual([g.actions, g.approval.status, g.approvalActions], [['approve'], 'approved', []])
  assert.equal((await box('arjun'))[0]!.source, 'module')
  assert.equal((await ok(req('POST', `/payroll/${r.id}/approve`, 'arjun'))).status, 'Approved'); assert.equal(await journals(r.id), 1)
  await no(req('POST', `/payroll/${r.id}/approve`, 'arjun'), 409)
  assert.equal((await ok(req('POST', `/payroll/${r.id}/pay`, 'arjun', { bankAccount: '1110' }))).status, 'Paid')
  await owner.query('DELETE FROM payroll_line WHERE run_id=$1', [r.id]); await owner.query('DELETE FROM payroll_run WHERE id=$1', [r.id])
})

test('Finance as the approver gives both approvals in one press; withdrawn, sent back, changed figures', async () => {
  await publish([rule([user('arjun')])])
  const r = await prepare(); await ok(send('mariam', r.id))
  let [t] = await box('arjun'); assert.equal((await box('arjun')).length, 1); assert.equal(t!.source, 'workflow')
  await no(decide('arjun', t!.id, 'send-back'), 400)
  await ok(decide('arjun', t!.id, 'send-back', { reason: 'Check the overtime' }))
  assert.equal((await box('mariam', 'returned')).length, 1); assert.deepEqual((await run('mariam', r.id)).approvalActions, ['submit_approval'])
  await no(req('POST', `/payroll/${r.id}/approve`, 'nadia'), 409)
  await ok(send('mariam', r.id)); [t] = await box('arjun'); await ok(decide('mariam', t!.id, 'withdraw')); assert.equal((await box('arjun')).length, 0)
  // the same figures again keep the request; other figures end it
  await ok(send('mariam', r.id)); await ok(req('POST', `/payroll/${r.id}/recalc`, 'mariam')); assert.equal((await box('arjun')).length, 1)
  await owner.query('UPDATE employee SET basic=4500 WHERE id=$1', [emp.ravi])
  ;[t] = await box('arjun')
  // approved, but attendance or pay moved since: nothing is booked, and the approver is told why
  const a = await ok(decide('arjun', t!.id)); assert.match(a.next, /waits for Finance.*Recalculate it/); assert.equal(await journals(r.id), 0)
  const c = await ok(req('POST', `/payroll/${r.id}/recalc`, 'mariam')); assert.equal(c.approval.status, 'required'); await no(req('POST', `/payroll/${r.id}/approve`, 'arjun'), 409)
  await ok(send('mariam', r.id)); [t] = await box('arjun')
  assert.match((await ok(decide('arjun', t!.id))).next, /now fully approved/); assert.equal(await journals(r.id), 1); assert.equal((await run('arjun', r.id)).status, 'Approved')
  await owner.query('DELETE FROM payroll_line WHERE run_id=$1', [r.id]); await owner.query('DELETE FROM payroll_run WHERE id=$1', [r.id])
})

test('an amount in the rule, and an approver without every branch: it goes to the Owner', async () => {
  await publish([rule([{ name: '', need: 'any', roles: ['branch_manager'] }], { conditions: { amountFrom: 1000000 } })])
  let r = await prepare(); assert.equal(r.approval, undefined); assert.deepEqual((await run('arjun', r.id)).actions, ['approve']); await discard(r.id)
  await publish([rule([{ name: '', need: 'any', roles: ['branch_manager'] }], { conditions: { amountFrom: 1000 } })])
  r = await prepare(); assert.match(r.approval.message, /value is above AED 1,000/); assert.ok(!r.approval.message.includes(String(Math.trunc(Number(r.totals.net))).slice(-3)), r.approval.message); await ok(send('mariam', r.id))
  assert.equal((await box('omar')).length, 0); assert.equal((await box('layla')).length, 1)
  // the same in a grouped condition
  await discard(r.id); await publish([rule([user('layla')], { when: { join: 'any', items: [{ field: 'amount', op: 'gt', value: 1000 }, { field: 'makerRole', op: 'in', values: ['hr'] }] } })])
  r = await prepare(); assert.ok(!/total AED/.test(r.approval.message), r.approval.message); await ok(send('mariam', r.id))
  // discarding it takes the request away
  await discard(r.id); assert.equal((await box('layla')).length, 0)
  // the test panel names the same people, whichever branch is chosen
  const s = await ok(req('POST', '/process/simulate', 'layla', { flow: 'books', amount: 5000, branchId: 'BR-DXB' }))
  assert.equal(s.gates.find((g: R) => g.step === 'payroll').needsApproval, true)
  await ok(req('GET', '/process/times?flow=books', 'layla'))
})
