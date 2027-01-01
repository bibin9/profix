import { FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { DateSpan } from '../components/DateSpan'
import { inSpan } from '../lib/customPeriod'
import { NO } from '../lib/noName'
import { NameInput } from '../components/NameInput'
import { SalesProfitBtn } from '../components/SalesProfitBtn'
import { useLineUndo } from '../lib/lineUndo'
import { byMouse, fieldsOf, goTo, onTouch } from '../lib/gridKeys'
import { PackQty } from '../components/QtyInput'
import { badQty } from '../lib/units'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { DateSlicer } from '../components/DateSlicer'
import { t, t as tx, tCount, tf, tStatus, tAttr } from '../lib/i18n'
import { markCreated, nextLine, offersAddAnother } from '../lib/masterSave'
import { FieldLabel } from '../components/FieldHelp'
import { ls } from '../lib/tenants'
import { useOnReportBar } from '../lib/exportActions'
import { usePageExport } from '../lib/exportActions'
import { lazy, Suspense, useEffect, useMemo, useState, useRef } from 'react'
// four charts (12 Dec): the ageing chart loads with the chart library only when Monthly Ageing opens
const AgeingCard = lazy(() => import('../reports/charts/AgeingChart'))
import { ArrowRight, Plus, Pencil, Search, Printer, Trash2, PackagePlus, PackageX, CalendarCheck, Users, Wallet, AlertTriangle, TrendingUp, ShieldCheck, CircleDollarSign, FileUp, ListChecks } from 'lucide-react'
import { openImport } from './DataImport'
import { useApp } from '../lib/store'
import { ServerMonthlyAgeingPage } from './ServerClosing'
import { TRANSACTIONS, TX_GROUPS, type TxGroup } from '../lib/transactions'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, Modal, PageHeader, Section, StatusBadge, EmptyState, ChartLoading, Field, ScopeBadge, FormCtl } from '../components/ui'
import { BulkDeleteModal, SelectBar, useSelection } from '../components/Selection'
import { Kpi } from '../components/Kpi'
import { ListSelect } from '../components/ListSelect'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { DemoScope } from './Finance'
import { avgCostAsOf, key } from '../lib/engine'
import { printHtml } from '../lib/printDoc'
import {
  type Amortization, CHEQUE_LAYOUTS, DAMAGE_TYPES, PREPAID_ACC, UNTAGGED, addMonths, amortDue, amortEnd, amortFor, amortLeft, amountInWords, chequeHtml, controlsOf, createAmortization, lastRateTable,
  monthKey, monthlyAgeing, openingByLocation, postAmortization, postOpeningStock, purchaseHistory, salesHistory, salesmanByMonth, salesmanSummary, salesmenOf, saveSalesman, setControls,
  type OpeningLine, type Salesman, type TradeControls,
} from '../lib/trade'
import { monthName } from '../lib/accounting'
import { jumpOfChange } from '../lib/priceJump'
import { SERVER, salesmanOnServer, salesmanNewOnServer, salesmenDeletableOnServer, salesmanDeleteOnServer, openingStockOnServer, amortizationOnServer, amortizationEditOnServer, postAmortizationOnServer } from '../lib/server'
import { RESTRICTED, RESTRICTED_NOTE, costRestricted } from '../lib/costAccess'
import { addDays, csvEscape, cx, fmtAED, fmtAEDShort, fmtDate, fmtQty, round2, today, fmtRange, showForm } from '../lib/util'
import { useCompanyFreezeDays } from '../drawers/PartyRating'
import { controlsOnServer, setFreezeAfterOnServer } from '../lib/server'

/* =================== Transactions hub =================== */
export function TransactionsHub({ group }: { group?: string }) {
  const { data, pagesOf, navigate, openDrawer, can, shown } = useApp()
  const [q, setQ] = useState('')
  // only screens the role can open: a module it cannot see, or one switched off, is not offered (full test, 9 Dec)
  const open = TRANSACTIONS.filter(x => shown(x.module) && pagesOf(x.module).some(p => p.id === x.page))
  const s = q.trim().toLowerCase()
  const groups = TX_GROUPS.filter(g => !group || group === 'home' || g.id === group)
  const hits = (g: TxGroup) => open.filter(x => x.group === g && (!s || x.label.toLowerCase().includes(s) || x.blurb.toLowerCase().includes(s)))
  const title = group && group !== 'home' ? TX_GROUPS.find(g => g.id === group)?.label ?? 'Transactions' : 'Transactions'
  return (
    <div className="ws-page" data-testid="tx-home">
      <PageHeader title={title === 'Transactions' ? 'All Transactions' : t(`${title} transactions`)} subtitle={<span className="muted">{t("Every entry screen in one place, grouped by area. Each one opens the same screen as its own module's menu, with the same permissions. Click a name to open the list, or New to start one.")}</span>} />
      <div className="toolbar slim"><label className="list-search tx-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Find a transaction')} aria-label={t('Find a transaction')} data-testid="tx-search" autoFocus /></label>
        <span className="chips-count">{tCount(groups.reduce((n, g) => n + hits(g.id).length, 0), 'screen', 'screens')}</span></div>
      {groups.map(g => { const list = hits(g.id); if (!list.length) return null; return (
        <Section key={g.id} title={g.label}>
          <div className="ms-grid tx-grid">
            {list.map(x => <div key={x.id} className="ms-card card" data-testid={`tx-${x.id}`}>
              <button className="ms-open" onClick={() => navigate({ module: x.module, page: x.page })} data-testid={`tx-open-${x.id}`}><b>{t(x.label)}</b>{x.count?.(data) !== undefined && <span className="ws-count">{x.count(data)}</span>}<ArrowRight size={14} aria-hidden /></button>
              <p className="small muted">{t(x.blurb)}</p>
              {x.create && can(x.create.perm[0], x.create.perm[1]) && <button className="link small" onClick={() => openDrawer(x.create!.spec)} data-testid={`tx-new-${x.id}`}><Plus size={13} /> {t(x.create.label ?? 'New')}</button>}
              {!x.create && x.start && can(x.start.perm[0], x.start.perm[1]) && <button className="link small" onClick={() => navigate({ module: x.module, page: x.page })} data-testid={`tx-new-${x.id}`}><Plus size={13} /> {t(x.start.label)}</button>}
            </div>)}
          </div>
        </Section>) })}
      {s && groups.every(g => !hits(g.id).length) && <EmptyState title="No transaction matches">{t('Try another word, such as invoice, cheque or transfer.')}</EmptyState>}
    </div>
  )
}

