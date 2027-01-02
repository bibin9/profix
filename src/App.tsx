import { HelpPage } from './components/Help'
import { RecordPreviewHost } from './components/RecordPreview'
import { SelectSearchPreviewHost } from './components/SelectSearchPreview'
import { SelectSearchBatchesHost } from './components/ItemBatches'
import { AppProvider, KeptApp, MODULES, askedForReports, useApp, type Route } from './lib/store'
import { replaceScreen } from './lib/backTrail'
import { Fragment, Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { Sidebar, Topbar, TopNav, useScanner, Breadcrumbs, MobileBar, MobileMenuSheet, useMedia, GlobalSearch } from './Shell'
import { Login, ServerLogin } from './components/Login'
import { IndustryPick, INDUSTRY_PICKED, industryPicked } from './components/IndustryPick'
import { Tour } from './components/Tour'
import { Drawers } from './drawers/Drawers'
import { DocumentViewerHost } from './components/DocumentViewer'
import { Keep } from './components/Keep'
import { Btn, Toasts, EmptyState, FocusBox } from './components/ui'
import { DatePopHost } from './components/DatePop'
import { FullViewExit } from './components/FullView'
import { t, tf, tAttr } from './lib/i18n'
// screens with charts load when first opened, so the chart code is not in the first download (redesign 9 Dec)
const Overview = lazy(() => import('./reports/Overview').then(m => ({ default: m.Overview })))
const Insights = lazy(() => import('./reports/Insights').then(m => ({ default: m.Insights })))
import { HomePage } from './reports/Home'
const ReportView = lazy(() => import('./reports/ReportView').then(m => ({ default: m.ReportView })))
import { reportById } from './reports/defs'
const ReportBuilder = lazy(() => import('./reports/Builder').then(m => ({ default: m.ReportBuilder })))
const ReportGroupPage = lazy(() => import('./reports/Builder').then(m => ({ default: m.ReportGroupPage })))
import { isReportGroup } from './lib/transactions'
import { SalesReportsPage } from './reports/SalesReports'
import { PurchaseReportsPage } from './reports/PurchaseReports'
import { ServerCatalogueReportsPage } from './pages/ServerCatalogueReports'
import { ServerOnlyNote } from './pages/ServerProcReports'
import { MisBoundary, MisLoading } from './reports/mis/shell'
import { AppErrorBoundary } from './components/AppErrorBoundary'
// the MIS report screens load on first use, with their charts, so the first screen stays light
const ReportHub = lazy(() => import('./reports/mis/ReportHub'))
const ReportExplorer = lazy(() => import('./reports/explorer/ReportExplorer'))
const ExecutiveMis = lazy(() => import('./reports/mis/ExecutiveMis'))
const ProfitabilityPage = lazy(() => import('./reports/mis/Profitability'))
const PrintTemplatesPage = lazy(() => import('./pages/PrintTemplates').then(m => ({ default: m.PrintTemplatesPage })))
const MyDashboards = lazy(() => import('./reports/dash/MyDashboards'))
const SalesPerformancePage = lazy(() => import('./reports/SalesPerformance').then(m => ({ default: m.SalesPerformancePage })))
import { ReportPrintHead, rowsFirst } from './components/ReportShare'
import { WORKSPACE_MODULES } from './pages/workspaceModules'
const Workspace = lazy(() => import('./pages/Workspace').then(m => ({ default: m.Workspace })))
import { ApprovalsPage, AuditLog } from './pages/Approvals'
import { DeletedDocuments } from './pages/DeletedDocuments'
import { BackupsPage } from './pages/Backups'
import './components/ChainDelete.css'
import { CustomFieldsPage, WorkflowsPage } from './pages/Customize'
import { ProcessSetupPage } from './pages/ProcessSetup'
import { ProcessFieldAsk } from './components/ProcessBox'
import { ApiPage } from './pages/Api'
import { WebShopPage } from './pages/WebShop'
import { CountryPage } from './pages/Country'
import { AssistPage } from './pages/Assist'
import { ModulePage } from './pages/Modules'
import { OwnListsPage } from './pages/ServerMasters'
import { MastersHome } from './pages/Masters'
import { TransactionsHub, ControlsPage } from './pages/Trade'
import { DataImportPage, showTallyLive } from './pages/DataImport'
import { MASTERS, masterById } from './lib/masters'
import { routeAlias } from './lib/routeAlias'
import { isWrongAddress, isWrongPage } from './lib/notFound'
import { NotFoundPage } from './components/NotFound'
import { FS_TAB_KEY, handTab, insideOf } from './lib/oneHome'
import { NavigationSettings, DemoSettings, CompanySettings, DangerZonePage } from './pages/Settings'
import { UsersRoles } from './pages/Users'
import { cx } from './lib/util'
import { AdminConsole, BlockedCompany, OrganizationPage, TenantRoot, useAdminRoute, useTabTitle, useTenant } from './components/Tenancy'
import { ServerCompaniesPage } from './components/ServerCompanies'
import { SERVER, isLightScreen, loadStats } from './lib/server'
import { accessBlock, ls, ss } from './lib/tenants'
import { companyHidesModule, companyHidesPage, editionHidesPage, editionName, industryLabel, serverLacksPage } from './lib/industry'
import { WhatsAppPage } from './pages/WhatsApp'
import { WhatsAppServerPage } from './pages/WhatsAppServer'
import { AssistSettingsPage } from './pages/AssistSettings'
import { MailSettingsPage } from './pages/MailSettings'
import './reports/rx/rx.css'
// the shared design system comes last, so its colours, cards and spacing hold on every page (UX review 11 Dec, D1 to D16)
import './design.css'
// round 8 (older screens): Page not found, menus, Company Profile index, Users & Roles summary and phone fixes
import './r8-older.css'
// round 9 (UAT retest): a document panel on a phone, and the Page not found search box and Home button
import './r9-look.css'
import './r10-look.css'
import './touch.css'
import './full-names.css'
import './grid-tools.css'
// client 27 Dec: Edit and Delete in one place on every record, and large entry popups
import './edit-delete.css'
import './components/slide.css'
import './components/reportFilters.css'
import './usability-21dec.css'
import './row-height.css'
import './classic.css'
import './components/reportLean.css'
import { RepExtras } from './components/RepExtras'
import './components/repExtras.css' // after reportLean.css
import './components/pinnedBar.css'
import './components/datePop.css'

/** While the books load: how many of the lists have arrived, so a slow connection shows progress rather than a still screen. */
function ServerWait() {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 300); return () => clearInterval(t) }, [])
  const { asked, done } = loadStats
  return <div className="login server-wait" data-testid="server-wait" role="status" aria-live="polite"><span className="spinner" aria-hidden /> {t('Loading your books…')}
    {asked > 2 && <span className="muted small" data-testid="server-wait-count"> {Math.min(done, asked)} of {asked}</span>}</div>
}
/** A screen, or a document, opened while the books are still on their way behind Workflow Studio or My Tasks (24 Dec). */
function BooksWait() {
  const { booksFailed, refresh, refreshing } = useApp()
  return booksFailed && !refreshing
    ? <EmptyState title="Your books could not be loaded" action={<Btn variant="primary" onClick={() => void refresh()} data-testid="books-again">{t('Try again')}</Btn>}>{t('Check the connection and try once more.')}</EmptyState>
    : <div className="books-wait" data-testid="books-wait" role="status" aria-live="polite"><span className="spinner" aria-hidden /> {t('Loading your books…')}</div>
}
function Gate() {
  const { signedIn, server, serverReady, sessionHeld } = useApp()
  useTabTitle()
  // the session ended with work open: the screen stays mounted (and inert) behind the sign-in, so nothing typed is lost (UX-022)
  if (server && serverReady && (signedIn || sessionHeld)) return <><Main held={sessionHeld} />{sessionHeld && <FocusBox className="session-held" testid="session-held" label={t('Sign in again')} onKeyDown={e => e.stopPropagation()}><ServerLogin /></FocusBox>}</>
  if (server) return !serverReady ? <ServerWait /> : <><ServerLogin /><Toasts /></>
  return <DemoGate signedIn={signedIn} />
}
function DemoGate({ signedIn }: { signedIn: boolean }) {
  const { tenant } = useTenant()
  const admin = useAdminRoute()
  const [picked, setPicked] = useState(industryPicked)
  // once someone has signed in, signing out goes back to the sign-in screen, not the industry screen
  useEffect(() => { if (signedIn && !picked) { ss.set(INDUSTRY_PICKED, '1'); setPicked(true) } }, [signedIn, picked])
  if (admin) return <><AdminConsole /><Toasts /></>
  const blocked = accessBlock(tenant)
  if (blocked) return <><BlockedCompany reason={blocked} /><Toasts /></>
  if (signedIn) return <Main />
  return picked ? <><Login onChangeIndustry={() => { ss.remove(INDUSTRY_PICKED); setPicked(false) }} /><Toasts /></> : <><IndustryPick onDone={() => setPicked(true)} /><Toasts /></>
}
/** A report's own screen, by its page name; undefined when the page is not one report. The page itself and the Report Explorer draw the same one. */
const reportScreen = (rp: string) => rp === 'builder' ? <ReportBuilder /> : rp === 'sales-reports' ? <SalesReportsPage /> : rp === 'purchase-reports' ? <PurchaseReportsPage /> : rp === 'sales-performance' ? <SalesPerformancePage /> : rp === 'category-brand' ? (SERVER ? <ServerCatalogueReportsPage /> : <ServerOnlyNote what="Category & Brand Reports" />)
  : rp === 'profitability' ? <MisBoundary><Suspense fallback={<MisLoading />}><ProfitabilityPage /></Suspense></MisBoundary> : reportById(rp) ? <ReportView key={rp} id={rp} /> : undefined
