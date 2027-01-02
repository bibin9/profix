import { FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { DateSpan } from '../components/DateSpan'
import { inSpan } from '../lib/customPeriod'
import { CommissionDashboard, CommissionPolicies, CommissionTargets, CommissionProcessing, CommissionApprovals, CommissionSettlements, CommissionReports } from './commission'
import { CrmSettingsPage } from './CrmSettings'
import { SlideTab, useSlide } from '../components/Slide'
import { DeleteRecord } from '../components/DeleteRecord'
import { CashVatPage } from '../components/CashVat'
import { ReturnRequestList } from '../drawers/ReturnRequest'
import { NotFoundPage } from '../components/NotFound'
import { compareRFQ } from '../lib/buying'
import { InactiveList } from '../components/ActiveState'
import { DepartmentsPage, ItemClassesPage, UnitsPage } from './MasterLists'
import { SERVER, saveItemOnServer, productWording, type PostingDocType } from '../lib/server'
import { PostingDraftTable, usePostingDrafts } from '../drawers/PostingDraft'
import { BankAccountsPage, CostCentresMaster, CustomerTypesPage, TitlesPage, IntercoServerPage, ItemListsPage, PlacesPage, StockClassesServer } from './ServerMasters'
import { compound, compoundHint, packPriceProblem } from '../lib/units'
import { cfRow, cfCols } from '../lib/customize'
import { userName } from '../lib/approvals'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useJustCreated } from '../components/justCreated'
// four charts (12 Dec): stock by branch loads with the chart library only when Items opens
import { itemChecks, displayCase, isStockItem } from '../lib/itemChecks'
import { ChevronLeft, Plus, Eye, ArrowLeftRight, ShoppingCart, FileUp, SlidersHorizontal, ListChecks, Truck, FileText, Search, Send } from 'lucide-react'
import { openImport } from './DataImport'
import { InlineNumber, DensityToggle } from '../components/TableBits'
import { useListColumns } from '../components/ColumnChooser'
import { t, tCount, tf, tStatus, tAttr, tfParts } from '../lib/i18n'
import { Pager } from '../components/Pager'
import { LAZY_FROM } from '../lib/lazyList'
import { updateItem } from '../lib/engine'
import { transitLeft } from '../lib/moneyfigures'
import { quoteWinRate } from '../lib/winRate'
import { costRestricted } from '../lib/costAccess'
import { soPanelStatus } from '../lib/chain'
import { soProgress } from '../lib/soProgress'
import { useApp, moduleById, type Route } from '../lib/store'
import { anyBranch, deliversAlone } from '../lib/docOrder'
import { useMedia } from '../Shell'
import { key, invoiceBalance, avgCostAsOf, stockLineValue, stockShown, stockTotal, notBelowZero, whInScope, docValue, soShippedShare, lastDeliveryDate } from '../lib/engine'
import { invoiceStatus } from '../lib/selling'
import { billBalance } from '../lib/accounting'
import { quoteApprovalOf, quoteStatus } from '../drawers/Quotes'
import { ProfitLoss, BalanceSheetPage, TrialBalancePage, GeneralLedger, JournalEntries, ChartOfAccounts, Bills, PaymentsList, BankCash } from './Finance'
import { StockEntries, StockCountPage, BatchesPage, SerialsPage, LandedCostsPage } from './Stock'
import { LandedChargeTypesPage } from './LandedChargeTypes'
import { usePicturesShown, withPictureCol } from '../components/ItemPicture'
import { BOMsPage, WorkOrdersPage, ProductionPlanPage } from './Manufacturing'
import { ProjectsList, TasksPage, TimesheetsPage, ServiceCallsPage, ShiftsPage } from './Projects'
import { CurrenciesPage, RevaluationPage } from './Fx'
import { GroupPage } from './Group'
import { EstimatesPage } from './Estimates'
import { poStatusOf, transferLeft } from '../lib/docFacts'
import { PO_STATUS_TABS } from '../lib/postatus'
import { QualityPage, ScorecardsPage } from './Quality'
import { RemindersPage } from './Reminders'
import { CommissionsPage } from './Commissions'
import { CashCollectionPage } from './CashCollection'
import { PickListsPage } from './Picking'
import { BackOrdersPage } from './BackOrders'
import { DailySalesPage, PendingDeliveriesPage } from './DailySales'
import { SubcontractingPage } from './Subcontracting'
import { ContactsPage, CampaignsPage, LeadsPage, ActivitiesPage, CrmReportsPage } from './Crm'
import { RecurringPage, CustomerAdvancesPage, BankRulesPage } from './Books'
import { PackagesPage } from './Shipping'
import { DeliveryNotesPage } from './DeliveryNotes'
import { LcPage } from './Lc'
import { ServerPayablesAgeingPage, ServerPayablesDuePage, ServerPurchaseRegisterPage, ServerGrnRegisterPage, ServerOnlyNote } from './ServerProcReports'
import { VatTransactionsPage } from './VatTransactions'
import { CancelledInvoicesPage } from './CancelledInvoices'
import { SalesRegisterPage, PurchaseRegisterPage } from './ServerRegisters'
import { ServerMaterialRequestsPage, ServerSupplierQuotesPage } from './ServerProcurement'
import { PaperPage } from './Paper'
import { ForecastPage, LeadRulesPage } from './CrmPlus'
import { RecruitmentPage, AppraisalsPage } from './Talent'
import { SupplierAdvancesPage, PaymentTermsPage } from './Terms'
import { CheckinPage } from './Checkin'
import { MusterPage } from './Muster'
import { PunchMachinesPage } from './PunchMachines'
import { PosPage, VariantsPage } from './Pos'
import { ServerVariantsPage, ServerCommissionsPage, ServerPackagesPage } from './ServerSelling'
import { PortalPage } from './Portal'
import { FinancialStatementsPage } from './FinancialStatements'
import { CostCentresPage, BudgetsPage, AssetsPage, PeriodClosePage, ClaimsPage, CashFlowPage } from './Control'
import { ChequesPage, StatementsPage, Vat201Page, CorporateTaxPage, OpeningBalancesPage } from './Tax'
import { EInvoicingPage } from './EInvoicing'
import { Employees, Documents, AttendancePage, LeavePage, PayrollPage, Gratuity } from './HR'
import { ServerEmployeesPage, ServerDocumentsPage, ServerAttendancePage, ServerLeavePage, ServerPayrollPage, ServerGratuityPage } from './ServerHr'
import { DataTable, type Col, type Row, type RowAction } from '../components/DataTable'
import { MoreCell } from '../components/MoreCell'
import { useGridControls } from '../components/GridControls'
import { RefreshButton, SortPicker } from '../components/ListTools'
import { FullViewButton } from '../components/FullView'
import { ListBulkActions, SelectBar, useSelection } from '../components/Selection'
import { ProfileLink } from '../components/ProfileLink'
import { Btn, Badge, PageHeader, ScopeBadge, StatusBadge, EmptyState, Section } from '../components/ui'
import { useEInvStatuses, einvTone } from '../components/EInvSend'
import { NewestNote } from '../components/NewestNote'
import type { ArtName } from '../components/Art'
import { grnBilling } from '../lib/grnBilling'
import { daysBetween, fmtAED, fmtQty, today, cx, round2, lastMonths } from '../lib/util'
import { Spark } from '../components/Kpi'
import { byUnit, fmtByUnit } from '../lib/metrics'
import type { Item, ModuleId } from '../lib/types'
import { findItem } from '../drawers/common'
import { MyWorkPage } from './MyWork'
import { ConversationsPage } from './crm/Conversations'
import { ComplaintsPage } from './crm/Complaints'
import { Pipeline } from './Pipeline'
import { PriceLists, SalesReturns } from './Selling'
import { SalesmenPage, SalesmanReportsPage, LastRatesPage, OpeningStockPage, DamagePage, MonthlyAgeingPage, AmortizationPage, ChequePrintingPage } from './Trade'
/** BR-104 stage 3: the tab of a posting list that shows its saved drafts */
const DRAFT_TAB = 'Draft'
import { ALL_TAB, QUOTE_ACTION_TABS, QUOTE_START_TAB, QUOTE_TAB_KEY, actionTab, offerShowAll, useStartTab } from '../lib/startTab'
import { stagesOf } from '../lib/partyStage'
import { phoneShown } from '../lib/phone'
import { ShortNote } from '../components/StockNotes'

