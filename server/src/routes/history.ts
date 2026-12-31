import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { can, canBranch, forbidden, notFound, type ModuleId, type Principal } from '../access.js'
import { crmVisible, type CrmTable } from '../crmAccess.js'
import { me } from '../app.js'

/**
 * Each transaction's own history, shown on the document itself: who created, changed, approved, posted, delivered,
 * paid or cancelled it, when, in which role, and what changed (before and after). It reads the append-only audit
 * trail. Only for a user who may open the document (its module, and its branch): entries that come from another
 * document (an order invoiced, a receipt against this invoice) are shown only when the user may see that one too.
 */
interface DocDef {
  table: string
  /** audit_log.entity names for this document (attachments use the attachment doc type). */
  entities: string[]
  /** any of these modules with view */
  view: ModuleId[]
  /** SQL giving the document's branch(es) as text[] (t is the document row); NULL entries mean "no branch". */
  branches: string
  /** columns stamped on the row: [user column, time column or null for the document date, action] */
  stamps: [string, string | null, string][]
  /** needs a user with every branch (payroll covers the whole company) */
  wholeCompany?: boolean
}
const WH = (col: string) => `(SELECT w.branch_id FROM warehouse w WHERE w.company_id=t.company_id AND w.id=t.${col})`
const B = 'ARRAY[t.branch_id]'
export const DOCS = {
  sales_invoice: { table: 'sales_invoice', entities: ['sales_invoice'], view: ['sales', 'finance'], branches: B, stamps: [['posted_by', 'posted_at', 'post']] },
  sales_order: { table: 'sales_order', entities: ['sales_order'], view: ['sales', 'finance'], branches: B, stamps: [['created_by', null, 'create']] },
  quotation: { table: 'quotation', entities: ['quotation'], view: ['sales', 'finance'], branches: B, stamps: [['created_by', null, 'create']] },
  credit_note: { table: 'credit_note', entities: ['credit_note'], view: ['sales', 'finance'],
    branches: `ARRAY[(SELECT i.branch_id FROM sales_invoice i WHERE i.company_id=t.company_id AND i.id=t.invoice_id)]`, stamps: [['posted_by', 'posted_at', 'post']] },
  customer_receipt: { table: 'customer_receipt', entities: ['customer_receipt'], view: ['finance', 'sales'], branches: B, stamps: [['posted_by', 'posted_at', 'post']] },
  enquiry: { table: 'enquiry', entities: ['enquiry'], view: ['sales', 'crm'], branches: 'ARRAY[]::text[]', stamps: [['created_by', 'created_at', 'create']] },
  deal: { table: 'deal', entities: ['deal'], view: ['crm'], branches: 'ARRAY[]::text[]', stamps: [['created_by', null, 'create']] },
  // CRM stage 2e: who a lead or an activity belonged to, and who gave it to whom
  lead: { table: 'crm_lead', entities: ['lead'], view: ['crm'], branches: 'ARRAY[]::text[]', stamps: [['created_by', null, 'create']] },
  activity: { table: 'crm_activity', entities: ['activity'], view: ['crm'], branches: 'ARRAY[]::text[]', stamps: [['created_by', null, 'create']] },
  // CRM stage 3c: a customer's complaint
  ticket: { table: 'crm_ticket', entities: ['ticket'], view: ['crm'], branches: 'ARRAY[]::text[]', stamps: [['created_by', 'created_at', 'create']] },
  purchase_order: { table: 'purchase_order', entities: ['purchase_order'], view: ['procurement'], branches: B, stamps: [['created_by', 'created_at', 'create']] },
  purchase_bill: { table: 'purchase_bill', entities: ['purchase_bill'], view: ['finance'], branches: B, stamps: [['posted_by', 'posted_at', 'post']] },
  supplier_payment: { table: 'supplier_payment', entities: ['supplier_payment'], view: ['finance'], branches: B, stamps: [['posted_by', 'posted_at', 'post']] },
  purchase_return: { table: 'purchase_return', entities: ['purchase_return'], view: ['procurement'], branches: B, stamps: [['posted_by', 'posted_at', 'post']] },
  // 16 Dec 8.2: a return request, with its approval steps (recorded under the return's approval document type)
  return_request: { table: 'return_request', entities: ['return_request', 'sales_return', 'purchase_return'], view: ['finance', 'sales', 'procurement'], branches: B, stamps: [['created_by', 'created_at', 'create']] },
  // 17 Dec: the goods receipt shows who received it and when (its system information), as every document does
  goods_receipt: { table: 'goods_receipt', entities: ['goods_receipt'], view: ['procurement', 'inventory'], branches: `ARRAY[${WH('wh')}]`, stamps: [['posted_by', 'posted_at', 'post']] },
  transfer: { table: 'transfer', entities: ['transfer'], view: ['inventory'], branches: `ARRAY[${WH('from_wh')}, ${WH('to_wh')}]`, stamps: [['created_by', 'created_at', 'create']] },
  adjustment: { table: 'stock_adjustment', entities: ['adjustment'], view: ['inventory'], branches: `ARRAY[${WH('wh')}]`, stamps: [['posted_by', 'posted_at', 'post']] },
  journal: { table: 'journal', entities: ['journal'], view: ['finance'], branches: B, stamps: [['posted_by', 'posted_at', 'post']] },
  contra: { table: 'contra', entities: ['contra'], view: ['finance'], branches: B, stamps: [['posted_by', 'posted_at', 'post']] },
  pdc: { table: 'pdc', entities: ['pdc'], view: ['finance'], branches: B, stamps: [['posted_by', 'created_at', 'create']] },
  material_request: { table: 'material_request', entities: ['material_request'], view: ['procurement', 'inventory'], branches: B,
    stamps: [['requested_by', 'created_at', 'create'], ['decided_by', 'decided_at', 'decide']] },
  // 31 Dec: manufacturing
  bom: { table: 'bom', entities: ['bom'], view: ['manufacturing'], branches: 'ARRAY[]::text[]', stamps: [['created_by', 'created_at', 'create']] },
  work_order: { table: 'work_order', entities: ['work_order'], view: ['manufacturing'], branches: B, stamps: [['created_by', 'created_at', 'create']] },
  subcontract_order: { table: 'subcontract_order', entities: ['subcontract_order'], view: ['manufacturing'], branches: B, stamps: [['created_by', 'created_at', 'create']] },
  rfq: { table: 'rfq', entities: ['rfq'], view: ['procurement'], branches: B, stamps: [['created_by', 'created_at', 'create'], ['awarded_by', 'awarded_on', 'award']] },
  letter_of_credit: { table: 'letter_of_credit', entities: ['letter_of_credit'], view: ['finance'], branches: B, stamps: [['created_by', 'created_at', 'open']] },
  // BR-104 stage 3: a saved draft of a posting document: who saved, changed, submitted or deleted it
  posting_draft: { table: 'posting_draft', entities: ['posting_draft'], view: ['sales', 'finance', 'procurement', 'inventory', 'hr'], branches: B, stamps: [['created_by', 'created_at', 'create']] },
  payroll_run: { table: 'payroll_run', entities: ['payroll_run'], view: ['hr'], branches: 'ARRAY[]::text[]', wholeCompany: true,
    stamps: [['created_by', 'created_at', 'create'], ['approved_by', 'approved_on', 'approve'], ['paid_by', 'paid_on', 'pay']] },
} as const satisfies Record<string, DocDef>
export type HistoryKind = keyof typeof DOCS
const KindZ = z.enum(Object.keys(DOCS) as [HistoryKind, ...HistoryKind[]])
/** audit entity name -> the document kind it belongs to */
const BY_ENTITY = new Map<string, HistoryKind>(Object.entries(DOCS).flatMap(([k, d]) => d.entities.map(e => [e, k as HistoryKind] as const)))

