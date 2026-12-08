import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { gratuityOf, serviceLength, workingDays } from '../src/routes/hr.js'
import { today } from '../src/stock.js'

/* Functionality list item 7: employees, attendance, leave, payroll with the WPS salary file, gratuity and the final settlement. */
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
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const T = today(), M = T.slice(0, 7)
const n = (v: unknown) => Number(v ?? 0)
const r2 = (v: number) => Math.round(v * 100) / 100
const jSum = async (sourceId: string, code: string) => {
  const ls = (await ok(get(`/api/journals?sourceId=${sourceId}&limit=500`, OWN))) as Row[]
  const mine = ls.filter(l => (l.account ?? l.accountCode) === code)
  return r2(mine.reduce((s, l) => s + n(l.debit) - n(l.credit), 0))
}
/** The first Monday to Friday stretch of this month (so leave counts as working days). */
const weekdays = (count: number) => { const out: string[] = []; for (let d = new Date(`${M}-01T00:00:00Z`); out.length < count; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10)); return out }

const NEW_EMP = { name: 'Fatima Noor', nationality: 'Pakistani', department: 'Finance', designation: 'Accountant', branchId: 'BR-AUH', joinDate: `${M}-01`, basic: '4500', housing: '1500', transport: '500',
  visaExpiry: '2027-10-01', eidNo: '784-1990-7654321-1', eidExpiry: '2027-10-01', passportNo: 'P9911', passportExpiry: '2030-01-01', laborCardNo: '10000000000099', payMethod: 'bank', bankName: 'ADCB', iban: 'AE070030000000123456789', routingCode: '600310101', leaveBalance: 0 }

test('the gratuity rule: nothing under a year; 21 days of basic a year for five years, 30 after; capped at two years of basic', () => {
  assert.equal(gratuityOf('3000', '2026-01-10', '2026-12-31').amount.toFixed(2), '0.00')
  assert.equal(gratuityOf('3000', '2023-01-01', '2026-01-01').amount.toFixed(2), '6300.00') // 3 × 21 × 100
  assert.equal(gratuityOf('18000', '2019-01-01', '2026-01-01').amount.toFixed(2), '99000.00') // (105 + 60) × 600
  assert.equal(gratuityOf('1000', '1990-01-01', '2026-01-01').amount.toFixed(2), '24000.00') // capped
  assert.equal(serviceLength('2024-02-29', '2025-02-28').years, 0)
  assert.equal(workingDays('2026-12-07', '2026-12-13'), 5)
})

let fatima = ''
test('employees: HR adds one with the IBAN and labour card the salary file needs; Finance sees but does not add; Sales and the warehouse are refused', async () => {
  assert.equal((await send('/api/employees', NEW_EMP, FIN)).statusCode, 403) // Finance approves and pays, it does not add people
  assert.equal((await send('/api/employees', NEW_EMP, SAL)).statusCode, 403)
  assert.equal((await get('/api/employees', WH)).statusCode, 403)
  assert.equal((await send('/api/employees', { ...NEW_EMP, iban: 'AE12' }, HR)).statusCode, 400)
  assert.equal((await send('/api/employees', { ...NEW_EMP, laborCardNo: '' }, HR)).statusCode, 400)
  assert.equal((await send('/api/employees', { ...NEW_EMP, basic: '0' }, HR)).statusCode, 400)
  const e = await ok(send('/api/employees', NEW_EMP, HR))
  fatima = e.id; assert.equal(e.empNo, 'EMP-007')
  const list = await ok(get('/api/employees', FIN))
  assert.equal(list.rows.length, 7); assert.equal(list.canCreate, false)
  const sanjay = list.rows.find((r: Row) => r.empNo === 'EMP-004')
  assert.equal(sanjay.docs[0].doc, 'Visa'); assert.ok(sanjay.docs[0].days <= 20) // visa running out
  const d = await ok(get(`/api/employees/${fatima}`, HR))
  assert.equal(d.monthlyPay, '6500.00'); assert.deepEqual(d.actions, ['edit']) // HR cannot pay advances or settle
  assert.deepEqual((await ok(get(`/api/employees/${fatima}`, FIN))).actions, ['advance', 'settle'])
  // a stale edit is refused
  await ok(send(`/api/employees/${fatima}`, { ...NEW_EMP, designation: 'Senior Accountant', version: d.version }, HR, 'PUT'))
  assert.equal((await send(`/api/employees/${fatima}`, { ...NEW_EMP, version: d.version }, HR, 'PUT')).statusCode, 409)
})