function ListPage({ title, sub, cols, rows, onRow, actions, tabs: ownTabs, search = true, empty, scope = true, rowActions, notice, info, summary, firstUse, flow, colRows, bulk, mine, drafts }: {
  title: string; sub?: string; cols: Col[]; rows: Row[]; onRow?: (r: Row) => void; actions?: React.ReactNode
  tabs?: { value: string; set: (v: string) => void; options: string[]; /** how many records each tab holds, shown on the tab (20 Dec) */ count?: (o: string) => number }; search?: boolean; empty?: React.ReactNode; scope?: boolean; rowActions?: RowAction[]
  /** A note between the tools and the table, e.g. the item data checks. */
  notice?: React.ReactNode
  /** The screen's longer explanation, behind the info button beside the title (UX review 11 Dec, D7). */
  info?: React.ReactNode
  /** A short strip of figures above the list (UX review 11 Dec, D8). */
  summary?: React.ReactNode
  /** When the list has nothing at all yet: a picture, a line on what goes here, and the one button to start (11 Dec, graphics). */
  firstUse?: { none: boolean; art: ArtName; title: string; text: string; action?: React.ReactNode }
  /** The list grows with the page, with no scroll box of its own inside the page (Items; review 11 Dec, batch 6). */
  flow?: boolean
  /** Every record of the list, all tabs (round 3): which columns are empty is judged on these, so a column does not come and
   *  go as the tabs change (Quotations showed Owner and Enquiry on an empty Draft tab, not on All). Default: the rows shown. */
  colRows?: Row[]
  /** BR-62, BR-66: tick boxes and a bar of bulk actions. Purchase orders and transfers: only drafts are
   *  deleted, through delete_draft_document (migration 105). all: the ids of every record of the list (every tab), so a ticked
   *  row stays ticked while another tab or search hides it; del: the record type that Delete selected deletes (server). */
  bulk?: { noun: [string, string]; all: ReadonlySet<string>; del?: string; delModule?: ModuleId }
  /** 20 Dec: the records that are the signed-in person's own (they made it, or it is in their name). Given, a Mine button
   *  with its count narrows the list to them. */
  mine?: (r: Row) => boolean
  /** BR-104 stage 3 (PROfixs save concept): the posting document types whose saved drafts this list shows under a Draft tab */
  drafts?: PostingDocType[]
}) {
  const { server: onServer } = useApp()
  const draftRows = usePostingDrafts(onServer && drafts ? drafts : null)
  const [draftTab, setDraftTab] = useState(false)
  // the Draft tab sits after the first tab (All), or is the second tab of a list that had none
  const tabs: typeof ownTabs = !(onServer && drafts) ? ownTabs : (() => {
    const base = ownTabs ?? { value: ALL_TAB, set: () => undefined, options: [ALL_TAB], count: () => rows.length }
    const options = base.options.includes(DRAFT_TAB) ? base.options : [base.options[0]!, DRAFT_TAB, ...base.options.slice(1)]
    return { value: draftTab ? DRAFT_TAB : base.value, options,
      set: (v: string) => { if (v === DRAFT_TAB) setDraftTab(true); else { setDraftTab(false); base.set(v) } },
      count: (o: string) => o === DRAFT_TAB ? draftRows?.length ?? 0 : base.count ? base.count(o) : o === base.options[0] ? rows.length : undefined as unknown as number }
  })()
  const [mineOn, setMineOn] = useState(false)
  const mineCount = mine ? rows.filter(mine).length : 0
  const g = useGridControls(mine && mineOn ? rows.filter(mine) : rows, cols, { title, search })
  const lc = useListColumns(g.id, cols, colRows ?? rows)
  const { can, server } = useApp()
  const sel = useSelection(bulk ? id => bulk.all.has(id) : undefined)
  const acting = bulk ? g.filtered.filter(r => sel.has(r._id)) : []
  // only where there is an action the role may take: Export selected (reports export), or Delete selected on the server
  // Delete selected shows only to a role that may delete these documents (the server checks each record again)
  const delType = bulk?.del && server && (!bulk.delModule || can(bulk.delModule, 'create')) ? bulk.del : null
  const bulkAllowed = !!bulk && (can('reports', 'export') || !!delType)
  // the tick boxes show once Select is pressed, so the list looks and opens as before until then; Done hides them and
  // clears the selection
  const [selMode, setSelMode] = useState(false)
  const bulkOn = bulkAllowed && selMode
  // phones (UAT 11 Dec): the status tabs, date range, density and columns fold behind one Filters button, so the first
  // records show sooner; search and the count stay, and every filter is one tap away
  const phone = useMedia('(max-width: 760px)')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const foldable = phone && !!(tabs || g.dateBox)
  // 24 Dec: a slide arrow puts the search, tabs and dates away for a longer list; the tab left behind says how many still narrow it
  const bar = useSlide(), barAway = bar.off && !phone
  const narrowed = (g.q.trim() ? 1 : 0) + (g.preset !== 'All dates' ? 1 : 0) + g.colFilters.count + (mineOn ? 1 : 0) + (tabs && tabs.value !== tabs.options[0] ? 1 : 0)
  const applied = tabs && tabs.value !== tabs.options[0] ? 1 : 0
  // a tab with nothing in it while the list has records elsewhere: say so, with one button back to every record (retest review 11 Dec)
  const tabEmpty = !!tabs && offerShowAll(tabs.value, tabs.options, rows.length)
  return (
    <div>
      {/* nothing at all yet: the empty state's button is the one primary action, so the header's New steps back (retest review 11 Dec) */}
      <PageHeader title={title} subtitle={<>{scope && <ScopeBadge />} {sub && <span className="muted">{t(sub)}</span>}</>} actions={firstUse?.none && firstUse.action && actions ? <span className="pg-actions-quiet" data-testid="list-actions-quiet">{actions}</span> : actions} info={info} />
      {summary}
      <div className={cx('toolbar slim lt-bar', foldable && !filtersOpen && 'lt-folded', barAway && 'lt-away')}>
        {barAway && <SlideTab s={bar} label={narrowed ? tf('Filters ({n})', { n: narrowed }) : 'Filters'} back="Slide the filters back" testid="list-filters-open" flat />}
        {g.searchBox}
        {foldable && <button type="button" className="btn btn-default lt-filters" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(o => !o)} data-testid="list-filters-toggle"><SlidersHorizontal size={16} aria-hidden /> {t(filtersOpen ? 'Hide filters' : 'Filters')}{applied ? ` (${applied})` : ''}</button>}
        {tabs && <div className="seg" role="tablist">{tabs.options.map(o => { const n = tabs.count?.(o)
          // the count sits beside the tab's name and is left out of its spoken name, which stays the status (20 Dec)
          return <button key={o} role="tab" aria-selected={tabs.value === o} className={tabs.value === o ? 'on' : ''} onClick={() => tabs.set(o)} data-testid={o === DRAFT_TAB ? 'tab-draft' : undefined} title={n != null ? tCount(n, 'record', 'records') : undefined}>{tStatus(o)}{n != null && <span className="tab-count" aria-hidden="true" data-testid={`tab-count-${o}`}>{n}</span>}</button> })}</div>}
        {g.dateBox}
        {/* a search or date range narrows the list: one click puts every record back (retest review 11 Dec, Invoices) */}
        {mine && <button type="button" className={cx('btn btn-default btn-sm mine-chip', mineOn && 'on')} aria-pressed={mineOn} onClick={() => setMineOn(v => !v)} title={t('Only the records you made or that are in your name')} data-testid="list-mine">{t('Mine')}<span className="tab-count" aria-hidden="true" data-testid="list-mine-count">{mineCount}</span></button>}
        {(g.q.trim() || g.preset !== 'All dates' || g.colFilters.count > 0 || mineOn) && <button type="button" className="link small list-clear" onClick={() => { g.setQ(''); g.setPreset('All dates'); g.colFilters.clear(); setMineOn(false) }} data-testid="list-clear-filters">{t('Clear filters')}</button>}
        {/* the count and the list tools stay together and keep to the end side when the toolbar wraps (21 Dec): before,
            a lone Full screen or Refresh button could drop to the start of a second row, away from the others */}
        <span className="list-tools" data-testid="list-tools">
        <span className="chips-count" data-testid="list-count" data-count={g.count}>{tCount(g.count, 'record', 'records')}</span>
        {bulkAllowed && <Btn size="sm" icon={<ListChecks size={15} />} aria-pressed={selMode} onClick={() => { if (selMode) sel.clear(); setSelMode(m => !m) }} title={t('Tick several rows to export or delete them together')} data-testid="list-select">{selMode ? 'Done selecting' : 'Select'}</Btn>}
        {phone && <SortPicker cols={lc.visibleCols} sort={g.sort} setSort={g.setSort} />}
        {g.colFilters.toggle}
        <DensityToggle />
        {lc.chooser}
        <RefreshButton />
        <FullViewButton />
        </span>
        {!phone && !bar.off && <button type="button" className="slide-arrow" aria-expanded aria-label={t('Slide the filters away')} title={t('Slide the filters away')} onClick={() => bar.slide(true)} data-testid="list-filters-slide"><ChevronLeft size={16} aria-hidden className="slide-ic" /></button>}
      </div>
      {phone && g.colFilters.on && <div className="colf-panel" data-testid="colf-panel">{lc.visibleCols.map(c => g.colFilters.cell(c, true))}{g.colFilters.clearButton}</div>}
      {notice}
      {bulkOn && bulk && <SelectBar sel={sel} shown={g.pageRows} matching={g.filtered} noun={bulk.noun}>
        <ListBulkActions sel={sel} rows={acting} cols={lc.visibleCols} title={title} exportOk={can('reports', 'export')} del={delType ? { type: delType, nameOf: r => String(r.no ?? r.name ?? r._id) } : null} />
      </SelectBar>}
      {draftTab && drafts && onServer ? <div className="card table-card" data-testid="list-drafts"><PostingDraftTable rows={draftRows} /></div> :
      <div className={cx('card table-card', flow && 'list-flow')}><DataTable select={bulkOn ? sel : undefined} cols={lc.visibleCols} rows={g.pageRows} totalsOf={g.filtered} sort={g.sort} onSort={g.setSort} onRowClick={onRow} headFilters={!phone && g.colFilters.on ? c => g.colFilters.cell(c) : undefined} empty={firstUse?.none ? <EmptyState art={firstUse.art} title={firstUse.title} action={firstUse.action}>{t(firstUse.text)}</EmptyState>
        : empty ?? (tabEmpty && tabs ? <EmptyState art="search" title={tf('Nothing under {tab}', { tab: tStatus(tabs.value) })} action={<Btn onClick={() => tabs.set(ALL_TAB)} data-testid="list-show-all">Show all</Btn>}>{t('Pick another tab, or show every record.')}</EmptyState>
        // 26 Dec: a list with no records at all is not blamed on filters nobody set (UAT, Supplier Payments)
        : !rows.length && (!tabs || tabs.value === ALL_TAB) ? <EmptyState title="No records yet">{t(scope ? 'Records show here once they are added. If you expect some, check the branch at the top.' : 'Records show here once they are added.')}</EmptyState> : undefined)}
        rowActions={rowActions ?? (onRow ? [{ label: 'Open', icon: <Eye size={15} />, onClick: onRow }] : undefined)} rowName={r => String(r.no ?? r.sku ?? r.name ?? r.code ?? '')} />{g.pager}</div>}
    </div>
  )
}
/** Is this name or user id the signed-in person's? (Mine, 20 Dec) */
const sameUser = (who: string, user: { id: string; name: string; email?: string }) => { const w = who.trim().toLowerCase(); return !!w && (w === user.id.toLowerCase() || w === user.name.trim().toLowerCase() || (!!user.email && w === user.email.toLowerCase())) }
const useWhScope = () => { const { idx, prefs } = useApp(); return new Set(whInScope(idx, prefs.branch, prefs.warehouse).map(w => w.id)) }

