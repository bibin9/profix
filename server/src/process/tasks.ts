import type { Tx } from '../db.js'
import { can, canBranch, isScreenBased, notFound, screenCan, screenOfPath, type Principal } from '../access.js'
import { today } from '../stock.js'
import * as proc from './engine.js'
import { mrActions } from '../routes/procurement.js'
import { transferActions } from '../routes/inventory.js'
import { claimActions } from '../routes/claims.js'
import { leaveActions, runActions, payrollHolds } from '../routes/hr.js'
import { rights, sheetActions as commissionActions } from '../commission/service.js'
import { sheetActions } from '../routes/hrtime.js'
import { estimateActions, MIN_MARGIN } from '../routes/estimates.js'
import { GATES, isMaster, type MasterKind } from './model.js'
import { changeView, loadChange } from './masters.js'

/* My Tasks: one list of everything that waits for a decision. It joins the approvals of Workflow Studio (the engine's
   requests) with the documents that carry an approval step of their own: material requests, stock transfer requests,
   expense claims, leave, payroll, site musters and estimates. It only reads. Who may decide is asked of each module's
   own rule, and a decision goes to that module's own endpoint, so nothing about those approvals changes here. */

export const BOXES = ['mine', 'sent', 'returned', 'done', 'all'] as const
export type Box = typeof BOXES[number]
export const MODULE_TASKS = ['material_request', 'transfer_request', 'expense_claim', 'leave', 'payroll', 'muster', 'estimate', 'commission'] as const
export type ModuleTask = typeof MODULE_TASKS[number]

type EngineRow = Awaited<ReturnType<typeof proc.inbox>>[number]
type Status = 'pending' | 'approved' | 'rejected' | 'sent_back' | 'cancelled'
export type TaskRow = Omit<EngineRow, 'docType' | 'amount' | 'rule' | 'status' | 'bulk'> & {
  /** may be approved together with others */ bulk?: boolean
  /** workflow: a request of Workflow Studio, decided through /approvals. module: decided through the module's own steps. */
  source: 'workflow' | 'module'
  docType: EngineRow['docType'] | ModuleTask
  amount: string | null
  rule: string | null
  status: Status
  overdue: boolean
}

/** What every module's query gives back, one row per document that has been sent for a decision. */
interface Raw { id: string; no: string; branchId: string | null; branchName: string | null; otherBranch?: string | null; party: string; amount: string | null; by: string | null; byName: string | null; at: string
  state: string; decidedBy: string | null; decidedByName: string | null; decidedAt: string | null; note: string | null; due: string | null; x: Record<string, string | number | null> }

interface Provider {
  doc: string
  /** The API path whose screen a screen-based role needs. */
  path: string
  view: (p: Principal) => boolean
  sql: string
  pending: string
  rejected?: string
  actions: (p: Principal, r: Raw) => string[]
  reasons: (r: Raw) => string[]
  waitingFor: (r: Raw) => string
}

const iso = (col: string) => `to_char(${col} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')`
const day = (col: string) => `to_char(${col},'YYYY-MM-DD')`
const user = (alias: string, col: string) => `LEFT JOIN app_user ${alias} ON ${alias}.company_id=d.company_id AND ${alias}.id=${col}`
const nice = (d: string | number | null | undefined) => d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''
const num = (v: string | number | null | undefined) => Number(v ?? 0).toLocaleString('en-US', { maximumFractionDigits: 3 })
const monthName = (m: string | number | null | undefined) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const count = (v: string | number | null | undefined, one: string, many: string) => `${num(v)} ${Number(v) === 1 ? one : many}`

