import { BranchFilter, FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { NO } from '../lib/noName'
import { PrintBrand } from '../components/PrintBrand'
import { isRtl, t, t as tAria } from '../lib/i18n'
import { DateSlicer } from '../components/DateSlicer'
/* Sales Performance: targets and achievement, who sold the most, which region and area the revenue came from and
   which salesman led there, what each type of customer buys, and how the customer base is moving. Each tab opens in
   the report builder for anyone who wants to cut it another way. */
import { useMemo, useState, type ReactNode } from 'react'
import { useOnReportBar } from '../lib/exportActions'
import { usePageExport } from '../lib/exportActions'
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Award, Building2, CalendarClock, Copy, Crown, Flame, Gauge, Medal, Repeat, Sparkles, Target, TrendingUp, UserMinus, UserPlus, Users, Wand2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { DataTable, toCsv, type Col, type Row } from '../components/DataTable'
import { SalesProfitBtn } from '../components/SalesProfitBtn'
import { Badge, Btn, EmptyState, PageHeader, ScopeBadge } from '../components/ui'
import { Delta, Kpi } from '../components/Kpi'
import { chart } from '../lib/theme'
import { TONE_COLOR } from './rx/palette'
import { RxPie } from './rx/RxPie'
import { pieSlices } from './rx/pieSlices'
import { useSteadyChart } from '../lib/chartData'
import { addDays, cx, downloadText, fmtAED, fmtAEDShort, fmtAxis, today, fmtRange } from '../lib/util'
import { UNTAGGED, salesmenOf } from '../lib/trade'
import { RESTRICTED, RESTRICTED_NOTE, costRestricted } from '../lib/costAccess'
import { SERVER, salesTargetOnServer } from '../lib/server'
import { targetOf } from '../lib/salesperf'
import { builderLink } from './reportBuilder'
import type { BuilderSpec } from '../lib/types'
import {
  CUSTOMER_DIMS, addMonths, baseSummary, byArea, bySegment, copyTargets, customerBase, leaderboard, monthLabel, monthTargets, segmentMatrix, setSalesmanTarget, stars, targetHistory,
  type CustomerDim, type CustomerStatus, type Pace,
} from '../lib/salesperf'

type Tab = 'targets' | 'leaders' | 'areas' | 'customers' | 'base'
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'targets', label: 'Targets', icon: <Target size={15} /> }, { id: 'leaders', label: 'Salesman leaderboard', icon: <Crown size={15} /> },
  { id: 'areas', label: 'Regions & areas', icon: <Gauge size={15} /> }, { id: 'customers', label: 'Business types', icon: <Building2 size={15} /> }, { id: 'base', label: 'Customer base', icon: <Repeat size={15} /> },
]
type Preset = 'month' | 'last-month' | '30' | '90' | 'ytd' | 'custom'
const PRESETS: { id: Preset; label: string }[] = [{ id: 'month', label: 'This month' }, { id: 'last-month', label: 'Last month' }, { id: '30', label: 'Last 30 days' }, { id: '90', label: 'Last 90 days' }, { id: 'ytd', label: 'Year to date' }, { id: 'custom', label: 'Custom dates' }]
function range(p: Preset, t: string): { from: string; to: string } {
  const m = t.slice(0, 7)
  if (p === 'month') return { from: `${m}-01`, to: t }
  if (p === 'last-month') { const lm = addMonths(m, -1); return { from: `${lm}-01`, to: addDays(`${m}-01`, -1) } }
  if (p === '90') return { from: addDays(t, -89), to: t }
  if (p === 'ytd') return { from: `${t.slice(0, 4)}-01-01`, to: t }
  return { from: addDays(t, -29), to: t }
}
/** Axis labels without the currency, which the page already states. */
const ax = (v: number) => fmtAxis(v).replace(/^[A-Z]{3} /, '')
const pct = (v: number | null | undefined, dp = 0) => v == null ? '—' : `${(v * 100).toFixed(dp)}%`
const PACE_TONE: Record<Pace, 'green' | 'teal' | 'amber' | 'red' | 'neutral'> = { Achieved: 'green', 'On track': 'teal', Behind: 'amber', 'At risk': 'red', Closed: 'neutral' }
const STATUS_TONE: Record<CustomerStatus, 'green' | 'blue' | 'amber' | 'red'> = { New: 'green', Returning: 'blue', Slipping: 'amber', Dormant: 'red' }
const Ach = ({ v }: { v: number | null }) => v == null ? <span className="muted">—</span>
  : <span className={cx('sm-ach', v >= 1 ? 'ok' : v >= 0.7 ? 'mid' : 'low')}><i style={{ width: `${Math.min(100, v * 100)}%` }} />{(v * 100).toFixed(0)}%</span>
const SERIES = () => [chart.accent, chart.dark, chart.light, chart.muted, chart.mid, '#b7791f', '#9b2c2c', '#2b6cb0']

