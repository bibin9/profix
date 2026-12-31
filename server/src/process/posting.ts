import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { ambient, closingOf, type Closing, type Tx } from '../db.js'
import { conflict, HttpError, type Principal } from '../access.js'
import { audit } from '../audit.js'
import { D } from '../money.js'
import { GATES, STAFF_DOCS, canonical, type ApprovalRule, type Level, type PostingDoc } from './model.js'
import { heldBy, requireApproved } from './hold.js'
import { heldView, VALUE_HIDDEN, noValue, createRequest, currentDef, delegations, firstWho, latestRequests, loadCtx, mine, names, oneByOne, pin, ruleFor, view, type ApprovalView, type DocRow, type Req, type Step } from './engine.js'

/* Workflow Studio 1B (22 Dec): approval before posting, for the documents saved as posting drafts.

   The gate sits where the document is posted, not on the draft, so a direct call meets it too. Every posting names what it
   posted with gatePosting(); before the transaction is committed the rules look at the documents as they were really posted
   (amounts worked out by the server, never the draft's label). Where one needs approval that it does not have, the whole
   posting is undone, and:
    - from the Submit of a draft, the draft is sent for approval (sendDraft). Once approved, its Post goes through this again
      and passes as long as it posts what was approved (contentHash);
    - from anywhere else it is refused with "approval_required".
   A company with nothing published in Process Setup returns before any of it. */

/** The draft being submitted: set by the server around the posting, never by a caller. */
export interface Submitting {
  /** what was approved for this version of the draft, when it was */
  approved?: { hash: string | null }
  /** filled in when the posting needs approval first */
  held?: Held
}
export interface Held { rule: ApprovalRule; reasons: string[]; about?: Req['about']; amount: string; branchId: string; party: string; hash: string; message: string }
export const submitting = new AsyncLocalStorage<Submitting>()

interface Posting { docs: { type: PostingDoc; id: string }[]; exempt: boolean }
const postings = new WeakMap<Closing, Posting>()
function postingOf(tx: Tx, p: Principal): Posting {
  const c = closingOf(tx)
  let x = postings.get(c)
  if (!x) {
    const mine: Posting = x = { docs: [], exempt: false }
    postings.set(c, mine)
    c.checks.push(async () => { await usable(tx, p, mine.docs); if (!mine.exempt) await check(tx, p, mine.docs) })
  }
  return x
}
/** Said by a posting of the document it just posted. Checked once everything of the transaction is posted. */
export function gatePosting(tx: Tx, p: Principal, type: PostingDoc, id: string) { postingOf(tx, p).docs.push({ type, id }) }
/** A posting that never waits: a counter sale is paid and carried away at once. */
export function neverWaits(tx: Tx, p: Principal) { postingOf(tx, p).exempt = true }

interface PostedRow { id: string; docNo: string; branchId: string; amount: string; partyId: string | null; partyName: string; wh: string | null; currency: string | null
  userId?: string | null; department?: string; leaveDays?: string; leaveType?: string }
