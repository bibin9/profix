// BRD 20 Dec, BR-111: the Sales Register and the Purchase Register. One page per module listing every document type
// together, with a tab for each type and "All". The existing registers keep working as they were and now live here as
// tabs: the purchase register with discounts and returns (BR-45) is the Purchase bills tab, the goods receipt register
// (BR-46) the Goods receipts tab. Their old menu entries open this page at that tab (lib/oneHome.ts).
// Server books only: every figure is read from the server, in base currency, for the branches and documents the role has.
import { takeTab } from '../lib/oneHome'
import { NO } from '../lib/noName'
import { costRestricted } from '../lib/costAccess'
import { emptyAgg, marginOf, profitLines, total as totalProfit, type Agg, type ProfitLine } from '../reports/mis/profit'
import { FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { DateSlicer } from '../components/DateSlicer'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Printer, Receipt, Scale, TrendingUp, Wallet } from 'lucide-react'
import { useApp } from '../lib/store'
import { replaceScreen } from '../lib/backTrail'
import { ls } from '../lib/tenants'
import { t, tAttr, tCount, tf, tStatus } from '../lib/i18n'
import { statusCase } from '../lib/itemChecks'
import { statusReader, type StatusDoc } from '../lib/shownStatus'
import { useOnReportBar, usePageExport } from '../lib/exportActions'
import { docRegisterOnServer, type SDocRegister, type SDocRegRow, type SRegLink } from '../lib/server'
import { aed, dmy } from '../lib/printDoc'
import { useSaveReport } from '../reports/explorer/ReportPreview'
import { panelHref } from '../lib/panelLink'
import { DataTable, type Col, type Row } from '../components/DataTable'
import { MoreCell } from '../components/MoreCell'
import { Btn, PageHeader, EmptyState, StatusBadge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { ItemOptions } from '../components/LazyOptions'
import { WrapSelect } from '../components/MasterSelect'
import { SelectBar, useSelection, exportSelectedCsv } from '../components/Selection'
import { FinancialStatementsCtx, type FsDates } from '../components/statementTabs'
import { addDays, csvEscape, cx, downloadText, fmtAED, fmtDate, round2, today } from '../lib/util'
import { ServerPurchaseRegisterPage, ServerGrnRegisterPage } from './ServerProcReports'

export type RegisterSide = 'sales' | 'purchase'
/** The tab an old address hands over (lib/oneHome.ts): read once, then forgotten, so the menu always opens the usual view. */
const OPEN_KEY: Record<RegisterSide, string> = { sales: 'qanat.salesRegOpen', purchase: 'qanat.purchaseRegOpen' }
/** 30 Dec, the user's ask: a register opens on what was sold or bought, its invoices (bills) and returns only. All, the small
 *  button below, lists every document type, each with its own button beside it as before. */
const MAIN = 'main'
const MAIN_TYPES: Record<RegisterSide, string[]> = { sales: ['sales_invoice', 'credit_note'], purchase: ['purchase_bill', 'purchase_return'] }
const MAIN_LABEL: Record<RegisterSide, string> = { sales: 'Sales invoices and returns', purchase: 'Purchase bills and returns' }
const TITLE: Record<RegisterSide, [string, string]> = { sales: ['Sales Register', 'سجل المبيعات'], purchase: ['Purchase Register', 'سجل المشتريات'] }
const PAGE: Record<RegisterSide, [string, string]> = { sales: ['sales', 'register'], purchase: ['procurement', 'register'] }
/** Documents of money, which have no item lines: by line, each stands as one row with its amount. */
const NO_LINES = ['customer_receipt', 'customer_deposit', 'supplier_payment', 'supplier_advance']
/** The purchase tabs that are the existing detailed registers (BR-45, BR-46), shown as they were. */
const OWN_TAB: Record<string, () => React.JSX.Element> = { purchase_bill: () => <ServerPurchaseRegisterPage />, goods_receipt: () => <ServerGrnRegisterPage /> }

/** 31 Dec, the user's ask: what each invoice and return earned, on the register itself. The figures are the profit reports' own
 *  (reports/mis/profit.ts), so the register and Profitability always agree. A return takes back its profit. */
const PROFIT_TYPES = ['sales_invoice', 'credit_note']
const waits = (a: Agg) => a.lines > 0 && a.uncostedLines === a.lines
const profitCells = (a?: Agg) => !a ? { cost: null, gp: null, margin: null } : { _agg: a, ...(waits(a) ? { cost: null, gp: null, margin: null, _waits: true } : { cost: a.cost, gp: a.gp, margin: marginOf(a) }) }
const sumAgg = (rows: Row[]) => { const s = emptyAgg(); for (const x of rows) { const a = x._agg as Agg | undefined; if (a) { s.cost += a.cost; s.gp += a.gp; s.costedNet += a.costedNet; s.uncostedLines += a.uncostedLines } } return s }
const pctText = (m: number | null) => m === null ? '' : `${(m * 100).toFixed(1)}%`

const n = (s: string | number | null | undefined) => Number(s ?? 0)
const qs = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v)) as Record<string, string>

