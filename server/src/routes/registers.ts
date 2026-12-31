import type { FastifyInstance } from 'fastify'
import { toPlain } from '../../../src/lib/richText.js'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { badRequest, canBranch, forbidden, isScreenBased, permsCan, roleDocsSql, screenCan, type Principal } from '../access.js'
import { crmSql } from '../crmAccess.js'
import { D, Decimal } from '../money.js'
import { me } from '../app.js'

/*
 * BRD 20 Dec, BR-111: the sales register and the purchase register, one page per module listing every document type
 * together (sales: enquiries, quotations, orders, delivery notes, invoices, credit notes, customer receipts; purchase:
 * material requests, RFQs, orders, goods receipts, bills, returns, landed costs, supplier payments). Read only.
 *
 * Who sees what: each document type follows the screen it belongs to (the module tick, or the screen's own tick for a
 * role given rights screen by screen), so a role sees here exactly the documents its lists show. A role that neither
 * sells, buys nor sees the books (the storekeeper) sees only the stock documents (delivery notes, goods receipts) and
 * no prices. Branch-limited users see their branches only. Sales invoices and purchase bills keep the "documents by
 * role" rule. A linked document of a type the role may not open is left out of the links.
 *
 * Amounts are in base currency, as the books keep them; returns and credit notes are negative so a type's total is what
 * was sold or bought net of what came back. Statuses are the documents' own keys (draft, ready, sent, confirmed...), so
 * a status added later (BR-104 and BR-107 Draft, Submit, Sent) shows without a change here.
 */

export type Side = 'sales' | 'purchase'
interface TypeDef { id: string; label: string; screen: string; stock?: boolean; drawer: string }
export const REGISTER_TYPES: Record<Side, TypeDef[]> = {
  sales: [
    { id: 'enquiry', label: 'Enquiries', screen: 'sales:enquiries', drawer: 'enquiry' },
    { id: 'quotation', label: 'Quotations', screen: 'sales:quotations', drawer: 'quote' },
    { id: 'sales_order', label: 'Sales orders', screen: 'sales:orders', drawer: 'so' },
    { id: 'delivery_note', label: 'Delivery notes', screen: 'sales:orders', stock: true, drawer: 'so' },
    { id: 'sales_invoice', label: 'Sales invoices', screen: 'sales:invoices', drawer: 'invoice' },
    { id: 'credit_note', label: 'Sales returns / credit notes', screen: 'sales:returns', drawer: 'srn' },
    { id: 'customer_receipt', label: 'Customer receipts', screen: 'finance:receipts', drawer: 'payment' },
    { id: 'customer_deposit', label: 'Customer advances', screen: 'finance:customer-advances', drawer: 'deposit' },
  ],
  purchase: [
    { id: 'material_request', label: 'Material requests', screen: 'procurement:requests', drawer: 'mr' },
    { id: 'rfq', label: 'RFQs', screen: 'procurement:rfqs', drawer: 'rfq' },
    { id: 'purchase_order', label: 'Purchase orders', screen: 'procurement:orders', drawer: 'po' },
    { id: 'goods_receipt', label: 'Goods receipts', screen: 'procurement:receipts', stock: true, drawer: 'grn' },
    { id: 'purchase_bill', label: 'Purchase bills', screen: 'finance:bills', drawer: 'bill' },
    { id: 'purchase_return', label: 'Purchase returns / debit notes', screen: 'procurement:returns', drawer: 'prn' },
    { id: 'landed_voucher', label: 'Landed costs', screen: 'procurement:landed-costs', drawer: 'lcv' },
    { id: 'supplier_payment', label: 'Supplier payments', screen: 'finance:supplier-payments', drawer: 'payment' },
    { id: 'supplier_advance', label: 'Supplier advances', screen: 'procurement:advances', drawer: 'deposit' },
  ],
}
const ALL_TYPES = [...REGISTER_TYPES.sales, ...REGISTER_TYPES.purchase]

/** May the role open documents of that screen? */
const seesScreen = (p: Principal, screen: string) => isScreenBased(p.perms) ? screenCan(p.perms, screen, 'view') : permsCan(p.perms, screen.split(':')[0]!, 'view')
/** Prices: anyone who sells, buys or sees the books. The storekeeper (stock only) does not. */
export const seesPrices = (p: Principal) => permsCan(p.perms, 'finance', 'view') || permsCan(p.perms, 'sales', 'create') || permsCan(p.perms, 'procurement', 'create')
/** The document types of a register this person may see. */
export function registerTypes(p: Principal, side: Side) {
  const prices = seesPrices(p)
  return REGISTER_TYPES[side].filter(t => seesScreen(p, t.screen) && (prices || t.stock))
}
/** May the role open a linked document of that type? Its screen decides (the storekeeper opens the order a receipt came from). */
const typeVisible = (p: Principal, id: string) => {
  const t = ALL_TYPES.find(x => x.id === id)
  return !!t && seesScreen(p, t.screen)
}

