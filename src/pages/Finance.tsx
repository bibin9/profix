import { isOwnAccount, lookAlikes } from '../lib/ownAccounts'
import { BranchFilter, FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { heldOnAccount } from '../lib/deposits'
import { ls, ss } from '../lib/tenants'
import { DateSlicer } from '../components/DateSlicer'
import { useOnReportBar } from '../lib/exportActions'
import { useFinancialStatements, useShareDates } from '../components/statementTabs'
import { usePageExport } from '../lib/exportActions'
import { t as tr, tAccount, tCount, tf, tMemo, tStatus, tAttr, plainAttr } from '../lib/i18n'
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
// four charts (12 Dec): the balance-over-time chart loads with the chart library only when Bank & Cash opens
const BankBalanceChart = lazy(() => import('../reports/charts/BankBalanceChart'))
import { BankMatch } from './AiTools'
import { fundedAccount, overdrawnAccounts, receiptAdvance, recState } from '../lib/moneyfigures'
import { takeFocus } from '../components/AiBadge'
import { Plus, CheckCircle2, AlertTriangle, Landmark, Wallet, Scale } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { replaceScreen } from '../lib/backTrail'
import { useDraftTab } from '../drawers/PostingDraft'
import { SERVER, productWording, bankClearOnServer, bankStatementOnServer } from '../lib/server'
import { journalFor, entriesForBranch, isOtherIncome, trialBalance, profitAndLoss, balanceSheet, ledgerFor, billBalance, billStatus, billSourceLabel, billPoIds, bankLines, payablesFromBills, toggleCleared, setStatement, type JournalEntry } from '../lib/accounting'
import { useGridControls } from '../components/GridControls'
import { useJustCreated } from '../components/justCreated'
import { DataTable, toCsv, type Col, type Row, type Sort } from '../components/DataTable'
import { Btn, PageHeader, Section, StatusBadge, EmptyState, ChartLoading } from '../components/ui'
import { DensityToggle } from '../components/TableBits'
import { RefreshButton } from '../components/ListTools'
import { useListColumns } from '../components/ColumnChooser'
import { FullViewButton } from '../components/FullView'
import { Kpi, Spark } from '../components/Kpi'
import { NOT_MEANINGFUL, marginMeaningful } from '../reports/mis/fmt'
import { addDays, downloadText, fmtAED, fmtAEDShort, fmtDate, fmtNum, round2, today, cx, lastMonths, fmtRange } from '../lib/util'
import { fmtFx } from '../lib/currency'
import { ChevronRight, FolderPlus, FolderTree, List } from 'lucide-react'
import { Amounts, FoldAll, SectionHead, Sheet, useFolds, useStmtSplit, type Folds } from '../components/StatementSheet'
import { balanceCols, isTime, periodCols, type StmtCol } from '../lib/statementColumns'
import { PRIMARY_GROUPS, TYPES, DIRECT_ROOTS, isDirectExpense, groupOf, groupPath, groupTree, type GroupNode } from '../lib/coa'
const PRIMARY_COUNT = PRIMARY_GROUPS.length
import type { Account, Payment } from '../lib/types'
import { askedTab, BILLS_TAB_KEY, clearAskedTab, useStartTab } from '../lib/startTab'

/* ---------------- account groups (Tally style): one tree, totals rolled up ---------------- */
const drcr = (n: number) => `${fmtAED(Math.abs(n))} ${n >= 0 ? 'Dr' : 'Cr'}`
const codesIn = (n: GroupNode): string[] => [...n.accounts.map(x => x.account.code), ...n.groups.flatMap(codesIn)]
const groupIds = (nodes: GroupNode[]): string[] => nodes.flatMap(n => [n.group.id, ...groupIds(n.groups)])
/** Rows of a group tree: a group row with its rolled-up total, then its accounts and sub-groups, folded or open. */
function GroupRows({ nodes, mode, closed, toggle, onGroup, onAccount, onAddSub, onAddAcc, fresh, own, split }: { nodes: GroupNode[]; mode: 'amount' | 'drcr' | 'balance'; closed: Set<string>; toggle: (id: string) => void; onGroup?: (id: string) => void; onAccount: (a: Account) => void; onAddSub?: (id: string) => void; onAddAcc?: (id: string) => void
  /** Round 7: the group id or account code just created from the chart of accounts; its row flashes once. */
  fresh?: string | null
  /** 1 Jan: the amounts of these accounts in each column of a split statement, the total last */
  split?: (codes: string[]) => ReactNode
  /** 31 Dec: marks the accounts the company added itself (chart of accounts) */
  own?: (a: Account) => boolean }) {
  const cells = (n: number) => mode === 'drcr' ? <><td className="num">{n > 0 ? fmtAED(n) : ''}</td><td className="num">{n < 0 ? fmtAED(-n) : ''}</td></> : <td className="num">{mode === 'balance' ? drcr(n) : fmtAED(n)}</td>
  const walk = (n: GroupNode): React.ReactNode[] => {
    const open = !closed.has(n.group.id)
    const pad = { paddingInlineStart: 8 + n.depth * 20 }
    return [
      <tr key={n.group.id} className={cx('grp-row', n.depth === 0 && 'grp-root', fresh === n.group.id && 'row-new')} data-new={fresh === n.group.id || undefined} data-testid={`grp-${n.group.name}`}>
        <td style={pad}><button className="grp-toggle" onClick={() => toggle(n.group.id)} aria-expanded={open} aria-label={`${open ? 'Fold' : 'Open'} ${n.group.name}`}><ChevronRight size={14} className={cx('grp-chev', open && 'open')} /></button>
          {onGroup ? <button className="link grp-name" onClick={() => onGroup(n.group.id)}>{tAccount(n.group.name)}</button> : <b className="grp-name">{tAccount(n.group.name)}</b>}
          {onAddSub && <button className="grp-add" title={plainAttr(tf('New sub-group under {name}', { name: tAccount(n.group.name) }))} aria-label={plainAttr(tf('New sub-group under {name}', { name: tAccount(n.group.name) }))} onClick={() => onAddSub(n.group.id)} data-testid={`grp-add-${n.group.name}`}><FolderPlus size={13} /> {tr('Sub-group')}</button>}
          {onAddAcc && <button className="grp-add" title={plainAttr(tf('New account under {name}', { name: tAccount(n.group.name) }))} aria-label={plainAttr(tf('New account under {name}', { name: tAccount(n.group.name) }))} onClick={() => onAddAcc(n.group.id)} data-testid={`grp-acc-${n.group.name}`}><Plus size={13} /> {tr('Account')}</button>}</td>
        {split ? split(codesIn(n)) : cells(n.total)}
      </tr>,
      ...(open ? [
        ...n.accounts.map(x => <tr key={x.account.code} className={cx('clickable grp-acc', fresh === x.account.code && 'row-new')} data-new={fresh === x.account.code || undefined} onClick={() => onAccount(x.account)} data-testid={`acc-${x.account.code}`}><td style={{ paddingInlineStart: 30 + n.depth * 20 }}><span className="muted">{x.account.code}</span> {tAccount(x.account.name)}{own?.(x.account) && <span className="tag-own" data-testid={`own-${x.account.code}`}>{tr('Your own')}</span>}</td>{split ? split([x.account.code]) : cells(x.amount)}</tr>),
        ...n.groups.flatMap(walk),
      ] : []),
    ]
  }
  return <>{nodes.flatMap(walk)}</>
}
/** Ledgers / Groups switch shown on the statements. */
function ViewSwitch({ view, setView }: { view: 'ledgers' | 'groups'; setView: (v: 'ledgers' | 'groups') => void }) {
  return <div className="seg" role="tablist" data-rf="0" aria-label={tAttr('Show by')}>{([['ledgers', 'Ledgers'], ['groups', 'Groups']] as const).map(([v, l]) => <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)} data-testid={`view-${v}`}>{tr(l)}</button>)}</div>
}
/** One part of a statement: a section with its accounts (by ledger or by group) and its total, or a single line. */
type Part = { title: string; types: Account['type'][]; roots?: string[]; of: (a: Account) => boolean; total: number[]; totalLabel: string; strong?: boolean; /** lines of the statement that are not an account */ extra?: { code: string; name: string; v: number[] }[] } | { line: string; v: number[] }
/** A statement: sections of ledgers or group trees that fold, with subtotal and total lines between them. `at` gives the amounts
 *  of an account, one for each column. */