/** What each document type is called in a row, and which record panel opens it. */
const TYPE_NAME: Record<string, string> = {
  enquiry: 'Enquiry', quotation: 'Quotation', sales_order: 'Sales order', delivery_note: 'Delivery note', sales_invoice: 'Sales invoice', credit_note: 'Credit note', customer_receipt: 'Customer receipt', customer_deposit: 'Customer advance',
  material_request: 'Material request', rfq: 'RFQ', purchase_order: 'Purchase order', goods_receipt: 'Goods receipt', purchase_bill: 'Purchase bill', purchase_return: 'Debit note', landed_voucher: 'Landed cost', supplier_payment: 'Supplier payment', supplier_advance: 'Supplier advance',
}
/** A delivery note has no panel of its own: it opens its sales order, where the deliveries are listed. */
const panelOf = (type: string, id: string, row?: { source: SRegLink[] }): { kind: string; id: string; side?: string } | null => {
  switch (type) {
    case 'enquiry': return { kind: 'enquiry', id }
    case 'quotation': return { kind: 'quote', id }
    case 'sales_order': return { kind: 'so', id }
    case 'delivery_note': { const so = row?.source.find(s => s.type === 'sales_order'); return so ? { kind: 'so', id: so.id } : null }
    case 'sales_invoice': return { kind: 'invoice', id }
    case 'credit_note': return { kind: 'srn', id }
    case 'customer_receipt': case 'supplier_payment': return { kind: 'payment', id }
    case 'customer_deposit': return { kind: 'deposit', side: 'customer', id }
    case 'supplier_advance': return { kind: 'deposit', side: 'supplier', id }
    case 'material_request': return { kind: 'mr', id }
    case 'rfq': return { kind: 'rfq', id }
    case 'purchase_order': return { kind: 'po', id }
    case 'goods_receipt': return { kind: 'grn', id }
    case 'purchase_bill': return { kind: 'bill', id }
    case 'purchase_return': return { kind: 'prn', id }
    case 'landed_voucher': return { kind: 'lcv', id }
  }
  return null
}

/** Status keys as the documents keep them, in words. A key added later (BR-104 and BR-107) shows in words of its own. */
const STATUS_WORDS: Record<string, string> = {
  draft: 'Draft', ready: 'Ready to send', submitted: 'Submitted', sent: 'Sent', accepted: 'Accepted', lost: 'Lost', confirmed: 'Confirmed', partly_invoiced: 'Partly invoiced',
  invoiced: 'Invoiced', closed: 'Closed', cancelled: 'Cancelled', delivered: 'Delivered', unpaid: 'Unpaid', partly_paid: 'Partly paid', paid: 'Paid', credit_note: 'Credit note',
  received: 'Received', open: 'Open', partly_received: 'Partly received', debit_note: 'Debit note', posted: 'Posted',
}
const statusWords = (s: string) => STATUS_WORDS[s] ?? (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : '')
/** Which screen's status each type reads (lib/shownStatus.ts). */
const STATUS_OF: Record<string, StatusDoc> = { enquiry: 'enquiry', quotation: 'quote', sales_order: 'so', sales_invoice: 'invoice', material_request: 'mr', rfq: 'rfq', purchase_order: 'po', goods_receipt: 'grn', purchase_bill: 'bill' }
/** A status as its badge words it, for the filter, the print and the export. */
const said = (s: string) => { const x = tStatus(s); return x === s ? statusCase(s) : x }

