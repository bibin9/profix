import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'

/* CRM stage 3d: commission is taken back when a sale is returned: on sales and on profit with the credit note, on money collected when the money
   goes back to the customer. Off until Finance switches it on; what a month cannot cover comes off the next one; an approved month never changes. */
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}, U: Record<string, string> = {}
const month = (k: number) => { const t = today(); return new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1 + k, 1)).toISOString().slice(0, 7) }
const M0 = month(-3), M1 = month(-2), M2 = month(-1), M3 = month(0)
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie: C[who]! } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const refused = async (r: ReturnType<typeof req>, re: RegExp) => { const x = await r; assert.ok(x.statusCode >= 400 && x.statusCode < 500, `${x.statusCode} ${x.body}`); assert.match(x.body, re) }
const plan = (b: object) => ok(req('PUT', `/commission-plans/${S}`, 'arjun', { rate: '10', ...b })), of = (m: string, who = 'arjun') => ok(req('GET', `/commissions?month=${m}`, who))
const line = async (m: string) => (await of(m)).lines.find((l: R) => l.userId === S) as R
let k = 0
/** Every sale is to a customer of its own: one who returns a lot is rated poor and cannot buy on credit. */
const sell = async (m: string, qty: number, more: object = {}) => { cust = (await ok(req('POST', '/customers', 'layla', { name: `Returns Trading ${++k}`, city: 'Dubai', creditDays: 180 }))).id; return ok(req('POST', '/sales-invoices', 'layla', { salesmanId: S, customerId: cust, date: `${m}-01`, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty, unitPrice: '100' }], ...more })) }
const credit = (inv: R, m: string, qty: number, back = qty, lineNo = 1) => ok(req('POST', `/sales-invoices/${inv.id}/credit-note`, 'layla', { date: `${m}-01`, reason: 'Damaged goods', lines: [{ lineNo, qty, returnQty: back }] }))
const from = (m: string | null) => owner.query('UPDATE crm_setting SET commission_returns_from=$1', [m])
let cust = '', S = ''
/** Each test has its own salesperson, so that one does not count in the next. */
const seller = async (name: string) => { S = (await ok(req('POST', '/users', 'layla', { email: `${name.toLowerCase()}@marwacoast.example`, name, roleId: 'sales', branches: 'all', password: 'harbour lantern 4821' }))).id }

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'aisha', 'arjun', 'mariam']) { C[u] = await login(app, `${u}@marwacoast.example`); U[u] = (await ok(req('GET', '/auth/me', u))).user.id }
})
after(async () => teardown?.())

test('off until Finance switches it on, from the first open month; nobody else can', async () => {
  await seller('Hana'); await plan({ basis: 'revenue' }); const inv = await sell(M3, 2); await credit(inv, M3, 1)
  const l = await line(M3); assert.equal(l.collected, '200.00'); assert.equal(l.returned, '0.00'); assert.equal(l.commission, '20.00', 'as before'); assert.equal((await of(M3)).returnsFrom, null)
  await refused(req('PUT', '/commission-plans', 'aisha', { takeBack: true }), /./)
  await ok(req('PUT', '/commission-plans', 'arjun', { takeBack: true })); const f = await of(M3); assert.equal(f.returnsFrom, M3); assert.equal(f.agreeFirst, false, 'the other switch is left alone')
  const n = await line(M3); assert.equal(n.returned, '100.00'); assert.equal(n.commission, '10.00'); assert.equal(n.returns.length, 1); assert.equal(n.returns[0].invoiceId, inv.id)
  await ok(req('PUT', '/commission-plans', 'arjun', { takeBack: false })); assert.equal((await line(M3)).commission, '20.00')
})

