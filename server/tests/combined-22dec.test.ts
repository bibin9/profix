/* Combined regression of the 21-22 Dec changes: what the audit found and fixed on the server. Amending a goods receipt, a
 * bill and a supplier payment; the invoice number of a deleted bill; a return's draft pointing at its credit note; who may
 * see and submit a draft; documents over several orders are edited in place (27 Dec); History on a post-dated cheque. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WHS = '', HR = ''
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
// the company's own day (Dubai), which is a day ahead of UTC from 8 pm UTC
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const WH = 'WH-DXB-MAIN'

before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WHS = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const stock = async (sku: string, wh: string) => Number((await ok(req('GET', '/stock', OWN)) as unknown as R[]).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
const draft = async (cookie: string, docType: string, path: string, payload: R, form: R = {}) => (await ok(req('POST', '/posting-drafts', cookie, { docType, path, payload, form, summary: { party: 'Test', amount: '10', date: today, text: docType } }))).draft as R
const submit = (cookie: string, id: string) => ok(req('POST', `/posting-drafts/${id}/submit`, cookie, {}))
const amend = (cookie: string, type: string, id: string, docType: string, path: string, payload: R) => req('POST', `/posted-amend/${type}/${id}`, cookie, { docType, path, payload, form: {}, reason: 'Entered wrong', summary: { party: 'Test', amount: '10', text: 'amended' } })
let supplier: R, customer: R
test('setup: a supplier and a customer', async () => {
  supplier = await ok(req('POST', '/suppliers', OWN, { name: 'Combined Check Supplies', phone: '+971 4 555 0101', city: 'Dubai', creditDays: 30 }))
  customer = await ok(req('POST', '/customers', OWN, { name: 'Combined Check Trading', phone: '+971 4 555 0102', city: 'Dubai', creditDays: 30, creditLimit: '0' }))
})

test('a goods receipt, a bill and a supplier payment are each amended on their own number', async () => {
  const q0 = await stock('SWT-1G', WH)
  const g = { supplierId: supplier.id, wh: WH, deliveryNote: 'DN-1', lines: [{ sku: 'SWT-1G', qty: '6', unitCost: '7' }] }
  const s1 = await submit(OWN, (await draft(OWN, 'grn', '/goods-receipts', g)).id)
  const a1 = await ok(amend(OWN, 'goods_receipt', s1.docId, 'grn', '/goods-receipts', { ...g, lines: [{ sku: 'SWT-1G', qty: '4', unitCost: '7' }] }))
  assert.equal(a1.docNo, s1.docNo)
  assert.equal(await stock('SWT-1G', WH), q0 + 4)

  const b = (unitPrice: string) => ({ supplierId: supplier.id, supplierInvoiceNo: 'CC-501', date: today, branchId: 'BR-DXB', notes: '', lines: [{ account: '6200', qty: '1', unitPrice, description: '' }] })
  const s2 = await submit(FIN, (await draft(FIN, 'bill', '/purchase-bills', b('200'))).id)
  // the bill keeps the supplier's own invoice number while it is amended
  const a2 = await ok(amend(FIN, 'purchase_bill', s2.docId, 'bill', '/purchase-bills', b('220')))
  assert.equal(a2.docNo, s2.docNo)
  const pay = (amount: string) => ({ supplierId: supplier.id, date: today, amount, bankAccount: '1110', reference: '', allowOverdraft: true, allocations: [{ billId: a2.docId, amount }] })
  const s3 = await submit(OWN, (await draft(OWN, 'supplier_payment', '/supplier-payments', pay('100'))).id)
  const a3 = await ok(amend(OWN, 'supplier_payment', s3.docId, 'supplier_payment', '/supplier-payments', pay('80')))
  assert.equal(a3.docNo, s3.docNo)
  // a draft amended keeps a readable line in the lists, never raw JSON
  const d = (await owner.query<{ summary: string }>(`SELECT summary FROM posting_draft WHERE submitted_doc_id=$1`, [a3.docId])).rows[0]!
  assert.equal(d.summary, 'amended')
})

test('the supplier invoice number of a deleted bill can be entered again; a live one still cannot', async () => {
  const b = { supplierId: supplier.id, supplierInvoiceNo: 'CC-777', date: today, branchId: 'BR-DXB', notes: '', lines: [{ account: '6200', qty: '1', unitPrice: '50', description: '' }] }
  const s = await submit(FIN, (await draft(FIN, 'bill', '/purchase-bills', b)).id)
  assert.equal((await req('POST', '/purchase-bills', FIN, b)).statusCode, 409)
  await ok(req('POST', `/posted-delete/purchase_bill/${s.docId}`, FIN, { reason: 'Entered twice' }))
  await ok(req('POST', '/purchase-bills', FIN, b))
})

test('a sales return submitted from a draft answers with its credit note, not the invoice', async () => {
  const inv = await ok(req('POST', '/sales-invoices', OWN, { customerId: customer.id, wh: WH, date: today, deliver: true, lines: [{ sku: 'LED-12', qty: '2', unitPrice: '40' }] }))
  const s = await submit(FIN, (await draft(FIN, 'credit_note', `/sales-invoices/${inv.id}/credit-note`, { reason: 'Damaged', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })).id)
  assert.match(s.docNo, /^CN-/)
  assert.notEqual(s.docId, inv.id)
})

test('who sees and submits a draft: the posting\'s own rule, in the branches the person works in, stock cost never to Sales', async () => {
  const mk = async (wh: string) => ({
    invoice: await draft(OWN, 'invoice', '/sales-invoices', { customerId: customer.id, wh, date: today, deliver: true, lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }] }),
    delivery: await draft(OWN, 'delivery', '/delivery-notes', { customerId: customer.id, wh, date: today, lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }] }),
    grn: await draft(OWN, 'grn', '/goods-receipts', { supplierId: supplier.id, wh, deliveryNote: '', lines: [{ sku: 'LED-12', qty: '1', unitCost: '21.37' }] }),
    stock_entry: await draft(OWN, 'stock_entry', '/adjustments', { wh, reason: 'Count', kind: 'in', lines: [{ sku: 'LED-12', qty: '1', unitCost: '21.37' }] }),
  }) as Record<string, R>
  const dxb = await mk(WH), shj = await mk('WH-SHJ')
  const look = async (cookie: string, d: R) => {
    const r = await req('GET', `/posting-drafts/${d.id}`, cookie)
    const listed = (await ok(req('GET', '/posting-drafts', cookie))).drafts.some((x: R) => x.id === d.id)
    assert.equal(listed, r.statusCode === 200, 'the list and the draft agree')
    return r.statusCode === 200 ? { submit: (r.json() as R).actions.includes('submit'), body: r.body } : null
  }
  const want: [string, string, Record<string, R>, Record<string, boolean | null>][] = [
    ['Finance', FIN, dxb, { invoice: true, delivery: false, grn: false, stock_entry: false }],
    ['Sales', SAL, dxb, { invoice: true, delivery: false, grn: null, stock_entry: false }],
    ['Sales, another branch', SAL, shj, { invoice: null, delivery: null, grn: null, stock_entry: null }],
    ['Warehouse', WHS, shj, { invoice: false, delivery: true, grn: true, stock_entry: true }],
    ['Warehouse, another branch', WHS, dxb, { invoice: null, delivery: null, grn: null, stock_entry: null }],
    ['HR', HR, dxb, { invoice: null, delivery: null, grn: null, stock_entry: null }],
  ]
  for (const [who, cookie, set, w] of want) for (const [t, may] of Object.entries(w)) {
    const l = await look(cookie, set[t]!)
    assert.equal(l ? l.submit : null, may, `${who}: ${t}`)
    if (who === 'Sales' && l) assert.ok(!l.body.includes('21.37'), `Sales sees no cost on the ${t} draft`)
  }
  // Submit is offered to Sales on its direct invoice because the posting takes it: the goods stay for the warehouse
  assert.match((await submit(SAL, dxb.invoice!.id)).docNo, /^INV-/)
})

test('a document made over several orders is edited on its own number (27 Dec)', async () => {
  const po = async (sku: string) => { const o = await ok(req('POST', '/purchase-orders', OWN, { supplierId: supplier.id, wh: WH, date: today, lines: [{ sku, qty: 3, unitPrice: '9' }] })); await ok(req('POST', `/purchase-orders/${o.id}/confirm`, OWN, {})); return o }
  const a = await po('SWT-1G'), b = await po('SKT-13A')
  const payload = { poIds: [a.id, b.id], deliveryNote: '', lines: [{ poId: a.id, lineNo: 1, qty: '3' }, { poId: b.id, lineNo: 1, qty: '3' }] }
  const s = await submit(OWN, (await draft(OWN, 'grn', '/goods-receipts', payload, { multi: true })).id)
  const c = await ok(req('GET', `/posted-amend/goods_receipt/${s.docId}`, OWN))
  assert.equal(c.available, true, JSON.stringify(c.problems))
  const r = await ok(amend(OWN, 'goods_receipt', s.docId, 'grn', '/goods-receipts', { ...payload, lines: [{ poId: a.id, lineNo: 1, qty: '2' }, { poId: b.id, lineNo: 1, qty: '3' }] }))
  assert.equal(r.result.docNo, s.docNo)
})

test('Finance keeps a draft of an invoice over several orders, as it may raise one', async () => {
  const so = async (sku: string) => { const o = await ok(req('POST', '/sales-orders', OWN, { customerId: customer.id, wh: WH, lines: [{ sku, qty: '1' }] })); await ok(req('POST', `/sales-orders/${o.id}/confirm`, OWN, {})); await ok(req('POST', `/sales-orders/${o.id}/deliver`, OWN, { date: today })); return o }
  const a = await so('LED-12'), b = await so('SKT-13A')
  const d = await draft(FIN, 'invoice', '/sales-orders/invoice-many', { date: today, orders: [a, b].map(o => ({ soId: o.id, lines: [{ lineNo: 1, qty: '1' }] })) }, { multi: true })
  assert.ok(d.actions.includes('submit'))
  assert.match((await submit(FIN, d.id)).docNo, /^INV-/)
})

test('a post-dated cheque has its History', async () => {
  const inv = await ok(req('POST', '/sales-invoices', OWN, { customerId: customer.id, wh: WH, date: today, deliver: true, lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }] }))
  const c = await ok(req('POST', '/pdcs/receive', FIN, { customerId: customer.id, amount: '40', chequeNo: '000771', bankName: 'Mashreq', chequeDate: new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10), allocations: [{ invoiceId: inv.id, amount: '40' }] }))
  assert.equal((await req('GET', `/history/pdc/${c.id}`, FIN)).statusCode, 200)
})
