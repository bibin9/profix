import type { Tx } from '../db.js'
import { badRequest, can, canBranch, docVisible, isScreenBased, notFound, forbidden, permsCan, screenCan, SCREEN_PATHS, type ModuleId, type Principal } from '../access.js'
import { crmVisible } from '../crmAccess.js'
import { D, Decimal } from '../money.js'
import { CHILDREN, PARENTS, loadDoc, type DocType as ChainType } from '../routes/chaindelete.js'
import { POSTING_TYPES, load as loadDraft, mayViewDraft, sourcesOf } from '../routes/postingDrafts.js'
import { canInvoiceQty, follows, readInvoice, readSO } from '../routes/sales.js'
import { billFirst, billableAhead, readPO, receivable } from '../routes/purchase.js'
import { readTransfer } from '../routes/inventory.js'
import * as proc from './engine.js'
import { CATALOG, GATES, type ApprovalRule, type Def, type DocType, type Flow } from './model.js'
import { walk, type WalkStep } from './walk.js'

/* Workflow Studio, live path: where one document stands in its process. What is done, by whom and when; what waits, and for
   whom; what comes next and who can do it. It follows the setup the document started with. It only reads.

   Each document keeps its own rule about who may open it: one the user may not open is counted ("1 document you cannot
   open"), never named, and nothing of its approval is said. No amounts are given. */

export const PROGRESS_TYPES = ['enquiry', 'quotation', 'sales_order', 'sales_invoice', 'material_request', 'rfq', 'purchase_order', 'goods_receipt', 'purchase_bill', 'transfer',
  // 26 Dec: the documents further along the way, a return asked for before it is posted, and a draft not posted yet
  'delivery_note', 'customer_receipt', 'credit_note', 'supplier_payment', 'purchase_return', 'return_request', 'draft'] as const
export type ProgressType = typeof PROGRESS_TYPES[number]
type Type = ChainType | 'transfer' | 'return_request'

export interface PathDoc { type: Type | 'draft'; draftType?: string; id: string; no: string; date: string | null; status: string; by: string; at: string | null; here: boolean }
export interface PathLevel { level: number; who: string; state: 'done' | 'waiting' | 'later' | 'stopped'; by: { name: string; actingFor: string; decision: string; reason: string; at: string }[]; since: string | null; dueAt: string | null; escalated: boolean; /** asked together with the one before it */ together: boolean }
export interface PathApproval { docNo: string; rule: string; reasons: string[]; status: string; sentBy: string; sentAt: string; levels: PathLevel[] }
export interface PathStep { id: string; label: string
  /** done; part: some of it is done; now: this can be done now; waiting: it waits for approval; later; passed: this sale or purchase went on without it; off, not_needed: as the setup says; stopped: cancelled or lost */
  state: 'done' | 'part' | 'now' | 'waiting' | 'later' | 'passed' | 'off' | 'not_needed' | 'stopped'
  optional: boolean; docs: PathDoc[]; hidden: number; left: { what: 'deliver' | 'invoice' | 'receive' | 'bill'; qty: string } | null
  who: string[]; more: number; approvals: PathApproval[]; /** the approval this step will most likely need */ expects: { rule: string; who: string[] } | null; moves: string | null }
export interface Progress { docNo: string; flow: Flow; order: string | null; setup: { scope: string; versionNo: number }[]; stopped: boolean; finished: boolean; steps: PathStep[] }

/** A return request and a draft are of a sale or of a purchase: each says so itself. */
const FLOW_OF: Record<Exclude<ProgressType, 'return_request' | 'draft'>, Flow> = { enquiry: 'sales', quotation: 'sales', sales_order: 'sales', sales_invoice: 'sales', material_request: 'purchase', rfq: 'purchase', purchase_order: 'purchase', goods_receipt: 'purchase', purchase_bill: 'purchase', transfer: 'transfer',
  delivery_note: 'sales', customer_receipt: 'sales', credit_note: 'sales', supplier_payment: 'purchase', purchase_return: 'purchase' }
const STEP_OF: Partial<Record<Type, string>> = { enquiry: 'enquiry', quotation: 'quotation', sales_order: 'sales_order', delivery_note: 'delivery_note', sales_invoice: 'invoice', delivery_receipt: 'delivery_receipt', customer_receipt: 'payment', credit_note: 'sales_return',
  material_request: 'material_request', rfq: 'rfq', purchase_order: 'purchase_order', goods_receipt: 'goods_receipt', purchase_bill: 'bill', supplier_payment: 'payment', purchase_return: 'purchase_return' }
