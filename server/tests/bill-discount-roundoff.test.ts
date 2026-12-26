// Client, 26 Dec: a discount on the whole bill and a typed round-off, each an entry of its own in the ledger, on every sales and
// purchase document. Expected amounts are worked by hand in the comments.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { allowCurrencies, setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let SAL = '', FIN = '', OWN = '', PUR = '', WHM = ''
const T = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10)
before(async () => {
  ({ app, owner, teardown } = await setup()); await allowCurrencies(owner)
  const users = (await owner.query<{ email: string; role: string }>('SELECT u.email, r.name AS role FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id')).rows
  const by = (re: RegExp) => { const u = users.find(x => re.test(x.role)); assert.ok(u, `no user with role ${re}: ${users.map(x => x.role).join(', ')}`); return u!.email }
  SAL = await login(app, 'aisha@marwacoast.example'); FIN = await login(app, 'arjun@marwacoast.example')
  OWN = await login(app, by(/owner|admin/i)); PUR = OWN; WHM = OWN // the sample warehouse supervisor works in Sharjah only
})
after(async () => teardown?.())
const send = async (method: 'POST' | 'PUT' | 'GET', url: string, cookie: string, payload?: object, code = 200) => {
  const r = await app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
  assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json()
}
/** The journal of a document as { account: debit - credit }. */
const ledger = async (type: string, id: string) => Object.fromEntries((await owner.query<{ account: string; amt: string }>(
  `SELECT l.account, sum(l.debit - l.credit)::text AS amt FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id WHERE j.source_type=$1 AND j.source_id=$2 GROUP BY 1`, [type, id])).rows.map(r => [r.account, Number(r.amt)]))
const acc: Record<string, string> = {}
const code = async (purpose: string) => acc[purpose] ??= (await owner.query('SELECT a.code FROM account a JOIN app_user u ON u.company_id=a.company_id WHERE u.email=$1 AND a.purpose=$2', ['aisha@marwacoast.example', purpose])).rows[0]!.code
const has = async (j: Record<string, number>, want: Record<string, number>) => { for (const [k, v] of Object.entries(want)) assert.equal(j[await code(k)] ?? 0, v, `${k}: ${JSON.stringify(j)}`) }
const S = { customerId: 'c5', wh: 'WH-DXB-MAIN', date: T }
const two = [{ sku: 'LED-12', qty: '10', unitPrice: '40' }, { sku: 'SWT-1G', qty: '10', unitPrice: '20' }] // 400 + 200 = 600

test('direct invoice: 600 less 50 on the whole bill, VAT 27.50, round-off -0.50 = 577.00; both in their own ledgers', async () => {
  const v = await send('POST', '/api/sales-invoices', FIN, { ...S, saleType: 'credit', docDiscount: '50', roundOff: '-0.5', lines: two })
  assert.deepEqual([v.subtotal, v.vat, v.roundOff, v.total], ['550.00', '27.50', '-0.50', '577.00'])
  await has(await ledger('sales_invoice', v.id), { ar: 577, sales: -600, discount_allowed: 50, vat_out: -27.5, rounding: 0.5 })
})

test('a round-off up, by any amount typed; one that takes off more than the total, or is no number, is refused', async () => {
  const v = await send('POST', '/api/sales-invoices', FIN, { ...S, saleType: 'credit', roundOff: '6.1', lines: [two[0]] }) // 400 + 20 + 6.10
  assert.equal(v.total, '426.10')
  await has(await ledger('sales_invoice', v.id), { ar: 426.1, sales: -400, discount_allowed: 0, vat_out: -20, rounding: -6.1 })
  const m = await send('POST', '/api/sales-invoices', FIN, { ...S, saleType: 'credit', roundOff: '-11', lines: [two[0]] })
  assert.equal(m.total, '409.00')
  assert.match((await send('POST', '/api/sales-invoices', FIN, { ...S, roundOff: '-421', lines: [two[0]] }, 400)).message, /more than the total/)
  await send('POST', '/api/sales-invoices', FIN, { ...S, roundOff: 'abc', lines: [two[0]] }, 400)
})

