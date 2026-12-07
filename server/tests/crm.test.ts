import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* CRM on the server: enquiries recorded, quoted or lost; deals moved through stages, won into a sales order or lost. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('enquiries: the sales role records one with list prices, quotes it once, and closes another as lost; the storekeeper and HR cannot', async () => {
  const e = await ok(send('/api/enquiries', { customerId: 'c3', source: 'WhatsApp', subject: 'LED panels for a new floor', owner: 'Aisha', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 40 }] }, SAL))
  assert.match(e.docNo, /^ENQ-/)
  const list = await ok(get('/api/enquiries', SAL))
  const got = list.find((x: { id: string }) => x.id === e.id)
  assert.equal(got.status, 'Open'); assert.equal(got.lines.length, 1); assert.ok(Number(got.lines[0].unitPrice) > 0, 'list price filled in')
  // quoted: a quotation for the same customer
  const q = await ok(send('/api/quotations', { customerId: 'c3', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: '40', unitPrice: got.lines[0].unitPrice }] }, SAL))
  await ok(send(`/api/enquiries/${e.id}/quoted`, { quoteId: q.id }, SAL))
  assert.equal((await send(`/api/enquiries/${e.id}/quoted`, { quoteId: q.id }, SAL)).statusCode, 409, 'no second quotation')
  assert.equal((await send(`/api/enquiries/${e.id}/lose`, { reason: 'x' }, SAL)).statusCode, 409, 'quoted: decline the quotation instead')
  // lost
  const e2 = await ok(send('/api/enquiries', { customerId: 'c4', subject: 'Cable drums', lines: [] }, SAL))
  await ok(send(`/api/enquiries/${e2.id}/lose`, { reason: 'Bought elsewhere' }, SAL))
  const l2 = (await ok(get('/api/enquiries', OWN))).find((x: { id: string }) => x.id === e2.id)
  assert.equal(l2.status, 'Lost'); assert.equal(l2.lostReason, 'Bought elsewhere')
  // rules and rights
  assert.equal((await send('/api/enquiries', { customerId: 'c3', subject: '' }, SAL)).statusCode, 400)
  assert.equal((await send('/api/enquiries', { customerId: 'c3', subject: 'Sharjah stock', wh: 'WH-SHJ' }, SAL)).statusCode, 403, 'a store outside the sales role\'s branches')
  assert.equal((await send('/api/enquiries', { customerId: 'c3', subject: 'x' }, WH)).statusCode, 403)
  assert.equal((await send('/api/enquiries', { customerId: 'c3', subject: 'x' }, FIN)).statusCode, 403)
  assert.equal((await get('/api/enquiries', HR)).statusCode, 403)
})

test('deals: a lead becomes qualified as its deal moves on; won into a sales order closes it; a lost deal keeps its reason; finance sees but cannot move', async () => {
  const lead = await ok(send('/api/customers', { name: 'Pipeline Lead Trading', stage: 'Lead' }, OWN))
  const d = await ok(send('/api/deals', { title: 'Warehouse lighting', customerId: lead.id, owner: 'Aisha', expectedClose: '2027-01-31', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 10, unitPrice: '45' }] }, SAL))
  assert.match(d.docNo, /^DEAL-/)
  await ok(send(`/api/deals/${d.id}/stage`, { stage: 'Proposal' }, SAL))
  assert.equal((await ok(get(`/api/customers/${lead.id}`, OWN))).stage, 'Qualified')
  assert.equal((await send(`/api/deals/${d.id}/stage`, { stage: 'Negotiation' }, FIN)).statusCode, 403)
  await ok(send(`/api/deals/${d.id}/stage`, { stage: 'Won' }, SAL))
  const so = await ok(send('/api/sales-orders', { customerId: lead.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: '10', unitPrice: '45' }] }, SAL))
  await ok(send(`/api/deals/${d.id}/stage`, { stage: 'Won', soId: so.id }, SAL))
  assert.equal((await ok(get(`/api/customers/${lead.id}`, OWN))).stage, 'Customer')
  assert.equal((await send(`/api/deals/${d.id}/stage`, { stage: 'Lost' }, SAL)).statusCode, 409, 'converted deals are closed')
  const got = (await ok(get('/api/deals', FIN))).find((x: { id: string }) => x.id === d.id)
  assert.equal(got.soId, so.id); assert.deepEqual(got.history.map((h: { stage: string }) => h.stage), ['Lead', 'Proposal', 'Won'])
  // an estimate-only deal, then lost
  const d2 = await ok(send('/api/deals', { title: 'Tender', customerId: 'c4', expectedClose: '2027-02-28', amount: '120000' }, OWN))
  await ok(send(`/api/deals/${d2.id}/stage`, { stage: 'Lost', reason: 'Price' }, OWN))
  const g2 = (await ok(get('/api/deals', OWN))).find((x: { id: string }) => x.id === d2.id)
  assert.equal(g2.stage, 'Lost'); assert.equal(g2.lostReason, 'Price'); assert.equal(Number(g2.amount), 120000)
  // rules
  assert.equal((await send('/api/deals', { title: 'Empty', customerId: 'c4', expectedClose: '2027-02-28' }, OWN)).statusCode, 400)
  assert.equal((await send('/api/deals', { title: 'x', customerId: 'c4', expectedClose: '2027-02-28', amount: '5' }, WH)).statusCode, 403)
  assert.equal((await get('/api/deals', HR)).statusCode, 403)
})
