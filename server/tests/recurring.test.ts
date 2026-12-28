import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { nextDate } from '../src/routes/recurring.js'
import { today } from '../src/stock.js'

// Recurring invoices, bills and journals on the server: each scheduled date makes one real document, once.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const T = today()
const monthsAgo = (n: number) => { let d = T; for (let i = 0; i < n; i++) { const [y, m] = d.split('-').map(Number) as [number, number]; d = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}-01` } return d.slice(0, 8) + '01' }

test('the schedule: month ends stay sensible, weeks are seven days', () => {
  assert.equal(nextDate('2026-01-31', 'Monthly'), '2026-02-28')
  assert.equal(nextDate('2026-02-28', 'Monthly'), '2026-03-28')
  assert.equal(nextDate('2026-11-30', 'Quarterly'), '2027-02-28')
  assert.equal(nextDate('2026-12-29', 'Weekly'), '2027-01-05')
  assert.equal(nextDate('2024-02-29', 'Yearly'), '2025-02-28')
})

test('setup: a service item to bill an AMC with', async () => {
  await ok(send('POST', '/api/items', { brand: 'Generic', sku: 'AMC-SVC', name: 'Annual maintenance service', uom: 'PCS', kind: 'service', salePrice: '1000' }, OWN))
})

let rent = ''
test('a monthly rent bill from two months back: "create what is due" makes each month once, with the period on the reference', async () => {
  const start = monthsAgo(2)
  const r = await ok(send('POST', '/api/recurring', { name: 'Warehouse rent', kind: 'bill', frequency: 'Monthly', start, branchId: 'BR-DXB', supplierId: 's3', account: '6100', net: '5000', supplierRef: 'RENT' }, FIN))
  rent = r.id
  assert.match(r.no, /^RP-/); assert.equal(r.nextRun, start); assert.equal(r.status, 'Active')
  const run = await ok(send('POST', `/api/recurring/${rent}/run`, { mode: 'due' }, FIN))
  assert.equal(run.made.length, 3) // two months back, last month, this month
  assert.deepEqual(run.made.map((m: { forDate: string }) => m.forDate), [start, nextDate(start, 'Monthly'), nextDate(nextDate(start, 'Monthly'), 'Monthly')])
  const bills = (await ok(get('/api/purchase-bills', FIN))) as { id: string; supplierInvoiceNo: string; total: string }[]
  for (const m of run.made) {
    const b = bills.find(x => x.id === m.docId)!
    assert.equal(b.supplierInvoiceNo, `RENT/${m.forDate.slice(0, 7)}`); assert.equal(b.total, '5250.00')
  }
  assert.equal((await send('POST', `/api/recurring/${rent}/run`, { mode: 'due' }, FIN)).statusCode, 409) // nothing more is due
  const p = ((await ok(get('/api/recurring', FIN))) as { id: string; created: unknown[]; nextRun: string }[]).find(x => x.id === rent)!
  assert.equal(p.created.length, 3); assert.ok(p.nextRun > T)
})

test('create the next one now (early, dated today), skip a date, pause and resume, stop for good', async () => {
  const before = ((await ok(get('/api/recurring', FIN))) as { id: string; nextRun: string }[]).find(x => x.id === rent)!.nextRun
  const now = await ok(send('POST', `/api/recurring/${rent}/run`, { mode: 'now' }, FIN))
  assert.equal(now.made[0].forDate, before); assert.equal(now.made[0].date, T)
  const sk = await ok(send('POST', `/api/recurring/${rent}/skip`, {}, FIN))
  assert.equal(sk.nextRun, nextDate(nextDate(before, 'Monthly'), 'Monthly'))
  assert.equal((await ok(send('POST', `/api/recurring/${rent}/status`, { status: 'Paused' }, FIN))).status, 'Paused')
  assert.equal((await send('POST', `/api/recurring/${rent}/status`, { status: 'Paused' }, FIN)).statusCode, 409)
  assert.equal((await send('POST', `/api/recurring/${rent}/run`, { mode: 'now' }, FIN)).statusCode, 409) // paused: resume first
  assert.equal((await ok(send('POST', `/api/recurring/${rent}/status`, { status: 'Active' }, FIN))).status, 'Active')
  assert.equal((await ok(send('POST', `/api/recurring/${rent}/status`, { status: 'Ended' }, FIN))).status, 'Ended')
  assert.equal((await send('POST', `/api/recurring/${rent}/skip`, {}, FIN)).statusCode, 409)
})

test('a quarterly AMC invoice with an end date: the line names the period; the profile ends after its last date', async () => {
  const start = monthsAgo(3)
  const r = await ok(send('POST', '/api/recurring', { name: 'AMC: Corniche Facilities', kind: 'invoice', frequency: 'Quarterly', start, end: start, branchId: 'BR-DXB', customerId: 'c3',
    lines: [{ sku: 'AMC-SVC', description: 'Quarterly maintenance visit', qty: 1, price: '1200' }] }, FIN))
  const run = await ok(send('POST', `/api/recurring/${r.id}/run`, {}, FIN))
  assert.equal(run.made.length, 1); assert.equal(run.made[0].total, '1260.00')
  const inv = await ok(get(`/api/sales-invoices/${run.made[0].docId}`, FIN))
  assert.equal(inv.lines[0].description, `Quarterly maintenance visit (${start.slice(0, 7)})`)
  const p = ((await ok(get('/api/recurring', FIN))) as { id: string; status: string }[]).find(x => x.id === r.id)!
  assert.equal(p.status, 'Ended')
  // editing the end date later re-opens it
  const e = await ok(send('PUT', `/api/recurring/${r.id}`, { name: 'AMC: Corniche Facilities', kind: 'invoice', frequency: 'Quarterly', start, end: nextDate(nextDate(start, 'Quarterly'), 'Quarterly'), branchId: 'BR-DXB', customerId: 'c3',
    lines: [{ sku: 'AMC-SVC', description: 'Quarterly maintenance visit', qty: 1, price: '1200' }] }, FIN))
  assert.equal(e.status, 'Active')
  assert.equal((await send('PUT', `/api/recurring/${r.id}`, { name: 'x', kind: 'bill', frequency: 'Monthly', start, branchId: 'BR-DXB', supplierId: 's1', account: '6100', net: 1 }, FIN)).statusCode, 400) // type cannot change
  // end it here: late in a month its next invoice meets this customer's overdue first one and is refused, which would stop "run what is due" below
  assert.equal((await ok(send('POST', `/api/recurring/${r.id}/status`, { status: 'Ended' }, FIN))).status, 'Ended')
})

test('a monthly accrual journal: must balance; posts once per date', async () => {
  const bad = await send('POST', '/api/recurring', { name: 'Audit fee accrual', kind: 'journal', frequency: 'Monthly', start: T, branchId: 'BR-DXB', journal: [{ account: '6100', debit: 500 }, { account: '2100', credit: 400 }] }, FIN)
  assert.equal(bad.statusCode, 400); assert.match(bad.body, /must be equal/)
  const r = await ok(send('POST', '/api/recurring', { name: 'Office rent standing order', kind: 'journal', frequency: 'Monthly', start: T, branchId: 'BR-DXB', memo: 'Office rent by standing order', journal: [{ account: '6100', debit: 500 }, { account: '1110', credit: 500 }] }, FIN))
  const run = await ok(send('POST', '/api/recurring/run-due', {}, FIN))
  const mine = run.made.filter((m: { profile: string }) => m.profile === r.no)
  assert.equal(mine.length, 1); assert.match(mine[0].docNo, /^JV-/); assert.equal(mine[0].total, '500.00')
})

test('a refused posting gives the date back: nothing is recorded and the profile stays due', async () => {
  // an inactive supplier: the bill is refused at run time
  const sup = (await ok(send('POST', '/api/suppliers', { name: `Closing Down LLC ${Date.now()}`, city: 'Dubai' }, FIN))).id
  const r = await ok(send('POST', '/api/recurring', { name: 'Cleaning', kind: 'bill', frequency: 'Monthly', start: T, branchId: 'BR-DXB', supplierId: sup, account: '6300', net: '100' }, FIN))
  await owner.query(`UPDATE party SET active=false WHERE company_id='marwa' AND id=$1`, [sup])
  const run = await send('POST', `/api/recurring/${r.id}/run`, {}, FIN)
  assert.equal(run.statusCode, 400); assert.match(run.body, /inactive/)
  const p = ((await ok(get('/api/recurring', FIN))) as { id: string; nextRun: string; created: unknown[]; status: string }[]).find(x => x.id === r.id)!
  assert.equal(p.nextRun, T); assert.equal(p.created.length, 0); assert.equal(p.status, 'Active')
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM recurring_run WHERE company_id='marwa' AND profile_id=$1`, [r.id])).rows[0].n, 0)
})