test('quotation → order → part deliveries → two invoices → credit: both amounts are carried once and come back in full', async () => {
  const q = await send('POST', '/api/quotations', SAL, { ...S, branchId: (await owner.query(`SELECT branch_id FROM warehouse WHERE id='WH-DXB-MAIN'`)).rows[0].branch_id, docDiscount: '60', roundOff: '-0.4', lines: two })
  assert.deepEqual([q.subtotal, q.vat, q.roundOff, q.total], ['540.00', '27.00', '-0.40', '566.60'])
  const o = await send('POST', `/api/quotations/${q.id}/convert`, SAL, {})
  assert.deepEqual([o.total, o.roundOff, o.roundOffLeft], ['566.60', '-0.40', '-0.40'])
  assert.deepEqual(o.lines.map((l: { docDiscount: string }) => l.docDiscount), ['40.00', '20.00'])
  await send('POST', `/api/sales-orders/${o.id}/confirm`, SAL, {})
  await send('POST', `/api/sales-orders/${o.id}/deliver`, WHM, { date: T })
  // 3 of the 10 lamps: 120 less 12; no round-off on a part invoice unless typed
  const a = await send('POST', `/api/sales-orders/${o.id}/invoice`, FIN, { date: T, lines: [{ lineNo: 1, qty: '3' }] })
  assert.deepEqual([a.subtotal, a.roundOff, a.total], ['108.00', '0.00', '113.40'])
  const b = await send('POST', `/api/sales-orders/${o.id}/invoice`, FIN, { date: T })
  assert.deepEqual([b.subtotal, b.vat, b.roundOff, b.total], ['432.00', '21.60', '-0.40', '453.20'])
  assert.equal((Number(a.total) + Number(b.total)).toFixed(2), '566.60')
  await has(await ledger('sales_invoice', b.id), { ar: 453.2, sales: -480, discount_allowed: 48, vat_out: -21.6, rounding: 0.4 })
  // credit 1 lamp of 7, then the rest: the invoice is cleared exactly, and every ledger nets to nil
  const c1 = await send('POST', `/api/sales-invoices/${b.id}/credit-note`, FIN, { date: T, reason: 'damaged', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })
  assert.deepEqual([c1.creditNote.subtotal, c1.creditNote.roundOff, c1.creditNote.total], ['36.00', '0.00', '37.80'])
  const c2 = await send('POST', `/api/sales-invoices/${b.id}/credit-note`, FIN, { date: T, reason: 'all back', lines: [{ lineNo: 1, qty: '6', returnQty: '6' }, { lineNo: 2, qty: '10', returnQty: '10' }] })
  assert.equal(c2.creditNote.roundOff, '-0.40'); assert.equal(Number(c2.outstanding), 0)
  const all = [await ledger('sales_invoice', b.id), await ledger('credit_note', c1.creditNote.id), await ledger('credit_note', c2.creditNote.id)]
  for (const p of ['sales', 'discount_allowed', 'vat_out', 'rounding', 'ar']) { const k = await code(p); assert.equal(all.reduce((t, j) => t + (j[k] ?? 0), 0).toFixed(2), '0.00', p) }
})

test('invoice from an order: the discount and the round-off can be changed on the invoice; a typed credit round-off cannot give back more than the invoice', async () => {
  const o = await send('POST', '/api/sales-orders', SAL, { ...S, docDiscount: '60', roundOff: '1', lines: two })
  await send('POST', `/api/sales-orders/${o.id}/confirm`, SAL, {}); await send('POST', `/api/sales-orders/${o.id}/deliver`, WHM, { date: T })
  const v = await send('POST', `/api/sales-orders/${o.id}/invoice`, FIN, { date: T, docDiscount: '30', roundOff: '-0.5' }) // 570 + 28.50 - 0.50
  assert.deepEqual([v.subtotal, v.vat, v.total], ['570.00', '28.50', '598.00'])
  await has(await ledger('sales_invoice', v.id), { ar: 598, sales: -600, discount_allowed: 30, vat_out: -28.5, rounding: 0.5 })
  assert.match((await send('POST', `/api/sales-invoices/${v.id}/credit-note`, FIN, { date: T, reason: 'back', roundOff: '5', lines: [{ lineNo: 1, qty: '10' }, { lineNo: 2, qty: '10' }] }, 400)).message, /more than invoice/)
})

