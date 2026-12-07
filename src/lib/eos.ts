/* UAE workforce pack: final settlement on leaving, payroll cards for staff without a bank account, and mission
   (project) visas. Rules follow Federal Decree-Law 33 of 2021: gratuity on basic pay (21 days a year for 5 years,
   30 after, none under one year, capped at two years' pay, the same for resignation and termination; forfeited
   on dismissal under Article 44), leave encashed on basic pay, notice of 30 to 90 days or pay in lieu.
   Concepts reused from the White & Bright ERP settlement and WPS work; our own code. */
import type { Data, Employee } from './types'
import { PostingError, nextNo } from './engine'
import { addJournal, ACC } from './accounting'
import { audit } from './approvals'
import { serviceLength } from './hr'
import { endOfService } from './country'
import { addDays, daysBetween, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
const emp = (d: Data, id: string) => d.employees.find(e => e.id === id) ?? fail('Employee not found.')
const fixedPay = (e: Employee) => e.basic + e.housing + e.transport + e.other

/* ---------------- final settlement ---------------- */
export const SEPARATIONS = ['Resignation', 'Termination', 'End of contract', 'Dismissal (Article 44)'] as const
export type Separation = typeof SEPARATIONS[number]
export interface SettlementInput { lastDay: string; reason: Separation; noticeDays: number; noticeServed: number; unpaidDays: number; daysUnpaidThisMonth: number; airTicket: number; otherDeductions: number; note?: string }
export interface SettlementLine { label: string; amount: number; basis: string }
export interface Settlement { id: string; no: string; empId: string; date: string; lastDay: string; reason: Separation; service: string; lines: SettlementLine[]; net: number; journalId: string; paidOn?: string; payJournalId?: string; note?: string }

export function computeSettlement(d: Data, empId: string, p: SettlementInput) {
  const e = emp(d, empId)
  if (p.lastDay < e.joinDate) fail('The last working day is before the joining date.')
  if (p.noticeDays < 30 || p.noticeDays > 90) fail('The notice period is between 30 and 90 days (Article 43).')
  if (p.noticeServed < 0 || p.noticeServed > p.noticeDays) fail('Notice served runs from 0 to the notice period.')
  // service excludes unpaid leave
  const s = serviceLength(e.joinDate, addDays(p.lastDay, -Math.max(0, p.unpaidDays)))
  const daily = e.basic / 30, dailyFull = fixedPay(e) / 30
  const lines: SettlementLine[] = []
  const forfeit = p.reason === 'Dismissal (Article 44)'
  const g = endOfService(e.basic, s.decimal)
  lines.push({ label: 'End-of-service gratuity', amount: forfeit ? 0 : g.amount, basis: forfeit ? 'Forfeited: dismissal under Article 44' : s.decimal < 1 ? 'Under one year of service: none due' : `${s.text} service · ${g.days} days of basic at ${round2(daily).toFixed(2)}` })
  lines.push({ label: 'Salary for days worked', amount: round2(p.daysUnpaidThisMonth * dailyFull), basis: `${p.daysUnpaidThisMonth} days at full pay ${round2(dailyFull).toFixed(2)} a day` })
  lines.push({ label: 'Leave encashment', amount: round2(Math.max(0, e.leaveBalance) * daily), basis: `${e.leaveBalance} days of annual leave on basic pay` })
  const short = p.noticeDays - p.noticeServed
  if (short > 0) {
    // the side that cuts the notice short pays the other the wage for the days not worked
    const employerEnds = p.reason === 'Termination'
    if (employerEnds) lines.push({ label: 'Pay in lieu of notice', amount: round2(short * dailyFull), basis: `${short} of ${p.noticeDays} notice days not worked, at full pay` })
    else if (p.reason === 'Resignation') lines.push({ label: 'Notice shortfall recovered', amount: -round2(short * dailyFull), basis: `${short} of ${p.noticeDays} notice days not served` })
  }
  if (p.airTicket > 0) lines.push({ label: 'Repatriation air ticket', amount: round2(p.airTicket), basis: 'As in the contract' })
  if (e.advance > 0) lines.push({ label: 'Salary advance recovered', amount: -round2(e.advance), basis: 'Outstanding advance' })
  if (p.otherDeductions > 0) lines.push({ label: 'Other deductions', amount: -round2(p.otherDeductions), basis: p.note?.trim() || 'Company property, fines or loans' })
  const net = round2(lines.reduce((t, l) => t + l.amount, 0))
  return { emp: e, service: s, lines, net, gratuity: forfeit ? 0 : g.amount }
}
/** Posts the settlement: gratuity against the provision, the rest through salaries, the employee marked as left. */
export function postSettlement(d: Data, empId: string, p: SettlementInput, by: string): Settlement {
  const e = emp(d, empId)
  if (e.status === 'Left') fail(`${e.name} has already left.`)
  const c = computeSettlement(d, empId, p)
  if (c.net < 0) fail(`Deductions exceed what is due by ${(-c.net).toFixed(2)}. Reduce the deductions or recover the balance separately.`)
  const amt = (label: string) => c.lines.filter(l => l.label === label).reduce((t, l) => t + l.amount, 0)
  const pay = round2(amt('Salary for days worked') + amt('Leave encashment') + amt('Pay in lieu of notice') + amt('Repatriation air ticket') + amt('Notice shortfall recovered') + amt('Other deductions'))
  const adv = -amt('Salary advance recovered')
  const lines = [
    { account: ACC.eosb, debit: c.gratuity, credit: 0 },
    ...(pay >= 0 ? [{ account: ACC.payroll, debit: pay, credit: 0 }] : [{ account: ACC.payroll, debit: 0, credit: -pay }]),
    { account: ACC.advances, debit: 0, credit: adv },
    { account: ACC.salaries, debit: 0, credit: c.net },
  ]
  const j = addJournal(d, { date: p.lastDay > today() ? today() : p.lastDay, memo: `Final settlement: ${e.name} (${p.reason})`, lines, costCentre: e.branchId }, true)
  const s: Settlement = { id: uid('fs'), no: nextNo(d, 'FS'), empId, date: today(), lastDay: p.lastDay, reason: p.reason, service: c.service.text, lines: c.lines, net: c.net, journalId: j.id, ...(p.note ? { note: p.note } : {}) }
  d.settlements = [...(d.settlements ?? []), s]
  e.status = 'Left'; e.advance = 0; e.leaveBalance = 0
  audit(d, by, e.id, s.no, 'Final settlement posted', `${p.reason} · AED ${c.net.toFixed(2)}`)
  return s
}
export function paySettlement(d: Data, id: string, bank: string, by: string) {
  const s = (d.settlements ?? []).find(x => x.id === id) ?? fail('Settlement not found.')
  if (s.paidOn) fail(`${s.no} is already paid.`)
  if (!s.net) fail('Nothing to pay.')
  const j = addJournal(d, { date: today(), memo: `Final settlement paid: ${s.no}`, lines: [{ account: ACC.salaries, debit: s.net, credit: 0 }, { account: bank, debit: 0, credit: s.net }] }, true)
  s.paidOn = today(); s.payJournalId = j.id
  audit(d, by, s.empId, s.no, 'Final settlement paid', s.net.toFixed(2))
}

/* ---------------- payroll cards ---------------- */
/** Prepaid salary cards through a WPS agent (exchange house or bank), for staff without a bank account. Routing codes are demo values. */
export const CARD_PROVIDERS = [
  { id: 'c3', name: 'C3Pay payroll card', agent: 'Exchange house WPS agent', routing: '740100001' },
  { id: 'ratibi', name: 'Ratibi prepaid card', agent: 'Bank WPS agent', routing: '803500001' },
  { id: 'exch', name: 'Exchange house salary card', agent: 'Exchange house WPS agent', routing: '740200002' },
] as const
export type CardProvider = typeof CARD_PROVIDERS[number]['id']
export function issuePayrollCard(d: Data, empId: string, provider: CardProvider, by: string) {
  const e = emp(d, empId)
  const p = CARD_PROVIDERS.find(x => x.id === provider) ?? fail('Choose the card provider.')
  if (e.status === 'Left') fail(`${e.name} has left.`)
  const digits = Array.from({ length: 16 }, (_, i) => (i === 0 ? '5' : String(Math.floor(Math.random() * 10)))).join('')
  e.payMethod = 'card'; e.cardProvider = p.id; e.cardNo = digits
  audit(d, by, e.id, e.no, 'Payroll card issued', `${p.name} ••${digits.slice(-4)}`)
}
export function payToBank(d: Data, empId: string, iban: string, by: string) {
  const e = emp(d, empId)
  const clean = iban.replace(/\s+/g, '').toUpperCase()
  if (!/^AE\d{21}$/.test(clean)) fail('A UAE IBAN is AE followed by 21 digits.')
  e.payMethod = 'bank'; e.iban = clean; e.cardProvider = undefined; e.cardNo = undefined
  audit(d, by, e.id, e.no, 'Salary moved to bank account', `••${clean.slice(-4)}`)
}
/** The account and agent routing code the WPS file uses for this employee. */
export function wpsAccount(e: Employee) {
  if (e.payMethod === 'card' && e.cardNo) { const p = CARD_PROVIDERS.find(x => x.id === e.cardProvider); return { account: e.cardNo, routing: p?.routing ?? e.routingCode, via: p?.name ?? 'Payroll card' } }
  return { account: e.iban, routing: e.routingCode, via: e.bank }
}

/* ---------------- mission visas ---------------- */
export const MISSION_DAYS = 90
/** A mission (temporary work) permit for a project: 90 days, renewable once. */
export function startMission(d: Data, empId: string, p: { projectId: string; start: string }, by: string) {
  const e = emp(d, empId)
  const pr = (d.projects ?? []).find(x => x.id === p.projectId) ?? fail('Choose the project the worker is brought in for.')
  if (pr.status !== 'Open') fail(`${pr.no} is ${pr.status.toLowerCase()}.`)
  e.visaType = 'Mission'; e.missionProjectId = pr.id; e.missionStart = p.start; e.missionRenewed = false
  e.visaExpiry = addDays(p.start, MISSION_DAYS - 1)
  audit(d, by, e.id, e.no, 'Mission visa', `${pr.no} · until ${e.visaExpiry}`)
}
export function renewMission(d: Data, empId: string, by: string) {
  const e = emp(d, empId)
  if (e.visaType !== 'Mission') fail(`${e.name} is not on a mission visa.`)
  if (e.missionRenewed) fail('A mission permit can be renewed only once. Move the worker to an employment visa or end the assignment.')
  e.visaExpiry = addDays(e.visaExpiry, MISSION_DAYS); e.missionRenewed = true
  audit(d, by, e.id, e.no, 'Mission visa renewed', `until ${e.visaExpiry}`)
}
export function missionWorkers(d: Data, on = today()) {
  return d.employees.filter(e => e.visaType === 'Mission' && e.status !== 'Left').map(e => ({ e, project: (d.projects ?? []).find(p => p.id === e.missionProjectId), daysLeft: daysBetween(on, e.visaExpiry) }))
}

/* ---------------- demo data ---------------- */
export function seedWorkforce(d: Data, T: string) {
  d.settlements = []
  for (const e of d.employees) { e.visaType ??= e.nationality === 'Emirati' ? 'National' : 'Employment'; e.payMethod ??= 'bank' }
  // site workers on payroll cards
  const low = d.employees.filter(e => e.status !== 'Left' && e.basic <= 2500).slice(0, 3)
  low.forEach((e, i) => { e.payMethod = 'card'; e.cardProvider = (['c3', 'ratibi', 'c3'] as const)[i]; e.cardNo = `5${String(4021_7788_1234_000 + i * 7919).padStart(15, '0')}` })
  // two mission workers brought in for the fit-out project
  const pr = (d.projects ?? []).find(p => p.status === 'Open' && /fit-out/i.test(p.name)) ?? (d.projects ?? []).find(p => p.status === 'Open')
  if (pr) {
    const mk = (no: number, name: string, nat: string, start: string, basic: number): Employee => ({ ...d.employees[d.employees.length - 1], id: `emp-m${no}`, no: `EMP-M${no}`, name, nationality: nat, department: 'Projects', designation: 'Gypsum installer (mission)', branchId: 'BR-DXB',
      joinDate: start, status: 'Active', email: '', phone: '+971 50 000 00' + no, basic, housing: 0, transport: 0, other: 300, visaExpiry: addDays(start, MISSION_DAYS - 1), eidExpiry: addDays(start, MISSION_DAYS - 1), passportExpiry: '2030-01-01',
      laborCardNo: `9000000000${no}${no}${no}0`.slice(0, 14), bank: '', iban: '', routingCode: '', leaveBalance: 0, advance: 0, visaType: 'Mission', missionProjectId: pr.id, missionStart: start, missionRenewed: false, payMethod: 'card', cardProvider: 'c3', cardNo: `51234567000${no}${no}${no}${no}${no}`.slice(0, 16) })
    d.employees.push(mk(1, 'Bishnu Gurung', 'Nepali', addDays(T, -80), 1800), mk(2, 'Joel Santos', 'Filipino', addDays(T, -20), 1900))
  }
}
