import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/** Each transaction's own history (audit log on the document), by role and branch. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type H = { at: string; action: string; entity: string; userName: string | null; roleName: string | null; before: unknown; after: Record<string, unknown> | null; fromDoc?: { kind: string; id: string; docNo: string }; stamp?: true }
const hist = async (kind: string, id: string, who: string) => { const r = await get(`/api/history/${kind}/${id}`, who); assert.equal(r.statusCode, 200, r.body); return r.json() as H[] }

let quote = '', so = '', soNo = '', inv = '', invNo = '', rct = ''

test('a quotation, its order, invoice and receipt each show who did what, in which role, oldest first', async () => {
  const q = await send('POST', '/api/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 10 }] }, SAL)
  assert.equal(q.statusCode, 200, q.body); quote = q.json().id
  const c = await send('POST', `/api/quotations/${quote}/convert`, { wh: 'WH-DXB-MAIN' }, SAL)
  assert.equal(c.statusCode, 200, c.body); so = c.json().id; soNo = c.json().docNo
  assert.equal((await send('POST', `/api/sales-orders/${so}/confirm`, {}, SAL)).statusCode, 200)
  // 9 Dec: the delivery note goes out from the order first (the Owner here), then sales invoices what went out
  assert.equal((await send('POST', `/api/sales-orders/${so}/deliver`, {}, OWN)).statusCode, 200)
  const i = await send('POST', `/api/sales-orders/${so}/invoice`, {}, SAL)
  assert.equal(i.statusCode, 200, i.body); inv = i.json().id; invNo = i.json().docNo
  const r = await send('POST', '/api/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: '100', allocations: [{ invoiceId: inv, amount: '100' }] }, FIN)
  assert.equal(r.statusCode, 200, r.body); rct = r.json().id

  const qh = await hist('quotation', quote, SAL)
  assert.deepEqual(qh.filter(h => !h.fromDoc).map(h => h.action), ['create', 'convert'])
  assert.equal(qh[0]!.userName, 'Aisha Karim'); assert.equal(qh[0]!.roleName, 'Sales')
  // the order that came from it shows too, as its own document
  assert.ok(qh.some(h => h.fromDoc?.kind === 'sales_order' && h.fromDoc.docNo === soNo))

  const sh = await hist('sales_order', so, SAL)
  const own = sh.filter(h => !h.fromDoc).map(h => h.action)
  assert.deepEqual(own, ['create', 'confirm', 'deliver', 'invoice'])
  // the status change keeps before and after
  const conf = sh.find(h => h.action === 'confirm' && !h.fromDoc)!
  assert.deepEqual(conf.before, { status: 'draft' }); assert.equal(conf.after!.status, 'confirmed')
  for (let k = 1; k < sh.length; k++) assert.ok(sh[k - 1]!.at <= sh[k]!.at, 'oldest first')

  // the invoice: posted by sales, paid by finance (finance sees the receipt), the order it came from
  const ih = await hist('sales_invoice', inv, FIN)
  assert.ok(ih.some(h => h.action === 'post' && !h.fromDoc && h.userName === 'Aisha Karim'))
  assert.ok(ih.some(h => h.fromDoc?.kind === 'customer_receipt' && h.action === 'post' && h.roleName === 'Finance Manager'))
  assert.ok(ih.some(h => h.fromDoc?.kind === 'sales_order' && h.action === 'invoice'))
  // sales may open receipts too (as on the invoice screen), so it sees the same payment
  assert.ok((await hist('sales_invoice', inv, SAL)).some(h => h.fromDoc?.kind === 'customer_receipt'))

  const rh = await hist('customer_receipt', rct, FIN)
  assert.equal(rh.filter(h => !h.fromDoc)[0]!.action, 'post')
  assert.ok(rh.some(h => h.fromDoc?.docNo === invNo))
})

test('only roles that may open the document see its history; another branch reads as not found', async () => {
  // HR has no sales; the warehouse supervisor has no finance (journals); a Dubai receipt is outside the Sharjah storekeeper's branch
  assert.equal((await get(`/api/history/sales_invoice/${inv}`, HR)).statusCode, 403)
  assert.equal((await get(`/api/history/journal/any`, WH)).statusCode, 403)
  assert.equal((await get(`/api/history/customer_receipt/${rct}`, WH)).statusCode, 404)
  assert.equal((await get(`/api/history/sales_order/${so}`, OWN)).statusCode, 200)
  // a Sharjah order: the Dubai and Abu Dhabi salesperson gets not found, the Sharjah storekeeper may not open sales orders of Dubai
  const o = await send('POST', '/api/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN)
  assert.equal(o.statusCode, 200, o.body)
  assert.equal((await get(`/api/history/sales_order/${o.json().id}`, SAL)).statusCode, 404)
  assert.equal((await get(`/api/history/sales_order/${o.json().id}`, WH)).statusCode, 200)
  assert.equal((await get(`/api/history/sales_order/${so}`, WH)).statusCode, 404)
  // unknown kind or document
  assert.equal((await get('/api/history/user/u1', OWN)).statusCode, 400)
  assert.equal((await get('/api/history/sales_order/nope', OWN)).statusCode, 404)
  assert.equal((await get(`/api/history/sales_order/${so}`, '')).statusCode, 401)
})

test('entries from a document the user may not open are left out', async () => {
  // a PO and its bill: the warehouse supervisor (procurement view, no finance) sees the PO but not the bill's steps
  const po = await send('POST', '/api/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 5, unitPrice: 20 }] }, OWN)
  assert.equal(po.statusCode, 200, po.body)
  const id = po.json().id
  assert.equal((await send('POST', `/api/purchase-orders/${id}/confirm`, {}, OWN)).statusCode, 200)
  const rc = await send('POST', `/api/purchase-orders/${id}/receive`, { lines: [{ lineNo: 1, qty: 5 }] }, WH)
  assert.equal(rc.statusCode, 200, rc.body)
  const b = await send('POST', '/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'S-H-1', poId: id, lines: [{ poLineNo: 1, qty: 5 }] }, FIN)
  assert.equal(b.statusCode, 200, b.body)
  const fin = await hist('purchase_order', id, FIN)
  assert.ok(fin.some(h => h.fromDoc?.kind === 'purchase_bill'))
  assert.ok(fin.some(h => h.action === 'receive' && h.userName === 'Yousuf Rahman'))
  const wh = await hist('purchase_order', id, WH)
  assert.ok(wh.some(h => h.action === 'receive'))
  assert.ok(!wh.some(h => h.fromDoc?.kind === 'purchase_bill'), 'no bill steps for a role without finance')
})

test('the role kept is the one at the time; documents with no trail show their stamp', async () => {
  const a = await owner.query(`SELECT role_id FROM audit_log WHERE entity='quotation' AND entity_id=$1 AND action='create'`, [quote])
  assert.equal(a.rows[0].role_id, 'sales')
  // an opening-stock or sample document posted with no trail entry still says who posted it
  const j = (await owner.query(`SELECT id, posted_by FROM journal WHERE company_id='marwa' AND posted_by IS NOT NULL AND NOT EXISTS (SELECT 1 FROM audit_log x WHERE x.entity='journal' AND x.entity_id=journal.id) LIMIT 1`)).rows[0]
  if (j) {
    const h = await hist('journal', j.id, FIN)
    assert.ok(h.some(x => x.stamp && x.action === 'post'))
  }
  // a manual journal is opened by its source id on the screens: the same history either way
  const jv = await send('POST', '/api/journals', { date: new Date().toISOString().slice(0, 10), narration: 'History check', branchId: 'BR-DXB', lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] }, FIN)
  assert.equal(jv.statusCode, 200, jv.body)
  const jh = await hist('journal', jv.json().sourceId, FIN)
  assert.equal(jh.filter(x => x.action === 'post').length, 1); assert.equal(jh[0]!.roleName, 'Finance Manager')
  // payroll covers every branch: only users with all branches
  assert.equal((await get('/api/history/payroll_run/none', HR)).statusCode, 404)
})

test('17 Dec: a goods receipt shows who received it and in which role; HR is refused, another branch reads as not found', async () => {
  const day = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10)
  const po = await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', date: day, lines: [{ sku: 'LED-06', qty: '2', unitPrice: '12' }] }, OWN)
  assert.equal(po.statusCode, 200, po.body)
  const poId = po.json().id as string
  await send('POST', `/api/purchase-orders/${poId}/confirm`, {}, FIN)
  const rcv = await send('POST', `/api/purchase-orders/${poId}/receive`, {}, OWN)
  assert.equal(rcv.statusCode, 200, rcv.body)
  const list = (await get('/api/goods-receipts', OWN)).json() as { id: string; poId?: string; po_id?: string }[]
  const g = list.find(x => (x.poId ?? x.po_id) === poId) ?? list[0]!
  const gh = await hist('goods_receipt', g.id, OWN)
  const own = gh.filter(h => !h.fromDoc)
  assert.ok(own.some(h => h.action === 'post' && h.userName === 'Layla Haddad' && h.roleName === 'Owner'), JSON.stringify(own))
  assert.equal((await get(`/api/history/goods_receipt/${g.id}`, HR)).statusCode, 403)
  assert.equal((await get(`/api/history/goods_receipt/${g.id}`, WH)).statusCode, 404) // Sharjah storekeeper, Dubai store
})
