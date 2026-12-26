/* Back Orders (Superfix parts planning on sales orders): every open order line still waiting for stock, what other
   warehouses have free, the supplier it was last bought from, and one-step sourcing: raise a draft purchase order or a
   draft transfer for the back-ordered quantity, linked to the line, and record when the goods are expected.
   A line is sourced once; when that purchase order or transfer is cancelled it can be sourced again. */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, forbidden, notFound, conflict, badRequest, requireBranch, type Principal } from '../access.js'
import { me } from '../app.js'
import { D } from '../money.js'
import { today } from '../stock.js'
import { OPEN_SO, LIVE_SOURCE } from '../backorders.js'
import { createPO, PurchaseOrderIn } from './purchase.js'
import { createTransferDraft, TransferIn } from './inventory.js'
import { buyShort, BuyShortIn, linkSource, ordersFor, shortLines, sourcesOf } from '../buyshort.js'

const canView = (p: Principal) => can(p, 'inventory', 'view') || can(p, 'sales', 'view') || can(p, 'procurement', 'view')
/** The steps this user can take on a back-ordered line, so the screen shows only those. */
function rowActions(p: Principal, r: { branchId: string; sourced: boolean; elsewhere: unknown[] }) {
  const a: string[] = []
  if (!canBranch(p, r.branchId)) return a
  if (!r.sourced && can(p, 'procurement', 'create')) a.push('po')
  if (!r.sourced && r.elsewhere.length && can(p, 'inventory', 'create')) a.push('transfer')
  if (can(p, 'procurement', 'create') || can(p, 'inventory', 'create')) a.push('expected')
  return a
}

interface BORow {
  soId: string; soNo: string; date: string; customerId: string; customerName: string; wh: string; whName: string; branchId: string; lineNo: number
  sku: string; name: string; uom: string; ordered: string; reserved: string; backOrdered: string
  sourceType: 'po' | 'transfer' | null; sourceId: string | null; sourceNo: string | null; expected: string | null; sourced: boolean
}

async function readRows(tx: Tx, p: Principal, filter: { wh?: string; soId?: string; lineNo?: number }) {
  const branches = p.branches === 'all' ? null : p.branches
  const rows = (await tx.query<BORow>(
    `SELECT o.id AS "soId", o.doc_no AS "soNo", o.doc_date AS date, o.customer_id AS "customerId", c.name AS "customerName", o.wh, w.name AS "whName", o.branch_id AS "branchId",
            l.line_no AS "lineNo", l.sku, i.name, i.uom, l.qty AS ordered, l.reserved_qty AS reserved, l.back_ordered_qty AS "backOrdered",
            l.bo_source_type AS "sourceType", l.bo_source_id AS "sourceId", l.bo_source_no AS "sourceNo", to_char(l.bo_expected, 'YYYY-MM-DD') AS expected,
            (l.bo_source_id IS NOT NULL AND ${LIVE_SOURCE}) AS sourced
       FROM sales_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.doc_id
       JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
       JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
      WHERE l.company_id=$1 AND l.doc_kind='so' AND l.back_ordered_qty > 0 AND o.status = ANY($2)
        AND ($3::text[] IS NULL OR o.branch_id = ANY($3)) AND ($4::text IS NULL OR o.wh=$4) AND ($5::text IS NULL OR o.id=$5) AND ($6::int IS NULL OR l.line_no=$6)
      ORDER BY o.doc_date, o.doc_no, l.line_no`, [p.companyId, OPEN_SO, branches, filter.wh ?? null, filter.soId ?? null, filter.lineNo ?? null])).rows
  const skus = [...new Set(rows.map(r => r.sku))]
  // quantities only: what every other warehouse has free (on hand less what its own orders hold)
  const free = skus.length ? (await tx.query<{ sku: string; wh: string; name: string; branch_id: string; free: string }>(
    `SELECT b.sku, b.wh, w.name, w.branch_id, b.on_hand - b.reserved AS free FROM stock_balance b JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
      WHERE b.company_id=$1 AND b.sku = ANY($2) AND b.on_hand - b.reserved > 0 AND w.active ORDER BY free DESC, w.name`, [p.companyId, skus])).rows : []
  // the supplier each item was last ordered from, at that price
  const last = skus.length ? (await tx.query<{ sku: string; supplier_id: string; supplier_name: string; unit_price: string }>(
    `SELECT DISTINCT ON (pl.sku) pl.sku, o.supplier_id, s.name AS supplier_name, pl.unit_price
       FROM purchase_order_line pl JOIN purchase_order o ON o.company_id=pl.company_id AND o.id=pl.po_id JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id
      WHERE pl.company_id=$1 AND pl.sku = ANY($2) AND o.status <> 'cancelled' ORDER BY pl.sku, o.doc_date DESC, o.doc_no DESC`, [p.companyId, skus])).rows : []
  return rows.map(r => {
    const elsewhere = free.filter(f => f.sku === r.sku && f.wh !== r.wh).map(f => ({ wh: f.wh, name: f.name, free: D(f.free).toFixed() }))
    const s = last.find(x => x.sku === r.sku)
    const row = { ...r, sourceType: r.sourced ? r.sourceType : null, sourceId: r.sourced ? r.sourceId : null, sourceNo: r.sourced ? r.sourceNo : null,
      elsewhere, lastSupplier: s ? { id: s.supplier_id, name: s.supplier_name, unitPrice: D(s.unit_price).toFixed() } : null }
    return { ...row, actions: rowActions(p, row) }
  })
}