/** On the lists of items, customers and suppliers: a new one that still waits for approval is marked. */
const notApproved = (r: Row) => r.unapproved ? <> <span className="badge badge-amber" data-testid="not-approved">{t('Not approved yet')}</span></> : null
/* ---------------- Inventory ---------------- */
function Items() {
  const { idx, openDrawer, toast, act, can, navigate, server, serverAct } = useApp()
  const scope = useWhScope()
  const [code, setCode] = useState('')
  const editable = can('inventory', 'create')
  const saveNum = (sku: string, field: 'price' | 'reorderLevel', label: string) => (v: number) => {
    const it = idx.items.get(sku)
    // UAT 26 Dec: typed in the list, it said "not connected to the server yet"; it is the same save as the item form
    if (server && it) return void serverAct(() => saveItemOnServer({ ...it, [field]: v }, false), r => (r as { waiting?: { message: string } }).waiting?.message ?? `${sku}: ${label} updated.`)
    const bad = field === 'price' && it ? packPriceProblem(it.uom, v, it.uoms, fmtAED) : null
    if (bad) { toast('err', bad.text); return }
    act(d => updateItem(d, sku, { [field]: v }), `${sku}: ${label} updated.`)
  }
  const rows: Row[] = idx.data.items.map(i => {
    let total = 0, here = 0
    for (const w of idx.data.warehouses) { const q = notBelowZero(idx.balance.get(key(i.sku, w.id)) ?? 0); total += q; if (scope.has(w.id)) here += q }
    return { _id: i.sku, _uom: i.uom, ...i, ...cfRow(idx.data, 'item', i.sku), avg: avgCostAsOf(idx, i.sku, today()), total, here }
  })
  // BR-60, BR-61: a picture column after the SKU when the administrator has switched pictures on for lists and reports
  const picsShown = usePicturesShown()
  return (
    <ListPage flow notice={<><ItemDataChecks />{/* 17 Dec (client note 3.1): no stock-by-branch graph on the Items list either */}</>} title="Items" sub="Inventory masters: SKU, barcode, unit, category, group, cost and reorder level. Double-click a price or reorder level to edit it." rows={rows} onRow={r => openDrawer({ kind: 'item', sku: r.sku })}
      rowActions={[
        { label: 'Open', icon: <Eye size={15} />, onClick: r => openDrawer({ kind: 'item', sku: r.sku }) },
        // round 2 (item 6): a service or non-stock item is never in stock, so it is not transferred or bought on a purchase order
        { label: 'Transfer', icon: <ArrowLeftRight size={15} />, onClick: r => openDrawer({ kind: 'transfer-new', preset: { sku: r.sku } }), show: r => can('inventory', 'create') && isStockItem(idx.items.get(String(r.sku))) },
        { label: 'Purchase order', icon: <ShoppingCart size={15} />, onClick: r => openDrawer({ kind: 'po-new', preset: { sku: r.sku } }), show: r => can('procurement', 'create') && isStockItem(idx.items.get(String(r.sku))) },
      ]}
      actions={<>
        <label className="scan big"><input value={code} onChange={e => setCode(e.target.value)} placeholder={tAttr('Scan barcode…')} aria-label={tAttr('Scan barcode to open item')}
          onKeyDown={e => { if (e.key === 'Enter') { const it = findItem(idx.data.items, code); if (it) { openDrawer({ kind: 'item', sku: it.sku }); setCode('') } else toast('err', `No item with barcode or SKU “${code}”.`) } }} /></label>
        {can('settings', 'view') && <Btn perm={['inventory', 'create']} icon={<FileUp size={16} />} onClick={() => openImport(navigate, 'items')} data-testid="items-import">Import</Btn>}
        <InactiveList kind="items" />
        <Btn perm={['inventory', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'item-new' })}>New item</Btn></>}
      cols={withPictureCol([...cfCols(idx.data, 'item'), { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item name', ...(rows.some(r => r.unapproved) ? { render: (r: Row) => <><ProfileLink type="items" id={r.sku}>{r.name}</ProfileLink>{notApproved(r)}</> } : {}) }, { key: 'uom', label: 'Unit' }, { key: 'here', label: 'On hand (scope)', type: 'qty', total: true }, { key: 'total', label: 'On hand (all)', type: 'qty', total: true }, { key: 'barcode', label: 'Barcode' }, { key: 'category', label: 'Category', render: r => displayCase(r.category as string), value: r => String(r.category ?? '') }, { key: 'group', label: 'Stock group', render: r => displayCase(r.group as string), value: r => String(r.group ?? '') }, { key: 'hsCode', label: 'HS code', sparse: true }, { key: 'origin', label: 'Origin', sparse: true },
        costRestricted(idx.data) ? { key: 'avg', label: 'Avg cost', noSort: true, noCsv: true, render: () => <span className="muted">{t('Restricted')}</span> } : { key: 'avg', label: 'Avg cost', type: 'rate' }, { key: 'minPrice', label: 'Bottom price', type: 'aed', sparse: true }, { key: 'price', label: 'List price', type: 'aed', render: r => <InlineNumber value={r.price} money disabled={!editable} label={`List price for ${r.sku}`} onSave={saveNum(r.sku, 'price', 'list price')} testid={`edit-price-${r.sku}`} /> },
        { key: 'reorderLevel', label: 'Reorder level', type: 'num', render: r => <InlineNumber value={r.reorderLevel} disabled={!editable} label={`Reorder level for ${r.sku}`} onSave={saveNum(r.sku, 'reorderLevel', 'reorder level')} testid={`edit-reorder-${r.sku}`} /> }], rows, picsShown)} />
  )
}
/** What on the item list needs a look (UX review 11 Dec, problem 14): list price 0, a category written two ways, names in
 *  capitals. It only points; nothing is changed until someone opens the item. */
function ItemDataChecks() {
  const { idx, openDrawer } = useApp()
  const c = useMemo(() => itemChecks(idx.data.items), [idx.data.items])
  const [open, setOpen] = useState(false)
  const n = c.noPrice.length + c.packPrices.length + c.packsTurned.length + c.categoryClashes.length + c.shouting.length + c.oddCategory.length
  if (!n) return null
  const skus = (xs: string[]) => <>{xs.slice(0, 8).map((k, i) => <Fragment key={k}>{i > 0 && ', '}<button type="button" className="link" onClick={() => openDrawer({ kind: 'item', sku: k })}>{k}</button></Fragment>)}{xs.length > 8 && ` ${t('and')} ${xs.length - 8} ${t('more')}`}</>
  return (
    <div className="banner info item-checks" data-testid="item-checks">
      <div><b>{t('Item data to check')}:</b> {[c.noPrice.length && `${c.noPrice.length} ${t(c.noPrice.length === 1 ? 'stock item has list price 0' : 'stock items have list price 0')}`,
        c.packsTurned.length && `${c.packsTurned.length} ${t(c.packsTurned.length === 1 ? 'item has a pack the wrong way round' : 'items have a pack the wrong way round')}`,
        c.packPrices.length && `${c.packPrices.length} ${t(c.packPrices.length === 1 ? 'item has a pack price out of step' : 'items have a pack price out of step')}`,
        c.categoryClashes.length && `${c.categoryClashes.length} ${t(c.categoryClashes.length === 1 ? 'category is written two ways' : 'categories are written two ways')}`,
        c.shouting.length && `${c.shouting.length} ${t(c.shouting.length === 1 ? 'name is in capitals' : 'names are in capitals')}`,
        c.oddCategory.length && `${c.oddCategory.length} ${t(c.oddCategory.length === 1 ? 'item may be in the wrong category' : 'items may be in the wrong category')}`].filter(Boolean).join(' · ')}
        {' '}<button type="button" className="link" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid="item-checks-toggle">{t(open ? 'Hide' : 'Show')}</button></div>
      {open && <ul className="item-checks-list">
        {c.noPrice.length > 0 && <li data-testid="item-checks-price">{t('Stock items with list price 0')}: {skus(c.noPrice)}</li>}
        {c.packsTurned.length > 0 && <li data-testid="item-checks-turned">{t('A single piece is said to hold several packs')}: {skus(c.packsTurned)}</li>}
        {c.packPrices.length > 0 && <li data-testid="item-checks-packs">{t('Pack dearer per piece than a smaller unit, or no dearer than one of it')}: {skus(c.packPrices)}</li>}
        {c.categoryClashes.map(g => <li key={g.join('|')} data-testid="item-checks-category">{t('Same category, different capitals')}: {g.join(', ')}</li>)}
        {c.oddCategory.length > 0 && <li data-testid="item-checks-odd-category">{t('Category may be wrong')}: {c.oddCategory.slice(0, 8).map((o, i) => <Fragment key={o.sku}>{i > 0 && ', '}<button type="button" className="link" onClick={() => openDrawer({ kind: 'item', sku: o.sku })}>{o.sku}</button> ({o.category} → {o.looksLike}?)</Fragment>)}{c.oddCategory.length > 8 && ` ${t('and')} ${c.oddCategory.length - 8} ${t('more')}`}</li>}
        {c.shouting.length > 0 && <li data-testid="item-checks-caps">{t('Names in capitals, check the spelling')}: {skus(c.shouting)}</li>}
      </ul>}
    </div>
  )
}
function StockByLocation() {
  const { idx, openDrawer } = useApp()
  const scope = useWhScope()
  const whs = idx.data.warehouses.filter(w => scope.has(w.id))
  const stocked = new Set(idx.sorted.map(m => key(m.sku, m.wh)))
  const [packs, setPacks] = useState(false)
  const q = (i: Item, n: number) => (packs && i.uoms?.length ? compound(i, n) : fmtQty(n))
  // stream J (BR-35, BR-69): a catalogue of thousands (50,000 items took 12 s to draw here) shows a page at a time, with a
  // box to find items by code or name; up to LAZY_FROM items show all at once, as before
  const [find, setFind] = useState('')
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(100)
  const long = idx.data.items.length >= LAZY_FROM
  const words = find.toLowerCase().split(/\s+/).filter(Boolean)
  const found = long && words.length ? idx.data.items.filter(i => { const h = `${i.sku} ${i.name}`.toLowerCase(); return words.every(w => h.includes(w)) }) : idx.data.items
  const pages = long && size ? Math.max(1, Math.ceil(found.length / size)) : 1
  const at = Math.min(page, pages - 1)
  const shownItems = long && size ? found.slice(at * size, at * size + size) : found
  return (
    <div>
      <PageHeader title="Stock by Location" subtitle={<ScopeBadge />} info={t('Available quantity per warehouse: on hand less what is reserved for open sales orders. Where some is reserved, the on hand quantity shows under it. Cells with a warning sign are below reorder level. The total sets free stock in one warehouse against orders in another.')}
        actions={<label className="check-row" style={{ margin: 0 }}><input type="checkbox" checked={packs} onChange={e => setPacks(e.target.checked)} data-testid="stock-packs" /> {t('Show in cartons and boxes')}</label>} />
      {!whs.length ? <EmptyState title="No warehouses in this branch">Add one under Branches.</EmptyState> : (
        <div className="card table-card stock-matrix">{long && <div className="dt-tools"><label className="list-search"><Search size={15} aria-hidden /><input value={find} onChange={e => { setFind(e.target.value); setPage(0) }} placeholder={t('Filter this list…')} aria-label={tAttr('Filter Stock by location')} data-testid="stock-find" /></label></div>}
          <div className="table-wrap" tabIndex={0} role="region" aria-label={tAttr('Stock by location')}><table className="dt matrix">
          <thead><tr><th>{t('SKU')}</th><th>{t('Item')}</th>{whs.map(w => <th key={w.id} className="num">{w.name.replace(' Warehouse', '')}</th>)}<th className="num">{t('Total')}</th></tr></thead>
          <tbody>{shownItems.map(i => {
            // a service on an order holds no stock, so it is never short
            const vals = whs.map(w => { const s = stockShown(idx, i.sku, w.id); return { w, q: s.onHand, a: i.kind ? s.onHand : s.available, res: s.committed, back: i.kind ? 0 : s.backOrder, net: i.kind ? 0 : s.net } })
            return <tr key={i.sku} className="clickable" onClick={() => openDrawer({ kind: 'item', sku: i.sku })}><td className="sbl-sku"><b>{i.sku}</b></td><td className="sbl-name">{i.name}</td>
              {vals.map(v => <td key={v.w.id} className={cx('num sbl-wh', !stocked.has(key(i.sku, v.w.id)) && 'sbl-none', stocked.has(key(i.sku, v.w.id)) && v.net < i.reorderLevel && 'cell-low')} data-wh={v.w.name.replace(' Warehouse', '')} data-testid={`stock-cell-${i.sku}-${v.w.id}`} title={stocked.has(key(i.sku, v.w.id)) && (v.q !== v.a || v.net < 0) ? `On hand ${fmtQty(v.q)}, committed ${fmtQty(v.res)}, available ${fmtQty(v.a)}${v.back ? `, back order ${fmtQty(v.back)}` : ''}` : undefined}>{stocked.has(key(i.sku, v.w.id)) ? <>{q(i, v.a)}{v.q !== v.a && <div className="muted small" aria-hidden="true" data-testid={`stock-onhand-${i.sku}-${v.w.id}`}>{tf('{q} on hand', { q: q(i, v.q) })}</div>}<ShortNote net={v.net} testid={`stock-short-${i.sku}-${v.w.id}`} /></> : <span className="muted">—</span>}</td>)}
              {(() => { const sum = stockTotal(vals.map(v => ({ onHand: v.q, committed: i.kind ? 0 : v.res }))), onHand = sum.onHand, avail = sum.available
                return <td className="num sbl-total" data-testid={`stock-total-${i.sku}`}><b>{q(i, avail)}</b>{!(packs && i.uoms?.length) && <> <span className="muted small">{i.uom}</span></>}{!packs && compoundHint(i, avail) && <div className="muted small">{compoundHint(i, avail)}</div>}{onHand !== avail && <div className="muted small" aria-hidden="true" data-testid={`stock-total-onhand-${i.sku}`}>{tf('{onHand} on hand', { onHand: q(i, onHand) })}</div>}<ShortNote net={-sum.backOrder} testid={`stock-total-short-${i.sku}`} /></td> })()}</tr>
          })}</tbody></table></div>{long && <Pager total={found.length} size={size} page={at} setSize={n => { setSize(n); setPage(0) }} setPage={setPage} label="Stock by location" />}</div>
      )}
    </div>
  )
}
function Transfers() {
  const { idx, openDrawer, server } = useApp()
  const scope = useWhScope()
  const [tab, setTab] = useState('All')
  // BR-109: Requested, Awaiting my approval (the sending branch's to decide), Approved (in full or in part) and Rejected sit beside the stages
  const inTab = (t: (typeof idx.data.transfers)[number], tb: string) => tb === 'All' || t.status === tb || (tb === 'Approved' && t.status === 'Part approved') || (tb === 'Awaiting my approval' && !!t.actions?.includes('approve'))
  const rows: Row[] = [...idx.data.transfers].reverse().filter(t => (scope.has(t.fromWh) || scope.has(t.toWh) || !!t.actions?.includes('approve')) && inTab(t, tab)).map(t => ({
    _id: t.id, no: t.no, date: t.date, from: idx.whs.get(t.fromWh)?.name ?? t.fromName, to: idx.whs.get(t.toWh)?.name ?? t.toName, status: t.status, items: t.lines.map(l => `${l.qty} × ${idx.items.get(l.sku)?.name ? `${idx.items.get(l.sku)!.name} (${l.sku})` : l.sku}`).join(', '),
    qty: t.lines.reduce((s, l) => s + l.qty, 0), lineCount: t.lines.length, received: t.receipts.length ? t.receipts[t.receipts.length - 1].date : '', outstanding: t.dispatch ? t.lines.reduce((s, l) => s + transferLeft(l), 0) : 0, dispatched: t.dispatch?.date ?? '',
    // per unit, never bundles plus rolls plus pieces in one number (review 11 Dec, problem 18), and the value at cost
    transitUnits: t.dispatch ? byUnit(idx, t.lines.map(l => ({ sku: l.sku, qty: transferLeft(l) }))) : [],
    transitValue: transitLeft(t, idx.data.movements, () => round2(t.lines.reduce((s, l) => s + round2(transferLeft(l) * avgCostAsOf(idx, l.sku, today())), 0))),
  }))
  return <ListPage notice={<NewestNote list="transfers" held={idx.data.transfers.length} />} title="Transfers" sub="Request, approve, dispatch and receive stock between warehouses and branches." rows={rows} onRow={r => openDrawer({ kind: 'transfer', id: r._id })}
    bulk={{ noun: ['transfer', 'transfers'], all: new Set(idx.data.transfers.map(x => x.id)), del: 'transfer', delModule: 'inventory' }}
    tabs={{ value: tab, set: setTab, options: server ? ['All', 'Draft', 'Requested', 'Awaiting my approval', 'Approved', 'In Transit', 'Partially Received', 'Received', 'Rejected'] : ['All', 'Draft', 'In Transit', 'Partially Received', 'Received'], count: tb => idx.data.transfers.filter(t => (scope.has(t.fromWh) || scope.has(t.toWh) || !!t.actions?.includes('approve')) && inTab(t, tb)).length }}
    actions={<>{server && <Btn perm={['inventory', 'create']} icon={<Send size={16} />} onClick={() => openDrawer({ kind: 'transfer-request-new' })} data-testid="request-transfer">Request stock</Btn>}<Btn perm={['inventory', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'transfer-new' })} data-testid="new-transfer">New transfer</Btn></>}
    // round 8 item 9: warehouse and item names take two lines, so the Status column fits at 1440px with no sideways scroll
    cols={[{ key: 'no', label: 'Transfer' }, { key: 'date', label: 'Created', type: 'date' }, { key: 'from', label: 'From', wrap: true, cls: 'col-fit' }, { key: 'to', label: 'To', wrap: true, cls: 'col-fit' }, { key: 'lineCount', label: 'Lines', type: 'num' },
      { key: 'dispatched', label: 'Dispatched', type: 'date' }, { key: 'received', label: 'Received', type: 'date' }, { key: 'outstanding', label: 'In transit', type: 'num', render: r => (r.transitUnits as [string, number][]).length ? fmtByUnit(r.transitUnits as [string, number][], fmtQty) : '0' }, costRestricted(idx.data) ? { key: 'transitValue', label: 'In transit value', noSort: true, noCsv: true, render: () => <span className="muted" data-testid="transit-value-restricted">{t('Restricted')}</span> } : { key: 'transitValue', label: 'In transit value', type: 'aed', total: true }, { key: 'status', label: 'Status', cls: 'col-status', render: r => <StatusBadge status={r.status} /> }]} />
}