const PARTY = (alias: string, col: string) => `JOIN party c ON c.company_id=${alias}.company_id AND c.id=${alias}.${col}`
const SQL: Record<PostingDoc, string> = {
  // goods out at what they are sold for, VAT included: from the order line, or the invoice line they were sent on
  delivery: `SELECT x.id, x.doc_no AS "docNo", w.branch_id AS "branchId", x.customer_id AS "partyId", c.name AS "partyName", x.wh, NULL AS currency,
      COALESCE((SELECT sum(round(l.qty * COALESCE((SELECT (i.net+i.vat)/NULLIF(i.qty,0) FROM sales_invoice_line i WHERE i.company_id=l.company_id AND i.invoice_id=x.invoice_id AND i.line_no=l.invoice_line_no),
                                                  (SELECT (s.net+s.vat)/NULLIF(s.qty,0) FROM sales_line s WHERE s.company_id=l.company_id AND s.doc_kind='so' AND s.doc_id=COALESCE(l.so_id,x.so_id) AND s.line_no=l.so_line_no), 0), 2))
                  FROM delivery_note_line l WHERE l.company_id=x.company_id AND l.delivery_id=x.id),0)::numeric(18,2)::text AS amount
      FROM delivery_note x JOIN warehouse w ON w.company_id=x.company_id AND w.id=x.wh ${PARTY('x', 'customer_id')} WHERE x.company_id=$1 AND x.id=$2`,
  invoice: `SELECT x.id, x.doc_no AS "docNo", x.branch_id AS "branchId", x.total::text AS amount, x.customer_id AS "partyId", c.name AS "partyName", x.wh, x.currency FROM sales_invoice x ${PARTY('x', 'customer_id')} WHERE x.company_id=$1 AND x.id=$2`,
  // a deposit from a customer is money received like any other; an advance to a supplier is a payment
  receipt: `SELECT x.id, x.doc_no AS "docNo", x.branch_id AS "branchId", x.amount::text AS amount, x.customer_id AS "partyId", c.name AS "partyName", NULL AS wh, x.currency FROM customer_receipt x ${PARTY('x', 'customer_id')} WHERE x.company_id=$1 AND x.id=$2
      UNION ALL SELECT x.id, x.doc_no, x.branch_id, x.amount::text, x.party_id, c.name, NULL, NULL FROM party_advance x ${PARTY('x', 'party_id')} WHERE x.company_id=$1 AND x.id=$2 AND x.kind='customer'`,
  supplier_payment: `SELECT x.id, x.doc_no AS "docNo", x.branch_id AS "branchId", x.amount::text AS amount, x.supplier_id AS "partyId", c.name AS "partyName", NULL AS wh, x.currency FROM supplier_payment x ${PARTY('x', 'supplier_id')} WHERE x.company_id=$1 AND x.id=$2
      UNION ALL SELECT x.id, x.doc_no, x.branch_id, x.amount::text, x.party_id, c.name, NULL, NULL FROM party_advance x ${PARTY('x', 'party_id')} WHERE x.company_id=$1 AND x.id=$2 AND x.kind='supplier'`,
  grn: `SELECT x.id, x.doc_no AS "docNo", COALESCE(x.branch_id, w.branch_id) AS "branchId", COALESCE((SELECT sum(l.value) FROM goods_receipt_line l WHERE l.company_id=x.company_id AND l.receipt_id=x.id),0)::numeric(18,2)::text AS amount,
      x.supplier_id AS "partyId", c.name AS "partyName", x.wh, NULL AS currency FROM goods_receipt x JOIN warehouse w ON w.company_id=x.company_id AND w.id=x.wh ${PARTY('x', 'supplier_id')} WHERE x.company_id=$1 AND x.id=$2`,
  bill: `SELECT x.id, x.doc_no AS "docNo", x.branch_id AS "branchId", x.total::text AS amount, x.supplier_id AS "partyId", c.name AS "partyName", NULL AS wh, x.currency FROM purchase_bill x ${PARTY('x', 'supplier_id')} WHERE x.company_id=$1 AND x.id=$2`,
  journal: `SELECT x.id, x.doc_no AS "docNo", x.branch_id AS "branchId", COALESCE((SELECT sum(l.debit) FROM journal_line l WHERE l.company_id=x.company_id AND l.journal_id=x.id),0)::numeric(18,2)::text AS amount,
      NULL AS "partyId", left(x.narration, 120) AS "partyName", NULL AS wh, x.currency FROM journal x WHERE x.company_id=$1 AND x.id=$2`,
  pdc: `SELECT x.id, x.doc_no AS "docNo", x.branch_id AS "branchId", x.amount::text AS amount, x.party_id AS "partyId", c.name AS "partyName", NULL AS wh, NULL AS currency FROM pdc x ${PARTY('x', 'party_id')} WHERE x.company_id=$1 AND x.id=$2`,
  stock_entry: `SELECT x.id, x.doc_no AS "docNo", w.branch_id AS "branchId", COALESCE((SELECT sum(m.value) FROM stock_move m WHERE m.company_id=x.company_id AND m.doc_id=x.id),0)::numeric(18,2)::text AS amount,
      NULL AS "partyId", w.name AS "partyName", x.wh, NULL AS currency FROM stock_adjustment x JOIN warehouse w ON w.company_id=x.company_id AND w.id=x.wh WHERE x.company_id=$1 AND x.id=$2
    UNION ALL SELECT r.id, r.doc_no, o.branch_id, (r.material + r.ops_cost)::text, NULL, w.name, o.wh, NULL FROM production_run r JOIN work_order o ON o.company_id=r.company_id AND o.id=r.work_order_id
      JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh WHERE r.company_id=$1 AND r.id=$2
    UNION ALL SELECT r.id, r.doc_no, o.branch_id, (r.material + r.service)::text, NULL, w.name, o.wh, NULL FROM subcontract_receipt r JOIN subcontract_order o ON o.company_id=r.company_id AND o.id=r.subcontract_id
      JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh WHERE r.company_id=$1 AND r.id=$2`,
  landed_cost: `SELECT x.id, x.doc_no AS "docNo", COALESCE(g.branch_id, w.branch_id) AS "branchId", COALESCE((SELECT b.total FROM purchase_bill b WHERE b.company_id=x.company_id AND b.id=x.charge_bill_id), x.total)::text AS amount,
      x.supplier_id AS "partyId", COALESCE(c.name, g.doc_no) AS "partyName", g.wh, NULL AS currency FROM landed_voucher x JOIN goods_receipt g ON g.company_id=x.company_id AND g.id=x.receipt_id JOIN warehouse w ON w.company_id=g.company_id AND w.id=g.wh
      LEFT JOIN party c ON c.company_id=x.company_id AND c.id=x.supplier_id WHERE x.company_id=$1 AND x.id=$2`,
  expense_claim: `SELECT x.id, x.doc_no AS "docNo", x.branch_id AS "branchId", x.total::text AS amount, x.emp_id AS "partyId", e.name AS "partyName", NULL AS wh, NULL AS currency, e.user_id AS "userId", e.department
      FROM expense_claim x JOIN employee e ON e.company_id=x.company_id AND e.id=x.emp_id WHERE x.company_id=$1 AND x.id=$2`,
  leave: `SELECT x.id, x.doc_no AS "docNo", e.branch_id AS "branchId", '0' AS amount, x.emp_id AS "partyId", e.name AS "partyName", NULL AS wh, NULL AS currency, e.user_id AS "userId", e.department, x.days::text AS "leaveDays", x.type AS "leaveType"
      FROM leave_request x JOIN employee e ON e.company_id=x.company_id AND e.id=x.emp_id WHERE x.company_id=$1 AND x.id=$2`,
}
interface PostedLine { sku: string; qty: string; unitPrice: string; discount: string; net: string }
const NO_PRICE = `'0' AS "unitPrice", '0' AS discount, '0' AS net`
const LINES: Partial<Record<PostingDoc, string>> = {
  delivery: `SELECT sku, qty::text AS qty, ${NO_PRICE} FROM delivery_note_line WHERE company_id=$1 AND delivery_id=$2 ORDER BY 1, 2`,
  invoice: `SELECT sku, qty::text AS qty, unit_price::text AS "unitPrice", discount::text AS discount, net::text AS net FROM sales_invoice_line WHERE company_id=$1 AND invoice_id=$2 ORDER BY line_no`,
  grn: `SELECT sku, qty::text AS qty, ${NO_PRICE} FROM goods_receipt_line WHERE company_id=$1 AND receipt_id=$2 ORDER BY 1, 2`,
  bill: `SELECT COALESCE(sku,'') AS sku, qty::text AS qty, ${NO_PRICE} FROM purchase_bill_line WHERE company_id=$1 AND bill_id=$2 ORDER BY line_no`,
  stock_entry: `SELECT sku, qty::text AS qty, ${NO_PRICE} FROM (SELECT line_no, sku, qty FROM stock_adjustment_line WHERE company_id=$1 AND adjustment_id=$2
    UNION ALL SELECT 0, sku, qty FROM production_run WHERE company_id=$1 AND id=$2 UNION ALL SELECT 0, sku, qty FROM subcontract_receipt WHERE company_id=$1 AND id=$2) x ORDER BY line_no`,
  // what was approved: each expense with its amount, and the days of the leave
  expense_claim: `SELECT account || '|' || description AS sku, (amount+vat)::text AS qty, ${NO_PRICE} FROM expense_claim_line WHERE company_id=$1 AND claim_id=$2 ORDER BY line_no`,
  leave: `SELECT type || '|' || from_date || '|' || to_date AS sku, days::text AS qty, ${NO_PRICE} FROM leave_request WHERE company_id=$1 AND id=$2`,
}
/** Stock taken at cost: its value moves with the average cost while it waits, so what was approved is the goods, not the value. */
const AT_COST = new Set<PostingDoc>(['stock_entry', 'delivery'])
const SUPPLIER = new Set<PostingDoc>(['grn', 'bill', 'supplier_payment', 'landed_cost'])

