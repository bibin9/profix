import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Client, 26 Dec: a customer who has not paid for a set number of days is frozen by itself: no new sale until an
 * administrator or Finance unlocks them, or they pay. The days are a company setting, or the customer's own. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url: `/api${url}`, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie } })
type R = Awaited<ReturnType<typeof get>>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<R>, status: number, code?: string) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (code) assert.equal((x.json() as { error: string }).error, code, x.body); return x.body }
const daysAgo = (n: number) => new Date(Date.now() + 4 * 3600000 - n * 86400000).toISOString().slice(0, 10)
const line = [{ sku: 'LED-12', qty: 1 }]
const order = (customerId: string, more: object = {}) => ({ customerId, wh: 'WH-DXB-MAIN', lines: line, ...more })
const frozen = async (id: string, who = SAL) => { const c = (await ok(get(`/customers/${id}`, who))); return !!c.freeze.manual || (!!c.freeze.late && !c.freeze.until) }
/** A credit sale whose due date was `late` days ago. */
async function unpaid(customerId: string, late: number, wh = 'WH-DXB-MAIN') {
  const v = await ok(send('POST', '/sales-invoices', { ...order(customerId), wh, date: daysAgo(late) }, OWN))
  await owner.query('UPDATE sales_invoice SET due_date=$2 WHERE id=$1', [v.id, daysAgo(late)])
  return v as { id: string; total: string; docNo: string }
}
const pay = (customerId: string, v: { id: string; total: string }, amount = v.total) => ok(send('POST', '/customer-receipts', { customerId, bankAccount: '1110', amount, allocations: [{ invoiceId: v.id, amount }] }, FIN))

test('60 days unless an administrator sets another number; only an administrator can, and 0 turns it off', async () => {
  assert.equal((await ok(get('/settings/customer-freeze', SAL))).freezeAfterDays, 60)
  const v = await unpaid('c1', 59)
  assert.equal(await frozen('c1'), false)
  await owner.query('UPDATE sales_invoice SET due_date=$2 WHERE id=$1', [v.id, daysAgo(60)])
  assert.equal(await frozen('c1'), true)
  await no(send('POST', '/sales-orders', order('c1'), SAL), 409)
  await ok(send('PUT', '/settings/customer-freeze', { freezeAfterDays: 0 }, OWN))
  assert.equal(await frozen('c1'), false)
  await ok(send('POST', '/sales-orders', order('c1'), SAL))
  await no(send('PUT', '/settings/customer-freeze', { freezeAfterDays: 30 }, SAL), 403)
  await no(send('PUT', '/settings/customer-freeze', { freezeAfterDays: 30 }, FIN), 403)
  await no(send('PUT', '/settings/customer-freeze', { freezeAfterDays: -1 }, OWN), 400)
  await no(send('PUT', '/settings/customer-freeze', { freezeAfterDays: 2.5 }, OWN), 400)
  await pay('c1', v)
})