const mayView = (p: Principal, d: DocDef) => d.view.some(m => can(p, m, 'view')) && (!d.wholeCompany || p.branches === 'all')
/** A CRM record follows the CRM's rule: branch, team and owner (CRM stage 0). */
const CRM_TABLE: Partial<Record<HistoryKind, CrmTable>> = { enquiry: 'enquiry', deal: 'deal', lead: 'crm_lead', activity: 'crm_activity', ticket: 'crm_ticket' }
const crmOk = async (tx: Tx, p: Principal, k: HistoryKind, id: string) => { const table = CRM_TABLE[k]; return !table || crmVisible(tx, p, table, id) }
const branchOk = (p: Principal, bs: (string | null)[]) => {
  const named = bs.filter((b): b is string => !!b)
  return !named.length || named.some(b => canBranch(p, b))
}

export interface HistoryRow {
  at: string; action: string; entity: string; userName: string | null; roleName: string | null
  before: unknown; after: unknown
  /** set when the entry is on another document (an order invoiced, a receipt against this invoice) */
  fromDoc?: { kind: HistoryKind; id: string; docNo: string }
  /** from the document's own stamp (no trail entry for it, such as sample data or documents from before the trail) */
  stamp?: true
  /** the stamp has a date and no time */
  dateOnly?: true
}