/** Who may open each document, as its own route says: any of the modules, and the screen for a role given screen by screen. */
const OPEN: Record<Exclude<Type, 'return_request'>, { modules: ModuleId[]; path: string }> = {
  enquiry: { modules: ['sales', 'crm'], path: 'enquiries' }, quotation: { modules: ['sales', 'finance'], path: 'quotations' }, deal: { modules: ['crm'], path: 'deals' }, sales_order: { modules: ['sales', 'finance'], path: 'sales-orders' },
  delivery_note: { modules: ['sales', 'finance'], path: 'delivery-notes' }, sales_invoice: { modules: ['sales', 'finance'], path: 'sales-invoices' }, delivery_receipt: { modules: ['sales', 'finance'], path: 'sales-invoices' },
  customer_receipt: { modules: ['finance'], path: 'customer-receipts' }, credit_note: { modules: ['sales', 'finance'], path: 'credit-notes' },
  material_request: { modules: ['procurement', 'inventory'], path: 'material-requests' }, rfq: { modules: ['procurement'], path: 'rfqs' }, purchase_order: { modules: ['procurement'], path: 'purchase-orders' }, goods_receipt: { modules: ['procurement'], path: 'goods-receipts' },
  purchase_bill: { modules: ['finance'], path: 'purchase-bills' }, supplier_payment: { modules: ['finance'], path: 'supplier-payments' }, purchase_return: { modules: ['procurement'], path: 'purchase-returns' },
  transfer: { modules: ['inventory'], path: 'transfers' },
}
export function mayOpen(p: Principal, type: Exclude<Type, 'return_request'>): boolean {
  const o = OPEN[type], screen = SCREEN_PATHS[o.path]?.screen
  if (isScreenBased(p.perms) && screen) return screenCan(p.perms, screen, 'view')
  return o.modules.some(m => can(p, m, 'view'))
}
const WH_BRANCH = (col: string) => `(SELECT w.branch_id FROM warehouse w WHERE w.company_id=x.company_id AND w.id=x.${col})`
const CREATED = { by: 'x.created_by', at: 'x.created_at' }, POSTED = { by: 'x.posted_by', at: 'x.posted_at' }, NO_TIME = { by: 'x.created_by', at: 'NULL::timestamptz' }
/** Where each document belongs, and who made it and when. */
const FACTS: Record<ChainType, { branch: string; by: string; at: string }> = {
  enquiry: { branch: 'NULL', ...CREATED }, deal: { branch: 'NULL', by: 'NULL', at: 'NULL::timestamptz' }, quotation: { branch: 'x.branch_id', ...NO_TIME }, sales_order: { branch: 'x.branch_id', ...NO_TIME },
  delivery_note: { branch: WH_BRANCH('wh'), ...POSTED }, sales_invoice: { branch: 'x.branch_id', ...POSTED }, delivery_receipt: { branch: '(SELECT v.branch_id FROM sales_invoice v WHERE v.company_id=x.company_id AND v.id=x.invoice_id)', ...POSTED },
  customer_receipt: { branch: 'x.branch_id', ...POSTED }, credit_note: { branch: 'x.branch_id', ...POSTED }, material_request: { branch: 'x.branch_id', by: 'x.requested_by', at: 'x.created_at' }, rfq: { branch: 'x.branch_id', ...CREATED },
  purchase_order: { branch: 'x.branch_id', ...CREATED }, goods_receipt: { branch: WH_BRANCH('wh'), ...POSTED }, purchase_bill: { branch: 'x.branch_id', ...POSTED }, supplier_payment: { branch: 'x.branch_id', ...POSTED }, purchase_return: { branch: 'x.branch_id', ...POSTED },
}

interface Node { type: Type; id: string; no: string; date: string | null; status: string; branches: (string | null)[]; by: string | null; at: Date | null; open: boolean }
const MAX = 200

/** The documents of this one process: up to the order (or orders) it came from, then down from there. A receipt that also pays
 *  other invoices does not bring those in. */
async function family(tx: Tx, p: Principal, starts: [ChainType, string][]): Promise<Node[]> {
  const found = new Map<string, ChainType>(), take = async (from: [ChainType, string][], links: typeof CHILDREN) => {
    const queue = [...from]
    while (queue.length) {
      const [t, x] = queue.shift()!
      for (const l of links) if (l.from === t && l.to !== 'deal') for (const r of (await tx.query<{ id: string }>(l.sql, [p.companyId, x])).rows)
        if (r.id && !found.has(r.id) && found.size < MAX) { found.set(r.id, l.to); queue.push([l.to, r.id]) }
    }
  }
  for (const [t, x] of starts) found.set(x, t)
  await take(starts, PARENTS)
  await take([...found].map(([x, t]) => [t, x]), CHILDREN)
  const out: Node[] = []
  for (const [x, t] of found) {
    const d = await loadDoc(tx, p.companyId, t, x)
    if (!d) continue
    const f = FACTS[t], table = GATES_TABLE[t], r = (await tx.query<{ branch: string | null; by: string | null; at: Date | null }>(`SELECT ${f.branch} AS branch, ${f.by} AS by, ${f.at} AS at FROM ${table} x WHERE x.company_id=$1 AND x.id=$2`, [p.companyId, x])).rows[0]!
    if (!r.at) r.at = (await tx.query<{ at: Date }>('SELECT at FROM audit_log WHERE company_id=$1 AND entity=$2 AND entity_id=$3 ORDER BY id LIMIT 1', [p.companyId, table, x])).rows[0]?.at ?? null
    const open = mayOpen(p, t) && (!r.branch || canBranch(p, r.branch)) && (t !== 'enquiry' && t !== 'deal' || await crmVisible(tx, p, t, x)) && (t !== 'sales_invoice' && t !== 'purchase_bill' || await docVisible(tx, p, t, x))
    out.push({ type: t, id: x, no: d.no, date: d.date, status: d.status, branches: [r.branch], by: r.by, at: r.at, open })
  }
  // a receipt or payment taken back with a reversal settles nothing any more
  const money = out.filter(d => d.type === 'customer_receipt' || d.type === 'supplier_payment')
  if (money.length) { const back = new Set((await tx.query<{ id: string }>('SELECT source_id AS id FROM settlement_reversal WHERE company_id=$1 AND source_id = ANY($2)', [p.companyId, money.map(d => d.id)])).rows.map(r => r.id)); for (const d of money) if (back.has(d.id)) d.status = 'reversed' }
  return out.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.no.localeCompare(b.no))
}