function Statement({ testid, name, view, parts, at, cols, ends, folds, show, tree = view === 'groups' }: { testid: string; name: string; view: 'ledgers' | 'groups'; parts: Part[]; at: (code: string) => number[]; cols: StmtCol[]; ends?: (c: StmtCol) => string; folds: Folds; show?: (n: number) => string; tree?: boolean }) {
  const { idx, navigate } = useApp()
  const open = (code: string) => { ss.set('qanat.glAccount', code); navigate({ module: 'finance', page: 'ledger' }) }
  const some = (v: number[]) => v.some(n => Math.abs(n) >= 0.005)
  const add = (codes: string[]) => codes.map(at).reduce((s, v) => s.map((n, i) => round2(n + v[i]!)), at(''))
  return <Sheet testid={testid} name={name} cols={cols} ends={ends} tree={tree}>{parts.map((s, i) => {
    if ('line' in s) return <tr key={i} className="st-total st-strong"><td>{tr(s.line)}</td><Amounts v={s.v} show={show} /></tr>
    const on = !s.title || !folds.closed.has(s.title), mine = idx.data.accounts.filter(a => s.types.includes(a.type) && s.of(a) && some(at(a.code)))
    return <Fragment key={i}>
      {s.title && <SectionHead title={tr(s.title)} id={s.title} folds={folds} total={s.total} show={show} />}
      {on && (view === 'groups'
        ? <GroupRows nodes={groupTree(idx.data, s.types, a => (s.of(a) ? at(a.code).at(-1)! : 0), { roots: s.roots, keep: a => mine.includes(a) })} mode="amount" closed={folds.closed} toggle={folds.toggle} onAccount={a => open(a.code)} split={codes => <Amounts v={add(codes)} show={show} />} />
        : mine.map(a => <tr key={a.code} className="clickable" onClick={() => open(a.code)}><td><span className="muted">{a.code}</span> {tAccount(a.name)}</td><Amounts v={at(a.code)} show={show} /></tr>))}
      {on && s.extra?.filter(x => some(x.v) || !cols.length).map(x => <tr key={x.code} className="clickable" onClick={() => open(x.code)}><td><span className="muted">{x.code}</span> {tAccount(x.name)}</td><Amounts v={x.v} show={show} /></tr>)}
      {on && <tr className={cx('st-total', s.strong && 'st-strong')}><td>{tr(s.totalLabel)}</td><Amounts v={s.total} show={show} /></tr>}
    </Fragment>
  })}</Sheet>
}
/** What Fold all folds: every group in the Groups view, every section in the Ledgers view. */
const foldIds = (idx: ReturnType<typeof useApp>['idx'], view: 'ledgers' | 'groups', titles: string[]) => view === 'groups' ? groupIds(groupTree(idx.data, TYPES, () => 0, { showEmpty: true, keep: () => true })) : titles
/** The amounts of an account in each column. */
const lookUp = (sheets: Map<string, number>[]) => (code: string) => sheets.map(m => m.get(code) ?? 0)
const mapOf = (rows: { code: string; amount: number }[]) => new Map(rows.map(r => [r.code, r.amount]))
/** Ledgers or Groups: one choice for the Trial Balance, P&L and Balance Sheet, remembered on this device. Until one is made,
 *  Profit & Loss opens by account group (1 Jan, the user). */
function useView(first: 'ledgers' | 'groups' = 'ledgers') {
  const [view, set] = useState<'ledgers' | 'groups'>(() => { try { return (ls.get('qanat.fsView') as 'groups') || first } catch { return first } })
  return [view, (v: 'ledgers' | 'groups') => { set(v); try { ls.set('qanat.fsView', v) } catch { /* ignore */ } }] as const
}


/** The demo's scope note. The server build posts real books, so the default note is left out there (a page's own note stays). */
export const DemoScope = ({ children }: { children?: React.ReactNode }) => (SERVER && children == null ? null :
  <p className="demo-note scope-note rep-about">{typeof children === 'string' ? tr(productWording(children)) : children ?? 'Demo scope: simplified double-entry books with 5% UAE VAT. Not a statutory accounting or tax filing configuration.'}</p>
)

export function openSource(openDrawer: (d: DrawerSpec) => void, s: JournalEntry['source']) {
  if (!s) return
  const map: Record<string, DrawerSpec> = { po: { kind: 'po', id: s.id }, transfer: { kind: 'transfer', id: s.id }, so: { kind: 'so', id: s.id }, srn: { kind: 'srn', id: s.id }, bill: { kind: 'bill', id: s.id },
    payment: { kind: 'payment', id: s.id }, pdc: { kind: 'pdc', id: s.id }, ste: { kind: 'ste', id: s.id }, payroll: { kind: 'payroll', id: s.id }, journal: { kind: 'journal', id: s.id }, opening: { kind: 'opening', id: s.id }, invoice: { kind: 'invoice', id: s.id }, wo: { kind: 'wo', id: s.id }, prn: { kind: 'prn', id: s.id }, claim: { kind: 'claim', id: s.id } }
  if (map[s.kind]) openDrawer(map[s.kind])
}

/* ---------------- period helpers ---------------- */
type Preset = 'month' | 'last-month' | 'qtd' | 'ytd' | '12m' | 'custom'
function presetRange(p: Preset, t: string): [string, string] {
  const [y, m] = t.split('-').map(Number)
  const ms = `${y}-${String(m).padStart(2, '0')}-01`
  if (p === 'month') return [ms, t]
  if (p === 'last-month') { const s = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); return [s, addDays(ms, -1)] }
  if (p === 'qtd') return [`${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`, t]
  if (p === 'ytd') return [`${y}-01-01`, t]
  return [addDays(t, -364), t]
}
function usePeriod(initial: Preset = 'ytd', share = false, /** what the page is about, in front of its dates (the ledger's account) */ lead?: ReactNode, /** more boxes beside the dates (the Columns of a statement) */ more?: ReactNode) {
  const t = today()
  // Financial Statements: a period picked on another statement tab carries over (share is only set by the statements)
  const fs = useFinancialStatements(), sd = share && fs?.dates.from && fs.dates.to ? fs.dates : undefined
  const sdPreset = sd ? (sd.preset && sd.preset !== 'custom' && presetRange(sd.preset as Preset, t).join() === `${sd.from},${sd.to}` ? sd.preset as Preset : 'custom') : undefined
  const [preset, setPreset] = useState<Preset>(sdPreset ?? initial)
  const [range, setRange] = useState<[string, string]>(() => sd ? [sd.from!, sd.to!] : presetRange(initial, t))
  useShareDates(share ? { preset, from: range[0], to: range[1] } : {})
  const choose = (p: Preset) => { setPreset(p); if (p !== 'custom') setRange(presetRange(p, t)) }
  const bar = (
    <ReportFilters testid="fin-bar" clear={{ to: presetRange(initial, t), go: () => choose(initial) }}><div className="toolbar slim period-bar" role="search" aria-label={tAttr('Period')}>
      {lead}
      <label className="tf"><span>{tr('From')}</span><input type="date" value={range[0]} onChange={e => { setPreset('custom'); setRange([e.target.value, range[1]]) }} /></label>
      <label className="tf"><span>{tr('To')}</span><input type="date" value={range[1]} onChange={e => { setPreset('custom'); setRange([range[0], e.target.value]) }} /></label>
      <DateSlicer from={range[0]} to={range[1]} onChange={(a, b) => { setPreset('custom'); setRange([a, b]) }} testid="fin-slicer" />{more}<FiltersBtn />
      <label className="tf"><span>{tr('Period')}</span><select value={preset} onChange={e => choose(e.target.value as Preset)} data-rf="0" data-dflt={initial} data-testid="fin-period">
        <option value="month">{tr('This month')}</option><option value="last-month">{tr('Last month')}</option><option value="qtd">{tr('Quarter to date')}</option><option value="ytd">{tr('Year to date')}</option><option value="12m">{tr('Last 12 months')}</option><option value="custom">{tr('Custom')}</option>
      </select></label>
      <BranchFilter />
    </div></ReportFilters>
  )
  return { from: range[0], to: range[1], bar }
}
const useEntries = () => { const { idx } = useApp(); return useMemo(() => journalFor(idx), [idx]) }
/** The statements follow the branch picked in the top bar (server books carry each line's branch). */
const useBranchEntries = () => {
  const { prefs } = useApp(); const entries = useEntries()
  return useMemo(() => entriesForBranch(entries, prefs.branch), [entries, prefs.branch])
}
const BranchNote = () => {
  const { prefs, idx } = useApp(); const entries = useEntries()
  const b = prefs.branch !== 'all' && entries.some(e => e.lines.some(l => l.br)) ? idx.data.branches.find(x => x.id === prefs.branch) : undefined
  return b ? <span data-testid="stmt-branch"> · {tr('Branch')}: {b.name}</span> : null
}

