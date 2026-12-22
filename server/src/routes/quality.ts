import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { orHold } from './postingDrafts.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, canBranch, can, notFound, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D } from '../money.js'
import { warehouse, today } from '../stock.js'
import { me } from '../app.js'
import { postAdjustment } from './inventory.js'
import { postPurchaseReturn } from './settle.js'

/* Quality inspections and non-conformance reports (functionality list, item 3). Goods are checked against the template
   for their category; a sample is drawn from the lot size. Rejected units open a non-conformance report (NCR): its
   disposition returns them to the supplier (a purchase return with its debit note), scraps them (a stock write-off), or
   records rework or use as is; it is closed once the fix is verified. */

export interface QcParam { name: string; kind: 'range' | 'check'; min?: number; max?: number; unit?: string }
export interface QcTemplate { id: string; name: string; category: string; params: QcParam[] }
export const TEMPLATES: QcTemplate[] = [
  { id: 'qct-cbl', name: 'Cable incoming check', category: 'Cables & Wiring', params: [{ name: 'Conductor size', kind: 'range', min: 2.4, max: 2.6, unit: 'mm²' }, { name: 'Insulation resistance', kind: 'range', min: 20, unit: 'MΩ' }, { name: 'Length per roll', kind: 'range', min: 99, max: 101, unit: 'm' }, { name: 'Marking and certificate', kind: 'check' }] },
  { id: 'qct-led', name: 'Lighting incoming check', category: 'Lighting', params: [{ name: 'Light output', kind: 'range', min: 90, unit: '% of rated' }, { name: 'Power draw', kind: 'range', max: 105, unit: '% of rated' }, { name: 'Light-up test', kind: 'check' }, { name: 'Housing', kind: 'check' }] },
  { id: 'qct-swg', name: 'Switchgear incoming check', category: 'Switchgear', params: [{ name: 'Trip test', kind: 'check' }, { name: 'Terminals and casing', kind: 'check' }, { name: 'Rating label', kind: 'check' }] },
]
const GENERIC: QcTemplate = { id: 'generic', name: 'Visual check', category: '', params: [{ name: 'Packaging and labels', kind: 'check' }, { name: 'Matches the order', kind: 'check' }] }
export const templateFor = (category: string) => TEMPLATES.find(t => t.category === category) ?? GENERIC

/** Sample size from the lot size, a simplified general-inspection table: small lots are checked in full. */
export function sampleSize(lot: number) {
  if (lot <= 8) return lot
  if (lot <= 25) return 5
  if (lot <= 90) return 13
  if (lot <= 280) return 20
  if (lot <= 1200) return 32
  return 50
}
const okReading = (p: QcParam, v: unknown) => p.kind === 'check' ? v === true
  : typeof v === 'number' && Number.isFinite(v) && (p.min === undefined || v >= p.min) && (p.max === undefined || v <= p.max)

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const docDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const DISPOSITIONS = ['Return to supplier', 'Scrap', 'Rework', 'Use as is'] as const

const ncrActions = (p: Principal, n: { status: string; branchId: string; disposition?: string | null }) => {
  if (!canBranch(p, n.branchId) || !can(p, 'inventory', 'post')) return [] as string[]
  return n.status === 'Open' ? ['decide'] : n.status === 'Action taken' ? ['close'] : []
}

