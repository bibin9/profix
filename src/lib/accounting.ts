/* Double-entry ledger for the demo. Every entry is derived from the posted records, so the books always tie to the documents.
   Demo scope: simplified UAE VAT at 5%; foreign-currency documents are kept in AED at their own rate. */
import { lcEntries } from './lc'
import { fxTag } from './currency'
import type { Account, Bill, Data, Invoice, Payment } from './types'
import { PostingError, VAT_RATE, docFx, inheritFx, assertVatOpen, deliveriesOf, nextNo, type Index } from './engine'
import { addDays, daysBetween, fmtAED, round2, today, uid } from './util'
import { ADV_ACC, termsOnCreate } from './terms'
import { RETAINER_ACC } from './books'
import { groupById, isDirectExpense, rootOf } from './coa'

const fail = (msg: string): never => { throw new PostingError(msg) }

export const ACC = {
  bank: '1110', cash: '1120', ar: '1200', advances: '1260', inventory: '1300', transit: '1350', vatIn: '1410',
  ap: '2100', grni: '2150', vatOut: '2200', salaries: '2300', eosb: '2400',
  capital: '3000', opening: '3100', retained: '3200',
  sales: '4000', cogs: '5000', payroll: '6400', gratuity: '6410',
  pdcIn: '1270', pdcOut: '2160', vatDue: '2210', ctPayable: '2500', ctExpense: '6900', bankCharges: '6600',
} as const

export const CHART: Account[] = [
  { code: '1110', name: 'Emirates NBD Current Account', type: 'Asset', bank: true, system: true },
  { code: '1120', name: 'Petty Cash', type: 'Asset', bank: true, system: true },
  { code: '1130', name: 'Shop Till Cash', type: 'Asset', bank: true, system: true },
  { code: '1200', name: 'Accounts Receivable', type: 'Asset', system: true },
  { code: '1260', name: 'Staff Advances', type: 'Asset', system: true },
  { code: '1270', name: 'Post-Dated Cheques Received', type: 'Asset', system: true },
  { code: '1280', name: 'Advances to Suppliers', type: 'Asset', system: true },
  { code: '1300', name: 'Inventory', type: 'Asset', system: true },
  { code: '1350', name: 'Goods in Transit', type: 'Asset', system: true },
  { code: '1410', name: 'VAT Input (Recoverable)', type: 'Asset', system: true },
  { code: '1450', name: 'Prepaid Expenses', type: 'Asset', system: true },
  { code: '1500', name: 'Furniture & Warehouse Equipment', type: 'Asset' },
  { code: '1510', name: 'Delivery Vehicles', type: 'Asset' },
  { code: '1590', name: 'Accumulated Depreciation', type: 'Asset', system: true },
  { code: '2100', name: 'Accounts Payable', type: 'Liability', system: true },
  { code: '2150', name: 'Goods Received Not Invoiced', type: 'Liability', system: true },
  { code: '2160', name: 'Post-Dated Cheques Issued', type: 'Liability', system: true },
  { code: '2170', name: 'Advances from Customers', type: 'Liability', system: true },
  { code: '2200', name: 'VAT Output (Payable)', type: 'Liability', system: true },
  { code: '2210', name: 'VAT Due to FTA (filed returns)', type: 'Liability', system: true },
  { code: '2300', name: 'Salaries Payable', type: 'Liability', system: true },
  { code: '2310', name: 'Employee Expense Claims Payable', type: 'Liability', system: true },
  { code: '2400', name: 'End-of-Service Provision', type: 'Liability', system: true },
  { code: '2500', name: 'Corporate Tax Payable', type: 'Liability', system: true },
  { code: '3000', name: 'Share Capital', type: 'Equity', system: true },
  { code: '3100', name: 'Opening Balance Equity', type: 'Equity', system: true },
  { code: '3200', name: 'Retained Earnings', type: 'Equity', system: true },
  { code: '4000', name: 'Sales – Electrical Goods', type: 'Income', system: true },
  { code: '4050', name: 'Project & Service Income', type: 'Income', system: true },
  { code: '4060', name: 'Inter-company Income', type: 'Income', system: true },
  { code: '4100', name: 'Other Income', type: 'Income' },
  { code: '4200', name: 'Gain on Sale of Assets', type: 'Income', system: true },
  { code: '4300', name: 'Exchange Gain / (Loss), Realised', type: 'Income', system: true },
  { code: '4310', name: 'Exchange Gain / (Loss), Unrealised', type: 'Income', system: true },
  { code: '5000', name: 'Cost of Goods Sold', type: 'Expense', system: true },
  { code: '5200', name: 'Manufacturing Overhead Absorbed', type: 'Expense', system: true },
  { code: '5210', name: 'Manufacturing Variance', type: 'Expense', system: true },
  { code: '5100', name: 'Stock Adjustments (count differences)', type: 'Expense', system: true },
  { code: '5150', name: 'Stock Damage & Write-off', type: 'Expense', system: true },
  { code: '6100', name: 'Warehouse Rent', type: 'Expense' },
  { code: '6200', name: 'Freight & Logistics', type: 'Expense' },
  { code: '6300', name: 'Utilities (DEWA / SEWA / ADDC)', type: 'Expense' },
  { code: '6400', name: 'Salaries & Allowances', type: 'Expense', system: true },
  { code: '6410', name: 'End-of-Service Benefits', type: 'Expense', system: true },
  { code: '6420', name: 'Sales Commissions', type: 'Expense', system: true },
  { code: '6500', name: 'Visa & Labour Fees', type: 'Expense' },
  { code: '6600', name: 'Bank Charges', type: 'Expense' },
  { code: '6610', name: 'Cash Over / Short', type: 'Expense', system: true },
  { code: '6700', name: 'Office & Admin', type: 'Expense' },
  { code: '6750', name: 'Materials Consumed (site and showroom)', type: 'Expense' },
  { code: '6800', name: 'Entertainment', type: 'Expense' },
  { code: '6900', name: 'Corporate Tax (9%)', type: 'Expense', system: true },
  { code: '6950', name: 'Depreciation', type: 'Expense', system: true },
  { code: '6960', name: 'Loss on Sale of Assets', type: 'Expense', system: true },
  { code: '6970', name: 'Inter-company Charges', type: 'Expense', system: true },
]

export type SourceKind = 'po' | 'transfer' | 'so' | 'srn' | 'bill' | 'payment' | 'payroll' | 'journal' | 'opening' | 'pdc' | 'ste' | 'invoice' | 'wo' | 'sco' | 'advance' | 'cadvance' | 'lc' | 'prn' | 'claim'
export interface JournalLine { account: string; debit: number; credit: number; cc?: string; br?: string
  /** client notes 17 Dec: the customer or supplier of a receivable or payable line, and the line's own narration (server books) */
  party?: string; note?: string
  /** the amount as typed, on a journal entered in a foreign currency */ fx?: number }
/** Journal lines of one branch (server books tag each line with its branch); 'all' or untagged books keep every line. */
export function entriesForBranch(entries: JournalEntry[], branch: string): JournalEntry[] {
  if (!branch || branch === 'all' || !entries.some(e => e.lines.some(l => l.br))) return entries
  return entries.flatMap(e => { const lines = e.lines.filter(l => l.br === branch); return lines.length ? [{ ...e, lines }] : [] })
}
export interface JournalEntry { id: string; date: string; docNo: string; ref: string; memo: string; lines: JournalLine[]; source: { kind: SourceKind; id: string } | null; manual?: boolean; cc?: string
  /** entered in this foreign currency (a manual journal) */ currency?: string }

const L = (account: string, debit: number, credit = 0): JournalLine => ({ account, debit: round2(debit), credit: round2(credit) })

