/* Workflow Studio 2H: conditions on a supplier bill against its purchase order and receipts, and on the budget of the year. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const T = today(), Y = T.slice(0, 4)
const save = async (who: string, docType: string, path: string, payload: object) => (await ok(req('POST', '/posting-drafts', who, { docType, path, payload, form: { typed: 1 }, summary: {} }))).draft as R
const submit = (who: string, id: string) => req('POST', `/posting-drafts/${id}/submit`, who, {})
const publish = async (flow: string, definition: object) => { await ok(req('PUT', `/process/templates/pt-${flow}/draft`, 'layla', { definition })); await ok(req('POST', `/process/templates/pt-${flow}/publish`, 'layla', { note: 'test' })) }
const rule = (gate: string, items: object[], join = 'all') => ({ id: `r-${gate.split('.')[0]}`, name: 'Check', gate, conditions: {}, when: { join, items }, levels: [{ roles: ['owner'] }] })
const order = async (lines: object[] = [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }], extra: object = {}) => {
  const po = await ok(req('POST', '/purchase-orders', 'layla', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines, ...extra }))
  if (po.status === 'draft') await ok(req('POST', `/purchase-orders/${po.id}/confirm`, 'layla', {}))
  return po
}
const receive = (po: R, qty: number, lineNo = 1) => ok(req('POST', `/purchase-orders/${po.id}/receive`, 'layla', { lines: [{ lineNo, qty }] }))
let n = 0
const bill = (po: R, lines: object[], extra: object = {}) => ({ supplierId: 's3', supplierInvoiceNo: `M-${++n}`, date: T, poId: po.id, lines, ...extra })
/** What a bill would wait for, or null when it posts straight away. */
const why = async (payload: object, docType = 'bill', path = '/purchase-bills') => {
  const d = await save('arjun', docType, path, payload), r = await ok(submit('arjun', d.id))
  return r.waiting ? String(r.message ?? JSON.stringify(r)) : null
}
before(async () => { ({ app, owner, teardown } = await setup()); for (const u of ['layla', 'arjun']) C[u] = await login(app, `${u}@marwacoast.example`); await ok(req('GET', '/process/setup', 'layla')) })
after(async () => teardown?.())

test('a price above the order waits above the limit; the order price, a lower one and a small rise post at once', async () => {
  await publish('purchase', { approvals: [rule('bill.post', [{ field: 'billPriceOver', op: 'gt', value: 2 }])] })
  const po = await order(); await receive(po, 10)
  assert.equal(await why(bill(po, [{ poLineNo: 1, qty: 2 }])), null, 'the order price')
  assert.equal(await why(bill(po, [{ poLineNo: 1, qty: 2, unitPrice: '29' }])), null, 'cheaper')
  assert.equal(await why(bill(po, [{ poLineNo: 1, qty: 2, unitPrice: '30.6' }])), null, 'exactly 2%')
  const w = await why(bill(po, [{ poLineNo: 1, qty: 2, unitPrice: '33' }]))
  assert.match(w ?? '', /price over the purchase order by 10% is above 2%/)
  assert.equal(await why({ supplierId: 's3', supplierInvoiceNo: `M-${++n}`, date: T, branchId: 'BR-DXB', lines: [{ account: '6700', description: 'Pens', qty: 1, unitPrice: '50' }] }), null, 'no order, so there is no price to compare')
})

test('discounts and awkward quantities: rounding is never taken for a higher price', async () => {
  await publish('purchase', { approvals: [rule('bill.post', [{ field: 'billPriceOver', op: 'gt', value: 0 }])] })
  const po = await order([{ sku: 'MCB-32', qty: 7, unitPrice: '3.3333', discountPct: '7.5' }], { docDiscount: '1' }); await receive(po, 7)
  for (const qty of [1, 3, 3]) assert.equal(await why(bill(po, [{ poLineNo: 1, qty }])), null, `${qty} at the order's own price and discounts`)
  const po2 = await order([{ sku: 'MCB-32', qty: 10, unitPrice: '30', discountPct: '10' }]); await receive(po2, 10)
  assert.match(await why(bill(po2, [{ poLineNo: 1, qty: 5, discountPct: '0' }])) ?? '', /11\.1% is above 0%/, 'leaving the discount off is a higher price')
})

test('billed before the goods are received, and a line nobody ordered', async () => {
  await publish('purchase', { rules: { buyOrder: ['receipt_first', 'bill_first'] }, approvals: [rule('bill.post', [{ field: 'billAhead', op: 'yes' }, { field: 'billOffOrder', op: 'yes' }], 'any')] })
  const po = await order(); await receive(po, 4)
  assert.equal(await why(bill(po, [{ poLineNo: 1, qty: 4 }])), null, 'only what was received')
  assert.match(await why(bill(po, [{ poLineNo: 1, qty: 3 }])) ?? '', /billed before the goods are received/)
  const po2 = await order(); await receive(po2, 10)
  assert.match(await why(bill(po2, [{ poLineNo: 1, qty: 10 }, { account: '6700', description: 'Handling', qty: 1, unitPrice: '15' }])) ?? '', /has a line that is not on a purchase order/)
})

