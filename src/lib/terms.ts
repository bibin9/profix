/* Supplier advances and payment instalments, common in contracting. An advance paid to a supplier or subcontractor sits
   as an asset (1280 Advances to Suppliers) and is recovered from their bills, in full or a percentage of each bill.
   Payment terms split an invoice or bill into instalments with their own due dates (for example 40% on invoice, 50% at
   60 days, 10% retention at 180 days). Ideas follow ERPNext's Purchase Invoice Advance and Payment Terms Template;
   the code is our own. */
import type { Bill, Data, Invoice, Party } from './types'
import { PostingError, nextNo } from './engine'
import { audit } from './approvals'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
export const ADV_ACC = '1280'

/* ---------------- supplier advances ---------------- */
export interface SupplierAdvance {
  id: string; no: string; date: string; supplierId: string; poId?: string; projectId?: string; amount: number; bankAccount: string; /** where it came from, such as "Payment PAY-2026-00012" */ ref?: string
  /** How much of each bill is held back to recover it: 100 = recover in full from the next bills. */
  recoveryPct: number; note: string; by: string
  recoveries: { id: string; billId: string; date: string; amount: number }[]
  uses?: import('./deposits').DepositUse[]
}
export const advances = (d: Data) => d.supplierAdvances ?? []
export const advRecovered = (a: SupplierAdvance) => round2(a.recoveries.reduce((s, r) => s + r.amount, 0))
/** Still recovered from this bill (one taken back again no longer counts). */
const recoveredFrom = (a: SupplierAdvance, billId: string) => a.recoveries.filter(r => r.billId === billId).reduce((s, r) => s + r.amount, 0) > 0.004
export const advLeft = (a: SupplierAdvance) => round2(a.amount - advRecovered(a))
const billLeft = (b: Bill) => round2(b.total - b.paid - (b.credits ?? 0))

export function payAdvance(d: Data, p: { supplierId: string; amount: number; bankAccount: string; recoveryPct: number; poId?: string; projectId?: string; note?: string; date?: string }, by: string): SupplierAdvance {
  const sup = d.suppliers.find(s => s.id === p.supplierId) ?? fail('Choose the supplier.')
  if (!(p.amount > 0)) fail('Enter the advance amount.')
  if (!d.accounts.some(a => a.code === p.bankAccount && a.bank)) fail('Choose the bank or cash account it is paid from.')
  if (!(p.recoveryPct > 0 && p.recoveryPct <= 100)) fail('Enter how much of each bill recovers the advance: 1% to 100%.')
  if (p.poId) {
    const po = d.pos.find(x => x.id === p.poId) ?? fail('Purchase order not found.')
    if (po.supplierId !== sup.id) fail(`${po.no} is with another supplier.`)
    const value = round2(po.lines.reduce((s, l) => s + l.qty * l.cost, 0) * 1.05)
    const already = round2(advances(d).filter(a => a.poId === po.id).reduce((s, a) => s + a.amount, 0))
    if (already + p.amount > value + 0.01) fail(`Advances on ${po.no} would be more than the order is worth (AED ${value.toFixed(2)} with VAT).`)
  }
  const a: SupplierAdvance = { id: uid('adv'), no: nextNo(d, 'ADV'), date: p.date ?? today(), supplierId: sup.id, poId: p.poId || undefined, projectId: p.projectId || undefined, amount: round2(p.amount), bankAccount: p.bankAccount, recoveryPct: p.recoveryPct, note: (p.note ?? '').trim(), by, recoveries: [] }
  ;(d.supplierAdvances ??= []).push(a)
  audit(d, by, a.id, a.no, 'Advance paid', `${sup.name}: AED ${a.amount.toFixed(2)}, recovered at ${a.recoveryPct}% of each bill`)
  return a
}
/** What the next recovery from this bill should be: the bill's share at the recovery %, capped by what is left on both. */
export function suggestedRecovery(a: SupplierAdvance, b: Bill) {
  return round2(Math.max(0, Math.min(advLeft(a), billLeft(b), a.recoveryPct >= 100 ? Infinity : b.total * a.recoveryPct / 100)))
}
/** One advance as the Advances section of a bill form lists it. own: paid on one of the bill's own orders, so it is set off by itself. */
export interface AdvancePlanRow { adv: SupplierAdvance; own: boolean; left: number; now: number; auto: boolean; over: boolean }
/**
 * Client, 26 Dec: the advances a new supplier bill can use, and what each one takes. An advance on one of the bill's orders
 * is set off by itself (its recovery % of the bill, as much as is left on both); an advance on account only takes what the
 * user types. What is typed comes first, as on the server (billAdvances in advances.ts). total is in AED with VAT.
 */