/** All journal entries, newest first. */
export function journalFor(idx: Index): JournalEntry[] {
  const out: JournalEntry[] = []
  const d = idx.data
  // on the server the books are what the server posted, not worked out again in the browser
  if (d.serverJournal) return d.serverJournal
  const costOf = (refNo: string) => idx.sorted.filter(m => m.refNo === refNo).reduce((s, m) => s + Math.abs(m.qty) * (idx.movCost.get(m.id) ?? 0), 0)
  for (const o of d.openings) {
    const v = round2(costOf(o.no))
    out.push({ id: o.id, date: o.date, docNo: o.no, ref: o.no, memo: 'Opening stock', source: { kind: 'opening', id: o.id }, lines: [L(ACC.inventory, v), L(ACC.opening, 0, v)] })
  }
  for (const po of d.pos) for (const r of po.receipts) {
    const net = round2(r.lines.reduce((s, l) => s + l.qty * (po.lines.find(x => x.sku === l.sku)?.cost ?? 0), 0))
    out.push({ id: r.id, date: r.date, docNo: po.no, ref: r.no, memo: `Goods received from ${idx.suppliers.get(po.supplierId)?.name}`, source: { kind: 'po', id: po.id }, lines: [L(ACC.inventory, net), L(ACC.grni, 0, net)] })
  }
  for (const r of d.purchaseReturns) {
    const sup = idx.suppliers.get(r.supplierId)?.name
    // billed: debit note reduces what we owe. Not billed yet: reduces goods received not invoiced.
    const lines = r.mode === 'debit-note' ? [L(ACC.ap, r.total), L(ACC.inventory, 0, r.net), L(ACC.vatIn, 0, r.vat)] : [L(ACC.grni, r.net), L(ACC.inventory, 0, r.net)]
    out.push({ id: r.id, date: r.date, docNo: r.no, ref: r.debitNoteNo, memo: `Returned to ${sup} · ${r.reason}`, source: { kind: 'po', id: r.poId }, lines })
  }
  for (const t of d.transfers) {
    if (t.dispatch) { const v = round2(costOf(t.dispatch.no)); out.push({ id: t.dispatch.id, date: t.dispatch.date, docNo: t.no, ref: t.dispatch.no, memo: `Dispatched to ${idx.whs.get(t.toWh)?.name}`, source: { kind: 'transfer', id: t.id }, lines: [L(ACC.transit, v), L(ACC.inventory, 0, v)] }) }
    for (const r of t.receipts) { const v = round2(costOf(r.no)); out.push({ id: r.id, date: r.date, docNo: t.no, ref: r.no, memo: `Received at ${idx.whs.get(t.toWh)?.name}`, source: { kind: 'transfer', id: t.id }, lines: [L(ACC.inventory, v), L(ACC.transit, 0, v)] }) }
  }
  for (const so of d.salesOrders) for (const dl of deliveriesOf(so)) {
    const inv = d.invoices.find(i => i.id === dl.invoiceId)
    const cogs = round2(costOf(dl.event.no))
    const lines: JournalLine[] = []
    // invoice first: the sale was booked on the invoice date (below); the delivery note only moves the cost
    if (inv && !inv.deliverLater) lines.push(L(ACC.ar, inv.total), L(ACC.sales, 0, inv.net), L(ACC.vatOut, 0, inv.vat))
    lines.push(L(ACC.cogs, cogs), L(ACC.inventory, 0, cogs))
    out.push({ id: dl.event.id, date: dl.event.date, docNo: so.no, ref: `${dl.event.no}${inv ? ' / ' + inv.no : ''}`, memo: `Delivered to ${idx.customers.get(so.customerId)?.name}`, source: { kind: 'so', id: so.id }, lines })
  }
  for (const inv of d.invoices) if (inv.deliverLater && inv.soId)
    out.push({ id: `${inv.id}-sale`, date: inv.date, docNo: d.salesOrders.find(s => s.id === inv.soId)?.no ?? inv.no, ref: inv.no, memo: `Invoiced to ${idx.customers.get(inv.customerId)?.name}${inv.deliveryNo ? '' : ' (goods to follow)'}`, source: { kind: 'so', id: inv.soId }, cc: inv.branchId,
      lines: [L(ACC.ar, inv.total), L(ACC.sales, 0, inv.net), L(ACC.vatOut, 0, inv.vat)] })
  for (const r of d.salesReturns ?? []) {
    // credit note: reverse the sale and its VAT; the goods go back into stock at the cost they left at
    const cost = round2(r.lines.reduce((s, l) => s + l.qty * l.cost, 0))
    out.push({ id: r.id, date: r.date, docNo: r.no, ref: r.creditNoteNo, memo: `Returned by ${idx.customers.get(r.customerId)?.name} · ${r.reason}`, source: { kind: 'srn', id: r.id },
      lines: [L(ACC.sales, r.net), L(ACC.vatOut, r.vat), L(ACC.ar, 0, r.total), L(ACC.inventory, cost), L(ACC.cogs, 0, cost)] })
  }
  for (const b of d.bills) {
    if (b.opening) continue // brought in by the opening balances journal
    const lines = [L(b.expenseAccount ?? ACC.grni, b.net), L(ACC.vatIn, b.vat), L(ACC.ap, 0, b.total)]
    // reverse charge: we account for the supplier's VAT ourselves, due and recoverable in the same return
    if (b.rcm) { const v = rcmVat(b); lines.splice(1, 1, L(ACC.vatIn, v), L(ACC.vatOut, 0, v)) }
    out.push({ id: b.id, date: b.date, docNo: b.no, ref: b.supplierRef, memo: `Bill from ${idx.suppliers.get(b.supplierId)?.name}${b.memo ? ' · ' + b.memo : ''}${b.rcm ? ' · reverse charge' : ''}`, source: { kind: 'bill', id: b.id }, lines })
  }
  for (const e of d.stockEntries ?? []) {
    // material issue: stock out at cost to the chosen account; receipt and count gains: into stock
    const v = round2(idx.sorted.filter(m => m.docId === e.id).reduce((s, m) => s + m.qty * (idx.movCost.get(m.id) ?? 0), 0))
    if (!v) continue
    const memo = `${e.purpose} · ${idx.whs.get(e.wh)?.name} · ${e.reason}`
    out.push({ id: e.id, date: e.date, docNo: e.no, ref: e.no, memo, source: { kind: 'ste', id: e.id }, lines: v > 0 ? [L(ACC.inventory, v), L(e.account, 0, v)] : [L(e.account, -v), L(ACC.inventory, 0, -v)] })
  }
  // production runs: components out and finished goods in at cost; operations are absorbed, rounding goes to variance
  for (const wo of d.workOrders ?? []) for (const e of wo.entries) {
    const mv = idx.sorted.filter(m => m.docId === wo.id && m.refNo === e.no)
    const mat = round2(mv.filter(m => m.qty < 0).reduce((s, m) => s - m.qty * (idx.movCost.get(m.id) ?? 0), 0))
    const fg = round2(mv.filter(m => m.qty > 0).reduce((s, m) => s + m.qty * (idx.movCost.get(m.id) ?? 0), 0))
    const varc = round2(fg - mat - e.opsCost)
    out.push({ id: e.id, date: e.date, docNo: wo.no, ref: e.no, memo: `Made ${e.qty} × ${wo.sku}`, source: { kind: 'wo', id: wo.id }, cc: idx.whs.get(wo.wh)?.branchId,
      lines: [L(ACC.inventory, fg), L(ACC.inventory, 0, mat), L('5200', 0, e.opsCost), ...(varc > 0 ? [L('5210', 0, varc)] : varc < 0 ? [L('5210', -varc)] : [])].filter(l => l.debit || l.credit) })
  }
  // subcontracting: our components used at the workshop, finished goods in at material plus the service charge
  for (const o of d.subcontractOrders ?? []) for (const r of o.receipts) {
    const mv = idx.sorted.filter(m => m.docId === o.id && m.refNo === r.no)
    const mat = round2(mv.filter(m => m.qty < 0).reduce((s, m) => s - m.qty * (idx.movCost.get(m.id) ?? 0), 0))
    const fg = round2(mv.filter(m => m.qty > 0).reduce((s, m) => s + m.qty * (idx.movCost.get(m.id) ?? 0), 0))
    const varc = round2(fg - mat - r.service)
    out.push({ id: r.id, date: r.date, docNo: o.no, ref: r.no, memo: `Subcontracted ${r.qty} × ${o.sku} received from ${idx.suppliers.get(o.supplierId)?.name}`, source: { kind: 'sco', id: o.id }, cc: idx.whs.get(o.wh)?.branchId,
      lines: [L(ACC.inventory, fg), L(ACC.inventory, 0, mat), L(ACC.grni, 0, r.service), ...(varc > 0 ? [L('5210', 0, varc)] : varc < 0 ? [L('5210', -varc)] : [])].filter(l => l.debit || l.credit) })
  }
  for (const c of d.pdcs ?? []) {
    const name = c.direction === 'in' ? idx.customers.get(c.partyId)?.name : idx.suppliers.get(c.partyId)?.name
    const src = { kind: 'pdc' as const, id: c.id }, ref = `Cheque ${c.chequeNo}`
    if (c.direction === 'in') {
      out.push({ id: c.id, date: c.receivedOn, docNo: c.no, ref, memo: `Post-dated cheque from ${name}, dated ${c.chequeDate}`, source: src, lines: [L(ACC.pdcIn, c.amount), L(ACC.ar, 0, c.amount)] })
      if (c.clearedOn) out.push({ id: c.id + '-clr', date: c.clearedOn, docNo: c.no, ref, memo: `Cheque cleared: ${name}`, source: src, lines: [L(c.bankAccount, c.amount), L(ACC.pdcIn, 0, c.amount)] })
      if (c.bouncedOn) out.push({ id: c.id + '-bnc', date: c.bouncedOn, docNo: c.no, ref, memo: `Cheque returned unpaid: ${name}${c.reason ? ' · ' + c.reason : ''}`, source: src, lines: [L(ACC.ar, c.amount), L(ACC.pdcIn, 0, c.amount)] })
    } else {
      out.push({ id: c.id, date: c.receivedOn, docNo: c.no, ref, memo: `Post-dated cheque to ${name}, dated ${c.chequeDate}`, source: src, lines: [L(ACC.ap, c.amount), L(ACC.pdcOut, 0, c.amount)] })
      if (c.clearedOn) out.push({ id: c.id + '-clr', date: c.clearedOn, docNo: c.no, ref, memo: `Cheque presented and paid: ${name}`, source: src, lines: [L(ACC.pdcOut, c.amount), L(c.bankAccount, 0, c.amount)] })
      if (c.cancelledOn) out.push({ id: c.id + '-cxl', date: c.cancelledOn, docNo: c.no, ref, memo: `Cheque cancelled: ${name}${c.reason ? ' · ' + c.reason : ''}`, source: src, lines: [L(ACC.pdcOut, c.amount), L(ACC.ap, 0, c.amount)] })
    }
  }
  for (const p of d.payments) {
    const party = p.kind === 'receipt' || p.kind === 'refund' ? idx.customers.get(p.partyId)?.name : p.kind === 'supplier' ? idx.suppliers.get(p.partyId)?.name : 'Staff (WPS)'
    const lines = p.kind === 'receipt' ? [L(p.bankAccount, p.amount), L(ACC.ar, 0, p.amount)] : p.kind === 'refund' ? [L(ACC.ar, p.amount), L(p.bankAccount, 0, p.amount)] : p.kind === 'supplier' ? [L(ACC.ap, p.amount), L(p.bankAccount, 0, p.amount)] : [L(ACC.salaries, p.amount), L(p.bankAccount, 0, p.amount)]
    out.push({ id: p.id, date: p.date, docNo: p.no, ref: p.ref, memo: `${p.kind === 'receipt' ? 'Receipt from' : p.kind === 'refund' ? 'Refund to' : p.kind === 'supplier' ? 'Payment to' : 'Salary transfer:'} ${party}`, source: { kind: 'payment', id: p.id }, lines })
  }
  for (const a of d.customerAdvances ?? []) {
    const name = d.customers.find(c => c.id === a.customerId)?.name ?? ''
    out.push({ id: a.id, date: a.date, docNo: a.no, ref: a.ref, memo: `Advance received from ${name}`, source: { kind: 'cadvance', id: a.id }, lines: [L(a.bankAccount, a.amount), L(RETAINER_ACC, 0, a.amount)] })
    for (const x of a.applied) out.push({ id: x.id, date: x.date, docNo: a.no, ref: d.invoices.find(i => i.id === x.invoiceId)?.no ?? '', memo: `Advance applied to invoice: ${name}`, source: { kind: 'cadvance', id: a.id }, lines: [L(RETAINER_ACC, x.amount), L(ACC.ar, 0, x.amount)] })
    for (const x of a.refunds) out.push({ id: x.id, date: x.date, docNo: a.no, ref: x.reason, memo: `Advance refunded to ${name}`, source: { kind: 'cadvance', id: a.id }, lines: [L(RETAINER_ACC, x.amount), L(x.bankAccount, 0, x.amount)] })
  }
  for (const a of d.supplierAdvances ?? []) {
    const name = idx.suppliers.get(a.supplierId)?.name ?? a.supplierId
    out.push({ id: a.id, date: a.date, docNo: a.no, ref: a.note, memo: `Advance paid to ${name}`, source: { kind: 'advance', id: a.id }, lines: [L(ADV_ACC, a.amount), L(a.bankAccount, 0, a.amount)] })
    for (const r of a.recoveries) out.push({ id: r.id, date: r.date, docNo: a.no, ref: d.bills.find(b => b.id === r.billId)?.no ?? '', memo: `Advance recovered from bill: ${name}`, source: { kind: 'advance', id: a.id }, lines: [L(ACC.ap, r.amount), L(ADV_ACC, 0, r.amount)] })
  }
  for (const r of d.payrolls) {
    if (r.status === 'Draft' || !r.approvedOn) continue
    const gross = round2(r.lines.reduce((s, l) => s + l.gross, 0)), net = round2(r.lines.reduce((s, l) => s + l.net, 0))
    const adv = round2(r.lines.reduce((s, l) => s + l.advanceDeduction, 0)), eosb = round2(r.lines.reduce((s, l) => s + l.gratuityAccrual, 0))
    // salary cost is split by the branch each employee works at, so each cost centre carries its own people
    const byBranch = new Map<string, { gross: number; eosb: number }>()
    for (const l of r.lines) { const b = d.employees.find(e => e.id === l.empId)?.branchId ?? 'HO'; const x = byBranch.get(b) ?? { gross: 0, eosb: 0 }; x.gross += l.gross; x.eosb += l.gratuityAccrual; byBranch.set(b, x) }
    // commission is a selling cost: it goes to its own account, by branch like salaries
    const comm = new Map<string, number>()
    for (const l of r.lines) if (l.commission) { const b = d.employees.find(e => e.id === l.empId)?.branchId ?? 'HO'; comm.set(b, (comm.get(b) ?? 0) + l.commission); const x = byBranch.get(b)!; x.gross -= l.commission }
    const lines: JournalLine[] = [...byBranch].map(([b, x]) => ({ ...L(ACC.payroll, round2(x.gross)), cc: b }))
    for (const [b, v] of comm) lines.push({ ...L('6420', round2(v)), cc: b })
    lines.push(L(ACC.salaries, 0, net))
    if (adv) lines.push(L(ACC.advances, 0, adv))
    if (round2(gross - net - adv)) lines.push(L(ACC.salaries, 0, round2(gross - net - adv)))
    if (eosb) { for (const [b, x] of byBranch) if (x.eosb) lines.push({ ...L(ACC.gratuity, x.eosb), cc: b }); lines.push(L(ACC.eosb, 0, eosb)) }
    // keep the entry exactly balanced after splitting
    const diff = round2(lines.reduce((s2, l) => s2 + l.debit - l.credit, 0)); if (diff) lines[0] = { ...lines[0], debit: round2(lines[0].debit - diff) }
    out.push({ id: r.id, date: r.approvedOn, docNo: r.no, ref: r.month, memo: `Payroll ${monthName(r.month)} · ${r.lines.length} employees`, source: { kind: 'payroll', id: r.id }, lines })
  }
  // invoices raised from projects and service calls: income without a delivery
  for (const inv of d.invoices) if (!inv.soId && (inv.projectId || inv.serviceId || inv.interco))
    out.push({ id: inv.id, date: inv.date, docNo: inv.no, ref: inv.no, memo: `${inv.interco ? 'Inter-company' : inv.projectId ? 'Project' : 'Service'} invoice to ${idx.customers.get(inv.customerId)?.name}`, source: { kind: 'invoice', id: inv.id }, cc: inv.branchId,
      lines: [L(ACC.ar, inv.total), L(inv.interco ? '4060' : '4050', 0, inv.net), ...(inv.vat ? [L(ACC.vatOut, 0, inv.vat)] : [])] })
  for (const e of lcEntries(d)) out.push(e)
  for (const j of d.journals) out.push({ id: j.id, date: j.date, docNo: j.no, ref: j.no, memo: j.memo, source: { kind: 'journal', id: j.id }, ...(j.fx ? { currency: j.fx.currency } : {}), lines: j.fx ? j.lines.map((l, i) => ({ ...l, fx: (j.fx!.lines[i]?.debit ?? 0) + (j.fx!.lines[i]?.credit ?? 0) })) : j.lines, manual: !j.auto, cc: j.costCentre })
  // cost centre of each entry: the branch of the document behind it
  const whBranch = (wh?: string) => d.warehouses.find(w => w.id === wh)?.branchId
  for (const e of out) {
    if (e.cc || !e.source) continue
    const id = e.source.id
    e.cc = e.source.kind === 'so' ? whBranch(d.salesOrders.find(x => x.id === id)?.wh)
      : e.source.kind === 'srn' ? whBranch((d.salesReturns ?? []).find(x => x.id === id)?.wh)
      : e.source.kind === 'bill' ? d.bills.find(x => x.id === id)?.branchId
      : e.source.kind === 'po' ? whBranch(d.pos.find(x => x.id === id)?.wh)
      : e.source.kind === 'ste' ? whBranch((d.stockEntries ?? []).find(x => x.id === id)?.wh) : undefined
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id.localeCompare(a.id)))
}

