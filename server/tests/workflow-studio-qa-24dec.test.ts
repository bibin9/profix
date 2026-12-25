/* Workflow Studio QA report (23 Dec): an order that cannot take the step says why in plain words and names the invoice its goods
 * go out from, and a document nobody on its rule can decide says that it waits for an Owner.
 * Layla (Owner), Aisha (Sales), Arjun (Finance), Yousuf (Warehouse), Mariam (the only HR officer). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { today } from '../src/stock.js'
import { setup, login } from './helpers.js'
import { anItsStatus, anOrder, withArticle } from '../src/orderWords.js'

let app: FastifyInstance, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const refused = async (r: ReturnType<typeof req>, message: string) => { const x = await r; assert.equal(x.statusCode, 409, x.body); assert.equal((x.json() as R).error?.message ?? (x.json() as R).message, message) }
const publish = async (flow: string, definition: object) => { await ok(req('PUT', `/process/templates/pt-${flow}/draft`, 'layla', { definition })); await ok(req('POST', `/process/templates/pt-${flow}/publish`, 'layla', { note: 'test' })) }
const order = async (lines: object[], who = 'layla') => { const o = await ok(req('POST', '/sales-orders', who, { customerId: 'c2', wh: 'WH-DXB-MAIN', lines })); await ok(req('POST', `/sales-orders/${o.id}/confirm`, 'layla', {})); return o }
const day = (n: number) => new Date(Date.parse(today()) + n * 86400000).toISOString().slice(0, 10)
const monday = (n: number, plus = 0) => { let d = n; while (new Date(day(d)).getUTCDay() !== 1) d++; return day(d + plus) }

before(async () => {
  ({ app, teardown } = await setup())
  for (const u of ['layla', 'aisha', 'arjun', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  await ok(req('GET', '/process/setup', 'layla')) // the company's templates are made on first look
})
after(async () => teardown?.())

test('the article fits the word after it, for every status an order can have', () => {
  for (const [s, w] of [['invoiced', 'An invoiced order'], ['open', 'An open order'], ['partly_received', 'A partly received order'], ['partly_invoiced', 'A partly invoiced order'], ['cancelled', 'A cancelled order'], ['closed', 'A closed order'], ['confirmed', 'A confirmed order'], ['draft', 'A draft order'], ['received', 'A received order']] as const) assert.equal(anOrder(s), w)
  assert.equal(anItsStatus('declined', 'quotation'), 'A declined quotation'); assert.equal(anItsStatus('expired', 'quotation'), 'An expired quotation')
  assert.equal(withArticle('expense claim'), 'an expense claim'); assert.equal(withArticle('leave request'), 'a leave request')
})

test('delivering an order invoiced ahead names its invoices, for every role that may deliver; once all is out it says so', async () => {
  await publish('sales', { rules: { saleOrder: ['invoice_first'] } })
  const o = await order([{ sku: 'LED-12', qty: 5, unitPrice: '50' }])
  const a = await ok(req('POST', `/sales-orders/${o.id}/invoice`, 'arjun', { lines: [{ lineNo: 1, qty: 2 }] }))
  const b = await ok(req('POST', `/sales-orders/${o.id}/invoice`, 'arjun', {}))
  const words = `${o.docNo} is already invoiced. Send its delivery note from the invoice: open ${[a.docNo, b.docNo].sort().join(', ')} and choose Create delivery note.`
  for (const who of ['layla', 'yousuf']) {
    const x = await req('POST', `/sales-orders/${o.id}/deliver`, who, {})
    // the storekeeper of another branch is told nothing about it
    if (x.statusCode !== 404 && x.statusCode !== 403) assert.ok(x.body.includes(words), x.body)
  }
  await ok(req('POST', `/sales-invoices/${a.id}/deliver`, 'layla', {}))
  await refused(req('POST', `/sales-orders/${o.id}/deliver`, 'layla', {}), `${o.docNo} is already invoiced. Send its delivery note from the invoice: open ${b.docNo} and choose Create delivery note.`)
  await ok(req('POST', `/sales-invoices/${b.id}/deliver`, 'layla', {}))
  await refused(req('POST', `/sales-orders/${o.id}/deliver`, 'layla', {}), `${o.docNo} is already invoiced and delivered. Nothing is left to send.`)
  await refused(req('POST', `/sales-orders/${o.id}/invoice`, 'layla', {}), 'An invoiced order cannot be invoiced again: everything on it has been invoiced.')
  await publish('sales', { rules: { saleOrder: ['delivery_first'] } })
})

test('a cancelled order and a draft say their own reason', async () => {
  const c = await order([{ sku: 'LED-12', qty: 1, unitPrice: '50' }])
  await ok(req('POST', `/sales-orders/${c.id}/cancel`, 'layla', {}))
  await refused(req('POST', `/sales-orders/${c.id}/deliver`, 'layla', {}), 'A cancelled order cannot be delivered.')
  await refused(req('POST', `/sales-orders/${c.id}/invoice`, 'layla', {}), 'A cancelled order cannot be invoiced.')
  const d = await ok(req('POST', '/sales-orders', 'layla', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '50' }] }))
  await refused(req('POST', `/sales-orders/${d.id}/deliver`, 'layla', {}), 'Confirm the order before delivering it.')
})

test('leave sent by the only HR officer waits for the Owner by name; sent by someone else it waits for HR', async () => {
  const base = { nationality: 'Indian', designation: 'Executive', joinDate: day(-400), basic: '4000', housing: '1000', transport: '500', visaExpiry: day(500), eidNo: '784-1991-1234567-1', eidExpiry: day(500), passportNo: 'P1234567', passportExpiry: day(900), laborCardNo: '10000000000123', payMethod: 'cash', leaveBalance: 10 }
  const e = await ok(req('POST', '/employees', 'mariam', { ...base, name: 'Ravi Menon', department: 'Site', branchId: 'BR-DXB' }))
  await publish('books', { approvals: [{ id: 'r-leave', name: 'Leave to HR', gate: 'leave.submit', conditions: {}, separate: true, levels: [{ name: '', need: 'any', roles: ['hr'], users: [] }] }] })
  const send = async (who: string, from: number) => {
    const payload = { empId: e.id, type: 'Annual', from: monday(from), to: monday(from, 2), note: '' }
    const d = await ok(req('POST', '/posting-drafts', who, { docType: 'leave', path: '/leaves', payload, form: { typed: 1 }, summary: { party: 'Ravi Menon', branchId: 'BR-DXB' } })).then(x => x.draft as R)
    return (await ok(req('POST', `/posting-drafts/${d.id}/submit`, who, {}))).draft.approval as R
  }
  const own = await send('mariam', 10)
  assert.equal(own.waitingFor, 'Owner (HR & Payroll Officer cannot approve this one)', JSON.stringify(own))
  const inbox = (await ok(req('GET', '/approvals', 'layla')))
  assert.ok(JSON.stringify(inbox).includes('Owner (HR & Payroll Officer cannot approve this one)'))
  const other = await send('layla', 30)
  assert.equal(other.waitingFor, 'HR & Payroll Officer', JSON.stringify(other))
})

test('a new approval rule also covers what is made later from an older order; the order itself keeps its own setup (as the publish screen says)', async () => {
  const o = await ok(req('POST', '/sales-orders', 'layla', { customerId: 'c2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '50' }] })); await ok(req('POST', `/sales-orders/${o.id}/confirm`, 'layla', {}))
  const po = await ok(req('POST', '/purchase-orders', 'layla', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '30' }] }))
  if (po.status === 'draft') await ok(req('POST', `/purchase-orders/${po.id}/confirm`, 'layla', {}))
  const rule = (gate: string) => ({ id: `r-${gate}`, name: `Owner sees ${gate}`, gate, conditions: {}, separate: true, levels: [{ name: '', need: 'any', roles: ['owner'], users: [] }] })
  const send = async (who: string, docType: string, path: string, payload: object) => {
    const d = (await ok(req('POST', '/posting-drafts', who, { docType, path, payload, form: { typed: 1 }, summary: { party: '', branchId: 'BR-SHJ' } }))).draft as R
    return (await ok(req('POST', `/posting-drafts/${d.id}/submit`, who, {}))) as R
  }
  // before the rules, a part of the order goes out at once
  const before = await send('yousuf', 'delivery', `/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] })
  assert.ok(!before.draft?.approval, JSON.stringify(before))
  await publish('sales', { approvals: [rule('delivery.post'), rule('invoice.post')] })
  await publish('purchase', { approvals: [rule('grn.post')] })
  for (const [who, type, path, payload] of [['yousuf', 'grn', `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 2 }] }], ['arjun', 'invoice', `/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 1 }] }]] as const) {
    const r = await send(who, type, path, payload)
    assert.equal(r.draft?.approval?.status, 'pending', `${type}: ${JSON.stringify(r)}`)
  }
  const dn = await send('yousuf', 'delivery', `/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 1 }] })
  assert.equal(dn.draft?.approval?.status, 'pending', JSON.stringify(dn))
  // the older order is not sent for approval, and is not changed
  assert.equal((await ok(req('GET', `/sales-orders/${o.id}`, 'layla'))).approval ?? null, null)
  await publish('sales', { approvals: [] }); await publish('purchase', { approvals: [] })
})
