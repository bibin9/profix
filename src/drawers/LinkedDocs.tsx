import { useState } from 'react'
import { Link2 } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { SidePanel } from '../components/SidePanel'
import { invoiceBalance } from '../lib/engine'
import { billBalance, billStatus } from '../lib/accounting'
import { invoiceStatus } from '../lib/selling'
import { poUnitsLeft, poStatusOf } from '../lib/docFacts'
import { retainers, retApplied, retRefunded } from '../lib/books'
import { depositStatus } from '../lib/deposits'
import { SERVER, type SForOrder, type SOrderBuying } from '../lib/server'
import { rawStatus, sourceSpec } from './BuyShort'
import { t, tf, tStatus } from '../lib/i18n'
import { cx, fmtAED, fmtDate, fmtQty, today } from '../lib/util'
import type { Data, Invoice, Bill, PurchaseOrder, SalesOrder, Quotation, Enquiry } from '../lib/types'

/*
 * Linked documents (BRD v1.2, BR-54): from any document of a chain, every document before and after it in one side panel
 * over the document, each with its own number, date, status, amount and what is still pending, and a link that opens it
 * on top (the document underneath stays open with anything typed in it). The documents keep their own numbers, approvals,
 * permissions and history: the panel only finds them. A document the user may not open is named without a link.
 */

export interface LinkedRow { key: string; no: string; what: string; date?: string; status?: string; amount?: number; pending?: string; here?: boolean; open?: DrawerSpec }
export interface LinkedGroup { stage: string; rows: LinkedRow[]; none?: string }

export function LinkedDocsButton({ groups, testid }: { groups: LinkedGroup[]; testid: string }) {
  const { openDrawer } = useApp()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const n = groups.reduce((s, g) => s + g.rows.length, 0)
  if (n < 1) return null
  return <>
    <button type="button" className="link small ld-open" aria-haspopup="dialog" aria-expanded={!!anchor} onClick={e => setAnchor(e.currentTarget)} data-testid={testid}>
      <Link2 size={13} aria-hidden /> {tf('Linked documents ({n})', { n })}</button>
    {anchor && <SidePanel anchor={anchor} onClose={() => setAnchor(null)} testid="linked-docs" title="Linked documents" sub={t('Every document of this process, before and after this one. Open one to work on it; this document stays open.')}>
      {groups.map(g => <div key={g.stage} data-testid={`ld-stage-${g.stage.toLowerCase().replace(/[^a-z]+/g, '-')}`}>
        <div className="ld-stage">{t(g.stage)}</div>
        {g.rows.length === 0 ? <p className="small ld-none">{t(g.none ?? 'None yet')}</p>
          : g.rows.map(r => <div key={r.key} className={cx('ld-row', r.here && 'ld-here')} data-testid={`ld-row-${r.no}`}>
            <span>{r.open && !r.here ? <button type="button" className="link" onClick={() => openDrawer({ ...r.open!, keep: true } as DrawerSpec)} data-testid={`ld-open-${r.no}`}><b>{r.no}</b></button> : <b>{r.no}</b>}
              <span className="muted small"> · {t(r.what)}{r.date ? ` · ${fmtDate(r.date)}` : ''}</span>{r.here && <span className="pchip ph-this">{t('this document')}</span>}</span>
            <span className="small">{r.status ? tStatus(r.status) : ''}{r.amount != null ? <> · <b>{fmtAED(r.amount)}</b></> : null}</span>
            {r.pending && <span className="ld-sub small ld-pending" data-testid={`ld-pending-${r.no}`}>{r.pending}</span>}
          </div>)}
      </div>)}
    </SidePanel>}
  </>
}

const invRow = (inv: Invoice, here: boolean, may: boolean): LinkedRow => {
  const bal = invoiceBalance(inv)
  return { key: inv.id, no: inv.no, what: 'Sales invoice', date: inv.date, status: invoiceStatus(inv), amount: inv.total, here, open: may ? { kind: 'invoice', id: inv.id } : undefined,
    pending: bal > 0.004 ? tf('{amount} to collect, due {date}', { amount: fmtAED(bal), date: fmtDate(inv.dueDate) }) : undefined }
}
const billRow = (b: Bill, here: boolean, may: boolean): LinkedRow => {
  const bal = billBalance(b)
  return { key: b.id, no: b.no, what: 'Supplier bill', date: b.date, status: b.hold ? 'On hold' : billStatus(b, today()), amount: b.total, here, open: may ? { kind: 'bill', id: b.id } : undefined,
    pending: bal > 0.004 ? tf('{amount} to pay, due {date}', { amount: fmtAED(bal), date: fmtDate(b.dueDate) }) : undefined }
}

