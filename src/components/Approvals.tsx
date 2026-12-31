import { useEffect, useState } from 'react'
import { CheckCircle2, X, ShieldCheck, History as HistoryIcon } from 'lucide-react'
import { useApp } from '../lib/store'
import { canDecide, decide, historyOf, rulesOf, userName } from '../lib/approvals'
import { Btn, Section, StatusBadge } from './ui'
import { fmtAED, fmtDate } from '../lib/util'
import { historyOnServer, type HistoryKind, type SHistory } from '../lib/server'
import { listComma, t, tCount, tf, tRole } from '../lib/i18n'
import { historyKey, historyMoney, historyStatus, isStatusKey } from '../lib/historyText'
import { companyDay, companyWhen } from '../lib/when'
import type { DrawerSpec } from '../lib/store'

/** The approval request on a document, with Approve / Reject for someone allowed to decide. */
export function ApprovalBox({ approvalId }: { approvalId?: string }) {
  const { idx, act, user, busy } = useApp()
  const [note, setNote] = useState('')
  const a = idx.data.approvals.find(x => x.id === approvalId)
  if (!a) return null
  const mine = canDecide(idx.data, a, user)
  const who = rulesOf(idx.data).approverRoles.map(r => idx.data.roles.find(x => x.id === r)?.name ?? r).join(' or ')
  return (
    <div className={`approval-box ${a.status.toLowerCase()}`} data-testid="approval-box">
      <div className="ab-head"><ShieldCheck size={17} aria-hidden /><b>{a.no} · {t(`approval ${a.status === 'Pending' ? 'needed' : a.status.toLowerCase()}`)}</b><StatusBadge status={a.status} /></div>
      <ul className="ab-reasons">{a.reasons.map(r => <li key={r}>{r}</li>)}</ul>
      <p className="small muted">{t('Requested by')} <b>{userName(idx.data, a.requestedBy)}</b> {t('on')} {fmtDate(a.requestedOn)} · {fmtAED(a.amount)}{a.note ? <> · “{a.note}”</> : null}</p>
      {a.status !== 'Pending' && <p className="small">{t(`${a.status} by`)} <b>{userName(idx.data, a.decidedBy)}</b> {t('on')} {fmtDate(a.decidedOn!)}{a.decisionNote ? <> · “{a.decisionNote}”</> : null}</p>}
      {a.status === 'Pending' && (mine
        ? <div className="ab-actions"><input value={note} onChange={e => setNote(e.target.value)} placeholder={t('Note (needed to reject)')} aria-label={t('Approval note')} data-testid="approval-note" />
            <Btn variant="primary" icon={<CheckCircle2 size={15} />} disabled={busy} onClick={() => act(d => decide(d, a.id, user, true, note), `${a.docNo} approved.`)} data-testid="approval-approve">Approve</Btn>
            <Btn variant="ghost" icon={<X size={15} />} disabled={busy} onClick={() => act(d => decide(d, a.id, user, false, note), `${a.docNo} rejected and returned.`)} data-testid="approval-reject">Reject</Btn></div>
        : <p className="small muted">{a.requestedBy === user.id ? tf('Waiting for the {who}. You cannot approve your own request.', { who }) : tf('Waiting for the {who}.', { who })}</p>)}
    </div>
  )
}

/** Who did what, when, on one document. On the server, `kind` names the document so its audit trail is read. */
/** apart: steps on these linked documents are listed on their own, under that document's number, rather than among
 *  this document's own steps (UAT 11 Dec: a bill's history is the bill's, its order's steps are labelled as the order's). */
