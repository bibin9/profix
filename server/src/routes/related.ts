import { DN_STATUS } from './deliveryNotes.js'
import type { FastifyInstance } from 'fastify'
import { withCompany, type Tx } from '../db.js'
import { can, isScreenBased, screenCan, notFound, forbidden, type Principal } from '../access.js'
import { crmVisible } from '../crmAccess.js'
import { me } from '../app.js'

/*
 * Client list 23 Dec (CR-04, CR-05): the related transactions of any document, before and after it, each with its number,
 * date and status. The links are the ones the documents themselves keep (a delivery's order, a receipt's invoices, a
 * deposit's allocations ...). A document the person may not open, by role or branch, is named without a link or amount.
 */

export const RELATED_TYPES = ['enquiry', 'quote', 'so', 'dn', 'invoice', 'receipt', 'deposit', 'credit', 'mr', 'rfq', 'po', 'grn', 'bill', 'payment', 'advance', 'return', 'landed', 'transfer'] as const
export type RelatedType = typeof RELATED_TYPES[number]
export interface RelatedRow { type: RelatedType; id: string; no: string; date: string; status: string; amount: string | null; open: boolean; here?: boolean }
type Ids = Partial<Record<RelatedType, Set<string>>>

const sales = (p: Principal) => can(p, 'sales', 'view') || can(p, 'finance', 'view')
const fin = (p: Principal) => can(p, 'finance', 'view')
const proc = (p: Principal) => can(p, 'procurement', 'view')
const inv = (p: Principal) => can(p, 'inventory', 'view')
/** How each kind is read: who may open it, the screen it is on (roles given screens one by one), and its columns. $1 company, $2 ids. */
const KINDS: Record<RelatedType, { may: (p: Principal) => boolean; screen: string; sql: string }> = {
  enquiry: { may: p => can(p, 'crm', 'view') || can(p, 'sales', 'view'), screen: 'sales:enquiries', sql: `SELECT id, doc_no, doc_date, status::text AS status, NULL::numeric AS amount, NULL::text AS branch FROM enquiry WHERE company_id=$1 AND id = ANY($2)` },
  quote: { may: sales, screen: 'sales:quotations', sql: `SELECT id, doc_no, doc_date, CASE WHEN status::text IN ('draft','ready','sent') AND valid_until < CURRENT_DATE THEN 'expired' ELSE status::text END AS status, total AS amount, branch_id AS branch FROM quotation WHERE company_id=$1 AND id = ANY($2)` },
  so: { may: sales, screen: 'sales:orders', sql: `SELECT id, doc_no, doc_date, status::text AS status, total AS amount, branch_id AS branch FROM sales_order WHERE company_id=$1 AND id = ANY($2)` },
  dn: { may: sales, screen: 'sales:orders', sql: `SELECT d.id, d.doc_no, d.doc_date, ${DN_STATUS} AS status, NULL::numeric AS amount, w.branch_id AS branch FROM delivery_note d JOIN warehouse w ON w.company_id=d.company_id AND w.id=d.wh WHERE d.company_id=$1 AND d.id = ANY($2)` },
  invoice: { may: sales, screen: 'sales:invoices', sql: `SELECT id, doc_no, doc_date, CASE WHEN paid + credited >= total THEN 'Paid' WHEN paid + credited > 0 THEN 'Partly paid' WHEN due_date < CURRENT_DATE THEN 'Overdue' ELSE 'Unpaid' END AS status, total AS amount, branch_id AS branch FROM sales_invoice WHERE company_id=$1 AND id = ANY($2)` },
  receipt: { may: fin, screen: 'finance:receipts', sql: `SELECT r.id, r.doc_no, r.doc_date, CASE WHEN EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=r.company_id AND x.source_id=r.id) THEN 'Reversed' ELSE 'Paid' END AS status, r.amount, r.branch_id AS branch FROM customer_receipt r WHERE r.company_id=$1 AND r.id = ANY($2)` },
  deposit: { may: fin, screen: 'finance:customer-advances', sql: ADV() },
  credit: { may: sales, screen: 'sales:returns', sql: `SELECT c.id, c.doc_no, c.doc_date, 'Credited' AS status, c.total AS amount, COALESCE(v.branch_id, c.branch_id) AS branch FROM credit_note c LEFT JOIN sales_invoice v ON v.company_id=c.company_id AND v.id=c.invoice_id WHERE c.company_id=$1 AND c.id = ANY($2)` },
  mr: { may: p => proc(p) || inv(p), screen: 'procurement:requests', sql: `SELECT id, doc_no, doc_date, status::text AS status, NULL::numeric AS amount, branch_id AS branch FROM material_request WHERE company_id=$1 AND id = ANY($2)` },
  rfq: { may: proc, screen: 'procurement:rfqs', sql: `SELECT id, doc_no, doc_date, status::text AS status, NULL::numeric AS amount, branch_id AS branch FROM rfq WHERE company_id=$1 AND id = ANY($2)` },
  po: { may: proc, screen: 'procurement:orders', sql: `SELECT id, doc_no, doc_date, status::text AS status, total AS amount, branch_id AS branch FROM purchase_order WHERE company_id=$1 AND id = ANY($2)` },
  grn: { may: proc, screen: 'procurement:receipts', sql: `SELECT id, doc_no, doc_date, 'Received' AS status, NULL::numeric AS amount, branch_id AS branch FROM goods_receipt WHERE company_id=$1 AND id = ANY($2)` },
  // a bill is read by those who may see Finance only (as its list and the search): for others it is named without a link (26 Dec: it opened "Bill not found")
  bill: { may: fin, screen: 'finance:bills', sql: `SELECT id, doc_no, doc_date, CASE WHEN paid >= total THEN 'Paid' WHEN paid > 0 THEN 'Partly paid' WHEN due_date < CURRENT_DATE THEN 'Overdue' ELSE 'Unpaid' END AS status, total AS amount, branch_id AS branch FROM purchase_bill WHERE company_id=$1 AND id = ANY($2)` },
  payment: { may: fin, screen: 'finance:supplier-payments', sql: `SELECT r.id, r.doc_no, r.doc_date, CASE WHEN EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=r.company_id AND x.source_id=r.id) THEN 'Reversed' ELSE 'Paid' END AS status, r.amount, r.branch_id AS branch FROM supplier_payment r WHERE r.company_id=$1 AND r.id = ANY($2)` },
  advance: { may: p => fin(p) || proc(p), screen: 'procurement:advances', sql: ADV() },
  return: { may: proc, screen: 'procurement:returns', sql: `SELECT id, doc_no, doc_date, 'Returned' AS status, total AS amount, branch_id AS branch FROM purchase_return WHERE company_id=$1 AND id = ANY($2)` },
  landed: { may: proc, screen: 'procurement:landed-costs', sql: `SELECT l.id, l.doc_no, l.doc_date, 'Posted' AS status, l.total AS amount, g.branch_id AS branch FROM landed_voucher l LEFT JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id WHERE l.company_id=$1 AND l.id = ANY($2)` },
  transfer: { may: inv, screen: 'inventory:transfers', sql: `SELECT id, doc_no, doc_date, status::text AS status, NULL::numeric AS amount, NULL::text AS branch FROM transfer WHERE company_id=$1 AND id = ANY($2)` },
}
/** A deposit or advance: how much of it is set against documents so far (its status). */
function ADV() {
  return `SELECT a.id, a.doc_no, a.doc_date, CASE WHEN COALESCE(u.used, 0) <= 0 THEN 'Unallocated' WHEN u.used >= a.amount THEN CASE WHEN COALESCE(u.back, 0) >= a.amount THEN 'Refunded' ELSE 'Allocated' END ELSE 'Partly allocated' END AS status, a.amount, a.branch_id AS branch
     FROM party_advance a LEFT JOIN (SELECT advance_id, sum(amount) AS used, sum(amount) FILTER (WHERE kind='refund') AS back FROM party_advance_use WHERE company_id=$1 GROUP BY advance_id) u ON u.advance_id=a.id WHERE a.company_id=$1 AND a.id = ANY($2)`
}
/** The order the rows are listed in: as the process runs. */
const ORDER = RELATED_TYPES