test('attendance and leave: HR records absence and overtime; leave is approved by someone else; annual leave cannot exceed the balance; a rejection needs a reason', async () => {
  const days = weekdays(6)
  await ok(send(`/api/attendance/e4/${M}`, { absent: 2, late: 3, otHours: 10 }, HR, 'PUT'))
  assert.equal((await send(`/api/attendance/e4/${M}`, { absent: 1, late: 0, otHours: 0 }, SAL, 'PUT')).statusCode, 403)
  assert.equal((await send(`/api/attendance/e4/${M}`, { absent: 40, late: 0, otHours: 0 }, HR, 'PUT')).statusCode, 400)
  // Joseph (driver) takes two days unpaid; Yousuf asks for more annual leave than he has
  const unpaid = await ok(send('/api/leaves', { empId: 'e5', type: 'Unpaid', from: days[0], to: days[1], note: 'Family matter' }, HR))
  assert.equal(n(unpaid.days), 2); assert.deepEqual(unpaid.actions, ['approve', 'reject'])
  assert.equal((await send('/api/leaves', { empId: 'e5', type: 'Annual', from: days[1], to: days[2] }, HR)).statusCode, 409) // overlaps
  assert.equal((await send('/api/leaves', { empId: 'e3', type: 'Sick', from: days[3], to: days[3] }, HR)).statusCode, 400) // needs the certificate note
  await ok(send(`/api/leaves/${unpaid.id}/approve`, {}, HR))
  const long = await ok(send('/api/leaves', { empId: 'e4', type: 'Annual', from: days[3], to: days[5] }, HR)) // 3 days, he has 10
  const tooLong = await ok(send('/api/leaves', { empId: 'e5', type: 'Annual', from: days[2], to: days[5] }, HR)) // 4 days, he has 6: fine; then more
  await ok(send(`/api/leaves/${tooLong.id}/approve`, {}, HR))
  const nextWeek = weekdays(10).slice(6, 9)
  const over = await ok(send('/api/leaves', { empId: 'e5', type: 'Annual', from: nextWeek[0], to: nextWeek[2] }, HR)) // 3 days
  assert.equal((await send(`/api/leaves/${over.id}/approve`, {}, HR)).statusCode, 409) // only 2 days left
  assert.equal((await send(`/api/leaves/${over.id}/reject`, { note: '' }, HR)).statusCode, 400)
  await ok(send(`/api/leaves/${over.id}/reject`, { note: 'Not enough balance; take it as unpaid' }, HR))
  await ok(send(`/api/leaves/${long.id}/approve`, {}, HR))
  assert.equal(n((await ok(get('/api/employees/e4', HR))).leaveBalance), 7)
  // Mariam (HR) asks for her own leave: she cannot approve it; the Owner can
  const own = await ok(send('/api/leaves', { empId: 'e6', type: 'Sick', from: days[4], to: days[4], note: 'Clinic certificate' }, HR))
  assert.deepEqual(own.actions, [])
  assert.equal((await send(`/api/leaves/${own.id}/approve`, {}, HR)).statusCode, 403)
  await ok(send(`/api/leaves/${own.id}/approve`, {}, OWN))
  const att = await ok(get(`/api/attendance?month=${M}`, HR))
  const j = att.rows.find((r: Row) => r.empId === 'e5'); assert.equal(j.leave, 6)
  assert.equal(att.locked, null); assert.equal(att.canEdit, true)
})

