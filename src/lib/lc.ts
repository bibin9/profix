/* Import finance: letters of credit and trust receipts.
   A letter of credit (LC) is the bank's promise to pay the overseas mill once the shipping documents arrive. Opening it,
   the bank holds a cash margin from our account and takes its charges. When the documents come, the bank pays the
   supplier: the margin covers part, and the rest is paid from our account (at sight) or lent to us as a trust receipt
   (TR) loan: we take the goods now and repay the bank, with interest, after 60 to 180 days.
   Postings: open  Dr LC Margin, Dr Bank Charges / Cr Bank
             settle Dr Accounts Payable / Cr LC Margin, Cr Bank (sight) or Cr Trust Receipt Loans
             repay  Dr Trust Receipt Loans, Dr Interest / Cr Bank
             cancel Dr Bank / Cr LC Margin (margin returned).  Our own code. */
import type { Data, Account } from './types'
import { PostingError, nextNo, assertVatOpen } from './engine'
import { billBalance } from './accounting'
import { audit } from './approvals'
import { addDays, round2, today, uid, currencyCode } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
export const LC_ACC = { margin: '1285', tr: '2180', interest: '6620', charges: '6600' } as const
const NEW_ACCOUNTS: Account[] = [
  { code: '1285', name: 'LC Margin Deposits', type: 'Asset', system: true },
  { code: '2180', name: 'Trust Receipt Loans', type: 'Liability', system: true },
  { code: '6620', name: 'Interest on Trust Receipts', type: 'Expense', system: true },
]
/** Books opened before this feature lack the accounts: add them on first use. */
export function ensureLcAccounts(d: Data) {
  for (const a of NEW_ACCOUNTS) if (!d.accounts.some(x => x.code === a.code)) d.accounts.push({ ...a })
  if (!d.accounts.some(x => x.code === LC_ACC.charges)) d.accounts.push({ code: '6600', name: 'Bank Charges', type: 'Expense' })
}

export type LcStatus = 'Open' | 'Documents received' | 'Settled' | 'Cancelled'
export interface LetterOfCredit {
  id: string; no: string; date: string; bankAccount: string; supplierId: string; poId?: string
  /** The bank's own LC number. */
  bankRef: string
  currency: string; amountFx: number; rate: number; amount: number
  marginPct: number; margin: number; charges: number
  terms: 'sight' | 'usance'; usanceDays?: number
  lastShipment: string; expiry: string; incoterm: string; port: string
  status: LcStatus; docsOn?: string; docsNote?: string
  settledOn?: string; billId?: string; marginUsed?: number; paidCash?: number; trId?: string
  cancelledOn?: string; cancelReason?: string; by: string
}
export interface TrustReceipt {
  id: string; no: string; date: string; lcId?: string; bankAccount: string; supplierId: string; billId: string
  amount: number; ratePct: number; days: number; dueDate: string
  repaidOn?: string; interest?: number; by: string
}
export const lcs = (d: Data) => d.lcs ?? []
export const trs = (d: Data) => d.trustReceipts ?? []
/** Simple interest for the days the loan ran, on a 360-day year as banks in the region quote. */
export const trInterest = (t: Pick<TrustReceipt, 'amount' | 'ratePct'>, days: number) => round2(t.amount * t.ratePct / 100 * Math.max(0, days) / 360)
const bankOk = (d: Data, code: string) => d.accounts.find(a => a.code === code && a.bank) ?? fail('Choose the bank account the LC is opened with.')

