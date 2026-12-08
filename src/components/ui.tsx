import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react'
import { BarChart3, X, ChevronLeft, ChevronRight, CheckCircle2, AlertTriangle, Info, MapPin, Check, Clock3, AlertCircle } from 'lucide-react'
import { useApp, useScope } from '../lib/store'
import { cx } from '../lib/util'
import { t } from '../lib/i18n'
import { Art, type ArtName } from './Art'
import type { ModuleId, PermAction } from '../lib/types'
import { LIST_SOURCE, openListAsReport } from '../reports/builder'

export function Btn({ variant = 'default', size, icon, children, className, perm, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'ghost' | 'danger' | 'link'; size?: 'sm'; icon?: ReactNode; perm?: [ModuleId, PermAction] }) {
  const { can, role, server, busy } = useApp()
  const denied = perm ? !can(perm[0], perm[1]) : false
  // on the server a save is under way: its button and the other main buttons wait, so nothing is sent twice (UAT review F10)
  const waiting = server && busy && variant === 'primary'
  // on the server a step the role may not take is not offered at all (UI gap audit, check 6): only valid next steps show
  if (denied && server) return null
  return <button type="button" {...rest} aria-busy={waiting || undefined} disabled={rest.disabled || denied || waiting} title={denied ? `The ${role.name} role cannot ${perm![1]} in ${perm![0]}` : rest.title}
    className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', denied && 'btn-denied', className)}>{icon}{typeof children === 'string' ? t(children) : children}</button>
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'teal' | 'amber' | 'red' | 'blue' | 'green' | 'navy'; children: ReactNode }) {
  return <span className={cx('badge', `badge-${tone}`)}>{children}</span>
}
export function StatusBadge({ status }: { status: string }) {
  const tone = ({ Draft: 'neutral', 'In Transit': 'blue', 'Partially Received': 'amber', Received: 'green', Open: 'blue', Confirmed: 'blue', Delivered: 'green', Paid: 'green', Overdue: 'red', Low: 'red', OK: 'green', Lead: 'neutral', Qualified: 'blue', Customer: 'green', Inactive: 'neutral', Quoted: 'blue', Sent: 'blue', Accepted: 'green', Declined: 'red', Expired: 'amber', Lost: 'red', Pending: 'amber', Approved: 'green', Rejected: 'red', 'Awaiting approval': 'amber', 'Partly fulfilled': 'blue', Fulfilled: 'green', Awarded: 'green', Cancelled: 'neutral', 'On hold': 'red', 'Partly delivered': 'amber', 'On credit hold': 'red', Credited: 'neutral', 'Credit due': 'amber', 'Partly paid': 'blue', 'Partly paid, overdue': 'red', Unpaid: 'blue', 'In hand': 'blue', Deposited: 'amber', Cleared: 'green', Bounced: 'red', Issued: 'blue', Filed: 'green', 'Not filed': 'amber', 'Due to file': 'red', 'Material Issue': 'amber', 'Material Receipt': 'blue', 'Stock Count': 'neutral', 'Expiring soon': 'amber', Good: 'green', 'No expiry': 'neutral', 'In stock': 'green', Sold: 'blue', 'In transit': 'amber', Submitted: 'amber', Active: 'green', Disposed: 'neutral', 'Fully depreciated': 'neutral', 'Over budget': 'red', 'On track': 'green', Behind: 'amber', 'No budget': 'neutral', 'To do': 'neutral', 'In progress': 'blue', Done: 'green', Completed: 'green', Scheduled: 'blue', Resolved: 'green', Closed: 'neutral', Urgent: 'red', High: 'amber', Medium: 'blue', Default: 'green', 'Not started': 'neutral', 'In process': 'blue' } as const)[status] ?? 'neutral'
  // status is never colour alone (design direction): done ✓, waiting ◷, needs action !
  const icon = tone === 'green' ? <Check size={12} strokeWidth={3} aria-hidden className="badge-ico" /> : tone === 'amber' ? <Clock3 size={12} strokeWidth={2.5} aria-hidden className="badge-ico" /> : tone === 'red' ? <AlertCircle size={12} strokeWidth={2.5} aria-hidden className="badge-ico" /> : null
  return <Badge tone={tone}>{icon}{t(status)}</Badge>
}

export function EmptyState({ title, children, action, art = 'empty' }: { title: string; children?: ReactNode; action?: ReactNode; art?: ArtName }) {
  return (
    <div className="empty">
      <Art name={art} />
      <div className="empty-title">{t(title)}</div>
      {children && <div className="empty-text">{children}</div>}
      {action}
    </div>
  )
}

