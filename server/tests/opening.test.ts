import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// Opening balances on the server (full test 9 Dec): accounts, open invoices and bills in one step; the rest to equity.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', SAL = '', WH = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; SAL = c[1]!; WH = c[2]!; HR = c[3]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const lines = async (narr: string) => (await owner.query(`SELECT l.account, l.debit::float AS dr, l.credit::float AS cr FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  WHERE j.company_id='marwa' AND j.narration LIKE $1 ORDER BY l.account, l.debit`, [narr])).rows as { account: string; dr: number; cr: number }[]
const day = (n: number) => new Date(Date.now() + 4 * 3600000 - n * 86400000).toISOString().slice(0, 10)

test('Finance posts the go-live balances: accounts in one journal, the difference to Opening Balance Equity; each customer and supplier line is an open document', async () => {
  const cust = (await ok(get('/api/customers', FIN))).rows as { id: string; code: string; name: string }[]
  const sup = (await ok(get('/api/suppliers', FIN))).rows as { id: string; code: string; name: string }[]
  const eq = (await owner.query(`SELECT code FROM account WHERE company_id='marwa' AND purpose='opening'`)).rows[0].code as string
  const b = await ok(send('/api/opening-balances', { date: day(30), branchId: 'BR-DXB',
    accounts: [{ account: '1110', debit: '50000' }, { account: '1120', debit: 2000 }],
    invoices: [{ partyId: cust[0]!.id, ref: 'OLD-1042', date: day(60), dueDate: day(30), amount: '12500' }, { partyId: cust[1]!.id, ref: '', amount: 3000 }, { partyId: cust[2]!.id, ref: '', amount: 0 }],
    bills: [{ partyId: sup[0]!.id, ref: 'CC-88812', amount: '8400' }] }, FIN))
  assert.match(b.no, /^OB-/); assert.equal(b.accounts, 2); assert.equal(b.invoices, 2); assert.equal(b.bills, 1)
  assert.equal(Number(b.toEquity), 50000 + 2000 + 12500 + 3000 - 8400)
  assert.deepEqual((await lines(`${b.no} opening balances%`)).map(l => [l.account, l.dr, l.cr]), [['1110', 50000, 0], ['1120', 2000, 0], [eq, 0, 52000]].sort())
  // the open invoice can be collected like any other: it is in the customer's open list with its own number
  const inv = (await owner.query(`SELECT customer_ref, total::float AS total, opening, doc_date::text AS d FROM sales_invoice WHERE company_id='marwa' AND opening AND customer_id = ANY($1) ORDER BY total DESC`, [[cust[0]!.id, cust[1]!.id]])).rows
  assert.deepEqual(inv.map(r => [r.customer_ref, r.total]), [['OLD-1042', 12500], [`OB-${cust[1]!.code}`, 3000]])
  assert.equal(inv[0].d, day(60))
  const bill = (await owner.query(`SELECT supplier_invoice_no, total::float AS total FROM purchase_bill WHERE company_id='marwa' AND opening AND supplier_id=$1`, [sup[0]!.id])).rows
  assert.deepEqual(bill.map(r => [r.supplier_invoice_no, r.total]), [['CC-88812 (opening)', 8400]])
  const list = await ok(get('/api/opening-balances', FIN))
  assert.equal(list[0].no, b.no); assert.equal(list[0].postedByName, 'Arjun Menon')
})

