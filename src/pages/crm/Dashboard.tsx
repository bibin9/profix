/* CRM stage 2d: the dashboard on CRM Home (BRD CRM-12). One row of filters for everything on the page, the figures this person
   chose (or the usual ones for an owner, a manager or a salesperson) with the period before, and what is behind them. */
import { NO } from '../../lib/noName'
import { useMemo, useState, type ReactNode } from 'react'
import { DateSlicer } from '../../components/DateSlicer'
import { ArrowRight, Filter, SlidersHorizontal } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useApp } from '../../lib/store'
import { ss } from '../../lib/tenants'
import { isRtl, t as tr, tCount, tf } from '../../lib/i18n'
import { useChartMotion } from '../../lib/motion'
import { crmCities, crmPeople, soldLines, wonRows } from '../../lib/crmReports'
import { dashBefore, dashCharts, dashKpis, dashNext, dashPeople, dashRange, DASH_PERIODS, KPI_IDS, KPI_LABELS, PERIOD_KIND, TOP, USUAL, type DashFilter, type DashGo, type DashKpi, type DashPart, type DashPeriod, type DashView, type KpiId } from '../../lib/crmDash'
import type { Filters } from '../../lib/types'
import { fmtAED, fmtAEDShort, fmtRange, monthLabel, round2, today } from '../../lib/util'
import { DataTable } from '../../components/DataTable'
import { ItemOptions } from '../../components/LazyOptions'
import { WrapSelect } from '../../components/MasterSelect'
import { Delta } from '../../components/Kpi'
import { Btn, Modal } from '../../components/ui'
import { RxPie } from '../../reports/rx/RxPie'
import { useGoReport } from '../../reports/dashBits'

const KEPT = 'crm.dash'
interface Picks { period: DashPeriod | 'Custom'; from: string; to: string; person: string; customer: string; city: string; sku: string }

/** The filters of the CRM dashboard. They stay as set while the browser tab is open, and the branch is the one at the top of the page. */
export function useCrmDash() {
  const { idx, prefs, user, can } = useApp()
  const view: DashView = can('finance', 'view') ? 'owner' : can('crm', 'post') && can('crm', 'export') && (idx.data.crmSetup?.scope ?? 'all') !== 'own' ? 'manager' : 'salesperson'
  // a salesperson starts on their own figures
  const usual = useMemo<Picks>(() => ({ period: 'This month', ...dashRange('This month'), person: view === 'salesperson' && crmPeople(idx.data).includes(user.name) ? user.name : 'all', customer: 'all', city: 'all', sku: 'all' }), [view, user.name, idx.data])
  const [mine, setMine] = useState<Partial<Picks>>(() => { try { const k = JSON.parse(ss.get(KEPT) ?? 'null') as { user: string; picks: Partial<Picks> } | null; return k?.user === user.id ? k.picks : {} } catch { return {} } })
  const picks: Picks = { ...usual, ...mine }, days = picks.period === 'Custom' ? { from: picks.from, to: picks.to } : dashRange(picks.period)
  const set = (p: Partial<Picks>) => setMine(m => { const next = { ...m, ...p }; ss.set(KEPT, JSON.stringify({ user: user.id, picks: next })); return next })
  const kind = picks.period === 'Custom' ? undefined : PERIOD_KIND[picks.period]
  const f = useMemo<DashFilter>(() => ({ from: days.from, to: days.to, asOf: today(), branch: prefs.branch, customer: picks.customer, sku: picks.sku, person: picks.person, city: picks.city, period: kind }), [days.from, days.to, prefs.branch, picks.customer, picks.sku, picks.person, picks.city, kind])
  const changed = (Object.keys(usual) as (keyof Picks)[]).some(k => k !== 'from' && k !== 'to' && picks[k] !== usual[k])
  return { view, picks: { ...picks, ...days }, set, clear: () => { ss.remove(KEPT); setMine({}) }, changed, f }
}
type Dash = ReturnType<typeof useCrmDash>

