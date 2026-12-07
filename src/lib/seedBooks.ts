/* Demo people, payroll and bookkeeping, dated relative to today so the books tie to the trading history. */
import type { Data, Employee } from './types'
import { ACC, addJournal, createBillFromPO, createExpenseBill, journalFor, paySupplier, receiveCustomer, bankLines } from './accounting'
import { approvePayroll, createPayroll, monthEnd, monthOf, payPayroll, prevMonth, requestLeave, decideLeave, setAttendance, workingDays } from './hr'
import { buildIndex } from './engine'
import { addDays, round2 } from './util'

type Rnd = () => number
const E = (no: number, name: string, nationality: string, department: string, designation: string, branchId: string, joinDaysAgo: number, basic: number, housing: number, transport: number, other: number,
  visaIn: number, eidIn: number, passIn: number, bank: string, routing: string, today: string): Employee => ({
  id: `e${no}`, no: `EMP-${String(no).padStart(3, '0')}`, name, nationality, department, designation, branchId, joinDate: addDays(today, -joinDaysAgo), status: 'Active',
  email: `${name.split(' ')[0].toLowerCase()}@marwacoast.example`, phone: `+971 50 555 ${String(1000 + no * 37).slice(-4)}`,
  basic, housing, transport, other, visaExpiry: addDays(today, visaIn), eidExpiry: addDays(today, eidIn), passportExpiry: addDays(today, passIn),
  laborCardNo: `1000${String(48270000 + no * 7919).padStart(10, '0')}`, bank, routingCode: routing,
  iban: `AE${String(10 + no).slice(-2)}0${routing.slice(0, 2)}000${String(1012345678 + no * 1103).slice(0, 10)}`.padEnd(23, '0').slice(0, 23), leaveBalance: 30, advance: 0,
})