test('an edited order and quotation keep what is sent: the discount box is a discount of the document, not of its lines', async () => {
  const o = await send('POST', '/api/sales-orders', SAL, { ...S, docDiscount: '60', roundOff: '-0.4', lines: two })
  const e = await send('PUT', `/api/sales-orders/${o.id}`, SAL, { ...S, version: o.version, docDiscount: '30', roundOff: '0.5', lines: two })
  assert.deepEqual([e.subtotal, e.roundOff, e.total], ['570.00', '0.50', '599.00'])
  assert.equal(e.lines.reduce((t: number, l: { docDiscount: string }) => t + Number(l.docDiscount), 0), 30)
})

test('two orders on one invoice bring both round-offs', async () => {
  const ids = []
  for (const ro of ['-0.4', '0.3']) { const o = await send('POST', '/api/sales-orders', SAL, { ...S, docDiscount: '6', roundOff: ro, lines: [two[0]] }); await send('POST', `/api/sales-orders/${o.id}/confirm`, SAL, {}); await send('POST', `/api/sales-orders/${o.id}/deliver`, WHM, { date: T }); ids.push(o.id) }
  const v = await send('POST', '/api/sales-orders/invoice-many', FIN, { date: T, orders: ids.map(soId => ({ soId, lines: [{ lineNo: 1, qty: '10' }] })) })
  assert.deepEqual([v.subtotal, v.roundOff, v.total], ['788.00', '-0.10', '827.30']) // 2 x 394 + 39.40 - 0.10
  await has(await ledger('sales_invoice', v.id), { sales: -800, discount_allowed: 12, rounding: 0.1 })
})

test('credit note without an invoice, with a discount and a round-off', async () => {
  const r = await send('POST', '/api/credit-notes', FIN, { customerId: 'c5', wh: 'WH-DXB-MAIN', date: T, reason: 'old goods', docDiscount: '10', roundOff: '0.5', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '50' }] })
  assert.equal(r.total, '95.00') // 90 + 4.50 + 0.50
  await has(await ledger('credit_note', r.id), { sales: 100, discount_allowed: -10, vat_out: 4.5, rounding: 0.5, customer_advance: -95 })
})

test('foreign currency: discount and round-off as typed in it; the books take them at the rate', async () => {
  const v = await send('POST', '/api/sales-invoices', FIN, { ...S, saleType: 'credit', fx: { currency: 'USD', rate: '3.6725', pricesIn: 'currency' }, docDiscount: '10', roundOff: '-0.5', lines: [{ sku: 'LED-12', qty: '10', unitPrice: '20' }] })
  assert.equal(Number(v.fxTotal), 199); assert.equal(Number(v.fxRoundOff), -0.5) // 190 + 9.50 - 0.50
  assert.equal(v.roundOff, '-1.84'); assert.equal(v.total, '730.83') // 697.78 + 34.89 - 1.84
})

const supplier = async () => (await owner.query(`SELECT p.id FROM party p JOIN app_user u ON u.company_id=p.company_id WHERE u.email='aisha@marwacoast.example' AND p.kind='supplier' AND p.active AND p.vat_treatment='standard' AND p.currency='AED' ORDER BY p.id LIMIT 1`)).rows[0].id as string
const cost = async (sku: string) => { const r = (await owner.query('SELECT qty::float8 q, avg_cost::float8 a FROM item_cost WHERE sku=$1', [sku])).rows[0]; return { q: r.q as number, v: r.q * r.a as number } }
const po = async (body: object) => { const o = await send('POST', '/api/purchase-orders', PUR, { supplierId: await supplier(), wh: 'WH-DXB-MAIN', date: T, ...body }); await send('POST', `/api/purchase-orders/${o.id}/confirm`, OWN, {}); return o }