/* =================== Salesmen master =================== */
const blankSalesman = (): Omit<Salesman, 'id' | 'code'> & { id?: string } => ({ name: '', phone: '', email: '', area: '', target: 0, active: true })
export function SalesmenPage() {
  const { idx, act, user, can, navigate, serverAct, toast } = useApp()
  const d = idx.data
  const [f, setF] = useState<(Omit<Salesman, 'id' | 'code'> & { id?: string; code?: string }) | null>(null)
  // On the server a salesman is a user (invoices credit the user who sold); setting them up is for a sales manager.
  const [srvNew, setSrvNew] = useState(false)
  // a new salesman on the server: a new person by name, who does not sign in (default), or a user who does (UAT 8 Dec)
  const [who, setWho] = useState<'person' | 'staff' | 'user'>('person')
  const mayEdit = SERVER ? can('sales', 'create') && can('sales', 'post') : can('sales', 'create')
  // 25 Dec: a bin on each salesman nothing uses, as on Item Categories. The server says which, again whenever the books reload
  const [canGo, setCanGo] = useState<{ id: string; login: boolean }[]>([])
  const [deleting, setDeleting] = useState<Salesman | null>(null)
  useEffect(() => {
    if (!SERVER || !mayEdit) return
    let live = true
    salesmenDeletableOnServer().then(r => { if (live) setCanGo(r) }).catch(() => { if (live) setCanGo([]) })
    return () => { live = false }
  }, [mayEdit, d])
  // 25 Dec: several at once ("clear existing records as well"): Select ticks the ones nothing uses, Delete selected checks each again
  const [selMode, setSelMode] = useState(false), [asking, setAsking] = useState(false)
  const [match, setMatch] = useState<Row[] | null>(null)
  const goes = (r: Row) => canGo.some(x => x.id === r._id)
  const sel = useSelection(id => canGo.some(x => x.id === id))
  const loginStays = (id?: string) => canGo.some(x => x.id === id && x.login) ? t('They stay a user and can still sign in. Only their salesman setup, targets and commission plan are deleted.') : undefined
  const remove = (s: Salesman) => { setDeleting(null); void serverAct(() => salesmanDeleteOnServer(s.id), tf('{name} deleted.', { name: s.name })).then(r => { if (r && f?.id === s.id) setF(null) }) }
  const freeUsers = d.users.filter(u => u.active && !salesmenOf(d).some(s => s.id === u.id && (s.area || s.target || s.branchId)))
  const from = `${monthKey(today())}-01`
  const sum = useMemo(() => salesmanSummary(idx, from, today()), [idx, from])
  const rows: Row[] = salesmenOf(d).map(s => { const x = sum.find(r => r.id === s.id); return { _id: s.id, code: s.code, name: s.name, area: s.area, branch: d.branches.find(b => b.id === s.branchId)?.name ?? t('All'), emp: s.empId ? d.employees.find(e => e.id === s.empId)?.name ?? '' : s.empName ?? (s.waiting ? t('Waiting for HR to complete') : t(s.user ? 'Not an employee' : 'Agent (not on payroll)')), customers: d.customers.filter(c => (c.salesmanId ?? salesmenOf(d).find(m => m.empId === c.salesRep)?.id) === s.id).length, target: s.target, mtd: x?.net ?? 0, pct: s.target ? (x?.net ?? 0) / s.target : null, status: s.active ? 'Active' : 'Inactive' } })
  /** again: "Save and add another" (round 7). Save on a new salesman closes the form onto the list, where they flash on top. */
  const save = (again = false) => {
    if (!f) return
    if (SERVER) {
      if (srvNew && who !== 'user') {
        if (!f.name.trim()) { toast('err', 'Fill in the required fields: Name.'); return }
        void serverAct(() => salesmanNewOnServer({ name: f.name, code: f.code, area: f.area, branchId: f.branchId, phone: f.phone, target: f.target, staff: who === 'staff' }), r => `${tf('Salesman {name} ({code}) added.', { name: r.name, code: r.code })}${again ? nextLine('salesman') : ''}`)
          .then(r => { if (!r) return; markCreated(r.id); if (again) { setF(blankSalesman()); setSrvNew(true) } else { setF(null); setSrvNew(false) } })
        return
      }
      if (!f.id) { toast('err', 'Choose the user to set up as a salesman.'); return }
      if (!(f.target >= 0)) return
      const made = srvNew ? f.id! : ''
      void serverAct(() => salesmanOnServer(f.id!, { code: f.code, area: f.area, branchId: f.branchId, phone: f.phone, target: f.target, active: f.active }), srvNew ? `${tf('{name} is set up as a salesman.', { name: f.name })}${again ? nextLine('salesman') : ''}` : t('Salesman updated.'))
        .then(r => { if (r === undefined) return; if (made) markCreated(made); if (made && again) { setF(blankSalesman()); setWho('user') } else { setF(null); setSrvNew(false) } })
      return
    }
    let id = ''
    if (act(dd => { id = saveSalesman(dd, f, user.id).id }, f.id ? t('Salesman updated.') : `${tf('Salesman {name} added.', { name: f.name.trim() })}${again ? nextLine('salesman') : ''}`)) {
      if (!f.id) markCreated(id)
      if (!f.id && again) setF(blankSalesman()); else setF(null)
    }
  }
  const offered = (match ?? rows).filter(goes)
  const ticked = offered.filter(r => sel.has(r._id))
  const adding = !!f && (SERVER ? srvNew : !f.id)
  return (
    <div>
      <PageHeader title="Salesmen" subtitle={<span className="muted">{tx("Everyone who sells: staff and outside agents. A customer's salesman is tagged on their orders and invoices, and Salesman Reports adds up sales, margin and collections by salesman.")}</span>}
        actions={<><Btn onClick={() => navigate({ module: 'sales', page: 'salesman-reports' })}>Salesman reports</Btn>{(canGo.length > 0 || selMode) && <Btn icon={<ListChecks size={16} />} aria-pressed={selMode} onClick={() => { if (selMode) sel.clear(); setSelMode(m => !m) }} title={t('Tick the salesmen nothing uses, to delete them together')} data-testid="sm-select">{selMode ? 'Done selecting' : 'Select'}</Btn>}{mayEdit && <Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => { setF(blankSalesman()); setSrvNew(SERVER); setWho('person') }} data-testid="sm-new">New salesman</Btn>}</>} />
      {f && <Section title={f.id ? tf('Edit {name}', { name: f.name }) : 'New salesman'} className="card pad"
        del={SERVER && f.id && !srvNew && mayEdit ? { type: 'salesman', id: f.id, onDeleted: () => setF(null), also: loginStays(f.id),
          instead: salesmenOf(d).some(s => s.id === f.id && s.active) ? t('Untick Active and save to stop offering them on new documents.') : undefined } : undefined}>
        <div className="form-grid">
          {SERVER && srvNew && <div className="field" role="radiogroup" aria-label="Who"><FieldLabel text="Who" />
            <label className="check-row"><input type="radio" name="sm-who" checked={who === 'person'} onChange={() => { setWho('person'); setF({ ...f, id: undefined, name: '', email: '' }) }} data-testid="sm-who-person" /> {t('A new person (no login)')}</label>
            <label className="check-row"><input type="radio" name="sm-who" checked={who === 'staff'} onChange={() => { setWho('staff'); setF({ ...f, id: undefined, ...(who === 'user' ? { name: '', email: '' } : {}) }) }} data-testid="sm-who-staff" /> {t('An employee (HR completes the record)')}</label>
            <label className="check-row"><input type="radio" name="sm-who" checked={who === 'user'} onChange={() => { setWho('user'); setF({ ...f, name: '' }) }} data-testid="sm-who-user" /> {t('A user who signs in')}</label></div>}
          {SERVER && srvNew && who === 'user' ? <Field label="User" hint="Salesmen sign in as users; sales they make are credited to them"><select value={f.id ?? ''} onChange={e => { const u = d.users.find(x => x.id === e.target.value); setF({ ...f, id: u?.id, name: u?.name ?? '', email: u?.email ?? '' }) }} data-testid="sm-user"><option value="">{t('Choose a user…')}</option>{freeUsers.map(u => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}</select></Field>
            : <Field label="Name" required={SERVER && srvNew}><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} readOnly={SERVER && !(srvNew && who !== 'user')} data-testid="sm-name" /></Field>}
          {SERVER && <Field label="Code"><input value={f.code ?? ''} onChange={e => setF({ ...f, code: e.target.value.toUpperCase() })} placeholder="SM-01" data-testid="sm-code" /></Field>}
          {!SERVER && <Field label="Employee record" hint="Leave blank for an outside agent"><select value={f.empId ?? ''} onChange={e => { const emp = d.employees.find(x => x.id === e.target.value); setF({ ...f, empId: e.target.value || undefined, ...(emp && !f.name ? { name: emp.name, phone: emp.phone, email: emp.email, branchId: emp.branchId } : {}) }) }} data-testid="sm-emp"><option value="">{tx('None (agent)')}</option>{d.employees.filter(e => e.status !== 'Left').map(e => <option key={e.id} value={e.id}>{e.name} · {e.designation}</option>)}</select></Field>}
          <Field label="Area / route"><input value={f.area} onChange={e => setF({ ...f, area: e.target.value })} placeholder={t('Dubai projects, Sharjah counter…')} data-testid="sm-area" /></Field>
          <Field label="Branch"><MasterSelect kind="branch" newOnServer value={f.branchId ?? ''} onChange={v => setF(x => x && ({ ...x, branchId: v || undefined }))} testid="sm-branch"><option value="">{t('All branches')}</option>{d.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
          <Field label="Monthly target (AED, before VAT)"><input type="number" min={0} step={1000} value={f.target} onChange={e => setF({ ...f, target: Number(e.target.value) })} data-testid="sm-target" /></Field>
          <Field label="Phone"><input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></Field>
          {!(SERVER && srvNew && who !== 'user') && <Field label="Email"><input value={f.email} onChange={e => setF({ ...f, email: e.target.value })} readOnly={SERVER} /></Field>}
          <label className="check-row"><input type="checkbox" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} /> {t('Active')}</label>
        </div>
        <div className="inline-form"><Btn variant="primary" onClick={() => save()} data-testid="sm-save">{f.id && !srvNew ? 'Save changes' : 'Save'}</Btn>{offersAddAnother({ editing: !adding }) && <Btn onClick={() => save(true)} data-testid="sm-save-again">Save and add another</Btn>}<Btn variant="ghost" onClick={() => setF(null)}>Cancel</Btn></div>
      </Section>}
      {deleting && <Modal ask title={tf('Delete {name}?', { name: deleting.name })} onClose={() => setDeleting(null)} actions={<>
        <Btn variant="primary" onClick={() => setDeleting(null)} data-testid="sm-delete-keep" autoFocus>Keep it</Btn>
        <Btn variant="danger" onClick={() => remove(deleting)} data-testid="sm-delete-yes">Delete</Btn></>}>
        <p>{tf('Nothing uses {name}, so it can be deleted. This cannot be undone; the audit trail keeps a note of it.', { name: deleting.name })}</p>
        {loginStays(deleting.id) && <p>{loginStays(deleting.id)}</p>}
      </Modal>}
      {selMode && <SelectBar sel={sel} shown={offered} matching={offered} noun={['salesman', 'salesmen']}>
        <Btn size="sm" variant="danger" icon={<Trash2 size={14} />} disabled={!ticked.length} onClick={() => setAsking(true)} data-testid="sel-delete">Delete selected</Btn></SelectBar>}
      {asking && <BulkDeleteModal type="salesman" rows={ticked} nameOf={r => String(r.name)} onClose={() => setAsking(false)} onDone={ids => { sel.setMany(ids, false); if (ids.length === ticked.length) setSelMode(false); if (f?.id && ids.includes(f.id)) setF(null) }} />}
      <div className="card table-card"><DataTable tools select={selMode ? sel : undefined} selectable={goes} onMatch={m => setMatch(m?.rows ?? null)} caption="Salesmen" rows={rows} onRowClick={mayEdit ? r => { const s = salesmenOf(d).find(x => x.id === r._id); if (s) { setF({ ...s }); setSrvNew(false) } } : undefined} empty={<EmptyState title="No salesmen yet">Add your first salesman with the button above.</EmptyState>}
        cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Salesman' }, { key: 'area', label: 'Area' }, { key: 'branch', label: 'Branch' }, { key: 'emp', label: 'Employee' }, { key: 'customers', label: 'Customers', type: 'num' },
          { key: 'target', label: 'Monthly target', type: 'aed', total: true }, { key: 'mtd', label: 'Sales this month', type: 'aed', total: true }, { key: 'pct', label: 'Achieved', type: 'pct' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> },
          ...(SERVER && mayEdit ? [{ key: '_del', label: '', noSort: true, noCsv: true, render: (r: Row) => { const s = canGo.some(x => x.id === r._id) && salesmenOf(d).find(x => x.id === r._id)
            return s ? <button className="icon-btn small sm-del" onClick={e => { e.stopPropagation(); setDeleting(s) }} aria-label={tf('Delete {name}', { name: s.name })} title={t('Delete')} data-testid={`sm-del-${s.id}`}><Trash2 size={14} aria-hidden /></button> : null } }] : [])]} /></div>
    </div>
  )
}

