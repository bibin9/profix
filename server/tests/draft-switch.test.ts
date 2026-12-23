import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 21 Dec (client: "if some client don't want draft and submit"): Process Setup switches "Save as draft first" off per
   document type. Off, one Save submits too, through the same checks and approval flow; on (the default), Save keeps a
   Draft as before. Each flow is set back to the default at the end. */

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; HR = c[2]!
  // the company's templates are made on the first visit to Process Setup
  const r = await app.inject({ method: 'GET', url: '/api/process/setup', headers: { cookie: OWN } }); assert.equal(r.statusCode, 200, r.body)
})
after(async () => teardown?.())

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as Row }
const publish = async (flow: 'sales' | 'purchase' | 'transfer' | 'books', definition: object) => {
  await ok(req('PUT', `/api/process/templates/pt-${flow}/draft`, OWN, { definition }))
  await ok(req('POST', `/api/process/templates/pt-${flow}/publish`, OWN, { note: 'draft switch test' }))
}
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const quote = () => ({ customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }], draft: true })
const order = () => ({ customerId: 'c1', wh: 'WH-DXB-MAIN', date: today, lines: [{ sku: 'LED-12', qty: 1 }], draft: true })


test('the switch is offered on the draft steps only; another step is refused', async () => {
  const s = await ok(req('GET', '/api/process/setup', OWN))
  const draftSteps = (s.catalog.flows as Row[]).flatMap(f => (f.steps as Row[]).filter(x => x.draft).map(x => `${f.id}.${x.id}`)).sort()
  // BR-104 stage 3 (22 Dec): the posting documents (invoice, delivery, returns, receipts, payments, bills, goods
  // receipts, journals, cheques, stock entries, landed cost) have the switch too
  assert.deepEqual(draftSteps, ['books.expense_claim', 'books.journal', 'books.landed_cost', 'books.leave', 'books.pdc', 'books.stock_count', 'books.stock_entry',
    'purchase.bill', 'purchase.goods_receipt', 'purchase.material_request', 'purchase.payment', 'purchase.purchase_order', 'purchase.purchase_return', 'purchase.rfq',
    'sales.delivery_note', 'sales.enquiry', 'sales.invoice', 'sales.payment', 'sales.quotation', 'sales.sales_order', 'sales.sales_return', 'transfer.transfer'])
  const bad = await req('PUT', '/api/process/templates/pt-sales/draft', OWN, { definition: { rules: { draft: { delivery_receipt: false } } } })
  assert.equal(bad.statusCode, 400, bad.body)
  assert.match(bad.body, /no draft to switch off/)
})

test('default: Save keeps a Draft on a quotation and a sales order', async () => {
  const q = await ok(req('POST', '/api/quotations', SAL, quote()))
  assert.equal(q.status, 'draft'); assert.equal(q.autoSubmit, undefined)
  const o = await ok(req('POST', '/api/sales-orders', SAL, order()))
  assert.equal(o.status, 'draft'); assert.equal(o.autoSubmit, undefined)
})

test('quotation and enquiry off, sales order on: one Save submits the quotation and the enquiry; the order stays a Draft', async () => {
  await publish('sales', { rules: { draft: { quotation: false, enquiry: false } } })
  try {
    // the screens send an Idempotency-Key with every save: the submit made for it is a request of its own
    const key = `ds-${Date.now()}`
    const q = await ok(app.inject({ method: 'POST', url: '/api/quotations', headers: { cookie: SAL, 'idempotency-key': key }, payload: quote() }) as ReturnType<typeof req>)
    assert.equal(q.status, 'ready'); assert.deepEqual(q.autoSubmit, { ok: true })
    // the same save sent again answers as the first time: no second quotation
    const again = await ok(app.inject({ method: 'POST', url: '/api/quotations', headers: { cookie: SAL, 'idempotency-key': key }, payload: quote() }) as ReturnType<typeof req>)
    assert.equal(again.id, q.id)
    const audit = await ok(req('GET', `/api/audit?entity=quotation&entityId=${q.id}`, OWN)).catch(() => null)
    if (audit && Array.isArray(audit.rows ?? audit)) assert.ok(((audit.rows ?? audit) as Row[]).some(a => a.action === 'submit'))
    const e = await ok(req('POST', '/api/enquiries', SAL, { customerId: 'c1', subject: 'Cable trays', wh: 'WH-DXB-MAIN', lines: [], draft: true }))
    assert.deepEqual(e.autoSubmit, { ok: true })
    const list = await ok(req('GET', '/api/enquiries', SAL)) as unknown as Row[]
    assert.equal(list.find(x => x.id === e.id)?.status, 'Open')
    const o = await ok(req('POST', '/api/sales-orders', SAL, order()))
    assert.equal(o.status, 'draft')
  } finally { await publish('sales', {}) }
})

