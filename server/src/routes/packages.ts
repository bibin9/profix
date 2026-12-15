import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, canBranch, can, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { today } from '../stock.js'
import { me } from '../app.js'

/* Functionality list item 6: packages and shipments. After a delivery note is posted the goods are packed into boxes
   (package slip), handed to the own van or a courier with the tracking number, and signed for. Stock and accounts
   are not touched: the delivery already moved the stock. Ideas follow Zoho Inventory; the code is our own. */

export const CARRIERS = ['Own van', 'Aramex', 'DHL Express', 'FedEx', 'Emirates Post', 'SMSA Express', 'Customer collects'] as const
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches

/* 15 Dec: a delivery note over several orders: every order it carried, and the invoice(s) that billed it, also when the
   invoice came after the delivery (delivery_invoice). `t` is the alias of a row with company_id and delivery_id or id. */
const DI_FIRST = (t: string) => `(SELECT di.invoice_id FROM delivery_invoice di JOIN sales_invoice x ON x.company_id=di.company_id AND x.id=di.invoice_id
  WHERE di.company_id=${t}.company_id AND di.delivery_id=${t === 'd' ? 'd.id' : `${t}.delivery_id`} ORDER BY x.doc_no LIMIT 1)`
const DI_NOS = (t: string) => `(SELECT string_agg(DISTINCT x.doc_no, ', ') FROM delivery_invoice di JOIN sales_invoice x ON x.company_id=di.company_id AND x.id=di.invoice_id
  WHERE di.company_id=${t}.company_id AND di.delivery_id=${t === 'd' ? 'd.id' : `${t}.delivery_id`})`
const DN_ORDERS = (t: string) => `(SELECT string_agg(DISTINCT so.doc_no, ', ') FROM delivery_note_line l JOIN sales_order so ON so.company_id=l.company_id AND so.id=l.so_id
  WHERE l.company_id=${t}.company_id AND l.delivery_id=${t === 'd' ? 'd.id' : `${t}.delivery_id`})`
const PKG_COLS = `k.id, k.doc_no AS "docNo", to_char(k.doc_date,'YYYY-MM-DD') AS date, k.delivery_id AS "deliveryId", d.doc_no AS "deliveryNo", COALESCE(k.invoice_id, ${DI_FIRST('k')}) AS "invoiceId", COALESCE(v.doc_no, ${DI_NOS('k')}) AS "invoiceNo", d.so_id AS "soId", COALESCE(${DN_ORDERS('k')}, o.doc_no) AS "soNo",
  k.customer_id AS "customerId", c.name AS "customerName", k.wh, w.name AS "whName", k.branch_id AS "branchId", k.boxes, k.weight_kg AS "weightKg", k.dims, k.notes, k.status,
  k.ship_no AS "shipNo", to_char(k.ship_date,'YYYY-MM-DD') AS "shipDate", k.carrier, k.tracking, k.charge, to_char(k.expected,'YYYY-MM-DD') AS expected, k.driver,
  to_char(k.delivered_on,'YYYY-MM-DD') AS "deliveredOn", k.received_by AS "receivedBy", k.delivered_note AS "deliveredNote",
  (SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty) ORDER BY l.sku) FROM delivery_note_line l WHERE l.company_id=k.company_id AND l.delivery_id=k.delivery_id) AS lines`
const PKG_FROM = `FROM package k JOIN delivery_note d ON d.company_id=k.company_id AND d.id=k.delivery_id LEFT JOIN sales_invoice v ON v.company_id=k.company_id AND v.id=k.invoice_id
  LEFT JOIN sales_order o ON o.company_id=k.company_id AND o.id=d.so_id
  JOIN party c ON c.company_id=k.company_id AND c.id=k.customer_id JOIN warehouse w ON w.company_id=k.company_id AND w.id=k.wh`
