import type { FastifyInstance } from 'fastify'
import { sourceLines } from '../buyshort.js'
import { afterDraftSave, branchOfWh } from '../draftSwitch.js'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, canBranch, can, HttpError, notFound, badRequest, conflict, changedSince, forbidden, isScreenBased, screenCan, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDec, Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { stockItem, warehouse, checkQty, today } from '../stock.js'
import { me } from '../app.js'
import { LineDesc } from '../lineDesc.js'
import * as proc from '../process/engine.js'
import { baseCurrency, foreignOpenOf, foreignSettle, requireAllowedCurrency } from '../fx.js'
import { createPO, openPOLines } from './purchase.js'

/* Functionality list, item 5: material requests (approve, then transfer what another warehouse can spare or ask
   suppliers to quote), requests for quotation compared side by side and awarded as a purchase order, letters of credit
   with trust receipt loans, and supplier scorecards. Ideas follow the usual ERP buying chain; the code is our own. */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches
const dec = (field: string, dp: number, positive: boolean, max = '999999999999') => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const d = parseDec(v, field, { min: 0, dp, max })
    if (positive && d.isZero()) throw new Error(`${field} must be more than zero`)
    return d
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const Lines = z.array(z.object({ sku: z.string().trim().toUpperCase().min(1), qty: dec('Quantity', 4, true), description: LineDesc })).max(200)
const n2 = (d: Decimal) => d.toDecimalPlaces(2).toFixed(2)
const n4 = (d: Decimal | string) => D(d).toDecimalPlaces(4).toString()

async function checkLines(tx: Tx, companyId: string, lines: { sku: string; qty: Decimal }[]) {
  if (!lines.length) throw badRequest('Add at least one item with a quantity above zero.')
  const seen = new Set<string>()
  for (const l of lines) {
    if (seen.has(l.sku)) throw badRequest(`${l.sku} appears twice. Combine it into one line.`)
    seen.add(l.sku)
    const it = await stockItem(tx, companyId, l.sku)
    checkQty(l.qty, it.decimals, l.sku)
  }
}
async function supplierNames(tx: Tx, companyId: string, ids: string[]) {
  return new Map((await tx.query<{ id: string; name: string }>(`SELECT id, name FROM party WHERE company_id=$1 AND kind='supplier' AND id = ANY($2)`, [companyId, ids])).rows.map(r => [r.id, r.name]))
}

/* ---- material requests ----------------------------------------------------------------------------------- */
interface MrRow { id: string; docNo: string; date: string; neededBy: string; wh: string; whName: string; branchId: string; purpose: string; status: string; requestedBy: string | null; requestedByName: string | null;
  decidedByName: string | null; decideNote: string; transferIds: string[]; rfqIds: string[]; version: number }
interface MrLine { lineNo: number; sku: string; name: string; description: string; qty: string; viaTransfer: string; viaPurchase: string; open: string }
async function readMR(tx: Tx, companyId: string, id: string) {
  const m = (await tx.query<MrRow>(
    `SELECT m.id, m.doc_no AS "docNo", to_char(m.doc_date,'YYYY-MM-DD') AS date, to_char(m.needed_by,'YYYY-MM-DD') AS "neededBy", m.wh, w.name AS "whName", m.branch_id AS "branchId", m.purpose, m.status,
            m.requested_by AS "requestedBy", ru.name AS "requestedByName", du.name AS "decidedByName", m.decide_note AS "decideNote", m.transfer_ids AS "transferIds", m.rfq_ids AS "rfqIds", m.version
       FROM material_request m JOIN warehouse w ON w.company_id=m.company_id AND w.id=m.wh
       LEFT JOIN app_user ru ON ru.company_id=m.company_id AND ru.id=m.requested_by LEFT JOIN app_user du ON du.company_id=m.company_id AND du.id=m.decided_by
      WHERE m.company_id=$1 AND m.id=$2`, [companyId, id])).rows[0]
  if (!m) return null
  const lines = (await tx.query<MrLine>(
    `SELECT l.line_no AS "lineNo", l.sku, i.name, l.description, l.qty, l.via_transfer AS "viaTransfer", l.via_purchase AS "viaPurchase", l.qty - l.via_transfer - l.via_purchase AS open
       FROM material_request_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.mr_id=$2 ORDER BY l.line_no`, [companyId, id])).rows
  const transfers = (await tx.query<{ id: string; docNo: string; status: string }>(`SELECT id, doc_no AS "docNo", status FROM transfer WHERE company_id=$1 AND id = ANY($2) ORDER BY doc_no`, [companyId, m.transferIds])).rows
  const rfqs = (await tx.query<{ id: string; docNo: string; status: string }>(`SELECT id, doc_no AS "docNo", status FROM rfq WHERE company_id=$1 AND id = ANY($2) ORDER BY doc_no`, [companyId, m.rfqIds])).rows
  return { ...m, lines, transfers, rfqs }
}
type MR = NonNullable<Awaited<ReturnType<typeof readMR>>>

/** For each open line: can another warehouse spare it (free stock above the reorder level, after open orders and draft
    transfers already promised), or must it be bought? */