export function History({ docId, kind, apart }: { docId: string; kind?: HistoryKind; apart?: HistoryKind[] }) {
  const { idx, server } = useApp()
  if (server && kind) return <ServerHistory kind={kind} docId={docId} apart={apart} />
  const rows = historyOf(idx.data, docId)
  if (!rows.length) return null
  return (
    <Section title={<><HistoryIcon size={15} aria-hidden /> {t('History')}</>}>
      <ul className="history" data-testid="history">{rows.map(r => <li key={r.id}><span className="h-when">{companyWhen(r.at, { year: false })}</span>
        <span><b>{t(r.action)}</b>{r.detail ? <span className="muted"> · {r.detail}</span> : null}</span><span className="h-who">{userName(idx.data, r.userId)} <span className="muted">({tRole(idx.data.roles.find(x => x.id === r.roleId)?.name)})</span></span></li>)}</ul>
    </Section>
  )
}

const ACTION: Record<string, string> = {
  create: 'Created', post: 'Posted', update: 'Changed', confirm: 'Confirmed', invoice: 'Invoiced', deliver: 'Delivered', credit: 'Credit note raised',
  convert: 'Converted to a sales order', lost: 'Marked lost', lose: 'Marked lost', cancel: 'Cancelled', close: 'Closed', reopen: 'Reopened', approve: 'Approved', reject: 'Rejected',
  pay: 'Paid', receive: 'Received', dispatch: 'Dispatched', attach: 'Supporting document added', detach: 'Supporting document removed',
  apply_advance: 'Advance applied', credit_release: 'Released from credit hold', risk_override: 'Sold despite the credit risk', award: 'Awarded', quote: 'Quoted', add_supplier: 'Supplier added', open: 'Opened',
  settle: 'Settled', docs: 'Documents received', stage: 'Stage changed', transfer: 'Transfer raised', recalc: 'Recalculated', export_sif: 'WPS salary file exported',
  submit: 'Submitted', sent: 'Sent to customer', email: 'Emailed', whatsapp: 'Sent on WhatsApp', whatsapp_opened: 'Opened in WhatsApp to send', whatsapp_failed: 'WhatsApp did not deliver it',
  discard: 'Discarded', decide: 'Decided', return: 'Returned', hold: 'Put on hold', release: 'Released',
  'draft.save': 'Saved as draft', 'draft.edit': 'Draft changed', 'draft.delete': 'Draft deleted', 'draft.submit': 'Submitted', 'draft.submit_refused': 'Submit refused, kept as draft', amend: 'Amended',
  start: 'Started', wait: 'Waiting for customer', resume: 'Continued', resolve: 'Resolved', visit: 'Service call made', hand_over: 'Given to someone else', schedule: 'Scheduled', log: 'Logged', complete: 'Marked done', status: 'Status changed', merge: 'Merged',
  approval_request: 'Sent for approval', send_back: 'Sent back for revision', approval_cancel: 'Approval request cancelled', publish: 'Published', retire: 'Retired',
  make_default: 'Made default', request_materials: 'Materials requested', produce: 'Produced', send: 'Materials sent', bill: 'Billed',
  freeze: 'Frozen', unlock: 'Unlocked', ask_unlock: 'Asked to unlock', decline_unlock: 'Kept frozen',
}
const DOC_LABEL: Record<HistoryKind, string> = {
  sales_invoice: 'invoice', sales_order: 'sales order', quotation: 'quotation', credit_note: 'credit note', customer_receipt: 'receipt', enquiry: 'enquiry', deal: 'deal', lead: 'lead', activity: 'activity', ticket: 'complaint',
  purchase_order: 'purchase order', purchase_bill: 'bill', supplier_payment: 'payment', purchase_return: 'purchase return', transfer: 'transfer', adjustment: 'stock entry',
  journal: 'journal', contra: 'set-off', pdc: 'cheque', material_request: 'material request', rfq: 'request for quotation', letter_of_credit: 'letter of credit', payroll_run: 'payroll', return_request: 'return request', goods_receipt: 'goods receipt', posting_draft: 'draft', bom: 'bill of materials', work_order: 'work order', subcontract_order: 'subcontract order',
}
const DRAWER: Partial<Record<HistoryKind, (id: string) => DrawerSpec>> = {
  sales_invoice: id => ({ kind: 'invoice', id }), sales_order: id => ({ kind: 'so', id }), quotation: id => ({ kind: 'quote', id }), credit_note: id => ({ kind: 'srn', id }),
  customer_receipt: id => ({ kind: 'payment', id }), supplier_payment: id => ({ kind: 'payment', id }), enquiry: id => ({ kind: 'enquiry', id }), deal: id => ({ kind: 'deal', id }), lead: id => ({ kind: 'lead', id }),
  purchase_order: id => ({ kind: 'po', id }), purchase_bill: id => ({ kind: 'bill', id }), purchase_return: id => ({ kind: 'prn', id }), transfer: id => ({ kind: 'transfer', id }),
  adjustment: id => ({ kind: 'ste', id }), journal: id => ({ kind: 'journal', id }), pdc: id => ({ kind: 'pdc', id }), material_request: id => ({ kind: 'mr', id }), rfq: id => ({ kind: 'rfq', id }),
  payroll_run: id => ({ kind: 'payroll', id }), return_request: id => ({ kind: 'retreq', id }), goods_receipt: id => ({ kind: 'grn', id }),
  bom: id => ({ kind: 'bom', id }), work_order: id => ({ kind: 'wo', id }),
}
const actionLabel = (a: string) => t(ACTION[a] ?? a.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()))
// round 8: field names and status codes in words (lib/historyText): "To warehouse", "Dispatched → Partly received"
const words = (k: string) => t(historyKey(k))
const show = (v: unknown): string => v == null || v === '' || (Array.isArray(v) && !v.length) ? '—' : Array.isArray(v) ? (v.length && typeof v[0] === 'object' ? tCount(v.length, 'line', 'lines') : v.map(show).join(listComma()))
  : typeof v === 'object' ? Object.entries(v as Record<string, unknown>).map(([k, x]) => `${words(k)} ${show(x)}`).join(listComma()) : typeof v === 'boolean' ? t(v ? 'yes' : 'no') : String(v)
