// GL verification fixes: branch books (FX revaluation, goods in transit), cost centres on transactions,
// advances applied to invoices and bills, purchase returns with debit notes, and price differences on stock held.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { allowCurrencies, setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup()); await allowCurrencies(owner)
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const r2 = (n: number) => Math.round(n * 100) / 100
const day = (n: number) => { const d = new Date(Date.now() + 4 * 3600e3); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
/** Net (debit − credit) of an account on a branch (or all), from the ledger. */
const net = async (code: string, branch?: string, party?: string) => r2(Number((await owner.query(
  `SELECT COALESCE(sum(debit - credit), 0) AS v FROM journal_line WHERE company_id='marwa' AND account=$1 AND ($2::text IS NULL OR branch_id=$2) AND ($3::text IS NULL OR party_id=$3)`,
  [code, branch ?? null, party ?? null])).rows[0].v))
/** Every branch's own lines balance. */
const branchesBalance = async () => (await owner.query(
  `SELECT branch_id, sum(debit) AS dr, sum(credit) AS cr FROM journal_line WHERE company_id='marwa' GROUP BY branch_id HAVING sum(debit) <> sum(credit)`)).rows
const linesOf = async (sourceId: string) => (await owner.query(
  `SELECT l.account, l.branch_id AS branch, l.debit::float8 AS dr, l.credit::float8 AS cr, l.cost_centre AS cc, l.party_id AS party, j.source_type AS src
     FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id WHERE j.company_id='marwa' AND j.source_id=$1 ORDER BY l.id`, [sourceId])).rows

test('a transfer received at another branch clears goods in transit on the sending branch; each branch balances', async () => {
  const t = await ok(send('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 20 }] }, OWN))
  await ok(send(`/api/transfers/${t.id}/dispatch`, {}, OWN))
  await ok(send(`/api/transfers/${t.id}/receive`, { lines: [{ lineNo: 1, qty: 15 }] }, WH))
  await ok(send(`/api/transfers/${t.id}/receive`, {}, WH))
  assert.equal(await net('1350', 'BR-DXB'), 0, 'transit cleared at Dubai')
  assert.equal(await net('1350', 'BR-SHJ'), 0, 'no transit at Sharjah')
  assert.equal(r2(await net('1360', 'BR-DXB') + await net('1360', 'BR-SHJ')), 0, 'inter-branch nets to nil')
  assert.ok(await net('1360', 'BR-DXB') > 0, 'Dubai is owed by Sharjah')
  assert.deepEqual(await branchesBalance(), [])
  // within one branch no clearing is needed
  const t2 = await ok(send('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-DXB-AQZ', lines: [{ sku: 'LED-12', qty: 2 }] }, OWN))
  await ok(send(`/api/transfers/${t2.id}/dispatch`, {}, OWN))
  await ok(send(`/api/transfers/${t2.id}/receive`, {}, OWN))
  assert.ok((await linesOf(t2.id)).every(l => l.account !== '1360'))
})

test('FX revaluation posts one journal per branch with its own unrealised gain or loss', async () => {
  await ok(send('/api/sales-invoices', { customerId: 'c2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }], fx: { currency: 'USD', rate: '3.6725' } }, OWN))
  await ok(send('/api/sales-invoices', { customerId: 'c2', wh: 'WH-AUH-MUS', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '200' }], fx: { currency: 'USD', rate: '3.6725' } }, OWN))
  await ok(send('/api/fx-rates', { currency: 'USD', date: day(0), rate: '3.66' }, FIN, 'PUT'))
  const r = await ok(send('/api/fx/revalue', { date: day(0) }, FIN))
  assert.equal(r.journals.length, 2)
  assert.match(r.journal, /, /)
  const shj = r.journals.find((x: { branchId: string }) => x.branchId === 'BR-SHJ'), auh = r.journals.find((x: { branchId: string }) => x.branchId === 'BR-AUH')
  assert.ok(Number(shj.amount) < 0 && Number(auh.amount) < 0)
  // the gain or loss sits on the branch of the receivable; each branch's lines balance on their own
  const lines = (await owner.query(`SELECT l.account, l.branch_id, j.branch_id AS jb FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id WHERE j.company_id='marwa' AND j.source_type LIKE 'fx_revaluation%'`)).rows
  assert.ok(lines.every(l => l.branch_id === l.jb), 'every line on its journal\'s branch')
  assert.equal(await net('4310'), 0, 'reversed the next day')
  assert.deepEqual(await branchesBalance(), [])
})

test('cost centres: a bill line keeps its own; income and expense default to the item, the party, then the branch', async () => {
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'RENT-1', branchId: 'BR-AUH', lines: [{ account: '6100', description: 'Rent', unitPrice: 1000, costCentre: 'HO' }] }, FIN))
  const bl = await linesOf(bill.id)
  assert.equal(bl.find(l => l.account === '6100')!.cc, 'HO')
  assert.equal(bl.find(l => l.account === '2100')!.cc, null, 'balance sheet lines are not tagged by default')
  // header cost centre for the whole bill
  const b2 = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'UTIL-1', branchId: 'BR-AUH', costCentre: 'HO', lines: [{ account: '6300', unitPrice: 50 }] }, FIN))
  assert.equal((await linesOf(b2.id)).find(l => l.account === '6300')!.cc, 'HO')
  // a bill without one falls back to the branch's cost centre
  const b3 = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'UTIL-2', branchId: 'BR-AUH', lines: [{ account: '6300', unitPrice: 60 }] }, FIN))
  const branchCc = (await owner.query(`SELECT upper(code) AS c FROM branch WHERE company_id='marwa' AND id='BR-AUH'`)).rows[0].c
  assert.equal((await linesOf(b3.id)).find(l => l.account === '6300')!.cc, branchCc)
  // an unknown cost centre is refused
  assert.equal((await send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'UTIL-3', branchId: 'BR-AUH', lines: [{ account: '6300', unitPrice: 1, costCentre: 'NOPE' }] }, FIN)).statusCode, 400)
  // item cost centre wins over the customer's; the customer's over the branch's
  await owner.query(`UPDATE item SET cost_centre='HO' WHERE company_id='marwa' AND sku='LED-12'`)
  const dxbCc = (await owner.query(`SELECT upper(code) AS c FROM branch WHERE company_id='marwa' AND id='BR-DXB'`)).rows[0].c
  await owner.query(`UPDATE party SET cost_centre=$1 WHERE company_id='marwa' AND id='c2'`, [dxbCc])
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c2', wh: 'WH-AUH-MUS', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '50' }, { sku: 'MCB-32', qty: 1, unitPrice: '30' }] }, OWN))
  const il = await linesOf(inv.id)
  const sales = il.filter(l => l.account === '4000')
  assert.deepEqual(sales.map(l => [l.cc, l.cr]).sort(), [[dxbCc, 30], ['HO', 50]])
  await ok(send(`/api/sales-invoices/${inv.id}/deliver`, {}, OWN))
  const dl = (await owner.query(`SELECT l.account, l.cost_centre AS cc FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
    WHERE j.company_id='marwa' AND j.source_type='delivery_note' AND j.narration LIKE '%' || $1 || '%'`, [inv.docNo])).rows
  assert.deepEqual(dl.filter(l => l.account === '5000').map(l => l.cc).sort(), [dxbCc, 'HO'], 'cost of sales on each item\'s cost centre')
  await owner.query(`UPDATE item SET cost_centre=NULL WHERE company_id='marwa' AND sku='LED-12'`)
  await owner.query(`UPDATE party SET cost_centre=NULL WHERE company_id='marwa' AND id='c2'`)
  // every income and expense line posted by documents now carries a cost centre
  const untagged = (await owner.query(`SELECT count(*)::int AS n FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account
    JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
    WHERE l.company_id='marwa' AND a.type IN ('Income','Expense') AND l.cost_centre IS NULL AND j.source_type <> 'adjustment'`)).rows[0].n
  assert.equal(untagged, 0)
})

