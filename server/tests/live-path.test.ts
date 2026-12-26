import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

/* Workflow Studio, live path: where one document stands in its process, for whoever may open it. */

let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', BM = '', SAL2 = '', FIN2 = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const refused = async (p: ReturnType<typeof send>, status: number, re?: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); if (re) assert.match((r.json() as Row).message, re) }
const ids: Record<string, string> = {}

before(async () => {
  ({ app, db, owner, teardown } = await setup() as never)
  void db
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']], ['nadia', 'Nadia Aziz', 'finance', 'all']] as const) {
    const r = await ok(send('/api/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }, OWN))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
  }
  for (const u of (await get('/api/users', OWN)).json() as Row[]) ids[String(u.email).split('@')[0]!] = u.id;
  [BM, SAL2, FIN2] = await Promise.all(['omar', 'sara', 'nadia'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
  await ok(get('/api/process/setup', OWN) as never)
})
after(async () => { await teardown?.() })

const publish = async (definition: object, flow = 'sales') => { await ok(send(`/api/process/templates/pt-${flow}/draft`, { definition }, OWN, 'PUT')); await ok(send(`/api/process/templates/pt-${flow}/publish`, { note: 'test setup' }, OWN)) }
const rule = (gate: string, levels: object[], conditions: object = {}) => ({ id: gate, name: `Rule ${gate}`, gate, conditions, levels })
const people = (b: object) => ok(send('/api/process/people', b, OWN, 'PUT'))
const path = (type: string, id: string, c = OWN) => ok(get(`/api/process/progress/${type}/${id}`, c) as never)
const step = (w: Row, id: string) => w.steps.find((s: Row) => s.id === id) as Row
const st = (w: Row) => Object.fromEntries(w.steps.map((s: Row) => [s.id, s.state]))
const so = async (lines: object[], c = SAL, wh = 'WH-DXB-MAIN', confirm = true) => { const o = await ok(send('/api/sales-orders', { customerId: 'c5', wh, lines }, c)); if (confirm) await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, c)); return o }
const pay = (invoiceId: string, amount: string) => ok(send('/api/customer-receipts', { customerId: 'c5', bankAccount: '1110', amount, allocations: [{ invoiceId, amount }] }, FIN))
const draft = (docType: string, p: string, payload: object, c: string) => ok(send('/api/posting-drafts', { docType, path: p, payload, summary: { party: 'x', text: 'x' } }, c)).then(r => r.draft as Row)
const ask = (docType: string, docId: string, c: string) => ok(send('/api/approvals', { docType, docId }, c))
const reqOf = async (docId: string) => (await owner.query(`SELECT id FROM approval_request WHERE doc_id=$1 ORDER BY requested_at DESC LIMIT 1`, [docId])).rows[0].id as string

test('a sale from quotation to payment: each step moves on as the documents come, in parts too', async () => {
  const q = await ok(send('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validUntil: '2027-12-31', lines: [{ sku: 'LED-12', qty: 10 }] }, SAL))
  let w = await path('quotation', q.id, SAL); assert.equal(w.docNo, q.docNo); assert.equal(st(w).quotation, 'now'); assert.equal(st(w).sales_order, 'later'); assert.equal(st(w).enquiry, 'passed'); assert.equal(w.finished, false)
  assert.equal(step(w, 'quotation').docs[0].by, 'Aisha Karim'); assert.equal(step(w, 'quotation').docs[0].here, true)
  const o = await so([{ sku: 'LED-12', qty: 10 }], SAL, 'WH-DXB-MAIN', false)
  w = await path('sales_order', o.id, SAL); assert.equal(st(w).sales_order, 'now'); assert.ok(step(w, 'sales_order').who.includes('Aisha Karim')); assert.equal(st(w).quotation, 'passed'); assert.equal(st(w).delivery_note, 'later'); assert.equal(st(w).sales_return, undefined)
  await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL)); w = await path('sales_order', o.id, SAL)
  assert.equal(st(w).sales_order, 'done'); assert.equal(st(w).delivery_note, 'now'); assert.equal(st(w).invoice, 'later'); assert.equal(step(w, 'delivery_note').left.qty, '10'); assert.ok(!step(w, 'delivery_note').who.includes('Aisha Karim')); assert.deepEqual(step(w, 'invoice').who, [])
  await ok(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN)); w = await path('sales_order', o.id, SAL)
  assert.equal(st(w).delivery_note, 'part'); assert.equal(step(w, 'delivery_note').left.qty, '6'); assert.equal(st(w).invoice, 'now'); assert.equal(step(w, 'delivery_note').docs[0].by, 'Layla Haddad'); assert.ok(step(w, 'delivery_note').docs[0].at)
  const i = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, FIN)), iv = (i.invoice ?? i) as Row; w = await path('sales_invoice', iv.id, FIN)
  assert.equal(st(w).invoice, 'part'); assert.equal(st(w).payment, 'now'); assert.equal(step(w, 'invoice').docs[0].here, true); assert.equal(step(w, 'sales_order').docs[0].no, o.docNo)
  const total = ((await get(`/api/sales-invoices/${iv.id}`, OWN)).json() as Row).total; await pay(iv.id, String(total)); w = await path('sales_order', o.id, FIN)
  assert.equal(st(w).payment, 'part', 'six more are still to be delivered and paid'); assert.equal(w.finished, false)
  await ok(send(`/api/sales-orders/${o.id}/deliver`, {}, OWN)); const j = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, FIN)), jv = (j.invoice ?? j) as Row
  await pay(jv.id, String(((await get(`/api/sales-invoices/${jv.id}`, OWN)).json() as Row).total)); w = await path('sales_order', o.id, FIN)
  assert.deepEqual([st(w).delivery_note, st(w).invoice, st(w).payment], ['done', 'done', 'done']); assert.equal(step(w, 'payment').docs.length, 2); assert.equal(w.finished, true); assert.ok(w.steps.every((s: Row) => !s.left))
  // Sales does not open receipts: they are counted, not named
  w = await path('sales_order', o.id, SAL); assert.equal(step(w, 'payment').docs.length, 0); assert.equal(step(w, 'payment').hidden, 2); assert.equal(st(w).payment, 'done')
})

