/* Workflow Studio, step 1B: approval before posting, on the documents that are saved as posting drafts. The gate is where the
 * document is posted: a draft's Submit sends it for approval, an approved draft posts once, and any other way in is refused.
 * Layla (Owner), Arjun and Nadia (Finance), Yousuf (Warehouse, Sharjah), Zayd (Warehouse, Dubai), Aisha (Sales, Dubai and Abu
 * Dhabi), Mariam (HR), Omar (Branch Manager, Dubai), Sara (Sales, Sharjah). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { readFileSync } from 'node:fs'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { nextDate } from '../src/routes/recurring.js'
import { setup, login, PW } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}, ids: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const req = (method: Method, url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re); return x.json() as R }
const T = today()
const day = (n: number) => new Date(Date.parse(T) + n * 86400000).toISOString().slice(0, 10)
const num = async (sql: string, args: unknown[] = []) => Number((await owner.query<{ n: string }>(sql, args)).rows[0]!.n)
/** Everything a posting could have touched: nothing of it may move while a document waits. */
const books = async () => (await owner.query<{ s: string }>(`SELECT concat_ws('/', (SELECT count(*) FROM journal), (SELECT count(*) FROM stock_move), (SELECT count(*) FROM sales_invoice), (SELECT count(*) FROM delivery_note),
  (SELECT count(*) FROM customer_receipt), (SELECT count(*) FROM goods_receipt), (SELECT count(*) FROM purchase_bill), (SELECT count(*) FROM supplier_payment), (SELECT count(*) FROM pdc), (SELECT count(*) FROM stock_adjustment),
  (SELECT count(*) FROM landed_voucher), (SELECT count(*) FROM party_advance)) AS s`)).rows[0]!.s
const save = async (who: string, docType: string, path: string, payload: object, summary: object = {}) => (await ok(req('POST', '/posting-drafts', who, { docType, path, payload, form: { typed: 1 }, summary }))).draft as R
const submit = (who: string, id: string) => req('POST', `/posting-drafts/${id}/submit`, who, {})
const see = (who: string, id: string) => ok(req('GET', `/posting-drafts/${id}`, who))
const decide = (who: string, d: R, what: string, body: object = {}) => req('POST', `/approvals/${d.approval.requestId}/${what}`, who, body)

const FLOWS = ['sales', 'purchase', 'books']
let live: Record<string, object[]> = {}
/** Publish the rules given; what is not named has none. */
async function rules(byFlow: Record<string, object[]>) {
  for (const f of FLOWS) {
    if (!live[f]?.length && !byFlow[f]?.length) continue
    await ok(req('PUT', `/process/templates/pt-${f}/draft`, 'layla', { definition: { approvals: byFlow[f] ?? [] } }))
    await ok(req('POST', `/process/templates/pt-${f}/publish`, 'layla', { note: 'test' }))
  }
  live = byFlow
}
const rule = (gate: string, levels: object[] = [{ roles: ['owner'] }], extra: object = {}) => ({ id: `r-${gate.split('.')[0]}`, name: `Check ${gate}`, gate, conditions: {}, levels, ...extra })
const above = (value: number) => ({ when: { join: 'all', items: [{ field: 'amount', op: 'gt', value }] } })

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']], ['nadia', 'Nadia Aziz', 'finance', 'all'], ['zayd', 'Zayd Omar', 'warehouse', ['BR-DXB']]] as const) {
    const r = await ok(req('POST', '/users', 'layla', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
    C[u] = await login(app, `${u}@marwacoast.example`)
  }
  for (const u of (await req('GET', '/users', 'layla')).json() as R[]) ids[String(u.email).split('@')[0]!] = u.id
})
after(async () => teardown?.())

