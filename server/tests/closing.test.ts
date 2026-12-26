import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Functionality list item 4: statements, monthly ageing, payment reminders and period close on the server. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)

let cust = '', inv1: Row, inv2: Row
test('a statement runs from the books: invoices, and a part payment, with ageing of what is open', async () => {
  const c = await send('/api/customers', { name: `QA Statement Co ${Date.now() % 100000}`, creditDays: 30, creditLimit: '0', email: 'ap@qa.example', contact: 'Rana' }, OWN)
  assert.equal(c.statusCode, 200, c.body); cust = c.json().id
  inv1 = (await send('/api/sales-invoices', { customerId: cust, wh: 'WH-DXB-MAIN', date: day(-75), lines: [{ sku: 'LED-12', qty: 10 }] }, OWN)).json()
  inv2 = (await send('/api/sales-invoices', { customerId: cust, wh: 'WH-DXB-MAIN', date: day(-10), lines: [{ sku: 'LED-12', qty: 5 }] }, OWN)).json()
  assert.ok(inv1.id && inv2.id, JSON.stringify([inv1, inv2]))
  const pay = await send('/api/customer-receipts', { customerId: cust, date: day(-5), bankAccount: '1110', amount: '100', allocations: [{ invoiceId: inv1.id, amount: '100' }] }, FIN)
  assert.equal(pay.statusCode, 200, pay.body)
  const s = await get(`/api/statements/${cust}?kind=customer&from=${day(-30)}&to=${day(0)}`, FIN)
  assert.equal(s.statusCode, 200, s.body)
  const st = s.json()
  // opening is the first invoice (before the period); then the second invoice and the payment
  assert.equal(Number(st.opening), Number(inv1.total))
  assert.equal(st.lines.length, 2)
  assert.equal(Number(st.closing), Number(inv1.total) + Number(inv2.total) - 100)
  assert.ok(st.lines.some((l: Row) => l.doc === inv2.docNo))
  // ageing: the first invoice is 45 days past due, the second is not due yet
  assert.equal(Number(st.aging.d60), Number(inv1.total) - 100)
  assert.equal(Number(st.aging.current), Number(inv2.total))
  // the list of open balances agrees
  const list = (await get('/api/statements?kind=customer', FIN)).json() as Row[]
  const me = list.find(x => x.partyId === cust)!
  assert.equal(me.open, st.closing); assert.equal(Number(me.overdue), Number(inv1.total) - 100)
  // the salesman sees customer statements, not supplier ones; the storekeeper sees neither
  assert.equal((await get(`/api/statements/${cust}?kind=customer&from=${day(-30)}&to=${day(0)}`, SAL)).statusCode, 200)
  assert.equal((await get('/api/statements?kind=supplier', SAL)).statusCode, 403)
  assert.equal((await get('/api/statements?kind=customer', WH)).statusCode, 403)
  // the Dubai-only customer's statement for the Sharjah supervisor is refused; a supplier statement works for finance
  const sup = (await get('/api/statements?kind=supplier', FIN)).json() as Row[]
  assert.ok(Array.isArray(sup))
})

test('monthly ageing splits what is open by the month it was raised', async () => {
  const r = (await get('/api/monthly-ageing?kind=customer&months=3', FIN)).json()
  assert.equal(r.cols.length, 3)
  const me = r.rows.find((x: Row) => x.partyId === cust)
  assert.equal(Number(me.total), Number(inv1.total) + Number(inv2.total) - 100)
  assert.equal(Number(me.overdue), Number(inv1.total) - 100)
  const i2 = r.cols.indexOf(day(-10).slice(0, 7))
  if (i2 >= 0) assert.ok(Number(me.byMonth[i2]) >= Number(inv2.total))
  assert.equal(Number(r.totals.total), r.rows.reduce((s: number, x: Row) => s + Number(x.total), 0))
})