test('one receipt over two invoices does not bring the other sale in; services need no delivery; a cancelled order stops', async () => {
  const mk = async () => { const o = await so([{ sku: 'LED-12', qty: 1 }]); await ok(send(`/api/sales-orders/${o.id}/deliver`, {}, OWN)); const i = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, FIN)); return { o, i: (i.invoice ?? i) as Row } }
  const a = await mk(), b = await mk(), tot = String(((await get(`/api/sales-invoices/${a.i.id}`, OWN)).json() as Row).total)
  await ok(send('/api/customer-receipts', { customerId: 'c5', bankAccount: '1110', amount: String(Number(tot) * 2), allocations: [{ invoiceId: a.i.id, amount: tot }, { invoiceId: b.i.id, amount: tot }] }, FIN))
  let w = await path('sales_order', a.o.id, FIN); assert.equal(step(w, 'invoice').docs.length, 1); assert.equal(step(w, 'sales_order').docs.length, 1); assert.equal(w.finished, true)
  await ok(send('/api/items', { brand: 'Generic', sku: 'SRV-FIT', name: 'Fitting on site', uom: 'PCS', kind: 'service', salePrice: '100' }, OWN)); const s = await so([{ sku: 'SRV-FIT', qty: 2 }]); w = await path('sales_order', s.id); assert.equal(st(w).delivery_note, 'not_needed'); assert.equal(st(w).invoice, 'now')
  const c = await so([{ sku: 'LED-12', qty: 1 }]); await ok(send(`/api/sales-orders/${c.id}/cancel`, {}, SAL)); w = await path('sales_order', c.id); assert.equal(w.stopped, true); assert.equal(st(w).sales_order, 'stopped'); assert.equal(st(w).delivery_note, 'passed'); assert.ok(w.steps.every((x: Row) => !x.who.length))
})

