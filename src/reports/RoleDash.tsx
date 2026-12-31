import { useContext } from 'react'
import { pendingBilling, sosToBill } from '../lib/shownStatus'
import { DashEmbed } from '../lib/dashEmbed'
import { t as tr, isRtl } from '../lib/i18n'
import { useChartMotion } from '../lib/motion'
import { useSteadyChart } from '../lib/chartData'
import { chart } from '../lib/theme'
import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AGE_BAR, AgeBarLabel, slant } from './charts/AgeBar'
import { Banknote, Boxes, CalendarClock, Handshake, Percent, ReceiptText, ShoppingCart, Target, Trophy, Wallet, Landmark, Users, IdCard, CalendarDays, Plane } from 'lucide-react'
import { useApp } from '../lib/store'
import { Btn, PageHeader, ScopeBadge } from '../components/ui'
import { Delta, Kpi } from '../components/Kpi'
import { addDays, daysBetween, fmtAED, fmtAEDShort, fmtDate, today, fmtAxis, fmtRange } from '../lib/util'
import { dealValue, deliveredLines, docValue, invoiceBalance, whInScope } from '../lib/engine'
import { inventory, monthly, pipeline, receivables, salesBetween, change } from '../lib/metrics'
import { payablesFromBills, cashPosition, journalFor, monthName, PAY_DUE_LABEL, payDueText } from '../lib/accounting'
import { BILLS_TAB_KEY, openTabNext } from '../lib/startTab'
import { docAlerts, onLeave, monthOf, fixedPay, decideLeave } from '../lib/hr'
import { arBucketsFor } from './defs'
import { AgeBucketPicker } from '../components/AgeBucketPicker'
import { bandName, bandTone, lateBand, useAgeBounds } from '../lib/ageBuckets'
import { boardStages, stageLabel } from '../lib/stages'

const AXIS = { fontSize: 12, fill: '#4a5568' }

import { Greeting, useGoReport } from './dashBits'
export { Greeting, useGoReport }

const dateLine = () => new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