const PROVIDERS: Record<ModuleTask, Provider> = {
  material_request: {
    doc: 'Material request', path: 'material-requests', view: p => can(p, 'procurement', 'view') || can(p, 'inventory', 'view'), pending: 'Awaiting approval', rejected: 'Rejected',
    sql: `SELECT d.id, d.doc_no AS no, d.branch_id AS "branchId", b.name AS "branchName", w.name AS party, NULL::text AS amount, d.requested_by AS by, u.name AS "byName", ${iso('d.created_at')} AS at, d.status AS state,
                 d.decided_by AS "decidedBy", du.name AS "decidedByName", ${iso('d.decided_at')} AS "decidedAt", d.decide_note AS note, ${day('d.needed_by')} AS due,
                 jsonb_build_object('purpose', d.purpose, 'items', (SELECT count(*) FROM material_request_line l WHERE l.company_id=d.company_id AND l.mr_id=d.id)) AS x
            FROM material_request d JOIN branch b ON b.company_id=d.company_id AND b.id=d.branch_id JOIN warehouse w ON w.company_id=d.company_id AND w.id=d.wh ${user('u', 'd.requested_by')} ${user('du', 'd.decided_by')}
           WHERE d.company_id=$1 AND d.status <> 'Draft'`,
    actions: (p, r) => mrActions(p, { branchId: r.branchId!, status: r.state as 'Approved', requestedBy: r.by }, []),
    reasons: r => [String(r.x.purpose ?? ''), count(r.x.items, 'item', 'items'), `needed by ${nice(r.due)}`],
    waitingFor: () => 'Purchase',
  },
  transfer_request: {
    doc: 'Stock transfer request', path: 'transfers', view: p => can(p, 'inventory', 'view'), pending: 'requested', rejected: 'rejected',
    sql: `SELECT d.id, d.doc_no AS no, f.branch_id AS "branchId", b.name AS "branchName", t.branch_id AS "otherBranch", f.name || ' to ' || t.name AS party, NULL::text AS amount, d.created_by AS by, u.name AS "byName", ${iso('d.created_at')} AS at, d.status AS state,
                 d.decided_by AS "decidedBy", du.name AS "decidedByName", ${iso('d.decided_at')} AS "decidedAt", d.reject_reason AS note, ${day('d.needed_by')} AS due,
                 jsonb_build_object('reason', d.reason, 'to', t.name, 'items', (SELECT string_agg(coalesce(l.requested_qty, l.qty)::float || ' × ' || l.sku, ', ' ORDER BY l.line_no) FROM transfer_line l WHERE l.company_id=d.company_id AND l.transfer_id=d.id)) AS x
            FROM transfer d JOIN warehouse f ON f.company_id=d.company_id AND f.id=d.from_wh JOIN warehouse t ON t.company_id=d.company_id AND t.id=d.to_wh JOIN branch b ON b.company_id=f.company_id AND b.id=f.branch_id
                 ${user('u', 'd.created_by')} ${user('du', 'd.decided_by')}
           WHERE d.company_id=$1 AND d.kind='request' AND (d.status='requested' OR d.decided_at IS NOT NULL)`,
    actions: (p, r) => transferActions(p, { status: r.state, fromBranch: r.branchId!, toBranch: r.otherBranch!, kind: 'request' } as Parameters<typeof transferActions>[1]),
    reasons: r => [`${r.x.to} asks for ${String(r.x.items ?? '').slice(0, 160)}`, ...(r.x.reason ? [String(r.x.reason)] : []), ...(r.due ? [`needed by ${nice(r.due)}`] : [])],
    waitingFor: r => `${r.branchName} (sending branch)`,
  },
  expense_claim: {
    doc: 'Expense claim', path: 'expense-claims', view: p => can(p, 'hr', 'view') || can(p, 'finance', 'view'), pending: 'Submitted', rejected: 'Rejected',
    sql: `SELECT d.id, d.doc_no AS no, d.branch_id AS "branchId", b.name AS "branchName", e.name AS party, d.total::text AS amount, d.created_by AS by, u.name AS "byName", ${iso('d.created_at')} AS at, d.status AS state,
                 d.decided_by AS "decidedBy", du.name AS "decidedByName", ${day('d.decided_on')} AS "decidedAt", d.note, NULL::text AS due,
                 jsonb_build_object('what', (SELECT string_agg(l.description, ', ' ORDER BY l.line_no) FROM expense_claim_line l WHERE l.company_id=d.company_id AND l.claim_id=d.id)) AS x
            FROM expense_claim d JOIN branch b ON b.company_id=d.company_id AND b.id=d.branch_id JOIN employee e ON e.company_id=d.company_id AND e.id=d.emp_id ${user('u', 'd.created_by')} ${user('du', 'd.decided_by')}
           WHERE d.company_id=$1`,
    actions: (p, r) => claimActions(p, { status: r.state, branchId: r.branchId! }),
    reasons: r => [String(r.x.what ?? '').slice(0, 160)],
    waitingFor: () => 'Finance',
  },
  leave: {
    doc: 'Leave request', path: 'leaves', view: p => can(p, 'hr', 'view'), pending: 'Requested', rejected: 'Rejected',
    sql: `SELECT d.id, d.doc_no AS no, e.branch_id AS "branchId", b.name AS "branchName", e.name AS party, NULL::text AS amount, d.requested_by AS by, u.name AS "byName", ${iso('d.requested_at')} AS at, d.status AS state,
                 d.decided_by AS "decidedBy", du.name AS "decidedByName", ${iso('d.decided_at')} AS "decidedAt", d.decide_note AS note, ${day('d.from_date')} AS due,
                 jsonb_build_object('type', d.type, 'days', d.days, 'from', ${day('d.from_date')}, 'to', ${day('d.to_date')}, 'note', d.note, 'balance', e.leave_balance, 'empUserId', e.user_id) AS x
            FROM leave_request d JOIN employee e ON e.company_id=d.company_id AND e.id=d.emp_id JOIN branch b ON b.company_id=e.company_id AND b.id=e.branch_id ${user('u', 'd.requested_by')} ${user('du', 'd.decided_by')}
           WHERE d.company_id=$1`,
    actions: (p, r) => canBranch(p, r.branchId!) ? leaveActions(p, { status: r.state, empUserId: r.x.empUserId as string | null, from: String(r.x.from) }) : [],
    reasons: r => [`${r.x.type} leave, ${count(r.x.days, 'day', 'days')}`, r.x.from === r.x.to ? nice(r.x.from) : `${nice(r.x.from)} to ${nice(r.x.to)}`, ...(r.x.note ? [String(r.x.note)] : [])],
    waitingFor: () => 'HR',
  },
  payroll: {
    // payroll covers every branch: only a user with access to all of them sees it (as on the Payroll screen)
    doc: 'Payroll', path: 'payroll', view: p => can(p, 'hr', 'view') && p.branches === 'all', pending: 'Draft',
    sql: `SELECT d.id, d.doc_no AS no, NULL::text AS "branchId", NULL::text AS "branchName", '' AS party, (SELECT coalesce(sum(l.net),0)::text FROM payroll_line l WHERE l.company_id=d.company_id AND l.run_id=d.id) AS amount,
                 d.created_by AS by, u.name AS "byName", ${iso('d.created_at')} AS at, d.status AS state, d.approved_by AS "decidedBy", du.name AS "decidedByName", ${day('d.approved_on')} AS "decidedAt", NULL::text AS note, NULL::text AS due,
                 jsonb_build_object('month', d.month, 'people', (SELECT count(*) FROM payroll_line l WHERE l.company_id=d.company_id AND l.run_id=d.id)) AS x
            FROM payroll_run d ${user('u', 'd.created_by')} ${user('du', 'd.approved_by')}
           WHERE d.company_id=$1`,
    actions: (p, r) => runActions(p, { status: r.state as 'Draft', createdBy: r.by }),
    reasons: r => [`Salaries for ${monthName(r.x.month)}`, count(r.x.people, 'employee', 'employees')],
    waitingFor: () => 'Payroll approver',
  },
  muster: {
    doc: 'Site muster', path: 'musters', view: p => can(p, 'hr', 'view'), pending: 'Submitted',
    sql: `SELECT d.id, d.doc_no AS no, j.branch_id AS "branchId", b.name AS "branchName", j.doc_no || ' ' || j.name AS party, NULL::text AS amount, d.submitted_by AS by, u.name AS "byName", ${day('d.submitted_on')} AS at, d.status AS state,
                 d.approved_by AS "decidedBy", du.name AS "decidedByName", ${day('d.approved_on')} AS "decidedAt", NULL::text AS note, NULL::text AS due,
                 jsonb_build_object('date', ${day('d.work_date')}, 'crew', (SELECT count(*) FROM muster_line l WHERE l.company_id=d.company_id AND l.sheet_id=d.id),
                   'ot', (SELECT coalesce(sum(l.ot),0) FROM muster_line l WHERE l.company_id=d.company_id AND l.sheet_id=d.id)) AS x
            FROM muster_sheet d JOIN project j ON j.company_id=d.company_id AND j.id=d.project_id JOIN branch b ON b.company_id=j.company_id AND b.id=j.branch_id ${user('u', 'd.submitted_by')} ${user('du', 'd.approved_by')}
           WHERE d.company_id=$1 AND d.status <> 'Draft'`,
    actions: (p, r) => sheetActions(p, { status: r.state }, 1),
    reasons: r => [`Attendance on ${nice(r.x.date)}`, count(r.x.crew, 'worker', 'workers'), ...(Number(r.x.ot) ? [`${count(r.x.ot, 'overtime hour', 'overtime hours')}`] : [])],
    waitingFor: () => 'Muster approver',
  },
  estimate: {
    doc: 'Project estimate', path: 'estimates', view: p => can(p, 'projects', 'view'), pending: 'Submitted',
    sql: `SELECT d.id, d.doc_no || CASE WHEN d.rev > 0 THEN ' rev ' || d.rev ELSE '' END AS no, d.branch_id AS "branchId", b.name AS "branchName", c.name AS party, d.sell::text AS amount, d.created_by AS by, u.name AS "byName", ${day('d.doc_date')} AS at, d.status AS state,
                 d.approved_by AS "decidedBy", du.name AS "decidedByName", NULL::text AS "decidedAt", NULL::text AS note, NULL::text AS due,
                 jsonb_build_object('title', d.title, 'margin', d.margin_pct) AS x
            FROM estimate d JOIN branch b ON b.company_id=d.company_id AND b.id=d.branch_id JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id ${user('u', 'd.created_by')} ${user('du', 'd.approved_by')}
           WHERE d.company_id=$1 AND (d.status='Submitted' OR d.approved_by IS NOT NULL)`,
    actions: (p, r) => estimateActions(p, { status: r.state, branchId: r.branchId!, marginPct: Number(r.x.margin ?? 0) }),
    reasons: r => [String(r.x.title ?? ''), `margin ${num(r.x.margin)}%${Number(r.x.margin ?? 0) < MIN_MARGIN ? `, under the ${MIN_MARGIN}% minimum` : ''}`],
    waitingFor: r => Number(r.x.margin ?? 0) < MIN_MARGIN ? 'Owner' : 'Projects manager',
  },
  commission: {
    // a sheet covers the salesman's sales in every branch: only a user with all of them decides it, as on Commission Approvals
    doc: 'Commission approval sheet', path: 'commission-approvals', view: p => rights(p).all && p.branches === 'all', pending: 'Submitted', rejected: 'Rejected',
    sql: `SELECT d.id, d.doc_no AS no, NULL::text AS "branchId", NULL::text AS "branchName", s.name AS party, d.total::text AS amount, d.submitted_by AS by, u.name AS "byName", ${iso('d.submitted_at')} AS at, d.status AS state,
                 d.decided_by AS "decidedBy", du.name AS "decidedByName", ${iso('d.decided_at')} AS "decidedAt", d.reason AS note, NULL::text AS due,
                 jsonb_build_object('userId', d.user_id, 'note', d.note, 'sales', (SELECT count(*) FROM commission_sheet_line l WHERE l.company_id=d.company_id AND l.sheet_id=d.id)) AS x
            FROM commission_sheet d JOIN app_user s ON s.company_id=d.company_id AND s.id=d.user_id ${user('u', 'd.submitted_by')} ${user('du', 'd.decided_by')}
           WHERE d.company_id=$1 AND d.status <> 'Draft'`,
    actions: (p, r) => commissionActions(p, { status: r.state as 'Submitted', userId: String(r.x.userId), submittedBy: r.by }),
    reasons: r => ['Sales commission', count(r.x.sales, 'sale', 'sales'), ...(r.x.note ? [String(r.x.note)] : [])],
    waitingFor: () => 'Commission approver',
  },
}

