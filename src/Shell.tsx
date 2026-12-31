import { bestHit, byRank } from './lib/searchRank'
import { barcodesOf } from './lib/barcodes'
import { TaskCount } from './components/TaskCount'
import { RefreshRound } from './components/ListTools'
import { TallyKeys } from './components/TallyKeys'
import { GridKeys } from './components/GridKeys'
import { itemCatPath } from './lib/catalogue'
import { FieldHelp } from './components/FieldHelp'
import { FIELD_HELP } from './lib/help/fields'
import { CompanyLogo } from './components/LogoField'
import { OrgSwitcher } from './components/Tenancy'
import { AiBadge, AI_PAGES } from './components/AiBadge'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { TriangleAlert, Database, LayoutGrid, BarChart3, Gauge, Percent, Truck, Boxes, ShoppingCart, BadgeDollarSign, Landmark, Users, Building2, Settings, ChevronsLeft, ChevronsRight, Search, Plus, Presentation, Pin, Bookmark, ChevronDown, PanelLeft, PanelTop, Home, ChevronRight, Moon, Sun, Languages, Menu, ScanLine, Rows3, Rows4, LogOut, Compass, ArrowLeftRight, IdCard, Eye, EyeOff, PencilLine, FolderKanban, Factory, BookOpen, ReceiptText, X, ArrowLeft, CalendarDays, RotateCcw } from 'lucide-react'
import { Notifications } from './components/Notifications'
import { companyHidesPage, editionHidesPage, isAdvanced, serverLacksPage } from './lib/industry'
import { DEFAULT_FONT, FONTS, loadAllFonts } from './lib/fonts'
import { useApp, MODULES, SHORTCUTS, QUICK_ACTIONS, moduleById, menuSections, SIMPLE_SECTIONS, defaultPrefs, type DrawerSpec } from './lib/store'
import type { ModuleId } from './lib/types'
import { cx, fmtDate, newLabel } from './lib/util'
import { api, SERVER } from './lib/server'
import type { SearchGroup } from './lib/server'
import { masterById, masterOf, isMasterPage, isMasterGroup, MASTER_GROUPS } from './lib/masters'
import { masterCreate } from './pages/Masters'
import { LIBRARY, REPORT_PAGE_GROUP } from './reports/reportBuilder'
import { TRANSACTIONS, REPORT_GROUPS, TX_GROUPS } from './lib/transactions'
import { insideOf } from './lib/oneHome'
import { START_HERE, areaOf, entryKey, shownAreas, type ReportMenuAccess, type ReportMenuEntry, type ShownArea } from './lib/reportMenu'
import { misView, openMisView, setLibraryTab } from './reports/mis/catalog'
import type { Route } from './lib/store'
import { roleOpensDrawer, isScreenBased } from './lib/screens'
import { findItem } from './drawers/common'
import { factorOf, findByCode } from './lib/units'
import { t, t as tr, tRole, tAttr } from './lib/i18n'
import { useBackLayer } from './lib/backLayer'
import { clearTrail, goBack, previousScreen, useBackTrail } from './lib/backTrail'
import { RecentButton, useRecordRecent } from './components/Recent'
import { LogoMark, Tagline, Wordmark } from './components/Art'
import { DemoGuide } from './components/DemoGuide'
import { HelpButton } from './components/Help'
import { InstallAppItem, InstallSteps } from './components/InstallApp'
import { ReportShare, isReportPage, opensFull } from './components/ReportShare'
import { leaveFull, openFull } from './components/FullView'
import { QuickActions } from './components/QuickActions'
import { FindProcess } from './components/FindProcess'
import { useNotFoundShown } from './lib/notFound'
import { customerStage } from './lib/partyStage'
import { closesMenu, menuBarStep, menuItemStep } from './lib/menuKeys'
export { DemoGuide }

export const MODULE_ICON: Record<ModuleId, React.ReactNode> = {
  reports: <BarChart3 size={19} />, inventory: <Boxes size={19} />, procurement: <ShoppingCart size={19} />, sales: <BadgeDollarSign size={19} />,
  finance: <Landmark size={19} />, crm: <Users size={19} />, hr: <IdCard size={19} />, projects: <FolderKanban size={19} />, manufacturing: <Factory size={19} />, transactions: <ReceiptText size={19} />, masters: <Database size={19} />, branches: <Building2 size={19} />, settings: <Settings size={19} />,
}
/** Icons for the Masters and Transactions areas in the wide top menu (menu restyle 9 Dec). */
const GROUP_ICON: Record<string, React.ReactNode> = {
  sales: <BadgeDollarSign size={17} />, purchase: <ShoppingCart size={17} />, inventory: <Boxes size={17} />, finance: <Landmark size={17} />,
  hr: <IdCard size={17} />, production: <Factory size={17} />, crm: <Users size={17} />, general: <LayoutGrid size={17} />,
}
interface MegaGroup { id: string; label: string; open: boolean; count: number; testid: string; head: React.ReactNode; all?: React.ReactNode; items: React.ReactNode; onOpen: () => void }
/**
 * The areas of Masters and Transactions. In the side menu and on phones each area opens in place, as before. In the top
 * menu (menu restyle 9 Dec, after the user's Hostinger reference) the panel is wide: the areas sit in a rail on the left
 * with their number of screens, and the open area's screens fill the right, each with its one-line description. With no
 * area open the right side shows what can be started from there (idle); it no longer repeats the areas as cards, which
 * listed every area twice (UAT review 11 Dec). Same buttons, test ids, eyes and permissions in both.
 */
function MegaGroups({ variant, top, groups, aside, idle }: { variant: 'sb' | 'tn'; top: React.ReactNode; groups: MegaGroup[]; aside?: (sel?: MegaGroup) => React.ReactNode; idle?: React.ReactNode }) {
  if (variant === 'sb') return <>{top}{groups.map(g => <div key={g.id} className={cx('msub', g.open && 'open')} data-testid={g.testid}>{g.head}
    {g.open && <div className="msub-list" role="group" aria-label={g.label}>{g.all}{g.items}</div>}</div>)}</>
  const sel = groups.find(g => g.open)
  const side = aside?.(sel)
  return <div className="tn-mega">
    <div className="tn-rail">{top}{groups.length > 0 && <div className="tn-rail-sep" aria-hidden />}
      {groups.map(g => <div key={g.id} className={cx('msub', g.open && 'open')} data-testid={g.testid}>{g.head}</div>)}</div>
    <div className="tn-pane">
      {sel ? <>
        <div className="tn-pane-head"><span className="tn-pane-title">{GROUP_ICON[sel.id]}{t(sel.label)}</span>{sel.all}</div>
        <div className="msub-list tn-grid" role="group" aria-label={t(sel.label)}>{sel.items}</div>
      </> : <div className="tn-idle" data-testid="tn-idle">{idle}</div>}
    </div>
    {side && <aside className="tn-aside" data-testid="tn-aside">{side}</aside>}
  </div>
}
/** One line under each Reports and Settings screen in the wide menu (10 Dec: Reports and Settings get the same panel as Masters and Transactions). */
const PAGE_BLURB: Record<string, string> = {
  'reports:report-hub': 'Every report in one place, by area, with search.', 'reports:report-explorer': 'Folders of reports on one side, the full report beside them.', 'reports:my-dashboards': 'Your own dashboards: pick widgets, colours and layout.', 'reports:mis': 'Sales, margin, profit, cash and stock for the period.',
  'reports:profitability': 'Margin by item, customer, salesman and branch.', 'reports:insights': 'What changed and what needs you, in charts.',
  'reports:sales-reports': 'Pick a sales report: summary or detailed, filtered.', 'reports:category-brand': 'Sales, profit and stock by category, brand, family or attribute.', 'reports:sales-performance': 'Salesmen against target, month by month.',
  'reports:sales-margin': 'Revenue, cost and gross margin by invoice line.', 'reports:stock-valuation': 'Quantity and value on hand at each location.',
  'finance:financial-statements': 'Trial balance, P&L, balance sheet, cash flow, cost centres and budget, as tabs.',
  'reports:receivables-aging': 'What customers owe, by how overdue it is.', 'reports:library': 'The full list of reports.', 'reports:low-stock': 'Locations below the reorder level.', 'reports:stock-status': 'On hand, committed, available, back order, in transit and on order per item.',
  'reports:overview': 'Key figures and charts on one page.', 'reports:approvals': 'Every approval in one list: yours to decide, sent, returned and done.', 'reports:help': 'How each screen works, step by step.',
  'reports:builder': 'Make your own report: rows, columns, totals and charts.', 'reports:assist': 'Ask a question about your books in plain words.',
  'reports:ledger': 'Every stock movement, with opening and closing quantity.', 'reports:in-transit': 'Transfers dispatched but not yet received, and imports billed but not yet received.',
  'reports:procurement-status': 'Orders, receipts and bills, and what is still open.', 'reports:stock-aging': 'How long stock has been sitting, by age band.',
  'settings:company': 'Name, logo, TRN, address and the look of documents.', 'settings:organization': 'Companies in the group and your plan.',
  'settings:users': 'Who can sign in, their role and branches.', 'settings:controls': 'Credit limits, negative stock, prices and approvals.',
  'settings:import': 'Bring in items, customers, suppliers and balances.', 'settings:navigation': 'Which menus and screens each person sees.',
  'settings:print-templates': 'Your own design for invoices, quotations and every other document.',
  'settings:custom-fields': 'Your own fields on items, customers and documents.', 'settings:workflows': 'Approval steps and automatic actions.', 'settings:process': 'Steps, approvals and rules of sales, purchase and transfers, per company, branch or department.',
  'settings:api': 'Keys and webhooks for other systems.', 'settings:web-shop': 'Stock and orders with your WooCommerce shop.',
  'settings:whatsapp': 'Send invoices, statements and reminders on WhatsApp.', 'settings:assist': 'Which smart alerts run, and the paid AI Ask with its monthly limit.', 'settings:country': 'VAT, e-invoicing and the rules of your country.',
  'settings:audit': 'Who changed what, and when.', 'settings:deleted': 'Chains of documents the Owner deleted, and why.', 'settings:demo': 'Load or clear the sample company.', 'settings:danger': 'Factory reset of a test company. Owner only.',
}
/** Every screen of a module menu has its line too (13 Dec, "every menu the same as the four menus"): the description it has
 *  in Transactions, else the one it has in the Report Library, so the same screen reads the same in every menu. */
const libraryWhat = (id: ModuleId, pid: string) => LIBRARY.flatMap(a => a.reports).find(e => 'page' in e.target && e.target.page[0] === id && e.target.page[1] === pid)?.what
const pageBlurb = (id: ModuleId, pid: string) => PAGE_BLURB[`${id}:${pid}`] ?? (id === 'reports' && REPORT_GROUPS.some(g => g.id === pid) ? 'Every report in this area.'
  : id === 'reports' || id === 'settings' ? '' : TRANSACTIONS.find(x => x.module === id && x.page === pid)?.blurb ?? libraryWhat(id, pid) ?? '')
/** Settings in the wide menu, by kind; a screen not listed here shows under More settings. */
const SETTINGS_GROUPS: { id: string; label: string; pages: string[] }[] = [
  // UAT check 11 Dec: Sample Data (load or clear) sat beside Company Profile; it now sits with the other data tools
  { id: 'set-company', label: 'Company', pages: ['company', 'organization', 'country'] },
  { id: 'set-people', label: 'People & access', pages: ['users', 'navigation', 'audit', 'deleted'] },
  { id: 'set-rules', label: 'Rules & forms', pages: ['controls', 'print-templates', 'custom-fields', 'workflows', 'process', 'assist'] },
  { id: 'set-connect', label: 'Connections & data', pages: ['import', 'api', 'web-shop', 'whatsapp'] },
  // review 11 Dec, batch 6: Sample Data and Factory reset sit apart from everyday settings, Owner only
  { id: 'set-data', label: 'Data tools', pages: ['demo', 'danger'] },
]
const SETTINGS_ICON: Record<string, React.ReactNode> = { 'set-company': <Building2 size={15} aria-hidden />, 'set-people': <Users size={15} aria-hidden />, 'set-rules': <ReceiptText size={15} aria-hidden />, 'set-connect': <ArrowLeftRight size={15} aria-hidden />, 'set-data': <TriangleAlert size={15} aria-hidden />, 'set-more': <Settings size={15} aria-hidden /> }
type PanelPage = { id: string; label: string }
/**
 * The Settings menu as a wide panel, like Masters and Transactions: sections on the left, the open section's screens with
 * a line each in the middle, shortcuts on the right; it opens on All settings. (Reports has its own panel, ReportsMenu.)
 * Edit menu keeps the plain list with its eyes.
 */
function PagePanel({ id, pages, here, go }: { id: 'settings'; pages: PanelPage[]; here: string | null; go: (r: Route) => void }) {
  type Sec = { id: string; label: string; title: string; list: PanelPage[]; testid: string; icon: React.ReactNode }
  const known = SETTINGS_GROUPS.flatMap(g => g.pages)
  const rest = pages.filter(p => !known.includes(p.id))
  const secs: Sec[] = [...SETTINGS_GROUPS.map(g => ({ id: g.id, label: g.label, title: g.label, list: g.pages.map(x => pages.find(p => p.id === x)).filter((p): p is PanelPage => !!p), testid: `snav-${g.id.slice(4)}`, icon: SETTINGS_ICON[g.id] })),
    ...(rest.length ? [{ id: 'set-more', label: 'More settings', title: 'More settings', list: rest, testid: 'snav-more', icon: SETTINGS_ICON['set-more'] }] : [])].filter(g => g.list.length > 0)
  const [sel, setSel] = useState<string>('all')
  const cur = secs.find(x => x.id === sel)
  const item = (p: PanelPage) => {
    const blurb = pageBlurb(id, p.id)
    return <Fragment key={p.id}>
      <button className={cx('tn-page', 'msub-item', here === p.id && 'active')} aria-current={here === p.id ? 'page' : undefined} onClick={() => go(pageRoute(id, p.id))} data-testid={`pnav-${id}-${p.id}`}>
        <span className="tn-item-name">{t(p.label)}{AI_PAGES.has(`${id}:${p.id}`) && <AiBadge />}</span>{blurb && <small className="tn-blurb" aria-hidden>{t(blurb)}</small>}</button></Fragment>
  }
  const railBtn = (key: string, label: string, testid: string, icon: React.ReactNode, n?: number) =>
    <div key={key} className={cx('msub', sel === key && 'open')}><button type="button" className="tn-railbtn msub-head" aria-expanded={sel === key} onClick={() => setSel(key)} data-testid={testid}>
      {icon}<span className="msub-label">{t(label)}</span>{n != null && <b className="tn-rail-n">{n}</b>}<ChevronRight size={13} className="msub-chev" aria-hidden /></button></div>
  const shortcuts = ['users', 'company', 'controls'].map(x => pages.find(p => p.id === x)).filter((p): p is PanelPage => !!p)
  // PF8-002: only the ones the open section does not already list, so no screen has two links side by side
  const quick = shortcuts.filter(p => sel !== 'all' && !cur?.list.some(x => x.id === p.id))
  const group = (x: Sec) => <Fragment key={x.id}><div className="tn-pane-head"><span className="tn-pane-title">{x.icon}{t(x.title)}</span></div>
    <div className="msub-list tn-grid" role="group" aria-label={t(x.title)}>{x.list.map(item)}</div></Fragment>
  return <div className="tn-mega">
    <div className="tn-rail">
      {railBtn('all', 'All settings', 'snav-all', <LayoutGrid size={15} aria-hidden />, pages.length)}
      {secs.map(x => railBtn(x.id, x.label, x.testid, x.icon, x.list.length))}
    </div>
    <div className="tn-pane">
      {sel === 'all' ? secs.map(group) : cur && group(cur)}
    </div>
    {quick.length > 0 && <aside className="tn-aside" data-testid="tn-aside">
      <div className="tn-aside-title">{t('Most used')}</div>
      {quick.map(p => <button key={p.id} type="button" className="tn-aside-row" onClick={() => go(pageRoute(id, p.id))} data-testid={`saside-${p.id}`}><span>{t(p.label)}</span><ChevronRight size={14} aria-hidden /></button>)}
    </aside>}
  </div>
}
const AREA_ICON: Record<string, React.ReactNode> = {
  overview: <LayoutGrid size={15} aria-hidden />, sales: <BadgeDollarSign size={15} aria-hidden />, profit: <Percent size={15} aria-hidden />, purchasing: <Truck size={15} aria-hidden />,
  stock: <Boxes size={15} aria-hidden />, finance: <Landmark size={15} aria-hidden />, hr: <IdCard size={15} aria-hidden />,
}
const START_ICON: Record<string, React.ReactNode> = { mis: <Gauge size={18} aria-hidden />, profitability: <Percent size={18} aria-hidden />, 'my-dashboards': <LayoutGrid size={18} aria-hidden /> }
/** The Reports menu's areas as this user sees them: only what they may open (the same rules as the Report Library). */
function useReportAreas(edit?: boolean) {
  const app = useApp()
  const co = app.data.company
  // Edit menu lists hidden screens too, greyed with their eye shut, so they can be shown again
  const pagesOf = (m: ModuleId) => edit ? app.allPagesOf(m) : app.pagesOf(m)
  const rep = pagesOf('reports')
  const has = (p: string) => rep.some(x => x.id === p)
  const ok = (m: ModuleId) => app.available(m) && app.can(m, 'view')
  const financeOk = ok('finance')
  const may: ReportMenuAccess = {
    page: (m, p) => m === 'reports' ? has(p) : ok(m) && !editionHidesPage(co, m, p) && !serverLacksPage(m, p) && pagesOf(m).some(x => x.id === p),
    mis: id => has('profitability') && (ok('sales') || financeOk) && (!misView(id)?.finance || financeOk),
    group: has,
  }
  const areas = shownAreas(may)
  const label = (e: ReportMenuEntry) => e.label ?? ('mis' in e.target ? misView(e.target.mis)?.name ?? e.target.mis
    : app.allPagesOf(e.target.page[0]).find(x => x.id === (e.target as { page: [ModuleId, string] }).page[1])?.label ?? e.target.page[1])
  const blurb = (e: ReportMenuEntry) => 'mis' in e.target ? misView(e.target.mis)?.what ?? '' : pageBlurb(e.target.page[0], e.target.page[1])
  const pageLabel = (p: string) => rep.find(x => x.id === p)?.label ?? p
  const rp = app.route.page ?? app.defaultPage(app.route.module)
  return { areas, rep, start: START_HERE.filter(has), label, blurb, pageLabel, more: has('report-hub'), hereArea: areaOf(app.route.module, rp), hereKey: `${app.route.module}:${rp}` }
}
/**
 * The Reports menu (UAT review 11 Dec, "Reports menu"): one Start here row of three pinned dashboards, then seven areas
 * named as the Report Library's tabs (Overview, Sales and customers, Profit, Purchasing, Stock, Finance and VAT, HR and
 * Projects). Each area lists the four or five reports people open most, then More in this area, which opens that area's
 * tab in the Library, and the area's own page of every report. Every screen the old menu listed is still in it.
 * tn: the wide top menu (areas in a rail, the open one on the right); sb: the side menu and phones (areas open in place);
 * list: the All menus layout (every area under its heading).
 */
