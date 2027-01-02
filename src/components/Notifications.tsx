import { focusNotes, openNoted } from '../lib/docNotes'
import { opensWaiting } from '../lib/openDoc'
import { ls } from '../lib/tenants'
import { showConversation } from '../lib/crmMessages'
import { showReceivedEInvoices } from '../lib/einvReceived'
import { Art } from './Art'
import { t, tf, tAttr } from '../lib/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Bell, Lock, PackageSearch, Truck, Clock, Wallet, Trophy, CalendarClock, IdCard, Plane, Banknote, Receipt } from 'lucide-react'
import { docAlerts, monthOf } from '../lib/hr'
import { billBalance, monthName } from '../lib/accounting'
import { useApp, type Route } from '../lib/store'
import { invoiceBalance, lowStock, whInScope, dealValue } from '../lib/engine'
import { onOrderQty } from '../lib/onorder'
import { daysBetween, fmtAED, today } from '../lib/util'
import { approvalTarget, pendingFor, userName } from '../lib/approvals'
import { ShieldCheck } from 'lucide-react'
import { isMaster, notificationsOnServer, readNotificationsOnServer, showTodos, type Note as ServerNote, type MasterKind, type ProcRecordType } from '../lib/process'
import { smartAlertsOnServer, focusAlert, type SmartAlert } from '../lib/assistServer'
import { TrendingDown, Percent, Hourglass, UserX } from 'lucide-react'

interface Note { id: string; icon: React.ReactNode; tone: string; title: string; detail: string; go: () => void; /** a notification kept on the server: read or not is the server's word */ srvRead?: boolean }
const PROC_DRAWER: Record<Exclude<ProcRecordType, 'payroll' | 'commission' | MasterKind>, 'quote' | 'so' | 'po' | 'transfer' | 'retreq' | 'mr'> = { material_request: 'mr', quotation: 'quote', sales_order: 'so', purchase_order: 'po', transfer: 'transfer', sales_return: 'retreq', purchase_return: 'retreq' }
const SEEN = 'qanat.seenAlerts'
/** Smart alerts the bell lists (overdue invoices, overdue bills and low stock are listed one by one already). */
const BELL_RULES = new Set(['latePayers', 'slowStock', 'unusualExpenses', 'lowMargin', 'cashFlow',
  // 26 Dec: every expiry date, and the records with none
  'licenceExpiry', 'staffDocs', 'batchExpiry', 'quoteExpiry', 'lcExpiry', 'missingExpiry'])
const SMART_ICON: Record<string, React.ReactNode> = { latePayers: <UserX size={16} />, slowStock: <Hourglass size={16} />, unusualExpenses: <TrendingDown size={16} />, lowMargin: <Percent size={16} />, cashFlow: <Banknote size={16} />,
  staffDocs: <IdCard size={16} />, licenceExpiry: <CalendarClock size={16} />, batchExpiry: <CalendarClock size={16} />, quoteExpiry: <CalendarClock size={16} />, lcExpiry: <CalendarClock size={16} />, missingExpiry: <CalendarClock size={16} /> }