/** The caller as that module's own screen sees them: a screen-based role is read by its ticks on that one screen. */
function onScreen(p: Principal, path: string): Principal | null {
  if (!isScreenBased(p.perms)) return p
  const screen = screenOfPath('POST', `/api/${path}`)
  if (screen && !screenCan(p.perms, screen, 'view')) return null
  return { ...p, screen }
}

const LIMIT = 5000
async function moduleRows(tx: Tx, p: Principal, type: ModuleTask, box: Box, id?: string): Promise<{ row: TaskRow; raw: Raw }[]> {
  // a rejection by a module is final there (a new document is raised), so nothing of theirs comes back to be revised
  if (box === 'returned') return []
  const m = PROVIDERS[type], as = onScreen(p, m.path)
  if (!as || !m.view(as)) return []
  const all = (await tx.query<Raw>(
    `SELECT * FROM (${m.sql}) q
      WHERE ($2::text[] IS NULL OR q."branchId" = ANY($2)${type === 'transfer_request' ? ' OR q."otherBranch" = ANY($2)' : ''})
        AND ($3 <> 'mine' OR q.state = $4) AND ($3 <> 'sent' OR q.by = $5) AND ($3 <> 'done' OR q."decidedBy" = $5) AND ($6::text IS NULL OR q.id = $6)
      ORDER BY (q.state = $4) DESC, q.at DESC, q.no DESC LIMIT ${LIMIT}`,
    [p.companyId, p.branches === 'all' ? null : p.branches, box, m.pending, p.userId, id ?? null])).rows
  // a payroll the rules hold is listed by its approval request, not as waiting for Finance
  const holds = type === 'payroll' ? await payrollHolds(tx, p, all.map(r => r.id)) : null
  const rows = holds && !id ? all.filter(r => !holds.get(r.id)?.held) : all
  const waits = (r: Raw) => holds?.get(r.id)?.held && holds.get(r.id)?.approval?.waitingFor || m.waitingFor(r)
  const t = today()
  return rows.map(r => {
    const status: Status = r.state === m.pending ? 'pending' : r.state === m.rejected ? 'rejected' : /^cancelled$/i.test(r.state) ? 'cancelled' : 'approved'
    const actions = status === 'pending' && !holds?.get(r.id)?.held ? m.actions(as, r).filter(a => a === 'approve' || a === 'reject') : []
    const reasons = m.reasons(r).filter(Boolean), decided = status !== 'pending' && !!r.decidedBy
    return { raw: r, row: {
      source: 'module' as const, id: r.id, docType: type, docId: r.id, docNo: r.no, doc: m.doc, party: r.party, amount: r.amount, branchId: r.branchId ?? '', branchName: r.branchName ?? 'All branches',
      rule: null, reasons, status, level: 1, levels: 1, sides: null, dueAt: null, note: '', escalated: false, overdue: status === 'pending' && !!r.due && r.due < t,
      requestedBy: r.byName ?? '', requestedAt: r.at, decidedAt: r.decidedAt, waitingFor: status === 'pending' ? waits(r) : null, actingFor: null,
      message: status === 'pending' ? `Waiting for ${waits(r)} approval` : `${status === 'rejected' ? 'Rejected' : status === 'cancelled' ? 'Cancelled' : 'Approved'}${r.decidedByName ? ` by ${r.decidedByName}` : ''}${r.note ? `: ${r.note}` : ''}`,
      steps: decided ? [{ level: 1, side: null, by: r.decidedByName ?? '', actingFor: null, decision: status === 'rejected' ? 'rejected' : status === 'cancelled' ? 'cancelled' : 'approved', reason: r.note ?? '', at: r.decidedAt ?? '' }] : [],
      reassigned: false, actions,
    } }
  }).filter(x => box !== 'mine' || x.row.actions.length > 0)
}

