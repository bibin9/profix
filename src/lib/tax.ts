/* UAE finance: post-dated cheques, VAT 201 filing and the FTA audit file, corporate tax, statements of account and opening balances.
   Ideas follow how UAE accountants work (and ERPNext's patterns); the code is our own. Demo scope, not tax advice. */
import type { Bill, CtSettings, Data, Invoice, OpeningBatch, PDC, VatReturn } from './types'
import { PostingError, VAT_RATE, assertVatOpen, buildIndex, createSO, deliverSO, invoiceBalance, invoiceLines, nextNo, type Index } from './engine'
import { ACC, EMIRATES, addJournal, bankLines, billBalance, journalFor, profitAndLoss, rcmVat, vatPeriods, vatSummary, type JournalEntry } from './accounting'
import { audit } from './approvals'
import { addDays, daysBetween, round2, today, uid } from './util'

const fail = (msg: string): never => { throw new PostingError(msg) }
const pdcsOf = (d: Data) => (d.pdcs ??= [])

/* ---------------- post-dated cheques ---------------- */
function chequeChecks(d: Data, p: { partyId: string; chequeNo: string; bankName: string; chequeDate: string; amount: number }, direction: PDC['direction']) {
  if (!p.chequeNo.trim()) fail('Enter the cheque number.')
  if (!p.bankName.trim()) fail('Enter the bank the cheque is drawn on.')
  if (!p.chequeDate) fail('Enter the date on the cheque.')
  if (!(p.amount > 0)) fail('Enter the cheque amount.')
  if (pdcsOf(d).some(c => c.direction === direction && c.partyId === p.partyId && c.chequeNo.trim() === p.chequeNo.trim() && c.status !== 'Cancelled'))
    fail(`Cheque ${p.chequeNo} is already recorded for this ${direction === 'in' ? 'customer' : 'supplier'}. Duplicate blocked.`)
}

/** Customer hands over a cheque dated in the future. It settles their invoices now (moved to cheques in hand), and the bank sees it when it clears. */
export function receivePDC(d: Data, p: { customerId: string; chequeNo: string; bankName: string; chequeDate: string; amount: number; date?: string; invoiceIds?: string[]; bankAccount?: string }, by: string): PDC {
  if (!d.customers.find(c => c.id === p.customerId)) fail('Choose a customer.')
  chequeChecks(d, { ...p, partyId: p.customerId }, 'in')
  const date = p.date ?? today()
  const open = d.invoices.filter(i => i.customerId === p.customerId && invoiceBalance(i) > 0 && (!p.invoiceIds || p.invoiceIds.includes(i.id))).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const due = round2(open.reduce((s, i) => s + invoiceBalance(i), 0))
  if (p.amount > due + 0.001) fail(`The cheque is more than the customer's open invoices of AED ${due.toFixed(2)}.`)
  let left = round2(p.amount); const allocations: PDC['allocations'] = []
  for (const i of open) { if (left <= 0) break; const a = Math.min(left, invoiceBalance(i)); i.paid = round2(i.paid + a); left = round2(left - a); allocations.push({ docId: i.id, amount: round2(a) }) }
  const c: PDC = { id: uid('pdc'), no: nextNo(d, 'PDC'), direction: 'in', partyId: p.customerId, chequeNo: p.chequeNo.trim(), bankName: p.bankName.trim(), chequeDate: p.chequeDate, receivedOn: date,
    amount: round2(p.amount), bankAccount: p.bankAccount ?? ACC.bank, status: 'In hand', allocations, history: [{ date, status: 'In hand', by }] }
  pdcsOf(d).push(c)
  audit(d, by, c.id, c.no, 'Cheque received', `${c.chequeNo} · ${c.bankName} · dated ${c.chequeDate} · AED ${c.amount.toFixed(2)}`)
  return c
}

/** We hand a supplier a cheque dated in the future. Their bills are settled now (cheques issued), and the bank pays it when presented. */
export function issuePDC(d: Data, p: { supplierId: string; chequeNo: string; chequeDate: string; amount: number; date?: string; billIds?: string[]; bankAccount?: string }, by: string): PDC {
  if (!d.suppliers.find(c => c.id === p.supplierId)) fail('Choose a supplier.')
  const bankAccount = p.bankAccount ?? ACC.bank
  const bank = d.accounts.find(a => a.code === bankAccount && a.bank) ?? fail('Choose the bank account the cheque is drawn on.')
  chequeChecks(d, { ...p, partyId: p.supplierId, bankName: bank.name }, 'out')
  const held = d.bills.find(b => b.supplierId === p.supplierId && b.hold && p.billIds?.includes(b.id))
  if (held) fail(`${held.no} is on hold: ${held.hold}. Finance must release it before it can be paid.`)
  const date = p.date ?? today()
  const open = d.bills.filter(b => b.supplierId === p.supplierId && !b.hold && billBalance(b) > 0 && (!p.billIds || p.billIds.includes(b.id))).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const due = round2(open.reduce((s, b) => s + billBalance(b), 0))
  if (p.amount > due + 0.001) fail(`The cheque is more than the open bills of AED ${due.toFixed(2)}.`)
  let left = round2(p.amount); const allocations: PDC['allocations'] = []
  for (const b of open) { if (left <= 0) break; const a = Math.min(left, billBalance(b)); b.paid = round2(b.paid + a); left = round2(left - a); allocations.push({ docId: b.id, amount: round2(a) }) }
  const c: PDC = { id: uid('pdc'), no: nextNo(d, 'PDC'), direction: 'out', partyId: p.supplierId, chequeNo: p.chequeNo.trim(), bankName: bank.name, chequeDate: p.chequeDate, receivedOn: date,
    amount: round2(p.amount), bankAccount, status: 'Issued', allocations, history: [{ date, status: 'Issued', by }] }
  pdcsOf(d).push(c)
  audit(d, by, c.id, c.no, 'Cheque issued', `${c.chequeNo} · dated ${c.chequeDate} · AED ${c.amount.toFixed(2)}`)
  return c
}

