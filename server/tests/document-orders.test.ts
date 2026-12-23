import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { readFileSync } from 'node:fs'
import { setup, login, PW } from './helpers.js'

/* Workflow Studio 2A: each company (or branch) chooses the order its sales and purchase documents come in, from a fixed
   list. Every order is walked from first document to last, in full and in part, with stock, services, returns and
   back orders. After every scenario the books balance, stock value equals the Inventory account, the store's reserved
   figure equals what the orders hold, and nothing is left in Goods in Transit or GRNI.
   Roles: Layla (Owner), Arjun (Finance), Yousuf (Warehouse, Sharjah), Aisha (Sales, Dubai), Dina (Warehouse, Dubai). */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', DWH = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie = OWN) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie = OWN, method: 'POST' | 'PUT' | 'DELETE' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: PromiseLike<Awaited<ReturnType<typeof send>>>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
/** Refused because it is out of turn, naming what comes first. */
const early = async (p: ReturnType<typeof send>, re: RegExp) => { const r = await p; assert.equal(r.statusCode, 409, r.body); const j = r.json() as Row; assert.equal(j.error ?? j.code, 'document_order', r.body); assert.match(j.message, re); assert.match(j.message, /Workflow Studio/) }
const refused = async (p: PromiseLike<Awaited<ReturnType<typeof send>>>, status: number, re: RegExp) => { const r = await p; assert.equal(r.statusCode, status, r.body); assert.match((r.json() as Row).message, re) }
const n = Number
const journal = async (sourceId: string) => Object.fromEntries((await owner.query(`SELECT l.account, (sum(l.debit) - sum(l.credit))::float AS net FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  WHERE j.company_id='marwa' AND j.source_id=$1 GROUP BY l.account ORDER BY l.account`, [sourceId])).rows.map((l: Row) => [l.account, l.net]))
const balance = async (account: string) => n((await owner.query(`SELECT coalesce(sum(debit - credit),0) AS b FROM journal_line WHERE company_id='marwa' AND account=$1`, [account])).rows[0].b)
const stock = async (sku: string, wh = 'WH-DXB-MAIN') => { const r = (await owner.query(`SELECT on_hand, reserved FROM stock_balance WHERE company_id='marwa' AND sku=$1 AND wh=$2`, [sku, wh])).rows[0]; return { onHand: n(r?.on_hand ?? 0), reserved: n(r?.reserved ?? 0) } }

const publish = async (flow: 'sales' | 'purchase', definition: object, tpl = `pt-${flow}`, cookie = OWN) => {
  await ok(send(`/api/process/templates/${tpl}/draft`, { definition }, cookie, 'PUT'))
  return ok(send(`/api/process/templates/${tpl}/publish`, { note: 'order of documents' }, cookie))
}
const saleOrder = (...o: string[]) => publish('sales', { rules: { saleOrder: o } })
const buyOrder = (...o: string[]) => publish('purchase', { rules: { buyOrder: o } })
const so = async (lines: object[], extra: object = {}, cookie = OWN, wh = 'WH-DXB-MAIN') => {
  const o = await ok(send('/api/sales-orders', { customerId: 'c5', wh, lines, ...extra }, cookie))
  return ok(send(`/api/sales-orders/${o.id}/confirm`, {}, cookie))
}
const soGet = async (id: string, cookie = OWN) => (await get(`/api/sales-orders/${id}`, cookie)).json() as Row
const inv = async (id: string, cookie = OWN) => (await get(`/api/sales-invoices/${id}`, cookie)).json() as Row
const pay = (invoiceId: string, amount: string | number) => ok(send('/api/customer-receipts', { customerId: 'c5', bankAccount: '1110', amount: String(amount), allocations: [{ invoiceId, amount: String(amount) }] }, FIN))
const po = async (lines: object[], supplierId = 's2') => {
  const o = await ok(send('/api/purchase-orders', { supplierId, wh: 'WH-DXB-MAIN', lines }))
  return ok(send(`/api/purchase-orders/${o.id}/confirm`, {}))
}
const poGet = async (id: string) => (await get(`/api/purchase-orders/${id}`)).json() as Row
let supInv = 0
/** The supplier's bill: the lines given, or everything on the order not billed yet. */
const bill = async (poId: string, lines?: object[], cookie = FIN, supplierId = 's2') => send('/api/purchase-bills', { supplierId, supplierInvoiceNo: `DO-${++supInv}`, poId,
  lines: lines ?? ((await poGet(poId)).lines as Row[]).map(l => ({ poLineNo: l.lineNo, qty: n(l.qty) - n(l.billed) })).filter(l => l.qty > 0) }, cookie)
const doc = (r: Row) => (r.invoice ?? r) as Row