async function mrPlan(tx: Tx, companyId: string, mr: MR) {
  const out = []
  for (const l of mr.lines.filter(x => D(x.open).gt(0))) {
    const need = D(l.open)
    const src = (await tx.query<{ wh: string; name: string; free: string; reorder: string }>(
      `SELECT w.id AS wh, w.name, coalesce(b.on_hand,0) - coalesce(b.reserved,0)
              - coalesce((SELECT sum(tl.qty) FROM transfer t JOIN transfer_line tl ON tl.company_id=t.company_id AND tl.transfer_id=t.id
                           WHERE t.company_id=w.company_id AND t.from_wh=w.id AND t.status IN ('draft','approved','part_approved') AND tl.sku=$3),0) AS free, i.reorder_level AS reorder
         FROM warehouse w JOIN item i ON i.company_id=w.company_id AND i.sku=$3
         LEFT JOIN stock_balance b ON b.company_id=w.company_id AND b.wh=w.id AND b.sku=$3
        WHERE w.company_id=$1 AND w.id <> $2 AND w.active`, [companyId, mr.wh, l.sku])).rows
      .map(s => ({ wh: s.wh, name: s.name, spare: Decimal.max(0, D(s.free).minus(s.reorder)).floor() })).sort((a, b) => b.spare.comparedTo(a.spare) || (a.wh < b.wh ? -1 : 1))
    const best = src[0]
    const transfer = best && best.spare.gt(0) ? Decimal.min(need, best.spare) : D(0)
    // already coming into the requesting warehouse on open purchase orders: shown beside the plan, so nobody buys it twice
    const coming = await openPOLines(tx, companyId, l.sku, mr.wh)
    const onOrder = coming.reduce((a, o) => a.plus(o.toCome), D(0))
    out.push({ sku: l.sku, need: n4(need), fromWh: transfer.gt(0) ? best!.wh : '', fromName: transfer.gt(0) ? best!.name : '', transfer: n4(transfer), buy: n4(need.minus(transfer)),
      onOrder: n4(onOrder), onOrderPOs: coming.map(o => o.docNo) })
  }
  return out
}
const isOwner = (p: Principal) => p.roleId === 'owner'
// BRD 20 Dec (BR-104): draft true saves the request as a draft; left out it goes for approval at once, as before
const MrIn = z.object({ wh: z.string().min(1), neededBy: dateStr, purpose: z.string().trim().max(200).default(''), lines: Lines, draft: z.boolean().default(false) })
export const canRaiseMR = (p: Principal) => can(p, 'procurement', 'create') || can(p, 'inventory', 'create')
export function mrActions(p: Principal, mr: Pick<MR, 'branchId' | 'status' | 'requestedBy'>, plan: { transfer: string; buy: string }[]) {
  const a: string[] = []
  if (!canBranch(p, mr.branchId)) return a
  // BRD 20 Dec (BR-104): a draft is finished and submitted for approval by whoever may raise requests
  if (mr.status === 'Draft') { if (canRaiseMR(p)) a.push('edit', 'submit'); return a }
  if (mr.status === 'Awaiting approval' && can(p, 'procurement', 'create') && (mr.requestedBy !== p.userId || isOwner(p))) a.push('approve', 'reject')
  if (mr.status === 'Approved' || mr.status === 'Partly fulfilled') {
    if (can(p, 'inventory', 'create') && plan.some(x => D(x.transfer).gt(0))) a.push('transfer')
    if (can(p, 'procurement', 'create') && plan.some(x => D(x.buy).gt(0))) a.push('rfq')
  }
  return a
}
async function mrRefresh(tx: Tx, companyId: string, id: string) {
  await tx.query(`UPDATE material_request m SET status = CASE
      WHEN NOT EXISTS (SELECT 1 FROM material_request_line l WHERE l.company_id=m.company_id AND l.mr_id=m.id AND l.qty > l.via_transfer + l.via_purchase) THEN 'Fulfilled'
      WHEN EXISTS (SELECT 1 FROM material_request_line l WHERE l.company_id=m.company_id AND l.mr_id=m.id AND l.via_transfer + l.via_purchase > 0) THEN 'Partly fulfilled'
      ELSE 'Approved' END, version = version + 1
    WHERE company_id=$1 AND id=$2 AND status IN ('Approved','Partly fulfilled','Fulfilled')`, [companyId, id])
}
async function mrBase(tx: Tx, p: Principal, id: string) {
  const mr = (await readMR(tx, p.companyId, id))!
  const plan = ['Approved', 'Partly fulfilled'].includes(mr.status) ? await mrPlan(tx, p.companyId, mr) : []
  return { ...mr, plan, actions: mrActions(p, mr, plan) }
}
/** With where they stand with the approvals of Workflow Studio. Submit stays one button: it sends a request that needs approval for it. */
async function withApprovals<T extends { id: string; actions: string[] }>(tx: Tx, p: Principal, rows: T[]) {
  return (await proc.decorate(tx, p, 'material_request', rows)).map(r => ({ ...r, actions: r.actions.map(a => a === 'submit_approval' ? 'submit' : a) }))
}
const mrOut = async (tx: Tx, p: Principal, id: string) => (await withApprovals(tx, p, [await mrBase(tx, p, id)]))[0]!
async function loadMR(tx: Tx, p: Principal, id: string, lock = true) {
  const r = (await tx.query<{ branch_id: string }>(`SELECT branch_id FROM material_request WHERE company_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [p.companyId, id])).rows[0]
  if (!r || !canBranch(p, r.branch_id)) throw notFound('Material request')
  return (await readMR(tx, p.companyId, id))!
}
/** Submit a draft request. Where a rule of Workflow Studio holds it, it is sent for approval first and stays a draft until then. */
export async function sendMR(tx: Tx, p: Principal, id: string, ip?: string) {
  if (!canRaiseMR(p)) throw forbidden('Your role cannot raise material requests.')
  const mr = await loadMR(tx, p, id)
  if (mr.status !== 'Draft') throw conflict(`${mr.docNo} is already ${mr.status.toLowerCase()}.`)
  if (mr.neededBy < today()) throw badRequest('The needed-by date has passed. Change it before submitting.')
  if (await holdMR(tx, p, id, ip)) return mrOut(tx, p, id)
  await tx.query(`UPDATE material_request SET status='Awaiting approval', version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id])
  await audit(tx, p, 'submit', 'material_request', id, { status: 'Draft' }, { status: 'Awaiting approval' }, ip)
  return mrOut(tx, p, id)
}
/** Send a request for the approval a rule asks for. False when nothing holds it. */
async function holdMR(tx: Tx, p: Principal, id: string, ip?: string): Promise<boolean> {
  const { needs } = await proc.gateState(tx, p, 'material_request', id)
  if (!needs) return false
  if (needs.held) throw new HttpError(409, needs.message, 'not_approved_yet')
  if (needs.status === 'pending') throw new HttpError(409, needs.message, 'approval_required')
  await proc.submit(tx, p, 'material_request', id, true, '', ip)
  return true
}
/** A request made without a draft: held as a draft where a rule asks for approval first, else with the buyers as always. */
export async function startMR(tx: Tx, p: Principal, id: string, branchId: string, ip?: string) {
  await proc.pin(tx, p, 'material_request', id, branchId)
  const { needs } = await proc.gateState(tx, p, 'material_request', id)
  if (!needs) return
  await tx.query(`UPDATE material_request SET status='Draft' WHERE company_id=$1 AND id=$2`, [p.companyId, id])
  // with an item nobody has approved yet it stays a draft; its message says why
  if (!needs.held) await holdMR(tx, p, id, ip)
}
/** Save a material request (the Material Requests screen, and what a work order is short of). */
export async function insertMR(tx: Tx, p: Principal, b: z.infer<typeof MrIn>, ip?: string) {
  if (!canRaiseMR(p)) throw forbidden('Your role cannot raise material requests.')
  const w = await warehouse(tx, p.companyId, b.wh)
  requireBranch(p, w.branchId)
  await checkLines(tx, p.companyId, b.lines)
  if (!b.purpose) throw badRequest('Say what the items are needed for.')
  await proc.requireStep(tx, p, 'purchase', 'material_request', w.branchId)
  const t = today()
  if (b.neededBy < t) throw badRequest('The needed-by date cannot be in the past.')
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'MR', t)
  await tx.query(`INSERT INTO material_request (company_id, id, doc_no, doc_date, needed_by, wh, branch_id, purpose, status, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$10,$9)`,
    [p.companyId, id, docNo, t, b.neededBy, w.id, w.branchId, b.purpose, p.userId, b.draft ? 'Draft' : 'Awaiting approval'])
  let n = 0
  for (const l of b.lines) await tx.query('INSERT INTO material_request_line (company_id, mr_id, line_no, sku, qty, description) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, ++n, l.sku, l.qty.toFixed(4), l.description])
  await audit(tx, p, 'create', 'material_request', id, null, { docNo, wh: w.id, purpose: b.purpose, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })) }, ip)
  if (b.draft) await proc.pin(tx, p, 'material_request', id, w.branchId)
  else await startMR(tx, p, id, w.branchId, ip)
  return mrOut(tx, p, id)
}
/** The buyers' decision on a request. Nobody approves their own (the Owner may). */
export async function decideMR(tx: Tx, p: Principal, id: string, decision: 'approve' | 'reject', note: string, ip?: string) {
  const mr = await loadMR(tx, p, id)
  if (mr.status !== 'Awaiting approval') throw conflict(`${mr.docNo} is already ${mr.status.toLowerCase()}.`)
  if (mr.requestedBy === p.userId && !isOwner(p)) throw forbidden('Someone else must approve your own request.')
  const to = decision === 'approve' ? 'Approved' : 'Rejected'
  await tx.query(`UPDATE material_request SET status=$3, decided_by=$4, decided_at=now(), decide_note=$5, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, to, p.userId, note])
  await audit(tx, p, decision, 'material_request', id, { status: mr.status }, { status: to, note }, ip)
  return mrOut(tx, p, id)
}
const assertActionable = (mr: MR) => {
  if (mr.status === 'Awaiting approval') throw conflict(`${mr.docNo} is waiting for approval.`)
  if (mr.status === 'Rejected') throw conflict(`${mr.docNo} was rejected.`)
  if (mr.status === 'Fulfilled') throw conflict(`${mr.docNo} is already fulfilled.`)
}

/* ---- requests for quotation ------------------------------------------------------------------------------ */
interface RfqRow { id: string; docNo: string; date: string; dueDate: string; wh: string; whName: string; branchId: string; mrId: string | null; mrNo: string | null; soId: string | null; soNo: string | null; status: string; supplierIds: string[];
  awardSupplier: string | null; awardReason: string | null; awardedOn: string | null; poId: string | null; poNo: string | null; version: number }
async function readRFQ(tx: Tx, companyId: string, id: string) {
  const r = (await tx.query<RfqRow>(
    `SELECT q.id, q.doc_no AS "docNo", to_char(q.doc_date,'YYYY-MM-DD') AS date, to_char(q.due_date,'YYYY-MM-DD') AS "dueDate", q.wh, w.name AS "whName", q.branch_id AS "branchId", q.mr_id AS "mrId", m.doc_no AS "mrNo", q.so_id AS "soId", so.doc_no AS "soNo",
            q.status, q.supplier_ids AS "supplierIds", q.award_supplier AS "awardSupplier", q.award_reason AS "awardReason", to_char(q.awarded_on,'YYYY-MM-DD') AS "awardedOn", q.po_id AS "poId", o.doc_no AS "poNo", q.version
       FROM rfq q JOIN warehouse w ON w.company_id=q.company_id AND w.id=q.wh
       LEFT JOIN material_request m ON m.company_id=q.company_id AND m.id=q.mr_id LEFT JOIN purchase_order o ON o.company_id=q.company_id AND o.id=q.po_id
       LEFT JOIN sales_order so ON so.company_id=q.company_id AND so.id=q.so_id
      WHERE q.company_id=$1 AND q.id=$2`, [companyId, id])).rows[0]
  if (!r) return null
  const lines = (await tx.query<{ sku: string; name: string; description: string; qty: string; lastCost: string }>(
    `SELECT l.sku, i.name, l.description, l.qty, coalesce(nullif(c.avg_cost,0), i.std_cost) AS "lastCost" FROM rfq_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
       LEFT JOIN item_cost c ON c.company_id=l.company_id AND c.sku=l.sku WHERE l.company_id=$1 AND l.rfq_id=$2 ORDER BY l.line_no`, [companyId, id])).rows
  const offers = (await tx.query<{ supplierId: string; sku: string; price: string; leadDays: number }>(
    `SELECT supplier_id AS "supplierId", sku, price, lead_days AS "leadDays" FROM rfq_offer WHERE company_id=$1 AND rfq_id=$2`, [companyId, id])).rows
  const names = await supplierNames(tx, companyId, r.supplierIds)
  const offer = (s: string, sku: string) => offers.find(o => o.supplierId === s && o.sku === sku)
  const lowest: Record<string, string> = {}
  for (const l of lines) { const ps = r.supplierIds.map(s => offer(s, l.sku)?.price).filter((x): x is string => !!x).map(D); if (ps.length) lowest[l.sku] = n4(Decimal.min(...ps)) }
  const suppliers = r.supplierIds.map(s => {
    const priced = lines.filter(l => offer(s, l.sku))
    const total = priced.reduce((t, l) => t.plus(D(l.qty).mul(offer(s, l.sku)!.price)), D(0))
    return { supplierId: s, name: names.get(s) ?? s, complete: priced.length === lines.length, priced: priced.length, total: n2(total), lead: Math.max(0, ...priced.map(l => offer(s, l.sku)!.leadDays)) }
  })
  const full = suppliers.filter(s => s.complete).sort((a, b) => D(a.total).comparedTo(b.total) || a.lead - b.lead)
  return { ...r, lines, offers, suppliers, lowest, best: full[0]?.supplierId ?? null, saving: full.length > 1 ? n2(D(full[full.length - 1]!.total).minus(full[0]!.total)) : '0.00' }
}
type RFQ = NonNullable<Awaited<ReturnType<typeof readRFQ>>>
const rfqActions = (p: Principal, q: RFQ) => !can(p, 'procurement', 'create') || !canBranch(p, q.branchId) ? []
  : q.status === 'Draft' ? ['edit', 'submit'] : q.status === 'Open' ? ['offer', 'award', 'cancel'] : []
async function insertRFQ(tx: Tx, p: Principal, b: { wh: string; dueDate: string; supplierIds: string[]; lines: { sku: string; qty: Decimal; description?: string }[]; mrId?: string; soId?: string; draft?: boolean }, ip?: string) {
  const w = await warehouse(tx, p.companyId, b.wh)
  requireBranch(p, w.branchId)
  const ids = [...new Set(b.supplierIds)]
  const names = await supplierNames(tx, p.companyId, ids)
  const sups = ids.filter(id => names.has(id))
  if (sups.length < 2) throw badRequest('Invite at least two suppliers so their prices can be compared.')
  await checkLines(tx, p.companyId, b.lines)
  const t = today()
  if (b.dueDate < t) throw badRequest('Quotes cannot be due in the past.')
  let soNo: string | null = null
  if (b.soId) {
    // quotes for a sales order short of stock: the order must be one this user may see, and still open
    const so = (await tx.query<{ doc_no: string; branch_id: string; status: string }>('SELECT doc_no, branch_id, status FROM sales_order WHERE company_id=$1 AND id=$2', [p.companyId, b.soId])).rows[0]
    if (!so || !canBranch(p, so.branch_id)) throw notFound('Sales order')
    if (['cancelled', 'closed', 'draft'].includes(so.status)) throw conflict(`${so.doc_no} is not an open order.`)
    soNo = so.doc_no
  }
  // Process Setup: supplier quotes switched off, or allowed only from an approved purchase request
  await proc.requireStep(tx, p, 'purchase', 'rfq', w.branchId)
  if (!b.mrId && !b.soId) await proc.requirePrior(tx, p, 'purchase', 'material_request', w.branchId, 'ask suppliers for quotes from an approved purchase request', () => ({}))
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'RFQ', t)
  await tx.query(`INSERT INTO rfq (company_id, id, doc_no, doc_date, due_date, wh, branch_id, mr_id, so_id, status, supplier_ids, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$12,$10,$11)`,
    [p.companyId, id, docNo, t, b.dueDate, w.id, w.branchId, b.mrId ?? null, b.soId ?? null, sups, p.userId, b.draft ? 'Draft' : 'Open'])
  let n = 0
  for (const l of b.lines) await tx.query('INSERT INTO rfq_line (company_id, rfq_id, line_no, sku, qty, description) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, ++n, l.sku, l.qty.toFixed(4), l.description ?? ''])
  await audit(tx, p, 'create', 'rfq', id, null, { docNo, wh: w.id, suppliers: sups, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })), mrId: b.mrId ?? null, ...(b.soId ? { soId: b.soId, soNo } : {}) }, ip)
  return { id, docNo }
}
async function loadRFQ(tx: Tx, p: Principal, id: string) {
  const r = (await tx.query<{ branch_id: string }>('SELECT branch_id FROM rfq WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
  if (!r || !canBranch(p, r.branch_id)) throw notFound('Request for quotation')
  return (await readRFQ(tx, p.companyId, id))!
}

/* ---- letters of credit and trust receipts --------------------------------------------------------------- */
/** Simple interest for the days the loan ran, on a 360-day year as banks in the region quote. */
const trInterest = (amount: Decimal, ratePct: Decimal, days: number) => amount.mul(ratePct).div(100).mul(Math.max(0, days)).div(360).toDecimalPlaces(2)
const LC_COLS = `l.id, l.doc_no AS "docNo", to_char(l.doc_date,'YYYY-MM-DD') AS date, l.branch_id AS "branchId", l.bank_account AS "bankAccount", l.supplier_id AS "supplierId", s.name AS "supplierName", l.po_id AS "poId",
  l.bank_ref AS "bankRef", l.currency, l.amount_fx AS "amountFx", l.rate, l.amount, l.margin_pct AS "marginPct", l.margin, l.charges, l.terms, l.usance_days AS "usanceDays",
  to_char(l.last_shipment,'YYYY-MM-DD') AS "lastShipment", to_char(l.expiry,'YYYY-MM-DD') AS expiry, l.incoterm, l.port, l.status, to_char(l.docs_on,'YYYY-MM-DD') AS "docsOn", l.docs_note AS "docsNote",
  to_char(l.settled_on,'YYYY-MM-DD') AS "settledOn", l.bill_id AS "billId", b.doc_no AS "billNo", l.margin_used AS "marginUsed", l.paid_cash AS "paidCash", l.tr_id AS "trId",
  to_char(l.cancelled_on,'YYYY-MM-DD') AS "cancelledOn", l.cancel_reason AS "cancelReason", l.settle_rate AS "settleRate", l.fx_diff AS "fxDiff", l.xmin::text AS rev`
interface LcRow { id: string; docNo: string; date: string; branchId: string; bankAccount: string; supplierId: string; supplierName: string; poId: string | null; bankRef: string; currency: string; amountFx: string; rate: string; amount: string;
  marginPct: string; margin: string; charges: string; terms: 'sight' | 'usance'; usanceDays: number | null; lastShipment: string; expiry: string; incoterm: string; port: string; status: string; docsOn: string | null; docsNote: string | null;
  settledOn: string | null; billId: string | null; billNo: string | null; marginUsed: string | null; paidCash: string | null; trId: string | null; cancelledOn: string | null; cancelReason: string | null; settleRate: string | null; fxDiff: string | null; rev: string }
async function readLc(tx: Tx, companyId: string, id: string) {
  return (await tx.query<LcRow>(`SELECT ${LC_COLS} FROM letter_of_credit l JOIN party s ON s.company_id=l.company_id AND s.id=l.supplier_id
    LEFT JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id WHERE l.company_id=$1 AND l.id=$2`, [companyId, id])).rows[0] ?? null
}
async function loadLc(tx: Tx, p: Principal, id: string) {
  const r = (await tx.query<{ branch_id: string }>('SELECT branch_id FROM letter_of_credit WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
  if (!r || !canBranch(p, r.branch_id)) throw notFound('Letter of credit')
  return (await readLc(tx, p.companyId, id))!
}
const lcActions = (p: Principal, l: LcRow) => !can(p, 'finance', 'post') || !canBranch(p, l.branchId) ? [] :
  l.status === 'Open' ? ['docs', 'edit', 'cancel'] : l.status === 'Documents received' ? ['settle', 'cancel'] : []
async function bankAccount(tx: Tx, companyId: string, code: string) {
  const a = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]
  if (!a || !a.bank || !a.active) throw badRequest('Choose the bank account the LC is opened with.')
}

/* ---- supplier scorecards --------------------------------------------------------------------------------- */
export const SCORE_WEIGHTS = { onTime: 40, quality: 30, fill: 20, price: 10 }

export async function procurementRoutes(app: FastifyInstance) {
  const db = app.db

  /* ======================= material requests ======================= */
  app.get('/material-requests', async req => {
    const p = me(req)
    if (!can(p, 'procurement', 'view') && !can(p, 'inventory', 'view')) throw forbidden('Your role cannot see material requests.')
    return withCompany(db, p.companyId, async tx => {
      const ids = (await tx.query<{ id: string }>(`SELECT id FROM material_request WHERE company_id=$1 AND ($2::text[] IS NULL OR branch_id = ANY($2)) ORDER BY doc_date DESC, doc_no DESC LIMIT 300`,
        [p.companyId, branchesOf(p)])).rows
      const out = []
      for (const r of ids) out.push(await mrBase(tx, p, r.id))
      return { rows: await withApprovals(tx, p, out), canCreate: canRaiseMR(p) }
    })
  })

  /** One request, for whoever may see requests and for whoever decides or decided it under a rule of Workflow Studio. */
  app.get('/approvals/purchase-requests/:id', async req => {
    const p = me(req), id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      await loadMR(tx, p, id, false)
      const r = await mrOut(tx, p, id)
      const decided = async () => !!(await tx.query(`SELECT 1 FROM approval_step s JOIN approval_request q ON q.company_id=s.company_id AND q.id=s.request_id
        WHERE s.company_id=$1 AND s.approver_id=$2 AND q.doc_type='material_request' AND q.doc_id=$3 LIMIT 1`, [p.companyId, p.userId, id])).rowCount
      const list = isScreenBased(p.perms) ? screenCan(p.perms, 'procurement:requests', 'view') : can(p, 'procurement', 'view') || can(p, 'inventory', 'view')
      if (!list && !r.approval?.canDecide && !(await decided())) throw forbidden('Your role cannot see material requests.')
      return r
    })
  })

  app.post('/material-requests', async req => {
    const p = me(req)
    if (!canRaiseMR(p)) throw forbidden('Your role cannot raise material requests.')
    const b = MrIn.parse(req.body)
    const saved = await withCompany(db, p.companyId, tx => insertMR(tx, p, b, req.ip))
    return !b.draft ? saved : afterDraftSave(app, req, { flow: 'purchase', step: 'material_request', branchId: await branchOfWh(db, p.companyId, b.wh), saved, submit: `/api/material-requests/${saved.id}/submit` })
  })

  /** BRD 20 Dec (BR-104, BR-105): a draft request is changed (store, date, purpose, lines) and then submitted for approval. */
  app.put('/material-requests/:id', async req => {
    const p = me(req)
    if (!canRaiseMR(p)) throw forbidden('Your role cannot change material requests.')
    const id = (req.params as { id: string }).id
    const b = MrIn.omit({ draft: true }).extend({ version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const mr = await loadMR(tx, p, id)
      if (mr.status !== 'Draft') throw conflict(`${mr.docNo} is ${mr.status.toLowerCase()}. Only a draft can be changed.`)
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      await checkLines(tx, p.companyId, b.lines)
      if (!b.purpose) throw badRequest('Say what the items are needed for.')
      if (b.neededBy < today()) throw badRequest('The needed-by date cannot be in the past.')
      const r = await tx.query(`UPDATE material_request SET needed_by=$3, wh=$4, branch_id=$5, purpose=$6, version=version+1 WHERE company_id=$1 AND id=$2 AND status='Draft' AND version=$7`,
        [p.companyId, id, b.neededBy, w.id, w.branchId, b.purpose, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this request after you opened it. Reload and try again.')
      await proc.cancelPending(tx, p, 'material_request', id, 'changed', req.ip)
      if (w.branchId !== mr.branchId) {
        // another branch may have its own setup: the request follows the one of the branch it is now for
        await tx.query('UPDATE material_request SET process_snapshot_id=NULL WHERE company_id=$1 AND id=$2', [p.companyId, id])
        await proc.pin(tx, p, 'material_request', id, w.branchId)
      }
      await tx.query('DELETE FROM material_request_line WHERE company_id=$1 AND mr_id=$2', [p.companyId, id])
      let n = 0
      for (const l of b.lines) await tx.query('INSERT INTO material_request_line (company_id, mr_id, line_no, sku, qty, description) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, ++n, l.sku, l.qty.toFixed(4), l.description])
      await audit(tx, p, 'update', 'material_request', id, { wh: mr.wh, purpose: mr.purpose, lines: mr.lines.map(l => ({ sku: l.sku, qty: l.qty })) },
        { wh: w.id, purpose: b.purpose, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })) }, req.ip)
      return mrOut(tx, p, id)
    })
  })
  app.post('/material-requests/:id/submit', async req => {
    const p = me(req)
    if (!canRaiseMR(p)) throw forbidden('Your role cannot raise material requests.')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, tx => sendMR(tx, p, id, req.ip))
  })

  /** A manager approves or rejects. Nobody approves their own request (the Owner may). */
  for (const decision of ['approve', 'reject'] as const) {
    app.post(`/material-requests/:id/${decision}`, async req => {
      const p = me(req)
      requirePerm(p, 'procurement', 'create')
      const id = (req.params as { id: string }).id
      const b = z.object({ note: z.string().trim().max(300).default('') }).parse(req.body ?? {})
      if (decision === 'reject' && b.note.length < 3) throw badRequest('Say why the request is rejected.')
      return withCompany(db, p.companyId, tx => decideMR(tx, p, id, decision, b.note, req.ip))
    })
  }

  /** Draft transfers for every line another warehouse can spare, best warehouse first. Dispatched from Transfers as usual. */
  app.post('/material-requests/:id/transfer', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      let mr = await loadMR(tx, p, id)
      assertActionable(mr)
      const made: string[] = []
      for (let round = 0; round < 10; round++) {
        const plan = (await mrPlan(tx, p.companyId, mr)).filter(x => D(x.transfer).gt(0))
        if (!plan.length) break
        const bySource = new Map<string, { sku: string; qty: string }[]>()
        for (const x of plan) bySource.set(x.fromWh, [...(bySource.get(x.fromWh) ?? []), { sku: x.sku, qty: x.transfer }])
        for (const [from, lines] of bySource) {
          const tid = randomUUID()
          const docNo = await nextDocNo(tx, p.companyId, 'TRF', today())
          await tx.query('INSERT INTO transfer (company_id, id, doc_no, doc_date, from_wh, to_wh, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
            [p.companyId, tid, docNo, today(), from, mr.wh, `For ${mr.docNo}: ${mr.purpose}`.slice(0, 1000), p.userId])
          await proc.pin(tx, p, 'transfer', tid, (await warehouse(tx, p.companyId, from)).branchId)
          let n = 0
          for (const l of lines) {
            await tx.query('INSERT INTO transfer_line (company_id, transfer_id, line_no, sku, qty, description) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, tid, ++n, l.sku, l.qty, mr.lines.find(x => x.sku === l.sku)?.description ?? ''])
            await tx.query('UPDATE material_request_line SET via_transfer = via_transfer + $4 WHERE company_id=$1 AND mr_id=$2 AND sku=$3', [p.companyId, id, l.sku, l.qty])
          }
          await tx.query('UPDATE material_request SET transfer_ids = transfer_ids || $3::text WHERE company_id=$1 AND id=$2', [p.companyId, id, tid])
          await audit(tx, p, 'create', 'transfer', tid, null, { docNo, fromWh: from, toWh: mr.wh, mrId: id, lines }, req.ip)
          made.push(docNo)
        }
        mr = (await readMR(tx, p.companyId, id))!
      }
      if (!made.length) throw conflict('No other warehouse has spare stock for these items. Request supplier quotes instead.')
      await mrRefresh(tx, p.companyId, id)
      await audit(tx, p, 'transfer', 'material_request', id, null, { transfers: made }, req.ip)
      return { ...(await mrOut(tx, p, id)), made }
    })
  })

  /** What is still open goes to suppliers for quotes. */
  app.post('/material-requests/:id/rfq', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    const b = z.object({ supplierIds: z.array(z.string().min(1)).max(20), dueDate: dateStr.optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const mr = await loadMR(tx, p, id)
      assertActionable(mr)
      const lines = mr.lines.filter(l => D(l.open).gt(0)).map(l => ({ sku: l.sku, qty: D(l.open), description: l.description }))
      if (!lines.length) throw conflict(`Nothing left to buy on ${mr.docNo}.`)
      const r = await insertRFQ(tx, p, { wh: mr.wh, dueDate: b.dueDate ?? addDays(today(), 3), supplierIds: b.supplierIds, lines, mrId: mr.id }, req.ip)
      for (const l of lines) await tx.query('UPDATE material_request_line SET via_purchase = via_purchase + $4 WHERE company_id=$1 AND mr_id=$2 AND sku=$3', [p.companyId, id, l.sku, l.qty.toFixed(4)])
      await tx.query('UPDATE material_request SET rfq_ids = rfq_ids || $3::text WHERE company_id=$1 AND id=$2', [p.companyId, id, r.id])
      await mrRefresh(tx, p.companyId, id)
      return { mr: await mrOut(tx, p, id), rfq: { ...(await readRFQ(tx, p.companyId, r.id))!, actions: rfqActions(p, (await readRFQ(tx, p.companyId, r.id))!) } }
    })
  })

  /* ======================= requests for quotation ======================= */
  app.get('/rfqs', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    return withCompany(db, p.companyId, async tx => {
      // ?soId= lists only the quotes raised from that sales order (the order panel shows them)
      const soId = (req.query as { soId?: string }).soId || null
      const ids = (await tx.query<{ id: string }>(`SELECT id FROM rfq WHERE company_id=$1 AND ($2::text[] IS NULL OR branch_id = ANY($2)) AND ($3::text IS NULL OR so_id = $3) ORDER BY doc_date DESC, doc_no DESC LIMIT 300`, [p.companyId, branchesOf(p), soId])).rows
      const out = []
      for (const r of ids) { const q = (await readRFQ(tx, p.companyId, r.id))!; out.push({ ...q, actions: rfqActions(p, q) }) }
      return { rows: out, canCreate: can(p, 'procurement', 'create') }
    })
  })

  /** One request, for its panel opened from another document, the search or the history (26 Dec). */
  app.get('/rfqs/:id', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    return withCompany(db, p.companyId, async tx => {
      const q = await readRFQ(tx, p.companyId, (req.params as { id: string }).id)
      if (!q || !canBranch(p, q.branchId)) throw notFound('Request for quotation')
      return { ...q, actions: rfqActions(p, q) }
    })
  })

  app.post('/rfqs', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const b = z.object({ wh: z.string().min(1), dueDate: dateStr.optional(), supplierIds: z.array(z.string().min(1)).max(20), lines: Lines, soId: z.string().min(1).optional(), draft: z.boolean().default(false) }).parse(req.body)
    const saved = await withCompany(db, p.companyId, async tx => {
      const r = await insertRFQ(tx, p, { ...b, dueDate: b.dueDate ?? addDays(today(), 3) }, req.ip)
      const q = (await readRFQ(tx, p.companyId, r.id))!
      return { ...q, actions: rfqActions(p, q) }
    })
    return !b.draft ? saved : afterDraftSave(app, req, { flow: 'purchase', step: 'rfq', branchId: await branchOfWh(db, p.companyId, b.wh), saved, submit: `/api/rfqs/${saved.id}/submit` })
  })

  /** BRD 20 Dec (BR-104, BR-105): a draft request for quotation is changed (store, due date, suppliers, lines), then sent. */
  app.put('/rfqs/:id', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    const b = z.object({ wh: z.string().min(1), dueDate: dateStr, supplierIds: z.array(z.string().min(1)).max(20), lines: Lines, version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const q = await loadRFQ(tx, p, id)
      if (q.status !== 'Draft') throw conflict(`${q.docNo} is ${q.status.toLowerCase()}. Only a draft can be changed.`)
      if (q.mrId && b.wh !== q.wh) throw badRequest('This request is for a material request: its store stays the same.')
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      const ids = [...new Set(b.supplierIds)]
      const names = await supplierNames(tx, p.companyId, ids)
      const sups = ids.filter(x => names.has(x))
      if (sups.length < 2) throw badRequest('Invite at least two suppliers so their prices can be compared.')
      await checkLines(tx, p.companyId, b.lines)
      if (b.dueDate < today()) throw badRequest('Quotes cannot be due in the past.')
      const r = await tx.query(`UPDATE rfq SET due_date=$3, wh=$4, branch_id=$5, supplier_ids=$6, version=version+1 WHERE company_id=$1 AND id=$2 AND status='Draft' AND version=$7`,
        [p.companyId, id, b.dueDate, w.id, w.branchId, sups, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this request after you opened it. Reload and try again.')
      await tx.query('DELETE FROM rfq_line WHERE company_id=$1 AND rfq_id=$2', [p.companyId, id])
      let n = 0
      for (const l of b.lines) await tx.query('INSERT INTO rfq_line (company_id, rfq_id, line_no, sku, qty, description) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, ++n, l.sku, l.qty.toFixed(4), l.description ?? ''])
      await audit(tx, p, 'update', 'rfq', id, { suppliers: q.supplierIds, lines: q.lines.map(l => ({ sku: l.sku, qty: l.qty })) }, { suppliers: sups, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed() })) }, req.ip)
      const after = (await readRFQ(tx, p.companyId, id))!
      return { ...after, actions: rfqActions(p, after) }
    })
  })
  app.post('/rfqs/:id/submit', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const q = await loadRFQ(tx, p, id)
      if (q.status !== 'Draft') throw conflict(`${q.docNo} is already ${q.status.toLowerCase()}.`)
      if (q.dueDate < today()) throw badRequest('The quotes due date has passed. Change it before sending.')
      await tx.query(`UPDATE rfq SET status='Open', version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id])
      await audit(tx, p, 'submit', 'rfq', id, { status: 'Draft' }, { status: 'Open' }, req.ip)
      const after = (await readRFQ(tx, p.companyId, id))!
      return { ...after, actions: rfqActions(p, after) }
    })
  })

  /** 26 Dec (client): more suppliers are asked after the request was submitted, while quotes still come in. Those already
   *  asked keep their prices, and none is taken off. */
  app.post('/rfqs/:id/suppliers', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    const b = z.object({ supplierIds: z.array(z.string().min(1)).min(1).max(20) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const q = await loadRFQ(tx, p, id)
      if (q.status === 'Draft') throw conflict(`${q.docNo} is still a draft. Use Edit to change its suppliers.`)
      if (q.status !== 'Open') throw conflict(`${q.docNo} is ${q.status.toLowerCase()}. Suppliers can no longer be added.`)
      const ids = [...new Set(b.supplierIds)]
      const names = await supplierNames(tx, p.companyId, ids)
      if (ids.some(x => !names.has(x))) throw notFound('Supplier')
      const added = ids.filter(x => !q.supplierIds.includes(x))
      if (!added.length) throw conflict(`${ids.map(x => names.get(x)).join(', ')} ${ids.length > 1 ? 'are' : 'is'} already on ${q.docNo}.`)
      const all = [...q.supplierIds, ...added]
      if (all.length > 20) throw badRequest('A request can go to at most 20 suppliers.')
      await tx.query('UPDATE rfq SET supplier_ids=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, all])
      await audit(tx, p, 'add_supplier', 'rfq', id, { suppliers: q.supplierIds }, { suppliers: all }, req.ip)
      const after = (await readRFQ(tx, p.companyId, id))!
      return { ...after, actions: rfqActions(p, after) }
    })
  })

  /** A supplier's price and lead time for one item, as their quote comes in. A later quote replaces an earlier one. */
  app.post('/rfqs/:id/offers', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    const b = z.object({ supplierId: z.string().min(1), sku: z.string().trim().toUpperCase().min(1), price: dec('Unit price', 4, true), leadDays: z.number().int().min(0).max(365) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const q = await loadRFQ(tx, p, id)
      if (q.status !== 'Open') throw conflict(`${q.docNo} is ${q.status.toLowerCase()}. Quotes can no longer change.`)
      if (!q.supplierIds.includes(b.supplierId)) throw badRequest('That supplier was not invited.')
      if (!q.lines.some(l => l.sku === b.sku)) throw badRequest(`${b.sku} is not on ${q.docNo}.`)
      await tx.query(`INSERT INTO rfq_offer (company_id, rfq_id, supplier_id, sku, price, lead_days, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7)
                      ON CONFLICT (company_id, rfq_id, supplier_id, sku) DO UPDATE SET price=EXCLUDED.price, lead_days=EXCLUDED.lead_days, by_user=EXCLUDED.by_user, at=now()`,
        [p.companyId, id, b.supplierId, b.sku, b.price.toFixed(4), b.leadDays, p.userId])
      await audit(tx, p, 'quote', 'rfq', id, null, { supplierId: b.supplierId, sku: b.sku, price: b.price.toFixed(4), leadDays: b.leadDays }, req.ip)
      const after = (await readRFQ(tx, p.companyId, id))!
      return { ...after, actions: rfqActions(p, after) }
    })
  })

  /** Award to one supplier: a draft purchase order at the quoted prices. Not the lowest complete offer needs a reason. */
  app.post('/rfqs/:id/award', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    const b = z.object({ supplierId: z.string().min(1), reason: z.string().trim().max(300).default('') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const q = await loadRFQ(tx, p, id)
      if (q.status !== 'Open') throw conflict(`${q.docNo} is already ${q.status.toLowerCase()}.`)
      const s = q.suppliers.find(x => x.supplierId === b.supplierId)
      if (!s) throw badRequest('That supplier was not invited.')
      if (!s.complete) throw conflict(`${s.name} has not priced every line yet.`)
      if (q.best && q.best !== s.supplierId && b.reason.length < 3) throw badRequest(`${s.name} is not the lowest offer. Give a reason for choosing them.`)
      const t = today()
      const po = await createPO(tx, p, {
        supplierId: s.supplierId, wh: q.wh, date: t, expectedDate: addDays(t, Math.max(1, s.lead)), supplierRef: q.docNo, notes: `From ${q.docNo}${b.reason ? ` · ${b.reason}` : ''}`,
        lines: q.lines.map(l => ({ sku: l.sku, description: l.description, qty: D(l.qty), unitPrice: D(q.offers.find(o => o.supplierId === s.supplierId && o.sku === l.sku)!.price), taxCode: undefined })), fx: undefined,
      }, req.ip, { fromRfq: true })
      await tx.query(`UPDATE rfq SET status='Awarded', award_supplier=$3, award_reason=$4, awarded_by=$5, awarded_on=$6, po_id=$7, version=version+1 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, s.supplierId, b.reason || null, p.userId, t, po.id])
      // quotes asked for a sales order: the order now waits for this purchase order, so the same goods are not bought twice
      if (q.soId) await sourceLines(tx, p.companyId, q.soId, q.lines.map(l => l.sku), { type: 'po', id: po.id, no: po.docNo, expected: addDays(t, Math.max(1, s.lead)) })
      await audit(tx, p, 'award', 'rfq', id, { status: 'Open' }, { status: 'Awarded', supplierId: s.supplierId, reason: b.reason, poNo: po.docNo }, req.ip)
      const after = (await readRFQ(tx, p.companyId, id))!
      return { rfq: { ...after, actions: rfqActions(p, after) }, po: { id: po.id, docNo: po.docNo } }
    })
  })

  app.post('/rfqs/:id/cancel', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const q = await loadRFQ(tx, p, id)
      if (q.status !== 'Open' && q.status !== 'Draft') throw conflict(`${q.docNo} is already ${q.status.toLowerCase()}.`)
      await tx.query(`UPDATE rfq SET status='Cancelled', version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id])
      // a request's quantities sent for quotes come back to it, so they can be asked for again
      if (q.mrId) {
        for (const l of q.lines) await tx.query('UPDATE material_request_line SET via_purchase = greatest(0, via_purchase - $4) WHERE company_id=$1 AND mr_id=$2 AND sku=$3', [p.companyId, q.mrId, l.sku, l.qty])
        await mrRefresh(tx, p.companyId, q.mrId)
      }
      await audit(tx, p, 'cancel', 'rfq', id, { status: q.status }, { status: 'Cancelled' }, req.ip)
      const after = (await readRFQ(tx, p.companyId, id))!
      return { ...after, actions: [] }
    })
  })

  /* ======================= supplier scorecards ======================= */
  /** Each supplier scored out of 100 over a period: on time, quality, quantity filled and price against cost. */
  app.get('/scorecards', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    // 31 Dec: or a From and To of the user's own
    const q = z.object({ days: z.coerce.number().int().min(7).max(1095).default(365), from: dateStr.optional(), to: dateStr.optional() }).parse(req.query)
    if (q.from && q.to && q.from > q.to) throw badRequest('The From date is after the To date.')
    const to = q.to ?? today(), from = q.from ?? addDays(to, -q.days)
    const br = branchesOf(p)
    return withCompany(db, p.companyId, async tx => {
      const pos = (await tx.query<{ id: string; supplier_id: string; name: string; expected: string | null; date: string }>(
        `SELECT o.id, o.supplier_id, s.name, to_char(o.expected_date,'YYYY-MM-DD') AS expected, to_char(o.doc_date,'YYYY-MM-DD') AS date FROM purchase_order o JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id
          WHERE o.company_id=$1 AND o.status NOT IN ('draft','cancelled') AND o.doc_date BETWEEN $2 AND $3 AND ($4::text[] IS NULL OR o.branch_id = ANY($4))`, [p.companyId, from, to, br])).rows
      const poIds = pos.map(o => o.id)
      const recs = (await tx.query<{ po_id: string; date: string }>(`SELECT po_id, to_char(doc_date,'YYYY-MM-DD') AS date FROM goods_receipt_order WHERE company_id=$1 AND po_id = ANY($2)`, [p.companyId, poIds])).rows
      const lines = (await tx.query<{ po_id: string; qty: string; received: string; price: string; cost: string }>(
        `SELECT l.po_id, l.qty, l.received_qty AS received, l.unit_price AS price, coalesce(nullif(c.avg_cost,0), nullif(i.std_cost,0), l.unit_price) AS cost
           FROM purchase_order_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku LEFT JOIN item_cost c ON c.company_id=l.company_id AND c.sku=l.sku
          WHERE l.company_id=$1 AND l.po_id = ANY($2)`, [p.companyId, poIds])).rows
      const ins = (await tx.query<{ supplier_id: string; lot: string; rej: string }>(
        `SELECT supplier_id, sum(lot_qty) AS lot, sum(rejected_qty) AS rej FROM qc_inspection WHERE company_id=$1 AND supplier_id IS NOT NULL AND doc_date BETWEEN $2 AND $3 AND ($4::text[] IS NULL OR branch_id = ANY($4)) GROUP BY supplier_id`,
        [p.companyId, from, to, br])).rows
      const ret = new Map((await tx.query<{ supplier_id: string; n: string }>(`SELECT supplier_id, count(*) AS n FROM purchase_return WHERE company_id=$1 AND doc_date BETWEEN $2 AND $3 AND ($4::text[] IS NULL OR branch_id = ANY($4)) GROUP BY supplier_id`,
        [p.companyId, from, to, br])).rows.map(r => [r.supplier_id, Number(r.n)]))
      const ncrs = new Map((await tx.query<{ supplier_id: string; n: string; open: string }>(`SELECT supplier_id, count(*) AS n, count(*) FILTER (WHERE status <> 'Closed') AS open FROM ncr WHERE company_id=$1 AND supplier_id IS NOT NULL AND doc_date BETWEEN $2 AND $3 AND ($4::text[] IS NULL OR branch_id = ANY($4)) GROUP BY supplier_id`,
        [p.companyId, from, to, br])).rows.map(r => [r.supplier_id, { n: Number(r.n), open: Number(r.open) }]))
      const W = SCORE_WEIGHTS
      const sups = [...new Set(pos.map(o => o.supplier_id))]
      const rows = sups.map(sid => {
        const mine = pos.filter(o => o.supplier_id === sid)
        const rr = recs.filter(r => mine.some(o => o.id === r.po_id))
        const exp = (poId: string) => mine.find(o => o.id === poId)!.expected
        const onTime = rr.length ? rr.filter(r => { const e = exp(r.po_id); return !e || daysBetween(e, r.date) <= 0 }).length / rr.length : 0
        const qi = ins.find(x => x.supplier_id === sid)
        const quality = qi && D(qi.lot).gt(0) ? 1 - Number(qi.rej) / Number(qi.lot) : null
        const due = mine.filter(o => (o.expected ?? o.date) <= to).map(o => o.id)
        const dl = lines.filter(l => due.includes(l.po_id))
        const ordered = dl.reduce((s, l) => s + Number(l.qty), 0)
        const fill = ordered ? Math.min(1, dl.reduce((s, l) => s + Number(l.received), 0) / ordered) : 1
        const ml = lines.filter(l => mine.some(o => o.id === l.po_id))
        const std = ml.reduce((s, l) => s + Number(l.qty) * Number(l.cost), 0)
        const spend = ml.reduce((s, l) => s + Number(l.qty) * Number(l.price), 0)
        const priceVar = std ? spend / std - 1 : 0
        const priceScore = Math.max(0, Math.min(1, 1 - priceVar * 5))
        const raw = onTime * W.onTime + fill * W.fill + priceScore * W.price
        const score = Math.round(quality === null ? raw / (100 - W.quality) * 100 : raw + quality * W.quality)
        const r2 = (x: number) => Math.round(x * 100) / 100
        return { supplierId: sid, name: mine[0]!.name, pos: mine.length, receipts: rr.length, onTime: r2(onTime), quality: quality === null ? null : r2(quality), fill: r2(fill), priceVar: r2(priceVar),
          returns: ret.get(sid) ?? 0, ncrs: ncrs.get(sid)?.n ?? 0, openNcrs: ncrs.get(sid)?.open ?? 0, score, grade: score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D', spend: r2(spend) }
      }).sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1))
      return { from, to, weights: W, rows }
    })
  })

  /* ======================= letters of credit and trust receipts ======================= */
  app.get('/lcs', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const br = branchesOf(p)
    return withCompany(db, p.companyId, async tx => {
      const lcs = (await tx.query<LcRow>(`SELECT ${LC_COLS} FROM letter_of_credit l JOIN party s ON s.company_id=l.company_id AND s.id=l.supplier_id
          LEFT JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id WHERE l.company_id=$1 AND ($2::text[] IS NULL OR l.branch_id = ANY($2)) ORDER BY l.doc_date DESC, l.doc_no DESC`, [p.companyId, br])).rows
      const trs = (await tx.query<{ id: string; docNo: string; date: string; lcId: string | null; lcNo: string | null; branchId: string; bankAccount: string; supplierId: string; supplierName: string; billId: string; billNo: string; amount: string; ratePct: string; days: number; dueDate: string; repaidOn: string | null; interest: string | null }>(
        `SELECT t.id, t.doc_no AS "docNo", to_char(t.doc_date,'YYYY-MM-DD') AS date, t.lc_id AS "lcId", l.doc_no AS "lcNo", t.branch_id AS "branchId", t.bank_account AS "bankAccount", t.supplier_id AS "supplierId", s.name AS "supplierName",
                t.bill_id AS "billId", b.doc_no AS "billNo", t.amount, t.rate_pct AS "ratePct", t.days, to_char(t.due_date,'YYYY-MM-DD') AS "dueDate", to_char(t.repaid_on,'YYYY-MM-DD') AS "repaidOn", t.interest
           FROM trust_receipt t JOIN party s ON s.company_id=t.company_id AND s.id=t.supplier_id LEFT JOIN letter_of_credit l ON l.company_id=t.company_id AND l.id=t.lc_id
           LEFT JOIN purchase_bill b ON b.company_id=t.company_id AND b.id=t.bill_id WHERE t.company_id=$1 AND ($2::text[] IS NULL OR t.branch_id = ANY($2)) ORDER BY t.doc_date DESC, t.doc_no DESC`, [p.companyId, br])).rows
      // open bills from the suppliers of LCs waiting for settlement, for the settle form
      const sups = [...new Set(lcs.filter(l => l.status === 'Documents received').map(l => l.supplierId))]
      // a bill over several orders names all of them (poIds), so an LC on its second order still finds it (15 Dec)
      const bills = (await tx.query<{ id: string; docNo: string; supplierId: string; supplierRef: string; poId: string | null; poIds: string[]; open: string; total: string; currency: string | null; fxRate: string | null; fxTotal: string | null }>(
        `SELECT id, doc_no AS "docNo", supplier_id AS "supplierId", supplier_invoice_no AS "supplierRef", po_id AS "poId",
                ARRAY(SELECT DISTINCT l.po_id FROM purchase_bill_line l WHERE l.company_id=purchase_bill.company_id AND l.bill_id=purchase_bill.id AND l.po_id IS NOT NULL) AS "poIds",
                total - paid AS open, total, currency, fx_rate AS "fxRate", fx_total AS "fxTotal" FROM purchase_bill
          WHERE company_id=$1 AND supplier_id = ANY($2) AND total - paid > 0.005 AND ($3::text[] IS NULL OR branch_id = ANY($3)) ORDER BY doc_date, doc_no`, [p.companyId, sups, br])).rows
      const post = can(p, 'finance', 'post')
      const t = today()
      return {
        lcs: lcs.map(l => ({ ...l, actions: lcActions(p, l) })),
        trs: trs.map(x => ({ ...x, accrued: n2(x.repaidOn ? D(x.interest ?? 0) : trInterest(D(x.amount), D(x.ratePct), daysBetween(x.date, t))), actions: !x.repaidOn && post && canBranch(p, x.branchId) ? ['repay'] : [] })),
        bills: bills.map(({ total, fxTotal, ...x }) => ({ ...x, fxOpen: x.currency && x.fxRate ? foreignOpenOf(D(x.open), D(x.fxRate), { total: D(total), fxTotal: fxTotal ? D(fxTotal) : null }).toFixed(2) : null })), canOpen: post,
      }
    })
  })

  /** Open an LC: the bank blocks the cash margin and takes its charges. Dr LC Margin, Dr Bank Charges / Cr Bank. */
  app.post('/lcs', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({
      supplierId: z.string().min(1), poId: z.string().optional(), branchId: z.string().optional(), bankAccount: z.string().min(1), bankRef: z.string().trim().max(60), currency: z.string().trim().toUpperCase().length(3),
      amountFx: dec('LC amount', 2, true), rate: dec('Exchange rate', 6, false), marginPct: dec('Cash margin %', 2, false, '100'), charges: dec('Bank charges', 2, false).optional().transform(v => v ?? D(0)),
      terms: z.enum(['sight', 'usance']), usanceDays: z.number().int().min(1).max(360).optional(), lastShipment: dateStr, expiry: dateStr, incoterm: z.string().trim().max(10).default('CFR'), port: z.string().trim().max(60).default(''),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM party WHERE company_id=$1 AND id=$2 AND kind='supplier'`, [p.companyId, b.supplierId])).rows[0]
      if (!s) throw badRequest('Choose the supplier (beneficiary).')
      await bankAccount(tx, p.companyId, b.bankAccount)
      const t = today()
      if (!b.bankRef) throw badRequest("Enter the bank's LC number.")
      if ((await tx.query(`SELECT 1 FROM letter_of_credit WHERE company_id=$1 AND lower(bank_ref)=lower($2) AND status <> 'Cancelled'`, [p.companyId, b.bankRef])).rowCount) throw conflict(`LC ${b.bankRef} is already recorded.`)
      const base = await baseCurrency(tx, p.companyId)
      const rate = b.currency === base ? D(1) : b.rate
      if (!rate.gt(0)) throw badRequest(`Enter the exchange rate: how many ${base} one unit buys.`)
      if (b.terms === 'usance' && !b.usanceDays) throw badRequest('Enter the usance days, such as 90.')
      if (b.lastShipment < t) throw badRequest('The latest shipment date is before the LC date.')
      if (b.expiry < b.lastShipment) throw badRequest('The LC must expire on or after the latest shipment date.')
      let branchId = b.branchId, poCurrency: string | null | undefined
      if (b.poId) {
        const po = (await tx.query<{ supplier_id: string; doc_no: string; branch_id: string; currency: string | null }>('SELECT supplier_id, doc_no, branch_id, currency FROM purchase_order WHERE company_id=$1 AND id=$2', [p.companyId, b.poId])).rows[0]
        if (!po || !canBranch(p, po.branch_id)) throw notFound('Purchase order')
        if (po.supplier_id !== s.id) throw badRequest(`${po.doc_no} is with another supplier.`)
        branchId = po.branch_id; poCurrency = po.currency
      }
      // the supplier's allowed currencies; the LC of an order may be in the order's own
      await requireAllowedCurrency(tx, p.companyId, s.id, b.currency === base ? null : b.currency, poCurrency)
      branchId ??= p.branches === 'all' ? (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 ORDER BY id LIMIT 1', [p.companyId])).rows[0]!.id : p.branches[0]!
      requireBranch(p, branchId)
      const amount = b.amountFx.mul(rate).toDecimalPlaces(2), margin = amount.mul(b.marginPct).div(100).toDecimalPlaces(2)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'LC', t)
      await tx.query(`INSERT INTO letter_of_credit (company_id, id, doc_no, doc_date, branch_id, bank_account, supplier_id, po_id, bank_ref, currency, amount_fx, rate, amount, margin_pct, margin, charges, terms, usance_days, last_shipment, expiry, incoterm, port, status, created_by)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,'Open',$23)`,
        [p.companyId, id, docNo, t, branchId, b.bankAccount, s.id, b.poId ?? null, b.bankRef, b.currency, b.amountFx.toFixed(2), rate.toFixed(6), amount.toFixed(2), b.marginPct.toFixed(2), margin.toFixed(2), b.charges.toFixed(2),
          b.terms, b.terms === 'usance' ? b.usanceDays : null, b.lastShipment, b.expiry, b.incoterm || 'CFR', b.port, p.userId])
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: t, branchId, sourceType: 'lc', sourceId: id, narration: `LC ${docNo} (${b.bankRef}) opened for ${s.name}: margin and bank charges`,
        lines: [{ purpose: 'lc_margin', debit: margin }, { purpose: 'bank_charges', debit: b.charges }, { account: b.bankAccount, credit: margin.plus(b.charges) }] })
      await audit(tx, p, 'open', 'letter_of_credit', id, null, { docNo, bankRef: b.bankRef, supplierId: s.id, currency: b.currency, amountFx: b.amountFx.toFixed(2), amount: amount.toFixed(2), margin: margin.toFixed(2), charges: b.charges.toFixed(2) }, req.ip)
      const lc = (await readLc(tx, p.companyId, id))!
      return { ...lc, journal: j?.docNo ?? null, actions: lcActions(p, lc) }
    })
  })

  /** The bank amended it, or it was typed wrong: its number, dates, payment terms and shipping, until the documents are in.
      The supplier, amount, margin and charges are already posted, so those stay: cancel the LC and open it again to change them. */
  app.put('/lcs/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({
      bankRef: z.string().trim().min(1, "Enter the bank's LC number.").max(60), terms: z.enum(['sight', 'usance']), usanceDays: z.number().int().min(1).max(360).optional(),
      lastShipment: dateStr, expiry: dateStr, incoterm: z.string().trim().max(10).default('CFR'), port: z.string().trim().max(60).default(''), rev: z.string().max(40),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const lc = await loadLc(tx, p, id)
      if (lc.status !== 'Open') throw conflict(`${lc.docNo} is ${lc.status.toLowerCase()}, so it can no longer change.`)
      if (lc.rev !== b.rev) throw changedSince(lc.docNo)
      if (b.terms === 'usance' && !b.usanceDays) throw badRequest('Enter the usance days, such as 90.')
      if (b.lastShipment < lc.date) throw badRequest('The latest shipment date is before the LC date.')
      if (b.expiry < b.lastShipment) throw badRequest('The LC must expire on or after the latest shipment date.')
      if ((await tx.query(`SELECT 1 FROM letter_of_credit WHERE company_id=$1 AND lower(bank_ref)=lower($2) AND status <> 'Cancelled' AND id <> $3`, [p.companyId, b.bankRef, id])).rowCount) throw conflict(`LC ${b.bankRef} is already recorded.`)
      const next = { bankRef: b.bankRef, terms: b.terms, usanceDays: b.terms === 'usance' ? b.usanceDays! : null, lastShipment: b.lastShipment, expiry: b.expiry, incoterm: b.incoterm || 'CFR', port: b.port }
      const was = Object.fromEntries(Object.keys(next).map(k => [k, lc[k as keyof typeof next]]))
      await tx.query('UPDATE letter_of_credit SET bank_ref=$3, terms=$4, usance_days=$5, last_shipment=$6, expiry=$7, incoterm=$8, port=$9 WHERE company_id=$1 AND id=$2',
        [p.companyId, id, next.bankRef, next.terms, next.usanceDays, next.lastShipment, next.expiry, next.incoterm, next.port])
      await audit(tx, p, 'update', 'letter_of_credit', id, was, next, req.ip)
      const now = (await readLc(tx, p.companyId, id))!
      return { ...now, actions: lcActions(p, now) }
    })
  })

  app.post('/lcs/:id/docs', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ note: z.string().trim().max(300).default('') }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const lc = await loadLc(tx, p, id)
      if (lc.status !== 'Open') throw conflict(`${lc.docNo} is ${lc.status.toLowerCase()}.`)
      const t = today()
      if (t > lc.expiry) throw conflict(`${lc.docNo} expired on ${lc.expiry}. Ask the bank to amend it before presenting documents.`)
      const note = b.note || 'Bill of lading, commercial invoice, packing list, certificate of origin'
      await tx.query(`UPDATE letter_of_credit SET status='Documents received', docs_on=$3, docs_note=$4, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, t, note])
      await audit(tx, p, 'docs', 'letter_of_credit', id, { status: 'Open' }, { status: 'Documents received', note }, req.ip)
      const after = (await readLc(tx, p.companyId, id))!
      return { ...after, actions: lcActions(p, after) }
    })
  })

  /** The bank pays the supplier's bill under the LC: the margin first, the rest from our account (sight) or as a trust
      receipt loan. Dr Accounts Payable / Cr LC Margin, Cr Bank or Cr Trust Receipt Loans; a margin larger than the bill comes back.
      In a foreign currency the bank pays at its rate of the day, and the bill clears at its own: the difference is an exchange gain or loss. */
  app.post('/lcs/:id/settle', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ billId: z.string().min(1), mode: z.enum(['cash', 'tr']), trDays: z.number().int().min(1).max(360).optional(), trRatePct: dec('Interest rate', 2, false, '30').optional(),
      /** the bank's rate on the day it pays; left out, the rate the LC was opened at */ rate: dec('Exchange rate', 6, true).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const lc = await loadLc(tx, p, id)
      if (lc.status === 'Settled' || lc.status === 'Cancelled') throw conflict(`${lc.docNo} is already ${lc.status.toLowerCase()}.`)
      if (lc.status === 'Open') throw conflict(`Record the shipping documents for ${lc.docNo} first.`)
      const bill = (await tx.query<{ doc_no: string; supplier_id: string; total: string; paid: string; branch_id: string; currency: string | null; fx_rate: string | null; fx_total: string | null }>('SELECT doc_no, supplier_id, total, paid, branch_id, currency, fx_rate, fx_total FROM purchase_bill WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, b.billId])).rows[0]
      if (!bill) throw badRequest('Choose the supplier bill the LC pays.')
      if (bill.supplier_id !== lc.supplierId) throw badRequest(`${bill.doc_no} is from another supplier.`)
      requireBranch(p, bill.branch_id)
      const due = D(bill.total).minus(bill.paid)
      if (!due.gt(0)) throw conflict(`${bill.doc_no} has nothing left to pay.`)
      const t = today()
      const foreign = lc.currency !== await baseCurrency(tx, p.companyId)
      const bankRate = foreign ? b.rate ?? D(lc.rate) : D(1)
      const worth = foreign ? D(lc.amountFx).mul(bankRate).toDecimalPlaces(2) : D(lc.amount)
      // settle: what comes off the bill, at the bill's own rate; pay: what the bank paid, at its rate
      let settle = Decimal.min(due, worth), pay = settle
      if (foreign && bill.currency === lc.currency && bill.fx_rate) {
        const own = { total: D(bill.total), fxTotal: bill.fx_total ? D(bill.fx_total) : null }
        const st = foreignSettle(due, D(bill.fx_rate), Decimal.min(foreignOpenOf(due, D(bill.fx_rate), own), lc.amountFx), bankRate, lc.currency, bill.doc_no, own)
        if ('error' in st) throw conflict(st.error!)
        settle = st.settle; pay = st.cash
      }
      const gain = settle.minus(pay)
      const marginUsed = Decimal.min(D(lc.margin), pay), rest = pay.minus(marginUsed), back = D(lc.margin).minus(marginUsed)
      let trId: string | null = null, trNo: string | null = null
      if (b.mode === 'tr' && rest.gt(0)) {
        const days = b.trDays ?? lc.usanceDays ?? 90, rate = b.trRatePct ?? D(0)
        trId = randomUUID(); trNo = await nextDocNo(tx, p.companyId, 'TR', t)
        await tx.query(`INSERT INTO trust_receipt (company_id, id, doc_no, doc_date, branch_id, lc_id, bank_account, supplier_id, bill_id, amount, rate_pct, days, due_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [p.companyId, trId, trNo, t, lc.branchId, lc.id, lc.bankAccount, lc.supplierId, b.billId, rest.toFixed(2), rate.toFixed(2), days, addDays(t, days), p.userId])
      }
      const paidCash = trId ? D(0) : rest
      await tx.query(`UPDATE letter_of_credit SET status='Settled', settled_on=$3, bill_id=$4, margin_used=$5, paid_cash=$6, tr_id=$7, settle_rate=$8, fx_diff=$9, version=version+1 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, t, b.billId, marginUsed.toFixed(2), paidCash.toFixed(2), trId, foreign ? bankRate.toFixed(6) : null, foreign ? gain.toFixed(2) : null])
      await tx.query('UPDATE purchase_bill SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, b.billId, settle.toFixed(2)])
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: t, branchId: bill.branch_id, sourceType: 'lc', sourceId: id,
        narration: `LC ${lc.docNo} settled: bank paid ${lc.supplierName} for ${bill.doc_no}${foreign ? ` at ${bankRate.toFixed()}` : ''}${trNo ? ` (trust receipt ${trNo})` : ''}`,
        lines: [{ purpose: 'ap', debit: settle, partyId: lc.supplierId }, { purpose: 'lc_margin', credit: marginUsed.plus(back) }, { account: lc.bankAccount, credit: paidCash }, ...(trId ? [{ purpose: 'tr_loan', credit: rest }] : []),
          { account: lc.bankAccount, debit: back }, gain.gt(0) ? { purpose: 'fx', credit: gain } : { purpose: 'fx', debit: gain.neg() }] })
      await audit(tx, p, 'settle', 'letter_of_credit', id, { status: lc.status }, { status: 'Settled', billNo: bill.doc_no, pay: pay.toFixed(2), ...(foreign ? { rate: bankRate.toFixed(), diff: gain.toFixed(2) } : {}), marginUsed: marginUsed.toFixed(2), paidCash: paidCash.toFixed(2), trNo, marginBack: back.toFixed(2) }, req.ip)
      const after = (await readLc(tx, p.companyId, id))!
      return { ...after, trNo, pay: n2(pay), journal: j?.docNo ?? null, actions: lcActions(p, after) }
    })
  })

  app.post('/lcs/:id/cancel', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ reason: z.string().trim().max(200) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const lc = await loadLc(tx, p, id)
      if (lc.status === 'Settled' || lc.status === 'Cancelled') throw conflict(`${lc.docNo} is already ${lc.status.toLowerCase()}.`)
      if (b.reason.length < 3) throw badRequest('Say why the LC is cancelled or expired unused.')
      const t = today()
      await tx.query(`UPDATE letter_of_credit SET status='Cancelled', cancelled_on=$3, cancel_reason=$4, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, t, b.reason])
      await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: t, branchId: lc.branchId, sourceType: 'lc', sourceId: id, narration: `LC ${lc.docNo} cancelled: margin returned · ${b.reason}`,
        lines: [{ account: lc.bankAccount, debit: lc.margin }, { purpose: 'lc_margin', credit: lc.margin }] })
      await audit(tx, p, 'cancel', 'letter_of_credit', id, { status: lc.status }, { status: 'Cancelled', reason: b.reason }, req.ip)
      const after = (await readLc(tx, p.companyId, id))!
      return { ...after, actions: [] }
    })
  })

  /** Repay a trust receipt loan with simple interest for the days it ran. Dr Trust Receipt Loans, Dr Interest / Cr Bank. */
  app.post('/trust-receipts/:id/repay', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ bankAccount: z.string().min(1).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const tr = (await tx.query<{ doc_no: string; date: string; branch_id: string; bank_account: string; amount: string; rate_pct: string; repaid_on: string | null; supplier_id: string }>(
        `SELECT doc_no, to_char(doc_date,'YYYY-MM-DD') AS date, branch_id, bank_account, amount, rate_pct, to_char(repaid_on,'YYYY-MM-DD') AS repaid_on, supplier_id FROM trust_receipt WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!tr || !canBranch(p, tr.branch_id)) throw notFound('Trust receipt')
      if (tr.repaid_on) throw conflict(`${tr.doc_no} was repaid on ${tr.repaid_on}.`)
      const bank = b.bankAccount ?? tr.bank_account
      await bankAccount(tx, p.companyId, bank)
      const t = today()
      const days = daysBetween(tr.date, t)
      const interest = trInterest(D(tr.amount), D(tr.rate_pct), days)
      await tx.query(`UPDATE trust_receipt SET repaid_on=$3, interest=$4, bank_account=$5 WHERE company_id=$1 AND id=$2`, [p.companyId, id, t, interest.toFixed(2), bank])
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: t, branchId: tr.branch_id, sourceType: 'trust_receipt', sourceId: id, narration: `Trust receipt ${tr.doc_no} repaid to the bank, with ${days} days' interest`,
        lines: [{ purpose: 'tr_loan', debit: tr.amount }, { purpose: 'tr_interest', debit: interest }, { account: bank, credit: D(tr.amount).plus(interest) }] })
      await audit(tx, p, 'repay', 'trust_receipt', id, null, { amount: tr.amount, interest: interest.toFixed(2), days }, req.ip)
      return { id, docNo: tr.doc_no, repaidOn: t, interest: n2(interest), days, journal: j?.docNo ?? null }
    })
  })
}