const findPdc = (d: Data, id: string) => pdcsOf(d).find(c => c.id === id) ?? fail('Cheque not found.')
const step = (c: PDC, status: PDC['status'], date: string, by: string, note?: string) => { c.status = status; c.history.push({ date, status, by, note }) }

export function depositPDC(d: Data, id: string, date = today(), by = 'u2', bankAccount?: string) {
  const c = findPdc(d, id)
  if (c.direction !== 'in' || c.status !== 'In hand') fail(`${c.no} is ${c.status.toLowerCase()}; only a cheque in hand can be deposited.`)
  if (date < c.chequeDate) fail(`Cheque ${c.chequeNo} is dated ${c.chequeDate}. The bank will not accept it before then.`)
  if (bankAccount) c.bankAccount = bankAccount
  c.depositedOn = date; step(c, 'Deposited', date, by)
  audit(d, by, c.id, c.no, 'Deposited', d.accounts.find(a => a.code === c.bankAccount)?.name)
  return c
}
export function clearPDC(d: Data, id: string, date = today(), by = 'u2') {
  const c = findPdc(d, id)
  if (c.direction === 'in' && c.status !== 'Deposited') fail(`${c.no} must be deposited before it can clear.`)
  if (c.direction === 'out' && c.status !== 'Issued') fail(`${c.no} is ${c.status.toLowerCase()}.`)
  if (date < c.chequeDate) fail(`Cheque ${c.chequeNo} is dated ${c.chequeDate}; it cannot clear before then.`)
  assertVatOpen(d, date, 'The clearing')
  c.clearedOn = date; step(c, 'Cleared', date, by)
  audit(d, by, c.id, c.no, 'Cleared', `AED ${c.amount.toFixed(2)}`)
  return c
}
/** The bank returns the cheque unpaid: the invoices it settled are open again and the customer is flagged. */
export function bouncePDC(d: Data, id: string, reason: string, date = today(), by = 'u2', charge = 0) {
  const c = findPdc(d, id)
  if (c.direction !== 'in' || !['In hand', 'Deposited'].includes(c.status)) fail(`${c.no} is ${c.status.toLowerCase()}; it cannot be marked as returned.`)
  if (!reason.trim()) fail('Say why the bank returned the cheque, for example insufficient funds.')
  for (const a of c.allocations) { const inv = d.invoices.find(i => i.id === a.docId); if (inv) inv.paid = round2(Math.max(0, inv.paid - a.amount)) }
  c.bouncedOn = date; c.reason = reason.trim(); step(c, 'Bounced', date, by, c.reason)
  if (charge > 0) addJournal(d, { date, memo: `Bank charge for returned cheque ${c.chequeNo}`, lines: [{ account: ACC.bankCharges, debit: charge, credit: 0 }, { account: c.bankAccount, debit: 0, credit: charge }] }, true)
  audit(d, by, c.id, c.no, 'Returned unpaid', c.reason)
  return c
}
/** Stop an issued cheque before it is presented: the supplier's bills are open again. */
export function cancelPDC(d: Data, id: string, reason: string, date = today(), by = 'u2') {
  const c = findPdc(d, id)
  if (c.direction !== 'out' || c.status !== 'Issued') fail(`${c.no} is ${c.status.toLowerCase()}; only an issued cheque can be cancelled.`)
  if (!reason.trim()) fail('Say why the cheque is cancelled.')
  for (const a of c.allocations) { const b = d.bills.find(x => x.id === a.docId); if (b) b.paid = round2(Math.max(0, b.paid - a.amount)) }
  c.cancelledOn = date; c.reason = reason.trim(); step(c, 'Cancelled', date, by, c.reason)
  audit(d, by, c.id, c.no, 'Cancelled', c.reason)
  return c
}
export const bouncedCount = (d: Data, customerId: string) => pdcsOf(d).filter(c => c.direction === 'in' && c.partyId === customerId && c.status === 'Bounced').length
/** Cheques by maturity: what lands in the bank (or leaves it) this week, this month and later. */
export function pdcMaturity(d: Data, asOf = today()) {
  const live = pdcsOf(d).filter(c => c.status === 'In hand' || c.status === 'Deposited' || c.status === 'Issued')
  const sum = (dir: 'in' | 'out', f: (days: number) => boolean) => round2(live.filter(c => c.direction === dir && f(daysBetween(asOf, c.chequeDate))).reduce((s, c) => s + c.amount, 0))
  return {
    inDue: sum('in', x => x <= 0), inWeek: sum('in', x => x > 0 && x <= 7), inLater: sum('in', x => x > 7), inTotal: sum('in', () => true),
    outDue: sum('out', x => x <= 0), outWeek: sum('out', x => x > 0 && x <= 7), outLater: sum('out', x => x > 7), outTotal: sum('out', () => true),
    readyToDeposit: live.filter(c => c.direction === 'in' && c.status === 'In hand' && c.chequeDate <= asOf).length,
  }
}