let runId = ''
test('payroll: Finance pays an advance; Aisha\'s commission is approved; HR prepares the month; a change after that needs a recalculation; Finance approves and the books show it by branch', async () => {
  assert.equal((await send('/api/employees/e4/advance', { amount: '1500', bankAccount: '1110' }, HR)).statusCode, 403)
  assert.equal((await send('/api/employees/e4/advance', { amount: '99000', bankAccount: '1110' }, FIN)).statusCode, 400) // more than two months' pay
  const adv = await ok(send('/api/employees/e4/advance', { amount: '1500', bankAccount: '1110', note: 'Family emergency' }, FIN))
  assert.match(adv.docNo, /^ADV-/); assert.equal(adv.advance, '1500.00')
  assert.equal((await ok(get('/api/employees/e4', FIN))).advances[0].docNo, adv.docNo)
  // Aisha sells and is paid; Finance approves her commission for the month
  await ok(send('/api/commission-plans/aisha', { rate: '2' }, FIN, 'PUT'))
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 20 }] }, SAL))
  await ok(send('/api/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] }, FIN))
  const com = await ok(send('/api/commissions/approve', { month: M }, FIN))

  assert.equal((await send('/api/payroll', { month: M }, FIN)).statusCode, 403) // Finance approves, HR prepares
  assert.equal((await send('/api/payroll', { month: '2099-01' }, HR)).statusCode, 400)
  const r = await ok(send('/api/payroll', { month: M }, HR))
  runId = r.id
  assert.match(r.docNo, /^PR-/); assert.equal(r.status, 'Draft'); assert.deepEqual(r.actions, ['recalc', 'discard']) // she prepared it: no approve for her
  assert.equal(r.lines.length, 7)
  assert.equal((await send('/api/payroll', { month: M }, HR)).statusCode, 409)
  const L = (id: string) => r.lines.find((l: Row) => l.empId === id)
  // Sanjay: 2 days absent, 10 hours overtime, AED 1,000 of the advance
  const s = L('e4'); const fixed = 2800 + 1000 + 400
  assert.equal(n(s.overtime), r2(2800 / 30 / 8 * 1.25 * 10)); assert.equal(n(s.absenceDeduction), r2(fixed / 30 * 2)); assert.equal(n(s.advanceDeduction), 1000)
  assert.equal(n(s.net), r2(fixed + n(s.overtime) - n(s.absenceDeduction) - 1000))
  // Joseph: 2 unpaid leave days; Aisha: her commission; Fatima joined on the 1st: a full month
  assert.equal(n(L('e5').unpaidDays), 2); assert.equal(n(L('e2').commission), n(com.total)); assert.equal(n(L(fatima).gross), 6500)
  assert.equal(n(L('e5').gratuityAccrual), 0) // under a year
  // Finance sees approve; a change in attendance afterwards makes the draft stale
  const forFin = await ok(get(`/api/payroll/${runId}`, FIN))
  assert.deepEqual(forFin.actions, ['approve'])
  await ok(send(`/api/attendance/e4/${M}`, { absent: 1, late: 3, otHours: 10 }, HR, 'PUT'))
  const stale = await send(`/api/payroll/${runId}/approve`, {}, FIN)
  assert.equal(stale.statusCode, 409); assert.match(stale.json().message, /Recalculate/)
  const re = await ok(send(`/api/payroll/${runId}/recalc`, {}, HR))
  assert.equal(n(re.lines.find((l: Row) => l.empId === 'e4').unpaidDays), 1)
  assert.equal((await send(`/api/payroll/${runId}/approve`, {}, HR)).statusCode, 403)
  const ap = await ok(send(`/api/payroll/${runId}/approve`, {}, FIN))
  assert.equal(ap.status, 'Approved'); assert.deepEqual(ap.actions, ['pay', 'sif']); assert.equal(ap.journals.length, 1)
  // the books: salaries, commission cleared, advance recovered, gratuity provided, net owed to staff
  const t = ap.totals
  assert.equal(await jSum(runId, '2190'), n(com.total))
  assert.equal(await jSum(runId, '1290'), -1000)
  assert.equal(await jSum(runId, '2400'), -n(t.gratuity)); assert.equal(await jSum(runId, '6410'), n(t.gratuity))
  assert.equal(await jSum(runId, '2300'), -n(t.net))
  assert.equal(await jSum(runId, '6400'), r2(n(t.gross) - n(t.commission)))
  assert.equal(n((await ok(get('/api/employees/e4', FIN))).advance), 500)
  // the month is now locked for attendance and leave
  assert.equal((await send(`/api/attendance/e4/${M}`, { absent: 0, late: 0, otHours: 0 }, HR, 'PUT')).statusCode, 409)
  assert.equal((await send('/api/leaves', { empId: 'e1', type: 'Unpaid', from: weekdays(10)[9], to: weekdays(10)[9] }, HR)).statusCode, 409)
  assert.equal((await ok(get(`/api/attendance?month=${M}`, HR))).canEdit, false)
  // commission paid with this payroll is not paid again
  assert.deepEqual((await ok(get(`/api/commissions?month=${M}`, FIN))).actions, ['plans'])
})