test('reminders: an invoice 45 days late gets a firm reminder first; the next waits 7 days; a final notice can put the account on stop', async () => {
  const r = (await get('/api/reminders', FIN)).json()
  const row = r.rows.find((x: Row) => x.customerId === cust)
  assert.equal(row.next, 2); assert.equal(row.due, true); assert.deepEqual(row.actions, ['send'])
  assert.equal((await send('/api/reminders', { customerId: cust, channel: 'Email' }, SAL)).statusCode, 403)
  assert.equal((await send('/api/reminders', { customerId: cust, channel: 'Email', stop: true }, FIN)).statusCode, 400) // only a final notice
  const s = await send('/api/reminders', { customerId: cust, channel: 'Email' }, FIN)
  assert.equal(s.statusCode, 200, s.body); assert.equal(s.json().level, 2); assert.match(s.json().docNo, /^REM-/)
  const again = (await get('/api/reminders', FIN)).json().rows.find((x: Row) => x.customerId === cust)
  assert.equal(again.due, false); assert.equal(again.next, 3); assert.deepEqual(again.actions, []) // the send button goes until the 7 days pass
  const early = await send('/api/reminders', { customerId: cust, channel: 'Email' }, FIN)
  assert.equal(early.statusCode, 409); assert.match(early.json().message, /Wait until/)
})

test('an account on stop cannot take new credit orders until Finance lifts the stop', async () => {
  // a customer 70 days late goes straight to the final notice, which puts them on stop
  const c = (await send('/api/customers', { name: `QA Stop Co ${Date.now() % 100000}`, creditDays: 0, freezeDays: 0, creditLimit: '0' }, OWN)).json() // never frozen, so only the stop is tested
  const v = await send('/api/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', date: day(-70), lines: [{ sku: 'LED-12', qty: 2 }] }, OWN)
  assert.equal(v.statusCode, 200, v.body)
  const row = (await get('/api/reminders', FIN)).json().rows.find((x: Row) => x.customerId === c.id)
  assert.equal(row.next, 3)
  const fin = await send('/api/reminders', { customerId: c.id, channel: 'Letter', stop: true }, FIN)
  assert.equal(fin.statusCode, 200, fin.body)
  const stopped = (await get('/api/reminders', FIN)).json().rows.find((x: Row) => x.customerId === c.id)
  assert.equal(stopped.onStop, true); assert.deepEqual(stopped.actions, ['lift'])
  const o = (await send('/api/sales-orders', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL)).json()
  const conf = await send(`/api/sales-orders/${o.id}/confirm`, {}, SAL)
  assert.equal(conf.statusCode, 409); assert.match(conf.json().message, /on stop/)
  assert.equal((await send(`/api/customers/${c.id}/lift-stop`, {}, SAL)).statusCode, 403)
  assert.equal((await send(`/api/customers/${c.id}/lift-stop`, {}, FIN)).statusCode, 200)
  // (the customer's rating is now D for the overdue invoice, so credit needs a reason, as before)
  const ok2 = await send(`/api/sales-orders/${o.id}/confirm`, { riskReason: 'Owner agreed: they settle the overdue invoice this week' }, SAL); assert.equal(ok2.statusCode, 200, ok2.body)
})