function ReportsMenu({ variant, go, views = [], onView, showHome, edit }: { variant: 'tn' | 'sb' | 'list'; go: (r: Route) => void; views?: { id: string; name: string }[]; onView?: (id: string) => void; showHome?: boolean; edit?: MenuEdit }) {
  const r = useReportAreas(!!edit)
  const [sel, setSel] = useState<string | null>(null)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  // Edit menu only: the Reports screens that sit in no area (Home, Approvals, Help…) under one more area, so each keeps its eye
  const OTHER = 'other'
  const inAreas = new Set([...r.start, ...r.areas.flatMap(a => [...a.groups, ...a.entries.flatMap(e => 'page' in e.target && e.target.page[0] === 'reports' ? [e.target.page[1]] : [])])])
  const other = edit ? r.rep.filter(p => !inAreas.has(p.id)) : []
  const areaKeys = (a: ShownArea): [ModuleId, string][] => [...a.entries.flatMap(e => 'page' in e.target ? [e.target.page] : []), ...a.groups.map(g => ['reports', g] as [ModuleId, string])]
  const cur = sel === OTHER && other.length ? undefined : r.areas.find(a => a.id === (sel ?? r.hereArea)) ?? r.areas[0]
  // a view of Profitability & Margins opens that screen at the view, as the Report Library does
  const run = (e: ReportMenuEntry) => { if ('mis' in e.target) { go({ module: 'reports', page: 'profitability' }); openMisView(e.target.mis) } else go({ module: e.target.page[0], page: e.target.page[1] }) }
  const more = (a: ShownArea) => { setLibraryTab(a.cat); go({ module: 'reports', page: 'report-hub' }) }
  const tn = variant !== 'sb'
  const item = tn ? 'tn-page' : 'sb-subitem'
  const entry = (e: ReportMenuEntry) => { const k = entryKey(e.target), here = r.hereKey === k, b = tn ? r.blurb(e) : ''
    const tid = 'mis' in e.target ? `pnav-mis-${e.target.mis}` : `pnav-${e.target.page[0]}-${e.target.page[1]}`
    const btn = <button key={k} className={cx(item, 'msub-item', here && 'active')} aria-current={here ? 'page' : undefined} onClick={() => run(e)} data-testid={tid}>
      {tn ? <><span className="tn-item-name">{t(r.label(e))}{'page' in e.target && AI_PAGES.has(k) && <AiBadge />}</span>{b && <small className="tn-blurb" aria-hidden>{t(b)}</small>}</> : <>{t(r.label(e))}{'page' in e.target && AI_PAGES.has(k) && <AiBadge />}</>}</button>
    // Edit menu (13 Dec, "reports segregation" while editing): the same areas, an eye on each screen
    if (!edit || !('page' in e.target)) return btn
    const [m, pg] = e.target.page, off = edit.pageHidden(m, pg)
    return <div key={k} className={cx(tn ? 'tn-row' : 'sb-subrow', off && 'menu-off')}>{btn}<Eye_ hidden={off} label={r.label(e)} onClick={() => edit.togglePage(m, pg)} testid={`eye-${m}-${pg}`} /></div> }
  const eyeOf = (pg: string, label: string) => edit && <Eye_ hidden={edit.pageHidden('reports', pg)} label={label} onClick={() => edit.togglePage('reports', pg)} testid={`eye-reports-${pg}`} />
  const offR = (pg: string) => !!edit && edit.pageHidden('reports', pg)
  // the side menu and phones: the same eye beside a Reports screen while editing
  const withEye = (pg: string, label: string, b: React.ReactNode) => edit ? <div key={pg} className={cx(tn ? 'tn-row' : 'sb-subrow', offR(pg) && 'menu-off')}>{b}{eyeOf(pg, label)}</div> : b
  const foot = (a: ShownArea) => <div className={tn ? 'rmenu-foot' : 'rmenu-foot sb'} key={`${a.id}-foot`}>
    {r.more && <button type="button" className="rmenu-more" onClick={() => more(a)} data-testid={`rmore-${a.id}`}>{t('More in this area')} <ChevronRight size={14} aria-hidden /></button>}
    {a.groups.map(g => withEye(g, r.pageLabel(g), <button key={g} type="button" className="rmenu-group" onClick={() => go({ module: 'reports', page: g })} data-testid={`rgroup-${g}`}>{t(r.pageLabel(g))}</button>))}</div>
  const startRow = r.start.length > 0 && <div className={cx('rmenu-start', !tn && 'sb')} role="group" aria-label={t('Start here')} data-testid="rmenu-start">
    <div className={tn ? 'rmenu-start-title' : 'sb-subhead'}>{t('Start here')}</div>
    <div className="rmenu-start-row">{r.start.map(p => withEye(p, r.pageLabel(p), <button key={p} type="button" className={cx(tn ? 'rmenu-card' : 'sb-subitem', r.hereKey === `reports:${p}` && 'active')} onClick={() => go({ module: 'reports', page: p })} data-testid={`rstart-${p}`}>
      {tn && <span className="rmenu-card-icon">{START_ICON[p]}</span>}<span className="rmenu-card-text"><b>{t(r.pageLabel(p))}</b>{tn && <small>{t(pageBlurb('reports', p))}</small>}</span></button>))}</div></div>
  const saved = views.length > 0 && onView && <>
    <div className={tn ? 'tn-aside-title' : 'sb-subhead'}><Bookmark size={12} aria-hidden /> {t('Saved views')}</div>
    {views.map(v => <button key={v.id} className={tn ? 'tn-aside-row' : 'sb-subitem'} onClick={() => onView(v.id)} data-testid={`view-${v.name}`}><span>{v.name}</span></button>)}</>
  if (variant === 'list') return <>{startRow}{r.areas.map(a => <Fragment key={a.id}><div className="tn-sub" data-testid={`rarea-${a.id}`}>{t(a.label)}</div>{a.entries.map(entry)}{foot(a)}</Fragment>)}</>
  if (variant === 'sb') return <div className="rmenu-sb">
    {showHome && !edit && <button className={cx('sb-subitem', r.hereKey === 'reports:home' && 'active')} onClick={() => go({ module: 'reports', page: 'home' })}>{t('Home')}</button>}
    {startRow}
    {r.areas.map(a => { const o = open[a.id] ?? a.id === r.hereArea
      const keys = areaKeys(a), aOff = !!edit && keys.length > 0 && keys.every(([m, pg]) => edit.pageHidden(m, pg))
      return <div key={a.id} className={cx('msub', o && 'open')}>
        <div className={cx(edit && 'sb-subrow', aOff && 'menu-off')}><button className={cx('sb-subitem', 'msub-head', a.id === r.hereArea && 'here')} aria-expanded={o} onClick={() => setOpen(x => ({ ...x, [a.id]: !o }))} data-testid={`rarea-${a.id}`}>
          <ChevronRight size={13} className={cx('msub-chev', o && 'open')} aria-hidden /><span className="msub-label">{t(a.label)}</span></button>
          {edit && keys.length > 0 && <Eye_ hidden={aOff} label={a.label} onClick={() => edit.setGroupHidden(keys, !aOff)} testid={`eye-rarea-${a.id}`} />}</div>
        {o && <div className="msub-list" role="group" aria-label={t(a.label)}>{a.entries.map(entry)}{foot(a)}</div>}</div> })}
    {other.length > 0 && (() => { const o = !!open[OTHER]
      return <div className={cx('msub', o && 'open')}>
        <button className="sb-subitem msub-head" aria-expanded={o} onClick={() => setOpen(x => ({ ...x, [OTHER]: !o }))} data-testid="rarea-other">
          <ChevronRight size={13} className={cx('msub-chev', o && 'open')} aria-hidden /><span className="msub-label">{t('Other report screens')}</span></button>
        {o && <div className="msub-list" role="group" aria-label={t('Other report screens')}>{other.map(p => withEye(p.id, p.label, <button key={p.id} className="sb-subitem msub-item" onClick={() => go({ module: 'reports', page: p.id })} data-testid={`pnav-reports-${p.id}`}>{t(p.label)}</button>))}</div>}</div> })()}
    {saved}</div>
  // the wide top menu, laid out like Masters and Transactions (13 Dec request: "Reports menu also segregate same like
  // Transactions and Master"): Start here at the top of the rail where those menus have All Masters and All Transactions, the
  // seven areas under it with their counts, the open area's reports with a line each and "More in this area" beside its name,
  // and the area's own pages ("All … reports") on the right under In this area, where Masters lists its area's screens
  const inArea = cur && cur.groups.length > 0
  return <div className="tn-mega rmenu">
    <div className="tn-rail">
      {r.start.length > 0 && <div role="group" aria-label={t('Start here')} data-testid="rmenu-start">
        {r.start.map(p => <div key={p} className={cx('tn-row', offR(p) && 'menu-off')}><button type="button" className={cx('tn-page', 'rmenu-railstart', r.hereKey === `reports:${p}` && 'active')} onClick={() => go({ module: 'reports', page: p })} data-testid={`rstart-${p}`}>
          {START_ICON[p]}<span className="msub-label">{t(r.pageLabel(p))}</span></button>{eyeOf(p, r.pageLabel(p))}</div>)}</div>}
      {r.start.length > 0 && r.areas.length > 0 && <div className="tn-rail-sep" aria-hidden />}
      {r.areas.map(a => { const keys = areaKeys(a), aOff = !!edit && keys.length > 0 && keys.every(([m, pg]) => edit.pageHidden(m, pg))
        return <div key={a.id} className={cx('msub', cur?.id === a.id && 'open', edit && 'tn-row', aOff && 'menu-off')}><button type="button" className="tn-page msub-head" aria-expanded={cur?.id === a.id} onClick={() => setSel(a.id)} data-testid={`rarea-${a.id}`}>
        <ChevronRight size={13} className={cx('msub-chev', cur?.id === a.id && 'open')} aria-hidden />{AREA_ICON[a.id]}<span className="msub-label">{t(a.label)}</span><b className="tn-rail-n">{a.entries.length + a.groups.length}</b></button>
        {edit && keys.length > 0 && <Eye_ hidden={aOff} label={a.label} onClick={() => edit.setGroupHidden(keys, !aOff)} testid={`eye-rarea-${a.id}`} />}</div> })}
      {other.length > 0 && <div className={cx('msub', cur?.id === OTHER && 'open')}><button type="button" className="tn-page msub-head" aria-expanded={cur?.id === OTHER} onClick={() => setSel(OTHER)} data-testid="rarea-other">
        <ChevronRight size={13} className={cx('msub-chev', cur?.id === OTHER && 'open')} aria-hidden /><LayoutGrid size={15} aria-hidden /><span className="msub-label">{t('Other report screens')}</span><b className="tn-rail-n">{other.length}</b></button></div>}
    </div>
    <div className="tn-pane">
      {cur && <div data-testid={`rpane-${cur.id}`}>
        <div className="tn-pane-head"><span className="tn-pane-title">{AREA_ICON[cur.id]}{t(cur.label)}</span>
          {r.more && <div className="tn-all-row"><button type="button" className="tn-page msub-item tn-all rmenu-more" onClick={() => more(cur)} data-testid={`rmore-${cur.id}`}>{t('More in this area')}<ChevronRight size={14} aria-hidden /></button></div>}</div>
        <div className="msub-list tn-grid" role="group" aria-label={t(cur.label)}>{cur.entries.map(entry)}</div>
      </div>}
      {!cur && sel === OTHER && <div data-testid="rpane-other">
        <div className="tn-pane-head"><span className="tn-pane-title"><LayoutGrid size={15} aria-hidden />{t('Other report screens')}</span></div>
        <div className="msub-list tn-grid" role="group" aria-label={t('Other report screens')}>{other.map(p => <div key={p.id} className={cx('tn-row', offR(p.id) && 'menu-off')}>
          <button type="button" className="tn-page msub-item" onClick={() => go({ module: 'reports', page: p.id })} data-testid={`pnav-reports-${p.id}`}><span className="tn-item-name">{t(p.label)}</span>{pageBlurb('reports', p.id) && <small className="tn-blurb" aria-hidden>{t(pageBlurb('reports', p.id))}</small>}</button>{eyeOf(p.id, p.label)}</div>)}</div>
      </div>}
    </div>
    {(inArea || saved) && <aside className="tn-aside" data-testid="tn-aside">
      {inArea && <><div className="tn-aside-title">{t('In this area')}</div>
        {cur.groups.map(g => { const row = <button key={g} type="button" className="tn-aside-row rmenu-group" onClick={() => go({ module: 'reports', page: g })} data-testid={`rgroup-${g}`}><span>{t(r.pageLabel(g))}</span><ChevronRight size={14} aria-hidden /></button>
          return edit ? <div key={g} className={cx('tn-row', offR(g) && 'menu-off')}>{row}{eyeOf(g, r.pageLabel(g))}</div> : row })}</>}
      {saved}
    </aside>}
  </div>
}
/**
 * Every other top menu as the same wide panel (10 Dec, the user's ask: the "All menus" layout and Edit menu too): the
 * modules on the left with All open first, each module's screens in a grid on the right under its own heading (the module
 * name still opens its home). Rarely used screens stay folded under More, the eyes of Edit menu stay on every module and
 * screen, and every test id is the same as in the old list.
 */
