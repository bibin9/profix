import { fieldsOf, onTouch } from '../lib/gridKeys'
import { SlideSide, useSlide } from './Slide'
import { RefreshRound } from './ListTools'
import { Children, Fragment, cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react'
import { ChainDelete } from './ChainDelete'
import { DeleteRecord } from './DeleteRecord'
import { EditDelete, DeleteSlot } from './editDelete'
import { PostedAmend, PostedEditState, PostedEditWhy, usePostedEdit } from './PostedDelete'
import { CopiedFrom, CopyDoc } from './CopyDoc'
import { pageIcon } from './PageIcon'
import { BarChart3, Pencil, X, ExternalLink, ChevronLeft, ChevronRight, CheckCircle2, AlertTriangle, Info, MapPin, Check, Clock3, AlertCircle } from 'lucide-react'
import { useApp, useScope } from '../lib/store'
import { useLeanReport } from '../lib/exportActions'
import { AboutBtn } from './AboutNotes'
import { HeadSlot } from './HeadEnd'
import { useBackLayer } from '../lib/backLayer'
import { cx, fmtDate, isLongName } from '../lib/util'
import { getLang, t, tf, tStatus, tAttr } from '../lib/i18n'
import { DrawerReset } from './drawerReset'
import { DrawerSpecOf } from './drawerSpec'
import { FormHelp } from './FormHelp'
import { FieldHelp } from './FieldHelp'
import { fieldHelp, helpKey } from '../lib/help/fields'
import { footFold, footKeep } from '../lib/footFold'
import { statusCase } from '../lib/itemChecks'
import { discardNote, holdUnsaved, LEAVE_STOPPED } from '../lib/unsavedDrafts'
import { Art, type ArtName } from './Art'
import type { ModuleId, PermAction } from '../lib/types'
import { LIST_SOURCE, openListAsReport } from '../reports/reportBuilder'
import { useFinancialStatements } from './statementTabs'
import { busyLabel, clearPressed, isPressed, markPressed } from '../lib/busy'
import { FootSaving } from './footSaving'
import { isFromLink, isMissingTitle, NOT_AVAILABLE, NOT_ON_SERVER, panelHref } from '../lib/panelLink'
import { SERVER } from '../lib/server'

/** Every Edit button has one look on every screen: the theme colour, never white. It goes by the pencil or by the word, so a
 *  new Edit button gets it too (25 Dec). */
export const isEditButton = (icon: ReactNode, label?: ReactNode): boolean =>
  (isValidElement(icon) && icon.type === Pencil) || (typeof label === 'string' && (/^Edit\b/.test(label) || label === t('Edit')))

export function Btn({ variant = 'default', size, icon, children, className, perm, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger' | 'link'; size?: 'sm'; icon?: ReactNode; perm?: [ModuleId, PermAction] }) {
  const { can, role, server, busy } = useApp()
  const foot = useContext(FootSaving)
  const working = busy || !!foot?.saving
  const [token] = useState(() => ({}))
  const denied = perm ? !can(perm[0], perm[1]) : false
  // round 8: the button that was pressed shows a spinner and "Saving…" while the server works on it
  const mine = !!(server && working && isPressed(token))
  // once the save is over, this button no longer counts as the pressed one
  useEffect(() => { if (!working) clearPressed(token) }, [working, token])
  // on the server a save is under way: its button and the other main buttons wait, so nothing is sent twice (UAT review F10);
  // round 9: in a form's footer every step waits, not only the main one, so a second save cannot start beside the first
  const waiting = server && working && (variant === 'primary' || mine || !!foot)
  // on the server a step the role may not take is not offered at all (UI gap audit, check 6): only valid next steps show
  if (denied && server) return null
  const { onClick } = rest
  return <button type="button" {...rest} onClick={e => { markPressed(token); onClick?.(e) }} aria-busy={waiting || undefined} disabled={rest.disabled || denied || waiting} title={denied ? `The ${role.name} role cannot ${perm![1]} in ${perm![0]}` : rest.title && tAttr(rest.title)}
    className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', denied && 'btn-denied', mine && 'btn-busy', variant !== 'danger' && isEditButton(icon, children) && 'btn-edit', className)}>{mine
      ? <><span className="btn-spin" aria-hidden data-testid="btn-spinner" /><span role="status">{t(busyLabel(typeof children === 'string' ? children : undefined))}</span></>
      : <>{icon}{typeof children === 'string' ? t(children) : children}</>}</button>
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'teal' | 'amber' | 'red' | 'blue' | 'green' | 'navy'; children: ReactNode }) {
  return <span className={cx('badge', `badge-${tone}`)}>{typeof children === 'string' ? tStatus(children) : children}</span>
}
export function StatusBadge({ status }: { status: string }) {
  const tone = ({ Draft: 'neutral', 'Pending Approval': 'amber', 'Pending Delivery': 'blue', 'Partially Delivered': 'amber', 'Partially Billed': 'amber', Partial: 'amber', Done: 'green', Requested: 'amber', 'Part approved': 'amber', 'In Transit': 'blue', 'Partially Received': 'amber', Received: 'green', 'Pending Receipt': 'blue', 'Pending Billing': 'amber', 'Closed (Billed)': 'green', Open: 'blue', Confirmed: 'blue', Delivered: 'green', Paid: 'green', Overdue: 'red', Low: 'red', OK: 'green', Lead: 'neutral', Qualified: 'blue', Customer: 'green', Inactive: 'neutral', Quoted: 'blue', Sent: 'blue', Accepted: 'green', Declined: 'red', Expired: 'amber', Lost: 'red', Pending: 'amber', Approved: 'green', Rejected: 'red', 'Awaiting approval': 'amber', 'Partly fulfilled': 'blue', Fulfilled: 'green', Awarded: 'green', Cancelled: 'neutral', 'On hold': 'red', 'Partly delivered': 'amber', 'On credit hold': 'red', Credited: 'neutral', 'No charge': 'neutral', 'Credit due': 'amber', 'Partly paid': 'blue', 'Partly paid, overdue': 'red', Unpaid: 'blue', 'In hand': 'blue', Deposited: 'amber', Cleared: 'green', Bounced: 'red', Issued: 'blue', Filed: 'green', 'Not filed': 'amber', 'Due to file': 'red', 'Material Issue': 'amber', 'Material Receipt': 'blue', 'Stock Count': 'neutral', 'Expiring soon': 'amber', Good: 'green', 'No expiry': 'neutral', 'In stock': 'green', Sold: 'blue', 'In transit': 'amber', Submitted: 'amber', Active: 'green', Disposed: 'neutral', 'Fully depreciated': 'neutral', 'Over budget': 'red', 'On track': 'green', Behind: 'amber', 'No budget': 'neutral', 'To do': 'neutral', 'In progress': 'blue', Completed: 'green', Scheduled: 'blue', Resolved: 'green', Closed: 'neutral', Urgent: 'red', High: 'amber', Medium: 'blue', Default: 'green', 'Not started': 'neutral', 'In process': 'blue',
    // client list 23 Dec: deposits, delivery and billing of an order, a receipt's billing, quotations
    Unallocated: 'amber', 'Partly allocated': 'blue', Allocated: 'green', Refunded: 'neutral', Reversed: 'neutral', Returned: 'neutral', Posted: 'green', 'Not billed': 'amber', 'Partly billed': 'blue', Billed: 'green', 'To invoice': 'amber', 'Partly invoiced': 'blue', Invoiced: 'green' } as const)[status] ?? 'neutral'
  // status is never colour alone (design direction): done ✓, waiting ◷, needs action !
  const icon = tone === 'green' ? <Check size={12} strokeWidth={3} aria-hidden className="badge-ico" /> : tone === 'amber' ? <Clock3 size={12} strokeWidth={2.5} aria-hidden className="badge-ico" /> : tone === 'red' ? <AlertCircle size={12} strokeWidth={2.5} aria-hidden className="badge-ico" /> : null
  // round 6: every chip in sentence case ("In transit", not "In Transit"); the stored status and its Arabic stay as they are
  const shown = tStatus(status)
  return <Badge tone={tone}>{icon}{shown === status ? statusCase(status) : shown}</Badge>
}