function tabFromHash(side: RegisterSide): string | undefined {
  const parts = location.hash.replace(/^#\/?/, '').split('/')
  return parts[0] === PAGE[side][0] && parts[1] === PAGE[side][1] ? parts[2] || undefined : undefined
}

/** The register page of one module: the tab strip, then the tab's own view. */
export function DocRegisterPage({ side }: { side: RegisterSide }) {
  const { idx } = useApp()
  const [from, setFrom] = useState(addDays(today(), -30)), [to, setTo] = useState(today())
  // which types the role has: read once for the tabs (a cheap call on today's date), then kept from each load
  const [types, setTypes] = useState<SDocRegister['types'] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let on = true
    docRegisterOnServer(side, { from: today(), to: today() }).then(r => { if (on) setTypes(r.types) }, (e: Error) => { if (on) setErr(e.message || 'The register could not be read.') })
    return () => { on = false }
  }, [side, idx.data])
  const KEY = OPEN_KEY[side], home = `#/${PAGE[side].join('/')}`
  const [tab, setTab] = useState<string>(() => tabFromHash(side) ?? (() => { try { return ls.get(KEY) || MAIN } catch { return MAIN } })())
  // the invoices and returns this role may open; a role with neither (the storekeeper) has All alone
  const mine = MAIN_TYPES[side].filter(id => types?.some(x => x.id === id))
  const ok = (id: string) => id === 'all' || !types || (id === MAIN ? mine.length > 0 : types.some(x => x.id === id))
  const shown = ok(tab) ? tab : 'all'
  // 2 Jan: an old address (#/procurement/grn-register) opened while this page is open already shows its tab
  useEffect(() => { const h = takeTab(KEY); if (h && h !== tab) { try { ls.remove(KEY) } catch { /* ignore */ } setTab(h); replaceScreen(`${home}/${h}`) } })
  // the handed over tab goes into the address, where Back and Refresh find it
  useEffect(() => { try { if (ls.get(KEY)) { ls.remove(KEY); if (!tabFromHash(side)) replaceScreen(`${home}/${tab}`) } } catch { /* ignore */ } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => { const h = tabFromHash(side) ?? (location.hash === home ? MAIN : undefined); if (h && h !== tab) setTab(h) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  })
  const choose = (id: string) => { setTab(id); replaceScreen(`${home}/${id}`) }
  const rowRef = useRef<HTMLDivElement>(null)
  useEffect(() => { rowRef.current?.querySelector<HTMLElement>('button.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center' }) }, [shown, types])
  const pill = (id: string, label: string) => <button key={id} role="tab" aria-selected={shown === id} className={shown === id ? 'on' : ''} onClick={() => choose(id)} data-testid={`reg-tab-${id}`}>{t(label)}</button>
  const strip = (
    <div className="reg-views" role="tablist" aria-label={t(TITLE[side][0])} data-testid={`${side}-reg-tabs`}>
      {(!types || mine.length > 0) && <div className="fs-tabs">{pill(MAIN, mine.length === 1 ? types!.find(x => x.id === mine[0])!.label : MAIN_LABEL[side])}</div>}
      <div ref={rowRef} className="fs-tabs">{pill('all', 'All')}{shown !== MAIN && types?.map(x => pill(x.id, x.label))}</div>
    </div>
  )
  const [dates, setDatesState] = useState<FsDates>({})
  const own = side === 'purchase' ? OWN_TAB[shown] : undefined
  return (
    <FinancialStatementsCtx.Provider value={{ tabs: strip, dates, setDates: p => setDatesState(d => ({ ...d, ...p })) }}>
      <div className="fs-page" data-testid={`${side}-register`} data-tab={shown}>
        {err && !types ? <><PageHeader title={TITLE[side][0]} /><p className="field-error" data-testid="reg-error">{err}</p></>
          : own ? own() : !types && tab !== 'all' ? <PageHeader title={TITLE[side][0]} />
          // the tab last used on this device waits for the role's own tabs: it may be one this person cannot open
          : <RegisterView key={side} side={side} type={shown === 'all' ? '' : shown} mine={mine} from={from} to={to} setFrom={setFrom} setTo={setTo} />}
      </div>
    </FinancialStatementsCtx.Provider>
  )
}

