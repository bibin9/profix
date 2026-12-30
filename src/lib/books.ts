/* Finance features in the spirit of Zoho Books (ideas only, the code is our own):
   - Recurring transactions: an invoice, bill or journal that repeats on a schedule (rent, AMC contracts, subscriptions,
     monthly accruals). Each profile creates its documents when they fall due; nothing is created twice for one date.
   - Customer advances (retainers): money received before the invoice. It sits as a liability (2170 Advances from
     Customers) and is applied to the customer's invoices later, or refunded.
   - Bank rules: words in a bank statement narrative decide the account a line is booked to (DEWA bill to Utilities,
     fuel card to Freight), so recurring bank lines are booked in one click. */
import type { Data, Invoice } from './types'
import { PostingError, nextNo, assertVatOpen, invoiceBalance } from './engine'
import { audit } from './approvals'
import { serviceInvoice } from './projects'
import { createExpenseBill, addJournal } from './accounting'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
export const RETAINER_ACC = '2170'

/* ================= recurring transactions ================= */
export const FREQUENCIES = ['Weekly', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly'] as const
export type Frequency = typeof FREQUENCIES[number]
export type RecurKind = 'invoice' | 'bill' | 'journal'
export type RecurStatus = 'Active' | 'Paused' | 'Ended'
export interface RecurLine { description: string; qty: number; price: number
  /** on the server: the item or service the line is billed as */
  sku?: string }
export interface RecurringProfile {
  id: string; no: string; name: string; kind: RecurKind; frequency: Frequency
  start: string; end?: string; nextRun: string; status: RecurStatus; branchId: string
  /** Invoice: the customer and the lines billed each time. */
  customerId?: string; lines?: RecurLine[]
  /** Server: dates made as a draft that waits for approval before it is posted. */
  waiting?: { date: string; draftId: string; draftNo: string }[]
  /** Bill: the supplier, the expense account and the amount before VAT. The supplier reference gets the period added. */
  supplierId?: string; account?: string; net?: number; supplierRef?: string
  /** Journal: balanced lines posted each time. */
  journal?: { account: string; debit: number; credit: number; partyId?: string; taxCode?: string; narration?: string; costCentre?: string }[]
  /** Journal: its amounts are in this currency; each run takes the rate of its day (this rate when none is set). */
  fx?: { currency: string; rate: number }
  memo: string; by: string; created: { date: string; docId: string; docNo: string; total: number }[]
}
export const recurring = (d: Data) => d.recurring ?? []
const addMonths = (iso: string, n: number) => {
  const [y, m, dd] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`
}
/** The date after this one on the schedule. Month ends stay sensible: 31 Jan monthly gives 28 Feb, then 28 Mar. */
export function nextDate(iso: string, f: Frequency) {
  return f === 'Weekly' ? addDays(iso, 7) : addMonths(iso, f === 'Monthly' ? 1 : f === 'Quarterly' ? 3 : f === 'Half-yearly' ? 6 : 12)
}
/** client notes 17 Dec (6.5): the whole schedule from the first date to the end date (12 monthly dates for a year), each
 *  date marked: made (its document exists), skipped (passed over with Skip), due (today or earlier, not made yet) or
 *  upcoming. A profile without an end date shows its next `open` dates after the ones already made. `cap` keeps a weekly
 *  profile over many years readable; `more` says how many dates are left beyond it. */
export type SchedState = 'made' | 'waiting' | 'skipped' | 'due' | 'upcoming' | 'stopped'
export function schedule(p: Pick<RecurringProfile, 'start' | 'nextRun' | 'frequency' | 'end' | 'status' | 'created' | 'waiting'>, on: string, o: { open?: number; cap?: number } = {}) {
  const open = o.open ?? 12, cap = o.cap ?? 120
  const made = new Map(p.created.map(c => [c.date, c]))
  const waits = new Map((p.waiting ?? []).map(w => [w.date, w]))
  const rows: { date: string; state: SchedState; docNo?: string; docId?: string }[] = []
  let more = 0, ahead = 0
  for (let x = p.start, n = 0; (!p.end || x <= p.end) && n < 2000; x = nextDate(x, p.frequency), n++) {
    const m = made.get(x), w = waits.get(x)
    const state: SchedState = m ? 'made' : w ? 'waiting' : x < p.nextRun ? 'skipped' : p.status === 'Ended' ? 'stopped' : x <= on ? 'due' : 'upcoming'
    if (!m && !w && x >= p.nextRun && !p.end && ++ahead > open) break
    if (rows.length >= cap) { more++; continue }
    rows.push({ date: x, state, ...(m ? { docNo: m.docNo, docId: m.docId } : w ? { docNo: w.draftNo } : {}) })
  }
  return { rows, more, endless: !p.end }
}
/** The next few dates the profile will run on, for the preview. */
export function upcoming(p: Pick<RecurringProfile, 'nextRun' | 'frequency' | 'end' | 'status'>, n = 4) {
  if (p.status === 'Ended') return []
  const out: string[] = []
  for (let x = p.nextRun; out.length < n && (!p.end || x <= p.end); x = nextDate(x, p.frequency)) out.push(x)
  return out
}
/** rate: the VAT fraction of a tax code (0.05 for SR); a journal line with a tax code adds its VAT (client notes 17 Dec). */
export const recurAmount = (d: Data, p: RecurringProfile, rate?: (code: string) => number) => {
  if (p.kind === 'invoice') { const net = round2((p.lines ?? []).reduce((s, l) => s + l.qty * l.price, 0)); const zero = d.customers.find(c => c.id === p.customerId)?.vatTreatment === 'zero'; return round2(net * (zero ? 1 : 1.05)) }
  if (p.kind === 'bill') { const rcm = d.suppliers.find(s => s.id === p.supplierId)?.vatTreatment === 'overseas'; return round2((p.net ?? 0) * (rcm ? 1 : 1.05)) }
  return round2((p.fx?.rate ?? 1) * (p.journal ?? []).reduce((s, l) => s + l.debit + (l.taxCode && rate && l.debit > 0 ? round2(l.debit * rate(l.taxCode)) : 0), 0))
}
export const recurParty = (d: Data, p: RecurringProfile) =>
  p.kind === 'invoice' ? d.customers.find(c => c.id === p.customerId)?.name ?? '' : p.kind === 'bill' ? d.suppliers.find(s => s.id === p.supplierId)?.name ?? '' : 'Journal'
export const isDue = (p: RecurringProfile, on = today()) => p.status === 'Active' && p.nextRun <= on && (!p.end || p.nextRun <= p.end)

export interface RecurInput {
  id?: string; name: string; kind: RecurKind; frequency: Frequency; start: string; end?: string; branchId?: string; memo?: string
  customerId?: string; lines?: RecurLine[]; supplierId?: string; account?: string; net?: number; supplierRef?: string
  journal?: { account: string; debit: number; credit: number; partyId?: string; taxCode?: string; narration?: string; costCentre?: string }[]
  /** Journal: its amounts are in this currency; each run takes the rate of its day (this rate when none is set). */
  fx?: { currency: string; rate: number }
}
function check(d: Data, p: RecurInput) {
  if (!p.name.trim()) fail('Give the profile a name, for example "Warehouse rent" or "AMC: Corniche Facilities".')
  if (!FREQUENCIES.includes(p.frequency)) fail('Choose how often it repeats.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.start)) fail('Choose the first date.')
  if (p.end && p.end < p.start) fail('The end date is before the first date.')
  if (!p.id && d.company.lockDate && p.start <= d.company.lockDate) fail(`The books are closed through ${d.company.lockDate}. Choose a first date after that.`)
  if (p.kind === 'invoice') {
    if (!d.customers.some(c => c.id === p.customerId)) fail('Choose the customer.')
    const ls = (p.lines ?? []).filter(l => l.description.trim() || l.price)
    if (!ls.length) fail('Add at least one line to bill.')
    for (const l of ls) { if (!l.description.trim()) fail('Each line needs a description.'); if (!(l.qty > 0) || !(l.price > 0)) fail(`"${l.description}": enter a quantity and a price above zero.`) }
  } else if (p.kind === 'bill') {
    if (!d.suppliers.some(s => s.id === p.supplierId)) fail('Choose the supplier.')
    if (!d.accounts.some(a => a.code === p.account && a.type !== 'Income')) fail('Choose the expense account.')
    if (!((p.net ?? 0) > 0)) fail('Enter the amount before VAT.')
  } else {
    const ls = (p.journal ?? []).filter(l => l.account && (l.debit || l.credit))
    if (ls.length < 2) fail('A journal needs at least two lines.')
    for (const l of ls) if (!d.accounts.some(a => a.code === l.account)) fail(`Unknown account ${l.account}.`)
    const dr = round2(ls.reduce((s, l) => s + (l.debit || 0), 0)), cr = round2(ls.reduce((s, l) => s + (l.credit || 0), 0))
    if (Math.abs(dr - cr) > 0.001) fail(`Debits (${dr.toFixed(2)}) and credits (${cr.toFixed(2)}) must be equal.`)
  }
}
export function saveRecurring(d: Data, p: RecurInput, by: string): RecurringProfile {
  check(d, p)
  const body = {
    name: p.name.trim(), kind: p.kind, frequency: p.frequency, start: p.start, end: p.end || undefined, branchId: p.branchId ?? 'BR-DXB', memo: (p.memo ?? '').trim(),
    customerId: p.kind === 'invoice' ? p.customerId : undefined, lines: p.kind === 'invoice' ? (p.lines ?? []).filter(l => l.description.trim()).map(l => ({ description: l.description.trim(), qty: l.qty, price: round2(l.price) })) : undefined,
    supplierId: p.kind === 'bill' ? p.supplierId : undefined, account: p.kind === 'bill' ? p.account : undefined, net: p.kind === 'bill' ? round2(p.net ?? 0) : undefined, supplierRef: p.kind === 'bill' ? (p.supplierRef ?? '').trim() : undefined,
    journal: p.kind === 'journal' ? (p.journal ?? []).filter(l => l.account && (l.debit || l.credit)).map(l => ({ account: l.account, debit: round2(l.debit || 0), credit: round2(l.credit || 0) })) : undefined,
  }
  if (p.id) {
    const x = recurring(d).find(r => r.id === p.id) ?? fail('Profile not found.')
    if (x.kind !== p.kind) fail('The type cannot change after the profile is saved. Make a new profile instead.')
    const startMoved = x.start !== p.start && !x.created.length
    Object.assign(x, body)
    if (startMoved) x.nextRun = p.start
    if (x.status === 'Ended' && (!x.end || x.nextRun <= x.end)) x.status = 'Active'
    audit(d, by, x.id, x.no, 'Recurring profile changed', `${x.name}: ${x.frequency}, next ${x.nextRun}`)
    return x
  }
  const r: RecurringProfile = { id: uid('rec'), no: nextNo(d, 'RP'), ...body, nextRun: p.start, status: 'Active', by, created: [] }
  ;(d.recurring ??= []).push(r)
  audit(d, by, r.id, r.no, 'Recurring profile created', `${r.name}: ${r.frequency} from ${r.start}${r.end ? ` to ${r.end}` : ''}`)
  return r
}
export function setRecurStatus(d: Data, id: string, status: 'Active' | 'Paused' | 'Ended', by: string) {
  const r = recurring(d).find(x => x.id === id) ?? fail('Profile not found.')
  if (r.status === status) fail(`${r.no} is already ${status.toLowerCase()}.`)
  if (r.status === 'Ended' && status === 'Active' && r.end && r.nextRun > r.end) fail('The end date has passed. Change the end date first.')
  r.status = status
  audit(d, by, r.id, r.no, status === 'Active' ? 'Recurring profile resumed' : status === 'Paused' ? 'Recurring profile paused' : 'Recurring profile stopped', r.name)
}
/** Skip the next date without creating anything (a month the office was closed, a free month agreed with the customer). */
export function skipNext(d: Data, id: string, by: string) {
  const r = recurring(d).find(x => x.id === id) ?? fail('Profile not found.')
  if (r.status === 'Ended') fail(`${r.no} has ended.`)
  const was = r.nextRun
  r.nextRun = nextDate(r.nextRun, r.frequency)
  if (r.end && r.nextRun > r.end) r.status = 'Ended'
  audit(d, by, r.id, r.no, 'Recurring date skipped', `${was} skipped; next ${r.nextRun}`)
}
/** Create the document for one date of the profile. */
function createFor(d: Data, r: RecurringProfile, date: string) {
  const period = date.slice(0, 7)
  if (r.kind === 'invoice') {
    const inv: Invoice = serviceInvoice(d, { customerId: r.customerId!, branchId: r.branchId, date, lines: (r.lines ?? []).map(l => ({ ...l, description: `${l.description} (${period})` })) })
    inv.recurringId = r.id
    return { docId: inv.id, docNo: inv.no, total: inv.total }
  }
  if (r.kind === 'bill') {
    const ref = `${r.supplierRef || r.no}/${period}${r.frequency === 'Weekly' ? `-${date.slice(8)}` : ''}`
    const b = createExpenseBill(d, { supplierId: r.supplierId!, supplierRef: ref, account: r.account!, net: r.net!, date, memo: `${r.name} (${period})`, branchId: r.branchId })
    b.recurringId = r.id
    return { docId: b.id, docNo: b.no, total: b.total }
  }
  const j = addJournal(d, { date, memo: `${r.memo || r.name} (${period})`, lines: r.journal ?? [] })
  return { docId: j.id, docNo: j.no, total: round2((r.journal ?? []).reduce((s, l) => s + l.debit, 0)) }
}
/** Create everything due up to a date, oldest first. Returns what was created. */
export function runDue(d: Data, by: string, on = today(), only?: string) {
  const made: { profile: string; docNo: string; date: string }[] = []
  for (const r of recurring(d).filter(x => !only || x.id === only)) {
    let guard = 0
    while (isDue(r, on) && guard++ < 60) {
      if (r.created.some(c => c.date === r.nextRun)) fail(`${r.no} already created a document for ${r.nextRun}.`)
      assertVatOpen(d, r.nextRun, `${r.no} for ${r.nextRun}`)
      const doc = createFor(d, r, r.nextRun)
      r.created.push({ date: r.nextRun, ...doc })
      made.push({ profile: r.no, docNo: doc.docNo, date: r.nextRun })
      audit(d, by, r.id, r.no, 'Recurring document created', `${doc.docNo} for ${r.nextRun}`)
      r.nextRun = nextDate(r.nextRun, r.frequency)
      if (r.end && r.nextRun > r.end) r.status = 'Ended'
    }
  }
  if (!made.length) fail(only ? 'Nothing is due on this profile yet.' : 'Nothing is due today.')
  return made
}
/** Create the next one now, before its date (a customer asks for next month's invoice early). */
export function runNow(d: Data, id: string, by: string, on = today()) {
  const r = recurring(d).find(x => x.id === id) ?? fail('Profile not found.')
  if (r.status !== 'Active') fail(`${r.no} is ${r.status.toLowerCase()}. Resume it first.`)
  const date = r.nextRun > on ? on : r.nextRun
  assertVatOpen(d, date, `${r.no}`)
  const doc = createFor(d, r, date)
  r.created.push({ date, ...doc })
  audit(d, by, r.id, r.no, 'Recurring document created early', `${doc.docNo} on ${date} for the ${r.nextRun} run`)
  r.nextRun = nextDate(r.nextRun, r.frequency)
  if (r.end && r.nextRun > r.end) r.status = 'Ended'
  return doc
}

/* ================= customer advances (retainers) ================= */
export interface CustomerAdvance {
  id: string; no: string; date: string; customerId: string; amount: number; bankAccount: string; ref: string; note: string; by: string
  soId?: string; projectId?: string
  /** Client feedback 16 Dec: the VAT inside a deposit received with VAT (server); none when received without. */
  vat?: number
  applied: { id: string; invoiceId: string; date: string; amount: number }[]
  /** Client list 23 Dec: every use in order, with what was taken back (server). */
  uses?: import('./deposits').DepositUse[]
  refunds: { id: string; date: string; amount: number; bankAccount: string; reason: string }[]
}
export const retainers = (d: Data) => d.customerAdvances ?? []
export const retApplied = (a: CustomerAdvance) => round2(a.applied.reduce((s, x) => s + x.amount, 0))
export const retRefunded = (a: CustomerAdvance) => round2(a.refunds.reduce((s, x) => s + x.amount, 0))
export const retLeft = (a: CustomerAdvance) => round2(a.amount - retApplied(a) - retRefunded(a))
export const advanceFor = (d: Data, customerId: string) => round2(retainers(d).filter(a => a.customerId === customerId).reduce((s, a) => s + retLeft(a), 0))

export function receiveAdvance(d: Data, p: { customerId: string; amount: number; bankAccount: string; ref?: string; note?: string; soId?: string; date?: string }, by: string): CustomerAdvance {
  const c = d.customers.find(x => x.id === p.customerId) ?? fail('Choose the customer.')
  if (!(p.amount > 0)) fail('Enter the amount received.')
  if (!d.accounts.some(a => a.code === p.bankAccount && a.bank)) fail('Choose the bank or cash account it came into.')
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The advance')
  if (p.soId) { const so = d.salesOrders.find(s => s.id === p.soId) ?? fail('Sales order not found.'); if (so.customerId !== c.id) fail(`${so.no} is for another customer.`) }
  const a: CustomerAdvance = { id: uid('cadv'), no: nextNo(d, 'CA'), date, customerId: c.id, amount: round2(p.amount), bankAccount: p.bankAccount, ref: (p.ref ?? '').trim(), note: (p.note ?? '').trim(), by, soId: p.soId || undefined, applied: [], refunds: [] }
  ;(d.customerAdvances ??= []).push(a)
  audit(d, by, a.id, a.no, 'Customer advance received', `${c.name}: AED ${a.amount.toFixed(2)}`)
  return a
}
/** Open invoices of the customer an advance can pay. */
export const invoicesForAdvance = (d: Data, a: CustomerAdvance) =>
  d.invoices.filter(i => i.customerId === a.customerId && invoiceBalance(i) > 0 && !i.fx).sort((x, y) => x.date.localeCompare(y.date))
/** Set part of the advance against an invoice: Dr Advances from Customers, Cr Accounts Receivable. */
export function applyAdvance(d: Data, advId: string, invoiceId: string, amount: number | undefined, by: string, on = today()) {
  const a = retainers(d).find(x => x.id === advId) ?? fail('Advance not found.')
  const inv = d.invoices.find(x => x.id === invoiceId) ?? fail('Invoice not found.')
  if (inv.customerId !== a.customerId) fail(`${inv.no} is for another customer.`)
  if (inv.fx) fail(`${inv.no} is in ${inv.fx.currency}. Apply advances to AED invoices only in this demo.`)
  const amt = round2(amount ?? Math.min(retLeft(a), invoiceBalance(inv)))
  if (!(amt > 0)) fail('Nothing to apply.')
  if (amt > retLeft(a) + 0.001) fail(`Only AED ${retLeft(a).toFixed(2)} of ${a.no} is left.`)
  if (amt > invoiceBalance(inv) + 0.001) fail(`${inv.no} has only AED ${invoiceBalance(inv).toFixed(2)} left to pay.`)
  const date = on < inv.date ? inv.date : on
  assertVatOpen(d, date, 'Applying the advance')
  a.applied.push({ id: uid('capp'), invoiceId: inv.id, date, amount: amt })
  inv.paid = round2(inv.paid + amt); inv.advanceApplied = round2((inv.advanceApplied ?? 0) + amt)
  audit(d, by, inv.id, inv.no, 'Advance applied', `${a.no}: AED ${amt.toFixed(2)}`)
  return amt
}
/** Give unused advance back: Dr Advances from Customers, Cr bank. */
export function refundAdvance(d: Data, advId: string, p: { amount: number; bankAccount: string; reason: string; date?: string }, by: string) {
  const a = retainers(d).find(x => x.id === advId) ?? fail('Advance not found.')
  const amt = round2(p.amount)
  if (!(amt > 0)) fail('Enter the amount to refund.')
  if (amt > retLeft(a) + 0.001) fail(`Only AED ${retLeft(a).toFixed(2)} of ${a.no} is unused.`)
  if (!p.reason.trim()) fail('Say why it is refunded, for example "Order cancelled".')
  if (!d.accounts.some(x => x.code === p.bankAccount && x.bank)) fail('Choose the bank or cash account it is paid from.')
  const date = p.date ?? today()
  a.refunds.push({ id: uid('cref'), date, amount: amt, bankAccount: p.bankAccount, reason: p.reason.trim() })
  audit(d, by, a.id, a.no, 'Advance refunded', `AED ${amt.toFixed(2)}: ${p.reason.trim()}`)
  return amt
}

/* ================= bank rules ================= */
export type RuleDirection = 'Money out' | 'Money in' | 'Either'
export interface BankRule { id: string; name: string; contains: string[]; direction: RuleDirection; account: string; vat: boolean; memo: string; active: boolean; priority: number; used: number; version?: number }
export const bankRules = (d: Data) => [...(d.bankRules ?? [])].sort((a, b) => a.priority - b.priority)
/** The first active rule whose words all appear in the narrative and whose direction fits the amount. */
export function ruleFor(d: Data, narrative: string, amount: number): BankRule | undefined {
  const n = narrative.toUpperCase()
  return bankRules(d).find(r => r.active && (r.direction === 'Either' || (r.direction === 'Money out') === (amount < 0)) && r.contains.length > 0 && r.contains.every(w => n.includes(w.toUpperCase())))
}
export function saveRule(d: Data, p: { id?: string; name: string; contains: string; direction: RuleDirection; account: string; vat: boolean; memo?: string }, by: string): BankRule {
  const words = p.contains.split(',').map(w => w.trim().toUpperCase()).filter(Boolean)
  if (!p.name.trim()) fail('Give the rule a name, for example "DEWA bills".')
  if (!words.length) fail('Enter the words to look for in the bank narrative, for example DEWA.')
  const acc = d.accounts.find(a => a.code === p.account) ?? fail('Choose the account to book to.')
  if (acc.bank) fail('Choose the account the money is for, not a bank account.')
  if (p.vat && acc.type !== 'Expense' && acc.type !== 'Asset') fail('VAT can only be split out of an expense or asset.')
  if (p.id) {
    const r = (d.bankRules ?? []).find(x => x.id === p.id) ?? fail('Rule not found.')
    Object.assign(r, { name: p.name.trim(), contains: words, direction: p.direction, account: acc.code, vat: p.vat, memo: (p.memo ?? '').trim() })
    audit(d, by, r.id, r.name, 'Bank rule changed', `${words.join(' + ')} → ${acc.code}`)
    return r
  }
  const r: BankRule = { id: uid('br'), name: p.name.trim(), contains: words, direction: p.direction, account: acc.code, vat: p.vat, memo: (p.memo ?? '').trim(), active: true, priority: (d.bankRules ?? []).length + 1, used: 0 }
  ;(d.bankRules ??= []).push(r)
  audit(d, by, r.id, r.name, 'Bank rule created', `${words.join(' + ')} → ${acc.code}`)
  return r
}
export function toggleRule(d: Data, id: string, by: string) {
  const r = (d.bankRules ?? []).find(x => x.id === id) ?? fail('Rule not found.')
  r.active = !r.active
  audit(d, by, r.id, r.name, r.active ? 'Bank rule switched on' : 'Bank rule switched off')
}
export function moveRule(d: Data, id: string, dir: -1 | 1) {
  const list = bankRules(d); const i = list.findIndex(r => r.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= list.length) return
  ;[list[i].priority, list[j].priority] = [list[j].priority, list[i].priority]
}
/** Book a statement line by a rule: money out Dr account (and VAT input), Cr bank; money in the other way round. */
export function bookByRule(d: Data, r: BankRule, f: { date: string; narrative: string; amount: number }, bank: string) {
  const gross = Math.abs(f.amount)
  const net = r.vat ? round2(gross / 1.05) : gross, vat = round2(gross - net)
  const out = f.amount < 0
  const lines = out
    ? [{ account: r.account, debit: net, credit: 0 }, ...(vat ? [{ account: '1410', debit: vat, credit: 0 }] : []), { account: bank, debit: 0, credit: gross }]
    : [{ account: bank, debit: gross, credit: 0 }, { account: r.account, debit: 0, credit: net }, ...(vat ? [{ account: '2200', debit: 0, credit: vat }] : [])]
  const j = addJournal(d, { date: f.date, memo: `${r.memo || r.name}: ${f.narrative}`.slice(0, 140), lines }, true)
  r.used += 1
  return j
}

/* ================= sample data ================= */
export function seedBooks2(d: Data, T: string) {
  const firstOfMonth = `${T.slice(0, 7)}-01`
  const prevMonth = addMonths(firstOfMonth, -1)
  const c = d.customers.find(x => x.id === 'c3') ?? d.customers[0]
  const s = d.suppliers.find(x => !x.internal) ?? d.suppliers[0]
  // a warehouse rent bill and a maintenance (AMC) invoice that repeat every month, and a monthly insurance accrual
  saveRecurring(d, { name: 'Al Quoz warehouse rent', kind: 'bill', frequency: 'Monthly', start: addMonths(firstOfMonth, -2), supplierId: s.id, account: '6100', net: 18500, supplierRef: 'RENT-AQZ' }, 'u2')
  saveRecurring(d, { name: `Lighting AMC: ${c.name}`, kind: 'invoice', frequency: 'Monthly', start: addMonths(firstOfMonth, -2), customerId: c.id, lines: [{ description: 'Annual maintenance contract: monthly lighting checks and replacements', qty: 1, price: 4200 }] }, 'u2')
  runDue(d, 'u2', prevMonth)
  saveRecurring(d, { name: 'Insurance prepaid: monthly release', kind: 'journal', frequency: 'Monthly', start: addDays(firstOfMonth, 24) < T ? addMonths(addDays(firstOfMonth, 24), 1) : addDays(firstOfMonth, 24), memo: 'Monthly share of the annual insurance premium', journal: [{ account: '6700', debit: 1250, credit: 0 }, { account: '1450', debit: 0, credit: 1250 }] }, 'u2')
  saveRecurring(d, { name: 'Showroom cleaning', kind: 'bill', frequency: 'Quarterly', start: addMonths(firstOfMonth, 1), supplierId: s.id, account: '6700', net: 2400, supplierRef: 'CLN' }, 'u2')
  // two customers paid a deposit before their order: one still unused, one partly applied
  const c2 = d.customers.find(x => x.id === 'c5') ?? d.customers[1]
  const a1 = receiveAdvance(d, { customerId: c2.id, amount: 15000, bankAccount: '1110', ref: 'TT 88412', note: '30% deposit on the hotel refurbishment order', date: addDays(T, -9) }, 'u2')
  const c3 = d.customers.find(x => x.id === 'c1') ?? d.customers[2]
  const a2 = receiveAdvance(d, { customerId: c3.id, amount: 8000, bankAccount: '1110', ref: 'CHQ 004512', note: 'Advance on the tower lighting package', date: addDays(T, -20) }, 'u2')
  const inv = invoicesForAdvance(d, a2).find(i => i.date >= a2.date) ?? invoicesForAdvance(d, a2)[0]
  if (inv) applyAdvance(d, a2.id, inv.id, Math.min(5000, invoiceBalance(inv)), 'u2', inv.date > a2.date ? inv.date : a2.date)
  // bank rules for lines that come every month
  saveRule(d, { name: 'DEWA electricity and water', contains: 'DEWA', direction: 'Money out', account: '6300', vat: true, memo: 'DEWA bill' }, 'u2')
  saveRule(d, { name: 'Fuel cards', contains: 'ENOC', direction: 'Money out', account: '6200', vat: true, memo: 'Delivery van fuel' }, 'u2')
  saveRule(d, { name: 'Etisalat / du phone and internet', contains: 'ETISALAT', direction: 'Money out', account: '6700', vat: true, memo: 'Phone and internet' }, 'u2')
  saveRule(d, { name: 'Interest credited', contains: 'INTEREST', direction: 'Money in', account: '4100', vat: false, memo: 'Bank interest' }, 'u2')
  // lines on the bank statement that the rules book
  const feed = d.bankFeed ?? (d.bankFeed = [])
  const extra = [{ date: addDays(T, -3), narrative: 'DEWA BILL PAYMENT 2004561237 DIRECT DEBIT', amount: -1890 }, { date: addDays(T, -2), narrative: 'ENOC FUEL CARD SETTLEMENT 7781', amount: -735 }, { date: addDays(T, -1), narrative: 'ETISALAT BUSINESS 0412345 DD', amount: -682.5 }]
  // the two deposits reached the bank too, so the statement shows them
  const up = (n: string) => n.toUpperCase().replace(/[^A-Z0-9 ]/g, '').split(' ').slice(0, 3).join(' ')
  for (const a of [a1, a2]) extra.push({ date: a.date, narrative: `IBFT CR ${up(d.customers.find(x => x.id === a.customerId)?.name ?? '')} ${a.ref}`, amount: a.amount })
  for (const x of extra) feed.push({ id: uid('bf'), account: '1110', ...x })
  const rec = d.bankRecs['1110']
  if (rec) rec.statementBalance = round2(rec.statementBalance + extra.reduce((s, x) => s + x.amount, 0))
}
