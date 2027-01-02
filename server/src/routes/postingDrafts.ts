import { moveNotes } from './docnotes.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { withCompany, ambient, type Tx } from '../db.js'
import { randomUUID } from 'node:crypto'
import { rebuildForm } from '../rebuildForm.js'
import { postedTyped, mayDeletePosted, postedPlan, removeDocs, SPECS } from './chaindelete.js'
import { audit } from '../audit.js'
import { can, canBranch, forbidden, notFound, conflict, badRequest, isFullAdmin, isScreenBased, requireScreenForPath, screenCan, screenOfPath, seesStockCost, type Principal, type ModuleId } from '../access.js'
import { me } from '../app.js'
import { draftOff } from '../draftSwitch.js'
import { recurringDraftDeleted, recurringDraftPosted } from './recurring.js'
import type { Flow } from '../process/model.js'
import { submitting, sendDraft, draftRequest, draftStates, dropDraftRequest, requireNotWaiting, type DraftState, type Held, type Submitting } from '../process/posting.js'
import { withArticle } from '../orderWords.js'

/*
 * BRD 20 Dec (BR-104), stage 3: Save then Submit on the screens that post to stock or the books.
 *
 * PROfixs save concept: Save keeps the document as a draft and nothing moves in stock or the ledger. Submit posts it once,
 * through the document's own posting route, so every check that posting makes today (stock, credit limit, period lock,
 * approvals, branch access, permissions) runs at Submit, for the user who submits. The posting routes are not changed.
 *
 *   GET    /api/posting-drafts                 open drafts this user may see (?type=invoice, ?mine=1)
 *   GET    /api/posting-drafts/:id             one draft, with its form and the actions open to this user
 *   POST   /api/posting-drafts                 Save: { docType, path, payload, form, summary }. When Process Setup switches
 *                                              the draft off for the step, it is posted at once (as before) instead
 *   PUT    /api/posting-drafts/:id             Edit a draft (maker or Owner), with the version read (two edits cannot cross)
 *   DELETE /api/posting-drafts/:id             Delete a draft (maker or Owner); nothing was posted, so nothing is reversed
 *   POST   /api/posting-drafts/:id/submit      Submit: posts it once (a second press, or a second user, gets "already submitted")
 *
 * Workflow Studio 1B (22 Dec): where a rule of Process Setup holds the posting for approval, Submit sends the draft for
 * approval instead (nothing is posted). While it waits it can only be decided or taken back; once approved, Submit (Post on the
 * screen) posts it. The gate itself is in the posting (process/posting.ts).
 *
 * BR-105, amend a posted document (Owner and Finance), for one that was posted through Save then Submit:
 *   GET    /api/posted-amend/:type/:id         whether it can be amended now (and why not), and the draft that holds its form
 *   POST   /api/posted-amend/:type/:id/form    the form of a document that kept none, made from the document (rebuildForm.ts)
 *   GET    /api/posted-amend/:type/:id/read    what the document's form reads, as if the old posting were reversed (nothing changes)
 *   POST   /api/posted-amend/:type/:id         { reason, path, payload, form, summary }: in ONE transaction the old posting is
 *                                              reversed (as Delete does) and the changed document posted through its own
 *                                              route, on the same number and date. All or nothing: a refused posting
 *                                              leaves the old document exactly as it was.
 */

interface TypeInfo { label: string; flow: Flow; step: string; modules: ModuleId[]; paths: RegExp[]; view: string; attach?: string
  /** posted from another screen (a project's billing, a foreign payment…): kept as a draft only by holdDraft, to wait for approval */
  held?: RegExp[] }
const ID = '[A-Za-z0-9_.-]+'
export const POSTING_TYPES: Record<string, TypeInfo> = {
  invoice: { attach: 'sales_invoice', label: 'Sales invoice', flow: 'sales', step: 'invoice', modules: ['sales', 'finance'], view: 'invoice',
    paths: [/^\/sales-invoices$/, new RegExp(`^/sales-orders/${ID}/invoice$`), /^\/sales-orders\/invoice-many$/],
    held: [new RegExp(`^/projects/${ID}/bill$`), new RegExp(`^/service-calls/${ID}/resolve$`)] },
  delivery: { attach: 'delivery_note', label: 'Delivery note', flow: 'sales', step: 'delivery_note', modules: ['sales'], view: 'delivery',
    paths: [/^\/delivery-notes$/, new RegExp(`^/(sales-orders|sales-invoices)/${ID}/deliver$`), /^\/sales-orders\/deliver-many$/],
    held: [new RegExp(`^/pick-lists/${ID}/deliver$`)] },
  credit_note: { attach: 'credit_note', label: 'Sales return', flow: 'sales', step: 'sales_return', modules: ['finance', 'sales'], view: 'srn',
    paths: [/^\/credit-notes$/, new RegExp(`^/sales-invoices/${ID}/credit-note$`), /^\/credit-notes\/many$/] },
  receipt: { attach: 'customer_receipt', label: 'Customer receipt', flow: 'sales', step: 'payment', modules: ['finance'], view: 'receipt', paths: [/^\/customer-receipts$/],
    held: [/^\/customer-receipts\/foreign$/, /^\/fx-settlements$/, /^\/customer-advances$/] },
  grn: { attach: 'goods_receipt', label: 'Goods receipt', flow: 'purchase', step: 'goods_receipt', modules: ['procurement'], view: 'grn',
    paths: [/^\/goods-receipts$/, new RegExp(`^/purchase-orders/${ID}/receive$`)] },
  bill: { attach: 'purchase_bill', label: 'Supplier bill', flow: 'purchase', step: 'bill', modules: ['finance'], view: 'bill', paths: [/^\/purchase-bills$/] },
  purchase_return: { attach: 'purchase_return', label: 'Purchase return', flow: 'purchase', step: 'purchase_return', modules: ['procurement'], view: 'prn',
    paths: [/^\/purchase-returns$/, /^\/purchase-returns\/many$/] },
  supplier_payment: { attach: 'supplier_payment', label: 'Supplier payment', flow: 'purchase', step: 'payment', modules: ['finance'], view: 'payment', paths: [/^\/supplier-payments$/],
    held: [/^\/supplier-payments\/foreign$/, /^\/fx-settlements$/, /^\/supplier-advances$/] },
  journal: { attach: 'journal', label: 'Journal entry', flow: 'books', step: 'journal', modules: ['finance'], view: 'journal', paths: [/^\/journals$/] },
  pdc: { label: 'Post-dated cheque', flow: 'books', step: 'pdc', modules: ['finance'], view: 'pdc', paths: [/^\/pdcs\/(receive|issue)$/] },
  stock_entry: { attach: 'adjustment', label: 'Stock entry', flow: 'books', step: 'stock_entry', modules: ['inventory'], view: 'ste', paths: [/^\/adjustments$/],
    // 31 Dec: production booked on a work order, and goods back from a subcontractor, move stock at cost like a stock entry
    held: [new RegExp(`^/quality/ncrs/${ID}/decide$`), new RegExp(`^/work-orders/${ID}/produce$`), new RegExp(`^/subcontract-orders/${ID}/receive$`)] },
  landed_cost: { label: 'Landed cost', flow: 'books', step: 'landed_cost', modules: ['procurement'], view: 'landed', paths: [/^\/landed-costs$/] },
  // 22 Dec (gaps found writing the manual): counts, claims and leave follow the same Save, then Submit
  stock_count: { attach: 'adjustment', label: 'Stock count', flow: 'books', step: 'stock_count', modules: ['inventory'], view: 'ste', paths: [/^\/stock-counts$/] },
  expense_claim: { label: 'Expense claim', flow: 'books', step: 'expense_claim', modules: ['hr'], view: 'claim', paths: [/^\/expense-claims$/] },
  leave: { label: 'Leave request', flow: 'books', step: 'leave', modules: ['hr'], view: 'leave', paths: [/^\/leaves$/] },
}
const TYPES = Object.keys(POSTING_TYPES) as [string, ...string[]]