/* ---------------- Procurement ---------------- */
function PurchaseOrders() {
  const { idx, openDrawer, user, server } = useApp()
  const scope = useWhScope()
  const [tab, setTab] = useState('All')
  // BR-95: the status words follow receipt and billing (Pending Receipt, Partially Received, Pending Billing, Closed (Billed))
  const shown = new Map(idx.data.pos.map(p => [p.id, poStatusOf(idx.data, p)]))
  const rows: Row[] = [...idx.data.pos].reverse().filter(p => scope.has(p.wh) && (tab === 'All' || (!p.cancelled && shown.get(p.id) === tab))).map(p => ({
    _id: p.id, _by: p.createdBy ?? '', no: p.no, date: p.date, expected: p.expected, supplier: idx.suppliers.get(p.supplierId)?.name, wh: idx.whs.get(p.wh)?.name, status: shown.get(p.id)!,
    value: p.lines.reduce((s, l) => s + l.qty * l.cost, 0), remaining: p.cancelled || p.draft ? 0 : p.lines.reduce((s, l) => s + (l.qty - l.received) * l.cost, 0),
    overdue: !p.cancelled && !p.draft && p.status !== 'Received' && p.expected < today() ? daysBetween(p.expected, today()) : 0,
  }))
  // a short summary above the list (UX review 11 Dec, D8): what is still to come, what is late, what was ordered this month
  // a draft is not ordered yet, so none of the three counts it (22 Dec)
  const live = idx.data.pos.filter(p => scope.has(p.wh) && !p.cancelled && !p.draft)
  const openValue = live.reduce((s, p) => s + p.lines.reduce((x, l) => x + (l.qty - l.received) * l.cost, 0), 0)
  const late = live.filter(p => p.status !== 'Received' && p.expected < today()).length
  const month = today().slice(0, 7), spend = live.filter(p => p.date.startsWith(month)).reduce((s, p) => s + p.lines.reduce((x, l) => x + l.qty * l.cost, 0), 0)
  // the last six months of ordering as a small trend line (graphics review 11 Dec)
  const trend = lastMonths(6).map(m => live.filter(p => p.date.startsWith(m)).reduce((s, p) => s + p.lines.reduce((x, l) => x + l.qty * l.cost, 0), 0))
  const summary = <div className="sum-strip" data-testid="po-summary">
    <div className={openValue ? '' : 'tone-zero'}><span>{t('Still to receive')}</span><b data-testid="po-sum-open">{fmtAED(openValue)}</b><small>{t('on open orders')}</small></div>
    <div className={late ? 'tone-red' : 'tone-zero'}><span>{t('Late deliveries')}</span><b data-testid="po-sum-late">{late}</b><small>{t('past the expected date')}</small></div>
    <div className={spend ? '' : 'tone-zero'}><span>{t('Ordered this month')}</span><b data-testid="po-sum-month">{fmtAED(spend)}</b><small>{t('net value')}</small>{trend.some(v => v > 0) && <span className="sum-spark" title={t('Ordered, last 6 months')} data-testid="po-sum-spark"><Spark values={trend} /></span>}</div>
  </div>
  return <ListPage notice={<NewestNote list="purchaseOrders" held={idx.data.pos.length} />} title="Purchase Orders" info={productWording("Issue orders, receive goods fully or partially, and see the illustrative finance posting.")} summary={rows.length || live.length ? summary : undefined} rows={rows} onRow={r => openDrawer({ kind: 'po', id: r._id })}
    bulk={{ noun: ['order', 'orders'], all: new Set(idx.data.pos.map(x => x.id)), del: 'purchase_order', delModule: 'procurement' }}
    mine={r => !!r._by && sameUser(String(r._by), user)}
    tabs={{ value: tab, set: setTab, options: ['All', ...(server ? ['Draft'] : []), ...(idx.data.pos.some(p => !p.cancelled && !p.draft && p.status === 'Awaiting approval') ? ['Awaiting approval'] : []), ...PO_STATUS_TABS], count: tb => idx.data.pos.filter(p => scope.has(p.wh) && (tb === 'All' || (!p.cancelled && shown.get(p.id) === tb))).length }}
    actions={<Btn perm={['procurement', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'po-new' })}>New purchase order</Btn>}
    cols={[{ key: 'no', label: 'PO', card: 'title' }, { key: 'date', label: 'Ordered', type: 'date' }, { key: 'expected', label: 'Expected', type: 'date' }, { key: 'supplier', label: 'Supplier', card: 'party' }, { key: 'wh', label: 'Deliver to' },
      { key: 'value', label: 'Net (before VAT)', type: 'aed', total: true, card: 'amount' }, { key: 'remaining', label: 'Remaining (before VAT)', type: 'aed', total: true },
      { key: 'status', label: 'Status', card: 'status', render: r => <>{<StatusBadge status={r.status} />} {r.overdue > 0 && <StatusBadge status="Overdue" />}</> }]} />
}
function GoodsReceipts() {
  const { idx, openDrawer, server } = useApp()
  const scope = useWhScope()
  // server: one row per goods receipt document (its own GRN number), not the order's billing summary, which reads
  // "PO-… received" and folds several receipts into one row (UAT check 11 Dec)
  const recs = (p: (typeof idx.data.pos)[number]) => server && p.grns ? p.grns.map(g => ({ id: g.id, no: g.no, date: g.date, lines: g.lines })) : p.receipts
  // server (UAT 15 Dec): one row per goods receipt, read from the receipts themselves. A receipt that took several orders
  // showed once per order, with only that order's lines and value, and a click opened the order instead of the receipt.
  // Receipts of an order that are not among those loaded (older than the 500 latest) still show from their order.
  const docs = server ? idx.data.grns ?? [] : []
  const loaded = new Set(docs.map(g => g.id))
  const orderNos = (g: (typeof docs)[number]) => {
    const ids = [...new Set([g.poId, ...(g.orders ?? []).map(o => o.id), ...g.lines.map(l => l.poId)].filter((x): x is string => !!x))]
    return ids.length ? ids.map(id => g.orders?.find(o => o.id === id)?.docNo ?? idx.data.pos.find(p => p.id === id)?.no ?? g.lines.find(l => l.poId === id)?.poNo ?? '').filter(Boolean).join(', ') : '—'
  }
  const billing = grnBilling(docs, idx.data.pos)
  const seen = new Set<string>()
  const own: Row[] = docs.filter(g => scope.has(g.wh)).map(g => ({ _id: g.id, _po: '', _grn: true, no: g.no, date: g.date, po: orderNos(g), supplier: idx.suppliers.get(g.supplierId)?.name, wh: idx.whs.get(g.wh)?.name,
    lines: g.lines.map(l => `${l.qty} × ${idx.items.get(l.sku)?.name ?? l.sku} (${l.sku})`).join(', '), value: g.lines.reduce((s, l) => s + l.value, 0), status: billing.get(g.id) ?? '' }))
  const rows: Row[] = idx.data.pos.filter(p => scope.has(p.wh)).flatMap<Row>(p => recs(p).filter(r => !loaded.has(r.id)).map(r => ({ _id: r.id, _po: p.id, no: r.no, date: r.date, po: p.no, supplier: idx.suppliers.get(p.supplierId)?.name, wh: idx.whs.get(p.wh)?.name, lines: r.lines.map(l => `${l.qty} × ${idx.items.get(l.sku)?.name ?? l.sku} (${l.sku})`).join(', '),
    value: r.lines.reduce((s, l) => s + l.qty * (p.lines.find(x => x.sku === l.sku)?.cost ?? 0), 0) })))
    // server: receipts without an order too (start at any stage, 9 Dec); they open on their own
    .concat(own)
    // an older receipt of several orders, shown from its orders: once
    .filter(r => !seen.has(r._id) && !!seen.add(r._id))
    // UAT 28 Dec: a blank PO read as a lost order; a receipt made without one says so
    .map(r => r.po ? r : { ...r, po: t('Without an order') })
    .sort((a, b) => b.date.localeCompare(a.date))
  return <ListPage notice={<NewestNote list="goodsReceipts" held={(idx.data.grns ?? []).length} />} drafts={['grn']} title="Goods Receipts (GRN)" sub="Every goods receipt, on a purchase order or without one. New goods receipt picks the order the goods came in on, or receives them without one." rows={rows} onRow={r => openDrawer(r._grn || !r._po ? { kind: 'grn', id: r._id } : { kind: 'po', id: r._po })}
    bulk={{ noun: ['goods receipt', 'goods receipts'], all: new Set(rows.map(x => x._id)) }}
    // one New button (review 11 Dec, batch 6): New goods receipt opens with "Receive without a purchase order" first, then the orders
    actions={<Btn perm={['procurement', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'doc-pick', for: 'grn' })} data-testid="grn-new">New goods receipt</Btn>}
    cols={[{ key: 'no', label: 'GRN' }, { key: 'date', label: 'Received', type: 'date' }, { key: 'po', label: 'PO' }, { key: 'supplier', label: 'Supplier' }, { key: 'wh', label: 'Warehouse' }, { key: 'value', label: 'Net (before VAT)', type: 'aed', total: true },
      // client list 23 Dec: a status on every list; for a receipt, how much of it is billed
      ...(server ? [{ key: 'status', label: 'Status', render: (r: Row) => r.status ? <span data-testid={`grn-status-${r.no}`}><StatusBadge status={String(r.status)} /></span> : null }] : [])]} />
}