test('sales order off: Save confirms it; with an approval rule it is sent for approval instead', async () => {
  await publish('sales', { rules: { draft: { sales_order: false } } })
  try {
    const o = await ok(req('POST', '/api/sales-orders', SAL, order()))
    assert.equal(o.status, 'confirmed'); assert.deepEqual(o.autoSubmit, { ok: true })
    // accepting a quotation makes the order the same way
    const q = await ok(req('POST', '/api/quotations', SAL, quote()))
    await ok(req('POST', `/api/quotations/${q.id}/submit`, SAL, {}))
    const fromQ = await ok(req('POST', `/api/quotations/${q.id}/convert`, SAL, { wh: 'WH-DXB-MAIN', draft: true }))
    assert.equal(fromQ.status, 'confirmed'); assert.deepEqual(fromQ.autoSubmit, { ok: true })
    // a screen that confirms the order itself (no draft flag) is not submitted twice
    const plain = await ok(req('POST', '/api/sales-orders', SAL, { ...order(), draft: undefined }))
    assert.equal(plain.status, 'draft'); assert.equal(plain.autoSubmit, undefined)
    await publish('sales', { rules: { draft: { sales_order: false } }, approvals: [{ id: 'big', name: 'Every order', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 0 }, levels: [{ name: 'Finance', need: 'any', roles: ['finance'], users: [] }] }] })
    const h = await ok(req('POST', '/api/sales-orders', SAL, order()))
    assert.equal(h.status, 'draft')
    assert.deepEqual(h.autoSubmit, { ok: true, approval: true })
    assert.equal(h.approval?.status, 'pending')
  } finally { await publish('sales', {}) }
})

test('a refused submit keeps the Draft with the reason: an order over the customer\'s credit limit', async () => {
  const c = await ok(req('POST', '/api/customers', OWN, { name: `Draft Switch Tight Credit ${Date.now() % 100000}`, creditDays: 30, creditLimit: '1' }))
  await publish('sales', { rules: { draft: { sales_order: false } } })
  try {
    const o = await ok(req('POST', '/api/sales-orders', SAL, { ...order(), customerId: c.id }))
    assert.equal(o.status, 'draft')
    assert.equal(o.autoSubmit?.ok, false)
    assert.match(o.autoSubmit?.message ?? '', /credit/i)
    assert.match(o.autoSubmit?.message ?? '', /saved as a draft/)
  } finally { await publish('sales', {}) }
})

test('purchase request and RFQ off: one Save submits them; HR cannot raise either', async () => {
  await publish('purchase', { rules: { draft: { material_request: false, rfq: false } } })
  try {
    const mr = await ok(req('POST', '/api/material-requests', OWN, { wh: 'WH-DXB-MAIN', neededBy: today, purpose: 'Site stock', lines: [{ sku: 'LED-12', qty: 3 }], draft: true }))
    assert.equal(mr.status, 'Awaiting approval'); assert.deepEqual(mr.autoSubmit, { ok: true })
    const rfq = await ok(req('POST', '/api/rfqs', OWN, { wh: 'WH-DXB-MAIN', supplierIds: ['s1', 's2'], lines: [{ sku: 'LED-12', qty: 3 }], draft: true }))
    assert.notEqual(rfq.status, 'Draft'); assert.deepEqual(rfq.autoSubmit, { ok: true })
    assert.equal((await req('POST', '/api/rfqs', HR, { wh: 'WH-DXB-MAIN', supplierIds: ['s1', 's2'], lines: [{ sku: 'LED-12', qty: 3 }], draft: true })).statusCode, 403)
  } finally { await publish('purchase', {}) }
})

/* 22 Dec (gaps found while writing the manual): purchase orders and transfers save a Draft first, as the other documents do;
   stock counts, expense claims and leave requests are kept as posting drafts (posting-drafts.test.ts tests that side). */
const po = () => ({ supplierId: 's1', wh: 'WH-DXB-MAIN', date: today, lines: [{ sku: 'LED-12', qty: '4', unitPrice: '10' }], draft: true })
const transfer = (qty = '2') => ({ fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty }], draft: true })
const everyone = (gate: string, name: string) => [{ id: 'all', name, gate, active: true, conditions: { amountFrom: 0 }, levels: [{ name: 'Finance', need: 'any', roles: ['finance'], users: [] }] }]

