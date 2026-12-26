/* Back orders, as in Superfix parts planning. A confirmed order holds what is free in its warehouse (reserved_qty); the
   rest of each stock line is back-ordered (back_ordered_qty). Stock coming in goes to waiting lines before anyone else
   can take it: the line the receipt was raised for first (its purchase order or transfer), then the oldest order. */
import { Decimal } from 'decimal.js'
import type { Tx } from './db.js'
import { D } from './money.js'

/** Orders that can wait for stock: confirmed or partly invoiced, and (Workflow Studio 2A) those invoiced ahead of their goods, which
 *  are invoiced in full or closed while the goods are still owed. Any other invoiced or closed order has nothing waiting. */
export const OPEN_SO = ['confirmed', 'partly_invoiced', 'invoiced', 'closed']

/** What open orders still wait for of one stock_balance row's item in its warehouse (SQL; `b` is the row's alias). */
export const waitingAt = (b: string) => `COALESCE((SELECT sum(wl.back_ordered_qty) FROM sales_line wl JOIN sales_order wo ON wo.company_id=wl.company_id AND wo.id=wl.doc_id
  WHERE wl.company_id=${b}.company_id AND wl.doc_kind='so' AND wl.sku=${b}.sku AND wl.back_ordered_qty > 0 AND wo.wh=${b}.wh AND wo.status IN (${OPEN_SO.map(x => `'${x}'`).join(', ')})), 0)`
/** Committed: sold on open orders and not yet delivered, held or waiting, as the item page and Item Stock Status count it (SQL). */
export const committedAt = (b: string) => `(greatest(${b}.reserved, 0) + ${waitingAt(b)})`
/** One item's available total over the stock_balance rows of a query (SQL aggregate): on hand less committed, never below zero, so
 *  free stock in one warehouse is set against what orders wait for in another (client, 26 Dec; stockTotal does the same on the screens). */
export const availableTotal = (b: string) => `greatest(COALESCE(sum(greatest(${b}.on_hand, 0) - ${committedAt(b)}), 0), 0)`

/** A sourcing document still on its way: a purchase order not cancelled, closed or fully received; a transfer not cancelled or received. */
export const LIVE_SOURCE = `((l.bo_source_type = 'po' AND EXISTS (SELECT 1 FROM purchase_order po WHERE po.company_id=l.company_id AND po.id=l.bo_source_id AND po.status IN ('draft','open','partly_received')))
                  OR (l.bo_source_type = 'transfer' AND EXISTS (SELECT 1 FROM transfer t WHERE t.company_id=l.company_id AND t.id=l.bo_source_id AND t.status IN ('draft','requested','approved','part_approved','dispatched','partly_received'))))`

/**
 * Give free stock of one item in one warehouse to the orders waiting for it. `prefer` names documents (a purchase order
 * or transfer id) whose lines are filled first. The caller holds the stock_balance row lock. Returns what was filled.
 */
export async function fillBackOrders(tx: Tx, companyId: string, sku: string, wh: string, prefer: string[] = []) {
  const waiting = (await tx.query<{ doc_id: string; line_no: number; back: string; source_id: string | null }>(
    `SELECT l.doc_id, l.line_no, l.back_ordered_qty AS back, l.bo_source_id AS source_id
       FROM sales_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.doc_id
      WHERE l.company_id=$1 AND l.doc_kind='so' AND l.sku=$2 AND o.wh=$3 AND o.status = ANY($4) AND l.back_ordered_qty > 0
      ORDER BY ((l.bo_source_id = ANY($5::text[])) IS TRUE OR EXISTS (SELECT 1 FROM sales_order_source x WHERE x.company_id=l.company_id AND x.so_id=l.doc_id AND x.source_id = ANY($5::text[]))) DESC, o.doc_date, o.doc_no, l.line_no
      FOR UPDATE OF l`, [companyId, sku, wh, OPEN_SO, prefer.filter(Boolean)])).rows
  const filled: { soId: string; lineNo: number; qty: Decimal }[] = []
  if (!waiting.length) return filled
  const bal = (await tx.query<{ on_hand: string; reserved: string }>('SELECT on_hand, reserved FROM stock_balance WHERE company_id=$1 AND sku=$2 AND wh=$3 FOR UPDATE', [companyId, sku, wh])).rows[0]
  if (!bal) return filled
  let free = Decimal.max(D(bal.on_hand).minus(bal.reserved), 0)
  for (const w of waiting) {
    if (free.lte(0)) break
    const take = Decimal.min(free, D(w.back))
    const done = D(w.back).minus(take).lte(0)
    await tx.query(`UPDATE sales_line SET reserved_qty = reserved_qty + $4, back_ordered_qty = back_ordered_qty - $4,
                           bo_source_type = CASE WHEN $5 THEN NULL ELSE bo_source_type END, bo_source_id = CASE WHEN $5 THEN NULL ELSE bo_source_id END,
                           bo_source_no = CASE WHEN $5 THEN NULL ELSE bo_source_no END, bo_expected = CASE WHEN $5 THEN NULL ELSE bo_expected END
                     WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [companyId, w.doc_id, w.line_no, take.toFixed(4), done])
    await tx.query('UPDATE stock_balance SET reserved = reserved + $4 WHERE company_id=$1 AND sku=$2 AND wh=$3', [companyId, sku, wh, take.toFixed(4)])
    free = free.minus(take)
    filled.push({ soId: w.doc_id, lineNo: w.line_no, qty: take })
  }
  return filled
}

/** A line no longer waits for stock (order cancelled or closed): nothing back-ordered, and its sourcing link goes. */
export async function clearBackOrder(tx: Tx, companyId: string, soId: string, lineNo?: number) {
  await tx.query(`UPDATE sales_line SET back_ordered_qty = 0, bo_source_type = NULL, bo_source_id = NULL, bo_source_no = NULL, bo_expected = NULL
                   WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND ($3::int IS NULL OR line_no=$3)`, [companyId, soId, lineNo ?? null])
}

/** Reduce a line's back order by what left the warehouse for it from free stock (or what was credited and will not go). */
export async function reduceBackOrder(tx: Tx, companyId: string, soId: string, lineNo: number, qty: Decimal) {
  if (qty.lte(0)) return
  await tx.query(`UPDATE sales_line SET back_ordered_qty = greatest(0, back_ordered_qty - $4),
                         bo_source_type = CASE WHEN back_ordered_qty - $4 <= 0 THEN NULL ELSE bo_source_type END,
                         bo_source_id = CASE WHEN back_ordered_qty - $4 <= 0 THEN NULL ELSE bo_source_id END,
                         bo_source_no = CASE WHEN back_ordered_qty - $4 <= 0 THEN NULL ELSE bo_source_no END,
                         bo_expected = CASE WHEN back_ordered_qty - $4 <= 0 THEN NULL ELSE bo_expected END
                   WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [companyId, soId, lineNo, qty.toFixed(4)])
}