interface Row {
  id: string; doc_type: string; draft_no: string; branch_id: string | null; path: string; payload: unknown; form: unknown
  party_name: string; amount: string | null; doc_date: string | null; summary: string; status: string; version: number; last_error: string | null
  created_by: string | null; created_at: Date; updated_by: string | null; updated_at: Date
  submitted_by: string | null; submitted_at: Date | null; submitted_doc_id: string | null; submitted_doc_no: string | null
}
const COLS = `id, doc_type, draft_no, branch_id, path, payload, form, party_name, amount::text AS amount, to_char(doc_date,'YYYY-MM-DD') AS doc_date, summary,
  status, version, last_error, created_by, created_at, updated_by, updated_at, submitted_by, submitted_at, submitted_doc_id, submitted_doc_no`

const SummaryZ = z.object({
  // a summary only labels the draft in lists: whatever the screen sends is kept as text, cut to length, never refused
  // (browser regression 22 Dec: a 54-line invoice's summary was refused with "Enter the text")
  party: z.preprocess(v => v == null ? '' : String(v).slice(0, 200), z.string()),
  amount: z.union([z.number(), z.string()]).nullable().optional().catch(null),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().catch(null),
  text: z.preprocess(v => v == null ? '' : String(v).slice(0, 400), z.string()),
}).default({ party: '', text: '' })
const SaveZ = z.object({
  docType: z.enum(TYPES),
  path: z.string().min(2).max(200),
  payload: z.record(z.string(), z.unknown()),
  form: z.record(z.string(), z.unknown()).default({}),
  summary: SummaryZ,
})
const EditZ = SaveZ.extend({ version: z.number().int().min(1) })

const isMaker = (p: Principal, r: Pick<Row, 'created_by'>) => r.created_by === p.userId
const mayChange = (p: Principal, r: Pick<Row, 'created_by'>) => isMaker(p, r) || isFullAdmin(p)
/** Posting rights stand in for create on the documents that post; a claim or a leave request is raised with create only. */
const mayCreate = (p: Principal, t: TypeInfo) => t.modules[0] === 'hr' ? can(p, 'hr', 'create') : t.modules.some(m => can(p, m, 'create') || can(p, m, 'post'))
/** The user as the draft's own posting screen sees them: a role that gives rights screen by screen is read by that screen's ticks. */
const onScreen = (p: Principal, path: string): Principal => isScreenBased(p.perms) ? { ...p, screen: screenOfPath('POST', `/api${path}`) } : p
/** Who may open a draft: whoever may open the posted document (its own list's rule), never a wider circle. */
const mayView = (p: Principal, t: TypeInfo, path: string) => {
  const q = onScreen(p, path)
  return (!q.screen || screenCan(p.perms, q.screen, 'view')) && t.modules.some(m => can(q, m, 'view'))
}
export const mayViewDraft = (p: Principal, r: { doc_type: string; path: string }) => { const t = POSTING_TYPES[r.doc_type]; return !!t && mayView(p, t, r.path) }
/** Who may submit a draft: whoever the posting itself lets post it, so Submit never shows to someone it would refuse. */
const MFG_PATH = /^\/(work-orders\/[^/]+\/produce|subcontract-orders\/[^/]+\/receive)$/
const maySubmit = (p: Principal, r: Pick<Row, 'doc_type' | 'path' | 'payload'>) => {
  if (/^\/pick-lists\//.test(r.path)) return can(p, 'inventory', 'post')
  if (MFG_PATH.test(r.path)) return can(p, 'manufacturing', 'post')
  const q = onScreen(p, r.path)
  // an invoice of an order that also delivers is refused to a role that cannot deliver; a direct one is posted without its delivery
  const deliver = (r.payload as { deliver?: boolean } | null)?.deliver === true
  const ok: Record<string, () => boolean> = {
    invoice: () => (can(q, 'sales', 'create') || can(q, 'finance', 'create')) && (!deliver || /^\/sales-invoices$/.test(r.path) || can(q, 'sales', 'post')), delivery: () => can(q, 'sales', 'post'),
    credit_note: () => can(q, 'finance', 'create'), receipt: () => can(q, 'finance', 'post'), grn: () => can(q, 'procurement', 'post'),
    bill: () => can(q, 'finance', 'create'), purchase_return: () => can(q, 'procurement', 'post'), supplier_payment: () => can(q, 'finance', 'post'),
    journal: () => can(q, 'finance', 'post'), pdc: () => can(q, 'finance', 'post'), stock_entry: () => can(q, 'inventory', 'post'),
    landed_cost: () => can(q, 'procurement', 'post') || can(q, 'procurement', 'create'),
    stock_count: () => can(q, 'inventory', 'post'), expense_claim: () => can(q, 'hr', 'create'), leave: () => can(q, 'hr', 'create'),
  }
  return ok[r.doc_type]?.() ?? false
}

function typeOf(docType: string): TypeInfo {
  const t = POSTING_TYPES[docType]
  if (!t) throw badRequest('This document cannot be saved as a draft.')
  return t
}
function checkPath(t: TypeInfo, path: string) {
  if (!t.paths.some(re => re.test(path))) throw badRequest(`This is not how ${withArticle(t.label.toLowerCase())} is posted.`)
}
const amountOf = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n.toFixed(2) : null
}