test('payroll: Finance pays by WPS once; the salary file has one record per employee and the control record; HR exports it but cannot pay', async () => {
  assert.equal((await send(`/api/payroll/${runId}/pay`, { bankAccount: '1110' }, HR)).statusCode, 403)
  assert.equal((await send(`/api/payroll/${runId}/pay`, { bankAccount: '4000' }, FIN)).statusCode, 400)
  const paid = await ok(send(`/api/payroll/${runId}/pay`, { bankAccount: '1110' }, FIN))
  assert.equal(paid.status, 'Paid'); assert.deepEqual(paid.actions, ['sif']); assert.equal(paid.journals.length, 2)
  assert.equal(await jSum(runId, '2300'), 0) // all paid out
  assert.equal(await jSum(runId, '1110'), -n(paid.totals.net))
  assert.equal((await send(`/api/payroll/${runId}/pay`, { bankAccount: '1110' }, FIN)).statusCode, 409)
  const sif = await get(`/api/payroll/${runId}/sif`, HR)
  assert.equal(sif.statusCode, 200); assert.match(String(sif.headers['content-disposition']), /\.sif"/)
  const rows = sif.body.trim().split('\n')
  assert.equal(rows.filter(r => r.startsWith('EDR,')).length, 7)
  const scr = rows.at(-1)!.split(',')
  assert.equal(scr[0], 'SCR'); assert.equal(scr[6], '7'); assert.equal(Number(scr[7]), n(paid.totals.net)); assert.equal(scr[9], paid.docNo)
  assert.equal((await get(`/api/payroll/${runId}/sif`, SAL)).statusCode, 403)
})

test('gratuity and final settlement: the report shows each person\'s gratuity; Finance settles Sanjay: gratuity, unused leave, less the advance; he leaves the payroll', async () => {
  const g = await ok(get('/api/gratuity', HR))
  const rashid = g.rows.find((r: Row) => r.empId === 'e1'); assert.ok(n(rashid.amount) >= 99000, rashid.amount)
  assert.equal(n(g.rows.find((r: Row) => r.empId === 'e5').amount), 0)
  assert.equal(g.ledger, null) // HR does not see the ledger
  const gf = await ok(get('/api/gratuity', FIN)); assert.equal(n(gf.ledger), n(gf.accrued))
  assert.deepEqual(gf.rows.find((r: Row) => r.empId === 'e4').actions, ['settle'])
  const quote = await ok(get(`/api/employees/e4/settlement?lastDay=${T}`, FIN))
  assert.equal(n(quote.advance), 500); assert.equal(n(quote.leaveDays), 7); assert.equal(n(quote.leavePay), r2(2800 / 30 * 7))
  assert.equal((await send('/api/employees/e4/settle', { lastDay: T, reason: 'Resignation', bankAccount: '1110' }, HR)).statusCode, 403)
  assert.equal((await send('/api/employees/e4/settle', { lastDay: '2099-01-01', reason: 'Resignation', bankAccount: '1110' }, FIN)).statusCode, 400)
  const fs = await ok(send('/api/employees/e4/settle', { lastDay: T, reason: 'Resignation', bankAccount: '1110' }, FIN))
  assert.match(fs.docNo, /^FS-/); assert.equal(fs.net, quote.net)
  assert.equal(n(fs.net), r2(n(quote.gratuity) + n(quote.leavePay) - 500))
  const e = await ok(get('/api/employees/e4', FIN))
  assert.equal(e.status, 'Left'); assert.deepEqual(e.actions, []); assert.equal(e.settlement.docNo, fs.docNo)
  assert.equal((await send('/api/employees/e4/settle', { lastDay: T, reason: 'Resignation', bankAccount: '1110' }, FIN)).statusCode, 409)
  assert.ok(!(await ok(get('/api/employees', HR))).rows.some((r: Row) => r.id === 'e4'))
  assert.ok((await ok(get('/api/gratuity', FIN))).settled.some((s: Row) => s.docNo === fs.docNo))
})
