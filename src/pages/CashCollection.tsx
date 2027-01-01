import { HeadEnd } from '../components/HeadEnd'
import { useReading } from '../lib/useReading'
import { NO } from '../lib/noName'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { DateSlicer } from '../components/DateSlicer'
import { AlarmClock, Banknote, CheckCircle2, Hourglass, Timer } from 'lucide-react'
import { useApp } from '../lib/store'
import { t, tAttr, tCount, tf } from '../lib/i18n'
import { cashCollectionOnServer, setCashCollectDaysOnServer, type CashStatus, type SCashCollection } from '../lib/server'
import { cashBySalesman, cashCollection, setCashCollectDays } from '../lib/cashcollect'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { BranchFilter, FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { Badge, Btn, PageHeader, ScopeBadge, Section } from '../components/ui'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'

/* Sales › Cash Sales Collection: every cash sale and how many days its money took to come in, so cash sales that
   are slow to be paid (and the salesmen behind them) stand out. One screen: filters at the top, the salesman summary,
   then the sales; a row opens its invoice to record the payment. The server and the demo give the same shape. */

const n = (x: string | number | null | undefined) => Number(x ?? 0)
const STATUS: Record<CashStatus, { label: string; tone: 'green' | 'amber' | 'red' | 'blue' }> = {
  collected: { label: 'Collected on time', tone: 'green' },
  collected_late: { label: 'Collected late', tone: 'amber' },
  open: { label: 'Not collected yet', tone: 'blue' },
  overdue: { label: 'Unpaid, past allowed days', tone: 'red' },
}
type Show = 'all' | 'slow' | 'overdue' | 'collected_late' | 'open' | 'collected'
const SHOW: [Show, string][] = [['all', 'All cash sales'], ['slow', 'Slow: late or unpaid past allowed days'], ['overdue', 'Unpaid, past allowed days'], ['collected_late', 'Collected late'], ['open', 'Not collected yet, within allowed days'], ['collected', 'Collected on time']]
const plural = (k: number, one: string, many = `${one}s`) => tCount(k, one, many)

export function CashCollectionPage() {
  const { idx, prefs, server, serverAct, act, busy, can, user, openDrawer } = useApp()
  const d = idx.data
  const [from, setFrom] = useState(addDays(today(), -90))
  const [to, setTo] = useState(today())
  const [salesman, setSalesman] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [editDays, setEditDays] = useState<string | null>(null)
  const [srv, setSrv] = useState<SCashCollection | null>(null)
  useReading(server && srv === null)
  const [err, setErr] = useState('')
  const mineOnly = !can('finance', 'view')
  const canSet = can('settings', 'create')
  const reload = useCallback(() => cashCollectionOnServer({ from, to }).then(r => { setSrv(r); setErr('') }, e => { setSrv(null); setErr(e instanceof Error ? e.message : String(e)) }), [from, to])
  // reload after any change in the app's data (a payment recorded from an invoice opened here)
  useEffect(() => { if (server) void reload() }, [server, reload, d])
  const all = useMemo(() => server ? srv : cashCollection(d, { from, to, asOf: today(), user, mineOnly }), [server, srv, d, from, to, user, mineOnly])
  const allowed = all?.allowedDays ?? 1
  // the branch chosen in the top bar, as on Salesman Reports
  const inBranch = useMemo(() => (all?.rows ?? []).filter(r => prefs.branch === 'all' || r.branchId === prefs.branch), [all, prefs.branch])
  const bySalesman = useMemo(() => cashBySalesman(inBranch), [inBranch])
  const people = bySalesman.map(s => ({ id: s.salesmanId, name: s.salesmanName || t(NO.salesman) }))
  const base = inBranch.filter(r => !salesman || (r.salesmanId ?? '') === salesman)
  const rows = base.filter(r => show === 'all' || (show === 'slow' ? r.status === 'overdue' || r.status === 'collected_late' : r.status === show))
  const count = (s: CashStatus) => base.filter(r => r.status === s).length
  const overdueAmt = base.filter(r => r.status === 'overdue').reduce((t, r) => t + n(r.outstanding), 0)
  const settled = base.filter(r => r.daysToCollect != null)
  const avg = settled.length ? settled.reduce((t, r) => t + n(r.daysToCollect), 0) / settled.length : null
  const slowest = settled.reduce((m, r) => Math.max(m, n(r.daysToCollect)), 0)
  const saveDays = () => {
    const v = Number(editDays)
    if (server) void serverAct(() => setCashCollectDaysOnServer(v), `Cash sales may now stay unpaid for ${plural(v, 'day')} before they show as late.`).then(r => { if (r) { setEditDays(null); void reload() } })
    else if (act(dd => setCashCollectDays(dd, v), `Cash sales may now stay unpaid for ${plural(v, 'day')} before they show as late.`)) setEditDays(null)
  }
  const pick = (s: Show) => setShow(cur => cur === s ? 'all' : s)

  return (
    <div>
      <PageHeader title="Cash Sales Collection" subtitle={<><ScopeBadge /> <span className="muted">{t('A cash sale should be paid the day it is made. This shows how many days each cash sale\'s money actually took to come in, and which are still unpaid, so slow payers and slow collectors stand out.')}{mineOnly ? ` ${t('You see your own sales.')}` : ''}</span></>} />
      <ReportFilters testid="cc-bar" clear={{ to: [addDays(today(), -90), today()], go: () => { setFrom(addDays(today(), -90)); setTo(today()); setSalesman(''); setShow('all') } }}><div className="toolbar slim">
          <label className="tf"><span>{tAttr('From')}</span><input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} data-testid="cc-from" aria-label={tAttr('From')} /></label>
          <label className="tf"><span>{tAttr('To')}</span><input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} data-testid="cc-to" aria-label={tAttr('To')} /></label>
          <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
          <FiltersBtn /><BranchFilter />
          {!mineOnly && <label className="tf mis-f"><span>{t('Salesman')}</span><select value={salesman} onChange={e => setSalesman(e.target.value)} aria-label={tAttr('Salesman')} data-testid="cc-salesman"><option value="">{t('All salesmen')}</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      </div></ReportFilters>
      {err && <div className="banner warn" data-testid="cc-error">{err}</div>}
      <div className="kpis kpis-4">
        <Kpi icon={<Banknote size={18} />} label="Cash sales" value={fmtAED(base.reduce((t, r) => t + n(r.total), 0))} sub={plural(base.length, 'invoice')} onClick={() => setShow('all')} testid="cc-kpi-all" />
        <Kpi icon={<CheckCircle2 size={18} />} label="Collected on time" value={String(count('collected'))} sub={tf('within {days}', { days: plural(allowed, 'day') })} tone="green" onClick={() => pick('collected')} testid="cc-kpi-ontime" />
        <Kpi icon={<Timer size={18} />} label="Collected late" value={String(count('collected_late'))} sub={avg != null ? tf('average {a} days to collect, slowest {b}', { a: avg.toFixed(1), b: slowest }) : 'nothing collected yet'} tone="amber" onClick={() => pick('collected_late')} testid="cc-kpi-late" />
        <Kpi icon={<AlarmClock size={18} />} label="Unpaid past allowed days" value={fmtAED(overdueAmt)} sub={`${plural(count('overdue'), 'invoice')}${count('open') ? `; ${tf('{n} more still within the allowed days', { n: count('open') })}` : ''}`} tone="red" onClick={() => pick('overdue')} testid="cc-kpi-overdue" />
      </div>

      <HeadEnd><div className="inline-form" data-testid="cc-allowed">
        <Hourglass size={16} aria-hidden />
        {editDays == null
          ? <><span>{t('A cash sale is late once it stays unpaid for more than')} <b data-testid="cc-allowed-days">{plural(allowed, 'day')}</b>.</span>{canSet && <button className="link small" onClick={() => setEditDays(String(allowed))} data-testid="cc-allowed-change">{t('Change')}</button>}</>
          : <><label className="tf"><span>{t('Allowed days (0 to 30)')}</span><input type="number" min={0} max={30} step={1} value={editDays} onChange={e => setEditDays(e.target.value)} data-testid="cc-allowed-input" /></label>
            <Btn variant="primary" disabled={busy || editDays === '' || !Number.isInteger(Number(editDays)) || Number(editDays) < 0 || Number(editDays) > 30} onClick={saveDays} data-testid="cc-allowed-save">Save</Btn>
            <Btn onClick={() => setEditDays(null)}>Cancel</Btn></>}
      </div></HeadEnd>

      {!mineOnly && <Section title="By salesman">
        <div data-testid="cc-salesmen"><DataTable tools cols={[
          { key: 'name', label: 'Salesman' }, { key: 'cashSales', label: 'Cash sales', type: 'num', total: true }, { key: 'amount', label: 'Amount', type: 'aed', total: true },
          { key: 'onTime', label: 'Collected on time', type: 'num', total: true }, { key: 'late', label: 'Collected late', type: 'num', total: true },
          { key: 'avg', label: 'Average days to collect', type: 'num' },
          { key: 'overdue', label: 'Unpaid past allowed days', type: 'num', total: true }, { key: 'overdueAmount', label: 'Unpaid amount', type: 'aed', total: true },
        ]} rows={bySalesman.map(s => ({ _id: s.salesmanId || '-', sid: s.salesmanId, name: s.salesmanName || t(NO.salesman), cashSales: s.cashSales, amount: n(s.amount), onTime: s.collectedOnTime, late: s.collectedLate, avg: s.avgDaysToCollect == null ? null : n(s.avgDaysToCollect), overdue: s.overdue, overdueAmount: n(s.overdueAmount) }))}
          onRowClick={r => { setSalesman(String(r.sid ?? '')); setShow('slow') }} empty="No cash sales in these dates." /></div>
        <p className="small muted rep-about">{t('Click a salesman to see only their slow cash sales. Sorted with the most unpaid first.')}</p>
      </Section>}

      <Section title="Cash sales" actions={<select value={show} onChange={e => setShow(e.target.value as Show)} aria-label={tAttr('Show')} data-testid="cc-show">{SHOW.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>}>
        <div data-testid="cc-rows"><DataTable tools cols={[
          { key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Invoice' }, { key: 'customer', label: 'Customer' }, ...(mineOnly ? [] : [{ key: 'salesman', label: 'Salesman' }]),
          { key: 'total', label: 'Amount', type: 'aed' as const, total: true }, { key: 'outstanding', label: 'Still unpaid', type: 'aed' as const, total: true },
          { key: 'settledOn', label: 'Collected on', type: 'date' as const }, { key: 'days', label: 'Days taken', type: 'num' as const },
          { key: 'status', label: 'Status', render: r => <span data-testid={`cc-status-${r.doc}`}><Badge tone={STATUS[r.st as CashStatus].tone}>{t(STATUS[r.st as CashStatus].label)}</Badge></span> },
        ]} rows={rows.map(r => ({ _id: r.invoiceId, doc: r.docNo, date: r.date, customer: r.customerName, salesman: r.salesmanName ?? t(NO.salesman), total: n(r.total), outstanding: n(r.outstanding),
          settledOn: r.settledOn ?? '', days: r.settledOn ? n(r.daysToCollect) : n(r.daysOpen), st: r.status, status: STATUS[r.status].label }))}
          onRowClick={r => openDrawer({ kind: 'invoice', id: String(r._id) })} empty={show === 'all' ? 'No cash sales in these dates. Choose Cash sale on a new sales invoice to track it here.' : 'None in these dates.'} /></div>
        <p className="small muted rep-about">{tf(server ? 'Days taken: from the invoice date to the payment or credit note that cleared it, or to today ({date}) while it is unpaid. A cash sale is one marked Cash sale on the invoice.' : 'Days taken: from the invoice date to the payment or credit note that cleared it, or to today ({date}) while it is unpaid. A cash sale is one marked Cash sale on the invoice, or paid in full into a cash account on the day.', { date: fmtDate(today()) })}</p>
      </Section>
    </div>
  )
}