async function readAll(tx: Tx, p: Principal) {
  const branches = p.branches === 'all' ? null : p.branches
  const since = addDays(today(), -14)
  // receipts of the last two weeks, for items whose category has a template, not inspected yet
  const waiting = (await tx.query<{ receiptId: string; receiptNo: string; date: string; poId: string; poNo: string; supplierId: string; supplier: string; wh: string; sku: string; name: string; category: string; qty: string }>(
    `SELECT r.id AS "receiptId", r.doc_no AS "receiptNo", to_char(r.doc_date,'YYYY-MM-DD') AS date, r.po_id AS "poId", o.doc_no AS "poNo", r.supplier_id AS "supplierId", s.name AS supplier,
            r.wh, l.sku, i.name, i.category, sum(l.qty) AS qty
       FROM goods_receipt r JOIN goods_receipt_line l ON l.company_id=r.company_id AND l.receipt_id=r.id
       LEFT JOIN purchase_order o ON o.company_id=r.company_id AND o.id=r.po_id JOIN party s ON s.company_id=r.company_id AND s.id=r.supplier_id
       JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku JOIN warehouse w ON w.company_id=r.company_id AND w.id=r.wh
      WHERE r.company_id=$1 AND r.doc_date >= $2 AND i.category = ANY($3) AND ($4::text[] IS NULL OR w.branch_id = ANY($4))
        AND NOT EXISTS (SELECT 1 FROM qc_inspection q WHERE q.company_id=r.company_id AND q.receipt_id=r.id AND q.sku=l.sku)
      GROUP BY r.id, r.doc_no, r.doc_date, r.po_id, o.doc_no, r.supplier_id, s.name, r.wh, l.sku, i.name, i.category
      ORDER BY r.doc_date DESC, r.doc_no DESC, l.sku`, [p.companyId, since, TEMPLATES.map(t => t.category), branches])).rows
  const inspections = (await tx.query(
    `SELECT q.id, q.doc_no AS "docNo", to_char(q.doc_date,'YYYY-MM-DD') AS date, q.type, q.sku, i.name, q.lot_qty AS "lotQty", q.sample, q.po_id AS "poId", q.receipt_no AS "receiptNo",
            q.supplier_id AS "supplierId", s.name AS supplier, q.wh, q.branch_id AS "branchId", q.ref_no AS "refNo", q.template, q.readings, q.rejected_qty AS "rejectedQty", q.result, q.note, q.ncr_id AS "ncrId", u.name AS "by"
       FROM qc_inspection q JOIN item i ON i.company_id=q.company_id AND i.sku=q.sku LEFT JOIN party s ON s.company_id=q.company_id AND s.id=q.supplier_id
       LEFT JOIN app_user u ON u.company_id=q.company_id AND u.id=q.by_user
      WHERE q.company_id=$1 AND ($2::text[] IS NULL OR q.branch_id = ANY($2)) ORDER BY q.doc_date DESC, q.doc_no DESC LIMIT 500`, [p.companyId, branches])).rows
  const ncrs = (await tx.query<{ status: string; branchId: string }>(
    `SELECT n.id, n.doc_no AS "docNo", to_char(n.doc_date,'YYYY-MM-DD') AS date, n.inspection_id AS "inspectionId", n.sku, i.name, n.qty, n.supplier_id AS "supplierId", s.name AS supplier,
            n.wh, n.branch_id AS "branchId", n.problem, n.severity, to_char(n.due,'YYYY-MM-DD') AS due, n.status, n.disposition, n.root_cause AS "rootCause", n.action, n.out_doc_no AS "outDocNo",
            to_char(n.closed_on,'YYYY-MM-DD') AS "closedOn", n.verification
       FROM ncr n JOIN item i ON i.company_id=n.company_id AND i.sku=n.sku LEFT JOIN party s ON s.company_id=n.company_id AND s.id=n.supplier_id
      WHERE n.company_id=$1 AND ($2::text[] IS NULL OR n.branch_id = ANY($2)) ORDER BY (n.status='Closed'), n.doc_date DESC, n.doc_no DESC LIMIT 500`, [p.companyId, branches])).rows
  return { templates: [...TEMPLATES, GENERIC], waiting, inspections, ncrs: ncrs.map(n => ({ ...n, actions: ncrActions(p, n) })), canInspect: can(p, 'inventory', 'post') }
}