export function openLc(d: Data, p: { supplierId: string; poId?: string; bankAccount: string; bankRef: string; currency: string; amountFx: number; rate: number; marginPct: number; charges: number;
  terms: 'sight' | 'usance'; usanceDays?: number; lastShipment: string; expiry: string; incoterm?: string; port?: string; date?: string }, by: string): LetterOfCredit {
  ensureLcAccounts(d)
  const sup = d.suppliers.find(s => s.id === p.supplierId) ?? fail('Choose the supplier (beneficiary).')
  bankOk(d, p.bankAccount)
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The LC')
  if (!p.bankRef.trim()) fail("Enter the bank's LC number.")
  if (lcs(d).some(l => l.bankRef.trim().toLowerCase() === p.bankRef.trim().toLowerCase() && l.status !== 'Cancelled')) fail(`LC ${p.bankRef} is already recorded.`)
  if (!(p.amountFx > 0)) fail('Enter the LC amount.')
  const rate = p.currency === currencyCode() ? 1 : p.rate
  if (!(rate > 0)) fail('Enter the exchange rate: how many AED one unit buys.')
  if (!(p.marginPct >= 0 && p.marginPct <= 100)) fail('The cash margin is between 0% and 100%.')
  if (p.charges < 0) fail('Bank charges cannot be negative.')
  if (p.terms === 'usance' && !(p.usanceDays && p.usanceDays > 0)) fail('Enter the usance days, such as 90.')
  if (!p.lastShipment || !p.expiry) fail('Enter the latest shipment date and the expiry date.')
  if (p.lastShipment < date) fail('The latest shipment date is before the LC date.')
  if (p.expiry < p.lastShipment) fail('The LC must expire on or after the latest shipment date.')
  if (p.poId) { const po = d.pos.find(x => x.id === p.poId) ?? fail('Purchase order not found.'); if (po.supplierId !== sup.id) fail(`${po.no} is with another supplier.`) }
  const amount = round2(p.amountFx * rate), margin = round2(amount * p.marginPct / 100)
  const lc: LetterOfCredit = { id: uid('lc'), no: nextNo(d, 'LC'), date, bankAccount: p.bankAccount, supplierId: sup.id, poId: p.poId || undefined, bankRef: p.bankRef.trim(),
    currency: p.currency || currencyCode(), amountFx: round2(p.amountFx), rate, amount, marginPct: p.marginPct, margin, charges: round2(p.charges), terms: p.terms, usanceDays: p.terms === 'usance' ? p.usanceDays : undefined,
    lastShipment: p.lastShipment, expiry: p.expiry, incoterm: (p.incoterm ?? 'CFR').trim(), port: (p.port ?? 'Jebel Ali').trim(), status: 'Open', by }
  ;(d.lcs ??= []).push(lc)
  audit(d, by, lc.id, lc.no, 'Letter of credit opened', `${sup.name} · ${lc.currency} ${lc.amountFx.toFixed(2)} · margin AED ${margin.toFixed(2)} · ${lc.bankRef}`)
  return lc
}
export function docsReceived(d: Data, id: string, p: { date?: string; note?: string }, by: string) {
  const lc = lcs(d).find(x => x.id === id) ?? fail('LC not found.')
  if (lc.status !== 'Open') fail(`${lc.no} is ${lc.status.toLowerCase()}.`)
  const date = p.date ?? today()
  if (date > lc.expiry) fail(`${lc.no} expired on ${lc.expiry}. Ask the bank to amend it before presenting documents.`)
  lc.status = 'Documents received'; lc.docsOn = date; lc.docsNote = (p.note ?? '').trim() || 'Bill of lading, commercial invoice, packing list, certificate of origin'
  audit(d, by, lc.id, lc.no, 'Shipping documents received', lc.docsNote)
}
/** The bank pays the supplier's bill under the LC: the margin first, the rest from our account or as a trust receipt loan. */
export function settleLc(d: Data, id: string, p: { billId: string; mode: 'cash' | 'tr'; trDays?: number; trRatePct?: number; date?: string }, by: string) {
  ensureLcAccounts(d)
  const lc = lcs(d).find(x => x.id === id) ?? fail('LC not found.')
  if (lc.status === 'Settled' || lc.status === 'Cancelled') fail(`${lc.no} is already ${lc.status.toLowerCase()}.`)
  if (lc.status === 'Open') fail(`Record the shipping documents for ${lc.no} first.`)
  const b = d.bills.find(x => x.id === p.billId) ?? fail('Choose the supplier bill the LC pays.')
  if (b.supplierId !== lc.supplierId) fail(`${b.no} is from another supplier.`)
  if (b.hold) fail(`${b.no} is on hold: ${b.hold}`)
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The settlement')
  const due = billBalance(b)
  if (!(due > 0)) fail(`${b.no} has nothing left to pay.`)
  const pay = round2(Math.min(due, lc.amount))
  const marginUsed = round2(Math.min(lc.margin, pay)), rest = round2(pay - marginUsed)
  lc.status = 'Settled'; lc.settledOn = date; lc.billId = b.id; lc.marginUsed = marginUsed
  b.paid = round2(b.paid + pay)
  let tr: TrustReceipt | undefined
  if (p.mode === 'tr' && rest > 0) {
    const days = p.trDays ?? lc.usanceDays ?? 90, rate = p.trRatePct ?? 0
    if (!(days > 0 && days <= 360) || !Number.isInteger(days)) fail('Enter the trust receipt term in days, 1 to 360.')
    if (!(rate >= 0 && rate <= 30)) fail('Enter the interest rate a year, 0% to 30%.')
    tr = { id: uid('tr'), no: nextNo(d, 'TR'), date, lcId: lc.id, bankAccount: lc.bankAccount, supplierId: lc.supplierId, billId: b.id, amount: rest, ratePct: rate, days, dueDate: addDays(date, days), by }
    ;(d.trustReceipts ??= []).push(tr)
    lc.trId = tr.id; lc.paidCash = 0
  } else lc.paidCash = rest
  // a margin larger than the bill comes back to our account
  audit(d, by, lc.id, lc.no, 'LC settled', `${b.no} AED ${pay.toFixed(2)}: margin ${marginUsed.toFixed(2)}${tr ? `, trust receipt ${tr.no} ${rest.toFixed(2)} for ${tr.days} days at ${tr.ratePct}%` : `, paid ${rest.toFixed(2)} from the account`}`)
  return { lc, tr }
}
export function repayTr(d: Data, id: string, p: { date?: string; bankAccount?: string }, by: string) {
  const t = trs(d).find(x => x.id === id) ?? fail('Trust receipt not found.')
  if (t.repaidOn) fail(`${t.no} was repaid on ${t.repaidOn}.`)
  const date = p.date ?? today()
  if (date < t.date) fail('The repayment date is before the loan started.')
  assertVatOpen(d, date, 'The repayment')
  if (p.bankAccount) { bankOk(d, p.bankAccount); t.bankAccount = p.bankAccount }
  const days = Math.round((Date.parse(date) - Date.parse(t.date)) / 86400000)
  t.repaidOn = date; t.interest = trInterest(t, days)
  audit(d, by, t.id, t.no, 'Trust receipt repaid', `AED ${t.amount.toFixed(2)} + interest ${t.interest.toFixed(2)} for ${days} days`)
  return t
}
export function cancelLc(d: Data, id: string, reason: string, by: string, date = today()) {
  const lc = lcs(d).find(x => x.id === id) ?? fail('LC not found.')
  if (lc.status === 'Settled' || lc.status === 'Cancelled') fail(`${lc.no} is already ${lc.status.toLowerCase()}.`)
  if (!reason.trim()) fail('Say why the LC is cancelled or expired unused.')
  lc.status = 'Cancelled'; lc.cancelledOn = date; lc.cancelReason = reason.trim()
  audit(d, by, lc.id, lc.no, 'LC cancelled', `${reason.trim()} · margin AED ${lc.margin.toFixed(2)} returned`)
}