export const monthName = (ym: string) => new Date(ym + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/* ---------------- ledger views ---------------- */
export interface Balance { code: string; name: string; type: Account['type']; debit: number; credit: number; net: number }
/** Debit and credit totals per account for entries dated from..to (inclusive). */
export function balances(idx: Index, entries: JournalEntry[], from: string | null, to: string): Map<string, Balance> {
  const acc = new Map(idx.data.accounts.map(a => [a.code, a]))
  const m = new Map<string, Balance>()
  for (const e of entries) {
    if (e.date > to || (from && e.date < from)) continue
    for (const l of e.lines) {
      const a = acc.get(l.account)
      const b = m.get(l.account) ?? { code: l.account, name: a?.name ?? l.account, type: a?.type ?? 'Asset', debit: 0, credit: 0, net: 0 }
      b.debit += l.debit; b.credit += l.credit; b.net = round2(b.debit - b.credit); m.set(l.account, b)
    }
  }
  for (const b of m.values()) { b.debit = round2(b.debit); b.credit = round2(b.credit) }
  return m
}
export const isDebitNature = (t: Account['type']) => t === 'Asset' || t === 'Expense'

export function trialBalance(idx: Index, entries: JournalEntry[], asOf: string) {
  const b = balances(idx, entries, null, asOf)
  const rows = idx.data.accounts.map(a => {
    const x = b.get(a.code); const net = x?.net ?? 0
    return { code: a.code, name: a.name, type: a.type, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 }
  }).filter(r => r.debit || r.credit)
  const dr = round2(rows.reduce((s, r) => s + r.debit, 0)), cr = round2(rows.reduce((s, r) => s + r.credit, 0))
  return { rows, dr, cr, balanced: Math.abs(dr - cr) < 0.01 }
}

/** Income outside trading (other income, exchange gains and losses, discounts received: 4100 and up), as the server's P&L shows it. With
 *  no group chosen, an account an item keeps its sales on is trading whatever its code. */
export const isOtherIncome = (d: Data, a: Account) => {
  if (a.type !== 'Income') return false
  // a group chosen for it decides (Sales Accounts and Direct Incomes are trading); without one, its code does
  const g = groupById(d, a.groupId)
  return g?.type === 'Income' ? !['g-sales', 'g-direct-inc'].includes(rootOf(d, g.id)?.id ?? '') : a.code >= '4100' && !a.itemUse?.some(k => k === 'sales' || k === 'sales_return')
}
export function profitAndLoss(idx: Index, entries: JournalEntry[], from: string, to: string, o: { otherIncome?: boolean } = {}) {
  const b = balances(idx, entries, from, to)
  const pick = (t: Account['type']) => idx.data.accounts.filter(a => a.type === t).map(a => ({ code: a.code, name: a.name, amount: round2(t === 'Income' ? -(b.get(a.code)?.net ?? 0) : b.get(a.code)?.net ?? 0) })).filter(r => r.amount)
  const allIncome = pick('Income'), exp = pick('Expense')
  // with otherIncome, non-trading income comes below gross profit (server build); otherwise all income is revenue (demo)
  const outside = new Set(o.otherIncome ? idx.data.accounts.filter(a => isOtherIncome(idx.data, a)).map(a => a.code) : [])
  const other = allIncome.filter(r => outside.has(r.code)), income = allIncome.filter(r => !outside.has(r.code))
  // cost of sales: accounts under Purchase Accounts or Direct Expenses (by default every 5xxx account)
  const direct = new Set(idx.data.accounts.filter(a => isDirectExpense(idx.data, a)).map(a => a.code))
  const cogs = exp.filter(r => direct.has(r.code)), opex = exp.filter(r => !direct.has(r.code))
  const sum = (a: { amount: number }[]) => round2(a.reduce((s, r) => s + r.amount, 0))
  const revenue = sum(income), cost = sum(cogs), gross = round2(revenue - cost), otherTotal = sum(other), op = sum(opex), net = round2(gross + otherTotal - op)
  return { income, cogs, opex, revenue, cost, gross, op, net, other, otherTotal }
}

export function balanceSheet(idx: Index, entries: JournalEntry[], asOf: string) {
  const b = balances(idx, entries, null, asOf)
  const pick = (t: Account['type']) => idx.data.accounts.filter(a => a.type === t).map(a => ({ code: a.code, name: a.name, amount: round2((isDebitNature(t) ? 1 : -1) * (b.get(a.code)?.net ?? 0)) })).filter(r => r.amount)
  const assets = pick('Asset'), liabilities = pick('Liability'), equity = pick('Equity')
  // Profit not yet closed to retained earnings
  let earnings = 0
  for (const a of idx.data.accounts) if (a.type === 'Income' || a.type === 'Expense') earnings -= b.get(a.code)?.net ?? 0
  earnings = round2(earnings)
  const sum = (a: { amount: number }[]) => round2(a.reduce((s, r) => s + r.amount, 0))
  const ta = sum(assets), tl = sum(liabilities), te = round2(sum(equity) + earnings)
  return { assets, liabilities, equity, earnings, ta, tl, te, balanced: Math.abs(ta - tl - te) < 0.01 }
}

/** Two numbers of one series, like JV-2026-00012 and JV-2026-00013: the same text before the last dash. */
const series = (no: string) => { const i = no.lastIndexOf('-'); return i < 0 ? '' : no.slice(0, i) }
/** Oldest first. Entries of the same day keep the order they were posted in: on the server every entry has a journal
 *  number in one running series, so the lower number came first (UAT retest 11 Dec: a payment showed a balance
 *  worked out before the receipt that came in earlier that day). Other entries fall back to their id, as before. */
export function postingOrder(a: JournalEntry, b: JournalEntry) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (a.docNo && b.docNo && a.docNo !== b.docNo && series(a.docNo) && series(a.docNo) === series(b.docNo))
    return a.docNo.localeCompare(b.docNo, 'en', { numeric: true })
  return a.id.localeCompare(b.id)
}

