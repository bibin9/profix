import { useState } from 'react'
import { useOnReportBar } from '../lib/exportActions'
import { usePageExport } from '../lib/exportActions'
import { useApp } from '../lib/store'
import { approvalKindLabel, approvalTarget, canDecide, rulesOf, userName } from '../lib/approvals'
import { DataTable, type Row } from '../components/DataTable'
import { PageHeader, StatusBadge, EmptyState } from '../components/ui'
import { downloadText, fmtAED } from '../lib/util'
import { ServerApprovals } from './ProcessApprovals'
import { ServerAuditLog } from './AuditLogServer'
import { SERVER } from '../lib/server'
import { companyWhen } from '../lib/when'
import { t as tr, tCount, tf } from '../lib/i18n'

/** My Tasks (Approvals until 22 Dec): one inbox for everything waiting on a manager, plus the user's own requests. */
export function ApprovalsPage() {
  const { idx, user, openDrawer, server } = useApp()
  const r = rulesOf(idx.data)
  const approver = r.approverRoles.includes(user.roleId)
  const [tab, setTab] = useState(approver ? 'Waiting for me' : 'My requests')
  const all = [...idx.data.approvals].reverse()
  const pick = tab === 'Waiting for me' ? all.filter(a => canDecide(idx.data, a, user)) : tab === 'My requests' ? all.filter(a => a.requestedBy === user.id) : all
  const rows: Row[] = pick.map(a => ({ _id: a.id, no: a.no, doc: a.docNo, kind: approvalKindLabel(a), amount: a.amount, reason: a.reasons.join('; '), by: userName(idx.data, a.requestedBy), on: a.requestedOn, status: a.status, decided: a.decidedBy ? `${userName(idx.data, a.decidedBy)} · ${a.decidedOn}` : '', _a: a }))
  const open = (row: Row) => { const a = idx.data.approvals.find(x => x.id === row._id)!; openDrawer(approvalTarget(a)) }
  return (
    <div>
      <PageHeader title="My Tasks" subtitle={<span className="muted">{server ? tr('Every approval in one list. Decide what waits for you, follow what you sent, and correct what came back, all from this screen.') : tf("Discounts above a salesperson's limit, prices under {pct}% margin and purchase orders above {amount} wait here for the {roles}. Nobody approves their own request.", { pct: r.minMarginPct, amount: fmtAED(r.poAbove), roles: r.approverRoles.map(x => idx.data.roles.find(y => y.id === x)?.name).join(` ${tr('or')} `) })}</span>} />
      {server && <ServerApprovals />}
      {server && all.length === 0 ? null : <>
      <div className="toolbar slim"><div className="seg" role="tablist">{[...(approver ? ['Waiting for me'] : []), 'My requests', 'All'].map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)} data-testid={`apr-tab-${o.split(' ')[0].toLowerCase()}`}>{o}{o === 'Waiting for me' ? ` (${all.filter(a => canDecide(idx.data, a, user)).length})` : ''}</button>)}</div></div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={open} empty={<EmptyState title="Nothing waiting">No approval requests here.</EmptyState>}
        cols={[{ key: 'no', label: 'Request' }, { key: 'doc', label: 'Document' }, { key: 'kind', label: 'Type' }, { key: 'amount', label: 'Value', type: 'aed' }, { key: 'reason', label: 'Why it needs approval' }, { key: 'by', label: 'Requested by' }, { key: 'on', label: 'On', type: 'date' }, { key: 'status', label: 'Status', render: x => <StatusBadge status={x.status} /> }, { key: 'decided', label: 'Decided' }]} /></div>
      </>}
    </div>
  )
}

/** The Audit Log: on the server it reads the server's trail (report step 1, 20 Dec); the offline demo keeps its own list. */
export function AuditLog() {
  return SERVER ? <ServerAuditLog /> : <LocalAuditLog />
}

/** Every recorded action, newest first, filterable by user (the offline demo's own list). */
function LocalAuditLog() {
  const onBar = useOnReportBar()
  const { idx, openDrawer } = useApp()
  const [who, setWho] = useState('')
  const rows: Row[] = [...idx.data.audit].sort((a, b) => (a.at < b.at ? 1 : -1)).filter(a => !who || a.userId === who).map(a => ({
    _id: a.id, at: companyWhen(a.at), user: userName(idx.data, a.userId), role: idx.data.roles.find(r => r.id === a.roleId)?.name ?? '', doc: a.docNo, action: a.action, detail: a.detail ?? '', _doc: a.docId }))
  const openDoc = (r: Row) => {
    const id = String(r._doc)
    if (idx.data.quotations.some(q => q.id === id)) openDrawer({ kind: 'quote', id })
    else if (idx.data.pos.some(q => q.id === id)) openDrawer({ kind: 'po', id })
    else if (idx.data.salesOrders.some(q => q.id === id)) openDrawer({ kind: 'so', id })
    else if (idx.data.enquiries.some(q => q.id === id)) openDrawer({ kind: 'enquiry', id })
    else if (idx.data.materialRequests.some(q => q.id === id)) openDrawer({ kind: 'mr', id })
    else if (idx.data.rfqs.some(q => q.id === id)) openDrawer({ kind: 'rfq', id })
    else if (idx.data.purchaseReturns.some(q => q.id === id)) openDrawer({ kind: 'prn', id })
    else if (idx.data.bills.some(q => q.id === id)) openDrawer({ kind: 'bill', id })
    else if ((idx.data.salesReturns ?? []).some(q => q.id === id)) openDrawer({ kind: 'srn', id })
    else if (idx.data.invoices.some(q => q.id === id)) openDrawer({ kind: 'invoice', id })
  }
  const csv = () => downloadText('audit-log.csv', ['When,User,Role,Document,Action,Detail', ...rows.map(r => [r.at, r.user, r.role, r.doc, r.action, r.detail].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n'), 'text/csv')
  const exportBtn = usePageExport({ own: { csv }, allow: true, onBar, testid: 'audit-export' })
  return (
    <div>
      <PageHeader title="Audit Log" subtitle={<span className="muted">Who did what and when, with the role they acted in. Each document also shows its own history.</span>}
        actions={exportBtn ?? undefined} />
      <div className="toolbar slim"><label className="tf"><span>User</span><select value={who} onChange={e => setWho(e.target.value)} data-testid="audit-user"><option value="">{tr('Everyone')}</option>{idx.data.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label><span className="chips-count">{tCount(rows.length, 'entry', 'entries')}</span></div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={openDoc} empty={<EmptyState title="No activity yet">Actions on enquiries, quotations, orders and purchase orders appear here.</EmptyState>}
        cols={[{ key: 'at', label: 'When' }, { key: 'user', label: 'User' }, { key: 'role', label: 'Role' }, { key: 'doc', label: 'Document' }, { key: 'action', label: 'Action' }, { key: 'detail', label: 'Detail' }]} /></div>
    </div>
  )
}
