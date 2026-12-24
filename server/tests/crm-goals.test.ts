import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'

/* CRM stage 2b: targets for people, teams, branches and the company, and commissions on sales or profit, with an amount for each
   new customer and the sales manager agreeing the month before Finance approves it. */
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}, U: Record<string, string> = {}, M = today().slice(0, 7), Y = `${today().slice(0, 4)}-01`
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie: C[who]! } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const refused = async (r: ReturnType<typeof req>, re: RegExp) => { const x = await r; assert.ok(x.statusCode >= 400 && x.statusCode < 500, `${x.statusCode} ${x.body}`); assert.match(x.body, re) }
const goal = (b: object, who = 'layla') => req('POST', '/sales-goals', who, { scope: 'company', metric: 'revenue', period: 'year', starts: Y, amount: '100000', ...b })
const goals = async (who: string) => (await ok(req('GET', '/sales-goals', who))).goals as R[]
let team = ''

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'yousuf', 'aisha', 'arjun', 'mariam']) { C[u] = await login(app, `${u}@marwacoast.example`); U[u] = (await ok(req('GET', '/auth/me', u))).user.id }
  // Omar is a sales manager in Sharjah (no Finance), and leads Aisha's team
  const sales = ((await ok(req('GET', '/roles', 'layla'))) as unknown as R[]).find(r => r.id === 'sales')!
  await ok(req('PUT', '/roles/sales_manager', 'layla', { name: 'Sales Manager', perms: { ...sales.perms, sales: ['view', 'create', 'post'], crm: ['view', 'create', 'post', 'export'] } }))
  await ok(req('POST', '/users', 'layla', { email: 'omar@marwacoast.example', name: 'Omar Farouk', roleId: 'sales_manager', branches: ['BR-SHJ'], password: 'harbour lantern 4821' }))
  C.omar = await login(app, 'omar@marwacoast.example', 'harbour lantern 4821'); await ok(req('POST', '/auth/change-password', 'omar', { current: 'harbour lantern 4821', next: 'quiet tide 7306 anchor' })); U.omar = (await ok(req('GET', '/auth/me', 'omar'))).user.id
  team = (await ok(req('POST', '/crm-setup/teams', 'layla', { name: 'Dubai sales', managerId: U.omar, members: [U.aisha], active: true }))).id ?? (await owner.query(`SELECT id FROM crm_team`)).rows[0].id
})
after(async () => teardown?.())

