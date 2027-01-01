import { FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { WrapSelect } from '../components/MasterSelect'
import { useDraftTab } from '../drawers/PostingDraft'
import { DateSlicer } from '../components/DateSlicer'
import { t as tx, tf, tStatus, tAttr, tfParts } from '../lib/i18n'
import { useMemo, useState } from 'react'
import { useOnReportBar } from '../lib/exportActions'
import { usePageExport } from '../lib/exportActions'
import { Plus, Lock, Unlock, CheckCircle2, AlertTriangle, Building2, Target, TrendingDown, Receipt, Wallet, CalendarCheck } from 'lucide-react'
import { useApp } from '../lib/store'
import { ServerPeriodClosePage } from './ServerClosing'
import { depreciateOnServer, budgetsOnServer } from '../lib/server'
import { journalFor } from '../lib/accounting'
import { fiscalYear } from '../lib/tax'
import { NONE, type CcView, pnlByCostCentre, budgetVsActual, setBudget, costCentres, closeChecklist, lockBooks, reopenBooks, postDepreciation, accumulated, bookValue, monthlyDep, depreciationLeft, claimTotal, cashFlow } from '../lib/control'
import { DataTable, type Row } from '../components/DataTable'
import { Amounts, FoldAll, SectionHead, Sheet, useFolds, useStmtSplit } from '../components/StatementSheet'
import { periodCols } from '../lib/statementColumns'
import { useFinancialStatements, useShareDates } from '../components/statementTabs'
import { Btn, PageHeader, Section, StatusBadge, EmptyState, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { DemoScope } from './Finance'
import { addDays, downloadText, fmtAED, fmtAEDShort, fmtDate, today, cx } from '../lib/util'
import { useStartTab } from '../lib/startTab'

const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
const lastMonth = () => addDays(`${today().slice(0, 7)}-01`, -1).slice(0, 7)

/* ---------------- P&L by cost centre ---------------- */
export function CostCentresPage() {
  const onBar = useOnReportBar()
  const { idx, navigate, server } = useApp()
  const t = today()
  const fy = fiscalYear(idx.data, t)
  const sd = useFinancialStatements()?.dates
  const [from, setFrom] = useState(sd?.from ?? fy.from)
  const [to, setTo] = useState(sd?.to ?? t)
  useShareDates({ from, to })
  const entries = useMemo(() => journalFor(idx), [idx])
  // 29 Dec: a branch is not a cost centre. Every line has its branch; departments, projects and other cost centres are views of the same amounts
  const [view, setView] = useState<CcView>('branch')
  const r = useMemo(() => pnlByCostCentre(idx, entries, from, to, view), [idx, entries, from, to, view])
  const best = r.ccs.filter(c => c.id !== NONE && r.profit[c.id] > 0).sort((a, b) => r.profit[b.id] - r.profit[a.id])[0]
  // three cards: the branches in their order, else the ones with the most booked on them
  const top = view === 'branch' ? r.ccs : [...r.ccs].sort((a, b) => r.income[b.id] + r.expense[b.id] - r.income[a.id] - r.expense[a.id])
  const rows: Row[] = [
    ...r.lines.filter(l => l.type === 'Income').map(l => ({ _id: l.code, acc: `${l.code} · ${l.name}`, ...l.by, total: l.total })),
    { _id: 'inc', acc: <b>{tx('Total income')}</b>, ...r.income, total: Object.values(r.income).reduce((s, x) => s + x, 0) },
    ...r.lines.filter(l => l.type === 'Expense').map(l => ({ _id: l.code, acc: `${l.code} · ${l.name}`, ...l.by, total: l.total })),
    { _id: 'exp', acc: <b>{tx('Total expenses')}</b>, ...r.expense, total: Object.values(r.expense).reduce((s, x) => s + x, 0) },
    { _id: 'net', acc: <b>{tx('Net profit')}</b>, ...r.profit, total: Object.values(r.profit).reduce((s, x) => s + x, 0) },
  ]
  const csv = () => downloadText(`pnl-by-${view === 'centre' ? 'cost-centre' : view}-${from}-${to}.csv`, ['Account,' + r.ccs.map(c => c.name).join(',') + ',Total',
    ...r.lines.map(l => `"${l.code} ${l.name}",${r.ccs.map(c => l.by[c.id].toFixed(2)).join(',')},${l.total.toFixed(2)}`),
    `Net profit,${r.ccs.map(c => r.profit[c.id].toFixed(2)).join(',')},${Object.values(r.profit).reduce((s, x) => s + x, 0).toFixed(2)}`].join('\n'), 'text/csv')
  const exportBtn = usePageExport({ own: { csv }, allow: true, onBar, testid: 'cc-export' })
  return (
    <div>
      <PageHeader title="Profit & Loss by Cost Centre" subtitle={<span className="muted">{tx('The same profit by branch, department, project or cost centre. The columns always add up to the total; what has none is under No department, No project or No cost centre.')}</span>}
        actions={exportBtn ?? undefined} />
      <ReportFilters testid="cc-bar" clear={{ to: [fy.from, t], go: () => { setFrom(fy.from); setTo(t); setView('branch') } }}><div className="toolbar slim">
        <label className="tf"><span>{tx('From')}</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} data-testid="cc-from" /></label>
        <label className="tf"><span>{tx('To')}</span><input type="date" value={to} onChange={e => setTo(e.target.value)} data-testid="cc-to" /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} /><FiltersBtn />
        {server && <div className="seg cc-views" role="tablist" aria-label={tAttr('Show by')}>{([['branch', 'Branch'], ['department', 'Department'], ['project', 'Project'], ['centre', 'All cost centres']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)} data-testid={`cc-view-${k}`}>{tx(l)}</button>)}</div>}
      </div></ReportFilters>
      <div className="kpis kpis-4">
        {top.slice(0, 3).map(c => <Kpi key={c.id} testid={`cc-${c.id}`} label={c.id === NONE ? tx(c.name) : c.name} value={fmtAEDShort(r.profit[c.id])} sub={tf('Income {a} · costs {b}', { a: fmtAEDShort(r.income[c.id]), b: fmtAEDShort(r.expense[c.id]) })} tone={r.profit[c.id] >= 0 ? 'green' : 'red'} icon={<Building2 size={18} />} />)}
        <Kpi testid="cc-best" label={tx('Most profitable')} value={best ? fmtAEDShort(r.profit[best.id]) : '—'} sub={best?.name ?? tx('No profit in this period')} tone="navy" icon={<Target size={18} />} onClick={() => navigate({ module: 'finance', page: 'budgets' })} />
      </div>
      <div className="card table-card" data-testid="cc-table"><DataTable tools rows={rows}
        cols={[{ key: 'acc', label: 'Account', render: x => x.acc }, ...r.ccs.map(c => ({ key: c.id, label: c.id === NONE ? tx(c.name) : c.name, type: 'aed' as const })), { key: 'total', label: 'Total', type: 'aed' as const }]} /></div>
      <DemoScope>{tx(server ? 'Every entry keeps its branch. Pay, claims and commission go to the employee\'s department; project invoices and goods issued to a project go to that project.' : 'Every ledger line keeps its branch; a journal can name a cost centre, and payroll is split by where each employee works.')}</DemoScope>
    </div>
  )
}