// One SELECT per type, all with the same columns. $1 company, $2 from, $3 to, $4 item code (or null).
const sumLines = (table: string, key: string, alias: string, expr: string) => `(SELECT COALESCE(sum(${expr}),0) FROM ${table} l WHERE l.company_id=${alias}.company_id AND l.${key}=${alias}.id)`
const hasSku = (table: string, key: string, alias: string, extra = '') => `AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM ${table} l WHERE l.company_id=${alias}.company_id AND l.${key}=${alias}.id${extra} AND l.sku=$4))`
const noSku = 'AND $4::text IS NULL'
/** 28 Dec: money received or paid before its invoice or bill, a document of its own, and how much of it is used. */
const ADVANCE = (type: string, kind: 'customer' | 'supplier') => `SELECT '${type}', a.id, a.doc_no, a.doc_date, a.party_id, a.branch_id, NULL::text, a.posted_by, NULL::text, NULLIF(a.ref,''),
      CASE WHEN COALESCE(u.used,0) <= 0 THEN 'Unallocated' WHEN u.used < a.amount THEN 'Partly allocated' WHEN u.back >= a.amount THEN 'Refunded' ELSE 'Allocated' END,
      NULL::text, a.amount - a.vat, a.vat, a.amount, COALESCE(u.used,0)
    FROM party_advance a LEFT JOIN (SELECT advance_id, sum(amount) AS used, COALESCE(sum(amount) FILTER (WHERE kind='refund'),0) AS back FROM party_advance_use WHERE company_id=$1 GROUP BY advance_id) u ON u.advance_id=a.id
    WHERE a.company_id=$1 AND a.kind='${kind}' AND a.doc_date BETWEEN $2 AND $3 ${noSku}`
/** 31 Dec: what a receipt or payment left on account and was set against invoices or bills (or refunded) since: used, like its own advance line says. */
const USED_SINCE = (kind: 'customer' | 'supplier', word: 'Receipt' | 'Payment', alias: string) => `LEFT JOIN (SELECT a.ref, sum(u.amount) AS used FROM party_advance a JOIN party_advance_use u ON u.company_id=a.company_id AND u.advance_id=a.id
      WHERE a.company_id=$1 AND a.kind='${kind}' AND a.ref LIKE '${word} %' GROUP BY a.ref) h ON h.ref = '${word} ' || ${alias}.doc_no`