function HrEmployees() { const { server } = useApp(); return server ? <ServerEmployeesPage /> : <Employees /> }
function HrDocuments() { const { server } = useApp(); return server ? <ServerDocumentsPage /> : <Documents /> }
function HrAttendance() { const { server } = useApp(); return server ? <ServerAttendancePage /> : <AttendancePage /> }
function HrLeave() { const { server } = useApp(); return server ? <ServerLeavePage /> : <LeavePage /> }
function HrPayroll() { const { server } = useApp(); return server ? <ServerPayrollPage /> : <PayrollPage /> }
function HrGratuity() { const { server } = useApp(); return server ? <ServerGratuityPage /> : <Gratuity /> }
function Variants() { const { server } = useApp(); return server ? <ServerVariantsPage /> : <VariantsPage /> }
function Commissions() { const { server } = useApp(); return server ? <ServerCommissionsPage /> : <CommissionsPage /> }
function Packages() { const { server } = useApp(); return server ? <ServerPackagesPage /> : <PackagesPage /> }
function MaterialRequests() { const { server } = useApp(); return server ? <ServerMaterialRequestsPage /> : <DemoMaterialRequests /> }
const MR_TABS: readonly string[] = ['Open', 'Awaiting approval', 'Fulfilled', 'Rejected', 'All']
function DemoMaterialRequests() {
  const { idx, openDrawer } = useApp()
  const scope = useWhScope()
  const open = (st: string) => ['Awaiting approval', 'Approved', 'Partly fulfilled'].includes(st)
  const inTab = (tb: string, st: string) => tb === 'All' || (tb === 'Open' ? open(st) : st === tb)
  const [tab, setTab] = useStartTab('Open', MR_TABS, tb => idx.data.materialRequests.filter(m => scope.has(m.wh) && inTab(tb, m.status)).length)
  const rows: Row[] = [...idx.data.materialRequests].reverse().filter(m => scope.has(m.wh) && inTab(tab, m.status)).map(m => ({
    _id: m.id, no: m.no, date: m.date, needed: m.neededBy, wh: idx.whs.get(m.wh)?.name, purpose: m.purpose, by: userName(idx.data, m.requestedBy),
    lines: m.lines.map(l => `${l.qty} × ${l.sku}`).join(', '), lineCount: m.lines.length, status: m.status }))
  return <ListPage title="Material Requests" sub="Branches and sites ask for items. Once approved, fill them from a warehouse with spare stock or request supplier quotes." rows={rows} onRow={r => openDrawer({ kind: 'mr', id: r._id })}
    bulk={{ noun: ['request', 'requests'], all: new Set(idx.data.materialRequests.map(x => x.id)), del: 'material_request', delModule: 'procurement' }}
    tabs={{ value: tab, set: setTab, options: [...MR_TABS], count: tb => idx.data.materialRequests.filter(m => scope.has(m.wh) && inTab(tb, m.status)).length }}
    actions={<Btn perm={['procurement', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'mr-new' })} data-testid="mr-new">New material request</Btn>}
    cols={[{ key: 'no', label: 'Request' }, { key: 'date', label: 'Raised', type: 'date' }, { key: 'needed', label: 'Needed by', type: 'date' }, { key: 'wh', label: 'For' }, { key: 'purpose', label: 'Purpose' }, { key: 'lineCount', label: 'Lines', type: 'num' }, { key: 'by', label: 'Requested by' },
      { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> }]} />
}
function SupplierQuotes() { const { server } = useApp(); return server ? <ServerSupplierQuotesPage /> : <DemoSupplierQuotes /> }
const RFQ_TABS: readonly string[] = ['Open', 'Awarded', 'Cancelled', 'All']
function DemoSupplierQuotes() {
  const { idx, openDrawer } = useApp()
  const scope = useWhScope()
  const [tab, setTab] = useStartTab('Open', RFQ_TABS, tb => idx.data.rfqs.filter(r => scope.has(r.wh) && (tb === 'All' || r.status === tb)).length)
  const rows: Row[] = [...idx.data.rfqs].reverse().filter(r => scope.has(r.wh) && (tab === 'All' || r.status === tab)).map(r => {
    const c = compareRFQ(idx.data, r)
    return { _id: r.id, no: r.no, date: r.date, due: r.dueDate, wh: idx.whs.get(r.wh)?.name, items: r.lines.length, suppliers: r.supplierIds.length, quoted: new Set(r.offers.map(o => o.supplierId)).size,
      best: c.best ? `${idx.suppliers.get(c.best)?.name}` : '', bestTotal: c.suppliers.find(s => s.supplierId === c.best)?.total ?? 0, awarded: r.award ? idx.suppliers.get(r.award.supplierId)?.name : '', status: r.status }
  })
  return <ListPage title="Supplier Quotes (RFQ)" sub="Requests for quotation sent to several suppliers, with their prices compared side by side." rows={rows} onRow={r => openDrawer({ kind: 'rfq', id: r._id })}
    bulk={{ noun: ['request', 'requests'], all: new Set(idx.data.rfqs.map(x => x.id)), del: 'rfq', delModule: 'procurement' }}
    tabs={{ value: tab, set: setTab, options: [...RFQ_TABS], count: tb => idx.data.rfqs.filter(r => scope.has(r.wh) && (tb === 'All' || r.status === tb)).length }}
    actions={<Btn perm={['procurement', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'rfq-new' })} data-testid="rfq-new">New request for quotation</Btn>}
    cols={[{ key: 'no', label: 'RFQ' }, { key: 'date', label: 'Sent', type: 'date' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'wh', label: 'Deliver to' }, { key: 'items', label: 'Items', type: 'num' },
      { key: 'quoted', label: 'Quotes in', render: r => `${r.quoted} of ${r.suppliers}` }, { key: 'best', label: 'Lowest offer' }, { key: 'bestTotal', label: 'Lowest total', type: 'aed' }, { key: 'awarded', label: 'Awarded to' },
      { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> }]} />
}
function PurchaseReturns() {
  const { idx, openDrawer, server } = useApp()
  const scope = useWhScope()
  const rows: Row[] = [...idx.data.purchaseReturns].reverse().filter(r => scope.has(r.wh)).map(r => ({
    _id: r.id, no: r.no, dn: r.debitNoteNo, date: r.date, po: idx.data.pos.find(p => p.id === r.poId)?.no, supplier: idx.suppliers.get(r.supplierId)?.name, reason: r.reason,
    lines: r.lines.map(l => `${l.qty} × ${l.sku}`).join(', '), total: r.total, treatment: r.mode === 'debit-note' ? 'Set off against bill' : r.billId ? 'Deducted on bill' : 'Off next bill', status: 'Returned' }))
  return <ListPage drafts={['purchase_return']} title="Purchase Returns" sub="Goods sent back to suppliers, each with a debit note. Start one with New purchase return, or from the purchase order." rows={rows} onRow={r => openDrawer({ kind: 'prn', id: r._id })}
    summary={server ? <ReturnRequestList kind="purchase" /> : undefined}
    bulk={{ noun: ['return', 'returns'], all: new Set(idx.data.purchaseReturns.map(x => x.id)) }}
    actions={<>{server && <Btn perm={['procurement', 'post']} icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'ret-direct', for: 'prn' })} data-testid="prn-direct">Return without a PO</Btn>}
      <Btn perm={['procurement', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'doc-pick', for: 'prn' })} data-testid="prn-new">New purchase return</Btn></>}
    // 15 Dec: no item lines on the list (the return opens with its lines), as on Sales Returns and Goods Receipts
    cols={[{ key: 'no', label: 'Return' }, { key: 'dn', label: 'Debit note' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'po', label: 'PO' }, { key: 'supplier', label: 'Supplier' }, { key: 'reason', label: 'Reason' },
      { key: 'total', label: 'Debit note total', type: 'aed', total: true }, { key: 'treatment', label: 'Treatment' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} />
}

/* ---------------- Sales ---------------- */
/* Lists open on their default tab when it has records, otherwise on the first tab that has some (useStartTab, lib/startTab:
   UAT check and review 11 Dec, Enquiries opened on Open, 0 of 4). A tab the user picks is never changed. */

const ENQ_TABS: readonly string[] = ['Draft', 'Open', 'Quoted', 'Lost', 'All']
function Enquiries() {
  const { idx, openDrawer, user } = useApp()
  const scope = useWhScope()
  const [tab, setTab] = useStartTab('Open', ENQ_TABS, tb => idx.data.enquiries.filter(e => scope.has(e.wh) && (tb === 'All' || e.status === tb)).length)
  const asked = (ls: { sku: string; qty: number }[]) => ls.map(l => `${idx.items.get(l.sku)?.name ?? l.sku} × ${fmtQty(l.qty)} ${idx.items.get(l.sku)?.uom ?? ''}`.trim())
  const rows: Row[] = [...idx.data.enquiries].reverse().filter(e => scope.has(e.wh) && (tab === 'All' || e.status === tab)).map(e => ({
    _id: e.id, no: e.no, date: e.date, customer: idx.customers.get(e.customerId)?.name, subject: e.subject, source: e.source, owner: e.owner, value: docValue(e.lines), status: e.status,
    // what was asked for, item by item with the quantity (UAT 8 Dec: "enquiry item list with qty")
    items: asked(e.lines).join(', '), _asked: asked(e.lines),
    qty: e.lines.reduce((t, l) => t + l.qty, 0),
    quote: idx.data.quotations.find(q => q.id === e.quoteId)?.no ?? '' }))
  return <ListPage title="Enquiries" sub="Customer requests by phone, email, WhatsApp or walk-in. Prepare a quotation from any open enquiry." rows={rows} onRow={r => openDrawer({ kind: 'enquiry', id: r._id })}
    bulk={{ noun: ['enquiry', 'enquiries'], all: new Set(idx.data.enquiries.map(x => x.id)), del: 'enquiry', delModule: 'sales' }}
    mine={r => !!r.owner && sameUser(r.owner, user)}
    tabs={{ value: tab, set: setTab, options: [...ENQ_TABS], count: tb => idx.data.enquiries.filter(e => scope.has(e.wh) && (tb === 'All' || e.status === tb)).length }}
    firstUse={{ none: !idx.data.enquiries.some(e => scope.has(e.wh)), art: 'enquiry', title: 'No enquiries yet', text: 'When a customer asks for a price by phone, email, WhatsApp or in person, record it here and turn it into a quotation.',
      action: <Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'enquiry-new' })} data-testid="enq-first">Record the first enquiry</Btn> }}
    actions={<Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'enquiry-new' })} data-testid="enq-new">New enquiry</Btn>}
    cols={[{ key: 'no', label: 'Enquiry' }, { key: 'date', label: 'Received', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'subject', label: 'Request' },
      { key: 'items', label: 'Items asked for', render: r => <MoreCell list={r._asked as string[]} testid={`enq-items-${r.no}`} /> }, { key: 'qty', label: 'Qty', type: 'num', total: true },
      { key: 'source', label: 'Customer asked by' }, { key: 'owner', label: 'Owner' },
      { key: 'value', label: 'Est. value', type: 'aed', total: true }, { key: 'quote', label: 'Quotation' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> }]} />
}
const QT_TABS: readonly string[] = ['Draft', 'Awaiting approval', 'Ready to send', 'Sent', 'Accepted', 'Declined', 'Expired', 'Revised', 'All']
function Quotations() {
  const { idx, openDrawer, user } = useApp()
  const scope = useWhScope()
  // opens on the tab that needs action first (a draft, one awaiting approval, one sent), else on All (UX review 11 Dec: it
  // opened on Accepted when nothing was Sent; round 8); the tab the user last picked is kept for this browser tab
  const qCount = (tb: string) => idx.data.quotations.filter(q => scope.has(q.wh) && (tb === 'All' || quoteStatus(q) === tb)).length
  const [tab, setTab] = useStartTab(actionTab(QUOTE_ACTION_TABS, qCount, QUOTE_START_TAB), QT_TABS, qCount, QUOTE_TAB_KEY)
  const all = [...idx.data.quotations].reverse().filter(q => scope.has(q.wh))
  // round 3: every tab shows the same columns, judged on all the quotations, not only the tab's (Owner and Enquiry showed on
  // an empty Draft tab and not on All)
  const allRows: Row[] = all.map(q => ({
    _id: q.id, no: q.no, date: q.date, valid: q.validUntil, customer: idx.customers.get(q.customerId)?.name, owner: q.owner, value: docValue(q.lines), status: quoteStatus(q), approval: quoteApprovalOf(q),
    enquiry: idx.data.enquiries.find(e => e.id === q.enquiryId)?.no ?? '', so: idx.data.salesOrders.find(s => s.id === q.soId)?.no ?? '' }))
  const rows = allRows.filter(r => tab === 'All' || r.status === tab)
  // 22 Dec: accepted ÷ (accepted + declined); a draft was counted as decided, so 12 of 15 showed as 75% (see lib/winRate)
  const win = quoteWinRate(all)
  return <ListPage notice={<NewestNote list="quotations" held={idx.data.quotations.length} />} title="Quotations" sub={`${t('Quotes sent to customers. Accepting one creates the sales order with the same lines.')} ${win.decided ? tf('Win rate {pct}%: {won} accepted of {n} decided (accepted or declined). Open and expired quotes are not counted.', { pct: win.pct, won: win.accepted, n: win.decided }) : t('Win rate shows once a quote is accepted or declined.')}`} rows={rows} colRows={allRows} onRow={r => openDrawer({ kind: 'quote', id: r._id })}
    bulk={{ noun: ['quotation', 'quotations'], all: new Set(idx.data.quotations.map(x => x.id)), del: 'quotation', delModule: 'sales' }}
    mine={r => !!r.owner && sameUser(r.owner, user)}
    tabs={{ value: tab, set: setTab, options: [...QT_TABS], count: qCount }}
    firstUse={{ none: !all.length, art: 'quote', title: 'No quotations yet', text: 'Quote a customer from an enquiry or straight away. An accepted quote becomes the sales order.',
      action: <Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'quote-new' })} data-testid="quote-first">Make the first quotation</Btn> }}
    // one New button per list (review 11 Dec, batch 6): an enquiry starts on Enquiries; New quotation can still start from one
    actions={<Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'quote-new' })} data-testid="quote-new">New quotation</Btn>}
    // round 8 (phones, 390 px): the card shows the quotation, its status, the customer and the value; the rest under More, as
    // on the other sales lists (it was a long column of every field, which ran past the screen)
    cols={[{ key: 'no', label: 'Quotation', card: 'title' }, { key: 'date', label: 'Issued', type: 'date' }, { key: 'valid', label: 'Expiry date', type: 'date' }, { key: 'customer', label: 'Customer', card: 'party' }, { key: 'owner', label: 'Owner' },
      { key: 'value', label: 'Net (before VAT)', type: 'aed', total: true, card: 'amount' }, { key: 'enquiry', label: 'Enquiry' }, { key: 'so', label: 'Sales order' }, { key: 'approval', label: 'Status', render: r => <span data-testid={`quote-approval-${r.no}`}><StatusBadge status={r.approval} /></span> }, { key: 'status', label: 'Stage', card: 'status', render: r => <StatusBadge status={r.status} /> }]} />
}
/** A small progress bar with its percentage, for "how far along" columns. */
function ShareBar({ v, testid, label }: { v: number | null; testid?: string; label?: string }) {
  if (v == null) return <span className="muted small">—</span>
  const pc = Math.round(v * 100)
  const said = label ? `${t(label)}: ${pc}%` : `${pc}%`
  return <span className={cx('share-bar', pc >= 100 && 'full')} data-testid={testid} role="img" aria-label={said} title={said}><span className="share-track"><span style={{ width: `${pc}%` }} /></span><small>{pc}%</small></span>
}