export function planAdvances(all: SupplierAdvance[], bill: { supplierId: string; poIds: string[]; total: number }, typed: Record<string, string>) {
  const rows: AdvancePlanRow[] = all.filter(a => a.supplierId === bill.supplierId && advLeft(a) > 0.004 && (!a.poId || bill.poIds.includes(a.poId)))
    .map(a => ({ adv: a, own: !!a.poId, left: advLeft(a), now: 0, auto: !!a.poId && typed[a.id] === undefined, over: false }))
    .sort((x, y) => Number(y.own) - Number(x.own) || x.adv.date.localeCompare(y.adv.date) || x.adv.no.localeCompare(y.adv.no))
  const total = round2(Math.max(0, bill.total))
  for (const r of rows) if (!r.auto) { r.now = round2(Number(typed[r.adv.id]) || 0); r.over = r.now < 0 || r.now > r.left + 0.004 }
  const named = round2(rows.reduce((t, r) => t + r.now, 0))
  let open = round2(total - named)
  for (const r of rows) if (r.auto) {
    r.now = round2(Math.max(0, Math.min(r.left, open, r.adv.recoveryPct >= 100 ? Infinity : total * r.adv.recoveryPct / 100)))
    open = round2(open - r.now)
  }
  const used = round2(rows.reduce((t, r) => t + r.now, 0))
  return { rows, used, toPay: round2(total - used), over: rows.some(r => r.over), tooMuch: used > total + 0.004,
    /** Sent with the bill: only what the user typed. An order's advance typed as 0 is left alone. */
    body: rows.filter(r => !r.auto && (r.now > 0 || r.own)).map(r => ({ id: r.adv.id, amount: r.now })) }
}
/** Bills of the same supplier an advance can be recovered from. Money paid on account can settle an older bill too, as on the customer side. */
export const recoverableBills = (d: Data, a: SupplierAdvance) =>
  d.bills.filter(b => b.supplierId === a.supplierId && !b.hold && billLeft(b) > 0 && (!a.poId || b.date >= a.date) && !recoveredFrom(a, b.id) && (!a.poId || !b.poId || b.poId === a.poId))

/** Set part of the advance off against a bill: the bill needs that much less cash (Dr Accounts Payable, Cr Advances to Suppliers). */
export function recoverAdvance(d: Data, advId: string, billId: string, amount: number | undefined, by: string, on = today()) {
  const a = advances(d).find(x => x.id === advId) ?? fail('Advance not found.')
  const b = d.bills.find(x => x.id === billId) ?? fail('Bill not found.')
  if (b.supplierId !== a.supplierId) fail(`${b.no} is from another supplier.`)
  if (b.hold) fail(`${b.no} is on hold: ${b.hold}`)
  if (recoveredFrom(a, b.id)) fail(`The advance was already recovered from ${b.no}.`)
  const amt = round2(amount ?? suggestedRecovery(a, b))
  if (!(amt > 0)) fail('Nothing left to recover.')
  if (amt > advLeft(a) + 0.001) fail(`Only AED ${advLeft(a).toFixed(2)} of ${a.no} is left to recover.`)
  if (amt > billLeft(b) + 0.001) fail(`${b.no} has only AED ${billLeft(b).toFixed(2)} left to pay.`)
  a.recoveries.push({ id: uid('rec'), billId: b.id, date: on < b.date ? b.date : on, amount: amt })
  b.paid = round2(b.paid + amt); b.advanceRecovered = round2((b.advanceRecovered ?? 0) + amt)
  audit(d, by, b.id, b.no, 'Advance recovered', `${a.no}: AED ${amt.toFixed(2)}`)
  return amt
}

/* ---------------- payment terms and instalments ---------------- */
export interface TermLine { label: string; pct: number; days: number }
export interface PaymentTerms { id: string; name: string; lines: TermLine[] }
export const termsList = (d: Data) => d.paymentTerms ?? []