interface ReturnRow { id: string; doc_no: string; kind: 'sales' | 'purchase'; date: string; status: string; branch_id: string; payload: unknown; posted_docs: { type: string; id: string }[]; created_by: string | null; created_at: Date }
const RETURN_COLS = `id, doc_no, kind, to_char(doc_date,'YYYY-MM-DD') AS date, status, branch_id, payload, posted_docs, created_by, created_at`
const mayOpenReturn = (p: Principal, kind: ReturnRow['kind']) => mayOpen(p, kind === 'sales' ? 'credit_note' : 'purchase_return')
/** What a return request is on: the invoices or orders it gives back from, and what it posted. */
const onWhat = (r: ReturnRow) => [...sourcesOf('', r.payload), ...(r.posted_docs ?? []).map(d => d.id)]
/** The return requests on these documents, asked for before a return is posted. */
async function returnRequests(tx: Tx, p: Principal, kind: ReturnRow['kind'], nodes: Node[], own?: ReturnRow): Promise<Node[]> {
  const ids = nodes.map(d => d.id)
  const rows = ids.length ? (await tx.query<ReturnRow>(`SELECT ${RETURN_COLS} FROM return_request r WHERE company_id=$1 AND kind=$2 AND EXISTS (SELECT 1 FROM unnest($3::text[]) x WHERE strpos(r.payload::text || r.posted_docs::text, x) > 0) ORDER BY created_at LIMIT 100`, [p.companyId, kind, ids])).rows.filter(r => onWhat(r).some(x => ids.includes(x))) : []
  if (own && !rows.some(r => r.id === own.id)) rows.push(own)
  return rows.map(r => ({ type: 'return_request' as const, id: r.id, no: r.doc_no, date: r.date, status: r.status, branches: [r.branch_id], by: r.created_by, at: r.created_at, open: mayOpenReturn(p, r.kind) && canBranch(p, r.branch_id) }))
}
/** The documents these ids are of; anything else a draft is made from (a project, a service call) is not part of a sale or a purchase here. */
async function typesOf(tx: Tx, companyId: string, ids: string[]): Promise<[ChainType, string][]> {
  const of = ['sales_order', 'sales_invoice', 'delivery_note', 'purchase_order', 'goods_receipt', 'purchase_bill', 'credit_note', 'purchase_return'] as const
  if (!ids.length) return []
  return (await tx.query<{ type: ChainType; id: string }>(of.map(t => `SELECT '${t}' AS type, id FROM ${GATES_TABLE[t]} WHERE company_id=$1 AND id = ANY($2)`).join(' UNION ALL '), [companyId, ids])).rows.map(r => [r.type, r.id])
}
const GATES_TABLE: Record<ChainType, string> = { enquiry: 'enquiry', deal: 'deal', quotation: 'quotation', sales_order: 'sales_order', delivery_note: 'delivery_note', sales_invoice: 'sales_invoice', delivery_receipt: 'delivery_receipt', customer_receipt: 'customer_receipt', credit_note: 'credit_note',
  material_request: 'material_request', rfq: 'rfq', purchase_order: 'purchase_order', goods_receipt: 'goods_receipt', purchase_bill: 'purchase_bill', supplier_payment: 'supplier_payment', purchase_return: 'purchase_return' }

/** How far the goods and the money of the process are: what is left on each step, and whether it can be done now. */
interface Left { left: Partial<Record<string, { what: 'deliver' | 'invoice' | 'receive' | 'bill'; qty: Decimal }>>; now: Set<string>; services: boolean; /** a bill with no order and no goods receipt: an expense, or goods taken in on the bill */ noGoods?: boolean; /** nothing more is to come on these */ order: string | null; unpaid: boolean }
const plus = (xs: (Decimal | string | number)[]) => xs.reduce<Decimal>((s, x) => s.plus(x), D(0))