/** The journal entries of one or more documents, for a panel's Finance posting card, oldest first in posting order (round 3:
 *  a payment showed above the bill it pays, because the entries came in the order they were stored). */
export function postingsOf(entries: JournalEntry[], ids: Iterable<string>): JournalEntry[] {
  const set = new Set(ids)
  return entries.filter(e => !!e.source?.id && set.has(e.source.id)).sort(panelPostingOrder)
}

/** Round 8 item 15: a panel's postings (invoice, bill, payment) by date, then number: the journal number where both have one
 *  of the same series (the order they were posted in), else the number shown on the card (BILL-… before PAY-…, numbers
 *  compared as numbers); only then the id. The ledgers keep postingOrder as it is. */
export function panelPostingOrder(a: JournalEntry, b: JournalEntry): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (a.docNo && b.docNo && a.docNo !== b.docNo && series(a.docNo) && series(a.docNo) === series(b.docNo))
    return a.docNo.localeCompare(b.docNo, 'en', { numeric: true })
  const an = a.ref || a.docNo, bn = b.ref || b.docNo
  if (an && bn && an !== bn) return an.localeCompare(bn, 'en', { numeric: true })
  return a.id.localeCompare(b.id)
}

/** Lines posted to one account, oldest first, with a running balance (debit positive). */
export function ledgerFor(entries: JournalEntry[], account: string, from: string, to: string) {
  let opening = 0
  const lines: { id: string; date: string; docNo: string; ref: string; memo: string; debit: number; credit: number; balance: number; source: JournalEntry['source']; br?: string; cc?: string }[] = []
  const asc = [...entries].sort(postingOrder)
  for (const e of asc) for (const l of e.lines) {
    if (l.account !== account) continue
    if (e.date < from) { opening += l.debit - l.credit; continue }
    if (e.date > to) continue
    lines.push({ id: e.id + '|' + lines.length, date: e.date, docNo: e.docNo, ref: e.ref, memo: e.memo, debit: l.debit, credit: l.credit, balance: 0, source: e.source, br: l.br, cc: l.cc ?? e.cc })
  }
  let run = round2(opening)
  for (const x of lines) { run = round2(run + x.debit - x.credit); x.balance = run }
  return { opening: round2(opening), lines, closing: run }
}