/** The branch a draft belongs to: the one its posting would use, read from what it names (branch, store, order, receipt). */
async function branchOf(tx: Tx, p: Principal, path: string, b: Record<string, unknown>): Promise<string | null> {
  const s = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const one = async (sql: string, id: string | null) => id ? (await tx.query<{ b: string | null }>(sql, [p.companyId, id])).rows[0]?.b ?? null : null
  const first = (v: unknown) => Array.isArray(v) ? s(v[0]) : null
  const m = /^\/(sales-orders|sales-invoices|purchase-orders)\/([^/]+)\//.exec(path)
  const table = m ? { 'sales-orders': 'sales_order', 'sales-invoices': 'sales_invoice', 'purchase-orders': 'purchase_order' }[m[1]!]! : null
  const orders = Array.isArray(b.orders) ? (b.orders as { soId?: string; poId?: string; id?: string }[])[0] : undefined
  const invoices = Array.isArray(b.invoices) ? (b.invoices as { invoiceId?: string }[])[0] : undefined
  const mfg = /^\/(work-orders|subcontract-orders)\/([^/]+)\//.exec(path)
  return s(b.branchId)
    ?? (mfg ? await one(`SELECT branch_id AS b FROM ${mfg[1] === 'work-orders' ? 'work_order' : 'subcontract_order'} WHERE company_id=$1 AND id=$2`, mfg[2]!) : null)
    ?? await one('SELECT branch_id AS b FROM warehouse WHERE company_id=$1 AND id=$2', s(b.wh))
    ?? (table ? await one(`SELECT branch_id AS b FROM ${table} WHERE company_id=$1 AND id=$2`, m![2]!) : null)
    ?? await one('SELECT branch_id AS b FROM purchase_order WHERE company_id=$1 AND id=$2', s(b.poId) ?? first(b.poIds) ?? s(orders?.poId))
    ?? await one('SELECT branch_id AS b FROM sales_order WHERE company_id=$1 AND id=$2', s(orders?.soId) ?? s(orders?.id))
    ?? await one('SELECT branch_id AS b FROM goods_receipt WHERE company_id=$1 AND id=$2', s(b.receiptId))
    ?? await one('SELECT branch_id AS b FROM sales_invoice WHERE company_id=$1 AND id=$2', s(invoices?.invoiceId) ?? first(b.invoiceIds))
    ?? await one('SELECT branch_id AS b FROM purchase_bill WHERE company_id=$1 AND id=$2', first(b.billIds))
    ?? await one('SELECT branch_id AS b FROM employee WHERE company_id=$1 AND id=$2', s(b.empId))
    ?? (p.branches === 'all' ? null : p.branches[0] ?? null)
}

/** The orders, invoices and receipts a draft is made from, so each of them can show it (22 Dec: their own buttons save drafts). */
export function sourcesOf(path: string, payload: unknown): string[] {
  const b = (payload ?? {}) as Record<string, unknown>
  const rows = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[]
  const ids: unknown[] = [/^\/(?:sales-orders|sales-invoices|purchase-orders|projects|service-calls|pick-lists|quality\/ncrs|work-orders|subcontract-orders)\/([^/]+)\//.exec(path)?.[1], b.poId, b.receiptId, b.orderId, b.deliveryId, b.invoiceId, b.billId, ...rows(b.poIds), ...rows(b.invoiceIds), ...rows(b.billIds)]
  for (const x of [...rows(b.orders), ...rows(b.invoices), ...rows(b.lines), ...rows(b.allocations)]) ids.push(x?.soId, x?.poId, x?.invoiceId, x?.billId, x?.receiptId, x?.docId)
  return [...new Set(ids.filter((x): x is string => typeof x === 'string' && !!x))]
}

/** Kept from another screen (a recurring entry, a project's billing…): it has no form of its own here to change it in. */
const noForm = (r: Pick<Row, 'form'>) => !!(r.form as { held?: boolean } | null)?.held
/** Phase 5: a bill filled in from its file keeps the points still to check; it is not submitted while one is open. */
interface AiRead { file?: string; open?: unknown[]; checked?: unknown[]; changed?: unknown }
const aiReadOf = (form: unknown) => (form as { aiRead?: AiRead } | null)?.aiRead
const toCheck = (form: unknown) => { const o = aiReadOf(form)?.open; return Array.isArray(o) ? o.length : 0 }
/** What the audit trail keeps of it: the file, and what the user ticked and changed. */
const aiTrail = (form: unknown) => { const a = aiReadOf(form); return a ? { aiRead: { file: a.file, open: a.open, checked: a.checked, changed: a.changed } } : {} }
function actionsFor(p: Principal, r: Row): string[] {
  if (r.status !== 'draft') return []
  const out: string[] = []
  if (mayChange(p, r) && !noForm(r)) out.push('edit')
  if (maySubmit(p, r) && !toCheck(r.form)) out.push('submit')
  if (mayChange(p, r)) out.push('delete')
  return out
}
async function names(tx: Tx, companyId: string, ids: (string | null)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))]
  if (!want.length) return new Map()
  const r = await tx.query<{ id: string; name: string }>('SELECT id, name FROM app_user WHERE company_id=$1 AND id = ANY($2)', [companyId, want])
  return new Map(r.rows.map(x => [x.id, x.name]))
}
/** A draft's content without its costs. */
function withoutCost(payload: unknown): unknown {
  const o = (payload ?? {}) as { lines?: unknown }
  return Array.isArray(o.lines) ? { ...o, lines: o.lines.map(l => { const { unitCost: _c, ...rest } = l as Record<string, unknown>; return rest }) } : o
}
function out(p: Principal, r: Row, who: Map<string, string>, full: boolean, st?: DraftState) {
  const t = POSTING_TYPES[r.doc_type]
  // a stock entry's cost is kept from the roles that do not see cost, as on the posted entry (security review B19)
  const noCost = r.doc_type === 'stock_entry' && !seesStockCost(p) && !isMaker(p, r)
  return {
    id: r.id, docType: r.doc_type, typeLabel: t?.label ?? r.doc_type, view: noForm(r) && !(r.form as { recurring?: unknown }).recurring ? null : t?.view ?? null, draftNo: r.draft_no, branchId: r.branch_id,
    party: r.party_name, amount: noCost ? null : r.amount, date: r.doc_date, summary: r.summary, status: r.status, version: r.version, lastError: r.last_error,
    createdBy: r.created_by, createdByName: r.created_by ? who.get(r.created_by) ?? '' : '', createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(), updatedByName: r.updated_by ? who.get(r.updated_by) ?? '' : '',
    submittedDocId: r.submitted_doc_id, submittedDocNo: r.submitted_doc_no, submittedAt: r.submitted_at?.toISOString() ?? null,
    ageDays: Math.floor((Date.now() - r.created_at.getTime()) / 86400000),
    actions: st?.actions ?? actionsFor(p, r), ...(st?.approval ? { approval: st.approval } : {}), ...(toCheck(r.form) ? { toCheck: toCheck(r.form) } : {}), sourceIds: sourcesOf(r.path, r.payload), delivers: (r.payload as { deliver?: boolean } | null)?.deliver === true,
    ...(full ? { path: r.path, payload: noCost ? withoutCost(r.payload) : r.payload, form: noCost ? {} : r.form } : {}),
  }
}

const states = (tx: Tx, p: Principal, rows: Row[]) => draftStates(tx, p, rows, id => actionsFor(p, rows.find(r => r.id === id)!))