test('an approved bill posts once, and nothing is posted while it waits', async () => {
  await publish('purchase', { approvals: [rule('bill.post', [{ field: 'billPriceOver', op: 'gt', value: 2 }])] })
  const po = await order(); await receive(po, 10)
  const count = async () => Number((await owner.query<{ n: string }>('SELECT count(*) AS n FROM purchase_bill')).rows[0]!.n), b0 = await count()
  const d = await save('arjun', 'bill', '/purchase-bills', bill(po, [{ poLineNo: 1, qty: 10, unitPrice: '36' }])); await ok(submit('arjun', d.id)); assert.equal(await count(), b0)
  const x = await ok(req('GET', `/posting-drafts/${d.id}`, 'layla')), a = (x.draft ?? x).approval
  assert.equal((await req('POST', `/approvals/${a.requestId}/approve`, 'arjun', {})).statusCode >= 400, true, 'not by the person who sent it')
  await ok(req('POST', `/approvals/${a.requestId}/approve`, 'layla', {}))
  const r = await ok(submit('arjun', d.id)); assert.equal(r.submitted, true); assert.equal(await count(), b0 + 1)
  assert.equal((await req('POST', '/purchase-bills', 'arjun', bill(await (async () => { const p = await order(); await receive(p, 5); return p })(), [{ poLineNo: 1, qty: 5, unitPrice: '40' }]))).statusCode, 409, 'a direct post is refused')
})

test('budget: a bill or journal that takes an account over its budget waits; accounts without a budget do not; a branch budget counts by itself', async () => {
  await publish('purchase', { approvals: [rule('bill.post', [{ field: 'budgetUsed', op: 'gt', value: 100 }])] })
  await publish('books', { approvals: [rule('journal.post', [{ field: 'budgetUsed', op: 'gt', value: 100 }])] })
  const spent = async (acc: string) => Number((await owner.query<{ n: string }>(`SELECT COALESCE(sum(l.debit-l.credit),0) AS n FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id WHERE l.account=$1 AND to_char(j.journal_date,'YYYY')=$2`, [acc, Y])).rows[0]!.n)
  const budget = (cc: string, account: string, amount: number) => ok(req('PUT', '/budgets', 'arjun', { year: Y, cc, lines: [{ account, amount }] }))
  const cost = (amt: string, account = '6700', branchId = 'BR-DXB') => ({ supplierId: 's1', supplierInvoiceNo: `M-${++n}`, date: T, branchId, lines: [{ account, description: 'Supplies', qty: 1, unitPrice: amt }] })
  const jv = (amt: string, account = '6100', branchId = 'BR-DXB') => ({ branchId, date: T, narration: 'Rent', lines: [{ account, debit: amt, credit: '0' }, { account: '1110', debit: '0', credit: amt }] })
  assert.equal(await why(cost('5000')), null, 'no budget is set')
  await budget('all', '6700', (await spent('6700')) + 1000)
  assert.equal(await why(cost('900')), null)
  assert.equal(await why(cost('100')), null, 'exactly the whole budget')
  assert.match(await why(cost('100')) ?? '', /budget used \d+(\.\d+)?% is above 100%/)
  assert.equal(await why(cost('100', '6100')), null, 'another account')
  await budget('all', '6100', (await spent('6100')) + 1000000)
  await budget('BR-SHJ', '6100', 300)
  assert.equal(await why(jv('400'), 'journal', '/journals'), null, 'Dubai is not under the Sharjah budget')
  assert.match(await why(jv('400', '6100', 'BR-SHJ'), 'journal', '/journals') ?? '', /budget used 133\.3% is above 100%/)
  // taking a cost back out never waits
  assert.equal(await why({ branchId: 'BR-SHJ', date: T, narration: 'Correction', lines: [{ account: '1110', debit: '400', credit: '0' }, { account: '6100', debit: '0', credit: '400' }] }, 'journal', '/journals'), null)
})

test('the test panel uses the new facts, and they are refused on documents they do not belong to', async () => {
  await publish('purchase', { approvals: [rule('bill.post', [{ field: 'billPriceOver', op: 'gte', value: 5 }, { field: 'budgetUsed', op: 'gt', value: 100 }], 'any')] })
  const sim = async (b: object) => JSON.stringify(await ok(req('POST', '/process/simulate', 'layla', { flow: 'purchase', branchId: 'BR-DXB', amount: 100, ...b })))
  assert.match(await sim({ billPriceOver: 6 }), /price over the purchase order by 6% is at least 5%/); assert.match(await sim({ budgetUsed: 120 }), /budget used 120%/); assert.doesNotMatch(await sim({}), /over the purchase order|budget used/)
  const bad = await req('PUT', '/process/templates/pt-purchase/draft', 'layla', { definition: { approvals: [rule('purchase_order.confirm', [{ field: 'billAhead', op: 'yes' }])] } })
  assert.equal(bad.statusCode, 400, bad.body); assert.match(bad.body, /cannot be used on this document/)
})