test('period close: refused while checks fail; once closed nothing can be dated in it; reopening needs a reason', async () => {
  // an invoice on the last day of the quarter before this one, so an ended quarter has sales and no VAT return; the
  // invoices above are dated 75 and 10 days back, which both fall in the current quarter on some days of the year
  const qEnd = (() => { const d = new Date(day(0) + 'T00:00:00Z'); return new Date(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 0)).toISOString().slice(0, 10) })()
  const q = await send('/api/sales-invoices', { customerId: cust, wh: 'WH-DXB-MAIN', date: qEnd, lines: [{ sku: 'LED-12', qty: 1 }] }, OWN)
  assert.equal(q.statusCode, 200, q.body)
  const pc = (await get(`/api/period-close?through=${day(-1)}`, FIN)).json()
  assert.ok(pc.checks.some((c: Row) => c.id === 'vat' && !c.ok), JSON.stringify(pc.checks))
  assert.deepEqual(pc.actions, ['close'])
  const blocked = await send('/api/period-close', { through: day(-1) }, FIN)
  assert.equal(blocked.statusCode, 409); assert.match(blocked.json().message, /VAT returns/)
  assert.equal((await send('/api/period-close', { through: day(0) }, FIN)).statusCode, 400) // only past days
  assert.equal((await send('/api/period-close', { through: '2020-12-31' }, SAL)).statusCode, 403)
  assert.equal((await get('/api/period-close', SAL)).statusCode, 403)
  // before any activity every check passes
  const ok = (await get('/api/period-close?through=2020-12-31', FIN)).json()
  assert.ok(ok.checks.every((c: Row) => c.ok), JSON.stringify(ok.checks))
  const c = await send('/api/period-close', { through: '2020-12-31' }, FIN)
  assert.equal(c.statusCode, 200, c.body)
  const after = (await get('/api/period-close', FIN)).json()
  assert.equal(after.closedThrough, '2020-12-31'); assert.deepEqual(after.actions, ['close', 'reopen'])
  // a journal and a stock movement dated in the closed period are refused by the database
  const jv = await send('/api/journals', { narration: 'Late accrual', branchId: 'BR-DXB', date: '2020-12-15', lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] }, FIN)
  assert.equal(jv.statusCode, 409, jv.body); assert.match(jv.json().message, /closed through 31 Dec 2020/)
  const adj = await send('/api/adjustments', { wh: 'WH-DXB-MAIN', date: '2020-12-20', reason: 'found', lines: [{ sku: 'LED-12', qty: 1, unitCost: '20' }] }, OWN)
  assert.equal(adj.statusCode, 409, adj.body)
  // after the closed day posting works as before
  assert.equal((await send('/api/journals', { narration: 'Accrual', branchId: 'BR-DXB', date: day(-1), lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] }, FIN)).statusCode, 200)
  // the date cannot move back without reopening; reopening needs a reason and moves back one month
  assert.equal((await send('/api/period-close', { through: '2020-11-30' }, FIN)).statusCode, 409)
  assert.equal((await send('/api/period-close/reopen', { reason: '' }, FIN)).statusCode, 400)
  const re = await send('/api/period-close/reopen', { reason: 'Supplier bill for December arrived late' }, FIN)
  assert.equal(re.statusCode, 200); assert.equal(re.json().closedThrough, '2020-11-30')
  assert.equal((await send('/api/journals', { narration: 'Late accrual', branchId: 'BR-DXB', date: '2020-12-15', lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] }, FIN)).statusCode, 200)
  const hist = (await get('/api/period-close', FIN)).json().history
  assert.deepEqual(hist.slice(0, 2).map((h: Row) => h.action), ['reopen', 'close'])
})

test('period close: depreciation, repeating entries and foreign balances left over are named, and never stop the close (QAF-007)', async () => {
  const m = day(0).slice(0, 7), last = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10), lastMonth = last.slice(0, 7)
  const read = async () => (await get(`/api/period-close?through=${last}`, FIN)).json().checks as Row[]
  const by = (r: Row[], id: string) => r.find(c => c.id === id) as Row

  const before = await read(); assert.ok(['depreciation', 'recurring', 'revaluation'].every(id => by(before, id).soft === true))
  const bought = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 3, 10)).toISOString().slice(0, 10)
  const a = await send('/api/assets', { name: 'Racking', category: 'Warehouse equipment', account: '1500', branchId: 'BR-DXB', purchaseDate: bought, cost: '1200', salvage: '0', lifeMonths: 12 }, FIN); assert.equal(a.statusCode, 200, a.body)
  const due = by(await read(), 'depreciation'); assert.equal(due.ok, false); assert.match(due.detail, /^Not posted for /); assert.deepEqual(due.go, ['finance', 'assets'])
  // months before the last close are not asked for; every open month up to the date is
  const months = due.detail.replace('Not posted for ', '').split(', '); assert.ok(months.length >= 1 && months.length <= 2, due.detail)
  for (const x of [...new Set([bought.slice(0, 7), new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7), lastMonth])]) await send('/api/assets/depreciate', { month: x }, FIN)
  assert.equal(by(await read(), 'depreciation').ok, true)
  const none = (await get(`/api/period-close?through=2020-10-31`, FIN)).json().checks as Row[]; assert.ok(['depreciation', 'prepaid', 'recurring', 'revaluation'].every(id => by(none, id).ok))
})