async function salesLeft(tx: Tx, p: Principal, nodes: Node[], def: Def): Promise<Left> {
  const now = new Set<string>(), left: Left['left'] = {}, orders = nodes.filter(d => d.type === 'sales_order'), invoices = nodes.filter(d => d.type === 'sales_invoice')
  const sos = (await Promise.all(orders.map(o => readSO(tx, p.companyId, o.id)))).filter(x => x !== null), invs = (await Promise.all(invoices.map(o => readInvoice(tx, p.companyId, o.id)))).filter(x => x !== null)
  const live = sos.filter(o => o.status === 'confirmed' || o.status === 'partly_invoiced')
  const f = sos[0] ? follows(sos[0]) : null, order = f?.[0] ?? (invs[0]?.payFirst ? 'pay_first' : def.rules.saleOrder?.[0] ?? null)
  const unpaid = invs.some(v => D(v.outstanding).gt(0))
  const stockLeft = plus(live.flatMap(o => o.lines.filter(l => l.kind === 'stock').map(l => l.toDeliver))), owed = plus(invs.flatMap(v => v.lines.map(l => l.toDeliver)))
  const toDeliver = stockLeft.plus(owed), toInvoice = plus(live.flatMap(o => o.lines.map(l => canInvoiceQty(l)))), still = plus(live.flatMap(o => o.lines.map(l => Decimal.max(D(l.qty).minus(l.invoiced), 0))))
  if (toDeliver.gt(0)) left.delivery_note = { what: 'deliver', qty: toDeliver }
  if (still.gt(0)) left.invoice = { what: 'invoice', qty: still }
  if (stockLeft.gt(0) && live.some(o => follows(o).some(x => x === 'delivery_first' || x === 'together')) || owed.gt(0) && invs.some(v => v.lines.some(l => D(l.toDeliver).gt(0)) && !(v.payFirst && D(v.outstanding).gt(0)))) now.add('delivery_note')
  if (toInvoice.gt(0) || stockLeft.gt(0) && live.some(o => follows(o)[0] === 'together')) now.add('invoice')
  if (unpaid) now.add('payment')
  if (nodes.some(d => d.type === 'quotation' && ['draft', 'ready', 'sent'].includes(d.status))) now.add('quotation')
  if (sos.some(o => o.status === 'draft') || !sos.length && !invs.length && nodes.some(d => d.type === 'quotation' && d.status === 'accepted')) now.add('sales_order')
  if (nodes.length && !nodes.some(d => d.type !== 'enquiry')) now.add(nodes.some(d => d.type === 'enquiry' && d.status === 'Draft') ? 'enquiry' : 'quotation')
  const lines = [...sos.flatMap(o => o.lines.map(l => l.kind === 'stock')), ...(sos.length ? [] : invs.flatMap(v => v.lines.map(l => l.stock)))]
  return { left, now, services: lines.length > 0 && lines.every(x => !x), order, unpaid }
}
async function purchaseLeft(tx: Tx, p: Principal, nodes: Node[], def: Def): Promise<Left> {
  const now = new Set<string>(), left: Left['left'] = {}, pos = (await Promise.all(nodes.filter(d => d.type === 'purchase_order').map(o => readPO(tx, p.companyId, o.id)))).filter(x => x !== null)
  const live = pos.filter(o => o.status === 'open' || o.status === 'partly_received')
  const bills = nodes.filter(d => d.type === 'purchase_bill').map(d => d.id), unpaid = bills.length > 0 && (await tx.query('SELECT 1 FROM purchase_bill WHERE company_id=$1 AND id = ANY($2) AND paid < total LIMIT 1', [p.companyId, bills])).rows.length > 0
  const due = plus(live.flatMap(o => o.lines.map(l => D(l.toReceive)))), can = plus(live.flatMap(o => o.lines.map(l => receivable(o, l))))
  const received = plus(pos.flatMap(o => o.lines.map(l => Decimal.max(D(l.toBill), 0)))), ahead = plus(live.flatMap(o => o.lines.map(l => billableAhead(o, l, false)))), still = received.plus(plus(live.flatMap(o => o.lines.map(l => Decimal.max(D(l.toReceive).minus(l.transitQty ?? 0), 0)))))
  if (due.gt(0)) left.goods_receipt = { what: 'receive', qty: due }
  // goods received without an order are billed from their receipt
  const alone = nodes.filter(d => d.type === 'goods_receipt').map(d => d.id), loose = pos.length || !alone.length ? D(0)
    : D((await tx.query<{ q: string }>(`SELECT COALESCE(sum(GREATEST(l.qty - COALESCE((SELECT sum(b.qty) FROM purchase_bill_line b WHERE b.company_id=l.company_id AND b.receipt_id=l.receipt_id AND b.receipt_line_no=l.line_no), 0), 0)), 0) AS q FROM goods_receipt_line l WHERE l.company_id=$1 AND l.receipt_id = ANY($2)`, [p.companyId, alone])).rows[0]!.q)
  if (still.plus(loose).gt(0)) left.bill = { what: 'bill', qty: still.plus(loose) }
  if (can.gt(0)) now.add('goods_receipt')
  if (received.plus(ahead).plus(loose).gt(0)) now.add('bill')
  if (unpaid) now.add('payment')
  const mr = nodes.find(d => d.type === 'material_request'), rfq = nodes.find(d => d.type === 'rfq')
  if (pos.some(o => o.status === 'draft')) now.add('purchase_order')
  else if (!pos.length && !bills.length && !alone.length && (mr || rfq)) now.add(rfq ? rfq.status === 'Awarded' ? 'purchase_order' : 'rfq' : mr && !['Approved', 'Partly fulfilled', 'Fulfilled'].includes(mr.status) ? 'material_request' : 'purchase_order')
  return { left, now, services: false, noGoods: !pos.length && !alone.length && bills.length > 0, order: pos[0] ? billFirst(pos[0]) && !pos[0].buyOrder!.includes('receipt_first') ? 'bill_first' : pos[0].buyOrder?.[0] ?? 'receipt_first' : def.rules.buyOrder?.[0] ?? null, unpaid }
}