function ModulesPanel({ mods, me, go, onView, onDone }: { mods: ModuleId[]; me: MenuEdit; go: (r: Route) => void; onView: (id: string) => void; onDone?: () => void }) {
  const app = useApp()
  const { route, views } = app
  const fold = useFold()
  // a menu of one module (HR & Payroll) keeps the rail too, with that module in it, so it has the same three columns as Masters
  const [sel, setSel] = useState<string>(mods.length > 1 ? 'all' : mods[0])
  const shown = sel === 'all' ? mods : mods.filter(m => m === sel)
  const railBtn = (key: string, label: string, testid: string, icon: React.ReactNode, n: number) =>
    <div key={key} className={cx('msub', sel === key && 'open')}><button type="button" className="tn-railbtn msub-head" aria-expanded={sel === key} onClick={() => setSel(key)} data-testid={testid}>
      {icon}<span className="msub-label">{t(label)}</span><b className="tn-rail-n">{n}</b><ChevronRight size={13} className="msub-chev" aria-hidden /></button></div>
  const pagesOf = (id: ModuleId) => menuPages(id, me.pages(id), app.prefs.menu === 'full')
  return <div className="tn-mega">
    {(mods.length > 1 || !me.editing) && <div className="tn-rail">
      {mods.length > 1 && railBtn('all', 'All', 'pnav-all', <LayoutGrid size={15} aria-hidden />, mods.reduce((n, m) => n + pagesOf(m).length, 0))}
      {mods.map(id => railBtn(id, moduleById(id).label, `pnav-mod-${id}`, MODULE_ICON[id], pagesOf(id).length))}
    </div>}
    <div className="tn-pane">
      {shown.map(id => {
        const m = moduleById(id)
        const modOff = me.editing && me.modHidden(id)
        const all = pagesOf(id)
        const here = curIn(route, app.defaultPage, id)
        // the Reports menu's areas, as in the Reports menu itself (UAT review 11 Dec); Edit menu keeps the plain list with its eyes
        const areas = id === 'reports' && !me.editing
        const f = me.editing || areas ? null : fold(id, all, here, true)
        const list = areas ? [] : f ? [...f.main, ...(f.shown ? f.more : [])] : all
        return <div key={id} className={cx('tn-pmod', modOff && 'menu-off')}>
          <div className="tn-pane-head"><span className="tn-row"><button className={cx('tn-mod', here !== null && 'active')} onClick={() => go({ module: id })}>{MODULE_ICON[id]}{t(m.label)}</button>
            {me.editing && m.optional && <Eye_ hidden={modOff} label={m.label} onClick={() => me.toggleMod(id)} testid={`eye-${id}`} />}</span></div>
          {!modOff && <div className="msub-list tn-grid" role="group" aria-label={t(m.label)}>
            {areas && <ReportsMenu variant="list" go={go} />}
            {list.map((p, pi, arr) => { const off = me.editing && me.pageHidden(id, p.id); const hd = reportHead(id, p.id, arr[pi - 1]?.id); const blurb = pageBlurb(id, p.id)
              return <Fragment key={p.id}>{hd && <div className="tn-sub">{t(hd)}</div>}<div className={cx('tn-row', off && 'menu-off')}>
                <button className={cx('tn-page', 'msub-item', here === p.id && 'active')} aria-current={here === p.id ? 'page' : undefined} onClick={() => go(pageRoute(id, p.id))}>
                  <span className="tn-item-name">{t(p.label)}{AI_PAGES.has(`${id}:${p.id}`) && <AiBadge />}</span>{blurb && <small className="tn-blurb" aria-hidden>{t(blurb)}</small>}{!me.editing && isEntry(id, p.id) && <ListTag testid={`pnav-list-${id}-${p.id}`} />}</button>
                {me.editing && <Eye_ hidden={off} label={p.label} onClick={() => me.togglePage(id, p.id)} testid={`eye-${id}-${p.id}`} />}
                {!me.editing && <PageActs id={id} pid={p.id} label={p.label} onDone={onDone} />}</div></Fragment> })}
            {f && f.more.length > 0 && <div className="tn-row tn-more-row"><button className="tn-page menu-more" onClick={f.toggle} aria-expanded={f.shown} data-testid={`more-${id}`}>{f.shown ? t('Fewer') : `${t('More')} (${f.more.length})`}</button></div>}
            {id === 'reports' && views.length > 0 && <>
              <div className="tn-sub"><Bookmark size={12} /> Saved views</div>
              {views.map(v => <button key={v.id} className="tn-page msub-item" onClick={() => onView(v.id)} data-testid={`view-${v.name}`}><span className="tn-item-name">{v.name}</span></button>)}
            </>}
          </div>}
        </div>
      })}
    </div>
    {/* "In this area" on the right, as in Masters (13 Dec, the user's picture): the area's documents with how many there are */
    !me.editing && (() => {
      // PF8-002: a screen the middle already lists is a plain count here, not a second link; one folded under More stays a link
      const listed = (id: ModuleId, pg: string) => { const f = fold(id, pagesOf(id), curIn(route, app.defaultPage, id), true); return [...f.main, ...(f.shown ? f.more : [])].some(p => p.id === pg) }
      const list = TRANSACTIONS.filter(x => shown.includes(x.module) && x.count && pagesOf(x.module).some(p => p.id === x.page))
      .filter((x, i, a) => a.findIndex(y => y.module === x.module && y.page === x.page) === i)
      .flatMap(x => { const n = x.count!(app.data); return n === undefined ? [] : [{ x, n }] }).sort((a, b) => b.n - a.n).slice(0, 6)
      return list.length > 0 && <aside className="tn-aside" data-testid="tn-aside"><div className="tn-aside-title">{t(sel === 'all' && mods.length > 1 ? 'Your biggest lists' : 'In this area')}</div>
        {list.map(({ x, n }) => <AsideCount key={x.id} label={x.label} n={n} listed={listed(x.module, x.page)} onClick={() => go({ module: x.module, page: x.page })} testid={`paside-${x.id}`} />)}</aside> })()}
  </div>
}
/** The word List inside a menu row's button (PF8-002): the row and its List open the same screen, so they are one button with
 *  the word in view, not two stops for the keyboard. Like the line of help under the name, it is not part of the button's name. */
const ListTag = ({ testid }: { testid: string }) => <span className="msub-list-tag" aria-hidden data-testid={testid}>{t('List')}</span>
const isEntry = (id: ModuleId, pid: string) => TRANSACTIONS.some(y => y.module === id && y.page === pid)
/** A list with how many records it has, on the right of a wide menu: a link only where the menu does not list that screen beside it. */
function AsideCount({ label, n, listed, onClick, testid }: { label: string; n: number; listed: boolean; onClick: () => void; testid: string }) {
  const body = <><span>{t(label)}</span><b>{n.toLocaleString()}</b></>
  return listed ? <div className="tn-aside-row plain" data-testid={testid}>{body}</div> : <button type="button" className="tn-aside-row" onClick={onClick} data-testid={testid}>{body}</button>
}
/** + Create beside an entry screen of a module menu, as beside each master (13 Dec, "every menu like Masters").
 *  Create shows only to a role that may add one, with the same rule as the screen's own New button. */
function PageActs({ id, pid, label, onDone }: { id: ModuleId; pid: string; label: string; onDone?: () => void }) {
  const app = useApp()
  const x = TRANSACTIONS.find(y => y.module === id && y.page === pid)
  if (!x) return null
  const mk = x.create && app.can(x.create.perm[0], x.create.perm[1]) ? x.create : null
  if (!mk) return null
  return <span className="msub-acts">
    <button type="button" className="link small" onClick={() => { onDone?.(); app.openDrawer(mk.spec) }} data-testid={`pnav-create-${id}-${pid}`} aria-label={`${t(label)}: ${t('Create')}`}><Plus size={12} aria-hidden /> {t('Create')}</button>
  </span>
}
/** The Reports menu: the main reports first, then More with each area's reports (as in Transactions) and the report tools. */
const REPORT_MAIN = ['insights', 'sales-reports', 'sales-performance', 'sales-margin', 'stock-valuation', 'receivables-aging', 'low-stock']
const REPORT_TOOLS = ['builder', 'assist']
/** The report library, Executive MIS and Profitability & Margins come first, above the existing main reports (which all stay). */
const REPORT_MIS = ['report-hub', 'mis', 'profitability', 'my-dashboards']
/** A small heading above the first area and the first tool in the Reports menu's More list, and above the commission screens in Sales. */
const COMMISSION = /^commission-/
const reportHead = (mod: ModuleId, id: string, prev?: string) => mod === 'sales' && COMMISSION.test(id) && !COMMISSION.test(prev ?? '') ? 'Sales Commission Management' : mod !== 'reports' ? null : REPORT_GROUPS.some(g => g.id === id) && !REPORT_GROUPS.some(g => g.id === prev) ? 'By area' : REPORT_TOOLS.includes(id) && !REPORT_TOOLS.includes(prev ?? '') ? 'Tools' : null
const reportMenu = <P extends { id: string }>(list: P[]) => {
  const by = (ids: string[]) => ids.map(x => list.find(p => p.id === x)).filter(Boolean) as P[]
  return [...by(['home']), ...by(REPORT_MIS), ...by(REPORT_MAIN).slice(0, 7), ...by(REPORT_GROUPS.map(g => g.id)), ...by(REPORT_TOOLS)]
}
/** Menus list master screens once, under Masters, by group like Transactions; each one still opens at its own module's address. */
// and a statement that is a tab of Financial Statements is listed only there (13 Dec, one home per report)
/** Report screens of the modules (in the Report Library, not an entry screen of Transactions). In the every-module menus they
 *  are listed only under Reports, so each screen is in one menu (13 Dec, the user's pick: "module menus own their screens"). */
const MODULE_REPORTS = new Set(LIBRARY.flatMap(a => a.reports).flatMap(e => 'page' in e.target && e.target.page[0] !== 'reports' && e.target.page[1] !== 'home' ? [`${e.target.page[0]}:${e.target.page[1]}`] : [])
  .filter(k => !TRANSACTIONS.some(x => `${x.module}:${x.page}` === k)))
/** In the every-module menus a module's report is listed under Reports only, so Reports is the tab that lights and the trail
 *  names Reports, as in the four menus (13 Dec, one home per report). */
const fullReport = (menu: string | undefined, mod: ModuleId, pid: string) => menu === 'full' && MODULE_REPORTS.has(`${mod}:${pid}`)
const menuPages = <P extends { id: string }>(id: ModuleId, list: P[], byModule = false) => (id === 'masters' ? list.filter(p => !masterById(p.id)) : id === 'reports' ? reportMenu(list)
  : list.filter(p => !isMasterPage(id, p.id) && !insideOf(id, p.id) && !(byModule && id !== 'settings' && MODULE_REPORTS.has(`${id}:${p.id}`))))
/** A role with screen ticks (16 Dec) reaches Home and Help from the logo and the help button: with no report screen of
 *  its own, the Reports menu is left out instead of listing those two alone. */
const navPages = <P extends { id: string }>(limited: boolean, id: ModuleId, list: P[], byModule = false) => {
  const l = menuPages(id, list, byModule)
  return limited && id === 'reports' && l.every(p => p.id === 'home' || p.id === 'help') ? [] : l
}
const pageRoute = (id: ModuleId, pid: string): Route => { const x = id === 'masters' && pid !== 'home' ? masterById(pid) : undefined; return x ? { module: x.module, page: x.page } : { module: id, page: pid } }
/** The menu entry under module `id` that the current screen belongs to, or null. */
function curIn(route: Route, defaultPage: (m: ModuleId) => string, id: ModuleId): string | null {
  const rp = route.page ?? defaultPage(route.module)
  const x = masterOf(route.module, rp)
  if (id === 'masters') return route.module === 'masters' ? (isMasterGroup(rp) ? rp : 'home') : x?.group ?? null
  if (id === 'reports' && route.module === 'reports') return REPORT_PAGE_GROUP[rp] && !REPORT_MAIN.slice(0, 6).includes(rp) ? REPORT_PAGE_GROUP[rp] : rp
  return route.module === id && !x ? rp : null
}
/**
 * Masters in the menu: All Masters, then Accounts, Inventory, HR & Payroll and CRM. Each group opens in place to
 * list its master screens, so a master is two clicks away without leaving the menu. The group the current screen
 * belongs to starts open.
 */
function MasterSubmenu({ variant, here, onGo, edit, onDone }: { variant: 'sb' | 'tn'; here: string | null; onGo: (r: Route) => void; edit?: MenuEdit; onDone?: () => void }) {
  const app = useApp()
  const mc = useQuickCreate('masters')
  // Edit menu (menu review 9 Dec): the same groups that open in place, every list with its eye, so a click does the same in both modes
  const pages = edit ? app.allPagesOf('masters') : app.pagesOf('masters')
  const off = (pg: string) => !!edit && edit.pageHidden('masters', pg)
  const homeShown = edit || app.pagesOf('masters').some(p => p.id === 'home')
  const masters = pages.map(p => masterById(p.id)).filter(x => !!x)
  const groups = MASTER_GROUPS.filter(g => masters.some(m => m.group === g.id))
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const isOpen = (g: string) => open[g] ?? here === g
  // the wide top menu shows one area at a time; the side menu keeps several open
  const toggle = (g: string, o: boolean) => setOpen(x => variant === 'tn' ? { ...Object.fromEntries(groups.map(y => [y.id, false])), [g]: !o } : { ...x, [g]: !o })
  const cur = (m: { module: ModuleId; page: string }) => app.route.module === m.module && (app.route.page ?? app.defaultPage(m.module)) === m.page
  const item = variant === 'sb' ? 'sb-subitem' : 'tn-page'
  const row = variant === 'sb' ? 'sb-subrow' : 'tn-row'
  return <MegaGroups variant={variant} top={homeShown && <div className={cx(row, off('home') && 'menu-off')}>
      <button className={cx(item, here === 'home' && 'active')} onClick={() => onGo({ module: 'masters', page: 'home' })} title={t('Every master list on one page, by area.')} data-testid="mnav-home">{t('All Masters')}</button>
      {edit && <Eye_ hidden={off('home')} label="All Masters" onClick={() => edit.togglePage('masters', 'home')} testid="eye-masters-home" />}
    </div>} groups={groups.map(g => {
      const o = isOpen(g.id)
      const mine = masters.filter(m => m.group === g.id)
      const gOff = !!edit && mine.every(m => off(m.id))
      return { id: g.id, label: g.label, open: o, count: mine.length, testid: `mgroup-${g.id}`, onOpen: () => toggle(g.id, o),
        head: <div className={cx(edit && row, gOff && 'menu-off')}>
        <button className={cx(item, 'msub-head', here === g.id && 'here')} aria-expanded={o} onClick={() => toggle(g.id, o)} data-testid={`mnav-${g.id}`}>
          <ChevronRight size={13} className={cx('msub-chev', o && 'open')} aria-hidden />{variant === 'tn' && GROUP_ICON[g.id]}<span className="msub-label">{t(g.label)}</span>{variant === 'tn' && <b className="tn-rail-n">{mine.length}</b>}</button>
        {edit && <Eye_ hidden={gOff} label={g.label} onClick={() => edit.setPagesHidden('masters', [g.id, ...mine.map(m => m.id)], !gOff)} testid={`eye-masters-${g.id}`} />}
        </div>,
        items: mine.map(m => { const b = <button key={m.id} className={cx(item, 'msub-item', cur(m) && 'active')} aria-current={cur(m) ? 'page' : undefined}
            onClick={() => onGo({ module: m.module, page: m.page })} title={variant === 'sb' ? t(m.blurb) : undefined} data-testid={`mnav-item-${m.id}`}>{variant === 'tn' ? <><span className="tn-item-name">{t(m.label)}</span><small className="tn-blurb" aria-hidden>{t(m.blurb)}</small></> : <span className="msub-label">{t(m.label)}</span>}<ListTag testid={`mnav-list-${m.id}`} /></button>
            // BRD BR-01: Create and List beside each master; Create shows only to a role that may add one. They stay in view while
            // the menu is edited too (owner, 13 Dec): the eye there still hides a master from the menu
            const mk = masterCreate(m.id, app, m)
            const acts = mk && <span className="msub-acts">
              <button type="button" className="link small" onClick={() => { onDone?.(); mk() }} data-testid={`mnav-create-${m.id}`} aria-label={`${t(m.label)}: ${t('Create')}`}><Plus size={12} aria-hidden /> {t('Create')}</button>
            </span>
            if (edit) return <div key={m.id} className={cx(row, off(m.id) && 'menu-off')}><div className="msub-pair" data-testid={`mnav-pair-${m.id}`}>{b}{acts}</div><Eye_ hidden={off(m.id)} label={m.label} onClick={() => edit.togglePage('masters', m.id)} testid={`eye-masters-${m.id}`} /></div>
            return <div key={m.id} className="msub-pair" data-testid={`mnav-pair-${m.id}`}>{b}{acts}</div> }) }
    })} idle={!edit && <>
      {/* Item, Customer, Supplier and Warehouse are masters: they are started here, not under Transactions › Start new (UAT review 11 Dec) */}
      <div className="tn-pane-head"><span className="tn-pane-title"><Plus size={15} aria-hidden />{t('Start new')}</span></div>
      {mc.length ? <div className="tn-grid" role="group" aria-label={t('Start new')}>{mc.map(q => <button key={q.id} type="button" className="tn-page msub-item tn-new" onClick={() => { onDone?.(); q.run() }} data-testid={`mnew-${q.id}`}>
        <span className="tn-item-name"><Plus size={14} aria-hidden /> {q.label}</span></button>)}</div>
        : <p className="tn-aside-empty">{t('Nothing to start here for your role.')}</p>}
      <p className="tn-idle-hint">{t('Pick an area on the left to see its lists.')}</p></>}
    aside={edit ? undefined : sel => { const list = masters.filter(m => !sel || m.group === sel.id).flatMap(m => { const n = m.count(app.data); return n === undefined ? [] : [{ m, n }] }).sort((x, y) => y.n - x.n).slice(0, 6)
      return <><div className="tn-aside-title">{t(sel ? 'In this area' : 'Your biggest lists')}</div>
        {list.map(({ m, n }) => <AsideCount key={m.id} label={m.label} n={n} listed={!!sel} onClick={() => onGo({ module: m.module, page: m.page })} testid={`maside-${m.id}`} />)}</> }} />
}

