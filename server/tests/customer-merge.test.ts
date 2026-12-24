import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'

/* CRM stage 1, customer 360: a customer entered twice is merged into the other. CRM records and empty details move, documents and
   postings stay as they were, open documents are finished under their own customer, and only a sales manager may do it. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie: C[who]! } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as any }
const refused = async (r: ReturnType<typeof req>, re: RegExp) => { const x = await r; assert.ok(x.statusCode >= 400 && x.statusCode < 500, `${x.statusCode} ${x.body}`); assert.match(x.body, re) }
// the company's own day (Dubai), so the test works on any day: a fixed date fell before the order the server dates today
const D = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const plus = (days: number) => new Date(Date.parse(`${D}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
before(async () => {
  ({ app, owner, teardown } = await setup())
  await ok2()
})
async function ok2() {
  C.layla = await login(app, 'layla@marwacoast.example')
  await ok(req('PUT', '/api/roles/rep', 'layla', { name: 'Sales rep', perms: { sales: ['view', 'create', 'post'], crm: ['view', 'create', 'post'], inventory: ['view'] } }))
  await ok(req('POST', '/api/users', 'layla', { email: 'sara@marwacoast.example', name: 'Sara Khalil', roleId: 'rep', branches: ['BR-DXB'], password: PW }))
  await owner.query(`UPDATE app_user SET must_change_pw=false WHERE email='sara@marwacoast.example'`)
  for (const u of ['sara', 'arjun', 'yousuf']) C[u] = await login(app, `${u}@marwacoast.example`)
}
after(async () => teardown?.())
let n = 0
const cust = (more: object = {}) => ok(req('POST', '/api/customers', 'layla', { name: `Harbour Trading ${++n} LLC`, phone: `05011122${String(n).padStart(2, '0')}`, city: 'Dubai', ...more }))
const quote = (customerId: string, send = true) => ok(req('POST', '/api/quotations', 'layla', { date: D, validUntil: plus(31), customerId, branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 3, unitPrice: '40' }], ...(send ? {} : { draft: true }) }))
const books = async () => (await owner.query(`SELECT count(*) AS n, sum(debit) AS d, md5(string_agg(l::text, '|' ORDER BY l::text)) AS h FROM journal_line l`)).rows[0]

test('CRM records and empty details move; documents and the ledger do not change; the other one is switched off', async () => {
  const keep = await cust({ email: 'office@keep.example', contact: 'Omar Nasser' }), gone = await cust({ email: 'office@gone.example', contact: 'Rana Saleh', trn: '100555666700003', address: 'Warehouse 4, Al Quoz' })
  await ok(req('POST', '/api/contacts', 'layla', { partyId: keep.id, name: 'Omar Nasser', email: 'omar@keep.example' }))
  await ok(req('POST', '/api/contacts', 'layla', { partyId: gone.id, name: 'Rana Saleh', email: 'rana@gone.example' }))
  await ok(req('POST', `/api/customers/${gone.id}/addresses`, 'layla', { label: 'Site store', address: 'Plot 12, DIP', city: '', defaultDelivery: true }))
  await ok(req('POST', '/api/activities', 'layla', { type: 'Call', subject: 'Ask about the site', related: { kind: 'customer', id: gone.id }, due: plus(6) }))
  const deal = await ok(req('POST', '/api/deals', 'layla', { title: 'New store fit-out', customerId: gone.id, stage: 'Lead', expectedClose: plus(39), amount: '9000' }))
  const inv = await ok(req('POST', '/api/sales-invoices', 'layla', { date: D, customerId: gone.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '40' }] }))
  const q = await quote(gone.id), draft = await quote(gone.id, false), was = await books()

  const look = await ok(req('GET', `/api/customers/${keep.id}/merge?from=${gone.id}`, 'layla'))
  assert.deepEqual(look, { moves: { contacts: 1, addresses: 1, activities: 1, deals: 1, enquiries: 0 }, stays: { quotations: 2, orders: 0, invoices: 1 } })
  const r = await ok(req('POST', `/api/customers/${keep.id}/merge`, 'layla', { from: gone.id, take: ['email'] }))
  assert.deepEqual(r.took.sort(), ['address', 'email', 'trn'])
  assert.deepEqual(await books(), was, 'the ledger is as it was')

  const k = await ok(req('GET', `/api/customers/${keep.id}`, 'layla')), g = await ok(req('GET', `/api/customers/${gone.id}`, 'layla'))
  assert.equal(k.trn, '100555666700003'); assert.equal(k.email, 'rana@gone.example'); assert.equal(k.contact, 'Omar Nasser', 'kept where both have one'); assert.match(k.address, /Al Quoz/)
  assert.equal(g.active, false); assert.equal(g.mergedInto, keep.id); assert.equal(g.trn, '100555666700003', 'its own details stay for its documents')
  const people = (await ok(req('GET', '/api/contacts', 'layla'))).filter((c: any) => c.partyId === keep.id)
  assert.equal(people.length, 2); assert.equal(people.filter((c: any) => c.primary).length, 1, 'still one main contact')
  assert.equal((await ok(req('GET', `/api/customers/${keep.id}/addresses`, 'layla')))[0].defaultDelivery, true)
  assert.equal((await ok(req('GET', '/api/deals', 'layla'))).find((d: any) => d.id === deal.id).customerId, keep.id)
  assert.equal((await owner.query('SELECT customer_id FROM sales_invoice WHERE id=$1', [inv.id])).rows[0].customer_id, gone.id)

  // what is open goes on under its own customer, through to the money
  await refused(quoteRaw(gone.id), /not found|merged into/i)
  await ok(req('POST', `/api/quotations/${draft.id}/submit`, 'layla', {}))
  const so = await ok(req('POST', `/api/quotations/${q.id}/convert`, 'layla', { date: D, wh: 'WH-DXB-MAIN' })), soId = so.orderId ?? so.salesOrderId ?? so.order?.id ?? so.id
  await ok(req('POST', `/api/sales-orders/${soId}/confirm`, 'layla', {}))
  await ok(req('POST', `/api/sales-orders/${soId}/deliver`, 'layla', { date: D }))
  await ok(req('POST', `/api/sales-orders/${soId}/invoice`, 'layla', { date: D }))
  await ok(req('POST', '/api/customer-receipts', 'arjun', { date: D, customerId: gone.id, branchId: 'BR-DXB', amount: '50', bankAccount: '1110' }))

  await refused(req('PUT', `/api/customers/${gone.id}`, 'layla', { ...g, version: g.version, active: true }), /merged into another customer/)
  await refused(req('POST', `/api/customers/${keep.id}/merge`, 'layla', { from: gone.id }), /already merged/)
  const third = await cust()
  await ok(req('POST', `/api/customers/${third.id}/merge`, 'layla', { from: keep.id }))
  assert.equal((await ok(req('GET', `/api/customers/${gone.id}`, 'layla'))).mergedInto, third.id, 'the chain leads to the one that is left')
})
const quoteRaw = (customerId: string) => req('POST', '/api/quotations', 'layla', { date: D, validUntil: plus(31), customerId, branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] })

test('only a sales manager merges; not into itself, not counter sales, not an unknown one', async () => {
  const a = await cust(), b = await cust()
  for (const who of ['sara', 'yousuf']) await refused(req('POST', `/api/customers/${a.id}/merge`, who, { from: b.id }), /sales manager/)
  await refused(req('GET', `/api/customers/${a.id}/merge?from=${b.id}`, 'sara'), /sales manager/)
  await refused(req('POST', `/api/customers/${a.id}/merge`, 'layla', { from: a.id }), /another customer/)
  await refused(req('POST', `/api/customers/${a.id}/merge`, 'layla', { from: 'nope' }), /not found/i)
  await owner.query(`INSERT INTO party (company_id, id, kind, code, name) SELECT company_id, 'c-walkin', 'customer', 'C-WALK', 'Walk-in customer' FROM party WHERE id=$1 ON CONFLICT DO NOTHING`, [a.id])
  await refused(req('POST', `/api/customers/${a.id}/merge`, 'layla', { from: 'c-walkin' }), /counter sales/)
})

test('a deal with a quotation stays with the customer it was quoted to, and can still be edited', async () => {
  const keep = await cust(), gone = await cust()
  const d = await ok(req('POST', '/api/deals', 'layla', { title: 'Quoted already', customerId: gone.id, stage: 'Lead', expectedClose: plus(39), amount: '500' }))
  const q = await quote(gone.id)
  await owner.query('UPDATE deal SET quote_id=$2 WHERE id=$1', [d.id, q.id])
  const r = await ok(req('POST', `/api/customers/${keep.id}/merge`, 'layla', { from: gone.id }))
  assert.equal(r.moves.deals, 0)
  assert.equal((await owner.query('SELECT customer_id FROM deal WHERE id=$1', [d.id])).rows[0].customer_id, gone.id)
  await ok(req('PUT', `/api/deals/${d.id}`, 'layla', { title: 'Quoted already, revised', customerId: gone.id, stage: 'Lead', expectedClose: plus(39), amount: '600', version: d.version ?? 1 }))
})
