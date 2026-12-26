/* Buying what a sales order is short of (26 Dec): the purchase orders (and transfers) raised for an order stay linked to it,
   what the order is still short of is worked out in one place, and one step raises a draft purchase order for each supplier. */
import { z } from 'zod'
import { Decimal } from 'decimal.js'
import type { Tx } from './db.js'
import { audit } from './audit.js'
import { can, canBranch, requireBranch, forbidden, notFound, conflict, badRequest, type Principal } from './access.js'
import { D } from './money.js'
import { today } from './stock.js'
import { OPEN_SO, LIVE_SOURCE } from './backorders.js'
import { createPO, PurchaseOrderIn } from './routes/purchase.js'

export type SourceType = 'po' | 'transfer'

/** The document was raised for this sales order: they stay linked for as long as both exist. */
export async function linkSource(tx: Tx, companyId: string, soId: string, type: SourceType, id: string) {
  await tx.query('INSERT INTO sales_order_source (company_id, so_id, source_type, source_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [companyId, soId, type, id])
}
/** A deleted sales order, purchase order or transfer leaves no link behind. */
export async function unlinkSources(tx: Tx, companyId: string, ids: string[]) {
  if (ids.length) await tx.query('DELETE FROM sales_order_source WHERE company_id=$1 AND (so_id = ANY($2) OR source_id = ANY($2))', [companyId, ids])
}
/** The lines of an order that wait for stock and have no source on its way are waiting for this document. */
export async function sourceLines(tx: Tx, companyId: string, soId: string, skus: string[], s: { type: SourceType; id: string; no: string; expected: string | null }) {
  await linkSource(tx, companyId, soId, s.type, s.id)
  await tx.query(`UPDATE sales_line l SET bo_source_type=$4, bo_source_id=$5, bo_source_no=$6, bo_expected=coalesce($7::date, l.bo_expected)
                   WHERE l.company_id=$1 AND l.doc_kind='so' AND l.doc_id=$2 AND l.sku = ANY($3) AND NOT (l.bo_source_id IS NOT NULL AND ${LIVE_SOURCE})`, [companyId, soId, skus, s.type, s.id, s.no, s.expected])
}

/** An order's lines are written afresh when it is changed: each item keeps what is being bought for it, unless the order now ships from another store. */
export async function keepSources(tx: Tx, companyId: string, soId: string): Promise<() => Promise<void>> {
  const was = (await tx.query<{ sku: string; wh: string; t: string | null; id: string | null; no: string | null; expected: string | null }>(
    `SELECT l.sku, o.wh, l.bo_source_type AS t, l.bo_source_id AS id, l.bo_source_no AS no, l.bo_expected::text AS expected FROM sales_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.doc_id
      WHERE l.company_id=$1 AND l.doc_kind='so' AND l.doc_id=$2 AND (l.bo_source_id IS NOT NULL OR l.bo_expected IS NOT NULL)`, [companyId, soId])).rows
  return async () => {
    for (const w of was) await tx.query(`UPDATE sales_line l SET bo_source_type=$4, bo_source_id=$5, bo_source_no=$6, bo_expected=$7::date FROM sales_order o
       WHERE o.company_id=l.company_id AND o.id=l.doc_id AND o.wh=$8 AND l.company_id=$1 AND l.doc_kind='so' AND l.doc_id=$2 AND l.sku=$3`, [companyId, soId, w.sku, w.t, w.id, w.no, w.expected, w.wh])
  }
}

export interface ShortLine { lineNo: number; sku: string; name: string; uom: string; qty: string
  /** what the order's store cannot cover: back-ordered once submitted, on a draft what would be */
  short: string
  /** already on its way on this order's own purchase orders and transfers */
  coming: string
  /** a request for supplier quotes for this order that waits for its award */
  asked: string | null
  toBuy: string }

/** What an order is short of, and how much of that nothing is bringing in yet. Services and non-stock items are never short. */
export async function shortLines(tx: Tx, companyId: string, soId: string): Promise<ShortLine[]> {
  const rows = (await tx.query<{ lineNo: number; sku: string; name: string; uom: string; qty: string; short: string; coming: string; asked: string | null }>(
    `SELECT l.line_no AS "lineNo", l.sku, i.name, i.uom, l.qty,
            CASE WHEN o.status='draft' THEN greatest(l.qty - greatest(coalesce(b.on_hand - b.reserved, 0), 0), 0) WHEN o.status = ANY($3) THEN l.back_ordered_qty ELSE 0 END AS short,
            coalesce((SELECT sum(greatest(pl.qty - pl.received_qty, 0)) FROM sales_order_source s JOIN purchase_order po ON po.company_id=s.company_id AND po.id=s.source_id AND s.source_type='po'
                        JOIN purchase_order_line pl ON pl.company_id=po.company_id AND pl.po_id=po.id
                       WHERE s.company_id=o.company_id AND s.so_id=o.id AND pl.sku=l.sku AND po.wh=o.wh AND po.status IN ('draft','open','partly_received')), 0)
          + coalesce((SELECT sum(greatest(CASE WHEN t.status IN ('draft','requested','approved','part_approved') THEN tl.qty ELSE tl.dispatched_qty - tl.received_qty - tl.returned_qty - tl.written_off_qty END, 0)) FROM sales_order_source s
                        JOIN transfer t ON t.company_id=s.company_id AND t.id=s.source_id AND s.source_type='transfer' JOIN transfer_line tl ON tl.company_id=t.company_id AND tl.transfer_id=t.id
                       WHERE s.company_id=o.company_id AND s.so_id=o.id AND tl.sku=l.sku AND t.to_wh=o.wh AND t.status IN ('draft','requested','approved','part_approved','dispatched','partly_received')), 0) AS coming,
            (SELECT min(q.doc_no) FROM rfq q JOIN rfq_line ql ON ql.company_id=q.company_id AND ql.rfq_id=q.id
              WHERE q.company_id=o.company_id AND q.so_id=o.id AND ql.sku=l.sku AND q.status IN ('Draft','Open')) AS asked
       FROM sales_order o JOIN sales_line l ON l.company_id=o.company_id AND l.doc_kind='so' AND l.doc_id=o.id JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
       LEFT JOIN stock_balance b ON b.company_id=o.company_id AND b.sku=l.sku AND b.wh=o.wh
      WHERE o.company_id=$1 AND o.id=$2 AND i.kind='stock' ORDER BY l.line_no`, [companyId, soId, OPEN_SO])).rows
  return rows.filter(r => D(r.short).gt(0)).map(r => ({ ...r, qty: D(r.qty).toFixed(), short: D(r.short).toFixed(), coming: D(r.coming).toFixed(),
    toBuy: r.asked ? '0' : Decimal.max(D(r.short).minus(r.coming), 0).toFixed() }))
}

export const BuyLineIn = z.object({ sku: z.string().trim().toUpperCase().min(1), supplierId: z.string().min(1, 'Choose a supplier.'),
  qty: z.coerce.number().positive('The quantity to buy must be more than 0.'), unitPrice: z.coerce.number().min(0) })
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
/** What the buying needs of its own: when the goods are expected, and the supplier's reference where Process Setup asks for one. */
export const BuyShortIn = z.object({ lines: z.array(BuyLineIn).min(1, 'Choose at least one item to buy.').max(500), expectedDate: day.nullish(), supplierRef: z.string().max(60).optional() })
export interface BoughtPO { id: string; docNo: string; supplierId: string; supplierName: string; items: number }

/** Draft purchase orders for what an order is short of, one for each supplier, each linked to the order. All of it or nothing. */
export async function buyShort(tx: Tx, p: Principal, soId: string, b: z.infer<typeof BuyShortIn>, ip?: string): Promise<BoughtPO[]> {
  if (!can(p, 'procurement', 'create')) throw forbidden('Your role cannot raise purchase orders.')
  // one buyer at a time for one order, so the same shortage is never bought twice
  const o = (await tx.query<{ doc_no: string; wh: string; branch_id: string; status: string; customer: string }>(
    `SELECT o.doc_no, o.wh, o.branch_id, o.status, c.name AS customer FROM sales_order o JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id WHERE o.company_id=$1 AND o.id=$2 FOR UPDATE OF o`, [p.companyId, soId])).rows[0]
  if (!o || !canBranch(p, o.branch_id)) throw notFound('Sales order')
  requireBranch(p, o.branch_id)
  if (o.status === 'cancelled') throw conflict(`${o.doc_no} is cancelled. Nothing is bought for it.`)
  if (b.expectedDate && b.expectedDate < today()) throw badRequest('The expected date cannot be in the past.')
  const short = new Map((await shortLines(tx, p.companyId, soId)).map(l => [l.sku, l]))
  const seen = new Set<string>()
  for (const l of b.lines) {
    if (seen.has(l.sku)) throw badRequest(`${l.sku} is listed twice. Put the total on one line.`)
    seen.add(l.sku)
    const s = short.get(l.sku)
    if (!s) throw conflict(`${o.doc_no} is not short of ${l.sku} any more. Leave it out.`)
    if (s.asked) throw conflict(`Suppliers are already asked to quote for ${l.sku} on ${s.asked}. Award it, or cancel it first.`)
    if (D(s.toBuy).lte(0)) throw conflict(`${l.sku} is already being bought for ${o.doc_no}.`)
  }
  const out: BoughtPO[] = []
  for (const supplierId of [...new Set(b.lines.map(l => l.supplierId))]) {
    const lines = b.lines.filter(l => l.supplierId === supplierId)
    const po = await createPO(tx, p, PurchaseOrderIn.parse({ supplierId, wh: o.wh, date: today(), expectedDate: b.expectedDate ?? null, ...(b.supplierRef ? { supplierRef: b.supplierRef } : {}),
      notes: `For sales order ${o.doc_no} (${o.customer})`, lines: lines.map(l => ({ sku: l.sku, qty: D(l.qty).toFixed(4), unitPrice: D(l.unitPrice).toFixed(4) })) }), ip)
    await sourceLines(tx, p.companyId, soId, lines.map(l => l.sku), { type: 'po', id: po.id, no: po.docNo, expected: b.expectedDate ?? null })
    for (const l of lines) await audit(tx, p, 'back_order_source', 'sales_order', soId, null, { soNo: o.doc_no, lineNo: short.get(l.sku)!.lineNo, sku: l.sku, qty: D(l.qty).toFixed(), source: 'po', docNo: po.docNo, expected: b.expectedDate ?? null }, ip)
    out.push({ id: po.id, docNo: po.docNo, supplierId, supplierName: po.supplierName, items: lines.length })
  }
  return out
}

export interface SourceDoc { type: SourceType; id: string; docNo: string; date: string; expected: string | null; status: string; supplierId: string | null; supplierName: string | null; total: string | null
  lines: { sku: string; qty: string; received: string }[]; open: boolean }
/** The purchase orders and transfers raised for a sales order. One the person may not open is named without its supplier or amount. */
export async function sourcesOf(tx: Tx, p: Principal, soId: string): Promise<SourceDoc[]> {
  const at = (b: string) => p.branches === 'all' || p.branches.includes(b)
  const pos = (await tx.query<Omit<SourceDoc, 'type' | 'open'> & { branch: string }>(
    `SELECT po.id, po.doc_no AS "docNo", po.doc_date::text AS date, po.expected_date::text AS expected, po.status, po.supplier_id AS "supplierId", s.name AS "supplierName", po.total, po.branch_id AS branch,
            (SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty::text, 'received', l.received_qty::text) ORDER BY l.line_no) FROM purchase_order_line l WHERE l.company_id=po.company_id AND l.po_id=po.id
               AND EXISTS (SELECT 1 FROM sales_line sl WHERE sl.company_id=po.company_id AND sl.doc_kind='so' AND sl.doc_id=x.so_id AND sl.sku=l.sku)) AS lines
       FROM sales_order_source x JOIN purchase_order po ON po.company_id=x.company_id AND po.id=x.source_id JOIN party s ON s.company_id=po.company_id AND s.id=po.supplier_id
      WHERE x.company_id=$1 AND x.so_id=$2 AND x.source_type='po' ORDER BY po.doc_date, po.doc_no`, [p.companyId, soId])).rows
  const trs = (await tx.query<Omit<SourceDoc, 'type' | 'open'>>(
    `SELECT t.id, t.doc_no AS "docNo", t.doc_date::text AS date, NULL AS expected, t.status, NULL AS "supplierId", w.name AS "supplierName", NULL AS total,
            (SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty::text, 'received', l.received_qty::text) ORDER BY l.line_no) FROM transfer_line l WHERE l.company_id=t.company_id AND l.transfer_id=t.id) AS lines
       FROM sales_order_source x JOIN transfer t ON t.company_id=x.company_id AND t.id=x.source_id JOIN warehouse w ON w.company_id=t.company_id AND w.id=t.from_wh
      WHERE x.company_id=$1 AND x.so_id=$2 AND x.source_type='transfer' ORDER BY t.doc_date, t.doc_no`, [p.companyId, soId])).rows
  return [...pos.map(({ branch, ...r }) => { const open = can(p, 'procurement', 'view') && at(branch); return { type: 'po' as const, ...r, lines: r.lines ?? [], open, ...(open ? {} : { supplierId: null, supplierName: null, total: null }) } }),
    ...trs.map(r => ({ type: 'transfer' as const, ...r, lines: r.lines ?? [], open: can(p, 'inventory', 'view') }))]
}

export interface ForOrder { id: string; docNo: string; date: string; status: string; customerName: string | null; open: boolean }
/** The sales orders a purchase order or transfer was raised for. */
export async function ordersFor(tx: Tx, p: Principal, type: SourceType, ids: string[]): Promise<ForOrder[]> {
  const rows = (await tx.query<ForOrder & { branch: string }>(
    `SELECT DISTINCT o.id, o.doc_no AS "docNo", o.doc_date::text AS date, o.status, c.name AS "customerName", o.branch_id AS branch FROM sales_order_source x
       JOIN sales_order o ON o.company_id=x.company_id AND o.id=x.so_id JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id
      WHERE x.company_id=$1 AND x.source_type=$2 AND x.source_id = ANY($3) ORDER BY 3, 2`, [p.companyId, type, ids])).rows
  return rows.map(({ branch, ...r }) => { const open = (can(p, 'sales', 'view') || can(p, 'finance', 'view')) && canBranch(p, branch); return { ...r, open, ...(open ? {} : { customerName: null }) } })
}