test('purchase: the goods come in before the bill discount; two bills take it to Discount Received once, and the round-off', async () => {
  const before = await cost('LED-12')
  const o = await po({ docDiscount: '50', roundOff: '0.5', lines: [{ sku: 'LED-12', qty: '10', unitPrice: '30' }, { sku: 'SWT-1G', qty: '20', unitPrice: '10' }] }) // 500 - 50 + 22.50 + 0.50
  assert.deepEqual([o.subtotal, o.total, o.roundOff], ['450.00', '473.00', '0.50'])
  await send('POST', `/api/purchase-orders/${o.id}/receive`, WHM, { date: T, lines: [{ lineNo: 1, qty: '10' }, { lineNo: 2, qty: '20' }] })
  const now = await cost('LED-12'); assert.ok(Math.abs(now.v - before.v - 300) < 1, `${before.v} → ${now.v}`)
  const b1 = await send('POST', '/api/purchase-bills', FIN, { supplierId: o.supplierId, supplierInvoiceNo: 'RO-1', date: T, poId: o.id, lines: [{ poLineNo: 1, qty: '4' }] })
  assert.deepEqual([b1.subtotal, b1.roundOff, b1.total], ['108.00', '0.00', '113.40']) // 120 less 12
  await has(await ledger('purchase_bill', b1.id), { grni: 120, discount_received: -12, vat_in: 5.4, ap: -113.4, inventory: 0, price_diff: 0 })
  const b2 = await send('POST', '/api/purchase-bills', FIN, { supplierId: o.supplierId, supplierInvoiceNo: 'RO-2', date: T, poId: o.id, lines: [{ poLineNo: 1, qty: '6' }, { poLineNo: 2, qty: '20' }] })
  assert.deepEqual([b2.subtotal, b2.roundOff, b2.total], ['342.00', '0.50', '359.60']); assert.equal(Number(b1.total) + Number(b2.total), 473)
  await has(await ledger('purchase_bill', b2.id), { grni: 380, discount_received: -38, vat_in: 17.1, rounding: 0.5, ap: -359.6, price_diff: 0 })
  // all of it back: the bills are cleared exactly and nothing stays in the two ledgers
  const r = await send('POST', '/api/purchase-returns', PUR, { poId: o.id, date: T, reason: 'wrong goods', lines: [{ lineNo: 1, qty: '10' }, { lineNo: 2, qty: '20' }] })
  assert.deepEqual([r.total, r.roundOff, r.refundDue], ['473.00', '0.50', '0.00'])
  const j = await ledger('purchase_return', r.id); await has(j, { ap: 473, discount_received: 50, rounding: -0.5, vat_in: -22.5, inventory: -500, price_diff: 0 })
})

test('purchase: a discount and a round-off typed on the bill itself, on goods, a service line and an expense', async () => {
  const sup = await supplier(), exp = (await owner.query(`SELECT a.code FROM account a JOIN app_user u ON u.company_id=a.company_id WHERE u.email='aisha@marwacoast.example' AND a.type='Expense' AND a.purpose IS NULL ORDER BY a.code LIMIT 1`)).rows[0].code
  const b = await send('POST', '/api/purchase-bills', FIN, { supplierId: sup, supplierInvoiceNo: 'RO-3', date: T, wh: 'WH-DXB-MAIN', docDiscount: '30', roundOff: '-0.5', lines: [{ sku: 'LED-12', qty: '5', unitPrice: '40' }, { account: exp, description: 'Cleaning', unitPrice: '100' }] })
  assert.deepEqual([b.subtotal, b.vat, b.total], ['270.00', '13.50', '283.00'])
  const j = await ledger('purchase_bill', b.id); await has(j, { inventory: 200, discount_received: -30, vat_in: 13.5, rounding: -0.5, ap: -283 }); assert.equal(j[exp], 100)
})

test('purchase return without an order, with a discount and a round-off', async () => {
  const r = await send('POST', '/api/purchase-returns', PUR, { supplierId: await supplier(), wh: 'WH-DXB-MAIN', date: T, reason: 'faulty', docDiscount: '10', roundOff: '-0.5', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '50' }] })
  assert.equal(r.total, '94.00')
  await has(await ledger('purchase_return', r.id), { supplier_advance: 94, discount_received: 10, vat_in: -4.5, rounding: 0.5 })
})