const COLS = 't, id, doc_no, doc_date, party_id, branch_id, wh, person_id, person_text, ref, status, currency, net, vat, total, settled'
const TYPE_SQL = (p: Principal): Record<string, string> => ({
  customer_deposit: ADVANCE('customer_deposit', 'customer'),
  supplier_advance: ADVANCE('supplier_advance', 'supplier'),
  enquiry: `SELECT 'enquiry', e.id, e.doc_no, e.doc_date, e.customer_id, e.branch_id, e.wh, e.created_by, NULLIF(e.owner,'Unassigned'), e.subject, e.status, NULL::text,
      ${sumLines('enquiry_line', 'enquiry_id', 'e', 'round(l.qty * COALESCE(l.unit_price,0), 2)')}, NULL::numeric, ${sumLines('enquiry_line', 'enquiry_id', 'e', 'round(l.qty * COALESCE(l.unit_price,0), 2)')}, NULL::numeric
    FROM enquiry e WHERE e.company_id=$1 AND e.doc_date BETWEEN $2 AND $3 ${hasSku('enquiry_line', 'enquiry_id', 'e')}${crmSql(p, 'e', 'enquiry')}`,
  quotation: `SELECT 'quotation', q.id, q.doc_no, q.doc_date, q.customer_id, q.branch_id, q.wh, q.created_by, NULL::text, NULL::text, q.status, q.currency, q.subtotal, q.vat, q.total, NULL::numeric
    FROM quotation q WHERE q.company_id=$1 AND q.doc_date BETWEEN $2 AND $3 ${hasSku('sales_line', 'doc_id', 'q', " AND l.doc_kind='q'")}`,
  sales_order: `SELECT 'sales_order', o.id, o.doc_no, o.doc_date, o.customer_id, o.branch_id, o.wh, COALESCE(o.salesman_id, o.created_by), NULL::text, NULLIF(o.customer_ref,''), o.status, o.currency, o.subtotal, o.vat, o.total, NULL::numeric
    FROM sales_order o WHERE o.company_id=$1 AND o.doc_date BETWEEN $2 AND $3 ${hasSku('sales_line', 'doc_id', 'o', " AND l.doc_kind='so'")}`,
  delivery_note: `SELECT 'delivery_note', d.id, d.doc_no, d.doc_date, d.customer_id, NULL::text, d.wh, d.posted_by, NULL::text, NULLIF(d.vehicle,''), 'delivered', NULL::text, NULL::numeric, NULL::numeric, NULL::numeric, NULL::numeric
    FROM delivery_note d WHERE d.company_id=$1 AND d.doc_date BETWEEN $2 AND $3 ${hasSku('delivery_note_line', 'delivery_id', 'd')}`,
  sales_invoice: `SELECT 'sales_invoice', v.id, v.doc_no, v.doc_date, v.customer_id, v.branch_id, v.wh, COALESCE(v.salesman_id, v.posted_by), NULL::text, NULLIF(v.customer_ref,''), NULL::text, v.currency, v.subtotal, v.vat, v.total, v.paid + v.credited
    FROM sales_invoice v WHERE v.company_id=$1 AND v.doc_date BETWEEN $2 AND $3 ${hasSku('sales_invoice_line', 'invoice_id', 'v')}${roleDocsSql(p, 'v')}`,
  credit_note: `SELECT 'credit_note', c.id, c.doc_no, c.doc_date, c.customer_id, c.branch_id, c.return_wh, c.posted_by, NULL::text, NULLIF(c.reason,''), 'credit_note', c.currency, -c.subtotal, -c.vat, -c.total, -c.applied
    FROM credit_note c WHERE c.company_id=$1 AND c.doc_date BETWEEN $2 AND $3 ${hasSku('credit_note_line', 'credit_id', 'c')}`,
  customer_receipt: `SELECT 'customer_receipt', r.id, r.doc_no, r.doc_date, r.customer_id, r.branch_id, NULL::text, r.posted_by, NULL::text, NULLIF(r.reference,''), 'received', r.currency, r.amount, NULL::numeric, r.amount,
      ${sumLines('customer_receipt_allocation', 'receipt_id', 'r', 'l.amount')} + COALESCE(h.used,0)
    FROM customer_receipt r ${USED_SINCE('customer', 'Receipt', 'r')} WHERE r.company_id=$1 AND r.doc_date BETWEEN $2 AND $3 ${noSku}`,
  material_request: `SELECT 'material_request', m.id, m.doc_no, m.doc_date, NULL::text, m.branch_id, m.wh, m.requested_by, NULL::text, NULLIF(m.purpose,''), m.status, NULL::text, NULL::numeric, NULL::numeric, NULL::numeric, NULL::numeric
    FROM material_request m WHERE m.company_id=$1 AND m.doc_date BETWEEN $2 AND $3 ${hasSku('material_request_line', 'mr_id', 'm')}`,
  rfq: `SELECT 'rfq', f.id, f.doc_no, f.doc_date, f.award_supplier, f.branch_id, f.wh, f.created_by, NULL::text, NULL::text, f.status, NULL::text, NULL::numeric, NULL::numeric, NULL::numeric, NULL::numeric
    FROM rfq f WHERE f.company_id=$1 AND f.doc_date BETWEEN $2 AND $3 ${hasSku('rfq_line', 'rfq_id', 'f')}`,
  purchase_order: `SELECT 'purchase_order', o.id, o.doc_no, o.doc_date, o.supplier_id, o.branch_id, o.wh, o.created_by, NULL::text, NULLIF(o.supplier_ref,''), o.status, o.currency, o.subtotal, o.vat, o.total, NULL::numeric
    FROM purchase_order o WHERE o.company_id=$1 AND o.doc_date BETWEEN $2 AND $3 ${hasSku('purchase_order_line', 'po_id', 'o')}`,
  goods_receipt: `SELECT 'goods_receipt', g.id, g.doc_no, g.doc_date, g.supplier_id, g.branch_id, g.wh, g.posted_by, NULL::text, NULLIF(g.delivery_note,''), 'received', NULL::text,
      ${sumLines('goods_receipt_line', 'receipt_id', 'g', 'l.value')}, NULL::numeric, ${sumLines('goods_receipt_line', 'receipt_id', 'g', 'l.value')}, NULL::numeric
    FROM goods_receipt g WHERE g.company_id=$1 AND g.doc_date BETWEEN $2 AND $3 ${hasSku('goods_receipt_line', 'receipt_id', 'g')}`,
  purchase_bill: `SELECT 'purchase_bill', b.id, b.doc_no, b.doc_date, b.supplier_id, b.branch_id, NULL::text, b.posted_by, NULL::text, NULLIF(b.supplier_invoice_no,''), NULL::text, b.currency, b.subtotal, b.vat, b.total, b.paid
    FROM purchase_bill b WHERE b.company_id=$1 AND b.doc_date BETWEEN $2 AND $3 ${hasSku('purchase_bill_line', 'bill_id', 'b')}${roleDocsSql(p, 'b')}`,
  purchase_return: `SELECT 'purchase_return', r.id, r.doc_no, r.doc_date, r.supplier_id, r.branch_id, r.wh, r.posted_by, NULL::text, NULLIF(r.debit_note_no,''), 'debit_note', r.currency, -r.net, -r.vat, -r.total, -r.applied
    FROM purchase_return r WHERE r.company_id=$1 AND r.doc_date BETWEEN $2 AND $3 ${hasSku('purchase_return_line', 'return_id', 'r')}`,
  landed_voucher: `SELECT 'landed_voucher', lv.id, lv.doc_no, lv.doc_date, lv.supplier_id, g.branch_id, g.wh, lv.created_by, NULL::text, NULLIF(lv.supplier_invoice_no,''), 'posted', NULL::text, lv.total, NULL::numeric, lv.total, NULL::numeric
    FROM landed_voucher lv LEFT JOIN goods_receipt g ON g.company_id=lv.company_id AND g.id=lv.receipt_id WHERE lv.company_id=$1 AND lv.doc_date BETWEEN $2 AND $3 ${noSku}`,
  supplier_payment: `SELECT 'supplier_payment', s.id, s.doc_no, s.doc_date, s.supplier_id, s.branch_id, NULL::text, s.posted_by, NULL::text, NULLIF(s.reference,''), 'paid', s.currency, s.amount, NULL::numeric, s.amount,
      ${sumLines('supplier_payment_allocation', 'payment_id', 's', 'l.amount')} + COALESCE(h.used,0)
    FROM supplier_payment s ${USED_SINCE('supplier', 'Payment', 's')} WHERE s.company_id=$1 AND s.doc_date BETWEEN $2 AND $3 ${noSku}`,
})

/** 29 Dec: (document, cost centre) of the documents listed: where its entries went, and what was chosen on it or a line. $1 company, $2 ids. */
const DOC_CC = `SELECT DISTINCT id, cc FROM (
  SELECT j.source_id AS id, l.cost_centre AS cc FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id WHERE j.company_id=$1 AND j.source_id = ANY($2)
  ${[['sales_order', 'id'], ['sales_line', 'doc_id'], ['purchase_order', 'id'], ['purchase_order_line', 'po_id'], ['purchase_bill', 'id'], ['purchase_bill_line', 'bill_id'], ['sales_invoice', 'id'], ['sales_invoice_line', 'invoice_id'], ['credit_note', 'id'], ['purchase_return', 'id']]
    .map(([t, k]) => `UNION ALL SELECT ${k}, cost_centre FROM ${t} WHERE company_id=$1 AND ${k} = ANY($2)`).join('\n  ')}
  UNION ALL SELECT l.receipt_id, COALESCE(pl.cost_centre, o.cost_centre) FROM goods_receipt_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
    JOIN purchase_order o ON o.company_id=l.company_id AND o.id=COALESCE(l.po_id, g.po_id) LEFT JOIN purchase_order_line pl ON pl.company_id=l.company_id AND pl.po_id=o.id AND pl.line_no=l.po_line_no WHERE l.company_id=$1 AND l.receipt_id = ANY($2)
  UNION ALL SELECT l.delivery_id, COALESCE(sl.cost_centre, o.cost_centre) FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id
    JOIN sales_order o ON o.company_id=l.company_id AND o.id=COALESCE(l.so_id, d.so_id) LEFT JOIN sales_line sl ON sl.company_id=l.company_id AND sl.doc_kind='so' AND sl.doc_id=o.id AND sl.line_no=l.so_line_no WHERE l.company_id=$1 AND l.delivery_id = ANY($2)) x WHERE cc IS NOT NULL`