const amount = (k: Pick<DashKpi, 'type'>, v: number | null | undefined) => (v == null ? '—' : k.type === 'aed' ? fmtAEDShort(v) : k.type === 'pct' ? `${(v * 100).toFixed(1)}%` : v.toLocaleString('en-US'))
/** Counts that name an amount of money read as money. */
const subText = ([text, vals]: DashKpi['sub']) => tf(text, Object.fromEntries(Object.entries(vals ?? {}).map(([k, v]) => [k, typeof v === 'number' && ['sales', 'target', 'value'].includes(k) ? fmtAEDShort(v) : v])))

/** `more`: every figure and chart; otherwise the few that matter most. `children`: the chart that stands beside the sales. */
export function CrmDashboard({ dash, more, children }: { dash: Dash; more: boolean; children?: ReactNode }) {
  const { idx, prefs, setPrefs, navigate, openDrawer, can, pagesOf } = useApp()
  const { f, picks, set, view } = dash, d = idx.data, goReport = useGoReport()
  const [choosing, setChoosing] = useState(false), [list, setList] = useState<'sales' | 'won' | null>(null)
  const before = dashBefore(f.from, f.to), all = useMemo(() => dashKpis(idx, f, dashBefore(f.from, f.to)), [idx, f]), parts = useMemo(() => dashCharts(idx, f), [idx, f])
  const chosen = (prefs.crmKpis ?? []).filter((k): k is KpiId => k in all), ids = chosen.length ? chosen : more ? [...TOP[view], ...USUAL[view].filter(k => !TOP[view].includes(k))] : TOP[view]
  // a filter that is set is never hidden
  const narrow = f.customer !== 'all' || f.city !== 'all' || f.sku !== 'all', [wide, setWide] = useState(narrow), filters = wide || narrow
  const opens = (g: DashGo) => ('list' in g ? true : 'report' in g ? can('reports', 'view') && pagesOf('reports').some(p => p.id === g.report) : pagesOf('crm').some(p => p.id === g.page))
  const go = (g: DashGo) => { if ('list' in g) setList(g.list); else if ('report' in g) goReport(g.report, g.patch); else navigate({ module: 'crm', page: g.page }) }
  const patch: Partial<Filters> = { from: f.from, to: f.to, asOf: f.asOf, customer: f.customer, sku: f.sku, person: f.person ?? 'all', city: f.city ?? 'all' }
  const toReport = (report: string, more: Partial<Filters> = {}) => { const g: DashGo = { report, patch: { ...patch, ...more } }; return opens(g) ? () => go(g) : undefined }
  const people = useMemo(() => (view === 'salesperson' ? [] : dashPeople(idx, f)), [idx, f, view]), next = useMemo(() => (view === 'salesperson' ? dashNext(idx, f) : []), [idx, f, view])
  return (
    <section className="crm-dash" data-testid="crm-dash" aria-label={tr('CRM dashboard')}>
      <div className="toolbar" role="search" aria-label={tr('Dashboard filters')}>
        <label className="tf"><span>{tr('Period')}</span><select value={picks.period} onChange={e => set(e.target.value === 'Custom' ? { period: 'Custom', from: f.from, to: f.to } : { period: e.target.value as DashPeriod })} data-testid="cd-period">
          {DASH_PERIODS.map(p => <option key={p} value={p}>{tr(p)}</option>)}<option value="Custom">{tr('Custom')}</option></select></label>
        {picks.period === 'Custom' && <>
          <label className="tf"><span>{tr('From')}</span><input type="date" value={f.from} max={f.to} onChange={e => e.target.value && set({ from: e.target.value })} data-testid="cd-from" /></label>
          <label className="tf"><span>{tr('To')}</span><input type="date" value={f.to} min={f.from} onChange={e => e.target.value && set({ to: e.target.value })} data-testid="cd-to" /></label>
          <DateSlicer from={f.from} to={f.to} onChange={(a, b) => set({ from: a, to: b })} /></>}
        <label className="tf"><span>{tr('Salesperson')}</span><select value={f.person} onChange={e => set({ person: e.target.value })} data-testid="cd-person">
          <option value="all">{tr('All salespeople')}</option>{crmPeople(d).map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        {filters && <>
        <label className="tf"><span>{tr('Customer')}</span><WrapSelect value={f.customer} onChange={e => set({ customer: e.target.value })} data-testid="cd-customer">
          <option value="all">{tr('All customers')}</option>{d.customers.filter(c => !c.internal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</WrapSelect></label>
        <label className="tf"><span>{tr('Territory')}</span><select value={f.city} onChange={e => set({ city: e.target.value })} data-testid="cd-city">
          <option value="all">{tr('All territories')}</option>{crmCities(d).map(c => <option key={c} value={c}>{tr(c)}</option>)}</select></label>
        <label className="tf"><span>{tr('Product')}</span><WrapSelect value={f.sku} onChange={e => set({ sku: e.target.value })} data-testid="cd-sku" data-rec-kind="item">
          <option value="all">{tr('All products')}</option><ItemOptions items={d.items} value={f.sku} /></WrapSelect></label></>}
        <div className="toolbar-spacer" />
        {dash.changed && <Btn variant="link" onClick={dash.clear} data-testid="cd-clear">{tr('Clear all')}</Btn>}
        {!filters && <Btn icon={<Filter size={16} />} onClick={() => setWide(true)} data-testid="cd-more-filters">{tr('More filters')}</Btn>}
        <Btn icon={<SlidersHorizontal size={16} />} onClick={() => setChoosing(true)} data-testid="cd-choose">{tr('Choose figures')}</Btn>
      </div>
      <p className="small muted crm-dash-range" data-testid="cd-range">{tf('{period}, compared with {before}', { period: fmtRange(f.from, f.to), before: fmtRange(before.from, before.to) })}</p>
      <div className="ws-cards">
        {ids.map(id => { const k = all[id], can1 = opens(k.go), diff = k.before == null || k.value == null ? null : k.type === 'pct' ? k.value - k.before : k.before ? (k.value - k.before) / Math.abs(k.before) : null
          return <button key={id} className={`ws-card${k.tone ? ' ' + k.tone : ''}`} disabled={!can1} onClick={() => go(k.go)} data-testid={`ws-card-${k.label}`}>
            <span className="ws-card-label">{tr(k.label)}</span><span className="ws-card-value">{amount(k, k.value)}</span>
            {diff != null && <span className="kpi-delta"><Delta value={diff} good={k.good !== false} points={k.type === 'pct'} label={tf('from {before}', { before: amount(k, k.before) })} /></span>}
            <span className="small muted">{subText(k.sub)}</span></button> })}
      </div>
      <div className="crm-dash-grid">
        <Chart title="Sales by month" note="Last 12 months, before VAT" data={parts.sales} name={m => monthLabel(m).replace(/ \d+$/, '')} full={monthLabel} fmt={fmtAEDShort} tip={fmtAED} onOpen={() => setList('sales')} openLabel="Invoices of the period" testid="cd-sales" />
        {children}
        {more && <>
        <section className="card chart-card" data-testid="cd-sources"><Head title="Where leads come from" note="Leads added in the period" onOpen={toReport('crm-sources')} />
          {parts.sources.length ? <RxPie data={parts.sources} fmt={v => String(v)} label={tr('Where leads come from')} centre="Count" testid="cd-sources-chart" minSlices={1} /> : <Empty />}</section>
        <Chart title="Open deals by age" note="Value today, by days since the deal was opened" data={parts.ageing} name={tr} full={tr} fmt={fmtAEDShort} tip={v => fmtAED(v)} onOpen={toReport('crm-ageing')} onPick={n => toReport('crm-ageing', { segment: { key: 'band', value: n, label: tr(n) } })?.()} testid="cd-ageing" />
        <Chart title="Customers kept" note="Bought again the month after, full months only" data={parts.retention} name={m => monthLabel(m).replace(/ \d+$/, '')} full={monthLabel} fmt={v => `${Math.round(v * 100)}%`} tip={v => `${(v * 100).toFixed(1)}%`} pct onOpen={toReport('crm-retention', { from: `${parts.retention[0]!.name}-01`, to: today() })} testid="cd-retention" /></>}
      </div>
      {view !== 'salesperson' ? <section className="card" data-testid="cd-people"><Head title="Salespeople" note="Best sales first" onOpen={toReport('crm-people', { customer: 'all', sku: 'all' })} />
        <DataTable compact rows={people.slice(0, more ? 8 : 5).map(p => ({ ...p, _id: p.owner }))} empty={tr('No work or sales by salespeople in this period.')} onRowClick={r => set({ person: String(r.owner) })} cols={[{ key: 'owner', label: 'Salesperson' }, { key: 'sales', label: 'Sales', type: 'aed' }, { key: 'won', label: 'Deals won', type: 'num' }, { key: 'wonValue', label: 'Value won', type: 'aed' }, { key: 'pipeline', label: 'Open pipeline', type: 'aed' }, { key: 'leads', label: 'Leads', type: 'num' }, { key: 'late', label: 'Follow-ups overdue', type: 'num' }]} /></section>
        : <section className="card" data-testid="cd-next"><Head title="Next follow-ups" note="Overdue and the next 14 days" onOpen={pagesOf('crm').some(p => p.id === 'my-work') ? () => navigate({ module: 'crm', page: 'my-work' }) : undefined} openLabel="My Work" />
          <DataTable compact rows={next.slice(0, more ? 8 : 5).map(a => ({ ...a, _id: a.id }))} empty={tr('Nothing is planned. Book the next call or visit from a lead or a deal.')} onRowClick={r => openDrawer({ kind: 'activity-new', id: String(r.id) })} cols={[{ key: 'due', label: 'Due date', type: 'date' }, { key: 'type', label: 'Type', render: r => tr(r.type === 'Call' ? 'Phone call' : String(r.type)) }, { key: 'subject', label: 'Subject' }, { key: 'about', label: 'Related to' }, { key: 'result', label: 'Status', render: r => <span className={r.result === 'Overdue' ? 'warn-text' : undefined}>{tr(String(r.result))}</span> }]} /></section>}
      {choosing && <ChooseFigures now={chosen.length ? chosen : USUAL[view]} usual={USUAL[view]} onClose={() => setChoosing(false)} onSave={k => { setPrefs(p => ({ ...p, crmKpis: k && k.join() === KPI_IDS.filter(x => USUAL[view].includes(x)).join() ? undefined : k })); setChoosing(false) }} />}
      {list && <Behind what={list} f={f} onClose={() => setList(null)} />}
    </section>
  )
}

function Head({ title, note, onOpen, openLabel = 'Open report' }: { title: string; note: string; onOpen?: () => void; openLabel?: string }) {
  return <div className="card-head"><h3>{tr(title)}</h3><span className="small muted">{tr(note)}</span>{onOpen && <button type="button" className="link small crm-dash-open" onClick={onOpen} aria-label={`${tr(openLabel)}: ${tr(title)}`}>{tr(openLabel)} <ArrowRight size={13} aria-hidden /></button>}</div>
}
const Empty = () => <p className="ws-pie-empty muted">{tr('Nothing to show for this choice.')}</p>
function Chart({ title, note, data, name, full, fmt, tip, pct, onOpen, openLabel, onPick, testid }: { title: string; note: string; data: DashPart[]; name: (n: string) => string; full: (n: string) => string; fmt: (v: number) => string; tip: (v: number) => string; pct?: boolean; onOpen?: () => void; openLabel?: string; onPick?: (name: string) => void; testid: string }) {
  const anim = useChartMotion(data)
  return <section className="card chart-card" data-testid={testid}><Head title={title} note={note} onOpen={onOpen} openLabel={openLabel} />
    {data.some(x => x.value) ? <div><ResponsiveContainer width="100%" height={210}>
      <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
        <CartesianGrid vertical={false} stroke="#e6eaf0" /><XAxis reversed={isRtl()} dataKey="name" tickFormatter={name} tick={{ fontSize: 12 }} interval="preserveStartEnd" /><YAxis orientation={isRtl() ? 'right' : 'left'} tickFormatter={fmt} width={pct ? 48 : 82} tick={{ fontSize: 12 }} domain={pct ? [0, 1] : undefined} />
        <Tooltip formatter={v => [tip(Number(v)), tr(title)]} labelFormatter={n => full(String(n))} cursor={{ fill: '#f0f4f8' }} />
        <Bar dataKey="value" fill="var(--teal, #0f766e)" radius={[4, 4, 0, 0]} maxBarSize={40} cursor={onPick ? 'pointer' : undefined} onClick={onPick ? e => onPick(String((e as unknown as DashPart).name)) : undefined} {...anim} />
      </BarChart></ResponsiveContainer></div> : <Empty />}
  </section>
}

/** The figures on the dashboard: this person's own choice, kept with their other screen settings. */
function ChooseFigures({ now, usual, onClose, onSave }: { now: KpiId[]; usual: KpiId[]; onClose: () => void; onSave: (k: KpiId[] | undefined) => void }) {
  const [on, setOn] = useState<KpiId[]>(now)
  return <Modal title="Choose figures" onClose={onClose} testid="cd-choose-popup" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={!on.length} title={on.length ? undefined : tr('Tick at least one figure.')} onClick={() => onSave(KPI_IDS.filter(k => on.includes(k)))} data-testid="cd-choose-save">Save</Btn></>}>
    <p className="small muted">{tr('Tick the figures to show at the top of your CRM Home. Only your own screen changes.')}</p>
    <div className="crm-dash-ticks">{KPI_IDS.map(k => <label key={k} className="check"><input type="checkbox" checked={on.includes(k)} onChange={e => setOn(o => (e.target.checked ? [...o, k] : o.filter(x => x !== k)))} data-testid={`cd-tick-${k}`} /> {tr(KPI_LABELS[k])}</label>)}</div>
    <Btn variant="link" onClick={() => setOn(usual)} data-testid="cd-choose-usual">{tr('Back to the usual figures')}</Btn>
  </Modal>
}

/** The invoices or the deals behind a figure, without leaving the page. */
function Behind({ what, f, onClose }: { what: 'sales' | 'won'; f: DashFilter; onClose: () => void }) {
  const { idx, openDrawer } = useApp()
  const rows = useMemo(() => {
    if (what === 'won') return wonRows(idx, f).map(w => ({ _id: w.id, no: w.no, date: w.wonOn, title: w.title, customer: w.customer, owner: w.owner, amount: w.value }))
    const by = new Map<string, { _id: string; no: string; date: string; customer: string; owner: string; amount: number; inv: string }>()
    for (const l of soldLines(idx, f)) { const k = `${l.kind}|${l.doc}|${l.invoiceId}`, r = by.get(k); if (r) r.amount = round2(r.amount + l.net); else by.set(k, { _id: k, no: l.kind === 'return' ? l.doc : l.invoice, date: l.date, customer: l.customer, owner: l.salesmanId ? l.salesman : NO.salesman, amount: round2(l.net), inv: l.invoiceId }) }
    return [...by.values()].sort((a, b) => b.date.localeCompare(a.date))
  }, [what, idx, f])
  return <Modal wide title={what === 'won' ? 'Deals won in the period' : 'Invoices and credit notes in the period'} onClose={onClose} testid="cd-behind" actions={<Btn onClick={onClose}>Close</Btn>}>
    <p className="small muted">{fmtRange(f.from, f.to)} · {tCount(rows.length, 'row', 'rows')}</p>
    <DataTable compact rows={rows} empty={tr('Nothing in this period.')} onRowClick={r => { onClose(); openDrawer(what === 'won' ? { kind: 'deal', id: String(r._id) } : { kind: 'invoice', id: String(r.inv) }) }}
      cols={[{ key: 'no', label: 'Number' }, { key: 'date', label: 'Date', type: 'date' }, ...(what === 'won' ? [{ key: 'title', label: 'Deal' }] : []), { key: 'customer', label: 'Customer' }, { key: 'owner', label: 'Salesperson', render: r => (r.owner === NO.salesman ? tr(NO.salesman) : String(r.owner)) }, { key: 'amount', label: 'Amount', type: 'aed', total: true }]} />
  </Modal>
}
