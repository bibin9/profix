/* 22 Dec (client: "Draft first everywhere", configurable): the buttons on an order, an invoice and a goods receipt save a
 * draft first. The draft names the document it is made from, posts nothing until Submit, and is posted at once where
 * Process Setup switches the draft off. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WHS = ''
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const today = new Date().toISOString().slice(0, 10), WH = 'WH-DXB-MAIN'
before(async () => {
  ({ app, teardown } = await setup())
  ;[OWN, FIN, WHS] = await Promise.all(['layla', 'arjun', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
})
after(async () => teardown?.())

const save = async (cookie: string, docType: string, path: string, payload: R, form: R) => ok(req('POST', '/posting-drafts', cookie, { docType, path, payload, form, summary: { party: 'Test', text: 'x' } }))
const submit = (cookie: string, id: string) => ok(req('POST', `/posting-drafts/${id}/submit`, cookie, {}))
const stock = async (sku: string) => Number((await ok(req('GET', '/stock', OWN)) as unknown as R[]).find(r => r.sku === sku && r.wh === WH)?.onHand ?? 0)
const listed = async (id: string) => ((await ok(req('GET', '/posting-drafts', OWN))).drafts as R[]).find(d => d.id === id)
let customer: R, supplier: R
const order = async (qty: string) => { const so = await ok(req('POST', '/sales-orders', OWN, { customerId: customer.id, wh: WH, date: today, lines: [{ sku: 'LED-12', qty, unitPrice: '40' }] })); await ok(req('POST', `/sales-orders/${so.id}/confirm`, OWN, {})); return so }

test('setup', async () => {
  customer = await ok(req('POST', '/customers', OWN, { name: 'Draft First Trading', phone: '+971 4 555 0111', city: 'Dubai', creditDays: 30, creditLimit: '0' }))
  supplier = await ok(req('POST', '/suppliers', OWN, { name: 'Draft First Supplies', phone: '+971 4 555 0112', city: 'Dubai', creditDays: 30 }))
})

test('sales order: a part delivery, its invoice and its receipt are drafts of their source, posted on Submit', async () => {
  const so = await order('5'), q0 = await stock('LED-12')
  const from = { from: 'so', fromId: so.id }
  const d = (await save(OWN, 'delivery', `/sales-orders/${so.id}/deliver`, { date: today, lines: [{ lineNo: 1, qty: '2' }] }, { ...from, mode: 'dn' })).draft
  assert.equal(await stock('LED-12'), q0)
  assert.deepEqual((await listed(d.id))!.sourceIds, [so.id])
  const dn = await submit(OWN, d.id)
  assert.equal(await stock('LED-12'), q0 - 2)
  assert.match(dn.docNo, /^DN-/)
  // made from its order: not amended in place, deleted and made again
  const a = await ok(req('GET', `/posted-amend/delivery_note/${dn.docId}`, OWN))
  assert.equal(a.available, false)
  assert.match(JSON.stringify(a.problems), /made from its order/)
  const i = await submit(OWN, (await save(OWN, 'invoice', `/sales-orders/${so.id}/invoice`, { date: today, lines: [{ lineNo: 1, qty: 2 }] }, { ...from, mode: 'inv' })).draft.id)
  assert.equal(Number(i.result.total), 84)
  const pay = (await save(FIN, 'receipt', '/customer-receipts', { customerId: customer.id, date: today, bankAccount: '1110', amount: '84.00', reference: '', allocations: [{ invoiceId: i.docId, amount: '84.00' }] }, { cust: customer.id })).draft
  assert.ok((await listed(pay.id))!.sourceIds.includes(i.docId))
  await submit(FIN, pay.id)
  assert.equal(Number((await ok(req('GET', `/sales-invoices/${i.docId}`, OWN))).outstanding), 0)
})

test('an invoice whose goods follow: its delivery note is a draft too; the lines can be changed before Submit', async () => {
  const v = await ok(req('POST', '/sales-invoices', OWN, { customerId: customer.id, wh: WH, date: today, deliver: false, lines: [{ sku: 'LED-12', qty: 3, unitPrice: '40' }] }))
  const q0 = await stock('LED-12'), path = `/sales-invoices/${v.id}/deliver`, form = { from: 'invoice', fromId: v.id }
  const d = (await save(OWN, 'delivery', path, { date: today, lines: [{ lineNo: 1, qty: '3' }] }, form)).draft
  await ok(req('PUT', `/posting-drafts/${d.id}`, OWN, { docType: 'delivery', path, payload: { date: today, lines: [{ lineNo: 1, qty: '1' }] }, form, summary: { party: '', text: '' }, version: d.version }))
  assert.match((await submit(OWN, d.id)).docNo, /^DN-/)
  assert.equal(await stock('LED-12'), q0 - 1)
  // the role that receives goods but does not sell is not offered it
  const no = await req('POST', '/posting-drafts', FIN, { docType: 'delivery', path, payload: { date: today }, form, summary: { party: '', text: '' } })
  assert.equal(no.statusCode === 200 ? ((no.json() as R).draft.actions as string[]).includes('submit') : false, false)
})

test('purchase order: the receipt is a draft; submitted twice it is received once', async () => {
  const po = await ok(req('POST', '/purchase-orders', OWN, { supplierId: supplier.id, wh: WH, date: today, expectedDate: today, lines: [{ sku: 'SWT-1G', qty: '4', unitPrice: '7' }] }))
  if (po.status === 'draft') await ok(req('POST', `/purchase-orders/${po.id}/confirm`, OWN, {}))
  const q0 = await stock('SWT-1G')
  const d = (await save(OWN, 'grn', `/purchase-orders/${po.id}/receive`, { date: today, lines: [{ lineNo: 1, qty: '3' }] }, { from: 'po', fromId: po.id })).draft
  assert.equal(await stock('SWT-1G'), q0)
  assert.deepEqual((await listed(d.id))!.sourceIds, [po.id])
  const g1 = await submit(OWN, d.id)
  // the receipt itself, not its order
  assert.match(g1.docNo, /^GRN-/); assert.notEqual(g1.docId, po.id)
  assert.equal((await req('POST', `/posting-drafts/${d.id}/submit`, OWN, {})).statusCode, 409)
  assert.equal(await stock('SWT-1G'), q0 + 3)
  // the bill of goods received without an order names its receipt
  const g = await ok(req('POST', '/goods-receipts', OWN, { supplierId: supplier.id, wh: WH, deliveryNote: '', lines: [{ sku: 'SWT-1G', qty: '2', unitCost: '7' }] }))
  const b = (await save(FIN, 'bill', '/purchase-bills', { supplierId: supplier.id, supplierInvoiceNo: 'DF-1', date: today, lines: [{ receiptId: g.id, receiptLineNo: 1, qty: '2', unitPrice: '7' }] }, { from: 'grn', fromId: g.id })).draft
  assert.ok((await listed(b.id))!.sourceIds.includes(g.id))
  assert.ok(WHS)
})
