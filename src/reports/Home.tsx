import { DashEmbed, HomeAttention } from '../lib/dashEmbed'
import { pendingBilling, posToBill, sosToBill } from '../lib/shownStatus'
import { TransferRequestsWaiting } from '../drawers/TransferRequest'
import { MyPostingDrafts } from '../drawers/PostingDraft'
import { lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
// the dashboard's charts load after the rest of Home (redesign 9 Dec)
const Overview = lazy(() => import('./Overview').then(m => ({ default: m.Overview })))
// the Home dashboard's charts and the Customize panel load after the header and the cards (home redesign 10 Dec)
const HomeDash = lazy(() => import('./home/HomeDash').then(m => ({ default: m.HomeDash })))
const CustomizePanel = lazy(() => import('./home/CustomizePanel').then(m => ({ default: m.CustomizePanel })))
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertTriangle, ArrowLeftRight, Banknote, BarChart3, Boxes, CalendarClock, CalendarDays, CheckSquare, ClipboardList, Database, FileText, HandCoins,
  ChevronDown, IdCard, Landmark, LayoutDashboard, LineChart, PackageCheck, PackageSearch, Plus, ReceiptText, ScrollText, ShoppingCart, SlidersHorizontal, Target, Truck, UserRound, Users, Wallet, Warehouse, X,
} from 'lucide-react'
import { useApp, defaultFilters } from '../lib/store'
import { isScreenBased, screenCan, screenKey } from '../lib/screens'
import { ChartLoading, ScopeBadge } from '../components/ui'
import { RefreshRound } from '../components/ListTools'
import { Delta, Spark, type Tone } from '../components/Kpi'
import { CountUp, parseShown } from '../lib/motion'
import { marginMeaningful } from './mis/fmt'
import { Greeting, useGoReport } from './dashBits'
import { reportById } from './defs'
import { addDays, cx, daysBetween, fmtAEDShort, fmtDate, fmtQty, fmtRange, newLabel, today } from '../lib/util'
import { billBalance, cashPosition, journalFor, PAY_DUE_LABEL, payDueText } from '../lib/accounting'
import { BILLS_TAB_KEY, openTabNext } from '../lib/startTab'
import { inventory, pipeline, receivables, fmtByUnit } from '../lib/metrics'
import { whInScope } from '../lib/engine'
import { costRestricted } from '../lib/costAccess'
import { docAlerts, onLeave } from '../lib/hr'
import { editionHidesPage } from '../lib/industry'
import { t as tr, getLang, t as tAria, tCount } from '../lib/i18n'
import type { Filters, ModuleId } from '../lib/types'
import { SERVER, employeesOnServer, type SEmployeeRow } from '../lib/server'
import { TRANSACTIONS } from '../lib/transactions'
import { openMisView } from './mis/catalog'
import { CustomDates } from '../components/CustomDates'
import { customPeriod, isCustomPeriod } from '../lib/customPeriod'
import { HOME_PERIODS, changeOf, loadedTime, misPreset, periodRange, previousRange, salesIn, totals, type HomePeriod, type Scope, type Selection } from './home/data'
import { TAB_WIDGETS, clearLayout, kindDef, loadLayout, moveBy, normaliseLayout, saveLayout, starterLayout, type HomeLayout, type Size, type Starter, type ThemeId, type WidgetCfg } from './home/layout'
import { SEL_LABEL } from './home/data'
import { HomeScene } from './home/Home3D'
import { useCardTilt, useHostTilt } from './home/tilt'
import { TAB_KPIS, tabCards } from './home/tabCards'
import type { TabId } from './home/tabFigures'
import './home/home.css'

/**
 * Home: the page every user lands on after signing in (8 Dec request, "like Superfix"), redesigned 10 Dec as a colourful,
 * interactive business dashboard. A compact navy header (greeting, company, scope, period, last refresh, quick actions and
 * Customize home), the one search box, headline KPI cards, a grid of charts and the attention list, the big buttons to the
 * screens the user works in, and the role dashboard. Every figure is worked out from the books with the same functions as
 * the report it opens, for the branches the user may see. The layout is personal and saved on the server.
 */
