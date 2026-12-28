import { ZodError } from 'zod'
import { savepoint, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, HttpError, isScreenBased, screenOfPath, type Perms, type Principal } from '../access.js'
import type { Req } from './engine.js'
import { submitting } from './posting.js'
import { isMaster } from './model.js'
import { apply, loadChange, PATH as MASTER_PATH } from './masters.js'

/* Workflow Studio 3B (23 Dec): what a purchase request, an expense claim or a leave request does once the approvals of Process
   Setup are given. Nobody has to press Submit a second time: it goes on by itself, as the person who sent it and with their
   rights, to the approval its module always asked for (the buyers, Finance, HR). That approval stays: it is given in the same
   press only by someone who could give it anyway.

   Every check of the module runs again here. Where one refuses (the days are taken by now, the sender has left), nothing of it
   is kept, the document stays approved, and the sender can put it right and press Submit. */

/** The person who sent it, with the rights they have now. Null when they can no longer sign in. */
export async function sender(tx: Tx, companyId: string, userId: string, path: string): Promise<Principal | null> {
  const u = (await tx.query<{ name: string; email: string | null; role_id: string; perms: Perms; all_branches: boolean; branches: string[] | null }>(
    `SELECT u.name, u.email, u.role_id, r.perms, u.all_branches, (SELECT array_agg(b.branch_id) FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id) AS branches
       FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.id=$2 AND u.active`, [companyId, userId])).rows[0]
  return u ? { companyId, userId, name: u.name, email: u.email ?? '', roleId: u.role_id, perms: u.perms, branches: u.all_branches ? 'all' : u.branches ?? [], ...(isScreenBased(u.perms) ? { screen: screenOfPath('POST', path) } : {}) } : null
}

const PATH = { expense_claim: '/api/expense-claims', leave: '/api/leaves', material_request: '/api/material-requests' }
const WHO = { expense_claim: 'Finance', leave: 'HR', material_request: 'the buyers' }
const WHAT = { expense_claim: 'Expense claim', leave: 'Leave request', material_request: 'Purchase request' }
type Kind = keyof typeof PATH

/** Work of its own: undone alone when it is refused, with the reason in words. A fault that is nobody's refusal is passed on. */
async function attempt<T>(tx: Tx, fn: () => Promise<T>): Promise<{ ok: T } | { no: string }> {
  try { return { ok: await savepoint(tx, fn) } } catch (e) {
    if (e instanceof HttpError) return { no: e.message.replace(/\.$/, '') }
    if (e instanceof ZodError) return { no: (e.issues[0]?.message ?? 'it is not complete').replace(/\.$/, '') }
    throw e
  }
}

/** Payroll stays the draft HR prepared: Finance approves it next, in the same press when this person may. */
async function payrollNext(tx: Tx, approver: Principal, req: Req, ip?: string): Promise<string> {
  const m = await import('../routes/hr.js')
  // a role that gives rights screen by screen is read by its ticks on the Payroll screen
  const p = isScreenBased(approver.perms) ? { ...approver, screen: screenOfPath('POST', '/api/payroll') } : approver
  const waits = `Payroll ${req.doc_no} now waits for Finance to approve it.`
  if (!await m.mayApprovePayroll(tx, p, req.doc_id)) return waits
  const done = await attempt(tx, () => m.approvePayroll(tx, p, req.doc_id, ip))
  return 'no' in done ? `${waits} ${done.no}.` : `Payroll ${req.doc_no} is now fully approved.`
}

/** Commission approved by the rules goes on to the commission approval, in the same press when this person may give it. */
async function commissionNext(tx: Tx, approver: Principal, req: Req, ip?: string): Promise<string> {
  const m = await import('../commission/service.js')
  const maker = await sender(tx, approver.companyId, req.requested_by, '/api/commission-processing')
  const sent = !maker ? { no: 'the person who sent it can no longer sign in' } : await attempt(tx, () => m.submitSheet(tx, maker, req.doc_id, '', ip, true))
  if ('no' in sent) return `It could not go on by itself: ${sent.no}. Put that right, then press Submit.`
  const p = isScreenBased(approver.perms) ? { ...approver, screen: screenOfPath('POST', '/api/commission-approvals') } : approver
  const waits = `Commission ${req.doc_no} now waits for the commission approval.`
  const done = await attempt(tx, async () => { if (!m.rights(p).approve || !await m.mayDecideSheet(tx, p, req.doc_id)) return false; await m.decideSheet(tx, p, req.doc_id, true, '', ip); return true })
  return 'ok' in done && done.ok ? `Commission ${req.doc_no} is now fully approved.` : `${waits}${'no' in done ? ` ${done.no}.` : ''}`
}

/** A new customer, supplier or item can now be used; a change is saved as the person who made it. */
async function masterNext(tx: Tx, companyId: string, req: Req, ip?: string): Promise<string> {
  const c = await loadChange(tx, companyId, req.doc_id)
  if (!c || c.status !== 'draft') return `${req.doc_no} has nothing left to change.`
  const maker = await sender(tx, companyId, req.requested_by, MASTER_PATH[c.kind])
  // letting documents use a new record asks for nobody's rights but the approver's
  const done = c.action === 'change' && !maker ? { no: 'the person who sent it can no longer sign in' } : await attempt(tx, () => apply(tx, maker ?? { companyId, userId: req.requested_by, name: '', email: '', roleId: '', perms: {}, branches: [] }, c, ip))
  if ('ok' in done) return c.action === 'new' ? `${c.name} can now be used on documents.` : `The change to ${c.name} is now in use.`
  await tx.query('UPDATE master_change SET last_error=$3 WHERE company_id=$1 AND id=$2', [companyId, c.id, done.no.slice(0, 400)])
  return `The change to ${c.name} could not be put to use by itself: ${done.no}. Open the record to try again.`
}