/* =================== Salesman reports =================== */
type SmTab = 'Summary' | 'By customer' | 'By item' | 'By month' | 'Invoices'
export function SalesmanReportsPage() {
  const onBar = useOnReportBar()
  const { idx, prefs, openDrawer } = useApp()
  const d = idx.data
  const [from, setFrom] = useState(addDays(today(), -89))
  const [to, setTo] = useState(today())
  const [tab, setTab] = useState<SmTab>('Summary')
  const [sm, setSm] = useState('all')
  const summary = useMemo(() => salesmanSummary(idx, from, to, prefs.branch), [idx, from, to, prefs.branch])
  const invs = d.invoices.filter(i => i.date >= from && i.date <= to && (prefs.branch === 'all' || i.branchId === prefs.branch) && !i.interco && (sm === 'all' || (i.salesmanId ?? UNTAGGED) === sm))
  const name = (id?: string) => salesmenOf(d).find(s => s.id === id)?.name ?? t(NO.salesman)
  const tot = summary.reduce((s, r) => ({ net: s.net + r.net, costed: s.costed + r.costedNet, margin: s.margin + (r.margin ?? 0), overdue: s.overdue + r.overdue }), { net: 0, costed: 0, margin: 0, overdue: 0 })
  // the margin is on the sales that carry a cost, as in Sales Profitability; a role that may not see cost sees no margin at all
  const hidden = costRestricted(d), waiting = round2(tot.net - tot.costed), noCost = <span className="muted">{t('Not costed yet')}</span>
  const tagged = summary.filter(r => r.id !== UNTAGGED).reduce((s, r) => s + r.net, 0)
  let rows: Row[] = [], cols: Parameters<typeof DataTable>[0]['cols'] = []
  if (tab === 'Summary') {
    rows = summary.filter(r => sm === 'all' || r.id === sm).map(r => ({ _id: r.id, ...r }))
    cols = [{ key: 'name', label: 'Salesman' }, { key: 'area', label: 'Area' }, { key: 'invoices', label: 'Invoices', type: 'num', total: true }, { key: 'customers', label: 'Customers', type: 'num' }, { key: 'net', label: 'Net sales', type: 'aed', total: true },
      ...(hidden ? [] : [{ key: 'margin', label: 'Gross margin', type: 'aed' as const, total: true, render: (r: Row) => r.margin == null ? noCost : fmtAED(r.margin) }, { key: 'marginPct', label: 'Margin %', type: 'num' as const, render: (r: Row) => r.marginPct == null ? <span className="muted">—</span> : `${r.marginPct.toFixed(1)}%` }]), { key: 'target', label: 'Target (period)', type: 'aed', total: true },
      { key: 'achieved', label: 'Achieved', render: r => r.achieved == null ? <span className="muted">—</span> : <span className={cx('sm-ach', r.achieved >= 100 ? 'ok' : r.achieved >= 70 ? 'mid' : 'low')}><i style={{ width: `${Math.min(100, r.achieved)}%` }} />{r.achieved.toFixed(0)}%</span>, value: r => r.achieved ?? 0 },
      { key: 'collected', label: 'Collected', type: 'aed', total: true }, { key: 'outstanding', label: 'Outstanding', type: 'aed', total: true }, { key: 'overdue', label: 'Overdue', type: 'aed', total: true }]
  } else if (tab === 'By customer') {
    const m = new Map<string, Row>()
    for (const i of invs) { const k = `${i.salesmanId ?? UNTAGGED}|${i.customerId}`; const r = m.get(k) ?? { _id: k, salesman: name(i.salesmanId), customer: idx.customers.get(i.customerId)?.name, invoices: 0, net: 0, outstanding: 0 }; r.invoices += 1; r.net += i.net; r.outstanding += i.total - i.paid - (i.credits ?? 0); m.set(k, r) }
    rows = [...m.values()].sort((a, b) => b.net - a.net)
    cols = [{ key: 'salesman', label: 'Salesman' }, { key: 'customer', label: 'Customer' }, { key: 'invoices', label: 'Invoices', type: 'num', total: true }, { key: 'net', label: 'Net sales', type: 'aed', total: true }, { key: 'outstanding', label: 'Outstanding', type: 'aed', total: true }]
  } else if (tab === 'By item') {
    const m = new Map<string, Row>()
    for (const i of invs) for (const l of i.lines ?? []) { const k = `${i.salesmanId ?? UNTAGGED}|${l.sku}`; const r = m.get(k) ?? { _id: k, salesman: name(i.salesmanId), sku: l.sku, item: idx.items.get(l.sku)?.name, qty: 0, net: 0, _uom: idx.items.get(l.sku)?.uom }; r.qty += l.qty; r.net += l.qty * l.price; m.set(k, r) }
    rows = [...m.values()].map(r => ({ ...r, avg: r.qty ? round2(r.net / r.qty) : 0 }) as Row).sort((a, b) => b.net - a.net)
    cols = [{ key: 'salesman', label: 'Salesman' }, { key: 'sku', label: 'SKU' }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty sold', type: 'qty', total: true }, { key: 'avg', label: 'Avg net price', type: 'aed' }, { key: 'net', label: 'Net sales', type: 'aed', total: true }]
  } else if (tab === 'By month') {
    const bm = salesmanByMonth(d, from, to, prefs.branch)
    const ids = [...new Set(bm.flatMap(r => Object.keys(r).filter(k => k !== 'month')))].filter(k => sm === 'all' || k === sm)
    rows = bm.map(r => ({ _id: r.month, month: monthName(r.month), ...Object.fromEntries(ids.map(k => [k, (r as Record<string, number | string>)[k] ?? 0])), total: ids.reduce((s, k) => s + Number((r as Record<string, number | string>)[k] ?? 0), 0) }))
    cols = [{ key: 'month', label: 'Month' }, ...ids.map(k => ({ key: k, label: name(k === UNTAGGED ? undefined : k), type: 'aed' as const, total: true })), { key: 'total', label: 'Total', type: 'aed', total: true }]
  } else {
    rows = [...invs].reverse().map(i => ({ _id: i.id, no: i.no, date: i.date, salesman: name(i.salesmanId), customer: idx.customers.get(i.customerId)?.name, net: i.net, total: i.total, balance: round2(i.total - i.paid - (i.credits ?? 0)) }))
    cols = [{ key: 'no', label: 'Invoice' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'salesman', label: 'Salesman' }, { key: 'customer', label: 'Customer' }, { key: 'net', label: 'Net', type: 'aed', total: true }, { key: 'total', label: 'Total', type: 'aed', total: true }, { key: 'balance', label: 'Balance', type: 'aed', total: true }]
  }
  const exportCsv = () => {
    const csv = [cols.map(c => c.label).join(','), ...rows.map(r => cols.map(c => { const v = c.value ? c.value(r) : r[c.key] ?? ''; return typeof v === 'number' ? String(v) : csvEscape(String(v)) }).join(','))].join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `salesman-${tab.toLowerCase().replace(/ /g, '-')}.csv`; a.click()
  }
  const exportBtn = usePageExport({ own: rows.length ? { csv: exportCsv } : {}, allow: true, onBar, testid: 'trade-export' })
  return (
    <div>
      <PageHeader title="Salesman Reports" subtitle={<><ScopeBadge /> <span className="muted">{t('Sales, margin, target, collections and overdue by the salesman tagged on each invoice.')}</span></>}
        actions={<><SalesProfitBtn view="salesman" from={from} to={to} where={sm === 'all' || sm === UNTAGGED ? [] : [{ field: 'salesmanId', value: sm, label: name(sm) }]} />{exportBtn}</>} />
      <ReportFilters testid="smr-bar" clear={{ to: [addDays(today(), -89), today()], go: () => { setFrom(addDays(today(), -89)); setTo(today()); setSm('all') } }}><div className="toolbar slim">
        <div className="seg" role="tablist">{(['Summary', 'By customer', 'By item', 'By month', 'Invoices'] as SmTab[]).map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)} data-testid={`smr-tab-${o}`}>{tStatus(o)}</button>)}</div>
        <label className="tf"><span>{tx('From')}</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className="tf"><span>{tx('To')}</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} /><FiltersBtn />
        <label className="tf"><span>{tx('Salesman')}</span><select value={sm} onChange={e => setSm(e.target.value)} data-testid="smr-salesman"><option value="all">{tx('All salesmen')}</option>{salesmenOf(d).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}<option value={UNTAGGED}>{t(NO.salesman)}</option></select></label>
      </div></ReportFilters>
      <div className="kpis kpis-4">
        <Kpi label="Net sales" value={fmtAEDShort(tot.net)} sub={`${fmtRange(from, to)}`} icon={<TrendingUp size={18} />} />
        <Kpi label="Gross margin" testid="smr-margin" value={hidden ? t(RESTRICTED) : tot.net && !tot.costed ? '—' : fmtAEDShort(tot.margin)} sub={hidden ? t('Not shown for your role') : !tot.net ? '' : !tot.costed ? t('Not costed yet') : waiting > 0.005 ? tf('{p}% of costed sales · {a} not costed yet', { p: (tot.margin / tot.costed * 100).toFixed(1), a: fmtAEDShort(waiting) }) : tf('{n}% of sales', { n: (tot.margin / tot.net * 100).toFixed(1) })} tone="blue" icon={<CircleDollarSign size={18} />} />
        <Kpi label="Tagged to a salesman" value={tot.net ? `${(tagged / tot.net * 100).toFixed(0)}%` : '—'} sub={tf('{amount} not tagged', { amount: fmtAEDShort(tot.net - tagged) })} tone="navy" icon={<Users size={18} />} />
        <Kpi label="Overdue on their accounts" value={fmtAEDShort(tot.overdue)} sub="Past due date, still unpaid" tone={tot.overdue ? 'amber' : 'green'} icon={<AlertTriangle size={18} />} />
      </div>
      {hidden && tab === 'Summary' && <p className="rv-restricted muted" role="note" data-testid="smr-restricted">{t(RESTRICTED)}: {t(RESTRICTED_NOTE)}</p>}
      <div className="card table-card" data-testid="smr-table"><DataTable rows={rows} cols={cols} onRowClick={tab === 'Invoices' ? r => openDrawer({ kind: 'invoice', id: r._id }) : undefined} empty={<EmptyState title="No sales in this period">Widen the dates or choose all salesmen.</EmptyState>} /></div>
      <DemoScope>Margin is net sales less the cost of the goods delivered (average cost). Targets are monthly, multiplied by the months in the period. Sales are credited to the salesman on the invoice, which comes from the sales order and can be changed on the invoice.</DemoScope>
    </div>
  )
}

