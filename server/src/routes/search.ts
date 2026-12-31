import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { can, isScreenBased, screenCan, roleDocsSql, type Principal } from '../access.js'
import { crmSql, type CrmTable } from '../crmAccess.js'
import { me } from '../app.js'
import { POSTING_TYPES } from './postingDrafts.js'

/**
 * Search everything at once: masters (items, customers, suppliers, accounts) and documents (quotations, orders,
 * invoices, delivery notes, credit notes, receipts, purchase orders, goods receipts, bills, payments, transfers,
 * enquiries, deals, journals). Each kind is searched only when the role may see it, and documents only in the
 * branches the user works in. Answers grouped by kind, newest first, a few per kind.
 */
interface Source {
  type: string; label: string
  allowed: (p: Principal) => boolean
  /** $1 company, $2 the text (already %-wrapped), $3 branch ids or null for all, $4 the limit. Returns id, title, sub, date, ref. */
  sql: string
}
const PARTY_VIEW = (k: 'sales' | 'procurement') => (p: Principal) => can(p, 'crm', 'view') || can(p, k, 'view')
const SALES = (p: Principal) => can(p, 'sales', 'view') || can(p, 'finance', 'view')
const CRM = (p: Principal) => can(p, 'crm', 'view') || can(p, 'sales', 'view')
/** 31 Dec: how well a name fits what was typed ($5): 0 the same, 1 begins with it, 2 a word in it does, 3 has it, 4 only its
 *  words. The best fit comes first, before a kind is cut to its few rows (src/lib/searchRank.ts ranks the same way). */
const RANK = (...cols: string[]) => `LEAST(${cols.map(c => `CASE WHEN lower(${c})=$5 THEN 0 WHEN starts_with(lower(${c}), $5) THEN 1 WHEN position(' ' || $5 IN lower(${c})) > 0 THEN 2 WHEN position($5 IN lower(${c})) > 0 THEN 3 ELSE 4 END`).join(', ')})`
/** Masters, enquiries and deals belong to no branch: $3 is still bound, so name its type. */
/** Filled in per person when the query runs: documents by role (16 Dec). */
/** Filled in the same way: the CRM records this person sees, by branch, team and owner (CRM stage 0). */
const CRM_RULE = (alias: string, table: CrmTable) => `/*CRM:${alias}:${table}*/`
const ROLE_DOCS = (alias: string) => `/*ROLE_DOCS:${alias}*/`
/** The screen each result group belongs to: a role given screens one by one (16 Dec) searches only those. */
const TYPE_SCREEN: Record<string, string> = {
  'customers': 'crm:customers', 'suppliers': 'crm:suppliers', 'items': 'inventory:items', 'accounts': 'finance:accounts',
  'quotations': 'sales:quotations', 'sales-orders': 'sales:orders', 'invoices': 'sales:invoices', 'delivery-notes': 'sales:orders',
  'credit-notes': 'sales:returns', 'receipts': 'finance:receipts', 'enquiries': 'sales:enquiries', 'deals': 'crm:pipeline',
  'purchase-orders': 'procurement:orders', 'goods-receipts': 'procurement:receipts', 'bills': 'finance:bills',
  'supplier-payments': 'finance:supplier-payments', 'transfers': 'inventory:transfers', 'journals': 'finance:journal',
  'deposits': 'finance:customer-advances', 'supplier-advances': 'procurement:advances', 'purchase-returns': 'procurement:returns', 'landed-costs': 'procurement:landed-costs', 'material-requests': 'procurement:requests',
  'rfqs': 'procurement:rfqs', 'cheques': 'finance:cheques', 'stock-entries': 'inventory:entries',
}
const ANY_BR = `($3::text[] IS NULL OR TRUE)`
const BR = (col: string) => `($3::text[] IS NULL OR ${col} = ANY($3))`
const WH_BR = (wh: string) => `($3::text[] IS NULL OR EXISTS (SELECT 1 FROM warehouse w WHERE w.company_id=$1 AND w.id=${wh} AND w.branch_id = ANY($3)))`