/* ---------------- VAT 201 (UAE): boxes 1 to 14 ---------------- */
export const DEMO_BRANCH_EMIRATE: Record<string, string> = { 'BR-DXB': 'Dubai', 'BR-SHJ': 'Sharjah', 'BR-AUH': 'Abu Dhabi' }
export const EMIRATES = ['Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah']
/** VAT we self-account on a reverse charge bill. */
export const rcmVat = (b: Bill) => round2(b.net * VAT_RATE)
export function vatSummary(idx: Index, from: string, to: string) {
  const byEmirate = new Map<string, { net: number; vat: number }>()
  const inP = (dt: string) => dt >= from && dt <= to
  let zeroNet = 0
  for (const i of idx.data.invoices) {
    if (!inP(i.date) || i.opening) continue
    if (i.zeroRated) { zeroNet += i.net; continue }
    const e = DEMO_BRANCH_EMIRATE[i.branchId] ?? 'Dubai'; const x = byEmirate.get(e) ?? { net: 0, vat: 0 }
    x.net += i.net; x.vat += i.vat; byEmirate.set(e, x)
  }
  // credit notes reduce output VAT in the emirate of the original sale
  for (const r of idx.data.salesReturns ?? []) {
    if (!inP(r.date)) continue
    const inv = idx.data.invoices.find(i => i.id === r.invoiceId)
    if (inv?.zeroRated) { zeroNet -= r.net; continue }
    const e = DEMO_BRANCH_EMIRATE[inv?.branchId ?? ''] ?? 'Dubai'; const x = byEmirate.get(e) ?? { net: 0, vat: 0 }
    x.net -= r.net; x.vat -= r.vat; byEmirate.set(e, x)
  }
  let stdNet = 0, stdVat = 0, rcGoodsNet = 0, rcSvcNet = 0
  for (const b of idx.data.bills) {
    if (!inP(b.date) || b.opening) continue
    if (b.rcm === 'goods') rcGoodsNet += b.net; else if (b.rcm === 'services') rcSvcNet += b.net; else { stdNet += b.net; stdVat += b.vat }
  }
  // debit notes to suppliers reduce recoverable VAT
  for (const r of idx.data.purchaseReturns) if (inP(r.date) && r.mode === 'debit-note') { stdNet -= r.net; stdVat -= r.vat }
  const emirates = EMIRATES.map(e => ({ emirate: e, net: round2(byEmirate.get(e)?.net ?? 0), vat: round2(byEmirate.get(e)?.vat ?? 0) }))
  const box1Net = emirates.reduce((s, e) => s + e.net, 0), box1Vat = emirates.reduce((s, e) => s + e.vat, 0)
  const box3 = { net: round2(rcSvcNet), vat: round2(rcSvcNet * VAT_RATE) }, box6 = { net: round2(rcGoodsNet), vat: round2(rcGoodsNet * VAT_RATE) }
  const box4 = round2(zeroNet), box5 = 0
  const box9 = { net: round2(stdNet), vat: round2(stdVat) }, box10 = { net: round2(rcSvcNet + rcGoodsNet), vat: round2(box3.vat + box6.vat) }
  const outNet = round2(box1Net + box3.net + box4 + box5 + box6.net), outVat = round2(box1Vat + box3.vat + box6.vat)
  const inNet = round2(box9.net + box10.net), inVat = round2(box9.vat + box10.vat)
  return { emirates, box3, box4, box5, box6, box9, box10, outNet, outVat, inNet, inVat, payable: round2(outVat - inVat) }
}
/** The demo's documents behind one box of the return, by the rules of vatSummary above, so they add up to the box (26 Dec). */
export function vatBoxDocs(idx: Index, from: string, to: string, box: string, emirate?: string): { doc: 'invoice' | 'credit-note' | 'bill' | 'purchase-return'; id: string; no: string; date: string; party: string; branch: string; net: number; vat: number }[] {
  const out: ReturnType<typeof vatBoxDocs> = []
  const inP = (dt: string) => dt >= from && dt <= to
  const brName = (id: string) => idx.data.branches.find(b => b.id === id)?.name ?? ''
  const sales = (zero: boolean, em: string) => (box === '4' && zero) || (box === '1' && !zero && em === emirate) || box === '8'
  for (const i of idx.data.invoices) if (inP(i.date) && !i.opening && sales(!!i.zeroRated, DEMO_BRANCH_EMIRATE[i.branchId] ?? 'Dubai'))
    out.push({ doc: 'invoice', id: i.id, no: i.no, date: i.date, party: idx.customers.get(i.customerId)?.name ?? '', branch: brName(i.branchId), net: i.net, vat: i.zeroRated ? 0 : i.vat })
  for (const r of idx.data.salesReturns ?? []) {
    const inv = idx.data.invoices.find(i => i.id === r.invoiceId)
    if (inP(r.date) && sales(!!inv?.zeroRated, DEMO_BRANCH_EMIRATE[inv?.branchId ?? ''] ?? 'Dubai'))
      out.push({ doc: 'credit-note', id: r.id, no: r.no, date: r.date, party: idx.customers.get(inv?.customerId ?? '')?.name ?? '', branch: brName(inv?.branchId ?? ''), net: -r.net, vat: inv?.zeroRated ? 0 : -r.vat })
  }
  for (const b of idx.data.bills) {
    const hit = b.rcm === 'services' ? ['3', '8', '10', '11'].includes(box) : b.rcm === 'goods' ? ['6', '8', '10', '11'].includes(box) : box === '9' || box === '11'
    if (inP(b.date) && !b.opening && hit) out.push({ doc: 'bill', id: b.id, no: b.no, date: b.date, party: idx.suppliers.get(b.supplierId)?.name ?? '', branch: '', net: b.net, vat: b.rcm ? rcmVat(b) : b.vat })
  }
  if (box === '9' || box === '11') for (const r of idx.data.purchaseReturns) if (inP(r.date) && r.mode === 'debit-note')
    out.push({ doc: 'purchase-return', id: r.id, no: r.no, date: r.date, party: idx.suppliers.get(idx.data.pos.find(p => p.id === r.poId)?.supplierId ?? '')?.name ?? '', branch: '', net: -r.net, vat: -r.vat })
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
}
/** Calendar quarters (demo tax periods) up to today. */
export function vatPeriods(asOf: string, n = 4) {
  const [y, m] = asOf.split('-').map(Number)
  const q = Math.floor((m - 1) / 3)
  const out: { id: string; label: string; from: string; to: string }[] = []
  for (let i = 0; i < n; i++) {
    const qq = q - i, yy = y + Math.floor(qq / 4), qi = ((qq % 4) + 4) % 4
    const from = `${yy}-${String(qi * 3 + 1).padStart(2, '0')}-01`
    const end = new Date(Date.UTC(yy, qi * 3 + 3, 0)).toISOString().slice(0, 10)
    out.push({ id: `${yy}Q${qi + 1}`, label: `Q${qi + 1} ${yy} (${['Jan–Mar', 'Apr–Jun', 'Jul–Sep', 'Oct–Dec'][qi]})`, from, to: end })
  }
  return out
}