/* =================== Last rates =================== */
export function LastRatesPage({ kind }: { kind: 'customer' | 'supplier' }) {
  const { idx, openDrawer } = useApp()
  const d = idx.data
  const [party, setParty] = useState('')
  const [sku, setSku] = useState('')
  const [q, setQ] = useState('')
  const parties = kind === 'customer' ? d.customers : d.suppliers
  const [from, setFrom] = useState(''), [to, setTo] = useState('')
  const table = useMemo(() => lastRateTable(d, kind, from, to), [d, kind, from, to])
  const s = q.trim().toLowerCase()
  const rows: Row[] = table.filter(r => (!party || r.partyId === party) && (!sku || r.sku === sku)).map(r => {
    const p = parties.find(x => x.id === r.partyId), it = idx.items.get(r.sku)
    return { _id: `${r.partyId}|${r.sku}`, party: p?.name ?? r.partyId, sku: r.sku, item: it?.name, date: r.last.date, rate: r.last.price, list: r.last.list, disc: r.last.disc, doc: r.last.doc, docId: r.last.docId, qty: r.last.qty, prev: r.prev?.price, change: r.change, times: r.times,
      ref: kind === 'customer' ? it?.price : avgCostAsOf(idx, r.sku, today()), _uom: it?.uom }
  }).filter(r => !s || `${r.party} ${r.sku} ${r.item}`.toLowerCase().includes(s)).sort((a, b) => String(a.party).localeCompare(String(b.party)) || a.sku.localeCompare(b.sku))
  const history = party && sku ? (kind === 'customer' ? salesHistory(d, party, sku) : purchaseHistory(d, party, sku)).filter(h => inSpan(h.date, from, to)) : []
  return (
    <div>
      <PageHeader title={kind === 'customer' ? 'Customer Last Rates' : 'Supplier Last Rates'} subtitle={<span className="muted">{kind === 'customer' ? 'The last price each customer paid for each item (net, after discount), the price before that, and today\'s list price. The same rate shows on a new sales order line.' : 'The last rate each supplier charged for each item, the rate before that, and today\'s average cost. The same rate is filled in on a new purchase order.'}</span>} />
      <ReportFilters testid="lr-bar" clear={{ on: !!(from || to || q || party || sku), go: () => { setFrom(''); setTo(''); setQ(''); setParty(''); setSku('') } }}><div className="toolbar slim">
        <DateSpan from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} testid="lr" />
        <label className="list-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Filter…')} aria-label={tAttr('Filter last rates')} /></label>
        <span className="chips-count">{tCount(rows.length, 'rate', 'rates')}</span>
        <FiltersBtn />
        <label className="tf"><span>{tx(kind === 'customer' ? 'Customer' : 'Supplier')}</span><MasterSelect kind={kind} value={party} onChange={setParty} testid="lr-party"><option value="">{tx('All')}</option>{parties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</MasterSelect></label>
        <label className="tf"><span>{tx('Item')}</span><WrapSelect value={sku} onChange={e => setSku(e.target.value)} data-testid="lr-item" data-rec-kind="item"><option value="">{tx('All items')}</option>{d.items.filter(i => !i.hasVariants).map(i => <option key={i.sku} value={i.sku}>{i.sku} · {i.name}</option>)}</WrapSelect></label>
      </div></ReportFilters>
      <div className="card table-card" data-testid="lr-table"><DataTable rows={rows} onRowClick={r => { if (r.docId) openDrawer(kind === 'customer' ? { kind: 'invoice', id: r.docId } : { kind: 'po', id: r.docId }) }}
        cols={[{ key: 'party', label: kind === 'customer' ? 'Customer' : 'Supplier' }, { key: 'sku', label: 'SKU' }, { key: 'item', label: 'Item' }, { key: 'date', label: 'Last date', type: 'date' }, { key: 'rate', label: 'Last rate', type: 'aed' },
          ...(kind === 'customer' ? [{ key: 'disc', label: 'Disc %', type: 'num' as const }] : []), { key: 'qty', label: 'Qty', type: 'qty' }, { key: 'doc', label: kind === 'customer' ? 'Invoice' : 'PO' }, { key: 'prev', label: 'Previous rate', type: 'aed' },
          { key: 'change', label: 'Change', render: r => r.change == null ? <span className="muted">—</span> : <span className={r.change > 0 ? (kind === 'customer' ? 'pos' : 'neg') : r.change < 0 ? (kind === 'customer' ? 'neg' : 'pos') : ''}>{jumpOfChange(r.change) && <AlertTriangle size={13} className="warn-text" role="img" aria-label={tAttr('Far from the rate before it. Check the price and the unit.')} data-testid="lr-jump" />} {r.change > 0 ? '+' : ''}{r.change.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</span>, value: r => r.change ?? 0 },
          { key: 'ref', label: kind === 'customer' ? 'List price now' : 'Avg cost now', type: 'aed' }, { key: 'times', label: 'Times', type: 'num' }]} /></div>
      {history.length > 0 && <Section title={`History: ${idx.items.get(sku)?.name} · ${parties.find(p => p.id === party)?.name}`}>
        <table className="dt" data-testid="lr-history"><thead><tr><th>{tx('Date')}</th><th>{kind === 'customer' ? 'Invoice' : 'PO'}</th><th className="num">{tx('Qty')}</th>{kind === 'customer' && <th className="num">{tx('List')}</th>}{kind === 'customer' && <th className="num">{tx('Disc %')}</th>}<th className="num">{tx('Rate')}</th></tr></thead>
          <tbody>{history.slice(0, 20).map(h => <tr key={h.doc + h.date} className={h.docId ? 'clickable' : undefined} onClick={() => { if (h.docId) openDrawer(kind === 'customer' ? { kind: 'invoice', id: h.docId } : { kind: 'po', id: h.docId }) }} data-testid={h.tally ? `lr-tally-${h.doc.slice(6)}` : undefined}><td>{fmtDate(h.date)}</td><td className={h.docId ? 'link' : undefined}>{h.doc}{h.tally && <span className="muted small"> ({t('imported from Tally')})</span>}</td><td className="num">{fmtQty(h.qty)}</td>{kind === 'customer' && <td className="num">{h.list ? fmtAED(h.list) : ''}</td>}{kind === 'customer' && <td className="num">{h.disc ? `${h.disc}%` : ''}</td>}<td className="num"><b>{fmtAED(h.price)}</b></td></tr>)}</tbody></table>
      </Section>}
      {!(party && sku) && <p className="muted small">{t(kind === 'customer' ? 'Choose a customer and an item to see every rate in order.' : 'Choose a supplier and an item to see every rate in order.')}</p>}
    </div>
  )
}

/* =================== Opening stock =================== */
interface OLine extends Omit<OpeningLine, 'qty' | 'cost'> { qty: string; cost: string; value?: string; mfg?: string }
export function OpeningStockPage() {
  const { idx, act, user, busy, openDrawer, navigate, can, server, serverAct, prefs, toast } = useApp()
  const d = idx.data
  const [date, setDate] = useState(today())
  // the stores this user may stock: their own branches (UAT 8 Dec: location allocation); the default is the store picked in the top bar
  const myStores = d.warehouses.filter(w => !w.subcontractor && (user.branches === 'all' || user.branches.includes(w.branchId)))
  const [wh, setWhRaw] = useState(prefs.warehouse !== 'all' && myStores.some(w => w.id === prefs.warehouse) ? prefs.warehouse : myStores[0]?.id ?? d.warehouses[0]?.id ?? '')
  // changing the default location moves the lines still on the old default along with it
  const setWh = (v: string) => { setLines(ls => ls.map(l => (l.wh === wh ? { ...l, wh: v } : l))); setWhRaw(v) }
  const [lines, setLines] = useState<OLine[]>([])
  const grid = useRef<HTMLTableElement>(null); useLineUndo(lines, setLines, grid)
  const [pick, setPick] = useState('')
  const add = (sku: string) => { const it = idx.items.get(sku); if (!it) return; setLines(ls => [...ls, { sku, wh, qty: '', cost: '', batch: it.batchTracked ? '' : undefined, expiry: it.batchTracked && it.shelfLifeDays ? addDays(date, it.shelfLifeDays) : undefined }])
    // 28 Dec: the cursor goes on to the new line, as on a document
    if (!onTouch()) { const still = byMouse(); setTimeout(() => goTo(fieldsOf(document.querySelector('[data-testid="os-lines"] tbody tr:last-child'))[0], still), 30) } }
  const set = (i: number, p: Partial<OLine>) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, ...p } : l)))
  const value = round2(lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0))
  const byWh = d.warehouses.map(w => ({ w, ls: lines.filter(l => l.wh === w.id && Number(l.qty) > 0) })).filter(x => x.ls.length)
  const posted = openingByLocation(idx)
  const docs = [...d.openings].reverse()
  // every line with a quantity needs its rate typed in: it is not filled from the standard cost (UAT 8 Dec)
  const noRate = lines.filter(l => Number(l.qty) > 0 && l.cost.trim() === '')
  const noExpiry = server ? lines.filter(l => Number(l.qty) > 0 && idx.items.get(l.sku)?.batchTracked && idx.items.get(l.sku)?.hasExpiry && !l.expiry) : []
  const unread = lines.filter(l => badQty(l.qty))
  const save = () => unread.length ? toast('err', tf('Check the quantity of: {list}.', { list: unread.map(l => l.sku).join(', ') })) : noRate.length ? toast('err', `Enter the rate for ${noRate.map(l => l.sku).join(', ')}.`) : noExpiry.length ? toast('err', tf('Enter the expiry date of: {list}.', { list: noExpiry.map(l => l.sku).join(', ') })) : server
    ? void serverAct(() => openingStockOnServer(date, lines.map(l => ({ sku: l.sku, wh: l.wh, qty: Number(l.qty) || 0, cost: Number(l.cost) || 0, batch: l.batch, mfg: l.mfg, expiry: l.expiry }))),
      r => `Opening stock posted (${r.docs.map(x => x.docNo).join(', ')}): stock is in each location at its valuation, against Opening Balance Equity.`).then(r => { if (r) setLines([]) })
    : act(dd => { const r = postOpeningStock(dd, { date, lines: lines.map(l => ({ ...l, qty: Number(l.qty) || 0, cost: Number(l.cost) || 0 })) }, user.id); return r }, () => 'Opening stock posted: stock is in each location at its valuation, against Opening Balance Equity.') && setLines([])
  const fill = () => { const skus = d.items.filter(i => !i.hasVariants && !i.kind && !(idx.balance.get(key(i.sku, wh)) ?? 0)); setLines(ls => [...ls, ...skus.slice(0, 12).map(it => ({ sku: it.sku, wh, qty: '', cost: '', batch: it.batchTracked ? '' : undefined }))]) }
  return (
    <div>
      <PageHeader title="Opening Stock" subtitle={<span className="muted">{tx('Bring in stock on hand when you start: the quantity and value of each item by location (enter the rate or the total value; the other is worked out), with the batch (lot) and expiry for batch-tracked items. Posting debits Inventory and credits Opening Balance Equity.')}</span>}
        actions={<>{can('settings', 'view') && <Btn perm={['inventory', 'post']} icon={<FileUp size={16} />} onClick={() => openImport(navigate, 'opening-stock')} data-testid="os-import">Import from Excel</Btn>}
          <Btn perm={['inventory', 'post']} variant="primary" icon={<PackagePlus size={16} />} disabled={busy || !lines.some(l => Number(l.qty) > 0)} onClick={save} data-testid="os-post">{tf('Post opening stock{value}', { value: value ? ` · ${fmtAED(value)}` : '' })}</Btn></>} />
      <div className="toolbar slim">
        <label className="tf"><span>{tx('Opening date')}</span><input type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="os-date" /></label>
        <label className="tf"><span>{tx('Default location')}</span><MasterSelect kind="warehouse" newOnServer value={wh} onChange={v => setWh(v)} testid="os-wh">{myStores.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></label>
        <label className="tf"><span>{tx('Add item')}</span><MasterSelect kind="item" value={pick} onChange={v => { add(v); setPick('') }} testid="os-add" data-grid-add="os"><option value="">{tx('Choose item…')}</option>{d.items.filter(i => !i.hasVariants).map(i => <option key={i.sku} value={i.sku}>{i.sku} · {i.name}{i.batchTracked ? ' (batch)' : ''}</option>)}</MasterSelect></label>
        <Btn size="sm" onClick={fill}>Add items with no stock here</Btn>
      </div>
      <div className="card table-card"><table className="dt line-table line-cards" data-grid-keys="" data-grid="os" ref={grid} data-testid="os-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th>{tx('Location')}</th><th>{tx('Batch no.')}</th><th>{tx('Made on')}</th><th>{tx('Expiry')}</th><th className="num">{tx('Quantity')}</th><th className="num">{tx('Rate (AED)')}</th><th className="num">{tx('Value (AED)')}</th><th aria-label={tAttr('Remove')} /></tr></thead><tbody>
        {!lines.length && <tr><td colSpan={11} className="empty-cell">{tx('No lines yet. Pick an item above. Add the same item again for another location or batch.')}</td></tr>}
        {lines.map((l, i) => { const it = idx.items.get(l.sku)!; return <tr key={i}>
          <td className="lc-item"><b>{l.sku}</b> <span className="muted">{it.name}</span>{it.batchTracked && <div className="muted small">{tf('Batch tracked{shelfLifeDays}', { shelfLifeDays: it.shelfLifeDays ? ` · ${tf('{n} days shelf life', { n: it.shelfLifeDays })}` : '' })}</div>}</td><ItemCols sku={l.sku} />
          <td data-label={tx('Location')}><MasterSelect kind="warehouse" newOnServer value={l.wh} onChange={v => set(i, { wh: v })} aria-label={`Location for ${l.sku}`} testid={`os-wh-${i}`}>{myStores.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></td>
          <td data-label={tx('Batch no.')} className={it.batchTracked ? undefined : 'lc-none'}>{it.batchTracked ? <input value={l.batch ?? ''} onChange={e => set(i, { batch: e.target.value })} placeholder="e.g. LOT-2411" aria-label={`Batch for ${l.sku}`} data-testid={`os-batch-${i}`} /> : <span className="muted">—</span>}</td>
          <td data-label={tx('Made on')} className={it.batchTracked ? undefined : 'lc-none'}>{it.batchTracked ? <input type="date" value={l.mfg ?? ''} onChange={e => set(i, { mfg: e.target.value || undefined })} aria-label={`Manufacturing date for ${l.sku}`} data-testid={`os-mfg-${i}`} /> : <span className="muted">—</span>}</td>
          <td data-label={tx('Expiry') + (it.hasExpiry ? ' *' : '')} className={it.batchTracked ? undefined : 'lc-none'}>{it.batchTracked ? <input type="date" value={l.expiry ?? ''} onChange={e => set(i, { expiry: e.target.value || undefined })} aria-label={`Expiry for ${l.sku}`} required={!!it.hasExpiry} className={server && it.hasExpiry && Number(l.qty) > 0 && !l.expiry ? 'input-bad' : undefined} data-testid={`os-exp-${i}`} /> : <span className="muted">—</span>}</td>
          <td className="num" data-label={tx('Quantity')}><span className="qty-inline"><PackQty it={it} className="amt" value={l.qty} onChange={qty => set(i, { qty, ...(l.value && Number(qty) > 0 ? { cost: String(Math.round(Number(l.value) / Number(qty) * 10000) / 10000) } : {}) })} label={`Quantity for ${l.sku}`} testid={`os-qty-${i}`} /></span>{!it.uoms?.length && <> <span className="muted small">{it.uom}</span></>}</td>
          <td className="num" data-label={tx('Rate (AED)')}><input type="number" min={0} step={0.01} className="amt" value={l.cost} placeholder={tAttr('Rate')} onChange={e => set(i, { cost: e.target.value, value: undefined })} aria-label={`Rate for ${l.sku}`} data-testid={`os-cost-${i}`} /></td>
          <td className="num" data-label={tx('Value (AED)')}><input type="number" min={0} step={0.01} className="amt" disabled={!(Number(l.qty) > 0)} value={l.value ?? (Number(l.qty) > 0 && l.cost !== '' ? String(round2(Number(l.qty) * (Number(l.cost) || 0))) : '')} placeholder={Number(l.qty) > 0 ? '0.00' : 'Qty first'}
            onChange={e => { const q = Number(l.qty) || 0; if (q > 0) set(i, { value: e.target.value, cost: e.target.value === '' ? '' : String(Math.round(Number(e.target.value) / q * 10000) / 10000) }) }} aria-label={`Value for ${l.sku}`} data-testid={`os-value-${i}`} /></td>
          <td className="lc-remove"><button className="icon-btn" aria-label={`Remove ${l.sku}`} onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}><Trash2 size={15} /></button></td></tr> })}
      </tbody></table></div>
      <div className="ms-two">
        <Section title="Location summary (this entry)">
          {byWh.length ? <table className="dt compact-table" data-testid="os-summary"><thead><tr><th>{tx('Location')}</th><th className="num">{tx('Items')}</th><th className="num">{tx('Batches')}</th><th className="num">{tx('Quantity')}</th><th className="num">{tx('Value')}</th></tr></thead>
            <tbody>{byWh.map(x => <tr key={x.w.id}><td>{x.w.name}</td><td className="num">{new Set(x.ls.map(l => l.sku)).size}</td><td className="num">{x.ls.filter(l => l.batch).length}</td><td className="num">{fmtQty(x.ls.reduce((s, l) => s + Number(l.qty), 0))}</td><td className="num">{fmtAED(x.ls.reduce((s, l) => s + Number(l.qty) * Number(l.cost), 0))}</td></tr>)}
              <tr className="total-row"><td><b>{tx('Total')}</b></td><td /><td /><td className="num"><b>{fmtQty(byWh.reduce((s, x) => s + x.ls.reduce((a, l) => a + Number(l.qty), 0), 0))}</b></td><td className="num"><b>{fmtAED(value)}</b></td></tr></tbody></table>
            : <p className="muted small">{tx('Enter quantities to see the totals by location before posting.')}</p>}
        </Section>
        <Section title="Opening stock already posted, by location">
          <table className="dt compact-table" data-testid="os-posted"><thead><tr><th>{tx('Location')}</th><th className="num">{tx('Items')}</th><th className="num">{tx('Batches')}</th><th className="num">{tx('Quantity')}</th><th className="num">{tx('Value')}</th></tr></thead>
            <tbody>{posted.map(x => <tr key={x.wh}><td>{idx.whs.get(x.wh)?.name}</td><td className="num">{x.items}</td><td className="num">{x.batches || ''}</td><td className="num">{fmtQty(x.qty)}</td><td className="num">{fmtAED(x.value)}</td></tr>)}</tbody></table>
          <p className="small">{docs.slice(0, 6).map(o => <button key={o.id} className="link small" style={{ marginRight: 10 }} onClick={() => openDrawer({ kind: 'opening', id: o.id })}>{o.no} · {fmtDate(o.date)}</button>)}</p>
        </Section>
      </div>
    </div>
  )
}