test('a customer advance is applied to a later invoice: Dr Advances from Customers, Cr Receivables; once only', async () => {
  const rc = await ok(send('/api/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: '500', branchId: 'BR-SHJ' }, FIN))
  assert.ok(rc.docNo)
  assert.equal((await ok(get('/api/advances/c3', FIN))).customer, '500.00')
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '100' }] }, OWN))
  assert.equal(inv.total, '420.00')
  assert.equal((await send(`/api/sales-invoices/${inv.id}/apply-advance`, {}, SAL)).statusCode, 403, 'sales cannot apply advances')
  const a = await ok(send(`/api/sales-invoices/${inv.id}/apply-advance`, {}, FIN))
  assert.equal(a.amount, '420.00'); assert.equal(a.outstanding, '0.00'); assert.equal(a.advanceLeft, '80.00')
  assert.match(a.docNo, /^ADV-/)
  const l = await linesOf(a.id)
  // the advance sat on Sharjah, the invoice is Dubai's: it moves over through inter-branch clearing
  assert.deepEqual(l.filter(x => x.account === '2170').map(x => [x.branch, x.dr]), [['BR-SHJ', 420]])
  assert.deepEqual(l.filter(x => x.account === '1200').map(x => [x.branch, x.cr, x.party]), [['BR-DXB', 420, 'c3']])
  assert.equal(r2(await net('1360', 'BR-SHJ', undefined) + await net('1360', 'BR-DXB')), 0)
  assert.equal(await net('1200', undefined, 'c3') >= 0, true)
  const after = await ok(get(`/api/sales-invoices/${inv.id}`, FIN))
  assert.equal(after.outstanding, '0.00')
  assert.ok(!after.actions.includes('receive_payment'))
  assert.equal((await send(`/api/sales-invoices/${inv.id}/apply-advance`, {}, FIN)).statusCode, 409, 'nothing left to pay')
  assert.equal((await ok(get('/api/advances/c3', FIN))).customer, '80.00')
  assert.deepEqual(await branchesBalance(), [])
})