const fromEngine = (r: EngineRow): TaskRow => ({ ...r, source: 'workflow', status: r.status as Status, overdue: r.status === 'pending' && r.escalated })

/** Sent back or rejected, still the last word on the document, and the document still open for the sender to change. */
async function returned(tx: Tx, p: Principal): Promise<TaskRow[]> {
  const last = new Set((await tx.query<{ id: string; status: string }>(
    `SELECT DISTINCT ON (doc_type, doc_id) id, status FROM approval_request WHERE company_id=$1 AND (doc_type, doc_id) IN (SELECT doc_type, doc_id FROM approval_request WHERE company_id=$1 AND requested_by=$2 AND status IN ('sent_back','rejected'))
      ORDER BY doc_type, doc_id, requested_at DESC, id`, [p.companyId, p.userId])).rows.filter(r => r.status === 'sent_back' || r.status === 'rejected').map(r => r.id))
  if (!last.size) return []
  const rows = (await proc.inbox(tx, p, 'sent')).filter(r => last.has(r.id) && (isMaster(r.docType) || canBranch(p, r.branchId)))
  const open = new Set<string>()
  for (const type of new Set(rows.map(r => r.docType))) for (const d of (await proc.docRows(tx, p.companyId, type, rows.filter(r => r.docType === type).map(r => r.docId))).values()) if (proc.isDraft(d.status, type)) open.add(`${type}:${d.id}`)
  return rows.filter(r => open.has(`${r.docType}:${r.docId}`)).map(fromEngine)
}