export function ScopeBadge() {
  const s = useScope()
  return <span className="scope" title="Active branch and warehouse"><MapPin size={14} aria-hidden /> <b>{s.branch}</b><span className="scope-sep">·</span>{s.warehouse}</span>
}

export function PageHeader({ title, subtitle, actions, crumbs }: { title: string; subtitle?: ReactNode; actions?: ReactNode; crumbs?: ReactNode }) {
  const { route, can, defaultPage } = useApp()
  const lk = `${route.module}:${route.page ?? defaultPage(route.module)}`
  const asReport = LIST_SOURCE[lk] && can('reports', 'view') ? <button className="btn btn-ghost" onClick={() => openListAsReport(lk)} title="Open this list in the report builder: pick columns, filter, group, chart and save" data-testid="as-report"><BarChart3 size={16} /> {t('Report view')}</button> : null
  return (
    <div className="page-header">
      <div>
        {crumbs && <div className="crumbs">{crumbs}</div>}
        <h1>{t(title)}</h1>
        {subtitle && <div className="page-sub">{subtitle}</div>}
      </div>
      <div className="page-actions">{asReport}{actions}</div>
    </div>
  )
}

export interface DocNav { pos: number; total: number; label: string; prev?: () => void; next?: () => void }
/** False for a drawer kept open underneath another one (for example a document under a "+ New customer" form): it keeps what was typed. */
export const DrawerTop = createContext(true)
/** Entry screens with lines (vouchers) open full screen, as in Tally; views and small forms stay side panels. */
export const DrawerFull = createContext(false)
/** full: a master form opened from a menu or master screen fills the screen. quick: the small popup that "+ New" beside a
 *  dropdown opens, with only the key fields. */