const Line = z.object({ soId: z.string().min(1), lineNo: z.coerce.number().int().positive() })

export async function backOrderRoutes(app: FastifyInstance) {
  const db = app.db

  /** Every open order line waiting for stock in the user's branches (optionally one warehouse), oldest order first. */
  app.get('/back-orders', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden()
    const q = z.object({ wh: z.string().optional() }).parse(req.query)
    return withCompany(db, p.companyId, tx => readRows(tx, p, { wh: q.wh }))
  })

  /** How many lines wait for stock in the user's branches (the menu badge and the home tile). */
  app.get('/back-orders/count', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden()
    const branches = p.branches === 'all' ? null : p.branches
    const r = (await cq(db, p.companyId,
      `SELECT count(*)::int AS lines, count(DISTINCT o.id)::int AS orders FROM sales_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.doc_id
        WHERE l.company_id=$1 AND l.doc_kind='so' AND l.back_ordered_qty > 0 AND o.status = ANY($2) AND ($3::text[] IS NULL OR o.branch_id = ANY($3))`,
      [p.companyId, OPEN_SO, branches])).rows[0]
    return r
  })

  async function oneRow(tx: Tx, p: Principal, soId: string, lineNo: number) {
    await tx.query(`SELECT 1 FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3 FOR UPDATE`, [p.companyId, soId, lineNo])
    const r = (await readRows(tx, p, { soId, lineNo }))[0]
    if (!r) throw notFound('Back-ordered line')
    requireBranch(p, r.branchId)
    return r
  }
  async function link(tx: Tx, p: Principal, r: BORow, type: 'po' | 'transfer', id: string, no: string, expected: string | null, ip?: string) {
    await tx.query(`UPDATE sales_line SET bo_source_type=$4, bo_source_id=$5, bo_source_no=$6, bo_expected=coalesce($7::date, bo_expected)
                     WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, r.soId, r.lineNo, type, id, no, expected])
    await linkSource(tx, p.companyId, r.soId, type, id)
    await audit(tx, p, 'back_order_source', 'sales_order', r.soId, null, { soNo: r.soNo, lineNo: r.lineNo, sku: r.sku, qty: D(r.backOrdered).toFixed(), source: type, docNo: no, expected }, ip)
  }

  /** Raise a draft purchase order for the back-ordered quantity, to the order's warehouse, linked to the line. */
  app.post('/back-orders/po', async req => {
    const p = me(req)
    if (!can(p, 'procurement', 'create')) throw forbidden('Your role cannot raise purchase orders.')
    const b = Line.extend({ supplierId: z.string().min(1, 'Choose a supplier.'), unitPrice: z.coerce.number().min(0).optional(), expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const r = await oneRow(tx, p, b.soId, b.lineNo)
      if (r.sourced) throw conflict(`This line is already being sourced by ${r.sourceNo}.`)
      const price = b.unitPrice ?? Number(r.lastSupplier?.id === b.supplierId ? r.lastSupplier.unitPrice : (await tx.query<{ avg_cost: string }>('SELECT avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2', [p.companyId, r.sku])).rows[0]?.avg_cost ?? 0)
      const po = await createPO(tx, p, PurchaseOrderIn.parse({ supplierId: b.supplierId, wh: r.wh, date: today(), expectedDate: b.expectedDate ?? null,
        notes: `For back order on ${r.soNo} (${r.customerName})`, lines: [{ sku: r.sku, qty: D(r.backOrdered).toFixed(), unitPrice: String(price) }] }), req.ip)
      await link(tx, p, r, 'po', po.id, po.docNo, b.expectedDate ?? null, req.ip)
      return { ...(await oneRow(tx, p, b.soId, b.lineNo)), po: { id: po.id, docNo: po.docNo } }
    })
  })

  /** Ask another warehouse for the back-ordered quantity (up to what it has free): a draft transfer, linked to the line. */
  app.post('/back-orders/transfer', async req => {
    const p = me(req)
    if (!can(p, 'inventory', 'create')) throw forbidden('Your role cannot raise transfers.')
    const b = Line.extend({ fromWh: z.string().min(1, 'Choose the warehouse to take it from.'), expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const r = await oneRow(tx, p, b.soId, b.lineNo)
      if (r.sourced) throw conflict(`This line is already being sourced by ${r.sourceNo}.`)
      const from = r.elsewhere.find(e => e.wh === b.fromWh)
      if (!from) throw badRequest(`That warehouse has no free ${r.sku}.`)
      const qty = Decimal_min(r.backOrdered, from.free)
      const t = await createTransferDraft(tx, p, TransferIn.parse({ date: today(), fromWh: b.fromWh, toWh: r.wh, notes: `For back order on ${r.soNo} (${r.customerName})`, lines: [{ sku: r.sku, qty }] }), req.ip)
      await link(tx, p, r, 'transfer', t.id, t.docNo, b.expectedDate ?? null, req.ip)
      return { ...(await oneRow(tx, p, b.soId, b.lineNo)), transfer: { id: t.id, docNo: t.docNo } }
    })
  })

  /** One sales order: what it is short of and not yet buying, and the purchase orders and transfers raised for it. */
  app.get('/back-orders/order/:id', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view') && !can(p, 'procurement', 'view')) throw forbidden()
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const o = (await tx.query<{ branch_id: string; status: string }>('SELECT branch_id, status FROM sales_order WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
      if (!o || !canBranch(p, o.branch_id)) throw notFound('Sales order')
      const lines = await shortLines(tx, p.companyId, id)
      return { lines, sources: await sourcesOf(tx, p, id), actions: can(p, 'procurement', 'create') && lines.some(l => D(l.toBuy).gt(0)) ? ['buy'] : [] }
    })
  })

  /** The sales orders a purchase order or transfer was raised for. */
  app.get('/back-orders/for/:type/:id', async req => {
    const p = me(req)
    const { type, id } = z.object({ type: z.enum(['po', 'transfer']), id: z.string().min(1) }).parse(req.params)
    if (type === 'po' ? !can(p, 'procurement', 'view') : !can(p, 'inventory', 'view')) throw forbidden()
    return withCompany(db, p.companyId, async tx => {
      if (type === 'po') {
        const po = (await tx.query<{ branch_id: string }>('SELECT branch_id FROM purchase_order WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
        if (!po || !canBranch(p, po.branch_id)) throw notFound('Purchase order')
      }
      return { orders: await ordersFor(tx, p, type, [id]) }
    })
  })

  /** Buy what one order is short of in one step: a draft purchase order for each supplier, linked to the order. */
  app.post('/back-orders/buy', async req => {
    const p = me(req)
    const b = BuyShortIn.extend({ soId: z.string().min(1) }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => ({ pos: await buyShort(tx, p, b.soId, b, req.ip) }))
  })

  /** When the goods are expected, so Sales can tell the customer. */
  app.post('/back-orders/expected', async req => {
    const p = me(req)
    if (!can(p, 'procurement', 'create') && !can(p, 'inventory', 'create')) throw forbidden('Your role cannot plan back orders.')
    const b = Line.extend({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.') }).parse(req.body ?? {})
    if (b.date < today()) throw badRequest('The expected date cannot be in the past.')
    return withCompany(db, p.companyId, async tx => {
      const r = await oneRow(tx, p, b.soId, b.lineNo)
      await tx.query(`UPDATE sales_line SET bo_expected=$4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, r.soId, r.lineNo, b.date])
      await audit(tx, p, 'back_order_expected', 'sales_order', r.soId, { expected: r.expected }, { soNo: r.soNo, lineNo: r.lineNo, sku: r.sku, expected: b.date }, req.ip)
      return oneRow(tx, p, b.soId, b.lineNo)
    })
  })
}

const Decimal_min = (a: string, b: string) => (D(a).lte(b) ? D(a) : D(b)).toFixed()
