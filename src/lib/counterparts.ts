/* A company that is both a customer and a supplier. As in Tally they stay two ledgers (Sundry Debtors and Sundry
   Creditors), linked here so the screens show one combined balance and what they owe can be set off against what we
   owe them (a contra: Dr Accounts Payable, Cr Accounts Receivable), oldest due first on both sides. */
import type { Data, Party } from './types'
import { PostingError, addParty, invoiceBalance } from './engine'
import { ACC, addJournal, billBalance } from './accounting'
import { audit } from './approvals'
import { round2, today, uid } from './util'

const fmtN = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fail = (m: string): never => { throw new PostingError(m) }
export interface Contra { id: string; no: string; date: string; customerId: string; supplierId: string; amount: number; journalId: string; invoices: { docId: string; amount: number }[]; bills: { docId: string; amount: number }[]; by: string; note?: string; journalNo?: string }

const SHARED = ['name', 'contact', 'phone', 'email', 'city', 'trn', 'creditDays', 'country', 'currency'] as const

/** The customer and supplier records of one company, from either side. */
export function pairOf(d: Data, type: 'customers' | 'suppliers', id: string) {
  const p = d[type].find(x => x.id === id)
  if (!p?.counterpartId) return undefined
  const other = d[type === 'customers' ? 'suppliers' : 'customers'].find(x => x.id === p.counterpartId)
  if (!other) return undefined
  return type === 'customers' ? { customer: p, supplier: other } : { customer: other, supplier: p }
}

/** Mark a customer as also a supplier (or the reverse): links an existing record of the other side, or creates one with the same details. */
export function linkCounterpart(d: Data, type: 'customers' | 'suppliers', id: string, by: string, otherId?: string): Party {
  const otherType = type === 'customers' ? 'suppliers' : 'customers'
  const p = d[type].find(x => x.id === id) ?? fail('Record not found.')
  if (p.counterpartId) fail(`${p.name} is already linked.`)
  let other: Party
  if (otherId) {
    other = d[otherType].find(x => x.id === otherId) ?? fail('Choose the record to link.')
    if (other.counterpartId) fail(`${other.name} is already linked to another record.`)
  } else {
    const copy: Omit<Party, 'id' | 'code'> = { name: p.name, contact: p.contact, phone: p.phone, email: p.email, city: p.city, trn: p.trn, creditDays: p.creditDays, ...(p.country ? { country: p.country } : {}), ...(p.currency ? { currency: p.currency } : {}), ...(otherType === 'customers' ? { stage: 'Customer' as const } : {}) }
    if (p.vatTreatment === 'zero') copy.vatTreatment = 'overseas'
    else if (p.vatTreatment === 'overseas') copy.vatTreatment = 'zero'
    other = addParty(d, otherType, copy)
  }
  p.counterpartId = other.id; other.counterpartId = p.id
  audit(d, by, p.id, p.code, `Linked as also a ${otherType === 'suppliers' ? 'supplier' : 'customer'}`, `${other.code} · ${other.name}`)
  return other
}

export function unlinkCounterpart(d: Data, type: 'customers' | 'suppliers', id: string, by: string) {
  const pair = pairOf(d, type, id) ?? fail('This record is not linked.')
  if ((d.contras ?? []).some(c => c.customerId === pair.customer.id)) fail('A set-off has been posted between these two records, so they stay linked.')
  delete pair.customer.counterpartId; delete pair.supplier.counterpartId
  audit(d, by, pair.customer.id, pair.customer.code, 'Customer and supplier unlinked', pair.supplier.code)
}

/** Keep the shared details (name, phone, TRN …) the same on both records after one is edited. */
export function syncCounterpart(d: Data, type: 'customers' | 'suppliers', id: string) {
  const p = d[type].find(x => x.id === id), pair = pairOf(d, type, id)
  if (!p || !pair) return
  const other = type === 'customers' ? pair.supplier : pair.customer
  for (const k of SHARED) (other as unknown as Record<string, unknown>)[k] = p[k]
}

/** What they owe us, what we owe them, and the net, for a linked customer/supplier. */
export function netBalance(d: Data, type: 'customers' | 'suppliers', id: string) {
  const pair = pairOf(d, type, id)
  if (!pair) return undefined
  const invoices = d.invoices.filter(i => i.customerId === pair.customer.id && invoiceBalance(i) > 0.005).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.no.localeCompare(b.no))
  const bills = d.bills.filter(b => b.supplierId === pair.supplier.id && billBalance(b) > 0.005 && !b.hold).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.no.localeCompare(b.no))
  const receivable = round2(invoices.reduce((s, i) => s + invoiceBalance(i), 0)), payable = round2(bills.reduce((s, b) => s + billBalance(b), 0))
  const net = round2(receivable - payable)
  return { ...pair, receivable, payable, net, invoices, bills, canSetOff: round2(Math.min(receivable, payable)),
    summary: net > 0.005 ? `They owe us AED ${fmtN(net)} net` : net < -0.005 ? `We owe them AED ${fmtN(-net)} net` : 'Settled: nothing owed either way' }
}

/** Set off what they owe against what we owe them. Amount defaults to the smaller of the two. */
export function postContra(d: Data, p: { customerId: string; amount?: number; date?: string; note?: string }, by: string): Contra {
  const nb = netBalance(d, 'customers', p.customerId) ?? fail('Link this customer to its supplier record first.')
  const amount = round2(p.amount ?? nb.canSetOff)
  if (!(amount > 0)) fail('Nothing to set off: one side has nothing open.')
  if (amount > nb.canSetOff + 0.005) fail(`At most AED ${nb.canSetOff.toFixed(2)} can be set off: the smaller of what they owe (AED ${nb.receivable.toFixed(2)}) and what we owe (AED ${nb.payable.toFixed(2)}).`)
  const date = p.date || today()
  const take = <T extends { id: string; paid: number }>(docs: T[], bal: (x: T) => number) => {
    let left = amount; const out: { docId: string; amount: number }[] = []
    for (const x of docs) { if (left <= 0.005) break; const a = round2(Math.min(left, bal(x))); x.paid = round2(x.paid + a); left = round2(left - a); out.push({ docId: x.id, amount: a }) }
    return out
  }
  const invoices = take(nb.invoices, invoiceBalance), bills = take(nb.bills, billBalance)
  const no = `CTR-${String((d.counters.CTR ?? 0) + 1).padStart(4, '0')}`
  const j = addJournal(d, { date, memo: `Contra ${no}: ${nb.customer.name}, receivable set off against payable`, lines: [{ account: ACC.ap, debit: amount, credit: 0 }, { account: ACC.ar, debit: 0, credit: amount }] }, true)
  d.counters.CTR = (d.counters.CTR ?? 0) + 1
  const c: Contra = { id: uid('ctr'), no, date, customerId: nb.customer.id, supplierId: nb.supplier.id, amount, journalId: j.id, invoices, bills, by, ...(p.note?.trim() ? { note: p.note.trim() } : {}) }
  d.contras = [...(d.contras ?? []), c]
  audit(d, by, c.id, c.no, 'Contra posted', `AED ${amount.toFixed(2)} · ${invoices.length} invoice(s) against ${bills.length} bill(s) · ${j.no}`)
  return c
}
