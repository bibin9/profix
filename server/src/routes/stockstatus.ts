/* BRD v1.3, BR-89: Item Stock Status. The six stock figures of each stock item at each warehouse of the user's branches,
   in one query, from the same rows the other screens read, with the documents behind each figure:
     On hand     stock_balance.on_hand (the stock ledger), never below 0; goods delivered before their receipt, where the
                 company allows it, are said beside it as `ahead`
     Committed   sold on open sales orders and not yet delivered, in stock or not (client, 26 Dec: committed for selling):
                 sales_line.reserved_qty ("Held" on the order and Back Orders) plus back_ordered_qty
     Available   on hand less committed, never below 0
     Back order  the part of Committed not covered by stock: sales_line.back_ordered_qty (the Back Orders screen)
     In transit  dispatched less received on transfers to the warehouse (the In Transit report)
     On order    still to come on purchase orders awaiting approval, open or partly received (Low Stock's On order)
   Quantities only, no cost. Anyone who sees stock, sales or purchasing may read it, for the warehouses of their branches. */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { can, forbidden, type Principal } from '../access.js'
import { me } from '../app.js'
import { D } from '../money.js'
import { OPEN_SO } from '../backorders.js'

const canView = (p: Principal) => can(p, 'inventory', 'view') || can(p, 'sales', 'view') || can(p, 'procurement', 'view')

interface Doc { kind: 'so' | 'transfer' | 'po'; id: string; no: string; date: string; qty: string; party: string | null; expected: string | null }
interface Row { sku: string; wh: string; onHand: string; ahead: string; committed: string; available: string; backOrder: string; inTransit: string; onOrder: string
  docs: { committed: Doc[]; backOrder: Doc[]; inTransit: Doc[]; onOrder: Doc[] } }