/** The books and the stores agree, whatever order the documents came in. */
async function sound(clear = true) {
  const tb = (await get('/api/trial-balance', OWN)).json()
  assert.equal(tb.totals.debit, tb.totals.credit, 'the trial balance')
  const value = ((await get('/api/stock', OWN)).json() as Row[]).reduce((s, r) => s + n(r.value), 0)
  // (the average cost is kept to 4 decimals, so the two may differ by a few fils over a few hundred units)
  assert.ok(Math.abs(await balance('1300') - value) < 0.1, `Inventory ${await balance('1300')} and stock ${value}`)
  const off = (await owner.query(`SELECT b.sku, b.wh, b.reserved, coalesce(sum(l.reserved_qty),0) AS held FROM stock_balance b
    LEFT JOIN sales_order o ON o.company_id=b.company_id AND o.wh=b.wh LEFT JOIN sales_line l ON l.company_id=o.company_id AND l.doc_kind='so' AND l.doc_id=o.id AND l.sku=b.sku
    WHERE b.company_id='marwa' GROUP BY 1,2,3 HAVING b.reserved <> coalesce(sum(l.reserved_qty),0)`)).rows
  assert.deepEqual(off, [], 'what the store holds for orders')
  if (clear) { assert.ok(Math.abs(await balance('1350')) < 0.005, `Goods in Transit ${await balance('1350')}`); assert.ok(Math.abs(await balance('2150')) < 0.005, `GRNI ${await balance('2150')}`) }
}

before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
  await get('/api/process/setup') // the first look makes the company's templates
  const u = await ok(send('/api/users', { email: 'dina@marwacoast.example', name: 'Dina Saleh', roleId: 'warehouse', branches: ['BR-DXB'], password: PW }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [u.id])
  DWH = await login(app, 'dina@marwacoast.example')
  await ok(send('/api/items', { brand: 'Generic', sku: 'SRV-FIT', name: 'Fitting on site', uom: 'PCS', kind: 'service', salePrice: '100' }))
  for (const wh of ['WH-DXB-MAIN', 'WH-SHJ']) await ok(send('/api/adjustments', { wh, reason: 'found', lines: [{ sku: 'LED-12', qty: 300, unitCost: '22' }, { sku: 'LED-18', qty: 300, unitCost: '30' }] }))
})
after(async () => teardown?.())

test('O1 nothing chosen: an order carries no order of documents and works as it always did', async () => {
  const o = await so([{ sku: 'LED-12', qty: 10 }, { sku: 'SRV-FIT', qty: 1 }])
  assert.equal(((await get('/api/company')).json() as Row).docOrders, undefined)
  assert.equal(o.saleOrder, undefined); assert.ok(o.lines.every((l: Row) => !('toInvoiceAhead' in l)))
  assert.ok(o.actions.includes('deliver')); assert.ok(o.actions.includes('invoice'), 'the service can be invoiced'); assert.ok(!o.actions.includes('deliver_invoice'))
  // goods still in the store cannot be invoiced, with today's words
  await refused(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 10 }] }), 409, /LED-12/)
  await ok(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] }))
  const i = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 4 }] })))
  assert.equal(i.payFirst, false)
  await ok(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true }))
  assert.equal((await soGet(o.id)).status, 'invoiced')
  const p = await po([{ sku: 'LED-12', qty: 5, unitPrice: '20' }])
  assert.equal(p.buyOrder, undefined)
  await refused(bill(p.id, [{ poLineNo: 1, qty: 5 }]), 409, /received and not yet billed/)
  await ok(send(`/api/purchase-orders/${p.id}/receive`, {})); await ok(bill(p.id))
  // publishing something else, with the usual order spelled out, changes nothing either
  await publish('sales', { rules: { saleOrder: ['delivery_first', 'together'], partialDelivery: true } })
  const o2 = await so([{ sku: 'LED-12', qty: 1 }])
  assert.equal(o2.saleOrder, undefined)
  await ok(send(`/api/sales-orders/${o2.id}/invoice`, { deliver: true }))
  await sound()
})

test('the choice is checked: known orders only, none twice, payment first stands alone, never for a department; the screen gets the list', async () => {
  const put = (rules: object, tpl = 'pt-sales') => send(`/api/process/templates/${tpl}/draft`, { definition: { rules } }, OWN, 'PUT')
  await refused(put({ saleOrder: [] }), 400, /Choose the standard order/)
  assert.equal((await put({ saleOrder: ['anything'] })).statusCode, 400)
  await refused(put({ saleOrder: ['invoice_first', 'invoice_first'] }), 400, /twice/)
  await refused(put({ saleOrder: ['pay_first', 'delivery_first'] }), 400, /cannot be mixed/)
  assert.equal((await put({ buyOrder: ['bill_first'] })).statusCode, 400, 'a purchase rule on the sales flow')
  assert.equal((await send('/api/process/templates/pt-sales/draft', { definition: { rules: { saleOrder: ['together'] } } }, FIN, 'PUT')).statusCode, 403, 'only the Owner changes it')
  const dep = await ok(send('/api/process/templates', { flow: 'sales', scopeKind: 'department', department: 'Projects' }))
  await refused(put({ saleOrder: ['invoice_first'] }, dep.id), 400, /not for a department/)
  const s = (await get('/api/process/setup')).json()
  assert.deepEqual(s.catalog.saleOrders.map((x: Row) => x.id), ['delivery_first', 'together', 'invoice_first', 'pay_first'])
  assert.deepEqual(s.catalog.buyOrders.map((x: Row) => x.id), ['receipt_first', 'bill_first'])
})