/** One box of My Tasks, waiting ones first, newest first. What waits for this person starts with what is overdue, then what has
 *  waited longest, so nothing old is lost at the end of a long list (performance test, 24 Dec). */
export async function tasks(tx: Tx, p: Principal, box: Box): Promise<TaskRow[]> {
  if (box === 'returned') return returned(tx, p)
  const out = (await proc.inbox(tx, p, box)).map(fromEngine)
  for (const type of MODULE_TASKS) out.push(...(await moduleRows(tx, p, type, box)).map(x => x.row))
  const when = (r: TaskRow) => (box === 'done' ? r.steps.at(-1)?.at || r.decidedAt : null) || r.requestedAt
  if (box === 'mine') return out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.requestedAt.localeCompare(b.requestedAt) || a.docNo.localeCompare(b.docNo))
  return out.sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || when(b).localeCompare(when(a)) || b.docNo.localeCompare(a.docNo))
}

export interface TaskDetail { row: TaskRow; facts: { label: string; value: string; kind?: 'date' | 'money' }[]; cols: { key: string; label: string; num?: boolean }[]; lines: Record<string, string>[] }

async function payrollFigures(tx: Tx, companyId: string, id: string, raw: Raw): Promise<Omit<TaskDetail, 'row'>> {
  const x = raw.x, facts: TaskDetail['facts'] = [{ label: 'Branch', value: 'All branches' }]
  const fact = (label: string, value: string, kind?: 'money') => { facts.push({ label, value, ...(kind ? { kind } : {}) }) }
  const read = async (sql: string) => (await tx.query<{ gross: string; net: string; ded: string } & Record<string, string>>(sql, [companyId, id])).rows
  const t = (await read(`SELECT coalesce(sum(gross),0)::text AS gross, coalesce(sum(net),0)::text AS net, coalesce(sum(absence_deduction + advance_deduction),0)::text AS ded FROM payroll_line WHERE company_id=$1 AND run_id=$2`))[0]!
  fact('Month', monthName(x.month)); fact('Employees', num(x.people)); fact('Gross', t.gross, 'money'); fact('Deductions', t.ded, 'money'); fact('Net to pay', t.net, 'money')
  const cols = [{ key: 'name', label: 'Employee' }, { key: 'branch', label: 'Branch' }, { key: 'gross', label: 'Gross', num: true }, { key: 'ded', label: 'Deductions', num: true }, { key: 'net', label: 'Net', num: true }]
  const lines = await read(`SELECT e.name, b.name AS branch, l.gross::text, (l.absence_deduction + l.advance_deduction)::text AS ded, l.net::text FROM payroll_line l JOIN employee e ON e.company_id=l.company_id AND e.id=l.emp_id JOIN branch b ON b.company_id=l.company_id AND b.id=l.branch_id
    WHERE l.company_id=$1 AND l.run_id=$2 ORDER BY e.emp_no`)
  return { facts, cols, lines }
}