test('a target is for a person, a team, a branch or the company; what does not fit is refused', async () => {
  await ok(goal({})); await ok(goal({ scope: 'team', scopeId: team, metric: 'collections', period: 'quarter', starts: `${M.slice(0, 4)}-10` }))
  await ok(goal({ scope: 'branch', scopeId: 'BR-DXB', metric: 'profit', period: 'month', starts: M })); await ok(goal({ scope: 'person', scopeId: U.aisha, metric: 'new_customers', amount: 4 }))
  const g = await ok(goal({ scope: 'person', scopeId: U.aisha, metric: 'quantity', sku: 'led-12', amount: '500' })); assert.equal(g.sku, 'LED-12'); assert.equal(g.name, 'Aisha Karim')
  await refused(goal({}), /already a target for the same period/)
  await refused(goal({ scope: 'person', scopeId: U.aisha, period: 'month', starts: M }), /Set targets/)
  await refused(goal({ period: 'quarter', starts: `${M.slice(0, 4)}-02` }), /A quarter starts/); await refused(goal({ starts: `${M.slice(0, 4)}-03` }), /A year starts/)
  await refused(goal({ amount: '0' }), /above zero/); await refused(goal({ metric: 'new_customers', amount: '2.5' }), /whole number/); await refused(goal({ metric: 'quantity', sku: 'NOPE' }), /item from the list/)
  await refused(goal({ scope: 'team', scopeId: 'x' }), /Choose the team/); await refused(goal({ scope: 'branch', scopeId: 'x' }), /Choose the branch/); await refused(goal({ scope: 'person', scopeId: 'x' }), /Choose the salesperson/)
})
test('each person sees the targets of their own branches and teams; only a sales manager sets them', async () => {
  assert.equal((await goals('layla')).length, 5)
  const a = await goals('aisha'); assert.ok(a.some(g => g.scope === 'team') && a.some(g => g.scope === 'branch') && !a.some(g => g.scope === 'company'), 'not the company\'s: she has two of three branches')
  assert.ok(!(await goals('omar')).some(g => g.scope === 'branch'), 'Dubai is not his branch')
  await refused(goal({ period: 'quarter', starts: `${M.slice(0, 4)}-01` }, 'aisha'), /Only a sales manager/)
  await refused(goal({ scope: 'branch', scopeId: 'BR-DXB' }, 'omar'), /not one of your branches/); await refused(goal({ starts: `${Number(M.slice(0, 4)) + 1}-01` }, 'omar'), /every branch/)
  const mine = await ok(goal({ scope: 'branch', scopeId: 'BR-SHJ', amount: '5000' }, 'omar')); assert.equal((await ok(req('PUT', `/sales-goals/${mine.id}`, 'omar', { ...mine, amount: '6000' }))).amount, '6000.00')
  const dxb = (await goals('layla')).find(g => g.scopeId === 'BR-DXB')!; await refused(req('DELETE', `/sales-goals/${dxb.id}`, 'omar'), /not found/i)
  await ok(req('DELETE', `/sales-goals/${mine.id}`, 'omar')); assert.equal((await goals('layla')).length, 5)
  assert.ok((await req('GET', '/sales-goals', 'mariam')).statusCode === 403, 'HR has no sales')
  // a role that keeps its own records only sees its own target, not a colleague's
  const roles = (await ok(req('GET', '/roles', 'layla'))) as unknown as R[], s = roles.find(r => r.id === 'sales')!, put = (crmScope: string) => ok(req('PUT', '/roles/sales', 'layla', { name: s.name, description: s.description ?? '', perms: s.perms, crmScope }))
  await ok(goal({ scope: 'person', scopeId: U.omar, metric: 'collections' })); await put('own')
  const own = await goals('aisha'); assert.ok(own.filter(g => g.scope === 'person').every(g => g.scopeId === U.aisha)); await put('all')
})
let inv: R
test('commission on sales and on profit, and an amount for each new customer', async () => {
  const plan = (b: object) => ok(req('PUT', `/commission-plans/${U.aisha}`, 'arjun', { rate: '10', ...b })), month = async (who = 'arjun') => ok(req('GET', `/commissions?month=${M}`, who)), line = async () => (await month()).lines.find((l: R) => l.userId === U.aisha)
  await plan({}); assert.equal((await line()).basis, 'collections', 'as before unless chosen')
  await plan({ basis: 'revenue' }); const r0 = await line()
  const c = await ok(req('POST', '/customers', 'layla', { name: 'First Time Trading', city: 'Dubai' }))
  inv = await ok(req('POST', '/sales-invoices', 'layla', { salesmanId: U.aisha, customerId: c.id, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: 10 }] }))
  const r1 = await line(); assert.equal(+(Number(r1.collected) - Number(r0.collected)).toFixed(2), Number(inv.subtotal), 'an invoice counts before it is paid'); assert.equal(r1.commission, (Number(r1.collected) / 10).toFixed(2))
  await plan({ basis: 'profit', newCustomer: '150' }); const p = await line()
  const cost = Number((await owner.query('SELECT sum(delivered_value) AS v FROM sales_invoice_line WHERE invoice_id=$1', [inv.id])).rows[0].v); assert.ok(cost > 0)
  assert.equal(Number(p.invoices.find((x: R) => x.invoiceId === inv.id).net), +(Number(inv.subtotal) - cost).toFixed(2)); assert.ok(p.newCustomers >= 1); assert.equal(Number(p.incentive), 150 * p.newCustomers)
  await plan({}); const kept = await line(); assert.equal(kept.basis, 'profit', 'a change of the rate alone keeps the rest'); assert.equal(kept.newCustomers, p.newCustomers)
})
test('the sales manager agrees the month first, when the company asks for it; figures that change have to be agreed again', async () => {
  const get = (who: string) => ok(req('GET', `/commissions?month=${M}`, who))
  assert.ok((await get('arjun')).actions.includes('approve'), 'off: as before'); assert.ok(!(await get('omar')).lines.some((l: R) => l.userId === U.aisha), 'off: a manager sees their own')
  await refused(req('PUT', '/commission-plans', 'aisha', { agreeFirst: true }), /./); await ok(req('PUT', '/commission-plans', 'arjun', { agreeFirst: true }))
  const f = await get('arjun'); assert.ok(!f.actions.includes('approve')); await refused(req('POST', '/commissions/approve', 'arjun', { month: M }), /has to agree this month first/)
  const m = await get('omar'); assert.ok(m.actions.includes('agree') && !m.actions.includes('approve')); assert.ok(m.lines.some((l: R) => l.userId === U.aisha))
  await refused(req('POST', '/commissions/agree', 'aisha', { month: M, total: m.total }), /Only a sales manager/); await refused(req('POST', '/commissions/agree', 'omar', { month: M, total: '1' }), /figures have changed/)
  await ok(req('POST', '/commissions/agree', 'omar', { month: M, total: m.total, note: 'Checked' }))
  const a = await get('arjun'); assert.equal(a.agreed.by, 'Omar Farouk'); assert.ok(a.agreed.stands && a.actions.includes('approve')); assert.ok(!(await get('omar')).actions.includes('agree'), 'gone once done')
  await ok(req('POST', '/sales-invoices', 'layla', { salesmanId: U.aisha, customerId: inv.customerId, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: 1 }] }))
  const b = await get('arjun'); assert.equal(b.agreed.stands, false); assert.ok(!b.actions.includes('approve')); await refused(req('POST', '/commissions/approve', 'arjun', { month: M }), /agreed again/)
  const again = await get('omar'); assert.ok(again.actions.includes('agree')); await ok(req('POST', '/commissions/agree', 'omar', { month: M, total: again.total }))
  const run = await ok(req('POST', '/commissions/approve', 'arjun', { month: M })); assert.equal(run.total, again.total)
  const done = await get('arjun'); assert.equal(done.run.docNo, run.docNo); const l = done.lines.find((x: R) => x.userId === U.aisha); assert.equal(l.basis, 'profit'); assert.ok(l.newCustomers >= 1, 'the approved month keeps how it was worked out')
  await refused(req('POST', '/commissions/agree', 'omar', { month: M, total: again.total }), /already approved/)
})
