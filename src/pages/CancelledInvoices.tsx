/* 29 Dec (Delmon's required reports): the sales invoices that no longer stand. A posted invoice is never edited away: it is
   deleted with its record kept (Settings › Deleted Documents), or credited in full by credit notes. Both are listed here. */
import { FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../lib/store'
import { t } from '../lib/i18n'
import { api } from '../lib/server'
import { useOnReportBar, usePageExport } from '../lib/exportActions'
import { DateSlicer } from '../components/DateSlicer'
import { DataTable, toCsv, type Col, type Row } from '../components/DataTable'
import { Badge, EmptyState, PageHeader } from '../components/ui'
import { companyDay } from '../lib/when'
import { downloadText, today } from '../lib/util'

interface Gone { id: string; docNo: string; deletedAt: string; deletedBy: string | null; reason: string; docs: { type: string; id: string; no: string; date: string; amount: string | null; currency: string | null; party: string | null }[] }

export function CancelledInvoicesPage() {
  const { idx, openDrawer, can } = useApp()
  const onBar = useOnReportBar()
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`), [to, setTo] = useState(today())
  const [how, setHow] = useState<'' | 'deleted' | 'credited'>('')
  const [gone, setGone] = useState<{ rows?: Gone[]; err?: string }>({})
  useEffect(() => {
    let live = true
    api<{ rows: Gone[] }>('GET', '/deleted-documents?of=invoices').then(r => { if (live) setGone({ rows: r.rows }) }, (e: Error) => { if (live) setGone({ err: e.message }) })
    return () => { live = false }
  }, [idx.data])
  const every: Row[] = useMemo(() => {
    const notes = new Map<string, { no: string; date: string; reason: string; by: string }[]>()
    for (const r of idx.data.salesReturns ?? []) notes.set(r.invoiceId, [...(notes.get(r.invoiceId) ?? []), { no: r.creditNoteNo, date: r.date, reason: r.reason, by: r.by }])
    return [
      ...(gone.rows ?? []).flatMap(d => d.docs.filter(x => x.type === 'sales_invoice').map(x => ({ _id: `${d.id}|${x.id}`, no: x.no, date: x.date, customer: x.party ?? '', total: x.amount == null ? null : Number(x.amount), cur: x.currency && x.currency !== 'AED' ? x.currency : '', how: 'Deleted', on: companyDay(d.deletedAt), by: d.deletedBy ?? '', ref: d.docNo, reason: d.reason }))),
      ...idx.data.invoices.filter(i => i.total > 0 && (i.credits ?? 0) >= i.total - 0.005).map(i => {
        const ns = (notes.get(i.id) ?? []).sort((a, b) => a.date.localeCompare(b.date))
        return { _id: i.id, _inv: i.id, no: i.no, date: i.date, customer: idx.customers.get(i.customerId)?.name ?? '', total: i.total, cur: '', how: 'Credited in full', on: ns.at(-1)?.date ?? '', by: idx.data.users.find(u => u.id === ns.at(-1)?.by)?.name ?? '', ref: ns.map(n => n.no).join(', '), reason: [...new Set(ns.map(n => n.reason).filter(Boolean))].join('; ') }
      }),
    ].sort((a, b) => (b.on || b.date).localeCompare(a.on || a.date))
  }, [gone.rows, idx])
  // the period is when the invoice was cancelled; one whose credit note is older than the list held here counts by its own date
  const rows = every.filter(r => { const d = r.on || r.date; return d >= from && d <= to && (!how || (how === 'deleted') === (r.how === 'Deleted')) })
  const cols: Col[] = [
    { key: 'no', label: 'Invoice', sticky: true, card: 'title' }, { key: 'date', label: 'Invoice date', type: 'date' }, { key: 'customer', label: 'Customer', noProfile: true, card: 'party' },
    { key: 'how', label: 'How', card: 'status', render: r => <Badge tone={r.how === 'Deleted' ? 'red' : 'blue'}>{t(r.how)}</Badge>, value: r => t(r.how) }, { key: 'on', label: 'Cancelled on', type: 'date' }, { key: 'by', label: 'By' },
    { key: 'ref', label: 'Credit note or deletion' }, { key: 'reason', label: 'Reason', wrap: true }, { key: 'total', label: 'Invoice total', type: 'aed', total: true, card: 'amount' }, ...(rows.some(r => r.cur) ? [{ key: 'cur', label: 'Currency' } as Col] : []),
  ]
  const exportBtn = usePageExport({ own: rows.length ? { csv: () => downloadText(`cancelled-invoices-${from}-${to}.csv`, toCsv(cols, rows)) } : {}, allow: can('reports', 'export'), onBar, testid: 'ci-export' })
  return (
    <div className="report" data-testid="cancelled-invoices">
      <PageHeader title="Cancelled Invoices" subtitle={<span className="muted">{t('Sales invoices that were deleted, or credited in full, in the period: when, by whom and why.')}</span>} actions={exportBtn} />
      <ReportFilters testid="ci-bar" clear={{ to: [`${today().slice(0, 4)}-01-01`, today()], go: () => { setFrom(`${today().slice(0, 4)}-01-01`); setTo(today()); setHow('') } }}><div className="toolbar slim">
        <label className="tf"><span>{t('From')}</span><input type="date" value={from} max={to} onChange={e => setFrom(e.target.value || from)} data-testid="ci-from" /></label>
        <label className="tf"><span>{t('To')}</span><input type="date" value={to} min={from} onChange={e => setTo(e.target.value || to)} data-testid="ci-to" /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a || from); setTo(b || to) }} /><FiltersBtn />
        <div className="seg" role="group" aria-label={t('How')}>{([['', 'All'], ['deleted', 'Deleted'], ['credited', 'Credited in full']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={how === k} className={how === k ? 'on' : ''} onClick={() => setHow(k)} data-testid={`ci-how-${k || 'all'}`}>{t(l)}</button>)}</div>
      </div></ReportFilters>
      {gone.err && <p className="field-error" role="alert" data-testid="ci-error">{gone.err}</p>}
      <div className="card table-card" data-testid="ci-table"><DataTable tools caption="Cancelled Invoices" cols={cols} rows={rows} rowName={r => String(r.no)}
        onRowClick={r => { if (r._inv) openDrawer({ kind: 'invoice', id: String(r._inv) }) }}
        empty={gone.rows || gone.err ? <EmptyState title="No cancelled invoices">{t('No invoice was deleted or credited in full in this period.')}</EmptyState> : t('Loading…')} /></div>
      <p className="small muted rep-about">{t('Click an invoice credited in full to open it. A deleted invoice is no longer in the books; its record is in Settings › Deleted Documents.')}</p>
    </div>
  )
}