/**
 * Transactions in the menu, like Masters: All Transactions and Approvals, then Sales, Purchase, Inventory, Finance,
 * HR & Payroll, Production & Projects and CRM. Each area opens in place to list its entry screens (only those the
 * company uses and the user may open). The area of the current screen starts open.
 */
/** Entry screens that need view access to another module as well: letters of credit and trust receipts are kept by Finance. */
const TX_NEEDS: Record<string, ModuleId> = { 'procurement:lcs': 'finance' }
function TxSubmenu({ variant, onGo, edit, onDone }: { variant: 'sb' | 'tn'; onGo: (r: Route) => void; edit?: MenuEdit; onDone?: () => void }) {
  const app = useApp()
  const rp = app.route.page ?? app.defaultPage(app.route.module)
  // Edit menu (menu review 9 Dec): every entry screen is listed, hidden ones greyed with their eye shut
  // only screens this role may open in a module the company uses (menu review 9 Dec: the storekeeper was offered Journal
  // Voucher, Payroll Run and the rest, which open "No access"; Work Order opened "Switched off")
  const co = app.data.company
  const shown = (m: ModuleId, pg: string) => app.available(m) && !editionHidesPage(co, m, pg) && !serverLacksPage(m, pg) && !companyHidesPage(co, m, pg)
    && (!TX_NEEDS[`${m}:${pg}`] || app.can(TX_NEEDS[`${m}:${pg}`]!, 'view')) && (edit ? app.allPagesOf(m) : app.pagesOf(m)).some(p => p.id === pg)
  const off = (m: ModuleId, pg: string) => !!edit && edit.pageHidden(m, pg)
  const homeShown = edit || app.pagesOf('transactions').some(p => p.id === 'home')
  const txs = TRANSACTIONS.filter(x => shown(x.module, x.page))
  // every-module menus (13 Dec, the user's pick): each module menu lists its own entry screens, so Transactions keeps only what
  // no module menu has (All Transactions, Approvals and Start new) and its areas are not repeated; Edit menu still lists them
  const byModule = app.prefs.menu === 'full' && !edit
  const groups = byModule ? [] : TX_GROUPS.filter(g => txs.some(x => x.group === g.id))
  const hereTx = txs.find(x => x.module === app.route.module && x.page === rp)
  const here = app.route.module === 'transactions' ? rp : hereTx?.group ?? null
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const isOpen = (g: string) => open[g] ?? here === g
  const toggle = (g: string, o: boolean) => setOpen(x => variant === 'tn' ? { ...Object.fromEntries(groups.map(y => [y.id, false])), [g]: !o } : { ...x, [g]: !o })
  const item = variant === 'sb' ? 'sb-subitem' : 'tn-page'
  const approvals = shown('reports', 'approvals')
  const qc = useQuickCreate('transactions')
  const row = variant === 'sb' ? 'sb-subrow' : 'tn-row'
  return <MegaGroups variant={variant} top={<>
    {homeShown && <div className={cx(row, off('transactions', 'home') && 'menu-off')}>
      <button className={cx(item, here === 'home' && 'active')} onClick={() => onGo({ module: 'transactions', page: 'home' })} title={t('Every entry screen on one page, by area.')} data-testid="tnav-home">{t('All Transactions')}</button>
      {edit && <Eye_ hidden={off('transactions', 'home')} label="All Transactions" onClick={() => edit.togglePage('transactions', 'home')} testid="eye-transactions-home" />}
    </div>}
    {approvals && <div className={cx(row, off('reports', 'approvals') && 'menu-off')}>
      <button className={cx(item, app.route.module === 'reports' && rp === 'approvals' && 'active')} onClick={() => onGo({ module: 'reports', page: 'approvals' })} title={t('Every approval in one list: yours to decide, sent, returned and done.')} data-testid="tnav-approvals">{t('My Tasks')}<TaskCount /></button>
      {edit && <Eye_ hidden={off('reports', 'approvals')} label="My Tasks" onClick={() => edit.togglePage('reports', 'approvals')} testid="eye-reports-approvals" />}
    </div>}</>} groups={groups.map(g => {
      const o = isOpen(g.id)
      const mine = txs.filter(x => x.group === g.id)
      const gOff = !!edit && mine.every(x => off(x.module, x.page))
      const allShown = edit || app.pagesOf('transactions').some(p => p.id === g.id)
      return { id: g.id, label: g.label, open: o, count: mine.length, testid: `tgroup-${g.id}`, onOpen: () => toggle(g.id, o),
        head: <div className={cx(edit && row, gOff && 'menu-off')}>
        <button className={cx(item, 'msub-head', here === g.id && 'here')} aria-expanded={o} onClick={() => toggle(g.id, o)} data-testid={`tnav-${g.id}`}>
          <ChevronRight size={13} className={cx('msub-chev', o && 'open')} aria-hidden />{variant === 'tn' && GROUP_ICON[g.id]}<span className="msub-label">{t(g.label)}</span>{variant === 'tn' && <b className="tn-rail-n">{mine.length}</b>}</button>
        {edit && <Eye_ hidden={gOff} label={g.label} onClick={() => edit.setGroupHidden([['transactions', g.id], ...mine.map(x => [x.module, x.page] as [ModuleId, string])], !gOff)} testid={`eye-transactions-${g.id}`} />}
        </div>,
        all: allShown && <div className={cx(edit && row, off('transactions', g.id) && 'menu-off', variant === 'tn' && 'tn-all-row')}>
          <button className={cx(item, 'msub-item', variant === 'tn' && 'tn-all', app.route.module === 'transactions' && rp === g.id && 'active')} onClick={() => onGo({ module: 'transactions', page: g.id })} data-testid={`tnav-all-${g.id}`}>{t('All')} {t(g.label)}{variant === 'tn' && <ChevronRight size={14} aria-hidden />}</button>
          {edit && <Eye_ hidden={off('transactions', g.id)} label={`All ${g.label}`} onClick={() => edit.togglePage('transactions', g.id)} testid={`eye-transactions-all-${g.id}`} />}
          </div>,
        items: mine.map(x => { const cur = hereTx?.id === x.id
            const b = <button key={x.id} className={cx(item, 'msub-item', cur && 'active')} aria-current={cur ? 'page' : undefined}
              onClick={() => onGo({ module: x.module, page: x.page })} title={variant === 'sb' ? t(x.blurb) : undefined} data-testid={`tnav-item-${x.id}`}>{variant === 'tn' ? <><span className="tn-item-name">{t(x.label)}</span><small className="tn-blurb" aria-hidden>{t(x.blurb)}</small></> : t(x.label)}</button>
            return edit ? <div key={x.id} className={cx(row, off(x.module, x.page) && 'menu-off')}>{b}<Eye_ hidden={off(x.module, x.page)} label={x.label} onClick={() => edit.togglePage(x.module, x.page)} testid={`eye-tx-${x.id}`} /></div> : b }) }
    })} idle={!edit && <>
      {/* no area open: the user's Quick Create choices, which used to sit in the top bar's corner; masters (Item, Customer,
          Supplier, Warehouse) are started from Masters (UAT review 11 Dec). The areas are in the rail only, not repeated as cards. */}
      <div className="tn-pane-head"><span className="tn-pane-title"><Plus size={15} aria-hidden />{t('Start new')}</span></div>
      {qc.length ? <div className="tn-grid" role="group" aria-label={t('Start new')}>{qc.map(q => <button key={q.id} type="button" className="tn-page msub-item tn-new" onClick={() => { onDone?.(); q.run() }} data-testid={`taside-qc-${q.id}`}>
        <span className="tn-item-name"><Plus size={14} aria-hidden /> {q.label}</span></button>)}</div>
        : <p className="tn-aside-empty">{t('Nothing to start here for your role.')}</p>}
      <p className="tn-idle-hint">{t(byModule ? 'Each module\'s screens are in its own menu.' : 'Pick an area on the left to see its screens.')}</p></>}
    aside={edit ? undefined : sel => {
      if (!sel) return null
      // shortcuts: start a new document straight from the menu, with the same rule as the screen's own New button
      const may = (x: typeof txs[number]) => (x.create && app.can(x.create.perm[0], x.create.perm[1])) || (!x.create && x.start && app.can(x.start.perm[0], x.start.perm[1]))
      const list = txs.filter(x => x.group === sel.id && may(x)).slice(0, 8)
      // Approvals is at the top of the rail; the second link to it here is gone (UAT review 11 Dec: entries listed twice)
      return <><div className="tn-aside-title">{t('Start new')}</div>
        {list.length === 0 && <p className="tn-aside-empty">{t('Nothing to start here for your role.')}</p>}
        {list.map(x => <button key={x.id} type="button" className="tn-aside-row new" onClick={() => { onDone?.(); if (x.create) app.openDrawer(x.create.spec); else onGo({ module: x.module, page: x.page }) }} data-testid={`taside-new-${x.id}`}><Plus size={14} aria-hidden /><span>{x.create ? (x.create.label ? t(x.create.label) : newLabel(x.label)) : t(x.start?.label ?? '')}</span></button>)}</> }} />
}

export function Logo({ small }: { small?: boolean }) {
  const { data } = useApp()
  return (
    <span className="logo" role="img" aria-label="PROfix">
      <LogoMark size={30} />
      {data.company.logo && !small && <span className="logo-co" data-testid="menu-company"><CompanyLogo logo={data.company.logo} name={data.company.name} size={34} /></span>}
      {!small && <span className="logo-text"><Wordmark height={22} /><Tagline /><span className="logo-org">{data.company.name}</span></span>}
    </span>
  )
}

export function openSavedView(app: ReturnType<typeof useApp>, id: string) {
  const v = app.views.find(x => x.id === id); if (!v) return
  const { branch, warehouse, ...rest } = v.filters
  app.setReportState(v.report, () => ({ filters: rest, columns: v.columns, sort: v.sort, groupBy: v.groupBy, viewId: v.id }))
  app.setPrefs(p => ({ ...p, branch, warehouse }))
  app.navigate({ module: 'reports', page: v.report })
}