/* ---------------- budgets ---------------- */
export function BudgetsPage() {
  const { idx, act, busy, can, server, serverAct } = useApp()
  const t = today()
  const year = t.slice(0, 4)
  const [cc, setCc] = useState('all')
  const [edit, setEdit] = useState<Record<string, string>>({})
  const entries = useMemo(() => journalFor(idx), [idx])
  const ccs = costCentres(idx.data), projects = new Set((idx.data.lists?.values ?? []).filter(v => v.list === 'cost_centre' && v.madeFor === 'project').map(v => v.code)) // there can be many projects: a list, not a tab each
  const rows = useMemo(() => budgetVsActual(idx, entries, year, cc, t), [idx, entries, year, cc, t])
  const exp = rows.filter(r => r.type === 'Expense' && r.budget > 0)
  const tBudget = exp.reduce((s, r) => s + r.toDate, 0), tAct = exp.reduce((s, r) => s + r.actual, 0)
  const over = exp.filter(r => r.over)
  const income = rows.find(r => r.type === 'Income')
  const save = () => server
    // on the server (full test, 9 Dec): the changed figures are saved there in one go
    ? void serverAct(() => budgetsOnServer(year, cc, Object.entries(edit).map(([account, v]) => ({ account, amount: String(Number(v) || 0) }))), 'Budgets saved.').then(r => { if (r) setEdit({}) })
    : act(d => { for (const [code, v] of Object.entries(edit)) setBudget(d, { year, account: code, cc, amount: Number(v) || 0 }) ; setEdit({}) }, 'Budgets saved.')
  const dirty = Object.keys(edit).length > 0
  return (
    <div>
      <PageHeader title={`Budget vs Actual ${year}`} subtitle={<span className="muted">{tx('Yearly budgets per account, spread evenly across the year and compared with what was actually spent to date.')}</span>}
        actions={can('finance', 'post') && dirty ? <Btn variant="primary" disabled={busy} onClick={save} data-testid="budget-save">Save budgets</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi testid="bud-todate" label="Expense budget to date" value={fmtAEDShort(tBudget)} sub={`of ${fmtAEDShort(exp.reduce((s, r) => s + r.budget, 0))} for the year`} icon={<Target size={18} />} />
        <Kpi testid="bud-actual" label="Actual on budgeted accounts" value={fmtAEDShort(tAct)} sub={tBudget ? `${Math.round(tAct / tBudget * 100)}% of budget to date` : ''} tone={tAct > tBudget ? 'red' : 'green'} icon={<TrendingDown size={18} />} />
        <Kpi testid="bud-over" label="Accounts over budget" value={String(over.length)} sub={over.slice(0, 2).map(o => o.name).join(', ') || 'None'} tone={over.length ? 'red' : 'green'} icon={<AlertTriangle size={18} />} />
        <Kpi label="Sales against target" value={income ? `${Math.round(income.actual / (income.toDate || 1) * 100)}%` : '—'} sub={income ? `${fmtAEDShort(income.actual)} of ${fmtAEDShort(income.toDate)} to date` : 'No sales target'} tone="navy" icon={<CheckCircle2 size={18} />} />
      </div>
      <div className="toolbar slim">
        <div className="seg" role="tablist">{[{ id: 'all', name: 'Whole company' }, ...ccs.filter(c => !projects.has(c.id))].map(c => <button key={c.id} role="tab" aria-selected={cc === c.id} className={cc === c.id ? 'on' : ''} onClick={() => { setCc(c.id); setEdit({}) }} data-testid={`bud-cc-${c.id}`}>{c.name}</button>)}</div>
        {projects.size > 0 && <Field label="Project"><WrapSelect value={projects.has(cc) ? cc : ''} onChange={e => { setCc(e.target.value || 'all'); setEdit({}) }} data-testid="bud-project"><option value="">{tx('Choose…')}</option>{ccs.filter(c => projects.has(c.id)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</WrapSelect></Field>}
      </div>
      <div className="card table-card"><DataTable tools rows={rows.filter(r => r.budget > 0 || !['5000', '5100'].includes(r.code)).map(r => ({ _id: r.code, ...r, acc: `${r.code} · ${r.name}`, status: r.budget === 0 ? 'No budget' : r.over ? 'Over budget' : r.type === 'Income' ? (r.actual >= r.toDate ? 'On track' : 'Behind') : 'On track' }))}
        empty={<EmptyState title="No budgets yet">Type a yearly amount against an account.</EmptyState>}
        cols={[{ key: 'acc', label: 'Account' },
          { key: 'budget', label: 'Yearly budget', type: 'aed', total: true, render: r => can('finance', 'post') ? <input type="number" min={0} step={100} className="amt" aria-label={`Budget for ${r.name}`} data-testid={`bud-${r.code}`} value={edit[String(r._id)] ?? String(r.budget)} onChange={e => setEdit(s => ({ ...s, [String(r._id)]: e.target.value }))} /> : fmtAED(Number(r.budget)) },
          { key: 'toDate', label: 'Budget to date', type: 'aed', total: true }, { key: 'actual', label: 'Actual', type: 'aed', total: true },
          { key: 'variance', label: 'Variance', type: 'aed', render: r => <span className={Number(r.variance) < 0 ? 'neg' : 'pos'}>{fmtAED(Number(r.variance))}</span> },
          { key: 'used', label: 'Used', render: r => r.used == null ? '' : <span className="bar-cell"><span className={cx('bar-fill', r.over && 'bar-red')} style={{ width: `${Math.min(100, Number(r.used) * 100)}%` }} /> {Math.round(Number(r.used) * 100)}%</span> },
          { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
      <DemoScope>A figure is set per account and cost centre for the fiscal year. An expense more than 5% above its share of the year to date is flagged.</DemoScope>
    </div>
  )
}

/* ---------------- period close ---------------- */
export function PeriodClosePage() {
  const { server } = useApp()
  return server ? <ServerPeriodClosePage /> : <DemoPeriodClosePage />
}

function DemoPeriodClosePage() {
  const { idx, act, user, busy, navigate, can } = useApp()
  const lock = idx.data.company.lockDate
  const [through, setThrough] = useState(monthEnd(lastMonth()))
  const [reason, setReason] = useState('')
  const checks = closeChecklist(idx, through)
  const hard = checks.filter(c => !c.ok && !c.soft)
  const history = idx.data.audit.filter(a => a.action === 'Period closed' || a.action === 'Period reopened').slice(0, 8)
  return (
    <div>
      <PageHeader title="Period Close" subtitle={<span className="muted">{tx('Work through the checklist, then lock the books so nothing can be posted on or before that day.')}</span>} />
      <div className="kpis kpis-4">
        <Kpi testid="close-lock" label="Books closed through" value={lock ? fmtDate(lock) : 'Open'} sub={lock ? 'Nothing can be dated on or before this' : 'No period is locked'} tone={lock ? 'navy' : 'amber'} icon={<Lock size={18} />} />
        <Kpi label="Checks passed" value={`${checks.filter(c => c.ok).length} of ${checks.length}`} sub={hard.length ? `${hard.length} must be fixed first` : 'Ready to close'} tone={hard.length ? 'amber' : 'green'} icon={<CalendarCheck size={18} />} />
      </div>
      <div className="two-col">
        <Section title={`Checklist to ${fmtDate(through)}`}>
          <Field label="Close the books through"><input type="date" value={through} onChange={e => setThrough(e.target.value)} data-testid="close-through" /></Field>
          <ul className="checklist" data-testid="close-checks">
            {checks.map(c => <li key={c.id} className={cx('check-row', c.ok ? 'ok' : c.soft ? 'soft' : 'bad')} data-testid={`close-${c.id}`}>
              {c.ok ? <CheckCircle2 size={16} className="ok-text" aria-hidden /> : <AlertTriangle size={16} className={c.soft ? 'warn-text' : 'neg'} aria-hidden />}
              <span><b>{c.label}</b><br /><span className="muted small">{c.detail}{!c.ok && c.soft ? ' · can be left for next month' : ''}</span></span>
              {!c.ok && <button className="link small" onClick={() => navigate({ module: c.go[0], page: c.go[1] })}>{tx('Open')}</button>}
            </li>)}
          </ul>
          <Btn perm={['finance', 'post']} variant="primary" icon={<Lock size={16} />} disabled={busy || hard.length > 0} title={hard.length ? 'Fix the red items first' : undefined}
            onClick={() => act(d => lockBooks(d, through, user.id), `Books closed through ${fmtDate(through)}.`)} data-testid="close-lock-btn">{tf('Close the books through {through}', { through: fmtDate(through) })}</Btn>
        </Section>
        <Section title="Reopen">
          <p className="muted small">{tx('Reopening lets people post into a closed period again, for example to correct a missed bill. The reason is kept in the audit log.')}</p>
          <Field label="Reason"><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('Supplier bill for October arrived late')} data-testid="close-reason" /></Field>
          <Btn perm={['finance', 'post']} icon={<Unlock size={16} />} disabled={busy || !lock || !can('finance', 'post')} onClick={() => act(d => reopenBooks(d, lock ? monthEnd(addDays(`${lock.slice(0, 7)}-01`, -1).slice(0, 7)) : undefined, user.id, reason), 'Reopened one month.')} data-testid="close-reopen">Reopen the last month</Btn>
          <h4 className="mt">{tx('History')}</h4>
          {history.length === 0 ? <p className="muted small">{tx('No closes yet.')}</p> : history.map(h => <div key={h.id} className="wh-row small"><span>{h.action} · {h.detail}</span><span className="muted">{fmtDate(h.at.slice(0, 10))}</span></div>)}
        </Section>
      </div>
      <DemoScope>Closing locks the books up to a date, with a period closing checklist in front of it. Filing a VAT return also locks its quarter.</DemoScope>
    </div>
  )
}

/* ---------------- fixed assets ---------------- */
const ASSET_TABS = ['Active', 'Disposed', 'All'] as const
export function AssetsPage() {
  const { idx, act, user, busy, openDrawer, server, serverAct } = useApp()
  const [month, setMonth] = useState(lastMonth())
  const assets = idx.data.assets ?? []
  // opens on Active, or on the first tab with assets when none is active (UAT review 11 Dec); a picked tab is kept
  const [show, setShow] = useStartTab<'Active' | 'Disposed' | 'All'>('Active', ASSET_TABS, tb => assets.filter(a => tb === 'All' || (tb === 'Active' ? !a.disposed : a.disposed)).length)
  const live = assets.filter(a => !a.disposed)
  const due = live.filter(a => a.purchaseDate.slice(0, 7) < month && !a.depreciated.some(x => x.month === month) && depreciationLeft(a) > 0)
  const posted = live.some(a => a.depreciated.some(x => x.month === month))
  // an asset is charged from the month after it is bought: say so when that is why the month has nothing to post
  const tooNew = !posted && !due.length && live.some(a => a.purchaseDate.slice(0, 7) >= month)
  const rows: Row[] = assets.filter(a => show === 'All' || (show === 'Active' ? !a.disposed : a.disposed)).map(a => ({ _id: a.id, no: a.no, name: a.name, category: a.category, branch: idx.data.branches.find(b => b.id === a.branchId)?.name ?? a.branchId,
    bought: a.purchaseDate, cost: a.cost, monthly: monthlyDep(a), acc: accumulated(a), nbv: a.disposed ? 0 : bookValue(a), status: a.disposed ? 'Disposed' : depreciationLeft(a) <= 0 ? 'Fully depreciated' : 'Active' }))
  return (
    <div>
      <PageHeader title="Fixed Assets" subtitle={<span className="muted">{tx('Equipment, furniture and vehicles, depreciated straight-line each month until they reach their salvage value.')}</span>}
        actions={<Btn perm={['finance', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'asset-new' })} data-testid="asset-new">Add asset</Btn>} />
      <div className="kpis kpis-4">
        <Kpi testid="asset-cost" label="Cost" value={fmtAEDShort(live.reduce((s, a) => s + a.cost, 0))} sub={`${live.length} assets in use`} icon={<Building2 size={18} />} />
        <Kpi testid="asset-nbv" label="Book value" value={fmtAEDShort(live.reduce((s, a) => s + bookValue(a), 0))} sub={`${fmtAEDShort(live.reduce((s, a) => s + accumulated(a), 0))} depreciated so far`} tone="blue" icon={<TrendingDown size={18} />} />
        <Kpi label="Monthly depreciation" value={fmtAEDShort(live.filter(a => depreciationLeft(a) > 0).reduce((s, a) => s + monthlyDep(a), 0))} sub="Charged to 6950" tone="navy" icon={<CalendarCheck size={18} />} />
        <Kpi testid="asset-due" label={`Due for ${month}`} value={String(due.length)} sub={due.length ? fmtAEDShort(due.reduce((s, a) => s + Math.min(monthlyDep(a), depreciationLeft(a)), 0)) : posted ? 'Posted' : 'Nothing due'} tone={due.length ? 'amber' : 'green'} icon={<AlertTriangle size={18} />} />
      </div>
      <div className="toolbar slim">
        <div className="seg" role="tablist">{ASSET_TABS.map(o => <button key={o} role="tab" aria-selected={show === o} className={show === o ? 'on' : ''} onClick={() => setShow(o)}>{tStatus(o)}</button>)}</div>
        <Field label="Month"><input type="month" value={month} onChange={e => setMonth(e.target.value)} data-testid="dep-month" /></Field>
        {/* shown only when there is something to post for a month that has ended (full test, 9 Dec) */}
        {due.length > 0 && !(server && monthEnd(month) > today()) && <Btn perm={['finance', 'post']} disabled={busy} onClick={() => server
          ? void serverAct(() => depreciateOnServer(month), `Depreciation for ${month} posted on ${fmtDate(monthEnd(month))}.`)
          : act(d => postDepreciation(d, month, user.id), `Depreciation for ${month} posted on ${fmtDate(monthEnd(month))}.`)} data-testid="dep-run">{tf('Post depreciation for {month}', { month })}</Btn>}
        {due.length === 0 && <span className="muted small" data-testid="dep-none">{tfParts('Nothing to depreciate for {month}.{tooNew}', { month, tooNew: tooNew && <> {tx('Depreciation starts the month after an asset is bought.')}</> })}</span>}
        {server && due.length > 0 && monthEnd(month) > today() && <span className="muted small" data-testid="dep-not-ended">{tf('{month} can be posted once the month has ended.', { month })}</span>}
      </div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'asset', id: String(r._id) })} empty={<EmptyState title="No assets">Add an asset with the button above.</EmptyState>}
        cols={[{ key: 'no', label: 'Asset' }, { key: 'name', label: 'Name' }, { key: 'category', label: 'Category' }, { key: 'branch', label: 'Cost centre' }, { key: 'bought', label: 'Bought', type: 'date' },
          { key: 'cost', label: 'Cost', type: 'aed', total: true }, { key: 'monthly', label: 'Per month', type: 'aed' }, { key: 'acc', label: 'Depreciated', type: 'aed', total: true }, { key: 'nbv', label: 'Book value', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
      <DemoScope>Straight-line monthly depreciation by cost centre, and disposal that books the gain or loss against book value.</DemoScope>
    </div>
  )
}

/* ---------------- expense claims ---------------- */
const CLAIM_TABS = ['Open', 'Submitted', 'Approved', 'Paid', 'Rejected', 'All']
export function ClaimsPage() {
  const { idx, openDrawer } = useApp()
  // 22 Dec: claims saved as drafts, under a Draft tab
  const drafts = useDraftTab(['expense_claim'])
  const claims = idx.data.claims ?? []
  const inTab = (tb: string, st: string) => tb === 'All' || (tb === 'Open' ? st === 'Submitted' || st === 'Approved' : st === tb)
  // opens on Open, or on the first tab with records when Open is empty (UAT review 11 Dec); a picked tab is kept
  const [status, setStatus] = useStartTab('Open', CLAIM_TABS, tb => claims.filter(c => inTab(tb, c.status)).length)
  const emp = (id: string) => idx.data.employees.find(e => e.id === id)?.name ?? claims.find(c => c.empId === id)?.empName ?? id
  const rows: Row[] = claims.filter(c => status === 'All' || (status === 'Open' ? c.status === 'Submitted' || c.status === 'Approved' : c.status === status))
    .map(c => ({ _id: c.id, no: c.no, emp: emp(c.empId), date: c.date, what: c.lines.map(l => l.description).join('; '), vat: c.lines.reduce((s, l) => s + l.vat, 0), total: claimTotal(c), status: c.status })).sort((a, b) => String(b.date).localeCompare(String(a.date)))
  const sum = (s: string) => claims.filter(c => c.status === s).reduce((t, c) => t + claimTotal(c), 0)
  return (
    <div>
      <PageHeader title="Expense Claims" subtitle={<span className="muted">{tx('Staff spend their own money on taxis, parking or small purchases, claim it back, and Finance approves and reimburses.')}</span>}
        actions={<Btn perm={['hr', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'claim-new' })} data-testid="claim-new">New claim</Btn>} />
      <div className="kpis kpis-4">
        <Kpi testid="claim-waiting" label="Waiting for approval" value={fmtAEDShort(sum('Submitted'))} sub={`${claims.filter(c => c.status === 'Submitted').length} claims`} tone="amber" icon={<Receipt size={18} />} onClick={() => { drafts.off(); setStatus('Submitted') }} />
        <Kpi testid="claim-owed" label="Approved, to reimburse" value={fmtAEDShort(sum('Approved'))} sub="Owed to staff (2310)" tone="blue" icon={<Wallet size={18} />} onClick={() => { drafts.off(); setStatus('Approved') }} />
        <Kpi label="Reimbursed" value={fmtAEDShort(sum('Paid'))} sub={`${claims.filter(c => c.status === 'Paid').length} claims`} tone="green" icon={<CheckCircle2 size={18} />} onClick={() => { drafts.off(); setStatus('Paid') }} />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{CLAIM_TABS.map(o => <button key={o} role="tab" aria-selected={status === o && !drafts.on} className={status === o && !drafts.on ? 'on' : ''} onClick={() => { drafts.off(); setStatus(o) }}>{tx(o === 'Open' ? 'Not yet paid' : o)}</button>)}{drafts.tab}</div></div>
      {drafts.on ? drafts.table : <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'claim', id: String(r._id) })} empty={<EmptyState title="No claims here">Add one with the button above.</EmptyState>}
        cols={[{ key: 'no', label: 'Claim' }, { key: 'emp', label: 'Employee' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'what', label: 'Expenses' }, { key: 'vat', label: 'VAT', type: 'aed' }, { key: 'total', label: 'Total', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>}
      <DemoScope>Approval books the cost to the employee's branch and recovers VAT on tax invoices; payment clears what is owed to the employee.</DemoScope>
    </div>
  )
}

/* ---------------- cash flow ---------------- */
export function CashFlowPage() {
  const { idx } = useApp()
  const t = today()
  const sd = useFinancialStatements()?.dates
  const [from, setFrom] = useState(sd?.from ?? fiscalYear(idx.data, t).from)
  const [to, setTo] = useState(sd?.to ?? t)
  useShareDates({ from, to })
  const entries = useMemo(() => journalFor(idx), [idx])
  const cf = useMemo(() => cashFlow(idx, entries, from, to), [idx, entries, from, to])
  // 1 Jan: the same cash flow per month, quarter or year, side by side
  const [split, box] = useStmtSplit(true), folds = useFolds()
  const cols = useMemo(() => { const banks = new Set(idx.data.accounts.filter(a => a.bank).map(a => a.code)); return periodCols(idx, entries, split, from, to, c => banks.has(c)) }, [idx, entries, split, from, to])
  const all = useMemo(() => [...cols.map(c => cashFlow(idx, entries, c.from, c.to)), cf], [idx, entries, cols, cf])
  const each = (f: (x: typeof cf) => number) => all.map(f)
  const sec = (s: 'Operating' | 'Investing' | 'Financing', title: string) => {
    const names = [...new Set([...cf.rows, ...all.flatMap(x => x.rows)].filter(r => r.section === s).map(r => r.label))], on = !folds.closed.has(title), total = each(x => x.sections[s])
    return <>
      <SectionHead title={tx(title)} id={title} folds={folds} total={total} />
      {on && names.map(n => { const v = each(x => x.rows.find(r => r.section === s && r.label === n)?.amount ?? 0); return <tr key={n}><td>{n}</td>{cols.length ? <Amounts v={v} /> : <td className={cx('num', v[0]! < 0 && 'neg')}>{fmtAED(v[0]!)}</td>}</tr> })}
      {on && !names.length && <tr><td className="muted" colSpan={all.length + 1}>{tx('Nothing in this period')}</td></tr>}
      {on && <tr className="st-total"><td>{tf('Net cash from {kind} activities', { kind: tx(s.toLowerCase()) })}</td><Amounts v={total} /></tr>}
    </>
  }
  return (
    <div>
      <PageHeader title="Cash Flow" subtitle={<span className="muted">{tx('Where the money in bank and cash came from and went, grouped into operating, investing and financing.')}</span>} />
      <div className="kpis kpis-4">
        <Kpi testid="cf-opening" label="Cash at the start" value={fmtAEDShort(cf.opening)} sub={fmtDate(from)} icon={<Wallet size={18} />} />
        <Kpi testid="cf-operating" label="From operations" value={fmtAEDShort(cf.sections.Operating)} sub="Customers, suppliers, staff, taxes" tone={cf.sections.Operating >= 0 ? 'green' : 'red'} icon={<TrendingDown size={18} />} />
        <Kpi label="Investing and financing" value={fmtAEDShort(cf.sections.Investing + cf.sections.Financing)} sub="Assets, capital, drawings" tone="navy" icon={<Building2 size={18} />} />
        <Kpi testid="cf-closing" label="Cash at the end" value={fmtAEDShort(cf.closing)} sub={`${cf.net >= 0 ? 'Up' : 'Down'} ${fmtAEDShort(Math.abs(cf.net))} · ${fmtDate(to)}`} tone={cf.net >= 0 ? 'green' : 'amber'} icon={<Wallet size={18} />} />
      </div>
      <ReportFilters testid="cf-bar" clear={{ to: [fiscalYear(idx.data, t).from, t], go: () => { setFrom(fiscalYear(idx.data, t).from); setTo(t) } }}><div className="toolbar slim">
        <label className="tf"><span>{tx('From')}</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className="tf"><span>{tx('To')}</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />{box}<FiltersBtn />
      </div></ReportFilters>
      <div className="card statement-card"><div className="st-tools"><FoldAll folds={folds} ids={() => ['Operating activities', 'Investing activities', 'Financing activities']} /></div><Sheet testid="cf-table" name={tx('Cash Flow')} cols={cols}>
        <tr className="st-total"><td>{cols.length ? tx('Cash and bank at the start') : tf('Cash and bank at {from}', { from: fmtDate(from) })}</td><Amounts v={each(x => x.opening)} /></tr>
        {sec('Operating', 'Operating activities')}
        {sec('Investing', 'Investing activities')}
        {sec('Financing', 'Financing activities')}
        <tr className="st-total"><td>{tx('Net change in cash')}</td><Amounts v={each(x => x.net)} /></tr>
        <tr className="st-total st-strong"><td>{cols.length ? tx('Cash and bank at the end') : tf('Cash and bank at {to}', { to: fmtDate(to) })}</td><Amounts v={each(x => x.closing)} /></tr>
      </Sheet></div>
      <DemoScope>A direct-method cash flow built from every bank and cash movement, grouped by the account on the other side. Transfers between your own bank accounts are left out.</DemoScope>
    </div>
  )
}
