import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { orHold } from './postingDrafts.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, canBranch, can, notFound, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, Decimal } from '../money.js'
import { warehouse, today } from '../stock.js'
import { goneForOrder, type KeptBatch } from '../batchChoice.js'
import { me } from '../app.js'
import { invoiceOrder, deliverOrder, deliverInvoice, SO_LINE_LEFT } from './sales.js'
import * as proc from '../process/engine.js'

/* Pick lists (functionality list, item 3): the goods of several confirmed sales orders gathered in one walk round a
   warehouse. Lines are sorted by shelf; free stock is shared out oldest order first and what cannot be covered shows
   as short; the batch that expires first is suggested. Confirming records what was picked (a short pick comes off the
   latest orders first). Delivering invoices each order for what was picked, at the order's own prices, and issues the
   goods with a delivery note, in one transaction. */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const docDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})

interface PLine { soId: string; soNo: string; customer: string; soLineNo: number; sku: string; name: string; uom: string; bin: string; batchNo: string | null; qty: string; short: string; picked: string | null; invoiceId: string | null; invoiceNo: string | null }
interface PList { id: string; docNo: string; date: string; wh: string; whName: string; branchId: string; status: 'Open' | 'Picked' | 'Delivered' | 'Cancelled'; picker: string; pickedOn: string | null; deliveredOn: string | null; lines: PLine[] }

function actions(p: Principal, l: PList) {
  const a: string[] = []
  if (!canBranch(p, l.branchId) || !can(p, 'inventory', 'post')) return a
  if (l.status === 'Open') a.push('confirm')
  if (l.status === 'Picked' && can(p, 'sales', 'post')) a.push('deliver')
  if (l.status === 'Open' || l.status === 'Picked') a.push('cancel')
  return a
}

async function readLists(tx: Tx, p: Principal, id?: string) {
  const branches = p.branches === 'all' ? null : p.branches
  const heads = (await tx.query<Omit<PList, 'lines'>>(
    `SELECT k.id, k.doc_no AS "docNo", to_char(k.doc_date,'YYYY-MM-DD') AS date, k.wh, w.name AS "whName", k.branch_id AS "branchId", k.status, k.picker,
            to_char(k.picked_on,'YYYY-MM-DD') AS "pickedOn", to_char(k.delivered_on,'YYYY-MM-DD') AS "deliveredOn"
       FROM pick_list k JOIN warehouse w ON w.company_id=k.company_id AND w.id=k.wh
      WHERE k.company_id=$1 AND ($2::text IS NULL OR k.id=$2) AND ($3::text[] IS NULL OR k.branch_id = ANY($3))
      ORDER BY k.doc_date DESC, k.doc_no DESC LIMIT 300`, [p.companyId, id ?? null, branches])).rows
  if (!heads.length) return [] as PList[]
  const lines = (await tx.query<PLine & { pickId: string }>(
    `SELECT l.pick_id AS "pickId", l.so_id AS "soId", o.doc_no AS "soNo", c.name AS customer, l.so_line_no AS "soLineNo", l.sku, i.name, i.uom, l.bin, l.batch_no AS "batchNo",
            l.qty, l.short, l.picked, l.invoice_id AS "invoiceId", v.doc_no AS "invoiceNo"
       FROM pick_list_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.so_id JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id
       JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku LEFT JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id
      WHERE l.company_id=$1 AND l.pick_id = ANY($2) ORDER BY l.bin, l.sku, o.doc_date, o.doc_no`, [p.companyId, heads.map(h => h.id)])).rows
  return heads.map(h => ({ ...h, lines: lines.filter(l => l.pickId === h.id).map(({ pickId: _, ...l }) => l) }))
}

