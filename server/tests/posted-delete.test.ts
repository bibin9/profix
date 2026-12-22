import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* BR-105 (20 Dec): a posted document deleted on its own, with a reason, by the Owner or Finance only. Its stock and ledger
   entries are reversed (stock, customer balance and the trial balance read as before it), the sales order it came from is
   open to invoice again, the number is not given out again, and Deleted documents keeps the record. Refused while a later
   document was made from it (naming it), without a reason, and for Sales and the warehouse. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const WHS = 'WH-DXB-MAIN'
const onHand = async (sku: string) => Number(((await ok(req('GET', `/api/stock?sku=${sku}&wh=${WHS}`, OWN))) as R[])[0]?.onHand ?? 0)
const tb = async () => { const r = await ok(req('GET', '/api/trial-balance', OWN)); const rows = (r.rows ?? r) as R[]; return Object.fromEntries(rows.map(x => [x.code, (Number(x.debit) - Number(x.credit)).toFixed(2)])) }
const custOwes = async () => { const r = (await ok(req('GET', '/api/customers', OWN))) as R[] | R; const list = (Array.isArray(r) ? r : r.rows) as R[]; return String(list.find(x => x.id === 'c1')?.balance ?? '') }

test('an invoice with a receipt made from it is refused, naming the receipt; Sales and the warehouse are refused', async () => {
  const inv = await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: WHS, date: today(), deliver: true, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] }))
  const rct = await ok(req('POST', '/api/customer-receipts', FIN, { customerId: 'c1', date: today(), bankAccount: '1110', amount: '10', allocations: [{ invoiceId: inv.id, amount: '10' }] }))
  const g = await ok(req('GET', `/api/posted-delete/sales_invoice/${inv.id}`, FIN))
  assert.ok(g.problems.some((x: R) => x.text.includes(rct.docNo)), JSON.stringify(g.problems))
  const r = await req('POST', `/api/posted-delete/sales_invoice/${inv.id}`, FIN, { reason: 'wrong customer' })
  assert.equal(r.statusCode, 409, r.body)
  for (const c of [SAL, WH]) {
    assert.equal((await req('GET', `/api/posted-delete/sales_invoice/${inv.id}`, c)).statusCode, 403)
    assert.equal((await req('POST', `/api/posted-delete/sales_invoice/${inv.id}`, c, { reason: 'wrong customer' })).statusCode, 403)
    assert.ok(!(await ok(req('GET', `/api/records/sales_invoice/${inv.id}/dependents`, c))).withReason)
  }
  // the receipt itself has nothing made from it: Finance deletes it, then the invoice
  await ok(req('POST', `/api/posted-delete/customer_receipt/${rct.id}`, FIN, { reason: 'Entered against the wrong invoice' }))
  // the delivery made with it is now the only later document named
  const after = await ok(req('GET', `/api/posted-delete/sales_invoice/${inv.id}`, FIN))
  assert.ok(after.problems.length === 1 && after.problems[0].text.startsWith('Delivery note'), JSON.stringify(after.problems))
})

test('Finance deletes a posted invoice with a reason: stock, the customer balance and the ledger read as before it; the number is not reused', async () => {
  const s0 = await onHand('LED-12'), t0 = await tb(), b0 = await custOwes()
  const inv = await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: WHS, date: today(), deliver: true, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '45' }] }))
  assert.equal(await onHand('LED-12'), s0 - 2)
  const chk = await ok(req('GET', `/api/records/sales_invoice/${inv.id}/dependents`, FIN))
  assert.equal(chk.withReason, true)
  // the delivery made with it comes first
  const g = await ok(req('GET', `/api/posted-delete/sales_invoice/${inv.id}`, FIN))
  const dn = inv.delivery
  if (dn) {
    assert.ok(g.problems.some((x: R) => x.text.includes(dn.docNo)))
    assert.equal((await req('POST', `/api/posted-delete/delivery_note/${dn.id}`, FIN, { reason: 'x' })).statusCode, 400) // reason too short
    await ok(req('POST', `/api/posted-delete/delivery_note/${dn.id}`, FIN, { reason: 'Invoice raised in error' }))
    assert.equal(await onHand('LED-12'), s0)
  }
  const pv = await ok(req('GET', `/api/posted-delete/sales_invoice/${inv.id}`, FIN))
  assert.deepEqual(pv.problems, [])
  assert.equal(pv.impact.parties[0].change, `-${inv.total}`)
  const d = await ok(req('POST', `/api/posted-delete/sales_invoice/${inv.id}`, FIN, { reason: 'Invoice raised in error' }))
  assert.ok(d.docNo.startsWith('DEL-'))
  assert.equal(await onHand('LED-12'), s0)
  assert.deepEqual(await tb(), t0)
  assert.equal(await custOwes(), b0)
  assert.equal((await req('GET', `/api/sales-invoices/${inv.id}`, OWN)).statusCode, 404)
  const del = await ok(req('GET', '/api/deleted-documents', FIN))
  assert.ok(del.rows.some((x: R) => x.reason === 'Invoice raised in error' && x.docs.some((y: R) => y.no === inv.docNo)))
  const next = await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: WHS, date: today(), lines: [{ sku: 'LED-12', qty: 1, unitPrice: '45' }] }))
  assert.notEqual(next.docNo, inv.docNo)
})

test('a supplier bill deleted by the Owner: the ledger reads as before it', async () => {
  const t0 = await tb()
  const bill = await ok(req('POST', '/api/purchase-bills', OWN, { supplierId: 's1', supplierInvoiceNo: `SUP-${Date.now()}`, date: today(), branchId: 'BR-DXB', lines: [{ account: '6700', description: 'Office supplies', qty: 1, unitPrice: '100' }] }))
  await ok(req('POST', `/api/posted-delete/purchase_bill/${bill.id}`, OWN, { reason: 'Duplicate of the supplier invoice' }))
  assert.deepEqual(await tb(), t0)
})