/* ---------------- VAT returns ---------------- */
export function vatReturnFor(d: Data, periodId: string) { return (d.vatReturns ?? []).find(r => r.period === periodId) }
/** File the VAT 201 for a period: moves output and input VAT to the amount due to the FTA, and locks the period. */
export function fileVatReturn(d: Data, periodId: string, by: string, date = today()): VatReturn {
  const p = vatPeriods(today(), 8).find(x => x.id === periodId) ?? fail('Tax period not found.')
  if (vatReturnFor(d, periodId)) fail(`The VAT return for ${p.label} is already filed.`)
  if (p.to >= date) fail(`${p.label} has not ended yet. File after ${p.to}.`)
  const last = [...(d.vatReturns ?? [])].sort((a, b) => b.to.localeCompare(a.to))[0]
  if (last && last.to > p.to) fail(`${last.label} is already filed; ${p.label} comes before it.`)
  if (last && addDays(last.to, 1) < p.from) { const gap = vatPeriods(today(), 8).find(x => x.from === addDays(last.to, 1)); fail(`File ${gap?.label ?? 'the earlier quarter'} first. Returns are filed in order.`) }
  const v = vatSummary(buildIndex(d), p.from, p.to)
  const lines: { account: string; debit: number; credit: number }[] = [{ account: ACC.vatOut, debit: v.outVat, credit: 0 }, { account: ACC.vatIn, debit: 0, credit: v.inVat }]
  if (v.payable >= 0) lines.push({ account: ACC.vatDue, debit: 0, credit: v.payable }); else lines.push({ account: ACC.vatDue, debit: -v.payable, credit: 0 })
  const j = addJournal(d, { date: p.to, memo: `VAT 201 ${p.label}: output VAT less input VAT moved to the FTA`, lines: lines.filter(l => l.debit || l.credit) }, true)
  const r: VatReturn = { id: uid('vat'), no: nextNo(d, 'VAT'), period: p.id, label: p.label, from: p.from, to: p.to, filedOn: date, by, outVat: v.outVat, inVat: v.inVat, payable: v.payable, journalId: j.id }
  d.vatReturns = [...(d.vatReturns ?? []), r]
  audit(d, by, r.id, r.no, 'VAT return filed', `${p.label} · payable AED ${v.payable.toFixed(2)}`)
  return r
}
export function payVatReturn(d: Data, id: string, bankAccount: string, by: string, date = today()) {
  const r = (d.vatReturns ?? []).find(x => x.id === id) ?? fail('VAT return not found.')
  if (r.paidOn) fail(`${r.label} is already paid.`)
  if (r.payable <= 0) fail(`${r.label} is a refund claim; there is nothing to pay.`)
  if (!d.accounts.find(a => a.code === bankAccount && a.bank)) fail('Choose a bank account.')
  const j = addJournal(d, { date, memo: `VAT paid to FTA for ${r.label}`, lines: [{ account: ACC.vatDue, debit: r.payable, credit: 0 }, { account: bankAccount, debit: 0, credit: r.payable }] }, true)
  r.paidOn = date; r.paymentJournalId = j.id
  audit(d, by, r.id, r.no, 'VAT paid', `AED ${r.payable.toFixed(2)}`)
  return r
}