async function readPosted(tx: Tx, companyId: string, type: PostingDoc, id: string): Promise<DocRow | null> {
  const r = (await tx.query<PostedRow>(SQL[type], [companyId, id])).rows[0]
  if (!r) return null
  const lines = LINES[type] ? (await tx.query<PostedLine>(LINES[type]!, [companyId, id])).rows : []
  return { id: r.id, docNo: r.docNo, status: 'draft', version: 1, branchId: r.branchId, amount: r.amount, partyId: r.partyId, partyName: r.partyName, createdBy: null, snapshotId: null,
    posted: { wh: r.wh, currency: r.currency, supplier: SUPPLIER.has(type), lines, ...(STAFF_DOCS.includes(type) ? { staff: { userId: r.userId ?? null, department: r.department ?? '', leaveDays: r.leaveDays === undefined ? null : Number(r.leaveDays), leaveType: r.leaveType ?? null } } : {}) } }
}

/** One request covers everything a posting holds: the levels of each rule it meets, one after the other, each only once. */
function together(hits: { type: PostingDoc; rule: ApprovalRule; reasons: string[] }[]): { rule: ApprovalRule; reasons: string[] } {
  const kinds = new Set(hits.map(h => h.type))
  const say = (h: typeof hits[number]) => kinds.size > 1 ? h.reasons.map(r => `${GATES[h.type].doc.toLowerCase()}: ${r}`) : h.reasons
  const reasons = [...new Set(hits.flatMap(say))]
  const rules = [...new Map(hits.map(h => [`${h.rule.gate}|${h.rule.id}`, h.rule])).values()]
  if (rules.length === 1) return { rule: rules[0]!, reasons }
  // the first of two alike stays where it is, so the first level is never one that is asked beside another
  const seen = new Set<string>()
  const levels: Level[] = rules.flatMap(r => r.levels).filter(l => { const k = canonical({ ...l, with: undefined }); return !seen.has(k) && !!seen.add(k) })
  return { reasons, rule: { ...rules[0]!, id: rules.map(r => r.id).join('+').slice(0, 60), name: rules.map(r => r.name).join(' + '), levels,
    // the stricter of them holds for the whole request
    ...(rules.some(r => r.separate) ? { separate: true } : {}), ...(rules.some(r => r.ownerSelf === false) ? { ownerSelf: false } : {}) } }
}