test('approvals: who gave them and when, who is waited for, what comes after; sent back and sent again; then the next step', async () => {
  await people({ branches: [{ id: 'BR-DXB', managerId: ids.omar }] })
  await publish({ approvals: [rule('sales_order.confirm', [{ positions: ['branch_manager'], escalateAfterHours: 5, escalateToRole: 'owner' }, { roles: ['finance'] }]), rule('invoice.post', [{ roles: ['owner'] }])] })
  const o = await so([{ sku: 'LED-12', qty: 3 }], SAL, 'WH-DXB-MAIN', false); let w = await path('sales_order', o.id, SAL)
  assert.equal(st(w).sales_order, 'now'); assert.deepEqual(step(w, 'sales_order').expects, { rule: 'Rule sales_order.confirm', who: ['Omar Farouk', step(w, 'sales_order').expects.who[1]] }); assert.equal(step(w, 'invoice').expects.rule, 'Rule invoice.post'); assert.deepEqual(w.setup.map((x: Row) => x.scope), ['company'])
  await ask('sales_order', o.id, SAL); w = await path('sales_order', o.id, SAL); let [a] = step(w, 'sales_order').approvals
  assert.equal(st(w).sales_order, 'waiting'); assert.equal(step(w, 'sales_order').expects, null); assert.equal(a.sentBy, 'Aisha Karim'); assert.deepEqual(a.levels.map((l: Row) => l.state), ['waiting', 'later']); assert.ok(a.levels[0].dueAt); assert.match(a.levels[0].who, /Omar Farouk/)
  await ok(send(`/api/approvals/${await reqOf(o.id)}/send-back`, { reason: 'Check the price' }, BM)); w = await path('sales_order', o.id, SAL); [a] = step(w, 'sales_order').approvals
  assert.equal(st(w).sales_order, 'now'); assert.deepEqual(a.levels.map((l: Row) => l.state), ['stopped', 'later']); assert.equal(a.levels[0].by[0].reason, 'Check the price'); assert.equal(a.levels[0].by[0].name, 'Omar Farouk')
  await ask('sales_order', o.id, SAL); await ok(send(`/api/approvals/${await reqOf(o.id)}/approve`, {}, BM)); w = await path('sales_order', o.id, SAL)
  assert.equal(step(w, 'sales_order').approvals.length, 2); assert.deepEqual(step(w, 'sales_order').approvals[1].levels.map((l: Row) => l.state), ['done', 'waiting'])
  await ok(send(`/api/approvals/${await reqOf(o.id)}/approve`, {}, FIN)); await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, SAL)).catch(() => null); w = await path('sales_order', o.id, SAL)
  assert.equal(st(w).sales_order, 'done'); assert.equal(st(w).delivery_note, 'now'); assert.deepEqual(step(w, 'sales_order').approvals[1].levels.map((l: Row) => l.state), ['done', 'done'])
  // the invoice waits as its draft, and its approval stays with the posted invoice
  await ok(send(`/api/sales-orders/${o.id}/deliver`, {}, OWN)); const d = await draft('invoice', `/sales-orders/${o.id}/invoice`, {}, SAL); w = await path('sales_order', o.id, SAL)
  assert.equal(st(w).invoice, 'now'); assert.equal(step(w, 'invoice').docs[0].type, 'draft'); assert.match(step(w, 'invoice').docs[0].no, /^DRF-/); void d
  await ok(send(`/api/posting-drafts/${d.id}/submit`, {}, SAL)); w = await path('sales_order', o.id, SAL); assert.equal(st(w).invoice, 'waiting'); assert.equal(step(w, 'invoice').approvals[0].levels[0].state, 'waiting')
  await ok(send(`/api/approvals/${await reqOf(d.id)}/approve`, {}, OWN)); const again = await ok(send(`/api/posting-drafts/${d.id}/submit`, {}, SAL)).catch(() => null); void again
  w = await path('sales_order', o.id, SAL); assert.equal(st(w).invoice, 'done'); assert.equal(step(w, 'invoice').approvals[0].status, 'approved'); assert.equal(step(w, 'invoice').docs[0].type, 'sales_invoice')
})