/** What stands in a chart's place while its code or figures load. It says so in words: a plain grey block read as an empty,
 *  broken panel (UAT 24 Dec, Bank & Cash). */
export function ChartLoading({ className }: { className?: string }) {
  return <div className={cx('chart-loading', className)} role="status" aria-busy="true"><span className="chart-loading-text">{t('Loading…')}</span></div>
}
export function EmptyState({ title, children, action, art = 'empty' }: { title: string; children?: ReactNode; action?: ReactNode; art?: ArtName }) {
  return (
    <div className="empty">
      <Art name={art} />
      <div className="empty-title">{t(title)}</div>
      {children && <div className="empty-text">{typeof children === 'string' ? t(children) : children}</div>}
      {action}
    </div>
  )
}

/**
 * The branch and warehouse a screen shows. The warehouse is picked here, on the screen (the user had the top bar's
 * Warehouse picker removed, 9 Dec): same choices and same setting as the old picker, so every screen it filtered still
 * filters the same way. With one warehouse it is named; a report with its own Warehouse filter passes pick={false}.
 */
export function ScopeBadge({ pick = true, branch = true }: { pick?: boolean
  /** false: leave the branch name out, where the top bar's Branch picker already shows it just above (Home, 10 Dec). */
  branch?: boolean } = {}) {
  const s = useScope()
  const { idx, prefs, setPrefs } = useApp()
  const whs = idx.data.warehouses.filter(w => prefs.branch === 'all' || w.branchId === prefs.branch)
  return <span className="scope" title={t('Active branch and warehouse')}><MapPin size={14} aria-hidden /> {branch && <><b>{t(s.branch)}</b><span className="scope-sep">·</span></>}
    {pick && whs.length > 1
      ? <select className="scope-wh" value={prefs.warehouse} onChange={e => setPrefs(p => ({ ...p, warehouse: e.target.value }))} aria-label={t('Warehouse')} data-testid="warehouse-select">
        <option value="all">{t('All warehouses')}</option>{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      : pick && whs.length === 1 ? <span data-testid="warehouse-fixed">{whs[0]!.name}</span> : t(s.warehouse)}</span>
}

/** Short forms in a screen's title, said in plain words under it (usability audit UX-009). */
const ABBR: Record<string, string> = { LC: 'letter of credit', LCs: 'letters of credit', GRN: 'goods receipt note', RFQ: 'request for quotation', PDC: 'post-dated cheque', PDCs: 'post-dated cheques', WPS: 'Wage Protection System (salaries through the bank)', SIF: 'salary information file', NCR: 'non-conformance report', BOM: 'bill of materials', BOMs: 'bills of materials', UOM: 'unit of measure', BOQ: 'bill of quantities', FX: 'foreign exchange', TRN: 'tax registration number', CRM: 'customers, leads and follow-ups', POS: 'shop counter sales', 'Z Report': 'end-of-day till summary' }
function abbrOf(title: string) {
  const hits = Object.keys(ABBR).filter(k => new RegExp(`(^|[^A-Za-z])${k}([^A-Za-z]|$)`).test(title))
  return hits.length ? hits.map(k => `${k}: ${t(ABBR[k]!)}`).join(' · ') : ''
}
/** A screen's description, in the reader's language: a plain sentence, or a span holding only one, goes through t() (retest
 *  item 6: page descriptions stayed English on Arabic screens). Anything richer is shown as given; it translates its own parts. */
function subtitleText(sub: ReactNode): ReactNode {
  if (typeof sub === 'string') return t(sub)
  if (isValidElement<{ children?: ReactNode }>(sub) && sub.type === 'span' && typeof sub.props.children === 'string') return cloneElement(sub, undefined, t(sub.props.children))
  return sub
}
export function PageHeader({ title, subtitle, actions, info }: { title: string; subtitle?: ReactNode; actions?: ReactNode; crumbs?: ReactNode
  /** A longer explanation of the screen, behind a small info button beside the title, so the data starts higher (UX review 11 Dec, D7). */
  info?: ReactNode }) {
  const { route, can, defaultPage } = useApp()
  const [infoOpen, setInfoOpen] = useState(false)
  const fs = useFinancialStatements()
  // on a report the sentence about it waits behind the small info button; what can be picked there (the warehouse) stays
  const about = useLeanReport()
  const lk =`${route.module}:${route.page ?? defaultPage(route.module)}`
  const icon = pageIcon(route.module, route.page ?? defaultPage(route.module))
  const asReport = LIST_SOURCE[lk] && can('reports', 'view') ? <button className="btn btn-ghost" onClick={() => openListAsReport(lk)} title={tAttr('Open this list in the report builder: pick columns, filter, group, chart and save')} data-testid="as-report"><BarChart3 size={16} /> {t('Report view')}</button> : null
  return (
    <div className={cx('page-header', about && 'about-shut')}>
      <div>
        {/* crumbs: no second trail under the page's own breadcrumb (UX review 11 Dec, problem 9) */}
        <div className="page-title-row">{icon && <span className="page-icon" aria-hidden data-testid="page-icon">{icon}</span>}<h1>{t(title)}</h1>
          {about && !info && <AboutBtn />}{info && <button type="button" className="page-info-btn" aria-expanded={infoOpen} aria-controls={info ? 'page-info-text' : undefined} onClick={() => setInfoOpen(o => !o)} title={t('About this screen')} aria-label={t('About this screen')} data-testid="page-info"><Info size={15} aria-hidden /></button>}</div>
        {abbrOf(title) && <div className="page-abbr small muted" data-testid="page-abbr">{abbrOf(title)}</div>}
        {subtitle && <div className="page-sub">{about && typeof subtitle === 'string' ? <span className="muted">{subtitleText(subtitle)}</span> : subtitleText(subtitle)}</div>}
        {info && infoOpen && <div className="page-info-text" id="page-info-text" data-testid="page-info-text">{info}</div>}
      </div>
      {about && <HeadSlot />}
      <div className="page-actions">{asReport}{actions}</div>
      {fs && <div className="fs-tabs-row">{fs.tabs}</div>}
    </div>
  )
}

export interface DocNav { pos: number; total: number; label: string; prev?: () => void; next?: () => void }
/** False for a drawer kept open underneath another one (for example a document under a "+ New customer" form): it keeps what was typed. */
export const DrawerTop = createContext(true)
/** Entry screens with lines (vouchers) open full screen, as in Tally; views and small forms stay side panels. */
export const DrawerFull = createContext(false)

/** Open in new tab, in a record panel's header (was Open in new window, 15 Dec; 16 Dec request: a new browser tab is
 *  enough). A plain link to the record's address: any click opens it in a new tab of this browser window, as any link
 *  does. Shown only for a saved record, never on a form. */
function NewWindowLink({ place }: { /** keep its place where there is no link (a draft, a delivery note), so Edit and Delete stand where they do on every record */ place?: boolean }) {
  const spec = useContext(DrawerSpecOf)
  const none = place ? <span className="icon-btn drawer-new-window no-new-window" aria-hidden><ExternalLink size={18} /></span> : null
  return spec ? <OpenInNewWindow spec={spec} none={none} /> : none
}
/** The Open in new tab link for one record panel: an icon in a panel header, or a button with words (text) in a footer. */
export function OpenInNewWindow({ spec, text, none = null }: { spec: { kind: string } & Record<string, unknown>; text?: boolean; /** shown when it has no address */ none?: ReactNode }) {
  const href = typeof location !== 'undefined' && !(SERVER && NOT_ON_SERVER.includes(spec.kind)) ? panelHref(spec, { href: location.href, hash: location.hash }) : null
  if (!href) return none
  const label = t('Open in new tab')
  // no window.open with a size: the browser opens the link in a new tab (16 Dec). Class names and test ids stay as before.
  return <a className={text ? 'btn rp-new-window' : 'icon-btn drawer-new-window'} href={href} target="_blank" rel="noopener" aria-label={label} title={t('Open this record in a new tab.')} data-testid={text ? 'open-new-window' : 'drawer-new-window'}
    ><ExternalLink size={text ? 15 : 18} aria-hidden />{text && <> {t('New tab')}</>}</a>
}
/** BR-90 (client list, 15 Dec): a sales, purchase, stock or finance document, new or saved, uses the whole window width.
 *  "+ New" popups and master forms keep their own sizes. */
export const DrawerTxn = createContext(false)
/** Round 6: the height of the top full-screen form's footer, as --drawer-foot-h, so messages (toasts) sit just above it. */
function useFootHeight(footRef: { current: HTMLElement | null }, on: boolean) {
  useLayoutEffect(() => {
    const f = footRef.current
    if (!on || !f || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const set = () => root.style.setProperty('--drawer-foot-h', `${Math.ceil(f.getBoundingClientRect().height)}px`)
    set()
    const ro = new ResizeObserver(set); ro.observe(f)
    return () => { ro.disconnect(); root.style.removeProperty('--drawer-foot-h') }
  }, [footRef, on])
}
/** full: a master form opened from a menu or master screen fills the screen. quick: the small popup that "+ New" beside a
 *  dropdown opens, with only the key fields. */
/** Views of saved documents (client feedback 16 Dec, 4a): their next-step buttons show at the top of the panel. */
const SAVED_DOC_VIEWS = new Set(['enquiry', 'quote', 'so', 'invoice', 'srn', 'mr', 'rfq', 'po', 'grn', 'bill', 'prn', 'transfer', 'ste', 'lcv', 'opening', 'payment', 'journal', 'pdc', 'claim'])
export function Drawer({ title, subtitle, children, footer, wide, xwide, nav, aside, head, full, quick, big, dirty, cancel, del, linesWide, top: topActs, edit, remove, formFoot, copy }: {
  /** 28 Dec: the right Copy takes on a record that knows it better than its kind does (a posting draft, an automatic journal); null: no Copy */
  copy?: import('./CopyDoc').CopyRight
  /** 27 Dec: a form opened from a saved document's own address (Edit): its Save stays at the foot, as on every form */
  formFoot?: boolean; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean; xwide?: boolean; nav?: DocNav; aside?: ReactNode; head?: ReactNode; full?: boolean; quick?: boolean
  /** BR-93 (client list, 15 Dec): Edit and Print of a saved document, side by side in its header. Each shows only while valid. */
  top?: ReactNode
  /** 27 Dec (client): Edit always stands in the same place, at the end of the header, with Delete beside it. */
  edit?: ReactNode
  /** a Delete of its own kind (a posting draft), in the place Delete stands for every other record (del) */
  remove?: ReactNode
  /** The panel's line table (its Section has className "doc-lines") needs the panel's whole width (UAT 11 Dec): on a desktop the
   *  side cards follow the table in a row instead of sitting beside it, so no column runs under a card or is cut off. */
  linesWide?: boolean
  /** With quick: a larger popup, for the full form of a record opened from a document (More details). */
  big?: boolean
  /** Unsaved entries in it: Esc, the backdrop and Close ask before throwing them away (UAT review F13). */
  dirty?: boolean
  /** A master's own New form (not a "+ New" popup): Cancel beside its Save, which asks first if something was typed (audit 9 Dec). */
  cancel?: boolean
  /** Delete for this record (server mode): offered while nothing uses it, else shown disabled with what blocks it (9 Dec). */
  /** instead: shown in place of Delete when the record can't be deleted (UX review 11 Dec, problem 6) */
  /** noEdit: why it has no Edit while it can still be deleted (28 Dec) */
  del?: { type: string; id: string; instead?: ReactNode; noEdit?: string } }) {
  const { drawers, closeDrawer: closeTop, closeAllDrawers: closeAll, toasts } = useApp()
  // a record that is not there: no Open in new window; opened from an address, it says the record is not available to them
  const specOf = useContext(DrawerSpecOf)
  const missing = isMissingTitle(title)
  if (missing && isFromLink(specOf)) { title = NOT_AVAILABLE.title; children = <p data-testid="panel-not-available">{t(NOT_AVAILABLE.text)}</p> }
  const canCopy = !missing && !formFoot && !quick && copy !== null && !!specOf && 'id' in specOf
  const [ask, setAsk] = useState<null | 'top' | 'all'>(null)
  const [closing, setClosing] = useState<null | 'top' | 'all'>(null)
  const reset = useContext(DrawerReset)
  // any form: once something is typed or picked in it and not yet saved, closing asks first (usability audit UX-003).
  // A success message after the typing counts as saved; so does moving to another record.
  const [typed, setTyped] = useState(0)
  const lastOk = toasts.filter(x => x.kind === 'ok').at(-1)?.at ?? 0
  const unsaved = !!dirty || typed > 0
  const top0 = useContext(DrawerTop)
  const postedEdit = usePostedEdit(del?.type, del?.id)
  const titleKey = typeof title === 'string' ? title : ''
  const [seen, setSeen] = useState({ titleKey, lastOk })
  if (seen.titleKey !== titleKey || seen.lastOk !== lastOk) {
    setSeen({ titleKey, lastOk })
    if (seen.titleKey !== titleKey) { if (closing) setClosing(null); if (ask) setAsk(null) }
    // another record opened here, or this form's own save (a "+ New …" popup saved on top of it leaves it unsaved)
    const own = top0 && lastOk >= typed
    if (typed && (seen.titleKey !== titleKey || own)) {
      setTyped(0)
      // closing was asked for while this form was still being saved: it is saved now, so it closes and nothing is asked
      if (ask && own && !dirty) { setAsk(null); setClosing(ask) }
    }
  }
  const onTyped = (e: React.FormEvent) => {
    if (!e.isTrusted || typed) return
    const el = e.target as HTMLInputElement
    if (!el.closest?.('.drawer-body') || el.closest('[data-nodirty], .list-search') || el.type === 'search') return
    // noted just after the field has taken the value: noting it first redrew the panel before React read the key, and a
    // refresh waiting to be drawn at that moment then put the old value back (25 Dec: a draft's quantity was lost)
    const at = Date.now()
    setTimeout(() => setTyped(was => was || at))
  }
  // round 9: whether the discard question was opened by Esc, so its words fit ("Press Esc again" only after Esc)
  const viaEsc = useRef(false)
  const [askEsc, setAskEsc] = useState(false)
  const closeDrawer = useCallback(() => { const esc = viaEsc.current; viaEsc.current = false; if (unsaved) { setAskEsc(esc); setAsk('top') } else closeTop() }, [unsaved, closeTop])
  const closeAllDrawers = useCallback(() => { if (unsaved) { setAskEsc(false); setAsk('all') } else closeAll() }, [unsaved, closeAll])
  // 20 Dec (client): "when I am closing the customer screen the transaction screen also closes". A "+ New" popup over a
  // document closes on its own with its × or a click beside it, as with Esc and Cancel: the document under it stays, with
  // everything typed on it. Elsewhere × still closes every panel.
  const overDoc = !!quick && drawers.length > 1
  const shut = overDoc ? closeDrawer : closeAllDrawers
  // the browser's or the phone's back does what this panel's own Back does (26 Dec)
  useBackLayer(closeDrawer, top0)
  const discard = () => { const a = ask; setAsk(null); setTyped(0); if (a === 'all') closeAll(); else closeTop() }
  // most forms close by themselves once saved, or open the record: only one that is still here a moment later is closed
  useEffect(() => {
    if (!closing) return
    const wait = setTimeout(() => { setClosing(null); if (closing === 'all') closeAll(); else closeTop() }, 400)
    return () => clearTimeout(wait)
  }, [closing, closeAll, closeTop])
  // stream J: while unsaved, Back, the address bar and a reload ask first (lib/unsavedDrafts)
  useEffect(() => unsaved ? holdUnsaved() : undefined, [unsaved])
  useEffect(() => {
    if (!top0) return
    const h = () => { setAskEsc(false); setAsk('all') }
    window.addEventListener(LEAVE_STOPPED, h); return () => window.removeEventListener(LEAVE_STOPPED, h)
  }, [top0])
  const top = useContext(DrawerTop)
  const fullCtx = useContext(DrawerFull)
  full = full || fullCtx
  const txn = useContext(DrawerTxn) && !quick
  // client feedback 16 Dec (4a): on a saved document the next-step buttons (Record supplier bill, Receive goods, Create
  // invoice…) sit at the top, under its title and stepper, the same on every document; Delete stays at the bottom
  const nextTop = txn && !formFoot && !reset && !cancel && !!footer && !!specOf && SAVED_DOC_VIEWS.has(specOf.kind)
  const ref = useRef<HTMLDivElement>(null)
  // phones (UAT 11 Dec): a line table marked dt-stack shows one card per line, each figure under its column's name
  useEffect(() => {
    const root = ref.current
    if (!root || typeof MutationObserver === 'undefined') return
    const label = () => root.querySelectorAll<HTMLTableElement>('table.dt-stack').forEach(stackLabels)
    label()
    const mo = new MutationObserver(label)
    mo.observe(root, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [])
  // phones: a footer with many buttons shows the main one and More; More lays them all out in rows
  const footRef = useRef<HTMLElement>(null)
  // where Delete is shown: the header's own place for it (what blocks it is still said in the footer)
  const [delSlot, setDelSlot] = useState<HTMLElement | null>(null)
  const [footOpen, setFootOpen] = useState(false)
  const [footOver, setFootOver] = useState(false)
  const hasFoot = !!(reset || cancel || del || footer)
  useLayoutEffect(() => {
    const f = footRef.current
    if (!f || typeof window === 'undefined' || !window.matchMedia || typeof ResizeObserver === 'undefined') return
    const mq = window.matchMedia('(max-width: 760px)')
    // phones: footFold says when the footer shows only its main button and More (by what it holds, not its width)
    const check = () => {
      const btns = Array.from(f.querySelectorAll<HTMLElement>('.btn:not(.drawer-foot-more)'))
      const keep = btns[footKeep(btns.map(b => b.classList.contains('btn-primary')))]
      btns.forEach(b => { if (b === keep) b.setAttribute('data-foot-keep', ''); else b.removeAttribute('data-foot-keep') })
      setFootOver(mq.matches && footFold({ buttons: btns.length, note: !!f.querySelector('.del-blocked'), capped: !!f.querySelector('.foot-capped') }))
    }
    check()
    const ro = new ResizeObserver(check); ro.observe(f)
    const mo = new MutationObserver(check); mo.observe(f, { childList: true, subtree: true, characterData: true })
    mq.addEventListener?.('change', check)
    return () => { ro.disconnect(); mo.disconnect(); mq.removeEventListener?.('change', check) }
  }, [hasFoot])
  // round 6: on a full-screen form, messages sit just above its footer, so a long "Basic · 4 missing" never covers Save or Cancel
  useFootHeight(footRef, !!top && (!!full || !!txn) && !quick && hasFoot)
  const more = (footOver || footOpen) && <button type="button" className="btn drawer-foot-more" aria-expanded={footOpen} onClick={() => setFootOpen(o => !o)} data-testid="drawer-foot-more">{t(footOpen ? 'Fewer' : 'More')}</button>
  // the cards beside a document slide away for a wider document; the choice is remembered on this device
  const sideCards = useSlide('profix.doc.side')
  const footCls = cx('drawer-foot', footOpen && 'foot-open', footOver && !footOpen && 'foot-fold')
  // the field last in use here: when a "+ New …" popup on top closes, the cursor goes back to it, not to the top (8 Dec)
  const lastField = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!top) return
    const back = lastField.current
    if (back && back.isConnected && ref.current?.contains(back)) { back.focus(); return }
    const first = quick ? ref.current?.querySelector<HTMLElement>('.drawer-body input:not([disabled]), .drawer-body select')
      // 28 Dec: a new document opens with the cursor in its first box, ready to type (not on a phone, whose keyboard would cover it)
      : reset && txn && !onTouch() ? fieldsOf(ref.current?.querySelector('.drawer-body')).find(f => !f.closest('[data-nodirty], table')) : null
    ;(first ?? ref.current)?.focus({ preventScroll: !quick })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the panel opens or comes back on top, as before
  }, [title, top, quick])
  // 29 Dec: + New from a popup that floats over the whole app (New employee): this panel opens over that popup, not behind it
  const [over] = useState(() => quick ? [...document.querySelectorAll('body > :is(.emp-pop, .modal-wrap)')].filter(m => m.getClientRects().length) : [])
  useLayoutEffect(() => {
    if (!top) return
    over.forEach(m => m.setAttribute('data-behind', ''))
    return () => over.forEach(m => m.removeAttribute('data-behind'))
  }, [over, top])
  // layout effect: Esc works from the first painted frame, so a fast Tally user's F6 then Esc never misses
  useLayoutEffect(() => {
    if (!top) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && ![...document.querySelectorAll('.modal-wrap:not([data-behind])')].some(m => m.getClientRects().length) /* a popup on the screen; the list behind a report's figure steps aside for the document */) { viaEsc.current = true; closeDrawer() } }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [closeDrawer, top])
  return (
    <div className={cx('drawer-wrap', over.length > 0 && 'drawer-over', ((full && !quick) || txn) && 'drawer-wrap-page')} role="presentation">
      <div className="drawer-backdrop" onClick={shut} />
      <aside className={cx('drawer', wide && 'drawer-wide', (!!aside || xwide) && 'drawer-doc', full && !quick && 'drawer-full', txn && 'drawer-txn', quick && 'drawer-quick', quick && big && 'drawer-quick-big')} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'} tabIndex={-1} ref={ref} onInputCapture={onTyped} onChangeCapture={onTyped} onFocus={e => { if (e.target !== ref.current) lastField.current = e.target as HTMLElement }}
>
        <header className="drawer-head">
          {/* Back on every panel (10 Dec request): over another panel it returns to that one; a panel opened from a
              screen returns to the screen. 29 Dec: a "+ New" popup is full screen too, so it has Back like every other panel. */}
          <button className="icon-btn drawer-back" onClick={closeDrawer} aria-label={tAttr('Back')} title={t(drawers.length > 1 ? 'Back to the previous panel' : 'Back to the screen')} data-testid="drawer-back"><ChevronLeft size={20} /><span>{t('Back')}</span></button>
          <div className="drawer-titles">
            <h2>{typeof title === 'string' ? t(title) : title}</h2>
            {subtitle && <div className="drawer-sub">{subtitleText(subtitle)}</div>}
          </div>
          {nav && <div className="doc-nav" role="group" aria-label={tf('{what} {n} of {total}', { what: t(nav.label), n: nav.pos, total: nav.total })}>
            <span className="doc-pos" data-testid="doc-pos">{t(nav.label)} <b>{nav.pos}</b> {t('of')} {nav.total}</span>
            <button className="icon-btn sm" onClick={nav.prev} disabled={!nav.prev} aria-label={tf('Previous {what}', { what: getLang() === 'ar' ? t(nav.label) : nav.label.toLowerCase() })} data-testid="doc-prev"><ChevronLeft size={18} /></button>
            <button className="icon-btn sm" onClick={nav.next} disabled={!nav.next} aria-label={tf('Next {what}', { what: getLang() === 'ar' ? t(nav.label) : nav.label.toLowerCase() })} data-testid="doc-next"><ChevronRight size={18} /></button>
          </div>}
          {(topActs || canCopy) && <div className="drawer-top-actions" data-testid="drawer-top-actions">{topActs}{canCopy && <CopyDoc perm={copy} />}</div>}
          {!missing && (edit || del || remove) && <EditDelete edit={<>{edit}{del && <PostedAmend type={del.type} id={del.id} e={postedEdit} />}</>} remove={remove} slot={setDelSlot} />}
          {top && !quick && !missing && <NewWindowLink place={!!(edit || del || remove)} />}
          {top && !missing && <FormHelp title={typeof title === 'string' ? title : undefined} />}
          {top && !missing && <RefreshRound testid="panel-refresh" />}
          <button className="icon-btn" onClick={shut} aria-label={t('Close')} data-testid="drawer-close"><X size={20} /></button>
        </header>
        {head && <div className="drawer-strip">{head}</div>}
        {nextTop && <div className={cx(footCls, 'drawer-next')} ref={footRef as React.RefObject<HTMLDivElement>} data-testid="drawer-next">{footer}{more}</div>}
        {aside ? <div className={cx('drawer-body doc-grid', linesWide && 'doc-lines-wide', sideCards.off && 'doc-side-off')}><div className="doc-main"><CopiedFrom />{children}</div>
          <SlideSide s={sideCards} end={!linesWide} row={linesWide} stack={1000} className="doc-aside" label="Side cards" away="Slide the side cards away" back="Slide the side cards back" testid="doc-side">{aside}</SlideSide></div> : <div className="drawer-body"><CopiedFrom />{children}</div>}
        {reset ? <footer className={footCls} ref={footRef}><div className="drawer-foot-row">{footer}<div className="drawer-actions form-ctl">
          <FormCtl dirty={unsaved} onReset={reset} onCancel={closeDrawer} /></div>{del && <div className="drawer-del"><DeleteSlot.Provider value={delSlot}><PostedEditState.Provider value={postedEdit}><DeleteRecord type={del.type} id={del.id} instead={del.instead} /></PostedEditState.Provider></DeleteSlot.Provider><PostedEditWhy e={postedEdit} own={del.noEdit} /><ChainDelete type={del.type} id={del.id} /></div>}</div>{more}</footer>
          : cancel ? <footer className={footCls} ref={footRef}><div className="drawer-foot-row">{footer}<div className="drawer-actions form-ctl">
            <FootSaving.Provider value={{ saving: false }}><Btn onClick={closeDrawer} data-testid="master-cancel">Cancel</Btn></FootSaving.Provider></div>{del && <div className="drawer-del"><DeleteSlot.Provider value={delSlot}><PostedEditState.Provider value={postedEdit}><DeleteRecord type={del.type} id={del.id} instead={del.instead} /></PostedEditState.Provider></DeleteSlot.Provider><PostedEditWhy e={postedEdit} own={del.noEdit} /><ChainDelete type={del.type} id={del.id} /></div>}</div>{more}</footer>
          : del ? <footer className={nextTop ? 'drawer-foot' : footCls} ref={nextTop ? undefined : footRef}><div className="drawer-foot-row">{nextTop ? null : footer}<div className="drawer-del"><DeleteSlot.Provider value={delSlot}><PostedEditState.Provider value={postedEdit}><DeleteRecord type={del.type} id={del.id} instead={del.instead} /></PostedEditState.Provider></DeleteSlot.Provider><PostedEditWhy e={postedEdit} own={del.noEdit} /><ChainDelete type={del.type} id={del.id} /></div></div>{nextTop ? null : more}</footer>
          : footer && !nextTop && <footer className={footCls} ref={footRef}>{footer}{more}</footer>}
      </aside>
      {ask && <Modal ask title="Discard what you entered?" onClose={() => setAsk(null)} onEscape={discard} actions={<>
        <Btn variant="primary" onClick={() => setAsk(null)} data-testid="discard-keep" autoFocus>Keep editing</Btn>
        <Btn variant="danger" onClick={discard} data-testid="discard-yes">Discard</Btn></>}>
        <p data-testid="discard-note">{t(discardNote(askEsc))}</p>
      </Modal>}
    </div>
  )
}