/** 29 Dec: the cost centre chosen for each line listed: the line's own, else its document's (a receipt or delivery takes its
 *  order's, a return its invoice's or order's). $1 company, $2 ids. The other types have none on their lines. */
const CHOSEN_CC: Record<string, string> = {
  sales_order: `SELECT l.doc_id id, l.line_no, l.sku, COALESCE(l.cost_centre, o.cost_centre) cc FROM sales_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.doc_id WHERE l.company_id=$1 AND l.doc_kind='so' AND l.doc_id = ANY($2)`,
  sales_invoice: `SELECT l.invoice_id id, l.line_no, l.sku, COALESCE(l.cost_centre, v.cost_centre) cc FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id WHERE l.company_id=$1 AND l.invoice_id = ANY($2)`,
  credit_note: `SELECT l.credit_id id, COALESCE(l.line_no, l.invoice_line_no) line_no, l.sku, COALESCE(c.cost_centre, il.cost_centre, v.cost_centre) cc FROM credit_note_line l JOIN credit_note c ON c.company_id=l.company_id AND c.id=l.credit_id
    LEFT JOIN sales_invoice v ON v.company_id=c.company_id AND v.id=c.invoice_id LEFT JOIN sales_invoice_line il ON il.company_id=l.company_id AND il.invoice_id=v.id AND il.line_no=l.invoice_line_no WHERE l.company_id=$1 AND l.credit_id = ANY($2)`,
  delivery_note: `SELECT l.delivery_id id, COALESCE(l.invoice_line_no, l.so_line_no) line_no, l.sku, COALESCE(sl.cost_centre, o.cost_centre, il.cost_centre, v.cost_centre) cc FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id
    LEFT JOIN sales_order o ON o.company_id=l.company_id AND o.id=COALESCE(l.so_id, d.so_id) LEFT JOIN sales_line sl ON sl.company_id=l.company_id AND sl.doc_kind='so' AND sl.doc_id=o.id AND sl.line_no=l.so_line_no
    LEFT JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id LEFT JOIN sales_invoice_line il ON il.company_id=l.company_id AND il.invoice_id=v.id AND il.line_no=l.invoice_line_no WHERE l.company_id=$1 AND l.delivery_id = ANY($2)`,
  purchase_order: `SELECT l.po_id id, l.line_no, l.sku, COALESCE(l.cost_centre, o.cost_centre) cc FROM purchase_order_line l JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id WHERE l.company_id=$1 AND l.po_id = ANY($2)`,
  goods_receipt: `SELECT l.receipt_id id, COALESCE(l.line_no, l.po_line_no) line_no, l.sku, COALESCE(pl.cost_centre, o.cost_centre) cc FROM goods_receipt_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
    JOIN purchase_order o ON o.company_id=l.company_id AND o.id=COALESCE(l.po_id, g.po_id) LEFT JOIN purchase_order_line pl ON pl.company_id=l.company_id AND pl.po_id=o.id AND pl.line_no=l.po_line_no WHERE l.company_id=$1 AND l.receipt_id = ANY($2)`,
  purchase_bill: `SELECT l.bill_id id, l.line_no, l.sku, COALESCE(l.cost_centre, b.cost_centre) cc FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id WHERE l.company_id=$1 AND l.bill_id = ANY($2)`,
  purchase_return: `SELECT l.return_id id, COALESCE(l.line_no, l.po_line_no) line_no, l.sku, COALESCE(r.cost_centre, pl.cost_centre, o.cost_centre) cc FROM purchase_return_line l JOIN purchase_return r ON r.company_id=l.company_id AND r.id=l.return_id
    LEFT JOIN purchase_order o ON o.company_id=r.company_id AND o.id=r.po_id LEFT JOIN purchase_order_line pl ON pl.company_id=l.company_id AND pl.po_id=o.id AND pl.line_no=l.po_line_no WHERE l.company_id=$1 AND l.return_id = ANY($2)`,
}