export const SOURCES: Source[] = [
  { type: 'items', label: 'Items', allowed: p => can(p, 'inventory', 'view') || can(p, 'sales', 'view'),
    sql: `SELECT sku AS id, sku || ' · ' || name AS title, concat_ws(' · ', NULLIF(barcode, ''), category, NULLIF(brand, ''), CASE WHEN active THEN NULL ELSE 'inactive' END) AS sub, NULL::date AS date, NULL AS ref
            FROM item WHERE company_id=$1 AND ${ANY_BR} AND (sku ILIKE $2 OR name ILIKE $2 OR barcode ILIKE $2 OR part_number ILIKE $2 OR old_code ILIKE $2 OR EXISTS (SELECT 1 FROM item_barcode b WHERE b.company_id=$1 AND b.sku=item.sku AND b.barcode ILIKE $2))
           ORDER BY active DESC, ${RANK('sku', 'name', 'barcode')}, sku LIMIT $4` },
  { type: 'customers', label: 'Customers', allowed: PARTY_VIEW('sales'),
    sql: `SELECT id, name AS title, concat_ws(' · ', code, NULLIF(city, ''), NULLIF(phone, ''), CASE WHEN active THEN NULL ELSE 'inactive' END) AS sub, NULL::date AS date, NULL AS ref
            FROM party WHERE company_id=$1 AND ${ANY_BR} AND kind='customer' AND (name ILIKE $2 OR code ILIKE $2 OR phone ILIKE $2 OR email ILIKE $2 OR trn ILIKE $2 OR contact ILIKE $2)
           ORDER BY active DESC, ${RANK('name', 'code')}, name LIMIT $4` },
  { type: 'suppliers', label: 'Suppliers', allowed: PARTY_VIEW('procurement'),
    sql: `SELECT id, name AS title, concat_ws(' · ', code, NULLIF(city, ''), NULLIF(phone, ''), CASE WHEN active THEN NULL ELSE 'inactive' END) AS sub, NULL::date AS date, NULL AS ref
            FROM party WHERE company_id=$1 AND ${ANY_BR} AND kind='supplier' AND (name ILIKE $2 OR code ILIKE $2 OR phone ILIKE $2 OR email ILIKE $2 OR trn ILIKE $2 OR contact ILIKE $2)
           ORDER BY active DESC, ${RANK('name', 'code')}, name LIMIT $4` },
  { type: 'accounts', label: 'Accounts', allowed: p => can(p, 'finance', 'view'),
    sql: `SELECT code AS id, code || ' · ' || name AS title, initcap(type::text) AS sub, NULL::date AS date, NULL AS ref
            FROM account WHERE company_id=$1 AND ${ANY_BR} AND (code ILIKE $2 OR name ILIKE $2) ORDER BY ${RANK('code', 'name')}, code LIMIT $4` },
  { type: 'quotations', label: 'Quotations', allowed: SALES,
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, d.status::text) AS sub, d.doc_date AS date, NULL AS ref
            FROM quotation d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR c.name ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'sales-orders', label: 'Sales orders', allowed: SALES,
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, NULLIF(d.customer_ref, ''), d.status::text) AS sub, d.doc_date AS date, NULL AS ref
            FROM sales_order d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR c.name ILIKE $2 OR d.customer_ref ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'invoices', label: 'Sales invoices', allowed: SALES,
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, NULLIF(d.customer_ref, ''), 'AED ' || to_char(d.total, 'FM999,999,990.00'), CASE WHEN d.paid + d.credited >= d.total THEN 'paid' ELSE 'unpaid' END) AS sub, d.doc_date AS date, NULL AS ref
            FROM sales_invoice d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR c.name ILIKE $2 OR d.customer_ref ILIKE $2) AND ${BR('d.branch_id')}${ROLE_DOCS('d')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'delivery-notes', label: 'Delivery notes', allowed: SALES,
    // a delivery note sent from the order (before its invoice) shows its order, and opens the order
    // 15 Dec: one over several orders names them all (and the invoices that billed it after delivery)
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, 'for ' || COALESCE(v.doc_no,
              (SELECT string_agg(DISTINCT x.doc_no, ', ') FROM delivery_invoice di JOIN sales_invoice x ON x.company_id=di.company_id AND x.id=di.invoice_id WHERE di.company_id=d.company_id AND di.delivery_id=d.id),
              (SELECT string_agg(DISTINCT so.doc_no, ', ') FROM delivery_note_line l JOIN sales_order so ON so.company_id=l.company_id AND so.id=l.so_id WHERE l.company_id=d.company_id AND l.delivery_id=d.id),
              o.doc_no)) AS sub, d.doc_date AS date,
            COALESCE(d.invoice_id, 'so:' || d.so_id) AS ref
            FROM delivery_note d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id LEFT JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id
            LEFT JOIN sales_order o ON o.company_id=d.company_id AND o.id=d.so_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR c.name ILIKE $2) AND ${BR('COALESCE(v.branch_id, o.branch_id, (SELECT w.branch_id FROM warehouse w WHERE w.company_id=d.company_id AND w.id=d.wh))')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'credit-notes', label: 'Credit notes', allowed: SALES,
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, 'against ' || v.doc_no) AS sub, d.doc_date AS date, NULL AS ref
            FROM credit_note d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id LEFT JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR c.name ILIKE $2) AND ${BR('COALESCE(v.branch_id, d.branch_id)')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'receipts', label: 'Customer receipts', allowed: p => can(p, 'finance', 'view') || can(p, 'sales', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, NULLIF(d.reference, ''), 'AED ' || to_char(d.amount, 'FM999,999,990.00')) AS sub, d.doc_date AS date, NULL AS ref
            FROM customer_receipt d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR c.name ILIKE $2 OR d.reference ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'enquiries', label: 'Enquiries', allowed: CRM,
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, d.subject, d.status::text) AS sub, d.doc_date AS date, NULL AS ref
            FROM enquiry d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
           WHERE d.company_id=$1 AND ${ANY_BR} AND (d.doc_no ILIKE $2 OR c.name ILIKE $2 OR d.subject ILIKE $2)${CRM_RULE('d', 'enquiry')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'deals', label: 'Pipeline deals', allowed: CRM,
    sql: `SELECT d.id, d.doc_no || ' · ' || d.title AS title, concat_ws(' · ', c.name, d.stage::text) AS sub, NULL::date AS date, NULL AS ref
            FROM deal d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
           WHERE d.company_id=$1 AND ${ANY_BR} AND (d.doc_no ILIKE $2 OR c.name ILIKE $2 OR d.title ILIKE $2)${CRM_RULE('d', 'deal')} ORDER BY d.doc_no DESC LIMIT $4` },
  { type: 'purchase-orders', label: 'Purchase orders', allowed: p => can(p, 'procurement', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', s.name, NULLIF(d.supplier_ref, ''), d.status::text) AS sub, d.doc_date AS date, NULL AS ref
            FROM purchase_order d JOIN party s ON s.company_id=d.company_id AND s.id=d.supplier_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR s.name ILIKE $2 OR d.supplier_ref ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'goods-receipts', label: 'Goods receipts', allowed: p => can(p, 'procurement', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', s.name, 'for ' || COALESCE(
              -- a receipt of several orders names every one (UAT 15 Dec), the order on the header first
              (SELECT string_agg(x.doc_no, ', ' ORDER BY x.doc_no IS DISTINCT FROM o.doc_no, x.doc_no) FROM (SELECT DISTINCT po.doc_no FROM goods_receipt_line gl
                 JOIN purchase_order po ON po.company_id=gl.company_id AND po.id=gl.po_id WHERE gl.company_id=d.company_id AND gl.receipt_id=d.id) x), o.doc_no), NULLIF(d.delivery_note, '')) AS sub, d.doc_date AS date, d.po_id AS ref
            FROM goods_receipt d JOIN party s ON s.company_id=d.company_id AND s.id=d.supplier_id LEFT JOIN purchase_order o ON o.company_id=d.company_id AND o.id=d.po_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR s.name ILIKE $2 OR d.delivery_note ILIKE $2) AND ${WH_BR('d.wh')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'bills', label: 'Purchase bills', allowed: p => can(p, 'finance', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', s.name, NULLIF(d.supplier_invoice_no, ''), 'AED ' || to_char(d.total, 'FM999,999,990.00')) AS sub, d.doc_date AS date, NULL AS ref
            FROM purchase_bill d JOIN party s ON s.company_id=d.company_id AND s.id=d.supplier_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR s.name ILIKE $2 OR d.supplier_invoice_no ILIKE $2) AND ${BR('d.branch_id')}${ROLE_DOCS('d')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'supplier-payments', label: 'Supplier payments', allowed: p => can(p, 'finance', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', s.name, NULLIF(d.reference, ''), 'AED ' || to_char(d.amount, 'FM999,999,990.00')) AS sub, d.doc_date AS date, NULL AS ref
            FROM supplier_payment d JOIN party s ON s.company_id=d.company_id AND s.id=d.supplier_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR s.name ILIKE $2 OR d.reference ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'transfers', label: 'Transfers', allowed: p => can(p, 'inventory', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', f.name || ' → ' || t.name, d.status::text) AS sub, d.doc_date AS date, NULL AS ref
            FROM transfer d JOIN warehouse f ON f.company_id=d.company_id AND f.id=d.from_wh JOIN warehouse t ON t.company_id=d.company_id AND t.id=d.to_wh
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR f.name ILIKE $2 OR t.name ILIKE $2) AND ($3::text[] IS NULL OR f.branch_id = ANY($3) OR t.branch_id = ANY($3))
           ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'journals', label: 'Journals', allowed: p => can(p, 'finance', 'view'),
    sql: `SELECT j.source_id AS id, j.doc_no AS title, j.narration AS sub, j.journal_date AS date, NULL AS ref
            FROM journal j WHERE j.company_id=$1 AND j.source_type='manual' AND (j.doc_no ILIKE $2 OR j.narration ILIKE $2) AND (j.branch_id IS NULL OR ${BR('j.branch_id')})
           ORDER BY j.journal_date DESC, j.doc_no DESC LIMIT $4` },
  // client list 23 Dec (CR-06): every other document with a number is found too
  { type: 'deposits', label: 'Customer deposits', allowed: p => can(p, 'finance', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, NULLIF(d.ref, ''), 'AED ' || to_char(d.amount, 'FM999,999,990.00')) AS sub, d.doc_date AS date, NULL AS ref
            FROM party_advance d JOIN party c ON c.company_id=d.company_id AND c.id=d.party_id
           WHERE d.company_id=$1 AND d.kind='customer' AND (d.doc_no ILIKE $2 OR c.name ILIKE $2 OR d.ref ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'supplier-advances', label: 'Supplier advances', allowed: p => can(p, 'finance', 'view') || can(p, 'procurement', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, NULLIF(d.ref, ''), 'AED ' || to_char(d.amount, 'FM999,999,990.00')) AS sub, d.doc_date AS date, NULL AS ref
            FROM party_advance d JOIN party c ON c.company_id=d.company_id AND c.id=d.party_id
           WHERE d.company_id=$1 AND d.kind='supplier' AND (d.doc_no ILIKE $2 OR c.name ILIKE $2 OR d.ref ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'purchase-returns', label: 'Purchase returns', allowed: p => can(p, 'procurement', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', s.name, d.debit_note_no, 'AED ' || to_char(d.total, 'FM999,999,990.00')) AS sub, d.doc_date AS date, NULL AS ref
            FROM purchase_return d JOIN party s ON s.company_id=d.company_id AND s.id=d.supplier_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR d.debit_note_no ILIKE $2 OR s.name ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'landed-costs', label: 'Landed costs', allowed: p => can(p, 'procurement', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', 'for ' || g.doc_no, s.name, NULLIF(d.supplier_invoice_no, '')) AS sub, d.doc_date AS date, NULL AS ref
            FROM landed_voucher d LEFT JOIN goods_receipt g ON g.company_id=d.company_id AND g.id=d.receipt_id LEFT JOIN party s ON s.company_id=d.company_id AND s.id=d.supplier_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR s.name ILIKE $2 OR d.supplier_invoice_no ILIKE $2) AND ${WH_BR('g.wh')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'material-requests', label: 'Material requests', allowed: p => can(p, 'procurement', 'view') || can(p, 'inventory', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', NULLIF(d.purpose, ''), replace(d.status::text, '_', ' ')) AS sub, d.doc_date AS date, NULL AS ref
            FROM material_request d WHERE d.company_id=$1 AND d.doc_no ILIKE $2 AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'rfqs', label: 'Requests for quotation', allowed: p => can(p, 'procurement', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, replace(d.status::text, '_', ' ') AS sub, d.doc_date AS date, NULL AS ref
            FROM rfq d WHERE d.company_id=$1 AND d.doc_no ILIKE $2 AND ${BR('d.branch_id')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'return-requests', label: 'Return requests', allowed: p => can(p, 'sales', 'view') || can(p, 'finance', 'view') || can(p, 'procurement', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, NULLIF(d.reason, ''), d.status::text) AS sub, d.doc_date AS date, NULL AS ref
            FROM return_request d JOIN party c ON c.company_id=d.company_id AND c.id=d.party_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR c.name ILIKE $2) AND ${BR('d.branch_id')}/*RETURN_KINDS*/ ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  { type: 'cheques', label: 'Cheques', allowed: p => can(p, 'finance', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', c.name, d.cheque_no, 'AED ' || to_char(d.amount, 'FM999,999,990.00')) AS sub, d.received_on AS date, NULL AS ref
            FROM pdc d JOIN party c ON c.company_id=d.company_id AND c.id=d.party_id
           WHERE d.company_id=$1 AND (d.doc_no ILIKE $2 OR d.cheque_no ILIKE $2 OR c.name ILIKE $2) AND ${BR('d.branch_id')} ORDER BY d.received_on DESC, d.doc_no DESC LIMIT $4` },
  { type: 'stock-entries', label: 'Stock entries', allowed: p => can(p, 'inventory', 'view'),
    sql: `SELECT d.id, d.doc_no AS title, concat_ws(' · ', d.purpose, NULLIF(d.reason, '')) AS sub, d.doc_date AS date, NULL AS ref
            FROM stock_adjustment d WHERE d.company_id=$1 AND d.doc_no ILIKE $2 AND ${WH_BR('d.wh')} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $4` },
  // drafts: of the kinds the role sees, or the person's own
  { type: 'drafts', label: 'Drafts', allowed: () => true,
    sql: `SELECT d.id, d.draft_no AS title, concat_ws(' · ', NULLIF(d.party_name, ''), NULLIF(d.summary, ''), 'draft') AS sub, d.doc_date AS date, NULL AS ref
            FROM posting_draft d WHERE d.company_id=$1 AND d.status IN ('draft','submitting') AND (d.draft_no ILIKE $2 OR d.party_name ILIKE $2) AND (d.branch_id IS NULL OR ${BR('d.branch_id')})/*DRAFT_KINDS*/ ORDER BY d.updated_at DESC LIMIT $4` },
]

export interface SearchGroup { type: string; label: string; hits: { id: string; title: string; sub: string; date: string | null; ref: string | null }[] }

/** The drafts a person may see: the kinds their role reads (as on Drafts); a role given screens one by one finds its own. */
const lit = (x: string) => `'${x.replace(/'/g, "''")}'`
function draftKinds(p: Principal) {
  const own = `d.created_by=${lit(p.userId)}`
  const kinds = isScreenBased(p.perms) ? [] : Object.entries(POSTING_TYPES).filter(([, t]) => t.modules.some(m => can(p, m, 'view'))).map(([k]) => lit(k))
  return ` AND (${own}${kinds.length ? ` OR d.doc_type IN (${kinds.join(',')})` : ''})`
}
function returnKinds(p: Principal) {
  const on = (k: 'sales' | 'purchase') => (k === 'sales' ? can(p, 'sales', 'view') || can(p, 'finance', 'view') : can(p, 'procurement', 'view')) && (!isScreenBased(p.perms) || screenCan(p.perms, k === 'sales' ? 'sales:returns' : 'procurement:returns', 'view'))
  const kinds = (['sales', 'purchase'] as const).filter(on).map(lit)
  return kinds.length ? ` AND d.kind IN (${kinds.join(',')})` : ' AND false'
}

export async function searchRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/search', async req => {
    const p = me(req)
    const q = z.object({ q: z.string().trim().max(80).default(''), limit: z.coerce.number().int().min(1).max(20).default(6) }).parse(req.query)
    if (q.q.length < 2 && !/^\d+$/.test(q.q)) return { q: q.q, groups: [] as SearchGroup[] }
    // words in between are skipped: "majaz works" finds Al Majaz Electrical Works (UAT 8 Dec: "searching in between")
    const like = `%${q.q.split(/\s+/).filter(Boolean).map(w => w.replace(/[\\%_]/g, c => `\\${c}`)).join('%')}%`
    const typed = q.q.toLowerCase().split(/\s+/).filter(Boolean).join(' ')
    const branches = p.branches === 'all' ? null : p.branches
    const groups = await withCompany(db, p.companyId, async tx => {
      const out: SearchGroup[] = []
      for (const s of SOURCES) {
        if (!s.allowed(p)) continue
        if (isScreenBased(p.perms) && TYPE_SCREEN[s.type] && !screenCan(p.perms, TYPE_SCREEN[s.type]!, 'view')) continue
        const sql = s.sql.replace(/\/\*ROLE_DOCS:(\w+)\*\//g, (_m, a: string) => roleDocsSql(p, a)).replace(/\/\*CRM:(\w+):(\w+)\*\//g, (_m, a: string, t: string) => crmSql(p, a, t as CrmTable)).replace('/*DRAFT_KINDS*/', draftKinds(p)).replace('/*RETURN_KINDS*/', returnKinds(p))
        // documents newest first, but those with this very number, or of the company named in full, before the others
        const party = /JOIN party (\w+) ON/.exec(sql)?.[1]
        const ranked = sql.includes('$5') ? sql : sql.replace(/ORDER BY (?=d\.(?:doc_date|doc_no|received_on|updated_at) DESC)/, `ORDER BY (lower(${sql.includes('d.draft_no') ? 'd.draft_no' : 'd.doc_no'})=$5${party ? ` OR lower(${party}.name)=$5` : ''}) DESC, `)
        const r = await tx.query<{ id: string; title: string; sub: string | null; date: string | Date | null; ref: string | null }>(ranked, [p.companyId, like, branches, q.limit, ...(ranked.includes('$5') ? [typed] : [])])
        if (r.rows.length) out.push({ type: s.type, label: s.label, hits: r.rows.map(x => ({ id: x.id, title: x.title, sub: x.sub ?? '', date: x.date == null ? null : (x.date instanceof Date ? x.date.toISOString() : String(x.date)).slice(0, 10), ref: x.ref })) })
      }
      return out
    })
    return { q: q.q, groups }
  })
}
