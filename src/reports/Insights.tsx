import { NO } from '../lib/noName'
import { AiHighlights } from '../pages/AiTools'
import { t as tr, tf, tfParts, tCount, isRtl, t as tAria } from '../lib/i18n'
import { useChartMotion } from '../lib/motion'
import { chart } from '../lib/theme'
import { useMemo, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Banknote, Boxes, CheckCircle2, Lightbulb, Percent, ReceiptText, ShieldAlert, Wallet } from 'lucide-react'
import { useApp, defaultFilters } from '../lib/store'
import { PageHeader, ScopeBadge } from '../components/ui'
import { Delta, Kpi } from '../components/Kpi'
import { addDays, fmtAED, fmtAEDShort, today, fmtAxis } from '../lib/util'
import { lowStock, whInScope } from '../lib/engine'
import { change, inventory, monthly, pipeline, receivables, salesBetween, fmtByUnit } from '../lib/metrics'
import { payablesFromBills, journalFor, profitAndLoss, cashPosition } from '../lib/accounting'
import { docAlerts, monthOf } from '../lib/hr'
import { reportById } from './defs'
import { CustomDates } from '../components/CustomDates'
import { daysBetween, fmtRange } from '../lib/util'
import { facts as profitFacts } from './home/data'
import { filterLines, groupBy as pgroup, total as ptotal } from './mis/profit'
import { Greeting, useGoReport, SalesFunnel, PeriodSelect } from './RoleDash'
import { cx, round2 } from '../lib/util'

const PERIODS = [{ id: '30', label: 'Last 30 days', days: 30 }, { id: '90', label: 'Last 90 days', days: 90 }, { id: 'ytd', label: 'Year to date', days: 0 }]
const pct = (v: number) => `${(v * 100).toFixed(1)}%`
const pctAbs = (v: number) => `${Math.abs(v * 100).toFixed(0)}%`

interface Note { id: string; text: React.ReactNode; go: () => void }