test('unpaid for the set days: every new sale is refused for every role; quotations and confirmed orders go on', async () => {
  const v = await unpaid('c2', 30)
  await ok(send('PUT', '/settings/ratings', { customerRiskPolicy: 'off' }, OWN))
  // made before the freeze: a confirmed order, a draft and two quotations
  const conf = await ok(send('POST', '/sales-orders', order('c2'), SAL)); await ok(send('POST', `/sales-orders/${conf.id}/confirm`, {}, SAL))
  const draft = await ok(send('POST', '/sales-orders', order('c2'), SAL))
  const q = async () => { const x = await ok(send('POST', '/quotations', order('c2', { validUntil: daysAgo(-20), branchId: 'BR-DXB' }), SAL)); return x as { id: string } }
  const q1 = await q(), q2 = await q()
  // 31 days: not yet; 30 days: today
  await ok(send('PUT', '/settings/customer-freeze', { freezeAfterDays: 31 }, OWN))
  assert.equal(await frozen('c2'), false)
  await ok(send('PUT', '/settings/customer-freeze', { freezeAfterDays: 30 }, OWN))
  assert.equal(await frozen('c2'), true)
  const c = await ok(get('/customers/c2', SAL))
  assert.deepEqual([c.freeze.after, c.freeze.late.days, c.freeze.late.count, c.freeze.late.docNo, Number(c.freeze.late.amount)], [30, 30, 1, v.docNo, Number(v.total)])
  assert.equal(((await ok(get('/customers?q=' + encodeURIComponent(c.name), WH))).rows as { id: string; freeze: { late?: object } }[]).find(x => x.id === 'c2')!.freeze.late !== undefined, true)

  for (const who of [SAL, OWN]) assert.match(await no(send('POST', '/sales-orders', order('c2'), who), 409, 'customer_frozen'), new RegExp(`${v.docNo} is 30 days past its due date`))
  for (const who of [SAL, OWN, FIN]) await no(send('POST', '/sales-invoices', order('c2'), who), 409, 'customer_frozen')
  // paid in full at once is still a new sale
  await no(send('POST', '/sales-invoices', order('c2', { saleType: 'cash', payment: { amount: v.total, bankAccount: '1110' } }), OWN), 409, 'customer_frozen')
  await no(send('POST', '/delivery-notes', { ...order('c2'), wh: 'WH-SHJ' }, WH), 409, 'customer_frozen')
  await no(send('POST', `/sales-orders/${draft.id}/confirm`, {}, SAL), 409, 'customer_frozen')
  // Finance releasing a credit hold is not an unlock
  await no(send('POST', `/sales-orders/${draft.id}/confirm`, { release: 'Agreed by phone' }, FIN), 409, 'customer_frozen')
  assert.equal((await ok(get(`/sales-orders/${draft.id}`, SAL))).creditHeld ?? false, false)
  await no(send('POST', `/quotations/${q1.id}/convert`, {}, SAL), 409, 'customer_frozen')
  await no(send('POST', '/quotations/convert-many', { ids: [q1.id, q2.id] }, SAL), 409, 'customer_frozen')
  // another customer's draft cannot be turned into one for them
  const other = await ok(send('POST', '/sales-orders', order('c3'), SAL))
  await no(send('PUT', `/sales-orders/${other.id}`, { ...order('c2'), version: other.version }, SAL), 409, 'customer_frozen')

  // a confirmed order: more is refused, less is taken; then it is delivered and invoiced as agreed
  const now = await ok(get(`/sales-orders/${conf.id}`, SAL))
  await no(send('POST', `/sales-orders/${conf.id}/amend`, { lines: [{ sku: 'LED-12', qty: 5 }], version: now.version }, SAL), 409, 'customer_frozen')
  const same = await ok(send('POST', `/sales-orders/${conf.id}/amend`, { lines: line, version: now.version }, SAL))
  assert.equal(same.status, 'confirmed')
  await ok(send('POST', `/sales-orders/${conf.id}/deliver`, { lines: [{ lineNo: 1, qty: 1 }] }, OWN))
  await ok(send('POST', `/sales-orders/${conf.id}/invoice`, {}, SAL))
  await ok(send('POST', '/quotations', order('c2', { validUntil: daysAgo(-20), branchId: 'BR-DXB' }), SAL))
  // a part payment does not end it; paying the rest does, by itself
  await pay('c2', v, '1')
  assert.equal(await frozen('c2'), true)
  await pay('c2', v, (Number(v.total) - 1).toFixed(2))
  assert.equal(await frozen('c2'), false)
  await ok(send('POST', `/sales-orders/${draft.id}/confirm`, {}, SAL))
})

test('unpaid in one branch freezes them in every branch', async () => {
  const v = await unpaid('c4', 40)
  const whs = (await ok(get('/branches', OWN)) as { warehouses: { id: string; branchId: string }[] }[]).flatMap(b => b.warehouses)
  const far = whs.find(w => w.branchId !== whs.find(x => x.id === 'WH-DXB-MAIN')!.branchId)!
  await no(send('POST', '/sales-orders', { ...order('c4'), wh: far.id }, OWN), 409, 'customer_frozen')
  await pay('c4', v)
})