// Links between documents: (from type, id, number) -> (to type, id, number). $1 company, $2 the document ids listed.
// An order is linked by the document's own header or by its lines, as two lists and not as one "this or that": joined that way
// every invoice was tried against every order, and with two years of documents the register ran for many minutes (25 Dec).
const EDGES = `SELECT * FROM (
  SELECT 'enquiry' ft, e.id fid, e.doc_no fno, 'quotation' tt, q.id tid, q.doc_no tno FROM enquiry e JOIN quotation q ON q.company_id=e.company_id AND q.id=e.quote_id WHERE e.company_id=$1
  UNION SELECT 'quotation', q.id, q.doc_no, 'sales_order', o.id, o.doc_no FROM sales_order o JOIN quotation q ON q.company_id=o.company_id AND q.id=o.quotation_id WHERE o.company_id=$1
  UNION SELECT 'quotation', q.id, q.doc_no, 'sales_order', o.id, o.doc_no FROM quotation q JOIN sales_order o ON o.company_id=q.company_id AND o.id=q.merged_into_so WHERE q.company_id=$1
  UNION SELECT 'sales_order', o.id, o.doc_no, 'delivery_note', d.id, d.doc_no FROM delivery_note d JOIN sales_order o ON o.company_id=d.company_id AND o.id=d.so_id WHERE d.company_id=$1
  UNION SELECT 'sales_order', o.id, o.doc_no, 'sales_invoice', v.id, v.doc_no FROM sales_invoice v JOIN sales_order o ON o.company_id=v.company_id AND o.id=v.so_id WHERE v.company_id=$1
  UNION SELECT 'sales_order', o.id, o.doc_no, 'sales_invoice', v.id, v.doc_no FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id
      JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.so_id WHERE l.company_id=$1 AND l.so_id IS NOT NULL
  UNION SELECT 'delivery_note', d.id, d.doc_no, 'sales_invoice', v.id, v.doc_no FROM delivery_note d JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id WHERE d.company_id=$1
  UNION SELECT 'sales_invoice', v.id, v.doc_no, 'credit_note', c.id, c.doc_no FROM credit_note c JOIN sales_invoice v ON v.company_id=c.company_id AND v.id=c.invoice_id WHERE c.company_id=$1
  UNION SELECT 'sales_invoice', v.id, v.doc_no, 'customer_receipt', r.id, r.doc_no FROM customer_receipt_allocation a JOIN sales_invoice v ON v.company_id=a.company_id AND v.id=a.invoice_id
      JOIN customer_receipt r ON r.company_id=a.company_id AND r.id=a.receipt_id WHERE a.company_id=$1
  UNION SELECT 'material_request', m.id, m.doc_no, 'rfq', f.id, f.doc_no FROM rfq f JOIN material_request m ON m.company_id=f.company_id AND m.id=f.mr_id WHERE f.company_id=$1
  UNION SELECT 'rfq', f.id, f.doc_no, 'purchase_order', o.id, o.doc_no FROM rfq f JOIN purchase_order o ON o.company_id=f.company_id AND o.id=f.po_id WHERE f.company_id=$1
  UNION SELECT 'purchase_order', o.id, o.doc_no, 'goods_receipt', g.id, g.doc_no FROM goods_receipt g JOIN purchase_order o ON o.company_id=g.company_id AND o.id=g.po_id WHERE g.company_id=$1
  UNION SELECT 'purchase_order', o.id, o.doc_no, 'goods_receipt', g.id, g.doc_no FROM goods_receipt_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
      JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id WHERE l.company_id=$1 AND l.po_id IS NOT NULL
  UNION SELECT 'purchase_order', o.id, o.doc_no, 'purchase_bill', b.id, b.doc_no FROM purchase_bill b JOIN purchase_order o ON o.company_id=b.company_id AND o.id=b.po_id WHERE b.company_id=$1
  UNION SELECT 'purchase_order', o.id, o.doc_no, 'purchase_bill', b.id, b.doc_no FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id
      JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id WHERE l.company_id=$1 AND l.po_id IS NOT NULL
  UNION SELECT 'purchase_order', o.id, o.doc_no, 'purchase_return', r.id, r.doc_no FROM purchase_return r JOIN purchase_order o ON o.company_id=r.company_id AND o.id=r.po_id WHERE r.company_id=$1
  UNION SELECT 'goods_receipt', g.id, g.doc_no, 'purchase_bill', b.id, b.doc_no FROM purchase_bill_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
      JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id WHERE l.company_id=$1
  UNION SELECT 'goods_receipt', g.id, g.doc_no, 'landed_voucher', lv.id, lv.doc_no FROM landed_voucher lv JOIN goods_receipt g ON g.company_id=lv.company_id AND g.id=lv.receipt_id WHERE lv.company_id=$1
  UNION SELECT 'landed_voucher', lv.id, lv.doc_no, 'purchase_bill', b.id, b.doc_no FROM landed_voucher lv JOIN purchase_bill b ON b.company_id=lv.company_id AND b.id=lv.charge_bill_id WHERE lv.company_id=$1
  UNION SELECT 'purchase_bill', b.id, b.doc_no, 'purchase_return', r.id, r.doc_no FROM purchase_return r JOIN purchase_bill b ON b.company_id=r.company_id AND b.id=r.bill_id WHERE r.company_id=$1
  UNION SELECT 'purchase_bill', b.id, b.doc_no, 'supplier_payment', s.id, s.doc_no FROM supplier_payment_allocation a JOIN purchase_bill b ON b.company_id=a.company_id AND b.id=a.bill_id
      JOIN supplier_payment s ON s.company_id=a.company_id AND s.id=a.payment_id WHERE a.company_id=$1
  UNION SELECT 'sales_order', o.id, o.doc_no, 'customer_deposit', a.id, a.doc_no FROM party_advance a JOIN sales_order o ON o.company_id=a.company_id AND o.id=a.order_id WHERE a.company_id=$1 AND a.kind='customer'
  UNION SELECT 'purchase_order', o.id, o.doc_no, 'supplier_advance', a.id, a.doc_no FROM party_advance a JOIN purchase_order o ON o.company_id=a.company_id AND o.id=a.order_id WHERE a.company_id=$1 AND a.kind='supplier'
  UNION SELECT 'customer_deposit', a.id, a.doc_no, 'sales_invoice', v.id, v.doc_no FROM party_advance a JOIN party_advance_use u ON u.company_id=a.company_id AND u.advance_id=a.id JOIN sales_invoice v ON v.company_id=u.company_id AND v.id=u.doc_id
      WHERE a.company_id=$1 AND a.kind='customer' GROUP BY a.id, a.doc_no, v.id, v.doc_no HAVING sum(u.amount) > 0
  UNION SELECT 'supplier_advance', a.id, a.doc_no, 'purchase_bill', b.id, b.doc_no FROM party_advance a JOIN party_advance_use u ON u.company_id=a.company_id AND u.advance_id=a.id JOIN purchase_bill b ON b.company_id=u.company_id AND b.id=u.doc_id
      WHERE a.company_id=$1 AND a.kind='supplier' GROUP BY a.id, a.doc_no, b.id, b.doc_no HAVING sum(u.amount) > 0
) e WHERE e.fid = ANY($2) OR e.tid = ANY($2)`