/** Reset and Cancel, put right after a create form's Save (9 Dec request). Reset starts the form again as it opened,
 *  asking first when something was entered (dirty); Cancel leaves it unsaved. Leave onCancel out where the form
 *  already has a Cancel beside Save. */
export function FormCtl({ onReset, onCancel, dirty = true }: { onReset: () => void; onCancel?: () => void; dirty?: boolean }) {
  const [ask, setAsk] = useState(false)
  // round 10 (UAT retest): a panel's Reset and Cancel sit beside its footer, outside Actions, so they stayed live while the
  // save ran (SO confirm, supplier payment). They are footer steps too: while a save runs they wait like the others.
  const foot = useContext(FootSaving)
  return <FootSaving.Provider value={foot ?? { saving: false }}>
    <Btn variant="ghost" onClick={() => { if (dirty) setAsk(true); else onReset() }} data-testid="form-reset">Reset</Btn>
    {onCancel && <Btn onClick={onCancel} data-testid="form-cancel">Cancel</Btn>}
    {ask && <Modal ask title="Clear what you entered?" onClose={() => setAsk(false)} actions={<>
      <Btn variant="primary" onClick={() => setAsk(false)} data-testid="reset-keep" autoFocus>Keep editing</Btn>
      <Btn variant="danger" onClick={() => { setAsk(false); onReset() }} data-testid="reset-yes">Clear the form</Btn></>}>
      <p>{t('Reset clears everything entered on this form and starts it again. Nothing has been saved.')}</p>
    </Modal>}
  </FootSaving.Provider>
}