test('a supplier advance is applied to their next bill: Dr Payables, Cr Advances to Suppliers; not more than held', async () => {
  const pay = await ok(send('/api/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '300', branchId: 'BR-AUH' }, FIN))
  assert.equal(pay.advance, '300.00')
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'NEXT-1', branchId: 'BR-AUH', lines: [{ account: '6200', unitPrice: 400 }] }, FIN))
  assert.equal((await send(`/api/purchase-bills/${bill.id}/apply-advance`, { amount: '301' }, FIN)).statusCode, 409)
  const a = await ok(send(`/api/purchase-bills/${bill.id}/apply-advance`, {}, FIN))
  assert.equal(a.amount, '300.00'); assert.equal(a.outstanding, '120.00'); assert.equal(a.advanceLeft, '0.00')
  const l = await linesOf(a.id)
  assert.deepEqual(l.map(x => [x.account, x.dr, x.cr]).sort(), [['1280', 0, 300], ['2100', 300, 0]])
  assert.equal((await send(`/api/purchase-bills/${bill.id}/apply-advance`, {}, FIN)).statusCode, 409, 'no advance left')
  assert.equal((await ok(get('/api/advances/s3', FIN))).supplier, '0.00')
})

test('purchase return: before the bill it comes off GRNI and the bill; after the bill it raises a debit note with VAT', async () => {
  const po = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 20, unitPrice: '10' }] }, FIN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, FIN))
  await ok(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 20 }] }, WH))
  assert.ok((await ok(get(`/api/purchase-orders/${po.id}`, WH))).actions.includes('return'))
  // 5 go back before any bill: GRNI is cleared for them and only 15 can be billed
  const g0 = await net('2150'), s0 = await net('1300')
  const r1 = await ok(send('/api/purchase-returns', { poId: po.id, reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: 5 }] }, WH))
  assert.match(r1.docNo, /^PRN-/); assert.match(r1.debitNoteNo, /^DBN-/)
  assert.equal(r1.unbilled, '50.00'); assert.equal(r1.applied, '0.00'); assert.equal(r1.vat, '0.00')
  assert.equal(r2(await net('2150') - g0), 50)
  // the return reverses the purchase at its cost (5 x 10.00): no price difference while stock is left to absorb the gap
  assert.equal(r2(await net('1300') - s0), -50)
  assert.equal((await linesOf(r1.id)).find(l => l.account === '5050'), undefined)
  assert.equal((await send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'PR-1', poId: po.id, lines: [{ poLineNo: 1, qty: 16 }] }, FIN)).statusCode, 409)
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'PR-1', poId: po.id, lines: [{ poLineNo: 1, qty: 15 }] }, FIN))
  assert.equal(bill.total, '157.50')
  // 3 more go back after the bill: a debit note of 31.50 set off against it
  const v0 = await net('1410'), a0 = await net('2100')
  const r2n = await ok(send('/api/purchase-returns', { poId: po.id, reason: 'Wrong rating', lines: [{ lineNo: 1, qty: 3 }] }, WH))
  assert.equal(r2n.total, '31.50'); assert.equal(r2n.vat, '1.50'); assert.equal(r2n.applied, '31.50'); assert.equal(r2n.billNo, bill.docNo)
  assert.equal(r2(await net('1410') - v0), -1.5)
  assert.equal(r2(await net('2100') - a0), 31.5)
  const b = (await ok(get(`/api/purchase-bills?supplierId=s3`, FIN))).find((x: { id: string }) => x.id === bill.id)
  assert.equal(Number(b.outstanding), 126)
  // cannot return more than received less returned
  assert.equal((await send('/api/purchase-returns', { poId: po.id, reason: 'Too many', lines: [{ lineNo: 1, qty: 13 }] }, WH)).statusCode, 409)
  assert.equal((await send('/api/purchase-returns', { poId: po.id, reason: 'Sales cannot', lines: [{ lineNo: 1, qty: 1 }] }, SAL)).statusCode, 403)
  const list = await ok(get('/api/purchase-returns', FIN))
  assert.equal(list.length, 2)
  // the VAT return takes the debit note's input VAT off and still agrees with the ledger
  const vr = await ok(get(`/api/reports/vat-return?from=${day(-1)}&to=${day(1)}`, OWN))
  assert.equal(vr.ledger.agrees, true, JSON.stringify(vr.warnings))
  assert.deepEqual(await branchesBalance(), [])
})

test('a price difference on goods still held goes into their cost, not purchase price differences', async () => {
  const po = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-AUH-MUS', lines: [{ sku: 'SWT-1G', qty: 10, unitPrice: '5' }] }, FIN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, FIN))
  await ok(send(`/api/purchase-orders/${po.id}/receive`, {}, OWN))
  const pd0 = await net('5050')
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'PD-1', poId: po.id, lines: [{ poLineNo: 1, qty: 10, unitPrice: '5.5' }] }, FIN))
  const l = await linesOf(bill.id)
  // the 5.00 difference: the goods are still held, so it is added to inventory
  assert.equal(l.find(x => x.account === '1300')?.dr, 5)
  assert.equal(r2(await net('5050') - pd0), 0)
})