async function lockNcr(tx: Tx, p: Principal, id: string) {
  const n = (await tx.query<{ doc_no: string; status: string; branch_id: string; sku: string; qty: string; wh: string; problem: string; inspection_id: string | null; doc_date: string }>(
    `SELECT doc_no, status, branch_id, sku, qty, wh, problem, inspection_id, to_char(doc_date,'YYYY-MM-DD') AS doc_date FROM ncr WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
  if (!n || !canBranch(p, n.branch_id)) throw notFound('Non-conformance report')
  return n
}

export async function qualityRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/quality', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    return withCompany(db, p.companyId, tx => readAll(tx, p))
  })

  app.post('/quality/inspections', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const b = z.object({
      type: z.enum(['Incoming', 'Outgoing', 'In-process']), date: docDate,
      receiptId: z.string().min(1).optional(), sku: z.string().trim().toUpperCase().min(1), wh: z.string().min(1).optional(),
      lotQty: z.number().int('Enter the lot quantity as a whole number.').positive('Enter the lot quantity.').optional(), refNo: z.string().trim().max(60).default(''),
      readings: z.record(z.string(), z.union([z.number(), z.boolean(), z.null()])).default({}),
      rejectedQty: z.number().int('Rejected quantity must be a whole number.').min(0).default(0), note: z.string().trim().max(500).default(''),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const item = (await tx.query<{ category: string; name: string }>('SELECT category, name FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, b.sku])).rows[0]
      if (!item) throw notFound(`Item ${b.sku}`)
      let lot: number, wh: string, po: { id: string; supplier_id: string; receipt_no: string } | null = null
      if (b.type === 'Incoming') {
        if (!b.receiptId) throw badRequest('Choose the goods receipt to inspect.')
        const r = (await tx.query<{ po_id: string; supplier_id: string; doc_no: string; wh: string; qty: string | null }>(
          `SELECT r.po_id, r.supplier_id, r.doc_no, r.wh, (SELECT sum(qty) FROM goods_receipt_line l WHERE l.company_id=r.company_id AND l.receipt_id=r.id AND l.sku=$3) AS qty
             FROM goods_receipt r WHERE r.company_id=$1 AND r.id=$2`, [p.companyId, b.receiptId, b.sku])).rows[0]
        if (!r || !r.qty) throw notFound('Goods receipt line')
        lot = D(r.qty).toNumber(); wh = r.wh; po = { id: r.po_id, supplier_id: r.supplier_id, receipt_no: r.doc_no }
        const done = (await tx.query('SELECT doc_no FROM qc_inspection WHERE company_id=$1 AND receipt_id=$2 AND sku=$3', [p.companyId, b.receiptId, b.sku])).rows[0]
        if (done) throw conflict(`${b.sku} on ${r.doc_no} is already inspected (${done.doc_no}).`)
      } else {
        if (!b.lotQty) throw badRequest('Enter the lot quantity as a whole number.')
        if (!b.wh) throw badRequest('Choose the warehouse.')
        lot = b.lotQty; wh = b.wh
      }
      const w = await warehouse(tx, p.companyId, wh)
      requireBranch(p, w.branchId)
      if (b.rejectedQty > lot) throw badRequest(`Rejected quantity must be a whole number from 0 to ${lot}.`)
      const t = templateFor(item.category)
      const missing = t.params.filter(x => x.kind === 'range' && typeof b.readings[x.name] !== 'number')
      if (missing.length) throw badRequest(`Enter a reading for ${missing.map(m => m.name).join(', ')}.`)
      const readings = t.params.map(x => ({ param: x.name, value: b.readings[x.name] ?? null, ok: okReading(x, b.readings[x.name]) }))
      const failed = readings.filter(r => !r.ok)
      if (failed.length && b.rejectedQty === 0) throw badRequest(`Failed: ${failed.map(f => f.param).join(', ')}. Enter how many units are rejected, or correct the reading.`)
      if (!failed.length && b.rejectedQty > 0 && !b.note) throw badRequest('All checks passed: say why units are rejected.')
      const result = b.rejectedQty === 0 ? 'Accepted' : b.rejectedQty === lot ? 'Rejected' : 'Partly accepted'
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'QI', b.date)
      let ncrId: string | null = null, ncrNo: string | null = null
      if (b.rejectedQty > 0) {
        ncrId = randomUUID(); ncrNo = await nextDocNo(tx, p.companyId, 'NCR', b.date)
        const problem = [failed.map(f => { const x = t.params.find(y => y.name === f.param)!
          return typeof f.value === 'number' ? `${f.param} ${f.value}${x.unit ? ` ${x.unit}` : ''} (${[x.min !== undefined && `min ${x.min}`, x.max !== undefined && `max ${x.max}`].filter(Boolean).join(', ')})` : `${f.param} failed` }).join('; '), b.note].filter(Boolean).join('. ')
        const severity = b.rejectedQty === lot ? 'Major' : 'Minor'
        await tx.query(`INSERT INTO ncr (company_id, id, doc_no, doc_date, inspection_id, sku, qty, supplier_id, wh, branch_id, problem, severity, owner, due, status)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Open')`,
          [p.companyId, ncrId, ncrNo, b.date, id, b.sku, b.rejectedQty, po?.supplier_id ?? null, wh, w.branchId, problem, severity, p.userId, addDays(b.date, severity === 'Minor' ? 14 : 7)])
      }
      await tx.query(`INSERT INTO qc_inspection (company_id, id, doc_no, doc_date, type, sku, lot_qty, sample, po_id, receipt_id, receipt_no, supplier_id, wh, branch_id, ref_no, template, readings, rejected_qty, result, note, by_user, ncr_id)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
        [p.companyId, id, docNo, b.date, b.type, b.sku, lot, sampleSize(lot), po?.id ?? null, b.receiptId ?? null, po?.receipt_no ?? null, po?.supplier_id ?? null, wh, w.branchId,
          b.refNo || po?.receipt_no || '', t.name, JSON.stringify(readings), b.rejectedQty, result, b.note, p.userId, ncrId])
      await audit(tx, p, 'inspect', 'qc_inspection', id, null, { docNo, sku: b.sku, lot, rejected: b.rejectedQty, result, ncr: ncrNo }, req.ip)
      return { id, docNo, result, sample: sampleSize(lot), ncrNo }
    })
  })

  /** Decide what happens to the rejected units, with the root cause and the corrective action. */
  app.post('/quality/ncrs/:id/decide', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ disposition: z.enum(DISPOSITIONS), rootCause: z.string().trim().max(300).default(''), action: z.string().trim().max(300).default(''), date: docDate }).parse(req.body)
    if (!b.rootCause) throw badRequest('Record the root cause, even if it is the supplier.')
    if (!b.action) throw badRequest('Record the corrective action so it does not happen again.')
    return orHold(app, req, { docType: 'stock_entry', path: `/quality/ncrs/${id}/decide`, payload: req.body, text: 'Scrapped after a quality check',
      shown: async tx => (await tx.query<{ sku: string; qty: string }>('SELECT sku, qty::text AS qty FROM ncr WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows }, () => withCompany(db, p.companyId, async tx => {
      const n = await lockNcr(tx, p, id)
      if (n.status !== 'Open') throw conflict(`${n.doc_no} already has a decision.`)
      let outDoc: string | null = null
      if (b.disposition === 'Return to supplier') {
        if (!can(p, 'procurement', 'post')) throw forbidden('Your role cannot return goods to a supplier.')
        const ins = n.inspection_id ? (await tx.query<{ po_id: string | null; receipt_id: string | null }>('SELECT po_id, receipt_id FROM qc_inspection WHERE company_id=$1 AND id=$2', [p.companyId, n.inspection_id])).rows[0] : null
        if (!ins?.po_id) throw conflict('Only goods received on a purchase order can go back to the supplier.')
        // a receipt can combine several orders (BR-40): the goods go back on the order they came in on
        const line = (await tx.query<{ po_line_no: number; po_id: string | null }>('SELECT po_line_no, po_id FROM goods_receipt_line WHERE company_id=$1 AND receipt_id=$2 AND sku=$3 AND po_line_no IS NOT NULL ORDER BY po_line_no LIMIT 1', [p.companyId, ins.receipt_id, n.sku])).rows[0]
        if (!line) throw conflict('The receipt line for these goods was not found.')
        const r = await postPurchaseReturn(tx, p, { poId: line.po_id ?? ins.po_id, date: b.date, reason: `${n.doc_no}: ${n.problem}`.slice(0, 300), lines: [{ lineNo: line.po_line_no, qty: D(n.qty) }] }, req.ip)
        outDoc = r.docNo
      } else if (b.disposition === 'Scrap') {
        const r = await postAdjustment(tx, p, { date: b.date, wh: n.wh, reason: 'damage', purpose: 'damage', notes: `${n.doc_no} scrapped: ${n.problem}`.slice(0, 500), lines: [{ sku: n.sku, qty: D(n.qty).neg() }] }, req.ip)
        outDoc = r.docNo
      }
      await tx.query(`UPDATE ncr SET status='Action taken', disposition=$3, root_cause=$4, action=$5, out_doc_no=$6 WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.disposition, b.rootCause, b.action, outDoc])
      await audit(tx, p, 'decide', 'ncr', id, { status: 'Open' }, { status: 'Action taken', disposition: b.disposition, doc: outDoc }, req.ip)
      return { id, status: 'Action taken', disposition: b.disposition, outDocNo: outDoc }
    }))
  })

  app.post('/quality/ncrs/:id/close', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ verification: z.string().trim().max(300).default('') }).parse(req.body ?? {})
    if (!b.verification) throw badRequest('Say how you checked the action worked.')
    return withCompany(db, p.companyId, async tx => {
      const n = await lockNcr(tx, p, id)
      if (n.status !== 'Action taken') throw conflict(n.status === 'Closed' ? `${n.doc_no} is already closed.` : 'Decide the disposition before closing.')
      await tx.query(`UPDATE ncr SET status='Closed', closed_on=$3, verification=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, today(), b.verification])
      await audit(tx, p, 'close', 'ncr', id, { status: 'Action taken' }, { status: 'Closed' }, req.ip)
      return { id, status: 'Closed' }
    })
  })
}
