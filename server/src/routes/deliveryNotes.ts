import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { requirePerm, canBranch, notFound, type Principal } from '../access.js'
import { me } from '../app.js'

/* Report step 2 (20 Dec): delivery notes as a register of their own, under Sales. Delivery notes were already real
   records (from an order, from an invoice, or without an order, several per order for part deliveries); they were
   only reachable through their order or invoice. This reads them; it posts nothing and moves no stock: delivering
   stays where it was (the order's Deliver, the invoice, and "Deliver without an order"). */

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const branchesOf = (p: Principal) => (p.branches === 'all' ? null : p.branches)

/* the orders a note carried and the invoices that billed it (on the note itself, or invoiced later). The numbers are gathered
   first and then looked up: written as "this or one of those", every order was read for every note (25 Dec: 13 s for 500 notes) */
const ORDERS = `(SELECT json_agg(DISTINCT jsonb_build_object('id', so.id, 'docNo', so.doc_no)) FROM sales_order so
  WHERE so.company_id=d.company_id AND so.id = ANY(ARRAY(SELECT d.so_id UNION SELECT l.so_id FROM delivery_note_line l WHERE l.company_id=d.company_id AND l.delivery_id=d.id)))`
const INVOICES = `(SELECT json_agg(DISTINCT jsonb_build_object('id', v.id, 'docNo', v.doc_no)) FROM sales_invoice v
  WHERE v.company_id=d.company_id AND v.id = ANY(ARRAY(SELECT d.invoice_id UNION SELECT di.invoice_id FROM delivery_invoice di WHERE di.company_id=d.company_id AND di.delivery_id=d.id)))`
const QTY = `(SELECT coalesce(sum(l.qty), 0) FROM delivery_note_line l WHERE l.company_id=d.company_id AND l.delivery_id=d.id)`
const BILLED = `(SELECT coalesce(sum(di.qty), 0) FROM delivery_invoice di WHERE di.company_id=d.company_id AND di.delivery_id=d.id)`
/* billed with its invoice (made from the invoice), billed later in full or in part, or still to invoice */
export const DN_STATUS = `CASE WHEN d.invoice_id IS NOT NULL OR ${BILLED} >= ${QTY} THEN 'Invoiced' WHEN ${BILLED} > 0 THEN 'Partly invoiced' ELSE 'To invoice' END`

