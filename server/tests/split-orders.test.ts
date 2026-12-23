/* Workflow Studio, Phase 3 step 5: one large document made as several small ones. A rule can look at the total of several days for the same
 * customer, supplier or employee. Aisha (Sales, Dubai and Abu Dhabi), Arjun (Finance), Yousuf (Warehouse, Sharjah), Mariam (HR), Layla (Owner). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}, T = today()
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); assert.match(x.body, re) }
const publish = async (flow: string, approvals: object[]) => { await ok(req('PUT', `/process/templates/pt-${flow}/draft`, 'layla', { definition: { approvals } })); await ok(req('POST', `/process/templates/pt-${flow}/publish`, 'layla', { note: 'test' })) }
const rule = (gate: string, days: number | undefined, value = 1000, extra: object = {}) => ({ id: `r-${gate}`, name: `Split ${gate}`, gate, conditions: {}, levels: [{ roles: ['owner'] }], when: { join: 'all', items: [{ field: 'recentTotal', op: 'gt', value, ...(days === undefined ? {} : { days }) }] }, ...extra })
let k = 0
const party = async (kind: 'customers' | 'suppliers') => { const id = `sp${++k}`; await owner.query(`INSERT INTO party SELECT (jsonb_populate_record(p, jsonb_build_object('id', $1::text, 'code', $1::text, 'name', 'Split ' || $1, 'trn', '', 'credit_limit', 0))).* FROM party p WHERE p.id=$2`, [id, kind === 'customers' ? 'c1' : 's1']); return id }
const order = (customerId: string, qty: number, who = 'layla', wh = 'WH-DXB-MAIN') => ok(req('POST', '/sales-orders', who, { customerId, wh, lines: [{ sku: 'MCB-32', qty, unitPrice: '100' }] })) // 105 each with VAT
const confirm = (id: string, who = 'layla') => req('POST', `/sales-orders/${id}/confirm`, who, {})
const age = async (id: string, days: number) => { await owner.query(`UPDATE audit_log SET at = at - make_interval(days => $2) WHERE entity_id=$1 AND action='confirm'`, [id, days]) }

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const t of ['audit_log', 'sales_invoice', 'purchase_bill']) await owner.query(`ALTER TABLE ${t} DISABLE TRIGGER USER`)
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  await ok(req('GET', '/process/setup', 'layla'))
})
after(async () => teardown?.())

test('what can be saved: days are needed, from 1 to 90, only here, and only on documents that have a party', async () => {
  const put = (r: object, flow = 'sales') => req('PUT', `/process/templates/pt-${flow}/draft`, 'layla', { definition: { approvals: [r] } })
  await no(put(rule('sales_order.confirm', undefined)), 400, /over how many days/)
  for (const d of [0, 91, 2.5]) assert.equal((await put(rule('sales_order.confirm', d))).statusCode, 400)
  await no(put(rule('quotation.submit', 7)), 400, /cannot be used|choose which step/)
  await no(put({ ...rule('sales_order.confirm', 7), when: { join: 'all', items: [{ field: 'amount', op: 'gt', value: 5, days: 7 }] } }), 400, /not counted over days/)
  await no(put(rule('transfer.dispatch', 7), 'transfer'), 400, /cannot be used/)
  await ok(put(rule('sales_order.confirm', 90)))
})

test('sales orders: the one that takes the total over the limit waits; exactly the limit goes ahead; another customer is not touched', async () => {
  await publish('sales', [rule('sales_order.confirm', 7, 1050)])
  const a = await party('customers'), b = await party('customers')
  const [one, two, three] = [await order(a, 5), await order(a, 5), await order(a, 1)]
  await ok(confirm(one.id)); await ok(confirm(two.id)) // 525 + 525 = 1,050 exactly
  await no(confirm(three.id), 409, /total over 7 days \(3 documents, this one included\) AED 1,155\.00 is above AED 1,050\.00/)
  const seen = await ok(req('GET', `/sales-orders/${three.id}`, 'layla')); assert.ok(seen.actions.includes('submit_approval')); assert.ok(!seen.actions.includes('confirm'))
  const other = await order(b, 9); await ok(confirm(other.id))
  // drafts and cancelled orders do not count
  const c = await party('customers'); await order(c, 9); const gone = await order(c, 9); await ok(confirm(gone.id)); await ok(req('POST', `/sales-orders/${gone.id}/cancel`, 'layla', {}))
  await ok(confirm((await order(c, 9)).id))
})

test('approved once, it goes ahead even when another order was confirmed meanwhile', async () => {
  const a = await party('customers'); await ok(confirm((await order(a, 8)).id))
  const x = await order(a, 3), r = await ok(req('POST', '/approvals', 'layla', { docType: 'sales_order', docId: x.id }))
  await ok(confirm((await order(a, 1)).id)) // 840 + 105: still below
  await ok(req('POST', `/approvals/${r.requestId ?? r.approval?.requestId}/approve`, 'layla', {})); await ok(confirm(x.id))
})

test('every branch counts, the days are calendar days with today, and the date typed on the order does not matter', async () => {
  const a = await party('customers'), first = await order(a, 9, 'layla', 'WH-SHJ'); await ok(confirm(first.id))
  const next = await order(a, 2, 'aisha')
  await no(confirm(next.id, 'aisha'), 409, /total over 7 days/)
  await owner.query(`UPDATE sales_order SET doc_date='2025-01-01' WHERE id=$1`, [first.id]); await no(confirm(next.id, 'aisha'), 409, /total over 7 days/)
  await age(first.id, 6); await no(confirm(next.id, 'aisha'), 409, /total over 7 days/) // the 7th day
  await age(first.id, 1); await ok(confirm(next.id, 'aisha'))
  await publish('sales', [rule('sales_order.confirm', 1, 1050)])
  const b = await party('customers'), y = await order(b, 9); await ok(confirm(y.id))
  const z = await order(b, 2); await no(confirm(z.id), 409, /total of today/); await age(y.id, 1); await ok(confirm(z.id))
})

test('two confirmed at the same moment: only one goes ahead', async () => {
  await publish('sales', [rule('sales_order.confirm', 7, 1050)])
  for (let i = 0; i < 4; i++) {
    const a = await party('customers'), [x, y] = [await order(a, 6), await order(a, 6)]
    assert.deepEqual((await Promise.all([confirm(x.id), confirm(y.id)])).map(r => r.statusCode).sort(), [200, 409])
  }
})

test('purchase orders, supplier bills and payments: the same for a supplier; a bill refused leaves nothing behind', async () => {
  await publish('purchase', [rule('purchase_order.confirm', 7), rule('bill.post', 7, 500), rule('supplier_payment.post', 7, 300)])
  const s = await party('suppliers'), po = async (qty: number) => ok(req('POST', '/purchase-orders', 'layla', { supplierId: s, wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty, unitCost: '100', unitPrice: '100' }] }))
  await ok(req('POST', `/purchase-orders/${(await po(6)).id}/confirm`, 'layla', {})); const p2 = await po(6)
  await no(req('POST', `/purchase-orders/${p2.id}/confirm`, 'layla', {}), 409, /total over 7 days \(2 documents/)
  const bill = (no: string, amount: string) => req('POST', '/purchase-bills', 'arjun', { supplierId: s, branchId: 'BR-DXB', date: T, supplierInvoiceNo: no, lines: [{ account: '6200', description: 'Transport', qty: 1, unitPrice: amount, unitCost: amount, net: amount, amount, vatRate: 0 }] })
  const first = await ok(bill('A1', '400')), n = (await owner.query('SELECT 1 FROM purchase_bill')).rowCount
  await no(bill('A2', '200'), 409, /total over 7 days/); assert.equal((await owner.query('SELECT 1 FROM purchase_bill')).rowCount, n)
  const pay = (amount: string) => req('POST', '/supplier-payments', 'arjun', { supplierId: s, date: T, bankAccount: '1110', amount, allocations: [{ billId: first.id, amount }] })
  await ok(pay('200')); await no(pay('150'), 409, /total over 7 days/); const wrong = await ok(pay('100')); await no(pay('100'), 409, /total over 7 days/)
  // typed wrong and reversed: it was never paid, so it does not count
  await ok(req('POST', `/settlements/supplier-payments/${wrong.id}/reverse`, 'arjun', { reason: 'Typed twice' }))
  // an advance is a payment too; what a supplier holds from a return is not
  const adv = async (id: string, bank: string, amount: number) => owner.query(`INSERT INTO party_advance (company_id, id, doc_no, kind, doc_date, party_id, branch_id, amount, bank_account, recovery_pct, ref, note, posted_by) SELECT company_id, $1, $1, 'supplier', doc_date, supplier_id, branch_id, $3, $2, 100, '', '', posted_by FROM supplier_payment WHERE id=$4`, [id, bank, amount, wrong.id])
  await adv('HELD-1', '', 900); await ok(pay('60')); await adv('ADV-1', '1110', 40); await no(pay('10'), 409, /total over 7 days \(4 documents/)
})

test('invoices: an opening balance is not counted; a draft that is submitted is sent for approval', async () => {
  await publish('sales', [rule('invoice.post', 7, 500)])
  const a = await party('customers'), inv = (amount: string) => ({ customerId: a, wh: 'WH-DXB-MAIN', date: T, lines: [{ sku: 'MCB-32', qty: 1, unitPrice: amount }] })
  const first = await ok(req('POST', '/sales-invoices', 'arjun', inv('400')))
  await owner.query('UPDATE sales_invoice SET opening=true WHERE id=$1', [first.id]); await ok(req('POST', '/sales-invoices', 'arjun', inv('400')))
  const d = (await ok(req('POST', '/posting-drafts', 'arjun', { docType: 'invoice', path: '/sales-invoices', payload: inv('100'), form: { typed: 1 }, summary: {} }))).draft
  assert.match((await ok(req('POST', `/posting-drafts/${d.id}/submit`, 'arjun', {}))).waiting, /total over 7 days \(2 documents, this one included\) AED 525\.00/)
  const v = await ok(req('GET', `/posting-drafts/${d.id}`, 'layla')); await ok(req('POST', `/approvals/${v.approval.requestId}/approve`, 'layla', {}))
  assert.equal((await ok(req('POST', `/posting-drafts/${d.id}/submit`, 'arjun', {}))).submitted, true)
})

test('expense claims: the same employee; a rejected claim does not count', async () => {
  await publish('books', [rule('expense_claim.submit', 30, 500)])
  const emp = (await owner.query<R>(`SELECT id FROM employee LIMIT 2`)).rows.map(x => x.id)
  if (emp.length < 2) for (const name of ['Ravi', 'Lina']) emp.push((await ok(req('POST', '/employees', 'mariam', { name, department: 'Site', branchId: 'BR-DXB', nationality: 'Indian', designation: 'Fitter', joinDate: '2025-01-01', basic: '4000', housing: '0', transport: '0' }))).id)
  const claim = (e: string, amount: string) => req('POST', '/expense-claims', 'mariam', { empId: e, lines: [{ account: '6200', description: 'Taxi', amount, withVat: false }] })
  const x = await ok(claim(emp.at(-1), '300')); await no(claim(emp.at(-1), '250'), 409, /total over 30 days/); await ok(claim(emp.at(-2), '250'))
  await ok(req('POST', `/expense-claims/${x.id}/reject`, 'arjun', { reason: 'Wrong receipt', note: 'Wrong receipt' })); await ok(claim(emp.at(-1), '250'))
})

test('the test panel: typed amounts with others added, and a saved order with its own past', async () => {
  await publish('sales', [rule('sales_order.confirm', 7, 1050)])
  const sim = async (x: object) => ((await ok(req('POST', '/process/simulate', 'layla', { flow: 'sales', branchId: 'BR-DXB', amount: 600, ...x }))).gates as R[]).find(g => g.step === 'sales_order')!
  assert.equal((await sim({})).needsApproval, false); assert.equal((await sim({ recentOthers: 450 })).needsApproval, false)
  const hit = await sim({ recentOthers: 451 }); assert.equal(hit.needsApproval, true); assert.match(hit.reasons[0], /total over 7 days AED 1,051\.00 is above/)
  const a = await party('customers'); await ok(confirm((await order(a, 9)).id)); const d = await order(a, 2)
  assert.match((await sim({ docNo: d.docNo })).reasons[0], /2 documents, this one included\) AED 1,155\.00/)
})

test('a small order of one line still goes straight on without any such rule', async () => {
  await publish('sales', []); const a = await party('customers'); for (let i = 0; i < 3; i++) await ok(confirm((await order(a, 9)).id))
})