test('purchase order and transfer, default: Save keeps a Draft; nothing is ordered or moved', async () => {
  const p = await ok(req('POST', '/api/purchase-orders', OWN, po()))
  assert.equal(p.status, 'draft'); assert.equal(p.autoSubmit, undefined)
  const c = await ok(req('POST', `/api/purchase-orders/${p.id}/confirm`, OWN, {}))
  assert.equal(c.status, 'open')
  const t = await ok(req('POST', '/api/transfers', OWN, transfer()))
  assert.equal(t.status, 'draft'); assert.equal(t.autoSubmit, undefined)
  assert.equal((await ok(req('POST', `/api/transfers/${t.id}/dispatch`, OWN, {}))).status, 'dispatched')
  assert.equal((await req('POST', '/api/purchase-orders', HR, po())).statusCode, 403)
  assert.equal((await req('POST', '/api/transfers', HR, transfer())).statusCode, 403)
})

test('purchase order off: Save issues it; with an approval rule it goes for approval instead', async () => {
  const off = { rules: { draft: { purchase_order: false } } }
  await publish('purchase', off)
  try {
    const p = await ok(req('POST', '/api/purchase-orders', OWN, po()))
    assert.equal(p.status, 'open'); assert.deepEqual(p.autoSubmit, { ok: true })
    await publish('purchase', { ...off, approvals: everyone('purchase_order.confirm', 'Every order') })
    const h = await ok(req('POST', '/api/purchase-orders', OWN, po()))
    assert.equal(h.status, 'draft'); assert.deepEqual(h.autoSubmit, { ok: true, approval: true })
    assert.equal(h.approval?.status, 'pending')
  } finally { await publish('purchase', {}) }
})

test('transfer off: Save dispatches it; short stock keeps the Draft with the reason; an approval rule holds it', async () => {
  const off = { rules: { draft: { transfer: false } } }
  await publish('transfer', off)
  try {
    const t = await ok(req('POST', '/api/transfers', OWN, transfer()))
    assert.equal(t.status, 'dispatched'); assert.deepEqual(t.autoSubmit, { ok: true })
    const s = await ok(req('POST', '/api/transfers', OWN, transfer('999999')))
    assert.equal(s.status, 'draft'); assert.equal(s.autoSubmit?.ok, false); assert.match(s.autoSubmit?.message ?? '', /saved as a draft/)
    await publish('transfer', { ...off, approvals: everyone('transfer.dispatch', 'Every transfer') })
    const h = await ok(req('POST', '/api/transfers', OWN, transfer()))
    assert.equal(h.status, 'draft'); assert.deepEqual(h.autoSubmit, { ok: true, approval: true })
  } finally { await publish('transfer', {}) }
})

test('a stock request: a Draft that can be changed, then submitted; with the draft off it goes to the other branch at once', async () => {
  const ask = { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', reason: 'Customer order', neededBy: today, lines: [{ sku: 'LED-12', qty: '1' }], draft: true }
  const r = await ok(req('POST', '/api/transfers/request', OWN, ask))
  assert.equal(r.status, 'draft'); assert.equal(r.kind, 'request')
  const e = await ok(req('PUT', `/api/transfers/${r.id}`, OWN, { version: r.version, date: today, fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', reason: 'Two customer orders', neededBy: today, lines: [{ sku: 'LED-12', qty: '3' }] }))
  assert.equal(e.status, 'draft'); assert.equal(e.kind, 'request'); assert.equal(e.reason, 'Two customer orders'); assert.equal(Number(e.lines[0].qty), 3)
  // the version read before that change is out of date
  assert.equal((await req('PUT', `/api/transfers/${r.id}`, OWN, { version: r.version, date: today, fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', reason: 'Late change', lines: [{ sku: 'LED-12', qty: '9' }] })).statusCode, 409)
  const sent = await ok(req('POST', `/api/transfers/${r.id}/submit-request`, OWN, {}))
  assert.equal(sent.status, 'requested')
  assert.equal(Number(sent.lines[0].requested), 3)
  await publish('transfer', { rules: { draft: { transfer: false } } })
  try {
    const q = await ok(req('POST', '/api/transfers/request', OWN, ask))
    assert.equal(q.status, 'requested'); assert.deepEqual(q.autoSubmit, { ok: true })
  } finally { await publish('transfer', {}) }
})
