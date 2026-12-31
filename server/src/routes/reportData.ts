import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { cq, withCompany } from '../db.js'
import { can, forbidden, requirePerm, type Principal } from '../access.js'
import { me } from '../app.js'
import { fewAtOnce, jsonRow, packedAnswer } from '../packed.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const range = z.object({ from: dateStr.optional(), to: dateStr.optional() })
// changedSince (performance test, 24 Dec): a cursor from GET /books/changes. Only the documents written by a transaction that
// was not finished then come back, with counts of all of them, so the screens add what is new to what they hold and read
// everything again when the counts do not agree (something was removed, or moved to another document).
export const since = z.object({ changedSince: z.string().regex(/^\d{1,19}$/).optional() })
/** The row was written by the transaction numbered in the parameter or a later one (row stamps hold the last 32 bits of it). */
export const newer = (alias: string, param: string) => `((${alias}.xmin::text::bigint - ${param}::bigint) & 4294967295) < 2147483648`
const branchesOf = (p: Principal) => (p.branches === 'all' ? null : p.branches)

/**
 * The data the report screens group and total: every invoice with its lines, salesman and cash or credit, and every
 * receipt and supplier payment with what it settled. No row cap (the lists stop at 500); only the user's branches.
 */
export async function reportDataRoutes(app: FastifyInstance) {
  const db = app.db

  const SALE_LINE: [string, string][] = [['sku', 'l.sku'], ['qty', 'l.qty'], ['unitPrice', 'l.unit_price'], ['discount', 'l.discount'], ['net', 'l.net'], ['vat', 'l.vat'], ['docDiscount', 'NULLIF(l.doc_discount, 0)'], ['soId', 'l.so_id'], ['uom', 'l.uom'], ['uomFactor', 'l.uom_factor'], ['uomMix', 'l.uom_mix'],
    // the line's own description, only where it is not the item master's (the screens show that one anyway)
    ['description', `NULLIF(NULLIF(l.description, ''), (SELECT i.description FROM item i WHERE i.company_id=l.company_id AND i.sku=l.sku))`]]
  const SALE_PACK = { cols: ['id', 'docNo', 'date', 'dueDate', 'customerId', 'branchId', 'soId', 'subtotal', 'vat', 'roundOff', 'total', 'paid', 'credited', 'opening', 'saleType', 'salesmanId', 'currency', 'fxRate', 'termsId', 'lines', 'deliveries'],
    text: ['subtotal', 'vat', 'roundOff', 'total', 'paid', 'credited', 'fxRate'], sub: { lines: SALE_LINE.map(f => f[0]), deliveries: ['id', 'docNo'] } }
  app.get('/report-data/sales', async (req, reply) => {
    const p = me(req)
    if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view')) throw forbidden('Your role cannot see sales.')
    const q = range.extend({ ...since.shape, pack: z.literal('1').optional() }).parse(req.query)
    const select = (more = '', packed = false) =>
      `SELECT v.id, v.doc_no AS "docNo", v.doc_date AS date, v.due_date AS "dueDate", v.customer_id AS "customerId", v.branch_id AS "branchId", v.wh,
              v.so_id AS "soId", v.subtotal, v.vat, v.round_off AS "roundOff", v.total, v.paid, v.credited, v.opening, v.sale_type AS "saleType", v.salesman_id AS "salesmanId", v.currency, v.fx_rate AS "fxRate", v.fx_total AS "fxTotal", v.terms_id AS "termsId",
              COALESCE((SELECT json_agg(${jsonRow(packed, SALE_LINE)} ORDER BY l.line_no)
                          FROM sales_invoice_line l WHERE l.company_id=v.company_id AND l.invoice_id=v.id), '[]'::json) AS lines,
              -- the delivery notes that took this invoice's goods out: their stock issue carries the cost of these lines
              COALESCE((SELECT json_agg(${jsonRow(packed, [['id', 'n.id'], ['docNo', 'n.doc_no']])} ORDER BY n.doc_no)
                          FROM delivery_note n WHERE n.company_id=v.company_id AND n.invoice_id=v.id), '[]'::json) AS deliveries
         FROM sales_invoice v
        WHERE v.company_id=$1 AND ($2::date IS NULL OR v.doc_date >= $2) AND ($3::date IS NULL OR v.doc_date <= $3) AND ($4::text[] IS NULL OR v.branch_id = ANY($4))${more}
        ORDER BY v.doc_date DESC, v.doc_no DESC`
    const args = [p.companyId, q.from ?? null, q.to ?? null, branchesOf(p)]
    if (!q.changedSince && q.pack) return fewAtOnce(() => withCompany(db, p.companyId, tx => packedAnswer(reply, tx, select('', true), args, SALE_PACK)))
    if (!q.changedSince) return (await cq(db, p.companyId, select(), args)).rows
    return withCompany(db, p.companyId, async tx => ({
      rows: (await tx.query(select(` AND (${newer('v', '$5')}
          OR v.id IN (SELECT l.invoice_id FROM sales_invoice_line l WHERE l.company_id=$1 AND ${newer('l', '$5')})
          OR v.id IN (SELECT n.invoice_id FROM delivery_note n WHERE n.company_id=$1 AND n.invoice_id IS NOT NULL AND ${newer('n', '$5')}))`), [...args, q.changedSince])).rows,
      ...(await tx.query<{ total: number; parts: number }>(
        `WITH v AS (SELECT v.id FROM sales_invoice v WHERE v.company_id=$1 AND ($2::date IS NULL OR v.doc_date >= $2) AND ($3::date IS NULL OR v.doc_date <= $3) AND ($4::text[] IS NULL OR v.branch_id = ANY($4)))
         SELECT (SELECT count(*) FROM v)::int AS total, ((SELECT count(*) FROM sales_invoice_line l JOIN v ON v.id=l.invoice_id WHERE l.company_id=$1) + (SELECT count(*) FROM delivery_note n JOIN v ON v.id=n.invoice_id WHERE n.company_id=$1))::int AS parts`, args)).rows[0]!,
    }))
  })

  app.get('/customer-receipts', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'view') && !can(p, 'sales', 'view')) throw forbidden('Your role cannot see receipts.')
    const q = range.extend({ customerId: z.string().optional(), ...since.shape }).parse(req.query)
    const select = (more = '') =>
      `SELECT r.id, r.doc_no AS "docNo", r.doc_date AS date, r.customer_id AS "customerId", r.bank_account AS "bankAccount", r.amount, r.advance, r.reference, r.pay_method AS "payMethod", r.branch_id AS "branchId", r.currency, r.fx_rate AS "fxRate", round(r.fx_amount, GREATEST(2, scale(trim_scale(r.fx_amount)))) AS "fxAmount", r.fx_diff AS "fxDiff", EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=r.company_id AND x.source_id=r.id) AS reversed,
              COALESCE((SELECT json_agg(json_build_object('invoiceId', a.invoice_id, 'amount', a.amount)) FROM customer_receipt_allocation a
                         WHERE a.company_id=r.company_id AND a.receipt_id=r.id), '[]'::json) AS allocations
         FROM customer_receipt r
        WHERE r.company_id=$1 AND ($2::date IS NULL OR r.doc_date >= $2) AND ($3::date IS NULL OR r.doc_date <= $3) AND ($4::text IS NULL OR r.customer_id=$4)
          AND ($5::text[] IS NULL OR r.branch_id = ANY($5))${more}
        ORDER BY r.doc_date DESC, r.doc_no DESC`
    const args = [p.companyId, q.from ?? null, q.to ?? null, q.customerId ?? null, branchesOf(p)]
    if (!q.changedSince) return (await cq(db, p.companyId, select(), args)).rows
    return withCompany(db, p.companyId, async tx => ({
      rows: (await tx.query(select(` AND (${newer('r', '$6')}
          OR r.id IN (SELECT a.receipt_id FROM customer_receipt_allocation a WHERE a.company_id=$1 AND ${newer('a', '$6')})
          OR r.id IN (SELECT x.source_id FROM settlement_reversal x WHERE x.company_id=$1 AND ${newer('x', '$6')}))`), [...args, q.changedSince])).rows,
      ...(await tx.query<{ total: number; parts: number }>(
        `WITH v AS (SELECT v.id FROM customer_receipt v WHERE v.company_id=$1 AND ($2::date IS NULL OR v.doc_date >= $2) AND ($3::date IS NULL OR v.doc_date <= $3) AND ($4::text IS NULL OR v.customer_id=$4) AND ($5::text[] IS NULL OR v.branch_id = ANY($5)))
         SELECT (SELECT count(*) FROM v)::int AS total, ((SELECT count(*) FROM customer_receipt_allocation a JOIN v ON v.id=a.receipt_id WHERE a.company_id=$1) + (SELECT count(*) FROM v WHERE EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=$1 AND x.source_id=v.id)))::int AS parts`, args)).rows[0]!,
    }))
  })

  app.get('/supplier-payments', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = range.extend({ supplierId: z.string().optional(), ...since.shape }).parse(req.query)
    const select = (more = '') =>
      `SELECT s.id, s.doc_no AS "docNo", s.doc_date AS date, s.supplier_id AS "supplierId", s.bank_account AS "bankAccount", s.amount, s.advance, s.reference, s.branch_id AS "branchId", s.currency, s.fx_rate AS "fxRate", round(s.fx_amount, GREATEST(2, scale(trim_scale(s.fx_amount)))) AS "fxAmount", s.fx_diff AS "fxDiff", EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=s.company_id AND x.source_id=s.id) AS reversed,
              COALESCE((SELECT json_agg(json_build_object('billId', a.bill_id, 'amount', a.amount)) FROM supplier_payment_allocation a
                         WHERE a.company_id=s.company_id AND a.payment_id=s.id), '[]'::json) AS allocations
         FROM supplier_payment s
        WHERE s.company_id=$1 AND ($2::date IS NULL OR s.doc_date >= $2) AND ($3::date IS NULL OR s.doc_date <= $3) AND ($4::text IS NULL OR s.supplier_id=$4)
          AND ($5::text[] IS NULL OR s.branch_id = ANY($5))${more}
        ORDER BY s.doc_date DESC, s.doc_no DESC`
    const args = [p.companyId, q.from ?? null, q.to ?? null, q.supplierId ?? null, branchesOf(p)]
    if (!q.changedSince) return (await cq(db, p.companyId, select(), args)).rows
    return withCompany(db, p.companyId, async tx => ({
      rows: (await tx.query(select(` AND (${newer('s', '$6')}
          OR s.id IN (SELECT a.payment_id FROM supplier_payment_allocation a WHERE a.company_id=$1 AND ${newer('a', '$6')})
          OR s.id IN (SELECT x.source_id FROM settlement_reversal x WHERE x.company_id=$1 AND ${newer('x', '$6')}))`), [...args, q.changedSince])).rows,
      ...(await tx.query<{ total: number; parts: number }>(
        `WITH v AS (SELECT v.id FROM supplier_payment v WHERE v.company_id=$1 AND ($2::date IS NULL OR v.doc_date >= $2) AND ($3::date IS NULL OR v.doc_date <= $3) AND ($4::text IS NULL OR v.supplier_id=$4) AND ($5::text[] IS NULL OR v.branch_id = ANY($5)))
         SELECT (SELECT count(*) FROM v)::int AS total, ((SELECT count(*) FROM supplier_payment_allocation a JOIN v ON v.id=a.payment_id WHERE a.company_id=$1) + (SELECT count(*) FROM v WHERE EXISTS (SELECT 1 FROM settlement_reversal x WHERE x.company_id=$1 AND x.source_id=v.id)))::int AS parts`, args)).rows[0]!,
    }))
  })
}