/** Confirmed orders in a warehouse with stock lines still to invoice and not on an open pick list. */
async function readyOrders(tx: Tx, p: Principal, wh: string | null) {
  const branches = p.branches === 'all' ? null : p.branches
  const rows = (await tx.query<{ id: string; docNo: string; date: string; customer: string; wh: string; lines: { lineNo: number; sku: string; qty: string; value: string }[] }>(
    `SELECT o.id, o.doc_no AS "docNo", to_char(o.doc_date,'YYYY-MM-DD') AS date, c.name AS customer, o.wh,
            json_agg(json_build_object('lineNo', l.line_no, 'sku', l.sku, 'qty', ${SO_LINE_LEFT('l')}, 'value', round((l.net / l.qty) * ${SO_LINE_LEFT('l')}, 2)) ORDER BY l.line_no) AS lines
       FROM sales_order o JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id
       JOIN sales_line l ON l.company_id=o.company_id AND l.doc_kind='so' AND l.doc_id=o.id AND ${SO_LINE_LEFT('l')} > 0
       JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku AND i.kind='stock'
      WHERE o.company_id=$1 AND o.status IN ('confirmed','partly_invoiced') AND ($2::text IS NULL OR o.wh=$2) AND ($3::text[] IS NULL OR o.branch_id = ANY($3))
        AND NOT EXISTS (SELECT 1 FROM pick_list_line x JOIN pick_list k ON k.company_id=x.company_id AND k.id=x.pick_id
                         WHERE x.company_id=o.company_id AND x.so_id=o.id AND k.status IN ('Open','Picked'))
      GROUP BY o.id, o.doc_no, o.doc_date, c.name, o.wh ORDER BY o.doc_date, o.doc_no`, [p.companyId, wh, branches])).rows
  // Workflow Studio 2A: goods that wait for their payment go out from the paid invoice, not from a pick list
  const chosen = await proc.chosenOrders(tx, p.companyId, 'sales_order', rows.map(r => r.id))
  return rows.filter(r => !chosen.get(r.id)?.includes('pay_first'))
}