function SalesOrders() {
  const { idx, openDrawer, server, can, branchesAllowed } = useApp()
  const scope = useWhScope()
  const openBy = new Map<string, number>()
  for (const s of idx.data.salesOrders) if (scope.has(s.wh) && (s.status === 'Confirmed' || s.status === 'Partly delivered')) openBy.set(s.customerId, (openBy.get(s.customerId) ?? 0) + 1)
  const twoOpen = [...openBy.values()].some(n => n >= 2)
  const [tab, setTab] = useState('All')
  // round 10 (UAT retest): the list says what went out, as the order's panel does (soPanelStatus): an order with part of its
  // goods delivered on a delivery note alone read Confirmed here while its panel said Partly delivered
  const shownStatus = (s: typeof idx.data.salesOrders[number]) => soPanelStatus(s.status, server ? s.serverFlow : undefined).status
  // client list 23 Dec (SO-04): the order's status from what was delivered and what was billed
  const progressOf = (s: typeof idx.data.salesOrders[number]) => server ? soProgress(s, s.serverFlow) : null
  const rows: Row[] = [...idx.data.salesOrders].reverse().filter(s => scope.has(s.wh) && (tab === 'All' || shownStatus(s) === tab)).map(s => ({
    _id: s.id, no: s.no, date: s.date, customer: idx.customers.get(s.customerId)?.name, wh: idx.whs.get(s.wh)?.name, status: shownStatus(s), delivered: lastDeliveryDate(s), value: s.lines.reduce((a, l) => a + l.qty * l.price, 0),
    shipped: soShippedShare(s), billed: progressOf(s)?.billedShare ?? null, saleStatus: progressOf(s)?.status ?? shownStatus(s),
  }))
  return <ListPage notice={<NewestNote list="salesOrders" held={idx.data.salesOrders.length} />} title="Sales Orders" sub="Confirm orders and deliveries. Deliveries issue stock and raise an invoice." rows={rows} onRow={r => openDrawer({ kind: 'so', id: r._id })}
    bulk={{ noun: ['order', 'orders'], all: new Set(idx.data.salesOrders.map(x => x.id)), del: 'sales_order', delModule: 'sales' }}
    tabs={{ value: tab, set: setTab, options: ['All', 'Draft', 'Confirmed', 'Partly delivered', 'On credit hold', 'Delivered'], count: tb => idx.data.salesOrders.filter(s => scope.has(s.wh) && (tb === 'All' || shownStatus(s) === tb)).length }}
    actions={<>{server && anyBranch(idx.data, branchesAllowed, deliversAlone) && <Btn perm={['sales', 'post']} icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'dn-new' })} data-testid="dn-new">Deliver without an order</Btn>}
      {/* D14: shown only while a customer has two or more open orders here, the only time they can go together */}
      {server && twoOpen && <Btn perm={['sales', 'post']} icon={<Truck size={16} />} onClick={() => openDrawer({ kind: 'so-multi', mode: 'deliver' })} data-testid="so-multi-deliver">Deliver several orders</Btn>}
      {server && twoOpen && (can('sales', 'create') || can('finance', 'create')) && <Btn icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'so-multi', mode: 'invoice' })} data-testid="so-multi-invoice">Invoice several orders</Btn>}
      <Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'so-new' })}>New sales order</Btn></>}
    cols={[{ key: 'no', label: 'Order', card: 'title' }, { key: 'date', label: 'Ordered', type: 'date' }, { key: 'customer', label: 'Customer', card: 'party' }, { key: 'wh', label: 'Ship from' }, { key: 'delivered', label: 'Delivered', type: 'date' }, { key: 'shipped', label: 'Delivered so far', render: r => <ShareBar v={r.shipped as number | null} testid={`so-bar-${r.no}`} /> }, ...(server ? [{ key: 'billed', label: 'Billed so far', render: (r: Row) => <ShareBar v={r.billed as number | null} testid={`so-billed-${r.no}`} /> }] : []), { key: 'value', label: 'Net (before VAT)', type: 'aed', total: true, card: 'amount' }, ...(server ? [{ key: 'saleStatus', label: 'Status', render: (r: Row) => <span data-testid={`so-status-${r.no}`}><StatusBadge status={String(r.saleStatus)} /></span> }] : []), { key: 'status', label: server ? 'Stage' : 'Status', card: 'status', render: r => <StatusBadge status={r.status} /> }]} />
}
// UAT check 11 Dec: the invoices list had no status tabs, and its total (with VAT) read against Home's net sales with no label
const INV_TABS: Record<string, (status: string) => boolean> = {
  All: () => true,
  Unpaid: st => st === 'Unpaid' || st.startsWith('Partly paid') || st === 'Overdue',
  Overdue: st => st === 'Overdue' || st === 'Partly paid, overdue',
  Paid: st => st === 'Paid' || st === 'Credited' || st === 'No charge' || st === 'Credit due',
}
function Invoices() {
  const { idx, openDrawer, prefs } = useApp()
  const [tab, setTab] = useState('All')
  // step 3B (21 Dec): the e-invoice status of each invoice, once the company has used sending; no column before
  const einv = useEInvStatuses('invoice')
  const rows: Row[] = [...idx.data.invoices].reverse().filter(i => (prefs.branch === 'all' || i.branchId === prefs.branch) && (INV_TABS[tab] ?? INV_TABS.All)(invoiceStatus(i))).map(i => ({ _id: i.id, no: i.no, date: i.date, due: i.dueDate, customer: idx.customers.get(i.customerId)?.name, branch: idx.branches.get(i.branchId)?.name, net: i.net, total: i.total, balance: invoiceBalance(i), paidShare: i.total > 0 ? Math.max(0, Math.min(1, (i.total - invoiceBalance(i)) / i.total)) : null,
    status: invoiceStatus(i), ...(einv ? { einv: einv.get(i.id)?.label ?? 'Not sent', einvStatus: einv.get(i.id)?.status ?? '' } : {}) }))
  return <ListPage drafts={['invoice']} title="Invoices" sub={SERVER ? "Sales invoices: raised directly with New invoice (the goods leave at once if you may deliver, else when Warehouse delivers them) or from a sales order's delivery. Values include 5% VAT." : "Sales invoices: raised directly with New invoice (stock issued at once) or from a sales order's delivery. Values include 5% VAT (demo scope)."} rows={rows} onRow={r => openDrawer({ kind: 'invoice', id: r._id })}
    bulk={{ noun: ['invoice', 'invoices'], all: new Set(idx.data.invoices.map(x => x.id)) }}
    tabs={{ value: tab, set: setTab, options: Object.keys(INV_TABS), count: tb => idx.data.invoices.filter(i => (prefs.branch === 'all' || i.branchId === prefs.branch) && (INV_TABS[tb] ?? INV_TABS.All)(invoiceStatus(i))).length }}
    actions={<><Btn perm={['finance', 'post']} icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'receipt-new' })}>Receive payment</Btn><Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'invoice-new' })} data-testid="inv-new">New invoice</Btn></>}
    cols={[{ key: 'no', label: 'Invoice', card: 'title' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'customer', label: 'Customer', card: 'party' }, { key: 'branch', label: 'Branch' }, { key: 'net', label: 'Net (before VAT)', type: 'aed', total: true }, { key: 'total', label: 'Total incl. VAT', type: 'aed', total: true }, { key: 'balance', label: 'Balance', type: 'aed', total: true, card: 'amount' }, { key: 'status', label: 'Status', card: 'status', render: r => <span className="status-share"><StatusBadge status={r.status} /><ShareBar v={r.paidShare as number | null} label="Paid so far" testid={`inv-bar-${r.no}`} /></span> },
      ...(einv ? [{ key: 'einv', label: 'E-invoice', render: (r: Row) => <span data-testid={`einv-list-${String(r.no)}`}><Badge tone={einvTone(String(r.einvStatus))}>{t(String(r.einv))}</Badge></span> }] : [])]} />
}