/** A popup takes the cursor when it opens, so Esc closes it and typing goes into it (combined regression, 9 Dec): the first
    field, or the popup itself when it has none (never a button, so Enter cannot confirm by accident). A field that focused
    itself (autoFocus) keeps the cursor. */
// oxlint-disable-next-line react/only-export-components -- a hook shared by every popup here
export function useFocusInside(ref: { current: HTMLElement | null }) {
  useEffect(() => {
    const el = ref.current; if (!el || el.contains(document.activeElement)) return
    const f = el.querySelector<HTMLElement>('input:not([disabled]):not([type=hidden]):not([type=checkbox]):not([type=radio]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"]')
    ;(f ?? el).focus()
  }, [ref])
}
/** A dialog of its own shape (not a Drawer or Modal) that takes the cursor when it opens, as they do (PFQA-003). */
export function FocusBox({ label, className, testid, onKeyDown, children }: { label: string; className?: string; testid?: string; onKeyDown?: (e: React.KeyboardEvent) => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null)
  useFocusInside(box)
  return <aside className={className} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={box} onKeyDown={onKeyDown} data-testid={testid}>{children}</aside>
}
/** Back at the start of a popup's heading, the same on every one. A popup drawn over the whole app is not inside its screen, so it
 *  steps aside with it: when the screen is left while the popup is open (the browser's back), it would cover the next one. Back on
 *  that screen, it shows again as it was. (A screen out of sight stops its effects: components/Keep.) */