test('refused: receivables, payables and stock typed as accounts; nothing entered; a future date; unknown customer — and nothing is half posted', async () => {
  const base = { date: day(1), branchId: 'BR-DXB' }
  for (const code of ['1200', '2100', '1300']) {
    const r = await send('/api/opening-balances', { ...base, accounts: [{ account: code, debit: 100 }] }, FIN)
    assert.equal(r.statusCode, 400, r.body)
  }
  assert.equal((await send('/api/opening-balances', { ...base, accounts: [{ account: '1110', debit: 0 }] }, FIN)).statusCode, 400)
  assert.equal((await send('/api/opening-balances', { ...base, date: day(-2), accounts: [{ account: '1110', debit: 5 }] }, FIN)).statusCode, 400)
  const before = (await owner.query(`SELECT count(*)::int AS n FROM journal WHERE company_id='marwa'`)).rows[0].n
  const r = await send('/api/opening-balances', { ...base, accounts: [{ account: '1110', debit: 5 }], invoices: [{ partyId: 'nobody', amount: 5 }] }, FIN)
  assert.equal(r.statusCode, 400)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM journal WHERE company_id='marwa'`)).rows[0].n, before)
  assert.equal(today() >= day(1), true)
})

test('only Finance and the Owner: Sales, the warehouse and HR can neither see nor post', async () => {
  for (const c of [SAL, WH, HR]) {
    assert.equal((await get('/api/opening-balances', c)).statusCode, 403)
    assert.equal((await send('/api/opening-balances', { date: day(1), branchId: 'BR-DXB', accounts: [{ account: '1110', debit: 5 }] }, c)).statusCode, 403)
  }
})

test('BRD BR-08: the same opening balance is not posted twice, from the party form or the batch screen; the statement shows its OB number', async () => {
  const cust = (await ok(get('/api/customers', FIN))).rows as { id: string; code: string; name: string }[]
  const sup = (await ok(get('/api/suppliers', FIN))).rows as { id: string; code: string; name: string }[]
  const c = cust[3]!, s = sup[1]!
  const one = { amount: '1000', date: day(12), ref: 'OLD-77', dueDays: 30, branchId: 'BR-DXB' }
  const first = await ok(send(`/api/customers/${c.id}/opening-balance`, one, FIN))
  const again = await send(`/api/customers/${c.id}/opening-balance`, one, FIN)
  assert.equal(again.statusCode, 409, again.body)
  assert.match(again.json().message, new RegExp(`already posted \\(${first.docNo}\\)`))
  // a different reference is a different old invoice: allowed
  await ok(send(`/api/customers/${c.id}/opening-balance`, { ...one, ref: 'OLD-78', amount: '250' }, FIN))
  // with no reference the form's default (OPENING-<code>) is used, and a retry of that is refused too
  await ok(send(`/api/suppliers/${s.id}/opening-balance`, { ...one, ref: '' }, FIN))
  assert.equal((await send(`/api/suppliers/${s.id}/opening-balance`, { ...one, ref: '' }, FIN)).statusCode, 409)
  // the batch screen refuses a reference already posted, and the same reference twice in one go; nothing is half posted
  const before = (await owner.query(`SELECT count(*)::int AS n FROM journal WHERE company_id='marwa'`)).rows[0].n
  assert.equal((await send('/api/opening-balances', { date: day(12), branchId: 'BR-DXB', invoices: [{ partyId: c.id, ref: 'old-77', amount: 5 }] }, FIN)).statusCode, 409)
  assert.equal((await send('/api/opening-balances', { date: day(12), branchId: 'BR-DXB', invoices: [{ partyId: c.id, ref: 'X-1', amount: 5 }, { partyId: c.id, ref: 'X-1', amount: 6 }] }, FIN)).statusCode, 400)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM journal WHERE company_id='marwa'`)).rows[0].n, before)
  // a blank reference on the batch screen takes the next free OB-<code>
  await ok(send('/api/opening-balances', { date: day(12), branchId: 'BR-DXB', invoices: [{ partyId: c.id, ref: '', amount: 10 }] }, FIN))
  await ok(send('/api/opening-balances', { date: day(12), branchId: 'BR-DXB', invoices: [{ partyId: c.id, ref: '', amount: 11 }] }, FIN))
  const refs = (await owner.query(`SELECT customer_ref FROM sales_invoice WHERE company_id='marwa' AND opening AND customer_id=$1 ORDER BY customer_ref`, [c.id])).rows.map(r => r.customer_ref)
  assert.deepEqual(refs, ['OB-' + c.code, 'OB-' + c.code + '-2', 'OLD-77', 'OLD-78'])
  // statement: 1,000 + 250 + 10 + 11, each line named by its own OB-INV number
  const st = await ok(get(`/api/statements/${c.id}?kind=customer&from=${day(40)}&to=${day(0)}`, FIN))
  assert.equal(st.closing, '1271.00')
  assert.equal(st.lines[0].doc, first.docNo)
  assert.ok(st.lines.every((l: { doc: string }) => /^OB-INV-/.test(l.doc)), JSON.stringify(st.lines))
})