/** Nothing is posted with a customer, supplier or item that is not approved yet, a counter sale included. */
async function usable(tx: Tx, p: Principal, docs: { type: PostingDoc; id: string }[]) {
  if ((await loadCtx(tx, p.companyId)).plain) return
  for (const type of new Set(docs.map(d => d.type))) await requireApproved(tx, p.companyId, type, docs.filter(d => d.type === type).map(d => d.id))
}

async function check(tx: Tx, p: Principal, docs: { type: PostingDoc; id: string }[]) {
  if ((await loadCtx(tx, p.companyId)).plain) return
  const rows: { type: PostingDoc; d: DocRow }[] = []
  for (const x of docs) { const d = await readPosted(tx, p.companyId, x.type, x.id); if (d) rows.push({ type: x.type, d }) }
  const hits: { type: PostingDoc; rule: ApprovalRule; reasons: string[]; d: DocRow }[] = []
  let n: Awaited<ReturnType<typeof names>> | null = null
  for (const { type, d } of rows) {
    const g = GATES[type]
    const def = await currentDef(tx, p, g.flow, d.branchId)
    if (!def?.approvals.some(r => r.active && r.gate === g.gate)) continue
    n ??= await names(tx, p.companyId)
    await oneByOne(tx, p.companyId, type, d, def)
    const hit = await ruleFor(tx, p.companyId, type, d, def, n, p.userId)
    if (hit) hits.push({ type, rule: hit.rule, d,
      // the cost of stock is not told to a role that does not see it
      reasons: VALUE_HIDDEN.includes(type) ? hit.reasons.map(noValue) : hit.reasons })
  }
  if (!hits.length) return
  const hash = createHash('sha256').update(canonical(rows.map(({ type, d }) => ({ type, branch: d.branchId, party: d.partyId, amount: AT_COST.has(type) ? null : D(d.amount).toFixed(2),
    lines: d.posted!.lines.map(l => [l.sku, D(l.qty).toFixed(4)]) })))).digest('hex')
  const s = submitting.getStore()
  if (s?.approved && s.approved.hash === hash) return
  const one = together(hits), first = hits[0]!
  const staff = first.d.posted?.staff, about = staff ? { userId: staff.userId, department: staff.department } : null
  const who = firstWho(one.rule, n!, { branch_id: first.d.branchId, requested_by: p.userId, about })
  const message = `Needs ${who} approval – ${one.reasons.join('; ')}`
  if (s) {
    const main = hits.filter(h => h.type === first.type)
    s.held = { ...one, about, hash, branchId: first.d.branchId, party: first.d.partyName, amount: main.reduce((t, h) => t.plus(h.d.amount), D(0)).toFixed(2), message }
    throw new HttpError(409, message, 'approval_required')
  }
  throw new HttpError(409, `${message}. ${ambient.getStore()?.forced ? 'A posted document cannot be amended into one that needs approval: delete it and enter it again, so it is approved first.' : 'Save it as a draft and submit it, so it is sent for approval first.'}`, 'approval_required')
}

