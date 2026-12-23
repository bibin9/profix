import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, invoiceBalance } from '../src/lib/engine'
import { billBalance } from '../src/lib/accounting'
import { salesFacts, targetOf } from '../src/lib/salesperf'
import { salesmenOf } from '../src/lib/trade'
import { addDays, round2, today } from '../src/lib/util'
import { setLang, t } from '../src/lib/i18n'
import type { Data, Invoice, PDC, Payment, PurchaseOrder, Quotation } from '../src/lib/types'
import { receivablesAgeing, inventoryBy, openInvoices, periodRange, type Scope } from '../src/reports/home/data'
import { TAB_WIDGETS, kindDef } from '../src/reports/home/layout'
import { TAB_KPIS } from '../src/reports/home/tabCards'
import { USUAL_DAYS, ageingBills, ageingInvoices, chequesBy, collectedDue, dailyGrid, dayKind, quotesBy, slowStock, supplierTimes, type WorkingDays } from '../src/reports/home/tabFigures'
import { ageingBoth } from '../src/reports/charts/ageing'

/* The Home tabs (dashboard ideas, 23 Dec). Amounts in the made-up books below are worked by hand. */
const T = today()
const scope = (d: Data, o: Partial<Scope> = {}): Scope => ({ idx: buildIndex(d), today: T, branch: 'all', warehouse: 'all', branches: 'all', ...o })
const all = scope(seedData())
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))

test('days: a weekly day off, a holiday for all and one for a branch, and a branch with its own week', () => {
  const w: WorkingDays = { set: true, days: [false, true, true, true, true, true, true], branches: [{ branchId: 'B2', days: [true, true, true, true, true, false, false] }],
    holidays: [{ name: 'National Day', from: '2026-12-02', to: '2026-12-03', branchId: null }, { name: 'Stocktake', from: '2026-12-10', to: '2026-12-10', branchId: 'B2' }] }
  assert.deepEqual(dayKind(w, '2026-12-05', 'B1'), { kind: 'work' }) // Saturday
  assert.equal(dayKind(w, '2026-12-05', 'B2').kind, 'off')
  assert.equal(dayKind(w, '2026-12-06', 'B1').kind, 'off') // Sunday
  assert.deepEqual(dayKind(w, '2026-12-03', 'B1'), { kind: 'holiday', name: 'National Day' })
  assert.equal(dayKind(w, '2026-12-10', 'B2').kind, 'holiday'); assert.equal(dayKind(w, '2026-12-10', 'B1').kind, 'work')
  assert.equal(dayKind(USUAL_DAYS, '2026-12-05').kind, 'off')
})

test('daily grid: the month target is shared over working days; met, near, below, holiday and today; the total is the month’s net sales', () => {
  const d = seedData(), s0 = salesmenOf(d).filter(x => x.active)[0]
  const at = '2026-12-15', inv = d.invoices.find(i => !i.interco && !i.opening)!
  const mk = (n: number, date: string, net: number, salesmanId?: string): Invoice => ({ ...inv, id: `x${n}`, no: `X-${n}`, date, dueDate: date, net, vat: 0, total: net, salesmanId, posShiftId: undefined })
  d.invoices = [mk(1, '2026-12-01', 1000, s0.id), mk(2, '2026-12-04', 950, s0.id), mk(3, '2026-12-07', 400, s0.id), mk(4, '2026-12-07', 100, s0.id), mk(5, '2026-12-02', 300, s0.id), mk(6, '2026-12-15', 200, s0.id), mk(7, '2026-12-08', 70, undefined)]
  // December 2026: 23 weekdays, less two holidays = 21 working days; 21,000 a month is 1,000 a day
  d.salesmanTargets = [{ salesmanId: s0.id, month: '2026-12', amount: 21000 }]
  const w: WorkingDays = { ...USUAL_DAYS, set: true, holidays: [{ name: 'National Day', from: '2026-12-02', to: '2026-12-03', branchId: null }] }
  const g = dailyGrid(scope(d, { today: at }), w, '2026-12', null), r = g.rows.find(x => x.id === s0.id)!, st = (day: number) => r.cells[day - 1].state
  assert.equal(r.workDays, 21); assert.equal(r.doneDays, 9); assert.equal(r.toDate, 9000); assert.equal(r.sold, 2950)
  assert.equal(r.cells[0].target, 1000)
  assert.deepEqual([st(1), st(2), st(4), st(5), st(7), st(8), st(15), st(16)], ['met', 'holiday', 'near', 'off', 'below', 'below', 'open', 'future'])
  assert.equal(r.cells[1].holiday, 'National Day'); assert.equal(r.cells[1].net, 300) // sold on the holiday: shown, and counted
  assert.equal(r.cells[6].net, 500); assert.equal(r.cells[6].invoices.length, 2)
  assert.equal(g.rows.at(-1)!.sold, 70) // the sale with no salesperson has its own row, last
  assert.equal(g.total.sold, 3020)
  assert.equal(g.total.counted, 2950); assert.equal(g.total.pct, 2950 / g.total.toDate) // the sale of someone without a target does not lift the percentage
  assert.equal(g.total.byDay[6], 500)
})