/* ---------------- Finance ---------------- */
function Balances() {
  const { idx, openDrawer } = useApp()
  const [from, setFrom] = useState(''), [to, setTo] = useState('')
  const rows: Row[] = idx.data.customers.map(c => {
    const inv = idx.data.invoices.filter(i => i.customerId === c.id && inSpan(i.date, from, to))
    const bal = inv.reduce((s, i) => s + invoiceBalance(i), 0)
    const overdue = inv.filter(i => i.dueDate < today()).reduce((s, i) => s + invoiceBalance(i), 0)
    return { _id: c.id, name: c.name, city: c.city, terms: `${c.creditDays} days`, invoiced: inv.reduce((s, i) => s + i.total, 0), paid: inv.reduce((s, i) => s + i.paid, 0), balance: bal, overdue }
  })
  return <ListPage scope={false} title="Customer Balances" sub="Outstanding balance per customer. See Reports › Receivables Ageing for age buckets." rows={rows} onRow={r => openDrawer({ kind: 'party', type: 'customers', id: r._id })}
    summary={<ReportFilters testid="bal-bar" clear={{ to: ['', ''], go: () => { setFrom(''); setTo('') } }}><div className="toolbar slim"><DateSpan from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} testid="bal" /><FiltersBtn /></div></ReportFilters>}
    notice={(from || to) && <p className="muted small" data-testid="bal-dates-note">{t('Only invoices dated in this period are counted, with what has been paid on them so far.')}</p>}
    cols={[{ key: 'name', label: 'Customer' }, { key: 'city', label: 'City' }, { key: 'terms', label: 'Terms' }, { key: 'invoiced', label: 'Invoiced', type: 'aed', total: true }, { key: 'paid', label: 'Paid', type: 'aed', total: true }, { key: 'balance', label: 'Balance', type: 'aed', total: true }, { key: 'overdue', label: 'Overdue', type: 'aed', total: true }]} />
}

/* ---------------- CRM ---------------- */
function Parties({ type }: { type: 'customers' | 'suppliers' }) {
  const { idx, openDrawer, navigate, can } = useApp()
  // each customer's open balance, adding up their invoices in the same order as before, with the invoices grouped once
  // instead of searched for each customer (speed review 9 Dec)
  const invsOf = new Map<string, typeof idx.data.invoices>()
  if (type === 'customers') for (const i of idx.data.invoices) { const a = invsOf.get(i.customerId); if (a) a.push(i); else invsOf.set(i.customerId, [i]) }
  // round 4 (S4): a supplier's balance is what is still owed on its bills, grouped once like the invoices above
  const billsOf = new Map<string, typeof idx.data.bills>()
  if (type === 'suppliers') for (const b of idx.data.bills) { const a = billsOf.get(b.supplierId); if (a) a.push(b); else billsOf.set(b.supplierId, [b]) }
  // round 8: the stage shown is worked out by the one shared rule (same as the pickers and the 360 profile)
  const stageOf = type === 'customers' ? stagesOf(idx.data) : null
  const rows: Row[] = idx.data[type].map(p => ({ _id: p.id, ...p, ...(stageOf ? { stage: stageOf.get(p.id) } : {}), ...cfRow(idx.data, type === 'customers' ? 'customer' : 'supplier', p.id), balance: type === 'customers' ? (invsOf.get(p.id) ?? []).reduce((s, i) => s + invoiceBalance(i), 0) : (billsOf.get(p.id) ?? []).reduce((s, b) => s + billBalance(b), 0) }))
  const stages = ['Lead', 'Qualified', 'Customer', 'Inactive']
  // the stage counters filter the list (UX review second pass, problem 26); a second click shows everyone again
  const [stage, setStage] = useState<string | null>(null)
  const shownRows = type === 'customers' && stage ? rows.filter(r => r.stage === stage) : rows
  return (
    <>
      {type === 'customers' && <div className="pipeline" role="group" aria-label={tAttr('Filter by stage')}>{stages.map(s => <button type="button" key={s} className={cx('pipe', stage === s && 'on')} aria-pressed={stage === s} onClick={() => setStage(x => x === s ? null : s)} data-testid={`stage-filter-${s}`}
        title={stage === s ? 'Show every customer again' : `Show only ${s.toLowerCase()} customers`}><span>{tStatus(s)}</span><b>{idx.data.customers.filter(c => stageOf?.get(c.id) === s).length}</b></button>)}</div>}
      <ListPage scope={false} title={type === 'customers' ? 'Customers' : 'Suppliers'} sub={type === 'customers' ? 'Customer master with contacts and a simple lead stage.' : 'Supplier master with contacts and terms.'} rows={shownRows}
        notice={type === 'customers' && stage ? <p className="small muted" data-testid="stage-filter-note">{tfParts('Showing {stage} customers only. {n}', { stage: t(stage).toLowerCase(), n: <button key="n" type="button" className="link" onClick={() => setStage(null)}>{t('Show all')}</button> })}</p> : undefined}
        onRow={r => openDrawer({ kind: 'party', type, id: r._id })}
        actions={<>{can('settings', 'view') && <Btn perm={['crm', 'create']} icon={<FileUp size={16} />} onClick={() => openImport(navigate, type)} data-testid="party-import">Import</Btn>}
          <InactiveList kind={type} />
          <Btn perm={['crm', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'party-new', type })}>{type === 'customers' ? 'New customer' : 'New supplier'}</Btn></>}
        cols={type === 'customers'
          // name, stage and balance first, so they stay on screen on a laptop; contact details after them
          ? [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name', render: (r: Row) => <><ProfileLink type={type} id={r._id}>{r.name}</ProfileLink>{notApproved(r)}</> }, { key: 'stage', label: 'Stage', render: (r: Row) => <StatusBadge status={r.stage} /> }, { key: 'balance', label: 'Balance', type: 'aed' as const, total: true },
            { key: 'city', label: 'City' }, ...cfCols(idx.data, 'customer'), { key: 'contact', label: 'Contact' }, { key: 'phone', label: 'Phone', render: (r: Row) => phoneShown(r.phone, r.phoneCode), value: (r: Row) => phoneShown(r.phone, r.phoneCode) }, { key: 'email', label: 'Email' },
            // empty for every customer, these start hidden (Columns brings them back)
            { key: 'category', label: 'Business type', render: (r: Row) => r.category || <span className="muted">{t('Not set')}</span>, value: (r: Row) => r.category ?? '' }, { key: 'customerType', label: 'Customer type' }, { key: 'department', label: 'Customer department', defaultHidden: true }]
          : [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name', render: (r: Row) => <><ProfileLink type={type} id={r._id}>{r.name}</ProfileLink>{notApproved(r)}</> }, { key: 'balance', label: 'Balance', type: 'aed' as const, total: true }, ...cfCols(idx.data, 'supplier'), { key: 'contact', label: 'Contact' }, { key: 'phone', label: 'Phone', render: (r: Row) => phoneShown(r.phone, r.phoneCode), value: (r: Row) => phoneShown(r.phone, r.phoneCode) }, { key: 'email', label: 'Email' }, { key: 'city', label: 'City' }, { key: 'creditDays', label: 'Terms (days)', type: 'num' as const }]} />
    </>
  )
}

/* ---------------- Branches ---------------- */
function Locations() {
  const { idx, openDrawer, setPrefs, navigate, server, can } = useApp()
  // round 7: a branch or warehouse just created from its New form flashes once and is scrolled into view
  const fresh = useJustCreated([...idx.data.branches, ...idx.data.warehouses].map(x => ({ _id: x.id })))
  const gridRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!fresh) return
    const h = requestAnimationFrame(() => gridRef.current?.querySelector('.row-new')?.scrollIntoView?.({ block: 'nearest' }))
    return () => cancelAnimationFrame(h)
  }, [fresh])
  return (
    <div>
      <PageHeader title="Branches & Warehouses" subtitle={<span className="muted">{t('Locations that hold stock. Select one to view its stock.')}</span>}
        actions={<><Btn perm={['branches', 'create']} icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'branch-new' })}>New branch</Btn><Btn perm={['branches', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'warehouse-new' })}>New warehouse</Btn></>} />
      <div ref={gridRef} className="branch-grid">
        {idx.data.branches.map(b => {
          const whs = idx.data.warehouses.filter(w => w.branchId === b.id)
          return (
            <Section key={b.id} className={fresh === b.id ? 'row-new' : undefined} title={<>{b.name} <span className="muted small">{b.code}</span></>}
              edit={server && can('branches', 'create') ? <button className="btn btn-edit" onClick={() => openDrawer({ kind: 'branch-edit', id: b.id })} aria-label={`${t('Edit')} ${b.name}`} data-testid={`branch-edit-${b.code}`}>{t('Edit')}</button> : undefined}>
              {!whs.length && <EmptyState title="No warehouses yet" action={<Btn size="sm" onClick={() => openDrawer({ kind: 'warehouse-new' })}>Add warehouse</Btn>} />}
              {whs.map(w => {
                let value = 0, skus = 0
                for (const i of idx.data.items) { const q = idx.balance.get(key(i.sku, w.id)) ?? 0; if (q) { skus++; value += stockLineValue(idx, i.sku, q, today()) } }
                return (
                  <div key={w.id} className={cx('wh-row', fresh === w.id && 'row-new')} data-new={fresh === w.id || undefined}>
                    <div><b>{w.name}</b><div className="muted small">{tf('{code} · {skus} SKUs · {value}', { code: w.code, skus, value: fmtAED(value) })}</div></div>
                    <Btn size="sm" onClick={() => { setPrefs(p => ({ ...p, branch: b.id, warehouse: w.id })); navigate({ module: 'inventory', page: 'stock' }) }}>View stock</Btn>
                    {server && can('branches', 'create') && <button className="btn btn-sm btn-edit" onClick={() => openDrawer({ kind: 'warehouse-edit', id: w.id })} aria-label={`${t('Edit')} ${w.name}`} data-testid={`warehouse-edit-${w.code}`}>{t('Edit')}</button>}
                    {server && can('branches', 'create') && <DeleteRecord type="warehouse" id={w.id} lazy />}
                  </div>
                )
              })}
            </Section>
          )
        })}
      </div>
    </div>
  )
}