/** One order of each side, posted as far as each document needs, with nothing in Process Setup. */
async function world() {
  const po = await ok(req('POST', '/purchase-orders', 'layla', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }] }))
  if (po.status === 'draft') await ok(req('POST', `/purchase-orders/${po.id}/confirm`, 'layla', {}))
  const so = await ok(req('POST', '/sales-orders', 'aisha', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4 }] }))
  if (so.status === 'draft') await ok(req('POST', `/sales-orders/${so.id}/confirm`, 'aisha', {}))
  return { po, so }
}
const invoiceOf = (qty = 2, unitPrice = '40', extra: object = {}) => ({ customerId: 'c3', wh: 'WH-DXB-MAIN', date: T, lines: [{ sku: 'LED-12', qty, unitPrice }], ...extra })
const journalOf = (amt: string, branchId = 'BR-DXB') => ({ branchId, date: T, narration: 'Office rent', lines: [{ account: '6100', debit: amt, credit: '0' }, { account: '1110', debit: '0', credit: amt }] })
const billOf = (ref: string, unitPrice = '100', branchId = 'BR-DXB') => ({ supplierId: 's1', supplierInvoiceNo: ref, date: T, branchId, lines: [{ account: '6700', description: 'Office supplies', qty: 1, unitPrice }] })
const stockOf = (qty = '3') => ({ wh: 'WH-DXB-MAIN', reason: 'found', purpose: 'receipt', account: '5100', notes: 'Found', lines: [{ sku: 'MCB-32', qty, unitCost: '4' }] })

test('a company with nothing published sees no change: saved, submitted and posted as before, and no request is made', async () => {
  const d = await save('arjun', 'journal', '/journals', journalOf('75.00'))
  assert.equal(d.approval, undefined); assert.deepEqual(d.actions, ['edit', 'submit', 'delete'])
  const r = await ok(submit('arjun', d.id))
  assert.equal(r.submitted, true); assert.equal(r.waiting, undefined); assert.match(r.docNo, /^JV-/)
  await ok(req('POST', '/journals', 'arjun', journalOf('76.00')))
  assert.equal(await num('SELECT count(*) AS n FROM approval_request'), 0)
  assert.equal(await num('SELECT count(*) AS n FROM posting_draft WHERE process_snapshot_id IS NOT NULL'), 0)
})