/** Carry an approved request on. Answers with what happened, for the approver and for the person who sent it. */
export async function follow(tx: Tx, approver: Principal, req: Req, ip?: string): Promise<string> {
  if (req.doc_type === 'payroll') return payrollNext(tx, approver, req, ip)
  if (req.doc_type === 'commission') return commissionNext(tx, approver, req, ip)
  if (isMaster(req.doc_type)) return masterNext(tx, approver.companyId, req, ip)
  const kind = req.doc_type as Kind
  const maker = await sender(tx, approver.companyId, req.requested_by, PATH[kind])
  const sent = !maker ? { no: 'the person who sent it can no longer sign in' } : await attempt(tx, () => kind === 'material_request' ? sendRequest(tx, maker, req, ip) : makeFromDraft(tx, maker, req, kind, ip))
  if ('no' in sent) {
    if (kind !== 'material_request') await tx.query(`UPDATE posting_draft SET last_error=$3, updated_at=now() WHERE company_id=$1 AND id=$2`, [approver.companyId, req.doc_id, sent.no.slice(0, 500)])
    return `It could not go on by itself: ${sent.no}. Put that right, then press Submit.`
  }
  const { id, no } = sent.ok
  // the module's own approval, in the same press, when this person may give it
  const done = await attempt(tx, () => moduleApproval(tx, approver, kind, id, ip))
  if ('ok' in done && done.ok) return `${WHAT[kind]} ${no} is now fully approved.`
  return `${WHAT[kind]} ${no} now waits for ${WHO[kind]} to approve it.${'no' in done ? ` ${done.no}.` : ''}`
}

/** The claim or the leave request itself, from what was approved. */
async function makeFromDraft(tx: Tx, maker: Principal, req: Req, kind: 'expense_claim' | 'leave', ip?: string): Promise<{ id: string; no: string }> {
  const d = (await tx.query<{ payload: unknown; draft_no: string }>(`SELECT payload, draft_no FROM posting_draft WHERE company_id=$1 AND id=$2 AND status='draft' AND version=$3 FOR UPDATE`, [maker.companyId, req.doc_id, req.doc_version])).rows[0]
  if (!d) throw new HttpError(409, `${req.doc_no} is being submitted now`, 'conflict')
  // what is made must be what was approved: the check of process/posting.ts compares the two before the savepoint is kept
  const made = await submitting.run({ approved: { hash: req.content_hash ?? null } }, () => savepoint(tx, async () => {
    if (kind === 'expense_claim') { const c = await (await import('../routes/claims.js')).createClaim(tx, maker, d.payload, ip); return { id: c.id, no: c.no } }
    const l = await (await import('../routes/hr.js')).createLeave(tx, maker, d.payload, ip)
    return { id: l.id, no: l.docNo }
  }))
  await tx.query(`UPDATE posting_draft SET status='submitted', submitted_by=$3, submitted_at=now(), submitted_doc_id=$4, submitted_doc_no=$5, last_error=NULL, updated_at=now() WHERE company_id=$1 AND id=$2`,
    [maker.companyId, req.doc_id, maker.userId, made.id, made.no])
  await audit(tx, maker, 'draft.submit', 'posting_draft', req.doc_id, { draftNo: d.draft_no }, { docType: kind, docId: made.id, docNo: made.no, by: 'approval' }, ip)
  return made
}

async function sendRequest(tx: Tx, maker: Principal, req: Req, ip?: string): Promise<{ id: string; no: string }> {
  const mr = await (await import('../routes/procurement.js')).sendMR(tx, maker, req.doc_id, ip)
  return { id: mr.id, no: mr.docNo }
}

/** Give the module's own approval as this approver. False when it is not theirs to give. */
async function moduleApproval(tx: Tx, p: Principal, kind: Kind, id: string, ip?: string): Promise<boolean> {
  if (kind === 'expense_claim') {
    const m = await import('../routes/claims.js')
    const c = (await tx.query<{ status: string; branchId: string }>('SELECT status, branch_id AS "branchId" FROM expense_claim WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]!
    if (!m.claimActions(p, c).includes('approve')) return false
    await m.decideClaim(tx, p, id, true, '', ip)
  } else if (kind === 'leave') {
    const m = await import('../routes/hr.js')
    if (!can(p, 'hr', 'create')) return false
    const l = await m.readLeave(tx, p, id)
    if (!l.actions.includes('approve')) return false
    await m.decideLeave(tx, p, id, 'approve', '', ip)
  } else {
    const m = await import('../routes/procurement.js')
    const r = (await tx.query<{ status: string; branchId: string; requestedBy: string | null }>('SELECT status, branch_id AS "branchId", requested_by AS "requestedBy" FROM material_request WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]!
    if (!canBranch(p, r.branchId) || !m.mrActions(p, r, []).includes('approve')) return false
    await m.decideMR(tx, p, id, 'approve', '', ip)
  }
  return true
}