test('delivery note then invoice only: together is refused; the pick list sends the goods and leaves the invoice for later', async () => {
  await saleOrder('delivery_first')
  const o = await so([{ sku: 'LED-12', qty: 10 }])
  assert.deepEqual(o.saleOrder, ['delivery_first'])
  assert.ok(o.actions.includes('deliver')); assert.ok(!o.actions.includes('invoice')); assert.ok(!o.actions.includes('deliver_invoice'))
  await early(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true }), /delivery note .* before its invoice/i)
  const other = await so([{ sku: 'LED-12', qty: 1 }]), both = [{ soId: o.id, lines: [{ lineNo: 1, qty: 10 }] }, { soId: other.id, lines: [{ lineNo: 1, qty: 1 }] }]
  await early(send('/api/sales-orders/invoice-many', { deliver: true, orders: both }), /delivery note/i)
  await refused(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 10 }] }), 409, /LED-12/)
  await ok(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 6 }] }))
  await ok(send(`/api/sales-orders/${o.id}/invoice`, {}))
  await ok(send(`/api/sales-orders/${o.id}/deliver`, {})); await ok(send(`/api/sales-orders/${o.id}/invoice`, {}))
  assert.equal((await soGet(o.id)).status, 'invoiced')
  const k = await so([{ sku: 'LED-12', qty: 3 }])
  const pl = await ok(send('/api/pick-lists', { wh: 'WH-DXB-MAIN', soIds: [k.id] }, DWH))
  await ok(send(`/api/pick-lists/${pl.id}/picked`, { picked: { 'LED-12': 3 } }, DWH))
  const d = await ok(send(`/api/pick-lists/${pl.id}/deliver`, {}, DWH))
  assert.equal(d.invoices[0].invoiceNo, null); assert.match(d.invoices[0].deliveryNo, /^DN-/)
  const after = await soGet(k.id)
  assert.equal(n(after.lines[0].toInvoice), 3); assert.ok(after.actions.includes('invoice'))
  await ok(send(`/api/sales-orders/${k.id}/invoice`, {}))
  await sound()
})

test('delivery note and invoice together only: a delivery note alone and an invoice alone are refused; part quantities and services work', async () => {
  await saleOrder('together')
  const o = await so([{ sku: 'LED-12', qty: 10 }, { sku: 'SRV-FIT', qty: 2 }])
  assert.ok(!o.actions.includes('deliver')); assert.ok(o.actions.includes('deliver_invoice'))
  await early(send(`/api/sales-orders/${o.id}/deliver`, {}), /go out with their invoice/)
  const other = await so([{ sku: 'LED-12', qty: 1 }])
  await early(send('/api/sales-orders/deliver-many', { orders: [o, other].map(x => ({ soId: x.id, lines: [{ lineNo: 1, qty: 1 }] })) }), /go out with their invoice/)
  await early(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 10 }] }), /go out with their invoice/)
  await early(send('/api/delivery-notes', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }), /go out with their invoice/)
  // Sales may not deliver, so is not offered it; the Owner is
  assert.ok(!(await soGet(o.id, SAL)).actions.includes('deliver_invoice') || (await send(`/api/sales-orders/${o.id}/invoice`, { deliver: true, lines: [{ lineNo: 1, qty: 1 }] }, SAL)).statusCode === 200)
  await ok(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true, lines: [{ lineNo: 1, qty: 3 }] }))
  await ok(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true }))
  const x = await soGet(o.id)
  assert.equal(x.status, 'invoiced'); assert.ok(!x.actions.includes('deliver_invoice')); assert.equal(n(x.lines[0].delivered), 10)
  // a service on its own needs no delivery
  const s = await so([{ sku: 'SRV-FIT', qty: 1 }])
  assert.ok(s.actions.includes('invoice')); assert.ok(!s.actions.includes('deliver_invoice'))
  await ok(send(`/api/sales-orders/${s.id}/invoice`, {}))
  await sound()
})

