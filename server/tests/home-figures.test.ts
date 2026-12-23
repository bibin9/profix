import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// The Home tabs (dashboard ideas, 23 Dec): working days for the daily target, and the data checks for finance.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup());
  [OWN, FIN, SAL, WH, HR] = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string, string]
})
after(async () => teardown?.())
type Check = { id: string; ok: boolean; count: number; amount: string; books?: string; ledger?: string; rows: { kind: string; id: string; no: string; name: string; amount: string; note: string }[] }
const call = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const post = async (url: string, payload: object, c = OWN) => { const r = await call('POST', url, c, payload); assert.equal(r.statusCode, 200, `${url} ${r.body}`); return r.json() }
const checks = async (c = OWN, branch = 'all') => { const r = await call('GET', `/api/home/data-checks?branch=${branch}`, c); assert.equal(r.statusCode, 200, r.body); const b = r.json() as { whole: boolean; checks: Check[] }; return { whole: b.whole, by: Object.fromEntries(b.checks.map(x => [x.id, x])) as Record<string, Check> } }
const T = today()
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10)

test('working days: Monday to Friday until they are set; then the company week, a branch of its own and the holidays, for every role', async () => {
  for (const c of [OWN, FIN, SAL, WH, HR]) {
    const r = await call('GET', '/api/home/working-days', c); assert.equal(r.statusCode, 200)
    assert.deepEqual(r.json(), { set: false, days: [false, true, true, true, true, true, false], branches: [], holidays: [] })
  }
  assert.equal((await app.inject({ method: 'GET', url: '/api/home/working-days' })).statusCode, 401)
  const h = { from: '09:00', to: '18:00' }, setup_ = (await call('GET', '/api/process/setup', OWN)).json()
  const r = await call('PUT', '/api/process/calendar', OWN, { active: false, version: setup_.calendar.version, hours: [null, h, h, h, h, h, h], branches: [{ branchId: 'BR-SHJ', hours: [h, h, h, h, h, null, null] }],
    holidays: [{ name: 'National Day', from: '2026-12-02', to: '2026-12-03', branchId: null }, { name: 'Sharjah stocktake', from: '2026-12-10', to: '2026-12-10', branchId: 'BR-SHJ' }] })
  assert.equal(r.statusCode, 200, r.body)
  // the days count even while the approval clock is switched off: they are the days people work
  const o = (await call('GET', '/api/home/working-days', OWN)).json()
  assert.equal(o.set, true); assert.deepEqual(o.days, [false, true, true, true, true, true, true]); assert.equal(o.branches.length, 1); assert.equal(o.holidays.length, 2)
  // Sales covers Dubai and Abu Dhabi: Sharjah's own week and holiday are not in what is sent
  const s = (await call('GET', '/api/home/working-days', SAL)).json()
  assert.equal(s.branches.length, 0); assert.deepEqual(s.holidays.map((x: { name: string }) => x.name), ['National Day'])
})

test('data checks are for finance only, and a branch the user may not see is refused', async () => {
  for (const c of [SAL, WH, HR]) assert.equal((await call('GET', '/api/home/data-checks', c)).statusCode, 403)
  const f = await checks(FIN)
  assert.equal(f.whole, true)
  for (const [k, v] of Object.entries(f.by)) assert.equal(v.ok, true, `${k} ${JSON.stringify(v)}`)
})