/* ---------------- AP: bills and supplier payments ---------------- */
export const billBalance = (b: Bill) => round2(b.total - b.paid - (b.credits ?? 0))
/**
 * A bill's status in the payables list and on its panel (UAT 11 Dec, 5e): a bill with part of it paid (or set off by a debit
 * note) says Partly paid, as an invoice does, not Open; past its due date, Partly paid, overdue. A bill nobody has paid stays
 * Open (or Overdue); one with nothing left to pay is Paid.
 */
export function billStatus(b: Pick<Bill, 'total' | 'paid' | 'credits' | 'dueDate'>, on: string): 'Paid' | 'Partly paid' | 'Partly paid, overdue' | 'Overdue' | 'Open' {
  const bal = round2(b.total - b.paid - (b.credits ?? 0))
  if (bal <= 0) return 'Paid'
  if (b.paid > 0.004 || (b.credits ?? 0) > 0.004) return b.dueDate < on ? 'Partly paid, overdue' : 'Partly paid'
  return b.dueDate < on ? 'Overdue' : 'Open'
}
/** What a bill pays for, in words (review 11 Dec, problem 15): the order or receipt it bills, goods bought straight on the
 *  bill (they come into stock), or an expense. A bill without an order is only an expense when it has no item lines. */
/** 15 Dec: every purchase order a bill is for, the first one first (a bill over several orders keeps them all in poIds). */
export const billPoIds = (b: Pick<Bill, 'poId' | 'poIds'>): string[] => [...new Set([b.poId, ...(b.poIds ?? [])].filter((x): x is string => !!x))]
/** The bill is for this order, alone or with others. */
export const billCoversPo = (b: Pick<Bill, 'poId' | 'poIds'>, poId: string) => b.poId === poId || !!b.poIds?.includes(poId)
export function billSourceLabel(b: Bill, poNo?: string): string {
  if (b.poId) return poNo ?? 'Purchase order'
  switch (b.source) {
    case 'receipt': return b.receiptNo ?? 'Goods receipt'
    case 'goods': return 'Goods bought on the bill'
    case 'mixed': return 'Goods and expenses'
    case 'order': return poNo ?? 'Purchase order'
    default: return 'Expense'
  }
}
/** Receipts on a PO that no bill covers yet. */
/** Goods receipts on purchase orders that no bill covers yet, oldest first: what makes up 'Received, not yet billed'. */
export function waitingReceipts(idx: Index, asOf: string) {
  const billed = new Set(idx.data.bills.flatMap(b => b.receiptIds))
  const out: { id: string; no: string; date: string; poId: string; poNo: string; supplierId: string; value: number }[] = []
  for (const po of idx.data.pos) for (const r of po.receipts) if (!billed.has(r.id) && !r.billed && r.date <= asOf)
    out.push({ id: r.id, no: r.no, date: r.date, poId: po.id, poNo: po.no, supplierId: po.supplierId, value: r.lines.reduce((s, l) => s + l.qty * (po.lines.find(x => x.sku === l.sku)?.cost ?? 0), 0) })
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
}
export function unbilledReceipts(d: Data, poId: string) {
  const po = d.pos.find(p => p.id === poId); if (!po) return []
  // the receipt's own mark first: the server marks what is billed, and a list of 500 orders must not read every bill for each
  // of them (performance report 24 Dec: 2 seconds on Home with 11,000 bills)
  const open = po.receipts.filter(r => !r.billed)
  if (!open.length) return []
  const billed = new Set<string>()
  for (const b of d.bills) for (const id of b.receiptIds) billed.add(id)
  return open.filter(r => !billed.has(r.id))
}
export function createBillFromPO(d: Data, poId: string, p: { supplierRef: string; date?: string; receiptIds?: string[]; supplierTotal?: number }): Bill {
  const po = d.pos.find(x => x.id === poId) ?? fail('Purchase order not found.')
  const open = unbilledReceipts(d, poId).filter(r => !p.receiptIds || p.receiptIds.includes(r.id))
  if (!open.length) fail(`Every goods receipt on ${po.no} is already billed.`)
  if (!p.supplierRef.trim()) fail("Enter the supplier's invoice number.")
  if (d.bills.some(b => b.supplierId === po.supplierId && b.supplierRef.trim().toLowerCase() === p.supplierRef.trim().toLowerCase())) fail(`Supplier invoice ${p.supplierRef} is already recorded. Duplicate bill blocked.`)
  // goods already returned before billing are left off the bill
  const prns = d.purchaseReturns.filter(r => r.poId === poId && r.mode === 'before-bill' && !r.billId)
  const returned = round2(prns.reduce((s, r) => s + r.net, 0))
  const net = round2(open.reduce((s, r) => s + r.lines.reduce((t, l) => t + l.qty * (po.lines.find(x => x.sku === l.sku)?.cost ?? 0), 0), 0) - returned)
  if (net <= 0) fail(`Everything received on ${po.no} has been returned. There is nothing to bill.`)
  const sup = d.suppliers.find(s => s.id === po.supplierId)
  const rcm = sup?.vatTreatment === 'overseas'
  const vat = rcm ? 0 : round2(net * VAT_RATE)
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The bill')
  const terms = sup?.creditDays ?? 30
  const bill: Bill = { id: uid('bill'), no: nextNo(d, 'BILL'), supplierRef: p.supplierRef.trim(), date, dueDate: addDays(date, terms), supplierId: po.supplierId,
    branchId: d.warehouses.find(w => w.id === po.wh)?.branchId ?? 'BR-DXB', poId, receiptIds: open.map(r => r.id), memo: po.no + (returned ? ` less returns ${prns.map(r => r.no).join(', ')}` : ''), net, vat, total: round2(net + vat), paid: 0, ...(rcm ? { rcm: 'goods' as const } : {}), ...inheritFx(po, fxTag(d, sup, date)) }
  termsOnCreate(d, bill, sup)
  for (const r of prns) { r.billId = bill.id; r.applied = 0 }
  // three-way match: compare the supplier's own invoice total with PO price × quantity received
  if (p.supplierTotal !== undefined && p.supplierTotal > 0) {
    bill.supplierTotal = round2(p.supplierTotal)
    const diff = round2(bill.supplierTotal - bill.total)
    if (Math.abs(diff) > Math.max(1, bill.total * 0.005)) bill.hold = `Supplier invoice AED ${bill.supplierTotal.toFixed(2)} does not match PO price × received quantity AED ${bill.total.toFixed(2)} (difference AED ${diff.toFixed(2)})`
  }
  d.bills.push(bill)
  return bill
}
export function createExpenseBill(d: Data, p: { supplierId: string; supplierRef: string; account: string; net: number; date?: string; memo: string; branchId?: string; fx?: { currency: string; rate?: number } }): Bill {
  if (!d.suppliers.find(s => s.id === p.supplierId)) fail('Choose a supplier.')
  if (!d.accounts.find(a => a.code === p.account && a.type !== 'Income')) fail('Choose an expense or asset account.')
  if (!(p.net > 0)) fail('Enter an amount above zero.')
  if (!p.supplierRef.trim()) fail("Enter the supplier's invoice number.")
  if (d.bills.some(b => b.supplierId === p.supplierId && b.supplierRef.trim().toLowerCase() === p.supplierRef.trim().toLowerCase())) fail(`Supplier invoice ${p.supplierRef} is already recorded. Duplicate bill blocked.`)
  const sup = d.suppliers.find(s => s.id === p.supplierId)
  const rcm = sup?.vatTreatment === 'overseas'
  const date = p.date ?? today(); const net = round2(p.net); const vat = rcm ? 0 : round2(net * VAT_RATE)
  assertVatOpen(d, date, 'The bill')
  const terms = sup?.creditDays ?? 30
  const bill: Bill = { id: uid('bill'), no: nextNo(d, 'BILL'), supplierRef: p.supplierRef.trim(), date, dueDate: addDays(date, terms), supplierId: p.supplierId, branchId: p.branchId ?? 'BR-DXB',
    receiptIds: [], expenseAccount: p.account, memo: p.memo.trim(), net, vat, total: round2(net + vat), paid: 0, ...(rcm ? { rcm: 'services' as const } : {}), ...(p.fx ? docFx(p.fx) : fxTag(d, sup, date)) }
  termsOnCreate(d, bill, sup)
  d.bills.push(bill)
  return bill
}
const bankOk = (d: Data, code: string) => d.accounts.find(a => a.code === code && a.bank) ?? fail('Choose a bank or cash account.')
/** Pay one or more bills of a supplier, oldest due first. */
/** Amounts chosen per document (17 Dec): each must be open on that document, and together they make up the amount. */
function explicitAllocations<T extends { no: string }>(rows: { id: string; amount: number }[], amount: number, find: (id: string) => T | undefined, open: (doc: T) => number, apply: (doc: T, amount: number) => void) {
  const seen = new Set<string>(); let sum = 0
  const picked = rows.map(r => {
    if (seen.has(r.id)) fail('A document is listed twice.')
    seen.add(r.id)
    const doc = find(r.id) ?? fail('A document picked is not open for this party.')
    const a = round2(r.amount)
    if (!(a > 0)) fail(`Enter an amount above zero for ${doc.no}.`)
    if (a > open(doc) + 0.001) fail(`${doc.no} has only AED ${open(doc).toFixed(2)} open; AED ${a.toFixed(2)} was entered.`)
    sum = round2(sum + a)
    return { doc, a }
  })
  if (Math.abs(sum - round2(amount)) > 0.005) fail(`The amounts per document add up to AED ${sum.toFixed(2)}, not the AED ${round2(amount).toFixed(2)} entered.`)
  for (const { doc, a } of picked) apply(doc, a)
}
export function paySupplier(d: Data, p: { supplierId: string; amount: number; bankAccount: string; date?: string; ref?: string; billIds?: string[]; allocations?: { id: string; amount: number }[] }): Payment {
  bankOk(d, p.bankAccount)
  assertVatOpen(d, p.date ?? today(), 'The payment')
  const held = d.bills.find(b => b.supplierId === p.supplierId && b.hold && p.billIds?.includes(b.id))
  if (held) fail(`${held.no} is on hold: ${held.hold}. Finance must release it before it can be paid.`)
  const open = d.bills.filter(b => b.supplierId === p.supplierId && !b.hold && billBalance(b) > 0 && (!p.billIds || p.billIds.includes(b.id))).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const due = round2(open.reduce((s, b) => s + billBalance(b), 0))
  if (!(p.amount > 0)) fail('Enter a payment amount above zero.')
  if (p.amount > due + 0.001) fail(`Payment exceeds the open bills of AED ${due.toFixed(2)}.`)
  let left = round2(p.amount); const allocations: Payment['allocations'] = []
  // 17 Dec: amounts chosen per bill are used as they are
  if (p.allocations?.length) explicitAllocations(p.allocations, p.amount, id => open.find(b => b.id === id), billBalance, (b, a) => { b.paid = round2(b.paid + a); allocations.push({ docId: b.id, amount: a }) })
  else for (const b of open) { if (left <= 0) break; const a = Math.min(left, billBalance(b)); b.paid = round2(b.paid + a); left = round2(left - a); allocations.push({ docId: b.id, amount: round2(a) }) }
  const pay: Payment = { id: uid('pay'), no: nextNo(d, 'PV'), date: p.date ?? today(), kind: 'supplier', partyId: p.supplierId, bankAccount: p.bankAccount, amount: round2(p.amount), ref: p.ref ?? allocations.map(a => d.bills.find(b => b.id === a.docId)?.supplierRef).join(', '), allocations }
  d.payments.push(pay)
  return pay
}
/** Customer receipt against one invoice. */
export function receiveCustomer(d: Data, invoiceId: string, amount: number, bankAccount: string = ACC.bank, date = today()): Payment {
  bankOk(d, bankAccount)
  assertVatOpen(d, date, 'The receipt')
  const inv = d.invoices.find(i => i.id === invoiceId) ?? fail('Invoice not found.')
  const due = round2(inv.total - inv.paid)
  if (!(amount > 0)) fail('Enter a payment amount above zero.')
  if (amount > due + 0.001) fail(`Payment exceeds the outstanding balance of AED ${due.toFixed(2)}.`)
  inv.paid = round2(inv.paid + amount)
  const pay: Payment = { id: uid('rcpt'), no: nextNo(d, 'RV'), date, kind: 'receipt', partyId: inv.customerId, bankAccount, amount: round2(amount), ref: inv.no, allocations: [{ docId: inv.id, amount: round2(amount) }] }
  d.payments.push(pay)
  return pay
}
export const recordPayment = (d: Data, invoiceId: string, amount: number) => receiveCustomer(d, invoiceId, amount)
/** One customer receipt allocated over several invoices: the ones ticked, or the oldest first. */
export function receiveFromCustomer(d: Data, p: { customerId: string; amount: number; bankAccount: string; date?: string; ref?: string; invoiceIds?: string[]; allocations?: { id: string; amount: number }[]; method?: Payment['method'] }): Payment {
  const date = p.date ?? today()
  bankOk(d, p.bankAccount)
  assertVatOpen(d, date, 'The receipt')
  if (!d.customers.some(c => c.id === p.customerId)) fail('Choose the customer.')
  if (!(p.amount > 0)) fail('Enter the amount received.')
  const due = (i: Invoice) => round2(i.total - i.paid - (i.credits ?? 0))
  const open = d.invoices.filter(i => i.customerId === p.customerId && !i.fx && due(i) > 0.005 && (!p.invoiceIds?.length || p.invoiceIds.includes(i.id))).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
  if (!open.length) fail('This customer has no unpaid AED invoices to receive against.')
  const total = round2(open.reduce((s, i) => s + due(i), 0))
  if (p.amount > total + 0.001) fail(`That is more than the AED ${total.toFixed(2)} due on the ${p.invoiceIds?.length ? 'invoices ticked' : 'open invoices'}.`)
  let left = round2(p.amount); const allocations: Payment['allocations'] = []
  // 17 Dec: amounts chosen per invoice are used as they are
  if (p.allocations?.length) explicitAllocations(p.allocations, p.amount, id => open.find(i => i.id === id), due, (i, a) => { i.paid = round2(i.paid + a); allocations.push({ docId: i.id, amount: a }) })
  else for (const i of open) { if (left <= 0) break; const a = Math.min(left, due(i)); i.paid = round2(i.paid + a); left = round2(left - a); allocations.push({ docId: i.id, amount: round2(a) }) }
  const pay: Payment = { id: uid('rcpt'), no: nextNo(d, 'RV'), date, kind: 'receipt', partyId: p.customerId, bankAccount: p.bankAccount, amount: round2(p.amount), ref: p.ref?.trim() || allocations.map(a => d.invoices.find(i => i.id === a.docId)?.no).join(', '), ...(p.method ? { method: p.method } : {}), allocations }
  d.payments.push(pay)
  return pay
}