export function PopupBack({ onBack, words = 'Back' }: { onBack: () => void; words?: string }) {
  const btn = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const wrap = btn.current?.closest<HTMLElement>('.modal-wrap')
    if (!wrap) return
    wrap.style.display = ''
    return () => { wrap.style.display = 'none' }
  }, [])
  return <button type="button" className="icon-btn drawer-back popup-back" onClick={onBack} ref={btn} data-testid="modal-back"><ChevronLeft size={20} aria-hidden /><span>{t(words)}</span></button>
}
/** 29 Dec (client: "popups should all be full screen, nothing half"): a popup takes the whole window, with Back at the start of its
 *  heading and its buttons at the bottom. Only a plain question (`ask`: delete it? discard it?), with nothing to fill in, stays small. */
export function Modal({ title, children, onClose, actions, onEscape, wide, entry, side, ask, back = 'Back', testid, help, top, edit, remove }: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode; /** Esc does this instead of onClose */ onEscape?: () => void
  /** 16 Dec 2.2: a popup with document lines to review (the goods receipt and delivery review) is wider */
  wide?: boolean
  /** 27 Dec (client): a popup that enters or changes a large record is large itself, floating over the page behind it */
  entry?: boolean; /** 29 Dec: at the side of the screen, full height; on a phone it comes up from the bottom (BatchPanel) */ side?: boolean; /** a plain question: small, in the middle of the screen */ ask?: boolean; /** the words of its Back button, e.g. Back to report */ back?: string; testid?: string; /** 28 Dec: a popup that creates something has a ? with its help, '<screen>#<steps to put first>' (tests/help-ask.test.ts asks for it) */ help?: string
  /** 28 Dec: a saved record shown in a popup has Copy, Edit and Delete at the end of its heading, as in a panel (editDelete.tsx) */
  top?: ReactNode; edit?: ReactNode; remove?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), full = !ask && !side
  useFocusInside(box)
  useBackLayer(onClose)
  // what it asked for was kept as a draft that waits for approval: the draft opens, so the popup is done
  const close = useRef(onClose); close.current = onClose
  useEffect(() => { const h = () => close.current(); window.addEventListener('profix-held', h); return () => window.removeEventListener('profix-held', h) }, [])
  return (
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); (onEscape ?? onClose)() } }}>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className={cx('modal', wide && 'modal-wide', entry && 'modal-entry', side && 'modal-side', full && 'modal-full')} role="alertdialog" aria-modal="true" aria-label={t(title)} ref={box} tabIndex={-1} data-testid={testid}>
        {full || top || edit || remove ? <div className="modal-head">
          {full && <PopupBack onBack={onClose} words={back} />}
          <h2>{t(title)}</h2>{top && <div className="drawer-top-actions">{top}</div>}{(top || edit || remove) && <EditDelete edit={edit} remove={remove} />}
          {full && help && <div className="modal-help"><FormHelp title={title} help={help} /></div>}</div> : <h2>{t(title)}</h2>}
        {!full && help && <div className="modal-help"><FormHelp title={title} help={help} /></div>}
        <div className="modal-body">{children}</div>
        <div className="modal-actions">{saveFirst(actions)}</div>
      </div>
    </div>
  )
}