/* ---------------- statements ---------------- */
export function ProfitLoss() {
  const { idx } = useApp()
  const entries = useBranchEntries()
  const [split, box] = useStmtSplit()
  const { from, to, bar } = usePeriod('ytd', true, undefined, box)
  const p = useMemo(() => profitAndLoss(idx, entries, from, to, { otherIncome: SERVER }), [idx, entries, from, to])
  const [view, setView] = useView('groups'), folds = useFolds()
  const cols = useMemo(() => { const own = new Set(idx.data.accounts.filter(a => a.type === 'Income' || a.type === 'Expense').map(a => a.code)); return periodCols(idx, entries, split, from, to, c => own.has(c)) }, [idx, entries, split, from, to])
  const all = useMemo(() => [...cols.map(c => profitAndLoss(idx, c.entries, c.from, c.to, { otherIncome: SERVER })), p], [idx, cols, p])
  const at = lookUp(all.map(x => mapOf([...x.income, ...x.cogs, ...x.opex, ...x.other]))), each = (f: (x: typeof p) => number) => all.map(f)
  // on the server, income outside trading (exchange differences, other income) is shown below gross profit
  const outside = (a: Account) => SERVER && isOtherIncome(idx.data, a), direct = (a: Account) => isDirectExpense(idx.data, a)
  const expRoots = PRIMARY_GROUPS.filter(g => g.type === 'Expense' && !g.parentId && !DIRECT_ROOTS.includes(g.id)).map(g => g.id)
  const margin = p.revenue ? p.net / p.revenue : 0
  return (
    <div>
      <PageHeader title="Profit & Loss" subtitle={<span className="muted">{fmtRange(from, to)} · {tr('from posted documents and journals')}<BranchNote /></span>} />
      {bar}
      <div className="kpis kpis-4">
        <Kpi testid="pl-revenue" label="Revenue" value={fmtAEDShort(p.revenue)} sub="Sales net of VAT" icon={<Landmark size={18} />} onClick={() => {}} />
        <Kpi testid="pl-gross" label="Gross profit" value={fmtAEDShort(p.gross)} sub={`${p.revenue ? ((p.gross / p.revenue) * 100).toFixed(1) : 0}% gross margin`} tone="green" icon={<Scale size={18} />} onClick={() => {}} />
        <Kpi testid="pl-opex" label="Operating expenses" value={fmtAEDShort(p.op)} sub="Payroll, rent, freight and admin" tone="amber" icon={<Wallet size={18} />} onClick={() => {}} />
        <Kpi testid="pl-net" label="Net profit" value={fmtAEDShort(p.net)} sub={marginMeaningful(margin) ? `${(margin * 100).toFixed(1)}% net margin` : tr(NOT_MEANINGFUL)} tone={p.net >= 0 ? 'teal' : 'red'} icon={<CheckCircle2 size={18} />} onClick={() => {}} />
      </div>
      <Section title="Statement" className="statement-card" actions={<><FoldAll folds={folds} ids={() => foldIds(idx, view, ['Revenue', 'Cost of sales', 'Other income', 'Operating expenses'])} /><ViewSwitch view={view} setView={setView} /></>}>
        <Statement testid={view === 'groups' ? 'pnl-groups' : 'pnl'} name={tr('Profit & Loss')} view={view} at={at} cols={cols} folds={folds} parts={[
          { title: 'Revenue', types: ['Income'], of: a => !outside(a), total: each(x => x.revenue), totalLabel: 'Total revenue' },
          { title: 'Cost of sales', types: ['Expense'], roots: DIRECT_ROOTS, of: direct, total: each(x => x.cost), totalLabel: 'Total cost of sales' },
          { line: 'Gross profit', v: each(x => x.gross) },
          ...(all.some(x => x.other.length) ? [{ title: 'Other income', types: ['Income' as const], of: outside, total: each(x => x.otherTotal), totalLabel: 'Total other income' }] : []),
          { title: 'Operating expenses', types: ['Expense'], roots: expRoots, of: a => !direct(a), total: each(x => x.op), totalLabel: 'Total operating expenses' },
          { line: 'Net profit for the period', v: each(x => x.net) },
        ]} />
      </Section>
      <DemoScope />
    </div>
  )
}

export function BalanceSheetPage() {
  const { idx } = useApp()
  const entries = useBranchEntries()
  const fsAsOf = useFinancialStatements()?.dates.asOf
  const [asOf, setAsOf] = useState(fsAsOf ?? today())
  useShareDates({ asOf })
  const b = useMemo(() => balanceSheet(idx, entries, asOf), [idx, entries, asOf])
  const [view, setView] = useView(), folds = useFolds()
  const [split, box] = useStmtSplit(), ends = isTime(split) ? (c: StmtCol) => fmtDate(c.to) : undefined
  const cols = useMemo(() => balanceCols(idx, entries, split, asOf), [idx, entries, split, asOf])
  // the balances at the end of each period are not added up; the last of them is the day asked for
  const all = useMemo(() => { const each = cols.map(c => balanceSheet(idx, c.entries, c.to)); return cols.length && isTime(split) ? each : [...each, b] }, [idx, cols, split, b])
  const at = lookUp(all.map(x => mapOf([...x.assets, ...x.liabilities, ...x.equity]))), each = (f: (x: typeof b) => number) => all.map(f), sheet = { view, at, cols, ends, folds }
  return (
    <div>
      <PageHeader title="Balance Sheet" subtitle={<span className="muted">{tf('As of {date}', { date: fmtDate(asOf) })}<BranchNote /></span>} />
      <ReportFilters testid="bs-bar" clear={{ to: [today()], go: () => setAsOf(today()) }}><div className="toolbar slim"><label className="tf"><span>{tr('As of')}</span><input type="date" value={asOf} onChange={e => setAsOf(e.target.value || today())} /></label>
      <DateSlicer from={asOf} onChange={setAsOf} />
        <span className={cx('balance-chip', b.balanced ? 'ok' : 'bad')} data-testid="bs-check">{b.balanced ? <><CheckCircle2 size={15} /> {tr('Assets = Liabilities + Equity')}</> : <><AlertTriangle size={15} /> {tr('Out of balance')}</>}</span>{box}<FiltersBtn /><ViewSwitch view={view} setView={setView} /><BranchFilter /></div></ReportFilters>
      <div className="two-col">
        <Section title="Assets" actions={<FoldAll folds={folds} ids={() => foldIds(idx, view, ['Liabilities', 'Equity'])} />}><Statement testid={view === 'groups' ? 'bs-assets-groups' : 'bs-assets'} name={tr('Assets')} {...sheet} parts={[{ title: '', types: ['Asset'], of: () => true, total: each(x => x.ta), totalLabel: 'Total assets', strong: view === 'ledgers' }]} /></Section>
        <Section title="Liabilities and equity"><Statement testid={view === 'groups' ? 'bs-le-groups' : 'bs-le'} name={tr('Liabilities and equity')} {...sheet} parts={[
          { title: 'Liabilities', types: ['Liability'], of: () => true, total: each(x => x.tl), totalLabel: 'Total liabilities' },
          ...(view === 'groups' ? [
            { title: 'Equity', types: ['Equity' as const], of: () => true, total: each(x => round2(x.te - x.earnings)), totalLabel: 'Capital and reserves' },
            { line: 'Current period earnings', v: each(x => x.earnings) },
          ] : [{ title: 'Equity', types: ['Equity' as const], of: () => true, extra: [{ code: 'P&L', name: 'Current period earnings', v: each(x => x.earnings) }], total: each(x => x.te), totalLabel: 'Total equity' }]),
          { line: 'Total liabilities and equity', v: each(x => round2(x.tl + x.te)) },
        ]} /></Section>
      </div>
      <DemoScope />
    </div>
  )
}