/** Payroll under a rule, for whoever is asked: the totals, and each person's pay only for a role that may see payroll. */
async function payrollTask(tx: Tx, p: Principal, id: string, seen: Raw | undefined): Promise<TaskDetail | null> {
  const mine = async (box: 'mine' | 'done' | 'sent') => (await proc.inbox(tx, p, box)).find(r => r.docType === 'payroll' && r.docId === id)
  const row = await mine('mine') ?? await mine('done') ?? await mine('sent')
  if (!row || (seen && seen.state !== 'Draft') || (row.status === 'approved' && seen)) return null
  const raw = (await tx.query<Raw>(`SELECT * FROM (${PROVIDERS.payroll.sql}) q WHERE q.id=$2`, [p.companyId, id])).rows[0]
  if (!raw) return null
  const d = await payrollFigures(tx, p.companyId, id, raw)
  return { row: fromEngine(row), ...d, ...(seen ? {} : { cols: [], lines: [] }) }
}

async function commissionFigures(tx: Tx, companyId: string, id: string): Promise<Omit<TaskDetail, 'row'>> {
  const read = async (sql: string) => (await tx.query<Record<string, string>>(sql, [companyId, id])).rows
  const s = (await read(`SELECT u.name, s.total::text, s.note, count(*)::text AS n FROM commission_sheet s JOIN app_user u ON u.company_id=s.company_id AND u.id=s.user_id JOIN commission_sheet_line l ON l.company_id=s.company_id AND l.sheet_id=s.id WHERE s.company_id=$1 AND s.id=$2 GROUP BY u.name, s.total, s.note`))[0]
  if (!s) throw notFound('Commission approval sheet')
  return { facts: [{ label: 'Salesman', value: s.name! }, { label: 'Sales', value: s.n! }, { label: 'Commission', value: s.total!, kind: 'money' }, ...(s.note ? [{ label: 'Note', value: s.note }] : [])],
    cols: [{ key: 'no', label: 'Document' }, { key: 'customer', label: 'Customer' }, { key: 'policy', label: 'Policy' }, { key: 'amount', label: 'Commission', num: true }],
    lines: await read(`SELECT e.doc_no AS no, COALESCE(c.name, e.reason) AS customer, COALESCE(v.name, 'Adjustment') AS policy, l.amount::text FROM commission_sheet_line l JOIN commission_earning e ON e.company_id=l.company_id AND e.id=l.earning_id LEFT JOIN party c ON c.company_id=e.company_id AND c.id=e.customer_id
      LEFT JOIN commission_policy_version v ON v.company_id=e.company_id AND v.policy_id=e.policy_id AND v.version_no=l.version_no WHERE l.company_id=$1 AND l.sheet_id=$2 ORDER BY e.doc_date, e.doc_no`) }
}
/** A commission sheet a rule holds: for whoever is asked, sent it or decided it. */
async function commissionTask(tx: Tx, p: Principal, id: string, seen: boolean): Promise<TaskDetail | null> {
  const mine = async (box: 'mine' | 'done' | 'sent') => (await proc.inbox(tx, p, box)).find(r => r.docType === 'commission' && r.docId === id)
  const row = await mine('mine') ?? (seen ? undefined : await mine('done') ?? await mine('sent'))
  return row ? { row: fromEngine(row), ...await commissionFigures(tx, p.companyId, id) } : null
}