test('daily grid on the sample books equals Sales Performance: every salesperson, their target, and the branch', () => {
  const m = T.slice(0, 7)
  for (const branch of ['all', ...all.idx.data.branches.map(b => b.id)]) {
    const g = dailyGrid({ ...all, branch }, USUAL_DAYS, m, null), f = salesFacts(all.idx, `${m}-01`, `${m}-31`, branch)
    assert.equal(g.total.sold, sum(f.map(x => x.net)), branch)
    for (const r of g.rows.filter(x => x.target)) { assert.equal(r.target, targetOf(all.idx.data, r.id, m)); assert.ok(Math.abs(sum(r.cells.map(c => c.target)) - r.target) < 0.2) }
  }
})

test('collected against due: receipts by date, a cheque when it clears, never a reversed receipt, a bounced cheque or one in hand', () => {
  const d = seedData(), inv = d.invoices.find(i => !i.interco)!, m = T.slice(0, 7), c = inv.customerId, B = d.branches[0].id
  d.invoices = [{ ...inv, id: 'a', no: 'A', date: `${m}-01`, dueDate: `${m}-01`, total: 1000, paid: 400, credits: 100, posShiftId: undefined, branchId: B }, { ...inv, id: 'p', no: 'P', date: `${m}-01`, dueDate: `${m}-01`, total: 77, paid: 77, credits: 0, posShiftId: 'till', branchId: B }]
  const pay = (id: string, amount: number, o: Partial<Payment> = {}): Payment => ({ id, no: id, date: `${m}-01`, kind: 'receipt', partyId: c, bankAccount: '1110', amount, ref: '', allocations: [], branchId: B, ...o })
  d.payments = [pay('r1', 250), pay('r2', 90, { reversed: true }), pay('r3', 60, { kind: 'supplier' })]
  const chq = (id: string, amount: number, status: PDC['status'], o: Partial<PDC> = {}): PDC => ({ id, no: id, direction: 'in', partyId: c, chequeNo: id, bankName: 'X', chequeDate: `${m}-01`, receivedOn: `${m}-01`, amount, bankAccount: '1110', status, allocations: [], history: [], branchId: B, ...o })
  d.pdcs = [chq('c1', 150, 'Cleared', { clearedOn: `${m}-01` }), chq('c2', 30, 'Bounced', { bouncedOn: `${m}-01` }), chq('c3', 40, 'In hand')]
  const s = scope(d), x = collectedDue(s, 6, null).data
  assert.equal(x.length, 6); const last = x[5]
  assert.deepEqual([last.due, last.receipts, last.cheques, last.collected, last.unpaid], [900, 250, 150, 400, 500])
  assert.equal(sum(x.slice(0, 5).map(r => r.due + r.collected)), 0)
  // another branch has none of it; the customer filter applies, a category says it cannot
  assert.equal(collectedDue({ ...s, branch: d.branches[1].id }, 1, null).data[0].collected, 0)
  assert.equal(collectedDue(s, 1, { dim: 'customer', value: 'nobody', label: '', from: '' }).data[0].collected, 0)
  assert.match(collectedDue(s, 1, { dim: 'category', value: 'x', label: '', from: '' }).applied.reason!, /not split by category/)
})

test('cheques: by when their date comes, with the bank, and bounced in the period only', () => {
  const d = seedData(), B = d.branches[0].id, c = d.customers[0].id
  const chq = (id: string, days: number, status: PDC['status'], o: Partial<PDC> = {}): PDC => ({ id, no: id, direction: 'in', partyId: c, chequeNo: id, bankName: 'X', chequeDate: addDays(T, days), receivedOn: T, amount: 10, bankAccount: '1110', status, allocations: [], history: [], branchId: B, ...o })
  d.pdcs = [chq('a', -3, 'In hand'), chq('b', 0, 'In hand'), chq('c', 1, 'In hand'), chq('d', 7, 'Issued', { direction: 'out', partyId: d.suppliers[0].id }), chq('e', 8, 'In hand'), chq('f', 30, 'In hand'), chq('g', 31, 'In hand'), chq('h', -9, 'Deposited'), chq('i', -9, 'Bounced', { bouncedOn: addDays(T, -2) }), chq('j', -99, 'Bounced', { bouncedOn: addDays(T, -90) }), chq('k', -9, 'Cleared'), chq('l', 3, 'Cancelled', { direction: 'out' })]
  const { rows } = chequesBy(scope(d), periodRange('30d', T), null)
  assert.deepEqual(rows.map(r => [r.receivedList.map(x => x.id).join(''), r.issuedList.map(x => x.id).join('')]), [['ab', ''], ['c', 'd'], ['ef', ''], ['g', ''], ['h', ''], ['i', '']])
  assert.equal(sum(chequesBy(scope(d, { branches: [d.branches[1].id] }), periodRange('30d', T), null).rows.map(r => r.received + r.issued)), 0)
})