const mayOpen = (p: Principal, t: RelatedType) => KINDS[t].may(p) && (!isScreenBased(p.perms) || screenCan(p.perms, KINDS[t].screen, 'view'))

export async function relatedOf(tx: Tx, p: Principal, type: RelatedType, id: string): Promise<RelatedRow[]> {
  const c = p.companyId
  const ids: Ids = { [type]: new Set([id]) }
  const has = (t: RelatedType) => [...(ids[t] ?? [])]
  /** Add what a query finds. $1 company, $2 the ids it starts from. */
  const find = async (to: RelatedType, from: RelatedType, sql: string) => {
    const f = has(from)
    if (!f.length) return
    for (const r of (await tx.query<{ id: string | null }>(sql, [c, f])).rows) if (r.id) (ids[to] ??= new Set()).add(r.id)
  }
  const salesSide = ['enquiry', 'quote', 'so', 'dn', 'invoice', 'receipt', 'deposit', 'credit'].includes(type)
  if (salesSide) {
    // back to the orders and invoices the document belongs to ...
    if (type === 'receipt') await find('invoice', 'receipt', `SELECT invoice_id AS id FROM customer_receipt_allocation WHERE company_id=$1 AND receipt_id = ANY($2)`)
    if (type === 'credit') await find('invoice', 'credit', `SELECT invoice_id AS id FROM credit_note WHERE company_id=$1 AND id = ANY($2)`)
    if (type === 'deposit') {
      await find('invoice', 'deposit', `SELECT doc_id AS id FROM party_advance_use WHERE company_id=$1 AND advance_id = ANY($2) AND doc_id IS NOT NULL GROUP BY doc_id HAVING sum(amount) > 0`)
      await find('so', 'deposit', `SELECT order_id AS id FROM party_advance WHERE company_id=$1 AND id = ANY($2)`)
      // money left from a receipt, or a credit note above what its invoice owed, names where it came from
      await find('receipt', 'deposit', `SELECT r.id FROM party_advance a JOIN customer_receipt r ON r.company_id=a.company_id AND a.ref = 'Receipt ' || r.doc_no WHERE a.company_id=$1 AND a.id = ANY($2)`)
      await find('credit', 'deposit', `SELECT r.id FROM party_advance a JOIN credit_note r ON r.company_id=a.company_id AND a.ref = 'Credit note ' || r.doc_no WHERE a.company_id=$1 AND a.id = ANY($2)`)
    }
    if (type === 'dn') {
      await find('invoice', 'dn', `SELECT invoice_id AS id FROM delivery_note WHERE company_id=$1 AND id = ANY($2) UNION SELECT invoice_id FROM delivery_invoice WHERE company_id=$1 AND delivery_id = ANY($2)`)
      await find('so', 'dn', `SELECT so_id AS id FROM delivery_note WHERE company_id=$1 AND id = ANY($2) UNION SELECT so_id FROM delivery_note_line WHERE company_id=$1 AND delivery_id = ANY($2)`)
    }
    if (type === 'enquiry') await find('quote', 'enquiry', `SELECT quote_id AS id FROM enquiry WHERE company_id=$1 AND id = ANY($2)`)
    if (type === 'enquiry' || type === 'quote') await find('so', 'quote', `SELECT id FROM sales_order WHERE company_id=$1 AND quotation_id = ANY($2) UNION SELECT merged_into_so FROM quotation WHERE company_id=$1 AND id = ANY($2)`)
    await find('so', 'invoice', `SELECT so_id AS id FROM sales_invoice WHERE company_id=$1 AND id = ANY($2) UNION SELECT so_id FROM sales_invoice_line WHERE company_id=$1 AND invoice_id = ANY($2)`)
    await find('quote', 'so', `SELECT quotation_id AS id FROM sales_order WHERE company_id=$1 AND id = ANY($2) UNION SELECT id FROM quotation WHERE company_id=$1 AND merged_into_so = ANY($2)`)
    await find('enquiry', 'quote', `SELECT id FROM enquiry WHERE company_id=$1 AND quote_id = ANY($2)`)
    // ... and on to everything that came from them. From an invoice, a receipt or a credit note, only its own invoices' papers.
    if (['enquiry', 'quote', 'so', 'dn', 'deposit'].includes(type)) await find('invoice', 'so', `SELECT id FROM sales_invoice WHERE company_id=$1 AND so_id = ANY($2) UNION SELECT invoice_id FROM sales_invoice_line WHERE company_id=$1 AND so_id = ANY($2)`)
    if (type !== 'dn') {
      if (['enquiry', 'quote', 'so', 'deposit'].includes(type)) await find('dn', 'so', `SELECT id FROM delivery_note WHERE company_id=$1 AND so_id = ANY($2) UNION SELECT delivery_id FROM delivery_note_line WHERE company_id=$1 AND so_id = ANY($2)`)
      await find('dn', 'invoice', `SELECT id FROM delivery_note WHERE company_id=$1 AND invoice_id = ANY($2) UNION SELECT delivery_id FROM delivery_invoice WHERE company_id=$1 AND invoice_id = ANY($2)`)
    }
    if (type !== 'receipt') await find('receipt', 'invoice', `SELECT receipt_id AS id FROM customer_receipt_allocation WHERE company_id=$1 AND invoice_id = ANY($2)`)
    if (type !== 'deposit') {
      await find('deposit', 'invoice', `SELECT advance_id AS id FROM party_advance_use WHERE company_id=$1 AND doc_id = ANY($2) GROUP BY advance_id, doc_id HAVING sum(amount) > 0`)
      await find('deposit', 'so', `SELECT id FROM party_advance WHERE company_id=$1 AND kind='customer' AND order_id = ANY($2)`)
      if (type === 'receipt') await find('deposit', 'receipt', `SELECT a.id FROM customer_receipt r JOIN party_advance a ON a.company_id=r.company_id AND a.kind='customer' AND a.ref = 'Receipt ' || r.doc_no WHERE r.company_id=$1 AND r.id = ANY($2)`)
      if (type === 'credit') await find('deposit', 'credit', `SELECT a.id FROM credit_note r JOIN party_advance a ON a.company_id=r.company_id AND a.kind='customer' AND a.ref = 'Credit note ' || r.doc_no WHERE r.company_id=$1 AND r.id = ANY($2)`)
    }
    if (type !== 'credit') await find('credit', 'invoice', `SELECT id FROM credit_note WHERE company_id=$1 AND invoice_id = ANY($2)`)
    if (type === 'so') await find('rfq', 'so', `SELECT id FROM rfq WHERE company_id=$1 AND so_id = ANY($2)`)
    // 26 Dec: what was bought or moved for the order, and the goods receipts of those purchase orders
    if (['enquiry', 'quote', 'so'].includes(type)) {
      await find('po', 'so', `SELECT source_id AS id FROM sales_order_source WHERE company_id=$1 AND source_type='po' AND so_id = ANY($2)`)
      await find('transfer', 'so', `SELECT source_id AS id FROM sales_order_source WHERE company_id=$1 AND source_type='transfer' AND so_id = ANY($2)`)
      await find('grn', 'po', `SELECT id FROM goods_receipt WHERE company_id=$1 AND po_id = ANY($2) UNION SELECT receipt_id FROM goods_receipt_line WHERE company_id=$1 AND po_id = ANY($2)`)
    }
  } else {
    const POGRN = `SELECT po_id AS id FROM goods_receipt WHERE company_id=$1 AND id = ANY($2) UNION SELECT po_id FROM goods_receipt_line WHERE company_id=$1 AND receipt_id = ANY($2)`
    if (type === 'transfer') await find('mr', 'transfer', `SELECT m.id FROM material_request m WHERE m.company_id=$1 AND EXISTS (SELECT 1 FROM unnest($2::text[]) x WHERE x = ANY(m.transfer_ids))`)
    if (type === 'payment') await find('bill', 'payment', `SELECT bill_id AS id FROM supplier_payment_allocation WHERE company_id=$1 AND payment_id = ANY($2)`)
    if (type === 'advance') {
      await find('bill', 'advance', `SELECT doc_id AS id FROM party_advance_use WHERE company_id=$1 AND advance_id = ANY($2) AND doc_id IS NOT NULL GROUP BY doc_id HAVING sum(amount) > 0`)
      await find('po', 'advance', `SELECT order_id AS id FROM party_advance WHERE company_id=$1 AND id = ANY($2)`)
      // what a payment left on account names the payment
      await find('payment', 'advance', `SELECT r.id FROM party_advance a JOIN supplier_payment r ON r.company_id=a.company_id AND a.ref = 'Payment ' || r.doc_no WHERE a.company_id=$1 AND a.id = ANY($2)`)
      await find('return', 'advance', `SELECT r.id FROM party_advance a JOIN purchase_return r ON r.company_id=a.company_id AND a.ref = 'Debit note ' || r.debit_note_no WHERE a.company_id=$1 AND a.id = ANY($2)`)
    }
    if (type === 'return') {
      await find('po', 'return', `SELECT po_id AS id FROM purchase_return WHERE company_id=$1 AND id = ANY($2)`)
      await find('bill', 'return', `SELECT bill_id AS id FROM purchase_return WHERE company_id=$1 AND id = ANY($2)`)
    }
    if (type === 'landed') {
      await find('grn', 'landed', `SELECT receipt_id AS id FROM landed_voucher WHERE company_id=$1 AND id = ANY($2)`)
      await find('bill', 'landed', `SELECT charge_bill_id AS id FROM landed_voucher WHERE company_id=$1 AND id = ANY($2)`)
      await find('po', 'landed', `SELECT po_id AS id FROM landed_voucher WHERE company_id=$1 AND id = ANY($2) UNION SELECT go.po_id FROM landed_voucher v JOIN goods_receipt_order go ON go.company_id=v.company_id AND go.receipt_id=v.receipt_id WHERE v.company_id=$1 AND v.id = ANY($2)`)
    }
    if (type === 'bill') await find('landed', 'bill', `SELECT id FROM landed_voucher WHERE company_id=$1 AND charge_bill_id = ANY($2)`)
    if (type === 'mr') {
      await find('rfq', 'mr', `SELECT id FROM rfq WHERE company_id=$1 AND mr_id = ANY($2)`)
      await find('transfer', 'mr', `SELECT t.id FROM material_request m JOIN transfer t ON t.company_id=m.company_id AND t.id = ANY(m.transfer_ids) WHERE m.company_id=$1 AND m.id = ANY($2)`)
    }
    if (type === 'mr' || type === 'rfq') await find('po', 'rfq', `SELECT po_id AS id FROM rfq WHERE company_id=$1 AND id = ANY($2)`)
    if (type === 'grn') await find('po', 'grn', POGRN)
    await find('po', 'bill', `SELECT po_id AS id FROM purchase_bill WHERE company_id=$1 AND id = ANY($2) UNION SELECT po_id FROM purchase_bill_line WHERE company_id=$1 AND bill_id = ANY($2)`)
    await find('rfq', 'po', `SELECT id FROM rfq WHERE company_id=$1 AND po_id = ANY($2)`)
    await find('mr', 'rfq', `SELECT mr_id AS id FROM rfq WHERE company_id=$1 AND id = ANY($2)`)
    if (type === 'rfq') await find('so', 'rfq', `SELECT so_id AS id FROM rfq WHERE company_id=$1 AND id = ANY($2)`)
    // 26 Dec: the sales orders the goods were bought or moved for
    if (['rfq', 'po', 'grn'].includes(type)) await find('so', 'po', `SELECT so_id AS id FROM sales_order_source WHERE company_id=$1 AND source_type='po' AND source_id = ANY($2)`)
    if (type === 'transfer') await find('so', 'transfer', `SELECT so_id AS id FROM sales_order_source WHERE company_id=$1 AND source_type='transfer' AND source_id = ANY($2)`)
    if (['mr', 'rfq', 'po', 'advance', 'return'].includes(type)) await find('grn', 'po', `SELECT id FROM goods_receipt WHERE company_id=$1 AND po_id = ANY($2) UNION SELECT receipt_id FROM goods_receipt_line WHERE company_id=$1 AND po_id = ANY($2)`)
    // a bill's own receipts; a bill that covers its whole order names every receipt of it
    if (type === 'bill' || type === 'payment') await find('grn', 'bill', `SELECT receipt_id AS id FROM purchase_bill_line WHERE company_id=$1 AND bill_id = ANY($2) UNION SELECT receipt_id FROM goods_receipt_billed WHERE company_id=$1 AND bill_id = ANY($2)`)
    if (['mr', 'rfq', 'po', 'advance', 'return'].includes(type)) await find('bill', 'po', `SELECT id FROM purchase_bill WHERE company_id=$1 AND po_id = ANY($2) UNION SELECT bill_id FROM purchase_bill_line WHERE company_id=$1 AND po_id = ANY($2)`)
    if (type === 'grn' || type === 'landed') await find('bill', 'grn', `SELECT bill_id AS id FROM purchase_bill_line WHERE company_id=$1 AND receipt_id = ANY($2) UNION SELECT bill_id FROM goods_receipt_billed WHERE company_id=$1 AND receipt_id = ANY($2)`)
    if (type !== 'landed') await find('landed', 'grn', `SELECT id FROM landed_voucher WHERE company_id=$1 AND receipt_id = ANY($2)`)
    if (type !== 'payment') await find('payment', 'bill', `SELECT payment_id AS id FROM supplier_payment_allocation WHERE company_id=$1 AND bill_id = ANY($2)`)
    if (type !== 'advance') {
      await find('advance', 'po', `SELECT id FROM party_advance WHERE company_id=$1 AND kind='supplier' AND order_id = ANY($2)`)
      await find('advance', 'bill', `SELECT advance_id AS id FROM party_advance_use WHERE company_id=$1 AND doc_id = ANY($2) GROUP BY advance_id, doc_id HAVING sum(amount) > 0`)
      if (type === 'payment') await find('advance', 'payment', `SELECT a.id FROM supplier_payment r JOIN party_advance a ON a.company_id=r.company_id AND a.kind='supplier' AND a.ref = 'Payment ' || r.doc_no WHERE r.company_id=$1 AND r.id = ANY($2)`)
      if (type === 'return') await find('advance', 'return', `SELECT a.id FROM purchase_return r JOIN party_advance a ON a.company_id=r.company_id AND a.kind='supplier' AND a.ref = 'Debit note ' || r.debit_note_no WHERE r.company_id=$1 AND r.id = ANY($2)`)
    }
    if (type !== 'return') await find('return', 'po', `SELECT id FROM purchase_return WHERE company_id=$1 AND po_id = ANY($2)`)
  }
  const out: RelatedRow[] = []
  for (const t of ORDER) {
    const list = has(t)
    if (!list.length) continue
    const may = mayOpen(p, t)
    for (const r of (await tx.query<{ id: string; doc_no: string; doc_date: string; status: string; amount: string | null; branch: string | null }>(`SELECT x.id, x.doc_no, to_char(x.doc_date,'YYYY-MM-DD') AS doc_date, x.status, x.amount, x.branch FROM (${KINDS[t].sql}) x ORDER BY x.doc_date, x.doc_no`, [c, list])).rows) {
      const open = may && (r.branch == null || p.branches === 'all' || p.branches.includes(r.branch)) && (t !== 'enquiry' || await crmVisible(tx, p, 'enquiry', r.id))
      const here = t === type && r.id === id
      if (here && !open) throw may ? notFound('Document') : forbidden('Your role cannot see this document.')
      out.push({ type: t, id: r.id, no: r.doc_no, date: r.doc_date, status: r.status, amount: open ? r.amount : null, open, ...(here ? { here: true } : {}) })
    }
  }
  if (!out.some(r => r.here)) throw notFound('Document')
  return out
}

export async function relatedRoutes(app: FastifyInstance) {
  app.get('/related/:type/:id', async req => {
    const p = me(req)
    const { type, id } = req.params as { type: string; id: string }
    if (!(RELATED_TYPES as readonly string[]).includes(type)) throw notFound('Document type')
    return { rows: await withCompany(app.db, p.companyId, tx => relatedOf(tx, p, type as RelatedType, id)) }
  })
}