/** Alerts worked out from the records, filtered by what the signed-in role may see. */
export function Notifications() {
  const { idx, prefs, can, navigate, openDrawer, setReportState, user, server } = useApp()
  // Process Setup (server): approval requests, decisions and step notifications sent to this user; read again when the books reload and every minute
  const [srv, setSrv] = useState<ServerNote[]>([])
  useEffect(() => {
    if (!server) return
    let live = true
    const load = () => { notificationsOnServer().then(r => { if (live) setSrv(r.rows) }, () => undefined) }
    load(); const t = setInterval(load, 60000)
    return () => { live = false; clearInterval(t) }
  }, [server, idx.data])
  // Smart alerts (15 Dec): the kinds this list does not already show one by one, as one line each that opens PROfixs Assist
  const [smart, setSmart] = useState<SmartAlert[]>([])
  useEffect(() => {
    if (!server) return
    let live = true
    const load = () => { smartAlertsOnServer(prefs.branch).then(r => { if (live) setSmart(r.alerts.filter(a => BELL_RULES.has(a.id))) }, () => undefined) }
    load(); const t = setInterval(load, 300000)
    return () => { live = false; clearInterval(t) }
  }, [server, idx.data, prefs.branch])
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState<string[]>(() => { try { return JSON.parse(ls.get(SEEN) || '[]') } catch { return [] } })
  const ref = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])
  const report = (page: string) => { setReportState(page, s => ({ ...s, filters: { ...s.filters, segment: null }, viewId: null })); navigate({ module: 'reports', page } as Route) }
  const notes = useMemo(() => {
    const t = today(), out: Note[] = []
    for (const s of srv) out.push({ id: `srv-${s.id}`, icon: <ShieldCheck size={16} />, tone: 'blue', title: s.title, detail: s.body, srvRead: s.read, go: () => {
      void readNotificationsOnServer([s.id]).then(() => setSrv(x => x.map(y => y.id === s.id ? { ...y, read: true } : y)), () => undefined)
      // a colleague named this user in a note: the document opens with its notes open
      if (s.event === 'note.mention' && s.docType && s.docId) {
        const to = openNoted(idx.data, s.docType, s.docId)
        if (to) { focusNotes(s.docType, s.docId); if ('drawer' in to) openDrawer(to.drawer); else { navigate(to.route); window.dispatchEvent(new Event('profix-notes')) } }
        return
      }
      // a customer or a lead wrote: the conversation with them
      if (s.event === 'crm.message') { navigate({ module: 'crm', page: 'conversations' } as Route); showConversation(s.docType && s.docId ? `${s.docType}:${s.docId}` : null); return }
      // payroll has no panel of its own: who decides goes to My Tasks, who prepared it to the Payroll screen
      // a customer, supplier or item: My Tasks shows what is new or changed, and opens the record from there
      // a frozen customer somebody asked to unlock, or the answer: the customer's own page says it and has the buttons
      if (/^customer\.unlock\./.test(s.event) && s.docId) { openDrawer({ kind: 'party', type: 'customers', id: s.docId }); return }
      if (s.docType && isMaster(s.docType)) { navigate({ module: 'reports', page: 'approvals' } as Route); return }
      if (s.event === 'hr.appraisal') { navigate({ module: 'reports', page: 'approvals' } as Route); return }
      if (s.docType === 'payroll') { navigate((/^approval\.(approved|rejected|sent_back)$/.test(s.event) ? { module: 'hr', page: 'payroll' } : { module: 'reports', page: 'approvals' }) as Route); return }
      if (s.docType === 'commission') { navigate((/^approval\.(approved|rejected|sent_back)$/.test(s.event) ? { module: 'sales', page: 'commission-approvals' } : { module: 'reports', page: 'approvals' }) as Route); return }
      // an activity to do, or a colleague's overdue ones: My Work shows them
      // e-invoicing (25 Dec): a document's own screen for one that was rejected or not sent; the Received tab for suppliers' ones
      if (s.event === 'einvoice.received') { navigate({ module: 'finance', page: 'einvoicing' } as Route); showReceivedEInvoices(); return }
      if (/^einvoice\./.test(s.event) && s.docId) { openDrawer({ kind: s.docType === 'credit_note' ? 'srn' : 'invoice', id: s.docId }); return }
      if (s.event === 'crm.reminder') { navigate({ module: 'crm', page: 'my-work' } as Route); return }
      // an automatic message of the CRM: the lead, deal, quotation or invoice it is about
      if (s.event === 'crm.told') { const to = s.docType && s.docId ? opensWaiting(idx.data, { type: s.docType, id: s.docId }) : null; if (to) openDrawer(to); else navigate({ module: 'crm', page: 'my-work' } as Route); return }
      // a complaint given to someone, or past its time
      if (s.docType === 'crm_ticket' && s.docId && s.event !== 'task.made') { openDrawer({ kind: 'ticket', id: s.docId }); return }
      if (s.event === 'crm.overdue') { navigate({ module: 'crm', page: 'activities' } as Route); return }
      const kind = s.docType && s.docId ? PROC_DRAWER[s.docType as Exclude<ProcRecordType, 'payroll' | 'commission' | MasterKind>] ?? 'posting-draft' : undefined
      if (kind && s.docId) openDrawer({ kind, id: s.docId }); else if (s.event === 'task.made') { showTodos(); navigate({ module: 'reports', page: 'approvals' } as Route) } else if (s.event === 'setup.scheduled') navigate({ module: 'settings', page: 'process' } as Route); else navigate({ module: 'reports', page: 'approvals' } as Route) } })
    for (const a of smart) out.push({ id: `smart-${a.id}-${a.count}-${a.amount ?? ''}`, icon: SMART_ICON[a.id] ?? <Bell size={16} />, tone: a.severity === 'high' ? 'red' : a.severity === 'medium' ? 'amber' : 'blue',
      title: a.title, detail: a.detail, go: () => {
        // a role with no Reports cannot open PROfixs Assist: the list behind the alert opens instead
        if (!can('reports', 'view') && a.report) return navigate(a.report as Route)
        focusAlert(a.id); navigate({ module: 'reports', page: 'assist' } as Route) } })
    const whs = new Set(whInScope(idx, prefs.branch, 'all').map(w => w.id))
    for (const a of pendingFor(idx.data, user)) out.push({ id: `apr-${a.id}`, icon: <ShieldCheck size={16} />, tone: 'blue', title: `${a.docNo} needs your approval`, detail: `${userName(idx.data, a.requestedBy)} · ${a.reasons[0]}`, go: () => openDrawer(approvalTarget(a)) })
    if (!srv.length && (can('finance', 'post') || can('settings', 'create'))) for (const c of idx.data.customers) if (c.unlockAsk)
      out.push({ id: `unlock-${c.id}-${c.unlockAsk.on}`, icon: <Lock size={16} />, tone: 'red', title: tf('Unlock {name}?', { name: c.name }), detail: `${userName(idx.data, c.unlockAsk.by)}: ${c.unlockAsk.reason}`, go: () => openDrawer({ kind: 'party', type: 'customers', id: c.id }) })
    if (can('inventory', 'view')) {
      for (const l of lowStock(idx, whs)) out.push({ id: `low-${l.sku}-${l.wh}`, icon: <PackageSearch size={16} />, tone: 'red', title: `${idx.items.get(l.sku)?.name ? `${idx.items.get(l.sku)!.name} (${l.sku})` : l.sku} low at ${idx.whs.get(l.wh)?.name.replace(' Warehouse', '')}`, detail: `${l.available} available, reorder level ${l.reorder}${onOrderQty(idx.data, l.sku, l.wh) ? `, ${onOrderQty(idx.data, l.sku, l.wh)} on order` : ''}`, go: () => report('low-stock') })
      for (const tr of idx.data.transfers) if (tr.dispatch && tr.status !== 'Received' && (whs.has(tr.toWh) || whs.has(tr.fromWh)) && daysBetween(tr.dispatch.date, t) >= 2)
        out.push({ id: `trf-${tr.id}-${tr.receipts.length}`, icon: <Truck size={16} />, tone: 'blue', title: `${tr.no} still in transit`, detail: `Dispatched ${daysBetween(tr.dispatch.date, t)} days ago to ${idx.whs.get(tr.toWh)?.name}`, go: () => openDrawer({ kind: 'transfer', id: tr.id }) })
    }
    if (can('procurement', 'view')) for (const po of idx.data.pos) if (!po.draft && po.status !== 'Received' && po.expected < t && whs.has(po.wh))
      out.push({ id: `po-${po.id}`, icon: <Clock size={16} />, tone: 'amber', title: `${po.no} is ${daysBetween(po.expected, t)} days late`, detail: idx.suppliers.get(po.supplierId)?.name ?? '', go: () => openDrawer({ kind: 'po', id: po.id }) })
    if (can('finance', 'view')) for (const i of idx.data.invoices) if ((prefs.branch === 'all' || i.branchId === prefs.branch) && invoiceBalance(i) > 0 && daysBetween(i.dueDate, t) > 60)
      out.push({ id: `inv-${i.id}`, icon: <Wallet size={16} />, tone: 'amber', title: `${i.no} over 60 days past due`, detail: `${idx.customers.get(i.customerId)?.name} · ${fmtAED(invoiceBalance(i))}`, go: () => openDrawer({ kind: 'invoice', id: i.id }) })
    if (can('crm', 'view')) for (const d of idx.data.deals) {
      if (d.stage === 'Won' && !d.soId) out.push({ id: `won-${d.id}`, icon: <Trophy size={16} />, tone: 'teal', title: `${d.no} won, no sales order yet`, detail: `${idx.customers.get(d.customerId)?.name} · ${fmtAED(dealValue(d))}`, go: () => openDrawer({ kind: 'deal', id: d.id }) })
      else if (!['Won', 'Lost'].includes(d.stage) && d.expectedClose < t) out.push({ id: `late-${d.id}`, icon: <CalendarClock size={16} />, tone: 'amber', title: `${d.no} past expected close`, detail: `${d.title} · ${d.stage}`, go: () => openDrawer({ kind: 'deal', id: d.id }) })
    }
    if (can('hr', 'view')) {
      for (const a of docAlerts(idx.data, t, 30)) out.push({ id: `doc-${a.emp.id}-${a.doc}-${a.date}`, icon: <IdCard size={16} />, tone: a.days < 0 ? 'red' : 'amber', title: `${a.emp.name}: ${a.doc} ${a.days < 0 ? 'expired' : `expires in ${a.days} days`}`, detail: `${a.emp.designation} · ${a.date}`, go: () => openDrawer({ kind: 'employee', id: a.emp.id }) })
      for (const l of idx.data.leaves) if (l.status === 'Requested') out.push({ id: `leave-${l.id}`, icon: <Plane size={16} />, tone: 'blue', title: `${idx.data.employees.find(e => e.id === l.empId)?.name} requested ${l.days} days ${l.type.toLowerCase()} leave`, detail: `${l.from} to ${l.to}`, go: () => navigate({ module: 'hr', page: 'leave' }) })
      const m = monthOf(t)
      const run = idx.data.payrolls.find(r => r.month === m)
      if ((!run || run.status !== 'Paid') && Number(t.slice(8, 10)) >= 20) out.push({ id: `payroll-${m}-${run?.status ?? 'none'}`, icon: <Banknote size={16} />, tone: 'teal', title: `Payroll for ${monthName(m)} ${!run ? 'not run yet' : run.status === 'Draft' ? 'waiting for approval' : 'approved, not paid'}`, detail: 'Salaries are due by month end under WPS', go: () => run ? openDrawer({ kind: 'payroll', id: run.id }) : navigate({ module: 'hr', page: 'payroll' }) })
    }
    if (can('finance', 'view')) for (const b of idx.data.bills) if (billBalance(b) > 0 && b.dueDate < t)
      out.push({ id: `bill-${b.id}`, icon: <Receipt size={16} />, tone: 'amber', title: `${b.no} overdue to supplier`, detail: `${idx.suppliers.get(b.supplierId)?.name} · ${fmtAED(billBalance(b))}`, go: () => openDrawer({ kind: 'bill', id: b.id }) })
    return out
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, prefs.branch, can, user, srv, smart])
  const isRead = (n: Note) => n.srvRead ?? seen.includes(n.id)
  const unread = notes.filter(n => !isRead(n)).length
  const markAll = () => { const ids = notes.map(n => n.id); setSeen(ids); if (srv.some(s => !s.read)) void readNotificationsOnServer().then(() => setSrv(x => x.map(y => ({ ...y, read: true }))), () => undefined); try { ls.set(SEEN, JSON.stringify(ids)) } catch { /* ignore */ } }
  // the button's name is the words and number on it (on a narrow screen the word is hidden, the name keeps it); the exact
  // unread count and what opens are its description (QA-A11Y-004)
  const label = t('Alerts'), count = unread > 99 ? '99+' : String(unread)
  const about = unread ? tf('Notifications: {n} unread', { n: unread }) : t('Notifications: none unread')
  return (
    <div className="notif" ref={ref}>
      <button ref={btn} className="btn btn-ghost layout-toggle notif-btn" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={unread > 0 ? `${label} ${count}` : label} title={about} data-testid="notif-btn">
        <Bell size={18} /><span className="hide-sm">{label}</span>{unread > 0 && <> <span className="notif-count" data-testid="notif-count">{count}</span></>}
      </button>
      {open && (
        <div className="notif-pop" role="dialog" aria-label={tAttr('Notifications')}>
          <div className="notif-head"><b>{t('Notifications')}</b><span className="muted small">{notes.length} alert{notes.length === 1 ? '' : 's'}</span>{unread > 0 && <button className="link small" onClick={markAll} data-testid="notif-read">{t('Mark all as read')}</button>}</div>
          {notes.length === 0 ? <div className="notif-empty"><Art name="bell" size={110} /><p className="muted">Nothing needs attention.</p></div> : (
            <ul>{notes.slice(0, 30).map(n => (
              <li key={n.id} className={isRead(n) ? 'read' : ''} data-testid={n.srvRead !== undefined ? 'notif-proc' : undefined}>
                <button onClick={() => { setOpen(false); n.go() }}><span className={`notif-ic nt-${n.tone}`}>{n.icon}</span><span className="notif-text"><b>{n.title}</b><small>{n.detail}</small></span></button>
              </li>))}</ul>
          )}
        </div>
      )}
    </div>
  )
}