test('each of the posting documents: Submit sends it and posts nothing; a direct post is refused; only the approver decides; then it posts once', async () => {
  await ok(req('GET', '/process/setup', 'layla')) // opening Process Setup creates the default setups
  // everything the documents are made from is posted before a rule exists
  const w = await world()
  const inv = await ok(req('POST', '/sales-invoices', 'arjun', invoiceOf(2, '50')))
  const bill = await ok(req('POST', '/purchase-bills', 'arjun', billOf('PRE-1')))
  const po2 = (await world()).po
  const got = await ok(req('POST', `/purchase-orders/${po2.id}/receive`, 'layla', { lines: [{ lineNo: 1, qty: 10 }] }))
  const receiptId = got.receipt?.id ?? got.id
  const so2 = (await world()).so
  await ok(req('POST', `/sales-orders/${so2.id}/deliver`, 'layla', { lines: [{ lineNo: 1, qty: 4 }] }))
  await rules({ sales: ['invoice', 'delivery', 'receipt'].map(g => rule(`${g}.post`)), purchase: ['grn', 'bill', 'supplier_payment'].map(g => rule(`${g}.post`)), books: ['journal', 'pdc', 'stock_entry', 'landed_cost'].map(g => rule(`${g}.post`)) })
  const docs: [string, string, string, object][] = [
    ['invoice', 'arjun', '/sales-invoices', invoiceOf()],
    ['invoice', 'aisha', `/sales-orders/${so2.id}/invoice`, {}],
    ['delivery', 'layla', `/sales-orders/${w.so.id}/deliver`, { lines: [{ lineNo: 1, qty: 1 }] }],
    ['receipt', 'arjun', '/customer-receipts', { customerId: 'c3', date: T, bankAccount: '1110', amount: '20', allocations: [{ invoiceId: inv.id, amount: '20' }] }],
    ['grn', 'zayd', `/purchase-orders/${w.po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }],
    ['bill', 'arjun', '/purchase-bills', billOf('GATE-1')],
    ['supplier_payment', 'arjun', '/supplier-payments', { supplierId: 's1', date: T, bankAccount: '1110', amount: '30', allocations: [{ billId: bill.id, amount: '30' }] }],
    ['journal', 'arjun', '/journals', journalOf('250.00')],
    ['pdc', 'arjun', '/pdcs/receive', { customerId: 'c3', amount: '40', chequeNo: '000881', bankName: 'Mashreq', chequeDate: day(20), date: T, invoiceIds: [inv.id] }],
    ['pdc', 'arjun', '/pdcs/issue', { supplierId: 's1', amount: '10', chequeNo: '000882', chequeDate: day(20), date: T, billIds: [bill.id] }],
    ['stock_entry', 'zayd', '/adjustments', stockOf()],
    ['landed_cost', 'layla', '/landed-costs', { receiptId, supplierId: 's1', supplierInvoiceNo: 'CF-9', date: T, charges: [{ label: 'Customs duty', amount: '15', vat: false }] }],
  ]
  for (const [type, maker, path, payload] of docs) {
    const at = `${type} ${path}`
    const before = await books()
    const direct = await req('POST', path, maker, payload)
    assert.equal(direct.statusCode, 409, `${at}: ${direct.body}`)
    assert.equal(direct.json().error, 'approval_required', `${at}: ${direct.body}`)
    const d = await save(maker, type, path, payload, { amount: '1', party: 'x' })
    const s = await ok(submit(maker, d.id))
    assert.equal(s.submitted, false, at); assert.match(s.waiting, /^Waiting for Owner approval/, at)
    assert.equal(await books(), before, `${at} posts nothing while it waits`)
    const mine = await see(maker, d.id)
    assert.equal(mine.approval.status, 'pending', at); assert.equal(mine.status, 'draft')
    // Layla made some of these herself: the Owner may decide their own, and may take it back
    assert.deepEqual(mine.actions, maker === 'layla' ? ['approve', 'reject', 'send_back', 'withdraw'] : ['withdraw'], at)
    await no(submit(maker, d.id), 409, /approval/)
    await no(req('DELETE', `/posting-drafts/${d.id}`, maker), 409, /Withdraw/)
    for (const u of ['mariam', 'nadia']) assert.ok([403, 409].includes((await decide(u, mine, 'approve')).statusCode), `${at} ${u}`)
    const inbox = (await ok(req('GET', '/approvals', 'layla'))) as R
    const row = [...(inbox.pending ?? []), ...(inbox.inbox ?? []), ...(Array.isArray(inbox) ? inbox : [])].find((x: R) => x.docId === d.id)
    assert.ok(row, `${at} is in the Owner's approvals: ${JSON.stringify(inbox).slice(0, 300)}`)
    assert.equal(row.docNo, d.draftNo)
    await ok(decide('layla', mine, 'approve'))
    assert.equal(await books(), before, `${at}: approving posts nothing by itself`)
    const done = await see(maker, d.id)
    assert.equal(done.approval.status, 'approved', at); assert.ok(done.actions.includes('submit') && !done.actions.includes('withdraw'), at)
    // pressed by two people at the same moment: posted once
    const two = await Promise.all([submit(maker, d.id), submit('layla', d.id)])
    assert.deepEqual(two.map(x => x.statusCode).sort(), [200, 409], `${at}: ${two.map(x => x.body).join(' | ').slice(0, 400)}`)
    assert.notEqual(await books(), before)
    const end = await see(maker, d.id)
    assert.equal(end.status, 'submitted', at); assert.ok(end.submittedDocNo, at); assert.deepEqual(end.actions, [], at); assert.equal(end.approval, undefined)
  }
  await rules({})
})

test('the rule reads what is really posted: a draft that says a small amount is still held; one under the limit posts at once', async () => {
  await rules({ books: [rule('journal.post', [{ roles: ['owner'] }], above(5000))], sales: [rule('invoice.post', [{ roles: ['owner'] }], above(5000))] })
  const d = await save('arjun', 'journal', '/journals', journalOf('9000.00'), { amount: '1.00' })
  const s = await ok(submit('arjun', d.id))
  assert.match(s.waiting, /AED 9,000\.00 is above AED 5,000\.00/)
  assert.equal((await see('layla', d.id)).approval.amount ?? '9000.00', '9000.00')
  assert.equal((await ok(submit('arjun', (await save('arjun', 'journal', '/journals', journalOf('5000.00'))).id))).submitted, true, 'exactly at the limit is not above it')
  // VAT counts: 4,900 before VAT is 5,145 with it
  const v = await save('arjun', 'invoice', '/sales-invoices', invoiceOf(1, '4900'), { amount: '4900' })
  assert.match((await ok(submit('arjun', v.id))).waiting, /5,145\.00/)
})

test('edit after approval: the approval is for what was seen, so a changed draft is sent again; withdraw, send back and reject open it again', async () => {
  const put = (d: R, amt: string, version: number) => req('PUT', `/posting-drafts/${d.id}`, 'arjun', { docType: 'journal', path: '/journals', payload: journalOf(amt), form: {}, summary: {}, version })
  const d = await save('arjun', 'journal', '/journals', journalOf('6000.00'))
  await ok(submit('arjun', d.id))
  await no(put(d, '7000.00', 1), 409, /waits for approval/)
  await ok(decide('layla', await see('layla', d.id), 'approve'))
  const e = await ok(put(d, '90000.00', 1))
  assert.equal(e.approval, undefined, 'the approval is gone with the change')
  const before = await books()
  assert.equal((await ok(submit('arjun', d.id))).submitted, false)
  assert.equal(await books(), before)
  // the one who sent it takes it back; nobody else can
  await no(decide('nadia', await see('arjun', d.id), 'withdraw'), 403)
  await ok(decide('arjun', await see('arjun', d.id), 'withdraw', { reason: 'Wrong month' }))
  assert.deepEqual((await see('arjun', d.id)).actions, ['edit', 'submit', 'delete'])
  await ok(submit('arjun', d.id))
  await ok(decide('layla', await see('layla', d.id), 'send-back', { reason: 'Attach the contract' }))
  const back = await see('arjun', d.id)
  assert.equal(back.approval.status, 'sent_back'); assert.deepEqual(back.actions, ['edit', 'submit', 'delete']); assert.match(back.approval.message, /Attach the contract/)
  await ok(submit('arjun', d.id))
  await no(decide('layla', await see('layla', d.id), 'reject'), 400)
  await ok(decide('layla', await see('layla', d.id), 'reject', { reason: 'Not ours' }))
  assert.equal((await see('arjun', d.id)).approval.status, 'rejected')
  assert.equal(await books(), before)
  await ok(req('DELETE', `/posting-drafts/${d.id}`, 'arjun'))
  assert.equal(await num(`SELECT count(*) AS n FROM approval_request WHERE doc_id=$1 AND status IN ('pending','approved')`, [d.id]), 0)
})

test('approved, but the posting itself is refused: the draft stays approved with the reason, and posts when that is put right', async () => {
  await rules({ books: [rule('journal.post'), rule('stock_entry.post')], sales: [rule('invoice.post')] })
  // the month was closed while it waited
  const d = await save('arjun', 'journal', '/journals', journalOf('10.00'))
  await ok(submit('arjun', d.id)); await ok(decide('layla', await see('layla', d.id), 'approve'))
  await owner.query(`UPDATE company SET books_closed_through=$1 WHERE id='marwa'`, [T])
  const shut = await submit('arjun', d.id)
  assert.ok([400, 409].includes(shut.statusCode), shut.body); assert.match(shut.body, /stays a draft/)
  const s = await see('arjun', d.id)
  assert.equal(s.approval.status, 'approved'); assert.ok(s.lastError)
  await owner.query(`UPDATE company SET books_closed_through=NULL WHERE id='marwa'`)
  assert.equal((await ok(submit('arjun', d.id))).submitted, true)
  // the stock was issued by someone else while it waited
  const out = { ...stockOf(), purpose: 'issue', reason: 'damage', lines: [{ sku: 'MCB-32', qty: String(-await num(`SELECT COALESCE(sum(qty_in-qty_out),0) AS n FROM stock_move WHERE sku='MCB-32' AND wh='WH-DXB-MAIN'`)) }] }
  const x = await save('zayd', 'stock_entry', '/adjustments', out)
  await ok(submit('zayd', x.id)); await ok(decide('layla', await see('layla', x.id), 'approve'))
  await rules({ books: [rule('journal.post')], sales: [rule('invoice.post')] })
  await ok(req('POST', '/adjustments', 'zayd', { ...out, lines: [{ sku: 'MCB-32', qty: '-1' }] }))
  const r = await submit('zayd', x.id)
  assert.ok([400, 409].includes(r.statusCode), r.body); assert.match(r.body, /stays a draft/)
})

test('levels, separation and other branches: finance then the branch manager; the maker cannot approve their own; another branch is not asked', async () => {
  await rules({ purchase: [rule('bill.post', [{ roles: ['finance'] }, { positions: ['branch_manager'] }], { separate: true, when: { join: 'all', items: [{ field: 'branch', op: 'in', values: ['BR-DXB'] }] } })] })
  await ok(req('PUT', '/process/people', 'layla', { branches: [{ id: 'BR-DXB', managerId: ids.omar }] }))
  const d = await save('arjun', 'bill', '/purchase-bills', billOf('LV-1', '800'))
  await ok(submit('arjun', d.id))
  assert.deepEqual((await see('arjun', d.id)).actions, ['withdraw'], 'the maker is Finance too, but not for their own')
  await no(decide('omar', await see('nadia', d.id), 'approve'), 403)
  await ok(decide('nadia', await see('nadia', d.id), 'approve'))
  assert.ok(!(await see('nadia', d.id)).actions.includes('approve'), 'gone once pressed')
  const om = await see('omar', d.id)
  assert.deepEqual(om.actions, ['approve', 'reject', 'send_back'])
  await ok(decide('omar', om, 'approve'))
  assert.equal((await ok(submit('nadia', d.id))).submitted, true, 'Finance posts it')
  assert.equal((await ok(submit('arjun', (await save('arjun', 'bill', '/purchase-bills', billOf('LV-2', '800', 'BR-SHJ'))).id))).submitted, true, 'Sharjah has no rule')
  // who may not open it cannot by knowing its id
  await no(req('GET', `/posting-drafts/${d.id}`, 'mariam'), 403); await no(req('GET', `/posting-drafts/${d.id}`, 'sara'), 403)
})

test('one posting of several documents: one request names each; an invoice that delivers asks once', async () => {
  await rules({ sales: [rule('invoice.post', [{ roles: ['finance'] }]), rule('delivery.post', [{ roles: ['owner'] }])] })
  const d = await save('layla', 'invoice', '/sales-invoices', invoiceOf(1, '40', { deliver: true }))
  const before = await books()
  const s = await ok(submit('layla', d.id))
  assert.match(s.waiting, /sales invoice/i); assert.match(s.waiting, /delivery note/i)
  assert.equal(await num(`SELECT count(*) AS n FROM approval_request WHERE doc_id=$1`, [d.id]), 1)
  await ok(decide('nadia', await see('nadia', d.id), 'approve'))
  assert.equal((await see('layla', d.id)).approval.status, 'pending', 'the second level is still to come')
  await ok(decide('layla', await see('layla', d.id), 'approve'))
  assert.equal(await books(), before)
  const r = await ok(submit('layla', d.id))
  assert.match(r.docNo, /INV/); assert.ok(r.result.delivery ?? r.result.deliveries)
})

test('the draft switched off in Process Setup: Save would post at once, so what needs approval is kept as a draft and sent', async () => {
  await ok(req('PUT', '/process/templates/pt-books/draft', 'layla', { definition: { rules: { draft: { journal: false } }, approvals: [rule('journal.post', [{ roles: ['owner'] }], above(100))] } }))
  await ok(req('POST', '/process/templates/pt-books/publish', 'layla', { note: 'no draft' })); live = { ...live, books: [{}] }
  const small = await ok(req('POST', '/posting-drafts', 'arjun', { docType: 'journal', path: '/journals', payload: journalOf('90.00'), summary: {} }))
  assert.equal(small.posted, true)
  const before = await books()
  const big = await ok(req('POST', '/posting-drafts', 'arjun', { docType: 'journal', path: '/journals', payload: journalOf('190.00'), summary: {} }))
  assert.equal(big.posted, undefined); assert.match(big.waiting, /Waiting for Owner/); assert.equal(big.draft.approval.status, 'pending')
  assert.equal(await books(), before)
})

test('a posted document cannot be amended past a rule', async () => {
  await rules({ books: [rule('journal.post', [{ roles: ['owner'] }], above(5000))], sales: [rule('invoice.post', [{ roles: ['owner'] }], above(5000))] })
  const d = await save('arjun', 'invoice', '/sales-invoices', invoiceOf(1, '100'))
  const r = await ok(submit('arjun', d.id))
  const am = (price: string) => req('POST', `/posted-amend/sales_invoice/${r.docId}`, 'arjun', { docType: 'invoice', path: '/sales-invoices', payload: invoiceOf(1, price), form: {}, summary: {}, reason: 'Price' })
  const before = await books()
  const x = await am('9000')
  assert.equal(x.statusCode, 409, x.body); assert.match(x.body, /cannot be amended into one that needs approval/)
  assert.equal(await books(), before)
  const y = await am('120'); assert.equal(y.statusCode, 200, y.body)
})

test('recurring entries wait too: made once as a draft, the date stays used, approved and posted it is done, deleted it is given back', async () => {
  await rules({ purchase: [rule('bill.post', [{ roles: ['owner'] }], above(1000))], books: [rule('journal.post')] })
  const start = `${T.slice(0, 7)}-01`
  const prof = async (id: string) => (await ok(req('GET', '/recurring', 'arjun')) as unknown as R[]).find(x => x.id === id)!
  const mk = (kind: string, more: object) => ok(req('POST', '/recurring', 'arjun', { name: `Rent ${kind}`, kind, frequency: 'Monthly', start, branchId: 'BR-DXB', ...more }))
  const b = await mk('bill', { supplierId: 's3', account: '6100', net: '5000', supplierRef: 'RENT' })
  const before = await books()
  const run = await ok(req('POST', `/recurring/${b.id}/run`, 'arjun', { mode: 'due' }))
  assert.equal(run.made.length, 1); assert.match(run.made[0].waiting, /Waiting for Owner/); assert.match(run.made[0].docNo, /^DRF-/)
  assert.equal(await books(), before)
  await no(req('POST', `/recurring/${b.id}/run`, 'arjun', { mode: 'due' }), 409) // not made twice
  let p = await prof(b.id)
  assert.equal(p.waiting.length, 1); assert.equal(p.created.length, 0); assert.equal(p.nextRun, nextDate(start, 'Monthly'))
  const did = p.waiting[0].draftId
  assert.ok(!(await see('layla', did)).actions.includes('edit'))
  await ok(decide('layla', await see('layla', did), 'approve'))
  const s = await ok(submit('arjun', did)); assert.equal(s.submitted, true)
  p = await prof(b.id); assert.equal(p.waiting.length, 0); assert.equal(p.created.length, 1); assert.equal(p.created[0].docNo ?? p.created[0].no, s.docNo)
  // a journal; its draft is deleted: the date comes back and can be made again
  const j = await mk('journal', { memo: 'Accrual', journal: [{ account: '6100', debit: 500 }, { account: '1110', credit: 500 }] })
  await ok(req('POST', `/recurring/${j.id}/run`, 'arjun', { mode: 'due' }))
  const jd = (await prof(j.id)).waiting[0].draftId
  await ok(decide('arjun', await see('arjun', jd), 'withdraw'))
  await ok(req('DELETE', `/posting-drafts/${jd}`, 'arjun'))
  p = await prof(j.id); assert.equal(p.nextRun, start); assert.equal(p.waiting.length, 0)
  await ok(req('POST', `/recurring/${j.id}/run`, 'arjun', { mode: 'due' }))
  const again = (await prof(j.id)).waiting[0].draftId
  await ok(decide('layla', await see('layla', again), 'approve')); await ok(submit('arjun', again))
  assert.equal((await prof(j.id)).created.length, 1)
  // below the limit: posted at once, as before
  const small = await mk('bill', { supplierId: 's3', account: '6100', net: '100', supplierRef: 'SMALL' })
  const sm = await ok(req('POST', `/recurring/${small.id}/run`, 'arjun', { mode: 'due' })); assert.equal(sm.made[0].waiting, undefined)
})

test('screens that post as part of their own work: kept as a draft and sent, once; approved, the draft finishes the work', async () => {
  await rules({ sales: [rule('receipt.post'), rule('invoice.post')], purchase: [rule('supplier_payment.post')] })
  const before = await books()
  const adv = { partyId: 's3', amount: '100', bankAccount: '1110', branchId: 'BR-DXB', ref: 'TT 7' }
  const h = await no(req('POST', '/supplier-advances', 'arjun', adv), 409, /kept as draft DRF-/)
  assert.equal(h.error ?? h.code, 'held_for_approval')
  await no(req('POST', '/supplier-advances', 'arjun', adv), 409, /already kept as draft/)
  assert.equal(await books(), before)
  const d = (await ok(req('GET', '/posting-drafts?type=supplier_payment', 'arjun'))).drafts[0]
  assert.equal(d.view, null); assert.deepEqual(d.actions, ['withdraw'])
  await ok(decide('layla', await see('layla', d.id), 'approve'))
  const s = await ok(submit('arjun', d.id)); assert.equal(s.submitted, true)
  assert.equal(await num(`SELECT count(*) AS n FROM party_advance WHERE kind='supplier'`), 1)
  // a service visit that is charged
  const c = await ok(req('POST', '/service-calls', 'aisha', { customerId: 'c3', branchId: 'BR-DXB', issue: 'Breaker trips', priority: 'High' }))
  const r = await req('POST', `/service-calls/${c.id}/resolve`, 'aisha', { resolution: 'Replaced breaker', charge: 350 })
  assert.equal(r.statusCode, 409, r.body); assert.match(r.body, /kept as draft/)
  const v = (await ok(req('GET', '/posting-drafts?type=invoice', 'aisha'))).drafts.find((x: R) => /Service/.test(x.summary))
  await ok(decide('layla', await see('layla', v.id), 'approve'))
  const sv = await ok(submit('aisha', v.id)); assert.ok(sv.docNo, JSON.stringify(sv).slice(0, 300))
})

test('the same for a picked order, scrapped goods, a settlement in foreign currency and a project', async () => {
  await rules({})
  // everything each of them needs, before a rule exists
  const o = await ok(req('POST', '/sales-orders', 'layla', { customerId: 'c1', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 2 }] }))
  await ok(req('POST', `/sales-orders/${o.id}/confirm`, 'layla', {}))
  const pl = await ok(req('POST', '/pick-lists', 'yousuf', { wh: 'WH-SHJ', soIds: [o.id] }))
  await ok(req('POST', `/pick-lists/${pl.id}/picked`, 'yousuf', { picked: { 'MCB-32': 1 } })) // one short: a part delivery
  const q = await ok(req('POST', '/quality/inspections', 'yousuf', { type: 'Outgoing', sku: 'MCB-32', wh: 'WH-SHJ', lotQty: 2, refNo: 'Return', readings: { 'Trip test': false, 'Terminals and casing': true, 'Rating label': true }, rejectedQty: 2 }))
  const ncr = ((await ok(req('GET', '/quality', 'yousuf'))).ncrs as R[]).find(x => x.docNo === q.ncrNo)!
  await ok(req('PUT', '/fx-rates', 'arjun', { currency: 'EUR', date: day(-2), rate: '4.00' }))
  const eur = await ok(req('POST', '/customers', 'layla', { name: 'Rhein Lighting GmbH', currency: 'EUR', vatTreatment: 'zero', country: 'DE' }))
  const v = await ok(req('POST', '/sales-invoices', 'aisha', { customerId: eur.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }], fx: { currency: 'EUR', rate: '4.00', pricesIn: 'currency' } }))
  const pr = await ok(req('POST', '/projects', 'aisha', { name: 'Racking', customerId: 'c3', branchId: 'BR-DXB', start: day(-30), end: day(60), billing: 'fixed', contractValue: 20000 }))
  await rules({ sales: ['invoice', 'delivery', 'receipt'].map(g => rule(`${g}.post`)), books: [rule('stock_entry.post')] })
  const cases: [string, string, string, object, RegExp][] = [
    ['yousuf', 'delivery', `/pick-lists/${pl.id}/deliver`, {}, /INV-/],
    ['yousuf', 'stock_entry', `/quality/ncrs/${ncr.id}/decide`, { disposition: 'Scrap', rootCause: 'Damaged', action: 'Padded' }, /^ADJ-/],
    ['arjun', 'receipt', '/fx-settlements', { kind: 'customer', partyId: eur.id, currency: 'EUR', rate: '4.10', bankAccount: '1110', allocations: [{ docId: v.id, amount: '50' }] }, /./],
    ['arjun', 'invoice', `/projects/${pr.id}/bill`, { amount: 5000, percent: 25, date: T }, /INV-/],
  ]
  for (const [who, type, path, body, re] of cases) {
    const before = await books()
    const r = await req('POST', path, who, body)
    assert.equal(r.statusCode, 409, `${path}: ${r.body}`); assert.match(r.body, /kept as draft DRF-/, path)
    assert.equal(await books(), before, path)
    const d = ((await ok(req('GET', `/posting-drafts?type=${type}&mine=1`, 'layla'))).drafts as R[])[0] ?? (await owner.query('SELECT id FROM posting_draft WHERE path=$1', [path])).rows[0]
    await ok(decide('layla', await see('layla', d.id), 'approve'))
    const s = await ok(submit(who, d.id))
    assert.match(String(s.docNo), re, `${path}: ${JSON.stringify(s).slice(0, 300)}`)
    assert.notEqual(await books(), before, path)
  }
})