/** The sections of a trial balance split into columns. */
const TB_PARTS: [Account['type'], string, string][] = [['Asset', 'Assets', 'Total assets'], ['Liability', 'Liabilities', 'Total liabilities'], ['Equity', 'Equity', 'Total equity'], ['Income', 'Income', 'Total income'], ['Expense', 'Expenses', 'Total expenses']]
export function TrialBalancePage() {
  const onBar = useOnReportBar()
  const { idx } = useApp()
  const entries = useBranchEntries()
  const fsAsOf = useFinancialStatements()?.dates.asOf
  const [asOf, setAsOf] = useState(fsAsOf ?? today())
  useShareDates({ asOf })
  const tb = trialBalance(idx, entries, asOf)
  const [view, setView] = useView()
  const folds = useFolds()
  const [split, box] = useStmtSplit(), ends = isTime(split) ? (c: StmtCol) => fmtDate(c.to) : undefined
  const side = useMemo(() => balanceCols(idx, entries, split, asOf), [idx, entries, split, asOf])
  // split into columns, each account has one net balance per column, debit or credit
  const all = useMemo(() => { const net = (e: typeof entries, to: string) => new Map(trialBalance(idx, e, to).rows.map(r => [r.code, round2(r.debit - r.credit)])); const each = side.map(c => net(c.entries, c.to)); return isTime(split) ? each : [...each, net(entries, asOf)] }, [idx, side, split, entries, asOf])
  const foldBar = <div className="st-tools"><FoldAll folds={folds} ids={() => foldIds(idx, view, TB_PARTS.map(x => x[1]))} /></div>
  const sumOf = (types: Account['type'][]) => all.map(m => round2(idx.data.accounts.reduce((s, a) => s + (types.includes(a.type) ? m.get(a.code) ?? 0 : 0), 0)))
  const net = new Map(tb.rows.map(r => [r.code, round2(r.debit - r.credit)]))
  const roots = groupTree(idx.data, TYPES, a => net.get(a.code) ?? 0)
  const rows: Row[] = tb.rows.map(r => ({ _id: r.code, ...r, debit: r.debit || null, credit: r.credit || null }))
  const cols: Col[] = [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Account', render: r => tAccount(String(r.name)) }, { key: 'type', label: 'Type', render: r => tr(String(r.type)) }, { key: 'debit', label: 'Debit', type: 'aed', total: true }, { key: 'credit', label: 'Credit', type: 'aed', total: true }]
  const { navigate } = useApp()
  const exportBtn = usePageExport({ own: { csv: () => downloadText(`trial-balance-${asOf}.csv`, toCsv(cols, rows)) }, allow: true, onBar, testid: 'tb-export' })
  return (
    <div>
      <PageHeader title="Trial Balance" subtitle={<span className="muted">{tf('Closing balance of every account as of {date}', { date: fmtDate(asOf) })}<BranchNote /></span>}
        actions={exportBtn} />
      <ReportFilters testid="tb-bar" clear={{ to: [today()], go: () => setAsOf(today()) }}><div className="toolbar slim"><label className="tf"><span>{tr('As of')}</span><input type="date" value={asOf} onChange={e => setAsOf(e.target.value || today())} /></label>
      <DateSlicer from={asOf} onChange={setAsOf} />
        <span className={cx('balance-chip', tb.balanced ? 'ok' : 'bad')} data-testid="tb-check">{tb.balanced ? <><CheckCircle2 size={15} /> {tf('Debits equal credits · {dr}', { dr: fmtAED(tb.dr) })}</> : <><AlertTriangle size={15} /> {tf('Difference {cr}', { cr: fmtAED(tb.dr - tb.cr) })}</>}</span>{box}<FiltersBtn /><ViewSwitch view={view} setView={setView} /><DensityToggle /><BranchFilter /></div></ReportFilters>
      {side.length > 0 ? <div className="card table-card">{foldBar}<Statement testid="tb-columns" name={tr('Trial Balance')} view={view} at={lookUp(all)} cols={side} ends={ends} folds={folds} show={n => `${fmtNum(Math.abs(n))} ${n >= 0 ? 'Dr' : 'Cr'}`} parts={[
        ...TB_PARTS.map(([x, title, totalLabel]) => ({ title, types: [x], of: () => true, total: sumOf([x]), totalLabel })),
        { line: 'Debits less credits', v: sumOf([...TYPES]) },
      ]} /></div> :
      view === 'groups' ? <div className="card table-card">{foldBar}<table className="dt statement grp-tree" data-testid="tb-groups">
        <thead><tr><th>{tr('Group / account')}</th><th className="num">{tr('Debit')}</th><th className="num">{tr('Credit')}</th></tr></thead>
        <tbody><GroupRows nodes={roots} mode="drcr" closed={folds.closed} toggle={folds.toggle} onAccount={a => { ss.set('qanat.glAccount', a.code); navigate({ module: 'finance', page: 'ledger' }) }} />
          {/* as in Tally, each group shows its net balance, so the totals are of the groups' balances */}
          <tr className="st-total st-strong"><td>{tr('Total')}</td><td className="num" data-testid="tb-groups-dr">{fmtAED(round2(roots.reduce((s, n) => s + Math.max(0, n.total), 0)))}</td><td className="num" data-testid="tb-groups-cr">{fmtAED(round2(roots.reduce((s, n) => s + Math.max(0, -n.total), 0)))}</td></tr></tbody>
      </table></div> :
      <div className="card table-card"><DataTable tools cols={cols} rows={rows} onRowClick={r => { ss.set('qanat.glAccount', r.code); navigate({ module: 'finance', page: 'ledger' }) }} /></div>}
      <DemoScope />
    </div>
  )
}

export function GeneralLedger() {
  const { idx, openDrawer } = useApp()
  const entries = useBranchEntries()
  const tagged = entries.some(e => e.lines.some(l => l.br))
  const brName = new Map(idx.data.branches.map(b => [b.id, b.name]))
  const [account, setAccount] = useState(() => ss.get('qanat.glAccount') || '1110')
  const { from, to, bar } = usePeriod('ytd', false, <label className="tf"><span>{tr('Account')}</span><select value={account} onChange={e => { setAccount(e.target.value); ss.set('qanat.glAccount', e.target.value) }} data-testid="gl-account">
    {idx.data.accounts.map(x => <option key={x.code} value={x.code}>{x.code} · {tAccount(x.name)}</option>)}</select></label>)
  const g = ledgerFor(entries, account, from, to)
  const a = idx.data.accounts.find(x => x.code === account)
  const rows: Row[] = g.lines.map(l => ({ _id: l.id, _src: l.source, date: l.date, doc: l.docNo, ref: l.ref, memo: tMemo(l.memo), branch: l.br ? brName.get(l.br) ?? l.br : '', cc: l.cc ?? '', debit: l.debit || null, credit: l.credit || null, balance: l.balance }))
  return (
    <div>
      <PageHeader title="General Ledger" subtitle={<span className="muted">{tr('Every posting to one account with a running balance (debit positive).')}</span>} />
      {bar}
      <div className="gl-summary"><span>{tr('Opening')} <b>{fmtAED(g.opening)}</b></span><span>{tr('Debits')} <b>{fmtAED(rows.reduce((s, r) => s + (r.debit ?? 0), 0))}</b></span><span>{tr('Credits')} <b>{fmtAED(rows.reduce((s, r) => s + (r.credit ?? 0), 0))}</b></span><span>{tr('Closing')} <b data-testid="gl-closing">{fmtAED(g.closing)}</b></span><span className="muted">{a?.type ? tr(a.type) : null}</span></div>
      <div className="card table-card"><DataTable tools cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Document' }, { key: 'ref', label: 'Reference' }, { key: 'memo', label: 'Description' },
        ...(tagged ? [{ key: 'branch', label: 'Branch' }, { key: 'cc', label: 'Cost centre' }] : []),
        { key: 'debit', label: 'Debit', type: 'aed', total: true }, { key: 'credit', label: 'Credit', type: 'aed', total: true }, { key: 'balance', label: 'Balance', type: 'aed' }] as Col[]} rows={rows}
        onRowClick={r => openSource(openDrawer, r._src)} empty="No postings to this account in the period." /></div>
    </div>
  )
}