/** One button order on every popup and panel (owner's choice, 9 Dec): Save first, then Reset, then Cancel last.
 *  A popup whose buttons were written Cancel-first gets its Cancel moved to the end. */
function saveFirst(actions: ReactNode): ReactNode {
  if (!isValidElement<{ children?: ReactNode }>(actions) || actions.type !== Fragment) return actions
  const kids = Children.toArray(actions.props.children)
  const isCancel = (k: ReactNode) => isValidElement<{ children?: ReactNode }>(k) && k.props.children === 'Cancel'
  if (!kids.some(isCancel)) return actions
  return <>{kids.filter(k => !isCancel(k))}{kids.filter(isCancel)}</>
}

/** A labelled box. BR-51: the ? beside the name shows the field's help from the registry (lib/help/fields.ts), found
 *  by its English name; helpId names the registry entry when the name alone is not enough, help gives the words
 *  directly (fields the users define themselves), and help={false} leaves a field without it. */
export function Field({ label, children, hint, wide, required, help, helpId }: { label: string; children: ReactNode; hint?: ReactNode; wide?: boolean; required?: boolean; help?: string | false; helpId?: string }) {
  // a date box shows the date as the browser's language writes it (12/01/2026 in US English): the day-first date is said under it (UX-019)
  const dp = isValidElement<{ type?: string; value?: unknown }>(children) && children.type === 'input' && children.props.type === 'date' && typeof children.props.value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(children.props.value) ? children.props.value : ''
  const fh = help === false ? null : help ? { key: helpId ?? helpKey(label), text: help } : fieldHelp(label, helpId)
  // the label is shown in the screen's language; data-label keeps the English name the error messages use (markInvalidFields)
  // the * is drawn for the eye; the box itself (a plain input or a picker component) says it is required to a screen reader (BRD BR-32)
  const box = useRef<HTMLLabelElement>(null)
  // a field marked "Required" loses the mark when what was chosen elsewhere makes it optional (26 Dec: a person needs no tax details)
  useEffect(() => { if (!required) box.current?.dispatchEvent(new Event('field-ok')) }, [required])
  useEffect(() => {
    const c = box.current?.querySelector('input, select, textarea, [contenteditable="true"]')
    if (!c) return
    if (required) { if (!c.hasAttribute('aria-required')) c.setAttribute('aria-required', 'true') } else if (c.getAttribute('aria-required') === 'true') c.removeAttribute('aria-required')
  })
  return <label ref={box} className={cx('field', wide && 'field-wide', required && 'field-required')} data-label={label}><span className="field-label">{t(label)}{required && <span className="field-req" aria-hidden="true" title={t('Required')}> *</span>}{fh && <FieldHelp label={t(label)} text={fh.text} hkey={fh.key} />}</span>{children}{dp && <span className="field-hint field-date" data-testid="field-date">{fmtDate(dp)}</span>}{hint && <span className="field-hint">{typeof hint === 'string' ? t(hint) : hint}</span>}</label>
}
/** The labels of required fields left blank, in form order: [label, value] pairs; a blank string, undefined or null counts as missing. */
let errSeq = 0
export function missingFields(pairs: [string, unknown][]): string[] {
  return pairs.filter(([, v]) => v === undefined || v === null || (typeof v === 'string' && !v.trim())).map(([l]) => l)
}