/* ---------------- manual journals and bank reconciliation ---------------- */
export function addJournal(d: Data, p: { date: string; memo: string; lines: { account: string; debit: number; credit: number }[]; costCentre?: string; fx?: { currency: string; rate?: number } }, auto = false) {
  // a journal entered in a foreign currency: its lines are in that currency; the books take them in AED at the rate
  const fx = docFx(p.fx).fx
  const entered = p.lines.filter(l => l.account && (l.debit || l.credit))
  const lines = entered.map(l => ({ account: l.account, debit: round2((l.debit || 0) * (fx?.rate ?? 1)), credit: round2((l.credit || 0) * (fx?.rate ?? 1)), ...((l as { cc?: string }).cc ? { cc: (l as { cc?: string }).cc } : {}) }))
  if (fx) {
    const fdr = round2(entered.reduce((s, l) => s + (l.debit || 0), 0)), fcr = round2(entered.reduce((s, l) => s + (l.credit || 0), 0))
    if (Math.abs(fdr - fcr) > 0.001) fail(`Debits (${fx.currency} ${fdr.toFixed(2)}) and credits (${fx.currency} ${fcr.toFixed(2)}) must be equal.`)
    // rounding each line to fils can leave a fils or two between the sides: put it on the largest line of the short side
    const gap = round2(lines.reduce((s, l) => s + l.debit - l.credit, 0))
    if (gap !== 0 && Math.abs(gap) <= 0.05) {
      const side = gap > 0 ? 'credit' : 'debit'
      const big = lines.filter(l => l[side] > 0).sort((a, b) => b[side] - a[side])[0]
      if (big) big[side] = round2(big[side] + Math.abs(gap))
    }
  }
  if (lines.length < 2) fail('A journal needs at least two lines.')
  for (const l of lines) { if (!d.accounts.find(a => a.code === l.account)) fail(`Unknown account ${l.account}.`); if (l.debit < 0 || l.credit < 0) fail('Amounts cannot be negative.'); if (l.debit && l.credit) fail('Put each amount in either Debit or Credit, not both.') }
  const dr = round2(lines.reduce((s, l) => s + l.debit, 0)), cr = round2(lines.reduce((s, l) => s + l.credit, 0))
  if (Math.abs(dr - cr) > 0.001) fail(`Debits (AED ${dr.toFixed(2)}) and credits (AED ${cr.toFixed(2)}) must be equal.`)
  if (!p.memo.trim()) fail('Add a short description.')
  assertVatOpen(d, p.date || today(), 'The journal')
  const j = { id: uid('jv'), no: nextNo(d, 'JV'), date: p.date || today(), memo: p.memo.trim(), lines, auto, ...(p.costCentre ? { costCentre: p.costCentre } : {}),
    ...(fx ? { fx: { ...fx, lines: entered.map(l => ({ debit: round2(l.debit || 0), credit: round2(l.credit || 0) })) } } : {}) }
  d.journals.push(j)
  return j
}
export function bankLines(entries: JournalEntry[], account: string) {
  return ledgerFor(entries, account, '0000-01-01', '9999-12-31').lines.map(l => ({ ...l, key: l.id.split('|')[0] }))
}
export function toggleCleared(d: Data, account: string, key: string) {
  const r = d.bankRecs[account] ?? (d.bankRecs[account] = { statementDate: today(), statementBalance: 0, cleared: [] })
  r.cleared = r.cleared.includes(key) ? r.cleared.filter(k => k !== key) : [...r.cleared, key]
}
export function setStatement(d: Data, account: string, date: string, balance: number) {
  const r = d.bankRecs[account] ?? (d.bankRecs[account] = { statementDate: date, statementBalance: 0, cleared: [] })
  r.statementDate = date; r.statementBalance = round2(balance)
}

