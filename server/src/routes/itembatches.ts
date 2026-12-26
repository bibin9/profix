import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { can, forbidden, notFound, roleDocsSql, type Principal } from '../access.js'
import { D, Decimal } from '../money.js'
import { lotsLeft, type Lot, type MoveRow } from '../batchesLeft.js'
import { me } from '../app.js'

/*
 * The purchases an item's stock is left from, with what each cost (client, 26 Dec): shown beside the highlighted item in the
 * item dropdown, read one item at a time. Every role that picks items sees it unless its role hides purchase cost
 * (role.show_item_cost). In the user's branches only. The cost is what was paid per stock unit, before VAT, in the base
 * currency: the bill's price once billed, the receipt's until then.
 */
const Q = z.object({ sku: z.string().trim().toUpperCase().min(1).max(60) })
/** The purchases listed one by one; older ones are added up in one row. */
const SHOW = 8

const picksItems = (p: Principal) => (['inventory', 'sales', 'procurement', 'finance'] as const).some(m => can(p, m, 'view'))
/** May this role see what items were bought for in the item dropdown? The Owner always may. */
export async function showsItemCost(tx: Tx, p: Principal): Promise<boolean> {
  return (await tx.query<{ show: boolean }>('SELECT (locked OR show_item_cost) AS show FROM role WHERE company_id=$1 AND id=$2', [p.companyId, p.roleId])).rows[0]?.show ?? false
}

interface Billed { receiptId: string; qty: Decimal; value: Decimal; bills: string[] }
/** What the bills say about the goods of these receipts: a bill made from the receipt is that receipt's; a bill made from the
 *  purchase order covers the order's receipts in the order they came. */
async function billedOf(tx: Tx, companyId: string, sku: string, receipts: string[]): Promise<Map<string, Billed>> {
  const out = new Map<string, Billed>()
  if (!receipts.length) return out
  const add = (receiptId: string, qty: Decimal, each: Decimal, bill: string) => {
    const x = out.get(receiptId) ?? { receiptId, qty: D(0), value: D(0), bills: [] }
    x.qty = x.qty.plus(qty); x.value = x.value.plus(qty.mul(each)); if (!x.bills.includes(bill)) x.bills.push(bill)
    out.set(receiptId, x)
  }
  const own = (await tx.query<{ receipt_id: string; qty: string; net: string; doc_no: string }>(
    `SELECT l.receipt_id, l.qty::text, l.net::text, b.doc_no FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id
      WHERE l.company_id=$1 AND l.sku=$2 AND l.receipt_id = ANY($3) ORDER BY b.posted_at, l.line_no`, [companyId, sku, receipts])).rows
  for (const r of own) add(r.receipt_id, D(r.qty), D(r.net).div(r.qty), r.doc_no)
  const lines = (await tx.query<{ receipt_id: string; po_id: string; po_line_no: number; qty: string }>(
    `SELECT gl.receipt_id, gl.po_id, gl.po_line_no, gl.qty::text FROM goods_receipt_line gl JOIN goods_receipt g ON g.company_id=gl.company_id AND g.id=gl.receipt_id
      WHERE gl.company_id=$1 AND gl.sku=$2 AND gl.po_line_no IS NOT NULL
        AND gl.po_id IN (SELECT x.po_id FROM goods_receipt_line x WHERE x.company_id=$1 AND x.sku=$2 AND x.receipt_id = ANY($3)) ORDER BY g.doc_date, g.posted_at`, [companyId, sku, receipts])).rows
  if (!lines.length) return out
  const bills = (await tx.query<{ po_id: string; po_line_no: number; qty: string; net: string; doc_no: string }>(
    `SELECT COALESCE(l.po_id, b.po_id) AS po_id, l.po_line_no, l.qty::text, l.net::text, b.doc_no FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id
      WHERE l.company_id=$1 AND l.receipt_id IS NULL AND l.po_line_no IS NOT NULL AND COALESCE(l.po_id, b.po_id) = ANY($2) ORDER BY b.doc_date, b.posted_at, l.line_no`,
    [companyId, [...new Set(lines.map(l => l.po_id))]])).rows.map(b => ({ ...b, each: D(b.net).div(b.qty), left: D(b.qty) }))
  for (const l of lines) {
    let need = D(l.qty)
    for (const b of bills) {
      if (need.lte(0)) break
      if (b.po_id !== l.po_id || b.po_line_no !== l.po_line_no || b.left.lte(0)) continue
      const t = Decimal.min(need, b.left)
      b.left = b.left.minus(t); need = need.minus(t); add(l.receipt_id, t, b.each, b.doc_no)
    }
  }
  return out
}

