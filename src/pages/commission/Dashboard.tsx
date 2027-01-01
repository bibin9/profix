/* Sales Commission Management › Dashboard: a salesman sees their own figures; a manager sees everyone, and opens one from the table. */
import { useReading } from '../../lib/useReading'
import { useMemo, useState } from 'react'
import { BadgeCheck, BadgePercent, Banknote, CalendarClock, CheckCircle2, Hourglass, Target, TrendingUp, Wallet } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useApp } from '../../lib/store'
import { com, type DashRow } from '../../lib/commission'
import { fmtAED, fmtAEDShort, fmtAxis, fmtRange, monthLabel } from '../../lib/util'
import { isRtl, t, tAttr, tf } from '../../lib/i18n'
import { chart } from '../../lib/theme'
import { useSteadyChart } from '../../lib/chartData'
import { useOnReportBar, usePageExport } from '../../lib/exportActions'
import { DataTable } from '../../components/DataTable'
import { Kpi } from '../../components/Kpi'
import { PageHeader, Section } from '../../components/ui'
import { TONE_COLOR } from '../../reports/rx/palette'
import { n, PeriodPick, spanOf, useRead, waitText } from './parts'

const MONEY = ['sales', 'profit', 'collected', 'target', 'estimated', 'earned', 'pendingApproval', 'pendingCollection', 'pendingTarget', 'pendingRule', 'approved', 'payable', 'paid'] as const
type Sum = Record<typeof MONEY[number], number>
const total = (rows: DashRow[]) => Object.fromEntries(MONEY.map(k => [k, rows.reduce((s, r) => s + n(r[k]), 0)])) as Sum
const ax = (v: number) => fmtAxis(v).replace(/^[A-Z]{3} /, '')
export function CommissionDashboard() {
  const onBar = useOnReportBar(), { idx, navigate } = useApp(), [span, setSpan] = useState(spanOf('This month')), [who, setWho] = useState('')
  const [d] = useRead(() => com.dashboard(span.from, span.to), [span.from, span.to, idx.data]), exportBtn = usePageExport({ allow: !!d?.rights.export, onBar, testid: 'cd-export' })
  useReading(d === undefined)
  const rows = (d?.rows ?? []).filter(r => !who || r.userId === who), sum = total(rows), many = !!d?.all && !who, aimed = total(rows.filter(r => n(r.target))), pct = aimed.target ? aimed.sales / aimed.target : null
  const trend = useMemo(() => (d?.trend ?? []).map(m => { const p = m.people.filter(x => !who || x.userId === who), s = (k: 'sales' | 'profit' | 'collected' | 'commission' | 'paid') => p.reduce((a, x) => a + n(x[k]), 0); return { month: monthLabel(m.month), sales: s('sales'), collected: s('collected'), commission: s('commission'), paid: s('paid') } }), [d, who])
  const people = useMemo(() => [...(d?.rows ?? [])].filter(r => n(r.target) || n(r.sales)).sort((a, b) => n(b.sales) - n(a.sales)).slice(0, 10).map(r => ({ name: r.name, target: n(r.target), sales: n(r.sales) })), [d])
  const anim = useSteadyChart([trend, people]).anim, side = isRtl() ? 'right' as const : 'left' as const, tip = (v: unknown) => fmtAED(Number(v)), go = (page: string) => () => navigate({ module: 'sales', page })
  return <div data-testid="cd-page"><PageHeader title={d && !d.all ? 'My Commission' : 'Commission Dashboard'} subtitle={<span className="muted">{fmtRange(span.from, span.to)}</span>} actions={exportBtn} />
    <div className="toolbar slim cm-bar"><PeriodPick span={span} onChange={setSpan} testid="cd-period" />{d?.all && <select value={who} onChange={e => setWho(e.target.value)} aria-label={tAttr('Salesman')} data-testid="cd-who"><option value="">{t('All salesmen')}</option>{d.rows.map(r => <option key={r.userId} value={r.userId}>{r.name}</option>)}</select>}</div>
    {!d ? <p className="muted">{t(waitText(d, ''))}</p> : <>
      <div className="kpis kpis-4">
        <Kpi icon={<Target size={18} />} label="Of target" value={pct === null ? '—' : `${Math.round(pct * 100)}%`} sub={aimed.target ? tf('{sales} of {target}', { sales: fmtAEDShort(aimed.sales), target: fmtAEDShort(aimed.target) }) : t('No target set')} tone={pct !== null && pct >= 1 ? 'green' : 'navy'} onClick={go('commission-targets')} testid="cd-target" />
        <Kpi icon={<TrendingUp size={18} />} label="Total sales" value={fmtAEDShort(sum.sales)} sub="before VAT, less returns" testid="cd-sales" />
        <Kpi icon={<Wallet size={18} />} label="Gross profit" value={fmtAEDShort(sum.profit)} sub={sum.sales ? tf('{n}% of sales', { n: Math.round(sum.profit / sum.sales * 100) }) : ''} testid="cd-profit" />
        <Kpi icon={<Banknote size={18} />} label="Collected" value={fmtAEDShort(sum.collected)} sub="paid by customers, before VAT" testid="cd-collected" /></div>
      <div className="kpis kpis-3 cm-kpis">
        <Kpi icon={<BadgePercent size={18} />} label="Estimated commission" value={fmtAED(sum.estimated)} sub="on everything sold so far" testid="cd-estimated" />
        <Kpi icon={<CheckCircle2 size={18} />} label="Earned commission" value={fmtAED(sum.earned)} sub="released under the policy" tone="teal" testid="cd-earned" />
        <Kpi icon={<CalendarClock size={18} />} label="Pending approval" value={fmtAED(sum.pendingApproval)} sub="earned, not approved yet" tone="amber" testid="cd-pending-approval" />
        <Kpi icon={<Hourglass size={18} />} label="Pending collection" value={fmtAED(sum.pendingCollection)} sub={[sum.pendingTarget ? tf('and {amount} waits for a target', { amount: fmtAED(sum.pendingTarget) }) : '', sum.pendingRule ? tf('and {amount} is held by custom logic', { amount: fmtAED(sum.pendingRule) }) : ''].filter(Boolean).join(', ') || 'waits for the customer to pay'} tone="amber" testid="cd-pending-collection" />
        <Kpi icon={<BadgeCheck size={18} />} label="Approved, not paid" value={fmtAED(sum.payable)} sub="owed now" tone="blue" testid="cd-payable" />
        <Kpi icon={<Wallet size={18} />} label="Paid commission" value={fmtAED(sum.paid)} sub="with payroll or from the bank" tone="green" testid="cd-paid" /></div>
      <div className="cm-charts">
        <div className="card chart-card" data-testid="cd-trend"><div className="card-head"><h3>{t('Commission by month')}</h3></div><ResponsiveContainer width="100%" height={240}><BarChart data={trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barGap={2}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis reversed={isRtl()} dataKey="month" tick={{ fontSize: 12 }} /><YAxis orientation={side} tickFormatter={ax} tick={{ fontSize: 12 }} width={52} /><Tooltip formatter={tip} /><Legend />
          <Bar dataKey="commission" name={t('Commission')} fill={TONE_COLOR.blue} radius={[4, 4, 0, 0]} maxBarSize={20} {...anim} /><Bar dataKey="paid" name={t('Paid')} fill={TONE_COLOR.amber} radius={[4, 4, 0, 0]} maxBarSize={20} {...anim} /></BarChart></ResponsiveContainer></div>
        {many && people.length > 1 ? <div className="card chart-card" data-testid="cd-people"><div className="card-head"><h3>{t('Target and sales by salesman')}</h3></div><ResponsiveContainer width="100%" height={240}><BarChart data={people} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barGap={2}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis reversed={isRtl()} dataKey="name" tick={{ fontSize: 12 }} /><YAxis orientation={side} tickFormatter={ax} tick={{ fontSize: 12 }} width={52} /><Tooltip formatter={tip} /><Legend />
          <Bar dataKey="target" name={t('Target')} fill={TONE_COLOR.amber} radius={[4, 4, 0, 0]} maxBarSize={24} {...anim} /><Bar dataKey="sales" name={t('Sales')} fill={TONE_COLOR.blue} radius={[4, 4, 0, 0]} maxBarSize={24} {...anim} /></BarChart></ResponsiveContainer></div>
          : <div className="card chart-card" data-testid="cd-sales-trend"><div className="card-head"><h3>{t('Sales and collections by month')}</h3></div><ResponsiveContainer width="100%" height={240}><LineChart data={trend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis reversed={isRtl()} dataKey="month" tick={{ fontSize: 12 }} /><YAxis orientation={side} tickFormatter={ax} tick={{ fontSize: 12 }} width={52} /><Tooltip formatter={tip} /><Legend />
            <Line dataKey="sales" name={t('Sales')} stroke={chart.dark} strokeWidth={2} dot={false} {...anim} /><Line dataKey="collected" name={t('Collected')} stroke={TONE_COLOR.amber} strokeWidth={2} dot={false} {...anim} /></LineChart></ResponsiveContainer></div>}</div>
      {d.all && <Section title="By salesman"><div data-testid="cd-table"><DataTable cols={[{ key: 'name', label: 'Salesman', card: 'title' }, { key: 'target', label: 'Target', type: 'aed', total: true }, { key: 'sales', label: 'Sales', type: 'aed', total: true, card: 'amount' }, { key: 'pct', label: 'Of target', type: 'pct' }, { key: 'profit', label: 'Gross profit', type: 'aed', total: true }, { key: 'collected', label: 'Collected', type: 'aed', total: true, defaultHidden: true }, { key: 'estimated', label: 'Estimated', type: 'aed', total: true }, { key: 'earned', label: 'Earned', type: 'aed', total: true }, { key: 'pendingApproval', label: 'Pending approval', type: 'aed', total: true }, { key: 'payable', label: 'Owed', type: 'aed', total: true }, { key: 'paid', label: 'Paid', type: 'aed', total: true }]}
        rows={rows.map(r => ({ _id: r.userId, name: r.name, pct: n(r.target) ? n(r.sales) / n(r.target) : null, ...Object.fromEntries(MONEY.map(k => [k, n(r[k])])) }))} onRowClick={r => setWho(who ? '' : String(r._id))} rowName={r => String(r.name)} empty={t('No sales or commission in this period.')} /></div></Section>}
    </>}
  </div>
}