/** A draft its reader may open: whoever may open the posted document, the maker of one kept from another screen, and whoever decides it. */
export async function load(tx: Tx, p: Principal, id: string, lock = false): Promise<Row> {
  const r = (await tx.query<Row>(`SELECT ${COLS} FROM posting_draft WHERE company_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [p.companyId, id])).rows[0]
  if (!r) throw notFound('Draft')
  const t = POSTING_TYPES[r.doc_type]
  // whoever decides it can read what they decide, and whoever's work it was kept from can follow it
  const deciding = async () => { const s = (await states(tx, p, [r])).get(id); return !!s && (s.canDecide || s.decided) }
  if (!t || (!mayView(p, t, r.path) && !(noForm(r) && isMaker(p, r)) && !(await deciding()))) throw forbidden('Your role cannot open this draft.')
  if (r.branch_id && !canBranch(p, r.branch_id) && !isMaker(p, r)) throw forbidden('This draft is for a branch you do not work in.')
  return r
}

/** The headers of the user's own request, for the posting route to run as them (their session, their checks). */
function asUser(req: FastifyRequest, key?: string): Record<string, string> {
  const h: Record<string, string> = {}
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && !['content-length', 'content-type', 'transfer-encoding', 'connection', 'idempotency-key', 'accept-encoding'].includes(k)) h[k] = v
  h['content-type'] = 'application/json'
  // the answer is read here, so it must come back plain: a browser's "gzip" would compress a large one (a sales invoice)
  // and leave nothing readable (browser regression 22 Dec: "Cannot read properties of null")
  h['accept-encoding'] = 'identity'
  if (key) h['idempotency-key'] = key
  return h
}
/** The posted document's id and number, as the posting route answered them (some answer a wrapper). */
function docOf(j: unknown, docType?: string, part = false): { id: string | null; no: string | null } {
  const r = (j ?? {}) as Record<string, unknown>
  // posted as part of another screen's work (a picked order, goods scrapped, a project's billing): the answer is that work, with the numbers inside it
  const nos = Array.isArray(r.invoices) ? (r.invoices as { invoiceNo?: string; deliveryNo?: string }[]).flatMap(x => [x.deliveryNo, x.invoiceNo]).filter(Boolean).join(', ') : ''
  if (part) for (const no of [nos, r.outDocNo, r.invoiceNo]) if (typeof no === 'string' && no) return { id: typeof r.invoiceId === 'string' ? r.invoiceId : null, no }
  const o = (j ?? {}) as Record<string, unknown>
  // landed costs from several suppliers: one voucher for each supplier invoice, all named
  if (docType === 'landed_cost' && Array.isArray(o.vouchers) && o.vouchers.length > 1) return { id: String(o.id), no: (o.vouchers as { docNo: string }[]).map(v => v.docNo).join(', ') }
  const pick = (x: Record<string, unknown> | undefined) => x ? { id: typeof x.id === 'string' ? x.id : null, no: typeof x.docNo === 'string' ? x.docNo : typeof x.no === 'string' ? x.no : null } : null
  // a return on an invoice, a delivery on an order and a receipt on a purchase order answer the invoice or the order, with the new document inside it
  const own = docType === 'credit_note' ? 'creditNote' : docType === 'delivery' ? 'delivery' : docType === 'grn' ? 'receipt' : null
  const inside = own ? pick(o[own] as Record<string, unknown> | undefined) : null
  if (inside?.no) return inside
  const direct = pick(o)
  if (direct?.no) return direct
  for (const k of ['creditNote', 'delivery', 'receipt']) { const x = pick(o[k] as Record<string, unknown> | undefined); if (x?.no) return x }
  for (const k of ['creditNotes', 'returns']) { const a = o[k]; if (Array.isArray(a) && a.length) { const x = pick(a[0] as Record<string, unknown>); if (x?.no) return { id: x.id, no: a.map(y => (y as { docNo?: string }).docNo).filter(Boolean).join(', ') } } }
  const rr = o.returnRequest as Record<string, unknown> | undefined
  if (rr) return { id: typeof rr.id === 'string' ? rr.id : null, no: typeof rr.docNo === 'string' ? rr.docNo : null }
  return { id: direct?.id ?? null, no: null }
}

type SaveIn = z.infer<typeof SaveZ>
/** Keep a document as a draft. */
export async function saveDraft(tx: Tx, p: Principal, b: SaveIn, branchId: string | null): Promise<Row> {
  const id = `pd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const year = new Date().getUTCFullYear()
  const seq = await tx.query<{ n: number }>(`INSERT INTO doc_series (company_id, doc_type, year, prefix, next_no) VALUES ($1,'posting_draft',$2,'DRF',2)
    ON CONFLICT (company_id, doc_type, year) DO UPDATE SET next_no = doc_series.next_no + 1 RETURNING next_no - 1 AS n`, [p.companyId, year])
  const draftNo = `DRF-${year}-${String(seq.rows[0]!.n).padStart(5, '0')}`
  await tx.query(`INSERT INTO posting_draft (company_id, id, doc_type, draft_no, branch_id, path, payload, form, party_name, amount, doc_date, summary, created_by, updated_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)`,
    [p.companyId, id, b.docType, draftNo, branchId, b.path, JSON.stringify(b.payload), JSON.stringify(b.form), b.summary.party, amountOf(b.summary.amount), b.summary.date ?? null, b.summary.text, p.userId])
  await audit(tx, p, 'draft.save', 'posting_draft', id, null, { docType: b.docType, draftNo, path: b.path, payload: b.payload, ...aiTrail(b.form) })
  return (await tx.query<Row>(`SELECT ${COLS} FROM posting_draft WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]!
}

/** Keep what a posting would have posted as a draft that waits for approval. `form.held`: from a screen with no draft form. */
export async function draftForApproval(tx: Tx, p: Principal, d: { docType: string; path: string; payload: Record<string, unknown>; text: string; form?: Record<string, unknown> }, held: Held, ip?: string) {
  const date = typeof d.payload.date === 'string' ? d.payload.date : null
  const r = await saveDraft(tx, p, { docType: d.docType as SaveIn['docType'], path: d.path, payload: d.payload, form: { ...d.form, held: true },
    summary: { party: held.party, amount: held.amount, date, text: d.text } }, held.branchId)
  const s = await sendDraft(tx, p, r, held, ip)
  return { id: r.id, draftNo: r.draft_no, message: s.message }
}

/**
 * For a screen that posts one of these documents as part of its own work and has no Save as draft (a project's billing, a
 * foreign payment, a picked order…): where a rule holds the posting, the request is kept as a draft and sent for approval, and
 * the answer says so. Once approved it is posted from that draft, by the same call.
 */
export async function orHold<T>(app: FastifyInstance, req: FastifyRequest, d: { docType: string; path: string; payload: unknown; text: string; /** the items it posts, where the request does not name them: the approver sees them on the draft */ shown?: (tx: Tx) => Promise<{ sku: string; qty: string }[]> }, fn: () => Promise<T>): Promise<T> {
  // already inside the Submit of a draft: the draft waits, not another one
  if (submitting.getStore()) return fn()
  const p = me(req), s: Submitting = {}
  try { return await submitting.run(s, fn) } catch (e) {
    if (!s.held) throw e
    const payload = (d.payload ?? {}) as Record<string, unknown>
    const kept = await withCompany(app.db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`hold|${p.companyId}|${d.path}`])
      // pressed again while it waits: the same work, not a second draft (a path without an id is told apart by what it posts)
      const was = (await tx.query<{ draft_no: string }>(`SELECT draft_no FROM posting_draft WHERE company_id=$1 AND path=$2 AND status IN ('draft','submitting') AND ($3 OR payload=$4::jsonb) LIMIT 1`,
        [p.companyId, d.path, d.path.split('/').length > 3, JSON.stringify(payload)])).rows[0]
      if (was) throw conflict(`This is already kept as draft ${was.draft_no}. Post it from there once it is approved, or delete that draft first.`)
      return draftForApproval(tx, p, { docType: d.docType, path: d.path, payload, text: d.text, form: d.shown ? { shown: await d.shown(tx) } : undefined }, s.held!, req.ip)
    })
    throw Object.assign(conflict(`${kept.message}. Nothing is posted yet: it is kept as draft ${kept.draftNo}. Post it from there once it is approved.`), { code: `held_for_approval:${kept.id}` })
  }
}

export async function postingDraftRoutes(app: FastifyInstance) {
  const post = async (req: FastifyRequest, path: string, payload: unknown, key?: string) => {
    const r = await app.inject({ method: 'POST', url: `/api${path}`, headers: asUser(req, key), payload: JSON.stringify(payload) })
    let body: unknown = null
    try { body = r.json() } catch { /* not JSON */ }
    return { ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, body }
  }

  app.get('/posting-drafts', async req => {
    const p = me(req)
    const q = z.object({ type: z.enum(TYPES).optional(), mine: z.string().optional(), status: z.enum(['draft', 'submitted', 'all']).default('draft') }).parse(req.query)
    const types = Object.entries(POSTING_TYPES).filter(([k, t]) => (!q.type || q.type === k) && t.modules.some(m => can(p, m, 'view'))).map(([k]) => k)
    return withCompany(app.db, p.companyId, async tx => {
      const params: unknown[] = [p.companyId, types, p.userId, q.type ?? null]
      // with their own work kept from another screen to wait for approval (a storekeeper's picked order), whatever modules they open
      let where = `company_id=$1 AND (doc_type = ANY($2) OR (created_by=$3 AND form->>'held'='true' AND ($4::text IS NULL OR doc_type=$4)))`
      if (q.status !== 'all') { params.push(q.status === 'draft' ? ['draft', 'submitting'] : ['submitted']); where += ` AND status = ANY($${params.length})` }
      if (q.mine) { params.push(p.userId); where += ` AND created_by=$${params.length}` }
      if (p.branches !== 'all') { params.push(p.branches, p.userId); where += ` AND (branch_id IS NULL OR branch_id = ANY($${params.length - 1}) OR created_by=$${params.length})` }
      const rows = (await tx.query<Row>(`SELECT ${COLS} FROM posting_draft WHERE ${where} ORDER BY updated_at DESC LIMIT 5000`, params)).rows
        // a role that gives rights screen by screen lists only the drafts it could open
        .filter(r => isMaker(p, r) || mayView(p, typeOf(r.doc_type), r.path))
      const who = await names(tx, p.companyId, rows.flatMap(r => [r.created_by, r.updated_by]))
      const st = await states(tx, p, rows)
      return { drafts: rows.map(r => out(p, r, who, false, st.get(r.id))) }
    })
  })

  app.get('/posting-drafts/:id', async req => {
    const p = me(req)
    const { id } = req.params as { id: string }
    return withCompany(app.db, p.companyId, async tx => {
      const r = await load(tx, p, id)
      const who = await names(tx, p.companyId, [r.created_by, r.updated_by])
      return out(p, r, who, true, (await states(tx, p, [r])).get(r.id))
    })
  })

  app.post('/posting-drafts', async req => {
    const p = me(req)
    const b = SaveZ.parse(req.body)
    const t = typeOf(b.docType)
    checkPath(t, b.path)
    if (!mayCreate(p, t)) throw forbidden(`Your role cannot make ${withArticle(t.label.toLowerCase())}.`)
    requireScreenForPath(p, 'POST', `/api${b.path}`)
    const branchId = await withCompany(app.db, p.companyId, tx => branchOf(tx, p, b.path, b.payload))
    if (branchId && !canBranch(p, branchId)) throw forbidden('That branch is not one you work in.')
    // Process Setup: the draft switched off for this step at this branch: post it now, as the screen did before
    const s: Submitting = {}
    if (!toCheck(b.form) && await draftOff(app, req, t.flow, t.step, branchId)) {
      const r = await submitting.run(s, () => post(req, b.path, b.payload, typeof req.headers['idempotency-key'] === 'string' ? `pd-now-${req.headers['idempotency-key']}`.slice(0, 100) : undefined))
      // held for approval (Workflow Studio 1B): it is kept as a draft after all, and sent
      if (!r.ok && !s.held) { const e = r.body as { message?: string; error?: string; code?: string } | null; throw Object.assign(badRequest(e?.message ?? 'It could not be posted.'), { status: r.status, code: e?.error ?? e?.code ?? 'error' }) }
      if (r.ok) return { posted: true, result: r.body }
    }
    return withCompany(app.db, p.companyId, async tx => {
      const r = await saveDraft(tx, p, b, branchId)
      const waiting = s.held ? (await sendDraft(tx, p, r, s.held, req.ip)).message : undefined
      return { draft: out(p, r, await names(tx, p.companyId, [p.userId]), false, (await states(tx, p, [r])).get(r.id)), ...(waiting ? { waiting } : {}) }
    })
  })

  app.put('/posting-drafts/:id', async req => {
    const p = me(req)
    const { id } = req.params as { id: string }
    const b = EditZ.parse(req.body)
    const t = typeOf(b.docType)
    checkPath(t, b.path)
    return withCompany(app.db, p.companyId, async tx => {
      const r = await load(tx, p, id, true)
      if (r.status !== 'draft') throw conflict(r.status === 'submitted' ? `This draft was already submitted as ${r.submitted_doc_no ?? 'a posted document'}.` : 'This draft is being submitted now.')
      if (!mayChange(p, r)) throw forbidden('Only the person who made this draft, or the Owner, can change it.')
      if (r.doc_type !== b.docType) throw badRequest('A draft keeps its document type.')
      if (r.version !== b.version) throw conflict('Someone changed this draft since you opened it. Open it again to see the changes.')
      requireNotWaiting(await draftRequest(tx, p.companyId, r.doc_type, id, r.version), r.draft_no, 'change')
      const branchId = await branchOf(tx, p, b.path, b.payload)
      if (branchId && !canBranch(p, branchId)) throw forbidden('That branch is not one you work in.')
      await tx.query(`UPDATE posting_draft SET path=$3, payload=$4, form=$5, party_name=$6, amount=$7, doc_date=$8, summary=$9, branch_id=$10, version=version+1,
        updated_by=$11, updated_at=now(), last_error=NULL WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, b.path, JSON.stringify(b.payload), JSON.stringify(b.form), b.summary.party, amountOf(b.summary.amount), b.summary.date ?? null, b.summary.text, branchId, p.userId])
      await audit(tx, p, 'draft.edit', 'posting_draft', id, { path: r.path, payload: r.payload }, { path: b.path, payload: b.payload, ...aiTrail(b.form) })
      await dropDraftRequest(tx, p, r.doc_type, id, 'the draft was changed', req.ip)
      const n = await load(tx, p, id)
      return out(p, n, await names(tx, p.companyId, [n.created_by, n.updated_by]), true, (await states(tx, p, [n])).get(n.id))
    })
  })

  app.delete('/posting-drafts/:id', async req => {
    const p = me(req)
    const { id } = req.params as { id: string }
    return withCompany(app.db, p.companyId, async tx => {
      const r = await load(tx, p, id, true)
      if (r.status !== 'draft') throw conflict(r.status === 'submitted' ? `This draft was already submitted as ${r.submitted_doc_no ?? 'a posted document'}. Use that document's own steps.` : 'This draft is being submitted now.')
      if (!mayChange(p, r)) throw forbidden('Only the person who made this draft, or the Owner, can delete it.')
      requireNotWaiting(await draftRequest(tx, p.companyId, r.doc_type, id, r.version), r.draft_no, 'delete')
      await dropDraftRequest(tx, p, r.doc_type, id, 'the draft was deleted', req.ip)
      await recurringDraftDeleted(tx, p, id, req.ip)
      await tx.query('DELETE FROM posting_draft WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'draft.delete', 'posting_draft', id, { docType: r.doc_type, draftNo: r.draft_no, payload: r.payload }, null)
      return { ok: true, draftNo: r.draft_no }
    })
  })

  app.post('/posting-drafts/:id/submit', async req => {
    const p = me(req)
    const { id } = req.params as { id: string }
    // claimed first, in its own transaction: a second press, or a second user, finds it no longer a draft
    const s: Submitting = {}
    const claimed = await withCompany(app.db, p.companyId, async tx => {
      const r = await load(tx, p, id, true)
      const stuck = r.status === 'submitting' && Date.now() - r.updated_at.getTime() > 5 * 60000
      if (r.status === 'submitted') throw conflict(`This draft was already submitted as ${r.submitted_doc_no ?? 'a posted document'}.`)
      if (r.status === 'submitting' && !stuck) throw conflict('This draft is being submitted now. Check the list in a moment.')
      if (toCheck(r.form)) throw conflict('Points read from the bill\'s file are still to check. Open the draft with Edit, tick or correct each one, and save it.')
      // where it stands with its approval: waiting is waiting, whoever presses; approved lets this version post what was approved
      const q = await draftRequest(tx, p.companyId, r.doc_type, id, r.version)
      if (q?.status === 'pending') throw Object.assign(conflict((await states(tx, p, [{ ...r, status: 'draft' }])).get(id)?.approval?.message ?? `${r.draft_no} waits for approval.`), { code: 'approval_required' })
      if (q?.status === 'approved') s.approved = { hash: q.content_hash ?? null }
      await tx.query(`UPDATE posting_draft SET status='submitting', updated_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, id])
      return r
    })
    const t = typeOf(claimed.doc_type)
    if (!t.held?.some(re => re.test(claimed.path))) checkPath(t, claimed.path)
    // the same key for this version of the draft: if the posting went through but its answer was lost, a retry answers
    // with that posting rather than posting it again
    const res = await submitting.run(s, () => post(req, claimed.path, claimed.payload, `pd-${claimed.id}-v${claimed.version}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100)))
    // a rule of Process Setup holds it: nothing was posted, and the draft is sent for approval
    if (!res.ok && s.held) {
      const held = s.held
      return withCompany(app.db, p.companyId, async tx => {
        await tx.query(`UPDATE posting_draft SET status='draft', last_error=NULL, updated_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, id])
        const q = await sendDraft(tx, p, claimed, held, req.ip)
        const r = await load(tx, p, id)
        return { submitted: false, waiting: q.message, docType: claimed.doc_type, view: t.view, docId: null, docNo: null, draftNo: claimed.draft_no, result: null,
          draft: out(p, r, await names(tx, p.companyId, [r.created_by, r.updated_by]), true, (await states(tx, p, [r])).get(r.id)) }
      })
    }
    if (!res.ok) {
      const e = res.body as { message?: string; error?: string; code?: string } | null
      const msg = e?.message ?? `It could not be posted (${res.status}).`
      // given back as a draft (committed before the refusal is answered), with the reason
      await withCompany(app.db, p.companyId, async tx => {
        await tx.query(`UPDATE posting_draft SET status='draft', last_error=$3, updated_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, id, msg])
        await audit(tx, p, 'draft.submit_refused', 'posting_draft', id, null, { message: msg })
      })
      throw Object.assign(badRequest(`${msg} It stays a draft.`), { status: res.status >= 400 && res.status < 500 ? res.status : 400, code: e?.error ?? e?.code ?? 'error' })
    }
    return withCompany(app.db, p.companyId, async tx => {
      const d = docOf(res.body, claimed.doc_type, noForm(claimed) && !(claimed.form as { recurring?: unknown }).recurring)
      await tx.query(`UPDATE posting_draft SET status='submitted', submitted_by=$3, submitted_at=now(), submitted_doc_id=$4, submitted_doc_no=$5, last_error=NULL, updated_at=now()
        WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId, d.id, d.no])
      await recurringDraftPosted(tx, p, id, claimed, d, res.body)
      // the files attached to the draft go with it (a manual journal's files are kept by its source id, as on its screen)
      const t2 = POSTING_TYPES[claimed.doc_type]
      const target = claimed.doc_type === 'journal' ? ((res.body as { sourceId?: string } | null)?.sourceId ?? d.id) : d.id
      if (t2?.attach && target) await tx.query(`UPDATE attachment SET doc_type=$3, doc_id=$4 WHERE company_id=$1 AND doc_type='posting_draft' AND doc_id=$2 AND removed_at IS NULL`, [p.companyId, id, t2.attach, target])
      // and so do its notes (a journal, cheque, landed cost or claim is known by the same name in both lists)
      const noted = t2?.attach ?? ({ pdc: 'pdc', landed_cost: 'landed_cost', expense_claim: 'expense_claim' } as Record<string, string>)[claimed.doc_type]
      if (noted && target) await moveNotes(tx, p.companyId, { kind: 'posting_draft', id }, { kind: noted, id: target })
      await audit(tx, p, 'draft.submit', 'posting_draft', id, { draftNo: claimed.draft_no }, { docType: claimed.doc_type, docId: d.id, docNo: d.no })
      return { submitted: true, docType: claimed.doc_type, view: noForm(claimed) && !d.id ? null : t.view, docId: d.id, docNo: d.no, draftNo: claimed.draft_no, result: res.body }
    })
  })
  // ---- BR-105: amend a posted document ----
  const AMEND_DRAFT: Record<string, string> = { sales_invoice: 'invoice', delivery_note: 'delivery', customer_receipt: 'receipt', goods_receipt: 'grn', purchase_bill: 'bill', supplier_payment: 'supplier_payment' }
  /** the draft it was posted from, and the deliveries made with an invoice in the same posting (they are posted again with it) */
  const amendBase = async (tx: Tx, p: Principal, type: string, id: string) => {
    const t = postedTyped(type)
    await mayDeletePosted(tx, p, t, id)
    const d = (await tx.query<Row>(`SELECT ${COLS} FROM posting_draft WHERE company_id=$1 AND submitted_doc_id=$2 AND status='submitted' AND doc_type=$3 ORDER BY submitted_at DESC LIMIT 1`,
      [p.companyId, id, AMEND_DRAFT[t]])).rows[0] ?? null
    // the deliveries that went out with an invoice in the same posting: all of it, or the items added to an order's invoice (27 Dec)
    const withIt = t !== 'sales_invoice' ? [] : (await tx.query<{ id: string }>(
      `SELECT n.id FROM delivery_note n JOIN sales_invoice v ON v.company_id=n.company_id AND v.id=$2 WHERE n.company_id=$1 AND (n.posted_at = v.posted_at OR $3)
          AND (n.invoice_id=v.id OR n.id IN (SELECT delivery_id FROM delivery_invoice WHERE company_id=$1 AND invoice_id=$2))`,
      [p.companyId, id, (d?.payload as { deliver?: boolean } | undefined)?.deliver === true])).rows.map(r => r.id)
    // client 31 Dec: the money a cash sale took on the invoice itself is part of the same posting: it is taken back and
    // recorded again with the changed invoice. A receipt recorded later is not, and still stops the change.
    const paidIt = t !== 'sales_invoice' || !(d?.payload as { payment?: unknown } | undefined)?.payment ? [] : (await tx.query<{ id: string }>(
      `SELECT r.id FROM customer_receipt r JOIN sales_invoice v ON v.company_id=r.company_id AND v.id=$2 WHERE r.company_id=$1 AND r.posted_at = v.posted_at
          AND EXISTS (SELECT 1 FROM customer_receipt_allocation a WHERE a.company_id=$1 AND a.receipt_id=r.id AND a.invoice_id=$2)
          AND NOT EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=$1 AND x.source_id=r.id)`, [p.companyId, id])).rows.map(r => r.id)
    const row = (await tx.query<{ doc_no: string; date: string }>(`SELECT doc_no, to_char(doc_date,'YYYY-MM-DD') AS date FROM ${SPECS[t].table} WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    if (!row) throw notFound(SPECS[t].label)
    // no form was kept with it (posted before drafts, or with the draft switched off): it is written again from the document
    const formless = !d || noForm(d) || !Object.keys((d.form ?? {}) as object).length
    return { t, d, formless, withIt, again: [...withIt, ...paidIt], no: row.doc_no, date: row.date }
  }
  /** a goods receipt whose order goods are already on a supplier bill: at another quantity the bill would say more than came in */
  const billedAlready = async (tx: Tx, p: Principal, t: string, id: string): Promise<{ text: string; no?: string }[]> => {
    if (t !== 'goods_receipt') return []
    const r = (await tx.query<{ doc_no: string }>(
      `WITH g AS (SELECT COALESCE(l.po_id, h.po_id) AS po_id, l.po_line_no, sum(l.qty) AS qty FROM goods_receipt_line l JOIN goods_receipt h ON h.company_id=l.company_id AND h.id=l.receipt_id
                   WHERE l.company_id=$1 AND l.receipt_id=$2 AND l.po_line_no IS NOT NULL GROUP BY 1, 2)
       SELECT DISTINCT b.doc_no FROM g JOIN purchase_order_line o ON o.company_id=$1 AND o.po_id=g.po_id AND o.line_no=g.po_line_no AND o.billed_qty > o.received_qty - g.qty
         JOIN purchase_bill_line x ON x.company_id=$1 AND x.po_line_no=g.po_line_no JOIN purchase_bill b ON b.company_id=$1 AND b.id=x.bill_id AND COALESCE(x.po_id, b.po_id)=g.po_id ORDER BY 1`, [p.companyId, id])).rows
    return r.length ? [{ no: r[0]!.doc_no, text: `Its goods are already on purchase bill ${r.map(x => x.doc_no).join(', ')}. Delete the bill first, then record it again after the change.` }] : []
  }
  app.get('/posted-amend/:type/:id', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    return withCompany(app.db, p.companyId, async tx => {
      const b = await amendBase(tx, p, type, id)
      const x = await postedPlan(tx, p, b.t, id, b.again)
      // only what stops the change and not the delete is said here; x.problems stop both, and Delete says them (own)
      const made = b.formless && !x.problems.length ? await rebuildForm(tx, p.companyId, b.t, id) : null
      const own = [...await billedAlready(tx, p, b.t, id), ...(made && 'why' in made ? [{ text: made.why }] : []),
        // its goods went out with it, and are sent again with the amended one: only someone who may deliver can amend it
        ...(b.withIt.length && !can(p, 'sales', 'post') ? [{ text: 'Its goods were delivered with it, and your role cannot deliver goods. Ask the Owner or a sales manager to change it.' }] : [])]
      const problems = [...own, ...x.problems]
      return { available: !problems.length, draftId: b.formless ? null : b.d!.id, problems, own, docNo: b.no, date: b.date }
    })
  })
  /** 27 Dec: the form of a posted document that kept none, written from the document itself and kept with it as its submitted draft. */
  app.post('/posted-amend/:type/:id/form', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    return withCompany(app.db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`chain-delete|${p.companyId}`])
      const b = await amendBase(tx, p, type, id)
      if (!b.formless) return { draftId: b.d!.id }
      const x = await postedPlan(tx, p, b.t, id, b.again)
      if (x.problems.length) throw conflict(`It cannot be changed: ${x.problems.map(q => q.text).join(' ')}`)
      const m = await rebuildForm(tx, p.companyId, b.t, id)
      if ('why' in m) throw conflict(m.why)
      const self = x.chain.find(d => d.id === id)
      const branchId = await branchOf(tx, p, m.path, m.payload)
      const r = await saveDraft(tx, p, { docType: m.docType as SaveIn['docType'], path: m.path, payload: m.payload, form: m.form, summary: { party: self?.party ?? '', amount: self?.amount ?? null, date: b.date, text: m.text.slice(0, 400) } }, branchId)
      await tx.query(`UPDATE posting_draft SET status='submitted', submitted_by=$3, submitted_at=now(), submitted_doc_id=$4, submitted_doc_no=$5 WHERE company_id=$1 AND id=$2`, [p.companyId, r.id, p.userId, id, b.no])
      return { draftId: r.id }
    })
  })
  /**
   * 27 Dec: a document made from its order, invoice or receipt is changed in that document's own form, which must show what
   * is open on it once the old posting is out of the way. The posting is reversed, the reads the form makes are answered,
   * and everything is rolled back: nothing is changed.
   */
  /**
   * A form saved from its order leaves a quantity that was not touched unsaid ("all that is open"). More may be open by now, so
   * what the document took is written into it; the rest (its advances, the delivery note it bills) stays as it was kept.
   */
  const asPosted = async (tx: Tx, p: Principal, t: string, id: string, form: unknown): Promise<Record<string, unknown> | undefined> => {
    const kept = (form ?? {}) as { from?: string; multi?: boolean; inv?: Record<string, unknown>; review?: Record<string, unknown> }
    const order = t === 'sales_invoice' && kept.from === 'so'
    if (!order && !kept.multi) return undefined
    const m = await rebuildForm(tx, p.companyId, t, id)
    if ('why' in m) return undefined
    if (order) return m.form.from !== 'so' ? undefined : { ...m.form, inv: { ...(m.form.inv as object), adv: kept.inv?.adv ?? kept.review?.adv, sale: kept.inv?.sale ?? kept.review?.sale, dn: kept.inv?.dn } }
    return !m.form.multi ? undefined : { ...kept, picked: m.form.picked, qty: m.form.qty, offLines: m.form.offLines, ...(m.form.batches ? { batches: m.form.batches } : {}) }
  }
  const AS_REVERSED = [/^\/sales-orders\/open-lines\?/, /^\/goods-receipts\/open-lines\?/, /^\/sales-invoices\/usable-advances\?/, /^\/stock\/batches\?/, new RegExp(`^/(sales-invoices|purchase-orders)/${ID}$`)]
  app.get('/posted-amend/:type/:id/read', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    const { path } = z.object({ path: z.string().max(600).optional() }).parse(req.query)
    if (path !== undefined && !AS_REVERSED.some(re => re.test(path))) throw badRequest('That is not read by the form of a posted document.')
    const read = async (url: string) => {
      const { 'if-none-match': _tag, ...headers } = asUser(req)
      return app.inject({ method: 'GET', url: `/api${url}`, headers })
    }
    const undo = new Error('read only')
    let out: unknown
    try {
      await withCompany(app.db, p.companyId, async tx => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`chain-delete|${p.companyId}`])
        const b = await amendBase(tx, p, type, id)
        const x = await postedPlan(tx, p, b.t, id, b.again)
        if (x.problems.length) throw conflict(`It cannot be amended: ${x.problems.map(q => q.text).join(' ')}`)
        const form = path === undefined ? await asPosted(tx, p, b.t, id, b.d?.form) : undefined
        await removeDocs(tx, p, b.t, id, x, 'Read for its form', req.ip, 'posted_amend')
        out = await ambient.run({ companyId: p.companyId, tx }, async () => {
          if (path !== undefined) {
            const r = await read(path)
            if (r.statusCode >= 300) throw Object.assign(badRequest((r.json() as { message?: string } | null)?.message ?? 'It could not be read.'), { status: r.statusCode })
            return r.json()
          }
          // the documents it was made from, as each one's own list gives them (a list the role cannot open is left out)
          const gone = new Set(x.sel.map(d => d.id))
          const some = async (kind: string, url: string) => {
            const ids = x.chain.filter(d => d.type === kind && !gone.has(d.id)).map(d => encodeURIComponent(d.id)).slice(0, 50)
            if (!ids.length) return []
            const r = await read(`${url}ids=${ids.join(',')}`)
            return r.statusCode < 300 ? r.json() : []
          }
          return { ...(form ? { form } : {}), salesOrders: await some('sales_order', '/sales-orders?full=1&'), purchaseOrders: await some('purchase_order', '/purchase-orders?full=1&'), goodsReceipts: await some('goods_receipt', '/goods-receipts?') }
        })
        throw undo
      })
    } catch (e) { if (e !== undo) throw e }
    return out
  })
  app.post('/posted-amend/:type/:id', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    const body = SaveZ.extend({ reason: z.string().trim().min(3, 'Say why it is amended.').max(500) }).parse(req.body)
    return withCompany(app.db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`chain-delete|${p.companyId}`])
      const b = await amendBase(tx, p, type, id)
      if (!b.d) throw conflict('Open it with Edit first: its form is made then.')
      const dt = typeOf(b.d.doc_type)
      if (body.docType !== b.d.doc_type) throw badRequest('The amended document must be the same kind of document.')
      checkPath(dt, body.path)
      const x = await postedPlan(tx, p, b.t, id, b.again)
      if (x.problems.length) throw conflict(`It cannot be amended: ${x.problems.map(q => q.text).join(' ')}`)
      const billed = await billedAlready(tx, p, b.t, id)
      if (billed.length) throw conflict(billed[0]!.text)
      const old = { docNo: b.no, date: b.date, amount: b.d.amount, party: b.d.party_name }
      // a document made before its party's currencies were limited may keep the currency it has
      const spec = SPECS[b.t]
      const kept = spec.currency && spec.party
        ? (await tx.query<{ partyId: string; currency: string | null }>(`SELECT ${spec.party} AS "partyId", currency FROM ${spec.table} WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0] : undefined
      // the old posting reversed; it gives up its number to the amended one and is hidden (kept under Deleted documents)
      await removeDocs(tx, p, b.t, id, x, `Amended: ${body.reason}`, req.ip, 'posted_amend', async del => {
        // the one change a posted row allows (migration 154): its number moves aside, for this row, in this transaction only
        await tx.query(`SELECT set_config('app.amend_release', $1, true)`, [id])
        await tx.query(`UPDATE ${SPECS[b.t].table} SET doc_no = doc_no || '~' || $3 WHERE company_id=$1 AND id=$2`, [p.companyId, id, del])
        await tx.query(`SELECT set_config('app.amend_release', '', true)`)
      })
      // the changed document, through its own posting route, inside this transaction, on the same number and date
      const payload = { ...(body.payload as Record<string, unknown>), date: b.date }
      const forced = { series: b.no.split('-')[0]!, no: b.no, used: false }
      const res = await ambient.run({ companyId: p.companyId, tx, forced, kept }, () => post(req, body.path, payload, `amend-${randomUUID()}`))
      if (!res.ok) {
        const e = res.body as { message?: string } | null
        throw Object.assign(badRequest(`${e?.message ?? `It could not be posted (${res.status}).`} Nothing was changed.`), { status: res.status >= 400 && res.status < 500 ? res.status : 400 })
      }
      // an invoice delivered with it is posted again with its delivery; a user who may not deliver would leave it undelivered
      const again = res.body as { delivery?: unknown; lines?: { stock?: boolean; toDeliver?: string }[] } | null
      if (b.withIt.length && !again?.delivery && again?.lines?.some(l => l.stock && Number(l.toDeliver ?? 0) > 0)) throw forbidden('It was delivered with the invoice, and your role cannot deliver goods. Ask someone who can deliver to amend it. Nothing was changed.')
      const nd = docOf(res.body, body.docType)
      if (nd.no !== b.no) throw conflict(`The amended document did not keep its number ${b.no}. Nothing was changed.`)
      await tx.query(`UPDATE posting_draft SET path=$3, payload=$4, form=$5, party_name=$6, amount=$7, summary=$8, submitted_doc_id=$9, version=version+1, updated_by=$10, updated_at=now()
        WHERE company_id=$1 AND id=$2`, [p.companyId, b.d.id, body.path, JSON.stringify(payload), JSON.stringify(body.form ?? {}), body.summary.party ?? '', amountOf(body.summary.amount), body.summary.text, nd.id, p.userId])
      // the notes written on it, and on the delivery sent with it, stay with the amended one
      await moveNotes(tx, p.companyId, { kind: b.t, id }, { kind: b.t, id: nd.id! })
      const sent = (res.body as { delivery?: { id?: string } | null } | null)?.delivery?.id
      if (sent) for (const x of b.withIt) await moveNotes(tx, p.companyId, { kind: 'delivery_note', id: x }, { kind: 'delivery_note', id: sent })
      // History: the amended document carries the old values, the new ones and the reason
      await audit(tx, p, 'amend', b.t, nd.id!, old, { docNo: nd.no, amount: amountOf(body.summary.amount), party: body.summary.party ?? '', reason: body.reason, replaces: id }, req.ip)
      return { amended: true, docNo: nd.no, docId: nd.id, view: dt.view, result: res.body }
    })
  })

}