test('invoice then delivery note: income with the invoice, stock and cost with the delivery, in full and in part, with a service', async () => {
  await saleOrder('invoice_first')
  const s0 = await stock('LED-12'), cogs0 = await balance('5000')
  const o = await so([{ sku: 'LED-12', qty: 10 }, { sku: 'SRV-FIT', qty: 2 }])
  assert.deepEqual(o.lines.map((l: Row) => l.toInvoiceAhead === undefined ? null : n(l.toInvoiceAhead)), [10, null])
  assert.ok(o.actions.includes('invoice')); assert.ok(!o.actions.includes('deliver')); assert.ok(!o.actions.includes('deliver_invoice'))
  await early(send(`/api/sales-orders/${o.id}/deliver`, {}), /invoiced before its goods go out/)
  await early(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true }), /invoiced before its goods go out/)
  await early(send('/api/delivery-notes', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }), /invoice comes before the goods/)
  await refused(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 11 }] }), 409, /only 10 is left to invoice/)
  // part: 4 of 10 and one service
  const i1 = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 4 }, { lineNo: 2, qty: 1 }] })))
  const j = await journal(i1.id)
  assert.ok(n(j['4000']) < 0, 'income is booked'); assert.equal(j['5000'], undefined, 'no cost yet'); assert.equal(j['1300'], undefined)
  assert.equal((await stock('LED-12')).onHand, s0.onHand, 'nothing has left the store'); assert.equal((await stock('LED-12')).reserved, s0.reserved + 10)
  let x = await soGet(o.id)
  assert.equal(x.status, 'partly_invoiced'); assert.equal(n(x.lines[0].toInvoiceAhead), 6); assert.equal(n(x.lines[0].onInvoice), 4)
  // the warehouse delivers from the invoice, in two goes
  const seen = await inv(i1.id)
  assert.equal(seen.payFirst, false); assert.ok(seen.actions.includes('deliver'))
  await refused(send(`/api/sales-invoices/${i1.id}/deliver`, { lines: [{ lineNo: 1, qty: 5 }] }, DWH), 409, /LED-12/)
  const d1 = await ok(send(`/api/sales-invoices/${i1.id}/deliver`, { lines: [{ lineNo: 1, qty: 1 }] }, DWH))
  assert.match(d1.delivery.docNo, /^DN-/)
  const d2 = await ok(send(`/api/sales-invoices/${i1.id}/deliver`, {}, DWH))
  assert.ok(!d2.actions.includes('deliver'))
  assert.equal((await stock('LED-12')).onHand, s0.onHand - 4); assert.equal((await stock('LED-12')).reserved, s0.reserved + 6)
  assert.ok(await balance('5000') > cogs0)
  // the rest
  const i2 = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, {})))
  x = await soGet(o.id)
  assert.equal(x.status, 'invoiced'); assert.ok(!x.actions.includes('invoice'))
  await refused(send(`/api/sales-orders/${o.id}/invoice`, {}), 409, /./)
  await ok(send(`/api/sales-invoices/${i2.id}/deliver`, {}, DWH))
  x = await soGet(o.id)
  assert.equal(n(x.lines[0].delivered), 10); assert.equal(n(x.lines[0].toDeliver), 0)
  assert.equal((await stock('LED-12')).onHand, s0.onHand - 10); assert.equal((await stock('LED-12')).reserved, s0.reserved)
  await sound()
})

test('invoice first, several orders on one invoice, then one delivery note; and from a pick list', async () => {
  const a = await so([{ sku: 'LED-12', qty: 5 }]), b = await so([{ sku: 'LED-18', qty: 7 }, { sku: 'SRV-FIT', qty: 1 }])
  const open = ((await get('/api/sales-orders/open-lines?customerId=c5&for=invoice')).json() as Row)
  assert.ok(JSON.stringify(open).includes(a.id) && JSON.stringify(open).includes(b.id), 'both are offered to invoice')
  assert.ok(!JSON.stringify((await get('/api/sales-orders/open-lines?customerId=c5&for=deliver')).json()).includes(a.id), 'and neither to deliver')
  await early(send('/api/sales-orders/deliver-many', { orders: [{ soId: a.id, lines: [{ lineNo: 1, qty: 5 }] }, { soId: b.id, lines: [{ lineNo: 1, qty: 7 }] }] }), /invoiced before/)
  const i = doc(await ok(send('/api/sales-orders/invoice-many', { orders: [{ soId: a.id, lines: [{ lineNo: 1, qty: 5 }] }, { soId: b.id, lines: [{ lineNo: 1, qty: 3 }, { lineNo: 2, qty: 1 }] }] })))
  assert.equal((await soGet(a.id)).status, 'invoiced')
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, {}, DWH))
  assert.equal(n((await soGet(a.id)).lines[0].delivered), 5); assert.equal(n((await soGet(b.id)).lines[0].delivered), 3); assert.equal(n((await soGet(b.id)).lines[0].toInvoiceAhead), 4)
  const pl = await ok(send('/api/pick-lists', { wh: 'WH-DXB-MAIN', soIds: [b.id] }, DWH))
  await ok(send(`/api/pick-lists/${pl.id}/picked`, { picked: { 'LED-18': 4 } }, DWH))
  const d = await ok(send(`/api/pick-lists/${pl.id}/deliver`, {}, DWH))
  assert.match(d.invoices[0].invoiceNo, /^INV-/); assert.match(d.invoices[0].deliveryNo, /^DN-/)
  const x = await soGet(b.id)
  assert.equal(x.status, 'invoiced'); assert.equal(n(x.lines[0].delivered), 7)
  await sound()
})

test('O6 invoiced, then too little stock: the invoice stays, the delivery is refused, no cost is posted, and arriving stock is held for it', async () => {
  await ok(send('/api/items', { brand: 'Generic', sku: 'RARE-1', name: 'Rare part', uom: 'PCS', kind: 'stock', salePrice: '50' }))
  await ok(send('/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'RARE-1', qty: 4, unitCost: '10' }] }))
  const o = await so([{ sku: 'RARE-1', qty: 10 }])
  const i = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, {})))
  const cogs = await balance('5000')
  await refused(send(`/api/sales-invoices/${i.id}/deliver`, {}, DWH), 409, /Not enough stock of RARE-1/)
  assert.equal(await balance('5000'), cogs); assert.equal((await stock('RARE-1')).onHand, 4)
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] }, DWH))
  assert.equal((await soGet(o.id)).status, 'invoiced'); assert.equal(n((await inv(i.id)).lines[0].toDeliver), 6)
  // the order is fully invoiced; what arrives is still held for its customer
  await ok(send('/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'RARE-1', qty: 8, unitCost: '10' }] }))
  assert.equal((await stock('RARE-1')).reserved, 6)
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, {}, DWH))
  assert.deepEqual(await stock('RARE-1'), { onHand: 2, reserved: 0 })
  await sound()
})