function RegisterView({ side, type, mine, from, to, setFrom, setTo }: { side: RegisterSide; type: string; /** the types of the opening view */ mine: string[]; from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  const onBar = useOnReportBar()
  const { idx, user, openDrawer } = useApp()
  const [party, setParty] = useState(''), [branch, setBranch] = useState(''), [wh, setWh] = useState(''), [person, setPerson] = useState(''), [cc, setCc] = useState('')
  // statuses differ by type (a quotation's are not an invoice's): each tab keeps its own status choice
  const [statusBy, setStatusBy] = useState<Record<string, string>>({})
  const status = statusBy[type] ?? '', setStatus = (v: string) => setStatusBy(m => ({ ...m, [type]: v }))
  const [sku, setSku] = useState(''), [min, setMin] = useState(''), [max, setMax] = useState(''), [text, setText] = useState(''), [byLine, setDetail] = useState(true)
  // a tab of receipts or payments has nothing to show by line: it lists its documents, and has no choice
  const lineless = NO_LINES.includes(type), detail = byLine && !lineless
  const main = type === MAIN, asked = main ? mine.join(',') : type, many = !type || (main && mine.length > 1)
  const [r, setR] = useState<SDocRegister | null>(null)
  const [err, setErr] = useState('')
  const sel = useSelection()
  const clear = () => { setFrom(addDays(today(), -30)); setTo(today()); for (const set of [setParty, setBranch, setWh, setPerson, setCc, setStatus, setSku, setMin, setMax, setText]) set(''); setDetail(true) }
  // a typed search waits for the typing to stop
  const [q, setQ] = useState('')
  useEffect(() => { const h = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(h) }, [text])
  useEffect(() => {
    let on = true
    docRegisterOnServer(side, qs({ from, to, type: asked, partyId: party, branchId: branch, wh, person, cc, sku, min, max, q, detail: detail ? '1' : '' }))
      .then(x => { if (on) { setR(x); setErr('') } }, (e: Error) => { if (on) { setR(null); setErr(e.message || 'The register could not be read.') } })
    return () => { on = false }
  }, [side, asked, from, to, party, branch, wh, person, cc, sku, min, max, q, detail, idx.data])
  // UAT 28 Dec: every type's status reads as on its own list and panel (an order Pending delivery there read Confirmed here), so
  // the filter lists and picks those words too; one not among the records loaded keeps the server's word
  const read = useMemo(() => statusReader(idx.data), [idx.data])
  const statusOf = (x: SDocRegRow) => read(STATUS_OF[x.type] ?? '', x.id) ?? statusWords(x.status)
  const statuses = [...new Set([...(r?.rows ?? []).map(statusOf).filter(Boolean), ...(status ? [status] : [])])]
  const docs = (r?.rows ?? []).filter(x => !status || statusOf(x) === status)
  const kept = status ? new Set(docs.map(x => `${x.type}:${x.id}`)) : null
  const prices = r?.prices ?? false
  const parties = side === 'sales' ? idx.data.customers : idx.data.suppliers
  const branches = idx.data.branches.filter(b => !user.branches || user.branches === 'all' || (user.branches as string[]).includes(b.id))
  const whs = idx.data.warehouses.filter(w => branches.some(b => b.id === w.branchId))
  const linkList = (ls: SRegLink[]) => ls.map(l => `${t(TYPE_NAME[l.type] ?? l.type)} ${l.docNo}`)
  const linkText = (ls: SRegLink[]) => linkList(ls).join(', ')
  const open = (x: { type: string; id: string; source: SRegLink[] }) => { const s = panelOf(x.type, x.id, x); if (s) openDrawer(s as Parameters<typeof openDrawer>[0]) }
  // what each invoice and return earned: only for a role that may see cost, and only where every document listed is one of these
  const profit = side === 'sales' && prices && !costRestricted(idx.data) && (main || PROFIT_TYPES.includes(type))
  const earned = useMemo(() => {
    const m = new Map<string, ProfitLine[]>()
    if (profit) for (const l of profitLines(idx)) { const k = l.kind === 'return' ? `credit_note:${l.id.slice(0, l.id.lastIndexOf('#'))}` : `sales_invoice:${l.invoiceId}`; const a = m.get(k); if (a) a.push(l); else m.set(k, [l]) }
    return m
  }, [profit, idx])
  const profitOfDoc = (k: string) => { const ls = earned.get(k); return profitCells(ls && totalProfit(ls)) }
  const rows: Row[] = docs.map(x => ({ ...(profit ? profitOfDoc(`${x.type}:${x.id}`) : {}), _id: `${x.type}:${x.id}`, _type: x.type, _doc: x, type: t(TYPE_NAME[x.type] ?? x.type), no: x.docNo, date: x.date, party: x.partyName, branch: x.branchName, wh: x.whName,
    person: x.personName, cc: x.costCentre ?? '', ref: x.ref, status: statusOf(x), cur: x.currency ?? '', net: x.net === null ? null : n(x.net), vat: x.vat === null ? null : n(x.vat), total: x.total === null ? null : n(x.total),
    settled: x.settled === null ? null : n(x.settled), balance: x.balance === null ? null : n(x.balance), source: linkText(x.source), next: linkText(x.next) }))
  // a line of the register is the profit line of the same item, quantity and amount on that document
  const used = new Set<string>()
  const profitOfLine = (l: SDocRegister['lines'][number]) => {
    const free = (earned.get(`${l.type}:${l.id}`) ?? []).filter(x => !used.has(x.id) && x.sku === (l.sku || ''))
    const hit = free.find(x => Math.abs(x.qty - n(l.qty)) < 0.0001 && Math.abs(x.net - n(l.net)) < 0.01) ?? free[0]
    if (hit) used.add(hit.id)
    return profitCells(hit && totalProfit([hit]))
  }
  const itemLines: Row[] = (r?.lines ?? []).filter(l => !kept || kept.has(`${l.type}:${l.id}`)).map((l, i) => ({ ...(profit ? profitOfLine(l) : {}), _id: `${l.type}:${l.id}:${l.lineNo}:${i}`, _type: l.type, _docId: l.id, type: t(TYPE_NAME[l.type] ?? l.type), no: l.docNo, date: l.date, party: l.partyName, branch: l.branchName, cc: l.costCentre ?? '',
    sku: l.sku, item: l.item, qty: l.qty === null ? null : n(l.qty), uom: l.uom, rate: l.rate === null ? null : n(l.rate), discount: l.discount === null ? null : n(l.discount), net: l.net === null ? null : n(l.net) }))
  // on All, a receipt or payment stands by line too, as one row in its place, so that the first view leaves no document out
  const lines: Row[] = detail && docs.some(x => NO_LINES.includes(x.type)) ? (() => {
    const of = new Map<string, Row[]>(); for (const l of itemLines) { const k = `${l._type}:${l._docId}`, a = of.get(k); if (a) a.push(l); else of.set(k, [l]) }
    return docs.flatMap((x): Row[] => NO_LINES.includes(x.type) ? [{ _id: `${x.type}:${x.id}`, _type: x.type, _docId: x.id, type: t(TYPE_NAME[x.type] ?? x.type), no: x.docNo, date: x.date, party: x.partyName, branch: x.branchName, cc: x.costCentre ?? '', sku: '', item: x.ref ?? '', qty: null, uom: '', rate: null, discount: null,
      net: x.net !== null ? n(x.net) : x.total === null ? null : n(x.total) }] : of.get(`${x.type}:${x.id}`) ?? [])
  })() : itemLines
  const href = (x: SDocRegRow) => { const s = panelOf(x.type, x.id, x); return s && typeof location !== 'undefined' ? panelHref(s as never, { href: location.href, hash: location.hash }) : null }
  const money = (c: Col): Col => ({ ...c, type: 'aed', total: !!type })
  const profitCols: Col[] = profit ? [
    { key: 'cost', label: 'Cost', type: 'aed', total: true, title: tAttr('Cost of the goods that went out') },
    { key: 'gp', label: 'Gross profit', type: 'aed', total: true, cls: 'reg-gp', render: x => x._waits ? <span className="muted">{t('Not costed yet')}</span> : x.gp === null ? <span className="muted">—</span> : <span className={n(x.gp as number) < -0.004 ? 'neg' : undefined}>{fmtAED(n(x.gp as number))}</span>, value: x => (x.gp ?? '') as number },
    { key: 'margin', label: 'Margin %', type: 'pct', total: true, totalFn: rs => marginOf(sumAgg(rs)) ?? ('' as unknown as number) },
  ] : []
  const cols: Col[] = [
    { key: 'no', label: 'Number', sticky: true, card: 'title', render: x => { const d = x._doc as SDocRegRow; const h = href(d)
      return h ? <a className="link" href={h} onClick={e => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); e.stopPropagation(); open(d) } }} data-testid="reg-doc-link">{d.docNo}</a> : d.docNo }, value: x => String(x.no) },
    ...(many ? [{ key: 'type', label: 'Type' } as Col] : []),
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'party', label: side === 'sales' ? 'Customer' : 'Supplier', noProfile: true, card: 'party', cls: 'reg-name' },
    { key: 'branch', label: 'Branch' }, { key: 'wh', label: 'Warehouse', defaultHidden: true, cls: 'reg-name' },
    { key: 'person', label: side === 'sales' ? 'Salesperson' : 'Buyer' },
    { key: 'cc', label: 'Cost centre' },
    { key: 'ref', label: 'Reference' },
    { key: 'status', label: 'Status', card: 'status', render: x => x.status ? <StatusBadge status={String(x.status)} /> : <span className="muted">—</span>, value: x => said(String(x.status ?? '')) },
    ...(prices ? [{ key: 'cur', label: 'Currency', defaultHidden: true } as Col, money({ key: 'net', label: 'Net (before VAT)' }), ...profitCols, money({ key: 'vat', label: 'VAT' }), { ...money({ key: 'total', label: 'Total incl. VAT' }), card: 'amount' } as Col,
      money({ key: 'settled', label: side === 'sales' ? 'Received or settled' : 'Paid or settled' }), money({ key: 'balance', label: 'Balance' })] : []),
    { key: 'source', label: 'From', render: x => <MoreCell list={linkList((x._doc as SDocRegRow).source)} short={(x._doc as SDocRegRow).source[0]?.docNo} testid={`reg-from-${x.no}`} /> },
    { key: 'next', label: 'Next documents', render: x => <MoreCell list={linkList((x._doc as SDocRegRow).next)} short={(x._doc as SDocRegRow).next[0]?.docNo} testid={`reg-next-${x.no}`} /> },
  ]
  const lineCols: Col[] = [
    { key: 'no', label: 'Number', sticky: true }, ...(many ? [{ key: 'type', label: 'Type' } as Col] : []), { key: 'date', label: 'Date', type: 'date' },
    { key: 'party', label: side === 'sales' ? 'Customer' : 'Supplier', noProfile: true, cls: 'reg-name' }, { key: 'sku', label: 'Item code', noProfile: true }, { key: 'item', label: 'Item', wrap: true, cls: 'reg-line-text' },
    { key: 'qty', label: 'Quantity', type: 'qty' }, { key: 'uom', label: 'Unit' }, { key: 'cc', label: 'Cost centre', wrap: true, cls: 'reg-line-text' },
    ...(prices ? [{ key: 'rate', label: 'Rate', type: 'rate' } as Col, { key: 'discount', label: 'Discount', type: 'aed', total: true } as Col, { key: 'net', label: 'Net', type: 'aed', total: !!type } as Col, ...profitCols] : []),
  ]
  const title = TITLE[side]
  const typeLabel = main && many ? MAIN_LABEL[side] : type ? r?.types.find(x => x.id === (main ? asked : type))?.label ?? '' : 'All documents'
  const sub = `${fmtDate(from)} to ${fmtDate(to)} · ${t(typeLabel)}${party ? ` · ${parties.find(p => p.id === party)?.name ?? ''}` : ''}${branch ? ` · ${idx.branches.get(branch)?.name ?? ''}` : ''}${prices ? ' · amounts in base currency, returns negative' : ''}`
  // the ticked documents on the same page as the whole register (its columns, layout and totals by type)
  const paper = useSaveReport()
  const printRows = (list: Row[]) => {
    const use = cols.filter(c => c.label && !c.defaultHidden), isMoney = (c: Col) => c.type === 'aed'
    const cell = (c: Col, x: Row) => { if (c.key === 'gp' && x._waits) return t('Not costed yet'); if (c.key === 'margin') return pctText(x.margin as number | null ?? null); const v = c.value ? c.value(x) : x[c.key]; return v === null || v === undefined || v === '' ? '' : isMoney(c) ? aed(n(v as number)) : c.type === 'date' ? dmy(String(v)) : String(v) }
    const short = (x: Row) => { const d = x._doc as SDocRegRow, s: Record<number, string> = {}
      use.forEach((c, i) => { const l = c.key === 'source' ? d.source : c.key === 'next' ? d.next : []; if (l.length > 1) s[i] = `${l[0]!.docNo} ${tf('+{n} more', { n: l.length - 1 })}` }); return s }
    const totals = (id: string) => { const mine = list.filter(y => y._type === id), s = (k: string) => aed(mine.reduce((a, y) => a + n(y[k] as number), 0)); const a = sumAgg(mine); return [String(mine.length), s('net'), ...(profit ? [aed(a.cost), aed(a.gp), pctText(marginOf(a))] : []), s('vat'), s('total'), s('balance')] }
    const kinds = (r?.types ?? []).filter(x => list.some(y => y._type === x.id))
    paper.print({ title: t(title[0]), titleAr: title[1], subtitle: `${sub} · ${tCount(list.length, 'document', 'documents')}`, company: idx.data.company.legalName, tables: [
      { caption: t(title[0]), header: use.map(c => t(c.label)), rows: list.map(x => ({ cells: use.map(c => cell(c, x)), short: short(x) })) },
      ...(prices ? [{ caption: t('Totals by type'), header: ['Type', 'Documents', 'Net (before VAT)', ...(profit ? ['Cost', 'Gross profit', 'Margin %'] : []), 'VAT', 'Total incl. VAT', 'Balance'].map(h => t(h)), rows: kinds.map(k => ({ cells: [t(k.label), ...totals(k.id)] })) }] : [])] })
  }
  const exportCsv = () => {
    if (!r) return
    const use = (detail ? lineCols : cols).filter(c => c.label)
    downloadText(`${side}-register${main ? '-invoices-returns' : type ? `-${type}` : ''}${detail ? '-lines' : ''}-${from}-${to}.csv`, [use.map(c => csvEscape(c.label)).join(','), ...(detail ? lines : rows).map(x => use.map(c => csvEscape((c.value ? c.value(x) : x[c.key]) as string ?? '')).join(','))].join('\n'))
  }
  const exportBtn = usePageExport({ own: { csv: exportCsv }, allow: !!r, onBar, testid: 'reg-export', subtitle: sub, paper: p => ({ ...p, titleAr: title[1] }) })
  const ticked = rows.filter(x => sel.has(String(x._id)))
  // the totals follow the status picked here; without one they are the server's own
  const totalOf = (id: string, k: 'net' | 'vat' | 'total' | 'settled' | 'balance') => { const mine = docs.filter(x => x.type === id && x[k] !== null); return mine.length ? String(round2(mine.reduce((a, x) => a + n(x[k]), 0))) : null }
  const types = (r?.types ?? []).filter(x => !type || (main ? mine.includes(x.id) : x.id === type)).map(x => !kept ? x : { ...x, count: docs.filter(y => y.type === x.id).length, net: totalOf(x.id, 'net'), vat: totalOf(x.id, 'vat'), total: totalOf(x.id, 'total'), settled: totalOf(x.id, 'settled'), balance: totalOf(x.id, 'balance') })
  const all = sumAgg(rows), later = rows.filter(x => (x._agg as Agg | undefined)?.uncostedLines).length
  const money2 = (k: 'net' | 'vat' | 'total' | 'balance') => types.reduce((a, x) => a + n(x[k]), 0)
  return (
    <div data-testid="doc-register" data-side={side}>
      <PageHeader title={title[0]} subtitle={<span className="muted">{main ? (side === 'sales'
        ? 'Sales invoices and sales returns in the period, returns negative. Click All for every sales document.'
        : 'Purchase bills and purchase returns in the period, returns negative. Click All for every purchase document.') : side === 'sales'
        ? 'Every enquiry, quotation, order, delivery note, invoice, return and receipt in the period on one page, with where each came from and what followed. Click a number to open it; open it in a new tab with the middle button.'
        : 'Every material request, RFQ, order, goods receipt, bill, return, landed cost and payment in the period on one page, with where each came from and what followed. Click a number to open it; open it in a new tab with the middle button.'}</span>}
        actions={exportBtn} />
      <ReportFilters testid="reg-bar" clear={{ to: [addDays(today(), -30), today()], go: clear }}><div className="toolbar slim" data-testid="reg-filters">
        <label className="tf"><span>{t('From')}</span><input type="date" value={from} onChange={e => setFrom(e.target.value || from)} data-testid="reg-from" /></label>
        <label className="tf"><span>{t('To')}</span><input type="date" value={to} onChange={e => setTo(e.target.value || to)} data-testid="reg-to" /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} /><FiltersBtn />
        <label className="tf"><span>{t(side === 'sales' ? 'Customer' : 'Supplier')}</span><WrapSelect value={party} onChange={e => setParty(e.target.value)} data-testid="reg-party" data-rec-kind={side === 'sales' ? 'customer' : 'supplier'}><option value="">{side === 'sales' ? t('All customers') : t('All suppliers')}</option>{parties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</WrapSelect></label>
        <label className="tf"><span>{t('Branch')}</span><select value={branch} onChange={e => { setBranch(e.target.value); setWh('') }} data-testid="reg-branch"><option value="">{t('All my branches')}</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label className="tf"><span>{t('Warehouse')}</span><select value={wh} onChange={e => setWh(e.target.value)} data-testid="reg-wh"><option value="">{t('All warehouses')}</option>{whs.filter(w => !branch || w.branchId === branch).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <label className="tf"><span>{t(side === 'sales' ? 'Salesperson' : 'Buyer')}</span><select value={person} onChange={e => setPerson(e.target.value)} data-testid="reg-person"><option value="">{t('Anyone')}</option>{(r?.people ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="tf"><span>{t('Cost centre')}</span><WrapSelect value={cc} onChange={e => setCc(e.target.value)} data-testid="reg-cc"><option value="">{t('Any')}</option><option value="-">{t(NO.costCentre)}</option>{(r?.centres ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</WrapSelect></label>
        <label className="tf"><span>{t('Status')}</span><select value={status} onChange={e => setStatus(e.target.value)} data-testid="reg-status"><option value="">{t('Any')}</option>{statuses.map(s => <option key={s} value={s}>{said(s)}</option>)}</select></label>
        <label className="tf"><span>{t('Item')}</span><WrapSelect value={sku} onChange={e => setSku(e.target.value)} data-testid="reg-sku" data-rec-kind="item"><option value="">{t('All items')}</option><ItemOptions items={idx.data.items} value={sku} format="space" /></WrapSelect></label>
        {prices && <label className="tf"><span>{t('Amount from')}</span><input type="number" min="0" inputMode="decimal" value={min} onChange={e => setMin(e.target.value)} style={{ width: 110 }} data-testid="reg-min" /></label>}
        {prices && <label className="tf"><span>{t('Amount to')}</span><input type="number" min="0" inputMode="decimal" value={max} onChange={e => setMax(e.target.value)} style={{ width: 110 }} data-testid="reg-max" /></label>}
        <label className="tf"><span>{t('Search')}</span><input value={text} onChange={e => setText(e.target.value)} placeholder={t('Any part of a number, name or reference')} data-testid="reg-search" /></label>
        {!lineless && <div className="seg" role="tablist" data-dflt="1">{([[false, 'Summary'], [true, 'By line']] as const).map(([v, l]) => <button key={l} role="tab" aria-selected={detail === v} className={detail === v ? 'on' : ''} onClick={() => setDetail(v)} data-testid={`reg-${v ? 'lines' : 'summary'}`}>{t(l)}</button>)}</div>}
      </div></ReportFilters>
      {r && prices && <div className={cx('kpis', profit ? 'reg-kpis-5' : 'kpis-4')} data-testid="reg-kpis">
        <Kpi label="Documents" value={String(rows.length)} sub={type ? t(typeLabel) : tCount(types.filter(x => x.count).length, 'type', 'types')} icon={<BookOpen size={18} />} />
        <Kpi label="Net" value={type ? fmtAED(money2('net')) : '—'} sub={type ? t('Before VAT') : t('Pick a type for its totals')} icon={<Receipt size={18} />} />
        {profit && <Kpi testid="reg-kpi-profit" label="Gross profit" value={fmtAED(all.gp)} sub={marginOf(all) === null ? t('Before VAT') : tf('{pct} margin', { pct: pctText(marginOf(all)) })} tone={all.gp < -0.004 ? 'red' : 'green'} icon={<TrendingUp size={18} />} />}
        <Kpi label="VAT" value={type ? fmtAED(money2('vat')) : '—'} sub={type ? t('On these documents') : t('See Totals by type')} icon={<Scale size={18} />} />
        <Kpi label="Balance" value={type ? fmtAED(money2('balance')) : '—'} sub={type ? (side === 'sales' ? t('Still to receive or apply') : t('Still to pay or apply')) : t('See Totals by type')} tone={type && money2('balance') ? 'amber' : 'green'} icon={<Wallet size={18} />} />
      </div>}
      {err && <p className="field-error" data-testid="reg-error">{err}</p>}
      {r?.truncated && <p className="muted small" data-testid="reg-truncated">{t('Only the latest 5,000 documents are listed. Narrow the dates or filters to see the rest.')}</p>}
      {profit && later > 0 && <p className="muted small" data-testid="reg-uncosted">{tf('{n} not costed yet: the goods have not gone out, so these sales are left out of gross profit and margin.', { n: tCount(later, 'document', 'documents') })}</p>}
      {!detail ? <>
        <SelectBar sel={sel} shown={rows as never} matching={rows as never} noun={['document', 'documents']} testid="reg-sel">
          <Btn size="sm" icon={<Printer size={14} />} onClick={() => printRows(ticked)} data-testid="reg-sel-print">Print or PDF selected</Btn>
          <Btn size="sm" onClick={() => exportSelectedCsv(cols, ticked, title[0])} data-testid="reg-sel-export">Export selected</Btn>
        </SelectBar>
        <div className="card table-card reg-fit" data-testid="reg-table"><DataTable rows={rows} select={sel} onRowClick={x => open(x._doc as SDocRegRow)} cols={cols}
          empty={r || err ? <EmptyState title="No documents">{t('Nothing matches these dates and filters.')}</EmptyState> : 'Loading…'} /></div>
      </> : <div className="card table-card reg-fit" data-testid="reg-lines"><DataTable rows={lines} onRowClick={x => { const d = r?.rows.find(y => y.type === x._type && y.id === x._docId); if (d) open(d) }} cols={lineCols}
        empty={r || err ? <EmptyState title="No lines">{t('Nothing matches these dates and filters.')}</EmptyState> : 'Loading…'} /></div>}
      {r && prices && !detail && <div className="card" style={{ marginTop: 12 }} data-testid="reg-type-totals">
        <h3 className="card-note">{t('Totals by type')}</h3>
        <DataTable rows={types.map(x => ({ ...(profit ? (a => ({ cost: a.cost, gp: a.gp, margin: marginOf(a) }))(sumAgg(rows.filter(y => y._type === x.id))) : {}), _id: x.id, type: t(x.label), count: x.count, net: x.net === null ? null : n(x.net), vat: x.vat === null ? null : n(x.vat), total: x.total === null ? null : n(x.total), settled: x.settled === null ? null : n(x.settled), balance: x.balance === null ? null : n(x.balance) }))}
          cols={[{ key: 'type', label: 'Type' }, { key: 'count', label: 'Documents', type: 'num' }, { key: 'net', label: 'Net (before VAT)', type: 'aed' }, ...(profit ? [{ key: 'cost', label: 'Cost', type: 'aed' }, { key: 'gp', label: 'Gross profit', type: 'aed' }, { key: 'margin', label: 'Margin %', type: 'pct' }] as Col[] : []), { key: 'vat', label: 'VAT', type: 'aed' }, { key: 'total', label: 'Total incl. VAT', type: 'aed' },
            { key: 'settled', label: side === 'sales' ? 'Received or settled' : 'Paid or settled', type: 'aed' }, { key: 'balance', label: 'Balance', type: 'aed' }]} compact />
        <p className="muted small card-note rep-about">{t(main ? 'Returns are negative, so the totals are net of what came back.' : 'Each type is totalled on its own: an order and the invoice made from it are the same sale, so the types are not added together. Returns and credit notes are negative.')} {t(side === 'sales' ? 'Received or settled on an invoice counts receipts, customer advances set against it and credit notes.' : 'Paid or settled on a bill counts payments and supplier advances set against it.')}</p>
      </div>}
    </div>
  )
}

export function SalesRegisterPage() { return <DocRegisterPage side="sales" /> }
export function PurchaseRegisterPage() { return <DocRegisterPage side="purchase" /> }