/* ---------------- FTA Audit File (FAF) ---------------- */
const csvCell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const csvRow = (a: unknown[]) => a.map(csvCell).join(',')
const n2 = (n: number) => n.toFixed(2)
/** The FTA audit file layout: company, purchases, supplies, general ledger, each with its totals. */
export function ftaAuditFile(idx: Index, from: string, to: string): { csv: string; counts: { purchases: number; supplies: number; gl: number } } {
  const d = idx.data, c = d.company, out: string[] = []
  const inP = (dt: string) => dt >= from && dt <= to
  out.push('Company Information Table')
  out.push(csvRow(['TaxablePersonNameEN', 'TaxablePersonNameAR', 'TRN', 'TaxAgencyName', 'TAN', 'TaxAgentName', 'TAAN', 'PeriodStart', 'PeriodEnd', 'FAFCreationDate', 'ProductVersion', 'FAFVersion']))
  out.push(csvRow([c.legalName, '', c.trn, '', '', '', '', from, to, today(), 'PROfix demo', 'FAFv1.0.0']))
  out.push('')
  out.push('Purchase Listing Table')
  out.push(csvRow(['SupplierName', 'SupplierTRN', 'InvoiceDate', 'InvoiceNo', 'PermitNo', 'TransactionID', 'LineNo', 'ProductDescription', 'PurchaseValueAED', 'VATValueAED', 'TaxCode', 'FCYCode', 'PurchaseFCY', 'VATFCY']))
  let pv = 0, pt = 0, np = 0
  for (const b of d.bills.filter(x => inP(x.date) && !x.opening)) {
    const s = idx.suppliers.get(b.supplierId); const vat = b.rcm ? rcmVat(b) : b.vat
    out.push(csvRow([s?.name, b.rcm ? '' : s?.trn, b.date, b.supplierRef, '', b.no, 1, b.memo || (b.poId ? 'Goods per purchase order' : 'Expense'), n2(b.net), n2(vat), b.rcm ? 'RC' : 'SR', 'AED', n2(b.net), n2(vat)]))
    pv += b.net; pt += vat; np++
  }
  for (const r of d.purchaseReturns.filter(x => inP(x.date) && x.mode === 'debit-note')) {
    const s = idx.suppliers.get(r.supplierId)
    out.push(csvRow([s?.name, s?.trn, r.date, r.debitNoteNo, '', r.no, 1, `Debit note · ${r.reason}`, n2(-r.net), n2(-r.vat), r.vat ? 'SR' : 'RC', 'AED', n2(-r.net), n2(-r.vat)]))
    pv -= r.net; pt -= r.vat; np++
  }
  out.push(csvRow(['PurchaseTotalAED', n2(pv), 'VATTotalAED', n2(pt), 'TransactionCountTotal', np]))
  out.push('')
  out.push('Supply Listing Table')
  out.push(csvRow(['CustomerName', 'CustomerTRN', 'InvoiceDate', 'InvoiceNo', 'PermitNo', 'TransactionID', 'LineNo', 'ProductDescription', 'SupplyValueAED', 'VATValueAED', 'TaxCode', 'Country', 'FCYCode', 'SupplyFCY', 'VATFCY']))
  let sv = 0, st = 0, ns = 0
  for (const i of d.invoices.filter(x => inP(x.date) && !x.opening)) {
    const cu = idx.customers.get(i.customerId)
    invoiceLines(d, i).forEach((l, k) => {
      const net = round2(l.qty * l.price), vat = i.zeroRated ? 0 : round2(net * VAT_RATE)
      out.push(csvRow([cu?.name, cu?.trn, i.date, i.no, '', i.id, k + 1, `${l.qty} × ${d.items.find(x => x.sku === l.sku)?.name ?? l.sku}`, n2(net), n2(vat), i.zeroRated ? 'ZR' : 'SR', cu?.country ?? 'AE', 'AED', n2(net), n2(vat)]))
      sv += net; st += vat; ns++
    })
  }
  for (const r of (d.salesReturns ?? []).filter(x => inP(x.date))) {
    const cu = idx.customers.get(r.customerId)
    out.push(csvRow([cu?.name, cu?.trn, r.date, r.creditNoteNo, '', r.no, 1, `Credit note · ${r.reason}`, n2(-r.net), n2(-r.vat), r.vat ? 'SR' : 'ZR', cu?.country ?? 'AE', 'AED', n2(-r.net), n2(-r.vat)]))
    sv -= r.net; st -= r.vat; ns++
  }
  out.push(csvRow(['SupplyTotalAED', n2(sv), 'VATTotalAED', n2(st), 'TransactionCountTotal', ns]))
  out.push('')
  out.push('General Ledger Table')
  out.push(csvRow(['TransactionDate', 'AccountID', 'AccountName', 'TransactionDescription', 'Name', 'TransactionID', 'SourceDocumentID', 'SourceType', 'Debit', 'Credit', 'Balance']))
  const acc = new Map(d.accounts.map(a => [a.code, a.name])); const run = new Map<string, number>()
  let dr = 0, cr = 0, ng = 0
  for (const e of journalFor(idx).filter(x => inP(x.date)).reverse()) for (const l of e.lines) {
    const b = round2((run.get(l.account) ?? 0) + l.debit - l.credit); run.set(l.account, b)
    out.push(csvRow([e.date, l.account, acc.get(l.account), e.memo, '', e.id, e.docNo, e.source?.kind ?? 'journal', n2(l.debit), n2(l.credit), n2(b)]))
    dr += l.debit; cr += l.credit; ng++
  }
  out.push(csvRow(['TotalDebit', n2(dr), 'TotalCredit', n2(cr), 'TransactionCountTotal', ng, 'GLTCurrency', 'AED']))
  return { csv: out.join('\n'), counts: { purchases: np, supplies: ns, gl: ng } }
}