test('on sales: taken back in the month of the credit note; what the month cannot cover comes off the next; an approved month stays', async () => {
  await seller('Karim'); const later = S, old = await sell(M0, 3)
  await seller('Nour'); await plan({ basis: 'revenue' }); await from(M0); const a = await sell(M0, 10)
  assert.equal((await line(M0)).commission, '100.00'); const run = await ok(req('POST', '/commissions/approve', 'arjun', { month: M0 })); assert.equal(run.total, '100.00')
  // the next month sells 2 and takes 6 back: nothing is earned and 400 is still to come
  await sell(M1, 2); await credit(a, M1, 6)
  const l1 = await line(M1); assert.equal(l1.collected, '200.00'); assert.equal(l1.returned, '600.00'); assert.equal(l1.commission, '0.00'); assert.equal(l1.carried, '400.00')
  await refused(req('POST', '/commissions/approve', 'arjun', { month: M1 }), /No commission was earned/)
  await sell(M2, 7); const l2 = await line(M2); assert.equal(l2.carriedIn, '400.00'); assert.equal(l2.returned, '400.00'); assert.equal(l2.commission, '30.00'); assert.equal(l2.carried, '0.00')
  // two more credited on the first month's invoice, dated in the approved month: it waits for the first open month, once
  await credit(a, M0, 2, 0); assert.equal((await line(M0)).commission, '100.00', 'the approved month is what it was')
  const again = await line(M1); assert.equal(again.returned, '800.00'); assert.equal(again.carried, '600.00'); assert.equal((await line(M2)).commission, '10.00')
  const r2 = await ok(req('POST', '/commissions/approve', 'arjun', { month: M2 })); assert.equal(r2.total, '10.00')
  const kept = await line(M2); assert.equal(kept.carriedIn, '600.00'); assert.equal(kept.returned, '600.00'); assert.equal((await line(M3)).carriedIn, '0.00')
  const j = (await owner.query(`SELECT sum(l.debit)::text AS d FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id WHERE j.source_type='commission_run' AND j.source_id=$1`, [r2.id])).rows[0]; assert.equal(Number(j.d), 10)
  // a sale that never earned anyone commission takes nothing back
  S = later; await plan({ basis: 'revenue' }); await credit(old, M3, 3); assert.equal((await line(M3)).returned, '0.00')
})

test('on profit: the profit of what came back, not of what was never delivered; a service has no cost', async () => {
  await seller('Dalia'); await plan({ basis: 'profit' })
  await ok(req('POST', '/items', 'layla', { sku: 'FIT-X', name: 'Fitting', uom: 'PCS', kind: 'service', brand: 'Generic', salePrice: '50' }))
  const inv = await sell(M3, 4, { lines: [{ sku: 'LED-12', qty: 4, unitPrice: '100' }, { sku: 'FIT-X', qty: 1, unitPrice: '50' }] }), full = Number((await line(M3)).collected); assert.ok(full > 0 && full < 450)
  await credit(inv, M3, 4); const l = await line(M3); assert.equal(+(Number(l.collected) - Number(l.returned)).toFixed(2), 50, 'the service is still earned')
  await credit(inv, M3, 1, 0, 2); const n = await line(M3); assert.equal(n.collected, n.returned); assert.equal(n.commission, '0.00')
  // sold but not delivered: no profit yet, so cancelling it takes nothing back
  const later = await sell(M3, 3, { deliver: false }); await credit(later, M3, 3, 0); const w = await line(M3); assert.equal(w.collected, n.collected); assert.equal(w.returned, n.returned)
})

test('on money collected: only what goes back to the customer, never more than they paid', async () => {
  await seller('Faris'); await plan({ basis: 'collections' })
  const inv = await sell(M3, 4); await credit(inv, M3, 1); assert.equal(Number((await line(M3)).returned), 0, 'nothing was paid yet')
  await ok(req('POST', '/customer-receipts', 'arjun', { customerId: cust, date: today(), bankAccount: '1110', amount: '315.00', allocations: [{ invoiceId: inv.id, amount: '315.00' }] }))
  assert.equal((await line(M3)).commission, '30.00'); await credit(inv, M3, 2); const held = await line(M3); assert.equal(Number(held.returned), 0, 'the money is still with the company'); assert.equal(held.commission, '30.00')
  const adv = (await owner.query(`SELECT id FROM party_advance WHERE ref LIKE 'Credit note %' ORDER BY posted_at DESC NULLS LAST LIMIT 1`)).rows[0]
  await ok(req('POST', `/customer-advances/${adv.id}/refund`, 'arjun', { amount: '105.00', bankAccount: '1110', reason: 'Goods returned', date: today() }))
  const l = await line(M3); assert.equal(l.returned, '100.00'); assert.equal(l.commission, '20.00'); assert.equal(l.returns[0].invoiceId, inv.id)
  assert.equal((await of(M3, 'aisha')).lines.length, 0, 'a salesperson sees only their own'); assert.equal((await req('GET', `/commissions?month=${M3}`, 'mariam')).statusCode, 403)
})