test('invoice first, closed with goods still owed: what was invoiced stays held, the rest is let go', async () => {
  const r0 = (await stock('LED-18')).reserved
  const o = await so([{ sku: 'LED-18', qty: 10 }])
  const i = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 4 }] })))
  assert.equal((await stock('LED-18')).reserved, r0 + 10)
  const c = await ok(send(`/api/sales-orders/${o.id}/close`, {}))
  assert.equal(c.status, 'closed'); assert.equal((await stock('LED-18')).reserved, r0 + 4)
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, {}, DWH))
  assert.equal((await stock('LED-18')).reserved, r0)
  await sound()
})

test('returns: a credit note before the goods go out takes them off what is owed; after they go out it puts them back', async () => {
  const o = await so([{ sku: 'LED-12', qty: 10 }]), s0 = await stock('LED-12')
  const i = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, {})))
  // 3 are not wanted after all: nothing left the store, so nothing comes back
  await refused(send(`/api/sales-invoices/${i.id}/credit-note`, { reason: 'Never sent', lines: [{ lineNo: 1, qty: 3, returnQty: 3 }] }, FIN), 409, /./)
  await ok(send(`/api/sales-invoices/${i.id}/credit-note`, { reason: 'Customer needs fewer', lines: [{ lineNo: 1, qty: 3 }] }, FIN))
  assert.equal(n((await inv(i.id)).lines[0].toDeliver), 7); assert.equal(n((await soGet(o.id)).lines[0].onInvoice), 7)
  assert.equal((await stock('LED-12')).onHand, s0.onHand)
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, {}, DWH))
  assert.equal((await stock('LED-12')).onHand, s0.onHand - 7)
  await ok(send(`/api/sales-invoices/${i.id}/credit-note`, { reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: 2, returnQty: 2 }] }, FIN))
  assert.equal((await stock('LED-12')).onHand, s0.onHand - 5)
  assert.equal((await stock('LED-12')).reserved, s0.reserved - 10, 'nothing is held for the order any more')
  await sound()
})

test('O8 invoice, payment, delivery note: the goods wait for full payment, and the refusal says what is still to pay', async () => {
  await saleOrder('pay_first')
  const o = await so([{ sku: 'LED-12', qty: 10 }])
  await early(send(`/api/sales-orders/${o.id}/deliver`, {}), /paid before its goods go out/)
  await early(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true }), /paid before its goods go out/)
  await early(send('/api/delivery-notes', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }), /invoice is paid/)
  assert.ok(!((await get('/api/pick-lists?wh=WH-DXB-MAIN', DWH)).json().ready as Row[]).some(r => r.id === o.id), 'not offered to pick')
  assert.notEqual((await send('/api/pick-lists', { wh: 'WH-DXB-MAIN', soIds: [o.id] }, DWH)).statusCode, 200)
  const i = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, {}))), total = n(i.total)
  assert.equal((await inv(i.id)).payFirst, true)
  assert.ok(!(await inv(i.id)).actions.includes('deliver')); assert.ok(!(await inv(i.id, DWH)).actions.includes('deliver'))
  await early(send(`/api/sales-invoices/${i.id}/deliver`, {}, DWH), new RegExp(`AED ${total.toFixed(2)} is still to pay`))
  await pay(i.id, (total - 100).toFixed(2))
  await early(send(`/api/sales-invoices/${i.id}/deliver`, {}, DWH), /AED 100\.00 is still to pay/)
  await pay(i.id, '100')
  assert.ok((await inv(i.id, DWH)).actions.includes('deliver'))
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, {}, DWH))
  // a direct invoice of this company waits for its payment as well; a service alone has nothing to wait for
  const d = doc(await ok(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] })))
  assert.equal(d.payFirst ?? (await inv(d.id)).payFirst, true)
  await early(send(`/api/sales-invoices/${d.id}/deliver`, {}, DWH), /still to pay/)
  await pay(d.id, d.total); await ok(send(`/api/sales-invoices/${d.id}/deliver`, {}, DWH))
  const s = doc(await ok(send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SRV-FIT', qty: 1 }] })))
  assert.equal((await inv(s.id)).payFirst, false)
  // a credit note for the unpaid part settles it too
  const o2 = await so([{ sku: 'LED-12', qty: 4 }]), i2 = doc(await ok(send(`/api/sales-orders/${o2.id}/invoice`, {})))
  await pay(i2.id, (n(i2.total) * 3 / 4).toFixed(2))
  await ok(send(`/api/sales-invoices/${i2.id}/credit-note`, { reason: 'One not wanted', lines: [{ lineNo: 1, qty: 1 }] }, FIN))
  await ok(send(`/api/sales-invoices/${i2.id}/deliver`, {}, DWH))
  await sound()
})