/** After a failed save, outline the fields the message names, say why under each, and put the cursor in the first
 *  (usability audit UX-004). The message itself still shows. Typing or picking in a field takes its mark away. */
function markInvalidFields(text: string) {
  const root = Array.from(document.querySelectorAll<HTMLElement>('.drawer')).at(-1) ?? document.querySelector<HTMLElement>('main')
  if (!root) return
  const fields = Array.from(root.querySelectorAll<HTMLElement>('label.field'))
  const nameOf = (f: HTMLElement) => (f.dataset.label ?? f.querySelector('.field-label')?.textContent ?? '').replace(/\*/g, '').trim()
  const req = /^Fill in the required fields: (.+?)\.?$/.exec(text)
  const wanted = req ? req[1].split(', ').map(x => x.trim()) : null
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const hits = fields.filter(f => {
    const n = nameOf(f)
    if (!n) return false
    if (wanted) return wanted.includes(n)
    return f.classList.contains('field-required') && new RegExp(`(^|[^A-Za-z])${esc(n)}([^A-Za-z]|$)`).test(text)
  })
  hits.forEach(f => {
    const c = f.querySelector<HTMLElement>('input, select, textarea, [role="combobox"], [contenteditable="true"], button')
    if (f.classList.contains('field-invalid')) return
    // a field folded under More details is shown
    for (let d = f.closest('details'); d; d = d.parentElement?.closest('details') ?? null) if (!d.open) d.open = true
    f.classList.add('field-invalid'); c?.setAttribute('aria-invalid', 'true')
    const msg = document.createElement('span'); msg.className = 'field-error-msg'; msg.setAttribute('role', 'note')
    msg.textContent = wanted ? 'Required' : text
    // round 16: the message is linked to its field (read out with the field), ahead of the field's help text
    msg.id = `field-err-${++errSeq}`
    const before = c?.getAttribute('aria-describedby') ?? ''
    c?.setAttribute('aria-describedby', [msg.id, before].filter(Boolean).join(' '))
    f.appendChild(msg)
    const unlink = () => { if (!c) return; const left = (c.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(x => x && x !== msg.id).join(' '); if (left) c.setAttribute('aria-describedby', left); else c.removeAttribute('aria-describedby') }
    const clear = () => { f.classList.remove('field-invalid'); c?.removeAttribute('aria-invalid'); unlink(); msg.remove(); f.removeEventListener('input', clear); f.removeEventListener('change', clear); f.removeEventListener('click', later) }
    // a picker without a text box (city, branch) clears once something is picked in it
    const later = () => setTimeout(() => { const v = f.querySelector<HTMLInputElement | HTMLSelectElement>('input, select'); if (!v || v.value) clear() }, 400)
    f.addEventListener('input', clear); f.addEventListener('change', clear); f.addEventListener('click', later); f.addEventListener('field-ok', clear)
  })
  // a form in tabs (the item form): each tab holding a field to fix is marked, and the first one is opened
  const tabOf = (f: HTMLElement) => { const p = f.closest<HTMLElement>('[data-tab-pane]'); return p ? root.querySelector<HTMLElement>(`[data-tab-for="${p.dataset.tabPane}"]`) : null }
  hits.forEach(f => { const b = tabOf(f); if (!b) return; b.dataset.invalid = 'true'
    const unmark = () => { if (!f.closest('[data-tab-pane]')?.querySelector('.field-invalid')) delete b.dataset.invalid }
    f.addEventListener('input', () => setTimeout(unmark, 0), { once: true }); f.addEventListener('change', () => setTimeout(unmark, 0), { once: true }) })
  const firstTab = hits[0] ? tabOf(hits[0]) : null
  const switching = !!firstTab && firstTab.getAttribute('aria-selected') !== 'true'
  if (switching) firstTab!.click()
  const first = hits[0]?.querySelector<HTMLElement>('input, select, textarea, [role="combobox"], [contenteditable="true"], button')
  if (first && switching) setTimeout(() => { first.scrollIntoView({ block: 'center' }); first.focus({ preventScroll: true }) }, 50)
  else if (first) { first.scrollIntoView({ block: 'center' }); first.focus({ preventScroll: true }) }
}

export function Toasts() {
  const { toasts, dismissToast: dismiss } = useApp()
  const marked = useRef('')
  const lastErr = toasts.at(-1)?.kind === 'err' ? toasts.at(-1) : undefined
  useEffect(() => { if (lastErr && marked.current !== lastErr.id) { marked.current = lastErr.id; markInvalidFields(lastErr.text) } }, [lastErr])
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={cx('toast', `toast-${t.kind}`)} role={t.kind === 'err' ? 'alert' : 'status'}>
          {t.kind === 'ok' ? <CheckCircle2 size={18} /> : t.kind === 'err' ? <AlertTriangle size={18} /> : <Info size={18} />}
          <span>{t.text}</span>
          {t.kind === 'err' && dismiss && <button type="button" className="toast-x" aria-label={tAttr('Dismiss')} onClick={() => dismiss(t.id)} data-testid="toast-dismiss">×</button>}
        </div>
      ))}
    </div>
  )
}

