import { useOnRefresh } from '../lib/useOnRefresh'
import { useEffect, useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { api } from '../lib/server'
import { DataTable } from '../components/DataTable'
import { Btn, EmptyState, Modal, PageHeader } from '../components/ui'
import { downloadBytes, writeSheet } from '../lib/xlsx'
import { t, tf } from '../lib/i18n'
import { fmtDate } from '../lib/util'
import { companyDay } from '../lib/when'

/*
 * BRD 20 Dec, BR-106: Settings › Deleted Documents. Every chain the Owner deleted: when, who, why, and each document's
 * number, date and amount. Kept for good (the record cannot be changed or removed) and exported to Excel. The Owner and
 * Finance see it.
 */
interface DelDoc { type: string; label: string; id: string; no: string; date: string; amount: string | null; currency: string | null; status: string; party: string | null }
interface Deletion { id: string; docNo: string; deletedAt: string; deletedBy: string | null; reason: string; docs: DelDoc[]
  impact: { stock: { sku: string; whName: string; qty: string }[]; parties: { name: string; change: string }[]; ledger: { entries: number; debit: string } } }

const money = (v: string | null, cur?: string | null) => v == null ? '' : `${cur ?? 'AED'} ${Number(v).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (iso: string) => `${fmtDate(companyDay(iso))} ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })}`

export function DeletedDocuments() {
  const [rows, setRows] = useState<Deletion[] | null>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<Deletion | null>(null)
  useEffect(() => { api<{ rows: Deletion[] }>('GET', '/deleted-documents').then(r => setRows(r.rows), (e: Error) => setErr(e.message)) }, [])
  useOnRefresh(() => void api<{ rows: Deletion[] }>('GET', '/deleted-documents').then(r => setRows(r.rows), () => undefined))
  const exportAll = () => {
    const lines = (rows ?? []).flatMap(d => d.docs.map(x => ({ cells: [d.docNo, when(d.deletedAt), d.deletedBy ?? '', d.reason, t(x.label), x.no, x.date, x.party ?? '', x.amount == null ? '' : Number(x.amount), x.currency ?? ''] })))
    downloadBytes('profixs-deleted-documents.xlsx', writeSheet('Deleted documents', [t('Deleted documents')],
      ['Deletion', 'When', 'By', 'Reason', 'Document', 'Number', 'Date', 'Customer or supplier', 'Amount', 'Currency'].map(h => t(h)), lines))
  }
  return <div className="page" data-testid="deleted-docs">
    <PageHeader title="Deleted Documents" subtitle={<span className="muted">{t('Chains of documents the Owner deleted: who, when, why and each document. This record cannot be changed or removed.')}</span>}
      actions={rows && rows.length > 0 ? <Btn icon={<FileSpreadsheet size={15} />} onClick={exportAll} data-testid="dd-export">{t('Export to Excel')}</Btn> : undefined} />
    {err && <p className="neg" role="alert">{err}</p>}
    {rows && !rows.length && <EmptyState title="Nothing deleted">{t('When the Owner deletes documents with their linked documents, the record shows here.')}</EmptyState>}
    {rows && rows.length > 0 && <DataTable tools caption="Deleted Documents" empty="No records match these filters." rows={rows.map(r => ({ ...r, _id: r.id, n: r.docs.length, list: r.docs.map(d => `${t(d.label)} ${d.no}`).join(', '),
      // the day in the company's time zone, for the date range; and who each document was for with its amount, for the search
      at: companyDay(r.deletedAt), when: when(r.deletedAt), about: r.docs.map(d => `${d.party ?? ''} ${money(d.amount, d.currency)}`).join(' ') }))}
      onRowClick={r => setOpen(rows.find(x => x.id === r._id) ?? null)} rowName={r => String(r.docNo)}
      cols={[
        { key: 'docNo', label: 'Deletion', card: 'title' },
        { key: 'at', label: 'When', type: 'date', card: 'amount', render: r => String(r.when), value: r => String(r.deletedAt) },
        { key: 'deletedBy', label: 'By', card: 'party' },
        { key: 'reason', label: 'Reason', wrap: true },
        { key: 'n', label: 'Documents', type: 'num' },
        { key: 'list', label: 'Numbers', wrap: true },
      ]} />}
    {open && <Modal wide testid="dd-detail" title={tf('Deletion {no}', { no: open.docNo })} onClose={() => setOpen(null)} actions={<Btn variant="primary" onClick={() => setOpen(null)} data-testid="dd-close">OK</Btn>}>
      <p className="small">{tf('{when} by {who}.', { when: when(open.deletedAt), who: open.deletedBy ?? '' })} {t('Reason')}: <b>{open.reason}</b></p>
      <ol className="cd-chain" data-testid="dd-docs">{open.docs.map(d => <li key={d.id} className="cd-doc" data-testid={`dd-doc-${d.no}`}>
        <label><span /><span className="cd-what"><b>{t(d.label)} {d.no}</b><span className="small muted"> · {fmtDate(d.date)}{d.party ? ` · ${d.party}` : ''}</span></span>
          <span className="cd-amt">{money(d.amount, d.currency)}</span><span className="cd-st small">{t(d.status.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()))}</span></label></li>)}</ol>
      {(open.impact.stock.length > 0 || open.impact.parties.length > 0) && <ul className="small">
        {open.impact.stock.map(s => <li key={`${s.sku}${s.whName}`}>{Number(s.qty) > 0 ? tf('{qty} {sku} came back into {wh}', { qty: s.qty, sku: s.sku, wh: s.whName }) : tf('{qty} {sku} went out of {wh}', { qty: String(-Number(s.qty)), sku: s.sku, wh: s.whName })}</li>)}
        {open.impact.parties.map(p => <li key={p.name}>{tf('{name}: balance changed by {amount}', { name: p.name, amount: money(p.change) })}</li>)}
        <li>{tf('{n} ledger entries left the books', { n: open.impact.ledger.entries })}</li></ul>}
    </Modal>}
  </div>
}