/** A new or changed customer, supplier or item, for whoever is asked or sent it: each field as it is now and as it is to be. */
export async function masterTask(tx: Tx, p: Principal, type: MasterKind, id: string): Promise<TaskDetail> {
  const find = async (box: 'mine' | 'done' | 'sent' | 'all') => (await proc.inbox(tx, p, box)).find(r => r.docType === type && r.docId === id)
  const row = await find('mine') ?? await find('done') ?? await find('sent') ?? await find('all'), c = row && await loadChange(tx, p.companyId, id)
  if (!row || !c) throw notFound(GATES[type].doc)
  const v = await changeView(tx, p, c), change = c.action === 'change'
  return { row: fromEngine(row), facts: [{ label: 'What it is', value: change ? `A change to ${c.name}` : `A new ${type}` }, { label: 'Code', value: c.doc_no }, { label: 'Entered by', value: v.by }],
    cols: [{ key: 'label', label: 'Field' }, ...(change ? [{ key: 'from', label: 'Now' }] : []), { key: 'to', label: change ? 'New' : 'Value' }], lines: v.lines.map(l => ({ ...l, from: l.from || 'Empty', to: l.to || 'Empty' })) }
}

/** What the approver needs to see before deciding a document that has no panel of its own. */
export async function taskDetail(tx: Tx, p: Principal, type: ModuleTask, id: string): Promise<TaskDetail> {
  const hit = (await moduleRows(tx, p, type, 'all', id))[0]
  const asked = type === 'payroll' ? await payrollTask(tx, p, id, hit?.raw) : type === 'commission' ? await commissionTask(tx, p, id, !!hit) : null
  if (asked) return asked
  if (!hit) throw notFound(PROVIDERS[type].doc)
  const { row, raw } = hit, x = raw.x
  const facts: TaskDetail['facts'] = [{ label: 'Branch', value: row.branchName }]
  const fact = (label: string, value: string | number | null | undefined, kind?: 'date' | 'money') => { if (value !== null && value !== undefined && value !== '') facts.push({ label, value: String(value), ...(kind ? { kind } : {}) }) }
  const read = async (sql: string) => (await tx.query<Record<string, string>>(sql, [p.companyId, id])).rows
  let cols: TaskDetail['cols'] = [], lines: TaskDetail['lines'] = []
  if (type === 'material_request') {
    fact('Warehouse', raw.party); fact('Needed by', raw.due, 'date'); fact('Purpose', x.purpose)
    cols = [{ key: 'sku', label: 'Item code' }, { key: 'name', label: 'Item' }, { key: 'qty', label: 'Quantity', num: true }, { key: 'uom', label: 'Unit' }, { key: 'onHand', label: 'In this warehouse', num: true }]
    lines = await read(`SELECT l.sku, i.name, l.qty::float::text AS qty, i.uom, greatest(coalesce(b.on_hand,0),0)::float::text AS "onHand" FROM material_request_line l JOIN material_request m ON m.company_id=l.company_id AND m.id=l.mr_id
      JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku LEFT JOIN stock_balance b ON b.company_id=l.company_id AND b.wh=m.wh AND b.sku=l.sku WHERE l.company_id=$1 AND l.mr_id=$2 ORDER BY l.line_no`)
  } else if (type === 'leave') {
    fact('Employee', raw.party); fact('Type', x.type); fact('First day', x.from, 'date'); fact('Last day', x.to, 'date'); fact('Working days', num(x.days))
    if (x.type === 'Annual') fact('Annual leave left', num(x.balance))
    fact('Note', x.note)
  } else if (type === 'payroll') {
    const f = await payrollFigures(tx, p.companyId, id, raw)
    return { row, ...f }
  } else if (type === 'commission') {
    return { row, ...await commissionFigures(tx, p.companyId, id) }
  } else if (type === 'muster') {
    fact('Project', raw.party); fact('Work date', x.date, 'date'); fact('Workers', num(x.crew)); fact('Overtime hours', num(x.ot))
    cols = [{ key: 'name', label: 'Worker' }, { key: 'trade', label: 'Trade' }, { key: 'mark', label: 'Attendance' }, { key: 'ot', label: 'Overtime hours', num: true }, { key: 'note', label: 'Note' }]
    lines = await read(`SELECT e.name, coalesce(e.designation,'') AS trade, CASE l.mark WHEN 'P' THEN 'Present' WHEN 'H' THEN 'Half day' ELSE 'Absent' END AS mark, l.ot::float::text AS ot, l.note FROM muster_line l JOIN employee e ON e.company_id=l.company_id AND e.id=l.emp_id
      WHERE l.company_id=$1 AND l.sheet_id=$2 ORDER BY e.name`)
  } else if (type === 'estimate') {
    const e = (await read(`SELECT site, cost::text, sell::text FROM estimate WHERE company_id=$1 AND id=$2`))[0]!
    fact('Customer', raw.party); fact('Job', x.title); fact('Site', e.site); fact('Cost', e.cost, 'money'); fact('Selling price', e.sell, 'money'); fact('Margin', `${num(x.margin)}%`)
    cols = [{ key: 'section', label: 'Section' }, { key: 'description', label: 'BOQ item' }, { key: 'qty', label: 'Quantity', num: true }, { key: 'unit', label: 'Unit' }]
    lines = await read(`SELECT l->>'section' AS section, l->>'description' AS description, l->>'qty' AS qty, l->>'unit' AS unit FROM estimate e, jsonb_array_elements(e.lines) WITH ORDINALITY t(l, n) WHERE e.company_id=$1 AND e.id=$2 ORDER BY n`)
  } else if (type === 'expense_claim') {
    fact('Employee', raw.party); fact('Total', raw.amount, 'money')
    cols = [{ key: 'description', label: 'Expense' }, { key: 'account', label: 'Account' }, { key: 'amount', label: 'Amount', num: true }, { key: 'vat', label: 'VAT', num: true }]
    lines = await read(`SELECT l.description, a.name AS account, l.amount::text, l.vat::text FROM expense_claim_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account WHERE l.company_id=$1 AND l.claim_id=$2 ORDER BY l.line_no`)
  } else {
    fact('From and to', raw.party); fact('Needed by', raw.due, 'date'); fact('Reason', x.reason)
    cols = [{ key: 'sku', label: 'Item code' }, { key: 'name', label: 'Item' }, { key: 'qty', label: 'Quantity', num: true }, { key: 'uom', label: 'Unit' }]
    lines = await read(`SELECT l.sku, i.name, coalesce(l.requested_qty, l.qty)::float::text AS qty, i.uom FROM transfer_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.transfer_id=$2 ORDER BY l.line_no`)
  }
  return { row, facts, cols, lines }
}