/** The sale's documents: enquiry, quotation, order, deliveries, invoices, receipts and returns. */
export function salesGroups(d: Data, x: { e?: Enquiry; q?: Quotation; so?: SalesOrder; invs: Invoice[]; here: 'enquiry' | 'quote' | 'so' | 'invoice'; hereId?: string
  /** 15 Dec: every order behind an invoice that bills several orders; each is listed once, and each delivery note once */
  sos?: SalesOrder[]
  /** 26 Dec: the purchase orders and transfers raised for the order (server) */
  bought?: SOrderBuying['sources'] },
  can: (m: 'sales' | 'finance' | 'crm', a: 'view') => boolean): LinkedGroup[] {
  const sales = can('sales', 'view'), fin = can('finance', 'view')
  const so = x.so
  const sos = x.sos?.length ? x.sos : so ? [so] : []
  const delsOf = (o: SalesOrder) => o.serverDeliveries ?? (o.deliveries ?? (o.delivery ? [{ event: o.delivery, invoiceId: o.invoiceId ?? '' }] : []))
  const seenDel = new Set<string>()
  const dels = sos.length > 1 ? sos.flatMap(delsOf).filter(dv => (seenDel.has(dv.event.id) ? false : (seenDel.add(dv.event.id), true))) : so ? delsOf(so) : []
  const invIds = new Set(x.invs.map(i => i.id))
  const pays = d.payments.filter(p => p.kind === 'receipt' && p.allocations.some(a => invIds.has(a.docId)))
  const rets = (d.salesReturns ?? []).filter(r => invIds.has(r.invoiceId))
  const leftOf = (o: SalesOrder) => o.serverFlow ? o.serverFlow.lines.reduce((s, l) => s + (l.kind === 'stock' ? l.toDeliver + (l.onInvoice ?? 0) : 0), 0) : undefined
  const groups: LinkedGroup[] = []
  if (x.e) groups.push({ stage: 'Enquiry', rows: [{ key: x.e.id, no: x.e.no, what: 'Enquiry', date: x.e.date, status: x.e.status, here: x.here === 'enquiry', open: can('crm', 'view') || sales ? { kind: 'enquiry', id: x.e.id } : undefined }] })
  groups.push({ stage: 'Quotation', none: so || x.invs.length ? 'Direct sale, no quotation' : 'Not quoted yet', rows: x.q ? [{ key: x.q.id, no: x.q.no, what: 'Quotation', date: x.q.date, status: x.q.status, here: x.here === 'quote', open: sales ? { kind: 'quote', id: x.q.id } : undefined,
    pending: x.q.status === 'Sent' || x.q.status === 'Ready to send' ? tf('Valid until {date}: waiting for the customer', { date: fmtDate(x.q.validUntil) }) : undefined }] : [] })
  groups.push({ stage: 'Sales order', none: x.invs.length ? 'Direct invoice, no order' : 'No order yet', rows: sos.map(o => { const left = leftOf(o)
    return { key: o.id, no: o.no, what: 'Sales order', date: o.date, status: o.status, here: x.here === 'so' && o.id === so?.id, open: sales ? { kind: 'so', id: o.id } : undefined,
      pending: left && left > 0 ? tf('{n} units still to deliver', { n: fmtQty(left) }) : undefined } }) })
  if (x.bought?.length) groups.push({ stage: 'Bought for this order', rows: x.bought.map(s => { const po = d.pos.find(p => p.id === s.id)
    return { key: s.id, no: s.docNo, what: `${t(s.type === 'po' ? 'Purchase order' : 'Transfer')}${s.supplierName ? ` · ${s.supplierName}` : ''}`, date: s.date, status: po ? poStatusOf(d, po) : rawStatus(s.status), amount: s.total != null ? Number(s.total) : undefined, open: sourceSpec(s),
      pending: s.expected && ['draft', 'open', 'partly_received'].includes(s.status) ? tf('Expected {date}', { date: fmtDate(s.expected) }) : undefined } }) })
  groups.push({ stage: 'Delivery', none: 'Nothing delivered yet', rows: dels.map((dv, i) => ({ key: `del-${i}-${dv.event.no}`, no: dv.event.no, what: 'Delivery note', date: dv.event.date, status: 'Delivered',
    // client list 23 Dec (CR-05): the delivery note opens its own panel (server)
    pending: undefined, open: SERVER && sales ? { kind: 'dn', id: dv.event.id } : undefined })) })
  groups.push({ stage: 'Invoice', none: 'Not invoiced yet', rows: x.invs.map(i => invRow(i, x.here === 'invoice' && i.id === x.hereId, sales || fin)) })
  groups.push({ stage: 'Receipt', none: 'Nothing received yet', rows: pays.map(p => ({ key: p.id, no: p.no, what: 'Customer receipt', date: p.date, status: 'Received',
    amount: p.allocations.filter(a => invIds.has(a.docId)).reduce((s, a) => s + a.amount, 0), open: fin ? { kind: 'payment', id: p.id } : undefined })) })
  const deps = retainers(d).filter(a => sos.some(o => o.id === a.soId) || a.applied.some(u => invIds.has(u.invoiceId)))
  if (deps.length) groups.push({ stage: 'Deposit', rows: deps.map(a => ({ key: a.id, no: a.no, what: 'Customer deposit', date: a.date, status: depositStatus(a.amount, retApplied(a), retRefunded(a)), amount: a.amount, open: fin && SERVER ? { kind: 'deposit' as const, side: 'customer' as const, id: a.id } : undefined })) })
  if (rets.length) groups.push({ stage: 'Returns and credit notes', rows: rets.map(r => ({ key: r.id, no: r.no, what: tf('Credit note {no}', { no: r.creditNoteNo }), date: r.date, status: 'Credited', amount: r.total, open: sales || fin ? { kind: 'srn', id: r.id } : undefined })) })
  return groups
}

