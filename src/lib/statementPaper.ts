/* The server's statements as the pages the customer receives: the ledger, the outstanding and the by-currency statement. */
import type { Data } from './types'
import type { SCurStatement, SOutstanding, SStatement } from './server'
import type { Paper } from './customerPaper'
import { agingPart, dmy, ledgerPaper, outstandingPaper, statementFile, type StatementEntry } from './printDoc'
import type { PaperView } from './paperView'
import { draftForPartyStatement } from './whatsapp'

type Kind = 'customer' | 'supplier'
const n = (v: string | number | null | undefined) => Number(v ?? 0)
const TYPE: Record<string, StatementEntry['type']> = { sales_invoice: 'invoice', purchase_bill: 'invoice', opening_balance: 'invoice', customer_receipt: 'payment', supplier_payment: 'payment', pdc: 'payment', customer_advance: 'payment', supplier_advance: 'payment', credit_note: 'credit', purchase_return: 'credit' }
const openOf = (os: SOutstanding | null) => (os?.docs ?? []).map(x => ({ days: x.days, amount: n(x.balance) }))
const whose = (kind: Kind, id: string) => kind === 'customer' ? { customerId: id } : {}

/** os: what is unpaid at the end of the period, for the ageing. */
export const ledgerView = (d: Data, kind: Kind, st: SStatement, os: SOutstanding | null): PaperView => ({ ...whose(kind, st.party.id), file: statementFile(d, kind, st.party.id, 'Statement', st.to), wa: x => draftForPartyStatement(x, kind, st.party.id, st.from, st.to, n(st.closing)),
  make: (x, s) => {
    const due = new Map<string, string>(kind === 'customer' ? x.invoices.map(i => [i.no, i.dueDate]) : x.bills.map(b => [b.no, b.dueDate]))
    return ledgerPaper(x, { kind, partyId: st.party.id, from: st.from, to: st.to, opening: n(st.opening), closing: n(st.closing), debits: n(st.debits), credits: n(st.credits), pdcHeld: n(st.pdcHeld), open: openOf(os),
      lines: st.lines.map(l => { const type = TYPE[l.sourceType] ?? 'other'; return { date: l.date, doc: l.doc, memo: l.memo, debit: n(l.debit), credit: n(l.credit), balance: n(l.balance), type, ...(type === 'invoice' && due.get(l.doc) ? { due: due.get(l.doc) } : {}) } }) }, s.ageing)
  } })
export const outstandingView = (d: Data, kind: Kind, os: SOutstanding): PaperView => ({ ...whose(kind, os.party.id), file: statementFile(d, kind, os.party.id, 'Outstanding', os.asOf), wa: x => draftForPartyStatement(x, kind, os.party.id, os.asOf, os.asOf, n(os.ledger ?? os.open), statementFile(x, kind, os.party.id, 'Outstanding', os.asOf)),
  make: (x, s) => outstandingPaper(x, { kind, partyId: os.party.id, asOf: os.asOf, open: n(os.open), overdue: n(os.overdue), onAccount: n(os.onAccount), ledger: n(os.ledger), docs: os.docs.map(o => ({ no: o.docNo, date: o.date, due: o.due, days: o.days, total: n(o.total), balance: n(o.balance) })) }, s.ageing) })
/** MC-07: each entry in its own currency, and what is open in each currency. */
export const currencyView = (d: Data, kind: Kind, st: SStatement, os: SOutstanding | null, cs: SCurStatement, only: string): PaperView => ({ ...ledgerView(d, kind, st, os), file: statementFile(d, kind, st.party.id, 'Statement-by-currency', st.to), wa: x => draftForPartyStatement(x, kind, st.party.id, st.from, st.to, n(st.closing), statementFile(x, kind, st.party.id, 'Statement-by-currency', st.to)),
  make: (x, s): Paper => {
    const base = ledgerView(x, kind, st, os).make(x, s), money = (v: string | number | null | undefined) => v == null || v === '' ? '-' : n(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 })
    return { ...base, kind: 'statement-currency', title: ['Statement by currency', 'كشف حساب حسب العملة'], period: `${base.period}${only ? `, ${only} only` : ''}`,
      summary: { ...base.summary!, label: 'Consolidated balance', value: `${cs.base} ${money(cs.consolidatedBase)}` },
      cols: [{ key: 'date', label: 'Date', ar: 'التاريخ' }, { key: 'doc', label: 'Document', ar: 'المستند' }, { key: 'amount', label: 'Amount', ar: 'المبلغ', num: true }, { key: 'rate', label: 'Rate', num: true, optional: true }, { key: 'debit', label: `Debit (${cs.base})`, num: true }, { key: 'credit', label: `Credit (${cs.base})`, num: true },
        { key: 'xd', label: 'Exchange diff.', num: true, optional: true }, { key: 'due', label: 'Due date', optional: true }, { key: 'late', label: 'Days overdue', num: true, optional: true }, { key: 'balance', label: `Balance (${cs.base})`, num: true }],
      rows: cs.entries.map(e => ({ cells: { date: dmy(e.date), doc: e.docNo, amount: `${e.currency} ${e.foreignAmount == null ? money(n(e.debit) || n(e.credit) || n(e.baseAmount)) : money(e.foreignAmount)}`, rate: String(e.rate), debit: n(e.debit) ? money(e.debit) : '-', credit: n(e.credit) ? money(e.credit) : '-', xd: money(e.exchangeDifference), due: e.dueDate ? dmy(e.dueDate) : '-', late: e.overdueDays ? String(e.overdueDays) : '-', balance: money(e.balance) } })),
      empty: 'No entries in this period.',
      extra: [{ title: 'Open in each currency', cols: [{ key: 'cur', label: 'Currency' }, { key: 'open', label: 'Open', num: true }, { key: 'late', label: 'Overdue', num: true }, { key: 'base', label: `In ${cs.base}`, num: true }], rows: cs.outstandingByCurrency.map(o => ({ cells: { cur: o.currency, open: money(o.amount), late: money(o.overdue), base: money(o.baseEquivalent) } })) }],
      totals: [{ label: `Consolidated balance (${cs.base})`, value: `${cs.base} ${money(cs.consolidatedBase)}`, strong: true, id: 'st-consolidated' }], ...agingPart(openOf(os), s.ageing, st.to) }
  } })