/* ---------------- corporate tax (UAE, 9% above AED 375,000) ---------------- */
export const CT_THRESHOLD = 375000, CT_RATE = 0.09, SBR_REVENUE = 3000000
export const ctDefaults = (): CtSettings => ({ entertainment: 0, fines: 0, exemptIncome: 0, lossBroughtForward: 0, sbr: false })
export function fiscalYear(d: Data, asOf = today()) {
  const [dd, mm] = (d.company.fiscalYearStart || '01-01').split('-')
  const y = Number(asOf.slice(0, 4)); let from = `${y}-${mm}-${dd}`
  if (from > asOf) from = `${y - 1}-${mm}-${dd}`
  const to = addDays(`${Number(from.slice(0, 4)) + 1}-${mm}-${dd}`, -1)
  return { from, to, label: from.slice(5) === '01-01' ? `FY ${from.slice(0, 4)}` : `FY ${from.slice(0, 4)}–${to.slice(2, 4)}` }
}
export function corporateTax(idx: Index, entries: JournalEntry[], from: string, to: string, s: CtSettings = idx.data.ct ?? ctDefaults()) {
  const pl = profitAndLoss(idx, entries, from, to)
  const taxBooked = pl.opex.find(r => r.code === ACC.ctExpense)?.amount ?? 0
  const entertainmentBooked = pl.opex.find(r => r.code === '6800')?.amount ?? 0
  const revenue = pl.revenue
  const profit = round2(pl.net + taxBooked) // accounting profit before corporate tax
  const entertainment = round2(Math.max(s.entertainment, entertainmentBooked) * 0.5) // 50% of client entertainment is not deductible
  const adjusted = round2(profit + entertainment + s.fines - s.exemptIncome)
  const lossUsed = round2(Math.min(s.lossBroughtForward, Math.max(0, adjusted) * 0.75)) // losses offset up to 75% of taxable income
  const taxable = round2(Math.max(0, adjusted - lossUsed))
  const sbrEligible = revenue <= SBR_REVENUE && to <= '2029-12-31' // MD 131 of 2026: periods ending by 31 Dec 2029 (was 2026)
  const sbr = s.sbr && sbrEligible
  const tax = sbr ? 0 : round2(Math.max(0, taxable - CT_THRESHOLD) * CT_RATE)
  // return and payment are due nine months after the end of the tax period
  const mm = Number(to.slice(5, 7)) + 9, due = `${Number(to.slice(0, 4)) + Math.floor((mm - 1) / 12)}-${String(((mm - 1) % 12) + 1).padStart(2, '0')}-01`
  return { revenue, profit, entertainment, fines: s.fines, exempt: s.exemptIncome, adjusted, lossUsed, taxable, zeroBand: Math.min(taxable, CT_THRESHOLD), ninePct: Math.max(0, taxable - CT_THRESHOLD), tax, sbr, sbrEligible, taxBooked, toBook: round2(tax - taxBooked), due: endOfMonth(due) }
}
const endOfMonth = (iso: string) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).toISOString().slice(0, 10)
export function bookCorporateTax(d: Data, by: string, date = today()) {
  const idx = buildIndex(d), fy = fiscalYear(d, date)
  const ct = corporateTax(idx, journalFor(idx), fy.from, date)
  if (Math.abs(ct.toBook) < 0.01) fail('The provision already matches the estimate.')
  const amt = Math.abs(ct.toBook), up = ct.toBook > 0
  const j = addJournal(d, { date, memo: `Corporate tax provision ${fy.label} (estimate to ${date})`, lines: [{ account: ACC.ctExpense, debit: up ? amt : 0, credit: up ? 0 : amt }, { account: ACC.ctPayable, debit: up ? 0 : amt, credit: up ? amt : 0 }] }, true)
  audit(d, by, j.id, j.no, 'Corporate tax provision', `AED ${ct.toBook.toFixed(2)}`)
  return j
}