export function JournalEntries() {
  const { idx, openDrawer } = useApp()
  // BR-104 stage 3: manual journals saved as drafts, under a Draft tab
  const jDrafts = useDraftTab(['journal'])
  const entries = useBranchEntries()
  const tagged = entries.some(e => e.lines.some(l => l.br))
  const brName = new Map(idx.data.branches.map(b => [b.id, b.name]))
  const { from, to, bar } = usePeriod('month')
  const [kind, setKind] = useState('All')
  const acc = new Map(idx.data.accounts.map(a => [a.code, a.name]))
  const kinds: Record<string, string[]> = { All: [], Sales: ['so', 'srn'], Purchases: ['po', 'bill'], Stock: ['transfer', 'opening'], Payments: ['payment'], Payroll: ['payroll'], Manual: ['journal'] }
  // a journal entered in a foreign currency: each amount in it too, under its value in the books
  const fxOf = (e: JournalEntry, l: JournalEntry['lines'][number], k: 'debit' | 'credit') => (e.currency && l.fx && l[k] ? fmtFx(l.fx, e.currency) : '')
  const inBoth = (k: 'debit' | 'credit') => (r: Row) => r[k] ? <span className="fx-both">{fmtAED(Number(r[k]))}{r[`${k}Fx`] ? <span className="muted small fx-amt" data-testid={`je-fx-${r.doc}`}>{String(r[`${k}Fx`])}</span> : null}</span> : ''
  const rows: Row[] = entries.filter(e => e.date >= from && e.date <= to && (kind === 'All' || kinds[kind].includes(e.source?.kind ?? '')))
    .flatMap(e => e.lines.map((l, i) => ({ _id: e.id + i, _src: e.source, date: e.date, doc: e.docNo, ref: e.ref, memo: i === 0 ? tMemo(e.memo) : '', account: `${l.account} ${tAccount(acc.get(l.account))}`, branch: l.br ? brName.get(l.br) ?? l.br : '', cc: l.cc ?? '', debit: l.debit || null, credit: l.credit || null, debitFx: fxOf(e, l, 'debit'), creditFx: fxOf(e, l, 'credit') })))
  return (
    <div>
      <PageHeader title="Journal Entries" subtitle={<span className="muted">{tr('Automatic postings from documents plus manual journals. Click a line to open its source.')}</span>}
        actions={<Btn perm={['finance', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'journal-new' })} data-testid="journal-new">New journal entry</Btn>} />
      {bar}
      <div className="toolbar slim"><div className="seg" role="tablist">{Object.keys(kinds).map(k => <button key={k} role="tab" aria-selected={kind === k && !jDrafts.on} className={kind === k && !jDrafts.on ? 'on' : ''} onClick={() => { jDrafts.off(); setKind(k) }}>{tStatus(k)}</button>)}{jDrafts.tab}</div>
        <span className="chips-count">{tCount(rows.length, 'line', 'lines')}</span><DensityToggle /></div>
      {jDrafts.on ? jDrafts.table : <div className="card table-card"><DataTable tools cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Document' }, { key: 'ref', label: 'Reference' }, { key: 'memo', label: 'Description' }, { key: 'account', label: 'Account' },
        ...(tagged ? [{ key: 'branch', label: 'Branch' }, { key: 'cc', label: 'Cost centre' }] : []),
        { key: 'debit', label: 'Debit', type: 'aed', total: true, render: inBoth('debit') }, { key: 'credit', label: 'Credit', type: 'aed', total: true, render: inBoth('credit') }] as Col[]} rows={rows} onRowClick={r => openSource(openDrawer, r._src)} /></div>}
      <DemoScope />
    </div>
  )
}