test('O4 the setting changes while orders are open: each order and invoice keeps the order of documents it started with', async () => {
  const paid = await so([{ sku: 'LED-12', qty: 2 }]), ip = doc(await ok(send(`/api/sales-orders/${paid.id}/invoice`, {})))
  await saleOrder('invoice_first')
  const first = await so([{ sku: 'LED-12', qty: 2 }]), i1 = doc(await ok(send(`/api/sales-orders/${first.id}/invoice`, { lines: [{ lineNo: 1, qty: 1 }] })))
  await publish('sales', {})
  const usual = await so([{ sku: 'LED-12', qty: 2 }])
  assert.deepEqual((await soGet(first.id)).saleOrder, ['invoice_first']); assert.equal(usual.saleOrder, undefined)
  await early(send(`/api/sales-orders/${first.id}/deliver`, {}), /invoiced before/)
  await early(send(`/api/sales-invoices/${ip.id}/deliver`, {}), /still to pay/)
  await ok(send(`/api/sales-invoices/${i1.id}/deliver`, {}))
  await ok(send(`/api/sales-invoices/${doc(await ok(send(`/api/sales-orders/${first.id}/invoice`, {}))).id}/deliver`, {}))
  await pay(ip.id, ip.total); await ok(send(`/api/sales-invoices/${ip.id}/deliver`, {}))
  await ok(send(`/api/sales-orders/${usual.id}/deliver`, {})); await ok(send(`/api/sales-orders/${usual.id}/invoice`, {}))
  await sound()
})

test('more than one order allowed: the user picks; both a delivery note and an invoice ahead on one order still add up', async () => {
  await saleOrder('delivery_first', 'together', 'invoice_first')
  const s0 = await stock('LED-12')
  const o = await so([{ sku: 'LED-12', qty: 10 }])
  for (const a of ['deliver', 'deliver_invoice', 'invoice']) assert.ok(o.actions.includes(a), a)
  await ok(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 3 }] }))
  // 5 invoiced: the 3 that went out, and 2 ahead
  const i = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, { lines: [{ lineNo: 1, qty: 5 }] })))
  assert.equal(n((await inv(i.id)).lines[0].toDeliver), 2)
  // the order may send only what no invoice already promises
  await refused(send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 6 }] }), 409, /LED-12/)
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, {}))
  await ok(send(`/api/sales-orders/${o.id}/invoice`, { deliver: true }))
  const x = await soGet(o.id)
  assert.equal(x.status, 'invoiced'); assert.equal(n(x.lines[0].delivered), 10)
  assert.equal((await stock('LED-12')).onHand, s0.onHand - 10); assert.equal((await stock('LED-12')).reserved, s0.reserved)
  await sound()
})

test('no part deliveries: an invoice raised ahead keeps that rule at its delivery note', async () => {
  await publish('sales', { rules: { saleOrder: ['invoice_first'], partialDelivery: false } })
  const o = await so([{ sku: 'LED-12', qty: 4 }]), i = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, {})))
  await refused(send(`/api/sales-invoices/${i.id}/deliver`, { lines: [{ lineNo: 1, qty: 1 }] }), 409, /part/i)
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, {}))
  await sound()
})

test('O3 a branch with its own order: Sharjah invoices first while the company delivers first', async () => {
  await publish('sales', {})
  const t = await ok(send('/api/process/templates', { flow: 'sales', scopeKind: 'branch', branchId: 'BR-SHJ' }))
  await publish('sales', { rules: { saleOrder: ['invoice_first'] } }, t.id)
  const d = await so([{ sku: 'LED-12', qty: 2 }]), s = await so([{ sku: 'LED-12', qty: 2 }], {}, OWN, 'WH-SHJ')
  assert.equal(d.saleOrder, undefined); assert.deepEqual(s.saleOrder, ['invoice_first'])
  assert.deepEqual(((await get('/api/company')).json() as Row).docOrders.sale, { 'BR-SHJ': ['invoice_first'] })
  await ok(send(`/api/sales-orders/${d.id}/invoice`, { deliver: true }))
  await early(send(`/api/sales-orders/${s.id}/deliver`, {}, WH), /invoiced before/)
  const i = doc(await ok(send(`/api/sales-orders/${s.id}/invoice`, {}, FIN)))
  await ok(send(`/api/sales-invoices/${i.id}/deliver`, {}, WH))
  await sound()
})