export function Drawer({ title, subtitle, children, footer, wide, xwide, nav, aside, head, full, quick, big, dirty }: { title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean; xwide?: boolean; nav?: DocNav; aside?: ReactNode; head?: ReactNode; full?: boolean; quick?: boolean
  /** With quick: a larger popup, for the full form of a record opened from a document (More details). */
  big?: boolean
  /** Unsaved entries in it: Esc, the backdrop and Close ask before throwing them away (UAT review F13). */
  dirty?: boolean }) {
  const { drawers, closeDrawer: closeTop, closeAllDrawers: closeAll } = useApp()
  const [ask, setAsk] = useState<null | 'top' | 'all'>(null)
  const closeDrawer = useCallback(() => { if (dirty) setAsk('top'); else closeTop() }, [dirty, closeTop])
  const closeAllDrawers = useCallback(() => { if (dirty) setAsk('all'); else closeAll() }, [dirty, closeAll])
  const top = useContext(DrawerTop)
  const fullCtx = useContext(DrawerFull)
  full = full || fullCtx
  const ref = useRef<HTMLDivElement>(null)
  // the field last in use here: when a "+ New …" popup on top closes, the cursor goes back to it, not to the top (8 Dec)
  const lastField = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!top) return
    const back = lastField.current
    if (back && back.isConnected && ref.current?.contains(back)) { back.focus(); return }
    const first = quick ? ref.current?.querySelector<HTMLElement>('.drawer-body input:not([disabled]), .drawer-body select') : null; (first ?? ref.current)?.focus()
  }, [title, top, quick])
  // layout effect: Esc works from the first painted frame, so a fast Tally user's F6 then Esc never misses
  useLayoutEffect(() => {
    if (!top) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal-wrap')) closeDrawer() }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  }, [closeDrawer, top])
  return (
    <div className="drawer-wrap" role="presentation">
      <div className="drawer-backdrop" onClick={closeAllDrawers} />
      <aside className={cx('drawer', wide && 'drawer-wide', (!!aside || xwide) && 'drawer-doc', full && !quick && 'drawer-full', quick && 'drawer-quick', quick && big && 'drawer-quick-big')} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'} tabIndex={-1} ref={ref} onFocus={e => { if (e.target !== ref.current) lastField.current = e.target as HTMLElement }}
>
        <header className="drawer-head">
          {drawers.length > 1 && <button className="icon-btn" onClick={closeDrawer} aria-label="Back"><ChevronLeft size={20} /></button>}
          <div className="drawer-titles">
            <h2>{title}</h2>
            {subtitle && <div className="drawer-sub">{subtitle}</div>}
          </div>
          {nav && <div className="doc-nav" aria-label={`${nav.label} ${nav.pos} of ${nav.total}`}>
            <span className="doc-pos" data-testid="doc-pos">{nav.label} <b>{nav.pos}</b> of {nav.total}</span>
            <button className="icon-btn sm" onClick={nav.prev} disabled={!nav.prev} aria-label={`Previous ${nav.label.toLowerCase()}`} data-testid="doc-prev"><ChevronLeft size={18} /></button>
            <button className="icon-btn sm" onClick={nav.next} disabled={!nav.next} aria-label={`Next ${nav.label.toLowerCase()}`} data-testid="doc-next"><ChevronRight size={18} /></button>
          </div>}
          <button className="icon-btn" onClick={closeAllDrawers} aria-label="Close"><X size={20} /></button>
        </header>
        {head && <div className="drawer-strip">{head}</div>}
        {aside ? <div className="drawer-body doc-grid"><div className="doc-main">{children}</div><div className="doc-aside">{aside}</div></div> : <div className="drawer-body">{children}</div>}
        {footer && <footer className="drawer-foot">{footer}</footer>}
      </aside>
      {ask && <Modal title="Discard what you entered?" onClose={() => setAsk(null)} actions={<>
        <Btn variant="primary" onClick={() => setAsk(null)} data-testid="discard-keep" autoFocus>Keep editing</Btn>
        <Btn variant="danger" onClick={() => { const a = ask; setAsk(null); if (a === 'all') closeAll(); else closeTop() }} data-testid="discard-yes">Discard</Btn></>}>
        <p>This entry has not been saved. Closing it now loses what you typed.</p>
      </Modal>}
    </div>
  )
}

export function Modal({ title, children, onClose, actions }: { title: string; children: ReactNode; onClose: () => void; actions: ReactNode }) {
  return (
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <div className="modal-body">{children}</div>
        <div className="modal-actions">{actions}</div>
      </div>
    </div>
  )
}

export function Field({ label, children, hint, wide, required }: { label: string; children: ReactNode; hint?: ReactNode; wide?: boolean; required?: boolean }) {
  return <label className={cx('field', wide && 'field-wide', required && 'field-required')}><span className="field-label">{label}{required && <span className="field-req" aria-hidden="true" title="Required"> *</span>}</span>{children}{hint && <span className="field-hint">{hint}</span>}</label>
}
/** The labels of required fields left blank, in form order: [label, value] pairs; a blank string, undefined or null counts as missing. */
export function missingFields(pairs: [string, unknown][]): string[] {
  return pairs.filter(([, v]) => v === undefined || v === null || (typeof v === 'string' && !v.trim())).map(([l]) => l)
}

export function Toasts() {
  const { toasts, dismissToast: dismiss } = useApp()
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={cx('toast', `toast-${t.kind}`)} role={t.kind === 'err' ? 'alert' : 'status'}>
          {t.kind === 'ok' ? <CheckCircle2 size={18} /> : t.kind === 'err' ? <AlertTriangle size={18} /> : <Info size={18} />}
          <span>{t.text}</span>
          {t.kind === 'err' && dismiss && <button type="button" className="toast-x" aria-label="Dismiss" onClick={() => dismiss(t.id)} data-testid="toast-dismiss">×</button>}
        </div>
      ))}
    </div>
  )
}

export function Section({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && <div className="card-head">{title && <h3>{typeof title === 'string' ? t(title) : title}</h3>}<div className="card-actions">{actions}</div></div>}
      {children}
    </section>
  )
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return <dl className="kv">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}

export interface Step { label: string; sub?: ReactNode; state: 'done' | 'current' | 'todo'
  /** Opens the step's document (a link); here: the document on screen. */
  onClick?: () => void; here?: boolean; testid?: string }
/** Horizontal status tracker for documents. */
export function DocStepper({ steps }: { steps: Step[] }) {
  return (
    <ol className="doc-steps" aria-label="Document progress" data-testid="doc-steps">
      {steps.map((s, i) => (
        <li key={s.label} className={`ds-${s.state}${s.here ? ' ds-here' : ''}`} aria-current={s.state === 'current' ? 'step' : undefined} data-testid={s.testid}>
          <span className="ds-dot" aria-hidden>{s.state === 'done' ? '✓' : i + 1}</span>
          {s.onClick && !s.here ? <button type="button" className="ds-text ds-link" onClick={s.onClick} title={`Open the ${s.label.toLowerCase()}`}><b>{s.label}</b>{s.sub && <small>{s.sub}</small>}</button>
            : <span className="ds-text"><b>{s.label}</b>{s.sub && <small>{s.sub}</small>}</span>}
        </li>
      ))}
    </ol>
  )
}
export function AsideBlock({ title, children }: { title: string; children: ReactNode }) {
  return <section className="aside-block"><h4>{title}</h4>{children}</section>
}
export function AsideRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="aside-row"><span>{label}</span><b>{children}</b></div>
}