type Shortcut = { id: string; module: ModuleId; page: string; label: string; sub: string; icon: ReactNode; tone: Tone }
const SHORTCUTS: Shortcut[] = [
  { id: 'invoices', module: 'sales', page: 'invoices', label: 'Sales Invoices', sub: 'Bill customers and see what is unpaid', icon: <FileText size={22} />, tone: 'teal' },
  { id: 'quotations', module: 'sales', page: 'quotations', label: 'Quotations', sub: 'Price a customer request and send it', icon: <ScrollText size={22} />, tone: 'blue' },
  { id: 'sales-orders', module: 'sales', page: 'orders', label: 'Sales Orders', sub: 'Confirmed orders to deliver', icon: <PackageCheck size={22} />, tone: 'amber' },
  { id: 'receipts', module: 'finance', page: 'receipts', label: 'Customer Receipts', sub: 'Record money received', icon: <HandCoins size={22} />, tone: 'green' },
  { id: 'customers', module: 'crm', page: 'customers', label: 'Customers', sub: 'Contacts, balances and history', icon: <UserRound size={22} />, tone: 'navy' },
  { id: 'pipeline', module: 'crm', page: 'pipeline', label: 'Sales Pipeline', sub: 'Deals by stage', icon: <Target size={22} />, tone: 'blue' },
  { id: 'po', module: 'procurement', page: 'orders', label: 'Purchase Orders', sub: 'Order from suppliers', icon: <ShoppingCart size={22} />, tone: 'navy' },
  { id: 'grn', module: 'procurement', page: 'receipts', label: 'Goods Receipts', sub: 'Receive what suppliers deliver', icon: <Truck size={22} />, tone: 'teal' },
  { id: 'bills', module: 'finance', page: 'bills', label: 'Purchase Bills', sub: 'Supplier bills to pay', icon: <ReceiptText size={22} />, tone: 'amber' },
  { id: 'supplier-payments', module: 'finance', page: 'supplier-payments', label: 'Supplier Payments', sub: 'Pay suppliers', icon: <Banknote size={22} />, tone: 'green' },
  { id: 'items', module: 'inventory', page: 'items', label: 'Items', sub: 'Products, prices and stock', icon: <Boxes size={22} />, tone: 'teal' },
  { id: 'stock', module: 'inventory', page: 'stock', label: 'Stock by Location', sub: 'What is where, by warehouse', icon: <Warehouse size={22} />, tone: 'blue' },
  { id: 'transfers', module: 'inventory', page: 'transfers', label: 'Transfers', sub: 'Move stock between warehouses', icon: <ArrowLeftRight size={22} />, tone: 'navy' },
  { id: 'bank', module: 'finance', page: 'bank', label: 'Bank & Cash', sub: 'Balances and reconciliation', icon: <Landmark size={22} />, tone: 'green' },
  { id: 'pnl', module: 'finance', page: 'pnl', label: 'Profit & Loss', sub: 'Income and expenses', icon: <LineChart size={22} />, tone: 'teal' },
  { id: 'employees', module: 'hr', page: 'employees', label: 'Employees', sub: 'Staff records and contracts', icon: <Users size={22} />, tone: 'navy' },
  { id: 'documents', module: 'hr', page: 'documents', label: 'Visas & Documents', sub: 'Expiring visas and IDs', icon: <IdCard size={22} />, tone: 'amber' },
  { id: 'leave', module: 'hr', page: 'leave', label: 'Leave', sub: 'Requests and who is away', icon: <CalendarDays size={22} />, tone: 'blue' },
  { id: 'payroll', module: 'hr', page: 'payroll', label: 'Payroll', sub: 'Monthly salaries', icon: <Banknote size={22} />, tone: 'green' },
  { id: 'approvals', module: 'reports', page: 'approvals', label: 'My Tasks', sub: 'Documents waiting for a decision', icon: <CheckSquare size={22} />, tone: 'red' },
]
/** Which buttons come first for each kind of user; any other buttons the user may open follow. */
const ORDER: Record<string, string[]> = {
  owner: ['invoices', 'quotations', 'sales-orders', 'receipts', 'po', 'bills', 'items', 'stock', 'customers', 'bank', 'pnl', 'approvals'],
  finance: ['invoices', 'receipts', 'bills', 'supplier-payments', 'bank', 'pnl', 'po', 'customers', 'approvals', 'stock', 'payroll', 'items'],
  warehouse: ['stock', 'transfers', 'grn', 'items', 'sales-orders', 'po', 'approvals'],
  sales: ['quotations', 'sales-orders', 'invoices', 'customers', 'pipeline', 'items', 'stock', 'receipts'],
  hr: ['employees', 'documents', 'leave', 'payroll', 'approvals'],
}
/** The quick actions in the header: the documents each kind of user starts most, each only with the right to create it. */
const QUICK: Record<string, string[]> = {
  owner: ['delivery-invoice', 'quotation', 'receipt', 'purchase-order'], finance: ['receipt', 'delivery-invoice', 'purchase-order'],
  warehouse: ['goods-receipt', 'transfer', 'purchase-order'], sales: ['quotation', 'sales-order', 'delivery-invoice'], hr: [],
}
/** Round 16 (usability brief A): the other everyday starts, one tap behind "More" in the same header, so receiving
 *  goods, a stock transfer or a return starts in two taps from Home (was three, through the top menu and the list's New).
 *  Each shows only with the right to create it, and never twice (an id already on the header is skipped). */
const QUICK_MORE: Record<string, string[]> = {
  owner: ['goods-receipt', 'transfer', 'sales-return', 'purchase-return', 'sales-order', 'payment'],
  finance: ['payment', 'sales-return', 'journal'], warehouse: ['material-issue', 'purchase-return'],
  sales: ['receipt', 'sales-return'], hr: ['leave'],
}
const MORE_LABEL: Record<string, string> = { 'goods-receipt': 'Receive goods', transfer: 'Transfer stock', 'sales-return': 'Sales return', 'purchase-return': 'Purchase return', payment: 'Pay a supplier', 'material-issue': 'Issue material' }
const MAX_BUTTONS = 12
/** The Home tabs (dashboard ideas, 23 Dec): Overview is the personal Home as it was; each other tab is one subject. */
const TABS: { id: TabId; label: string; short: string; icon: ReactNode }[] = [
  { id: 'overview', label: 'Overview', short: 'Overview', icon: <LayoutDashboard size={15} aria-hidden /> }, { id: 'sales', label: 'Sales and profit', short: 'Sales', icon: <LineChart size={15} aria-hidden /> },
  { id: 'cash', label: 'Collections and cash', short: 'Cash', icon: <HandCoins size={15} aria-hidden /> }, { id: 'stock', label: 'Stock and operations', short: 'Stock', icon: <Boxes size={15} aria-hidden /> },
]
/** The tab last used, for this person in this browser window, so coming back from a report lands on the same tab. */
const TAB_KEY = (user: string) => `profix.home.tab.${user}`
const MAX_KPIS = 8
/** A calmer Home (26 Dec, the client found it crowded): the Overview opens with this many figures and charts; the rest are
 *  one tap away and stay open for that person once opened. Nothing is taken off Home. */
const FIRST_KPIS = 4, FIRST_WIDGETS = 4
const OPEN_KEY = (user: string, what: 'kpis' | 'widgets') => `profix.home.open.${what}.${user}`
const readOpen = (user: string, what: 'kpis' | 'widgets') => { try { return localStorage.getItem(OPEN_KEY(user, what)) === '1' } catch { return false } }
const PHONE = '(max-width: 640px)'
function usePhone() {
  const [on, setOn] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => { const m = window.matchMedia(PHONE), f = () => setOn(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return on
}
// today's date in the same style as every other date ("Friday, 11 Dec 2026"), in Arabic too (review 11 Dec, batch 6)
const longDate = () => { const ar = getLang() === 'ar'; return `${new Date().toLocaleDateString(ar ? 'ar-AE' : 'en-GB', { weekday: 'long' })}${ar ? '، ' : ', '}${fmtDate(today())}` }
const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
/** How long ago the figures were read, kept current each half minute (design review 11 Dec, S14: "Updated 2 min ago"). */
function Ago({ at }: { at: Date }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id) }, [at.getTime()])
  const min = Math.max(0, Math.floor((now - at.getTime()) / 60000))
  return <span className="hd-ago" data-testid="home-ago">({min < 1 ? tr('updated just now') : min === 1 ? tr('updated 1 min ago') : `${tr('updated')} ${min} ${tr('min ago')}`})</span>
}