/* ---- the draft that waits --------------------------------------------------------------------------------- */
/** The last request of this version of a draft, when it still counts. */
export async function draftRequest(tx: Tx, companyId: string, type: string, id: string, version: number): Promise<Req | null> {
  if (!(type in GATES)) return null
  const r = (await latestRequests(tx, companyId, type as PostingDoc, [id])).get(id)
  return r && r.doc_version === version && r.status !== 'cancelled' && r.status !== 'withdrawn' ? r : null
}

/** Send a draft whose posting was held for approval. */
export async function sendDraft(tx: Tx, p: Principal, d: { id: string; doc_type: string; draft_no: string; version: number }, held: Held, ip?: string): Promise<{ requestId: string; message: string }> {
  const type = d.doc_type as PostingDoc
  const before = (await latestRequests(tx, p.companyId, type, [d.id])).get(d.id)
  if (before?.status === 'pending') await tx.query(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, before.id])
  await pin(tx, p, type, d.id, held.branchId)
  const n = await names(tx, p.companyId)
  const def = (await currentDef(tx, p, GATES[type].flow, held.branchId))!
  const row: DocRow = { id: d.id, docNo: d.draft_no, status: 'draft', version: d.version, branchId: held.branchId, amount: held.amount, partyId: null, partyName: held.party, createdBy: null, snapshotId: null }
  const r = await createRequest(tx, p, type, row, held, '', def, n, before?.status ?? 'none', held.hash, ip)
  const again = before?.status === 'approved' && before.doc_version === d.version ? 'What it posts has changed since it was approved, so it is sent again. ' : ''
  return { requestId: r.requestId, message: `${again}${held.message.replace(/^Needs /, 'Waiting for ')}` }
}