export async function deliveryNoteRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/delivery-notes', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'view')
    const q = z.object({
      from: Day.optional(), to: Day.optional(), customerId: z.string().max(100).optional(), branch: z.string().max(100).optional(),
      status: z.enum(['To invoice', 'Partly invoiced', 'Invoiced']).optional(), q: z.string().trim().max(100).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(500), offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query)
    const like = q.q ? q.q.replace(/[\\%_]/g, m => `\\${m}`) : null
    return withCompany(db, p.companyId, async tx => {
      const base = `FROM delivery_note d JOIN warehouse w ON w.company_id=d.company_id AND w.id=d.wh JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
        WHERE d.company_id=$1 AND ($2::text[] IS NULL OR w.branch_id = ANY($2)) AND ($3::date IS NULL OR d.doc_date >= $3) AND ($4::date IS NULL OR d.doc_date <= $4)
          AND ($5::text IS NULL OR d.customer_id=$5) AND ($6::text IS NULL OR w.branch_id=$6) AND ($7::text IS NULL OR ${DN_STATUS}=$7)
          AND ($8::text IS NULL OR d.doc_no ILIKE '%'||$8||'%' OR c.name ILIKE '%'||$8||'%' OR ${ORDERS}::text ILIKE '%'||$8||'%' OR ${INVOICES}::text ILIKE '%'||$8||'%')`
      const args = [p.companyId, branchesOf(p), q.from ?? null, q.to ?? null, q.customerId || null, q.branch || null, q.status ?? null, like]
      // the notes of this page first, then their orders, invoices and quantities: those are not worked out for the pages before it
      const rows = (await tx.query(
        `SELECT d.id, d.doc_no AS "docNo", to_char(d.doc_date,'YYYY-MM-DD') AS date, d.customer_id AS "customerId", c.name AS "customerName",
                d.wh, w.name AS "whName", w.branch_id AS "branchId", d.vehicle, ${ORDERS} AS orders, ${INVOICES} AS invoices,
                ${QTY} AS qty, (SELECT count(*)::int FROM delivery_note_line l WHERE l.company_id=d.company_id AND l.delivery_id=d.id) AS lines,
                ${DN_STATUS} AS status, EXISTS (SELECT 1 FROM package k WHERE k.company_id=d.company_id AND k.delivery_id=d.id) AS packed
           FROM delivery_note d JOIN warehouse w ON w.company_id=d.company_id AND w.id=d.wh JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
          WHERE d.company_id=$1 AND d.id = ANY(ARRAY(SELECT d.id ${base} ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT $9 OFFSET $10))
          ORDER BY d.doc_date DESC, d.doc_no DESC`, [...args, q.limit, q.offset])).rows
      const total = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n ${base}`, args)).rows[0]!.n
      return { total, rows }
    })
  })

  app.get('/delivery-notes/:id', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'view')
    const { id } = z.object({ id: z.string().max(100) }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const h = (await tx.query(
        `SELECT d.id, d.doc_no AS "docNo", to_char(d.doc_date,'YYYY-MM-DD') AS date, d.customer_id AS "customerId", c.name AS "customerName",
                d.wh, w.name AS "whName", w.branch_id AS "branchId", d.vehicle, ${ORDERS} AS orders, ${INVOICES} AS invoices, ${DN_STATUS} AS status,
                (SELECT json_agg(jsonb_build_object('id', k.id, 'docNo', k.doc_no)) FROM package k WHERE k.company_id=d.company_id AND k.delivery_id=d.id) AS packages,
                u.name AS "postedBy", d.posted_at AS "postedAt"
           FROM delivery_note d JOIN warehouse w ON w.company_id=d.company_id AND w.id=d.wh JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
           LEFT JOIN app_user u ON u.company_id=d.company_id AND u.id=d.posted_by
          WHERE d.company_id=$1 AND d.id=$2`, [p.companyId, id])).rows[0] as { branchId: string } | undefined
      if (!h || !canBranch(p, h.branchId)) throw notFound('Delivery note')
      // each line against what it was for: the order line (ordered, delivered on every note so far, left to deliver)
      // or, for a note made from an invoice, the invoice line (invoiced, delivered, left after credit notes)
      const lines = (await tx.query(
        `SELECT l.sku, i.name, l.description, l.qty,
                -- the batches that went out on it (a note from before they were kept: from its stock moves, one line an item)
                COALESCE(l.batches, CASE WHEN (SELECT count(*) FROM delivery_note_line x WHERE x.company_id=l.company_id AND x.delivery_id=l.delivery_id AND x.sku=l.sku) = 1 THEN
                  (SELECT jsonb_agg(jsonb_build_object('batchNo', m.batch_no, 'qty', m.qty, 'expiryDate', to_char(b.expiry_date,'YYYY-MM-DD')) ORDER BY b.expiry_date NULLS LAST, m.batch_no)
                     FROM (SELECT batch_no, sum(qty_out) AS qty FROM stock_move WHERE company_id=l.company_id AND doc_id=l.delivery_id AND sku=l.sku AND batch_no IS NOT NULL AND qty_out > 0 GROUP BY batch_no) m
                     LEFT JOIN item_batch b ON b.company_id=l.company_id AND b.sku=l.sku AND b.batch_no=m.batch_no) END) AS batches, so.doc_no AS "soNo", so.id AS "soId", l.so_line_no AS "soLineNo",
                CASE WHEN d.invoice_id IS NOT NULL OR l.so_line_no IS NULL THEN 0 ELSE l.qty - COALESCE((SELECT sum(di.qty) FROM delivery_invoice di
                  WHERE di.company_id=l.company_id AND di.delivery_id=l.delivery_id AND di.so_line_no=l.so_line_no AND di.so_id IS NOT DISTINCT FROM l.so_id), 0) END AS "toInvoice",
                coalesce(sl.qty, il.qty) AS ordered,
                coalesce(sl.delivered_qty, il.delivered_qty) AS delivered,
                greatest(coalesce(sl.qty - sl.delivered_qty, il.qty - il.delivered_qty - il.credited_qty), 0) AS remaining
           FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id
           JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
           LEFT JOIN sales_order so ON so.company_id=l.company_id AND so.id=coalesce(l.so_id, d.so_id)
           LEFT JOIN sales_line sl ON l.so_line_no IS NOT NULL AND sl.company_id=l.company_id AND sl.doc_kind='so' AND sl.doc_id=coalesce(l.so_id, d.so_id) AND sl.line_no=l.so_line_no
           LEFT JOIN sales_invoice_line il ON l.so_line_no IS NULL AND il.company_id=l.company_id AND il.invoice_id=d.invoice_id AND il.line_no=l.invoice_line_no
          WHERE l.company_id=$1 AND l.delivery_id=$2
          ORDER BY so.doc_no NULLS FIRST, coalesce(l.so_line_no, l.invoice_line_no)`, [p.companyId, id])).rows
      return { ...h, lines }
    })
  })
}