test('POS: the till sells and hands over the goods whatever the order of documents', async () => {
  await saleOrder('pay_first')
  const till = ((await get('/api/pos')).json().terminals as Row[]).find(t => t.wh === 'WH-DXB-MAIN') ?? await ok(send('/api/pos/terminals', { name: 'Till DO', wh: 'WH-DXB-MAIN' }))
  const sh = await ok(send('/api/pos/shifts', { terminalId: till.id, float: '100' }, SAL))
  const r = await send('/api/pos/sales', { shiftId: sh.id ?? sh.shift?.id, lines: [{ sku: 'LED-12', qty: 1, price: 40 }], cash: 100, card: 0 }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM sales_invoice WHERE company_id='marwa' AND pay_first AND customer_ref=$1`, [sh.docNo ?? sh.shift?.docNo])).rows[0].n, 0)
  await sound()
})

test('bill then goods receipt: Goods in Transit fills with the bill and clears with the goods; receiving early is refused', async () => {
  await publish('sales', {}); await buyOrder('bill_first')
  const s0 = await stock('LED-12')
  const p = await po([{ sku: 'LED-12', qty: 10, unitPrice: '20' }])
  assert.deepEqual(p.buyOrder, ['bill_first']); assert.ok(!p.actions.includes('receive')); assert.ok(p.actions.includes('bill'))
  await early(send(`/api/purchase-orders/${p.id}/receive`, {}), /bill of .* comes before its goods/)
  await early(send(`/api/purchase-orders/${p.id}/receive`, { lines: [{ lineNo: 1, qty: 1 }] }), /comes before its goods/)
  await early(send('/api/goods-receipts', { poId: p.id, lines: [{ lineNo: 1, qty: 1 }] }), /comes before its goods/)
  await early(send('/api/goods-receipts', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitCost: '20' }] }), /bill comes before the goods/)
  await refused(bill(p.id, [{ poLineNo: 1, qty: 11 }]), 409, /still to bill/)
  // the list several orders are received from offers only what is billed and still to come; the buttons know the order in force
  const open = async () => ((await get(`/api/goods-receipts/open-lines?supplierId=s2`)).json() as Row[]).filter(l => l.poId === p.id)
  assert.equal((await open()).length, 0)
  assert.deepEqual(((await get('/api/company')).json() as Row).docOrders.buy['BR-DXB'], ['bill_first'])
  const b1 = await ok(bill(p.id, [{ poLineNo: 1, qty: 6 }]))
  const j = await journal(b1.id)
  assert.equal(j['1350'], 120); assert.equal(j['2150'], undefined); assert.equal((await stock('LED-12')).onHand, s0.onHand)
  assert.deepEqual((await open()).map(l => n(l.toReceive)), [6]); assert.ok(!('transit' in (await open())[0]!))
  let x = await poGet(p.id)
  assert.ok(x.actions.includes('receive')); assert.ok(!x.actions.includes('cancel'), 'goods paid for are on their way')
  await refused(send(`/api/purchase-orders/${p.id}/cancel`, {}), 409, /already billed and still to come/)
  await early(send(`/api/purchase-orders/${p.id}/receive`, { lines: [{ lineNo: 1, qty: 7 }] }), /only 6 is billed/)
  await ok(send(`/api/purchase-orders/${p.id}/receive`, { lines: [{ lineNo: 1, qty: 2 }] }))
  await refused(send(`/api/purchase-orders/${p.id}/close`, {}), 409, /already billed and still to come/)
  await ok(send(`/api/purchase-orders/${p.id}/receive`, {}))
  x = await poGet(p.id)
  assert.equal(n(x.lines[0].received), 6); assert.ok(!x.actions.includes('receive')); assert.ok(x.actions.includes('close'))
  await ok(bill(p.id)); await ok(send(`/api/purchase-orders/${p.id}/receive`, {}))
  x = await poGet(p.id)
  assert.equal(x.status, 'received'); assert.equal(n(x.lines[0].received), 10); assert.ok(!x.actions.includes('bill'))
  assert.equal((await stock('LED-12')).onHand, s0.onHand + 10)
  await sound()
})

test('both purchase orders allowed, a purchase return, an overseas supplier, and the setting changed with an order open', async () => {
  await buyOrder('receipt_first', 'bill_first')
  const p = await po([{ sku: 'LED-18', qty: 10, unitPrice: '30' }])
  assert.ok(p.actions.includes('receive') && p.actions.includes('bill'))
  await ok(send(`/api/purchase-orders/${p.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }))
  const b = await ok(bill(p.id, [{ poLineNo: 1, qty: 10 }]))
  const j = await journal(b.id)
  assert.equal(j['2150'], 120, 'what came in'); assert.equal(j['1350'], 180, 'what is still to come')
  await buyOrder('receipt_first') // changed while it is open: this order keeps its own
  await ok(send(`/api/purchase-orders/${p.id}/receive`, {}))
  await ok(send('/api/purchase-returns', { poId: p.id, reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: 3 }] }))
  await sound()
  await buyOrder('bill_first')
  const im = await po([{ sku: 'LED-18', qty: 5, unitPrice: '30' }], 's1')
  await early(send(`/api/purchase-orders/${im.id}/receive`, {}), /comes before its goods/)
  await ok(bill(im.id, undefined, FIN, 's1')); await ok(send(`/api/purchase-orders/${im.id}/receive`, {}))
  await sound()
  // nothing billed yet: the order can still be cancelled
  const c = await po([{ sku: 'LED-18', qty: 5, unitPrice: '30' }])
  assert.equal((await ok(send(`/api/purchase-orders/${c.id}/cancel`, {}))).status, 'cancelled')
  await publish('purchase', {})
})

