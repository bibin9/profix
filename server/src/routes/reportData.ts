import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { cq } from '../db.js'
import { can, forbidden, requirePerm, type Principal } from '../access.js'
import { me } from '../app.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const range = z.object({ from: dateStr.optional(), to: dateStr.optional() })
const branchesOf = (p: Principal) => (p.branches === 'all' ? null : p.branches)

/**
 * The data the report screens group and total: every invoice with its lines, salesman and cash or credit, and every
 * receipt and supplier payment with what it settled. No row cap (the lists stop at 500); only the user's branches.
 */
export async function reportDataRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/report-data/sales', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view')) throw forbidden('Your role cannot see sales.')
    const q = range.parse(req.query)
    const r = await cq(db, p.companyId,
      `SELECT v.id, v.doc_no AS "docNo", v.doc_date AS date, v.due_date AS "dueDate", v.customer_id AS "customerId", v.branch_id AS "branchId", v.wh,
              v.so_id AS "soId", v.subtotal, v.vat, v.total, v.paid, v.credited, v.opening, v.sale_type AS "saleType", v.salesman_id AS "salesmanId", v.currency, v.fx_rate AS "fxRate", v.fx_total AS "fxTotal", v.terms_id AS "termsId",
              COALESCE((SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty, 'unitPrice', l.unit_price, 'discount', l.discount, 'net', l.net, 'vat', l.vat, 'soId', l.so_id, 'uom', l.uom, 'uomFactor', l.uom_factor, 'uomMix', l.uom_mix) ORDER BY l.line_no)
                          FROM sales_invoice_line l WHERE l.company_id=v.company_id AND l.invoice_id=v.id), '[]'::json) AS lines,
              -- the delivery notes that took this invoice's goods out: their stock issue carries the cost of these lines
              COALESCE((SELECT json_agg(json_build_object('id', n.id, 'docNo', n.doc_no) ORDER BY n.doc_no)
                          FROM delivery_note n WHERE n.company_id=v.company_id AND n.invoice_id=v.id), '[]'::json) AS deliveries
         FROM sales_invoice v
        WHERE v.company_id=$1 AND ($2::date IS NULL OR v.doc_date >= $2) AND ($3::date IS NULL OR v.doc_date <= $3) AND ($4::text[] IS NULL OR v.branch_id = ANY($4))
        ORDER BY v.doc_date DESC, v.doc_no DESC`, [p.companyId, q.from ?? null, q.to ?? null, branchesOf(p)])
    return r.rows
  })

  app.get('/customer-receipts', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'view') && !can(p, 'sales', 'view')) throw forbidden('Your role cannot see receipts.')
    const q = range.extend({ customerId: z.string().optional() }).parse(req.query)
    return (await cq(db, p.companyId,
      `SELECT r.id, r.doc_no AS "docNo", r.doc_date AS date, r.customer_id AS "customerId", r.bank_account AS "bankAccount", r.amount, r.advance, r.reference, r.branch_id AS "branchId", r.currency, r.fx_rate AS "fxRate", round(r.fx_amount, GREATEST(2, scale(trim_scale(r.fx_amount)))) AS "fxAmount", r.fx_diff AS "fxDiff", EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=r.company_id AND x.source_id=r.id) AS reversed,
              COALESCE((SELECT json_agg(json_build_object('invoiceId', a.invoice_id, 'amount', a.amount)) FROM customer_receipt_allocation a
                         WHERE a.company_id=r.company_id AND a.receipt_id=r.id), '[]'::json) AS allocations
         FROM customer_receipt r
        WHERE r.company_id=$1 AND ($2::date IS NULL OR r.doc_date >= $2) AND ($3::date IS NULL OR r.doc_date <= $3) AND ($4::text IS NULL OR r.customer_id=$4)
          AND ($5::text[] IS NULL OR r.branch_id = ANY($5))
        ORDER BY r.doc_date DESC, r.doc_no DESC`, [p.companyId, q.from ?? null, q.to ?? null, q.customerId ?? null, branchesOf(p)])).rows
  })

  app.get('/supplier-payments', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = range.extend({ supplierId: z.string().optional() }).parse(req.query)
    return (await cq(db, p.companyId,
      `SELECT s.id, s.doc_no AS "docNo", s.doc_date AS date, s.supplier_id AS "supplierId", s.bank_account AS "bankAccount", s.amount, s.advance, s.reference, s.branch_id AS "branchId", s.currency, s.fx_rate AS "fxRate", round(s.fx_amount, GREATEST(2, scale(trim_scale(s.fx_amount)))) AS "fxAmount", s.fx_diff AS "fxDiff", EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=s.company_id AND x.source_id=s.id) AS reversed,
              COALESCE((SELECT json_agg(json_build_object('billId', a.bill_id, 'amount', a.amount)) FROM supplier_payment_allocation a
                         WHERE a.company_id=s.company_id AND a.payment_id=s.id), '[]'::json) AS allocations
         FROM supplier_payment s
        WHERE s.company_id=$1 AND ($2::date IS NULL OR s.doc_date >= $2) AND ($3::date IS NULL OR s.doc_date <= $3) AND ($4::text IS NULL OR s.supplier_id=$4)
          AND ($5::text[] IS NULL OR s.branch_id = ANY($5))
        ORDER BY s.doc_date DESC, s.doc_no DESC`, [p.companyId, q.from ?? null, q.to ?? null, q.supplierId ?? null, branchesOf(p)])).rows
  })
}