const drawReport = (r: Route) => <Suspense fallback={<MisLoading />}>{r.module === 'reports' ? reportScreen(r.page ?? '') : <ModulePage route={r} />}</Suspense>

function Main({ held }: { held?: boolean } = {}) {
  const { route, prefs, shown, role, defaultPage, can, data, navigate, pagesOf, allPagesOf, screenOpen, booksReady, closeAllDrawers } = useApp()
  const mobile = useMedia('(max-width: 760px)')
  // SME review P2: a narrow tablet (761 to 819 px, where the top bar was measured to wrap onto two rows in English) gets the
  // phone's compact menu (the Menu button and its sheet) in place of the full menu; the rest of the screen stays the desktop one
  const tabletNav = useMedia('(min-width: 761px) and (max-width: 819px)')
  const compactNav = mobile || tabletNav
  const [menu, setMenu] = useState(false)
  // the phone menu closes when an entry panel opens, so it never covers the form (UAT review F12);
  // screens already close it when picked, and opening a group in the menu must leave it open
  const { drawers } = useApp()
  useEffect(() => { if (drawers.length) setMenu(false) }, [drawers.length])
  // phones and tablets (mobile review 15 Dec): a new screen opens at its top, with its title in view, instead of at the
  // depth the last screen was scrolled to. A laptop with a mouse is left as it was.
  const touch = useMedia('(pointer: coarse)')
  // (26 Dec: a screen Back returned to stays where it was scrolled to)
  const { screens } = useApp()
  const here = screens.at(-1)!
  const [seen] = useState(() => new Set<number>())
  useEffect(() => { if (touch && !seen.has(here.key)) window.scrollTo(0, 0); seen.add(here.key) }, [touch, here.key, seen])
  useScanner()
  const { markDemo, toast } = useApp()
  // first visit after creating a company
  useEffect(() => { const w = ss.get('qanat.welcome'); if (w) { ss.remove('qanat.welcome'); toast('ok', `Welcome to ${w}. Its books are completely separate from your other companies.`) } }, [toast])
  const vk = `v:${route.module}:${route.page ?? defaultPage(route.module)}`
  useEffect(() => { markDemo(vk) }, [vk, markDemo])
  // an old address that only leads to another screen is replaced by it, in the browser's history and in Back's list,
  // so Back and the browser's back skip it instead of being sent forward again (10 Dec, Back on every screen)
  const redirect = useCallback((r: Route) => { const h = `#/${r.module}${r.page ? '/' + r.page : ''}`; replaceScreen(h); navigate(r) }, [navigate])
  // an old or typed address such as #/masters/items opens the screen at its own module's address
  useEffect(() => { const x = route.module === 'masters' && route.page && route.page !== 'home' ? masterById(route.page) : undefined; if (x) redirect({ module: x.module, page: x.page }) }, [route, redirect])
  // an address for a screen that lives in another module (#/sales/customers, #/procurement/bills, #/finance/bank-cash)
  // opens that screen at its own address instead of "Page not found" (retest review 11 Dec)
  const alias = routeAlias(route.module, route.page)
  useEffect(() => { if (alias) { if (route.page === 'tally-connector') showTallyLive(); redirect(alias) } }, [alias, redirect, route.page])
  // a statement that is a tab of Financial Statements (13 Dec, one home per report): its old address opens that page at
  // its tab, when the company and role have both; otherwise the old screen shows as before (e.g. "Not in this edition")
  const inside = insideOf(route.module, route.page)
  const insideTo = inside && allPagesOf(inside.module).some(p => p.id === inside.page) && allPagesOf(route.module).some(p => p.id === route.page) ? inside : undefined
  // the move waits for the browser's own step to the old address to be recorded first (a link inside the app changes the
  // address and this screen in one go), so Back from the statement returns to the screen the link was on, not further up
  useEffect(() => {
    if (!insideTo) return
    let done = false
    const go = () => { if (done) return; done = true; window.removeEventListener('hashchange', go); clearTimeout(timer); try { ls.set(insideTo.key ?? FS_TAB_KEY, insideTo.tab) } catch { /* ignore */ } handTab(insideTo.key ?? FS_TAB_KEY, insideTo.tab); redirect({ module: insideTo.module, page: insideTo.page }) }
    const timer = setTimeout(go, 60)
    window.addEventListener('hashchange', go)
    return () => { done = true; window.removeEventListener('hashchange', go); clearTimeout(timer) }
  }, [insideTo, redirect])
  // the server's Dashboard is part of Home now: an old link or bookmark goes there, and the trail says Home (UX-015)
  useEffect(() => { if (SERVER && route.module === 'reports' && route.page === 'overview') redirect({ module: 'reports', page: 'home' }) }, [route, redirect])
  // a shared #/reports link opens Reports, the Report Library, after sign-in too; Home has its own address (UX review 11 Dec, problem 5)
  // the Report Library, or the Report Explorer in a company that has switched the library off (every link to the library then leads there)
  const reportList = ['report-hub', 'report-explorer'].find(x => pagesOf('reports').some(p => p.id === x))
  useEffect(() => { if (route.module === 'reports' && !route.page && askedForReports()) redirect({ module: 'reports', page: reportList ?? 'home' }) }, [route, redirect, reportList])
  useEffect(() => { if (route.module === 'reports' && route.page === 'report-hub' && reportList === 'report-explorer' && companyHidesPage(data.company, 'reports', 'report-hub')) redirect({ module: 'reports', page: 'report-explorer' }) }, [route, redirect, reportList, data.company])
  // the Report Library is the one list of reports (10 Dec): an old All Reports link or bookmark opens it
  useEffect(() => { if (route.module === 'reports' && route.page === 'library') redirect({ module: 'reports', page: 'report-hub' }) }, [route, redirect])
  // UAT 11 Dec: a chart's label measuring span keeps its last word (e.g. "Abu Dhabi") at the end of the page; empty it when the screen changes
  useEffect(() => { document.getElementById('recharts_measurement_span')?.replaceChildren() }, [route])
  let page: React.ReactNode
  // the home page has its own big search box, so the top bar's box steps aside there: one search on screen (8 Dec)
  let homeSearch = false
  // round 8: an address that is no screen at all (#/item) says Page not found and offers the screens it likely meant, instead of
  // opening the landing page with no word of why; an empty address and #/home still open the landing page
  const wrongAddress = isWrongAddress(location.hash, m => MODULES.some(x => x.id === m), m => !!routeAlias(m))
    || isWrongPage(route.module, route.page?.split('?')[0], (m, p) => MODULES.some(x => x.id === m && x.pages.some(y => y.id === p)) || MASTERS.some(x => x.module === m && x.page === p) || (m === 'reports' && !!reportById(p)), (m, p) => !!routeAlias(m, p))
  if (alias || insideTo) page = null
  // the books are still on their way: a screen that needs them waits, rather than showing empty lists and zeros
  else if (!booksReady && !wrongAddress && !isLightScreen(route)) page = <BooksWait />
  else if (wrongAddress) page = <NotFoundPage />
  else if (route.page && editionHidesPage(data.company, route.module, route.page)) page = <EmptyState art="lock" title="Not in this edition">This screen is part of the Business edition. You are on {editionName(data.company)}. An Owner can change the edition in Settings › Company Profile › Industry and features.</EmptyState>
  else if (route.page && serverLacksPage(route.module, route.page)) page = SERVER ? <EmptyState art="lock" title="Not on the server yet">This screen cannot save to the server yet, so it is left out of the menus until it can. Nothing here is lost.</EmptyState> : <EmptyState art="lock" title="Only with the server">This screen is part of the server version, so it is left out of the offline demo.</EmptyState>
  else if (route.page && companyHidesPage(data.company, route.module, route.page)) page = <EmptyState art="lock" title="Switched off for this company">{tf('This screen is not used for {industry}. An Owner can switch it back on in Settings › Company Profile › Industry and features.', { industry: industryLabel(data.company) })}</EmptyState>
  // screen-level access (16 Dec): a screen left out of the role's list says so, whoever typed or shared its address
  else if (route.page && !screenOpen(route.module, route.page)) page = <EmptyState art="lock" title="No access">{tf('The {role} role cannot open this screen. Ask an Owner to add it in Settings › Users & Roles.', { role: t(role.name) })}</EmptyState>
  // a module switched off for the company says so, instead of blaming the role (usability audit UX-026)
  else if (route.module !== 'reports' && route.module !== 'masters' && route.module !== 'transactions' && companyHidesModule(data.company, route.module) && can(route.module, 'view')) page = <EmptyState art="lock" title="Switched off for this company">This module is not used for {industryLabel(data.company)}. An Owner can switch it back on in Settings › Company Profile › Industry and features.</EmptyState>
  else if (!shown(route.module) && route.module !== 'reports') page = <EmptyState art="lock" title="No access">The {role.name} role cannot open this module, or it is switched off. Ask an Owner to change it in Settings › Users & Roles.</EmptyState>
  else if (route.module === 'reports') {
    const rp = route.page ?? defaultPage('reports')
    const landing = rp === 'insights' || rp === 'overview' || (!reportById(rp) && !isReportGroup(rp) && !['approvals', 'assist', 'help', 'library', 'builder', 'sales-reports', 'purchase-reports', 'sales-performance', 'category-brand', 'report-hub', 'report-explorer', 'mis', 'profitability', 'my-dashboards'].includes(rp))
    page = rp === 'insights' ? (can('finance', 'view') ? <Insights /> : <EmptyState art="lock" title="No access">Company Insights includes receivables, payables and margin, so it needs view access to Finance. Your role ({role.name}) has its own dashboard under Reports.</EmptyState>)
      : rp === 'approvals' ? <ApprovalsPage /> : rp === 'assist' ? <AssistPage /> : rp === 'help' ? <HelpPage /> : rp === 'report-explorer' ? <MisBoundary><Suspense fallback={<MisLoading />}><ReportExplorer draw={drawReport} /></Suspense></MisBoundary>
      : reportScreen(rp) ? reportScreen(rp)
      : rp === 'my-dashboards' ? <MisBoundary><Suspense fallback={<MisLoading />}><MyDashboards /></Suspense></MisBoundary>
      : rp === 'report-hub' || rp === 'library' ? <MisBoundary><Suspense fallback={<MisLoading />}><ReportHub /></Suspense></MisBoundary> : rp === 'mis' ? <MisBoundary><Suspense fallback={<MisLoading />}><ExecutiveMis /></Suspense></MisBoundary>
      : isReportGroup(rp) ? <ReportGroupPage key={rp} group={rp} /> : <Overview />
    // the home page: one box that searches everything, above the dashboard (8 Dec request)
    // on the server the role dashboard is part of Home, so an old Dashboard link opens Home (usability audit UX-015)
    if ((rp === 'home' || rp === 'overview') && SERVER) { homeSearch = true; page = <HomePage search={<GlobalSearch home />} /> }
    else if (landing && SERVER) { homeSearch = true; page = <><div className="home-search-wrap"><GlobalSearch home /></div>{page}</> }
  }
  else if (route.module === 'masters') page = <MastersHome key={route.page ?? 'home'} group={route.page ?? 'home'} />
  else if (route.module === 'transactions') page = <TransactionsHub key={route.page ?? 'home'} group={route.page ?? 'home'} />
  // Data tools are for the Owner only (review 11 Dec, batch 6): another role that opens the address sees why it is closed
  else if (route.module === 'settings' && (route.page === 'demo' || route.page === 'danger') && !allPagesOf('settings').some(p => p.id === route.page)) page = <EmptyState art="lock" title="Only the Owner can open Data tools">{t('Sample data and Factory reset are kept for the company Owner.')}</EmptyState>
  else if (route.module === 'settings' && route.page === 'backups' && !allPagesOf('settings').some(p => p.id === 'backups')) page = <EmptyState art="lock" title="Only the Owner can open Backups">{t('Downloading the company data is kept for the company Owner.')}</EmptyState>
  else if (route.module === 'settings') page = route.page === 'backups' ? <BackupsPage /> : route.page === 'demo' ? <DemoSettings /> : route.page === 'danger' ? <DangerZonePage /> : route.page === 'organization' ? (SERVER ? <ServerCompaniesPage /> : <OrganizationPage />) : route.page === 'navigation' ? <NavigationSettings /> : route.page === 'users' ? <UsersRoles /> : route.page === 'audit' ? <AuditLog /> : route.page === 'deleted' && SERVER ? <DeletedDocuments /> : route.page === 'print-templates' ? <PrintTemplatesPage /> : route.page === 'custom-fields' ? <CustomFieldsPage /> : route.page === 'workflows' ? <WorkflowsPage /> : route.page === 'process' ? <ProcessSetupPage /> : route.page === 'api' ? <ApiPage /> : route.page === 'web-shop' ? <WebShopPage /> : route.page === 'whatsapp' ? (SERVER ? <WhatsAppServerPage /> : <WhatsAppPage />) : route.page === 'assist' && SERVER ? <AssistSettingsPage /> : route.page === 'email' && SERVER ? <MailSettingsPage /> : route.page === 'country' ? <CountryPage /> : route.page === 'controls' ? <ControlsPage /> : route.page === 'import' ? <DataImportPage /> : route.page === 'lists' && SERVER ? <OwnListsPage /> : <CompanySettings />
  else if (WORKSPACE_MODULES.includes(route.module) && (route.page ?? defaultPage(route.module)) === 'home') page = <Workspace module={route.module} />
  else page = <ModulePage key={route.module + route.page} route={route} />
  // the screens Back can return to stay drawn as they were left, behind this one (lib/keptScreens)
  const pageKey = route.module + '/' + (route.page ?? '')
  const [drawn] = useState(() => new Map<number, { key: string; page: React.ReactNode }>())
  for (const k of drawn.keys()) if (!screens.some(s => s.key === k)) drawn.delete(k)
  drawn.set(here.key, { key: pageKey, page })
  return (
    <div inert={held} aria-hidden={held || undefined} className={cx('app', mobile ? 'mobile-layout' : tabletNav ? 'tablet-nav' : prefs.navLayout === 'top' ? 'top-layout' : (prefs.sidebarCollapsed || prefs.presentation) && 'sb-collapsed', prefs.density === 'compact' && 'dense')}>
      <a className="skip" href="#main" data-testid="skip-link" onClick={e => { e.preventDefault(); const m = document.getElementById('main'); m?.focus(); m?.scrollIntoView({ block: 'start' }) }}>{t('Skip to content')}</a>
      {compactNav ? (menu && <MobileMenuSheet onClose={() => setMenu(false)} />)
        : prefs.navLayout === 'top' ? null : <Sidebar />}
      <div className="workspace" inert={(compactNav && menu) || undefined}>
        {!compactNav && prefs.navLayout === 'top' && <TopNav />}
        <Topbar onMenu={compactNav ? () => setMenu(m => !m) : undefined} hideSearch={homeSearch} />
        <main id="main" className={cx('content', route.module === 'reports' && (route.page ?? defaultPage('reports')) !== 'home' && 'rx', route.module !== 'reports' && rowsFirst(route.module, route.page ?? defaultPage(route.module)) && 'rx', rowsFirst(route.module, route.page ?? defaultPage(route.module)) && 'rep-lean')} tabIndex={-1}><Breadcrumbs />{!wrongAddress && (!route.page || screenOpen(route.module, route.page)) && (route.module === 'reports' || shown(route.module)) && <ReportPrintHead />}{screens.map(s => <Keep key={s.key} shown={s === here} className="page-anim" page><KeptApp shown={s === here}><AppErrorBoundary inline><Suspense fallback={<div className="page-loading" aria-busy="true" role="progressbar" aria-label={tAttr('Loading')} />}><Fragment key={s === here ? pageKey : drawn.get(s.key)?.key}>{s === here ? page : drawn.get(s.key)?.page}</Fragment></Suspense></AppErrorBoundary></KeptApp></Keep>)}</main>
      </div>
      {mobile && <MobileBar onMenu={() => setMenu(m => !m)} inert={menu} />}
      {booksReady ? screens.map(s => <Keep key={s.key} shown={s === here}><KeptApp shown={s === here}><Drawers /></KeptApp></Keep>) : drawers.length > 0 && <div className="books-wait-over" onClick={closeAllDrawers}><div className="card"><BooksWait /></div></div>}
      <RepExtras lean={rowsFirst(route.module, route.page ?? defaultPage(route.module))} page={pageKey} />
      <DocumentViewerHost />
      <RecordPreviewHost />
      <SelectSearchPreviewHost />
      <SelectSearchBatchesHost />
      <ProcessFieldAsk />
      <Toasts />
      <FullViewExit />
      <Tour />
    </div>
  )
}
export default function App() { return <><TenantRoot>{key => <AppProvider key={key}><Gate /></AppProvider>}</TenantRoot><DatePopHost /></> }