/** A sentence with some of its figures in bold: the whole sentence is translated, the values keep their place. */
const say = (template: string, bold: Record<string, string | number>, plain: Record<string, string | number> = {}) => <>{tfParts<React.ReactNode>(template, { ...Object.fromEntries(Object.entries(bold).map(([k, v]) => [k, <b key={k}>{v}</b>])), ...plain })}</>
export function Insights() {
  const { idx, prefs, setPrefs, navigate, openDrawer, can, allPagesOf, shown } = useApp()
  const has = (mod: Parameters<typeof allPagesOf>[0], pg: string) => shown(mod) && allPagesOf(mod).some(x => x.id === pg)
  const stock = has('reports', 'low-stock'), hasPipe = has('crm', 'pipeline'), funnel = has('sales', 'enquiries')
  const canFin = can('finance', 'view'), canHR = can('hr', 'view')
  const goReport = useGoReport()
  const [period, setPeriod] = useState('30')
  const [months, setMonths] = useState(6)
  const t = today()
  // 31 Dec: or the user's own From and To. Sales, profit and won deals follow it; balances are as they stand today
  const [own, setOwn] = useState({ from: addDays(t, -29), to: t }), custom = period === 'custom'
  const P = custom ? { label: fmtRange(own.from, own.to), days: daysBetween(own.from, own.to) + 1 } : PERIODS.find(p => p.id === period)!
  const days = P.days || Math.max(1, Math.round((Date.parse(t) - Date.parse(t.slice(0, 4) + '-01-01')) / 86400000) + 1)
  const to = custom ? own.to : t, from = addDays(to, -(days - 1)), pTo = addDays(from, -1), pFrom = addDays(pTo, -(days - 1))
  const branch = prefs.branch

  const m = useMemo(() => {
    const cur = salesBetween(idx, from, to, branch), prev = salesBetween(idx, pFrom, pTo, branch)
    const ar = receivables(idx, t, branch), ap = payablesFromBills(idx, t)
    const je = journalFor(idx), pl = profitAndLoss(idx, je, from, to), cash = cashPosition(idx, je, t), docs = docAlerts(idx.data, t, 30), payrollDue = !idx.data.payrolls.some(r => r.month === monthOf(t) && r.status === 'Paid')
    const inv = inventory(idx, t, branch), invPrev = inventory(idx, pTo, branch)
    const pipe = pipeline(idx, from, to)
    const f = { ...defaultFilters(), branch, warehouse: 'all', asOf: t }
    const aged = reportById('stock-aging')!.build({ idx, f, open: openDrawer }).rows.filter(r => r.band === 'Over 90 days').reduce((s, r) => s + r.value, 0)
    const po = reportById('procurement-status')!.build({ idx, f, open: openDrawer }).rows.filter(r => r.outstanding > 0 && r.overdue > 0)
    const branches = idx.data.branches.filter(b => branch === 'all' || b.id === branch).map(b => {
      const s = salesBetween(idx, from, to, b.id), sp = salesBetween(idx, pFrom, pTo, b.id), i = inventory(idx, t, b.id), r = receivables(idx, t, b.id)
      return { id: b.id, name: b.name, sales: s.revenue, prev: sp.revenue, pct: s.pct, margin: s.margin, inv: i.value, low: i.low, overdue: r.overdue }
    })
    const low = lowStock(idx, new Set(whInScope(idx, branch, 'all').map(w => w.id))).sort((a, b) => b.shortfall / b.reorder - a.shortfall / a.reorder)
    const cats = [...cur.byCat].sort((a, b) => b[1].margin - a[1].margin)
    const byCust = new Map<string, number>()
    for (const i of idx.data.invoices) if ((branch === 'all' || i.branchId === branch) && i.total - i.paid > 0 && Date.parse(t) - Date.parse(i.dueDate) > 60 * 86400000) byCust.set(i.customerId, (byCust.get(i.customerId) ?? 0) + i.total - i.paid)
    const worstCust = [...byCust].sort((a, b) => b[1] - a[1])[0]
    return { pl, cash, docs, payrollDue, cur, prev, ar, ap, inv, invPrev, pipe, aged, po, branches, low, cats, worstCust, months: (() => { const ms = monthly(idx, t, months, branch); const i = ms.findIndex(x => x.revenue > 0); return i > 0 ? ms.slice(i) : ms })() }
  }, [idx, branch, from, to, t, pFrom, pTo, openDrawer, months])

  const salesRange = { from, to }
  const highlights: Note[] = [], risks: Note[] = []
  const dS = change(m.cur.revenue, m.prev.revenue)
  if (m.cur.revenue || m.prev.revenue) (dS >= 0 ? highlights : risks).push({ id: 'sales', go: () => goReport('sales-margin', salesRange),
    text: say(dS >= 0 ? 'Sales are up {pct} at {now} compared with the previous {days} days ({was}).' : 'Sales are down {pct} at {now} compared with the previous {days} days ({was}).', { pct: pctAbs(dS) }, { now: fmtAED(m.cur.revenue), days, was: fmtAEDShort(m.prev.revenue) }) })
  const dM = m.cur.pct - m.prev.pct
  if (m.cur.revenue && Math.abs(dM) >= 0.005) (dM > 0 ? highlights : risks).push({ id: 'margin', go: () => goReport('sales-margin', salesRange),
    text: say(dM > 0 ? 'Gross margin improved by {n} points to {pct}.' : 'Gross margin slipped by {n} points to {pct}.', { n: Math.abs(dM * 100).toFixed(1) }, { pct: pct(m.cur.pct) }) })
  // round 10: the business-type and category highlights count the same sales lines as Home and Profitability (credit notes
  // taken off, each line rounded first), so 90.8% and 4,514.68 read the same on every screen
  const pl = useMemo(() => filterLines(profitFacts(idx), { from, to, branch }), [idx, from, to, branch])
  const bt = useMemo(() => {
    const top = pgroup(pl, l => l.businessType).filter(r => r.key !== NO.businessType)[0], all = ptotal(pl).net
    return top && { key: top.key, net: top.net, share: all ? top.net / all : 0, customers: new Set(pl.filter(l => l.businessType === top.key && l.kind === 'sale').map(l => l.customerId)).size }
  }, [pl])
  const topCat = useMemo(() => pgroup(pl, l => l.category).filter(r => r.costedNet).sort((a, b) => b.gp - a.gp)[0], [pl])
  if (bt && has('reports', 'sales-performance')) highlights.push({ id: 'business-type', go: () => navigate({ module: 'reports', page: 'sales-performance' }),
    text: say('{type} customers bought the most: {net}, {share} of sales from {n}.', { type: tr(bt.key) }, { net: fmtAED(bt.net), share: pct(bt.share), n: tCount(bt.customers, 'customer', 'customers') }) })
  if (topCat) highlights.push({ id: 'cat', go: () => goReport('sales-margin', salesRange),
    text: say('{cat} earned the most gross profit: {gp} at {pct} margin.', { cat: topCat.key }, { gp: fmtAED(topCat.gp), pct: pct(topCat.costedNet ? topCat.gp / topCat.costedNet : 0) }) })
  const best = [...m.branches].filter(b => b.sales > 0).sort((a, b) => b.sales - a.sales)[0]
  if (best && m.branches.length > 1) highlights.push({ id: 'branch', go: () => { setPrefs(p => ({ ...p, branch: best.id, warehouse: 'all' })); goReport('sales-margin', salesRange) },
    text: say('{branch} is the top branch with {sales} in sales ({pct} of the total).', { branch: best.name }, { sales: fmtAEDShort(best.sales), pct: pctAbs(best.sales / (m.cur.revenue || 1)) }) })
  if (hasPipe && m.pipe.openCount) highlights.push({ id: 'pipe', go: () => navigate({ module: 'crm', page: 'pipeline' }),
    text: <>{say(m.pipe.openCount === 1 ? 'The pipeline holds {open} in {n} open deal, about {weighted} weighted by stage.' : 'The pipeline holds {open} in {n} open deals, about {weighted} weighted by stage.', { open: fmtAEDShort(m.pipe.open) }, { n: m.pipe.openCount, weighted: fmtAEDShort(m.pipe.weighted) })}{m.pipe.won ? ` ${tf('{won} was won in this period.', { won: fmtAEDShort(m.pipe.won) })}` : ''}</> })
  if (m.worstCust) risks.push({ id: 'ar', go: () => goReport('receivables-aging', { customer: m.worstCust[0] }),
    text: say('{amount} of receivables is over 60 days past due. The largest is {name} at {most}.', { amount: fmtAED(m.ar.over60) }, { name: idx.customers.get(m.worstCust[0])?.name ?? '', most: fmtAEDShort(m.worstCust[1]) }) })
  if (stock && m.low.length) { const l = m.low[0]; risks.push({ id: 'low', go: () => goReport('low-stock'),
    text: say('{n} below reorder level. Most urgent: {sku} at {wh} with {have} available against a reorder level of {level}.', { n: tCount(m.inv.lowSkus, 'SKU', 'SKUs') }, { sku: l.sku, wh: idx.whs.get(l.wh)?.name ?? '', have: l.available, level: l.reorder }) }) }
  if (hasPipe && m.pipe.lateCount) risks.push({ id: 'late', go: () => navigate({ module: 'crm', page: 'pipeline' }),
    text: say(m.pipe.lateCount === 1 ? '{n} deal is past its expected close date and needs a follow-up.' : '{n} deals are past their expected close date and need a follow-up.', { n: m.pipe.lateCount }) })
  if (m.po.length) { const n = new Set(m.po.map(r => r.po)).size; risks.push({ id: 'po', go: () => goReport('procurement-status'),
    text: say(n === 1 ? '{n} purchase order is overdue from suppliers, which can delay replenishment.' : '{n} purchase orders are overdue from suppliers, which can delay replenishment.', { n }) }) }
  if (stock && m.aged > 0 && m.inv.value) risks.push({ id: 'aged', go: () => goReport('stock-aging'),
    text: say('{amount} of stock ({pct} of inventory value) has been on hand for over 90 days.', { amount: fmtAEDShort(m.aged) }, { pct: pctAbs(m.aged / m.inv.value) }) })
  if (m.ap.dueSoon || m.ap.overdue) risks.push({ id: 'ap', go: () => navigate({ module: 'finance', page: 'bills' }),
    text: say(m.ap.overdue ? '{soon} in supplier bills falls due in the next 14 days, and {late} is already overdue.' : '{soon} in supplier bills falls due in the next 14 days.', { soon: fmtAEDShort(m.ap.dueSoon), late: fmtAEDShort(m.ap.overdue) }) })
  if (canFin) (m.pl.net >= 0 ? highlights : risks).push({ id: 'pl', go: () => navigate({ module: 'finance', page: 'pnl' }),
    text: say(m.pl.net >= 0 ? 'Net profit for the period is {net} after payroll, rent and other costs, with {cash} in bank and cash today.' : 'Net loss for the period is {net} after payroll, rent and other costs, with {cash} in bank and cash today.', { net: fmtAEDShort(Math.abs(m.pl.net)), cash: fmtAEDShort(m.cash) }) })
  if (canHR && m.docs.length) risks.push({ id: 'docs', go: () => navigate({ module: 'hr', page: 'documents' }),
    text: say('Employee documents (visas, Emirates IDs, passports) that expire within 30 days or have expired: {n}. Most urgent: {name}, {doc}.', { n: m.docs.length }, { name: m.docs[0].emp.name, doc: tr(m.docs[0].doc) }) })
  if (canHR && m.payrollDue && Number(t.slice(8, 10)) >= 20) risks.push({ id: 'payroll', go: () => navigate({ module: 'hr', page: 'payroll' }),
    text: tr('Payroll for this month is not paid yet. WPS salaries are due by month end.') })

  const maxSales = Math.max(1, ...m.branches.map(b => b.sales))
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useChartMotion(m.months)
  return (
    <div className="overview insights">
      <Greeting />
      <PageHeader title="Company Insights" subtitle={<><ScopeBadge /> <span className="muted">{tf('{period} compared with the {days} days before', { period: tr(P.label), days })} · {tr('the whole company on one page')}</span></>}
        actions={<><div className="seg" role="tablist" aria-label={tAria('Period')}>{PERIODS.map(p => <button key={p.id} role="tab" aria-selected={p.id === period} className={cx('seg-btn', p.id === period && 'on')} onClick={() => setPeriod(p.id)} data-testid={`period-${p.id}`}>{tr(p.label)}</button>)}
          <button role="tab" aria-selected={custom} className={cx('seg-btn', custom && 'on')} onClick={() => { if (!custom) setOwn({ from, to: t }); setPeriod('custom') }} data-testid="period-custom">{tr('Custom dates')}</button></div>
          {custom && <CustomDates from={own.from} to={own.to} onChange={(a, b) => setOwn({ from: a, to: b })} testid="period-custom" />}</>} />
      <div className={cx('kpis', stock ? 'kpis-6' : 'kpis-4')}>
        <Kpi rich="blue" testid="ins-sales" label="Sales" value={fmtAEDShort(m.cur.revenue)} sub={tf(m.cur.orders === 1 ? '{n} delivery' : '{n} deliveries', { n: m.cur.orders })} icon={<Banknote size={18} />} spark={m.months.map(x => x.revenue)} delta={<Delta value={dS} />} onClick={() => goReport('sales-margin', salesRange)} />
        <Kpi testid="ins-margin" label="Gross margin" value={pct(m.cur.pct)} sub={tf('{amount} gross profit', { amount: fmtAEDShort(m.cur.margin) })} tone="green" icon={<Percent size={18} />} spark={m.months.map(x => x.margin)} delta={<Delta value={dM} points />} onClick={() => goReport('sales-margin', salesRange)} />
        <Kpi testid="ins-ar" label="Receivables" value={fmtAEDShort(m.ar.total)} sub={tf('{amount} overdue', { amount: fmtAEDShort(m.ar.overdue) })} tone={m.ar.over60 ? 'red' : 'amber'} icon={<Wallet size={18} />} onClick={() => goReport('receivables-aging')} />
        <Kpi testid="ins-ap" label="Payables" value={fmtAEDShort(m.ap.total)} sub={`${m.ap.overdue ? `${fmtAEDShort(m.ap.overdue)} ${tr('overdue')} · ` : ''}${fmtAEDShort(m.ap.dueSoon)} ${tr('due in 14 days')}`} tone="navy" icon={<ReceiptText size={18} />} onClick={() => navigate({ module: 'finance', page: 'bills' })} />
        {stock && <><Kpi testid="ins-inv" label="Inventory value" value={fmtAEDShort(m.inv.value)} sub={tf('{amount} in transit', { amount: fmtAEDShort(m.inv.transitValue) })} tone="blue" icon={<Boxes size={18} />} delta={<Delta value={change(m.inv.value, m.invPrev.value)} good={false} label="vs period start" />} onClick={() => goReport('stock-valuation')} />
        <Kpi testid="kpi-low" label="Items low on stock" value={String(m.inv.lowSkus)} sub={`${m.inv.low} ${tr(m.inv.low === 1 ? 'location below reorder' : 'locations below reorder')}`} tone={m.inv.low ? 'red' : 'green'} icon={<AlertTriangle size={18} />} onClick={() => goReport('low-stock')} /></>}
      </div>
      {/* the numbers first, the AI tools after them (usability audit UX-024) */}
      <AiHighlights />
      <div className="ov-grid q-executive">
        <div className="card">
          <div className="card-head"><h3>{tr('Sales and gross profit')}</h3><span className="card-actions"><span className="muted small">{tr('Click a month to open sales')}</span><PeriodSelect value={months} onChange={setMonths} options={[{ v: 3, label: 'Last 3 months' }, { v: 6, label: 'Last 6 months' }, { v: 12, label: 'Last 12 months' }]} testid="period-months" /></span></div>
          <ResponsiveContainer width="100%" height={224}>
            <ComposedChart data={m.months} margin={{ top: 6, right: 8, left: 4, bottom: 0 }} onClick={(s: { activeIndex?: number | string | null }) => { const x = s?.activeIndex != null ? m.months[Number(s.activeIndex)] : undefined; if (x) goReport('sales-margin', { from: x.from, to: x.to }) }}>
              <CartesianGrid vertical={false} stroke="#e6eaf0" />
              <XAxis reversed={isRtl()} dataKey="name" tick={{ fontSize: 12, fill: '#4a5568' }} /><YAxis orientation={isRtl() ? 'right' : 'left'} tick={{ fontSize: 12, fill: '#4a5568' }} tickFormatter={fmtAxis} width={74} />
              <Tooltip formatter={(v, n) => [fmtAED(Number(v)), n]} cursor={{ fill: '#eef3f7' }} />
              <Legend wrapperStyle={{ fontSize: 13 }} />
              <Bar dataKey="revenue" name={tr('Sales')} fill={chart.dark} radius={[6, 6, 0, 0]} maxBarSize={44} cursor="pointer" {...anim} />
              <Line dataKey="margin" name={tr('Gross profit')} stroke={chart.accent} strokeWidth={2.5} dot={{ r: 3.5 }} {...anim} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="card note-card note-risk" data-testid="risks">
          <div className="card-head"><h3><ShieldAlert size={17} aria-hidden /> {tr('Needs attention')}</h3></div>
          {risks.length ? <ul>{[...risks].sort((x, y) => rank(x.id) - rank(y.id)).map(n => <li key={n.id}><button onClick={n.go}><AlertTriangle size={16} aria-hidden /><span><strong>{tr(RISK_TITLES[n.id] ?? '')}</strong><span className="attention-detail">{n.text}</span></span></button></li>)}</ul> : <p className="muted pad-s">{tAria('No risks flagged.')}</p>}
        </div>
      </div>
      <OwnerVisuals branches={m.branches} ar={m.ar} period={P.label} asOf={t} onBranch={id => { setPrefs(p => ({ ...p, branch: id, warehouse: 'all' })); goReport('sales-margin', salesRange) }} onReceivables={() => goReport('receivables-aging')} />
      <div className="ov-grid q-context">
        <div className="card note-card note-good" data-testid="highlights">
          <div className="card-head"><h3><Lightbulb size={17} aria-hidden /> {tr('Highlights')}</h3></div>
          {highlights.length ? <ul>{highlights.map(n => <li key={n.id}><button onClick={n.go}><CheckCircle2 size={16} aria-hidden /><span>{n.text}</span></button></li>)}</ul> : <p className="muted pad-s">{tAria('Nothing stands out yet for this period.')}</p>}
        </div>
        {(hasPipe || stock) && <div className="card ins-side">
          {hasPipe && <><div className="card-head"><h3>{tr('Pipeline')}</h3><button className="link" onClick={() => navigate({ module: 'crm', page: 'pipeline' })}>{tAria('Open board')}</button></div>
          <div className="mini-stats">
            <button onClick={() => navigate({ module: 'crm', page: 'pipeline' })}><span>{tAria('Open')}</span><b>{fmtAEDShort(m.pipe.open)}</b><small>{tf(m.pipe.openCount === 1 ? '{n} deal' : '{n} deals', { n: m.pipe.openCount })}</small></button>
            <button onClick={() => navigate({ module: 'crm', page: 'pipeline' })}><span>{tAria('Weighted')}</span><b>{fmtAEDShort(m.pipe.weighted)}</b><small>{tAria('by stage')}</small></button>
            <button onClick={() => navigate({ module: 'crm', page: 'pipeline' })}><span>{tAria('Won')}</span><b>{fmtAEDShort(m.pipe.won)}</b><small>{tf('win rate {pct}', { pct: `${(m.pipe.winRate * 100).toFixed(0)}%` })}</small></button>
          </div></>}
          {stock && <><div className="card-head"><h3>{tr('Inventory health')}</h3><button className="link" onClick={() => goReport('stock-aging')}>{tAria('Stock aging')}</button></div>
          <div className="mini-stats">
            <button onClick={() => goReport('stock-aging')}><span>{tAria('Over 90 days')}</span><b>{fmtAEDShort(m.aged)}</b><small>{tf('{pct} of value', { pct: m.inv.value ? pctAbs(m.aged / m.inv.value) : '0%' })}</small></button>
            <button onClick={() => goReport('in-transit')}><span>{tAria('In transit')}</span><b>{fmtAEDShort(m.inv.transitValue)}</b><small>{fmtByUnit(m.inv.transitByUnit)}</small></button>
            <button onClick={() => goReport('low-stock')}><span>{tAria('Below reorder')}</span><b>{m.inv.low}</b><small>{tr(m.inv.low === 1 ? 'location' : 'locations')}</small></button>
          </div></>}
        </div>}
      </div>
      {funnel && <div className="card">
        <div className="card-head"><h3>{tr('Enquiry funnel')}</h3><span className="muted small">{tr(P.label)} · {tr('enquiries received, followed to quotation, order, invoice and payment')} · {tr('direct quotations are not counted here')}</span></div>
        <SalesFunnel from={from} to={t} branch={branch} testid="ins-funnel" />
      </div>}
      <div className="card">
        <div className="card-head"><h3>{tr('Branch performance')}</h3><span className="muted small">{tr(P.label)} · {tr('click a branch to open its sales')}</span></div>
        <div className="dt-scroll">
          <table className="dt branch-tbl" data-testid="branch-perf">
            <thead><tr><th>{tAria('Branch')}</th><th className="num">{tAria('Sales')}</th><th className="num">{tAria('Change')}</th><th className="num">{tAria('Gross margin')}</th><th className="num">{tAria('Inventory')}</th><th className="num">{tAria('Low stock')}</th><th className="num">{tAria('Overdue receivables')}</th></tr></thead>
            <tbody>
              {m.branches.map(b => (
                <tr key={b.id} className="clickable" onClick={() => { setPrefs(p => ({ ...p, branch: b.id, warehouse: 'all' })); goReport('sales-margin', salesRange) }}>
                  <td><b>{b.name}</b><span className="bar-inline"><span style={{ width: `${(b.sales / maxSales) * 100}%` }} /></span></td>
                  <td className="num">{fmtAED(b.sales)}</td>
                  <td className="num"><Delta value={change(b.sales, b.prev)} label="" /></td>
                  <td className="num">{b.sales ? pct(b.pct) : '–'}</td>
                  <td className="num">{fmtAED(b.inv)}</td>
                  <td className={cx('num', b.low > 0 && 'neg')}>{b.low}</td>
                  <td className={cx('num', b.overdue > 0 && 'neg')}>{fmtAED(b.overdue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

const RISK_TITLES: Record<string, string> = { ar: 'Overdue customer balances', low: 'Stock below reorder level', po: 'Overdue purchase orders', ap: 'Supplier bills', aged: 'Ageing stock', docs: 'Employee documents', payroll: 'Payroll due', late: 'Deals past close date', sales: 'Sales trend', margin: 'Gross margin', pl: 'Net result' }
const PRIORITY = ['ar', 'low', 'po']
const rank = (id: string) => (PRIORITY.includes(id) ? PRIORITY.indexOf(id) : 3)

/** Owner visuals: sales by branch bars and the receivables aging strip. */
function OwnerVisuals({ branches, ar, period, asOf, onBranch, onReceivables }: { branches: { id: string; name: string; sales: number }[]; ar: { total: number; overdue: number; over60: number }; period: string; asOf: string; onBranch: (id: string) => void; onReceivables: () => void }) {
  const max = Math.max(1, ...branches.map(b => b.sales))
  const parts = [
    { label: 'Current', amount: Math.max(0, round2(ar.total - ar.overdue)), tone: 'current' },
    { label: '1–60 days overdue', amount: Math.max(0, round2(ar.overdue - ar.over60)), tone: 'due' },
    { label: '61+ days overdue', amount: ar.over60, tone: 'late' },
  ]
  return (
    <section className="q-owner-visuals" aria-label={tAria('Owner visual reports')}>
      <article className="card">
        <div className="card-head"><h3>{tr('Sales by branch')}</h3><span className="muted small">{tr(period)}</span></div>
        {branches.length ? <div className="q-branch-bars">{[...branches].sort((x, y) => y.sales - x.sales).map(b =>
          <button type="button" key={b.id} className="q-branch-row" onClick={() => onBranch(b.id)} title={fmtAED(b.sales)}>
            <span>{b.name}</span><span className="q-branch-track" aria-hidden><span style={{ width: `${Math.max(0, (b.sales / max) * 100)}%` }} /></span><strong>{fmtAEDShort(b.sales)}</strong>
          </button>)}</div> : <p className="muted q-visual-empty">{tr('No branch sales to display.')}</p>}
      </article>
      <article className="card">
        <div className="card-head"><h3>{tr('Receivables aging')}</h3><button type="button" className="link" onClick={onReceivables}>{tr('Open report')}</button></div>
        <div className="q-receivables-chart">
          <div className="q-balance-head"><strong>{fmtAEDShort(ar.total)}</strong><span className="muted small">{tr('As of')} {asOf}</span></div>
          <div className="q-aging-track" aria-hidden>{parts.filter(x => x.amount > 0).map(x => <span key={x.tone} className={`q-tone-${x.tone}`} style={{ flexGrow: x.amount }} />)}</div>
          <ul className="q-aging-legend">{parts.map(x => <li key={x.tone}><span className={`q-tone-${x.tone}`} aria-hidden /><span>{tr(x.label)}</span><strong title={fmtAED(x.amount)}>{fmtAEDShort(x.amount)}</strong></li>)}</ul>
        </div>
      </article>
    </section>
  )
}