export function seedPeopleAndBooks(d: Data, T: string, rnd: Rnd) {
  // ---------- employees ----------
  d.employees = [
    E(1, 'Layla Haddad', 'Lebanon', 'Management', 'General Manager', 'BR-DXB', 2900, 16000, 6000, 1200, 800, 210, 210, 1600, 'Emirates NBD', '302620122', T),
    E(2, 'Arjun Menon', 'India', 'Finance', 'Finance Manager', 'BR-DXB', 1850, 9500, 4000, 1000, 500, 38, 38, 900, 'Emirates NBD', '302620122', T),
    E(3, 'Yousuf Rahman', 'Bangladesh', 'Warehouse', 'Warehouse Supervisor', 'BR-SHJ', 1400, 5200, 2000, 800, 0, 120, 120, 700, 'Mashreq', '203320101', T),
    E(4, 'Aisha Karim', 'Pakistan', 'Sales', 'Sales Executive', 'BR-DXB', 760, 6000, 2500, 1000, 500, 300, 300, 1200, 'ADCB', '600310101', T),
    E(5, 'Mariam Saeed', 'UAE', 'HR & Admin', 'HR & Payroll Officer', 'BR-DXB', 620, 7000, 3000, 1000, 0, 0 + 3650, 640, 2000, 'Emirates NBD', '302620122', T),
    E(6, 'Rohan Pillai', 'India', 'Sales', 'Key Account Manager', 'BR-DXB', 1100, 7500, 3000, 1000, 800, 19, 19, 1100, 'FAB', '703520101', T),
    E(7, 'Fatima Al Hammadi', 'UAE', 'Sales', 'Sales Executive', 'BR-AUH', 480, 6000, 2500, 1000, 0, 3650, 52, 1500, 'FAB', '703520101', T),
    E(8, 'Joseph Mwangi', 'Kenya', 'Warehouse', 'Storekeeper', 'BR-DXB', 1650, 3200, 1200, 400, 0, 75, 75, 400, 'Emirates NBD', '302620122', T),
    E(9, 'Imran Qureshi', 'Pakistan', 'Logistics', 'Delivery Driver', 'BR-DXB', 2300, 2400, 1000, 0, 300, 9, 9, 650, 'Mashreq', '203320101', T),
    E(10, 'Ramesh Thapa', 'Nepal', 'Warehouse', 'Warehouse Assistant', 'BR-SHJ', 330, 1900, 800, 300, 0, 400, 400, 1300, 'Mashreq', '203320101', T),
    E(11, 'Noor Hussain', 'Jordan', 'Finance', 'Accountant', 'BR-DXB', 950, 5500, 2200, 700, 0, 160, -6, 980, 'ADCB', '600310101', T),
    E(12, 'Samuel Okafor', 'Nigeria', 'Logistics', 'Delivery Driver', 'BR-AUH', 1250, 2400, 1000, 0, 300, 230, 230, 45, 'FAB', '703520101', T),
    E(13, 'Maria Santos', 'Philippines', 'HR & Admin', 'Receptionist & Admin', 'BR-DXB', 210, 3000, 1200, 400, 0, 520, 520, 1700, 'Emirates NBD', '302620122', T),
    E(14, 'Khalid Rahimi', 'Afghanistan', 'Warehouse', 'Forklift Operator', 'BR-AUH', 50, 2200, 900, 300, 0, 680, 680, 1400, 'ADCB', '600310101', T),
  ]
  d.employees[8].advance = 2000
  d.employees[12].advance = 600
  d.counters.EMP = d.employees.length

  // ---------- leave ----------
  const lv = (emp: string, type: 'Annual' | 'Sick' | 'Unpaid', from: number, to: number, status: 'Approved' | 'Requested' | 'Rejected', note: string) => {
    let f = addDays(T, from), t = addDays(T, to)
    while (workingDays(f, t) === 0) { f = addDays(f, 1); t = addDays(t, 1) }
    const l = requestLeave(d, { empId: emp, type, from: f, to: t, note, date: addDays(T, Math.min(from - 10, -1)) })
    if (status !== 'Requested') decideLeave(d, l.id, status === 'Approved')
  }
  lv('e8', 'Annual', -70, -57, 'Approved', 'Home leave')
  lv('e3', 'Sick', -33, -32, 'Approved', 'Medical certificate attached')
  lv('e12', 'Unpaid', -40, -38, 'Approved', 'Family matter')
  lv('e4', 'Annual', -2, 4, 'Approved', 'Family visit')
  lv('e6', 'Annual', 12, 21, 'Requested', 'Wedding in Kochi')
  lv('e10', 'Sick', 0, 0, 'Requested', 'Clinic visit')
  lv('e9', 'Annual', 30, 44, 'Requested', 'Annual leave')
  lv('e13', 'Annual', -20, -19, 'Rejected', 'Month-end close week')

  // ---------- attendance (four months) and payroll runs (previous three months paid) ----------
  const cur = monthOf(T)
  const months = [prevMonth(prevMonth(prevMonth(cur))), prevMonth(prevMonth(cur)), prevMonth(cur), cur]
  for (const m of months) for (const e of d.employees) {
    if (e.joinDate > monthEnd(m)) continue
    const r = rnd()
    setAttendance(d, e.id, m, { absent: r < 0.08 ? 1 : 0, late: Math.floor(rnd() * 3), otHours: ['Warehouse', 'Logistics'].includes(e.department) ? Math.round(rnd() * 14) : 0 })
  }
  for (const m of months.slice(0, 3)) {
    const run = createPayroll(d, m, addDays(monthEnd(m), -3))
    approvePayroll(d, run.id, addDays(monthEnd(m), -2))
    payPayroll(d, run.id, ACC.bank, addDays(monthEnd(m), -1))
  }

  // ---------- capital, fixed assets and running costs ----------
  const D0 = d.openings[0]?.date ?? addDays(T, -120)
  addJournal(d, { date: addDays(D0, -1), memo: 'Share capital paid in', lines: [{ account: ACC.bank, debit: 1200000, credit: 0 }, { account: ACC.capital, debit: 0, credit: 1200000 }] }, true)
  addJournal(d, { date: D0, memo: 'Petty cash float', lines: [{ account: ACC.cash, debit: 5000, credit: 0 }, { account: ACC.bank, debit: 0, credit: 5000 }] }, true)
  addJournal(d, { date: addDays(D0, 2), memo: 'Racking, forklift and office furniture', lines: [{ account: '1500', debit: 68000, credit: 0 }, { account: ACC.bank, debit: 0, credit: 68000 }] }, true)
  addJournal(d, { date: addDays(D0, 5), memo: 'Two delivery vans (cash purchase)', lines: [{ account: '1510', debit: 96000, credit: 0 }, { account: ACC.bank, debit: 0, credit: 96000 }] }, true)
  for (const m of months) {
    const first = `${m}-01`; if (first > T) continue
    if (first >= D0) addJournal(d, { date: first, memo: `Warehouse and showroom rent ${m}`, lines: [{ account: '6100', debit: 18500, credit: 0 }, { account: ACC.bank, debit: 0, credit: 18500 }] }, true)
    const mid = `${m}-15`; if (mid <= T && mid >= D0) addJournal(d, { date: mid, memo: `Bank charges ${m}`, lines: [{ account: '6600', debit: 185, credit: 0 }, { account: ACC.bank, debit: 0, credit: 185 }] }, true)
    const pc = `${m}-10`; if (pc <= T && pc >= D0) addJournal(d, { date: pc, memo: `Petty cash: tea, stationery, parking ${m}`, lines: [{ account: '6700', debit: 640, credit: 0 }, { account: ACC.cash, debit: 0, credit: 640 }] }, true)
  }
  addJournal(d, { date: addDays(T, -25), memo: 'Visa renewals and labour card fees', lines: [{ account: '6500', debit: 7350, credit: 0 }, { account: ACC.bank, debit: 0, credit: 7350 }] }, true)
  addJournal(d, { date: addDays(T, -9), memo: 'Salary advance: Imran Qureshi', lines: [{ account: ACC.advances, debit: 2000, credit: 0 }, { account: ACC.bank, debit: 0, credit: 2000 }] }, true)

  // ---------- purchase bills and supplier payments ----------
  for (const po of d.pos) {
    for (const r of po.receipts) {
      if (r.date > addDays(T, -8)) continue // recent receipts stay unbilled (goods received not invoiced)
      createBillFromPO(d, po.id, { supplierRef: `INV-${po.supplierId.toUpperCase()}-${r.no.replace(/\D/g, '')}`, date: addDays(r.date, 1), receiptIds: [r.id] })
    }
  }
  const util = d.suppliers.find(s => s.id === 's4') ? 's4' : d.suppliers[0].id
  for (const m of months) {
    const dt = `${m}-05`; if (dt > T || dt < D0) continue
    createExpenseBill(d, { supplierId: util, supplierRef: `FRT-${m}`, account: '6200', net: round2(5200 + rnd() * 1600), date: dt, memo: `Courier and freight ${m}` })
  }
  for (const b of [...d.bills].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    if (b.dueDate > addDays(T, -2)) continue
    const r = rnd()
    if (b.dueDate > addDays(T, -20) && r < 0.35) continue // a few recent ones are overdue
    paySupplier(d, { supplierId: b.supplierId, amount: b.total, bankAccount: ACC.bank, date: b.dueDate, billIds: [b.id], ref: b.supplierRef })
  }

  // ---------- customer receipts: rebuild the seeded paid amounts as real receipts ----------
  for (const inv of [...d.invoices].sort((a, b) => a.date.localeCompare(b.date))) {
    const paid = inv.paid; if (!(paid > 0)) continue
    inv.paid = 0
    const terms = Math.max(5, Math.round((new Date(inv.dueDate).getTime() - new Date(inv.date).getTime()) / 86400000))
    let date = addDays(inv.date, Math.round(terms * (0.5 + rnd() * 0.6)))
    if (date > addDays(T, -1)) date = addDays(T, -1)
    if (date < inv.date) date = inv.date
    receiveCustomer(d, inv.id, paid, inv.total < 4000 && rnd() < 0.25 ? ACC.cash : ACC.bank, date)
  }

  seedBankStatement(d, T)
}

/** Bank statement for reconciliation: cleared up to 6 days ago; the statement runs to yesterday. Run again after later demo data posts to the bank. */
export function seedBankStatement(d: Data, T: string) {
  const idx = buildIndex(d)
  const lines = bankLines(journalFor(idx), ACC.bank)
  const cleared = lines.filter(l => l.date <= addDays(T, -6)).map(l => l.key)
  const stmt = round2(lines.filter(l => l.date <= addDays(T, -1)).reduce((s, l) => s + l.debit - l.credit, 0))
  d.bankRecs = { [ACC.bank]: { statementDate: addDays(T, -1), statementBalance: stmt, cleared } }
}