export function Sidebar({ mobile, onNavigate }: { mobile?: boolean; onNavigate?: () => void } = {}) {
  const app = useApp()
  const { prefs, setPrefs, route, navigate, views } = app
  const collapsed = !mobile && (prefs.sidebarCollapsed || prefs.presentation)
  const toggleSection = (id: string) => setPrefs(p => { const c = p.sbClosed ?? []; return { ...p, sbClosed: c.includes(id) ? c.filter(x => x !== id) : [...c, id] } })
  const me = useMenuEdit()
  const fold = useFold()
  const editing = me.editing && !collapsed
  return (
    <nav className={cx('sidebar', collapsed && 'collapsed', mobile && 'sb-mobile', editing && 'menu-editing')} aria-label={tAttr('Main menu')}>
      <button className="sb-logo" onClick={() => navigate({ module: 'reports' })} title={tAttr('Go to Home')}><Logo small={collapsed} /></button>
      {mobile && <button type="button" className="sb-close" onClick={() => onNavigate?.()} aria-label={t('Close menu')} data-testid="sb-close"><X size={20} aria-hidden /></button>}
      <div className="sb-scroll">
        {editing && <div className="menu-edit-note">Tap the eye to hide what you don't use. Only your menu changes. <button className="link" onClick={() => setPrefs(p => ({ ...p, menu: p.menu === 'full' ? 'simple' : 'full' }))} data-testid="menu-mode">{prefs.menu === 'full' ? 'Four menus only' : 'Show all module menus'}</button></div>}
        {menuSections(prefs).map(sec => {
          const mods = (editing ? me.mods(sec.modules) : sec.modules.filter(m => app.shown(m))).filter(m => navPages(isScreenBased(app.role.perms), m, editing ? me.pages(m) : app.pagesOf(m), prefs.menu === 'full').length > 0)
          if (!mods.length) return null
          const secClosed = !collapsed && !editing && (prefs.sbClosed ?? []).includes(sec.id)
          return (
            <div className={cx('sb-section', secClosed && 'closed')} key={sec.id}>
              {!collapsed && <button className="sb-heading" onClick={() => toggleSection(sec.id)} aria-expanded={!secClosed} data-testid={`sec-${sec.id}`}>
                <span>{t(sec.label)}</span><ChevronDown size={14} className="sb-sec-chev" aria-hidden /></button>}
              {(!secClosed || collapsed) && mods.map(id => {
                const m = moduleById(id)
                const here = curIn(route, app.defaultPage, id)
                const active = here !== null
                const kids = menuPages(id, editing ? me.pages(id) : app.pagesOf(id), prefs.menu === 'full')
                const hasKids = kids.length > 1 || (id === 'reports' && views.length > 0)
                const modOff = editing && me.modHidden(id)
                const open = hasKids && !modOff && (editing || (prefs.sbOpen?.[id] ?? active))
                return (
                  <div key={id} className={cx('sb-group', modOff && 'menu-off')}>
                    {editing && m.optional && <Eye_ hidden={modOff} label={m.label} onClick={() => me.toggleMod(id)} testid={`eye-${id}`} />}
                    <button className={cx('sb-item', active && 'active')} aria-current={active ? 'page' : undefined} title={collapsed ? t(m.label) : undefined} aria-expanded={!collapsed && hasKids ? open : undefined}
                      onClick={() => {
                        if (collapsed && !prefs.presentation) { setPrefs(p => ({ ...p, sidebarCollapsed: false, sbOpen: { ...p.sbOpen, [id]: true } })); if (!active) navigate({ module: id }); return }
                        if (hasKids && !collapsed) { setPrefs(p => ({ ...p, sbOpen: { ...p.sbOpen, [id]: !open } })); if (active || open) return }
                        navigate({ module: id }); if (mobile && !hasKids) onNavigate?.()
                      }} data-testid={`nav-${id}`}>
                      {MODULE_ICON[id]}{!collapsed && <span>{t(m.label)}</span>}
                      {!collapsed && hasKids && <ChevronRight size={14} className={cx('sb-chevron', open && 'open')} aria-hidden />}
                    </button>
                    {open && !collapsed && (
                      <div className="sb-sub">
                        {id === 'masters' ? <MasterSubmenu variant="sb" here={here} onGo={r => { navigate(r); onNavigate?.() }} edit={editing ? me : undefined} /> : id === 'transactions' ? <TxSubmenu variant="sb" onGo={r => { navigate(r); onNavigate?.() }} edit={editing ? me : undefined} />
                          : id === 'reports' ? <ReportsMenu variant="sb" go={r => { navigate(r); onNavigate?.() }} showHome={kids.some(p => p.id === 'home')} edit={editing ? me : undefined} /> : (() => { const f = editing ? null : fold(id, kids, here, false); const list = f ? [...f.main, ...(f.shown ? f.more : [])] : kids; return <>{list.map((p, pi) => {
                          const cur = here === p.id
                          const hd = reportHead(id, p.id, list[pi - 1]?.id)
                          const off = editing && me.pageHidden(id, p.id)
                          return <Fragment key={p.id}>{hd && <div className="sb-subhead">{t(hd)}</div>}<div className={cx('sb-subrow', off && 'menu-off')}>
                            <button className={cx('sb-subitem', cur && 'active')} aria-current={cur ? 'page' : undefined} onClick={() => { navigate(pageRoute(id, p.id)); onNavigate?.() }}>{t(p.label)}{AI_PAGES.has(`${id}:${p.id}`) && <AiBadge />}</button>
                            {editing && <Eye_ hidden={off} label={p.label} onClick={() => me.togglePage(id, p.id)} testid={`eye-${id}-${p.id}`} />}
                          </div></Fragment>
                        })}{f && f.more.length > 0 && <button className="sb-subitem menu-more" onClick={f.toggle} aria-expanded={f.shown} data-testid={`more-${id}`}>{f.shown ? t('Fewer') : `${t('More')} (${f.more.length})`}</button>}</> })()}
                        {id === 'reports' && views.length > 0 && <>
                          <div className="sb-subhead"><Bookmark size={12} /> Saved views</div>
                          {views.map(v => <button key={v.id} className={cx('sb-subitem', app.reportState[v.report]?.viewId === v.id && route.page === v.report && 'active')} onClick={() => openSavedView(app, v.id)} data-testid={`view-${v.name}`}>{v.name}</button>)}
                        </>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
      {mobile && <button className="menu-edit-btn sb-signout" onClick={() => { onNavigate?.(); app.signOut() }} data-testid="sb-sign-out"><LogOut size={15} /><span>{t('Sign out')}</span></button>}
      {!collapsed && <button className={cx('menu-edit-btn', editing && 'on')} onClick={() => me.setEditing(!editing)} data-testid="menu-edit">
        <PencilLine size={15} /><span>{editing ? t('Done editing menu') : me.hiddenCount ? `${t('Edit menu')} · ${me.hiddenCount} ${t('hidden')}` : t('Edit menu')}</span></button>}
      {!mobile && <DemoGuide collapsed={collapsed} />}
      {!mobile && <button className="sb-collapse" onClick={() => setPrefs(p => ({ ...p, sidebarCollapsed: !p.sidebarCollapsed }))} disabled={prefs.presentation} aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}>
        {collapsed ? <ChevronsRight size={18} /> : <><ChevronsLeft size={18} /><span>Collapse menu</span></>}
      </button>}
    </nav>
  )
}

/** Personal menu editing: hide modules and screens you do not use, straight from the menu. */
function useMenuEdit() {
  const app = useApp()
  const { prefs, setPrefs, toast } = app
  const editing = !!prefs.menuEdit
  const modHidden = (id: ModuleId) => prefs.hidden.includes(id)
  const pageHidden = (id: ModuleId, p: string) => (prefs.hiddenPages ?? []).includes(`${id}:${p}`)
  const toggleMod = (id: ModuleId) => setPrefs(p => ({ ...p, hidden: p.hidden.includes(id) ? p.hidden.filter(x => x !== id) : [...p.hidden, id], landing: p.landing === id ? 'reports' : p.landing }))
  const togglePage = (id: ModuleId, pg: string) => {
    const k = `${id}:${pg}`, cur = prefs.hiddenPages ?? []
    if (!cur.includes(k) && app.pagesOf(id).length <= 1) { toast('info', 'Keep at least one screen. Hide the whole module instead.'); return }
    setPrefs(p => ({ ...p, hiddenPages: cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k] }))
  }
  const mods = (list: ModuleId[]) => list.filter(m => (editing ? app.available(m) : app.shown(m)))
  const pages = (id: ModuleId) => (editing ? app.allPagesOf(id) : app.pagesOf(id))
  const hiddenCount = prefs.hidden.length + (prefs.hiddenPages ?? []).length
  const setEditing = (on: boolean) => setPrefs(p => ({ ...p, menuEdit: on }))
  /** Hide or show several screens at once: a whole Masters or Transactions group from its heading's eye. */
  const setGroupHidden = (keys: [ModuleId, string][], hide: boolean) => setPrefs(p => {
    const ks = keys.map(([m, pg]) => `${m}:${pg}`), cur = (p.hiddenPages ?? []).filter(x => !ks.includes(x))
    return { ...p, hiddenPages: hide ? [...cur, ...ks] : cur }
  })
  const setPagesHidden = (id: ModuleId, pgs: string[], hide: boolean) => setGroupHidden(pgs.map(pg => [id, pg]), hide)
  return { editing, modHidden, pageHidden, toggleMod, togglePage, mods, pages, hiddenCount, setEditing, setGroupHidden, setPagesHidden }
}
type MenuEdit = ReturnType<typeof useMenuEdit>
function Eye_({ hidden, label, onClick, testid }: { hidden: boolean; label: string; onClick: () => void; testid?: string }) {
  return <button className={cx('menu-eye', hidden && 'off')} onClick={e => { e.stopPropagation(); onClick() }} aria-pressed={!hidden} aria-label={`${hidden ? 'Show' : 'Hide'} ${label}`} title={`${tAttr(hidden ? 'Show' : 'Hide')} ${tAttr(label)}`} data-testid={testid}>{hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button>
}

/** Everyday screens first; rarely used ones folded under "More" (open when you are on one of them). */
function useFold() {
  const [open, setOpen] = useState<string[]>([])
  const split = (id: ModuleId, pages: { id: string; label: string }[], cur: string | null, dropHome: boolean) => {
    const vis = dropHome && pages.length > 1 ? pages.filter(p => p.id !== 'home') : pages
    const six = id === 'reports' ? [...vis.filter(p => REPORT_MIS.includes(p.id)).map(p => p.id), ...vis.filter(p => REPORT_MAIN.includes(p.id)).slice(0, 6).map(p => p.id)] : []
    const adv = (p: { id: string }) => (id === 'reports' ? p.id !== 'home' && !six.includes(p.id) : isAdvanced(id, p.id))
    const main = vis.filter(p => !adv(p)), more = vis.filter(p => adv(p))
    if (main.length === 0 || more.length < 2) return { main: vis, more: [] as typeof vis, shown: false, toggle: () => {} }
    const shown = open.includes(id) || more.some(p => p.id === cur)
    return { main, more, shown, toggle: () => setOpen(o => o.includes(id) ? o.filter(x => x !== id) : [...o, id]) }
  }
  return split
}

interface Hit { group: string; label: string; /** its code, when the label is a name */ code?: string; sub: string; open: () => void }
/** What a search result of each kind opens. */
const SEARCH_OPEN: Record<string, (h: { id: string; ref: string | null }) => DrawerSpec> = {
  items: h => ({ kind: 'item', sku: h.id }), customers: h => ({ kind: 'party', type: 'customers', id: h.id }), suppliers: h => ({ kind: 'party', type: 'suppliers', id: h.id }),
  accounts: h => ({ kind: 'account', code: h.id }), quotations: h => ({ kind: 'quote', id: h.id }), 'sales-orders': h => ({ kind: 'so', id: h.id }), invoices: h => ({ kind: 'invoice', id: h.id }),
  'delivery-notes': h => ({ kind: 'dn', id: h.id }), 'credit-notes': h => ({ kind: 'srn', id: h.id }), receipts: h => ({ kind: 'payment', id: h.id }),
  enquiries: h => ({ kind: 'enquiry', id: h.id }), deals: h => ({ kind: 'deal', id: h.id }), 'purchase-orders': h => ({ kind: 'po', id: h.id }), 'goods-receipts': h => h.ref ? { kind: 'po', id: h.ref } : { kind: 'grn', id: h.id },
  bills: h => ({ kind: 'bill', id: h.id }), 'supplier-payments': h => ({ kind: 'payment', id: h.id }), transfers: h => ({ kind: 'transfer', id: h.id }), journals: h => ({ kind: 'journal', id: h.id }),
  // client list 23 Dec (CR-06): every other document with a number
  deposits: h => ({ kind: 'deposit', side: 'customer', id: h.id }), 'supplier-advances': h => ({ kind: 'deposit', side: 'supplier', id: h.id }), 'purchase-returns': h => ({ kind: 'prn', id: h.id }), 'landed-costs': h => ({ kind: 'lcv', id: h.id }),
  'material-requests': h => ({ kind: 'mr', id: h.id }), rfqs: h => ({ kind: 'rfq', id: h.id }), 'return-requests': h => ({ kind: 'retreq', id: h.id }), drafts: h => ({ kind: 'posting-draft', id: h.id }), cheques: h => ({ kind: 'pdc', id: h.id }), 'stock-entries': h => ({ kind: 'ste', id: h.id }),
}
/** On the server: the search runs there over every master and document the user may see (role and branches), a few per kind. */
function useServerSearch(q: string, on: boolean) {
  const [res, setRes] = useState<{ q: string; groups: SearchGroup[] } | null>(null)
  useEffect(() => {
    const s = q.trim()
    if (!on || (s.length < 2 && !/^\d+$/.test(s))) { setRes(null); return }
    let live = true
    const t = setTimeout(() => { api<{ q: string; groups: SearchGroup[] }>('GET', `/search?q=${encodeURIComponent(s)}`).then(r => { if (live) setRes(r) }, () => { if (live) setRes(null) }) }, 180)
    return () => { live = false; clearTimeout(t) }
  }, [q, on])
  return res
}
/** The search box: in the top bar (Ctrl+K or /) and, larger, on the home page. */
export function GlobalSearch({ home }: { home?: boolean } = {}) {
  const { idx, openDrawer, toast, server, booksReady } = useApp()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [sel, setSel] = useState(0)
  const ref = useRef<HTMLInputElement>(null)
  // leaving the box closes the results a moment later; coming back to it, or typing, first calls that off (PF8-013: search again
  // right after closing a result, and the old close hid the new results)
  const leaving = useRef(0)
  const show = () => { window.clearTimeout(leaving.current); setOpen(true) }
  const leave = () => { window.clearTimeout(leaving.current); leaving.current = window.setTimeout(() => { if (document.activeElement !== ref.current) setOpen(false) }, 150) }
  useEffect(() => () => window.clearTimeout(leaving.current), [])
  // Ctrl+K or / focuses the search on screen: the top bar's, or on the home page the big box (only one is shown at a time)
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !(e.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]'))) { e.preventDefault(); ref.current?.focus() } }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [])
  const remote = useServerSearch(q, server)
  const moved = useRef(false)
  const hits = useMemo<Hit[]>(() => {
    const s = q.trim().toLowerCase(); if (s.length < 2 && !/^\d+$/.test(s)) return []
    const out: Hit[] = []
    const go = (d: DrawerSpec) => () => { openDrawer(d); setQ(''); setOpen(false) }
    // on the server its answer is used as soon as it arrives; until then (and in the demo) the books in the browser are searched
    if (remote && remote.q === q.trim()) {
      for (const g of remote.groups) for (const h of g.hits) {
        // a goods receipt found by search opens its own screen (UAT 15 Dec: it opened its purchase order), the order only
        // when the receipt is not among those loaded for this role
        const to = g.type === 'goods-receipts' && idx.data.grns?.some(x => x.id === h.id) ? (): DrawerSpec => ({ kind: 'grn', id: h.id }) : SEARCH_OPEN[g.type]; if (to) out.push({ group: g.label, label: h.title, ...(g.type === 'customers' || g.type === 'suppliers' ? { code: h.sub.split(' · ')[0] } : {}), sub: [h.sub, h.date ? fmtDate(h.date) : ''].filter(Boolean).join(' · '), open: go(to(h)) }) }
      return out
    }
    // several words match anywhere, in any order: "panel led" finds LED Panel 12W (UAT 8 Dec: "searching in between")
    const words = s.split(/\s+/).filter(Boolean)
    const hit = (...t: string[]) => { const x = t.join(' ').toLowerCase(); return x.includes(s) || (words.length > 1 && words.every(w => x.includes(w))) }
    for (const i of idx.data.items) if (hit(i.sku, i.name) || barcodesOf(i).some(b => b.barcode.toLowerCase().includes(s))) out.push({ group: 'Items', label: `${i.sku} · ${i.name}`, sub: `Barcode ${i.barcode} · ${itemCatPath(idx.data, i)}`, open: go({ kind: 'item', sku: i.sku }) })
    for (const c of idx.data.customers) if (hit(c.name) || c.code.toLowerCase().includes(s)) out.push({ group: 'Customers', label: c.name, code: c.code, sub: `${c.code} · ${c.city} · ${customerStage(c)}`, open: go({ kind: 'party', type: 'customers', id: c.id }) })
    for (const c of idx.data.suppliers) if (hit(c.name) || c.code.toLowerCase().includes(s)) out.push({ group: 'Suppliers', label: c.name, code: c.code, sub: `${c.code} · ${c.city}`, open: go({ kind: 'party', type: 'suppliers', id: c.id }) })
    for (const p of [...idx.data.pos].reverse()) if (p.no.toLowerCase().includes(s) || (idx.suppliers.get(p.supplierId)?.name.toLowerCase().includes(s) && s.length > 3)) out.push({ group: 'Purchase orders', label: p.no, sub: `${idx.suppliers.get(p.supplierId)?.name} · ${p.status}`, open: go({ kind: 'po', id: p.id }) })
    for (const t of [...idx.data.transfers].reverse()) if (t.no.toLowerCase().includes(s) || t.dispatch?.no.toLowerCase() === s || t.receipts.some(r => r.no.toLowerCase() === s)) out.push({ group: 'Transfers', label: t.no, sub: `${idx.whs.get(t.fromWh)?.name} → ${idx.whs.get(t.toWh)?.name} · ${t.status}`, open: go({ kind: 'transfer', id: t.id }) })
    for (const dl of [...idx.data.deals].reverse()) if (dl.no.toLowerCase().includes(s) || dl.title.toLowerCase().includes(s)) out.push({ group: 'Pipeline deals', label: `${dl.no} · ${dl.title}`, sub: `${idx.customers.get(dl.customerId)?.name} · ${dl.stage}`, open: go({ kind: 'deal', id: dl.id }) })
    for (const o of [...idx.data.quotations].reverse()) if (o.no.toLowerCase().includes(s)) out.push({ group: 'Quotations', label: o.no, sub: `${idx.customers.get(o.customerId)?.name} · ${o.status}`, open: go({ kind: 'quote', id: o.id }) })
    for (const o of [...idx.data.enquiries].reverse()) if (o.no.toLowerCase().includes(s) || o.subject.toLowerCase().includes(s)) out.push({ group: 'Enquiries', label: o.no, sub: `${idx.customers.get(o.customerId)?.name} · ${o.subject}`, open: go({ kind: 'enquiry', id: o.id }) })
    for (const o of [...idx.data.salesOrders].reverse()) if (o.no.toLowerCase().includes(s)) out.push({ group: 'Sales orders', label: o.no, sub: `${idx.customers.get(o.customerId)?.name} · ${o.status}`, open: go({ kind: 'so', id: o.id }) })
    for (const i of [...idx.data.invoices].reverse()) if (i.no.toLowerCase().includes(s)) out.push({ group: 'Invoices', label: i.no, sub: idx.customers.get(i.customerId)?.name ?? '', open: go({ kind: 'invoice', id: i.id }) })
    const groups = new Map<string, Hit[]>()
    for (const h of out) { const g = groups.get(h.group) ?? []; g.push(h); groups.set(h.group, g) }
    // the name that fits best on top of its group, before the group is cut to five
    return [...groups.values()].flatMap(g => byRank(q, g, h => [h.label, h.code, ...h.label.split(' · ')]).slice(0, 5))
  }, [q, idx, openDrawer, remote])
  // the row Enter opens: the exact match when there is one. Results that arrive under a resting mouse, or after the first
  // ones, do not move it; only the arrow keys and a mouse that moves do
  useEffect(() => { if (!moved.current) setSel(bestHit(q, hits)) }, [hits, q])
  const enter = () => {
    const it = findItem(idx.data.items, q)
    if (it && it.sku.toLowerCase() !== q.trim().toLowerCase()) { openDrawer({ kind: 'item', sku: it.sku }); setQ(''); setOpen(false); return }
    if (hits[sel]) hits[sel].open()
    else if (!booksReady) toast('info', t('Loading your books…'))
    else if (q.trim()) toast('info', `Nothing matches “${q}”.`)
  }
  return (
    <div className={cx('search', home && 'search-home')} role="combobox" aria-expanded={open && hits.length > 0} aria-haspopup="listbox">
      <Search size={home ? 20 : 17} aria-hidden />
      <input ref={ref} value={q} placeholder={t(home ? 'Search anything: items, customers, suppliers, invoices, orders, bills, payments…' : 'Search items, barcodes, customers, orders…')} aria-label={t(home ? 'Search everything' : 'Global search')} data-testid={home ? 'home-search' : 'global-search'}
        onChange={e => { setQ(e.target.value); show(); setSel(0); moved.current = false }} onFocus={show} onBlur={leave}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); moved.current = true; setSel(s => Math.min(hits.length - 1, s + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); moved.current = true; setSel(s => Math.max(0, s - 1)) }
          else if (e.key === 'Enter') { e.preventDefault(); enter() }
          else if (e.key === 'Escape') { setQ(''); setOpen(false) }
        }} />
      {!home && <kbd title={tAttr('Press Ctrl+K (or /) to search')}>Ctrl K</kbd>}
      {open && q.trim() && (
        <div className="search-pop" role="listbox">
          {hits.length === 0 && (!booksReady || server && remote?.q !== q.trim()) && <div className="search-empty" data-testid="search-pending">Searching…</div>}
          {hits.length === 0 && booksReady && !(server && remote?.q !== q.trim()) && <div className="search-empty">No matches. Try a SKU (LED-12), a barcode (100002), a customer, or a document number (TRF-0042).</div>}
          {hits.map((h, i) => (
            <div key={`${h.group}|${h.label}|${i}`}>
              {(i === 0 || hits[i - 1].group !== h.group) && <div className="search-group">{h.group}</div>}
              <button role="option" aria-selected={i === sel} className={cx('search-hit', i === sel && 'sel')} onMouseDown={e => { e.preventDefault(); h.open() }} onMouseMove={() => { if (i !== sel) { moved.current = true; setSel(i) } }}>
                <span>{h.label}</span><span className="muted small">{h.sub}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const QC_MODULE: Record<string, ModuleId> = { invoice: 'sales', bill: 'finance', transfer: 'inventory', mr: 'procurement', po: 'procurement', so: 'sales', enquiry: 'sales', item: 'inventory', customer: 'crm', supplier: 'crm', warehouse: 'branches', deal: 'crm' }
const QC_SPEC: Record<string, DrawerSpec> = { transfer: { kind: 'transfer-new' }, mr: { kind: 'mr-new' }, po: { kind: 'po-new' }, so: { kind: 'so-new' }, enquiry: { kind: 'enquiry-new' }, item: { kind: 'item-new' }, customer: { kind: 'party-new', type: 'customers' }, deal: { kind: 'deal-new' }, supplier: { kind: 'party-new', type: 'suppliers' }, warehouse: { kind: 'warehouse-new' }, invoice: { kind: 'invoice-new' }, bill: { kind: 'bill-new' } }
/** The Quick Create choices (Settings › Navigation) this user may start: shown in the Transactions menu's "Start new" panel and, on phones, under the + button. */
/** The quick creates that start a master record: offered under Masters, not under Transactions › Start new. */
const QC_MASTERS = ['item', 'customer', 'supplier', 'warehouse']
/** Transactions: the user's Quick Create choices that are documents. Masters: every master this role may start. */
function useQuickCreate(where: 'transactions' | 'masters') {
  const app = useApp()
  const { prefs, can } = app
  const ids = where === 'masters' ? QC_MASTERS : prefs.quickCreate.filter(id => !QC_MASTERS.includes(id))
  return ids.filter(id => can(QC_MODULE[id], 'create') && app.shown(QC_MODULE[id]) && !(id === 'transfer' && companyHidesPage(app.data.company, 'inventory', 'transfers')) && roleOpensDrawer(app.role, QC_SPEC[id]!))
    // one style with the area lists beside it: "New stock transfer", not "Stock Transfer" (review 11 Dec, batch 6)
    .map(id => ({ id, label: newLabel(QUICK_ACTIONS.find(q => q.id === id)?.label ?? ''), run: () => app.openDrawer(QC_SPEC[id]) }))
}
function QuickCreate() {
  const app = useApp()
  const { prefs, openDrawer, can } = app
  const [open, setOpen] = useState(false)
  const run = (id: string) => {
    setOpen(false)
    const map: Record<string, DrawerSpec> = { transfer: { kind: 'transfer-new' }, mr: { kind: 'mr-new' }, po: { kind: 'po-new' }, so: { kind: 'so-new' }, enquiry: { kind: 'enquiry-new' }, item: { kind: 'item-new' }, customer: { kind: 'party-new', type: 'customers' }, deal: { kind: 'deal-new' }, supplier: { kind: 'party-new', type: 'suppliers' }, warehouse: { kind: 'warehouse-new' }, invoice: { kind: 'invoice-new' }, bill: { kind: 'bill-new' } }
    openDrawer(map[id])
  }
  return (
    <div className="popover-anchor">
      <button className="btn btn-primary" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="menu" aria-label={t('Quick Create')} data-testid="quick-create"><Plus size={16} /> <span className="qc-label">{t('Quick Create')}</span></button>
      {open && <>
        <div className="click-away" onClick={() => setOpen(false)} />
        <div className="popover menu right" role="menu">
          {prefs.quickCreate.filter(id => can(QC_MODULE[id], 'create') && app.shown(QC_MODULE[id]) && !(id === 'transfer' && companyHidesPage(app.data.company, 'inventory', 'transfers')) && roleOpensDrawer(app.role, QC_SPEC[id]!)).map(id => <button key={id} role="menuitem" onClick={() => run(id)}>{newLabel(QUICK_ACTIONS.find(q => q.id === id)?.label ?? '')}</button>)}
          {!prefs.quickCreate.length && <div className="muted small pad-s">No actions chosen. Pick them in Settings › Navigation.</div>}
        </div>
      </>}
    </div>
  )
}

/** A menu that closes the way people expect (UX review 11 Dec, problem 23): Escape, a click anywhere outside it (the click
 *  still reaches what it was aimed at, nothing sits over the page) and moving to another page. */
function useDismiss(open: boolean, close: () => void, routeKey: string) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); ref.current?.querySelector<HTMLButtonElement>('button')?.focus() } }
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close() }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown, true)
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown, true) }
  }, [open, close])
  // a new page closes it
  const first = useRef(routeKey)
  useEffect(() => { if (first.current !== routeKey) { first.current = routeKey; close() } }, [routeKey, close])
  return ref
}

function UserMenu() {
  const { data, prefs, setPrefs, user, role, navigate, can, toast, setTour, signOut, server, route } = useApp()
  const [open, setOpen] = useState(false)
  const close = useMemo(() => () => setOpen(false), [])
  const ref = useDismiss(open, close, JSON.stringify(route))
  // each font's name is written in that font, so the list needs their files once it opens
  useEffect(() => { if (open) loadAllFonts() }, [open])
  return (
    <div className="popover-anchor" ref={ref}>
      <InstallSteps />
      <button className="user-btn" onClick={() => setOpen(o => !o)} aria-expanded={open} data-testid="user-menu" title={tAttr('Your account: display, help and sign out')}>
        <span className="avatar big">{user.name.split(' ').map(x => x[0]).join('').slice(0, 2)}</span>
        <span className="user-meta hide-sm"><b>{user.name.split(' ')[0]}</b><span>{tRole(role.name)}</span></span>
      </button>
      {open && <>
        <div className="popover menu right user-pop" role="menu">
          <button role="menuitem" className="um-signout" onClick={() => { setOpen(false); signOut() }} data-testid="sign-out-top"><span><LogOut size={15} /> {t('Sign out')}</span><span className="muted small">{t('Back to the start screen')}</span></button>
          {!server && <><div className="menu-sep" />
          <div className="popover-title small muted">{t('Switch user (demo)')}</div></>}
          {!server && data.users.filter(u => u.active).map(u => {
            const r = data.roles.find(x => x.id === u.roleId)
            return <button key={u.id} role="menuitemradio" aria-checked={u.id === user.id} className={u.id === user.id ? 'on' : ''} data-testid={`as-${u.roleId}`}
              onClick={() => { setOpen(false); setPrefs(p => ({ ...p, currentUser: u.id, branch: u.branches === 'all' ? p.branch : u.branches[0], warehouse: 'all' })); navigate({ module: 'reports' }); toast('info', `Signed in as ${u.name} (${r?.name}).`) }}>
              <b>{u.name}</b><span className="muted small">{tRole(r?.name)}{u.branches === 'all' ? ' · all branches' : ` · ${u.branches.map(b => data.branches.find(x => x.id === b)?.name).join(', ')}`}</span></button>
          })}
          <div className="menu-sep" />
          <div className="popover-title small muted">{t('Display')}</div>
          <button role="menuitem" onClick={() => { setOpen(false); setPrefs(p => ({ ...p, navLayout: p.navLayout === 'top' ? 'sidebar' : 'top' })) }} data-testid="layout-toggle"
            title={tAttr(prefs.navLayout === 'top' ? 'Switch to left menu' : 'Switch to top menu')}>{prefs.navLayout === 'top' ? <PanelLeft size={15} /> : <PanelTop size={15} />} {t(prefs.navLayout === 'top' ? 'Use left menu' : 'Use top menu')}</button>
          <button role="menuitemcheckbox" onClick={() => { setOpen(false); setPrefs(p => ({ ...p, dark: !p.dark })) }} aria-checked={!!prefs.dark} data-testid="dark-toggle"
            title={tAttr(prefs.dark ? 'Switch to light mode' : 'Switch to dark mode')} aria-label={prefs.dark ? 'Switch to light mode' : 'Switch to dark mode'}>{prefs.dark ? <Sun size={15} /> : <Moon size={15} />} {t(prefs.dark ? 'Light mode' : 'Dark mode')}</button>
          <div className="look-pick" role="group" aria-label={t('Look')} data-testid="look-pick">
            {([['company', 'Company theme'], ['daylight', 'Daylight'], ['midnight', 'Midnight'], ['classic', 'Classic']] as const).map(([id, name]) => <button key={name} role="menuitemradio" aria-checked={(prefs.look ?? 'daylight') === id} className={cx('look-opt', `look-${id}`, (prefs.look ?? 'daylight') === id && 'on')}
              onClick={() => { setOpen(false); setPrefs(p => ({ ...p, look: id })) }} data-testid={`look-${id}`}><i aria-hidden />{t(name)}</button>)}
          </div>
          <div className="ts-pick" role="group" aria-label={t('Text size')} data-testid="text-size">
            <span className="small muted">{t('Text size')}</span>
            {([['smaller', 'A', 'Smaller text'], ['small', 'A', 'Small text'], ['normal', 'A', 'Normal text'], ['large', 'A', 'Large text'], ['larger', 'A', 'Larger text']] as const).map(([id, a, name], i) => <button key={id} type="button" role="menuitemradio" aria-checked={(prefs.textSize ?? 'normal') === id} aria-label={t(name)} title={t(name)}
              className={cx('ts-opt', `ts-opt-${i}`, (prefs.textSize ?? 'normal') === id && 'on')} onClick={() => setPrefs(p => ({ ...p, textSize: id === 'normal' ? undefined : id }))} data-testid={`text-size-${id}`}>{a}</button>)}
          </div>
          <div className="font-pick" role="group" aria-label={t('Font')} data-testid="font-pick">
            <span className="small muted">{t('Font')}</span>
            {FONTS.map(f => <button key={f.id} type="button" role="menuitemradio" aria-checked={(prefs.font ?? DEFAULT_FONT) === f.id} className={cx('font-opt', `font-opt-${f.id}`, (prefs.font ?? DEFAULT_FONT) === f.id && 'on')}
              onClick={() => setPrefs(p => ({ ...p, font: f.id === DEFAULT_FONT ? undefined : f.id }))} data-testid={`font-${f.id}`}>{t(f.name)}</button>)}
          </div>
          <button role="menuitem" onClick={() => { setOpen(false); setPrefs(p => ({ ...p, density: p.density === 'compact' ? 'comfortable' : 'compact' })) }} data-testid="density-menu">{prefs.density === 'compact' ? <Rows3 size={15} /> : <Rows4 size={15} />} {t(prefs.density === 'compact' ? 'Comfortable tables' : 'Compact tables')}</button>
          <button role="menuitem" onClick={() => { setOpen(false); setPrefs(p => { const d = defaultPrefs(); return { ...p, navLayout: d.navLayout, sidebarCollapsed: false, presentation: false, dark: undefined, look: undefined, density: undefined, font: undefined, textSize: undefined } }); toast('info', t('Display set back to the standard look.')) }}
            title={t('Menu, colours, font, text size and table spacing go back to the standard look. Your data and reports are not changed.')} data-testid="display-reset"><RotateCcw size={15} /> {t('Reset display')}</button>
          <InstallAppItem onDone={close} />
          <button role="menuitem" onClick={() => { setOpen(false); navigate({ module: 'reports', page: 'help' }) }} data-testid="menu-help"><BookOpen size={15} /> {t('Help & User Manual')}</button>
          <button role="menuitem" onClick={() => { setOpen(false); navigate({ module: 'reports' }); setTimeout(() => setTour(true), 250) }} data-testid="tour-start"><Compass size={15} /> {t('Take the product tour')}</button>
          {can('settings', 'view') && <button role="menuitem" onClick={() => { setOpen(false); navigate({ module: 'settings', page: 'company' }) }}>{t('Company profile and theme…')}</button>}
          {can('settings', 'view') && <button role="menuitem" onClick={() => { setOpen(false); navigate({ module: 'settings', page: 'users' }) }}>{t('Users & roles…')}</button>}
        </div>
      </>}
    </div>
  )
}

/** Phones: the top bar (menu, alerts, branch and search) slides away while the page is scrolled down, so the screen is
 *  left to the work, and comes back as soon as the page is scrolled up a little or reaches the top (mobile review 15 Dec).
 *  It stays while anything in it has focus, so a search being typed or a branch being chosen never slides away. */
function useHideOnScroll(on: boolean, ref: { current: HTMLElement | null }) {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    if (!on) return
    let last = window.scrollY, raf = 0
    const tick = () => {
      raf = 0
      const y = window.scrollY, d = y - last
      if (y < 80 || ref.current?.contains(document.activeElement)) { setHidden(false); last = y; return }
      if (d > 12) { setHidden(true); last = y } else if (d < -12) { setHidden(false); last = y }
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(tick) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf) }
  }, [on, ref])
  return [on && hidden, setHidden] as const
}

export function Topbar({ onMenu, hideSearch }: { onMenu?: () => void; hideSearch?: boolean } = {}) {
  useRecordRecent()
  const headRef = useRef<HTMLElement>(null)
  const phone = useMedia('(max-width: 760px)')
  const [slid, setSlid] = useHideOnScroll(!!onMenu && phone, headRef)
  const notFound = useNotFoundShown() // a wrong #/settings address lights up nothing, like the menu
  const settingsMenu = useSettingsMenuOpen()
  const { idx, prefs, setPrefs, navigate, route, branchesAllowed, shown, server, switchCompany, busy, openDrawer, can } = useApp()
  const cos = server ? idx.data.myCompanies ?? [] : []
  const whs = idx.data.warehouses.filter(w => prefs.branch === 'all' || w.branchId === prefs.branch)
  // a picker with only one choice is not shown: the one branch or warehouse is named instead, and the forms fill it in
  const myBranches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const pins = (prefs.pinned.map(id => SHORTCUTS.find(s => s.id === id)).filter(Boolean) as typeof SHORTCUTS).filter(s => shown(s.route.module))
  return (
    <header ref={headRef} className={cx('topbar', slid && 'tb-slid')} onFocusCapture={slid ? () => setSlid(false) : undefined}>
      {onMenu && <button className="btn btn-ghost layout-toggle mob-menu-btn" onClick={onMenu} aria-label={t('Menu')} data-testid="mobile-menu"><Menu size={20} /></button>}
      {onMenu && <span className="mob-logo">{/* the full name, not the square mark, which read as a cut-off logo on phones (design review 11 Dec, D15). No tagline here: it would push the buttons onto a second row; the menu this bar opens shows it */}<Wordmark height={18} /></span>}
      <div className="ctx" role="group" aria-label={tAttr('Active location')}>
        {cos.length > 1 && <label className="ctx-sel ctx-company"><span>{t('Company')}</span>
          <select value={cos.find(c => c.current)?.id ?? ''} disabled={busy} onChange={e => void switchCompany(e.target.value)} data-testid="company-select" aria-label={t('Company')}>
            {cos.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>}
        {myBranches.length === 0
          ? <div className="ctx-sel"><span>{t('Branch')}</span>
            {can('branches', 'create')
              ? <button type="button" className="btn btn-ghost btn-sm ctx-setup" onClick={() => openDrawer({ kind: 'branch-new' })} data-testid="branch-setup"><Plus size={14} aria-hidden /> {t('Set up your first branch')}</button>
              : <b className="ctx-fixed" data-testid="branch-none">{t('No branch yet')}</b>}</div>
          : myBranches.length === 1
            ? <div className="ctx-sel"><span>{t('Branch')}</span><b className="ctx-fixed" data-testid="branch-fixed">{myBranches[0]!.name}</b></div>
            : <label className="ctx-sel"><span>{t('Branch')}<FieldHelp label={t('Branch')} hkey="scope-branch" text={FIELD_HELP['scope-branch']} /></span>
              <select value={prefs.branch} onChange={e => setPrefs(p => ({ ...p, branch: e.target.value, warehouse: 'all' }))} data-testid="branch-select">
                {branchesAllowed === 'all' && <option value="all">{t('All branches')}</option>}{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select></label>}
        {/* the Warehouse picker left the top bar on the user's request (9 Dec): each screen picks it in its location badge.
            With no warehouse yet, the set-up button stays here. */}
        {whs.length === 0 && myBranches.length > 0 && can('branches', 'create') && <div className="ctx-sel"><span>{t('Warehouse')}</span>
              <button type="button" className="btn btn-ghost btn-sm ctx-setup" onClick={() => openDrawer({ kind: 'warehouse-new' })} data-testid="warehouse-setup"><Plus size={14} aria-hidden /> {t('Add a warehouse')}</button></div>}
      </div>
      {!hideSearch && <GlobalSearch />}
      <div className="pins" role="group" aria-label={tAttr('Pinned shortcuts')}>
        {pins.map(s => {
          const active = route.module === s.route.module && (!s.route.page || s.route.page === route.page)
          return <button key={s.id} className={cx('pin', active && 'active')} onClick={() => navigate(s.route)} data-testid={`pin-${s.id}`}><Pin size={13} aria-hidden />{t(s.label)}</button>
        })}
      </div>
      <div className="top-actions">
        {/* menu layout and light/dark mode live in the account menu (UX-018: a calmer top bar) */}
        {/* the header Settings opens the same Settings menu as the top menu (review 11 Dec: "same word, different place");
            without a top menu (side menu, phone) it opens Settings itself */}
        {shown('settings') && <button className={cx('btn btn-ghost layout-toggle', route.module === 'settings' && !notFound && 'btn-on')} onClick={e => { if (!openTopMenu('settings', e.currentTarget)) navigate({ module: 'settings' }) }} data-testid="settings-btn" data-opens-menu title={t('Settings: company profile, users, rules, connections and data tools')} aria-label={t('Settings')} aria-expanded={settingsMenu}><Settings size={18} /><span className="hide-sm">{t('Settings')}</span></button>}
        <RecentButton />
        <Notifications />
        <button className="btn btn-ghost layout-toggle lang-btn" onClick={() => setPrefs(p => ({ ...p, lang: p.lang === 'ar' ? 'en' : 'ar' }))} data-testid="lang-toggle"
          title={prefs.lang === 'ar' ? 'English' : 'العربية'} aria-label={prefs.lang === 'ar' ? 'EN: Switch to English' : 'Switch to Arabic'}><Languages size={17} /><span>{prefs.lang === 'ar' ? 'EN' : 'ع'}</span></button>
        <FindProcess />
        <QuickActions />
        <TallyKeys />
        <GridKeys />
        {/* the user asked for the corner Quick Create to go (9 Dec): on a computer its choices are under Transactions › Start new;
            phones keep the + button, since their menu has no Start new panel */}
        {onMenu && <QuickCreate />}
        <OrgSwitcher compact={!!onMenu} />
        <UserMenu />
        <button className={cx('btn', prefs.presentation ? 'btn-on' : 'btn-ghost')} aria-pressed={prefs.presentation} onClick={() => setPrefs(p => ({ ...p, presentation: !p.presentation }))} title={tAttr('Presentation Mode: larger text and collapsed menu')} data-testid="presentation-toggle">
          <Presentation size={17} /> <span className="hide-sm">{t(prefs.presentation ? 'Exit presenting' : 'Present')}</span>
        </button>
      </div>
    </header>
  )
}


/** Keyboard-style barcode scanners type digits very fast and end with Enter. Catch scans outside inputs and open the item. */
export function useScanner() {
  const { idx, openDrawer, toast, booksReady } = useApp()
  useEffect(() => {
    let buf = '', last = 0
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input,textarea,select,[contenteditable]')) return
      const now = performance.now()
      if (now - last > 60) buf = ''
      last = now
      if (e.key === 'Enter') {
        if (buf.length >= 5 && !booksReady) toast('info', tr('Loading your books…'))
        else if (buf.length >= 5) {
          const hit = findByCode(idx.data.items, buf), it = hit?.it
          if (it) { openDrawer({ kind: 'item', sku: it.sku }); toast('info', `Scanned ${buf}: ${it.sku} ${it.name}${hit!.uom !== it.uom ? ` · 1 ${hit!.uom} = ${factorOf(it, hit!.uom)} ${it.uom}` : ''}`) } else toast('err', `Barcode ${buf} is not in the item master.`)
        }
        buf = ''
      } else if (/^[0-9A-Za-z-]$/.test(e.key)) buf += e.key
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [idx, openDrawer, toast, booksReady])
}
export { MODULES }

const OPEN_MENU = 'profix:open-menu'
/** Opens the top menu that holds this module. False when no top menu is on screen to open it. */
function openTopMenu(module: ModuleId, from: HTMLElement): boolean {
  const detail = { module, from, handled: false }
  window.dispatchEvent(new CustomEvent(OPEN_MENU, { detail }))
  return detail.handled
}
/** Whether the Settings top menu is open, for the header Settings button that opens it too; undefined when no top menu is on screen. */
let settingsMenuOpen: boolean | undefined
const settingsMenuSubs = new Set<() => void>()
const tellSettingsMenu = (v: boolean | undefined) => { settingsMenuOpen = v; settingsMenuSubs.forEach(f => f()) }
const useSettingsMenuOpen = () => useSyncExternalStore(f => { settingsMenuSubs.add(f); return () => { settingsMenuSubs.delete(f) } }, () => settingsMenuOpen)

/** Fits the top bar to the room it has: marks it data-fit="1 2 …" one step at a time (see styles.css) until its menus end
 *  before the Edit menu button. Measured again whenever the bar is drawn or changes size, so nothing covers anything. */
const FIT_STEPS = 7
function useBarFit(ref: React.RefObject<HTMLElement | null>) {
  const fit = useRef(() => {
    const nav = ref.current, items = nav?.querySelector<HTMLElement>('.tn-items')
    if (!nav || !items) return
    const fits = () => {
      const box = items.getBoundingClientRect(), kids = [...items.children].map(c => c.getBoundingClientRect()).filter(r => r.width)
      return !kids.length || Math.max(...kids.map(r => r.right)) - Math.min(...kids.map(r => r.left)) <= box.width
    }
    const steps: number[] = []
    nav.dataset.fit = ''; delete nav.dataset.tag
    while (!fits() && steps.length < FIT_STEPS) {
      // the tagline under the logo gives up its room before any word in the bar does
      if (steps.length === 2 && !nav.dataset.tag) { nav.dataset.tag = 'off'; if (fits()) break }
      steps.push(steps.length + 1); nav.dataset.fit = steps.join(' ')
    }
  })
  useLayoutEffect(() => { fit.current() })
  useEffect(() => {
    const run = () => fit.current()
    const ro = new ResizeObserver(run)
    if (ref.current) ro.observe(ref.current)
    // the company logo has its own width, known only once its image has loaded
    const mark = ref.current?.querySelector('.tn-logo')
    if (mark) ro.observe(mark)
    void document.fonts?.ready.then(run)
    return () => ro.disconnect()
  }, [ref])
}

/**
 * Horizontal top menu: one dropdown per menu group, same order, hiding and grouping as the sidebar.
 * For assistive technology each dropdown is a disclosure, not an ARIA menu: its button says open or closed (aria-expanded,
 * aria-controls) and the panel is a named group of ordinary buttons, because it also holds headings, hints, counts and the
 * eyes of Edit menu, which a role="menu" may not own (QA-A11Y-002). Tab walks the panel; the arrows, Home and End are extras.
 */
export function TopNav() {
  const app = useApp()
  const { prefs, route, navigate, views } = app
  const me = useMenuEdit()
  const fold = useFold()
  const [open, setOpen] = useState<string | null>(null)
  // UAT retest (6): whatever was picked in a menu, once the screen changes the menu is closed, so it never stays open over
  // the page the user went to (also covers screens reached from inside the menu by a route other than go())
  const routeKey = `${route.module}/${route.page ?? ''}`
  const [seenRoute, setSeenRoute] = useState(routeKey)
  if (seenRoute !== routeKey) { setSeenRoute(routeKey); if (open && closesMenu({ kind: 'route', changed: true })) setOpen(null) }
  // another control (the header Settings button) can open a menu here, so both open the same menu
  useEffect(() => {
    const h = (e: Event) => {
      const ev = e as CustomEvent<{ module: ModuleId; from: HTMLElement; handled: boolean }>
      const sec = menuSections(prefs).find(x => x.modules.includes(ev.detail.module) && me.mods(x.modules).some(m => navPages(isScreenBased(app.role.perms), m, me.pages(m), prefs.menu === 'full').length > 0))
      if (!sec) return
      ev.detail.handled = true
      opener.current = ev.detail.from
      setOpen(o => (o === sec.id ? null : sec.id))
      setTimeout(() => (ref.current?.querySelector('.tn-menu button') as HTMLElement | null)?.focus(), 0)
    }
    window.addEventListener(OPEN_MENU, h)
    return () => window.removeEventListener(OPEN_MENU, h)
  })
  const ref = useRef<HTMLElement>(null)
  useBarFit(ref)
  // the control outside this bar that opened the menu (the header Settings button); null when the menu's own button did
  const opener = useRef<HTMLElement | null>(null)
  const settingsOpen = !!open && !!menuSections(prefs).find(x => x.id === open)?.modules.includes('settings')
  useEffect(() => { tellSettingsMenu(settingsOpen) }, [settingsOpen])
  useEffect(() => () => tellSettingsMenu(undefined), [])
  useEffect(() => {
    // round 8: a press anywhere outside closes it, caught before the page can stop it, on touch screens as with a mouse
    const h = (e: PointerEvent | MouseEvent) => { if (ref.current && closesMenu({ kind: 'pointer', inside: ref.current.contains(e.target as Node), opener: !!(e.target as Element | null)?.closest?.('[data-opens-menu]') })) setOpen(null) }
    // Escape closes the menu and puts the keyboard back on the button that opened it
    const k = (e: KeyboardEvent) => { if (closesMenu({ kind: 'key', key: e.key })) setOpen(o => { if (o) (opener.current?.isConnected ? opener.current : ref.current?.querySelector(`[data-testid="topnav-${o}"]`) as HTMLElement | null)?.focus(); return null }) }
    // the keyboard leaving the menu bar (Tab past the last item) closes it too
    const f = (e: FocusEvent) => { const to = e.relatedTarget as Element | null; if (to && ref.current && closesMenu({ kind: 'focus', inside: ref.current.contains(to) || !!to.closest('[data-opens-menu]') })) setOpen(null) }
    const nav = ref.current
    document.addEventListener('pointerdown', h, true); window.addEventListener('keydown', k); nav?.addEventListener('focusout', f)
    return () => { document.removeEventListener('pointerdown', h, true); window.removeEventListener('keydown', k); nav?.removeEventListener('focusout', f) }
  }, [])
  /** Left and Right: the menu beside this one, opened when a menu is open (round 8). */
  const sideStep = (e: React.KeyboardEvent, from: string) => {
    const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>('.tn-items > .tn-group > .tn-btn') ?? [])]
    const i = btns.findIndex(b => b.dataset.testid === `topnav-${from}`)
    const n = menuBarStep(e.key, i, btns.length, document.documentElement.dir === 'rtl')
    if (n === null || i < 0) return false
    e.preventDefault()
    const next = btns[n]!, id = next.dataset.testid?.replace(/^topnav-/, '')
    next.focus()
    if (open && id) { setOpen(id); setTimeout(() => (ref.current?.querySelector('.tn-menu button') as HTMLElement | null)?.focus(), 0) }
    return true
  }
  const notFound = useNotFoundShown()
  const go = (r: Parameters<typeof navigate>[0]) => { setOpen(null); navigate(r) }
  return (
    <nav className={cx('topnav', prefs.menu === 'full' && 'tn-full')} aria-label={tAttr('Main menu')} ref={ref}>
      <button className="tn-logo" onClick={() => go({ module: 'reports' })} title={tAttr('Go to Home')}><Logo /></button>
      <div className="tn-items">
        {menuSections(prefs).map(sec => {
          const mods = me.mods(sec.modules).filter(m => navPages(isScreenBased(app.role.perms), m, me.pages(m), prefs.menu === 'full').length > 0)
          if (!mods.length) return null
          const single = mods.length === 1 ? moduleById(mods[0]) : null
          const label = t(single ? single.label : sec.label)
          // in the four-menu layout an entry screen of a module lights up Transactions, a master list Masters, anything else Reports
          // Home is not part of the Reports menu, so no menu lights up on Home (UX review 11 Dec, problem 5)
          const active = !notFound && !(SERVER && route.module === 'reports' && (route.page ?? app.defaultPage('reports')) === 'home') && (fullReport(prefs.menu, route.module, route.page ?? app.defaultPage(route.module)) ? sec.id === 'insights' : mods.some(id => curIn(route, app.defaultPage, id) !== null) || (prefs.menu !== 'full' && !SIMPLE_SECTIONS.some(x => x.modules.includes(route.module)) && sec.id === (TRANSACTIONS.some(x => x.module === route.module && x.page === (route.page ?? app.defaultPage(route.module))) ? 'transactions' : masterOf(route.module, route.page ?? app.defaultPage(route.module)) ? 'masters' : 'insights')))
          const isOpen = open === sec.id
          return (
            <div key={sec.id} className="tn-group">
              <button className={cx('tn-btn', active && 'active', isOpen && 'open')} aria-expanded={isOpen} aria-controls={isOpen ? `tn-panel-${sec.id}` : undefined} onClick={() => { opener.current = null; setOpen(isOpen ? null : sec.id) }} data-testid={`topnav-${sec.id}`}
                onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); opener.current = null; setOpen(sec.id); setTimeout(() => (ref.current?.querySelector('.tn-menu button') as HTMLElement | null)?.focus(), 0) } else sideStep(e, sec.id) }}>
                {single ? MODULE_ICON[single.id] : null}{label}<ChevronDown size={14} aria-hidden />
              </button>
              {isOpen && (
                <div className={cx('tn-menu', 'mega')} id={`tn-panel-${sec.id}`} role="group" aria-label={label}
                  onKeyDown={e => {
                    // keyboard: arrows move through the menu's buttons in reading order, Home and End jump to the ends;
                    // Left and Right go to the menu beside it (round 8), except in a text box, where they move the cursor
                    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.target as Element).closest('input, select, textarea')) { sideStep(e, sec.id); return }
                    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].filter(b => b.offsetParent !== null)
                    const n = menuItemStep(e.key, items.indexOf(document.activeElement as HTMLButtonElement), items.length)
                    if (n === null) return
                    e.preventDefault()
                    items[n]!.focus()
                  }}>
                  {!(mods.length === 1 && (mods[0] === 'masters' || mods[0] === 'transactions' || mods[0] === 'reports' || (!me.editing && mods[0] === 'settings')))
                    ? <div className="tn-col"><ModulesPanel mods={mods} me={me} go={go} onView={v => { setOpen(null); openSavedView(app, v) }} onDone={() => setOpen(null)} /></div>
                    : mods.map(id => {
                    const m = moduleById(id)
                    const modOff = me.editing && me.modHidden(id)
                    return (
                      <div key={id} className={cx('tn-col', modOff && 'menu-off')}>
                        <div className="tn-row"><button className={cx('tn-mod', curIn(route, app.defaultPage, id) !== null && 'active')} onClick={() => go({ module: id })}>{MODULE_ICON[id]}{t(m.label)}</button>
                          {me.editing && m.optional && <Eye_ hidden={modOff} label={m.label} onClick={() => me.toggleMod(id)} testid={`eye-${id}`} />}</div>
                        {!modOff && id === 'masters' && <MasterSubmenu variant="tn" here={curIn(route, app.defaultPage, id)} onGo={go} edit={me.editing ? me : undefined} onDone={() => setOpen(null)} />}
                        {!modOff && id === 'transactions' && <TxSubmenu variant="tn" onGo={go} edit={me.editing ? me : undefined} onDone={() => setOpen(null)} />}
                        {!modOff && mods.length === 1 && !me.editing && id === 'settings' && <PagePanel id={id} pages={menuPages(id, me.pages(id))} here={curIn(route, app.defaultPage, id)} go={go} />}
                        {!modOff && mods.length === 1 && id === 'reports' && <ReportsMenu variant="tn" go={go} views={views} onView={v => { setOpen(null); openSavedView(app, v) }} edit={me.editing ? me : undefined} />}
                        {!modOff && !(id === 'masters' || id === 'transactions') && !(mods.length === 1 && (id === 'reports' || (!me.editing && id === 'settings'))) && (() => { const all = menuPages(id, me.pages(id), prefs.menu === 'full'); const here = curIn(route, app.defaultPage, id); const f = me.editing ? null : fold(id, all, here, true); return <>{(f ? [...f.main, ...(f.shown ? f.more : [])] : all).map((p, pi, arr) => { const off = me.editing && me.pageHidden(id, p.id); const hd = reportHead(id, p.id, arr[pi - 1]?.id); return <Fragment key={p.id}>{hd && <div className="tn-sub">{t(hd)}</div>}<div className={cx('tn-row', off && 'menu-off')}>
                          <button className={cx('tn-page', here === p.id && 'active')} onClick={() => go(pageRoute(id, p.id))}>{t(p.label)}{AI_PAGES.has(`${id}:${p.id}`) && <AiBadge />}</button>
                          {me.editing && <Eye_ hidden={off} label={p.label} onClick={() => me.togglePage(id, p.id)} testid={`eye-${id}-${p.id}`} />}</div></Fragment> })}
                          {f && f.more.length > 0 && <div className="tn-row"><button className="tn-page menu-more" onClick={f.toggle} aria-expanded={f.shown} data-testid={`more-${id}`}>{f.shown ? t('Fewer') : `${t('More')} (${f.more.length})`}</button></div>}</> })()}
                        {id === 'reports' && views.length > 0 && mods.length !== 1 && <>
                          <div className="tn-sub"><Bookmark size={12} /> Saved views</div>
                          {views.map(v => <button key={v.id} className="tn-page" onClick={() => { setOpen(null); openSavedView(app, v.id) }} data-testid={`view-${v.name}`}>{v.name}</button>)}
                        </>}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
        {!me.editing && <div className="tn-group"><DemoGuide collapsed={false} nav /></div>}
      </div>
      <div className="tn-right">
        {me.editing && <button className="menu-edit-btn tn-edit" onClick={() => app.setPrefs(p => ({ ...p, menu: p.menu === 'full' ? 'simple' : 'full' }))} data-testid="menu-mode" title={tAttr(prefs.menu === 'full' ? 'Show only Masters, Transactions, Reports and Settings' : 'Show every module menu too')}>
          <LayoutGrid size={15} aria-hidden /><span>{prefs.menu === 'full' ? '4 menus' : 'All menus'}</span></button>}
        <button className={cx('menu-edit-btn tn-edit', me.editing && 'on')} onClick={() => me.setEditing(!me.editing)} data-testid="menu-edit" title={tAttr("Hide modules and screens you don't use")}>
          <PencilLine size={15} /><span>{me.editing ? t('Done') : me.hiddenCount ? `${t('Edit menu')} · ${me.hiddenCount} ${t('hidden')}` : t('Edit menu')}</span></button>
</div>
    </nav>
  )
}

/** Location trail above each page: Group › Module › Page. */
/** Back, at the start of every screen's top line (10 Dec request): returns to the screen the user came from, or,
 *  on the first screen of the tab, one level up (a master list to Masters, an entry list to its Transactions area,
 *  a module screen to the module's home, a module home to Home). Not shown on Home when there is nowhere to go back to. */
// 26 Dec (UAT: Back went round in circles): going up starts an empty list, and the screen that opens records its own
// address. Naming it here put #/reports in the list where Home is #/reports/home, so Home offered Back to Home.
function PageBack() {
  const { route, navigate, pagesOf, defaultPage } = useApp()
  useBackTrail()
  const pid = route.page ?? defaultPage(route.module)
  const prev = previousScreen()
  const nameOf = (h: string) => {
    const [mo, pg] = h.replace(/^#\/?/, '').split('/')
    const m = MODULES.find(x => x.id === mo)
    if (!m) return ''
    const p = pg ?? defaultPage(m.id)
    if (m.id === 'reports' && p === 'home') return 'Home'
    const mx = masterOf(m.id, p)
    if (mx) return mx.label
    const pg2 = pagesOf(m.id).find(x => x.id === p) ?? m.pages.find(x => x.id === p)
    return pg2 && p !== defaultPage(m.id) ? pg2.label : m.label
  }
  // one level up, when this is the first screen of the tab
  const tx = TRANSACTIONS.find(x => x.module === route.module && x.page === pid)
  const up: Route | null = route.module === 'reports' && pid === 'home' ? null
    : masterOf(route.module, pid) ? { module: 'masters' }
    : tx && route.module !== 'transactions' ? { module: 'transactions', page: tx.group }
    : pid !== defaultPage(route.module) ? { module: route.module }
    : { module: 'reports' }
  if (!prev && !up) return null
  const target = prev ? nameOf(prev) : up ? nameOf(`#/${up.module}${up.page ? '/' + up.page : ''}`) : ''
  const label = target ? `${t('Back to')} ${t(target)}` : t('Back')
  return <button type="button" className="page-back" onClick={() => { if (!goBack() && up) { clearTrail(); navigate(up) } }} title={label} aria-label={t('Back')} aria-description={label} data-testid="page-back" data-to={target}>
    <ArrowLeft size={15} aria-hidden /> <span>{t('Back')}</span></button>
}

export function Breadcrumbs() {
  const { route, prefs, navigate, pagesOf, defaultPage, shown, screenOpen } = useApp()
  const sec = prefs.sections.find(x => x.modules.includes(route.module))
  const m = moduleById(route.module)
  const pid = route.page ?? defaultPage(route.module)
  // a report opens on the whole window; Show the menus, in the corner, brings them back until another report is opened
  const whole = opensFull(route.module, pid) && screenOpen(route.module, pid) && (route.module === 'reports' || shown(route.module))
  useEffect(() => { if (!whole) return; openFull(); return leaveFull }, [whole, route.module, pid])
  const page = pagesOf(route.module).find(p => p.id === pid) ?? m.pages.find(p => p.id === pid)
  const mx = masterOf(route.module, pid)
  const tx = TRANSACTIONS.find(x => x.module === route.module && x.page === pid)
  const notFound = useNotFoundShown()
  // a wrong link sits in no menu, so the trail names no menu either: Home › Page not found (review 11 Dec, batch 6)
  if (notFound) return (
    <nav className="crumbs" aria-label={t('Breadcrumb')} data-testid="breadcrumbs">
      <PageBack />
      <button onClick={() => navigate({ module: 'reports' })} aria-label={t('Home')}><Home size={14} /></button>
      <ChevronRight size={13} aria-hidden /><span aria-current="page"><b>{t('Page not found')}</b></span>
      <span className="crumbs-help"><RefreshRound testid="screen-refresh" /><HelpButton /></span>
    </nav>
  )
  if (mx) return (
    <nav className="crumbs" aria-label={t('Breadcrumb')} data-testid="breadcrumbs">
      <PageBack />
      <button onClick={() => navigate({ module: 'reports' })} aria-label={t('Home')}><Home size={14} /></button>
      <ChevronRight size={13} aria-hidden /><button onClick={() => navigate({ module: 'masters' })}>{t('Masters')}</button>
      {/* the menu group the master sits under (Accounts, Inventory, HR & Payroll, CRM), so the trail follows the menu path
          Masters › Accounts › Customers even on a screen another module keeps (review 11 Dec, naming) */}
      {MASTER_GROUPS.some(g => g.id === mx.group) && <><ChevronRight size={13} aria-hidden /><button onClick={() => navigate({ module: 'masters', page: mx.group })} data-testid="crumb-master-group">{t(MASTER_GROUPS.find(g => g.id === mx.group)!.label)}</button></>}
      <ChevronRight size={13} aria-hidden /><span aria-current="page"><b>{t(mx.label)}</b></span>
      <span className="crumbs-help"><RefreshRound testid="screen-refresh" /><HelpButton /></span>
    </nav>
  )
  // the trail is built from the real route (UX review 11 Dec, problem 5): Home is not a page under Reports, so on Home
  // it reads "Home" alone, not "Home › Reports › Home"; the Reports step opens Reports itself, the Report Library
  if (route.module === 'reports' && pid === 'home') return (
    <nav className="crumbs" aria-label={t('Breadcrumb')} data-testid="breadcrumbs">
      <PageBack />
      <span aria-current="page" className="crumbs-home"><Home size={14} aria-hidden /> <b>{t('Home')}</b></span>
      <span className="crumbs-help"><RefreshRound testid="screen-refresh" /><HelpButton /></span>
    </nav>
  )
  const reportsHome = route.module === 'reports' && SERVER && pagesOf('reports').some(p => p.id === 'report-hub') ? 'report-hub' : undefined
  return (
    <nav className="crumbs" aria-label={t('Breadcrumb')} data-testid="breadcrumbs">
      <PageBack />
      <button onClick={() => navigate({ module: 'reports' })} aria-label={t('Home')}><Home size={14} /></button>
      {prefs.menu === 'full' ? fullReport(prefs.menu, route.module, pid) ? <><ChevronRight size={13} aria-hidden /><button data-testid="crumb-reports" onClick={() => navigate({ module: 'reports', page: pagesOf('reports').some(p => p.id === 'report-hub') ? 'report-hub' : undefined })}>{t('Reports')}</button></>
        : sec && sec.modules.length > 1 && <><ChevronRight size={13} aria-hidden /><span>{t(sec.label)}</span></>
        // the four-menu layout has no "Operations" or "Finance & Relationships" menu: the trail names the menu the screen
        // is reached from, Transactions, and opens its area (usability audit 9 Dec)
        : tx ? <><ChevronRight size={13} aria-hidden /><button onClick={() => navigate({ module: 'transactions', page: tx.group })}>{t('Transactions')}</button></>
        // a screen that is neither a transaction nor a master lights the Reports tab in the four-menu layout, so the trail
        // names Reports too and the two always agree (design review 11 Dec, D3)
        : !SIMPLE_SECTIONS.some(x => x.modules.includes(route.module)) && <><ChevronRight size={13} aria-hidden /><button data-testid="crumb-reports" onClick={() => navigate({ module: 'reports', page: pagesOf('reports').some(p => p.id === 'report-hub') ? 'report-hub' : undefined })}>{t('Reports')}</button></>}
      {/* a transaction screen names the Transactions group it sits under in the menu (Purchase, Production & Projects), not
          the module that keeps it (Finance, Procurement), so the trail and the menu use the same words (review problem 28) */}
      {!(reportsHome && pid === reportsHome) && <><ChevronRight size={13} aria-hidden />{tx && prefs.menu !== 'full'
        ? <button onClick={() => navigate({ module: 'transactions', page: tx.group })} data-testid="crumb-group">{t(TX_GROUPS.find(g => g.id === tx.group)?.label ?? m.label)}</button>
        : <button onClick={() => navigate({ module: route.module, page: reportsHome })}>{t(m.label)}</button>}</>}
      {page && <><ChevronRight size={13} aria-hidden /><span aria-current="page"><b>{t(page.label)}</b></span></>}
      {/* round 14: a role that cannot open the module sees "No access", so the report's Export and WhatsApp step aside (15 Dec role review) */}
      <span className="crumbs-help">{(!pid || screenOpen(route.module, pid)) && isReportPage(route.module, pid) && (route.module === 'reports' || shown(route.module)) && <ReportShare />}<RefreshRound testid="screen-refresh" /><HelpButton /></span>
    </nav>
  )
}

/** SME review P4: the phone menu as a modal dialog. Focus moves into it on open, Tab and Shift+Tab stay inside it, the page
 *  behind is inert (App sets that), Escape or a tap on the backdrop closes it and focus goes back to the button that opened
 *  it. A popup opened above it (a drawer, a "leave without saving" question) keeps its own Escape, since its keys never
 *  reach this sheet. */
export function MobileMenuSheet({ onClose }: { onClose: () => void }) {
  useBackLayer(onClose)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>(SHEET_FOCUSABLE)
    ;(first ?? ref.current)?.focus()
    return () => {
      // back to the button that opened it; when that is gone (the page changed), to the Menu button
      const back = opener && opener.isConnected && opener !== document.body ? opener : document.querySelector<HTMLElement>('[data-testid="mobile-menu"]')
      setTimeout(() => back?.focus(), 0)
    }
  }, [])
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); onClose(); return }
    if (e.key !== 'Tab' || !ref.current) return
    const list = Array.from(ref.current.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE)).filter(el => el.offsetParent !== null || el === document.activeElement)
    if (!list.length) { e.preventDefault(); return }
    const i = list.indexOf(document.activeElement as HTMLElement)
    if (e.shiftKey && (i <= 0)) { e.preventDefault(); list[list.length - 1].focus() }
    else if (!e.shiftKey && (i === -1 || i === list.length - 1)) { e.preventDefault(); list[0].focus() }
  }
  return (
    <div className="mob-sheet" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={t('Menu')} tabIndex={-1} className="mob-sheet-panel" onKeyDown={onKeyDown} data-testid="mobile-menu-sheet">
        <Sidebar mobile onNavigate={onClose} />
      </div>
    </div>
  )
}
const SHEET_FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Bottom tab bar on phones: the screens warehouse staff use most. */
export function MobileBar({ onMenu, inert }: { onMenu: () => void; inert?: boolean }) {
  const { navigate, route, shown, pagesOf } = useApp()
  const hrPage = (id: string) => pagesOf('hr').some(p => p.id === id)
  const tabs = [
    { id: 'home', label: 'Home', icon: <Home size={20} />, on: route.module === 'reports', go: () => navigate({ module: 'reports' }), show: true },
    { id: 'stock', label: 'Stock', icon: MODULE_ICON.inventory, on: route.module === 'inventory' && route.page === 'stock', go: () => navigate({ module: 'inventory', page: 'stock' }), show: shown('inventory') },
    { id: 'scan', label: 'Scan', icon: <ScanLine size={22} />, on: route.module === 'inventory' && (route.page ?? 'items') === 'items', go: () => { navigate({ module: 'inventory', page: 'items' }); setTimeout(() => (document.querySelector('.scan input') as HTMLInputElement | null)?.focus(), 80) }, show: shown('inventory'), main: true },
    { id: 'transfers', label: 'Transfers', icon: <ArrowLeftRight size={20} />, on: route.module === 'inventory' && route.page === 'transfers', go: () => navigate({ module: 'inventory', page: 'transfers' }), show: shown('inventory') },
    // round 14 (15 Dec role review): a role without stock (HR & Payroll) had only Home and Menu; it gets its own
    // everyday screens instead. Roles that see stock keep the bar exactly as it was.
    ...(!shown('inventory') && shown('hr') ? [
      { id: 'employees', label: 'Employees', icon: <Users size={20} />, on: route.module === 'hr' && route.page === 'employees', go: () => navigate({ module: 'hr', page: 'employees' }), show: hrPage('employees') },
      { id: 'leave', label: 'Leave', icon: <CalendarDays size={20} />, on: route.module === 'hr' && route.page === 'leave', go: () => navigate({ module: 'hr', page: 'leave' }), show: hrPage('leave') },
      { id: 'claims', label: 'Claims', icon: <ReceiptText size={20} />, on: route.module === 'hr' && route.page === 'claims', go: () => navigate({ module: 'hr', page: 'claims' }), show: hrPage('claims') },
    ] : []),
    { id: 'menu', label: 'Menu', icon: <Menu size={20} />, on: false, go: onMenu, show: true },
  ]
  return (
    <nav className="mob-bar" aria-label={tAttr('Quick tabs')} data-testid="mobile-bar" inert={inert || undefined}>
      {tabs.filter(x => x.show).map(x => <button key={x.id} className={cx('mob-tab', x.on && 'on', x.main && 'main')} onClick={x.go} data-testid={`mtab-${x.id}`}>{x.icon}<span>{t(x.label)}</span></button>)}
    </nav>
  )
}

export function useMedia(q: string) {
  const [m, setM] = useState(() => { try { return window.matchMedia(q).matches } catch { return false } })
  useEffect(() => { const mq = window.matchMedia(q); const h = () => setM(mq.matches); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h) }, [q])
  return m
}