/** The approvals of these documents (or of the drafts they were posted from), the latest last, with every level. */
async function trail(tx: Tx, companyId: string, ids: string[], n: proc.Names): Promise<Map<string, PathApproval[]>> {
  const out = new Map<string, PathApproval[]>()
  if (!ids.length) return out
  const reqs = (await tx.query<proc.Req>(`SELECT * FROM approval_request WHERE company_id=$1 AND doc_id = ANY($2) AND status NOT IN ('cancelled','withdrawn') ORDER BY requested_at`, [companyId, ids])).rows
  if (!reqs.length) return out
  const steps = (await tx.query<proc.Step>('SELECT request_id, level_no, approver_id, acting_for, decision, reason, at FROM approval_step WHERE company_id=$1 AND request_id = ANY($2) ORDER BY at', [companyId, reqs.map(r => r.id)])).rows
  const name = (id: string | null) => (id && n.users.get(id)?.name) || ''
  for (const r of reqs) {
    const open = r.status === 'pending' ? new Map(proc.sidesOf(r).map(s => [s.current_level, s])) : new Map<number, proc.Side>()
    const levels = r.rule.levels.map((l, i): PathLevel => {
      const no = i + 1, side = open.get(no), by = steps.filter(s => s.request_id === r.id && s.level_no === no)
      const due = side ? proc.lateAt(side, n) : null
      const state = side ? side.done ? 'done' : 'waiting' : by.some(s => s.decision === 'rejected' || s.decision === 'sent_back') ? 'stopped' : r.status === 'approved' || by.some(s => s.decision === 'approved') ? 'done' : 'later'
      return { level: no, who: side && !side.done ? proc.waitName(side, n, steps) : proc.levelName(l, n, side ?? { branch_id: r.branch_id, requested_by: r.requested_by }), state, together: !!l.with && i > 0, escalated: !!side && !side.done && side.escalated, since: side && !side.done ? new Date(side.level_started_at).toISOString() : null, dueAt: due?.toISOString() ?? null,
        by: by.map(s => ({ name: name(s.approver_id), actingFor: name(s.acting_for), decision: s.decision, reason: s.reason, at: new Date(s.at).toISOString() })) }
    })
    const list = out.get(r.doc_id) ?? []
    list.push({ docNo: r.doc_no, rule: r.rule.name, reasons: r.reasons, status: r.status, sentBy: name(r.requested_by), sentAt: new Date(r.requested_at).toISOString(), levels })
    out.set(r.doc_id, list)
  }
  return out
}

/** A purchase request has an approval of its own, outside the rules: anyone who buys for its branch, and never the person who asked (the Owner may). */
async function requestTrail(tx: Tx, companyId: string, ids: string[], n: proc.Names, out: Map<string, PathApproval[]>): Promise<void> {
  if (!ids.length) return
  const rows = (await tx.query<{ id: string; doc_no: string; status: string; branch_id: string; requested_by: string; decided_by: string | null; decided_at: Date | null; decide_note: string | null; sent_at: Date }>(
    `SELECT x.id, x.doc_no, x.status, x.branch_id, x.requested_by, x.decided_by, x.decided_at, x.decide_note, COALESCE((SELECT max(a.at) FROM audit_log a WHERE a.company_id=x.company_id AND a.entity='material_request' AND a.entity_id=x.id AND a.action='submit'), x.created_at) AS sent_at
       FROM material_request x WHERE x.company_id=$1 AND x.id = ANY($2) AND x.status IN ('Awaiting approval','Approved','Rejected','Partly fulfilled','Fulfilled')`, [companyId, ids])).rows
  for (const r of rows) {
    const waits = r.status === 'Awaiting approval', no = r.status === 'Rejected'
    if (!waits && !r.decided_by) continue
    const may = [...n.users].filter(([id, u]) => u.active && (u.allBranches || u.branches.includes(r.branch_id)) && permsCan(n.roles.get(u.roleId)?.perms ?? {}, 'procurement', 'create') && (id !== r.requested_by || u.roleId === 'owner')).map(([, u]) => u.name)
    const name = (id: string | null) => (id && n.users.get(id)?.name) || '', sentAt = new Date(r.sent_at).toISOString()
    // after the approvals of the rules, when it had any
    out.set(r.id, [...out.get(r.id) ?? [], { docNo: r.doc_no, rule: '', reasons: [], status: waits ? 'pending' : no ? 'rejected' : 'approved', sentBy: name(r.requested_by), sentAt, levels: [{ level: 1, who: waits ? may.slice(0, 4).join(', ') : name(r.decided_by), state: waits ? 'waiting' : no ? 'stopped' : 'done',
      by: waits ? [] : [{ name: name(r.decided_by), actingFor: '', decision: no ? 'rejected' : 'approved', reason: r.decide_note ?? '', at: new Date(r.decided_at ?? r.sent_at).toISOString() }], since: waits ? sentAt : null, dueAt: null, escalated: false, together: false }] }])
  }
}