interface Pkg { id: string; docNo: string; branchId: string; status: string; date: string; shipDate: string | null; expected: string | null }
const pkgActions = (p: Principal, k: Pkg) => !can(p, 'sales', 'post') || !canBranch(p, k.branchId) ? [] : k.status === 'Packed' ? ['ship', 'unpack'] : k.status === 'Shipped' ? ['deliver'] : []
async function readPkg(tx: Tx, p: Principal, id: string, lock = false) {
  if (lock) await tx.query('SELECT 1 FROM package WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const k = (await tx.query<Pkg & Record<string, unknown>>(`SELECT ${PKG_COLS} ${PKG_FROM} WHERE k.company_id=$1 AND k.id=$2`, [p.companyId, id])).rows[0]
  if (!k || !canBranch(p, k.branchId)) throw notFound('Package')
  return { ...k, late: k.status === 'Shipped' && !!k.expected && k.expected < today(), actions: pkgActions(p, k) }
}

export async function packageRoutes(app: FastifyInstance) {
  const db = app.db

  /** The packing queue (deliveries posted, not packed) and the packages. */
  app.get('/packages', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'view')
    const br = branchesOf(p)
    return withCompany(db, p.companyId, async tx => {
      const queue = (await tx.query(
        // a delivery note over several orders is one row naming every order and invoice (15 Dec)
        `SELECT d.id AS "deliveryId", d.doc_no AS "deliveryNo", to_char(d.doc_date,'YYYY-MM-DD') AS date, COALESCE(d.invoice_id, ${DI_FIRST('d')}) AS "invoiceId",
                COALESCE(v.doc_no, ${DI_NOS('d')}) AS "invoiceNo", d.so_id AS "soId", COALESCE(${DN_ORDERS('d')}, o.doc_no) AS "soNo", c.name AS "customerName", d.wh, w.name AS "whName",
                (SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty) ORDER BY l.sku) FROM delivery_note_line l WHERE l.company_id=d.company_id AND l.delivery_id=d.id) AS lines
           FROM delivery_note d LEFT JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id
           JOIN warehouse w ON w.company_id=d.company_id AND w.id=d.wh LEFT JOIN sales_order o ON o.company_id=d.company_id AND o.id=d.so_id
          WHERE d.company_id=$1 AND ($2::text[] IS NULL OR w.branch_id = ANY($2)) AND NOT EXISTS (SELECT 1 FROM package k WHERE k.company_id=d.company_id AND k.delivery_id=d.id)
            AND NOT EXISTS (SELECT 1 FROM pos_sale s WHERE s.company_id=d.company_id AND s.invoice_id=d.invoice_id)
          ORDER BY d.doc_date DESC, d.doc_no DESC LIMIT 300`, [p.companyId, br])).rows
      const ids = (await tx.query<{ id: string }>(`SELECT id FROM package WHERE company_id=$1 AND ($2::text[] IS NULL OR branch_id = ANY($2)) ORDER BY doc_date DESC, doc_no DESC LIMIT 500`, [p.companyId, br])).rows
      const pkgs = []
      for (const r of ids) pkgs.push(await readPkg(tx, p, r.id))
      return { queue, packages: pkgs, carriers: CARRIERS, canPack: can(p, 'sales', 'post') }
    })
  })

  app.post('/packages', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'post')
    const b = z.object({ deliveryId: z.string().min(1), boxes: z.number().int().min(1, 'Enter the number of boxes or pallets: 1 or more.').max(999), weightKg: z.number().positive('Enter the total weight in kg.').max(100000),
      dims: z.string().trim().max(60).default(''), notes: z.string().trim().max(300).default(''), date: dateStr.optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const d = (await tx.query<{ doc_no: string; date: string; invoice_id: string | null; customer_id: string; wh: string; branch_id: string }>(
        `SELECT d.doc_no, to_char(d.doc_date,'YYYY-MM-DD') AS date, d.invoice_id, d.customer_id, d.wh, w.branch_id FROM delivery_note d JOIN warehouse w ON w.company_id=d.company_id AND w.id=d.wh
          WHERE d.company_id=$1 AND d.id=$2`, [p.companyId, b.deliveryId])).rows[0]
      if (!d || !canBranch(p, d.branch_id)) throw notFound('Delivery')
      if ((await tx.query('SELECT 1 FROM package WHERE company_id=$1 AND delivery_id=$2', [p.companyId, b.deliveryId])).rowCount) throw conflict(`${d.doc_no} is already packed.`)
      const date = b.date ?? today()
      if (date > today()) throw badRequest('The packing date cannot be in the future.')
      if (date < d.date) throw badRequest(`Packing cannot be before the delivery date (${d.date}).`)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'PKG', date)
      await tx.query(`INSERT INTO package (company_id, id, doc_no, doc_date, delivery_id, invoice_id, customer_id, wh, branch_id, boxes, weight_kg, dims, notes, status, by_user)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'Packed',$14)`,
        [p.companyId, id, docNo, date, b.deliveryId, d.invoice_id, d.customer_id, d.wh, d.branch_id, b.boxes, b.weightKg.toFixed(2), b.dims, b.notes, p.userId])
      await audit(tx, p, 'pack', 'package', id, null, { docNo, deliveryNo: d.doc_no, boxes: b.boxes, weightKg: b.weightKg }, req.ip)
      return readPkg(tx, p, id)
    })
  })

  app.post('/packages/:id/ship', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ carrier: z.enum(CARRIERS), tracking: z.string().trim().max(60).default(''), charge: z.number().min(0, 'The shipping charge cannot be negative.').max(1000000).default(0),
      expected: dateStr.optional(), driver: z.string().trim().max(60).default('') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const k = await readPkg(tx, p, id, true)
      if (k.status !== 'Packed') throw conflict(`${k.docNo} is already ${k.status.toLowerCase()}.`)
      if (!['Own van', 'Customer collects'].includes(b.carrier) && !b.tracking) throw badRequest(`Enter the ${b.carrier} tracking (airway bill) number.`)
      if (b.carrier === 'Own van' && !b.driver) throw badRequest('Enter the driver or van number.')
      const date = today()
      const expected = b.expected ?? date
      if (expected < date) throw badRequest('The expected delivery date is before the ship date.')
      const shipNo = await nextDocNo(tx, p.companyId, 'SHP', date)
      await tx.query(`UPDATE package SET status='Shipped', ship_no=$3, ship_date=$4, carrier=$5, tracking=$6, charge=$7, expected=$8, driver=$9 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, shipNo, date, b.carrier, b.tracking || null, b.charge.toFixed(2), expected, b.driver || null])
      await audit(tx, p, 'ship', 'package', id, { status: 'Packed' }, { status: 'Shipped', shipNo, carrier: b.carrier, tracking: b.tracking }, req.ip)
      return readPkg(tx, p, id)
    })
  })

  app.post('/packages/:id/deliver', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ receivedBy: z.string().trim().max(80), note: z.string().trim().max(300).default('') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const k = await readPkg(tx, p, id, true)
      if (k.status === 'Packed') throw conflict(`Ship ${k.docNo} first.`)
      if (k.status === 'Delivered') throw conflict(`${k.docNo} is already delivered.`)
      if (b.receivedBy.length < 2) throw badRequest('Enter who received the goods, as on the signed delivery note.')
      await tx.query(`UPDATE package SET status='Delivered', delivered_on=$3, received_by=$4, delivered_note=$5 WHERE company_id=$1 AND id=$2`, [p.companyId, id, today(), b.receivedBy, b.note])
      await audit(tx, p, 'deliver', 'package', id, { status: 'Shipped' }, { status: 'Delivered', receivedBy: b.receivedBy }, req.ip)
      return readPkg(tx, p, id)
    })
  })

  /** Undo a wrong packing, before it ships. The delivery goes back to the packing queue. */
  app.post('/packages/:id/unpack', async req => {
    const p = me(req)
    requirePerm(p, 'sales', 'post')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const k = await readPkg(tx, p, id, true)
      if (k.status !== 'Packed') throw conflict(`${k.docNo} has shipped. It cannot be unpacked.`)
      await tx.query('DELETE FROM package WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'unpack', 'package', id, { docNo: k.docNo, status: 'Packed' }, null, req.ip)
      return { ok: true }
    })
  })
}