async function readDoc(tx: Tx, companyId: string, d: DocDef, id: string) {
  const sel = d.stamps.map(([u, t], i) => `t.${u} AS u${i}, ${t ? `t.${t}` : `NULL::timestamptz`} AS t${i}`).join(', ')
  const dateCol = d.table === 'payroll_run' ? `NULL::date` : d.table === 'journal' ? 't.journal_date' : ['deal', 'crm_lead', 'crm_activity'].includes(d.table) ? 't.created' : d.table === 'crm_ticket' ? 't.opened_at::date' : d.table === 'pdc' ? 't.received_on' : 't.doc_date'
  return (await tx.query<Record<string, unknown>>(
    // a manual journal is known on the screens, and in the trail, by its source id (the journal row has its own)
    `SELECT ${d.table === 'posting_draft' ? 't.draft_no' : 't.doc_no'} AS "docNo", ${d.branches} AS branches, ${dateCol} AS "docDate", ${d.table === 'journal' ? `ARRAY[t.id, t.source_id]` : `ARRAY[t.id]`} AS keys${sel ? `, ${sel}` : ''}
       FROM ${d.table} t WHERE t.company_id=$1 AND ${d.table === 'journal' ? `(t.id=$2 OR (t.source_type='manual' AND t.source_id=$2))` : 't.id=$2'} LIMIT 1`,
    [companyId, id])).rows[0]
}

/** Documents that follow from this one or settle it: their own steps show on this document too. */
const LINKS: Partial<Record<HistoryKind, [HistoryKind, string][]>> = {
  quotation: [['sales_order', `SELECT id FROM sales_order WHERE company_id=$1 AND quotation_id=$2 UNION SELECT merged_into_so FROM quotation WHERE company_id=$1 AND id=$2 AND merged_into_so IS NOT NULL`]],
  sales_order: [['quotation', `SELECT quotation_id FROM sales_order WHERE company_id=$1 AND id=$2 AND quotation_id IS NOT NULL UNION SELECT id FROM quotation WHERE company_id=$1 AND merged_into_so=$2`],
    ['sales_invoice', `SELECT id FROM sales_invoice WHERE company_id=$1 AND so_id=$2 UNION SELECT invoice_id FROM sales_invoice_line WHERE company_id=$1 AND so_id=$2`]],
  sales_invoice: [['sales_order', `SELECT so_id FROM sales_invoice WHERE company_id=$1 AND id=$2 AND so_id IS NOT NULL UNION SELECT so_id FROM sales_invoice_line WHERE company_id=$1 AND invoice_id=$2 AND so_id IS NOT NULL`],
    ['customer_receipt', `SELECT receipt_id FROM customer_receipt_allocation WHERE company_id=$1 AND invoice_id=$2`],
    ['credit_note', `SELECT id FROM credit_note WHERE company_id=$1 AND invoice_id=$2`]],
  customer_receipt: [['sales_invoice', `SELECT invoice_id FROM customer_receipt_allocation WHERE company_id=$1 AND receipt_id=$2`]],
  credit_note: [['sales_invoice', `SELECT invoice_id FROM credit_note WHERE company_id=$1 AND id=$2`]],
  purchase_order: [['purchase_bill', `SELECT id FROM purchase_bill WHERE company_id=$1 AND po_id=$2 UNION SELECT bill_id FROM purchase_bill_line WHERE company_id=$1 AND po_id=$2`],
    ['purchase_return', `SELECT id FROM purchase_return WHERE company_id=$1 AND po_id=$2`]],
  purchase_bill: [['purchase_order', `SELECT po_id FROM purchase_bill WHERE company_id=$1 AND id=$2 AND po_id IS NOT NULL UNION SELECT po_id FROM purchase_bill_line WHERE company_id=$1 AND bill_id=$2 AND po_id IS NOT NULL`],
    ['supplier_payment', `SELECT payment_id FROM supplier_payment_allocation WHERE company_id=$1 AND bill_id=$2`],
    ['purchase_return', `SELECT id FROM purchase_return WHERE company_id=$1 AND bill_id=$2`]],
  supplier_payment: [['purchase_bill', `SELECT bill_id FROM supplier_payment_allocation WHERE company_id=$1 AND payment_id=$2`]],
  purchase_return: [['purchase_order', `SELECT po_id FROM purchase_return WHERE company_id=$1 AND id=$2 AND po_id IS NOT NULL`]],
}