export function FinanceDash() {
  const emb = useContext(DashEmbed)
  const { idx, prefs, navigate } = useApp()
  const goReport = useGoReport()
  const ages = useAgeBounds('ar')
  const [catDays, setCatDays] = useState(30)
  const t = today(), from = addDays(t, -29), pFrom = addDays(t, -59), pTo = addDays(t, -30)
  const m = useMemo(() => {
    const cur = salesBetween(idx, from, t, prefs.branch), prev = salesBetween(idx, pFrom, pTo, prefs.branch)
    const ar = receivables(idx, t, prefs.branch), ap = payablesFromBills(idx, t), inv = inventory(idx, t, prefs.branch), cash = cashPosition(idx, journalFor(idx), t)
    const buckets = arBucketsFor(ages.bounds).map(b => ({ name: b, value: 0 }))
    const byCust = new Map<string, { id: string; v: number; late: number }>()
    for (const i of idx.data.invoices) {
      if (prefs.branch !== 'all' && i.branchId !== prefs.branch) continue
      const bal = invoiceBalance(i); if (bal <= 0) continue
      const late = daysBetween(i.dueDate, t)
      buckets[lateBand(late, ages.bounds)].value += bal
      if (late > 0) { const e = byCust.get(i.customerId) ?? { id: i.customerId, v: 0, late: 0 }; e.v += bal; e.late = Math.max(e.late, late); byCust.set(i.customerId, e) }
    }
    const cats = [...salesBetween(idx, addDays(t, -(catDays - 1)), t, prefs.branch).byCat].map(([name, v]) => ({ name, margin: Math.round(v.margin), pct: v.costed ? v.margin / v.costed : 0 })).sort((a, b) => b.margin - a.margin)
    return { cash, cur, prev, ar, ap, inv, buckets: buckets.map(b => ({ ...b, value: Math.round(b.value) })), cats, overdueCust: [...byCust.values()].sort((a, b) => b.v - a.v).slice(0, 5), months: monthly(idx, t, 6) }
  }, [idx, prefs.branch, from, t, pFrom, pTo, catDays, ages.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const tones = [chart.accent, chart.light, '#d9a441', '#d97706', '#b42318']
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useSteadyChart([m.buckets, m.cats]).anim
  return (
    <div className="overview">
      {!emb && <Greeting />}
      {!emb && <PageHeader title="Finance Dashboard" subtitle={<><ScopeBadge /> <span className="muted">Last 30 days compared with the 30 days before, as of {dateLine()}.</span></>} />}
      {!emb && <div className="kpis kpis-6">
        <Kpi rich="blue" testid="kpi-sales" label="Sales, last 30 days" value={fmtAEDShort(m.cur.revenue)} sub={`${m.cur.orders} deliveries · Sales & Margin`} icon={<Banknote size={18} />} spark={m.months.map(x => x.revenue)}
          delta={<Delta value={change(m.cur.revenue, m.prev.revenue)} />} onClick={() => goReport('sales-margin', { from, to: t })} />
        <Kpi testid="kpi-margin" label="Gross margin" value={`${(m.cur.pct * 100).toFixed(1)}%`} sub={`${fmtAEDShort(m.cur.margin)} gross profit`} tone="green" icon={<Percent size={18} />}
          delta={<Delta value={m.cur.pct - m.prev.pct} points />} onClick={() => goReport('sales-margin', { from, to: t })} />
        <Kpi testid="kpi-ar" label="Overdue receivables" value={fmtAEDShort(m.ar.overdue)} sub={`of ${fmtAEDShort(m.ar.total)} unpaid · ${fmtAEDShort(m.ar.over60)} over 60 days`} tone={m.ar.over60 ? 'red' : 'amber'} icon={<Wallet size={18} />} onClick={() => goReport('receivables-aging')} />
        <Kpi testid="kpi-ap" label={PAY_DUE_LABEL} value={fmtAEDShort(m.ap.overdue + m.ap.dueSoon)} sub={`${payDueText(m.ap.overdue, m.ap.dueSoon, tr)} · ${tr('of')} ${fmtAEDShort(m.ap.total)} ${tr('open')}`} tone={m.ap.overdue ? 'amber' : 'navy'} icon={<ReceiptText size={18} />} onClick={() => { if (m.ap.overdue > 0) openTabNext(BILLS_TAB_KEY, 'Overdue'); navigate({ module: 'finance', page: 'bills' }) }} />
        <Kpi testid="kpi-value" label="Inventory value" value={fmtAEDShort(m.inv.value)} sub={`${m.inv.lowSkus} low-stock SKUs · Valuation`} tone="blue" icon={<Boxes size={18} />} onClick={() => goReport('stock-valuation')} />
        <Kpi testid="kpi-cash" label="Cash and bank" value={fmtAEDShort(m.cash)} sub="Book balance · Bank & Cash" tone="green" icon={<Landmark size={18} />} onClick={() => navigate({ module: 'finance', page: 'bank' })} />
      </div>}
      <div className="ov-grid">
        <div className="card">
          <div className="card-head"><h3>{tr('Receivables aging')}</h3><span className="muted small">Unpaid balance by days past due · click to open</span></div>
          <div className="age-pick"><AgeBucketPicker key={ages.key} value={ages.key} onChange={ages.set} testid="rd-age-buckets" /></div>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={m.buckets} margin={{ top: 20, right: 8, left: 4, bottom: 0 }} onClick={() => goReport('receivables-aging')}>
              <CartesianGrid vertical={false} stroke="#e6eaf0" />
              <XAxis reversed={isRtl()} dataKey="name" tick={AXIS} tickFormatter={bandName} {...(m.buckets.length > 5 ? { interval: 0, ...slant(m.buckets.length) } : {})} /><YAxis orientation={isRtl() ? 'right' : 'left'} tick={AXIS} tickFormatter={fmtAxis} width={74} />
              <Tooltip formatter={v => [fmtAED(Number(v)), 'Balance']} cursor={{ fill: '#eef3f7' }} />
              <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={56} cursor="pointer" {...anim} {...AGE_BAR}>{m.buckets.map((b, i) => <Cell key={b.name} fill={tones[bandTone(i, m.buckets.length)]} />)}<LabelList dataKey="value" content={<AgeBarLabel short={m.buckets.length > 2} />} /></Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="card">
          <div className="card-head"><h3>{tr('Margin by category')}</h3><PeriodSelect value={catDays} onChange={setCatDays} options={DAY_OPTIONS} testid="period-cat" /></div>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={m.cats} layout="vertical" margin={{ top: 6, right: 16, left: 8, bottom: 0 }} onClick={() => goReport('sales-margin', { from: addDays(t, -(catDays - 1)), to: t })}>
              <CartesianGrid horizontal={false} stroke="#e6eaf0" />
              <XAxis reversed={isRtl()} type="number" tick={AXIS} tickFormatter={fmtAxis} /><YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="name" tick={{ fontSize: 13, fill: '#1a202c' }} width={96} />
              <Tooltip formatter={(v, _n, p) => [`${fmtAED(Number(v))} · ${((p?.payload?.pct ?? 0) * 100).toFixed(1)}% margin`, 'Gross profit']} cursor={{ fill: '#eef3f7' }} />
              <Bar dataKey="margin" fill={chart.accent} radius={[0, 6, 6, 0]} maxBarSize={30} cursor="pointer" {...anim} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="card attention">
        <div className="card-head"><h3>{tr('Collections to chase')} <span className="count">{m.overdueCust.length}</span></h3><span className="muted small">Customers with overdue invoices, largest first</span></div>
        <ul className="att-list">
          {m.overdueCust.map(c => (
            <li key={c.id} className={`att att-${c.late > 60 ? 'red' : 'amber'}`}>
              <span className="att-icon" aria-hidden><Wallet size={18} /></span>
              <span className="att-text"><span className="att-title"><b>{idx.customers.get(c.id)?.name}</b> owes {fmtAED(c.v)} past due</span><span className="att-detail">Oldest invoice is {c.late} days late. Credit terms {idx.customers.get(c.id)?.creditDays} days.</span></span>
              <span className="att-actions"><Btn size="sm" onClick={() => goReport('receivables-aging', { customer: c.id })}>View invoices</Btn></span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export function SalesDash() {
  const emb = useContext(DashEmbed)
  const { idx, prefs, openDrawer, navigate, user } = useApp()
  const goReport = useGoReport()
  const [topDays, setTopDays] = useState(90)
  const [fnDays, setFnDays] = useState(90)
  const t = today(), from = addDays(t, -29), pFrom = addDays(t, -59), pTo = addDays(t, -30)
  const m = useMemo(() => {
    const p = pipeline(idx, from, t)
    const cur = salesBetween(idx, from, t, prefs.branch), prev = salesBetween(idx, pFrom, pTo, prefs.branch)
    const whs = new Set(whInScope(idx, prefs.branch, 'all').map(w => w.id))
    const open = idx.data.salesOrders.filter(so => (so.status === 'Confirmed' || so.status === 'Partly delivered' || so.status === 'On credit hold') && whs.has(so.wh))
    const stages = boardStages(idx.data).filter(s => s.key !== 'Lost').map(({ key: s, label }) => ({ name: label, value: Math.round(idx.data.deals.filter(d => d.stage === s && !(s === 'Won' && d.soId)).reduce((a, d) => a + dealValue(d), 0)), count: idx.data.deals.filter(d => d.stage === s && !(s === 'Won' && d.soId)).length }))
    const late = idx.data.deals.filter(d => !['Won', 'Lost'].includes(d.stage) && d.expectedClose < t).sort((a, b) => a.expectedClose.localeCompare(b.expectedClose))
    const toConvert = idx.data.deals.filter(d => d.stage === 'Won' && !d.soId)
    const custs = new Map<string, number>()
    for (const so of idx.data.salesOrders) if (whs.has(so.wh)) { const v = deliveredLines(so).filter(l => l.date >= addDays(t, -(topDays - 1))).reduce((a, l) => a + l.qty * l.price, 0); if (v) custs.set(so.customerId, (custs.get(so.customerId) ?? 0) + v) }
    return { p, cur, prev, open, toBill: sosToBill(idx.data, whs), stages, late, toConvert, top: [...custs].sort((a, b) => b[1] - a[1]).slice(0, 5), months: monthly(idx, t, 6) }
  }, [idx, prefs.branch, from, t, pFrom, pTo, topDays])
  const mine = idx.data.deals.filter(d => d.owner === user.name && !['Won', 'Lost'].includes(d.stage)).length
  const pipe = () => navigate({ module: 'crm', page: 'pipeline' })
  const colors = [chart.muted, chart.light, chart.mid, chart.accent, '#0f7a3d']
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useChartMotion(m.stages)
  return (
    <div className="overview">
      {!emb && <Greeting />}
      {!emb && <PageHeader title="Sales Dashboard" subtitle={<><ScopeBadge /> <span className="muted">Pipeline, orders and customers as of {dateLine()}.{mine ? ` You own ${mine} open deal${mine === 1 ? '' : 's'}.` : ''}</span></>}
        actions={<Btn variant="primary" onClick={pipe}>Open pipeline</Btn>} />}
      {!emb && <div className="kpis">
        <Kpi rich="blue" testid="kpi-pipe" label="Open pipeline" value={fmtAEDShort(m.p.open)} sub={`${m.p.openCount} open deals · Pipeline`} icon={<Target size={18} />} onClick={pipe} />
        <Kpi testid="kpi-weighted" label="Weighted forecast" value={fmtAEDShort(m.p.weighted)} sub="Value × stage probability" tone="blue" icon={<Handshake size={18} />} onClick={pipe} />
        <Kpi testid="kpi-won" label="Won, last 30 days" value={fmtAEDShort(m.p.won)} sub={`Win rate ${(m.p.winRate * 100).toFixed(0)}% of closed deals`} tone="green" icon={<Trophy size={18} />} onClick={pipe} />
        <Kpi testid="kpi-sales" label="Sales, last 30 days" value={fmtAEDShort(m.cur.revenue)} sub={`${m.cur.orders} deliveries · Sales report`} tone="navy" icon={<ShoppingCart size={18} />} spark={m.months.map(x => x.revenue)}
          delta={<Delta value={change(m.cur.revenue, m.prev.revenue)} />} onClick={() => goReport('sales-margin', { from, to: t })} />
        <Kpi testid="kpi-so" label="Open sales orders" value={String(m.open.length)} sub={`${fmtAEDShort(m.open.reduce((s, so) => s + so.lines.reduce((a, l) => a + l.qty * l.price, 0), 0))} awaiting delivery${pendingBilling(m.toBill)}`} tone="amber" icon={<CalendarClock size={18} />} onClick={() => navigate({ module: 'sales', page: 'orders' })} />
      </div>}
      <div className="ov-grid">
        <div className="card">
          <div className="card-head"><h3>{tr('Pipeline by stage')}</h3><span className="muted small">Deal value in AED · click to open the board</span></div>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={m.stages} margin={{ top: 6, right: 8, left: 4, bottom: 0 }} onClick={pipe}>
              <CartesianGrid vertical={false} stroke="#e6eaf0" />
              <XAxis reversed={isRtl()} dataKey="name" tick={AXIS} /><YAxis orientation={isRtl() ? 'right' : 'left'} tick={AXIS} tickFormatter={fmtAxis} width={74} />
              <Tooltip formatter={(v, _n, p) => [`${fmtAED(Number(v))} · ${p?.payload?.count} deals`, 'Value']} cursor={{ fill: '#eef3f7' }} />
              <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={56} cursor="pointer" {...anim}>{m.stages.map((s, i) => <Cell key={s.name} fill={colors[i]} />)}</Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="card">
          <div className="card-head"><h3>{tr('Top customers')}</h3><PeriodSelect value={topDays} onChange={setTopDays} options={DAY_OPTIONS} testid="period-top" /></div>
          <ul className="rank">
            {m.top.map(([id, v], i) => (
              <li key={id}><span className="rank-n">{i + 1}</span><span className="rank-name">{idx.customers.get(id)?.name}</span><b>{fmtAEDShort(v)}</b>
                <span className="rank-bar"><span style={{ width: `${(v / (m.top[0]?.[1] || 1)) * 100}%` }} /></span></li>
            ))}
          </ul>
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h3>{tr('Sales funnel')}</h3><span className="card-actions"><span className="muted small">{tr('Enquiry to cash · click a stage to open it')}</span><PeriodSelect value={fnDays} onChange={setFnDays} options={DAY_OPTIONS} testid="period-funnel" /></span></div>
        <SalesFunnel from={addDays(t, -(fnDays - 1))} to={t} branch={prefs.branch} />
      </div>
      <div className="card attention">
        <div className="card-head"><h3>{tr('Follow up')} <span className="count">{m.late.length + m.toConvert.length}</span></h3><span className="muted small">Won deals without an order, and deals past their expected close</span></div>
        <ul className="att-list">
          {m.toConvert.map(d => (
            <li key={d.id} className="att att-blue">
              <span className="att-icon" aria-hidden><Trophy size={18} /></span>
              <span className="att-text"><span className="att-title"><b>{d.no}</b> {d.title} is won but has no sales order</span><span className="att-detail">{idx.customers.get(d.customerId)?.name} · {fmtAED(dealValue(d))}</span></span>
              <span className="att-actions"><Btn size="sm" variant="primary" onClick={() => openDrawer({ kind: 'deal', id: d.id })}>Open deal</Btn></span>
            </li>
          ))}
          {m.late.map(d => (
            <li key={d.id} className="att att-amber">
              <span className="att-icon" aria-hidden><CalendarClock size={18} /></span>
              <span className="att-text"><span className="att-title"><b>{d.no}</b> {d.title} was expected to close {fmtDate(d.expectedClose)}</span><span className="att-detail">{stageLabel(idx.data, d.stage)} · {idx.customers.get(d.customerId)?.name} · {fmtAED(dealValue(d))} · owner {d.owner}</span></span>
              <span className="att-actions"><Btn size="sm" onClick={() => openDrawer({ kind: 'deal', id: d.id })}>Open deal</Btn></span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** Enquiry-to-cash funnel. Follows the enquiries received in the period through quotation, order, invoice and payment,
 *  so every stage is a subset of the one above and the funnel narrows. */
export function SalesFunnel({ from, to, branch, testid = 'funnel' }: { from: string; to: string; branch: string; testid?: string }) {
  const { idx, navigate } = useApp()
  const goReport = useGoReport()
  const steps = useMemo(() => {
    const whs = new Set(whInScope(idx, branch, 'all').map(w => w.id))
    const enq = idx.data.enquiries.filter(e => e.date >= from && e.date <= to && whs.has(e.wh))
    const quotes = (enq.map(e => idx.data.quotations.find(q => q.id === e.quoteId)).filter(Boolean) as typeof idx.data.quotations).filter(q => q.status !== 'Draft' && q.status !== 'Awaiting approval')
    const sos = quotes.map(q => idx.data.salesOrders.find(so => so.id === q.soId)).filter(Boolean) as typeof idx.data.salesOrders
    const invs = sos.map(so => idx.data.invoices.find(i => i.id === so.invoiceId)).filter(Boolean) as typeof idx.data.invoices
    const paid = invs.filter(i => invoiceBalance(i) <= 0)
    const gross = (ls: { qty: number; price: number }[]) => docValue(ls) * 1.05
    return [
      { id: 'enquiries', label: 'Enquiries', n: enq.length, v: enq.reduce((a, e) => a + gross(e.lines), 0), note: 'received in period', go: () => navigate({ module: 'sales', page: 'enquiries' }) },
      { id: 'quoted', label: 'Quoted', n: quotes.length, v: quotes.reduce((a, q) => a + gross(q.lines), 0), go: () => navigate({ module: 'sales', page: 'quotations' }) },
      { id: 'ordered', label: 'Ordered', n: sos.length, v: sos.reduce((a, so) => a + gross(so.lines), 0), go: () => navigate({ module: 'sales', page: 'orders' }) },
      { id: 'invoiced', label: 'Invoiced', n: invs.length, v: invs.reduce((a, i) => a + i.total, 0), go: () => navigate({ module: 'sales', page: 'invoices' }) },
      { id: 'paid', label: 'Paid', n: paid.length, v: paid.reduce((a, i) => a + i.total, 0), go: () => goReport('receivables-aging') },
    ]
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, from, to, branch])
  // a classic funnel: every band narrows by the same step, whatever the counts
  const width = (i: number) => 100 - i * 15
  const overall = steps[0].n ? steps[2].n / steps[0].n : 0
  return (
    <div className="funnel" data-testid={testid}>
      <div className="fn-shape">
        {steps.map((s, i) => {
          const w = width(i), next = width(i + 1)
          const inset = Math.max(0, ((w - next) / 2 / w) * 100)
          const prev = steps[i - 1]
          return (
            <button key={s.id} className="fn-row" onClick={s.go} data-testid={`${testid}-${s.id}`}>
              <span className="fn-band-wrap"><span className="fn-band" style={{ width: `${w}%`, clipPath: `polygon(0 0, 100% 0, ${100 - inset}% 100%, ${inset}% 100%)`, ['--i' as string]: i }}>
                <b>{tr(s.label)}</b><span>{s.n}</span></span></span>
              <span className="fn-stats"><b>{fmtAEDShort(s.v)}</b><small>{i === 0 ? tr(s.note ?? '') : `${prev.n ? Math.round((s.n / prev.n) * 100) : 0}% ${tr('of')} ${tr(prev.label).toLowerCase()}`}</small></span>
            </button>
          )
        })}
      </div>
      <p className="fn-foot muted small">{tr('Enquiry to order conversion')} <b>{Math.round(overall * 100)}%</b> · {tr('counter sales without an enquiry are not included')}</p>
    </div>
  )
}

export function PeriodSelect({ value, onChange, options, testid }: { value: number; onChange: (v: number) => void; options: { v: number; label: string }[]; testid?: string }) {
  return (
    <select className="period-select" value={value} onChange={e => onChange(Number(e.target.value))} aria-label={tr('Period')} data-testid={testid}>
      {options.map(o => <option key={o.v} value={o.v}>{tr(o.label)}</option>)}
    </select>
  )
}
export const DAY_OPTIONS = [{ v: 30, label: 'Last 30 days' }, { v: 90, label: 'Last 90 days' }, { v: 365, label: 'Last 12 months' }]

/** HR & Payroll Officer: people, documents, leave and the monthly payroll. */
export function HRDash() {
  const emb = useContext(DashEmbed)
  const { idx, navigate, openDrawer, act, can } = useApp()
  const t = today()
  const emps = idx.data.employees.filter(e => e.status !== 'Left')
  const docs = docAlerts(idx.data, t, 60)
  const pending = idx.data.leaves.filter(l => l.status === 'Requested')
  const away = emps.filter(e => onLeave(idx.data, e.id, t))
  const m = monthOf(t), run = idx.data.payrolls.find(r => r.month === m)
  const byDept = [...new Set(emps.map(e => e.department))].map(d => ({ name: d, value: emps.filter(e => e.department === d).length })).sort((a, b) => b.value - a.value)
  const payroll = emps.reduce((s, e) => s + fixedPay(e), 0)
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useSteadyChart(byDept).anim
  return (
    <div className="overview">
      {!emb && <Greeting />}
      {!emb && <PageHeader title="HR Dashboard" subtitle={<span className="muted">People, documents, leave and payroll as of {dateLine()}.</span>}
        actions={<Btn perm={['hr', 'create']} variant="primary" onClick={() => navigate({ module: 'hr', page: 'payroll' })}>{run ? `Open ${monthName(m)} payroll` : `Run ${monthName(m)} payroll`}</Btn>} />}
      {!emb && <div className="kpis kpis-4">
        <Kpi rich="teal" testid="kpi-headcount" label="Headcount" value={String(emps.length)} sub={`${new Set(emps.map(e => e.department)).size} departments · Employees`} icon={<Users size={18} />} onClick={() => navigate({ module: 'hr', page: 'employees' })} />
        <Kpi testid="kpi-payroll" label="Monthly payroll" value={fmtAEDShort(payroll)} sub={run ? `${monthName(m)}: ${run.status}` : `${monthName(m)} not run yet`} tone="blue" icon={<Banknote size={18} />} onClick={() => navigate({ module: 'hr', page: 'payroll' })} />
        <Kpi testid="kpi-docs" label="Documents expiring" value={String(docs.length)} sub="Within 60 days · Visas & Documents" tone={docs.some(d => d.days < 15) ? 'red' : 'amber'} icon={<IdCard size={18} />} onClick={() => navigate({ module: 'hr', page: 'documents' })} />
        <Kpi testid="kpi-away" label="On leave today" value={String(away.length)} sub={`${pending.length} requests to review · Leave`} tone="navy" icon={<CalendarDays size={18} />} onClick={() => navigate({ module: 'hr', page: 'leave' })} />
      </div>}
      <div className="ov-grid">
        <div className="card">
          <div className="card-head"><h3>{tr('Documents to renew')}</h3><button className="link small" onClick={() => navigate({ module: 'hr', page: 'documents' })}>All documents</button></div>
          <ul className="att-list">{docs.slice(0, 5).map(a => <li key={a.emp.id + a.doc} className={`att att-${a.days < 15 ? 'red' : 'amber'}`}>
            <span className="att-icon" aria-hidden><IdCard size={17} /></span>
            <span className="att-text"><span className="att-title">{a.emp.name} · {a.doc}</span><span className="att-detail">{a.days < 0 ? `Expired ${-a.days} days ago` : `Expires in ${a.days} days`} · {a.emp.designation}</span></span>
            <span className="att-actions"><Btn size="sm" onClick={() => openDrawer({ kind: 'employee', id: a.emp.id })}>Open</Btn></span></li>)}
            {!docs.length && <li className="muted pad-s">No documents expire in the next 60 days.</li>}</ul>
        </div>
        <div className="card">
          <div className="card-head"><h3>{tr('Headcount by department')}</h3></div>
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={byDept} layout="vertical" margin={{ left: 8, right: 16 }}>
              <CartesianGrid horizontal={false} stroke="var(--line-2)" /><XAxis reversed={isRtl()} type="number" allowDecimals={false} tick={{ fontSize: 12 }} /><YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="name" width={110} tick={{ fontSize: 12 }} />
              <Tooltip /><Bar dataKey="value" name="People" fill={chart.accent} radius={[0, 6, 6, 0]} maxBarSize={24} {...anim} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h3>{tr('Leave requests')}</h3><button className="link small" onClick={() => navigate({ module: 'hr', page: 'leave' })}>All leave</button></div>
        <ul className="att-list">{pending.map(l => { const e = idx.data.employees.find(x => x.id === l.empId); return (
          <li key={l.id} className="leave-row"><span><Plane size={16} /> <b>{e?.name}</b> · {l.type} leave, {l.days} working days <small className="muted">{fmtRange(l.from, l.to)} · balance {e?.leaveBalance} days</small></span>
            {can('hr', 'create') && <span className="row-btns"><button className="btn btn-sm btn-primary" onClick={() => act(d => decideLeave(d, l.id, true), `${l.no} approved.`)}>Approve</button><button className="btn btn-sm btn-ghost" onClick={() => act(d => decideLeave(d, l.id, false), `${l.no} rejected.`)}>Reject</button></span>}</li>) })}
          {!pending.length && <li className="muted pad-s">No requests waiting.</li>}</ul>
      </div>
    </div>
  )
}