/** The purchase's documents: order, goods receipts, bills, payments and returns. */
export function purchaseGroups(d: Data, x: { po?: PurchaseOrder; recs: { id: string; no: string; date?: string }[]; bills: Bill[]; here: 'po' | 'receipt' | 'bill'; hereId?: string
  /** 15 Dec: every order behind a bill or goods receipt that covers several orders; each is listed once, with its returns */
  pos?: PurchaseOrder[]
  /** 26 Dec: the sales orders the purchase order was raised for (server) */
  forOrders?: SForOrder[] },
  can: (m: 'procurement' | 'finance' | 'inventory', a: 'view') => boolean): LinkedGroup[] {
  const proc = can('procurement', 'view'), fin = can('finance', 'view')
  const pos = x.pos?.length ? x.pos : x.po ? [x.po] : []
  const poIds = new Set(pos.map(p => p.id))
  const billIds = new Set(x.bills.map(b => b.id))
  const pays = d.payments.filter(p => p.kind === 'supplier' && p.allocations.some(a => billIds.has(a.docId)))
  const rets = d.purchaseReturns.filter(r => !!r.poId && poIds.has(r.poId))
  const groups: LinkedGroup[] = []
  if (x.forOrders?.length) groups.push({ stage: 'For sales order', rows: x.forOrders.map(o => ({ key: o.id, no: o.docNo, what: `${t('Sales order')}${o.customerName ? ` · ${o.customerName}` : ''}`, date: o.date, status: rawStatus(o.status), open: o.open ? { kind: 'so', id: o.id } : undefined })) })
  groups.push({ stage: 'Purchase order', none: 'Received without an order', rows: pos.map(po => { const u = poUnitsLeft(d, po)
    return { key: po.id, no: po.no, what: 'Purchase order', date: po.date, status: poStatusOf(d, po), here: x.here === 'po' && po.id === x.po?.id, open: proc ? { kind: 'po', id: po.id } : undefined,
      pending: [u.toCome > 0 ? tf('{n} units still to come', { n: fmtQty(u.toCome) }) : '', u.unbilled > 0 ? tf('{n} units received, not billed', { n: fmtQty(u.unbilled) }) : ''].filter(Boolean).join(' · ') || undefined } }) })
  groups.push({ stage: 'Goods receipt', none: 'Nothing received yet', rows: x.recs.map(r => ({ key: r.id || r.no, no: r.no, what: 'Goods receipt', date: r.date, status: 'Received', here: x.here === 'receipt' && r.id === x.hereId,
    open: (proc || can('inventory', 'view')) && d.grns?.some(g => g.id === r.id) ? { kind: 'grn', id: r.id } : undefined })) })
  groups.push({ stage: 'Supplier bill', none: 'Not billed yet', rows: x.bills.map(b => billRow(b, x.here === 'bill' && b.id === x.hereId, fin || proc)) })
  groups.push({ stage: 'Payment', none: 'Nothing paid yet', rows: pays.map(p => ({ key: p.id, no: p.no, what: 'Supplier payment', date: p.date, status: 'Paid',
    amount: p.allocations.filter(a => billIds.has(a.docId)).reduce((s, a) => s + a.amount, 0), open: fin ? { kind: 'payment', id: p.id } : undefined })) })
  if (rets.length) groups.push({ stage: 'Returns and debit notes', rows: rets.map(r => ({ key: r.id, no: r.no, what: tf('Debit note {no}', { no: r.debitNoteNo }), date: r.date, status: 'Returned', amount: r.total, open: proc || fin ? { kind: 'prn', id: r.id } : undefined })) })
  return groups
}