test('drill-down: the invoices and bills behind each ageing bar add up to the bar', () => {
  const a = receivablesAgeing(all, null), b = ageingBoth(all.idx, T, { branch: 'all', branches: 'all' })
  assert.ok(a.total > 0)
  a.rows.forEach((r, i) => { const xs = ageingInvoices(all, null, i); assert.equal(xs.length, r.count); assert.equal(sum(xs.map(x => x.balance)), r.value) })
  b.rows.forEach((r, i) => { const xs = ageingBills(all, null, i); assert.equal(xs.length, r.bills); assert.equal(sum(xs.map(x => x.balance)), r.payable) })
  const c = openInvoices(all)[0].customerId, sel = { dim: 'customer' as const, value: c, label: '', from: '' }
  assert.equal(sum([0, 1, 2, 3, 4].flatMap(i => ageingInvoices(all, sel, i)).map(x => x.balance)), sum(all.idx.data.invoices.filter(i => i.customerId === c && i.date <= T).map(invoiceBalance)))
  assert.equal(sum([0, 1, 2, 3, 4].flatMap(i => ageingBills(all, null, i)).map(x => x.balance)), sum(all.idx.data.bills.filter(x => x.date <= T).map(billBalance)))
})

test('quotations: drafts are not counted; one past its date is expired; the share that became an order', () => {
  const d = seedData(), q0 = d.quotations[0]
  const q = (id: string, status: Quotation['status'], o: Partial<Quotation> = {}): Quotation => ({ ...q0, id, no: id, date: T, validUntil: addDays(T, 10), status, soId: undefined, lines: [{ sku: q0.lines[0].sku, qty: 2, price: 50 }], ...o })
  d.quotations = [q('a', 'Draft'), q('b', 'Accepted'), q('c', 'Sent'), q('d', 'Sent', { validUntil: addDays(T, -1) }), q('e', 'Declined'), q('f', 'Ready to send'), q('g', 'Accepted', { date: addDays(T, -40) })]
  const r = quotesBy(scope(d), periodRange('30d', T), null)
  assert.deepEqual(r.rows.map(x => x.count), [1, 1, 1, 1, 1]); assert.equal(r.count, 5); assert.equal(r.rate, 0.2); assert.equal(r.rows[0].value, 100)
})

test('slow stock never exceeds the stock value, whose total is the Inventory value; an item just issued is not slow', () => {
  const x = slowStock(all, null)
  assert.ok(Math.abs(x.value - inventoryBy(all, 'warehouse', null).total) < 0.02); assert.ok(x.total <= x.value)
  assert.equal(x.total, sum(x.rows.map(r => r.value)))
  for (const r of x.rows) assert.ok(r.idle == null || r.idle > 90, `${r.sku} ${r.idle}`)
})

test('suppliers: on time only when everything came by the expected date; one still open past its date is late', () => {
  const d = seedData(), p = d.pos[0]
  const o = (id: string, expected: number, status: PurchaseOrder['status'], got: number[], x: Partial<PurchaseOrder> = {}): PurchaseOrder => ({ ...p, id, no: id, supplierId: 'S', expected: addDays(T, expected), status, cancelled: undefined, draft: undefined, receipts: got.map((g, i) => ({ id: `${id}${i}`, no: '', date: addDays(T, g), lines: [] })), ...x })
  d.pos = [o('a', -10, 'Received', [-12, -10]), o('b', -10, 'Received', [-12, -6]), o('c', -3, 'Partially Received', [-4]), o('d', 5, 'Open', []), o('e', 0, 'Open', []), o('i', 0, 'Received', [0]), o('f', -200, 'Received', [-100]), o('g', -5, 'Open', [], { draft: true }), o('h', -5, 'Awaiting approval', [])]
  const r = supplierTimes(scope(d), null)
  assert.equal(r.orders, 4); assert.equal(r.onTime, 2) // due today: counted once received, not judged while the day lasts
  assert.deepEqual(r.rows[0].late.map(x => [x.id, x.days, x.open]), [['b', 4, false], ['c', 3, true]])
})

test('tabs: every widget exists and is allowed its chart; every new word has Arabic', () => {
  for (const ws of Object.values(TAB_WIDGETS)) { assert.equal(new Set(ws.map(x => x.id)).size, ws.length); for (const x of ws) assert.ok(kindDef(x.kind)!.viz.includes(x.viz!)) }
  for (const k of Object.values(TAB_KPIS)) assert.ok(k.length <= 8)
  setLang('ar')
  try { for (const s of ['Sales and profit', 'Collections and cash', 'Stock and operations', 'Daily sales are not split by category.', ...Object.values(TAB_WIDGETS).flat().map(x => kindDef(x.kind)!.title)]) assert.notEqual(t(s), s) } finally { setLang('en') }
})