export function SalesPerformancePage() {
  const onBar = useOnReportBar()
  const { idx, prefs, openDrawer, act, can, toast, user, navigate, serverAct } = useApp()
  const d = idx.data
  const t = today()
  const [tab, setTab] = useState<Tab>('targets')
  const [preset, setPreset] = useState<Preset>('30')
  const [custom, setCustom] = useState(() => range('90', t))
  const { from, to } = preset === 'custom' ? custom : range(preset, t)
  const dates = (a: string, b: string) => { setPreset('custom'); setCustom({ from: a, to: b }) }
  const branch = prefs.branch
  // early in a month the current month says little: open on last month until the 10th
  const month0 = Number(t.slice(8, 10)) < 10 ? addMonths(t.slice(0, 7), -1) : t.slice(0, 7), [month, setMonth] = useState(month0)
  const [level, setLevel] = useState<'region' | 'area'>('region')
  const [dim, setDim] = useState<CustomerDim>('category')
  const [mcol, setMcol] = useState<'category' | 'brand' | 'item'>('category')
  const [status, setStatus] = useState<'all' | CustomerStatus>('all')
  // on the server, targets are a sales manager's to set (creating and posting sales)
  const editable = SERVER ? can('sales', 'create') && can('sales', 'post') : can('sales', 'create')
  const copyOnServer = (m: string, up: number) => {
    const later = [addMonths(m, 1), addMonths(m, 2), addMonths(m, 3)]
    const jobs = salesmenOf(idx.data).filter(x => x.active).flatMap(sm => { const base = targetOf(idx.data, sm.id, m); return later.map(mm => [sm.id, mm, Math.round(base * (1 + up / 100) / 1000) * 1000] as const) })
    return serverAct(async () => { for (const [id, mm, v] of jobs) await salesTargetOnServer(id, mm, v) }, `Copied ${monthLabel(m)} targets to the next three months${up ? `, ${up > 0 ? '+' : ''}${up}%` : ''}.`)
  }

  const months = useMemo(() => Array.from({ length: 7 }, (_, i) => addMonths(t.slice(0, 7), i - 5)), [t])
  const targets = useMemo(() => monthTargets(idx, month, t, branch), [idx, month, t, branch])
  const history = useMemo(() => targetHistory(idx, months, branch), [idx, months, branch])
  const leaders = useMemo(() => leaderboard(idx, from, to, branch), [idx, from, to, branch])
  const areas = useMemo(() => byArea(idx, from, to, level, branch), [idx, from, to, level, branch])
  const segs = useMemo(() => bySegment(idx, from, to, dim, branch), [idx, from, to, dim, branch])
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useSteadyChart([targets, leaders, areas, segs]).anim
  const matrix = useMemo(() => segmentMatrix(idx, from, to, dim, mcol, branch), [idx, from, to, dim, mcol, branch])
  const base = useMemo(() => customerBase(idx, from, to, branch), [idx, from, to, branch])
  const baseSum = useMemo(() => baseSummary(base), [base])
  const periodText = `${fmtRange(from, to)}`

  // gross margin is on the sales that carry a cost, as in Sales Profitability; a role that may not see cost gets no margin columns
  const hidden = costRestricted(d), noCost = <span className="muted">{tAria('Not costed yet')}</span>
  const marginCols = (gp = false): Col[] => hidden ? [] : [...(gp ? [{ key: 'margin', label: 'Gross profit', type: 'aed', total: true, render: (r: Row) => r.margin == null ? noCost : fmtAED(r.margin) } as Col] : []),
    { key: 'marginPct', label: 'Margin %', type: 'pct', render: r => r.marginPct == null ? (gp ? <span className="muted">—</span> : noCost) : pct(r.marginPct, 1) }]

  /* ---------- each tab: its table, a builder spec and a chart ---------- */
  let cols: Col[] = [], rows: Row[] = [], spec: Omit<BuilderSpec, 'id' | 'name'> & { name: string }, body: ReactNode = null
  const items: Omit<BuilderSpec, 'id' | 'name'> = { source: 'sales-items', columns: ['invoice', 'date', 'customer', 'salesman', 'item', 'qty', 'amount', 'margin'], conds: [], groupBy: '', chart: 'bar', from, to }

  if (tab === 'targets') {
    const tot = targets.reduce((s, r) => ({ target: s.target + r.target, actual: s.actual + r.actual, forecast: s.forecast + r.forecast }), { target: 0, actual: 0, forecast: 0 })
    const onTrack = targets.filter(r => r.pace === 'Achieved' || r.pace === 'On track').length
    const closed = month < t.slice(0, 7), best = [...targets].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))[0]
    rows = targets.map(r => ({ _id: r.id, ...r }))
    cols = [{ key: 'name', label: 'Salesman' }, { key: 'area', label: 'Area' }, { key: 'target', label: 'Target', type: 'aed', total: true }, { key: 'actual', label: 'Achieved', type: 'aed', total: true },
      { key: 'pct', label: 'Achieved %', render: r => <Ach v={r.pct} />, value: r => r.pct ?? 0 }, ...(closed ? [{ key: 'gap', label: 'Short of target', type: 'aed', total: true } as Col] : [{ key: 'forecast', label: 'Month-end forecast', type: 'aed', total: true, title: 'At the pace so far this month' } as Col,
        { key: 'gap', label: 'Still to sell', type: 'aed', total: true } as Col, { key: 'perDay', label: 'Needed per day', type: 'aed' } as Col]), { key: 'invoices', label: 'Invoices', type: 'num', total: true },
      { key: 'pace', label: 'Status', render: r => <Badge tone={PACE_TONE[r.pace as Pace]}>{r.pace}</Badge>, value: r => r.pace }]
    spec = { name: 'Salesman target vs achievement', source: 'salesman-targets', columns: ['salesman', 'month', 'target', 'net', 'achieved', 'gap', 'met'], conds: [], groupBy: 'salesman', chart: 'none', sort: { key: 'month', dir: 'asc' }, detail: true }
    body = <>
      <div className="kpis kpis-4">
        <Kpi label="Team target" value={fmtAEDShort(tot.target)} sub={monthLabel(month)} icon={<Target size={18} />} tone="navy" />
        <Kpi label="Achieved" value={fmtAEDShort(tot.actual)} sub={tot.target ? `${pct(tot.actual / tot.target)} of target` : 'No target set'} icon={<TrendingUp size={18} />} tone={tot.actual >= tot.target ? 'green' : 'teal'} testid="sp-team-achieved" />
        {closed ? <Kpi label="Best achiever" value={best?.name ?? '—'} sub={best ? `${pct(best.pct)} of target` : ''} icon={<Crown size={18} />} tone="blue" testid="sp-best-achiever" />
          : <Kpi label="Month-end forecast" value={fmtAEDShort(tot.forecast)} sub={tot.target ? `${pct(tot.forecast / tot.target)} of target at this pace` : ''} icon={<CalendarClock size={18} />} tone="blue" />}
        <Kpi label={closed ? 'Hit their target' : 'On track or achieved'} value={`${closed ? targets.filter(r => r.pace === 'Achieved').length : onTrack} of ${targets.length}`} sub="salesmen" icon={<Award size={18} />} tone={(closed ? targets.every(r => r.pace === 'Achieved') : onTrack === targets.length) ? 'green' : 'amber'} />
      </div>
      <div className="sp-grid">
        <div className="card chart-card"><div className="card-head"><h3>Target and achieved, {monthLabel(month)}</h3></div>
          <ResponsiveContainer width="100%" height={250}>
            <ComposedChart data={targets} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--line)" /><XAxis reversed={isRtl()} dataKey="name" tick={{ fontSize: 12 }} /><YAxis orientation={isRtl() ? 'right' : 'left'} tickFormatter={ax} tick={{ fontSize: 12 }} width={52} />
              <Tooltip formatter={(v) => fmtAED(Number(v))} /><Legend />
              <Bar dataKey="target" name="Target" fill={TONE_COLOR.amber} radius={[6, 6, 0, 0]} maxBarSize={36} {...anim} />
              <Bar dataKey="actual" name="Achieved" fill={TONE_COLOR.blue} radius={[6, 6, 0, 0]} maxBarSize={36} {...anim} />
              {!closed && <Bar dataKey="forecast" name="Forecast" fill="#9DBDE8" radius={[6, 6, 0, 0]} maxBarSize={36} {...anim} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="card sp-podium" data-testid="sp-target-history"><div className="card-head"><h3>Target hit, month by month</h3></div>
          <table className="sp-hits"><thead><tr><th>Salesman</th>{months.slice(0, 6).map(m => <th key={m}>{monthLabel(m).slice(0, 3)}</th>)}</tr></thead>
            <tbody>{history.map(h => <tr key={h.id}><th>{h.name}</th>{h.months.slice(0, 6).map(m => <td key={m.month} title={`${fmtAED(m.actual)} of ${fmtAED(m.target)}`}>
              {h.months.some(x => x.actual && x.month <= m.month) ? <span className={cx('sp-dot', m.pct == null ? '' : m.pct >= 1 ? 'ok' : m.month === t.slice(0, 7) ? '' : m.pct >= 0.7 ? 'mid' : 'low', m.month === t.slice(0, 7) && 'now')}>{pct(m.pct)}</span> : <span className="muted">—</span>}</td>)}</tr>)}</tbody></table>
          <p className="small muted rep-about">Green: target met. Amber: 70% or more. Red: under 70%. The current month, still running, is outlined.</p>
        </div>
      </div>
      <TargetGrid months={months} history={history} editable={editable} onSet={(id, m, v) => SERVER ? void serverAct(() => salesTargetOnServer(id, m, v), 'Target saved.') : act(dd => setSalesmanTarget(dd, id, m, v, user.id), 'Target saved.', { quiet: true })}
        onCopy={(m, up) => SERVER ? (up < -90 || up > 500 ? toast('err', 'The change must be between -90% and +500%.') : void copyOnServer(m, up)) : act(dd => copyTargets(dd, m, [addMonths(m, 1), addMonths(m, 2), addMonths(m, 3)], up, user.id), `Copied ${monthLabel(m)} targets to the next three months${up ? `, ${up > 0 ? '+' : ''}${up}%` : ''}.`)} />
    </>
  } else if (tab === 'leaders') {
    const s = stars(leaders)
    rows = leaders.map(r => ({ _id: r.id, ...r }))
    cols = [{ key: 'rank', label: '#', render: r => r.rank <= 3 && r.net > 0 ? <span className={`sp-medal m${r.rank}`}><Medal size={14} />{r.rank}</span> : r.rank, value: r => r.rank },
      { key: 'name', label: 'Salesman' }, { key: 'area', label: 'Area' }, { key: 'net', label: 'Net sales', type: 'aed', total: true }, { key: 'share', label: 'Share', type: 'pct' },
      { key: 'growth', label: 'vs previous', render: r => r.growth == null ? <Badge tone="green">New</Badge> : <Delta value={r.growth} label="" />, value: r => r.growth ?? 0 },
      ...marginCols(true), { key: 'invoices', label: 'Invoices', type: 'num', total: true },
      { key: 'customers', label: 'Customers', type: 'num' }, { key: 'newCustomers', label: 'New customers', type: 'num', total: true }, { key: 'avgInvoice', label: 'Avg invoice', type: 'aed' },
      { key: 'collectedPct', label: 'Collected', type: 'pct' }, { key: 'target', label: 'Target (period)', type: 'aed', total: true }, { key: 'achieved', label: 'Achieved', render: r => <Ach v={r.achieved} />, value: r => r.achieved ?? 0 }]
    spec = { ...items, name: 'Salesman performance', columns: ['salesman', 'customer', 'invoice', 'item', 'qty', 'amount', 'cost', 'margin'], groupBy: 'salesman', thenBy: ['customer'] }
    const award = (label: string, r: typeof s.top, value: string, icon: ReactNode, tone: 'teal' | 'blue' | 'green' | 'amber' | 'navy', testid: string) =>
      <Kpi label={label} value={r?.name ?? '—'} sub={r ? value : 'No sales in this period'} icon={icon} tone={tone} testid={testid} />
    body = <>
      <div className="kpis kpis-5 sp-awards">
        {award('Top seller', s.top, s.top ? `${fmtAEDShort(s.top.net)} · ${pct(s.top.share)} of sales` : '', <Crown size={18} />, 'navy', 'sp-star-top')}
        {award('Best vs target', s.target, s.target ? `${pct(s.target.achieved)} of target` : '', <Target size={18} />, 'green', 'sp-star-target')}
        {hidden ? <Kpi label="Best margin" value={tAria(RESTRICTED)} sub={tAria('Not shown for your role')} icon={<Sparkles size={18} />} tone="teal" testid="sp-star-margin" />
          : !s.margin && s.top ? <Kpi label="Best margin" value="—" sub={tAria('Not costed yet')} icon={<Sparkles size={18} />} tone="teal" testid="sp-star-margin" />
          : award('Best margin', s.margin, s.margin ? `${pct(s.margin.marginPct, 1)} gross margin` : '', <Sparkles size={18} />, 'teal', 'sp-star-margin')}
        {award('New-customer hunter', s.hunter, s.hunter ? `${s.hunter.newCustomers} new customer${s.hunter.newCustomers === 1 ? '' : 's'} won` : '', <UserPlus size={18} />, 'blue', 'sp-star-hunter')}
        {award('Fastest growing', s.growth, s.growth?.growth != null ? `+${pct(s.growth.growth)} on the previous period` : '', <Flame size={18} />, 'amber', 'sp-star-growth')}
      </div>
      <div className="sp-grid sp-with-pie">
      <div className="card chart-card"><div className="card-head"><h3>Net sales by salesman</h3><span className="muted small">{periodText}</span></div>
        <ResponsiveContainer width="100%" height={Math.max(180, leaders.length * 46)}>
          <BarChart data={leaders.filter(r => r.net > 0 && r.id !== UNTAGGED)} layout="vertical" margin={{ top: 4, right: 24, left: 8, bottom: 0 }}>
            <CartesianGrid horizontal={false} stroke="var(--line)" /><XAxis reversed={isRtl()} type="number" tickFormatter={ax} tick={{ fontSize: 12 }} /><YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="name" width={140} tick={{ fontSize: 12 }} />
            <Tooltip formatter={(v) => fmtAED(Number(v))} />
            <Bar dataKey="net" name="Net sales" fill={TONE_COLOR.blue} radius={[0, 6, 6, 0]} maxBarSize={26} {...anim}>{leaders.filter(r => r.net > 0 && r.id !== UNTAGGED).map((r, i) => <Cell key={r.id} fill={i === 0 ? '#22345C' : TONE_COLOR.blue} />)}</Bar>
            <Bar dataKey="target" name="Target for the period" fill={TONE_COLOR.amber} radius={[0, 6, 6, 0]} maxBarSize={10} {...anim} /><Legend />
          </BarChart>
        </ResponsiveContainer>
      </div>
        {pieSlices(leaders.map(r => ({ name: r.name, value: r.net }))).slices.length >= 2 && <div className="card chart-card" data-testid="sp-share"><div className="card-head"><h3>Share of net sales</h3><span className="muted small">{periodText}</span></div>
          <RxPie data={leaders.map(r => ({ name: r.name, value: r.net }))} fmt={fmtAEDShort} fmtFull={fmtAED} label="Share of net sales by salesman" centre="Net sales" first={TONE_COLOR.blue} size={176} testid="sp-share-pie" />
        </div>}
      </div>
    </>
  } else if (tab === 'areas') {
    const people = [...new Set(areas.flatMap(a => Object.keys(a.salesmen)))].sort((a, b) => areas.reduce((s, x) => s + (x.salesmen[b] ?? 0), 0) - areas.reduce((s, x) => s + (x.salesmen[a] ?? 0), 0))
    rows = areas.map(a => ({ _id: a.key, ...a }))
    cols = [{ key: 'key', label: level === 'region' ? 'Region' : 'Area' }, ...(level === 'area' ? [{ key: 'region', label: 'Region' } as Col] : []), { key: 'net', label: 'Net sales', type: 'aed', total: true }, { key: 'share', label: 'Share', type: 'pct' },
      { key: 'growth', label: 'vs previous', render: r => r.growth == null ? <Badge tone="green">New</Badge> : <Delta value={r.growth} label="" />, value: r => r.growth ?? 0 },
      { key: 'customers', label: 'Customers', type: 'num' }, { key: 'invoices', label: 'Invoices', type: 'num', total: true }, ...marginCols(),
      { key: 'top', label: 'Top salesman', render: r => <b className="sp-top"><Crown size={13} /> {r.top}</b>, value: r => r.top }, { key: 'topNet', label: 'Top salesman sales', type: 'aed' }, { key: 'topShare', label: 'Top salesman share', type: 'pct' }]
    spec = { ...items, name: level === 'region' ? 'Region + salesman wise' : 'Area + salesman wise', columns: ['region', 'customerArea', 'salesman', 'customer', 'qty', 'amount', 'margin'], groupBy: level === 'region' ? 'region' : 'customerArea', thenBy: ['salesman'] }
    body = <>
      <div className="sp-grid">
        <div className="card chart-card"><div className="card-head"><h3>Net sales by {level}</h3><span className="muted small">{periodText}</span></div>
          <ResponsiveContainer width="100%" height={Math.max(200, Math.min(areas.length, 12) * 30)}>
            <BarChart data={areas.slice(0, 12)} layout="vertical" margin={{ top: 4, right: 20, left: 8, bottom: 0 }}>
              <CartesianGrid horizontal={false} stroke="var(--line)" /><XAxis reversed={isRtl()} type="number" tickFormatter={ax} tick={{ fontSize: 12 }} /><YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="key" width={level === 'area' ? 170 : 130} tick={{ fontSize: 12 }} />
              <Tooltip formatter={(v) => fmtAED(Number(v))} />
              {people.map((p, i) => <Bar key={p} dataKey={(r: { salesmen: Record<string, number> }) => r.salesmen[p] ?? 0} name={p} stackId="s" fill={SERIES()[i % 8]} maxBarSize={24} {...anim} />)}
              <Legend />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="card sp-leads" data-testid="sp-area-leaders"><div className="card-head"><h3>Who leads each {level}</h3></div>
          <ul>{areas.slice(0, 8).map(a => <li key={a.key}><span className="sp-lead-area">{a.key}</span><span className="sp-lead-who"><Crown size={13} /> {a.top}</span><span className="sp-lead-bar"><i style={{ width: `${a.topShare * 100}%` }} /></span><span className="sp-lead-v">{fmtAEDShort(a.topNet)} · {pct(a.topShare)}</span></li>)}</ul>
        </div>
      </div>
      <Matrix title={`Who sells where: ${level} by salesman`} rows={areas.map(a => ({ key: a.key, cells: a.salesmen, total: a.net }))} cols={people} testid="sp-area-matrix" leader />
    </>
  } else if (tab === 'customers') {
    const label = CUSTOMER_DIMS.find(x => x.id === dim)!.label
    rows = segs.map(r => ({ _id: r.key, ...r }))
    cols = [{ key: 'key', label }, { key: 'net', label: 'Net sales', type: 'aed', total: true }, { key: 'share', label: 'Share', type: 'pct' },
      { key: 'growth', label: 'vs previous', render: r => r.growth == null ? <Badge tone="green">New</Badge> : <Delta value={r.growth} label="" />, value: r => r.growth ?? 0 },
      { key: 'customers', label: 'Customers', type: 'num', total: true }, { key: 'perCustomer', label: 'Sales per customer', type: 'aed' }, { key: 'invoices', label: 'Invoices', type: 'num', total: true }, ...marginCols(),
      { key: 'topCategory', label: 'Buys most (category)' }, { key: 'topItem', label: 'Top item' }, { key: 'topSalesman', label: 'Top salesman' }]
    const f = dim === 'customerType' ? 'customerType' : dim === 'category' ? 'customerCategory' : dim === 'slab' ? 'customerSlab' : 'region'
    spec = { ...items, name: `${label} + ${mcol} wise`, columns: [f, 'category', 'item', 'customer', 'qty', 'amount', 'margin'], groupBy: f, thenBy: [mcol] }
    const total = segs.reduce((s, r) => s + r.net, 0)
    const real = segs.filter(r => r.key !== NO.businessType)
    const most = (k: (r: typeof segs[number]) => number) => [...real].sort((a, b) => k(b) - k(a))[0]
    const top = most(r => r.net), many = most(r => r.customers), spend = most(r => r.perCustomer), grow = most(r => r.growth ?? -1)
    const unset = d.customers.filter(c => !c.internal && c.stage !== 'Lead' && !c.category).length
    body = <>
      {dim === 'category' && <div className="kpis kpis-4">
        <Kpi label="Buys the most" value={top?.key ?? '—'} sub={top ? `${fmtAEDShort(top.net)} · ${pct(top.share)} of sales` : 'No sales in this period'} icon={<Crown size={18} />} tone="navy" testid="sp-bt-top" />
        <Kpi label="Most customers" value={many?.key ?? '—'} sub={many ? `${many.customers} customers buying` : ''} icon={<Users size={18} />} tone="blue" />
        <Kpi label="Biggest spend per customer" value={spend?.key ?? '—'} sub={spend ? `${fmtAEDShort(spend.perCustomer)} each` : ''} icon={<TrendingUp size={18} />} tone="teal" />
        <Kpi label="Growing fastest" value={grow?.key ?? '—'} sub={grow ? grow.growth == null ? 'New this period' : `${grow.growth >= 0 ? '+' : ''}${pct(grow.growth)} on the previous period` : ''} icon={<Flame size={18} />} tone="amber" />
      </div>}
      {dim === 'category' && unset > 0 && <div className="sp-note" data-testid="sp-bt-unset"><b>{unset} customer{unset === 1 ? ' has' : 's have'} no business type.</b> Their sales show as No business type. <button className="link" onClick={() => navigate({ module: 'crm', page: 'customers' })}>Set it on the customer card</button>.</div>}
      <div className="sp-grid">
        <div className="card chart-card"><div className="card-head"><h3>Net sales by {label.toLowerCase()}</h3><span className="muted small">{periodText}</span></div>
          <ResponsiveContainer width="100%" height={Math.max(200, segs.length * 34)}>
            <BarChart data={segs} layout="vertical" margin={{ top: 4, right: 20, left: 8, bottom: 0 }}>
              <CartesianGrid horizontal={false} stroke="var(--line)" /><XAxis reversed={isRtl()} type="number" tickFormatter={ax} tick={{ fontSize: 12 }} /><YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="key" width={150} tick={{ fontSize: 12 }} interval={0} />
              <Tooltip formatter={(v) => fmtAED(Number(v))} />
              <Bar dataKey="net" name="Net sales" radius={[0, 6, 6, 0]} maxBarSize={26} {...anim}>{segs.map((r, i) => <Cell key={r.key} fill={SERIES()[i % 8]} />)}</Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="card sp-mix"><div className="card-head"><h3>Revenue mix</h3></div>
          <div className="sp-mixbar" role="img" aria-label={tAria('Revenue mix')}>{segs.map((r, i) => <i key={r.key} style={{ width: `${total ? r.net / total * 100 : 0}%`, background: SERIES()[i % 8] }} title={`${r.key}: ${pct(r.share)}`} />)}</div>
          <ul>{segs.map((r, i) => <li key={r.key}><span className="sp-sw" style={{ background: SERIES()[i % 8] }} /><b>{r.key}</b><span>{pct(r.share)}</span><span className="muted">{r.customers} customer{r.customers === 1 ? '' : 's'} · {fmtAEDShort(r.perCustomer)} each</span></li>)}</ul>
        </div>
      </div>
      <Matrix title={`What each ${label.toLowerCase()} buys`} rows={matrix.rows} cols={matrix.cols} testid="sp-type-matrix" share
        actions={<div className="seg" role="tablist" aria-label={tAria('Columns')}>{(['category', 'brand', 'item'] as const).map(c => <button key={c} className={cx('seg-btn', mcol === c && 'on')} onClick={() => setMcol(c)} data-testid={`sp-mcol-${c}`}>By {c === 'category' ? 'item category' : c === 'brand' ? 'brand' : 'top items'}</button>)}</div>} />
    </>
  } else {
    const list = base.filter(r => status === 'all' || r.status === status)
    rows = list.map(r => ({ _id: r.id, ...r }))
    cols = [{ key: 'name', label: 'Customer' }, { key: 'region', label: 'Region' }, { key: 'customerType', label: 'Type' }, { key: 'category', label: 'Segment' }, { key: 'salesman', label: 'Salesman' },
      { key: 'first', label: 'First sale', type: 'date' }, { key: 'last', label: 'Last sale', type: 'date' }, { key: 'daysSince', label: 'Days since', type: 'num' },
      { key: 'net', label: 'This period', type: 'aed', total: true }, { key: 'prev', label: 'Previous period', type: 'aed', total: true }, { key: 'lifetime', label: 'Lifetime', type: 'aed', total: true },
      { key: 'status', label: 'Status', render: r => <Badge tone={STATUS_TONE[r.status as CustomerStatus]}>{r.status}</Badge>, value: r => r.status }, { key: 'abc', label: 'ABC', render: r => r.abc ? <span className={`sp-abc ${r.abc}`}>{r.abc}</span> : <span className="muted">—</span>, value: r => r.abc }]
    spec = { source: 'sales-invoices', name: 'Customer base', columns: ['customer', 'customerType', 'region', 'salesman', 'no', 'date', 'net', 'outstanding'], conds: [], groupBy: 'customer', chart: 'none', from, to }
    body = <>
      <div className="kpis kpis-5">
        <Kpi label="Active customers" value={String(baseSum.active)} sub={`of ${baseSum.customers} who ever bought`} icon={<Users size={18} />} tone="navy" />
        <Kpi label="New customers" value={String(baseSum.fresh)} sub={`${fmtAEDShort(baseSum.newRevenue)} from first-time buyers`} icon={<UserPlus size={18} />} tone="green" testid="sp-base-new" onClick={() => setStatus('New')} />
        <Kpi label="Kept from last period" value={pct(baseSum.retention)} sub="bought again this period" icon={<Repeat size={18} />} tone="blue" />
        <Kpi label="Slipping away" value={String(baseSum.slipping)} sub={`${fmtAEDShort(baseSum.atRisk)} bought last period, nothing this one`} icon={<UserMinus size={18} />} tone={baseSum.slipping ? 'amber' : 'green'} testid="sp-base-slipping" onClick={() => setStatus('Slipping')} />
        <Kpi label="Top 20% of customers" value={pct(baseSum.topShare)} sub={`of sales from ${baseSum.topCount} customer${baseSum.topCount === 1 ? '' : 's'}`} icon={<Crown size={18} />} tone="teal" />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist" aria-label={tAria('Status')}>{(['all', 'New', 'Returning', 'Slipping', 'Dormant'] as const).map(s =>
        <button key={s} className={cx('seg-btn', status === s && 'on')} onClick={() => setStatus(s)} data-testid={`sp-status-${s}`}>{s === 'all' ? 'All customers' : s} <span className="muted">{s === 'all' ? base.length : base.filter(r => r.status === s).length}</span></button>)}</div>
        <span className="small muted rep-about">New: first sale in the period. Slipping: bought in the previous period, not in this one. Dormant: nothing in either. ABC on this period's sales: A make the first 80%.</span></div>
    </>
  }

  const file = `sales-performance-${tab}-${today()}`
  const csv = () => { downloadText(`${file}.csv`, toCsv(cols, rows)); toast('ok', 'Exported to CSV.') }
  const exportBtn = usePageExport({ own: rows.length ? { csv } : {}, allow: can('reports', 'export'), onBar, testid: 'sp-export' })
  const usesPeriod = tab !== 'targets'

  return (
    <div className="report sales-perf">
      <PageHeader title="Sales Performance" subtitle={<><ScopeBadge /> <span className="muted">Targets, who sold the most, where the revenue came from and what each type of customer buys. Net sales before VAT.</span></>}
        actions={<>
          <SalesProfitBtn view="salesman" {...(usesPeriod ? { from, to } : {})} />
          {exportBtn}
          <Btn icon={<Wand2 size={16} />} variant="primary" onClick={() => builderLink(spec)} data-testid="sp-builder">Open in report builder</Btn>
        </>} />
      <div className="print-header"><PrintBrand>{d.company.legalName} · prepared in PROfixs</PrintBrand><h1>Sales Performance: {TABS.find(x => x.id === tab)!.label}</h1><div>{usesPeriod ? periodText : monthLabel(month)}</div></div>
      <ReportFilters testid="sp-bar" clear={{ to: usesPeriod ? [range('30', t).from, range('30', t).to] : undefined, on: usesPeriod ? undefined : month !== month0, go: () => { setPreset('30'); setMonth(month0); setLevel('region'); setDim('category') } }}><div className="toolbar slim sp-bar">
        <div className="seg" role="tablist" aria-label={tAria('Report')}>{TABS.map(x => <button key={x.id} role="tab" aria-selected={tab === x.id} className={cx('seg-btn', tab === x.id && 'on')} onClick={() => setTab(x.id)} data-testid={`sp-tab-${x.id}`}>{x.icon} {x.label}</button>)}</div>
        {usesPeriod ? <>
          <label className="tf"><span>{tAria('From')}</span><input type="date" value={from} max={to} onChange={e => e.target.value && dates(e.target.value, to)} data-testid="sp-from" /></label>
          <label className="tf"><span>{tAria('To')}</span><input type="date" value={to} min={from} onChange={e => e.target.value && dates(from, e.target.value)} data-testid="sp-to" /></label>
          <DateSlicer from={from} to={to} onChange={dates} />
        </> : <label className="tf"><span>{tAria('Month')}</span><select value={month} onChange={e => setMonth(e.target.value)} data-testid="sp-month">{months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></label>}
        <FiltersBtn />
        {usesPeriod && <label className="tf"><span>{tAria('Period')}</span><select data-rf="0" value={preset} onChange={e => setPreset(e.target.value as Preset)} data-testid="sp-period">{PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>}
        {tab === 'areas' && <div className="seg" role="group" aria-label={tAria('Level')}>{(['region', 'area'] as const).map(l => <button key={l} className={cx('seg-btn', level === l && 'on')} onClick={() => setLevel(l)} data-testid={`sp-level-${l}`}>{l === 'region' ? 'By region' : 'By area'}</button>)}</div>}
        {tab === 'customers' && <label className="tf"><span>{tAria('Group customers by')}</span><select value={dim} onChange={e => setDim(e.target.value as CustomerDim)} data-testid="sp-dim">{CUSTOMER_DIMS.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>}
        <BranchFilter />
      </div></ReportFilters>
      {body}
      {hidden && ['leaders', 'areas', 'customers'].includes(tab) && <p className="rv-restricted muted" role="note" data-testid="sp-restricted">{tAria(RESTRICTED)}: {tAria(RESTRICTED_NOTE)}</p>}
      <div className="card table-card" data-testid="sp-table">
        <DataTable tools cols={cols} rows={rows} caption={TABS.find(x => x.id === tab)!.label} highlight={tab === 'leaders' ? r => r.rank === 1 && r.net > 0 : undefined}
          onRowClick={tab === 'base' ? r => openDrawer({ kind: 'party', type: 'customers', id: r._id }) : undefined}
          empty={<EmptyState title="No sales in this period">Choose a longer period, or check the branch at the top.</EmptyState>} />
      </div>
      <p className="small muted rep-about">Sales are credited to the salesman on each invoice. Region follows the customer's city: Dubai, Abu Dhabi (with Al Ain), the Northern Emirates, and GCC and export. Set each customer's area, type, segment and slab on the customer card, and each salesman's monthly target on the Targets tab. Group-company sales are left out. {usesPeriod ? `Compared with the ${Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1} days before.` : ''}</p>
    </div>
  )
}

/** Salesman by month target grid: type a figure to change a month, or copy a month forward with a raise. */
function TargetGrid({ months, history, editable, onSet, onCopy }: { months: string[]; history: ReturnType<typeof targetHistory>; editable: boolean; onSet: (id: string, m: string, v: number) => void; onCopy: (m: string, uplift: number) => void }) {
  const [from, setFrom] = useState(months[5])
  const [up, setUp] = useState(10)
  const totals = months.map((_, i) => history.reduce((s, h) => s + h.months[i].target, 0))
  return (
    <div className="card sp-targets" data-testid="sp-target-grid">
      <div className="card-head"><h3>Monthly targets</h3>
        {editable && <div className="sp-copy"><span className="small muted">Copy</span>
          <select value={from} onChange={e => setFrom(e.target.value)} aria-label={tAria('Month to copy')} data-testid="sp-copy-from">{months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
          <span className="small muted">to the next 3 months, raised by</span>
          <input type="number" value={up} onChange={e => setUp(Number(e.target.value))} aria-label={tAria('Raise by percent')} data-testid="sp-copy-up" />%
          <Btn size="sm" icon={<Copy size={14} />} onClick={() => onCopy(from, up)} data-testid="sp-copy">Copy</Btn></div>}
      </div>
      <div className="sp-scroll"><table className="sp-tgrid">
        <thead><tr><th>Salesman</th><th>Area</th>{months.map(m => <th key={m}>{monthLabel(m)}</th>)}</tr></thead>
        <tbody>{history.map(h => <tr key={h.id}><th>{h.name}</th><td className="muted">{h.area}</td>{h.months.map(m => <td key={m.month}>
          {editable ? <input key={`${h.id}${m.month}${m.target}`} type="number" min={0} step={5000} defaultValue={m.target} aria-label={`${h.name} ${tAria('target')} ${monthLabel(m.month)}`} data-testid={`sp-t-${h.id}-${m.month}`}
            onBlur={e => { const v = Number(e.target.value); if (v !== m.target && v >= 0) onSet(h.id, m.month, v) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
            : fmtAED(m.target)}
          <div className={cx('sp-tsub', m.pct != null && (m.pct >= 1 ? 'ok' : m.pct >= 0.7 ? 'mid' : 'low'))}>{m.actual ? `${fmtAEDShort(m.actual)} · ${pct(m.pct)}` : '—'}</div></td>)}</tr>)}
          <tr className="sp-ttot"><th>Team</th><td />{totals.map((v, i) => <td key={months[i]}>{fmtAEDShort(v)}</td>)}</tr></tbody>
      </table></div>
      <p className="small muted rep-about">Targets are net sales before VAT. A month you have not set uses the salesman's standing monthly target from the Salesmen list. Below each target: sold so far and how much of the target that is.</p>
    </div>
  )
}

/** A heat table: rows by one thing, columns by another, the darker the cell the bigger its share. */
function Matrix({ title, rows, cols, testid, leader, share, actions }: { title: string; rows: { key: string; cells: Record<string, number>; total: number }[]; cols: string[]; testid: string; leader?: boolean; share?: boolean; actions?: ReactNode }) {
  const max = Math.max(1, ...rows.flatMap(r => cols.map(c => r.cells[c] ?? 0)))
  const colTot = cols.map(c => rows.reduce((s, r) => s + (r.cells[c] ?? 0), 0))
  if (!rows.length) return null
  return (
    <div className="card sp-matrix" data-testid={testid}>
      <div className="card-head"><h3>{title}</h3>{actions}</div>
      <div className="sp-scroll"><table>
        <thead><tr><th />{cols.map(c => <th key={c}>{c === UNTAGGED ? t(NO.salesman) : c}</th>)}<th>Total</th></tr></thead>
        <tbody>{rows.map(r => {
          const best = Math.max(...cols.map(c => r.cells[c] ?? 0))
          return <tr key={r.key}><th>{r.key}</th>{cols.map(c => { const v = r.cells[c] ?? 0
            return <td key={c} className={cx(leader && v > 0 && v === best && 'lead')} style={{ background: v ? `color-mix(in srgb, var(--teal) ${Math.round(8 + v / max * 62)}%, transparent)` : undefined, color: v / max > 0.6 ? '#fff' : undefined }}
              title={`${r.key} · ${c}: ${fmtAED(v)}${r.total ? ` (${(v / r.total * 100).toFixed(0)}% of the row)` : ''}`}>
              {v ? <>{leader && v === best && <Crown size={12} />} {fmtAEDShort(v)}{share && r.total ? <small>{(v / r.total * 100).toFixed(0)}%</small> : null}</> : <span className="muted">—</span>}</td> })}
            <td className="sp-mtot">{fmtAEDShort(r.total)}</td></tr>
        })}
          <tr className="sp-ttot"><th>Total</th>{colTot.map((v, i) => <td key={cols[i]}>{fmtAEDShort(v)}</td>)}<td className="sp-mtot">{fmtAEDShort(colTot.reduce((a, b) => a + b, 0))}</td></tr></tbody>
      </table></div>
    </div>
  )
}