/** edit and del (27 Dec, client): a record shown in a card has its Edit and Delete at the end of the card's heading, in the same order
 *  and look as a record's own panel; what blocks the delete is said at the foot of the card. */
export function Section({ title, actions, children, className, edit, del, remove, gridKeys }: { /** a form on the page itself: its boxes take the keys of a form in a panel (components/GridKeys) */ gridKeys?: boolean; title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string
  edit?: ReactNode; del?: { type: string; id: string; instead?: ReactNode; also?: ReactNode; onDeleted?: () => void }; remove?: ReactNode }) {
  const [delSlot, setDelSlot] = useState<HTMLElement | null>(null)
  const own = edit || del || remove
  return (
    <section className={cx('card', className)} data-grid-keys={gridKeys ? '' : undefined}>
      {(title || actions || own) && <div className="card-head">{title && <h3>{typeof title === 'string' ? t(title) : title}</h3>}<div className="card-actions">{actions}{own && <EditDelete edit={edit} remove={remove} slot={setDelSlot} />}</div></div>}
      {children}
      {del && <div className="card-del"><DeleteSlot.Provider value={delSlot}><DeleteRecord key={del.id} type={del.type} id={del.id} instead={del.instead} also={del.also} onDeleted={del.onDeleted} /></DeleteSlot.Provider></div>}
    </section>
  )
}

/** Phones: a dt-stack table shows each line as a card; every cell gets its column's heading as its label. */
function stackLabels(tb: HTMLTableElement) {
  const head = tb.tHead?.rows[tb.tHead.rows.length - 1]
  if (!head) return
  const names: string[] = []
  for (const th of Array.from(head.cells)) for (let i = 0; i < (th.colSpan || 1); i++) names.push((th.textContent ?? '').trim())
  for (const body of Array.from(tb.tBodies)) for (const tr of Array.from(body.rows)) {
    let col = 0
    for (const td of Array.from(tr.cells)) {
      const name = td.colSpan > 1 ? '' : names[col] ?? ''
      if (td.getAttribute('data-stack-label') !== name) { if (name) td.setAttribute('data-stack-label', name); else td.removeAttribute('data-stack-label') }
      col += td.colSpan || 1
    }
  }
}
/** A value that carries digits (an amount, a date, a document number) keeps its own direction inside Arabic text. */
const valueOf = (v: ReactNode): ReactNode => typeof v === 'string' ? (getLang() === 'ar' && /\d/.test(v) ? <bdi>{t(v)}</bdi> : t(v)) : typeof v === 'number' && getLang() === 'ar' ? <bdi>{v}</bdi> : v
/** A value keeps its own direction inside Arabic text (first strong character decides; digits alone run left to right). */
export function Iso({ children }: { children: ReactNode }) {
  return getLang() === 'ar' ? <bdi>{children}</bdi> : <>{children}</>
}
/** Always left to right, also inside Arabic text: a phone number, an IBAN, a TRN (UAT 11 Dec: the phone printed reversed). */
export function Ltr({ children, testid }: { children: ReactNode; testid?: string }) {
  return <bdi dir="ltr" className="ltr" data-testid={testid}>{children}</bdi>
}
export function KV({ items }: { items: [string, ReactNode][] }) {
  return <dl className="kv">{items.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{valueOf(v)}</dd></div>)}</dl>
}

export interface Step { label: string; sub?: ReactNode; state: 'done' | 'current' | 'todo'
  /** Opens the step's document (a link); here: the document on screen. */
  onClick?: () => void; here?: boolean; testid?: string
  /** a second line under the step (e.g. the enquiry a quotation came from), outside the step's own link */
  extra?: ReactNode
  /** the step does not apply to this document (a direct sale has no quotation): shown passed, in a lighter style */
  skip?: boolean }
/** Horizontal status tracker for documents. --steps and --step place each step in its column on a phone (r9-look.css). */
export function DocStepper({ steps }: { steps: Step[] }) {
  return (
    <ol className="doc-steps" aria-label={t('Document progress')} data-testid="doc-steps" style={{ '--steps': steps.length } as React.CSSProperties}>
      {steps.map((s, i) => (
        <li key={s.label} className={`ds-${s.state}${s.here ? ' ds-here' : ''}${s.skip ? ' ds-skip' : ''}`} aria-current={s.state === 'current' ? 'step' : undefined} data-testid={s.testid} style={{ '--step': i + 1 } as React.CSSProperties}>
          <span className="ds-dot" aria-hidden>{s.state === 'done' ? (s.skip ? '–' : '✓') : i + 1}</span>
          {(() => {
            const text = s.onClick && !s.here ? <button type="button" className="ds-text ds-link" onClick={s.onClick} title={t(`Open the ${s.label.toLowerCase()}`)}><b>{tStatus(s.label)}</b>{s.sub && <small>{typeof s.sub === 'string' ? t(s.sub) : s.sub}</small>}</button>
              : <span className="ds-text"><b>{tStatus(s.label)}{s.here && <span className="ds-this">{' · '}{t('this one')}</span>}</b>{s.sub && <small>{typeof s.sub === 'string' ? t(s.sub) : s.sub}</small>}</span>
            return s.extra ? <span className="ds-body">{text}{s.extra}</span> : text
          })()}
        </li>
      ))}
    </ol>
  )
}
/*
 * Client, 26 Dec: the numbered step bar on top of every document (Quotation, Order, Delivery, Invoice, Payment) is hidden for
 * now, so the screen looks neat; View progress and Linked documents stay. To show it again, set SHOW_STEP_BAR to true. The
 * browser tests of the bar itself switch it on for their own browser, so the hidden code keeps working.
 */
const SHOW_STEP_BAR = false
export const stepBarOn = () => { try { return SHOW_STEP_BAR || localStorage.getItem('profix.e2e.stepBar') === '1' } catch { return SHOW_STEP_BAR } }
/** The words inside a piece of the screen, as far as they are written there (not what a component draws by itself). */
const textOf = (n: ReactNode): string => typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : isValidElement<{ children?: ReactNode }>(n) ? textOf(n.props.children) : ''
export type Fact = [string, ReactNode]
/** The document's own details (dates, references, places) in the strip under its title, laid out the same on every document. */
export function DocFacts({ items }: { items: (Fact | false | null | undefined)[] }) {
  const shown = items.filter((x): x is Fact => !!x)
  return shown.length ? <dl className="doc-facts" data-testid="doc-facts">{shown.map(([k, v]) => <div key={k} className={isLongName(textOf(v)) ? 'df-long' : undefined}><dt>{t(k)}</dt><dd>{valueOf(v)}</dd></div>)}</dl> : null
}
/** The strip of a document that has steps: the step bar (while it is shown) and the details. */
export function DocHead({ steps, items }: { steps?: Step[]; items: (Fact | false | null | undefined)[] }) {
  return <>{steps && stepBarOn() && <DocStepper steps={steps} />}<DocFacts items={items} /></>
}
export function AsideBlock({ title, children }: { title: string; children: ReactNode }) {
  return <section className="aside-block"><h4>{t(title)}</h4>{children}</section>
}
export function AsideRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="aside-row"><span>{t(label)}</span><b>{valueOf(children)}</b></div>
}