// Lines of the documents listed (view "by line"). $1 company, $2 ids, $3 item code or null.
const LINE_SQL: Record<string, string> = {
  enquiry: `SELECT l.enquiry_id id, l.line_no, l.sku, NULLIF(l.description,'') descr, l.qty, l.uom, l.unit_price rate, NULL::numeric disc, round(l.qty * COALESCE(l.unit_price,0), 2) net FROM enquiry_line l WHERE l.company_id=$1 AND l.enquiry_id = ANY($2)`,
  quotation: `SELECT l.doc_id id, l.line_no, l.sku, l.description, l.qty, l.uom, l.unit_price, l.discount, l.net FROM sales_line l WHERE l.company_id=$1 AND l.doc_kind='q' AND l.doc_id = ANY($2)`,
  sales_order: `SELECT l.doc_id id, l.line_no, l.sku, l.description, l.qty, l.uom, l.unit_price, l.discount, l.net FROM sales_line l WHERE l.company_id=$1 AND l.doc_kind='so' AND l.doc_id = ANY($2)`,
  delivery_note: `SELECT l.delivery_id id, COALESCE(l.invoice_line_no, l.so_line_no) line_no, l.sku, NULLIF(l.description,''), l.qty, NULL::text, NULL::numeric, NULL::numeric, NULL::numeric FROM delivery_note_line l WHERE l.company_id=$1 AND l.delivery_id = ANY($2)`,
  sales_invoice: `SELECT l.invoice_id id, l.line_no, l.sku, l.description, l.qty, l.uom, l.unit_price, l.discount, l.net FROM sales_invoice_line l WHERE l.company_id=$1 AND l.invoice_id = ANY($2)`,
  credit_note: `SELECT l.credit_id id, COALESCE(l.line_no, l.invoice_line_no) line_no, l.sku, NULLIF(l.description,''), -l.qty, NULL::text, l.unit_price, NULL::numeric, -l.net FROM credit_note_line l WHERE l.company_id=$1 AND l.credit_id = ANY($2)`,
  material_request: `SELECT l.mr_id id, l.line_no, l.sku, NULLIF(l.description,''), l.qty, NULL::text, NULL::numeric, NULL::numeric, NULL::numeric FROM material_request_line l WHERE l.company_id=$1 AND l.mr_id = ANY($2)`,
  rfq: `SELECT l.rfq_id id, l.line_no, l.sku, NULLIF(l.description,''), l.qty, NULL::text, NULL::numeric, NULL::numeric, NULL::numeric FROM rfq_line l WHERE l.company_id=$1 AND l.rfq_id = ANY($2)`,
  purchase_order: `SELECT l.po_id id, l.line_no, l.sku, l.description, l.qty, l.uom, l.unit_price, l.line_discount + l.doc_discount, l.net FROM purchase_order_line l WHERE l.company_id=$1 AND l.po_id = ANY($2)`,
  goods_receipt: `SELECT l.receipt_id id, COALESCE(l.line_no, l.po_line_no) line_no, l.sku, l.description, l.qty, l.uom, l.unit_cost, NULL::numeric, l.value FROM goods_receipt_line l WHERE l.company_id=$1 AND l.receipt_id = ANY($2)`,
  purchase_bill: `SELECT l.bill_id id, l.line_no, l.sku, COALESCE(NULLIF(l.description,''), l.charge_type), l.qty, l.uom, l.unit_price, l.line_discount + l.doc_discount, l.net FROM purchase_bill_line l WHERE l.company_id=$1 AND l.bill_id = ANY($2)`,
  purchase_return: `SELECT l.return_id id, COALESCE(l.line_no, l.po_line_no) line_no, l.sku, NULLIF(l.description,''), -l.qty, NULL::text, l.unit_price, NULL::numeric, -l.net FROM purchase_return_line l WHERE l.company_id=$1 AND l.return_id = ANY($2)`,
  landed_voucher: `SELECT l.voucher_id id, l.line_no, NULL::text sku, l.label, NULL::numeric, NULL::text, NULL::numeric, NULL::numeric, l.amount FROM landed_voucher_charge l WHERE l.company_id=$1 AND l.voucher_id = ANY($2)`,
}

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const f2 = (d: Decimal | null) => d === null ? null : d.toFixed(2)
const num = (s: string | null | undefined) => s === null || s === undefined ? null : D(s)

export interface RegLink { type: string; id: string; docNo: string }