export function saveTerms(d: Data, p: { id?: string; name: string; lines: TermLine[] }, by: string): PaymentTerms {
  if (!p.name.trim()) fail('Name the payment terms.')
  const lines = p.lines.filter(l => l.label.trim() || l.pct)
  if (!lines.length) fail('Add at least one instalment.')
  if (lines.some(l => !(l.pct > 0))) fail('Every instalment needs a percentage above zero.')
  if (lines.some(l => !(l.days >= 0) || !Number.isInteger(l.days))) fail('Days after the invoice date must be a whole number, 0 or more.')
  const sum = round2(lines.reduce((s, l) => s + l.pct, 0))
  if (Math.abs(sum - 100) > 0.001) fail(`The instalments add up to ${sum}%. They must add up to 100%.`)
  if (lines.some((l, i) => i > 0 && l.days < lines[i - 1].days)) fail('List the instalments in date order.')
  if (termsList(d).some(t => t.id !== p.id && t.name.trim().toLowerCase() === p.name.trim().toLowerCase())) fail(`"${p.name}" already exists.`)
  const clean = lines.map((l, i) => ({ label: l.label.trim() || `Instalment ${i + 1}`, pct: l.pct, days: l.days }))
  let t = p.id ? termsList(d).find(x => x.id === p.id) : undefined
  if (t) { t.name = p.name.trim(); t.lines = clean } else { t = { id: uid('pt'), name: p.name.trim(), lines: clean }; (d.paymentTerms ??= []).push(t) }
  audit(d, by, t.id, t.name, 'Payment terms saved', clean.map(l => `${l.pct}% at ${l.days} days`).join(', '))
  return t
}
/** Give a customer or supplier default terms: their new invoices or bills follow them. */
export function assignTerms(d: Data, kind: 'customer' | 'supplier', partyId: string, termsId: string, by: string) {
  const p = (kind === 'customer' ? d.customers : d.suppliers).find(x => x.id === partyId) ?? fail('Choose the company.')
  if (termsId && !termsList(d).some(t => t.id === termsId)) fail('Payment terms not found.')
  p.paymentTermsId = termsId || undefined
  audit(d, by, p.id, p.code, 'Payment terms', termsId ? termsList(d).find(t => t.id === termsId)!.name : 'Removed: back to credit days')
}
type Doc = Invoice | Bill
/** Put terms on one document: the due date becomes the last instalment's. Not once payment has started. */
export function applyTerms(d: Data, doc: Doc, termsId: string) {
  const t = termsList(d).find(x => x.id === termsId) ?? fail('Payment terms not found.')
  doc.termsId = t.id
  doc.dueDate = addDays(doc.date, t.lines[t.lines.length - 1].days)
}
export function applyTermsTo(d: Data, kind: 'invoice' | 'bill', id: string, termsId: string, by: string) {
  const doc: Doc = (kind === 'invoice' ? d.invoices.find(x => x.id === id) : d.bills.find(x => x.id === id)) ?? fail('Document not found.')
  if (doc.paid > 0) fail(`${doc.no} is already part paid. Terms can only change before payment starts.`)
  applyTerms(d, doc, termsId)
  audit(d, by, doc.id, doc.no, 'Payment terms', termsList(d).find(x => x.id === termsId)!.name)
}
/** Hook for new invoices and bills: follow the party's default terms. */
export function termsOnCreate(d: Data, doc: Doc, party?: Party) {
  if (party?.paymentTermsId && termsList(d).some(t => t.id === party.paymentTermsId)) applyTerms(d, doc, party.paymentTermsId)
}

export type InstalmentStatus = 'Paid' | 'Part paid' | 'Overdue' | 'Due'
export interface Instalment { label: string; pct: number; due: string; amount: number; paid: number; left: number; status: InstalmentStatus }
/** The instalments of a document. Money received is applied to the earliest instalment first. */
export function schedule(d: Data, doc: Doc, on = today()): Instalment[] {
  const t = termsList(d).find(x => x.id === doc.termsId)
  const lines = t ? t.lines : [{ label: 'Full amount', pct: 100, days: Math.max(0, Math.round((Date.parse(doc.dueDate) - Date.parse(doc.date)) / 86400000)) }]
  let given = 0
  let cover = round2(doc.paid + (doc.credits ?? 0))
  return lines.map((l, i) => {
    const amount = i === lines.length - 1 ? round2(doc.total - given) : round2(doc.total * l.pct / 100)
    given = round2(given + amount)
    const paid = round2(Math.min(amount, Math.max(0, cover))); cover = round2(cover - paid)
    const left = round2(amount - paid)
    const due = addDays(doc.date, l.days)
    return { label: l.label, pct: l.pct, due, amount, paid, left, status: left <= 0.004 ? 'Paid' : due < on ? 'Overdue' : paid > 0 ? 'Part paid' : 'Due' }
  })
}
/** Every unpaid instalment on documents with terms, earliest first. */
export function openInstalments(d: Data, on = today()) {
  const rows: { kind: 'invoice' | 'bill'; doc: Doc; party: string; i: Instalment; n: number; of: number }[] = []
  const add = (kind: 'invoice' | 'bill', doc: Doc, party: string) => { if (!doc.termsId) return; const s = schedule(d, doc, on); s.forEach((i, n) => { if (i.left > 0.004) rows.push({ kind, doc, party, i, n: n + 1, of: s.length }) }) }
  for (const v of d.invoices) add('invoice', v, d.customers.find(c => c.id === v.customerId)?.name ?? '')
  for (const b of d.bills) add('bill', b, d.suppliers.find(s => s.id === b.supplierId)?.name ?? '')
  return rows.sort((a, b) => a.i.due.localeCompare(b.i.due))
}