test('a salesman asks; Finance or an administrator unlocks until a day, or declines; both are told and it is audited', async () => {
  await unpaid('c5', 45)
  await no(send('POST', '/customer-freeze/c5/unlock', { reason: 'They promised to pay' }, SAL), 403)
  await no(send('POST', '/customer-freeze/c5/unlock', { reason: 'They promised to pay' }, WH), 403)
  await no(send('POST', '/customer-freeze/c5/ask', { reason: 'They promised to pay' }, HR), 403)
  await no(send('POST', '/customer-freeze/c5/ask', { reason: 'pls' }, SAL), 400)
  await no(send('POST', '/customer-freeze/c6/ask', { reason: 'Not frozen at all' }, SAL), 409)
  await ok(send('POST', '/customer-freeze/c5/ask', { reason: 'Cheque comes on Sunday' }, SAL))
  await no(send('POST', '/customer-freeze/c5/ask', { reason: 'Asking once more' }, SAL), 409)
  assert.equal((await ok(get('/customers/c5', FIN))).freeze.ask.reason, 'Cheque comes on Sunday')
  const note = async (who: string, event: string) => ((await ok(get('/notifications', who))).rows as { event: string; docId: string; body: string }[]).filter(n => n.event === event && n.docId === 'c5')
  assert.equal((await note(FIN, 'customer.unlock.asked')).length, 1)
  assert.equal((await note(OWN, 'customer.unlock.asked')).length, 1)
  assert.equal((await note(WH, 'customer.unlock.asked')).length, 0)
  await no(send('POST', '/customer-freeze/c5/decline', { reason: 'Wait for the cheque' }, SAL), 403)
  await ok(send('POST', '/customer-freeze/c5/decline', { reason: 'Wait for the cheque' }, FIN))
  assert.match((await note(SAL, 'customer.unlock.declined'))[0]!.body, /Wait for the cheque/)
  await no(send('POST', '/customer-freeze/c5/decline', { reason: 'Answered twice' }, FIN), 409)
  assert.equal(await frozen('c5'), true)
  await ok(send('POST', '/customer-freeze/c5/ask', { reason: 'Cheque received now' }, SAL))
  await no(send('POST', '/customer-freeze/c5/unlock', { reason: 'Cheque in hand', until: daysAgo(1) }, FIN), 400)
  assert.equal((await ok(send('POST', '/customer-freeze/c5/unlock', { reason: 'Cheque in hand', until: daysAgo(0) }, FIN))).until, daysAgo(0))
  assert.equal((await note(SAL, 'customer.unlock.approved')).length, 1)
  assert.equal(await frozen('c5'), false)
  await ok(send('POST', '/sales-orders', order('c5'), SAL))
  await no(send('POST', '/customer-freeze/c5/unlock', { reason: 'Already unlocked' }, FIN), 409)
  // the day after, still unpaid: frozen again by itself
  await owner.query('UPDATE party SET unlocked_until=$1 WHERE id=$2', [daysAgo(1), 'c5'])
  assert.equal(await frozen('c5'), true)
  const acts = (await owner.query<{ action: string }>(`SELECT action FROM audit_log WHERE entity='party' AND entity_id='c5' ORDER BY id`)).rows.map(r => r.action)
  assert.deepEqual(acts.filter(a => /unlock/.test(a)), ['ask_unlock', 'decline_unlock', 'ask_unlock', 'unlock'])
})

test('a customer can be frozen by hand, and can have days of their own, set by Finance or an administrator', async () => {
  await no(send('POST', '/customer-freeze/c6/freeze', { reason: 'Cheque bounced' }, SAL), 403)
  await ok(send('POST', '/customer-freeze/c6/freeze', { reason: 'Cheque bounced' }, FIN))
  await no(send('POST', '/customer-freeze/c6/freeze', { reason: 'Cheque bounced' }, FIN), 409)
  assert.match(await no(send('POST', '/sales-orders', order('c6'), SAL), 409, 'customer_frozen'), /Cheque bounced/)
  await ok(send('POST', '/customer-freeze/c6/unlock', { reason: 'New cheque cleared' }, OWN))
  await ok(send('POST', '/sales-orders', order('c6'), SAL))

  await unpaid('c7', 35)
  assert.equal(await frozen('c7'), true)
  const form = async () => { const c = await ok(get('/customers/c7', OWN)); return Object.fromEntries(Object.entries(c).filter(([k, v]) => v !== null && !['freeze', 'onStop', 'id', 'kind', 'counterpartCode', 'counterpartId', 'unapproved', 'mergedInto', 'mergedOn', 'code', 'freezeDays'].includes(k))) }
  // a salesman saves the form with it unchanged, and cannot change it
  await ok(send('PUT', '/customers/c7', { ...await form(), freezeDays: null }, SAL))
  await no(send('PUT', '/customers/c7', { ...await form(), freezeDays: 90 }, SAL), 403)
  await ok(send('PUT', '/customers/c7', { ...await form(), freezeDays: 90 }, OWN))
  assert.equal(await frozen('c7'), false)
  await ok(send('PUT', '/customers/c7', await form(), SAL)) // left out: kept
  assert.equal((await ok(get('/customers/c7', OWN))).freezeDays, 90)
  await ok(send('PUT', '/customers/c7', { ...await form(), freezeDays: 0 }, OWN)) // never
  assert.equal(await frozen('c7'), false)
  await ok(send('PUT', '/customers/c7', { ...await form(), freezeDays: 35 }, OWN))
  assert.equal(await frozen('c7'), true)
})
