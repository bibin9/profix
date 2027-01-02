import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { DocIds } from '../docIds.js'
import { randomUUID } from 'node:crypto'
import { gatePosting } from '../process/posting.js'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, canBranch, can, screenCan, seesStockCost, notFound, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, r2, parseDec, Decimal } from '../money.js'
import { postJournal, projectCostCentre, type PostLine } from '../ledger.js'
import { itemPosting } from '../itemLedger.js'
import { stockIn, stockOut, stockItem, warehouse, writeOffInTransit, checkQty, currentCost, today } from '../stock.js'
import { checkListValue } from '../lists.js'
import { me } from '../app.js'
import { LineDesc } from '../lineDesc.js'
import { fewAtOnce, jsonRow, packedAnswer } from '../packed.js'
import { afterDraftSave } from '../draftSwitch.js'
import * as proc from '../process/engine.js'
import { FxIn, fxCols } from '../fx.js'
import { BatchInZ, BatchOutZ } from '../batchz.js'
import { anItsStatus } from '../orderWords.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const docDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})
const qtyIn = (signed = false) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const d = parseDec(v, 'Quantity', { dp: 4, max: '999999999' })
    if (d.isZero() || (!signed && d.isNeg())) throw new Error('Quantity must be more than zero')
    return d
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
// a counted quantity: zero is a real count (the shelf is empty)
const countIn = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, 'Counted quantity', { min: 0, dp: 4, max: '999999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const costIn = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, 'Unit cost', { min: 0, dp: 4 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})

/** Lines sorted by SKU so concurrent postings always lock rows in the same order (no deadlocks). */
const bySku = <T extends { sku: string }>(a: T, b: T) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0

export const TransferIn = z.object({
  date: docDate, fromWh: z.string().min(1), toWh: z.string().min(1), notes: z.string().max(500).default(''),
  lines: z.array(z.object({ sku: z.string().trim().toUpperCase().min(1), qty: qtyIn(), description: LineDesc })).min(1).max(500),
})

/** The batches sent on a transfer's line (28 Dec), the soonest to expire first; null before dispatch or for an item without batches. */
const TLINE_BATCHES = `(SELECT json_agg(json_build_object('batchNo', x.batch_no, 'qty', x.dispatched::text, 'expiryDate', to_char(b.expiry_date,'YYYY-MM-DD')) ORDER BY b.expiry_date NULLS LAST, x.batch_no)
              FROM transfer_batch x LEFT JOIN item_batch b ON b.company_id=x.company_id AND b.sku=l.sku AND b.batch_no=x.batch_no
             WHERE x.company_id=l.company_id AND x.transfer_id=l.transfer_id AND x.line_no=l.line_no) AS batches`

interface TLine { lineNo: number; sku: string; name: string; description: string; qty: string; dispatched: string; received: string; inTransit: string; unitCost: string;
  /** What the line's dispatch and receipts posted, read from the movement ledger, so the panel shows the journal's own figures. */
  sentValue: string; receivedValue: string
  /** BR-109: what was asked for, why less was approved, what arrived short or damaged and why, and what went back or was written off. */
  returnedValue: string; requested: string | null; approveReason: string | null; short: string; shortReason: string | null; returned: string; writtenOff: string; writtenOffValue: string
  /** 28 Dec: the batches sent, once dispatched */ batches?: { batchNo: string; qty: string; expiryDate: string | null }[] | null }
interface TDoc { id: string; docNo: string; date: string; fromWh: string; fromName: string; fromBranch: string; toWh: string; toName: string; toBranch: string; status: string; notes: string; version: number; lines: TLine[]
  kind?: string; neededBy?: string | null; reason?: string; rejectReason?: string | null; vehicle?: string | null; driver?: string | null; createdBy?: string | null; decidedByName?: string | null }
/** A line's posted value out (dispatch) and in (receipts so far): the same moves its journals were posted from. */
const TLINE_VALUES = `(SELECT COALESCE(sum(m.value), 0) FROM stock_move m WHERE m.company_id=l.company_id AND m.doc_type='TRF' AND m.doc_id=l.transfer_id::text AND m.sku=l.sku AND m.kind='transfer_out') AS "sentValue",
            (SELECT COALESCE(sum(m.value), 0) FROM stock_move m WHERE m.company_id=l.company_id AND m.doc_type='TRF' AND m.doc_id=l.transfer_id::text AND m.sku=l.sku AND m.kind='transfer_in'
                AND m.wh=(SELECT x.to_wh FROM transfer x WHERE x.company_id=l.company_id AND x.id=l.transfer_id)) AS "receivedValue",
            (SELECT COALESCE(sum(m.value), 0) FROM stock_move m WHERE m.company_id=l.company_id AND m.doc_type='TRF' AND m.doc_id=l.transfer_id::text AND m.sku=l.sku AND m.kind='transfer_in'
                AND m.wh=(SELECT x.from_wh FROM transfer x WHERE x.company_id=l.company_id AND x.id=l.transfer_id)) AS "returnedValue",
            l.requested_qty AS "requested", l.approve_reason AS "approveReason", l.short_qty AS "short", l.short_reason AS "shortReason",
            l.returned_qty AS "returned", l.written_off_qty AS "writtenOff", l.written_off_value AS "writtenOffValue"`
export async function readTransfer(tx: Tx, companyId: string, id: string): Promise<TDoc | null> {
  const t = await tx.query(
    `SELECT t.id, t.doc_no AS "docNo", t.doc_date AS date, t.from_wh AS "fromWh", f.name AS "fromName", f.branch_id AS "fromBranch", (SELECT b.name FROM branch b WHERE b.company_id=f.company_id AND b.id=f.branch_id) AS "fromBranchName",
            t.to_wh AS "toWh", w.name AS "toName", w.branch_id AS "toBranch", (SELECT b.name FROM branch b WHERE b.company_id=w.company_id AND b.id=w.branch_id) AS "toBranchName", t.status, t.notes, t.version, t.dispatched_at AS "dispatchedAt",
            t.kind, to_char(t.needed_by,'YYYY-MM-DD') AS "neededBy", t.reason, t.reject_reason AS "rejectReason", t.vehicle, t.driver, t.created_by AS "createdBy",
            (SELECT u.name FROM app_user u WHERE u.company_id=t.company_id AND u.id=t.decided_by) AS "decidedByName"
       FROM transfer t JOIN warehouse f ON f.company_id=t.company_id AND f.id=t.from_wh JOIN warehouse w ON w.company_id=t.company_id AND w.id=t.to_wh
      WHERE t.company_id=$1 AND t.id=$2`, [companyId, id])
  if (!t.rows[0]) return null
  const l = await tx.query<TLine>(
    `SELECT l.line_no AS "lineNo", l.sku, i.name, l.description, l.qty, l.dispatched_qty AS "dispatched", l.received_qty AS "received",
            l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty AS "inTransit", l.unit_cost AS "unitCost", ${TLINE_VALUES}, ${TLINE_BATCHES}
       FROM transfer_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.transfer_id=$2 ORDER BY l.line_no`, [companyId, id])
  return { ...t.rows[0], lines: l.rows }
}

/** readTransfer for many transfers at once (the list with ?full=1): two queries in all, each transfer exactly as readTransfer gives it. */
async function readTransferMany(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, TDoc>> {
  const out = new Map<string, TDoc>()
  if (!ids.length) return out
  const t = await tx.query(
    `SELECT t.id, t.doc_no AS "docNo", t.doc_date AS date, t.from_wh AS "fromWh", f.name AS "fromName", f.branch_id AS "fromBranch", (SELECT b.name FROM branch b WHERE b.company_id=f.company_id AND b.id=f.branch_id) AS "fromBranchName",
            t.to_wh AS "toWh", w.name AS "toName", w.branch_id AS "toBranch", (SELECT b.name FROM branch b WHERE b.company_id=w.company_id AND b.id=w.branch_id) AS "toBranchName", t.status, t.notes, t.version, t.dispatched_at AS "dispatchedAt",
            t.kind, to_char(t.needed_by,'YYYY-MM-DD') AS "neededBy", t.reason, t.reject_reason AS "rejectReason", t.vehicle, t.driver, t.created_by AS "createdBy",
            (SELECT u.name FROM app_user u WHERE u.company_id=t.company_id AND u.id=t.decided_by) AS "decidedByName"
       FROM transfer t JOIN warehouse f ON f.company_id=t.company_id AND f.id=t.from_wh JOIN warehouse w ON w.company_id=t.company_id AND w.id=t.to_wh
      WHERE t.company_id=$1 AND t.id = ANY($2)`, [companyId, ids])
  const l = await tx.query<TLine & { transferId: string }>(
    `SELECT l.transfer_id AS "transferId", l.line_no AS "lineNo", l.sku, i.name, l.description, l.qty, l.dispatched_qty AS "dispatched", l.received_qty AS "received",
            l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty AS "inTransit", l.unit_cost AS "unitCost", ${TLINE_VALUES}, ${TLINE_BATCHES}
       FROM transfer_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.transfer_id = ANY($2) ORDER BY l.transfer_id, l.line_no`, [companyId, ids])
  const lines = new Map<string, TLine[]>()
  for (const { transferId, ...x } of l.rows) { const a = lines.get(transferId) ?? []; a.push(x as TLine); lines.set(transferId, a) }
  for (const row of t.rows) out.set(row.id, { ...row, lines: lines.get(row.id) ?? [] })
  return out
}

/** The next valid steps for this user on a transfer, so screens show only buttons that will work. */
export function transferActions(p: Principal, t: { status: string; fromBranch: string; toBranch: string }) {
  const post = screenCan(p.perms, 'inventory:transfers', 'post')
  const create = screenCan(p.perms, 'inventory:transfers', 'create')
  const a: string[] = []
  if (t.status === 'draft' && create && (canBranch(p, t.fromBranch) || canBranch(p, t.toBranch))) a.push('edit', 'cancel')
  // BR-109: a request saved as a draft is the asking branch's until it is sent; the sender cannot dispatch it yet
  const asking = (t as { kind?: string }).kind === 'request' && t.fromBranch !== t.toBranch
  if (t.status === 'draft' && asking) {
    const mine = create && canBranch(p, t.toBranch)
    return mine ? ['edit', 'cancel', 'submit_request'] : []
  }
  if (t.status === 'draft' && post && canBranch(p, t.fromBranch)) a.push('dispatch')
  if ((t.status === 'dispatched' || t.status === 'partly_received') && post && canBranch(p, t.toBranch)) a.push('receive')
  // BR-109: only the sending branch approves, rejects and dispatches a request; only the requesting branch withdraws it.
  if (t.status === 'requested' && post && canBranch(p, t.fromBranch)) a.push('approve', 'reject')
  if (t.status === 'requested' && create && canBranch(p, t.toBranch)) a.push('cancel')
  if ((t.status === 'approved' || t.status === 'part_approved') && post && canBranch(p, t.fromBranch)) a.push('dispatch')
  // Q5: a transfer the other branch sent (not asked for) can be refused while none of it is received: it goes back.
  const x = t as { lines?: TLine[]; kind?: string }
  const lines = x.lines ?? []
  if (t.status === 'dispatched' && x.kind !== 'request' && t.fromBranch !== t.toBranch && post && canBranch(p, t.toBranch) && !canBranch(p, t.fromBranch)
      && lines.every(l => D(l.received).isZero())) a.push('refuse')
  // A short or damaged quantity stays in transit until it goes back to the sender, or Owner or Finance writes it off.
  const shortLeft = lines.some(l => shortOpen(l).gt(0))
  if ((t.status === 'partly_received') && shortLeft) {
    if (post && canBranch(p, t.fromBranch)) a.push('return')
    if (can(p, 'finance', 'post') && (canBranch(p, t.fromBranch) || canBranch(p, t.toBranch))) a.push('write_off')
  }
  return a
}
/** What is still to settle on a line that arrived short or damaged: the reported quantity not yet returned or written off,
 *  never more than what is still in transit. */
function shortOpen(l: TLine) {
  const open = D(l.short).minus(l.returned).minus(l.writtenOff)
  return Decimal.max(D(0), Decimal.min(open, D(l.inTransit)))
}

/** Stock cost and value: finance viewers, or inventory with export rights. Everyone else sees quantities only. */
const seesCost = seesStockCost

/** A stock adjustment as posted (also the variance of a stock count). */
const AdjIn = z.object({
    date: docDate, wh: z.string().min(1), reason: z.enum(['opening', 'count', 'damage', 'write_off', 'found', 'other']), notes: z.string().max(500).default(''),
    // optional: the account the value goes to instead of Stock Adjustments (an expense for goods used, an income for goods received free)
    account: z.string().trim().max(20).optional(),
    /** the account is only the one the form starts with, nobody chose it: an item with its own stock adjustment ledger uses that */
    accountDefault: z.boolean().optional(), purpose: z.enum(['issue', 'receipt', 'damage', 'count']).optional(), damageType: z.string().trim().max(60).optional(),
    /** the project the goods were issued to, or brought back from */ projectId: z.string().max(60).optional(),
    lines: z.array(z.object({ sku: z.string().trim().toUpperCase().min(1), qty: qtyIn(true), unitCost: costIn.optional(), batches: z.array(BatchInZ).max(200).optional(), description: LineDesc.optional() })).min(1).max(1000),
  })
type AdjBody = z.infer<typeof AdjIn>
/** `gate` false: the differences of a stock count, which is its own step (Workflow Studio 1B leaves it as it is). */
export async function postAdjustment(tx: Tx, p: Principal, b: AdjBody, ip: string | undefined, gate = true) {
  const w = await warehouse(tx, p.companyId, b.wh)
  requireBranch(p, w.branchId)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, b.reason === 'opening' ? 'OPN' : 'ADJ', b.date)
  let contraAcc: string | undefined, chosen = false
  if (b.account && b.reason !== 'opening') {
    const a = (await tx.query<{ type: string; active: boolean; purpose: string | null }>('SELECT type, active, purpose FROM account WHERE company_id=$1 AND code=$2', [p.companyId, b.account])).rows[0]
    if (!a || !a.active) throw badRequest(`Account ${b.account} does not exist.`)
    if (!['Expense', 'Income', 'Equity'].includes(a.type) || ['inventory', 'cogs', 'sales'].includes(a.purpose ?? '')) throw badRequest(`Account ${b.account} cannot take a stock adjustment; choose an expense or income account.`)
    contraAcc = b.account
    chosen = !b.accountDefault && a.purpose !== 'stock_adjust'
  }
  if (b.projectId) {
    if (b.purpose !== 'issue' && b.purpose !== 'receipt') throw badRequest('Only a material issue or a material receipt can name a project.')
    const pr = (await tx.query<{ no: string; status: string; branch: string }>('SELECT doc_no AS no, status, branch_id AS branch FROM project WHERE company_id=$1 AND id=$2', [p.companyId, b.projectId])).rows[0]
    if (!pr || !canBranch(p, pr.branch)) throw badRequest('Choose one of the projects.')
    if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}: goods can no longer be put on it.`)
  }
  await tx.query('INSERT INTO stock_adjustment (company_id, id, doc_no, doc_date, wh, reason, notes, posted_by, account, purpose, damage_type, project_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
    [p.companyId, id, docNo, b.date, b.wh, b.reason, b.notes, p.userId, contraAcc ?? null, b.purpose ?? null, b.damageType || null, b.projectId || null])
  if (gate) gatePosting(tx, p, 'stock_entry', id)
  const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: b.reason === 'opening' ? 'OPN' : 'ADJ', docId: id, docNo }
  const contra = b.reason === 'opening' ? 'opening' : 'stock_adjust'
  const led = await itemPosting(tx, p.companyId, b.lines.map(l => l.sku))
  // the account chosen on the entry comes first, then the item's own, then the usual one
  const other = (sku: string): PostLine => {
    if (contra === 'opening') return { purpose: contra }
    const own = led.to('stock_adjust', sku)
    return contraAcc && (chosen || !own.account) ? { account: contraAcc } : own
  }
  // goods issued to a project belong to it, whatever cost centre the item has
  const iccs = b.projectId ? new Map<string, string>() : led.costCentres
  const jl: PostLine[] = []
  let n = 0
  for (const l of [...b.lines].sort(bySku)) {
    const it = await stockItem(tx, p.companyId, l.sku)
    checkQty(l.qty.abs(), it.decimals, l.sku)
    let value: Decimal, unit: Decimal
    if (l.qty.isPos()) {
      unit = l.unitCost ?? await currentCost(tx, p.companyId, l.sku)
      value = (await stockIn(tx, doc, { sku: l.sku, wh: b.wh, qty: l.qty, unitCost: unit, kind: b.reason === 'opening' ? 'opening' : 'adjust_in', newStock: true, batches: l.batches })).value
      jl.push({ ...led.to('inventory', l.sku), debit: value }, { ...other(l.sku), credit: value, ccDefault: iccs.get(l.sku) ?? null })
    } else {
      // Removing stock may name batches (by default earliest expiry first); expired stock can be written off.
      const out = await stockOut(tx, doc, { sku: l.sku, wh: b.wh, qty: l.qty.abs(), kind: 'adjust_out', leavesCompany: true, whName: w.name, allowExpired: true,
        batches: l.batches?.map(x => ({ batchNo: x.batchNo, qty: x.qty })) })
      value = out.value; unit = out.unitCost
      jl.push({ ...other(l.sku), debit: value, ccDefault: iccs.get(l.sku) ?? null }, { ...led.to('inventory', l.sku), credit: value })
    }
    await tx.query('INSERT INTO stock_adjustment_line (company_id, adjustment_id, line_no, sku, qty, unit_cost, description) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [p.companyId, id, ++n, l.sku, l.qty.toFixed(4), unit.toFixed(4), l.description ?? ''])
  }
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: w.branchId, sourceType: 'adjustment', sourceId: id,
    narration: `${b.reason === 'opening' ? 'Opening stock' : 'Stock adjustment'} ${docNo} at ${w.name}`, costCentre: await projectCostCentre(tx, p.companyId, b.projectId), lines: jl })
  await audit(tx, p, 'post', 'adjustment', id, null, { docNo, wh: b.wh, reason: b.reason, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })) }, ip)
  return { id, docNo, journal: j?.docNo ?? null }
}

async function checkTransferInput(tx: Tx, p: Principal, b: z.infer<typeof TransferIn>) {
  if (b.fromWh === b.toWh) throw badRequest('Choose two different warehouses.')
  const from = await warehouse(tx, p.companyId, b.fromWh), to = await warehouse(tx, p.companyId, b.toWh)
  if (!canBranch(p, from.branchId) && !canBranch(p, to.branchId)) throw forbidden('You do not have access to either warehouse.')
  const seen = new Set<string>()
  for (const l of b.lines) {
    if (seen.has(l.sku)) throw badRequest(`${l.sku} is listed twice.`)
    seen.add(l.sku)
    const it = await stockItem(tx, p.companyId, l.sku)
    checkQty(l.qty, it.decimals, l.sku)
  }
  return { from, to }
}
/** BR-109: tell the person who asked for the stock what happened to the request (in the bell, whatever the Process Setup says). */
async function tellRequester(tx: Tx, companyId: string, t: TDoc, event: string, title: string, body: string) {
  if (!t.createdBy) return
  await tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) SELECT $1,$2,$3,'transfer',$4,$5,$6,$7
                   WHERE EXISTS (SELECT 1 FROM app_user u WHERE u.company_id=$1 AND u.id=$2 AND u.active)`, [companyId, t.createdBy, event, t.id, t.docNo, title, body])
}
/** BR-109: tell the sending branch's people who can approve that a request waits for them. */
async function tellApprovers(tx: Tx, p: Principal, t: TDoc) {
  const users = (await tx.query<{ id: string; perms: Record<string, string[]> | null }>(
    `SELECT u.id, r.perms FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id
      WHERE u.company_id=$1 AND u.active AND u.id <> $2
        AND (u.all_branches OR EXISTS (SELECT 1 FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id AND b.branch_id=$3))`, [p.companyId, p.userId, t.fromBranch])).rows
  for (const u of users) {
    const inv = u.perms?.inventory ?? []
    if (!Array.isArray(inv) || !inv.includes('post')) continue
    await tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) VALUES ($1,$2,'transfer.requested','transfer',$3,$4,$5,$6)`,
      [p.companyId, u.id, t.id, t.docNo, `Transfer request ${t.docNo} waits for your approval`, `${p.name} at ${t.toName} asks for stock from ${t.fromName}${t.reason ? `: ${t.reason}` : ''}.`])
  }
}

/** Save a draft transfer (the Transfers screen, and a transfer raised for a back order). Stock does not move until it is dispatched. */
export async function createTransferDraft(tx: Tx, p: Principal, b: z.infer<typeof TransferIn>, ip?: string) {
  const { from } = await checkTransferInput(tx, p, b)
  await proc.requireFields(tx, p, 'transfer', 'transfer', from.branchId, { notes: b.notes })
  const id = randomUUID()
  const docNo = await proc.docNo(tx, p, 'transfer', 'TRF', b.date, from.branchId)
  await tx.query('INSERT INTO transfer (company_id, id, doc_no, doc_date, from_wh, to_wh, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [p.companyId, id, docNo, b.date, b.fromWh, b.toWh, b.notes, p.userId])
  let n = 0
  for (const l of b.lines) await tx.query('INSERT INTO transfer_line (company_id, transfer_id, line_no, sku, qty, description) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, ++n, l.sku, l.qty.toFixed(4), l.description])
  await audit(tx, p, 'create', 'transfer', id, null, { docNo, fromWh: b.fromWh, toWh: b.toWh, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })) }, ip)
  await proc.pin(tx, p, 'transfer', id, from.branchId)
  const t = (await readTransfer(tx, p.companyId, id))!
  return proc.decorateOne(tx, p, 'transfer', { ...t, actions: transferActions(p, t) })
}

/** Dispatch a draft transfer: stock leaves the source warehouse into goods in transit (Dr Transit, Cr Inventory). Throws, and so
 *  rolls back the caller's transaction, when the stock is not there or the transfer waits for approval. */
async function dispatchTransfer(tx: Tx, p: Principal, id: string, lines: { lineNo: number; batches: z.infer<typeof BatchOutZ>[] }[] | undefined, ip: string | undefined,
  carrier?: { vehicle?: string; driver?: string }) {
  const t = await readTransfer(tx, p.companyId, id)
  if (!t || !(canBranch(p, t.fromBranch) || canBranch(p, t.toBranch))) throw notFound('Transfer')
  requireBranch(p, t.fromBranch)
  // Process Setup: a transfer held for approval is dispatched only once approved (checked here, on the server)
  if (t.status === 'draft') await proc.assertGate(tx, p, 'transfer', id)
  // Claim the transfer: a second dispatch (double click, two users) finds it no longer a draft.
  if (t.status === 'requested' || (t.status === 'draft' && t.kind === 'request' && t.fromBranch !== t.toBranch)) throw conflict('This request has not been approved yet. Approve it first.')
  const claim = await tx.query(`UPDATE transfer SET status='dispatched', dispatched_by=$3, dispatched_at=now(), version=version+1,
                                   vehicle=COALESCE($4, vehicle), driver=COALESCE($5, driver)
                                 WHERE company_id=$1 AND id=$2 AND status IN ('draft','approved','part_approved') RETURNING doc_no`,
    [p.companyId, id, p.userId, carrier?.vehicle || null, carrier?.driver || null])
  if (!claim.rowCount) throw conflict(['draft', 'approved', 'part_approved'].includes(t.status) ? 'This transfer changed. Reload and try again.' : `This transfer is already ${t.status.replace('_', ' ')}.`)
  const date = today() < t.date ? t.date : today()
  const doc = { companyId: p.companyId, userId: p.userId, date, docType: 'TRF', docId: id, docNo: t.docNo }
  let total = D(0)
  const moved: { sku: string; value: Decimal }[] = []
  for (const l of [...t.lines].sort(bySku)) {
    // BR-109: a requested line the sender approved none of has nothing to send
    if (D(l.qty).isZero()) continue
    await stockItem(tx, p.companyId, l.sku)
    const out = await stockOut(tx, doc, { sku: l.sku, wh: t.fromWh, qty: D(l.qty), kind: 'transfer_out', leavesCompany: false, whName: t.fromName,
      batches: lines?.find(x => x.lineNo === l.lineNo)?.batches })
    await tx.query('UPDATE transfer_line SET dispatched_qty=qty, unit_cost=$4 WHERE company_id=$1 AND transfer_id=$2 AND line_no=$3',
      [p.companyId, id, l.lineNo, out.unitCost.toFixed(4)])
    // Remember which batches left, so the destination receives the same ones.
    for (const x of out.batches)
      await tx.query('INSERT INTO transfer_batch (company_id, transfer_id, line_no, batch_no, dispatched) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, l.lineNo, x.batchNo, x.qty.toFixed(4)])
    total = total.plus(out.value)
    moved.push({ sku: l.sku, value: out.value })
  }
  const led = await itemPosting(tx, p.companyId, moved.map(x => x.sku))
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: t.fromBranch, sourceType: 'transfer_dispatch', sourceId: id,
    narration: `Transfer ${t.docNo} dispatched from ${t.fromName} to ${t.toName}`, lines: [...led.split('transit', 'debit', moved), ...led.split('inventory', 'credit', moved)] })
  await audit(tx, p, 'dispatch', 'transfer', id, { status: t.status }, { status: 'dispatched', value: total.toFixed(2), ...(carrier?.vehicle ? { vehicle: carrier.vehicle } : {}), ...(carrier?.driver ? { driver: carrier.driver } : {}) }, ip)
  if (t.kind === 'request') await tellRequester(tx, p.companyId, t, 'transfer.dispatched', `Transfer ${t.docNo} is on its way`, `${p.name} dispatched your request ${t.docNo} from ${t.fromName}.`)
  await proc.event(tx, p, 'transfer', 'transfer.dispatched', { docType: 'transfer', docId: id, docNo: t.docNo, branchId: t.toBranch, title: `Transfer ${t.docNo} is on its way`, body: `${p.name} dispatched ${t.docNo} from ${t.fromName} to ${t.toName}.` })
  const after = (await readTransfer(tx, p.companyId, id))!
  return { ...after, actions: transferActions(p, after), journal: j?.docNo ?? null }
}

export async function inventoryRoutes(app: FastifyInstance) {
  const db = app.db

  // ---- Stock on hand -------------------------------------------------------
  /**
   * Stock by item and warehouse: on hand, reserved, available, reorder level, value at average cost.
   * Quantities at every branch are visible to inventory viewers (to find stock to transfer); value needs finance or inventory export.
   */
  app.get('/stock', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ branch: z.string().optional(), wh: z.string().optional(), sku: z.string().optional(), q: z.string().optional(), category: z.string().optional() }).parse(req.query)
    const r = await cq(db, p.companyId,
      `SELECT b.sku, i.name, i.category, i.item_group AS "group", i.uom, b.wh, w.name AS "whName", w.branch_id AS "branchId",
              greatest(b.on_hand, 0) AS "onHand", greatest(-b.on_hand, 0) AS ahead, b.reserved, greatest(b.on_hand - b.reserved, 0) AS available, i.reorder_level AS "reorderLevel",
              COALESCE(c.avg_cost, i.std_cost) AS "avgCost", round(b.on_hand * COALESCE(c.avg_cost, i.std_cost), 2) AS value
         FROM stock_balance b JOIN item i ON i.company_id=b.company_id AND i.sku=b.sku
         JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
         LEFT JOIN item_cost c ON c.company_id=b.company_id AND c.sku=b.sku
        WHERE b.company_id=$1 AND ($2::text IS NULL OR w.branch_id=$2) AND ($3::text IS NULL OR b.wh=$3) AND ($4::text IS NULL OR b.sku=upper($4))
          AND ($5::text IS NULL OR i.sku ILIKE '%'||$5||'%' OR i.name ILIKE '%'||$5||'%' OR i.barcode=$5 OR EXISTS (SELECT 1 FROM item_barcode x WHERE x.company_id=i.company_id AND x.sku=i.sku AND x.barcode=$5)) AND ($6::text IS NULL OR i.category=$6)
        ORDER BY b.sku, b.wh`, [p.companyId, q.branch ?? null, q.wh ?? null, q.sku ?? null, q.q ?? null, q.category ?? null])
    const showValue = seesCost(p)
    return r.rows.map(x => showValue ? x : { ...x, avgCost: null, value: null })
  })

  /**
   * Low stock: a warehouse that has stocked the item and whose available quantity is below the reorder level.
   * Shows stock at other warehouses and a suggested quantity (up to twice the reorder level, rounded up to 10).
   */
  app.get('/low-stock', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ branch: z.string().optional() }).parse(req.query)
    const r = await cq(db, p.companyId,
      `SELECT b.sku, i.name, b.wh, w.name AS "whName", w.branch_id AS "branchId", greatest(b.on_hand - b.reserved, 0) AS available, b.on_hand - b.reserved AS net, i.reorder_level AS "reorderLevel",
              (SELECT COALESCE(json_agg(json_build_object('wh', o.wh, 'whName', ow.name, 'available', o.on_hand - o.reserved) ORDER BY o.on_hand - o.reserved DESC), '[]')
                 FROM stock_balance o JOIN warehouse ow ON ow.company_id=o.company_id AND ow.id=o.wh
                WHERE o.company_id=b.company_id AND o.sku=b.sku AND o.wh<>b.wh AND ow.active AND o.on_hand - o.reserved > 0) AS elsewhere,
              COALESCE((SELECT sum(l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty) FROM transfer_line l JOIN transfer t ON t.company_id=l.company_id AND t.id=l.transfer_id
                 WHERE l.company_id=b.company_id AND l.sku=b.sku AND t.to_wh=b.wh AND t.status IN ('dispatched','partly_received')), 0) AS "inTransitHere"
         FROM stock_balance b JOIN item i ON i.company_id=b.company_id AND i.sku=b.sku AND i.active AND i.kind='stock'
         JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh AND w.active
        WHERE b.company_id=$1 AND ($2::text IS NULL OR w.branch_id=$2) AND i.reorder_level > 0 AND b.on_hand - b.reserved < i.reorder_level
        ORDER BY (b.on_hand - b.reserved) / i.reorder_level, b.sku`, [p.companyId, q.branch ?? null])
    return r.rows.map(({ net, ...x }) => {
      const need = D(x.reorderLevel).mul(2).minus(net) // from the true figure, so what is short is ordered too
      return { ...x, suggestedQty: need.div(10).ceil().mul(10).toFixed() }
    })
  })

  /** Movement ledger for the user's branches: opening quantity, each movement with its document, closing quantity. */
  /** Serial numbers: where each unit is, or who had it. Limited to the user's branches (by where the unit is or last was). */
  app.get('/serials', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ sku: z.string().optional(), q: z.string().max(60).optional() }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    return { rows: (await cq(db, p.companyId,
      `SELECT s.serial_no AS serial, s.sku, i.name, s.status, s.wh, w.name AS "whName", to_char(s.received_on,'YYYY-MM-DD') AS received, s.in_doc_no AS source,
              to_char(s.out_date,'YYYY-MM-DD') AS "outDate", s.out_kind AS "outKind", s.out_doc_no AS "outDoc", s.party_id AS "partyId", pa.name AS party, s.transit_doc AS "transitDoc"
         FROM item_serial s JOIN item i ON i.company_id=s.company_id AND i.sku=s.sku
         LEFT JOIN warehouse w ON w.company_id=s.company_id AND w.id=s.wh
         LEFT JOIN warehouse lw ON lw.company_id=s.company_id AND lw.id=s.last_wh
         LEFT JOIN party pa ON pa.company_id=s.company_id AND pa.id=s.party_id
        WHERE s.company_id=$1 AND ($2::text IS NULL OR s.sku=$2) AND ($3::text[] IS NULL OR lw.branch_id = ANY($3))
          AND ($4::text IS NULL OR s.serial_no ILIKE '%' || $4 || '%' OR pa.name ILIKE '%' || $4 || '%')
        ORDER BY s.sku, s.seq LIMIT 5000`, [p.companyId, q.sku?.toUpperCase() ?? null, branches, q.q?.trim() || null])).rows }
  })

  /** Changes of stock value that moved no goods (bill price differences, landed charges, landed cost vouchers, goods written off on a transfer), in the
   *  order they were posted, so the screens that rebuild the average cost from the stock moves come to the same stock
   *  value as the ledger (retest 11 Dec). Value only, so only for those who may see stock value. */
  app.get('/stock-cost-adjustments', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    if (!seesCost(p)) return []
    return (await cq(db, p.companyId,
      `SELECT a.id, to_char(a.adj_date,'YYYY-MM-DD') AS date, a.sku, a.amount, a.qty, a.after_move_id AS "afterMoveId", a.source_type AS "sourceType", a.source_id AS "sourceId", a.doc_no AS "docNo"
         FROM item_cost_adjust a WHERE a.company_id=$1 ORDER BY a.adj_date, a.after_move_id, a.id`, [p.companyId])).rows
  })

  const MOVE_PACK = { cols: ['id', 'date', 'sku', 'wh', 'kind', 'qtyIn', 'qtyOut', 'unitCost', 'docType', 'docId', 'docNo', 'batchNo'], text: ['id', 'qtyIn', 'qtyOut', 'unitCost'] }
  app.get('/stock-moves', async (req, reply) => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    // afterId: only the moves after that one, with the count of all of them (stock moves never change once posted), so a
    // screen refreshing after a save takes what is new instead of every move again
    const q = z.object({ sku: z.string().optional(), wh: z.string().optional(), branch: z.string().optional(), from: dateStr.optional(), to: dateStr.optional(), docId: z.string().optional(),
      afterId: z.string().regex(/^\d{1,18}$/).optional(), pack: z.literal('1').optional() }).parse(req.query)
    if (q.branch) requireBranch(p, q.branch)
    const branches = p.branches === 'all' ? null : p.branches
    const params = [p.companyId, q.sku?.toUpperCase() ?? null, q.wh ?? null, q.branch ?? null, branches, q.docId ?? null]
    const where = `m.company_id=$1 AND ($2::text IS NULL OR m.sku=$2) AND ($3::text IS NULL OR m.wh=$3) AND ($4::text IS NULL OR w.branch_id=$4)
                   AND ($5::text[] IS NULL OR w.branch_id = ANY($5)) AND ($6::text IS NULL OR m.doc_id=$6)`
    const read = () => withCompany(db, p.companyId, async tx => {
      const opening = q.from ? (await tx.query(
        `SELECT COALESCE(sum(m.qty_in - m.qty_out), 0) AS qty FROM stock_move m JOIN warehouse w ON w.company_id=m.company_id AND w.id=m.wh WHERE ${where} AND m.move_date < $7`,
        [...params, q.from])).rows[0].qty : '0'
      const list = (cost: boolean) =>
        `SELECT m.id, m.move_date AS date, m.sku, i.name, m.wh, w.name AS "whName", m.kind, m.qty_in AS "qtyIn", m.qty_out AS "qtyOut",
                ${cost ? 'm.unit_cost' : 'NULL::numeric'} AS "unitCost", m.value, m.balance_qty AS "balanceAtWh", m.doc_type AS "docType", m.doc_id AS "docId", m.doc_no AS "docNo", m.batch_no AS "batchNo"
           FROM stock_move m JOIN warehouse w ON w.company_id=m.company_id AND w.id=m.wh JOIN item i ON i.company_id=m.company_id AND i.sku=m.sku
          WHERE ${where} AND ($7::date IS NULL OR m.move_date >= $7) AND ($8::date IS NULL OR m.move_date <= $8) AND ($9::bigint IS NULL OR m.id > $9)
          ORDER BY m.move_date, m.id`
      // every move for the screens' books, packed: only the fields they keep, the cost only for those who may see it
      if (q.pack && !q.afterId) return packedAnswer(reply, tx, list(seesCost(p)), [...params, q.from ?? null, q.to ?? null, null], MOVE_PACK)
      const rows = (await tx.query(list(true), [...params, q.from ?? null, q.to ?? null, q.afterId ?? null])).rows
      const receipts = rows.reduce((s, r) => s.plus(r.qtyIn), D(0)), issues = rows.reduce((s, r) => s.plus(r.qtyOut), D(0))
      // cost and value only for those who may see stock value, as on the stock screen (security review B18)
      const cost = seesCost(p)
      const total = q.afterId ? { total: (await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM stock_move m JOIN warehouse w ON w.company_id=m.company_id AND w.id=m.wh WHERE ${where} AND ($7::date IS NULL OR m.move_date >= $7) AND ($8::date IS NULL OR m.move_date <= $8)`,
        [...params, q.from ?? null, q.to ?? null])).rows[0]!.n } : {}
      return { opening: D(opening).toFixed(), receipts: receipts.toFixed(), issues: issues.toFixed(), closing: D(opening).plus(receipts).minus(issues).toFixed(),
        rows: cost ? rows : rows.map(r => ({ ...r, unitCost: null, value: null })), ...total }
    })
    return q.pack && !q.afterId ? fewAtOnce(read) : read()
  })

  /** Goods in transit: dispatched transfer lines not yet fully received. */
  app.get('/in-transit', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ sku: z.string().optional(), branch: z.string().optional() }).parse(req.query)
    return (await cq(db, p.companyId,
      `SELECT t.id, t.doc_no AS "docNo", t.doc_date AS date, t.from_wh AS "fromWh", f.name AS "fromName", t.to_wh AS "toWh", w.name AS "toName",
              l.sku, i.name, l.dispatched_qty AS dispatched, l.received_qty AS received, l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty AS outstanding,
              round((l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty) * l.unit_cost, 2) AS value
         FROM transfer_line l JOIN transfer t ON t.company_id=l.company_id AND t.id=l.transfer_id
         JOIN warehouse f ON f.company_id=t.company_id AND f.id=t.from_wh JOIN warehouse w ON w.company_id=t.company_id AND w.id=t.to_wh
         JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
        WHERE l.company_id=$1 AND t.status IN ('dispatched','partly_received') AND l.dispatched_qty > l.received_qty + l.returned_qty + l.written_off_qty
          AND ($2::text IS NULL OR l.sku=upper($2)) AND ($3::text IS NULL OR f.branch_id=$3 OR w.branch_id=$3)
        ORDER BY t.doc_date, t.doc_no, l.line_no`, [p.companyId, q.sku ?? null, q.branch ?? null])).rows
  })

  // ---- Adjustments and opening stock ---------------------------------------
  /**
   * Post a stock adjustment: positive lines add stock, negative lines remove it.
   * Opening stock (reason opening) needs a unit cost and posts against Opening Balance Equity;
   * other reasons post against Stock Adjustments at the current average cost (or the cost given for stock found).
   */
  app.post('/adjustments', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const b = AdjIn.parse(req.body)
    if (b.reason === 'opening' && b.lines.some(l => l.qty.isNeg() || !l.unitCost)) throw badRequest('Opening stock lines need a positive quantity and a unit cost.')
    if ((b.reason === 'damage' || b.reason === 'write_off') && b.lines.some(l => l.qty.isPos())) throw badRequest('Damage and write-off only remove stock.')
    const skus = new Set<string>()
    for (const l of b.lines) { if (skus.has(l.sku)) throw badRequest(`${l.sku} is listed twice.`); skus.add(l.sku) }
    return withCompany(db, p.companyId, tx => postAdjustment(tx, p, b, req.ip))
  })

  /**
   * A stock count (functionality list, item 3): what was counted on the shelves of one store. The server reads the book
   * quantity at the moment of posting, so a sale or receipt in between is not lost, and the differences are posted as
   * one count adjustment (gains and losses to Stock Adjustments at current cost). Items not counted are left alone.
   */
  app.post('/stock-counts', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const b = z.object({ date: docDate, wh: z.string().min(1), notes: z.string().trim().max(500).default(''),
      counts: z.array(z.object({ sku: z.string().trim().toUpperCase().min(1), qty: countIn,
        // 27 Dec: more counted than the books hold of an item tracked by batch: the batch the extra goods are from
        batch: BatchInZ.omit({ qty: true }).optional(),
        // or the batches, where the extra goods are from several, each with its quantity
        batches: z.array(BatchInZ).max(200).optional() })).min(1, 'Enter at least one counted quantity.').max(5000) }).parse(req.body)
    const seen = new Set<string>()
    for (const c of b.counts) { if (seen.has(c.sku)) throw badRequest(`${c.sku} is counted twice.`); seen.add(c.sku) }
    return withCompany(db, p.companyId, async tx => {
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      const book = new Map((await tx.query<{ sku: string; on_hand: string }>(
        'SELECT sku, on_hand FROM stock_balance WHERE company_id=$1 AND wh=$2 AND sku = ANY($3) FOR UPDATE', [p.companyId, b.wh, [...seen]])).rows.map(r => [r.sku, D(r.on_hand)]))
      const lines = b.counts.map(c => { const qty = c.qty.minus(book.get(c.sku) ?? D(0)); return { sku: c.sku, qty, ...(qty.gt(0) && c.batches?.length ? { batches: c.batches } : c.batch && qty.gt(0) ? { batches: [{ ...c.batch, qty }] } : {}) } }).filter(l => !l.qty.isZero())
      const counted = b.counts.map(c => ({ sku: c.sku, book: (book.get(c.sku) ?? D(0)).toFixed(), counted: c.qty.toFixed() }))
      if (!lines.length) {
        await audit(tx, p, 'count', 'warehouse', b.wh, null, { date: b.date, items: counted.length, differences: 0 }, req.ip)
        return { id: null, docNo: null, differences: 0, counted: counted.length }
      }
      const r = await postAdjustment(tx, p, { date: b.date, wh: b.wh, reason: 'count', purpose: 'count', notes: b.notes || `Stock count: ${counted.length} items counted, ${lines.length} differences`, lines }, req.ip, false)
      return { ...r, differences: lines.length, counted: counted.length }
    })
  })

  /** Stock adjustments with their lines, newest first (the branches the user has). */
  app.get('/adjustments', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ ids: DocIds }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    return withCompany(db, p.companyId, async tx => {
      const h = (await tx.query(`SELECT a.id, a.doc_no AS "docNo", a.doc_date AS date, a.wh, a.reason, a.notes, a.account, a.purpose, a.damage_type AS "damageType", a.posted_by AS "postedBy", a.project_id AS "projectId", j.doc_no AS "projectNo", j.name AS "projectName"
          FROM stock_adjustment a JOIN warehouse w ON w.company_id=a.company_id AND w.id=a.wh LEFT JOIN project j ON j.company_id=a.company_id AND j.id=a.project_id
         WHERE a.company_id=$1 AND ($2::text[] IS NULL OR w.branch_id = ANY($2)) AND ($3::text[] IS NULL OR a.id = ANY($3)) ORDER BY a.doc_date DESC, a.doc_no DESC LIMIT 500`, [p.companyId, branches, q.ids ?? null])).rows
      const ids = h.map(x => x.id)
      const l = ids.length ? (await tx.query(`SELECT adjustment_id AS "adjustmentId", sku, description, qty, unit_cost AS "unitCost" FROM stock_adjustment_line WHERE company_id=$1 AND adjustment_id = ANY($2) ORDER BY line_no`, [p.companyId, ids])).rows : []
      // a stock count's own figures: counted is the balance its posting left, and the system quantity is that less the difference
      const counts = h.filter(x => x.reason === 'count').map(x => x.id)
      const left = new Map(counts.length ? (await tx.query<{ doc: string; sku: string; bal: string }>(
        'SELECT DISTINCT ON (doc_id, sku) doc_id AS doc, sku, balance_qty AS bal FROM stock_move WHERE company_id=$1 AND doc_id = ANY($2) ORDER BY doc_id, sku, id DESC', [p.companyId, counts])).rows.map(r => [`${r.doc}|${r.sku}`, r.bal]) : [])
      for (const y of l) {
        const bal = left.get(`${y.adjustmentId}|${y.sku}`)
        if (bal !== undefined) Object.assign(y, { counted: D(bal).toFixed(4), book: D(bal).minus(y.qty).toFixed(4) })
      }
      const cost = seesCost(p) // security review B19
      return h.map(x => ({ ...x, lines: l.filter(y => y.adjustmentId === x.id).map(({ adjustmentId: _a, ...y }) => cost ? y : { ...y, unitCost: null }) }))
    })
  })

  // ---- Transfers -----------------------------------------------------------
  app.get('/transfers', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ status: z.string().optional(), branch: z.string().optional(), full: z.string().optional(), ids: DocIds }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    const rows = (await cq(db, p.companyId,
      `SELECT t.id, t.doc_no AS "docNo", t.doc_date AS date, t.from_wh AS "fromWh", f.name AS "fromName", t.to_wh AS "toWh", w.name AS "toName", t.status,
              (SELECT sum(qty) FROM transfer_line l WHERE l.company_id=t.company_id AND l.transfer_id=t.id) AS qty
         FROM transfer t JOIN warehouse f ON f.company_id=t.company_id AND f.id=t.from_wh JOIN warehouse w ON w.company_id=t.company_id AND w.id=t.to_wh
        WHERE t.company_id=$1 AND ($2::text IS NULL OR t.status=$2) AND ($3::text IS NULL OR f.branch_id=$3 OR w.branch_id=$3)
          AND ($4::text[] IS NULL OR f.branch_id = ANY($4) OR w.branch_id = ANY($4)) AND ($5::text[] IS NULL OR t.id = ANY($5))
        ORDER BY t.doc_date DESC, t.doc_no DESC LIMIT 500`, [p.companyId, q.status ?? null, q.branch ?? null, branches, q.ids ?? null])).rows
    // ?full=1: every listed document with its lines and next steps in one answer, read in one transaction, so sign-in
    // makes one request instead of one per document (UAT 8 Dec: hundreds of calls at ~2 s each kept "Loading your books")
    if (q.full !== '1') return rows
    return withCompany(db, p.companyId, async tx => {
      const out: object[] = []
      const docs = await readTransferMany(tx, p.companyId, rows.map(r => r.id))
      for (const r of rows) { const o = docs.get(r.id); if (o) out.push({ ...r, ...o, actions: transferActions(p, o) }) }
      return [...await proc.decorate(tx, p, 'transfer', out as { id: string; actions: string[] }[])]
    })
  })

  app.get('/transfers/:id', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    return withCompany(db, p.companyId, async tx => {
      const t = await readTransfer(tx, p.companyId, (req.params as { id: string }).id)
      if (!t || !(canBranch(p, t.fromBranch) || canBranch(p, t.toBranch))) throw notFound('Transfer')
      return proc.decorateOne(tx, p, 'transfer', { ...t, actions: transferActions(p, t) })
    })
  })



  /** Save a draft transfer. Stock does not move until it is dispatched. */
  app.post('/transfers', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    // dispatch: create and dispatch in one step (UAT retest 1). Both happen in one transaction, so a dispatch that is refused
    // (not enough stock) leaves nothing behind: no draft and no transfer number used up.
    // draft (22 Dec, PROfixs save concept): the screen's one Save keeps a draft and Submit dispatches it; where Process Setup
    // switches the draft off for transfers, it is submitted as soon as it is saved
    const { dispatch, draft, ...b } = TransferIn.extend({ dispatch: z.boolean().optional(), draft: z.boolean().optional() }).parse(req.body)
    if (dispatch) requirePerm(p, 'inventory', 'post')
    if (draft) {
      const saved = await withCompany(db, p.companyId, tx => createTransferDraft(tx, p, b, req.ip))
      return afterDraftSave(app, req, { flow: 'transfer', step: 'transfer', branchId: saved.fromBranch, saved, submit: `/api/transfers/${saved.id}/dispatch`, read: `/api/transfers/${saved.id}`, gate: 'transfer' })
    }
    return withCompany(db, p.companyId, async tx => {
      const t = await createTransferDraft(tx, p, b, req.ip)
      if (!dispatch) return t
      requireBranch(p, t.fromBranch)
      // Process Setup: a transfer that needs approval stays a draft, so it can be sent for approval and dispatched once approved
      if ((await proc.gateState(tx, p, 'transfer', t.id)).needs) return t
      return dispatchTransfer(tx, p, t.id, undefined, req.ip)
    })
  })

  /** Edit a draft (lines, warehouses, date, notes). version must match. */
  app.put('/transfers/:id', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const id = (req.params as { id: string }).id
    const b = TransferIn.extend({ version: z.number().int().positive(), neededBy: dateStr.nullish(), reason: z.string().trim().min(3, 'Say why the stock is needed.').max(300).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await readTransfer(tx, p.companyId, id)
      if (!before || !(canBranch(p, before.fromBranch) || canBranch(p, before.toBranch))) throw notFound('Transfer')
      if (before.kind === 'request' && before.fromBranch !== before.toBranch) requireBranch(p, before.toBranch)
      if (before.status !== 'draft') throw conflict(`This transfer is already ${before.status.replace('_', ' ')} and can no longer be edited.`)
      const { from, to } = await checkTransferInput(tx, p, b)
      if (b.reason !== undefined) requireBranch(p, to.branchId)
      if (b.neededBy && b.neededBy < b.date) throw badRequest('The needed-by date cannot be before the request date.')
      await proc.requireFields(tx, p, 'transfer', 'transfer', before.fromBranch, { notes: b.notes }, await proc.docDef(tx, p.companyId, 'transfer', id))
      // a changed transfer is a different transfer: an approval asked for or given on the old one no longer counts
      await proc.cancelPending(tx, p, 'transfer', id, 'the transfer was changed', req.ip)
      const r = await tx.query(`UPDATE transfer SET doc_date=$3, from_wh=$4, to_wh=$5, notes=$6, version=version+1 WHERE company_id=$1 AND id=$2 AND status='draft' AND version=$7`,
        [p.companyId, id, b.date, b.fromWh, b.toWh, b.notes, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this transfer after you opened it. Reload and try again.')
      // a request: when and why it is needed (22 Dec). It stays a request only while it asks another branch.
      if (b.reason !== undefined) await tx.query('UPDATE transfer SET needed_by=$3, reason=$4, kind=$5 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.neededBy ?? null, b.reason, to.branchId === from.branchId ? 'transfer' : 'request'])
      // Draft lines are replaced; a draft has never moved stock, so this is safe.
      await tx.query(`DELETE FROM transfer_line WHERE company_id=$1 AND transfer_id=$2`, [p.companyId, id])
      let n = 0
      for (const l of b.lines) await tx.query('INSERT INTO transfer_line (company_id, transfer_id, line_no, sku, qty, description) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, ++n, l.sku, l.qty.toFixed(4), l.description])
      await audit(tx, p, 'update', 'transfer', id, before, b, req.ip)
      const t = (await readTransfer(tx, p.companyId, id))!
      return proc.decorateOne(tx, p, 'transfer', { ...t, actions: transferActions(p, t) })
    })
  })

  app.post('/transfers/:id/cancel', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const t = await readTransfer(tx, p.companyId, id)
      if (!t || !(canBranch(p, t.fromBranch) || canBranch(p, t.toBranch))) throw notFound('Transfer')
      if (t.status === 'requested' || (t.kind === 'request' && t.fromBranch !== t.toBranch)) requireBranch(p, t.toBranch)
      const r = await tx.query(`UPDATE transfer SET status='cancelled', version=version+1 WHERE company_id=$1 AND id=$2 AND status IN ('draft','requested')`, [p.companyId, id])
      if (!r.rowCount) throw conflict('Only a draft transfer or a request not yet approved can be cancelled. A dispatched transfer must be received.')
      await proc.cancelPending(tx, p, 'transfer', id, 'the transfer was cancelled', req.ip)
      await audit(tx, p, 'cancel', 'transfer', id, { status: t.status }, { status: 'cancelled' }, req.ip)
      return { ok: true }
    })
  })

  /**
   * Dispatch: stock leaves the source warehouse at the current average cost and becomes goods in transit.
   * Dr Goods in transit, Cr Inventory. Only from a draft, and only once.
   */
  app.post('/transfers/:id/dispatch', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const id = (req.params as { id: string }).id
    // Optional: which batches to send on a line; by default the earliest expiry goes first.
    const b = z.object({ lines: z.array(z.object({ lineNo: z.number().int().positive(), batches: z.array(BatchOutZ).min(1).max(200) })).optional(),
      vehicle: z.string().trim().max(60).optional(), driver: z.string().trim().max(80).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, tx => dispatchTransfer(tx, p, id, b.lines, req.ip, { vehicle: b.vehicle, driver: b.driver }))
  })

  /**
   * Receive all or part of what is in transit. Each line can take at most its outstanding quantity.
   * Stock enters the destination at the dispatch cost; Dr Inventory, Cr Goods in transit.
   * Without lines, everything outstanding is received.
   */
  app.post('/transfers/:id/receive', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ date: docDate, lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: countIn,
      // BR-109: what arrived short or damaged on this line, and why. It stays in transit until returned or written off.
      short: countIn.optional(), shortReason: z.string().trim().max(200).optional() })).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const t0 = await readTransfer(tx, p.companyId, id)
      if (!t0 || !(canBranch(p, t0.fromBranch) || canBranch(p, t0.toBranch))) throw notFound('Transfer')
      requireBranch(p, t0.toBranch)
      // Lock the transfer row so two receipts of the same transfer run one after the other.
      const lock = await tx.query(`SELECT status FROM transfer WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])
      const status = lock.rows[0].status as string
      if (status !== 'dispatched' && status !== 'partly_received')
        throw conflict(status === 'received' ? 'This transfer has already been fully received.' : `${anItsStatus(status, 'transfer')} cannot be received.`)
      const t = (await readTransfer(tx, p.companyId, id))!
      const shorts = (b.lines ?? []).filter(w => w.short && w.short.gt(0))
      for (const w of shorts) {
        const l = t.lines.find(x => x.lineNo === w.lineNo)
        if (!l) throw badRequest(`Line ${w.lineNo} is not on this transfer.`)
        if (!w.shortReason || w.shortReason.length < 3) throw badRequest(`${l.sku}: say why ${w.short!.toFixed()} is short or damaged.`)
        if (w.qty.plus(w.short!).gt(l.inTransit)) throw conflict(`${l.sku}: only ${D(l.inTransit).toFixed()} is still in transit; received ${w.qty.toFixed()} and short ${w.short!.toFixed()} add up to more.`)
      }
      const want: { lineNo: number; qty: Decimal }[] = (b.lines ? b.lines.filter(w => w.qty.gt(0)) : t.lines.filter(l => D(l.inTransit).gt(0)).map(l => ({ lineNo: l.lineNo, qty: D(l.inTransit) })))
      if (!want.length && !shorts.length) throw conflict('Nothing is left to receive on this transfer.')
      const seen = new Set<number>()
      const doc = { companyId: p.companyId, userId: p.userId, date: b.date < t.date ? t.date : b.date, docType: 'TRF', docId: id, docNo: t.docNo }
      let total = D(0)
      const moved: { sku: string; value: Decimal }[] = []
      const rows = want.map(w => {
        if (seen.has(w.lineNo)) throw badRequest(`Line ${w.lineNo} is listed twice.`)
        seen.add(w.lineNo)
        const l = t.lines.find(x => x.lineNo === w.lineNo)
        if (!l) throw badRequest(`Line ${w.lineNo} is not on this transfer.`)
        if (w.qty.gt(l.inTransit)) throw conflict(`${l.sku}: only ${D(l.inTransit).toFixed()} is still in transit; you entered ${w.qty.toFixed()}.`)
        return { ...l, take: w.qty }
      }).sort(bySku)
      for (const l of rows) {
        const it = await stockItem(tx, p.companyId, l.sku)
        checkQty(l.take, it.decimals, l.sku)
        // Batches in transit on this line, earliest expiry first, take what is received.
        const tb = (await tx.query<{ batch_no: string; left: string }>(
          `SELECT t.batch_no, t.dispatched - t.received AS left FROM transfer_batch t JOIN item_batch b ON b.company_id=t.company_id AND b.sku=$4 AND b.batch_no=t.batch_no
            WHERE t.company_id=$1 AND t.transfer_id=$2 AND t.line_no=$3 AND t.dispatched > t.received ORDER BY b.expiry_date NULLS LAST, t.batch_no FOR UPDATE OF t`,
          [p.companyId, id, l.lineNo, l.sku])).rows
        const batches: { batchNo: string; qty: Decimal }[] = []
        let need = l.take
        for (const x of tb) {
          if (need.lte(0)) break
          const q = Decimal.min(need, D(x.left))
          batches.push({ batchNo: x.batch_no, qty: q }); need = need.minus(q)
          await tx.query('UPDATE transfer_batch SET received = received + $5 WHERE company_id=$1 AND transfer_id=$2 AND line_no=$3 AND batch_no=$4', [p.companyId, id, l.lineNo, x.batch_no, q.toFixed(4)])
        }
        // The receipt that closes a line takes what is left of its dispatch value, so partial receipts rounded to the fils
        // (3 units sent at 10.00: 3.33 + 3.33 + 3.33) add up to exactly what left the sender (10.00), and transit clears to zero.
        const closes = l.take.eq(l.inTransit)
        const value = closes ? D(l.sentValue).minus(l.receivedValue).minus(l.returnedValue).minus(l.writtenOffValue) : undefined
        const r = await stockIn(tx, doc, { sku: l.sku, wh: t.toWh, qty: l.take, unitCost: D(l.unitCost), kind: 'transfer_in', newStock: false, batches: batches.length ? batches : undefined, value })
        await tx.query('UPDATE transfer_line SET received_qty = received_qty + $4 WHERE company_id=$1 AND transfer_id=$2 AND line_no=$3', [p.companyId, id, l.lineNo, l.take.toFixed(4)])
        total = total.plus(r.value)
        moved.push({ sku: l.sku, value: r.value })
      }
      for (const w of shorts)
        await tx.query(`UPDATE transfer_line SET short_qty = short_qty + $4, short_reason = CASE WHEN short_reason IS NULL OR short_reason = '' THEN $5 ELSE short_reason || '; ' || $5 END
                         WHERE company_id=$1 AND transfer_id=$2 AND line_no=$3`, [p.companyId, id, w.lineNo, w.short!.toFixed(4), w.shortReason])
      const left = await tx.query(`SELECT COALESCE(sum(dispatched_qty - received_qty - returned_qty - written_off_qty), 0) AS left FROM transfer_line WHERE company_id=$1 AND transfer_id=$2`, [p.companyId, id])
      const newStatus = D(left.rows[0].left).isZero() ? 'received' : 'partly_received'
      await tx.query(`UPDATE transfer SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, newStatus])
      // Transit was put on the sending branch at dispatch, so it is cleared there. Within one branch that is one journal.
      // Between two branches each branch gets its own journal, each balanced in that branch, so no journal carries an
      // Inter-branch debit and credit that cancel out (UAT 11 Dec): the receiver posts Dr Inventory, Cr Inter-branch; the
      // sender posts Dr Inter-branch, Cr Goods in transit. Across the company Inter-branch nets to zero, as before.
      const led = await itemPosting(tx, p.companyId, moved.map(x => x.sku))
      const j = total.isZero() ? null : await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: doc.date, branchId: t.toBranch, sourceType: 'transfer_receipt', sourceId: id,
        narration: `Transfer ${t.docNo} received at ${t.toName}`,
        lines: t.fromBranch === t.toBranch ? [...led.split('inventory', 'debit', moved), ...led.split('transit', 'credit', moved)]
          : [...led.split('inventory', 'debit', moved), { purpose: 'inter_branch', credit: total }] })
      if (t.fromBranch !== t.toBranch && !total.isZero())
        await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: doc.date, branchId: t.fromBranch, sourceType: 'transfer_receipt', sourceId: id,
          narration: `Transfer ${t.docNo} received at ${t.toName}: goods in transit cleared at ${t.fromName}`,
          lines: [{ purpose: 'inter_branch', debit: total }, ...led.split('transit', 'credit', moved)] })
      await audit(tx, p, 'receive', 'transfer', id, { status }, { status: newStatus, lines: rows.map(l => ({ sku: l.sku, qty: l.take.toFixed() })),
        ...(shorts.length ? { short: shorts.map(w => ({ lineNo: w.lineNo, qty: w.short!.toFixed(), reason: w.shortReason })) } : {}) }, req.ip)
      await proc.event(tx, p, 'transfer', 'transfer.received', { docType: 'transfer', docId: id, docNo: t.docNo, branchId: t.fromBranch, title: `Transfer ${t.docNo} received`, body: `${p.name} received ${t.docNo} at ${t.toName}.` })
      const after = (await readTransfer(tx, p.companyId, id))!
      return { ...after, actions: transferActions(p, after), journal: j?.docNo ?? null }
    })
  })

  // ---- BR-109: transfer request, approval, refusal, return and write-off ----------------------------------
  /**
   * The receiving branch asks another branch for stock: from a warehouse, to its own warehouse, items, quantities, when
   * they are needed and why. Nothing moves and nothing posts. Between two warehouses of one branch there is nobody else to
   * ask, so it is saved as an ordinary draft transfer (and Process Setup decides whether it needs approval).
   */
  app.post('/transfers/request', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const b = TransferIn.extend({ neededBy: dateStr.optional(), reason: z.string().trim().min(3, 'Say why the stock is needed.').max(300), draft: z.boolean().optional() }).parse(req.body)
    const saved = await withCompany(db, p.companyId, async tx => {
      const { from, to } = await checkTransferInput(tx, p, b)
      requireBranch(p, to.branchId)
      if (b.neededBy && b.neededBy < b.date) throw badRequest('The needed-by date cannot be before the request date.')
      const t0 = await createTransferDraft(tx, p, { ...b, notes: b.notes }, req.ip)
      // PROfixs: Save makes a draft; Send request (Submit) puts it before the sending branch
      await tx.query(`UPDATE transfer SET kind=$3, needed_by=$4, reason=$5 WHERE company_id=$1 AND id=$2`,
        [p.companyId, t0.id, from.branchId === to.branchId ? 'transfer' : 'request', b.neededBy ?? null, b.reason])
      await tx.query(`UPDATE transfer_line SET requested_qty=qty WHERE company_id=$1 AND transfer_id=$2`, [p.companyId, t0.id])
      const t = (await readTransfer(tx, p.companyId, t0.id))!
      await audit(tx, p, 'request', 'transfer', t.id, null, { status: t.status, neededBy: b.neededBy ?? null, reason: b.reason }, req.ip)
      return proc.decorateOne(tx, p, 'transfer', { ...t, actions: transferActions(p, t) })
    })
    if (!b.draft) return saved
    // Process Setup, draft switched off: a request goes to the sending branch at once; within one branch it is dispatched
    const asks = saved.kind === 'request'
    return afterDraftSave(app, req, { flow: 'transfer', step: 'transfer', branchId: saved.fromBranch, saved, submit: `/api/transfers/${saved.id}/${asks ? 'submit-request' : 'dispatch'}`, read: `/api/transfers/${saved.id}`, ...(asks ? {} : { gate: 'transfer' as const }) })
  })

  /** BR-109: every warehouse a request can ask from, at every branch (a branch's own users see only their branches elsewhere). */
  app.get('/transfers/sources', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    return (await cq(db, p.companyId,
      `SELECT w.id, w.code, w.name, w.branch_id AS "branchId", b.name AS "branchName" FROM warehouse w JOIN branch b ON b.company_id=w.company_id AND b.id=w.branch_id
        WHERE w.company_id=$1 AND w.active AND b.active ORDER BY b.name, w.name`, [p.companyId])).rows
  })

  /** Send a saved request to the sending branch (Submit). From here only the sending branch can approve or reject it. */
  app.post('/transfers/:id/submit-request', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const t0 = await readTransfer(tx, p.companyId, id)
      if (!t0 || !(canBranch(p, t0.fromBranch) || canBranch(p, t0.toBranch))) throw notFound('Transfer')
      requireBranch(p, t0.toBranch)
      if (t0.kind !== 'request') throw conflict('This is not a transfer request.')
      // the lines as saved (or edited) are what is asked for
      await tx.query(`UPDATE transfer_line SET requested_qty=qty WHERE company_id=$1 AND transfer_id=$2`, [p.companyId, id])
      const r = await tx.query(`UPDATE transfer SET status='requested', version=version+1 WHERE company_id=$1 AND id=$2 AND status='draft'`, [p.companyId, id])
      if (!r.rowCount) throw conflict(`This request is already ${t0.status.replace('_', ' ')}.`)
      const t = (await readTransfer(tx, p.companyId, id))!
      await audit(tx, p, 'submit', 'transfer', id, { status: 'draft' }, { status: 'requested' }, req.ip)
      await tellApprovers(tx, p, t)
      return proc.decorateOne(tx, p, 'transfer', { ...t, actions: transferActions(p, t) })
    })
  })

  /**
   * The sending branch approves a request: everything as asked, or less on some lines with a reason for each cut.
   * Approving none of every line is a rejection, so it is refused here. Nothing moves until it is dispatched.
   */
  app.post('/transfers/:id/approve', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: countIn, reason: z.string().trim().max(200).optional() })).max(500).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const t = await readTransfer(tx, p.companyId, id)
      if (!t || !(canBranch(p, t.fromBranch) || canBranch(p, t.toBranch))) throw notFound('Transfer')
      requireBranch(p, t.fromBranch)
      const lock = await tx.query(`SELECT status FROM transfer WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])
      if (lock.rows[0].status !== 'requested') throw conflict(`This request is already ${String(lock.rows[0].status).replace('_', ' ')}.`)
      let cut = false, any = false
      const seen = new Set<number>()
      for (const w of b.lines ?? []) {
        if (seen.has(w.lineNo)) throw badRequest(`Line ${w.lineNo} is listed twice.`)
        seen.add(w.lineNo)
        if (!t.lines.some(l => l.lineNo === w.lineNo)) throw badRequest(`Line ${w.lineNo} is not on this request.`)
      }
      for (const l of t.lines) {
        const asked = D(l.requested ?? l.qty)
        const w = b.lines?.find(x => x.lineNo === l.lineNo)
        const qty = w ? w.qty : asked
        if (qty.gt(asked)) throw badRequest(`${l.sku}: you can approve at most the ${asked.toFixed()} asked for.`)
        const it = await stockItem(tx, p.companyId, l.sku)
        if (qty.gt(0)) checkQty(qty, it.decimals, l.sku)
        const less = qty.lt(asked)
        if (less && (!w?.reason || w.reason.length < 3)) throw badRequest(`${l.sku}: say why you approve ${qty.toFixed()} of the ${asked.toFixed()} asked for.`)
        cut ||= less; any ||= qty.gt(0)
        await tx.query(`UPDATE transfer_line SET qty=$4, approve_reason=$5 WHERE company_id=$1 AND transfer_id=$2 AND line_no=$3`, [p.companyId, id, l.lineNo, qty.toFixed(4), less ? w!.reason : null])
      }
      if (!any) throw badRequest('Nothing is approved. To turn the request down, reject it with a reason.')
      const status = cut ? 'part_approved' : 'approved'
      await tx.query(`UPDATE transfer SET status=$3, decided_by=$4, decided_at=now(), version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, status, p.userId])
      await audit(tx, p, 'approve', 'transfer', id, { status: 'requested' }, { status, lines: (b.lines ?? []).map(w => ({ lineNo: w.lineNo, qty: w.qty.toFixed(), reason: w.reason ?? null })) }, req.ip)
      await tellRequester(tx, p.companyId, t, 'transfer.approved', cut ? `Transfer request ${t.docNo} part approved` : `Transfer request ${t.docNo} approved`,
        `${p.name} at ${t.fromName} ${cut ? 'approved part of' : 'approved'} your request ${t.docNo}. It will be dispatched from there.`)
      const after = (await readTransfer(tx, p.companyId, id))!
      return proc.decorateOne(tx, p, 'transfer', { ...after, actions: transferActions(p, after) })
    })
  })

  /** The sending branch turns a request down, with a reason the requester sees. */
  app.post('/transfers/:id/reject', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ reason: z.string().trim().min(3, 'Say why the request is rejected.').max(300) }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const t = await readTransfer(tx, p.companyId, id)
      if (!t || !(canBranch(p, t.fromBranch) || canBranch(p, t.toBranch))) throw notFound('Transfer')
      requireBranch(p, t.fromBranch)
      const r = await tx.query(`UPDATE transfer SET status='rejected', reject_reason=$3, decided_by=$4, decided_at=now(), version=version+1 WHERE company_id=$1 AND id=$2 AND status='requested'`, [p.companyId, id, b.reason, p.userId])
      if (!r.rowCount) throw conflict(`This request is already ${t.status.replace('_', ' ')}.`)
      await audit(tx, p, 'reject', 'transfer', id, { status: 'requested' }, { status: 'rejected', reason: b.reason }, req.ip)
      await tellRequester(tx, p.companyId, t, 'transfer.rejected', `Transfer request ${t.docNo} rejected`, `${p.name} at ${t.fromName} rejected your request ${t.docNo}: ${b.reason}`)
      const after = (await readTransfer(tx, p.companyId, id))!
      return { ...after, actions: transferActions(p, after) }
    })
  })

  /**
   * Return to the sender or write off what arrived short or damaged. Both take the quantity off goods in transit on the
   * sending branch (where the dispatch put it): a return brings the stock back into the sending warehouse at the dispatch
   * cost (Dr Inventory, Cr Goods in transit); a write-off is a loss (Dr Stock adjustments, Cr Goods in transit) and only
   * Owner or Finance may do it. A transfer the receiving branch refuses (Q5) returns everything still in transit.
   */
  async function settle(tx: Tx, p: Principal, id: string, action: 'return' | 'write_off' | 'refuse', want: { lineNo: number; qty?: Decimal }[] | undefined, reason: string, ip: string | undefined) {
    const t0 = await readTransfer(tx, p.companyId, id)
    if (!t0 || !(canBranch(p, t0.fromBranch) || canBranch(p, t0.toBranch))) throw notFound('Transfer')
    await tx.query(`SELECT 1 FROM transfer WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])
    const t = (await readTransfer(tx, p.companyId, id))!
    const acts = transferActions(p, t)
    if (!acts.includes(action)) {
      if (action === 'write_off' && !can(p, 'finance', 'post')) throw forbidden('Only Owner or Finance can write off goods in transit.')
      if (action === 'refuse') throw conflict('Only a transfer sent to your branch that is still fully in transit can be refused.')
      throw conflict('Nothing short or damaged is waiting on this transfer.')
    }
    const lines = t.lines.map(l => {
      const max = action === 'refuse' ? D(l.inTransit) : shortOpen(l)
      const w = want ? want.find(x => x.lineNo === l.lineNo) : { lineNo: l.lineNo, qty: max }
      const qty = w ? (w.qty ?? max) : D(0)
      if (qty.gt(max)) throw conflict(`${l.sku}: only ${max.toFixed()} can be ${action === 'write_off' ? 'written off' : 'returned'}; you entered ${qty.toFixed()}.`)
      return { ...l, take: qty }
    }).filter(l => l.take.gt(0)).sort(bySku)
    if (!lines.length) throw conflict('Nothing to settle on this transfer.')
    if (want) for (const w of want) if (!t.lines.some(l => l.lineNo === w.lineNo)) throw badRequest(`Line ${w.lineNo} is not on this transfer.`)
    const date = today() < t.date ? t.date : today()
    const doc = { companyId: p.companyId, userId: p.userId, date, docType: 'TRF', docId: id, docNo: t.docNo }
    let total = D(0)
    const moved: { sku: string; value: Decimal }[] = []
    for (const l of lines) {
      const settled = D(l.received).plus(l.returned).plus(l.writtenOff).plus(l.take)
      const closes = settled.eq(l.dispatched)
      const left = D(l.sentValue).minus(l.receivedValue).minus(l.returnedValue).minus(l.writtenOffValue)
      const value = closes ? left : r2(l.take.times(l.unitCost))
      if (action === 'write_off') {
        await tx.query(`UPDATE transfer_line SET written_off_qty = written_off_qty + $4, written_off_value = written_off_value + $5 WHERE company_id=$1 AND transfer_id=$2 AND line_no=$3`,
          [p.companyId, id, l.lineNo, l.take.toFixed(4), value.toFixed(2)])
        await writeOffInTransit(tx, doc, { sku: l.sku, qty: l.take, value })
        total = total.plus(value)
        moved.push({ sku: l.sku, value })
      } else {
        // the same batches that left come back, earliest expiry first
        const tb = (await tx.query<{ batch_no: string; left: string }>(
          `SELECT t.batch_no, t.dispatched - t.received AS left FROM transfer_batch t JOIN item_batch b ON b.company_id=t.company_id AND b.sku=$4 AND b.batch_no=t.batch_no
            WHERE t.company_id=$1 AND t.transfer_id=$2 AND t.line_no=$3 AND t.dispatched > t.received ORDER BY b.expiry_date NULLS LAST, t.batch_no FOR UPDATE OF t`,
          [p.companyId, id, l.lineNo, l.sku])).rows
        const batches: { batchNo: string; qty: Decimal }[] = []
        let need = l.take
        for (const x of tb) {
          if (need.lte(0)) break
          const q = Decimal.min(need, D(x.left))
          batches.push({ batchNo: x.batch_no, qty: q }); need = need.minus(q)
          await tx.query('UPDATE transfer_batch SET received = received + $5 WHERE company_id=$1 AND transfer_id=$2 AND line_no=$3 AND batch_no=$4', [p.companyId, id, l.lineNo, x.batch_no, q.toFixed(4)])
        }
        const r = await stockIn(tx, doc, { sku: l.sku, wh: t.fromWh, qty: l.take, unitCost: D(l.unitCost), kind: 'transfer_in', newStock: false, batches: batches.length ? batches : undefined, value })
        await tx.query(`UPDATE transfer_line SET returned_qty = returned_qty + $4 WHERE company_id=$1 AND transfer_id=$2 AND line_no=$3`, [p.companyId, id, l.lineNo, l.take.toFixed(4)])
        total = total.plus(r.value)
        moved.push({ sku: l.sku, value: r.value })
      }
    }
    const rest = await tx.query(`SELECT COALESCE(sum(dispatched_qty - received_qty - returned_qty - written_off_qty), 0) AS left, COALESCE(sum(received_qty), 0) AS got FROM transfer_line WHERE company_id=$1 AND transfer_id=$2`, [p.companyId, id])
    const nothingLeft = D(rest.rows[0].left).isZero()
    const status = action === 'refuse' ? 'rejected' : nothingLeft ? 'received' : t.status
    await tx.query(`UPDATE transfer SET status=$3, version=version+1${action === 'refuse' ? ', reject_reason=$4, decided_by=$5, decided_at=now()' : ''} WHERE company_id=$1 AND id=$2`,
      action === 'refuse' ? [p.companyId, id, status, reason, p.userId] : [p.companyId, id, status])
    const narr = action === 'write_off' ? `Transfer ${t.docNo}: short or damaged goods in transit written off (${reason})`
      : action === 'refuse' ? `Transfer ${t.docNo} refused at ${t.toName}: goods returned to ${t.fromName}` : `Transfer ${t.docNo}: short or damaged goods returned to ${t.fromName}`
    const led = await itemPosting(tx, p.companyId, moved.map(x => x.sku))
    const j = total.isZero() ? null : await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: t.fromBranch, sourceType: action === 'write_off' ? 'transfer_write_off' : 'transfer_return', sourceId: id,
      narration: narr, lines: [...led.split(action === 'write_off' ? 'stock_adjust' : 'inventory', 'debit', moved), ...led.split('transit', 'credit', moved)] })
    await audit(tx, p, action, 'transfer', id, { status: t.status }, { status, reason, value: total.toFixed(2), lines: lines.map(l => ({ sku: l.sku, qty: l.take.toFixed() })) }, ip)
    if (action === 'refuse') await tellRequester(tx, p.companyId, t, 'transfer.rejected', `Transfer ${t.docNo} refused`, `${p.name} at ${t.toName} refused ${t.docNo}: ${reason}. The goods are back in ${t.fromName}.`)
    const after = (await readTransfer(tx, p.companyId, id))!
    return { ...after, actions: transferActions(p, after), journal: j?.docNo ?? null }
  }
  const SettleIn = z.object({ reason: z.string().trim().min(3, 'Give a reason.').max(300), lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: qtyIn() })).max(500).optional() })
  app.post('/transfers/:id/return', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const b = SettleIn.parse(req.body ?? {})
    return withCompany(db, p.companyId, tx => settle(tx, p, (req.params as { id: string }).id, 'return', b.lines, b.reason, req.ip))
  })
  app.post('/transfers/:id/write-off', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'post')) throw forbidden('Only Owner or Finance can write off goods in transit.')
    const b = SettleIn.parse(req.body ?? {})
    return withCompany(db, p.companyId, tx => settle(tx, p, (req.params as { id: string }).id, 'write_off', b.lines, b.reason, req.ip))
  })
  app.post('/transfers/:id/refuse', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const b = z.object({ reason: z.string().trim().min(3, 'Say why the transfer is refused.').max(300) }).parse(req.body ?? {})
    return withCompany(db, p.companyId, tx => settle(tx, p, (req.params as { id: string }).id, 'refuse', undefined, b.reason, req.ip))
  })

  // ---- Batches and expiry ----------------------------------------------------
  /**
   * Stock by batch, earliest expiry first (the order to pick in), with days left and whether it has expired.
   * Sales can read it too, to see which batch will go out.
   * 27 Dec (client): with each batch, how much came in to the store, how much was sold and how much went out another way, so
   * what is left can be followed batch by batch. all=1: also the batches that are finished.
   */
  app.get('/stock/batches', async req => {
    const p = me(req)
    if (!can(p, 'inventory', 'view') && !can(p, 'sales', 'view')) throw forbidden()
    const q = z.object({ sku: z.string().trim().toUpperCase().optional(), wh: z.string().optional(), expiringWithin: z.coerce.number().int().min(0).max(3650).optional(), all: z.literal('1').optional() }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    return (await cq(db, p.companyId,
      `SELECT s.sku, i.name, s.wh, w.name AS "whName", w.branch_id AS "branchId", s.batch_no AS "batchNo", b.mfg_date AS "mfgDate", b.expiry_date AS "expiryDate",
              s.on_hand AS "onHand", b.expiry_date - $5::date AS "daysToExpiry", COALESCE(b.expiry_date <= $5::date, false) AS expired,
              COALESCE(m.came_in, 0) + GREATEST(-COALESCE(m.sold, 0), 0) AS "cameIn", GREATEST(COALESCE(m.sold, 0), 0) AS sold, COALESCE(m.came_in, 0) - COALESCE(m.sold, 0) - s.on_hand AS "otherOut",
              to_char(m.first_in, 'YYYY-MM-DD') AS "firstIn", m.first_doc AS "firstDoc"
         FROM stock_batch s JOIN item_batch b ON b.company_id=s.company_id AND b.sku=s.sku AND b.batch_no=s.batch_no
         JOIN item i ON i.company_id=s.company_id AND i.sku=s.sku JOIN warehouse w ON w.company_id=s.company_id AND w.id=s.wh
         -- sold: sent on delivery notes, less what customers brought back; more brought back than was sold from here came in with the return
         LEFT JOIN (SELECT sku, wh, batch_no, sum(qty_in) FILTER (WHERE kind <> 'return_in') AS came_in,
                           COALESCE(sum(qty_out) FILTER (WHERE doc_type = 'DN'), 0) - COALESCE(sum(qty_in) FILTER (WHERE kind = 'return_in'), 0) AS sold,
                           min(move_date) FILTER (WHERE qty_in > 0) AS first_in, (array_agg(doc_no ORDER BY move_date, id) FILTER (WHERE qty_in > 0))[1] AS first_doc
                      FROM stock_move WHERE company_id=$1 AND batch_no IS NOT NULL AND ($2::text IS NULL OR sku=$2) AND ($3::text IS NULL OR wh=$3) GROUP BY sku, wh, batch_no) m
           ON m.sku=s.sku AND m.wh=s.wh AND m.batch_no=s.batch_no
        WHERE s.company_id=$1 AND (s.on_hand > 0 OR $7::boolean) AND ($2::text IS NULL OR s.sku=$2) AND ($3::text IS NULL OR s.wh=$3)
          AND ($4::int IS NULL OR b.expiry_date <= $5::date + $4) AND ($6::text[] IS NULL OR w.branch_id = ANY($6))
        ORDER BY s.sku, s.wh, b.expiry_date NULLS LAST, s.batch_no`, [p.companyId, q.sku ?? null, q.wh ?? null, q.expiringWithin ?? null, today(), branches, q.all === '1'])).rows
  })

  /** Company switches: batch and expiry tracking on or off, and how many days ahead to warn about expiry. */
  app.get('/settings/batches', async req => {
    const p = me(req)
    return (await cq(db, p.companyId, 'SELECT batch_tracking AS "batchTracking", expiry_alert_days AS "expiryAlertDays" FROM company WHERE id=$1', [p.companyId])).rows[0]
  })
  app.put('/settings/batches', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can change this setting.')
    const b = z.object({ batchTracking: z.boolean(), expiryAlertDays: z.number().int().min(0).max(365).default(30) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('SELECT batch_tracking, expiry_alert_days FROM company WHERE id=$1', [p.companyId])).rows[0]
      if (!b.batchTracking && (await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND batch_tracked LIMIT 1', [p.companyId])).rowCount)
        throw conflict('Some items are tracked by batch. Turn it off on those items first.')
      await tx.query('UPDATE company SET batch_tracking=$2, expiry_alert_days=$3 WHERE id=$1', [p.companyId, b.batchTracking, b.expiryAlertDays])
      await audit(tx, p, 'update', 'company_setting', 'batches', before, b, req.ip)
      return b
    })
  })

  // ---- Ledger --------------------------------------------------------------
  app.get('/journals', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ sourceId: z.string().optional(), sourceType: z.string().optional(), account: z.string().optional(), ref: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query)
    // ref: one journal, by its number, its own id, or (entered by hand) the id its page uses
    return (await cq(db, p.companyId,
      `SELECT j.doc_no AS "docNo", j.journal_date AS date, j.source_type AS "sourceType", j.source_id AS "sourceId", j.narration,
              l.account, a.name AS "accountName", l.debit, l.credit, l.branch_id AS "branchId", l.cost_centre AS "costCentre",
              -- entered in a foreign currency: the currency, the rate and the line's amount in it (worked out from the rate where it was not kept)
              j.currency, j.fx_rate AS "fxRate", CASE WHEN j.currency IS NOT NULL THEN COALESCE(l.fx_amount, round((l.debit + l.credit) / NULLIF(j.fx_rate, 0), 2)) END AS "fxAmount",
              -- as it was typed (28 Dec, Copy): who a line is for, its own narration and its tax code; autoVat: the VAT added for a line, after the typed ones
              l.party_id AS "partyId", l.narration AS "lineNarration", x."taxCode", COALESCE(j.source_type='manual' AND a.purpose='vat_in' AND l.narration LIKE 'VAT % on %' AND x."taxCode" IS NULL
                AND EXISTS (SELECT 1 FROM journal_tax_line v WHERE v.company_id=j.company_id AND v.journal_id=j.id), false) AS "autoVat"
         FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
         LEFT JOIN LATERAL (SELECT v.tax_code AS "taxCode" FROM journal_tax_line v WHERE j.source_type='manual' AND v.company_id=j.company_id AND v.journal_id=j.id AND v.account=l.account
           AND v.line_no=(SELECT count(*) FROM journal_line b WHERE b.company_id=l.company_id AND b.journal_id=l.journal_id AND b.id<=l.id)) x ON true
        WHERE j.company_id=$1 AND ($2::text IS NULL OR j.source_id=$2) AND ($3::text IS NULL OR l.account=$3) AND ($5::text IS NULL OR j.source_type=$5)
          AND ($6::text IS NULL OR j.doc_no=$6 OR j.id::text=$6 OR (j.source_type='manual' AND j.source_id=$6))
        ORDER BY j.posted_at DESC, j.doc_no, l.id LIMIT $4`, [p.companyId, q.sourceId ?? null, q.account ?? null, q.limit, q.sourceType ?? null, q.ref ?? null])).rows
  })

  /**
   * A manual journal (accruals, corrections, costs without a document). Debits must equal credits.
   * Stock accounts are kept by their own documents, so they cannot be used here. Receivable and payable accounts can
   * (client notes 17 Dec), each line naming its customer or supplier; an expense line can carry a tax code for its VAT.
   */
  app.post('/journals', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const money = z.union([z.string(), z.number()]).transform((v, ctx) => {
      try { return parseDec(v === '' ? 0 : v, 'Amount', { min: 0, dp: 2 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
    })
    const b = z.object({
      date: docDate, branchId: z.string().optional(), narration: z.string().trim().min(1, 'Describe the journal.').max(300),
      lines: z.array(z.object({ account: z.string().trim().min(1), debit: money.default(D(0)), credit: money.default(D(0)), narration: z.string().trim().max(300).optional(), costCentre: z.string().trim().max(40).nullish(),
        // client notes 17 Dec (6.2): the customer or supplier of a receivable or payable line; (6.1): the tax code of an expense line
        partyId: z.string().trim().max(60).nullish(), taxCode: z.string().trim().max(20).nullish() })).min(2, 'A journal needs at least two lines.').max(100),
      // the cost centre for every line that does not name its own
      costCentre: z.string().trim().max(40).nullish(),
      // entered in a foreign currency: the lines are in it; the books take them in AED at the rate
      fx: FxIn,
    }).parse(req.body)
    const branchId = b.branchId ?? (p.branches !== 'all' && p.branches.length === 1 ? p.branches[0] : undefined)
    if (!branchId) throw badRequest('Choose the branch this journal belongs to.')
    requireBranch(p, branchId)
    b.lines.forEach((l, i) => {
      if (l.debit.gt(0) === l.credit.gt(0)) throw badRequest(`Line ${i + 1}: enter a debit or a credit, not both and not neither.`)
    })
    return withCompany(db, p.companyId, async tx => {
      /* client notes 17 Dec (6.1): an expense or asset line with a tax code that charges VAT adds its VAT (net x rate, to the
         fils) to VAT Input on the same side. The lines typed are before VAT, so the VAT is part of what must balance. */
      const codesIn = [...new Set(b.lines.map(l => l.taxCode).filter((x): x is string => !!x))]
      const taxRows = codesIn.length ? (await tx.query<{ code: string; name: string; rate: string; kind: string; active: boolean }>('SELECT code, name, rate, kind, active FROM tax_code WHERE company_id=$1 AND code = ANY($2)', [p.companyId, codesIn])).rows : []
      const lineVat = b.lines.map((l, i) => {
        if (!l.taxCode) return D(0)
        const t = taxRows.find(x => x.code === l.taxCode)
        if (!t || !t.active) throw badRequest(`Line ${i + 1}: unknown tax code ${l.taxCode}.`)
        if (t.kind === 'reverse') throw badRequest(`Line ${i + 1}: ${t.name} (reverse charge) is for imports on a supplier bill, not a journal.`)
        return r2(l.debit.plus(l.credit).mul(t.rate).div(100))
      })
      const vatDr = b.lines.reduce((s, l, i) => l.debit.gt(0) ? s.plus(lineVat[i]!) : s, D(0)), vatCr = b.lines.reduce((s, l, i) => l.credit.gt(0) ? s.plus(lineVat[i]!) : s, D(0))
      const fdr = b.lines.reduce((s, l) => s.plus(l.debit), D(0)).plus(vatDr), fcr = b.lines.reduce((s, l) => s.plus(l.credit), D(0)).plus(vatCr)
      if (!fdr.eq(fcr)) throw badRequest(`Debits (${b.fx ? b.fx.currency + ' ' : ''}${fdr.toFixed(2)}${vatDr.gt(0) ? `, VAT included` : ''}) must equal credits (${b.fx ? b.fx.currency + ' ' : ''}${fcr.toFixed(2)}${vatCr.gt(0) ? `, VAT included` : ''}).`)
      const fx = await fxCols(tx, p.companyId, b.fx)
      // what was typed, in the journal's own currency, is kept on each line beside its value in the books
      const typed = fx[0] ? b.lines.map(l => l.debit.plus(l.credit)) : null, typedVat = fx[0] ? [...lineVat] : null
      if (fx[0]) {
        // convert each line at the rate; a fils or two of rounding goes on the largest line of the short side
        const rate = D(fx[1]!)
        for (const l of b.lines) { l.debit = r2(l.debit.mul(rate)); l.credit = r2(l.credit.mul(rate)) }
        for (let i = 0; i < lineVat.length; i++) lineVat[i] = r2(lineVat[i]!.mul(rate))
        const gap2 = b.lines.reduce((s, l, i) => s.plus(l.debit).minus(l.credit).plus(l.debit.gt(0) ? lineVat[i]! : lineVat[i]!.neg()), D(0))
        if (!gap2.isZero()) {
          const side = gap2.gt(0) ? 'credit' : 'debit'
          const big = b.lines.filter(l => l[side].gt(0)).sort((x, y) => y[side].comparedTo(x[side]))[0]!
          big[side] = big[side].plus(gap2.abs())
        }
      }
      const dr = b.lines.reduce((s, l, i) => s.plus(l.debit).plus(l.debit.gt(0) ? lineVat[i]! : D(0)), D(0))
      const codes = [...new Set(b.lines.map(l => l.account))]
      const accs = (await tx.query<{ code: string; name: string; active: boolean; purpose: string | null; type: string }>('SELECT code, name, active, purpose, type FROM account WHERE company_id=$1 AND code = ANY($2)', [p.companyId, codes])).rows
      for (const c of codes) {
        const a = accs.find(x => x.code === c)
        if (!a) throw badRequest(`No account ${c}.`)
        if (!a.active) throw badRequest(`${a.code} · ${a.name} is inactive.`)
        if (a.purpose === 'inventory')
          throw badRequest(`${a.code} · ${a.name} is kept by its own documents (stock entries). Use those instead of a journal.`)
      }
      /* client notes 17 Dec (6.2): a receivable line names its customer, a payable line its supplier. The amount goes on
         that party's ledger and statement, on account (it is not set against a particular invoice or bill). */
      const partyIds = [...new Set(b.lines.map(l => l.partyId).filter((x): x is string => !!x))]
      const parties = partyIds.length ? (await tx.query<{ id: string; kind: string; name: string; active: boolean }>('SELECT id, kind, name, active FROM party WHERE company_id=$1 AND id = ANY($2)', [p.companyId, partyIds])).rows : []
      b.lines.forEach((l, i) => {
        const a = accs.find(x => x.code === l.account)!
        const want = a.purpose === 'ar' ? 'customer' : a.purpose === 'ap' ? 'supplier' : null
        if (want && !l.partyId) throw badRequest(`Line ${i + 1}: ${a.code} · ${a.name} needs the ${want} it is for.`)
        if (!want && l.partyId) throw badRequest(`Line ${i + 1}: a customer or supplier can only be chosen on a receivable or payable account.`)
        if (want) {
          const pa = parties.find(x => x.id === l.partyId)
          if (!pa || pa.kind !== want) throw badRequest(`Line ${i + 1}: choose a ${want} for ${a.name}.`)
          if (!pa.active) throw badRequest(`Line ${i + 1}: ${pa.name} is inactive.`)
        }
        if (l.taxCode && !['Expense', 'Asset'].includes(a.type)) throw badRequest(`Line ${i + 1}: a tax code goes on an expense or asset line (input VAT), not on ${a.code} · ${a.name}.`)
        if (l.taxCode && a.purpose) throw badRequest(`Line ${i + 1}: ${a.code} · ${a.name} cannot carry a tax code.`)
      })
      const ccs = new Map<string, string>()
      for (const c of new Set([b.costCentre, ...b.lines.map(l => l.costCentre)].filter((x): x is string => !!x)))
        ccs.set(c, (await checkListValue(tx, p.companyId, 'cost_centre', c)).code)
      const ccOf = (l: { costCentre?: string | null }) => { const c = l.costCentre || b.costCentre; return c ? ccs.get(c)! : null }
      const id = randomUUID()
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'manual', sourceId: id, narration: b.narration,
        lines: [...b.lines.map((l, i) => ({ account: l.account, debit: l.debit, credit: l.credit, costCentre: ccOf(l), ...(typed ? { fxAmount: typed[i]! } : {}), ...(l.partyId ? { partyId: l.partyId } : {}), ...(l.narration ? { narration: l.narration } : {}) })),
          ...b.lines.flatMap((l, i) => lineVat[i]!.gt(0) ? [{ purpose: 'vat_in', ...(l.debit.gt(0) ? { debit: lineVat[i]! } : { credit: lineVat[i]! }), ...(typedVat ? { fxAmount: typedVat[i]! } : {}), narration: `VAT ${l.taxCode} on ${l.narration || b.narration}`.slice(0, 300) }] : [])],
        ...(fx[0] ? { fx: { currency: fx[0], rate: fx[1]! } } : {}) })
      // the VAT return reads these rows (box 9), one per line with a tax code, in AED
      for (const [i, l] of b.lines.entries()) if (l.taxCode)
        await tx.query('INSERT INTO journal_tax_line (company_id, journal_id, line_no, branch_id, account, tax_code, net, vat, doc_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [p.companyId, j!.id, i + 1, branchId, l.account, l.taxCode, (l.debit.gt(0) ? l.debit : l.credit.neg()).toFixed(2), (l.debit.gt(0) ? lineVat[i]! : lineVat[i]!.neg()).toFixed(2), b.date])
      gatePosting(tx, p, 'journal', j!.id)
      await audit(tx, p, 'post', 'journal', id, null, { docNo: j?.docNo, narration: b.narration, total: dr.toFixed(2) }, req.ip)
      return { id: j!.id, docNo: j!.docNo, sourceId: id, total: dr.toFixed(2) }
    })
  })

  /**
   * The whole general ledger (or a period of it): every journal with its lines, newest first. The finance screens (trial
   * balance, profit and loss, balance sheet, general ledger, chart of accounts balances, cost centres) are built from it,
   * so they show exactly what the server posted.
   */
  // the number of the document a journal came from (invoice, bill, receipt …), for the Reference column: source type, table, number column
  const SOURCE_DOCS: [string, string, string][] = [
    ['sales_invoice', 'sales_invoice', 'doc_no'],
    ['purchase_bill', 'purchase_bill', 'doc_no'],
    ['customer_receipt', 'customer_receipt', 'doc_no'],
    ['supplier_payment', 'supplier_payment', 'doc_no'],
    ['delivery_note', 'delivery_note', 'doc_no'],
    ['credit_note', 'credit_note', 'doc_no'],
    ['goods_receipt', 'goods_receipt', 'doc_no'],
    ['transfer_dispatch', 'transfer', 'doc_no'],
    ['transfer_receipt', 'transfer', 'doc_no'],
    ['adjustment', 'stock_adjustment', 'doc_no'],
    ['contra', 'contra', 'doc_no'],
    ['interco_charge', 'interco_charge', 'doc_no'],
    ['interco_netting', 'interco_netting', 'doc_no'],
    ['pos_shift', 'pos_shift', 'doc_no'],
    ['pos_float', 'pos_shift', 'doc_no'],
    ['purchase_return', 'purchase_return', 'debit_note_no'],
    ['advance_application', 'advance_application', 'doc_no'],
    ['pdc', 'pdc', 'doc_no'],
    ['vat_return', 'vat_return', 'doc_no'],
    ['vat_payment', 'vat_return', 'doc_no'],
  ]
  // every source document's number in one list, joined to the journals once (was one lookup per journal: 3 s for a year's ledger)
  const sourceNos = (only = '') => SOURCE_DOCS.map(([t, table, col]) => `SELECT '${t}'::text AS source_type, x.id, x.${col} AS no FROM ${table} x WHERE x.company_id=$1${only.replace('?', t)}`).join(' UNION ALL ')
  // for the few journals posted since the last read, only their own documents are looked up (performance test, 24 Dec: 3 s for one new journal)
  const SOURCE_NOS = sourceNos(), SOURCE_NOS_NEW = sourceNos(` AND x.id = ANY(ARRAY(SELECT f.source_id FROM fresh f WHERE f.source_type='?'))`)
  const GL_LINE: [string, string][] = [['account', 'l.account'], ['debit', 'l.debit'], ['credit', 'l.credit'], ['costCentre', 'l.cost_centre'], ['partyId', 'l.party_id'], ['branchId', 'l.branch_id'], ['narration', "NULLIF(l.narration,'')"], ['fxAmount', 'l.fx_amount']]
  const GL_PACK = { cols: ['id', 'docNo', 'date', 'sourceType', 'sourceId', 'narration', 'branchId', 'sourceNo', 'currency', 'fxRate', 'lines'], sub: { lines: GL_LINE.map(f => f[0]) } }
  app.get('/gl', async (req, reply) => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    // postedSince (a time the screens got from an earlier answer): only the journals posted since then, with the count of
    // all of them, so a screen refreshing after a save takes what is new instead of the whole ledger again. Journals never
    // change once posted (append-only in the database), so what the screen holds stays right.
    const q = z.object({ from: dateStr.optional(), to: dateStr.optional(), postedSince: z.string().datetime({ offset: true }).optional(), pack: z.literal('1').optional() }).parse(req.query)
    const args = [p.companyId, q.from ?? null, q.to ?? null, q.postedSince ?? null]
    const sqlFor = (news: boolean, packed = false) =>
      `WITH ${news ? 'fresh AS MATERIALIZED (SELECT j.id, j.source_type, j.source_id FROM journal j WHERE j.company_id=$1 AND j.posted_at >= $4), ' : ''}src AS (${news ? SOURCE_NOS_NEW : SOURCE_NOS}),
            ln AS (SELECT l.journal_id, json_agg(${jsonRow(packed, GL_LINE)} ORDER BY l.id) AS lines
                     FROM journal_line l WHERE l.company_id=$1 AND ${news ? 'l.journal_id = ANY(ARRAY(SELECT f.id FROM fresh f))' : '($4::timestamptz IS NULL OR l.journal_id IN (SELECT id FROM journal WHERE company_id=$1 AND posted_at >= $4))'} GROUP BY l.journal_id)
       SELECT j.id, j.doc_no AS "docNo", j.journal_date AS date, j.source_type AS "sourceType", j.source_id AS "sourceId", j.narration, j.branch_id AS "branchId",
              s.no AS "sourceNo", j.currency, j.fx_rate AS "fxRate", ln.lines
         FROM journal j JOIN ln ON ln.journal_id=j.id LEFT JOIN src s ON s.source_type=j.source_type AND s.id=j.source_id
        WHERE j.company_id=$1 AND ($2::date IS NULL OR j.journal_date >= $2) AND ($3::date IS NULL OR j.journal_date <= $3)
          AND ($4::timestamptz IS NULL OR j.posted_at >= $4)
        ORDER BY j.journal_date DESC, j.doc_no DESC`
    if (!q.postedSince) return (await cq(db, p.companyId, sqlFor(false), args)).rows
    const read = () => withCompany(db, p.companyId, async tx => {
      // a first read asks from the beginning of time, and an import may post thousands: those are read as the whole ledger is
      const few = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM (SELECT 1 FROM journal WHERE company_id=$1 AND posted_at >= $2 LIMIT 1001) x', [p.companyId, q.postedSince])).rows[0]!.n <= 1000
      const c = await tx.query<{ total: number; asOf: string }>(
        `SELECT count(*)::int AS total, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "asOf" FROM journal j
          WHERE j.company_id=$1 AND EXISTS (SELECT 1 FROM journal_line l WHERE l.company_id=j.company_id AND l.journal_id=j.id)`, [p.companyId])
      // the whole ledger for the screens' books: packed when they ask for it so
      if (q.pack) return packedAnswer(reply, tx, sqlFor(few, true), args, GL_PACK, c.rows[0]!)
      const rows = (await tx.query(sqlFor(few), args)).rows
      return { rows, total: c.rows[0]!.total, asOf: c.rows[0]!.asOf }
    })
    return q.pack ? fewAtOnce(read) : read()
  })

  app.get('/trial-balance', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ to: dateStr.optional(), branch: z.string().optional() }).parse(req.query)
    const r = await cq(db, p.companyId,
      `SELECT a.code, a.name, a.type, COALESCE(sum(l.debit),0) AS debit, COALESCE(sum(l.credit),0) AS credit
         FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
        WHERE l.company_id=$1 AND ($2::date IS NULL OR j.journal_date <= $2) AND ($3::text IS NULL OR l.branch_id=$3)
        GROUP BY a.code, a.name, a.type ORDER BY a.code`, [p.companyId, q.to ?? null, q.branch ?? null])
    const rows = r.rows.map(x => {
      const net = D(x.debit).minus(x.credit)
      return { ...x, balanceDebit: net.gt(0) ? r2(net).toFixed(2) : '0.00', balanceCredit: net.lt(0) ? r2(net.neg()).toFixed(2) : '0.00' }
    })
    const sum = (k: 'balanceDebit' | 'balanceCredit') => rows.reduce((s, x) => s.plus(x[k]), D(0)).toFixed(2)
    return { rows, totals: { debit: sum('balanceDebit'), credit: sum('balanceCredit') } }
  })
}