/* =================== Damage =================== */
export function DamagePage() {
  const { idx, openDrawer } = useApp()
  const d = idx.data
  const [type, setType] = useState('All')
  const list = (d.stockEntries ?? []).filter(e => e.purpose === 'Damage')
  const val = (id: string) => round2(-idx.sorted.filter(m => m.docId === id).reduce((s, m) => s + m.qty * (idx.movCost.get(m.id) ?? 0), 0))
  const rows: Row[] = list.filter(e => type === 'All' || e.damageType === type).map(e => ({ _id: e.id, no: e.no, date: e.date, type: e.damageType ?? '', wh: idx.whs.get(e.wh)?.name, items: e.lines.map(l => `${l.sku} × ${l.qty}`).join(', '), lineCount: e.lines.length, reason: e.reason, account: e.account, value: val(e.id), by: d.users.find(u => u.id === e.by)?.name })).reverse()
  const month = monthKey(today()), year = today().slice(0, 4)
  const mtd = list.filter(e => e.date.startsWith(month)).reduce((s, e) => s + val(e.id), 0), ytd = list.filter(e => e.date.startsWith(year)).reduce((s, e) => s + val(e.id), 0)
  return (
    <div>
      <PageHeader title="Damage & Write-off" subtitle={<span className="muted">{tx('Goods broken, expired, water-damaged or missing come off stock at average cost and are charged to 5150 Stock Damage & Write-off in the profit and loss.')}</span>}
        actions={<Btn perm={['inventory', 'post']} variant="primary" icon={<PackageX size={16} />} onClick={() => openDrawer({ kind: 'ste-new', purpose: 'Damage' })} data-testid="dmg-new">New damage entry</Btn>} />
      <div className="kpis kpis-4">
        <Kpi label="This month" value={fmtAEDShort(mtd)} sub="Charged to the P&L" tone={mtd ? 'amber' : 'green'} icon={<PackageX size={18} />} />
        <Kpi label="This year" value={fmtAEDShort(ytd)} sub={`${list.filter(e => e.date.startsWith(year)).length} entries`} tone="navy" icon={<CalendarCheck size={18} />} />
        <Kpi label="Most common" value={(() => { const c = new Map<string, number>(); list.forEach(e => c.set(e.damageType ?? 'Other', (c.get(e.damageType ?? 'Other') ?? 0) + 1)); return [...c].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '—' })()} sub="Reason" tone="blue" icon={<AlertTriangle size={18} />} />
        <Kpi label="Stock count losses" value={fmtAEDShort(-(d.stockEntries ?? []).filter(e => e.purpose === 'Stock Count' && e.date.startsWith(year)).reduce((s, e) => s + Math.min(0, -val(e.id)), 0))} sub="Unexplained shortages (5100)" tone="teal" icon={<ShieldCheck size={18} />} />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{['All', ...DAMAGE_TYPES].map(o => <button key={o} role="tab" aria-selected={type === o} className={type === o ? 'on' : ''} onClick={() => setType(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card"><DataTable rows={rows} onRowClick={r => openDrawer({ kind: 'ste', id: r._id })} empty={<EmptyState title="No damage written off">Record broken or expired goods with New damage entry.</EmptyState>}
        cols={[{ key: 'no', label: 'Entry' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'What happened', render: r => <StatusBadge status={r.type} /> }, { key: 'wh', label: 'Warehouse' }, { key: 'lineCount', label: 'Lines', type: 'num' }, { key: 'reason', label: 'Details' }, { key: 'account', label: 'Charged to' }, { key: 'value', label: 'Value', type: 'aed', total: true }, { key: 'by', label: 'By' }]} /></div>
    </div>
  )
}

/* =================== Monthly ageing =================== */
export function MonthlyAgeingPage() {
  const { server, shown } = useApp()
  // four charts (12 Dec): receivables and payables side by side by days past due, under the monthly table
  return <>{server ? <ServerMonthlyAgeingPage /> : <DemoMonthlyAgeingPage />}
    {shown('finance') && <Suspense fallback={<ChartLoading />}><AgeingCard /></Suspense>}</>
}

function DemoMonthlyAgeingPage() {
  const { idx, prefs, openDrawer } = useApp()
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer')
  const [asOf, setAsOf] = useState(today())
  const [months, setMonths] = useState(6)
  const r = useMemo(() => monthlyAgeing(idx.data, kind, asOf, months, prefs.branch), [idx, kind, asOf, months, prefs.branch])
  const parties = kind === 'customer' ? idx.customers : idx.suppliers
  const label = (ym: string) => new Date(ym + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  const rows: Row[] = r.rows.map(x => ({ _id: x.partyId, name: parties.get(x.partyId)?.name ?? x.partyId, terms: `${parties.get(x.partyId)?.creditDays ?? ''} days`, ...Object.fromEntries(r.cols.map((c, i) => [c, x.byMonth[i]])), older: x.older, total: x.total, overdue: x.overdue, docs: x.docs }))
  return (
    <div>
      <PageHeader title="Monthly Ageing" subtitle={<><ScopeBadge /> <span className="muted">{tf("What is still open, split by the month each {kind} was raised, with the overdue part. Click a row for the {kind2}'s details and statement.", { kind: tx(kind === 'customer' ? 'invoice' : 'bill'), kind2: tx(kind) })}</span></>} />
      <ReportFilters testid="ma-bar" clear={{ to: [today()], go: () => { setAsOf(today()); setMonths(6) } }}><div className="toolbar slim">
        <div className="seg" role="tablist">{(['customer', 'supplier'] as const).map(o => <button key={o} role="tab" aria-selected={kind === o} className={kind === o ? 'on' : ''} onClick={() => setKind(o)} data-testid={`ma-${o}`}>{tx(o === 'customer' ? 'Receivables' : 'Payables')}</button>)}</div>
        <label className="tf"><span>{tx('As of')}</span><input type="date" value={asOf} onChange={e => setAsOf(e.target.value)} /></label>
        <DateSlicer from={asOf} onChange={setAsOf} /><FiltersBtn />
        <label className="tf"><span>{tx('Months')}</span><select value={months} onChange={e => setMonths(Number(e.target.value))} data-dflt="6" data-testid="ma-months">{[3, 6, 12].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
      </div></ReportFilters>
      <div className="kpis kpis-4">
        <Kpi label={kind === 'customer' ? 'Receivable' : 'Payable'} value={fmtAEDShort(r.totals.total)} sub={`${r.rows.length} ${kind}s with a balance`} icon={<Wallet size={18} />} />
        <Kpi label="Overdue" value={fmtAEDShort(r.totals.overdue)} sub={r.totals.total ? `${(r.totals.overdue / r.totals.total * 100).toFixed(0)}% of the balance` : ''} tone={r.totals.overdue ? 'amber' : 'green'} icon={<AlertTriangle size={18} />} />
        <Kpi label={`From ${label(r.cols[0])}`} value={fmtAEDShort(r.totals.byMonth[0])} sub="This month's documents" tone="blue" icon={<CalendarCheck size={18} />} />
        <Kpi label={`Older than ${label(r.cols[r.cols.length - 1])}`} value={fmtAEDShort(r.totals.older)} sub="Chase or provide for these" tone={r.totals.older ? 'red' : 'green'} icon={<AlertTriangle size={18} />} />
      </div>
      <div className="card table-card" data-testid="ma-table"><DataTable rows={rows} onRowClick={x => openDrawer({ kind: 'party', type: kind === 'customer' ? 'customers' : 'suppliers', id: x._id })} empty={<EmptyState title="Nothing open">{tf('Every {kind} is settled.', { kind: tx(kind === 'customer' ? 'invoice' : 'bill') })}</EmptyState>}
        cols={[{ key: 'name', label: kind === 'customer' ? 'Customer' : 'Supplier', sticky: true }, { key: 'terms', label: 'Terms' }, ...r.cols.map(c => ({ key: c, label: label(c), type: 'aed' as const, total: true })), { key: 'older', label: 'Older', type: 'aed', total: true }, { key: 'total', label: 'Total', type: 'aed', total: true }, { key: 'overdue', label: 'Of which overdue', type: 'aed', total: true }]} /></div>
    </div>
  )
}

/* =================== Amortization =================== */
export function AmortizationPage() {
  const { idx, act, user, busy, server, serverAct, prefs, branchesAllowed } = useApp()
  const d = idx.data
  const myBranches = d.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const prev = addMonths(monthKey(today()), -1)
  const [month, setMonth] = useState(prev)
  const [f, setF] = useState<{ name: string; expenseAccount: string; amount: string; start: string; months: string; cc: string; paidFrom: string; branchId: string } | null>(null)
  // Edit: the schedule the form was opened on (a save over someone else's change is refused by the server)
  const [ed, setEd] = useState<Amortization | null>(null)
  const close = () => { setF(null); setEd(null) }
  const held = (k: string) => !!ed?.locks?.includes(k)
  const list = d.amortizations ?? []
  const due = amortDue(d, month)
  // the server books a month only once it has ended
  const notEnded = server && month >= monthKey(today())
  const rows: Row[] = list.map(a => ({ _id: a.id, no: a.no, name: a.name, account: `${a.expenseAccount} ${d.accounts.find(x => x.code === a.expenseAccount)?.name ?? ''}`, branch: d.branches.find(b => b.id === a.branchId)?.name ?? '', cc: server ? d.lists?.values.find(v => v.list === 'cost_centre' && v.code === a.cc)?.name ?? a.cc ?? '' : d.branches.find(b => b.id === a.cc)?.name ?? 'Head office', period: `${a.start} to ${amortEnd(a)}`, amount: a.amount, monthly: round2(a.amount / a.months), done: a.posted.length, months: a.months, left: amortLeft(a), status: amortLeft(a) <= 0 ? 'Completed' : 'Active' })).reverse()
  const amzBlank = () => ({ name: '', expenseAccount: '6100', amount: '', start: monthKey(today()), months: '12', cc: '', paidFrom: '1110', branchId: prefs.branch !== 'all' ? prefs.branch : myBranches[0]?.id ?? '' })
  const amzOf = (a: Amortization) => ({ name: a.name, expenseAccount: a.expenseAccount, amount: String(a.amount), start: a.start, months: String(a.months), cc: a.cc ?? '', paidFrom: a.paidFrom ?? '', branchId: a.branchId ?? '' })
  const first = () => ed ? amzOf(ed) : amzBlank()
  const create = () => {
    if (!f) return
    if (ed) { void serverAct(() => amortizationEditOnServer(ed.id, ed.rev ?? '', { name: f.name, expenseAccount: f.expenseAccount, amount: Number(f.amount), start: f.start, months: Number(f.months), costCentre: f.cc || undefined, branchId: f.branchId }), r => tf('{name} saved.', { name: r.no })).then(r => { if (r) close() }); return }
    const ok = f.paidFrom ? 'Schedule created and the payment booked to Prepaid Expenses.' : 'Schedule created.'
    if (server) { void serverAct(() => amortizationOnServer({ name: f.name, expenseAccount: f.expenseAccount, amount: Number(f.amount), start: f.start, months: Number(f.months), costCentre: f.cc || undefined, branchId: f.branchId, paidFrom: f.paidFrom || undefined }), ok).then(r => { if (r) setF(null) }); return }
    if (act(dd => createAmortization(dd, { name: f.name, expenseAccount: f.expenseAccount, amount: Number(f.amount), start: f.start, months: Number(f.months), cc: f.cc || undefined, paidFrom: f.paidFrom || undefined }, user.id), ok)) setF(null)
  }
  const runMonth = () => server ? void serverAct(() => postAmortizationOnServer(month), `Amortization for ${month} posted.`) : act(dd => postAmortization(dd, month, user.id), `Amortization for ${month} posted.`)
  const expenses = d.accounts.filter(a => (a.type === 'Expense' && !a.system) || a.code === ed?.expenseAccount)
  const booked = held('booked') ? t('Already posted to the books, so it stays.') : undefined, monthly = held('months') ? t('A month is already posted, so it stays.') : undefined
  const ccName = f ? d.lists?.values.find(v => v.list === 'cost_centre' && v.code === f.cc)?.name ?? f.cc : ''
  return (
    <div>
      <PageHeader title="Spread Prepaid Costs (Amortization)" subtitle={<span className="muted">{tf('Costs paid in advance (rent, insurance, licences, annual software) sit in {account} Prepaid Expenses and are charged to the P&L month by month.', { account: PREPAID_ACC })}</span>}
        actions={<Btn perm={['finance', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => { setEd(null); setF(amzBlank()) }} data-testid="amz-new">New schedule</Btn>} />
      <div className="kpis kpis-4">
        <Kpi label="Prepaid balance" value={fmtAEDShort(list.reduce((s, a) => s + amortLeft(a), 0))} sub={`In ${PREPAID_ACC} Prepaid Expenses`} icon={<Wallet size={18} />} />
        <Kpi label="Charged so far" value={fmtAEDShort(list.reduce((s, a) => s + a.amount - amortLeft(a), 0))} sub={`${list.length} schedules`} tone="blue" icon={<TrendingUp size={18} />} />
        <Kpi label="Monthly charge" value={fmtAEDShort(list.filter(a => amortLeft(a) > 0).reduce((s, a) => s + a.amount / a.months, 0))} sub="Active schedules" tone="navy" icon={<CalendarCheck size={18} />} />
        <Kpi testid="amz-due" label={`Due for ${month}`} value={String(due.length)} sub={due.length ? fmtAEDShort(due.reduce((s, a) => s + amortFor(a, month), 0)) : 'Posted'} tone={due.length ? 'amber' : 'green'} icon={<AlertTriangle size={18} />} />
      </div>
      {f && <Section title={ed ? tf('Edit {name}', { name: ed.no }) : 'New amortization schedule'} className="card pad" del={server && ed ? { type: 'amortization', id: ed.id, onDeleted: close } : undefined}>
        <div className="form-grid" data-testid="amz-form">
          <Field label="What was paid in advance" wide><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder={tAttr('Warehouse rent Jan–Dec 2027')} data-testid="amz-name" /></Field>
          <Field label="Amount (AED, before VAT)" hint={booked}><input type="number" min={0} step={100} value={f.amount} disabled={!!booked} onChange={e => setF({ ...f, amount: e.target.value })} data-testid="amz-amount" /></Field>
          <Field label="Charge each month to"><MasterSelect kind="account" value={f.expenseAccount} onChange={v => setF({ ...f, expenseAccount: v })} testid="amz-account">{expenses.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</MasterSelect></Field>
          <Field label="First month" hint={monthly}><input type="month" value={f.start} disabled={!!monthly} onChange={e => setF({ ...f, start: e.target.value })} data-testid="amz-start" /></Field>
          <Field label="Months" hint={monthly}><input type="number" min={2} max={120} value={f.months} disabled={!!monthly} onChange={e => setF({ ...f, months: e.target.value })} data-testid="amz-months" /></Field>
          {server && <Field label="Branch" hint={booked}>{booked ? <input value={d.branches.find(b => b.id === f.branchId)?.name ?? ''} disabled data-testid="amz-branch" /> : <MasterSelect kind="branch" newOnServer value={f.branchId} onChange={v => setF({ ...f, branchId: v })} testid="amz-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect>}</Field>}
          <Field label="Cost centre" hint={booked}>{booked ? <input value={ccName} disabled data-testid="amz-cc" /> : server ? <ListSelect list="cost_centre" noun="cost centre" value={f.cc} onChange={cc => setF({ ...f, cc })} testid="amz-cc" /> : <MasterSelect kind="branch" newOnServer value={f.cc} onChange={v => setF({ ...f, cc: v })} testid="amz-cc"><option value="">{tx('Head office')}</option>{d.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect>}</Field>
          {!ed && <Field label="Paid from" hint="Blank if a purchase bill already booked it to Prepaid Expenses"><MasterSelect kind="bank" newOnServer value={f.paidFrom} onChange={v => setF({ ...f, paidFrom: v })} testid="amz-paid"><option value="">{tx('Already booked (from a bill)')}</option>{d.accounts.filter(a => a.bank).map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</MasterSelect></Field>}
        </div>
        {Number(f.amount) > 0 && Number(f.months) > 1 && <p className="small muted">{tf('{months} a month from {start} to {months2}: debit {expenseAccount}, credit {account}, on the last day of each month.', { months: fmtAED(Number(f.amount) / Number(f.months)), start: f.start, months2: addMonths(f.start, Number(f.months) - 1), expenseAccount: f.expenseAccount, account: PREPAID_ACC })}</p>}
        <div className="inline-form"><Btn variant="primary" onClick={create} data-testid="amz-save">{ed ? 'Save changes' : 'Create schedule'}</Btn><FormCtl dirty={JSON.stringify(f) !== JSON.stringify(first())} onReset={() => setF(first())} /><Btn variant="ghost" onClick={close}>Cancel</Btn></div>
      </Section>}
      <div className="toolbar slim">
        <Field label="Month"><input type="month" value={month} onChange={e => setMonth(e.target.value)} data-testid="amz-month" /></Field>
        <Btn perm={['finance', 'post']} disabled={busy || !due.length || notEnded} onClick={runMonth} data-testid="amz-run">{tf('Post amortization for {month}', { month })}</Btn>
        {notEnded && due.length > 0 && <span className="muted small" data-testid="amz-not-ended">{tf('{month} can be posted once the month has ended.', { month })}</span>}
        {due.length > 0 && <span className="muted small">{due.map(a => `${a.no} ${fmtAED(amortFor(a, month))}`).join(' · ')}</span>}
      </div>
      <div className="card table-card"><DataTable rows={rows} empty={<EmptyState title="No schedules">Add rent, insurance or a licence paid in advance.</EmptyState>}
        cols={[{ key: 'no', label: 'Schedule' }, { key: 'name', label: 'Description' }, { key: 'account', label: 'Charged to' }, ...(server ? [{ key: 'branch', label: 'Branch' }] : []), { key: 'cc', label: 'Cost centre' }, { key: 'period', label: 'Period' }, { key: 'amount', label: 'Amount', type: 'aed', total: true }, { key: 'monthly', label: 'Per month', type: 'aed' },
          { key: 'done', label: 'Months posted', render: r => `${r.done} of ${r.months}` }, { key: 'left', label: 'Still prepaid', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> },
          ...(list.some(a => a.canEdit) ? [{ key: 'edit', label: '', noSort: true, noCsv: true, render: (r: Row) => { const a = list.find(x => x.id === r._id); return a?.canEdit ? <button className="btn btn-sm btn-edit" onClick={e => { e.stopPropagation(); setEd(a); setF(amzOf(a)); showForm('amz-form') }} data-testid={`amz-edit-${a.no}`}><Pencil size={13} /> {t('Edit')}</button> : null } }] : [])]} /></div>
      <DemoScope>Each month's charge is an automatic journal (Finance › Journal Entries) dated the last day of the month, split by cost centre.</DemoScope>
    </div>
  )
}

/* =================== Cheque printing =================== */
export function ChequePrintingPage() {
  const { idx, openDrawer } = useApp()
  const d = idx.data
  const saved = (() => { try { return JSON.parse(ls.get('qanat.cheque') ?? '{}') as { layout?: string; nx?: number; ny?: number } } catch { return {} } })()
  const [layout, setLayout] = useState(saved.layout ?? CHEQUE_LAYOUTS[0].id)
  const [nx, setNx] = useState(saved.nx ?? 0), [ny, setNy] = useState(saved.ny ?? 0)
  const [guide, setGuide] = useState(false)
  const [f, setF] = useState({ payee: '', amount: '', date: today(), acPayee: true })
  const remember = (p: { layout?: string; nx?: number; ny?: number }) => { try { ls.set('qanat.cheque', JSON.stringify({ layout, nx, ny, ...p })) } catch { /* ignore */ } }
  const print = (payee: string, amount: number, date: string, ref?: string, acPayee = true) => printHtml(chequeHtml({ payee, amount, date, layout, acPayee, nudgeX: nx, nudgeY: ny, guide, ref }), 'cheque')
  const out = (d.pdcs ?? []).filter(c => c.direction === 'out' && c.status !== 'Cancelled').sort((a, b) => b.chequeDate.localeCompare(a.chequeDate))
  const rows: Row[] = out.map(c => ({ _id: c.id, no: c.no, cheque: c.chequeNo, payee: idx.suppliers.get(c.partyId)?.name, date: c.chequeDate, amount: c.amount, bank: d.accounts.find(a => a.code === c.bankAccount)?.name, status: c.status }))
  const amt = Number(f.amount) || 0
  return (
    <div>
      <PageHeader title="Cheque Printing" subtitle={<span className="muted">{tx("Print the date, payee, amount in words and figures straight onto the bank's cheque leaf, crossed \"A/C Payee Only\". Choose your bank's layout once; nudge it if your printer is a few millimetres off.")}</span>} />
      <div className="ms-two">
        <Section title="Printer and layout" className="card pad">
          <div className="form-grid">
            <Field label="Cheque book (bank layout)"><WrapSelect value={layout} onChange={e => { setLayout(e.target.value); remember({ layout: e.target.value }) }} data-testid="chq-layout">{CHEQUE_LAYOUTS.map(l => <option key={l.id} value={l.id}>{tf('{name} · {w}×{h} mm', { name: l.name, w: l.w, h: l.h })}</option>)}</WrapSelect></Field>
            <Field label="Move right (mm)"><input type="number" step={0.5} value={nx} onChange={e => { setNx(Number(e.target.value)); remember({ nx: Number(e.target.value) }) }} /></Field>
            <Field label="Move down (mm)"><input type="number" step={0.5} value={ny} onChange={e => { setNy(Number(e.target.value)); remember({ ny: Number(e.target.value) }) }} /></Field>
            <label className="check-row"><input type="checkbox" checked={guide} onChange={e => setGuide(e.target.checked)} data-testid="chq-guide" /> {tx('Test on plain paper (print the leaf outline)')}</label>
          </div>
        </Section>
        <Section title="Write a cheque" className="card pad">
          <div className="form-grid">
            <Field label="Pay to" wide><NameInput list="chq-payees" value={f.payee} onChange={e => setF({ ...f, payee: e.target.value })} placeholder={tAttr('Supplier or payee name')} data-testid="chq-payee" /><datalist id="chq-payees">{d.suppliers.map(s => <option key={s.id} value={s.name} />)}</datalist></Field>
            <Field label="Amount (AED)"><input type="number" min={0} step={0.01} value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} data-testid="chq-amount" /></Field>
            <Field label="Cheque date"><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
            <label className="check-row"><input type="checkbox" checked={f.acPayee} onChange={e => setF({ ...f, acPayee: e.target.checked })} /> {tx("Cross \"A/C Payee Only\"")}</label>
          </div>
          {amt > 0 && <p className="chq-words" data-testid="chq-words">{amountInWords(amt)}</p>}
          <Btn variant="primary" icon={<Printer size={16} />} disabled={!f.payee.trim() || !(amt > 0)} onClick={() => print(f.payee.trim(), amt, f.date, undefined, f.acPayee)} data-testid="chq-print">Print cheque</Btn>
        </Section>
      </div>
      <Section title="Cheques issued to suppliers">
        <div className="card table-card"><DataTable rows={rows} onRowClick={r => openDrawer({ kind: 'pdc', id: r._id })} empty={<EmptyState title="No cheques issued">Issue a post-dated cheque from Finance › Post-Dated Cheques, then print it here.</EmptyState>}
          rowActions={[{ label: 'Print cheque', icon: <Printer size={15} />, onClick: r => print(String(r.payee), Number(r.amount), String(r.date), String(r.cheque)) }]}
          cols={[{ key: 'no', label: 'PDC' }, { key: 'cheque', label: 'Cheque no.' }, { key: 'payee', label: 'Payee' }, { key: 'date', label: 'Cheque date', type: 'date' }, { key: 'amount', label: 'Amount', type: 'aed', total: true }, { key: 'bank', label: 'Bank account' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> }]} /></div>
      </Section>
      <DemoScope>Layouts are typical positions for UAE cheque books; check one leaf on plain paper first and nudge if needed. Amounts in words follow the UAE style: "UAE Dirhams … and Fils … Only".</DemoScope>
    </div>
  )
}

/* =================== Controls =================== */
/** Client, 26 Dec: after how many days past due a customer who has not paid is frozen by itself. Saved with its own button, on the server too. */
function FreezeRow({ ro, set }: { ro: boolean; set: (n: number) => boolean | void }) {
  const { server, serverAct, busy } = useApp()
  const kept = useCompanyFreezeDays()
  const [typed, setTyped] = useState<string>(), [saved, setSaved] = useState<number>()
  const now = saved ?? kept, v = typed ?? String(now ?? ''), n = Number(v)
  const ok = /^\d+$/.test(v.trim()) && n <= 3650
  const save = () => {
    const said = n > 0 ? tf('Saved. A customer with an invoice {n} days past its due date is now frozen by itself.', { n }) : tx('Saved. Customers are no longer frozen by themselves.')
    if (server) return void serverAct(() => setFreezeAfterOnServer(n), said).then(r => { if (r) { setSaved(r.freezeAfterDays); setTyped(undefined) } })
    set(n); setSaved(n); setTyped(undefined)
  }
  return <div className="ctl-row" data-testid="ctl-freezeAfter"><div><b>{tx("Freeze customers who don't pay")}</b><p className="small muted">{tx('Days an invoice may stay unpaid after its due date. From that day the customer is frozen: no new sales order, delivery note or invoice until they pay, or until an administrator or Finance unlocks them. The credit period stays as it is. 0 = off. A customer can have a number of their own on their form.')}</p></div>
    <div className="freeze-set"><input type="number" aria-label={tx('Days past due before a customer is frozen')} min={0} max={3650} value={v} disabled={ro || now === undefined} onChange={e => setTyped(e.target.value)} data-testid="ctl-freeze-days" style={{ width: 90 }} />
      <span className="small muted">{tx(now === 0 && typed === undefined ? 'days (off)' : 'days')}</span>
      {!ro && typed !== undefined && n !== now && <Btn variant="primary" size="sm" disabled={!ok || busy} onClick={save} data-testid="ctl-freeze-save">{tx('Save')}</Btn>}</div></div>
}
/** A number of the controls: typed first, then saved with its own button, as the freeze days are. */
function NumberRow({ label, hint, unit, value, max, step, whole, ro, onSave, testid }: { label: string; hint: string; unit: string; value: number; max: number; step?: number; whole?: boolean; ro: boolean; onSave: (n: number) => Promise<boolean>; testid: string }) {
  const { busy } = useApp()
  const [typed, setTyped] = useState<string>()
  const v = typed ?? String(value), n = Number(v), ok = v.trim() !== '' && n >= 0 && n <= max && (!whole || Number.isInteger(n))
  return <div className="ctl-row" data-testid={`${testid}-row`}><div><b>{tx(label)}</b><p className="small muted">{tx(hint)}</p>{!ok && <p className="small bad-text" role="alert">{tf(whole ? 'Enter a whole number from 0 to {max}.' : 'Enter a number from 0 to {max}.', { max })}</p>}</div>
    <div className="freeze-set"><input type="number" aria-label={tx(label)} aria-invalid={!ok} min={0} max={max} step={step} value={v} disabled={ro} onChange={e => setTyped(e.target.value)} data-testid={testid} style={{ width: 90 }} />
      <span className="small muted">{tx(unit)}</span>
      {!ro && typed !== undefined && n !== value && <Btn variant="primary" size="sm" disabled={!ok || busy} onClick={() => void onSave(n).then(r => { if (r) setTyped(undefined) })} data-testid={`${testid}-save`}>{tx('Save')}</Btn>}</div></div>
}
export function ControlsPage() {
  const { data, act, user, can, server, serverAct, busy, navigate } = useApp()
  const c = controlsOf(data)
  // the freeze days save themselves (FreezeRow); the rest is saved here, on the server for the whole company
  const set = async (p: Partial<TradeControls>): Promise<boolean> => { const said = tx('Control saved. It applies to new documents from now on.')
    return server ? !!await serverAct(() => controlsOnServer(p), said) : !!act(d => setControls(d, p, user.id), said) }
  const elsewhere = (k: 'creditLimit' | 'negativeStock') => server && c.own?.[k]?.length ? <p className="small muted" data-testid={`ctl-${k}-own`}>{tf('{names} has its own rule in Process Setup, which applies there.', { names: c.own[k]!.join(', ') })} {can('settings', 'view') && <button type="button" className="link small" onClick={() => navigate({ module: 'settings', page: 'process' })}>{tx('Open Process Setup')}</button>}</p> : null
  const ro = !can('settings', 'create')
  const opt = <K extends keyof TradeControls>({ k, label, hint, options, more }: { k: K; label: string; hint: string; options: [TradeControls[K], string][]; more?: React.ReactNode }) => (
    <div className="ctl-row" data-testid={`ctl-${String(k)}`}><div><b>{tx(label)}</b><p className="small muted">{tx(hint)}</p>{more}</div>
      <div className="seg" role="group" aria-label={label}>{options.map(([v, l]) => <button key={String(v)} className={c[k] === v ? 'on' : ''} aria-pressed={c[k] === v} disabled={ro || (server && busy)} onClick={() => { if (c[k] !== v) void set({ [k]: v } as Partial<TradeControls>) }} data-testid={`ctl-${String(k)}-${String(v)}`}>{tx(l)}</button>)}</div></div>)
  return (
    <div>
      <PageHeader title="Sales & Stock Controls" subtitle={<span className="muted">{tx('Company-wide rules checked on every sales order, delivery and stock entry. Changes apply to new documents; documents already posted keep what they were posted with.')}</span>} />
      <div className="card pad ctl-list">
        {opt({ k: "bottomPrice", label: "Bottom price", hint: "Each item can have a bottom price in the item master. Selling below it (after discounts) is refused, flagged, or not checked.", options: [['block', 'Refuse'], ['warn', 'Warn only'], ['off', 'Off']] })}
        {opt({ k: "negativeStock", label: "Negative stock", hint: server ? "Deliveries for more than is on hand are refused, or allowed so stock goes below zero until the receipt is posted. When allowed, the Owner may do it, and the roles given the right in Users & Roles. Material issues and damage entries are always refused." : "Deliveries, material issues and damage entries for more than is on hand are refused, or allowed so stock goes below zero until the receipt is posted.", options: [['block', 'Refuse'], ['allow', 'Allow']], more: elsewhere('negativeStock') })}
        {opt({ k: "creditLimit", label: "Credit limit", hint: "An order that takes the customer over their credit limit (owed + on order + this order + cheques not cleared) is held for Finance to release, refused, or allowed with a warning.", options: [['hold', 'Hold for approval'], ['block', 'Refuse'], ['warn', 'Warn only'], ...(server ? [['off', 'Off'] as [TradeControls['creditLimit'], string]] : [])], more: <>{server && c.creditApproval && <p className="small muted" data-testid="ctl-creditLimit-flow">{tx('Held orders go through the approval flow set in Process Setup.')}</p>}{elsewhere('creditLimit')}</> })}
        {opt({ k: "creditDays", label: "Credit days", hint: "An order for a customer who has an invoice unpaid beyond their credit days (plus grace days) is held, refused, warned, or not checked.", options: [['hold', 'Hold for approval'], ['block', 'Refuse'], ['warn', 'Warn only'], ['off', 'Off']] })}
        {opt({ k: "customerRisk", label: "Customer rating", hint: "Each customer is rated A to D from their own history: paying on time, what is overdue, margin, returns and how often they buy. Selling to a customer rated C or D warns the salesman; Refuse also stops a sale on credit to a D customer unless Finance gives a reason.", options: [['block', 'Refuse D'], ['warn', 'Warn only'], ['off', 'Off']] })}
        <FreezeRow ro={ro} set={n => void set({ freezeAfter: n })} />
        <NumberRow label="Grace days" hint="Days after the due date before the credit days control applies." unit="days" value={c.graceDays} max={120} whole ro={ro} onSave={n => set({ graceDays: n })} testid="ctl-grace" />
        <NumberRow label="Highest line discount" hint="The most a salesperson can give on one sales order line, in %. A discount on the whole order is checked against the bottom price." unit="%" value={c.maxLineDiscount} max={100} step={0.5} ro={ro} onSave={n => set({ maxLineDiscount: n })} testid="ctl-maxdisc" />
      </div>
      <DemoScope>User access (who can see, create, post and export in each module, and which branches) is set per role in Settings › Users & Roles; approval limits for discounts, margin and purchase orders are under Settings › Company Profile.</DemoScope>
    </div>
  )
}
