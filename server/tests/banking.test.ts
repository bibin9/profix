import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

/* Post-dated cheques, VAT 201 filing and bank reconciliation on the server (functionality list, item 2). */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const status = async (r: Promise<{ statusCode: number }>) => (await r).statusCode
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const T = today()
// last calendar month: always over, so its return can be filed
const lastTo = addDays(T.slice(0, 8) + '01', -1), lastFrom = lastTo.slice(0, 8) + '01'

const invoice = async (customerId: string, qty: number, date?: string) => {
  const r = await ok(send('POST', '/api/sales-invoices', { customerId, wh: 'WH-DXB-MAIN', date, lines: [{ sku: 'LED-12', qty }] }, OWN))
  return ok(get(`/api/sales-invoices/${r.id}`, FIN)) as Promise<Row>
}
const bill = async (no: string, amount: string, date?: string) => {
  const r = await ok(send('POST', '/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: no, branchId: 'BR-DXB', date, lines: [{ account: '6100', description: 'Warehouse rent', unitPrice: amount }] }, FIN))
  return r as Row
}
const tb = async (code: string) => {
  const r = ((await ok(get('/api/trial-balance', FIN))).rows as Row[]).find(x => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}
const balanced = async () => {
  const t = (await ok(get('/api/trial-balance', FIN))).totals
  assert.equal(t.debit, t.credit)
}
const openOf = async (id: string) => (await ok(get(`/api/sales-invoices/${id}`, FIN))).outstanding as string

test('a customer cheque dated next month settles the invoice now; duplicates, overpayment and non-finance roles are refused', async () => {
  const inv = await invoice('c1', 4)
  const pdcBefore = await tb('1270')
  const r = await ok(send('POST', '/api/pdcs/receive', { customerId: 'c1', chequeNo: '004512', bankName: 'Emirates NBD', chequeDate: addDays(T, 30), amount: inv.total, invoiceIds: [inv.id] }, FIN))
  assert.match(r.docNo, /^PDC-\d{4}-\d{5}$/)
  assert.equal(await openOf(inv.id), '0.00')
  assert.equal(await tb('1270'), Math.round((pdcBefore + Number(inv.total)) * 100) / 100)
  const list = await ok(get('/api/pdcs', FIN)) as Row[]
  const c = list.find(x => x.id === r.id)!
  assert.deepEqual([c.direction, c.status, c.chequeNo, c.bankName, c.allocations[0].docId], ['in', 'In hand', '004512', 'Emirates NBD', inv.id])
  assert.equal(c.history[0].status, 'In hand')
  // the same cheque again is a duplicate
  const inv2 = await invoice('c1', 1)
  const dup = await send('POST', '/api/pdcs/receive', { customerId: 'c1', chequeNo: '004512', bankName: 'Emirates NBD', chequeDate: addDays(T, 30), amount: '10' }, FIN)
  assert.equal(dup.statusCode, 409); assert.match(dup.json().message, /Duplicate blocked/)
  // more than the customer owes
  const over = await send('POST', '/api/pdcs/receive', { customerId: 'c1', chequeNo: '004513', bankName: 'Emirates NBD', chequeDate: T, amount: String(Number(inv2.outstanding) + 1000) }, FIN)
  assert.equal(over.statusCode, 409); assert.match(over.json().message, /more than the customer's open invoices/)
  // missing details
  assert.equal(await status(send('POST', '/api/pdcs/receive', { customerId: 'c1', chequeNo: '', bankName: 'ENBD', chequeDate: T, amount: '10' }, FIN)), 400)
  assert.equal(await status(send('POST', '/api/pdcs/receive', { customerId: 'c1', chequeNo: '9', bankName: 'ENBD', chequeDate: T, amount: '0' }, FIN)), 400)
  // only finance records cheques; the warehouse and HR cannot even see them
  for (const who of [SAL, WH]) assert.equal(await status(send('POST', '/api/pdcs/receive', { customerId: 'c1', chequeNo: '777', bankName: 'ENBD', chequeDate: T, amount: '10' }, who)), 403)
  assert.equal(await status(get('/api/pdcs', HR)), 403)
  // its date has not come: the bank will not take it yet
  const early = await send('POST', `/api/pdcs/${r.id}/deposit`, {}, FIN)
  assert.equal(early.statusCode, 409); assert.match(early.json().message, /will not accept it before then/)
  // nothing to clear before it is deposited
  assert.equal(await status(send('POST', `/api/pdcs/${r.id}/clear`, {}, FIN)), 409)
  await balanced()
})

test('a cheque dated today is deposited and clears into the bank; another is returned unpaid with a bank charge and the invoice opens again', async () => {
  const inv = await invoice('c2', 3)
  const bankBefore = await tb('1110'), pdcBefore = await tb('1270')
  const a = await ok(send('POST', '/api/pdcs/receive', { customerId: 'c2', chequeNo: '100201', bankName: 'ADCB', chequeDate: T, amount: '50', invoiceIds: [inv.id] }, FIN))
  assert.equal(await openOf(inv.id), (Number(inv.total) - 50).toFixed(2))
  // the buttons follow the status: no bounce on a cleared cheque, no second deposit
  await ok(send('POST', `/api/pdcs/${a.id}/deposit`, {}, FIN))
  assert.equal(await status(send('POST', `/api/pdcs/${a.id}/deposit`, {}, FIN)), 409)
  const cl = await ok(send('POST', `/api/pdcs/${a.id}/clear`, {}, FIN))
  assert.match(cl.journal, /^JV-/)
  assert.equal(await tb('1110'), Math.round((bankBefore + 50) * 100) / 100)
  assert.equal(await tb('1270'), pdcBefore)
  assert.equal(await status(send('POST', `/api/pdcs/${a.id}/bounce`, { reason: 'Insufficient funds' }, FIN)), 409)
  const hist = (await ok(get('/api/pdcs', FIN)) as Row[]).find(x => x.id === a.id)!.history.map((h: Row) => h.status)
  assert.deepEqual(hist, ['In hand', 'Deposited', 'Cleared'])
  // the second cheque bounces: the rest of the invoice is open again and the bank's AED 52.50 charge is booked
  const rest = await openOf(inv.id)
  const b = await ok(send('POST', '/api/pdcs/receive', { customerId: 'c2', chequeNo: '100202', bankName: 'ADCB', chequeDate: T, amount: rest }, FIN))
  assert.equal(await openOf(inv.id), '0.00')
  await ok(send('POST', `/api/pdcs/${b.id}/deposit`, {}, FIN))
  assert.equal(await status(send('POST', `/api/pdcs/${b.id}/bounce`, {}, FIN)), 400) // the reason is required
  const chargesBefore = await tb('6600')
  await ok(send('POST', `/api/pdcs/${b.id}/bounce`, { reason: 'Insufficient funds', charge: '52.50' }, FIN))
  assert.equal(await openOf(inv.id), rest)
  assert.equal(await tb('6600'), Math.round((chargesBefore + 52.5) * 100) / 100)
  assert.equal(await status(send('POST', `/api/pdcs/${b.id}/clear`, {}, FIN)), 409)
  // a returned cheque number can be replaced by a new cheque with another number
  await ok(send('POST', '/api/pdcs/receive', { customerId: 'c2', chequeNo: '100203', bankName: 'ADCB', chequeDate: addDays(T, 7), amount: rest }, FIN))
  await balanced()
})

test('cheques to a supplier: one is presented and paid from the bank, another is cancelled and the bill is open again', async () => {
  const b1 = await bill('LB-RENT-PDC-1', '10000')
  const pay = await ok(get('/api/payables', FIN))
  assert.ok((pay.rows as Row[]).some(x => x.supplierId === 's4'))
  const bankBefore = await tb('1110')
  const i = await ok(send('POST', '/api/pdcs/issue', { supplierId: 's4', chequeNo: '000881', chequeDate: T, amount: '10500', billIds: [b1.id] }, FIN))
  // the warehouse cannot pay suppliers
  assert.equal(await status(send('POST', '/api/pdcs/issue', { supplierId: 's4', chequeNo: '000882', chequeDate: T, amount: '1' }, WH)), 403)
  // a supplier cheque is never deposited or bounced by us
  assert.equal(await status(send('POST', `/api/pdcs/${i.id}/deposit`, {}, FIN)), 409)
  assert.equal(await status(send('POST', `/api/pdcs/${i.id}/bounce`, { reason: 'x' }, FIN)), 409)
  await ok(send('POST', `/api/pdcs/${i.id}/clear`, {}, FIN))
  assert.equal(await tb('1110'), Math.round((bankBefore - 10500) * 100) / 100)
  assert.equal(await tb('2165'), 0)
  // the second cheque is stopped before it is presented
  const b2 = await bill('LB-RENT-PDC-2', '2000')
  const j = await ok(send('POST', '/api/pdcs/issue', { supplierId: 's4', chequeNo: '000883', chequeDate: addDays(T, 45), amount: '2100', billIds: [b2.id] }, FIN))
  assert.equal(await tb('2165'), -2100)
  assert.equal(await status(send('POST', `/api/pdcs/${j.id}/cancel`, {}, FIN)), 400)
  await ok(send('POST', `/api/pdcs/${j.id}/cancel`, { reason: 'Supplier asked for a transfer instead' }, FIN))
  assert.equal(await tb('2165'), 0)
  const open = (await ok(get('/api/payables', FIN))).rows as Row[]
  assert.ok(open.some(x => x.supplierId === 's4' && Number(x.outstanding) >= 2100))
  assert.equal(await status(send('POST', `/api/pdcs/${j.id}/cancel`, { reason: 'again' }, FIN)), 409)
  // a cancelled cheque number can be used again
  await ok(send('POST', '/api/pdcs/issue', { supplierId: 's4', chequeNo: '000883', chequeDate: T, amount: '100' }, FIN))
  await balanced()
})

test('VAT return: filed once for a finished period, the VAT accounts move to VAT Due, the period locks for VAT documents, then paid to the FTA', async () => {
  const inv = await invoice('c3', 10, addDays(lastTo, -5))
  await bill('LB-VAT-1', '100', addDays(lastTo, -3))
  const lbl = `VAT ${lastFrom.slice(0, 7)}`
  // a period not yet over cannot be filed
  const early = await send('POST', '/api/vat-returns', { periodId: T.slice(0, 7), label: 'This month', from: T.slice(0, 8) + '01', to: addDays(T, 20) }, FIN)
  assert.equal(early.statusCode, 409); assert.match(early.json().message, /has not ended yet/)
  // a user limited to some branches cannot file for the whole company; sales and the warehouse cannot file at all
  for (const who of [SAL, WH, HR]) assert.equal(await status(send('POST', '/api/vat-returns', { periodId: lastFrom.slice(0, 7), label: lbl, from: lastFrom, to: lastTo }, who)), 403)
  const report = await ok(get(`/api/reports/vat-return?from=${lastFrom}&to=${lastTo}`, FIN))
  assert.ok(report.ledger.agrees)
  const f = await ok(send('POST', '/api/vat-returns', { periodId: lastFrom.slice(0, 7), label: lbl, from: lastFrom, to: lastTo }, FIN))
  assert.match(f.docNo, /^VAT-\d{4}-\d{5}$/)
  assert.equal(f.payable, report.box14)
  assert.ok(Number(inv.vat) > 0)
  // the period's VAT Output and Input are cleared into VAT Due to the FTA
  const mv = async (code: string) => {
    const r = ((await ok(get(`/api/trial-balance?to=${lastTo}`, FIN))).rows as Row[]).find(x => x.code === code)
    const before = ((await ok(get(`/api/trial-balance?to=${addDays(lastFrom, -1)}`, FIN))).rows as Row[]).find(x => x.code === code)
    const n = (x?: Row) => x ? Number(x.debit) - Number(x.credit) : 0
    return Math.round((n(r) - n(before)) * 100) / 100
  }
  assert.equal(await mv('2200'), 0)
  assert.equal(await mv('1410'), 0)
  assert.equal(await mv('2210'), -Number(f.payable))
  // filed once; the period is locked for documents with VAT, while today's still post
  const again = await send('POST', '/api/vat-returns', { periodId: lastFrom.slice(0, 7), label: lbl, from: lastFrom, to: lastTo }, FIN)
  assert.equal(again.statusCode, 409); assert.match(again.json().message, /already filed/)
  const late = await send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', date: addDays(lastTo, -1), lines: [{ sku: 'LED-12', qty: 1 }] }, OWN)
  assert.equal(late.statusCode, 409, late.body)
  await invoice('c3', 1)
  const listed = (await ok(get('/api/vat-returns', FIN)) as Row[]).find(x => x.id === f.id)!
  assert.deepEqual([listed.label, listed.payable, listed.paidOn], [lbl, f.payable, null])
  // paid from the bank: VAT Due for the return is settled; once only; only from a bank account
  const notBank = await send('POST', `/api/vat-returns/${f.id}/pay`, { bankAccount: '6100' }, FIN)
  assert.equal(notBank.statusCode, 400, notBank.body)
  assert.equal(await status(send('POST', `/api/vat-returns/${f.id}/pay`, { bankAccount: '1110' }, SAL)), 403)
  const bankBefore = await tb('1110'), dueBefore = await tb('2210')
  await ok(send('POST', `/api/vat-returns/${f.id}/pay`, { bankAccount: '1110' }, FIN))
  assert.equal(await tb('1110'), Math.round((bankBefore - Number(f.payable)) * 100) / 100)
  assert.equal(await tb('2210'), Math.round((dueBefore + Number(f.payable)) * 100) / 100)
  assert.equal(await status(send('POST', `/api/vat-returns/${f.id}/pay`, { bankAccount: '1110' }, FIN)), 409)
  assert.equal((await ok(get('/api/vat-returns', FIN)) as Row[]).find(x => x.id === f.id)!.paidOn, T)
  // the journals name the return
  const gl = (await ok(get(`/api/gl?from=${lastTo}&to=${T}`, FIN))) as Row[]
  assert.ok(gl.some(g => g.sourceType === 'vat_return' && g.sourceNo === f.docNo))
  assert.ok(gl.some(g => g.sourceType === 'vat_payment' && g.sourceNo === f.docNo))
  await balanced()
})

test('bank reconciliation: finance saves the statement balance and ticks entries off; only bank accounts, only finance', async () => {
  const gl = (await ok(get(`/api/gl?from=${T}&to=${T}`, FIN))) as Row[]
  const onBank = gl.find(g => (g.lines as Row[]).some(l => l.account === '1110'))!
  assert.ok(onBank, 'a journal on the bank today')
  await ok(send('PUT', '/api/bank-recs/1110', { statementDate: T, statementBalance: '125430.75' }, FIN))
  assert.deepEqual(await ok(send('POST', '/api/bank-recs/1110/toggle', { key: onBank.id }, FIN)), { cleared: true })
  let rec = (await ok(get('/api/bank-recs', FIN)) as Row[]).find(x => x.account === '1110')!
  assert.deepEqual([rec.statementDate, rec.statementBalance, rec.cleared], [T, '125430.75', [onBank.id]])
  // ticking again unticks
  assert.deepEqual(await ok(send('POST', '/api/bank-recs/1110/toggle', { key: onBank.id }, FIN)), { cleared: false })
  rec = (await ok(get('/api/bank-recs', FIN)) as Row[]).find(x => x.account === '1110')!
  assert.deepEqual(rec.cleared, [])
  // an entry from elsewhere, an account that is not a bank, a bad amount, other roles
  const other = gl.find(g => !(g.lines as Row[]).some(l => l.account === '1110'))
  if (other) assert.equal(await status(send('POST', '/api/bank-recs/1110/toggle', { key: other.id }, FIN)), 400)
  assert.equal(await status(send('PUT', '/api/bank-recs/6100', { statementDate: T, statementBalance: '1' }, FIN)), 404)
  assert.equal(await status(send('PUT', '/api/bank-recs/1110', { statementDate: T, statementBalance: 'abc' }, FIN)), 400)
  for (const who of [SAL, WH]) assert.equal(await status(send('PUT', '/api/bank-recs/1110', { statementDate: T, statementBalance: '1' }, who)), 403)
  assert.equal(await status(get('/api/bank-recs', HR)), 403)
  // every change is in the audit trail
  const log = await ok(get('/api/audit?entity=bank_rec', OWN))
  assert.ok((Array.isArray(log) ? log : log.rows).length >= 1)
})