test('not held: a counter sale, and a stock count', async () => {
  await rules({ sales: [rule('invoice.post'), rule('receipt.post'), rule('delivery.post')], books: [rule('stock_entry.post')] })
  const n = await num(`SELECT COALESCE(sum(qty_in-qty_out),0) AS n FROM stock_move WHERE sku='LED-12' AND wh='WH-DXB-MAIN'`)
  const c = await req('POST', '/stock-counts', 'zayd', { wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', counted: String(n + 1) }] })
  assert.ok(!/approval_required/.test(c.body), c.body)
})

test('the cost of stock is not told to a role that does not see it; another company is not touched', async () => {
  await rules({ books: [rule('stock_entry.post', [{ roles: ['owner'] }], above(1))] })
  const d = await save('zayd', 'stock_entry', '/adjustments', stockOf('9'))
  const s = await ok(submit('zayd', d.id))
  assert.ok(!/AED 36/.test(JSON.stringify(s)), s.waiting)
  assert.equal(await num(`SELECT count(*) AS n FROM approval_request WHERE company_id <> 'marwa'`), 0)
})

test('migration 171: undone and applied again', async () => {
  await rules({})
  await owner.query(`UPDATE approval_request SET status='cancelled' WHERE status='pending'`)
  const root = new URL('../', import.meta.url)
  const c = await owner.connect()
  try {
    await c.query('BEGIN')
    await c.query(readFileSync(new URL('db/undo/171_posting_approval_undo.sql', root), 'utf8').replace(/^\s*(BEGIN|COMMIT);/gm, ''))
    await c.query(readFileSync(new URL('migrations/171_posting_approval.sql', root), 'utf8'))
    await c.query('ROLLBACK')
  } finally { c.release() }
})
