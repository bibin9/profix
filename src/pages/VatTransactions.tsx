/* 29 Dec (Delmon's required reports): the VAT figures of a period document by document. One page with a tab for each list
   they asked for: summary, output, input, 5% sales, 5% purchases, and credit and debit notes. The rows are the ones the
   VAT 201 return adds up, so output comes to its box 12 and input to its box 13. */
import { useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Scale } from 'lucide-react'
import { useApp } from '../lib/store'
import { t, tf } from '../lib/i18n'
import { vatTransactionsOnServer, type VatTxn } from '../lib/server'
import { useOnReportBar, usePageExport } from '../lib/exportActions'
import { FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { DateSlicer } from '../components/DateSlicer'
import { DataTable, toCsv, type Col, type Row } from '../components/DataTable'
import { EmptyState, PageHeader } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { VAT_DOC_NAME, vatDocOpens } from '../drawers/VatBox'
import { downloadText, fmtAED, fmtAEDShort, fmtRange, round2, today } from '../lib/util'

const RATE: Record<string, string> = { standard: 'Standard 5%', zero: 'Zero-rated', exempt: 'Exempt', reverse: 'Reverse charge' }
const NOTES = new Set<VatTxn['doc']>(['credit-note', 'purchase-return'])
const TABS = [
  ['summary', 'Summary', () => true],
  ['output', 'Output VAT', (r: VatTxn) => r.side === 'output'],
  ['input', 'Input VAT', (r: VatTxn) => r.side === 'input'],
  ['sales5', '5% sales', (r: VatTxn) => r.side === 'output' && r.kind === 'standard'],
  ['purchases5', '5% purchases', (r: VatTxn) => r.side === 'input' && r.kind === 'standard'],
  ['notes', 'Credit and debit notes', (r: VatTxn) => NOTES.has(r.doc) && !(r.side === 'output' && r.doc === 'purchase-return')],
  ['all', 'All transactions', () => true],
] as const
type Tab = (typeof TABS)[number][0]
const sum = (rs: VatTxn[], k: 'amount' | 'vat') => round2(rs.reduce((s, r) => s + Number(r[k]), 0))

export function VatTransactionsPage() {
  const { idx, openDrawer, can } = useApp()
  const onBar = useOnReportBar()
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`), [to, setTo] = useState(today())
  const [tab, setTab] = useState<Tab>('summary')
  const [got, setGot] = useState<{ rows?: VatTxn[]; err?: string }>({})
  useEffect(() => {
    let live = true
    vatTransactionsOnServer(from, to).then(r => { if (live) setGot({ rows: r.rows }) }, (e: Error) => { if (live) setGot({ err: e.message }) })
    return () => { live = false }
  }, [from, to, idx.data])
  const all = useMemo(() => got.rows ?? [], [got.rows])
  const list = all.filter(TABS.find(x => x[0] === tab)![2])
  const out = all.filter(r => r.side === 'output'), inp = all.filter(r => r.side === 'input')
  const due = round2(sum(out, 'vat') - sum(inp, 'vat'))
  const sideName = (r: VatTxn) => t(r.side === 'output' ? 'Output' : 'Input')

  const docCols: Col[] = [
    { key: 'no', label: 'Document', sticky: true, card: 'title' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Type', card: 'status' },
    ...(tab === 'all' || tab === 'notes' ? [{ key: 'side', label: 'Side' } as Col] : []),
    { key: 'party', label: 'Customer or supplier', noProfile: true, card: 'party' }, { key: 'trn', label: 'TRN' }, { key: 'branch', label: 'Branch', defaultHidden: true }, { key: 'rate', label: 'VAT rate' },
    { key: 'net', label: 'Net amount', type: 'aed', total: true }, { key: 'vat', label: 'VAT', type: 'aed', total: true, card: 'amount' }, { key: 'gross', label: 'Total with VAT', type: 'aed', total: true },
  ]
  const docRows: Row[] = list.map((r, i) => ({ _id: `${r.side}|${r.doc}|${r.id}|${r.kind}|${i}`, _txn: r, no: r.docNo, date: r.date, type: t(VAT_DOC_NAME[r.doc]), side: sideName(r), party: r.party, trn: r.trn, branch: r.branch, rate: t(RATE[r.kind] ?? r.kind), net: Number(r.amount), vat: Number(r.vat), gross: round2(Number(r.amount) + Number(r.vat)) }))
  // the summary: one line for each side and rate, credit and debit notes apart; a click opens the list behind it
  const sumRows: Row[] = (['output', 'input'] as const).flatMap(side => ['standard', 'zero', 'exempt', 'reverse'].flatMap(kind => [false, true].flatMap(notes => {
    const rs = all.filter(r => r.side === side && r.kind === kind && NOTES.has(r.doc) === notes)
    return rs.length ? [{ _id: `${side}|${kind}|${notes}`, _tab: notes ? 'notes' : kind === 'standard' ? (side === 'output' ? 'sales5' : 'purchases5') : side, side: t(side === 'output' ? 'Output' : 'Input'), rate: t(RATE[kind]!), what: t(notes ? (side === 'output' && kind !== 'reverse' ? 'Credit notes' : 'Debit notes') : side === 'output' && kind !== 'reverse' ? 'Sales' : 'Purchases and expenses'), docs: rs.length, net: sum(rs, 'amount'), vat: sum(rs, 'vat') }] : []
  })))
  const sumCols: Col[] = [{ key: 'side', label: 'Side', card: 'title' }, { key: 'rate', label: 'VAT rate', card: 'status' }, { key: 'what', label: 'Documents', card: 'party' }, { key: 'docs', label: 'Count', type: 'num' }, { key: 'net', label: 'Net amount', type: 'aed' }, { key: 'vat', label: 'VAT', type: 'aed', card: 'amount' }]
  const cols = tab === 'summary' ? sumCols : docCols, rows = tab === 'summary' ? sumRows : docRows
  const label = TABS.find(x => x[0] === tab)![1]
  const exportBtn = usePageExport({ own: rows.length ? { csv: () => downloadText(`vat-${tab}-${from}-${to}.csv`, toCsv(cols, rows)) } : {}, allow: can('reports', 'export'), onBar, testid: 'vt-export' })
  return (
    <div className="report" data-testid="vat-transactions">
      <PageHeader title="VAT Transaction Details" subtitle={<span className="muted">{t('Every document in the VAT figures of the period. The totals are the same as the VAT 201 return.')}</span>} actions={exportBtn} />
      <ReportFilters testid="vt-bar" clear={{ to: [`${today().slice(0, 7)}-01`, today()], go: () => { setFrom(`${today().slice(0, 7)}-01`); setTo(today()) } }}><div className="toolbar slim">
        {!got.err && <div className="seg" role="tablist" aria-label={t('VAT lists')}>{TABS.map(([id, l]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)} data-testid={`vt-tab-${id}`}>{t(l)}</button>)}</div>}
        <label className="tf"><span>{t('From')}</span><input type="date" value={from} max={to} onChange={e => setFrom(e.target.value || from)} data-testid="vt-from" /></label>
        <label className="tf"><span>{t('To')}</span><input type="date" value={to} min={from} onChange={e => setTo(e.target.value || to)} data-testid="vt-to" /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a || from); setTo(b || to) }} /><FiltersBtn />
        
      </div></ReportFilters>
      {got.err && <p className="field-error" role="alert" data-testid="vt-error">{got.err}</p>}
      {got.rows && <div className="kpis kpis-3">
        <Kpi label="Output VAT" value={fmtAEDShort(sum(out, 'vat'))} sub={tf('On {n}', { n: fmtAED(sum(out, 'amount')) })} icon={<ArrowUpRight size={18} />} />
        <Kpi label="Input VAT" value={fmtAEDShort(sum(inp, 'vat'))} sub={tf('On {n}', { n: fmtAED(sum(inp, 'amount')) })} icon={<ArrowDownLeft size={18} />} />
        <Kpi label={due < 0 ? 'VAT to claim back' : 'VAT to pay'} value={fmtAEDShort(Math.abs(due))} sub={fmtRange(from, to)} tone={due > 0 ? 'amber' : 'green'} icon={<Scale size={18} />} />
      </div>}
      {!got.err && <div className="card table-card" data-testid="vt-table"><DataTable key={tab} tools={tab !== 'summary'} caption={label} cols={cols} rows={rows} rowName={r => String(r.no ?? r.what)}
        onRowClick={r => { if (r._tab) setTab(r._tab as Tab); else { const o = vatDocOpens(r._txn as VatTxn); if (o) openDrawer(o) } }}
        empty={got.rows ? <EmptyState title="No VAT documents">{t('Nothing with VAT in this period. Widen the dates.')}</EmptyState> : t('Loading…')} /></div>}
      {rows.length > 0 && <p className="small muted rep-about">{t(tab === 'summary' ? 'Click a line to see its documents.' : 'Click a line to open the document.')}</p>}
    </div>
  )
}