test('counter sale: both on the bill, inside the till discount limit', async () => {
  const t = (await send('GET', '/api/pos', FIN)).terminals[0] ?? await send('POST', '/api/pos/terminals', OWN, { name: 'Till T', wh: 'WH-DXB-MAIN' })
  const s = await send('POST', '/api/pos/shifts', SAL, { terminalId: t.id, float: '0', date: T })
  const line = { sku: 'SWT-1G', qty: '2', price: '50' }
  const x = await send('POST', '/api/pos/sales', SAL, { shiftId: s.id, lines: [line], docDiscount: '10', roundOff: '-0.5', cash: '100', card: '0' }) // 90 + 4.50 - 0.50
  assert.deepEqual([x.total, x.change], ['94.00', '6.00'])
  await has(await ledger('sales_invoice', x.invoiceId), { sales: -100, discount_allowed: 10, vat_out: -4.5, rounding: 0.5 })
  await send('POST', '/api/pos/sales', SAL, { shiftId: s.id, lines: [line], docDiscount: '20', cash: '100', card: '0' }, 409)
  await send('POST', '/api/pos/sales', SAL, { shiftId: s.id, lines: [line], roundOff: '-40', cash: '100', card: '0' }, 409)
})

test('Settings: an administrator chooses the ledgers; others cannot, and an account used for something else is refused', async () => {
  const mine = (await owner.query(`SELECT a.code FROM account a JOIN app_user u ON u.company_id=a.company_id WHERE u.email='aisha@marwacoast.example' AND a.type='Expense' AND a.purpose IS NULL AND NOT a.bank ORDER BY a.code DESC LIMIT 1`)).rows[0].code
  const std = await send('GET', '/api/settings/bill-adjustments', FIN); assert.equal(std.salesDiscountAccount, null); assert.equal(std.salesDiscountStandard, await code('discount_allowed'))
  const body = { salesDiscountAccount: mine, purchaseDiscountAccount: null, roundOffAccount: null }
  await send('PUT', '/api/settings/bill-adjustments', SAL, body, 403)
  await send('PUT', '/api/settings/bill-adjustments', OWN, { ...body, salesDiscountAccount: await code('sales') }, 400)
  await send('PUT', '/api/settings/bill-adjustments', OWN, body)
  const v = await send('POST', '/api/sales-invoices', FIN, { ...S, saleType: 'credit', docDiscount: '50', lines: two })
  const j = await ledger('sales_invoice', v.id); assert.equal(j[mine], 50); assert.equal(j[await code('discount_allowed')], undefined)
  await send('PUT', '/api/settings/bill-adjustments', OWN, { ...body, salesDiscountAccount: null })
})

test('e-invoice: the round-off is stated as the rounding amount and the document passes its checks', async () => {
  const v = await send('POST', '/api/sales-invoices', FIN, { ...S, saleType: 'credit', docDiscount: '50', roundOff: '-0.5', lines: two })
  const x = await app.inject({ method: 'GET', url: `/api/einvoicing/invoice/${v.id}/xml`, headers: { cookie: FIN } })
  if (x.statusCode === 200) { assert.match(x.body, /PayableRoundingAmount currencyID="AED">-0\.50</); assert.match(x.body, /PayableAmount currencyID="AED">577\.00</); assert.equal(x.headers['x-pint-ae-check'], 'passed') }
  else assert.fail(`${x.statusCode} ${x.body}`)
})

test('the books balance, and the undo stops while a document uses either amount', async () => {
  const r = (await owner.query('SELECT sum(debit)::text d, sum(credit)::text c FROM journal_line')).rows[0]; assert.equal(r.d, r.c)
  await assert.rejects(owner.query(await readFile(new URL('../db/undo/310_bill_discount_roundoff_undo.sql', import.meta.url), 'utf8')), /cannot be undone/)
  await owner.query('ROLLBACK').catch(() => {})
})