type L = { account: string; debit: number; credit: number }
const Dr = (account: string, v: number): L => ({ account, debit: round2(v), credit: 0 }), Cr = (account: string, v: number): L => ({ account, debit: 0, credit: round2(v) })
/** Ledger entries for the general ledger. */
export function lcEntries(d: Data) {
  const out: { id: string; date: string; docNo: string; ref: string; memo: string; source: { kind: 'lc'; id: string }; lines: L[] }[] = []
  const sup = (id: string) => d.suppliers.find(s => s.id === id)?.name ?? ''
  for (const lc of lcs(d)) {
    const src = { kind: 'lc' as const, id: lc.id }
    const open = [lc.margin ? Dr(LC_ACC.margin, lc.margin) : null, lc.charges ? Dr(LC_ACC.charges, lc.charges) : null, Cr(lc.bankAccount, lc.margin + lc.charges)].filter((x): x is L => !!x && (x.debit > 0 || x.credit > 0))
    if (open.length > 1) out.push({ id: lc.id, date: lc.date, docNo: lc.no, ref: lc.bankRef, memo: `LC opened for ${sup(lc.supplierId)}: margin and bank charges`, source: src, lines: open })
    if (lc.status === 'Settled' && lc.settledOn) {
      const tr = lc.trId ? trs(d).find(t => t.id === lc.trId) : undefined
      const pay = round2((lc.marginUsed ?? 0) + (lc.paidCash ?? 0) + (tr?.amount ?? 0))
      const lines = [Dr('2100', pay), ...(lc.marginUsed ? [Cr(LC_ACC.margin, lc.marginUsed)] : []), ...(lc.paidCash ? [Cr(lc.bankAccount, lc.paidCash)] : []), ...(tr ? [Cr(LC_ACC.tr, tr.amount)] : [])]
      out.push({ id: lc.id + '-stl', date: lc.settledOn, docNo: lc.no, ref: d.bills.find(b => b.id === lc.billId)?.no ?? '', memo: `LC settled: bank paid ${sup(lc.supplierId)}${tr ? ` (trust receipt ${tr.no})` : ''}`, source: src, lines })
      const back = round2(lc.margin - (lc.marginUsed ?? 0))
      if (back > 0) out.push({ id: lc.id + '-rel', date: lc.settledOn, docNo: lc.no, ref: lc.bankRef, memo: 'Unused LC margin returned', source: src, lines: [Dr(lc.bankAccount, back), Cr(LC_ACC.margin, back)] })
    }
    if (lc.status === 'Cancelled' && lc.cancelledOn && lc.margin) out.push({ id: lc.id + '-cxl', date: lc.cancelledOn, docNo: lc.no, ref: lc.bankRef, memo: `LC cancelled: margin returned · ${lc.cancelReason}`, source: src, lines: [Dr(lc.bankAccount, lc.margin), Cr(LC_ACC.margin, lc.margin)] })
  }
  for (const t of trs(d)) if (t.repaidOn) out.push({ id: t.id + '-rp', date: t.repaidOn, docNo: t.no, ref: d.bills.find(b => b.id === t.billId)?.no ?? '', memo: `Trust receipt repaid to the bank, with interest`, source: { kind: 'lc', id: t.lcId ?? t.id },
    lines: [Dr(LC_ACC.tr, t.amount), ...(t.interest ? [Dr(LC_ACC.interest, t.interest)] : []), Cr(t.bankAccount, t.amount + (t.interest ?? 0))] })
  return out
}
/** Totals for the screen and the dashboard. */
export function lcSummary(d: Data, on = today()) {
  const open = lcs(d).filter(l => l.status === 'Open' || l.status === 'Documents received')
  const out = trs(d).filter(t => !t.repaidOn)
  return {
    openCount: open.length, openValue: round2(open.reduce((s, l) => s + l.amount, 0)),
    marginHeld: round2(open.reduce((s, l) => s + l.margin, 0)),
    trOutstanding: round2(out.reduce((s, t) => s + t.amount, 0)), trCount: out.length,
    trDueSoon: out.filter(t => t.dueDate <= addDays(on, 14)), interestAccrued: round2(out.reduce((s, t) => s + trInterest(t, Math.round((Date.parse(on) - Date.parse(t.date)) / 86400000)), 0)),
    expiringSoon: open.filter(l => l.expiry <= addDays(on, 14)),
  }
}