export function ChartOfAccounts() {
  const { idx, openDrawer, can, server } = useApp()
  const entries = useEntries()
  const tb = trialBalance(idx, entries, today())
  const bal = new Map(tb.rows.map(r => [r.code, r.debit - r.credit]))
  const [sort, setSort] = useState<Sort>(null)
  const d = idx.data
  const rows: Row[] = d.accounts.map(a => ({ _id: a.code, ...a, group: groupPath(d, groupOf(d, a).id).join(' › '), kind: a.bank ? 'Bank / cash' : a.system ? 'System' : '', added: isOwnAccount(a, server) ? 'Your own' : 'Standard', balance: bal.get(a.code) ?? 0 }))
  const [view, setView] = useState<'tree' | 'list'>('tree')
  const folds = useFolds()
  const own = (d.accountGroups ?? []).length
  // 31 Dec: the accounts the company added are counted too, marked in the chart, and named when two look like the same thing
  const mine = d.accounts.filter(a => isOwnAccount(a, server)), alike = lookAlikes(d.accounts, a => isOwnAccount(a, server))
  // round 7: a group or account just created here flashes in the tree and is scrolled into view
  const fresh = useJustCreated([...rows, ...(d.accountGroups ?? []).map(g => ({ _id: g.id }))])
  const treeRef = useRef<HTMLTableElement>(null)
  useEffect(() => {
    if (!fresh || view !== 'tree') return
    const h = requestAnimationFrame(() => treeRef.current?.querySelector('tr.row-new')?.scrollIntoView?.({ block: 'nearest' }))
    return () => cancelAnimationFrame(h)
  }, [fresh, view])
  return (
    <div>
      <PageHeader title="Chart of Accounts" subtitle={<span className="muted">{tf('{n} accounts, {mine} added by you, in {g} groups, {own} added by you. Totals of groups and sub-groups roll up from the accounts beneath.', { n: rows.length, mine: mine.length, g: PRIMARY_COUNT + own, own })}</span>}
        actions={<><Btn perm={['finance', 'create']} icon={<FolderPlus size={16} />} onClick={() => openDrawer({ kind: 'group' })} data-testid="grp-new">New group</Btn><Btn perm={['finance', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'account-new' })} data-testid="acc-new">New account</Btn></>} />
      <div className="toolbar slim"><div className="seg" role="tablist" aria-label={tAttr('Show as')}>
        <button role="tab" aria-selected={view === 'tree'} className={view === 'tree' ? 'on' : ''} onClick={() => setView('tree')} data-testid="coa-tree"><FolderTree size={14} /> {tr('Groups')}</button>
        <button role="tab" aria-selected={view === 'list'} className={view === 'list' ? 'on' : ''} onClick={() => setView('list')} data-testid="coa-list"><List size={14} /> {tr('List')}</button></div>
        <span className="chips-count">{tr('Click a group name to add sub-groups or move accounts into it. Click an account to move it to another group.')}</span></div>
      {alike.length > 0 && <div className="banner info" data-testid="coa-alike"><b>{tr('Accounts that may be the same')}</b><ul className="item-checks-list">{alike.slice(0, 6).map(([a, b]) => <li key={a.code + b.code}>{[a, b].map((x, i) => <Fragment key={x.code}>{i > 0 && ` ${tr('and')} `}<button type="button" className="link" onClick={() => openDrawer({ kind: 'account', code: x.code })}>{x.code} {tAccount(x.name)}</button></Fragment>)}</li>)}</ul></div>}
      {view === 'tree' ? (
        <div className="card table-card"><table ref={treeRef} className="dt statement grp-tree" data-testid="coa-groups">
          <thead><tr><th>{tr('Group / account')}</th><th className="num">{tr('Balance')}</th></tr></thead>
          <tbody>{TYPES.map(t => <GroupRows key={t} nodes={groupTree(d, [t], a => bal.get(a.code) ?? 0, { showEmpty: true, keep: () => true })} mode="balance" closed={folds.closed} toggle={folds.toggle} fresh={fresh} own={a => isOwnAccount(a, server)}
            onGroup={id => openDrawer({ kind: 'group', id })} onAccount={a => openDrawer({ kind: 'account', code: a.code })} onAddSub={can('finance', 'create') ? id => openDrawer({ kind: 'group', parentId: id }) : undefined} onAddAcc={can('finance', 'create') ? id => openDrawer({ kind: 'account-new', groupId: id }) : undefined} />)}</tbody>
        </table></div>
      ) : (
      <div className="card table-card"><DataTable tools sort={sort} onSort={setSort} groupBy="type" rows={rows} onRowClick={r => openDrawer({ kind: 'account', code: r.code })}
        cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Account name' }, { key: 'group', label: 'Group' }, { key: 'type', label: 'Type' }, { key: 'kind', label: 'Use' }, { key: 'added', label: 'Added by' }, { key: 'balance', label: 'Balance (Dr + / Cr −)', type: 'aed' }]} /></div>)}
    </div>
  )
}

/* ---------------- payables ---------------- */
/** The full-screen form by its address (#/finance/bills/new and the like): the buttons on the screens open it as a
 *  side panel (UAT 11 Dec, one screen per task); the address keeps the full-screen voucher reachable. */
function useNewByAddress(page: string, spec: DrawerSpec) {
  const { openDrawer } = useApp()
  useEffect(() => {
    const check = () => {
      if (!new RegExp(`^#/?finance/${page}/new/?$`).test(location.hash)) return
      replaceScreen(`#/finance/${page}`)
      openDrawer(spec)
    }
    // when the screen opens from the address, and when /new is typed while the list is already open
    check()
    window.addEventListener('hashchange', check)
    return () => window.removeEventListener('hashchange', check)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
const BILL_TABS = ['Open', 'Overdue', 'Paid', 'All']
export function Bills() {
  const { idx, openDrawer } = useApp()
  // BR-104 stage 3: bills saved as drafts, under a Draft tab
  const bDrafts = useDraftTab(['bill'])
  useNewByAddress('bills', { kind: 'bill-new', full: true })
  const t = today()
  const ap = payablesFromBills(idx, t)
  const inTab = (tb: string, b: (typeof idx.data.bills)[number]) => tb === 'All' || (tb === 'Open' ? billBalance(b) > 0 : tb === 'Overdue' ? billBalance(b) > 0 && b.dueDate < t : billBalance(b) <= 0)
  // opens on Open, or on the first tab with bills when nothing is open (UAT review 11 Dec)
  // 22 Dec: from a dashboard's overdue payables figure it opens on Overdue, the bills that figure counts
  const [asked, setAsked] = useState(() => askedTab(BILLS_TAB_KEY, BILL_TABS))
  useEffect(() => clearAskedTab(BILLS_TAB_KEY), [])
  const [startAt, setPicked] = useStartTab('Open', BILL_TABS, tb => idx.data.bills.filter(b => inTab(tb, b)).length)
  const tab = asked ?? startAt, setTab = (tb: string) => { setAsked(null); setPicked(tb) }
  const rows: Row[] = idx.data.bills.filter(b => inTab(tab, b))
    .map(b => ({ _id: b.id, no: b.no, supplierRef: b.supplierRef, date: b.date, dueDate: b.dueDate, supplier: idx.suppliers.get(b.supplierId)?.name, source: billSourceLabel(b, b.poId ? billPoIds(b).map(id => idx.data.pos.find(p => p.id === id)?.no).filter(Boolean).join(', ') || undefined : undefined), total: b.total, balance: billBalance(b),
      status: billStatus(b, t) })).reverse()
  // UAT 11 Dec: the reference, supplier and source may take two lines, so every column (Status included) fits at 1440 wide
  const billCols: Col[] = [{ key: 'no', label: 'Bill' }, { key: 'supplierRef', label: 'Supplier invoice', wrap: true }, { key: 'supplier', label: 'Supplier', wrap: true }, { key: 'source', label: 'Source', wrap: true }, { key: 'date', label: 'Bill date', type: 'date' }, { key: 'dueDate', label: 'Due', type: 'date' },
    { key: 'total', label: 'Total incl. VAT', type: 'aed', total: true }, { key: 'balance', label: 'Balance', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> }]
  const g = useGridControls(rows, billCols, { title: 'Purchase Bills', dateKey: 'date' })
  // 20 Dec: Columns, as on the other lists (shown and in which order, kept per person)
  const lc = useListColumns(g.id, billCols, rows)
  const billTrend = lastMonths(6).map(m => idx.data.bills.filter(b => b.date.startsWith(m)).reduce((s, b) => s + b.total, 0))
  return (
    <div>
      <PageHeader title="Purchase Bills" subtitle={<span className="muted">{tr('Supplier invoices matched to goods receipts, plus expense bills.')}</span>}
        actions={<><Btn perm={['finance', 'post']} icon={<Wallet size={16} />} onClick={() => openDrawer({ kind: 'supplier-pay' })}>Pay supplier</Btn><Btn perm={['finance', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'bill-new' })} data-testid="bill-new">New bill</Btn></>} />
      <div className="mini-stats fin-stats fin-stats-fit" data-testid="ap-stats">
        <div><small>{tr('Open payables')}</small><b data-testid="ap-total">{fmtAED(ap.total)}</b></div>
        <div><small>{tr('Overdue')}</small><b className={ap.overdue ? 'neg' : ''}>{fmtAED(ap.overdue)}</b></div>
        <div><small>{tr('Due in 14 days')}</small><b>{fmtAED(ap.dueSoon)}</b></div>
        {billTrend.some(v => v > 0) && <div data-testid="ap-billed"><small>{tr('Billed this month')}</small><b>{fmtAED(billTrend[5])}</b><span className="sum-spark" title={tr('Billed, last 6 months')}><Spark values={billTrend} tone="amber" /></span></div>}
        {ap.grni > 0 ? <button type="button" className="mini-stat-link" onClick={() => openDrawer({ kind: 'grni' })} data-testid="ap-grni" title={tAttr('See the goods receipts waiting for a bill')}><small>{tr('Received, not yet billed')}</small><b>{fmtAED(ap.grni)}</b></button>
          : <div><small>{tr('Received, not yet billed')}</small><b data-testid="ap-grni">{fmtAED(ap.grni)}</b></div>}
      </div>
      <div className="toolbar slim">{g.searchBox}<div className="seg" role="tablist">{BILL_TABS.map(o => { const n = idx.data.bills.filter(b => inTab(o, b)).length
        return <button key={o} role="tab" aria-selected={tab === o && !bDrafts.on} className={tab === o && !bDrafts.on ? 'on' : ''} onClick={() => { bDrafts.off(); setTab(o) }} title={tCount(n, 'bill', 'bills')}>{tStatus(o)}<span className="tab-count" aria-hidden="true" data-testid={`tab-count-${o}`}>{n}</span></button> })}{bDrafts.tab}</div>{g.dateBox}<span className="list-tools"><span className="chips-count">{tCount(g.count, 'bill', 'bills')}</span>{g.colFilters.toggle}{g.colFilters.clearButton}<DensityToggle />{lc.chooser}<RefreshButton /><FullViewButton /></span></div>
      {bDrafts.on ? bDrafts.table : <div className="card table-card bills-fit" data-testid="bills-table"><DataTable rows={g.pageRows} totalsOf={g.filtered} sort={g.sort} onSort={g.setSort} onRowClick={r => openDrawer({ kind: 'bill', id: r._id })} rowName={r => r.no} cols={lc.visibleCols} headFilters={g.colFilters.on ? c => g.colFilters.cell(c) : undefined}
        empty={!idx.data.bills.length ? <EmptyState art="receipt" title="No purchase bills yet" action={<Btn perm={['finance', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'bill-new' })} data-testid="bill-first">Record the first bill</Btn>}>{tr('When a supplier sends an invoice, record it here and match it to the goods received.')}</EmptyState>
          : !rows.length ? <EmptyState art="search" title={tf('Nothing under {tab}', { tab: tStatus(tab) })} action={<Btn onClick={() => setTab('All')} data-testid="bills-show-all">Show all</Btn>}>{tr('Pick another tab, or show every record.')}</EmptyState> : undefined} />{g.pager}</div>}
      <DemoScope />
    </div>
  )
}
export function PaymentsList({ kind }: { kind: 'supplier' | 'receipt' }) {
  const { idx, openDrawer, navigate, screenOpen, can } = useApp()
  const advanced = (kind === 'receipt' ? idx.data.customerAdvances ?? [] : idx.data.supplierAdvances ?? []).reduce((s, a) => s + a.amount, 0)
  const seesAdvances = kind === 'receipt' ? can('finance', 'view') && screenOpen('finance', 'customer-advances') : can('procurement', 'view') && screenOpen('procurement', 'advances')
  // BR-104 stage 3: receipts or payments saved as drafts, under a Draft tab
  const pDrafts = useDraftTab([kind === 'receipt' ? 'receipt' : 'supplier_payment'])
  useNewByAddress(kind === 'supplier' ? 'supplier-payments' : 'receipts', kind === 'supplier' ? { kind: 'supplier-pay', full: true } : { kind: 'receipt-new', full: true })
  const acc = new Map(idx.data.accounts.map(a => [a.code, a.name]))
  // the invoices (or bills) each receipt settled, by number, so a row links straight to them (review 11 Dec)
  const docs = new Map<string, { no: string; kind: 'invoice' | 'bill' }>([...idx.data.invoices.map(i => [i.id, { no: i.no, kind: 'invoice' as const }] as const), ...idx.data.bills.map(b => [b.id, { no: b.no, kind: 'bill' as const }] as const)])
  const settled = (p: Payment) => [...new Set([...p.allocations.filter(a => a.amount > 0).map(a => a.docId), ...(heldOnAccount(idx.data, p)?.docIds ?? [])])].filter(id => docs.has(id)).map(id => ({ id, ...docs.get(id)! }))
  const rows: Row[] = idx.data.payments.filter(p => p.kind === kind).map(p => { const s = settled(p); return { _id: p.id, no: p.no, date: p.date, party: kind === 'receipt' ? idx.customers.get(p.partyId)?.name : idx.suppliers.get(p.partyId)?.name, ref: p.ref, bank: acc.get(p.bankAccount), amount: p.amount, status: p.reversed ? 'Reversed' : 'Paid', settles: s.map(x => x.no).join(', '), _settles: s, _own: p.allocations.length > 0, ...(kind === 'receipt' ? { toAdvance: receiptAdvance(p) } : {}) } }).reverse()
  const payCols: Col[] = [{ key: 'no', label: kind === 'receipt' ? 'Receipt' : 'Voucher' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'party', label: kind === 'receipt' ? 'Customer' : 'Supplier', wrap: true }, { key: 'ref', label: 'Reference', wrap: true },
    { key: 'settles', label: kind === 'receipt' ? 'Invoices settled' : 'Bills paid', wrap: true, render: r => { const s = r._settles as { id: string; no: string; kind: 'invoice' | 'bill' }[]; return s.length ? <span className="settles" data-testid={`settles-${r.no}`}>{s.map((x, i) => <span key={x.id}>{i ? ', ' : ''}<button type="button" className="link small" onClick={e => { e.stopPropagation(); openDrawer({ kind: x.kind, id: x.id }) }}>{x.no}</button></span>)}</span> : <span className="muted small">{tr(r._own ? kind === 'receipt' ? 'Not matched to an invoice' : 'Not matched to a bill' : 'On account')}</span> } },
    { key: 'bank', label: 'Paid via', wrap: true }, { key: 'amount', label: 'Amount', type: 'aed', total: true },
    // review 11 Dec: the part of a receipt kept as a customer advance (more than the invoices matched); blank when none
    ...(kind === 'receipt' ? [{ key: 'toAdvance', label: 'To advance', type: 'aed', total: true, render: r => (r.toAdvance as number) > 0 ? <span data-testid={`to-advance-${r.no}`}>{fmtAED(r.toAdvance as number)}</span> : '' } as Col] : []),
    // client list 23 Dec (CR-03): the status on the list as on the document itself
    { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]
  const g = useGridControls(rows, payCols, { title: kind === 'receipt' ? 'Customer Receipts' : 'Supplier Payments' })
  const lc = useListColumns(g.id, payCols, rows)
  return (
    <div>
      <PageHeader title={kind === 'receipt' ? 'Customer Receipts' : 'Supplier Payments'} subtitle={<span className="muted">{kind === 'receipt' ? 'Money received against customer invoices. Record a receipt over one or several invoices with New receipt.' : 'Payments to suppliers, allocated to their oldest open bills first.'}</span>}
        actions={kind === 'supplier' ? <Btn perm={['finance', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'supplier-pay' })} data-testid="pay-new">Pay supplier</Btn> : <Btn perm={['finance', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'receipt-new' })} data-testid="rcpt-new">New receipt</Btn>} />
      {/* UAT 28 Dec: money received before its invoice is an advance, a document of its own, so this list alone read as nothing received */}
      {advanced > 0 && seesAdvances && <p className="info-note" data-testid="payments-advances">{tf(kind === 'receipt' ? 'Advances of {amt} received from customers are listed under Customer Advances.' : 'Advances of {amt} paid to suppliers are listed under Supplier Advances.', { amt: fmtAED(advanced) })}{' '}
        <button type="button" className="link" onClick={() => navigate(kind === 'receipt' ? { module: 'finance', page: 'customer-advances' } : { module: 'procurement', page: 'advances' })} data-testid="payments-advances-open">{tr(kind === 'receipt' ? 'Open customer advances' : 'Open supplier advances')}</button></p>}
      {pDrafts.bar}
      <div className="toolbar slim">{g.searchBox}{g.dateBox}<span className="list-tools"><span className="chips-count">{kind === 'receipt' ? tCount(g.count, 'receipt', 'receipts') : tCount(g.count, 'payment', 'payments')}</span>{g.colFilters.toggle}{g.colFilters.clearButton}<DensityToggle />{lc.chooser}<RefreshButton /><FullViewButton /></span></div>
      {pDrafts.on ? pDrafts.table : <div className="card table-card"><DataTable rows={g.pageRows} totalsOf={g.filtered} sort={g.sort} onSort={g.setSort} onRowClick={r => openDrawer({ kind: 'payment', id: r._id })} cols={lc.visibleCols} headFilters={g.colFilters.on ? c => g.colFilters.cell(c) : undefined}
        empty={kind === 'receipt' && !rows.length ? <EmptyState art="receipt" title="No customer receipts yet" action={<Btn perm={['finance', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'receipt-new' })} data-testid="rcpt-first">Record the first receipt</Btn>}>{tr('When a customer pays, record the money here and match it to their invoices.')}</EmptyState>
          // 26 Dec (UAT): with no payment recorded at all, this said "No records match these filters" with no filter set
          : kind === 'supplier' && !rows.length ? <EmptyState art="receipt" title="No supplier payments yet" action={<Btn perm={['finance', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'supplier-pay' })} data-testid="pay-first">Record the first payment</Btn>}>{tr('When you pay a supplier, record the money here and match it to their open bills.')}</EmptyState> : undefined} />{g.pager}</div>}
    </div>
  )
}