type AuditRow = { at: string; action: string; entity: string; entity_id: string; before: unknown; after: unknown; user_name: string | null; role_name: string | null }
const AUDIT_COLS = `a.at, a.action, a.entity, a.entity_id, a.before, a.after, u.name AS user_name, r.name AS role_name
       FROM audit_log a
       LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id
       LEFT JOIN role r ON r.company_id=a.company_id AND r.id=coalesce(a.role_id, u.role_id)`

/** The steps recorded on one document: its trail entries and supporting documents, then stamps not in the trail. */
async function ownSteps(tx: Tx, companyId: string, kind: HistoryKind, id: string, row: Record<string, unknown>, firstOnly = false): Promise<HistoryRow[]> {
  const d: DocDef = DOCS[kind]
  const r = await tx.query<AuditRow>(
    `SELECT ${AUDIT_COLS}
      WHERE a.company_id=$1 AND a.entity_id = ANY($2::text[]) AND (a.entity = ANY($3::text[]) OR (a.action IN ('attach','detach') AND a.entity=$4))
      ORDER BY a.id LIMIT 200`, [companyId, (row.keys as string[] | null)?.filter(Boolean) ?? [id], d.entities, kind])
  const out: HistoryRow[] = r.rows.map(a => ({ at: new Date(a.at).toISOString(), action: a.action, entity: a.entity, userName: a.user_name, roleName: a.role_name, before: a.before, after: a.after }))
  for (const [i, [, , action]] of d.stamps.entries()) {
    if (firstOnly && i > 0) break
    const uid = row[`u${i}`] as string | null
    // the first stamp is the creation: covered by any create, open or post entry; a later one (approve, pay) by any
    // entry for a later step, whatever its name (approve or reject)
    if (!uid || out.some(o => o.action === action) || (i === 0 ? out.some(o => ['create', 'open', 'post'].includes(o.action)) : out.some(o => !['create', 'update', 'attach', 'detach'].includes(o.action)))) continue
    const t = row[`t${i}`] ?? row.docDate
    if (!t) continue
    const dateOnly = !row[`t${i}`] || !(row[`t${i}`] instanceof Date) || /^\d{4}-\d{2}-\d{2}$/.test(String(row[`t${i}`]))
    const u = (await tx.query<{ name: string; role: string | null }>(
      'SELECT u.name, r.name AS role FROM app_user u LEFT JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.id=$2', [companyId, uid])).rows[0]
    // a date with no time is the start of that day in Dubai, not midnight UTC (which falls four hours later): otherwise
    // a document made after 8 PM UTC, already the next day in Dubai, listed its creation after the later steps
    const at = dateOnly ? new Date(`${(t instanceof Date ? t.toISOString() : String(t)).slice(0, 10)}T00:00:00+04:00`).toISOString() : new Date(t as string).toISOString()
    out.push({ at, action, entity: d.entities[0]!, userName: u?.name ?? null, roleName: u?.role ?? null, before: null, after: null, stamp: true, ...(dateOnly ? { dateOnly: true as const } : {}) })
  }
  return out
}