/* ---------------- statements of account ---------------- */
export interface StatementLine { date: string; doc: string; ref: string; memo: string; debit: number; credit: number; balance: number; open?: { kind: string; id: string } }
export function statementOfAccount(d: Data, kind: 'customer' | 'supplier', partyId: string, from: string, to: string) {
  type T = Omit<StatementLine, 'balance'>
  const tx: T[] = []
  if (kind === 'customer') {
    for (const i of d.invoices.filter(x => x.customerId === partyId)) tx.push({ date: i.date, doc: i.no, ref: i.deliveryNo ?? (i.opening ? 'Opening balance' : ''), memo: i.opening ? 'Opening invoice' : `Tax invoice, due ${i.dueDate}`, debit: i.total, credit: 0, open: { kind: 'invoice', id: i.id } })
    for (const r of (d.salesReturns ?? []).filter(x => x.customerId === partyId)) tx.push({ date: r.date, doc: r.creditNoteNo, ref: r.no, memo: `Credit note · ${r.reason}`, debit: 0, credit: r.total, open: { kind: 'srn', id: r.id } })
    for (const p of d.payments.filter(x => x.partyId === partyId && (x.kind === 'receipt' || x.kind === 'refund')))
      tx.push({ date: p.date, doc: p.no, ref: p.ref, memo: p.kind === 'refund' ? 'Refund paid' : 'Payment received, thank you', debit: p.kind === 'refund' ? p.amount : 0, credit: p.kind === 'receipt' ? p.amount : 0, open: { kind: 'payment', id: p.id } })
    for (const c of pdcsOf(d).filter(x => x.direction === 'in' && x.partyId === partyId)) {
      tx.push({ date: c.receivedOn, doc: c.no, ref: `Cheque ${c.chequeNo}`, memo: `Post-dated cheque dated ${c.chequeDate}`, debit: 0, credit: c.amount, open: { kind: 'pdc', id: c.id } })
      if (c.bouncedOn) tx.push({ date: c.bouncedOn, doc: c.no, ref: `Cheque ${c.chequeNo}`, memo: `Cheque returned unpaid · ${c.reason ?? ''}`, debit: c.amount, credit: 0, open: { kind: 'pdc', id: c.id } })
    }
  } else {
    for (const b of d.bills.filter(x => x.supplierId === partyId)) tx.push({ date: b.date, doc: b.supplierRef, ref: b.no, memo: b.opening ? 'Opening bill' : b.memo || 'Bill', debit: 0, credit: b.total, open: { kind: 'bill', id: b.id } })
    for (const r of d.purchaseReturns.filter(x => x.supplierId === partyId && x.mode === 'debit-note')) tx.push({ date: r.date, doc: r.debitNoteNo, ref: r.no, memo: `Debit note · ${r.reason}`, debit: r.total, credit: 0 })
    for (const p of d.payments.filter(x => x.partyId === partyId && x.kind === 'supplier')) tx.push({ date: p.date, doc: p.no, ref: p.ref, memo: 'Payment made', debit: p.amount, credit: 0, open: { kind: 'payment', id: p.id } })
    for (const c of pdcsOf(d).filter(x => x.direction === 'out' && x.partyId === partyId)) {
      tx.push({ date: c.receivedOn, doc: c.no, ref: `Cheque ${c.chequeNo}`, memo: `Post-dated cheque dated ${c.chequeDate}`, debit: c.amount, credit: 0, open: { kind: 'pdc', id: c.id } })
      if (c.cancelledOn) tx.push({ date: c.cancelledOn, doc: c.no, ref: `Cheque ${c.chequeNo}`, memo: `Cheque cancelled · ${c.reason ?? ''}`, debit: 0, credit: c.amount, open: { kind: 'pdc', id: c.id } })
    }
  }
  tx.sort((a, b) => a.date.localeCompare(b.date) || a.doc.localeCompare(b.doc))
  // customers: debit balance is owed to us. Suppliers: credit balance is what we owe.
  const sign = kind === 'customer' ? 1 : -1
  const opening = round2(tx.filter(t => t.date < from).reduce((s, t) => s + sign * (t.debit - t.credit), 0))
  let run = opening
  const lines: StatementLine[] = tx.filter(t => t.date >= from && t.date <= to).map(t => { run = round2(run + sign * (t.debit - t.credit)); return { ...t, balance: run } })
  // aging of what is still open at the statement date
  const aging = { current: 0, d30: 0, d60: 0, d90: 0, over: 0 }
  const open = kind === 'customer'
    ? d.invoices.filter(i => i.customerId === partyId && invoiceBalance(i) > 0 && i.date <= to).map(i => ({ due: i.dueDate, bal: invoiceBalance(i) }))
    : d.bills.filter(b => b.supplierId === partyId && billBalance(b) > 0 && b.date <= to).map(b => ({ due: b.dueDate, bal: billBalance(b) }))
  for (const o of open) {
    const late = -daysBetween(to, o.due)
    if (late <= 0) aging.current += o.bal; else if (late <= 30) aging.d30 += o.bal; else if (late <= 60) aging.d60 += o.bal; else if (late <= 90) aging.d90 += o.bal; else aging.over += o.bal
  }
  for (const k of Object.keys(aging) as (keyof typeof aging)[]) aging[k] = round2(aging[k])
  const pdcHeld = round2(pdcsOf(d).filter(c => c.partyId === partyId && c.direction === (kind === 'customer' ? 'in' : 'out') && ['In hand', 'Deposited', 'Issued'].includes(c.status)).reduce((s, c) => s + c.amount, 0))
  return { opening, lines, closing: run, aging, pdcHeld, debits: round2(lines.reduce((s, l) => s + l.debit, 0)), credits: round2(lines.reduce((s, l) => s + l.credit, 0)) }
}
/** A plain-text email body for a statement, opened in the user's mail app. */
export function statementEmail(d: Data, partyId: string, from: string, to: string) {
  const c = d.customers.find(x => x.id === partyId)
  const s = statementOfAccount(d, 'customer', partyId, from, to)
  const f = (n: number) => 'AED ' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const overdue = round2(s.aging.d30 + s.aging.d60 + s.aging.d90 + s.aging.over)
  const subject = `Statement of account ${from} to ${to} · ${d.company.name}`
  const body = [`Dear ${c?.contact ?? 'Sir or Madam'},`, '', `Please find your statement of account with ${d.company.legalName} from ${from} to ${to}.`, '',
    `Opening balance: ${f(s.opening)}`, `Invoiced: ${f(s.debits)}`, `Paid and credited: ${f(s.credits)}`, `Balance due: ${f(s.closing)}`,
    overdue > 0 ? `Of which overdue: ${f(overdue)}` : 'Nothing is overdue. Thank you.', s.pdcHeld ? `Post-dated cheques with us: ${f(s.pdcHeld)}` : '', '',
    'The printed statement is attached. Please let us know if anything does not match your records.', '', `Accounts team, ${d.company.name}`, d.company.phone].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n')
  return { to: c?.email ?? '', subject, body, href: `mailto:${encodeURIComponent(c?.email ?? '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` }
}