test('a document keeps the setup it started with; the order of documents and a branch of its own are followed', async () => {
  await publish({ rules: { saleOrder: ['pay_first'] } }); const o = await so([{ sku: 'LED-12', qty: 2 }])
  await publish({}); let w = await path('sales_order', o.id); const ids3 = () => w.steps.map((s: Row) => s.id).filter((x: string) => ['delivery_note', 'invoice', 'payment'].includes(x))
  assert.equal(w.order, 'pay_first'); assert.deepEqual(ids3(), ['invoice', 'payment', 'delivery_note']); assert.equal(st(w).invoice, 'now'); assert.equal(st(w).delivery_note, 'later')
  const i = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, FIN)), iv = (i.invoice ?? i) as Row; w = await path('sales_order', o.id); assert.equal(st(w).payment, 'now'); assert.equal(st(w).delivery_note, 'later', 'not before it is paid')
  await pay(iv.id, String(((await get(`/api/sales-invoices/${iv.id}`, OWN)).json() as Row).total)); w = await path('sales_order', o.id); assert.equal(st(w).delivery_note, 'now'); assert.equal(st(w).payment, 'done')
})

test('a purchase and a transfer, in parts; an expense bill needs no goods; the warehouse is not told of bills by name', async () => {
  const p = await ok(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '20' }] }, OWN)); let w = await path('purchase_order', p.id); assert.equal(st(w).purchase_order, 'now')
  await ok(send(`/api/purchase-orders/${p.id}/confirm`, {}, OWN)); w = await path('purchase_order', p.id, WH); assert.equal(st(w).goods_receipt, 'now'); assert.ok(step(w, 'goods_receipt').who.includes('Yousuf Rahman')); assert.equal(st(w).material_request, 'passed')
  await ok(send(`/api/purchase-orders/${p.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }, WH)); w = await path('purchase_order', p.id, WH); assert.equal(st(w).goods_receipt, 'part'); assert.equal(step(w, 'goods_receipt').left.qty, '6'); assert.equal(st(w).bill, 'now')
  const b = await ok(send('/api/purchase-bills', { supplierId: 's2', supplierInvoiceNo: 'LP-1', poId: p.id, lines: [{ poLineNo: 1, qty: 4 }] }, FIN)); w = await path('purchase_order', p.id, WH)
  assert.equal(st(w).bill, 'part'); assert.equal(step(w, 'bill').hidden, 1); assert.deepEqual(step(w, 'bill').docs, []); assert.equal(st(w).payment, 'now')
  await refused(get(`/api/process/progress/purchase_bill/${b.id}`, WH) as never, 403); w = await path('purchase_bill', b.id, FIN); assert.equal(step(w, 'bill').docs[0].here, true); assert.equal(step(w, 'goods_receipt').docs.length, 1)
  const e = await ok(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'LP-2', branchId: 'BR-DXB', lines: [{ account: '6700', description: 'Office supplies', qty: 1, unitPrice: '100' }] }, FIN)); w = await path('purchase_bill', e.id, FIN); assert.equal(st(w).goods_receipt, 'not_needed'); assert.equal(st(w).payment, 'now')
  const t = await ok(send('/api/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }] }, WH)); w = await path('transfer', t.id, WH); assert.deepEqual(st(w), { transfer: 'done', dispatch: 'now', receive: 'later' })
  await ok(send(`/api/transfers/${t.id}/dispatch`, {}, WH)); w = await path('transfer', t.id, WH); assert.deepEqual(st(w), { transfer: 'done', dispatch: 'done', receive: 'now' }); assert.equal(step(w, 'receive').left.qty, '3'); assert.equal(step(w, 'dispatch').docs[0].by, 'Yousuf Rahman')
  await ok(send(`/api/transfers/${t.id}/receive`, {}, OWN)); w = await path('transfer', t.id, WH); assert.equal(st(w).receive, 'done'); assert.equal(w.finished, true)
})

test('only for whoever may open the document: role, branch, sign-in; nothing is written', async () => {
  const o = await ok(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL2)), at = `/api/process/progress/sales_order/${o.id}`
  await refused(get(at, HR) as never, 403); await refused(get(at, SAL) as never, 404); await refused(get(at, BM) as never, 404); await refused(get('/api/process/progress/sales_order/nope', OWN) as never, 404); assert.equal((await app.inject({ method: 'GET', url: at })).statusCode, 401); assert.equal((await get('/api/process/progress/journal/x', OWN)).statusCode, 400)
  const count = async () => (await owner.query('SELECT (SELECT count(*) FROM audit_log) AS a, (SELECT count(*) FROM notification) AS n, (SELECT count(*) FROM process_snapshot) AS s')).rows[0], was = await count()
  await path('sales_order', o.id, SAL2); await path('sales_order', o.id, FIN2); assert.deepEqual(await count(), was); assert.ok(!/"(amount|total)"/.test(JSON.stringify(await path('sales_order', o.id))))
})

test('a purchase request waits for a buyer of its branch, not for whoever asked; then supplier quotes and the order', async () => {
  const m = await ok(send('/api/material-requests', { wh: 'WH-SHJ', neededBy: '2027-12-31', purpose: 'Site stock', lines: [{ sku: 'LED-12', qty: 5 }] }, WH)); let w = await path('material_request', m.id, WH), s = step(w, 'material_request')
  assert.equal(s.state, 'waiting'); assert.equal(s.approvals[0].status, 'pending'); assert.ok(!s.approvals[0].levels[0].who.includes('Yousuf')); assert.ok(s.approvals[0].levels[0].who.includes('Layla')); assert.deepEqual(s.docs[0].by, 'Yousuf Rahman')
  await ok(send(`/api/material-requests/${m.id}/approve`, { note: 'Fine' }, OWN)); w = await path('material_request', m.id, WH); s = step(w, 'material_request'); assert.equal(s.state, 'done'); assert.equal(s.approvals[0].levels[0].by[0].name, 'Layla Haddad'); assert.equal(s.approvals[0].levels[0].by[0].reason, 'Fine'); assert.equal(st(w).purchase_order, 'now')
  const q = (await ok(send(`/api/material-requests/${m.id}/rfq`, { supplierIds: ['s1', 's2'] }, OWN))).rfq as Row; w = await path('rfq', q.id); assert.equal(st(w).rfq, 'now'); assert.equal(st(w).material_request, 'done'); assert.equal(w.steps[0].docs[0].no, m.docNo)
  const no = await ok(send('/api/material-requests', { wh: 'WH-SHJ', neededBy: '2027-12-31', purpose: 'Extra', lines: [{ sku: 'LED-12', qty: 5 }] }, WH)); await ok(send(`/api/material-requests/${no.id}/reject`, { note: 'Not needed now' }, OWN)); w = await path('material_request', no.id, WH); assert.equal(st(w).material_request, 'stopped'); assert.equal(step(w, 'material_request').approvals[0].levels[0].by[0].reason, 'Not needed now'); assert.equal(w.stopped, true)
})

const sale = async (qty = 4) => { const o = await so([{ sku: 'LED-12', qty }]), dn = (await ok(send(`/api/sales-orders/${o.id}/deliver`, {}, OWN))).delivery as Row, i = await ok(send(`/api/sales-orders/${o.id}/invoice`, {}, FIN)), iv = (i.invoice ?? i) as Row
  return { o, dn, iv, total: String(((await get(`/api/sales-invoices/${iv.id}`, OWN)).json() as Row).total) } }
const isHere = (w: Row) => w.steps.flatMap((s: Row) => s.docs.filter((d: Row) => d.here).map((d: Row) => `${s.id}:${d.no}`))

test('26 Dec: the later documents of a sale open the same path: delivery note, receipt, credit note; reversed, over two sales, by role', async () => {
  await publish({}); const a = await sale(), rc = await pay(a.iv.id, a.total)
  let w = await path('delivery_note', a.dn.id, SAL); assert.deepEqual(isHere(w), [`delivery_note:${a.dn.docNo}`]); assert.equal(step(w, 'sales_order').docs[0].no, a.o.docNo); assert.equal(st(w).invoice, 'done'); assert.equal(step(w, 'payment').hidden, 1)
  w = await path('customer_receipt', rc.id, FIN); assert.equal(w.docNo, rc.docNo); assert.deepEqual(isHere(w), [`payment:${rc.docNo}`]); assert.equal(w.finished, true); assert.deepEqual(w.steps.map((s: Row) => s.id), (await path('sales_order', a.o.id, FIN)).steps.map((s: Row) => s.id))
  await refused(get(`/api/process/progress/customer_receipt/${rc.id}`, SAL) as never, 403); await refused(get(`/api/process/progress/delivery_note/${a.dn.id}`, HR) as never, 403); await refused(get(`/api/process/progress/delivery_note/${a.dn.id}`, SAL2) as never, 404)
  const cn = (await ok(send(`/api/sales-invoices/${a.iv.id}/credit-note`, { reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] }, FIN))).creditNote as Row
  w = await path('credit_note', cn.id, FIN); assert.deepEqual(isHere(w), [`sales_return:${cn.docNo}`]); assert.equal(step(w, 'invoice').docs[0].no, a.iv.docNo)
  // taken back: the receipt pays nothing, and the payment is the next step again
  const b = await sale(1), r2 = await pay(b.iv.id, b.total); await ok(send(`/api/settlements/customer-receipts/${r2.id}/reverse`, { reason: 'Cheque came back' }, FIN))
  w = await path('customer_receipt', r2.id, FIN); assert.equal(step(w, 'payment').docs[0].status, 'reversed'); assert.equal(st(w).payment, 'now'); assert.equal(w.finished, false)
  const c = await sale(1), d = await sale(1), two = await ok(send('/api/customer-receipts', { customerId: 'c5', bankAccount: '1110', amount: String(Number(c.total) + Number(d.total)), allocations: [{ invoiceId: c.iv.id, amount: c.total }, { invoiceId: d.iv.id, amount: d.total }] }, FIN))
  w = await path('customer_receipt', two.id, FIN); assert.equal(step(w, 'invoice').docs.length, 2); assert.equal(w.finished, true)
})

test('26 Dec: the later documents of a purchase: supplier payment and purchase return, before and after the bill', async () => {
  const p = await ok(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 6, unitPrice: '20' }] }, OWN)); await ok(send(`/api/purchase-orders/${p.id}/confirm`, {}, OWN)); await ok(send(`/api/purchase-orders/${p.id}/receive`, {}, WH))
  const pr = await ok(send('/api/purchase-returns', { poId: p.id, reason: 'Wrong colour', lines: [{ lineNo: 1, qty: 1 }] }, WH)); let w = await path('purchase_return', pr.id, WH)
  assert.deepEqual(isHere(w), [`purchase_return:${pr.docNo}`]); assert.equal(st(w).bill, 'now'); assert.equal(st(w).goods_receipt, 'done')
  const b = await ok(send('/api/purchase-bills', { supplierId: 's2', supplierInvoiceNo: 'LP-26', poId: p.id, lines: [{ poLineNo: 1, qty: 5 }] }, FIN)), due = String(b.total ?? (await owner.query('SELECT total FROM purchase_bill WHERE id=$1', [b.id])).rows[0].total)
  const sp = await ok(send('/api/supplier-payments', { supplierId: 's2', bankAccount: '1110', amount: due, allocations: [{ billId: b.id, amount: due }] }, FIN))
  w = await path('supplier_payment', sp.id, FIN); assert.deepEqual(isHere(w), [`payment:${sp.docNo}`]); assert.equal(st(w).payment, 'done'); assert.equal(step(w, 'purchase_order').hidden + step(w, 'purchase_order').docs.length, 1)
  await refused(get(`/api/process/progress/supplier_payment/${sp.id}`, WH) as never, 403); await refused(get(`/api/process/progress/purchase_return/${pr.id}`, SAL) as never, 403)
})

test('26 Dec: a draft stands on its own step, with its order or without one; posted, it shows the document it became', async () => {
  const o = await so([{ sku: 'LED-12', qty: 2 }]), d = await draft('delivery', `/sales-orders/${o.id}/deliver`, {}, OWN); let w = await path('draft', d.id)
  assert.equal(w.docNo, d.draftNo); assert.deepEqual(isHere(w), [`delivery_note:${d.draftNo}`]); assert.equal(st(w).delivery_note, 'now'); assert.equal(st(w).sales_order, 'done')
  await ok(send(`/api/posting-drafts/${d.id}/submit`, {}, OWN)); w = await path('draft', d.id); assert.match(isHere(w)[0], /^delivery_note:/); assert.notEqual(w.docNo, d.draftNo)
  const direct = await draft('invoice', '/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL); w = await path('draft', direct.id, SAL)
  assert.equal(st(w).invoice, 'now'); assert.equal(st(w).payment, 'later'); assert.equal(st(w).quotation, 'passed'); assert.equal(st(w).sales_order, 'passed'); assert.deepEqual(w.steps.filter((s: Row) => s.state === 'now').map((s: Row) => s.id), ['invoice'])
  const bill = await draft('bill', '/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'LP-27', branchId: 'BR-DXB', lines: [{ account: '6700', description: 'Office supplies', qty: 1, unitPrice: '100' }] }, FIN); w = await path('draft', bill.id, FIN)
  assert.equal(st(w).bill, 'now'); assert.equal(st(w).goods_receipt, 'not_needed'); assert.equal(st(w).purchase_order, 'passed')
  await refused(get(`/api/process/progress/draft/${direct.id}`, HR) as never, 403); await refused(get(`/api/process/progress/draft/${bill.id}`, SAL) as never, 403); await refused(get('/api/process/progress/draft/nope', OWN) as never, 404)
  const j = await draft('journal', '/journals', { date: '2026-12-26', memo: 'x', lines: [] }, FIN); await refused(get(`/api/process/progress/draft/${j.id}`, FIN) as never, 400, /no steps/)
})

test('26 Dec: a return request: waiting, approved, posted; the invoice shows it too; a cancelled one stops only itself', async () => {
  const a = await sale(3); await publish({ approvals: [rule('sales_return.post', [{ roles: ['owner'] }])] })
  const ask1 = async (n = 1) => (await ok(send(`/api/sales-invoices/${a.iv.id}/credit-note`, { reason: 'Not needed', lines: [{ lineNo: 1, qty: n, returnQty: n }] }, FIN))).returnRequest as Row
  const r = await ask1(); let w = await path('return_request', r.id, FIN); assert.deepEqual(isHere(w), [`sales_return_request:${r.docNo}`]); assert.equal(st(w).sales_return_request, 'waiting'); assert.equal(step(w, 'sales_return_request').label, 'Return request'); assert.equal(step(w, 'sales_return_request').approvals[0].status, 'pending')
  w = await path('sales_invoice', a.iv.id, SAL); assert.equal(step(w, 'sales_return_request').docs[0].no, r.docNo); await refused(get(`/api/process/progress/return_request/${r.id}`, WH) as never, 404)
  await ok(send(`/api/approvals/${await reqOf(r.id)}/approve`, {}, OWN)); w = await path('return_request', r.id, FIN)
  if (st(w).sales_return_request !== 'done') { assert.equal(st(w).sales_return_request, 'now'); await ok(send(`/api/return-requests/${r.id}/post`, {}, FIN)); w = await path('return_request', r.id, FIN) }
  assert.equal(st(w).sales_return_request, 'done'); assert.equal(st(w).sales_return, 'done'); const at = w.steps.map((s: Row) => s.id); assert.ok(at.indexOf('sales_return_request') < at.indexOf('sales_return'), 'asked for before it is posted')
  const c = await ask1(); await ok(send(`/api/return-requests/${c.id}/cancel`, { reason: 'Customer keeps it' }, FIN)); w = await path('return_request', c.id, FIN); assert.equal(w.stopped, false); assert.equal(step(w, 'sales_return_request').docs.length, 2)
  await publish({})
})