/* ---------------- bank ---------------- */
export function BankCash() {
  const { idx, act, can, navigate, server, serverAct, shown: canSee } = useApp()
  // on the server the statement and the ticks are saved there; in the demo in the browser
  const saveStatement = (date: string, bal: number) => server ? serverAct(() => bankStatementOnServer(account, date, bal)) : Promise.resolve(act(d => setStatement(d, account, date, bal)))
  // the balance being typed (server): saved when the field is left, not on every key
  const [typing, setTyping] = useState<{ account: string; v: string } | null>(null)
  const tick = (key: string) => server ? void serverAct(() => bankClearOnServer(account, key)) : act(d => toggleCleared(d, account, key))
  const entries = useEntries()
  const banks = idx.data.accounts.filter(a => a.bank)
  const [account, setAccount] = useState(banks[0]?.code ?? '1110')
  const [show, setShow] = useState<'unreconciled' | 'all'>('unreconciled')
  const lines = bankLines(entries, account)
  const rec = idx.data.bankRecs[account] ?? { statementDate: today(), statementBalance: 0, cleared: [] }
  const cleared = new Set(rec.cleared)
  const book = lines.reduce((s, l) => s + l.debit - l.credit, 0)
  const clearedBal = lines.filter(l => cleared.has(l.key)).reduce((s, l) => s + l.debit - l.credit, 0)
  const diff = Math.round((rec.statementBalance - clearedBal) * 100) / 100
  const open = lines.filter(l => !cleared.has(l.key))
  // "Reconciled" needs a statement to agree with (review 11 Dec, problem 16): with no statement balance entered and
  // nothing ticked there is nothing reconciled yet, even though statement minus cleared is nil
  const outstanding = Math.round((book - clearedBal) * 100) / 100
  // 26 Dec: an account with no entries is not "Reconciled", and one the books have below zero is not a plain green one
  const state = recState({ entries: lines.length, ticked: cleared.size, statement: rec.statementBalance, difference: diff, book })
  const started = state !== 'empty' && state !== 'todo'
  const shown = (show === 'all' ? lines : open).slice().reverse()
  const editable = can('finance', 'post')
  // every bank and cash account below zero, named with its balance (UAT 11 Dec: 1110 at minus 336.03 with no warning)
  const balOf = (code: string) => bankLines(entries, code).reduce((s, l) => s + l.debit - l.credit, 0)
  const overdrawn = overdrawnAccounts(banks, balOf)
  // the money may simply sit in another account: name it, so the wrong account is found at once (UAT 26 Dec)
  const funded = overdrawn.length ? fundedAccount(banks, balOf, overdrawn[0]!.code, -overdrawn[0]!.balance) : null
  useEffect(() => { takeFocus() }, [])
  return (
    <div>
      <PageHeader title="Bank & Cash" subtitle={<span className="muted">{tr('Book balances and a simple statement reconciliation: tick the items that appear on the bank statement.')}</span>} actions={<Btn onClick={() => navigate({ module: 'finance', page: 'bank-rules' })} data-testid="bank-rules-link">{tr('Bank rules')} ({(idx.data.bankRules ?? []).filter(r => r.active).length})</Btn>} />
      {overdrawn.length > 0 && <div className="banner warn bank-overdrawn" role="alert" data-testid="bank-overdrawn">
        <AlertTriangle size={16} aria-hidden /> <span><b>{overdrawn.length === 1 ? tr('A bank or cash account is below zero') : `${overdrawn.length} ${tr('bank and cash accounts are below zero')}`}:</b>{' '}
          {overdrawn.map((a, i) => <span key={a.code}>{i > 0 && ', '}<button type="button" className="link" onClick={() => setAccount(a.code)} data-testid={`bank-overdrawn-${a.code}`}>{a.code} {tAccount(a.name)}</button> <b>{fmtAED(a.balance)}</b></span>)}.
          {' '}{tr('Money has gone out that the books do not show coming in: record the missing receipt or transfer, or check the overdraft with the bank.')}
          {funded && <> <span data-testid="bank-funded">{tf('{account} holds {amt}: if a payment was recorded from the wrong account, reverse it and pay from there, or record the transfer between the two.', { account: `${funded.code} ${tAccount(funded.name)}`, amt: fmtAED(funded.balance) })}</span></>}</span>
      </div>}
      <div className="bank-cards">
        {banks.map(b => {
          const bal = lines && balOf(b.code)
          return <button key={b.code} className={cx('bank-card', account === b.code && 'on', round2(bal) < 0 && 'is-neg')} onClick={() => setAccount(b.code)} data-testid={`bank-${b.code}`}><Landmark size={18} /><span><small>{b.code} · {tAccount(b.name)}</small><b>{fmtAED(bal)}</b>{round2(bal) < 0 && <small className="bank-neg-tag">{tr('Below zero')}</small>}</span></button>
        })}
      </div>
      {canSee('finance') && <Suspense fallback={<ChartLoading />}><BankBalanceChart entries={entries} banks={banks} /></Suspense>}
      <Section title="Reconciliation" className="rec-card">
        <div className="rec-grid">
          <label className="tf"><span>{tr('Statement date')}</span><input type="date" value={rec.statementDate} disabled={!editable} onChange={e => void saveStatement(e.target.value, rec.statementBalance)} /></label>
          <label className="tf"><span>{tr('Statement balance')}</span><input type="number" step="0.01" value={typing?.account === account ? typing.v : rec.statementBalance} disabled={!editable}
            onChange={e => server ? setTyping({ account, v: e.target.value }) : void saveStatement(rec.statementDate, Number(e.target.value))}
            onBlur={() => { if (server && typing?.account === account) void saveStatement(rec.statementDate, Number(typing.v || 0)).then(() => setTyping(null)) }} data-testid="stmt-balance" /></label>
          <div><small>{tr('Book balance')}</small><b>{fmtAED(book)}</b></div>
          <div><small>{tr('Cleared balance')}</small><b>{fmtAED(clearedBal)}</b></div>
          <div className={cx('rec-diff', !started ? 'todo' : state === 'ok' ? 'ok' : 'bad')} data-testid="rec-diff" data-state={state}><small>{tr('Difference')}</small>
            <b>{state === 'empty' ? tr('Nothing to reconcile') : state === 'todo' ? tr('Not started') : state === 'ok' ? <><CheckCircle2 size={16} aria-hidden /> {tr('Reconciled')}</> : state === 'below' ? <><AlertTriangle size={16} aria-hidden /> {tr('Matched, but below zero')}</> : fmtAED(diff)}</b>
            {state === 'empty' ? <small data-testid="rec-hint">{tr('This account has no entries yet.')}</small>
              : state === 'todo' ? <small data-testid="rec-hint">{tr('Enter the statement balance, then tick the items on the statement.')}</small>
              : diff === 0 && outstanding !== 0 ? <small data-testid="rec-outstanding">{tf('{amt} in the books is not on the statement yet ({items}).', { amt: fmtAED(outstanding), items: tCount(open.length, 'item', 'items') })}</small> : null}
            {state === 'below' && <small data-testid="rec-below">{tr('The ticked items agree with the statement, but the books have this account overdrawn. Check it before you rely on it.')}</small>}</div>
        </div>
        {lines.length > 0 && (() => {
          // a picture of how far the reconciliation has got (graphics, 11 Dec): items ticked out of all book items
          const done = lines.length - open.length, pc = Math.round(done / lines.length * 100)
          return <div className={cx('rec-meter', state === 'ok' && !open.length ? 'ok' : started && diff !== 0 ? 'bad' : '')} data-testid="rec-meter">
            <div className="rec-meter-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pc} aria-label={tr('Items cleared')}><span style={{ width: `${pc}%` }} /></div>
            <small><b>{pc}%</b> {tr('of book items cleared')} · {done} / {lines.length}</small>
          </div>
        })()}
      </Section>
      <BankMatch account={account} />
      <div className="toolbar slim"><div className="seg" role="tablist"><button className={show === 'unreconciled' ? 'on' : ''} onClick={() => setShow('unreconciled')} role="tab" aria-selected={show === 'unreconciled'}>{tr('Not yet cleared')} ({open.length})</button><button className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')} role="tab" aria-selected={show === 'all'}>{tr('All')} ({lines.length})</button></div><DensityToggle /></div>
      <div className="card table-card"><DataTable tools rows={shown.map(l => ({ _id: l.key, ...l, money_in: l.debit || null, money_out: l.credit || null }))}
        empty={!lines.length ? <EmptyState title="No entries on this account yet">{tr('Receipts, payments and journals on this account show here.')}</EmptyState> : <EmptyState title="Everything is cleared">{tr('Every book entry matches the statement.')}</EmptyState>}
        cols={[{ key: 'clr', label: 'Cleared', noSort: true, render: r => <input type="checkbox" checked={cleared.has(r._id)} disabled={!editable} aria-label={`${tAttr('Cleared')} ${r.docNo}`} onChange={() => tick(r._id)} data-testid={`clr-${r.docNo}`} /> },
          { key: 'date', label: 'Date', type: 'date' }, { key: 'docNo', label: 'Document' }, { key: 'memo', label: 'Description' }, { key: 'money_in', label: 'Money in', type: 'aed', total: true }, { key: 'money_out', label: 'Money out', type: 'aed', total: true }, { key: 'balance', label: 'Book balance', type: 'aed' }]} /></div>
    </div>
  )
}