/** The look of a headline card: the first cards are solid teal, violet and blue; the rest are light with a coloured edge. */
type CardTheme = 'teal' | 'violet' | 'blue' | 'navy' | 'amber'
// one solid headline tile per page, in the brand colour; the rest are white cards (UX review 11 Dec, D1)
const RICH: CardTheme[] = ['teal']
export interface Card { key: string; label: string; value: string; sub: string; basis: string; icon: ReactNode; tone: Tone; alert?: boolean; delta?: ReactNode; spark?: number[]; onClick?: () => void }
function KpiCard({ c, theme, rich }: { c: Card; theme: CardTheme; rich: boolean }) {
  // colour by meaning (UX review 11 Dec, problem 4): a negative figure is red and a zero grey, whatever the card's colour
  const n = parseShown(c.value)?.n
  const meaning = n == null ? null : n < 0 ? 'loss' : Math.abs(n) < 0.005 ? 'zero' : null
  return (
    <button type="button" className={cx('hk', rich ? `hk-rich hk-${theme}` : `hk-soft hk-edge-${theme}`, c.alert && 'hk-alert', !c.onClick && 'hk-static', meaning && `hk-is-${meaning}`)} data-meaning={meaning ?? undefined} onClick={c.onClick} data-testid={`home-kpi-${c.key}`} tabIndex={c.onClick ? undefined : -1}>
      <span className="hk-top"><span className="hk-icon" aria-hidden>{c.icon}</span><span className="hk-label">{tr(c.label)}</span></span>
      <span className="hk-basis">{c.basis}</span>
      <span className="hk-row"><span className="hk-value num"><CountUp value={c.value} /></span>{c.spark && c.spark.length > 1 && <Spark values={c.spark} tone={rich ? 'navy' : 'teal'} />}</span>
      {c.delta && <span className="hk-delta">{c.delta}</span>}
      <span className="hk-sub" title={c.sub}>{c.sub}</span>
    </button>
  )
}

/* small hooks on plain values, so each memo is kept (the scope object is the key of every chart's figures) */
function useRange(period: HomePeriod, t: string) { return useMemo(() => periodRange(period, t), [period, t]) }
function useHomeScope(idx: Scope['idx'], t: string, branch: string, warehouse: string, branchKey: string): Scope {
  return useMemo(() => ({ idx, today: t, branch, warehouse, branches: branchKey === 'all' ? 'all' : branchKey.split(',') }), [idx, t, branch, warehouse, branchKey])
}
/** Net sales and gross profit for the period, from the same profit facts as Executive MIS and Profitability. */
function useSalesCard(on: boolean, scope: Scope, range: ReturnType<typeof periodRange>, t: string) {
  return useMemo(() => {
    if (!on) return null
    const cur = totals(salesIn(scope, range.from, range.to)), pr = previousRange(range), prev = totals(salesIn(scope, pr.from, pr.to))
    const spark: number[] = []
    for (let i = 5; i >= 0; i--) { const m = addDays(`${t.slice(0, 7)}-15`, -30 * i).slice(0, 7); spark.push(totals(salesIn(scope, `${m}-01`, `${m}-31`)).net) }
    return { cur, prev, spark, change: changeOf(cur.net, prev.invoices ? prev.net : null) }
  }, [on, scope, range, t])
}