export async function registerRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/registers/:side', async req => {
    const p = me(req)
    const { side } = z.object({ side: z.enum(['sales', 'purchase']) }).parse(req.params)
    const q = z.object({ from: dateStr, to: dateStr, type: z.string().optional(), partyId: z.string().optional(), branchId: z.string().optional(), wh: z.string().optional(),
      person: z.string().optional(), cc: z.string().max(40).optional(), status: z.string().max(40).optional(), sku: z.string().trim().toUpperCase().optional(), q: z.string().trim().max(80).optional(),
      min: z.coerce.number().optional(), max: z.coerce.number().optional(), detail: z.string().optional() }).parse(req.query)
    if (q.to < q.from) throw badRequest('The end date is before the start date.')
    if (q.branchId && !canBranch(p, q.branchId)) throw badRequest('You do not work in that branch.')
    const types = registerTypes(p, side)
    if (!types.length) throw forbidden('Your role cannot open any document of this register.')
    // 30 Dec: one type, or several with commas (invoices and returns, the view a register opens on)
    const asked = q.type ? q.type.split(',') : []
    if (asked.some(a => !types.some(t => t.id === a))) throw badRequest('That document type is not in this register, or your role cannot open it.')
    const prices = seesPrices(p)
    const pick = asked.length ? types.filter(t => asked.includes(t.id)) : types
    const sqlOf = TYPE_SQL(p)
    return withCompany(db, p.companyId, async tx => {
      const union = pick.map(t => sqlOf[t.id]).join('\n UNION ALL ')
      const raw = (await tx.query<{ t: string; id: string; doc_no: string; date: string; party_id: string | null; party_name: string | null; branch_id: string | null; branch_name: string | null
        wh: string | null; wh_name: string | null; person_id: string | null; person_name: string | null; ref: string | null; status: string | null; currency: string | null
        net: string | null; vat: string | null; total: string | null; settled: string | null }>(
        `SELECT x.t, x.id, x.doc_no, to_char(x.doc_date,'YYYY-MM-DD') AS date, x.party_id, pt.name AS party_name, COALESCE(x.branch_id, w.branch_id) AS branch_id, br.name AS branch_name,
                x.wh, w.name AS wh_name, x.person_id, COALESCE(x.person_text, u.name) AS person_name, x.ref, x.status, x.currency, x.net, x.vat, x.total, x.settled
           FROM (${union}) AS x(${COLS})
           LEFT JOIN party pt ON pt.company_id=$1 AND pt.id=x.party_id LEFT JOIN warehouse w ON w.company_id=$1 AND w.id=x.wh
           LEFT JOIN branch br ON br.company_id=$1 AND br.id=COALESCE(x.branch_id, w.branch_id) LEFT JOIN app_user u ON u.company_id=$1 AND u.id=x.person_id
          WHERE ($5::text IS NULL OR x.party_id=$5) AND ($6::text IS NULL OR COALESCE(x.branch_id, w.branch_id)=$6) AND ($7::text[] IS NULL OR x.t='enquiry' OR COALESCE(x.branch_id, w.branch_id) = ANY($7))
            AND ($8::text IS NULL OR x.wh=$8) AND ($9::text IS NULL OR x.person_id=$9)
          ORDER BY x.doc_date DESC, x.doc_no DESC LIMIT 5001`,
        [p.companyId, q.from, q.to, q.sku ?? null, q.partyId ?? null, q.branchId ?? null, p.branches === 'all' ? null : p.branches, q.wh ?? null, q.person ?? null])).rows
      const truncated = raw.length > 5000
      const docs = raw.slice(0, 5000)
      // links: the source documents and the next ones, of the types this role may open
      const ids = docs.map(d => d.id)
      const edges = ids.length ? (await tx.query<{ ft: string; fid: string; fno: string; tt: string; tid: string; tno: string }>(EDGES, [p.companyId, ids])).rows : []
      const src = new Map<string, RegLink[]>(), next = new Map<string, RegLink[]>()
      const add = (m: Map<string, RegLink[]>, k: string, l: RegLink) => { const a = m.get(k) ?? []; if (!a.some(x => x.id === l.id && x.type === l.type)) a.push(l); m.set(k, a) }
      for (const e of edges) {
        if (typeVisible(p, e.ft)) add(src, `${e.tt}:${e.tid}`, { type: e.ft, id: e.fid, docNo: e.fno })
        if (typeVisible(p, e.tt)) add(next, `${e.ft}:${e.fid}`, { type: e.tt, id: e.tid, docNo: e.tno })
      }
      // 29 Dec: the cost centres of each document: those its entries went to, and those chosen on it or on its lines
      const ccs = new Map<string, Set<string>>()
      if (ids.length) for (const c of (await tx.query<{ id: string; cc: string }>(DOC_CC, [p.companyId, ids])).rows) ccs.set(c.id, (ccs.get(c.id) ?? new Set()).add(c.cc))
      const ccNames = new Map((await tx.query<{ code: string; name: string }>(`SELECT code, name FROM list_value WHERE company_id=$1 AND list='cost_centre'`, [p.companyId])).rows.map(c => [c.code, c.name]))
      const ccName = (c: string) => ccNames.get(c) ?? c
      let rows = docs.map(d => {
        const net = num(d.net), vat = num(d.vat), total = num(d.total), settled = num(d.settled)
        const balance = total !== null && settled !== null ? total.minus(settled) : null
        // an invoice or a bill: unpaid, partly paid or paid, from what settled it
        const status = d.status ?? (total === null ? '' : settled === null || settled.isZero() ? (total.isZero() ? 'paid' : 'unpaid') : balance!.lte(0) ? 'paid' : 'partly_paid')
        const show = prices
        return { type: d.t, id: d.id, docNo: d.doc_no, date: d.date, partyId: d.party_id, partyName: d.party_name ?? '', branchId: d.branch_id, branchName: d.branch_name ?? '', wh: d.wh, whName: d.wh_name ?? '',
          personId: d.person_id, personName: d.person_name ?? '', costCentres: [...ccs.get(d.id) ?? []].sort(), costCentre: [...ccs.get(d.id) ?? []].map(ccName).sort().join(', '), ref: d.ref ?? '', status, currency: d.currency,
          net: show ? f2(net) : null, vat: show ? f2(vat) : null, total: show ? f2(total) : null, settled: show ? f2(settled) : null, balance: show ? f2(balance) : null,
          source: src.get(`${d.t}:${d.id}`) ?? [], next: next.get(`${d.t}:${d.id}`) ?? [] }
      })
      if (q.cc) rows = rows.filter(r => q.cc === '-' ? !r.costCentres.length : r.costCentres.includes(q.cc!))
      if (q.status) rows = rows.filter(r => r.status === q.status)
      if (prices && (q.min !== undefined || q.max !== undefined)) rows = rows.filter(r => r.total !== null && (q.min === undefined || Math.abs(Number(r.total)) >= q.min) && (q.max === undefined || Math.abs(Number(r.total)) <= q.max))
      if (q.q) {
        const s = q.q.toLowerCase()
        rows = rows.filter(r => [r.docNo, r.partyName, r.ref, r.branchName, r.whName, r.personName, r.costCentre, r.status, ...r.source.map(x => x.docNo), ...r.next.map(x => x.docNo)].some(v => v.toLowerCase().includes(s)))
      }
      // totals by type (base currency); a type's total never mixes with another's on screen
      const byType = types.map(t => {
        const mine = rows.filter(r => r.type === t.id)
        const sum = (k: 'net' | 'vat' | 'total' | 'settled' | 'balance') => prices && mine.some(r => r[k] !== null) ? f2(mine.reduce((a, r) => a.plus(r[k] ?? 0), D(0))) : null
        return { id: t.id, label: t.label, drawer: t.drawer, count: mine.length, net: sum('net'), vat: sum('vat'), total: sum('total'), settled: sum('settled'), balance: sum('balance') }
      })
      let lines: object[] = []
      if (q.detail === '1' && rows.length) {
        const kinds = [...new Set(rows.map(r => r.type))].filter(t => LINE_SQL[t])
        const head = new Map(rows.map(r => [`${r.type}:${r.id}`, r]))
        for (const k of kinds) {
          const lids = rows.filter(r => r.type === k).map(r => r.id)
          const chosen = new Map(CHOSEN_CC[k] ? (await tx.query<{ id: string; line_no: number | null; sku: string | null; cc: string | null }>(CHOSEN_CC[k]!, [p.companyId, lids])).rows.filter(c => c.cc).map(c => [`${c.id}:${c.line_no}:${c.sku}`, c.cc!]) : [])
          // documents whose income and expense entries all have a cost centre
          const full = new Set((await tx.query<{ id: string }>(`SELECT j.source_id AS id FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
            WHERE j.company_id=$1 AND j.source_id = ANY($2) AND a.type IN ('Income','Expense') GROUP BY 1 HAVING bool_and(l.cost_centre IS NOT NULL)`, [p.companyId, lids])).rows.map(x => x.id))
          const got = (await tx.query<{ item_cc: string | null; id: string; line_no: number | null; sku: string | null; descr: string | null; qty: string | null; uom: string | null; rate: string | null; disc: string | null; net: string | null; name: string | null; stock_uom: string | null }>(
            `SELECT x.*, i.name, i.uom AS stock_uom, i.cost_centre AS item_cc FROM (${LINE_SQL[k]}) AS x(id, line_no, sku, descr, qty, uom, rate, disc, net) LEFT JOIN item i ON i.company_id=$1 AND i.sku=x.sku
              WHERE ($3::text IS NULL OR x.sku=$3) ORDER BY x.id, x.line_no`, [p.companyId, lids, q.sku ?? null])).rows
          // the cost centre of a line: the one chosen; else, where its entries went, its item's; else the one left over for the document
          const ccOf = (l: { id: string; line_no: number | null; sku: string | null; item_cc: string | null }, all: Set<string> | undefined) => chosen.get(`${l.id}:${l.line_no}:${l.sku}`) ?? (l.item_cc && all?.has(l.item_cc) ? l.item_cc : null)
          const taken = new Map<string, Set<string>>()
          for (const l of got) { const c = ccOf(l, ccs.get(l.id)); if (c) taken.set(l.id, (taken.get(l.id) ?? new Set()).add(c)) }
          for (const l of got) {
            const h = head.get(`${k}:${l.id}`)!, all = ccs.get(l.id)
            const rest = [...all ?? []].filter(c => !taken.get(l.id)?.has(c))
            const cc = ccOf(l, all) ?? (rest.length === 1 ? rest[0]! : all?.size === 1 && full.has(l.id) ? [...all][0]! : null)
            // filtered by a cost centre, a line that belongs to another one is left out
            if (q.cc && cc && cc !== q.cc) continue
            lines.push({ type: k, id: l.id, docNo: h.docNo, date: h.date, partyName: h.partyName, branchName: h.branchName, status: h.status, lineNo: l.line_no, costCentre: cc ? ccName(cc) : '', sku: l.sku ?? '', item: l.name ?? toPlain(l.descr ?? ''),
              qty: l.qty === null ? null : D(l.qty).toFixed(4), uom: l.uom ?? l.stock_uom ?? '', rate: prices && l.rate !== null ? D(l.rate).toFixed(4) : null,
              discount: prices && l.disc !== null ? f2(D(l.disc)) : null, net: prices && l.net !== null ? f2(D(l.net)) : null })
          }
        }
        const order = new Map(rows.map((r, i) => [`${r.type}:${r.id}`, i]))
        lines = (lines as { type: string; id: string; lineNo: number | null }[]).sort((a, b) => order.get(`${a.type}:${a.id}`)! - order.get(`${b.type}:${b.id}`)! || (a.lineNo ?? 0) - (b.lineNo ?? 0))
      }
      const people = [...new Map(docs.filter(d => d.person_id && d.person_name).map(d => [d.person_id!, { id: d.person_id!, name: d.person_name! }])).values()].sort((a, b) => a.name.localeCompare(b.name))
      const centres = [...new Set([...ccs.values()].flatMap(c => [...c]))].map(id => ({ id, name: ccName(id) })).sort((a, b) => a.name.localeCompare(b.name))
      const statuses = [...new Set(docs.map(d => d.status).filter(Boolean) as string[]), ...(docs.some(d => d.status === null) ? ['unpaid', 'partly_paid', 'paid'] : [])]
      return { side, from: q.from, to: q.to, prices, types: byType, rows, lines, people, centres, statuses: [...new Set(statuses)], truncated }
    })
  })
}
