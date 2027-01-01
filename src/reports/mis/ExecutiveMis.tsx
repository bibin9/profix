/* Reports › Executive MIS: the company on one page.
   Period activity (sales, cost, profit, expenses) comes from the general ledger for the chosen period and is compared
   with the previous period or the same period last year. Balances (receivables, payables, cash, stock) are shown as of
   the period's end date and are labelled as balances. A figure the books cannot support is shown as "Not available",
   never as zero. Nothing here is written back. */
import { NO } from '../../lib/noName'
import { PrintBrand } from '../../components/PrintBrand'
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Banknote, Boxes, HandCoins, Receipt, ShoppingCart, TrendingUp, Wallet } from 'lucide-react'
import { useApp } from '../../lib/store'
import { ss } from '../../lib/tenants'
import { t, tf } from '../../lib/i18n'
import { SERVER } from '../../lib/server'
import { DataTable, type Col, type Row } from '../../components/DataTable'
import { EmptyState, ScopeBadge } from '../../components/ui'
import { useOnReportBar } from '../../lib/exportActions'
import { useMisExport } from './exportMis'
import type { ShareReport } from '../../lib/share'
import { avgCostAsOf, invoiceBalance, key, lowStock, stockAsOf, whInScope } from '../../lib/engine'
import { cashPosition, entriesForBranch, journalFor, payablesFromBills, profitAndLoss } from '../../lib/accounting'
import { receivables } from '../../lib/metrics'
import { arBucketBy, arBucketsFor } from '../defs'
import { AgeBucketPicker } from '../../components/AgeBucketPicker'
import { bandName, shortBand, useAgeBounds } from '../../lib/ageBuckets'
import { addDays, currencyCode, daysBetween, fmtDate, fmtRange, monthLabel, round2, today } from '../../lib/util'
import { comparePeriod, filterLines, groupBy, marginOf, shareOf, monthsBetween, pointsChange, changeOf, presets, profitLines, total } from './profit'
import { openMisView } from './catalog'
import { GP_LABEL } from '../../lib/moneyfigures'
import { ActiveFilters, ChartPanel, Definitions, GpWhyDiffer, Metric, MisPage, Notice, Observations, PeriodBar, ReportHead, type Obs, type PeriodState } from './ui'
import { MEASURE, marginText, money, moneyShort, pct, pp } from './fmt'
import { RxPie } from '../rx/RxPie'
import { pieSlices } from '../rx/pieSlices'
import { BucketBars, SortedBars, TrendChart, Waterfall } from './charts'

const KEY = 'qanat.execMis'
const SLOW_DAYS = 90
function initial(): PeriodState {
  const ytd = presets(today()).find(p => p.id === 'ytd')!
  const base: PeriodState = { from: ytd.from, to: ytd.to, preset: 'ytd', compare: 'previous' }
  try { const s = JSON.parse(ss.get(KEY) ?? 'null'); if (s?.from && s?.to) Object.assign(base, s) } catch { /* ignore */ }
  return base
}
const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) }

const DEFS: [string, string][] = [
  ['Net sales', 'Sales (revenue) accounts in the general ledger for the period, after discounts and returns, excluding VAT.'],
  ['Cost of goods sold', 'Cost-of-sales accounts in the ledger: the cost posted when goods left stock, with stock adjustments and price differences.'],
  ['Gross profit on costed sales and margin', 'Net sales of invoice lines with a posted cost, less that cost: the same figure as Home and Profitability & Margins. Margin = gross profit ÷ those net sales; changes are in percentage points (pp). Sales whose goods have not left stock yet have no cost, so they are left out and shown under the card.'],
  ['Gross profit (ledger)', 'Sales accounts less cost-of-sales accounts in the general ledger. It counts sales that have no cost posted yet in full, so it can be higher than gross profit; operating and net profit start from it.'],
  ['Operating expenses', 'Expense accounts that are not cost of sales.'],
  ['Operating profit', 'Gross profit less operating expenses.'],
  ['Net profit', 'Operating profit plus other (non-trading) income. Interest, depreciation and tax are not separated because accounts are not tagged for them.'],
  ['Period and balance', 'Figures marked Period add up activity between the two dates. Figures marked Balance are what was open or held on the end date.'],
  ['Receivables and payables', 'Unpaid customer invoices and supplier bills on the end date, including VAT. Overdue means past the due date.'],
  ['Cash and bank', 'Ledger balance of every account marked as bank or cash on the end date.'],
  ['Inventory value', 'Quantity on hand on the end date at the moving average cost.'],
  ['Slow-moving stock', `Stock on hand on the end date with no sale or issue out of that warehouse in the last ${SLOW_DAYS} days, at moving average cost.`],
  ['Not costed yet', 'Invoice lines whose goods have not left stock yet, so no cost is recognised. They are counted in sales and kept out of margin.'],
]