test('only finance: sales and warehouse cannot see or make profiles; checks on the form', async () => {
  for (const c of [SAL, WH]) {
    assert.equal((await get('/api/recurring', c)).statusCode, 403)
    assert.equal((await send('POST', '/api/recurring', { name: 'x', kind: 'bill', frequency: 'Monthly', start: T, branchId: 'BR-DXB', supplierId: 's1', account: '6100', net: 1 }, c)).statusCode, 403)
  }
  const base = { name: 'Check', kind: 'invoice', frequency: 'Monthly', start: T, branchId: 'BR-DXB', customerId: 'c3' }
  assert.match((await send('POST', '/api/recurring', { ...base, lines: [] }, FIN)).body, /at least one line/)
  assert.match((await send('POST', '/api/recurring', { ...base, lines: [{ description: 'Visit', qty: 1, price: 10 }] }, FIN)).body, /choose the item/)
  assert.match((await send('POST', '/api/recurring', { ...base, end: '2000-01-01', lines: [{ sku: 'AMC-SVC', description: 'Visit', qty: 1, price: 10 }] }, FIN)).body, /before the first date/)
  assert.match((await send('POST', '/api/recurring', { ...base, kind: 'bill', supplierId: 's1', account: '1110', net: 10 }, FIN)).body, /cannot be used on a bill/)
})