export async function itemBatchRoutes(app: FastifyInstance) {
  app.get('/item-batches', async req => {
    const p = me(req)
    const q = Q.parse(req.query ?? {})
    if (!picksItems(p)) throw forbidden('Your role cannot see stock.')
    return withCompany(app.db, p.companyId, async tx => {
      const it = (await tx.query<{ uom: string; kind: string | null; avg: string | null }>(
        `SELECT i.uom, i.kind, COALESCE(nullif(c.avg_cost, 0), i.std_cost)::text AS avg FROM item i LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku WHERE i.company_id=$1 AND i.sku=$2`, [p.companyId, q.sku])).rows[0]
      if (!it) throw notFound('Item')
      const none = { sku: q.sku, uom: it.uom, batches: [], older: null, qty: '0', average: null }
      if (!await showsItemCost(tx, p)) return { ...none, mayCost: false }
      if (it.kind === 'service' || it.kind === 'nonstock') return { ...none, mayCost: true }

      // every warehouse is worked out, as a transfer brings its purchases from another branch; only the user's own are shown
      const moves = (await tx.query<MoveRow>(
        `SELECT id::int AS id, to_char(move_date,'YYYY-MM-DD') AS date, wh, kind, qty_in::text AS "qtyIn", qty_out::text AS "qtyOut", unit_cost::text AS "unitCost",
                doc_type AS "docType", doc_id AS "docId", doc_no AS "docNo", party_id AS "partyId", batch_no AS "batchNo"
           FROM stock_move WHERE company_id=$1 AND sku=$2 ORDER BY id`, [p.companyId, q.sku])).rows
      const held = (await tx.query<{ wh: string; qty: string }>(
        `SELECT b.wh, b.on_hand::text AS qty FROM stock_balance b JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
          WHERE b.company_id=$1 AND b.sku=$2 AND b.on_hand > 0 AND ($3::text[] IS NULL OR w.branch_id = ANY($3))`, [p.companyId, q.sku, p.branches === 'all' ? null : p.branches])).rows
      const at = lotsLeft(moves)
      const lots = new Map<string, Lot>()
      let other = D(0)
      for (const h of held) {
        // the balance is the truth: what the moves cannot explain (older imports, a deleted document) is not made up
        let left = D(h.qty)
        for (const l of [...(at.get(h.wh) ?? [])].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.seq - a.seq))) {
          const t = Decimal.min(left, l.qty)
          if (t.lte(0)) break
          left = left.minus(t)
          const x = lots.get(l.key)
          if (x) x.qty = x.qty.plus(t); else lots.set(l.key, { ...l, qty: t })
        }
        other = other.plus(left)
      }
      const all = [...lots.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq))
      const billed = await billedOf(tx, p.companyId, q.sku, [...new Set(all.filter(l => l.docType === 'GRN').map(l => l.docId))])
      const direct = new Map((await tx.query<{ id: string; each: string }>(
        `SELECT bill_id AS id, (sum(net) / sum(qty))::text AS each FROM purchase_bill_line WHERE company_id=$1 AND sku=$2 AND bill_id = ANY($3) GROUP BY bill_id`,
        [p.companyId, q.sku, all.filter(l => l.docType === 'BILL').map(l => l.docId)])).rows.map(r => [r.id, D(r.each)]))
      // a role that sees only its own documents gets the date and cost, not the number of a bill it may not open
      const open = p.roleDocsOnly ? new Set((await tx.query<{ doc_no: string }>(`SELECT b.doc_no FROM purchase_bill b WHERE b.company_id=$1${roleDocsSql(p, 'b')}`, [p.companyId])).rows.map(r => r.doc_no)) : null
      // who it was bought from (client, 26 Dec); a customer's return has a customer there, who is not named
      const suppliers = new Map((await tx.query<{ id: string; name: string }>(`SELECT id, name FROM party WHERE company_id=$1 AND kind='supplier' AND id = ANY($2)`,
        [p.companyId, [...new Set(all.flatMap(l => l.partyId ?? []))]])).rows.map(r => [r.id, r.name]))
      const rows = all.map(l => {
        const b = l.docType === 'GRN' ? billed.get(l.docId) : undefined
        const inQty = b ? moves.filter(m => m.docId === l.docId).reduce((s, m) => s.plus(m.qtyIn), D(0)) : D(0)
        // partly billed: the billed part at the bill's price, the rest at the receipt's
        const cost = b ? b.value.plus(Decimal.max(inQty.minus(b.qty), 0).mul(l.unitCost)).div(Decimal.max(inQty, b.qty)) : direct.get(l.docId) ?? l.unitCost
        const nos = b ? b.bills.filter(n => !open || open.has(n)) : l.docType === 'BILL' && open && !open.has(l.docNo) ? [] : [l.docNo]
        return { kind: l.kind, date: l.date, docNo: nos.length ? nos.join(', ') : null, supplier: (nos.length && l.partyId && suppliers.get(l.partyId)) || null, batchNo: l.batchNo, qty: l.qty, cost }
      })
      if (other.gt(0)) rows.unshift({ kind: 'other', date: '', docNo: null, supplier: null, batchNo: null, qty: other, cost: D(it.avg ?? 0) })
      const sum = (x: typeof rows) => { const qty = x.reduce((s, r) => s.plus(r.qty), D(0)); return { qty, average: qty.gt(0) ? x.reduce((s, r) => s.plus(r.qty.mul(r.cost)), D(0)).div(qty) : null } }
      const total = sum(rows), early = rows.slice(0, Math.max(0, rows.length - SHOW)), e = sum(early)
      return { sku: q.sku, uom: it.uom, mayCost: true,
        batches: rows.slice(early.length).map(r => ({ ...r, qty: r.qty.toFixed(4), cost: r.cost.toFixed(4) })),
        older: early.length ? { count: early.length, qty: e.qty.toFixed(4), cost: e.average!.toFixed(4) } : null,
        qty: total.qty.toFixed(4), average: total.average?.toFixed(4) ?? null }
    })
  })
}