export function ModulePage({ route }: { route: Route }) {
  const m = moduleById(route.module as ModuleId)
  const page = route.page ?? m.pages[0].id
  switch (`${route.module}/${page}`) {
    case 'inventory/items': return <Items />
    case 'inventory/stock': return <StockByLocation />
    case 'inventory/units': return <UnitsPage />
    case 'inventory/categories': return SERVER ? <StockClassesServer /> : <ItemClassesPage />
    case 'inventory/item-lists': return SERVER ? <ItemListsPage /> : null
    case 'finance/cost-centre-master': return SERVER ? <CostCentresMaster /> : null
    case 'finance/bank-accounts': return SERVER ? <BankAccountsPage /> : null
    case 'crm/places': return SERVER ? <PlacesPage /> : null
    case 'crm/customer-types': return SERVER ? <CustomerTypesPage /> : null
    case 'crm/titles': return SERVER ? <TitlesPage /> : null
    case 'hr/departments': return <DepartmentsPage />
    case 'inventory/transfers': return <Transfers />
    case 'inventory/pick-lists': return <PickListsPage />
    case 'inventory/back-orders': return <BackOrdersPage />
    case 'inventory/entries': return <StockEntries />
    case 'inventory/opening-stock': return <OpeningStockPage />
    case 'inventory/damage': return <DamagePage />
    case 'sales/salesmen': return <SalesmenPage />
    case 'sales/salesman-reports': return <SalesmanReportsPage />
    case 'sales/cash-collection': return <CashCollectionPage />
    case 'sales/daily-sales': return <DailySalesPage />
    case 'sales/pending-deliveries': return <PendingDeliveriesPage />
    case 'sales/last-rates': return <LastRatesPage key="c" kind="customer" />
    case 'procurement/last-rates': return <LastRatesPage key="s" kind="supplier" />
    case 'finance/monthly-ageing': return <MonthlyAgeingPage />
    case 'finance/payables-ageing': return SERVER ? <ServerPayablesAgeingPage /> : <ServerOnlyNote what="Payables Ageing" />
    case 'finance/vat-transactions': return SERVER ? <VatTransactionsPage /> : <ServerOnlyNote what="VAT Transaction Details" />
    case 'finance/cancelled-invoices': return SERVER ? <CancelledInvoicesPage /> : <ServerOnlyNote what="Cancelled Invoices" />
    case 'finance/payables-due': return SERVER ? <ServerPayablesDuePage /> : <ServerOnlyNote what="Payables Due" />
    case 'finance/cash-vat': return SERVER ? <CashVatPage /> : <ServerOnlyNote what="Cash Purchases & VAT" />
    case 'finance/purchase-register': return SERVER ? <ServerPurchaseRegisterPage /> : <ServerOnlyNote what="Purchase Register" />
    case 'procurement/grn-register': return SERVER ? <ServerGrnRegisterPage /> : <ServerOnlyNote what="Goods Receipt Register" />
    // BR-111: one register per module, every document type as a tab (the two registers above are its bills and receipts tabs)
    case 'sales/register': return SERVER ? <SalesRegisterPage /> : <ServerOnlyNote what="Sales Register" />
    case 'procurement/register': return SERVER ? <PurchaseRegisterPage /> : <ServerOnlyNote what="Purchase Register" />
    case 'finance/amortization': return <AmortizationPage />
    case 'finance/cheque-printing': return <ChequePrintingPage />
    case 'inventory/count': return <StockCountPage />
    case 'inventory/batches': return <BatchesPage />
    case 'inventory/serials': return <SerialsPage />
    case 'procurement/landed-costs': return <LandedCostsPage />
    case 'procurement/landed-charge-types': return SERVER ? <LandedChargeTypesPage /> : null
    case 'procurement/lcs': return <LcPage />
    case 'inventory/paper': return <PaperPage />
    case 'procurement/orders': return <PurchaseOrders />
    case 'procurement/receipts': return <GoodsReceipts />
    case 'procurement/requests': return <MaterialRequests />
    case 'procurement/rfqs': return <SupplierQuotes />
    case 'procurement/returns': return <PurchaseReturns />
    case 'sales/enquiries': return <Enquiries />
    case 'sales/quotations': return <Quotations />
    case 'sales/orders': return <SalesOrders />
    case 'sales/invoices': return <Invoices />
    case 'sales/returns': return <SalesReturns />
    case 'sales/packages': return <Packages />
    case 'sales/delivery-notes': return <DeliveryNotesPage />
    case 'sales/price-lists': return <PriceLists />
    case 'sales/commissions': return <Commissions />
    case 'sales/commission-dashboard': return <CommissionDashboard />
    case 'sales/commission-policies': return <CommissionPolicies />
    case 'sales/commission-targets': return <CommissionTargets />
    case 'sales/commission-processing': return <CommissionProcessing />
    case 'sales/commission-approvals': return <CommissionApprovals />
    case 'sales/commission-settlements': return <CommissionSettlements />
    case 'sales/commission-reports': return <CommissionReports />
    case 'finance/financial-statements': return <FinancialStatementsPage />
    case 'finance/pnl': return <ProfitLoss />
    case 'finance/balance-sheet': return <BalanceSheetPage />
    case 'finance/trial-balance': return <TrialBalancePage />
    case 'finance/ledger': return <GeneralLedger />
    case 'finance/journal': return <JournalEntries />
    case 'finance/accounts': return <ChartOfAccounts />
    case 'finance/bills': return <Bills />
    case 'finance/supplier-payments': return <PaymentsList kind="supplier" />
    case 'finance/balances': return <Balances />
    case 'finance/receipts': return <PaymentsList kind="receipt" />
    case 'finance/bank': return <BankCash />
    case 'finance/bank-rules': return <BankRulesPage />
    case 'finance/recurring': return <RecurringPage />
    case 'finance/customer-advances': return <CustomerAdvancesPage />
    case 'finance/vat': return <Vat201Page />
    case 'finance/einvoicing': return <EInvoicingPage />
    case 'finance/cheques': return <ChequesPage />
    case 'finance/statements': return <StatementsPage />
    case 'finance/reminders': return <RemindersPage />
    case 'finance/corporate-tax': return <CorporateTaxPage />
    case 'finance/opening': return <OpeningBalancesPage />
    case 'finance/cost-centres': return <CostCentresPage />
    case 'finance/cash-flow': return <CashFlowPage />
    case 'finance/group': return SERVER ? <IntercoServerPage /> : <GroupPage />
    case 'sales/portal': return <PortalPage />
    case 'finance/currencies': return <CurrenciesPage />
    case 'finance/fx-revaluation': return <RevaluationPage />
    case 'finance/budgets': return <BudgetsPage />
    case 'finance/assets': return <AssetsPage />
    case 'finance/period-close': return <PeriodClosePage />
    case 'hr/claims': return <ClaimsPage />
    case 'hr/shifts': return <ShiftsPage />
    case 'procurement/advances': return <SupplierAdvancesPage />
    case 'finance/payment-terms': return <PaymentTermsPage />
    case 'hr/checkins': return <CheckinPage />
    case 'hr/muster': return <MusterPage />
    case 'hr/devices': return <PunchMachinesPage />
    case 'hr/recruitment': return <RecruitmentPage />
    case 'hr/appraisals': return <AppraisalsPage />
    case 'manufacturing/boms': return <BOMsPage />
    case 'manufacturing/work-orders': return <WorkOrdersPage />
    case 'manufacturing/plan': return <ProductionPlanPage />
    case 'manufacturing/subcontracting': return <SubcontractingPage />
    case 'projects/estimates': return <EstimatesPage />
    case 'inventory/quality': return <QualityPage />
    case 'inventory/variants': return <Variants />
    case 'sales/pos': return <PosPage />
    case 'procurement/scorecards': return <ScorecardsPage />
    case 'projects/list': return <ProjectsList />
    case 'projects/tasks': return <TasksPage />
    case 'projects/timesheets': return <TimesheetsPage />
    case 'projects/service': return <ServiceCallsPage />
    case 'hr/employees': return <HrEmployees />
    case 'hr/documents': return <HrDocuments />
    case 'hr/attendance': return <HrAttendance />
    case 'hr/leave': return <HrLeave />
    case 'hr/payroll': return <HrPayroll />
    case 'hr/gratuity': return <HrGratuity />
    case 'crm/pipeline': return <Pipeline />
    case 'crm/customers': return <Parties type="customers" />
    case 'crm/suppliers': return <Parties type="suppliers" />
    case 'crm/contacts': return <ContactsPage />
    case 'crm/leads': return <LeadsPage />
    case 'crm/conversations': return <ConversationsPage />
    case 'crm/complaints': return <ComplaintsPage />
    case 'crm/my-work': return <MyWorkPage />
    case 'crm/activities': return <ActivitiesPage />
    case 'crm/forecast': return <ForecastPage />
    case 'crm/settings': return <CrmSettingsPage />
    case 'crm/lead-rules': return <LeadRulesPage />
    case 'crm/reports': return <CrmReportsPage />
    case 'crm/campaigns': return <CampaignsPage />
    case 'branches/locations': return <Locations />
    default: return <NotFoundPage />
  }
}