/** What changed: old → new for a value in both, the value for one only in after. Internal ids are left out. */
function changesOf(before: unknown, after: unknown, name: (k: string, v: unknown) => unknown = (_k, v) => v): { key: string; from?: string; to: string }[] {
  const b = before && typeof before === 'object' && !Array.isArray(before) ? before as Record<string, unknown> : {}
  const a = after && typeof after === 'object' && !Array.isArray(after) ? after as Record<string, unknown> : {}
  const out: { key: string; from?: string; to: string }[] = []
  // a value only in before has no recorded new value: left out rather than shown as cleared; the document number is
  // already on the screen or on the link
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (/(^id$|Id$|_id$|^version$|^docNo$)/.test(k) || !(k in a)) continue
    const from = k in b ? show(name(k, b[k])) : undefined, to = show(name(k, a[k]))
    if ((from !== undefined && from === to) || (from === undefined && to === '—')) continue
    out.push({ key: words(k), ...(from !== undefined ? { from } : {}), to })
  }
  return out.slice(0, 8)
}

/** When a step was taken, in Dubai time in both languages: "11 Dec 2026, 10:24"; Arabic screens get the Arabic month. */
const whenOf = (at: string): string => companyWhen(at)
function ServerHistory({ kind, docId, apart }: { kind: HistoryKind; docId: string; apart?: HistoryKind[] }) {
  const { idx, openDrawer } = useApp()
  const [rows, setRows] = useState<SHistory[] | null>(null)
  const [err, setErr] = useState('')
  // read again whenever the books reload (after any step on this or another document)
  useEffect(() => { let live = true; historyOnServer(kind, docId).then(r => { if (live) { setRows(r); setErr('') } }, e => { if (live) { setRows([]); setErr((e as Error).message) } }); return () => { live = false } }, [kind, docId, idx.data])
  const isApart = (r: SHistory) => !!r.fromDoc && !!apart?.includes(r.fromDoc.kind)
  const all = rows ? [...rows].reverse() : null
  const list = all ? all.filter(r => !isApart(r)) : null
  // the linked documents' steps, one group per document (for a bill: its purchase order)
  const groups = new Map<string, { kind: HistoryKind; id: string; docNo: string; rows: SHistory[] }>()
  for (const r of all ?? []) if (isApart(r)) { const k = `${r.fromDoc!.kind}:${r.fromDoc!.id}`; groups.set(k, { ...r.fromDoc!, rows: [...(groups.get(k)?.rows ?? []), r] }) }
  return (
    <Section title={<><HistoryIcon size={15} aria-hidden /> {t('History · who did what')}{list ? <span className="muted small"> ({list.length})</span> : null}</>} className="doc-history">
      {list && !err && list.length > 0 && <HistoryRows list={list} kind={kind} />}
      {!list ? <p className="small muted">{t('Loading…')}</p> : err ? <p className="small muted" data-testid="history-error">{err}</p> : !list.length ? <p className="small muted" data-testid="history-empty">{t('Nothing recorded yet.')}</p> : null}
      {!err && [...groups.values()].map(g => { const open = DRAWER[g.kind]
        return <div key={`${g.kind}:${g.id}`} className="history-apart" data-testid={`history-apart-${g.kind}`}>
          <p className="small muted" style={{ margin: '10px 0 4px' }}>{g.kind === 'purchase_order' ? t('Steps on the purchase order') : `${t('Steps on the')} ${DOC_LABEL[g.kind]}`} {open ? <button className="link" onClick={() => openDrawer(open(g.id))} data-testid="history-apart-doc">{g.docNo}</button> : g.docNo}</p>
          <HistoryRows list={g.rows} kind={kind} testid="history-apart-rows" /></div> })}
    </Section>
  )
}