/* ---------------- demo data ---------------- */
export function seedLc(d: Data, T: string) {
  d.lcs = []; d.trustReceipts = []
  ensureLcAccounts(d)
  const s1 = d.suppliers.find(s => s.id === 's1')
  if (!s1) return
  const bank = d.accounts.find(a => a.bank && a.code === '1110')?.code ?? '1110'
  const rate = (date: string) => { const list = (d.fxRates ?? []).filter(r => r.currency === 'USD' && r.date <= date); return list.length ? list[list.length - 1].rate : 3.6725 }
  try {
    // an LC still open, waiting for the ship
    openLc(d, { supplierId: s1.id, bankAccount: bank, bankRef: 'ENBD/ILC/26/04417', currency: 'USD', amountFx: 48500, rate: rate(addDays(T, -12)), marginPct: 15, charges: 1150, terms: 'sight', lastShipment: addDays(T, 20), expiry: addDays(T, 35), incoterm: 'CFR', port: 'Jebel Ali', date: addDays(T, -12) }, 'u2')
    // an earlier LC paid through a 90-day trust receipt, still outstanding (dated after the last closed period)
    const lock = d.company.lockDate
    const o = lock && addDays(lock, 3) > addDays(T, -50) ? addDays(lock, 3) : addDays(T, -50)
    const old = openLc(d, { supplierId: s1.id, bankAccount: bank, bankRef: 'ENBD/ILC/26/03109', currency: 'USD', amountFx: 21000, rate: rate(o), marginPct: 10, charges: 780, terms: 'usance', usanceDays: 90, lastShipment: addDays(o, 10), expiry: addDays(o, 30), incoterm: 'CFR', port: 'Jebel Ali', date: o }, 'u2')
    docsReceived(d, old.id, { date: addDays(o, 15) }, 'u2')
    // a bill larger than the margin, so part of it is paid by the trust receipt loan (a small bill would be covered by the margin alone)
    const bill = d.bills.filter(b => b.supplierId === s1.id && billBalance(b) > old.margin && !b.hold).sort((a, b) => a.date.localeCompare(b.date))[0]
    const on = addDays(o, 20)
    if (bill) settleLc(d, old.id, { billId: bill.id, mode: 'tr', trDays: 90, trRatePct: 6.5, date: on > bill.date ? on : bill.date }, 'u2')
  } catch { /* closed period or no bill: the screen still works */ }
}
