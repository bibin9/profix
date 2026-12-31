import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Global search (8 Dec request): masters and documents in one answer, grouped by kind, only what the role may see,
 * and documents only in the user's branches. */
let app: FastifyInstance, teardown: () => Promise<void>
before(async () => ({ app, teardown } = await setup()))
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
type G = { type: string; label: string; hits: { id: string; title: string; sub: string; date: string | null; ref: string | null }[] }
const search = async (q: string, cookie: string) => { const r = await get(`/api/search?q=${encodeURIComponent(q)}`, cookie); assert.equal(r.statusCode, 200, r.body); return (r.json() as { groups: G[] }).groups }
const group = (gs: G[], type: string) => gs.find(g => g.type === type)

test('search finds items, customers and documents by number or name, grouped by kind, with a branch and role check', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  const mk = async (wh: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/sales-invoices', payload: { customerId: 'c4', wh, deliver: true, lines: [{ sku: 'LED-12', qty: 1 }] }, headers: { cookie: o } })
    assert.equal(r.statusCode, 200, r.body); return r.json() as { id: string; docNo: string; delivery: { id: string; docNo: string } }
  }
  const shj = await mk('WH-SHJ'), dxb = await mk('WH-DXB-MAIN')

  // the owner: items by SKU, an invoice by its number, its delivery note pointing back at the invoice
  const items = await search('LED-12', o)
  assert.ok(group(items, 'items')?.hits.some(h => h.id === 'LED-12'))
  const inv = await search(shj.docNo, o)
  assert.deepEqual(group(inv, 'invoices')?.hits.map(h => h.id), [shj.id])
  const dn = await search(shj.delivery.docNo, o)
  assert.equal(group(dn, 'delivery-notes')?.hits[0]?.ref, shj.id)
  // a customer's name finds the customer and their documents
  const name = (await get('/api/customers/c4', o)).json().name as string
  const byName = await search(name.split(' ')[0]!, o)
  assert.ok(group(byName, 'customers')?.hits.some(h => h.id === 'c4'))
  assert.ok(group(byName, 'invoices')?.hits.some(h => h.id === dxb.id))
  // accounts for finance roles
  assert.ok(group(await search('Inventory', o), 'accounts'))

  // Sales (Dubai and Abu Dhabi): the Dubai invoice, not the Sharjah one; no bills, payments or accounts
  const s = await login(app, 'aisha@marwacoast.example')
  assert.equal(group(await search(shj.docNo, s), 'invoices'), undefined)
  assert.deepEqual(group(await search(dxb.docNo, s), 'invoices')?.hits.map(h => h.id), [dxb.id])
  const wide = await search('Inventory', s)
  for (const t of ['accounts', 'bills', 'supplier-payments', 'journals']) assert.equal(group(wide, t), undefined, t)

  // Warehouse (Sharjah only): the Sharjah invoice, not the Dubai one
  const w = await login(app, 'yousuf@marwacoast.example')
  assert.ok(group(await search(shj.docNo, w), 'invoices'))
  assert.equal(group(await search(dxb.docNo, w), 'invoices'), undefined)

  // HR: no stock, sales or purchase records at all
  const h = await login(app, 'mariam@marwacoast.example')
  assert.deepEqual(await search('LED', h), [])
})

test('search: too short a text answers nothing, and % or _ are taken literally', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  assert.deepEqual(await search('L', o), [])
  assert.deepEqual(await search('%%', o), [])
  assert.deepEqual(await search('__', o), [])
  const r = await get('/api/search?q=LED', '')
  assert.equal(r.statusCode, 401)
})

test('the best fit comes first (31 Dec): the exact name, then names that begin with it, then the rest', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  for (const name of ['Best Zedco C Consult', 'Zedco C', 'Zedco Cables']) {
    const r = await app.inject({ method: 'POST', url: '/api/customers', payload: { name, partyType: 'company', vatStatus: 'unregistered', phone: '+971501234567', email: 'a@example.com', city: 'Dubai', state: 'Dubai', country: 'AE', address: 'Al Quoz', contact: 'Sam Lee', tradeLicenceNo: 'TL-1', tradeLicenceExpiry: '2030-01-01' }, headers: { cookie: o } })
    assert.equal(r.statusCode, 200, r.body)
  }
  assert.deepEqual(group(await search('zedco c', o), 'customers')?.hits.map(h => h.title), ['Zedco C', 'Zedco Cables', 'Best Zedco C Consult'])
})