test('real sales, receipts and cheques agree with the ledger; doubled receipts and late cheques are listed, a reversed one is not', async () => {
  const inv = async (customerId: string, wh: string, sku: string, qty: string) => post('/api/sales-invoices', { customerId, wh, lines: [{ sku, qty, unitPrice: '95.00' }], deliver: true })
  const a = await inv('c1', 'WH-DXB-MAIN', 'LED-12', '6'), b = await inv('c4', 'WH-SHJ', 'SKT-13A', '10')
  const pay = (customerId: string, amount: string, reference: string, invoiceId: string, branchId: string) => post('/api/customer-receipts', { customerId, date: T, bankAccount: '1110', amount, reference, branchId, allocations: [{ invoiceId, amount }] })
  await pay('c1', '100.00', 'TRF 881', a.id, 'BR-DXB')
  assert.equal((await checks()).by['double-receipts']!.ok, true)
  await pay('c1', '100.00', 'TRF 990', a.id, 'BR-DXB') // another transfer: a different reference is a different payment
  assert.equal((await checks()).by['double-receipts']!.ok, true)
  const twice = await pay('c1', '100.00', 'trf 881 ', a.id, 'BR-DXB')
  let d = (await checks()).by['double-receipts']!
  assert.equal(d.count, 2); assert.equal(d.amount, '200.00')
  // the control accounts agree whatever has been paid, and show the same figures as the documents
  let c = await checks()
  for (const k of ['ar', 'ap', 'stock']) { assert.equal(c.by[k]!.ok, true, JSON.stringify(c.by[k])); assert.equal(c.by[k]!.books, c.by[k]!.ledger) }
  assert.ok(Number(c.by.ar!.ledger) > 0)
  await post(`/api/settlements/customer-receipts/${twice.id}/reverse`, { reason: 'Entered twice' })
  c = await checks()
  assert.equal(c.by['double-receipts']!.ok, true); assert.equal(c.by.ar!.ok, true)

  // a cheque dated last week and still in hand
  const q = await post('/api/pdcs/receive', { customerId: 'c4', chequeNo: '000451', bankName: 'ENBD', chequeDate: addDays(T, -7), amount: '50.00', date: addDays(T, -7), invoiceIds: [b.id], branchId: 'BR-SHJ' })
  d = (await checks()).by.cheques!
  assert.deepEqual(d.rows.map(r => [r.id, r.kind, r.note, r.amount]), [[q.id, 'pdc', 'In hand', '50.00']])
  // by branch: the cheque belongs to Sharjah, and the whole-company checks are left out
  const dxb = await checks(OWN, 'BR-DXB'), shj = await checks(OWN, 'BR-SHJ')
  assert.equal(dxb.whole, false); assert.equal(dxb.by.ar, undefined); assert.equal(dxb.by['bank-lines'], undefined)
  assert.equal(dxb.by.cheques!.ok, true); assert.equal(shj.by.cheques!.count, 1)
})

test('a journal posted straight to receivables, a sale and a bill without VAT are found, with their amounts', async () => {
  await owner.query(`INSERT INTO journal (company_id, id, doc_no, journal_date, branch_id, source_type, source_id, narration) VALUES ('marwa','chk-j','JV-CHECK',$1,'BR-DXB','manual','chk-j','Straight to receivables')`, [T])
  await owner.query(`INSERT INTO journal_line (company_id, journal_id, account, branch_id, debit, credit, party_id) VALUES ('marwa','chk-j','1200','BR-DXB',75,0,'c2'), ('marwa','chk-j','4000','BR-DXB',0,75,NULL)`)
  const c = await checks()
  assert.equal(c.by.ar!.ok, false); assert.equal(c.by.ar!.amount, '75.00'); assert.deepEqual(c.by.ar!.rows.map(r => [r.kind, r.id, r.amount]), [['customer', 'c2', '75.00']])
  // zero-rated is a choice the user made; out of scope to a UAE customer is not
  const zr = await call('POST', '/api/sales-invoices', OWN, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '95.00', taxCode: 'ZR' }], deliver: true }); assert.equal(zr.statusCode, 200, zr.body)
  assert.equal((await checks()).by['sales-no-vat']!.ok, true)
  const os = await call('POST', '/api/sales-invoices', OWN, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '95.00', taxCode: 'OS' }], deliver: true }); assert.equal(os.statusCode, 200, os.body)
  const v = (await checks()).by['sales-no-vat']!
  assert.equal(v.count, 1); assert.equal(v.amount, '190.00'); assert.equal(v.rows[0]!.id, os.json().id)
})