/** Seed: three templates, a contracting customer and a subcontractor on instalments, and two advances being recovered. */
export function seedTerms(d: Data, T: string, accounting: { createExpenseBill: (d: Data, p: { supplierId: string; supplierRef: string; account: string; net: number; date?: string; memo: string; branchId?: string }) => Bill }) {
  d.paymentTerms = []; d.supplierAdvances = []
  const net30 = saveTerms(d, { name: 'Net 30', lines: [{ label: 'Full amount', pct: 100, days: 30 }] }, 'u2')
  const contract = saveTerms(d, { name: 'Contract 40 / 50 / 10 retention', lines: [{ label: 'On invoice', pct: 40, days: 0 }, { label: 'Second payment', pct: 50, days: 60 }, { label: 'Retention', pct: 10, days: 180 }] }, 'u2')
  const half = saveTerms(d, { name: 'Supplier 50 / 50', lines: [{ label: 'First half', pct: 50, days: 15 }, { label: 'Second half', pct: 50, days: 60 }] }, 'u2')
  void net30
  // a contracting customer pays in instalments; put the terms on their latest unpaid invoice too
  const unpaid = (id: string) => d.invoices.filter(i => i.customerId === id && i.paid === 0 && !(i.credits ?? 0) && !i.posShiftId).sort((a, b) => b.date.localeCompare(a.date))[0]
  const gulf = ['c1', 'c3', 'c5', 'c6', 'c7', 'c2'].map(id => d.customers.find(c => c.id === id)).find(c => c && unpaid(c.id)) ?? d.customers.find(c => c.id === 'c1')
  if (gulf) {
    gulf.paymentTermsId = contract.id
    const inv = unpaid(gulf.id)
    if (inv) applyTerms(d, inv, contract.id)
  }
  // a subcontractor: mobilisation advance recovered at 20% of each progress bill, and 50/50 terms
  const sub = d.suppliers.find(s => s.id === 's-sub1') ?? d.suppliers.find(s => !s.internal && s.vatTreatment !== 'overseas')
  if (sub) {
    sub.paymentTermsId = half.id
    const adv = payAdvance(d, { supplierId: sub.id, amount: 15000, bankAccount: '1110', recoveryPct: 20, note: 'Mobilisation advance for plumbing works', date: addDays(T, -40) }, 'u2')
    const b1 = accounting.createExpenseBill(d, { supplierId: sub.id, supplierRef: 'ANP-PB-01', account: '6750', net: 24000, date: addDays(T, -20), memo: 'Plumbing works, progress bill 1' })
    termsOnCreate(d, b1, sub)
    recoverAdvance(d, adv.id, b1.id, undefined, 'u2', addDays(T, -20))
    // the next progress bill has just come in: its share of the advance is still to be recovered
    const b2 = accounting.createExpenseBill(d, { supplierId: sub.id, supplierRef: 'ANP-PB-02', account: '6750', net: 18000, date: addDays(T, -3), memo: 'Plumbing works, progress bill 2' })
    termsOnCreate(d, b2, sub)
  }
  // an import: 30% advance against an open order with the overseas supplier, recovered in full from its bill
  const po = d.pos.filter(p => p.supplierId === 's1' && p.status !== 'Received' && p.status !== 'Awaiting approval').sort((a, b) => b.date.localeCompare(a.date))[0]
  if (po) payAdvance(d, { supplierId: 's1', poId: po.id, amount: round2(po.lines.reduce((s, l) => s + l.qty * l.cost, 0) * 0.3), bankAccount: '1110', recoveryPct: 100, note: '30% advance before shipment', date: T > po.date ? T : po.date }, 'u2')
  // the bank statement was built before these advances: they left the bank, so put them on it (older ones already ticked)
  for (const a of advances(d)) {
    const rec = d.bankRecs[a.bankAccount]
    if (!rec || a.date > rec.statementDate) continue
    rec.statementBalance = round2(rec.statementBalance - a.amount)
    if (a.date <= addDays(T, -6) && !rec.cleared.includes(a.id)) rec.cleared.push(a.id)
  }
}