/* ---------------- opening balances tool ---------------- */
export interface OpeningInput {
  date: string
  accounts: { account: string; debit: number; credit: number }[]
  invoices: { customerId: string; ref: string; date: string; dueDate: string; amount: number }[]
  bills: { supplierId: string; ref: string; date: string; dueDate: string; amount: number }[]
}
export function openingCheck(p: OpeningInput) {
  const ar = round2(p.invoices.reduce((s, i) => s + (i.amount || 0), 0)), ap = round2(p.bills.reduce((s, b) => s + (b.amount || 0), 0))
  const dr = round2(p.accounts.reduce((s, l) => s + (l.debit || 0), 0) + ar), cr = round2(p.accounts.reduce((s, l) => s + (l.credit || 0), 0) + ap)
  return { ar, ap, dr, cr, toEquity: round2(dr - cr) }
}
/** Post a company's balances on its go-live date: account balances, open customer invoices and open supplier bills; any difference goes to Opening Balance Equity. */
export function postOpeningBalances(d: Data, p: OpeningInput, by: string): OpeningBatch {
  if (!p.date) fail('Choose the go-live date.')
  const lines = p.accounts.filter(l => l.account && (l.debit || l.credit))
  for (const l of lines) {
    if ([ACC.ar, ACC.ap].includes(l.account as '1200')) fail('Enter receivables and payables as open invoices and bills, so they can be collected and paid one by one.')
    if (l.account === ACC.inventory) fail('Enter stock through Opening Stock, so each item has a quantity and cost.')
  }
  // rows added for every customer or supplier and left at zero (no number either) are skipped
  const invs = p.invoices.filter(i => i.ref.trim() || i.amount), bills = p.bills.filter(b => b.ref.trim() || b.amount)
  // party-wise: a customer's or supplier's whole opening amount may be entered as one line with no document number
  const autoRef = (code: string, n: number) => `OB-${code}${n > 1 ? `-${n}` : ''}`
  const seenRef = new Map<string, number>()
  for (const i of invs) { const c = d.customers.find(x => x.id === i.customerId) ?? fail(`Choose the customer for invoice ${i.ref || '(no number)'}.`); if (!(i.amount > 0)) fail(`Enter the amount ${c.name} owed${i.ref ? ` on ${i.ref}` : ''}.`); if (!i.ref.trim()) { const n = (seenRef.get(c.id) ?? 0) + 1; seenRef.set(c.id, n); i.ref = autoRef(c.code, n) } }
  for (const b of bills) { const sp = d.suppliers.find(x => x.id === b.supplierId) ?? fail(`Choose the supplier for bill ${b.ref || '(no number)'}.`); if (!(b.amount > 0)) fail(`Enter the amount owed to ${sp.name}${b.ref ? ` on ${b.ref}` : ''}.`); if (!b.ref.trim()) { const n = (seenRef.get(sp.id) ?? 0) + 1; seenRef.set(sp.id, n); b.ref = autoRef(sp.code, n) } }
  if (!lines.length && !invs.length && !bills.length) fail('Enter at least one balance.')
  const chk = openingCheck({ ...p, accounts: lines, invoices: invs, bills })
  const jl = [...lines.map(l => ({ account: l.account, debit: l.debit || 0, credit: l.credit || 0 }))]
  if (chk.ar) jl.push({ account: ACC.ar, debit: chk.ar, credit: 0 })
  if (chk.ap) jl.push({ account: ACC.ap, debit: 0, credit: chk.ap })
  if (chk.toEquity > 0) jl.push({ account: ACC.opening, debit: 0, credit: chk.toEquity }); else if (chk.toEquity < 0) jl.push({ account: ACC.opening, debit: -chk.toEquity, credit: 0 })
  const j = addJournal(d, { date: p.date, memo: `Opening balances at ${p.date}`, lines: jl }, true)
  const invoiceIds: string[] = [], billIds: string[] = []
  for (const i of invs) {
    const inv: Invoice = { id: uid('inv'), no: i.ref.trim(), date: i.date || p.date, dueDate: i.dueDate || i.date || p.date, customerId: i.customerId, branchId: 'BR-DXB', net: round2(i.amount), vat: 0, total: round2(i.amount), paid: 0, opening: true }
    d.invoices.push(inv); invoiceIds.push(inv.id)
  }
  for (const b of bills) {
    const bill: Bill = { id: uid('bill'), no: nextNo(d, 'BILL'), supplierRef: b.ref.trim(), date: b.date || p.date, dueDate: b.dueDate || b.date || p.date, supplierId: b.supplierId, branchId: 'BR-DXB', receiptIds: [], memo: 'Opening balance', net: round2(b.amount), vat: 0, total: round2(b.amount), paid: 0, opening: true }
    d.bills.push(bill); billIds.push(bill.id)
  }
  const batch: OpeningBatch = { id: uid('ob'), no: nextNo(d, 'OB'), date: p.date, by, postedOn: today(), journalId: j.id, invoiceIds, billIds }
  d.openingBatches = [...(d.openingBatches ?? []), batch]
  audit(d, by, batch.id, batch.no, 'Opening balances posted', `${lines.length} accounts, ${invs.length} invoices, ${bills.length} bills · equity AED ${chk.toEquity.toFixed(2)}`)
  return batch
}
/** Parse pasted rows "code or name, number, date, due date, amount" for open invoices or bills. */
export function parseOpeningRows(d: Data, kind: 'customer' | 'supplier', text: string) {
  const parties = kind === 'customer' ? d.customers : d.suppliers
  return text.split(/\r?\n/).map(r => r.split(/\t|,/).map(x => x.trim())).filter(c => c.length >= 3 && c.some(Boolean)).map(c => {
    const party = parties.find(p => p.code.toLowerCase() === c[0].toLowerCase() || p.name.toLowerCase() === c[0].toLowerCase())
    const amount = Number((c[4] ?? c[2]).replace(/[^\d.-]/g, ''))
    const row = { ref: c[1], date: c.length >= 5 ? c[2] : '', dueDate: c.length >= 5 ? c[3] : '', amount, partyId: party?.id ?? '' }
    return kind === 'customer' ? { customerId: row.partyId, ref: row.ref, date: row.date, dueDate: row.dueDate, amount } : { supplierId: row.partyId, ref: row.ref, date: row.date, dueDate: row.dueDate, amount }
  })
}