/* ---------------- AP aging used by dashboards ---------------- */
/** 22 Dec (UAT: the tile said AED 0 due while 63,555.00 was overdue): the dashboards' payables tile counts what is overdue
 *  with what falls due in 14 days, and names both to the fils. */
export const PAY_DUE_LABEL = 'Payables overdue or due in 14 days'
export const payDueText = (overdue: number, soon: number, tr: (s: string) => string) => `${fmtAED(overdue)} ${tr('overdue')} · ${fmtAED(soon)} ${tr('due in 14 days')}`
export function payablesFromBills(idx: Index, asOf: string) {
  let total = 0, dueSoon = 0, overdue = 0
  for (const b of idx.data.bills) {
    if (b.date > asOf) continue
    const bal = billBalance(b); if (bal <= 0) continue
    total += bal
    const days = daysBetween(asOf, b.dueDate)
    if (days < 0) overdue += bal; else if (days <= 14) dueSoon += bal
  }
  // goods received but not yet billed
  let grni = waitingReceipts(idx, asOf).reduce((s, r) => s + r.value, 0)
  for (const r of idx.data.purchaseReturns) if (r.mode === 'before-bill' && !r.billId && r.date <= asOf) grni -= r.net
  return { total: round2(total), dueSoon: round2(dueSoon), overdue: round2(overdue), grni: round2(grni) }
}
export function cashPosition(idx: Index, entries: JournalEntry[], asOf: string) {
  const b = balances(idx, entries, null, asOf)
  return round2(idx.data.accounts.filter(a => a.bank).reduce((s, a) => s + (b.get(a.code)?.net ?? 0), 0))
}