/** A month or less of postings gives no trend line; say when it will appear instead of an empty chart that reads as a
 *  loading error (graphics review 11 Dec). */
function TrendWaiting({ first }: { first?: { month: string; name: string; revenue: number | null } }) {
  const next = first ? new Date(Date.UTC(Number(first.month.slice(0, 4)), Number(first.month.slice(5, 7)), 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''
  return <EmptyState art="welcome" title="The trend appears after a second month of postings">
    <span data-testid="exec-trend-waiting">{first ? `${t('So far')}: ${first.name}, ${t('net sales')} ${money(first.revenue ?? 0)}. ${t('The line starts once')} ${next} ${t('has postings.')}` : t('Nothing posted in the last twelve months yet.')}</span>
  </EmptyState>
}

export function ExecutiveMis() {
  const { idx, prefs, setPrefs, can, navigate, branchesAllowed } = useApp()
  const allBranch = branchesAllowed === 'all' ? 'all' : branchesAllowed[0] ?? 'all'
  const onBar = useOnReportBar()
  const [p, setP] = useState<PeriodState>(initial)
  useEffect(() => { ss.set(KEY, JSON.stringify(p)) }, [p])
  const canFin = can('finance', 'view')
  const branch = prefs.branch
  const asOf = p.to
  const cmp = comparePeriod(p, p.compare)

  const je = useMemo(() => { const all = journalFor(idx); return branch === 'all' ? all : entriesForBranch(all, branch) }, [idx, branch])
  const pl = useMemo(() => profitAndLoss(idx, je, p.from, p.to, { otherIncome: SERVER }), [idx, je, p.from, p.to])
  const prev = useMemo(() => (cmp ? profitAndLoss(idx, je, cmp.from, cmp.to, { otherIncome: SERVER }) : null), [idx, je, cmp?.from, cmp?.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const posted = useMemo(() => je.some(e => e.date >= p.from && e.date <= p.to), [je, p.from, p.to])
  const prevPosted = useMemo(() => !!cmp && je.some(e => e.date >= cmp.from && e.date <= cmp.to), [je, cmp?.from, cmp?.to]) // eslint-disable-line react-hooks/exhaustive-deps

  // monthly ledger trend: the twelve months ending with the period's last month
  const trend = useMemo(() => {
    const months = monthsBetween(addDays(`${p.to.slice(0, 7)}-01`, -334), p.to).slice(-12)
    return months.map(m => {
      const from = `${m}-01`, to = monthEnd(m) > p.to ? p.to : monthEnd(m)
      const has = je.some(e => e.date >= from && e.date <= to)
      const x = profitAndLoss(idx, je, from, to, { otherIncome: SERVER })
      return { name: monthLabel(m), month: m, revenue: has ? x.revenue : null, gp: has ? x.gross : null, net: has ? x.net : null, margin: has ? marginOf({ gp: x.gross, costedNet: x.revenue }) : null }
    })
  }, [idx, je, p.to])

  // invoice-line facts: branch gross profit, below-cost and not-costed exceptions
  const facts = useMemo(() => profitLines(idx), [idx])
  const lines = useMemo(() => filterLines(facts, { from: p.from, to: p.to, branch }), [facts, p.from, p.to, branch])
  const byBranch = useMemo(() => groupBy(lines, l => l.branchId, l => l.branch), [lines])
  const byCategory = useMemo(() => groupBy(lines, l => l.category || NO.category), [lines])
  const lineTotal = useMemo(() => total(lines), [lines])
  // gross profit and margin: the one shared calculation (costed invoice lines), as Home and Profitability show them
  const prevLineTotal = useMemo(() => (cmp ? total(filterLines(facts, { from: cmp.from, to: cmp.to, branch })) : null), [facts, cmp?.from, cmp?.to, branch]) // eslint-disable-line react-hooks/exhaustive-deps
  const belowCost = lines.filter(l => l.kind === 'sale' && l.gp != null && l.gp < -0.005)
  const uncosted = lines.filter(l => l.cost == null)

  // balances on the end date
  const ar = useMemo(() => receivables(idx, asOf, branch), [idx, asOf, branch])
  const ap = useMemo(() => payablesFromBills(idx, asOf), [idx, asOf])
  const cash = useMemo(() => cashPosition(idx, je, asOf), [idx, je, asOf])
  const ages = useAgeBounds('ar')
  const arAge = useMemo(() => {
    const bands = arBucketsFor(ages.bounds), m = new Map<string, number>(bands.map(b => [b, 0]))
    for (const i of idx.data.invoices) {
      if (i.date > asOf || (branch !== 'all' && i.branchId !== branch)) continue
      const bal = invoiceBalance(i); if (bal <= 0.005) continue
      const b = arBucketBy(daysBetween(i.dueDate, asOf), ages.bounds); m.set(b, round2((m.get(b) ?? 0) + bal))
    }
    return bands.map(b => ({ name: b, value: m.get(b) ?? 0 }))
  }, [idx, asOf, branch, ages.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const stock = useMemo(() => {
    const st = stockAsOf(idx, asOf); const whs = whInScope(idx, branch, 'all')
    const since = addDays(asOf, -SLOW_DAYS); const moved = new Set<string>()
    for (const m of idx.sorted) { if (m.date > asOf) break; if (m.date >= since && m.qty < 0) moved.add(key(m.sku, m.wh)) }
    let value = 0, slow = 0, slowLines = 0
    for (const w of whs) for (const it of idx.data.items) {
      const q = st.get(key(it.sku, w.id)) ?? 0; if (q <= 0) continue
      // round 10 follow-up: each line rounds to the fils, as the stock valuation report does, so the totals agree to the fils
      const v = round2(q * avgCostAsOf(idx, it.sku, asOf)); value += v
      if (!moved.has(key(it.sku, w.id))) { slow += v; slowLines++ }
    }
    return { value: round2(value), slow: round2(slow), slowLines, low: lowStock(idx, new Set(whs.map(w => w.id))).length, held: whs.length > 0 }
  }, [idx, asOf, branch])
  const overduePOs = useMemo(() => idx.data.pos.filter(o => !o.cancelled && (o.status === 'Open' || o.status === 'Partially Received') && o.expected && o.expected < asOf && (branch === 'all' || idx.whs.get(o.wh)?.branchId === branch)), [idx, asOf, branch])

  // sales targets, only when they are set for these months
  const target = useMemo(() => {
    const months = monthsBetween(p.from, p.to)
    const tg = (idx.data.salesmanTargets ?? []).filter(x => months.includes(x.month))
    const sm = idx.data.salesmen ?? []
    const amount = round2(sm.reduce((s, x) => s + months.reduce((a, m) => a + (tg.find(y => y.salesmanId === x.id && y.month === m)?.amount ?? x.target ?? 0), 0), 0))
    if (amount <= 0) return null
    const ids = new Set(sm.map(x => x.id))
    const achieved = round2(lines.filter(l => ids.has(l.salesmanId)).reduce((s, l) => s + l.net, 0))
    // round 10: sales with no salesperson are not counted against a target; say how much, so achieved plus this matches net sales
    const untagged = round2(lines.filter(l => !ids.has(l.salesmanId)).reduce((s, l) => s + l.net, 0))
    return { amount, achieved, untagged }
  }, [idx, p.from, p.to, lines])

  const gm = marginOf({ gp: pl.gross, costedNet: pl.revenue })
  const prevGm = prev ? marginOf({ gp: prev.gross, costedNet: prev.revenue }) : null
  const lineGm = marginOf(lineTotal), prevLineGm = prevLineTotal && prevLineTotal.lines > 0 ? marginOf(prevLineTotal) : null
  const hasLines = lineTotal.lines > 0, prevHasLines = !!prevLineTotal && prevLineTotal.lines > 0
  const opProfit = round2(pl.gross - pl.op), prevOp = prev ? round2(prev.gross - prev.op) : null
  const P = (v: number) => (posted ? v : null)
  const Q = (v: number | undefined | null) => (prevPosted && v != null ? v : undefined)
  const steps = [{ name: t('Net sales'), value: pl.revenue, total: true }, { name: t('Cost of goods sold'), value: -pl.cost }, { name: t('Gross profit (ledger)'), value: pl.gross, total: true },
    { name: t('Operating expenses'), value: -pl.op }, { name: t('Operating profit'), value: opProfit, total: true }, ...(SERVER || pl.otherTotal ? [{ name: t('Other income'), value: pl.otherTotal }] : []), { name: t('Net profit'), value: pl.net, total: true }]

  // the summary table: every figure on the page with its basis, for the table view and export
  const rows: Row[] = [
    { _id: 'rev', section: 'Period', name: 'Net sales', amount: P(pl.revenue), prev: Q(prev?.revenue) },
    { _id: 'cogs', section: 'Period', name: 'Cost of goods sold', amount: P(pl.cost), prev: Q(prev?.cost) },
    { _id: 'gp', section: 'Period', name: 'Gross profit (ledger)', amount: P(pl.gross), prev: Q(prev?.gross) },
    { _id: 'gm', section: 'Period', name: 'Gross margin (ledger)', amount: posted ? gm : null, prev: Q(prevGm), isPct: true },
    { _id: 'gp-lines', section: 'Period', name: GP_LABEL, amount: hasLines ? lineTotal.gp : null, prev: prevHasLines ? prevLineTotal!.gp : undefined },
    { _id: 'gm-lines', section: 'Period', name: 'Gross margin on costed sales', amount: hasLines ? lineGm : null, prev: prevHasLines ? prevLineGm : undefined, isPct: true },
    { _id: 'uncosted', section: 'Period', name: 'Sales not costed yet', amount: lineTotal.uncostedNet },
    { _id: 'opex', section: 'Period', name: 'Operating expenses', amount: P(pl.op), prev: Q(prev?.op) },
    { _id: 'op', section: 'Period', name: 'Operating profit', amount: P(opProfit), prev: Q(prevOp) },
    ...(SERVER || pl.otherTotal ? [{ _id: 'oth', section: 'Period', name: 'Other income', amount: P(pl.otherTotal), prev: Q(prev?.otherTotal) }] : []),
    { _id: 'net', section: 'Period', name: 'Net profit', amount: P(pl.net), prev: Q(prev?.net) },
    { _id: 'ar', section: `Balance on ${fmtDate(asOf)}`, name: 'Receivables', amount: ar.total },
    { _id: 'ar-od', section: `Balance on ${fmtDate(asOf)}`, name: 'Receivables overdue', amount: ar.overdue },
    { _id: 'ap', section: `Balance on ${fmtDate(asOf)}`, name: 'Payables (all branches)', amount: ap.total },
    { _id: 'ap-soon', section: `Balance on ${fmtDate(asOf)}`, name: 'Payables due in 14 days', amount: ap.dueSoon },
    { _id: 'cash', section: `Balance on ${fmtDate(asOf)}`, name: 'Cash and bank', amount: cash },
    { _id: 'inv', section: `Balance on ${fmtDate(asOf)}`, name: 'Inventory value', amount: stock.held ? stock.value : null },
    { _id: 'slow', section: `Balance on ${fmtDate(asOf)}`, name: `Slow-moving stock (no issue in ${SLOW_DAYS} days)`, amount: stock.held ? stock.slow : null },
  ]
  const cols: Col[] = useMemo(() => [
    { key: 'section', label: 'Basis', render: r => r.section === 'Period' ? t('Period') : tf('Balance on {date}', { date: fmtDate(asOf) }) }, { key: 'name', label: 'Figure', noProfile: true, render: r => r._id === 'slow' ? tf('Slow-moving stock (no issue in {n} days)', { n: SLOW_DAYS }) : t(String(r.name)) },
    { key: 'amount', label: 'This period / balance', type: 'aed', value: r => r.amount ?? -1e15, render: r => r.amount == null ? t('Not available') : r.isPct ? pct(r.amount) : money(r.amount) },
    ...(cmp ? [
      { key: 'prev', label: 'Comparison', type: 'aed' as const, value: (r: Row) => r.prev ?? -1e15, render: (r: Row) => r.section !== 'Period' ? '—' : r.prev == null ? t('Not available') : r.isPct ? pct(r.prev) : money(r.prev) },
      { key: 'chg', label: 'Change', type: 'num' as const, noSort: true, render: (r: Row) => { if (r.section !== 'Period' || r.amount == null || r.prev == null) return '—'; if (r.isPct) return pp(pointsChange(r.amount, r.prev)); const c = changeOf(r.amount, r.prev); return `${money(r.amount - r.prev)} (${c == null ? t('n/a') : `${c >= 0 ? '+' : '−'}${Math.abs(c * 100).toFixed(1)}%`})` } },
    ] : []),
  ], [cmp, asOf]) // eslint-disable-line react-hooks/exhaustive-deps

  const branchName = branch === 'all' ? t('All branches') : idx.branches.get(branch)?.name ?? branch
  const read = (): ShareReport => ({
    title: 'Executive MIS', company: idx.data.company.legalName,
    subtitle: [`${fmtRange(p.from, p.to)}`, branchName, cmp ? `Compared with ${fmtRange(cmp.from, cmp.to)}` : '', `Balances as of ${fmtDate(asOf)}`, `Values in ${currencyCode()}; period figures exclude VAT, balances include it`].filter(Boolean).join(' · '),
    tables: [
      { caption: 'Summary', header: ['Basis', 'Figure', 'This period / balance', ...(cmp ? ['Comparison'] : [])], rows: rows.map(r => ({ cells: [String(r.section), String(r.name), r.amount == null ? 'Not available' : r.isPct ? pct(r.amount) : String(r.amount), ...(cmp ? [r.section !== 'Period' || r.prev == null ? '' : r.isPct ? pct(r.prev) : String(r.prev)] : [])] })) },
      { caption: 'Receivables by age', header: ['Age', 'Outstanding'], rows: arAge.map(b => ({ cells: [b.name, String(b.value)] })) },
      { caption: 'Gross profit by branch (invoice lines)', header: ['Branch', 'Net sales', 'Gross profit', 'Gross margin'], rows: byBranch.map(b => ({ cells: [b.label, String(round2(b.net)), String(round2(b.gp)), pct(marginOf(b))] })) },
      { caption: 'Definitions', header: ['Term', 'Meaning'], rows: DEFS.map(([k, v]) => ({ cells: [k, v] })) },
    ],
  })
  const exportBtn = useMisExport({ read, allow: can('reports', 'export'), onBar, testid: 'exec-export' })

  if (!canFin) return <EmptyState art="lock" title="No access">The Executive MIS reads the general ledger, cash and payables, so it needs view access to Finance. The Profitability & Margins reports are open to sales roles.</EmptyState>

  const obs: Obs[] = []
  if (prev && prevPosted && posted) {
    const c = changeOf(pl.revenue, prev.revenue)
    if (c != null && Math.abs(c) >= 0.005) obs.push({ id: 'rev', tone: c > 0 ? 'good' : 'warn', text: <>{t('Net sales are')} {c > 0 ? t('up') : t('down')} <b>{pct(Math.abs(c))}</b> ({money(prev.revenue)} → {money(pl.revenue)}).</> })
    const d = pointsChange(gm, prevGm)
    if (d != null && Math.abs(d) >= 0.1) obs.push({ id: 'gm', tone: d < 0 ? 'warn' : 'good', text: <>{t('Gross margin moved')} <b>{pp(d)}</b>, {t('from')} {pct(prevGm)} {t('to')} {pct(gm)}.</>, go: () => openMisView('bridge', { p: { ...p } }), goLabel: 'Open profit bridge' })
    const e = changeOf(pl.op, prev.op)
    if (e != null && Math.abs(e) >= 0.05 && c != null && e > c) obs.push({ id: 'op', tone: 'warn', text: <>{t('Operating expenses grew faster than sales')}: {pct(e)} {t('against')} {pct(c)}.</>, go: () => openMisView('expenses'), goLabel: 'Open expense breakdown' })
  }
  if (ar.total > 0) obs.push({ id: 'ar', tone: ar.overdue / ar.total > 0.3 ? 'warn' : 'info', text: <>{pct(ar.overdue / ar.total)} {t('of receivables are overdue')} ({money(ar.overdue)}).</>, go: () => navigate({ module: 'reports', page: 'receivables-aging' }), goLabel: 'Open receivables ageing' })
  if (byBranch.length > 1) { const best = [...byBranch].filter(b => marginOf(b) != null).sort((a, b) => (marginOf(b) ?? 0) - (marginOf(a) ?? 0)); if (best.length > 1) obs.push({ id: 'br', tone: 'info', text: <><b>{best[0].label}</b> {t('has the highest gross margin')} ({pct(marginOf(best[0]))}); <b>{best.at(-1)!.label}</b> {t('the lowest')} ({pct(marginOf(best.at(-1)!))}).</>, go: () => openMisView('branch', { p: { ...p } }), goLabel: 'Open branch profitability' }) }

  const exceptions = [
    { id: 'below', n: belowCost.length, label: 'Invoice lines sold below cost', value: -belowCost.reduce((s, l) => s + (l.gp ?? 0), 0), go: () => openMisView('below-cost', { p: { ...p } }) },
    { id: 'uncosted', n: uncosted.length, label: 'Invoice lines not costed yet (goods not issued)', value: uncosted.reduce((s, l) => s + l.net, 0), go: () => openMisView('line', { p: { ...p } }) },
    { id: 'ar90', n: idx.data.invoices.filter(i => i.date <= asOf && (branch === 'all' || i.branchId === branch) && invoiceBalance(i) > 0.005 && daysBetween(i.dueDate, asOf) > 90).length, label: 'Customer invoices over 90 days overdue', value: arAge.at(-1)?.value ?? 0, go: () => navigate({ module: 'reports', page: 'receivables-aging' }) },
    { id: 'ap', n: ap.overdue > 0 ? 1 : 0, label: 'Supplier bills past due', value: ap.overdue, go: () => navigate({ module: 'finance', page: 'bills' }), noCount: true },
    { id: 'po', n: overduePOs.length, label: 'Purchase orders past their expected date', value: null, go: () => navigate({ module: 'procurement', page: 'orders' }) },
    { id: 'low', n: stock.low, label: 'Items below reorder level', value: null, go: () => navigate({ module: 'inventory', page: 'stock' }) },
  ].filter(x => x.n > 0)

  return (
    <MisPage className="mis-exec" testid="executive-mis">
      <ReportHead eyebrow="Executive MIS" title="Company performance" tone="teal"
        crumbs={<><button onClick={() => navigate({ module: 'reports', page: 'report-hub' })}>{t('Reports')}</button><span aria-hidden>›</span><span>{t('Executive MIS')}</span></>}
        what={<>{t('Sales, margin, profit and expenses for the period from the general ledger, beside receivables, payables, cash and stock on the end date.')}</>} scope={<ScopeBadge />}
        actions={<>{exportBtn}
          <button className="mis-btn primary" onClick={() => navigate({ module: 'reports', page: 'profitability' })} data-testid="exec-open-profit">{t('Profitability & Margins')} <ArrowRight size={15} aria-hidden /></button></>} />
      <PrintBrand className="mis-print-brand">{idx.data.company.legalName} · TRN {idx.data.company.trn}<br />{t('Printed')} {fmtDate(today())}</PrintBrand>
      <PeriodBar onClear={() => setPrefs(o => ({ ...o, branch: allBranch, warehouse: 'all' }))} narrowed={branch !== allBranch} p={p} set={x => setP(o => ({ ...o, ...x }))} today={today()} asOf={asOf}>
        {/* Branch: set once, in the Branch picker at the top of the page (UX review 11 Dec, problem 9); the chip below names it */}
      </PeriodBar>
      <ActiveFilters chips={[{ k: 'p', label: `${fmtRange(p.from, p.to)}`, fixed: true }, { k: 'branch', label: `${t('Branch')}: ${branchName}`, fixed: branch === allBranch }, ...(cmp ? [{ k: 'c', label: `${t('Compared with')} ${fmtRange(cmp.from, cmp.to)}`, fixed: true }] : [])]}
        onRemove={() => setPrefs(o => ({ ...o, branch: allBranch, warehouse: 'all' }))} />
      {!posted && <Notice tone="warn" testid="exec-no-postings" short="Nothing posted">{t('Nothing is posted in the ledger for this period and branch, so period figures show as not available rather than zero.')}</Notice>}
      {cmp && posted && !prevPosted && <Notice testid="exec-no-compare">{t('The comparison period has no postings, so no comparison is shown.')}</Notice>}

      <h2 className="mis-section">{t('Performance in the period')}</h2>
      {/* round 8: net sales is the one filled headline tile; the other figures are the quiet outlined tiles */}
      <div className="mis-metrics" data-testid="exec-period">
        <Metric label="Net sales, before VAT" value={P(pl.revenue)} prev={Q(prev?.revenue)} tone="blue" icon={<ShoppingCart size={15} />} tip="Sales accounts in the ledger, after discounts and returns, excluding VAT." missing="No postings in the period." testid="exec-net-sales" rich />
        <Metric label="Cost of goods sold" value={P(pl.cost)} prev={Q(prev?.cost)} fav="down" tone="violet" missing="No postings in the period." testid="exec-cogs" />
        <Metric label={GP_LABEL} value={hasLines ? lineTotal.gp : null} prev={prevHasLines ? prevLineTotal!.gp : undefined} tone="teal" icon={<TrendingUp size={15} />} missing="No invoiced sales in the period."
          tip="Net sales of invoice lines with a posted cost, less that cost. The same figure as Home and Profitability & Margins."
          note={hasLines && lineTotal.uncostedNet > 0.005 ? <span data-testid="exec-gp-reconcile">{money(lineTotal.uncostedNet)} {t('of sales has no cost yet and is left out')}. {t('The ledger figure further down')} ({money(pl.gross)}) {t('counts those sales in full.')}</span> : undefined} testid="exec-gp" />
        <Metric label="Gross margin" kind="pct" value={hasLines ? lineGm : null} prev={prevHasLines ? prevLineGm : undefined} tone="teal" tip="Gross profit ÷ net sales of costed invoice lines." missing={hasLines ? 'No costed sales, so a margin cannot be worked out.' : 'No invoiced sales in the period.'} testid="exec-gm" />
        <Metric label="Operating expenses" value={P(pl.op)} prev={Q(prev?.op)} fav="down" tone="amber" missing="No postings in the period." testid="exec-opex" />
        <Metric label="Operating profit" value={P(opProfit)} prev={Q(prevOp)} tone="navy" missing="No postings in the period." testid="exec-op" />
        <Metric label="Net profit" value={P(pl.net)} prev={Q(prev?.net)} tone="navy" missing="No postings in the period." note={pl.revenue ? <span data-testid="exec-net-margin">{t('Net margin')} {marginText(pl.net / pl.revenue)}</span> : undefined} testid="exec-net" />
        {target && <Metric label="Sales target achieved" kind="pct" value={target.achieved / target.amount} tone="blue" tip="Net sales of salespeople with a target ÷ their targets for these months." note={<>{money(target.achieved)} {t('of')} {money(target.amount)}{Math.abs(target.untagged) >= 0.005 && <span className="mis-target-untagged" data-testid="exec-target-untagged"> · {tf('{amount} with no salesperson', { amount: money(target.untagged) })}</span>}</>} onClick={() => openMisView('targets', { p: { ...p } })} testid="exec-target" />}
      </div>
      {posted && hasLines && <GpWhyDiffer ledger={pl} costed={lineTotal} testid="exec-gp-why" />}

      <h2 className="mis-section">{t('Position on')} {fmtDate(asOf)}</h2>
      <div className="mis-metrics" data-testid="exec-balances">
        <Metric label="Receivables" basis="asof" value={ar.total} fav="none" tone="blue" icon={<HandCoins size={15} />} note={<><b>{money(ar.overdue)}</b> {t('overdue')} · {money(ar.over60)} {t('over 60 days')}</>} onClick={() => navigate({ module: 'reports', page: 'receivables-aging' })} testid="exec-ar" />
        <Metric label="Payables" basis="asof" value={ap.total} fav="none" tone="violet" icon={<Receipt size={15} />} note={<>{money(ap.dueSoon)} {t('due in 14 days')} · {money(ap.overdue)} {t('overdue')}{branch !== 'all' ? ` · ${t('all branches')}` : ''}</>} onClick={() => navigate({ module: 'finance', page: 'bills' })} testid="exec-ap" />
        <Metric label="Cash and bank" basis="asof" value={cash} fav="none" tone="teal" icon={<Wallet size={15} />} tip="Ledger balance of bank and cash accounts." testid="exec-cash" />
        <Metric label="Inventory value" basis="asof" value={stock.held ? stock.value : null} fav="none" tone="amber" icon={<Boxes size={15} />} missing="No warehouse in this branch." note={stock.held && stock.value > 0 ? <>{money(stock.slow)} {t('slow-moving')} ({pct(stock.slow / stock.value)})</> : undefined} onClick={() => navigate({ module: 'reports', page: 'stock-aging' })} testid="exec-stock" />
      </div>

      <div className="mis-grid">
        <ChartPanel wide title="Monthly trend" question="Net sales, gross profit and net profit from the ledger; months with no postings are left blank." testid="exec-trend"
          legend={[{ color: MEASURE.net, label: 'Net sales' }, { color: MEASURE.gp, label: 'Gross profit (ledger)' }, { color: MEASURE.cost, label: 'Net profit' }, { color: MEASURE.prior, label: 'Gross margin %', dashed: true }]}
          table={{ head: ['Month', 'Net sales', 'Gross profit (ledger)', 'Net profit', 'Gross margin (ledger)'], rows: trend.map(m => [m.name, m.revenue == null ? t('Not available') : money(m.revenue), m.gp == null ? '—' : money(m.gp), m.net == null ? '—' : money(m.net), m.revenue == null ? '—' : pct(m.margin)]), numeric: [false, true, true, true, true] }}>
          {trend.filter(m => m.revenue != null).length < 2
            ? <TrendWaiting first={trend.find(m => m.revenue != null)} />
            : <TrendChart data={trend} series={[{ key: 'revenue', label: 'Net sales', color: MEASURE.net }, { key: 'gp', label: 'Gross profit (ledger)', color: MEASURE.gp }, { key: 'net', label: 'Net profit', color: MEASURE.cost }, { key: 'margin', label: 'Gross margin %', color: MEASURE.prior, dashed: true, fmt: 'pct', right: true }]} />}
        </ChartPanel>
        <ChartPanel title="From sales to net profit" question="Where the period's sales went." testid="exec-waterfall"
          table={{ head: ['Step', 'Amount'], rows: steps.map(s => [s.name, money(s.value)]), numeric: [false, true] }}>
          {posted ? <Waterfall steps={steps} /> : <p className="mis-empty-line">{t('No postings in the period.')}</p>}
        </ChartPanel>
        <ChartPanel title="Receivables by age" question={`${t('Unpaid customer invoices on')} ${fmtDate(asOf)}, ${t('by days past due')}.`} testid="exec-ar-age" tools={<div className="age-pick"><AgeBucketPicker key={ages.key} value={ages.key} onChange={ages.set} testid="exec-age-buckets" /></div>}
          table={{ head: ['Age', 'Outstanding'], rows: arAge.map(b => [bandName(b.name), money(b.value)]), numeric: [false, true] }}>
          <BucketBars data={arAge.map(b => ({ name: bandName(b.name), short: t(shortBand(b.name)), value: b.value }))} />
        </ChartPanel>
        <ChartPanel wide title="Gross profit by branch" question="From invoice lines with posted cost; click a branch to open branch profitability." testid="exec-branches"
          table={{ head: ['Branch', 'Net sales', 'Gross profit', 'Gross margin'], rows: byBranch.map(b => [b.label, money(b.net), money(b.gp), pct(marginOf(b))]), numeric: [false, true, true, true] }}>
          <SortedBars data={byBranch.map(b => ({ name: b.label, id: b.key, value: round2(b.gp) }))} label="Gross profit" onPick={d => { if (d.id) setPrefs(o => ({ ...o, branch: d.id!, warehouse: 'all' })); openMisView('branch', { p: { ...p } }) }} />
        </ChartPanel>
        {pieSlices(byBranch.map(b => ({ name: b.label, value: b.net }))).slices.length >= 2 && <ChartPanel title="Sales mix by branch" question="Each branch's share of net sales in the period; click a branch to open branch profitability." testid="exec-mix-branch"
          table={{ head: ['Branch', 'Net sales', 'Share'], rows: byBranch.map(b => [b.label, money(b.net), pct(shareOf(b.net, lineTotal.net))]), numeric: [false, true, true] }}>
          <RxPie data={byBranch.map(b => ({ name: b.label, value: round2(b.net) }))} fmt={moneyShort} fmtFull={money} label={t('Sales mix by branch')} centre="Net sales" first={MEASURE.net} testid="exec-mix-branch-pie"
            onPick={name => { const b = byBranch.find(x => x.label === name); if (b) { setPrefs(o => ({ ...o, branch: b.key, warehouse: 'all' })); openMisView('branch', { p: { ...p } }) } }} />
        </ChartPanel>}
        {pieSlices(byCategory.map(c => ({ name: c.label, value: c.gp }))).slices.length >= 2 && <ChartPanel title="Gross profit mix by category" question="Which item categories earn the period's gross profit; click one to open category gross profit." testid="exec-mix-category"
          table={{ head: ['Category', 'Gross profit', 'Share'], rows: byCategory.map(c => [c.label, money(c.gp), pct(shareOf(c.gp, lineTotal.gp))]), numeric: [false, true, true] }}>
          <RxPie data={byCategory.map(c => ({ name: c.label, value: round2(c.gp) }))} fmt={moneyShort} fmtFull={money} label={t('Gross profit mix by category')} centre="Gross profit" first={MEASURE.gp} testid="exec-mix-category-pie"
            onPick={() => openMisView('category', { p: { ...p } })} />
        </ChartPanel>}
      </div>
      {lineTotal.uncostedLines > 0 && <Notice short="Not all costed">{lineTotal.uncostedLines} {t('invoice lines worth')} {money(lineTotal.uncostedNet)} {t('are not costed yet, so gross profit, gross margin and the branch margins leave them out. The ledger counts them in full, which is why gross profit (ledger) is higher.')}</Notice>}

      <section className="mis-panel mis-exceptions" data-testid="exec-exceptions">
        <div className="mis-panel-head"><div><h2><AlertTriangle size={16} aria-hidden /> {t('Needs attention')}</h2><p className="mis-question">{t('Counted on the end date, or in the period for invoice lines.')}</p></div></div>
        {exceptions.length ? <ul className="mis-exc-list">{exceptions.map(x => (
          <li key={x.id}><button type="button" onClick={x.go} data-testid={`exec-exc-${x.id}`}>
            {!('noCount' in x) && <span className="n">{x.n}</span>}<span className="l">{t(x.label)}</span>{x.value != null && <span className="v">{money(x.value)}</span>}<ArrowRight size={14} aria-hidden /></button></li>))}</ul>
          : <p className="mis-empty-line">{t('Nothing needs attention for this period and branch.')}</p>}
      </section>

      <Observations items={obs} />
      <section className="mis-table" data-testid="exec-table">
        <div className="mis-table-head"><h2><Banknote size={16} aria-hidden /> {t('All figures')}</h2></div>
        <DataTable cols={cols} rows={rows} caption="Executive MIS" />
      </section>
      <Definitions items={DEFS} />
    </MisPage>
  )
}
export default ExecutiveMis