test('O2 two companies: the second one pays first, the first is untouched', async () => {
  await publish('sales', {})
  const r = await ok(send('/api/companies', { name: 'Marwa Coast Electricals', owner: { name: 'Omar Haddad', email: 'omar@marwaelectric.example', password: 'Electric-2026' }, branch: { code: 'ajm', name: 'Ajman', city: 'Ajman' } }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE company_id=$1', [r.id])
  const O2 = await login(app, 'omar@marwaelectric.example', 'Electric-2026')
  const wh = (await ok(send('/api/warehouses', { code: 'AJM-1', name: 'Ajman Store', branchId: ((await get('/api/branches', O2)).json() as Row[])[0]!.id }, O2))).id
  await ok(send('/api/items', { brand: 'Generic', sku: 'EL-1', name: 'Cable', uom: 'PCS', kind: 'stock', salePrice: '10' }, O2))
  await ok(send('/api/adjustments', { wh, reason: 'found', lines: [{ sku: 'EL-1', qty: 50, unitCost: '5' }] }, O2))
  const cust = await ok(send('/api/customers', { name: 'Ajman Builders', city: 'Ajman', phone: '+971501234567', creditLimit: '100000' }, O2))
  await get('/api/process/setup', O2)
  await publish('sales', { rules: { saleOrder: ['pay_first'] } }, 'pt-sales', O2)
  const o = await ok(send('/api/sales-orders', { customerId: cust.id, wh, lines: [{ sku: 'EL-1', qty: 5 }] }, O2))
  const c = await ok(send(`/api/sales-orders/${o.id}/confirm`, {}, O2))
  assert.deepEqual(c.saleOrder, ['pay_first'])
  await early(send(`/api/sales-orders/${o.id}/deliver`, {}, O2), /paid before/)
  const mine = await so([{ sku: 'LED-12', qty: 1 }])
  assert.equal(mine.saleOrder, undefined); await ok(send(`/api/sales-orders/${mine.id}/deliver`, {}))
})

test('an invoice raised ahead can be deleted by the Owner: the order may be invoiced again; an order invoiced ahead cannot be changed or cancelled', async () => {
  await saleOrder('invoice_first')
  const o = await so([{ sku: 'LED-12', qty: 5 }]), i = doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, {}))), r0 = await stock('LED-12')
  const now = await soGet(o.id)
  for (const a of ['cancel', 'amend']) assert.ok(!now.actions.includes(a), a)
  await refused(send(`/api/sales-orders/${o.id}/amend`, { version: now.version, lines: [{ sku: 'LED-12', qty: 1 }] }), 409, /./)
  assert.equal((await send(`/api/sales-orders/${o.id}/cancel`, {})).statusCode, 409)
  await ok(send(`/api/chain-delete/sales_invoice/${i.id}`, { ids: [i.id], reason: 'Raised by mistake', password: PW }))
  const x = await soGet(o.id)
  assert.equal(n(x.lines[0].toInvoiceAhead), 5); assert.ok(x.actions.includes('invoice')); assert.deepEqual(await stock('LED-12'), r0)
  await ok(send(`/api/sales-invoices/${doc(await ok(send(`/api/sales-orders/${o.id}/invoice`, {}))).id}/deliver`, {}))
  await sound()
  await publish('sales', {})
})

test('with approvals: an invoice raised ahead waits for the Owner, then its delivery note waits too; a step out of turn is refused before it waits', async () => {
  const rule = (gate: string) => ({ id: `r-${gate}`, name: `Check ${gate}`, gate: `${gate}.post`, conditions: {}, levels: [{ roles: ['owner'] }] })
  await publish('sales', { rules: { saleOrder: ['invoice_first'] }, approvals: [rule('invoice'), rule('delivery')] })
  const o = await so([{ sku: 'LED-12', qty: 3 }])
  const held = async (docType: string, path: string, cookie: string) => {
    assert.equal((await send(`/api${path}`, {}, cookie)).json().error, 'approval_required')
    const d = await ok(send('/api/posting-drafts', { docType, path, payload: {}, summary: { party: 'x', amount: '1' } }, cookie)).then(r => r.draft)
    const s = await ok(send(`/api/posting-drafts/${d.id}/submit`, {}, cookie))
    assert.equal(s.submitted, false)
    const seen = await ok(get(`/api/posting-drafts/${d.id}`))
    await ok(send(`/api/approvals/${seen.approval.requestId}/approve`, {}))
    return ok(send(`/api/posting-drafts/${d.id}/submit`, {}, cookie))
  }
  const early1 = await ok(send('/api/posting-drafts', { docType: 'delivery', path: `/sales-orders/${o.id}/deliver`, payload: {}, summary: {} }, DWH)).then(r => r.draft)
  assert.equal((await send(`/api/posting-drafts/${early1.id}/submit`, {}, DWH)).statusCode, 409)
  await ok(send(`/api/posting-drafts/${early1.id}`, {}, DWH, 'DELETE'))
  await held('invoice', `/sales-orders/${o.id}/invoice`, SAL)
  const id = (await owner.query('SELECT id FROM sales_invoice WHERE company_id=$1 AND so_id=$2', ['marwa', o.id])).rows[0].id
  await held('delivery', `/sales-invoices/${id}/deliver`, DWH)
  assert.equal(n((await soGet(o.id)).lines[0].delivered), 3)
  await sound()
  await publish('sales', {})
})

test('migration 172: undone and applied again; refused while a setup still chooses an order', async () => {
  const root = new URL('../', import.meta.url), undo = readFileSync(new URL('db/undo/172_document_orders_undo.sql', root), 'utf8').replace(/^\s*(BEGIN|COMMIT);/gm, '')
  await saleOrder('pay_first')
  const c = await owner.connect()
  const go = async () => { await c.query('BEGIN'); try { await c.query(undo); await c.query(readFileSync(new URL('migrations/172_document_orders.sql', root), 'utf8')) } finally { await c.query('ROLLBACK') } }
  try {
    await assert.rejects(go(), /still chooses an order of documents/)
    await publish('sales', {})
    await owner.query(`UPDATE process_version SET status='retired' WHERE template_id NOT IN ('pt-sales','pt-purchase') OR company_id <> 'marwa'`)
    await go()
  } finally { c.release() }
})