async function lockList(tx: Tx, p: Principal, id: string) {
  const k = (await tx.query<{ status: string; branch_id: string; doc_no: string; wh: string }>('SELECT status, branch_id, doc_no, wh FROM pick_list WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
  if (!k || !canBranch(p, k.branch_id)) throw notFound('Pick list')
  return k
}

export async function pickingRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/pick-lists', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ wh: z.string().optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => ({
      lists: (await readLists(tx, p)).map(l => ({ ...l, actions: actions(p, l) })),
      ready: await readyOrders(tx, p, q.wh ?? null),
    }))
  })

  app.post('/pick-lists', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const b = z.object({ wh: z.string().min(1), soIds: z.array(z.string().min(1)).max(100), picker: z.string().trim().max(60).default(''), date: docDate }).parse(req.body)
    if (!b.soIds.length) throw badRequest('Tick at least one sales order to pick.')
    if (new Set(b.soIds).size !== b.soIds.length) throw badRequest('An order is ticked twice.')
    return withCompany(db, p.companyId, async tx => {
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      // lock the orders, oldest first, and check each can be picked here
      const sos = (await tx.query<{ id: string; doc_no: string; wh: string; branch_id: string }>(
        `SELECT id, doc_no, wh, branch_id FROM sales_order WHERE company_id=$1 AND id = ANY($2) ORDER BY doc_date, doc_no FOR UPDATE`, [p.companyId, b.soIds])).rows
      if (sos.length !== b.soIds.length) throw notFound('Sales order')
      const ready = new Set((await readyOrders(tx, p, b.wh)).map(o => o.id))
      for (const o of sos) {
        if (!canBranch(p, o.branch_id)) throw notFound('Sales order')
        if (o.wh !== b.wh) throw conflict(`${o.doc_no} ships from another warehouse.`)
        if (!ready.has(o.id)) throw conflict(`${o.doc_no} has nothing left to pick or is already on an open pick list.`)
      }
      const lines = (await tx.query<{ so_id: string; line_no: number; sku: string; left: string; reserved: string; bin: string; batch_tracked: boolean; choice: KeptBatch[] | null }>(
        `SELECT l.doc_id AS so_id, l.line_no, l.sku, ${SO_LINE_LEFT('l')} AS left, l.reserved_qty AS reserved, i.bin, i.batch_tracked, l.batch_choice AS choice
           FROM sales_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku AND i.kind='stock'
          WHERE l.company_id=$1 AND l.doc_kind='so' AND l.doc_id = ANY($2) AND ${SO_LINE_LEFT('l')} > 0`, [p.companyId, b.soIds])).rows
      const order = new Map(sos.map((o, i) => [o.id, i]))
      lines.sort((a, c) => order.get(a.so_id)! - order.get(c.so_id)! || a.line_no - c.line_no)
      // free stock: on hand less what orders outside this list have reserved
      const skus = [...new Set(lines.map(l => l.sku))]
      const bal = new Map((await tx.query<{ sku: string; free: string }>(
        `SELECT sku, on_hand - reserved AS free FROM stock_balance WHERE company_id=$1 AND wh=$2 AND sku = ANY($3) FOR UPDATE`, [p.companyId, b.wh, skus])).rows.map(r => [r.sku, D(r.free)]))
      const left = new Map<string, Decimal>(skus.map(s => [s, Decimal.max(0, (bal.get(s) ?? D(0)).plus(lines.filter(l => l.sku === s).reduce((t, l) => t.plus(l.reserved), D(0))))]))
      // first-expiry-first: the batch to take, never an expired one
      const lots = new Map((await tx.query<{ sku: string; batch_no: string }>(
        `SELECT DISTINCT ON (s.sku) s.sku, s.batch_no FROM stock_batch s JOIN item_batch t ON t.company_id=s.company_id AND t.sku=s.sku AND t.batch_no=s.batch_no
          WHERE s.company_id=$1 AND s.wh=$2 AND s.sku = ANY($3) AND s.on_hand > 0 AND (t.expiry_date IS NULL OR t.expiry_date > $4)
          ORDER BY s.sku, t.expiry_date NULLS LAST, s.batch_no`, [p.companyId, b.wh, skus, b.date])).rows.map(r => [r.sku, r.batch_no]))
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'PL', b.date)
      await tx.query(`INSERT INTO pick_list (company_id, id, doc_no, doc_date, wh, branch_id, status, picker, created_by) VALUES ($1,$2,$3,$4,$5,$6,'Open',$7,$8)`,
        [p.companyId, id, docNo, b.date, b.wh, w.branchId, b.picker, p.userId])
      let any = false
      // the batches the seller chose on the order, as far as they have not gone out yet
      const chosen = async (l: typeof lines[number]) => {
        if (!l.choice?.length) return ''
        const out = await goneForOrder(tx, p.companyId, l.so_id, l.line_no)
        return l.choice.map(c => ({ ...c, left: D(c.qty).minus(out.get(c.batchNo) ?? 0) })).filter(c => c.left.gt(0)).map(c => `${c.batchNo} × ${c.left.toFixed()}`).join(', ')
      }
      for (const l of lines) {
        const want = D(l.left), have = left.get(l.sku)!, take = Decimal.min(want, have)
        left.set(l.sku, have.minus(take))
        if (take.gt(0)) any = true
        await tx.query(`INSERT INTO pick_list_line (company_id, pick_id, so_id, so_line_no, sku, bin, batch_no, qty, short) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [p.companyId, id, l.so_id, l.line_no, l.sku, l.bin ?? '', l.batch_tracked ? await chosen(l) || (lots.get(l.sku) ?? null) : null, take.toFixed(4), want.minus(take).toFixed(4)])
      }
      if (!any) throw conflict('None of these orders can be picked: nothing is in stock.')
      await audit(tx, p, 'create', 'pick_list', id, null, { docNo, orders: sos.map(o => o.doc_no) }, req.ip)
      const l = (await readLists(tx, p, id))[0]!
      return { ...l, actions: actions(p, l) }
    })
  })

  /** What was actually picked, by item. A short pick comes off the latest orders first. */
  app.post('/pick-lists/:id/picked', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ picked: z.record(z.string(), z.number().int('Enter the quantity picked as a whole number.').min(0)).default({}), date: docDate }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const k = await lockList(tx, p, id)
      if (k.status !== 'Open') throw conflict(`${k.doc_no} is already ${k.status.toLowerCase()}.`)
      const rows = (await tx.query<{ so_id: string; so_line_no: number; sku: string; qty: string }>(
        `SELECT l.so_id, l.so_line_no, l.sku, l.qty FROM pick_list_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.so_id
          WHERE l.company_id=$1 AND l.pick_id=$2 ORDER BY o.doc_date DESC, o.doc_no DESC, l.so_line_no DESC`, [p.companyId, id])).rows
      for (const sku of Object.keys(b.picked)) if (!rows.some(r => r.sku === sku)) throw badRequest(`${sku} is not on this pick list.`)
      const short: string[] = []
      for (const sku of [...new Set(rows.map(r => r.sku))]) {
        const onList = rows.filter(r => r.sku === sku).reduce((t, r) => t.plus(r.qty), D(0))
        const got = b.picked[sku] === undefined ? onList : D(b.picked[sku]!)
        if (got.gt(onList)) throw badRequest(`Picked ${got.toFixed()} of ${sku}, but only ${onList.toFixed()} was on the list.`)
        if (got.lt(onList)) short.push(`${sku} short ${onList.minus(got).toFixed()}`)
        let cut = onList.minus(got)
        for (const r of rows.filter(x => x.sku === sku)) { // latest order first
          const c = Decimal.min(cut, D(r.qty)); cut = cut.minus(c)
          await tx.query('UPDATE pick_list_line SET picked=$5 WHERE company_id=$1 AND pick_id=$2 AND so_id=$3 AND so_line_no=$4', [p.companyId, id, r.so_id, r.so_line_no, D(r.qty).minus(c).toFixed(4)])
        }
      }
      const total = (await tx.query<{ t: string }>('SELECT COALESCE(sum(picked),0) AS t FROM pick_list_line WHERE company_id=$1 AND pick_id=$2', [p.companyId, id])).rows[0]!.t
      if (D(total).lte(0)) throw conflict('Nothing was picked. Cancel the pick list instead.')
      await tx.query(`UPDATE pick_list SET status='Picked', picked_on=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.date])
      await audit(tx, p, 'picked', 'pick_list', id, { status: 'Open' }, { status: 'Picked', short }, req.ip)
      const l = (await readLists(tx, p, id))[0]!
      return { ...l, actions: actions(p, l) }
    })
  })

  /** Invoice and deliver each order for what was picked, all or nothing. */
  app.post('/pick-lists/:id/deliver', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    if (!can(p, 'sales', 'post')) throw forbidden('Your role cannot deliver goods.')
    const id = (req.params as { id: string }).id
    const b = z.object({ date: docDate, vehicle: z.string().max(40).default('') }).parse(req.body ?? {})
    return orHold(app, req, { docType: 'delivery', path: `/pick-lists/${id}/deliver`, payload: req.body, text: 'Picked goods delivered and invoiced',
      shown: async tx => (await tx.query<{ sku: string; qty: string }>('SELECT sku, sum(picked)::text AS qty FROM pick_list_line WHERE company_id=$1 AND pick_id=$2 AND picked > 0 GROUP BY sku ORDER BY sku', [p.companyId, id])).rows }, () => withCompany(db, p.companyId, async tx => {
      const k = await lockList(tx, p, id)
      if (k.status === 'Open') throw conflict('Confirm what was picked first.')
      if (k.status !== 'Picked') throw conflict(`${k.doc_no} is already ${k.status.toLowerCase()}.`)
      const rows = (await tx.query<{ so_id: string; so_line_no: number; picked: string }>(
        `SELECT l.so_id, l.so_line_no, l.picked FROM pick_list_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.so_id
          WHERE l.company_id=$1 AND l.pick_id=$2 AND l.picked > 0 ORDER BY o.doc_date, o.doc_no, l.so_line_no`, [p.companyId, id])).rows
      const invoices: { invoiceNo: string | null; deliveryNo: string }[] = []
      for (const soId of [...new Set(rows.map(r => r.so_id))]) {
        const mine = rows.filter(r => r.so_id === soId)
        // the order of the sale: the delivery note for what was picked, then the invoice for what it sent
        const picked = mine.map(r => ({ lineNo: r.so_line_no, qty: D(r.picked) }))
        // (Workflow Studio 2A: or in the order of documents this sales order follows)
        const f = await proc.saleOrder(tx, p, { so: soId })
        if (f.includes('pay_first')) throw proc.outOfTurn('This order is paid before its goods go out. Raise its invoice, receive the payment, then send the delivery note from the invoice.')
        if (!f.includes('together') && f.includes('delivery_first')) {
          const dn = await deliverOrder(tx, p, soId, { date: b.date, vehicle: b.vehicle, lines: picked }, req.ip)
          invoices.push({ invoiceNo: null, deliveryNo: dn.docNo })
          continue
        }
        const first = f.includes('together') ? await deliverOrder(tx, p, soId, { date: b.date, vehicle: b.vehicle, lines: picked }, req.ip, 'together') : null
        const inv = await invoiceOrder(tx, p, soId, { date: b.date, lines: picked, delivered: !!first }, req.ip)
        const dn = first ?? await deliverInvoice(tx, p, inv.id, { date: b.date, vehicle: b.vehicle }, req.ip)
        await tx.query('UPDATE pick_list_line SET invoice_id=$4 WHERE company_id=$1 AND pick_id=$2 AND so_id=$3', [p.companyId, id, soId, inv.id])
        invoices.push({ invoiceNo: inv.docNo, deliveryNo: dn.docNo })
      }
      await tx.query(`UPDATE pick_list SET status='Delivered', delivered_on=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.date])
      await audit(tx, p, 'deliver', 'pick_list', id, { status: 'Picked' }, { status: 'Delivered', invoices }, req.ip)
      const l = (await readLists(tx, p, id))[0]!
      return { ...l, actions: actions(p, l), invoices }
    }))
  })

  app.post('/pick-lists/:id/cancel', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const k = await lockList(tx, p, id)
      if (k.status === 'Delivered') throw conflict(`${k.doc_no} is delivered and cannot be cancelled.`)
      if (k.status === 'Cancelled') throw conflict(`${k.doc_no} is already cancelled.`)
      await tx.query(`UPDATE pick_list SET status='Cancelled' WHERE company_id=$1 AND id=$2`, [p.companyId, id])
      await audit(tx, p, 'cancel', 'pick_list', id, { status: k.status }, { status: 'Cancelled' }, req.ip)
      const l = (await readLists(tx, p, id))[0]!
      return { ...l, actions: actions(p, l) }
    })
  })
}