export async function stockStatusRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/stock-status', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden('Your role cannot see stock.')
    const q = z.object({ sku: z.string().trim().max(60).optional() }).parse(req.query ?? {})
    const branches = p.branches === 'all' ? null : p.branches
    const sku = q.sku ? q.sku.toUpperCase() : null
    return withCompany(db, p.companyId, async tx => {
      const scope = `JOIN warehouse w ON w.company_id=x.company_id AND w.id=x.wh JOIN item i ON i.company_id=x.company_id AND i.sku=x.sku AND i.kind='stock'
                     WHERE ($2::text[] IS NULL OR w.branch_id = ANY($2)) AND ($3::text IS NULL OR x.sku=$3)`
      const onHand = (await tx.query<{ sku: string; wh: string; qty: string }>(
        `SELECT x.sku, x.wh, x.on_hand AS qty FROM stock_balance x ${scope} AND x.company_id=$1 AND x.on_hand <> 0`, [p.companyId, branches, sku])).rows
      const soLines = (await tx.query<{ sku: string; wh: string; id: string; no: string; date: string; party: string; held: string; back: string; expected: string | null }>(
        `SELECT x.sku, x.wh, x.id, x.no, x.date, x.party, x.held, x.back, x.expected FROM (
           SELECT l.company_id, l.sku, o.wh, o.id, o.doc_no AS no, to_char(o.doc_date,'YYYY-MM-DD') AS date, c.name AS party,
                  sum(l.reserved_qty) AS held, sum(l.back_ordered_qty) AS back, to_char(min(l.bo_expected),'YYYY-MM-DD') AS expected
             FROM sales_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.doc_id JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id
            WHERE l.company_id=$1 AND l.doc_kind='so' AND o.status = ANY($4) AND (l.reserved_qty > 0 OR l.back_ordered_qty > 0)
            GROUP BY l.company_id, l.sku, o.wh, o.id, o.doc_no, o.doc_date, c.name) x ${scope}
         ORDER BY x.date, x.no`, [p.companyId, branches, sku, OPEN_SO])).rows
      const transit = (await tx.query<{ sku: string; wh: string; id: string; no: string; date: string; party: string; qty: string }>(
        `SELECT x.sku, x.wh, x.id, x.no, x.date, x.party, x.qty FROM (
           SELECT l.company_id, l.sku, t.to_wh AS wh, t.id, t.doc_no AS no, to_char(coalesce(t.dispatched_at::date, t.doc_date),'YYYY-MM-DD') AS date, f.name AS party, sum(l.dispatched_qty - l.received_qty - l.returned_qty - l.written_off_qty) AS qty
             FROM transfer_line l JOIN transfer t ON t.company_id=l.company_id AND t.id=l.transfer_id JOIN warehouse f ON f.company_id=t.company_id AND f.id=t.from_wh
            WHERE l.company_id=$1 AND t.status IN ('dispatched','partly_received') AND l.dispatched_qty > l.received_qty + l.returned_qty + l.written_off_qty
            GROUP BY l.company_id, l.sku, t.to_wh, t.id, t.doc_no, t.dispatched_at, t.doc_date, f.name) x ${scope}
         ORDER BY x.date, x.no`, [p.companyId, branches, sku])).rows
      const onOrder = (await tx.query<{ sku: string; wh: string; id: string; no: string; date: string; party: string; qty: string; expected: string | null }>(
        `SELECT x.sku, x.wh, x.id, x.no, x.date, x.party, x.qty, x.expected FROM (
           SELECT l.company_id, l.sku, o.wh, o.id, o.doc_no AS no, to_char(o.doc_date,'YYYY-MM-DD') AS date, s.name AS party, to_char(o.expected_date,'YYYY-MM-DD') AS expected,
                  sum(greatest(l.qty - l.received_qty, 0)) AS qty
             FROM purchase_order_line l JOIN purchase_order o ON o.company_id=l.company_id AND o.id=l.po_id JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id
            WHERE l.company_id=$1 AND o.status IN ('draft','open','partly_received')
            GROUP BY l.company_id, l.sku, o.wh, o.id, o.doc_no, o.doc_date, s.name, o.expected_date HAVING sum(greatest(l.qty - l.received_qty, 0)) > 0) x ${scope}
         ORDER BY x.date, x.no`, [p.companyId, branches, sku])).rows

      const out = new Map<string, Row>()
      const at = (s: string, wh: string) => {
        const k = `${s}|${wh}`
        let r = out.get(k)
        if (!r) { r = { sku: s, wh, onHand: '0', ahead: '0', committed: '0', available: '0', backOrder: '0', inTransit: '0', onOrder: '0', docs: { committed: [], backOrder: [], inTransit: [], onOrder: [] } }; out.set(k, r) }
        return r
      }
      const add = (a: string, b: string) => D(a).plus(b).toFixed()
      for (const r of onHand) { const row = at(r.sku, r.wh), qty = D(r.qty); if (qty.lt(0)) row.ahead = qty.neg().toFixed(); else row.onHand = qty.toFixed() }
      for (const r of soLines) {
        const row = at(r.sku, r.wh), sold = add(r.held, r.back)
        if (D(sold).gt(0)) { row.committed = add(row.committed, sold); row.docs.committed.push({ kind: 'so', id: r.id, no: r.no, date: r.date, qty: sold, party: r.party, expected: null }) }
        if (D(r.back).gt(0)) { row.backOrder = add(row.backOrder, r.back); row.docs.backOrder.push({ kind: 'so', id: r.id, no: r.no, date: r.date, qty: D(r.back).toFixed(), party: r.party, expected: r.expected }) }
      }
      for (const r of transit) { const row = at(r.sku, r.wh); row.inTransit = add(row.inTransit, r.qty); row.docs.inTransit.push({ kind: 'transfer', id: r.id, no: r.no, date: r.date, qty: D(r.qty).toFixed(), party: r.party, expected: null }) }
      for (const r of onOrder) { const row = at(r.sku, r.wh); row.onOrder = add(row.onOrder, r.qty); row.docs.onOrder.push({ kind: 'po', id: r.id, no: r.no, date: r.date, qty: D(r.qty).toFixed(), party: r.party, expected: r.expected }) }
      for (const r of out.values()) { const a = D(r.onHand).minus(r.committed); r.available = (a.gt(0) ? a : D(0)).toFixed() }
      return { rows: [...out.values()].sort((a, b) => a.sku.localeCompare(b.sku) || a.wh.localeCompare(b.wh)) }
    })
  })
}