interface DraftRow { id: string; doc_type: string; draft_no: string; path: string; payload: unknown; status: string; branch_id: string | null; created_by: string | null; created_at: Date; doc_date: string | null; submitted_doc_id: string | null }
/** Drafts made from these documents and not posted yet, and the drafts the posted ones came from (their approval hangs on those). */
async function drafts(tx: Tx, companyId: string, ids: string[]): Promise<DraftRow[]> {
  const rows = (await tx.query<DraftRow>(`SELECT id, doc_type, draft_no, path, payload, status, branch_id, created_by, created_at, to_char(doc_date,'YYYY-MM-DD') AS doc_date, submitted_doc_id FROM posting_draft d
      WHERE company_id=$1 AND (submitted_doc_id = ANY($2) OR (status IN ('draft','submitting') AND EXISTS (SELECT 1 FROM unnest($2::text[]) x WHERE strpos(d.path || d.payload::text, x) > 0))) ORDER BY created_at LIMIT 200`, [companyId, ids])).rows
  return rows.filter(r => r.submitted_doc_id ? ids.includes(r.submitted_doc_id) : sourcesOf(r.path, r.payload).some(x => ids.includes(x)))
}

/** The rule each step would wait for, for a document like this one. */
function holdsOf(def: Def, flow: Flow, facts: proc.Facts, n: proc.Names): { step: string; rule: ApprovalRule | null }[] {
  return CATALOG[flow].steps.filter(s => s.gate).map(s => ({ step: s.id, rule: def.approvals.filter(r => r.active && r.gate === GATES[s.gate!].gate).find(r => proc.ruleHolds(r, facts).ok)
    ?? (s.gate === 'sales_order' && def.rules.creditLimit === 'approval' && facts.overCreditLimit ? proc.creditRule(n) : null) }))
}