function HistoryRows({ list, kind, testid = 'history' }: { list: SHistory[]; kind?: HistoryKind; testid?: string }) {
  const { idx, openDrawer } = useApp()
  return <ul className="history" data-testid={testid}>{list.map((r, i) => {
          // round 9: a transfer's statuses read as its badge does, and its value as money (lib/historyText)
          const dk = r.fromDoc?.kind ?? kind
          const ch = changesOf(r.before, r.after, (k, v0) => { const v = historyMoney(dk, k, v0); return (/^(wh|fromWh|toWh|returnWh)$/.test(k) && typeof v === 'string' ? idx.whs.get(v)?.name ?? v
            // usability audit 9 Dec: supplier and customer codes read as names, and 23.0000 as 23.00
            : k === 'suppliers' && Array.isArray(v) ? v.map(x => typeof x === 'string' ? idx.suppliers.get(x)?.name ?? x : x)
            : k === 'customers' && Array.isArray(v) ? v.map(x => typeof x === 'string' ? idx.customers.get(x)?.name ?? x : x)
            : typeof v === 'string' && /^-?\d+\.\d{3,}$/.test(v) ? v.replace(/(\.\d\d\d*?)0+$/, '$1')
            : isStatusKey(k) && typeof v === 'string' ? historyStatus(dk, v) : v) }), open = r.fromDoc && DRAWER[r.fromDoc.kind]
          return <li key={i} data-testid="history-row" data-action={r.action}>
            <span className="h-when">{r.dateOnly ? fmtDate(companyDay(r.at)) : whenOf(r.at)}</span>
            <span><b>{actionLabel(r.action)}</b>{r.fromDoc ? <span className="muted"> · {t(DOC_LABEL[r.fromDoc.kind])} {open ? <button className="link" onClick={() => openDrawer(open(r.fromDoc!.id))} data-testid="history-doc">{r.fromDoc.docNo}</button> : r.fromDoc.docNo}</span> : null}
              {ch.length > 0 && <span className="h-changes">{ch.map(c => <span key={c.key}><span className="muted">{c.key}:</span> {c.from !== undefined ? <><s className="muted">{c.from}</s> → </> : null}<b>{c.to}</b></span>)}</span>}</span>
            <span className="h-who">{r.userName ?? t('System')}{r.roleName ? <span className="muted"> ({tRole(r.roleName)})</span> : null}</span></li>
        })}</ul>
}