/** The document, for someone who may open it: its module, its branch and, for a CRM record, the CRM's rule. Refused or not found otherwise. */
export async function openDoc(tx: Tx, p: Principal, kind: HistoryKind, id: string) {
  const d: DocDef = DOCS[kind]
  if (!mayView(p, d)) throw forbidden('Your role cannot see this document.')
  const row = await readDoc(tx, p.companyId, d, id)
  if (!row) throw notFound('Document')
  if (!branchOk(p, row.branches as (string | null)[]) || !(await crmOk(tx, p, kind, id))) throw notFound('Document')
  return row
}

export async function docHistory(tx: Tx, p: Principal, kind: HistoryKind, id: string): Promise<HistoryRow[]> {
  const row = await openDoc(tx, p, kind, id)
  const docNo = String(row.docNo ?? '')
  const out = await ownSteps(tx, p.companyId, kind, id, row)

  // documents linked to this one: by reference (allocations, source document), and trail entries that name its number
  const related = new Map<string, [HistoryKind, string]>()
  for (const [k, q] of LINKS[kind] ?? []) for (const x of (await tx.query<Record<string, string>>(q, [p.companyId, id])).rows) { const oid = Object.values(x)[0]; if (oid) related.set(`${k}:${oid}`, [k, oid]) }
  const named = docNo ? await tx.query<AuditRow>(
    `SELECT ${AUDIT_COLS}
      WHERE a.company_id=$1 AND a.entity = ANY($2::text[]) AND NOT (a.entity_id = ANY($3::text[]))
        AND (position($4 in coalesce(a.after::text,'')) > 0 OR position($4 in coalesce(a.before::text,'')) > 0)
      ORDER BY a.id LIMIT 200`, [p.companyId, [...BY_ENTITY.keys()], (row.keys as string[]).filter(Boolean), JSON.stringify(docNo)]) : { rows: [] as AuditRow[] }
  const namedBy = new Map<string, AuditRow[]>()
  for (const a of named.rows) {
    const k = BY_ENTITY.get(a.entity)!
    const key = `${k}:${a.entity_id}`
    if (!related.has(key)) namedBy.set(key, [...(namedBy.get(key) ?? []), a])
  }
  // only documents the user may open themselves, in their branches
  const open = async (k: HistoryKind, oid: string) => {
    const od: DocDef = DOCS[k]
    if (!mayView(p, od)) return undefined
    const o = await readDoc(tx, p.companyId, od, oid)
    return o && branchOk(p, o.branches as (string | null)[]) && await crmOk(tx, p, k, oid) ? o : undefined
  }
  for (const [k, oid] of related.values()) {
    const o = await open(k, oid)
    if (!o) continue
    const fromDoc = { kind: k, id: oid, docNo: String(o.docNo) }
    for (const s of await ownSteps(tx, p.companyId, k, oid, o, true)) {
      // only the steps that touch this document: creating or posting it, or an entry that names this document
      if (['create', 'post', 'open', 'convert', 'invoice', 'credit', 'receive'].includes(s.action) || s.stamp || JSON.stringify(s.after ?? '').includes(JSON.stringify(docNo))) out.push({ ...s, fromDoc })
    }
  }
  for (const [key, rows] of namedBy) {
    const [k, oid] = key.split(/:(.*)/s) as [HistoryKind, string]
    const o = await open(k, oid)
    if (!o) continue
    for (const a of rows) out.push({ at: new Date(a.at).toISOString(), action: a.action, entity: a.entity, userName: a.user_name, roleName: a.role_name, before: a.before, after: a.after, fromDoc: { kind: k, id: oid, docNo: String(o.docNo) } })
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
}

export async function historyRoutes(app: FastifyInstance) {
  const db = app.db
  /** GET /api/history/:kind/:id — one document's history, oldest first. */
  app.get('/history/:kind/:id', async req => {
    const p = me(req)
    const { kind, id } = z.object({ kind: KindZ, id: z.string().min(1).max(100) }).parse(req.params)
    return withCompany(db, p.companyId, tx => docHistory(tx, p, kind, id))
  })
}