export async function progress(tx: Tx, p: Principal, type: ProgressType, id: string): Promise<Progress> {
  const dr = type === 'draft' ? await loadDraft(tx, p, id) : null, kind = dr ? POSTING_TYPES[dr.doc_type] : undefined
  // a draft that was posted: where the document it became stands
  if (dr?.submitted_doc_id && kind?.attach && PROGRESS_TYPES.some(x => x === kind.attach)) return progress(tx, p, kind.attach as ProgressType, dr.submitted_doc_id)
  const rr = type === 'return_request' ? (await tx.query<ReturnRow>(`SELECT ${RETURN_COLS} FROM return_request WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0] : undefined
  if (type === 'return_request' && (!rr || !mayOpenReturn(p, rr.kind) || !canBranch(p, rr.branch_id))) throw notFound('Return request')
  const flow = type === 'draft' ? kind!.flow : type === 'return_request' ? rr!.kind : FLOW_OF[type]
  if (flow !== 'sales' && flow !== 'purchase' && flow !== 'transfer') throw badRequest('This document has no steps to follow.')
  if (type !== 'draft' && type !== 'return_request' && !mayOpen(p, type)) throw forbidden('Your role cannot open this document.')
  const t = type === 'transfer' ? await readTransfer(tx, p.companyId, id) : null
  const nodes: Node[] = type === 'draft' || type === 'return_request' ? await family(tx, p, await typesOf(tx, p.companyId, dr ? sourcesOf(dr.path, dr.payload) : onWhat(rr!)))
    : type !== 'transfer' ? await family(tx, p, [[type, id]]) : !t ? [] : [{ type: 'transfer', id, no: t.docNo, date: String(t.date).slice(0, 10), status: t.status, branches: [t.fromBranch, t.toBranch], by: t.createdBy ?? null, at: null, open: canBranch(p, t.fromBranch) || canBranch(p, t.toBranch) }]
  if (flow !== 'transfer') nodes.push(...await returnRequests(tx, p, flow, nodes, rr))
  // a draft is no document yet: it stands on its step among the drafts
  const here = dr ? { type: null, no: dr.draft_no, branches: [dr.branch_id], by: dr.created_by, open: true } : nodes.find(d => d.id === id)
  if (!here?.open) throw notFound('Document')
  const n = await proc.names(tx, p.companyId), name = (x: string | null) => (x && n.users.get(x)?.name) || ''

  // the setup this process started with: that of its order, else of its quotation, else the one in force for its branch
  const rank: Type[] = ['sales_order', 'purchase_order', 'transfer', 'quotation'], root = rank.flatMap(r => nodes.filter(d => d.type === r))[0]
  const branchId = (root ?? here).branches.find(b => !!b) ?? (p.branches === 'all' ? [...n.branches.keys()][0] : p.branches[0]) ?? ''
  const snap = root ? await proc.snapshotOf(tx, p.companyId, root.type as DocType, root.id) : null
  const ctx = await proc.loadCtx(tx, p.companyId), eff = proc.effective(ctx, flow, branchId, null)
  const def = (root ? await proc.docDef(tx, p.companyId, root.type as DocType, root.id) : null) ?? eff.def
  const setup = snap ? (await tx.query<{ sources: { scope: string; versionNo: number }[] }>('SELECT sources FROM process_snapshot WHERE company_id=$1 AND id=$2', [p.companyId, snap])).rows[0]?.sources ?? [] : root ? [] : eff.sources

  let facts: proc.Facts = { amount: 0, maxDiscountPct: 0, minMarginPct: null, overCreditLimit: false, categories: [], branchId, serviceOnly: false, cashSale: false }, holds: { step: string; rule: ApprovalRule | null }[] = []
  if (root) {
    const row = (await proc.docRows(tx, p.companyId, root.type as DocType, [root.id])).get(root.id)
    if (row && def.approvals.length) { facts = await proc.factsOf(tx, p.companyId, root.type as DocType, row, true, proc.usesOf(def.approvals), row.createdBy ?? undefined); await proc.addTotals(tx, p.companyId, root.type as DocType, row, def.approvals, facts); holds = holdsOf(def, flow, facts, n) }
  }
  const left: Left = flow === 'sales' ? await salesLeft(tx, p, nodes, def) : flow === 'purchase' ? await purchaseLeft(tx, p, nodes, def) : { left: {}, now: new Set(), services: false, order: null, unpaid: false }
  if (nodes.some(d => d.type === 'return_request' && d.status === 'draft')) left.now.add(`${flow}_return_request`)
  if (t) {
    const inTransit = plus(t.lines.map(l => (l as { inTransit?: string }).inTransit ?? 0)), sent = ['dispatched', 'partly_received', 'received'].includes(t.status)
    // a transfer saved here is ready to go out; one asked for by the other branch, or held for approval, is not yet
    const asking = t.kind === 'request' && t.fromBranch !== t.toBranch && ['draft', 'requested'].includes(t.status)
    const last = (await tx.query<{ status: string }>(`SELECT status FROM approval_request WHERE company_id=$1 AND doc_type='transfer' AND doc_id=$2 ORDER BY requested_at DESC LIMIT 1`, [p.companyId, id])).rows[0]?.status
    if (asking || t.status === 'draft' && last !== 'approved' && holds.some(h => h.step === 'transfer' && h.rule)) left.now.add('transfer')
    else if (['draft', 'approved', 'part_approved'].includes(t.status)) left.now.add('dispatch')
    if (sent && inTransit.gt(0)) { left.now.add('receive'); left.left.receive = { what: 'receive', qty: inTransit } }
  }
  const way = walk({ flow, def: left.order ? { ...def, rules: { ...def.rules, ...(flow === 'sales' ? { saleOrder: [left.order] as Def['rules']['saleOrder'] } : flow === 'purchase' ? { buyOrder: [left.order] as Def['rules']['buyOrder'] } : {}) } } : def,
    facts: { ...facts, serviceOnly: left.services }, n, branchId, ...(root?.by ? { makerId: root.by } : {}), holds, skipped: new Map() })

  if (dr && !nodes.length && kind!.step === 'bill') left.noGoods = true
  const own = await drafts(tx, p.companyId, nodes.map(d => d.id)), openIds = nodes.filter(d => d.open).map(d => d.id)
  if (dr && !own.some(d => d.id === id)) own.push(dr)
  const seen = own.filter(d => d.id === id || (d.submitted_doc_id ? openIds.includes(d.submitted_doc_id) : POSTING_TYPES[d.doc_type] && mayViewDraft(p, d) && (!d.branch_id || canBranch(p, d.branch_id))))
  const asked = await trail(tx, p.companyId, [...openIds, ...seen.map(d => d.id)], n)
  await requestTrail(tx, p.companyId, nodes.filter(d => d.type === 'material_request' && d.open).map(d => d.id), n, asked)
  const pendingHidden = new Set((await tx.query<{ doc_id: string }>(`SELECT doc_id FROM approval_request WHERE company_id=$1 AND status='pending' AND doc_id = ANY($2)`, [p.companyId, [...nodes.map(d => d.id), ...own.map(d => d.id)]])).rows.map(r => r.doc_id))
  const events = t ? (await tx.query<{ action: string; user_id: string | null; at: Date }>(`SELECT action, user_id, at FROM audit_log WHERE company_id=$1 AND entity='transfer' AND entity_id=$2 ORDER BY id`, [p.companyId, id])).rows : []

  const CANCELLED = ['cancelled', 'lost', 'Lost', 'Cancelled', 'rejected', 'Rejected']
  const main = nodes.filter(d => d.type === (root?.type ?? here.type)), stopped = main.length > 0 && main.every(d => CANCELLED.includes(d.status))
  const stepOf = (w: WalkStep): PathStep | null => {
    const mineNodes = t ? [] : nodes.filter(d => (d.type === 'return_request' ? w.id === `${flow}_return_request` : STEP_OF[d.type] === w.id)), waiting = own.filter(d => !d.submitted_doc_id && POSTING_TYPES[d.doc_type]?.flow === flow && POSTING_TYPES[d.doc_type]?.step === w.id)
    let docs: PathDoc[] = mineNodes.filter(d => d.open).map(d => ({ type: d.type, id: d.id, no: d.no, date: d.date, status: d.status, by: name(d.by), at: d.at?.toISOString() ?? null, here: d.id === id }))
    docs.push(...waiting.filter(d => seen.includes(d)).map(d => ({ type: 'draft' as const, draftType: d.doc_type, id: d.id, no: d.draft_no, date: d.doc_date, status: 'draft', by: name(d.created_by), at: d.created_at.toISOString(), here: d.id === id })))
    const hidden = mineNodes.filter(d => !d.open).length + waiting.filter(d => !seen.includes(d)).length
    let done = mineNodes.some(d => !CANCELLED.includes(d.status) && !['draft', 'Draft', 'ready', 'sent', 'Open', 'Awaiting approval', 'reversed'].includes(d.status)) || w.id === 'enquiry' && mineNodes.some(d => d.status === 'Open') && !left.now.has('enquiry')
    if (t) {
      const ev = (re: RegExp) => events.filter(e => re.test(e.action)), row = (e: typeof events[number]): PathDoc => ({ type: 'transfer', id, no: t.docNo, date: null, status: e.action, by: name(e.user_id), at: e.at.toISOString(), here: true })
      const sent = ['dispatched', 'partly_received', 'received'].includes(t.status)
      docs = w.id === 'transfer' ? [{ ...row({ action: t.status, user_id: t.createdBy ?? null, at: events[0]?.at ?? new Date(0) }), at: events[0]?.at.toISOString() ?? null, date: String(t.date).slice(0, 10) }] : w.id === 'dispatch' ? ev(/^dispatch/).map(row) : ev(/^receive/).map(row)
      done = w.id === 'transfer' ? !left.now.has('transfer') && !CANCELLED.includes(t.status) : w.id === 'dispatch' ? sent : t.status === 'received' || t.status === 'partly_received'
    }
    if (w.state === 'aside' && !docs.length && !hidden) return null
    const ids = [...mineNodes.map(d => d.id), ...waiting.map(d => d.id), ...(t && w.id === 'transfer' ? [id] : [])], wait = ids.some(x => pendingHidden.has(x)) || mineNodes.some(d => d.type === 'material_request' && d.status === 'Awaiting approval')
    const from = own.filter(d => d.submitted_doc_id && mineNodes.some(m => m.id === d.submitted_doc_id)).map(d => d.id)
    const approvals = [...ids, ...from].flatMap(x => asked.get(x) ?? []).sort((a, b) => a.sentAt.localeCompare(b.sentAt))
    const lft = left.left[w.id], now = left.now.has(w.id) || waiting.length > 0
    const state: PathStep['state'] = wait ? 'waiting' : mineNodes.length > 0 && mineNodes.every(d => CANCELLED.includes(d.status)) || t && w.id === 'transfer' && CANCELLED.includes(t.status) ? 'stopped' : done ? (lft || w.id === 'payment' && (left.unpaid || !!left.left.invoice || !!left.left.bill) ? 'part' : 'done')
      : w.state === 'off' ? 'off' : w.state === 'not_needed' || w.id === 'goods_receipt' && left.noGoods ? 'not_needed' : now && !stopped ? 'now' : 'later'
    const active = !stopped && (now || state === 'waiting' || state === 'part' && now)
    const expect = !approvals.length && state !== 'done' && state !== 'off' && !stopped ? holds.find(h => h.step === w.id)?.rule ?? null : null
    return { id: w.id, label: w.id.endsWith('_return_request') ? 'Return request' : w.label, state, optional: w.state === 'optional', docs, hidden, left: lft && !stopped ? { what: lft.what, qty: lft.qty.toString() } : null, who: active ? w.who : [], more: active ? w.more : 0, approvals,
      expects: expect ? { rule: expect.name, who: w.levels.map(l => l.people.join(', ')).filter(Boolean) } : null, moves: w.moves }
  }
  const steps = way.steps.map(stepOf).filter(s => s !== null)
  // a return is asked for before it is posted
  const askedAt = steps.findIndex(s => s.id === `${flow}_return_request` && (s.docs.length || s.hidden)), backAt = steps.findIndex(s => s.id === `${flow}_return`)
  if (backAt >= 0 && askedAt > backAt) steps.splice(backAt, 0, ...steps.splice(askedAt, 1))
  // a step this process went on without: an order raised without a quotation, goods received without an order
  const early = ['enquiry', 'quotation', 'sales_order', 'material_request', 'rfq', 'purchase_order']
  steps.forEach((s, i) => { if (s.state === 'later' && early.includes(s.id) && steps.slice(i + 1).some(x => x.docs.length || x.hidden)) { s.state = 'passed'; s.expects = null } })
  // nothing more comes on a process that has stopped
  if (stopped) steps.forEach(s => { if (s.state === 'later') { s.state = 'passed'; s.optional = false } })
  const open = steps.some(s => ['now', 'waiting', 'part'].includes(s.state) || s.state === 'later' && !s.optional)
  return { docNo: here.no, flow, order: left.order, setup: setup.map(s => ({ scope: s.scope, versionNo: s.versionNo })), stopped, finished: !stopped && !open, steps }
}
