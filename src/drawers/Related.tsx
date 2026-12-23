import { useEffect, useState } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Section, StatusBadge } from '../components/ui'
import { api } from '../lib/server'
import { t, tf } from '../lib/i18n'
import { cx, fmtAED, fmtDate, today } from '../lib/util'
import { billStatus } from '../lib/accounting'
import { grnBilling } from '../lib/grnBilling'
import { invoiceStatus } from '../lib/selling'
import { poStatusOf } from '../lib/docFacts'
import { soProgress } from '../lib/soProgress'
import { quoteApprovalOf } from './Quotes'
import type { Data } from '../lib/types'

/*
 * Client list 23 Dec (CR-04, CR-05): Related transactions, on every document: each document before and after it, with its
 * type, number (a link that opens it over this one), date, status and amount. The server finds them (routes/related.ts);
 * the status reads as the document's own screen shows it. One the person may not open is named without a link.
 */
export type RelatedType = 'enquiry' | 'quote' | 'so' | 'dn' | 'invoice' | 'receipt' | 'deposit' | 'credit' | 'mr' | 'rfq' | 'po' | 'grn' | 'bill' | 'payment' | 'advance' | 'return' | 'landed' | 'transfer'
interface Row { type: RelatedType; id: string; no: string; date: string; status: string; amount: string | null; open: boolean; here?: boolean }

const KIND: Record<RelatedType, { name: string; open: (id: string) => DrawerSpec }> = {
  enquiry: { name: 'Enquiry', open: id => ({ kind: 'enquiry', id }) }, quote: { name: 'Quotation', open: id => ({ kind: 'quote', id }) }, so: { name: 'Sales order', open: id => ({ kind: 'so', id }) },
  dn: { name: 'Delivery note', open: id => ({ kind: 'dn', id }) }, invoice: { name: 'Sales invoice', open: id => ({ kind: 'invoice', id }) }, receipt: { name: 'Customer receipt', open: id => ({ kind: 'payment', id }) },
  deposit: { name: 'Customer deposit', open: id => ({ kind: 'deposit', side: 'customer', id }) }, credit: { name: 'Credit note', open: id => ({ kind: 'srn', id }) },
  mr: { name: 'Material request', open: id => ({ kind: 'mr', id }) }, rfq: { name: 'Request for quotation', open: id => ({ kind: 'rfq', id }) }, po: { name: 'Purchase order', open: id => ({ kind: 'po', id }) },
  grn: { name: 'Goods receipt', open: id => ({ kind: 'grn', id }) }, bill: { name: 'Purchase bill', open: id => ({ kind: 'bill', id }) }, payment: { name: 'Supplier payment', open: id => ({ kind: 'payment', id }) },
  advance: { name: 'Supplier advance', open: id => ({ kind: 'deposit', side: 'supplier', id }) }, return: { name: 'Purchase return', open: id => ({ kind: 'prn', id }) },
  landed: { name: 'Landed cost', open: id => ({ kind: 'lcv', id }) }, transfer: { name: 'Transfer', open: id => ({ kind: 'transfer', id }) },
}
const words = (s: string) => { const x = s.replace(/_/g, ' '); return x.charAt(0).toUpperCase() + x.slice(1) }

/** The status as the document's own screen shows it, when it is among the records loaded; else the server's word for it. */
function shownStatus(d: Data, r: Row): string {
  const by = <T extends { id: string }>(l: T[] | undefined) => (l ?? []).find(x => x.id === r.id)
  switch (r.type) {
    case 'quote': { const q = by(d.quotations); return q ? quoteApprovalOf(q) : words(r.status) }
    case 'so': { const o = by(d.salesOrders); return o ? soProgress(o, o.serverFlow)?.status ?? o.status : words(r.status) }
    case 'invoice': { const i = by(d.invoices); return i ? invoiceStatus(i) : words(r.status) }
    case 'bill': { const b = by(d.bills); return b ? b.hold ? 'On hold' : billStatus(b, today()) : words(r.status) }
    case 'po': { const p = by(d.pos); return p ? poStatusOf(d, p) : words(r.status) }
    case 'mr': return by(d.materialRequests)?.status ?? words(r.status)
    case 'rfq': return by(d.rfqs)?.status ?? words(r.status)
    case 'enquiry': return by(d.enquiries)?.status ?? words(r.status)
    case 'grn': return grnBilling(d.grns ?? [], d.pos).get(r.id) ?? words(r.status)
    case 'transfer': return by(d.transfers)?.status ?? words(r.status)
    default: return words(r.status)
  }
}

export function RelatedDocs({ type, id }: { type: RelatedType; id: string }) {
  const { idx, openDrawer, server, refreshTick } = useApp()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!server) return
    let live = true
    api<{ rows: Row[] }>('GET', `/related/${type}/${encodeURIComponent(id)}`).then(r => { if (live) { setRows(r.rows); setErr('') } }, (e: Error) => { if (live) setErr(e.message) })
    return () => { live = false }
  }, [server, type, id, idx, refreshTick])
  if (!server) return null
  const others = (rows ?? []).filter(r => !r.here)
  return <Section title={<>{t('Related transactions')}{rows ? ` (${others.length})` : ''}</>}>
    {err ? <p className="small muted" data-testid="related-error">{err}</p> : rows === null ? <p className="small muted">{t('Loading…')}</p>
      : !others.length ? <p className="small muted" data-testid="related-none">{t('No related transactions yet.')}</p>
        : <div className="dt-scroll"><table className="dt dt-stack" data-testid="related"><thead><tr><th>{t('Document')}</th><th>{t('Reference')}</th><th>{t('Date')}</th><th>{t('Status')}</th><th className="num">{t('Amount')}</th></tr></thead>
          <tbody>{others.map(r => <tr key={r.type + r.id} className={cx(!r.open && 'muted')} data-testid={`related-${r.no}`}>
            <td data-stack-label={t('Document')}>{t(KIND[r.type].name)}</td>
            <td data-stack-label={t('Reference')}>{r.open ? <button type="button" className="link" onClick={() => openDrawer({ ...KIND[r.type].open(r.id), keep: true } as DrawerSpec)} data-testid={`related-open-${r.no}`}>{r.no}</button>
              : <span title={t('Your role or branch cannot open this document.')}>{r.no}</span>}</td>
            <td data-stack-label={t('Date')}>{fmtDate(r.date)}</td><td data-stack-label={t('Status')}><StatusBadge status={shownStatus(idx.data, r)} /></td>
            <td className="num" data-stack-label={t('Amount')}>{r.amount == null ? '' : fmtAED(Number(r.amount))}</td></tr>)}</tbody></table></div>}
    {others.some(r => !r.open) && <p className="small muted">{tf('{n} shown without a link: your role or branch cannot open them.', { n: others.filter(r => !r.open).length })}</p>}
  </Section>
}