/** What a draft waiting for approval refuses. */
export function requireNotWaiting(r: Req | null, draftNo: string, doing: 'change' | 'delete') {
  if (r?.status === 'pending') throw conflict(`${draftNo} waits for approval. Take it back first (Withdraw), or ask the approver to send it back, to ${doing} it.`)
}

export interface DraftState { approval?: ApprovalView; actions: string[]; canDecide: boolean; decided: boolean }
/**
 * The approval state of drafts and the steps open to this user now: nothing but Withdraw for whoever sent it and the decision for
 * the approver while it waits; Post (the submit action) once approved; the draft's own steps again after a refusal.
 */
export async function draftStates(tx: Tx, p: Principal, rows: { id: string; doc_type: string; version: number; status: string }[], own: (id: string) => string[]): Promise<Map<string, DraftState>> {
  const out = new Map<string, DraftState>(rows.map(r => [r.id, { actions: own(r.id), canDecide: false, decided: false }]))
  if (!rows.length || (await loadCtx(tx, p.companyId)).plain) return out
  const open = rows.filter(r => r.status === 'draft')
  for (const [id, message] of await heldBy(tx, p.companyId, 'draft', open.map(r => r.id))) {
    const st = out.get(id)!
    st.actions = st.actions.filter(a => a !== 'submit')
    st.approval = heldView(message)
  }
  const live: Req[] = []
  for (const type of new Set(rows.map(r => r.doc_type))) if (type in GATES) {
    const reqs = await latestRequests(tx, p.companyId, type as PostingDoc, rows.filter(r => r.doc_type === type).map(r => r.id))
    for (const r of rows) { const q = reqs.get(r.id); if (q && r.doc_type === type && q.doc_version === r.version && q.status !== 'cancelled' && q.status !== 'withdrawn') live.push(q) }
  }
  if (!live.length) return out
  const n = await names(tx, p.companyId), dels = await delegations(tx, p.companyId)
  const steps = (await tx.query<Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id = ANY($2)', [p.companyId, live.map(r => r.id)])).rows
  for (const q of live) {
    const st = out.get(q.doc_id)!
    st.decided = steps.some(s => s.request_id === q.id && s.approver_id === p.userId)
    st.canDecide = mine(q, n, dels, steps, p.userId).length > 0
    // a posted draft shows only what it is: its approval stays in the history
    if (rows.find(r => r.id === q.doc_id)!.status !== 'draft') continue
    st.approval = view(q, n, steps, st.canDecide)
    if (q.status === 'pending') st.actions = [...(st.canDecide ? ['approve', 'reject', 'send_back'] : []), ...(q.requested_by === p.userId ? ['withdraw'] : [])]
  }
  return out
}

/** A draft that is deleted or changed stops counting for its request. */
export async function dropDraftRequest(tx: Tx, p: Principal, type: string, id: string, why: string, ip?: string) {
  if (!(type in GATES) || (await loadCtx(tx, p.companyId)).plain) return
  const r = await tx.query(`UPDATE approval_request SET status='cancelled', decided_at=now() WHERE company_id=$1 AND doc_type=$2 AND doc_id=$3 AND status IN ('pending','approved') RETURNING id`, [p.companyId, type, id])
  if (r.rowCount) await audit(tx, p, 'approval_cancel', 'posting_draft', id, { approval: 'sent' }, { approval: 'cancelled', why }, ip)
}