/* ---------------- demo data ---------------- */
/** An export customer (zero-rated), cheques in every state, and filed VAT returns for the past quarters. */
export function seedFinance(d: Data, T: string) {
  d.pdcs = []; d.vatReturns = []; d.ct = ctDefaults(); d.openingBatches = []
  // an export customer in Oman: invoices are zero-rated
  const exp = d.customers.find(c => c.vatTreatment === 'zero')
  if (exp) for (const [ago, lines] of [[44, [['FLD-50', 12], ['TUB-T8', 40]]], [16, [['FLD-50', 8], ['STL-100', 6]]]] as const) {
    try {
      const wh = 'WH-DXB-MAIN', ls = lines.map(([sku, qty]) => ({ sku, qty, price: d.items.find(i => i.sku === sku)?.price ?? 0 })).filter(l => l.price > 0)
      const so = createSO(d, { customerId: exp.id, wh, lines: ls, date: addDays(T, -ago - 3), by: 'u4' })
      deliverSO(d, so.id, addDays(T, -ago))
    } catch { /* not enough stock in this seed: skip */ }
  }
  // cheques from customers with open invoices: the customer with the most open on the day hands one over
  const plan: { recv: number; date: number; frac: number; end?: 'clear' | 'deposit' | 'bounce' }[] = [
    { recv: -24, date: -12, frac: 1, end: 'clear' }, { recv: -30, date: -20, frac: 0.7, end: 'bounce' }, { recv: -20, date: -2, frac: 0.6, end: 'deposit' },
    { recv: -18, date: 5, frac: 1 }, { recv: -10, date: 18, frac: 0.5 }, { recv: -6, date: 34, frac: 1 }, { recv: -3, date: -1, frac: 0.4 },
  ]
  const banks = ['Emirates NBD', 'ADCB', 'Mashreq', 'FAB', 'RAKBANK', 'Dubai Islamic Bank', 'Commercial Bank of Dubai']
  const used = new Set<string>()
  plan.forEach((p, k) => {
    const recv = addDays(T, p.recv)
    const openOf = (cid: string) => d.invoices.filter(i => i.customerId === cid && invoiceBalance(i) > 0 && i.date <= recv)
    const pick = d.customers.filter(c => !used.has(c.id) && c.stage === 'Customer').map(c => ({ c, due: round2(openOf(c.id).reduce((s, i) => s + invoiceBalance(i), 0)) })).sort((x, y) => y.due - x.due)[0]
    if (!pick || pick.due < 500) return
    used.add(pick.c.id)
    const c = receivePDC(d, { customerId: pick.c.id, chequeNo: String(104210 + k * 37), bankName: banks[k % banks.length], chequeDate: addDays(T, p.date), amount: Math.floor(pick.due * p.frac), date: recv, invoiceIds: openOf(pick.c.id).map(i => i.id) }, 'u2')
    if (p.end) depositPDC(d, c.id, c.chequeDate, 'u2')
    if (p.end === 'clear') clearPDC(d, c.id, addDays(c.chequeDate, 2), 'u2')
    if (p.end === 'bounce') bouncePDC(d, c.id, 'Insufficient funds', addDays(c.chequeDate, 2), 'u2', 105)
  })
  // cheques we issued to a local supplier
  for (const [k, sid, recv, dt] of [[0, 's3', -15, 10], [1, 's2', -8, 25]] as const) {
    const open = d.bills.filter(b => b.supplierId === sid && billBalance(b) > 0 && !b.hold && b.date <= addDays(T, recv))
    const due = round2(open.reduce((s, b) => s + billBalance(b), 0)); if (due < 500) continue
    issuePDC(d, { supplierId: sid, chequeNo: String(500120 + k), chequeDate: addDays(T, dt), amount: Math.floor(due * 0.8), date: addDays(T, recv), billIds: open.map(b => b.id) }, 'u2')
  }
  // file and pay the VAT returns of every quarter whose filing date has passed, oldest first
  const first = d.invoices.reduce((m, i) => (i.date < m ? i.date : m), T)
  const done = vatPeriods(T, 8).filter(p => p.to >= first && addDays(p.to, 28) < T).reverse()
  done.forEach(p => {
    const r = fileVatReturn(d, p.id, 'u2', addDays(p.to, 20))
    if (r.payable > 0) payVatReturn(d, r.id, ACC.bank, 'u2', addDays(p.to, 26))
  })
  // a little client entertainment, so the corporate tax add-back shows
  addJournal(d, { date: addDays(T, -30), memo: 'Client dinner, project handover', lines: [{ account: '6800', debit: 2400, credit: 0 }, { account: ACC.bank, debit: 0, credit: 2400 }] }, true)
  // the bank statement again: everything to 6 days ago is cleared, and the statement runs to yesterday
  const lines = bankLines(journalFor(buildIndex(d)), ACC.bank)
  const cleared = lines.filter(l => l.date <= addDays(T, -6)).map(l => l.key)
  const stmt = round2(lines.filter(l => l.date <= addDays(T, -1)).reduce((s, l) => s + l.debit - l.credit, 0))
  d.bankRecs = { ...d.bankRecs, [ACC.bank]: { statementDate: addDays(T, -1), statementBalance: stmt, cleared } }
  // last quarter is filed and the books are closed through the end of it
  const lastFiled = [...d.vatReturns].sort((a, b) => b.to.localeCompare(a.to))[0]
  if (lastFiled) d.company.lockDate = lastFiled.to
}
export { EMIRATES }