export function HomePage({ search }: { search?: ReactNode }) {
  const app = useApp()
  const { idx, prefs, can, shown, pagesOf, navigate, data, role, openDrawer, user, branchesAllowed, toast, screenOpen } = app
  const goReport = useGoReport()
  const viewOnly = isScreenBased(role.perms)
  const opens = (m: ModuleId, p: string) => (m === 'reports' || shown(m)) && screenOpen(m, p) && pagesOf(m).some(x => x.id === p) && !editionHidesPage(data.company, m, p)
  // the kind of user, from what the role may do (roles can be renamed or made up, so not from the role's name)
  const focus: Starter = role.id === 'owner' || can('settings', 'view') ? 'owner' : can('finance', 'post') ? 'finance' : can('inventory', 'post') ? 'warehouse'
    : can('sales', 'create') ? 'sales' : can('hr', 'create') ? 'hr' : 'owner'
  const t = today(), from = addDays(t, -29)
  const seeFin = shown('finance'), seeInv = shown('inventory'), seePO = shown('procurement'), seeSales = shown('sales'), seeCrm = shown('crm'), seeHr = shown('hr')
  const seeSalesValue = seeFin || can('sales', 'create')
  // SME review P1: a role the server withholds cost from gets no stock-value card or widget, never a value of 0
  const seeStockValue = (seeFin || can('inventory', 'post')) && !costRestricted(idx.data)

  /* ---------- the personal layout, saved on the server ---------- */
  const [saved, setSaved] = useState<HomeLayout | null>(null)
  const [layoutState, setLayoutState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [draft, setDraft] = useState<HomeLayout | null>(null)
  const [configId, setConfigId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let live = true
    loadLayout(data.company.name, user.id).then(r => { if (live) { setSaved(r.layout ? normaliseLayout(r.layout, focus) : null); setLayoutState('ready') } }, () => { if (live) setLayoutState('error') })
    return () => { live = false }
  }, [user.id, data.company.name, focus])
  const layout = draft ?? saved ?? starterLayout(focus)
  const editing = !!draft
  const setPeriod = (p: HomePeriod) => {
    if (draft) { setDraft({ ...draft, period: p }); return }
    const next = { ...(saved ?? starterLayout(focus)), period: p }
    setSaved(next)
    saveLayout(data.company.name, user.id, next).catch(() => toast('err', tr('The period is shown but could not be saved for next time.')))
  }

  /* ---------- scope, period and the selection made on a chart ---------- */
  const period = layout.period
  const range = useRange(period, t)
  const branchKey = branchesAllowed === 'all' ? 'all' : branchesAllowed.join(',')
  const scope = useHomeScope(idx, t, prefs.branch, prefs.warehouse, branchKey)
  // a selection belongs to the scope and period it was made in: a new branch, warehouse or period starts without one,
  // so a selected branch or month never hides behind a new context
  const ctxKey = `${prefs.branch}|${prefs.warehouse}|${period}`
  const [selState, setSelState] = useState<{ sel: Selection | null; key: string }>({ sel: null, key: '' })
  const sel = selState.key === ctxKey ? selState.sel : null
  const setSel = useCallback((s: Selection | null) => setSelState({ sel: s, key: ctxKey }), [ctxKey])
  const loadedAt = loadedTime(idx)

  const k = useMemo(() => {
    const f: Filters = { ...defaultFilters(), branch: prefs.branch, warehouse: 'all', asOf: t }
    const rows = (id: string) => reportById(id)?.build({ idx, f, open: openDrawer }).rows ?? []
    const whs = new Set(whInScope(idx, prefs.branch, 'all').map(w => w.id))
    const inv = seeInv ? inventory(idx, t, prefs.branch) : null
    const po = seePO ? rows('procurement-status').filter(r => r.outstanding > 0) : []
    let apTotal = 0, apSoon = 0, apLate = 0
    if (seeFin) for (const b of idx.data.bills) {
      if (b.date > t || (prefs.branch !== 'all' && b.branchId !== prefs.branch)) continue
      const bal = billBalance(b); if (bal <= 0) continue
      apTotal += bal; const d = daysBetween(t, b.dueDate); if (d < 0) apLate += bal; else if (d <= 14) apSoon += bal
    }
    const emps = seeHr ? idx.data.employees.filter(e => e.status !== 'Left') : []
    return {
      ar: seeFin ? receivables(idx, t, prefs.branch) : null,
      apTotal, apSoon, apLate,
      cash: seeFin ? cashPosition(idx, journalFor(idx), t) : 0,
      inv,
      poCount: new Set(po.map(r => r.po)).size, poValue: po.reduce((s, r) => s + r.outValue, 0), poToBill: seePO ? posToBill(idx.data, whs) : 0, soToBill: seeSales ? sosToBill(idx.data, whs) : 0,
      openSo: seeSales ? idx.data.salesOrders.filter(so => (so.status === 'Confirmed' || so.status === 'Partly delivered' || so.status === 'On credit hold') && whs.has(so.wh)) : [],
      pipe: seeCrm ? pipeline(idx, from, t) : null,
      emps: emps.length, docs: seeHr ? docAlerts(idx.data, t, 60) : [], away: seeHr ? emps.filter(e => onLeave(idx.data, e.id, t)).length : 0,
      leaveReq: seeHr ? idx.data.leaves.filter(l => l.status === 'Requested').length : 0,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, prefs.branch, t, seeFin, seeInv, seePO, seeSales, seeCrm, seeHr])
  const sales = useSalesCard(seeSalesValue, scope, range, t)

  // on the server the people records come from the HR service, not the books loaded at sign-in
  const [hr, setHr] = useState<{ rows: SEmployeeRow[]; leaveWaiting: number } | null>(null)
  useEffect(() => { if (SERVER && seeHr) employeesOnServer('Active', 60).then(r => setHr({ rows: r.rows, leaveWaiting: r.leaveWaiting }), () => setHr({ rows: [], leaveWaiting: 0 })) }, [seeHr, idx.data])
  const people = SERVER ? (() => {
    const rows = (hr?.rows ?? []).filter(e => prefs.branch === 'all' || e.branchId === prefs.branch)
    return { emps: rows.length, docs: rows.flatMap(e => e.docs), away: rows.filter(e => e.onLeave).length, leaveReq: hr?.leaveWaiting ?? 0 }
  })() : { emps: k.emps, docs: k.docs, away: k.away, leaveReq: k.leaveReq }
  const peopleForDash = useMemo(() => ({ docs: people.docs, leaveReq: people.leaveReq, seeHr }), [people.docs.length, people.leaveReq, seeHr]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- the headline cards: each only when the role may open what it counts, and it opens that screen ---------- */
  const periodBasis = `${tr('Period')} · ${tr(range.label)}`, today_ = tr('Balance today'), nowBasis = tr('Today')
  const cards: Card[] = []
  // sales value: for finance and for people who sell; a warehouse role that may view sales documents does not get it
  if (sales) {
    const c = sales.cur
    cards.push({ key: 'sales', label: 'Net sales, before VAT', value: fmtAEDShort(c.net), basis: periodBasis, icon: <Banknote size={18} />, tone: 'blue',
      sub: `${tCount(c.invoices, 'invoice', 'invoices')} · ${c.restricted ? `${tr('Gross profit')}: ${tr('Restricted')}` : c.margin != null ? `${tr('gross profit on costed sales')} ${fmtAEDShort(c.gp)} (${marginMeaningful(c.margin) ? `${(c.margin * 100).toFixed(1)}% ${tr('margin')}` : tr('margin not meaningful: sales are very small')})` : c.net ? tr('gross profit not available: no posted cost yet') : tr('no sales')}${c.uncostedNet && c.margin != null ? ` · ${fmtAEDShort(c.uncostedNet)} ${tr('not costed')}` : ''}`,
      delta: sales.change != null ? <Delta value={sales.change} label={tr('vs previous period')} /> : <span className="hk-nocmp">{tr('No sales in the previous period to compare')}</span>, spark: sales.spark,
      onClick: opens('reports', 'profitability') && (can('sales', 'view') || seeFin) ? () => openMisView('trend', { p: { from: range.from, to: range.to, preset: misPreset(range.id), compare: 'previous' }, where: [] }) : opens('reports', 'sales-margin') ? () => goReport('sales-margin', { from: range.from, to: range.to }) : undefined })
  }
  if (k.ar) cards.push({ key: 'ar', label: 'Overdue receivables', value: fmtAEDShort(k.ar.overdue), sub: `${tr('of')} ${fmtAEDShort(k.ar.total)} ${tr('unpaid')}, ${tr('incl. VAT')}${k.ar.over60 ? ` · ${fmtAEDShort(k.ar.over60)} ${tr('over 60 days')}` : ''}`, basis: today_, alert: k.ar.over60 > 0, tone: k.ar.over60 ? 'red' : k.ar.overdue ? 'amber' : 'green', icon: <Wallet size={18} />, onClick: () => goReport('receivables-aging') })
  if (seeFin) cards.push({ key: 'ap', label: PAY_DUE_LABEL, value: fmtAEDShort(k.apLate + k.apSoon), sub: `${payDueText(k.apLate, k.apSoon, tr)} · ${tr('of')} ${fmtAEDShort(k.apTotal)} ${tr('open')}, ${tr('incl. VAT')}`, basis: today_, alert: k.apLate > 0, tone: k.apLate > 0 ? 'amber' : 'navy', icon: <ReceiptText size={18} />, onClick: opens('finance', 'bills') ? () => { if (k.apLate > 0) openTabNext(BILLS_TAB_KEY, 'Overdue'); navigate({ module: 'finance', page: 'bills' }) } : undefined })
  if (seeFin) cards.push({ key: 'cash', label: 'Cash and bank', value: (k.cash < 0 ? '−' : '') + fmtAEDShort(Math.abs(k.cash)), sub: tr('Book balance of every bank and cash account'), basis: today_, alert: k.cash < 0, tone: 'green', icon: <Landmark size={18} />, onClick: opens('finance', 'bank') ? () => navigate({ module: 'finance', page: 'bank' }) : undefined })
  if (k.inv && seeStockValue) cards.push({ key: 'value', label: 'Inventory value', value: fmtAEDShort(k.inv.value), sub: tr('At average cost'), basis: today_, tone: 'blue', icon: <Boxes size={18} />, onClick: () => goReport('stock-valuation') })
  if (k.inv) cards.push({ key: 'low', label: 'Items low on stock', value: String(k.inv.lowSkus), sub: `${k.inv.low} ${tr(k.inv.low === 1 ? 'location below reorder' : 'locations below reorder')}`, basis: nowBasis, alert: k.inv.low > 0, tone: k.inv.low ? 'red' : 'green', icon: <AlertTriangle size={18} />, onClick: () => goReport('low-stock') })
  if (k.inv) cards.push({ key: 'transit', label: 'Stock in transit', value: costRestricted(idx.data) ? tr('Restricted') : fmtAEDShort(k.inv.transitValue), sub: k.inv.transitByUnit.length ? `${fmtByUnit(k.inv.transitByUnit, fmtQty)} ${tr('dispatched, not yet received')}` : tr('Nothing dispatched and waiting'), basis: nowBasis, tone: 'navy', icon: <PackageSearch size={18} />, onClick: () => goReport('in-transit') })
  if (seePO) cards.push({ key: 'po', label: focus === 'warehouse' ? 'POs to receive' : 'Open purchase orders', value: String(k.poCount), basis: nowBasis,
    sub: seeFin || can('procurement', 'create') ? `${fmtAEDShort(k.poValue)} ${tr('outstanding')}${pendingBilling(k.poToBill)}` : tr('Still to arrive'), tone: 'amber', icon: <ClipboardList size={18} />, onClick: () => goReport('procurement-status') })
  if (seeSales) cards.push({ key: 'so', label: focus === 'warehouse' ? 'Orders to deliver' : 'Open sales orders', value: String(k.openSo.length), basis: nowBasis,
    sub: `${fmtAEDShort(k.openSo.reduce((s, so) => s + so.lines.reduce((a, l) => a + l.qty * l.price, 0), 0))} ${tr('awaiting delivery')}${focus === 'warehouse' ? '' : pendingBilling(k.soToBill)}`, tone: 'amber', icon: <CalendarClock size={18} />, onClick: opens('sales', 'orders') ? () => navigate({ module: 'sales', page: 'orders' }) : undefined })
  if (k.pipe) cards.push({ key: 'pipe', label: 'Open pipeline', value: fmtAEDShort(k.pipe.open), sub: `${k.pipe.openCount} ${tr('open deals')}`, basis: nowBasis, tone: 'blue', icon: <Target size={18} />, onClick: opens('crm', 'pipeline') ? () => navigate({ module: 'crm', page: 'pipeline' }) : undefined })
  if (seeHr) {
    const wait = SERVER && !hr
    cards.push({ key: 'headcount', label: 'Headcount', value: wait ? '…' : String(people.emps), sub: tr('Active employees'), basis: nowBasis, tone: 'navy', icon: <Users size={18} />, onClick: opens('hr', 'employees') ? () => navigate({ module: 'hr', page: 'employees' }) : undefined })
    cards.push({ key: 'docs', label: 'Documents expiring', value: wait ? '…' : String(people.docs.length), sub: tr('Within 60 days'), basis: nowBasis, alert: people.docs.some(d => d.days < 15), tone: people.docs.some(d => d.days < 15) ? 'red' : 'amber', icon: <IdCard size={18} />, onClick: opens('hr', 'documents') ? () => navigate({ module: 'hr', page: 'documents' }) : undefined })
    cards.push({ key: 'away', label: 'On leave today', value: wait ? '…' : String(people.away), sub: `${people.leaveReq} ${tr(people.leaveReq === 1 ? 'request' : 'requests')} ${tr('to review')}`, basis: nowBasis, tone: 'navy', icon: <CalendarDays size={18} />, onClick: opens('hr', 'leave') ? () => navigate({ module: 'hr', page: 'leave' }) : undefined })
  }
  /* ---------- the tabs: each only when the role may see its figures ---------- */
  const tabs = TABS.filter(x => x.id === 'overview' || (x.id === 'sales' ? seeSalesValue : x.id === 'cash' ? seeFin : seeInv))
  const [tabState, setTabState] = useState<TabId>(() => { try { return (sessionStorage.getItem(TAB_KEY(user.id)) as TabId | null) ?? 'overview' } catch { return 'overview' } })
  const tab: TabId = !editing && tabs.some(x => x.id === tabState) ? tabState : 'overview'
  const setTab = (id: TabId) => { setTabState(id); try { sessionStorage.setItem(TAB_KEY(user.id), id) } catch { /* the tab still changes */ } }
  const page = (m: ModuleId, pg: string) => (opens(m, pg) ? () => navigate({ module: m, page: pg } as Parameters<typeof navigate>[0]) : undefined)
  const extra = useMemo(() => tab === 'overview' ? [] : tabCards(tab, scope, range, sales?.cur ?? null, { stockValue: seeStockValue, purchase: seePO },
    { gp: cards.find(c => c.key === 'sales')?.onClick, target: page('reports', 'sales-performance'), quotes: page('sales', 'quotations'), collected: page('finance', 'receipts'), cheques: page('finance', 'cheques'), slow: () => goReport('stock-aging'), ontime: () => goReport('procurement-status') }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tab, scope, range, sales, seeStockValue, seePO, getLang()])
  cards.push(...extra)
  // a role limited to chosen screens (16 Dec) sees Home view-only: the figures without links into other screens
  if (viewOnly) for (const c of cards) delete c.onClick
  const cardById = new Map(cards.map(c => [c.key, c]))
  const kpis: HomeLayout['kpis'] = tab === 'overview' ? layout.kpis : TAB_KPIS[tab].map(id => ({ id }))
  const allBoard = kpis.filter(x => !x.hidden && cardById.has(x.id)).slice(0, MAX_KPIS).map(x => ({ cfg: x, c: cardById.get(x.id)! }))
  const phone = usePhone()
  const [openAll, setOpenAll] = useState(() => ({ kpis: readOpen(user.id, 'kpis'), widgets: readOpen(user.id, 'widgets') }))
  const flip = (what: 'kpis' | 'widgets') => setOpenAll(o => { const n = { ...o, [what]: !o[what] }; try { localStorage.setItem(OPEN_KEY(user.id, what), n[what] ? '1' : '0') } catch { /* it still opens */ } return n })
  // after Customize home is saved, everything the person chose to keep is in view, so an added chart is never behind a button
  const showAll = () => { for (const what of ['kpis', 'widgets'] as const) try { localStorage.setItem(OPEN_KEY(user.id, what), '1') } catch { /* it still opens */ } setOpenAll({ kpis: true, widgets: true }) }
  // five figures still fit one row, so only a longer board is folded
  const foldKpis = tab === 'overview' && !editing && allBoard.length > FIRST_KPIS + 1
  const board = foldKpis && !openAll.kpis ? allBoard.slice(0, FIRST_KPIS) : allBoard

  /* ---------- widgets the role may see ---------- */
  const allowed = useCallback((w: WidgetCfg) => {
    const need = kindDef(w.kind)?.need
    return need === 'sales' ? seeSalesValue : need === 'finance' ? seeFin : need === 'stockValue' ? seeStockValue : need === 'stock' ? seeInv : need === 'purchase' ? seePO : need === 'checks' ? SERVER && seeFin : need === 'reports' ? SERVER && can('reports', 'view') : true
  }, [seeSalesValue, seeFin, seeStockValue, seeInv, seePO, can])
  const allWidgets = tab === 'overview' ? layout.widgets : TAB_WIDGETS[tab]
  const seen = allWidgets.filter(w => !w.hidden && allowed(w))
  const foldWidgets = tab === 'overview' && !editing && seen.length > FIRST_WIDGETS
  const widgets = foldWidgets && !openAll.widgets ? seen.slice(0, FIRST_WIDGETS) : allWidgets

  /* ---------- edit mode: drag, keyboard moves, size and hide ---------- */
  const dragFrom = useRef<string | null>(null)
  // visible 3D (10 Dec): the header picture turns toward the pointer, the headline cards lean toward it
  const headRef = useRef<HTMLElement>(null), kpiRef = useRef<HTMLDivElement>(null)
  useHostTilt(headRef); useCardTilt(kpiRef, board.length > 0)
  const setWidgets = (fn: (ws: WidgetCfg[]) => WidgetCfg[]) => setDraft(d => (d ? { ...d, widgets: fn(d.widgets) } : d))
  const editCtl = (cfg: WidgetCfg, i: number, n: number) => !editing ? undefined : {
    on: true, index: i, count: n,
    move: (by: number) => setWidgets(ws => { const vis = ws.filter(w => !w.hidden && allowed(w)); const target = vis[i + by]; if (!target) return ws; return moveBy(ws, ws.findIndex(w => w.id === cfg.id), ws.findIndex(w => w.id === target.id) - ws.findIndex(w => w.id === cfg.id)) }),
    resize: (s: Size) => setWidgets(ws => ws.map(w => (w.id === cfg.id ? { ...w, size: s } : w))),
    hide: () => setWidgets(ws => ws.map(w => (w.id === cfg.id ? { ...w, hidden: true } : w))),
    dragStart: () => { dragFrom.current = cfg.id },
    dragOver: () => {},
    drop: () => { const a = dragFrom.current; dragFrom.current = null; if (!a || a === cfg.id) return; setWidgets(ws => { const fi = ws.findIndex(w => w.id === a), ti = ws.findIndex(w => w.id === cfg.id); return moveBy(ws, fi, ti - fi) }) },
    configure: () => setConfigId(cfg.id),
  }
  const startEdit = () => { setDraft(structuredClone(layout)); setSel(null) }
  const cancelEdit = () => { setDraft(null); setConfigId(null) }
  const saveEdit = async () => {
    if (!draft) return
    setSaving(true)
    try { await saveLayout(data.company.name, user.id, draft); setSaved(draft); setDraft(null); setConfigId(null); showAll(); toast('ok', tr('Your Home layout is saved.')) }
    catch { toast('err', tr('Your Home layout could not be saved. Your changes are still here; try again.')) }
    finally { setSaving(false) }
  }
  const restoreDefault = async () => {
    setSaving(true)
    try { await clearLayout(data.company.name, user.id); setSaved(null); setDraft(null); setConfigId(null); toast('ok', tr('Home is back to the default layout for your role.')) }
    catch { toast('err', tr('The default layout could not be restored. Try again.')) }
    finally { setSaving(false) }
  }

  const order = ORDER[focus] ?? ORDER.owner
  const buttons = viewOnly ? [] : SHORTCUTS.filter(s => opens(s.module, s.page))
    .sort((a, b) => (order.includes(a.id) ? order.indexOf(a.id) : 99) - (order.includes(b.id) ? order.indexOf(b.id) : 99)).slice(0, MAX_BUTTONS)
  // the wider views, each only when the user may open it: Company Insights and the role dashboard keep their place
  const more: { id: string; label: string; icon: ReactNode; go: () => void }[] = [
    ...(opens('reports', 'insights') ? [{ id: 'insights', label: 'Company Insights', icon: <BarChart3 size={16} />, go: () => navigate({ module: 'reports', page: 'insights' }) }] : []),
    ...(!SERVER && opens('reports', 'overview') ? [{ id: 'overview', label: 'My Dashboard', icon: <LayoutDashboard size={16} />, go: () => navigate({ module: 'reports', page: 'overview' }) }] : []),
    ...(opens('reports', 'report-hub') ? [{ id: 'library', label: 'Report Library', icon: <BarChart3 size={16} />, go: () => navigate({ module: 'reports', page: 'report-hub' }) }] : []),
    ...(shown('transactions') ? [{ id: 'transactions', label: 'All Transactions', icon: <ReceiptText size={16} />, go: () => navigate({ module: 'transactions', page: 'home' }) }] : []),
    ...(shown('masters') ? [{ id: 'masters', label: 'All Masters', icon: <Database size={16} />, go: () => navigate({ module: 'masters', page: 'home' }) }] : []),
  ]
  // a role given screens one by one starts here only what its rights on that very screen allow (28 Dec: such a role that
  // sells, buys and receives had no quick buttons at all); one that only views still has none
  const mayStart = (x: (typeof TRANSACTIONS)[number] | undefined) => !!x && !!x.create && can(x.create.perm[0], x.create.perm[1]) && opens(x.module, x.page)
    && (!viewOnly || screenCan(role.perms, screenKey(x.module, x.page), x.create.perm[1]))
  const quick = (QUICK[focus] ?? []).map(id => TRANSACTIONS.find(x => x.id === id)).filter(mayStart).slice(0, 4)
  const quickMore = (QUICK_MORE[focus] ?? []).filter(id => !quick.some(q => q!.id === id)).map(id => TRANSACTIONS.find(x => x.id === id)).filter(mayStart)
  // on a phone the header shows the first start; the others open the More list, so none is lost
  const onBar = phone ? quick.slice(0, 1) : quick
  const inMore = phone ? [...quick.slice(1), ...quickMore] : quickMore
  const [moreOpen, setMoreOpen] = useState(false)
  const moreRef = useRef<HTMLDivElement>(null)
  const moreListRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (!moreOpen) return
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!moreRef.current?.contains(t) && !moreListRef.current?.contains(t)) setMoreOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMoreOpen(false); moreRef.current?.querySelector<HTMLButtonElement>('.hd-more-btn')?.focus() } }
    // the list floats over the page, so it closes when the page scrolls or the window changes size
    const gone = (e: Event) => { if (!moreListRef.current?.contains(e.target as Node)) setMoreOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    window.addEventListener('scroll', gone, true); window.addEventListener('resize', gone)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', gone, true); window.removeEventListener('resize', gone) }
  }, [moreOpen])
  // keep the opened list inside the screen (on a phone the More button can sit at either edge)
  // the header clips what overflows it, so the list is drawn over the page, just under More, and kept inside the screen
  useLayoutEffect(() => {
    const ul = moreListRef.current, btn = moreRef.current?.querySelector<HTMLElement>('.hd-more-btn')
    if (!moreOpen || !ul || !btn) return
    const b = btn.getBoundingClientRect(), w = document.documentElement.clientWidth, pad = 8, lw = ul.offsetWidth
    const rtl = document.documentElement.dir === 'rtl'
    const left = Math.min(Math.max(pad, rtl ? b.right - lw : b.left), w - lw - pad)
    // below More when it fits, otherwise on whichever side has more room, scrolling inside if it is still too tall
    ul.style.maxHeight = ''
    const vh = document.documentElement.clientHeight, h = ul.offsetHeight, below = vh - b.bottom - 6 - pad, above = b.top - 6 - pad
    const up = h > below && above > below, room = Math.max(120, up ? above : below)
    ul.style.maxHeight = `${Math.round(room)}px`
    ul.style.top = `${Math.round(up ? b.top - 6 - Math.min(h, room) : b.bottom + 6)}px`; ul.style.left = `${Math.round(left)}px`
    ul.querySelector<HTMLButtonElement>('button')?.focus()
  }, [moreOpen])
  // inside the list: up and down move between the starts; Tab past either end closes it and carries on from More
  const moreKeys = (e: React.KeyboardEvent<HTMLUListElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    const btn = moreRef.current?.querySelector<HTMLButtonElement>('.hd-more-btn')
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus() }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1]?.focus() }
    else if (e.key === 'Tab' && ((!e.shiftKey && i === items.length - 1) || (e.shiftKey && i === 0))) { setMoreOpen(false); btn?.focus(); if (e.shiftKey) e.preventDefault() }
  }
  const kpiCols = tab !== 'overview' && board.length % 3 === 0 ? 'kpis-3' : board.length === 5 ? 'kpis-5' : board.length >= 4 ? 'kpis-4' : `kpis-${Math.max(1, board.length)}`
  const classic = SERVER && can('reports', 'view')
    ? <DashEmbed.Provider value={true}><HomeAttention.Provider value={layout.widgets.some(w => w.kind === 'attention' && !w.hidden && allowed(w))}><Suspense fallback={<ChartLoading />}><Overview /></Suspense></HomeAttention.Provider></DashEmbed.Provider> : null
  const anyWidget = widgets.some(w => !w.hidden && allowed(w))
  const company = data.company.name
  const customize = !editing && tab === 'overview' ? <button type="button" className="hd-customize" onClick={startEdit} data-testid="home-customize"><SlidersHorizontal size={15} aria-hidden /> {tr('Customize home')}</button> : null

  return (
    <div className={cx('overview home-page hd hd-calm', editing && 'hd-editing')} data-testid="home-page">
      <header className="hd-head hd-has-scene" aria-label={tr('Home')} ref={headRef}>
        <HomeScene />
        <div className="hd-head-main">
          <div className="hd-hello"><Greeting /><span className="hd-org" data-testid="home-org">{company}</span></div>
          <h1 className="hd-title">{tr('Home')}</h1>
          <div className="hd-context">
            <ScopeBadge branch={false} />
            <label className="hd-period"><span>{tr('Period')}</span>
              <select value={isCustomPeriod(period) ? 'custom' : period} onChange={e => setPeriod(e.target.value === 'custom' ? customPeriod(range.from, range.to) : e.target.value as HomePeriod)} data-dflt={starterLayout(focus).period} data-testid="home-period">
                {HOME_PERIODS.map(p => <option key={p.id} value={p.id}>{tr(p.label)}</option>)}<option value="custom">{tr('Custom dates')}</option>
              </select></label>
            {isCustomPeriod(period) ? <CustomDates className="hd-custom" from={range.from} to={range.to} onChange={(a, b) => setPeriod(customPeriod(a, b))} testid="home-custom" />
              : <span className="hd-dates num" data-testid="home-dates">{fmtRange(range.from, range.to)}</span>}
            <span className="hd-refresh" data-testid="home-refreshed"><span className="hd-loaded">{longDate()} · {tr('Figures loaded')} {clock(loadedAt)}</span> <Ago at={loadedAt} />
              {phone && customize}<RefreshRound testid="home-refresh" /></span>
          </div>
        </div>
        <div className="hd-actions">
          {onBar.map(x => <button key={x!.id} type="button" className="hd-quick" onClick={() => openDrawer(x!.create!.spec)} data-testid={`home-quick-${x!.id}`}><Plus size={15} aria-hidden /> {x!.create!.label ? tr(x!.create!.label) : newLabel(x!.label)}</button>)}
          {inMore.length > 0 && <div className="hd-qmore" ref={moreRef}>
            <button type="button" className="hd-quick hd-more-btn" aria-expanded={moreOpen} aria-controls="hd-more-list" onClick={() => setMoreOpen(o => !o)} data-testid="home-quick-more"><Plus size={15} aria-hidden /> {tr('More')}<ChevronDown size={14} aria-hidden /></button>
            {moreOpen && createPortal(<ul id="hd-more-list" ref={moreListRef} className="hd-more-list" aria-label={tr('More ways to start')} onKeyDown={moreKeys} data-testid="home-quick-more-list">
              {inMore.map(x => <li key={x!.id}><button type="button" onClick={() => { setMoreOpen(false); openDrawer(x!.create!.spec) }} data-testid={`home-quick-more-${x!.id}`}>{tr(MORE_LABEL[x!.id] ?? (x!.create!.label ?? newLabel(x!.label)))}<span className="muted small">{tr(x!.blurb)}</span></button></li>)}
            </ul>, document.body)}
          </div>}
          {!phone && customize}
        </div>
      </header>
      {!editing && (tabs.length > 1 || search) && <div className="hd-bar">
      {tabs.length > 1 && <div className="seg hd-tabs" role="tablist" aria-label={tr('Home views')} data-testid="home-tabs"
        onKeyDown={e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault(); const i = tabs.findIndex(x => x.id === tab), rtl = getLang() === 'ar' ? -1 : 1, n = tabs[(i + d * rtl + tabs.length) % tabs.length]; setTab(n.id); e.currentTarget.querySelector<HTMLElement>(`[data-tab="${n.id}"]`)?.focus() }}>
        {tabs.map(x => <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} tabIndex={tab === x.id ? 0 : -1} className={cx('seg-btn', tab === x.id && 'on')} onClick={() => setTab(x.id)} data-tab={x.id} data-testid={`home-tab-${x.id}`} aria-label={tr(x.label)}>{x.icon} {tr(phone ? x.short : x.label)}</button>)}
      </div>}
      {search && <div className="home-search-wrap">{search}</div>}
      </div>}
      <TransferRequestsWaiting compact />
      {/* BR-104 stage 3: the signed-in person's own drafts not yet submitted */}
      <MyPostingDrafts />

      {editing && draft && <div className="hd-editbar" role="region" aria-label={tr('Customize home')} data-testid="home-editbar">
        <span><b>{tr('Customize home')}</b> · {tr('Drag widgets, or use the arrows and size on each. Changes show here and are kept only when you save.')}</span>
        <span className="hd-editbar-btns">
          <button type="button" className="btn" onClick={restoreDefault} disabled={saving} data-testid="home-restore">{tr('Restore default')}</button>
          <button type="button" className="btn" onClick={cancelEdit} disabled={saving} data-testid="home-cancel">{tr('Cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={saveEdit} disabled={saving} data-testid="home-save">{tr(saving ? 'Saving…' : 'Save layout')}</button>
        </span>
      </div>}

      {board.length > 0 && <section aria-labelledby="home-kpi-h" className="home-sec">
        <div className="hd-sec-head"><h2 id="home-kpi-h" className="home-h">{tr('At a glance')}</h2>
          {sel && <span className="hd-note" data-testid="home-kpi-note">{tr('These cards show the whole period and scope; the selection filters the charts below.')}</span>}</div>
        <div className={`kpis home-kpis hd-kpis ${kpiCols}`} data-testid="home-kpis" ref={kpiRef}>{board.map((x, i) => <Fragment key={x.c.key}><KpiCard c={x.c} rich={i < RICH.length} theme={(x.cfg.theme && x.cfg.theme !== 'auto' ? x.cfg.theme : i < RICH.length ? RICH[i] : x.c.tone === 'red' || x.c.tone === 'amber' ? 'amber' : x.c.tone === 'navy' ? 'navy' : x.c.tone === 'green' ? 'teal' : 'blue') as CardTheme} /></Fragment>)}</div>
        {foldKpis && <button type="button" className="hd-fold" aria-expanded={openAll.kpis} onClick={() => flip('kpis')} data-testid="home-fold-kpis"><ChevronDown size={16} aria-hidden /> {tr(openAll.kpis ? 'Show fewer figures' : 'Show more figures')}{!openAll.kpis && ` (${allBoard.length - FIRST_KPIS})`}</button>}
      </section>}

      {(anyWidget || editing) && <section aria-labelledby="home-an-h" className="home-sec">
        <div className={cx('hd-sec-head', sel && 'has-sel')}><h2 id="home-an-h" className="home-h">{tr(tab === 'overview' ? 'Business overview' : TABS.find(x => x.id === tab)!.label)}</h2>
          {layoutState === 'error' && <span className="hd-note">{tr('Your saved layout could not be read; showing the default for your role.')}</span>}
          {sel && <div className="hd-selbar" role="status" data-testid="home-selection">
            <span>{tr('Selected')}: <b>{tr(SEL_LABEL[sel.dim])}: {sel.label}</b></span>
            <button type="button" className="hd-clear" onClick={() => setSel(null)} data-testid="home-clear-selection"><X size={14} aria-hidden /> {tr('Clear selection')}</button>
          </div>}
        </div>
        <Suspense fallback={<div className="hd-grid hd-grid-loading" aria-busy="true" role="progressbar" aria-label={tr('Loading charts')}>{widgets.filter(w => !w.hidden && allowed(w)).map(w => <div key={w.id} className={`hw hw-${w.size} hw-skeleton`} />)}</div>}>
          <HomeDash key={tab} scope={scope} range={range} sel={sel} setSel={setSel} from={from} widgets={widgets} edit={editCtl} allowed={allowed} classic={classic} people={peopleForDash} />
        </Suspense>
        {foldWidgets && <button type="button" className="hd-fold" aria-expanded={openAll.widgets} onClick={() => flip('widgets')} data-testid="home-fold-widgets"><ChevronDown size={16} aria-hidden /> {tr(openAll.widgets ? 'Show fewer charts' : 'Show more charts')}{!openAll.widgets && ` (${seen.length - FIRST_WIDGETS})`}</button>}
      </section>}

      {tab === 'overview' && buttons.length > 0 && <section aria-labelledby="home-go-h" className="home-sec">
        <h2 id="home-go-h" className="home-h">{tr('Go to')}</h2>
        <div className="home-tiles" data-testid="home-tiles">
          {buttons.map(s => <button key={s.id} className={`home-tile tone-${s.tone}`} title={tr(s.sub)} onClick={() => navigate({ module: s.module, page: s.page })} data-testid={`home-go-${s.id}`}>
            <span className="home-tile-icon" aria-hidden>{s.icon}</span><b>{tr(s.label)}</b><span className="home-tile-sub">{tr(s.sub)}</span>
          </button>)}
        </div>
      </section>}
      {tab === 'overview' && more.length > 0 && <nav className="home-more" aria-label={tAria('More')} data-testid="home-more">
        {more.map(m => <button key={m.id} className="btn btn-ghost" onClick={m.go} data-testid={`home-more-${m.id}`}>{m.icon} {tr(m.label)}</button>)}
      </nav>}

      {editing && draft && <Suspense fallback={null}>
        <CustomizePanel layout={draft} setLayout={setDraft} cards={cards.map(c => ({ id: c.key, label: c.label }))} allowed={allowed} configId={configId} setConfigId={setConfigId}
          onStarter={(st: Starter) => setDraft({ ...starterLayout(st), period: draft.period })} onClose={cancelEdit} onSave={saveEdit} saving={saving} maxKpis={MAX_KPIS} />
      </Suspense>}
    </div>
  )
}
export type { ThemeId }
